// node --test scripts/groble-webhook.test.cjs — 그로블(Groble) 실시간 결제 웹훅 수신 테스트(Item #144)
//   외부 의존성 0 (Node 내장 테스트 러너 전용 · 가짜 라우터 + 가짜 Supabase/fetch).
//   픽스처는 전부 가짜 데이터(실제 이름 · 연락처 · 토큰 없음).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const mod = require("../groble-webhook.cjs");
const {
  ENDPOINT,
  RECENT_ENDPOINT,
  STATE_KEY,
  RECENT_MAX,
  maskPII,
  normalizePayload,
  classifyEvent,
  parseAmount,
  buildIdempotencyKey,
  formatDiscordAlert,
  createGrobleWebhook,
  mountGrobleWebhook,
} = mod;

const NOW = Date.parse("2026-12-09T18:30:00+09:00");
const OWNER_KEY = "fake-owner-admin-key-0123456789";
const WEBHOOK_TOKEN = "fake-groble-webhook-token-987654";

// ── 경량 가짜 Express 라우터 + 호출기 ──
function createFakeApp() {
  const routes = new Map();
  const register = (method) => (routePath, ...handlers) => {
    routes.set(`${method} ${routePath}`, handlers);
  };
  const app = {
    get: register("GET"),
    post: register("POST"),
  };

  async function invoke(method, routePath, { headers = {}, query = {}, body = undefined } = {}) {
    const handlers = routes.get(`${method} ${routePath}`);
    assert.ok(handlers, `route not registered: ${method} ${routePath}`);
    const lowerHeaders = {};
    for (const [k, v] of Object.entries(headers)) lowerHeaders[k.toLowerCase()] = v;
    const req = { method, path: routePath, headers: lowerHeaders, query, body };
    const res = {
      statusCode: 200,
      body: null,
      headersSent: false,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; this.headersSent = true; return this; },
    };
    let idx = 0;
    const runNext = async () => {
      if (idx >= handlers.length || res.headersSent) return;
      const fn = handlers[idx++];
      let calledNext = false;
      const next = () => { calledNext = true; };
      const ret = fn(req, res, next);
      if (ret && typeof ret.then === "function") await ret;
      if (calledNext && !res.headersSent) await runNext();
    };
    await runNext();
    return res;
  }

  return { app, invoke };
}

function createHarness({
  env = {},
  students = [
    { id: 101, name: "홍길동", status: "active", merged_into: null },
    { id: 102, name: "김동명", status: "active", merged_into: null },
    { id: 103, name: "김동명", status: "paused", merged_into: null },
    { id: 104, name: "합쳐진학생", status: "inactive", merged_into: 101 },
  ],
  opsState = {},
  fetchImpl = null,
  dbReady = true,
  nowStart = NOW,
  getUser = () => null,
  reqOwner = () => null,
} = {}) {
  let currentNow = nowStart;
  const logs = { log: [], warn: [], error: [] };
  const fetchCalls = [];
  const selectCalls = [];
  const stateWrites = [];

  const log = {
    log: (...a) => logs.log.push(a.join(" ")),
    warn: (...a) => logs.warn.push(a.join(" ")),
    error: (...a) => logs.error.push(a.join(" ")),
  };

  const sbSelect = async (table, query) => {
    selectCalls.push({ table, query });
    if (table !== "students") throw new Error(`unexpected table select: ${table}`);
    const m = /name=eq\.([^&]+)/.exec(query);
    const targetName = m ? decodeURIComponent(m[1]) : null;
    return students.filter((s) => (!targetName || s.name === targetName) && s.merged_into == null);
  };

  const stateGet = async (key) => opsState[key] || null;
  const stateSet = async (key, value) => {
    opsState[key] = value;
    stateWrites.push({ key, value });
  };

  const fetch = async (url, opts) => {
    const parsedBody = opts && opts.body ? JSON.parse(opts.body) : null;
    fetchCalls.push({ url, method: opts && opts.method, body: parsedBody });
    if (fetchImpl) return fetchImpl(url, opts, parsedBody);
    return { ok: true, status: 200 };
  };

  const fakeApp = createFakeApp();
  const instance = mountGrobleWebhook(fakeApp.app, {
    sbSelect,
    isDbReady: () => dbReady,
    stateGet,
    stateSet,
    fetch,
    env: () => ({ OWNER_API_KEY: OWNER_KEY, ...env }),
    now: () => currentNow,
    log,
    getUser,
    reqOwner,
  });

  return {
    ...fakeApp,
    instance,
    logs,
    fetchCalls,
    selectCalls,
    stateWrites,
    opsState,
    advanceMs(ms) { currentNow += ms; },
  };
}

// ═══════════════ 1. 순수 함수 · 페이로드 정규화 · 마스킹 ═══════════════

