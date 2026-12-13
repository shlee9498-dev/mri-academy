"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 9 종합 단위 시험 —
//   1) 실제 배그 리플레이 순수 게임 사운드 퀴즈 (6세트 · 실사 16:9 + 실제 MP3 · 스포일러 0%)
//      · 비균일 정답 인덱스 · 가짜 WebAudio/L·C·R 방향 퍼센트 바·정답 스포일러 영구 퇴출
//      · 4지선다 채점 · 풀이 후 1줄 사운드 팁 공개 · /assets/pubg-app/sound/* HTTP 200 & Range 206
//   2) 주간 성장 리포트 & 3분 루틴 출석 트래커 (localStorage 전용 · 서버 DB 쓰기 0)
//      · KST 월~일 7일 출석 보드 · 1클릭 출석/자동 출석 · 브리핑/4맵/사운드 점수 · 목표 달성률
//      · Phase 8 주간 성장 PNG 공유 카드(Canvas spec) 자동 연동 검증
//   3) 내 감도 eDPI 계산기 & 이무리 추천 범위 자동 진단 (Phase 8 감도 기록장 양방향 연동)
//      · 저감도 / 이무리 추천 범위(280~480) / 고감도 분류 · 360도 거리 · 밸런스 지수 · 1클릭 기록장 메모
//   4) 실사 현장 사진(view_01..12 · 4종 무HUD 프리캠 업그레이드) + 공식 HD 위성 지형(map_01..12)
//      · MRI #배그맵정보 정본 콜아웃(혓바닥·벌목장·포능·단풍능·북로능·갈빗대·시장능·비닐집·사과집·북산사 서능)
//      · dist 24장 전술 + 12개 사운드 에셋 전수 일치 · HTTP 200 서빙 · 흰 격자 SVG 퇴출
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

function isMp3Buffer(buf) {
  return buf.length >= 4 && (
    buf.subarray(0, 3).toString("ascii") === "ID3"
    || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  );
}

