"use strict";
// ═══════════════ GmI 킬내기 — 유비서 라이브 틱-캐스터 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙).
// killrace-live.cjs afterRun()의 gains · ranks(prev → cur) 변동과 보드/매치 스냅샷을 분석해
// 쿨다운 3분(180,000ms)을 준수하며 유비서 말투(20살 밝고 상큼+츤츤 반말) 속보 5대 트리거를 생성한다.
// 외부 송출은 주입 가능한 dispatch(payload) 콜백으로 분리해 테스트 안전성을 보장한다. 외부 의존성 0.

const { _test: { CHICKEN_BONUS, BOOST_SEQS_DEFAULT } } = require("./killrace.cjs");

const COOLDOWN_MS = 180000;            // 속보 도배 방지 쿨다운 3분
const CLOSING_WINDOW_MS = 15 * 60000;  // 마감 15분 전 역전 계산기 창
const BURNING_BIG_SCORE = 25;          // 버닝 판 대박 기준 점수
const BURNING_DISASTER_SCORE = -5;     // 버닝 판 대참사 기준 점수 (이탈/늦은부활 -10 포함)
const ROOKIE_MIN_KILLS = 4;            // 루키 맹활약 킬 기준
const ROOKIE_MIN_DAMAGE = 500;         // 루키 맹활약 딜 기준

const TRIGGERS = Object.freeze({
  LEAD_CHANGE: "lead_change",
  BURNING_SWING: "burning_swing",
  ROOKIE_CARRY: "rookie_carry",
  CLOSING_15M_CALC: "closing_15m_calc",
  FINAL_SUMMARY: "final_summary",
});

const pad2 = (n) => String(n).padStart(2, "0");
function formatKstHm(ms) {
  if (!Number.isFinite(ms)) return "22시 59분";
  const d = new Date(ms + 9 * 3600e3);
  return `${pad2(d.getUTCHours())}시 ${pad2(d.getUTCMinutes())}분`;
}
const fmtSigned = (n) => (n >= 0 ? `+${n}` : `${n}`);

// 루키 판정: 4번 슬롯 또는 I등급 / 텟생 / 신입
function isRookiePlayer(p) {
  if (!p || typeof p !== "object") return false;
  if (Number(p.slot) === 4) return true;
  if (p.rookie === true || p.isRookie === true || p.isNewbie === true) return true;
  const g = String(p.grade || p.clanGrade || "").trim();
  if (g === "I" || g === "i" || g.includes("텟생") || g.includes("신입")) return true;
  return false;
}

