"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// Project MRI-YUBI — 유비서 AI 1:1 밀착 레벨테스트 비공개 베타 엔진 (Phase 1 MVP)
//   POST /api/yubi/scan        — 15초 전적·텔레메트리 스캔 (Demo 모드 API 0콜 지원)
//   POST /api/yubi/turn        — 유비서 맞춤형 꼬리질문 & 리액션 (Gemini 2.5 Flash + 결정론적 폴백)
//   POST /api/yubi/report      — 6각 레이더 · MRI 등급 · 핵심 개선 포인트 TOP 3 · 1-Step 피드백 · diagToken 발급
//   GET  /api/yubi/diag/:token — 발급된 초진 차트 조회 (apply.html?diag=YUBI_xxx 자동 첨부용)
//
// 안전 가드:
//   · 10 RPM 보호: 동일 닉네임 30분 캐시 + 전용 슬라이딩 윈도우(분당 최대 6콜) + 동시요청 합치기
//   · 기존 /api/* · 킬내기 · 등록계 쿼터 침범 방지
//   · PII 마스킹(전화번호 · 계좌 · 이메일 · 디코 핸들) 선처리 후 저장/LLM 전달
//   · 시드 JSON 모듈화: data/yubi_clinical_seeds.json (추후 30건 파일로 무중단 교체 가능)
// ═══════════════════════════════════════════════════════════════════════════════
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const R = require("./replay-core.js");
const HP = require("./hour-pass.js");
// 직강 시간권 값 — 판매 스위치가 꺼져 있으면 값 대신 언제부터 신청하는지만 적는다(hour-pass.js)
const PASS_WON = Object.fromEntries(HP.PASSES.map((p) => [p.hours, `${p.hours}시간 ${p.won.toLocaleString("ko-KR")}원`]));
const PASS_OPEN = HP.SALE_OPEN === true;

const SHARDS = new Set(["steam", "kakao"]);
const NAME_RE = /^[A-Za-z0-9_-]{2,32}$/;
const DIAG_TOKEN_RE = /^YUBI_[A-Z0-9]{6,20}$/;
const DEFAULT_SCAN_CACHE_TTL_MS = 30 * 60_000;   // 동일 닉네임 30분 캐시
const DEFAULT_MAX_RPM = 6;                       // 10 RPM 키 보호: 유비서 전용 분당 최대 6콜(킬내기·등록계 4 RPM 여유 확보)
const CALLS_PER_REAL_SCAN = 3;                   // 실전 스캔 1회당 PUBG RPM 차감 실호출 비용(players 1 + ranked 1 + season 1 → 분당 최대 2스캔 = 6콜)
const DEFAULT_DIAG_TTL_MS = 24 * 3600_000;       // 초진 차트 메모리 TTL 24시간
const DEFAULT_SESSION_TTL_MS = 2 * 3600_000;     // 진행 중 세션 메모리 TTL 2시간
const TELEMETRY_TIMEOUT_MS = 6_000;
const TELEMETRY_MAX_BYTES = 40 * 1024 * 1024;
const GEMINI_TIMEOUT_MS = 8_000;
const GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_TURNS = 3;

const RADAR_LABELS = ["주도권(인서클)", "우선순위(전환)", "포지션(간격)", "강제(마무리)", "생존·투척", "초탄 피지컬"];
const BANNED_AI_WORDS = [
  "병명", "임상",
  "확실하게", "완벽하게", "체계적으로", "특별한", "최고의", "함께 성장", "여러분의",
  "분석 결과", "데이터상", "사용자님", "도움이 되셨나요", "최적의", "제안드립니다",
  "확인되었습니다", "진행하겠습니다", "추천드려요", "해드려요",
];

// ── 시드 로더 (30건 JSON 무중단 교체 지원) ─────────────────────────────────────
function loadClinicalSeeds(customPath) {
  const defaultPath = path.join(__dirname, "data", "yubi_clinical_seeds.json");
  const base = JSON.parse(fs.readFileSync(defaultPath, "utf8"));
  const target = customPath || process.env.YUBI_SEEDS_PATH;
  if (!target || path.resolve(target) === path.resolve(defaultPath)) return base;
  try {
    const ext = JSON.parse(fs.readFileSync(target, "utf8"));
    if (Array.isArray(ext)) {
      return { ...base, cards: ext.length ? ext : base.cards };
    }
    if (ext && typeof ext === "object") {
      return {
        ...base,
        ...ext,
        syndromes: { ...base.syndromes, ...(ext.syndromes || {}) },
        cards: Array.isArray(ext.cards) && ext.cards.length ? ext.cards : base.cards,
        graduateCases: Array.isArray(ext.graduateCases) && ext.graduateCases.length ? ext.graduateCases : base.graduateCases,
        tacticalQuizzes: Array.isArray(ext.tacticalQuizzes) && ext.tacticalQuizzes.length ? ext.tacticalQuizzes : base.tacticalQuizzes,
        demoPersonas: { ...base.demoPersonas, ...(ext.demoPersonas || {}) },
      };
    }
  } catch (e) {
    console.warn("[yubi] 외부 시드 로드 실패, 기본 시드 사용:", e && e.message);
  }
  return base;
}

// ── PII 마스킹(Fail-Safe 로컬 정제) ───────────────────────────────────────────
function sanitizePii(raw, maxLen = 200) {
  let s = String(raw == null ? "" : raw).replace(/[\r\n\t]+/g, " ").trim();
  if (!s) return "";
  s = s.replace(/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/g, "[PHONE_MASKED]");
  s = s.replace(/\b0\d{1,2}[-\s.]\d{3,4}[-\s.]\d{4}\b/g, "[PHONE_MASKED]");
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL_MASKED]");
  s = s.replace(/\b\d{3,6}[-\s]?\d{2,6}[-\s]?\d{3,6}\b/g, (m) => (m.replace(/\D/g, "").length >= 10 ? "[ACCOUNT_MASKED]" : m));
  s = s.replace(/(^|\s)@[A-Za-z0-9._-]{2,32}\b/g, "$1[HANDLE_MASKED]");
  s = s.replace(/\b[A-Za-z0-9._-]{2,32}#\d{4}\b/g, "[HANDLE_MASKED]");
  return s.slice(0, maxLen).trim();
}

function maskNickname(nick) {
  const s = String(nick || "").trim();
  if (s.length <= 2) return s ? s[0] + "*" : "***";
  if (s.length <= 4) return s.slice(0, 2) + "**";
  return s.slice(0, 3) + "***";
}

function interpolate(tpl, vars) {
  return String(tpl || "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => {
    const v = vars[k];
    return v == null || v === "" ? "0" : String(v);
  });
}