test("maskPII: 휴대폰·유선전화·이메일·계좌번호 마스킹하되 마크다운 **볼드**와 주문번호는 보존", () => {
  assert.equal(maskPII("홍길동 010-1234-5678"), "홍길동 [연락처]");
  assert.equal(maskPII("연락처 01098765432 / +82-10-5555-6666"), "연락처 [연락처] / [연락처]");
  assert.equal(maskPII("사무실 02-1234-5678 / 031-987-6543"), "사무실 [연락처] / [연락처]");
  assert.equal(maskPII("메일 user.name+1@example.co.kr"), "메일 [메일]");
  assert.equal(maskPII("계좌 110-123-456789 / 778899**012"), "계좌 [계좌] / [계좌]");
  assert.equal(maskPII("💳 **그로블 결제 완료** · 주문 `GRB-2026-12-0001`"), "💳 **그로블 결제 완료** · 주문 `GRB-2026-12-0001`");
  assert.equal(maskPII("ORD-2026120916123456"), "ORD-2026120916123456");
});

test("normalizePayload: 다양한 키 변형(평면/중첩) 정규화 + 금액/시각 파싱 + 옵션 오탐 방지", () => {
  const flat = normalizePayload({
    eventType: "PAYMENT_COMPLETED",
    merchantUid: "GRB-20261209-001",
    customerName: "홍길동",
    contentTitle: "정규 레슨 30P",
    optionName: "현태 트레이너",
    totalPrice: "150,000원",
    status: "PAID",
    paidAt: "2026-12-09T18:00:00+09:00",
    buyerPhone: "010-1234-5678",
    buyerEmail: "secret@example.com",
  }, NOW);

  assert.equal(flat.eventCategory, "payment_completed");
  assert.equal(flat.isTest, false);
  assert.equal(flat.orderId, "GRB-20261209-001");
  assert.equal(flat.buyerName, "홍길동");
  assert.equal(flat.productName, "정규 레슨 30P");
  assert.equal(flat.optionName, "현태 트레이너");
  assert.equal(flat.amount, 150000);
  assert.equal(flat.status, "PAID");
  assert.equal(flat.paidAt, "2026-12-09T09:00:00.000Z");
  assert.ok(!("buyerPhone" in flat) && !("buyerEmail" in flat));

  // 중첩 구조 + 옵션이 없을 때 product.title 이 optionName 으로 새지 않아야 함
  const nested = normalizePayload({
    type: "order.completed",
    data: {
      orderNumber: "ORD-NESTED-99",
      price: 55000,
      createdAt: 1796806800,
      buyer: { name: "이영희", phone: "010-9999-8888" },
      product: { title: "정규 레슨 10P" },
    },
  }, NOW);

  assert.equal(nested.eventCategory, "payment_completed");
  assert.equal(nested.orderId, "ORD-NESTED-99");
  assert.equal(nested.buyerName, "이영희");
  assert.equal(nested.productName, "정규 레슨 10P");
  assert.equal(nested.optionName, null);
  assert.equal(nested.amount, 55000);
  assert.ok(nested.paidAt && nested.paidAt.endsWith("Z"));
});

test("classifyEvent: 일반결제·취소요청·취소완료·정기결제 3종·테스트 발송 분류", () => {
  assert.equal(classifyEvent("PAYMENT_COMPLETED", "PAID", false), "payment_completed");
  assert.equal(classifyEvent("CANCEL_REQUESTED", "CANCEL_PENDING", false), "payment_cancel_requested");
  assert.equal(classifyEvent("PAYMENT_CANCELLED", "CANCELLED", false), "payment_cancelled");
  assert.equal(classifyEvent("SUBSCRIPTION_PAID", "PAID", false), "subscription_paid");
  assert.equal(classifyEvent("SUBSCRIPTION_FAILED", "FAILED", false), "subscription_failed");
  assert.equal(classifyEvent("SUBSCRIPTION_TERMINATED", "CANCELLED", false), "subscription_cancelled");
  assert.equal(classifyEvent("TEST", "", false), "test");
  assert.equal(classifyEvent("webhook.test", "", false), "test");
  assert.equal(classifyEvent("PAYMENT_COMPLETED", "PAID", true), "test");
  assert.equal(parseAmount("45,000"), 45000);
  assert.equal(parseAmount(-100), null);
});

// ═══════════════ 2. 정상 결제 완료 + 읽기전용 매칭 + 알림 ═══════════════

