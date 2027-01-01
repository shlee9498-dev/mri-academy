"use strict";
// 이어지는 화면의 공통 모양(site-look.css)이 첫 화면(index.html)의 색과 갈라지지 않게 한다
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const vars = (s) => Object.fromEntries([...s.slice(s.indexOf(":root{"), s.indexOf("}", s.indexOf(":root{"))).matchAll(/(--[\w-]+):([^;}]+)/g)].map((m) => [m[1], m[2].trim()]));
const CSS = read("site-look.css"), PAGES = read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html")).filter((p) => read(p).includes('href="site-look.css"'));

test("색은 첫 화면과 같다", () => {
  const a = vars(read("index.html")), b = vars(CSS), same = Object.keys(b).filter((k) => k in a);
  assert.ok(same.length >= 17, "견줄 색 " + same.length);
  for (const k of same) assert.equal(b[k], a[k], k);
});

test("이 파일을 쓰는 화면 — 옛 크림 색 · 옛 글꼴이 남지 않고, 글꼴 → 공통 모양 → 그 화면 모양 순서다", () => {
  assert.ok(PAGES.includes("apply.html"));
  for (const p of PAGES) {
    const h = read(p), css = h.indexOf('href="site-look.css"');
    assert.doesNotMatch(h, /#FBF6EF|#A4551C|#C2611C|#E6DACB|Wanted ?Sans|Saira|--gold/i, p);
    assert.ok(h.indexOf("pretendardvariable") > 0 && h.indexOf("pretendardvariable") < css, p + " 글꼴 먼저");
    if (h.includes("<style>")) assert.ok(css < h.indexOf("<style>"), p + " 공통 모양 먼저");
    assert.ok(h.includes('class="site-top"') && h.includes('class="site-foot"') && h.includes('class="krafton-notice"'), p + " 머리 · 맨 아래");
  }
});
