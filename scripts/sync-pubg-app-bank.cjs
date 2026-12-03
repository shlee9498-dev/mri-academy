#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// pubg-app-bank.js(문항 · 교과서 · 매너 태그 · 커뮤니티 규칙 정본) → pubg-app.html 인라인 블록 동기화
//   정적 사이트 허용 목록(site-files.txt)은 .js 파일을 올리지 않는다(서버 코드 유출 방지 규칙).
//   그래서 브라우저용 사본을 페이지 안 <script id="pubg-app-bank"> 블록에 그대로 넣는다.
//   사용: node scripts/sync-pubg-app-bank.cjs          → HTML 갱신
//         node scripts/sync-pubg-app-bank.cjs --check  → 어긋나면 종료코드 1 (테스트가 같은 검사를 한다)
// ─────────────────────────────────────────────────────────────────────────────
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK_FILE = path.join(ROOT, "pubg-app-bank.js");
const HTML_FILE = path.join(ROOT, "pubg-app.html");
const OPEN = '<script id="pubg-app-bank">';
const CLOSE = "</script>";
const NOTE = "/* 자동 생성 — 정본은 pubg-app-bank.js · 고친 뒤 node scripts/sync-pubg-app-bank.cjs 실행 (직접 고치지 말 것) */";

function normalize(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function buildBlock(bankSource) {
  const src = normalize(bankSource).trimEnd();
  if (src.includes("</script")) throw new Error("pubg-app-bank.js 안에 </script 가 있으면 인라인할 수 없다");
  return `${OPEN}\n${NOTE}\n${src}\n${CLOSE}`;
}

function extractBlock(html) {
  const a = html.indexOf(OPEN);
  if (a < 0) return null;
  const b = html.indexOf(CLOSE, a);
  if (b < 0) return null;
  return { start: a, end: b + CLOSE.length, text: html.slice(a, b + CLOSE.length) };
}

function syncHtml(html, bankSource) {
  const text = normalize(html);
  const block = buildBlock(bankSource);
  const found = extractBlock(text);
  if (!found) throw new Error(`pubg-app.html 에 ${OPEN} 블록이 없다`);
  return text.slice(0, found.start) + block + text.slice(found.end);
}

function isInSync(html, bankSource) {
  const found = extractBlock(normalize(html));
  return Boolean(found) && found.text === buildBlock(bankSource);
}

if (require.main === module) {
  const bank = fs.readFileSync(BANK_FILE, "utf8");
  const html = fs.readFileSync(HTML_FILE, "utf8");
  if (process.argv.includes("--check")) {
    if (!isInSync(html, bank)) {
      console.error("[sync-pubg-app-bank] pubg-app.html 인라인 뱅크가 pubg-app-bank.js 와 다르다 — node scripts/sync-pubg-app-bank.cjs 실행");
      process.exit(1);
    }
    console.log("[sync-pubg-app-bank] 일치");
  } else {
    fs.writeFileSync(HTML_FILE, syncHtml(html, bank));
    console.log("[sync-pubg-app-bank] pubg-app.html 갱신");
  }
}

module.exports = { buildBlock, extractBlock, syncHtml, isInSync, OPEN };
