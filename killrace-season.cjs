"use strict";
// ═══════════════ GmI 킬내기 — 운영 정책 · 시즌 종합지표(40/40/20) · 시즌 보상 · 벌칙 방어권 인벤토리 ═══════════════
// 소관: GmI(카지노 트랙) · q_1797135 §2-3 + q_1797137 · 외부 의존성 0.
// ⚠️ 상금 = 0원(명예/비현금 시즌 보상 전용). 상금·정산·스폰서·코인 모듈은 절대 건드리지 않는다.
// ⚠️ 개인정보 경계: 공개 응답에는 ign · discordName · 집계 수치 · 방어권 수량만 포함(discordId/실명/accountId 절대 제외).

const { SCHEDULE_OVERRIDES } = require("./killrace-auto.cjs");

const SEASON_METRICS_KEY = "killrace:season_metrics";
const PENALTY_SHIELDS_KEY = "killrace:penalty_shields";
const DEFAULT_SEASON_ID = "2026-S1";
const MIN_ELIGIBLE_PARTICIPATIONS = 5;
const MAX_SHIELDS_PER_SEASON = 1;

const SEASON_METRIC_WEIGHTS = Object.freeze({
  participations: 0.4,
  growth: 0.4,
  finalTier: 0.2,
});

// 동시 2파티 대처안 & 일정 정본 (q_1797135 §2)
const CONCURRENT_TWO_PARTY_POLICY = Object.freeze({
  version: "2026-12-12-v1",
  prizePoolKrw: 0,
  concurrentSlots: Object.freeze([
    Object.freeze({ partyId: "party-1", startHHMM: "20:00", targetPlayers: 8, voiceRoom: "킬내기-1", sheetTab: "4대4 (2팀) #1" }),
    Object.freeze({ partyId: "party-2", startHHMM: "21:00", targetPlayers: 8, voiceRoom: "킬내기-2", sheetTab: "4대4 (2팀) #2" }),
  ]),
  rules: Object.freeze([
    Object.freeze({
      id: "one_round_per_day",
      title: "1인 1일 1판 신청",
      detail: "같은 날 2번째 신청은 확정 슬롯이 아닌 식스맨 대기(sixman_wait)로만 배정",
      enforcedInSignup: true,
    }),
    Object.freeze({
      id: "party_isolation",
      title: "판별 독립 운영 및 자동 배정",
      detail: "각 판마다 별도 점수판 · 시트 탭 · 음성방(킬내기-1, 킬내기-2)을 자동 배정",
      voiceRooms: Object.freeze(["킬내기-1", "킬내기-2"]),
    }),
    Object.freeze({
      id: "auto_cancel_under_8",
      title: "8명 미만 시 시작 1시간 전 자동 취소",
      detail: "시작 60분 전 기준 8명 미만이면 자동 취소 후 신청자에게 '다른 시간 판으로 옮길래요?' 이동 버튼 발송",
      minPlayers: 8,
      cancelBeforeMin: 60,
      transferPromptLabel: "다른 시간 판으로 옮길래요?",
    }),
    Object.freeze({
      id: "auto_kkanbu_over_16",
      title: "같은 시간 16명 초과 시 깐부전 자동 묶기",
      detail: "동일 시간대 신청자가 16명을 초과하면 4:4 / 4:4 깐부전(2연합 4팀)으로 자동 편성",
      thresholdPlayers: 16,
      format: "4:4 / 4:4 깐부전",
    }),
    Object.freeze({
      id: "host_required_per_party",
      title: "판마다 진행자 1명 필수",
      detail: "점수판 운영키 보유 진행자(host)가 각 파티당 최소 1명 배정되어야 개시 가능",
      minHostsPerParty: 1,
    }),
  ]),
  scheduleOverrides: SCHEDULE_OVERRIDES,
});

