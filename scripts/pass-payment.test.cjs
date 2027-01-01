// node --test scripts/pass-payment.test.cjs — 직강 시간권 신청을 승인하면 산 시간이 들어간다(2027-01-09) · 전부 가짜 자료
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CH = require("../course-hours.cjs");
const { passPayment, retryRow, studentText, RETRY_RE, okOf } = require("../pass-payment.cjs");
const { ruleLine, needDay, dayOf, splitText } = require("../payreq-paid-on.cjs");
const { parseCardPayment } = require("../owner-card-payment.cjs");
const { appliedLine } = require("../bank-match.cjs");

const Q = (o) => ({ id: 7, status: "approved", kind: "강의", amount: 290000, quantity: 1, memo: "그로블 ORDER1 · 이무리 직강 24시간", paid_on: "2027-01-10", student_id: 101, trainer_id: 1, ...o });
function world(q, o = {}) {
  const w = { calls: [], patches: [], logs: [] };
  const log = { log: (...a) => w.logs.push(a.join(" ")), warn: (...a) => w.logs.push(a.join(" ")), error: (...a) => w.logs.push(a.join(" ")) };
  w.api = passPayment({ log,
    sbSelect: async (t) => { if (o.readFail) throw new Error("down"); return t === "payment_requests" ? (q ? [q] : []) : t === "bank_alerts" ? o.alerts || [] : t === "admin_audit" ? o.audit || [] : t === "students" ? [{ id: 101, status: o.status || "done", trainer_id: null, merged_into: null }] : []; },
    sbPatch: async (t, f, b) => { w.patches.push([t, b]); return [{}]; },
    sbRpc: async (name, args) => { w.calls.push([name, args]); if (o.rpcError) throw o.rpcError; return o.out || { ok: true, courseId: 55, paymentId: 66, hours: args.p_hours, endsOn: CH.passEndsOn(args.p_paid_on) }; } });
  return w;
}

test("신청에서 시간 알아보기 — 이름이 먼저 · 이름이 없으면 금액 · 수량 · 방송 안 나가는 값", () => {
  const of = (o) => CH.passOfRequest(Q(o)), hit = (hours, offAir = false, quantity = 1) => ({ hours, offAir, quantity });
  assert.deepEqual(of({}), hit(24));
  assert.deepEqual(of({ amount: 270000 }), hit(24), "쿠폰으로 덜 냈어도 산 시간은 그대로");
  assert.deepEqual(of({ memo: "그로블 O · 이무리 직강 8시간 · 기본", quantity: 2, amount: 198000 }), hit(16, false, 2));
  assert.deepEqual(of({ memo: "원장이 손으로 올림 · 이무리 직강 8시간 × 2", quantity: 2, amount: 198000 }), hit(16, false, 2));
  const by = (amount, o) => of({ memo: "통장 알림 #3 추론", amount, ...o });
  assert.deepEqual([99000, 290000, 550000, 150000, 440000, 830000].map((n) => by(n)), [hit(8), hit(24), hit(48), hit(8, true), hit(24, true), hit(48, true)]);
  assert.deepEqual(of({ memo: "이무리 직강 24시간(방송 안 나감)", amount: 440000 }), hit(24, true));
  for (const [what, o] of [["통합반", { memo: "x", amount: 429000 }], ["이름보다 더 냈다", { amount: 300000 }], ["모르는 시간", { memo: "이무리 직강 15시간", amount: 185000 }],
    ["레슨", { kind: "판수" }], ["상담", { kind: "상담", amount: 99000 }], ["수량 0", { quantity: 0 }]]) assert.equal(of(o), null, what);
});

test("승인 단계 한 줄 — 몇 시간이 언제까지 들어가는지 · 1월 9일 전 결제는 안 들어간다 · 날을 모르면 멈춘다", () => {
  assert.match(ruleLine(Q()), /\*\*2027-01-10\*\* → 직강 시간권 24시간 · 새 규칙 · 2027-07-10까지/);
  assert.match(ruleLine(Q({ memo: "통장", amount: 150000, paid_on: "2027-01-09" })), /8시간\(방송 안 나감\) · 새 규칙 · 2027-07-09까지/);
  assert.match(ruleLine(Q({ paid_on: "2027-01-08" })), /1월 9일 전에 결제한 것이라 시간권으로 안 들어감/);
  assert.match(needDay(Q({ memo: "그로블 O · 결제일 안 적음 · 이무리 직강 24시간" })), /결제한 날을 아직 몰라/);
  assert.deepEqual([ruleLine(Q({ memo: "통합반", amount: 429000 })), needDay(Q({ memo: "결제일 안 적음", amount: 429000 }))], ["", null], "시간권이 아닌 강의는 전과 같다");
});

