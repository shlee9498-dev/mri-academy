// ═══════════════ 이무리 원장 시간권 — 한 곳 (2026-12-30 오너 확정 · 1월 2일부터 판매) ═══════════════
// 첫 화면 · 신청서 · 공지 · 약관이 모두 이 파일을 본다. 시간, 값, 이용 기간을 바꾸면 여기만 고친다.
//   won = 수업이 방송과 유튜브에 나갈 수 있는 값 · offAir = 안 나가는 값. won 을 null 로 두면 그 시간권은 어디에도 보이지 않고,
//   offAir 만 null 이면 그 줄만 보이지 않는다.
//   card = 같은 시간, 같은 값(won)인 그로블 상품 번호. 단추는 첫 화면의 data-lesson-card="on" 일 때만 보인다.
//   이용 기간(MONTHS)은 새로 산 시간권만이다. 전에 산 회차를 바꾼 시간에는 기간이 없다.
(function (root, make) {
  var api = make();
  if (typeof module === "object" && module.exports) module.exports = api; else root.HOUR_PASS = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var PASSES = [
    { hours: 8, won: 99000, offAir: 150000, card: "gD3mTv" },
    { hours: 24, won: 290000, offAir: 440000, card: "9tTaRh" },
    { hours: 48, won: 550000, offAir: 830000, card: "fKprge" },
  ];
  // 안 나가는 값을 화면에 보이는가 — false 로 바꾸면 모든 화면에서 값이 빠지고 OFF_AIR_ASK 만 남는다(오너 확인 중)
  var SHOW_OFF_AIR = true;
  var OFF_AIR_ASK = "방송과 유튜브에 안 나가고 싶으면 값이 달라요. 결제하기 전에 디스코드로 말해 주세요";
  var MONTHS = 6;            // 결제일부터 몇 달
  var PERSONAL_HOURS = 3;    // 개인레슨 1회에 빠지는 시간 — 바꾸면 아래 PERSONAL_TEXT 도 같이 고친다
  // 신청하거나 예약하기 전에 꼭 보이는 글 — 오너가 정한 글자 그대로다
  var PERSONAL_TEXT = "개인레슨은 혼자 집중해서 봐 드리는 수업이라 1회에 3시간이 빠져요. 수업은 보통 1시간이고, 덜 풀린 문제가 있으면 1시간 반까지 봐 드려요";
  var TEAM_TEXT = "여럿이 듣는 직강은 들은 만큼만 빠져요";

  // 취소할 수 있는 때 — 결제한 날로 나눈다(2026-12-30 오너). 등록한 날이 아니라 결제한 날이고, 결제한 날을 모르면 before 를 쓴다.
  //   before = 2027년 1월 2일 전에 결제한 회차와 그 회차를 바꾼 시간 · after = 1월 2일부터 결제한 시간권
  //   한 분이 둘 다 가지고 있으면 그 예약에서 빠지는 강의를 결제한 날로 정한다. 직강 회차로 개인레슨을 잡아도 before 는 before 다
  var CANCEL = {
    team: { name: "여럿이 듣는 직강", before: "시작 1시간 전까지", after: "시작 3시간 전까지" },
    personal: { name: "개인레슨", before: "시작 3시간 전까지", after: "전날 밤 9시 정각까지" },
    test: { name: "레벨테스트", before: "시작 3시간 전까지", after: "시작 3시간 전까지" },
  };
  // 1월 2일부터 산 분이 직강을 시작 3시간 안에 취소하거나 안 오면 몇 시간이 빠지는가 — 오너 답을 기다리는 중이라 비워 둔다.
  //   두 칸을 채우면 첫 화면 · 신청서 · 공지(text)와 새 약관(law)에 그 줄이 나온다. 비어 있으면 어디에도 보이지 않는다
  var TEAM_LATE = { text: "", law: "" };
  // 통합반에 든 직강 8회 — 시간권이 아니고 파는 방식이 그대로라 결제한 날과 상관없이 전과 같다
  var COMBO_CANCEL_TEXT = "통합반에 든 직강 8회는 " + CANCEL.team.before + " 취소하면 안 빠져요";
  // 1월 2일 전에 결제한 분이 직강을 예약하고 안 온 때 — 지금처럼 빠지지 않는다
  var NOSHOW_BEFORE_TEXT = "직강을 예약하고 안 오셔도 전처럼 회차가 안 빠져요. 시간으로 바꾼 뒤에도 같아요";
  // 1월 2일부터 사는 분이 결제하기 전에 보는 글
  var CANCEL_TEXT = [
    "개인레슨은 예약할 때 " + PERSONAL_HOURS + "시간을 잡아 둬요. " + CANCEL.personal.after + " 취소하면 돌려드리고, 그 뒤에 취소하거나 안 오시면 " + PERSONAL_HOURS + "시간이 빠져요",
    "전날 밤 9시가 지나서 다음 날이나 당일 개인레슨을 예약하면 취소해도 돌려받을 수 없어요",
    "직강은 " + CANCEL.team.after + " 취소하면 안 빠져요. 늦게 오셔도 늦은 시간은 안 빠져요",
    TEAM_LATE.text,
    "우리 쪽 사정으로 취소하면 언제든 모두 돌려드려요",
  ].filter(Boolean);
  // 1월 2일 전에 결제한 분에게 보이는 글
  var CANCEL_BEFORE_TEXT = "직강은 " + CANCEL.team.before + ", 개인레슨은 " + CANCEL.personal.before + " 취소하면 안 빠져요. 시간으로 바꾼 뒤에도 그대로예요";
  // 1월 2일 전에 레슨을 산 분의 예외 — 새로 사는 분은 직강 조건 그대로다
  var BEFORE_TEXT = "1월 2일 전에 레슨을 산 분은 직강 조건이 안 돼도 여럿이 듣는 수업에 올 수 있어요. 실력이 비슷한 분끼리 묶어요";
  function comma(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ","); }
  function onSale() { return PASSES.filter(function (p) { return p.hours > 0 && typeof p.won === "number" && p.won > 0; }); }
  function fromText() { var a = onSale(); return a.length ? a[0].hours + "시간 " + comma(a[0].won) + "원부터" : ""; }
  function listText() { return onSale().map(function (p) { return p.hours + "시간 " + comma(p.won) + "원"; }).join(", "); }
  function offAirWon(p) { return SHOW_OFF_AIR && p.offAir > 0 ? p.offAir : 0; }   // 화면에 보일 값 · 0 이면 안 보인다
  function offAirText() { return onSale().filter(offAirWon).map(function (p) { return p.hours + "시간 " + comma(p.offAir) + "원"; }).join(", "); }
  function hourText(p) { return (p.won % p.hours ? "약 " : "") + comma(Math.floor(p.won / p.hours)) + "원"; }
  // 개인레슨만 하면 몇 번인가 — 나누어떨어지지 않으면 남는 시간도 적는다
  function personalText(p) {
    var n = Math.floor(p.hours / PERSONAL_HOURS), rest = p.hours - n * PERSONAL_HOURS;
    return "개인레슨만 하면 " + n + "번" + (rest ? "이고 " + rest + "시간이 남아요" : "이에요");
  }
  // 가격 바로 옆에 늘 같이 보이는 조건 — PERSONAL_TEXT 바로 아래에 둔다. 1월 8일까지는 새 약관이 시작되기 전이라 조건을 화면에 모두 적는다
  function terms() {
    var air = "위 값은 수업이 방송과 유튜브에 나갈 수 있는 값이에요";
    return (offAirText() ? [air + ". 안 나가려면 신청할 때 말해 주세요"] : [air, OFF_AIR_ASK]).concat([TEAM_TEXT, "결제한 날부터 " + MONTHS + "개월 동안 써요", "환불은 남은 시간만큼 해요. 1시간 값은 실제로 낸 금액을 산 시간으로 나눈 값이고 위약금은 없어요"]);
  }
  // 화면 채우기 — [data-hp="from | list | offair | months | personal | team | before | cancelbefore | noshowbefore | combo | teamlatelaw"] 글자(비어 있으면 처음 글이 그대로 있고, hidden 인 줄은 글이 있을 때만 보인다) · [data-hp-terms] 조건 목록 · [data-hp-cancel] 취소 규칙 · [data-hp-cards] 가격 카드 · [data-hp-rows] 짧은 가격 줄
  function fill(doc) {
    var text = { from: fromText(), list: listText(), offair: offAirText() ? "방송과 유튜브에 안 나가면 " + offAirText() : OFF_AIR_ASK, noshowbefore: NOSHOW_BEFORE_TEXT, combo: COMBO_CANCEL_TEXT, teamlatelaw: TEAM_LATE.law, before: BEFORE_TEXT, cancelbefore: CANCEL_BEFORE_TEXT, months: MONTHS + "개월", personal: PERSONAL_TEXT, team: TEAM_TEXT };
    function el(tag, cls, t) { var e = doc.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
    function each(sel, fn) { Array.prototype.forEach.call(doc.querySelectorAll(sel), fn); }
    each("[data-hp]", function (e) { var t = text[e.getAttribute("data-hp")]; if (t) { e.textContent = t; e.hidden = false; } });
    each("[data-hp-terms]", function (ul) { ul.textContent = ""; terms().forEach(function (t) { ul.appendChild(el("li", "", t)); }); });
    each("[data-hp-cancel]", function (ul) { ul.textContent = ""; CANCEL_TEXT.forEach(function (t) { ul.appendChild(el("li", "", t)); }); });
    each("[data-hp-rows]", function (box) {
      box.textContent = "";
      onSale().forEach(function (p) {
        var li = el("li"), v = el("span", "v");
        li.appendChild(el("b", "", p.hours + "시간")); v.appendChild(el("b", "", comma(p.won) + "원"));
        if (offAirWon(p)) v.appendChild(el("small", "", "방송에 안 나가면 " + comma(p.offAir) + "원"));
        li.appendChild(v); box.appendChild(li);
      });
    });
    each("[data-hp-cards]", function (box) {
      box.textContent = "";
      onSale().forEach(function (p) {
        var c = el("div", "pl"), n = el("span", "p", String(p.hours)), h = el("span", "h"), per = el("div", "per");
        n.appendChild(el("small", "", "시간"));
        h.appendChild(el("b", "", "시간권 " + p.hours + "시간")); h.appendChild(doc.createTextNode(personalText(p)));
        per.appendChild(el("span", "", "1시간 값")); per.appendChild(el("em", "", hourText(p)));
        c.appendChild(n); c.appendChild(h); c.appendChild(el("span", "won", comma(p.won) + "원"));
        if (offAirWon(p)) c.appendChild(el("span", "mem", "방송과 유튜브에 안 나가면 " + comma(p.offAir) + "원"));
        c.appendChild(per);
        if (p.card) {
          var acts = el("div", "pl-acts card-buy"), a = el("a", "pl-pay", p.hours + "시간 카드로 결제하기");
          a.href = "https://groble.im/products/" + p.card; a.target = "_blank"; a.rel = "noopener"; a.setAttribute("data-hp-pay", p.hours);
          acts.appendChild(a); c.appendChild(acts);
        }
        box.appendChild(c);
      });
    });
  }
  return { PASSES: PASSES, MONTHS: MONTHS, PERSONAL_HOURS: PERSONAL_HOURS, PERSONAL_TEXT: PERSONAL_TEXT, TEAM_TEXT: TEAM_TEXT, BEFORE_TEXT: BEFORE_TEXT, CANCEL: CANCEL, CANCEL_TEXT: CANCEL_TEXT, CANCEL_BEFORE_TEXT: CANCEL_BEFORE_TEXT, SHOW_OFF_AIR: SHOW_OFF_AIR, OFF_AIR_ASK: OFF_AIR_ASK, TEAM_LATE: TEAM_LATE, COMBO_CANCEL_TEXT: COMBO_CANCEL_TEXT, NOSHOW_BEFORE_TEXT: NOSHOW_BEFORE_TEXT,
    onSale: onSale, fromText: fromText, listText: listText, offAirText: offAirText, hourText: hourText, personalText: personalText, terms: terms, fill: fill };
});
