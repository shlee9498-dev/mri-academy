"use strict";
// ═══════════════ GmI 킬내기 — 7단계 티어 사다리 & 승급 감지 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙). 저작권 클린 GmI 오리지널 7단계 티어(IRON ROOKIE ~ CHALLENGER:SURVIVOR)와
// 첫 4판 배치 완료 / 티어 상승 자동 감지 이벤트를 계산한다. 외부 의존성 0 · 순수 함수 중심.

const PLACEMENT_GAMES = 4;
const CHALLENGER_TOP_N = 3;
const CHALLENGER_MIN_GAMES = 10;
const CHALLENGER_MIN_AR = 1050;

// ═══════════════ 정본 1:9 (팀 점수 10% : 개인 점수 90%) 1~9T 상대평가 티어 엔진 (2026-12-12 개편) ═══════════════
// 공식(team1_personal9_v1):
//   · 개인점수(90%) = 판당 본인 인간 킬 + 판당 본인 인간 딜 / 100 (봇 킬 · 봇 딜 엄격 제외)
//   · 팀점수(10%)   = ((팀 판당 딜 / 팀원수) / 100) × 1.4 + 치킨율 × 2.5 + 연승 보너스/판 (개인점수와 1:1 스케일 보정)
//   · 킬내기 종합점수 = 0.90 × 개인점수 + 0.10 × 팀점수 (팀 지표 미전달 시 개인점수 100% 폴백)
//   · 첫 5판 이하(games <= 5): provisional: true ("잠정") 표기
//   · 10판 미만: 킬내기 종합점수(games/10) + 경쟁전 시즌 전적((10-games)/10) 가중 블렌딩
//   · 킬내기 · 경쟁전 모두 미보유: 첫참가(tier: null, tierLabel: "첫참가", isFirstParticipation: true)
//   · 한 번에 한 칸만 승급(oneTierStepLimit, 기본 ON): 승급(rawTier < prevTier)만 최대 1칸(prevTier - 1) 제한, 강등은 즉시 반영
//   · 상대평가 1~9T 컷라인(수능형): 상위 4 / 11 / 23 / 40 / 60 / 77 / 89 / 96 / 100%
const FORMULA_VERSION = "team1_personal9_v1";
const TEAM_SCORE_WEIGHT = 0.1;
const PERSONAL_SCORE_WEIGHT = 0.9;
const TEAM_DMG_SCALE_FACTOR = 1.4;
const TEAM_CHICKEN_SCALE_FACTOR = 2.5;
const DEFAULT_TEAM_SIZE = 4;
const PROVISIONAL_MAX_GAMES = 5;
const PROVISIONAL_LABEL = "잠정";
const PLACEMENT_PROVISIONAL_LABEL = "배치(잠정)";
const PLACEMENT_MIN_RANKED_GAMES = 20;
const PLACEMENT_ARCHIVE_MAX_WEIGHT = 0.7;
const PLACEMENT_TIER_ORDER = Object.freeze({
  survivor: 8,
  master: 7,
  diamond: 6,
  crystal: 5,
  platinum: 4,
  gold: 3,
  silver: 2,
  bronze: 1,
  unranked: 0,
});
const PLACEMENT_TIER_ADR_BONUS = Object.freeze({
  survivor: 45,
  master: 20,
  diamond: 10,
  crystal: 0,
  platinum: -10,
  gold: -20,
  silver: -30,
  bronze: -40,
  unranked: -50,
});
const PLACEMENT_ADR_BANDS = Object.freeze([
  Object.freeze([490, 1]),
  Object.freeze([395, 2]),
  Object.freeze([355, 3]),
  Object.freeze([305, 4]),
  Object.freeze([225, 5]),
  Object.freeze([180, 6]),
  Object.freeze([140, 7]),
  Object.freeze([100, 8]),
  Object.freeze([0, 9]),
]);
const STEP_LIMIT_POLICY = "promotion_only_max_1";
const VALID_TIER_TIME_CUT_MODES = Object.freeze(new Set(["karaoke", "hard_cut"]));
const DEFAULT_TIER_CONFIG = Object.freeze({
  oneTierStepLimit: true,
  timeCutMode: "karaoke",
});
const MIN_KILLRACE_GAMES_FULL = 10;
const FIRST_PARTICIPATION_LABEL = "첫참가";
const SUNEUNG_CUTOFFS = Object.freeze([0.04, 0.11, 0.23, 0.40, 0.60, 0.77, 0.89, 0.96, 1.0]);
const RELATIVE_TIER_LABELS = Object.freeze({
  1: "챌린저",
  2: "그랜드마스터",
  3: "마스터",
  4: "다이아",
  5: "에메랄드",
  6: "플래티넘",
  7: "골드",
  8: "실버",
  9: "브론즈",
});
const OFFICIAL_TIER_META = Object.freeze([
  Object.freeze({ tier: 1, label: "챌린저", short: "챌린저", band: "상위 4%", cutoff: 0.04 }),
  Object.freeze({ tier: 2, label: "그랜드마스터", short: "그마", band: "상위 11%", cutoff: 0.11 }),
  Object.freeze({ tier: 3, label: "마스터", short: "마스터", band: "상위 23%", cutoff: 0.23 }),
  Object.freeze({ tier: 4, label: "다이아", short: "다이아", band: "상위 40%", cutoff: 0.40 }),
  Object.freeze({ tier: 5, label: "에메랄드", short: "에메랄드", band: "상위 60%", cutoff: 0.60 }),
  Object.freeze({ tier: 6, label: "플래티넘", short: "플래티넘", band: "상위 77%", cutoff: 0.77 }),
  Object.freeze({ tier: 7, label: "골드", short: "골드", band: "상위 89%", cutoff: 0.89 }),
  Object.freeze({ tier: 8, label: "실버", short: "실버", band: "상위 96%", cutoff: 0.96 }),
  Object.freeze({ tier: 9, label: "브론즈", short: "브론즈", band: "하위 4%", cutoff: 1.0 }),
]);

// 경쟁전 로비 난이도 보정 (경쟁전 마스터 400딜 vs 일반전 킬내기 400딜 보정) 및 스탯 미제공 시 티어 폴백 점수
const RANKED_SURVIVOR_RP_CUT = 3700;
const RANKED_TIER_BONUS = Object.freeze({
  survivor: 1.2,
  master: 0.8,
  diamond: 0.5,
  crystal: 0.3,
  platinum: 0.15,
  gold: 0,
  silver: 0,
  bronze: 0,
});
const RANKED_TIER_FALLBACK_SCORE = Object.freeze({
  survivor: 8.0,
  master: 6.5,
  diamond: 5.2,
  crystal: 4.4,
  platinum: 3.6,
  gold: 2.8,
  silver: 2.1,
  bronze: 1.5,
});

// 1~9T (및 구 1.5 호환) → 밸런서 BPI/CPS 사전값 테이블
const TIER_TO_CPS_TABLE = Object.freeze([
  [1, 13.0],
  [1.5, 11.5],
  [2, 10.0],
  [3, 8.5],
  [4, 7.0],
  [5, 5.5],
  [6, 4.2],
  [7, 3.2],
  [8, 2.4],
  [9, 1.8],
]);

const UNRANKED_TIER = Object.freeze({
  level: 0,
  code: "UNRANKED",
  label: "미배치",
  minGames: 0,
  minAr: 0,
  maxAr: null,
  emblem: null,
  isPlacement: true,
});

