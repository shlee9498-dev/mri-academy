"use strict";
// ═══════════════ GmI 킬내기 — 7단계 티어 사다리 & 승급 감지 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙). 저작권 클린 GmI 오리지널 7단계 티어(IRON ROOKIE ~ CHALLENGER:SURVIVOR)와
// 첫 4판 배치 완료 / 티어 상승 자동 감지 이벤트를 계산한다. 외부 의존성 0 · 순수 함수 중심.

const PLACEMENT_GAMES = 4;
const CHALLENGER_TOP_N = 3;
const CHALLENGER_MIN_GAMES = 10;
const CHALLENGER_MIN_AR = 1050;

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

module.exports = {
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
  _test: { playerIdentity, resolveTierObj, round2 },
};
