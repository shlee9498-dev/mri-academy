"use strict";
// 이무리 원장 시간권 — hour-pass.js 한 곳의 값과 글이 첫 화면 · 신청서 · 공지 · 약관에 그대로 나가는가(오너 2026-12-30)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const H = require("../hour-pass.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const SRC = read("hour-pass.js"), INDEX = read("index.html"), APPLY = read("apply.html"), TERMS = read("terms.html");
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const NOTICE = TERMS.slice(TERMS.indexOf('id="notice"'), TERMS.indexOf("</section>", TERMS.indexOf('id="notice"')));
const NEXT = TERMS.slice(TERMS.indexOf('id="terms-next"'), TERMS.indexOf("</details>", TERMS.indexOf('id="terms-next"')));

// 표를 바꾼 판을 하나 더 읽는다 — 비워 둔 값이 어디에도 안 보이는지 본다
const withPasses = (rows) => withSource((s) => s.replace(/var PASSES = \[[\s\S]*?\];/, "var PASSES = " + JSON.stringify(rows) + ";"));
const CLOSED = withSource((s) => s.replace("var SALE_OPEN = true;", "var SALE_OPEN = false;"));
const PAGES = read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html"));
function withSource(change) {
  const box = { module: { exports: {} } }, src = change(SRC);
  assert.notEqual(src, SRC, "바꿀 줄을 찾지 못했다");
  vm.runInNewContext(src, box);
  return box.module.exports;
}
// fill 이 쓰는 만큼만 흉내 낸 화면
function fakeDoc(attrs) {
  const node = (tag) => ({ tag, kids: [], a: {}, className: "", _t: "", appendChild(k) { this.kids.push(k); return k; }, setAttribute(k, v) { this.a[k] = String(v); }, getAttribute(k) { return this.a[k]; },
    set textContent(v) { this._t = v; this.kids = []; }, get textContent() { return this._t + this.kids.map((k) => k.textContent).join(" "); } });
  const els = attrs.map(([k, v]) => { const n = node("x"); n.a[k] = v || ""; n._t = "처음 글"; return n; });
  return { els, createElement: node, createTextNode: (t) => ({ textContent: t }), querySelectorAll: (q) => els.filter((e) => q.slice(1, -1) in e.a) };
}

test("시간과 값 — 오너가 정한 표 그대로", () => {
  assert.deepEqual(H.PASSES.map((p) => [p.hours, p.won, p.offAir]), [[8, 99000, 150000], [24, 290000, 440000], [48, 550000, 830000]]);
  assert.equal(H.MONTHS, 6);
  assert.equal(H.fromText(), "8시간 99,000원부터");
  assert.equal(H.listText(), "8시간 99,000원, 24시간 290,000원, 48시간 550,000원");
  assert.equal(H.offAirText(), "8시간 150,000원, 24시간 440,000원, 48시간 830,000원");
  assert.deepEqual(H.PASSES.map(H.personalText), ["개인레슨 2번을 받고 남는 2시간은 직강에 써요", "개인레슨만 하면 8번이에요", "개인레슨만 하면 16번이에요"]);
});

test("서버 표와 같다 — 시간 · 값 · 개인레슨 글 · 이용 기간", async (t) => {
  const { HOUR_PASS_TABLE } = await import("../config/payments.js");
  if (!HOUR_PASS_TABLE) return t.skip("서버 가지가 아직 합쳐지지 않았다");
  assert.deepEqual(H.PASSES.map((p) => [p.hours, p.won, p.offAir]), HOUR_PASS_TABLE.map((p) => [p.hours, p.won, p.wonOff]));
  const C = require("../course-hours.cjs");
  assert.deepEqual([C.PERSONAL_TEXT, C.PASS_MONTHS, C.HOURS_PER_UNIT * C.PERSONAL_UNITS], [H.PERSONAL_TEXT, H.MONTHS, H.PERSONAL_HOURS]);
});

