// ═══════════════ 시간권 결제 전에 보는 글 — 화면(pass-agree.html)과 서버가 같이 읽는다 ═══════════════
// 손님이 본 글과 서버가 남기는 글이 같아야 한다. 그래서 글은 여기 한 곳에서만 만든다. 시간, 값, 기간, 환불, 취소는 hour-pass.js 에서 온다.
//   ⚠️ 글이 한 글자라도 바뀌면 VERSION 을 올린다. scripts/pass-agree.test.cjs 가 글의 지문을 들고 있어서 안 올리면 실패한다.
//   판매자 정보와 분쟁 처리는 terms.html 의 글자 그대로다(시험이 대조한다). 여기서 새로 지어 적지 않는다.
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(require("./hour-pass.js")); else root.PASS_AGREE = make(root.HOUR_PASS);
})(typeof self !== "undefined" ? self : this, function (H) {
  "use strict";
  var VERSION = "2027-01-09-1";
  var SELLER = [
    "상호명: 무리아카데미 · 대표자: 이주형 · 사업자등록번호: 761-10-02908",
    "통신판매업신고번호: 2026-화도수동-0325",
    "사업장 주소: [12187] 경기도 남양주시 화도읍 녹촌로 51 (신창현 두산 위브) 106동 2002호",
    "고객센터: 010-5264-9498 · 이메일: shlee9498@gmail.com",
  ];
  var DISPUTE = [
    "천재지변, 게임사(크래프톤)의 서비스 변경·점검 등 회사의 통제를 벗어난 사유로 인한 서비스 제공 불가에 대해 회사는 책임을 지지 않습니다.",
    "본 약관과 관련한 분쟁은 대한민국 법률을 준거법으로 하며, 분쟁 발생 시 회사 소재지를 관할하는 법원을 관할법원으로 합니다.",
  ];
  var TERMS_URL = "https://mriacademy.gg/terms.html#terms-next";
  function comma(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ","); }
  function pass(hours) { return H.onSale().filter(function (p) { return p.hours === Number(hours); })[0] || null; }
  // 낼 돈 — 안 파는 시간이거나 안 나가는 값이 없으면 0
  function won(hours, offAir) { var p = pass(hours); return !p ? 0 : offAir ? (p.offAir > 0 ? p.offAir : 0) : p.won; }
  // 고른 대로 만든 글. 안 파는 것을 고르면 null
  function build(hours, offAir) {
    var p = pass(hours), w = won(hours, offAir), used = H.PERSONAL_HOURS;
    if (!w) return null;
    var S = [
      { h: "판매자", lines: SELLER.slice() },
      { h: "수업 내용", lines: [
        "이무리 원장 시간권 " + p.hours + "시간이에요. 이무리 원장의 개인레슨과 여럿이 듣는 직강에 쓰는 온라인 수업이에요",
        H.PERSONAL_TEXT, H.personalText(p), H.TEAM_TEXT,
        "직강은 최근 2시즌 중 크리스탈 이상, 평균 220딜, 50판 이상이거나 레벨테스트에 합격한 분이 들어요",
        offAir ? "수업을 방송하거나 유튜브에 올리지 않아요" : "수업이 방송과 유튜브에 나갈 수 있어요"] },
      { h: "값", lines: [
        p.hours + "시간 " + comma(w) + "원이에요. 1시간 값은 " + (w % p.hours ? "약 " : "") + comma(Math.floor(w / p.hours)) + "원이에요",
        offAir ? "수업을 시작하기 전에 한 번에 계좌로 보내요" : "수업을 시작하기 전에 한 번에 카드로 결제하거나 계좌로 보내요"] },
      { h: "쓰는 기간", lines: [H.PERIOD_TEXT] },
      { h: "예약을 취소할 때", lines: H.CANCEL_TEXT.slice() },
      { h: "그만두고 환불받을 때", lines: H.REFUND_TEXT.concat([
        "보기: 개인레슨 1번(" + used + "시간)을 받고 " + H.REFUND_DAYS + "일이 지났으면 " + comma(w) + " - " + comma(w / p.hours * used) + " - " + comma(w * H.REFUND_FEE / 100) + " = " + comma(H.refundWon(w, p.hours, used, H.REFUND_DAYS + 1)) + "원을 돌려드려요",
        "환불은 고객센터로 신청하고, 처음 결제한 수단으로 돌려드려요"]) },
      { h: "분쟁이 생겼을 때", lines: DISPUTE.slice() },
      { h: "약관", lines: ["여기 없는 내용은 이용약관을 따라요 " + TERMS_URL] },
    ];
    var text = "이무리 원장 시간권 계약 내용\n\n" + S.map(function (s) { return "[" + s.h + "]\n" + s.lines.map(function (l) { return "- " + l; }).join("\n"); }).join("\n\n") + "\n\n글의 판: " + VERSION;
    return { version: VERSION, hours: p.hours, offAir: !!offAir, won: w, sections: S, text: text };
  }
  return { VERSION: VERSION, SELLER: SELLER, DISPUTE: DISPUTE, TERMS_URL: TERMS_URL, pass: pass, won: won, build: build };
});
