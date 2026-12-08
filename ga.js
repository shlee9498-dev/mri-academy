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
