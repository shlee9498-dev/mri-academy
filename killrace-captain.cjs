"use strict";
// ═══════════════ GmI 킬내기 v4 — 팀장 실시간 입력 · PUBG API 자동 대조 · 티어 할당 차등 상금 분배 ═══════════════
// 소관: GmI(카지노 트랙) · 코드 소재 mri-academy.
// 저장 정본: ops_state 'killrace:captain:<eventId>' (단일 원천 · serial() 직렬화 · DDL 미적용 환경 100% 동작).
// 중요 원칙:
//   1) 확정 순위(team.rank) · 확정 총점(team.total)은 절대 변조하지 않는다(?obs=1 순수 유지).
//   2) 상금 분배(prizeSplit)는 오직 확정 PUBG API 기록만으로 계산한다.
//   3) 팀장 입력 인증은 팀 단위 격리(liveToken 은 헤더 x-live-token 또는 body.t 만 허용 · 쿼리스트링 금지 · timingSafeEqual).

const crypto = require("crypto");
const {
  HARD_END_GRACE_MS,
  VALID_PRIZE_SPLIT_MODES,
  scoring: { SLOT_PENALTY, TIER_DEATH_PENALTY_NONE, tierDeathPenaltyOf, isZeroContrib, CHICKEN_BONUS, baseScore, raceScore },
  _test: { mapKo },
} = require("./killrace.cjs");
const { buildClanRegistryDiscordQuery, resolveRegistryAccounts } = require("./killrace-identity.cjs");

const CAPTAIN_KEY_PREFIX = "killrace:captain:";
const AUTO_CURRENT_KEY = "killrace:auto:current";
const LEGAL_CAP_KRW = 50_000;
const ROOKIE_STARTER_ATTAINMENT_CAP = null; // 상금 0 · 벌칙만 유지(q_1797159) — 150% 상금 캡 폐지
const MAX_REPORTS_PER_TEAM = 30;
const MAX_REPORTS_TOTAL = 400;
const MAX_IMPORT_ROWS = 20;
const DAMAGE_DIFF_TOLERANCE = 50;

const captainKey = (evId) => `${CAPTAIN_KEY_PREFIX}${Number(evId)}`;

function safeTokenEq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// CSV 수식 주입 방어(=, +, -, @, 탭, CR 앞에 작은따옴표 부착)
function sanitizeCell(v) {
  const raw = String(v == null ? "" : v);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) || safe !== raw ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const MAP_ALIAS = Object.freeze({
  erangel: "에란겔",
  baltic: "에란겔",
  miramar: "미라마",
  desert: "미라마",
  taego: "태이고",
  tiger: "태이고",
  rondo: "론도",
  neon: "론도",
  vikendi: "비켄디",
  deston: "데스턴",
  kiki: "데스턴",
  sanhok: "사녹",
  savage: "사녹",
  karakin: "카라킨",
  paramo: "파라모",
  haven: "헤이븐",
});

function normMapName(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  const ko = mapKo(s);
  if (ko && ko !== s && ko !== "맵?") return ko;
  const low = s.toLowerCase();
  if (MAP_ALIAS[low]) return MAP_ALIAS[low];
  return s;
}

function isIntInRange(v, lo, hi) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean" || typeof v === "object") return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi;
}

function pickField(obj, camel, snake) {
  if (!obj || typeof obj !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, camel) && obj[camel] !== undefined) return obj[camel];
  if (snake && Object.prototype.hasOwnProperty.call(obj, snake) && obj[snake] !== undefined) return obj[snake];
  return undefined;
}