// 시즌 보상 정본 (q_1797137 · 상금 0원 · 비현금 4종)
const SEASON_REWARDS = Object.freeze([
  Object.freeze({
    id: "replay_feedback",
    name: "리플 피드백권",
    description: "자기 판 리플 1판 피드백",
    consumable: true,
    maxPerSeason: null,
  }),
  Object.freeze({
    id: "penalty_shield",
    name: "킬내기 벌칙 방어권",
    description: "다음 킬내기 벌칙 1회 면제 · 사용 시 소멸 · 한 시즌 최대 1장 · 유비서 개수 관리",
    consumable: true,
    maxPerSeason: MAX_SHIELDS_PER_SEASON,
    managedBy: "유비서",
  }),
  Object.freeze({
    id: "season_title_role",
    name: "시즌 칭호 역할",
    description: "디스코드 시즌 전용 칭호 역할 부여",
    consumable: false,
    maxPerSeason: 1,
  }),
  Object.freeze({
    id: "sponsor_raffle_ticket",
    name: "협찬품 추첨권",
    description: "시즌 협찬품 추첨 응모권",
    consumable: true,
    maxPerSeason: null,
  }),
]);

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// 시즌 성장 지표 계산: 시즌 첫 3판 평균 → 마지막 3판 평균 (개인 킬 & 딜 변화량)
function computeGrowthMetric(matchSeries) {
  const list = Array.isArray(matchSeries) ? matchSeries : [];
  const totalGames = list.length;
  if (totalGames < 4) {
    return {
      sample: "insufficient",
      windowSize: 0,
      firstAvgKills: null,
      lastAvgKills: null,
      firstAvgDmg: null,
      lastAvgDmg: null,
      firstAvgScore: null,
      lastAvgScore: null,
      killsDelta: 0,
      dmgDelta: 0,
      scoreDelta: 0,
      growthScore: 50,
    };
  }
  const win = totalGames >= 6 ? 3 : Math.floor(totalGames / 2);
  const firstSlice = list.slice(0, win);
  const lastSlice = list.slice(totalGames - win);
  const avg = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0) / arr.length;

  const firstAvgKills = round2(avg(firstSlice, (m) => Number(m.kills) || 0));
  const lastAvgKills = round2(avg(lastSlice, (m) => Number(m.kills) || 0));
  const firstAvgDmg = Math.round(avg(firstSlice, (m) => Number(m.damage) || 0));
  const lastAvgDmg = Math.round(avg(lastSlice, (m) => Number(m.damage) || 0));
  const firstAvgScore = round2(firstAvgKills + firstAvgDmg / 100);
  const lastAvgScore = round2(lastAvgKills + lastAvgDmg / 100);
  const killsDelta = round2(lastAvgKills - firstAvgKills);
  const dmgDelta = lastAvgDmg - firstAvgDmg;
  const scoreDelta = round2(lastAvgScore - firstAvgScore);
  // 0~100 정규화: scoreDelta 0 -> 50점, +2.5점 성장 -> 100점, -2.5점 하락 -> 0점
  const growthScore = round2(clamp(50 + scoreDelta * 20, 0, 100));

  return {
    sample: totalGames >= 6 ? "full_3v3" : "partial",
    windowSize: win,
    firstAvgKills,
    lastAvgKills,
    firstAvgDmg,
    lastAvgDmg,
    firstAvgScore,
    lastAvgScore,
    killsDelta,
    dmgDelta,
    scoreDelta,
    growthScore,
  };
}