test("POST /api/webhooks/groble: 정상 결제 완료 — 기존 수강생 매칭 · Discord/Orca 알림 · 자동 DB 쓰기 없음", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/groble-alert",
      DISCORD_APPLY_WEBHOOK: "https://discord.example/fallback-apply",
      GROBLE_ORCA_WEBHOOK_URL: "https://orca.example/hooks/groble",
    },
  });

  const res = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: {
      event: "PAYMENT_COMPLETED",
      orderId: "GRB-20261209-1001",
      buyerName: "홍길동",
      buyerPhone: "010-1234-5678",
      productName: "정규 레슨 30P",
      optionName: "현태 트레이너",
      amount: 150000,
      status: "PAID",
      paidAt: "2026-12-09T18:25:00+09:00",
    },
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.duplicate, false);
  assert.equal(res.body.test, false);
  assert.equal(res.body.event, "payment_completed");
  assert.equal(res.body.orderId, "GRB-20261209-1001");
  assert.equal(res.body.amount, 150000);
  assert.equal(res.body.studentMatched, true);
  assert.deepEqual(res.body.notifications, { discord: "sent", orca: "sent" });

  // 읽기전용 students 조회만 발생 (payments 등 다른 테이블 접근 0건)
  assert.equal(h.selectCalls.length, 1);
  assert.equal(h.selectCalls[0].table, "students");
  assert.match(h.selectCalls[0].query, /merged_into=is\.null/);

  // 알림 2건(GROBLE_ALERT_WEBHOOK_URL 우선 + GROBLE_ORCA_WEBHOOK_URL)
  assert.equal(h.fetchCalls.length, 2);
  const discordCall = h.fetchCalls.find((c) => c.url === "https://discord.example/groble-alert");
  const orcaCall = h.fetchCalls.find((c) => c.url === "https://orca.example/hooks/groble");
  assert.ok(discordCall, "GROBLE_ALERT_WEBHOOK_URL 우선 발송");
  assert.ok(orcaCall, "GROBLE_ORCA_WEBHOOK_URL 발송");
  assert.match(discordCall.body.content, /그로블 결제 완료/);
  assert.match(discordCall.body.content, /홍길동/);
  assert.match(discordCall.body.content, /정규 레슨 30P/);
  assert.match(discordCall.body.content, /현태 트레이너/);
  assert.match(discordCall.body.content, /150,000원/);
  assert.match(discordCall.body.content, /GRB-20261209-1001/);
  assert.match(discordCall.body.content, /기존 수강생 매칭 \(#101 홍길동/);
  assert.ok(!discordCall.body.content.includes("010-1234-5678"));

  assert.equal(orcaCall.body.source, "groble-webhook");
  assert.equal(orcaCall.body.orderId, "GRB-20261209-1001");
  assert.equal(orcaCall.body.studentMatch.matched, true);
  assert.equal(orcaCall.body.studentMatch.count, 1);
  assert.ok(!JSON.stringify(orcaCall.body).includes("010-1234-5678"));
});

test("기존 DISCORD_APPLY_WEBHOOK 폴백 + 신규/동명이인 수강생 매칭 표시", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      DISCORD_APPLY_WEBHOOK: "https://discord.example/apply-shared",
    },
  });

  // 신규 구매자
  const r1 = await h.invoke("POST", ENDPOINT, {
    query: { token: WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "ORD-NEW-1", buyerName: "신규손님", productName: "레벨 테스트", amount: 20000 },
  });
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.studentMatched, false);
  assert.equal(h.fetchCalls[0].url, "https://discord.example/apply-shared");
  assert.match(h.fetchCalls[0].body.content, /신규 \(기존 수강생 미매칭\)/);

  // 동명이인 후보 2명
  const r2 = await h.invoke("POST", ENDPOINT, {
    headers: { authorization: `Bearer ${WEBHOOK_TOKEN}` },
    body: { event: "PAYMENT_COMPLETED", orderId: "ORD-DUPNAME-2", buyerName: "김동명", productName: "10P", amount: 55000 },
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.body.studentMatched, true);
  assert.match(h.fetchCalls[1].body.content, /동명이인 후보 2명 \(#102, #103\)/);
});

// ═══════════════ 3. 취소 요청 · 취소 완료 · 상태 전이 허용 ═══════════════

test("취소 요청 및 취소 완료 — 같은 주문번호라도 다른 이벤트 단계면 정상 수신", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
    },
  });

  const r1 = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "ORD-FLOW-1", buyerName: "홍길동", productName: "10P", amount: 55000, status: "PAID" },
  });
  assert.equal(r1.body.duplicate, false);
  assert.equal(r1.body.event, "payment_completed");

  const r2 = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "CANCEL_REQUESTED", orderId: "ORD-FLOW-1", buyerName: "홍길동", productName: "10P", amount: 55000, status: "CANCEL_REQUESTED" },
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.body.duplicate, false);
  assert.equal(r2.body.event, "payment_cancel_requested");
  assert.match(h.fetchCalls[1].body.content, /그로블 취소 요청/);

  const r3 = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_CANCELLED", orderId: "ORD-FLOW-1", buyerName: "홍길동", productName: "10P", amount: 55000, status: "CANCELLED" },
  });
  assert.equal(r3.statusCode, 200);
  assert.equal(r3.body.duplicate, false);
  assert.equal(r3.body.event, "payment_cancelled");
  assert.match(h.fetchCalls[2].body.content, /그로블 결제 취소 완료/);
});

