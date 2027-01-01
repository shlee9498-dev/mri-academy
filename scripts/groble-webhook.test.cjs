// node --test scripts/groble-webhook.test.cjs — 그로블(Groble) 실시간 결제 웹훅 수신 테스트(Item #144)
//   외부 의존성 0 (Node 내장 테스트 러너 전용 · 가짜 라우터 + 가짜 Supabase/fetch).
//   픽스처는 전부 가짜 데이터(실제 이름 · 연락처 · 토큰 없음).
"use strict";

const test = require("node:test");
const HP = require("../hour-pass.js");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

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
const SECRET = "fake-groble-signing-secret";
// 그로블 공식 서명 — HEX(HMAC-SHA256(비밀값, "{timestamp}.{원본 본문}"))
const signed = (body, { secret = SECRET, at = NOW, header = "x-groble-signature" } = {}) => {
  const rawBody = Buffer.from(JSON.stringify(body)), ts = String(Math.floor(at / 1000));
  return { body, rawBody, headers: { "x-groble-timestamp": ts, [header]: crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex") } };
};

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

  async function invoke(method, routePath, { headers = {}, query = {}, body = undefined, rawBody = undefined } = {}) {
    const handlers = routes.get(`${method} ${routePath}`);
    assert.ok(handlers, `route not registered: ${method} ${routePath}`);
    const lowerHeaders = {};
    for (const [k, v] of Object.entries(headers)) lowerHeaders[k.toLowerCase()] = v;
    const req = { method, path: routePath, headers: lowerHeaders, query, body, rawBody };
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
  assert.deepEqual(res.body.notifications, { discord: "sent", orca: "sent", owner: "skipped" });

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
    env: { GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN, GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert" },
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

test("알림이 하나도 닿지 않으면 503 — 그로블이 다시 보낸다 · 잘못된 본문은 400", async () => {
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
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, "not_saved");
  assert.equal(h.opsState[STATE_KEY], undefined, "못 끝낸 알림은 처리한 것으로 적지 않는다");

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
  const block = srv.slice(idx, idx + 650);
  assert.ok(block.includes("sbSelect"), "sbSelect 주입 필요");
  assert.ok(block.includes("createPayreq"), "createPayreq 주입 필요");
  assert.ok(block.includes("payreqCard"), "payreqCard 주입 필요");
  assert.ok(!block.includes("sbInsert"), "sbInsert 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbPatch"), "sbPatch 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbDelete"), "sbDelete 주입 금지(무사고 원칙)");
  assert.ok(!block.includes("sbRpc"), "sbRpc 주입 금지(무사고 원칙)");
  const rawAt = srv.search(/app\.use\("\/api\/webhooks\/groble", express\.json\(\{ limit: "256kb", verify: .*req\.rawBody = Buffer\.from\(buf\)/);
  assert.ok(rawAt > 0 && rawAt < srv.indexOf('app.use(express.json({ limit: "256kb" }))'), "서명은 원본 바이트로 확인한다 — 전역 json 보다 먼저");
  // insertGroblePayreq 는 payment_requests 단일 테이블만 쓰도록 고정
  assert.match(srv, /const insertGroblePayreq = \(row\) => sbInsert\("payment_requests", row\);/);
  // 승인을 멈추는 것은 대기 중이고 아직 안 멈춘 한 줄의 hold_note 뿐이다
  assert.ok(srv.includes('const holdGroblePayreq = (id, note) => sbPatch("payment_requests", `id=eq.${Number(id)}&status=eq.pending&hold_note=is.null`, { hold_note: note });'));
  assert.ok(srv.includes('const fillGroblePaidOn = (id, paid_on, memo) => sbPatch("payment_requests", `id=eq.${Number(id)}&status=eq.pending&memo=like.${encodeURIComponent(`*${payreqPaidOn.DAY_UNKNOWN}*`)}`, { paid_on, memo });'));
  assert.ok(srv.slice(idx, idx + 800).includes("holdPayreq: holdGroblePayreq") && srv.slice(idx, idx + 800).includes("fillPaidOn: fillGroblePaidOn"));
});

// ═══════════════ 10. Item #680 pending payment_requests 생성 + 오너 승인 카드 + 멱등성 + PII 마스킹 ═══════════════

function createPayreqHarness({
  env = { GROBLE_WEBHOOK_SECRET: SECRET },
  students = [
    { id: 101, name: "홍길동", status: "done", trainer_id: 5, merged_into: null },
    { id: 102, name: "김동명", status: "active", trainer_id: 2, merged_into: null },
    { id: 103, name: "김동명", status: "paused", trainer_id: 5, merged_into: null },
  ],
  staff = [
    { id: 5, name: "가짜트레이너", role: "trainer", active: true },
    { id: 1, name: "이무리", role: "owner", active: true },
  ],
  paymentRequests = [],
  consults = [],
  opsState = {},
  createPayreqImpl = null,
  payreqCardImpl = null,
  stateGetImpl = null,
  holdImpl = null,
  fillImpl = null,
  dm = true,
  channel = true,
  passCards = true, passRefunded,
} = {}) {
  let at = NOW;
  const dms = [];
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
      return staff.filter((t) => !/role=eq\.owner/.test(query) || t.role === "owner");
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

  const holds = [], posts = [], sw = { dm, channel };
  const holdPayreq = async (id, note) => {
    if (holdImpl) await holdImpl(id, paymentRequests);
    const r = paymentRequests.find((x) => x.id === id && x.status === "pending" && !x.hold_note);
    if (!r) return [];
    r.hold_note = note; holds.push([id, note]);
    return [r];
  };
  const fakeApp = createFakeApp();
  const instance = mountGrobleWebhook(fakeApp.app, {
    sbSelect,
    holdPayreq,
    fillPaidOn: async (id, paid_on, memo) => {
      if (fillImpl) await fillImpl(id, paymentRequests);
      const r = paymentRequests.find((x) => x.id === id && x.status === "pending" && /결제일 안 적음/.test(x.memo));
      return r ? [Object.assign(r, { paid_on, memo })] : [];
    },
    isDbReady: () => true,
    stateGet: async (k) => (stateGetImpl ? stateGetImpl(k) : opsState[k] || null),
    ownerDM: async (m) => { dms.push(m); return sw.dm; },
    stateSet: async (k, v) => { opsState[k] = v; },
    createPayreq,
    payreqCard,
    passCards, passRefunded,
    fetch: async (_u, o) => { posts.push(JSON.parse(o.body).content); return { ok: sw.channel, status: sw.channel ? 200 : 500 }; },
    env: () => ({ OWNER_API_KEY: OWNER_KEY, GROBLE_ALERT_WEBHOOK_URL: "https://discord.example/alert", ...env }),
    now: () => at,
    log,
  });

  return { ...fakeApp, instance, logs, holds, posts, sw, sbSelect, createdPayreqs, paymentRequests, cardCalls, touchedWriteTables, dms, opsState,
    send: (body, opt) => fakeApp.invoke("POST", ENDPOINT, signed(body, { at, ...opt })), setNow: (ms) => { at = ms; } };
}

// 공식 문서 모양의 알림(전부 가짜 값)
const official = ({ type = "payment.completed", id = "evt_1", order = "20261230ABC1", title = "이무리 직강 48시간", contentId = "9001", unit = 550000, quantity = 1, final = unit * quantity, name = "홍길동", refund, cancel, at = "2026-12-23T01:10:00+09:00" } = {}) => ({
  id, type, occurredAt: "2026-12-23T01:10:05+09:00",
  data: { object: { merchantUid: order, buyer: { displayName: name, email: "buyer@example.com", phoneNumber: "010-1234-5678" }, content: { id: contentId, title },
    options: [{ name: title, quantity, unitDiscountedPrice: unit }], pricing: { finalAmount: final }, payment: { purchasedAt: at }, ...(refund ? { refund } : {}), ...(cancel ? { cancelRequest: cancel } : {}) } },
});

// official() 과 내용이 같은 신청 줄
const SAME = { status: "pending", pay_channel: "groble", kind: "강의", games: null, quantity: 1, amount: 550000, paid_on: "2026-12-23", trainer_id: 1, trainer_name: "이무리", student_id: 101, deposit_ref: "20261230ABC1", memo: "이무리 직강 48시간" };

test("세 상품은 hour-pass.js 한 곳에서 온다 — 상품 번호와 이름이 같은 시간권을 가리킨다", () => {
  assert.deepEqual(HP.PASSES.map((p) => [p.card, p.hours, p.won]), [["gD3mTv", 8, 99000], ["9tTaRh", 24, 290000], ["fKprge", 48, 550000]]);
  for (const p of HP.PASSES) {
    const n = { productName: `이무리 직강 ${p.hours}시간`, contentId: "9001", amount: p.won };
    assert.deepEqual(mod.passOf(n), { hours: p.hours, quantity: 1 }, "이름만 맞음");
    assert.deepEqual(mod.passOf({ ...n, productName: "직강", contentId: p.card }), { hours: p.hours, quantity: 1 }, "번호만 맞음");
    assert.deepEqual(mod.passOf({ ...n, contentId: HP.PASSES.find((x) => x !== p).card }), { reason: "mismatch" }, "번호와 이름이 다르다");
  }
  assert.equal(mod.GROBLE_LESSONS, undefined);
});

test("서명 — 맞으면 받고 · 틀림 · 5분 지남 · 본문 바뀜은 401 · 비밀값을 바꾼 뒤 이전 값 서명도 받는다", async () => {
  const h = createPayreqHarness();
  assert.equal((await h.send(official())).statusCode, 200);
  for (const [why, opt] of [["다른 비밀값", { secret: "wrong" }], ["5분 넘게 지남", { at: NOW - 301_000 }], ["앞선 시각", { at: NOW + 301_000 }]])
    assert.equal((await h.send(official({ order: "X-1" }), opt)).statusCode, 401, why);
  const changed = signed(official({ order: "X-2" }));
  changed.rawBody = Buffer.from(JSON.stringify(official({ order: "X-3" })));
  assert.equal((await h.invoke("POST", ENDPOINT, changed)).statusCode, 401, "본문이 다르다");
  assert.equal((await h.invoke("POST", ENDPOINT, { body: official({ order: "X-4" }) })).statusCode, 401, "서명 없음");
  assert.equal(h.dms.filter((m) => /확인에 걸려서/.test(m)).length, 1, "막힌 것은 10분에 한 번만 알린다");
  assert.equal((await h.send(official({ order: "X-5", id: "evt_5" }), { header: "x-groble-signature-previous" })).statusCode, 200);
  assert.equal(h.createdPayreqs.length, 2);
});

test("비밀값이 없으면 — 토큰이 맞아도 승인 카드를 만들지 않고 원장에게 알린다", async () => {
  for (const env of [{}, { GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN }]) {
    const h = createPayreqHarness({ env });
    const r = await h.invoke("POST", ENDPOINT, { headers: { "x-groble-token": WEBHOOK_TOKEN }, body: official() });
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.verified, false);
    assert.equal(h.createdPayreqs.length + h.cardCalls.length, 0);
    assert.match(h.dms[0], /보낸 곳을 확인하지 못한 알림이라 승인 카드는 만들지 않았어/);
  }
  // 확인 안 된 알림이 먼저 왔어도 진짜 알림이 중복으로 버려지지 않는다
  const env = {}, h = createPayreqHarness({ env });
  await h.invoke("POST", ENDPOINT, { body: official() });
  env.GROBLE_WEBHOOK_SECRET = SECRET;
  const h2 = createPayreqHarness({ opsState: h.opsState });
  assert.equal((await h2.send(official())).body.payreqCreated, true);
});

test("직강 시간권 결제 — 신청 1건 · 담당은 이무리 · 결제한 날은 그로블 결제 시각 · 본표 쓰기 0건", async () => {
  const h = createPayreqHarness();
  const r = await h.send(official());
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.payreqCreated, true);
  assert.deepEqual(h.touchedWriteTables, ["payment_requests"], "오직 payment_requests 만 기록해야 함");
  const pr = h.createdPayreqs[0];
  assert.deepEqual([pr.status, pr.pay_channel, pr.kind, pr.games, pr.quantity, pr.amount], ["pending", "groble", "강의", null, 1, 550000]);
  assert.deepEqual([pr.student_id, pr.student_name, pr.trainer_id, pr.trainer_name], [101, "홍길동", 1, "이무리"], "예전 담당(5)이 아니라 이무리");
  assert.deepEqual([pr.deposit_ref, pr.paid_on, pr.requested_by], ["20261230ABC1", "2026-12-23", "groble:webhook"]);
  assert.ok(!/결제일 안 적음/.test(pr.memo));
  assert.deepEqual(h.cardCalls.map((c) => c.opts), [{ from: "groble" }]);
  assert.equal(h.dms.length, 0, "승인 카드가 나갔으면 DM 을 또 보내지 않는다");
});

test("1월 8일 밤에 결제하고 알림이 9일에 와도 8일 결제다 · 결제 시각이 없으면 확인하라고 남긴다", async () => {
  const h = createPayreqHarness();
  h.setNow(Date.parse("2027-01-09T00:10:00+09:00"));
  await h.send(official({ at: "2027-01-08T23:59:30+09:00" }));
  await h.send(official({ order: "B-2000", id: "evt_b", at: "2027-01-09T00:00:01+09:00" }));
  assert.deepEqual(h.createdPayreqs.map((p) => p.paid_on), ["2027-01-08", "2027-01-09"]);
  const none = official({ order: "B-3000", id: "evt_c" });
  delete none.data.object.payment; delete none.occurredAt;
  await h.send(none);
  assert.match(h.createdPayreqs[2].memo, /결제일 안 적음/);
});

test("동명이인은 비워 두고 승인할 때 고른다 · 수량 2개 · 쿠폰으로 깎인 값", async () => {
  const h = createPayreqHarness();
  await h.send(official({ name: "김동명", title: "이무리 직강 8시간", unit: 99000, quantity: 2 }));
  await h.send(official({ order: "C-1000", id: "evt_c1", title: "이무리 직강 24시간", unit: 290000, final: 270000 }));
  const [two, coupon] = h.createdPayreqs;
  assert.deepEqual([two.student_id, two.games, two.quantity, two.amount], [null, null, 2, 198000]);
  assert.deepEqual([mod.passInMemo(two.memo).hours, mod.passInMemo(coupon.memo).hours, coupon.amount], [8, 24, 270000], "시간은 산 만큼 · 금액은 실제로 낸 돈");
});

test("전에 팔던 레슨 회차 이름이면 상품 번호가 맞아도 신청을 만들지 않는다 — 10 · 20 · 30회로 절대 들어가지 않는다", async () => {
  for (const passCards of [true, false]) for (const [i, g, won] of [[0, 10, 55000], [1, 20, 105000], [2, 30, 150000]])
    for (const title of [`이무리 개인레슨 ${g}회 (${g / 5}시간)`, `이무리 개인레슨 ${g}회`, `이무리 개인레슨 ${g}P`]) for (const unit of [won, HP.PASSES[i].won]) {
      const h = createPayreqHarness({ passCards });
      assert.equal((await h.send(official({ title, unit, contentId: HP.PASSES[i].card }))).statusCode, 200);
      assert.equal(h.createdPayreqs.length + h.cardCalls.length, 0, title);
      assert.match(h.dms[0], /이제 안 파는 레슨 회차 상품이야\. 회차는 넣지 않았어/);
    }
});

test("시간권 승인 카드를 끄면 — 카드 없이 시간이 안 들어갔다고 알린다 · 운영은 켜져 있다", async () => {
  for (const p of HP.PASSES) for (const [title, contentId] of [[`이무리 직강 ${p.hours}시간`, "9001"], ["직강", p.card]]) {
    const h = createPayreqHarness({ passCards: false });
    assert.equal((await h.send(official({ title, contentId, unit: p.won }))).statusCode, 200);
    assert.equal(h.createdPayreqs.length + h.cardCalls.length, 0);
    assert.match(h.dms[0], new RegExp(`직강 시간권 ${p.hours}시간이야\\. 승인 카드를 만들지 않아서 시간은 아직 안 들어갔어`));
  }
  assert.match(fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8"), /passCards: true/);
});

test("P 상품이 아니거나 값이 가격표와 다르면 카드 없이 무엇이 팔렸는지만 알린다", async () => {
  const h = createPayreqHarness();
  for (const [i, x] of [{ title: "1:1 정밀 레벨 테스트", unit: 20000 }, { title: "주말 자유반", unit: 199000 }, { title: "정규 레슨 30P" }, { unit: 830000 }, { quantity: 6 }, { title: "이무리 직강 15시간" }, { title: "이무리 직강 8시간" }].entries())
    assert.equal((await h.send(official({ order: `N-100${i}`, id: `evt_n${i}`, ...x }))).statusCode, 200);
  assert.equal(h.createdPayreqs.length + h.cardCalls.length, 0);
  assert.equal(h.dms.length, 7);
  assert.match(h.dms[6], /가격이나 수량이 가격표와 달라서/, "이름은 8시간인데 값은 48시간");
  assert.match(h.dms[0], /그로블에서 팔렸어: 1:1 정밀 레벨 테스트[\s\S]*회차가 들어가는 상품이 아니라서/);
  assert.match(h.dms[3], /가격이나 수량이 가격표와 달라서/);
  assert.match(h.dms[4], /가격이나 수량이 가격표와 달라서/);
});

test("같은 알림이 두 번 · 동시에 와도 한 번 · 서버가 바뀌어도 한 번 · 앱에서 먼저 적은 주문도 한 번", async () => {
  const h = createPayreqHarness();
  const both = await Promise.all([h.send(official()), h.send(official())]);
  assert.deepEqual(both.map((r) => r.statusCode), [200, 200]);
  assert.equal((await h.send(official({ id: "evt_other" }))).body.duplicate, true);
  assert.deepEqual([h.createdPayreqs.length, h.cardCalls.length], [1, 1]);
  // 처리 기록이 사라진 새 서버 — 신청은 늘지 않고 대기 중인 카드만 한 번 더 보낸다
  const h2 = createPayreqHarness({ paymentRequests: h.paymentRequests });
  assert.equal((await h2.send(official())).body.payreqCreated, false);
  assert.deepEqual([h.paymentRequests.length, h2.cardCalls.length, h2.cardCalls[0].opts.note], [1, 1, "다시 보냄"]);
  // 수강생이 앱에 주문번호를 먼저 적었다 · 예전 웹훅이 적던 모양(groble:주문번호)
  for (const [ref, by] of [["20261230ABC1", "app:101"], ["groble:20261230ABC1", "app:101"]]) {
    const h3 = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, deposit_ref: ref, requested_by: by }] });
    assert.equal((await h3.send(official())).statusCode, 200);
    assert.deepEqual([h3.createdPayreqs.length, h3.cardCalls.length, h3.dms.length, h3.holds.length], [0, 0, 0, 0], ref);
  }
  // 같은 순간에 앱이 먼저 저장했다(부분 유니크 23505)
  const rows = [], dup = () => Object.assign(new Error("dup"), { status: 409, body: '{"code":"23505"}' });
  const h4 = createPayreqHarness({ paymentRequests: rows, createPayreqImpl: async () => { rows.push({ ...SAME, id: 6, requested_by: "app:101" }); throw dup(); } });
  const raced = await h4.send(official());
  assert.deepEqual([raced.statusCode, raced.body.payreqCreated, raced.body.payreqId], [200, false, 6]);
  // 409 인데 그 주문이 없다(명부 줄이 사라짐 같은 다른 까닭) — 중복으로 버리지 않는다
  const h5 = createPayreqHarness({ createPayreqImpl: async () => { throw dup(); } });
  assert.equal((await h5.send(official())).statusCode, 503);
});

