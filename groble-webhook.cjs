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
//     - 보안 토큰(선택): env GROBLE_WEBHOOK_TOKEN 설정 시 ?token= / x-groble-token / Authorization: Bearer 검증(불일치 401).
//       미설정 시 초기 연동/테스트 발송 허용하되 경고 로그 출력.
//     - 즉시 알림:
//       1) GROBLE_ALERT_WEBHOOK_URL (미설정 시 기존 DISCORD_APPLY_WEBHOOK 재사용) → Discord 요약 알림
//       2) GROBLE_ORCA_WEBHOOK_URL → Orca 요약 JSON POST
// ═══════════════════════════════════════════════════════════════════════════════

const crypto = require("node:crypto");

const ENDPOINT = "/api/webhooks/groble";
const RECENT_ENDPOINT = "/api/webhooks/groble/recent";
const STATE_KEY = "groble_webhook:seen";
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

// 유연한 그로블 웹훅 페이로드 정규화 (전화번호/이메일 등 개인 연락처 원문 제거 · 마스킹)
function normalizePayload(rawBody, nowMs = Date.now()) {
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
  if (norm.orderId) return `ord:${norm.orderId}:${ev}`;
  const fp = crypto.createHash("sha256")
    .update(`groble:v1\n${ev}\n${norm.buyerName || ""}\n${norm.productName || ""}\n${norm.optionName || ""}\n${norm.amount ?? ""}\n${norm.paidAt || ""}`)
    .digest("hex")
    .slice(0, 32);
  return `hash:${fp}`;
}

function formatWon(amount) {
  return amount == null ? "-" : `${Number(amount).toLocaleString("ko-KR")}원`;
}