// 1) 선두 역전 (lead_change) 감지기
// lastLeader / seenKeys 로 동일 선두 유지 중 3분마다 반복 도배되는 현상을 원천 차단한다.
function detectLeadChange({ board, ranks, gains, at, lastLeader = null, lastLeadRankAt = null, seenKeys = null }) {
  const teams = (board && Array.isArray(board.teams) ? board.teams : []).slice().sort((a, b) => a.rank - b.rank || b.total - a.total);
  if (teams.length < 2) return null;
  const curRanks = (ranks && ranks.cur) || {};
  const prevRanks = (ranks && ranks.prev) || {};
  if (!Object.keys(prevRanks).length) return null;

  const leader = teams[0];
  const second = teams[1];
  const prevLeaderRank = prevRanks[leader.name];
  const curLeaderRank = Number.isInteger(curRanks[leader.name]) ? curRanks[leader.name] : leader.rank;
  const prevFirstTeam = Object.keys(prevRanks).find((name) => prevRanks[name] === 1) || null;

  if (!(curLeaderRank === 1 && Number.isInteger(prevLeaderRank) && prevLeaderRank > 1)) {
    if (!(curLeaderRank === 1 && prevFirstTeam && prevFirstTeam !== leader.name)) return null;
  }

  // 이미 공표한 선두가 그대로 1위를 유지 중이거나, 동일한 ranks.at 순위 전이 스냅샷이면 재발화 차단
  if (lastLeader && lastLeader === leader.name) return null;
  const rankAt = ranks && Number.isFinite(ranks.at) ? ranks.at : null;
  if (rankAt != null && lastLeadRankAt != null && rankAt === lastLeadRankAt) return null;
  const dedupeKey = rankAt != null ? `lead:${prevFirstTeam || ""}>${leader.name}:${rankAt}` : null;
  if (dedupeKey && seenKeys && seenKeys.has(dedupeKey)) return null;

  const recentGain = (Array.isArray(gains) ? gains : [])
    .filter((g) => g && g.team === leader.name && Number.isFinite(g.delta))
    .slice(-1)[0] || null;
  const delta = recentGain ? recentGain.delta : null;
  const gap = Math.max(0, (Number(leader.total) || 0) - (Number(second.total) || 0));
  const latestGame = Array.isArray(leader.rows)
    ? leader.rows.filter((r) => r && !r.void).slice(-1)[0]
    : null;
  const gotChicken = !!(latestGame && Number(latestGame.place) === 1);

  const deltaText = delta != null ? ` **${fmtSigned(delta)}점**` : "";
  const chickenText = gotChicken ? " 치킨 뜯고" : "";
  const prevText = prevFirstTeam && prevFirstTeam !== leader.name ? `${prevFirstTeam} 끌어내리고 ` : "";
  const gapText = gap === 0
    ? "1·2위가 동점인데 킬 수로 겨우 앞섰어!"
    : `1·2위 차이 딱 **${gap}점**이야! 이 흐름 쉽게 안 꺾이겠는데?`;

  return {
    trigger: TRIGGERS.LEAD_CHANGE,
    at,
    ...(dedupeKey ? { dedupeKey } : {}),
    _rankAt: rankAt,
    data: {
      leader: leader.name,
      previousLeader: prevFirstTeam,
      previousRank: prevLeaderRank || null,
      leaderTotal: leader.total,
      second: second.name,
      secondTotal: second.total,
      gap,
      delta,
      gotChicken,
    },
    message: `야, 잠깐! 방금 **${leader.name}**이${chickenText}${deltaText} 폭주해서 ${prevText}1위 뺏었어! ${gapText}`,
  };
}

// 2) 버닝 판(5·7번째 판) 대박/대참사 (burning_swing) 감지기
function detectBurningSwing({ board, recentMatches, boostSeqs, seenKeys, at, bigScore = BURNING_BIG_SCORE, disasterScore = BURNING_DISASTER_SCORE }) {
  const seqs = Array.isArray(boostSeqs) && boostSeqs.length ? boostSeqs : BOOST_SEQS_DEFAULT;
  const candidates = [];

  if (Array.isArray(recentMatches)) {
    for (const m of recentMatches) if (m) candidates.push(m);
  }
  const teams = board && Array.isArray(board.teams) ? board.teams : [];
  for (const t of teams) {
    for (const r of Array.isArray(t.rows) ? t.rows : []) {
      if (!r || r.void || r.seq == null) continue;
      candidates.push({ ...r, team: r.team || t.name });
    }
  }

  let picked = null;
  for (const g of candidates) {
    const seq = Number(g.seq);
    const isBurning = seqs.includes(seq) || Number(g.boost) > 1;
    if (!isBurning) continue;
    const team = String(g.team || "");
    const key = `burning:${team}:${seq}:${g.matchId || g.startedAt || ""}`;
    if (seenKeys && seenKeys.has(key)) continue;

    const score = Number(g.score);
    if (!Number.isFinite(score)) continue;
    const isDisaster = !!(g.leave || g.reviveOut || score <= disasterScore);
    const isBig = !isDisaster && score >= bigScore;
    if (!isBig && !isDisaster) continue;

    const impact = Math.abs(score);
    if (!picked || impact > picked.impact) {
      picked = { g, team, seq, score, isBig, isDisaster, key, impact };
    }
  }
  if (!picked) return null;

  const { g, team, seq, score, isBig, key } = picked;
  const mul = Number(g.boost) > 1 ? Number(g.boost) : 1.5;
  const kills = Number(g.kills) || 0;
  const gotChicken = Number(g.place) === 1;

  let message;
  if (isBig) {
    const feat = gotChicken ? `${kills}킬 치킨` : `${kills}킬 폭격`;
    message = `대박 미쳤다! **${team}** ${seq}번째 ${mul}배 버닝 판에서 ${feat}?! 한 판에 **${fmtSigned(score)}점** 실화야? 판 완전히 뒤집어 놨네!`;
  } else {
    const why = g.leave ? "이탈" : g.reviveOut ? "4페이즈 늦은 부활" : "초반 광탈";
    message = `어이쿠… **${team}** 하필 ${seq}번째 ${mul}배 버닝 판에서 ${why} 대참사! **${fmtSigned(score)}점** 깎였어… 그래도 다음 판에 복구하면 되니까 멘탈 잡아!`;
  }

  return {
    trigger: TRIGGERS.BURNING_SWING,
    at,
    dedupeKey: key,
    data: {
      team,
      seq,
      boostMul: mul,
      score,
      kills,
      place: g.place || null,
      kind: isBig ? "jackpot" : "disaster",
      leave: !!g.leave,
      reviveOut: !!g.reviveOut,
    },
    message,
  };
}

