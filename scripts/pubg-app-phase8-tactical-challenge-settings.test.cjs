"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 8 종합 단위 시험 —
//   1) 4대 경쟁전 맵(에란겔·미라마·태이고·론도) 1분 전술 포지션 훈련 보드 (12개 · 맵당 3개)
//      · 기하학 SVG 미니맵 렌더 · 60초 타이머 채점 · 오답 복습 저장/해제 · 이무리 비유 해설
//   2) 스쿼드 챌린지 (URL 해시/코드 1클릭 공유 · 서버 DB 쓰기 0) + 주간 성장 PNG 공유 카드
//      · Base64URL 결정적 인코딩/디코딩/맞대결 · 이상입력/XSS 차단 · Canvas PNG 명세(이모지/유튜브 0)
//   3) 내 배그 세팅·감도 기록장 (localStorage + 변경 이력 타임라인 + JSON 내보내기/불러오기)
//      · DPI·일반·수직배율·ADS·1~8배율·장비 메모 · KST diff 타임라인 · JSON 라운드트립/오류 차단
//   4) 디자인 SSOT · XSS · 서버 DB 쓰기 0 · 유튜브 링크 0 · copy-lint · 인라인 정본 동기화 감사
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const VIS = require("../pubg-app-visuals.js");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const FORBIDDEN_COPY_RE = /(?<!안전)핀|솔로|!!|~~|전술적 우위|사령탑|역산·노힐|확보한다|한 치 오차|극대화|압도적|뇌지컬|마에스트로|정본 콜|정본 브리핑|확실하게|완벽하게|완벽히|체계적으로|특별한|최고의|함께 성장|여러분의|무조건|100% 보장|\d+원|레벨\s*테스트|youtube\.com|youtu\.be/i;

