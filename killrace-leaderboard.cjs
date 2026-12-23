"use strict";
// 킬내기 주간 개인 리더보드(docs/killrace-api.md §1.18 · 소관 GmI · 카지노 트랙 휴면 중 MRIacademy 대행) — 순위 계산은 이 파일 한 곳에서만 한다.
// 디스코드 역할 붙이기는 클랜CODE 봇이 GET 응답을 읽어서 한다(이 서버는 역할을 건드리지 않는다).
// 재료 = §1.11 과 같은 인정 판(event_match_players + event_matches · seq 있음 · 이탈 아님 · 늦은 부활 −10 판 아님). 시간 밖 판은 seq 가 비어 저절로 빠진다.
// 자격 = 20판 이상 + 기준 시각에서 30일 안에 1판 이상. 시즌 설정(ops_state 'killrace:season')이 있고 지금이 그 시즌이면
//   그 시즌 시작일부터의 판만 세고 「30일 안」 조건은 뺀다(§1.33 · 배그 시즌마다 새로 시작). 이름표 = 1위 UNTOUCHABLE · 2 ~ 4위 CHALLENGER · 5 ~ 10위 MASTER(권위만 · 돈 없음). 점수 = 자격자끼리 0.5 × z(판당 킬) + 0.5 × z(판당 딜)(모집단 표준편차).
// 같은 사람 합치기 = ops_state 'killrace:people' { merge: { 옛 계정: 기준 계정 } } — 계정 번호는 그 설정 줄(DB)에만 있다.
// 갱신 = 수요일 09:00 KST · 회차 window_end + 45분 뒤 한 번. 결과는 ops_state 'killrace:leaderboard' 저장본으로 낸다.
const { keyMaker, reviveOut, mergeRootOf, statsExcludeOf, STATS_EXCLUDE_KEY } = require("./killrace-career.cjs");
const { loadEffectiveMerge } = require("./killrace-identity.cjs");
const crypto = require("crypto");
const { humanRows } = require("./killrace-detail.cjs");   // §1.24 봇 킬 · 딜 빼기(2회부터 소급 · 저장된 bot_kills · bot_dmg 칸)

const MIN_GAMES = 20;
const RECENT_DAYS = 30;
const TOP = 10;
const SETTLE_MS = 45 * 60e3;                    // 회차 끝 + 45분 — 마지막 판 확정을 기다린다(§1.12 와 같은 여유)
const WEEK_MS = 7 * 86400e3;
const STATE_KEY = "killrace:leaderboard";
const PEOPLE_KEY = "killrace:people";
const SEASON_KEY = "killrace:season";
const LABELS = Object.freeze({ "1": "UNTOUCHABLE", "2-4": "CHALLENGER", "5-10": "MASTER" });   // §1.33 · 오너 10/12
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 1000;
const MAX_PAGES = 50;

const round = (n, d) => { const f = 10 ** d; return Math.round(n * f) / f; };
const groupOf = (rank) => (rank === 1 ? "1" : rank <= 4 ? "2-4" : "5-10");
const labelOf = (rank) => (rank >= 1 && rank <= TOP ? LABELS[groupOf(rank)] : null);

// 시즌 설정 줄 → { number, start, end, startMs, endMs } · 틀리면 null. 날짜는 KST 날짜 · 끝날은 그날 하루를 다 넣는다(다음 날 00:00 KST 전까지)
function parseSeason(v) {
  if (!v || typeof v !== "object") return null;
  const number = Number(v.number);
  if (!Number.isInteger(number) || number < 1 || number > 999) return null;
  if (!DAY_RE.test(String(v.start || "")) || !DAY_RE.test(String(v.end || ""))) return null;
  const startMs = Date.parse(`${v.start}T00:00:00+09:00`);
  const endMs = Date.parse(`${v.end}T00:00:00+09:00`) + 86400e3;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null;
  return { number, start: v.start, end: v.end, startMs, endMs };
}
// 지금 쓰는 시즌 — 설정이 맞고 지금이 그 안이면 그 시즌, 아니면 null(= 최근 30일 기준)
const activeSeason = (v, now) => { const s = parseSeason(v); return s && s.startMs <= now && now < s.endMs ? s : null; };
const seasonTag = (s) => (s ? `${s.number}|${s.start}|${s.end}` : null);
const seasonPublic = (s) => (s ? { number: s.number, start: s.start, end: s.end } : null);

