"use strict";
// ═══════════════ GmI 킬내기 — AI 자동 팀 밸런서 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙).
// 개인 종합 전투력 CPS(1.0~15.0) 산출 → 4인 정석 팀/공식 식스맨 분리(+듀오/합게임 폴백) →
// 제약 스네이크 드래프트 + 2-Opt(최대 2,000회 스왑) 최적화 → 팀 내 슬롯 1~4 자동 배정(SLOT_PENALTY 직결) +
// T+0m 최후 결원 전용 3인 보정(teamSize=3 · 감점 [4,3,2] · 판당 킬+딜 ×1.18) 헬퍼. 외부 의존성 0.

const { computeAR, tierToCpsPrior } = require("./killrace-tier.cjs");
const { scoring: { SLOT_PENALTY, applyBoost }, _test: { LEAVE_SCORE, CHICKEN_BONUS } } = require("./killrace.cjs");

// server.js 정본 GDCUP_BPI_SCALE 호환 상수
const GDCUP_BPI_SCALE = Object.freeze({ S: 13, T0: 10, T1: 8, T2: 6, T3: 4, T4: 2, T5: 1 });
const CLAN_GRADE_PRIOR = Object.freeze({ G: 10, m: 6.5, I: 3.5, 텟생: 4.0 });

const CPS_MIN = 1.0;
const CPS_MAX = 15.0;
const CAREER_MIN_GAMES = 10;
const CAREER_AR_MIN = 150;
const CAREER_AR_MAX = 1150;
const CAREER_SCORE_MIN = 1.0;
const CAREER_SCORE_MAX = 13.0;
const FORM_BONUS_MIN = -1.0;
const FORM_BONUS_MAX = 1.0;

const HIGH_TIER_CPS = 9.5;          // Hard Rule 1: S/T0 고티어 기준
const TEAM_CAP_DEVIATION = 1.5;     // Hard Rule 2: 평균 대비 팀 합산 ±1.5pt 이내
const TEAM_SPREAD_TARGET = 2.0;     // 최대-최소 팀 격차 <= 2.0pt 수렴 목표
const MAX_SWAPS_DEFAULT = 2000;
const REPEAT_PAIR_PENALTY = 0.4;    // 직전 2회차 연속 동일 팀 페어 패널티
const ORDER_MISSING_PENALTY = 5.0;  // 오더 가능자 미배치 팀 소프트 패널티
const HARD_HIGH_TIER_PENALTY = 1e6; // Hard Rule 1 위반(실질 ∞)
const HARD_CAP_PENALTY = 1e4;       // Hard Rule 2 위반 강제 억제
const SPREAD_EXCESS_PENALTY = 1e3;

const SIXTH_MAN_HONOR_BONUS = 5;
const THREE_PLAYER_PENALTIES = Object.freeze([4, 3, 2]);
const THREE_PLAYER_SCORE_MUL = 1.18;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round2 = (v) => Math.round(v * 100) / 100;
const dmgPoints = (damage) => Math.floor((Number(damage) || 0) / 100 + 1e-9);
const chickenPoints = (place) => (Number(place) === 1 ? CHICKEN_BONUS : 0);

// 클랜 등급 사전값(Prior): G=10, m=6.5, I=3.5, 텟생=4.0
function clanGradePrior(grade) {
  const raw = String(grade == null ? "" : grade).trim();
  if (!raw) return CLAN_GRADE_PRIOR["텟생"];
  if (Object.prototype.hasOwnProperty.call(CLAN_GRADE_PRIOR, raw)) return CLAN_GRADE_PRIOR[raw];
  const low = raw.toLowerCase();
  if (low === "g") return CLAN_GRADE_PRIOR.G;
  if (low === "m") return CLAN_GRADE_PRIOR.m;
  if (low === "i") return CLAN_GRADE_PRIOR.I;
  if (raw.includes("텟생") || low === "test" || low === "rookie") return CLAN_GRADE_PRIOR["텟생"];
  return CLAN_GRADE_PRIOR["텟생"];
}