test("비밀값이 16자보다 짧으면 없는 것과 같다 — 카드 0장 · 원장에게 알림 · 값과 길이는 어디에도 안 나온다(1-1)", async () => {
  for (const secret of ["a", "1234", "short-secret-15"]) {
    const env = { GROBLE_WEBHOOK_SECRET: secret }, h = createPayreqHarness({ env });
    const r = await h.send(official(), { secret });
    assert.deepEqual([r.statusCode, r.body.verified, h.createdPayreqs.length, h.cardCalls.length], [200, false, 0, 0], secret);
    assert.equal(h.dms.filter((m) => /비밀 값이 너무 짧아/.test(m)).length, 1);
    await h.send(official({ order: "S-2", id: "evt_s2" }), { secret });
    assert.equal(h.dms.filter((m) => /비밀 값이 너무 짧아/.test(m)).length, 1, "10분에 한 번");
    const seen = await h.invoke("GET", RECENT_ENDPOINT, { headers: { "x-admin-key": OWNER_KEY } });
    assert.deepEqual([seen.body.secretConfigured, seen.body.secretLongEnough], [true, false]);
    assert.ok(h.logs.log.includes("[groble-webhook] 비밀 값 켜짐 예 · 길이 충분 아니요"));
    if (secret.length > 4) assert.ok(!JSON.stringify([h.logs, h.dms, seen.body]).includes(secret));
    // 토큰이 있으면 토큰이 틀린 요청은 여전히 막는다
    const t = createPayreqHarness({ env: { ...env, GROBLE_WEBHOOK_TOKEN: WEBHOOK_TOKEN } });
    assert.equal((await t.send(official(), { secret })).statusCode, 401);
  }
  const ok = "sixteen-letters!", h = createPayreqHarness({ env: { GROBLE_WEBHOOK_SECRET: ok } });
  assert.equal(ok.length, mod.SECRET_MIN);
  assert.equal((await h.send(official(), { secret: ok })).body.payreqCreated, true);
  assert.ok(h.logs.log.includes("[groble-webhook] 비밀 값 켜짐 예 · 길이 충분 예"));
  assert.ok(createPayreqHarness({ env: {} }).logs.log.includes("[groble-webhook] 비밀 값 켜짐 아니요 · 길이 충분 아니요"));
});

