"use strict";
// ═══════════════ 직강 시간권 셈 — 한 곳 (2027-01-01 오너 결정 · 판매는 2027-01-02 부터) ═══════════════
// 저장은 그대로 「회차」다(courses.units_total · 1회 = 180분). 사람에게 보일 때만 시간으로 바꾼다.
//   시간, 값, 그로블 상품 번호, 판매 스위치(SALE_OPEN)는 사이트와 같은 파일 hour-pass.js 한 곳이다. 여기는 서버 쪽 셈만 둔다.
//   취소 규칙은 여기서 셈하지 않는다 — DB 함수 한 곳이 정한다(docs/course-cancel-info.md).
const R = require("./lesson-rules.js");
const HP = require("./hour-pass.js");

const HOURS_PER_UNIT = 3;                 // 1회 = 3시간
const LESSON_STOP = "2027-01-02";         // 이날부터 레슨 회차를 새로 팔지 않는다
const PASS_FROM = HP.PASS_FROM;           // 이날(2027-01-02)부터 새로 산 시간권만 새 규칙이다(이용 기간 · 환불 10% · 경고). 그 전 것과 날을 모르는 것은 옛 규칙
const PASS_MONTHS = HP.MONTHS;            // 이용 기간(개월)
const PERSONAL_UNITS = 1;                 // 개인레슨은 자리 길이와 상관없이 늘 1회(3시간)
const PERSONAL_SLOT_MIN = 90;             // 개인레슨 자리 기본 길이
const PERSONAL_TEXT = HP.PERSONAL_TEXT;   // 오너가 정한 문장 그대로 — 신청 · 예약을 누르기 전에 보여 준다
// 판매 스위치 — 켜졌을 때만 앱 · 챗봇에 값과 신청이 보인다. 이미 결제된 돈을 알아보는 길은 스위치와 상관없다
const passOpen = () => HP.SALE_OPEN === true;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pos = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;

// 산 시간 → 저장할 회차(소수 둘째 자리) · 8시간 = 2.67회 · 24시간 = 8회 · 48시간 = 16회
function unitsOf(hours) { return pos(hours) ? Math.round((hours / HOURS_PER_UNIT) * 100) / 100 : null; }
// 회차 → 보일 시간(0.1시간으로 반올림) · 2.67회 = 8 · 1.67회 = 5 · 0.67회 = 2. 음수(더 들은 것)도 그대로 음수
function hoursOf(units) {
  if (units === null || units === undefined || units === "") return null;
  const n = Number(units);
  return Number.isFinite(n) ? Math.round(n * HOURS_PER_UNIT * 10) / 10 + 0 : null;
}
function hoursText(units) { const h = hoursOf(units); return h === null ? null : `${h}시간`; }
// 개인레슨을 한 번 잡을 수 있나 — 3시간(1회)이 다 남아 있어야 한다. 셀 회차가 없는 강의(null)는 막지 않는다
function canPersonal(units) { return units === null || units === undefined || Number(units) >= PERSONAL_UNITS; }
// 상품 번호나 이름(「이무리 직강 8시간」) → { hours, won, card } · 우리 시간권이 아니면 null
const PASS_NAME = /^이무리\s*직강\s*(\d{1,3})\s*시간$/;
function passByCard(id) { return (id && HP.PASSES.find((p) => p.card === id)) || null; }
function passByName(name) {
  const m = PASS_NAME.exec(String(name ?? "").trim());
  return (m && HP.PASSES.find((p) => p.hours === Number(m[1]))) || null;
}
// 신청 메모에서 시간권 알아보기(「… · 이무리 직강 24시간」) — 신청 표에는 시간 칸이 없다
const MEMO_NAME = /(?:^|· )(이무리\s*직강\s*\d{1,3}\s*시간)(\(방송 안 나감\))?(?= · | × |$)/;
function passInMemo(memo) { const m = MEMO_NAME.exec(String(memo ?? "")); return m ? passByName(m[1]) : null; }
// 결제 신청 → { hours, offAir, quantity } · 시간권이 아니면 null. hours 는 수량을 곱한 값이다
//   메모에 이름이 있으면 그 이름, 없으면(통장 입금 · 손으로 올린 신청) 금액이 가격표와 똑같을 때만. 이름보다 많이 냈는데 안 나가는 값도 아니면 사람이 본다
//   전에 팔던 직강 8회 · 16회와 금액이 같다(290,000 · 550,000) — 가르는 것은 결제한 날이다(PASS_FROM 전이면 넣지 않는다)
function passOfRequest(q) {
  if (!q || q.kind !== "강의") return null;
  const n = Number(q.quantity ?? 1), won = Number(q.amount);
  if (!Number.isInteger(n) || n < 1 || !(won > 0)) return null;
  const named = passInMemo(q.memo);
  const p = named || HP.PASSES.find((x) => won === x.won * n || won === x.offAir * n);
  if (!p) return null;
  const offAir = won === p.offAir * n || (!!named && !!MEMO_NAME.exec(String(q.memo))[2]);
  if (won > (offAir ? p.offAir : p.won) * n) return null;
  return { hours: p.hours * n, offAir, quantity: n };
}
// 1월 2일 전에 카드로 팔던 레슨 회차 셋 — 새로 팔지 않는다. 그 전에 결제했는데 늦게 적는 것(관리 화면 「카드 결제 넣기」)과 대기 중인 옛 신청에만 쓴다
const OLD_CARD_LESSONS = Object.freeze([
  Object.freeze({ games: 10, won: 55000 }), Object.freeze({ games: 20, won: 105000 }), Object.freeze({ games: 30, won: 150000 }),
]);
// 1월 2일부터 새로 받지 않는 레슨 신청 — 옛 신청 화면이 보내던 이름(「레슨 10회 수강권」 · 더 옛것 「레슨 바로 시작 (10P)」). 그 전에 열어 둔 화면에서 온 것을 서버가 거른다
const LESSON_STOP_MS = Date.parse(`${LESSON_STOP}T00:00:00+09:00`);
const STOPPED_TEXT = "지금은 새로 신청할 수 없는 상품이에요";
const OLD_LESSON = /^레슨\s*(?:바로\s*시작\s*\(\s*)?(?:10|20|30|100)\s*(?:회|P)/i;
const stoppedApply = (applyType, now = Date.now()) => now >= LESSON_STOP_MS && OLD_LESSON.test(String(applyType ?? "").trim());
// 시간권을 마지막으로 쓸 수 있는 날 — 1월 2일 전에 결제했거나 날짜를 모르면 null
function passEndsOn(paidOn) {
  return typeof paidOn === "string" && DATE.test(paidOn) && paidOn >= PASS_FROM ? R.addMonths(paidOn, PASS_MONTHS) : null;
}
// 전에 산 레슨 회차 → 직강 시간. 5회 = 3시간이고 남는 몫은 한 시간으로 올린다(49회 → 30시간). 바꾼 시간에는 이용 기간이 없다
function hoursFromGames(games) {
  return Number.isInteger(games) && games >= 0 ? Math.ceil((games * 3) / 5) : null;
}

module.exports = { HOURS_PER_UNIT, LESSON_STOP, LESSON_STOP_MS, STOPPED_TEXT, stoppedApply, PASS_FROM, OLD_CARD_LESSONS, passOpen, passByCard, passByName, passInMemo, passOfRequest, PASS_MONTHS, PERSONAL_UNITS, PERSONAL_SLOT_MIN, PERSONAL_TEXT,
  unitsOf, hoursOf, hoursText, canPersonal, passEndsOn, hoursFromGames };
