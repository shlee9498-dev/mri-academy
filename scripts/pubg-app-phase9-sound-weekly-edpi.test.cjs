"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 9 종합 단위 시험 —
//   1) 실전 전장 사운드·방향/거리 판단 훈련 (순수 WebAudio API 합성 · 외부 음원 0건 · 8상황)
//      · 스테레오 패닝/로우패스/시각 파형 폴백 · 3지선다 채점 · 오답/정답 기록 · 금지어/이모지 0
//   2) 주간 성장 리포트 & 3분 루틴 출석 트래커 (localStorage 전용 · 서버 DB 쓰기 0)
//      · KST 월~일 7일 출석 보드 · 1클릭 출석/자동 출석 · 브리핑/4맵/사운드 점수 · 목표 달성률
//      · Phase 8 주간 성장 PNG 공유 카드(Canvas spec) 자동 연동 검증
//   3) 내 감도 eDPI 계산기 & 이무리 추천 범위 자동 진단 (Phase 8 감도 기록장 양방향 연동)
//      · 저감도 / 이무리 추천 범위(280~480) / 고감도 분류 · 360도 거리 · 밸런스 지수 · 1클릭 기록장 메모
//   4) 실사 현장 사진(view_01..12) + 공식 HD 위성 지형(map_01..12) 매니페스트 · HTTP 200 서빙 · 흰 격자 SVG 퇴출
//   5) 디자인 SSOT · XSS(innerHTML 0) · 서버 DB 쓰기 0 · 유튜브 링크 0 · 정본 동기화 감사
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { build: buildSite } = require("./build-site.cjs");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const VIS = require("../pubg-app-visuals.js");
const { mountPubgApp, mountPubgAppScenes } = require("../pubg-app.cjs");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");
const MANIFEST_RAW = fs.readFileSync(path.join(ROOT, "pubg-app-media-manifest.json"), "utf8");
const MANIFEST = JSON.parse(MANIFEST_RAW);

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const FORBIDDEN_COPY_RE = /(?<!안전)핀|솔로|!!|~~|전술적 우위|사령탑|역산·노힐|확보한다|한 치 오차|극대화|압도적|뇌지컬|마에스트로|정본 콜|정본 브리핑|확실하게|완벽하게|완벽히|체계적으로|특별한|최고의|함께 성장|여러분의|무조건|100% 보장|youtube\.com|youtu\.be/i;

function isWebpBuffer(buf) {
  return buf.length >= 12
    && buf.subarray(0, 4).toString("ascii") === "RIFF"
    && buf.subarray(8, 12).toString("ascii") === "WEBP";
}

