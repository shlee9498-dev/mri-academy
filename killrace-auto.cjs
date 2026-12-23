"use strict";
// ═══════════════ GmI 킬내기 — 무인(오너리스) 자동화 엔진 · 앱↔디스코드 양방향 동기화 ═══════════════
// 소관: GmI(카지노 트랙) · 코드 소재만 mri-academy.
// DDL 추가 0건: 기존 ops_state('killrace:auto:current' · 'killrace:auto:schedule' · 'killrace:auto:history') +
//               event_defs · event_teams · clan_registry 만 사용.
// 팀 밸런싱: killrace-balancer.cjs(balanceTeams · computeCPS · SIXTH_MAN_HONOR_BONUS) 직접 연동.

const crypto = require("crypto");
const { balanceTeams, computeCPS, SIXTH_MAN_HONOR_BONUS } = require("./killrace-balancer.cjs");
const { OFFICIAL_SINCE_EVENT_ID, buildCareer, keyMaker, statsExcludeOf, STATS_EXCLUDE_KEY } = require("./killrace-career.cjs");
const {
  RELATIVE_TIER_LABELS,
  SUNEUNG_CUTOFFS,
  FIRST_PARTICIPATION_LABEL,
  TIER_TO_CPS_TABLE,
  tierToCpsPrior,
  computeOfficialTierTable,
  computeRelativeTiers,
} = require("./killrace-tier.cjs");
const { humanRows } = require("./killrace-detail.cjs");
const { normSheetUrl, VALID_TIME_CUT_MODES, VALID_PRIZE_SPLIT_MODES, PRIZE_POOL_MAX_KRW, tierDeathPenaltyOf } = require("./killrace.cjs");
const { computePrizeSplit, reconcileTeamReports, captainKey } = require("./killrace-captain.cjs");
const { enrichEntryTier, isValidSnowflake, buildDiscordThreadUrl } = require("./killrace-auto-sync.cjs");
const {
  lookupUserClanRegistry,
  lookupPubgNameClanRegistry,
  pickRegisteredAccount,
  loadEffectiveMerge,
} = require("./killrace-identity.cjs");

const AUTO_CURRENT_KEY = "killrace:auto:current";
const AUTO_SCHEDULE_KEY = "killrace:auto:schedule";
const AUTO_HISTORY_KEY = "killrace:auto:history";
const TIERS_KEY = "killrace:tiers";
const TIER_CONFIG_KEY = "killrace:tier_config";
const DEFAULT_DISCORD_GUILD_ID = "1404377122914701332";
const KST_MS = 9 * 3600 * 1000;
const CLANCUP_BASE_DEFAULT = "https://kill.mriacademy.gg";
const HISTORY_KEEP = 20;
const MAX_DAILY_OPENS = 3;
const HOLD_ROLE_ID = "1572267642973069375";
const INACTIVE_WARNING_MSG = "최근 7일 전적이 없는 닉이에요. 실제 플레이하는 스팀 닉인지 확인해 주세요!";
const DISCORD_SNOWFLAKE_RE = /^\d{5,25}$/;
const DISCORD_VOICE_URL_RE = /^https:\/\/discord\.com\/channels\/(\d{5,25})\/(\d{5,25})$/;
const ROOKIE_GRADE_RE = /텟생|^45$|45기|rookie/i;
const ROOKIE_SAFE_TIER = 7;
const VALID_RACE_PENALTIES = new Set(["none", "tier_scaled", "stored", "zero_contrib"]);
const normRacePenalty = (v) => (VALID_RACE_PENALTIES.has(v) ? v : "none");
const ACCEPTED_TIME_CUT_MODES = new Set(["hard", "start_only", "karaoke", "hard_cut"]);
const resolveEngineTimeCutMode = (raw) => {
  if (raw === "karaoke" || raw === "start_only") return "start_only";
  if (raw === "hard_cut" || raw === "hard") return "hard";
  return null;
};
const resolveTierTimeCutMode = (raw) => {
  if (raw === "karaoke" || raw === "start_only") return "karaoke";
  if (raw === "hard_cut" || raw === "hard") return "hard_cut";
  return "karaoke";
};
// 시간 컷 판정 순수 함수 — 'karaoke'(안1: 2시간 경과 후 새 판만 금지, 진행 중 판 끝까지 인정) vs 'hard_cut'(안2: 도중 컷 유지)
function evaluateMatchTimeCutoff({ startedAtMs, endedAtMs = null, eventStartMs, eventEndMs, timeCutMode = "karaoke", startGraceMs = 59_000, hardEndToleranceMs = 60_000 } = {}) {
  const mode = resolveTierTimeCutMode(timeCutMode);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(eventStartMs) || !Number.isFinite(eventEndMs)) {
    return { allowed: false, mode, reason: "bad_timestamp" };
  }
  if (startedAtMs < eventStartMs) {
    return { allowed: false, mode, reason: "before_start" };
  }
  if (mode === "karaoke") {
    // 노래방룰: 마감 시각(+59초 큐 유예) 이전 시작한 판은 종료 시각과 무관하게 끝까지 인정
    const allowed = startedAtMs < eventEndMs + startGraceMs + 1000;
    return { allowed, mode, engineMode: "start_only", reason: allowed ? "ok_karaoke" : "started_after_cutoff" };
  }
  // hard_cut: 시작도 마감 전 + 종료도 마감(+60초 허용 오차) 이내
  if (startedAtMs >= eventEndMs) {
    return { allowed: false, mode, engineMode: "hard", reason: "started_after_cutoff" };
  }
  if (endedAtMs != null && Number.isFinite(endedAtMs) && endedAtMs > eventEndMs + hardEndToleranceMs) {
    return { allowed: false, mode, engineMode: "hard", reason: "ended_after_hard_cutoff" };
  }
  return { allowed: true, mode, engineMode: "hard", reason: "ok_hard_cut" };
}

// 일정 예외/미개최 정본 (q_1797135 §2: 12/13(일) 22시 2회차 미개최 · 클랜회의)
const SCHEDULE_OVERRIDES = Object.freeze([
  Object.freeze({
    date: "2026-12-13",
    dayOfWeek: "일",
    startHHMM: "22:00",
    roundIndex: 2,
    held: false,
    status: "cancelled",
    reason: "클랜회의",
  }),
]);

function findScheduleOverride(kstDate, startHHMM) {
  return SCHEDULE_OVERRIDES.find((o) => o.date === kstDate && o.startHHMM === startHHMM) || null;
}
const isHighTierPenaltyMember = (m) => {
  const g = String((m && m.grade) || "").trim().toUpperCase();
  if (g === "G") return true;
  const t = m && m.tier != null && m.tier !== "" ? Number(m.tier) : NaN;
  return Number.isFinite(t) && t > 0 && t <= 2;
};

const DEFAULT_SCHEDULE = Object.freeze({
  enabled: false,
  days: Object.freeze([0, 1, 2, 3, 4, 5, 6]),   // 매일 지원 (일~토)
  startHHMM: "20:30",
  durationMin: 120,
  openBeforeMin: 180,
  scoring: "race",
  racePenalty: "none",
  lateRevive: "penalty",
  boostSeqs: Object.freeze([5, 7]),
  boostMul: 1.5,
  discordChannelId: null,
  timeCutMode: "start_only",
  prizePoolKrw: 0,
  prizeSplitMode: "attainment",
});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round(v * 100) / 100;
const pad2 = (n) => String(n).padStart(2, "0");

function kstDateStr(ms) {
  const d = new Date(ms + KST_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function kstDow(ms) {
  return new Date(ms + KST_MS).getUTCDay();
}
function kstMd(ms) {
  const d = new Date(ms + KST_MS);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}
function atKstMs(dayStr, hhmm) {
  return Date.parse(`${dayStr}T${hhmm}:00+09:00`);
}
function parseMs(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v === "string" && v.trim()) return Date.parse(v.trim());
  return NaN;
}

// ═══════════════ 순수 헬퍼 (단위 테스트 대상) ═══════════════

function normSnowflakeId(raw) {
  if (raw == null || typeof raw === "boolean" || typeof raw === "object") return null;
  const s = String(raw).trim();
  return DISCORD_SNOWFLAKE_RE.test(s) ? s : null;
}

// Discord 음성방 딥링크 엄격 검증 (https://discord.com/channels/<guildId>/<channelId> 만 허용 · XSS/오픈리다이렉트 차단)
function normDiscordVoiceUrl(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return DISCORD_VOICE_URL_RE.test(s) ? s : null;
}

// 45기 텟생 / 첫 참가자 감지 (명시적 isRookie · 등급 텟생/45기/rookie · 전적 0판 + 저티어 첫 참가자)
function isRookiePlayer(p, careerHit = null) {
  if (!p || typeof p !== "object") return false;
  if (p.isRookie === true) return true;
  const grade = String(p.grade || p.clanGrade || "").trim();
  if (grade && ROOKIE_GRADE_RE.test(grade)) return true;
  const careerGames = careerHit != null
    ? (Number(careerHit.games) || 0)
    : (p.career && typeof p.career === "object" ? (Number(p.career.games) || 0) : (Number(p.games) || 0));
  const hasNoCareer = careerGames === 0;
  const tierNum = p.tier != null && p.tier !== "" ? Number(p.tier) : NaN;
  if (hasNoCareer && Number.isFinite(tierNum) && tierNum >= ROOKIE_SAFE_TIER && p.isFirstTime === true) {
    return true;
  }
  return false;
}

// 팀별 음성방 이름 · 채널 ID · 딥링크 URL 정규화
function resolveTeamVoice({ idx, dbTeamName, label, voiceRooms, voiceLinks, guildId }) {
  const teamIndex = idx + 1;
  const defaultRoom = voiceRooms[idx] ? String(voiceRooms[idx]).trim().slice(0, 40) : `🔫│킬내기 ${teamIndex}팀`;
  let link = null;
  if (Array.isArray(voiceLinks)) {
    link = voiceLinks.find((item) => item && typeof item === "object" && Number(item.teamIndex) === teamIndex) || null;
    if (!link && idx < voiceLinks.length) {
      const candidate = voiceLinks[idx];
      if (candidate != null && (typeof candidate !== "object" || candidate.teamIndex == null)) {
        link = candidate;
      }
    }
  } else if (voiceLinks && typeof voiceLinks === "object") {
    const keys = [String(teamIndex), dbTeamName, label, defaultRoom].filter(Boolean);
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(voiceLinks, k)) {
        link = voiceLinks[k];
        break;
      }
    }
  }

  let voiceRoom = defaultRoom;
  let voiceChannelId = null;
  let voiceUrl = null;
  const baseGuildId = normSnowflakeId(guildId);

  if (typeof link === "string") {
    const validUrl = normDiscordVoiceUrl(link);
    if (validUrl) {
      voiceUrl = validUrl;
      const m = DISCORD_VOICE_URL_RE.exec(validUrl);
      if (m) voiceChannelId = m[2];
    } else {
      const chId = normSnowflakeId(link);
      if (chId) {
        voiceChannelId = chId;
        if (baseGuildId) voiceUrl = normDiscordVoiceUrl(`https://discord.com/channels/${baseGuildId}/${chId}`);
      }
    }
  } else if (link && typeof link === "object") {
    if (link.voiceRoom != null && String(link.voiceRoom).trim()) {
      voiceRoom = String(link.voiceRoom).trim().slice(0, 40);
    }
    voiceChannelId = normSnowflakeId(link.voiceChannelId);
    const hasRawUrl = link.voiceUrl != null && String(link.voiceUrl).trim() !== "";
    if (hasRawUrl) {
      voiceUrl = normDiscordVoiceUrl(link.voiceUrl);
      if (!voiceChannelId && voiceUrl) {
        const m = DISCORD_VOICE_URL_RE.exec(voiceUrl);
        if (m) voiceChannelId = m[2];
      }
    } else if (voiceChannelId) {
      const gId = normSnowflakeId(link.guildId) || baseGuildId;
      if (gId) voiceUrl = normDiscordVoiceUrl(`https://discord.com/channels/${gId}/${voiceChannelId}`);
    }
  }

  return { voiceRoom, voiceChannelId, voiceUrl };
}

// 팀 목표 점수 + 팀원별 할당 점수(quotaPts) · 목표 킬(quotaKills)
// 9회 실측(114 ~ 156점) 기준: 4인 120분 기준 100 ~ 180점 범위로 클램프, 팀원 할당 합 === goal 보장
function computeTeamGoalAndQuotas(team, { durationMin = 120, basePtsPerCps = 4.65 } = {}) {
  const rawMembers = Array.isArray(team && team.members) ? team.members : Array.isArray(team) ? team : [];
  const dur = clamp(Number(durationMin) || 120, 30, 360);
  const timeFactor = dur / 120;
  const ptsPerCps = Number.isFinite(Number(basePtsPerCps)) && Number(basePtsPerCps) > 0 ? Number(basePtsPerCps) : 4.65;

  const enriched = rawMembers.map((m) => {
    let cps = Number(m && m.cps);
    if (!Number.isFinite(cps) || cps <= 0) {
      const prior = m && m.tier != null ? tierToCpsPrior(m.tier) : null;
      cps = computeCPS(prior != null ? { ...m, bpiScore: prior } : m).cps;
    }
    return { ...m, cps: round2(cps) };
  });

  const totalCps = enriched.reduce((s, m) => s + m.cps, 0);
  const isDuo = enriched.length > 0 && enriched.length <= 2;
  const minGoal = Math.round((isDuo ? 55 : 100) * timeFactor);
  const maxGoal = Math.round((isDuo ? 110 : 180) * timeFactor);
  const rawGoal = Math.round(totalCps * ptsPerCps * timeFactor);
  const goal = enriched.length ? clamp(rawGoal, minGoal, maxGoal) : 0;

  if (!enriched.length) return { goal: 0, totalCps: 0, members: [] };

  // Largest-remainder 분배로 팀원별 quotaPts 합이 정확히 goal 이 되게 맞춤
  const weights = enriched.map((m) => Math.max(1, m.cps));
  const wSum = weights.reduce((s, w) => s + w, 0);
  const exact = weights.map((w) => (goal * w) / wSum);
  const floors = exact.map((x) => Math.floor(x));
  let rem = goal - floors.reduce((s, x) => s + x, 0);
  const order = exact
    .map((x, idx) => ({ idx, frac: x - floors[idx], w: weights[idx] }))
    .sort((a, b) => b.frac - a.frac || b.w - a.w || a.idx - b.idx);
  for (let i = 0; i < rem && i < order.length; i++) {
    floors[order[i].idx] += 1;
  }

  const members = enriched.map((m, i) => {
    const quotaPts = floors[i];
    const quotaKills = Math.max(1, Math.round(quotaPts * 0.45));
    return { ...m, quotaPts, quotaKills };
  });

  return { goal, totalCps: round2(totalCps), members };
}