// 3) 루키 맹활약 (rookie_carry) 감지기
function detectRookieCarry({ recentPlayerStats, seenKeys, at, minKills = ROOKIE_MIN_KILLS, minDamage = ROOKIE_MIN_DAMAGE }) {
  const list = Array.isArray(recentPlayerStats) ? recentPlayerStats : [];
  let best = null;
  for (const p of list) {
    if (!isRookiePlayer(p)) continue;
    const kills = Number(p.kills) || 0;
    const damage = Math.floor(Number(p.damage) || 0);
    if (kills < minKills && damage < minDamage) continue;
    const key = `rookie:${p.team || ""}:${p.ign || ""}:${p.matchId || p.seq || ""}`;
    if (seenKeys && seenKeys.has(key)) continue;
    const score = kills * 120 + damage;
    if (!best || score > best.score) best = { p, kills, damage, key, score };
  }
  if (!best) return null;

  const { p, kills, damage, key } = best;
  const tagParts = [];
  if (Number(p.slot) === 4) tagParts.push("4번 슬롯");
  const grade = String(p.grade || p.clanGrade || "").trim();
  if (grade) tagParts.push(`${grade}등급`);
  else if (p.isNewbie || p.rookie) tagParts.push("신입");
  const tag = tagParts.length ? `${tagParts.join(" ")} ` : "루키 ";

  return {
    trigger: TRIGGERS.ROOKIE_CARRY,
    at,
    dedupeKey: key,
    data: {
      team: p.team || null,
      ign: p.ign || "",
      slot: Number(p.slot) || null,
      grade: grade || null,
      kills,
      damage,
      seq: p.seq || null,
    },
    message: `오, 오늘 주인공 여기 있었네! ${tag}**${p.ign}** 방금 한 판 **${kills}킬 ${damage}딜** 캐리! 오늘 루키 MVP 유력 후보 등극이야, 진짜 잘한다!`,
  };
}