test("같은 주문번호 신청과 그로블 내용이 다르면 승인을 멈추고 무엇이 다른지 알린다 · DM 을 못 보냈으면 503(1-2)", async () => {
  const cases = [
    [{ kind: "판수", games: 10, amount: 55000 }, /상품: 신청 레슨 10회 \/ 그로블 직강 48시간[\s\S]*금액: 신청 55,000원 \/ 그로블 550,000원/],
    [{ paid_on: "2026-12-20" }, /결제한 날: 신청 2026-12-20 \/ 그로블 2026-12-23/],
    [{ trainer_id: 5, trainer_name: "가짜트레이너" }, /담당: 신청 가짜트레이너 \/ 그로블 이무리/],
    [{ trainer_id: null, trainer_name: null }, /담당: 신청 없음 \/ 그로블 이무리/],
    [{ quantity: 2 }, /상품: 신청 직강 48시간 × 2 \/ 그로블 직강 48시간/],
    [{ paid_on: "2026-12-20", requested_by: "groble:owner" }, /결제한 날/],
  ];
  for (const [x, want] of cases) {
    const h = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101", ...x }], dm: false });
    assert.equal((await h.send(official())).statusCode, 503, "DM 이 안 갔다");
    assert.equal(h.paymentRequests[0].hold_note.startsWith("그로블 내용과 달라("), true);
    h.sw.dm = true;
    assert.equal((await h.send(official())).statusCode, 200);
    assert.deepEqual([h.holds.length, h.createdPayreqs.length, h.cardCalls.length, h.dms.length], [1, 0, 0, 2]);
    assert.match(h.dms[1], want);
    assert.match(h.dms[1], /신청 #5과 그로블 내용이 달라[\s\S]*승인을 멈춰 뒀어[\s\S]*반려하고/);
    assert.match(h.posts.at(-1), /#5 과 내용이 달라/);
  }
  // 이미 승인된 뒤 — 멈추지 못하니 알리기만 한다
  const late = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101", kind: "판수", games: 10, status: "approved" }] });
  assert.equal((await late.send(official())).statusCode, 200);
  assert.deepEqual([late.holds.length, late.dms.length], [0, 1]);
  assert.match(late.dms[0], /이미 승인된 신청이라 멈추지 못했어/);
  // 멈추려는 순간에 승인됐다 — 승인된 것으로 알린다 · 그 순간 반려됐다 — 503, 다시 오면 새 신청을 만든다
  const mid = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101", kind: "판수", games: 10 }], holdImpl: async (_id, rows) => { rows[0].status = "approved"; } });
  assert.equal((await mid.send(official())).statusCode, 200);
  assert.match(mid.dms[0], /이미 승인된 신청이라/);
  const no = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101", kind: "판수", games: 10 }], holdImpl: async (_id, rows) => { rows[0].status = "rejected"; } });
  assert.equal((await no.send(official())).statusCode, 503);
  assert.equal((await no.send(official())).body.payreqCreated, true);
  // 멈추기가 실패하면 503 이지만 원장에게는 바로 알린다 · 다시 오면 멈춘다
  let down = true;
  const bad = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101", kind: "판수", games: 10 }], holdImpl: async () => { if (down) throw new Error("db"); } });
  assert.equal((await bad.send(official())).statusCode, 503);
  assert.match(bad.dms[0], /신청 #5과 그로블 내용이 달라/);
  assert.doesNotMatch(bad.dms[0], /승인을 멈춰 뒀어/);
  down = false;
  assert.equal((await bad.send(official())).statusCode, 200);
  assert.match(bad.dms[1], /승인을 멈춰 뒀어/);
});

test("결제한 날을 모르던 앱 신청 — 알림이 오면 그 날로 채우고 멈추지 않는다 · 다른 것이 다르면 채우고 멈춘다", async () => {
  const unknown = { ...SAME, id: 5, requested_by: "app:101", paid_on: "2026-12-30", memo: "앱 카드 결제 신청 · 결제일 안 적음 · 이무리 직강 48시간" };
  const h = createPayreqHarness({ paymentRequests: [{ ...unknown }] });
  assert.equal((await h.send(official())).statusCode, 200);
  assert.deepEqual([h.paymentRequests[0].paid_on, h.paymentRequests[0].memo, h.holds.length, h.dms.length], ["2026-12-23", "앱 카드 결제 신청 · 이무리 직강 48시간", 0, 0]);
  const other = createPayreqHarness({ paymentRequests: [{ ...unknown, kind: "판수", games: 10, amount: 55000 }] });
  await other.send(official());
  assert.deepEqual([other.paymentRequests[0].paid_on, other.holds.length], ["2026-12-23", 1]);
  assert.ok(!/결제한 날/.test(other.dms[0]));
  // 채우려는 순간에 승인됐다 — 승인된 날이 다르면 알린다 · 반려됐으면 503
  const mid = createPayreqHarness({ paymentRequests: [{ ...unknown }], fillImpl: async (_id, rows) => { Object.assign(rows[0], { status: "approved", paid_on: "2026-12-29", memo: "" }); } });
  assert.equal((await mid.send(official())).statusCode, 200);
  assert.match(mid.dms[0], /결제한 날: 신청 2026-12-29 \/ 그로블 2026-12-23[\s\S]*이미 승인된/);
  // 채우려는 순간에 원장이 다른 날을 적었다 — 덮지 않고 멈춘다
  const typed = createPayreqHarness({ paymentRequests: [{ ...unknown }], fillImpl: async (_id, rows) => { Object.assign(rows[0], { paid_on: "2026-12-27", memo: "앱 카드 결제 신청" }); } });
  assert.equal((await typed.send(official())).statusCode, 200);
  assert.deepEqual([typed.paymentRequests[0].paid_on, typed.holds.length], ["2026-12-27", 1]);
  assert.match(typed.dms[0], /결제한 날: 신청 2026-12-27 \/ 그로블 2026-12-23/);
  const no = createPayreqHarness({ paymentRequests: [{ ...unknown }], fillImpl: async (_id, rows) => { rows[0].status = "rejected"; } });
  assert.equal((await no.send(official())).statusCode, 503);
});

test("원장에게 실제로 닿았을 때만 200 — 읽지 못한 알림 · 환불 · DM 을 아낀 알림(1-3 · 2-1 · 2-9)", async () => {
  const noAmount = official(); delete noAmount.data.object.pricing;
  const u = createPayreqHarness({ dm: false, channel: false });
  assert.equal((await u.send(noAmount)).statusCode, 503, "기록만 남았다");
  assert.equal(u.opsState[mod.UNREAD_KEY].items.length, 1);
  u.sw.channel = true;
  assert.equal((await u.send(noAmount)).statusCode, 200, "채널 글이 닿았다");
  // 승인된 주문의 환불 — DM 이 실패하면 채널 글에 신청 번호와 승인됨이 있다. 둘 다 실패면 503 이고 다시 오면 DM 이 간다
  const refund = official({ type: "payment.refunded", id: "evt_r", refund: { amount: 550000, refundedAt: "2026-12-24T10:00:00+09:00" } });
  const r = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, status: "approved", requested_by: "groble:webhook" }], dm: false, channel: false });
  assert.equal((await r.send(refund)).statusCode, 503);
  r.sw.channel = true;
  assert.equal((await r.send(refund)).statusCode, 200);
  assert.match(r.posts.at(-1), /결제 신청 #5 — 이미 승인됐어/);
  const r2 = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, status: "approved", requested_by: "groble:webhook" }], dm: false, channel: false });
  await r2.send(refund); r2.sw.dm = true;
  assert.equal((await r2.send(refund)).statusCode, 200);
  assert.match(r2.dms.at(-1), /#5 로 이미 승인됐어/);
  // 환불인데 승인을 못 멈췄다 — DM 은 가고 503 · 다시 오면 멈추고 200
  let down = true;
  const r3 = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101" }], holdImpl: async () => { if (down) throw new Error("db"); } });
  assert.equal((await r3.send(refund)).statusCode, 503);
  assert.match(r3.dms[0], /#5 가 아직 승인 전이야/);
  down = false;
  assert.equal((await r3.send(refund)).statusCode, 200);
  assert.deepEqual([r3.holds.length, /승인을 멈춰 뒀어/.test(r3.dms[1])], [1, true]);
  // 비밀값도 채널도 없을 때 10분 안에 11번째부터 — DM 을 아낀 것은 닿은 것이 아니다
  const many = createPayreqHarness({ env: { GROBLE_ALERT_WEBHOOK_URL: "" } });
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await many.invoke("POST", ENDPOINT, { body: official({ order: `M-${i}`, id: `evt_m${i}` }) })).statusCode);
  assert.deepEqual(codes, [...Array(10).fill(200), 503, 503]);
  // 앱 신청과 내용이 같은데 채널 글이 실패하면 DM 으로
  const same = createPayreqHarness({ paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101" }], channel: false });
  assert.equal((await same.send(official())).statusCode, 200);
  assert.equal(same.dms.length, 1);
});

