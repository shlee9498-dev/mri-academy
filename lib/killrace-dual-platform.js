"use strict";
// ═══════════════ GmI 킬내기 — 스팀·카배 듀얼계정 SSOT · PUBG kakao 집계 · 티어 분리 ═══════════════
// Item #209 (q_1797163 + q_1797165) 전용 독립 모듈 — 기존 killrace-tiers.cjs / killrace-placement.cjs 무충돌.
//
// 핵심 책임:
//   1. clan_registry 공유 기반 1인당 스팀 1개 + 카카오 1개(선택) 듀얼 계정 등록/조회 SSOT
//      - 기존 §118 multi-row (platform='steam'|'kakao') 및 추가형 컬럼(kakao_nick, kakao_account_id) 양방향 호환
//      - /등록계 · 유비서 1줄 대화(「유비서 카배 닉 등록 ○○」) · 디코 최초1회 DM · 앱/웹 모두 동일 저장소·API 사용
//   2. 스팀 · 카배 티어 완전 분리 + 카배 미기록자 3단계 임시 배치
//      - Case 1: 카배 공식 기록 1회+ → 카배 전용 티어 ({N}T)
//      - Case 2: 카배 0회 + 스팀 티어 보유(예: 무리 GmI_academyMRI) → {N}T (임시·스팀) / 좁은 칸 {N}T*
//      - Case 3: 양쪽 모두 0회 → 배치전(임시 7T) (할당 17 / 목표 14 · 기여 0 사망감점 -2)
//      - 카배 1회 🟢확정 완주 시 다음 회차부터 임시 배치 자동 해제 및 카배 전용 티어 독립 운영
//   3. PUBG API kakao/steam 샤드 자동 집계 + 봇(ai.*) 킬·딜 동일 제외 + Item #206 정본 규칙
//      - 기여 0 사망(kills===0 && damage<100)만 티어별 감점, 이탈/늦부활 -10, 큐 마감 초과 0점, 🟡잠정→🟢확정,
//        점수·벌칙만(prizePoolKrw: 0), 진 팀 벌칙 대상 자동 산출.

// 독립 순수 구현 — 외부/기존 killrace.cjs 내부 export 의존성 0 (충돌 원천 차단)

const VALID_PLATFORMS = Object.freeze(["steam", "kakao"]);
const PLATFORM_LABELS = Object.freeze({
  steam: { ko: "스팀", bracket: "[스팀]", app: "스팀" },
  kakao: { ko: "카카오", bracket: "[카카오]", app: "카카오" },
});

// 스팀/카배 분리 ops_state 키 (스팀은 기존 killrace:tiers 그대로 유지, 카배는 완전 분리)
const PLATFORM_TIER_STATE_KEYS = Object.freeze({
  steam: "killrace:tiers",
  kakao: "killrace:tiers:kakao",
});

// Part B §4-1 정본: 팀원 티어별 목표반영 할당 점수(목표×80%) & 기본 할당(100%)
const TIER_GOAL_ALLOTMENT = Object.freeze({
  1: 66,
  1.5: 57,
  2: 44,
  3: 33,
  4: 28,
  5: 23,
  6: 17,
  7: 14,
  8: 11,
  9: 8,
});

const TIER_BASE_ALLOTMENT = Object.freeze({
  1: 83,
  1.5: 71,
  2: 55,
  3: 41,
  4: 35,
  5: 29,
  6: 21,
  7: 17,
  8: 14,
  9: 10,
});

// Item #206 정본: 기여 0 사망(kills === 0 && damage < 100 && dead)만 티어별 감점
const CONTRIBUTION_ZERO_DEATH_PENALTY = Object.freeze({
  1: -5,
  1.5: -5,
  2: -4,
  3: -4,
  4: -3,
  5: -3,
  6: -2,
  7: -2,
  8: -1,
  9: -1,
  placement: -2,
});

const LEAVE_OR_LATE_REVIVE_PENALTY = -10;
const PERSONAL_QUOTA_BOOST_RATIO = 1.3; // Item #206 정본: 개인 할당 +30%
const CHICKEN_BONUS_POINTS = 8;
const PLACEMENT_DEFAULT_TIER = 7;

// 배그 닉네임 유효성 검증: 영문·숫자·_·-·. (2~40자, 금지문자/제어문자/공백/XSS·SQL 메타문자 차단)
const PUBG_NICK_RE = /^[A-Za-z0-9_.-]{2,40}$/;
const FORBIDDEN_NICK_RE = /[\s<>"'`\\/;{}()[\]|&^%$#@!~=*?,:\u0000-\u001f\u007f]/;
const DEFAULT_CLAN_SEASON = 44;

function normalizePlatform(raw, fallback = null) {
  if (raw == null || raw === "") return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === "steam" || s === "스팀" || s === "스배") return "steam";
  if (s === "kakao" || s === "카카오" || s === "카배") return "kakao";
  return null;
}

function platformLabelKo(platform, style = "app") {
  const p = normalizePlatform(platform, "steam");
  const entry = PLATFORM_LABELS[p] || PLATFORM_LABELS.steam;
  if (style === "bracket") return entry.bracket;
  if (style === "ko") return entry.ko;
  return entry.app;
}

function validatePubgNick(raw) {
  if (raw === null || raw === undefined) {
    return { ok: false, code: "empty_pubg_nick", message: "배그 닉네임을 입력해 주세요." };
  }
  if (typeof raw !== "string") {
    return { ok: false, code: "invalid_pubg_nick", message: "배그 닉네임 형식이 올바르지 않아요." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, code: "empty_pubg_nick", message: "배그 닉네임을 입력해 주세요." };
  }
  if (trimmed.length < 2 || trimmed.length > 40) {
    return { ok: false, code: "invalid_pubg_nick_length", message: "배그 닉네임은 2~40자여야 해요." };
  }
  if (FORBIDDEN_NICK_RE.test(trimmed) || !PUBG_NICK_RE.test(trimmed)) {
    return {
      ok: false,
      code: "forbidden_pubg_nick_chars",
      message: "배그 닉네임에는 영문·숫자·언더바(_)·하이픈(-)·점(.)만 사용할 수 있어요.",
    };
  }
  return { ok: true, nick: trimmed };
}

function normalizeTierNumber(raw) {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (n === 1.5) return 1.5;
  const r = Math.round(n);
  if (r >= 1 && r <= 9) return r;
  return null;
}

function tierGoalAllotmentOf(tier, { isPlacement = false } = {}) {
  if (isPlacement) return TIER_GOAL_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
  const t = normalizeTierNumber(tier);
  if (t == null) return TIER_GOAL_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
  return TIER_GOAL_ALLOTMENT[t] ?? TIER_GOAL_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
}