// ═══════════════ 1. 동주 v3 기준 티어 할당 차등 상금 분배 (순수 함수) ═══════════════
// - contrib = round((kills + damage/100 + chickenShare - deathPenalty) * 10) / 10
// - attainment = round((contrib / quotaPts) * 1000) / 1000
// - weight: attainment(max(0, attainment)) | quota(quotaPts) | hybrid(0.5*quotaShare + 0.5*attShare)
// - sum(w) <= 0 → 전원 균등 1/N
// - unit: pool >= 1000 && pool % 1000 === 0 -> 1000; pool >= 100 && pool % 100 === 0 -> 100; else 1
// - 잔액 rem = pool - sum(base_i) → 단일 1위(raw desc → attainment desc → contrib desc → kills desc → damage desc → ign asc → slot asc)
//   에 전액 배정하여 sum(prizeKrw) === pool 100% 보장.
function computePrizeSplit({
  team = null,
  players = null,
  games = null,
  racePenalty = "none",
  prizePoolKrw = 0,
  prizeSplitMode = "attainment",
} = {}) {
  const mode = VALID_PRIZE_SPLIT_MODES.has(prizeSplitMode) ? prizeSplitMode : "attainment";
  const pool = 0; // 상금 0 · 벌칙만 유지 (q_1797159 · 2026-12-13 무리 확정)
  const rawPlayers = Array.isArray(players) && players.length
    ? players
    : (team && Array.isArray(team.members) ? team.members : []);
  const N = rawPlayers.length;

  const teamGoalFallback = rawPlayers.reduce(
    (s, m) => s + Math.max(1, Math.round(Number(m && (m.quotaPts ?? m.quota ?? 25)) || 25)),
    0
  );
  const teamGoal = team && Number.isFinite(Number(team.goal)) && Number(team.goal) > 0
    ? Number(team.goal)
    : teamGoalFallback;

  if (!N) {
    return {
      mode,
      prizePoolKrw: pool,
      legalCapKrw: LEGAL_CAP_KRW,
      hasOverLegalCap: false,
      teamGoal,
      members: [],
    };
  }

  const slotPenalties = (team && Array.isArray(team.slotPenalties) && team.slotPenalties.length)
    ? team.slotPenalties
    : (team && team.override && Array.isArray(team.override.slotPenalty) && team.override.slotPenalty.length)
      ? team.override.slotPenalty
      : null;

  const baseMembers = rawPlayers.map((m, idx) => {
    const slot = Number.isInteger(Number(m && m.slot)) && Number(m.slot) >= 1 ? Number(m.slot) : idx + 1;
    const ign = String((m && (m.ign || m.pubgName || m.name)) || `Slot${slot}`).trim();
    const tier = m && m.tier != null && m.tier !== "" && Number.isFinite(Number(m.tier)) ? Number(m.tier) : null;
    const rawQuota = m && (m.quotaPts !== undefined ? m.quotaPts : m.quota);
    const quotaPts = Math.max(1, Math.round(Number(rawQuota != null && rawQuota !== "" ? rawQuota : 25) || 25));
    const slotPen = m && Number.isFinite(Number(m.deathPenalty))
      ? Number(m.deathPenalty)
      : (slotPenalties && Number.isFinite(Number(slotPenalties[idx]))
        ? Number(slotPenalties[idx])
        : (tier != null ? tierDeathPenaltyOf(tier) : (SLOT_PENALTY[slot - 1] ?? SLOT_PENALTY[idx] ?? TIER_DEATH_PENALTY_NONE)));
    const isRookieStarter = !!(m && m.isRookieStarter === true);
    return {
      idx,
      slot,
      ign,
      ignLow: ign.toLowerCase(),
      tier,
      quotaPts,
      slotPen,
      isRookieStarter,
      kills: 0,
      damage: 0,
      deaths: 0,
      chickenShare: 0,
      deathPenalty: 0,
      src: m || {},
    };
  });

  const bySlot = new Map(baseMembers.map((m) => [m.slot, m]));
  const byIgn = new Map(baseMembers.map((m) => [m.ignLow, m]));
  const findMember = (gm) => {
    if (!gm || typeof gm !== "object") return null;
    if (gm.slot != null && bySlot.has(Number(gm.slot))) return bySlot.get(Number(gm.slot));
    const low = String(gm.ign || gm.name || "").trim().toLowerCase();
    if (low && byIgn.has(low)) return byIgn.get(low);
    return null;
  };

  const confirmedGames = (Array.isArray(games) ? games : []).filter(
    (g) => g && !g.void && !g.leave && !g.leave_flag && !g.reviveOut && g.seq !== null
  );

  let usedGameMemberStats = false;
  let usedGameChicken = false;
  const usePen = (racePenalty || "none") !== "none";

  for (const g of confirmedGames) {
    const gMembers = Array.isArray(g.members)
      ? g.members
      : (g.deaths && Array.isArray(g.deaths.members) ? g.deaths.members : null);
    const verdictArr = g.deaths && Array.isArray(g.deaths.verdict) ? g.deaths.verdict : null;
    const deadSlotsArr = Array.isArray(g.deadSlots) ? g.deadSlots : null;
    const place = Number(g.place ?? g.win_place ?? 0);
    const penBySlot = g.penBySlot && typeof g.penBySlot === "object" ? g.penBySlot : null;

    let deadSet = null;
    let deadKnown = false;
    if (verdictArr && verdictArr.length) {
      deadKnown = true;
      deadSet = new Set(verdictArr.filter((v) => v && v.dead).map((v) => Number(v.slot)));
    } else if (deadSlotsArr) {
      deadKnown = true;
      deadSet = new Set(deadSlotsArr.map(Number));
    } else if (gMembers && gMembers.length && gMembers.some((gm) => typeof gm.dead === "boolean" || (typeof gm.deathType === "string" && gm.deathType !== ""))) {
      deadKnown = true;
      deadSet = new Set();
      for (const gm of gMembers) {
        const mem = findMember(gm);
        const slotNum = mem ? mem.slot : Number(gm.slot);
        const isDead = typeof gm.dead === "boolean" ? gm.dead : (gm.deathType ? gm.deathType !== "alive" : false);
        if (isDead && Number.isFinite(slotNum)) deadSet.add(slotNum);
      }
    }

    if (gMembers && gMembers.length) {
      usedGameMemberStats = true;
      for (const gm of gMembers) {
        const mem = findMember(gm);
        if (!mem) continue;
        mem.kills += Math.max(0, Number(gm.kills) || 0);
        mem.damage += Math.max(0, Number(gm.damage) || 0);
        const isDead = deadKnown ? deadSet.has(mem.slot) : false;
        if (isDead) {
          mem.deaths += 1;
          if (usePen) {
            const shouldPenalize = racePenalty === "zero_contrib"
              ? isZeroContrib(gm.kills, gm.damage)
              : true;
            if (shouldPenalize) {
              const p = penBySlot && Number.isFinite(Number(penBySlot[mem.slot])) ? Number(penBySlot[mem.slot]) : mem.slotPen;
              mem.deathPenalty += p;
            }
          }
        }
      }
    }

    if (place === 1) {
      usedGameChicken = true;
      if (deadKnown && deadSet) {
        const alive = baseMembers.filter((m) => !deadSet.has(m.slot));
        if (alive.length > 0) {
          const share = CHICKEN_BONUS / alive.length;
          for (const m of alive) m.chickenShare += share;
        } else {
          const share = CHICKEN_BONUS / Math.max(1, N);
          for (const m of baseMembers) m.chickenShare += share;
        }
      } else {
        const share = CHICKEN_BONUS / Math.max(1, N);
        for (const m of baseMembers) m.chickenShare += share;
      }
    }
  }

  // 판별 개별 멤버 데이터가 없는 경우(요약 players 배열만 제공) → players 의 집계 수치 사용
  if (!usedGameMemberStats) {
    for (const m of baseMembers) {
      m.kills = Math.max(0, Number(m.src.kills) || 0);
      m.damage = Math.max(0, Number(m.src.damage) || 0);
      m.deaths = Math.max(0, Math.floor(Number(m.src.deaths) || 0));
      m.deathPenalty = usePen ? m.deaths * m.slotPen : 0;
    }
  }
  if (!usedGameChicken && confirmedGames.length === 0) {
    for (const m of baseMembers) {
      if (m.src.chickenShare != null && Number.isFinite(Number(m.src.chickenShare))) {
        m.chickenShare = Math.max(0, Number(m.src.chickenShare));
      } else if (Number(m.src.chickens) > 0) {
        m.chickenShare = Number(m.src.chickens) * (CHICKEN_BONUS / Math.max(1, N));
      }
    }
  }

  const computed = baseMembers.map((m) => {
    const damageInt = Math.floor(m.damage);
    const contrib = Math.round((m.kills + damageInt / 100 + m.chickenShare - m.deathPenalty) * 10) / 10;
    const rawAttainment = contrib / m.quotaPts;
    const attainment = Math.round(rawAttainment * 1000) / 1000;
    const attainmentPct = Math.round(attainment * 1000) / 10;
    const effectiveAttainment = Math.max(0, rawAttainment);
    const attainmentCapped = false;
    return {
      slot: m.slot,
      ign: m.ign,
      tier: m.tier,
      quotaPts: m.quotaPts,
      isRookieStarter: m.isRookieStarter,
      kills: m.kills,
      damage: damageInt,
      deaths: m.deaths,
      chickenShare: Math.round(m.chickenShare * 100) / 100,
      contrib,
      attainment,
      attainmentPct,
      effectiveAttainment,
      attainmentCapped,
      weight: 0,
      sharePct: 0,
      raw: 0,
      base: 0,
      prizeKrw: 0,
      overLegalCap: false,
    };
  });

  const sumQuota = computed.reduce((s, m) => s + m.quotaPts, 0);
  const sumPosAtt = computed.reduce((s, m) => s + m.effectiveAttainment, 0);

  for (const m of computed) {
    if (mode === "quota") {
      m.weight = m.quotaPts;
    } else if (mode === "hybrid") {
      const qShare = sumQuota > 0 ? m.quotaPts / sumQuota : 1 / N;
      const aShare = sumPosAtt > 0 ? m.effectiveAttainment / sumPosAtt : 1 / N;
      m.weight = 0.5 * qShare + 0.5 * aShare;
    } else {
      m.weight = m.effectiveAttainment;
    }
  }

  let sumW = computed.reduce((s, m) => s + m.weight, 0);
  if (!(sumW > 0)) {
    for (const m of computed) m.weight = 1 / N;
    sumW = 1;
  }

  for (const m of computed) {
    m.sharePct = Math.round((m.weight / sumW) * 1000) / 10;
  }

  if (pool > 0) {
    const unit = pool >= 1000 && pool % 1000 === 0
      ? 1000
      : (pool >= 100 && pool % 100 === 0 ? 100 : 1);
    let baseSum = 0;
    for (const m of computed) {
      m.raw = pool * (m.weight / sumW);
      m.base = Math.floor((m.raw + 1e-9) / unit) * unit;
      baseSum += m.base;
      m.prizeKrw = m.base;
    }
    const rem = pool - baseSum;
    if (rem > 0) {
      const sorted = computed.slice().sort((a, b) => {
        if (Math.abs(b.raw - a.raw) > 1e-12) return b.raw - a.raw;
        if (b.attainment !== a.attainment) return b.attainment - a.attainment;
        if (b.contrib !== a.contrib) return b.contrib - a.contrib;
        if (b.kills !== a.kills) return b.kills - a.kills;
        if (b.damage !== a.damage) return b.damage - a.damage;
        const cmpIgn = a.ign.localeCompare(b.ign);
        if (cmpIgn !== 0) return cmpIgn;
        return a.slot - b.slot;
      });
      sorted[0].prizeKrw += rem;
    }
  }

  let hasOverLegalCap = false;
  const members = computed.map((m) => {
    const overLegalCap = m.prizeKrw > LEGAL_CAP_KRW;
    if (overLegalCap) hasOverLegalCap = true;
    return {
      slot: m.slot,
      ign: m.ign,
      tier: m.tier,
      quotaPts: m.quotaPts,
      kills: m.kills,
      damage: m.damage,
      deaths: m.deaths,
      chickenShare: m.chickenShare,
      contrib: m.contrib,
      attainment: m.attainment,
      attainmentPct: m.attainmentPct,
      sharePct: m.sharePct,
      prizeKrw: m.prizeKrw,
      overLegalCap,
      ...(m.attainmentCapped ? { attainmentCapped: true } : {}),
      ...(m.isRookieStarter ? { isRookieStarter: true } : {}),
    };
  });

  return {
    mode,
    prizePoolKrw: pool,
    legalCapKrw: LEGAL_CAP_KRW,
    hasOverLegalCap,
    teamGoal,
    members,
  };
}