// KST 기준 자동 세션 오픈 판단 (순수 함수)
function shouldAutoOpenNow(schedule, currentSession, nowMs) {
  const sch = normSchedule(schedule);
  if (!sch.enabled) return { open: false, reason: "disabled" };
  if (!Number.isFinite(nowMs)) return { open: false, reason: "bad_time" };

  const todayKst = kstDateStr(nowMs);
  const dow = kstDow(nowMs);
  if (!sch.days.includes(dow)) return { open: false, reason: "day_off", kstDate: todayKst, dow };
  const override = findScheduleOverride(todayKst, sch.startHHMM);
  if (override && override.held === false) {
    return {
      open: false,
      reason: "cancelled_override",
      kstDate: todayKst,
      startHHMM: sch.startHHMM,
      overrideReason: override.reason,
    };
  }

  const startAt = atKstMs(todayKst, sch.startHHMM);
  const openAt = startAt - sch.openBeforeMin * 60000;
  const endAt = startAt + sch.durationMin * 60000;
  if (nowMs < openAt) return { open: false, reason: "too_early", kstDate: todayKst, openAt, startAt };
  if (nowMs >= startAt) return { open: false, reason: "past_start", kstDate: todayKst, startAt };

  if (currentSession && typeof currentSession === "object") {
    if (currentSession.kstDate === todayKst) {
      return { open: false, reason: "already_opened_today", kstDate: todayKst };
    }
    if (currentSession.status === "open" || currentSession.status === "live") {
      return { open: false, reason: "active_session_exists", kstDate: todayKst };
    }
  }
  return { open: true, kstDate: todayKst, openAt, startAt, endAt };
}

function countTodayOpens(history, cur, todayKst) {
  const items = [];
  if (cur && typeof cur === "object") items.push(cur);
  if (Array.isArray(history)) items.push(...history);
  const seenSid = new Set();
  const seenEv = new Set();
  let count = 0;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const itemDay = Number.isFinite(item.openedAt) ? kstDateStr(item.openedAt) : item.kstDate;
    if (itemDay !== todayKst) continue;
    const sid = item.sessionId ? String(item.sessionId) : null;
    const evId = item.eventId != null ? String(item.eventId) : null;
    if ((sid && seenSid.has(sid)) || (evId && seenEv.has(evId))) {
      if (sid) seenSid.add(sid);
      if (evId) seenEv.add(evId);
      continue;
    }
    if (sid) seenSid.add(sid);
    if (evId) seenEv.add(evId);
    count += 1;
  }
  return count;
}