// 시즌 표(코드 · 더하기만 · 10/13 오너 확정) — 오너가 알려 준 시즌만 한 줄씩 넣는다. 표 마지막 시즌 뒤는 「앞 시즌 end + 1일부터 60일」로 자동(42시즌만 3개월 예외였다)
//   ops_state 'killrace:season' 설정 줄이 있고 지금 그 안이면 그 줄이 먼저(진행자 키로 바로 고치는 길 · §1.33.2) · 없으면 이 표
const SEASON_DAYS = 60;
const SEASONS = Object.freeze([
  Object.freeze({ number: 43, start: "2026-09-10", end: "2026-11-09" }),
]);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
// 표 + 60일 규칙으로 지금 시즌 — 표 첫 시즌 전이거나 표 사이 빈 날이면 null(= 최근 30일 기준)
function seasonFromTable(now, table = SEASONS) {
  const list = (table || []).map(parseSeason).filter(Boolean).sort((a, b) => a.startMs - b.startMs);
  if (!list.length || now < list[0].startMs) return null;
  for (const s of list) if (s.startMs <= now && now < s.endMs) return s;
  let cur = list[list.length - 1];
  for (let i = 0; i < 1000 && now >= cur.endMs; i++) {
    const start = addDays(cur.end, 1);
    cur = parseSeason({ number: cur.number + 1, start, end: addDays(start, SEASON_DAYS - 1) });
  }
  return cur && cur.startMs <= now && now < cur.endMs ? cur : null;
}
// 쓰는 시즌 = 설정 줄(지금 그 안일 때) → 시즌 표 순서
const seasonAt = (row, now, table = SEASONS) => activeSeason(row, now) || seasonFromTable(now, table);
// 남은 날 — 오늘(KST)부터 끝날까지. 끝날 당일 0
const daysLeftOf = (end, now) => Math.max(0, Math.round(Date.parse(`${end}T00:00:00Z`) / 86400e3) - Math.floor((now + 9 * 3600e3) / 86400e3));

// 기준 시각 이하에서 가장 최근의 수요일 09:00 KST(= 수요일 00:00 UTC)
function lastWeekly(now) {
  const d = new Date(now);
  const back = (d.getUTCDay() - 3 + 7) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back);
}

// 끝 + 45분이 지난 회차 중 가장 늦은 것 { at, eventId } · 없으면 null
function lastEventClose(events, now) {
  let best = null;
  for (const e of events || []) {
    const end = Date.parse(e.window_end);
    if (!Number.isFinite(end)) continue;
    const at = end + SETTLE_MS;
    if (at <= now && (!best || at > best.at)) best = { at, eventId: Number(e.id) };
  }
  return best;
}

// 다시 계산할 때인가 — 저장본이 없으면 "first", 쓰는 시즌이 저장본과 다르면 "season", 저장본 뒤에 수요일 09:00 이나 회차 마감이 지났으면 그 이유. 둘 다면 늦은 쪽
function dueReason(state, events, now, season = null) {
  const at = state && Date.parse(state.at);
  if (!Number.isFinite(at)) return { reason: "first" };
  if (!state.standing) return { reason: "first" };          // 사람별 칸(§1.33)이 생기기 전 저장본 — 배포 뒤 첫 tick 에 한 번 다시 만든다
  if (((state.rules && state.rules.seasonTag) || null) !== seasonTag(season)) return { reason: "season" };
  const w = lastWeekly(now);
  const ev = lastEventClose(events, now);
  const cands = [];
  if (w > at) cands.push({ at: w, reason: "weekly" });
  if (ev && ev.at > at) cands.push({ at: ev.at, reason: "event", eventId: ev.eventId });
  if (!cands.length) return null;
  cands.sort((a, b) => b.at - a.at);
  const { reason, eventId } = cands[0];
  return eventId ? { reason, eventId } : { reason };
}

