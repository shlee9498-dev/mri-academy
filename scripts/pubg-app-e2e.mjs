#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 3 · 4 · 5 Playwright E2E — 모바일 390×844 · 데스크톱 1280×900 · 콘솔 에러 0건
//   Phase 4: 30초 복기창(최근 전적 1클릭 · 요약 · 추천 문제 · 공유카드 PNG) · 3분 루틴 · 배지 · 오프라인 셸 · 설정/데이터 삭제
//   Phase 5: 콜아웃 사전(초성 검색 · 즐겨찾기 · 3초 퀴즈 연결) · GmI 폭파 라이브 카드(고정 응답 · XSS 닉네임 · 실패 폴백)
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
const { mountPubgApp, mountPubgAppScenes } = require(path.join(ROOT, "pubg-app.cjs"));

const shotsIdx = process.argv.indexOf("--shots");
const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

function startServer() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  // Phase 4: 최근 전적 1클릭은 가짜 PUBG 응답으로 돌린다(키 · 네트워크 없이 결정적)
  mountPubgApp(app, {
    recentMatch: async ({ nickname }) => (nickname === "E2E_Tester"
      ? { mapName: "Tiger_Main", gameMode: "squad-fpp", createdAt: "2026-12-03T11:00:00Z", kills: 4, damageDealt: 377.4, winPlace: 6 }
      : null),
  });
  const html = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
  app.get("/pubg-app", (req, res) => res.type("html").send(html));
  app.get("/pubg-app.webmanifest", (req, res) => res.type("application/manifest+json").send(fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8")));
  app.get("/sw-pubg-app.js", (req, res) => { res.setHeader("Cache-Control", "no-cache"); res.type("application/javascript").send(fs.readFileSync(path.join(ROOT, "sw-pubg-app.js"), "utf8")); });
  mountPubgAppScenes(app, { dir: path.join(ROOT, "pubg-app-scenes") });
  app.use("/img", express.static(path.join(ROOT, "img")));
  app.get("/favicon-32.png", (req, res) => res.sendFile(path.join(ROOT, "favicon-32.png")));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

const BOMB_URL = "https://worker-production-06b8.up.railway.app/bomb/live";
const XSS_NICK = "<img src=x onerror=window.__xss=1>";
const BOMB_FIXTURE = {
  ok: true, season: 1, room_name: "GmI", room_pw: "e2e-secret-pw", lobby_count: 3,
  active_match: {
    id: 7, status: "playing", a_avg_mmr: 1079.4, b_avg_mmr: 1079.8,
    team_a: [{ nick: XSS_NICK, rp: 1000, tier: "골드", wins: 1, losses: 0, mmr: 1180 }, { nick: "모트", rp: 1000, tier: "골드", wins: 0, losses: 1, mmr: 1152 }],
    team_b: [{ nick: "무리", rp: 1010, tier: "골드", wins: 2, losses: 0, mmr: 1180 }, { nick: "민기‮gnp.exe", rp: 990, tier: "골드", wins: 0, losses: 2, mmr: 1090 }],
  },
  last_match: null,
  season_top: [{ nick: "무리", rp: 1040, tier: "🥇 골드", wins: 4, losses: 1 }, { nick: "<script>alert(1)</script>", rp: 1020, tier: "골드", wins: 2, losses: 1 }],
};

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
  // Item #61 Phase 6: 첫 방문 성장 진단 온보딩은 pubg-app-growth-e2e.mjs 가 따로 본다 — 기존 흐름은 건너뛴 상태로 시작
  await context.addInitScript(() => {
    try { if (!localStorage.getItem("mri_pubg_app_growth_v1")) localStorage.setItem("mri_pubg_app_growth_v1", JSON.stringify({ skipped: true })); } catch { /* 저장소 막힘 */ }
  });
  await context.route(/^https:\/\/cdn\.jsdelivr\.net\//, (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  // Phase 5: 폭파 랭크전 라이브는 고정 응답(XSS 닉네임 · 방 비밀번호 포함)으로 돌린다 — bombMode 로 실패 응답 전환
  const bombCalls = { n: 0, mode: "ok" };
  await context.route(BOMB_URL, (route) => {
    bombCalls.n += 1;
    const body = bombCalls.mode === "ok" ? JSON.stringify(BOMB_FIXTURE) : "<html>gateway</html>";
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const results = [];
  const step = async (name, fn) => { await fn(); results.push(name); };

  await page.goto(`${base}/pubg-app`, { waitUntil: "networkidle" });

  await step("Phase 9 실사·무음 영상 · 3D 전술 스테이지 · 접이식 미니맵 렌더", async () => {
    await page.waitForFunction(() => {
      const v = document.getElementById("q-scene-video");
      const img = document.getElementById("q-scene-img");
      if (v && !v.hidden) return v.readyState >= 2 && v.muted === true;
      return Boolean(img && img.complete && img.naturalWidth >= 900);
    });
    assert.equal(await page.locator("#q-scene-viewport.is-3d").count(), 0, "풀이 전에는 평면 실전 화면");
    await page.click("#q-minimap-toggle");
    const svg = page.locator("#q-minimap svg.mm-svg");
    await svg.waitFor({ state: "visible" });
    const map = await svg.getAttribute("data-map");
    assert.ok(["erangel", "miramar", "taego", "rondo", "common"].includes(map));
    assert.ok((await page.locator("#q-minimap-scene").textContent()).includes("전술 미니맵"));
    const box = await svg.boundingBox();
    assert.ok(box.width > 200 && box.height > 100, "미니맵이 충분히 크다");
    await page.click("#q-minimap-toggle");
  });

  await step("오답 → 3D 전술 해설 자동 전개 · 오답노트 지도 카드 · 통계 서버 기록", async () => {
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
    await page.locator("#q-scene-viewport.is-3d").waitFor({ state: "visible" });
    assert.ok(await page.locator("#q-t3d-callouts .t3d-callout").count() >= 2, "3D 플로팅 콜아웃 라벨 표시");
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

  // ── Phase 4 ─────────────────────────────────────────────────────────────
  await step("Phase 4 데일리 3분 루틴 — 브리핑 1문항 기록 · 배지 6종 · 주간 목표 3개", async () => {
    await page.click('.nav-item[data-tab="briefing"]');
    await page.locator("#routine-card").waitFor({ state: "visible" });
    assert.equal(await page.locator("#routine-tasks .task-row").count(), 3);
    assert.equal((await page.locator('#routine-tasks [data-task="briefing"] .task-meta').textContent()).trim(), "1/5", "앞 단계에서 1문항 풀었다");
    assert.equal(await page.locator("#att-streak").textContent(), "1", "오늘 첫 활동으로 출석 1일");
    await page.click("#retention-more summary");
    assert.equal(await page.locator("#badge-grid .badge-tile").count(), 6);
    assert.equal(await page.locator("#weekly-goals .goal-row").count(), 3);
    assert.match(await page.locator("#retention-sync-note").textContent(), /서버 퀴즈 통계/);
  });

  await step("Phase 4 30초 복기창 — 최근 전적 1클릭 · 원인 필수 · 요약 3줄 · 추천 3문항 · 스파크라인", async () => {
    await page.click('.nav-item[data-tab="review"]');
    await page.waitForFunction(() => !document.getElementById("rm-load-btn").disabled);
    await page.fill("#rm-nick", "E2E_Tester");
    await page.selectOption("#rm-platform", "steam");
    const rm = page.waitForResponse((r) => r.url().includes("/api/pubg-app/recent-match"));
    await page.click("#rm-load-btn");
    assert.equal((await rm).status(), 200);
    await page.waitForFunction(() => document.getElementById("rev-kills").value === "4");
    assert.deepEqual(
      [await page.inputValue("#rev-dmg"), await page.inputValue("#rev-rank")],
      ["377", "6"],
    );
    assert.equal(await page.getAttribute('#rev-map-seg [data-map="taego"]', "aria-checked"), "true");
    // 사망 원인을 고르지 않으면 저장하지 않는다
    await page.locator("#quick-review-form").evaluate((f) => f.requestSubmit());
    await page.waitForFunction(() => /사망 원인/.test(document.getElementById("toast").textContent));
    assert.equal(await page.locator("#review-result").isHidden(), true);
    await page.click('#rev-cause-row [data-cause="intel"]');
    await page.locator("#quick-review-form").evaluate((f) => f.requestSubmit());
    await page.locator("#review-result").waitFor({ state: "visible" });
    assert.equal(await page.locator("#rr-lines li").count(), 3);
    assert.equal(await page.locator("#rr-recs .rec-item").count(), 3);
    assert.match(await page.locator("#rr-headline").textContent(), /정보부족/);
    assert.match(await page.locator("#rr-lines li").first().textContent(), /태이고 #6 · 4킬 · 377딜/);
    assert.equal(await page.getAttribute("#trend-spark svg.spark-svg", "data-points"), "1");
    assert.equal(await page.locator("#review-log-list .review-item").count(), 3, "예시 2건 + 새 복기 1건");
    assert.match(await page.locator("#review-count-badge").textContent(), /^1건$/, "예시는 내 기록 수에서 뺀다");
    assert.match(await page.locator("#review-log-list .review-item").first().textContent(), /전적 불러옴/);
  });

  await step("Phase 4 복기 공유카드 PNG 저장 · 추천 3문항 바로 풀기", async () => {
    const canvas = page.locator("#review-canvas");
    assert.deepEqual(await canvas.evaluate((c) => [c.width, c.height]), [1080, 1080]);
    const painted = await canvas.evaluate((c) => {
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const colors = new Set();
      for (let i = 0; i < d.length; i += 4 * 997) colors.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
      return colors.size;
    });
    assert.ok(painted > 3, "복기 카드가 실제로 그려졌다");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#rr-save-png")]);
    assert.match(dl.suggestedFilename(), /^mri-pubg-review-taego-\d{1,3}\.png$/);
    const head = fs.readFileSync(await dl.path()).subarray(0, 8);
    assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "PNG 시그니처");
    if (SHOTS) fs.copyFileSync(await dl.path(), path.join(SHOTS, `${vp.name}-review-card.png`));
    await page.click("#rr-solve-btn");
    await page.locator("#panel-briefing.active").waitFor();
    assert.equal(await page.locator("#quiz-progress").textContent(), "1 / 3");
    assert.equal(await page.locator("#q-retry-tag").textContent(), "복기 추천 문제");
    const routine = await page.locator('#routine-tasks [data-task="review"]').getAttribute("class");
    assert.match(routine, /done/, "루틴의 복기 항목이 완료로 바뀐다");
  });

  await step("Phase 4 오프라인 셸 — 서비스워커 제어 · 네트워크 끊김에도 앱이 열린다 · /api 는 가로채지 않음", async () => {
    await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/pubg-app")).scope);
    assert.ok(scope.endsWith("/pubg-app"), scope);
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      const c = await caches.open(keys.find((k) => k.startsWith("mri-pubg-app-shell-")));
      return (await c.keys()).map((r) => new URL(r.url).pathname);
    });
    assert.ok(cached.includes("/pubg-app"));
    assert.equal(cached.some((p) => p.startsWith("/api/")), false, "API 응답은 캐시하지 않는다");
    const before = errors.length;
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#routine-card").waitFor({ state: "visible" });
    assert.equal(await page.locator("#topbar-title").textContent(), "3초 브리핑");
    await page.waitForTimeout(300);
    await context.setOffline(false);
    // 오프라인 동안 브라우저가 남기는 「연결 끊김」 네트워크 로그만 걷어 낸다(앱 오류는 그대로 남는다)
    const offlineNoise = errors.splice(before).filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError/.test(e));
    errors.push(...offlineNoise);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#routine-card").waitFor({ state: "visible" });
  });

  await step("Phase 5 콜아웃 사전 — 초성 검색 · 맵/상황 필터 · 즐겨찾기 저장 · 바로 3초 퀴즈", async () => {
    await page.click('.nav-item[data-tab="briefing"]');
    const card = page.locator("#callout-dict-card");
    await card.scrollIntoViewIfNeeded();
    assert.match(await page.locator("#dict-count").textContent(), /^7\d개$/);
    await page.fill("#dict-q", "ㅍㅊㅋ");
    await page.waitForFunction(() => document.querySelector("#dict-list .dict-item .dict-term")?.textContent === "포친키");
    await page.fill("#dict-q", "smoke");
    await page.waitForFunction(() => document.querySelector("#dict-list .dict-item .dict-term")?.textContent === "연막 브리지");
    await page.fill("#dict-q", "");
    await page.click('#dict-map-row [data-key="rondo"]');
    await page.click('#dict-tag-row [data-key="fight"]');
    const terms = await page.locator("#dict-list .dict-term").allTextContents();
    assert.ok(terms.length >= 5 && terms.includes("자데나 시티"), terms.join(","));
    // 즐겨찾기 → 내 단어장 필터 → 새로고침 뒤에도 남는다
    await page.locator('#dict-list .dict-item[data-id="cd-r01"] .fav-btn').click();
    assert.equal(await page.locator('#dict-list .dict-item[data-id="cd-r01"] .fav-btn').getAttribute("aria-pressed"), "true");
    await page.reload({ waitUntil: "networkidle" });
    await page.click('#dict-map-row [data-key="fav"]');
    assert.deepEqual(await page.locator("#dict-list .dict-term").allTextContents(), ["자데나 시티"]);
    assert.equal(await page.locator("#dict-fav-count").textContent(), "★ 1");
    await page.locator('#dict-list .dict-item[data-id="cd-r01"] .dict-practice').click();
    await page.locator("#quiz-card").waitFor({ state: "visible" });
    assert.equal(await page.locator("#q-cat-tag").textContent(), "건물·창문");
    assert.match(await page.locator("#quiz-progress").textContent(), /^1 \/ 5$/);
  });

  await step("Phase 5 GmI 폭파 라이브 — 30초 폴링 카드 · 텍스트 이스케이프 · 방 비밀번호 미노출 · 실패 시 조용한 폴백", async () => {
    await page.click('.nav-item[data-tab="community"]');
    await page.waitForFunction(() => document.querySelectorAll("#bomb-team-a .bomb-player").length === 2);
    assert.match(await page.locator("#bomb-headline").textContent(), /LIVE · 시즌 1 5v5 경기 중 · 평균 MMR 1079 vs 1080/);
    assert.equal(await page.locator("#bomb-team-a .bomb-player .nk").first().textContent(), "<img src=x onerr…", "닉네임은 16자에서 잘리고 글자 그대로 보인다");
    assert.equal(await page.locator("#bomb-live-card img, #bomb-live-card script").count(), 0, "응답 문자열이 태그로 해석되지 않는다");
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    const cardText = await page.locator("#bomb-live-card").textContent();
    assert.ok(!cardText.includes("e2e-secret-pw") && !cardText.includes("‮"), "방 비밀번호 · 방향 덮어쓰기 문자 미노출");
    assert.equal(await page.locator("#bomb-top-list .bomb-rank").count(), 2);
    assert.match(await page.locator("#bomb-top-list .bomb-rank").first().textContent(), /1무리 · 🥇 골드1040RP · 4승 1패/);
    const link = page.locator("#bomb-discord-btn");
    assert.equal(await link.getAttribute("href"), "https://discord.gg/YfZD8d22wJ");
    assert.match(await link.getAttribute("rel"), /noopener/);
    // 이상 응답(HTML) → 마지막 정상 화면 유지 + 「연결 끊김」만 표시 · 콘솔 에러 0
    bombCalls.mode = "broken";
    const before = bombCalls.n;
    await page.click('.nav-item[data-tab="briefing"]');
    await page.click('.nav-item[data-tab="community"]');
    await page.waitForFunction(() => /연결 끊김/.test(document.getElementById("bomb-updated").textContent));
    assert.ok(bombCalls.n > before);
    assert.equal(await page.locator("#bomb-team-a .bomb-player").count(), 2, "마지막 정상 데이터 유지");
    bombCalls.mode = "ok";
    // 다른 탭에서는 폴링하지 않는다
    await page.click('.nav-item[data-tab="briefing"]');
    const idle = bombCalls.n;
    await page.waitForTimeout(400);
    assert.equal(bombCalls.n, idle);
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
    await page.click('.nav-item[data-tab="review"]');
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-review.png`), fullPage: true });
  }

  await step("Phase 4 설정 — 개인정보 · 약관 · UGC 정책 원클릭 · 확인 전 삭제 잠금 · 서버+기기 데이터 삭제", async () => {
    await page.click('.nav-item[data-tab="briefing"]');
    await page.click("#open-settings-btn");
    await page.locator("#settings-modal.open").waitFor();
    assert.equal(await page.locator('#settings-modal a[href="/privacy.html"]').count(), 1);
    assert.equal(await page.locator('#settings-modal a[href="/terms.html"]').count(), 1);
    assert.match(await page.locator("#set-ugc").textContent(), /3명이 신고/);
    assert.equal(await page.isDisabled("#erase-all-btn"), true);
    assert.equal(await page.isDisabled("#erase-local-btn"), true);
    await page.click("#settings-modal [data-close-modal]");
    // 푸터 링크로 UGC 정책 바로 열기
    await page.locator('.legal-foot [data-open-settings="set-ugc"]').click();
    await page.locator("#settings-modal.open").waitFor();
    await page.check("#erase-agree");
    assert.equal(await page.isDisabled("#erase-all-btn"), false);
    const before = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("mri_pubg_app_")).length);
    assert.ok(before >= 4, `기기 기록 ${before}개`);
    const del = page.waitForResponse((r) => r.url().endsWith("/api/pubg-app/data/delete"));
    const nav = page.waitForNavigation({ waitUntil: "networkidle" });
    await page.click("#erase-all-btn");
    const body = await (await del).json();
    assert.equal(body.ok, true);
    assert.ok(body.erased.stats >= 1 && body.erased.profile === 1 && body.erased.posts >= 1, JSON.stringify(body.erased));
    await nav;
    await page.locator("#routine-card").waitFor({ state: "visible" });
    assert.equal(await page.locator("#att-streak").textContent(), "0");
    await page.click('.nav-item[data-tab="review"]');
    assert.equal(await page.locator("#review-count-badge").textContent(), "0건");
    // 성장 진단 키는 이 시험의 addInitScript 가 새로고침마다 「건너뜀」으로 다시 심는 값뿐이어야 한다(진단 응답은 지워짐)
    const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("mri_pubg_app_") && !k.startsWith("mri_pubg_app_viewer")
      && !(k === "mri_pubg_app_growth_v1" && localStorage.getItem(k) === JSON.stringify({ skipped: true }))));
    assert.deepEqual(left, [], "새 기기 열쇠 말고는 남은 기록이 없다");
    await page.click('.nav-item[data-tab="community"]');
    await page.waitForFunction(() => document.querySelectorAll("#cm-list .cm-card").length > 0);
    const mine = await page.evaluate((name) => [...document.querySelectorAll("#cm-list .cm-card")].some((c) => c.textContent.includes(name)), vp.name);
    assert.equal(mine, false, "내가 쓴 글이 서버에서 사라졌다");
  });

  await context.close();
  assert.deepEqual(errors, [], `${vp.name} 콘솔 에러 0건`);
  return results;
}

const { server, base } = await startServer();
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {});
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
