// ============================================================
// MRI ACADEMY · 가격 정본 읽기 (2026-09-30 · 오너 지시 「챗봇 · 사이트 · 앱이 같은 값」)
//
// 정본은 config/payments.js 의 PRICES 하나다(결제 트랙 소관 — 여기서는 **읽기만** 한다).
// 수강생 앱 입금 화면(/pay-info · payreq-intake.loadProducts)과 상담 챗봇(/api/chat)이 같은 파일을 본다.
// 챗봇 안내문의 금액을 손으로 적지 않는다 — 가격이 바뀌면 config/payments.js 한 곳만 고친다.
// ============================================================
"use strict";
const R = require("./lesson-rules.js");
const H = require("./course-hours.cjs");
const HP = require("./hour-pass.js");
const { RULE } = require("./direct-eligibility.cjs");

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
//   2027-01-02 직강 시간권(오너 2026-12-30) — 레슨 수강권은 새로 팔지 않는다. 전에 산 회차와 무료로 드린 회차는 언제 넣었든 전 규칙 그대로다.
//   hp = hour-pass.js(값 · 기간 · 환불 · 취소 글 · 판매 스위치 SALE_OPEN). 스위치가 꺼져 있으면 값은 말해도 신청을 받는다고 하지 않는다(사이트와 같다).
//   2026-10-19 세트 폐지(오너 결정 · docs/direct-price-unify.md §4). 2026-11-02 「특가」 · 정가 표기 없음.
function chatbotPriceFacts(P, hp = HP, weekendPrices = loadedWeekendPrices, weekendDesc = loadedWeekendDesc) {
  const W = weekendPrices || DEFAULT_WEEKEND_PRICES;
  const desc = weekendDesc || DEFAULT_WEEKEND_DESC;
  const open = hp.SALE_OPEN === true, first = hp.onSale()[0], off = hp.offAirText();
  return [
    `- 이무리 직강 시간권: ${hp.listText()}. 산 시간은 여럿이 듣는 직강과 개인레슨에 나눠 씁니다. ${open ? "신청은 디스코드로 받습니다." : `**아직 팔지 않습니다. 「${hp.SALE_WAIT}」라고 답하고, 지금 신청이나 결제를 받는다고 말하지 마세요.**`}`,
    `- 수업이 방송과 유튜브에 안 나가길 원하는 분: ${off ? `${off}입니다` : "값이 다르니 금액을 말하지 말고 문의로 안내하세요"}. 방송에 안 나가는지 물을 때만 말하세요.`,
    `- 여럿이 듣는 직강: 시간권은 들은 만큼만 빠집니다. 새로 사는 분의 기준은 최근 2시즌 중 크리스탈 이상, 평균 ${RULE.minAvgDamage}딜, ${RULE.minGames}판 이상이거나 레벨 테스트 합격입니다. 1월 2일 전에 레슨을 산 분은 이 기준이 안 돼도 들을 수 있고, 실력이 비슷한 분끼리 묶습니다. 초급 · 중급 · 심화 반 모두 같은 가격입니다.`,
    `- 개인레슨: ${H.PERSONAL_TEXT}. 개인레슨은 기준 없이 누구나 할 수 있습니다. 개인레슨을 물으면 3시간이 빠진다는 것을 꼭 같이 말하세요.`,
    `- 레슨 수강권(10회 · 20회 · 30회 · 100회)은 이제 새로 팔지 않습니다. 예전 가격을 말하지 마세요. 이미 산 회차는 그대로 쓰거나, 본인이 좋다고 하면 직강 시간으로 바꾸거나, 환불받는 것 가운데 고릅니다. 바꾸는 것은 상담으로 연결하세요. 아래 두 줄은 이미 산 분에게만 말하세요.`,
    `- 산 레슨 회차를 쓰는 횟수: 개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회를 씁니다. 1회는 수업 한 번이 아니라 수업 시간에 따라 빠지는 단위입니다.`,
    `- 산 레슨 회차를 그룹 레슨에 쓰는 횟수: 1판에 1회이고 ${R.groupText("", ", ")}를 넘지 않습니다.`,
    `- 원장 1:1 직강 · VIP DAY PASS: 가격을 공개하지 않습니다. **금액을 말하지 말고**, 홈페이지 VIP 룸(https://mriacademy.gg/#vip)에서 카카오나 디스코드로 문의하면 목표와 쓸 수 있는 시간에 맞춰 구성과 금액을 안내한다고만 답하세요.`,
    `- 주말 자유반 · 통합반(2026-12-13 개정): 주말 자유반 월 ${won(W.weekend)}(직강생 ${won(W.weekendDirect)} · 체험 ${won(W.weekendTrial)}, 등록하면 차감) — ${desc}. 통합반(지정 8회 + 주말 자유반 4주) ${won(W.combo)}.`,
    `- 주말 자유반 운영: 주말 자유반 수강생은 시간 제한 없이 자리를 최우선 배정받고, 매주 금요일 참여 가능한 요일·시간대를 확답받아 진행합니다. 남은 자리에 개인 수강생(시간권)도 참여할 수 있으며, 참여할 때도 똑같이 1시간씩 차감됩니다.`,
    `- 시간권 이용 기간: ${hp.PERIOD_TEXT}.`,
    `- 시간권 취소: ${hp.CANCEL_TEXT.join(". ")}.`,
    `- 전에 산 분의 취소: ${hp.CANCEL_BEFORE_TEXT}. ${hp.NOSHOW_BEFORE_TEXT}.`,
    `- 전에 산 레슨 회차와 무료로 받은 회차에는 이용 기간이 없습니다. 전에 결제한 직강 8회는 첫 수업일부터 3개월입니다. 기간이 지난 뒤 처리는 상담에서 안내합니다.`,
    `- 세트 상품은 없습니다. 예전 세트 가격이나 직강 단계별 가격을 말하지 마세요.`,
    `- 레벨 테스트: ${won(P.levelTest)} · 60~90분. 여럿이 듣는 직강 기준이 아직 안 되는 분이 먼저 받습니다. 개인레슨만 할 분은 안 받아도 됩니다. 이무리 원장이 다시보기를 미리 보고 지금 실력에 맞는 수업을 같이 정합니다.`,
    `  수업 3시간 전까지 취소하면 전액 환불(3시간 이내 · 노쇼는 환불 없음). 디스코드 DM 간단 문의는 무료입니다.`,
    `- 가격 문의에는 ${open ? `반드시 **이무리 직강 ${first.hours}시간 ${won(first.won)}**을 시작점으로` : `**이무리 직강 ${first.hours}시간 ${won(first.won)}**과 「${hp.SALE_WAIT}」를 같이`} 답하세요. 목록에 없는 시간은 팔지 않습니다.`,
  ].join("\n");
}

// 챗봇 환불 줄 — 1월 2일부터 새로 산 시간권만. 전에 산 것의 환불은 server.js 안내문에 있다
function passRefundFacts(hp = HP) { return `${R.md(H.PASS_FROM)}부터 새로 산 직강 시간권: ${hp.REFUND_TEXT.join(". ")}.`; }

module.exports = { loadPrices, chatbotPriceFacts, passRefundFacts, won };
