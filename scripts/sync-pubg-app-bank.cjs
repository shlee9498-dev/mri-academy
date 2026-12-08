#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// pubg-app 공유 정본 → pubg-app.html 인라인 블록 동기화
//   · pubg-app-bank.js    (문항 · 교과서 · 매너 태그 · 커뮤니티 규칙)  → <script id="pubg-app-bank">
//   · pubg-app-visuals.js (공유 카드 명세 · 4대 맵 전술 미니맵 SVG)    → <script id="pubg-app-visuals">  (Phase 3)
//   · pubg-app-retention.js (30초 복기 요약 · 스파크라인 · 스트릭/배지)  → <script id="pubg-app-retention"> (Phase 4)
//   · pubg-app-growth.js  (7단계 온보딩 · 4주 성장 곡선 · Pro 페이월 · 퍼널) → <script id="pubg-app-growth">  (Item #61 Phase 6)
//   정적 사이트 허용 목록(site-files.txt)은 .js 파일을 올리지 않는다(서버 코드 유출 방지 규칙).
//   그래서 브라우저용 사본을 페이지 안 인라인 블록에 그대로 넣는다.
//   사용: node scripts/sync-pubg-app-bank.cjs          → HTML 갱신
//         node scripts/sync-pubg-app-bank.cjs --check  → 어긋나면 종료코드 1 (테스트가 같은 검사를 한다)
// ─────────────────────────────────────────────────────────────────────────────
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const HTML_FILE = path.join(ROOT, "pubg-app.html");
const CLOSE = "</script>";
const TARGETS = Object.freeze([
  Object.freeze({ file: "pubg-app-bank.js", open: '<script id="pubg-app-bank">' }),
  Object.freeze({ file: "pubg-app-visuals.js", open: '<script id="pubg-app-visuals">' }),
  Object.freeze({ file: "pubg-app-retention.js", open: '<script id="pubg-app-retention">' }),
  Object.freeze({ file: "pubg-app-growth.js", open: '<script id="pubg-app-growth">' }),
]);
const OPEN = TARGETS[0].open;

function note(file) {
  return `/* 자동 생성 — 정본은 ${file} · 고친 뒤 node scripts/sync-pubg-app-bank.cjs 실행 (직접 고치지 말 것) */`;
}

function normalize(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function targetFor(open) {
  return TARGETS.find((t) => t.open === open) || TARGETS[0];
}

function buildBlock(source, open = OPEN) {
  const t = targetFor(open);
  const src = normalize(source).trimEnd();
  if (src.includes("</script")) throw new Error(`${t.file} 안에 </script 가 있으면 인라인할 수 없다`);
  return `${t.open}\n${note(t.file)}\n${src}\n${CLOSE}`;
}

function extractBlock(html, open = OPEN) {
  const a = html.indexOf(open);
  if (a < 0) return null;
  const b = html.indexOf(CLOSE, a);
  if (b < 0) return null;
  return { start: a, end: b + CLOSE.length, text: html.slice(a, b + CLOSE.length) };
}

function syncHtml(html, source, open = OPEN) {
  const text = normalize(html);
  const block = buildBlock(source, open);
  const found = extractBlock(text, open);
  if (!found) throw new Error(`pubg-app.html 에 ${open} 블록이 없다`);
  return text.slice(0, found.start) + block + text.slice(found.end);
}

function isInSync(html, source, open = OPEN) {
  const found = extractBlock(normalize(html), open);
  return Boolean(found) && found.text === buildBlock(source, open);
}

function readSource(t) {
  return fs.readFileSync(path.join(ROOT, t.file), "utf8");
}

if (require.main === module) {
  let html = fs.readFileSync(HTML_FILE, "utf8");
  if (process.argv.includes("--check")) {
    const bad = TARGETS.filter((t) => !isInSync(html, readSource(t), t.open));
    if (bad.length) {
      console.error(`[sync-pubg-app-bank] pubg-app.html 인라인 사본이 ${bad.map((t) => t.file).join(", ")} 와 다르다 — node scripts/sync-pubg-app-bank.cjs 실행`);
      process.exit(1);
    }
    console.log(`[sync-pubg-app-bank] 일치 (${TARGETS.map((t) => t.file).join(" · ")})`);
  } else {
    for (const t of TARGETS) html = syncHtml(html, readSource(t), t.open);
    fs.writeFileSync(HTML_FILE, html);
    console.log("[sync-pubg-app-bank] pubg-app.html 갱신");
  }
}

module.exports = { buildBlock, extractBlock, syncHtml, isInSync, OPEN, TARGETS };
