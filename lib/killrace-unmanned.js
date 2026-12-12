"use strict";
// ═══════════════ GmI 무인 킬내기 자동화 엔진 · 오늘/내일 1버튼 SSOT · 자동 편성 · 운영진 3버튼 ═══════════════
// Item #209 (q_1797163 + q_1797165) 전용 독립 모듈 — 기존 killrace*.cjs 직접 수정 0건.
// 정합 정본:
//   - Item #206 (PR #802): POST /api/killrace/sheets/setup-v5 · GET /api/killrace/v5-sheet · ?obs=1 경주화면
//   - clan-ops Part B (Item #212): 2채널 규율(공지/모집) · 3버튼(오늘 참가/내일 참가/취소) ·
//     [스팀]/[카카오] 표기 · 0~7 보류/8~11 4:4/12~15 4:4:4/16+ 대형전(최대6팀) · 팀장=최고티어 ·
//     팀명={팀장 디코닉}팀 · 팀목표=4명 할당합 · 카배 3단계 임시배치 · 운영진 3버튼 fail-closed & 감사로그.

const {
  VALID_PLATFORMS,
  normalizePlatform,
  platformLabelKo,
  validatePubgNick,
  tierGoalAllotmentOf,
  tierBaseAllotmentOf,
  personalQuota30Of,
  contributionZeroDeathPenaltyOf,
  resolveEffectiveTierForPlatform,
  createDualAccountService,
  aggregatePlatformEvent,
} = require("./killrace-dual-platform.js");

const UNMANNED_SESSIONS_KEY = "killrace:unmanned:sessions";
const UNMANNED_AUDIT_KEY = "killrace:unmanned:audit";
const DEFAULT_CLANCUP_BASE = "https://kill.mriacademy.gg";
const DEFAULT_APP_BASE = "https://app.mriacademy.gg";
const DEFAULT_GUILD_ID = "1404377122914701332";
const KST_OFFSET_MS = 9 * 3600 * 1000;
const DEFAULT_CUTOFF_BEFORE_MIN = 30;
const DEFAULT_START_HHMM = "20:30";
const DEFAULT_DURATION_MIN = 120;
const DEFAULT_QUEUE_CUT_BEFORE_END_MIN = 15;
const MAX_TEAMS_LARGE = 6;
const TEAM_SIZE = 4;
const MIN_PLAYERS_TO_FORM = 8;

// Part B §3-2 정본: 2채널 한정 규율
const DISCORD_CHANNELS = Object.freeze({
  NOTICE_CHANNEL_ID: "1581301035400433724",  // 📢│킬내기-공지
  NOTICE_CHANNEL_NAME: "📢│킬내기-공지",
  RECRUIT_CHANNEL_ID: "1581301037162037259", // 📣│킬내기-모집
  RECRUIT_CHANNEL_NAME: "📣│킬내기-모집",
});

// GmI 마크 6팀 고정색 순서 (Item #206 · Part B 정합)
const TEAM_COLORS = Object.freeze([
  "#FF4D4F", // 1팀 레드
  "#3B82F6", // 2팀 블루
  "#10B981", // 3팀 그린
  "#F59E0B", // 4팀 옐로우
  "#A855F7", // 5팀 퍼플
  "#EC4899", // 6팀 핑크
]);

const KEYCAP_NUMS = Object.freeze(["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣"]);
const VALID_SLOTS = Object.freeze(["today", "tomorrow"]);
const DAY_KO = Object.freeze(["일", "월", "화", "수", "목", "금", "토"]);

const UI_BUTTONS = Object.freeze({
  JOIN_TODAY: "오늘 참가",
  JOIN_TOMORROW: "내일 참가",
  CANCEL: "취소",
  ADMIN_RESHUFFLE: "팀 다시 섞기",
  ADMIN_SWAP: "한 명 바꾸기",
  ADMIN_CANCEL: "취소",
});

const ADMIN_FORBIDDEN_EPHEMERAL = "🔒 운영진·관리자 전용 버튼이에요. 팀 조정이 필요하면 운영진에게 말씀해 주세요.";

const pad2 = (n) => String(n).padStart(2, "0");