// 시즌 종합지표(참여 40% · 성장 40% · 최종 티어 20%) 순수 계산기
function computeSeasonMetrics({
  seasonId = DEFAULT_SEASON_ID,
  tierRows = [],
  careerPlayers = [],
  events = [],
  minEligibleParticipations = MIN_ELIGIBLE_PARTICIPATIONS,
  updatedAt = new Date().toISOString(),
} = {}) {
  const careerByIgn = new Map();
  for (const cp of Array.isArray(careerPlayers) ? careerPlayers : []) {
    if (!cp || !cp.ign) continue;
    const low = String(cp.ign).trim().toLowerCase();
    careerByIgn.set(low, cp);
    for (const a of Array.isArray(cp.aka) ? cp.aka : []) {
      const aLow = String(a || "").trim().toLowerCase();
      if (aLow && !careerByIgn.has(aLow)) careerByIgn.set(aLow, cp);
    }
  }

  const activeRows = (Array.isArray(tierRows) ? tierRows : []).filter((r) => r && (Number(r.games) || 0) > 0);
  const rawEntries = activeRows.map((r) => {
    const low = String(r.ign || "").trim().toLowerCase();
    const cp = careerByIgn.get(low) || null;
    const evList = cp && Array.isArray(cp.events) && cp.events.length
      ? cp.events
      : (Array.isArray(r.events) ? r.events : []);
    const participations = Math.max(evList.length, r.games > 0 ? 1 : 0);
    const matchSeries = cp && Array.isArray(cp.matchSeries)
      ? cp.matchSeries
      : (Array.isArray(r.matchSeries) ? r.matchSeries : []);
    const growth = computeGrowthMetric(matchSeries);
    const finalTier = r.tier != null && Number.isFinite(Number(r.tier)) ? Number(r.tier) : null;
    const finalTierScore = finalTier != null ? round2(((10 - clamp(finalTier, 1, 9)) / 9) * 100) : 0;

    return {
      ign: String(r.ign || ""),
      discordName: r.discordName || r.nick || null,
      games: Number(r.games) || 0,
      participations,
      events: evList,
      eligible: participations >= minEligibleParticipations,
      finalTier,
      tierLabel: r.tierLabel || null,
      provisional: !!r.provisional,
      avgDmg: Number(r.avgDmg) || 0,
      killsPerGame: Number(r.killsPerGame) || 0,
      growth,
      finalTierScore,
    };
  });

  const maxPart = Math.max(minEligibleParticipations, ...rawEntries.map((e) => e.participations), 1);
  const players = rawEntries.map((e) => {
    const participationScore = round2(clamp((e.participations / maxPart) * 100, 0, 100));
    const compositeScore = round2(
      SEASON_METRIC_WEIGHTS.participations * participationScore +
      SEASON_METRIC_WEIGHTS.growth * e.growth.growthScore +
      SEASON_METRIC_WEIGHTS.finalTier * e.finalTierScore
    );
    return {
      ign: e.ign,
      discordName: e.discordName,
      games: e.games,
      participations: e.participations,
      events: e.events,
      eligible: e.eligible,
      finalTier: e.finalTier,
      tierLabel: e.tierLabel,
      provisional: e.provisional,
      avgDmg: e.avgDmg,
      killsPerGame: e.killsPerGame,
      participationScore,
      growth: e.growth,
      growthScore: e.growth.growthScore,
      finalTierScore: e.finalTierScore,
      compositeScore,
    };
  });

  players.sort(
    (a, b) =>
      (a.eligible === b.eligible ? 0 : a.eligible ? -1 : 1) ||
      b.compositeScore - a.compositeScore ||
      b.participations - a.participations ||
      b.games - a.games ||
      a.ign.localeCompare(b.ign)
  );
  players.forEach((p, idx) => { p.rank = idx + 1; });

  return {
    ok: true,
    seasonId,
    prizePoolKrw: 0,
    weights: SEASON_METRIC_WEIGHTS,
    minEligibleParticipations,
    events: Array.isArray(events) ? events : [],
    totalPlayers: players.length,
    eligibleCount: players.filter((p) => p.eligible).length,
    players,
    updatedAt,
  };
}

// ═══════════════ 벌칙 방어권 인벤토리 순수 상태 전이 ═══════════════
function normShieldState(raw) {
  const v = raw && typeof raw === "object" ? raw : {};
  const records = v.records && typeof v.records === "object" && !Array.isArray(v.records) ? { ...v.records } : {};
  return { v: 1, updatedAt: v.updatedAt || null, records };
}

function shieldKeyOf(seasonId, ign) {
  return `${String(seasonId || DEFAULT_SEASON_ID).trim()}|${String(ign || "").trim().toLowerCase()}`;
}

function grantShieldInState(state, { ign, discordName = null, seasonId = DEFAULT_SEASON_ID, grantedBy = "admin", reason = "시즌 보상", nowIso = new Date().toISOString() } = {}) {
  const cleanIgn = String(ign || "").trim();
  if (!cleanIgn || cleanIgn.length > 40) return { ok: false, status: 400, code: "bad_ign" };
  const sId = String(seasonId || DEFAULT_SEASON_ID).trim() || DEFAULT_SEASON_ID;
  const st = normShieldState(state);
  const key = shieldKeyOf(sId, cleanIgn);
  const existing = st.records[key];
  if (existing) {
    return {
      ok: true,
      idempotent: true,
      alreadyGranted: true,
      maxPerSeason: MAX_SHIELDS_PER_SEASON,
      record: existing,
      state: st,
    };
  }
  const record = {
    key,
    seasonId: sId,
    ign: cleanIgn,
    discordName: discordName ? String(discordName).trim().slice(0, 40) : null,
    status: "active",
    activeCount: 1,
    grantedCount: 1,
    usedCount: 0,
    grantedAt: nowIso,
    grantedBy: String(grantedBy || "admin").slice(0, 40),
    reason: String(reason || "시즌 보상").slice(0, 80),
    usedAt: null,
    usedEventId: null,
    usedBy: null,
  };
  st.records[key] = record;
  st.updatedAt = nowIso;
  return {
    ok: true,
    idempotent: false,
    alreadyGranted: false,
    maxPerSeason: MAX_SHIELDS_PER_SEASON,
    record,
    state: st,
  };
}

