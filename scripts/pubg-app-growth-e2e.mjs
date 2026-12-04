#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 6 성장 엔진 Playwright E2E — 모바일 390×844 (+ 데스크톱 페이월 1장)
//   첫 방문 자동 진입 → 7단계 1탭 진행(슬라이더 포함) → 2.2초 분석 → 4주 성장 곡선 → 1:1 · 9:16 카드 PNG
//   → 3초 체험 1문제 → Pro 소프트 페이월(무료로 계속 사용하기 2곳) → 얼리버드 사전예약 → 퍼널 합계
//   화면마다 가로 넘침 · 버튼 글자 잘림 · 콘솔 에러 0건을 확인하고, --shots 로 스크린샷을 남긴다.
//   사용: PLAYWRIGHT_MODULE=/path/node_modules/playwright node scripts/pubg-app-growth-e2e.mjs [--shots <dir>]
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
const { mountPubgApp, mountPubgAppScenes } = require(path.join(ROOT, "pubg-app.cjs"));

const shotsIdx = process.argv.indexOf("--shots");
const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

function startServer() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  mountPubgApp(app, { isAdmin: (req) => req.headers["x-admin-key"] === "e2e-admin-key" });
  const html = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
  app.get("/pubg-app", (req, res) => res.type("html").send(html));
  app.get("/pubg-app.webmanifest", (req, res) => res.type("application/manifest+json").send(fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8")));
  app.get("/sw-pubg-app.js", (req, res) => res.type("application/javascript").send(fs.readFileSync(path.join(ROOT, "sw-pubg-app.js"), "utf8")));
  mountPubgAppScenes(app, { dir: path.join(ROOT, "pubg-app-scenes") });
  app.use("/img", express.static(path.join(ROOT, "img")));
  app.get("/favicon-32.png", (req, res) => res.sendFile(path.join(ROOT, "favicon-32.png")));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function newContext(browser, base, vp) {
  const context = await browser.newContext({ ...vp, acceptDownloads: true, locale: "ko-KR" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\//, (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await context.route(/^https:\/\/worker-production-06b8\.up\.railway\.app\//, (route) => route.fulfill({ status: 503, body: "" }));
  return context;
}

// 가로 넘침 · 버튼/제목 글자 잘림 · 화면 밖으로 나간 요소를 찾는다
async function layoutIssues(page, scopeSel) {
  return page.evaluate((sel) => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${vw}`);
    const scope = document.querySelector(sel);
    if (!scope) return [`scope ${sel} 없음`];
    scope.querySelectorAll("button, a, h2, h3, p, strong, span, li, label, svg").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden") return;
      if (r.left < -1 || r.right > vw + 1) out.push(`화면 밖: <${el.tagName.toLowerCase()} ${el.id || el.className}> ${Math.round(r.left)}~${Math.round(r.right)}`);
      if (["BUTTON", "A", "H2", "H3", "P", "STRONG"].includes(el.tagName) && el.scrollWidth > el.clientWidth + 2 && style.overflow !== "visible") {
        out.push(`글자 잘림: <${el.tagName.toLowerCase()}> ${el.textContent.trim().slice(0, 30)}`);
      }
    });
    return out;
  }, scopeSel);
}

async function main() {
  const { server, base } = await startServer();
  const browser = await chromium.launch();
  const results = [];
  const shot = async (page, name, opts) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name), ...(opts || {}) }); };
  try {
    // ── 모바일 390×844 전체 흐름 ──
    const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
    const context = await newContext(browser, base, mobile);
    const page = await context.newPage();
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    const step = async (name, fn) => { await fn(); results.push(name); };

    await page.goto(`${base}/pubg-app`, { waitUntil: "networkidle" });

    await step("첫 방문 자동 진입 · 1/7 · 진행률 바", async () => {
      await page.waitForSelector("#ob-root.open");
      assert.equal(await page.textContent("#ob-count"), "1/7");
      assert.equal(await page.textContent("#ob-title"), "주로 어떤 판을 돌려요?");
      assert.deepEqual(await layoutIssues(page, "#ob-root"), []);
      await shot(page, "01-onboarding-q1-mode.png");
    });

    await step("1탭 자동 다음 — 모드 · 티어", async () => {
      await page.click('[data-ob-opt="ranked"]');
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "2/7");
      await page.click('[data-ob-opt="pd"]');
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "3/7");
    });

    await step("평균 딜 슬라이더 · tabular-nums · 500+", async () => {
      assert.equal(await page.textContent("#ob-slider-val"), "220딜");
      await page.$eval("#ob-range", (el) => { el.value = "500"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      assert.equal(await page.textContent("#ob-slider-val"), "500+딜");
      await page.$eval("#ob-range", (el) => { el.value = "310"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      assert.equal(await page.textContent("#ob-slider-val"), "310딜");
      assert.equal(await page.$eval("#ob-slider-val", (el) => getComputedStyle(el).fontVariantNumeric), "tabular-nums");
      assert.deepEqual(await layoutIssues(page, "#ob-root"), []);
      await shot(page, "02-onboarding-q3-damage-slider.png");
      await page.click("#ob-next");
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "4/7");
    });

    await step("억울한 죽음 · 뒤로 가기 · 응답 유지 · 새로고침 이어하기", async () => {
      assert.deepEqual(await layoutIssues(page, "#ob-root"), []);
      await shot(page, "03-onboarding-q4-death.png");
      await page.click('[data-ob-opt="angle"]');
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "5/7");
      await page.click("#ob-back");
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "4/7");
      assert.equal(await page.getAttribute('[data-ob-opt="angle"]', "aria-checked"), "true");
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForSelector("#ob-root.open");
      assert.equal(await page.textContent("#ob-count"), "5/7", "매몰비용: 저장된 단계부터 이어간다");
      await page.click('[data-ob-opt="miramar"]');
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "6/7");
      await page.click('[data-ob-opt="h3plus"]');
      await page.waitForFunction(() => document.getElementById("ob-count").textContent === "7/7");
      await shot(page, "04-onboarding-q7-goal.png");
    });

    await step("2.2초 몰입형 분석 연출 → 결과", async () => {
      const t0 = Date.now();
      await page.click('[data-ob-opt="master"]');
      await page.waitForSelector("#ob-an-list");
      await page.waitForTimeout(1000);
      assert.ok((await page.$$("#ob-an-list li.done")).length >= 1);
      await shot(page, "05-analyzing.png");
      await page.waitForSelector(".ob-result-line");
      const took = Date.now() - t0;
      assert.ok(took >= 2200 && took < 4500, `분석 연출 ${took}ms`);
    });

    await step("결과: 1줄 진단 · SVG 4주 곡선 · 예상 표기 · 레이아웃", async () => {
      assert.equal(await page.textContent(".ob-result-line"), "에임은 다이아급인데 양각 등따임으로 매 판 예상 -140딜 까먹는 타입");
      assert.equal(await page.locator(".growth-svg polyline").count(), 2);
      assert.equal(await page.locator(".growth-svg circle").count(), 5);
      const body = await page.textContent("#ob-body");
      assert.ok(body.includes("예상 +140딜") && body.includes("루틴 4주 뒤 예상") && body.includes("실제 전적과 다를 수 있어요"));
      assert.deepEqual(await layoutIssues(page, "#ob-root"), []);
      await shot(page, "06-growth-result-top.png");
      await page.$eval("#ob-body", (el) => { el.scrollTop = el.scrollHeight; });
      await shot(page, "07-growth-result-bottom.png");
    });

    await step("1:1 · 9:16 성장 카드 PNG 저장", async () => {
      for (const [fmt, name] of [["square", "mri-pubg-growth-angle-1x1.png"], ["story", "mri-pubg-growth-angle-9x16.png"]]) {
        const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`[data-ob-share="${fmt}"]`)]);
        assert.equal(dl.suggestedFilename(), name);
        if (SHOTS) await dl.saveAs(path.join(SHOTS, `08-share-${name}`));
        const buf = fs.readFileSync(await dl.path());
        assert.equal(buf.slice(1, 4).toString(), "PNG");
        assert.equal(buf.readUInt32BE(16), 1080);
        assert.equal(buf.readUInt32BE(20), fmt === "story" ? 1920 : 1080);
      }
    });

    await step("3초 체험 1문제 → 즉각 피드백", async () => {
      await page.click("#ob-magic-btn");
      await page.waitForSelector("[data-ob-choice]");
      assert.equal(await page.locator("[data-ob-choice]").count(), 4);
      await page.waitForFunction(() => { const i = document.querySelector(".ob-magic-scene img"); return !i || (i.complete && i.naturalWidth > 0); });
      await page.waitForTimeout(600);
      assert.deepEqual(await layoutIssues(page, "#ob-root"), []);
      await shot(page, "09-magic-trial.png");
      await page.click('[data-ob-choice="1"]');
      await page.waitForSelector(".ob-feedback");
      assert.match(await page.textContent(".ob-feedback strong"), /^(정답 · \d+\.\d초|아쉬워요 · 정답은 \d번 콜)/);
      assert.equal(await page.locator(".ob-choice.ok").count(), 1);
      await page.$eval("#ob-body", (el) => { el.scrollTop = el.scrollHeight; });
      await shot(page, "10-magic-feedback.png");
    });

    await step("Pro 소프트 페이월: 예정가 한 줄 · 연간 추천 36% 절약 · 혜택 4줄 · 무료로 계속 사용하기 2곳 · 외부 결제 링크 0", async () => {
      await page.click("#ob-after-magic");
      await page.waitForSelector("#paywall-modal.open");
      assert.equal(await page.isVisible("#ob-root"), false);
      assert.equal(await page.getAttribute('[data-pw-plan="yearly"]', "aria-checked"), "true");
      assert.equal((await page.textContent(".pw-badge")).trim(), "36% 절약 · 추천");
      assert.equal(await page.textContent("#pw-price-line"), "월 ₩3,900 · 연 ₩29,900 (예정 · 36% 절약)");
      assert.equal(await page.textContent("#pw-cta"), "Pro 출시 알림 받기");
      assert.ok((await page.textContent('[data-pw-plan="monthly"]')).includes("₩3,900"));
      assert.ok((await page.textContent('[data-pw-plan="yearly"]')).includes("₩29,900"));
      assert.equal(await page.locator("#pw-benefits li").count(), 4);
      assert.equal(await page.isVisible("#pw-close-top"), true);
      assert.equal(await page.locator("#paywall-modal a").count(), 0, "페이월 안에 외부 링크 없음");
      assert.equal(/레벨테스트|포인트|50%/.test(await page.textContent("#paywall-modal")), false);
      assert.deepEqual(await layoutIssues(page, "#paywall-modal"), []);
      await shot(page, "11-paywall.png");
      await page.$eval("#paywall-modal .modal-sheet", (el) => { el.scrollTop = el.scrollHeight; });
      assert.equal(await page.isVisible("#pw-free-bottom"), true);
      await shot(page, "12-paywall-bottom.png");
      await page.$eval("#paywall-modal .modal-sheet", (el) => { el.scrollTop = 0; });
    });

    await step("플랜 선택 → Pro 출시 알림 받기(예정가 · 할인 약속 없음) → 정직한 안내", async () => {
      await page.click('[data-pw-plan="monthly"]');
      assert.equal(await page.getAttribute('[data-pw-plan="monthly"]', "aria-checked"), "true");
      await page.click('[data-pw-plan="yearly"]');
      await page.click("#pw-cta");
      await page.waitForSelector("#earlybird-modal.open");
      const ebText = await page.textContent("#earlybird-modal");
      assert.ok((await page.textContent("#eb-price")).includes("₩29,900"));
      assert.equal(/50%|포인트|사전예약|다시 연결/.test(ebText), false);
      assert.equal(await page.locator("#earlybird-modal s, #earlybird-modal input[type=radio]").count(), 0, "취소선 가격 · 결제수단 선택 없음");
      assert.deepEqual(await layoutIssues(page, "#earlybird-modal"), []);
      await shot(page, "13-earlybird.png");
      await page.click("#eb-submit");
      await page.waitForSelector("#eb-done:not([hidden])");
      assert.equal(await page.textContent("#eb-done-text"), "출시 시 가장 먼저 안내해 드릴게요. 기본 기능은 지금 바로 무료로 쓸 수 있어요");
      await shot(page, "14-earlybird-done.png");
      await page.click("#eb-done [data-close-modal]");
    });

    await step("퍼널: 기기 요약 · 서버 합계 · 기기 열쇠 미노출", async () => {
      const local = await page.evaluate(() => window.MRI_PUBG_FUNNEL_SUMMARY());
      const c = Object.fromEntries(local.steps.map((s) => [s.event, s.count]));
      assert.deepEqual(c, { onboarding_start: 1, onboarding_complete: 1, magic_trial_complete: 1, paywall_view: 1, plan_select: 1, earlybird_submit: 1 });
      assert.equal(local.side.share_card_click.count, 2);
      assert.equal(await page.evaluate(async () => (await fetch("/api/pubg-app/funnel/summary")).status), 401, "운영 키 없이는 막힘");
      const server = await page.evaluate(async () => (await fetch("/api/pubg-app/funnel/summary", { headers: { "x-admin-key": "e2e-admin-key" } })).json());
      const sc = Object.fromEntries(server.summary.steps.map((s) => [s.event, s.count]));
      assert.deepEqual(sc, { onboarding_start: 1, onboarding_complete: 1, magic_trial_complete: 1, paywall_view: 1, plan_select: 1, earlybird_submit: 1 });
      assert.equal(server.summary.side.share_card_click.count, 2);
      const viewer = await page.evaluate(() => JSON.parse(localStorage.getItem("mri_pubg_app_viewer_v1")));
      assert.equal(JSON.stringify(server).includes(viewer), false);
    });

    await step("재방문: 자동 진입 없음 · 브리핑 탭 요약 · 설정에서 다시 보기 · 레벨테스트 클릭 집계", async () => {
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForTimeout(300);
      assert.equal(await page.isVisible("#ob-root"), false);
      assert.ok((await page.textContent("#growth-strip-line")).includes("예상 -140딜"));
      assert.deepEqual(await layoutIssues(page, "#growth-strip"), []);
      await shot(page, "15-main-growth-strip.png");
      await page.click("#open-settings-btn");
      await page.click("#set-growth-btn");
      await page.waitForSelector("#ob-root.open .ob-result-line");
      await page.click("#ob-skip");
      assert.equal(await page.isVisible("#ob-root"), false);
      // 무료로 계속 사용하기(우상단)로 닫기
      await page.evaluate(() => document.getElementById("growth-strip").click());
      await page.click("#ob-magic-btn");
      await page.click('[data-ob-choice="0"]');
      await page.click("#ob-after-magic");
      await page.click("#pw-close-top");
      assert.equal(await page.isVisible("#paywall-modal"), false);
      const s = await page.evaluate(() => window.MRI_PUBG_FUNNEL_SUMMARY());
      assert.equal(s.steps.find((x) => x.event === "paywall_view").count, 2);
      assert.equal(s.steps.find((x) => x.event === "onboarding_start").count, 1, "다시 보기는 시작으로 세지 않는다");
    });

    // 운영 키 없이 요약 API 를 일부러 부른 401 한 건은 시험이 의도한 것이라 뺀다
    const realErrors = errors.filter((e) => !e.includes("status of 401 (Unauthorized)"));
    assert.equal(errors.length - realErrors.length <= 1, true);
    assert.deepEqual(realErrors, [], `콘솔 에러: ${realErrors.join(" | ")}`);
    await context.close();

    // ── 나중에(건너뛰기) → 재방문 시 자동 진입 안 함 ──
    const ctx2 = await newContext(browser, base, mobile);
    const p2 = await ctx2.newPage();
    await p2.goto(`${base}/pubg-app`, { waitUntil: "networkidle" });
    await p2.waitForSelector("#ob-root.open");
    await p2.click("#ob-skip");
    assert.equal(await p2.isVisible("#ob-root"), false);
    await p2.reload({ waitUntil: "networkidle" });
    await p2.waitForTimeout(300);
    assert.equal(await p2.isVisible("#ob-root"), false);
    assert.equal(await p2.textContent("#growth-strip-go"), "진단하기 ›");
    results.push("나중에 → 재방문 자동 진입 없음 · 진단하기 진입점");
    await ctx2.close();

    // ── 데스크톱 1280×900: 430px 셸 안에 페이월 ──
    const ctx3 = await newContext(browser, base, { viewport: { width: 1280, height: 900 } });
    await ctx3.addInitScript(() => localStorage.setItem("mri_pubg_app_growth_v1", JSON.stringify({
      answers: { mode: "normal", tier: "bsg", damage: 180, death: "comms", map: "taego", hours: "lt1", goal: "diamond" }, completedAt: "2026-12-04T00:00:00.000Z",
    })));
    const p3 = await ctx3.newPage();
    await p3.goto(`${base}/pubg-app`, { waitUntil: "networkidle" });
    await p3.click("#growth-strip");
    await p3.waitForSelector(".ob-result-line");
    assert.deepEqual(await layoutIssues(p3, "#ob-root"), []);
    await shot(p3, "16-desktop-growth-result.png");
    results.push("데스크톱 430px 셸 결과 화면");
    await ctx3.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
  for (const r of results) console.log(`  ✓ ${r}`);
  console.log(`[pubg-app-growth-e2e] PASS ${results.length}${SHOTS ? ` · 스크린샷 ${SHOTS}` : ""}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