// server.js computeBPI/suggestBPI 결과 · 티어 코드 · 숫자 BPI 를 단일 숫자(1~13+)로 정규화
function resolveBpiScore(player) {
  if (!player || typeof player !== "object") return clanGradePrior(null);
  if (Number.isFinite(Number(player.bpiScore)) && player.bpiScore !== null && player.bpiScore !== "") {
    return clamp(Number(player.bpiScore), CPS_MIN, CPS_MAX);
  }
  if (Number.isFinite(Number(player.bpi)) && player.bpi !== null && player.bpi !== "") {
    return clamp(Number(player.bpi), CPS_MIN, CPS_MAX);
  }
  const sug = player.bpiResult && player.bpiResult.suggested;
  if (sug && Number.isFinite(Number(sug.bpi))) {
    return clamp(Number(sug.bpi), CPS_MIN, CPS_MAX);
  }
  const tierCode = String(
    (sug && sug.tier) || player.bpiTier || player.gdcupTier || ""
  ).trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(GDCUP_BPI_SCALE, tierCode)) {
    return GDCUP_BPI_SCALE[tierCode];
  }
  if (!player.isFirstParticipation && player.tier != null && player.tier !== "" && Number.isFinite(Number(player.tier))) {
    const fromTier = tierToCpsPrior(Number(player.tier));
    if (fromTier != null) return clamp(fromTier, CPS_MIN, CPS_MAX);
  }
  return clanGradePrior(player.grade || player.clanGrade);
}

// Career AR → [1.0, 13.0] 선형 정규화
function normalizeCareerScore(ar, { minAr = CAREER_AR_MIN, maxAr = CAREER_AR_MAX } = {}) {
  const v = Number(ar);
  if (!Number.isFinite(v)) return CAREER_SCORE_MIN;
  const span = maxAr - minAr;
  if (!(span > 0)) return CAREER_SCORE_MIN;
  const ratio = (v - minAr) / span;
  return round2(clamp(CAREER_SCORE_MIN + ratio * (CAREER_SCORE_MAX - CAREER_SCORE_MIN), CAREER_SCORE_MIN, CAREER_SCORE_MAX));
}

// 최근 30일 폼 보너스 (±1.0 pt)
function resolveFormBonus(player) {
  if (!player || typeof player !== "object") return 0;
  if (Number.isFinite(Number(player.formBonus)) && player.formBonus !== null && player.formBonus !== "") {
    return round2(clamp(Number(player.formBonus), FORM_BONUS_MIN, FORM_BONUS_MAX));
  }
  if (Number.isFinite(Number(player.form)) && player.form !== null && player.form !== "") {
    return round2(clamp(Number(player.form), FORM_BONUS_MIN, FORM_BONUS_MAX));
  }
  const z = player.formZ != null ? Number(player.formZ) : player.leaderboardScore != null ? Number(player.leaderboardScore) : NaN;
  if (Number.isFinite(z)) {
    return round2(clamp(z * 0.5, FORM_BONUS_MIN, FORM_BONUS_MAX));
  }
  return 0;
}

// 오더 가능자 판정: G·m 팀장 또는 position === "오더" (또는 명시적 canOrder/isLeader)
function isOrderCapable(player) {
  if (!player || typeof player !== "object") return false;
  if (player.canOrder === true || player.isLeader === true) return true;
  if (String(player.position || "").trim() === "오더") return true;
  const grade = String(player.grade || player.clanGrade || "").trim().toLowerCase();
  const isGm = grade === "g" || grade === "m";
  const role = String(player.role || player.clanRole || player.title || "").trim();
  if (isGm && (player.isTeamLeader === true || role.includes("팀장"))) return true;
  return false;
}