// ═══════════════ 2. 팀장 보고 ↔ PUBG API 자동 대조 (순수 함수) ═══════════════
function computeReportScore(report, { racePenalty = "none", slotPenalties = null, scoring = "race", scoreMultiplier = 1 } = {}) {
  const kills = Math.max(0, Number(report && report.kills) || 0);
  const damage = Math.max(0, Math.floor(Number(report && report.damage) || 0));
  const place = report && report.chicken ? 1 : 2;
  const deadSlots = Array.isArray(report && report.deadSlots)
    ? report.deadSlots.filter((s) => Number.isInteger(s) && s >= 1 && s <= SLOT_PENALTY.length)
    : [];
  const penFor = (slot) => {
    if (Array.isArray(slotPenalties) && Number.isFinite(Number(slotPenalties[slot - 1]))) {
      return Number(slotPenalties[slot - 1]);
    }
    if (slotPenalties && typeof slotPenalties === "object" && Number.isFinite(Number(slotPenalties[slot]))) {
      return Number(slotPenalties[slot]);
    }
    return SLOT_PENALTY[slot - 1] || 0;
  };
  const penalty = deadSlots.reduce((s, slot) => s + penFor(slot), 0);
  if (scoring === "race") {
    return raceScore(kills, damage, place, penalty, false, { penalty: racePenalty || "none" }, scoreMultiplier);
  }
  const base = baseScore(kills, damage, place, penalty);
  const mul = Number(scoreMultiplier);
  if (Number.isFinite(mul) && mul > 0 && mul !== 1 && base > 0) return Math.round(base * mul);
  return base;
}

function reconcileTeamReports(apiGames, reports, opts = {}) {
  const confirmedApi = (Array.isArray(apiGames) ? apiGames : [])
    .filter((g) => g && !g.void && g.seq != null)
    .map((g, idx) => ({
      idx,
      seq: Number(g.seq),
      map: normMapName(g.map),
      kills: Number(g.kills) || 0,
      damage: Math.floor(Number(g.damage) || 0),
      place: Number(g.place ?? g.win_place ?? 0),
      leave: Boolean(g.leave || g.leave_flag),
      reviveOut: Boolean(g.reviveOut),
      score: Number(g.score) || 0,
      raw: g,
    }));

  const sortedReports = (Array.isArray(reports) ? reports : [])
    .filter((r) => r && typeof r === "object")
    .slice()
    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0) || (Number(a.updatedAt) || 0) - (Number(b.updatedAt) || 0));

  const matchedApi = new Set();
  const matchOfRep = new Map();

  // Pass 1: exact seq match (+ same map if both specify a map)
  for (let ri = 0; ri < sortedReports.length; ri++) {
    const r = sortedReports[ri];
    const rSeq = Number(r.seq);
    const rMap = normMapName(r.map);
    const ai = confirmedApi.findIndex(
      (g, idx) => !matchedApi.has(idx) && g.seq === rSeq && (!rMap || !g.map || rMap === g.map)
    );
    if (ai >= 0) {
      matchedApi.add(ai);
      matchOfRep.set(ri, ai);
    }
  }

  // Pass 2: best unmatched pair by map match + closest kills/damage
  const candidates = [];
  for (let ri = 0; ri < sortedReports.length; ri++) {
    if (matchOfRep.has(ri)) continue;
    const r = sortedReports[ri];
    const rMap = normMapName(r.map);
    const rKills = Number(r.kills) || 0;
    const rDmg = Math.floor(Number(r.damage) || 0);
    const rSeq = Number(r.seq) || 0;
    for (let ai = 0; ai < confirmedApi.length; ai++) {
      if (matchedApi.has(ai)) continue;
      const g = confirmedApi[ai];
      if (rMap && g.map && rMap !== g.map) continue;
      const mapRank = rMap && g.map && rMap === g.map ? 0 : 1;
      const dist = Math.abs(rKills - g.kills) * 100 + Math.abs(rDmg - g.damage);
      const seqDist = Math.abs(rSeq - g.seq);
      candidates.push({ ri, ai, mapRank, dist, seqDist });
    }
  }
  candidates.sort((a, b) => a.mapRank - b.mapRank || a.dist - b.dist || a.seqDist - b.seqDist || a.ri - b.ri || a.ai - b.ai);
  for (const c of candidates) {
    if (matchOfRep.has(c.ri) || matchedApi.has(c.ai)) continue;
    matchedApi.add(c.ai);
    matchOfRep.set(c.ri, c.ai);
  }

  let verified = 0;
  let diff = 0;
  let pending = 0;
  let pendingScore = 0;

  const annotatedReports = sortedReports.map((r, ri) => {
    const rKills = Number(r.kills) || 0;
    const rDamage = Math.floor(Number(r.damage) || 0);
    const rChicken = Boolean(r.chicken);
    const provisionalScore = computeReportScore(r, opts);
    const ai = matchOfRep.has(ri) ? matchOfRep.get(ri) : -1;

    if (ai < 0) {
      pending += 1;
      pendingScore += provisionalScore;
      return {
        ...r,
        kills: rKills,
        damage: rDamage,
        chicken: rChicken,
        provisionalScore,
        verifyStatus: "PENDING_API",
        matchedApiSeq: null,
        apiScore: null,
        diffs: [],
        diffSummary: null,
      };
    }

    const g = confirmedApi[ai];
    const diffs = [];
    const parts = [];
    const killsDelta = rKills - g.kills;
    if (killsDelta !== 0) {
      diffs.push({ field: "kills", reported: rKills, api: g.kills, delta: killsDelta });
      parts.push(`킬 ${killsDelta > 0 ? "+" : ""}${killsDelta}`);
    }
    const dmgDelta = rDamage - g.damage;
    if (Math.abs(dmgDelta) > DAMAGE_DIFF_TOLERANCE) {
      diffs.push({ field: "damage", reported: rDamage, api: g.damage, delta: dmgDelta });
      parts.push(`딜 ${dmgDelta > 0 ? "+" : ""}${dmgDelta}`);
    }
    const apiChicken = g.place === 1;
    if (rChicken !== apiChicken) {
      diffs.push({ field: "chicken", reported: rChicken, api: apiChicken });
      parts.push(rChicken ? "치킨(보고O/API X)" : "치킨(보고X/API O)");
    }
    if (g.leave) {
      diffs.push({ field: "leave", reported: false, api: true });
      parts.push("이탈 -10");
    }
    if (g.reviveOut) {
      diffs.push({ field: "reviveOut", reported: false, api: true });
      parts.push("늦은부활 -10");
    }

    if (diffs.length === 0) {
      verified += 1;
      return {
        ...r,
        kills: rKills,
        damage: rDamage,
        chicken: rChicken,
        provisionalScore,
        verifyStatus: "VERIFIED",
        matchedApiSeq: g.seq,
        apiScore: g.score,
        diffs: [],
        diffSummary: null,
      };
    }

    diff += 1;
    const diffSummary = `팀장 ${rKills}킬/${rDamage}딜 vs API ${g.kills}킬/${g.damage}딜 (${parts.join(" · ")})`;
    return {
      ...r,
      kills: rKills,
      damage: rDamage,
      chicken: rChicken,
      provisionalScore,
      verifyStatus: "DIFF",
      matchedApiSeq: g.seq,
      apiScore: g.score,
      diffs,
      diffSummary,
    };
  });

  const apiOnly = confirmedApi.length - matchedApi.size;

  return {
    reports: annotatedReports,
    counts: { verified, diff, pending, apiOnly },
    pendingScore,
    diffs: annotatedReports.filter((r) => r.verifyStatus === "DIFF"),
  };
}