// ═══════════════ 4. 테스트 발송 ═══════════════

test("테스트 발송 — DB 학생 조회 생략 · 반복 발송 허용 · /recent 기록", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
    },
  });

  const payload = { event: "TEST", orderId: "TEST-0001", productName: "웹훅 연결 테스트", message: "ping" };
  const r1 = await h.invoke("POST", ENDPOINT, { headers: { "x-groble-token": WEBHOOK_TOKEN }, body: payload });
  const r2 = await h.invoke("POST", ENDPOINT, { headers: { "x-groble-token": WEBHOOK_TOKEN }, body: payload });

  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.test, true);
  assert.equal(r1.body.duplicate, false);
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.body.test, true);
  assert.equal(r2.body.duplicate, false);
  assert.equal(h.selectCalls.length, 0, "테스트 발송은 students DB 조회를 하지 않음");
  assert.equal(h.fetchCalls.length, 2);
  assert.match(h.fetchCalls[0].body.content, /\[테스트\] 그로블 웹훅 수신 확인/);
  assert.equal(h.instance.getRecent().length, 2);
});

// ═══════════════ 5. 중복 주문 차단 (메모리 + DB 영속) ═══════════════

test("중복 주문 차단 — 메모리 중복 차단 및 재기동 후 DB(ops_state) 중복 차단", async () => {
  const sharedOpsState = {};
  const h1 = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
    },
    opsState: sharedOpsState,
  });

  const first = await h1.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "ORD-DEDUP-777", buyerName: "홍길동", productName: "30P", amount: 150000 },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.duplicate, false);
  assert.equal(h1.fetchCalls.length, 1);

  // 같은 주문번호 + 같은 의미 이벤트(별칭 키로 재전송) → 메모리에서 차단
  const second = await h1.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { type: "ORDER_PAID", merchantUid: "ORD-DEDUP-777", customerName: "홍길동", contentTitle: "30P", totalPrice: 150000 },
  });
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.ok, true);
  assert.equal(second.body.duplicate, true);
  assert.equal(h1.fetchCalls.length, 1, "중복 주문은 외부 알림을 재발송하지 않음");

  // DB 영속 플러시 완료 확인
  await h1.instance._flushPersist();
  assert.ok(sharedOpsState[STATE_KEY], "ops_state에 seen 기록됨");

  // 서버 재기동 시뮬레이션(새 인스턴스 + 같은 opsState) → DB에서 중복 감지
  const h2 = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
    },
    opsState: sharedOpsState,
  });

  const third = await h2.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "ORD-DEDUP-777", buyerName: "홍길동", productName: "30P", amount: 150000 },
  });
  assert.equal(third.statusCode, 200);
  assert.equal(third.body.ok, true);
  assert.equal(third.body.duplicate, true);
  assert.equal(h2.fetchCalls.length, 0, "재기동 후에도 DB 중복 방지로 알림 미발송");
  assert.equal(h2.instance.getRecent().length, 0);
});

// ═══════════════ 6. 토큰 불일치 401 + 미설정 경고 허용 ═══════════════

test("토큰 검증 — 불일치/누락 401 차단, 미설정 시 경고 로그 후 초기 연동 허용", async () => {
  const secured = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
    },
  });

  const noTok = await secured.invoke("POST", ENDPOINT, { body: { event: "TEST" } });
  assert.equal(noTok.statusCode, 401);
  assert.equal(noTok.body.error.code, "unauthorized");

  const badQuery = await secured.invoke("POST", ENDPOINT, { query: { token: "wrong-token" }, body: { event: "TEST" } });
  assert.equal(badQuery.statusCode, 401);

  const badHeader = await secured.invoke("POST", ENDPOINT, { headers: { "x-groble-token": "wrong" }, body: { event: "TEST" } });
  assert.equal(badHeader.statusCode, 401);

  const badBearer = await secured.invoke("POST", ENDPOINT, { headers: { authorization: "Bearer wrong" }, body: { event: "TEST" } });
  assert.equal(badBearer.statusCode, 401);

  assert.equal(secured.fetchCalls.length, 0);
  assert.equal(secured.instance.getRecent().length, 0);

  // 미설정 시 허용 + 경고 로그
  const open = createHarness({ env: {} });
  const okRes = await open.invoke("POST", ENDPOINT, { body: { event: "TEST", message: "init" } });
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.ok, true);
  assert.ok(open.logs.warn.some((l) => l.includes("GROBLE_WEBHOOK_TOKEN")), "미설정 경고 로그 출력");
});