// 개인 종합 전투력 CPS (1.0 ~ 15.0)
// - 10판+: CPS = 0.45 * BPI + 0.40 * Career + 0.15 * Form
// - 10판 미만: CPS = 0.85 * BPI + 0.15 * ClanGradePrior(G=10, m=6.5, I=3.5, 텟생=4.0)
function computeCPS(player, opts = {}) {
  const p = player && typeof player === "object" ? player : {};
  const careerSrc = p.career && typeof p.career === "object" ? p.career : p;
  const games = Math.max(0, Math.floor(Number(careerSrc.games) || 0));
  const bpi = resolveBpiScore(p);
  const prior = clanGradePrior(p.grade || p.clanGrade);
  const ar = computeAR(careerSrc);
  const career = normalizeCareerScore(ar, opts);
  const form = resolveFormBonus(p);

  if (Number.isFinite(Number(p.cps)) && p.cps !== null && p.cps !== "") {
    const cps = round2(clamp(Number(p.cps), CPS_MIN, CPS_MAX));
    return {
      cps,
      bpi,
      career,
      ar,
      form,
      prior,
      games,
      mode: "override",
      isHighTier: cps >= (opts.highTierCps || HIGH_TIER_CPS),
      orderCapable: isOrderCapable(p),
    };
  }

  const hasCareer = games >= CAREER_MIN_GAMES;
  const raw = hasCareer
    ? 0.45 * bpi + 0.40 * career + 0.15 * form
    : 0.85 * bpi + 0.15 * prior;
  const cps = round2(clamp(raw, CPS_MIN, CPS_MAX));
  return {
    cps,
    bpi,
    career,
    ar,
    form,
    prior,
    games,
    mode: hasCareer ? "career" : "newbie",
    isHighTier: cps >= (opts.highTierCps || HIGH_TIER_CPS),
    orderCapable: isOrderCapable(p),
  };
}

// gmi-casino-bot#237(pubgName) · DB(pubg_name) · 기존(ign/name) 키를 모두 수용
function playerIgnOf(p, fallbackIdx = null) {
  if (p && typeof p === "object") {
    for (const raw of [p.ign, p.name, p.pubgName, p.pubg_name]) {
      if (raw != null && String(raw).trim()) return String(raw).trim();
    }
  }
  return fallbackIdx != null ? `Player${fallbackIdx + 1}` : "";
}

function playerIdOf(p, fallbackIdx) {
  if (p && p.accountId != null && String(p.accountId).trim()) return String(p.accountId).trim();
  if (p && p.account_id != null && String(p.account_id).trim()) return String(p.account_id).trim();
  if (p && p.key != null && String(p.key).trim()) return String(p.key).trim();
  if (p && p.id != null && String(p.id).trim()) return String(p.id).trim();
  if (p && p.discordId != null && String(p.discordId).trim()) return `dc:${String(p.discordId).trim()}`;
  if (p && p.discord_id != null && String(p.discord_id).trim()) return `dc:${String(p.discord_id).trim()}`;
  const ign = playerIgnOf(p, null);
  if (ign) return ign.toLowerCase();
  return `p_${fallbackIdx}`;
}

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// 직전 2회차 연속 동일 팀 페어 집합 생성
// recentHistory: [ { teams: [[id1,id2,...], ...] }, ... ] (최근 2개 회차)
// 또는 각 선수의 recentTeammates / consecutiveTeammates 배열
function buildRepeatPairSet(players, recentHistory = []) {
  const repeated = new Set();
  const rounds = Array.isArray(recentHistory) ? recentHistory.slice(-2) : [];
  if (rounds.length >= 2) {
    const roundSets = rounds.map((rd) => {
      const s = new Set();
      const teams = Array.isArray(rd) ? rd : (rd && Array.isArray(rd.teams) ? rd.teams : []);
      for (const team of teams) {
        const ids = (Array.isArray(team) ? team : (team && Array.isArray(team.members) ? team.members : []))
          .map((m) => (typeof m === "string" ? m.trim() : playerIdOf(m, "")))
          .filter(Boolean);
        for (let i = 0; i < ids.length; i++) {
          for (let j = i + 1; j < ids.length; j++) {
            if (ids[i] !== ids[j]) s.add(pairKey(ids[i], ids[j]));
          }
        }
      }
      return s;
    });
    for (const k of roundSets[0]) {
      if (roundSets[1].has(k)) repeated.add(k);
    }
  }
  // 선수별 명시적 consecutiveTeammates / recentTeammates(2회 연속 페어)도 수용
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    const idA = playerIdOf(p, i);
    const list = Array.isArray(p && p.consecutiveTeammates)
      ? p.consecutiveTeammates
      : Array.isArray(p && p.recentTeammates)
        ? p.recentTeammates
        : [];
    for (const other of list) {
      const idB = typeof other === "string" ? other.trim() : playerIdOf(other, "");
      if (idB && idB !== idA) repeated.add(pairKey(idA, idB));
    }
  }
  return repeated;
}