function tierBaseAllotmentOf(tier, { isPlacement = false } = {}) {
  if (isPlacement) return TIER_BASE_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
  const t = normalizeTierNumber(tier);
  if (t == null) return TIER_BASE_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
  return TIER_BASE_ALLOTMENT[t] ?? TIER_BASE_ALLOTMENT[PLACEMENT_DEFAULT_TIER];
}

function personalQuota30Of(tier, opts = {}) {
  const goal = tierGoalAllotmentOf(tier, opts);
  return Math.round(goal * PERSONAL_QUOTA_BOOST_RATIO);
}

function contributionZeroDeathPenaltyOf(tier, { isPlacement = false } = {}) {
  if (isPlacement) return CONTRIBUTION_ZERO_DEATH_PENALTY.placement;
  const t = normalizeTierNumber(tier);
  if (t == null) return CONTRIBUTION_ZERO_DEATH_PENALTY.placement;
  return CONTRIBUTION_ZERO_DEATH_PENALTY[t] ?? CONTRIBUTION_ZERO_DEATH_PENALTY.placement;
}

function formatTierNum(t) {
  if (t == null) return "배치전";
  return `${t}T`;
}

// ═══════════════ 스팀 · 카배 티어 분리 및 3단계 임시 배치 정본 (Part B §4-2) ═══════════════
// Case 1: 카배 공식 기록 1회+ → 카배 전용 티어({N}T)
// Case 2: 카배 기록 0회 + 스팀 티어 보유 → {N}T (임시·스팀) / 좁은 칸 {N}T*
// Case 3: 카배·스팀 모두 기록 없음 → 배치전(임시 7T) (할당 17 / 목표 14 · 감점 -2)
function resolveEffectiveTierForPlatform({
  platform = "steam",
  steamTier = null,
  kakaoTier = null,
  steamGames = 0,
  kakaoGames = 0,
  kakaoCompletedRounds = null,
  steamScore = null,
  kakaoScore = null,
} = {}) {
  const plat = normalizePlatform(platform, "steam");
  const sTier = normalizeTierNumber(steamTier);
  const kTier = normalizeTierNumber(kakaoTier);
  const kRounds = kakaoCompletedRounds != null
    ? Math.max(0, Number(kakaoCompletedRounds) || 0)
    : (kTier != null && Number(kakaoGames) > 0 ? 1 : (kTier != null ? 1 : 0));

  if (plat === "steam") {
    if (sTier != null) {
      const sGames = Math.max(0, Number(steamGames) || 0);
      const isProv = sGames > 0 && sGames <= 5;
      return {
        platform: "steam",
        tier: sTier,
        effectiveTier: sTier,
        isOfficial: !isProv,
        isPlacement: false,
        provisional: isProv,
        provisionalSource: isProv ? "steam_low_sample" : null,
        provisionalLabel: isProv ? "배치(잠정)" : null,
        tierBadge: isProv ? `${sTier}T (잠정)` : `${sTier}T`,
        shortBadge: `${sTier}T`,
        score: steamScore != null && Number.isFinite(Number(steamScore)) ? Number(steamScore) : null,
        goalAllotment: tierGoalAllotmentOf(sTier),
        baseAllotment: tierBaseAllotmentOf(sTier),
        personalQuota: personalQuota30Of(sTier),
        deathPenaltyZeroContrib: contributionZeroDeathPenaltyOf(sTier),
      };
    }
    return {
      platform: "steam",
      tier: null,
      effectiveTier: PLACEMENT_DEFAULT_TIER,
      isOfficial: false,
      isPlacement: true,
      provisional: true,
      provisionalSource: "placement_unranked",
      provisionalLabel: "배치전(임시 7T)",
      tierBadge: "배치전(임시 7T)",
      shortBadge: "배치전*",
      score: null,
      goalAllotment: tierGoalAllotmentOf(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
      baseAllotment: tierBaseAllotmentOf(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
      personalQuota: personalQuota30Of(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
      deathPenaltyZeroContrib: contributionZeroDeathPenaltyOf(null, { isPlacement: true }),
    };
  }

  // platform === "kakao"
  // Case 1: 카배 공식 기록 1회 이상 (완주) → 카배 전용 티어 독립 적용
  if (kTier != null && kRounds >= 1) {
    return {
      platform: "kakao",
      tier: kTier,
      effectiveTier: kTier,
      isOfficial: true,
      isPlacement: false,
      provisional: false,
      provisionalSource: null,
      provisionalLabel: null,
      tierBadge: `${kTier}T`,
      shortBadge: `${kTier}T`,
      score: kakaoScore != null && Number.isFinite(Number(kakaoScore)) ? Number(kakaoScore) : null,
      goalAllotment: tierGoalAllotmentOf(kTier),
      baseAllotment: tierBaseAllotmentOf(kTier),
      personalQuota: personalQuota30Of(kTier),
      deathPenaltyZeroContrib: contributionZeroDeathPenaltyOf(kTier),
    };
  }

  // Case 2: 카배 기록 0회 + 스팀 티어 보유 → 스팀 티어로 임시 배치 (1.5T 등 소수 티어 손실 없이 보존)
  if (sTier != null) {
    return {
      platform: "kakao",
      tier: null,
      effectiveTier: sTier,
      isOfficial: false,
      isPlacement: false,
      provisional: true,
      provisionalSource: "steam",
      provisionalLabel: "스팀 티어 임시배치",
      tierBadge: `${sTier}T (임시·스팀)`,
      shortBadge: `${sTier}T*`,
      score: steamScore != null && Number.isFinite(Number(steamScore)) ? Number(steamScore) : null,
      goalAllotment: tierGoalAllotmentOf(sTier),
      baseAllotment: tierBaseAllotmentOf(sTier),
      personalQuota: personalQuota30Of(sTier),
      deathPenaltyZeroContrib: contributionZeroDeathPenaltyOf(sTier),
    };
  }

  // Case 3: 카배·스팀 모두 기록 없음 → 배치전(임시 7T) (할당 17 / 목표 14 / 감점 -2)
  return {
    platform: "kakao",
    tier: null,
    effectiveTier: PLACEMENT_DEFAULT_TIER,
    isOfficial: false,
    isPlacement: true,
    provisional: true,
    provisionalSource: "placement_unranked",
    provisionalLabel: "배치전(임시 7T)",
    tierBadge: "배치전(임시 7T)",
    shortBadge: "배치전*",
    score: null,
    goalAllotment: tierGoalAllotmentOf(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
    baseAllotment: tierBaseAllotmentOf(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
    personalQuota: personalQuota30Of(PLACEMENT_DEFAULT_TIER, { isPlacement: true }),
    deathPenaltyZeroContrib: contributionZeroDeathPenaltyOf(null, { isPlacement: true }),
  };
}

// ═══════════════ 스팀 vs 카배 경기 기록 완전 분리 티어 집계 (상호 오염 0건) ═══════════════
// 각 경기 row는 반드시 platform ('steam'|'kakao') 태그로 격리되어 반대편 플랫폼 티어에 절대 섞이지 않는다.
const SUNEUNG_CUTOFFS_9 = Object.freeze([0.04, 0.11, 0.23, 0.40, 0.60, 0.77, 0.89, 0.96, 1.0]);

function assignSuneungTier(rankIndex, totalCount) {
  if (!(totalCount > 0)) return PLACEMENT_DEFAULT_TIER;
  if (totalCount === 1) return 5;
  const pct = rankIndex / totalCount;
  for (let i = 0; i < SUNEUNG_CUTOFFS_9.length; i++) {
    if (pct < SUNEUNG_CUTOFFS_9[i] - 1e-12 || i === SUNEUNG_CUTOFFS_9.length - 1) {
      return i + 1;
    }
  }
  return 9;
}

function aggregateSinglePlatformTiers(records, targetPlatform) {
  const plat = normalizePlatform(targetPlatform);
  if (!plat) throw new Error(`invalid_platform:${targetPlatform}`);
  const byPlayer = new Map();

  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r !== "object") continue;
    const rowPlat = normalizePlatform(r.platform, "steam");
    if (rowPlat !== plat) continue; // 엄격 격리: 타 플랫폼 기록 절대 배제
    if (r.excluded === true || r.void === true) continue;
    if (r.finalized === false || r.status === "provisional") continue; // 🟢확정 판만 티어 반영

    const ign = String(r.ign || r.pubgNick || r.pubg_name || "").trim();
    const discordId = r.discordId || r.discord_id ? String(r.discordId || r.discord_id).trim() : null;
    if (!ign && !discordId) continue;

    const key = discordId ? `dc:${discordId}` : `ign:${ign.toLowerCase()}`;
    if (!byPlayer.has(key)) {
      byPlayer.set(key, {
        key,
        platform: plat,
        discordId,
        discordName: r.discordName || r.discord_name || null,
        ign,
        games: 0,
        rounds: new Set(),
        kills: 0,
        damage: 0,
        botKillsExcluded: 0,
        botDmgExcluded: 0,
      });
    }
    const acc = byPlayer.get(key);
    if (!acc.ign && ign) acc.ign = ign;
    if (!acc.discordName && (r.discordName || r.discord_name)) {
      acc.discordName = r.discordName || r.discord_name;
    }
    const botKills = Math.max(0, Number(r.botKills ?? r.bot_kills) || 0);
    const botDmg = Math.max(0, Number(r.botDmg ?? r.bot_dmg) || 0);
    const humanKills = r.humanAdjusted === true
      ? Math.max(0, Number(r.kills) || 0)
      : Math.max(0, (Number(r.kills) || 0) - botKills);
    const humanDmg = r.humanAdjusted === true
      ? Math.max(0, Number(r.damage) || 0)
      : Math.max(0, (Number(r.damage) || 0) - botDmg);

    acc.games += 1;
    acc.kills += humanKills;
    acc.damage += humanDmg;
    acc.botKillsExcluded += botKills;
    acc.botDmgExcluded += botDmg;
    if (r.eventId != null || r.event_id != null || r.roundId != null) {
      acc.rounds.add(String(r.eventId ?? r.event_id ?? r.roundId));
    } else {
      acc.rounds.add("round:1");
    }
  }

  const list = [...byPlayer.values()].map((p) => {
    const kpg = p.games > 0 ? p.kills / p.games : 0;
    const dpg = p.games > 0 ? p.damage / p.games : 0;
    const personalScore = Math.round((kpg + dpg / 100) * 100) / 100;
    return {
      platform: plat,
      discordId: p.discordId,
      discordName: p.discordName,
      ign: p.ign,
      games: p.games,
      completedRounds: p.rounds.size,
      kills: p.kills,
      damage: Math.round(p.damage),
      killsPerGame: Math.round(kpg * 100) / 100,
      avgDmg: Math.round(dpg),
      personalScore,
      botKillsExcluded: p.botKillsExcluded,
      botDmgExcluded: Math.round(p.botDmgExcluded),
    };
  });

  list.sort((a, b) => b.personalScore - a.personalScore || b.games - a.games || a.ign.localeCompare(b.ign));
  const total = list.length;
  const rows = list.map((p, idx) => {
    const tier = assignSuneungTier(idx, total);
    return {
      ...p,
      rank: idx + 1,
      tier,
      provisional: p.completedRounds < 1,
    };
  });

  const byIgn = Object.create(null);
  const byDiscordId = Object.create(null);
  for (const row of rows) {
    if (row.ign) byIgn[row.ign.toLowerCase()] = row;
    if (row.discordId) byDiscordId[String(row.discordId)] = row;
  }

  return { platform: plat, count: rows.length, rows, byIgn, byDiscordId };
}

function computePlatformSeparatedTiers(allRecords) {
  const records = Array.isArray(allRecords) ? allRecords : [];
  const steam = aggregateSinglePlatformTiers(records, "steam");
  const kakao = aggregateSinglePlatformTiers(records, "kakao");
  return { steam, kakao };
}

// ═══════════════ clan_registry 공유 듀얼 계정 SSOT 서비스 ═══════════════
// 기존 §118 multi-row (platform='steam'|'kakao') + 추가형 컬럼(kakao_nick, kakao_account_id) 동시 호환.
function extractDualAccountsFromRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const sorted = list.slice().sort((a, b) => {
    const sDiff = (Number(b && b.season) || 0) - (Number(a && a.season) || 0);
    if (sDiff !== 0) return sDiff;
    const tA = Date.parse((a && (a.updated_at || a.verified_at || a.created_at)) || "") || 0;
    const tB = Date.parse((b && (b.updated_at || b.verified_at || b.created_at)) || "") || 0;
    return tB - tA || (Number(b && b.id) || 0) - (Number(a && a.id) || 0);
  });

  let steamRow = null;
  let kakaoRow = null;
  let kakaoColFallback = null;
  let discordName = null;

  for (const r of sorted) {
    if (!r || typeof r !== "object") continue;
    if (!discordName && r.discord_name) discordName = String(r.discord_name).trim();
    const p = normalizePlatform(r.platform, "steam");
    if (p === "steam" && !steamRow && r.pubg_name) {
      steamRow = r;
    } else if (p === "kakao" && !kakaoRow && r.pubg_name) {
      kakaoRow = r;
    }
    if (!kakaoColFallback && r.kakao_nick && String(r.kakao_nick).trim()) {
      kakaoColFallback = {
        pubg_name: String(r.kakao_nick).trim(),
        account_id: r.kakao_account_id ? String(r.kakao_account_id).trim() : null,
        verified_at: r.kakao_verified_at || r.updated_at || null,
        row: r,
      };
    }
  }

  return {
    discordName,
    steamNick: steamRow ? String(steamRow.pubg_name).trim() : null,
    steamAccountId: steamRow && steamRow.account_id ? String(steamRow.account_id).trim() : null,
    steamRow,
    kakaoNick: kakaoRow
      ? String(kakaoRow.pubg_name).trim()
      : (kakaoColFallback ? kakaoColFallback.pubg_name : null),
    kakaoAccountId: kakaoRow && kakaoRow.account_id
      ? String(kakaoRow.account_id).trim()
      : (kakaoColFallback ? kakaoColFallback.account_id : null),
    kakaoRow,
    kakaoFromColumn: !kakaoRow && !!kakaoColFallback,
  };
}

function isMissingColumnError(err) {
  const text = `${(err && err.body) || ""} ${(err && err.message) || ""}`;
  return /column .* does not exist|could not find .* column|PGRST204/i.test(text);
}

function isLegacyUniqueError(err) {
  const text = `${(err && err.body) || ""} ${(err && err.message) || ""}`;
  return /clan_registry_discord_id_season_key|duplicate key/i.test(text);
}

function createDualAccountService({
  sbSelect = null,
  sbInsert = null,
  sbPatch = null,
  opsGet = null,
  opsSet = null,
  lookupSteamTier = null,
  lookupKakaoTier = null,
  findPlayer = null,
  seasonOf = () => DEFAULT_CLAN_SEASON,
  now = () => new Date().toISOString(),
  log = console,
} = {}) {
  const FALLBACK_STATE_KEY = "killrace:player_accounts_fallback";

  async function selectRegistryRows(discordId) {
    if (typeof sbSelect !== "function") return [];
    const enc = encodeURIComponent(String(discordId));
    try {
      const rows = await sbSelect(
        "clan_registry",
        `select=id,discord_id,discord_name,platform,pubg_name,account_id,season,kakao_nick,kakao_account_id,kakao_verified_at,verified_at,updated_at&discord_id=eq.${enc}&order=season.desc,id.desc`
      );
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      if (isMissingColumnError(e)) {
        // 추가형 DDL(kakao_nick) 적용 전 운영 DB 무중단 하위호환 조회
        const rows = await sbSelect(
          "clan_registry",
          `select=id,discord_id,discord_name,platform,pubg_name,account_id,season,verified_at,updated_at&discord_id=eq.${enc}&order=season.desc,id.desc`
        );
        return Array.isArray(rows) ? rows : [];
      }
      throw e;
    }
  }

  async function loadFallbackMap() {
    if (typeof opsGet !== "function") return {};
    const v = await opsGet(FALLBACK_STATE_KEY).catch(() => null);
    return v && typeof v === "object" && v.users && typeof v.users === "object" ? v.users : {};
  }

  async function saveFallbackUser(discordId, patch) {
    if (typeof opsSet !== "function") return;
    const users = await loadFallbackMap();
    const uid = String(discordId);
    users[uid] = { ...(users[uid] || {}), ...patch, updatedAt: now() };
    await opsSet(FALLBACK_STATE_KEY, { v: 1, users });
  }

  async function resolvePlatformTierInfo(platform, { discordId, nick, accountId }) {
    const plat = normalizePlatform(platform, "steam");
    if (plat === "steam" && typeof lookupSteamTier === "function") {
      try {
        const hit = await lookupSteamTier({ discordId, ign: nick, accountId });
        if (hit && hit.tier != null) {
          return {
            tier: normalizeTierNumber(hit.tier),
            games: Number(hit.games) || 0,
            completedRounds: Number(hit.completedRounds ?? (hit.games > 0 ? 1 : 0)) || 0,
            score: hit.personalScore ?? hit.finalScore ?? null,
          };
        }
      } catch (_) { /* non-blocking */ }
    }
    if (plat === "kakao" && typeof lookupKakaoTier === "function") {
      try {
        const hit = await lookupKakaoTier({ discordId, ign: nick, accountId });
        if (hit && hit.tier != null) {
          return {
            tier: normalizeTierNumber(hit.tier),
            games: Number(hit.games) || 0,
            completedRounds: Number(hit.completedRounds ?? (hit.games > 0 ? 1 : 0)) || 0,
            score: hit.personalScore ?? hit.finalScore ?? null,
          };
        }
      } catch (_) { /* non-blocking */ }
    }
    // ops_state 'killrace:tiers:kakao' 또는 'killrace:tiers' 직접 폴백
    if (typeof opsGet === "function") {
      const stateKey = PLATFORM_TIER_STATE_KEYS[plat];
      const st = await opsGet(stateKey).catch(() => null);
      if (st && typeof st === "object") {
        const byDc = st.byDiscordId && discordId ? st.byDiscordId[String(discordId)] : null;
        const byIgn = nick
          ? ((st.byIgn && st.byIgn[nick.toLowerCase()]) || (st.list && st.list[nick.toLowerCase()]))
          : null;
        const hit = byDc || byIgn || null;
        if (hit && hit.tier != null) {
          return {
            tier: normalizeTierNumber(hit.tier),
            games: Number(hit.games) || 0,
            completedRounds: Number(hit.completedRounds ?? (Number(hit.games) > 0 ? 1 : 0)) || 0,
            score: hit.personalScore ?? hit.finalScore ?? null,
          };
        }
      }
    }
    return { tier: null, games: 0, completedRounds: 0, score: null };
  }

  async function getPlayerAccounts(discordId) {
    const uid = String(discordId || "").trim();
    if (!uid) {
      return { ok: false, code: "bad_discord_id", message: "discordId가 필요해요." };
    }
    const rows = await selectRegistryRows(uid);
    const extracted = extractDualAccountsFromRows(rows);

    let steamNick = extracted.steamNick;
    let kakaoNick = extracted.kakaoNick;
    let steamAccountId = extracted.steamAccountId;
    let kakaoAccountId = extracted.kakaoAccountId;
    let discordName = extracted.discordName;

    if (!steamNick || !kakaoNick) {
      const fb = (await loadFallbackMap())[uid];
      if (fb) {
        if (!steamNick && fb.steamNick) steamNick = fb.steamNick;
        if (!kakaoNick && fb.kakaoNick) kakaoNick = fb.kakaoNick;
        if (!steamAccountId && fb.steamAccountId) steamAccountId = fb.steamAccountId;
        if (!kakaoAccountId && fb.kakaoAccountId) kakaoAccountId = fb.kakaoAccountId;
        if (!discordName && fb.discordName) discordName = fb.discordName;
      }
    }

    const [steamTierInfo, kakaoTierInfo] = await Promise.all([
      resolvePlatformTierInfo("steam", { discordId: uid, nick: steamNick, accountId: steamAccountId }),
      resolvePlatformTierInfo("kakao", { discordId: uid, nick: kakaoNick, accountId: kakaoAccountId }),
    ]);

    const steamResolved = resolveEffectiveTierForPlatform({
      platform: "steam",
      steamTier: steamTierInfo.tier,
      steamGames: steamTierInfo.games,
      steamScore: steamTierInfo.score,
    });
    const kakaoResolved = resolveEffectiveTierForPlatform({
      platform: "kakao",
      steamTier: steamTierInfo.tier,
      kakaoTier: kakaoTierInfo.tier,
      kakaoGames: kakaoTierInfo.games,
      kakaoCompletedRounds: kakaoTierInfo.completedRounds,
      steamScore: steamTierInfo.score,
      kakaoScore: kakaoTierInfo.score,
    });

    return {
      ok: true,
      discordId: uid,
      discordName: discordName || null,
      steamNick: steamNick || null,
      kakaoNick: kakaoNick || null,
      steamTier: steamTierInfo.tier,
      kakaoTier: kakaoTierInfo.tier,
      effectiveSteamTier: steamResolved.effectiveTier,
      effectiveKakaoTier: kakaoResolved.effectiveTier,
      kakaoProvisional: kakaoResolved.provisional,
      kakaoProvisionalSource: kakaoResolved.provisionalSource,
      kakaoProvisionalLabel: kakaoResolved.provisionalLabel,
      steamTierBadge: steamResolved.tierBadge,
      kakaoTierBadge: kakaoResolved.tierBadge,
      kakaoShortBadge: kakaoResolved.shortBadge,
      steamScore: steamTierInfo.score,
      kakaoScore: kakaoTierInfo.score,
    };
  }

  async function registerPlayerAccount({
    discordId,
    platform,
    pubgNick,
    discordName = null,
    accountId = null,
    verifyPubg = false,
  } = {}) {
    const uid = String(discordId || "").trim();
    if (!uid) {
      return { ok: false, status: 400, code: "bad_discord_id", message: "discordId가 필요해요." };
    }
    const plat = normalizePlatform(platform);
    if (!plat) {
      return {
        ok: false,
        status: 400,
        code: "bad_platform",
        message: "플랫폼은 스팀(steam) 또는 카카오(kakao) 중 하나여야 해요.",
      };
    }
    const vNick = validatePubgNick(pubgNick);
    if (!vNick.ok) {
      return { ok: false, status: 400, code: vNick.code, message: vNick.message };
    }

    let resolvedNick = vNick.nick;
    let resolvedAccountId = accountId ? String(accountId).trim() : null;
    if (verifyPubg) {
      if (typeof findPlayer !== "function") {
        return {
          ok: false,
          status: 503,
          code: "pubg_verify_unavailable",
          retryable: true,
          platform: plat,
          message: "PUBG 닉네임 확인 기능이 현재 비활성화되어 있어요. 잠시 후 다시 시도해 주세요.",
        };
      }
      try {
        const found = await findPlayer(plat, resolvedNick);
        if (!found) {
          return {
            ok: false,
            status: 404,
            code: "pubg_player_not_found",
            platform: plat,
            message: `⚠️ **${resolvedNick}** 닉네임을 PUBG ${platformLabelKo(plat, "ko")} 서버에서 찾지 못했어요. 대소문자·띄어쓰기를 확인해서 다시 보내 주세요.`,
          };
        }
        if (found.attributes && found.attributes.name) resolvedNick = String(found.attributes.name).trim();
        if (found.id) resolvedAccountId = String(found.id).trim();
      } catch (e) {
        const statusNum = Number(e && (e.status || e.statusCode));
        const errMsg = String((e && e.message) || e || "");
        log.warn("[killrace-dual-platform] pubg_verify_failed", `status=${statusNum || "err"}`, errMsg.slice(0, 80));
        if (statusNum === 404 || /not[_\s-]?found|\b404\b/i.test(errMsg)) {
          return {
            ok: false,
            status: 404,
            code: "pubg_player_not_found",
            platform: plat,
            message: `⚠️ **${resolvedNick}** 닉네임을 PUBG ${platformLabelKo(plat, "ko")} 서버에서 찾지 못했어요. 대소문자·띄어쓰기를 확인해서 다시 보내 주세요.`,
          };
        }
        if (statusNum === 400) {
          return {
            ok: false,
            status: 400,
            code: "bad_pubg_nick",
            platform: plat,
            message: "배그 닉네임 형식이 올바르지 않아요.",
          };
        }
        // 429 레이트리밋 · 5xx · 네트워크 타임아웃 등 일시 오류도 fail-open 금지(명시적 503 retryable 반환)
        return {
          ok: false,
          status: 503,
          code: statusNum === 429 || /rate.?limit|\b429\b/i.test(errMsg) ? "pubg_rate_limited" : "pubg_verify_temporary_error",
          retryable: true,
          platform: plat,
          message: "PUBG 서버 응답이 일시적으로 지연되고 있어요. 잠시 후 다시 시도해 주세요.",
        };
      }
    }

    const nowIso = now();
    const season = Number(seasonOf()) || DEFAULT_CLAN_SEASON;
    const cleanDcName = discordName ? String(discordName).trim().slice(0, 40) : null;
    const existingRows = await selectRegistryRows(uid);
    const extracted = extractDualAccountsFromRows(existingRows);
    const prevNick = plat === "kakao" ? extracted.kakaoNick : extracted.steamNick;
    const targetRow = plat === "kakao" ? extracted.kakaoRow : extracted.steamRow;
    let action = targetRow ? "updated" : "created";
    let persistedToDb = false;

    if (typeof sbPatch === "function" && typeof sbInsert === "function") {
      const encUid = encodeURIComponent(uid);
      if (targetRow && targetRow.id != null) {
        const patch = {
          pubg_name: resolvedNick,
          updated_at: nowIso,
          verified_at: nowIso,
          ...(resolvedAccountId ? { account_id: resolvedAccountId } : {}),
          ...(cleanDcName ? { discord_name: cleanDcName } : {}),
        };
        await sbPatch("clan_registry", `id=eq.${Number(targetRow.id)}&discord_id=eq.${encUid}`, patch);
        persistedToDb = true;
      } else {
        const insertPayload = {
          discord_id: uid,
          platform: plat,
          pubg_name: resolvedNick,
          season,
          verified_at: nowIso,
          updated_at: nowIso,
          ...(resolvedAccountId ? { account_id: resolvedAccountId } : {}),
          ...(cleanDcName ? { discord_name: cleanDcName } : {}),
        };
        try {
          await sbInsert("clan_registry", insertPayload);
          persistedToDb = true;
        } catch (err) {
          if (plat === "kakao" && extracted.steamRow && extracted.steamRow.id != null && isLegacyUniqueError(err)) {
            // 레거시 1행 제약 환경 폴백: 스팀 행의 kakao_nick 추가형 컬럼에 기록
            try {
              await sbPatch(
                "clan_registry",
                `id=eq.${Number(extracted.steamRow.id)}&discord_id=eq.${encUid}`,
                {
                  kakao_nick: resolvedNick,
                  ...(resolvedAccountId ? { kakao_account_id: resolvedAccountId } : {}),
                  kakao_verified_at: nowIso,
                  updated_at: nowIso,
                }
              );
              persistedToDb = true;
            } catch (colErr) {
              if (!isMissingColumnError(colErr)) throw colErr;
            }
          } else {
            throw err;
          }
        }
      }

      // 카카오 등록 시 스팀 행의 추가형 kakao_nick 컬럼도 동기화(DDL 미적용 환경이면 무해 무시)
      if (plat === "kakao" && extracted.steamRow && extracted.steamRow.id != null) {
        try {
          await sbPatch(
            "clan_registry",
            `id=eq.${Number(extracted.steamRow.id)}&discord_id=eq.${encUid}`,
            {
              kakao_nick: resolvedNick,
              ...(resolvedAccountId ? { kakao_account_id: resolvedAccountId } : {}),
              kakao_verified_at: nowIso,
            }
          );
        } catch (e) {
          if (!isMissingColumnError(e)) {
            log.warn("[killrace-dual-platform] kakao_col_mirror_skip", String((e && e.message) || e).slice(0, 60));
          }
        }
      }

      // SCD-2 이력 기록(비차단)
      try {
        await sbInsert("registry_history", {
          discord_id: uid,
          season,
          platform: plat,
          pubg_name: resolvedNick,
          account_id: resolvedAccountId,
          valid_from: nowIso,
          note: prevNick ? `듀얼계정 변경(${plat})` : `듀얼계정 등록(${plat})`,
        });
      } catch (_) { /* registry_history 미존재 시 무시 */ }
    }

    if (!persistedToDb) {
      await saveFallbackUser(uid, {
        ...(plat === "steam" ? { steamNick: resolvedNick, steamAccountId: resolvedAccountId } : {}),
        ...(plat === "kakao" ? { kakaoNick: resolvedNick, kakaoAccountId: resolvedAccountId } : {}),
        ...(cleanDcName ? { discordName: cleanDcName } : {}),
      });
    }

    const accounts = await getPlayerAccounts(uid);
    return {
      ...accounts,
      ok: true,
      action,
      platform: plat,
      pubgNick: resolvedNick,
      previousNick: prevNick && prevNick.toLowerCase() !== resolvedNick.toLowerCase() ? prevNick : null,
      persistedToDb,
    };
  }

  return {
    getPlayerAccounts,
    registerPlayerAccount,
  };
}

// ═══════════════ PUBG API 스팀/카카오 샤드 자동 집계 + 봇(ai.*) 킬·딜 제외 ═══════════════
// Item #206 정본:
//   - 기여 0 사망(kills === 0 && damage < 100 && dead === true)만 티어별 감점
//   - 이탈/늦부활: -10 고정
//   - 큐 마감 이후 매치 시작: excluded: true, excludeReason: 'time_exceeded', statusLabel: '시간 초과 · 0점', score: 0
//   - 상금 0원 (prizePoolKrw: 0), 점수·달성률·진 팀 벌칙 대상만 자동 산출
//   - 봇(ai.*) 킬·딜 제외를 steam 및 kakao 샤드 동일 적용

function isBotAccountId(accountId) {
  return typeof accountId === "string" && accountId.startsWith("ai.");
}

function extractBotStatsFromTelemetryEvents(events, accountIds) {
  const want = new Set(Array.isArray(accountIds) ? accountIds : []);
  const players = {};
  for (const a of want) players[a] = { botKills: 0, botDmg: 0 };

  for (const raw of Array.isArray(events) ? events : []) {
    if (!raw) continue;
    let ev = raw;
    if (typeof raw === "string") {
      try { ev = JSON.parse(raw); } catch (_) { continue; }
    }
    if (!ev || typeof ev !== "object") continue;
    if (ev._T === "LogPlayerKillV2") {
      const victimId = ev.victim && ev.victim.accountId;
      const killerId = (ev.killer && ev.killer.accountId) || (ev.finisher && ev.finisher.accountId);
      if (want.has(killerId) && isBotAccountId(victimId)) {
        players[killerId].botKills += 1;
      }
    } else if (ev._T === "LogPlayerTakeDamage") {
      const attackerId = ev.attacker && ev.attacker.accountId;
      const victimId = ev.victim && ev.victim.accountId;
      const dmg = Number(ev.damage) || 0;
      if (want.has(attackerId) && isBotAccountId(victimId) && dmg > 0) {
        players[attackerId].botDmg += dmg;
      }
    }
  }
  return { players };
}

function scoreMatchItem206({
  members = [],
  winPlace = 0,
  leave = false,
  lateRevive = false,
  startedAtMs = null,
  queueCutoffMs = null,
  boost = 1,
} = {}) {
  // 큐 마감 이후 시작한 매치는 시간 초과 · 0점
  if (
    Number.isFinite(startedAtMs)
    && Number.isFinite(queueCutoffMs)
    && startedAtMs > queueCutoffMs
  ) {
    return {
      excluded: true,
      excludeReason: "time_exceeded",
      statusLabel: "시간 초과 · 0점",
      kills: 0,
      damage: 0,
      dmgPts: 0,
      chicken: 0,
      penalty: 0,
      score: 0,
      botKillsExcluded: 0,
      botDmgExcluded: 0,
      memberBreakdown: [],
    };
  }

  let totalKills = 0;
  let totalDmg = 0;
  let totalPenalty = 0;
  let botKillsExcluded = 0;
  let botDmgExcluded = 0;
  const memberBreakdown = [];

  for (const m of Array.isArray(members) ? members : []) {
    if (!m || isBotAccountId(m.accountId || m.playerId)) continue;
    const rawKills = Math.max(0, Number(m.kills) || 0);
    const rawDmg = Math.max(0, Number(m.damage ?? m.damageDealt) || 0);
    const bKills = Math.max(0, Number(m.botKills) || 0);
    const bDmg = Math.max(0, Number(m.botDmg) || 0);
    const humanKills = m.humanAdjusted === true ? rawKills : Math.max(0, rawKills - bKills);
    const humanDmg = m.humanAdjusted === true ? rawDmg : Math.max(0, rawDmg - bDmg);
    const dead = m.dead === true || (m.deathType != null && m.deathType !== "" && m.deathType !== "alive");

    // Item #206 정본: 기여 0 사망(인간 킬 === 0 && 인간 딜 < 100 && 사망)만 티어별 감점
    const zeroContribDeath = dead && humanKills === 0 && humanDmg < 100;
    const penalty = zeroContribDeath
      ? contributionZeroDeathPenaltyOf(m.effectiveTier ?? m.tier, { isPlacement: m.isPlacement === true })
      : 0;

    totalKills += humanKills;
    totalDmg += humanDmg;
    totalPenalty += penalty; // 음수값(-5 ~ -1)
    botKillsExcluded += bKills;
    botDmgExcluded += bDmg;

    memberBreakdown.push({
      ign: String(m.ign || ""),
      discordName: m.discordName || null,
      accountId: m.accountId || null,
      effectiveTier: normalizeTierNumber(m.effectiveTier ?? m.tier),
      humanKills,
      humanDamage: Math.round(humanDmg),
      botKillsExcluded: bKills,
      botDmgExcluded: Math.round(bDmg),
      dead,
      zeroContribDeath,
      deathPenalty: penalty,
    });
  }

  const dmgPts = Math.floor(totalDmg / 100 + 1e-9);
  const chicken = Number(winPlace) === 1 ? CHICKEN_BONUS_POINTS : 0;
  const base = totalKills + dmgPts + chicken + totalPenalty; // totalPenalty is <= 0
  const outPenalty = leave || lateRevive;
  let score = outPenalty ? LEAVE_OR_LATE_REVIVE_PENALTY : base;
  if (!outPenalty && Number(boost) > 1) {
    const v = score * Number(boost);
    score = (v >= 0 ? Math.ceil(v - 1e-9) : Math.floor(v + 1e-9)) || 0;
  }

  return {
    excluded: false,
    excludeReason: null,
    statusLabel: outPenalty ? (leave ? "이탈(-10)" : "늦부활(-10)") : "정상 인정",
    kills: totalKills,
    damage: Math.round(totalDmg),
    dmgPts,
    chicken,
    penalty: totalPenalty,
    base,
    score,
    botKillsExcluded,
    botDmgExcluded: Math.round(botDmgExcluded),
    memberBreakdown,
  };
}

// 스팀/카카오 샤드 자동 집계 (PUBG API 주입형 — 네트워크 없는 로컬 단위/통합 테스트 100% 가능)
async function aggregatePlatformEvent({
  platform = "steam",
  teams = [],
  windowStartMs,
  windowEndMs,
  queueCutoffMs = null,
  excludeBots = true,
  pubgLookupPlayers,
  pubgFetchMatch,
  fetchTelemetry = null,
  nowMs = Date.now(),
} = {}) {
  const shard = normalizePlatform(platform);
  if (!shard) throw new Error(`invalid_platform:${platform}`);
  const effectiveCutoffMs = Number.isFinite(queueCutoffMs) ? queueCutoffMs : windowEndMs;
  const shardRequests = [];

  // 1) 팀원 계정 조회 (/shards/{steam|kakao}/players)
  const playerMapByNick = new Map();
  const allNicks = [];
  for (const t of Array.isArray(teams) ? teams : []) {
    for (const m of Array.isArray(t.members) ? t.members : []) {
      const nick = String(m.pubgNick || m.ign || "").trim();
      if (nick) allNicks.push(nick);
    }
  }
  const uniqueNicks = [...new Set(allNicks)];
  if (typeof pubgLookupPlayers === "function" && uniqueNicks.length) {
    shardRequests.push({ shard, endpoint: `/shards/${shard}/players`, count: uniqueNicks.length });
    const found = await pubgLookupPlayers(shard, uniqueNicks);
    for (const p of Array.isArray(found) ? found : []) {
      const name = (p && p.attributes && p.attributes.name) || (p && p.name) || "";
      if (!name) continue;
      const matches = (p && p.relationships && p.relationships.matches && p.relationships.matches.data) || p.matchIds || [];
      playerMapByNick.set(String(name).toLowerCase(), {
        accountId: String(p.id || p.accountId || ""),
        ign: String(name),
        matchIds: matches.map((x) => (typeof x === "string" ? x : x.id)).filter(Boolean),
      });
    }
  }

  // 2) 팀별 공통 매치 조회 (/shards/{steam|kakao}/matches/{id}) + 봇 킬·딜 제외 집계
  const matchCache = new Map();
  async function loadMatch(matchId) {
    if (!matchCache.has(matchId)) {
      shardRequests.push({ shard, endpoint: `/shards/${shard}/matches/${matchId}` });
      matchCache.set(matchId, await pubgFetchMatch(shard, matchId));
    }
    return matchCache.get(matchId);
  }

  const teamResults = [];
  for (const t of Array.isArray(teams) ? teams : []) {
    const members = (Array.isArray(t.members) ? t.members : []).map((m) => {
      const nick = String(m.pubgNick || m.ign || "").trim();
      const hit = playerMapByNick.get(nick.toLowerCase()) || null;
      return {
        ...m,
        ign: (hit && hit.ign) || nick,
        accountId: m.accountId || (hit && hit.accountId) || null,
        matchIds: (hit && hit.matchIds) || m.matchIds || [],
      };
    });

    // 팀원 2명 이상이 공유하는 매치 후보 추출
    const countByMatch = new Map();
    for (const m of members) {
      for (const mid of new Set(m.matchIds)) {
        countByMatch.set(mid, (countByMatch.get(mid) || 0) + 1);
      }
    }
    const minShare = Math.max(2, members.length - 1);
    const candidateIds = [...countByMatch.entries()]
      .filter(([, cnt]) => cnt >= minShare)
      .map(([mid]) => mid);

    const teamMatches = [];
    let totalScore = 0;
    let totalKills = 0;
    let totalDamage = 0;
    let totalChickens = 0;
    let totalBotKillsExcluded = 0;
    let totalBotDmgExcluded = 0;

    for (const mid of candidateIds) {
      const m = await loadMatch(mid);
      if (!m) continue;
      const startedAtMs = Number.isFinite(m.createdAtMs) ? m.createdAtMs : Date.parse(m.createdAt);
      if (!Number.isFinite(startedAtMs) || startedAtMs < windowStartMs) continue;

      // 매치 참가자 추출 (ai.* 봇 참가자 자체 제거)
      const partsByAcc = new Map();
      for (const p of Object.values(m.parts || {})) {
        if (!p || !p.accountId || isBotAccountId(p.accountId)) continue;
        partsByAcc.set(p.accountId, p);
      }
      const present = members.filter((x) => x.accountId && partsByAcc.has(x.accountId));
      if (present.length < members.length) continue;

      let telStats = null;
      if (excludeBots) {
        if (Array.isArray(m.telemetryEvents)) {
          telStats = extractBotStatsFromTelemetryEvents(m.telemetryEvents, present.map((x) => x.accountId));
        } else if (m.telemetryUrl && typeof fetchTelemetry === "function") {
          telStats = await fetchTelemetry(m.telemetryUrl, present.map((x) => x.accountId));
        }
      }

      const matchMembers = present.map((x) => {
        const p = partsByAcc.get(x.accountId);
        const tp = telStats && telStats.players && telStats.players[x.accountId];
        return {
          ign: x.ign,
          discordName: x.discordName || null,
          accountId: x.accountId,
          effectiveTier: x.effectiveTier ?? x.tier,
          isPlacement: x.isPlacement === true,
          kills: Number(p.kills) || 0,
          damage: Number(p.damageDealt ?? p.damage) || 0,
          botKills: excludeBots && tp ? Number(tp.botKills) || 0 : 0,
          botDmg: excludeBots && tp ? Number(tp.botDmg) || 0 : 0,
          deathType: p.deathType || "alive",
          dead: p.deathType !== "alive",
        };
      });

      const winPlace = Math.max(0, ...present.map((x) => Number(partsByAcc.get(x.accountId).winPlace) || 0));
      const scored = scoreMatchItem206({
        members: matchMembers,
        winPlace,
        leave: m.leave === true,
        lateRevive: m.lateRevive === true,
        startedAtMs,
        queueCutoffMs: effectiveCutoffMs,
      });

      teamMatches.push({
        matchId: mid,
        platform: shard,
        map: m.mapName || m.map || null,
        startedAt: new Date(startedAtMs).toISOString(),
        winPlace,
        statusBadge: "🟢확정",
        provisional: false,
        ...scored,
      });

      if (!scored.excluded) {
        totalScore += scored.score;
        totalKills += scored.kills;
        totalDamage += scored.damage;
        if (winPlace === 1) totalChickens += 1;
        totalBotKillsExcluded += scored.botKillsExcluded;
        totalBotDmgExcluded += scored.botDmgExcluded;
      }
    }

    const goal = Number(t.goalScore ?? t.goal)
      || members.reduce((s, m) => s + tierGoalAllotmentOf(m.effectiveTier ?? m.tier, { isPlacement: m.isPlacement === true }), 0);
    const attainmentPct = goal > 0 ? Math.round((totalScore / goal) * 1000) / 10 : 0;

    teamResults.push({
      teamIndex: t.teamIndex || null,
      teamName: t.teamName || t.name || "",
      captainName: t.captainName || null,
      platform: shard,
      goalScore: goal,
      totalScore,
      attainmentPct,
      validGames: teamMatches.filter((x) => !x.excluded).length,
      excludedGames: teamMatches.filter((x) => x.excluded).length,
      kills: totalKills,
      damage: totalDamage,
      chickens: totalChickens,
      botKillsExcluded: totalBotKillsExcluded,
      botDmgExcluded: totalBotDmgExcluded,
      members: members.map((m) => ({
        ign: m.ign,
        discordName: m.discordName || null,
        effectiveTier: m.effectiveTier ?? m.tier ?? null,
      })),
      matches: teamMatches,
    });
  }

  // 달성률(attainmentPct) → 총점 → 총킬 → 치킨 순 정렬
  teamResults.sort(
    (a, b) =>
      b.attainmentPct - a.attainmentPct
      || b.totalScore - a.totalScore
      || b.kills - a.kills
      || b.chickens - a.chickens
      || String(a.teamName).localeCompare(String(b.teamName))
  );
  teamResults.forEach((t, idx) => { t.rank = idx + 1; });

  // 진 팀(최하위 팀) 벌칙 대상 자동 산출 (상금/돈 0원)
  const losingTeams = teamResults.length >= 2
    ? [teamResults[teamResults.length - 1]]
    : [];
  const penaltyTargets = losingTeams.flatMap((t) =>
    t.members.map((m) => ({
      teamName: t.teamName,
      discordName: m.discordName || m.ign,
      ign: m.ign,
      platform: shard,
    }))
  );

  return {
    ok: true,
    platform: shard,
    platformLabel: platformLabelKo(shard, "bracket"),
    status: "confirmed",
    statusBadge: "🟢확정",
    provisional: false,
    prizePoolKrw: 0,
    excludeBots: !!excludeBots,
    shardRequests,
    standings: teamResults,
    losingTeams: losingTeams.map((t) => ({
      teamName: t.teamName,
      rank: t.rank,
      totalScore: t.totalScore,
      goalScore: t.goalScore,
      attainmentPct: t.attainmentPct,
      members: t.members.map((m) => m.discordName || m.ign),
    })),
    penaltyTargets,
    finalizedAt: new Date(nowMs).toISOString(),
  };
}

module.exports = {
  VALID_PLATFORMS,
  PLATFORM_LABELS,
  PLATFORM_TIER_STATE_KEYS,
  TIER_GOAL_ALLOTMENT,
  TIER_BASE_ALLOTMENT,
  CONTRIBUTION_ZERO_DEATH_PENALTY,
  LEAVE_OR_LATE_REVIVE_PENALTY,
  PERSONAL_QUOTA_BOOST_RATIO,
  CHICKEN_BONUS_POINTS,
  PLACEMENT_DEFAULT_TIER,
  PUBG_NICK_RE,
  DEFAULT_CLAN_SEASON,
  normalizePlatform,
  platformLabelKo,
  validatePubgNick,
  normalizeTierNumber,
  tierGoalAllotmentOf,
  tierBaseAllotmentOf,
  personalQuota30Of,
  contributionZeroDeathPenaltyOf,
  formatTierNum,
  resolveEffectiveTierForPlatform,
  aggregateSinglePlatformTiers,
  computePlatformSeparatedTiers,
  extractDualAccountsFromRows,
  createDualAccountService,
  isBotAccountId,
  extractBotStatsFromTelemetryEvents,
  scoreMatchItem206,
  aggregatePlatformEvent,
};
