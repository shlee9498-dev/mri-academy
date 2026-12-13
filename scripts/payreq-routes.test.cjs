// node --test scripts/payreq-routes.test.cjs — 입금 신청 라우트(student-portal.cjs · 계약 §9.5 · 2026-09-30 묶음)
//   진짜 라우트(bodyOnly · 세션 · scrub 가드 포함)를 가짜 DB 위에 띄운다. 픽스처 값은 전부 가짜다(실제 이름 · 번호 금지).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";
delete process.env.GROBLE_LINK_LESSON10; delete process.env.GROBLE_LINK_LESSON20; delete process.env.GROBLE_LINK_LESSON30; delete process.env.GROBLE_LINK_LESSON100;

// 가짜 DB — 질의 문자열을 보고 답한다
const st = { recent: [], used: [], list: [], inserts: [], insertThrow: null, remaining: [], cards: [], dms: [], payments: [], legacyReqs: [], nowMs: Date.parse("2026-12-31T23:59:59+09:00") };
let nextId = 900;
const deps = {
  now: () => st.nowMs,
  sbSelect: async (t, q) => {
    if (t === "students") return [{ name: "가나다", trainer_id: 2, discord_id: "stu-d" }];
    if (t === "staff" && q.startsWith("select=id,role,active")) return [{ id: 2, role: "trainer", active: true }];
    if (t === "staff" && q.startsWith("select=id,name,active")) return [{ id: 2, name: "트레이너B", active: true }];
    if (t === "staff") return [{ name: "트레이너B", discord_id: "tr-d" }];
    if (t === "payments") return st.payments;
    if (t === "payment_requests" && q.includes("paid_on=gte.2026-12-01")) return st.legacyReqs;
    if (t === "payment_requests" && q.includes("created_at=gte.")) { st.lastRecentQ = q; return st.recent; }
    if (t === "payment_requests" && q.includes("pay_channel=eq.groble")) { st.lastUsedQ = q; return st.used; }
    if (t === "payment_requests" && q.includes("&student_id=eq.") && q.includes("limit=20")) { st.lastListQ = q; return st.list; }
    throw new Error(`unexpected select ${t} ${q}`);
  },
  sbInsert: async (t, row) => {
    if (st.insertThrow) { const e = new Error("insert"); e.body = JSON.stringify({ code: st.insertThrow }); throw e; }
    st.inserts.push({ t, row });
    return { id: nextId++, ...row, created_at: new Date().toISOString() };
  },
  sbPatch: async () => [],
  sbRpc: async (fn) => (fn === "portal_remaining_by_trainer" ? st.remaining : null),
  limit: () => (_req, _res, next) => next(),
  payreqCard: async (row) => { st.cards.push(row); return true; },
  discordDM: async (id, text) => { st.dms.push({ id, text }); },
};