// 결정론적 Xorshift32 PRNG (재현 가능 · 테스트 안정성 보장)
function makeRng(seed = 20261201) {
  let x = (Number(seed) >>> 0) || 20261201;
  return () => {
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    return (x >>> 0) / 4294967296;
  };
}

// 팀 배열 평가 비용 함수 (낮을수록 우수)
function evaluateTeams(teams, { maxHighPerTeam, meanTeamCps, capDeviation, spreadTarget, repeatPairs, repeatPairPenalty, targetOrderTeams }) {
  let highViolation = 0;
  let capViolation = 0;
  let variance = 0;
  let orderTeams = 0;
  let repeatCount = 0;
  let minSum = Infinity;
  let maxSum = -Infinity;

  for (const team of teams) {
    let sum = 0;
    let highs = 0;
    let hasOrder = false;
    for (let i = 0; i < team.length; i++) {
      const m = team[i];
      sum += m.cps;
      if (m.isHighTier) highs++;
      if (m.orderCapable) hasOrder = true;
      for (let j = i + 1; j < team.length; j++) {
        if (repeatPairs.has(pairKey(m._pid, team[j]._pid))) repeatCount++;
      }
    }
    if (highs > maxHighPerTeam) highViolation += highs - maxHighPerTeam;
    const dev = Math.abs(sum - meanTeamCps);
    if (dev > capDeviation) capViolation += dev - capDeviation;
    variance += (sum - meanTeamCps) ** 2;
    if (hasOrder) orderTeams++;
    if (sum < minSum) minSum = sum;
    if (sum > maxSum) maxSum = sum;
  }

  const spread = teams.length ? maxSum - minSum : 0;
  const spreadExcess = Math.max(0, spread - spreadTarget);
  const orderMissing = Math.max(0, targetOrderTeams - orderTeams);

  const cost =
    highViolation * HARD_HIGH_TIER_PENALTY +
    capViolation * HARD_CAP_PENALTY +
    spreadExcess * SPREAD_EXCESS_PENALTY +
    orderMissing * ORDER_MISSING_PENALTY +
    repeatCount * repeatPairPenalty +
    variance * 2.0 +
    spread * 0.5;

  return { cost, highViolation, capViolation, spread, maxDeviation: Math.max(Math.abs(maxSum - meanTeamCps), Math.abs(minSum - meanTeamCps)), orderTeams, repeatCount };
}