const TIERS_7 = Object.freeze([
  Object.freeze({
    level: 1,
    code: "IRON ROOKIE",
    label: "아이언 루키 (배치중)",
    minGames: 1,
    maxGames: 3,
    minAr: 0,
    maxAr: null,
    emblem: "iron_rookie.png",
    isPlacement: true,
  }),
  Object.freeze({
    level: 2,
    code: "BRONZE/SILVER STRIKER",
    label: "브론즈/실버 스트라이커",
    minGames: 4,
    minAr: 0,
    maxAr: 319.99,
    emblem: "striker.png",
    isPlacement: false,
  }),
  Object.freeze({
    level: 3,
    code: "GOLD VANGUARD",
    label: "골드 뱅가드",
    minGames: 4,
    minAr: 320,
    maxAr: 449.99,
    emblem: "gold_vanguard.png",
    isPlacement: false,
  }),
  Object.freeze({
    level: 4,
    code: "PLATINUM GUARD",
    label: "플래티넘 가드",
    minGames: 6,
    minAr: 450,
    maxAr: 599.99,
    emblem: "platinum.png",
    isPlacement: false,
  }),
  Object.freeze({
    level: 5,
    code: "DIAMOND PHANTOM",
    label: "다이아몬드 팬텀",
    minGames: 10,
    minAr: 600,
    maxAr: 799.99,
    emblem: "diamond.png",
    isPlacement: false,
  }),
  Object.freeze({
    level: 6,
    code: "MASTER APEX",
    label: "마스터 에이펙스",
    minGames: 10,
    minAr: 800,
    maxAr: 1049.99,
    emblem: "master.png",
    isPlacement: false,
  }),
  Object.freeze({
    level: 7,
    code: "CHALLENGER:SURVIVOR",
    label: "챌린저:서바이버",
    minGames: 10,
    minAr: 1050,
    maxAr: null,
    topOnly: CHALLENGER_TOP_N,
    emblem: "survivor.png",
    isPlacement: false,
  }),
]);

const TIER_BY_CODE = Object.freeze(
  Object.fromEntries([UNRANKED_TIER, ...TIERS_7].map((t) => [t.code, t]))
);
const TIER_BY_LEVEL = Object.freeze(
  Object.fromEntries([UNRANKED_TIER, ...TIERS_7].map((t) => [t.level, t]))
);

const round2 = (n) => Math.round(n * 100) / 100;

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// 선수 스탯 → AR = (KPG × 140) + (DPG × 1.15) + (팀내킬1등률 × 120)
// killrace-career.cjs 출력({ games, kills, damage, killsPerGame, damagePerGame, teamTopKills })과
// 직접 스탯({ kpg, dpg, teamTopKillRate }) 및 사전 계산된 ar 값을 모두 수용한다.
function computeAR(player) {
  if (!player || typeof player !== "object") return 0;
  if (Number.isFinite(Number(player.ar)) && player.ar !== null && player.ar !== "") {
    return round2(Math.max(0, Number(player.ar)));
  }
  const games = Math.max(0, toNum(player.games, 0));
  const kpg = Number.isFinite(Number(player.killsPerGame))
    ? Number(player.killsPerGame)
    : Number.isFinite(Number(player.kpg))
      ? Number(player.kpg)
      : games > 0
        ? toNum(player.kills, 0) / games
        : 0;
  const dpg = Number.isFinite(Number(player.damagePerGame))
    ? Number(player.damagePerGame)
    : Number.isFinite(Number(player.dpg))
      ? Number(player.dpg)
      : games > 0
        ? toNum(player.damage, 0) / games
        : 0;
  let topRate = 0;
  if (Number.isFinite(Number(player.teamTopKillRate))) {
    topRate = Number(player.teamTopKillRate);
  } else if (games > 0 && Number.isFinite(Number(player.teamTopKills))) {
    topRate = Number(player.teamTopKills) / games;
  }
  topRate = Math.max(0, Math.min(1, topRate));
  const ar = Math.max(0, kpg) * 140 + Math.max(0, dpg) * 1.15 + topRate * 120;
  return round2(ar);
}

// 단일 선수 티어 판정 (isTop3Active = 현역 10판+ & AR>=1050 상위 3인 여부)
function classifyTier({ games = 0, ar = 0, isTop3Active = false } = {}) {
  const g = Math.max(0, Math.floor(toNum(games, 0)));
  const score = Math.max(0, toNum(ar, 0));

  let base;
  if (g < 1) {
    base = UNRANKED_TIER;
  } else if (g < PLACEMENT_GAMES) {
    base = TIER_BY_LEVEL[1]; // IRON ROOKIE (1~3판 배치중)
  } else if (g >= CHALLENGER_MIN_GAMES && score >= CHALLENGER_MIN_AR && isTop3Active) {
    base = TIER_BY_LEVEL[7]; // CHALLENGER:SURVIVOR (현역 TOP 3 한정)
  } else if (g >= 10 && score >= 800) {
    base = TIER_BY_LEVEL[6]; // MASTER APEX
  } else if (g >= 10 && score >= 600) {
    base = TIER_BY_LEVEL[5]; // DIAMOND PHANTOM
  } else if (g >= 6 && score >= 450) {
    base = TIER_BY_LEVEL[4]; // PLATINUM GUARD
  } else if (g >= 4 && score >= 320) {
    base = TIER_BY_LEVEL[3]; // GOLD VANGUARD
  } else {
    base = TIER_BY_LEVEL[2]; // BRONZE/SILVER STRIKER (4판+ & AR < 320)
  }

  const next = base.level < 7 ? TIER_BY_LEVEL[base.level + 1] : null;
  return {
    level: base.level,
    code: base.code,
    label: base.label,
    emblem: base.emblem,
    isPlacement: base.isPlacement,
    gamesToPlacement: Math.max(0, PLACEMENT_GAMES - g),
    nextTier: next ? { level: next.level, code: next.code, minGames: next.minGames, minAr: next.minAr } : null,
  };
}

function playerIdentity(p) {
  if (!p || typeof p !== "object") return null;
  if (p.key != null && String(p.key).trim()) return `key:${String(p.key).trim()}`;
  if (p.accountId != null && String(p.accountId).trim()) return `acc:${String(p.accountId).trim()}`;
  if (p.account_id != null && String(p.account_id).trim()) return `acc:${String(p.account_id).trim()}`;
  if (p.id != null && String(p.id).trim()) return `id:${String(p.id).trim()}`;
  if (p.ign != null && String(p.ign).trim()) return `ign:${String(p.ign).trim().toLowerCase()}`;
  return null;
}

// 선수 목록 전체에 AR + 7단계 티어 부여 (현역 TOP 3 CHALLENGER:SURVIVOR 자동 산정)
function assignTiers(players, { challengerSlots = CHALLENGER_TOP_N } = {}) {
  const list = Array.isArray(players) ? players : [];
  const computed = list.map((p, idx) => {
    const games = Math.max(0, Math.floor(toNum(p && p.games, 0)));
    const ar = computeAR(p);
    const active = !(p && (p.active === false || p.status === "inactive" || p.status === "retired"));
    const kpg = Number.isFinite(Number(p && p.killsPerGame))
      ? Number(p.killsPerGame)
      : games > 0
        ? toNum(p && p.kills, 0) / games
        : 0;
    return { p, idx, games, ar, active, kpg };
  });

  // CHALLENGER:SURVIVOR 자격자: 현역 + 10판+ + AR >= 1050 중 상위 challengerSlots(기본 3명)
  const cap = Math.max(0, Math.floor(toNum(challengerSlots, CHALLENGER_TOP_N)));
  const challengerCands = computed
    .filter((x) => x.active && x.games >= CHALLENGER_MIN_GAMES && x.ar >= CHALLENGER_MIN_AR)
    .sort(
      (a, b) =>
        b.ar - a.ar ||
        b.games - a.games ||
        b.kpg - a.kpg ||
        String((a.p && a.p.ign) || "").localeCompare(String((b.p && b.p.ign) || "")) ||
        a.idx - b.idx
    );
  const topSet = new Set(challengerCands.slice(0, cap).map((x) => x.idx));
  const challengerRankOf = new Map(challengerCands.slice(0, cap).map((x, i) => [x.idx, i + 1]));

  return computed.map((x) => {
    const isTop3Active = topSet.has(x.idx);
    const tier = classifyTier({ games: x.games, ar: x.ar, isTop3Active });
    if (isTop3Active) tier.challengerRank = challengerRankOf.get(x.idx);
    return {
      ...x.p,
      games: x.games,
      ar: x.ar,
      tier,
    };
  });
}

