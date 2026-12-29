"use strict";
const paidGuard = require("./consult-paid-guard.cjs");   // 그로블 상담 결제 → 상담 신청 짝 후보(Item 687)
// ═══════════════ 그로블(Groble) 실시간 결제 웹훅 수신 (Item #144) ═══════════════
//   POST /api/webhooks/groble        — 그로블 공식 웹훅(일반결제 완료/취소요청/취소완료, 정기결제 완료/실패/취소/해지 + 테스트 발송)
//   GET  /api/webhooks/groble/recent — 최근 수신 20건 메모리 링버퍼 조회(오너 JWT 또는 x-admin-key=OWNER_API_KEY)
//
//   무사고 원칙 (ZERO AUTO-WRITE TO PAYMENTS/STUDENTS):
//     - 절대 payments / students / lesson_enrollments / courses 자동 INSERT · UPDATE 금지.
//     - Supabase 조회는 구매자명으로 기존 students 매칭 여부 확인(읽기전용 sbSelect)만 수행.
//     - 중복 방지(idempotency): 주문번호 + 이벤트 기준 메모리 + ops_state('groble_webhook:seen') 안전 기록(DDL 없음).
//     - 전화번호 · 이메일 · 계좌 형태 개인정보는 로그 · 링버퍼 · Discord · Orca 알림 어디에도 원문 노출 금지(마스킹).
//     - 보낸 곳 확인(공식 서명): env GROBLE_WEBHOOK_SECRET 이 있으면 X-Groble-Signature = HEX(HMAC-SHA256(비밀값, "{timestamp}.{원본 본문}")) ·
//       timestamp ±5분을 확인한다. 틀리면 401 + 오너 DM.
//       비밀값이 없으면 전부 「확인되지 않은 알림」이다 — P 승인 카드를 만들지 않고 오너에게 알리기만 한다.
//       그동안 GROBLE_WEBHOOK_TOKEN 이 있으면 토큰이 틀린 요청은 받지 않는다(주소에 붙어 다니는 값이라 맞아도 확인으로 치지 않는다).
//     - P 승인 카드는 이무리 개인레슨 세 상품(GROBLE_LESSONS)만 만든다. 누가 사든 담당은 이무리다. 나머지는 「무엇이 팔렸다」 DM 만 보낸다.
//     - 저장(승인 카드가 될 신청 행) · 알림이 끝난 다음에만 200 이다. 못 했으면 503 — 그로블이 약 44시간 동안 7번 다시 보낸다.
//     - 읽지 못한 알림은 값 없이 칸 이름만 ops_state('groble_webhook:unread')에 남기고 오너에게 DM 한다.
//     - 즉시 알림:
//       1) GROBLE_ALERT_WEBHOOK_URL (미설정 시 기존 DISCORD_APPLY_WEBHOOK 재사용) → Discord 요약 알림
//       2) GROBLE_ORCA_WEBHOOK_URL → Orca 요약 JSON POST
// ═══════════════════════════════════════════════════════════════════════════════

const crypto = require("node:crypto");

const ENDPOINT = "/api/webhooks/groble";
const RECENT_ENDPOINT = "/api/webhooks/groble/recent";
const STATE_KEY = "groble_webhook:seen";
const UNREAD_KEY = "groble_webhook:unread";
const UNREAD_MAX = 5;                  // 읽지 못한 알림은 최근 5건의 칸 이름만
const SIGN_WINDOW_SEC = 300;           // 서명 시각 ±5분(공식 문서)
const DM_WINDOW_MS = 10 * 60_000;      // 확인 안 된 요청이 오너 DM 을 도배하지 못하게 10분 단위로 센다
// P 가 들어가는 카드 상품 — 이무리 개인레슨 세 개뿐이다(판매 주소의 상품 번호 · 가격은 config/payments.js PRICES 와 같다: 시험이 견준다).
const GROBLE_LESSONS = Object.freeze([
  Object.freeze({ id: "gD3mTv", games: 10, hours: 2, won: 55000 }),
  Object.freeze({ id: "9tTaRh", games: 20, hours: 4, won: 105000 }),
  Object.freeze({ id: "fKprge", games: 30, hours: 6, won: 150000 }),
]);
const LESSON_QUANTITY_MAX = 5;         // payment_requests.quantity 제약(1~5)과 같다
const RECENT_MAX = 20;
const SEEN_TTL_MS = 30 * 86400_000;   // 30일 중복 방지 보관
const MAX_SEEN_MEMORY = 5000;
const MAX_SEEN_DB = 500;
const MAX_AMOUNT = 1_000_000_000;
const NOTIFY_TIMEOUT_MS = 5000;
const PAYREQ_ELIGIBLE_EVENTS = Object.freeze(["payment_completed", "subscription_paid"]);

const EVENT_LABELS = Object.freeze({
  test: "🧪 **[테스트] 그로블 웹훅 수신 확인**",
  payment_completed: "💳 **그로블 결제 완료**",
  payment_cancel_requested: "⚠️ **그로블 취소 요청**",
  payment_cancelled: "❌ **그로블 결제 취소 완료**",
  subscription_paid: "🔄 **그로블 정기결제 완료**",
  subscription_failed: "🚨 **그로블 정기결제 실패**",
  subscription_cancelled: "🛑 **그로블 정기결제 취소/해지**",
  unknown: "🔔 **그로블 웹훅 알림**",
});

// ═══════════════ 순수 유틸 · 마스킹 · 정규화 ═══════════════
const str = (v) => (v == null ? "" : String(v));

const EMAIL_TOKEN_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}$/;

