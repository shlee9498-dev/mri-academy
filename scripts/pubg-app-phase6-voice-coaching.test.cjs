"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 6 — 실전 3초 음성 브리핑 연습 & 1:1 코칭 딥링크 단위·보안·문구 시험
//   · gradeVoiceBriefing 4축 채점(3초 속도 · 72종 콜아웃 사전 · 전술 3요소 · 간결성)
//   · matchCalloutsInTranscript 한글·영문 별칭 매칭 · 1글자 오탐 방지 · ReDoS 방어
//   · buildCoachingDeepLink 상대 경로/UTM/화이트리스트 검증 · XSS/오픈리다이렉트 차단
//   · pubg-app.html Web Speech API + 텍스트 폴백 · DOM textContent XSS 0건 · copy-lint 100% 준수
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

test("정본 동기화: pubg-app-data.cjs ↔ pubg-app-bank.js ↔ pubg-app.html 일치", () => {
  assert.equal(DATA.gradeVoiceBriefing, BANK.gradeVoiceBriefing);
  assert.equal(DATA.buildCoachingDeepLink, BANK.buildCoachingDeepLink);
  assert.equal(DATA.coachingBridgeCopy, BANK.coachingBridgeCopy);
  assert.equal(DATA.matchCalloutsInTranscript, BANK.matchCalloutsInTranscript);
  assert.equal(DATA.VOICE_DRILL_SCENARIOS, BANK.VOICE_DRILL_SCENARIOS);
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 동기화`);
  }
});

test("3초 음성 드릴 시나리오: 4대 맵(에란겔·미라마·태이고·론도) 전부 포함 · 모델 콜아웃 고득점", () => {
  assert.ok(DATA.VOICE_DRILL_SCENARIOS.length >= 8);
  const maps = new Set(DATA.VOICE_DRILL_SCENARIOS.map((s) => s.mapKey));
  assert.deepEqual([...maps].sort(), ["erangel", "miramar", "rondo", "taego"]);

  for (const sc of DATA.VOICE_DRILL_SCENARIOS) {
    assert.ok(Object.isFrozen(sc));
    const res = DATA.gradeVoiceBriefing({
      transcript: sc.modelCallout,
      elapsedMs: 2400,
      scenario: sc,
      dictionary: BANK.CALLOUT_DICTIONARY,
    });
    assert.equal(res.within3s, true, `${sc.id} within3s`);
    assert.ok(res.score >= 85, `${sc.id} 모델 콜아웃 점수 ${res.score} >= 85`);
    assert.ok(["S", "A"].includes(res.grade), `${sc.id} 등급 ${res.grade}`);
    assert.deepEqual(res.coveredAxes, { location: true, countState: true, action: true }, `${sc.id} 전술 3요소`);
    assert.ok(res.matchedCallouts.length >= 2, `${sc.id} 사전 매칭 ${res.matchedCallouts.length} >= 2`);
    assert.ok(res.coachingUrl.startsWith("/apply.html?utm_source=pubg_app&"));
    DATA.assertNoForbiddenKeys(res);
  }
});

test("gradeVoiceBriefing: 3초 속도 감점 · 빈 입력 · 전술 3요소 누락 · 장문 군더더기 감점", () => {
  const sc = DATA.VOICE_DRILL_SCENARIOS[0];

  // 1) 빈 입력
  const empty = DATA.gradeVoiceBriefing({ transcript: "   ", elapsedMs: 1200, scenario: sc });
  assert.equal(empty.score, 0);
  assert.equal(empty.grade, "D");
  assert.equal(empty.weakAxis, "tactical");
  assert.deepEqual(empty.matchedCallouts, []);

  // 2) 3.0초 이내 vs 초과 감점 단조 감소
  const fast = DATA.gradeVoiceBriefing({ transcript: sc.modelCallout, elapsedMs: 2600, scenario: sc });
  const slow4 = DATA.gradeVoiceBriefing({ transcript: sc.modelCallout, elapsedMs: 4000, scenario: sc });
  const slow6 = DATA.gradeVoiceBriefing({ transcript: sc.modelCallout, elapsedMs: 6000, scenario: sc });
  const slow9 = DATA.gradeVoiceBriefing({ transcript: sc.modelCallout, elapsedMs: 9000, scenario: sc });
  assert.equal(fast.within3s, true);
  assert.equal(fast.axisScores.speed, 25);
  assert.equal(slow4.within3s, false);
  assert.equal(slow4.axisScores.speed, 20);
  assert.equal(slow6.axisScores.speed, 10);
  assert.equal(slow9.axisScores.speed, 0);
  assert.equal(slow9.weakAxis, "speed");
  assert.ok(fast.score > slow4.score && slow4.score > slow6.score && slow6.score > slow9.score);

  // 3) 전술 필수 요소 누락 검출
  const noLoc = DATA.gradeVoiceBriefing({ transcript: "1명 반피 연막 치고 붙을게", elapsedMs: 2200, scenario: sc });
  assert.equal(noLoc.coveredAxes.location, false);
  assert.equal(noLoc.coveredAxes.countState, true);
  assert.equal(noLoc.coveredAxes.action, true);

  const noState = DATA.gradeVoiceBriefing({ transcript: "방위 210 능선 바위 포탑 봐줘", elapsedMs: 2200, scenario: sc });
  assert.equal(noState.coveredAxes.location, true);
  assert.equal(noState.coveredAxes.countState, false);
  assert.equal(noState.coveredAxes.action, true);

  const noAction = DATA.gradeVoiceBriefing({ transcript: "포친키 빨간집 2층 1명 반피", elapsedMs: 2200, scenario: sc });
  assert.equal(noAction.coveredAxes.location, true);
  assert.equal(noAction.coveredAxes.countState, true);
  assert.equal(noAction.coveredAxes.action, false);

  // 4) 군더더기 장문 감점
  const rambling = DATA.gradeVoiceBriefing({
    transcript: "저기저기 거기거기 아 어떡해 살려줘 제발 아무튼 포친키 빨간집 2층 왼쪽 창문인지 오른쪽 창문인지 모르겠는데 적 1명 반피 같으니까 누가 빨리 연막 치고 포탑 좀 봐줘",
    elapsedMs: 2500,
    scenario: sc,
  });
  assert.ok(rambling.axisScores.concise <= 5, `군더더기 장문 간결성 감점: ${rambling.axisScores.concise}`);
});

test("72종 콜아웃 사전 매칭: 한글 · 영문 별칭 · 복합어 분할 · 1글자 오탐 방지 · ReDoS 방어", () => {
  assert.equal(BANK.CALLOUT_DICTIONARY.length, 72);
  const m1 = DATA.matchCalloutsInTranscript("Pochinki 빨간집 2층 1명 반피, turret 봐줘", BANK.CALLOUT_DICTIONARY);
  const terms1 = m1.map((x) => x.term);
  assert.ok(terms1.includes("포친키"), "영문 별칭 Pochinki 매칭");
  assert.ok(terms1.includes("빨간집"), "한글 용어 빨간집 매칭");
  assert.ok(terms1.includes("반피 · 딸피"), "복합어 분할 반피 매칭");
  assert.ok(terms1.includes("포탑"), "영문 별칭 turret 매칭");

  // 1글자 별칭("비", "논", "절")이 다른 단어 내부에 들어 있을 때 오탐하지 않는다
  const m2 = DATA.matchCalloutsInTranscript("비어 있는 집으로 이동한다", BANK.CALLOUT_DICTIONARY);
  assert.equal(m2.some((x) => x.id === "cd-b02"), false, "'비어'가 B 사이트('비')로 오탐되지 않음");

  // 긴 악성 입력 ReDoS 방어
  const t0 = process.hrtime.bigint();
  const res = DATA.gradeVoiceBriefing({ transcript: "포친키 ".repeat(30000), elapsedMs: 2000 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 150, `초장문 채점 ${ms.toFixed(1)}ms < 150ms`);
  assert.ok(res.matchedCallouts.some((x) => x.term === "포친키"));
});

test("음성 드릴 로컬 기록 정규화 · 누적 · 금지필드 0건", () => {
  let st = DATA.normalizeVoiceStats({ bestScore: 999, totalRuns: -3, bestByScenario: { "vd-e01": 88, "__proto__": 99, "bad": 50 } });
  assert.equal(st.bestScore, 100);
  assert.equal(st.totalRuns, 0);
  assert.deepEqual(st.bestByScenario, { "vd-e01": 88 });

  const r1 = DATA.gradeVoiceBriefing({ transcript: DATA.VOICE_DRILL_SCENARIOS[0].modelCallout, elapsedMs: 2100, scenario: DATA.VOICE_DRILL_SCENARIOS[0] });
  st = DATA.recordVoiceAttempt(null, r1, "vd-e01");
  assert.equal(st.bestScore, r1.score);
  assert.equal(st.totalRuns, 1);
  assert.equal(st.within3sRuns, 1);
  assert.equal(st.bestByScenario["vd-e01"], r1.score);
  DATA.assertNoForbiddenKeys(st);
});

test("buildCoachingDeepLink & coachingBridgeCopy: 안전한 상대 URL · UTM · 인젝션 차단 · 복기→코칭 연결", () => {
  const voiceUrl = DATA.buildCoachingDeepLink({ source: "voice_drill", weakAxis: "callout", score: 74 });
  assert.equal(voiceUrl, "/apply.html?utm_source=pubg_app&utm_medium=phase6_voice&utm_campaign=item61&focus=callout_terms&score=74&weak=callout");

  const revUrl = DATA.buildCoachingDeepLink({ source: "review", focus: "position", score: 62, weakAxis: "position" });
  assert.equal(revUrl, "/apply.html?utm_source=pubg_app&utm_medium=phase6_review&utm_campaign=item61&focus=position&score=62&weak=position");

  // 악성 프로토콜 · 쿼리 인젝션 · 비허용 값은 전부 안전한 기본값으로 치환
  const evil = DATA.buildCoachingDeepLink({
    source: "javascript:alert(1)",
    focus: "https://evil.example/?x=1&admin=true",
    weakAxis: "<script>alert(1)</script>",
    score: 999,
  });
  assert.equal(evil, "/apply.html?utm_source=pubg_app&utm_medium=phase6_app&utm_campaign=item61&focus=general&score=100");
  assert.equal(evil.startsWith("/apply.html?"), true);
  assert.equal(/[<>'"`]/.test(evil), false);

  // 모든 음성 약점 축 + 모든 복기 패인 5종 문구 생성 확인
  for (const w of ["speed", "callout", "tactical", "concise", "balanced"]) {
    const b = DATA.coachingBridgeCopy({ source: "voice_drill", weakAxis: w, score: 70 });
    assert.ok(b.url.startsWith("/apply.html?utm_source=pubg_app&utm_medium=phase6_voice"));
    assert.ok(b.title.length >= 10 && b.desc.length >= 15);
  }
  for (const c of ["position", "fight", "ops", "intel", "circle"]) {
    const b = DATA.coachingBridgeCopy({ source: "review", cause: c, score: 58 });
    assert.ok(b.url.startsWith("/apply.html?utm_source=pubg_app&utm_medium=phase6_review"));
    assert.ok(b.url.includes(`focus=${c}`));
    assert.ok(b.title.length >= 10 && b.desc.length >= 15);
  }
});

