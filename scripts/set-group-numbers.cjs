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
const GROUP_STRAY = /([234])시간(?!\s*30분)(?:(?!시간)[^\n.?!,;·()]){0,20}?(\d+)\s*(회|P)/g;
const PERSONAL_STRAY = /(1시간\s*30분|[12]시간(?!\s*30분))(?:(?!시간)[^\n.?!,;·()]){0,15}?(\d+)\s*(회|P)/g;
const BLOCK_BREAK = /<\/(?:p|li|tr|div|h[1-6]|section|article|details|summary)>|<br\s*\/?>/gi;
function rewrite(text, table = R.GROUP_P) {
  return text
    .replace(LIST, (_m, eq, unit, sep) => table.map((g) => `${g.min / 60}시간${eq}${g.games}${unit}`).join(sep))
    .replace(ROW, (_m, head, h) => `${head}${table.find((g) => g.min === h * 60).games}회`);
}
// 정해진 모양 밖의 틀린 숫자까지 잡는다(jan2-group-numbers-check-report 5번):
//   · 한 줄에 「그룹」과 「3시간/4시간(개인 언급 없으면 2시간도) … N회/P」가 있는데 GROUP_P 와 다르면 잡는다(「옛 숫자」 설명 문장은 제외)
//   · 「개인레슨/개인 레슨」 뒤에 「1시간 · 1시간 30분 · 2시간 … N회/P」가 있는데 PERSONAL_P 와 다르면 잡는다
function stray(text, table = R.GROUP_P, personal = R.PERSONAL_P) {
  const out = [];
  const clean = String(text || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(BLOCK_BREAK, "\n")
    .replace(/<[^>]+>/g, " ");
  const wantGroup = new Map(table.map((g) => [g.min / 60, g.games]));
  const wantPersonal = new Map(personal.map((p) => [p.min, p.games]));
  for (const raw of clean.split(/\r?\n/)) {
    const line = raw.replace(/[^.\n]*옛 숫자[^.\n]*\.?/g, "");
    if (/그룹/.test(line)) {
      const hasPersonal = /개인/.test(line);
      for (const m of line.matchAll(GROUP_STRAY)) {
        const h = Number(m[1]), got = Number(m[2]), want = wantGroup.get(h);
        if (h === 2 && hasPersonal) continue;
        if (want != null && got !== want) out.push({ kind: "group", hours: h, got, want, text: m[0].trim() });
      }
    }
    if (/개인\s*레슨/.test(line)) {
      for (const seg of line.split(/(?<=[.!?])\s+/)) {
        const idx = seg.search(/개인\s*레슨/);
        if (idx < 0) continue;
        const tail = seg.slice(idx);
        const stop = tail.search(/그룹/);
        const part = stop >= 0 ? tail.slice(0, stop) : tail;
        for (const m of part.matchAll(PERSONAL_STRAY)) {
          const min = /30분/.test(m[1]) ? 90 : Number(m[1][0]) * 60;
          const got = Number(m[2]), want = wantPersonal.get(min);
          if (want != null && got !== want) out.push({ kind: "personal", min, got, want, text: m[0].trim() });
        }
      }
    }
  }
  return out;
}
const count = (text) => (text.match(LIST) || []).length + (text.match(ROW) || []).length;
const siteFiles = () => [...fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l.endsWith(".html")), "docs/trainer-portal-api.md"];

if (require.main === module) {
  const args = process.argv.slice(2), check = args.includes("--check"), named = args.filter((a) => a !== "--check");
  let off = 0;
  for (const f of named.length ? named.map((x) => path.resolve(x)) : siteFiles().map((x) => path.join(ROOT, x))) {
    const was = fs.readFileSync(f, "utf8"), now = rewrite(was), bad = stray(now);
    const diff = was !== now || bad.length > 0;
    if (named.length || diff) console.log(`${!diff ? "그대로" : check ? "다름" : was !== now ? "고침" : "틀린 문구"} · ${count(was)}곳${bad.length ? ` · 어긋난 문구 ${bad.length}곳(${bad.map((b) => `${b.text}→${b.want}`).join(", ")})` : ""} · ${path.relative(ROOT, f)}`);
    if (was !== now) { off++; if (!check) fs.writeFileSync(f, now); }
    else if (bad.length) off++;
  }
  console.log(`그룹 레슨 ${R.groupText()} — ${off ? (check ? "다른 파일 " : "고친 파일 ") + off + "개" : "모두 맞음"}`);
  if (check && off) process.exitCode = 1;
}
module.exports = { rewrite, count, stray, siteFiles };
