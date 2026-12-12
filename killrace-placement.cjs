"use strict";
// ═══════════════ GmI 킬내기 — 첫 참가자 자동 배치표 & 45기 100명+ 일괄 배치 (q_1797129 §2) ═══════════════
// 소관: GmI(카지노 트랙) · 외부 의존성 0.
// 규칙 정본:
//   1. 경쟁전 시즌 중 20판 이상(rounds >= 20) 플레이한 최고 티어 시즌을 선택한다.
//      (최고 티어 시즌이 20판 미만이면 20판 이상인 차상위 티어 시즌으로 폴백)
//   2. 선택된 시즌의 평균 딜량 + 최고 티어 로비 보정으로 킬내기 배치 티어를 산출한다.
//      1~8T 및 1~9T 두 체계를 병기한다 (9T는 첫참가/기록부족 구간 · 오너 확정 대기 명시).
//   3. 첫 5판 이하(games <= 5)는 「잠정」(provisional: true) 표시 · 5판 초과 시 킬내기 실전 기록만으로 재산정한다.
//   4. 1~8회 「지난 시즌」 보관 기록이 있으면 참고값(archiveRef)으로 병기한다.
//   5. 45기 텟생 100명+ 일괄 배치(JSON 배열 또는 TSV/CSV 붙여넣기) → 단일 통합 배치표 + 복붙 TSV 반환.

const { parseRankedTierKey, PROVISIONAL_MAX_GAMES, PROVISIONAL_LABEL, OFFICIAL_TIER_META } = require("./killrace-tier.cjs");

const MIN_RANKED_GAMES = 20;
const MAX_BATCH_PLAYERS = 500;
const SAFE_FETCH_CONCURRENCY = 4;
const MAX_EXTERNAL_FETCH = 15;
const HISTORY_CACHE_TTL_MS = 6 * 3600_000;
const HISTORY_CACHE_MAX = 1000;
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

