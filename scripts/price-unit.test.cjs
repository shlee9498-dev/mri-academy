"use strict";
// 레슨 수강권 가격이 보이는 화면에는 「개인레슨 1시간에 5회 …」가 같이 보인다(총무 2026-12-30).
// 「10회」만 보면 수업을 열 번 받는 줄 알기 때문이다. 접힌 칸(details) · 숨긴 칸에만 있으면 없는 것으로 친다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const R = require("../lesson-rules.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const count = (s, w) => s.split(w).length - 1;

// 레슨 수강권 회차와 금액이 한 줄에 같이 있는가(지금 가격 · 예전 가격 모두)
const PRICE = /(?:10|20|30|100)\s*회[^\n]{0,80}?(?:55,000|105,000|150,000|480,000|45,000|90,000|140,000|420,000)\s*원/;
const noCode = (h) => h.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ");
// 처음부터 보이는 글만 — 접힌 칸(details) · hidden 이 붙은 줄은 뺀다
const shown = (h) => noCode(h).replace(/<details(?![^>]*\sopen)[\s\S]*?<\/details>/g, "").replace(/<(p|b|span|small|div)\b[^>]*\shidden(?=[\s>])[^>]*>[^<]*(?:<b>[^<]*<\/b>[^<]*)?<\/\1>/g, "");
const PAGES = read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html"));
const priced = PAGES.filter((p) => PRICE.test(read(p).replace(/<[^>]+>/g, " ")));

test("가격이 있는 화면을 빠짐없이 찾는다", () => {
  for (const p of ["index.html", "apply.html", "terms.html", "yubi-test.html"]) assert.ok(priced.includes(p), p);
});

test("가격이 있는 화면마다 쓰는 횟수 한 줄이 접히지 않고 보인다", () => {
  for (const p of priced) {
    const h = read(p);
    // 유비서 테스트의 결과 카드는 화면 코드가 그린다 — 같은 카드의 설명 글에 있어야 한다
    if (p === "yubi-test.html") { assert.match(h, new RegExp(`desc: "[^"]*55,000원[^"]*${R.PERSONAL_USE}`), p); continue; }
    assert.ok(shown(h).includes(R.PERSONAL_USE), `${p} — 「${R.PERSONAL_USE}」가 보이는 자리에 없다`);
  }
});

// 「1회 = 수업 한 번」으로 읽히지 않게 — 가격 가까이에 한 번, 접히지 않은 채로. 카드마다 되풀이하지 않는다.
test("1회가 수업 시간에 따라 빠지는 단위라는 말이 가격 가까이에 한 번 보인다", () => {
  const near = { "index.html": ['id="planH"', '<div class="pl first">'], "apply.html": ['aria-label="신청 방식"', "<h2>결제 안내</h2>"], "terms.html": ['id="notice"', "</section>"] };
  for (const [p, [from, to]] of Object.entries(near)) {
    const h = read(p), part = h.slice(h.indexOf(from), h.indexOf(to, h.indexOf(from)));
    assert.equal(count(shown(part), R.UNIT_NOTE), 1, p);
  }
  const index = read("index.html");
  assert.match(index, /<div class="rule"><b class="unit-note">[^\n]*<\/div>\n<div class="plans">/, "가격 카드 바로 위");
  assert.ok(!index.slice(index.indexOf('<div class="plans">'), index.indexOf("추가 구매")).includes(R.UNIT_NOTE), "카드마다 되풀이하지 않는다");
  assert.equal(count(read("apply.html"), `<p class="unit-note" data-use hidden>${R.UNIT_NOTE}</p>`), 2, "결제창 · 입금 안내");
  assert.ok(read("payment-success.html").includes(R.UNIT_NOTE) && read("yubi-test.html").includes(R.UNIT_NOTE));
});

test("이 줄을 숨기거나 접는 모양이 없다(휴대폰 포함)", () => {
  for (const p of priced) {
    const css = (read(p).match(/<style\b[\s\S]*?<\/style>/g) || []).join("\n");
    for (const m of css.matchAll(/([^{}]*\.(?:per-use|unit-note)[^{}]*)\{([^}]*)\}/g))
      assert.doesNotMatch(m[2], /display\s*:\s*none|visibility\s*:\s*hidden|line-clamp|text-overflow|max-height|font-size\s*:\s*(?:0|[1-9]|1[01])px/, `${p} ${m[1].trim()}`);
  }
});

test("첫 화면 — 개인레슨 카드 · 고르기 결과 · 가격 머리에 있고 회차마다 시간을 적는다", () => {
  const h = read("index.html");
  const door = h.slice(h.indexOf('data-tab-open="lesson"><span class="pic">'), h.indexOf('data-tab-open="direct"><span class="pic">'));
  assert.ok(door.includes("10회 55,000원부터") && door.includes(R.PERSONAL_USE), "첫 화면 개인레슨");
  assert.match(h, new RegExp(`personal: \\{[^}]*55,000원부터[^}]*note: "${R.PERSONAL_USE}"`), "고르기 결과");
  const top = h.slice(h.indexOf('id="planH"'), h.indexOf('<div class="plans">'));
  assert.ok(top.includes(R.PERSONAL_USE), "가격 머리");
  for (const [n, won] of [[10, "55,000"], [20, "105,000"], [30, "150,000"], [100, "480,000"]])
    assert.ok(h.includes(`<b>레슨 ${n}회 수강권</b>개인레슨 ${n / 5}시간</span><span class="won">${won}원</span>`), `${n}회 = 개인레슨 ${n / 5}시간`);
});