test("값을 비우면 그 줄은 어디에도 보이지 않는다", () => {
  const h = withPasses([{ hours: 8, won: null, offAir: 1 }, { hours: 24, won: 290000, offAir: null, card: "x" }]);
  assert.equal(h.listText(), "24시간 290,000원");
  assert.equal(h.offAirText(), "");
  const doc = fakeDoc([["data-hp-cards"], ["data-hp-rows"], ["data-hp", "from"]]);
  h.fill(doc);
  const all = doc.els.map((e) => e.textContent).join(" ");
  assert.doesNotMatch(all, /8시간 |null|undefined|안 나가면/);
  assert.equal(doc.els[0].kids.length, 1);
  const none = fakeDoc([["data-hp", "from"]]);
  withPasses([]).fill(none);
  assert.equal(none.els[0].textContent, "처음 글", "팔 것이 없으면 처음 글이 남는다");
});

test("개인레슨 글은 오너가 정한 글자 그대로 — 첫 화면 · 신청서 · 공지에 접히지 않고 보인다", () => {
  assert.equal(H.PERSONAL_TEXT, "개인레슨은 혼자 집중해서 봐 드리는 수업이라 1회에 3시간이 빠져요. 수업은 보통 1시간이고, 덜 풀린 문제가 있으면 1시간 반까지 봐 드려요");
  for (const [n, h] of [["index", INDEX], ["apply", APPLY], ["notice", NOTICE]]) {
    const open = h.replace(/<details(?![^>]*\sopen)[\s\S]*?<\/details>/g, "");
    assert.ok(open.includes(`data-hp="personal">${H.PERSONAL_TEXT}<`), n);
    assert.ok(open.includes("data-hp-terms") && open.includes("data-hp-cancel"), n + " 조건과 취소 규칙");
  }
});

test("가격 옆 조건 — 방송 값 · 들은 만큼 · 이용 기간 · 환불을 모두 적는다", () => {
  const t = H.terms().join(" ");
  for (const w of ["방송과 유튜브", "들은 만큼만 빠져요", "결제한 날부터 6개월", "30일 전과 7일 전에 유비서", ...H.REFUND_TEXT]) assert.ok(t.includes(w), w);
  assert.doesNotMatch(t, /위약금은 없어요|수수료/);
});

test("새 환불 규칙 — 7일 안 전부, 그 뒤 10%, 0원 아래로는 안 내려간다", () => {
  assert.equal(H.refundWon(290000, 24, 0, 7), 290000);
  assert.equal(H.refundWon(290000, 24, 6, 7), 217500);
  assert.equal(H.refundWon(290000, 24, 6, 8), 188500);
  assert.equal(H.refundWon(99000, 8, 6, 8), 14850);
  assert.equal(H.refundWon(99000, 8, 8, 8), 0);
  assert.equal(H.refundExample(), "보기: 24시간을 290,000원에 사서 6시간을 쓰고 7일이 지났으면 290,000 - 72,500 - 29,000 = 188,500원을 돌려드려요");
  for (const [n, h] of [["첫 화면", INDEX], ["공지", NOTICE]]) assert.ok(h.includes(`data-hp="refundex">${H.refundExample()}<`), n);
  const law = text(NEXT);
  for (const w of ["결제한 날부터 7일 이내: 쓰지 않은 시간의 값 전액 · 위약금 없음", "결제 금액 − 쓴 시간의 값 − 결제 금액의 10%(위약금)", "계산한 금액이 0원보다 작으면 0원으로 합니다", "카드 결제와 계좌이체의 기준이 같고", "이용 기간이 끝나면 남은 시간은 환불하지 않습니다", "회사가 수업을 그만두게 되면 이용 기간 안에 남은 시간의 값을 10%를 빼지 않고 전액 환불합니다", "끝나기 30일 전과 7일 전에"]) assert.ok(law.includes(w), w);
});