const RANKED_TIER_ORDER = Object.freeze({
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

const RANKED_TIER_KO = Object.freeze({
  survivor: "서바이버",
  master: "마스터",
  diamond: "다이아",
  crystal: "크리스탈",
  platinum: "플래티넘",
  gold: "골드",
  silver: "실버",
  bronze: "브론즈",
  unranked: "언랭크/기록없음",
});

// 실측 31명(census1207 S7~S44 최고티어·20판+ 평딜 × 실전 킬내기 티어) 보정값
// MAE = 0.97티어 · 정확 일치 11/31(35.5%) · ±1티어 이내 25/31(80.6%)
const RANKED_TIER_ADR_BONUS = Object.freeze({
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

const CALIBRATION_SAMPLE_STATS = Object.freeze({
  sampleCount: 31,
  minRankedGames: MIN_RANKED_GAMES,
  maeTiers: 0.97,
  exactMatches: 11,
  exactMatchPct: 35.5,
  withinOneTier: 25,
  withinOneTierPct: 80.6,
  source: "census1207(S7~S44 20판+ 경쟁전) × GmI 킬내기 실측 (2026-12-12)",
});

// 보정 평딜(effectiveAdr = avgDmg + tierBonus) 컷라인 → 1~8T / 1~9T 동시 환산표
const PLACEMENT_BANDS = Object.freeze([
  Object.freeze({
    bandId: "B1",
    minEffectiveAdr: 490,
    effectiveAdrRange: "490+",
    masterAdrGuide: "470+",
    diamondAdrGuide: "480+",
    crystalAdrGuide: "490+",
    tier1to8: 1,
    tier1to9: 1,
    label: "챌린저",
    note: "최상위 캐리군 (서바이버·마스터 최상위)",
  }),
  Object.freeze({
    bandId: "B2",
    minEffectiveAdr: 395,
    effectiveAdrRange: "395~489",
    masterAdrGuide: "375~469",
    diamondAdrGuide: "385~479",
    crystalAdrGuide: "395~489",
    tier1to8: 2,
    tier1to9: 2,
    label: "그랜드마스터",
    note: "팀장급 주력 에이스 (마스터 380~460딜 · 다이아 390+)",
  }),
  Object.freeze({
    bandId: "B3",
    minEffectiveAdr: 355,
    effectiveAdrRange: "355~394",
    masterAdrGuide: "335~374",
    diamondAdrGuide: "345~384",
    crystalAdrGuide: "355~394",
    tier1to8: 3,
    tier1to9: 3,
    label: "마스터",
    note: "상위 서브에이스 (다이아·마스터 중상위)",
  }),
  Object.freeze({
    bandId: "B4",
    minEffectiveAdr: 305,
    effectiveAdrRange: "305~354",
    masterAdrGuide: "285~334",
    diamondAdrGuide: "295~344",
    crystalAdrGuide: "305~354",
    tier1to8: 4,
    tier1to9: 4,
    label: "다이아",
    note: "안정 중상위 교전군 (마스터 290~330딜 · 다이아 300~340딜)",
  }),
  Object.freeze({
    bandId: "B5",
    minEffectiveAdr: 225,
    effectiveAdrRange: "225~304",
    masterAdrGuide: "205~284",
    diamondAdrGuide: "215~294",
    crystalAdrGuide: "225~304",
    tier1to8: 5,
    tier1to9: 5,
    label: "에메랄드",
    note: "클랜 중핵군 (다이아·크리스탈 220~300딜)",
  }),
  Object.freeze({
    bandId: "B6",
    minEffectiveAdr: 180,
    effectiveAdrRange: "180~224",
    masterAdrGuide: "160~204",
    diamondAdrGuide: "170~214",
    crystalAdrGuide: "180~224",
    tier1to8: 6,
    tier1to9: 6,
    label: "플래티넘",
    note: "서포트·성장군 (크리스탈·플래티넘·골드 180~220딜)",
  }),
  Object.freeze({
    bandId: "B7",
    minEffectiveAdr: 140,
    effectiveAdrRange: "140~179",
    masterAdrGuide: "120~159",
    diamondAdrGuide: "130~169",
    crystalAdrGuide: "140~179",
    tier1to8: 7,
    tier1to9: 7,
    label: "골드",
    note: "입문·안정 적응군 (140~179딜)",
  }),
  Object.freeze({
    bandId: "B8",
    minEffectiveAdr: 100,
    effectiveAdrRange: "100~139",
    masterAdrGuide: "80~119",
    diamondAdrGuide: "90~129",
    crystalAdrGuide: "100~139",
    tier1to8: 8,
    tier1to9: 8,
    label: "실버",
    note: "저딜·초보군 (100~139딜)",
  }),
  Object.freeze({
    bandId: "B9",
    minEffectiveAdr: 0,
    effectiveAdrRange: "<100 또는 20판 미만/기록부족",
    masterAdrGuide: "<80",
    diamondAdrGuide: "<90",
    crystalAdrGuide: "<100",
    tier1to8: 8,
    tier1to9: 9,
    label: "브론즈 (첫참가/기록부족)",
    note: "9T = 첫참가·20판 미만·극저딜 전용 구간 (1~9T 체계 오너 최종 확정 대기 · 1~8T 체계는 8T/첫참가 안전배치)",
    pendingOwnerConfirmation: true,
  }),
]);

// 대표 티어별 × 평딜 구간 환산표 (표시·API 응답용)
function buildConversionMatrix() {
  const tierKeys = ["survivor", "master", "diamond", "crystal", "platinum", "gold", "silver", "bronze"];
  const rows = [];
  for (const band of PLACEMENT_BANDS) {
    const byTier = {};
    for (const tk of tierKeys) {
      const bonus = RANKED_TIER_ADR_BONUS[tk] || 0;
      if (band.bandId === "B9") {
        byTier[tk] = `<${Math.max(0, 100 - bonus)}`;
      } else {
        const lo = Math.max(0, band.minEffectiveAdr - bonus);
        const idx = PLACEMENT_BANDS.findIndex((b) => b.bandId === band.bandId);
        const prev = idx > 0 ? PLACEMENT_BANDS[idx - 1] : null;
        const hi = prev ? Math.max(lo, prev.minEffectiveAdr - 1 - bonus) : null;
        byTier[tk] = hi != null ? `${lo}~${hi}` : `${lo}+`;
      }
    }
    rows.push({
      bandId: band.bandId,
      tier1to8: band.tier1to8,
      tier1to9: band.tier1to9,
      label: band.label,
      effectiveAdrRange: band.effectiveAdrRange,
      adrByPeakTier: byTier,
      note: band.note,
      ...(band.pendingOwnerConfirmation ? { pendingOwnerConfirmation: true } : {}),
    });
  }
  return rows;
}

function toNum(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 경쟁전 시즌 배열에서 20판 이상 최고 티어 시즌 선택 (미달 시 차상위 20판+ 시즌 폴백)
function selectPeakQualifiedSeason(seasonHistory, { minGames = MIN_RANKED_GAMES } = {}) {
  const list = Array.isArray(seasonHistory) ? seasonHistory : [];
  if (!list.length) {
    return { qualified: null, highestRaw: null, fallbackUsed: false, skippedLowSampleCount: 0, reason: "no_season_history" };
  }

  const normalized = list
    .filter((s) => s && typeof s === "object")
    .map((s) => {
      const rounds = Math.max(0, Math.floor(toNum(s.roundsPlayed ?? s.rounds ?? s.games) ?? 0));
      const rp = toNum(s.bestRp ?? s.bestRankPoint ?? s.rp ?? s.rankPoint);
      const tierRaw = s.tier ?? s.peakTier ?? s.tierLabel ?? null;
      const tierKey = parseRankedTierKey(tierRaw, rp) || "unranked";
      const avgDmg = toNum(s.avgDmg ?? s.avgDamage ?? s.adr);
      const avgKills = toNum(s.avgKills ?? s.kpg);
      return {
        seasonId: s.seasonId ? String(s.seasonId) : null,
        tier: tierRaw ? String(tierRaw).trim() : RANKED_TIER_KO[tierKey],
        tierKey,
        tierRank: RANKED_TIER_ORDER[tierKey] ?? 0,
        bestRp: rp != null ? Math.round(rp) : null,
        roundsPlayed: rounds,
        avgDamage: avgDmg != null ? Math.round(Math.max(0, avgDmg) * 10) / 10 : null,
        avgKills: avgKills != null ? Math.round(Math.max(0, avgKills) * 100) / 100 : null,
      };
    });

  if (!normalized.length) {
    return { qualified: null, highestRaw: null, fallbackUsed: false, skippedLowSampleCount: 0, reason: "no_season_history" };
  }

  const byPeakDesc = (a, b) =>
    b.tierRank - a.tierRank ||
    (b.bestRp ?? -1) - (a.bestRp ?? -1) ||
    (b.avgDamage ?? -1) - (a.avgDamage ?? -1) ||
    b.roundsPlayed - a.roundsPlayed;

  const sortedAll = normalized.slice().sort(byPeakDesc);
  const highestRaw = sortedAll[0];
  const qualifiedList = sortedAll.filter((s) => s.roundsPlayed >= minGames && s.avgDamage != null);
  const skippedLowSampleCount = sortedAll.filter((s) => s.roundsPlayed < minGames).length;

  if (!qualifiedList.length) {
    return {
      qualified: null,
      highestRaw,
      fallbackUsed: false,
      skippedLowSampleCount,
      reason: "under_20_games_all_seasons",
    };
  }

  const picked = qualifiedList[0];
  const fallbackUsed = highestRaw && (
    highestRaw.seasonId !== picked.seasonId ||
    highestRaw.tierRank > picked.tierRank ||
    highestRaw.roundsPlayed < minGames
  );

  return {
    qualified: picked,
    highestRaw,
    fallbackUsed: !!fallbackUsed,
    skippedLowSampleCount,
    reason: fallbackUsed ? "fallback_next_highest_20g_season" : "peak_tier_20g_season",
  };
}

function mapEffectiveAdrToBand(effectiveAdr) {
  const val = Number(effectiveAdr);
  if (!Number.isFinite(val)) return PLACEMENT_BANDS[PLACEMENT_BANDS.length - 1];
  for (const band of PLACEMENT_BANDS) {
    if (val >= band.minEffectiveAdr) return band;
  }
  return PLACEMENT_BANDS[PLACEMENT_BANDS.length - 1];
}

// 단건 선수 자동 배치 산정 (1~8T & 1~9T 병기 + 첫 5판 잠정 + 1~8회 지난 시즌 참고)
function placePlayer(input, { archiveMap = null, minRankedGames = MIN_RANKED_GAMES } = {}) {
  const p = input && typeof input === "object" ? input : {};
  const discordName = p.discordName != null && String(p.discordName).trim() ? String(p.discordName).trim() : null;
  const steamName = String(p.steamName || p.ign || p.pubgName || "").trim();
  const krGames = Math.max(0, Math.floor(toNum(p.killraceGames ?? p.games) ?? 0));
  const krTier = toNum(p.killraceTier);

  // 1~8회 지난 시즌 보관 기록 조회 (배치고사 참고용)
  let archiveRef = p.archiveRef && typeof p.archiveRef === "object" ? p.archiveRef : null;
  if (!archiveRef && archiveMap) {
    const keys = [steamName, discordName].map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
    for (const k of keys) {
      const hit = archiveMap instanceof Map ? archiveMap.get(k) : archiveMap[k];
      if (hit && hit.tier != null) {
        archiveRef = {
          tier: Number(hit.tier),
          games: Number(hit.games) || 0,
          avgDmg: Number(hit.avgDmg) || 0,
          killsPerGame: Number(hit.killsPerGame) || 0,
        };
        break;
      }
    }
  }

  // 5판 초과 시: 킬내기 실전 기록으로만 확정 (배치표 졸업)
  if (krGames > PROVISIONAL_MAX_GAMES && krTier != null && krTier >= 1 && krTier <= 9) {
    const t9 = Math.max(1, Math.min(9, Math.round(krTier)));
    const t8 = Math.min(8, t9);
    const meta = OFFICIAL_TIER_META[t9 - 1] || OFFICIAL_TIER_META[8];
    return {
      discordName,
      steamName,
      provisional: false,
      provisionalLabel: null,
      status: "confirmed_killrace",
      killraceGames: krGames,
      tier1to8: t8,
      tier1to9: t9,
      tierLabel: meta.label,
      selectedSeason: null,
      fallbackUsed: false,
      effectiveAdr: null,
      archiveRef,
      basis: `킬내기 ${krGames}판(>5판) 실전 기록 확정`,
    };
  }

  // 경쟁전 시즌 선택 (seasonHistory 우선, 없으면 단일 rankedTier/rankedAvgDmg/rankedGames 폴백)
  const history = Array.isArray(p.seasonHistory) && p.seasonHistory.length
    ? p.seasonHistory
    : ((p.rankedTier != null || p.rankedAvgDmg != null || p.rankedAvgDamage != null)
      ? [{
        seasonId: p.rankedSeasonId || null,
        tier: p.rankedTier || null,
        bestRp: p.rankedBestRp ?? p.rankedRp ?? null,
        roundsPlayed: p.rankedGames ?? p.rankedRounds ?? 0,
        avgDamage: p.rankedAvgDmg ?? p.rankedAvgDamage ?? null,
        avgKills: p.rankedAvgKills ?? null,
      }]
      : []);

  const sel = selectPeakQualifiedSeason(history, { minGames: minRankedGames });
  if (sel.qualified) {
    const q = sel.qualified;
    const bonus = RANKED_TIER_ADR_BONUS[q.tierKey] ?? 0;
    const effectiveAdr = Math.round((q.avgDamage + bonus) * 10) / 10;
    const band = mapEffectiveAdrToBand(effectiveAdr);
    return {
      discordName,
      steamName,
      provisional: true,
      provisionalLabel: PROVISIONAL_LABEL,
      status: sel.fallbackUsed ? "placed_fallback_season" : "placed_peak_season",
      killraceGames: krGames,
      tier1to8: band.tier1to8,
      tier1to9: band.tier1to9,
      tierLabel: band.label,
      bandId: band.bandId,
      selectedSeason: {
        seasonId: q.seasonId,
        tier: q.tier,
        tierKey: q.tierKey,
        tierKo: RANKED_TIER_KO[q.tierKey] || q.tier,
        bestRp: q.bestRp,
        roundsPlayed: q.roundsPlayed,
        avgDamage: q.avgDamage,
      },
      fallbackUsed: sel.fallbackUsed,
      skippedLowSampleCount: sel.skippedLowSampleCount,
      tierAdrBonus: bonus,
      effectiveAdr,
      archiveRef,
      basis: `${RANKED_TIER_KO[q.tierKey] || q.tier}(${q.roundsPlayed}판 · 평딜 ${q.avgDamage} · 보정 ${effectiveAdr})${sel.fallbackUsed ? " [차상위 20판+ 시즌 폴백]" : ""} · 첫 5판 잠정`,
    };
  }

  // 20판 이상 경쟁전 시즌 미보유: 지난 시즌(1~8회) 참고가 있으면 참고 배치, 없으면 첫참가/기록부족(9T · 오너 확정 대기 / 1~8T 8T 또는 첫참가)
  if (archiveRef && archiveRef.tier != null) {
    const t9 = Math.max(1, Math.min(9, Math.round(archiveRef.tier)));
    const t8 = Math.min(8, t9);
    const meta = OFFICIAL_TIER_META[t9 - 1] || OFFICIAL_TIER_META[8];
    return {
      discordName,
      steamName,
      provisional: true,
      provisionalLabel: PROVISIONAL_LABEL,
      status: "placed_archive_reference",
      killraceGames: krGames,
      tier1to8: t8,
      tier1to9: t9,
      tierLabel: meta.label,
      bandId: null,
      selectedSeason: null,
      fallbackUsed: false,
      skippedLowSampleCount: sel.skippedLowSampleCount,
      effectiveAdr: null,
      archiveRef,
      basis: `경쟁전 20판+ 미보유 → 지난 시즌(1~8회) ${archiveRef.tier}T(${archiveRef.games}판/${archiveRef.avgDmg}딜) 참고 · 첫 5판 잠정`,
    };
  }

  return {
    discordName,
    steamName,
    provisional: true,
    provisionalLabel: PROVISIONAL_LABEL,
    status: "insufficient_record",
    insufficientRanked: true,
    pendingOwnerConfirmation9T: true,
    killraceGames: krGames,
    tier1to8: null, // 1~8T 체계: 첫참가(안전 7T/8T 캡)
    tier1to8Label: "첫참가",
    tier1to9: 9,    // 1~9T 체계: 9T(첫참가/기록부족 · 오너 확정 대기)
    tierLabel: "첫참가/기록부족 (9T · 오너 확인 대기)",
    bandId: "B9",
    selectedSeason: null,
    fallbackUsed: false,
    skippedLowSampleCount: sel.skippedLowSampleCount,
    effectiveAdr: null,
    archiveRef: null,
    basis: sel.reason === "under_20_games_all_seasons"
      ? `경쟁전 전 시즌 20판 미만(미달 ${sel.skippedLowSampleCount}시즌) → 첫참가/기록부족 · 첫 5판 잠정`
      : "경쟁전·킬내기 기록 없음 → 첫참가/기록부족 · 첫 5판 잠정",
  };
}

// TSV / CSV 텍스트 파싱 (45기 텟생 100명+ 시트 복붙 지원)
// 지원 열: discordName, steamName, rankedTier, rankedAvgDmg, rankedGames, rankedRp
function parseBulkText(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const splitLine = (line) => line.split(delim).map((c) => c.trim().replace(/^"|"$/g, ""));

  let startIdx = 0;
  const firstCols = splitLine(lines[0]).map((c) => c.toLowerCase());
  const isHeader = firstCols.some((c) => /디코|배그|스팀|닉|discord|steam|ign|tier|티어|평딜|adr|dmg/.test(c));
  if (isHeader) startIdx = 1;

  const out = [];
  for (let i = startIdx; i < lines.length && out.length < MAX_BATCH_PLAYERS; i++) {
    const cols = splitLine(lines[i]);
    if (!cols.length || cols.every((c) => !c)) continue;
    const discordName = cols[0] || null;
    const steamName = cols[1] || cols[0] || "";
    const rankedTier = cols[2] || null;
    const rankedAvgDmg = cols[3] != null && cols[3] !== "" ? Number(cols[3]) : null;
    const rankedGames = cols[4] != null && cols[4] !== "" ? Number(cols[4]) : null;
    const rankedRp = cols[5] != null && cols[5] !== "" ? Number(cols[5]) : null;
    out.push({
      discordName,
      steamName,
      rankedTier,
      rankedAvgDmg: Number.isFinite(rankedAvgDmg) ? rankedAvgDmg : null,
      rankedGames: Number.isFinite(rankedGames) ? rankedGames : null,
      rankedRp: Number.isFinite(rankedRp) ? rankedRp : null,
    });
  }
  return out;
}

function sanitizeTsvCell(v, { allowBareDash = false } = {}) {
  if (v == null) return "";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const raw = String(v);
  if (allowBareDash && raw === "-") return "-";
  const cleaned = raw.replace(/[\t\r\n]+/g, " ");
  return FORMULA_PREFIX_RE.test(cleaned) ? `'${cleaned}` : cleaned;
}

function buildBatchPlacementTsv(results) {
  const header = [
    "번호", "디코닉", "배그닉", "배치(1~8T)", "배치(1~9T)", "잠정여부",
    "기준시즌티어", "기준판수", "기준평딜", "보정평딜", "지난시즌(1~8회)참고", "산정근거",
  ];
  const rows = (Array.isArray(results) ? results : []).map((r, i) => [
    String(i + 1),
    r.discordName ? sanitizeTsvCell(r.discordName) : "-",
    r.steamName ? sanitizeTsvCell(r.steamName) : "-",
    sanitizeTsvCell(r.tier1to8 != null ? `${r.tier1to8}T` : (r.tier1to8Label || "첫참가")),
    sanitizeTsvCell(r.tier1to9 != null ? `${r.tier1to9}T` : "첫참가"),
    sanitizeTsvCell(r.provisional ? PROVISIONAL_LABEL : "확정"),
    r.selectedSeason ? sanitizeTsvCell(r.selectedSeason.tierKo) : "-",
    String(r.selectedSeason ? r.selectedSeason.roundsPlayed : 0),
    r.selectedSeason ? String(r.selectedSeason.avgDamage) : "-",
    r.effectiveAdr != null ? String(r.effectiveAdr) : "-",
    r.archiveRef ? sanitizeTsvCell(`${r.archiveRef.tier}T(${r.archiveRef.games}판/${r.archiveRef.avgDmg}딜)`) : "-",
    sanitizeTsvCell(r.basis || "", { allowBareDash: true }),
  ]);
  return [header, ...rows].map((row) => row.join("\t")).join("\n");
}

async function runWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

// ═══════════════ HTTP 라우트 팩토리 ═══════════════
function createPlacement({
  tiersApi = null,
  fetchRankedHistory = null,
  isAdmin = null,
  maxExternalFetch = MAX_EXTERNAL_FETCH,
  historyCacheTtlMs = HISTORY_CACHE_TTL_MS,
  historyCacheMax = HISTORY_CACHE_MAX,
  now = () => Date.now(),
  log = console,
} = {}) {
  const historyCache = new Map(); // `${platform}:${ignLow}` -> { at, hist }

  function getCachedHistory(cacheKey) {
    const entry = historyCache.get(cacheKey);
    if (!entry) return null;
    if (now() - entry.at >= historyCacheTtlMs) {
      historyCache.delete(cacheKey);
      return null;
    }
    return entry.hist;
  }

  function setCachedHistory(cacheKey, hist) {
    if (historyCache.has(cacheKey)) historyCache.delete(cacheKey);
    while (historyCache.size >= historyCacheMax) {
      const oldestKey = historyCache.keys().next().value;
      if (oldestKey === undefined) break;
      historyCache.delete(oldestKey);
    }
    historyCache.set(cacheKey, { at: now(), hist });
  }

  async function loadArchiveMap() {
    const map = new Map();
    if (!tiersApi || typeof tiersApi.readTable !== "function") return map;
    try {
      const arc = await tiersApi.readTable({ season: "archive" });
      for (const r of (arc && Array.isArray(arc.pub) ? arc.pub : [])) {
        if (!r || r.tier == null) continue;
        const entry = { tier: r.tier, games: r.games, avgDmg: r.avgDmg, killsPerGame: r.killsPerGame };
        if (r.ign) map.set(String(r.ign).toLowerCase(), entry);
        if (r.discordName) map.set(String(r.discordName).toLowerCase(), entry);
        for (const a of Array.isArray(r.aka) ? r.aka : []) map.set(String(a).toLowerCase(), entry);
      }
    } catch (_) { /* 지난 시즌 미존재 시 빈 맵 */ }
    return map;
  }

  function getTable(_req, res) {
    return res.json({
      ok: true,
      rules: {
        minRankedGames: MIN_RANKED_GAMES,
        seasonSelection: "경쟁전 20판 이상 최고 티어 시즌 선택 (미달 시 20판 이상 차상위 시즌 폴백)",
        provisionalMaxGames: PROVISIONAL_MAX_GAMES,
        provisionalRule: "킬내기 첫 5판 이하 '잠정' 표기 · 5판 초과 시 킬내기 실전 기록만으로 재산정",
        nineTierNote: "9T는 첫참가/기록부족 전용 구간 (1~8T 및 1~9T 병기 · 9T 적용 여부는 오너 최종 확정 대기)",
      },
      tierAdrBonus: RANKED_TIER_ADR_BONUS,
      calibration: CALIBRATION_SAMPLE_STATS,
      bands: PLACEMENT_BANDS,
      conversionMatrix: buildConversionMatrix(),
      updatedAt: new Date(now()).toISOString(),
    });
  }

  async function postBatch(req, res) {
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      let players = [];
      if (Array.isArray(b.players)) {
        players = b.players.slice(0, MAX_BATCH_PLAYERS);
      } else if (typeof b.text === "string" && b.text.trim()) {
        players = parseBulkText(b.text);
      } else if (typeof b.csv === "string" && b.csv.trim()) {
        players = parseBulkText(b.csv);
      } else if (typeof b.tsv === "string" && b.tsv.trim()) {
        players = parseBulkText(b.tsv);
      } else {
        return res.status(400).json({ error: { code: "empty_players", message: "players 배열 또는 text(TSV/CSV)를 넣어 주세요." } });
      }
      if (!players.length) {
        return res.status(400).json({ error: { code: "empty_players" } });
      }

      const wantFetch = b.fetchMissing === true;
      if (wantFetch) {
        if (typeof isAdmin !== "function") {
          return res.status(403).json({ error: { code: "forbidden" } });
        }
        if (!isAdmin(req)) {
          return res.status(401).json({ error: { code: "unauthorized" } });
        }
      }

      const archiveMap = await loadArchiveMap();
      const allowFetch = wantFetch && typeof fetchRankedHistory === "function";
      const fetchCap = Math.max(0, Math.min(maxExternalFetch, b.maxFetch != null ? Math.floor(Number(b.maxFetch) || 0) : maxExternalFetch));
      let externalFetchStarted = 0;
      let externalFetchFailed = 0;
      let rateLimited = false;

      const placed = await runWithConcurrency(players, SAFE_FETCH_CONCURRENCY, async (raw) => {
        let item = raw && typeof raw === "object" ? { ...raw } : { steamName: String(raw || "") };
        const platform = item.platform === "kakao" ? "kakao" : "steam";
        const hasRankedInput = (
          (Array.isArray(item.seasonHistory) && item.seasonHistory.length > 0) ||
          item.rankedAvgDmg != null ||
          item.rankedAvgDamage != null ||
          item.rankedTier != null
        );
        const ign = String(item.steamName || item.ign || item.pubgName || "").trim();
        if (!hasRankedInput && allowFetch && ign && !rateLimited) {
          const cacheKey = `${platform}:${ign.toLowerCase()}`;
          const cached = getCachedHistory(cacheKey);
          if (cached !== null) {
            item.seasonHistory = cached;
          } else if (externalFetchStarted < fetchCap) {
            externalFetchStarted += 1;
            try {
              const hist = await fetchRankedHistory({ ign, platform });
              if (Array.isArray(hist)) {
                setCachedHistory(cacheKey, hist);
                item.seasonHistory = hist;
              }
            } catch (err) {
              // 일시 장애(429/5xx/네트워크) 시 절대 빈 배열을 캐시하지 않는다
              externalFetchFailed += 1;
              const st = Number(err && (err.status || err.statusCode));
              if (st === 429 || /429|rate.?limit/i.test(String((err && err.message) || ""))) {
                rateLimited = true;
              }
            }
          }
        }
        return placePlayer(item, { archiveMap });
      });

      const counts1to8 = {};
      const counts1to9 = {};
      let provisionalCount = 0;
      let insufficientCount = 0;
      let fallbackSeasonCount = 0;
      let archiveRefCount = 0;
      for (const r of placed) {
        const k8 = r.tier1to8 != null ? `${r.tier1to8}T` : "첫참가";
        const k9 = r.tier1to9 != null ? `${r.tier1to9}T` : "첫참가";
        counts1to8[k8] = (counts1to8[k8] || 0) + 1;
        counts1to9[k9] = (counts1to9[k9] || 0) + 1;
        if (r.provisional) provisionalCount += 1;
        if (r.insufficientRanked) insufficientCount += 1;
        if (r.fallbackUsed) fallbackSeasonCount += 1;
        if (r.archiveRef) archiveRefCount += 1;
      }

      return res.json({
        ok: true,
        total: placed.length,
        summary: {
          provisionalCount,
          insufficientCount,
          fallbackSeasonCount,
          archiveRefCount,
          externalFetchCount: externalFetchStarted,
          externalFetchCap: fetchCap,
          externalFetchFailed,
          rateLimited,
          distribution1to8: counts1to8,
          distribution1to9: counts1to9,
        },
        calibration: CALIBRATION_SAMPLE_STATS,
        rows: placed,
        tsv: buildBatchPlacementTsv(placed),
        updatedAt: new Date(now()).toISOString(),
      });
    } catch (e) {
      log.warn("[killrace-placement] batch failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/placement/table", ...mw, getTable);
    app.post("/api/killrace/placement/batch", ...mw, postBatch);
  }

  return { mount, getTable, postBatch };
}

module.exports = {
  MIN_RANKED_GAMES,
  MAX_BATCH_PLAYERS,
  SAFE_FETCH_CONCURRENCY,
  MAX_EXTERNAL_FETCH,
  HISTORY_CACHE_TTL_MS,
  HISTORY_CACHE_MAX,
  RANKED_TIER_ORDER,
  RANKED_TIER_KO,
  RANKED_TIER_ADR_BONUS,
  CALIBRATION_SAMPLE_STATS,
  PLACEMENT_BANDS,
  sanitizeTsvCell,
  buildConversionMatrix,
  selectPeakQualifiedSeason,
  mapEffectiveAdrToBand,
  placePlayer,
  parseBulkText,
  buildBatchPlacementTsv,
  createPlacement,
};