// ═══════════════ 7. 전화번호 · 이메일 마스킹 End-to-End 검증 ═══════════════

test("전화번호·이메일 마스킹 — 응답·로그·Discord·Orca·/recent 전 구간 원문 0건", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert",
      GROBLE_ORCA_WEBHOOK_URL: "https://orca.example/hook",
    },
  });

  const secrets = ["010-1234-5678", "01099998888", "010-5555-6666", "buyer@example.com", "02-888-9999"];
  const res = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: {
      event: "PAYMENT_COMPLETED",
      orderId: "ORD-PII-001",
      buyerName: "홍길동 010-1234-5678",
      buyerPhone: "01099998888",
      buyerEmail: "buyer@example.com",
      productName: "정규 레슨 10P (문의 02-888-9999)",
      optionName: "연락처 010-5555-6666 / buyer@example.com",
      amount: 55000,
    },
  });

  assert.equal(res.statusCode, 200);
  // 구매자명에 전화번호가 섞여 있어도 이름만 추출해 기존 학생 매칭
  assert.equal(res.body.studentMatched, true);

  const recentRes = await h.invoke("GET", RECENT_ENDPOINT, {
    headers: { "x-admin-key": OWNER_KEY },
  });
  assert.equal(recentRes.statusCode, 200);

  const allOutputs = JSON.stringify({
    res: res.body,
    recent: recentRes.body,
    fetchCalls: h.fetchCalls,
    logs: h.logs,
  });

  for (const s of secrets) {
    assert.ok(!allOutputs.includes(s), `민감 정보 누출 감지: ${s}`);
  }
  assert.match(recentRes.body.items[0].buyerName, /홍길동 \[연락처\]/);
  assert.match(recentRes.body.items[0].optionName, /\[연락처\].*\[메일\]/);
});

// ═══════════════ 8. 최근 20건 링버퍼 + /recent 인증 가드 + 외부 알림 실패 내성 ═══════════════

test("GET /api/webhooks/groble/recent: 인증 가드(401/403/200) + 최근 20건 링버퍼", async () => {
  let activeUser = null;
  let ownerUser = null;
  const h = createHarness({
    env: { GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN },
    getUser: () => activeUser,
    reqOwner: () => ownerUser,
  });

  // 1) 미인증 → 401
  const r401 = await h.invoke("GET", RECENT_ENDPOINT);
  assert.equal(r401.statusCode, 401);
  assert.equal(r401.body.error.code, "login_required");

  // 2) 일반 로그인 유저 → 403
  activeUser = { id: "12345" };
  ownerUser = null;
  const r403User = await h.invoke("GET", RECENT_ENDPOINT);
  assert.equal(r403User.statusCode, 403);
  assert.equal(r403User.body.error.code, "owner_only");

  // 3) 틀린 x-admin-key → 403
  const r403Key = await h.invoke("GET", RECENT_ENDPOINT, { headers: { "x-admin-key": "wrong-key" } });
  assert.equal(r403Key.statusCode, 403);

  // 25건 수신 → 최근 20건만 최신순 보관
  for (let i = 1; i <= 25; i++) {
    h.advanceMs(1000);
    const pr = await h.invoke("POST", ENDPOINT, {
      headers: { "x-groble-token": WEBHOOK_TOKEN },
      body: { event: "PAYMENT_COMPLETED", orderId: `ORD-RING-${i}`, buyerName: `학생${i}`, productName: "10P", amount: 55000 },
    });
    assert.equal(pr.statusCode, 200);
  }

  // 4) x-admin-key 인증 성공
  const rKey = await h.invoke("GET", RECENT_ENDPOINT, { headers: { "x-admin-key": OWNER_KEY } });
  assert.equal(rKey.statusCode, 200);
  assert.equal(rKey.body.ok, true);
  assert.equal(rKey.body.max, RECENT_MAX);
  assert.equal(rKey.body.count, 20);
  assert.equal(rKey.body.tokenConfigured, true);
  assert.equal(rKey.body.items[0].orderId, "ORD-RING-25");
  assert.equal(rKey.body.items[19].orderId, "ORD-RING-6");

  // 5) 오너 JWT 인증 + ?limit=5
  ownerUser = { id: "900001" };
  const rJwt = await h.invoke("GET", RECENT_ENDPOINT, { query: { limit: "5" } });
  assert.equal(rJwt.statusCode, 200);
  assert.equal(rJwt.body.count, 5);

  const rBadLimit = await h.invoke("GET", RECENT_ENDPOINT, { query: { limit: "99" } });
  assert.equal(rBadLimit.statusCode, 400);
});