// 4인 정석 팀 / 식스맨 분리 + 듀오(8~11명) / 일반 합게임(<8명) 폴백 + 제약 스네이크 + 2-Opt 최적화
function balanceTeams(rawPlayers, opts = {}) {
  const input = Array.isArray(rawPlayers) ? rawPlayers : [];
  const highTierCps = Number.isFinite(Number(opts.highTierCps)) ? Number(opts.highTierCps) : HIGH_TIER_CPS;
  const capDeviation = Number.isFinite(Number(opts.capDeviation)) ? Number(opts.capDeviation) : TEAM_CAP_DEVIATION;
  const spreadTarget = Number.isFinite(Number(opts.spreadTarget)) ? Number(opts.spreadTarget) : TEAM_SPREAD_TARGET;
  const maxSwaps = Number.isInteger(opts.maxSwaps) && opts.maxSwaps >= 0 ? opts.maxSwaps : MAX_SWAPS_DEFAULT;
  const repeatPairPenalty = Number.isFinite(Number(opts.repeatPairPenalty)) ? Number(opts.repeatPairPenalty) : REPEAT_PAIR_PENALTY;
  const teamNames = Array.isArray(opts.teamNames) ? opts.teamNames : null;

  const enriched = input.map((p, idx) => {
    const scored = computeCPS(p, { ...opts, highTierCps });
    return {
      ...p,
      ign: playerIgnOf(p, idx),
      _pid: playerIdOf(p, idx),
      _order: idx,
      priorityNextRound: !!(p && (p.priorityNextRound || p.hasPriority || p.nextRoundPriority)),
      cps: scored.cps,
      cpsDetail: scored,
      isHighTier: scored.isHighTier,
      orderCapable: scored.orderCapable,
    };
  });

  const N = enriched.length;

  // 1) 인원 수 분기: N < 8 → 일반 4인 합게임 폴백
  if (N < 8) {
    const sorted = enriched.slice().sort((a, b) => b.cps - a.cps || a._order - b._order);
    const casualSquads = [];
    for (let i = 0; i < sorted.length; i += 4) {
      casualSquads.push(
        sorted.slice(i, i + 4).map((m, slotIdx) => {
          const { _pid, _order, ...pub } = m;
          return { ...pub, slot: slotIdx + 1, deathPenalty: SLOT_PENALTY[slotIdx] || 1 };
        })
      );
    }
    return {
      mode: "casual_fallback",
      teamSize: Math.min(4, N),
      fallback: true,
      reason: "insufficient_players",
      minRequiredForDuo: 8,
      minRequiredForSquad: 8,
      totalPlayers: N,
      teams: [],
      casualSquads,
      sixthMen: [],
      diagnostics: null,
    };
  }

  // 2) 인원 수 분기: N >= 8 기본 4인 정석 팀(teamSize=4), 명시적 forceTeamSize === 2 일 때만 듀오(teamSize=2)
  const teamSize = opts.forceTeamSize === 2 ? 2 : 4;
  const mode = teamSize === 2 ? "duo2" : "squad4";
  const K = Math.floor(N / teamSize);
  const activeCount = K * teamSize;

  // 다음 회차 확정 우선권 보유자를 정석 로스터에 최우선 선발, 동률 시 체크인/신청 순
  const bySelection = enriched.slice().sort((a, b) => {
    if (a.priorityNextRound !== b.priorityNextRound) return a.priorityNextRound ? -1 : 1;
    const ta = Number.isFinite(Number(a.checkedInAt)) ? Number(a.checkedInAt) : Number.isFinite(Number(a.registeredAt)) ? Number(a.registeredAt) : a._order;
    const tb = Number.isFinite(Number(b.checkedInAt)) ? Number(b.checkedInAt) : Number.isFinite(Number(b.registeredAt)) ? Number(b.registeredAt) : b._order;
    return ta - tb || a._order - b._order;
  });

  const activePool = bySelection.slice(0, activeCount);
  const overflowPool = bySelection.slice(activeCount);

  const sixthMen = overflowPool.map((m, idx) => {
    const { _pid, _order, ...pub } = m;
    return {
      ...pub,
      role: "sixth_man",
      subPriority: idx + 1,
      nextRoundPriority: true,
      honorBonusPoints: SIXTH_MAN_HONOR_BONUS,
    };
  });

  // 3) Step 1: CPS 내림차순 4개(또는 2개) 포트 스네이크 드래프트 초안
  const ranked = activePool
    .slice()
    .sort((a, b) => b.cps - a.cps || b.cpsDetail.bpi - a.cpsDetail.bpi || a.ign.localeCompare(b.ign) || a._order - b._order);

  const teams = Array.from({ length: K }, () => []);
  for (let pot = 0; pot < teamSize; pot++) {
    const slice = ranked.slice(pot * K, (pot + 1) * K);
    const reverse = pot % 2 === 1;
    for (let i = 0; i < slice.length; i++) {
      const teamIdx = reverse ? K - 1 - i : i;
      teams[teamIdx].push(slice[i]);
    }
  }

  // 4) Step 2: 2-Opt 제약 최적화 (최대 2,000회 스왑)
  const repeatPairs = buildRepeatPairSet(activePool, opts.recentHistory);
  const totalHigh = activePool.filter((m) => m.isHighTier).length;
  const maxHighPerTeam = Math.max(1, Math.ceil(totalHigh / K));
  const totalOrder = activePool.filter((m) => m.orderCapable).length;
  const targetOrderTeams = Math.min(totalOrder, K);
  const totalCps = activePool.reduce((s, m) => s + m.cps, 0);
  const meanTeamCps = totalCps / K;

  const evalCtx = {
    maxHighPerTeam,
    meanTeamCps,
    capDeviation,
    spreadTarget,
    repeatPairs,
    repeatPairPenalty,
    targetOrderTeams,
  };

  let curEval = evaluateTeams(teams, evalCtx);
  let bestTeams = teams.map((t) => t.slice());
  let bestEval = curEval;
  const rng = makeRng(opts.seed || (N * 1009 + K * 37));

  let swapsEvaluated = 0;
  let swapsAccepted = 0;

  // Phase A: 결정론적 전수 2-Opt 탐욕 탐색 (스왑 예산 내에서 빠르게 수렴)
  if (K >= 2 && maxSwaps > 0) {
    let improved = true;
    while (improved && swapsEvaluated < maxSwaps) {
      improved = false;
      for (let t1 = 0; t1 < K && swapsEvaluated < maxSwaps; t1++) {
        for (let t2 = t1 + 1; t2 < K && swapsEvaluated < maxSwaps; t2++) {
          for (let i = 0; i < teamSize && swapsEvaluated < maxSwaps; i++) {
            for (let j = 0; j < teamSize && swapsEvaluated < maxSwaps; j++) {
              swapsEvaluated++;
              const a = teams[t1][i];
              const b = teams[t2][j];
              teams[t1][i] = b;
              teams[t2][j] = a;
              const nextEval = evaluateTeams(teams, evalCtx);
              if (nextEval.cost + 1e-9 < curEval.cost) {
                curEval = nextEval;
                swapsAccepted++;
                improved = true;
                if (curEval.cost + 1e-9 < bestEval.cost) {
                  bestEval = curEval;
                  bestTeams = teams.map((t) => t.slice());
                }
              } else {
                teams[t1][i] = a;
                teams[t2][j] = b;
              }
            }
          }
        }
      }
    }

    // Phase B: 잔여 스왑 예산으로 Simulated Annealing 탈출 탐색 (국소 최적 극복)
    const remaining = maxSwaps - swapsEvaluated;
    if (remaining > 0 && (bestEval.highViolation > 0 || bestEval.capViolation > 0 || bestEval.spread > spreadTarget || bestEval.repeatCount > 0)) {
      const T0 = 4.0;
      const Tmin = 0.05;
      for (let step = 0; step < remaining; step++) {
        swapsEvaluated++;
        const t1 = Math.floor(rng() * K);
        let t2 = Math.floor(rng() * (K - 1));
        if (t2 >= t1) t2++;
        const i = Math.floor(rng() * teamSize);
        const j = Math.floor(rng() * teamSize);

        const a = teams[t1][i];
        const b = teams[t2][j];
        teams[t1][i] = b;
        teams[t2][j] = a;

        const nextEval = evaluateTeams(teams, evalCtx);
        const delta = nextEval.cost - curEval.cost;
        const temp = T0 * Math.pow(Tmin / T0, step / Math.max(1, remaining));

        // 하드 규칙 위반이 악화되는 스왑은 SA에서도 절대 수락하지 않는다
        const worseHard = nextEval.highViolation > curEval.highViolation;
        if (!worseHard && (delta < -1e-9 || (delta < 50 && rng() < Math.exp(-delta / temp)))) {
          curEval = nextEval;
          swapsAccepted++;
          if (curEval.cost + 1e-9 < bestEval.cost) {
            bestEval = curEval;
            bestTeams = teams.map((t) => t.slice());
          }
        } else {
          teams[t1][i] = a;
          teams[t2][j] = b;
        }
      }
    }
  }

  // 5) 최종 팀 내 슬롯 1~4(또는 1~2) CPS 내림차순 자동 배정 (SLOT_PENALTY = [4,3,2,1] 직결)
  const finalTeams = bestTeams.map((members, idx) => {
    const ordered = members
      .slice()
      .sort((a, b) => b.cps - a.cps || b.cpsDetail.bpi - a.cpsDetail.bpi || a.ign.localeCompare(b.ign));
    let teamRepeatPairs = 0;
    for (let i = 0; i < ordered.length; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        if (repeatPairs.has(pairKey(ordered[i]._pid, ordered[j]._pid))) teamRepeatPairs++;
      }
    }
    const total = round2(ordered.reduce((s, m) => s + m.cps, 0));
    return {
      teamIndex: idx + 1,
      name: (teamNames && teamNames[idx]) || `${idx + 1}팀`,
      teamSize,
      totalCps: total,
      avgCps: round2(total / ordered.length),
      deviationFromMean: round2(total - meanTeamCps),
      highTierCount: ordered.filter((m) => m.isHighTier).length,
      orderCount: ordered.filter((m) => m.orderCapable).length,
      repeatPairs: teamRepeatPairs,
      members: ordered.map((m, slotIdx) => {
        const { _pid, _order, ...pub } = m;
        return {
          ...pub,
          slot: slotIdx + 1,
          deathPenalty: SLOT_PENALTY[slotIdx] || 1,
        };
      }),
    };
  });

  return {
    mode,
    teamSize,
    fallback: false,
    totalPlayers: N,
    activeCount,
    teamCount: K,
    teams: finalTeams,
    sixthMen,
    diagnostics: {
      meanTeamCps: round2(meanTeamCps),
      maxSpread: round2(bestEval.spread),
      maxDeviation: round2(bestEval.maxDeviation),
      maxHighPerTeam,
      totalHighTier: totalHigh,
      hardRule1Passed: bestEval.highViolation === 0,
      hardRule2Passed: bestEval.capViolation === 0,
      spreadTargetMet: bestEval.spread <= spreadTarget + 1e-9,
      orderTeamsCovered: bestEval.orderTeams,
      targetOrderTeams,
      repeatPairsRemaining: bestEval.repeatCount,
      swapsEvaluated,
      swapsAccepted,
      cost: round2(bestEval.cost),
    },
  };
}

