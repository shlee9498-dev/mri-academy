// node scripts/set-group-numbers.cjs [--check] [파일 …] — 화면 · 공지 · 약관에 적힌 그룹 레슨 회차를 lesson-rules.js GROUP_P 와 맞춘다(계약 trainer-portal-api §9.91.5).
//   숫자는 lesson-rules.js 한 줄만 고치고 이것을 한 번 돌린다. 글은 그대로 두고 숫자만 바꾼다. 개인레슨 회차는 건드리지 않는다.
//   화면에 글로 남겨 두는 까닭: 약관과 공지는 스크립트가 안 돌아도, 이 파일 하나만 따로 올려도 맞아야 한다.
//   파일을 적으면 그 파일만(저장소 밖의 전체 문장 파일 · 약관 PR 의 terms.html) · --check 는 쓰지 않고 다른 곳만 알린다(다르면 1로 끝난다).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const R = require("../lesson-rules.js");
const ROOT = path.join(__dirname, "..");

// 「2시간 5회, 3시간 8회, 4시간 10회」 · 「2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회」 — 2 · 3 · 4시간이 이어진 글은 그룹 레슨뿐이다(개인레슨은 1시간 · 1시간 30분 · 2시간)
const LIST = /2시간( = | )\d+(회|P)(, | · )3시간\1\d+\2(?:\3)4시간\1\d+\2/g;
const ROW = /(그룹 레슨 ([234])시간<b>)\d+회(?=<\/b>)/g;
function rewrite(text, table = R.GROUP_P) {
  return text
    .replace(LIST, (_m, eq, unit, sep) => table.map((g) => `${g.min / 60}시간${eq}${g.games}${unit}`).join(sep))
    .replace(ROW, (_m, head, h) => `${head}${table.find((g) => g.min === h * 60).games}회`);
}
const count = (text) => (text.match(LIST) || []).length + (text.match(ROW) || []).length;
const siteFiles = () => [...fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.endsWith(".html")), "docs/trainer-portal-api.md"];

if (require.main === module) {
  const args = process.argv.slice(2), check = args.includes("--check"), named = args.filter((a) => a !== "--check");
  let off = 0;
  for (const f of named.length ? named.map((x) => path.resolve(x)) : siteFiles().map((x) => path.join(ROOT, x))) {
    const was = fs.readFileSync(f, "utf8"), now = rewrite(was);
    if (named.length || was !== now) console.log(`${was === now ? "그대로" : check ? "다름" : "고침"} · ${count(was)}곳 · ${path.relative(ROOT, f)}`);
    if (was !== now) { off++; if (!check) fs.writeFileSync(f, now); }
  }
  console.log(`그룹 레슨 ${R.groupText()} — ${off ? (check ? "다른 파일 " : "고친 파일 ") + off + "개" : "모두 맞음"}`);
  if (check && off) process.exitCode = 1;
}
module.exports = { rewrite, count, siteFiles };