// 전화번호 · 이메일 · 계좌 모양 마스킹 (주문번호·타임스탬프 오탐 및 ReDoS 방지)
function maskPII(input) {
  const s = str(input).slice(0, 4000);
  if (!s) return "";
  return s
    // 이메일 (선형 토큰 스캔 + 앵커 검증으로 ReDoS 원천 차단)
    .replace(/[^\s/(),;:"'<>]+/g, (tok) => (EMAIL_TOKEN_RE.test(tok) ? "[메일]" : tok))
    // 한국 휴대폰 번호 (010-1234-5678, 01012345678, +82-10-1234-5678, +82 010 1234 5678 등)
    .replace(/(?<!\d)(?:\+?82[- .]?0?1[016789]|01[016789])[- .]?\d{3,4}[- .]?\d{4}(?!\d)/g, "[연락처]")
    // 한국 유선/인터넷 전화 (02-1234-5678, 031-123-4567, 070-1234-5678 등 — 구분자 있는 형태)
    .replace(/(?<!\d)(?:02|0[3-7]\d)[- .]\d{3,4}[- .]\d{4}(?!\d)/g, "[연락처]")
    // 하이픈 3덩어리 계좌번호 형태 (110-123-456789 — 날짜형 주문번호 GRB-2026-12-0001 제외)
    .replace(/(?<![A-Za-z\d-])(?!20\d\d-)\d{3,6}-\d{2,6}-\d{4,8}(?!\d)/g, "[계좌]")
    // 별표 포함 계좌번호 형태 (778899**012, 123-***-456 — 마크다운 **볼드** 제외)
    .replace(/[0-9*-]{3,32}/g, (tok) => (tok.includes("*") && /\d/.test(tok) ? "[계좌]" : tok));
}

function cleanText(value, maxLen = 120) {
  const s = maskPII(str(value).replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim());
  return s ? s.slice(0, maxLen) : null;
}

// jarvis-lessons.cjs / calendar-course-sync.cjs 와 동일한 상수시간 토큰 비교
function timingSafeTokenMatch(given, expected) {
  const a = Buffer.from(str(given).trim(), "utf8");
  const b = Buffer.from(str(expected).trim(), "utf8");
  if (!a.length || !b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// 요청에서 웹훅 토큰 추출: x-groble-token -> Authorization: Bearer -> ?token=
function extractToken(req) {
  const headers = (req && req.headers) || {};
  const xTok = typeof headers["x-groble-token"] === "string" ? headers["x-groble-token"].trim() : "";
  if (xTok) return xTok;
  const auth = typeof headers.authorization === "string" ? headers.authorization.trim() : "";
  if (auth.length > 7 && auth.slice(0, 7).toLowerCase() === "bearer ") {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  const qTok = req && req.query && typeof req.query.token === "string" ? req.query.token.trim() : "";
  if (qTok) return qTok;
  return "";
}

function parseAmount(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && value <= MAX_AMOUNT ? Math.round(value) : null;
  }
  const s = str(value).replace(/[,원\s₩KRWkrw]/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT ? Math.round(n) : null;
}

function parseTimestamp(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" || /^\d{10,13}$/.test(str(value).trim())) {
    const n = Number(value);
    const ms = n > 0 && n < 1e11 ? n * 1000 : n;
    return Number.isFinite(ms) && ms > Date.parse("2020-01-01") ? new Date(ms).toISOString() : null;
  }
  const ms = Date.parse(str(value).trim());
  return Number.isFinite(ms) && ms > Date.parse("2020-01-01") ? new Date(ms).toISOString() : null;
}

function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v);
}

// 중첩 컨테이너에서 첫 번째 유효 값 탐색
function collectContainers(body) {
  const list = [];
  const seen = new Set();
  const push = (obj) => {
    if (isPlainObject(obj) && !seen.has(obj)) {
      seen.add(obj);
      list.push(obj);
    }
  };
  push(body);
  for (const k of ["data", "payload", "eventData", "order", "payment", "subscription", "content", "product", "item", "buyer", "customer", "user", "member"]) {
    push(body[k]);
  }
  const nestedRoots = [body.data, body.payload, body.order, body.payment].filter(isPlainObject);
  for (const r of nestedRoots) {
    for (const k of ["order", "payment", "subscription", "content", "product", "item", "buyer", "customer", "user", "member"]) {
      push(r[k]);
    }
    if (Array.isArray(r.items) && isPlainObject(r.items[0])) push(r.items[0]);
  }
  if (Array.isArray(body.items) && isPlainObject(body.items[0])) push(body.items[0]);
  return list;
}

function pickFrom(objs, keys) {
  for (const key of keys) {
    for (const obj of objs) {
      if (!isPlainObject(obj)) continue;
      const v = obj[key];
      if (v !== undefined && v !== null && v !== "") {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          const s = typeof v === "string" ? v.trim() : v;
          if (s !== "") return s;
        }
      }
    }
  }
  return null;
}

function pickNestedName(objs, parentKeys, childKeys) {
  for (const obj of objs) {
    for (const pk of parentKeys) {
      const sub = obj[pk];
      if (!isPlainObject(sub)) continue;
      for (const ck of childKeys) {
        const v = sub[ck];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
    }
  }
  return null;
}

function classifyEvent(rawEvent, status, isTestFlag) {
  if (isTestFlag) return "test";
  const ev = str(rawEvent).trim().toLowerCase();
  const st = str(status).trim().toLowerCase();
  const combined = `${ev} ${st}`.trim();

  if (/\b(test|ping|verify|sample)\b|webhook[._-]?test|테스트/.test(ev) || /^(test|ping)$/.test(st)) {
    return "test";
  }

  const isSub = /subscri|billing|recurring|regular|정기|구독/.test(combined);
  if (isSub) {
    if (/fail|error|declin|reject|실패/.test(combined)) return "subscription_failed";
    if (/cancel|terminat|unsubscrib|stop|end|expir|취소|해지/.test(combined)) return "subscription_cancelled";
    if (/paid|complet|success|approv|done|완료|성공/.test(combined)) return "subscription_paid";
  }

  if (/cancel[._\s-]?request|refund[._\s-]?request|cancel_pending|취소\s*요청|환불\s*요청/.test(combined)) {
    return "payment_cancel_requested";
  }
  if (/cancel|refund|void|취소|환불/.test(combined)) {
    return "payment_cancelled";
  }
  if (/paid|complet|success|approv|done|payment_done|order_paid|결제\s*완료|결제완료/.test(combined)) {
    return "payment_completed";
  }
  return "unknown";
}

// 공식 이벤트 이름(https://www.groble.im/help/guides/webhook/events) → 우리 분류
const OFFICIAL_EVENTS = Object.freeze({
  "payment.completed": "payment_completed",
  "payment.cancel_requested": "payment_cancel_requested",
  "payment.refunded": "payment_cancelled",
  "subscription_payment.completed": "subscription_paid",
  "subscription_payment.refunded": "payment_cancelled",
  "subscription_payment.failed": "subscription_failed",
  "subscription.cancel_requested": "subscription_cancelled",
  "subscription.terminated": "subscription_cancelled",
});

// 공식 모양 {id, type, occurredAt, data:{object:{merchantUid, buyer, content, options, pricing, payment, refund …}}} 만 읽는다.
//   구매자 연락처 · 메일 · 배송지 · 취소 사유 글은 읽지도 않는다. 공식 모양이 아니면 null(아래 예전 방식으로 읽는다).
function normalizeOfficial(body, nowMs) {
  const o = isPlainObject(body?.data) && isPlainObject(body.data.object) ? body.data.object : null;
  if (!o || typeof body.type !== "string") return null;
  const obj = (v) => (isPlainObject(v) ? v : {});
  const content = obj(o.content), pricing = obj(o.pricing), refund = obj(o.refund), cancel = obj(o.cancelRequest);
  const type = body.type.trim();
  const eventId = cleanText(body.id, 100);
  const orderId = cleanText(o.merchantUid, 100);
  const isTest = /^evt_test_/.test(str(body.id)) || /^test_merchant_/.test(str(o.merchantUid));
  const event = isTest ? "test" : (OFFICIAL_EVENTS[type] || "unknown");
  const lines = (Array.isArray(o.options) ? o.options : []).filter(isPlainObject).map((x) => ({
    name: cleanText(x.name, 80), quantity: Number(x.quantity), unitWon: parseAmount(x.unitDiscountedPrice),
  }));
  const paidWon = parseAmount(pricing.finalAmount);
  const refundWon = parseAmount(refund.amount);
  return {
    eventCategory: event,
    rawEvent: cleanText(type, 80),
    isTest,
    official: true,
    eventId,
    orderId,
    contentId: cleanText(content.id, 60),
    buyerName: cleanText(obj(o.buyer).displayName, 80),
    productName: cleanText(content.title, 140),
    optionName: cleanText(lines.map((l) => l.name).filter(Boolean).join(" / "), 120),
    lines,
    amount: event === "payment_cancelled" && refundWon != null ? refundWon : paidWon,
    partialRefund: refund.partialRefund === true,
    // 같은 주문의 부분 환불이 여러 번 올 수 있다 — 환불(요청) 시각까지 넣어야 두 번째 환불이 「중복」으로 버려지지 않는다
    stepAt: cleanText(refund.refundedAt || cancel.requestedAt, 40),
    status: null,
    paidAt: parseTimestamp(obj(o.payment).purchasedAt) || parseTimestamp(body.occurredAt),
    receivedAt: new Date(nowMs).toISOString(),
  };
}

// 유연한 그로블 웹훅 페이로드 정규화 (전화번호/이메일 등 개인 연락처 원문 제거 · 마스킹)
function normalizePayload(rawBody, nowMs = Date.now()) {
  const official = normalizeOfficial(rawBody, nowMs);
  if (official) return official;
  const containers = collectContainers(rawBody);
  const topAndData = [rawBody, rawBody.data, rawBody.payload].filter(isPlainObject);

  const rawEventVal = pickFrom(topAndData, ["event", "eventType", "event_type", "type", "eventName", "event_name", "webhookEvent", "action"])
    || pickFrom(containers, ["event", "eventType", "event_type", "type"]);

  const statusVal = pickFrom(containers, ["status", "orderStatus", "order_status", "paymentStatus", "payment_status", "state"]);

  const explicitTest = rawBody.test === true || rawBody.test === 1 || rawBody.test === "1"
    || rawBody.isTest === true || rawBody.is_test === true
    || (isPlainObject(rawBody.data) && (rawBody.data.test === true || rawBody.data.isTest === true || rawBody.data.is_test === true))
    || (isPlainObject(rawBody.payload) && (rawBody.payload.test === true || rawBody.payload.isTest === true));

  const eventCategory = classifyEvent(rawEventVal, statusVal, explicitTest);

  // orderId 계열 우선, 마지막 폴백으로 id
  const rawOrderId = pickFrom(containers, [
    "orderId", "order_id", "merchantUid", "merchant_uid", "orderNumber", "order_number",
    "orderNo", "order_no", "paymentId", "payment_id", "transactionId", "transaction_id",
  ]) || pickFrom(topAndData, ["id"]) || pickFrom(containers, ["id"]);

  const rawBuyerName = pickFrom(containers, [
    "buyerName", "buyer_name", "customerName", "customer_name", "userName", "user_name",
    "memberName", "member_name", "purchaserName", "ordererName", "payerName",
  ]) || pickNestedName(topAndData, ["buyer", "customer", "user", "member", "orderer"], ["name", "fullName", "nickname"]);

  const rawProductName = pickFrom(containers, [
    "productName", "product_name", "contentTitle", "content_title", "contentName", "content_name",
    "itemName", "item_name", "goodsName", "orderName", "order_name",
  ]) || pickNestedName(topAndData, ["product", "content", "item"], ["title", "name", "productName", "contentTitle"])
    || pickFrom(topAndData, ["title"]);

  const rawOptionName = pickFrom(containers, [
    "optionName", "option_name", "optionTitle", "option_title", "selectedOption", "variantName", "option",
  ]) || pickNestedName(containers, ["option", "selectedOption", "variant"], ["optionName", "optionTitle", "title", "name"]);

  const rawAmount = pickFrom(containers, [
    "amount", "totalPrice", "total_price", "totalAmount", "total_amount",
    "paymentAmount", "payment_amount", "paidAmount", "paid_amount", "finalPrice", "final_price", "price", "orderAmount",
  ]);

  const rawPaidAt = pickFrom(containers, [
    "paidAt", "paid_at", "approvedAt", "approved_at", "completedAt", "completed_at",
    "cancelledAt", "canceledAt", "createdAt", "created_at", "timestamp", "occurredAt",
  ]);

  const orderId = cleanText(rawOrderId, 100);
  const buyerName = cleanText(rawBuyerName, 80);
  const productName = cleanText(rawProductName, 140);
  const optionName = cleanText(rawOptionName, 120);
  const amount = parseAmount(rawAmount);
  const status = cleanText(statusVal, 60);
  const rawEvent = cleanText(rawEventVal, 80);
  const paidAt = parseTimestamp(rawPaidAt);

  return {
    eventCategory,
    rawEvent,
    isTest: eventCategory === "test",
    official: false,
    contentId: cleanText(pickFrom(containers, ["contentId", "content_id", "productId", "product_id"]), 60),
    orderId,
    buyerName,
    productName,
    optionName,
    amount,
    status,
    paidAt,
    receivedAt: new Date(nowMs).toISOString(),
  };
}

// 학생 조회용 순수 이름 정리(구매자명에 전화번호·괄호 등이 섞여 있어도 이름만 추출)
function lookupNameOf(buyerName) {
  const s = str(buyerName)
    .replace(/\[연락처\]|\[메일\]|\[계좌\]/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || null;
}

// 중복 방지 키: 주문번호 + 정규화 이벤트 (테스트 이벤트는 반복 발송 허용 위해 null)
function buildIdempotencyKey(norm) {
  if (!norm || norm.isTest) return null;
  const ev = norm.eventCategory !== "unknown"
    ? norm.eventCategory
    : (norm.rawEvent || norm.status || "event").toLowerCase();
  // 공식 알림의 결제 완료가 아닌 것 — 부분 환불 · 재요청 · 해지 요청과 해지 완료가 서로를 중복으로 지우지 않게 종류와 시각까지 본다
  if (norm.official && !PAYREQ_ELIGIBLE_EVENTS.includes(norm.eventCategory)) {
    const step = norm.stepAt || norm.eventId;
    if (norm.orderId && step) return `ord:${norm.orderId}:${ev}:${step}`;
    if (norm.eventId) return `evt:${norm.eventId}`;
  }
  if (norm.orderId) return `ord:${norm.orderId}:${ev}`;
  if (norm.eventId) return `evt:${norm.eventId}`;
  const fp = crypto.createHash("sha256")
    .update(`groble:v1\n${ev}\n${norm.buyerName || ""}\n${norm.productName || ""}\n${norm.optionName || ""}\n${norm.amount ?? ""}\n${norm.paidAt || ""}`)
    .digest("hex")
    .slice(0, 32);
  return `hash:${fp}`;
}

function formatWon(amount) {
  return amount == null ? "-" : `${Number(amount).toLocaleString("ko-KR")}원`;
}

// 수강생 앱 카드 신청과 똑같이 주문번호만 적는다 — 부분 유니크(uq_payreq_groble_order)가 웹훅과 앱에서 온 같은 주문을 한 신청으로 막는다
function depositRefOf(orderId, dedupeKey) {
  if (orderId) return String(orderId);
  if (dedupeKey) return `groble:${dedupeKey}`;
  return null;
}

function kstDateOf(iso, fallbackMs = Date.now()) {
  const ms = Date.parse(str(iso));
  const at = Number.isFinite(ms) ? ms : fallbackMs;
  return new Date(at + 9 * 3600_000).toISOString().slice(0, 10);
}

// 그로블 상품명·옵션명 → payment_requests.kind · games 추론 (미확정 상품은 '기타' 안전 폴백)
function inferPayreqProduct(productName, optionName) {
  const text = `${str(productName)} ${str(optionName)}`.trim();
  if (!text) return { kind: "기타", games: null };
  if (/(?:레벨\s*테스트|상담)/.test(text) && !/레슨/.test(text)) {
    return { kind: "상담", games: null };
  }
  if (/(?:세트|통합반)/.test(text)) {
    return { kind: "세트", games: null };
  }
  if (/(?:직강|주말|강의)/.test(text)) {
    return { kind: "강의", games: null };
  }
  const m = /(\d{1,3})\s*(?:P|p|판|회)(?![가-힣A-Za-z0-9])/.exec(text);
  if (m) {
    const games = Number(m[1]);
    if (Number.isInteger(games) && games > 0 && games <= 500) {
      return { kind: "판수", games };
    }
  }
  return { kind: "기타", games: null };
}

// 이 결제가 이무리 개인레슨 세 상품인가 → { games, quantity } · 아니면 { reason }
//   상품 번호가 같거나, 이름이 「이무리 개인레슨 10회 (2시간)」 꼴이어야 한다. 전 이름 「이무리 개인레슨 10P」도 받는다. 회차와 시간이 안 맞는 이름은 사람에게 넘긴다. 알림의 content.id 가 판매 주소의 번호와 같은 값인지는 공개 문서에 없어 둘 다 본다.
//   낱개 값이 가격표와 다르면(가격이 바뀜 · 다른 선택지) 짐작하지 않고 사람에게 넘긴다. 쿠폰은 낱개 값이 그대로라 지나간다.
function lessonOf(norm) {
  const title = str(norm.productName).trim();
  const byId = norm.contentId ? GROBLE_LESSONS.find((l) => l.id === norm.contentId) : null;
  const m = /^이무리\s*개인\s*레슨\s*(\d{1,3})\s*(?:P|회(?:\s*\((\d{1,2})\s*시간\))?)$/i.exec(title);
  const byName = m ? GROBLE_LESSONS.find((l) => l.games === Number(m[1])) : null;
  if (byName && m[2] && Number(m[2]) !== byName.hours) return { reason: "mismatch" };
  if (!byId && !byName) return { reason: "not_lesson" };
  if (byId && byName && byId !== byName) return { reason: "mismatch" };
  const item = byId || byName;
  let quantity;
  if (norm.official) {
    const lines = norm.lines || [];
    if (!lines.length || lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1 || l.unitWon !== item.won)) return { reason: "mismatch" };
    quantity = lines.reduce((s, l) => s + l.quantity, 0);
  } else {
    quantity = Number(norm.amount) / item.won;
  }
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > LESSON_QUANTITY_MAX) return { reason: "mismatch" };
  if (!(Number(norm.amount) > 0)) return { reason: "mismatch" };
  return { games: item.games * quantity, quantity };
}

// 이 알림을 읽었다고 볼 수 있는가 — 결제 · 취소는 주문번호와 상품이 있어야 하고, 결제는 금액까지 있어야 한다
function isReadable(norm) {
  if (norm.isTest) return true;
  if (norm.eventCategory === "unknown") return false;
  if (norm.eventCategory.startsWith("subscription_") && norm.eventCategory !== "subscription_paid") return !!(norm.orderId || norm.eventId || norm.productName);
  if (!norm.orderId || !norm.productName) return false;
  return !PAYREQ_ELIGIBLE_EVENTS.includes(norm.eventCategory) || norm.amount != null;
}

// 읽지 못한 알림의 칸 이름만(값은 절대 넣지 않는다). 이름이 영문 칸 모양이 아니면 그것도 가린다.
function keyPaths(value, prefix = "", out = [], depth = 0) {
  if (out.length >= 120 || depth > 6) return out;
  if (Array.isArray(value)) return value.length ? keyPaths(value[0], `${prefix}[]`, out, depth + 1) : out;
  if (!isPlainObject(value)) return out;
  for (const [k, v] of Object.entries(value)) {
    if (out.length >= 120) break;
    const path = `${prefix ? `${prefix}.` : ""}${/^[A-Za-z_][A-Za-z_]{0,39}$/.test(k) ? k : "?"}`;
    out.push(path);
    keyPaths(v, path, out, depth + 1);
  }
  return out;
}

// 공식 서명 확인 — HEX(HMAC-SHA256(secret, "{timestamp}.{raw_body}")). 비밀값을 바꾼 뒤 24시간은 이전 값 서명도 함께 온다.
function verifySignature({ secret, headers = {}, rawBody, nowMs }) {
  const ts = str(headers["x-groble-timestamp"]).trim();
  if (!/^\d{9,11}$/.test(ts) || !Buffer.isBuffer(rawBody)) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > SIGN_WINDOW_SEC) return false;
  const want = crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex");
  return ["x-groble-signature", "x-groble-signature-previous"]
    .some((h) => timingSafeTokenMatch(str(headers[h]).toLowerCase(), want));
}