// ═══════════════ T+0m 최후 결원 전용 3인 보정 헬퍼 ═══════════════
// 정시 출발(T+0m) 시 끝내 1명이 결원된 팀에만 가동:
// teamSize=3 · 사망감점 [4, 3, 2] · 판당 (킬+딜 점수) × 1.18 배율 적용 (늦참 합류 시 다음 판부터 4인 복귀)
function buildThreePlayerFallbackTeam(team, { scoreMultiplier = THREE_PLAYER_SCORE_MUL } = {}) {
  const membersRaw = Array.isArray(team && team.members) ? team.members : Array.isArray(team) ? team : [];
  if (membersRaw.length !== 3) {
    throw new Error(`three_player_fallback_requires_3_members (got ${membersRaw.length})`);
  }
  const scored = membersRaw.map((m, idx) => {
    const cps = Number.isFinite(Number(m && m.cps)) ? Number(m.cps) : computeCPS(m).cps;
    return { ...m, ign: playerIgnOf(m, idx), cps, _idx: idx };
  });
  scored.sort((a, b) => b.cps - a.cps || String(a.ign || "").localeCompare(String(b.ign || "")) || a._idx - b._idx);

  const members = scored.map((m, i) => {
    const { _idx, ...rest } = m;
    return {
      ...rest,
      slot: i + 1,
      deathPenalty: THREE_PLAYER_PENALTIES[i],
    };
  });
  const totalCps = round2(members.reduce((s, m) => s + m.cps, 0));
  return {
    ...(team && !Array.isArray(team) ? team : {}),
    teamSize: 3,
    totalCps,
    avgCps: round2(totalCps / 3),
    members,
    compensation: {
      active: true,
      teamSize: 3,
      penalties: [...THREE_PLAYER_PENALTIES],
      scoreMultiplier,
      revertsOnSubJoin: true,
    },
  };
}