test("새 규칙은 1월 2일부터 새로 산 시간권만 — 전에 산 분의 위약금 없음은 그대로이고, 뺀 말은 어디에도 없다", () => {
  const law = text(NEXT);
  assert.equal(H.PASS_FROM, "2027-01-02");
  assert.ok(law.includes("2027년 1월 2일부터 새로 결제한 시간권에는 오른쪽 칸을, 그 밖의 회차와 시간에는 왼쪽 칸을 적용합니다"));
  assert.ok(law.includes("그 전에 결제한 회차, 무료로 드린 회차, 그 회차를 바꾼 시간, 결제한 날을 알 수 없는 회차에는 전과 같이 위약금, 이용 기간의 추가, 경고, 직강 불참 차감이 없습니다"));
  assert.match(NEXT, /<td>레슨 수강권\(전에 결제한 회차\)<\/td><td><b>남은 회차 × 회당 단가 · 위약금 없음/);
  assert.ok(NOTICE.includes("남은 회차 × 회당 단가로 돌려드리고 위약금은 없어요"));
  assert.ok(INDEX.slice(INDEX.indexOf('id="oldPass"')).includes("위약금은 없"));
  for (const f of PAGES) {
    const h = f === "terms.html" ? NOTICE + NEXT : read(f);
    assert.doesNotMatch(h, /24,750|카드 수수료|남은 시간 × 1시간 값/, f);
    assert.doesNotMatch(h, /1월 9일 결제분|레벨 ?테스트 먼저|2027년 1월 9일부터 새로 결제|1월 9일부터 신청/, f + " 옛 1월 9일 시간권 규칙");
  }
});

test("판매 스위치 하나 — 1월 2일부터 켜고, 꺼 두면 신청 단추와 카드 단추가 없고 기다리는 글만 보인다", () => {
  assert.equal(H.SALE_OPEN, true, "1월 2일부터 바로 연다");
  assert.equal(H.SALE_WAIT, "1월 2일부터 신청할 수 있어요");
  assert.doesNotMatch(SRC, /new Date|Date\.now/, "날짜로 저절로 켜지지 않는다");
  const run = (h) => { const d = fakeDoc([["data-hp-cards"], ["data-hp", "applyhow"], ["data-hp", "salewait"]]), root = {}; d.documentElement = { setAttribute: (k, v) => { root[k] = v; } }; h.fill(d); return { d, root }; };
  const off = run(CLOSED), on = run(H);
  assert.deepEqual([off.root["data-hour-sale"], on.root["data-hour-sale"]], ["off", "on"]);
  assert.equal(off.d.els[1].textContent, H.SALE_WAIT);
  assert.equal(on.d.els[1].textContent, "디스코드로 신청해요");
  assert.doesNotMatch(off.d.els[0].textContent, /결제하기/);
  // 화면 — 스크립트를 못 읽어도 닫힌 채다
  for (const [n, h] of [["첫 화면", INDEX], ["신청서", APPLY]]) {
    assert.ok(h.includes('html:not([data-hour-sale="on"]) .sale-on{display:none') , n + " 닫는 규칙");
    assert.ok(h.includes(`data-hp="salewait">${H.SALE_WAIT}<`), n + " 기다리는 글");
  }
});

test("취소할 수 있는 때 — 결제한 날로 나눈 표가 공지와 새 약관에 똑같이 있다", () => {
  assert.deepEqual(Object.values(H.CANCEL).map((c) => [c.before, c.after]), [["시작 1시간 전까지", "시작 3시간 전까지"], ["시작 3시간 전까지", "전날 밤 9시 정각까지"], ["시작 3시간 전까지", "시작 3시간 전까지"]]);
  for (const [n, h] of [["공지", NOTICE], ["새 약관", NEXT]]) for (const c of Object.values(H.CANCEL)) assert.ok(text(h).includes(`${c.name} ${c.before} ${c.after}`), `${n} ${c.name}`);
  assert.ok(text(NOTICE).includes("오른쪽 칸은 1월 2일부터 시간권을 새로 산 분만이에요"));
  for (const w of ["결제한 날을 알 수 없으면 왼쪽 칸", "전에 결제한 직강 회차로 개인레슨을 예약한 경우에도 왼쪽 칸"]) assert.ok(text(NEXT).includes(w), w);
  // 새로 사는 분에게는 새 규칙만, 전에 산 분에게는 전 규칙만 보인다
  const now = H.CANCEL_TEXT.join(" ");
  assert.ok(now.includes("전날 밤 9시 정각까지") && now.includes("직강은 시작 3시간 전까지") && !now.includes("개인레슨은 시작 3시간 전까지") && !now.includes("직강은 시작 1시간 전까지"));
  assert.ok(now.includes("예약하면 취소해도 돌려받을 수 없어요") && now.includes("우리 쪽 사정으로 취소하면 언제든 모두 돌려드리고 경고도 없어요"));
  assert.ok(NOTICE.includes("늦게 취소하면 많아도 1시간 48분까지만 빠져요") && text(NEXT).includes("1시간 48분을 넘겨 차감하지 않습니다"));
  assert.ok(INDEX.slice(INDEX.indexOf('id="oldPass"')).includes(`data-hp="cancelbefore">${H.CANCEL_BEFORE_TEXT}<`));
});

