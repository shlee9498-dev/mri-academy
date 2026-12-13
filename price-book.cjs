// ============================================================
// MRI ACADEMY · 가격 정본 읽기 (2026-09-30 · 오너 지시 「챗봇 · 사이트 · 앱이 같은 값」)
//
// 정본은 config/payments.js 의 PRICES 하나다(결제 트랙 소관 — 여기서는 **읽기만** 한다).
// 수강생 앱 입금 화면(/pay-info · payreq-intake.loadProducts)과 상담 챗봇(/api/chat)이 같은 파일을 본다.
// 챗봇 안내문의 금액을 손으로 적지 않는다 — 가격이 바뀌면 config/payments.js 한 곳만 고친다.
// ============================================================
"use strict";

const DEFAULT_WEEKEND_PRICES = Object.freeze({ weekend: 199000, weekendDirect: 149000, weekendTrial: 39000, combo: 429000 });
const DEFAULT_WEEKEND_DESC = "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요";
let loadedWeekendPrices = DEFAULT_WEEKEND_PRICES;
let loadedWeekendDesc = DEFAULT_WEEKEND_DESC;

let cache = null;
// config/payments.js 는 ES 모듈이라 동적 import 로 읽는다(한 번만).
function loadPrices() {
  if (!cache) cache = import("./config/payments.js").then((m) => {
    if (m.WEEKEND_BUNDLE_PRICES) loadedWeekendPrices = m.WEEKEND_BUNDLE_PRICES;
    if (m.WEEKEND_FREE_DESC) loadedWeekendDesc = m.WEEKEND_FREE_DESC;
    return {
      PRICES: m.PRICES,
      MEMBERSHIP_FIRST_PRICES: m.MEMBERSHIP_FIRST_PRICES || { lesson30: 135000, lesson100: 432000 },
      VOUCHER_VALIDITY_MONTHS: m.VOUCHER_VALIDITY_MONTHS ?? null,
      WEEKEND_BUNDLE_PRICES: loadedWeekendPrices,
      WEEKEND_FREE_DESC: loadedWeekendDesc,
      LEGACY_REPURCHASE_CUTOFF_ISO: m.LEGACY_REPURCHASE_CUTOFF_ISO || "2027-01-01T00:00:00+09:00",
      LEGACY_REPURCHASE_PRODUCTS: m.LEGACY_REPURCHASE_PRODUCTS || [],
      isLegacyRepurchaseActive: m.isLegacyRepurchaseActive || ((ms = Date.now()) => Number(ms) < Date.parse("2027-01-01T00:00:00+09:00")),
    };
  }).catch((e) => { cache = null; throw e; });
  return cache;
}

const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
const LEGACY_CUTOFF_MS = Date.parse("2027-01-01T00:00:00+09:00");