function hasBannedAiWord(text) {
  const s = String(text || "");
  return BANNED_AI_WORDS.some((w) => s.includes(w));
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function createLru(max) {
  const m = new Map();
  return {
    get(k) {
      if (!m.has(k)) return undefined;
      const v = m.get(k);
      m.delete(k);
      m.set(k, v);
      return v;
    },
    set(k, v) {
      m.delete(k);
      m.set(k, v);
      if (m.size > max) m.delete(m.keys().next().value);
    },
    delete(k) { return m.delete(k); },
    get size() { return m.size; },
  };
}

// ── 텔레메트리 요약 추출기 (replay-core.js 재사용 · 실패 안전) ────────────────
function distM(a, b) {
  if (!a || !b || a.x == null || b.x == null) return null;
  const dx = (a.x - b.x) / 100;
  const dy = (a.y - b.y) / 100;
  return Math.round(Math.hypot(dx, dy));
}

function summarizeParsedTelemetry(parsed, accountId) {
  const myTrack = parsed.tracks[accountId] || [];
  let blueOutsideSec = 0;
  for (let i = 1; i < myTrack.length; i++) {
    const dt = Math.min(15, Math.max(0, myTrack[i].t - myTrack[i - 1].t));
    if (myTrack[i].inBlue) blueOutsideSec += dt;
  }

  // 수축 지각: 2~5페이즈 수축 시점에 파란 원 밖에 있었던 횟수
  let lateShrinkCount = 0;
  for (const ph of parsed.phases || []) {
    if (ph.phase >= 2 && ph.phase <= 5 && ph.label && ph.label.includes("수축")) {
      const pos = R.positionAt(myTrack, ph.t);
      const z = R.zoneAt(parsed.zones, ph.t);
      if (pos && z && z.white) {
        const d = distM(pos, z.white);
        if (d != null && d > z.white.r / 100) lateShrinkCount++;
      }
    }
  }

  // 착지 → 첫 사망/교전 시간
  const myLand = (parsed.landings || []).find((l) => l.accountId === accountId);
  const myDeathT = R.deathTime(parsed, accountId);
  const earlyDrop = myLand && myDeathT != null && (myDeathT - myLand.t) <= 60;

  // 아군 기절 직후 연쇄 기절 & 무대응 & 본인 기절 시 팀원 거리
  let chainKnockCount = 0;
  let unansweredKnocks = 0;
  let meKnockedNearestM = 0;
  const groggies = (parsed.combat || []).filter((c) => c.type === "groggy");
  for (const g of groggies) {
    if (g.target === accountId) {
      let nearest = Infinity;
      for (const m of parsed.team.members || []) {
        if (m.accountId === accountId) continue;
        const mp = R.positionAt(parsed.tracks[m.accountId], g.t);
        const myp = R.positionAt(myTrack, g.t);
        const d = distM(mp, myp);
        if (d != null && d < nearest) nearest = d;
      }
      if (Number.isFinite(nearest)) meKnockedNearestM = Math.max(meKnockedNearestM, nearest);
    } else if (g.side === "theirs" && g.target && g.target !== accountId) {
      // 아군이 기절함 → 25초 내 내가 5m 접근 후 추가 기절 여부 / 10초 내 우리 팀 사격 여부
      const follow = groggies.find((x) => x.t > g.t && x.t <= g.t + 25 && x.target === accountId);
      if (follow) {
        const d = distM({ x: follow.tx ?? follow.x, y: follow.ty ?? follow.y }, { x: g.tx ?? g.x, y: g.ty ?? g.y });
        if (d != null && d <= 15) chainKnockCount++;
      }
      const ourAction = (parsed.combat || []).some((c) => c.t >= g.t && c.t <= g.t + 10 && c.side === "ours" && (c.type === "attack" || c.type === "damage"));
      if (!ourAction) unansweredKnocks++;
    }
  }

  // 피해 교환비 & 근접 선제 사격 패배 추정
  let dealt = 0, taken = 0;
  for (const c of parsed.combat || []) {
    if (c.type === "damage") {
      if (c.actor === accountId) dealt += Number(c.damage || 0);
      else if (c.target === accountId) taken += Number(c.damage || 0);
    }
  }
  const tradeRatio = taken > 0 ? Math.round((dealt / taken) * 100) / 100 : (dealt > 0 ? 1.5 : 0.85);

  return {
    blueOutsideSec: Math.round(blueOutsideSec),
    lateShrinkCount,
    earlyDrop: !!earlyDrop,
    chainKnockCount,
    unansweredKnocks,
    meKnockedNearestM,
    tradeRatio,
  };
}

// ── 전적 + 매치 + 텔레메트리 → 7대 핵심 개선 포인트 초기 진단 점수 계산(결정론적) ────
function deriveFeaturesAndScores(playerInfo, matchSummaries, teleSummaries) {
  const avgDmg = Number(playerInfo.avgDmg || 0);
  const kda = Number(playerInfo.kda || 1.0);
  const rounds = Number(playerInfo.rounds || 0);
  const matchesAnalyzed = Math.max(1, matchSummaries.length || Math.min(12, rounds || 1));

  // 매치 요약에서 기본 지표 추출
  const earlyMatches = matchSummaries.filter((m) => m.survived != null && m.survived > 0 && m.survived <= 150).length;
  const lowFinishMatches = matchSummaries.filter((m) => (m.damage || 0) >= 240 && (m.kills || 0) <= 1).length;
  const avgSurvived = matchSummaries.length
    ? Math.round(matchSummaries.reduce((s, m) => s + (m.survived || 0), 0) / matchSummaries.length)
    : (avgDmg >= 220 ? 980 : avgDmg >= 150 ? 780 : 540);

  let lateShrinkCount = 0;
  let blueOutsideSec = 0;
  let chainKnockCount = 0;
  let meKnockedNearestM = 0;
  let unansweredKnocks = 0;
  let tradeRatio = kda > 0 ? Math.round(Math.min(2.2, Math.max(0.45, kda * 0.68)) * 100) / 100 : 0.78;
  let earlyDropCount = earlyMatches;

  if (teleSummaries.length > 0) {
    lateShrinkCount = teleSummaries.reduce((s, t) => s + (t.lateShrinkCount || 0), 0);
    blueOutsideSec = Math.round(teleSummaries.reduce((s, t) => s + (t.blueOutsideSec || 0), 0) / teleSummaries.length);
    chainKnockCount = teleSummaries.reduce((s, t) => s + (t.chainKnockCount || 0), 0);
    meKnockedNearestM = Math.max(...teleSummaries.map((t) => t.meKnockedNearestM || 0));
    unansweredKnocks = teleSummaries.reduce((s, t) => s + (t.unansweredKnocks || 0), 0);
    tradeRatio = Math.round((teleSummaries.reduce((s, t) => s + (t.tradeRatio || 0.8), 0) / teleSummaries.length) * 100) / 100;
    const teleEarly = teleSummaries.filter((t) => t.earlyDrop).length;
    if (teleEarly > earlyDropCount) earlyDropCount = teleEarly;
  } else {
    // 텔레메트리가 없거나 생략된 경우 전적/매치 요약 기반 보수적 추정치
    lateShrinkCount = avgSurvived < 750 && avgDmg < 200 ? 2 : 1;
    blueOutsideSec = avgSurvived < 750 ? 118 : 64;
    chainKnockCount = avgDmg < 210 ? 2 : 1;
    meKnockedNearestM = avgDmg >= 200 && kda < 1.8 ? 86 : 58;
    unansweredKnocks = kda < 1.3 ? 2 : 1;
  }

  const earlyDropPct = Math.round((earlyDropCount / matchesAnalyzed) * 100);
  const lateMoveSec = lateShrinkCount >= 3 ? 58 : lateShrinkCount === 2 ? 46 : 29;
  const firstShotLostPct = avgDmg < 140 ? 64 : avgDmg < 190 ? 48 : 32;

  const features = {
    matchesAnalyzed,
    lateShrinkCount,
    lateMoveSec,
    blueOutsideSec,
    chainKnockCount,
    meKnockedNearestM,
    unansweredKnocks,
    tradeRatio,
    earlyDropCount,
    earlyDropPct,
    firstShotLostPct,
    telemetryParsedCount: teleSummaries.length,
  };

  // 7대 핵심 개선 포인트 진단 초기 스코어 (20 ~ 82 범위)
  const scores = {
    "SYN-01": clamp(34 + lateShrinkCount * 11 + (blueOutsideSec >= 110 ? 14 : 0), 20, 82),
    "SYN-02": clamp(32 + chainKnockCount * 15 + (avgDmg < 190 ? 10 : 0), 20, 82),
    "SYN-03": clamp(28 + (meKnockedNearestM >= 80 ? 28 : meKnockedNearestM >= 60 ? 14 : 4), 20, 82),
    "SYN-04": clamp(30 + unansweredKnocks * 14 + (kda < 1.2 ? 8 : 0), 20, 82),
    "SYN-05": clamp(26 + (avgDmg >= 220 && kda < 2.2 ? 32 : 0) + (tradeRatio <= 0.72 ? 18 : 0) + lowFinishMatches * 10, 20, 82),
    "SYN-06": clamp(24 + (earlyDropPct >= 35 ? 36 : earlyDropPct >= 20 ? 18 : 4) + (avgSurvived < 600 ? 12 : 0), 20, 82),
    "SYN-07": clamp(28 + (firstShotLostPct >= 60 ? 34 : firstShotLostPct >= 45 ? 18 : 4) + (avgDmg < 145 ? 10 : 0), 20, 82),
  };

  // 6각 레이더 기본값
  const baseSkill = clamp(32 + Math.min(48, Math.round(avgDmg / 5.5)), 30, 80);
  const radarBase = [
    clamp(baseSkill - Math.round((scores["SYN-01"] + scores["SYN-06"]) / 8) + 12, 25, 86),
    clamp(baseSkill - Math.round((scores["SYN-02"] + scores["SYN-04"]) / 8) + 12, 25, 86),
    clamp(baseSkill - Math.round(scores["SYN-03"] / 4) + 12, 25, 86),
    clamp(baseSkill - Math.round(scores["SYN-05"] / 4) + 12, 25, 86),
    clamp(baseSkill - Math.round((scores["SYN-01"] + scores["SYN-02"]) / 9) + 10, 25, 86),
    clamp(baseSkill - Math.round(scores["SYN-07"] / 4) + 14, 25, 88),
  ];

  return { telemetryFeatures: features, baseScores: scores, radarBase };
}

function buildVars(player, tf) {
  return {
    nick: player.pubgName || "플레이어",
    tier: player.tier || "Unranked",
    dmg: player.avgDmg != null ? player.avgDmg : 0,
    n: tf.matchesAnalyzed || player.rounds || 10,
    kills: player.kills != null ? player.kills : 0,
    late: tf.lateShrinkCount || 0,
    late_sec: tf.lateMoveSec || 35,
    outside: tf.blueOutsideSec || 0,
    chain: tf.chainKnockCount || 0,
    far: tf.meKnockedNearestM || 65,
    freeze: tf.unansweredKnocks || 0,
    early: tf.earlyDropPct || 0,
    early_n: tf.earlyDropCount || 0,
    trade: tf.tradeRatio != null ? tf.tradeRatio : 0.8,
    first_lost: tf.firstShotLostPct || 40,
  };
}

function selectCandidateCards(seeds, scores, player, tf, count = DEFAULT_TURNS) {
  const vars = buildVars(player, tf);
  const rankedSyns = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
  const chosen = [];
  const usedCards = new Set();

  for (const synCode of rankedSyns) {
    if (chosen.length >= count) break;
    const pool = seeds.cards.filter((c) => c.syndrome_code === synCode && !usedCards.has(c.card_code));
    if (!pool.length) continue;
    const card = pool[0];
    usedCards.add(card.card_code);
    chosen.push({
      card_code: card.card_code,
      syndrome_code: card.syndrome_code,
      curriculum_axis: card.curriculum_axis,
      title: card.title,
      expressionKey: card.expressionKey || "sat/24_look",
      question: interpolate(card.question, vars),
      context: card.context,
      showFreeNote: chosen.length === count - 1 || !!card.showFreeNote,
      choices: card.choices.map((ch) => ({
        key: ch.key,
        label: interpolate(ch.label, vars),
        score_delta: ch.score_delta || {},
        expressionKey: ch.expressionKey || "sat/24_look",
        reply: interpolate(ch.reply, vars),
      })),
    });
  }

  return chosen;
}

function pickScanGreeting(player, tf, scores) {
  const topSyn = Object.keys(scores).sort((a, b) => scores[b] - scores[a])[0];
  const fallbackNote = player.damageSource === "sample" ? "경쟁전 기록이 적어서 일겜 기준으로 봤어. " : "";
  if (player.avgDmg >= 220) {
    return {
      expressionKey: "sat/06_surprise",
      greeting: `${fallbackNote}오, ${player.tier}에 평딜 ${player.avgDmg}? 샷은 치는데. 그럼 왜 치킨이 안 나오는지 디테일부터 짚어 볼게.`,
    };
  }
  if (tf.earlyDropPct >= 40 && tf.earlyDropCount >= 2) {
    return {
      expressionKey: "sat/10_sigh",
      greeting: `${fallbackNote}하아. 최근 ${tf.matchesAnalyzed}판 중 ${tf.earlyDropCount}판이 초반에 끝났어. 내리는 자리랑 초탄부터 물어볼게.`,
    };
  }
  if (topSyn === "SYN-01" && tf.blueOutsideSec >= 90) {
    return {
      expressionKey: "sat/04_tease",
      greeting: `${fallbackNote}잠깐, 이거 뭐야. ${tf.matchesAnalyzed}판 중에 원 밖 체류 ${tf.blueOutsideSec}초가 잡혔네. 몇 가지만 솔직하게 답해 봐.`,
    };
  }
  return {
    expressionKey: "sat/24_look",
    greeting: `${fallbackNote}${player.tier}에 평딜 ${player.avgDmg} 확인했어. 네 기록에서 걸리는 습관 세 개만 바로 물어볼게.`,
  };
}

// ── Gemini 2.5 Flash 호출기 (실패 시 100% 결정론적 폴백) ───────────────────────
async function callGeminiTurn({ apiKey, fetchImpl, session, currentCard, chosenOption, userReply, nextCard, expressions }) {
  if (!apiKey) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GEMINI_TIMEOUT_MS);
  try {
    const prompt = [
      "너는 MRI ACADEMY의 20살 한국 여자 AI 비서 '유비서'다.",
      "말투 규칙: 반말, 상큼발랄 + 적당한 츤츤 팩폭 뒤 편들기 한 줄. 한 턴 1~2문장(60자 내외). 느낌표 최대 1개. 이모지/~~/!! 금지.",
      "금지어 절대 사용 금지: " + BANNED_AI_WORDS.join(", "),
      "반드시 아래 JSON 스키마만 출력하라:",
      '{"reaction":"string","expressionKey":"string","nextQuestionLead":"string"}',
      `expressionKey는 반드시 다음 14개 중 하나만 선택: ${expressions.join(", ")}`,
      "",
      `[플레이어] 닉네임:${session.player.pubgName}, 티어:${session.player.tier}, 평딜:${session.player.avgDmg}`,
      `[질문 카드] ${currentCard.card_code} (${currentCard.syndrome_code}): ${currentCard.question}`,
      `[유저 선택] ${chosenOption ? `${chosenOption.key}. ${chosenOption.label}` : "(직접 입력)"}`,
      userReply ? `[유저 한 줄 메모] ${userReply}` : "",
      `[기본 리액션 참고] ${chosenOption ? chosenOption.reply : currentCard.title}`,
      nextCard ? `[다음 질문] ${nextCard.question}` : "[다음 단계] 2D 전술 퀴즈로 이동",
    ].filter(Boolean).join("\n");

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const r = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.65,
          maxOutputTokens: 280,
        },
      }),
    });
    if (!r.ok) return null;
    const data = await r.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed.reaction !== "string" || !parsed.reaction.trim()) return null;
    const reaction = sanitizePii(parsed.reaction, 180);
    if (!reaction || hasBannedAiWord(reaction)) return null;
    const expressionKey = expressions.includes(parsed.expressionKey)
      ? parsed.expressionKey
      : (chosenOption?.expressionKey || "sat/24_look");
    const nextQuestionLead = typeof parsed.nextQuestionLead === "string" && !hasBannedAiWord(parsed.nextQuestionLead)
      ? sanitizePii(parsed.nextQuestionLead, 120)
      : "";
    return { reaction, expressionKey, nextQuestionLead };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── 추천 트랙 & 최종 리포트 빌더 ──────────────────────────────────────────────