function useShieldInState(state, { ign, seasonId = DEFAULT_SEASON_ID, eventId = null, usedBy = "admin", nowIso = new Date().toISOString() } = {}) {
  const cleanIgn = String(ign || "").trim();
  if (!cleanIgn || cleanIgn.length > 40) return { ok: false, status: 400, code: "bad_ign" };
  const sId = String(seasonId || DEFAULT_SEASON_ID).trim() || DEFAULT_SEASON_ID;
  const st = normShieldState(state);
  const key = shieldKeyOf(sId, cleanIgn);
  const existing = st.records[key];
  if (!existing) {
    return { ok: false, status: 404, code: "no_active_shield" };
  }
  if (existing.status === "used" || Number(existing.activeCount) <= 0) {
    return {
      ok: false,
      status: 409,
      code: "already_used",
      usedAt: existing.usedAt,
      usedEventId: existing.usedEventId,
    };
  }
  const updated = {
    ...existing,
    status: "used",
    activeCount: 0,
    usedCount: (Number(existing.usedCount) || 0) + 1,
    usedAt: nowIso,
    usedEventId: eventId != null && String(eventId).trim() !== "" ? (Number.isFinite(Number(eventId)) ? Number(eventId) : String(eventId).trim()) : null,
    usedBy: String(usedBy || "admin").slice(0, 40),
  };
  st.records[key] = updated;
  st.updatedAt = nowIso;
  return { ok: true, record: updated, state: st };
}

function sanitizeShieldRecord(rec, isAdminView = false) {
  if (!rec || typeof rec !== "object") return null;
  const base = {
    seasonId: rec.seasonId || DEFAULT_SEASON_ID,
    ign: String(rec.ign || ""),
    discordName: rec.discordName || null,
    status: rec.status === "used" ? "used" : "active",
    activeCount: Number(rec.activeCount) || 0,
    grantedCount: Number(rec.grantedCount) || 0,
    usedCount: Number(rec.usedCount) || 0,
  };
  if (isAdminView) {
    return {
      ...base,
      grantedAt: rec.grantedAt || null,
      grantedBy: rec.grantedBy || null,
      reason: rec.reason || null,
      usedAt: rec.usedAt || null,
      usedEventId: rec.usedEventId ?? null,
      usedBy: rec.usedBy || null,
    };
  }
  return base;
}

