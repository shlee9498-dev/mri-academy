"use strict";
// 킬내기 공개 티어 읽기 · 정본 개인점수 1~9T 티어표 API (docs/killrace-api.md §1.29 · 2026-12-12 개인점수 단일 공식 정본)
//   단일 공식(killrace-tier.cjs SSOT):
//     · 개인점수 = 판당 본인 킬 + 판당 본인 딜 / 100 (팀 딜 · 치킨 보너스 · 사망 감점 완전 제외)
//     · 10판 미만: 킬내기 개인점수(games/10) + 경쟁전 시즌 전적((10-games)/10) 블렌딩
//     · 킬내기·경쟁전 모두 없음: 첫참가(tier: null, tierLabel: "첫참가", isFirstParticipation: true)
//     · 상대평가 1~9T 컷라인: 상위 4 / 11 / 23 / 40 / 60 / 77 / 89 / 96 / 100%
//   엔드포인트:
//     GET  /api/killrace/tiers              → 정본 티어표 (하위호환: list, count, updatedAt + 확장 필드)
//     GET  /api/killrace/tiers?ign=닉       → 단건 조회 (대소문자 무시 · aka · killrace:people merge 지원)
//     GET  /api/killrace/tiers/official     → 정본 티어표 공개 별칭 (?season=all|official|beta)
//     POST /api/killrace/tiers/refresh      → 진행자/오너 전용: 경쟁전 캐시 갱신 + ops_state 'killrace:tiers' v3 저장 (+ 선택 시트 동기화)
//     POST /api/killrace/tiers/sync-sheet   → 진행자/오너 전용: 동주 시트 'GMI티어표' 탭 동기화 (env 미설정 시 안전 dry-run)
//   개인정보 경계: 공개 응답에는 닉네임 · 디코 표시명 · 전적 · 티어만 포함 (실명 · discord_id · account_id 절대 제외).
const { tiers: { tierRowsByMerge } } = require("./killrace.cjs");
const { loadEffectiveMerge, buildRegistryIgnRows, isSteamRow } = require("./killrace-identity.cjs");
const {
  FORMULA_VERSION,
  TEAM_SCORE_WEIGHT,
  PERSONAL_SCORE_WEIGHT,
  PROVISIONAL_MAX_GAMES,
  PROVISIONAL_LABEL,
  PLACEMENT_PROVISIONAL_LABEL,
  STEP_LIMIT_POLICY,
  DEFAULT_TIER_CONFIG,
  MIN_KILLRACE_GAMES_FULL,
  FIRST_PARTICIPATION_LABEL,
  normalizeTierConfig,
  normalizeRankedStats,
  computeOfficialTierTable,
  tierSourceForBlendMode,
  summarizeTierCounts,
} = require("./killrace-tier.cjs");
const { DONGJU_SPREADSHEET_ID, buildGmiTierTsv } = require("./killrace-sheets-sync.cjs");
const { toCareerInputsFrom1212, EVENT_1212_VIRTUAL_ID } = require("./killrace-1212-cut.cjs");

const CACHE_MS = 120e3;
const RANKED_CACHE_TTL_MS = 6 * 3600e3;
const MAX_IGN = 40;
const MAX_LOOKUPS = 500;
const TIERS_STATE_KEY = "killrace:tiers";
const TIER_CONFIG_KEY = "killrace:tier_config";
const RANKED_CACHE_KEY = "killrace:ranked_cache";
const VALID_SEASONS = new Set(["current", "archive", "all", "official", "beta"]);
const DEFAULT_SEASON = "current";

// 동주 시트 'GMI티어표' 기존 티어 기준선 (ops_state 'killrace:tiers' 미존재 시 prevTier 폴백용)
const DONGJU_BASELINE_TIERS = Object.freeze({
  gmi_minchun: 1, gmi_yoonpyo: 1,
  wuslrhdwb: 2, gmi_hye0n: 2, gmi_hyun: 2, gmi_mri: 2, gmi_pompitz: 2,
  gmi_rabbit: 2, eogeumni_10: 2, "winmin_-": 2, "2u_eend": 2, gmi_mriacademy: 2,
  gmi_bbak: 3, gmi_change: 3, ii_instinct: 3, gmi_mkmk: 3, gmi_hj: 3,
  new_we: 3, gmi_bbubbu: 3, gmi_red: 3, aizawa_hikari: 3,
  gmi_wxxgida: 4, gmi_js: 4, lilililil1illil1: 4, dwvxvwb: 4, "suzzy___": 4,
  gmi_cutmoneyy: 4, "007591": 4, gmi_brw: 4, gmi_heoppy: 4, "su_arez__": 4,
  gmi_sin: 5, joonsunmom: 5, hanni_heart1006: 5, gmi_eve: 5, gmi_4onss: 5,
  zizonjunhyung: 5, wkfgoqhfrkdy: 5, "s1nyrx_": 5, jooprotv: 5, gmi_jsm: 5,
  gmi_terror: 6, yeopomalgo: 6, "hoonbro-": 6, "y4shx-": 6, joosikgaemi: 6, naver_net: 6,
  hheejunn: 7, gmi_nowitzki: 7, "516pixel": 7,
  gmi_illpi: 8, qhwh1707: 8, sjsmsdlrlsek: 8,
});

function sanitizePublicRankedStats(rk) {
  if (!rk || typeof rk !== "object") return null;
  return {
    tier: rk.tier || null,
    subTier: rk.subTier || null,
    tierLabel: rk.tierLabel || null,
    roundsPlayed: Number(rk.roundsPlayed) || 0,
    avgDamage: rk.avgDamage != null ? Number(rk.avgDamage) : null,
    avgKills: rk.avgKills != null ? Number(rk.avgKills) : null,
    rp: rk.rp != null ? Number(rk.rp) : null,
    bestRp: rk.bestRp != null ? Number(rk.bestRp) : null,
    seasonId: rk.seasonId || null,
    rankedScore: rk.rankedScore != null ? Number(rk.rankedScore) : null,
  };
}

function isValidNumericTier(tier) {
  if (tier === null || tier === undefined || tier === "" || typeof tier === "boolean") return false;
  const n = Number(tier);
  return Number.isFinite(n) && n > 0;
}

function sanitizeOfficialRow(r) {
  const validTier = !r.isFirstParticipation && isValidNumericTier(r.tier);
  const isFirst = !validTier;
  const discordName = r.discordName || r.nick || null;
  const blendMode = String(r.blendMode || (isFirst ? "first_participation" : "killrace_only"));
  const tierSource = String(r.tierSource || tierSourceForBlendMode(blendMode));
  const rankedBlended = typeof r.rankedBlended === "boolean"
    ? r.rankedBlended
    : (!isFirst && (blendMode === "blended" || blendMode === "ranked_only"));
  const personalScore = r.personalScore != null && Number.isFinite(Number(r.personalScore)) ? Number(r.personalScore) : null;
  const teamScore = r.teamScore != null && Number.isFinite(Number(r.teamScore)) ? Number(r.teamScore) : null;
  const combinedScore = r.combinedScore != null && Number.isFinite(Number(r.combinedScore)) ? Number(r.combinedScore) : personalScore;
  const finalScore = !isFirst && r.finalScore != null && Number.isFinite(Number(r.finalScore)) ? Number(r.finalScore) : null;
  const ptsPerGame = finalScore != null ? finalScore : (combinedScore != null ? combinedScore : 0);
  const games = Number(r.games) || 0;
  const isPlacementProvisional = !isFirst && (r.isPlacementProvisional === true || blendMode === "placement_provisional" || tierSource === "placement_provisional");
  const provisional = isPlacementProvisional ? true : (typeof r.provisional === "boolean" ? r.provisional : (games <= PROVISIONAL_MAX_GAMES));
  const provisionalLabel = isPlacementProvisional
    ? PLACEMENT_PROVISIONAL_LABEL
    : (provisional ? PROVISIONAL_LABEL : null);
  const statusLabel = isFirst
    ? FIRST_PARTICIPATION_LABEL
    : (isPlacementProvisional ? PLACEMENT_PROVISIONAL_LABEL : (provisional ? PROVISIONAL_LABEL : "확정"));
  const prevTier = isValidNumericTier(r.prevTier) ? Number(r.prevTier) : null;
  const rawTier = !isFirst && isValidNumericTier(r.rawTier) ? Number(r.rawTier) : (isFirst ? null : Number(r.tier));
  return {
    ign: String(r.ign || ""),
    discordName,
    nick: discordName,
    tier: isFirst ? null : Number(r.tier),
    rawTier,
    prevTier,
    stepCapped: r.stepCapped === true,
    relativeTier: isFirst ? null : Number(r.tier),
    tierLabel: String(r.tierLabel || (isFirst ? FIRST_PARTICIPATION_LABEL : "")),
    isFirstParticipation: isFirst,
    isPlacementProvisional,
    provisional,
    provisionalLabel,
    statusLabel,
    ...(r.placementBasis ? { placementBasis: String(r.placementBasis) } : {}),
    ...(r.placementDetail && typeof r.placementDetail === "object" ? { placementDetail: r.placementDetail } : {}),
    games,
    kills: Number(r.kills) || 0,
    damage: Number(r.damage) || 0,
    avgDmg: Number(r.avgDmg) || 0,
    killsPerGame: Number(r.killsPerGame) || 0,
    personalScore,
    teamScore,
    combinedScore,
    personalWeight: Number(r.personalWeight) || (personalScore != null ? 1 : 0),
    teamWeight: Number(r.teamWeight) || 0,
    ptsPerGame,
    rankedStats: sanitizePublicRankedStats(r.rankedStats),
    rankedScore: r.rankedScore != null && Number.isFinite(Number(r.rankedScore)) ? Number(r.rankedScore) : null,
    finalScore,
    killraceWeight: Number(r.killraceWeight) || 0,
    rankedWeight: Number(r.rankedWeight) || 0,
    blendMode,
    tierSource,
    rankedBlended,
    percentile: !isFirst && r.percentile != null ? Number(r.percentile) : null,
    rank: !isFirst && r.rank != null ? Number(r.rank) : null,
    ...(r.archiveRef && typeof r.archiveRef === "object" ? { archiveRef: r.archiveRef } : {}),
    ...(r.placementRef && typeof r.placementRef === "object" ? { placementRef: r.placementRef } : {}),
    ...(Array.isArray(r.aka) && r.aka.length ? { aka: r.aka.map(String) } : {}),
  };
}

