"use strict";
// 킬내기 개인 누적 지표(docs/killrace-api.md §1.11 · 소관 GmI · 카지노 트랙 휴면 중 MRIacademy 대행) — 사람을 닉이 아니라 계정으로 센다.
// 닉을 바꿔도 같은 계정이면 한 사람으로 이어진다. 바깥에는 계정 번호 대신 불투명 키(key)만 낸다 — SESSION_SECRET 에서 이 용도로만 뽑은
// 키로 만든 단방향 HMAC 이라 키에서 계정 번호를 되찾을 수 없다(포털 불투명 id · 이어 읽기 표지와 다른 키).
// 재료 = event_match_players(§66 · 판 × 선수) + event_matches(인정 판인지: seq is not null and not leave_flag · 늦은 부활 −10 판 아님 · §1.14). 점수 계산식은 쓰지 않는다.
// 지표: 누적 판 수 · 킬 · 딜 · 사망 · 판당 킬 · 판당 딜 · 팀 내 킬 1등 횟수(그 판 팀에서 킬이 가장 많았던 판 · 공동 포함 · 0킬 판은 안 센다).
// 10판 미만은 sample "low"(표본 부족) — §1.3 팀장 추천이 이 표시를 본다.
const crypto = require("crypto");
const { humanRows } = require("./killrace-detail.cjs");   // §1.24 봇 킬 · 딜 빼기(2회부터 소급 · 저장된 bot_kills · bot_dmg 칸)
const killraceTier = require("./killrace-tier.cjs");      // Phase 1A 7단계 티어 사다리 & 승급 감지 연동
const { loadEffectiveMerge } = require("./killrace-identity.cjs");

const MIN_GAMES = 10;
const OFFICIAL_SINCE_EVENT_ID = 10;   // 공식 시즌 시작 회차 정본(9회 약식 GmI 킬내기 = event_defs.id 10 · 1~9는 베타/지난 시즌)
const SEASONS = new Set(["current", "archive", "official", "beta", "all"]);
const EXCLUDED_MATCHES_KEY = "killrace:excluded_matches";
const PAGE = 1000;                    // PostgREST 한 번에 1000줄 — 넘으면 offset 으로 이어 읽는다
const MAX_PAGES = 50;                 // 5만 줄에서 멈춘다(회차 300개쯤) · 넘치면 로그 한 줄
const CACHE_MS = 60e3;
const MAX_EVENTS = 50;

// ?events=2,3,4 — 비었으면 전부. 숫자 아닌 것 · 너무 많으면 거절
function eventsParam(q) {
  const raw = q == null ? "" : String(q).trim();
  if (!raw) return { ok: true, ids: null };
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > MAX_EVENTS || parts.some((s) => !/^\d{1,6}$/.test(s))) return { ok: false };
  return { ok: true, ids: [...new Set(parts.map(Number))].sort((a, b) => a - b) };
}

// ?season=official|beta|all — 미지정/빈 문자열은 "all"(기존과 100% 동일 · 하위호환)
function seasonParam(q) {
  const raw = q == null ? "" : String(q).trim().toLowerCase();
  if (!raw) return { ok: true, mode: "all" };
  if (!SEASONS.has(raw)) return { ok: false };
  return { ok: true, mode: raw };
}

function seasonMatches(eventId, mode) {
  const id = Number(eventId);
  if (mode === "official" || mode === "current") return id >= OFFICIAL_SINCE_EVENT_ID;
  if (mode === "beta" || mode === "archive") return id < OFFICIAL_SINCE_EVENT_ID;
  return true;
}

function keyMaker(secret) {
  const k = crypto.createHash("sha256").update(`mri-killrace-career:v1:${secret}`).digest();
  return (accountId) => crypto.createHmac("sha256", k).update(String(accountId)).digest("base64url").slice(0, 16);
}

const round = (n, d) => { const f = 10 ** d; return Math.round(n * f) / f; };

// 늦은 블루칩 부활(§1.14)로 −10 이 된 판도 이탈 판처럼 뺀다 — killrace.cjs reviveOutOf 와 같은 식(flags.revive 만 읽는다)
const reviveOut = (rv) => !!(rv && rv.state === "late" && rv.rule === "penalty");