// 3인 보정 팀 판 점수 계산: 판당 (킬 + 딜점수) × 1.18 + 치킨(+8) − 사망감점([4,3,2]) → 버닝 배수 / 이탈(-10)
function scoreThreePlayerMatch({
  kills = 0,
  damage = 0,
  place = 0,
  deadSlots = [],
  leave = false,
  reviveOut = false,
  boost = 1,
  multiplier = THREE_PLAYER_SCORE_MUL,
} = {}) {
  const k = Math.max(0, Number(kills) || 0);
  const d = Math.max(0, Number(damage) || 0);
  const dPts = dmgPoints(d);
  const rawCombat = k + dPts;
  const compensatedCombatExact = round2(rawCombat * multiplier);
  const compensatedCombat = Math.round(rawCombat * multiplier);
  const chicken = chickenPoints(place);
  const validDead = (Array.isArray(deadSlots) ? deadSlots : []).filter((s) => Number.isInteger(s) && s >= 1 && s <= 3);
  const penalty = validDead.reduce((sum, s) => sum + THREE_PLAYER_PENALTIES[s - 1], 0);
  const base = compensatedCombat + chicken - penalty;
  const score = leave || reviveOut ? LEAVE_SCORE : applyBoost(base, boost);

  return {
    teamSize: 3,
    kills: k,
    damage: d,
    dmgPts: dPts,
    rawCombat,
    multiplier,
    compensatedCombat,
    compensatedCombatExact,
    chicken,
    penalty,
    deadSlots: validDead,
    penalties: [...THREE_PLAYER_PENALTIES],
    base,
    score,
    ...(boost && boost !== 1 ? { boost } : {}),
  };
}

module.exports = {
  GDCUP_BPI_SCALE,
  CLAN_GRADE_PRIOR,
  SLOT_PENALTY,
  HIGH_TIER_CPS,
  TEAM_CAP_DEVIATION,
  TEAM_SPREAD_TARGET,
  MAX_SWAPS_DEFAULT,
  REPEAT_PAIR_PENALTY,
  SIXTH_MAN_HONOR_BONUS,
  THREE_PLAYER_PENALTIES,
  THREE_PLAYER_SCORE_MUL,
  clanGradePrior,
  resolveBpiScore,
  normalizeCareerScore,
  resolveFormBonus,
  isOrderCapable,
  computeCPS,
  balanceTeams,
  buildThreePlayerFallbackTeam,
  scoreThreePlayerMatch,
  _test: { buildRepeatPairSet, evaluateTeams, makeRng, playerIgnOf, playerIdOf, pairKey, CAREER_AR_MIN, CAREER_AR_MAX },
};