function depositRefOf(orderId, dedupeKey) {
  if (orderId) return `groble:${orderId}`;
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

// pending payment_requests INSERT 페이로드 구성 (전화번호·이메일·계좌 원문 절대 미포함)
function buildPayreqRow(record, { depositRef, trainerId = null, trainerName = "미지정", nowMs = Date.now() } = {}) {
  const sm = record.studentMatch || {};
  const unique = sm.checked && sm.matched && sm.count === 1 && !sm.ambiguous && Array.isArray(sm.candidates) && sm.candidates[0]
    ? sm.candidates[0]
    : null;
  const { kind, games } = inferPayreqProduct(record.productName, record.optionName);
  const studentName = cleanText(lookupNameOf(record.buyerName) || record.buyerName, 80) || "그로블 구매자";
  const memoParts = [depositRef, record.productName, record.optionName].filter(Boolean);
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
    quantity: 1,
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
  const getUser = typeof deps.getUser === "function" ? deps.getUser : null;
  const reqOwner = typeof deps.reqOwner === "function" ? deps.reqOwner : null;
  const ownerKeyOf = typeof deps.ownerKey === "function"
    ? deps.ownerKey
    : () => str(envOf().OWNER_API_KEY || "");

  const seenMemory = new Map();   // key -> epochMs
  const recent = [];              // 최근 20건 링버퍼 (최신순)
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

  // 비-테스트 결제 완료(payment_completed / subscription_paid) 시 pending payment_requests 1건 생성 + 오너 승인 카드 발송.
  // 절대 payments / students / lesson_enrollments / courses 를 쓰지 않으며, 실패해도 웹훅 HTTP 200 을 깨지 않는다.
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

  async function maybeCreatePayreq(record, dedupeKey, nowMs) {
    const empty = { created: false, id: null, cardSent: false, duplicate: false };
    if (!createPayreq || !isDbReady()) return empty;
    if (record.isTest || !PAYREQ_ELIGIBLE_EVENTS.includes(record.event)) return empty;
    if (!(Number(record.amount) > 0)) return empty;
    const depositRef = depositRefOf(record.orderId, dedupeKey);
    if (!depositRef) return empty;

    try {
      // 1) DB 멱등성 검사 — 같은 그로블 주문번호(접두어 유무 모두)가 pending/approved 상태면 중복 생성 금지
      if (sbSelect) {
        const refFilter = record.orderId
          ? `deposit_ref=in.(${encodeURIComponent(depositRef)},${encodeURIComponent(record.orderId)})`
          : `deposit_ref=eq.${encodeURIComponent(depositRef)}`;
        const existing = await sbSelect(
          "payment_requests",
          `select=id,status,deposit_ref&pay_channel=eq.groble&status=in.(pending,approved)&${refFilter}&limit=1`,
        ).catch(() => []);
        if (Array.isArray(existing) && existing.length > 0) {
          log.log?.(`[groble-webhook] payreq_exists id=${existing[0].id} order=${record.orderId || "-"}`);
          return { created: false, id: existing[0].id ?? null, cardSent: false, duplicate: true };
        }
      }

      // 2) 유일 수강생 매칭 시 담당 트레이너 조회(읽기전용 · 실패 시 "미지정" 안전 폴백)
      let trainerId = null;
      let trainerName = "미지정";
      const sm = record.studentMatch || {};
      const uniqueId = sm.checked && sm.matched && sm.count === 1 && !sm.ambiguous && sm.candidates?.[0]?.id
        ? Number(sm.candidates[0].id)
        : null;
      if (uniqueId && sbSelect) {
        try {
          const stuRows = await sbSelect("students", `select=id,trainer_id&id=eq.${uniqueId}&limit=1`);
          const tid = stuRows && stuRows[0] ? Number(stuRows[0].trainer_id) : 0;
          if (Number.isInteger(tid) && tid > 0) {
            const stRows = await sbSelect("staff", `select=id,name,active&id=eq.${tid}&limit=1`);
            if (stRows && stRows[0] && stRows[0].active !== false) {
              trainerId = tid;
              trainerName = cleanText(stRows[0].name, 40) || "미지정";
            }
          }
        } catch (_) { /* best-effort */ }
      }

      // 3) pending payment_requests 1행 INSERT (유니크 인덱스 충돌 409/23505 는 중복으로 안전 처리)
      const payload = buildPayreqRow(record, { depositRef, trainerId, trainerName, nowMs });
      let inserted;
      try {
        inserted = await createPayreq(payload);
      } catch (e) {
        if (e && (e.status === 409 || /23505/.test(str(e.body || e.message)))) {
          log.log?.(`[groble-webhook] payreq_dup_conflict order=${record.orderId || "-"}`);
          return { created: false, id: null, cardSent: false, duplicate: true };
        }
        throw e;
      }
      const createdRow = Array.isArray(inserted) ? inserted[0] : inserted;
      const payreqId = createdRow && createdRow.id != null ? createdRow.id : null;

      // 4) 오너 DM 원클릭 승인 카드 발송 (실패해도 pending 행·HTTP 200 은 유지)
      let cardSent = false;
      if (payreqCard && createdRow) {
        try {
          cardSent = (await payreqCard(createdRow, { from: "groble" })) === true;
        } catch (e) {
          log.warn?.("[groble-webhook] payreq_card_failed", e?.status || e?.message || "error");
        }
      }
      log.log?.(
        `[groble-webhook] payreq_created id=${payreqId ?? "-"} order=${record.orderId || "-"} amount=${record.amount} card=${cardSent}`,
      );
      return { created: true, id: payreqId, cardSent, duplicate: false };
    } catch (e) {
      log.warn?.("[groble-webhook] payreq_create_failed", e?.status || e?.message || "error");
      return empty;
    }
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

  async function handleWebhook(req, res) {
    try {
      const env = envOf() || {};
      const expectedToken = str(env.GROBLE_WEBHOOK_TOKEN).trim();
      if (expectedToken) {
        const provided = extractToken(req);
        if (!timingSafeTokenMatch(provided, expectedToken)) {
          log.warn?.("[groble-webhook] unauthorized");
          return fail(res, 401, "unauthorized");
        }
      } else {
        log.warn?.("[groble-webhook] GROBLE_WEBHOOK_TOKEN 미설정 — 토큰 검증 없이 수신(초기 연동/테스트 허용)");
      }

      let rawBody = req.body;
      if (typeof rawBody === "string") {
        try { rawBody = JSON.parse(rawBody); }
        catch (_) { return fail(res, 400, "invalid_body"); }
      }
      if (!isPlainObject(rawBody)) return fail(res, 400, "invalid_body");
      if (Object.keys(rawBody).length === 0) return fail(res, 400, "empty_payload");

      const nowMs = nowOf();
      const norm = normalizePayload(rawBody, nowMs);
      const dedupeKey = buildIdempotencyKey(norm);

      // 메모리 + DB 중복 방지
      if (dedupeKey) {
        pruneSeenMemory(nowMs);
        if (seenMemory.has(dedupeKey)) {
          log.log?.(`[groble-webhook] duplicate event=${norm.eventCategory} order=${norm.orderId || "-"}`);
          return res.json({
            ok: true,
            duplicate: true,
            test: norm.isTest,
            event: norm.eventCategory,
            orderId: norm.orderId,
            receivedAt: norm.receivedAt,
          });
        }
        await hydrateSeenFromDb(nowMs);
        if (seenMemory.has(dedupeKey)) {
          log.log?.(`[groble-webhook] duplicate(db) event=${norm.eventCategory} order=${norm.orderId || "-"}`);
          return res.json({
            ok: true,
            duplicate: true,
            test: norm.isTest,
            event: norm.eventCategory,
            orderId: norm.orderId,
            receivedAt: norm.receivedAt,
          });
        }
        // 알림 발송 전 메모리에 선기록하여 동시 중복 요청 차단
        seenMemory.set(dedupeKey, nowMs);
        schedulePersistSeen(nowMs);
      }

      const studentMatch = await lookupStudentReadOnly(norm);

      const record = {
        receivedAt: norm.receivedAt,
        event: norm.eventCategory,
        rawEvent: norm.rawEvent,
        isTest: norm.isTest,
        orderId: norm.orderId,
        buyerName: norm.buyerName,
        productName: norm.productName,
        optionName: norm.optionName,
        amount: norm.amount,
        status: norm.status,
        paidAt: norm.paidAt,
        studentMatch,
        payreqCreated: false,
        payreqId: null,
        payreqCardSent: false,
        notifications: { discord: "skipped", orca: "skipped" },
      };

      record.consultCandidates = await lookupConsultCandidates(record, nowMs);
      const payreq = await maybeCreatePayreq(record, dedupeKey, nowMs);
      record.payreqCreated = payreq.created;
      record.payreqId = payreq.id;
      record.payreqCardSent = payreq.cardSent;

      const summaryText = formatDiscordAlert(record);
      const discordUrl = str(env.GROBLE_ALERT_WEBHOOK_URL || env.DISCORD_APPLY_WEBHOOK).trim();
      const orcaUrl = str(env.GROBLE_ORCA_WEBHOOK_URL).trim();

      const [discordRes, orcaRes] = await Promise.all([
        postJsonSafe(discordUrl, { content: summaryText, allowed_mentions: { parse: [] } }, "discord"),
        postJsonSafe(orcaUrl, buildOrcaPayload(record, summaryText), "orca"),
      ]);
      record.notifications = { discord: discordRes, orca: orcaRes };

      pushRecent(record);

      // 로그에는 개인정보(전화번호·이메일·구매자명 원문) 제외
      log.log?.(
        `[groble-webhook] accepted event=${record.event} test=${record.isTest} order=${record.orderId || "-"}`
        + ` amount=${record.amount ?? "-"} matched=${studentMatch.matched} payreq=${payreq.created} discord=${discordRes} orca=${orcaRes}`,
      );

      return res.json({
        ok: true,
        duplicate: false,
        test: record.isTest,
        event: record.event,
        orderId: record.orderId,
        amount: record.amount,
        studentMatched: studentMatch.matched,
        consultCandidates: record.consultCandidates || [],
        payreqCreated: payreq.created,
        ...(payreq.id != null ? { payreqId: payreq.id } : {}),
        notifications: record.notifications,
        receivedAt: record.receivedAt,
      });
    } catch (e) {
      log.error?.("[groble-webhook] failed", e?.status || e?.message || "error");
      return fail(res, 500, "server_error");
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
