// node --test scripts/payreq-paid-on.test.cjs — 결제한 날을 신청에서 받고 승인 단계에서 고치기(계약 §9.91.8). 값은 전부 가짜다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePayreqBody } = require("../payreq-intake.cjs");
const { ruleLine, fixPaidOn, needDay } = require("../payreq-paid-on.cjs");

const products = [{ key: "lesson10", kind: "판수", games: 10, amount: 1000, label: "가짜 10회" }];
const links = { lesson10: "https://groble.im/products/fake" };
const nowMs = Date.parse("2027-01-10T15:30:00Z");                              // KST 1월 11일 0시 30분
const card = (o) => parsePayreqBody({ productKey: "lesson10", method: "card", orderNo: "order_1234", ...o }, { products, links, nowMs });

test("카드 신청의 결제한 날 — 안 와도 받는다 · 오늘까지 · 없는 날 · 앞날 · 너무 오래된 날은 안 받는다", () => {
  assert.deepEqual([card({}).ok, card({}).paidOn], [true, null]);
  assert.equal(card({ paidOn: "2027-01-08" }).paidOn, "2027-01-08");
  assert.equal(card({ paidOn: "2027-01-11" }).ok, true);
  for (const paidOn of ["2027-01-12", "2027-02-30", "2026-10-01", "1/8", 20270108]) assert.equal(card({ paidOn }).code, "invalid_body", String(paidOn));
});
test("계좌이체는 결제한 날을 받지 않는다 — 통장 알림의 날을 쓴다", () => {
  const t = (o) => parsePayreqBody({ productKey: "lesson10", depositorName: "가짜이름", ...o }, { products, links, nowMs });
  assert.equal(t({}).ok, true);
  assert.equal(t({ paidOn: "2027-01-08" }).ok, false);
});
test("승인 단계 한 줄 — 어느 규칙인지 · 모르면 모름이라고 적고 승인을 멈춘다", () => {
  assert.match(ruleLine({ kind: "판수", paid_on: "2027-01-08" }), /2027-01-08\*\* → 전 규칙 · 이용 기간 없음/);
  assert.match(ruleLine({ kind: "판수", paid_on: "2027-01-09" }), /새 규칙 · 2027-07-09까지/);
  const unknown = { kind: "판수", paid_on: "2027-01-09", memo: "앱 카드 결제 신청 · 결제일 안 적음" };
  assert.match(ruleLine(unknown), /결제한 날: \*\*모름\*\*/);
  assert.ok(!/2027|규칙/.test(ruleLine(unknown)), "신청한 날로 규칙을 말하지 않는다");
  assert.match(needDay(unknown), /결제한 날을 아직 몰라[\s\S]*결제한 날 고치기/);
  assert.equal(needDay({ ...unknown, memo: "앱 카드 결제 신청" }), null);
  assert.equal(needDay({ ...unknown, kind: "상담" }), null);
  const srv = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "server.js"), "utf8");
  const stop = srv.indexOf('if ((action === "go" || action === "sure") && payreqPaidOn.needDay(q))');
  assert.ok(stop > 0 && stop < srv.indexOf('const approve = action === "go"'), "승인을 저장하기 전에 멈춘다");
  assert.equal(ruleLine({ kind: "상담", paid_on: "2027-01-09" }), "");
});
test("모르던 날을 적으면 표시도 같이 지운다 — 신청한 날과 같은 날이어도", async () => {
  const patches = [], q = { id: 7, status: "pending", paid_on: "2027-01-11", memo: "앱 카드 결제 신청 · 결제일 안 적음" };
  const deps = { today: "2027-01-11", sbSelect: async () => [q], sbInsert: async () => {}, sbPatch: async (_t, _f, p) => { patches.push(p); } };
  assert.deepEqual(await fixPaidOn(deps, 7, "2027-01-11", { id: "o1" }), { ok: true, changed: true, before: null, date: "2027-01-11" });
  assert.deepEqual(patches, [{ paid_on: "2027-01-11", memo: "앱 카드 결제 신청" }]);
});
test("고치기 — 누가 언제 무엇을 바꿨는지 먼저 남긴다 · 기록을 못 남기면 바꾸지 않는다 · 처리된 신청은 안 바꾼다", async () => {
  const log = [], q = { id: 7, status: "pending", paid_on: "2027-01-11" };
  const deps = { today: "2027-01-11", sbSelect: async () => [q], sbInsert: async (t, r) => { log.push([t, r.action, r.target, r.detail, r.actor_id]); }, sbPatch: async (t, f, p) => { log.push([t, f, p]); } };
  const who = { id: "o1", name: "원장" };
  assert.deepEqual(await fixPaidOn(deps, 7, "2027-01-08", who), { ok: true, changed: true, before: "2027-01-11", date: "2027-01-08" });
  assert.deepEqual(log, [["admin_audit", "payreq.paid_on", "payment_requests:7", { date: "2027-01-08", before: "2027-01-11" }, "o1"], ["payment_requests", "id=eq.7&status=eq.pending", { paid_on: "2027-01-08" }]]);
  log.length = 0;
  await assert.rejects(fixPaidOn({ ...deps, sbInsert: async () => { throw new Error("audit down"); } }, 7, "2027-01-08", who));
  for (const d of ["2027-01-12", "2027-1-8", ""]) assert.equal((await fixPaidOn(deps, 7, d, who)).ok, false);
  q.status = "approved";
  assert.equal((await fixPaidOn(deps, 7, "2027-01-08", who)).code, "not_pending");
  assert.deepEqual(log, []);
});