test("통합반의 직강 8회와 전에 산 분의 불참 — 공지 · 새 약관 · 신청 화면에 적는다", () => {
  assert.equal(H.COMBO_CANCEL_TEXT, "통합반에 든 직강 8회는 시작 1시간 전까지 취소하면 안 빠져요. 경고도 없고, 안 오셔도 안 빠져요");
  for (const [n, h] of [["공지", NOTICE], ["신청", APPLY]]) assert.ok(h.includes(`data-hp="combo">${H.COMBO_CANCEL_TEXT}<`), n);
  assert.ok(NOTICE.includes(`data-hp="noshowbefore">${H.NOSHOW_BEFORE_TEXT}<`));
  assert.ok(text(NEXT).includes("통합반에 포함된 직강 8회는 결제한 날과 관계없이 시작 1시간 전까지 취소하면 차감하지 않습니다"));
  assert.ok(text(NEXT).includes("직강을 예약하고 참여하지 않아도 회차를 차감하지 않으며 경고도 기록하지 않습니다. 회차를 시간으로 바꾼 뒤에도 같습니다"));
});

test("직강을 늦게 취소하거나 안 온 때 — 경고 3번이면 1시간, 1시간도 안 남으면 바로 1시간 · 지각은 1시간 단위", () => {
  assert.ok(NEXT.includes(`<li data-hp="teamlatelaw">${H.TEAM_LATE.law}</li>`), "약관에 글자 그대로 적혀 있다");
  assert.ok(NEXT.includes("늦게 참여해도 1시간 단위로 차감합니다."), "약관 직강 지각 1시간 단위");
  for (const w of ["경고 1번", "경고가 3번이 되면 1시간이 빠지고", "바로 1시간이 빠져요", "늦게 오셔도 1시간 단위로 빠져요"]) assert.ok(H.CANCEL_TEXT.join(" ").includes(w), w);
  const d = fakeDoc([["data-hp-cancel"]]); H.fill(d);
  assert.deepEqual(d.els[0].kids.map((k) => k.textContent), [...H.CANCEL_TEXT]);
  assert.equal(H.CANCEL_TEXT.length, 6);
});

test("안 나가는 값 숨기기 — 한 곳을 끄면 값이 모두 빠지고 물어보라는 글만 남는다", () => {
  const h = withSource((s) => s.replace("var SHOW_OFF_AIR = " + H.SHOW_OFF_AIR, "var SHOW_OFF_AIR = false").concat("\n"));
  assert.equal(h.OFF_AIR_ASK, "방송과 유튜브에 안 나가고 싶으면 값이 달라요. 결제하기 전에 디스코드로 말해 주세요");
  const d = fakeDoc([["data-hp-cards"], ["data-hp-rows"], ["data-hp-terms"], ["data-hp", "offair"]]);
  h.fill(d);
  const all = d.els.map((e) => e.textContent).join(" ");
  assert.doesNotMatch(all, /150,000|440,000|830,000/);
  assert.ok(all.includes("99,000원") && all.includes(h.OFF_AIR_ASK));
  for (const [n, p] of [["index", INDEX], ["apply", APPLY], ["terms", NOTICE + NEXT]]) assert.doesNotMatch(p, /440,000|830,000/, n + " 에 값을 따로 적지 않는다");
});