// ── 1) 4대 경쟁전 맵 1분 전술 포지션 보드 (12개 · 맵당 3개) ──
test("Phase 8-1: 4맵 1분 전술 보드 12개 시나리오(맵당 3개) · SVG 렌더 · 채점 · 오답 복습", () => {
  assert.equal(BANK.TACTICAL_4MAP_SCENARIOS.length, 12);
  assert.equal(DATA.TACTICAL_4MAP_SCENARIOS, BANK.TACTICAL_4MAP_SCENARIOS);

  const perMap = { erangel: 0, miramar: 0, taego: 0, rondo: 0 };
  const ids = new Set();
  for (const sc of BANK.TACTICAL_4MAP_SCENARIOS) {
    assert.ok(Object.isFrozen(sc));
    assert.equal(ids.has(sc.id), false, `중복 ID: ${sc.id}`);
    ids.add(sc.id);
    assert.ok(Object.prototype.hasOwnProperty.call(perMap, sc.mapKey), `허용 맵 키: ${sc.mapKey}`);
    perMap[sc.mapKey] += 1;
    assert.equal(sc.options.length, 3, `${sc.id} 선택지 3개(A/B/C)`);
    assert.deepEqual(sc.options.map((o) => o.key), ["A", "B", "C"]);
    assert.ok(sc.correctIndex >= 0 && sc.correctIndex <= 2);
    assert.ok(sc.analogyTitle.includes("비유"), `${sc.id} 직관적 비유 해설 제목`);
    assert.ok(sc.explain.length >= 30 && sc.takeaway.length >= 10);

    // 문구/이모지/유튜브 안전선 검사
    const copyList = [sc.title, sc.situation, sc.phaseTag, sc.analogyTitle, sc.explain, sc.takeaway, ...sc.options.map((o) => o.label)];
    for (const txt of copyList) {
      assert.equal(EMOJI_RE.test(txt), false, `${sc.id} 이모지 금지: ${txt}`);
      assert.equal(FORBIDDEN_COPY_RE.test(txt), false, `${sc.id} 금지 문구 위반: ${txt}`);
    }

    // 기하학 SVG 미니맵 렌더 검증
    const svg = VIS.renderTacticalBoardSvg(sc, { selectedKey: "A", revealCorrectKey: sc.options[sc.correctIndex].key });
    assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"));
    assert.ok(svg.includes("tb-zone-cur") && svg.includes("tb-zone-next"), `${sc.id} 안전구역 서클`);
    assert.ok(svg.includes("tb-ridge"), `${sc.id} 능선/등고선`);
    assert.ok(svg.includes("tb-compound") && svg.includes("tb-highground"), `${sc.id} 거점/고지대 마커`);
    assert.ok(svg.includes("tb-squad") && svg.includes("tb-enemy") && svg.includes("tb-threat-cone"), `${sc.id} 아군/적/위협각`);
    assert.ok(svg.includes("tb-route"), `${sc.id} A/B/C 경로 벡터`);
    assert.equal(EMOJI_RE.test(svg), false, `${sc.id} SVG 이모지 0건`);
  }
  assert.deepEqual(perMap, { erangel: 3, miramar: 3, taego: 3, rondo: 3 });

  // SVG XML 이스케이프 방어 검증
  const xssSvg = VIS.renderTacticalBoardSvg({
    ...BANK.TACTICAL_4MAP_SCENARIOS[0],
    title: "<script>alert(1)</script>",
  });
  assert.equal(xssSvg.includes("<script>"), false, "SVG 속성 XSS 이스케이프");

  // 채점(정답 / 오답 / 60초 초과) + 오답 복습 큐 상태 전이
  const sc0 = BANK.TACTICAL_4MAP_SCENARIOS[0];
  const wrongRes = BANK.gradeTactical4MapAnswer({
    scenarioId: sc0.id,
    choiceIndex: (sc0.correctIndex + 1) % 3,
    elapsedMs: 18000,
  });
  assert.equal(wrongRes.isCorrect, false);
  assert.equal(wrongRes.timedOut, false);
  DATA.assertNoForbiddenKeys(wrongRes);

  const timeoutRes = BANK.gradeTactical4MapAnswer({
    scenarioId: sc0.id,
    choiceIndex: sc0.correctIndex,
    elapsedMs: 65000,
  });
  assert.equal(timeoutRes.timedOut, true);
  assert.equal(timeoutRes.isCorrect, false);
  assert.equal(timeoutRes.score, 0);

  let st = BANK.normalizeTactical4MapState(null);
  st = BANK.recordTactical4MapAttempt(st, wrongRes);
  assert.deepEqual(st.wrongQueue, [sc0.id], "오답 자동 복습 큐 저장");
  assert.equal(BANK.filterTactical4MapScenarios("wrong", st.wrongQueue).length, 1);

  const okRes = BANK.gradeTactical4MapAnswer({
    scenarioId: sc0.id,
    choiceIndex: sc0.correctIndex,
    elapsedMs: 12000,
  });
  assert.equal(okRes.isCorrect, true);
  assert.ok(okRes.score >= 90);
  st = BANK.recordTactical4MapAttempt(st, okRes);
  assert.deepEqual(st.wrongQueue, [], "다시 맞히면 오답 큐에서 제거");

  const bmOn = BANK.toggleTactical4MapBookmark(st, sc0.id);
  assert.equal(bmOn.saved, true);
  assert.deepEqual(bmOn.state.wrongQueue, [sc0.id]);
  const bmOff = BANK.toggleTactical4MapBookmark(bmOn.state, sc0.id);
  assert.equal(bmOff.saved, false);
  assert.deepEqual(bmOff.state.wrongQueue, []);
});