// rows = event_match_players 줄 · matches = event_matches 줄 · merge = { 옛 계정: 기준 계정 }
// season = activeSeason(…) 결과 — 있으면 그 시즌 안 판만 · 「30일 안」 조건 없음
function buildLeaderboard({ rows, matches, merge = {}, now, minGames = MIN_GAMES, recentDays = RECENT_DAYS, top = TOP, season = null, exclude = null }) {
  const skip = exclude instanceof Set ? exclude : new Set();     // §1.38.2 개인 기록에서 뺀 회차(테스트 회차)
  const counted = new Set((matches || []).filter((m) => m.seq != null && !m.leave_flag && !reviveOut(m.revive) && !skip.has(Number(m.event_id))).map((m) => `${m.event_id}|${m.team_name}|${m.match_id}`));
  const people = new Map();
  const rootOf = mergeRootOf(merge);           // 개인 누적(career)과 같은 묶기 — 사슬 끝(본계)까지(§1.29)
  for (const r of rows || []) {
    if (!r.account_id || !counted.has(`${r.event_id}|${r.team_name}|${r.match_id}`)) continue;   // 봇 몫이 아직이면 공식 값이 잠정으로 들어간다(§1.24)
    if (season) { const t = Date.parse(r.started_at); if (!(t >= season.startMs && t < season.endMs)) continue; }
    const acc = rootOf(r.account_id);
    if (!people.has(acc)) people.set(acc, { games: 0, kills: 0, damage: 0, last: -Infinity, ign: "", ignAt: -Infinity });
    const p = people.get(acc);
    p.games += 1; p.kills += Number(r.kills) || 0; p.damage += Number(r.damage) || 0;
    const at = Date.parse(r.started_at);
    if (Number.isFinite(at) && at > p.last) p.last = at;
    // 닉은 기준 계정의 가장 최근 판 것(합친 옛 계정 닉으로 바뀌지 않게) — 기준 계정 판이 없으면 아무 판 닉
    const own = r.account_id === acc;
    if (r.ign && ((own && Number.isFinite(at) && at >= p.ignAt) || !p.ign)) { p.ign = r.ign; if (own && Number.isFinite(at)) p.ignAt = at; }
  }
  const since = now - recentDays * 86400e3;
  const elig = [...people.entries()].filter(([, p]) => p.games >= minGames && (season || p.last >= since))
    .map(([acc, p]) => ({ account_id: acc, ign: p.ign, games: p.games, kpgRaw: p.kills / p.games, dpgRaw: p.damage / p.games }));
  const stat = (key) => {
    const n = elig.length || 1;
    const mean = elig.reduce((s, x) => s + x[key], 0) / n;
    const sd = Math.sqrt(elig.reduce((s, x) => s + (x[key] - mean) ** 2, 0) / n);
    return (v) => (sd > 0 ? (v - mean) / sd : 0);
  };
  const zk = stat("kpgRaw"), zd = stat("dpgRaw");
  for (const x of elig) x.raw = 0.5 * zk(x.kpgRaw) + 0.5 * zd(x.dpgRaw);
  elig.sort((a, b) => b.raw - a.raw || b.games - a.games || b.kpgRaw - a.kpgRaw
    || String(a.ign).localeCompare(String(b.ign)) || (a.account_id < b.account_id ? -1 : 1));
  const list = elig.slice(0, top).map((x, i) => ({
    rank: i + 1, group: groupOf(i + 1), label: labelOf(i + 1), account_id: x.account_id, ign: x.ign, games: x.games,
    kpg: round(x.kpgRaw, 2), dpg: Math.round(x.dpgRaw), score: round(x.raw, 3),
  }));
  // 사람마다 판 수 · 마지막 판 · 순위(자격자만) — 「내 순위」(§1.33 · 앱 계약 §19) 가 읽는다. 저장본에만 두고 공개 응답에는 싣지 않는다
  const rankOf = new Map(elig.map((x, i) => [x.account_id, i + 1]));
  const standing = {};
  for (const [acc, p] of people) standing[acc] = { games: p.games, last: Number.isFinite(p.last) ? new Date(p.last).toISOString() : null, rank: rankOf.get(acc) || null };
  return { eligible: elig.length, list, standing };
}