test("주문번호는 가리지 않는다 — 숫자 19자리 · 계좌 모양 · 다른 주문은 다른 신청(2-5)", async () => {
  const h = createPayreqHarness();
  const orders = ["1234567890123456789", "1234567890123456788", "123456-1234-12345", "654321-9999-54321", "01012345678", "20270102-ABCD-0001"];
  for (const [i, order] of orders.entries()) assert.equal((await h.send(official({ order, id: `evt_o${i}`, name: `가짜${i}` }))).body.payreqCreated, true, order);
  assert.deepEqual(h.createdPayreqs.map((r) => r.deposit_ref), orders);
  assert.ok(h.createdPayreqs.every((r, i) => r.memo.includes(`그로블 ${orders[i]}`)));
  assert.ok(h.posts[0].includes("1234567890123456789"));
  // 영문 · 숫자 · - · _ 밖의 글자는 번호로 보지 않는다 → 카드 없이 원장에게
  const odd = createPayreqHarness();
  for (const order of ["주문 1", "a,b", "a)&status=eq.x", "x".repeat(101)]) assert.equal((await odd.send(official({ order, id: "evt_z" }))).body.unread, true, order);
  assert.deepEqual([odd.createdPayreqs.length, odd.dms.length], [0, 4]);
});

test("따옴표 없는 긴 숫자 주문번호 — 원본 본문에서 글자로 읽는다 · 원본이 없으면 카드를 만들지 않고 알린다", async () => {
  const raw = (order, id) => {                       // 진짜 전송처럼 원본 바이트에 서명하고 body 는 JSON.parse 로 만든다
    const text = JSON.stringify(official({ order: "__N__", id, name: `가짜 "1234567890123456789"` })).replace('"__N__"', order);
    const rawBody = Buffer.from(text), ts = String(NOW / 1000);
    return { body: JSON.parse(text), rawBody, headers: { "x-groble-timestamp": ts, "x-groble-signature": crypto.createHmac("sha256", SECRET).update(`${ts}.`).update(rawBody).digest("hex") } };
  };
  const a = raw("1234567890123456789", "evt_a"), b = raw("1234567890123456788", "evt_b");
  assert.equal(a.body.data.object.merchantUid, b.body.data.object.merchantUid, "그냥 읽으면 두 주문이 같은 번호가 된다");
  const h = createPayreqHarness();
  for (const x of [a, b, raw("12345678", "evt_c")]) assert.equal((await h.invoke("POST", ENDPOINT, x)).statusCode, 200);
  assert.deepEqual(h.createdPayreqs.map((r) => r.deposit_ref), ["1234567890123456789", "1234567890123456788", "12345678"]);
  // 원본에서도 온전한 정수로 읽지 못하는 모양
  const lost = createPayreqHarness();
  for (const n of ["1.234567890123456789e18", "1234567890123456789.5"]) assert.equal((await lost.invoke("POST", ENDPOINT, raw(n, "evt_d"))).body.unread, true, n);
  assert.deepEqual([lost.createdPayreqs.length, lost.dms.length], [0, 2]);
  assert.equal(mod.orderIdOf(1234567890123456789), null);
});