// ── 1) 실전 전장 사운드·방향/거리 판단 훈련 (8상황 · 순수 WebAudio 파라미터) ──
test("Phase 9-1: 사운드 방향/거리 훈련 8상황 · WebAudio 파라미터 · 시각 파형 · 채점/상태", () => {
  assert.equal(BANK.SOUND_DRILL_SCENARIOS.length, 8);
  assert.equal(DATA.SOUND_DRILL_SCENARIOS, BANK.SOUND_DRILL_SCENARIOS);

  const ids = new Set();
  const cats = { footstep: 0, gunshot: 0 };
  const dirs = new Set();
  for (const sc of BANK.SOUND_DRILL_SCENARIOS) {
    assert.ok(Object.isFrozen(sc));
    assert.equal(ids.has(sc.id), false, `중복 ID: ${sc.id}`);
    ids.add(sc.id);
    cats[sc.category] += 1;
    dirs.add(sc.direction);
    assert.equal(sc.choices.length, 3);
    assert.deepEqual(sc.choices.map((c) => c.key), ["A", "B", "C"]);
    assert.ok(sc.correctIndex >= 0 && sc.correctIndex <= 2);

    // 순수 WebAudio 파라미터 검증 (외부 음원 URL 없음)
    assert.ok(sc.synth.pan >= -1 && sc.synth.pan <= 1);
    assert.ok(sc.synth.lowpassHz >= 800 && sc.synth.lowpassHz <= 6000);
    assert.ok(sc.synth.gain > 0 && sc.synth.gain <= 1);
    assert.ok(sc.synth.pulseCount >= 1 && sc.synth.pulseCount <= 8);

    // 무음/헤드폰 미착용 시각 파형 폴백 검증
    assert.ok(sc.visualWave.leftPct >= 0 && sc.visualWave.leftPct <= 100);
    assert.ok(sc.visualWave.centerPct >= 0 && sc.visualWave.centerPct <= 100);
    assert.ok(sc.visualWave.rightPct >= 0 && sc.visualWave.rightPct <= 100);
    assert.ok(sc.visualWave.cueTag.length >= 6);

    const texts = [sc.title, sc.cueHint, sc.visualWave.cueTag, sc.explain, sc.tip, ...sc.choices.map((c) => c.label)];
    for (const t of texts) {
      assert.equal(EMOJI_RE.test(t), false, `${sc.id} 이모지 금지: ${t}`);
      assert.equal(FORBIDDEN_COPY_RE.test(t), false, `${sc.id} 금지 문구 위반: ${t}`);
    }
  }
  assert.equal(cats.footstep, 4);
  assert.equal(cats.gunshot, 4);
  assert.deepEqual([...dirs].sort(), ["front", "left", "right"]);

  // 채점 & 상태 전이
  const sc0 = BANK.SOUND_DRILL_SCENARIOS[0];
  const okRes = BANK.gradeSoundDrillAnswer({ scenarioId: sc0.id, choiceIndex: sc0.correctIndex });
  assert.equal(okRes.isCorrect, true);
  assert.equal(okRes.score, 100);
  DATA.assertNoForbiddenKeys(okRes);

  const wrongRes = BANK.gradeSoundDrillAnswer({ scenarioId: sc0.id, choiceIndex: (sc0.correctIndex + 1) % 3 });
  assert.equal(wrongRes.isCorrect, false);
  assert.equal(wrongRes.score, 35);

  let st = BANK.normalizeSoundDrillState(null);
  st = BANK.recordSoundDrillAttempt(st, okRes);
  st = BANK.recordSoundDrillAttempt(st, wrongRes);
  assert.equal(st.totalRuns, 2);
  assert.equal(st.correctRuns, 1);
  assert.equal(st.accuracyPct, 50);
  assert.deepEqual(st.solvedIds, [sc0.id]);
});

// ── 2) 주간 성장 리포트 & 3분 루틴 출석 트래커 + PNG 카드 연동 ──
test("Phase 9-2: KST 월~일 7일 출석 보드 · 자동 출석 · 목표 달성률 · 주간 PNG 카드 연동", () => {
  // 2026-12-13 13:00 KST (일요일) -> 월 12-07 ~ 일 12-13
  const sunKst = new Date("2026-12-13T04:00:00Z");
  const week = BANK.getKstWeekDates(sunKst);
  assert.equal(week.days.length, 7);
  assert.equal(week.todayKey, "2026-12-13");
  assert.equal(week.weekStartKey, "2026-12-07");
  assert.equal(week.weekEndKey, "2026-12-13");
  assert.deepEqual(week.days.map((d) => d.dayLabel), ["월", "화", "수", "목", "금", "토", "일"]);
  assert.equal(week.days[6].isToday, true);

  let st = BANK.normalizeWeeklyReportState(null);
  assert.equal(st.goal.targetDays, 5);
  assert.equal(st.goal.targetScore, 85);

  // 4일 출석 찍기 (월·수·금·오늘)
  for (const [dk, src] of [["2026-12-07", "briefing"], ["2026-12-09", "tactical"], ["2026-12-11", "sound"], ["2026-12-13", "manual"]]) {
    const r = BANK.markWeeklyAttendance(st, { dateKey: dk, source: src, nowDate: sunKst });
    assert.equal(r.newlyStamped, true);
    st = r.state;
  }
  // 중복 출석은 idempotent
  const dup = BANK.markWeeklyAttendance(st, { dateKey: "2026-12-13", source: "sound", nowDate: sunKst });
  assert.equal(dup.newlyStamped, false);
  st = dup.state;
  assert.deepEqual(st.stamps["2026-12-13"].sources, ["manual", "sound"]);

  st = BANK.updateWeeklyGoal(st, { targetDays: 4, targetScore: 80 });
  const summary = BANK.summarizeWeeklyReport(st, { briefingPct: 88, tacticalPct: 92, soundPct: 84 }, sunKst);
  assert.equal(summary.attendedDays, 4);
  assert.equal(summary.targetDays, 4);
  assert.equal(summary.attendancePct, 100);
  assert.equal(summary.overallAvg, 88);
  assert.equal(summary.goalCompletionPct, 100);
  assert.equal(summary.goalMet, true);
  DATA.assertNoForbiddenKeys(summary);

  // Phase 8 주간 성장 PNG 공유 카드에 출석·목표 연동 검증
  const spec = VIS.buildWeeklyGrowthCardSpec({
    nickname: "주간출석러",
    weekLabel: "2026-12-13 주간",
    tierLevel: 5,
    tierLabel: "개념 크리스탈",
    conceptScore: 85,
    tacticalPct: 92,
    tacticalSolved: 8,
    briefingPct: 88,
    briefingGrade: "A",
    weeklyAttendedDays: summary.attendedDays,
    weeklyTargetDays: summary.targetDays,
    weeklyGoalPct: summary.goalCompletionPct,
    weeklyGoalText: summary.goalText,
  });
  assert.equal(spec.weeklyAttendedDays, 4);
  assert.equal(spec.weeklyTargetDays, 4);
  assert.equal(spec.weeklyGoalPct, 100);
  const textOps = spec.ops.filter((o) => typeof o.text === "string").map((o) => o.text);
  assert.ok(textOps.some((t) => t.includes("3분 루틴 주간 출석 4 / 4일")), "PNG 카드에 주간 출석 반영");
  for (const t of textOps) {
    assert.equal(EMOJI_RE.test(t), false);
    assert.equal(/youtube\.com|youtu\.be/i.test(t), false);
  }
});