test("외부 알림 실패 및 잘못된 본문 처리 — 알림 장애에도 웹훅 200 ACK 유지", async () => {
  const h = createHarness({
    env: {
      GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
      GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/down",
      GROBLE_ORCA_WEBHOOK_URL: "https://orca.example/500",
    },
    fetchImpl: async (url) => {
      if (url.includes("down")) throw new Error("ECONNREFUSED");
      return { ok: false, status: 500 };
    },
  });

  const res = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "SUBSCRIPTION_FAILED", orderId: "SUB-FAIL-1", buyerName: "홍길동", productName: "월 구독", amount: 99000 },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.event, "subscription_failed");
  assert.deepEqual(res.body.notifications, { discord: "failed", orca: "failed" });

  // 잘못된 바디 / 빈 객체 → 400
  const bad1 = await h.invoke("POST", ENDPOINT, { headers: { "x-groble-token": WEBHOOK_TOKEN }, body: null });
  assert.equal(bad1.statusCode, 400);
  assert.equal(bad1.body.error.code, "invalid_body");

  const bad2 = await h.invoke("POST", ENDPOINT, { headers: { "x-groble-token": WEBHOOK_TOKEN }, body: {} });
  assert.equal(bad2.statusCode, 400);
  assert.equal(bad2.body.error.code, "empty_payload");
});

// ═══════════════ 9. server.js 마운트 및 무사고 원칙 정적 가드 ═══════════════

test("server.js: groble-webhook.cjs 마운트 확인 · payments/students 쓰기 함수 미주입(읽기전용 sbSelect + payment_requests 전용 createPayreq만)", () => {
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const idx = srv.indexOf('require("./groble-webhook.cjs").mountGrobleWebhook');
  assert.ok(idx > 0, "server.js 에 groble-webhook.cjs 마운트 누락");
  const block = srv.slice(idx, idx + 450);
  assert.ok(block.includes("sbSelect"), "sbSelect 주입 필요");
  assert.ok(block.includes("createPayreq"), "createPayreq 주입 필요");
  assert.ok(block.includes("payreqCard"), "payreqCard 주입 필요");
  assert.ok(!block.includes("sbInsert"), "sbInsert 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbPatch"), "sbPatch 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbDelete"), "sbDelete 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbRpc"), "sbRpc 주입 금지(무사고 원칙)");
  // insertGroblePayreq 는 payment_requests 단일 테이블만 쓰도록 고정
  assert.match(srv, /const insertGroblePayreq = \(row\) => sbInsert\("payment_requests", row\);/);
});

// ═══════════════ 10. Item #680 pending payment_requests 생성 + 오너 승인 카드 + 멱등성 + PII 마스킹 ═══════════════

function createPayreqHarness({
  env = { GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN },
  students = [
    { id: 101, name: "홍길동", status: "done", trainer_id: 5, merged_into: null },
    { id: 102, name: "김동명", status: "active", trainer_id: 2, merged_into: null },
    { id: 103, name: "김동명", status: "paused", trainer_id: 5, merged_into: null },
  ],
  staff = [
    { id: 5, name: "현태", role: "trainer", active: true },
    { id: 2, name: "준구", role: "trainer", active: true },
  ],
  paymentRequests = [],
  consults = [],
  opsState = {},
  createPayreqImpl = null,
  payreqCardImpl = null,
} = {}) {
  let nextPayreqId = 700;
  const logs = { log: [], warn: [], error: [] };
  const log = {
    log: (...a) => logs.log.push(a.join(" ")),
    warn: (...a) => logs.warn.push(a.join(" ")),
    error: (...a) => logs.error.push(a.join(" ")),
  };
  const createdPayreqs = [];
  const cardCalls = [];
  const touchedWriteTables = [];

  const sbSelect = async (table, query) => {
    if (table === "students") {
      const byId = /id=eq\.(\d+)/.exec(query);
      if (byId) return students.filter((s) => s.id === Number(byId[1]));
      const byName = /name=eq\.([^&]+)/.exec(query);
      const targetName = byName ? decodeURIComponent(byName[1]) : null;
      return students.filter((s) => (!targetName || s.name === targetName) && s.merged_into == null);
    }
    if (table === "staff") {
      const byId = /id=eq\.(\d+)/.exec(query);
      if (byId) return staff.filter((t) => t.id === Number(byId[1]));
      return staff;
    }
    if (table === "consults") return consults;
    if (table === "payment_requests") {
      const inM = /deposit_ref=in\.\(([^)]+)\)/.exec(query);
      const eqM = /deposit_ref=eq\.([^&]+)/.exec(query);
      const refs = inM
        ? inM[1].split(",").map((x) => decodeURIComponent(x))
        : eqM ? [decodeURIComponent(eqM[1])] : [];
      return paymentRequests.filter((r) =>
        r.pay_channel === "groble"
        && ["pending", "approved"].includes(r.status)
        && (!refs.length || refs.includes(r.deposit_ref)),
      );
    }
    throw new Error(`unexpected table select: ${table}`);
  };

  const createPayreq = async (row) => {
    touchedWriteTables.push("payment_requests");
    if (createPayreqImpl) return createPayreqImpl(row);
    const saved = { id: nextPayreqId++, ...row };
    paymentRequests.push(saved);
    createdPayreqs.push(saved);
    return saved;
  };

  const payreqCard = async (row, opts) => {
    cardCalls.push({ row, opts });
    if (payreqCardImpl) return payreqCardImpl(row, opts);
    return true;
  };

  const fakeApp = createFakeApp();
  const instance = mountGrobleWebhook(fakeApp.app, {
    sbSelect,
    isDbReady: () => true,
    stateGet: async (k) => opsState[k] || null,
    stateSet: async (k, v) => { opsState[k] = v; },
    createPayreq,
    payreqCard,
    fetch: async () => ({ ok: true, status: 200 }),
    env: () => ({ OWNER_API_KEY: OWNER_KEY, ...env }),
    now: () => NOW,
    log,
  });

  return { ...fakeApp, instance, logs, createdPayreqs, paymentRequests, cardCalls, touchedWriteTables };
}