test("카드가 나간 결제에는 「수동 반영」을 적지 않는다 · 로그에 금액과 주문번호가 없다", async () => {
  const h = createPayreqHarness();
  await h.send(official());
  assert.ok(!/수동 반영|자동 DB 반영 없음/.test(h.posts[0]));
  assert.match(h.posts[0], /결제 신청 #700 으로 올렸어/);
  await h.send(official({ order: "G-1", id: "evt_g", title: "주말 자유반", unit: 199000 }));
  assert.match(h.posts[1], /수동 반영/);
  await h.send(official());
  const logs = JSON.stringify(h.logs);
  for (const x of ["550000", "550,000", "20261230ABC1", "G-1", "199000"]) assert.ok(!logs.includes(x), x);
});

test("환불이 온 대기 신청은 승인을 멈춘다 · 취소 요청만 온 것은 멈추지 않고 카드에 적는다 · 확인 안 된 알림은 못 멈춘다", async () => {
  const refund = { type: "payment.refunded", id: "evt_r", refund: { amount: 550000, refundedAt: "2026-12-24T10:00:00+09:00" } };
  const h = createPayreqHarness();
  await h.send(official());
  await h.send(official(refund));
  assert.deepEqual(h.holds, [[700, "그로블에서 환불된 결제야"]]);
  assert.match(h.dms[0], /승인을 멈춰 뒀어/);
  const fake = createPayreqHarness({ env: {}, paymentRequests: [{ ...SAME, id: 5, requested_by: "app:101" }] });
  await fake.invoke("POST", ENDPOINT, { body: official(refund) });
  assert.equal(fake.holds.length, 0);
  const early = createPayreqHarness();
  await early.send(official({ type: "payment.cancel_requested", id: "evt_q", cancel: { requestedAt: "2026-12-24T10:00:00+09:00" } }));
  await early.send(official());
  assert.equal(early.holds.length, 0);
  assert.match(early.cardCalls[0].opts.lines[0], /취소 요청이 결제 알림보다 먼저 왔어/);
});

test("처리 기록을 읽는 동안 온 알림도 다 읽을 때까지 기다린다 — 먼저 온 환불을 놓치지 않는다", async () => {
  let open; const gate = new Promise((r) => { open = r; });
  const saved = { seen: { "ord:20261230ABC1:payment_cancelled:x": NOW - 1000 } };
  const h = createPayreqHarness({ stateGetImpl: async () => { await gate; return saved; } });
  const all = Promise.all([h.send(official({ order: "Z-1", id: "evt_z1" })), h.send(official())]);
  setTimeout(open, 20);
  assert.deepEqual((await all).map((r) => r.statusCode), [200, 200]);
  assert.deepEqual(h.createdPayreqs.map((r) => r.deposit_ref), ["Z-1"]);
});

test("낸 돈이 정가보다 크면 사람이 본다 · 비슷한 이름은 시간권 같다고 적는다", async () => {
  const h = createPayreqHarness();
  await h.send(official({ final: 600000 }));
  assert.match(h.dms[0], /가격이나 수량이 가격표와 달라서/);
  await h.send(official({ order: "V-1", id: "evt_v", title: "이무리 직강 8시간 특가", unit: 90000 }));
  assert.match(h.dms[1], /직강 시간권 같은데 모르는 상품 이름이라/);
  assert.equal(h.createdPayreqs.length, 0);
});

test("승인 카드에 덧붙는 확인할 것 — 별명으로 찾은 사람 · 정가보다 적게 낸 돈 · 비슷한 신청(2-4 · 2-6)", async () => {
  const row = { ...SAME, id: 5, requested_by: "groble:webhook", deposit_ref: "ABCD-1234" };
  const q = []; const sel = (rows) => async (_t, s) => { q.push(s); return rows; };
  assert.deepEqual(await mod.cardNotes(sel([row]), row), ["그로블 별명으로 찾은 사람이라 다를 수 있어"], "자기 자신은 빼고 본다");
  assert.match(q[0], /pay_channel=eq\.groble&status=in\.\(pending,approved\)&amount=eq\.550000&order=id\.desc/);
  const app = { ...SAME, id: 4, requested_by: "app:101", deposit_ref: "abcd-1234" };
  assert.match((await mod.cardNotes(sel([app]), row))[1], /비슷한 신청 #4이 있어/);
  assert.match((await mod.cardNotes(sel([row]), app))[0], /비슷한 신청 #5이 있어/);
  assert.deepEqual(await mod.cardNotes(sel([{ ...app, student_id: 102 }]), app), [], "다른 사람");
  // 결제한 날이 이틀 넘게 다르면 다른 결제 · 어느 한쪽이라도 모르면 날짜와 관계없이 알린다
  assert.equal((await mod.cardNotes(sel([{ ...app, paid_on: "2026-12-25" }]), row)).length, 1);
  assert.equal((await mod.cardNotes(sel([{ ...app, paid_on: "2026-12-24" }]), row)).length, 2);
  const late = { ...app, paid_on: "2026-12-30", memo: "앱 카드 결제 신청 · 결제일 안 적음 · 이무리 직강 48시간" };
  assert.match((await mod.cardNotes(sel([late]), row))[1], /비슷한 신청 #4이 있어/);
  assert.match((await mod.cardNotes(sel([row]), late))[0], /비슷한 신청 #5이 있어/);
  assert.match((await mod.cardNotes(sel([]), { ...row, amount: 100 }))[1], /정가는 550,000원인데 더 적게 냈어/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8"), /groble-webhook\.cjs"\)\.cardNotes\(sbSelect, req\)\.catch/);
});

test("저장을 못 하면 503 · 다시 오면 그때 들어간다 · 카드만 못 보냈으면 카드만 다시 보낸다", async () => {
  let down = true;
  const saved = [];
  const h = createPayreqHarness({ paymentRequests: saved, createPayreqImpl: async (row) => {
    if (down) throw Object.assign(new Error("db_down"), { status: 500 });
    const r = { id: 900, ...row }; saved.push(r); return r;
  } });
  const bad = await h.send(official());
  assert.deepEqual([bad.statusCode, bad.body.error.code], [503, "not_saved"]);
  down = false;
  assert.equal((await h.send(official())).body.payreqCreated, true);
  assert.equal(saved.length, 1);

  let sent = false;
  const c = createPayreqHarness({ payreqCardImpl: async () => sent });
  assert.equal((await c.send(official())).statusCode, 503);
  sent = true;
  assert.equal((await c.send(official())).statusCode, 200);
  assert.deepEqual([c.createdPayreqs.length, c.cardCalls.length], [1, 2]);
});

test("환불한 시간권 — 전액이면 새 예약과 이용 기간 알림이 멈추고, 일부면 그대로 두고 원장에게 묻는다 · 취소 요청은 아님 · 못 적으면 DM 에 적고 다시 받는다", async () => {
  const marked = []; let fail = false;
  const h = createPayreqHarness({ passRefunded: async (id, day, partial, more) => { if (fail) throw new Error("db_down"); marked.push([id, day, partial, more]); return "in"; } });
  await h.send(official());
  await h.send(official({ type: "payment.cancel_requested", id: "evt_r1", cancel: { requestedAt: "2026-12-24T10:00:00+09:00" } }));
  h.paymentRequests[0].status = "approved"; h.paymentRequests[0].student_id = 101;
  await h.send(official({ type: "payment.cancel_requested", id: "evt_r2", cancel: { requestedAt: "2026-12-24T11:00:00+09:00" } }));
  assert.equal(marked.length, 0);
  fail = true;
  const refund = official({ type: "payment.refunded", id: "evt_r3", refund: { amount: 50000, partialRefund: true, refundedAt: "2026-12-25T10:00:00+09:00" } });
  assert.equal((await h.send(refund)).statusCode, 503);
  assert.match(h.dms.at(-1), /· 환불 표시를 못 했어요\. 직접 눌러 주세요\n· 누르는 곳: 관리 화면 도구 탭의 「환불 미리 보기」에 명부 번호\(101\)를 넣고/);
  assert.doesNotMatch(h.dms.at(-1), /그대로 쓸 수 있게 뒀어/);
  fail = false;
  assert.equal((await h.send(refund)).statusCode, 200);
  assert.equal(marked.length, 1);
  assert.deepEqual([marked[0][0], marked[0][2], marked[0][3].won], [700, true, 50000]);
  assert.match(marked[0][3].key, /2026-12-25T10:00/);
  assert.match(marked[0][1], /^\d{4}-\d{2}-\d{2}$/);
  assert.match(h.dms.at(-1), /일부만 환불된 거라 남은 시간은 그대로 쓸 수 있게 뒀어/);
  assert.match(h.dms.at(-1), /답하는 곳: 관리 화면 도구 탭의 「환불 미리 보기」에 명부 번호\(101\)를 넣고 「환불 금액 보기」를 누르면 시간권마다 단추가 나와\. 이제 안 쓰면 「환불했어」, 계속 쓰면 「계속 쓰셔」를 눌러줘/);
  assert.doesNotMatch(h.dms.at(-1), /새 예약은 막았고|환불로 바꿔줘|표시를 못/);
  assert.equal((await h.send(official({ type: "payment.refunded", id: "evt_r4", refund: { amount: 550000, refundedAt: "2026-12-26T10:00:00+09:00" } }))).statusCode, 200);
  assert.deepEqual([marked.length, marked[1][0], marked[1][2]], [2, 700, false]);
  assert.match(h.dms.at(-1), /새 예약은 막았고 이용 기간 알림에서도 뺐어/);
});

test("시간이 아직 안 들어간 신청의 환불 — 승인 전이든 뒤든 적어 두고, 승인된 것이면 이제 안 들어간다고 알린다", async () => {
  for (const [status, partial, want] of [["approved", false, /「확인했어, 그대로 넣기」를 눌러도 안 들어가게 막아 뒀어/], ["approved", true, /넣으면 계속 쓰는지 다시 물어볼게/], ["pending", false, null]]) {
    const marked = [], h = createPayreqHarness({ passRefunded: async (...a) => { marked.push(a); return "wait"; } });
    await h.send(official());
    h.paymentRequests[0].status = status;
    await h.send(official({ type: "payment.refunded", id: "evt_w1", refund: { amount: partial ? 50000 : 550000, partialRefund: partial, refundedAt: "2026-12-25T10:00:00+09:00" } }));
    assert.deepEqual(marked.map((m) => [m[0], m[2]]), [[700, partial]], status);
    if (want) assert.match(h.dms.at(-1), want); else assert.doesNotMatch(h.dms.at(-1), /직강 시간은 아직/);
    assert.doesNotMatch(h.dms.at(-1), /새 예약은 막았고/);
  }
});

test("취소 · 환불은 조용히 넘기지 않는다 — 이미 승인된 신청 번호 · 일부 환불 두 번 · 취소가 먼저 온 주문", async () => {
  const h = createPayreqHarness();
  await h.send(official());
  h.paymentRequests[0].status = "approved";
  await h.send(official({ type: "payment.cancel_requested", id: "evt_2", cancel: { requestedAt: "2026-12-24T10:00:00+09:00" } }));
  await h.send(official({ type: "payment.refunded", id: "evt_3", refund: { amount: 50000, partialRefund: true, refundedAt: "2026-12-25T10:00:00+09:00" } }));
  await h.send(official({ type: "payment.refunded", id: "evt_4", refund: { amount: 100000, partialRefund: true, refundedAt: "2026-12-26T10:00:00+09:00" } }));
  assert.equal(h.dms.length, 3);
  assert.match(h.dms[0], /취소 요청이 왔어[\s\S]*#700 로 이미 승인됐어/);
  assert.match(h.dms[1], /환불이 끝났어\(일부 금액\)[\s\S]*50,000원/);
  assert.match(h.dms[2], /100,000원/);
  assert.equal(h.createdPayreqs.length, 1);
  for (const refund of [{ amount: 550000, refundedAt: "2026-12-26T10:00:00+09:00" }, { amount: 550000 }]) {
    const first = createPayreqHarness();
    await first.send(official({ type: "payment.refunded", id: "evt_9", refund }));
    await first.send(official());
    assert.equal(first.createdPayreqs.length, 0);
    assert.match(first.dms[1], /취소 알림이 먼저 왔어/);
  }
});

test("읽지 못한 알림 — 값 없이 칸 이름만 남기고 원장에게 알린다 · 남기지도 알리지도 못하면 503", async () => {
  const h = createPayreqHarness();
  const odd = { kind: "새 모양", box: { secretName: "홍길동", phone: "010-1234-5678" } };
  const r = await h.send(odd);
  assert.deepEqual([r.statusCode, r.body.unread], [200, true]);
  const kept = h.opsState[mod.UNREAD_KEY];
  assert.deepEqual(kept.items[0].keys, ["kind", "box", "box.secretName", "box.phone"]);
  assert.ok(!/홍길동|1234|새 모양/.test(JSON.stringify(kept) + h.dms.join() + JSON.stringify(h.logs)));
  assert.match(h.dms[0], /내용을 읽지 못했어/);
  const dead = createPayreqHarness({ dm: false, channel: false, stateGetImpl: async () => { throw new Error("db"); } });
  assert.equal((await dead.send(odd)).statusCode, 503);
});

test("처리 기록을 못 읽은 동안에는 지난 기록을 덮어쓰지 않는다", async () => {
  const opsState = { [STATE_KEY]: { seen: { "ord:OLD:payment_completed": NOW - 1000 } } };
  const h = createPayreqHarness({ opsState, stateGetImpl: async () => { throw new Error("db"); } });
  assert.equal((await h.send(official())).statusCode, 200);
  assert.deepEqual(Object.keys(opsState[STATE_KEY].seen), ["ord:OLD:payment_completed"]);
});

test("이름에 연락처가 섞여 있어도 신청 · 카드 · DM · 로그에 남지 않는다", async () => {
  const h = createPayreqHarness();
  await h.send(official({ name: "홍길동 010-1234-5678" }));
  await h.send(official({ order: "P-1000", id: "evt_p", name: "홍길동 010-1234-5678", title: "레슨 문의 buyer@example.com" }));
  const out = JSON.stringify([h.createdPayreqs, h.cardCalls, h.dms]);
  for (const x of ["010-1234-5678", "buyer@example.com"]) assert.ok(!out.includes(x), x);
  assert.equal(h.createdPayreqs[0].student_name, "홍길동");
  assert.ok(!/홍길동|010-1234|buyer@/.test(JSON.stringify(h.logs)));
});

test("Item 687: 그로블 「상담」 결제 → 열린 상담 신청 후보 번호(읽기만) · 레슨 결제는 조회 안 함 · 아무 표도 쓰지 않는다", async () => {
  const at = new Date(NOW - 2 * 86400_000).toISOString();
  const h = createPayreqHarness({ consults: [{ id: 77, status: "pending", paid_status: "unpaid", student_name: "홍길동", created_at: at }] });
  const r = await h.send(official({ title: "1:1 레벨 테스트 상담", unit: 45000 }));
  assert.deepEqual(r.body.consultCandidates, [77], JSON.stringify(h.logs));
  assert.deepEqual(h.touchedWriteTables, []);
  assert.match(h.dms[0], /상담 신청 후보: #77/);
  assert.deepEqual((await h.send(official({ order: "L-9000", id: "evt_l" }))).body.consultCandidates, []);
});
