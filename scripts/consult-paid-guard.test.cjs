"use strict";
// node --test scripts/consult-paid-guard.test.cjs — 결제 끝난 상담이 「대기」로 남는 누수(Item 687 · 상담 63 · 73 재현)
//   픽스처는 전부 가짜(이름 「홍길동」). 실제 이름 · 금액 · 연락처 없음.
const test = require("node:test");
const assert = require("node:assert/strict");
const g = require("../consult-paid-guard.cjs");
const board = require("../consult-board.cjs")._test;

const NOW = Date.parse("2026-12-23T07:00:00Z");
const h = (n) => new Date(NOW - n * 3600_000).toISOString();
// 63 · 73 과 같은 모양 — 사이트 신청 · 입금 확인(paid) · intake confirmed · status pending · 일정 · 트레이너 없음
const leak = (id, hoursAgo) => ({ id, kind: "consult", source: "site", status: "pending", intake_state: "confirmed", paid_status: "paid",
  payment_id: null, scheduled_at: null, done_at: null, trainer_id: null, registered_by: "site", created_at: h(hoursAgo + 1), updated_at: h(hoursAgo) });

test("재현 — 63 · 73 모양은 누수로 잡히고, 일정 · 끝남 · 미결제 · 봇 기록은 안 잡힌다", () => {
  assert.equal(g.isPaidUnscheduled(leak(63, 400)), true);
  assert.equal(g.isPaidUnscheduled(leak(73, 24)), true);
  assert.equal(g.isPaidUnscheduled({ ...leak(1, 30), scheduled_at: h(-5) }), false, "일정 잡힘");
  assert.equal(g.isPaidUnscheduled({ ...leak(2, 30), status: "scheduled" }), false);
  assert.equal(g.isPaidUnscheduled({ ...leak(3, 30), status: "done" }), false);
  assert.equal(g.isPaidUnscheduled({ ...leak(4, 30), paid_status: "unpaid" }), false, "입금 전은 다른 대기");
  assert.equal(g.isPaidUnscheduled({ ...leak(5, 30), source: null, registered_by: "123456789012345678" }), false, "봇 /수업등록 진단상담은 끝난 기록");
});

test("방지 — 12시간 넘은 것만 · 오래된 순 · DM 은 번호와 경과만(이름 · 금액 없음)", () => {
  const rows = [leak(73, 24), leak(63, 400), leak(80, 2), { ...leak(81, 50), student_name: "홍길동", fee: 45000 }];
  const list = g.staleList(rows, NOW);
  assert.deepEqual(list.map((r) => r.id), [63, 81, 73]);
  const dm = g.formatOwnerDM(list, NOW);
  assert.match(dm, /상담 #63 · 입금 확인 뒤 400시간/);
  assert.ok(!/홍길동|45,?000/.test(dm));
  assert.equal(g.formatOwnerDM([], NOW), "");
  assert.equal(g.idemKey(list, "2026-12-23"), "consult_paid_guard:2026-12-23:63,81,73");
});

test("기본 꺼짐 — CONSULT_PAID_GUARD_DM=1 일 때만 발송", () => {
  assert.equal(g.enabled({}), false);
  assert.equal(g.enabled({ CONSULT_PAID_GUARD_DM: "0" }), false);
  assert.equal(g.enabled({ CONSULT_PAID_GUARD_DM: "1" }), true);
});

test("상담 보드 — 63 · 73 모양은 「신청」 단계 + 입금 확인으로 보인다(그래서 묻혔다)", () => {
  const row = leak(63, 400);
  assert.equal(board.stageOf({ row }), "applied");
  assert.equal(board.depositOf({ row, type: "level_test" }), "confirmed");
});

test("그로블 상담 결제 → 열린 상담 신청 후보 — 이름 같음 · 14일 안 · 미결제 · 닫히지 않음", () => {
  const c = (id, extra) => ({ id, status: "pending", paid_status: "unpaid", student_name: "홍길동", created_at: h(48), ...extra });
  const rows = [c(90), c(91, { student_name: "홍 길동" }), c(92, { paid_status: "paid" }), c(93, { status: "cancelled" }),
    c(94, { created_at: h(24 * 20) }), c(95, { student_name: "김철수" })];
  assert.deepEqual(g.consultCandidates(rows, { name: "홍길동", nowMs: NOW }), [91, 90]);
  assert.deepEqual(g.consultCandidates(rows, { name: "홍길동41", nowMs: NOW }), [91, 90], "입금자명 끝 신청 번호는 떼고 본다");
  assert.deepEqual(g.consultCandidates(rows, { name: "홍", nowMs: NOW }), [], "한 글자는 안 본다");
});