// 스케줄 정규화
function normSchedule(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const days = Array.isArray(v.days)
    ? [...new Set(v.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [...DEFAULT_SCHEDULE.days];
  const startHHMM = typeof v.startHHMM === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.startHHMM.trim())
    ? v.startHHMM.trim() : DEFAULT_SCHEDULE.startHHMM;
  const durationMin = Number.isInteger(Number(v.durationMin)) && Number(v.durationMin) >= 30 && Number(v.durationMin) <= 360
    ? Number(v.durationMin) : DEFAULT_SCHEDULE.durationMin;
  const openBeforeMin = Number.isInteger(Number(v.openBeforeMin)) && Number(v.openBeforeMin) >= 15 && Number(v.openBeforeMin) <= 720
    ? Number(v.openBeforeMin) : DEFAULT_SCHEDULE.openBeforeMin;
  const scoring = v.scoring === "classic" ? "classic" : "race";
  const racePenalty = normRacePenalty(v.racePenalty);
  const lateRevive = ["penalty", "flag", "off"].includes(v.lateRevive) ? v.lateRevive : DEFAULT_SCHEDULE.lateRevive;
  const boostSeqs = Array.isArray(v.boostSeqs) && v.boostSeqs.length && v.boostSeqs.every((x) => Number.isInteger(Number(x)) && Number(x) >= 1 && Number(x) <= 50)
    ? [...new Set(v.boostSeqs.map(Number))].sort((a, b) => a - b)
    : [...DEFAULT_SCHEDULE.boostSeqs];
  const boostMul = Number.isFinite(Number(v.boostMul)) && Number(v.boostMul) >= 1 && Number(v.boostMul) <= 3
    ? Number(v.boostMul) : DEFAULT_SCHEDULE.boostMul;
  const discordChannelId = typeof v.discordChannelId === "string" && /^\d{5,25}$/.test(v.discordChannelId.trim())
    ? v.discordChannelId.trim() : null;
  const rawTimeCut = v.timeCutMode !== undefined ? v.timeCutMode : v.time_cut_mode;
  const resolvedTimeCut = resolveEngineTimeCutMode(rawTimeCut);
  const timeCutMode = resolvedTimeCut || (VALID_TIME_CUT_MODES.has(rawTimeCut) ? rawTimeCut : DEFAULT_SCHEDULE.timeCutMode);
  const rawPool = v.prizePoolKrw !== undefined ? v.prizePoolKrw : v.prize_pool_krw;
  const poolNum = rawPool !== null && rawPool !== "" && typeof rawPool !== "boolean" ? Number(rawPool) : NaN;
  const prizePoolKrw = Number.isInteger(poolNum) && poolNum >= 0 && poolNum <= PRIZE_POOL_MAX_KRW
    ? poolNum : DEFAULT_SCHEDULE.prizePoolKrw;
  const rawSplit = v.prizeSplitMode !== undefined ? v.prizeSplitMode : v.prize_split_mode;
  const prizeSplitMode = VALID_PRIZE_SPLIT_MODES.has(rawSplit) ? rawSplit : DEFAULT_SCHEDULE.prizeSplitMode;
  return {
    enabled: v.enabled === true,
    days,
    startHHMM,
    durationMin,
    openBeforeMin,
    scoring,
    racePenalty,
    lateRevive,
    boostSeqs,
    boostMul,
    discordChannelId,
    timeCutMode,
    prizePoolKrw,
    prizeSplitMode,
  };
}

function captainShortOf(ign) {
  const s = String(ign || "").trim().replace(/^gmi[_\-\s]+/i, "").trim();
  return (s || String(ign || "팀").trim()).slice(0, 12);
}

function computeCounts(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let confirmed = 0;
  let sixmanWait = 0;
  let checkedIn = 0;
  for (const e of list) {
    if (e.role === "sixman_wait") sixmanWait += 1;
    else confirmed += 1;
    if (e.checkedIn) checkedIn += 1;
  }
  return { total: list.length, confirmed, sixmanWait, waitlist: sixmanWait, waiting: sixmanWait, checkedIn };
}

// 공개 응답 정제 — 실명 · 계좌 · 은행 · 전화번호 · 비인가 discordId 절대 제외
function sanitizeEntry(e, includeDiscordId = false) {
  if (!e || typeof e !== "object") return null;
  return {
    ...(includeDiscordId ? { discordId: e.discordId ? String(e.discordId) : null } : {}),
    discordName: e.discordName ? String(e.discordName).slice(0, 40) : null,
    pubgName: String(e.pubgName || "").slice(0, 40),
    role: e.role === "sixman_wait" ? "sixman_wait" : "confirmed",
    checkedIn: !!e.checkedIn,
    checkedInAt: Number.isFinite(e.checkedInAt) ? e.checkedInAt : null,
    registeredAt: Number.isFinite(e.registeredAt) ? e.registeredAt : null,
    source: e.source === "app" ? "app" : "discord",
    grade: e.grade ? String(e.grade).slice(0, 12) : null,
    tier: Number.isFinite(Number(e.tier)) && e.tier !== null && e.tier !== "" && typeof e.tier !== "boolean"
      ? Number(e.tier)
      : (typeof e.tier === "string" && e.tier.trim() ? e.tier.trim().slice(0, 16) : null),
    platform: e.platform === "kakao" ? "kakao" : "steam",
    clanVerified: e.clanVerified === true,
    ...(e.isRookie ? { isRookie: true } : {}),
    ...(e.inactiveWarning ? { inactiveWarning: String(e.inactiveWarning) } : {}),
  };
}

// 공식 시즌(event_id >= OFFICIAL_SINCE_EVENT_ID) 전적 우선 · 공식 기록이 아직 없는 선수만 베타 시즌(1~8회) 참고 폴백
function resolveCareerBySeason({ officialPlayers = [], betaPlayers = [] } = {}) {
  const byIgn = new Map();
  const add = (list, season) => {
    for (const p of Array.isArray(list) ? list : []) {
      if (!p || !(Number(p.games) > 0)) continue;
      const entry = { ...p, careerSeason: season };
      const primary = String(p.ign || "").trim().toLowerCase();
      if (primary && !byIgn.has(primary)) byIgn.set(primary, entry);
      for (const alias of Array.isArray(p.aka) ? p.aka : []) {
        const low = String(alias || "").trim().toLowerCase();
        if (low && !byIgn.has(low)) byIgn.set(low, entry);
      }
    }
  };
  add(officialPlayers, "official");
  add(betaPlayers, "beta");
  return byIgn;
}

function sanitizeTeam(t) {
  if (!t || typeof t !== "object") return null;
  return {
    teamIndex: t.teamIndex || null,
    name: String(t.name || ""),
    displayName: String(t.displayName || t.name || ""),
    platform: t.platform === "kakao" ? "kakao" : "steam",
    goal: Number.isFinite(Number(t.goal)) ? Number(t.goal) : null,
    totalCps: Number.isFinite(Number(t.totalCps)) ? Number(t.totalCps) : null,
    voiceRoom: t.voiceRoom ? String(t.voiceRoom) : null,
    voiceChannelId: normSnowflakeId(t.voiceChannelId),
    voiceUrl: normDiscordVoiceUrl(t.voiceUrl),
    ...(t.fallback3Man ? { fallback3Man: true } : {}),
    members: (Array.isArray(t.members) ? t.members : []).map((m) => {
      const quotaPts = Number.isFinite(Number(m.quotaPts ?? m.quota)) ? Number(m.quotaPts ?? m.quota) : null;
      const quotaKills = Number.isFinite(Number(m.quotaKills ?? m.targetKills)) ? Number(m.quotaKills ?? m.targetKills) : null;
      return {
        slot: Number(m.slot) || 0,
        ign: String(m.ign || m.pubgName || ""),
        discordName: m.discordName ? String(m.discordName) : null,
        cps: Number.isFinite(Number(m.cps)) ? Number(m.cps) : null,
        tier: Number.isFinite(Number(m.tier)) && m.tier !== null && m.tier !== "" ? Number(m.tier) : null,
        deathPenalty: Number.isFinite(Number(m.deathPenalty)) ? Number(m.deathPenalty) : null,
        quotaPts,
        quota: quotaPts,
        quotaKills,
        targetKills: quotaKills,
        ...(m.isRookie ? { isRookie: true } : {}),
        ...(m.isRookieStarter ? { isRookieStarter: true } : {}),
        ...(m.isFirstTime ? { isFirstTime: true } : {}),
        ...(m.careerSeason ? { careerSeason: m.careerSeason } : {}),
      };
    }),
  };
}

function sanitizeSixman(m) {
  if (!m || typeof m !== "object") return null;
  return {
    ign: String(m.ign || m.pubgName || ""),
    discordName: m.discordName ? String(m.discordName) : null,
    subPriority: Number(m.subPriority) || 1,
    nextRoundPriority: true,
    honorBonusPoints: Number.isFinite(Number(m.honorBonusPoints)) ? Number(m.honorBonusPoints) : SIXTH_MAN_HONOR_BONUS,
  };
}

function sanitizeSession(s, optsOrInclude = {}) {
  if (!s || typeof s !== "object") return null;
  const opts = typeof optsOrInclude === "boolean"
    ? { includeDiscordId: optsOrInclude }
    : (optsOrInclude && typeof optsOrInclude === "object" ? optsOrInclude : {});
  const includeDiscordId = !!opts.includeDiscordId;
  const viewerDiscordId = opts.viewerDiscordId ? String(opts.viewerDiscordId) : null;
  const rawEntries = Array.isArray(s.entries) ? s.entries : [];
  const entries = rawEntries.map((e) => sanitizeEntry(e, includeDiscordId)).filter(Boolean);
  let me = null;
  let myCaptainToken = null;
  let myTeamName = null;
  let myTeamDisplayName = null;
  if (viewerDiscordId) {
    const mine = rawEntries.find((e) => e && e.discordId && String(e.discordId) === viewerDiscordId);
    me = mine
      ? { signedUp: true, role: mine.role === "sixman_wait" ? "sixman_wait" : "confirmed", checkedIn: !!mine.checkedIn, pubgName: String(mine.pubgName || "") }
      : { signedUp: false };
    const tokens = (opts && opts.liveTokens && typeof opts.liveTokens === "object")
      ? opts.liveTokens
      : (s.liveTokens && typeof s.liveTokens === "object" ? s.liveTokens : null);
    if (s.status === "live" && tokens && Array.isArray(s.teams)) {
      const myIgnLow = mine && mine.clanVerified === true && mine.pubgName ? String(mine.pubgName).trim().toLowerCase() : null;
      const myTeam = s.teams.find((t) =>
        t && Array.isArray(t.members) && t.members.some((m) =>
          (m && m.discordId && String(m.discordId) === viewerDiscordId) ||
          (myIgnLow && m && m.ign && String(m.ign).trim().toLowerCase() === myIgnLow)
        )
      );
      if (myTeam && Object.prototype.hasOwnProperty.call(tokens, myTeam.name) && typeof tokens[myTeam.name] === "string" && tokens[myTeam.name]) {
        myCaptainToken = tokens[myTeam.name];
        myTeamName = myTeam.name;
        myTeamDisplayName = myTeam.displayName || myTeam.name;
      }
    }
  }
  const rev = s.rev != null && s.rev !== "" && Number.isInteger(Number(s.rev)) && Number(s.rev) >= 0 ? Number(s.rev) : 0;
  const updatedAt = typeof s.updatedAt === "string" && s.updatedAt.trim() ? s.updatedAt.trim() : null;
  const discordForumId = isValidSnowflake(s.discordForumId) ? String(s.discordForumId).trim() : null;
  const discordThreadId = isValidSnowflake(s.discordThreadId) ? String(s.discordThreadId).trim() : null;
  const discordMessageId = isValidSnowflake(s.discordMessageId) ? String(s.discordMessageId).trim() : null;
  const resolvedGuildId = (opts.guildId && isValidSnowflake(opts.guildId) ? String(opts.guildId).trim() : null)
    || (s.discordGuildId && isValidSnowflake(s.discordGuildId) ? String(s.discordGuildId).trim() : null)
    || DEFAULT_DISCORD_GUILD_ID;
  const discordThreadUrl = discordThreadId ? buildDiscordThreadUrl(resolvedGuildId, discordThreadId) : null;
  return {
    sessionId: s.sessionId || null,
    rev,
    updatedAt,
    title: s.title || "",
    kstDate: s.kstDate || null,
    status: s.status || "open",
    startAt: Number.isFinite(s.startAt) ? s.startAt : null,
    endAt: Number.isFinite(s.endAt) ? s.endAt : null,
    checkinAt: Number.isFinite(s.checkinAt) ? s.checkinAt : null,
    durationMin: Number(s.durationMin) || 120,
    scoring: s.scoring === "classic" ? "classic" : "race",
    racePenalty: normRacePenalty(s.racePenalty),
    boostSeqs: Array.isArray(s.boostSeqs) ? s.boostSeqs : [5, 7],
    boostMul: Number.isFinite(Number(s.boostMul)) ? Number(s.boostMul) : 1.5,
    lateRevive: s.lateRevive || "penalty",
    timeCutMode: s.timeCutMode === "hard" ? "hard" : "start_only",
    prizePoolKrw: 0,
    prizeSplitMode: VALID_PRIZE_SPLIT_MODES.has(s.prizeSplitMode) ? s.prizeSplitMode : "attainment",
    sheetUrl: normSheetUrl(s.sheetUrl),
    autoOpened: !!s.autoOpened,
    openedAt: Number.isFinite(s.openedAt) ? s.openedAt : null,
    launchedAt: Number.isFinite(s.launchedAt) ? s.launchedAt : null,
    eventId: s.eventId != null ? Number(s.eventId) : null,
    boardUrl: s.boardUrl || null,
    obsUrl: s.obsUrl || null,
    ...(discordThreadUrl ? { discordThreadUrl } : {}),
    ...(includeDiscordId ? { discordForumId, discordThreadId, discordMessageId } : {}),
    entries,
    counts: computeCounts(entries),
    teams: (Array.isArray(s.teams) ? s.teams : []).map(sanitizeTeam).filter(Boolean),
    sixmen: (Array.isArray(s.sixmen) ? s.sixmen : []).map(sanitizeSixman).filter(Boolean),
    ...(me ? { me } : {}),
    ...(myCaptainToken ? { myCaptainToken, myTeamName, myTeamDisplayName } : {}),
    ...(Array.isArray(s.warnings) && s.warnings.length ? { warnings: s.warnings } : {}),
  };
}

function sanitizeSchedulePublic(sch) {
  const s = normSchedule(sch);
  return {
    enabled: s.enabled,
    days: s.days,
    startHHMM: s.startHHMM,
    durationMin: s.durationMin,
    openBeforeMin: s.openBeforeMin,
    scoring: s.scoring,
    racePenalty: s.racePenalty,
    timeCutMode: s.timeCutMode,
    prizePoolKrw: s.prizePoolKrw,
    prizeSplitMode: s.prizeSplitMode,
  };
}

// ═══════════════ HTTP · 자동화 엔진 ═══════════════
// deps: killrace · opsGet(key) · opsSet(key, val) · sbSelect?(table, q) ·
//       userOf?(req) · memberOf?(discordId) · isHost(req) · isOwner?(req) · isOpener?(req) ·
//       clancupBase? · now?() · log?
function createAuto(deps) {
  const { killrace } = deps;
  const sbSelect = deps.sbSelect || null;
  const opsGet = deps.opsGet || (async (key) => {
    if (!sbSelect) return null;
    const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length ? rows[0].value : null;
  });
  const opsSet = deps.opsSet || (async (key, value) => {
    if (typeof deps.sbUpsert !== "function") throw new Error("no_opsSet");
    return deps.sbUpsert("ops_state", { key, value, updated_at: new Date(now()).toISOString() }, "key");
  });
  const userOf = deps.userOf || (() => null);
  const memberOf = deps.memberOf || (async () => null);
  const isHost = deps.isHost || (() => false);
  const isOwner = deps.isOwner || (() => false);
  const isOpener = deps.isOpener || (async () => false);
  const clanMemberCheck = typeof deps.clanMemberCheck === "function" ? deps.clanMemberCheck : null;
  const checkRecentActivity = typeof deps.checkRecentActivity === "function" ? deps.checkRecentActivity : null;
  const lookupTier = typeof deps.lookupTier === "function" ? deps.lookupTier : null;
  const onSessionMutated = typeof deps.onSessionMutated === "function" ? deps.onSessionMutated : null;
  const defaultGuildId = isValidSnowflake(deps.guildId) ? String(deps.guildId).trim() : DEFAULT_DISCORD_GUILD_ID;
  const sbUpsert = typeof deps.sbUpsert === "function" ? deps.sbUpsert : null;
  const careerApi = deps.career && typeof deps.career.career === "function" ? deps.career : null;
  const tiersApi = deps.tiersApi && typeof deps.tiersApi.getTierMap === "function" ? deps.tiersApi : null;
  const clancupBase = String(deps.clancupBase || CLANCUP_BASE_DEFAULT).replace(/\/+$/, "");
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;

  function touchSession(session, at = now()) {
    if (!session || typeof session !== "object") return session;
    session.rev = (Number(session.rev) || 0) + 1;
    session.updatedAt = new Date(at).toISOString();
    return session;
  }
  function viewSession(s, optsOrInclude = {}) {
    const o = typeof optsOrInclude === "boolean"
      ? { includeDiscordId: optsOrInclude }
      : (optsOrInclude && typeof optsOrInclude === "object" ? optsOrInclude : {});
    return sanitizeSession(s, { guildId: defaultGuildId, ...o });
  }
  function emitSessionMutated(event, session, { actorDiscordId = null, promotedDiscordId = null } = {}) {
    if (!onSessionMutated || !session) return;
    const snap = viewSession(session, true);
    const payload = {
      event,
      sessionId: snap.sessionId,
      rev: snap.rev,
      actorDiscordId: actorDiscordId ? String(actorDiscordId) : null,
      promotedDiscordId: promotedDiscordId ? String(promotedDiscordId) : null,
      counts: snap.counts,
      session: snap,
    };
    Promise.resolve()
      .then(() => onSessionMutated(payload))
      .catch(() => {});
  }
  async function enrichSessionEntriesTiers(session) {
    if (!lookupTier || !session || !Array.isArray(session.entries) || !session.entries.length) return session;
    if (!session.entries.some((e) => e && (e.tier == null || e.tier === ""))) return session;
    const nextEntries = await Promise.all(
      session.entries.map((e) => (e && (e.tier == null || e.tier === "") ? enrichEntryTier(e, lookupTier) : e))
    );
    return { ...session, entries: nextEntries };
  }

  let chain = Promise.resolve();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  async function loadCurrent() {
    const v = await opsGet(AUTO_CURRENT_KEY).catch(() => null);
    return v && typeof v === "object" && v.sessionId ? v : null;
  }
  async function saveCurrent(session) {
    await opsSet(AUTO_CURRENT_KEY, session);
    return session;
  }
  async function loadSchedule() {
    const v = await opsGet(AUTO_SCHEDULE_KEY).catch(() => null);
    return normSchedule(v);
  }
  async function saveSchedule(sch) {
    const normed = normSchedule(sch);
    await opsSet(AUTO_SCHEDULE_KEY, normed);
    return normed;
  }
  async function loadHistory() {
    const v = await opsGet(AUTO_HISTORY_KEY).catch(() => null);
    return v && Array.isArray(v.rounds) ? v.rounds : [];
  }
  async function appendHistory(entry) {
    const rounds = [...(await loadHistory()), entry].slice(-HISTORY_KEEP);
    await opsSet(AUTO_HISTORY_KEY, { v: 1, rounds });
    return rounds;
  }
  async function loadTierMap() {
    if (tiersApi) {
      try {
        const liveMap = await tiersApi.getTierMap();
        if (liveMap && typeof liveMap === "object" && Object.keys(liveMap).length) return liveMap;
      } catch (_) { /* 폴백: ops_state 'killrace:tiers' */ }
    }
    const v = await opsGet(TIERS_KEY).catch(() => null);
    return v && v.list && typeof v.list === "object" ? v.list : {};
  }

  async function loadTierConfigTimeCutMode() {
    let raw = null;
    if (tiersApi && typeof tiersApi.loadTierConfig === "function") {
      try { raw = await tiersApi.loadTierConfig(); } catch (_) { raw = null; }
    }
    if (!raw) {
      raw = await opsGet(TIER_CONFIG_KEY).catch(() => null);
    }
    if (!raw || typeof raw !== "object") return null;
    const modeRaw = raw.timeCutMode !== undefined ? raw.timeCutMode : raw.time_cut_mode;
    return resolveEngineTimeCutMode(modeRaw);
  }

  // 공식 시즌(event_id >= 10) 전적 우선 · 공식 기록이 아직 없는 선수만 베타 시즌(1~8회) 참고 폴백
  async function loadSeasonCareerMap() {
    try {
      if (careerApi) {
        const [off, beta] = await Promise.all([
          careerApi.career(null, { season: "official" }),
          careerApi.career(null, { season: "beta" }),
        ]);
        return resolveCareerBySeason({
          officialPlayers: off && off.players,
          betaPlayers: beta && beta.players,
        });
      }
      if (!sbSelect) return new Map();
      const PAGE = 1000;
      const MAX_PAGES = 50;
      const readAll = async (table, query) => {
        const out = [];
        for (let page = 0; page < MAX_PAGES; page++) {
          const got = await sbSelect(table, `${query}&limit=${PAGE}&offset=${page * PAGE}`);
          if (!Array.isArray(got) || !got.length) return out;
          out.push(...got);
          if (got.length < PAGE) return out;
        }
        return out;
      };
      const [raw, matches, people, ex] = await Promise.all([
        readAll("event_match_players", "select=event_id,team_name,match_id,account_id,ign,kills,damage,bot_kills,bot_dmg,dead,started_at&order=event_id.asc,team_name.asc,match_id.asc,account_id.asc"),
        readAll("event_matches", "select=event_id,team_name,match_id,seq,leave_flag,revive:flags->revive&order=event_id.asc,team_name.asc,match_id.asc"),
        sbSelect("ops_state", "select=value&key=eq.killrace%3Apeople&limit=1").catch(() => []),
        sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(STATS_EXCLUDE_KEY)}&limit=1`).catch(() => []),
      ]);
      if (!raw.length || !matches.length) return new Map();
      const rows = humanRows(raw);
      const v = people && people[0] && people[0].value;
      const { merge } = await loadEffectiveMerge(sbSelect, (v && v.merge) || {});
      const exclude = statsExcludeOf(ex && ex[0] && ex[0].value);
      const keyOf = keyMaker("auto-season-career");
      const isOff = (r) => Number(r.event_id) >= OFFICIAL_SINCE_EVENT_ID;
      const officialPlayers = buildCareer({ rows: rows.filter(isOff), matches: matches.filter(isOff), keyOf, merge, exclude });
      const betaPlayers = buildCareer({ rows: rows.filter((r) => !isOff(r)), matches: matches.filter((r) => !isOff(r)), keyOf, merge, exclude });
      return resolveCareerBySeason({ officialPlayers, betaPlayers });
    } catch (_) {
      return new Map();
    }
  }

  async function lookupClanRegistry({ discordId, pubgName, preferredIgn } = {}) {
    if (!sbSelect) return null;
    try {
      if (discordId) {
        const resolved = await lookupUserClanRegistry(sbSelect, discordId);
        const chosen = pickRegisteredAccount(resolved, { preferredIgn: preferredIgn || null });
        if (chosen) {
          return {
            ...chosen,
            steamAccounts: resolved.steamAccounts,
            accounts: resolved.accounts,
            accountIds: resolved.accountIds,
            account_ids: resolved.accountIds,
            steamAccountIds: resolved.steamAccountIds,
            igns: resolved.igns,
            steamIgns: resolved.steamIgns,
          };
        }
      }
      if (pubgName) {
        const byIgn = await lookupPubgNameClanRegistry(sbSelect, pubgName);
        const hit = byIgn.primary;
        if (hit) {
          if (hit.discord_id) {
            const byDc = await lookupUserClanRegistry(sbSelect, hit.discord_id);
            if (byDc.accounts.length) {
              return {
                ...hit,
                steamAccounts: byDc.steamAccounts,
                accounts: byDc.accounts,
                accountIds: byDc.accountIds,
                account_ids: byDc.accountIds,
                steamAccountIds: byDc.steamAccountIds,
                igns: byDc.igns,
                steamIgns: byDc.steamIgns,
              };
            }
          }
          return {
            ...hit,
            steamAccounts: byIgn.steamAccounts,
            accounts: byIgn.accounts,
            accountIds: byIgn.accountIds,
            account_ids: byIgn.accountIds,
            steamAccountIds: byIgn.steamAccountIds,
            igns: byIgn.igns,
            steamIgns: byIgn.steamIgns,
          };
        }
      }
    } catch (_) { /* clan_registry 미존재/오류 시 비차단 */ }
    return null;
  }

  async function checkHostOrOwner(req) {
    return !!(isHost(req) || isOwner(req));
  }
  async function checkCanOpen(req) {
    if (isHost(req) || isOwner(req)) return true;
    return !!(await Promise.resolve(isOpener(req)).catch(() => false));
  }

  const guard = (fn) => async (req, res) => {
    try {
      if (res.setHeader) res.setHeader("Cache-Control", "no-store");
      await fn(req, res);
    } catch (e) {
      if (e && e.userMsg) return res.status(409).json({ error: { code: "rejected", message: e.userMsg } });
      log.warn("[killrace-auto] failed", String((e && e.message) || e).slice(0, 100));
      res.status(500).json({ error: { code: "auto_error" } });
    }
  };

  // 내부 세션 열기 로직 (POST /open · tick 공용)
  async function openSessionInternal(opts = {}) {
    const b = opts && typeof opts === "object" ? opts : {};
    const at = now();
    const sch = await loadSchedule();
    const cur = await loadCurrent();

    const reqId = typeof b.sessionId === "string" && b.sessionId.trim() ? b.sessionId.trim().slice(0, 64) : null;
    if (cur && cur.status === "open" && reqId && cur.sessionId === reqId) {
      return { ok: true, idempotent: true, session: cur };
    }
    if (cur && (cur.status === "open" || cur.status === "live") && b.force !== true) {
      return { ok: false, status: 409, code: "session_already_open", session: cur };
    }

    if (b._bypassDailyLimit !== true) {
      const history = await loadHistory();
      const todayKst = kstDateStr(at);
      if (countTodayOpens(history, cur, todayKst) >= MAX_DAILY_OPENS) {
        return { ok: false, status: 409, code: "daily_limit_reached", limit: MAX_DAILY_OPENS };
      }
    }

    const durationMin = b.durationMin != null ? Number(b.durationMin) : sch.durationMin;
    if (!(Number.isInteger(durationMin) && durationMin >= 30 && durationMin <= 360)) {
      return { ok: false, status: 400, code: "bad_duration" };
    }

    let startAt;
    if (b.startAt != null && b.startAt !== "") {
      startAt = parseMs(b.startAt);
      if (!Number.isFinite(startAt)) return { ok: false, status: 400, code: "bad_time" };
    } else {
      const todayStart = atKstMs(kstDateStr(at), sch.startHHMM);
      startAt = todayStart > at ? todayStart : at + 60 * 60000;
    }
    const endAt = startAt + durationMin * 60000;
    const checkinAt = startAt - 20 * 60000;

    const scoring = b.scoring != null ? String(b.scoring) : sch.scoring;
    if (scoring !== "race" && scoring !== "classic") return { ok: false, status: 400, code: "bad_scoring" };
    const racePenalty = b.racePenalty != null ? String(b.racePenalty) : sch.racePenalty;
    if (!VALID_RACE_PENALTIES.has(racePenalty)) return { ok: false, status: 400, code: "bad_penalty" };
    const lateRevive = b.lateRevive != null ? String(b.lateRevive) : sch.lateRevive;
    if (!["penalty", "flag", "off"].includes(lateRevive)) return { ok: false, status: 400, code: "bad_late_revive" };

    let boostSeqs = sch.boostSeqs;
    if (b.boostSeqs != null) {
      if (!Array.isArray(b.boostSeqs) || b.boostSeqs.some((x) => !(Number.isInteger(Number(x)) && Number(x) >= 1 && Number(x) <= 50))) {
        return { ok: false, status: 400, code: "bad_boost_seqs" };
      }
      boostSeqs = [...new Set(b.boostSeqs.map(Number))].sort((a, z) => a - z);
    }
    const boostMul = b.boostMul != null ? Number(b.boostMul) : sch.boostMul;
    if (!(Number.isFinite(boostMul) && boostMul >= 1 && boostMul <= 3)) {
      return { ok: false, status: 400, code: "bad_boost_mul" };
    }
    let discordChannelId = sch.discordChannelId;
    if (b.discordChannelId != null && b.discordChannelId !== "") {
      const ch = String(b.discordChannelId).trim();
      if (!/^\d{5,25}$/.test(ch)) return { ok: false, status: 400, code: "bad_discord_channel" };
      discordChannelId = ch;
    }

    const rawTimeCut = b.timeCutMode !== undefined ? b.timeCutMode : b.time_cut_mode;
    let timeCutMode;
    if (rawTimeCut != null && rawTimeCut !== "") {
      const mapped = resolveEngineTimeCutMode(String(rawTimeCut));
      if (!mapped) return { ok: false, status: 400, code: "bad_time_cut_mode" };
      timeCutMode = mapped;
    } else {
      const tierCfgMode = await loadTierConfigTimeCutMode();
      timeCutMode = tierCfgMode || sch.timeCutMode || DEFAULT_SCHEDULE.timeCutMode;
    }

    const rawPrizePool = b.prizePoolKrw !== undefined ? b.prizePoolKrw : b.prize_pool_krw;
    const prizePoolKrw = rawPrizePool != null && rawPrizePool !== "" ? Number(rawPrizePool) : (sch.prizePoolKrw || 0);
    if (typeof rawPrizePool === "boolean" || !(Number.isInteger(prizePoolKrw) && prizePoolKrw >= 0 && prizePoolKrw <= PRIZE_POOL_MAX_KRW)) {
      return { ok: false, status: 400, code: "bad_prize_pool" };
    }

    const rawPrizeSplit = b.prizeSplitMode !== undefined ? b.prizeSplitMode : b.prize_split_mode;
    const prizeSplitMode = rawPrizeSplit != null && rawPrizeSplit !== "" ? String(rawPrizeSplit) : (sch.prizeSplitMode || "attainment");
    if (!VALID_PRIZE_SPLIT_MODES.has(prizeSplitMode)) return { ok: false, status: 400, code: "bad_prize_split_mode" };

    const rawSheetUrl = b.sheetUrl !== undefined ? b.sheetUrl : b.sheet_url;
    const sheetUrl = normSheetUrl(rawSheetUrl);
    const openedByDiscordId = b.openedByDiscordId ? String(b.openedByDiscordId).trim() : null;

    const titleRaw = b.title != null && String(b.title).trim()
      ? String(b.title).replace(/\s+/g, " ").trim()
      : `${kstMd(startAt)} GmI 자동 킬내기`;
    if (titleRaw.length > 40) return { ok: false, status: 400, code: "bad_title" };

    if (cur) {
      const teamIgns = (cur.teams || []).map((t) => (t.members || []).map((m) => m.ign));
      const participantIgns = [...new Set([
        ...teamIgns.flat(),
        ...((cur.entries || []).map((e) => e && e.pubgName)),
      ].filter(Boolean).map(String))];
      const participantDiscordIds = [...new Set([
        ...(cur.teams || []).flatMap((t) => (t.members || []).map((m) => m && m.discordId)),
        ...((cur.entries || []).map((e) => e && e.discordId)),
      ].filter(Boolean).map(String))];
      await appendHistory({
        sessionId: cur.sessionId,
        title: cur.title,
        kstDate: cur.kstDate,
        status: cur.status,
        eventId: cur.eventId || null,
        openedAt: Number.isFinite(cur.openedAt) ? cur.openedAt : null,
        archivedAt: at,
        teams: teamIgns,
        participantIgns,
        participantDiscordIds,
      });
    }

    const kstDate = kstDateStr(startAt);
    const sessionId = reqId || `auto-${kstDate}-${crypto.randomBytes(4).toString("hex")}`;
    const session = {
      v: 1,
      sessionId,
      rev: 1,
      updatedAt: new Date(at).toISOString(),
      title: titleRaw,
      kstDate,
      status: "open",
      startAt,
      endAt,
      checkinAt,
      durationMin,
      scoring,
      racePenalty,
      boostSeqs,
      boostMul,
      lateRevive,
      timeCutMode,
      prizePoolKrw,
      prizeSplitMode,
      sheetUrl,
      openedByDiscordId,
      discordChannelId,
      discordForumId: isValidSnowflake(b.discordForumId) ? String(b.discordForumId).trim() : null,
      discordThreadId: isValidSnowflake(b.discordThreadId) ? String(b.discordThreadId).trim() : null,
      discordMessageId: isValidSnowflake(b.discordMessageId) ? String(b.discordMessageId).trim() : null,
      autoOpened: !!b.autoOpened,
      openedAt: at,
      launchedAt: null,
      eventId: null,
      boardUrl: null,
      obsUrl: null,
      entries: [],
      counts: computeCounts([]),
      teams: [],
      sixmen: [],
    };
    await saveCurrent(session);
    log.log(`[killrace-auto] session_opened id=${sessionId} kst=${kstDate} auto=${!!b.autoOpened}`);
    emitSessionMutated("open", session, { actorDiscordId: openedByDiscordId || null, promotedDiscordId: null });
    return { ok: true, session };
  }

  // GET /api/killrace/auto/session (공개 — 비인가 브라우저는 discordId 제외, JWT 로그인 시 me + canOpen + 소속팀 myCaptainToken 포함, 봇/진행자 x-admin-key 는 동기화용 discordId 포함)
  const getSession = guard(async (req, res) => {
    const [session, schedule] = await Promise.all([loadCurrent(), loadSchedule()]);
    const host = !!isHost(req);
    const viewer = userOf(req);
    const canOpen = (viewer || host) ? await checkCanOpen(req) : false;
    let liveTokens = session && session.liveTokens ? session.liveTokens : null;
    if (viewer && viewer.id && session && session.status === "live" && session.eventId && !liveTokens && typeof killrace.loadConfig === "function") {
      const cfg = await killrace.loadConfig(session.eventId).catch(() => null);
      if (cfg && cfg.liveTokens) liveTokens = cfg.liveTokens;
    }
    const displaySession = session ? await enrichSessionEntriesTiers(session) : null;
    if ((viewer || host) && typeof res.setHeader === "function") {
      res.setHeader("Cache-Control", "private, no-store");
    }
    return res.json({
      ok: true,
      canOpen,
      session: viewSession(displaySession, { includeDiscordId: host, viewerDiscordId: viewer && viewer.id ? viewer.id : null, liveTokens }),
      schedule: sanitizeSchedulePublic(schedule),
    });
  });

  // POST /api/killrace/auto/open (isHost || isOwner || isOpener)
  const postOpen = guard(async (req, res) => {
    const allowed = await checkCanOpen(req);
    if (!allowed) {
      const hasUser = !!userOf(req);
      return res.status(hasUser ? 403 : 401).json({ error: { code: hasUser ? "forbidden" : "unauthorized" } });
    }
    const viewer = userOf(req);
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const bypassDailyLimit = !!(isOwner(req) || (isHost(req) && body.force === true));
    const r = await serial(() => openSessionInternal({
      ...body,
      openedByDiscordId: viewer && viewer.id ? String(viewer.id) : null,
      _bypassDailyLimit: bypassDailyLimit,
    }));
    if (!r.ok) {
      return res.status(r.status || 400).json({
        error: { code: r.code, ...(r.limit != null ? { limit: r.limit } : {}) },
        ...(r.session ? { session: viewSession(r.session) } : {}),
      });
    }
    return res.json({
      ok: true,
      ...(r.idempotent ? { idempotent: true } : {}),
      session: viewSession(r.session, { includeDiscordId: !!isHost(req), viewerDiscordId: viewer && viewer.id ? viewer.id : null }),
    });
  });

  // POST /api/killrace/auto/signup (App JWT 또는 Bot/Host x-admin-key)
  const postSignup = guard(async (req, res) => {
    const host = isHost(req);
    const user = host ? null : userOf(req);
    if (!host && !user) return res.status(401).json({ error: { code: "unauthorized" } });

    const b = req.body && typeof req.body === "object" ? req.body : {};
    let discordId = host ? (b.discordId != null ? String(b.discordId).trim() : null) : String(user.id);
    let discordName = host ? (b.discordName != null ? String(b.discordName).trim() : null) : String(user.name || b.discordName || "").trim();
    let pubgName = b.pubgName != null ? String(b.pubgName).trim() : (b.ign != null ? String(b.ign).trim() : "");
    const source = host ? (b.source === "app" ? "app" : "discord") : "app";
    const role = b.role === "sixman_wait" ? "sixman_wait" : "confirmed";
    const platform = b.platform === "kakao" ? "kakao" : "steam";
    const grade = b.grade != null ? String(b.grade).trim().slice(0, 12) : null;
    let tier = b.tier != null && b.tier !== "" && Number.isFinite(Number(b.tier)) ? Number(b.tier) : null;

    let clanRec = null;
    let memberRec = null;
    let inactiveWarning = null;
    if (!host) {
      if (clanMemberCheck) {
        const guildInfo = await Promise.resolve(clanMemberCheck(discordId)).catch(() => null);
        if (guildInfo && guildInfo.member === false) {
          return res.status(403).json({ error: { code: "not_clan_member" } });
        }
        const roleIds = guildInfo && Array.isArray(guildInfo.roleIds) ? guildInfo.roleIds.map(String) : [];
        if (roleIds.includes(HOLD_ROLE_ID)) {
          return res.status(403).json({ error: { code: "hold_member_blocked" } });
        }
      }
      const [m, regByDc] = await Promise.all([
        Promise.resolve(memberOf(discordId)).catch(() => null),
        lookupClanRegistry({ discordId, preferredIgn: pubgName || null }),
      ]);
      memberRec = m;
      clanRec = regByDc;
      const verifiedIgn = (clanRec && clanRec.pubg_name ? String(clanRec.pubg_name).trim() : "")
        || (m && m.ign ? String(m.ign).trim() : "");
      if (!verifiedIgn) {
        return res.status(403).json({ error: { code: "no_registered_steam", message: "등록계에 스팀 닉네임이 없어요. 디스코드에서 /등록계 로 먼저 등록해 주세요." } });
      }
      pubgName = verifiedIgn;
    } else {
      const requireRegistered = b.requireRegistered === true || (!pubgName && !!discordId);
      const [m, reg] = await Promise.all([
        discordId ? Promise.resolve(memberOf(discordId)).catch(() => null) : Promise.resolve(null),
        lookupClanRegistry({
          discordId,
          pubgName: b.requireRegistered === true && discordId ? null : pubgName,
          preferredIgn: pubgName || null,
        }),
      ]);
      memberRec = m;
      clanRec = reg;
      const verifiedIgn = (clanRec && clanRec.pubg_name ? String(clanRec.pubg_name).trim() : "")
        || (m && m.ign ? String(m.ign).trim() : "");
      if (requireRegistered) {
        if (!verifiedIgn) {
          return res.status(403).json({ error: { code: "no_registered_steam", message: "등록계에 스팀 닉네임이 없어요. 디스코드에서 /등록계 로 먼저 등록해 주세요." } });
        }
        pubgName = verifiedIgn;
      } else if (!pubgName && verifiedIgn) {
        pubgName = verifiedIgn;
      }
    }
    if (!pubgName || pubgName.length > 40) return res.status(400).json({ error: { code: "bad_pubg_name" } });

    if (!discordName) {
      const regDcName = (clanRec && clanRec.discord_name ? String(clanRec.discord_name).trim() : "")
        || (memberRec && memberRec.discord_name ? String(memberRec.discord_name).trim() : "");
      if (regDcName) discordName = regDcName;
    }

    const accountId = (clanRec && clanRec.account_id ? String(clanRec.account_id).trim() : null)
      || (memberRec && memberRec.account_id ? String(memberRec.account_id).trim() : null)
      || (b.accountId != null && String(b.accountId).trim() ? String(b.accountId).trim() : null);

    if (tier == null && lookupTier) {
      const enriched = await enrichEntryTier({ accountId, pubgName, tier: null }, lookupTier);
      if (enriched && enriched.tier != null) {
        tier = enriched.tier;
      } else {
        // 2계정 보유 유저: 선택한 스팀 계정에 티어가 없으면 동일 discord_id 의 다른 등록 스팀 계정·연결 회원 계정에서 티어 조회
        const altCands = [];
        const seenCand = new Set([`${accountId || ""}|${pubgName.toLowerCase()}`]);
        const pushCand = (acc, ign) => {
          const a = acc ? String(acc).trim() : null;
          const n = ign ? String(ign).trim() : null;
          if (!a && !n) return;
          const k = `${a || ""}|${(n || "").toLowerCase()}`;
          if (seenCand.has(k)) return;
          seenCand.add(k);
          altCands.push({ accountId: a, pubgName: n });
        };
        if (clanRec && Array.isArray(clanRec.steamAccounts)) {
          for (const sr of clanRec.steamAccounts) pushCand(sr && sr.account_id, sr && sr.pubg_name);
        }
        if (memberRec) pushCand(memberRec.account_id, memberRec.ign);
        for (const cand of altCands) {
          const altEnriched = await enrichEntryTier({ accountId: cand.accountId, pubgName: cand.pubgName, tier: null }, lookupTier);
          if (altEnriched && altEnriched.tier != null) {
            tier = altEnriched.tier;
            break;
          }
        }
      }
    }

    const ownLowerIgns = new Set([pubgName.toLowerCase()]);
    const ownAccountIds = new Set();
    if (accountId) ownAccountIds.add(accountId);
    if (clanRec && Array.isArray(clanRec.igns)) {
      for (const n of clanRec.igns) if (n) ownLowerIgns.add(String(n).trim().toLowerCase());
    }
    if (clanRec && Array.isArray(clanRec.accountIds)) {
      for (const a of clanRec.accountIds) if (a) ownAccountIds.add(String(a).trim());
    }
    if (memberRec && memberRec.ign) ownLowerIgns.add(String(memberRec.ign).trim().toLowerCase());
    if (memberRec && memberRec.account_id) ownAccountIds.add(String(memberRec.account_id).trim());
    const altSteamIgns = clanRec && Array.isArray(clanRec.steamIgns)
      ? clanRec.steamIgns.filter((n) => n && String(n).trim().toLowerCase() !== pubgName.toLowerCase())
      : [];

    // 웹앱 JWT · 디코 1-Tap(host=true) 공통 경로에서 최근 전적 활성 검사 (휴면/부계 경고)
    if (checkRecentActivity) {
      const act = await Promise.resolve(checkRecentActivity(platform, pubgName)).catch(() => null);
      if (act && act.inactive === true) {
        inactiveWarning = INACTIVE_WARNING_MSG;
      }
    }

    return serial(async () => {
      const session = await loadCurrent();
      if (!session || session.status !== "open") return res.status(409).json({ error: { code: "no_open_session" } });

      const entries = Array.isArray(session.entries) ? session.entries.slice() : [];
      const lowIgn = pubgName.toLowerCase();
      const byDcIdx = discordId ? entries.findIndex((e) => e.discordId && String(e.discordId) === String(discordId)) : -1;
      const byIgnIdx = entries.findIndex((e) => ownLowerIgns.has(String(e.pubgName || "").trim().toLowerCase())
        || (e.accountId && ownAccountIds.has(String(e.accountId).trim())));

      // 다른 디스코드 계정이 이미 같은 인게임 닉으로 신청한 경우 거절
      if (byIgnIdx !== -1 && byIgnIdx !== byDcIdx && discordId && entries[byIgnIdx].discordId && entries[byIgnIdx].discordId !== discordId) {
        return res.status(409).json({ error: { code: "duplicate_pubg_name" } });
      }

      const at = now();
      const existingIdx = byDcIdx !== -1 ? byDcIdx : byIgnIdx;
      // 1인 1일 1판 신청 원칙 (동시 2파티 대처안 · 하위호환): 같은 KST 날짜 다른 세션에 이미 참여/신청한 경우 2번째 신청은 식스맨 대기만 허용
      // ⚠️ allowSecondRound 예외는 오직 host(x-admin-key) 에게만 허용 (일반 JWT 호출자 우회 차단)
      let effectiveRole = role;
      let dailyLimitWaitlisted = false;
      const allowSecondRound = host && b.allowSecondRound === true;
      if (existingIdx === -1 && effectiveRole !== "sixman_wait" && !allowSecondRound) {
        let alreadyToday = host && b.alreadyPlayedToday === true;
        if (!alreadyToday && session.kstDate) {
          const hist = await loadHistory().catch(() => []);
          alreadyToday = hist.some((h) => {
            if (!h || h.kstDate !== session.kstDate || h.sessionId === session.sessionId) return false;
            const hIds = Array.isArray(h.participantDiscordIds) ? h.participantDiscordIds.map(String) : [];
            if (discordId && hIds.includes(String(discordId))) return true;
            const hTeamIgns = Array.isArray(h.teams)
              ? h.teams.flatMap((t) => (Array.isArray(t) ? t : (t && Array.isArray(t.members) ? t.members.map((m) => m && m.ign) : [])))
              : [];
            const hPartIgns = Array.isArray(h.participantIgns) ? h.participantIgns : [];
            if ([...hTeamIgns, ...hPartIgns].some((n) => n && ownLowerIgns.has(String(n).trim().toLowerCase()))) return true;
            const hEntries = Array.isArray(h.entries) ? h.entries : [];
            return hEntries.some((he) =>
              (discordId && he && he.discordId && String(he.discordId) === String(discordId)) ||
              (he && ownLowerIgns.has(String(he.pubgName || "").trim().toLowerCase())) ||
              (he && he.accountId && ownAccountIds.has(String(he.accountId).trim()))
            );
          });
        }
        if (alreadyToday) {
          effectiveRole = "sixman_wait";
          dailyLimitWaitlisted = true;
        }
      }
      let entry;
      let updated = false;

      if (existingIdx !== -1) {
        const prev = entries[existingIdx];
        const checkedIn = b.checkedIn === true ? true : !!prev.checkedIn;
        const nextGrade = grade || prev.grade || null;
        const isRookie = b.isRookie === true
          || (b.isRookie !== false && prev.isRookie === true)
          || isRookiePlayer({ grade: nextGrade });
        entry = {
          ...prev,
          discordId: discordId || prev.discordId || null,
          discordName: discordName || prev.discordName || null,
          pubgName,
          ...(accountId || prev.accountId ? { accountId: accountId || prev.accountId } : {}),
          ...(altSteamIgns.length ? { altIgns: altSteamIgns } : (Array.isArray(prev.altIgns) && prev.altIgns.length ? { altIgns: prev.altIgns } : {})),
          role: effectiveRole,
          checkedIn,
          checkedInAt: checkedIn ? (prev.checkedInAt || at) : null,
          source,
          platform,
          grade: nextGrade,
          tier: tier != null ? tier : (prev.tier != null ? prev.tier : null),
          isRookie,
          position: b.position || prev.position || null,
          canOrder: b.canOrder != null ? !!b.canOrder : !!prev.canOrder,
          clanVerified: !!(clanRec || prev.clanVerified),
          ...(inactiveWarning ? { inactiveWarning } : (checkRecentActivity ? { inactiveWarning: null } : {})),
        };
        if (!entry.inactiveWarning) delete entry.inactiveWarning;
        entries[existingIdx] = entry;
        updated = true;
      } else {
        const checkedIn = b.checkedIn === true;
        const isRookie = b.isRookie === true || isRookiePlayer({ grade });
        entry = {
          discordId: discordId || null,
          discordName: discordName || null,
          pubgName,
          ...(accountId ? { accountId } : {}),
          ...(altSteamIgns.length ? { altIgns: altSteamIgns } : {}),
          role: effectiveRole,
          checkedIn,
          checkedInAt: checkedIn ? at : null,
          registeredAt: at,
          source,
          platform,
          grade,
          tier,
          isRookie,
          position: b.position ? String(b.position).slice(0, 12) : null,
          canOrder: b.canOrder === true,
          clanVerified: !!clanRec,
          ...(dailyLimitWaitlisted ? { sixmanReason: "daily_one_round_limit" } : {}),
          ...(inactiveWarning ? { inactiveWarning } : {}),
        };
        entries.push(entry);
      }

      session.entries = entries;
      session.counts = computeCounts(entries);
      touchSession(session, at);
      await saveCurrent(session);
      emitSessionMutated("signup", session, { actorDiscordId: entry.discordId || discordId || null, promotedDiscordId: null });
      return res.json({
        ok: true,
        ...(updated ? { updated: true } : {}),
        ...(dailyLimitWaitlisted ? { dailyLimitWaitlisted: true, sixmanReason: "daily_one_round_limit" } : {}),
        ...(inactiveWarning ? { inactiveWarning } : {}),
        entry: sanitizeEntry(entry),
        session: viewSession(session, { includeDiscordId: host, viewerDiscordId: user && user.id ? user.id : null }),
      });
    });
  });

  // POST /api/killrace/auto/checkin (App JWT 또는 Bot/Host x-admin-key)
  const postCheckin = guard(async (req, res) => {
    const host = isHost(req);
    const user = host ? null : userOf(req);
    if (!host && !user) return res.status(401).json({ error: { code: "unauthorized" } });
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const discordId = host ? (b.discordId != null ? String(b.discordId).trim() : null) : String(user.id);
    const pubgName = b.pubgName != null ? String(b.pubgName).trim() : null;
    if (!discordId && !pubgName) return res.status(400).json({ error: { code: "need_identity" } });

    return serial(async () => {
      const session = await loadCurrent();
      if (!session || session.status !== "open") return res.status(409).json({ error: { code: "no_open_session" } });
      const entries = Array.isArray(session.entries) ? session.entries : [];
      const idx = entries.findIndex((e) =>
        (discordId && e.discordId && String(e.discordId) === discordId) ||
        (pubgName && String(e.pubgName || "").toLowerCase() === pubgName.toLowerCase())
      );
      if (idx === -1) return res.status(404).json({ error: { code: "not_signed_up" } });
      const at = now();
      entries[idx] = { ...entries[idx], checkedIn: true, checkedInAt: entries[idx].checkedInAt || at };
      session.entries = entries;
      session.counts = computeCounts(entries);
      touchSession(session, at);
      await saveCurrent(session);
      emitSessionMutated("checkin", session, { actorDiscordId: entries[idx].discordId || discordId || null, promotedDiscordId: null });
      return res.json({
        ok: true,
        entry: sanitizeEntry(entries[idx]),
        session: viewSession(session, { includeDiscordId: host, viewerDiscordId: user && user.id ? user.id : null }),
      });
    });
  });

  // POST /api/killrace/auto/cancel (App JWT 또는 Bot/Host x-admin-key) — 확정자 취소 시 sixman_wait 1순위 자동 승격
  const postCancel = guard(async (req, res) => {
    const host = isHost(req);
    const user = host ? null : userOf(req);
    if (!host && !user) return res.status(401).json({ error: { code: "unauthorized" } });
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const discordId = host ? (b.discordId != null ? String(b.discordId).trim() : null) : String(user.id);
    const pubgName = b.pubgName != null ? String(b.pubgName).trim() : null;
    if (!discordId && !pubgName) return res.status(400).json({ error: { code: "need_identity" } });

    return serial(async () => {
      const session = await loadCurrent();
      if (!session || session.status !== "open") return res.status(409).json({ error: { code: "no_open_session" } });
      const entries = Array.isArray(session.entries) ? session.entries.slice() : [];
      const idx = entries.findIndex((e) =>
        (discordId && e.discordId && String(e.discordId) === discordId) ||
        (pubgName && String(e.pubgName || "").toLowerCase() === pubgName.toLowerCase())
      );
      if (idx === -1) return res.status(404).json({ error: { code: "not_signed_up" } });

      const [removed] = entries.splice(idx, 1);
      let promoted = null;
      let promotedDiscordId = null;
      const at = now();
      if (removed.role === "confirmed") {
        // 가장 먼저 대기 신청한 sixman_wait 를 확정으로 자동 승격
        let bestWaitIdx = -1;
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].role !== "sixman_wait") continue;
          if (bestWaitIdx === -1 || (entries[i].registeredAt || 0) < (entries[bestWaitIdx].registeredAt || 0)) {
            bestWaitIdx = i;
          }
        }
        if (bestWaitIdx !== -1) {
          entries[bestWaitIdx] = { ...entries[bestWaitIdx], role: "confirmed", promotedAt: at };
          promoted = sanitizeEntry(entries[bestWaitIdx]);
          promotedDiscordId = entries[bestWaitIdx].discordId ? String(entries[bestWaitIdx].discordId) : null;
        }
      }
      session.entries = entries;
      session.counts = computeCounts(entries);
      touchSession(session, at);
      await saveCurrent(session);
      emitSessionMutated("cancel", session, { actorDiscordId: removed.discordId || discordId || null, promotedDiscordId });
      return res.json({
        ok: true,
        removed: sanitizeEntry(removed),
        ...(promoted ? { promoted } : {}),
        session: viewSession(session, { includeDiscordId: host, viewerDiscordId: user && user.id ? user.id : null }),
      });
    });
  });

  // POST /api/killrace/auto/bind-thread (봇 전용 x-admin-key) — 디코 포럼 모집 스레드 ID 바인딩
  const postBindThread = guard(async (req, res) => {
    if (!isHost(req)) {
      return res.status(403).json({ error: { code: "forbidden" } });
    }
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const sessionId = typeof b.sessionId === "string" && b.sessionId.trim() ? b.sessionId.trim() : null;
    if (!sessionId) return res.status(400).json({ error: { code: "bad_session_id" } });
    if (!isValidSnowflake(b.discordForumId)) return res.status(400).json({ error: { code: "bad_discord_forum_id" } });
    if (!isValidSnowflake(b.discordThreadId)) return res.status(400).json({ error: { code: "bad_discord_thread_id" } });
    if (!isValidSnowflake(b.discordMessageId)) return res.status(400).json({ error: { code: "bad_discord_message_id" } });

    return serial(async () => {
      const cur = await loadCurrent();
      if (!cur || cur.sessionId !== sessionId) {
        return res.status(409).json({ error: { code: "session_mismatch" } });
      }
      cur.discordForumId = String(b.discordForumId).trim();
      cur.discordThreadId = String(b.discordThreadId).trim();
      cur.discordMessageId = String(b.discordMessageId).trim();
      touchSession(cur, now());
      await saveCurrent(cur);
      return res.json({ ok: true, session: viewSession(cur, true) });
    });
  });

  // POST /api/killrace/auto/launch (isHost || isOwner || isOpener) — 원클릭 무인 런치 (밸런싱 → 목표/할당 → 회차생성 → 팀등록 → 설정저장)
  const postLaunch = guard(async (req, res) => {
    const hostOrOwner = await checkHostOrOwner(req);
    const allowed = hostOrOwner || (await checkCanOpen(req));
    if (!allowed) {
      const hasUser = !!userOf(req);
      return res.status(hasUser ? 403 : 401).json({ error: { code: hasUser ? "forbidden" : "unauthorized" } });
    }
    const viewer = userOf(req);
    const b = req.body && typeof req.body === "object" ? req.body : {};

    return serial(async () => {
      const at = now();
      const [session, sch, tierMap, history, careerMap] = await Promise.all([
        loadCurrent(),
        loadSchedule(),
        loadTierMap(),
        loadHistory(),
        loadSeasonCareerMap(),
      ]);

      // 비관리자 오프너(isOpener): 반드시 open 상태 세션이 있어야 하며 중복 런치(live) 409 · 임의 b.players 주입 금지
      if (!hostOrOwner) {
        if (!session) return res.status(409).json({ error: { code: "no_open_session" } });
        if (session.status === "live") return res.status(409).json({ error: { code: "already_launched" } });
        if (session.status !== "open") return res.status(409).json({ error: { code: "no_open_session" } });
      }

      // 1) 참가자 취합 — 세션 확정/체크인 참가자 + (호스트/오너 전용) 요청에 직접 전달된 players 병합(중복 제거)
      const merged = [];
      const seenDc = new Set();
      const seenIgn = new Set();
      const pushPlayer = (raw, orderOffset = 0) => {
        if (!raw || typeof raw !== "object") return;
        const pubgName = String(raw.pubgName || raw.ign || raw.name || "").trim();
        if (!pubgName) return;
        const low = pubgName.toLowerCase();
        const dcId = raw.discordId ? String(raw.discordId).trim() : null;
        if ((dcId && seenDc.has(dcId)) || seenIgn.has(low)) return;
        if (dcId) seenDc.add(dcId);
        seenIgn.add(low);
        merged.push({
          ...raw,
          discordId: dcId,
          discordName: raw.discordName || null,
          pubgName,
          ign: pubgName,
          platform: raw.platform === "kakao" ? "kakao" : (b.platform === "kakao" ? "kakao" : "steam"),
          // 체크인 완료자는 밸런서 선발 시 최우선되도록 checkedInAt 유지
          checkedInAt: raw.checkedIn
            ? (Number.isFinite(raw.checkedInAt) ? raw.checkedInAt : at - 1e6 + orderOffset)
            : (Number.isFinite(raw.registeredAt) ? raw.registeredAt + 1e9 : at + 1e9 + orderOffset),
        });
      };

      if (session && Array.isArray(session.entries)) {
        const confirmed = session.entries.filter((e) => e.role !== "sixman_wait");
        const pool = b.onlyCheckedIn === true ? confirmed.filter((e) => e.checkedIn) : confirmed;
        pool.forEach((e, i) => pushPlayer(e, i));
      }
      if (hostOrOwner && Array.isArray(b.players)) {
        b.players.forEach((p, i) => pushPlayer(p, 1000 + i));
      }

      if (merged.length < 8) {
        return res.status(400).json({ error: { code: "insufficient_players", count: merged.length, minRequired: 8 } });
      }

      // 2) ops_state['killrace:tiers'] 티어 prior + 공식 우선(미보유자 베타 폴백) 커리어 전적 보강 + 45기 텟생 안전 기본 티어 후 밸런서 호출
      const enriched = merged.map((p) => {
        const altIgnList = Array.isArray(p.altIgns) ? p.altIgns.map((n) => String(n || "").trim().toLowerCase()).filter(Boolean) : [];
        const hit = tierMap[p.ign.toLowerCase()] || altIgnList.map((n) => tierMap[n]).find(Boolean) || null;
        const hitIsFirst = !!(hit && hit.isFirstParticipation === true);
        let tier = p.tier != null && p.tier !== "" && Number.isFinite(Number(p.tier))
          ? Number(p.tier)
          : (!hitIsFirst && hit && hit.tier != null && hit.tier !== "" && Number.isFinite(Number(hit.tier)) ? Number(hit.tier) : null);
        const hasExplicitBpi = p.cps != null || p.bpiScore != null || p.bpi != null || p.bpiTier != null || p.gdcupTier != null;
        const hasExplicitCareer = p.career != null || (Number(p.games) || 0) > 0;
        const careerHit = !hasExplicitCareer
          ? (careerMap.get(p.ign.toLowerCase()) || altIgnList.map((n) => careerMap.get(n)).find(Boolean) || null)
          : null;
        const hasPriorCareer = hasExplicitCareer
          ? ((p.career && Number(p.career.games) > 0) || (Number(p.games) || 0) > 0)
          : (careerHit != null && (Number(careerHit.games) || 0) > 0);
        const gradeStr = String(p.grade || p.clanGrade || "").trim();
        const isFirstTime = p.isFirstTime === true || hitIsFirst || (!hasPriorCareer && !gradeStr && tier == null && !hasExplicitBpi);
        const isRookie = isRookiePlayer(p, careerHit);

        let bpiOverride = null;
        let isRookieStarter = false;
        if (isRookie && tier == null && !hasExplicitBpi && !hasPriorCareer) {
          tier = ROOKIE_SAFE_TIER;
          bpiOverride = tierToCpsPrior(ROOKIE_SAFE_TIER);
          isRookieStarter = true;
        }
        const prior = bpiOverride != null ? bpiOverride : (tier != null ? tierToCpsPrior(tier) : null);

        return {
          ...p,
          ...(tier != null ? { tier } : {}),
          ...(!hasExplicitBpi && prior != null ? { bpiScore: prior } : {}),
          ...(careerHit ? { career: careerHit, careerSeason: careerHit.careerSeason } : {}),
          ...(isRookie ? { isRookie: true } : {}),
          isRookieStarter,
          ...(isFirstTime ? { isFirstTime: true } : {}),
        };
      });

      const forceTeamSize = b.mode === "duo" ? 2 : 4;
      const recentHistory = history.slice(-2).map((h) => ({ teams: Array.isArray(h.teams) ? h.teams : [] }));
      const balanced = balanceTeams(enriched, { forceTeamSize, recentHistory });

      // 3) 팀별 목표 점수 · 개인 할당량(quotaPts/quotaKills) · 팀 라벨(<captainShort>팀) · 보이스룸 배정
      const durationMin = clamp(Number(b.durationMin || (session && session.durationMin) || sch.durationMin || 120), 30, 360);
      const scoring = b.scoring != null ? String(b.scoring) : (session && session.scoring) || sch.scoring || "race";
      if (scoring !== "race" && scoring !== "classic") return res.status(400).json({ error: { code: "bad_scoring" } });
      const racePenalty = b.racePenalty != null ? String(b.racePenalty) : (session && session.racePenalty) || sch.racePenalty || "none";
      if (!VALID_RACE_PENALTIES.has(racePenalty)) return res.status(400).json({ error: { code: "bad_penalty" } });

      const rawTimeCut = b.timeCutMode !== undefined ? b.timeCutMode : b.time_cut_mode;
      let timeCutMode;
      if (rawTimeCut != null && rawTimeCut !== "") {
        const mapped = resolveEngineTimeCutMode(String(rawTimeCut));
        if (!mapped) return res.status(400).json({ error: { code: "bad_time_cut_mode" } });
        timeCutMode = mapped;
      } else {
        const tierCfgMode = await loadTierConfigTimeCutMode();
        timeCutMode = (session && session.timeCutMode) || tierCfgMode || sch.timeCutMode || DEFAULT_SCHEDULE.timeCutMode;
      }

      const rawPool = b.prizePoolKrw !== undefined ? b.prizePoolKrw : b.prize_pool_krw;
      const prizePoolKrw = rawPool != null && rawPool !== ""
        ? Number(rawPool)
        : (session && session.prizePoolKrw != null ? Number(session.prizePoolKrw) : (sch.prizePoolKrw || 0));
      if (typeof rawPool === "boolean" || !(Number.isInteger(prizePoolKrw) && prizePoolKrw >= 0 && prizePoolKrw <= PRIZE_POOL_MAX_KRW)) {
        return res.status(400).json({ error: { code: "bad_prize_pool" } });
      }

      const rawSplit = b.prizeSplitMode !== undefined ? b.prizeSplitMode : b.prize_split_mode;
      const prizeSplitMode = rawSplit != null && rawSplit !== ""
        ? String(rawSplit)
        : ((session && session.prizeSplitMode) || sch.prizeSplitMode || "attainment");
      if (!VALID_PRIZE_SPLIT_MODES.has(prizeSplitMode)) return res.status(400).json({ error: { code: "bad_prize_split_mode" } });

      const rawSheet = b.sheetUrl !== undefined ? b.sheetUrl : b.sheet_url;
      const sheetUrl = rawSheet !== undefined ? normSheetUrl(rawSheet) : normSheetUrl(session && session.sheetUrl);

      const teamGoals = {};
      const teamLabels = {};
      const teamSlotPenalties = {};
      const teamQuotas = {};
      const liveTokens = {};
      const usedLabels = new Set();
      const voiceRooms = Array.isArray(b.voiceRooms) ? b.voiceRooms : [];
      const voiceLinks = b.voiceLinks != null ? b.voiceLinks : null;
      const guildId = normSnowflakeId(b.guildId);

      const launchedTeams = balanced.teams.map((t, idx) => {
        const gq = computeTeamGoalAndQuotas(t, { durationMin });
        const captainIgn = (gq.members[0] && gq.members[0].ign) || `${idx + 1}`;
        let label = `${captainShortOf(captainIgn)}팀`;
        if (usedLabels.has(label)) label = `${captainShortOf(captainIgn)}${idx + 1}팀`;
        usedLabels.add(label);
        const dbTeamName = t.name || `${idx + 1}팀`;
        teamGoals[dbTeamName] = gq.goal;
        teamLabels[dbTeamName] = label;
        liveTokens[dbTeamName] = crypto.randomBytes(12).toString("hex");
        if (racePenalty === "tier_scaled" || racePenalty === "zero_contrib") {
          teamSlotPenalties[dbTeamName] = gq.members.map((m) => tierDeathPenaltyOf(m.tier));
        }
        const platform = (gq.members[0] && gq.members[0].platform === "kakao") ? "kakao" : (b.platform === "kakao" ? "kakao" : "steam");
        const { voiceRoom, voiceChannelId, voiceUrl } = resolveTeamVoice({
          idx,
          dbTeamName,
          label,
          voiceRooms,
          voiceLinks,
          guildId,
        });
        const members = gq.members.map((m, mi) => ({
          slot: m.slot,
          ign: m.ign,
          discordId: m.discordId || null,
          discordName: m.discordName || null,
          grade: m.grade || null,
          cps: m.cps,
          tier: m.tier != null ? m.tier : null,
          isRookie: !!m.isRookie,
          ...(m.isRookieStarter ? { isRookieStarter: true } : {}),
          ...(m.isFirstTime ? { isFirstTime: true } : {}),
          deathPenalty: (racePenalty === "tier_scaled" || racePenalty === "zero_contrib") ? teamSlotPenalties[dbTeamName][mi] : m.deathPenalty,
          quotaPts: m.quotaPts,
          quota: m.quotaPts,
          quotaKills: m.quotaKills,
          targetKills: m.quotaKills,
          ...(m.careerSeason ? { careerSeason: m.careerSeason } : {}),
        }));
        teamQuotas[dbTeamName] = members.map((m) => ({
          slot: m.slot,
          ign: m.ign,
          tier: m.tier,
          quotaPts: m.quotaPts,
          quotaKills: m.quotaKills,
          ...(m.isRookieStarter ? { isRookieStarter: true } : {}),
        }));
        return {
          teamIndex: idx + 1,
          name: dbTeamName,
          displayName: label,
          platform,
          teamSize: t.teamSize,
          goal: gq.goal,
          totalCps: gq.totalCps,
          voiceRoom,
          voiceChannelId,
          voiceUrl,
          members,
        };
      });

      // 4) event_defs 생성 → event_teams 등록(allowExpired: false) → ops_state['killrace:event:<id>'] 설정 저장
      const parsedStart = b.startAt != null && b.startAt !== "" ? parseMs(b.startAt) : NaN;
      const startMs = Number.isFinite(parsedStart)
        ? parsedStart
        : (session && Number.isFinite(session.startAt) && session.startAt >= at - 15 * 60000 ? session.startAt : at);
      const endMs = startMs + durationMin * 60000;
      const title = String(b.title || (session && session.title) || `${kstMd(startMs)} GmI 자동 킬내기`).replace(/\s+/g, " ").trim().slice(0, 40);

      const boostSeqs = Array.isArray(b.boostSeqs)
        ? b.boostSeqs.map(Number)
        : (session && Array.isArray(session.boostSeqs) ? session.boostSeqs : [...sch.boostSeqs]);
      const boostMul = Number.isFinite(Number(b.boostMul))
        ? Number(b.boostMul)
        : (session && Number.isFinite(Number(session.boostMul)) ? Number(session.boostMul) : sch.boostMul);
      const lateRevive = b.lateRevive != null ? String(b.lateRevive) : (session && session.lateRevive) || sch.lateRevive || "penalty";
      const rawCutSec = b.lateReviveCutSec !== undefined ? b.lateReviveCutSec : (session && session.lateReviveCutSec);
      const lateReviveCutSec = rawCutSec != null && rawCutSec !== "" && Number.isInteger(Number(rawCutSec)) && Number(rawCutSec) >= 0 && Number(rawCutSec) <= 3600
        ? Number(rawCutSec) : null;
      const discordChannelId = b.discordChannelId != null && String(b.discordChannelId).trim()
        ? String(b.discordChannelId).trim()
        : (session && session.discordChannelId) || sch.discordChannelId || null;

      const ev = await killrace.createEvent({ name: title, start: startMs, end: endMs, ...(lateReviveCutSec != null ? { lateReviveCutSec } : {}) });
      const warnings = [];
      for (const team of launchedTeams) {
        const reg = await killrace.registerTeam({
          eventId: ev.id,
          teamName: team.name,
          platform: team.platform,
          igns: team.members.map((m) => m.ign),
          allowExpired: false,
        });
        if (reg && Array.isArray(reg.inactiveWarnings) && reg.inactiveWarnings.length) {
          for (const w of reg.inactiveWarnings) warnings.push({ team: team.displayName, slot: w.slot, ign: w.ign });
        }
      }
      await killrace.saveConfig(ev.id, {
        scoring,
        racePenalty,
        teamGoals,
        teamLabels,
        teamQuotas,
        liveTokens,
        timeCutMode,
        prizePoolKrw,
        prizeSplitMode,
        sheetUrl,
        ...(Object.keys(teamSlotPenalties).length ? { teamSlotPenalties } : {}),
        boostMode: "seq",
        boostSeqs,
        boostMul,
        lateRevive,
        revivePhase: 4,
        ...(lateReviveCutSec != null ? { lateReviveCutSec } : {}),
        auto: true,
        teamSize: balanced.teamSize,
        autoManaged: true,
        notifyInServer: b.notifyInServer === true,
        ...(discordChannelId ? { discordChannelId } : {}),
      });

      const boardUrl = `${clancupBase}/killnaegi-board.html?event=${ev.id}`;
      const obsUrl = `${clancupBase}/killnaegi-board.html?event=${ev.id}&obs=1`;
      const sixmen = balanced.sixthMen.map(sanitizeSixman);
      const nextSession = {
        ...(session || {
          v: 1,
          sessionId: `auto-${kstDateStr(startMs)}-${crypto.randomBytes(4).toString("hex")}`,
          entries: [],
          autoOpened: false,
          openedAt: at,
          discordForumId: null,
          discordThreadId: null,
          discordMessageId: null,
        }),
        rev: session ? (Number(session.rev) || 0) + 1 : 1,
        updatedAt: new Date(at).toISOString(),
        title,
        kstDate: kstDateStr(startMs),
        status: "live",
        startAt: ev.start,
        endAt: ev.end,
        checkinAt: ev.start - 20 * 60000,
        durationMin,
        scoring,
        racePenalty,
        boostSeqs,
        boostMul,
        lateRevive,
        timeCutMode,
        prizePoolKrw,
        prizeSplitMode,
        sheetUrl,
        liveTokens,
        discordChannelId,
        launchedAt: at,
        eventId: ev.id,
        boardUrl,
        obsUrl,
        teams: launchedTeams,
        sixmen,
        warnings,
      };
      nextSession.counts = computeCounts(nextSession.entries);
      await saveCurrent(nextSession);
      const launchedTeamIgns = launchedTeams.map((t) => t.members.map((m) => m.ign));
      const launchedParticipantIgns = [...new Set([
        ...launchedTeamIgns.flat(),
        ...((nextSession.entries || []).map((e) => e && e.pubgName)),
      ].filter(Boolean).map(String))];
      const launchedParticipantDiscordIds = [...new Set([
        ...launchedTeams.flatMap((t) => t.members.map((m) => m && m.discordId)),
        ...((nextSession.entries || []).map((e) => e && e.discordId)),
      ].filter(Boolean).map(String))];
      await appendHistory({
        sessionId: nextSession.sessionId,
        eventId: ev.id,
        title,
        kstDate: nextSession.kstDate,
        openedAt: Number.isFinite(nextSession.openedAt) ? nextSession.openedAt : at,
        launchedAt: at,
        teams: launchedTeamIgns,
        participantIgns: launchedParticipantIgns,
        participantDiscordIds: launchedParticipantDiscordIds,
      });

      log.log(`[killrace-auto] launched event#${ev.id} teams=${launchedTeams.length} sixmen=${sixmen.length}`);
      emitSessionMutated("launch", nextSession, { actorDiscordId: (viewer && viewer.id) ? String(viewer.id) : null, promotedDiscordId: null });
      return res.json({
        ok: true,
        eventId: ev.id,
        boardUrl,
        obsUrl,
        timeCutMode,
        prizePoolKrw,
        prizeSplitMode,
        sheetUrl,
        teams: launchedTeams.map(sanitizeTeam),
        sixmen,
        warnings,
        diagnostics: balanced.diagnostics,
        session: viewSession(nextSession, { includeDiscordId: !!isHost(req), viewerDiscordId: viewer && viewer.id ? viewer.id : null, liveTokens }),
      });
    });
  });

  // GET /api/killrace/auto/schedule (isHost || isOwner)
  const getSchedule = guard(async (req, res) => {
    if (!(await checkHostOrOwner(req))) {
      const hasUser = !!userOf(req);
      return res.status(hasUser ? 403 : 401).json({ error: { code: hasUser ? "forbidden" : "unauthorized" } });
    }
    const schedule = await loadSchedule();
    return res.json({ ok: true, schedule });
  });

  // POST /api/killrace/auto/schedule (isHost || isOwner)
  const postSchedule = guard(async (req, res) => {
    if (!(await checkHostOrOwner(req))) {
      const hasUser = !!userOf(req);
      return res.status(hasUser ? 403 : 401).json({ error: { code: hasUser ? "forbidden" : "unauthorized" } });
    }
    const b = req.body && typeof req.body === "object" ? req.body : {};
    if (b.startHHMM != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.startHHMM).trim())) {
      return res.status(400).json({ error: { code: "bad_start_hhmm" } });
    }
    if (b.days != null && (!Array.isArray(b.days) || b.days.some((d) => !(Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6)))) {
      return res.status(400).json({ error: { code: "bad_days" } });
    }
    if (b.durationMin != null && !(Number.isInteger(Number(b.durationMin)) && Number(b.durationMin) >= 30 && Number(b.durationMin) <= 360)) {
      return res.status(400).json({ error: { code: "bad_duration" } });
    }
    if (b.openBeforeMin != null && !(Number.isInteger(Number(b.openBeforeMin)) && Number(b.openBeforeMin) >= 15 && Number(b.openBeforeMin) <= 720)) {
      return res.status(400).json({ error: { code: "bad_open_before" } });
    }
    if (b.scoring != null && b.scoring !== "race" && b.scoring !== "classic") {
      return res.status(400).json({ error: { code: "bad_scoring" } });
    }
    if (b.racePenalty != null && !VALID_RACE_PENALTIES.has(b.racePenalty)) {
      return res.status(400).json({ error: { code: "bad_penalty" } });
    }
    if (b.discordChannelId != null && b.discordChannelId !== "" && !/^\d{5,25}$/.test(String(b.discordChannelId).trim())) {
      return res.status(400).json({ error: { code: "bad_discord_channel" } });
    }
    const rawTimeCut = b.timeCutMode !== undefined ? b.timeCutMode : b.time_cut_mode;
    if (rawTimeCut != null && !ACCEPTED_TIME_CUT_MODES.has(rawTimeCut)) {
      return res.status(400).json({ error: { code: "bad_time_cut_mode" } });
    }
    const rawPool = b.prizePoolKrw !== undefined ? b.prizePoolKrw : b.prize_pool_krw;
    if (rawPool != null && (typeof rawPool === "boolean" || !(Number.isInteger(Number(rawPool)) && Number(rawPool) >= 0 && Number(rawPool) <= PRIZE_POOL_MAX_KRW))) {
      return res.status(400).json({ error: { code: "bad_prize_pool" } });
    }
    const rawSplit = b.prizeSplitMode !== undefined ? b.prizeSplitMode : b.prize_split_mode;
    if (rawSplit != null && !VALID_PRIZE_SPLIT_MODES.has(rawSplit)) {
      return res.status(400).json({ error: { code: "bad_prize_split_mode" } });
    }

    return serial(async () => {
      const prev = await loadSchedule();
      const next = await saveSchedule({ ...prev, ...b });
      return res.json({ ok: true, schedule: next });
    });
  });

  // GET /api/killrace/auto/players/:eventId/summary (공개 · 수능형 1~9 상대 티어 + 상금 차등 분배 + 검증 요약 · x-admin-key 진행자/봇은 DM 자동화용 discordId 포함 + private, no-store)
  const getPlayersSummary = guard(async (req, res) => {
    const rawId = req.params && req.params.eventId;
    if (!/^\d{1,6}$/.test(String(rawId || ""))) return res.status(400).json({ error: { code: "bad_event" } });
    const eventId = Number(rawId);
    const host = !!isHost(req);
    if (host && typeof res.setHeader === "function") {
      res.setHeader("Cache-Control", "private, no-store");
    }
    let board;
    let pl;
    try {
      [board, pl] = await Promise.all([
        killrace.board({ admin: false, eventId }),
        killrace.players({ eventId }),
      ]);
    } catch (e) {
      if (e && e.userMsg) return res.status(404).json({ error: { code: "no_event" } });
      throw e;
    }

    const [cfg, capState, session] = await Promise.all([
      typeof killrace.loadConfig === "function" ? killrace.loadConfig(eventId).catch(() => ({})) : Promise.resolve({}),
      opsGet(captainKey(eventId)).catch(() => null),
      loadCurrent(),
    ]);

    // 동일 eventId 세션의 팀원 메타(isRookie · host 전용 discordId) 교차 참조
    const sessByIgn = new Map();
    const sessByTeamSlot = new Map();
    if (session && Number(session.eventId) === eventId) {
      for (const st of (Array.isArray(session.teams) ? session.teams : [])) {
        if (!st || !Array.isArray(st.members)) continue;
        for (const m of st.members) {
          if (!m || typeof m !== "object") continue;
          const meta = {
            discordId: m.discordId ? String(m.discordId) : null,
            isRookie: !!m.isRookie || isRookiePlayer(m),
          };
          const ignLow = String(m.ign || m.pubgName || "").trim().toLowerCase();
          if (ignLow && !sessByIgn.has(ignLow)) sessByIgn.set(ignLow, meta);
          if (m.slot != null) {
            if (st.name) sessByTeamSlot.set(`${st.name}|${Number(m.slot)}`, meta);
            if (st.displayName) sessByTeamSlot.set(`${st.displayName}|${Number(m.slot)}`, meta);
          }
        }
      }
      for (const e of (Array.isArray(session.entries) ? session.entries : [])) {
        if (!e || typeof e !== "object") continue;
        const ignLow = String(e.pubgName || e.ign || "").trim().toLowerCase();
        if (!ignLow || sessByIgn.has(ignLow)) continue;
        sessByIgn.set(ignLow, {
          discordId: e.discordId ? String(e.discordId) : null,
          isRookie: !!e.isRookie || isRookiePlayer(e),
        });
      }
    }
    const resolveSessionMember = (teamNames, slot, ign, isSub = false) => {
      const ignLow = String(ign || "").trim().toLowerCase();
      if (ignLow && sessByIgn.has(ignLow)) return sessByIgn.get(ignLow);
      if (!isSub && slot != null) {
        for (const tn of teamNames) {
          if (tn && sessByTeamSlot.has(`${tn}|${Number(slot)}`)) {
            return sessByTeamSlot.get(`${tn}|${Number(slot)}`);
          }
        }
      }
      return null;
    };

    const timeCutMode = (cfg && cfg.timeCutMode) || (board && board.timeCutMode) || "start_only";
    const prizePoolKrw = 0; // 상금 0 · 벌칙만 유지 (q_1797159)
    const prizeSplitMode = (cfg && cfg.prizeSplitMode) || (board && board.prizeSplitMode) || "attainment";
    const sheetUrl = cfg && cfg.sheetUrl !== undefined ? cfg.sheetUrl : ((board && board.sheetUrl) || null);
    const racePenalty = (board && board.race && board.race.penalty) || (cfg && cfg.race && cfg.race.penalty) || "none";

    const revLabels = {};
    for (const [raw, disp] of Object.entries((cfg && cfg.teamLabels) || {})) revLabels[String(disp)] = raw;
    const plByTeam = new Map((pl && Array.isArray(pl.teams) ? pl.teams : []).map((t) => [t.name, t]));
    const capTeams = capState && capState.teams && typeof capState.teams === "object" ? capState.teams : {};

    const flat = [];
    for (const t of (pl && Array.isArray(pl.teams) ? pl.teams : [])) {
      const rawTeam = revLabels[t.name] || t.name;
      for (const p of (Array.isArray(t.players) ? t.players : [])) {
        const meta = resolveSessionMember([rawTeam, t.name], p.slot, p.ign, !!p.sub);
        flat.push({
          team: t.name,
          slot: p.slot,
          ign: p.ign,
          kills: Number(p.kills) || 0,
          damage: Number(p.damage) || 0,
          deaths: Number(p.deaths) || 0,
          games: Number(p.games) || 0,
          chickens: Number(p.chickens) || 0,
          ...(p.sub ? { sub: true } : {}),
          ...(meta && meta.isRookie ? { isRookie: true } : {}),
          ...(host && meta && meta.discordId ? { discordId: meta.discordId } : {}),
        });
      }
    }
    const tieredPlayers = computeRelativeTiers(flat);
    const ev = board && board.event ? board.event : null;
    const finished = !!(ev && Number.isFinite(ev.end) && now() >= ev.end);

    const verificationSummary = { verified: 0, diff: 0, pending: 0, apiOnly: 0, diffItems: [] };
    const rankings = (board && Array.isArray(board.teams) ? board.teams : []).map((t) => {
      const rawName = t.rawName || revLabels[t.name] || t.name;
      const plTeam = plByTeam.get(t.name) || plByTeam.get(rawName) || null;
      const quotaList = (cfg && cfg.teamQuotas && Array.isArray(cfg.teamQuotas[rawName])) ? cfg.teamQuotas[rawName] : [];
      const quotaBySlot = new Map(quotaList.map((q) => [Number(q.slot), q]));
      const quotaByIgn = new Map(quotaList.map((q) => [String(q.ign || "").toLowerCase(), q]));
      const srcPlayers = plTeam && Array.isArray(plTeam.players) && plTeam.players.length
        ? plTeam.players.filter((p) => !p.sub)
        : (Array.isArray(t.members) ? t.members : []);
      const teamOv = cfg && cfg.teamOverrides && cfg.teamOverrides[rawName];
      const slotPenalties = (teamOv && Array.isArray(teamOv.slotPenalty))
        ? teamOv.slotPenalty
        : (cfg && cfg.teamSlotPenalties && Array.isArray(cfg.teamSlotPenalties[rawName]) ? cfg.teamSlotPenalties[rawName] : null);
      const mergedPlayers = srcPlayers.map((p, idx) => {
        const slot = Number(p.slot) || idx + 1;
        const q = quotaBySlot.get(slot) || quotaByIgn.get(String(p.ign || "").toLowerCase()) || null;
        const isRookieStarter = p.isRookieStarter === true || (q != null && q.isRookieStarter === true);
        return {
          ...p,
          slot,
          tier: p.tier != null ? p.tier : (q ? q.tier : null),
          quotaPts: q ? q.quotaPts : (p.quotaPts ?? p.quota ?? 25),
          ...(isRookieStarter ? { isRookieStarter: true } : {}),
        };
      });
      const prizeSplitRaw = computePrizeSplit({
        team: { goal: t.goal, members: t.members, slotPenalties },
        players: mergedPlayers,
        games: Array.isArray(t.rows) ? t.rows : [],
        racePenalty,
        prizePoolKrw,
        prizeSplitMode,
      });
      const prizeSplit = {
        ...prizeSplitRaw,
        members: (Array.isArray(prizeSplitRaw.members) ? prizeSplitRaw.members : []).map((m) => {
          const meta = resolveSessionMember([rawName, t.name], m.slot, m.ign, false);
          return {
            ...m,
            ...(meta && meta.isRookie ? { isRookie: true } : {}),
            ...(host && meta && meta.discordId ? { discordId: meta.discordId } : {}),
          };
        }),
      };
      const rec = reconcileTeamReports(Array.isArray(t.rows) ? t.rows : [], capTeams[rawName] || [], {
        scoring: (board && board.scoring) || "classic",
        racePenalty,
        slotPenalties,
      });
      verificationSummary.verified += rec.counts.verified;
      verificationSummary.diff += rec.counts.diff;
      verificationSummary.pending += rec.counts.pending;
      verificationSummary.apiOnly += rec.counts.apiOnly;
      for (const d of rec.diffs) {
        verificationSummary.diffItems.push({ team: t.name, seq: d.seq, summary: d.diffSummary });
      }
      return {
        rank: t.rank,
        name: t.name,
        total: t.total,
        goal: t.goal != null ? t.goal : null,
        reachedAt: t.reachedAt != null ? t.reachedAt : null,
        progress: t.progress != null ? t.progress : null,
        games: t.games,
        kills: t.kills,
        damage: t.damage,
        chickens: t.chickens,
        verification: rec.counts,
        prizeSplit,
      };
    });

    return res.json({
      ok: true,
      eventId,
      eventName: ev ? ev.name : null,
      season: ev && ev.season ? ev.season : (eventId >= OFFICIAL_SINCE_EVENT_ID ? "official" : "beta"),
      finished,
      scoring: (board && board.scoring) || "classic",
      timeCutMode,
      prizePoolKrw,
      prizeSplitMode,
      sheetUrl,
      verificationSummary,
      rankings,
      players: tieredPlayers,
    });
  });

  // POST /api/killrace/auto/dropout (isHost || isOwner) — T+0m 결원 식스맨 투입 또는 3인 보정(×1.18 · [4,3,2]) 발동
  const postDropout = guard(async (req, res) => {
    if (!(await checkHostOrOwner(req))) {
      const hasUser = !!userOf(req);
      return res.status(hasUser ? 403 : 401).json({ error: { code: hasUser ? "forbidden" : "unauthorized" } });
    }
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const droppedIgn = String(b.droppedIgn || "").trim();
    if (!droppedIgn || droppedIgn.length > 40) return res.status(400).json({ error: { code: "bad_dropped_ign" } });
    const replacementIgn = b.replacementIgn != null && String(b.replacementIgn).trim()
      ? String(b.replacementIgn).trim().slice(0, 40)
      : null;
    const reqTeamName = b.teamName != null && String(b.teamName).trim() ? String(b.teamName).trim() : null;
    const reqEventId = b.eventId != null && b.eventId !== "" ? Number(b.eventId) : null;
    if (reqEventId != null && !(Number.isInteger(reqEventId) && reqEventId > 0)) {
      return res.status(400).json({ error: { code: "bad_event" } });
    }

    return serial(async () => {
      const session = await loadCurrent();
      const eventId = reqEventId || (session && session.eventId != null ? Number(session.eventId) : null);
      if (!eventId) return res.status(409).json({ error: { code: "no_live_event" } });

      const [cfg, dbTeams] = await Promise.all([
        typeof killrace.loadConfig === "function" ? killrace.loadConfig(eventId).catch(() => ({})) : Promise.resolve({}),
        typeof killrace.loadTeams === "function" ? killrace.loadTeams(eventId).catch(() => []) : Promise.resolve([]),
      ]);
      const sessionTeams = session && Number(session.eventId) === eventId && Array.isArray(session.teams) ? session.teams : [];

      const revLabels = {};
      if (cfg && cfg.teamLabels && typeof cfg.teamLabels === "object") {
        for (const [k, v] of Object.entries(cfg.teamLabels)) revLabels[String(v)] = k;
      }
      for (const st of sessionTeams) {
        if (st && st.displayName && st.name) revLabels[String(st.displayName)] = st.name;
      }

      const lowDrop = droppedIgn.toLowerCase();
      let rawTeamName = reqTeamName ? (revLabels[reqTeamName] || reqTeamName) : null;
      if (!rawTeamName) {
        const fromDb = dbTeams.find((t) => (t.members || []).some((m) => String(m.ign || "").toLowerCase() === lowDrop));
        const fromSess = sessionTeams.find((t) => (t.members || []).some((m) => String(m.ign || "").toLowerCase() === lowDrop));
        rawTeamName = (fromDb && fromDb.name) || (fromSess && fromSess.name) || null;
      }
      if (!rawTeamName) return res.status(404).json({ error: { code: "team_not_found" } });

      const dbTeam = dbTeams.find((t) => t.name === rawTeamName) || null;
      const sessTeam = sessionTeams.find((t) => t.name === rawTeamName) || null;
      if (!dbTeam && !sessTeam && !reqTeamName) return res.status(404).json({ error: { code: "team_not_found" } });

      const dbDropMem = dbTeam ? (dbTeam.members || []).find((m) => String(m.ign || "").toLowerCase() === lowDrop) : null;
      const sessDropMem = sessTeam ? (sessTeam.members || []).find((m) => String(m.ign || "").toLowerCase() === lowDrop) : null;
      if ((dbTeam || sessTeam) && !dbDropMem && !sessDropMem) {
        return res.status(404).json({ error: { code: "member_not_found" } });
      }
      const droppedSlot = (dbDropMem && dbDropMem.slot) || (sessDropMem && sessDropMem.slot) || null;

      if (replacementIgn) {
        let resolvedIgn = replacementIgn;
        let updatedInDb = false;

        if (typeof killrace.setSub === "function" && droppedSlot != null) {
          try {
            const subRes = await killrace.setSub({ eventId, teamName: rawTeamName, slot: droppedSlot, ign: replacementIgn });
            if (subRes && subRes.sub && subRes.sub.ign) resolvedIgn = subRes.sub.ign;
            updatedInDb = true;
          } catch (_) { /* 아래 clan_registry / registerTeam 경로로 폴백 */ }
        }

        if (!updatedInDb) {
          const clanRec = await lookupClanRegistry({ pubgName: replacementIgn });
          if (clanRec && clanRec.pubg_name) resolvedIgn = String(clanRec.pubg_name).trim();
          const platform = (dbTeam && dbTeam.platform) || (sessTeam && sessTeam.platform) || "steam";
          if (sbUpsert && dbTeam) {
            const nextMembers = (dbTeam.members || []).map((m) =>
              String(m.ign || "").toLowerCase() === lowDrop
                ? { ...m, ign: resolvedIgn, ...(clanRec && clanRec.account_id ? { accountId: clanRec.account_id } : {}) }
                : m
            );
            const existingSubs = (dbTeam.subs || []).map((s) => ({ ...s, sub: true }));
            await sbUpsert("event_teams", { event_id: eventId, team_name: rawTeamName, platform, members: [...nextMembers, ...existingSubs] }, "event_id,team_name");
            updatedInDb = true;
          } else if (typeof killrace.registerTeam === "function" && (dbTeam || sessTeam)) {
            const srcMembers = (dbTeam && dbTeam.members) || (sessTeam && sessTeam.members) || [];
            const nextIgns = srcMembers.map((m) => (String(m.ign || "").toLowerCase() === lowDrop ? resolvedIgn : m.ign));
            if (nextIgns.length >= 2) {
              await killrace.registerTeam({ eventId, teamName: rawTeamName, platform, igns: nextIgns, allowExpired: true });
              updatedInDb = true;
            }
          }
        }

        if (session && sessTeam) {
          sessTeam.members = (sessTeam.members || []).map((m) =>
            String(m.ign || "").toLowerCase() === lowDrop
              ? { ...m, ign: resolvedIgn, replacedIgn: m.ign }
              : m
          );
          if (Array.isArray(session.sixmen)) {
            session.sixmen = session.sixmen.filter((s) => String(s.ign || "").toLowerCase() !== resolvedIgn.toLowerCase());
          }
          touchSession(session, now());
          await saveCurrent(session);
        }

        log.log(`[killrace-auto] dropout_sub event#${eventId} team=${rawTeamName} db=${updatedInDb}`);
        return res.json({
          ok: true,
          action: "sub_deployed",
          eventId,
          teamName: rawTeamName,
          droppedIgn,
          replacementIgn: resolvedIgn,
        });
      }

      const override = { teamSize: 3, scoreMultiplier: 1.18, slotPenalty: [4, 3, 2] };
      const existingOverrides = (cfg && cfg.teamOverrides && typeof cfg.teamOverrides === "object")
        ? { ...cfg.teamOverrides }
        : {};
      existingOverrides[rawTeamName] = override;
      await killrace.saveConfig(eventId, { teamOverrides: existingOverrides });

      if (session && sessTeam) {
        sessTeam.fallback3Man = true;
        sessTeam.override = override;
        touchSession(session, now());
        await saveCurrent(session);
      }

      log.log(`[killrace-auto] dropout_3man event#${eventId} team=${rawTeamName}`);
      return res.json({
        ok: true,
        action: "fallback_3man",
        eventId,
        teamName: rawTeamName,
        droppedIgn,
        override,
      });
    });
  });

  // 1분 주기 스케줄 점검 (opt-in: schedule.enabled === true 일 때만 자동 오픈)
  async function tick() {
    try {
      const [sch, cur] = await Promise.all([loadSchedule(), loadCurrent()]);
      const chk = shouldAutoOpenNow(sch, cur, now());
      if (!chk.open) return chk.reason;
      const r = await serial(() => openSessionInternal({
        startAt: chk.startAt,
        durationMin: sch.durationMin,
        scoring: sch.scoring,
        racePenalty: sch.racePenalty,
        boostSeqs: sch.boostSeqs,
        boostMul: sch.boostMul,
        lateRevive: sch.lateRevive,
        timeCutMode: sch.timeCutMode,
        prizePoolKrw: sch.prizePoolKrw,
        prizeSplitMode: sch.prizeSplitMode,
        discordChannelId: sch.discordChannelId,
        autoOpened: true,
      }));
      return r.ok ? "opened" : r.code;
    } catch (e) {
      log.warn("[killrace-auto] tick_failed", String((e && e.message) || e).slice(0, 80));
      return "error";
    }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/auto/session", ...mw, getSession);
    app.post("/api/killrace/auto/open", ...mw, postOpen);
    app.post("/api/killrace/auto/signup", ...mw, postSignup);
    app.post("/api/killrace/auto/checkin", ...mw, postCheckin);
    app.post("/api/killrace/auto/cancel", ...mw, postCancel);
    app.post("/api/killrace/auto/bind-thread", ...mw, postBindThread);
    app.post("/api/killrace/auto/launch", ...mw, postLaunch);
    app.post("/api/killrace/auto/dropout", ...mw, postDropout);
    app.get("/api/killrace/auto/schedule", ...mw, getSchedule);
    app.post("/api/killrace/auto/schedule", ...mw, postSchedule);
    app.get("/api/killrace/auto/players/:eventId/summary", ...mw, getPlayersSummary);
  }

  return {
    mount,
    tick,
    getSession,
    postOpen,
    postSignup,
    postCheckin,
    postCancel,
    postBindThread,
    postLaunch,
    postDropout,
    getSchedule,
    postSchedule,
    getPlayersSummary,
  };
}