const app = express();
app.use(express.json());
const portal = require("../student-portal.cjs")(app, deps);
app.get("/api/payments/weekend-links", require("../payreq-intake.cjs").createWeekendLinksHandler());
let base, originBase, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); originBase = `http://127.0.0.1:${server.address().port}`; base = `${originBase}/api/student-portal`; });
test.after(() => server.close());
// pid = 명부 연결(가짜 students 의 discord_id) — 세션마다 지금 연결과 같은지 본다(2026-10-01)
const sid = portal.issueSession({ provider: "discord", pid: "stu-d", sub: 7, scope: "student" }, 3600);
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { "x-portal-secret": "test-portal-secret", "x-portal-session": sid, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const reset = () => { Object.assign(st, { recent: [], used: [], list: [], inserts: [], insertThrow: null, remaining: [], cards: [], dms: [], payments: [], legacyReqs: [], nowMs: Date.parse("2026-12-31T23:59:59+09:00") }); };

test("GET /pay-info — 정본 신규 단가 · 수량 한도 · 현금영수증 권함 금액 · 카드 링크는 env 가 있을 때만", async () => {
  reset();
  let r = await call("GET", "/pay-info");
  assert.equal(r.status, 200);
  assert.equal(r.json.quantityMax, 5);
  assert.deepEqual(r.json.cashReceipt, { recommendFromWon: 100000 });
  assert.equal("card" in r.json, false);                                  // 링크 0개 → card 키 없음
  assert.equal("legacyOffer" in r.json, false);                            // 신규 수강생(11/30 이전 결제 없음) → 기존 가격 미노출
  assert.deepEqual(r.json.products, [
    { key: "lesson10",  label: "레슨 10회 수강권",  won: 55000,  games: 10,  quantityMax: 5 },
    { key: "lesson20",  label: "레슨 20회 수강권",  won: 105000, games: 20,  quantityMax: 5 },
    { key: "lesson30",  label: "레슨 30회 수강권",  won: 150000, games: 30,  quantityMax: 5 },
    { key: "lesson100", label: "레슨 100회 수강권", won: 480000, games: 100, quantityMax: 1 },
  ]);
  process.env.GROBLE_LINK_LESSON30 = "https://example.test/p/30";
  r = await call("GET", "/pay-info");
  assert.deepEqual(r.json.card, { links: { lesson30: "https://example.test/p/30" } });
  process.env.GROBLE_LINK_LESSON100 = "https://example.test/p/100";
  r = await call("GET", "/pay-info");
  assert.deepEqual(r.json.card, { links: { lesson30: "https://example.test/p/30", lesson100: "https://example.test/p/100" } });
  delete process.env.GROBLE_LINK_LESSON30;
  delete process.env.GROBLE_LINK_LESSON100;
});

test("기존 수강생 12/31 1회 한정 옛 가격 경로 — 2026-12-31T23:59:59+09:00 허용 · 2027-01-01T00:00:00+09:00 자동 종료", async () => {
  reset();
  // 기존 수강생(2026-11-30 이전 레슨 결제 1건)
  st.payments = [{ id: 1, kind: "lesson", games: 10, amount: 45000, paid_at: "2026-11-15", voided_at: null }];
  // ① 2026-12-31 23:59:59 KST → GET /pay-info 에 legacyOffer 노출 + POST 허용
  st.nowMs = Date.parse("2026-12-31T23:59:59+09:00");
  let info = await call("GET", "/pay-info");
  assert.equal(info.status, 200);
  assert.equal(info.json.legacyOffer.active, true);
  assert.equal(info.json.legacyOffer.expiresAt, "2027-01-01T00:00:00+09:00");
  assert.equal(info.json.legacyOffer.limit, 1);
  assert.deepEqual(info.json.legacyOffer.products.map((p) => [p.key, p.games, p.won, p.quantityMax]), [
    ["legacy_lesson10", 10, 45000, 1],
    ["legacy_lesson21", 21, 90000, 1],
    ["legacy_lesson33", 33, 140000, 1],
  ]);
  // 수량 2 금지(1회 한정 quantityMax: 1)
  assert.equal((await call("POST", "/payment-requests", { productKey: "legacy_lesson33", quantity: 2, depositorName: "가나다" })).status, 400);
  const ok = await call("POST", "/payment-requests", { productKey: "legacy_lesson33", depositorName: "가나다" });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.json.won, ok.json.games, ok.json.quantity], [140000, 33, 1]);
  assert.match(st.inserts[0].row.memo, /기존 수강생 1회 재결제/);

  // ② 이미 1회 사용 후 재신청 → 409 legacy_already_used · GET /pay-info 에서 legacyOffer 숨김
  st.legacyReqs = [{ id: 900, status: "pending", kind: "판수", games: 33, amount: 140000, paid_on: "2026-12-31", memo: "앱 입금 신청 · 기존 수강생 1회 재결제 · 입금자 가나다" }];
  assert.equal("legacyOffer" in (await call("GET", "/pay-info")).json, false);
  const dupUse = await call("POST", "/payment-requests", { productKey: "legacy_lesson10", depositorName: "가나다" });
  assert.deepEqual([dupUse.status, dupUse.json.error.code], [409, "legacy_already_used"]);

  // ③ 신규 수강생(11/30 이전 결제 없음) → 403 legacy_not_eligible
  reset();
  st.nowMs = Date.parse("2026-12-31T23:59:59+09:00");
  const nonExist = await call("POST", "/payment-requests", { productKey: "legacy_lesson10", depositorName: "가나다" });
  assert.deepEqual([nonExist.status, nonExist.json.error.code], [403, "legacy_not_eligible"]);

  // ④ 2027-01-01 00:00:00 KST → 기존 수강생이어도 자동 종료(GET 미노출 · POST 400 legacy_offer_expired)
  reset();
  st.payments = [{ id: 1, kind: "lesson", games: 10, amount: 45000, paid_at: "2026-11-15", voided_at: null }];
  st.nowMs = Date.parse("2027-01-01T00:00:00+09:00");
  assert.equal("legacyOffer" in (await call("GET", "/pay-info")).json, false);
  const exp = await call("POST", "/payment-requests", { productKey: "legacy_lesson33", depositorName: "가나다" });
  assert.deepEqual([exp.status, exp.json.error.code], [400, "legacy_offer_expired"]);
});