function resolveTierObj(entry) {
  if (!entry) return classifyTier({ games: 0, ar: 0 });
  if (entry.tier && typeof entry.tier === "object" && Number.isInteger(entry.tier.level)) {
    return entry.tier;
  }
  if (typeof entry.tier === "string" && TIER_BY_CODE[entry.tier]) {
    const t = TIER_BY_CODE[entry.tier];
    return {
      level: t.level,
      code: t.code,
      label: t.label,
      emblem: t.emblem,
      isPlacement: t.isPlacement,
      gamesToPlacement: Math.max(0, PLACEMENT_GAMES - Math.max(0, Math.floor(toNum(entry.games, 0)))),
      nextTier: t.level < 7 ? TIER_BY_LEVEL[t.level + 1] : null,
    };
  }
  return classifyTier({ games: entry.games, ar: computeAR(entry) });
}

// 회차 정산 전후 목록 비교 → 첫 4판 배치 완료 및 티어 상승 이벤트 자동 감지
function detectTierPromotions(prevList, nextList, opts = {}) {
  const hasPrecomputed = (arr) =>
    Array.isArray(arr) &&
    arr.length > 0 &&
    arr.every((x) => x && x.tier && typeof x.tier === "object" && Number.isInteger(x.tier.level));

  const prevAssigned = hasPrecomputed(prevList) ? prevList : assignTiers(prevList || [], opts);
  const nextAssigned = hasPrecomputed(nextList) ? nextList : assignTiers(nextList || [], opts);

  const prevMap = new Map();
  for (const p of prevAssigned) {
    const id = playerIdentity(p);
    if (id) prevMap.set(id, p);
  }

  const events = [];
  for (const cur of nextAssigned) {
    const id = playerIdentity(cur);
    if (!id) continue;
    const prev = prevMap.get(id) || null;
    const prevGames = prev ? Math.max(0, Math.floor(toNum(prev.games, 0))) : 0;
    const nextGames = Math.max(0, Math.floor(toNum(cur.games, 0)));
    const prevAr = prev ? computeAR(prev) : 0;
    const nextAr = computeAR(cur);
    const fromTier = prev ? resolveTierObj(prev) : classifyTier({ games: 0, ar: 0 });
    const toTier = resolveTierObj(cur);

    // 1) 첫 4판 배치 완료: 이전 4판 미만(미배치/IRON ROOKIE) → 현재 4판 이상(정식 티어 Level >= 2)
    const isPlacementComplete = prevGames < PLACEMENT_GAMES && nextGames >= PLACEMENT_GAMES && toTier.level >= 2;
    // 2) 정식 티어 상승: 기존 정식 티어(Level >= 2)에서 더 높은 티어로 상승
    const isTierUp = !isPlacementComplete && fromTier.level >= 2 && toTier.level > fromTier.level;

    if (!isPlacementComplete && !isTierUp) continue;

    events.push({
      id,
      key: cur.key || null,
      accountId: cur.accountId || cur.account_id || null,
      ign: cur.ign || "",
      fromTier: { level: fromTier.level, code: fromTier.code, label: fromTier.label, emblem: fromTier.emblem || null },
      toTier: {
        level: toTier.level,
        code: toTier.code,
        label: toTier.label,
        emblem: toTier.emblem || null,
        ...(toTier.challengerRank ? { challengerRank: toTier.challengerRank } : {}),
      },
      isPlacementComplete,
      isTierUp,
      levelsGained: Math.max(1, toTier.level - fromTier.level),
      prevGames,
      nextGames,
      prevAr,
      nextAr,
      motionCue: {
        durationSec: 4.5,
        template: "promotion-overlay",
        emblem: toTier.emblem || null,
        headline: isPlacementComplete ? `PLACEMENT COMPLETE · ${toTier.code}` : `PROMOTED TO ${toTier.code}`,
      },
    });
  }

  // 높은 티어 승급 먼저 → 배치 완료 순 → AR 내림차순
  events.sort(
    (a, b) =>
      b.toTier.level - a.toTier.level ||
      (a.isPlacementComplete === b.isPlacementComplete ? 0 : a.isPlacementComplete ? 1 : -1) ||
      b.nextAr - a.nextAr ||
      String(a.ign).localeCompare(String(b.ign))
  );
  return events;
}

// ═══════════════ 정본 개인점수 1~9T 상대평가 티어 계산 함수 ═══════════════

