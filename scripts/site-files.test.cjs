// node --test scripts/site-files.test.cjs — Cloudflare Pages 허용 목록(site-files.txt · scripts/build-site.cjs · 메인3 승인 10/1)
//   ① 목록의 파일은 전부 있고 저장소가 추적한다 ② 운영 문서 · SQL · 서버 코드 · 설정은 목록에 못 들어간다
//   ③ 목록의 페이지가 부르는 로컬 파일은 전부 목록에 있다 ④ 빌드가 목록 + _headers · _redirects 만 만든다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execSync } = require("node:child_process");
const { build, readList } = require("./build-site.cjs");

const ROOT = path.join(__dirname, "..");
const LIST = readList(fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8"));
const tracked = new Set(execSync("git ls-files", { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean));

test("목록의 파일은 전부 있고 git 이 추적한다 · 겹치는 줄 없음", () => {
  assert.ok(LIST.length > 50, `목록 ${LIST.length}개`);
  assert.deepEqual(LIST.filter((f) => !tracked.has(f)), []);
  assert.equal(new Set(LIST).size, LIST.length);
});

// sw-pubg-app.js = /pubg-app 오프라인 서비스워커(Phase 4 · 브라우저 전용 앱 셸 캐시 · 서버 비밀 없음) — 이름으로만 허용
// lesson-rules.js = 레슨 이용 규칙의 시행일 · 길이별 표(약관 · 사이트 · 서버가 같이 본다 · 비밀 없음)
// hour-pass.js = 이무리 원장 시간권 값과 글 · pass-agree.js = 결제 전에 보는 계약 글 · discord-apply.js = 디스코드 신청 세 단계(둘 다 화면이 읽는 공개 글 · 비밀 없음)
// pubg-app-media-manifest.json = /pubg-app Phase 9 실사 현장 사진·공식 HD 위성 지형 경로 매니페스트(공개 정적 경로 전용 · 비밀 없음)
const ALLOWED_SPECIAL_FILES = new Set(["robots.txt", ".well-known/assetlinks.json", "sw-pubg-app.js", "ga.js", "pubg-app-media-manifest.json", "lesson-rules.js", "hour-pass.js", "pass-agree.js", "discord-apply.js"]);   // ga.js = 공개 페이지 방문 기록(GA4 · 총무 12/8) · 브라우저 스크립트

test("운영 문서 · SQL · 서버 코드 · 설정 · 점 경로는 목록에 못 들어간다", () => {
  const forbidden = LIST.filter((f) => {
    if (ALLOWED_SPECIAL_FILES.has(f)) return false;
    return /\.(md|sql|cjs|js|json|yml|yaml|env|txt)$/i.test(f)
      || /^(docs|scripts|config|mobile|node_modules|tmp|dist)\//.test(f)
      || f.split("/").some((p) => p.startsWith(".") || p.startsWith("_"));
  });
  assert.deepEqual(forbidden, []);
});

test("목록의 페이지가 부르는 로컬 파일(src · href · manifest 아이콘)은 전부 목록에 있다", () => {
  const listed = new Set(LIST);
  const pages = LIST.filter((f) => /\.(html|webmanifest)$/.test(f));
  const re = /(?:src|href)\s*=\s*["']([^"'#?]+)|"src"\s*:\s*"([^"#?]+)"/g;
  const missing = new Set();
  for (const p of pages) {
    const text = fs.readFileSync(path.join(ROOT, p), "utf8");
    let m;
    while ((m = re.exec(text))) {
      const ref = (m[1] || m[2]).replace(/^https?:\/\/(www\.)?mriacademy\.gg/, "").replace(/^\.?\//, "");
      if (!ref || /^[a-z]+:/i.test(ref) || ref.startsWith("//") || ref.includes("${")) continue;
      if (tracked.has(ref) && !listed.has(ref)) missing.add(`${p} → ${ref}`);
    }
  }
  assert.deepEqual([...missing], []);
});

test("빌드 — 목록 + _headers · _redirects 만 나온다 · 없는 파일 · 바깥 경로는 멈춘다", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "site-"));
  const r = build({ out });
  assert.equal(r.files, LIST.length);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(out, path.join(d, e.name)).split(path.sep).join("/")]);
  assert.deepEqual(walk(out).sort(), [...LIST, "_headers", "_redirects"].sort());
  // 잘못된 목록은 빌드를 멈춘다
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), "root-"));
  for (const f of ["_headers", "_redirects"]) fs.writeFileSync(path.join(fake, f), "");
  fs.writeFileSync(path.join(fake, "site-files.txt"), "없는파일.html\n");
  assert.throws(() => build({ root: fake, out: path.join(fake, "dist") }), /없다/);
  fs.writeFileSync(path.join(fake, "site-files.txt"), "../server.js\n");
  assert.throws(() => build({ root: fake, out: path.join(fake, "dist") }), /쓸 수 없는 경로/);
});