// ── 2) 스쿼드 챌린지 (URL 해시/코드 1클릭 공유 · DB 쓰기 0) ──
test("Phase 8-2A: 스쿼드 챌린지 결정적 5문항 인코드/디코드 라운드트립 · 맞대결 · 이상입력 차단", () => {
  const qA = BANK.pickSquadChallengeQuestions("2026-12-13-team1");
  const qB = BANK.pickSquadChallengeQuestions("2026-12-13-team1");
  assert.equal(qA.length, 5);
  assert.deepEqual(qA.map((q) => q.id), qB.map((q) => q.id), "동일 시드 결정적 5문항");
  const mapSet = new Set(qA.filter((q) => q.kind === "tactical4map").map((q) => q.mapKey));
  assert.equal(mapSet.size, 4, "4대 맵 전부 포함");

  const enc = BANK.encodeSquadChallenge({
    nickname: "능선오더<script>x</script>",
    score: 4,
    points: 80,
    elapsedSec: 42,
    questionIds: qA.map((q) => q.id),
  });
  assert.equal(enc.ok, true);
  assert.ok(enc.code.startsWith("MRI8-"));
  assert.equal(enc.payload.nickname.includes("<"), false, "닉네임 HTML 태그 제거");

  // URL 구조 파싱 검증(new URL 사용 — CodeQL 안전)
  const parsedUrl = new URL(enc.shareUrl);
  assert.equal(parsedUrl.protocol, "https:");
  assert.equal(parsedUrl.hostname, "mriacademy.gg");
  assert.equal(parsedUrl.pathname, "/pubg-app");
  assert.ok(parsedUrl.hash.startsWith("#challenge="));

  // 3가지 입력 형태(코드 · 해시 · 전체 URL) 모두 동일 디코드
  for (const input of [enc.code, enc.hash, enc.shareUrl]) {
    const dec = BANK.decodeSquadChallenge(input);
    assert.equal(dec.ok, true, `디코드 성공: ${input.slice(0, 24)}`);
    assert.equal(dec.challenger.score, 4);
    assert.equal(dec.challenger.points, 80);
    assert.equal(dec.challenger.elapsedSec, 42);
    assert.deepEqual(dec.questions.map((q) => q.id), qA.map((q) => q.id));
    DATA.assertNoForbiddenKeys(dec);
  }

  // 맞대결 비교(승 · 동점 · 패 · 시간 타이브레이커)
  const dec = BANK.decodeSquadChallenge(enc.code);
  assert.equal(BANK.compareSquadChallenge(dec.challenger, { score: 5, points: 100, elapsedSec: 50 }).outcome, "win");
  assert.equal(BANK.compareSquadChallenge(dec.challenger, { score: 4, points: 80, elapsedSec: 30 }).outcome, "win");
  assert.equal(BANK.compareSquadChallenge(dec.challenger, { score: 4, points: 80, elapsedSec: 42 }).outcome, "draw");
  assert.equal(BANK.compareSquadChallenge(dec.challenger, { score: 3, points: 60, elapsedSec: 25 }).outcome, "lose");

  // 이상 입력 / 변조 / 초과 길이 차단
  assert.equal(BANK.decodeSquadChallenge("").ok, false);
  assert.equal(BANK.decodeSquadChallenge("MRI8-not!valid!charset").ok, false);
  assert.equal(BANK.decodeSquadChallenge("MRI8-" + "A".repeat(600)).ok, false);
  assert.equal(BANK.decodeSquadChallenge("https://mriacademy.gg/pubg-app#other=123").ok, false);
  const badPayload = Buffer.from(JSON.stringify({ v: 1, n: "x", s: 99, p: 100, t: 10, q: ["tm-erangel-1", "tm-erangel-1", "tm-erangel-2", "tm-miramar-1", "tm-taego-1"] })).toString("base64url");
  assert.equal(BANK.decodeSquadChallenge("MRI8-" + badPayload).ok, false, "중복 문항/점수 범위 초과 차단");
});

// ── 3) 주간 성장 PNG 공유 카드 (Canvas 명세 · 이모지 0 · 유튜브 링크 0) ──
test("Phase 8-2B: 주간 성장 PNG 공유 카드 Canvas 명세 · 오프화이트/인디고 · 이모지/유튜브 0건", () => {
  const spec = VIS.buildWeeklyGrowthCardSpec({
    nickname: "스쿼드오더🔥",
    weekLabel: "2026-12-13 주간",
    tierLevel: 5,
    tierLabel: "개념 크리스탈",
    conceptScore: 84,
    weaknessLabel: "중반 자기장·운영 지체 https://youtu.be/abc123",
    routineSummary: "5~15초 브리핑 -> 4맵 전술 보드 -> 콜아웃 복습",
    tacticalPct: 92,
    tacticalSolved: 11,
    briefingPct: 86,
    briefingGrade: "A",
  });

  assert.equal(spec.width, 1080);
  assert.equal(spec.height, 1350);
  assert.equal(spec.fileName, "mri-pubg-weekly-card.png");
  assert.ok(spec.weeklyScore >= 80 && spec.rating.letter === "A");

  // 오프화이트 #F7F8FA / 화이트 #FFFFFF / 인디고 #4F46E5 디자인 토큰 준수
  const fills = spec.ops.map((o) => o.fill).filter(Boolean);
  assert.ok(fills.includes("#F7F8FA"));
  assert.ok(fills.includes("#FFFFFF"));
  assert.ok(fills.includes("#4F46E5"));

  // 모든 텍스트 op + 요약 텍스트에 이모지 0건 · 유튜브 링크 0건 · 워터마크 확인
  const textOps = spec.ops.filter((o) => typeof o.text === "string").map((o) => o.text);
  assert.ok(textOps.includes("mriacademy.gg/pubg-app"), "워터마크 포함");
  const summaryText = VIS.weeklyGrowthCardText({
    tierLabel: "개념 크리스탈",
    conceptScore: 84,
    weaknessLabel: "중반 자기장·운영 지체",
    tacticalPct: 92,
    briefingPct: 86,
  });
  for (const s of [...textOps, summaryText]) {
    assert.equal(EMOJI_RE.test(s), false, `주간 카드 이모지 금지: ${s}`);
    assert.equal(/youtube\.com|youtu\.be/i.test(s), false, `주간 카드 유튜브 링크 금지: ${s}`);
    assert.equal(s.includes("<"), false, `주간 카드 HTML 태그 금지: ${s}`);
  }

  // 모의 2D Canvas 컨텍스트로 drawShareCard 실행 에러 0건 검증
  let textDrawCount = 0;
  const mockCtx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    arc() {},
    closePath() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    fillText() { textDrawCount += 1; },
  };
  VIS.drawShareCard(mockCtx, spec);
  assert.ok(textDrawCount >= 12, "Canvas 2D 텍스트 렌더 호출 확인");
});