function toFiniteNum(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 1~9T (및 구 1.5 호환) → 밸런서 CPS/BPI 사전값 선형 보간
function tierToCpsPrior(tier) {
  const t = toFiniteNum(tier);
  if (t == null || t <= 0) return null;
  if (t <= TIER_TO_CPS_TABLE[0][0]) return TIER_TO_CPS_TABLE[0][1];
  const last = TIER_TO_CPS_TABLE[TIER_TO_CPS_TABLE.length - 1];
  if (t >= last[0]) return last[1];
  for (let i = 0; i < TIER_TO_CPS_TABLE.length - 1; i++) {
    const [t0, c0] = TIER_TO_CPS_TABLE[i];
    const [t1, c1] = TIER_TO_CPS_TABLE[i + 1];
    if (t >= t0 && t <= t1) {
      const ratio = (t - t0) / (t1 - t0);
      return round2(c0 + (c1 - c0) * ratio);
    }
  }
  return 4.0;
}

function parseRankedTierKey(rawTier, bestRp = null) {
  const rp = toFiniteNum(bestRp);
  if (rp != null && rp >= RANKED_SURVIVOR_RP_CUT) return "survivor";
  const s = String(rawTier || "").trim().toLowerCase();
  if (!s || s === "unranked" || s === "none") return null;
  if (s.includes("survivor") || s.includes("서바이버")) return "survivor";
  if (s.includes("master") || s.includes("마스터")) return "master";
  if (s.includes("diamond") || s.includes("다이아")) return "diamond";
  if (s.includes("crystal") || s.includes("크리스탈")) return "crystal";
  if (s.includes("platinum") || s.includes("플래티넘")) return "platinum";
  if (s.includes("gold") || s.includes("골드")) return "gold";
  if (s.includes("silver") || s.includes("실버")) return "silver";
  if (s.includes("bronze") || s.includes("브론즈")) return "bronze";
  return null;
}

function formatRankedTierLabel(tierRaw, subTier, tierKey) {
  if (tierKey === "survivor") return "서바이버";
  const base = String(tierRaw || "").trim();
  if (!base || base.toLowerCase() === "unranked") return null;
  const sub = String(subTier || "").trim();
  if (sub && !base.toLowerCase().includes(sub.toLowerCase())) return `${base} ${sub}`;
  return base;
}

// 경쟁전 시즌 전적 정규화 — pubgRankedByAccount / student_snapshots / PUBG API rankedGameModeStats / flat 필드 모두 수용
function normalizeRankedStats(input) {
  if (!input || typeof input !== "object") return null;
  const src = (input.rankedStats && typeof input.rankedStats === "object")
    ? input.rankedStats
    : (input.ranked && typeof input.ranked === "object")
      ? input.ranked
      : input;

  // flat player 객체가 직접 들어온 경우 경쟁전 관련 키가 하나라도 있는지 확인
  const isRootPlayer = src === input && (
    "ign" in input || "pubgName" in input || "games" in input || "kills" in input || "damage" in input
  );
  if (isRootPlayer) {
    const hasAnyRankedKey = (
      input.rankedTier != null ||
      input.rankedAvgDamage != null ||
      input.rankedAvgDmg != null ||
      input.rankedAvgKills != null ||
      input.rankedRounds != null ||
      input.rankedRp != null ||
      input.rankedBestRp != null
    );
    if (!hasAnyRankedKey) return null;
  }

  const roundsRaw = isRootPlayer
    ? toFiniteNum(input.rankedRounds)
    : (toFiniteNum(src.roundsPlayed) ?? toFiniteNum(src.rounds) ?? toFiniteNum(src.rounds_played));
  const roundsPlayed = roundsRaw != null ? Math.max(0, Math.floor(roundsRaw)) : 0;

  const dmgTotal = isRootPlayer ? null : toFiniteNum(src.damageDealt ?? src.damage_dealt);
  const killsTotal = isRootPlayer ? null : toFiniteNum(src.kills);

  const avgDamageRaw = isRootPlayer
    ? (toFiniteNum(input.rankedAvgDamage) ?? toFiniteNum(input.rankedAvgDmg))
    : (toFiniteNum(src.avgDamage) ?? toFiniteNum(src.avgDmg) ?? toFiniteNum(src.avg_damage) ??
      (roundsPlayed > 0 && dmgTotal != null ? dmgTotal / roundsPlayed : null));
  const avgKillsRaw = isRootPlayer
    ? toFiniteNum(input.rankedAvgKills)
    : (toFiniteNum(src.avgKills) ?? toFiniteNum(src.killsPerGame) ?? toFiniteNum(src.avg_kills) ??
      (roundsPlayed > 0 && killsTotal != null ? killsTotal / roundsPlayed : null));

  const rp = isRootPlayer
    ? toFiniteNum(input.rankedRp)
    : (toFiniteNum(src.currentRankPoint) ?? toFiniteNum(src.rankPoint) ?? toFiniteNum(src.rank_point) ?? toFiniteNum(src.rp));
  const bestRp = isRootPlayer
    ? (toFiniteNum(input.rankedBestRp) ?? rp)
    : (toFiniteNum(src.bestRankPoint) ?? toFiniteNum(src.bestRP) ?? toFiniteNum(src.best_rank_point) ?? toFiniteNum(src.bestRp) ?? rp);

  const curTierObj = !isRootPlayer && src.currentTier && typeof src.currentTier === "object" ? src.currentTier : null;
  const tierRaw = isRootPlayer
    ? (input.rankedTier || null)
    : ((curTierObj && curTierObj.tier) || src.tier || src.tierLabel || src.rankedTier || null);
  const subTier = isRootPlayer
    ? null
    : ((curTierObj && curTierObj.subTier) || src.subTier || src.sub_tier || null);

  const tierKey = parseRankedTierKey(tierRaw, bestRp);
  const avgDamage = avgDamageRaw != null ? Math.round(Math.max(0, avgDamageRaw)) : null;
  const avgKills = avgKillsRaw != null ? round2(Math.max(0, avgKillsRaw)) : null;

  const hasCombat = (avgDamage != null && (roundsPlayed > 0 || avgDamage > 0)) ||
    (avgKills != null && (roundsPlayed > 0 || avgKills > 0));
  const hasTier = tierKey != null;
  if (!hasCombat && !hasTier) return null;

  const tierBonus = tierKey && Object.prototype.hasOwnProperty.call(RANKED_TIER_BONUS, tierKey)
    ? RANKED_TIER_BONUS[tierKey]
    : 0;

  let rankedScore;
  if (hasCombat) {
    const d = avgDamage != null ? avgDamage : avgKills * 150;
    const k = avgKills != null ? avgKills : avgDamage / 160;
    rankedScore = round2(k + d / 100 + tierBonus);
  } else {
    rankedScore = round2(RANKED_TIER_FALLBACK_SCORE[tierKey] ?? 2.0);
  }

  return {
    tier: tierRaw ? String(tierRaw).trim() : (tierKey === "survivor" ? "Survivor" : null),
    subTier: subTier ? String(subTier).trim() : null,
    tierKey,
    tierLabel: formatRankedTierLabel(tierRaw, subTier, tierKey),
    roundsPlayed,
    avgDamage,
    avgKills,
    rp: rp != null ? Math.round(rp) : null,
    bestRp: bestRp != null ? Math.round(bestRp) : null,
    seasonId: !isRootPlayer && (src.seasonId || src.season_id) ? String(src.seasonId || src.season_id) : null,
    rankedScore,
  };
}

function computeRankedScore(input) {
  const rk = normalizeRankedStats(input);
  return rk ? rk.rankedScore : null;
}

// 킬내기 본인 개인점수 (판당 본인 인간 킬 + 판당 본인 인간 딜 / 100)
// ⚠️ 봇 킬(botKills/bot_kills) · 봇 딜(botDmg/bot_dmg)은 엄격 제외한다.
function computePersonalScore(player) {
  if (!player || typeof player !== "object") {
    return { games: 0, kills: 0, damage: 0, killsPerGame: 0, avgDmg: 0, personalScore: null };
  }
  const games = Math.max(0, Math.floor(toNum(player.games, 0)));
  if (games <= 0) {
    return { games: 0, kills: 0, damage: 0, killsPerGame: 0, avgDmg: 0, personalScore: null };
  }
  const botKillsTotal = Math.max(0, toFiniteNum(player.botKills) ?? toFiniteNum(player.bot_kills) ?? 0);
  const botDmgTotal = Math.max(0, toFiniteNum(player.botDmg) ?? toFiniteNum(player.bot_dmg) ?? 0);
  const killsTotalRaw = toFiniteNum(player.kills);
  const dmgTotalRaw = toFiniteNum(player.damage);
  const killsTotal = killsTotalRaw != null ? Math.max(0, killsTotalRaw - botKillsTotal) : null;
  const dmgTotal = dmgTotalRaw != null ? Math.max(0, dmgTotalRaw - botDmgTotal) : null;
  const explicitKpg = toFiniteNum(player.killsPerGame) ?? toFiniteNum(player.kpg);
  const explicitDpg = toFiniteNum(player.avgDmg) ?? toFiniteNum(player.damagePerGame) ?? toFiniteNum(player.dpg);

  const kpgRaw = killsTotal != null ? killsTotal / games : Math.max(0, explicitKpg ?? 0);
  const dpgRaw = dmgTotal != null ? dmgTotal / games : Math.max(0, explicitDpg ?? 0);
  const personalScore = round2(kpgRaw + dpgRaw / 100);

  return {
    games,
    kills: killsTotal != null ? round2(killsTotal) : round2(kpgRaw * games),
    damage: dmgTotal != null ? Math.floor(dmgTotal) : Math.round(dpgRaw * games),
    killsPerGame: round2(kpgRaw),
    avgDmg: Math.round(dpgRaw),
    personalScore,
  };
}

// 킬내기 팀 점수 (1:9 산정식의 팀 10% 축) — 정규화 팀 딜 + 치킨 보너스 + 연승 보너스/판
// 개인점수(킬 + 딜/100, 평균 ~4.0)와 1:1 스케일이 맞도록 ((팀딜/팀원수)/100)*1.4 + 치킨율*2.5 + 연승보너스/판 으로 정규화.
function computeTeamScore(player) {
  if (!player || typeof player !== "object") {
    return { hasTeamData: false, teamScore: null, teamDamagePerGame: null, teamChickenRate: 0, teamWinStreakPerGame: 0 };
  }
  const games = Math.max(0, Math.floor(toNum(player.games, 0)));
  if (games <= 0) {
    return { hasTeamData: false, teamScore: null, teamDamagePerGame: null, teamChickenRate: 0, teamWinStreakPerGame: 0 };
  }
  const rawTeamDmgTotal = toFiniteNum(player.teamDamage);
  const rawTeamBotDmg = Math.max(0, toFiniteNum(player.teamBotDmg) ?? toFiniteNum(player.team_bot_dmg) ?? 0);
  const explicitTeamDpg = toFiniteNum(player.teamDamagePerGame);
  const rawChickens = toFiniteNum(player.teamChickens) ?? toFiniteNum(player.chickens);
  const explicitChickenRate = toFiniteNum(player.teamChickenRate);
  const rawStreakTotal = toFiniteNum(player.teamWinStreakBonus) ?? toFiniteNum(player.winStreakBonus);
  const explicitStreakPg = toFiniteNum(player.teamWinStreakPerGame);

  const hasTeamData = (
    rawTeamDmgTotal != null ||
    explicitTeamDpg != null ||
    rawChickens != null ||
    explicitChickenRate != null ||
    rawStreakTotal != null ||
    explicitStreakPg != null
  );
  if (!hasTeamData) {
    return { hasTeamData: false, teamScore: null, teamDamagePerGame: null, teamChickenRate: 0, teamWinStreakPerGame: 0 };
  }

  const teamSizeRaw = toFiniteNum(player.teamSizeAvg) ?? toFiniteNum(player.teamSize) ?? DEFAULT_TEAM_SIZE;
  const teamSize = Math.max(1, Math.min(4, teamSizeRaw));
  const teamDpg = explicitTeamDpg != null
    ? Math.max(0, explicitTeamDpg)
    : (rawTeamDmgTotal != null ? Math.max(0, rawTeamDmgTotal - rawTeamBotDmg) / games : 0);
  const chickenRate = explicitChickenRate != null
    ? Math.max(0, Math.min(1, explicitChickenRate))
    : (rawChickens != null ? Math.max(0, Math.min(1, rawChickens / games)) : 0);
  const streakPerGame = explicitStreakPg != null
    ? Math.max(0, explicitStreakPg)
    : (rawStreakTotal != null ? Math.max(0, rawStreakTotal) / games : 0);

  const teamScore = round2(
    ((teamDpg / teamSize) / 100) * TEAM_DMG_SCALE_FACTOR +
    chickenRate * TEAM_CHICKEN_SCALE_FACTOR +
    streakPerGame
  );
  return {
    hasTeamData: true,
    teamScore,
    teamDamagePerGame: Math.round(teamDpg),
    teamChickenRate: round2(chickenRate * 100) / 100,
    teamWinStreakPerGame: round2(streakPerGame),
  };
}

// 1:9 (팀 10% : 개인 90%) 킬내기 종합 점수 계산
function computeCombinedKillraceScore(player) {
  const personal = computePersonalScore(player);
  const team = computeTeamScore(player);
  if (personal.personalScore == null) {
    return {
      ...personal,
      teamScore: null,
      teamDamagePerGame: null,
      teamChickenRate: 0,
      teamWinStreakPerGame: 0,
      combinedScore: null,
      personalWeight: 0,
      teamWeight: 0,
    };
  }
  if (team.hasTeamData && team.teamScore != null) {
    const combinedScore = round2(
      PERSONAL_SCORE_WEIGHT * personal.personalScore + TEAM_SCORE_WEIGHT * team.teamScore
    );
    return {
      ...personal,
      teamScore: team.teamScore,
      teamDamagePerGame: team.teamDamagePerGame,
      teamChickenRate: team.teamChickenRate,
      teamWinStreakPerGame: team.teamWinStreakPerGame,
      combinedScore,
      personalWeight: PERSONAL_SCORE_WEIGHT,
      teamWeight: TEAM_SCORE_WEIGHT,
    };
  }
  return {
    ...personal,
    teamScore: null,
    teamDamagePerGame: null,
    teamChickenRate: 0,
    teamWinStreakPerGame: 0,
    combinedScore: personal.personalScore,
    personalWeight: 1,
    teamWeight: 0,
  };
}

// 티어 설정 스위치 정규화 (ops_state 'killrace:tier_config')
function normalizeTierConfig(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const oneTierStepLimit = typeof v.oneTierStepLimit === "boolean"
    ? v.oneTierStepLimit
    : (typeof v.one_tier_step_limit === "boolean" ? v.one_tier_step_limit : DEFAULT_TIER_CONFIG.oneTierStepLimit);
  const rawMode = v.timeCutMode !== undefined ? v.timeCutMode : v.time_cut_mode;
  let timeCutMode = DEFAULT_TIER_CONFIG.timeCutMode;
  if (rawMode === "karaoke" || rawMode === "start_only") timeCutMode = "karaoke";
  else if (rawMode === "hard_cut" || rawMode === "hard") timeCutMode = "hard_cut";
  return { oneTierStepLimit, timeCutMode };
}

// 한 번에 한 칸만 승급(oneTierStepLimit) 적용
// - 승급(rawTier < prevTier): oneTierStepLimit ON 이면 최대 1칸(prevTier - 1)까지만 승급 (stepCapped: true)
// - 강등(rawTier > prevTier): 거품 티어 즉시 보정 원칙 — 제한 없이 rawTier 바로 적용 (stepCapped: false)
function applyOneTierStepLimit({ rawTier, prevTier = null, oneTierStepLimit = true } = {}) {
  const ptRaw = toFiniteNum(prevTier);
  const cleanPrev = ptRaw != null && ptRaw >= 1 && ptRaw <= 9 ? Math.round(ptRaw) : null;
  const rt = toFiniteNum(rawTier);
  if (rt == null || rt < 1 || rt > 9) {
    return { tier: null, rawTier: null, prevTier: cleanPrev, stepCapped: false, stepDelta: 0 };
  }
  const cleanRaw = Math.max(1, Math.min(9, Math.round(rt)));
  if (oneTierStepLimit === true && cleanPrev != null && cleanRaw < cleanPrev - 1) {
    const capped = cleanPrev - 1;
    return {
      tier: capped,
      rawTier: cleanRaw,
      prevTier: cleanPrev,
      stepCapped: true,
      stepDelta: cleanPrev - capped,
    };
  }
  return {
    tier: cleanRaw,
    rawTier: cleanRaw,
    prevTier: cleanPrev,
    stepCapped: false,
    stepDelta: cleanPrev != null ? cleanPrev - cleanRaw : 0,
  };
}

function tierMetaByNumber(tierNum) {
  const t = Math.max(1, Math.min(9, Math.round(toNum(tierNum, 9))));
  return OFFICIAL_TIER_META[t - 1] || OFFICIAL_TIER_META[OFFICIAL_TIER_META.length - 1];
}

function tierSourceForBlendMode(blendMode) {
  if (blendMode === "blended") return "blended";
  if (blendMode === "ranked_only") return "ranked_only";
  if (blendMode === "placement_provisional") return "placement_provisional";
  if (blendMode === "first_participation") return "first_participation";
  return "killrace";
}

function mapEffectiveAdrToTier1to9(effectiveAdr) {
  const val = Number(effectiveAdr);
  if (!Number.isFinite(val)) return 9;
  for (const [minAdr, tier] of PLACEMENT_ADR_BANDS) {
    if (val >= minAdr) return tier;
  }
  return 9;
}

// 이번 주(이번 시즌) 0판 대상자 배치(잠정) 산정 (q_1797158 · Part B 정본)
// 우선순위:
//   1) 예전 킬내기(1~8회) 기록 + 최고 시즌 20판+ 경쟁전 평딜 → 둘 다 있으면 판수 가중(최대 7:3), 한쪽만 있으면 보유 데이터로 1~9T 산출
//   2) 둘 다 조회 불가한 기존 클랜원만 동주 기준선(baselineTier) 최후 폴백으로 1~9T 배치(잠정)
//   3) 모두 없는 완전 신규는 null 반환 → 호출부에서 '첫참가' (임시 7T 기준 사망 -2 / 할당 17 / 목표 14) 유지
function computePlacementProvisional({
  archiveRef = null,
  rankedStats = null,
  seasonHistory = null,
  baselineTier = null,
  minRankedGames = PLACEMENT_MIN_RANKED_GAMES,
} = {}) {
  const arcTierRaw = archiveRef && typeof archiveRef === "object" ? toFiniteNum(archiveRef.tier) : null;
  const arcGamesRaw = archiveRef && typeof archiveRef === "object" ? Math.max(0, Math.floor(toNum(archiveRef.games, 0))) : 0;
  const hasArchive = arcTierRaw != null && arcTierRaw >= 1 && arcTierRaw <= 9 && arcGamesRaw > 0;
  const archiveTier = hasArchive ? Math.max(1, Math.min(9, Math.round(arcTierRaw))) : null;
  const archiveScore = archiveRef && typeof archiveRef === "object"
    ? (toFiniteNum(archiveRef.finalScore) ?? toFiniteNum(archiveRef.combinedScore) ?? toFiniteNum(archiveRef.personalScore))
    : null;

  // 경쟁전 20판+ 최고 티어 시즌 선택 (seasonHistory 우선, 없으면 단건 rankedStats)
  const normSingleRk = normalizeRankedStats(rankedStats);
  const rawSeasons = Array.isArray(seasonHistory) && seasonHistory.length
    ? seasonHistory
    : (normSingleRk ? [normSingleRk] : []);
  const qualifiedSeasons = [];
  for (const s of rawSeasons) {
    if (!s || typeof s !== "object") continue;
    const rounds = Math.max(0, Math.floor(toNum(s.roundsPlayed ?? s.rounds ?? s.rounds_played ?? s.games, 0)));
    const avgDmg = toFiniteNum(s.avgDamage ?? s.avgDmg ?? s.avg_damage ?? s.adr);
    if (rounds < minRankedGames || avgDmg == null) continue;
    const rp = toFiniteNum(s.bestRp ?? s.bestRankPoint ?? s.best_rank_point ?? s.rp ?? s.rankPoint ?? s.rank_point);
    const tierRaw = s.tier ?? s.peakTier ?? s.tierLabel ?? null;
    const tierKey = s.tierKey || parseRankedTierKey(tierRaw, rp) || "unranked";
    qualifiedSeasons.push({
      seasonId: s.seasonId || s.season_id || null,
      tier: tierRaw ? String(tierRaw).trim() : null,
      tierKey,
      tierRank: PLACEMENT_TIER_ORDER[tierKey] ?? 0,
      tierLabel: s.tierLabel || formatRankedTierLabel(tierRaw, s.subTier || s.sub_tier, tierKey),
      bestRp: rp != null ? Math.round(rp) : null,
      roundsPlayed: rounds,
      avgDamage: Math.round(Math.max(0, avgDmg)),
      avgKills: toFiniteNum(s.avgKills ?? s.avg_kills ?? s.killsPerGame),
      rankedScore: toFiniteNum(s.rankedScore) ?? computeRankedScore(s),
    });
  }
  qualifiedSeasons.sort(
    (a, b) =>
      b.tierRank - a.tierRank ||
      (b.bestRp ?? -1) - (a.bestRp ?? -1) ||
      (b.avgDamage ?? -1) - (a.avgDamage ?? -1) ||
      b.roundsPlayed - a.roundsPlayed
  );

  const selectedSeason = qualifiedSeasons.length ? qualifiedSeasons[0] : null;
  const hasRanked = !!selectedSeason;
  let rankedPlacementTier = null;
  let effectiveAdr = null;
  let effectiveRankedStats = normSingleRk;
  if (hasRanked) {
    const bonus = PLACEMENT_TIER_ADR_BONUS[selectedSeason.tierKey] ?? 0;
    effectiveAdr = Math.round((selectedSeason.avgDamage + bonus) * 10) / 10;
    rankedPlacementTier = mapEffectiveAdrToTier1to9(effectiveAdr);
    effectiveRankedStats = normalizeRankedStats(selectedSeason) || normSingleRk;
  }

  let tier = null;
  let placementBasis = null;
  let archiveWeight = 0;
  let rankedWeight = 0;
  let finalScore = null;

  if (hasArchive && hasRanked) {
    archiveWeight = round2((Math.min(arcGamesRaw, MIN_KILLRACE_GAMES_FULL) / MIN_KILLRACE_GAMES_FULL) * PLACEMENT_ARCHIVE_MAX_WEIGHT);
    rankedWeight = round2(1 - archiveWeight);
    tier = Math.max(1, Math.min(9, Math.round(archiveWeight * archiveTier + rankedWeight * rankedPlacementTier)));
    placementBasis = "archive_and_ranked";
    const rkSc = selectedSeason.rankedScore;
    if (archiveScore != null && rkSc != null) finalScore = round2(archiveWeight * archiveScore + rankedWeight * rkSc);
    else finalScore = archiveScore ?? rkSc ?? null;
  } else if (hasArchive) {
    archiveWeight = 1;
    rankedWeight = 0;
    tier = archiveTier;
    placementBasis = "archive_only";
    finalScore = archiveScore;
  } else if (hasRanked) {
    archiveWeight = 0;
    rankedWeight = 1;
    tier = rankedPlacementTier;
    placementBasis = "ranked_only";
    finalScore = selectedSeason.rankedScore;
  } else {
    const baseNum = toFiniteNum(baselineTier);
    if (baseNum != null && baseNum >= 1 && baseNum <= 9) {
      tier = Math.max(1, Math.min(9, Math.round(baseNum)));
      placementBasis = "dongju_baseline";
      finalScore = null;
    } else {
      return null;
    }
  }

  return {
    tier,
    placementBasis,
    archiveTier,
    archiveGames: hasArchive ? arcGamesRaw : 0,
    rankedPlacementTier,
    effectiveAdr,
    selectedSeason,
    rankedStats: effectiveRankedStats,
    rankedScore: effectiveRankedStats ? effectiveRankedStats.rankedScore : null,
    archiveWeight,
    rankedWeight,
    finalScore,
  };
}

// 10판 미만 경쟁전 시즌 전적 가중 블렌딩 + 기록 전무 시 첫참가 판정
function computeBlendedScore({ games = 0, personalScore = null, rankedStats = null, minGames = MIN_KILLRACE_GAMES_FULL } = {}) {
  const g = Math.max(0, Math.floor(toNum(games, 0)));
  const full = Math.max(1, Math.floor(toNum(minGames, MIN_KILLRACE_GAMES_FULL)));
  const ps = toFiniteNum(personalScore);
  const hasKr = g > 0 && ps != null;
  const krScore = hasKr ? Math.max(0, ps) : null;
  const rk = normalizeRankedStats(rankedStats);
  const hasRk = !!(rk && Number.isFinite(rk.rankedScore));

  if (!hasKr && !hasRk) {
    return {
      finalScore: null,
      killraceWeight: 0,
      rankedWeight: 0,
      blendMode: "first_participation",
      tierSource: "first_participation",
      rankedBlended: false,
      isFirstParticipation: true,
      rankedStats: null,
      rankedScore: null,
    };
  }
  if (hasKr && g >= full) {
    return {
      finalScore: round2(krScore),
      killraceWeight: 1,
      rankedWeight: 0,
      blendMode: "killrace_only",
      tierSource: "killrace",
      rankedBlended: false,
      isFirstParticipation: false,
      rankedStats: rk,
      rankedScore: hasRk ? rk.rankedScore : null,
    };
  }
  if (hasKr && hasRk) {
    const krWeight = round2(g / full);
    const rkWeight = round2((full - g) / full);
    const finalScore = round2(krScore * krWeight + rk.rankedScore * rkWeight);
    return {
      finalScore,
      killraceWeight: krWeight,
      rankedWeight: rkWeight,
      blendMode: "blended",
      tierSource: "blended",
      rankedBlended: true,
      isFirstParticipation: false,
      rankedStats: rk,
      rankedScore: rk.rankedScore,
    };
  }
  if (hasKr) {
    return {
      finalScore: round2(krScore),
      killraceWeight: 1,
      rankedWeight: 0,
      blendMode: "killrace_low_sample",
      tierSource: "killrace",
      rankedBlended: false,
      isFirstParticipation: false,
      rankedStats: null,
      rankedScore: null,
    };
  }
  return {
    finalScore: round2(rk.rankedScore),
    killraceWeight: 0,
    rankedWeight: 1,
    blendMode: "ranked_only",
    tierSource: "ranked_only",
    rankedBlended: true,
    isFirstParticipation: false,
    rankedStats: rk,
    rankedScore: rk.rankedScore,
  };
}

// 백분위(0~1) → 1~9T 메타
function tierMetaForPercentile(pct) {
  for (let t = 0; t < OFFICIAL_TIER_META.length; t++) {
    if (pct <= OFFICIAL_TIER_META[t].cutoff + 1e-9) return OFFICIAL_TIER_META[t];
  }
  return OFFICIAL_TIER_META[OFFICIAL_TIER_META.length - 1];
}

// 정본 1:9 (팀 10% : 개인 90%) 1~9T 상대평가 티어표 산출 (단일 소스 · 모든 소비처 공용)
// - 킬내기 종합점수 = 0.90 × 개인점수 + 0.10 × 팀점수 (봇 킬 · 봇 딜 엄격 제외)
// - 10판 미만: 킬내기 종합점수(games/10) + 경쟁전((10-games)/10) 블렌딩
// - 첫 5판 이하(games <= 5): provisional: true ("잠정")
// - 한 번에 한 칸만 승급(oneTierStepLimit, 기본 ON): prevTier 존재 시 승급 최대 1칸 제한, 강등은 즉시 반영
// - 킬내기·경쟁전 둘 다 없음: 첫참가(tier: null, tierLabel: "첫참가", isFirstParticipation: true) · 상대평가 모수 N에서 제외
function computeOfficialTierTable(players, opts = {}) {
  const list = Array.isArray(players) ? players : [];
  if (!list.length) return [];
  const minGames = Math.max(1, Math.floor(toNum(opts.minGames, MIN_KILLRACE_GAMES_FULL)));
  const provisionalMaxGames = Math.max(0, Math.floor(toNum(opts.provisionalMaxGames, PROVISIONAL_MAX_GAMES)));
  const oneTierStepLimit = typeof opts.oneTierStepLimit === "boolean" ? opts.oneTierStepLimit : DEFAULT_TIER_CONFIG.oneTierStepLimit;
  const prevTierMap = opts.prevTierMap && typeof opts.prevTierMap === "object" ? opts.prevTierMap : null;
  const enablePlacementFallback = opts.enablePlacementFallback === true;
  const baselineTierMap = opts.baselineTierMap && typeof opts.baselineTierMap === "object" ? opts.baselineTierMap : null;
  const minRankedGames = Math.max(1, Math.floor(toNum(opts.minRankedGames, PLACEMENT_MIN_RANKED_GAMES)));

  const lookupTierMap = (map, p, ign) => {
    if (!map) return null;
    const baseKeys = [ign, p && p.discordName, p && p.nick, ...(Array.isArray(p && p.aka) ? p.aka : [])]
      .map((k) => String(k || "").trim().toLowerCase())
      .filter(Boolean);
    const expanded = [...baseKeys];
    for (const k of baseKeys) {
      if (k.startsWith("gmi_")) expanded.push(k.slice(4));
      else expanded.push(`gmi_${k}`);
    }
    for (const k of expanded) {
      const hit = map instanceof Map ? map.get(k) : map[k];
      const n = toFiniteNum(hit && typeof hit === "object" ? hit.tier : hit);
      if (n != null && n >= 1 && n <= 9) return Math.round(n);
    }
    return null;
  };

  const resolvePrevTier = (p, ign) => {
    const direct = toFiniteNum(p && p.prevTier);
    if (direct != null && direct >= 1 && direct <= 9) return Math.round(direct);
    return lookupTierMap(prevTierMap, p, ign);
  };

  const resolveBaselineTier = (p, ign) => {
    const direct = toFiniteNum(p && p.baselineTier);
    if (direct != null && direct >= 1 && direct <= 9) return Math.round(direct);
    return lookupTierMap(baselineTierMap, p, ign);
  };

  const rankedPool = [];
  const placementPool = [];
  const firstPool = [];

  for (let idx = 0; idx < list.length; idx++) {
    const p = list[idx];
    if (!p || typeof p !== "object") continue;
    const ign = String(p.ign || p.pubgName || p.name || "").trim();
    const discordNameRaw = p.discordName ?? p.nick ?? p.displayName ?? null;
    const discordName = discordNameRaw != null && String(discordNameRaw).trim()
      ? String(discordNameRaw).trim()
      : null;

    const combined = computeCombinedKillraceScore(p);
    const rankedInput = p.rankedStats || p.ranked || p;

    // 이번 주(이번 시즌) 0판 대상자 → 배치(잠정) 폴백 (enablePlacementFallback=true 시)
    if (enablePlacementFallback && combined.games === 0) {
      const placement = computePlacementProvisional({
        archiveRef: p.archiveRef || p.placementRef || null,
        rankedStats: rankedInput,
        seasonHistory: Array.isArray(p.seasonHistory) ? p.seasonHistory : null,
        baselineTier: resolveBaselineTier(p, ign),
        minRankedGames,
      });
      if (placement) {
        placementPool.push({
          src: p,
          idx,
          ign,
          discordName,
          prevTier: resolvePrevTier(p, ign),
          placement,
        });
        continue;
      }
      firstPool.push({
        src: p,
        idx,
        ign,
        discordName,
        prevTier: resolvePrevTier(p, ign),
      });
      continue;
    }

    const blend = computeBlendedScore({
      games: combined.games,
      personalScore: combined.combinedScore,
      rankedStats: rankedInput,
      minGames,
    });

    const tieDmg = combined.games > 0
      ? combined.avgDmg
      : ((blend.rankedStats && blend.rankedStats.avgDamage) || 0);
    const tieKpg = combined.games > 0
      ? combined.killsPerGame
      : ((blend.rankedStats && blend.rankedStats.avgKills) || 0);

    const item = {
      src: p,
      idx,
      ign,
      discordName,
      games: combined.games,
      kills: combined.kills,
      damage: combined.damage,
      avgDmg: combined.avgDmg,
      killsPerGame: combined.killsPerGame,
      personalScore: combined.personalScore,
      teamScore: combined.teamScore,
      teamDamagePerGame: combined.teamDamagePerGame,
      teamChickenRate: combined.teamChickenRate,
      teamWinStreakPerGame: combined.teamWinStreakPerGame,
      combinedScore: combined.combinedScore,
      personalWeight: combined.personalWeight,
      teamWeight: combined.teamWeight,
      prevTier: resolvePrevTier(p, ign),
      blend,
      tieDmg,
      tieKpg,
    };
    if (blend.isFirstParticipation) firstPool.push(item);
    else rankedPool.push(item);
  }

  rankedPool.sort(
    (a, b) =>
      b.blend.finalScore - a.blend.finalScore ||
      b.tieDmg - a.tieDmg ||
      b.tieKpg - a.tieKpg ||
      b.games - a.games ||
      a.ign.localeCompare(b.ign) ||
      a.idx - b.idx
  );

  const N = rankedPool.length;
  const out = rankedPool.map((item, i) => {
    let rankIdx = i;
    while (
      rankIdx > 0 &&
      rankedPool[rankIdx - 1].blend.finalScore === item.blend.finalScore &&
      rankedPool[rankIdx - 1].tieDmg === item.tieDmg &&
      rankedPool[rankIdx - 1].tieKpg === item.tieKpg
    ) {
      rankIdx--;
    }
    const pct = N <= 1 ? 0 : rankIdx / (N - 1);
    const rawMeta = tierMetaForPercentile(pct);
    const stepped = applyOneTierStepLimit({
      rawTier: rawMeta.tier,
      prevTier: item.prevTier,
      oneTierStepLimit,
    });
    const appliedMeta = tierMetaByNumber(stepped.tier);
    const percentile = Math.round(pct * 1000) / 10;
    const provisional = item.games <= provisionalMaxGames;

    return {
      ...item.src,
      formula: FORMULA_VERSION,
      ign: item.ign,
      discordName: item.discordName,
      nick: item.discordName,
      games: item.games,
      kills: item.kills,
      damage: item.damage,
      avgDmg: item.avgDmg,
      damagePerGame: item.avgDmg,
      killsPerGame: item.killsPerGame,
      personalScore: item.personalScore,
      teamScore: item.teamScore,
      teamDamagePerGame: item.teamDamagePerGame,
      teamChickenRate: item.teamChickenRate,
      teamWinStreakPerGame: item.teamWinStreakPerGame,
      combinedScore: item.combinedScore,
      personalWeight: item.personalWeight,
      teamWeight: item.teamWeight,
      ptsPerGame: item.blend.finalScore != null ? item.blend.finalScore : (item.combinedScore != null ? item.combinedScore : 0),
      rankedStats: item.blend.rankedStats,
      rankedScore: item.blend.rankedScore,
      finalScore: item.blend.finalScore,
      killraceWeight: item.blend.killraceWeight,
      rankedWeight: item.blend.rankedWeight,
      blendMode: item.blend.blendMode,
      tierSource: item.blend.tierSource,
      rankedBlended: item.blend.rankedBlended,
      isFirstParticipation: false,
      isPlacementProvisional: false,
      provisional,
      provisionalLabel: provisional ? PROVISIONAL_LABEL : null,
      statusLabel: provisional ? PROVISIONAL_LABEL : "확정",
      sample: item.games >= minGames ? "ok" : "low",
      rank: rankIdx + 1,
      rawTier: stepped.rawTier,
      prevTier: stepped.prevTier,
      stepCapped: stepped.stepCapped,
      tier: appliedMeta.tier,
      relativeTier: appliedMeta.tier,
      tierLabel: appliedMeta.label,
      tierShort: appliedMeta.short,
      tierBand: appliedMeta.band,
      percentile,
    };
  });

  placementPool.sort(
    (a, b) =>
      a.placement.tier - b.placement.tier ||
      (b.placement.finalScore ?? -1) - (a.placement.finalScore ?? -1) ||
      a.ign.localeCompare(b.ign) ||
      a.idx - b.idx
  );
  for (const item of placementPool) {
    const pl = item.placement;
    const meta = tierMetaByNumber(pl.tier);
    const rankedBlended = pl.placementBasis === "archive_and_ranked" || pl.placementBasis === "ranked_only";
    out.push({
      ...item.src,
      formula: FORMULA_VERSION,
      ign: item.ign,
      discordName: item.discordName,
      nick: item.discordName,
      games: 0,
      kills: 0,
      damage: 0,
      avgDmg: 0,
      damagePerGame: 0,
      killsPerGame: 0,
      personalScore: null,
      teamScore: null,
      teamDamagePerGame: null,
      teamChickenRate: 0,
      teamWinStreakPerGame: 0,
      combinedScore: null,
      personalWeight: 0,
      teamWeight: 0,
      ptsPerGame: pl.finalScore != null ? pl.finalScore : 0,
      rankedStats: pl.rankedStats,
      rankedScore: pl.rankedScore,
      finalScore: pl.finalScore,
      killraceWeight: pl.archiveWeight,
      rankedWeight: pl.rankedWeight,
      blendMode: "placement_provisional",
      tierSource: "placement_provisional",
      placementBasis: pl.placementBasis,
      placementDetail: {
        basis: pl.placementBasis,
        archiveTier: pl.archiveTier,
        archiveGames: pl.archiveGames,
        rankedPlacementTier: pl.rankedPlacementTier,
        effectiveAdr: pl.effectiveAdr,
        selectedSeason: pl.selectedSeason,
        archiveWeight: pl.archiveWeight,
        rankedWeight: pl.rankedWeight,
      },
      rankedBlended,
      isFirstParticipation: false,
      isPlacementProvisional: true,
      provisional: true,
      provisionalLabel: PLACEMENT_PROVISIONAL_LABEL,
      statusLabel: PLACEMENT_PROVISIONAL_LABEL,
      sample: "low",
      rank: null,
      rawTier: meta.tier,
      prevTier: item.prevTier,
      stepCapped: false,
      tier: meta.tier,
      relativeTier: meta.tier,
      tierLabel: meta.label,
      tierShort: meta.short,
      tierBand: meta.band,
      percentile: null,
    });
  }

  firstPool.sort((a, b) => a.ign.localeCompare(b.ign) || a.idx - b.idx);
  for (const item of firstPool) {
    out.push({
      ...item.src,
      formula: FORMULA_VERSION,
      ign: item.ign,
      discordName: item.discordName,
      nick: item.discordName,
      games: 0,
      kills: 0,
      damage: 0,
      avgDmg: 0,
      damagePerGame: 0,
      killsPerGame: 0,
      personalScore: null,
      teamScore: null,
      teamDamagePerGame: null,
      teamChickenRate: 0,
      teamWinStreakPerGame: 0,
      combinedScore: null,
      personalWeight: 0,
      teamWeight: 0,
      ptsPerGame: 0,
      rankedStats: null,
      rankedScore: null,
      finalScore: null,
      killraceWeight: 0,
      rankedWeight: 0,
      blendMode: "first_participation",
      tierSource: "first_participation",
      rankedBlended: false,
      isFirstParticipation: true,
      isPlacementProvisional: false,
      provisional: true,
      provisionalLabel: PROVISIONAL_LABEL,
      statusLabel: FIRST_PARTICIPATION_LABEL,
      sample: "low",
      rank: null,
      rawTier: null,
      prevTier: item.prevTier,
      stepCapped: false,
      tier: null,
      relativeTier: null,
      tierLabel: FIRST_PARTICIPATION_LABEL,
      tierShort: FIRST_PARTICIPATION_LABEL,
      tierBand: FIRST_PARTICIPATION_LABEL,
      percentile: null,
    });
  }

  return out;
}

// 하위호환 별칭 (killrace-auto.cjs · pubg-app 테스트 호환)
function computeRelativeTiers(players, opts = {}) {
  return computeOfficialTierTable(players, opts);
}

function summarizeTierCounts(rows) {
  const counts = OFFICIAL_TIER_META.map((m) => ({
    tier: m.tier,
    label: m.label,
    short: m.short,
    band: m.band,
    count: 0,
  }));
  let firstParticipationCount = 0;
  let tieredCount = 0;
  let placementProvisionalCount = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.isFirstParticipation || r.tier == null) {
      firstParticipationCount += 1;
      continue;
    }
    const idx = Number(r.tier) - 1;
    if (idx >= 0 && idx < counts.length) {
      counts[idx].count += 1;
      tieredCount += 1;
      if (r.isPlacementProvisional === true || r.tierSource === "placement_provisional") {
        placementProvisionalCount += 1;
      }
    }
  }
  return { tierCounts: counts, tieredCount, firstParticipationCount, placementProvisionalCount };
}