test("Item #680: payment_completed → pending payment_requests 1건 + payreqCard 호출 · 본표 쓰기 0건 · test/cancelled 미생성", async () => {
  const h = createPayreqHarness();

  // 1) test 이벤트 → payment_requests 미생성
  const rTest = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "TEST", orderId: "GRB-TEST-1", buyerName: "홍길동", productName: "정규 레슨 30P", amount: 150000 },
  });
  assert.equal(rTest.statusCode, 200);
  assert.equal(rTest.body.payreqCreated, false);
  assert.equal(h.createdPayreqs.length, 0);
  assert.equal(h.cardCalls.length, 0);

  // 2) payment_cancelled 이벤트 → payment_requests 미생성
  const rCancel = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_CANCELLED", orderId: "GRB-CANCEL-1", buyerName: "홍길동", productName: "정규 레슨 30P", amount: 150000 },
  });
  assert.equal(rCancel.statusCode, 200);
  assert.equal(rCancel.body.payreqCreated, false);
  assert.equal(h.createdPayreqs.length, 0);
  assert.equal(h.cardCalls.length, 0);

  // 3) payment_completed (유일 학생 매칭) → pending payment_requests 1건 + payreqCard({ from: "groble" })
  const rDone = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: {
      event: "PAYMENT_COMPLETED",
      orderId: "GRB-20261223-001",
      buyerName: "홍길동",
      productName: "정규 레슨 30P",
      optionName: "현태 트레이너",
      amount: 150000,
      paidAt: "2026-12-23T01:10:00+09:00",
    },
  });
  assert.equal(rDone.statusCode, 200);
  assert.equal(rDone.body.ok, true);
  assert.equal(rDone.body.payreqCreated, true);
  assert.equal(rDone.body.payreqId, 700);
  assert.equal(h.createdPayreqs.length, 1);
  assert.deepEqual(h.touchedWriteTables, ["payment_requests"], "오직 payment_requests 만 기록해야 함");

  const pr = h.createdPayreqs[0];
  assert.equal(pr.status, "pending");
  assert.equal(pr.pay_channel, "groble");
  assert.equal(pr.amount, 150000);
  assert.equal(pr.student_id, 101);
  assert.equal(pr.student_name, "홍길동");
  assert.equal(pr.trainer_id, 5);
  assert.equal(pr.trainer_name, "현태");
  assert.equal(pr.kind, "판수");
  assert.equal(pr.games, 30);
  assert.equal(pr.deposit_ref, "groble:GRB-20261223-001");
  assert.match(pr.memo, /groble:GRB-20261223-001/);
  assert.match(pr.memo, /정규 레슨 30P/);
  assert.equal(pr.requested_by, "groble:webhook");

  assert.equal(h.cardCalls.length, 1);
  assert.equal(h.cardCalls[0].row.id, 700);
  assert.deepEqual(h.cardCalls[0].opts, { from: "groble" });

  // 4) 동명이인(김동명 2명) → student_id 는 null 로 안전 저장
  const rAmb = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "SUBSCRIPTION_PAID", orderId: "GRB-SUB-002", buyerName: "김동명", productName: "주말 자유반 (월)", amount: 199000 },
  });
  assert.equal(rAmb.statusCode, 200);
  assert.equal(rAmb.body.payreqCreated, true);
  assert.equal(h.createdPayreqs.length, 2);
  assert.equal(h.createdPayreqs[1].student_id, null);
  assert.equal(h.createdPayreqs[1].kind, "강의");
  assert.equal(h.createdPayreqs[1].deposit_ref, "groble:GRB-SUB-002");
});

