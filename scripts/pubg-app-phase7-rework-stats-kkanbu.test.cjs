"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 7 종합 시험 —
//   1) 12/07 정본 재작업: 3초 브리핑 전면 제거 · 5~15초 스쿼드 브리핑(4요소) · 60초 전술 상황 판단 모드
//   2) PUBG 최근 10판 자동 약점 진단 API(/api/pubg-app/stats-diagnosis) + 오프라인/데모 폴백 + 3분 맞춤 루틴
//   3) 브리핑 단어장 공유 커뮤니티(팩 검색/필터/저장/커스텀 추가/텍스트 공유) · XSS 방어
//   4) 깐부 매칭 4중 동시 필터(서버·티어·마이크·플레이 성향) + 원클릭 디코 초대 연동
//   5) 안전선 감사: 유튜브 링크 0건 · 이모지/네온 글로우 0% · copy-lint 100% · portal/guard 금지필드 0건
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const { mountPubgApp } = require("../pubg-app.cjs");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

function startServer(deps = {}) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  mountPubgApp(app, deps);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function getJson(base, p) {
  const res = await fetch(base + p, { headers: { Accept: "application/json" } });
  return { status: res.status, data: await res.json() };
}

// ── 1) 12/07 정본 재작업: 3초 강제 브리핑 0건 · 60초 전술 상황 판단 모드 ──
test("Phase 7 재작업: 강제 '3초 브리핑/음성/속도/타이머/목표' 0건 감사 & 유튜브 링크 0건 감사", () => {
  const files = [
    "pubg-app.html",
    "pubg-app-bank.js",
    "pubg-app-data.cjs",
    "pubg-app.cjs",
    "pubg-app-growth.js",
    "pubg-app-retention.js",
    "pubg-app-visuals.js",
    "pubg-app.webmanifest",
  ];
  const stale3sRe = /3초\s*(브리핑|콜|오더|퀴즈|카운트다운|체험|음성|속도|타이머)|3\.0초\s*(목표|타이머|초과|예시|호흡|안에|음성)/;
  const ytRe = /youtube\.com|youtu\.be/i;
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.equal(stale3sRe.test(text), false, `${f} 에 옛 3초 브리핑 문구 잔존`);
    assert.equal(ytRe.test(text), false, `${f} 에 유튜브 링크 금지 위반`);
  }
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 인라인 동기화`);
  }
});

test("60초 전술 상황 판단 모드: 6개 실전 시나리오 · 정답/오답/타임아웃/근거 키워드 채점 · 코칭 딥링크", () => {
  assert.ok(DATA.TACTICAL_60S_SCENARIOS.length >= 6);
  for (const sc of DATA.TACTICAL_60S_SCENARIOS) {
    assert.ok(Object.isFrozen(sc));
    assert.equal(sc.options.length, 3);
    const ok = DATA.gradeTactical60sDecision({
      scenarioId: sc.id,
      choiceIndex: sc.correctIndex,
      reasoning: sc.modelCallout,
      elapsedMs: 22000,
    });
    assert.equal(ok.isChoiceCorrect, true);
    assert.equal(ok.timedOut, false);
    assert.ok(ok.score >= 90, `${sc.id} 모범 답안 ${ok.score} >= 90`);
    assert.equal(ok.grade, "S");
    assert.ok(ok.matchedKeywords.length >= 3, `${sc.id} 근거 키워드 매칭`);
    assert.ok(ok.coachingUrl.startsWith("/apply.html?utm_source=pubg_app&utm_medium=phase7_tactical60"));
    DATA.assertNoForbiddenKeys(ok);
  }

  // 오답 및 60초 초과 타임아웃 처리
  const sc0 = DATA.TACTICAL_60S_SCENARIOS[0];
  const wrong = DATA.gradeTactical60sDecision({
    scenarioId: sc0.id,
    choiceIndex: (sc0.correctIndex + 1) % 3,
    reasoning: "그냥 들어가자",
    elapsedMs: 25000,
  });
  assert.equal(wrong.isChoiceCorrect, false);
  assert.ok(wrong.score < 50);

  const timeout = DATA.gradeTactical60sDecision({
    scenarioId: sc0.id,
    choiceIndex: sc0.correctIndex,
    reasoning: sc0.modelCallout,
    elapsedMs: 65000,
  });
  assert.equal(timeout.timedOut, true);
  assert.equal(timeout.isChoiceCorrect, false);
  assert.equal(timeout.axisScores.time, 0);

  let st = DATA.normalizeTactical60sStats(null);
  st = DATA.recordTactical60sAttempt(st, { score: 95, isChoiceCorrect: true });
  assert.deepEqual(st, { totalRuns: 1, correctRuns: 1, bestScore: 95 });
});

// ── 2) PUBG 최근 10판 자동 약점 진단 & 오늘의 3분 맞춤 루틴 ──
test("analyzePubgStatsDiagnosis: 최근 10판 지표 집계 및 4대 약점 패턴 분류 + 3분 맞춤 루틴 생성", () => {
  // 패턴 1: 초반 교전 손실 (5분 미만 조기 탈락 60%)
  const earlyMatches = Array.from({ length: 10 }, (_, i) => ({
    kills: i < 6 ? 0 : 2,
    damageDealt: i < 6 ? 110 : 280,
    timeSurvived: i < 6 ? 200 : 840,
    winPlace: i < 6 ? 65 : 15,
  }));
  const d1 = DATA.analyzePubgStatsDiagnosis(earlyMatches, { platform: "steam", mode: "live_api" });
  assert.equal(d1.mode, "live_api");
  assert.equal(d1.weakness.code, "early_drop_loss");
  assert.equal(d1.metrics.earlyDeathRatePct, 60);
  assert.equal(d1.routine.totalMinutes, 3);
  assert.equal(d1.routine.steps.length, 3);
  assert.ok(d1.routine.steps.every((s) => ["voice", "tactical60", "callout"].includes(s.jumpTarget)));
  DATA.assertNoForbiddenKeys(d1);

  // 패턴 2: 중반 자기장·운영 지체 (생존 >= 9.5분, TOP10 < 35%)
  const midMatches = Array.from({ length: 10 }, () => ({
    kills: 2, damageDealt: 270, timeSurvived: 820, winPlace: 18,
  }));
  const d2 = DATA.analyzePubgStatsDiagnosis(midMatches, { platform: "kakao", mode: "live_api" });
  assert.equal(d2.weakness.code, "mid_rotation_delay");
  assert.equal(d2.metrics.top10RatePct, 0);

  // 패턴 3: 교전 마무리 딜 부족 (생존 양호 · TOP10 양호 · 평균 딜 < 220)
  const lowDmgMatches = Array.from({ length: 10 }, () => ({
    kills: 1, damageDealt: 165, timeSurvived: 1020, winPlace: 8,
  }));
  const d3 = DATA.analyzePubgStatsDiagnosis(lowDmgMatches, { platform: "steam", mode: "live_api" });
  assert.equal(d3.weakness.code, "finish_damage_low");

  // 패턴 4: 스쿼드 브리핑·합류 지연 (균형 고지표)
  const balancedMatches = Array.from({ length: 10 }, () => ({
    kills: 3, damageDealt: 360, timeSurvived: 1180, winPlace: 6,
  }));
  const d4 = DATA.analyzePubgStatsDiagnosis(balancedMatches, { platform: "steam", mode: "live_api" });
  assert.equal(d4.weakness.code, "squad_comms_sync");
});

test("GET /api/pubg-app/stats-diagnosis: 입력 검증 · 실시간 API · 타임아웃/오류/키미설정 시 안전한 데모 폴백 · 비밀 미노출", async () => {
  // 1) PUBG_API_KEY 미설정 환경 → demo_fallback 정상 응답
  const off = await startServer({});
  try {
    const badNick = await getJson(off.base, "/api/pubg-app/stats-diagnosis?platform=steam&nickname=%3Cscript%3E");
    assert.equal(badNick.status, 400);
    assert.equal(badNick.data.error, "invalid_nickname");

    const badPlat = await getJson(off.base, "/api/pubg-app/stats-diagnosis?platform=xbox&nickname=Muri_01");
    assert.equal(badPlat.status, 400);
    assert.equal(badPlat.data.error, "invalid_platform");

    const demo = await getJson(off.base, "/api/pubg-app/stats-diagnosis?platform=steam&nickname=Muri_01");
    assert.equal(demo.status, 200);
    assert.equal(demo.data.ok, true);
    assert.equal(demo.data.diagnosis.mode, "demo_fallback");
    assert.equal(demo.data.diagnosis.fallbackReason, "pubg_api_unavailable");
    assert.equal(demo.data.diagnosis.matchCount, 10);
    assert.equal(JSON.stringify(demo.data).includes("Muri_01"), false, "닉네임 원문 미노출");
    DATA.assertNoForbiddenKeys(demo.data);
  } finally {
    off.server.close();
  }

  // 2) 실시간 PUBG API 연동 성공 + 타임아웃(AbortController 중단 포함)/429/404 안전 폴백
  let slowSignalAborted = false;
  const on = await startServer({
    statsDiagnosisTimeoutMs: 600,
    recentMatches: async ({ nickname, signal }) => {
      if (nickname === "Slow_User") {
        await new Promise((r) => {
          const t = setTimeout(r, 900);
          if (signal) {
            signal.addEventListener("abort", () => {
              slowSignalAborted = true;
              clearTimeout(t);
              r();
            }, { once: true });
          }
        });
        return [];
      }
      if (nickname === "Rate_Limit") {
        const e = new Error("429");
        e.status = 429;
        throw e;
      }
      if (nickname === "Missing_User") {
        const e = new Error("404");
        e.status = 404;
        throw e;
      }
      return Array.from({ length: 10 }, () => ({
        kills: 2, damageDealt: 310, timeSurvived: 900, winPlace: 15,
      }));
    },
  });
  try {
    const live = await getJson(on.base, "/api/pubg-app/stats-diagnosis?platform=kakao&nickname=Live_Player");
    assert.equal(live.status, 200);
    assert.equal(live.data.diagnosis.mode, "live_api");
    assert.equal(live.data.diagnosis.platform, "kakao");
    assert.equal(live.data.diagnosis.weakness.code, "mid_rotation_delay");
    assert.equal(JSON.stringify(live.data).includes("Live_Player"), false);
    DATA.assertNoForbiddenKeys(live.data);

    const to = await getJson(on.base, "/api/pubg-app/stats-diagnosis?platform=steam&nickname=Slow_User");
    assert.equal(to.status, 200);
    assert.equal(to.data.diagnosis.mode, "demo_fallback");
    assert.equal(to.data.diagnosis.fallbackReason, "upstream_timeout");
    assert.equal(slowSignalAborted, true, "타임아웃 시 AbortController signal 즉시 중단");

    const rl = await getJson(on.base, "/api/pubg-app/stats-diagnosis?platform=steam&nickname=Rate_Limit");
    assert.equal(rl.status, 200);
    assert.equal(rl.data.diagnosis.fallbackReason, "rate_limited");

    const nf = await getJson(on.base, "/api/pubg-app/stats-diagnosis?platform=steam&nickname=Missing_User");
    assert.equal(nf.status, 200);
    assert.equal(nf.data.diagnosis.fallbackReason, "player_not_found");
  } finally {
    on.server.close();
  }
});

// ── 3) 브리핑 단어장 공유 커뮤니티 & 커스텀 덱 ──
test("브리핑 단어장 공유 커뮤니티: 팩 필터/초성 검색 · 커스텀 항목 XSS 정제 · 원클릭 공유 포맷", () => {
  assert.ok(DATA.GLOSSARY_COMMUNITY_PACKS.length >= 6);
  const erangelPacks = DATA.filterGlossaryPacks(DATA.GLOSSARY_COMMUNITY_PACKS, { map: "erangel" });
  assert.ok(erangelPacks.length >= 1 && erangelPacks.every((p) => p.mapKey === "erangel"));

  const smokePacks = DATA.filterGlossaryPacks(DATA.GLOSSARY_COMMUNITY_PACKS, { situation: "smoke" });
  assert.ok(smokePacks.length >= 1 && smokePacks.every((p) => p.situation === "smoke"));

  const choseong = DATA.filterGlossaryPacks(DATA.GLOSSARY_COMMUNITY_PACKS, { query: "ㅍㅊㅋ" });
  assert.ok(choseong.some((p) => p.id === "gp-erangel-city"), "초성 검색 지원");

  const sanitized = DATA.sanitizeGlossaryEntry({
    term: "<script>alert(1)</script>2층 꺾인 계단",
    mapKey: "erangel",
    situation: "fight",
    meaning: "계단 대기각 010-1234-5678",
    call: "학교 2층 꺾인 계단 1명 샷건, 섬광 넣고 밀자",
  });
  assert.ok(sanitized);
  assert.equal(/[<>]/.test(sanitized.term), false, "HTML 태그 제거");
  assert.equal(sanitized.meaning.includes("010-1234-5678"), false, "연락처 마스킹");

  const packShare = DATA.formatGlossaryPackShare(DATA.GLOSSARY_COMMUNITY_PACKS[0]);
  assert.ok(packShare.includes("[MRI 스쿼드 브리핑 단어장]"));
  const packLinkLine = packShare.split("\n").find((l) => l.startsWith("공유 링크: "));
  assert.ok(packLinkLine, "공유 링크 줄 존재");
  const packUrl = new URL(packLinkLine.slice("공유 링크: ".length).trim());
  assert.equal(packUrl.protocol, "https:");
  assert.equal(packUrl.hostname, "mriacademy.gg");
  assert.equal(packUrl.pathname, "/pubg-app");
  assert.equal(packUrl.hash, "#glossary");

  const deck = DATA.normalizeGlossaryDeck([sanitized, sanitized]);
  assert.equal(deck.length, 1, "중복 항목 제거");
  const deckShare = DATA.formatCustomDeckShare(deck);
  assert.ok(deckShare.includes("2층 꺾인 계단"));
});

// ── 4) 깐부 매칭 4중 동시 필터 & 원클릭 디코 초대 연동 ──
test("깐부 매칭 4중 동시 필터(서버·티어·마이크·플레이 성향) & API 라우트 & 원클릭 초대 카드", async () => {
  // 4중 필터 동시 적용: 스팀 + 티어 5↑ + 마이크 필수 + 교전 성향
  const combo = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, {
    server: "steam",
    minTier: 5,
    micMode: "required",
    playStyle: "combat",
  });
  assert.ok(combo.length >= 2);
  assert.ok(combo.every((k) => k.server === "steam" && k.conceptTierLevel >= 5 && k.micMode === "required" && k.playStyle === "combat"));

  // 카카오 + 듣기만 필터
  const kakaoListen = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, {
    server: "kakao",
    micMode: "listen_only",
  });
  assert.ok(kakaoListen.length >= 1);
  assert.ok(kakaoListen.every((k) => k.server === "kakao" && k.micMode === "listen_only"));

  // API 통합 검증 + 금지필드 가드(discord 키 어간 0건)
  const { server, base } = await startServer({});
  try {
    const res = await getJson(base, "/api/pubg-app/kkanbu?server=kakao&minTier=4&micMode=optional&playStyle=macro");
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.ok(res.data.items.length >= 1);
    assert.ok(res.data.items.every((k) => k.server === "kakao" && k.conceptTierLevel >= 4 && k.micMode === "optional" && k.playStyle === "macro"));
    assert.equal(res.data.voiceInviteUrl, "https://discord.gg/YfZD8d22wJ");
    const inviteLine = res.data.items[0].inviteCardCopy.split("\n").find((l) => l.startsWith("디코 라운지: "));
    assert.ok(inviteLine, "디코 라운지 초대 줄 존재");
    const inviteUrlToken = inviteLine.slice("디코 라운지: ".length).split(" · ")[0].trim();
    const parsedInvite = new URL(inviteUrlToken);
    assert.equal(parsedInvite.protocol, "https:");
    assert.equal(parsedInvite.hostname, "discord.gg");
    assert.equal(parsedInvite.pathname, "/YfZD8d22wJ");
    assert.equal(res.data.items[0].inviteCardCopy.includes("Circle_Safe7"), false, "수락 전 인게임 ID 미노출");
    DATA.assertNoForbiddenKeys(res.data);
  } finally {
    server.close();
  }
});

// ── 5) Phase 7 UI DOM · 디자인 시스템(이모지 0 · 네온 글로우 0) · XSS 감사 ──
test("pubg-app.html Phase 7 DOM 요소 · 이모지/네온 글로우 0% · copy-lint 전수 감사", () => {
  for (const id of [
    "stats-diag-card", "stats-diag-platform", "stats-diag-nick", "stats-diag-run-btn", "stats-diag-demo-btn",
    "stats-diag-mode-badge", "stats-diag-kpis", "stats-weakness-card", "stats-routine-card", "stats-routine-steps", "stats-coaching-link",
    "drill-track-seg", "drill-tab-brief515", "drill-tab-tactical60", "drill-panel-brief515", "drill-panel-tactical60",
    "t60-scenario-row", "t60-timer-readout", "t60-start-btn", "t60-options", "t60-reasoning", "t60-submit-btn", "t60-result-card", "t60-coaching-link",
    "glossary-community-card", "gloss-tab-packs", "gloss-tab-deck", "gloss-search", "gloss-map-row", "gloss-sit-row",
    "gloss-pack-list", "gloss-custom-form", "gloss-term-input", "gloss-call-input", "gloss-export-btn", "gloss-my-deck-list",
    "server-filter-row", "tier-filter-row", "mic-mode-filter-row", "play-style-filter-row", "vc-copy-invite-btn",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `Phase 7 DOM 요소 누락: #${id}`);
  }

  // Phase 7 신규 카드 마크업에 이모지 0건
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const statsSection = HTML.slice(HTML.indexOf('id="stats-diag-card"'), HTML.indexOf('id="minitools-card"'));
  assert.equal(emojiRe.test(statsSection), false, "전적 진단 + 5~15초/60초 브리핑 카드에 이모지 금지");
  const glossSection = HTML.slice(HTML.indexOf('id="glossary-community-card"'), HTML.indexOf('id="wrong-map-card"'));
  assert.equal(emojiRe.test(glossSection), false, "단어장 공유 커뮤니티 카드에 이모지 금지");
  const kkanbuFilterSection = HTML.slice(HTML.indexOf('id="kkanbu-filter-card"'), HTML.indexOf('id="kkanbu-list"'));
  assert.equal(emojiRe.test(kkanbuFilterSection), false, "깐부 4중 필터 카드에 이모지 금지");

  // Phase 7 CSS 네온 글로우(box-shadow glow / text-shadow glow) 0건
  const p7CssStart = HTML.indexOf("/* Item #61 Phase 7:");
  const p7CssEnd = HTML.indexOf(".coach-bridge {", p7CssStart);
  assert.ok(p7CssStart > 0 && p7CssEnd > p7CssStart);
  const p7Css = HTML.slice(p7CssStart, p7CssEnd);
  assert.equal(/text-shadow|neon|drop-shadow/i.test(p7Css), false, "Phase 7 CSS 네온 글로우 금지");

  // Phase 7 데이터 문구 copy-lint 감사
  const texts = [];
  for (const sc of DATA.TACTICAL_60S_SCENARIOS) {
    texts.push(sc.title, sc.situation, sc.principle, sc.modelCallout, ...sc.options);
  }
  for (const p of Object.values(DATA.STATS_WEAKNESS_PATTERNS)) {
    texts.push(p.label, p.badge, p.summary, p.routineTitle);
    for (const st of p.steps) texts.push(st.title, st.detail, st.jumpLabel);
  }
  for (const pack of DATA.GLOSSARY_COMMUNITY_PACKS) {
    texts.push(pack.title, pack.summary);
    for (const e of pack.entries) texts.push(e.term, e.meaning, e.call);
  }
  const forbiddenRe = /(?<!안전)핀|솔로|!!|~~|전술적 우위|사령탑|역산·노힐|확보한다|한 치 오차|극대화|압도적|뇌지컬|마에스트로|정본 콜|정본 브리핑|확실하게|완벽하게|완벽히|체계적으로|특별한|최고의|함께 성장|여러분의|무조건|100% 보장|\d+원|레벨\s*테스트|youtube\.com|youtu\.be/i;
  for (const t of texts) {
    assert.equal(forbiddenRe.test(t), false, `Phase 7 문구 규칙 위반: ${t}`);
  }
});
