#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app TWA · PWA 스토어 프리플라이트 검증기 (Item #61 · Phase 5)
//   스토어(Google Play TWA · iOS 홈 화면 PWA) 심사 전에 한 번에 돌리는 정적 점검.
//   1) 웹 앱 매니페스트   pubg-app.webmanifest (manifest.webmanifest 가 있으면 같이)
//   2) 서비스워커         sw-pubg-app.js — 문법 · 설치/활성/fetch · /api · 다른 출처 미개입 · 셸 파일 실재
//   3) Digital Asset Links .well-known/assetlinks.json — 패키지명 = TWA packageId (지문 자리표시자는 경고)
//   4) TWA 프로젝트       mobile/pubg-app-twa/ — twa-manifest · capacitor · 네이티브 셸 · 빌드 스크립트
//   5) 정책 경로          개인정보 · 약관 · UGC 신고/차단 · 데이터 삭제(API · 화면 · 안내 앵커)
//   6) safe-area CSS      viewport-fit=cover + env(safe-area-inset-*) 상/하/좌/우
//   7) 콘솔 에러 0건 조건  인라인 스크립트 전부 문법 통과 · 정본 동기화 일치 · E2E 가 콘솔 에러 0건을 단정
//   8) 배포 헤더          _headers 의 assetlinks · manifest · sw 항목, 정적 허용 목록(site-files.txt)
//   결과: PASS / WARN / FAIL 줄 단위 출력 · FAIL 이 하나라도 있으면 종료코드 1 (WARN 은 통과)
//   사용: node scripts/verify-pubg-app-store-ready.cjs [--json] [--strict]   (--strict: WARN 도 실패)
// ─────────────────────────────────────────────────────────────────────────────
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT_DEFAULT = path.join(__dirname, "..");
const APP_HOST = "mriacademy.gg";
const APP_PATH = "/pubg-app";

function makeReport() {
  const items = [];
  return {
    items,
    pass(group, msg) { items.push({ level: "PASS", group, msg }); },
    warn(group, msg) { items.push({ level: "WARN", group, msg }); },
    fail(group, msg) { items.push({ level: "FAIL", group, msg }); },
    check(group, ok, msg, failMsg) { if (ok) this.pass(group, msg); else this.fail(group, failMsg || msg); return ok; },
  };
}

