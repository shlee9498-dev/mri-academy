// node --test scripts/owner-card-payment.test.cjs — 원장이 카드 결제를 손으로 올리기(계약 §9.92) · 전부 가짜 자료
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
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
  w.createPayreq = async (row) => { if (w.throwOnce) { const e = w.throwOnce; w.throwOnce = null; w.beforeThrow?.(); throw e; } const r = { id: 700 + w.rows.length, ...row }; w.rows.push(r); return r; };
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
const BODY = { studentId: 101, games: 20, quantity: 1, amount: 105000, orderNo: "20261231ABC", paidOn: "2026-12-31" };

test("신청 한 줄 · 이무리 담당 · 카드 채널 · 1월 1일까지 결제한 것만 · 언제나 전 규칙", async () => {
  const w = world();
  await serve(w, async (post) => {
    assert.deepEqual((await post(BODY)).json, { ok: true, requestId: 700, cardSent: true });
    const r = w.rows[0];
    assert.deepEqual([r.status, r.pay_channel, r.kind, r.games, r.quantity, r.amount, r.paid_on, r.deposit_ref, r.trainer_id, r.student_id], ["pending", "groble", "판수", 20, 1, 105000, "2026-12-31", "20261231ABC", 1, 101]);
    assert.match(ruleLine(r), /전 규칙/);
    await post({ ...BODY, orderNo: "20270101ABC", games: 10, quantity: 2, amount: 100000, paidOn: "2027-01-01" });
    assert.deepEqual([w.rows[1].games, w.rows[1].quantity, w.rows[1].amount], [20, 2, 100000]);
    assert.match(ruleLine(w.rows[1]), /전 규칙/);
    for (const d of ["2027-01-02", "2027-01-09", "2027-01-12"]) assert.deepEqual(await post({ ...BODY, orderNo: "LATE-1", paidOn: d }), { status: 400, json: { error: "invalid_date" } }, d);
    assert.equal(w.rows.length, 2, "1월 2일부터 결제한 것은 레슨 회차로 넣지 않는다");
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
    // 앱 · 웹훅이 만든 대기 신청 — 카드가 못 나갔을 수 있으니 카드를 다시 보낸다(2-2). 웹훅이 사람을 못 찾은 것도 같다
    const row = { status: "pending", kind: "판수", games: 20, amount: 105000, paid_on: "2026-12-31" };
    w.rows.push({ id: 5, ...row, deposit_ref: "APP-1000", requested_by: "app:101", student_id: 101 }, { id: 6, ...row, deposit_ref: "HOOK-1", requested_by: "groble:webhook", student_id: null });
    assert.deepEqual((await post({ ...BODY, orderNo: "APP-1000" })).json, { ok: true, requestId: 5, cardSent: true, repeated: true });
    assert.deepEqual((await post({ ...BODY, orderNo: "HOOK-1" })).json, { ok: true, requestId: 6, cardSent: true, repeated: true });
    w.rows.push({ id: 8, ...row, paid_on: "2027-01-12", memo: "앱 카드 결제 신청 · 결제일 안 적음", deposit_ref: "APP-DAY", requested_by: "app:101", student_id: 101 });
    assert.equal((await post({ ...BODY, orderNo: "APP-DAY" })).json.repeated, true, "날을 모르는 신청은 날이 다르다고 막지 않는다");
    // 같은 순간에 다른 길로 들어왔다 — 다시 찾아서 그 카드를 보낸다. 409 인데 그 주문이 없으면 중복이 아니다 → 503
    w.throwOnce = Object.assign(new Error("dup"), { status: 409 });
    assert.equal((await post({ ...BODY, orderNo: "RACE-1" })).status, 503);
    const race = { id: 7, ...row, deposit_ref: "RACE-2", requested_by: "groble:webhook", student_id: 101 };
    w.throwOnce = Object.assign(new Error("dup"), { status: 409 });
    w.beforeThrow = () => w.rows.push(race);
    assert.deepEqual((await post({ ...BODY, orderNo: "RACE-2" })).json, { ok: true, requestId: 7, cardSent: true, repeated: true });
    assert.equal(w.rows.length, 5);
  });
});

