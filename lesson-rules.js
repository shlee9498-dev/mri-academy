// ═══════════════ 레슨 이용 규칙 — 한 곳 (계약 trainer-portal-api §9.91.5 · 2026-12-30 오너 확정) ═══════════════
// 서버(require) · 사이트(<script src>) · 약관 시험이 모두 이 파일을 본다. 기준일을 바꾸면 여기 한 줄만 고친다.
//   가르는 값은 **결제하거나 입금한 날(한국 날짜)** 하나다. 등록한 날 · 시각은 보지 않는다.
//   기준일 전 결제: 그룹 레슨 한 판에 1회(길이별 최대까지) · 이용 기간 없음 · 레벨 테스트 없이 시작
//   기준일부터 결제: 그룹 레슨 길이별 회차 · 결제일부터 6개월 · 처음 사는 분은 레벨 테스트 먼저
//   ⚠️ 2026-12-30 오너: 레슨 회차를 1월 2일부터 새로 팔지 않는다. 남은 것은 전에 산 회차와 무료로 드린 회차뿐이라 언제 넣어도 **전 규칙**이다
//      — 그래서 아래 NEW_FOR_LESSONS 가 false 다. 레슨 회차를 다시 팔게 되면 true 로 바꾼다(그러면 기준일부터 결제분에 새 규칙이 붙는다).
(function (root, make) {
  var api = make();
  if (typeof module === "object" && module.exports) module.exports = api; else root.LESSON_RULES = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var NEW_RULES_FROM = "2027-01-09";
  var VALID_MONTHS = 6;
  // 그룹 레슨에서 빠지는 회차 — **숫자는 이 줄 하나다.** 바꾸면 `node scripts/set-group-numbers.cjs` 를 한 번 돌려 화면 · 공지 · 약관에 적힌 글을 맞춘다(안 돌리면 시험이 멈춘다).
  //   1월 9일 결제분부터는 빠지는 회차 · 1월 8일까지 결제분은 한 판에 1회씩 세되 넘지 않는 최대다. 개인레슨(PERSONAL_P)과 따로다.
  var GROUP_P = [{ min: 120, games: 5 }, { min: 180, games: 7 }, { min: 240, games: 9 }];
  // 길이(분) → 그룹 회차. 표에 없는 길이도 표의 세 숫자로만 정한다: 2시간까지는 첫 1시간 = 3시간 − 2시간 몫 · 그 뒤는 2시간 값,
  //   3시간까지 3시간 값, 4시간까지 4시간 값, 4시간을 넘으면 4시간마다 새로. 나누기를 쓰지 않아 홀수여도 같다
  function groupGames(min) {
    var m = Number(min);
    if (min == null || Math.floor(m) !== m || !(m > 0)) return null;
    var a = GROUP_P[0].games, b = GROUP_P[1].games, c = GROUP_P[2].games, rest = m % 240;
    return Math.floor(m / 240) * c + (rest === 0 ? 0 : rest <= 60 ? b - a : rest <= 120 ? a : rest <= 180 ? b : c);
  }
  var UNIT = "회";                       // 사이트와 앱에 보이는 단위 글자 — 둘 다 「회」 하나로 쓴다(오너 2026-12-30)
  // 가격이 보이는 화면마다 가격 옆에 그대로 적는 한 줄 — 「10회」가 수업 열 번이 아니라는 것을 알린다(scripts/price-unit.test.cjs 가 대조)
  var PERSONAL_P = [{ min: 60, games: 5 }, { min: 90, games: 8 }, { min: 120, games: 10 }];
  var PERSONAL_USE = "개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회를 써요";
  // 같은 가격 옆에 한 번 — 「1회 = 수업 한 번」으로 읽히지 않게(그로블 상품 설명과 같은 글)
  var UNIT_NOTE = "1회는 수업 한 번이 아니라, 수업 시간에 따라 빠지는 단위예요";
  // 길이별 표를 글로 — 「2시간 N회 · 3시간 N회 · 4시간 N회」
  function groupText(unit, sep) { return GROUP_P.map(function (g) { return g.min / 60 + "시간 " + g.games + (unit || UNIT); }).join(sep || " · "); }
  var DATE = /^\d{4}-\d{2}-\d{2}$/;
  function kstToday(ms) { return new Date((ms === undefined ? Date.now() : ms) + 9 * 3600000).toISOString().slice(0, 10); }
  // 레슨 회차에 새 규칙을 쓰는가 — api.NEW_FOR_LESSONS 하나(맨 위 설명). 새 규칙 계산을 보는 시험만 true 로 켠다
  function isNewRule(paidOn) { return api.NEW_FOR_LESSONS && after(paidOn); }
  // 그 날이 기준일부터인가 — 날짜를 모르면 아니다
  function after(paidOn) { return typeof paidOn === "string" && DATE.test(paidOn) && paidOn >= NEW_RULES_FROM; }
  function md(ymd) { return Number(ymd.slice(5, 7)) + "월 " + Number(ymd.slice(8, 10)) + "일"; }
  function dayBefore(ymd) { return new Date(Date.parse(ymd + "T00:00:00Z") - 86400000).toISOString().slice(0, 10); }
  // n달 뒤 같은 날 · 그달에 그날이 없으면 그달 마지막 날(8월 31일 → 2월 28일 · 29일)
  function addMonths(ymd, n) {
    var y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7)) - 1 + n, d = Number(ymd.slice(8, 10));
    var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
  }
  // 마지막으로 쓸 수 있는 날 — 새 규칙 결제분만 · 없으면 null
  function endsOn(paidOn) { return isNewRule(paidOn) ? addMonths(paidOn, VALID_MONTHS) : null; }
  // 화면에서 [data-rule-old](1월 8일까지 결제분 글)를 기준일부터 숨긴다 — 다시 올리지 않아도 바뀐다
  function hideOld(doc, ms) {
    var over = after(kstToday(ms));
    Array.prototype.forEach.call(doc.querySelectorAll("[data-rule-old]"), function (el) { el.hidden = over; });
  }
  var api = { NEW_FOR_LESSONS: false, NEW_RULES_FROM: NEW_RULES_FROM, VALID_MONTHS: VALID_MONTHS, GROUP_P: GROUP_P, PERSONAL_P: PERSONAL_P, PERSONAL_USE: PERSONAL_USE, UNIT_NOTE: UNIT_NOTE, UNIT: UNIT, groupText: groupText, groupGames: groupGames, kstToday: kstToday, isNewRule: isNewRule,
    addMonths: addMonths, endsOn: endsOn, hideOld: hideOld, md: md, dayBefore: dayBefore,
    LAST_OLD_DAY: dayBefore(NEW_RULES_FROM), FROM_TEXT: md(NEW_RULES_FROM) + " 결제분부터" };
  return api;
});