function pickRecommendedTrack(player, top3) {
  const topCodes = top3.map((s) => s.code);
  const tierStr = String(player.tier || "");
  const isCrystalPlus = /crystal|diamond|master|survivor/i.test(tierStr) || (player.rp || 0) >= 2800;
  if (isCrystalPlus && (player.avgDmg || 0) >= 220 && (player.rounds || 0) >= 50) {
    return {
      code: "DIRECTOR_LECTURE_8",
      title: `이무리 원장 직강 (${PASS_OPEN ? PASS_WON[24] : HP.SALE_WAIT} / 주말 자유반 월 199,000원)`,
      applyType: "레벨 테스트",
      reason: "크리스탈 이상 · 평딜 220+ · 50판+ 직강 자격 조건에 가까워 후반 오더·강제 심화가 가장 빠릅니다.",
      yubiLine: `이 정도면 트레이너 수업은 좀 아까워. 원장 직강 자격이 되네. ${PASS_OPEN ? `${PASS_WON[24]}, ` : "직강 시간권은 1월 2일부터 신청할 수 있고, "}주말 자유반은 월 199,000원이야.`,
    };
  }
  if (topCodes[0] === "SYN-06" || topCodes[0] === "SYN-07" || (player.avgDmg || 0) < 145) {
    return {
      code: "TRACK_B_DIRECT_START_10P",
      title: `트랙 B · 이무리 원장 개인레슨 (${PASS_OPEN ? `이무리 직강 ${PASS_WON[8]}~` : HP.SALE_WAIT})`,
      applyType: "이무리 직강 시간권",
      reason: `초반 낙하 설계와 초탄 기본기는 이무리 원장과 둘이 하면서 그 자리에서 고치는 게 빨라요. ${HP.PERSONAL_TEXT}.`,
      yubiLine: `네 핵심 개선 항목은 기초 공사 쪽이야. 트랙 B는 ${PASS_OPEN ? `직강 ${PASS_WON[8]}` : "1월 2일부터 신청하는 직강 시간권"}이고, 개인레슨은 1회에 3시간이 빠져.`,
    };
  }
  return {
    code: "TRACK_A_LEVELTEST_20K",
    title: "트랙 A · 레벨테스트 (20,000원 · 단품)",
    applyType: "레벨 테스트",
    reason: "리플레이 2판과 실내 사격장 50m 초탄을 이무리 원장이 60~90분 직접 봅니다(수강료 차감·환불 없음).",
    yubiLine: "너는 알면서 몸이 안 따라오는 단계야. 레벨테스트는 20,000원 단품이고, 방금 만든 초진 차트는 내가 원장님한테 그대로 넘겨.",
  };
}