test("문구 규칙(copy-lint) 전수 준수 — 과장 · 가짜 보장 · 오탈자 · 금지어 · 임의 가격 0건", () => {
  const texts = [];
  for (const sc of DATA.VOICE_DRILL_SCENARIOS) {
    texts.push(sc.title, sc.situation, sc.modelCallout, ...sc.hints);
    const r = DATA.gradeVoiceBriefing({ transcript: sc.modelCallout, elapsedMs: 2200, scenario: sc });
    texts.push(r.feedback);
  }
  for (const w of ["speed", "callout", "tactical", "concise", "balanced"]) {
    const b = DATA.coachingBridgeCopy({ source: "voice_drill", weakAxis: w, score: 65 });
    texts.push(b.eyebrow, b.title, b.desc, b.cta);
  }
  for (const c of ["position", "fight", "ops", "intel", "circle", ""]) {
    const b = DATA.coachingBridgeCopy({ source: "review", cause: c, score: 55 });
    texts.push(b.eyebrow, b.title, b.desc, b.cta);
  }
  const forbiddenRe = /(?<!안전)핀|솔로|!!|~~|전술적 우위|사령탑|역산·노힐|확보한다|한 치 오차|극대화|압도적|뇌지컬|마에스트로|정본 콜|정본 브리핑|확실하게|완벽하게|완벽히|체계적으로|특별한|최고의|함께 성장|여러분의|무조건|100% 보장|\d+원|레벨\s*테스트|3초\s*(브리핑|콜|오더|퀴즈|카운트다운|체험)/;
  for (const t of texts) {
    assert.equal(forbiddenRe.test(t), false, `금지 문구 감지: ${t}`);
  }
});

