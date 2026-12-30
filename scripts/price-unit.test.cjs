"use strict";
// 레슨 수강권은 2027-01-02 부터 새로 팔지 않는다. 사는 화면에는 회차 상품이 없고, 이미 산 분이 보는 자리에는 쓰는 횟수가 그대로 남아 있어야 한다.
// (종전 시험은 「회차 가격 옆에 쓰는 횟수 한 줄」을 봤다 — 그 가격 카드가 없어졌다. 시간권 가격 옆 글은 hour-pass.test.cjs 가 본다)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const R = require("../lesson-rules.js");
const H = require("../hour-pass.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const PAGES = read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html"));
const noCode = (h) => h.replace(/<!--[\s\S]*?-->/g, " ").replace(/^\s*\/\/.*$/gm, "");
// 레슨 수강권 회차와 금액이 한 줄에 같이 있는가(지금 가격 · 예전 가격 모두)
const PRICE = /(?:10|20|30|100)\s*회[^\n]{0,80}?(?:55,000|105,000|150,000|480,000|45,000|90,000|140,000|420,000)\s*원/;

test("새로 파는 회차 상품이 어느 화면에도 없다 — 약관의 지난 가격 글만 남는다", () => {
  assert.deepEqual(PAGES.filter((p) => PRICE.test(noCode(read(p)).replace(/<[^>]+>/g, " "))), ["terms.html"]);
  for (const p of PAGES.filter((p) => p !== "terms.html")) {
    const h = noCode(read(p)).replace(H.COMBO_CANCEL_TEXT, "");   // 통합반에 든 직강 8회의 취소 규칙은 그대로 적는다
    assert.doesNotMatch(h, /직강 ?(?:8|16)회|레슨 바로 시작|1월 9일(?:부터| 결제분부터)[^\n<]{0,20}그룹/, p);
    assert.doesNotMatch(h, /[?&](?:amp;)?track=\d+p/i, p + " 예전 결제 주소");
  }
});

test("이미 산 분이 보는 글 — 첫 화면 접힌 칸 · 공지 · 새 약관 · 결제 결과에 쓰는 횟수가 남아 있다", () => {
  const index = read("index.html"), old = index.slice(index.indexOf('id="oldPass"'), index.indexOf("</details>", index.indexOf('id="oldPass"')));
  for (const w of [R.UNIT_NOTE, R.PERSONAL_USE, R.groupText("", ", "), "낸 만큼 그대로 받으세요", "남은 회차는 한 분씩 확인해서 알려 드려요", "본인이 좋다고 한 다음에만", "환불도 고를 수 있어요", "기간을 두지 않아요"]) assert.ok(old.includes(w), w);
  const h = read("payment-success.html");
  assert.ok(h.includes(`id="useNote" hidden>${R.UNIT_NOTE}<br>${R.PERSONAL_USE}</p>`));
  const isLesson = new RegExp(h.match(/useNote"\)\.hidden = !\/(.+?)\/\.test/)[1]);
  assert.ok(isLesson.test("레슨 10회 수강권 (첫날 진단 포함)") && !isLesson.test("1:1 정밀 레벨 테스트 (단품)") && !isLesson.test("주말 자유반 (월)"));
});

test("전에 산 회차를 몇 시간으로 바꾸는지는 적지 않는다", () => {
  for (const p of PAGES) assert.doesNotMatch(noCode(read(p)), /5회(?:를|는|가|당)? ?=? ?3시간/, p);
});

test("전에 걸어 둔 레슨 결제 주소는 결제창을 열지 않고 시간권 설명으로 간다", () => {
  const h = read("apply.html");
  const re = [...h.matchAll(/\/(\^\(\?:10\|20\|30\|100\)p\?\$)\/\.test\((\w)\)/g)];
  assert.deepEqual(re.map((m) => m[2]), ["p", "t"]);
  for (const s of ["10", "30", "100p"]) assert.ok(new RegExp(re[0][1]).test(s), s);
  for (const s of ["weekend", "combo", "1", "1000"]) assert.ok(!new RegExp(re[0][1]).test(s), s);
  assert.ok(h.includes('document.getElementById("hourPass").scrollIntoView'));
});

test("예전 규칙 글은 1월 9일 0시(한국)에 저절로 내려간다(앱과 다른 화면이 쓰는 함수)", () => {
  const els = [{ hidden: false }, { hidden: false }], doc = { querySelectorAll: (q) => (assert.equal(q, "[data-rule-old]"), els) };
  R.hideOld(doc, Date.parse("2027-01-08T23:59:59+09:00")); assert.ok(els.every((e) => e.hidden === false));
  R.hideOld(doc, Date.parse("2027-01-09T00:00:00+09:00")); assert.ok(els.every((e) => e.hidden === true));
});

test("이제 팔지 않는 상품 주소가 없다", () => {
  for (const id of ["EJYsVv", "QqZBnF", "F6HzYD", "9a5iRh", "Pyf4qp", "6HdzWn"]) for (const p of PAGES) assert.ok(!read(p).includes(id), `${p} ${id}`);
});
