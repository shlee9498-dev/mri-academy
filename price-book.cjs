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
      VOUCHER_VALIDITY_MONTHS: m.VOUCHER_VALIDITY_MONTHS ?? null,
      WEEKEND_BUNDLE_PRICES: loadedWeekendPrices,
      WEEKEND_FREE_DESC: loadedWeekendDesc,
    };
  }).catch((e) => { cache = null; throw e; });
  return cache;
}

const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;

// 챗봇 [핵심 사실]의 가격 줄 — 전부 PRICES 에서 온다. 레벨 테스트 = levelTest(오너 확정 9/28 · 10/1 신청분부터 20,000원 한 가지 · 키 이름은 2026-10-02 결제 트랙 정리).
//   2026-10-02 사이트 개편(VIP 룸 #481 · 지휘 주문): 원장 1:1 직강 · VIP DAY PASS 는 가격 미확정 · 판매 0건이라 금액을 싣지 않는다.
//   config 의 oneOnOneTrial · oneOnOne · vipDayPass 값은 여기서 읽지 않는다 — 챗봇은 VIP 룸 문의로만 안내한다.
//   2027-01 새 가격: 10 · 20 · 30 · 100회(옛 21 · 33 · 99는 팔지 않는다 · 계약 §9.92). 규칙이 갈리는 날(1월 9일)은 날짜째 적어 둬서 그날 다시 안 고쳐도 된다.
//   2026-10-19 원장 직강 290,000 하나 · 세트 폐지(오너 결정 · docs/direct-price-unify.md §4).
//   2026-11-02 「특가」 · 정가 표기 없음 · 이용 기간(레슨 결제일부터 6개월 · 직강 첫 수업일부터 3개월) — 계약 trainer-portal-api §9.42.6 · §9.42.7.
function chatbotPriceFacts(P, validityMonths = null, weekendPrices = loadedWeekendPrices, weekendDesc = loadedWeekendDesc) {
  const W = weekendPrices || DEFAULT_WEEKEND_PRICES;
  const desc = weekendDesc || DEFAULT_WEEKEND_DESC;
  const validityTail = Number.isInteger(validityMonths) && validityMonths > 0
    ? ` 레슨 수강권은 구매일부터 ${validityMonths}개월 동안 이용할 수 있습니다.`
    : " 레슨 수강권은 2027년 1월 9일 결제분부터 결제일부터 6개월이고, 1월 8일까지 결제한 회차에는 기간이 없습니다.";
  return [
    `- 레슨 수강권: 레슨 10회 수강권 ${won(P.lesson10)} / 20회 ${won(P.lesson20)} / 30회 ${won(P.lesson30)} / 100회 ${won(P.lesson100)}(100회는 계좌이체로만 삽니다).`,
    `- 쓰는 횟수: 개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회를 씁니다. 1회는 수업 한 번이 아니라 수업 시간에 따라 빠지는 단위입니다. 10회를 사도 수업을 열 번 받는 것이 아니니, 회차 가격을 말할 때 이 줄을 꼭 같이 말하세요.`,
    `- 그룹 레슨에 쓰는 횟수: 2027년 1월 9일 결제분부터 2시간 5회, 3시간 8회, 4시간 10회입니다. 1월 8일까지 결제한 회차는 1판에 1회이고 2시간 5회, 3시간 8회, 4시간 10회를 넘지 않습니다.`,
    `- 원장 1:1 직강 · VIP DAY PASS: 가격을 공개하지 않습니다. **금액을 말하지 말고**, 홈페이지 VIP 룸(https://mriacademy.gg/#vip)에서 카카오나 디스코드로 문의하면 목표와 쓸 수 있는 시간에 맞춰 구성과 금액을 안내한다고만 답하세요.`,
    `- 원장 직강 8회: ${won(P.direct8)}(1회 3시간 × 8번 = 총 24시간). 초급 · 중급 · 심화 반 모두 같은 가격이고, 초급 반은 레벨 테스트 직후 바로 들어올 수 있습니다. 시간 예약제.`,
    `- 주말 자유반 · 통합반(2026-12-13 개정): 주말 자유반 월 ${won(W.weekend)}(직강생 ${won(W.weekendDirect)} · 체험 ${won(W.weekendTrial)}, 등록하면 차감) — ${desc}. 통합반(지정 8회 + 주말 자유반 4주) ${won(W.combo)}.`,
    `- 이용 기간: 원장 직강 8회는 첫 수업일부터 3개월입니다.${validityTail} 기간이 지난 뒤 처리는 상담에서 안내합니다.`,
    `- 세트 상품은 없습니다. 직강과 레슨을 같이 하려면 따로 신청합니다(직강 ${won(P.direct8)} + 원하는 레슨 수강권). 예전 세트 가격이나 직강 단계별 가격을 말하지 마세요.`,
    `- 레벨 테스트: ${won(P.levelTest)} · 60~90분. 2027년 1월 9일 결제분부터 레슨 수강권을 처음 사는 분은 레벨테스트를 먼저 받습니다. 레슨, 직강, 배린이반, 주말 자유반, 레벨테스트 가운데 하나라도 받은 적이 있으면 바로 이어서 삽니다. 1월 8일까지 결제하면 처음이어도 바로 시작합니다. 이무리 원장이 다시보기를 미리 보고 지금 실력에 맞는 수업을 같이 정합니다.`,
    `  수업 3시간 전까지 취소하면 전액 환불(3시간 이내 · 노쇼는 환불 없음). 디스코드 DM 간단 문의는 무료입니다.`,
    `- 가격 문의에는 반드시 **최소 레슨 10회 수강권 ${won(P.lesson10)}**을 시작점으로 답하세요. "3회부터 가능" 식으로 답하지 마세요.`,
  ].join("\n");
}

// ── 새 가격을 연 시각(§9.92) — ops_state 'price:new_since' { at } 한 줄. 새 가격 서버가 처음 켜질 때 스스로 적고, 그 뒤로는 고치지 않는다.
//   날짜를 코드에 박지 않는다 — 올리는 때가 늦어져도 맞다. 실제로 연 때와 다르면 원장이 그 줄의 at 만 고치면 된다(1분 안에 따라온다).
//   못 읽거나 못 적으면 던진다 — 부르는 쪽(bank-match)이 「모름」으로 보고 원장에게 묻는다.
const PRICE_SINCE_KEY = "price:new_since";
function createNewPriceSince({ stateGet, stateSet, now = () => Date.now(), cacheMs = 60_000 }) {
  const bootAt = now();
  let got = null, readAt = 0;
  return async function newPriceSince() {
    if (got != null && now() - readAt < cacheMs) return got;
    const row = await stateGet(PRICE_SINCE_KEY);
    const saved = Date.parse((row || {}).at || "");
    if (row && !Number.isFinite(saved)) return null;                       // 손으로 고치다 틀린 값 — 덮어쓰지 않는다
    if (!row) await stateSet(PRICE_SINCE_KEY, { at: new Date(bootAt).toISOString() });
    got = row ? saved : bootAt; readAt = now();
    return got;
  };
}

module.exports = { loadPrices, chatbotPriceFacts, won, PRICE_SINCE_KEY, createNewPriceSince };