// 오너 DM 문구 — 승인 카드가 나가지 않는 모든 알림(운영진 대상 기존 말투)
function ownerNoticeText(record) {
  const what = `${record.productName || "상품 이름 없음"}${record.optionName && record.optionName !== record.productName ? ` / ${record.optionName}` : ""}`;
  const facts = [`· 산 사람: ${record.buyerName || "-"}`, `· 금액: ${formatWon(record.amount)}`, `· 그로블 주문번호: ${record.orderId || "-"}`];
  const lines = [];
  if (PAYREQ_ELIGIBLE_EVENTS.includes(record.event)) {
    lines.push(`**그로블에서 팔렸어: ${what}**`, ...facts);
    if (record.cancelledFirst) lines.push("· 이 주문은 취소 알림이 먼저 왔어. 그래서 P 승인 카드는 만들지 않았어");
    else if (!record.verified) lines.push("· 보낸 곳을 확인하지 못한 알림이라 P 승인 카드는 만들지 않았어. 그로블 판매 내역을 확인하고, 이무리 개인레슨이면 관리 화면 도구 탭의 「카드 결제 넣기」로 올려줘");
    else if (record.lessonReason === "mismatch") lines.push("· 레슨 상품인데 가격이나 수량이 가격표와 달라서 P 승인 카드는 만들지 않았어. 확인하고 맞으면 관리 화면 도구 탭의 「카드 결제 넣기」로 올려줘");
    else lines.push("· P가 들어가는 상품이 아니라서 승인 카드는 만들지 않았어");
    if (record.consultCandidates?.length) lines.push(`· 상담 신청 후보: ${record.consultCandidates.slice(0, 3).map((id) => `#${id}`).join(", ")}`);
  } else {
    const head = record.event === "payment_cancel_requested" ? "그로블 취소 요청이 왔어"
      : record.event === "payment_cancelled" ? `그로블 환불이 끝났어${record.partialRefund ? "(일부 금액)" : ""}`
      : record.event === "subscription_failed" ? "그로블 정기결제가 실패했어"
      : "그로블 정기결제 해지 알림이 왔어";
    lines.push(`**${head}: ${what}**`, ...facts);
    if (!record.verified) lines.push("· 보낸 곳을 확인하지 못한 알림이야. 그로블 판매 내역에서 확인해줘");
    const p = record.linkedPayreq;
    if (p === "unknown") lines.push("· 이 주문으로 P가 들어갔는지 확인하지 못했어");
    else if (p?.status === "approved") lines.push(`· 이 주문은 결제 신청 #${p.id} 로 이미 승인됐어. P와 결제 기록은 그대로니까 직접 정리해줘`);
    else if (p?.status === "pending") lines.push(`· 결제 신청 #${p.id} 가 아직 승인 전이야. 환불할 거면 그 카드에서 반려를 눌러줘`);
  }
  return maskPII(lines.join("\n"));
}

// pending payment_requests INSERT 페이로드 구성 (전화번호·이메일·계좌 원문 절대 미포함)
function buildPayreqRow(record, { depositRef, trainerId = null, trainerName = "미지정", lesson = null, nowMs = Date.now() } = {}) {
  const sm = record.studentMatch || {};
  const unique = sm.checked && sm.matched && sm.count === 1 && !sm.ambiguous && Array.isArray(sm.candidates) && sm.candidates[0]
    ? sm.candidates[0]
    : null;
  const { kind, games } = lesson ? { kind: "판수", games: lesson.games } : inferPayreqProduct(record.productName, record.optionName);
  const studentName = cleanText(lookupNameOf(record.buyerName) || record.buyerName, 80) || "그로블 구매자";
  // 결제 시각이 없으면 받은 날을 적고 표시한다 — 승인 단계가 「실제로 결제한 날인지 확인」을 보인다(payreq-paid-on.cjs)
  const memoParts = [`그로블 ${depositRef}`, record.paidAt ? null : "결제일 안 적음", record.productName, record.optionName].filter(Boolean);
  return {
    status: "pending",
    pay_channel: "groble",
    student_id: unique && Number(unique.id) > 0 ? Number(unique.id) : null,
    student_name: studentName,
    trainer_id: Number.isInteger(Number(trainerId)) && Number(trainerId) > 0 ? Number(trainerId) : null,
    trainer_name: cleanText(trainerName, 40) || "미지정",
    kind,
    amount: Number(record.amount),
    games: kind === "판수" && Number(games) > 0 ? Number(games) : null,
    quantity: lesson ? lesson.quantity : 1,
    paid_on: kstDateOf(record.paidAt || record.receivedAt, nowMs),
    deposit_ref: depositRef,
    memo: cleanText(memoParts.join(" · "), 200),
    requested_by: "groble:webhook",
  };
}

function studentMatchSummary(match) {
  if (!match || !match.checked) {
    const reason = match && match.reason ? match.reason : "skipped";
    return reason === "test_event" ? "테스트 발송 (조회 생략)"
      : reason === "no_buyer_name" ? "구매자명 없음 (조회 생략)"
      : reason === "db_unavailable" ? "DB 미연동 (조회 생략)"
      : "조회 실패 (수동 확인 필요)";
  }
  if (!match.matched || match.count === 0) return "신규 (기존 수강생 미매칭)";
  if (match.count === 1) {
    const c = match.candidates[0];
    return `기존 수강생 매칭 (#${c.id} ${c.name}${c.status ? ` · ${c.status}` : ""})`;
  }
  const ids = match.candidates.map((c) => `#${c.id}`).join(", ");
  return `기존 수강생 동명이인 후보 ${match.count}명 (${ids})`;
}

// Discord / 운영 채널 요약 알림 (전화번호 · 이메일 절대 미포함)
function formatDiscordAlert(record) {
  const head = EVENT_LABELS[record.event] || EVENT_LABELS.unknown;
  const lines = [
    head,
    `· 구매자: ${record.buyerName || "-"}`,
    `· 상품: ${record.productName || "-"}${record.optionName ? ` / 옵션: ${record.optionName}` : ""}`,
    `· 금액: ${formatWon(record.amount)}`,
    `· 주문번호: \`${record.orderId || "-"}\``,
    `· 기존 수강생: ${studentMatchSummary(record.studentMatch)}`,
  ];
  if (record.status || record.rawEvent) {
    lines.push(`· 상태/이벤트: ${record.status || "-"} (${record.rawEvent || record.event})`);
  }
  if (record.paidAt) lines.push(`· 결제시각: ${record.paidAt}`);
  if (Array.isArray(record.consultCandidates) && record.consultCandidates.length) {
    lines.push(`· 상담 신청 후보: ${record.consultCandidates.slice(0, 3).map((id) => `#${id}`).join(", ")}${record.consultCandidates.length > 1 ? " (여럿 — 확인 필요)" : ""} · 입금 확인 뒤 일정 잡기`);
  }
  if (!record.isTest) {
    lines.push("· ※ 자동 DB 반영 없음 (읽기전용 알림 — 확인 후 수동 반영)");
  }
  return maskPII(lines.join("\n"));
}

// Orca 웹훅용 요약 JSON (전화번호 · 이메일 절대 미포함)
function buildOrcaPayload(record, summaryText) {
  return {
    source: "groble-webhook",
    event: record.event,
    rawEvent: record.rawEvent,
    isTest: record.isTest,
    orderId: record.orderId,
    buyerName: record.buyerName,
    productName: record.productName,
    optionName: record.optionName,
    amount: record.amount,
    status: record.status,
    paidAt: record.paidAt,
    receivedAt: record.receivedAt,
    studentMatch: {
      checked: !!(record.studentMatch && record.studentMatch.checked),
      matched: !!(record.studentMatch && record.studentMatch.matched),
      count: (record.studentMatch && record.studentMatch.count) || 0,
      ambiguous: !!(record.studentMatch && record.studentMatch.ambiguous),
      candidates: (record.studentMatch && Array.isArray(record.studentMatch.candidates))
        ? record.studentMatch.candidates
        : [],
    },
    summary: maskPII(summaryText),
  };
}

// ═══════════════ 웹훅 핸들러 팩토리 ═══════════════
// deps:
//   sbSelect(table, query) — 읽기전용 students 조회만 사용 (payments/students 쓰기 절대 없음)
//   isDbReady()            — 선택, Supabase 설정 여부
//   stateGet(key)          — 선택, ops_state 읽기(중복방지 DB 영속)
//   stateSet(key, value)   — 선택, ops_state 쓰기(중복방지 DB 영속)
//   createPayreq(row)      — payment_requests 단일 테이블 INSERT · payreqCard(row, opts) — 오너 승인 카드(보냈으면 true)
//   ownerDM(text)          — 오너 DM(보냈으면 true) · req.rawBody — 서명 확인용 원본 바이트(server.js express.json verify)
//   fetch                  — HTTP POST 발송 (기본 globalThis.fetch)
//   env()                  — 환경변수 공급자 (기본 () => process.env)
//   now()                  — 시각 공급자 (기본 () => Date.now())
//   log                    — 로거 (기본 console)
//   getUser, reqOwner      — /recent 오너 인증 가드
//   ownerKey()             — x-admin-key 비교용 OWNER_API_KEY 공급자
function createGrobleWebhook(deps = {}) {
  const envOf = typeof deps.env === "function" ? deps.env : () => process.env;
  const nowOf = typeof deps.now === "function" ? deps.now : () => Date.now();
  const log = deps.log || console;
  const fetchFn = typeof deps.fetch === "function"
    ? deps.fetch
    : (...args) => globalThis.fetch(...args);
  const sbSelect = typeof deps.sbSelect === "function" ? deps.sbSelect : null;
  const isDbReady = typeof deps.isDbReady === "function"
    ? deps.isDbReady
    : () => !!sbSelect;
  const stateGet = typeof deps.stateGet === "function" ? deps.stateGet : null;
  const stateSet = typeof deps.stateSet === "function" ? deps.stateSet : null;
  // pending payment_requests 단일 테이블 전용 생성기 (payments/students/lesson_enrollments/courses 쓰기 절대 금지)
  const createPayreq = typeof deps.createPayreq === "function" ? deps.createPayreq : null;
  const payreqCard = typeof deps.payreqCard === "function" ? deps.payreqCard : null;
  // 오너 DM — 보냈으면 true. 없으면(시험 · 봇 꺼짐) 채널 알림만 간다
  const ownerDM = typeof deps.ownerDM === "function" ? deps.ownerDM : null;
  const getUser = typeof deps.getUser === "function" ? deps.getUser : null;
  const reqOwner = typeof deps.reqOwner === "function" ? deps.reqOwner : null;
  const ownerKeyOf = typeof deps.ownerKey === "function"
    ? deps.ownerKey
    : () => str(envOf().OWNER_API_KEY || "");

  const seenMemory = new Map();   // key -> epochMs
  const recent = [];              // 최근 20건 링버퍼 (최신순)
  const inFlight = new Map();     // key -> Promise<성공 여부> — 같은 알림이 동시에 와도 한 번만 처리한다
  const channelDone = new Map();  // key -> 이미 보낸 채널 알림 결과 — 다시 온 알림이 채널 글을 되풀이하지 않는다
  const dmLog = new Map();        // 종류 -> [보낸 시각…]
  let dbHydrated = false;
  let persistChain = Promise.resolve();

  const fail = (res, status, code, extra) =>
    res.status(status).json({ ok: false, error: { code, ...(extra || {}) } });

  function pruneSeenMemory(nowMs) {
    for (const [k, ts] of seenMemory.entries()) {
      if (nowMs - ts > SEEN_TTL_MS) seenMemory.delete(k);
    }
    while (seenMemory.size > MAX_SEEN_MEMORY) {
      const oldest = seenMemory.keys().next().value;
      if (oldest === undefined) break;
      seenMemory.delete(oldest);
    }
  }

  async function hydrateSeenFromDb(nowMs) {
    if (dbHydrated || !stateGet || !isDbReady()) return;
    dbHydrated = true;
    try {
      const val = await stateGet(STATE_KEY);
      const map = val && isPlainObject(val.seen) ? val.seen : null;
      if (!map) return;
      for (const [k, v] of Object.entries(map)) {
        const ts = typeof v === "number" ? v : Date.parse(str(v));
        if (Number.isFinite(ts) && nowMs - ts <= SEEN_TTL_MS && !seenMemory.has(k)) {
          seenMemory.set(k, ts);
        }
      }
      pruneSeenMemory(nowMs);
    } catch (e) {
      dbHydrated = false;
      log.warn?.("[groble-webhook] seen_state_read_failed", e?.status || e?.message || "error");
    }
  }

  function schedulePersistSeen(nowMs) {
    if (!stateSet || !isDbReady()) return;
    // 저장된 목록을 아직 못 읽었으면 쓰지 않는다 — 메모리에 있는 것만 써서 지난 기록을 지우게 된다
    if (stateGet && !dbHydrated) return;
    persistChain = persistChain.then(async () => {
      try {
        pruneSeenMemory(nowMs);
        const entries = [...seenMemory.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, MAX_SEEN_DB);
        const seenObj = {};
        for (const [k, ts] of entries) seenObj[k] = ts;
        await stateSet(STATE_KEY, { seen: seenObj, updatedAt: new Date(nowMs).toISOString() });
      } catch (e) {
        log.warn?.("[groble-webhook] seen_state_write_failed", e?.status || e?.message || "error");
      }
    });
  }

  // 읽기전용 students 매칭 조회 (절대 INSERT/UPDATE 없음)
  async function lookupStudentReadOnly(norm) {
    if (norm.isTest) {
      return { checked: false, matched: false, count: 0, ambiguous: false, candidates: [], reason: "test_event" };
    }
    const cleanName = lookupNameOf(norm.buyerName);
    if (!cleanName) {
      return { checked: false, matched: false, count: 0, ambiguous: false, candidates: [], reason: "no_buyer_name" };
    }
    if (!sbSelect || !isDbReady()) {
      return { checked: false, matched: false, count: 0, ambiguous: false, candidates: [], reason: "db_unavailable" };
    }
    try {
      const rows = await sbSelect(
        "students",
        `select=id,name,status,merged_into&merged_into=is.null&name=eq.${encodeURIComponent(cleanName)}&limit=10`,
      );
      const live = (Array.isArray(rows) ? rows : []).filter((r) => r && r.merged_into == null);
      const candidates = live.slice(0, 5).map((r) => ({
        id: r.id,
        name: cleanText(r.name, 60),
        status: cleanText(r.status, 30),
      }));
      return {
        checked: true,
        matched: live.length > 0,
        count: live.length,
        ambiguous: live.length > 1,
        candidates,
      };
    } catch (e) {
      log.warn?.("[groble-webhook] student_lookup_failed", e?.status || e?.message || "error");
      return { checked: false, matched: false, count: 0, ambiguous: false, candidates: [], reason: "lookup_error" };
    }
  }

  // 이무리 개인레슨 세 상품의 결제 완료만 pending payment_requests 1건 생성 + 오너 승인 카드 발송.
  // 절대 payments / students / lesson_enrollments / courses 를 쓰지 않는다. 저장에 실패하면 던진다 → 503 → 그로블이 다시 보낸다.
  // 그로블 「상담」 결제 → 열린 상담 신청 짝 후보(읽기만 · Item 687 · 상담 63 · 73 형태 누수 방지). 실패하면 빈 목록.
  async function lookupConsultCandidates(record, nowMs) {
    if (!sbSelect || !isDbReady() || record.isTest) return [];
    if (!PAYREQ_ELIGIBLE_EVENTS.includes(record.event)) return [];
    if (inferPayreqProduct(record.productName, record.optionName).kind !== "상담") return [];
    const name = lookupNameOf(record.buyerName);
    if (!name) return [];
    try {
      const since = new Date(nowMs - paidGuard.CANDIDATE_DAYS * 86400_000).toISOString();
      const rows = await sbSelect("consults", `select=id,status,paid_status,student_name,created_at&paid_status=eq.unpaid&created_at=gte.${encodeURIComponent(since)}&order=id.desc&limit=200`);
      return paidGuard.consultCandidates(rows, { name, nowMs });
    } catch (e) {
      log.warn?.("[groble-webhook] consult_lookup_failed", e?.status || e?.message || "error");
      return [];
    }
  }

  // 같은 주문번호의 신청 행(접두어 유무 모두 · 대기/승인) — 읽기만. 실패하면 던진다.
  async function findPayreq(orderId, depositRef) {
    if (!sbSelect || !isDbReady()) return null;
    const refFilter = orderId
      ? `deposit_ref=in.(${encodeURIComponent(orderId)},${encodeURIComponent(`groble:${orderId}`)})`      // 뒤 것은 예전 웹훅이 적던 모양
      : `deposit_ref=eq.${encodeURIComponent(depositRef)}`;
    const rows = await sbSelect(
      "payment_requests",
      `select=*&pay_channel=eq.groble&status=in.(pending,approved)&${refFilter}&limit=1`,
    );
    return (Array.isArray(rows) && rows[0]) || null;
  }

  async function sendCard(row, note) {
    if (!payreqCard || !row) return false;
    try { return (await withTimeout(payreqCard(row, { from: "groble", ...(note ? { note } : {}) }))) === true; }
    catch (e) {
      log.warn?.("[groble-webhook] payreq_card_failed", e?.status || e?.message || "error");
      return false;
    }
  }

  async function createLessonPayreq(record, lesson, dedupeKey, nowMs) {
    if (!createPayreq || !isDbReady()) throw new Error("db_unavailable");
    const depositRef = depositRefOf(record.orderId, dedupeKey);

    // 1) 이미 있는 신청 — 새로 만들지 않는다. 우리가 만든 대기 행인데 여기까지 왔다면 지난번에 카드를 못 보낸 것이라 카드만 다시 보낸다.
    const existing = await findPayreq(record.orderId, depositRef);
    if (existing) {
      const mine = existing.status === "pending" && String(existing.requested_by || "") === "groble:webhook";
      log.log?.(`[groble-webhook] payreq_exists id=${existing.id} order=${record.orderId || "-"}`);
      return { created: false, id: existing.id ?? null, cardSent: mine ? await sendCard(existing, "다시 보냄") : false, needCard: mine };
    }

    // 2) 담당은 산 사람의 예전 담당과 관계없이 이무리(원장)다 — 이 세 상품은 이무리 개인레슨이다. 지난 기록 · 예전 담당은 건드리지 않는다.
    const lead = (await sbSelect("staff", "select=id,name&role=eq.owner&active=eq.true&order=id.asc&limit=1"))[0] || null;
    if (!lead) throw new Error("owner_staff_missing");

    // 3) pending payment_requests 1행 INSERT (유니크 인덱스 충돌 409/23505 는 먼저 들어간 같은 주문이다)
    const payload = buildPayreqRow(record, { depositRef, trainerId: lead.id, trainerName: lead.name, lesson, nowMs });
    let inserted;
    try {
      inserted = await createPayreq(payload);
    } catch (e) {
      if (e && (e.status === 409 || /23505/.test(str(e.body || e.message)))) {
        log.log?.(`[groble-webhook] payreq_dup_conflict order=${record.orderId || "-"}`);
        return { created: false, id: null, cardSent: false, needCard: false };
      }
      throw e;
    }
    const row = Array.isArray(inserted) ? inserted[0] : inserted;
    if (!row) throw new Error("payreq_not_saved");
    // 4) 오너 DM 원클릭 승인 카드
    const cardSent = await sendCard(row);
    log.log?.(`[groble-webhook] payreq_created id=${row.id ?? "-"} order=${record.orderId || "-"} amount=${record.amount} card=${cardSent}`);
    return { created: true, id: row.id ?? null, cardSent, needCard: true };
  }

  // 취소 · 환불 알림에 붙일 「이 주문으로 만든 신청」 — 못 읽으면 "unknown"(모른다고 적는다)
  async function linkedPayreqOf(record) {
    if (!record.orderId) return null;
    try {
      const row = await findPayreq(record.orderId, depositRefOf(record.orderId));
      return row ? { id: row.id, status: row.status } : null;
    } catch (e) {
      log.warn?.("[groble-webhook] payreq_lookup_failed", e?.status || e?.message || "error");
      return "unknown";
    }
  }

  function withTimeout(p, ms = NOTIFY_TIMEOUT_MS) {
    let t;
    return Promise.race([
      Promise.resolve(p),
      new Promise((_, no) => { t = setTimeout(() => no(new Error("timeout")), ms); }),
    ]).finally(() => clearTimeout(t));
  }

  // 오너 DM. budget = 10분에 보낼 수 있는 최대 건수(보낸 곳을 확인하지 못한 요청에만 건다)
  async function sendDM(text, { kind = null, budget = 0 } = {}) {
    if (!ownerDM) return "skipped";
    if (budget) {
      const now = nowOf();
      const sent = (dmLog.get(kind) || []).filter((t) => now - t < DM_WINDOW_MS);
      if (sent.length >= budget) { dmLog.set(kind, sent); return "limited"; }
      dmLog.set(kind, [...sent, now]);
    }
    try { return (await withTimeout(ownerDM(text))) === true ? "sent" : "failed"; }
    catch (e) {
      log.warn?.("[groble-webhook] owner_dm_failed", e?.message || "error");
      return "failed";
    }
  }

  // 읽지 못한 알림 — 칸 이름만 남기고 바로 오너에게 알린다. DM 도 기록도 못 했으면 false(→ 503).
  async function noteUnread(rawBody, { verified, nowMs }) {
    let saved = false;
    if (stateGet && stateSet && isDbReady()) {
      try {
        const prev = await stateGet(UNREAD_KEY);
        const items = Array.isArray(prev?.items) ? prev.items : [];
        await stateSet(UNREAD_KEY, { items: [{ at: new Date(nowMs).toISOString(), verified, keys: keyPaths(rawBody) }, ...items].slice(0, UNREAD_MAX) });
        saved = true;
      } catch (e) { log.warn?.("[groble-webhook] unread_save_failed", e?.status || e?.message || "error"); }
    }
    const dm = await sendDM(
      "**그로블 알림이 왔는데 내용을 읽지 못했어**\n· 그로블 판매 내역에서 새 결제나 취소가 있는지 확인해줘\n· 이무리 개인레슨 결제면 관리 화면 도구 탭의 「카드 결제 넣기」로 올려줘"
      + (verified ? "" : "\n· 보낸 곳도 확인하지 못했어"),
      verified ? {} : { kind: "unread", budget: 1 },
    );
    log.warn?.(`[groble-webhook] unread verified=${verified} saved=${saved} dm=${dm}`);
    return { saved, dm };
  }

  async function postJsonSafe(url, payload, label) {
    if (!url) return "skipped";
    try {
      const opts = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      };
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        opts.signal = AbortSignal.timeout(NOTIFY_TIMEOUT_MS);
      }
      const r = await fetchFn(url, opts);
      if (r && r.ok === false) {
        log.warn?.(`[groble-webhook] notify_${label}_http_error status=${r.status || "?"}`);
        return "failed";
      }
      return "sent";
    } catch (e) {
      log.warn?.(`[groble-webhook] notify_${label}_failed`, e?.name || e?.message || "error");
      return "failed";
    }
  }

  function pushRecent(entry) {
    recent.unshift(entry);
    if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
  }

  // 기존 admin/jarvis 오너 인증 가드 (jarvis-lessons.cjs · calendar-course-sync.cjs 와 동일)
  function requireOwner(req, res, next) {
    const raw = typeof req.headers?.["x-admin-key"] === "string" ? req.headers["x-admin-key"].trim() : "";
    if (raw) {
      const expected = str(ownerKeyOf()).trim();
      if (!expected || !timingSafeTokenMatch(raw, expected)) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "key", discordId: null };
    } else {
      if (!getUser || !getUser(req)) return fail(res, 401, "login_required");
      const who = reqOwner ? reqOwner(req) : null;
      if (!who) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "jwt", discordId: String(who.id) };
    }
    next();
  }

  // 보낸 곳 확인 → { ok, verified }. 비밀값이 있으면 서명만 본다.
  function authenticate(req, env, nowMs) {
    const secret = str(env.GROBLE_WEBHOOK_SECRET).trim();
    if (secret) {
      const ok = verifySignature({ secret, headers: req.headers || {}, rawBody: req.rawBody, nowMs });
      return { ok, verified: ok };
    }
    const token = str(env.GROBLE_WEBHOOK_TOKEN).trim();
    if (token) {
      return { ok: timingSafeTokenMatch(extractToken(req), token), verified: false };
    }
    log.warn?.("[groble-webhook] GROBLE_WEBHOOK_SECRET · GROBLE_WEBHOOK_TOKEN 미설정 — 확인되지 않은 알림으로 받는다(P 승인 카드 없음)");
    return { ok: true, verified: false };
  }

  // 알림 1건 처리. 저장이나 알림을 못 끝냈으면 { done:false } — 호출부가 503 을 돌려주고 「처리함」으로 적지 않는다.
  async function processNotice(norm, { verified, dedupeKey, nowMs, env }) {
    const record = {
      receivedAt: norm.receivedAt,
      event: norm.eventCategory,
      rawEvent: norm.rawEvent,
      isTest: norm.isTest,
      verified,
      orderId: norm.orderId,
      buyerName: norm.buyerName,
      productName: norm.productName,
      optionName: norm.optionName,
      amount: norm.amount,
      partialRefund: !!norm.partialRefund,
      status: norm.status,
      paidAt: norm.paidAt,
      studentMatch: await lookupStudentReadOnly(norm),
      payreqCreated: false,
      payreqId: null,
      payreqCardSent: false,
      notifications: { discord: "skipped", orca: "skipped", owner: "skipped" },
    };
    record.consultCandidates = await lookupConsultCandidates(record, nowMs);

    const paid = !norm.isTest && PAYREQ_ELIGIBLE_EVENTS.includes(norm.eventCategory);
    const lesson = paid ? lessonOf(norm) : null;
    // 알림은 순서대로 온다는 보장이 없다 — 취소가 먼저 온 주문에 P 승인 카드를 만들지 않는다
    record.cancelledFirst = !!(lesson?.games && norm.orderId
      && [...seenMemory.keys()].some((k) => k.startsWith(`ord:${norm.orderId}:payment_cancelled`)));
    if (lesson?.reason) record.lessonReason = lesson.reason;

    let done = true;
    let dm = "skipped";
    if (lesson?.games && verified && !record.cancelledFirst) {
      const payreq = await createLessonPayreq(record, lesson, dedupeKey, nowMs);   // 저장 실패는 던진다 → 503
      record.payreqCreated = payreq.created;
      record.payreqId = payreq.id;
      record.payreqCardSent = payreq.cardSent;
      if (payreq.needCard && payreqCard && !payreq.cardSent) done = false;          // 신청은 남았다 — 다시 오면 카드만 보낸다
    } else if (!norm.isTest) {
      if (!paid) record.linkedPayreq = await linkedPayreqOf(record);
      dm = await sendDM(ownerNoticeText(record), verified ? {} : { kind: "unverified", budget: 10 });
    }

    const prev = dedupeKey ? channelDone.get(dedupeKey) : null;
    let discord = prev?.discord, orca = prev?.orca;
    const summaryText = formatDiscordAlert(record);
    if (discord !== "sent") discord = await postJsonSafe(str(env.GROBLE_ALERT_WEBHOOK_URL || env.DISCORD_APPLY_WEBHOOK).trim(), { content: summaryText, allowed_mentions: { parse: [] } }, "discord");
    if (orca !== "sent") orca = await postJsonSafe(str(env.GROBLE_ORCA_WEBHOOK_URL).trim(), buildOrcaPayload(record, summaryText), "orca");
    record.notifications = { discord, orca, owner: record.payreqCardSent ? "sent" : dm };

    // 카드가 없는 알림 — 오너 DM 이나 채널 글 중 하나는 닿아야 한다. 보내려다 전부 실패했으면 다시 받는다
    if (!norm.isTest && !record.payreqCardSent && done) {
      const tried = [dm, discord].filter((x) => x === "sent" || x === "failed");
      if (tried.length && !tried.includes("sent")) done = false;
    }
    if (dedupeKey) {
      if (done) channelDone.delete(dedupeKey);
      else channelDone.set(dedupeKey, { discord, orca });
      if (channelDone.size > 200) channelDone.delete(channelDone.keys().next().value);
    }
    return { done, record };
  }

  async function handleWebhook(req, res) {
    let settle = null;
    try {
      const env = envOf() || {};
      const nowMs = nowOf();
      const auth = authenticate(req, env, nowMs);
      if (!auth.ok) {
        log.warn?.("[groble-webhook] unauthorized");
        await sendDM("**그로블 결제 알림 주소로 온 요청이 확인에 걸려서 받지 않았어**\n· 그로블에 적은 비밀값과 서버 값이 다르면 진짜 결제 알림도 이렇게 막혀\n· 그로블 판매 내역과 웹훅 화면의 전송 기록을 확인해줘", { kind: "unauthorized", budget: 1 });
        return fail(res, 401, "unauthorized");
      }
      const { verified } = auth;

      let rawBody = req.body;
      if (typeof rawBody === "string") {
        try { rawBody = JSON.parse(rawBody); }
        catch (_) { return fail(res, 400, "invalid_body"); }
      }
      if (!isPlainObject(rawBody)) return fail(res, 400, "invalid_body");
      if (Object.keys(rawBody).length === 0) return fail(res, 400, "empty_payload");

      const norm = normalizePayload(rawBody, nowMs);
      if (!isReadable(norm)) {
        const { saved, dm } = await noteUnread(rawBody, { verified, nowMs });
        if (!saved && dm === "failed") return fail(res, 503, "not_saved");
        return res.json({ ok: true, unread: true, event: norm.eventCategory, receivedAt: norm.receivedAt });
      }

      // 확인되지 않은 알림은 열쇠를 따로 쓴다 — 가짜 알림이 먼저 와서 진짜 알림을 「중복」으로 지우지 못하게
      const baseKey = buildIdempotencyKey(norm);
      const dedupeKey = baseKey && !verified ? `u:${baseKey}` : baseKey;
      const duplicate = () => {
        log.log?.(`[groble-webhook] duplicate event=${norm.eventCategory} order=${norm.orderId || "-"}`);
        return res.json({
          ok: true,
          duplicate: true,
          test: norm.isTest,
          event: norm.eventCategory,
          orderId: norm.orderId,
          receivedAt: norm.receivedAt,
        });
      };
      if (dedupeKey) {
        await hydrateSeenFromDb(nowMs);
        pruneSeenMemory(nowMs);
        if (seenMemory.has(dedupeKey)) return duplicate();
        if (inFlight.has(dedupeKey)) return (await inFlight.get(dedupeKey)) ? duplicate() : fail(res, 503, "not_saved");
        inFlight.set(dedupeKey, new Promise((ok) => { settle = (v) => { inFlight.delete(dedupeKey); settle = null; ok(v); }; }));
      }

      const { done, record } = await processNotice(norm, { verified, dedupeKey, nowMs, env });
      pushRecent(record);
      // 로그에는 개인정보(전화번호·이메일·구매자명 원문) 제외
      log.log?.(
        `[groble-webhook] ${done ? "accepted" : "not_finished"} event=${record.event} test=${record.isTest} verified=${verified} order=${record.orderId || "-"}`
        + ` amount=${record.amount ?? "-"} matched=${record.studentMatch.matched} payreq=${record.payreqCreated}`
        + ` discord=${record.notifications.discord} orca=${record.notifications.orca} owner=${record.notifications.owner}`,
      );
      if (!done) { settle?.(false); return fail(res, 503, "not_saved"); }

      if (dedupeKey) {
        seenMemory.set(dedupeKey, nowMs);
        schedulePersistSeen(nowMs);
        await persistChain;
        settle?.(true);
      }
      return res.json({
        ok: true,
        duplicate: false,
        test: record.isTest,
        verified,
        event: record.event,
        orderId: record.orderId,
        amount: record.amount,
        studentMatched: record.studentMatch.matched,
        consultCandidates: record.consultCandidates || [],
        payreqCreated: record.payreqCreated,
        ...(record.payreqId != null ? { payreqId: record.payreqId } : {}),
        notifications: record.notifications,
        receivedAt: record.receivedAt,
      });
    } catch (e) {
      settle?.(false);
      log.error?.("[groble-webhook] failed", e?.status || e?.message || "error");
      return fail(res, 503, "not_saved");
    }
  }

  function handleRecent(req, res) {
    const env = envOf() || {};
    const limitRaw = req.query && req.query.limit;
    let take = RECENT_MAX;
    if (limitRaw !== undefined && limitRaw !== "") {
      const n = Number(limitRaw);
      if (!Number.isInteger(n) || n < 1 || n > RECENT_MAX) return fail(res, 400, "invalid_query");
      take = n;
    }
    const items = recent.slice(0, take);
    return res.json({
      ok: true,
      count: items.length,
      max: RECENT_MAX,
      tokenConfigured: !!str(env.GROBLE_WEBHOOK_TOKEN).trim(),
      secretConfigured: !!str(env.GROBLE_WEBHOOK_SECRET).trim(),
      items,
    });
  }

  function mount(app, { limit } = {}) {
    const mkLimit = typeof limit === "function" ? limit : () => (_q, _s, next) => next();
    const postLimiter = mkLimit("grobleWebhook", 60, 60_000, (res) => fail(res, 429, "rate_limited"));
    const readLimiter = mkLimit("grobleWebhookRead", 60, 60_000, (res) => fail(res, 429, "rate_limited"));
    app.post(ENDPOINT, postLimiter, handleWebhook);
    app.get(RECENT_ENDPOINT, readLimiter, requireOwner, handleRecent);
  }

  return {
    handleWebhook,
    handleRecent,
    requireOwner,
    mount,
    getRecent: () => recent.slice(),
    _flushPersist: () => persistChain,
  };
}

function mountGrobleWebhook(app, deps = {}) {
  const instance = createGrobleWebhook(deps);
  instance.mount(app, { limit: deps.limit });
  return instance;
}

module.exports = {
  ENDPOINT,
  RECENT_ENDPOINT,
  STATE_KEY,
  UNREAD_KEY,
  GROBLE_LESSONS,
  RECENT_MAX,
  EVENT_LABELS,
  PAYREQ_ELIGIBLE_EVENTS,
  maskPII,
  cleanText,
  timingSafeTokenMatch,
  extractToken,
  parseAmount,
  parseTimestamp,
  classifyEvent,
  normalizePayload,
  lessonOf,
  isReadable,
  keyPaths,
  verifySignature,
  ownerNoticeText,
  lookupNameOf,
  buildIdempotencyKey,
  depositRefOf,
  kstDateOf,
  inferPayreqProduct,
  buildPayreqRow,
  formatDiscordAlert,
  buildOrcaPayload,
  createGrobleWebhook,
  mountGrobleWebhook,
};