test("고쳐서 다시 누르면 옛 내용으로 성공했다고 하지 않는다 — 앞의 카드를 다시 보내고 409", async () => {
  const w = world();
  await serve(w, async (post) => {
    await post({ ...BODY, games: 10, amount: 55000 });
    for (const x of [{ games: 30, amount: 150000 }, { games: 10, amount: 50000 }, { games: 10, amount: 55000, paidOn: "2026-12-30" }])
      assert.deepEqual(await post({ ...BODY, ...x }), { status: 409, json: { error: "order_diff" } });
    w.card = false;
    assert.deepEqual(await post(BODY), { status: 409, json: { error: "order_diff_unsent" } });
    assert.deepEqual([w.rows.length, w.rows[0].games, w.cards.length], [1, 10, 5]);
  });
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8");
  for (const code of ["order_used", "order_diff", "order_diff_unsent"]) assert.match(html, new RegExp(`${code}:"`));
});

test("숫자 19자리 주문번호를 글자 그대로 저장한다", async () => {
  const w = world(), orderNo = "1234567890123456789";
  await serve(w, async (post) => {
    assert.equal((await post({ ...BODY, orderNo })).status, 200);
    assert.equal((await post({ ...BODY, orderNo: Number(orderNo) })).status, 400, "숫자로는 받지 않는다");
  });
  assert.equal(w.rows[0].deposit_ref, orderNo);
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8");
  assert.ok(html.includes('orderNo:v("cp_ord")') && /<input id="cp_ord"(?![^>]*type="number")/.test(html));
});

test("손으로 올린 뒤에 진짜 알림이 와도 신청이 늘지 않는다", async () => {
  const w = world();
  await serve(w, async (post) => { await post(BODY); });
  const crypto = require("node:crypto"), now = Date.parse("2027-01-12T10:00:00+09:00"), secret = "fake-signing-secret-0123";
  const body = { id: "evt_1", type: "payment.completed", occurredAt: "2026-12-31T20:00:00+09:00", data: { object: { merchantUid: BODY.orderNo, buyer: { displayName: "홍길동" }, content: { id: "1", title: "이무리 개인레슨 20P" },
    options: [{ name: "20P", quantity: 1, unitDiscountedPrice: 105000 }], pricing: { finalAmount: 105000 }, payment: { purchasedAt: "2026-12-31T20:00:00+09:00" } } } };
  const raw = Buffer.from(JSON.stringify(body)), ts = String(now / 1000);
  const hook = createGrobleWebhook({ ...w, isDbReady: () => true, now: () => now, env: () => ({ GROBLE_WEBHOOK_SECRET: secret }), log: {}, ownerDM: async () => true, fetch: async () => ({ ok: true }) });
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
  const [a, b, c] = require("../course-hours.cjs").OLD_CARD_LESSONS;
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8");
  assert.ok(html.includes(`CP_WON={10:${a.won},20:${b.won},30:${c.won}}`));
});

test("그로블 최근 알림 주소(/recent)는 1분에 60번까지 — server.js 의 진짜 제한 함수로 잰다", async () => {
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");
  assert.match(srv, /const rateLimitLib = require\("\.\/lib\/rate-limit\.cjs"\);/, "server.js 가 공용 레이트리밋 모듈을 쓴다");
  assert.match(srv, /app\.set\("trust proxy", TRUST_PROXY_HOPS\);/, "server.js 가 trust proxy 를 설정한다");
  const mount = srv.slice(srv.indexOf('require("./groble-webhook.cjs").mountGrobleWebhook(app, {'));
  assert.match(mount.slice(0, mount.indexOf("\n});")), /\n {2}limit,\n/, "운영에서도 이 함수를 넘긴다");
  let now = Date.parse("2027-01-12T10:00:00+09:00");
  const { limit } = require("../lib/rate-limit.cjs").createRouteLimiter({ now: () => now });
  const { mountGrobleWebhook, RECENT_ENDPOINT } = require("../groble-webhook.cjs");
  const app = express();
  mountGrobleWebhook(app, { limit, env: () => ({ OWNER_API_KEY: "fake-owner-key-0123456789" }), log: {} });
  const s = app.listen(0); await new Promise((r) => s.once("listening", r));
  const get = async (key) => (await fetch(`http://127.0.0.1:${s.address().port}${RECENT_ENDPOINT}`, { headers: { "x-admin-key": key } })).status;
  try {
    const codes = [];
    for (let i = 0; i < 60; i++) codes.push(await get(i % 2 ? "fake-owner-key-0123456789" : "wrong"));
    assert.deepEqual([...new Set(codes)].sort(), [200, 403], "열쇠가 틀린 요청도 횟수에 들어간다");
    assert.deepEqual([await get("fake-owner-key-0123456789"), await get("wrong")], [429, 429], "61번째부터 막힌다");
    now += 60_000;
    assert.equal(await get("fake-owner-key-0123456789"), 200, "1분 뒤에 풀린다");
  } finally { s.close(); s.closeAllConnections?.(); }
});
