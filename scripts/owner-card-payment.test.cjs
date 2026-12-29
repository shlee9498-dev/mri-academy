// node --test scripts/owner-card-payment.test.cjs — 원장이 카드 결제를 손으로 올리기(계약 §9.92) · 전부 가짜 자료
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { mountOwnerCardPayment } = require("../owner-card-payment.cjs");
const { createGrobleWebhook } = require("../groble-webhook.cjs");
const { ruleLine } = require("../payreq-paid-on.cjs");

function world() {
  const w = { rows: [], cards: [], card: true, who: { id: "9", name: "원장" }, students: [{ id: 101, name: "홍길동" }], throwOnce: null };
  w.sbSelect = async (table, q) => {
    if (table === "students") return w.students.filter((s) => q.includes(`id=eq.${s.id}&`) || q.includes(`name=eq.${encodeURIComponent(s.name)}`));
    if (table === "staff") return [{ id: 1, name: "이무리" }];
    if (table === "payment_requests") { const refs = /deposit_ref=in\.\(([^)]+)\)/.exec(q)[1].split(",").map(decodeURIComponent); return w.rows.filter((r) => ["pending", "approved"].includes(r.status) && refs.includes(r.deposit_ref)); }
    if (table === "consults") return [];
    throw new Error(table);
  };
  w.createPayreq = async (row) => { if (w.throwOnce) { const e = w.throwOnce; w.throwOnce = null; throw e; } const r = { id: 700 + w.rows.length, ...row }; w.rows.push(r); return r; };
  w.payreqCard = async (r, o) => { w.cards.push([r.id, o]); return w.card; };
  return w;
}
async function serve(w, run) {
  const app = express(); app.use(express.json());
  mountOwnerCardPayment(app, { ...w, limit: () => (_q, _s, n) => n(), reqOwner: () => w.who, today: () => "2027-01-12" });
  const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
  const post = async (b) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/owner/card-payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, json: await r.json() }; };
  try { await run(post); } finally { srv.close(); srv.closeAllConnections?.(); }
}
const BODY = { studentId: 101, games: 20, quantity: 1, amount: 105000, orderNo: "20270108ABC", paidOn: "2027-01-08" };

test("신청 한 줄 · 이무리 담당 · 카드 채널 · 결제한 날이 규칙을 정한다", async () => {
  const w = world();
  await serve(w, async (post) => {
    assert.deepEqual((await post(BODY)).json, { ok: true, requestId: 700, cardSent: true });
    const r = w.rows[0];
    assert.deepEqual([r.status, r.pay_channel, r.kind, r.games, r.quantity, r.amount, r.paid_on, r.deposit_ref, r.trainer_id, r.student_id], ["pending", "groble", "판수", 20, 1, 105000, "2027-01-08", "20270108ABC", 1, 101]);
    assert.match(ruleLine(r), /전 규칙/);
    await post({ ...BODY, orderNo: "20270109ABC", games: 10, quantity: 2, amount: 100000, paidOn: "2027-01-09" });
    assert.deepEqual([w.rows[1].games, w.rows[1].quantity, w.rows[1].amount], [20, 2, 100000]);
    assert.match(ruleLine(w.rows[1]), /2027-07-09까지/);
  });
});

test("같은 주문번호는 한 번 — 이미 승인됨 · 앱에서 먼저 적음 · 같은 순간 · 카드가 못 갔으면 카드만 다시", async () => {
  const w = world();
  await serve(w, async (post) => {
    w.card = false;
    assert.equal((await post(BODY)).json.cardSent, false);
    w.card = true;
    assert.deepEqual((await post(BODY)).json, { ok: true, requestId: 700, cardSent: true, repeated: true });
    assert.equal(w.rows.length, 1);
    w.rows[0].status = "approved";
    assert.deepEqual(await post(BODY), { status: 409, json: { error: "order_used" } });
    w.rows.push({ id: 5, status: "pending", deposit_ref: "APP-1000", requested_by: "app:101", student_id: 101 });
    assert.equal((await post({ ...BODY, orderNo: "APP-1000" })).status, 409);
    w.throwOnce = Object.assign(new Error("dup"), { status: 409 });
    assert.equal((await post({ ...BODY, orderNo: "RACE-1" })).status, 409);
    assert.equal(w.rows.length, 2);
  });
});

test("손으로 올린 뒤에 진짜 알림이 와도 신청이 늘지 않는다", async () => {
  const w = world();
  await serve(w, async (post) => { await post(BODY); });
  const crypto = require("node:crypto"), now = Date.parse("2027-01-12T10:00:00+09:00"), secret = "fake-secret";
  const body = { id: "evt_1", type: "payment.completed", occurredAt: "2027-01-08T20:00:00+09:00", data: { object: { merchantUid: BODY.orderNo, buyer: { displayName: "홍길동" }, content: { id: "1", title: "이무리 개인레슨 20P" },
    options: [{ name: "20P", quantity: 1, unitDiscountedPrice: 105000 }], pricing: { finalAmount: 105000 }, payment: { purchasedAt: "2027-01-08T20:00:00+09:00" } } } };
  const raw = Buffer.from(JSON.stringify(body)), ts = String(now / 1000);
  const hook = createGrobleWebhook({ ...w, isDbReady: () => true, now: () => now, env: () => ({ GROBLE_WEBHOOK_SECRET: secret }), log: {}, fetch: async () => ({ ok: true }) });
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await hook.handleWebhook({ body, rawBody: raw, headers: { "x-groble-timestamp": ts, "x-groble-signature": crypto.createHmac("sha256", secret).update(`${ts}.`).update(raw).digest("hex") } }, res);
  assert.deepEqual([res.code, res.body.payreqCreated, w.rows.length, w.cards.length], [200, false, 1, 1]);
});

test("틀린 값은 아무것도 쓰지 않는다 · 원장만", async () => {
  const w = world();
  await serve(w, async (post) => {
    for (const [b, code] of [[{ games: 100 }, "invalid_body"], [{ quantity: 6 }, "invalid_body"], [{ orderNo: "가나다라" }, "invalid_body"], [{ extra: 1 }, "invalid_body"], [{ amount: 105001 }, "invalid_amount"],
      [{ amount: 0 }, "invalid_amount"], [{ paidOn: "2027-01-13" }, "future_date"], [{ paidOn: "2027-02-30" }, "invalid_date"]])
      assert.deepEqual((await post({ ...BODY, ...b })).json, { error: code }, JSON.stringify(b));
    assert.equal((await post({ ...BODY, studentId: 999 })).status, 404);
    w.who = false; assert.equal((await post(BODY)).status, 403);
    w.who = null; assert.equal((await post(BODY)).status, 401);
    assert.equal(w.rows.length + w.cards.length, 0);
  });
});

test("관리 화면의 값이 가격표와 같다", async () => {
  const { PRICES } = await import("../config/payments.js");
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8");
  assert.ok(html.includes(`CP_WON={10:${PRICES.lesson10},20:${PRICES.lesson20},30:${PRICES.lesson30}}`));
});
