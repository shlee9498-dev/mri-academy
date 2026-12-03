#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 3 Playwright E2E — 모바일 390×844 · 데스크톱 1280×900 · 콘솔 에러 0건
//   서버: express + mountPubgApp(메모리 폴백 · 환경변수 0개) + pubg-app.html 그대로 서빙
//   외부 CDN 글꼴 CSS 는 빈 응답으로 막아 네트워크와 무관하게 결정적으로 돈다.
//   playwright 는 저장소 의존성이 아니다 — 설치된 위치를 PLAYWRIGHT_MODULE 로 넘긴다.
//   사용: PLAYWRIGHT_MODULE=/path/node_modules/playwright node scripts/pubg-app-e2e.mjs [--shots <dir>]
// ─────────────────────────────────────────────────────────────────────────────
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const express = require(path.join(ROOT, "node_modules", "express"));
const { mountPubgApp } = require(path.join(ROOT, "pubg-app.cjs"));

const shotsIdx = process.argv.indexOf("--shots");
const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

function startServer() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  mountPubgApp(app, {});
  const html = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
  app.get("/pubg-app", (req, res) => res.type("html").send(html));
  app.get("/pubg-app.webmanifest", (req, res) => res.type("application/manifest+json").send(fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8")));
  app.use("/img", express.static(path.join(ROOT, "img")));
  app.get("/favicon-32.png", (req, res) => res.sendFile(path.join(ROOT, "favicon-32.png")));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

const VIEWPORTS = [
  { name: "mobile", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: "desktop", viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
];

async function runViewport(browser, base, vp) {
  const context = await browser.newContext({
    viewport: vp.viewport, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor,
    acceptDownloads: true, locale: "ko-KR",
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\//, (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); };

  await page.goto(`${base}/pubg-app`, { waitUntil: "networkidle" });

  await step("브리핑 문항 전술 미니맵 렌더", async () => {
    const svg = page.locator("#q-minimap svg.mm-svg");
    await svg.waitFor({ state: "visible" });
    const map = await svg.getAttribute("data-map");
    assert.ok(["erangel", "miramar", "taego", "rondo", "common"].includes(map));
    assert.ok((await page.locator("#q-minimap-scene").textContent()).includes("전술 미니맵"));
    const box = await svg.boundingBox();
    assert.ok(box.width > 200 && box.height > 100, "미니맵이 충분히 크다");
  });

  await step("오답 → 오답노트 지도 카드 · 통계 서버 기록", async () => {
    const statsReq = page.waitForResponse((r) => r.url().endsWith("/api/pubg-app/stats") && r.request().method() === "POST");
    const correctText = await page.evaluate(() => {
      const q = window.MRI_PUBG_BANK.BRIEFING_QUESTIONS.find((x) => x.prompt === document.getElementById("q-prompt").textContent);
      return q.choices[q.correctIndex];
    });
    const buttons = page.locator("#q-choices .choice-btn");
    const n = await buttons.count();
    for (let i = 0; i < n; i++) {
      const t = await buttons.nth(i).textContent();
      if (!t.includes(correctText)) { await buttons.nth(i).click(); break; }
    }
    const res = await statsReq;
    assert.equal(res.status(), 200);
    assert.equal((await res.json()).isCorrect, false);
    await page.locator("#wrong-map-card").waitFor({ state: "visible" });
    assert.ok(await page.locator("#wrong-map-list .wrong-item svg.mm-svg").count() >= 1);
  });

  await step("공유 카드 1:1 → 9:16 · PNG 저장 · 이미지 복사", async () => {
    await page.click('.nav-item[data-tab="tier"]');
    await page.click("#diag-skip-result-btn");
    const canvas = page.locator("#share-canvas");
    await canvas.waitFor({ state: "visible" });
    assert.deepEqual(await canvas.evaluate((c) => [c.width, c.height]), [1080, 1080]);
    const painted = await canvas.evaluate((c) => {
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const colors = new Set();
      for (let i = 0; i < d.length; i += 4 * 997) colors.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
      return colors.size;
    });
    assert.ok(painted > 3, "캔버스에 실제로 그려졌다");
    await page.click('[data-share-format="story"]');
    assert.deepEqual(await canvas.evaluate((c) => [c.width, c.height]), [1080, 1920]);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#download-card-btn")]);
    assert.match(dl.suggestedFilename(), /^mri-pubg-card-[a-z]{4}-9x16\.png$/);
    const file = await dl.path();
    const head = fs.readFileSync(file).subarray(0, 8);
    assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "PNG 시그니처");
    if (SHOTS) fs.copyFileSync(file, path.join(SHOTS, `${vp.name}-card-9x16.png`));
    await page.click('[data-share-format="square"]');
    const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#download-card-btn")]);
    assert.match(dl2.suggestedFilename(), /-1x1\.png$/);
    if (SHOTS) fs.copyFileSync(await dl2.path(), path.join(SHOTS, `${vp.name}-card-1x1.png`));
    await page.click("#copy-card-btn");
    await page.waitForFunction(() => /복사했어요/.test(document.getElementById("toast").textContent));
  });

  await step("깐부 프로필 비공개 기본값 → 공개 저장", async () => {
    await page.click('.nav-item[data-tab="kkanbu"]');
    assert.equal(await page.getAttribute("#kk-public-toggle", "aria-pressed"), "false");
    await page.fill("#kk-intro", "<b>방위</b> 숫자로 콜해 주세요");
    await page.click("#kk-public-toggle");
    const saveRes = page.waitForResponse((r) => r.url().endsWith("/api/pubg-app/kkanbu") && r.request().method() === "POST");
    await page.click("#kk-profile-save");
    const body = await (await saveRes).json();
    assert.equal(body.profile.isPublic, true);
    assert.equal(body.profile.intro.includes("<"), false);
    await page.waitForFunction(() => document.getElementById("kk-profile-badge").textContent === "피드 공개 중");
  });

  await step("커뮤니티 /posts 피드 · 글쓰기 · HTML 주입 무력화", async () => {
    await page.click('.nav-item[data-tab="community"]');
    await page.waitForFunction(() => document.querySelectorAll("#cm-list .cm-card").length > 0);
    await page.check("#cm-agree").catch(() => {});
    await page.fill("#cm-title", `<img src=x onerror="window.__xss=1"> ${vp.name}`);
    await page.fill("#cm-body", "에란겔 210 능선 첫 바위 2명 콜 연습 후기입니다");
    const postRes = page.waitForResponse((r) => r.url().endsWith("/api/pubg-app/posts") && r.request().method() === "POST");
    await page.locator("#cm-form").evaluate((f) => f.requestSubmit());
    assert.equal((await postRes).status(), 201);
    await page.waitForFunction((name) => [...document.querySelectorAll("#cm-list .cm-card")].some((c) => c.textContent.includes(name)), vp.name);
    assert.equal(await page.locator("#cm-list img").count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
  });

  await step("가로 넘침 없음", async () => {
    for (const tab of ["briefing", "tier", "kkanbu", "review", "community"]) {
      await page.click(`.nav-item[data-tab="${tab}"]`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(over <= 0, `${tab} 탭 가로 넘침 ${over}px`);
    }
  });

  if (SHOTS) {
    await page.click('.nav-item[data-tab="briefing"]');
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-briefing.png`), fullPage: true });
    await page.click('.nav-item[data-tab="tier"]');
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-tier.png`), fullPage: true });
  }

  await context.close();
  assert.deepEqual(errors, [], `${vp.name} 콘솔 에러 0건`);
  return results;
}

const { server, base } = await startServer();
const browser = await chromium.launch();
let failed = false;
try {
  for (const vp of VIEWPORTS) {
    try {
      const steps = await runViewport(browser, base, vp);
      console.log(`✔ ${vp.name} ${vp.viewport.width}×${vp.viewport.height} — ${steps.length}단계 통과 · 콘솔 에러 0건`);
      steps.forEach((s) => console.log(`   · ${s}`));
    } catch (err) {
      failed = true;
      console.error(`✘ ${vp.name}: ${err && err.stack ? err.stack : err}`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