// ═══════════════ 3. 팀장 보고 입력 검증 & 시트 TSV 파서 ═══════════════
function validateReportPayload(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, code: "bad_payload" };
  const seqRaw = pickField(raw, "seq", "seq");
  if (!isIntInRange(seqRaw, 1, MAX_REPORTS_PER_TEAM)) {
    return { ok: false, code: "bad_seq" };
  }
  const seq = Number(seqRaw);

  let map = "";
  if (raw.map != null && raw.map !== "") {
    if (typeof raw.map !== "string") return { ok: false, code: "bad_map" };
    map = raw.map.replace(/\s+/g, " ").trim();
    if (map.length > 24) return { ok: false, code: "bad_map" };
  }

  const chicken = raw.chicken === true || raw.chicken === 1 || raw.chicken === "1" || raw.chicken === "true";
  const source = raw.source === "sheet" ? "sheet" : "app";

  let players = [];
  let sumPlayerKills = 0;
  let sumPlayerDmg = 0;
  const derivedDead = [];
  if (raw.players != null) {
    if (!Array.isArray(raw.players) || raw.players.length > 4) {
      return { ok: false, code: "bad_players" };
    }
    const seenSlots = new Set();
    for (let i = 0; i < raw.players.length; i++) {
      const p = raw.players[i];
      if (!p || typeof p !== "object") return { ok: false, code: "bad_players" };
      const slotRaw = p.slot != null ? p.slot : i + 1;
      if (!isIntInRange(slotRaw, 1, 4)) return { ok: false, code: "bad_players" };
      const slot = Number(slotRaw);
      if (seenSlots.has(slot)) return { ok: false, code: "bad_players" };
      seenSlots.add(slot);
      if (!isIntInRange(p.kills, 0, 60)) return { ok: false, code: "bad_player_kills" };
      if (!isIntInRange(p.damage, 0, 20000)) return { ok: false, code: "bad_player_damage" };
      const ign = p.ign != null ? String(p.ign).trim().slice(0, 40) : "";
      const dead = typeof p.dead === "boolean" ? p.dead : null;
      if (dead === true) derivedDead.push(slot);
      const pk = Number(p.kills);
      const pd = Number(p.damage);
      sumPlayerKills += pk;
      sumPlayerDmg += pd;
      players.push({ slot, ...(ign ? { ign } : {}), kills: pk, damage: pd, ...(dead !== null ? { dead } : {}) });
    }
  }

  const killsRaw = raw.kills !== undefined && raw.kills !== null && raw.kills !== ""
    ? raw.kills
    : (players.length ? sumPlayerKills : 0);
  if (!isIntInRange(killsRaw, 0, 99)) return { ok: false, code: "bad_kills" };
  const kills = Number(killsRaw);

  const dmgRaw = raw.damage !== undefined && raw.damage !== null && raw.damage !== ""
    ? raw.damage
    : (players.length ? sumPlayerDmg : 0);
  if (!isIntInRange(dmgRaw, 0, 40000)) return { ok: false, code: "bad_damage" };
  const damage = Number(dmgRaw);

  const deadSlotsRaw = pickField(raw, "deadSlots", "dead_slots");
  let deadSlots = derivedDead;
  if (deadSlotsRaw != null) {
    if (!Array.isArray(deadSlotsRaw)) return { ok: false, code: "bad_dead_slots" };
    const ds = [];
    for (const s of deadSlotsRaw) {
      if (!isIntInRange(s, 1, 4)) return { ok: false, code: "bad_dead_slots" };
      const n = Number(s);
      if (!ds.includes(n)) ds.push(n);
    }
    deadSlots = ds.sort((a, b) => a - b);
  }

  return {
    ok: true,
    report: {
      seq,
      map,
      chicken,
      kills,
      damage,
      players,
      deadSlots,
      source,
    },
  };
}

function parseBoolChicken(raw) {
  const s = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!s || s === "0" || s === "x" || s === "n" || s === "no" || s === "false" || s === "-") return false;
  if (s === "1" || s === "o" || s === "y" || s === "yes" || s === "true" || s === "win" || s.includes("치킨") || s.includes("🍗")) return true;
  return false;
}

function cleanIntText(raw) {
  const s = String(raw == null ? "" : raw).trim().replace(/,/g, "").replace(/(판|킬|딜|점)$/u, "").trim();
  return s;
}

// 동주 시트 TSV 붙여넣기 파서: `판 | 맵 | 킬 | 딜 | 치킨`
function parseSheetTsv(tsv) {
  if (typeof tsv !== "string" || !tsv.trim()) return { ok: false, code: "empty_tsv", rows: [] };
  const rawLines = tsv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!rawLines.length) return { ok: false, code: "empty_tsv", rows: [] };

  const rows = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const cols = line.includes("\t")
      ? line.split("\t").map((c) => c.trim())
      : line.split(",").map((c) => c.trim());
    if (cols.length < 3) {
      if (i === 0) continue; // 단일 헤더 라인 허용
      return { ok: false, code: "bad_tsv_row", rowIndex: i, detail: "too_few_columns" };
    }
    const firstClean = cleanIntText(cols[0]);
    if (i === 0 && !/^\d+$/.test(firstClean)) continue; // 헤더 스킵 (판/seq/라운드 등)
    if (rows.length >= MAX_IMPORT_ROWS) {
      return { ok: false, code: "too_many_rows", max: MAX_IMPORT_ROWS };
    }

    // 4~5열: [판, 맵, 킬, 딜, 치킨?] 또는 3~4열 숫자형: [판, 킬, 딜, 치킨?]
    let seqStr; let mapStr; let killsStr; let dmgStr; let chickStr;
    if (cols.length >= 4 && !/^\d+$/.test(cleanIntText(cols[1]))) {
      [seqStr, mapStr, killsStr, dmgStr, chickStr] = cols;
    } else if (cols.length >= 5) {
      [seqStr, mapStr, killsStr, dmgStr, chickStr] = cols;
    } else {
      [seqStr, killsStr, dmgStr, chickStr] = cols;
      mapStr = "";
    }

    rows.push({
      seq: Number(cleanIntText(seqStr)),
      map: String(mapStr || "").trim(),
      kills: Number(cleanIntText(killsStr)),
      damage: Number(cleanIntText(dmgStr)),
      chicken: parseBoolChicken(chickStr),
      source: "sheet",
    });
  }

  if (!rows.length) return { ok: false, code: "empty_tsv", rows: [] };
  return { ok: true, rows };
}

function normCaptainState(v) {
  const teams = {};
  if (v && typeof v === "object" && v.teams && typeof v.teams === "object" && !Array.isArray(v.teams)) {
    for (const [teamName, arr] of Object.entries(v.teams)) {
      if (!teamName || !Array.isArray(arr)) continue;
      teams[teamName] = arr.filter((r) => r && typeof r === "object" && isIntInRange(r.seq, 1, MAX_REPORTS_PER_TEAM));
    }
  }
  return { v: 1, teams };
}

function sanitizeReportPublic(r) {
  if (!r || typeof r !== "object") return null;
  const { reportedBy, actor, discordId, ...rest } = r;
  return rest;
}

