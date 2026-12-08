// ga.js — 방문 기록(GA4 · G-GP1RBE148D) + 유입 꼬리표 한 벌 (총무 주문 12/8 · 오너 OK 12/8)
//   각 공개 페이지 <head> 맨 앞에서 gtag.js 와 함께 부른다. 측정 ID 는 공개 값이다(env 아님).
//   하는 일
//   1) 주소의 물음표 뒤는 utm_* · gclid 만 남겨서 보낸다 — 결제 키(paymentKey) · 진단 토큰(diag) · 동의 링크 토큰이 GA 로 나가지 않게
//   2) 사이트 안 링크의 utm_source=site(버튼 위치 표시)는 GA 로 보내지 않는다 — 보내면 방문이 「site」 유입으로 새로 갈라진다
//   3) 밖에서 들어온 첫 꼬리표(utm_*)나 바깥 referrer 도메인을 이 탭에 적어 둔다 → apply.html 이 신청서 utm_* 칸에 싣는다
//   4) apply_click — 레벨 테스트 신청(apply.html) 링크를 누를 때 page · position 을 보낸다
//   window.mriTrack(name, params) 로 다른 이벤트(apply_submit · price_view)를 보낸다
(function () {
  "use strict";
  var ID = "G-GP1RBE148D";
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;

  var KEEP = /^(utm_(source|medium|campaign|content|term)|gclid)$/;
  var qs;
  try { qs = new URLSearchParams(location.search); } catch (e) { qs = null; }
  var internal = !!(qs && qs.get("utm_source") === "site");
  var clean = location.origin + location.pathname;
  if (qs) {
    var kept = [];
    qs.forEach(function (v, k) { if (KEEP.test(k) && !internal) kept.push(encodeURIComponent(k) + "=" + encodeURIComponent(v)); });
    if (kept.length) clean += "?" + kept.join("&");
  }

  window.gtag("js", new Date());
  var cfg = { page_location: clean };
  if (document.referrer) cfg.page_referrer = document.referrer.split(/[?#]/)[0];
  window.gtag("config", ID, cfg);

  // 첫 유입 기록(이 탭) — 바깥 꼬리표가 있으면 그것, 없으면 바깥 referrer 도메인. 사이트 안 이동은 덮어쓰지 않는다
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  if (qs && qs.get("utm_source") && !internal) {
    ss("mri_utm_source", qs.get("utm_source"));
    ss("mri_utm_medium", qs.get("utm_medium") || "");
    ss("mri_utm_content", qs.get("utm_content") || "");
  } else if (!ss("mri_utm_source") && document.referrer) {
    try {
      var host = new URL(document.referrer).hostname.replace(/^www\./, "");
      if (host && host !== location.hostname.replace(/^www\./, "")) {
        ss("mri_utm_source", host);
        ss("mri_utm_medium", "referral");
        ss("mri_utm_content", "");
      }
    } catch (e) {}
  }

  window.mriTrack = function (name, params) {
    try { window.gtag("event", name, params || {}); } catch (e) {}
  };

  // ── 신청 · 결제 깔때기(총무 12/8 2차 · 오너 「결제 안 하고 나가는 것도 데이터로」) ──
  //   form_start → apply_submit → begin_checkout → payment_complete / payment_cancel
  //   GA 로 가는 값은 아래 칸뿐이다: pay_method · item · value · currency · reason · test.
  //   이름 · 연락처 · 디코 · 신청 번호 · 주문번호 · 결제 키는 여기서 받지도 않는다(받는 인자가 없음)
  function itemOf(applyType) {
    var s = String(applyType || "");
    if (/직강|강의/.test(s)) return "직강";
    if (/레슨/.test(s)) return "레슨";
    return "레벨 테스트";
  }
  function won(v) { v = Math.round(Number(v)); return isFinite(v) && v > 0 && v < 10000000 ? v : 0; }
  var once = {};
  function paidKey(key) { return "mri_paid_" + String(key || "").replace(/[^A-Za-z0-9_-]/g, "").slice(-40); }
  window.mriFunnel = {
    // 신청서 첫 입력 1회
    formStart: function () {
      if (once.form_start) return;
      once.form_start = true;
      window.mriTrack("form_start", { page: location.pathname });
    },
    // 카드 결제창을 열거나(card) 계좌이체 안내로 갈 때(transfer) — 같은 화면에서 수단마다 1회
    beginCheckout: function (method, applyType, value) {
      var m = method === "card" ? "card" : "transfer";
      var p = { pay_method: m, item: itemOf(applyType), value: won(value), currency: "KRW" };
      ss("mri_checkout", JSON.stringify(p));   // 결제 성공 · 실패 화면이 상품 · 금액을 이어 받는다(주문번호 없이)
      if (once["bc_" + m]) return;
      once["bc_" + m] = true;
      window.mriTrack("begin_checkout", p);
    },
    // 카드 결제 승인 성공 화면 — key(이 브라우저 안에서만 쓰는 중복 막기 열쇠)는 GA 로 보내지 않는다
    complete: function (key, isTest) {
      var seen = paidKey(key);
      try { if (localStorage.getItem(seen)) return; localStorage.setItem(seen, "1"); } catch (e) {}
      var c = {};
      try { c = JSON.parse(ss("mri_checkout") || "{}") || {}; } catch (e) {}
      var p = { pay_method: "card", item: c.item || "", value: won(c.value), currency: "KRW" };
      if (isTest) p.test = true;
      window.mriTrack("payment_complete", p);
    },
    // 결제창을 닫음 · 실패로 돌아옴 · 승인 실패 — reason 은 영문 코드만(문장 · 숫자 섞인 값은 「etc」)
    //   key 를 주면(결제 성공 화면) 이미 완료로 센 주문은 건너뛴다 — 새로 고침 때 승인 재호출이 「이미 처리됨」 오류를 내도 취소로 세지 않게(검수 12/8)
    cancel: function (reason, key) {
      if (key) { try { if (localStorage.getItem(paidKey(key))) return; } catch (e) {} }
      var r = String(reason || "");
      if (!/^[A-Z][A-Z0-9_]{1,59}$/.test(r)) r = "etc";
      var c = {};
      try { c = JSON.parse(ss("mri_checkout") || "{}") || {}; } catch (e) {}
      window.mriTrack("payment_cancel", { reason: r, pay_method: c.pay_method || "card", item: c.item || "", value: won(c.value), currency: "KRW" });
    }
  };

  // apply_click — 레벨 테스트 신청 페이지로 가는 링크. position = 링크의 utm_medium(hero · top · plans …) 또는 data-pos
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (!/(^|\/)apply(\.html)?([?#]|$)/.test(href)) return;
    var pos = a.getAttribute("data-pos") || "";
    if (!pos) { try { pos = new URL(a.href, location.href).searchParams.get("utm_medium") || ""; } catch (err) {} }
    window.mriTrack("apply_click", { page: location.pathname, position: pos || "etc" });
  }, true);
})();