// 표 → 공개 줄 (레거시 v2 ops_state 'killrace:tiers' 호환 + v3 정본 스냅샷 지원)
function publicList(v) {
  if (v && v.v >= 3 && Array.isArray(v.rows)) {
    return v.rows.map(sanitizeOfficialRow);
  }
  const list = v && v.list && typeof v.list === "object" ? v.list : {};
  const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== "" ? Number(x) : null);
  return Object.entries(list)
    .map(([k, r]) => ({ ign: String((r && r.ign) || k), tier: num(r && r.tier), rank: num(r && r.rank) }))
    .filter((r) => r.tier != null)
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.tier - b.tier || a.ign.localeCompare(b.ign));
}

function formatFirstParticipationLookup(q, r = null) {
  const discordName = r ? (r.discordName || r.nick || null) : null;
  return {
    ign: q,
    found: false,
    tier: null,
    relativeTier: null,
    tierLabel: FIRST_PARTICIPATION_LABEL,
    isFirstParticipation: true,
    rankedBlended: false,
    tierSource: "first_participation",
    blendMode: "first_participation",
    rank: null,
    percentile: null,
    ...(discordName ? { discordName, nick: discordName } : {}),
    games: 0,
    avgDmg: 0,
    killsPerGame: 0,
    personalScore: null,
    ptsPerGame: 0,
    rankedStats: null,
    rankedScore: null,
    finalScore: null,
  };
}

function formatLookupHit(q, r, via, isCanonical = false) {
  if (!isCanonical) {
    if (!r || !isValidNumericTier(r.tier)) return { ign: q, found: false };
    return {
      ign: q,
      found: true,
      tier: Number(r.tier),
      rank: Number.isFinite(Number(r.rank)) ? Number(r.rank) : null,
      tierIgn: String(r.ign || q),
      via,
    };
  }
  const clean = sanitizeOfficialRow(r);
  // BLOCKER 2 방지: 유효한 1~9 숫자 티어가 없는 첫참가 선수는 found: false 를 반환해
  // killrace-casual.cjs (Number(null) === 0 <= 2) 가 roleIdsOf 를 건너뛰는 오동작을 원천 차단한다.
  if (clean.isFirstParticipation || !isValidNumericTier(clean.tier)) {
    return formatFirstParticipationLookup(q, clean);
  }
  return {
    ign: q,
    found: true,
    tier: clean.tier,
    relativeTier: clean.relativeTier,
    tierLabel: clean.tierLabel,
    isFirstParticipation: false,
    isPlacementProvisional: clean.isPlacementProvisional,
    provisional: clean.provisional,
    provisionalLabel: clean.provisionalLabel,
    statusLabel: clean.statusLabel,
    ...(clean.placementBasis ? { placementBasis: clean.placementBasis } : {}),
    rankedBlended: clean.rankedBlended,
    tierSource: clean.tierSource,
    rank: clean.rank,
    percentile: clean.percentile,
    tierIgn: clean.ign || q,
    via,
    discordName: clean.discordName,
    nick: clean.nick,
    games: clean.games,
    avgDmg: clean.avgDmg,
    killsPerGame: clean.killsPerGame,
    personalScore: clean.personalScore,
    ptsPerGame: clean.ptsPerGame,
    rankedStats: clean.rankedStats,
    rankedScore: clean.rankedScore,
    finalScore: clean.finalScore,
    blendMode: clean.blendMode,
  };
}

// 닉 하나 찾기 — 표에 그 닉이 있으면 그 줄, 없으면 그 닉을 쓴 계정들의 같은 사람 묶음에서(본계 우선 · §1.26)
// ignRows = 그 닉을 쓴 계정 줄 + 묶음 계정들의 최근 닉 줄(event_match_players · 최신순)
function lookup({ ign, list, firstMap = null, merge, accountsOfIgn, ignRows, isCanonical = false }) {
  const q = String(ign || "").trim();
  const qLow = q.toLowerCase();
  const row = list[qLow];
  if (row) return formatLookupHit(q, row, "self", isCanonical);
  const gmiAlt = qLow.startsWith("gmi_") ? qLow.slice(4) : `gmi_${qLow}`;
  if (gmiAlt && list[gmiAlt]) return formatLookupHit(q, list[gmiAlt], "gmi_alias", isCanonical);
  const by = tierRowsByMerge(list, merge || {}, ignRows || []);
  for (const acc of accountsOfIgn || []) {
    if (by[acc]) return formatLookupHit(q, by[acc], "merge", isCanonical);
  }
  if (isCanonical) {
    const firstRow = firstMap && firstMap[qLow] ? firstMap[qLow] : null;
    return formatFirstParticipationLookup(q, firstRow);
  }
  return { ign: q, found: false };
}

// 정본 테이블 배열 → ops_state 'killrace:tiers' v3 저장 포맷 (killrace.cjs loadTiers 하위호환 유지)
// BLOCKER 1 방지: stored.list 에는 반드시 숫자 티어(1~9) 보유자만 넣고, 첫참가(tier: null)는 firstParticipationList 로 분리한다.
function toStoredTierState(rows, { season = "all", updatedAt } = {}) {
  const cleanRows = (Array.isArray(rows) ? rows : []).map(sanitizeOfficialRow);
  const list = {};
  const firstParticipationList = {};
  for (const r of cleanRows) {
    const low = r.ign.toLowerCase();
    if (!low) continue;
    if (r.isFirstParticipation || !isValidNumericTier(r.tier)) {
      firstParticipationList[low] = r;
      continue;
    }
    list[low] = r;
    for (const alias of Array.isArray(r.aka) ? r.aka : []) {
      const aLow = String(alias || "").trim().toLowerCase();
      if (aLow && !list[aLow]) list[aLow] = r;
    }
  }
  const summary = summarizeTierCounts(cleanRows);
  return {
    v: 3,
    formula: FORMULA_VERSION,
    season,
    minGames: MIN_KILLRACE_GAMES_FULL,
    updatedAt: updatedAt || new Date().toISOString(),
    count: cleanRows.length,
    tieredCount: summary.tieredCount,
    placementProvisionalCount: summary.placementProvisionalCount || 0,
    firstParticipationCount: summary.firstParticipationCount,
    tierCounts: summary.tierCounts,
    list,
    firstParticipationList,
    rows: cleanRows,
  };
}