// ═══════════════ 4. HTTP · decorate 엔진 ═══════════════
function createCaptain(deps) {
  const { killrace } = deps;
  const sbSelect = deps.sbSelect || null;
  const opsGet = deps.opsGet || (async (key) => {
    if (!sbSelect) return null;
    const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length ? rows[0].value : null;
  });
  const opsSet = deps.opsSet || (async () => { throw new Error("no_opsSet"); });
  const isHost = deps.isHost || (() => false);
  const isOwner = deps.isOwner || (() => false);
  const userOf = deps.userOf || (() => null);
  const memberOf = deps.memberOf || (async () => null);
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;

  let chain = Promise.resolve();
  const serial = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => {});
    return run;
  };

  async function loadState(evId) {
    const v = await opsGet(captainKey(evId)).catch(() => null);
    return normCaptainState(v);
  }
  async function saveState(evId, state) {
    await opsSet(captainKey(evId), state);
    return state;
  }

  async function resolveEvent(rawId) {
    if (rawId != null && rawId !== "") {
      if (!/^\d{1,6}$/.test(String(rawId))) return { ok: false, status: 400, code: "bad_event" };
      try {
        const ev = await killrace.eventById(Number(rawId));
        return { ok: true, ev };
      } catch (e) {
        if (e && e.userMsg) return { ok: false, status: 404, code: "no_event" };
        throw e;
      }
    }
    try {
      const ev = await killrace.currentEvent();
      return { ok: true, ev };
    } catch (e) {
      if (e && e.userMsg) return { ok: false, status: 404, code: "no_event" };
      throw e;
    }
  }

  function resolveRawTeamName(inputName, cfg, dbTeams) {
    const wanted = String(inputName == null ? "" : inputName).trim();
    if (!wanted) return null;
    const labels = (cfg && cfg.teamLabels && typeof cfg.teamLabels === "object") ? cfg.teamLabels : {};
    const revLabels = {};
    for (const [raw, disp] of Object.entries(labels)) revLabels[String(disp)] = raw;
    if (revLabels[wanted]) return revLabels[wanted];
    const hit = (dbTeams || []).find((t) => t.name === wanted);
    if (hit) return hit.name;
    if (cfg && cfg.liveTokens && Object.prototype.hasOwnProperty.call(cfg.liveTokens, wanted)) return wanted;
    return wanted;
  }

  function displayTeamName(rawName, cfg) {
    return (cfg && cfg.teamLabels && cfg.teamLabels[rawName]) || rawName;
  }

  // 엄격 팀 단위 인증:
  // 1) isHost / isOwner → 모든 팀 허용
  // 2) liveToken (오직 헤더 x-live-token 또는 body.t 만 허용 · req.query 절대 무시) → 해당 rawTeamName 토큰과 timingSafeEqual 일치 시만 허용 (불일치 403)
  // 3) Discord JWT → session.openedByDiscordId 또는 해당 팀 소속(session.teams discordId / memberOf / clan_registry IGN↔event_teams) 시만 허용 (타팀 403)
  async function authorize(req, { ev, cfg, dbTeams, rawTeamName }) {
    if (isOwner(req)) return { ok: true, role: "owner", actor: "owner" };
    if (isHost(req)) return { ok: true, role: "host", actor: "host" };

    const hdrToken = req.headers && (req.headers["x-live-token"] || req.headers["X-Live-Token"]);
    const bodyToken = req.body && typeof req.body === "object" ? req.body.t : null;
    const suppliedToken = typeof hdrToken === "string" && hdrToken.trim()
      ? hdrToken.trim()
      : (typeof bodyToken === "string" && bodyToken.trim() ? bodyToken.trim() : null);

    if (suppliedToken) {
      const tokens = cfg && cfg.liveTokens && typeof cfg.liveTokens === "object" ? cfg.liveTokens : null;
      const expected = rawTeamName && tokens && Object.prototype.hasOwnProperty.call(tokens, rawTeamName)
        ? tokens[rawTeamName]
        : null;
      if (typeof expected === "string" && expected && safeTokenEq(suppliedToken, expected)) {
        return { ok: true, role: "token", actor: rawTeamName };
      }
      return { ok: false, status: 403, code: "forbidden_team_token" };
    }

    const user = userOf(req);
    if (!user || !user.id) {
      return { ok: false, status: 401, code: "unauthorized" };
    }
    const uid = String(user.id);

    // 3-A) auto 세션에서 오프너 또는 해당 팀원 매칭 확인
    const session = await opsGet(AUTO_CURRENT_KEY).catch(() => null);
    if (session && Number(session.eventId) === Number(ev.id)) {
      if (session.openedByDiscordId && String(session.openedByDiscordId) === uid) {
        return { ok: true, role: "opener", actor: uid };
      }
      if (rawTeamName && Array.isArray(session.teams)) {
        const sTeam = session.teams.find((t) => t && (t.name === rawTeamName || t.displayName === rawTeamName));
        if (sTeam && Array.isArray(sTeam.members) && sTeam.members.some((m) => m && m.discordId && String(m.discordId) === uid)) {
          return { ok: true, role: "member", actor: uid };
        }
      }
    }

    // 3-B) memberOf + clan_registry 로 검증된 계정/닉 ↔ event_teams 팀원 매칭
    if (rawTeamName) {
      const dbTeam = (dbTeams || []).find((t) => t.name === rawTeamName);
      if (dbTeam) {
        const verifiedAccs = new Set();
        const verifiedIgns = new Set();
        const mem = await Promise.resolve(memberOf(uid)).catch(() => null);
        if (mem) {
          if (mem.account_id) verifiedAccs.add(String(mem.account_id));
          if (mem.accountId) verifiedAccs.add(String(mem.accountId));
          if (mem.ign) verifiedIgns.add(String(mem.ign).trim().toLowerCase());
        }
        if (sbSelect) {
          const regs = await sbSelect("clan_registry", buildClanRegistryDiscordQuery(uid)).catch(() => []);
          const resolvedReg = resolveRegistryAccounts(regs);
          const regPool = resolvedReg.steamAccounts.length ? resolvedReg.steamAccounts : resolvedReg.accounts;
          for (const r of regPool) {
            if (r && r.account_id) verifiedAccs.add(String(r.account_id));
            if (r && r.pubg_name) verifiedIgns.add(String(r.pubg_name).trim().toLowerCase());
          }
        }
        const roster = [...(dbTeam.members || []), ...(dbTeam.subs || [])];
        const belongs = roster.some((m) =>
          (m.accountId && verifiedAccs.has(String(m.accountId))) ||
          (m.ign && verifiedIgns.has(String(m.ign).trim().toLowerCase()))
        );
        if (belongs) return { ok: true, role: "member", actor: uid };
      }
    }

    return { ok: false, status: 403, code: "forbidden_team" };
  }

  function isClosedForNonAdmin(ev, auth) {
    if (auth.role === "host" || auth.role === "owner") return false;
    return Number.isFinite(ev.end) && now() > ev.end + HARD_END_GRACE_MS;
  }

  function reconcileOptsForTeam(cfg, rawTeamName, board) {
    const scoring = (board && board.scoring) || (cfg && cfg.scoring) || "classic";
    const racePenalty = (board && board.race && board.race.penalty) || (cfg && cfg.race && cfg.race.penalty) || "none";
    const teamOv = cfg && cfg.teamOverrides && cfg.teamOverrides[rawTeamName];
    const slotPenalties = (teamOv && Array.isArray(teamOv.slotPenalty))
      ? teamOv.slotPenalty
      : (cfg && cfg.teamSlotPenalties && Array.isArray(cfg.teamSlotPenalties[rawTeamName]) ? cfg.teamSlotPenalties[rawTeamName] : null);
    const scoreMultiplier = teamOv && Number.isFinite(teamOv.scoreMultiplier) ? teamOv.scoreMultiplier : 1;
    return { scoring, racePenalty, slotPenalties, scoreMultiplier };
  }

  async function teamApiGames(evId, rawTeamName, cfg) {
    try {
      const board = await killrace.board({ admin: false, eventId: evId });
      const disp = displayTeamName(rawTeamName, cfg);
      const t = (board && Array.isArray(board.teams) ? board.teams : []).find((x) => x.name === disp || x.name === rawTeamName);
      return { board, games: t && Array.isArray(t.rows) ? t.rows : [] };
    } catch (_) {
      return { board: null, games: [] };
    }
  }

  const guard = (fn) => async (req, res) => {
    try {
      if (res.setHeader) res.setHeader("Cache-Control", "no-store");
      await fn(req, res);
    } catch (e) {
      if (e && e.userMsg) return res.status(409).json({ error: { code: "rejected", message: e.userMsg } });
      log.warn("[killrace-captain] failed", String((e && e.message) || e).slice(0, 100));
      res.status(500).json({ error: { code: "captain_error" } });
    }
  };

  // POST /api/killrace/captain/report
  const postReport = guard(async (req, res) => {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const evRes = await resolveEvent(pickField(b, "eventId", "event_id"));
    if (!evRes.ok) return res.status(evRes.status).json({ error: { code: evRes.code } });
    const ev = evRes.ev;

    const [cfg, dbTeams] = await Promise.all([
      killrace.loadConfig(ev.id),
      killrace.loadTeams(ev.id).catch(() => []),
    ]);
    const rawTeamName = resolveRawTeamName(pickField(b, "teamName", "team_name"), cfg, dbTeams);
    if (!rawTeamName || rawTeamName.length > 30) {
      return res.status(400).json({ error: { code: "bad_team" } });
    }

    const auth = await authorize(req, { ev, cfg, dbTeams, rawTeamName });
    if (!auth.ok) return res.status(auth.status).json({ error: { code: auth.code } });
    if (isClosedForNonAdmin(ev, auth)) {
      return res.status(403).json({ error: { code: "event_closed" } });
    }

    const valid = validateReportPayload(b);
    if (!valid.ok) return res.status(400).json({ error: { code: valid.code } });

    const saved = await serial(async () => {
      const state = await loadState(ev.id);
      const list = Array.isArray(state.teams[rawTeamName]) ? state.teams[rawTeamName].slice() : [];
      const existingIdx = list.findIndex((x) => Number(x.seq) === valid.report.seq);
      const totalCount = Object.values(state.teams).reduce((n, arr) => n + arr.length, 0);
      if (existingIdx === -1) {
        if (list.length >= MAX_REPORTS_PER_TEAM) return { ok: false, status: 409, code: "team_reports_limit" };
        if (totalCount >= MAX_REPORTS_TOTAL) return { ok: false, status: 409, code: "event_reports_limit" };
      }
      const at = now();
      const entry = {
        ...valid.report,
        createdAt: existingIdx >= 0 && Number.isFinite(list[existingIdx].createdAt) ? list[existingIdx].createdAt : at,
        updatedAt: at,
      };
      if (existingIdx >= 0) list[existingIdx] = entry;
      else list.push(entry);
      list.sort((a, b2) => a.seq - b2.seq);
      state.teams[rawTeamName] = list;
      await saveState(ev.id, state);
      return { ok: true, entry, list };
    });

    if (!saved.ok) return res.status(saved.status).json({ error: { code: saved.code } });

    const { board, games } = await teamApiGames(ev.id, rawTeamName, cfg);
    const reconciliation = reconcileTeamReports(games, saved.list, reconcileOptsForTeam(cfg, rawTeamName, board));
    return res.json({
      ok: true,
      eventId: ev.id,
      teamName: displayTeamName(rawTeamName, cfg),
      rawTeamName,
      report: sanitizeReportPublic(saved.entry),
      reconciliation: {
        ...reconciliation,
        reports: reconciliation.reports.map(sanitizeReportPublic),
        diffs: reconciliation.diffs.map(sanitizeReportPublic),
      },
    });
  });

  // DELETE /api/killrace/captain/report
  const deleteReport = guard(async (req, res) => {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const q = req.query && typeof req.query === "object" ? req.query : {};
    const rawEvId = pickField(b, "eventId", "event_id") ?? q.event ?? q.eventId;
    const evRes = await resolveEvent(rawEvId);
    if (!evRes.ok) return res.status(evRes.status).json({ error: { code: evRes.code } });
    const ev = evRes.ev;

    const [cfg, dbTeams] = await Promise.all([
      killrace.loadConfig(ev.id),
      killrace.loadTeams(ev.id).catch(() => []),
    ]);
    const rawTeamName = resolveRawTeamName(pickField(b, "teamName", "team_name") ?? q.teamName ?? q.team, cfg, dbTeams);
    if (!rawTeamName || rawTeamName.length > 30) {
      return res.status(400).json({ error: { code: "bad_team" } });
    }
    const seqRaw = b.seq !== undefined ? b.seq : q.seq;
    if (!isIntInRange(seqRaw, 1, MAX_REPORTS_PER_TEAM)) {
      return res.status(400).json({ error: { code: "bad_seq" } });
    }
    const seq = Number(seqRaw);

    const auth = await authorize(req, { ev, cfg, dbTeams, rawTeamName });
    if (!auth.ok) return res.status(auth.status).json({ error: { code: auth.code } });
    if (isClosedForNonAdmin(ev, auth)) {
      return res.status(403).json({ error: { code: "event_closed" } });
    }

    const result = await serial(async () => {
      const state = await loadState(ev.id);
      const list = Array.isArray(state.teams[rawTeamName]) ? state.teams[rawTeamName] : [];
      const next = list.filter((x) => Number(x.seq) !== seq);
      const removed = next.length !== list.length;
      if (removed) {
        state.teams[rawTeamName] = next;
        await saveState(ev.id, state);
      }
      return { removed, list: next };
    });

    const { board, games } = await teamApiGames(ev.id, rawTeamName, cfg);
    const reconciliation = reconcileTeamReports(games, result.list, reconcileOptsForTeam(cfg, rawTeamName, board));
    return res.json({
      ok: true,
      removed: result.removed,
      eventId: ev.id,
      teamName: displayTeamName(rawTeamName, cfg),
      rawTeamName,
      reconciliation: {
        ...reconciliation,
        reports: reconciliation.reports.map(sanitizeReportPublic),
        diffs: reconciliation.diffs.map(sanitizeReportPublic),
      },
    });
  });

  // GET /api/killrace/captain/reports?event=<id> (공개 읽기 — 토큰·discordId 절대 제외)
  const getReports = guard(async (req, res) => {
    const q = req.query && typeof req.query === "object" ? req.query : {};
    const evRes = await resolveEvent(q.event ?? q.eventId);
    if (!evRes.ok) return res.status(evRes.status).json({ error: { code: evRes.code } });
    const ev = evRes.ev;

    const [cfg, state, board] = await Promise.all([
      killrace.loadConfig(ev.id),
      loadState(ev.id),
      killrace.board({ admin: false, eventId: ev.id }).catch(() => null),
    ]);

    const revLabels = {};
    for (const [raw, disp] of Object.entries((cfg && cfg.teamLabels) || {})) revLabels[String(disp)] = raw;

    const boardTeams = board && Array.isArray(board.teams) ? board.teams : [];
    const teamKeySet = new Set([
      ...boardTeams.map((t) => revLabels[t.name] || t.name),
      ...Object.keys(state.teams || {}),
    ]);

    const teamsOut = {};
    const summary = { verified: 0, diff: 0, pending: 0, apiOnly: 0, diffItems: [] };

    for (const rawName of teamKeySet) {
      const disp = displayTeamName(rawName, cfg);
      const bTeam = boardTeams.find((t) => t.name === disp || t.name === rawName);
      const apiGames = bTeam && Array.isArray(bTeam.rows) ? bTeam.rows : [];
      const repList = state.teams[rawName] || [];
      const rec = reconcileTeamReports(apiGames, repList, reconcileOptsForTeam(cfg, rawName, board));

      teamsOut[disp] = {
        rawName,
        reports: rec.reports.map(sanitizeReportPublic),
        counts: rec.counts,
        pendingScore: rec.pendingScore,
        diffs: rec.diffs.map(sanitizeReportPublic),
      };
      summary.verified += rec.counts.verified;
      summary.diff += rec.counts.diff;
      summary.pending += rec.counts.pending;
      summary.apiOnly += rec.counts.apiOnly;
      for (const d of rec.diffs) {
        summary.diffItems.push({ team: disp, seq: d.seq, summary: d.diffSummary });
      }
    }

    return res.json({
      ok: true,
      eventId: ev.id,
      eventName: ev.name,
      teams: teamsOut,
      summary,
    });
  });

  // POST /api/killrace/captain/sheet-import
  const postSheetImport = guard(async (req, res) => {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const evRes = await resolveEvent(pickField(b, "eventId", "event_id"));
    if (!evRes.ok) return res.status(evRes.status).json({ error: { code: evRes.code } });
    const ev = evRes.ev;

    const [cfg, dbTeams] = await Promise.all([
      killrace.loadConfig(ev.id),
      killrace.loadTeams(ev.id).catch(() => []),
    ]);

    const topTeamRaw = resolveRawTeamName(pickField(b, "teamName", "team_name"), cfg, dbTeams);
    let rawRows = null;
    if (typeof b.tsv === "string") {
      const parsed = parseSheetTsv(b.tsv);
      if (!parsed.ok) {
        return res.status(400).json({ error: { code: parsed.code, ...(parsed.rowIndex != null ? { rowIndex: parsed.rowIndex } : {}), ...(parsed.detail ? { detail: parsed.detail } : {}) } });
      }
      rawRows = parsed.rows;
    } else if (Array.isArray(b.rows)) {
      if (!b.rows.length) return res.status(400).json({ error: { code: "empty_rows" } });
      if (b.rows.length > MAX_IMPORT_ROWS) return res.status(400).json({ error: { code: "too_many_rows", max: MAX_IMPORT_ROWS } });
      rawRows = b.rows;
    } else {
      return res.status(400).json({ error: { code: "need_rows_or_tsv" } });
    }

    // 모든 행 사전 검증 (부분 저장 방지)
    const validated = [];
    const targetTeams = new Set();
    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      const rowTeam = resolveRawTeamName(pickField(row, "teamName", "team_name") ?? topTeamRaw, cfg, dbTeams);
      if (!rowTeam || rowTeam.length > 30) {
        return res.status(400).json({ error: { code: "bad_row", rowIndex: i, detail: "bad_team" } });
      }
      const v = validateReportPayload({ ...row, source: row && row.source ? row.source : "sheet" });
      if (!v.ok) {
        return res.status(400).json({ error: { code: "bad_row", rowIndex: i, detail: v.code } });
      }
      targetTeams.add(rowTeam);
      validated.push({ rawTeamName: rowTeam, report: v.report });
    }

    // 대상 팀 전부 권한 확인 (비관리자 토큰/멤버는 자기 팀 외 거절)
    let closedChecked = false;
    for (const rawTeamName of targetTeams) {
      const auth = await authorize(req, { ev, cfg, dbTeams, rawTeamName });
      if (!auth.ok) return res.status(auth.status).json({ error: { code: auth.code } });
      if (!closedChecked && isClosedForNonAdmin(ev, auth)) {
        return res.status(403).json({ error: { code: "event_closed" } });
      }
      closedChecked = true;
    }

    const saved = await serial(async () => {
      const state = await loadState(ev.id);
      const nextTeams = {};
      for (const [k, arr] of Object.entries(state.teams)) nextTeams[k] = arr.slice();
      const at = now();
      for (const item of validated) {
        const list = nextTeams[item.rawTeamName] || (nextTeams[item.rawTeamName] = []);
        const idx = list.findIndex((x) => Number(x.seq) === item.report.seq);
        if (idx === -1 && list.length >= MAX_REPORTS_PER_TEAM) {
          return { ok: false, status: 409, code: "team_reports_limit" };
        }
        const entry = {
          ...item.report,
          createdAt: idx >= 0 && Number.isFinite(list[idx].createdAt) ? list[idx].createdAt : at,
          updatedAt: at,
        };
        if (idx >= 0) list[idx] = entry;
        else list.push(entry);
        list.sort((a, b2) => a.seq - b2.seq);
      }
      const totalCount = Object.values(nextTeams).reduce((n, arr) => n + arr.length, 0);
      if (totalCount > MAX_REPORTS_TOTAL) {
        return { ok: false, status: 409, code: "event_reports_limit" };
      }
      state.teams = nextTeams;
      await saveState(ev.id, state);
      return { ok: true, state };
    });

    if (!saved.ok) return res.status(saved.status).json({ error: { code: saved.code } });

    const board = await killrace.board({ admin: false, eventId: ev.id }).catch(() => null);
    const teamsOut = {};
    for (const rawTeamName of targetTeams) {
      const disp = displayTeamName(rawTeamName, cfg);
      const bTeam = board && Array.isArray(board.teams) ? board.teams.find((t) => t.name === disp || t.name === rawTeamName) : null;
      const rec = reconcileTeamReports(bTeam ? bTeam.rows : [], saved.state.teams[rawTeamName] || [], reconcileOptsForTeam(cfg, rawTeamName, board));
      teamsOut[disp] = {
        rawName: rawTeamName,
        reports: rec.reports.map(sanitizeReportPublic),
        counts: rec.counts,
        pendingScore: rec.pendingScore,
        diffs: rec.diffs.map(sanitizeReportPublic),
      };
    }

    return res.json({
      ok: true,
      eventId: ev.id,
      imported: validated.length,
      teams: teamsOut,
    });
  });

  // 보드 + 개인 기록 + 팀장 대조 + 상금 분배 공통 계산
  async function computeEventDecorations(ev, board, { cfg: givenCfg = null, playersData: givenPlayers = null } = {}) {
    const [cfg, state, pl] = await Promise.all([
      givenCfg ? Promise.resolve(givenCfg) : killrace.loadConfig(ev.id).catch(() => ({})),
      loadState(ev.id),
      givenPlayers ? Promise.resolve(givenPlayers) : (typeof killrace.players === "function" ? killrace.players({ eventId: ev.id }).catch(() => null) : Promise.resolve(null)),
    ]);

    const revLabels = {};
    for (const [raw, disp] of Object.entries((cfg && cfg.teamLabels) || {})) revLabels[String(disp)] = raw;
    const plByTeam = new Map((pl && Array.isArray(pl.teams) ? pl.teams : []).map((t) => [t.name, t]));

    const timeCutMode = (cfg && cfg.timeCutMode) || (board && board.timeCutMode) || "start_only";
    const prizePoolKrw = 0; // 상금 0 · 벌칙만 유지 (q_1797159)
    const prizeSplitMode = (cfg && cfg.prizeSplitMode) || (board && board.prizeSplitMode) || "attainment";
    const sheetUrl = cfg && cfg.sheetUrl !== undefined ? cfg.sheetUrl : ((board && board.sheetUrl) || null);
    const racePenalty = (board && board.race && board.race.penalty) || (cfg && cfg.race && cfg.race.penalty) || "none";

    const summary = { verified: 0, diff: 0, pending: 0, apiOnly: 0, diffItems: [] };
    const perTeam = new Map();

    for (const t of (board && Array.isArray(board.teams) ? board.teams : [])) {
      const rawName = t.rawName || revLabels[t.name] || t.name;
      const repList = (state.teams && state.teams[rawName]) || [];
      const apiGames = Array.isArray(t.rows) ? t.rows : [];
      const rec = reconcileTeamReports(apiGames, repList, reconcileOptsForTeam(cfg, rawName, board));

      summary.verified += rec.counts.verified;
      summary.diff += rec.counts.diff;
      summary.pending += rec.counts.pending;
      summary.apiOnly += rec.counts.apiOnly;
      for (const d of rec.diffs) {
        summary.diffItems.push({ team: t.name, seq: d.seq, summary: d.diffSummary });
      }

      // 확정 API 개인 스탯 + teamQuotas 결합 → 상금 분배 계산(확정 기록만 사용)
      const plTeam = plByTeam.get(t.name) || plByTeam.get(rawName) || null;
      const quotaList = (cfg && cfg.teamQuotas && Array.isArray(cfg.teamQuotas[rawName])) ? cfg.teamQuotas[rawName] : [];
      const quotaBySlot = new Map(quotaList.map((q) => [Number(q.slot), q]));
      const quotaByIgn = new Map(quotaList.map((q) => [String(q.ign || "").toLowerCase(), q]));
      const plList = plTeam && Array.isArray(plTeam.players) && plTeam.players.length
        ? plTeam.players.filter((p) => !p.sub)
        : (Array.isArray(t.members) ? t.members : []);
      const teamOv = cfg && cfg.teamOverrides && cfg.teamOverrides[rawName];
      const slotPenalties = (teamOv && Array.isArray(teamOv.slotPenalty))
        ? teamOv.slotPenalty
        : (cfg && cfg.teamSlotPenalties && Array.isArray(cfg.teamSlotPenalties[rawName]) ? cfg.teamSlotPenalties[rawName] : null);

      const mergedPlayers = plList.map((p, idx) => {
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

      const prizeSplit = computePrizeSplit({
        team: { goal: t.goal, members: t.members, slotPenalties },
        players: mergedPlayers,
        games: apiGames,
        racePenalty,
        prizePoolKrw,
        prizeSplitMode,
      });

      const pubReports = rec.reports.map(sanitizeReportPublic);
      const pubDiffs = rec.diffs.map(sanitizeReportPublic);
      perTeam.set(t.name, {
        rawName,
        captainReports: pubReports,
        verification: {
          ...rec.counts,
          counts: rec.counts,
          reports: pubReports,
          diffs: pubDiffs,
        },
        pendingScore: rec.pendingScore,
        prizeSplit,
      });
    }

    return { timeCutMode, prizePoolKrw, prizeSplitMode, sheetUrl, verificationSummary: summary, perTeam };
  }

  // GET /api/killrace/captain/sheet-export?event=<id>&format=csv|json
  const getSheetExport = guard(async (req, res) => {
    const q = req.query && typeof req.query === "object" ? req.query : {};
    const evRes = await resolveEvent(q.event ?? q.eventId);
    if (!evRes.ok) return res.status(evRes.status).json({ error: { code: evRes.code } });
    const ev = evRes.ev;
    const format = String(q.format || "csv").toLowerCase() === "json" ? "json" : "csv";

    const board = await killrace.board({ admin: false, eventId: ev.id });
    const dec = await computeEventDecorations(ev, board);

    const exportTeams = (board.teams || []).map((t) => {
      const info = dec.perTeam.get(t.name) || {};
      return {
        rank: t.rank,
        name: t.name,
        goal: t.goal ?? null,
        total: t.total,
        pendingScore: info.pendingScore || 0,
        liveTotal: (Number(t.total) || 0) + (info.pendingScore || 0),
        games: t.games,
        kills: t.kills,
        damage: t.damage,
        chickens: t.chickens,
        verification: info.verification || { verified: 0, diff: 0, pending: 0, apiOnly: 0 },
        captainReports: info.captainReports || [],
        prizeSplit: info.prizeSplit || null,
      };
    });

    if (format === "json") {
      return res.json({
        ok: true,
        eventId: ev.id,
        eventName: ev.name,
        timeCutMode: dec.timeCutMode,
        prizePoolKrw: dec.prizePoolKrw,
        prizeSplitMode: dec.prizeSplitMode,
        sheetUrl: dec.sheetUrl,
        verificationSummary: dec.verificationSummary,
        teams: exportTeams,
      });
    }

    const csvQ = (v) => `"${String(sanitizeCell(v)).replace(/"/g, '""')}"`;
    const lines = [
      "순위,팀명,슬롯,닉네임,티어,할당점수,킬,딜,데스,치킨지분,기여점수,달성률(%),지분(%),상금(원),5만원초과,검증(일치/불일치/대기/API전용)",
    ];
    for (const t of exportTeams) {
      const v = (t.verification && t.verification.counts) || t.verification || { verified: 0, diff: 0, pending: 0, apiOnly: 0 };
      const vStr = `${v.verified}/${v.diff}/${v.pending}/${v.apiOnly}`;
      const members = (t.prizeSplit && Array.isArray(t.prizeSplit.members) && t.prizeSplit.members.length)
        ? t.prizeSplit.members
        : [{ slot: "", ign: "", tier: "", quotaPts: "", kills: t.kills, damage: t.damage, deaths: "", chickenShare: "", contrib: t.total, attainmentPct: "", sharePct: "", prizeKrw: 0, overLegalCap: false }];
      for (const m of members) {
        lines.push([
          t.rank == null ? "" : Number(t.rank),
          csvQ(t.name),
          m.slot,
          csvQ(m.ign),
          m.tier == null ? "" : csvQ(m.tier),
          m.quotaPts,
          m.kills,
          m.damage,
          m.deaths,
          m.chickenShare,
          m.contrib,
          m.attainmentPct,
          m.sharePct,
          m.prizeKrw,
          m.overLegalCap ? "Y" : "N",
          csvQ(vStr),
        ].join(","));
      }
    }
    const csv = "\uFEFF" + lines.join("\r\n") + "\r\n";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="killnaegi-v4-event-${ev.id}.csv"`);
    if (typeof res.send === "function") return res.send(csv);
    res.end(csv);
  });

  // 점수판 응답 꾸미기 — total · rank 절대 불변!
  async function decorate(body, ev) {
    if (!body || !ev) return body;
    const dec = await computeEventDecorations(ev, body);
    body.timeCutMode = dec.timeCutMode;
    body.prizePoolKrw = dec.prizePoolKrw;
    body.prizeSplitMode = dec.prizeSplitMode;
    body.sheetUrl = dec.sheetUrl;
    body.verificationSummary = dec.verificationSummary;

    for (const t of (Array.isArray(body.teams) ? body.teams : [])) {
      const info = dec.perTeam.get(t.name);
      if (!info) continue;
      t.captainReports = info.captainReports;
      t.verification = info.verification;
      t.pendingScore = info.pendingScore;
      t.liveTotal = (Number(t.total) || 0) + info.pendingScore;
      t.liveProgress = t.goal ? Math.round((t.liveTotal / t.goal) * 1000) / 1000 : null;
      t.prizeSplit = info.prizeSplit;
    }
    return body;
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.post("/api/killrace/captain/report", ...mw, postReport);
    app.delete("/api/killrace/captain/report", ...mw, deleteReport);
    app.get("/api/killrace/captain/reports", ...mw, getReports);
    app.post("/api/killrace/captain/sheet-import", ...mw, postSheetImport);
    app.get("/api/killrace/captain/sheet-export", ...mw, getSheetExport);
  }

  return {
    mount,
    decorate,
    postReport,
    deleteReport,
    getReports,
    postSheetImport,
    getSheetExport,
    computeEventDecorations,
  };
}

module.exports = {
  createCaptain,
  computePrizeSplit,
  reconcileTeamReports,
  parseSheetTsv,
  validateReportPayload,
  sanitizeCell,
  normMapName,
  captainKey,
  LEGAL_CAP_KRW,
  ROOKIE_STARTER_ATTAINMENT_CAP,
  MAX_REPORTS_PER_TEAM,
  MAX_REPORTS_TOTAL,
  MAX_IMPORT_ROWS,
  CAPTAIN_KEY_PREFIX,
  _test: {
    safeTokenEq,
    computeReportScore,
    parseBoolChicken,
    cleanIntText,
    normCaptainState,
    sanitizeReportPublic,
    DAMAGE_DIFF_TOLERANCE,
  },
};