test("신청서 — 고르는 자리에는 늘 보이고, 수강권을 고르면 금액 옆 · 결제창 · 입금 안내에도 뜬다", () => {
  const h = read("apply.html");
  const pick = h.slice(h.indexOf('aria-label="신청 방식"'), h.indexOf("<h2>결제 안내</h2>"));
  assert.ok(shown(pick).includes(`<p class="per-use">${R.PERSONAL_USE}</p>`), "신청 방식 아래");
  assert.equal(count(h, `<p class="per-use" data-use hidden>${R.PERSONAL_USE}</p>`), 3, "금액 옆 · 결제창 · 입금 안내");
  assert.equal(count(h, "setUse("), 4, "만든 곳 1 + 부르는 곳 3");
  const fn = new Function("document", h.slice(h.indexOf("function setUse("), h.indexOf("\n}", h.indexOf("function setUse(")) + 2) + "\nreturn setUse;");
  const els = [{}, {}, {}], setUse = fn({ querySelectorAll: () => els });
  for (const m of h.matchAll(/name="applyType" value="([^"]+)"/g)) { setUse(m[1]); assert.ok(els.every((e) => e.hidden === !m[1].startsWith("레슨 ")), m[1]); }
});

test("결제 결과 화면 — 레슨 수강권이면 같이 보인다", () => {
  const h = read("payment-success.html");
  assert.ok(h.includes(`id="useNote" hidden>${R.UNIT_NOTE}<br>${R.PERSONAL_USE}</p>`));
  const re = h.match(/useNote"\)\.hidden = !(\/.+?\/)\.test/)[1];
  const isLesson = new RegExp(re.slice(1, -1));
  assert.ok(isLesson.test("레슨 10회 수강권 (첫날 진단 포함)") && !isLesson.test("1:1 정밀 레벨 테스트 (단품)") && !isLesson.test("주말 자유반 (월)"));
});

test("그룹 레슨 — 신청 화면 · 가격 화면에 두 경우의 횟수가 규칙 파일과 같게 적혀 있다", () => {
  const list = R.GROUP_P.map((g) => `${g.min / 60}시간 ${g.games}회`).join(", ");
  for (const p of ["index.html", "apply.html"]) {
    const h = shown(read(p));
    assert.ok(h.includes(`${R.FROM_TEXT} 그룹 레슨은 ${list}를 써요`), p + " 1월 9일부터");
    assert.ok(h.includes(`${R.md(R.LAST_OLD_DAY)}까지 결제하면 그룹 레슨은 1판에 1회예요. ${list}를 넘지 않아요`), p + " 1월 8일까지");
  }
});

test("예전 규칙 글은 1월 9일 0시(한국)에 저절로 내려간다", () => {
  const els = [{ hidden: false }, { hidden: false }], doc = { querySelectorAll: (q) => (assert.equal(q, "[data-rule-old]"), els) };
  R.hideOld(doc, Date.parse("2027-01-08T23:59:59+09:00")); assert.ok(els.every((e) => e.hidden === false));
  R.hideOld(doc, Date.parse("2027-01-09T00:00:00+09:00")); assert.ok(els.every((e) => e.hidden === true));
  for (const p of ["index.html", "apply.html"]) {
    const h = read(p);
    assert.ok(h.includes('<script src="lesson-rules.js"></script>') && h.includes("LESSON_RULES.hideOld(document)"), p);
    assert.ok(h.includes("[data-rule-old][hidden]{display:none!important}"), p + " 숨김이 모양에 지지 않는다");
    // 「처음이어도 바로 시작」은 예전 규칙 줄에만 있다
    for (const m of h.matchAll(/처음이어도 바로 시작/g)) assert.match(h.slice(h.lastIndexOf("<", m.index), m.index), /data-rule-old/, p);
    assert.doesNotMatch(h.replace("레벨 테스트 없이 바로 시작해요(첫 숙제가 테스트를 대신해요)", ""), /레벨 ?테스트 없이 (?:바로|처음부터|개인레슨|「?레슨 수강권)/, p);
  }
});

test("카드 버튼 — 처음 값은 꺼짐이고 켜도 100회에는 없다", () => {
  const h = read("index.html");
  assert.match(h, /<main id="top"[^>]*data-lesson-card="off"/);
  assert.ok(h.includes('main:not([data-lesson-card="on"]) .card-buy,main[data-lesson-card="on"] .card-off{display:none}'));
  assert.equal(count(h, '<div class="pl-acts card-buy">'), 3);
  const c100 = h.slice(h.indexOf("<b>레슨 100회 수강권</b>"), h.indexOf("추가 구매"));
  assert.ok(!c100.slice(0, c100.indexOf("</div></div>")).includes("groble"));
  assert.ok(h.includes("<b>100회 수강권과 멤버십 할인</b>은 계좌이체로만 받아요"));
  for (const id of ["EJYsVv", "QqZBnF", "F6HzYD", "9a5iRh", "Pyf4qp", "6HdzWn"]) for (const p of PAGES) assert.ok(!read(p).includes(id), `${p} ${id}`);
});