function readText(root, rel) {
  try { return fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n"); } catch { return null; }
}
function readJson(root, rel) {
  const t = readText(root, rel);
  if (t == null) return { exists: false, data: null, error: null };
  try { return { exists: true, data: JSON.parse(t), error: null }; } catch (e) { return { exists: true, data: null, error: e.message }; }
}
function exists(root, rel) {
  try { return fs.statSync(path.join(root, rel.replace(/^\//, ""))).isFile(); } catch { return false; }
}
// PNG 헤더에서 가로·세로 읽기(외부 의존성 없음)
function pngSize(root, rel) {
  try {
    const fd = fs.openSync(path.join(root, rel.replace(/^\//, "")), "r");
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  } catch { return null; }
}

// 인라인 <script> 본문 목록(src 있는 것 · JSON/LD 제외)
function inlineScripts(html) {
  const out = [];
  let at = 0;
  for (;;) {
    const open = html.indexOf("<script", at);
    if (open < 0) break;
    const gt = html.indexOf(">", open);
    const close = html.indexOf("</script>", gt);
    if (gt < 0 || close < 0) break;
    const attrs = html.slice(open + 7, gt);
    if (!/\bsrc\s*=/.test(attrs) && !/type\s*=\s*"(application\/ld\+json|application\/json)"/.test(attrs)) {
      const idm = attrs.match(/id="([^"]+)"/);
      out.push({ id: idm ? idm[1] : `#${out.length + 1}`, code: html.slice(gt + 1, close) });
    }
    at = close + 9;
  }
  return out;
}

// ── 1) 매니페스트 ─────────────────────────────────────────────────────────
function checkManifest(root, r) {
  const G = "manifest";
  const names = ["pubg-app.webmanifest", "manifest.webmanifest"].filter((n) => exists(root, n));
  if (!r.check(G, names.length > 0, "웹 앱 매니페스트 파일 있음", "pubg-app.webmanifest(또는 manifest.webmanifest)가 없다")) return;
  for (const name of names) {
    const { data: m, error } = readJson(root, name);
    if (!r.check(G, Boolean(m), `${name} JSON 파싱`, `${name} JSON 오류: ${error}`)) continue;
    r.check(G, typeof m.name === "string" && m.name.length > 0 && typeof m.short_name === "string" && m.short_name.length > 0 && m.short_name.length <= 12,
      `${name} name · short_name(12자 이내)`, `${name} name/short_name 누락 또는 short_name 12자 초과`);
    r.check(G, m.start_url === APP_PATH || String(m.start_url || "").startsWith(APP_PATH), `${name} start_url = ${APP_PATH}`, `${name} start_url 이 ${APP_PATH} 가 아니다`);
    r.check(G, typeof m.scope === "string" && APP_PATH.startsWith(m.scope.replace(/\/$/, "") || "/"), `${name} scope 가 start_url 을 덮음`, `${name} scope 가 start_url 을 덮지 않는다`);
    r.check(G, ["standalone", "fullscreen"].includes(m.display), `${name} display=${m.display}`, `${name} display 가 standalone/fullscreen 이 아니다`);
    r.check(G, /^#[0-9a-f]{6}$/i.test(m.theme_color || "") && /^#[0-9a-f]{6}$/i.test(m.background_color || ""), `${name} theme · background 색`, `${name} theme_color/background_color 형식 오류`);
    if (m.id) r.pass(G, `${name} id=${m.id}`); else r.warn(G, `${name} id 없음(설치 식별이 start_url 에 묶인다)`);
    const icons = Array.isArray(m.icons) ? m.icons : [];
    const has = (size, purpose) => icons.some((i) => String(i.sizes || "").split(/\s+/).includes(size) && String(i.purpose || "any").split(/\s+/).includes(purpose));
    r.check(G, has("192x192", "any") && has("512x512", "any"), `${name} 아이콘 192 · 512(any)`, `${name} 192/512 any 아이콘이 모자란다`);
    r.check(G, icons.some((i) => String(i.purpose || "").includes("maskable")), `${name} maskable 아이콘`, `${name} maskable 아이콘 없음(Android 적응형 아이콘 심사)`);
    for (const ic of icons) {
      const ok = exists(root, ic.src);
      if (!ok) { r.fail(G, `${name} 아이콘 파일 없음: ${ic.src}`); continue; }
      const size = pngSize(root, ic.src);
      const want = String(ic.sizes || "").split("x").map(Number);
      if (size && want.length === 2 && (size.w !== want[0] || size.h !== want[1])) r.fail(G, `${name} 아이콘 크기 불일치 ${ic.src}: 선언 ${ic.sizes} · 실제 ${size.w}x${size.h}`);
    }
    if (Array.isArray(m.screenshots) && m.screenshots.length) {
      const missing = m.screenshots.filter((s) => !exists(root, s.src));
      r.check(G, missing.length === 0, `${name} 스크린샷 ${m.screenshots.length}장 실재`, `${name} 스크린샷 파일 없음: ${missing.map((s) => s.src).join(", ")}`);
    } else r.warn(G, `${name} screenshots 없음(설치 대화상자 미리보기가 빈다)`);
  }
  const html = readText(root, "pubg-app.html") || "";
  r.check(G, html.includes('rel="manifest" href="/pubg-app.webmanifest"'), "pubg-app.html 이 매니페스트를 연결", "pubg-app.html 에 <link rel=\"manifest\"> 가 없다");
}

// ── 2) 서비스워커 ───────────────────────────────────────────────────────────
function checkServiceWorker(root, r) {
  const G = "service-worker";
  const sw = readText(root, "sw-pubg-app.js");
  if (!r.check(G, sw != null, "sw-pubg-app.js 있음", "sw-pubg-app.js 가 없다")) return;
  try { new vm.Script(sw, { filename: "sw-pubg-app.js" }); r.pass(G, "문법 통과"); } catch (e) { r.fail(G, `문법 오류: ${e.message}`); }
  for (const ev of ["install", "activate", "fetch"]) {
    r.check(G, sw.includes(`addEventListener("${ev}"`), `${ev} 핸들러`, `${ev} 핸들러가 없다`);
  }
  r.check(G, /\/api\//.test(sw) && /origin/.test(sw), "/api · 다른 출처 요청 미개입 규칙", "/api 또는 다른 출처를 거르는 규칙이 보이지 않는다");
  r.check(G, /SHELL_CACHE\s*=\s*"[^"]+-v\d+"/.test(sw), "버전 붙은 셸 캐시 이름", "SHELL_CACHE 에 버전이 없다(업데이트 시 옛 캐시가 남는다)");
  const m = sw.match(/SHELL_ASSETS\s*=\s*\[([\s\S]*?)\]/);
  if (m) {
    const assets = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).concat(/SHELL_PAGE/.test(m[1]) ? [APP_PATH] : []);
    const missing = assets.filter((a) => !(a === APP_PATH ? exists(root, "pubg-app.html") : exists(root, a)));
    r.check(G, missing.length === 0, `셸 파일 ${assets.length}개 실재`, `셸 파일 없음: ${missing.join(", ")}`);
  } else r.fail(G, "SHELL_ASSETS 목록을 찾지 못했다");
  const html = readText(root, "pubg-app.html") || "";
  r.check(G, /serviceWorker\.register\("\/sw-pubg-app\.js",\s*\{\s*scope:\s*"\/pubg-app"\s*\}\)/.test(html), "페이지가 scope /pubg-app 으로 등록", "pubg-app.html 의 서비스워커 등록(scope /pubg-app)이 없다");
}

// ── 3) Digital Asset Links ──────────────────────────────────────────────────
function checkAssetLinks(root, r) {
  const G = "assetlinks";
  const { exists: has, data, error } = readJson(root, ".well-known/assetlinks.json");
  if (!r.check(G, has, ".well-known/assetlinks.json 있음", ".well-known/assetlinks.json 이 없다")) return;
  if (!r.check(G, Array.isArray(data), "JSON 배열", `JSON 오류 또는 배열 아님: ${error || typeof data}`)) return;
  const twa = readJson(root, "mobile/pubg-app-twa/twa-manifest.json").data || {};
  const stmt = data.find((s) => s && s.target && s.target.namespace === "android_app");
  if (!r.check(G, Boolean(stmt), "android_app 대상 문장", "android_app 대상이 없다")) return;
  r.check(G, (stmt.relation || []).includes("delegate_permission/common.handle_all_urls"), "handle_all_urls 위임", "relation 에 handle_all_urls 가 없다");
  r.check(G, stmt.target.package_name === twa.packageId, `패키지명 일치(${stmt.target.package_name})`, `패키지명 불일치: assetlinks=${stmt.target.package_name} · twa=${twa.packageId}`);
  const fps = stmt.target.sha256_cert_fingerprints || [];
  const real = fps.filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  if (real.length) r.pass(G, `SHA-256 지문 ${real.length}개`);
  else if (fps.some((f) => /REPLACE|TODO|PLACEHOLDER/i.test(f))) r.warn(G, "SHA-256 지문이 자리표시자 — Play Console 앱 서명 키 지문으로 바꾼 뒤 업로드(mobile/pubg-app-twa/sync-assetlinks.cjs)");
  else r.fail(G, "SHA-256 지문 형식 오류(AA:BB:… 32바이트)");
}

// ── 4) TWA 프로젝트 ─────────────────────────────────────────────────────────
function checkTwaProject(root, r) {
  const G = "twa";
  const base = "mobile/pubg-app-twa";
  const { data: twa, error } = readJson(root, `${base}/twa-manifest.json`);
  if (!r.check(G, Boolean(twa), "twa-manifest.json 파싱", `twa-manifest.json 없음/오류: ${error || "없음"}`)) return;
  r.check(G, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(twa.packageId || ""), `packageId ${twa.packageId}`, "packageId 형식 오류");
  r.check(G, twa.host === APP_HOST, `host ${twa.host}`, `host 가 ${APP_HOST} 가 아니다`);
  r.check(G, twa.startUrl === APP_PATH, `startUrl ${twa.startUrl}`, `startUrl 이 ${APP_PATH} 가 아니다`);
  r.check(G, Number.isInteger(twa.appVersionCode) && twa.appVersionCode >= 1 && /^\d+\.\d+\.\d+$/.test(twa.appVersionName || ""), `버전 ${twa.appVersionName}(${twa.appVersionCode})`, "appVersionCode/appVersionName 형식 오류");
  r.check(G, String(twa.iconUrl || "").startsWith(`https://${APP_HOST}/`) && String(twa.maskableIconUrl || "").startsWith(`https://${APP_HOST}/`), "아이콘 URL 이 같은 호스트", "iconUrl/maskableIconUrl 이 앱 호스트가 아니다");
  if (twa.signingKey && twa.signingKey.path) {
    const keyRel = path.posix.join(base, twa.signingKey.path);
    if (exists(root, keyRel)) r.warn(G, `서명 키 파일이 저장소 안에 있다: ${keyRel} — 커밋 금지(.gitignore 확인)`);
    const gi = readText(root, `${base}/.gitignore`) || "";
    r.check(G, /keystore|\.jks/.test(gi), ".gitignore 가 서명 키를 제외", ".gitignore 에 keystore/jks 제외 규칙이 없다");
  }
  const cap = readJson(root, `${base}/capacitor.config.json`);
  r.check(G, Boolean(cap.data && cap.data.appId), "capacitor.config.json appId", "capacitor.config.json 없음/오류");
  if (cap.data && cap.data.appId && twa.packageId && cap.data.appId !== twa.packageId) r.warn(G, `capacitor appId(${cap.data.appId}) ≠ TWA packageId(${twa.packageId})`);
  for (const f of ["package.json", "native-shell/index.html", "native-shell/offline.html", "build-aab.sh", "build-aab.ps1", "sync-assetlinks.cjs"]) {
    r.check(G, exists(root, `${base}/${f}`), `${f} 있음`, `${base}/${f} 가 없다`);
  }
}

// ── 5) 정책 경로 ────────────────────────────────────────────────────────────
function checkPolicies(root, r) {
  const G = "policy";
  const html = readText(root, "pubg-app.html") || "";
  const privacy = readText(root, "privacy.html");
  const terms = readText(root, "terms.html");
  r.check(G, privacy != null && privacy.length > 500, "privacy.html 있음", "privacy.html 이 없거나 비었다");
  r.check(G, terms != null && terms.length > 500, "terms.html 있음", "terms.html 이 없거나 비었다");
  r.check(G, Boolean(privacy) && privacy.includes('id="account-delete"'), "개인정보처리방침 #account-delete 삭제 안내 앵커", "privacy.html 에 id=\"account-delete\" 가 없다");
  r.check(G, html.includes('href="/privacy.html"') && html.includes('href="/terms.html"'), "앱에서 개인정보 · 약관 링크", "pubg-app.html 에 개인정보/약관 링크가 없다");
  r.check(G, html.includes('href="/privacy.html#account-delete"'), "앱에서 삭제 안내 링크", "pubg-app.html 에 삭제 안내 링크가 없다");
  r.check(G, html.includes('id="set-ugc"') && html.includes('id="set-erase"'), "설정: UGC 신고·차단 정책 · 데이터 초기화 화면", "설정 화면의 set-ugc/set-erase 섹션이 없다");
  const api = readText(root, "pubg-app.cjs") || "";
  const routes = [
    ["데이터 삭제 API", /app\.post\("\/api\/pubg-app\/data\/delete"/],
    ["UGC 신고 API", /app\.post\("\/api\/pubg-app\/(community\/report|posts\/:postId\/report)"/],
    ["UGC 차단 API", /app\.post\("\/api\/pubg-app\/community\/block"/],
  ];
  for (const [label, re] of routes) r.check(G, re.test(api), label, `${label} 라우트가 pubg-app.cjs 에 없다`);
  r.check(G, html.includes('"/api/pubg-app/data/delete"'), "앱이 데이터 삭제 API 를 호출", "pubg-app.html 이 /api/pubg-app/data/delete 를 부르지 않는다");
}

// ── 6) safe-area ────────────────────────────────────────────────────────────
function checkSafeArea(root, r) {
  const G = "safe-area";
  const html = readText(root, "pubg-app.html") || "";
  r.check(G, /<meta name="viewport"[^>]*viewport-fit=cover/.test(html), "viewport-fit=cover", "viewport 메타에 viewport-fit=cover 가 없다");
  for (const side of ["top", "bottom", "left", "right"]) {
    r.check(G, html.includes(`env(safe-area-inset-${side}`), `env(safe-area-inset-${side})`, `safe-area-inset-${side} 처리가 없다`);
  }
  r.check(G, /@supports \(-webkit-touch-callout: none\)[^\n]*font-size: 16px/.test(html), "iOS 입력 확대 방지(16px)", "iOS 입력칸 16px 규칙이 없다");
}

// ── 7) 콘솔 에러 0건 조건 ───────────────────────────────────────────────────
function checkConsoleClean(root, r) {
  const G = "console";
  const html = readText(root, "pubg-app.html") || "";
  const scripts = inlineScripts(html);
  r.check(G, scripts.length >= 4, `인라인 스크립트 ${scripts.length}개`, "인라인 스크립트를 찾지 못했다");
  let bad = 0;
  for (const s of scripts) {
    try { new vm.Script(s.code, { filename: `pubg-app.html<script ${s.id}>` }); } catch (e) { bad += 1; r.fail(G, `인라인 스크립트 ${s.id} 문법 오류: ${e.message}`); }
  }
  if (!bad) r.pass(G, "인라인 스크립트 전부 문법 통과(파싱 단계 콘솔 에러 0)");
  try {
    const sync = require(path.join(root, "scripts", "sync-pubg-app-bank.cjs"));
    const off = sync.TARGETS.filter((t) => !sync.isInSync(html, readText(root, t.file) || "", t.open));
    r.check(G, off.length === 0, "정본 ↔ HTML 인라인 사본 일치", `인라인 사본 불일치: ${off.map((t) => t.file).join(", ")}`);
  } catch (e) { r.fail(G, `동기화 검사 실패: ${e.message}`); }
  const e2e = readText(root, "scripts/pubg-app-e2e.mjs") || "";
  r.check(G, /page\.on\("console"/.test(e2e) && /page\.on\("pageerror"/.test(e2e) && /errors\.length,?\s*0|deepEqual\(errors,\s*\[\]/.test(e2e),
    "E2E 가 console.error · pageerror 0건을 단정", "scripts/pubg-app-e2e.mjs 가 콘솔 에러 0건을 단정하지 않는다");
  r.check(G, !/console\.(log|debug)\(/.test(scripts.map((s) => s.code).join("\n")), "디버그 console.log 없음", "인라인 스크립트에 console.log/debug 가 남아 있다");
}

// ── 8) 배포 헤더 · 정적 허용 목록 ──────────────────────────────────────────
function checkDeploy(root, r) {
  const G = "deploy";
  const headers = readText(root, "_headers") || "";
  const block = (p) => { const i = headers.indexOf(`\n${p}\n`); return i < 0 ? "" : headers.slice(i, headers.indexOf("\n/", i + p.length + 2) >>> 0); };
  r.check(G, /Content-Type: application\/json/.test(block("/.well-known/assetlinks.json")), "_headers assetlinks JSON 형식", "_headers 에 assetlinks Content-Type 이 없다");
  r.check(G, /application\/manifest\+json/.test(block("/pubg-app.webmanifest")), "_headers manifest 형식", "_headers 에 manifest Content-Type 이 없다");
  r.check(G, /no-cache/.test(block("/sw-pubg-app.js")), "_headers 서비스워커 no-cache", "_headers 에 sw-pubg-app.js no-cache 가 없다");
  const allow = (readText(root, "site-files.txt") || "").split("\n").map((l) => l.trim());
  const need = ["pubg-app.html", "pubg-app.webmanifest", "sw-pubg-app.js", ".well-known/assetlinks.json", "privacy.html", "terms.html"];
  const miss = need.filter((n) => !allow.includes(n));
  r.check(G, miss.length === 0, "정적 허용 목록에 앱 파일 전부", `site-files.txt 에 없음: ${miss.join(", ")}`);
}

function runAll(root = ROOT_DEFAULT) {
  const r = makeReport();
  checkManifest(root, r);
  checkServiceWorker(root, r);
  checkAssetLinks(root, r);
  checkTwaProject(root, r);
  checkPolicies(root, r);
  checkSafeArea(root, r);
  checkConsoleClean(root, r);
  checkDeploy(root, r);
  const count = (lv) => r.items.filter((i) => i.level === lv).length;
  return { items: r.items, pass: count("PASS"), warn: count("WARN"), fail: count("FAIL") };
}

if (require.main === module) {
  const res = runAll();
  const strict = process.argv.includes("--strict");
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
  } else {
    for (const it of res.items) console.log(`${it.level.padEnd(4)}  [${it.group}] ${it.msg}`);
    console.log(`\n[verify-pubg-app-store-ready] PASS ${res.pass} · WARN ${res.warn} · FAIL ${res.fail}${strict ? " (strict)" : ""}`);
  }
  process.exit(res.fail || (strict && res.warn) ? 1 : 0);
}

module.exports = {
  runAll, makeReport, inlineScripts, pngSize,
  checkManifest, checkServiceWorker, checkAssetLinks, checkTwaProject, checkPolicies, checkSafeArea, checkConsoleClean, checkDeploy,
};