// 개인 기록에서 뺄 회차(§1.38.2 · 오너 10/16 「이번 건 테스트라 개인 스텟에 포함은 안 시킬거야」) — ops_state 'killrace:stats_exclude' = { events: [8] } 또는 [8].
// 커리어 · 리더보드(→ 내 순위 · 선수 판수)가 같은 목록을 쓴다. 회차 점수판 · 상금은 그대로다
const STATS_EXCLUDE_KEY = "killrace:stats_exclude";
function statsExcludeOf(value) {
  const arr = Array.isArray(value) ? value : value && typeof value === "object" && Array.isArray(value.events) ? value.events : [];
  return new Set(arr.map(Number).filter((n) => Number.isInteger(n) && n > 0));
}

// 비파괴 판별 제외 목록(ops_state 'killrace:excluded_matches') → Set<"eventId|teamName|matchId"> 및 Set<matchId>
function excludedMatchesOf(value) {
  const keys = new Set();
  const matchIds = new Set();
  const arr = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray(value.matches)
      ? value.matches
      : [];
  for (const item of arr) {
    if (!item || typeof item !== "object" || item.excluded === false) continue;
    const mid = item.matchId != null ? String(item.matchId).trim() : (item.match_id != null ? String(item.match_id).trim() : "");
    if (!mid) continue;
    const ev = item.eventId ?? item.event_id;
    const team = item.teamName ?? item.team_name;
    if (ev != null && team != null && String(team).trim()) {
      keys.add(`${Number(ev)}|${String(team).trim()}|${mid}`);
    } else {
      matchIds.add(mid);
    }
  }
  return { keys, matchIds };
}

// 같은 사람 합치기(§1.29 · killrace:people merge = { 옛 계정: 기준 계정 }) — 계정 → 사슬 끝(본계). 고리가 있으면 거기서 멈춘다
function mergeRootOf(merge) {
  const m = merge && typeof merge === "object" ? merge : {};
  const memo = new Map();
  return (acc) => {
    if (memo.has(acc)) return memo.get(acc);
    let cur = acc; const seen = new Set([cur]);
    while (typeof m[cur] === "string" && m[cur] && !seen.has(m[cur])) { cur = m[cur]; seen.add(cur); }
    memo.set(acc, cur);
    return cur;
  };
}