function kstDateOf(ms, dayOffset = 0) {
  const d = new Date(ms + KST_OFFSET_MS + dayOffset * 86400 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function kstDisplayDate(kstDateStr) {
  const ms = Date.parse(`${kstDateStr}T12:00:00+09:00`);
  if (!Number.isFinite(ms)) return kstDateStr;
  const d = new Date(ms + KST_OFFSET_MS);
  return `${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}(${DAY_KO[d.getUTCDay()]})`;
}

function kstHHMM(ms) {
  if (!Number.isFinite(ms)) return "--:--";
  const d = new Date(ms + KST_OFFSET_MS);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function atKstMs(kstDateStr, hhmm) {
  return Date.parse(`${kstDateStr}T${hhmm}:00+09:00`);
}

function normalizeSlot(raw, fallback = "today") {
  if (raw == null || raw === "") return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === "today" || s === "오늘") return "today";
  if (s === "tomorrow" || s === "내일") return "tomorrow";
  return null;
}

function slotLabelKo(slot) {
  return slot === "tomorrow" ? "내일" : "오늘";
}

function makeSessionKey(kstDate, platform) {
  return `${kstDate}:${normalizePlatform(platform, "steam")}`;
}

function voiceRoomNameForTeam(teamIndex, captainName) {
  const idx = Math.max(1, Math.min(6, Number(teamIndex) || 1));
  const badge = KEYCAP_NUMS[idx - 1] || `${idx}`;
  const cleanCap = String(captainName || `${idx}팀장`).trim().slice(0, 16);
  return `🔫│킬내기 ${badge}${cleanCap}팀`;
}

function defaultVoiceRoomName(teamIndex) {
  const idx = Math.max(1, Math.min(6, Number(teamIndex) || 1));
  return `🔫│킬내기 ${idx}팀`;
}

function stripClanPrefix(ign) {
  const s = String(ign || "").trim().replace(/^gmi[_\-\s]+/i, "").trim();
  return (s || String(ign || "팀").trim()).slice(0, 14);
}

function displayNameOf(player) {
  if (!player || typeof player !== "object") return "참가자";
  const dc = player.discordName != null ? String(player.discordName).trim() : "";
  if (dc) return dc.slice(0, 20);
  const ign = player.pubgNick || player.ign || player.pubgName || "";
  return stripClanPrefix(ign) || "참가자";
}

// ═══════════════ 인원수별 포맷 자동 선택 (Part B §4-1) ═══════════════
// 0~7명: 편성 보류 (인원 미달)
// 8~11명: 4:4 (2팀전) + 식스맨 0~3명
// 12~15명: 4:4:4 (3팀전) + 식스맨 0~3명
// 16명+: 대형전 (min(floor(N/4), 6)팀) + 잔여 식스맨
function selectFormationFormat(playerCount) {
  const n = Math.max(0, Math.floor(Number(playerCount) || 0));
  if (n < MIN_PLAYERS_TO_FORM) {
    return {
      ok: false,
      code: "insufficient_players",
      format: "insufficient",
      label: `편성 보류 (최소 ${MIN_PLAYERS_TO_FORM}명 필요 · 현재 ${n}명)`,
      teamCount: 0,
      teamSize: TEAM_SIZE,
      activeCount: 0,
      waitlistCount: 0,
      minRequired: MIN_PLAYERS_TO_FORM,
      missingCount: MIN_PLAYERS_TO_FORM - n,
    };
  }
  if (n <= 11) {
    const activeCount = 8;
    const waitlistCount = n - activeCount;
    return {
      ok: true,
      code: "ok",
      format: "4:4",
      label: waitlistCount > 0 ? `4:4 (2팀전 · 식스맨 ${waitlistCount}명)` : "4:4 (2팀전)",
      teamCount: 2,
      teamSize: TEAM_SIZE,
      activeCount,
      waitlistCount,
      minRequired: MIN_PLAYERS_TO_FORM,
      missingCount: 0,
    };
  }
  if (n <= 15) {
    const activeCount = 12;
    const waitlistCount = n - activeCount;
    return {
      ok: true,
      code: "ok",
      format: "4:4:4",
      label: waitlistCount > 0 ? `4:4:4 (3팀전 · 식스맨 ${waitlistCount}명)` : "4:4:4 (3팀전)",
      teamCount: 3,
      teamSize: TEAM_SIZE,
      activeCount,
      waitlistCount,
      minRequired: MIN_PLAYERS_TO_FORM,
      missingCount: 0,
    };
  }
  const teamCount = Math.min(Math.floor(n / TEAM_SIZE), MAX_TEAMS_LARGE);
  const activeCount = teamCount * TEAM_SIZE;
  const waitlistCount = n - activeCount;
  return {
    ok: true,
    code: "ok",
    format: "대형전",
    label: waitlistCount > 0
      ? `대형전 (${teamCount}팀 · 식스맨 ${waitlistCount}명)`
      : `대형전 (${teamCount}팀)`,
    teamCount,
    teamSize: TEAM_SIZE,
    activeCount,
    waitlistCount,
    minRequired: MIN_PLAYERS_TO_FORM,
    missingCount: 0,
  };
}

// 결정론적 Xorshift32 PRNG
function makeSeededRng(seed = 1) {
  let x = ((Number(seed) || 1) * 2654435761) >>> 0;
  if (x === 0) x = 123456789;
  return () => {
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    return (x >>> 0) / 4294967296;
  };
}

function normalizeFormationCandidate(raw, idx, platform) {
  const plat = normalizePlatform(platform, "steam");
  const resolved = resolveEffectiveTierForPlatform({
    platform: plat,
    steamTier: raw.steamTier !== undefined ? raw.steamTier : (plat === "steam" ? raw.tier : null),
    kakaoTier: raw.kakaoTier !== undefined ? raw.kakaoTier : (plat === "kakao" ? raw.tier : null),
    steamGames: raw.steamGames ?? raw.games ?? 0,
    kakaoGames: raw.kakaoGames ?? 0,
    kakaoCompletedRounds: raw.kakaoCompletedRounds,
    steamScore: raw.steamScore ?? raw.personalScore ?? raw.finalScore ?? null,
    kakaoScore: raw.kakaoScore ?? null,
  });

  const pubgNick = plat === "kakao"
    ? String(raw.kakaoNick || raw.pubgNick || raw.ign || raw.pubgName || "").trim()
    : String(raw.steamNick || raw.pubgNick || raw.ign || raw.pubgName || "").trim();

  const discordName = raw.discordName ? String(raw.discordName).trim() : null;
  const displayName = displayNameOf({ discordName, pubgNick });
  const scoreVal = resolved.score != null
    ? resolved.score
    : (raw.personalScore != null && Number.isFinite(Number(raw.personalScore))
      ? Number(raw.personalScore)
      : (raw.finalScore != null && Number.isFinite(Number(raw.finalScore))
        ? Number(raw.finalScore)
        : Math.round((10.5 - resolved.effectiveTier) * 100) / 100));

  return {
    discordId: raw.discordId ? String(raw.discordId).trim() : null,
    discordName: discordName || displayName,
    displayName,
    pubgNick,
    ign: pubgNick,
    steamNick: raw.steamNick ? String(raw.steamNick).trim() : (plat === "steam" ? pubgNick : null),
    kakaoNick: raw.kakaoNick ? String(raw.kakaoNick).trim() : (plat === "kakao" ? pubgNick : null),
    platform: plat,
    steamTier: raw.steamTier !== undefined ? raw.steamTier : (plat === "steam" ? raw.tier ?? null : null),
    kakaoTier: raw.kakaoTier !== undefined ? raw.kakaoTier : (plat === "kakao" ? raw.tier ?? null : null),
    effectiveTier: resolved.effectiveTier,
    isOfficialTier: resolved.isOfficial,
    isPlacement: resolved.isPlacement,
    provisional: resolved.provisional,
    provisionalSource: resolved.provisionalSource,
    provisionalLabel: resolved.provisionalLabel,
    tierBadge: resolved.tierBadge,
    shortBadge: resolved.shortBadge,
    personalScore: scoreVal,
    goalAllotment: resolved.goalAllotment,
    baseAllotment: resolved.baseAllotment,
    personalQuota: resolved.personalQuota,
    deathPenaltyZeroContrib: resolved.deathPenaltyZeroContrib,
    registeredAt: Number.isFinite(Number(raw.registeredAt)) ? Number(raw.registeredAt) : idx * 1000,
    priorDaySignup: raw.priorDaySignup === true || raw.fixedParticipant === true,
    nextRoundPriority: raw.nextRoundPriority === true,
    checkedIn: raw.checkedIn === true,
    _inputOrder: idx,
  };
}

// Part B §4-1 팀장 선출 정렬자:
//   1) 최고 티어(effectiveTier ASC: 1T > 1.5T > 2T > ... > 9T, 배치전=7T)
//   2) 해당 플랫폼 공식 티어 보유자 우선 (isOfficialTier true > false)
//   3) 최근 평균 기여점(personalScore DESC)
//   4) 신청 시각 빠른 순 (registeredAt ASC)
function compareCaptainPriority(a, b) {
  if (a.effectiveTier !== b.effectiveTier) return a.effectiveTier - b.effectiveTier;
  if (a.isOfficialTier !== b.isOfficialTier) return a.isOfficialTier ? -1 : 1;
  if ((b.personalScore || 0) !== (a.personalScore || 0)) return (b.personalScore || 0) - (a.personalScore || 0);
  if ((a.registeredAt || 0) !== (b.registeredAt || 0)) return (a.registeredAt || 0) - (b.registeredAt || 0);
  return String(a.displayName || "").localeCompare(String(b.displayName || ""));
}

function buildFinalizedTeamObject(membersRaw, teamIndex, usedTeamNames, platform, { guildId = DEFAULT_GUILD_ID, voiceChannelIds = null } = {}) {
  const ordered = membersRaw.slice().sort(compareCaptainPriority);
  const captain = ordered[0] || null;
  const baseCapName = captain ? captain.displayName : `${teamIndex}팀장`;
  let teamName = `${baseCapName}팀`;
  if (usedTeamNames.has(teamName)) {
    teamName = `${baseCapName}${teamIndex}팀`;
  }
  usedTeamNames.add(teamName);

  const tierSum = Math.round(ordered.reduce((s, m) => s + m.effectiveTier, 0) * 10) / 10;
  const avgTier = ordered.length ? Math.round((tierSum / ordered.length) * 100) / 100 : 0;
  const goalScore = ordered.reduce((s, m) => s + m.goalAllotment, 0);
  const scoreSum = Math.round(ordered.reduce((s, m) => s + (m.personalScore || 0), 0) * 100) / 100;
  const voiceRoom = voiceRoomNameForTeam(teamIndex, baseCapName);
  const voiceChannelId = Array.isArray(voiceChannelIds) && voiceChannelIds[teamIndex - 1]
    ? String(voiceChannelIds[teamIndex - 1])
    : null;
  const voiceUrl = voiceChannelId ? `https://discord.com/channels/${guildId}/${voiceChannelId}` : null;

  return {
    teamIndex,
    teamName,
    captainName: baseCapName,
    captainIgn: captain ? captain.pubgNick : null,
    captainTier: captain ? captain.effectiveTier : null,
    captainTierBadge: captain ? captain.tierBadge : null,
    platform: normalizePlatform(platform, "steam"),
    color: TEAM_COLORS[(teamIndex - 1) % TEAM_COLORS.length],
    tierSum,
    avgTier,
    goalScore,
    scoreSum,
    voiceRoom,
    defaultVoiceRoom: defaultVoiceRoomName(teamIndex),
    voiceChannelId,
    voiceUrl,
    members: ordered.map((m, i) => {
      const { _inputOrder, ...clean } = m;
      return {
        ...clean,
        slot: i + 1,
        isCaptain: i === 0,
      };
    }),
  };
}

function evaluateBalancedTeams(teams) {
  const K = teams.length;
  if (!K) return { cost: 0, tierSpread: 0, goalSpread: 0, acePenalty: 0, minTierSum: 0, maxTierSum: 0 };

  const allPlayers = teams.flat();
  const aceCount = allPlayers.filter((m) => m.effectiveTier <= 2).length;
  const maxAcePerTeam = Math.max(1, Math.ceil(aceCount / K));

  const tierSums = [];
  const goalSums = [];
  const scoreSums = [];
  let acePenalty = 0;

  for (const t of teams) {
    let tSum = 0;
    let gSum = 0;
    let sSum = 0;
    let aces = 0;
    for (const m of t) {
      tSum += m.effectiveTier;
      gSum += m.goalAllotment;
      sSum += m.personalScore || 0;
      if (m.effectiveTier <= 2) aces += 1;
    }
    if (aces > maxAcePerTeam) acePenalty += aces - maxAcePerTeam;
    tierSums.push(tSum);
    goalSums.push(gSum);
    scoreSums.push(sSum);
  }

  const minTierSum = Math.min(...tierSums);
  const maxTierSum = Math.max(...tierSums);
  const tierSpread = Math.round((maxTierSum - minTierSum) * 10) / 10;
  const meanTier = tierSums.reduce((s, v) => s + v, 0) / K;
  const tierVariance = tierSums.reduce((s, v) => s + (v - meanTier) ** 2, 0);

  const minGoal = Math.min(...goalSums);
  const maxGoal = Math.max(...goalSums);
  const goalSpread = maxGoal - minGoal;

  const minScore = Math.min(...scoreSums);
  const maxScore = Math.max(...scoreSums);
  const scoreSpread = maxScore - minScore;

  const cost =
    acePenalty * 10000
    + tierSpread * 200
    + tierVariance * 40
    + goalSpread * 2
    + scoreSpread * 0.5;

  return {
    cost,
    acePenalty,
    tierSpread,
    tierVariance: Math.round(tierVariance * 100) / 100,
    minTierSum: Math.round(minTierSum * 10) / 10,
    maxTierSum: Math.round(maxTierSum * 10) / 10,
    goalSpread,
    minGoalScore: minGoal,
    maxGoalScore: maxGoal,
    scoreSpread: Math.round(scoreSpread * 100) / 100,
  };
}

// ═══════════════ 자동 팀 편성 핵심 엔진 (스네이크 + 2-Opt 스왑 최적화) ═══════════════
function formTeamsForSession(rawPlayers, {
  platform = "steam",
  seed = 1,
  guildId = DEFAULT_GUILD_ID,
  voiceChannelIds = null,
} = {}) {
  const plat = normalizePlatform(platform, "steam");
  const list = Array.isArray(rawPlayers) ? rawPlayers : [];
  const fmt = selectFormationFormat(list.length);

  if (!fmt.ok) {
    return {
      ok: false,
      code: fmt.code,
      platform: plat,
      platformLabel: platformLabelKo(plat, "bracket"),
      format: fmt.format,
      formatLabel: fmt.label,
      totalPlayers: list.length,
      activeCount: 0,
      waitlistCount: 0,
      minRequired: fmt.minRequired,
      missingCount: fmt.missingCount,
      teams: [],
      waitlist: [],
      sixmen: [],
      balanceMetrics: null,
      seed,
    };
  }

  const normalized = list.map((p, idx) => normalizeFormationCandidate(p, idx, plat));

  // Part B §4-1 확정 vs 대기 식스맨 우선순위:
  //   1) 직전 회차 식스맨 우선권 (nextRoundPriority)
  //   2) 전날/고정 참가 우선 (priorDaySignup)
  //   3) 신청 시각 빠른 순 (registeredAt ASC) → 가장 늦게 신청한 1~3명이 대기 식스맨
  const selectionOrdered = normalized.slice().sort((a, b) => {
    if (a.nextRoundPriority !== b.nextRoundPriority) return a.nextRoundPriority ? -1 : 1;
    if (a.priorDaySignup !== b.priorDaySignup) return a.priorDaySignup ? -1 : 1;
    if (a.registeredAt !== b.registeredAt) return a.registeredAt - b.registeredAt;
    return a._inputOrder - b._inputOrder;
  });

  const activePool = selectionOrdered.slice(0, fmt.activeCount);
  const waitlistPool = selectionOrdered.slice(fmt.activeCount);

  const K = fmt.teamCount;
  const rng = makeSeededRng(seed);
  const jitterByOrder = new Map(activePool.map((p) => [p._inputOrder, rng()]));

  // Step 1: 티어 오름차순(1T 최강 → 9T) 정렬 + seed 기반 동티어 셔플 → 스네이크 드래프트 초안
  const ranked = activePool.slice().sort((a, b) => {
    if (a.effectiveTier !== b.effectiveTier) return a.effectiveTier - b.effectiveTier;
    if (seed > 1) {
      return (jitterByOrder.get(a._inputOrder) || 0) - (jitterByOrder.get(b._inputOrder) || 0);
    }
    return (b.personalScore || 0) - (a.personalScore || 0) || a._inputOrder - b._inputOrder;
  });

  const teams = Array.from({ length: K }, () => []);
  for (let pot = 0; pot < TEAM_SIZE; pot++) {
    const slice = ranked.slice(pot * K, (pot + 1) * K);
    const reverse = pot % 2 === 1;
    // seed > 1 일 때 팀 배치 시작 오프셋 회전으로 리셔플 다양성 확보
    const offset = seed > 1 ? ((seed - 1 + pot) % K) : 0;
    for (let i = 0; i < slice.length; i++) {
      const baseIdx = reverse ? K - 1 - i : i;
      const teamIdx = (baseIdx + offset) % K;
      teams[teamIdx].push(slice[i]);
    }
  }

  // Step 2: 2-Opt 전수 탐욕 스왑 최적화 (티어합 편차 · 목표점수 편차 최소화)
  let curEval = evaluateBalancedTeams(teams);
  let improved = true;
  let swapsEvaluated = 0;
  let swapsAccepted = 0;
  const MAX_SWAPS = 2500;

  while (improved && swapsEvaluated < MAX_SWAPS) {
    improved = false;
    for (let t1 = 0; t1 < K && swapsEvaluated < MAX_SWAPS; t1++) {
      for (let t2 = t1 + 1; t2 < K && swapsEvaluated < MAX_SWAPS; t2++) {
        for (let i = 0; i < TEAM_SIZE && swapsEvaluated < MAX_SWAPS; i++) {
          for (let j = 0; j < TEAM_SIZE && swapsEvaluated < MAX_SWAPS; j++) {
            swapsEvaluated += 1;
            const a = teams[t1][i];
            const b = teams[t2][j];
            teams[t1][i] = b;
            teams[t2][j] = a;
            const nextEval = evaluateBalancedTeams(teams);
            if (nextEval.cost + 1e-9 < curEval.cost) {
              curEval = nextEval;
              swapsAccepted += 1;
              improved = true;
            } else {
              teams[t1][i] = a;
              teams[t2][j] = b;
            }
          }
        }
      }
    }
  }

  // 팀 간 정렬: 팀장 티어 강한 팀 → 팀 목표점수 높은 팀 순으로 일관된 1~K팀 번호 부여
  const sortedDraft = teams.slice().sort((tA, tB) => {
    const capA = tA.slice().sort(compareCaptainPriority)[0];
    const capB = tB.slice().sort(compareCaptainPriority)[0];
    return compareCaptainPriority(capA, capB);
  });

  const usedNames = new Set();
  const finalTeams = sortedDraft.map((members, idx) =>
    buildFinalizedTeamObject(members, idx + 1, usedNames, plat, { guildId, voiceChannelIds })
  );

  const waitlist = waitlistPool.map((m, idx) => {
    const { _inputOrder, ...clean } = m;
    return {
      ...clean,
      role: "waitlist",
      waitlistPriority: idx + 1,
      subPriority: idx + 1,
      nextRoundPriority: true,
      penalty: 0,
    };
  });

  return {
    ok: true,
    code: "ok",
    platform: plat,
    platformLabel: platformLabelKo(plat, "bracket"),
    format: fmt.format,
    formatLabel: fmt.label,
    totalPlayers: list.length,
    activeCount: fmt.activeCount,
    waitlistCount: waitlist.length,
    teamCount: K,
    teamSize: TEAM_SIZE,
    teams: finalTeams,
    waitlist,
    sixmen: waitlist,
    balanceMetrics: {
      ...curEval,
      swapsEvaluated,
      swapsAccepted,
    },
    seed,
  };
}

// ═══════════════ 시트 v5 탭(Item #206) & 방송 경주화면(?obs=1) 어댑터 ═══════════════
function buildV5SheetSetupPayload(session, { dryRun = true } = {}) {
  if (!session || typeof session !== "object") return null;
  const plat = normalizePlatform(session.platform, "steam");
  return {
    endpoint: "/api/killrace/sheets/setup-v5",
    method: "POST",
    dryRun: !!dryRun,
    platform: plat,
    platformLabel: platformLabelKo(plat, "bracket"),
    sessionKey: session.sessionKey || makeSessionKey(session.kstDate || "", plat),
    eventName: session.title || `${kstDisplayDate(session.kstDate || "")} ${platformLabelKo(plat, "bracket")} 킬내기`,
    kstDate: session.kstDate || null,
    startAt: session.startAt ? new Date(session.startAt).toISOString() : null,
    queueCutoffAt: session.queueCutoffAt ? new Date(session.queueCutoffAt).toISOString() : null,
    endAt: session.endAt ? new Date(session.endAt).toISOString() : null,
    format: session.format || null,
    prizePoolKrw: 0,
    statusBadge: session.finalized ? "🟢확정" : "🟡잠정",
    teams: (Array.isArray(session.teams) ? session.teams : []).map((t) => ({
      teamIndex: t.teamIndex,
      teamName: t.teamName,
      captainName: t.captainName,
      platform: plat,
      color: t.color,
      goalScore: t.goalScore,
      tierSum: t.tierSum,
      members: (Array.isArray(t.members) ? t.members : []).map((m) => ({
        slot: m.slot,
        discordName: m.displayName || m.discordName,
        ign: m.pubgNick || m.ign,
        effectiveTier: m.effectiveTier,
        tierBadge: m.tierBadge,
        shortBadge: m.shortBadge,
        provisional: !!m.provisional,
        goalAllotment: m.goalAllotment,
        personalQuota: m.personalQuota,
        deathPenaltyZeroContrib: m.deathPenaltyZeroContrib,
      })),
    })),
    waitlist: (Array.isArray(session.waitlist) ? session.waitlist : []).map((w) => ({
      priority: w.waitlistPriority || w.subPriority,
      discordName: w.displayName || w.discordName,
      ign: w.pubgNick || w.ign,
      tierBadge: w.tierBadge,
    })),
  };
}

function buildObsRacePayload(session, { clancupBase = DEFAULT_CLANCUP_BASE } = {}) {
  if (!session || typeof session !== "object") return null;
  const base = String(clancupBase || DEFAULT_CLANCUP_BASE).replace(/\/+$/, "");
  const plat = normalizePlatform(session.platform, "steam");
  const params = new URLSearchParams({
    obs: "1",
    platform: plat,
    slot: session.slot || "today",
  });
  if (session.eventId != null) params.set("event", String(session.eventId));
  if (session.kstDate) params.set("date", String(session.kstDate));

  const obsUrl = `${base}/killnaegi-app.html?${params.toString()}`;
  const boardObsUrl = session.eventId != null
    ? `${base}/killnaegi-board.html?event=${session.eventId}&obs=1&platform=${plat}`
    : `${base}/killnaegi-board.html?obs=1&platform=${plat}`;

  return {
    obsUrl,
    boardObsUrl,
    v5SheetReadUrl: "/api/killrace/v5-sheet",
    platform: plat,
    platformLabel: platformLabelKo(plat, "bracket"),
    slot: session.slot || "today",
    kstDate: session.kstDate || null,
    startAt: session.startAt || null,
    cutoffAt: session.cutoffAt || null,
    queueCutoffAt: session.queueCutoffAt || null,
    endAt: session.endAt || null,
    format: session.format || null,
    prizePoolKrw: 0,
    statusBadge: session.finalized ? "🟢확정" : "🟡잠정",
    teams: (Array.isArray(session.teams) ? session.teams : []).map((t) => ({
      teamIndex: t.teamIndex,
      teamName: t.teamName,
      captainName: t.captainName,
      color: t.color,
      goalScore: t.goalScore,
      tierSum: t.tierSum,
      voiceRoom: t.voiceRoom,
      members: (Array.isArray(t.members) ? t.members : []).map((m) => ({
        slot: m.slot,
        discordName: m.displayName || m.discordName,
        tierBadge: m.shortBadge || m.tierBadge,
        isCaptain: !!m.isCaptain,
      })),
    })),
  };
}

// ═══════════════ Part B 정본 문안 · 카드 · DM 빌더 (상금/돈/영문플랫폼 노출 0건) ═══════════════
function buildNickRequestDm(platform) {
  const plat = normalizePlatform(platform, "steam");
  if (plat === "kakao") {
    return (
      "안녕하세요, GmI 유비서예요!\n"
      + "이번 회차는 **카카오 배그(카배)** 킬내기예요 🟡\n\n"
      + "카배 닉네임이 아직 등록돼 있지 않아서 한 번만 확인할게요.\n"
      + "**카배 닉 한 줄만** 적어 답장해 주세요!\n"
      + "(예: `GmI_academyMRI` — 대소문자·언더바 그대로)\n\n"
      + "스팀 닉네임과 따로 저장돼요. 평소에도 `유비서 카배 닉 등록 ○○`이라고 보내시면 언제든 등록·수정할 수 있어요!"
    );
  }
  return (
    "안녕하세요, GmI 유비서예요!\n"
    + "킬내기 참가 신청 감사해요 😊\n\n"
    + "스팀 배그 닉네임이 아직 등록돼 있지 않아서 한 번만 확인할게요.\n"
    + "**배그 닉 한 줄만** 적어 답장해 주세요!\n"
    + "(예: `GmI_Muri` — 대소문자·언더바 그대로)\n\n"
    + "한 번만 등록해 두면 다음부터는 버튼 한 번으로 바로 참가돼요."
  );
}

function buildNickRegisteredDm({ platform, pubgNick, slot = "today", tierInfo }) {
  const plat = normalizePlatform(platform, "steam");
  const sKo = slotLabelKo(slot);
  if (plat === "steam") {
    const badge = (tierInfo && tierInfo.tierBadge) || "배치전(임시 7T)";
    return `✅ 스팀 닉네임 **${pubgNick}** 등록 완료! ${sKo} [스팀] 킬내기 신청도 바로 완료됐어요. (스팀 티어: ${badge})`;
  }
  if (tierInfo && tierInfo.provisionalSource === "steam") {
    return (
      `✅ 카배 닉네임 **${pubgNick}** 등록 완료! ${sKo} [카카오] 킬내기 신청도 바로 완료됐어요.\n`
      + `아직 카배 킬내기 기록이 없어서 이번 회차는 **스팀 티어(${tierInfo.effectiveTier}T)로 임시 배치**돼요. 카배 1회 완주 후부터 카배 전용 티어가 따로 쌓여요!`
    );
  }
  if (tierInfo && tierInfo.provisionalSource === "placement_unranked") {
    return `✅ 카배 닉네임 **${pubgNick}** 등록 완료! 아직 기록이 없어 **배치전(임시 7T)**으로 임시 배치돼요.`;
  }
  const badge = (tierInfo && tierInfo.tierBadge) || "7T";
  return `✅ 카배 닉네임 **${pubgNick}** 등록 완료! ${sKo} [카카오] 킬내기 신청도 바로 완료됐어요. (카배 티어: ${badge})`;
}

function buildFreeNickReply({ platform, pubgNick, previousNick = null }) {
  const pKo = platformLabelKo(platform, "ko");
  const changeNote = previousNick ? ` (${previousNick} → ${pubgNick} 변경)` : "";
  return `✅ ${pKo} 배그 닉네임이 **${pubgNick}**으로 등록됐어요!${changeNote}`;
}

function buildRecruitCardPayload(todaySession, tomorrowSession) {
  const renderBlock = (label, sess) => {
    if (!sess) return `📌 ${label} 회차 · 일정 준비 중`;
    const platBracket = platformLabelKo(sess.platform, "bracket");
    const entries = Array.isArray(sess.entries) ? sess.entries : [];
    const fmt = selectFormationFormat(entries.length);
    const names = entries.length
      ? entries.map((e) => `${e.displayName || e.discordName} (${e.tierBadge || "배치전(임시 7T)"})`).join(" · ")
      : "아직 신청자가 없어요";
    return [
      `📌 ${label} 회차 · ${kstDisplayDate(sess.kstDate)} ${kstHHMM(sess.startAt)} | ${platBracket}`,
      `• 진행 시각: 시작 ${kstHHMM(sess.startAt)} · 큐 마감 ${kstHHMM(sess.queueCutoffAt)} · 종료 ${kstHHMM(sess.endAt)}`,
      `• 신청 현황: ${entries.length}명 (${fmt.label})`,
      `• 참여 명단: ${names}`,
    ].join("\n");
  };

  return {
    channelId: DISCORD_CHANNELS.RECRUIT_CHANNEL_ID,
    channelName: DISCORD_CHANNELS.RECRUIT_CHANNEL_NAME,
    title: "🔫 GmI 무인 킬내기 모집",
    description: [
      renderBlock("오늘", todaySession),
      "",
      renderBlock("내일", tomorrowSession),
      "",
      "💡 아래 버튼 한 번이면 바로 신청돼요!",
      "앱(app.mriacademy.gg)에서도 똑같이 신청·취소할 수 있어요.",
    ].join("\n"),
    footer: "GmI 유비서 · 무인 킬내기 자동화 | 점수·벌칙만 진행",
    buttons: [UI_BUTTONS.JOIN_TODAY, UI_BUTTONS.JOIN_TOMORROW, UI_BUTTONS.CANCEL],
  };
}

function buildFormationCardPayload(session) {
  const platBracket = platformLabelKo(session.platform, "bracket");
  const platKo = platformLabelKo(session.platform, "ko");
  const teams = Array.isArray(session.teams) ? session.teams : [];
  const waitlist = Array.isArray(session.waitlist) ? session.waitlist : [];
  const activeCount = teams.reduce((s, t) => s + (Array.isArray(t.members) ? t.members.length : 0), 0);

  const summary = [
    `• 방식: ${session.formatLabel || session.format || "-"} · 확정 ${activeCount}명${waitlist.length > 0 ? ` · 대기 식스맨 ${waitlist.length}명` : ""}`,
    `• 플랫폼: ${platKo}`,
    `• 시각: 시작 ${kstHHMM(session.startAt)} · 큐 마감 ${kstHHMM(session.queueCutoffAt)} · 종료 ${kstHHMM(session.endAt)}`,
    "• 규칙: 팀장 = 팀 내 최고티어 · 팀명 = 팀장 이름 · 점수·벌칙만 진행",
  ].join("\n");

  const teamFields = teams.map((t) => ({
    name: `${t.teamIndex}팀 · ${t.teamName} (목표 ${t.goalScore}점 · 🔊 ${t.voiceRoom})`,
    value: (t.members || [])
      .map((m) => (m.isCaptain
        ? `👑 ${m.displayName} (${m.tierBadge})  ← 팀장`
        : `• ${m.displayName} (${m.tierBadge})`))
      .join("\n"),
    color: t.color,
  }));

  const waitlistBlock = waitlist.length
    ? {
        name: `🪑 대기 식스맨 (${waitlist.length}명)`,
        value: [
          ...waitlist.map((w, i) => `• 대기 ${i + 1}번: ${w.displayName} (${w.tierBadge})`),
          "※ 4명 단위 외 인원으로 대기 배정됐어요. 결원·지각 시 1번부터 즉시 합류하며, 미출전 시 불이익 없이 다음 회차 우선 배정돼요.",
        ].join("\n"),
      }
    : null;

  return {
    channelId: DISCORD_CHANNELS.RECRUIT_CHANNEL_ID,
    channelName: DISCORD_CHANNELS.RECRUIT_CHANNEL_NAME,
    title: `🎯 ${kstDisplayDate(session.kstDate)} ${kstHHMM(session.startAt)} 킬내기 팀 편성 완료 | ${platBracket}`,
    summary,
    teamFields,
    waitlistBlock,
    footer: "📺 실시간 점수판: kill.mriacademy.gg · 시작 10분 전까지 내 팀 음성방에 모여 주세요!",
  };
}

function buildFormationMemberDms(session) {
  const platBracket = platformLabelKo(session.platform, "bracket");
  const startStr = kstHHMM(session.startAt);
  const gatherStr = kstHHMM(Number.isFinite(session.startAt) ? session.startAt - 10 * 60000 : NaN);
  const queueCutStr = kstHHMM(session.queueCutoffAt);
  const endStr = kstHHMM(session.endAt);
  const dms = [];

  for (const t of Array.isArray(session.teams) ? session.teams : []) {
    const lineMembers = (t.members || [])
      .map((m) => `${m.isCaptain ? "👑 " : ""}${m.displayName}(${m.shortBadge || m.tierBadge})`)
      .join(" · ");
    for (const m of Array.isArray(t.members) ? t.members : []) {
      const voiceLine = t.voiceUrl ? `\n${t.voiceUrl}\n` : `\n(${t.voiceRoom})\n`;
      dms.push({
        type: "DM-2A",
        discordId: m.discordId || null,
        discordName: m.displayName,
        teamIndex: t.teamIndex,
        teamName: t.teamName,
        voiceButton: t.voiceUrl
          ? { label: `🔊 ${t.teamIndex}팀 · ${t.teamName} 음성방 들어가기`, url: t.voiceUrl }
          : null,
        content:
          `🎯 오늘 ${startStr} ${platBracket} 킬내기 팀 편성이 완료됐어요!\n\n`
          + `• 내 팀: **${t.teamIndex}팀 · ${t.teamName}**${m.isCaptain ? " (👑 팀장)" : ""}\n`
          + `• 팀원: ${lineMembers}\n`
          + `• 팀 목표점수: **${t.goalScore}점**\n`
          + `• 내 출전 계정: **${m.pubgNick}** (${platBracket} · ${m.tierBadge})\n\n`
          + `🔊 아래 버튼(또는 링크) 한 번이면 내 팀 음성방으로 바로 들어가요!${voiceLine}\n`
          + `⏰ 시작 10분 전(${gatherStr})까지 음성방에 모여 주세요.\n`
          + `(큐 마감 ${queueCutStr} · 종료 ${endStr} / 반드시 위 ${platBracket} 계정으로 플레이해야 점수가 집계돼요!)`,
      });
    }
  }

  for (let i = 0; i < (Array.isArray(session.waitlist) ? session.waitlist.length : 0); i++) {
    const w = session.waitlist[i];
    dms.push({
      type: "DM-2B",
      discordId: w.discordId || null,
      discordName: w.displayName,
      waitlistPriority: i + 1,
      content:
        `🪑 오늘 ${startStr} ${platBracket} 킬내기 **대기 식스맨 ${i + 1}번**으로 배정됐어요.\n\n`
        + "인원이 4명 단위로 딱 맞지 않아 대기 명단에 올라가 있어요.\n"
        + "시작 전 불참·지각 자리가 생기면 대기 1번부터 바로 팀 배정 DM을 보내 드릴게요!\n"
        + "혹시 참여가 어려워지면 `#킬내기-모집`에서 `[취소]`만 눌러 주세요. (불이익 0건 · 미출전 시 다음 회차 우선 배정 😊)",
    });
  }

  return dms;
}

function buildProgressNotification(kind, session) {
  const platBracket = platformLabelKo(session.platform, "bracket");
  const platKo = platformLabelKo(session.platform, "ko");
  if (kind === "start") {
    return {
      channelId: DISCORD_CHANNELS.RECRUIT_CHANNEL_ID,
      mentionEveryone: false,
      content: `🟢 ${platBracket} ${kstHHMM(session.startAt)} 킬내기 시작! 지금부터 시작하는 매치부터 집계돼요. 큐 마감은 ${kstHHMM(session.queueCutoffAt)}(마감 전 매칭 시작 판만 인정) · 실시간 점수판: kill.mriacademy.gg`,
    };
  }
  if (kind === "queue_cutoff") {
    return {
      channelId: DISCORD_CHANNELS.RECRUIT_CHANNEL_ID,
      mentionEveryone: false,
      content: `⏱️ **큐 마감 (${kstHHMM(session.queueCutoffAt)})!** 지금 시각 이후 새로 매칭하는 판은 0점 처리돼요. 이미 시작한 마지막 판은 끝까지 진행하시면 정상 집계돼요. (손입력 🟡 잠정 → 봇 집계 🟢 확정 자동 덮어쓰기)`,
    };
  }
  return {
    channelId: DISCORD_CHANNELS.RECRUIT_CHANNEL_ID,
    mentionEveryone: false,
    content: `🏁 **킬내기 종료 (${kstHHMM(session.endAt)})!** 모두 수고하셨어요! PUBG ${platKo} 최종 집계를 마무리하는 중이에요. 모든 판이 🟢 확정되면 곧바로 최종 결과와 벌칙 대상 카드를 올려 드릴게요.`,
  };
}

// Part B §2-4: 🟢확정 게이트 통과 시에만 최종 결과 카드 생성 (상금/돈/₩ 문구 0건)
function buildFinalResultCardPayload(aggregationResult, {
  kstDate = null,
  penaltyText = "오늘의 벌칙 진행",
  kakaoFirstCompletions = 0,
  tomorrowCount = 0,
  tomorrowDate = null,
  tomorrowPlatform = "steam",
} = {}) {
  if (!aggregationResult || aggregationResult.status !== "confirmed" || aggregationResult.provisional === true) {
    return {
      ok: false,
      code: "not_confirmed_yet",
      message: "모든 판이 🟢 확정 상태일 때만 최종 결과 카드를 발행할 수 있어요.",
    };
  }
  const platBracket = platformLabelKo(aggregationResult.platform, "bracket");
  const standings = Array.isArray(aggregationResult.standings) ? aggregationResult.standings : [];
  const medals = ["🥇 1위", "🥈 2위", "🥉 3위"];

  const rankingLines = standings.map((t, idx) => {
    if (standings.length === 2) {
      const prefix = idx === 0 ? "🏆 승리" : "💀 패배(벌칙)";
      return `${prefix} · ${t.teamName} — ${t.attainmentPct}% (${t.totalScore} / 목표 ${t.goalScore}점)`;
    }
    const isLast = idx === standings.length - 1;
    const prefix = isLast ? "💀 최하위(벌칙)" : (medals[idx] || `${idx + 1}위`);
    return `${prefix} · ${t.teamName} — ${t.attainmentPct}% (${t.totalScore} / 목표 ${t.goalScore}점)`;
  });

  const loser = standings.length >= 2 ? standings[standings.length - 1] : null;
  const loserNames = loser ? (loser.members || []).map((m) => m.discordName || m.ign).join(" · ") : "-";

  const tomorrowBracket = platformLabelKo(tomorrowPlatform, "bracket");
  return {
    ok: true,
    channelId: DISCORD_CHANNELS.NOTICE_CHANNEL_ID,
    channelName: DISCORD_CHANNELS.NOTICE_CHANNEL_NAME,
    title: `🏆 ${kstDate ? kstDisplayDate(kstDate) : ""} ${platBracket} 킬내기 최종 결과 (🟢 봇 확정)`.trim(),
    rankingLines,
    penaltyBlock: loser
      ? [
          `🎭 벌칙 대상 팀: **${loser.teamName}**`,
          `• 대상자: ${loserNames}`,
          `• 벌칙: ${penaltyText}`,
        ].join("\n")
      : null,
    metaLines: [
      "• 점수 기준: 1킬 1점 + 100딜 1점 + 치킨 +8점 + 기여 0 사망만 티어 감점 (점수·벌칙만 진행)",
      `• ${platBracket} 전용 티어 반영 완료${kakaoFirstCompletions > 0 ? ` (카배 첫 완주 ${kakaoFirstCompletions}명 카배 전용 티어 산정 시작)` : ""}`,
      `📅 내일(${tomorrowDate ? kstDisplayDate(tomorrowDate) : "내일"}) ${tomorrowBracket} 킬내기 현재 ${tomorrowCount}명 신청 중 → #킬내기-모집 에서 원클릭 신청!`,
    ],
  };
}

// ═══════════════ HTTP 라우트 · 통합 상태 관리 팩토리 ═══════════════
function createUnmannedKillrace({
  sbSelect = null,
  sbInsert = null,
  sbPatch = null,
  opsGet = null,
  opsSet = null,
  userOf = () => null,
  isAdmin = null, // fail-closed: 미전달 시 무조건 거부
  lookupSteamTier = null,
  lookupKakaoTier = null,
  findPlayer = null,
  pubgLookupPlayers = null,
  pubgFetchMatch = null,
  fetchTelemetry = null,
  setupV5Sheet = null,
  clancupBase = DEFAULT_CLANCUP_BASE,
  guildId = DEFAULT_GUILD_ID,
  voiceChannelIds = null,
  now = () => Date.now(),
  log = console,
} = {}) {
  const dualAccounts = createDualAccountService({
    sbSelect,
    sbInsert,
    sbPatch,
    opsGet,
    opsSet,
    lookupSteamTier,
    lookupKakaoTier,
    findPlayer,
    now: () => new Date(now()).toISOString(),
    log,
  });

  // 메모리 폴백 저장소 (opsGet/opsSet 미주입 로컬 테스트 전용)
  const memStore = new Map();
  const readState = async (key) => {
    if (typeof opsGet === "function") return opsGet(key).catch(() => null);
    return memStore.has(key) ? memStore.get(key) : null;
  };
  const writeState = async (key, val) => {
    if (typeof opsSet === "function") return opsSet(key, val);
    memStore.set(key, val);
    return val;
  };

  let serialChain = Promise.resolve();
  const serial = (fn) => {
    const run = serialChain.then(fn, fn);
    serialChain = run.catch(() => {});
    return run;
  };

  // Fail-closed 관리자 검증: isAdmin 함수 미주입 또는 falsy → 차단
  function checkAdminFailClosed(req) {
    if (typeof isAdmin !== "function") return false;
    try {
      return isAdmin(req) === true;
    } catch (_) {
      return false;
    }
  }

  function requireAdminMiddleware(req, res) {
    if (checkAdminFailClosed(req)) return true;
    const viewer = typeof userOf === "function" ? userOf(req) : null;
    if (viewer && viewer.id) {
      res.status(403).json({
        ok: false,
        code: "forbidden",
        ephemeralMessage: ADMIN_FORBIDDEN_EPHEMERAL,
        error: { code: "forbidden", message: ADMIN_FORBIDDEN_EPHEMERAL },
      });
      return false;
    }
    res.status(401).json({
      ok: false,
      code: "unauthorized",
      ephemeralMessage: ADMIN_FORBIDDEN_EPHEMERAL,
      error: { code: "unauthorized", message: ADMIN_FORBIDDEN_EPHEMERAL },
    });
    return false;
  }

  async function appendAudit(entry) {
    const cur = (await readState(UNMANNED_AUDIT_KEY)) || { v: 1, logs: [] };
    const logs = Array.isArray(cur.logs) ? cur.logs.slice(-199) : [];
    logs.push({ ...entry, at: new Date(now()).toISOString() });
    await writeState(UNMANNED_AUDIT_KEY, { v: 1, logs });
  }

  function buildDefaultSession({ slot = "today", platform = "steam", startHHMM = DEFAULT_START_HHMM, durationMin = DEFAULT_DURATION_MIN } = {}) {
    const s = normalizeSlot(slot, "today");
    const plat = normalizePlatform(platform, "steam");
    const dayOffset = s === "tomorrow" ? 1 : 0;
    const kstDate = kstDateOf(now(), dayOffset);
    const startAt = atKstMs(kstDate, startHHMM);
    const endAt = startAt + durationMin * 60000;
    const cutoffAt = startAt - DEFAULT_CUTOFF_BEFORE_MIN * 60000;
    const queueCutoffAt = endAt - DEFAULT_QUEUE_CUT_BEFORE_END_MIN * 60000;
    const sessionKey = makeSessionKey(kstDate, plat);
    return {
      v: 1,
      sessionKey,
      slot: s,
      kstDate,
      platform: plat,
      title: `${kstDisplayDate(kstDate)} ${platformLabelKo(plat, "bracket")} 무인 킬내기`,
      status: "open",
      startAt,
      cutoffAt,
      queueCutoffAt,
      endAt,
      durationMin,
      prizePoolKrw: 0,
      seed: 1,
      reshuffleCount: 0,
      entries: [],
      teams: [],
      waitlist: [],
      format: null,
      formatLabel: null,
      balanceMetrics: null,
      nickPromptedIds: [],
      finalized: false,
      eventId: null,
      cancelledAt: null,
      cancelReason: null,
      updatedAt: new Date(now()).toISOString(),
    };
  }

  async function loadSessionsState() {
    const raw = await readState(UNMANNED_SESSIONS_KEY);
    if (raw && typeof raw === "object" && raw.byKey && typeof raw.byKey === "object") {
      return raw;
    }
    return { v: 1, byKey: {} };
  }

  async function saveSessionsState(state) {
    state.updatedAt = new Date(now()).toISOString();
    await writeState(UNMANNED_SESSIONS_KEY, state);
    return state;
  }

  function ensureSlotSession(state, { slot = "today", platform = "steam", sessionKey = null } = {}) {
    if (sessionKey && state.byKey[sessionKey]) {
      return state.byKey[sessionKey];
    }
    const s = normalizeSlot(slot, "today");
    const plat = normalizePlatform(platform, "steam");
    const dayOffset = s === "tomorrow" ? 1 : 0;
    const kstDate = kstDateOf(now(), dayOffset);
    const key = sessionKey || makeSessionKey(kstDate, plat);
    if (!state.byKey[key]) {
      state.byKey[key] = buildDefaultSession({ slot: s, platform: plat });
      state.byKey[key].sessionKey = key;
    } else {
      state.byKey[key].slot = s;
    }
    return state.byKey[key];
  }

  function sanitizePublicEntry(e, includeDiscordId = false) {
    if (!e || typeof e !== "object") return null;
    return {
      ...(includeDiscordId ? { discordId: e.discordId || null } : {}),
      discordName: e.discordName || e.displayName || null,
      displayName: e.displayName || e.discordName || null,
      pubgNick: e.pubgNick || e.ign || "",
      platform: e.platform,
      effectiveTier: e.effectiveTier ?? null,
      provisional: !!e.provisional,
      provisionalSource: e.provisionalSource || null,
      provisionalLabel: e.provisionalLabel || null,
      tierBadge: e.tierBadge || null,
      shortBadge: e.shortBadge || null,
      registeredAt: e.registeredAt || null,
      source: e.source || "app",
      priorDaySignup: !!e.priorDaySignup,
      nextRoundPriority: !!e.nextRoundPriority,
    };
  }

  function sanitizePublicTeam(t, includeDiscordId = false) {
    return {
      teamIndex: t.teamIndex,
      teamName: t.teamName,
      captainName: t.captainName,
      captainIgn: t.captainIgn,
      captainTier: t.captainTier,
      captainTierBadge: t.captainTierBadge,
      platform: t.platform,
      color: t.color,
      tierSum: t.tierSum,
      avgTier: t.avgTier,
      goalScore: t.goalScore,
      scoreSum: t.scoreSum,
      voiceRoom: t.voiceRoom,
      defaultVoiceRoom: t.defaultVoiceRoom,
      voiceUrl: t.voiceUrl || null,
      members: (Array.isArray(t.members) ? t.members : []).map((m) => ({
        ...(includeDiscordId ? { discordId: m.discordId || null } : {}),
        slot: m.slot,
        isCaptain: !!m.isCaptain,
        discordName: m.discordName || m.displayName,
        displayName: m.displayName || m.discordName,
        pubgNick: m.pubgNick || m.ign,
        effectiveTier: m.effectiveTier,
        provisional: !!m.provisional,
        provisionalSource: m.provisionalSource || null,
        provisionalLabel: m.provisionalLabel || null,
        tierBadge: m.tierBadge,
        shortBadge: m.shortBadge,
        goalAllotment: m.goalAllotment,
        personalQuota: m.personalQuota,
        deathPenaltyZeroContrib: m.deathPenaltyZeroContrib,
      })),
    };
  }

  function viewSession(sess, { includeDiscordId = false, viewerDiscordId = null } = {}) {
    if (!sess) return null;
    const entries = Array.isArray(sess.entries) ? sess.entries : [];
    const fmtPreview = selectFormationFormat(entries.length);
    const mine = viewerDiscordId
      ? entries.find((e) => e && e.discordId && String(e.discordId) === String(viewerDiscordId))
      : null;
    const obsPayload = buildObsRacePayload(sess, { clancupBase });
    const v5SheetPayload = buildV5SheetSetupPayload(sess, { dryRun: true });
    return {
      sessionKey: sess.sessionKey,
      slot: sess.slot,
      kstDate: sess.kstDate,
      displayDate: kstDisplayDate(sess.kstDate),
      platform: sess.platform,
      platformLabel: platformLabelKo(sess.platform, "bracket"),
      platformAppLabel: platformLabelKo(sess.platform, "app"),
      title: sess.title,
      status: sess.status,
      startAt: sess.startAt,
      cutoffAt: sess.cutoffAt,
      queueCutoffAt: sess.queueCutoffAt,
      endAt: sess.endAt,
      prizePoolKrw: 0,
      seed: sess.seed || 1,
      reshuffleCount: sess.reshuffleCount || 0,
      counts: {
        total: entries.length,
        active: fmtPreview.activeCount,
        waitlist: fmtPreview.waitlistCount,
      },
      format: sess.format || fmtPreview.format,
      formatLabel: sess.formatLabel || fmtPreview.label,
      canAutoFormNow: sess.status === "open" && now() >= sess.cutoffAt && fmtPreview.ok,
      entries: entries.map((e) => sanitizePublicEntry(e, includeDiscordId)).filter(Boolean),
      teams: (Array.isArray(sess.teams) ? sess.teams : []).map((t) => sanitizePublicTeam(t, includeDiscordId)),
      waitlist: (Array.isArray(sess.waitlist) ? sess.waitlist : []).map((w) => sanitizePublicEntry(w, includeDiscordId)).filter(Boolean),
      sixmen: (Array.isArray(sess.waitlist) ? sess.waitlist : []).map((w) => sanitizePublicEntry(w, includeDiscordId)).filter(Boolean),
      balanceMetrics: sess.balanceMetrics || null,
      obsUrl: obsPayload ? obsPayload.obsUrl : null,
      boardObsUrl: obsPayload ? obsPayload.boardObsUrl : null,
      obsPayload,
      v5SheetPayload,
      ...(sess.cancelledAt ? { cancelledAt: sess.cancelledAt, cancelReason: sess.cancelReason } : {}),
      ...(viewerDiscordId ? { me: mine ? { joined: true, pubgNick: mine.pubgNick, tierBadge: mine.tierBadge } : { joined: false } } : {}),
      updatedAt: sess.updatedAt,
    };
  }

  // 내부 팀 재계산 헬퍼 (스왑 / 식스맨 승격 후 팀장·팀명·목표점수·음성방·밸런스 지표 자동 갱신)
  function recalculateSessionTeams(session) {
    const plat = normalizePlatform(session.platform, "steam");
    const usedNames = new Set();
    const rawTeams = (Array.isArray(session.teams) ? session.teams : []).map((t) =>
      (Array.isArray(t.members) ? t.members : []).map((m, idx) =>
        normalizeFormationCandidate(m, idx, plat)
      )
    );
    session.teams = rawTeams.map((members, idx) =>
      buildFinalizedTeamObject(members, idx + 1, usedNames, plat, { guildId, voiceChannelIds })
    );
    session.balanceMetrics = evaluateBalancedTeams(rawTeams);
    return session;
  }

  // ── 1) GET /api/killrace/player-accounts?discordId=... ──
  async function getPlayerAccountsHandler(req, res) {
    try {
      const admin = checkAdminFailClosed(req);
      const viewer = typeof userOf === "function" ? userOf(req) : null;
      if (!admin && (!viewer || !viewer.id)) {
        return res.status(401).json({ ok: false, code: "unauthorized", error: { code: "unauthorized" } });
      }
      const queryDc = req.query && req.query.discordId ? String(req.query.discordId).trim() : null;
      const targetDc = admin ? (queryDc || (viewer && viewer.id ? String(viewer.id) : null)) : String(viewer.id);
      if (!admin && queryDc && queryDc !== String(viewer.id)) {
        return res.status(403).json({ ok: false, code: "forbidden", error: { code: "forbidden" } });
      }
      if (!targetDc) {
        return res.status(400).json({ ok: false, code: "bad_discord_id", error: { code: "bad_discord_id" } });
      }
      const snap = await dualAccounts.getPlayerAccounts(targetDc);
      if (!snap.ok) return res.status(400).json(snap);
      return res.json(snap);
    } catch (e) {
      log.warn("[killrace-unmanned] getPlayerAccounts failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 2) POST /api/killrace/player-accounts ──
  async function postPlayerAccountsHandler(req, res) {
    try {
      const admin = checkAdminFailClosed(req);
      const viewer = typeof userOf === "function" ? userOf(req) : null;
      if (!admin && (!viewer || !viewer.id)) {
        return res.status(401).json({ ok: false, code: "unauthorized", error: { code: "unauthorized" } });
      }
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const bodyDc = b.discordId != null && String(b.discordId).trim() ? String(b.discordId).trim() : null;
      if (!admin && bodyDc && bodyDc !== String(viewer.id)) {
        return res.status(403).json({ ok: false, code: "forbidden", error: { code: "forbidden" } });
      }
      const targetDc = admin ? (bodyDc || (viewer && viewer.id ? String(viewer.id) : null)) : String(viewer.id);
      const discordName = b.discordName != null
        ? String(b.discordName).trim()
        : (viewer && viewer.name ? String(viewer.name).trim() : null);

      // 비관리자의 임의 accountId body 주입 차단 (admin 전용 또는 서버 PUBG 검증 결과만 허용)
      const hasRawAccountId = b.accountId != null && String(b.accountId).trim() !== "";
      if (!admin && hasRawAccountId) {
        return res.status(403).json({
          ok: false,
          code: "account_id_admin_only",
          message: "accountId는 운영진 또는 서버 PUBG 검증으로만 설정할 수 있어요.",
          error: { code: "account_id_admin_only" },
        });
      }

      const r = await dualAccounts.registerPlayerAccount({
        discordId: targetDc,
        platform: b.platform,
        pubgNick: b.pubgNick ?? b.ign ?? b.pubgName,
        discordName,
        accountId: admin && hasRawAccountId ? String(b.accountId).trim() : null,
        verifyPubg: b.verifyPubg === true,
      });
      if (!r.ok) {
        return res.status(r.status || 400).json({
          ok: false,
          code: r.code,
          message: r.message,
          error: { code: r.code, message: r.message },
        });
      }
      return res.json({
        ...r,
        dmReply: buildFreeNickReply({ platform: r.platform, pubgNick: r.pubgNick, previousNick: r.previousNick }),
      });
    } catch (e) {
      log.warn("[killrace-unmanned] postPlayerAccounts failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 3) GET /api/killrace/auto/sessions ──
  async function getSessionsHandler(req, res) {
    try {
      const admin = checkAdminFailClosed(req);
      const viewer = typeof userOf === "function" ? userOf(req) : null;
      const viewerId = viewer && viewer.id ? String(viewer.id) : null;
      const qSlot = req.query && req.query.slot ? normalizeSlot(req.query.slot, null) : null;
      const qPlat = req.query && req.query.platform ? normalizePlatform(req.query.platform, null) : null;
      if (req.query && req.query.slot && !qSlot) {
        return res.status(400).json({ ok: false, code: "bad_slot", error: { code: "bad_slot" } });
      }
      if (req.query && req.query.platform && !qPlat) {
        return res.status(400).json({ ok: false, code: "bad_platform", error: { code: "bad_platform" } });
      }

      const state = await loadSessionsState();
      const targetSlots = qSlot ? [qSlot] : VALID_SLOTS;
      const targetPlats = qPlat ? [qPlat] : VALID_PLATFORMS;
      const sessions = [];
      const bySlot = {};
      for (const s of targetSlots) {
        for (const p of targetPlats) {
          const sess = ensureSlotSession(state, { slot: s, platform: p });
          const viewed = viewSession(sess, { includeDiscordId: admin, viewerDiscordId: viewerId });
          sessions.push(viewed);
          if (!bySlot[s]) bySlot[s] = {};
          bySlot[s][p] = viewed;
        }
      }
      const primaryPlat = qPlat || "steam";
      const recruitCard = buildRecruitCardPayload(
        bySlot.today && bySlot.today[primaryPlat] ? ensureSlotSession(state, { slot: "today", platform: primaryPlat }) : null,
        bySlot.tomorrow && bySlot.tomorrow[primaryPlat] ? ensureSlotSession(state, { slot: "tomorrow", platform: primaryPlat }) : null
      );
      return res.json({
        ok: true,
        channels: DISCORD_CHANNELS,
        buttons: UI_BUTTONS,
        sessions,
        bySlot,
        recruitCard,
      });
    } catch (e) {
      log.warn("[killrace-unmanned] getSessions failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 4) POST /api/killrace/auto/join ──
  async function postJoinHandler(req, res) {
    try {
      const admin = checkAdminFailClosed(req);
      const viewer = typeof userOf === "function" ? userOf(req) : null;
      if (!admin && (!viewer || !viewer.id)) {
        return res.status(401).json({ ok: false, code: "unauthorized", error: { code: "unauthorized" } });
      }
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      if (!slot) return res.status(400).json({ ok: false, code: "bad_slot", error: { code: "bad_slot" } });
      const platform = normalizePlatform(b.platform, "steam");
      if (!platform) return res.status(400).json({ ok: false, code: "bad_platform", error: { code: "bad_platform" } });

      const discordId = admin
        ? (b.discordId != null ? String(b.discordId).trim() : (viewer && viewer.id ? String(viewer.id) : null))
        : String(viewer.id);
      if (!discordId) {
        return res.status(400).json({ ok: false, code: "bad_discord_id", error: { code: "bad_discord_id" } });
      }

      const acct = await dualAccounts.getPlayerAccounts(discordId);
      if (!acct.ok) return res.status(400).json(acct);

      const requiredNick = platform === "kakao" ? acct.kakaoNick : acct.steamNick;
      if (!requiredNick) {
        return serial(async () => {
          const state = await loadSessionsState();
          const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
          if (!Array.isArray(sess.nickPromptedIds)) sess.nickPromptedIds = [];
          const alreadyPrompted = sess.nickPromptedIds.includes(discordId);
          if (!alreadyPrompted) {
            sess.nickPromptedIds.push(discordId);
            await saveSessionsState(state);
          }
          const ephemeralMessage = platform === "kakao"
            ? "📩 이번 회차는 카카오 배그(카배) 킬내기예요! 카배 닉네임이 아직 등록되지 않아 유비서가 방금 DM을 보냈어요. DM에 카배 닉네임 한 줄만 적어 답장해 주세요."
            : "📩 스팀 배그 닉네임이 아직 등록돼 있지 않아요! 유비서가 방금 DM을 보냈으니, DM에 스팀 닉네임 한 줄만 적어 답장해 주세요. 등록 즉시 참가 신청까지 완료돼요.";
          return res.status(409).json({
            ok: false,
            code: "no_registered_nick",
            platform,
            platformLabel: platformLabelKo(platform, "bracket"),
            prompt: "배그 닉 한 줄만 적어 주세요",
            shouldSendDm: !alreadyPrompted,
            dmContent: buildNickRequestDm(platform),
            ephemeralMessage,
            error: { code: "no_registered_nick", message: "배그 닉 한 줄만 적어 주세요" },
          });
        });
      }

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        if (sess.status === "cancelled") {
          return res.status(409).json({ ok: false, code: "session_cancelled", error: { code: "session_cancelled" } });
        }
        if (sess.status === "live" || sess.status === "finished") {
          return res.status(409).json({ ok: false, code: "session_closed", error: { code: "session_closed" } });
        }

        const existing = sess.entries.find((e) => e && String(e.discordId) === discordId);
        const tierResolved = resolveEffectiveTierForPlatform({
          platform,
          steamTier: acct.steamTier,
          kakaoTier: acct.kakaoTier,
          kakaoCompletedRounds: acct.kakaoTier != null ? 1 : 0,
          steamScore: acct.steamScore,
          kakaoScore: acct.kakaoScore,
        });

        if (existing) {
          const dupMsg = `ℹ️ 이미 ${slotLabelKo(slot)} ${platformLabelKo(platform, "bracket")} 킬내기에 신청돼 있어요. 취소하려면 [취소] 버튼을 눌러 주세요.`;
          return res.json({
            ok: true,
            alreadyJoined: true,
            entry: sanitizePublicEntry(existing, admin),
            ephemeralMessage: dupMsg,
            session: viewSession(sess, { includeDiscordId: admin, viewerDiscordId: discordId }),
          });
        }

        const cleanDcName = (b.discordName && String(b.discordName).trim())
          || acct.discordName
          || (viewer && viewer.name ? String(viewer.name).trim() : null)
          || stripClanPrefix(requiredNick);

        // 우선권 자가부여 차단: 비관리자 body의 priorDaySignup/fixedParticipant/nextRoundPriority는 무시하고
        // 서버 측 슬롯(내일 사전신청) 및 서버 저장 이력(state.nextRoundPriorityIds)만으로 판정
        const serverPriorDay = slot === "tomorrow" || kstDateOf(now(), 0) < String(sess.kstDate || "");
        const serverPriorityIds = Array.isArray(state.nextRoundPriorityIds) ? state.nextRoundPriorityIds.map(String) : [];
        const serverNextRoundPriority = serverPriorityIds.includes(discordId);

        const entry = {
          discordId,
          discordName: cleanDcName,
          displayName: cleanDcName,
          pubgNick: requiredNick,
          ign: requiredNick,
          steamNick: acct.steamNick,
          kakaoNick: acct.kakaoNick,
          platform,
          steamTier: acct.steamTier,
          kakaoTier: acct.kakaoTier,
          effectiveTier: tierResolved.effectiveTier,
          isOfficialTier: tierResolved.isOfficial,
          isPlacement: tierResolved.isPlacement,
          provisional: tierResolved.provisional,
          provisionalSource: tierResolved.provisionalSource,
          provisionalLabel: tierResolved.provisionalLabel,
          tierBadge: tierResolved.tierBadge,
          shortBadge: tierResolved.shortBadge,
          personalScore: tierResolved.score,
          goalAllotment: tierResolved.goalAllotment,
          baseAllotment: tierResolved.baseAllotment,
          personalQuota: tierResolved.personalQuota,
          deathPenaltyZeroContrib: tierResolved.deathPenaltyZeroContrib,
          registeredAt: now(),
          source: admin
            ? (["discord", "app", "web"].includes(b.source) ? b.source : "discord")
            : (["app", "web"].includes(b.source) ? b.source : "app"),
          priorDaySignup: admin
            ? (b.priorDaySignup === true || b.fixedParticipant === true || serverPriorDay)
            : serverPriorDay,
          nextRoundPriority: admin
            ? (b.nextRoundPriority === true || serverNextRoundPriority)
            : serverNextRoundPriority,
        };

        sess.entries.push(entry);
        sess.updatedAt = new Date(now()).toISOString();
        await saveSessionsState(state);

        const okMsg =
          `✅ ${slotLabelKo(slot)} ${kstHHMM(sess.startAt)} ${platformLabelKo(platform, "bracket")} 킬내기 참가 완료! `
          + `(계정: ${requiredNick} · ${tierResolved.tierBadge})\n`
          + "시작 30분 전에 팀 편성과 음성방 링크를 DM으로 보내 드릴게요.";

        return res.json({
          ok: true,
          alreadyJoined: false,
          entry: sanitizePublicEntry(entry, admin),
          ephemeralMessage: okMsg,
          session: viewSession(sess, { includeDiscordId: admin, viewerDiscordId: discordId }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] postJoin failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 5) POST /api/killrace/auto/cancel (참가자 취소 + 대기 식스맨 1순위 자동 승격) ──
  async function postCancelHandler(req, res) {
    try {
      const admin = checkAdminFailClosed(req);
      const viewer = typeof userOf === "function" ? userOf(req) : null;
      if (!admin && (!viewer || !viewer.id)) {
        return res.status(401).json({ ok: false, code: "unauthorized", error: { code: "unauthorized" } });
      }
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      if (!slot) return res.status(400).json({ ok: false, code: "bad_slot", error: { code: "bad_slot" } });
      const platform = normalizePlatform(b.platform, "steam");
      if (!platform) return res.status(400).json({ ok: false, code: "bad_platform", error: { code: "bad_platform" } });

      // IDOR 차단: 비관리자는 오직 본인 인증된 discordId만 취소 가능 (타인 discordId/pubgNick 지정 불가)
      const bodyDc = b.discordId != null && String(b.discordId).trim() ? String(b.discordId).trim() : null;
      if (!admin && bodyDc && bodyDc !== String(viewer.id)) {
        return res.status(403).json({ ok: false, code: "forbidden", error: { code: "forbidden" } });
      }
      const discordId = admin
        ? (bodyDc || (viewer && viewer.id ? String(viewer.id) : null))
        : String(viewer.id);
      // pubgNick 기반 타인 조회/취소는 admin 전용으로 엄격 제한
      const pubgNick = admin && (b.pubgNick || b.pubgName || b.ign)
        ? String(b.pubgNick || b.pubgName || b.ign).trim()
        : null;
      if (!discordId && !pubgNick) {
        return res.status(400).json({ ok: false, code: "need_identity", error: { code: "need_identity" } });
      }

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        if (sess.status === "live" || sess.status === "finished" || sess.status === "cancelled") {
          return res.status(409).json({
            ok: false,
            code: sess.status === "cancelled" ? "session_cancelled" : "session_closed",
            error: { code: sess.status === "cancelled" ? "session_cancelled" : "session_closed" },
          });
        }
        const idx = sess.entries.findIndex((e) => {
          if (!admin) {
            return !!(e.discordId && String(e.discordId) === discordId);
          }
          if (discordId && e.discordId && String(e.discordId) === discordId) return true;
          if (!bodyDc && pubgNick && String(e.pubgNick || "").toLowerCase() === pubgNick.toLowerCase()) return true;
          return false;
        });
        if (idx === -1) {
          return res.status(404).json({
            ok: false,
            code: "not_signed_up",
            ephemeralMessage: "ℹ️ 현재 신청된 킬내기 회차가 없어요.",
            error: { code: "not_signed_up" },
          });
        }

        const [removed] = sess.entries.splice(idx, 1);
        let promoted = null;
        let memberRemovedFromTeam = false;
        let formationReverted = false;

        // 이미 편성 완료 상태에서 취소 발생 시 유령 팀원 제거 + 대기 식스맨 승격 또는 팀장/목표점수 재계산(8명 미만 편성 보류)
        if (Array.isArray(sess.teams) && sess.teams.length > 0) {
          let foundTeamIdx = -1;
          let foundMemIdx = -1;
          for (let ti = 0; ti < sess.teams.length; ti++) {
            const mi = (sess.teams[ti].members || []).findIndex((m) =>
              (removed.discordId && m.discordId && String(m.discordId) === String(removed.discordId))
              || String(m.pubgNick || "").toLowerCase() === String(removed.pubgNick || "").toLowerCase()
            );
            if (mi !== -1) {
              foundTeamIdx = ti;
              foundMemIdx = mi;
              break;
            }
          }
          if (foundTeamIdx !== -1 && Array.isArray(sess.waitlist) && sess.waitlist.length > 0) {
            const nextSub = sess.waitlist.shift();
            sess.teams[foundTeamIdx].members[foundMemIdx] = nextSub;
            sess.waitlist.forEach((w, i) => {
              w.waitlistPriority = i + 1;
              w.subPriority = i + 1;
            });
            recalculateSessionTeams(sess);
            promoted = sanitizePublicEntry(nextSub, admin);
          } else if (foundTeamIdx !== -1) {
            // 대기 식스맨 없음 → 해당 팀에서 취소 멤버 즉시 제거 (유령 팀원 방지)
            sess.teams[foundTeamIdx].members.splice(foundMemIdx, 1);
            memberRemovedFromTeam = true;
            const remainingActive = sess.teams.reduce((sum, t) => sum + (Array.isArray(t.members) ? t.members.length : 0), 0);
            if (remainingActive < MIN_PLAYERS_TO_FORM) {
              // 8명 미만 인원 미달 → 편성 보류 상태로 원복
              const fmtNow = selectFormationFormat(sess.entries.length);
              sess.status = "open";
              sess.teams = [];
              sess.waitlist = [];
              sess.format = fmtNow.format;
              sess.formatLabel = fmtNow.label;
              sess.balanceMetrics = null;
              formationReverted = true;
            } else {
              // 8명 이상 유지 시 빈 팀 정리 + 팀장 자동 승격 + 팀 목표점수/음성방 재계산
              sess.teams = sess.teams.filter((t) => Array.isArray(t.members) && t.members.length > 0);
              recalculateSessionTeams(sess);
            }
          } else if (Array.isArray(sess.waitlist)) {
            sess.waitlist = sess.waitlist.filter((w) =>
              !((removed.discordId && w.discordId && String(w.discordId) === String(removed.discordId))
                || String(w.pubgNick || "").toLowerCase() === String(removed.pubgNick || "").toLowerCase())
            );
            sess.waitlist.forEach((w, i) => {
              w.waitlistPriority = i + 1;
              w.subPriority = i + 1;
            });
          }
        }

        sess.updatedAt = new Date(now()).toISOString();
        await saveSessionsState(state);

        return res.json({
          ok: true,
          removed: sanitizePublicEntry(removed, admin),
          ...(promoted ? { promoted } : {}),
          ...(memberRemovedFromTeam ? { memberRemovedFromTeam: true } : {}),
          ...(formationReverted ? { formationReverted: true, formationRevertedReason: "insufficient_players" } : {}),
          ephemeralMessage: `🗑️ ${slotLabelKo(slot)} ${platformLabelKo(platform, "bracket")} 킬내기 신청이 취소됐어요. 다시 참여하고 싶을 때 언제든 눌러 주세요.`,
          session: viewSession(sess, { includeDiscordId: admin, viewerDiscordId: discordId }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] postCancel failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // 경기 시작 전(open/formed) 상태만 편성·리셔플·스왑 허용 (live/finished/cancelled 일관 차단)
  function guardPreStartMutable(sess, res, actionLabel) {
    if (!sess) return true;
    if (sess.status === "live") {
      res.status(409).json({
        ok: false,
        code: "session_already_live",
        message: `이미 시작된 회차는 ${actionLabel}할 수 없어요.`,
        error: { code: "session_already_live", message: `이미 시작된 회차는 ${actionLabel}할 수 없어요.` },
      });
      return false;
    }
    if (sess.status === "finished") {
      res.status(409).json({
        ok: false,
        code: "session_finished",
        message: `이미 종료된 회차는 ${actionLabel}할 수 없어요.`,
        error: { code: "session_finished", message: `이미 종료된 회차는 ${actionLabel}할 수 없어요.` },
      });
      return false;
    }
    if (sess.status === "cancelled") {
      res.status(409).json({
        ok: false,
        code: "session_cancelled",
        message: `취소된 회차는 ${actionLabel}할 수 없어요.`,
        error: { code: "session_cancelled", message: `취소된 회차는 ${actionLabel}할 수 없어요.` },
      });
      return false;
    }
    return true;
  }

  // ── 6) POST /api/killrace/auto/form (관리자 전용 fail-closed · 자동 편성 확정 + v5 시트/OBS 어댑터 생성) ──
  async function postFormHandler(req, res) {
    if (!requireAdminMiddleware(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      if (!slot) return res.status(400).json({ ok: false, code: "bad_slot", error: { code: "bad_slot" } });
      const platform = normalizePlatform(b.platform, "steam");
      if (!platform) return res.status(400).json({ ok: false, code: "bad_platform", error: { code: "bad_platform" } });

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        if (!guardPreStartMutable(sess, res, "팀 편성")) return;

        const pool = Array.isArray(b.players) && b.players.length ? b.players : sess.entries;
        const seed = Number.isInteger(Number(b.seed)) && Number(b.seed) > 0 ? Number(b.seed) : (sess.seed || 1);
        const formed = formTeamsForSession(pool, { platform, seed, guildId, voiceChannelIds });
        if (!formed.ok) {
          return res.status(409).json({
            ...formed,
            error: { code: formed.code, message: formed.formatLabel },
          });
        }

        sess.status = "formed";
        sess.seed = seed;
        sess.format = formed.format;
        sess.formatLabel = formed.formatLabel;
        sess.teams = formed.teams;
        sess.waitlist = formed.waitlist;
        sess.balanceMetrics = formed.balanceMetrics;
        sess.updatedAt = new Date(now()).toISOString();
        await saveSessionsState(state);

        const v5SheetPayload = buildV5SheetSetupPayload(sess, { dryRun: b.dryRun !== false });
        const obsPayload = buildObsRacePayload(sess, { clancupBase });
        let v5SheetResult = null;
        if (typeof setupV5Sheet === "function") {
          v5SheetResult = await setupV5Sheet(v5SheetPayload).catch((err) => ({
            ok: false,
            error: String((err && err.message) || err).slice(0, 80),
          }));
        }

        const viewer = typeof userOf === "function" ? userOf(req) : null;
        await appendAudit({
          action: "form",
          sessionKey: sess.sessionKey,
          actorDiscordId: viewer && viewer.id ? String(viewer.id) : "admin",
          format: formed.format,
          teamCount: formed.teamCount,
          waitlistCount: formed.waitlistCount,
        });

        return res.json({
          ok: true,
          action: "form",
          formation: formed,
          v5SheetPayload,
          ...(v5SheetResult ? { v5SheetResult } : {}),
          obsPayload,
          formationCard: buildFormationCardPayload(sess),
          memberDms: buildFormationMemberDms(sess),
          voiceRoomRenames: sess.teams.map((t) => ({
            teamIndex: t.teamIndex,
            from: t.defaultVoiceRoom,
            to: t.voiceRoom,
          })),
          session: viewSession(sess, { includeDiscordId: true }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] postForm failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 7) POST /api/killrace/auto/admin/reshuffle ([팀 다시 섞기] · 관리자 fail-closed) ──
  async function postAdminReshuffleHandler(req, res) {
    if (!requireAdminMiddleware(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      const platform = normalizePlatform(b.platform, "steam");
      if (!slot || !platform) {
        return res.status(400).json({ ok: false, code: "bad_params", error: { code: "bad_params" } });
      }

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        if (!guardPreStartMutable(sess, res, "팀을 다시 섞기")) return;

        const pool = (Array.isArray(sess.teams) && sess.teams.length)
          ? [...sess.teams.flatMap((t) => t.members || []), ...(sess.waitlist || [])]
          : sess.entries;
        const prevTeams = (sess.teams || []).map((t) => ({ teamName: t.teamName, members: (t.members || []).map((m) => m.displayName) }));
        const nextSeed = Number.isInteger(Number(b.seed)) && Number(b.seed) > 0
          ? Number(b.seed)
          : (Number(sess.seed) || 1) + 1;

        const formed = formTeamsForSession(pool, { platform, seed: nextSeed, guildId, voiceChannelIds });
        if (!formed.ok) {
          return res.status(409).json({ ...formed, error: { code: formed.code } });
        }

        sess.status = "formed";
        sess.seed = nextSeed;
        sess.reshuffleCount = (Number(sess.reshuffleCount) || 0) + 1;
        sess.format = formed.format;
        sess.formatLabel = formed.formatLabel;
        sess.teams = formed.teams;
        sess.waitlist = formed.waitlist;
        sess.balanceMetrics = formed.balanceMetrics;
        sess.updatedAt = new Date(now()).toISOString();
        await saveSessionsState(state);

        const viewer = typeof userOf === "function" ? userOf(req) : null;
        await appendAudit({
          action: "reshuffle",
          sessionKey: sess.sessionKey,
          actorDiscordId: viewer && viewer.id ? String(viewer.id) : "admin",
          seed: nextSeed,
          beforeTeams: prevTeams,
          afterTeams: sess.teams.map((t) => ({ teamName: t.teamName, members: t.members.map((m) => m.displayName) })),
        });

        return res.json({
          ok: true,
          action: "reshuffle",
          seed: nextSeed,
          reshuffleCount: sess.reshuffleCount,
          formation: formed,
          formationCard: buildFormationCardPayload(sess),
          obsPayload: buildObsRacePayload(sess, { clancupBase }),
          v5SheetPayload: buildV5SheetSetupPayload(sess, { dryRun: true }),
          session: viewSession(sess, { includeDiscordId: true }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] admin reshuffle failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 8) POST /api/killrace/auto/admin/swap ([한 명 바꾸기] · 팀↔팀 & 팀↔식스맨 교체 + 자동 재계산) ──
  function findPlayerLoc(sess, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return null;
    const matchPlayer = (m) => {
      if (!m) return false;
      if (m.discordId && String(m.discordId).toLowerCase() === q) return true;
      if (m.pubgNick && String(m.pubgNick).toLowerCase() === q) return true;
      if (m.ign && String(m.ign).toLowerCase() === q) return true;
      if (m.displayName && String(m.displayName).toLowerCase() === q) return true;
      if (m.discordName && String(m.discordName).toLowerCase() === q) return true;
      return false;
    };
    for (let ti = 0; ti < (sess.teams || []).length; ti++) {
      const mems = sess.teams[ti].members || [];
      for (let mi = 0; mi < mems.length; mi++) {
        if (matchPlayer(mems[mi])) return { area: "team", teamIdx: ti, memberIdx: mi, player: mems[mi] };
      }
    }
    for (let wi = 0; wi < (sess.waitlist || []).length; wi++) {
      if (matchPlayer(sess.waitlist[wi])) return { area: "waitlist", waitIdx: wi, player: sess.waitlist[wi] };
    }
    return null;
  }

  async function postAdminSwapHandler(req, res) {
    if (!requireAdminMiddleware(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      const platform = normalizePlatform(b.platform, "steam");
      const playerA = b.playerA != null ? String(b.playerA).trim() : "";
      const playerB = b.playerB != null ? String(b.playerB).trim() : "";
      if (!slot || !platform || !playerA || !playerB || playerA.toLowerCase() === playerB.toLowerCase()) {
        return res.status(400).json({ ok: false, code: "bad_swap_params", error: { code: "bad_swap_params" } });
      }

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        if (!guardPreStartMutable(sess, res, "선수를 교체")) return;
        if (!Array.isArray(sess.teams) || !sess.teams.length) {
          return res.status(409).json({ ok: false, code: "not_formed_yet", error: { code: "not_formed_yet" } });
        }

        const locA = findPlayerLoc(sess, playerA);
        const locB = findPlayerLoc(sess, playerB);
        if (!locA || !locB) {
          return res.status(404).json({
            ok: false,
            code: "player_not_found",
            missing: [!locA ? playerA : null, !locB ? playerB : null].filter(Boolean),
            error: { code: "player_not_found" },
          });
        }

        const beforeTeams = sess.teams.map((t) => ({
          teamName: t.teamName,
          captainName: t.captainName,
          tierSum: t.tierSum,
          goalScore: t.goalScore,
          members: t.members.map((m) => m.displayName),
        }));

        // 교체 수행 (팀↔팀 또는 팀↔식스맨)
        const objA = locA.player;
        const objB = locB.player;
        if (locA.area === "team") sess.teams[locA.teamIdx].members[locA.memberIdx] = objB;
        else sess.waitlist[locA.waitIdx] = { ...objB, role: "waitlist", nextRoundPriority: true, penalty: 0 };

        if (locB.area === "team") sess.teams[locB.teamIdx].members[locB.memberIdx] = objA;
        else sess.waitlist[locB.waitIdx] = { ...objA, role: "waitlist", nextRoundPriority: true, penalty: 0 };

        if (Array.isArray(sess.waitlist)) {
          sess.waitlist.forEach((w, i) => {
            w.waitlistPriority = i + 1;
            w.subPriority = i + 1;
          });
        }

        // 팀장·팀명·목표점수·티어합·음성방 자동 재계산
        recalculateSessionTeams(sess);
        sess.updatedAt = new Date(now()).toISOString();
        await saveSessionsState(state);

        const viewer = typeof userOf === "function" ? userOf(req) : null;
        await appendAudit({
          action: "swap",
          sessionKey: sess.sessionKey,
          actorDiscordId: viewer && viewer.id ? String(viewer.id) : "admin",
          swapped: [objA.displayName || playerA, objB.displayName || playerB],
          beforeTeams,
          afterTeams: sess.teams.map((t) => ({
            teamName: t.teamName,
            captainName: t.captainName,
            tierSum: t.tierSum,
            goalScore: t.goalScore,
            members: t.members.map((m) => m.displayName),
          })),
        });

        return res.json({
          ok: true,
          action: "swap",
          swapped: [objA.displayName || playerA, objB.displayName || playerB],
          teams: sess.teams.map((t) => sanitizePublicTeam(t, true)),
          waitlist: (sess.waitlist || []).map((w) => sanitizePublicEntry(w, true)),
          balanceMetrics: sess.balanceMetrics,
          formationCard: buildFormationCardPayload(sess),
          obsPayload: buildObsRacePayload(sess, { clancupBase }),
          v5SheetPayload: buildV5SheetSetupPayload(sess, { dryRun: true }),
          session: viewSession(sess, { includeDiscordId: true }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] admin swap failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 9) POST /api/killrace/auto/admin/cancel ([취소] · 2단계 확인 + 사유 필수 + 음성방 원복) ──
  async function postAdminCancelHandler(req, res) {
    if (!requireAdminMiddleware(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      const platform = normalizePlatform(b.platform, "steam");
      if (!slot || !platform) {
        return res.status(400).json({ ok: false, code: "bad_params", error: { code: "bad_params" } });
      }
      const reason = b.reason != null ? String(b.reason).trim().slice(0, 200) : "";
      const confirmed = b.confirmCancel === true || b.confirm === true;
      if (!confirmed || !reason) {
        return res.status(400).json({
          ok: false,
          code: "cancel_confirmation_required",
          message: "회차 취소는 사유 입력과 2단계 확인(confirmCancel: true)이 필요해요.",
          error: { code: "cancel_confirmation_required" },
        });
      }

      return serial(async () => {
        const state = await loadSessionsState();
        const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
        const prevStatus = sess.status;
        const voiceRoomRestores = (sess.teams || []).map((t) => ({
          teamIndex: t.teamIndex,
          from: t.voiceRoom,
          to: defaultVoiceRoomName(t.teamIndex),
        }));

        sess.status = "cancelled";
        sess.cancelledAt = new Date(now()).toISOString();
        sess.cancelReason = reason;
        sess.updatedAt = sess.cancelledAt;
        await saveSessionsState(state);

        const viewer = typeof userOf === "function" ? userOf(req) : null;
        await appendAudit({
          action: "cancel",
          sessionKey: sess.sessionKey,
          actorDiscordId: viewer && viewer.id ? String(viewer.id) : "admin",
          prevStatus,
          reason,
        });

        return res.json({
          ok: true,
          action: "cancel",
          status: "cancelled",
          reason,
          cardBanner: "🚫 회차 취소됨",
          voiceRoomRestores,
          notifyParticipantCount: (sess.entries || []).length,
          session: viewSession(sess, { includeDiscordId: true }),
        });
      });
    } catch (e) {
      log.warn("[killrace-unmanned] admin cancel failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  // ── 10) POST /api/killrace/auto/aggregate (관리자 fail-closed · steam/kakao PUBG 집계 + 봇킬제외 + 벌칙 산출) ──
  async function postAggregateHandler(req, res) {
    if (!requireAdminMiddleware(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const slot = normalizeSlot(b.slot, "today");
      const platform = normalizePlatform(b.platform, "steam");
      if (!slot || !platform) {
        return res.status(400).json({ ok: false, code: "bad_params", error: { code: "bad_params" } });
      }
      const state = await loadSessionsState();
      const sess = ensureSlotSession(state, { slot, platform, sessionKey: b.sessionKey || null });
      const teams = Array.isArray(b.teams) && b.teams.length ? b.teams : sess.teams;
      if (!Array.isArray(teams) || !teams.length) {
        return res.status(409).json({ ok: false, code: "no_teams_to_aggregate", error: { code: "no_teams_to_aggregate" } });
      }

      const result = await aggregatePlatformEvent({
        platform,
        teams,
        windowStartMs: Number.isFinite(Number(b.windowStartMs)) ? Number(b.windowStartMs) : sess.startAt,
        windowEndMs: Number.isFinite(Number(b.windowEndMs)) ? Number(b.windowEndMs) : sess.endAt,
        queueCutoffMs: Number.isFinite(Number(b.queueCutoffMs)) ? Number(b.queueCutoffMs) : sess.queueCutoffAt,
        excludeBots: b.excludeBots !== false,
        pubgLookupPlayers,
        pubgFetchMatch,
        fetchTelemetry,
        nowMs: now(),
      });

      const resultCard = buildFinalResultCardPayload(result, {
        kstDate: sess.kstDate,
        penaltyText: b.penaltyText || "오늘의 벌칙 진행",
        kakaoFirstCompletions: Number(b.kakaoFirstCompletions) || 0,
      });

      return res.json({
        ...result,
        resultCard,
      });
    } catch (e) {
      log.warn("[killrace-unmanned] aggregate failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ ok: false, code: "internal_error", error: { code: "internal_error" } });
    }
  }

  function mount(app, { limiter, fallbackToLegacyCancel = false } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/player-accounts", ...mw, getPlayerAccountsHandler);
    app.post("/api/killrace/player-accounts", ...mw, postPlayerAccountsHandler);
    app.get("/api/killrace/auto/sessions", ...mw, getSessionsHandler);
    app.post("/api/killrace/auto/join", ...mw, postJoinHandler);
    if (fallbackToLegacyCancel) {
      app.post("/api/killrace/auto/cancel", ...mw, (req, res, next) => {
        const b = req.body && typeof req.body === "object" ? req.body : {};
        if (b.slot != null || b.sessionKey != null || b.unmanned === true) {
          return postCancelHandler(req, res);
        }
        return next();
      });
    } else {
      app.post("/api/killrace/auto/cancel", ...mw, postCancelHandler);
    }
    app.post("/api/killrace/auto/form", ...mw, postFormHandler);
    app.post("/api/killrace/auto/admin/reshuffle", ...mw, postAdminReshuffleHandler);
    app.post("/api/killrace/auto/admin/swap", ...mw, postAdminSwapHandler);
    app.post("/api/killrace/auto/admin/cancel", ...mw, postAdminCancelHandler);
    app.post("/api/killrace/auto/aggregate", ...mw, postAggregateHandler);
  }

  return {
    mount,
    dualAccounts,
    getPlayerAccountsHandler,
    postPlayerAccountsHandler,
    getSessionsHandler,
    postJoinHandler,
    postCancelHandler,
    postFormHandler,
    postAdminReshuffleHandler,
    postAdminSwapHandler,
    postAdminCancelHandler,
    postAggregateHandler,
    formTeamsForSession,
    buildV5SheetSetupPayload,
    buildObsRacePayload,
  };
}

module.exports = {
  UNMANNED_SESSIONS_KEY,
  UNMANNED_AUDIT_KEY,
  DEFAULT_CLANCUP_BASE,
  DEFAULT_APP_BASE,
  DEFAULT_GUILD_ID,
  DEFAULT_CUTOFF_BEFORE_MIN,
  MAX_TEAMS_LARGE,
  TEAM_SIZE,
  MIN_PLAYERS_TO_FORM,
  DISCORD_CHANNELS,
  TEAM_COLORS,
  KEYCAP_NUMS,
  VALID_SLOTS,
  UI_BUTTONS,
  ADMIN_FORBIDDEN_EPHEMERAL,
  normalizeSlot,
  slotLabelKo,
  makeSessionKey,
  voiceRoomNameForTeam,
  defaultVoiceRoomName,
  selectFormationFormat,
  formTeamsForSession,
  buildV5SheetSetupPayload,
  buildObsRacePayload,
  buildNickRequestDm,
  buildNickRegisteredDm,
  buildFreeNickReply,
  buildRecruitCardPayload,
  buildFormationCardPayload,
  buildFormationMemberDms,
  buildProgressNotification,
  buildFinalResultCardPayload,
  createUnmannedKillrace,
};