// 챗봇 [핵심 사실]의 가격 줄 — 전부 config/payments.js 정본에서 온다.
//   2026-12-13 정본 신규 가격 통일: 레슨 10회 55,000 / 20회 105,000 / 30회 150,000(멤버십 첫 결제 135,000) / 100회 480,000(멤버십 첫 결제 432,000).
//   2026-12-13 주말 자유반(199,000 · 직강생 149,000 · 체험 39,000) · 통합반(429,000) 가격 인하 반영 (PR #812).
//   기존 수강생 12/31 1회 한정 옛 가격(10회 45,000 · 21회 90,000 · 33회 140,000) 안내는 2027-01-01 00:00:00 KST 이후 자동 제거.
function chatbotPriceFacts(P, validityMonths = null, opts = {}, weekendDescArg = null) {
  const isPositionalWeekend = opts && typeof opts === "object" && ("weekend" in opts || "combo" in opts);
  const o = isPositionalWeekend ? {} : (opts || {});
  const M = o.membershipPrices || { lesson30: 135000, lesson100: 432000 };
  const nowMs = o.nowMs !== undefined ? Number(o.nowMs) : Date.now();
  const legacyActive = Number.isFinite(nowMs) && nowMs < LEGACY_CUTOFF_MS;
  const W = (isPositionalWeekend ? opts : o.weekendPrices) || loadedWeekendPrices || DEFAULT_WEEKEND_PRICES;
  const desc = weekendDescArg || o.weekendDesc || loadedWeekendDesc || DEFAULT_WEEKEND_DESC;
  const validityTail = Number.isInteger(validityMonths) && validityMonths > 0
    ? ` 레슨 수강권은 구매일부터 ${validityMonths}개월 동안 이용할 수 있습니다.`
    : "";
  const lines = [
    `- 레슨 수강권: 레슨 10회 수강권 ${won(P.lesson10)} / 20회 ${won(P.lesson20)} / 30회 ${won(P.lesson30)} / 100회 ${won(P.lesson100)}.`,
    `- 멤버십 첫 결제 할인: 이무리 유튜브 멤버십(무독이들 · MRI회원 등 전 등급) 가입 시 첫 결제 1회 30회 수강권 ${won(M.lesson30)} · 100회 수강권 ${won(M.lesson100)}(10% 할인). 10회 · 20회 수강권은 멤버십 할인이 없습니다.`,
    `- 쓰는 규칙: 그룹(참여형) 레슨(2시간 연강부터) 2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회 · 개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회 (그룹은 같은 회차로 딱 2배 시간).`,
  ];
  if (legacyActive) {
    lines.push(
      `- 기존 수강생 재결제 안내(2026년 12월 31일까지 · 기존 수강생 전용): 2026년 11월 30일 이전 레슨 결제 이력이 있는 기존 수강생은 2026년 12월 31일까지 기존 가격(레슨 10회 수강권 45,000원 · 21회 90,000원 · 33회 140,000원)으로 1회 재결제할 수 있습니다(2027년 1월 1일 0시 자동 종료). 신규 수강생에게는 적용되지 않습니다.`
    );
  }
  lines.push(
    `- 원장 1:1 직강 · VIP DAY PASS: 가격을 공개하지 않습니다. **금액을 말하지 말고**, 홈페이지 VIP 룸(https://mriacademy.gg/#vip)에서 카카오나 디스코드로 문의하면 목표와 쓸 수 있는 시간에 맞춰 구성과 금액을 안내한다고만 답하세요.`,
    `- 원장 직강 8회: ${won(P.direct8)}(1회 3시간 × 8번 = 총 24시간). 초급 · 중급 · 심화 반 모두 같은 가격이고, 초급 반은 레벨 테스트 직후 바로 들어올 수 있습니다. 시간 예약제.`,
    `- 주말 자유반 · 통합반(2026-12-13 개정): 주말 자유반 월 ${won(W.weekend)}(직강생 ${won(W.weekendDirect)} · 체험 ${won(W.weekendTrial)}, 등록하면 차감) — ${desc}. 통합반(지정 8회 + 주말 자유반 4주) ${won(W.combo)}.`,
    `- 이용 기간: 원장 직강 8회는 첫 수업일부터 3개월입니다.${validityTail} 기간이 지난 뒤 처리는 상담에서 안내합니다.`,
    `- 세트 상품은 없습니다. 직강과 레슨을 같이 하려면 따로 신청합니다(직강 ${won(P.direct8)} + 원하는 레슨 수강권). 예전 세트 가격이나 직강 단계별 가격을 말하지 마세요.`,
    `- 레벨 테스트: ${won(P.levelTest)} · 60~90분(단품 유료 진단 · 수강료 차감 없음). 레벨 테스트 없이 레슨 수강권을 바로 신청하면 1회차 첫날 수업에서 진단과 코칭을 함께 진행합니다.`,
    `  수업 3시간 전까지 취소하면 전액 환불(3시간 이내 · 노쇼는 환불 없음). 디스코드 DM 간단 문의는 무료입니다.`,
    `- 가격 문의에는 반드시 **최소 레슨 10회 수강권 ${won(P.lesson10)}**을 시작점으로 답하세요. "3회부터 가능" 식으로 답하지 마세요.`
  );
  return lines.join("\n");
}

module.exports = { loadPrices, chatbotPriceFacts, won, LEGACY_CUTOFF_MS };