test("통장 시각을 못 읽었고 1월 8일과 9일로 갈리면 — 원장이 고를 때까지 정하지 않는다", async () => {
  const q = Q({ memo: "통장 알림 #3", paid_on: "2027-01-08" }), sel = (rows) => ({ sbSelect: async (t) => (t === "bank_alerts" ? rows : []) });
  const d = await dayOf(sel([{ id: 3, occurred_at: null, posted_at: "2027-01-09T00:10:00+09:00" }]), q);
  assert.deepEqual([d.day, d.split], [null, ["2027-01-08", "2027-01-09"]]);
  assert.match(splitText(d, q), /2027-01-08 → 1월 9일 전에 결제한 것[\s\S]*2027-01-09 → 직강 시간권 24시간/);
  assert.equal((await dayOf(sel([{ id: 3, occurred_at: "2027-01-09T00:10:00+09:00" }]), q)).day, "2027-01-09");
  const w = world(q, { alerts: [{ id: 3, occurred_at: null, posted_at: "2027-01-09T00:10:00+09:00" }] });
  assert.equal((await w.api.apply(7, "9")).code, "day_unknown");
  assert.equal(w.calls.length, 0);
});

test("승인하면 DB 함수를 한 번 부른다 — 결제한 날은 원장이 고친 날이 먼저 · 쉬던 분은 다시 진행 중 · 로그에 이름 없음", async () => {
  const w = world(Q(), { audit: [{ id: 1, detail: { date: "2027-01-09" } }] });
  const r = await w.api.apply(7, "9");
  assert.deepEqual(w.calls, [["course_pass_apply", { p_payreq_id: 7, p_hours: 24, p_paid_on: "2027-01-09", p_off_air: false, p_level: null, p_actor: "9" }]]);
  assert.deepEqual([r.ok, r.hours, r.endsOn, r.paymentId, r.line], [true, 24, "2027-07-09", 66, "직강 24시간 들어감 · 강의 #55 · 2027-07-09까지"]);
  assert.deepEqual(w.patches, [["students", { status: "active", trainer_id: 1 }]]);
  assert.equal(studentText(r), "입금을 확인했어요. 직강 24시간이 들어갔어요. 2027년 7월 9일까지 쓸 수 있어요.");
  assert.deepEqual(retryRow(7, r), []);
  // 다시 눌러도 먼저 넣은 것을 알려 준다
  const again = await world(Q(), { out: { ok: true, courseId: 55, repeated: true } }).api.apply(7, "9");
  assert.deepEqual([again.repeated, again.line], [true, "직강 24시간 이미 들어가 있음 · 강의 #55 · 2027-07-10까지"]);
});

test("못 넣었을 때 — 까닭을 적고, 다시 누르면 될 수 있는 것만 버튼을 단다", async () => {
  const err = (o) => Object.assign(new Error("x"), o);
  for (const [name, q, o, code, retry, called] of [
    ["표가 아직 없다", Q(), { rpcError: err({ status: 404 }) }, "not_ready", true, 1],
    ["답을 못 받았다", Q(), { rpcError: err({ status: 502 }) }, "failed", true, 1],
    ["읽지 못했다", Q(), { readFail: true }, "failed", true, 0],
    ["마감한 달", Q(), { out: { error: "period_locked" } }, "period_locked", true, 1],
    ["같은 주문", Q(), { out: { error: "order_used" } }, "order_used", false, 1],
    ["날을 모른다", Q({ memo: "결제일 안 적음 · 이무리 직강 24시간" }), {}, "day_unknown", false, 0],
    ["승인 전", Q({ status: "pending" }), {}, "not_approved", false, 0],
    ["신청이 없다", null, {}, "not_found", false, 0],
  ]) {
    const w = world(q, o), r = await w.api.apply(7, "9");
    assert.deepEqual([r.ok, r.code, r.retry, w.calls.length, w.patches.length], [false, code, retry, called, 0], name);
    assert.equal(retryRow(7, r).length, retry ? 1 : 0, name);
    assert.match(r.line, /아직 안 들어갔음/, name);
  }
  assert.equal(RETRY_RE.exec(retryRow(7, { ok: false, retry: true })[0].components[0].custom_id)[1], "7");
  for (const q of [Q({ paid_on: "2027-01-08" }), Q({ kind: "판수" }), Q({ memo: "통합반", amount: 429000 })]) { const w = world(q); assert.equal(await w.api.apply(7, "9"), null); assert.equal(w.calls.length, 0); }
});