// 4) 마감 15분 전 역전 필요 킬/점수 계산기 (closing_15m_calc)
function buildClosing15mCalc({ ev, board, at, boostMul = 1.5 }) {
  if (!ev || !Number.isFinite(ev.end)) return null;
  const remainingMs = ev.end - at;
  if (!(remainingMs > 0 && remainingMs <= CLOSING_WINDOW_MS)) return null;

  const teams = (board && Array.isArray(board.teams) ? board.teams : []).slice().sort((a, b) => a.rank - b.rank || b.total - a.total);
  if (teams.length < 2) return null;

  const leader = teams[0];
  const second = teams[1];
  const gap = Math.max(0, (Number(leader.total) || 0) - (Number(second.total) || 0));
  const needPoints = gap + 1;
  const needKillsWithChicken = Math.max(0, needPoints - CHICKEN_BONUS);
  const nextBoost = !!second.nextBoost;
  const burningBaseNeeded = nextBoost ? Math.ceil(needPoints / boostMul) : null;
  const burningKillsWithChicken = burningBaseNeeded != null ? Math.max(0, burningBaseNeeded - CHICKEN_BONUS) : null;
  const minutesLeft = Math.max(1, Math.ceil(remainingMs / 60000));
  const cutoffKst = formatKstHm(ev.end - 60000);

  const burningNote = nextBoost
    ? ` (게다가 다음 판 ${boostMul}배 버닝이라 치킨 기준 **${burningKillsWithChicken}킬**이면 뒤집혀!)`
    : "";

  return {
    trigger: TRIGGERS.CLOSING_15M_CALC,
    at,
    data: {
      minutesLeft,
      remainingMs,
      cutoffKst,
      leader: leader.name,
      leaderTotal: leader.total,
      chaser: second.name,
      chaserTotal: second.total,
      gap,
      needPoints,
      needKillsWithChicken,
      nextBoost,
      burningBaseNeeded,
      burningKillsWithChicken,
    },
    message: `큐 마감 ${minutesLeft}분 전! 지금 2위 **${second.name}**이 역전하려면 마지막 판 치킨 기준 **${needKillsWithChicken}킬(총 ${needPoints}점)** 필요해!${burningNote} ${cutoffKst} 전 큐까지만 인정되니까 얼른 돌려!`,
  };
}

// 5) 최종 우승 & 승급 발표 페이로드 (final_summary)
function buildFinalSummary({ ev, board, players = [], promotions = [], at }) {
  const teams = (board && Array.isArray(board.teams) ? board.teams : []).slice().sort((a, b) => a.rank - b.rank || b.total - a.total);
  const winner = teams[0] || null;
  const flatPlayers = Array.isArray(players) ? players : [];

  const overallMvp = flatPlayers
    .slice()
    .sort((a, b) => (Number(b.kills) || 0) - (Number(a.kills) || 0) || (Number(b.damage) || 0) - (Number(a.damage) || 0))[0] || null;
  const rookieMvp = flatPlayers
    .filter(isRookiePlayer)
    .sort((a, b) => (Number(b.kills) || 0) - (Number(a.kills) || 0) || (Number(b.damage) || 0) - (Number(a.damage) || 0))[0] || null;

  const promoList = Array.isArray(promotions) ? promotions : [];
  const promoLines = promoList.map((pr) =>
    pr.isPlacementComplete
      ? `${pr.ign} 첫 배치 완료 → **${pr.toTier.code}**`
      : `${pr.ign} **${pr.fromTier.code} → ${pr.toTier.code}** 승급`
  );

  const eventName = (ev && ev.name) || "GmI 킬내기";
  const parts = [];
  if (winner) {
    parts.push(`오늘 ${eventName} 최종 우승은 **${winner.name}**(**${winner.total}점** · ${winner.kills || 0}킬 · 치킨 ${winner.chickens || 0}회)! 진짜 수고했어!`);
  } else {
    parts.push(`오늘 ${eventName} 경기 끝! 다들 수고 많았어!`);
  }
  if (overallMvp) parts.push(`전체 MVP는 **${overallMvp.ign}**(${overallMvp.kills}킬 ${Math.floor(overallMvp.damage || 0)}딜)!`);
  if (rookieMvp) parts.push(`루키 MVP는 **${rookieMvp.ign}**(${rookieMvp.kills}킬 ${Math.floor(rookieMvp.damage || 0)}딜)!`);
  if (promoLines.length) parts.push(`그리고 승급 소식! ${promoLines.join(" · ")} 축하해!`);

  return {
    trigger: TRIGGERS.FINAL_SUMMARY,
    at,
    data: {
      eventId: ev && ev.id != null ? ev.id : null,
      eventName,
      winner: winner ? { name: winner.name, total: winner.total, kills: winner.kills || 0, chickens: winner.chickens || 0, games: winner.games || 0 } : null,
      standings: teams.map((t) => ({ rank: t.rank, name: t.name, total: t.total, kills: t.kills || 0, chickens: t.chickens || 0, games: t.games || 0 })),
      mvp: {
        overall: overallMvp ? { ign: overallMvp.ign, team: overallMvp.team || null, kills: overallMvp.kills || 0, damage: Math.floor(overallMvp.damage || 0) } : null,
        rookie: rookieMvp ? { ign: rookieMvp.ign, team: rookieMvp.team || null, slot: rookieMvp.slot || null, kills: rookieMvp.kills || 0, damage: Math.floor(rookieMvp.damage || 0) } : null,
      },
      promotions: promoList,
      assets: {
        posterRequested: true,
        promotionMotions: promoList.map((pr) => ({ ign: pr.ign, toTier: pr.toTier.code, ...(pr.motionCue || {}) })),
      },
    },
    message: parts.join(" "),
  };
}