test("조건은 직강에만 — 전에 산 분의 예외도 적는다", () => {
  for (const h of [INDEX, NOTICE]) assert.ok(h.includes(`data-hp="before">${H.BEFORE_TEXT}<`));
  const li = APPLY.slice(APPLY.indexOf('id="hourPass"'), APPLY.indexOf("</li>\n          <li><b>스쿼드", APPLY.indexOf('id="hourPass"')));
  assert.doesNotMatch(li, /크리스탈|220|50판/);
});

test("카드 단추 — 그로블 상품 셋이 새 시간권 카드에만 붙고, 스위치가 켜져 있으며, 동의해야 넘어간다", () => {
  assert.deepEqual(H.PASSES.map((p) => [p.hours, p.card]), [[8, "gD3mTv"], [24, "9tTaRh"], [48, "fKprge"]]);
  const shut = fakeDoc([["data-hp-cards"]]); CLOSED.fill(shut);
  assert.doesNotMatch(shut.els[0].textContent, /결제하기/, "꺼 두면 단추를 만들지 않는다");
  const doc = fakeDoc([["data-hp-cards"]]);
  H.fill(doc);
  const links = doc.els[0].kids.map((c) => c.kids.at(-1).kids[1]);
  assert.deepEqual(links.map((a) => [a.textContent, a.href]), [["8시간 카드로 결제하기", "https://groble.im/products/gD3mTv"], ["24시간 카드로 결제하기", "https://groble.im/products/9tTaRh"], ["48시간 카드로 결제하기", "https://groble.im/products/fKprge"]]);
  assert.ok(doc.els[0].kids.every((c) => c.kids.at(-1).className.includes("sale-on")));
  // 값이 보이는 칸마다 할 일이 있다 — 팔기 전에는 기다리는 글, 판 뒤에는 고른 시간이 들어간 디스코드 신청
  assert.deepEqual(shut.els[0].kids.map((c) => c.kids.at(-1).textContent), [H.SALE_WAIT, H.SALE_WAIT, H.SALE_WAIT]);
  assert.deepEqual(doc.els[0].kids.map((c) => { const b = c.kids.at(-1).kids[0]; return [b.textContent, b.a["data-discord-apply"], b.a["data-hours"]]; }), [["디스코드로 신청하기", "직강", "8"], ["디스코드로 신청하기", "직강", "24"], ["디스코드로 신청하기", "직강", "48"]]);
  for (const p of read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html"))) for (const x of H.PASSES) assert.ok(!read(p).includes(x.card), `${p} 에 상품 주소를 따로 적지 않는다`);
  assert.doesNotMatch(INDEX, /data-lesson-card/, "스위치는 하나뿐이다");
  assert.match(INDEX, /<p class="bgn-note sale-on">카드로 결제할 분도 디스코드로 먼저 신청하고, 답장을 받은 다음에 결제해 주세요<\/p>/, "카드 단추 바로 아래에서 순서를 알린다");
  // 동의 칸 — 체크하지 않으면 막고, 체크하면 그대로 간다
  const i = INDEX.indexOf('document.addEventListener("click", function (e) {\n  var a = e.target.closest'), code = INDEX.slice(i, INDEX.indexOf("\n});", i) + 4);
  let on; const wrap = { classList: { add() { wrap.need = true; } } }, box = { checked: false, closest: () => wrap, focus() { box.focused = true; } };
  vm.runInNewContext(code, { document: { addEventListener: (_t, f) => { on = f; }, getElementById: (id) => (assert.equal(id, "hpAgree"), box) } });
  const click = (hit) => { let stopped = false; on({ target: { closest: () => (hit ? {} : null) }, preventDefault() { stopped = true; } }); return stopped; };
  assert.deepEqual([click(true), wrap.need, box.focused], [true, true, true]);
  assert.equal(click(false), false, "다른 곳을 누르면 막지 않는다");
  box.checked = true;
  assert.equal(click(true), false);
});

test("이 파일이 사이트에 실리고, 값을 적는 화면이 모두 읽는다", () => {
  assert.ok(read("site-files.txt").split("\n").includes("hour-pass.js"));
  for (const p of ["index.html", "apply.html", "terms.html", "scan.html", "yubi-test.html", "lesson-schedule.html"]) assert.match(read(p), /<script src="\/?hour-pass\.js"><\/script>/, p);
});