module.exports = {
  // 정본 1:9 (팀 10% : 개인 90%) 1~9T 상대평가 티어 엔진 (SSOT)
  FORMULA_VERSION,
  TEAM_SCORE_WEIGHT,
  PERSONAL_SCORE_WEIGHT,
  TEAM_DMG_SCALE_FACTOR,
  TEAM_CHICKEN_SCALE_FACTOR,
  DEFAULT_TEAM_SIZE,
  PROVISIONAL_MAX_GAMES,
  PROVISIONAL_LABEL,
  PLACEMENT_PROVISIONAL_LABEL,
  PLACEMENT_MIN_RANKED_GAMES,
  PLACEMENT_ARCHIVE_MAX_WEIGHT,
  PLACEMENT_TIER_ADR_BONUS,
  PLACEMENT_ADR_BANDS,
  STEP_LIMIT_POLICY,
  VALID_TIER_TIME_CUT_MODES,
  DEFAULT_TIER_CONFIG,
  MIN_KILLRACE_GAMES_FULL,
  FIRST_PARTICIPATION_LABEL,
  SUNEUNG_CUTOFFS,
  RELATIVE_TIER_LABELS,
  OFFICIAL_TIER_META,
  RANKED_SURVIVOR_RP_CUT,
  RANKED_TIER_BONUS,
  RANKED_TIER_FALLBACK_SCORE,
  TIER_TO_CPS_TABLE,
  tierToCpsPrior,
  parseRankedTierKey,
  normalizeRankedStats,
  computePersonalScore,
  computeTeamScore,
  computeCombinedKillraceScore,
  normalizeTierConfig,
  applyOneTierStepLimit,
  tierMetaByNumber,
  computeRankedScore,
  computeBlendedScore,
  computePlacementProvisional,
  mapEffectiveAdrToTier1to9,
  tierSourceForBlendMode,
  tierMetaForPercentile,
  computeOfficialTierTable,
  computeRelativeTiers,
  summarizeTierCounts,
  // Phase 1A 7단계 티어 사다리 · 승급 감지 (하위호환 유지)
  TIERS_7,
  UNRANKED_TIER,
  TIER_BY_CODE,
  TIER_BY_LEVEL,
  PLACEMENT_GAMES,
  CHALLENGER_TOP_N,
  CHALLENGER_MIN_GAMES,
  CHALLENGER_MIN_AR,
  computeAR,
  classifyTier,
  assignTiers,
  detectTierPromotions,
  _test: { playerIdentity, resolveTierObj, round2, toFiniteNum, formatRankedTierLabel },
};