test("POST — 수량 3 = 450,000원 · 90회(서버 계산) · 계좌이체 · 트레이너 DM 에 수량", async () => {
  reset();
  const r = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다" });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.won, r.json.games, r.json.quantity, r.json.method, r.json.status], [450000, 90, 3, "transfer", "pending"]);
  assert.equal(r.json.unitGames, 30);
  const row = st.inserts[0].row;
  assert.deepEqual([row.amount, row.games, row.quantity, row.pay_channel, row.deposit_ref, row.cash_receipt_number], [450000, 90, 3, "transfer", null, null]);
  assert.match(row.memo, /입금자 가나다/);
  assert.equal(st.cards.length, 1);
  assert.match(st.dms[0].text, /레슨 30회 수강권 × 3\(90회\) 450,000원/);
});

test("POST — 금액 · 판수를 보내면 400 · 수량 6 은 400 · 대기 중 신청이 있어도 막지 않는다", async () => {
  reset();
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", depositorName: "가나다", amount: 1 })).json.error.code, "invalid_body");
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", depositorName: "가나다", quantity: 6 })).json.error.code, "invalid_body");
  st.recent = [];
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다" })).status, 200);
});

test("POST — 현금영수증 번호는 DB 에만 · 응답 · 트레이너 DM 에 원문이 없다 · 형식 틀리면 cash_receipt_format", async () => {
  reset();
  const r = await call("POST", "/payment-requests", { productKey: "lesson20", depositorName: "가나다", cashReceipt: { purpose: "deduction", number: "010-0000-1111" } });
  assert.equal(r.status, 200);
  assert.deepEqual([st.inserts[0].row.cash_receipt_purpose, st.inserts[0].row.cash_receipt_number], ["deduction", "01000001111"]);
  assert.equal(JSON.stringify(r.json).includes("01000001111"), false);
  assert.equal(st.dms.some((d) => /0000|1111/.test(d.text)), false);
  const bad = await call("POST", "/payment-requests", { productKey: "lesson20", depositorName: "가나다", cashReceipt: { purpose: "proof", number: "010-0000-1111" } });
  assert.deepEqual([bad.status, bad.json.error.code], [400, "cash_receipt_format"]);
});

test("POST — 방금 같은 신청(10분) → 409 recent_duplicate · confirmDuplicate 로 다시 보내면 받는다", async () => {
  reset();
  st.recent = [{ id: 31, status: "pending", kind: "판수", games: 90, amount: 450000, created_at: new Date(st.nowMs - 60000).toISOString() }];
  const r = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "recent_duplicate");
  assert.equal(typeof r.json.error.requestId, "string");
  assert.equal(r.json.error.requestedAt, st.recent[0].created_at);
  assert.match(st.lastRecentQ, /status=in\.\(pending,approved\)/);
  assert.equal(st.inserts.length, 0);
  const again = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다", confirmDuplicate: true });
  assert.equal(again.status, 200);
  const other = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 2, depositorName: "가나다" });
  assert.equal(other.status, 200);
});