function buildFinalReport(seeds, session, quizAnswersInput) {
  const quizzes = seeds.tacticalQuizzes || [];
  const scores = { ...session.syndromeScores };
  const quizResults = [];
  let quizCorrectCount = 0;

  for (let i = 0; i < quizzes.length; i++) {
    const q = quizzes[i];
    const picked = Array.isArray(quizAnswersInput)
      ? quizAnswersInput[i]
      : (quizAnswersInput && typeof quizAnswersInput === "object" ? (quizAnswersInput[q.id] || quizAnswersInput[String(i)]) : null);
    const key = picked ? String(picked).trim().toUpperCase() : null;
    const opt = q.options.find((o) => o.key === key) || null;
    const isCorrect = key === q.correct;
    if (isCorrect) quizCorrectCount++;
    if (opt && opt.badSyn) {
      scores[opt.badSyn] = clamp((scores[opt.badSyn] || 30) + 18, 5, 99);
    }
    quizResults.push({
      id: q.id,
      title: q.title,
      picked: key,
      correct: q.correct,
      isCorrect,
      feedback: opt ? opt.feedback : "미응답 문항",
    });
  }

  // 6각 레이더 계산 (텔레메트리 기본값 + 문진 + 전술 퀴즈)
  const radar = (session.radarBase || [50, 50, 50, 50, 50, 50]).slice(0, 6);
  if (quizResults[0]) radar[0] = clamp(radar[0] + (quizResults[0].isCorrect ? 10 : -7), 22, 95);
  if (quizResults[1]) radar[1] = clamp(radar[1] + (quizResults[1].isCorrect ? 12 : -8), 22, 95);
  if (quizResults[2]) radar[3] = clamp(radar[3] + (quizResults[2].isCorrect ? 12 : -7), 22, 95);
  radar[2] = clamp(radar[2] + quizCorrectCount * 3 - Math.round(Math.max(0, (scores["SYN-03"] || 40) - 55) / 4), 22, 95);
  radar[4] = clamp(radar[4] + (quizCorrectCount >= 2 ? 6 : -4), 22, 95);
  radar[5] = clamp(radar[5] - Math.round(Math.max(0, (scores["SYN-07"] || 40) - 55) / 3), 22, 95);

  const avgScore = Math.round(radar.reduce((s, v) => s + v, 0) / radar.length);
  const grade = avgScore >= 78 ? "MRI A+"
    : avgScore >= 68 ? "MRI A-"
    : avgScore >= 57 ? "MRI B+"
    : avgScore >= 47 ? "MRI B-"
    : "MRI C+";

  const potential = avgScore >= 68
    ? "교정 시 예상 도달: 서바이버 (3,700+ RP · 350딜+)"
    : avgScore >= 50
    ? "교정 시 예상 도달: 다이아 ~ 마스터 (280딜+)"
    : "교정 시 예상 도달: 플래티넘 ~ 다이아 (220딜+)";

  const vars = buildVars(session.player, session.telemetryFeatures);
  const top3Codes = Object.keys(scores).sort((a, b) => scores[b] - scores[a]).slice(0, 3);
  const top3 = top3Codes.map((code, idx) => {
    const def = seeds.syndromes[code];
    const hasNum = (code === "SYN-01" && vars.late > 0)
      || (code === "SYN-02" && vars.chain > 0)
      || (code === "SYN-03" && vars.far >= 60)
      || (code === "SYN-04" && vars.freeze > 0)
      || (code === "SYN-05" && vars.dmg > 0)
      || (code === "SYN-06" && vars.early > 0)
      || (code === "SYN-07" && vars.first_lost > 0);
    return {
      rank: idx + 1,
      code: def.code,
      axis: def.axis,
      name: def.name,
      shortName: def.shortName,
      severity: scores[code],
      roast: hasNum ? interpolate(def.roastTemplate, vars) : def.roastFallback,
      evidence: interpolate(def.evidenceTemplate, vars),
      prescription: def.prescription,
      practiceDrill: def.practiceDrill,
      comfortLine: def.comfortLine,
      focusTag: def.focusTag,
      youtubeRef: def.youtubeRef,
    };
  });

  // 공개 기준집 기반 100% 가상 개선 사례 매칭 (실제 개인 상담 사례 아님)
  const cases = seeds.graduateCases || [];
  let matchedCase = cases[0] || null;
  let bestOverlap = -1;
  for (const c of cases) {
    const overlap = (c.matchSyndromes || []).filter((s) => top3Codes.includes(s)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      matchedCase = c;
    }
  }

  const recommendedTrack = pickRecommendedTrack(session.player, top3);
  const clanEligible = (session.player.damageSource === "ranked" && session.player.avgDmg >= 140 && session.player.rounds >= 50)
    || (session.player.avgDmg >= 150 && session.player.rounds >= 100);

  const primary = top3[0];
  const roastCard = {
    headline: `${maskNickname(session.player.pubgName)} · ${primary.shortName}`,
    oneLiner: primary.roast.slice(0, 44),
    comfortLine: primary.comfortLine,
    grade,
  };

  const applyFocusTags = [...new Set(top3.map((t) => t.focusTag).filter(Boolean))];
  const missedIds = quizResults.filter((q) => !q.isCorrect).map((q) => q.id);

  return {
    player: {
      pubgName: session.player.pubgName,
      pubgNameMasked: maskNickname(session.player.pubgName),
      shard: session.player.shard,
      tier: session.player.tier,
      rp: session.player.rp,
      avgDmg: session.player.avgDmg,
      rounds: session.player.rounds,
      kda: session.player.kda,
      damageSource: session.player.damageSource,
      demo: !!session.demo,
    },
    grade,
    avgScore,
    potential,
    radar: {
      labels: RADAR_LABELS,
      values: radar,
      masterRef: [82, 84, 80, 82, 78, 80],
    },
    quizSummary: {
      correct: quizCorrectCount,
      total: quizzes.length,
      missedIds,
      results: quizResults,
    },
    top3,
    primaryPrescription: {
      syndromeCode: primary.code,
      syndromeName: primary.name,
      oneStepRule: primary.prescription,
      practiceDrill: primary.practiceDrill,
      youtubeRef: primary.youtubeRef,
    },
    roastCard,
    graduateCase: matchedCase,
    yubiClosing: {
      expressionKey: "sat/09_heart",
      summary: `지금 점수 막힌 제일 큰 이유는 [${primary.shortName}] 하나야. 오늘 저녁 수칙 하나만 지켜 보고 다음 주에 다시 와.`,
      bridge: "근데 두 가지는 내가 못 봐. 네 초탄이 왜 튀는지랑 교전 중에 콜이 입 밖으로 나오는지. 그건 화면 같이 보는 사람이 필요해.",
    },
    recommendedTrack,
    clanEligible,
    freeNote: session.freeNote || "",
    applyFocusTags,
    telemetryFeatures: session.telemetryFeatures,
  };
}