// 유비서 라이브 틱-캐스터 인스턴스 생성
// deps: { dispatch(event), cooldownMs=180000, now=Date.now, log=console }
function createCaster(deps = {}) {
  const dispatch = typeof deps.dispatch === "function" ? deps.dispatch : null;
  const cooldownMs = Number.isFinite(Number(deps.cooldownMs)) ? Math.max(0, Number(deps.cooldownMs)) : COOLDOWN_MS;
  const now = deps.now || Date.now;
  const log = deps.log || console;

  const states = new Map(); // eventId -> { lastCastAt, lastLeader, lastLeadRankAt, closingSent, finalSent, seenKeys: Set, history: [] }

  function stateOf(evId) {
    const key = String(evId == null ? "default" : evId);
    if (!states.has(key)) {
      states.set(key, {
        lastCastAt: -Infinity,
        lastLeader: null,
        lastLeadRankAt: null,
        closingSent: false,
        finalSent: false,
        seenKeys: new Set(),
        history: [],
      });
    }
    return states.get(key);
  }

  async function emitEvent(st, evId, event, { at, bypassCooldown = false } = {}) {
    if (!bypassCooldown && Number.isFinite(st.lastCastAt) && at - st.lastCastAt < cooldownMs) {
      return {
        ok: true,
        emitted: false,
        reason: "cooldown",
        remainingMs: cooldownMs - (at - st.lastCastAt),
        suppressed: event,
      };
    }

    const payload = {
      eventId: evId == null ? null : evId,
      speaker: "유비서",
      ...event,
    };
    delete payload.dedupeKey;
    delete payload._rankAt;

    if (event.dedupeKey) st.seenKeys.add(event.dedupeKey);
    if (event.trigger === TRIGGERS.LEAD_CHANGE && event.data && event.data.leader) {
      st.lastLeader = event.data.leader;
      st.lastLeadRankAt = Number.isFinite(event._rankAt) ? event._rankAt : null;
    }
    if (event.trigger === TRIGGERS.CLOSING_15M_CALC) st.closingSent = true;
    if (event.trigger === TRIGGERS.FINAL_SUMMARY) st.finalSent = true;
    st.lastCastAt = at;
    st.history.push({ trigger: payload.trigger, at });
    if (st.history.length > 50) st.history = st.history.slice(-50);

    let dispatched = false;
    if (dispatch) {
      try {
        await dispatch(payload);
        dispatched = true;
      } catch (e) {
        log.warn("[killrace-caster] dispatch_failed", String((e && e.message) || e).slice(0, 80));
        return { ok: false, emitted: false, dispatched: false, error: String((e && e.message) || e).slice(0, 80), event: payload };
      }
    }
    return { ok: true, emitted: true, dispatched, event: payload };
  }

  // 매 집계 틱(afterRun 뒤) 호출: 5대 트리거 우선순위 평가 → 쿨다운 준수 → dispatch 송출
  async function onTick(ctx = {}) {
    const at = Number.isFinite(ctx.at) ? ctx.at : now();
    const ev = ctx.ev || null;
    const evId = ev && ev.id != null ? ev.id : ctx.eventId;
    const st = stateOf(evId);

    // 1순위: 최종 우승 & 승급 발표 (1회 한정 · 쿨다운 우회)
    if (ctx.ended && !st.finalSent) {
      const evObj = buildFinalSummary({ ev, board: ctx.board, players: ctx.players, promotions: ctx.promotions, at });
      return emitEvent(st, evId, evObj, { at, bypassCooldown: true });
    }

    // 2순위: 마감 15분 전 역전 계산기 (회차당 1회)
    if (!st.closingSent) {
      const closing = buildClosing15mCalc({ ev, board: ctx.board, at, boostMul: ctx.boostMul || 1.5 });
      if (closing) return emitEvent(st, evId, closing, { at, bypassCooldown: !!ctx.force });
    }

    // 3순위: 선두 역전 (직전 공표 선두 및 순위 전이 시점 대조로 무한 도배 차단)
    const lead = detectLeadChange({
      board: ctx.board,
      ranks: ctx.ranks,
      gains: ctx.gains,
      at,
      lastLeader: st.lastLeader,
      lastLeadRankAt: st.lastLeadRankAt,
      seenKeys: st.seenKeys,
    });
    if (lead) return emitEvent(st, evId, lead, { at, bypassCooldown: !!ctx.force });

    // 4순위: 버닝 판(5·7번째) 대박/대참사
    const burning = detectBurningSwing({
      board: ctx.board,
      recentMatches: ctx.recentMatches,
      boostSeqs: ctx.boostSeqs,
      seenKeys: st.seenKeys,
      at,
    });
    if (burning) return emitEvent(st, evId, burning, { at, bypassCooldown: !!ctx.force });

    // 5순위: 루키 맹활약
    const rookie = detectRookieCarry({ recentPlayerStats: ctx.recentPlayerStats, seenKeys: st.seenKeys, at });
    if (rookie) return emitEvent(st, evId, rookie, { at, bypassCooldown: !!ctx.force });

    return { ok: true, emitted: false, reason: "no_trigger" };
  }

  function getState(evId) {
    const st = stateOf(evId);
    return {
      lastCastAt: Number.isFinite(st.lastCastAt) ? st.lastCastAt : null,
      lastLeader: st.lastLeader,
      lastLeadRankAt: st.lastLeadRankAt,
      closingSent: st.closingSent,
      finalSent: st.finalSent,
      seenKeys: [...st.seenKeys],
      history: st.history.slice(),
    };
  }

  function loadState(evId, saved) {
    if (!saved || typeof saved !== "object") return;
    const st = stateOf(evId);
    st.lastCastAt = Number.isFinite(saved.lastCastAt) ? saved.lastCastAt : -Infinity;
    st.lastLeader = typeof saved.lastLeader === "string" && saved.lastLeader ? saved.lastLeader : null;
    st.lastLeadRankAt = Number.isFinite(saved.lastLeadRankAt) ? saved.lastLeadRankAt : null;
    st.closingSent = !!saved.closingSent;
    st.finalSent = !!saved.finalSent;
    st.seenKeys = new Set(Array.isArray(saved.seenKeys) ? saved.seenKeys.map(String) : []);
    st.history = Array.isArray(saved.history) ? saved.history.slice(-50) : [];
  }

  return { onTick, evaluate: onTick, getState, loadState };
}

module.exports = {
  COOLDOWN_MS,
  CLOSING_WINDOW_MS,
  BURNING_BIG_SCORE,
  BURNING_DISASTER_SCORE,
  ROOKIE_MIN_KILLS,
  ROOKIE_MIN_DAMAGE,
  TRIGGERS,
  isRookiePlayer,
  detectLeadChange,
  detectBurningSwing,
  detectRookieCarry,
  buildClosing15mCalc,
  buildFinalSummary,
  createCaster,
};