test("POST 카드 — 링크 없으면 400 · 주문번호 저장 · 같은 주문번호 409 order_used(사전 조회 · 경합 23505 둘 다)", async () => {
  reset();
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001" })).json.error.code, "invalid_body");
  process.env.GROBLE_LINK_LESSON30 = "https://example.test/p/30";
  const ok = await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.method, "card");
  const row = st.inserts[0].row;
  assert.deepEqual([row.pay_channel, row.deposit_ref, row.memo], ["groble", "G0001", "앱 카드 결제 신청"]);
  assert.match(st.dms[0].text, /카드 결제 신청이 들어왔어/);
  st.used = [{ id: 950 }];
  assert.deepEqual((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001" })).json, { error: { code: "order_used" } });
  st.used = []; st.insertThrow = "23505";
  assert.deepEqual((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0002" })).json, { error: { code: "order_used" } });
  delete process.env.GROBLE_LINK_LESSON30;
});

test("GET /payment-requests — 수량 · 방법 · 현금영수증 뒤 4자리 · 옛 행(99회·21회·33회·66회) 호환 풀이 · 가드 통과", async () => {
  reset();
  st.list = [
    { id: 31, status: "approved", kind: "판수", amount: 420000, games: 99, quantity: null, pay_channel: null, paid_on: "2026-09-30", created_at: "2026-09-30T02:49:00Z" },
    { id: 40, status: "pending", kind: "판수", amount: 90000, games: 21, quantity: 1, pay_channel: "transfer", paid_on: "2026-10-01", created_at: "2026-10-01T02:00:00Z",
      cash_receipt_purpose: "deduction", cash_receipt_number: "01000001111", cash_receipt_issued_at: "2026-10-01T03:00:00Z", memo: "앱 입금 신청 · 입금자 가나다", student_name: "가나다" },
    { id: 41, status: "pending", kind: "판수", amount: 140000, games: 33, quantity: 1, pay_channel: "groble", deposit_ref: "G0001", paid_on: "2026-10-01", created_at: "2026-10-01T02:10:00Z" },
    { id: 42, status: "approved", kind: "판수", amount: 280000, games: 66, quantity: null, pay_channel: null, paid_on: "2026-09-29", created_at: "2026-09-29T02:00:00Z" },
  ];
  const r = await call("GET", "/payment-requests");
  assert.equal(r.status, 200);
  const [a, b, c, d] = r.json.requests;
  assert.deepEqual([a.label, a.quantity, a.won, a.games, a.method, a.cashReceipt], ["레슨 99회 수강권", 1, 420000, 99, "transfer", null]);
  assert.deepEqual([a.unitGames, r.json.requests[1].unitGames], [99, 21]);
  assert.deepEqual(b.cashReceipt, { purpose: "deduction", last4: "1111", issued: true });
  assert.deepEqual([c.method, c.cashReceipt], ["card", null]);
  assert.deepEqual([d.label, d.quantity, d.games, d.unitGames], ["레슨 33회 수강권", 2, 66, 33]);
  assert.equal(/memo|student_name|select=\*/.test(st.lastListQ), false);
  const body = JSON.stringify(r.json);
  for (const leak of ["01000001111", "G0001", "memo", "student_name", "amount"]) assert.equal(body.includes(leak), false, leak);
});

test("GET /api/payments/weekend-links — 주말 자유반 · 통합반 4종 그로블 링크 슬롯(https:// 만 반환)", async () => {
  const keys = ["GROBLE_LINK_WEEKEND", "GROBLE_LINK_WEEKEND_DIRECT", "GROBLE_LINK_WEEKEND_TRIAL", "GROBLE_LINK_COMBO"];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    let r = await fetch(originBase + "/api/payments/weekend-links");
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, links: {} });

    process.env.GROBLE_LINK_WEEKEND = "https://groble.im/products/wk-main";
    process.env.GROBLE_LINK_WEEKEND_DIRECT = "https://groble.im/products/wk-direct";
    process.env.GROBLE_LINK_WEEKEND_TRIAL = "http://not-https.test/bad";
    process.env.GROBLE_LINK_COMBO = "https://groble.im/products/wk-combo";
    r = await fetch(originBase + "/api/payments/weekend-links");
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {
      ok: true,
      links: {
        weekend: "https://groble.im/products/wk-main",
        weekendDirect: "https://groble.im/products/wk-direct",
        combo: "https://groble.im/products/wk-combo",
      },
    });
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
});
