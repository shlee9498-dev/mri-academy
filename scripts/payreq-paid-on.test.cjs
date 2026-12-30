// node --test scripts/payreq-paid-on.test.cjs — 결제한 날을 신청에서 받고 승인 단계에서 고치기(계약 §9.91.8). 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePayreqBody } = require("../payreq-intake.cjs");
const { ruleLine, fixPaidOn, needDay, dayOf, splitText } = require("../payreq-paid-on.cjs");
const { voucherRules } = require("../voucher-rules.cjs");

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
test("화면에 보인 규칙 = 실제로 들어가는 규칙 — 신청 1월 8일 · 알림 9일 · 시각을 읽었을 때와 못 읽었을 때 · 원장이 고른 뒤", async () => {
  const D8 = "2027-01-08", D9 = "2027-01-09", at = (d, hm) => `${d}T${hm}:00+09:00`;
  const run = async ({ paid_on, alert, fixed }) => {
    const q = { id: 7, kind: "판수", status: "pending", paid_on, memo: "앱 입금 신청", lesson_enrollment_id: 100 };
    const db = { payment_requests: [q], payments: [{ lesson_enrollment_id: 100, paid_at: paid_on, voided_at: null }],
      bank_alerts: alert ? [{ id: 1, match_ref: 7, occurred_at: null, posted_at: null, received_at: null, ...alert }] : [],
      admin_audit: fixed ? [{ id: 5, action: "payreq.paid_on", target: "payment_requests:7", detail: { date: fixed } }] : [] };
    const sbSelect = async (t, query) => (t === "admin_audit" && query.includes("voucher.") ? [] : db[t]);
    const d = await dayOf({ sbSelect }, q);
    const [pack] = await voucherRules({ sbSelect, sbInsert: async () => {} }).packsOf([{ id: 100, trainer_id: 4, games_total: 10, created_at: at("2027-01-10", "12:00") }]);
    return { d, line: ruleLine(q, d), pack };
  };
  const cases = [
    [{ paid_on: D8 }, D8], [{ paid_on: D9 }, D9],
    [{ paid_on: D8, alert: { occurred_at: at(D9, "00:01") } }, D9],            // 은행이 적은 시각이 9일 — 신청한 날과 상관없이 9일
    [{ paid_on: D9, alert: { occurred_at: at(D8, "23:59") } }, D8],
    [{ paid_on: D8, alert: { posted_at: at(D8, "23:59") } }, D8],
    [{ paid_on: D9, alert: { posted_at: at("2027-01-10", "09:00") } }, "2027-01-10"],
    [{ paid_on: D8, alert: { occurred_at: at(D9, "00:01") }, fixed: D8 }, D8],
    [{ paid_on: D8, alert: { posted_at: at(D9, "00:01") }, fixed: D9 }, D9],
  ];
  for (const [x, day] of cases) {
    const r = await run(x), name = JSON.stringify(x);
    assert.equal(r.d.day, day, name);
    assert.equal(r.pack.paidOn, day, name);
    assert.ok(r.line.includes(`**${day}** → ${r.pack.old ? "전 규칙 · 이용 기간 없음" : `새 규칙 · ${r.pack.endsOn}까지`}`), name + r.line);
    assert.equal(/시각을 못 읽어서/.test(r.line), !!x.alert?.posted_at && !x.fixed, name);
  }
  // 못 읽었고 8일과 9일로 갈렸다 — 날도 규칙도 말하지 않고 두 날을 보인다
  for (const alert of [{ posted_at: at(D9, "00:01") }, { received_at: at(D9, "08:00") }]) {
    const r = await run({ paid_on: D8, alert });
    assert.deepEqual([r.d.day, r.d.split], [null, [D8, D9]]);
    assert.match(r.line, /아직 못 정함/);
    assert.match(splitText(r.d), /2027-01-08 → 전 규칙 · 이용 기간 없음\n· 2027-01-09 → 새 규칙 · 2027-07-09까지/);
  }
  assert.equal(splitText({ day: D8 }), null);
  await assert.rejects(dayOf({ sbSelect: async () => { throw new Error("db down"); } }, { id: 7, kind: "판수", paid_on: D8 }), "읽지 못하면 어림하지 않는다");
  // 승인 저장 앞에서 — 보인 줄과 다르면 다시 보인다 · 갈렸으면 승인 버튼이 없다
  const srv = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "server.js"), "utf8");
  const again = srv.indexOf('if ((action === "go" || action === "sure") && !q.hold_note) {\n'.replace(/\n/g, srv.includes("\r\n") ? "\r\n" : "\n"));      // 「따로 들어온 돈이 맞아요」(sure)도 같은 확인을 거친다
  assert.ok(srv.includes('return !line || (!/못 정함/.test(line) && String(itx.message?.content || "").includes(line));'));
  assert.ok(again > 0 && again < srv.indexOf('const approve = action === "go"'));
  assert.match(srv, /payreqButtons\(reqId, pickDay \? null : sid\)/);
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