// ── 3) 내 감도 eDPI 계산기 & 이무리 추천 범위 자동 진단 + 기록장 연동 ──
test("Phase 9-3: 감도 eDPI 계산 · 저/추천/고 3구간 자동 진단 · 감도 기록장 1클릭 저장 연동", () => {
  const lowDiag = BANK.diagnosePubgEdpi({ dpi: 400, general: 35, vertical: 1.0, ads: 35 });
  assert.equal(lowDiag.tierKey, "low");
  assert.equal(lowDiag.inMuriRange, false);
  assert.ok(lowDiag.edpi < 280);

  const recDiag = BANK.diagnosePubgEdpi({ dpi: 800, general: 35, vertical: 1.2, ads: 35, x4: 35 });
  assert.equal(recDiag.tierKey, "recommended");
  assert.equal(recDiag.badgeLabel, "이무리 추천 범위");
  assert.equal(recDiag.inMuriRange, true);
  assert.ok(recDiag.edpi >= 280 && recDiag.edpi <= 480);
  assert.ok(recDiag.cm360 >= 30 && recDiag.cm360 <= 52);
  assert.ok(recDiag.balanceIndex >= 85);
  DATA.assertNoForbiddenKeys(recDiag);

  const highDiag = BANK.diagnosePubgEdpi({ dpi: 1600, general: 50, vertical: 1.2, ads: 50 });
  assert.equal(highDiag.tierKey, "high");
  assert.equal(highDiag.inMuriRange, false);
  assert.ok(highDiag.edpi > 480);

  // 1클릭 기록장 저장 메모 + Phase 8 Settings Diary 연동
  const note = BANK.buildEdpiDiaryNote(recDiag);
  assert.ok(note.includes("이무리 추천 범위"));
  const diary = BANK.saveSettingsDiarySnapshot(null, { dpi: 800, general: 35, vertical: 1.2, ads: 35, x1: 35 }, note);
  assert.equal(diary.state.history.length, 1);
  assert.equal(diary.entry.note, note);

  for (const d of [lowDiag, recDiag, highDiag]) {
    for (const txt of [d.badgeLabel, d.headline, d.recoilTip, d.trackingTip, d.scopeBalanceTip, d.recommendedAction]) {
      assert.equal(EMOJI_RE.test(txt), false, `eDPI 이모지 금지: ${txt}`);
      assert.equal(FORBIDDEN_COPY_RE.test(txt), false, `eDPI 금지어 위반: ${txt}`);
    }
  }
});

