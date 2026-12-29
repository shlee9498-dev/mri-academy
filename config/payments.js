// ─────────────────────────────────────────────────────────────────────────────
// 결제 상수 — 가격표와 그로블 결제 링크의 단일 정본
//
// ⚠️ 이 파일은 **결제 트랙 소관**이다. 다른 트랙은 읽기만 하고 수정하지 않는다.
//    값을 바꿔야 하면 결제 트랙에 요청할 것.
//
// 왜 이 파일이 있나: 가격이 화면 여러 곳에 하드코딩돼 있으면 인상할 때마다 전부
// 찾아 고쳐야 하고, 한 곳을 놓치면 화면마다 다른 가격이 보인다(시즌2 하드코딩 사고와
// 같은 형태). 표시하는 쪽은 반드시 이 상수를 참조하고, 숫자를 직접 쓰지 않는다.
//
// 빌드 스텝이 없는 저장소다. 순수 ES 모듈이라 트랜스파일 없이 그대로 로드된다:
//   <script type="module">
//     import { PRICES, GROBLE_LINKS, formatKRW, hasLink } from "./config/payments.js";
//   </script>
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 상품 키 — PRICES와 GROBLE_LINKS가 같은 키를 공유한다.
 * 키를 추가·삭제할 때는 반드시 양쪽을 함께 고친다(아래 개발용 정합성 검사가 잡는다).
 *
 * 2026-10-02 상담 키 정리(결제 트랙 결정 · 경비 대행): 레슨 상담(consultLesson · 15,000)을 지우고
 * 강의 상담 키(consultCourse)를 levelTest(「레벨 테스트」 · 20,000)로 바꿨다. 10/1 신청분부터
 * 상담은 레벨 테스트 한 가지다(오너 확정 9/28). 레벨 테스트 카드 결제는 신청 창구(start.html) 쪽이다.
 *
 * 2026-10-02 사이트 개편(지휘 주문 · 경비 대행): 99판(lesson99 = 33판 × 3 · 420,000)을 정식 상품으로 더했다
 * (오너 「정식상품처리해도돼」). 가격은 33판 × 3 그대로다 — 33판 값이 바뀌면 함께 바꾼다(시험이 둘의 관계를 본다).
 * 세트 표시 이름은 초급 · 중급 · 심화 세트로 바꿨다(사이트 #480 · 금액 그대로).
 *
 * 2026-10-02 원장 1:1 직강(oneOnOneTrial 50,000 · oneOnOne 70,000) · VIP DAY PASS(vipDayPass 150,000) 키를 지웠다
 * (지휘 주문 · 오너 결정). 가격 미확정 · 판매 0건이고 읽는 코드가 0곳이었다(챗봇은 #483 부터 VIP 룸 문의로만 안내).
 * 사이트 VIP 룸도 금액을 싣지 않는다. 다시 팔게 되면 오너가 정한 값으로 네 곳에 함께 넣는다.
 *
 * 2026-10-19 원장 직강 가격 하나로 · 세트 폐지(오너 결정 · 새 신청분부터 · 계약 docs/direct-price-unify.md):
 * 직강 단계 3키(direct8_beginner · _inter · _advanced)와 세트 3키(setEntry · setLeap · setMaster)를 지우고
 * direct8(290,000 · 1회 3시간 × 8회 = 24시간) 하나를 둔다. SET_COMPONENTS · setListPrice 도 지웠다(읽는 곳 0).
 * 이미 결제한 사람(옛 단계 가격 · 12회 · 세트)의 결제 행은 그대로다 — 이 표는 새 신청 가격만 정한다.
 *
 * 2027-01-02 레슨 수강권 새 가격(오너 결정) — 10회 55,000 · 20회 105,000 · 30회 150,000 · 100회 480,000.
 * 종전 21회 · 33회 · 99회(lesson21 · lesson33 · lesson99)는 팔지 않는다. 이미 산 회차는 그대로고, 지난 신청 이름은 PAST_LESSONS 가 알려 준다.
 * 옛 가격으로 들어온 돈은 DEPOSIT_PRODUCTS 의 옛 가격 줄과 ops_state `price:new_since`(새 가격을 연 시각)로 가른다(계약 §9.92).
 */
export const PRODUCT_KEYS = /** @type {const} */ ([
  "lesson10", "lesson20", "lesson30", "lesson100",
  "levelTest",
  "direct8",
  "weekend", "weekendDirect", "weekendTrial", "combo",
]);

/**
 * 판매가(원). 2026-08-10 개정분 반영 (오너 확정값).
 *
 * ⚠️ 가격은 토스 심사 대상이다. 수정 전 반드시 오너 확인(저장소 규칙).
 *
 * 2026-08-10 개정 내역
 *   레슨 3종  인상  40,000→45,000 / 80,000→90,000 / 120,000→140,000
 *   세트 3종  개편  290,000→280,000 / 390,000→340,000 / 480,000→405,000
 *             구성도 바뀐다: 강의 8회로 통일 + 레슨을 실제 판매 SKU(10·21·33판)에 맞춘다.
 *             기존 세트는 20판·30판이라 단품에 없는 판수를 팔고 있었다.
 *   직강 8회 3종 · 1:1 직강 · VIP DAY PASS · 상담비 2종  현행 유지(1:1 · DAY PASS 는 2026-10-02 삭제 — 위 상품 키 주석)
 *   (2026-10-02 상담비 2종 → 레벨 테스트 20,000 한 가지 · 레슨 상담 15,000 폐지 — 위 상품 키 주석)
 *
 * 그로블 상품 가격은 그로블 대시보드에서 따로 수정한다 — 링크 URL은 유지되므로
 * GROBLE_LINKS는 개정과 무관하게 그대로 둔다.
 */
export const PRICES = {
  lesson10: 55000,
  lesson20: 105000,
  lesson30: 150000,
  lesson100: 480000,   // 계좌이체만(카드 상품 없음)

  levelTest: 20000,

  direct8: 290000,   // 원장 직강 8회 · 단계 구분 없음(2026-10-19 · 종전 250,000 · 270,000 · 290,000 + 세트 3종 폐지)

  weekend: 199000,        // 주말 자유반 월 199,000원 (2026-12-13 인하 · q_1797181)
  weekendDirect: 149000,  // 주말 자유반 직강생가 월 149,000원 (이무리 직강 수강생 전용가 · 확인 후 적용)
  weekendTrial: 39000,    // 주말 자유반 체험 1일 39,000원 (정규 등록 시 39,000원 차감)
  combo: 429000,          // 통합반 (지정 8회 + 주말 자유반 4주) 429,000원 (2026-12-13 인하)
};

/**
 * 그로블(통신판매중개) 결제 링크. 오너가 그로블에서 발급해 여기 채운다.
 *
 * 빈 문자열 = 아직 미발급. 표시하는 쪽은 hasLink()로 확인하고, 링크가 없으면
 * 결제로 보내지 말고 기존 문의 동선으로 처리한다. 빈 링크로 새 창을 열면
 * 빈 페이지가 뜬다.
 *
 * 그로블 상품은 현행가로 먼저 등록하고, 8/10에 그로블 대시보드에서 가격만 수정한다
 * (링크 URL은 유지). 즉 인상 시 이 표는 바뀌지 않는다.
 */
export const GROBLE_LINKS = {
  // 레슨 카드 상품 주소는 index.html 가격 카드에 있고 스위치(data-lesson-card)로 켠다 · 앱은 env GROBLE_LINK_LESSON10/20/30 — 여기는 비워 둔다
  lesson10: "",
  lesson20: "",
  lesson30: "",
  lesson100: "",

  levelTest: "",

  direct8: "",

  weekend: "https://groble.im/products/6ufTWn",       // 주말 자유반 (옵션: 1개월 199,000 / 직강생 149,000 / 체험 1일 39,000 · 2026-12-13)
  weekendDirect: "https://groble.im/products/6ufTWn", // 주말 자유반 같은 상품 · 옵션 선택
  weekendTrial: "https://groble.im/products/6ufTWn",  // 주말 자유반 같은 상품 · 옵션 선택
  combo: "https://groble.im/products/Phptqp",         // 통합반 (429,000 · 2026-12-13)
};

/** 수강권 유효기간(개월) — 무리 결정 대기(null = 표시 보류). 확정 시 숫자 1곳만 채운다. */
export const VOUCHER_VALIDITY_MONTHS = null;

/** 표시용 상품명. 화면 문구가 트랙마다 갈리지 않도록 여기서 한 번만 정한다. */
export const PRODUCT_LABELS = {
  lesson10: "레슨 10회 수강권",
  lesson20: "레슨 20회 수강권",
  lesson30: "레슨 30회 수강권",
  lesson100: "레슨 100회 수강권",

  levelTest: "레벨 테스트",

  direct8: "원장 직강 8회",

  weekend: "주말 자유반 (월)",
  weekendDirect: "주말 자유반 직강생가 (월)",
  weekendTrial: "주말 자유반 체험 (1일)",
  combo: "통합반 (지정 8회 + 주말 자유반 4주)",
};

/** 이제 팔지 않는 레슨 수강권 — 지난 신청의 이름표(앱 결제 내역 · 원장 카드)와 옛 가격 입금 알아보기에만 쓴다. */
export const PAST_LESSONS = Object.freeze([
  Object.freeze({ key: "lesson10", label: "레슨 10회 수강권", amount: 45000, games: 10 }),
  Object.freeze({ key: "lesson21", label: "레슨 21회 수강권", amount: 90000, games: 21 }),
  Object.freeze({ key: "lesson33", label: "레슨 33회 수강권", amount: 140000, games: 33 }),
  Object.freeze({ key: "lesson99", label: "99판 패키지", amount: 420000, games: 99 }),
]);

/**
 * 주말 자유반 · 통합반 정본 가격 및 설명 문구 (2026-12-13 오너 OK 「낮춰서 많이」 · q_1797181).
 * 새 신청분부터 적용하며, 기존 결제 건에는 소급하지 않는다.
 * 시간 계산 문구(월 40시간 · 시간당 ○○원 · 주 10시간 등)는 넣지 않는다.
 */
export const WEEKEND_BUNDLE_PRICES = Object.freeze({
  weekend: PRICES.weekend,             // 주말 자유반 월 199,000원 (2026-12-13 인하 · 종전 249,000원)
  weekendDirect: PRICES.weekendDirect, // 주말 자유반 직강생가 월 149,000원 (2026-12-13 인하 · 종전 199,000원)
  weekendTrial: PRICES.weekendTrial,   // 주말 자유반 체험 39,000원 (유지 · 등록하면 차감)
  combo: PRICES.combo,                 // 통합반(지정 8회 + 주말 자유반 4주) 429,000원 (2026-12-13 인하 · 종전 449,000원)
});
export const WEEKEND_FREE_DESC = "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요";

/**
 * 통장 입금 금액 → 상품 추정표 (2026-12-02 · 계약 §9.45.7 · `bank-match.cjs` 전용 · 읽기만).
 *
 * 토스뱅크 입금 알림에 금액만 있을 때 「이 금액이면 무슨 상품인가」를 알아보는 표다. **금액이 정확히 같을 때만** 쓴다.
 * 화면 · 수강생 앱 · 챗봇이 쓰는 상품표(PRODUCT_KEYS · PRICES)와 **별개**라 여기에 더해도 어디에도 상품이 생기지 않는다.
 *   · 단위 표기는 **레슨 = P(포인트) · 이무리 직강 = 회**(오너 정정 12/2). 12/1 P 상품표(계약 §9.82.2 · 오너 OK 11/27) —
 *     10P 55,000 · 20P 105,000 · 30P 150,000(회원가 135,000) · 100P 480,000(회원가 432,000). games = P 수(§9.82.1 「1판 = 1P」 · 저장 칸은 그대로).
 *   · 옛 레슨 가격(10 · 21 · 33P = 45,000 · 90,000 · 140,000)은 새 가격을 연 시각(ops_state `price:new_since`) 전에 들어온 돈만 저절로 넣는다(oldPrice: true · §9.92) — 그 뒤는 원장에게 묻는다. 99P 420,000 도 같다.
 *   · 이무리 직강 — 현행은 8회 290,000 단일가(2026-10-19 오너 결정 · 종전 심화 8회 가격) · 16회 550,000(사이트 11/27).
 *     종전 초급 250,000 · 중급 270,000 과 옛 세트(입문 280,000 · 도약 340,000 · 마스터 405,000 · §18d 가 분해하는 금액과 같다)는
 *     판매 종료지만 **옛 계약 · 합의 건이 그 금액으로 들어올 수 있어** 「옛 가격」 후보로만 알아본다(단정하지 않는다).
 *   · 통합반(429,000) · 주말 자유반(199,000 / 직강생 149,000 / 체험 39,000 · 2026-12-13 인하 · §9.86.7) · 배린이반(99,000 · §9.87)은 금액만 알아본다.
 *   kind 가 「강의」 · 「기타」인 상품은 승인해도 §18d 가 본표에 넣지 않는다(수동 편입 — 지금 /결제신청 과 같다). 「세트」는 §18d 가 분해해 넣는다.
 * ⚠️ 같은 금액이 두 상품에 걸리면 bank-match 는 **둘 다 후보로 적고 버튼을 달지 않는다**(틀린 상품으로 단정 금지 · 오너 정정 12/2).
 *    옛 가격 · 직강 · 세트 금액은 합의된 예외(예: 레슨 금액을 직강 회차로 전환)가 있을 수 있으니 DM 은 언제나 「후보」로 적고 「직접 처리」 길을 남긴다.
 */
export const DEPOSIT_PRODUCTS = Object.freeze([
  Object.freeze({ key: "p10",   label: "10P",          amount: PRICES.lesson10,  kind: "판수", games: 10 }),
  Object.freeze({ key: "p20",   label: "20P",          amount: PRICES.lesson20, kind: "판수", games: 20 }),
  Object.freeze({ key: "p30",   label: "30P",          amount: PRICES.lesson30, kind: "판수", games: 30 }),
  Object.freeze({ key: "p30m",  label: "30P 회원가",    amount: 135000, kind: "판수", games: 30 }),
  Object.freeze({ key: "p100",  label: "100P",         amount: PRICES.lesson100, kind: "판수", games: 100 }),
  Object.freeze({ key: "p100m", label: "100P 회원가",   amount: 432000, kind: "판수", games: 100 }),
  Object.freeze({ key: "lesson10", label: "10P(옛 가격)", amount: 45000, kind: "판수", games: 10, legacyUntil: "2026-12-31", oldPrice: true }),
  Object.freeze({ key: "lesson21", label: "21P(옛 가격)", amount: 90000, kind: "판수", games: 21, legacyUntil: "2026-12-31", oldPrice: true }),
  Object.freeze({ key: "lesson33", label: "33P(옛 가격)", amount: 140000, kind: "판수", games: 33, legacyUntil: "2026-12-31", oldPrice: true }),
  Object.freeze({ key: "lesson99", label: "99P(옛 가격 · 판매 종료)", amount: 420000, kind: "판수", games: 99, legacyUntil: "2026-11-30", oldPrice: true }),
  Object.freeze({ key: "levelTest", label: "레벨 테스트", amount: PRICES.levelTest, kind: "상담", games: 0 }),
  Object.freeze({ key: "direct8",  label: "이무리 직강 8회(심화 · 현 단일가)", amount: PRICES.direct8, kind: "강의", games: 0 }),
  Object.freeze({ key: "direct16", label: "이무리 직강 16회", amount: 550000, kind: "강의", games: 0 }),
  Object.freeze({ key: "directBasic8", label: "이무리 직강 초급 8회(옛 가격)", amount: 250000, kind: "강의", games: 0, legacyUntil: "2026-10-18" }),
  Object.freeze({ key: "directMid8",   label: "이무리 직강 중급 8회(옛 가격)", amount: 270000, kind: "강의", games: 0, legacyUntil: "2026-10-18" }),
  Object.freeze({ key: "setBasic", label: "옛 세트 입문(직강 초급 8회 + 10P)",  amount: 280000, kind: "세트", games: 10, legacyUntil: "2026-10-18" }),
  Object.freeze({ key: "setMid",   label: "옛 세트 도약(직강 중급 8회 + 21P)",  amount: 340000, kind: "세트", games: 21, legacyUntil: "2026-10-18" }),
  Object.freeze({ key: "setAdv",   label: "옛 세트 마스터(직강 심화 8회 + 33P)", amount: 405000, kind: "세트", games: 33, legacyUntil: "2026-10-18" }),
  Object.freeze({ key: "combo",    label: "통합반(직강 8회 + 주말 자유반 4주)", amount: WEEKEND_BUNDLE_PRICES.combo, kind: "강의", games: 0 }),
  Object.freeze({ key: "weekend",  label: "주말 자유반 1달", amount: WEEKEND_BUNDLE_PRICES.weekend, kind: "기타", games: 0 }),
  Object.freeze({ key: "weekendDirect", label: "주말 자유반 1달(직강생)", amount: WEEKEND_BUNDLE_PRICES.weekendDirect, kind: "기타", games: 0 }),
  Object.freeze({ key: "weekendTrial", label: "주말 자유반 체험", amount: WEEKEND_BUNDLE_PRICES.weekendTrial, kind: "기타", games: 0 }),
  Object.freeze({ key: "beginnerClub", label: "배린이반 1달", amount: 99000, kind: "기타", games: 0 }),
]);

/** 45000 → "45,000원" */
export function formatKRW(amount) {
  return Number(amount).toLocaleString("ko-KR") + "원";
}

/** 그로블 링크가 실제로 발급됐는지. 공백만 있는 값도 미발급으로 본다. */
export function hasLink(key) {
  return typeof GROBLE_LINKS[key] === "string" && GROBLE_LINKS[key].trim() !== "";
}

// ── 개발용 정합성 검사 ────────────────────────────────────────────────────────
// 키를 한쪽에만 추가하면 조용히 어긋난다. 로컬·프리뷰에서 콘솔로 즉시 드러나게 한다.
// 운영 화면을 막지는 않는다(경고만).
if (typeof console !== "undefined") {
  for (const map of [["PRICES", PRICES], ["GROBLE_LINKS", GROBLE_LINKS], ["PRODUCT_LABELS", PRODUCT_LABELS]]) {
    const [name, obj] = map;
    const missing = PRODUCT_KEYS.filter((k) => !(k in obj));
    const extra = Object.keys(obj).filter((k) => !PRODUCT_KEYS.includes(k));
    if (missing.length) console.warn(`[payments] ${name}에 없는 키: ${missing.join(", ")}`);
    if (extra.length) console.warn(`[payments] ${name}에만 있는 키: ${extra.join(", ")}`);
  }
}
