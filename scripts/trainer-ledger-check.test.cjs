// node --test scripts/trainer-ledger-check.test.cjs — Item #102 트레이너 내역 자가 검증(games-view.cjs)
//   옛 판 수강권 라벨 호환 · 같은 날 두 건 표시 · 합계 · 이번 달 내 수업 · 출처 판정이 trainer-lessons 와 같은지.
//   픽스처 값은 전부 가짜다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const gv = require("../games-view.cjs");
const tl = require("../trainer-lessons.cjs");

test("등록 줄 라벨 — 12/1 전 옛 판 수강권은 「33P 등록」 · 뒤는 「33P 충전」(숫자는 1판 = 1P 그대로)", () => {
  assert.equal(gv.enrollLabel(33, "2026-11-20"), "33P 등록");
  assert.equal(gv.enrollLabel(33, "2026-11-30"), "33P 등록");
  assert.equal(gv.enrollLabel(10, "2026-12-01"), "10P 충전");
  assert.equal(gv.enrollLabel(10, null), "10P 등록");           // 날짜 없는 옛 행도 깨지지 않는다
  const out = gv.ledgerRows({ enrolls: [{ id: 1, games_total: 33, started_on: "2026-11-02", trainer_id: 5, status: "active" }] });
  assert.equal(out.rows[0].label, "33P 등록");
  assert.equal(out.remaining, 33);
});

test("출처 — 트레이너 내역만 source 를 싣고, 판정은 trainer-lessons sourceOf 와 같다", () => {
  const rows = [
    { created_by: "portal" }, { created_by: "auto:bell" }, { created_by: "1234567890" },
    { created_by: "adjreq:7" }, { created_by: "1234", memo: "정정: 누락" }, { created_by: null },
  ];
  for (const r of rows) assert.equal(gv.entrySource(r), tl._test.sourceOf(r));
  const sessions = [{ id: 10, played_at: "2026-12-03", games: 3, trainer_id: 5, created_by: "portal", memo: null }];
  assert.equal(gv.ledgerRows({ sessions, withSource: true }).rows[0].source, "app");
  assert.equal("source" in gv.ledgerRows({ sessions }).rows[0], false);     // 수강생 응답 모양은 종전 그대로
});

test("같은 날 두 건 — 취소한 줄 · 조정 줄은 세지 않고, 트레이너가 달라도 센다", () => {
  const sessions = [
    { id: 10, played_at: "2026-12-04", games: 3, trainer_id: 5, created_by: "1111", memo: null },
    { id: 11, played_at: "2026-12-04", games: 3, trainer_id: 2, created_by: "portal", memo: null },
    { id: 12, played_at: "2026-12-03", games: 3, trainer_id: 5, created_by: "portal", memo: null },
    { id: 13, played_at: "2026-12-03", games: 2, trainer_id: 5, created_by: "adjreq:9", memo: "조정" },
    { id: 14, played_at: "2026-12-02", games: 3, trainer_id: 5, created_by: "portal", memo: null },
    { id: 15, played_at: "2026-12-02", games: 3, trainer_id: 5, created_by: "portal", memo: null },
    { id: 16, played_at: "2026-12-02", games: -3, trainer_id: 5, created_by: "void:15", memo: null },
  ];
  const { rows } = gv.ledgerRows({ enrolls: [{ id: 1, games_total: 33, started_on: "2026-11-01", trainer_id: 5, status: "active" }], sessions });
  const marked = gv.markSameDay(rows);
  const dup = marked.filter((r) => r.sameDay).map((r) => [r.at, r.sameDay]);
  assert.deepEqual(dup, [["2026-12-04", 2], ["2026-12-04", 2]]);
  assert.equal(marked.length, rows.length);
  assert.deepEqual(marked.map((r) => r.balance), rows.map((r) => r.balance));   // 숫자는 건드리지 않는다
});

test("합계 — 등록 − 차감 − 예약 대기 = 남은 것(내역 마지막 누계와 같다)", () => {
  const out = gv.ledgerRows({
    carry: { games: 4, on: "2026-07-20", trainerId: 5 },
    enrolls: [{ id: 1, games_total: 33, started_on: "2026-11-01", trainer_id: 5, status: "active" }],
    sessions: [
      { id: 10, played_at: "2026-11-05", games: 3, trainer_id: 5, created_by: "portal", memo: null },
      { id: 11, played_at: "2026-11-06", games: -2, trainer_id: 5, created_by: "adjreq:3", memo: "조정(보상)" },
    ],
    holds: [{ id: 30, games_held: 3, slot_start: "2026-12-06T11:00:00Z", trainer_id: 5, status: "booked" }],
  });
  const t = gv.ledgerTotals(out.rows);
  assert.deepEqual(t, { registered: 37, used: 1, held: 3, remaining: 33 });
  assert.equal(t.registered - t.used - t.held, t.remaining);
  assert.equal(t.remaining, out.remaining);
  assert.deepEqual(gv.ledgerTotals([]), { registered: 0, used: 0, held: 0, remaining: 0 });
});

test("이번 달 내 수업 — 내 기록 · 이번 달 · 수업 행(liveIds)만", () => {
  const sessions = [
    { id: 1, student_id: 100, trainer_id: 5, played_at: "2026-12-01", games: 3 },
    { id: 2, student_id: 100, trainer_id: 5, played_at: "2026-12-04", games: 3 },
    { id: 3, student_id: 101, trainer_id: 5, played_at: "2026-12-03", games: 5 },
    { id: 4, student_id: 102, trainer_id: 2, played_at: "2026-12-03", games: 3 },     // 다른 트레이너
    { id: 5, student_id: 103, trainer_id: 5, played_at: "2026-11-30", games: 3 },     // 지난달
    { id: 6, student_id: 104, trainer_id: 5, played_at: "2026-12-02", games: 2 },     // 조정(liveIds 밖)
  ];
  const live = new Set([1, 2, 3, 4, 5]);
  assert.deepEqual(gv.monthOfTrainer(sessions, live, 5, "2026-12"), { month: "2026-12", lessons: 3, games: 11, students: 2 });
  assert.deepEqual(gv.monthOfTrainer([], live, 5, "2026-12"), { month: "2026-12", lessons: 0, games: 0, students: 0 });
});