// ── 1) 실제 배그 리플레이 순수 게임 사운드 퀴즈 (6세트 · <audio> 실제 MP3 · 스포일러 0%) ──
test("Phase 9-1: 실제 인게임 사운드 퀴즈 6세트 · 비균일 정답 인덱스 · 스포일러/가짜합성 0건 · 채점/상태", () => {
  assert.equal(BANK.SOUND_DRILL_CONFIG.total, 6);
  assert.equal(BANK.SOUND_DRILL_CONFIG.mode, "real_audio");
  assert.equal(BANK.SOUND_DRILL_SCENARIOS.length, 6);
  assert.equal(DATA.SOUND_DRILL_SCENARIOS, BANK.SOUND_DRILL_SCENARIOS);

  const ids = new Set();
  const correctIndices = [];
  for (const sc of BANK.SOUND_DRILL_SCENARIOS) {
    assert.ok(Object.isFrozen(sc));
    assert.equal(ids.has(sc.id), false, `중복 ID: ${sc.id}`);
    ids.add(sc.id);
    assert.match(sc.id, /^sq_0[1-6]$/);
    assert.match(sc.image, /^\/assets\/pubg-app\/sound\/sq_0[1-6]\.webp$/);
    assert.match(sc.audio, /^\/assets\/pubg-app\/sound\/sq_0[1-6]\.mp3$/);
    assert.equal(sc.choices.length, 4);
    assert.deepEqual(sc.choices.map((c) => c.key), ["A", "B", "C", "D"]);
    assert.ok(sc.correctIndex >= 0 && sc.correctIndex <= 3);
    correctIndices.push(sc.correctIndex);

    // 가짜 WebAudio synth / 방향 퍼센트 파형 / 스포일러 필드 영구 제거 확인
    assert.equal(sc.synth, undefined, `${sc.id} 가짜 synth 파라미터 금지`);
    assert.equal(sc.visualWave, undefined, `${sc.id} 가짜 visualWave 방향 막대 금지`);
    assert.equal(sc.cueHint, undefined, `${sc.id} 사전 스포일러 cueHint 금지`);

    // 실파일(WebP + MP3) 존재 및 바이너리 헤더 검증
    const imgAbs = path.join(ROOT, sc.image.replace(/^\//, ""));
    const audAbs = path.join(ROOT, sc.audio.replace(/^\//, ""));
    assert.ok(fs.existsSync(imgAbs), `사운드 퀴즈 실사 이미지 실재: ${sc.image}`);
    assert.ok(fs.existsSync(audAbs), `사운드 퀴즈 실제 MP3 실재: ${sc.audio}`);
    assert.ok(isWebpBuffer(fs.readFileSync(imgAbs)), `WebP 시그니처: ${sc.image}`);
    assert.ok(isMp3Buffer(fs.readFileSync(audAbs)), `MP3 시그니처: ${sc.audio}`);

    const texts = [sc.question, sc.revealTag, sc.tip, sc.imageAlt, ...sc.choices.map((c) => c.label)];
    for (const t of texts) {
      assert.equal(EMOJI_RE.test(t), false, `${sc.id} 이모지 금지: ${t}`);
      assert.equal(FORBIDDEN_COPY_RE.test(t), false, `${sc.id} 금지 문구 위반: ${t}`);
    }
  }
  // 정답 위치가 0번에만 고정되지 않도록 비균일 분포 검증
  assert.ok(new Set(correctIndices).size >= 3, `정답 인덱스 분산 확인: ${JSON.stringify(correctIndices)}`);
  assert.equal(correctIndices.every((idx) => idx === 0), false, "모든 정답이 0번(A)이면 안 됨");

  // 채점 & 상태 전이 (선택 전에는 tip 미노출, 채점 결과로만 revealTag + tip 반환)
  const sc0 = BANK.SOUND_DRILL_SCENARIOS[0];
  const okRes = BANK.gradeSoundDrillAnswer({ scenarioId: sc0.id, choiceIndex: sc0.correctIndex });
  assert.equal(okRes.isCorrect, true);
  assert.equal(okRes.score, 100);
  assert.equal(okRes.tip, sc0.tip);
  assert.equal(okRes.revealTag, sc0.revealTag);
  DATA.assertNoForbiddenKeys(okRes);

  const wrongRes = BANK.gradeSoundDrillAnswer({ scenarioId: sc0.id, choiceIndex: (sc0.correctIndex + 1) % 4 });
  assert.equal(wrongRes.isCorrect, false);
  assert.equal(wrongRes.score, 35);
  assert.equal(wrongRes.tip, sc0.tip);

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

  // Cloudflare Pages build-site dist/<url> 경로 24장 전술 + 12개 사운드 에셋 전수 일치 회귀 검증 (404 차단)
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
    for (const sc of BANK.SOUND_DRILL_SCENARIOS) {
      const imgDist = path.join(distOut, sc.image.replace(/^\//, ""));
      const audDist = path.join(distOut, sc.audio.replace(/^\//, ""));
      assert.ok(fs.existsSync(imgDist), `dist/${sc.image.replace(/^\//, "")} 실재 확인`);
      assert.ok(fs.existsSync(audDist), `dist/${sc.audio.replace(/^\//, "")} 실재 확인`);
      assert.ok(isWebpBuffer(fs.readFileSync(imgDist)), `dist 사운드 이미지 WebP 헤더: ${sc.image}`);
      assert.ok(isMp3Buffer(fs.readFileSync(audDist)), `dist 사운드 MP3 헤더: ${sc.audio}`);
    }
  } finally {
    fs.rmSync(distOut, { recursive: true, force: true });
  }

  // 공식 MRI Discord #배그맵정보 정본 프로 콜아웃 반영 검증 (12상황 핵심 지명)
  const allTacticalText = JSON.stringify(BANK.TACTICAL_4MAP_SCENARIOS);
  for (const callout of [
    "혓바닥(쎗바닥)", "벌목장", "단풍능", "포능", "페카도짤", "북로능",
    "갈빗대", "시장능", "비닐집", "사과집", "북산사", "자데나 시티", "테스트 트랙", "틴롱 가든",
  ]) {
    assert.ok(allTacticalText.includes(callout), `MRI #배그맵정보 정본 지명 누락: ${callout}`);
  }
  assert.equal(/[A-Z]:\\|Users\\|자비스/.test(allTacticalText), false, "전술 데이터 로컬 Windows 경로 0건");

  // SVG 오버레이가 흰 배경/가짜 격자(tb-grid)를 영구 퇴출했는지 검증
  const overlaySvg = VIS.renderTacticalBoardSvg(BANK.TACTICAL_4MAP_SCENARIOS[0], { selectedKey: "A", revealCorrectKey: "A" });
  assert.ok(overlaySvg.includes('data-overlay="satellite"'), "위성 오버레이 전용 SVG 표시");
  assert.equal(overlaySvg.includes("tb-grid"), false, "흰 배경 가짜 격자(tb-grid) 영구 퇴출");
  assert.ok(overlaySvg.includes("혓바닥(쎗바닥)"), "tm-erangel-1 위성 오버레이 B 자리 혓바닥(쎗바닥) 라벨 확인");

  // Express 실서버 HTTP 200, MP3 206 Range & 경로 조작 404 검증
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

    for (const id of ["tm-erangel-1", "tm-erangel-2", "tm-taego-2", "tm-rondo-1", "tm-rondo-2"]) {
      const e = MANIFEST.scenarios[id];
      for (const u of [e.real_photo, e.real_map]) {
        const res = await fetch(`${base}${u}`);
        assert.equal(res.status, 200, `${u} HTTP 200`);
        assert.match(res.headers.get("content-type") || "", /image\/webp/);
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      }
    }
    for (const sc of BANK.SOUND_DRILL_SCENARIOS) {
      const imgRes = await fetch(`${base}${sc.image}`);
      assert.equal(imgRes.status, 200, `${sc.image} HTTP 200`);
      assert.match(imgRes.headers.get("content-type") || "", /image\/webp/);
      assert.equal(imgRes.headers.get("x-content-type-options"), "nosniff");

      const audRes = await fetch(`${base}${sc.audio}`);
      assert.equal(audRes.status, 200, `${sc.audio} HTTP 200`);
      assert.match(audRes.headers.get("content-type") || "", /audio\/mpeg/);
      assert.equal(audRes.headers.get("accept-ranges"), "bytes");
      assert.equal(audRes.headers.get("x-content-type-options"), "nosniff");
    }
    // MP3 HTTP 206 Partial Content Range 서빙 검증
    const rangeRes = await fetch(`${base}/assets/pubg-app/sound/sq_01.mp3`, { headers: { Range: "bytes=0-1023" } });
    assert.equal(rangeRes.status, 206, "MP3 Range 206 Partial Content");
    assert.match(rangeRes.headers.get("content-range") || "", /^bytes 0-1023\/\d+$/);
    assert.equal((await rangeRes.arrayBuffer()).byteLength, 1024);

    for (const bad of [
      "/assets/pubg-app/tactical/..%2Fserver.js",
      "/assets/pubg-app/tactical/missing.webp",
      "/assets/pubg-app/sound/..%2Fserver.js",
      "/assets/pubg-app/sound/missing.mp3",
    ]) {
      const res = await fetch(`${base}${bad}`);
      assert.equal(res.status, 404, `차단: ${bad}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ── 5) Phase 9 HTML DOM · 디자인 SSOT · XSS · 서버 DB 쓰기 0 · 정본 동기화 감사 ──
test("Phase 9 감사: DOM 요소 · 스포일러/가짜합성 0 · 이모지/네온/유튜브 0 · XSS(innerHTML 0) · 서버 DB 쓰기 0 · 인라인 동기화", () => {
  for (const id of [
    "tb-view-toggle", "tb-tab-photo", "tb-tab-map", "tb-media-frame", "tb-photo-panel", "tb-photo-img", "tb-map-panel", "tb-map-img", "tb-landmark-pill",
    "sound-drill-card", "snd-scene-img", "snd-audio-el", "snd-play-btn", "snd-play-status", "snd-time-readout", "snd-progress-fill", "snd-question", "snd-options", "snd-explain-box", "snd-reveal-tag", "snd-tip-box",
    "weekly-report-card", "wk-stamp-grid", "wk-checkin-btn", "wk-sync-card-btn", "wk-score-bars", "wk-goal-days", "wk-goal-score", "wk-goal-presets",
    "edpi-diag-card", "edpi-tier-badge", "edpi-val-main", "edpi-val-cm", "edpi-val-balance", "edpi-meter-marker", "edpi-diag-box",
    "edpi-in-dpi", "edpi-in-general", "edpi-in-ads", "edpi-in-vertical", "edpi-scope-strip", "edpi-save-diary-btn", "edpi-apply-muri-btn",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `Phase 9 DOM 누락: #${id}`);
  }

  // 스포일러 바 / 가짜 파형 / 사전 스포일러 문구 영구 퇴출 검증
  for (const removed of ["snd-spatial-row", "snd-ch-left", "snd-fallback-note", "좌 92%", "왼쪽 치우침", "오른쪽 치우침", "createStereoPanner"]) {
    assert.equal(HTML.includes(removed), false, `가짜 합성/스포일러 제거 확인: ${removed}`);
  }
  assert.equal(/[A-Z]:\\|Users\\|자비스/.test(HTML), false, "HTML 로컬 Windows 경로 0건");

  // Phase 9 HTML 영역 이모지 0 · 유튜브 0 · 실제 <audio> 사용 확인
  const p9HtmlStart = HTML.indexOf('id="tactical-4map-card"');
  const p9HtmlEnd = HTML.indexOf('id="panel-tier"', p9HtmlStart);
  assert.ok(p9HtmlStart > 0 && p9HtmlEnd > p9HtmlStart);
  const p9Html = HTML.slice(p9HtmlStart, p9HtmlEnd);
  assert.equal(EMOJI_RE.test(p9Html), false, "Phase 9 HTML 이모지 금지");
  assert.equal(/youtube\.com|youtu\.be/i.test(p9Html), false, "Phase 9 HTML 유튜브 링크 금지");
  assert.ok(p9Html.includes('<audio id="snd-audio-el"'), "실제 HTML5 <audio> 엘리먼트 확인");

  // 하단 고정 탭바 여백(>= 104px) 확인
  const padMatch = HTML.match(/\.screen-body\s*\{[\s\S]*?padding:\s*14px 16px calc\((\d+)px/);
  assert.ok(padMatch && Number(padMatch[1]) >= 104, `하단 탭바 여백 >= 104px 확인 (현재: ${padMatch ? padMatch[1] : "없음"}px)`);

  // Phase 9 CSS 네온 글로우 0
  const p9CssStart = HTML.indexOf("/* Item #61 Phase 9:");
  const p9CssEnd = HTML.indexOf("/* Item #61 Phase 6:", p9CssStart);
  assert.ok(p9CssStart > 0 && p9CssEnd > p9CssStart);
  const p9Css = HTML.slice(p9CssStart, p9CssEnd);
  assert.equal(/text-shadow|neon|drop-shadow/i.test(p9Css), false, "Phase 9 CSS 네온 글로우 금지");

  // Phase 9 JS 블록: innerHTML 0 · 서버 DB 쓰기 0 · console.log 0 · 실제 <audio> 제어
  const p9JsStart = HTML.indexOf("// ── Item #61 Phase 9-1:");
  const p9JsEnd = HTML.indexOf("// ── 초기 렌더", p9JsStart);
  assert.ok(p9JsStart > 0 && p9JsEnd > p9JsStart);
  const p9Js = HTML.slice(p9JsStart, p9JsEnd);
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(p9Js), false, "Phase 9 JS XSS sink 0건");
  assert.equal(/fetch\s*\(|\/api\//.test(p9Js), false, "Phase 9 JS 서버 DB 쓰기 0건");
  assert.equal(/console\.(log|debug)\(/.test(p9Js), false, "Phase 9 JS console.log 0건");
  assert.equal(/createStereoPanner|createBiquadFilter/.test(p9Js), false, "가짜 WebAudio 합성 제거 확인");
  assert.ok(p9Js.includes("sndAudioEl.play()") && p9Js.includes("snd-reveal-tag"), "실제 <audio> 재생 및 풀이 후 팁 공개 확인");
  assert.ok(HTML.includes("renderT4mMedia(cur.sc, currentT4mOverlayOpts(cur.sc))"), "비동기 매니페스트 재렌더 시 활성 오버레이 옵션 보존");

  // 정본 ↔ HTML 인라인 동기화 일치
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 인라인 동기화`);
  }
});