test("pubg-app.html 화면 · Web Speech API · 텍스트 폴백 · XSS 무결성 감사", () => {
  for (const id of [
    "voice-drill-card", "voice-best-badge", "voice-scenario-row", "voice-next-scenario-btn",
    "voice-mode-mic", "voice-mode-text", "voice-support-note",
    "voice-timer-status", "voice-timer-readout", "voice-timer-track", "voice-timer-fill",
    "voice-mic-panel", "voice-live-transcript", "voice-mic-btn",
    "voice-text-panel", "voice-text-input", "voice-text-submit", "voice-text-clear",
    "voice-result-card", "voice-score-val", "voice-grade-badge", "voice-time-badge",
    "voice-axes-grid", "voice-pillars", "voice-feedback-text", "voice-matched-callouts",
    "voice-model-callout", "voice-coaching-link", "review-coaching-link",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `DOM 요소 누락: #${id}`);
  }

  // Web Speech API + ko-KR + interimResults + 자동 텍스트 폴백
  assert.ok(HTML.includes("window.SpeechRecognition || window.webkitSpeechRecognition"));
  assert.ok(HTML.includes('rec.lang = "ko-KR"'));
  assert.ok(HTML.includes("rec.interimResults = true"));
  assert.ok(HTML.includes('voice: "mri_pubg_app_voice_v1"'), "데이터 초기화 대상 접두사");

  // Voice 클라이언트 블록 XSS 감사: innerHTML / outerHTML / insertAdjacentHTML / eval / console 0건
  const start = HTML.indexOf("// ── Item #61 Phase 6: 실전 3초 음성 브리핑 연습");
  const end = HTML.indexOf("// ── 초기 렌더", start);
  assert.ok(start > 0 && end > start, "음성 브리핑 클라이언트 블록 존재");
  const voiceCode = HTML.slice(start, end);
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|console\.(log|warn|error|debug)/.test(voiceCode), false);
  assert.ok((voiceCode.match(/\.textContent = /g) || []).length >= 15, "안전한 textContent 바인딩 사용");
});
