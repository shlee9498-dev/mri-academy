// node --test scripts/payreq-routes.test.cjs — 입금 신청 라우트(student-portal.cjs · 계약 §9.5 · 2026-09-30 묶음)
//   진짜 라우트(bodyOnly · 세션 · scrub 가드 포함)를 가짜 DB 위에 띄운다. 픽스처 값은 전부 가짜다(실제 이름 · 번호 금지).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const sale = require("./lesson-sale.cjs");   // 앱이 레슨을 팔던 때의 목록으로 신청 길을 본다. 운영 목록은 맨 아래 시험

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";
delete process.env.GROBLE_LINK_LESSON10; delete process.env.GROBLE_LINK_LESSON21; delete process.env.GROBLE_LINK_LESSON30;

// 가짜 DB — 질의 문자열을 보고 답한다
const st = { recent: [], used: [], list: [], inserts: [], insertThrow: null, remaining: [], cards: [], dms: [], selectDelayMs: 0, cardHandler: null };
let nextId = 900;
const deps = {
  sbSelect: async (t, q) => {
    if (t === "students") {
      if (q.includes("id=eq.8")) return [{ name: "다른학생", trainer_id: 2, discord_id: "stu-d8" }];
      return [{ name: "가나다", trainer_id: 2, discord_id: "stu-d" }];
    }
    if (t === "staff" && q.startsWith("select=id,role,active")) return [{ id: 2, role: "trainer", active: true }];
    if (t === "staff" && q.startsWith("select=id,name,active")) return [{ id: 2, name: "트레이너B", active: true }];
    if (t === "staff" && q.includes("role=eq.owner")) return st.noLead ? [] : [{ id: 1 }];
    if (t === "staff" && q.includes("id=eq.1")) return [{ name: "이무리", discord_id: "lead-d" }];
    if (t === "staff") return [{ name: "트레이너B", discord_id: "tr-d" }];
    if (t === "payment_requests" && q.includes("created_at=gte.")) {
      st.lastRecentQ = q;
      if (st.selectDelayMs > 0) await new Promise((r) => setTimeout(r, st.selectDelayMs));
      return st.recent;
    }
    if (t === "payment_requests" && q.includes("pay_channel=eq.groble")) { st.lastUsedQ = q; return st.used; }
    if (t === "payment_requests" && q.includes("&student_id=eq.") && q.includes("limit=20")) { st.lastListQ = q; return st.list; }
    if (st.records) { st.recordReads++; if (st.records === "down") throw Object.assign(new Error("db"), { status: 500 }); return st.records[t] || []; }
    throw new Error(`unexpected select ${t} ${q}`);
  },
  now: () => st.now ?? Date.now(),
  sbInsert: async (t, row) => {
    if (st.insertThrow) { const e = new Error("insert"); e.body = JSON.stringify({ code: st.insertThrow }); throw e; }
    st.inserts.push({ t, row });
    return { id: nextId++, ...row, created_at: new Date().toISOString() };
  },
  sbPatch: async () => [],
  sbRpc: async (fn) => (fn === "portal_remaining_by_trainer" ? st.remaining : null),
  limit: () => (_req, _res, next) => next(),
  payreqCard: async (row) => {
    st.cards.push(row);
    if (st.cardHandler) return st.cardHandler(row);
    return true;
  },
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
const sid8 = portal.issueSession({ provider: "discord", pid: "stu-d8", sub: 8, scope: "student" }, 3600);
const call = async (method, path, body, { headers: extra = {}, session = sid } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { "x-portal-secret": "test-portal-secret", "x-portal-session": session, "content-type": "application/json", ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const reset = () => { Object.assign(st, { recent: [], used: [], list: [], inserts: [], insertThrow: null, remaining: [], cards: [], dms: [], selectDelayMs: 0, cardHandler: null }); };

test("GET /pay-info — 단가 · 수량 한도 · 현금영수증 권함 금액 · 카드 링크는 env 가 있을 때만", async () => {
  reset();
  let r = await call("GET", "/pay-info");
  assert.deepEqual(r.json.groupLengths, require("../lesson-rules.js").GROUP_P);          // 그룹 레슨 회차 — /availability 와 같은 값 · 같은 모양
  assert.equal(r.status, 200);
  assert.equal(r.json.quantityMax, 5);
  assert.deepEqual(r.json.cashReceipt, { recommendFromWon: 100000 });
  assert.equal("card" in r.json, false);                                  // 링크 0개 → card 키 없음
  assert.deepEqual(r.json.products.find((p) => p.key === "lesson30"), { key: "lesson30", label: "레슨 30회 수강권", won: 150000, games: 30, quantityMax: 5 });
  // 100회 — 한 번에 1개까지 · 계좌이체로만 · 옛 상품(21 · 33 · 99)은 목록에 없다(§9.92)
  assert.deepEqual(r.json.products.find((p) => p.key === "lesson100"), { key: "lesson100", label: "레슨 100회 수강권", won: 480000, games: 100, quantityMax: 1 });
  assert.deepEqual(r.json.products.map((p) => [p.key, p.won]), [["lesson10", 55000], ["lesson20", 105000], ["lesson30", 150000], ["lesson100", 480000]]);
  process.env.GROBLE_LINK_LESSON30 = "https://example.test/p/30";
  r = await call("GET", "/pay-info");
  assert.deepEqual(r.json.card, { links: { lesson30: "https://example.test/p/30" } });
  // 100회는 env 를 넣어도 카드가 열리지 않는다(계좌이체로만)
  process.env.GROBLE_LINK_LESSON100 = "https://example.test/p/100";
  r = await call("GET", "/pay-info");
  assert.deepEqual(r.json.card, { links: { lesson30: "https://example.test/p/30" } });
  delete process.env.GROBLE_LINK_LESSON30;
  delete process.env.GROBLE_LINK_LESSON100;
});

test("GET /pay-info levelTestFirst — 1월 9일부터 아무 기록도 없는 분에게만 · 못 읽으면 보내지 않는다", async () => {
  reset();
  const none = { students: undefined };
  const at = async (iso, records) => { Object.assign(st, { now: Date.parse(iso), records, recordReads: 0 }); const r = await call("GET", "/pay-info", undefined, { session: portal.issueSession({ provider: "discord", pid: "stu-d", sub: 7, scope: "student" }, 3600 * 24 * 60) }); return r; };
  try {
    let r = await at("2027-01-08T23:59:59+09:00", none);
    assert.deepEqual([r.status, "levelTestFirst" in r.json, st.recordReads], [200, false, 0], "1월 9일 전에는 기록도 읽지 않는다");
    r = await at("2027-01-09T00:00:00+09:00", none);
    assert.deepEqual([r.status, r.json.levelTestFirst], [200, true]);
    for (const t of ["lesson_enrollments", "lesson_sessions", "payments", "consults", "intake_applications", "courses"]) {
      r = await at("2027-01-09T00:00:00+09:00", { [t]: [{ id: 1, student_id: 7 }] });
      assert.equal("levelTestFirst" in r.json, false, t);
    }
    r = await at("2027-01-09T00:00:00+09:00", "down");
    assert.deepEqual([r.status, "levelTestFirst" in r.json, r.json.products.length], [200, false, 4], "기록을 못 읽어도 나머지는 그대로 온다");
    // 막지 않는다 — 기록이 없는 분도 신청은 그대로 된다
    await at("2027-01-09T00:00:00+09:00", none);
    assert.equal((await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다" }, { session: portal.issueSession({ provider: "discord", pid: "stu-d", sub: 7, scope: "student" }, 3600 * 24 * 60) })).status, 200);
  } finally { delete st.now; delete st.records; }
});

test("POST — 수량 3 = 450,000원 · 90회(서버 계산) · 계좌이체 · 트레이너 DM 에 수량", async () => {
  reset();
  const r = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다" });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.won, r.json.games, r.json.quantity, r.json.method, r.json.status], [450000, 90, 3, "transfer", "pending"]);
  assert.equal(r.json.unitGames, 30);                                                  // 1개 판수(계약 §9.27)
  const row = st.inserts[0].row;
  assert.deepEqual([row.amount, row.games, row.quantity, row.pay_channel, row.deposit_ref, row.cash_receipt_number], [450000, 90, 3, "transfer", null, null]);
  assert.match(row.memo, /입금자 가나다/);
  assert.equal(st.cards.length, 1);
  assert.match(st.dms[0].text, /레슨 30회 수강권 × 3\(90회\) 450,000원/);   // 수강권 통일 — 상품명·수량 표기(회)
});

test("POST — 금액 · 판수를 보내면 400 · 수량 6 은 400 · 대기 중 신청이 있어도 막지 않는다", async () => {
  reset();
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", depositorName: "가나다", amount: 1 })).json.error.code, "invalid_body");
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", depositorName: "가나다", quantity: 6 })).json.error.code, "invalid_body");
  st.recent = [];                                                          // 10분 밖의 대기 신청은 recent 에 안 잡힌다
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
  st.recent = [{ id: 31, status: "pending", kind: "판수", games: 90, amount: 450000, created_at: new Date(Date.now() - 60000).toISOString() }];
  const r = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다" });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "recent_duplicate");
  assert.equal(typeof r.json.error.requestId, "string");
  assert.equal(r.json.error.requestedAt, st.recent[0].created_at);
  assert.match(st.lastRecentQ, /status=in\.\(pending,approved\)/);
  assert.equal(st.inserts.length, 0);
  const again = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 3, depositorName: "가나다", confirmDuplicate: true });
  assert.equal(again.status, 200);
  const other = await call("POST", "/payment-requests", { productKey: "lesson30", quantity: 2, depositorName: "가나다" });   // 금액이 다르면 같은 신청 아님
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
  assert.deepEqual([row.pay_channel, row.deposit_ref, row.memo], ["groble", "G0001", "앱 카드 결제 신청 · 결제일 안 적음"]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([st.cards.length, st.dms.length], [1, 0], "승인 글이 갔으면 원장에게 같은 글을 또 보내지 않는다");
  for (const cardHandler of [async () => false, async () => { throw new Error("dm"); }]) {   // 승인 글이 안 갔으면 이 글이라도 간다
    Object.assign(st, { cardHandler, dms: [], inserts: [] });
    assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001", confirmDuplicate: true })).status, 200);
    await new Promise((r) => setImmediate(r));
    assert.equal(st.dms.length, 1);
  }
  st.cardHandler = null;
  assert.match(st.dms[0].text, /카드 결제 신청이 들어왔어/);
  // 카드 상품은 모두 이무리 것 — 듣던 담당(2)이나 고른 담당과 관계없이 원장 앞으로
  assert.deepEqual([row.trainer_id, row.trainer_name, st.dms[0].id], [1, "이무리", "lead-d"]);
  st.noLead = true;
  assert.equal((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0009" })).status, 503);
  st.noLead = false;
  assert.equal(st.inserts.length, 1);
  // 결제한 날을 모르는 신청은 내 신청 내역에 신청한 날로 보이지 않는다
  st.list = [{ id: 1, status: "pending", kind: "판수", amount: 150000, games: 30, quantity: 1, pay_channel: "groble", paid_on: row.paid_on, }, { id: 2, status: "pending", kind: "판수", amount: 150000, games: 30, quantity: 1, pay_channel: "groble", paid_on: "2026-12-30" }];
  st.used = [{ id: 1 }];
  assert.deepEqual((await call("GET", "/payment-requests")).json.requests.map((r) => r.paidOn), ["", "2026-12-30"]);
  assert.match(decodeURIComponent(st.lastUsedQ), /^select=id&student_id=eq\.7&pay_channel=eq\.groble&memo=like\.\*결제일 안 적음\*/, "메모는 읽지 않고 표시가 있는 번호만 묻는다");
  st.used = [{ id: 950 }];
  assert.deepEqual((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001" })).json, { error: { code: "order_used" } });
  // 웹훅이 별명으로 다른 분을 골라 둔 주문 — 앱 답은 그대로, 누가 적었는지는 원장에게 한 번(2-4)
  const wasOwner = process.env.MRI_OWNER_ID; process.env.MRI_OWNER_ID = "9009"; st.dms.length = 0;
  st.used = [{ id: 951, status: "pending", student_id: 999999 }];
  for (let i = 0; i < 2; i++) assert.deepEqual((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0001" })).json, { error: { code: "order_used" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(st.dms.length, 1);
  assert.match(st.dms[0].text, /#951 의 주문번호를 명부 #\d+ 이 앱에 적었어[\s\S]*명부 #999999/);
  if (wasOwner === undefined) delete process.env.MRI_OWNER_ID; else process.env.MRI_OWNER_ID = wasOwner;
  st.used = []; st.insertThrow = "23505";
  assert.deepEqual((await call("POST", "/payment-requests", { productKey: "lesson30", method: "card", orderNo: "G0002" })).json, { error: { code: "order_used" } });
  delete process.env.GROBLE_LINK_LESSON30;
});

test("GET /payment-requests — 수량 · 방법 · 현금영수증 뒤 4자리 · 옛 행은 상품과 맞으면 그대로 · 아니면 정수배로 푼다 · 가드 통과", async () => {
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
  // 수량 칸이 없는 옛 행(#31 모양 · 99판 420,000)은 2026-10-02 정식 상품 99판 패키지와 딱 맞아 「99판 패키지 × 1」로 푼다.
  //   99판 상품이 없던 때는 33판 × 3 으로 풀었다 — 합계 · 판수는 그대로라 화면 숫자는 같다(이름표만 사이트와 같아진다).
  assert.deepEqual([a.label, a.quantity, a.won, a.games, a.method, a.cashReceipt], ["99판 패키지", 1, 420000, 99, "transfer", null]);
  assert.deepEqual([a.unitGames, r.json.requests[1].unitGames], [99, 21]);           // 1개 판수(계약 §9.27) — 앱이 나누지 않는다
  assert.deepEqual(b.cashReceipt, { purpose: "deduction", last4: "1111", issued: true });
  assert.deepEqual([c.method, c.cashReceipt], ["card", null]);
  assert.deepEqual([d.label, d.quantity, d.games, d.unitGames], ["레슨 33회 수강권", 2, 66, 33]);   // 상품에 없는 66회 = 33회 × 2(정수배)
  assert.equal(/memo|student_name|select=\*/.test(st.lastListQ), false);             // 이름 · 메모는 읽지도 않는다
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

test("POST — 동시 2건 요청 시 인플라이트 락으로 sbInsert 1회만 호출(TOCTOU 방어) · 응답 키 집합 유지", async () => {
  reset();
  st.selectDelayMs = 60;
  const [a, b] = await Promise.all([
    call("POST", "/payment-requests", { productKey: "lesson30", quantity: 1, depositorName: "가나다" }),
    call("POST", "/payment-requests", { productKey: "lesson30", quantity: 1, depositorName: "가나다" }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(st.inserts.length, 1);
  assert.equal(st.cards.length, 1);
  assert.deepEqual(a.json, b.json);
  assert.deepEqual(Object.keys(a.json).sort(), ["games", "method", "ownerNotified", "quantity", "requestId", "status", "unitGames", "won"]);
});

test("POST — 동일 Idempotency-Key 재요청 시 sbInsert 1회만 · 타 학생 격리 · 형식 위반 키 무시", async () => {
  reset();
  const headers = { "Idempotency-Key": "payreq-idem-test-0001" };
  const r1 = await call("POST", "/payment-requests", { productKey: "lesson20", depositorName: "가나다" }, { headers });
  const r2 = await call("POST", "/payment-requests", { productKey: "lesson20", depositorName: "가나다" }, { headers });
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(st.inserts.length, 1);
  assert.deepEqual(r1.json, r2.json);
  assert.deepEqual(Object.keys(r2.json).sort(), ["games", "method", "ownerNotified", "quantity", "requestId", "status", "unitGames", "won"]);

  // 다른 수강생이 같은 Idempotency-Key 를 보내도 캐시가 섞이지 않는다
  const rOther = await call("POST", "/payment-requests", { productKey: "lesson20", depositorName: "다른학생" }, { headers, session: sid8 });
  assert.equal(rOther.status, 200);
  assert.equal(st.inserts.length, 2);
  assert.notEqual(rOther.json.requestId, r1.json.requestId);

  // 8자 미만·허용 외 문자 Idempotency-Key 는 캐시 키로 쓰지 않고 정상 처리한다
  const badKey = { "Idempotency-Key": "short!" };
  const rBad1 = await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다" }, { headers: badKey });
  const rBad2 = await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다", confirmDuplicate: true }, { headers: badKey });
  assert.equal(rBad1.status, 200);
  assert.equal(rBad2.status, 200);
  assert.notEqual(rBad1.json.requestId, rBad2.json.requestId);
});

test("POST — deps.payreqCard 지연(1500ms)·reject 시 HTTP 응답 즉시(<500ms) 반환 · 서버 크래시 없음", async () => {
  reset();
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on("unhandledRejection", onUnhandled);
  let timer = null;
  try {
    st.cardHandler = () => new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("discord_slow_fail")), 1500);
      timer.unref?.();
    });
    const t0 = Date.now();
    const rSlow = await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다" });
    const dtSlow = Date.now() - t0;
    assert.equal(rSlow.status, 200);
    assert.ok(dtSlow < 500, `expected <500ms, got ${dtSlow}ms`);
    assert.equal(st.cards.length, 1);

    st.cardHandler = () => Promise.reject(new Error("discord_down"));
    const t1 = Date.now();
    const rRej = await call("POST", "/payment-requests", { productKey: "lesson10", depositorName: "가나다", confirmDuplicate: true });
    const dtRej = Date.now() - t1;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(rRej.status, 200);
    assert.ok(dtRej < 500, `expected <500ms, got ${dtRej}ms`);
    assert.equal(unhandled, 0);
  } finally {
    if (timer) clearTimeout(timer);
    process.off("unhandledRejection", onUnhandled);
  }
});

test("운영 목록 — 2027-01-02 부터 앱에는 파는 상품이 없다 · 신청은 400 · 나머지 결제 화면은 그대로 온다", async () => {
  reset(); sale.selling(false);
  try {
    process.env.GROBLE_LINK_LESSON30 = "https://example.test/p/30";
    const r = await call("GET", "/pay-info");
    assert.deepEqual([r.status, r.json.products, r.json.quantityMax], [200, [], 5]);
    for (const b of [{ productKey: "lesson10", depositorName: "가나다" }, { productKey: "lesson30", method: "card", orderNo: "G0001" }, { productKey: "directSmall", depositorName: "가나다" }])
      assert.equal((await call("POST", "/payment-requests", b)).status, 400, b.productKey);
    assert.deepEqual([st.inserts.length, st.cards.length, st.dms.length], [0, 0, 0]);
    // 전에 신청한 것의 이름은 그대로 보인다
    st.list = [{ id: 1, status: "approved", kind: "판수", amount: 105000, games: 20, quantity: 1, pay_channel: "transfer", paid_on: "2026-12-30", created_at: "2026-12-30T02:00:00Z" }];
    assert.deepEqual((await call("GET", "/payment-requests")).json.requests.map((x) => x.label), ["레슨 20회 수강권"]);
  } finally { sale.selling(true); delete process.env.GROBLE_LINK_LESSON30; }
});
