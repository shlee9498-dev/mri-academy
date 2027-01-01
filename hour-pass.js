// ═══════════════ 이무리 원장 시간권 — 한 곳 (2027-01-01 오너 확정 · 사이트와 판매 모두 2027년 1월 2일부터) ═══════════════
// 첫 화면 · 신청서 · 공지 · 약관이 모두 이 파일을 본다. 시간, 값, 이용 기간, 환불, 취소 규칙을 바꾸면 여기만 고친다.
//   won = 수업이 방송과 유튜브에 나갈 수 있는 값 · offAir = 안 나가는 값. won 을 null 로 두면 그 시간권은 어디에도 보이지 않고,
//   offAir 만 null 이면 그 줄만 보이지 않는다.
//   card = 같은 시간, 같은 값(won)인 그로블 상품 번호. 단추는 SALE_OPEN 이 true 일 때만 생긴다.
//   새 규칙(기간 · 환불 10% · 경고)은 2027년 1월 2일부터 새로 산 시간권만이다. 전에 산 회차, 무료로 드린 회차, 그것을 바꾼 시간,
//   결제한 날을 모르는 것은 전 규칙 그대로다(위약금 · 기간 · 경고 · 직강 불참 차감 없음).
(function (root, make) {
  var api = make();
  if (typeof module === "object" && module.exports) module.exports = api; else root.HOUR_PASS = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // 판매 스위치 — 이 줄 하나다. 날짜가 돼도 저절로 켜지지 않는다. false 면 신청 단추와 카드 단추가 어디에도 없고 SALE_WAIT 만 보인다.
  //   2027-01-01 오너 확정: 1월 2일 배포와 함께 시간권 판매를 바로 연다(docs/release-2027-01-02.md).
  var SALE_OPEN = true;
  var PASS_FROM = "2027-01-02";
  var SALE_WAIT = "1월 2일부터 신청할 수 있어요";
  var PASSES = [
    { hours: 8, won: 99000, offAir: 150000, card: "gD3mTv" },
    { hours: 24, won: 290000, offAir: 440000, card: "9tTaRh" },
    { hours: 48, won: 550000, offAir: 830000, card: "fKprge" },
  ];
  // 안 나가는 값을 화면에 보이는가 — false 로 바꾸면 모든 화면에서 값이 빠지고 OFF_AIR_ASK 만 남는다(오너가 31일 미리보기에서 정한다)
  var SHOW_OFF_AIR = true;
  var OFF_AIR_ASK = "방송과 유튜브에 안 나가고 싶으면 값이 달라요. 결제하기 전에 디스코드로 말해 주세요";
  var MONTHS = 6;            // 결제일부터 몇 달
  var PERSONAL_HOURS = 3;    // 개인레슨 1회에 빠지는 시간 — 바꾸면 아래 PERSONAL_TEXT 도 같이 고친다
  // 신청하거나 예약하기 전에 꼭 보이는 글 — 오너가 정한 글자 그대로다
  var PERSONAL_TEXT = "개인레슨은 혼자 집중해서 봐 드리는 수업이라 1회에 3시간이 빠져요. 수업은 보통 1시간이고, 덜 풀린 문제가 있으면 1시간 반까지 봐 드려요";
  var TEAM_TEXT = "여럿이 듣는 직강은 들은 만큼만 빠져요";

  // 취소할 수 있는 때 — 결제한 날로 나눈다(2026-12-30 오너). 등록한 날이 아니라 결제한 날이고, 결제한 날을 모르면 before 를 쓴다.
  //   before = 전에 산 회차와 그 회차를 바꾼 시간 · after = 2027년 1월 2일부터 새로 산 시간권
  //   한 분이 둘 다 가지고 있으면 그 예약에서 빠지는 강의를 결제한 날로 정한다. 직강 회차로 개인레슨을 잡아도 before 는 before 다
  var CANCEL = {
    team: { name: "여럿이 듣는 직강", before: "시작 1시간 전까지", after: "시작 3시간 전까지" },
    personal: { name: "개인레슨", before: "시작 3시간 전까지", after: "전날 밤 9시 정각까지" },
    test: { name: "레벨테스트", before: "시작 3시간 전까지", after: "시작 3시간 전까지" },
  };
  // 새로 산 시간권으로 듣는 직강을 늦게 취소하거나 안 온 때(2026-12-30 오너) — text 는 첫 화면 · 신청서 · 공지, law 는 새 약관
  //   정확히 3시간 전은 「3시간 전까지」, 정확히 1시간 전은 「1시간 전까지」에 든다
  var TEAM_LATE = {
    text: ["직강을 3시간 전이 지나서 1시간 전까지 취소하면 경고 1번이에요. 경고가 3번이 되면 1시간이 빠지고 경고는 0번으로 돌아가요",
      "직강까지 1시간도 안 남았을 때 취소하거나 안 오시면 바로 1시간이 빠져요. 이때 경고는 따로 붙지 않아요"],
    law: "2027년 1월 2일부터 새로 결제한 시간권으로 예약한 직강을 시작 3시간 전이 지나 시작 1시간 전까지 취소하면 경고 1회를 기록하고, 경고가 3회가 되면 1시간을 차감한 뒤 경고를 0회로 되돌립니다. 시작까지 1시간이 남지 않았을 때 취소하거나 참여하지 않으면 1시간을 차감하며 경고는 기록하지 않습니다. 정확히 3시간 전에 한 취소는 3시간 전까지 한 취소로, 정확히 1시간 전에 한 취소는 1시간 전까지 한 취소로 봅니다.",
  };
  // 통합반에 든 직강 8회 — 시간권이 아니고 파는 방식이 그대로라 결제한 날과 상관없이 전과 같다
  var COMBO_CANCEL_TEXT = "통합반에 든 직강 8회는 " + CANCEL.team.before + " 취소하면 안 빠져요. 경고도 없고, 안 오셔도 안 빠져요";
  // 전에 산 분이 직강을 예약하고 안 온 때 — 지금처럼 빠지지 않는다
  var NOSHOW_BEFORE_TEXT = "직강을 예약하고 안 오셔도 전처럼 회차가 안 빠지고 경고도 없어요. 시간으로 바꾼 뒤에도 같아요";
  // 시간권을 새로 사는 분이 결제하기 전에 보는 글
  var CANCEL_TEXT = [
    "개인레슨은 예약할 때 " + PERSONAL_HOURS + "시간을 잡아 둬요. " + CANCEL.personal.after + " 취소하면 돌려드리고, 그 뒤에 취소하거나 안 오시면 " + PERSONAL_HOURS + "시간이 빠져요",
    "전날 밤 9시가 지나서 다음 날이나 당일 개인레슨을 예약하면 취소해도 돌려받을 수 없어요",
    "직강은 " + CANCEL.team.after + " 취소하면 안 빠져요. 늦게 오셔도 1시간 단위로 빠져요",
  ].concat(TEAM_LATE.text, ["우리 쪽 사정으로 취소하면 언제든 모두 돌려드리고 경고도 없어요"]);
  // 환불 — 새로 사는 시간권만(2026-12-30 오너). 결제 방법에 따라 달라지지 않는다. 전에 산 회차의 환불은 전 그대로다
  var REFUND_DAYS = 7, REFUND_FEE = 10;   // 며칠 안에는 전부 · 그 뒤에는 결제 금액의 몇 %를 뺀다
  var REFUND_TEXT = [
    "결제하고 " + REFUND_DAYS + "일 안에는 안 쓴 시간 값을 전부 돌려드려요",
    REFUND_DAYS + "일이 지나면 결제 금액에서 쓴 시간 값과 결제 금액의 " + REFUND_FEE + "%를 빼고 돌려드려요. 1시간 값은 실제로 낸 금액을 산 시간으로 나눈 값이에요",
    MONTHS + "개월이 끝나면 남은 시간은 못 쓰고 환불도 없어요",
    "우리가 수업을 그만두게 되면 이용 기간 안에 남은 시간 값을 " + REFUND_FEE + "%를 빼지 않고 전부 돌려드려요",
  ];
  var PERIOD_TEXT = "결제한 날부터 " + MONTHS + "개월 동안 써요. 끝나기 30일 전과 7일 전에 유비서가 알려 드리고, 끝나기 전에 사정을 말해 주시면 기간을 미뤄 드려요";
  // 돌려드리는 돈 — days = 결제하고 지난 날 수. 0원보다 작아지면 0원
  function refundWon(won, hours, used, days) { return Math.max(0, Math.round(won - won / hours * used - (days > REFUND_DAYS ? won * REFUND_FEE / 100 : 0))); }
  // 전에 산 분에게 보이는 글
  var CANCEL_BEFORE_TEXT = "직강은 " + CANCEL.team.before + ", 개인레슨은 " + CANCEL.personal.before + " 취소하면 안 빠져요. 시간으로 바꾼 뒤에도 그대로예요";
  // 전에 레슨을 산 분의 예외 — 새로 사는 분은 직강 조건 그대로다
  var BEFORE_TEXT = "전에 레슨 회차를 산 분은 직강 조건이 안 돼도 여럿이 듣는 수업에 올 수 있어요. 실력이 비슷한 분끼리 묶어요";
  function comma(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ","); }
  function onSale() { return PASSES.filter(function (p) { return p.hours > 0 && typeof p.won === "number" && p.won > 0; }); }
  function fromText() { var a = onSale(); return a.length ? a[0].hours + "시간 " + comma(a[0].won) + "원부터" : ""; }
  function listText() { return onSale().map(function (p) { return p.hours + "시간 " + comma(p.won) + "원"; }).join(", "); }
  function offAirWon(p) { return SHOW_OFF_AIR && p.offAir > 0 ? p.offAir : 0; }   // 화면에 보일 값 · 0 이면 안 보인다
  function offAirText() { return onSale().filter(offAirWon).map(function (p) { return p.hours + "시간 " + comma(p.offAir) + "원"; }).join(", "); }
  function hourText(p) { return (p.won % p.hours ? "약 " : "") + comma(Math.floor(p.won / p.hours)) + "원"; }
  // 환불 셈 보기 — 24시간권에서 6시간을 쓴 때. 24시간권을 안 팔면 비어 있다
  function refundExample() {
    var p = onSale().filter(function (x) { return x.hours === 24; })[0], used = 6;
    return p ? "보기: " + p.hours + "시간을 " + comma(p.won) + "원에 사서 " + used + "시간을 쓰고 " + REFUND_DAYS + "일이 지났으면 " + comma(p.won) + " - " + comma(p.won / p.hours * used) + " - " + comma(p.won * REFUND_FEE / 100) + " = " + comma(refundWon(p.won, p.hours, used, REFUND_DAYS + 1)) + "원을 돌려드려요" : "";
  }
  // 개인레슨만 하면 몇 번인가 — 나누어떨어지지 않으면 남는 시간을 쓰는 곳도 적는다
  function personalText(p) {
    var n = Math.floor(p.hours / PERSONAL_HOURS), rest = p.hours - n * PERSONAL_HOURS;
    return rest ? "개인레슨 " + n + "번을 받고 남는 " + rest + "시간은 직강에 써요" : "개인레슨만 하면 " + n + "번이에요";
  }
  // 가격 바로 옆에 늘 같이 보이는 조건 — PERSONAL_TEXT 바로 아래에 둔다
  function terms() {
    var air = "위 값은 수업이 방송과 유튜브에 나갈 수 있는 값이에요";
    return (offAirText() ? [air + ". 안 나가려면 신청할 때 말해 주세요"] : [air, OFF_AIR_ASK]).concat([TEAM_TEXT, PERIOD_TEXT], REFUND_TEXT);
  }
  // 화면 채우기 — [data-hp="from | list | offair | months | personal | team | before | cancelbefore | noshowbefore | combo | teamlatelaw | salewait | applyhow | refundex"] 글자(비어 있으면 처음 글이 그대로 있고, hidden 인 줄은 글이 있을 때만 보인다) · [data-hp-terms] 조건 목록 · [data-hp-cancel] 취소 규칙 · [data-hp-cards] 가격 카드 · [data-hp-rows] 짧은 가격 줄
  //   판매 스위치는 <html data-hour-sale="on|off"> 로 나간다 — .sale-on 은 on 일 때만, .sale-wait 는 on 이 아닐 때만 보인다(화면 CSS). 이 파일을 못 읽으면 닫힌 채다
  function fill(doc) {
    var text = { from: fromText(), list: listText(), offair: offAirText() ? "방송과 유튜브에 안 나가면 " + offAirText() : OFF_AIR_ASK, noshowbefore: NOSHOW_BEFORE_TEXT, combo: COMBO_CANCEL_TEXT, teamlatelaw: TEAM_LATE.law, salewait: SALE_WAIT, applyhow: SALE_OPEN ? "디스코드로 신청해요" : SALE_WAIT, refundex: refundExample(), before: BEFORE_TEXT, cancelbefore: CANCEL_BEFORE_TEXT, months: MONTHS + "개월", personal: PERSONAL_TEXT, team: TEAM_TEXT };
    function el(tag, cls, t) { var e = doc.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
    function each(sel, fn) { Array.prototype.forEach.call(doc.querySelectorAll(sel), fn); }
    if (doc.documentElement) doc.documentElement.setAttribute("data-hour-sale", SALE_OPEN ? "on" : "off");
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
        if (offAirWon(p)) c.appendChild(el("span", "mem off-air", "방송과 유튜브에 안 나가면 " + comma(p.offAir) + "원"));
        c.appendChild(per);
        // 값이 보이는 칸에는 늘 할 일이 하나 있다 — 팔기 전에는 기다리는 글, 판 뒤에는 디스코드 신청(discord-apply.js)과 카드 결제
        if (!SALE_OPEN) c.appendChild(el("p", "hp-wait sale-wait", SALE_WAIT));
        else {
          var acts = el("div", "pl-acts sale-on"), d = el("button", "pl-pay", "디스코드로 신청하기");
          d.setAttribute("type", "button"); d.setAttribute("data-discord-apply", "직강"); d.setAttribute("data-hours", p.hours); d.setAttribute("data-where", "hour_pass"); d.setAttribute("aria-expanded", "false");
          acts.appendChild(d);
          if (p.card) {
            var a = el("a", "pl-pay sub", p.hours + "시간 카드로 결제하기");
            a.href = "https://groble.im/products/" + p.card; a.target = "_blank"; a.rel = "noopener"; a.setAttribute("data-hp-pay", p.hours);
            acts.appendChild(a);
          }
          c.appendChild(acts);
        }
        box.appendChild(c);
      });
    });
  }
  return { SALE_OPEN: SALE_OPEN, PASS_FROM: PASS_FROM, SALE_WAIT: SALE_WAIT, REFUND_TEXT: REFUND_TEXT, REFUND_DAYS: REFUND_DAYS, REFUND_FEE: REFUND_FEE, PERIOD_TEXT: PERIOD_TEXT, refundWon: refundWon, refundExample: refundExample, PASSES: PASSES, MONTHS: MONTHS, PERSONAL_HOURS: PERSONAL_HOURS, PERSONAL_TEXT: PERSONAL_TEXT, TEAM_TEXT: TEAM_TEXT, BEFORE_TEXT: BEFORE_TEXT, CANCEL: CANCEL, CANCEL_TEXT: CANCEL_TEXT, CANCEL_BEFORE_TEXT: CANCEL_BEFORE_TEXT, SHOW_OFF_AIR: SHOW_OFF_AIR, OFF_AIR_ASK: OFF_AIR_ASK, TEAM_LATE: TEAM_LATE, COMBO_CANCEL_TEXT: COMBO_CANCEL_TEXT, NOSHOW_BEFORE_TEXT: NOSHOW_BEFORE_TEXT,
    onSale: onSale, fromText: fromText, listText: listText, offAirText: offAirText, hourText: hourText, personalText: personalText, terms: terms, fill: fill };
});