function createTiers({
  sbSelect,
  sbUpsert = null,
  career = null,
  cut1212Resolver = null,
  onTiersRefreshed = null,
  isAdmin = null,
  fetchRankedStats = null,
  sheetsSync = null,
  defaultSheetsId = null,
  now = Date.now,
  log = console,
}) {
  const hasLiveEngine = !!(career && typeof career.career === "function");
  let legacyTableCache = null;
  let configCache = null;
  const seasonTableCache = new Map();
  const ignCache = new Map();

  function clearCaches() {
    legacyTableCache = null;
    configCache = null;
    seasonTableCache.clear();
    ignCache.clear();
  }

  async function loadTierConfig({ bypassCache = false } = {}) {
    if (!bypassCache && configCache && now() - configCache.at < CACHE_MS) {
      return configCache.config;
    }
    const row = await readOpsValue(TIER_CONFIG_KEY);
    const config = normalizeTierConfig(row && row.value);
    configCache = { at: now(), config };
    return config;
  }

  async function saveTierConfig(patch = {}) {
    const cur = await loadTierConfig({ bypassCache: true });
    const nextRaw = { ...cur };
    if (patch.oneTierStepLimit !== undefined || patch.one_tier_step_limit !== undefined) {
      const val = patch.oneTierStepLimit !== undefined ? patch.oneTierStepLimit : patch.one_tier_step_limit;
      if (typeof val !== "boolean") return { ok: false, status: 400, code: "bad_one_tier_step_limit" };
      nextRaw.oneTierStepLimit = val;
    }
    if (patch.timeCutMode !== undefined || patch.time_cut_mode !== undefined) {
      const rawMode = String(patch.timeCutMode !== undefined ? patch.timeCutMode : patch.time_cut_mode).trim();
      if (!["karaoke", "hard_cut", "start_only", "hard"].includes(rawMode)) {
        return { ok: false, status: 400, code: "bad_time_cut_mode" };
      }
      nextRaw.timeCutMode = rawMode;
    }
    const next = normalizeTierConfig(nextRaw);
    const stamp = new Date(now()).toISOString();
    if (typeof sbUpsert === "function") {
      await sbUpsert("ops_state", { key: TIER_CONFIG_KEY, value: { ...next, updatedAt: stamp }, updated_at: stamp }, "key");
    }
    clearCaches();
    configCache = { at: now(), config: next };
    return { ok: true, config: { ...next, stepLimitPolicy: STEP_LIMIT_POLICY, updatedAt: stamp } };
  }

  async function loadPrevTierMap() {
    const out = { ...DONGJU_BASELINE_TIERS };
    const storedRow = await readOpsValue(TIERS_STATE_KEY);
    const v = storedRow && storedRow.value;
    if (v && v.list && typeof v.list === "object") {
      for (const [k, r] of Object.entries(v.list)) {
        if (r && isValidNumericTier(r.tier)) out[String(k).toLowerCase()] = Number(r.tier);
      }
    }
    return out;
  }

  function mergeCareerWith1212(careerPlayers, cutResult) {
    if (!cutResult || !Array.isArray(cutResult.matches)) return careerPlayers;
    const cutEventId = Number(cutResult.eventId) || EVENT_1212_VIRTUAL_ID;
    const { rows, matches } = toCareerInputsFrom1212(cutResult);
    const includedMatches = matches.filter((m) => !m.excluded);
    const includedMatchKeys = new Set(
      includedMatches.map((m) => `${m.event_id}|${m.team_name}|${m.match_id}`)
    );
    const matchByKey = new Map(matches.map((m) => [`${m.event_id}|${m.team_name}|${m.match_id}`, m]));

    // 팀별 연승(치킨 연속) 보너스 계산 (killrace-career.cjs 와 동일 공식)
    const teamGroups = new Map();
    for (const m of includedMatches) {
      const tg = `${m.event_id}|${m.team_name}`;
      if (!teamGroups.has(tg)) teamGroups.set(tg, []);
      teamGroups.get(tg).push({
        g: `${m.event_id}|${m.team_name}|${m.match_id}`,
        seq: Number(m.seq) || 0,
        at: Date.parse(m.created_at) || 0,
        winPlace: Number(m.win_place) || null,
      });
    }
    const streakBonusByGame = new Map();
    for (const arr of teamGroups.values()) {
      arr.sort((a, b) => a.seq - b.seq || a.at - b.at);
      let streak = 0;
      for (const item of arr) {
        if (item.winPlace === 1) {
          streak += 1;
          streakBonusByGame.set(item.g, streak >= 2 ? 0.5 * (streak - 1) : 0);
        } else {
          streak = 0;
          streakBonusByGame.set(item.g, 0);
        }
      }
    }

    const byMatch = new Map();
    for (const r of rows) {
      const g = `${r.event_id}|${r.team_name}|${r.match_id}`;
      if (!includedMatchKeys.has(g)) continue;
      if (!byMatch.has(g)) byMatch.set(g, []);
      byMatch.get(g).push(r);
    }

    const merged = new Map();
    const aliasIdx = new Map();
    for (const p of careerPlayers) {
      const clone = {
        ...p,
        events: Array.isArray(p.events) ? p.events.slice() : [],
        aka: Array.isArray(p.aka) ? p.aka.slice() : [],
        matchSeries: Array.isArray(p.matchSeries) ? p.matchSeries.slice() : [],
      };
      const low = String(clone.ign || "").trim().toLowerCase();
      if (!low) continue;
      merged.set(low, clone);
      aliasIdx.set(low, low);
      for (const a of clone.aka) aliasIdx.set(String(a || "").trim().toLowerCase(), low);
    }

    for (const [g, list] of byMatch.entries()) {
      const meta = matchByKey.get(g) || {};
      const teamDmg = list.reduce((s, r) => s + Math.max(0, Number(r.damage) || 0), 0);
      const teamSize = Math.max(1, list.length);
      const isChicken = Number(meta.win_place) === 1 ? 1 : 0;
      const streakBonus = streakBonusByGame.get(g) || 0;
      for (const r of list) {
        const rawLow = String(r.ign || "").trim().toLowerCase();
        if (!rawLow) continue;
        const targetKey = aliasIdx.get(rawLow) || rawLow;
        if (!merged.has(targetKey)) {
          merged.set(targetKey, {
            ign: r.ign,
            discordName: r.discordName || null,
            games: 0,
            kills: 0,
            damage: 0,
            deaths: 0,
            teamTopKills: 0,
            teamDamage: 0,
            teamSizeSum: 0,
            teamChickens: 0,
            teamWinStreakBonus: 0,
            teamWinStreakPerGame: 0,
            matchSeries: [],
            events: [],
            aka: [],
          });
          aliasIdx.set(targetKey, targetKey);
        }
        const p = merged.get(targetKey);
        const prevGames = Number(p.games) || 0;
        const prevTeamDmg = p.teamDamage != null
          ? Number(p.teamDamage)
          : (p.teamDamagePerGame != null ? Number(p.teamDamagePerGame) * prevGames : 0);
        const prevTeamSizeSum = p.teamSizeSum != null
          ? Number(p.teamSizeSum)
          : ((Number(p.teamSizeAvg) || 4) * prevGames);
        const prevStreakBonus = p.teamWinStreakBonus != null
          ? Number(p.teamWinStreakBonus)
          : ((Number(p.teamWinStreakPerGame) || 0) * prevGames);
        p.games = prevGames + 1;
        p.kills = (Number(p.kills) || 0) + (Number(r.kills) || 0);
        p.damage = (Number(p.damage) || 0) + (Number(r.damage) || 0);
        p.deaths = (Number(p.deaths) || 0) + (r.dead ? 1 : 0);
        p.teamDamage = prevTeamDmg + teamDmg;
        p.teamSizeSum = prevTeamSizeSum + teamSize;
        p.teamChickens = (Number(p.teamChickens) || 0) + isChicken;
        p.teamWinStreakBonus = Math.round((prevStreakBonus + streakBonus) * 100) / 100;
        p.teamWinStreakPerGame = Math.round((p.teamWinStreakBonus / p.games) * 1000) / 1000;
        p.teamDamagePerGame = Math.round(p.teamDamage / p.games);
        p.teamSizeAvg = Math.round((p.teamSizeSum / p.games) * 100) / 100;
        p.teamChickenRate = Math.round((p.teamChickens / p.games) * 10000) / 10000;
        p.killsPerGame = Math.round((p.kills / p.games) * 100) / 100;
        p.damagePerGame = Math.round(p.damage / p.games);
        if (!p.discordName && r.discordName) p.discordName = r.discordName;
        if (!p.events.includes(cutEventId)) p.events.push(cutEventId);
        p.matchSeries.push({
          eventId: cutEventId,
          startedAt: r.started_at || meta.created_at || null,
          kills: Number(r.kills) || 0,
          damage: Math.round(Number(r.damage) || 0),
          personalScore: Math.round(((Number(r.kills) || 0) + (Number(r.damage) || 0) / 100) * 100) / 100,
        });
      }
    }
    // 병합 후 matchSeries 시간순 정렬 보장 (시즌 성장 첫 3판→마지막 3판 정확도)
    for (const p of merged.values()) {
      if (Array.isArray(p.matchSeries) && p.matchSeries.length > 1) {
        p.matchSeries.sort((a, b) => {
          const ta = Date.parse(a && a.startedAt) || 0;
          const tb = Date.parse(b && b.startedAt) || 0;
          return ta - tb || (Number(a && a.eventId) || 0) - (Number(b && b.eventId) || 0);
        });
      }
    }
    return [...merged.values()];
  }

  async function safeSelect(table, query) {
    if (typeof sbSelect !== "function") return [];
    try {
      const rows = await sbSelect(table, query);
      return Array.isArray(rows) ? rows : [];
    } catch (_) {
      return [];
    }
  }

  async function readOpsValue(key) {
    const rows = await safeSelect("ops_state", `select=value,updated_at&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length ? rows[0] : null;
  }

  // 디코 표시명 + 경쟁전 캐시/스냅샷(전 시즌 이력 포함) + 0판 연동/클랜 로스터 메타 로딩 (PII 절대 제외)
  async function loadEnrichment({ includeRoster = true } = {}) {
    const [regRows, memberRows, snapRows, roleRows, rankedCacheRow, autoCurRow] = await Promise.all([
      safeSelect("clan_registry", "select=pubg_name,discord_name,account_id,platform,updated_at&order=updated_at.desc&limit=1000"),
      safeSelect("killrace_members", "select=ign,display_name,account_id,platform,updated_at&order=updated_at.desc&limit=1000"),
      safeSelect("student_snapshots", "select=player_name,account_id,tier,sub_tier,rank_point,best_rank_point,avg_damage,avg_kills,rounds_played,season_id,created_at&order=created_at.desc&limit=1000"),
      safeSelect("role_event_entries", "select=pubg_name,account_id,tier,sub_tier,final_rp,best_rp,rounds_played,verified_at&verified_at=not.is.null&order=verified_at.desc&limit=500"),
      readOpsValue(RANKED_CACHE_KEY),
      readOpsValue("killrace:auto:current"),
    ]);

    const nickByIgn = new Map();
    const accountByIgn = new Map();
    const setNick = (ign, nick) => {
      const k = String(ign || "").trim().toLowerCase();
      const v = String(nick || "").trim();
      if (k && v && !nickByIgn.has(k)) nickByIgn.set(k, v);
    };
    const setAcc = (ign, accountId, platform) => {
      const k = String(ign || "").trim().toLowerCase();
      if (!k || accountByIgn.has(k)) return;
      if (accountId || platform) {
        accountByIgn.set(k, {
          accountId: accountId ? String(accountId).trim() : null,
          platform: platform === "kakao" ? "kakao" : "steam",
        });
      }
    };

    for (const r of regRows) {
      setNick(r.pubg_name, r.discord_name);
      setAcc(r.pubg_name, r.account_id, r.platform);
    }
    for (const m of memberRows) {
      setNick(m.ign, m.display_name);
      setAcc(m.ign, m.account_id, m.platform);
    }
    const autoEntries = autoCurRow && autoCurRow.value && Array.isArray(autoCurRow.value.entries)
      ? autoCurRow.value.entries : [];
    for (const e of autoEntries) {
      setNick(e.pubgName || e.ign, e.discordName);
    }

    // 경쟁전 전적 우선순위: 1) ops_state 'killrace:ranked_cache' 2) student_snapshots 3) role_event_entries
    // 최고 시즌 20판+ 배치(잠정) 산정을 위해 다중 시즌 이력(rankedHistoryByIgn / rankedHistoryByAcc)도 함께 수집한다.
    const rankedByIgn = new Map();
    const rankedByAcc = new Map();
    const rankedHistoryByIgn = new Map();
    const rankedHistoryByAcc = new Map();
    const appendHist = (map, key, norm) => {
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      const arr = map.get(key);
      if (norm.seasonId && arr.some((x) => x.seasonId === norm.seasonId && x.roundsPlayed === norm.roundsPlayed && x.avgDamage === norm.avgDamage)) return;
      arr.push(norm);
    };
    const putRanked = (ign, accId, rawStats) => {
      const norm = normalizeRankedStats(rawStats);
      if (!norm) return;
      const k = String(ign || "").trim().toLowerCase();
      const a = String(accId || "").trim();
      if (k && !rankedByIgn.has(k)) rankedByIgn.set(k, norm);
      if (a && !rankedByAcc.has(a)) rankedByAcc.set(a, norm);
      appendHist(rankedHistoryByIgn, k, norm);
      appendHist(rankedHistoryByAcc, a, norm);
    };

    const cacheEntries = rankedCacheRow && rankedCacheRow.value && rankedCacheRow.value.byIgn && typeof rankedCacheRow.value.byIgn === "object"
      ? rankedCacheRow.value.byIgn : {};
    for (const [ignKey, entry] of Object.entries(cacheEntries)) {
      if (!entry || typeof entry !== "object") continue;
      putRanked(entry.ign || ignKey, entry.accountId, entry.rankedStats || entry);
      if (Array.isArray(entry.seasonHistory)) {
        for (const sh of entry.seasonHistory) putRanked(entry.ign || ignKey, entry.accountId, sh);
      }
    }
    for (const s of snapRows) {
      putRanked(s.player_name, s.account_id, s);
    }
    for (const r of roleRows) {
      putRanked(r.pubg_name, r.account_id, {
        tier: r.tier,
        subTier: r.sub_tier,
        rp: r.final_rp,
        bestRp: r.best_rp,
        roundsPlayed: r.rounds_played,
      });
    }

    // 킬내기 0판 참가자 후보 (현재 세션 신청자 · 연동 회원 · 클랜 등록 로스터)
    const unplayedCandidates = [];
    const seenUnplayed = new Set();
    const pushCandidate = (ign, discordName) => {
      const cleanIgn = String(ign || "").trim();
      const low = cleanIgn.toLowerCase();
      if (!cleanIgn || seenUnplayed.has(low)) return;
      seenUnplayed.add(low);
      unplayedCandidates.push({
        ign: cleanIgn,
        discordName: discordName ? String(discordName).trim() : (nickByIgn.get(low) || null),
      });
    };
    for (const e of autoEntries) pushCandidate(e.pubgName || e.ign, e.discordName);
    for (const m of memberRows) pushCandidate(m.ign, m.display_name);
    if (includeRoster) {
      for (const r of regRows) pushCandidate(r.pubg_name, r.discord_name);
    }

    return { nickByIgn, accountByIgn, rankedByIgn, rankedByAcc, rankedHistoryByIgn, rankedHistoryByAcc, unplayedCandidates, cacheEntries };
  }

  function nameVariants(ign, aka) {
    const base = [ign, ...(Array.isArray(aka) ? aka : [])]
      .map((n) => String(n || "").trim().toLowerCase())
      .filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const k of base) {
      if (!seen.has(k)) { seen.add(k); out.push(k); }
    }
    for (const k of base) {
      const alt = k.startsWith("gmi_") ? k.slice(4) : `gmi_${k}`;
      if (alt && !seen.has(alt)) { seen.add(alt); out.push(alt); }
    }
    return out;
  }

  function resolveRankedForPlayer(ign, aka, enrich) {
    const names = nameVariants(ign, aka);
    for (const k of names) {
      if (enrich.rankedByIgn.has(k)) return enrich.rankedByIgn.get(k);
    }
    for (const k of names) {
      const acc = enrich.accountByIgn.get(k);
      if (acc && acc.accountId && enrich.rankedByAcc.has(acc.accountId)) {
        return enrich.rankedByAcc.get(acc.accountId);
      }
    }
    return null;
  }

  function resolveRankedHistoryForPlayer(ign, aka, enrich) {
    const names = nameVariants(ign, aka);
    const out = [];
    for (const k of names) {
      if (enrich.rankedHistoryByIgn && enrich.rankedHistoryByIgn.has(k)) {
        out.push(...enrich.rankedHistoryByIgn.get(k));
      }
    }
    for (const k of names) {
      const acc = enrich.accountByIgn.get(k);
      if (acc && acc.accountId && enrich.rankedHistoryByAcc && enrich.rankedHistoryByAcc.has(acc.accountId)) {
        out.push(...enrich.rankedHistoryByAcc.get(acc.accountId));
      }
    }
    return out.length ? out : null;
  }

  function resolveNickForPlayer(ign, aka, enrich) {
    const names = nameVariants(ign, aka);
    for (const k of names) {
      if (enrich.nickByIgn.has(k)) return enrich.nickByIgn.get(k);
    }
    return null;
  }

  async function buildCanonicalTable({ season = DEFAULT_SEASON, includeRoster = true, bypassCache = false } = {}) {
    const mode = VALID_SEASONS.has(season) ? season : DEFAULT_SEASON;
    const isCurrentMode = mode === "current" || mode === "official";
    const isArchiveMode = mode === "archive" || mode === "beta";
    const careerSeasonArg = isCurrentMode ? "official" : (isArchiveMode ? "beta" : "all");
    const cacheKey = `${mode}:${includeRoster ? "roster" : "base"}`;
    const cached = seasonTableCache.get(cacheKey);
    if (!bypassCache && cached && now() - cached.at < CACHE_MS) return cached;

    const [careerRes, archiveCareerRes, enrich, tierConfig, prevTierMap, cut1212] = await Promise.all([
      career.career(null, { season: careerSeasonArg }),
      isCurrentMode ? career.career(null, { season: "beta" }).catch(() => null) : Promise.resolve(null),
      loadEnrichment({ includeRoster }),
      loadTierConfig({ bypassCache }),
      isCurrentMode ? loadPrevTierMap() : Promise.resolve(null),
      (isCurrentMode || mode === "all") && cut1212Resolver && typeof cut1212Resolver.resolve === "function"
        ? cut1212Resolver.resolve().catch(() => null)
        : Promise.resolve(null),
    ]);

    let careerPlayers = Array.isArray(careerRes && careerRes.players) ? careerRes.players : [];
    const careerEvents = Array.isArray(careerRes && careerRes.events) ? careerRes.events.slice() : [];
    // 12/12 깐부전이 아직 event_defs 에 없으면(가상 ID 11) 비파괴 92점 컷 제외 후 인정 판만 이번 시즌에 병합
    if (cut1212 && cut1212.totalMatches > 0 && !careerEvents.includes(Number(cut1212.eventId))) {
      careerPlayers = mergeCareerWith1212(careerPlayers, cut1212);
      careerEvents.push(Number(cut1212.eventId) || EVENT_1212_VIRTUAL_ID);
    }

    // 지난 시즌(1~8회) 보관 맵 — 이번 시즌 점수에 절대 섞지 않고 참고/배치고사 기준선으로만 부착
    const archiveByIgn = new Map();
    let archiveMeta = null;
    if (archiveCareerRes && Array.isArray(archiveCareerRes.players) && archiveCareerRes.players.length) {
      const archiveTable = computeOfficialTierTable(
        archiveCareerRes.players.map((p) => ({
          ign: String(p.ign || "").trim(),
          aka: Array.isArray(p.aka) ? p.aka : [],
          games: Number(p.games) || 0,
          kills: Number(p.kills) || 0,
          damage: Number(p.damage) || 0,
          killsPerGame: p.killsPerGame,
          damagePerGame: p.damagePerGame,
          teamDamage: p.teamDamage,
          teamDamagePerGame: p.teamDamagePerGame,
          teamSizeAvg: p.teamSizeAvg,
          teamChickens: p.teamChickens,
          teamChickenRate: p.teamChickenRate,
          teamWinStreakBonus: p.teamWinStreakBonus,
          teamWinStreakPerGame: p.teamWinStreakPerGame,
        })),
        { minGames: MIN_KILLRACE_GAMES_FULL, oneTierStepLimit: false }
      );
      for (const ar of archiveTable) {
        const ref = {
          season: "archive",
          label: "지난 시즌 (1~8회)",
          tier: ar.tier,
          tierLabel: ar.tierLabel,
          games: ar.games,
          avgDmg: ar.avgDmg,
          killsPerGame: ar.killsPerGame,
          personalScore: ar.personalScore,
          combinedScore: ar.combinedScore,
          finalScore: ar.finalScore,
        };
        const low = String(ar.ign || "").toLowerCase();
        if (low && !archiveByIgn.has(low)) archiveByIgn.set(low, ref);
        for (const al of Array.isArray(ar.aka) ? ar.aka : []) {
          const aLow = String(al || "").toLowerCase();
          if (aLow && !archiveByIgn.has(aLow)) archiveByIgn.set(aLow, ref);
        }
      }
      archiveMeta = {
        season: "archive",
        label: "지난 시즌 (1~8회)",
        readOnly: true,
        events: Array.isArray(archiveCareerRes.events) ? archiveCareerRes.events : [],
        count: archiveTable.length,
      };
    }

    const resolveArchiveRef = (ign, aka) => {
      const names = nameVariants(ign, aka);
      for (const k of names) {
        if (archiveByIgn.has(k)) return archiveByIgn.get(k);
      }
      return null;
    };

    const coveredIgns = new Set();
    const markCovered = (ign, aka) => {
      for (const k of [ign, ...(Array.isArray(aka) ? aka : [])].map((n) => String(n || "").trim().toLowerCase()).filter(Boolean)) {
        coveredIgns.add(k);
      }
    };
    const isCovered = (ign, aka) => {
      const names = [ign, ...(Array.isArray(aka) ? aka : [])].map((n) => String(n || "").trim().toLowerCase()).filter(Boolean);
      return names.some((k) => coveredIgns.has(k));
    };

    const input = careerPlayers.map((p) => {
      const ign = String(p.ign || "").trim();
      const aka = Array.isArray(p.aka) ? p.aka : [];
      markCovered(ign, aka);
      const arcRef = isCurrentMode ? resolveArchiveRef(ign, aka) : null;
      return {
        ign,
        aka,
        discordName: p.discordName || resolveNickForPlayer(ign, aka, enrich),
        games: Number(p.games) || 0,
        kills: Number(p.kills) || 0,
        damage: Number(p.damage) || 0,
        killsPerGame: p.killsPerGame,
        damagePerGame: p.damagePerGame,
        teamDamage: p.teamDamage,
        teamDamagePerGame: p.teamDamagePerGame,
        teamSizeAvg: p.teamSizeAvg,
        teamChickens: p.teamChickens,
        teamChickenRate: p.teamChickenRate,
        teamWinStreakBonus: p.teamWinStreakBonus,
        teamWinStreakPerGame: p.teamWinStreakPerGame,
        rankedStats: resolveRankedForPlayer(ign, aka, enrich),
        seasonHistory: resolveRankedHistoryForPlayer(ign, aka, enrich),
        ...(arcRef ? { archiveRef: arcRef } : {}),
      };
    });

    // 원인 (a) 보강: 지난 시즌(1~8회) 킬내기 참가자 중 이번 시즌 0판 인원도 누락 없이 배치(잠정) 후보로 포함
    if (isCurrentMode && archiveCareerRes && Array.isArray(archiveCareerRes.players)) {
      for (const ap of archiveCareerRes.players) {
        const ign = String((ap && ap.ign) || "").trim();
        if (!ign) continue;
        const aka = Array.isArray(ap.aka) ? ap.aka : [];
        if (isCovered(ign, aka)) continue;
        markCovered(ign, aka);
        const arcRef = resolveArchiveRef(ign, aka);
        input.push({
          ign,
          aka,
          discordName: ap.discordName || resolveNickForPlayer(ign, aka, enrich),
          games: 0,
          kills: 0,
          damage: 0,
          rankedStats: resolveRankedForPlayer(ign, aka, enrich),
          seasonHistory: resolveRankedHistoryForPlayer(ign, aka, enrich),
          ...(arcRef ? { archiveRef: arcRef, placementRef: { ...arcRef, usage: "placement_provisional" } } : {}),
        });
      }
    }

    for (const cand of enrich.unplayedCandidates) {
      if (isCovered(cand.ign, [])) continue;
      markCovered(cand.ign, []);
      const arcRef = isCurrentMode ? resolveArchiveRef(cand.ign, []) : null;
      input.push({
        ign: cand.ign,
        aka: [],
        discordName: cand.discordName || resolveNickForPlayer(cand.ign, [], enrich),
        games: 0,
        kills: 0,
        damage: 0,
        rankedStats: resolveRankedForPlayer(cand.ign, [], enrich),
        seasonHistory: resolveRankedHistoryForPlayer(cand.ign, [], enrich),
        ...(arcRef ? { archiveRef: arcRef, placementRef: { ...arcRef, usage: "placement_provisional" } } : {}),
      });
    }

    const computed = computeOfficialTierTable(input, {
      minGames: MIN_KILLRACE_GAMES_FULL,
      provisionalMaxGames: PROVISIONAL_MAX_GAMES,
      oneTierStepLimit: isCurrentMode ? tierConfig.oneTierStepLimit : false,
      prevTierMap: isCurrentMode ? prevTierMap : null,
      enablePlacementFallback: isCurrentMode,
      baselineTierMap: isCurrentMode ? DONGJU_BASELINE_TIERS : null,
    });
    const pub = computed.map(sanitizeOfficialRow);
    const listMap = {};
    const firstMap = {};
    for (const r of pub) {
      const low = r.ign.toLowerCase();
      if (!low) continue;
      if (r.isFirstParticipation || !isValidNumericTier(r.tier)) {
        firstMap[low] = r;
        continue;
      }
      listMap[low] = r;
      for (const alias of Array.isArray(r.aka) ? r.aka : []) {
        const aLow = String(alias || "").trim().toLowerCase();
        if (aLow && !listMap[aLow]) listMap[aLow] = r;
      }
    }
    const summary = summarizeTierCounts(pub);
    const updatedAt = (careerRes && careerRes.updatedAt) || new Date(now()).toISOString();
    const entry = {
      at: now(),
      canonical: true,
      formula: FORMULA_VERSION,
      weights: { team: TEAM_SCORE_WEIGHT, personal: PERSONAL_SCORE_WEIGHT },
      season: mode,
      events: careerEvents,
      minGames: MIN_KILLRACE_GAMES_FULL,
      provisionalMaxGames: PROVISIONAL_MAX_GAMES,
      config: { ...tierConfig, stepLimitPolicy: STEP_LIMIT_POLICY },
      archiveSeason: archiveMeta,
      cut1212: cut1212 ? {
        cutAtUtc: cut1212.cutAtUtc,
        cutAtKst: cut1212.cutAtKst,
        timestampsResolved: !!cut1212.timestampsResolved,
        excludedCount: cut1212.excludedCount || 0,
        source: cut1212.source || null,
      } : null,
      list: listMap,
      firstMap,
      pub,
      count: pub.length,
      tieredCount: summary.tieredCount,
      placementProvisionalCount: summary.placementProvisionalCount || 0,
      firstParticipationCount: summary.firstParticipationCount,
      provisionalCount: pub.filter((r) => r.provisional).length,
      stepCappedCount: pub.filter((r) => r.stepCapped).length,
      tierCounts: summary.tierCounts,
      updatedAt,
      _enrich: enrich,
      _careerPlayers: careerPlayers,
    };
    seasonTableCache.set(cacheKey, entry);
    return entry;
  }

  async function readTable(opts = {}) {
    if (hasLiveEngine) {
      return buildCanonicalTable(opts);
    }
    if (legacyTableCache && now() - legacyTableCache.at < CACHE_MS) return legacyTableCache;
    const rows = await sbSelect("ops_state", "select=value,updated_at&key=eq.killrace%3Atiers&limit=1");
    const v = rows[0] && rows[0].value;
    const isCanonicalStored = !!(v && v.v >= 3);
    const pub = publicList(v);
    const rawList = v && v.list && typeof v.list === "object" ? v.list : {};
    const list = {};
    const firstMap = v && v.firstParticipationList && typeof v.firstParticipationList === "object"
      ? { ...v.firstParticipationList }
      : {};
    for (const [k, r] of Object.entries(rawList)) {
      if (r && isValidNumericTier(r.tier) && !r.isFirstParticipation) list[k] = r;
      else if (isCanonicalStored && r) firstMap[k] = r;
    }
    const summary = isCanonicalStored ? summarizeTierCounts(pub) : null;
    legacyTableCache = {
      at: now(),
      canonical: isCanonicalStored,
      formula: isCanonicalStored ? (v.formula || FORMULA_VERSION) : null,
      season: isCanonicalStored ? (v.season || "all") : null,
      minGames: MIN_KILLRACE_GAMES_FULL,
      list,
      firstMap,
      pub,
      count: pub.length,
      tieredCount: summary ? summary.tieredCount : pub.length,
      firstParticipationCount: summary ? summary.firstParticipationCount : 0,
      tierCounts: summary ? summary.tierCounts : null,
      updatedAt: (rows[0] && rows[0].updated_at) || (v && v.updatedAt) || null,
    };
    return legacyTableCache;
  }

  async function getTierMap(opts = {}) {
    const t = await readTable(opts);
    return t.list || {};
  }

  async function lookupIgn(ign, opts = {}) {
    const t = await readTable(opts);
    const q = String(ign).trim();
    if (t.list[q.toLowerCase()]) return lookup({ ign: q, list: t.list, firstMap: t.firstMap, isCanonical: t.canonical });
    // 그 닉을 쓴 계정(대소문자 무시) → 합치기 표에서 같은 사람 계정들 → 그 계정들의 최근 닉
    const pat = encodeURIComponent(q.replace(/[\\%_*]/g, (c) => "\\" + c));
    const [hits, people] = await Promise.all([
      sbSelect("event_match_players", `select=account_id,ign&ign=ilike.${pat}&limit=50`),
      sbSelect("ops_state", "select=value&key=eq.killrace%3Apeople&limit=1").catch(() => []),
    ]);
    const rawMerge = (people[0] && people[0].value && people[0].value.merge) || {};
    const { merge, registryRows, memberRows } = await loadEffectiveMerge(sbSelect, rawMerge);
    const qLow = q.toLowerCase();
    const accSet = new Set(
      (hits || []).filter((r) => String(r.ign || "").toLowerCase() === qLow && r.account_id).map((r) => r.account_id)
    );
    for (const r of registryRows) {
      if (isSteamRow(r) && String(r.pubg_name || "").trim().toLowerCase() === qLow && r.account_id) {
        accSet.add(String(r.account_id).trim());
      }
    }
    for (const m of memberRows) {
      if (isSteamRow(m) && String(m.ign || "").trim().toLowerCase() === qLow && m.account_id) {
        accSet.add(String(m.account_id).trim());
      }
    }
    const accountsOfIgn = [...accSet];
    if (!accountsOfIgn.length) {
      return t.canonical
        ? formatFirstParticipationLookup(q, t.firstMap && t.firstMap[q.toLowerCase()])
        : { ign: q, found: false };
    }
    const group = new Set(accountsOfIgn);
    for (let grew = true; grew;) {                // 합치기 표를 양방향으로 따라 같은 사람 계정 전부
      grew = false;
      for (const [a, b] of Object.entries(merge)) {
        if (group.has(a) && !group.has(b)) { group.add(b); grew = true; }
        if (group.has(b) && !group.has(a)) { group.add(a); grew = true; }
      }
    }
    const accs = [...group].filter((a) => /^account\.[0-9a-f]{32}$/.test(a));
    const matchIgnRows = accs.length ? await sbSelect("event_match_players", `select=account_id,ign,started_at&account_id=in.(${accs.join(",")})&order=started_at.desc&limit=2000`) : [];
    const fallbackIgnRows = buildRegistryIgnRows(registryRows, memberRows).filter((r) => group.has(r.account_id));
    const ignRows = [...(Array.isArray(matchIgnRows) ? matchIgnRows : []), ...fallbackIgnRows];
    return lookup({ ign: q, list: t.list, firstMap: t.firstMap, merge, accountsOfIgn, ignRows, isCanonical: t.canonical });
  }

  // 계정 하나로 찾기 — 「내 티어」(앱 계약 §19). 앱 회원의 연결 계정 + 지금 스팀 닉.
  //   ① 지금 닉이 표에 있으면 그 줄(self) ② 같은 사람 묶음(본계 우선 · tierRowsByMerge) ③ 그 계정이 판에서 쓴 가장 최근 닉의 줄 ④ 없음
  async function lookupAccount(accountId, ign) {
    const t = await readTable();
    const q = String(ign || "").trim();
    if (q && t.list[q.toLowerCase()]) return lookup({ ign: q, list: t.list, firstMap: t.firstMap, isCanonical: t.canonical });
    if (!/^account\.[0-9a-f]{32}$/.test(String(accountId || ""))) {
      return t.canonical
        ? formatFirstParticipationLookup(q || null, q && t.firstMap ? t.firstMap[q.toLowerCase()] : null)
        : { ign: q || null, found: false };
    }
    const people = await sbSelect("ops_state", "select=value&key=eq.killrace%3Apeople&limit=1").catch(() => []);
    const rawMerge = (people[0] && people[0].value && people[0].value.merge) || {};
    const { merge, registryRows, memberRows } = await loadEffectiveMerge(sbSelect, rawMerge);
    const group = new Set([accountId]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [a, b] of Object.entries(merge)) {
        if (group.has(a) && !group.has(b)) { group.add(b); grew = true; }
        if (group.has(b) && !group.has(a)) { group.add(a); grew = true; }
      }
    }
    const accs = [...group].filter((a) => /^account\.[0-9a-f]{32}$/.test(a));
    const matchIgnRows = await sbSelect("event_match_players", `select=account_id,ign,started_at&account_id=in.(${accs.join(",")})&order=started_at.desc&limit=2000`);
    const fallbackIgnRows = buildRegistryIgnRows(registryRows, memberRows).filter((r) => group.has(r.account_id));
    const ignRows = [...(Array.isArray(matchIgnRows) ? matchIgnRows : []), ...fallbackIgnRows];
    const by = tierRowsByMerge(t.list, merge, ignRows);
    if (by[accountId]) return formatLookupHit(q || null, by[accountId], "merge", t.canonical);
    const own = ignRows.find((r) => r.account_id === accountId && r.ign && t.list[String(r.ign).toLowerCase()]);
    if (own) return formatLookupHit(q || null, t.list[String(own.ign).toLowerCase()], "self", t.canonical);
    return t.canonical
      ? formatFirstParticipationLookup(q || null, q && t.firstMap ? t.firstMap[q.toLowerCase()] : null)
      : { ign: q || null, found: false };
  }

  function formatTableResponse(t) {
    if (!t.canonical) {
      return { list: t.pub, count: t.pub.length, updatedAt: t.updatedAt };
    }
    return {
      formula: t.formula || FORMULA_VERSION,
      weights: t.weights || { team: TEAM_SCORE_WEIGHT, personal: PERSONAL_SCORE_WEIGHT },
      season: t.season || DEFAULT_SEASON,
      events: Array.isArray(t.events) ? t.events : [],
      minGames: t.minGames || MIN_KILLRACE_GAMES_FULL,
      provisionalMaxGames: t.provisionalMaxGames ?? PROVISIONAL_MAX_GAMES,
      config: t.config || { ...DEFAULT_TIER_CONFIG, stepLimitPolicy: STEP_LIMIT_POLICY },
      ...(t.archiveSeason ? { archiveSeason: t.archiveSeason } : {}),
      ...(t.cut1212 ? { cut1212: t.cut1212 } : {}),
      list: t.pub,
      count: t.pub.length,
      tieredCount: t.tieredCount,
      placementProvisionalCount: t.placementProvisionalCount ?? t.pub.filter((r) => r.isPlacementProvisional).length,
      firstParticipationCount: t.firstParticipationCount,
      provisionalCount: t.provisionalCount ?? t.pub.filter((r) => r.provisional).length,
      stepCappedCount: t.stepCappedCount ?? t.pub.filter((r) => r.stepCapped).length,
      tierCounts: t.tierCounts,
      updatedAt: t.updatedAt,
    };
  }

  async function get(req, res) {
    try {
      const rawSeason = req.query && req.query.season != null ? String(req.query.season).trim().toLowerCase() : "";
      if (rawSeason && !VALID_SEASONS.has(rawSeason)) {
        return res.status(400).json({ error: { code: "bad_season" } });
      }
      const season = rawSeason || DEFAULT_SEASON;
      const includeRoster = !(req.query && (req.query.includeRoster === "0" || req.query.includeRoster === "false"));
      const ign = req.query && req.query.ign != null ? String(req.query.ign).trim() : null;
      if (ign !== null) {
        if (!ign || ign.length > MAX_IGN) return res.status(400).json({ error: { code: "bad_ign" } });
        const ck = `${season}:${includeRoster ? "r" : "b"}:${ign.toLowerCase()}`;
        const hit = ignCache.get(ck);
        if (hit && now() - hit.at < CACHE_MS) return res.json(hit.body);
        const body = await lookupIgn(ign, { season, includeRoster });
        if (ignCache.size > MAX_LOOKUPS) ignCache.clear();
        ignCache.set(ck, { at: now(), body });
        return res.json(body);
      }
      const t = await readTable({ season, includeRoster });
      return res.json(formatTableResponse(t));
    } catch (e) {
      log.warn("[killrace-tiers] failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  async function getConfig(_req, res) {
    try {
      const cfg = await loadTierConfig();
      return res.json({ ok: true, config: { ...cfg, stepLimitPolicy: STEP_LIMIT_POLICY } });
    } catch (e) {
      log.warn("[killrace-tiers] getConfig failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  async function postConfig(req, res) {
    if (!requireAdmin(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const out = await saveTierConfig(b);
      if (!out.ok) return res.status(out.status || 400).json({ error: { code: out.code } });
      return res.json(out);
    } catch (e) {
      log.warn("[killrace-tiers] postConfig failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  async function getSheetExport(req, res) {
    try {
      const rawSeason = req.query && req.query.season != null ? String(req.query.season).trim().toLowerCase() : "";
      if (rawSeason && !VALID_SEASONS.has(rawSeason)) {
        return res.status(400).json({ error: { code: "bad_season" } });
      }
      const season = rawSeason || DEFAULT_SEASON;
      const includeRoster = !(req.query && (req.query.includeRoster === "0" || req.query.includeRoster === "false"));
      const format = req.query && req.query.format ? String(req.query.format).trim().toLowerCase() : "json";
      const t = await readTable({ season, includeRoster });
      const exported = buildGmiTierTsv(t.pub, { updatedAt: t.updatedAt });
      if (format === "tsv") {
        if (typeof res.setHeader === "function") res.setHeader("Content-Type", "text/tab-separated-values; charset=utf-8");
        return typeof res.send === "function" ? res.send(exported.tsv) : res.json(exported);
      }
      return res.json({
        ok: true,
        formula: t.formula || FORMULA_VERSION,
        season: t.season || season,
        updatedAt: t.updatedAt,
        ...exported,
      });
    } catch (e) {
      log.warn("[killrace-tiers] sheet-export failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  // 진행자/오너 전용: <10판 선수 경쟁전 캐시 갱신 + ops_state 'killrace:tiers' v3 저장 (+ 시즌 지표 적재 · 선택 시트 동기화)
  async function refreshTable({
    season = DEFAULT_SEASON,
    includeRoster = true,
    refreshRanked = true,
    forceRanked = false,
    maxFetch = 15,
    syncSheet = false,
    dryRunSheet = false,
    spreadsheetId = null,
  } = {}) {
    if (!hasLiveEngine) {
      return { ok: false, error: "live_engine_not_configured" };
    }
    const mode = VALID_SEASONS.has(season) ? season : DEFAULT_SEASON;
    let t = await buildCanonicalTable({ season: mode, includeRoster, bypassCache: true });

    let rankedRefreshed = 0;
    let rankedSkipped = 0;
    let rankedFailed = 0;
    let rateLimited = false;

    if (refreshRanked && typeof fetchRankedStats === "function") {
      const enrich = t._enrich;
      const byIgn = { ...(enrich && enrich.cacheEntries ? enrich.cacheEntries : {}) };
      const limit = Math.max(0, Math.min(50, Math.floor(Number(maxFetch) || 15)));
      const targets = t.pub.filter((r) => (Number(r.games) || 0) < MIN_KILLRACE_GAMES_FULL);

      for (const p of targets) {
        if (rankedRefreshed >= limit) break;
        const low = p.ign.toLowerCase();
        const prev = byIgn[low];
        const prevAt = prev && prev.fetchedAt ? Date.parse(prev.fetchedAt) : NaN;
        if (!forceRanked && Number.isFinite(prevAt) && now() - prevAt < RANKED_CACHE_TTL_MS) {
          rankedSkipped += 1;
          continue;
        }
        const accMeta = enrich && enrich.accountByIgn ? enrich.accountByIgn.get(low) : null;
        try {
          const fetched = await fetchRankedStats({
            platform: (accMeta && accMeta.platform) || "steam",
            accountId: (accMeta && accMeta.accountId) || null,
            ign: p.ign,
          });
          // 일시 장애(429/5xx) 응답 객체가 들어오면 기존 캐시를 절대 덮어쓰지 않고 보존한다
          if (fetched && typeof fetched === "object" && fetched.transientError === true) {
            rankedFailed += 1;
            if (Number(fetched.status) === 429) {
              rateLimited = true;
              break;
            }
            continue;
          }
          const norm = normalizeRankedStats(fetched);
          byIgn[low] = {
            ign: p.ign,
            accountId: (accMeta && accMeta.accountId) || null,
            rankedStats: norm,
            fetchedAt: new Date(now()).toISOString(),
          };
          rankedRefreshed += 1;
        } catch (e) {
          // BLOCKER 4 방지: 429/5xx/네트워크 일시 장애 시 기존 정상 캐시를 보존하고 6시간 null 음수 캐시를 쓰지 않는다.
          rankedFailed += 1;
          const st = Number(e && (e.status || e.statusCode));
          if (st === 429 || /429|rate.?limit/i.test(String((e && e.message) || ""))) {
            rateLimited = true;
            break;
          }
        }
      }

      if (rankedRefreshed > 0 && typeof sbUpsert === "function") {
        await sbUpsert(
          "ops_state",
          {
            key: RANKED_CACHE_KEY,
            value: { v: 1, updatedAt: new Date(now()).toISOString(), byIgn },
            updated_at: new Date(now()).toISOString(),
          },
          "key"
        );
        t = await buildCanonicalTable({ season: mode, includeRoster, bypassCache: true });
      }
    }

    const stored = toStoredTierState(t.pub, { season: mode, updatedAt: new Date(now()).toISOString() });
    let persisted = false;
    if (typeof sbUpsert === "function") {
      await sbUpsert(
        "ops_state",
        { key: TIERS_STATE_KEY, value: stored, updated_at: stored.updatedAt },
        "key"
      );
      persisted = true;
    }
    clearCaches();

    let seasonMetricsResult = null;
    if (typeof onTiersRefreshed === "function") {
      try {
        seasonMetricsResult = await onTiersRefreshed({
          season: mode,
          rows: t.pub,
          careerPlayers: t._careerPlayers || [],
          events: t.events || [],
          updatedAt: stored.updatedAt,
        });
      } catch (e) {
        log.warn("[killrace-tiers] seasonMetrics hook failed", String((e && e.message) || e).slice(0, 80));
      }
    }

    let sheetResult = null;
    if (syncSheet) {
      sheetResult = await syncGmiTierSheet({
        rows: t.pub,
        updatedAt: stored.updatedAt,
        spreadsheetId,
        dryRun: dryRunSheet,
      });
    }

    return {
      ok: true,
      persisted,
      rankedRefreshed,
      rankedSkipped,
      rankedFailed,
      rateLimited,
      ...(seasonMetricsResult ? { seasonMetrics: seasonMetricsResult } : {}),
      ...(sheetResult ? { sheet: sheetResult } : {}),
      table: formatTableResponse(t),
    };
  }

  async function syncGmiTierSheet({
    rows = null,
    season = DEFAULT_SEASON,
    includeRoster = true,
    updatedAt = null,
    spreadsheetId = null,
    dryRun = false,
  } = {}) {
    if (!sheetsSync || typeof sheetsSync.sync !== "function") {
      return { ok: false, dryRun: true, reason: "sheets_sync_not_configured" };
    }
    const dataRows = Array.isArray(rows) ? rows : (await readTable({ season, includeRoster })).pub;
    const targetId = String(spreadsheetId || defaultSheetsId || DONGJU_SPREADSHEET_ID).trim();
    const res = await sheetsSync.sync(
      { gmiTierTable: dataRows },
      { spreadsheetId: targetId, updatedAt: updatedAt || now(), dryRun: dryRun === true, extendGmiFormulas: true }
    );
    return {
      ok: !!res.ok,
      dryRun: !!res.dryRun,
      reason: res.reason || null,
      spreadsheetId: targetId,
      tabs: res.tabs || [],
      rowCount: dataRows.length,
      ...(res.totalUpdatedCells != null ? { totalUpdatedCells: res.totalUpdatedCells } : {}),
      ...(res.totalUpdatedRows != null ? { totalUpdatedRows: res.totalUpdatedRows } : {}),
    };
  }

  function requireAdmin(req, res) {
    if (typeof isAdmin !== "function") {
      res.status(403).json({ error: { code: "forbidden" } });
      return false;
    }
    if (!isAdmin(req)) {
      res.status(401).json({ error: { code: "unauthorized" } });
      return false;
    }
    return true;
  }

  async function postRefresh(req, res) {
    if (!requireAdmin(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const season = b.season != null ? String(b.season).trim().toLowerCase() : DEFAULT_SEASON;
      if (!VALID_SEASONS.has(season)) return res.status(400).json({ error: { code: "bad_season" } });
      const out = await refreshTable({
        season,
        includeRoster: b.includeRoster !== false,
        refreshRanked: b.refreshRanked !== false,
        forceRanked: b.forceRanked === true,
        maxFetch: b.maxFetch != null ? Number(b.maxFetch) : 15,
        syncSheet: b.syncSheet === true,
        dryRunSheet: b.dryRunSheet === true,
        spreadsheetId: b.spreadsheetId || null,
      });
      return res.status(out.ok ? 200 : 503).json(out);
    } catch (e) {
      log.warn("[killrace-tiers] refresh failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  async function postSyncSheet(req, res) {
    if (!requireAdmin(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const season = b.season != null ? String(b.season).trim().toLowerCase() : DEFAULT_SEASON;
      if (!VALID_SEASONS.has(season)) return res.status(400).json({ error: { code: "bad_season" } });
      const out = await syncGmiTierSheet({
        season,
        includeRoster: b.includeRoster !== false,
        spreadsheetId: b.spreadsheetId || null,
        dryRun: b.dryRun === true,
      });
      return res.status(out.ok ? 200 : 503).json(out);
    } catch (e) {
      log.warn("[killrace-tiers] sync-sheet failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  function mount(app) {
    app.get("/api/killrace/tiers", get);
    app.get("/api/killrace/tiers/official", get);
    app.get("/api/killrace/tiers/config", getConfig);
    app.post("/api/killrace/tiers/config", postConfig);
    app.get("/api/killrace/tiers/sheet-export", getSheetExport);
    app.post("/api/killrace/tiers/refresh", postRefresh);
    app.post("/api/killrace/tiers/sync-sheet", postSyncSheet);
  }

  return {
    mount,
    get,
    getConfig,
    postConfig,
    getSheetExport,
    postRefresh,
    postSyncSheet,
    loadTierConfig,
    saveTierConfig,
    lookupIgn,
    lookupAccount,
    getTierMap,
    readTable,
    refreshTable,
    syncGmiTierSheet,
    clearCaches,
  };
}

module.exports = {
  createTiers,
  publicList,
  lookup,
  toStoredTierState,
  sanitizeOfficialRow,
  TIERS_STATE_KEY,
  TIER_CONFIG_KEY,
  RANKED_CACHE_KEY,
  FORMULA_VERSION,
  DEFAULT_SEASON,
  DONGJU_BASELINE_TIERS,
  _test: { CACHE_MS, RANKED_CACHE_TTL_MS, MAX_IGN, VALID_SEASONS },
};