function formatApplyMemo(diagToken, report) {
  const topNames = (report.top3 || []).map((t) => `${t.code}(${t.shortName})`).join(", ");
  const quiz = report.quizSummary ? `${report.quizSummary.correct}/${report.quizSummary.total}` : "-";
  const note = report.freeNote ? ` · 고민:${report.freeNote}` : "";
  return `[유비서AI초진:${diagToken}] ${report.grade} · ${report.player.tier}/${report.player.avgDmg}딜 · TOP3:${topNames} · 퀴즈:${quiz}${note}`.slice(0, 295);
}

// ── Express 라우트 마운트 ─────────────────────────────────────────────────────
/**
 * @param app Express 앱
 * @param deps { findPlayer, pubgGet, computeBPI, limit?, sbSelect?, sbInsert?,
 *               fetchImpl?, now?, hasPubgKey?, geminiApiKey?, maxRpm?, scanCacheTtlMs?, seedsPath? }
 */
function mountYubiLevelTest(app, deps = {}) {
  const seeds = loadClinicalSeeds(deps.seedsPath);
  const fetchImpl = deps.fetchImpl || fetch;
  const now = deps.now || Date.now;
  const hasPubgKey = deps.hasPubgKey || (() => !!process.env.PUBG_API_KEY);
  const getGeminiKey = () => (deps.geminiApiKey !== undefined ? deps.geminiApiKey : process.env.GEMINI_API_KEY || "");
  const maxRpm = Math.min(8, Math.max(CALLS_PER_REAL_SCAN, Number(deps.maxRpm ?? process.env.YUBI_MAX_RPM ?? DEFAULT_MAX_RPM)));
  const scanCacheTtlMs = Number(deps.scanCacheTtlMs ?? DEFAULT_SCAN_CACHE_TTL_MS);

  const scanCache = createLru(300);      // `${shard}:${lowerName}` → { at, data }
  const sessions = createLru(600);       // sessionId → session state
  const diagStore = createLru(1000);     // diagToken → { at, diagToken, report, applyMemoSummary }
  const inflight = new Map();
  const bucketTimestamps = [];           // 최근 60초 PUBG API 호출 비용 타임스탬프(1콜당 1슬롯, 스캔당 CALLS_PER_REAL_SCAN=3슬롯)

  const stat = {
    scansReal: 0,
    scansDemo: 0,
    scanCacheHits: 0,
    rateLimited: 0,
    pubgCalls: 0,
    turnsGemini: 0,
    turnsFallback: 0,
    reportsIssued: 0,
  };

  function consumeRateToken(cost = CALLS_PER_REAL_SCAN) {
    const t = now();
    while (bucketTimestamps.length && t - bucketTimestamps[0] >= 60_000) {
      bucketTimestamps.shift();
    }
    if (bucketTimestamps.length + cost > maxRpm) {
      stat.rateLimited++;
      const needFree = (bucketTimestamps.length + cost) - maxRpm;
      const pivotTs = bucketTimestamps[Math.min(bucketTimestamps.length - 1, Math.max(0, needFree - 1))] ?? t;
      const retryAfterSec = Math.max(1, Math.ceil((60_000 - (t - pivotTs)) / 1000));
      return { ok: false, retryAfterSec };
    }
    for (let i = 0; i < cost; i++) bucketTimestamps.push(t);
    return { ok: true, remaining: maxRpm - bucketTimestamps.length };
  }

  function newId(prefix, bytes = 6) {
    return prefix + crypto.randomBytes(bytes).toString("hex").toUpperCase();
  }

  async function fetchRealScanData(shard, pubgName) {
    const cacheKey = `${shard}:${pubgName.toLowerCase()}`;
    const hit = scanCache.get(cacheKey);
    if (hit && now() - hit.at < scanCacheTtlMs) {
      stat.scanCacheHits++;
      return { cached: true, ...hit.data };
    }

    if (inflight.has(cacheKey)) {
      return inflight.get(cacheKey);
    }

    const job = (async () => {
      if (!hasPubgKey()) {
        const e = new Error("PUBG_API_KEY 미설정");
        e.status = 503;
        e.code = "pubg_key_missing";
        throw e;
      }
      const token = consumeRateToken(CALLS_PER_REAL_SCAN);
      if (!token.ok) {
        const e = new Error("rate_limit_busy");
        e.status = 429;
        e.code = "rate_limit_busy";
        e.retryAfterSec = token.retryAfterSec;
        throw e;
      }

      stat.pubgCalls += CALLS_PER_REAL_SCAN;
      // findPlayer를 먼저 await해 1시간 pubgGet 캐시를 워밍업한 뒤 computeBPI를 순차 호출(콜드캐시 중복 /players 호출 차단)
      const playerObj = deps.findPlayer ? await deps.findPlayer(shard, pubgName) : null;
      const bpi = await deps.computeBPI(shard, pubgName, false);

      const resolvedName = (bpi && bpi.nickname) || (playerObj && playerObj.attributes && playerObj.attributes.name) || pubgName;
      const accountId = (bpi && bpi.accountId) || (playerObj && playerObj.id) || "";
      const basis = (bpi && bpi.basis) || {};
      const ranked = (bpi && bpi.ranked) || null;
      const sample = (bpi && bpi.sample) || null;

      const avgDmg = basis.avgDamage != null
        ? Math.round(basis.avgDamage)
        : (ranked && ranked.avgDamage != null ? Math.round(ranked.avgDamage) : (sample && sample.avgDamage != null ? Math.round(sample.avgDamage) : 0));
      const rounds = basis.damageSource === "ranked"
        ? (basis.rankedRounds || (ranked && ranked.roundsPlayed) || 0)
        : ((sample && sample.roundsPlayed) || (ranked && ranked.roundsPlayed) || 0);
      const tier = (bpi && bpi.rankedTier) || "Unranked";
      const rp = (ranked && ranked.currentRankPoint) || 0;
      const kda = (ranked && ranked.kda != null)
        ? Math.round(Number(ranked.kda) * 100) / 100
        : (sample && sample.kills != null && rounds ? Math.round((sample.kills / Math.max(1, rounds)) * 100) / 100 : 1.0);
      const kills = (sample && sample.kills != null) ? sample.kills : Math.round(kda * rounds * 0.7);

      // 최근 매치 2판 조회 (/matches는 PUBG 10 RPM 한도 밖) + 가능 시 텔레메트리 1판 요약
      const matchIds = (((playerObj && playerObj.relationships && playerObj.relationships.matches && playerObj.relationships.matches.data) || [])
        .map((m) => m.id)
        .filter(Boolean))
        .slice(0, 2);

      const matchSummaries = [];
      const teleSummaries = [];
      let teleUrlPicked = null;

      if (deps.pubgGet && matchIds.length) {
        for (const mid of matchIds) {
          try {
            const m = await deps.pubgGet(`/shards/${shard}/matches/${mid}`, 3600_000);
            const inc = (m && m.included) || [];
            const me = inc.find((i) => i.type === "participant" && i.attributes && i.attributes.stats && i.attributes.stats.playerId === accountId);
            const st = me && me.attributes && me.attributes.stats;
            if (st) {
              matchSummaries.push({
                id: mid,
                mapName: m.data && m.data.attributes ? m.data.attributes.mapName : "",
                kills: st.kills || 0,
                damage: Math.round(st.damageDealt || 0),
                survived: Math.round(st.timeSurvived || 0),
                rank: st.winPlace || null,
              });
            }
            if (!teleUrlPicked) {
              const asset = inc.find((i) => i.type === "asset" && i.attributes && /telemetry/i.test(i.attributes.name || "telemetry"));
              const url = asset && asset.attributes && asset.attributes.URL;
              if (url && /^https:\/\/telemetry-cdn\.(pubg|playbattlegrounds)\.com\//.test(url)) {
                teleUrlPicked = url;
              }
            }
          } catch (_) {
            // 매치 단건 실패는 무시하고 전적 기반으로 진행
          }
        }
      }

      if (teleUrlPicked && accountId && deps.skipTelemetry !== true) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TELEMETRY_TIMEOUT_MS);
        try {
          const r = await fetchImpl(teleUrlPicked, {
            headers: { "Accept-Encoding": "gzip", Accept: "application/json" },
            signal: ctrl.signal,
          });
          if (r && r.ok) {
            const len = Number(r.headers && r.headers.get && r.headers.get("content-length")) || 0;
            if (!len || len <= TELEMETRY_MAX_BYTES) {
              const events = JSON.parse(await r.text());
              const parsed = R.parseTelemetry(events, { accountId, team: true });
              teleSummaries.push(summarizeParsedTelemetry(parsed, accountId));
            }
          }
        } catch (_) {
          // 텔레메트리 타임아웃/CDN 오류 시 전적+매치 기반 추정으로 안전 폴백
        } finally {
          clearTimeout(timer);
        }
      }

      const player = {
        pubgName: resolvedName,
        shard,
        accountIdHash: accountId ? crypto.createHash("sha256").update(accountId).digest("hex").slice(0, 16) : "",
        tier,
        rp,
        avgDmg,
        rounds,
        kills,
        kda,
        damageSource: basis.damageSource || (ranked ? "ranked" : "sample"),
      };
      const derived = deriveFeaturesAndScores(player, matchSummaries, teleSummaries);
      const data = { player, ...derived };
      scanCache.set(cacheKey, { at: now(), data });
      return { cached: false, ...data };
    })();

    inflight.set(cacheKey, job);
    try {
      return await job;
    } finally {
      inflight.delete(cacheKey);
    }
  }

  function makeSession({ demo, cached, player, telemetryFeatures, baseScores, radarBase, scanGreeting, scanExpression }) {
    const sessionId = newId("ys_", 8);
    const candidateCards = selectCandidateCards(seeds, baseScores, player, telemetryFeatures, DEFAULT_TURNS);
    const greetingObj = scanGreeting
      ? { greeting: scanGreeting, expressionKey: scanExpression || "sat/24_look" }
      : pickScanGreeting(player, telemetryFeatures, baseScores);

    const session = {
      sessionId,
      createdAt: now(),
      demo: !!demo,
      cached: !!cached,
      player,
      telemetryFeatures,
      syndromeScores: { ...baseScores },
      radarBase: radarBase.slice(),
      candidateCards,
      turnsDone: [],
      freeNote: "",
      fsmState: "INTERVIEWING",
    };
    sessions.set(sessionId, session);

    const firstCard = candidateCards[0] || null;
    const scanLogs = [
      demo
        ? `DEMO PRESET 로드 완료 (${player.pubgName} · PUBG API 0콜)`
        : `${cached ? "30분 캐시 적중(API 0콜)" : "PUBG API 조회 완료"} · ${player.shard.toUpperCase()} / ${player.pubgName}`,
      `시즌 전적: ${player.tier}${player.rp ? ` (${player.rp} RP)` : ""} · ${player.rounds}판 · 평균 ${player.avgDmg}딜 · KDA ${player.kda}`,
      `텔레메트리 요약: 수축 지각 ${telemetryFeatures.lateShrinkCount}회 · 원 밖 ${telemetryFeatures.blueOutsideSec}초 · 연쇄 기절 ${telemetryFeatures.chainKnockCount}회 (상대 닉네임 적 1..N 비식별 완료)`,
      `이무리 7대 핵심 개선 포인트 상위 ${candidateCards.length}개 진단 질문 압축 완료 → Step 2 피드백 준비`,
    ];

    return {
      ok: true,
      demo: !!demo,
      cached: !!cached,
      sessionId,
      player: {
        pubgName: player.pubgName,
        pubgNameMasked: maskNickname(player.pubgName),
        shard: player.shard,
        tier: player.tier,
        rp: player.rp,
        avgDmg: player.avgDmg,
        rounds: player.rounds,
        kda: player.kda,
        damageSource: player.damageSource,
      },
      telemetryFeatures,
      syndromeScores: { ...session.syndromeScores },
      candidateCards: candidateCards.map((c) => ({
        card_code: c.card_code,
        syndrome_code: c.syndrome_code,
        curriculum_axis: c.curriculum_axis,
        title: c.title,
      })),
      totalTurns: candidateCards.length,
      currentTurn: firstCard ? {
        turnIndex: 0,
        card_code: firstCard.card_code,
        syndrome_code: firstCard.syndrome_code,
        curriculum_axis: firstCard.curriculum_axis,
        title: firstCard.title,
        question: firstCard.question,
        context: firstCard.context,
        expressionKey: firstCard.expressionKey,
        showFreeNote: firstCard.showFreeNote,
        choices: firstCard.choices.map((ch) => ({ key: ch.key, label: ch.label })),
      } : null,
      greeting: greetingObj.greeting,
      expressionKey: greetingObj.expressionKey,
      scanLogs,
    };
  }

  function getSession(sessionId) {
    const s = sessions.get(String(sessionId || ""));
    if (!s) return null;
    if (now() - s.createdAt > DEFAULT_SESSION_TTL_MS) {
      sessions.delete(s.sessionId);
      return null;
    }
    return s;
  }

  function getDiagFromMemory(token) {
    const d = diagStore.get(token);
    if (!d) return null;
    if (now() - d.at > DEFAULT_DIAG_TTL_MS) {
      diagStore.delete(token);
      return null;
    }
    return d;
  }

  const scanLimiter = deps.limit ? deps.limit("yubi_scan", 20, 60_000) : (req, res, next) => next();
  const turnLimiter = deps.limit ? deps.limit("yubi_turn", 40, 60_000) : (req, res, next) => next();

  // ── 1) POST /api/yubi/scan ──────────────────────────────────────────────────
  app.post("/api/yubi/scan", scanLimiter, async (req, res) => {
    try {
      const b = req.body || {};
      const demo = b.demo === true || b.demo === "true";
      const shard = String(b.shard || "steam").trim().toLowerCase();
      if (!SHARDS.has(shard)) {
        return res.status(400).json({ error: "invalid_shard", message: "플랫폼은 steam 또는 kakao만 지원해." });
      }

      if (demo) {
        stat.scansDemo++;
        const presetKey = String(b.preset || "rookie").trim().toLowerCase();
        const persona = Object.prototype.hasOwnProperty.call(seeds.demoPersonas, presetKey)
          ? seeds.demoPersonas[presetKey]
          : seeds.demoPersonas.rookie;
        const customName = String(b.pubgName || "").trim();
        const pubgName = NAME_RE.test(customName) ? customName : persona.pubgName;
        const player = {
          pubgName,
          shard,
          accountIdHash: "demo_" + persona.key,
          tier: persona.tier,
          rp: persona.rp,
          avgDmg: persona.avgDmg,
          rounds: persona.rounds,
          kills: persona.kills,
          kda: persona.kda,
          damageSource: persona.damageSource,
        };
        const out = makeSession({
          demo: true,
          cached: false,
          player,
          telemetryFeatures: { ...persona.telemetryFeatures },
          baseScores: { ...persona.baseScores },
          radarBase: persona.radarBase.slice(),
          scanGreeting: persona.scanGreeting,
          scanExpression: persona.scanExpression,
        });
        return res.json(out);
      }

      const pubgName = String(b.pubgName || "").trim();
      if (!NAME_RE.test(pubgName)) {
        return res.status(400).json({
          error: "invalid_pubg_name",
          message: "인게임 닉네임은 영문·숫자·밑줄(_)·하이픈(-) 2~32자로 적어 줘.",
        });
      }

      stat.scansReal++;
      const real = await fetchRealScanData(shard, pubgName);
      const out = makeSession({
        demo: false,
        cached: real.cached,
        player: real.player,
        telemetryFeatures: real.telemetryFeatures,
        baseScores: real.baseScores,
        radarBase: real.radarBase,
      });
      return res.json(out);
    } catch (e) {
      if (e && e.status === 429) {
        const retryAfterSec = e.retryAfterSec || 15;
        res.setHeader("Retry-After", String(retryAfterSec));
        return res.status(429).json({
          error: "rate_limit_busy",
          retryAfterSec,
          message: `지금 스캔 요청이 몰려서 잠시 숨 고르는 중이야. ${retryAfterSec}초 뒤에 다시 누르거나 샘플 즉시 체험으로 먼저 둘러봐.`,
        });
      }
      if (e && e.status === 404) {
        return res.status(404).json({
          error: "player_not_found",
          message: "그 닉네임을 스팀·카카오 기록에서 못 찾았어. 대소문자랑 플랫폼을 한 번 확인해 줘.",
        });
      }
      if (e && e.status === 503) {
        return res.status(503).json({
          error: "pubg_unavailable",
          message: "지금은 PUBG 실전 조회 키가 꺼져 있어. 대신 샘플 즉시 체험(API 0콜)으로 바로 돌려 볼 수 있어.",
        });
      }
      console.error("[yubi/scan]", e && e.message);
      return res.status(502).json({
        error: "scan_failed",
        message: "전적 서버 응답이 잠깐 꼬였어. 잠시 뒤 다시 누르거나 샘플 즉시 체험을 써 봐.",
      });
    }
  });

  // ── 2) POST /api/yubi/turn ──────────────────────────────────────────────────
  app.post("/api/yubi/turn", turnLimiter, async (req, res) => {
    try {
      const b = req.body || {};
      const session = getSession(b.sessionId);
      if (!session) {
        return res.status(404).json({ error: "session_not_found", message: "진단 세션이 만료됐어. 스캔부터 다시 시작해 줘." });
      }

      const turnIndex = Number.isInteger(Number(b.turnIndex)) ? Number(b.turnIndex) : session.turnsDone.length;
      const card = session.candidateCards[turnIndex];
      if (!card) {
        return res.status(400).json({ error: "invalid_turn_index", message: "피드백 질문 단계가 이미 끝났어. 전술 퀴즈로 넘어가자." });
      }

      const rawChoiceKey = b.choiceKey ? String(b.choiceKey).trim().toUpperCase() : "";
      const cleanReply = sanitizePii(b.userReply, 200);
      const cleanFreeNote = sanitizePii(b.freeNote, 200);
      if (cleanFreeNote) session.freeNote = cleanFreeNote;

      // 선택지 매칭: choiceKey 우선 → userReply가 A/B/C 또는 라벨 일치 시 매칭
      let chosen = card.choices.find((c) => c.key === rawChoiceKey) || null;
      if (!chosen && cleanReply) {
        const up = cleanReply.toUpperCase();
        chosen = card.choices.find((c) => c.key === up || cleanReply.includes(c.label.slice(0, 12))) || null;
      }

      // 결정론적 점수 반영
      if (chosen && chosen.score_delta) {
        for (const [syn, delta] of Object.entries(chosen.score_delta)) {
          session.syndromeScores[syn] = clamp((session.syndromeScores[syn] || 30) + Number(delta), 5, 99);
        }
      } else if (cleanReply) {
        // 주관식 텍스트만 들어온 경우 가벼운 키워드 휴리스틱 보정
        if (/감도|에임|초탄|반동/.test(cleanReply)) session.syndromeScores["SYN-07"] = clamp((session.syndromeScores["SYN-07"] || 30) + 12, 5, 99);
        if (/자기장|원|파밍|블루존/.test(cleanReply)) session.syndromeScores["SYN-01"] = clamp((session.syndromeScores["SYN-01"] || 30) + 12, 5, 99);
        if (/기절|살리|연막|구출/.test(cleanReply)) session.syndromeScores["SYN-02"] = clamp((session.syndromeScores["SYN-02"] || 30) + 12, 5, 99);
        if (/오더|브리핑|콜|합/.test(cleanReply)) session.syndromeScores["SYN-04"] = clamp((session.syndromeScores["SYN-04"] || 30) + 10, 5, 99);
      }

      const nextTurnIndex = turnIndex + 1;
      const nextCard = session.candidateCards[nextTurnIndex] || null;

      // Gemini 2.5 Flash 우선 시도 → 미설정/오류 시 결정론적 피드백 트리 폴백
      let reaction = chosen ? chosen.reply : "오케이, 적어 뒀어. 네 기록이랑 같이 묶어서 진단 리포트에 넣어 줄게.";
      let expressionKey = chosen ? chosen.expressionKey : "sat/25_listen";
      let engine = "deterministic_fallback";

      const geminiKey = getGeminiKey();
      if (geminiKey && deps.disableGemini !== true) {
        const ai = await callGeminiTurn({
          apiKey: geminiKey,
          fetchImpl,
          session,
          currentCard: card,
          chosenOption: chosen,
          userReply: cleanReply || cleanFreeNote,
          nextCard,
          expressions: seeds.expressions,
        });
        if (ai) {
          reaction = ai.reaction;
          expressionKey = ai.expressionKey;
          engine = "gemini_2_5_flash";
          stat.turnsGemini++;
        } else {
          stat.turnsFallback++;
        }
      } else {
        stat.turnsFallback++;
      }

      session.turnsDone[turnIndex] = {
        turnIndex,
        card_code: card.card_code,
        choiceKey: chosen ? chosen.key : null,
        userReply: cleanReply,
        reaction,
        expressionKey,
      };

      const readyForQuiz = !nextCard;
      if (readyForQuiz) session.fsmState = "QUIZ";

      return res.json({
        ok: true,
        sessionId: session.sessionId,
        turnIndex,
        engine,
        reaction,
        expressionKey,
        syndromeScores: { ...session.syndromeScores },
        readyForQuiz,
        nextTurn: nextCard ? {
          turnIndex: nextTurnIndex,
          card_code: nextCard.card_code,
          syndrome_code: nextCard.syndrome_code,
          curriculum_axis: nextCard.curriculum_axis,
          title: nextCard.title,
          question: nextCard.question,
          context: nextCard.context,
          expressionKey: nextCard.expressionKey,
          showFreeNote: nextCard.showFreeNote,
          choices: nextCard.choices.map((ch) => ({ key: ch.key, label: ch.label })),
        } : null,
        quizzes: readyForQuiz ? seeds.tacticalQuizzes : undefined,
      });
    } catch (e) {
      console.error("[yubi/turn]", e && e.message);
      return res.status(500).json({ error: "turn_failed", message: "피드백 처리 중 잠깐 오류가 났어. 다시 한 번 눌러 줘." });
    }
  });

  // ── 3) POST /api/yubi/report ────────────────────────────────────────────────
  app.post("/api/yubi/report", turnLimiter, async (req, res) => {
    try {
      const b = req.body || {};
      const session = getSession(b.sessionId);
      if (!session) {
        return res.status(404).json({ error: "session_not_found", message: "진단 세션이 만료됐어. 스캔부터 다시 시작해 줘." });
      }
      if (b.freeNote) {
        const clean = sanitizePii(b.freeNote, 200);
        if (clean) session.freeNote = clean;
      }

      const report = buildFinalReport(seeds, session, b.quizAnswers || []);
      const diagToken = newId("YUBI_", 5);
      const applyMemoSummary = formatApplyMemo(diagToken, report);
      const record = {
        at: now(),
        createdAt: new Date(now()).toISOString(),
        diagToken,
        report,
        applyMemoSummary,
      };
      diagStore.set(diagToken, record);
      session.fsmState = "COMPLETED";
      session.diagToken = diagToken;
      stat.reportsIssued++;

      // 선택적 Supabase 저장 (yubi_diag_sessions 테이블이 있을 때만, 없으면 조용히 무시)
      if (deps.sbInsert && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        deps.sbInsert("yubi_diag_sessions", {
          diag_token: diagToken,
          platform: report.player.shard,
          pubg_nick_masked: report.player.pubgNameMasked,
          account_id_hash: session.player.accountIdHash || "anonymous",
          fsm_state: "COMPLETED",
          bpi_snapshot: {
            tier: report.player.tier,
            rp: report.player.rp,
            avgDmg: report.player.avgDmg,
            rounds: report.player.rounds,
            demo: report.player.demo,
          },
          telemetry_metrics: report.telemetryFeatures,
          quiz_answers: report.quizSummary.results,
          radar_scores: report.radar.values,
          top_syndromes: report.top3.map((t) => t.code),
          report_payload: report,
          completed_at: record.createdAt,
        }).catch(() => {});
      }

      return res.json({
        ok: true,
        diagToken,
        createdAt: record.createdAt,
        applyUrl: `apply.html?diag=${encodeURIComponent(diagToken)}`,
        applyMemoSummary,
        report,
      });
    } catch (e) {
      console.error("[yubi/report]", e && e.message);
      return res.status(500).json({ error: "report_failed", message: "진단 리포트를 만드는 중 오류가 났어. 잠시 뒤 다시 눌러 줘." });
    }
  });

  // ── 4) GET /api/yubi/diag/:token ────────────────────────────────────────────
  app.get("/api/yubi/diag/:token", async (req, res) => {
    try {
      const token = String(req.params.token || "").trim().toUpperCase();
      if (!DIAG_TOKEN_RE.test(token)) {
        return res.status(400).json({ error: "invalid_diag_token", message: "초진 차트 코드 형식이 올바르지 않아." });
      }

      const mem = getDiagFromMemory(token);
      if (mem) {
        return res.json({
          ok: true,
          diagToken: mem.diagToken,
          createdAt: mem.createdAt,
          applyMemoSummary: mem.applyMemoSummary,
          report: mem.report,
        });
      }

      // 선택적 Supabase 조회 폴백
      if (deps.sbSelect && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try {
          const rows = await deps.sbSelect("yubi_diag_sessions", `select=diag_token,created_at,report_payload&diag_token=eq.${encodeURIComponent(token)}&limit=1`);
          if (Array.isArray(rows) && rows[0] && rows[0].report_payload) {
            const report = rows[0].report_payload;
            return res.json({
              ok: true,
              diagToken: rows[0].diag_token,
              createdAt: rows[0].created_at,
              applyMemoSummary: formatApplyMemo(rows[0].diag_token, report),
              report,
            });
          }
        } catch (_) {
          // 테이블 미생성 시 404 처리
        }
      }

      return res.status(404).json({ error: "diag_not_found", message: "초진 차트를 찾지 못했거나 보관 기간이 지났어." });
    } catch (e) {
      console.error("[yubi/diag]", e && e.message);
      return res.status(500).json({ error: "diag_lookup_failed", message: "초진 차트 조회 중 오류가 났어." });
    }
  });

  return {
    stat,
    seeds,
    getDiagSummary(token) {
      const t = String(token || "").trim().toUpperCase();
      if (!DIAG_TOKEN_RE.test(t)) return null;
      const d = getDiagFromMemory(t);
      return d ? d.applyMemoSummary : null;
    },
  };
}

module.exports = mountYubiLevelTest;
Object.assign(module.exports, {
  mountYubiLevelTest,
  loadClinicalSeeds,
  sanitizePii,
  maskNickname,
  summarizeParsedTelemetry,
  deriveFeaturesAndScores,
  buildFinalReport,
  formatApplyMemo,
  DEFAULT_MAX_RPM,
  CALLS_PER_REAL_SCAN,
  DEFAULT_SCAN_CACHE_TTL_MS,
  RADAR_LABELS,
});