// ── 4) 내 배그 세팅·감도 기록장 (localStorage + 변경 이력 + JSON 입출력) ──
test("Phase 8-3: 내 감도·세팅 기록장 저장 · 변경 이력 타임라인 · JSON 내보내기/불러오기 및 오류 차단", () => {
  let state = BANK.normalizeSettingsDiaryState(null);
  assert.equal(state.current.dpi, 800);
  assert.equal(state.current.x1, 35);
  assert.equal(state.current.x8, 35);
  assert.equal(state.history.length, 0);

  // 1차 저장: 초기 세팅 + 장비 메모
  const r1 = BANK.saveSettingsDiarySnapshot(state, {
    dpi: 800,
    general: 35,
    vertical: 1.0,
    ads: 35,
    x1: 35,
    x2: 34,
    x3: 33,
    x4: 32,
    x6: 30,
    x8: 28,
    mouse: "Superlight 2",
    pad: "Artisan Zero Soft",
    monitor: "24인치 240Hz",
    resolutionFov: "1920x1080 · FOV 95",
  }, "초기 세팅 등록", new Date("2026-12-13T03:00:00Z"));
  state = r1.state;
  assert.equal(state.history.length, 1);
  assert.equal(r1.entry.atKst, "2026-12-13 12:00 KST");
  assert.ok(r1.entry.changes.some((c) => c.includes("수직 감도 배율 1.20 → 1.00")));
  assert.ok(r1.entry.changes.some((c) => c.includes("마우스 미입력 → Superlight 2")));

  // 2차 저장: 수직 감도 배율 1.0 -> 1.15 변경 + 메모
  const r2 = BANK.saveSettingsDiarySnapshot(state, {
    ...state.current,
    vertical: 1.15,
    x4: 34,
  }, "수직배율 1.0->1.15 올림", new Date("2026-12-13T04:30:00Z"));
  state = r2.state;
  assert.equal(state.history.length, 2);
  assert.equal(r2.diffCount, 2);
  assert.deepEqual(r2.entry.changes, [
    "수직 감도 배율 1.00 → 1.15",
    "4배율 감도 32 → 34",
  ]);
  assert.equal(r2.entry.note, "수직배율 1.0→1.15 올림");
  assert.equal(r2.entry.atKst, "2026-12-13 13:30 KST");

  // JSON 내보내기 / 불러오기 라운드트립
  const exported = BANK.exportSettingsDiaryJson(state, new Date("2026-12-13T04:35:00Z"));
  const imported = BANK.importSettingsDiaryJson(exported);
  assert.equal(imported.ok, true);
  assert.equal(imported.historyCount, 2);
  assert.equal(imported.state.current.vertical, 1.15);
  assert.equal(imported.state.current.x4, 34);
  assert.equal(imported.state.current.mouse, "Superlight 2");
  DATA.assertNoForbiddenKeys(imported.state);

  // 범위 클램핑 + XSS 정제 검증
  const dirtyImport = BANK.importSettingsDiaryJson(JSON.stringify({
    schema: BANK.SETTINGS_DIARY_SCHEMA,
    current: {
      dpi: 999999,
      general: -5,
      vertical: 9.9,
      mouse: "<script>alert(1)</script>GPX",
    },
    history: [{ id: "sd-1", atKst: "2026-12-13 12:00 KST", changes: ["<b>DPI</b> 변경"], note: "<img src=x>" }],
  }));
  assert.equal(dirtyImport.ok, true);
  assert.equal(dirtyImport.state.current.dpi, 6400);
  assert.equal(dirtyImport.state.current.general, 1);
  assert.equal(dirtyImport.state.current.vertical, 2.0);
  assert.equal(dirtyImport.state.current.mouse.includes("<"), false);
  assert.equal(dirtyImport.state.history[0].changes[0].includes("<"), false);

  // 잘못된 JSON / 스키마 / 용량 초과 차단
  assert.equal(BANK.importSettingsDiaryJson("{bad json").ok, false);
  assert.equal(BANK.importSettingsDiaryJson("[]").ok, false);
  assert.equal(BANK.importSettingsDiaryJson(JSON.stringify({ schema: "wrong", current: {} })).ok, false);
  assert.equal(BANK.importSettingsDiaryJson(JSON.stringify({ schema: BANK.SETTINGS_DIARY_SCHEMA })).ok, false);
  assert.equal(BANK.importSettingsDiaryJson("x".repeat(70000)).ok, false);
});