// deps: sbSelect · sbUpsert · isAdmin(req) · secret(SESSION_SECRET) · now · log
function createLeaderboard(deps) {
  const { sbSelect, sbUpsert } = deps;
  const isAdmin = deps.isAdmin || (() => false);
  const now = deps.now || Date.now;
  const seasons = deps.seasons || SEASONS;          // 시험에서 표를 바꿔 끼울 수 있게(운영은 SEASONS)
  const log = deps.log || console;
  let secret = deps.secret;
  if (!secret) { secret = crypto.randomBytes(32).toString("hex"); log.warn("[killrace-leaderboard] SESSION_SECRET 없음 — 이번 실행 동안만 쓰는 키로 만든다"); }
  const keyOf = keyMaker(secret);                 // §1.11 과 같은 키(같은 계정 = 같은 key)
  let busy = null;

  async function readAll(table, query) {
    const out = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const got = await sbSelect(table, `${query}&limit=${PAGE}&offset=${page * PAGE}`);
      out.push(...got);
      if (got.length < PAGE) return out;
    }
    log.warn(`[killrace-leaderboard] ${table} ${MAX_PAGES * PAGE}줄에서 멈췄어요`);
    return out;
  }
  async function readState(key) {
    const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length && rows[0].value && typeof rows[0].value === "object" ? rows[0].value : null;
  }

  async function compute(basis) {
    const t = now();
    const [raw, matches, people, seasonRow, exRow] = await Promise.all([
      readAll("event_match_players", "select=event_id,team_name,match_id,account_id,ign,kills,damage,bot_kills,bot_dmg,started_at&order=event_id.asc,team_name.asc,match_id.asc,account_id.asc"),
      readAll("event_matches", "select=event_id,team_name,match_id,seq,leave_flag,revive:flags->revive&order=event_id.asc,team_name.asc,match_id.asc"),
      readState(PEOPLE_KEY),
      readState(SEASON_KEY),
      sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(STATS_EXCLUDE_KEY)}&limit=1`).catch(() => [])
    ]);
    const season = seasonAt(seasonRow, t, seasons);
    const rows = humanRows(raw);
    const rawMerge = people && people.merge && typeof people.merge === "object" ? people.merge : {};
    const { merge } = await loadEffectiveMerge(sbSelect, rawMerge);
    const exclude = statsExcludeOf(exRow && exRow[0] && exRow[0].value);
    const built = buildLeaderboard({ rows, matches, merge, now: t, season, exclude });
    const rules = { minGames: MIN_GAMES, recentDays: season ? null : RECENT_DAYS, season: seasonPublic(season), seasonTag: seasonTag(season) };
    const state = { at: new Date(t).toISOString(), basis, rules, eligible: built.eligible, list: built.list, standing: built.standing };
    await sbUpsert("ops_state", { key: STATE_KEY, value: state, updated_at: state.at }, "key");
    log.log(`[killrace-leaderboard] refreshed reason=${basis.reason}${basis.eventId ? ` event=${basis.eventId}` : ""} eligible=${built.eligible} top=${built.list.length}`);
    return state;
  }
  // 같은 때 두 번 계산하지 않게 하나로 묶는다
  function refresh(basis) {
    if (!busy) busy = compute(basis).finally(() => { busy = null; });
    return busy;
  }

  async function tick() {
    try {
      const [state, events, seasonRow, exRow] = await Promise.all([readState(STATE_KEY), sbSelect("event_defs", "select=id,window_end&order=id.asc&limit=500"), readState(SEASON_KEY),
        sbSelect("ops_state", `select=updated_at&key=eq.${encodeURIComponent(STATS_EXCLUDE_KEY)}&limit=1`).catch(() => [])]);
      // §1.38.2 제외 회차 목록이 저장본보다 나중에 바뀌었으면 바로 다시 계산(수요일 · 회차 끝까지 기다리지 않는다)
      const exAt = exRow && exRow[0] && Date.parse(exRow[0].updated_at);
      const due = dueReason(state, events, now(), seasonAt(seasonRow, now(), seasons))
        || (state && Number.isFinite(exAt) && exAt > Date.parse(state.at) ? { reason: "exclude" } : null);
      if (due) await refresh(due);
    } catch (e) { log.warn("[killrace-leaderboard] tick failed", String((e && e.message) || e).slice(0, 80)); }
  }

  // 시즌 칸 = { no, number, start, end, daysLeft } — no 는 number 와 같은 값(화면 주문 이름) · daysLeft 는 부를 때 계산(저장본에 넣지 않는다)
  const seasonView = (x) => (x && x.end ? { no: x.number, number: x.number, start: x.start, end: x.end, daysLeft: daysLeftOf(x.end, now()) } : null);
  const publicRules = (r) => ({ minGames: (r && r.minGames) || MIN_GAMES, recentDays: r && "recentDays" in r ? r.recentDays : RECENT_DAYS, season: seasonView(r && r.season) });
  function view(state, admin) {
    return {
      at: state.at, basis: state.basis, rules: publicRules(state.rules), eligible: state.eligible,
      list: (state.list || []).map((x) => {
        const o = { rank: x.rank, group: x.group, label: x.label || labelOf(x.rank), key: keyOf(x.account_id), ign: x.ign, games: x.games, kpg: x.kpg, dpg: x.dpg, score: x.score };
        if (admin) o.account_id = x.account_id;   // 계정 번호는 진행자 키로 부를 때만(공개 응답에 싣지 않는다 · §1.11 과 같은 경계)
        return o;
      }),
    };
  }

  async function get(req, res) {
    try {
      let state = await readState(STATE_KEY);
      if (!state || !Array.isArray(state.list)) state = await refresh({ reason: "first" });
      return res.json(view(state, !!isAdmin(req)));
    } catch (e) {
      const code = e && (e.status === 404 || /PGRST205|42P01/.test(String(e.body || e.message || ""))) ? "table_missing" : "error";
      log.warn("[killrace-leaderboard] failed", code, String((e && e.message) || e).slice(0, 80));
      return res.status(code === "table_missing" ? 503 : 500).json({ error: { code } });
    }
  }

  // 한 사람의 리더보드 자리 — 「내 순위」(앱 계약 §19). 부계 계정이 와도 본계(합치기 사슬 끝)로 읽는다. 저장본에서만 읽는다(다시 계산하지 않는다)
  async function standingOf(account) {
    const people = await readState(PEOPLE_KEY);
    const { merge } = await loadEffectiveMerge(sbSelect, (people && people.merge) || {});
    const rootAccount = account ? mergeRootOf(merge)(account) : null;
    let state = await readState(STATE_KEY);
    if (!state || !Array.isArray(state.list)) state = await refresh({ reason: "first" });
    const rules = publicRules(state.rules);
    const me = (rootAccount && state.standing && state.standing[rootAccount]) || null;
    const games = me ? Number(me.games) || 0 : 0;
    const rank = me && me.rank ? Number(me.rank) : null;
    const recentOk = rules.season ? true : !!(me && me.last && Date.parse(me.last) >= Date.parse(state.at) - (rules.recentDays || RECENT_DAYS) * 86400e3);
    return {
      at: state.at, season: rules.season, basis: rules.season ? "season" : "recent",
      rank, label: rank ? labelOf(rank) : null, eligible: state.eligible,
      games, minGames: rules.minGames, needGames: Math.max(0, rules.minGames - games), recentOk,
      standingKnown: !!state.standing,      // 이 칸이 생기기 전 저장본이면 false — 다음 갱신(수요일 · 회차 끝 · 시즌 설정)부터 채워진다
    };
  }
  // 시즌 설정(진행자 키 · app/admin action "season") — { number, start, end } 또는 { clear: true }. 저장 뒤 바로 다시 계산
  async function setSeason(b) {
    let value;
    if (b && b.clear === true) value = {};
    else {
      const s = parseSeason(b);
      if (!s) return { error: "bad_season" };
      value = { number: s.number, start: s.start, end: s.end };
    }
    await sbUpsert("ops_state", { key: SEASON_KEY, value, updated_at: new Date(now()).toISOString() }, "key");
    const state = await refresh({ reason: "season" });
    return { ok: true, season: publicRules(state.rules).season };
  }

  function mount(app) { app.get("/api/killrace/leaderboard", get); }
  return { mount, get, tick, refresh, standingOf, setSeason };
}

module.exports = { createLeaderboard, buildLeaderboard, LABELS, parseSeason, activeSeason, seasonFromTable, seasonAt, daysLeftOf, SEASONS, SEASON_DAYS, labelOf, _test: { lastWeekly, lastEventClose, dueReason, groupOf, seasonTag, SEASON_KEY, MIN_GAMES, RECENT_DAYS, SETTLE_MS, STATE_KEY, PEOPLE_KEY } };