// rows = event_match_players 줄 · matches = event_matches 줄(event_id · team_name · match_id · seq · leave_flag · revive = flags->revive · damage_sum? · win_place? · excluded?)
function buildCareer({ rows, matches, keyOf, merge = null, minGames = MIN_GAMES, exclude = null, excludedMatches = null }) {
  const rootOf = mergeRootOf(merge);                // 부계 · 옛 계정 줄은 본계 한 사람으로 센다(주간 리더보드와 같은 묶기 · 사슬 끝까지)
  const skip = exclude instanceof Set ? exclude : new Set();
  const exKeys = excludedMatches instanceof Set
    ? excludedMatches
    : (excludedMatches && excludedMatches.keys instanceof Set ? excludedMatches.keys : new Set());
  const exMids = excludedMatches && excludedMatches.matchIds instanceof Set ? excludedMatches.matchIds : new Set();

  const matchMetaByKey = new Map();
  const teamMatchesByGroup = new Map();
  for (const m of matches || []) {
    if (!m || m.seq == null || m.leave_flag || reviveOut(m.revive) || m.excluded === true) continue;
    const evId = Number(m.event_id);
    if (skip.has(evId)) continue;
    const g = `${m.event_id}|${m.team_name}|${m.match_id}`;
    if (exKeys.has(g) || exMids.has(String(m.match_id || ""))) continue;
    matchMetaByKey.set(g, m);
    const tg = `${m.event_id}|${m.team_name}`;
    if (!teamMatchesByGroup.has(tg)) teamMatchesByGroup.set(tg, []);
    teamMatchesByGroup.get(tg).push({ g, seq: Number(m.seq) || 0, at: Date.parse(m.created_at) || 0, winPlace: Number(m.win_place) || null });
  }

  // 팀별 연승(치킨 연속) 보너스 계산 — 같은 회차 · 같은 팀 seq 순으로 2연승 이상 시 판당 0.5*(streak-1)
  const streakBonusByGame = new Map();
  for (const arr of teamMatchesByGroup.values()) {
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

  const counted = new Set(matchMetaByKey.keys());
  const games = new Map();                       // 판(회차|팀|매치) → 그 판 우리 팀 선수 줄
  const pending = new Map();                     // 계정 → 봇 몫을 기다리는 판 수(§1.24 · 그 판은 공식 값을 잠정으로 센다)
  for (const r of rows || []) {
    const g = `${r.event_id}|${r.team_name}|${r.match_id}`;
    if (!counted.has(g) || !r.account_id) continue;
    if (r.pendingBot) pending.set(rootOf(r.account_id), (pending.get(rootOf(r.account_id)) || 0) + 1);
    if (!games.has(g)) games.set(g, []);
    games.get(g).push(r);
  }
  const people = new Map();
  for (const [g, list] of games.entries()) {
    const top = Math.max(0, ...list.map((r) => Number(r.kills) || 0));
    const meta = matchMetaByKey.get(g) || {};
    // 봇 딜 제외된 선수 딜 합을 우선 팀 딜로 사용 (행이 없는 경우만 damage_sum 폴백)
    const humanTeamDmg = list.reduce((s, r) => s + Math.max(0, Number(r.damage) || 0), 0);
    const teamSize = Math.max(1, list.length);
    const isChicken = Number(meta.win_place) === 1 ? 1 : 0;
    const streakBonus = streakBonusByGame.get(g) || 0;
    for (const r of list) {
      const who = rootOf(r.account_id);
      if (!people.has(who)) {
        people.set(who, {
          games: 0, kills: 0, damage: 0, deaths: 0, teamTop: 0,
          teamDamage: 0, teamSizeSum: 0, teamChickens: 0, teamWinStreakBonus: 0,
          matchSeries: [],
          events: new Set(), ign: "", at: -Infinity, ownIgn: "", ownAt: -Infinity, accs: new Set(), igns: new Set(),
        });
      }
      const p = people.get(who);
      p.accs.add(r.account_id);
      if (r.ign) p.igns.add(String(r.ign));
      const kills = Number(r.kills) || 0;
      const dmg = Number(r.damage) || 0;
      p.games += 1; p.kills += kills; p.damage += dmg;
      p.teamDamage += humanTeamDmg;
      p.teamSizeSum += teamSize;
      p.teamChickens += isChicken;
      p.teamWinStreakBonus += streakBonus;
      if (r.dead) p.deaths += 1;
      if (top > 0 && kills === top) p.teamTop += 1;
      p.events.add(Number(r.event_id));
      const at = Date.parse(r.started_at);
      p.matchSeries.push({
        eventId: Number(r.event_id),
        startedAt: r.started_at || meta.created_at || null,
        atMs: Number.isFinite(at) ? at : (Date.parse(meta.created_at) || 0),
        kills,
        damage: Math.round(dmg),
        personalScore: round(kills + dmg / 100, 2),
      });
      if (Number.isFinite(at) && at >= p.at && r.ign) { p.at = at; p.ign = r.ign; }   // 닉은 가장 최근 판 것(바뀐 닉이 이어진다)
      else if (!p.ign && r.ign) p.ign = r.ign;
      if (r.account_id === who && r.ign) {                                            // 본계 계정 줄만 따로 — 대표 닉은 본계 닉(합치기 방향 부계 → 본계)
        if (Number.isFinite(at) && at >= p.ownAt) { p.ownAt = at; p.ownIgn = r.ign; }
        else if (!p.ownIgn) p.ownIgn = r.ign;
      }
    }
  }
  // 대표 닉 = 본계 계정의 가장 최근 닉 · 본계 줄이 없을 때만 전체에서 가장 최근 닉(리더보드 §1.18 과 같은 규칙 · 10/11 지휘)
  for (const p of people.values()) if (p.ownIgn) p.ign = p.ownIgn;
  const out = [...people.entries()].map(([acc, p]) => {
    const sortedSeries = p.matchSeries
      .slice()
      .sort((a, b) => a.atMs - b.atMs || a.eventId - b.eventId)
      .map(({ eventId, startedAt, kills, damage, personalScore }) => ({ eventId, startedAt, kills, damage, personalScore }));
    return {
      key: keyOf(acc), ign: p.ign, games: p.games, kills: p.kills, damage: Math.floor(p.damage), deaths: p.deaths,
      killsPerGame: round(p.kills / p.games, 2), damagePerGame: Math.round(p.damage / p.games), teamTopKills: p.teamTop,
      teamDamage: Math.floor(p.teamDamage),
      teamDamagePerGame: Math.round(p.teamDamage / p.games),
      teamSizeAvg: round(p.teamSizeSum / p.games, 2),
      teamChickens: p.teamChickens,
      teamChickenRate: round(p.teamChickens / p.games, 4),
      teamWinStreakBonus: round(p.teamWinStreakBonus, 2),
      teamWinStreakPerGame: round(p.teamWinStreakBonus / p.games, 3),
      matchSeries: sortedSeries,
      events: [...p.events].sort((a, b) => a - b), sample: p.games >= minGames ? "ok" : "low",
      accounts: p.accs.size,                                                                 // 합친 계정 수(1 = 합친 것 없음)
      aka: [...p.igns].filter((n) => n !== p.ign).sort((a, b) => a.localeCompare(b)),        // 같은 사람의 다른 닉(부계 · 옛 닉) — 어느 닉으로 찾아도 이 줄
      ...(pending.get(acc) ? { pendingGames: pending.get(acc) } : {}),
    };
  });
  // 표본이 충분한 사람 먼저 · 판당 킬 · 판당 딜 · 판 수 · 닉 순(같은 값이면 늘 같은 순서)
  out.sort((a, b) => (a.sample === b.sample ? 0 : a.sample === "ok" ? -1 : 1) || b.killsPerGame - a.killsPerGame
    || b.damagePerGame - a.damagePerGame || b.games - a.games || String(a.ign).localeCompare(String(b.ign)) || (a.key < b.key ? -1 : 1));
  return out;
}

// deps: sbSelect · secret(SESSION_SECRET) · now · log
function createCareer(deps) {
  const { sbSelect } = deps;
  const now = deps.now || Date.now;
  const log = deps.log || console;
  let secret = deps.secret;
  if (!secret) {                                  // CI · 로컬(env 0개) — 프로세스마다 바뀌는 키(키가 재기동마다 바뀐다는 뜻 · 운영은 SESSION_SECRET 이 있다)
    secret = crypto.randomBytes(32).toString("hex");
    log.warn("[killrace-career] SESSION_SECRET 없음 — 이번 실행 동안만 쓰는 키로 만든다");
  }
  const keyOf = keyMaker(secret);
  const cache = new Map();

  async function readAll(table, query) {
    const out = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const got = await sbSelect(table, `${query}&limit=${PAGE}&offset=${page * PAGE}`);
      out.push(...got);
      if (got.length < PAGE) return out;
    }
    log.warn(`[killrace-career] ${table} ${MAX_PAGES * PAGE}줄에서 멈췄어요`);
    return out;
  }

  async function career(ids, opts = {}) {
    const mode = opts && SEASONS.has(opts.season) ? opts.season : "all";
    const effIds = ids ? ids.filter((id) => seasonMatches(id, mode)) : null;
    if (effIds && !effIds.length) {
      return {
        season: mode,
        officialSinceEventId: OFFICIAL_SINCE_EVENT_ID,
        events: [],
        minGames: MIN_GAMES,
        players: [],
        updatedAt: new Date(now()).toISOString(),
      };
    }
    let f = "";
    if (effIds) f = `&event_id=in.(${effIds.join(",")})`;
    else if (mode === "official" || mode === "current") f = `&event_id=gte.${OFFICIAL_SINCE_EVENT_ID}`;
    else if (mode === "beta" || mode === "archive") f = `&event_id=lt.${OFFICIAL_SINCE_EVENT_ID}`;

    const [rawAll, matchesAll, people, ex, exMatchesRow] = await Promise.all([
      readAll("event_match_players", `select=event_id,team_name,match_id,account_id,ign,kills,damage,bot_kills,bot_dmg,dead,started_at${f}&order=event_id.asc,team_name.asc,match_id.asc,account_id.asc`),
      readAll("event_matches", `select=event_id,team_name,match_id,seq,leave_flag,damage_sum,win_place,created_at,revive:flags->revive${f}&order=event_id.asc,team_name.asc,match_id.asc`),
      sbSelect("ops_state", "select=value&key=eq.killrace%3Apeople&limit=1").catch(() => []),
      sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(STATS_EXCLUDE_KEY)}&limit=1`).catch(() => []),
      sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(EXCLUDED_MATCHES_KEY)}&limit=1`).catch(() => []),
    ]);
    const raw = mode === "all" ? rawAll : rawAll.filter((r) => seasonMatches(r.event_id, mode));
    const matches = mode === "all" ? matchesAll : matchesAll.filter((m) => seasonMatches(m.event_id, mode));
    const rows = humanRows(raw);
    const v = people && people[0] && people[0].value;
    const { merge } = await loadEffectiveMerge(sbSelect, (v && v.merge) || {});
    const exclude = statsExcludeOf(ex && ex[0] && ex[0].value);
    const excludedMatches = excludedMatchesOf(exMatchesRow && exMatchesRow[0] && exMatchesRow[0].value);
    const players = buildCareer({ rows, matches, keyOf, merge, exclude, excludedMatches });
    const evs = (effIds || [...new Set(rows.map((r) => Number(r.event_id)))].sort((a, b) => a - b)).filter((id) => !exclude.has(id));
    return {
      season: mode,
      officialSinceEventId: OFFICIAL_SINCE_EVENT_ID,
      events: evs,
      minGames: MIN_GAMES,
      players,
      updatedAt: new Date(now()).toISOString(),
    };
  }

  async function get(req, res) {
    try {
      const p = eventsParam(req.query && req.query.events);
      if (!p.ok) return res.status(400).json({ error: { code: "bad_events" } });
      const sp = seasonParam(req.query && req.query.season);
      if (!sp.ok) return res.status(400).json({ error: { code: "bad_season" } });
      const idsKey = p.ids ? p.ids.join(",") : "*";
      const ck = `${sp.mode}:${idsKey}`;
      const hit = cache.get(ck);
      if (hit && now() - hit.at < CACHE_MS) return res.json(hit.body);
      const body = await career(p.ids, { season: sp.mode });
      if (cache.size > 20) cache.clear();
      cache.set(ck, { at: now(), body });
      return res.json(body);
    } catch (e) {
      const code = e && (e.status === 404 || /PGRST205|42P01/.test(String(e.body || e.message || ""))) ? "table_missing" : "error";
      log.warn("[killrace-career] failed", code, String((e && e.message) || e).slice(0, 80));
      return res.status(code === "table_missing" ? 503 : 500).json({ error: { code } });
    }
  }

  function mount(app) { app.get("/api/killrace/career", get); }
  return { mount, get, career };
}

// 커리어 목록에 7단계 티어 사다리(AR + tier) 부착 — 기존 buildCareer 모양은 유지하고 확장 소비처만 이 함수를 부른다
function enrichCareerWithTiers(players, opts) {
  return killraceTier.assignTiers(players, opts);
}

// 커리어 목록에 정본 개인점수 1~9T 상대평가 티어 부착 (SSOT)
function enrichCareerWithOfficialTiers(players, opts) {
  return killraceTier.computeOfficialTierTable(players, opts);
}

module.exports = {
  OFFICIAL_SINCE_EVENT_ID,
  EXCLUDED_MATCHES_KEY,
  createCareer, buildCareer, enrichCareerWithTiers, enrichCareerWithOfficialTiers, keyMaker, reviveOut, mergeRootOf, statsExcludeOf, excludedMatchesOf, STATS_EXCLUDE_KEY,
  tier: killraceTier,
  _test: { eventsParam, seasonParam, seasonMatches, keyMaker, MIN_GAMES, OFFICIAL_SINCE_EVENT_ID, PAGE },
};   // keyMaker · reviveOut = 리더보드(§1.18)가 같은 키 · 같은 인정 판 규칙을 쓴다