// ── 4) 24장 실사 현장 사진 + HD 위성 지형 매니페스트 · HTTP 200 서빙 · 흰 격자 SVG 퇴출 ──
test("Phase 9-4: 24장 실제 배그 현장/위성 WebP 실파일 · 매니페스트 로컬경로 0건 · HTTP 200 · 흰 격자 퇴출", async () => {
  // 매니페스트에 절대 Windows 경로(C:\...)나 사용자 해시 누출 0건 검증
  assert.equal(/[A-Z]:\\|Users\\|자비스/.test(MANIFEST_RAW), false, "로컬 Windows 경로 누출 금지");
  assert.equal(MANIFEST.defaultView, "real_photo");
  DATA.assertNoForbiddenKeys(MANIFEST);

  const scIds = BANK.TACTICAL_4MAP_SCENARIOS.map((s) => s.id);
  assert.equal(scIds.length, 12);
  for (const id of scIds) {
    const entry = MANIFEST.scenarios[id];
    assert.ok(entry, `매니페스트 누락: ${id}`);
    assert.match(entry.real_photo, /^\/assets\/pubg-app\/tactical\/view_\d{2}\.webp$/);
    assert.match(entry.real_map, /^\/assets\/pubg-app\/tactical\/map_\d{2}\.webp$/);
    assert.ok(entry.view_note && entry.view_note.length >= 6);

    const viewAbs = path.join(ROOT, entry.real_photo.replace(/^\//, ""));
    const mapAbs = path.join(ROOT, entry.real_map.replace(/^\//, ""));
    assert.ok(fs.existsSync(viewAbs), `현장 사진 실파일 없음: ${viewAbs}`);
    assert.ok(fs.existsSync(mapAbs), `위성 지형 실파일 없음: ${mapAbs}`);
    assert.ok(isWebpBuffer(fs.readFileSync(viewAbs)), `WebP 시그니처: ${entry.real_photo}`);
    assert.ok(isWebpBuffer(fs.readFileSync(mapAbs)), `WebP 시그니처: ${entry.real_map}`);

    // resolveTacticalScenarioMedia 안전 경로 검증 (XSS/외부 URL 차단)
    const dirty = BANK.resolveTacticalScenarioMedia(id, {
      scenarios: { [id]: { real_photo: "javascript:alert(1)", real_map: "https://evil.example/a.webp" } },
    });
    assert.equal(dirty.real_photo, entry.real_photo, "외부/XSS 경로 차단 후 정본 폴백");
    assert.equal(dirty.real_map, entry.real_map, "외부/XSS 경로 차단 후 정본 폴백");
  }

  // Cloudflare Pages build-site dist/<url> 경로 24장 전수 일치 회귀 검증 (404 차단)
  const distOut = fs.mkdtempSync(path.join(os.tmpdir(), "pubg-p9-dist-"));
  try {
    buildSite({ out: distOut });
    assert.ok(fs.existsSync(path.join(distOut, "pubg-app-media-manifest.json")), "dist/pubg-app-media-manifest.json 존재");
    for (const id of scIds) {
      const e = MANIFEST.scenarios[id];
      for (const u of [e.real_photo, e.real_map]) {
        const distFile = path.join(distOut, u.replace(/^\//, ""));
        assert.ok(fs.existsSync(distFile), `dist/${u.replace(/^\//, "")} 실재 확인`);
        assert.ok(isWebpBuffer(fs.readFileSync(distFile)), `dist WebP 헤더 확인: ${u}`);
      }
    }
  } finally {
    fs.rmSync(distOut, { recursive: true, force: true });
  }

  // SVG 오버레이가 흰 배경/가짜 격자(tb-grid)를 영구 퇴출했는지 검증
  const overlaySvg = VIS.renderTacticalBoardSvg(BANK.TACTICAL_4MAP_SCENARIOS[0], { selectedKey: "A", revealCorrectKey: "A" });
  assert.ok(overlaySvg.includes('data-overlay="satellite"'), "위성 오버레이 전용 SVG 표시");
  assert.equal(overlaySvg.includes("tb-grid"), false, "흰 배경 가짜 격자(tb-grid) 영구 퇴출");

  // Express 실서버 HTTP 200 & 경로 조작 404 검증
  const app = express();
  app.use(express.json());
  mountPubgApp(app, {});
  mountPubgAppScenes(app, {});
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const mRes = await fetch(`${base}/pubg-app-media-manifest.json`);
    assert.equal(mRes.status, 200);
    const mBody = await mRes.json();
    assert.equal(Object.keys(mBody.scenarios).length, 12);

    const apiMRes = await fetch(`${base}/api/pubg-app/media-manifest`);
    assert.equal(apiMRes.status, 200);

    for (const id of ["tm-erangel-1", "tm-miramar-1", "tm-taego-1", "tm-rondo-1"]) {
      const e = MANIFEST.scenarios[id];
      for (const u of [e.real_photo, e.real_map]) {
        const res = await fetch(`${base}${u}`);
        assert.equal(res.status, 200, `${u} HTTP 200`);
        assert.match(res.headers.get("content-type") || "", /image\/webp/);
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      }
    }
    for (const bad of ["/assets/pubg-app/tactical/..%2Fserver.js", "/assets/pubg-app/tactical/missing.webp"]) {
      const res = await fetch(`${base}${bad}`);
      assert.equal(res.status, 404, `차단: ${bad}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ── 5) Phase 9 HTML DOM · 디자인 SSOT · XSS · 서버 DB 쓰기 0 · 정본 동기화 감사 ──
test("Phase 9 감사: DOM 요소 · 이모지/네온/유튜브 0 · XSS(innerHTML 0) · 서버 DB 쓰기 0 · 인라인 동기화", () => {
  for (const id of [
    "tb-view-toggle", "tb-tab-photo", "tb-tab-map", "tb-media-frame", "tb-photo-panel", "tb-photo-img", "tb-map-panel", "tb-map-img", "tb-landmark-pill",
    "sound-drill-card", "snd-play-btn", "snd-spatial-row", "snd-fallback-note", "snd-options", "snd-explain-box", "snd-tip-box",
    "weekly-report-card", "wk-stamp-grid", "wk-checkin-btn", "wk-sync-card-btn", "wk-score-bars", "wk-goal-days", "wk-goal-score", "wk-goal-presets",
    "edpi-diag-card", "edpi-tier-badge", "edpi-val-main", "edpi-val-cm", "edpi-val-balance", "edpi-meter-marker", "edpi-diag-box",
    "edpi-in-dpi", "edpi-in-general", "edpi-in-ads", "edpi-in-vertical", "edpi-scope-strip", "edpi-save-diary-btn", "edpi-apply-muri-btn",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `Phase 9 DOM 누락: #${id}`);
  }

  // Phase 9 HTML 영역 이모지 0 · 유튜브 0
  const p9HtmlStart = HTML.indexOf('id="tactical-4map-card"');
  const p9HtmlEnd = HTML.indexOf('id="panel-tier"', p9HtmlStart);
  assert.ok(p9HtmlStart > 0 && p9HtmlEnd > p9HtmlStart);
  const p9Html = HTML.slice(p9HtmlStart, p9HtmlEnd);
  assert.equal(EMOJI_RE.test(p9Html), false, "Phase 9 HTML 이모지 금지");
  assert.equal(/youtube\.com|youtu\.be/i.test(p9Html), false, "Phase 9 HTML 유튜브 링크 금지");

  // Phase 9 CSS 네온 글로우 0
  const p9CssStart = HTML.indexOf("/* Item #61 Phase 9:");
  const p9CssEnd = HTML.indexOf("/* Item #61 Phase 6:", p9CssStart);
  assert.ok(p9CssStart > 0 && p9CssEnd > p9CssStart);
  const p9Css = HTML.slice(p9CssStart, p9CssEnd);
  assert.equal(/text-shadow|neon|drop-shadow/i.test(p9Css), false, "Phase 9 CSS 네온 글로우 금지");

  // Phase 9 JS 블록: innerHTML 0 · 서버 DB 쓰기 0 · console.log 0 · streakState 정상 참조
  const p9JsStart = HTML.indexOf("// ── Item #61 Phase 9-1:");
  const p9JsEnd = HTML.indexOf("// ── 초기 렌더", p9JsStart);
  assert.ok(p9JsStart > 0 && p9JsEnd > p9JsStart);
  const p9Js = HTML.slice(p9JsStart, p9JsEnd);
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(p9Js), false, "Phase 9 JS XSS sink 0건");
  assert.equal(/fetch\s*\(|\/api\//.test(p9Js), false, "Phase 9 JS 서버 DB 쓰기 0건");
  assert.equal(/console\.(log|debug)\(/.test(p9Js), false, "Phase 9 JS console.log 0건");
  assert.ok(p9Js.includes("createStereoPanner") && p9Js.includes("createBiquadFilter"), "순수 WebAudio API 합성 노드 확인");
  assert.ok(HTML.includes("renderT4mMedia(cur.sc, currentT4mOverlayOpts(cur.sc))"), "비동기 매니페스트 재렌더 시 활성 오버레이 옵션 보존");

  // 정본 ↔ HTML 인라인 동기화 일치
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 인라인 동기화`);
  }
});