test("_redirects · _headers — /discord 한 줄 · 운영 화면 noindex · TWA 헤더", () => {
  const red = fs.readFileSync(path.join(ROOT, "_redirects"), "utf8").replace(/\r\n/g, "\n");
  assert.match(red, /^\/discord\s+https:\/\/discord\.gg\/\S+\s+302$/m);
  const hdr = fs.readFileSync(path.join(ROOT, "_headers"), "utf8").replace(/\r\n/g, "\n");
  for (const p of ["/staff-panel*", "/student-progress*", "/lesson-feedback-admin*"]) assert.ok(hdr.includes(`${p}\n  X-Robots-Tag: noindex`), p);
  assert.ok(hdr.includes("/.well-known/assetlinks.json\n  Content-Type: application/json"), "assetlinks.json Content-Type");
});

test("Google Play TWA 필수 자산 — .well-known/assetlinks.json · pubg-app.webmanifest 완비", () => {
  const links = JSON.parse(fs.readFileSync(path.join(ROOT, ".well-known", "assetlinks.json"), "utf8"));
  assert.ok(Array.isArray(links) && links.length >= 1);
  assert.equal(links[0].target.namespace, "android_app");
  assert.equal(links[0].target.package_name, "gg.mriacademy.pubgapp");
  assert.ok(Array.isArray(links[0].target.sha256_cert_fingerprints) && links[0].target.sha256_cert_fingerprints.length >= 1);

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8"));
  assert.equal(manifest.id, "/pubg-app");
  assert.equal(manifest.start_url, "/pubg-app");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.orientation, "portrait");
  assert.ok(manifest.icons.some((i) => i.sizes === "192x192" && i.purpose === "any"));
  assert.ok(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "any"));
  assert.ok(manifest.icons.some((i) => i.sizes === "192x192" && i.purpose === "maskable"));
  assert.ok(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"));
  assert.ok(Array.isArray(manifest.screenshots) && manifest.screenshots.length >= 4);
});

test("Phase 9 매니페스트 정적 자산 — build-site dist/<url> 경로에 24장 전술 WebP + 12개 사운드 에셋 전부 실재(404 회귀 차단)", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "site-phase9-"));
  try {
    build({ out });
    const manifestInDist = path.join(out, "pubg-app-media-manifest.json");
    assert.ok(fs.existsSync(manifestInDist), "dist/pubg-app-media-manifest.json 실재");
    const mediaManifest = JSON.parse(fs.readFileSync(manifestInDist, "utf8"));
    const entries = Object.values(mediaManifest.scenarios || {});
    assert.equal(entries.length, 12);
    for (const sc of entries) {
      for (const url of [sc.real_photo, sc.real_map]) {
        assert.match(url, /^\/assets\/pubg-app\/tactical\/(view|map)_\d{2}\.webp$/);
        const rel = url.replace(/^\//, "");
        const distAbs = path.join(out, rel);
        assert.ok(fs.existsSync(distAbs), `Cloudflare Pages dist 누락(404 위험): ${rel}`);
        assert.ok(fs.statSync(distAbs).size > 1024, `dist 자산 크기 검증: ${rel}`);
      }
    }
    for (let i = 1; i <= 6; i++) {
      const n = String(i).padStart(2, "0");
      for (const ext of ["webp", "mp3"]) {
        const rel = `assets/pubg-app/sound/sq_${n}.${ext}`;
        const distAbs = path.join(out, rel);
        assert.ok(fs.existsSync(distAbs), `Cloudflare Pages dist 사운드 자산 누락(404 위험): ${rel}`);
        assert.ok(fs.statSync(distAbs).size > 1024, `dist 사운드 자산 크기 검증: ${rel}`);
      }
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