test("금액이나 입금이 안 맞으면 — 멈추고, 원장이 확인한 것만 넘어가는 버튼을 단다", async () => {
  const idOf = (r) => retryRow(7, r)[0].components[0];
  // 금액을 확인했어도 입금이 겹치면 다시 멈춘다. 두 번째 버튼에는 둘 다 적힌다
  const a = await world(Q({ amount: 270000 }), { out: { error: "price_mismatch" } }).api.apply(7, "9");
  assert.deepEqual([a.ok, a.retry, a.force, idOf(a).label, idOf(a).custom_id], [false, false, ["price"], "확인했어, 그대로 넣기", "payreq_pass_ok:7:price"]);
  assert.match(a.line, /낸 금액이 값표와 다름 · 돈이 맞게 들어왔는지 보고/);
  const w = world(Q({ amount: 270000 }), { out: { error: "deposit_used" } }), b = await w.api.apply(7, "9", { ok: okOf(idOf(a).custom_id) });
  assert.equal(w.calls[0][1].p_owner_ok, "price");
  assert.equal(idOf(b).custom_id, "payreq_pass_ok:7:price,deposit");
  const c = world(Q({ amount: 270000 }), { out: { ok: true, courseId: 55, deposit: "none" } }), d = await c.api.apply(7, "9", { ok: okOf(idOf(b).custom_id) });
  assert.equal(c.calls[0][1].p_owner_ok, "price,deposit");
  assert.match(d.line, /24시간 들어감 · 강의 #55 · 2027-07-10까지 · 이어진 입금 기록이 없으니 통장을 한 번 봐줘/);
  for (const [error, kind] of [["deposit_unclear", "deposit"], ["order_needed", "order"]]) assert.deepEqual((await world(Q(), { out: { error } }).api.apply(7, "9")).force, [kind]);
  // 전액 환불한 결제는 확인 버튼도 다시 넣기 버튼도 없다. 이미 확인한 것이 있어도 같다
  for (const ok of [[], ["price", "deposit", "order"]]) { const r = await world(Q(), { out: { error: "refunded" } }).api.apply(7, "9", { ok }); assert.deepEqual([r.ok, r.code, r.retry, r.force, retryRow(7, r)], [false, "refunded", false, undefined, []]); assert.match(r.line, /이미 전액 환불한 결제라 넣지 않음/); }
  // 이름이 다른데 금액만 같아서 이어진 입금 · 넣기 전에 일부 환불된 결제
  const e = await world(Q(), { out: { ok: true, courseId: 55, deposit: "linked", nameDiffers: true, refundCheck: true } }).api.apply(7, "9");
  assert.equal(e.line.split("\n")[1], "이름이 다름 · 입금한 분이 맞는지 통장을 한 번 봐줘");
  assert.match(e.line.split("\n")[2], /^일부 환불된 결제야 · 관리 화면 도구 탭의 「환불 미리 보기」에 명부 번호\(\d+\)를 넣고 「환불 금액 보기」를 누르면 「환불했어」와 「계속 쓰셔」 단추가 나와$/);
  // 버튼 글자를 바꿔 보내도 정해 둔 셋만 읽는다 · 「시간 다시 넣기」는 아무것도 넘기지 않는다
  assert.deepEqual([okOf("payreq_pass_ok:7:price,all"), okOf("payreq_pass:7"), okOf("payreq_pass_ok:7"), okOf(null)], [["price"], [], [], []]);
  for (const id of ["payreq_pass:7", "payreq_pass_ok:7:price,deposit"]) assert.equal(RETRY_RE.exec(id)[1], "7");
});

test("환불한 시간권 — 신청 번호와 날, 일부인지, 금액과 알림 열쇠를 DB 에 넘긴다 · 함수가 없으면 조용히 지나가고 다른 오류는 던진다", async () => {
  const mark = async (out, ...more) => { const seen = []; const api = passPayment({ log: console, sbRpc: async (...a) => { seen.push(a); if (out instanceof Error) throw out; return out; } }); return [await api.markRefunded("7", "2027-02-01", ...more), seen]; };
  assert.deepEqual(await mark("in"), ["in", [["course_refund_mark", { p_payreq_id: 7, p_day: "2027-02-01", p_partial: false, p_won: null, p_key: null }]]]);
  const part = (await mark("wait", true, { won: 30000, key: "k1" }));
  assert.deepEqual([part[0], part[1][0][1].p_partial, part[1][0][1].p_won, part[1][0][1].p_key], ["wait", true, 30000, "k1"]);
  assert.equal((await mark(null))[0], null);
  const err = (o) => Object.assign(new Error("x"), o);
  assert.equal((await mark(err({ status: 404, body: '{"code":"PGRST202"}' })))[0], null);
  await assert.rejects(mark(err({ status: 502, body: "" })));
});

test("통장 글 버튼의 결과 줄 — 시간이 들어갔는지 그대로 보인다", () => {
  const base = { ok: true, requestId: 7, student: { id: 101, name: "가짜이름" }, product: { kind: "강의", label: "이무리 직강 24시간" }, paymentId: 66 };
  assert.match(appliedLine({ ...base, pass: { ok: true, line: "직강 24시간 들어감 · 강의 #55 · 2027-07-10까지" } }), /\n직강 24시간 들어감 · 강의 #55/);
  assert.match(appliedLine({ ...base, paymentId: null, product: { kind: "강의", label: "통합반" } }), /강의 결제라 본표는 수동 편입이에요/);
});

test("「카드 결제 넣기」 — 시간권은 1월 9일부터 결제한 것만 · 회차와 함께 못 보낸다", () => {
  const B = (o) => ({ studentId: 101, hours: 24, orderNo: "ORDER-1", paidOn: "2027-01-09", ...o }), T = "2027-01-12";
  assert.deepEqual(parseCardPayment(B(), T), { studentId: 101, kind: "강의", games: null, hours: 24, name: "이무리 직강 24시간", quantity: 1, amount: 290000, orderNo: "ORDER-1", paidOn: "2027-01-09" });
  assert.deepEqual([parseCardPayment(B({ hours: 8, quantity: 2 }), T).hours, parseCardPayment(B({ hours: 8, quantity: 2 }), T).amount], [16, 198000]);
  for (const [o, code] of [[{ paidOn: "2027-01-08" }, "invalid_date"], [{ paidOn: "2027-01-13" }, "future_date"], [{ hours: 15 }, "invalid_body"], [{ games: 10 }, "invalid_body"], [{ hours: null }, "invalid_body"], [{ amount: 290001 }, "invalid_amount"]])
    assert.throws(() => parseCardPayment(B(o), T), (e) => e.code === code, JSON.stringify(o));
  assert.throws(() => parseCardPayment({ studentId: 101, games: 10, orderNo: "ORDER-1", paidOn: "2027-01-09" }, T), (e) => e.code === "invalid_date", "회차는 여전히 1월 1일까지");
});

test("운영 — 승인 카드와 통장 글 버튼이 같은 함수를 부르고, 승인이 저장된 다음에만 부른다", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.equal(src.match(/passPay\.apply\(/g).length, 3);
  const at = src.indexOf("passed = await passPay.apply(");
  assert.ok(at > src.indexOf("patched = done.patched;") && at > src.indexOf("if (Array.isArray(patched) && !patched.length)"));
  assert.match(src, /passPay\.apply\(reqId, itx\.user\.id, \{ ok: passPayMod\.okOf\(itx\.customId\) \}\)/);
  assert.match(src, /applyPass: \(requestId, by\) => passPay\.apply/);
});
