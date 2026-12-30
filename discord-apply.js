// 디스코드로 신청하기 — 단추를 누르면 그 자리에서 세 단계(보낼 말 복사 → 원장에게 보내기 → 답장 받고 결제)를 보여 준다(2026-12-30).
// 쓰는 법: 단추나 링크에 data-discord-apply="직강 | 배린이반 | 팀 수업"(시간권 카드는 data-hours="8" 도 같이). 글과 주소는 이 파일 한 곳이다.
//   링크(a)로 두면 이 파일을 못 읽어도 디스코드 초대 주소로 그냥 열린다.
//   원장 화면을 바로 여는 주소(discord.com/users/번호)는 쓰지 않는다 — 휴대폰 앱에서 다른 화면이 열리는 일이 있어 아이디로 친구 추가하는 길만 알려 준다.
(function (root, make) {
  var api = make();
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  root.DISCORD_APPLY = api;
  api.start(document);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var ID = "e_muri", INVITE = "https://discord.gg/szFa7teEJs", JOIN = "https://discord.com/register";
  var NICK = "배그 닉네임은 (   )이에요";
  // what = 디스코드에서 첫마디로 보낼 말. 복사되는 말도 이 말로 시작한다
  var PRODUCTS = {
    "직강": { what: "직강 신청", pass: true },
    "배린이반": { what: "배린이반 신청" },
    "팀 수업": { what: "팀 수업 신청" },
  };
  function message(name, hours) {
    var p = PRODUCTS[name];
    return p.what + "하고 싶어요. " + (p.pass && hours ? "시간권 " + hours + "시간으로 할게요. " : "") + NICK;
  }
  function sendText(name) { return "디스코드에 들어오신 뒤 이무리 원장(" + ID + ")에게 친구 추가하고 \"" + PRODUCTS[name].what + "\"이라고 메시지 주세요"; }

  var CSS = ".da{display:grid;gap:14px;grid-column:1/-1;width:100%;margin-top:10px;padding:18px 16px;border-radius:18px;background:var(--lav,#F2EEFF);color:var(--ink,#191F28);font-size:15px;line-height:1.55;text-align:left}" +
    ".da .da-t{margin:0;font-size:16.5px;font-weight:800;color:var(--ink,#191F28)}" +
    ".da ol{list-style:none;margin:0;padding:0;display:grid;gap:16px;counter-reset:da}" +
    ".da ol>li{display:grid;grid-template-columns:28px minmax(0,1fr);gap:8px 10px;counter-increment:da;margin:0;padding:0;border:0;background:none}" +
    ".da ol>li::before{content:counter(da);width:28px;height:28px;border-radius:50%;background:var(--pri,#6847E8);color:#fff;font-size:14px;font-weight:800;display:grid;place-items:center}" +
    ".da ol>li>*{grid-column:2;margin:0}.da ol>li>b{grid-column:2;grid-row:1;align-self:center;font-size:15.5px;color:var(--ink,#191F28)}" +
    ".da .da-m{padding:12px 14px;border-radius:12px;background:#fff;border:1.5px solid var(--lav-2,#DDD4FF);font-weight:600;color:var(--ink,#191F28);word-break:keep-all;overflow-wrap:anywhere;user-select:all;-webkit-user-select:all}" +
    ".da .da-r{display:flex;flex-wrap:wrap;gap:8px}.da .da-r>*{flex:1 1 98px;box-sizing:border-box}.da .da-r>.da-1,.da .da-r>.da-b{padding:0 6px}" +
    ".da button,.da a.da-b{display:flex;align-items:center;justify-content:center;min-height:48px;padding:0 12px;border-radius:12px;border:1.5px solid var(--pri,#6847E8);background:#fff;color:var(--pri-dk,#4F32C8);font:700 15px var(--sans,sans-serif);text-decoration:none;cursor:pointer;margin:0;width:auto;box-shadow:none}" +
    ".da .da-1{background:var(--pri,#6847E8);color:#fff}.da .da-1:hover{background:var(--pri-dk,#4F32C8)}" +
    ".da .da-h{border:0;margin:0;padding:0;min-width:0;display:flex;flex-wrap:wrap;gap:8px}.da .da-h legend{padding:0 0 6px;font-size:14px;font-weight:600;color:var(--sub,#4E5968)}" +
    ".da .da-h button{flex:1 1 72px;min-height:44px;border-color:var(--lav-2,#DDD4FF);color:var(--ink,#191F28)}.da .da-h button[aria-pressed=true]{border-color:var(--pri,#6847E8);background:var(--pri,#6847E8);color:#fff}" +
    ".da .da-s{min-height:0;font-size:14px;font-weight:700;color:var(--mint-dk,#047857)}.da .da-s:empty{display:none}" +
    ".da .da-n{margin:0;font-size:14px;color:var(--sub,#4E5968)}.da .da-n a{color:var(--pri-dk,#4F32C8);font-weight:700;text-decoration:underline;text-underline-offset:3px}" +
    ".da :focus-visible{outline:2.5px solid var(--pri-dk,#4F32C8);outline-offset:2px}.hp-plans:has(.da){align-items:start}";

  function track(where) { if (typeof window !== "undefined" && window.mriTrack) window.mriTrack("discord_click", { page: location.pathname, position: where }); }

  // 복사 — 브라우저가 막으면 false. 그때는 글을 눌러 직접 복사하라고 알려 준다
  function copy(doc, t) {
    function old() {
      var a = doc.createElement("textarea"), ok = false;
      a.value = t; a.setAttribute("readonly", ""); a.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      doc.body.appendChild(a); a.select(); a.setSelectionRange(0, t.length);
      try { ok = doc.execCommand("copy"); } catch (e) { ok = false; }
      a.remove(); return ok;
    }
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).then(function () { return true; }, old);
    return Promise.resolve(old());
  }

  var count = 0;
  function build(doc, name, hours, where) {
    function el(tag, cls, t) { var e = doc.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; }
    function btn(cls, t) { var b = el("button", cls, t); b.type = "button"; return b; }
    function out(cls, t, href) { var a = el("a", cls, t); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; }
    function step(title) { var li = el("li"); li.appendChild(el("b", "", title)); list.appendChild(li); return li; }
    var box = el("div", "da"), list = el("ol"), H = typeof window !== "undefined" && window.HOUR_PASS, all = H && H.onSale ? H.onSale() : [];
    box.id = "da" + (++count); box.setAttribute("role", "group"); box.setAttribute("aria-label", name + " 신청하는 순서");
    box.appendChild(el("p", "da-t", "이 순서대로 하면 돼요. 돈은 맨 나중이에요")); box.appendChild(list);

    var one = step("보낼 말 복사하기"), msg = el("p", "da-m"), did = el("p", "da-s");
    // 화면에서는 닉네임 괄호가 줄에서 갈라지지 않게 붙여 보여 준다. 복사되는 말은 message() 그대로다
    function show() { msg.textContent = message(name, hours).replace(/\( +\)/, function (g) { return g.replace(/ /g, "\u00a0"); }); }
    if (PRODUCTS[name].pass && !hours && all.length) {
      hours = all[0].hours;
      var pick = el("fieldset", "da-h"); pick.appendChild(el("legend", "", "몇 시간으로 할지 골라 주세요"));
      all.forEach(function (p) {
        var b = btn("", p.hours + "시간"); b.setAttribute("aria-pressed", String(p.hours === hours));
        b.addEventListener("click", function () {
          hours = p.hours; show(); reset();
          Array.prototype.forEach.call(pick.querySelectorAll("button"), function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        });
        pick.appendChild(b);
      });
      one.appendChild(pick);
    }
    show(); one.appendChild(msg);
    var row = el("div", "da-r"), c = btn("da-1", "보낼 말 복사"), go = out("da-b", "디스코드 열기", INVITE);
    function reset() { c.textContent = "보낼 말 복사"; did.textContent = ""; }
    did.setAttribute("role", "status");
    c.addEventListener("click", function () {
      copy(doc, message(name, hours)).then(function (ok) {
        c.textContent = ok ? "복사했어요" : "보낼 말 복사";
        did.textContent = ok ? "이제 「디스코드 열기」를 눌러 주세요" : "복사가 안 됐어요. 위 글을 길게 눌러 복사해 주세요";
      });
    });
    go.addEventListener("click", function () { track(where); });
    row.appendChild(c); row.appendChild(go); one.appendChild(row); one.appendChild(did);

    var two = step("원장에게 보내기"), idRow = el("div", "da-r"), ic = btn("", ID + " 아이디 복사"), said = el("p", "da-s");
    two.appendChild(el("p", "", sendText(name)));
    two.appendChild(el("p", "da-n", "디스코드의 「친구 추가하기」에 " + ID + "를 넣으면 나와요. 닉네임 칸은 채워서 보내 주세요"));
    said.setAttribute("role", "status");
    ic.addEventListener("click", function () {
      copy(doc, ID).then(function (ok) { reset(); said.textContent = ok ? "아이디를 복사했어요. 친구 추가한 다음 1번의 보낼 말을 다시 복사해 주세요" : "복사가 안 됐어요. " + ID + "라고 직접 써 주세요"; });
    });
    idRow.appendChild(ic); two.appendChild(idRow); two.appendChild(said);
    var join = el("p", "da-n", "디스코드가 처음이면 가입이 먼저예요. "); join.appendChild(out("", "디스코드 가입하기", JOIN)); two.appendChild(join);

    step("답장을 받고 결제하기").appendChild(el("p", "", "원장이 답장으로 안내해 드린 다음에 입금하거나 카드로 결제해요. 그 전에는 돈을 보내지 마세요"));
    return box;
  }

  function start(doc) {
    var css = doc.createElement("style"); css.textContent = CSS; doc.head.appendChild(css);
    Array.prototype.forEach.call(doc.querySelectorAll("a[data-discord-apply]"), function (a) { a.setAttribute("role", "button"); });
    function toggle(b) {
      var host = b.closest("[data-discord-host]") || b.parentNode, open = b.daBox;
      if (!open) {
        open = b.daBox = build(doc, b.getAttribute("data-discord-apply"), Number(b.getAttribute("data-hours")) || 0, b.getAttribute("data-where") || "apply");
        open.hidden = true; host.insertAdjacentElement("afterend", open); b.setAttribute("aria-controls", open.id);
      }
      open.hidden = !open.hidden; open.style.display = open.hidden ? "none" : "";
      b.setAttribute("aria-expanded", String(!open.hidden));
      if (!open.hidden && open.scrollIntoView) open.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
    doc.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-discord-apply]");
      if (!b || !PRODUCTS[b.getAttribute("data-discord-apply")]) return;
      e.preventDefault(); toggle(b);
    });
    doc.addEventListener("keydown", function (e) {
      var b = e.key === " " && e.target.closest && e.target.closest("a[data-discord-apply]");
      if (b) { e.preventDefault(); toggle(b); }
    });
  }
  return { ID: ID, INVITE: INVITE, PRODUCTS: PRODUCTS, message: message, sendText: sendText, build: build, start: start };
});