// ═══════════════ HTTP 라우트 팩토리 ═══════════════
function createSeason({
  sbSelect = null,
  sbUpsert = null,
  tiersApi = null,
  isAdmin = null,
  seasonId = DEFAULT_SEASON_ID,
  now = () => Date.now(),
  log = console,
} = {}) {
  let shieldChain = Promise.resolve();
  const serial = (fn) => {
    const run = shieldChain.then(fn, fn);
    shieldChain = run.catch(() => {});
    return run;
  };

  async function readOpsStrict(key) {
    if (typeof sbSelect !== "function") return null;
    const rows = await sbSelect("ops_state", `select=value,updated_at&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows && rows.length ? rows[0].value : null;
  }

  async function readOps(key) {
    try {
      return await readOpsStrict(key);
    } catch (_) {
      return null;
    }
  }

  async function writeOps(key, value) {
    if (typeof sbUpsert !== "function") return false;
    await sbUpsert("ops_state", { key, value, updated_at: new Date(now()).toISOString() }, "key");
    return true;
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

  async function accumulateSeasonMetrics({ rows = null, careerPlayers = null, events = null, updatedAt = null, persist = true } = {}) {
    let tierRows = rows;
    let cPlayers = careerPlayers;
    let evs = events;
    let stamp = updatedAt || new Date(now()).toISOString();
    if (!Array.isArray(tierRows) && tiersApi && typeof tiersApi.readTable === "function") {
      const t = await tiersApi.readTable({ season: "current" });
      tierRows = t && Array.isArray(t.pub) ? t.pub : [];
      cPlayers = t && Array.isArray(t._careerPlayers) ? t._careerPlayers : [];
      evs = t && Array.isArray(t.events) ? t.events : [];
      stamp = (t && t.updatedAt) || stamp;
    }
    const metrics = computeSeasonMetrics({
      seasonId,
      tierRows: tierRows || [],
      careerPlayers: cPlayers || [],
      events: evs || [],
      updatedAt: stamp,
    });
    const persisted = persist ? await writeOps(SEASON_METRICS_KEY, metrics) : false;
    return { ...metrics, persisted };
  }

  function getOpsPolicy(_req, res) {
    return res.json({
      ok: true,
      policy: CONCURRENT_TWO_PARTY_POLICY,
      updatedAt: new Date(now()).toISOString(),
    });
  }

  async function getSeasonMetrics(req, res) {
    try {
      const fresh = req.query && (req.query.refresh === "1" || req.query.refresh === "true");
      if (fresh) {
        if (!requireAdmin(req, res)) return;
        const computed = await accumulateSeasonMetrics({ persist: true });
        return res.json({ ...computed, source: "admin_refreshed" });
      }
      const stored = await readOps(SEASON_METRICS_KEY);
      if (stored && Array.isArray(stored.players)) {
        return res.json({ ...stored, source: "persisted" });
      }
      // 비인증 GET 경로에서는 절대 ops_state 에 쓰지 않는다 (읽기 전용 메모리 계산만 반환)
      const computed = await accumulateSeasonMetrics({ persist: false });
      return res.json({ ...computed, source: "live_computed_readonly" });
    } catch (e) {
      log.warn("[killrace-season] metrics failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  function getSeasonRewards(_req, res) {
    return res.json({
      ok: true,
      seasonId,
      prizePoolKrw: 0,
      minEligibleParticipations: MIN_ELIGIBLE_PARTICIPATIONS,
      weights: SEASON_METRIC_WEIGHTS,
      rewards: SEASON_REWARDS,
      penaltyShieldRules: {
        maxPerSeason: MAX_SHIELDS_PER_SEASON,
        consumable: true,
        managedBy: "유비서",
        summary: "다음 킬내기 벌칙 1회 면제 · 사용 시 소멸 · 한 시즌 최대 1장",
      },
      updatedAt: new Date(now()).toISOString(),
    });
  }

  async function getPenaltyShields(req, res) {
    try {
      const adminView = typeof isAdmin === "function" && isAdmin(req);
      const filterSeason = req.query && req.query.season ? String(req.query.season).trim() : null;
      const filterIgn = req.query && req.query.ign ? String(req.query.ign).trim().toLowerCase() : null;
      const st = normShieldState(await readOps(PENALTY_SHIELDS_KEY));
      const all = Object.values(st.records)
        .filter((r) => (!filterSeason || r.seasonId === filterSeason) && (!filterIgn || String(r.ign || "").toLowerCase() === filterIgn))
        .map((r) => sanitizeShieldRecord(r, adminView))
        .filter(Boolean)
        .sort((a, b) => String(a.seasonId).localeCompare(String(b.seasonId)) || String(a.ign).localeCompare(String(b.ign)));
      const activeTotal = all.reduce((s, r) => s + (Number(r.activeCount) || 0), 0);
      const usedTotal = all.reduce((s, r) => s + (Number(r.usedCount) || 0), 0);
      return res.json({
        ok: true,
        seasonId: filterSeason || seasonId,
        maxPerSeason: MAX_SHIELDS_PER_SEASON,
        count: all.length,
        activeTotal,
        usedTotal,
        list: all,
        updatedAt: st.updatedAt,
      });
    } catch (e) {
      log.warn("[killrace-season] getPenaltyShields failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  async function postGrantShield(req, res) {
    if (!requireAdmin(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const out = await serial(async () => {
        let rawState;
        try {
          rawState = await readOpsStrict(PENALTY_SHIELDS_KEY);
        } catch (dbErr) {
          throw Object.assign(new Error("storage_read_failed"), { status: 503, code: "storage_unavailable", cause: dbErr });
        }
        const cur = normShieldState(rawState);
        const resGrant = grantShieldInState(cur, {
          ign: b.ign || b.steamName || b.pubgName,
          discordName: b.discordName || null,
          seasonId: b.seasonId || b.season || seasonId,
          grantedBy: b.grantedBy || "admin",
          reason: b.reason || "시즌 보상",
          nowIso: new Date(now()).toISOString(),
        });
        if (!resGrant.ok) return resGrant;
        if (!resGrant.idempotent) {
          await writeOps(PENALTY_SHIELDS_KEY, resGrant.state);
        }
        return resGrant;
      });
      if (!out.ok) return res.status(out.status || 400).json({ error: { code: out.code } });
      return res.json({
        ok: true,
        idempotent: out.idempotent,
        alreadyGranted: out.alreadyGranted,
        maxPerSeason: out.maxPerSeason,
        record: sanitizeShieldRecord(out.record, true),
      });
    } catch (e) {
      log.warn("[killrace-season] grantShield failed", String((e && e.message) || e).slice(0, 80));
      const status = Number(e && e.status) === 503 ? 503 : 500;
      const code = status === 503 ? "storage_unavailable" : "error";
      return res.status(status).json({ error: { code } });
    }
  }

  async function postUseShield(req, res) {
    if (!requireAdmin(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const out = await serial(async () => {
        let rawState;
        try {
          rawState = await readOpsStrict(PENALTY_SHIELDS_KEY);
        } catch (dbErr) {
          throw Object.assign(new Error("storage_read_failed"), { status: 503, code: "storage_unavailable", cause: dbErr });
        }
        const cur = normShieldState(rawState);
        const resUse = useShieldInState(cur, {
          ign: b.ign || b.steamName || b.pubgName,
          seasonId: b.seasonId || b.season || seasonId,
          eventId: b.eventId ?? b.usedEventId ?? null,
          usedBy: b.usedBy || "admin",
          nowIso: new Date(now()).toISOString(),
        });
        if (!resUse.ok) return resUse;
        await writeOps(PENALTY_SHIELDS_KEY, resUse.state);
        return resUse;
      });
      if (!out.ok) {
        return res.status(out.status || 400).json({
          error: {
            code: out.code,
            ...(out.usedAt ? { usedAt: out.usedAt } : {}),
            ...(out.usedEventId != null ? { usedEventId: out.usedEventId } : {}),
          },
        });
      }
      return res.json({
        ok: true,
        record: sanitizeShieldRecord(out.record, true),
      });
    } catch (e) {
      log.warn("[killrace-season] useShield failed", String((e && e.message) || e).slice(0, 80));
      const status = Number(e && e.status) === 503 ? 503 : 500;
      const code = status === 503 ? "storage_unavailable" : "error";
      return res.status(status).json({ error: { code } });
    }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/ops-policy", ...mw, getOpsPolicy);
    app.get("/api/killrace/season/metrics", ...mw, getSeasonMetrics);
    app.get("/api/killrace/season/rewards", ...mw, getSeasonRewards);
    app.get("/api/killrace/penalty-shields", ...mw, getPenaltyShields);
    app.post("/api/killrace/penalty-shields/grant", ...mw, postGrantShield);
    app.post("/api/killrace/penalty-shields/use", ...mw, postUseShield);
  }

  return {
    mount,
    accumulateSeasonMetrics,
    getOpsPolicy,
    getSeasonMetrics,
    getSeasonRewards,
    getPenaltyShields,
    postGrantShield,
    postUseShield,
  };
}

module.exports = {
  SEASON_METRICS_KEY,
  PENALTY_SHIELDS_KEY,
  DEFAULT_SEASON_ID,
  MIN_ELIGIBLE_PARTICIPATIONS,
  MAX_SHIELDS_PER_SEASON,
  SEASON_METRIC_WEIGHTS,
  CONCURRENT_TWO_PARTY_POLICY,
  SEASON_REWARDS,
  computeGrowthMetric,
  computeSeasonMetrics,
  grantShieldInState,
  useShieldInState,
  sanitizeShieldRecord,
  createSeason,
};