// ── 5) Phase 8 HTML DOM · 디자인 SSOT · XSS · 서버 DB 쓰기 0 · 동기화 감사 ──
test("Phase 8 감사: DOM 요소 · 이모지/네온 0 · XSS(innerHTML 0) · 서버 DB 쓰기 0 · 유튜브 0 · 정본 동기화", () => {
  for (const id of [
    "tactical-4map-card", "tb-map-filter-row", "tb-svg-stage", "tb-timer-readout", "tb-start-btn",
    "tb-options", "tb-explain-box", "tb-bookmark-btn", "tb-to-challenge-btn", "tb-to-weekly-btn",
    "squad-challenge-card", "sc-nickname-input", "sc-start-btn", "sc-import-input", "sc-import-btn",
    "sc-runner", "sc-result-box", "sc-compare-box", "sc-code-readout", "sc-url-readout", "sc-copy-url-btn",
    "weekly-growth-card", "weekly-card-canvas", "weekly-download-btn", "weekly-refresh-btn", "weekly-copy-text-btn",
    "settings-diary-card", "settings-diary-form", "diary-dpi", "diary-general", "diary-vertical", "diary-ads",
    "diary-x1", "diary-x2", "diary-x3", "diary-x4", "diary-x6", "diary-x8",
    "diary-mouse", "diary-pad", "diary-monitor", "diary-res-fov", "diary-note",
    "diary-save-btn", "diary-export-btn", "diary-import-file", "diary-import-text", "diary-history-list",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `Phase 8 DOM 누락: #${id}`);
  }

  // Phase 8 HTML 카드 영역 이모지 0건 · 유튜브 링크 0건
  const p8HtmlStart = HTML.indexOf('id="tactical-4map-card"');
  const p8HtmlEnd = HTML.indexOf('id="panel-tier"', p8HtmlStart);
  assert.ok(p8HtmlStart > 0 && p8HtmlEnd > p8HtmlStart);
  const p8Html = HTML.slice(p8HtmlStart, p8HtmlEnd);
  assert.equal(EMOJI_RE.test(p8Html), false, "Phase 8 HTML 이모지 금지");
  assert.equal(/youtube\.com|youtu\.be/i.test(p8Html), false, "Phase 8 HTML 유튜브 링크 금지");

  // Phase 8 CSS 네온 글로우 0건
  const p8CssStart = HTML.indexOf("/* Item #61 Phase 8:");
  const p8CssEnd = HTML.indexOf("/* Item #61 Phase 6:", p8CssStart);
  assert.ok(p8CssStart > 0 && p8CssEnd > p8CssStart);
  const p8Css = HTML.slice(p8CssStart, p8CssEnd);
  assert.equal(/text-shadow|neon|drop-shadow/i.test(p8Css), false, "Phase 8 CSS 네온 글로우 금지");

  // Phase 8 JS 블록: innerHTML 0건 · 서버 API/DB 쓰기(fetch /api/) 0건 · console.log 0건
  const p8JsStart = HTML.indexOf("// ── Item #61 Phase 8-1:");
  const p8JsEnd = HTML.indexOf("// ── 초기 렌더", p8JsStart);
  assert.ok(p8JsStart > 0 && p8JsEnd > p8JsStart);
  const p8Js = HTML.slice(p8JsStart, p8JsEnd);
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(p8Js), false, "Phase 8 JS XSS sink 0건");
  assert.equal(/fetch\s*\(|\/api\//.test(p8Js), false, "Phase 8 JS 서버 DB 쓰기/API 호출 0건 (100% 클라이언트)");
  assert.equal(/console\.(log|debug)\(/.test(p8Js), false, "Phase 8 JS console.log 0건");
  assert.equal(/\bstreak\.total(?:Solved|Correct)\b/.test(p8Js), false, "Phase 8 JS 미정의 streak 전역 참조 금지 (streakState 사용)");
  assert.ok(p8Js.includes("streakState.totalSolved") && p8Js.includes("streakState.totalCorrect"), "collectWeeklyCardData streakState 참조 확인");

  // 정본 ↔ 인라인 스크립트 동기화 일치
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 인라인 동기화`);
  }
});