test("Item #680: 중복 orderId 는 payment_requests 0건 추가(메모리 + DB deposit_ref 중복 차단) · DB 장애에도 HTTP 200 유지", async () => {
  const sharedPayreqs = [];
  const h1 = createPayreqHarness({ paymentRequests: sharedPayreqs });

  const first = await h1.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-DUP-999", buyerName: "홍길동", productName: "10P", amount: 55000 },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.payreqCreated, true);
  assert.equal(sharedPayreqs.length, 1);

  // 같은 인스턴스 재전송 → 메모리 dedupe 차단
  const dup1 = await h1.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-DUP-999", buyerName: "홍길동", productName: "10P", amount: 55000 },
  });
  assert.equal(dup1.statusCode, 200);
  assert.equal(dup1.body.duplicate, true);
  assert.equal(sharedPayreqs.length, 1);

  // 새 인스턴스(ops_state 비어 있어도 DB payment_requests.deposit_ref 로 중복 차단)
  const h2 = createPayreqHarness({ paymentRequests: sharedPayreqs, opsState: {} });
  const dup2 = await h2.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-DUP-999", buyerName: "홍길동", productName: "10P", amount: 55000 },
  });
  assert.equal(dup2.statusCode, 200);
  assert.equal(dup2.body.payreqCreated, false);
  assert.equal(sharedPayreqs.length, 1);
  assert.equal(h2.cardCalls.length, 0);

  // createPayreq DB 에러 시에도 웹훅은 200 OK + payreqCreated=false
  const hErr = createPayreqHarness({
    createPayreqImpl: async () => { const e = new Error("db_down"); e.status = 500; throw e; },
  });
  const rErr = await hErr.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-ERR-500", buyerName: "홍길동", productName: "10P", amount: 55000 },
  });
  assert.equal(rErr.statusCode, 200);
  assert.equal(rErr.body.ok, true);
  assert.equal(rErr.body.payreqCreated, false);
});

test("Item #680: payment_requests memo · student_name · 로그 전 구간 PII 마스킹", async () => {
  const h = createPayreqHarness();
  const secrets = ["010-1234-5678", "buyer@example.com", "110-123-456789", "홍길동"];
  const res = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: {
      event: "PAYMENT_COMPLETED",
      orderId: "GRB-PII-777",
      buyerName: "홍길동 010-1234-5678",
      buyerPhone: "010-1234-5678",
      buyerEmail: "buyer@example.com",
      productName: "레슨 20P (buyer@example.com)",
      optionName: "계좌 110-123-456789",
      amount: 105000,
    },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.payreqCreated, true);

  const pr = h.createdPayreqs[0];
  const serializedPayreq = JSON.stringify(pr);
  for (const pii of ["010-1234-5678", "buyer@example.com", "110-123-456789"]) {
    assert.ok(!serializedPayreq.includes(pii), `payment_requests 에 PII 노출: ${pii}`);
  }
  // 로그에는 구매자명 원문도 절대 남지 않아야 함
  const allLogs = JSON.stringify(h.logs);
  for (const s of secrets) {
    assert.ok(!allLogs.includes(s), `로그에 민감정보 노출: ${s}`);
  }
});

test("Item 687: 그로블 「상담」 결제 → 열린 상담 신청 후보 번호(읽기만) · 레슨 결제는 조회 안 함 · 상담 표 쓰기 0", async () => {
  const at = new Date(NOW - 2 * 86400_000).toISOString();
  const h = createPayreqHarness({ consults: [{ id: 77, status: "pending", paid_status: "unpaid", student_name: "홍길동", created_at: at }] });
  const r = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-CONSULT-1", buyerName: "홍길동", productName: "1:1 레벨 테스트 상담", amount: 45000 },
  });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.consultCandidates, [77], JSON.stringify(h.logs));
  assert.deepEqual(h.touchedWriteTables, ["payment_requests"], "상담 표는 바꾸지 않는다");
  const r2 = await h.invoke("POST", ENDPOINT, {
    headers: { "x-groble-token": WEBHOOK_TOKEN },
    body: { event: "PAYMENT_COMPLETED", orderId: "GRB-LESSON-9", buyerName: "홍길동", productName: "정규 레슨 30P", amount: 150000 },
  });
  assert.deepEqual(r2.body.consultCandidates, []);
});