module.exports = {
  createAuto,
  AUTO_CURRENT_KEY,
  AUTO_SCHEDULE_KEY,
  AUTO_HISTORY_KEY,
  CLANCUP_BASE_DEFAULT,
  MAX_DAILY_OPENS,
  HOLD_ROLE_ID,
  INACTIVE_WARNING_MSG,
  ROOKIE_SAFE_TIER,
  DEFAULT_SCHEDULE,
  SCHEDULE_OVERRIDES,
  ACCEPTED_TIME_CUT_MODES,
  findScheduleOverride,
  resolveEngineTimeCutMode,
  resolveTierTimeCutMode,
  evaluateMatchTimeCutoff,
  RELATIVE_TIER_LABELS,
  SUNEUNG_CUTOFFS,
  FIRST_PARTICIPATION_LABEL,
  TIER_TO_CPS_TABLE,
  SIXTH_MAN_HONOR_BONUS,
  tierToCpsPrior,
  isRookiePlayer,
  normDiscordVoiceUrl,
  resolveCareerBySeason,
  computeTeamGoalAndQuotas,
  computeOfficialTierTable,
  computeRelativeTiers,
  shouldAutoOpenNow,
  countTodayOpens,
  normSchedule,
  captainShortOf,
  sanitizeSession,
  OFFICIAL_SINCE_EVENT_ID,
  _test: { computeCounts, sanitizeEntry, sanitizeTeam, sanitizeSixman, sanitizeSchedulePublic, kstDateStr, kstDow, atKstMs, isHighTierPenaltyMember, normRacePenalty, resolveCareerBySeason, normSnowflakeId, normDiscordVoiceUrl, isRookiePlayer, resolveTeamVoice },
};
