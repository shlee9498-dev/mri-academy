"use strict";
// node --test scripts/killrace-auto.test.cjs — 무인 자동화 · 양방향 동기화 · 9회 포스트모텀 하드닝 통합 시험
const test = require("node:test");
const assert = require("node:assert/strict");
const killraceMod = require("../killrace.cjs");
const liveMod = require("../killrace-live.cjs");
const autoMod = require("../killrace-auto.cjs");

const KT = killraceMod._test;
const MIN = 60000;

function fakeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    raw: null,
    status(c) { this.code = c; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    json(o) { this.body = o; return this; },
    send(v) { this.raw = v; return this; },
    end(v) { this.raw = v; return this; },
  };
}

function makePlayer(id, name, matchIds) {
  const obj = { id, attributes: { name } };
  if (matchIds !== undefined) {
    obj.relationships = { matches: { data: matchIds.map((mid) => ({ id: mid })) } };
  }
  return obj;
}

// ═══════════════ 1. killrace.cjs 9회 포스트모텀 하드닝 ═══════════════

test("registerTeam: 마감(end + 45분) 지난 회차는 거절 · allowExpired:true 또는 eventId 명시 시 허용", async () => {
  const ev = { id: 8, name: "8회 킬내기", start: Date.parse("2026-10-16T12:00:00Z"), end: Date.parse("2026-10-16T14:00:00Z") };
  let clock = ev.end + 46 * MIN;
  const upserts = [];
  const kr = killraceMod.createKillrace({
    sbSelect: async (table) => {
      if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
      if (table === "event_teams") return [];
      return [];
    },
    sbUpsert: async (table, row) => { upserts.push([table, row]); return row; },
    sbPatch: async () => {},
    pubgGet: async (path) => {
      const names = decodeURIComponent(path.split("=")[1]).split(",");
      return { data: names.map((n, i) => makePlayer(`account.p${i}`, n, ["m1"])) };
    },
    pubgMatch: async () => ({}),
    now: () => clock,
    sleep: async () => {},
    playersGapMs: 0,
    log: { log() {}, warn() {}, error() {} },
  });

  await assert.rejects(
    () => kr.registerTeam({ teamName: "만두팀", platform: "steam", igns: ["GmI_A", "GmI_B"] }),
    /열린 대회가 없어요\(마지막 회차는 이미 마감\)\. 먼저 새 회차를 만든 뒤 팀을 등록해 주세요!/
  );
  assert.equal(upserts.length, 0);

  // allowExpired: true 면 허용
  const r1 = await kr.registerTeam({ teamName: "만두팀", platform: "steam", igns: ["GmI_A", "GmI_B"], allowExpired: true });
  assert.equal(r1.ev.id, 8);
  assert.equal(upserts.length, 1);

  // eventId 명시해도 허용
  const r2 = await kr.registerTeam({ eventId: 8, teamName: "여포팀", platform: "steam", igns: ["GmI_C", "GmI_D"] });
  assert.equal(r2.ev.id, 8);
  assert.equal(upserts.length, 2);

  // 창 안(end + 45분 정각)이면 정상 등록
  clock = ev.end + 45 * MIN;
  const r3 = await kr.registerTeam({ teamName: "정상팀", platform: "steam", igns: ["GmI_E", "GmI_F"] });
  assert.equal(r3.ev.id, 8);
});

test("registerTeam: 최근 전적 없는 계정(relationships.matches.data=[]) 비차단 경고 수집 · relationships 없으면 경고 없음", async () => {
  const ev = { id: 9, name: "9회 킬내기", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const playerMap = {
    GmI_Active: makePlayer("account.a1", "GmI_Active", ["m1", "m2"]),
    GmI_MinChun: makePlayer("account.a2", "GmI_MinChun", []),
    GmI_NoRel: makePlayer("account.a3", "GmI_NoRel", undefined),
  };
  let replied = null;
  const kr = killraceMod.createKillrace({
    sbSelect: async (table) => {
      if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
      return [];
    },
    sbUpsert: async (table, row) => row,
    sbPatch: async () => {},
    pubgGet: async (path) => {
      const names = decodeURIComponent(path.split("=")[1]).split(",");
      return { data: names.map((n) => playerMap[n]).filter(Boolean) };
    },
    pubgMatch: async () => ({}),
    env: { MRI_OWNER_ID: "owner1", SUPABASE_URL: "https://sb", PUBG_API_KEY: "k" },
    now: () => ev.start + 10 * MIN,
    sleep: async () => {},
    playersGapMs: 0,
    log: { log() {}, warn() {}, error() {} },
  });

  const res = await kr.registerTeam({ teamName: "민천팀", platform: "steam", igns: ["GmI_Active", "GmI_MinChun", "GmI_NoRel"] });
  assert.deepEqual(res.inactiveWarnings, [{ slot: 2, ign: "GmI_MinChun" }]);

  // 디스코드 /킬내기팀등록 응답에도 경고 줄이 포함된다
  const itx = {
    isChatInputCommand: () => true,
    commandName: "킬내기팀등록",
    user: { id: "owner1" },
    options: {
      getString: (k) => ({ 팀명: "민천팀", 플랫폼: "steam", 슬롯1: "GmI_Active", 슬롯2: "GmI_MinChun", 슬롯3: "GmI_NoRel", 슬롯4: null }[k]),
    },
    deferReply: async () => {},
    editReply: async (payload) => { replied = payload.content; },
  };
  await kr.handle(itx);
  assert.match(replied, /최근 전적 없는 계정 감지: 2번 GmI_MinChun/);
});

test("classify · aggregate · buildBoard: 미등록 닉(mismatchIgns) 저장 + 공개/진행자 보드 분리 노출", async () => {
  const ev = { id: 9, name: "9회", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const team = KT.normTeam({
    team_name: "1팀",
    platform: "steam",
    members: [
      { slot: 1, ign: "GmI_A", accountId: "account.a" },
      { slot: 2, ign: "GmI_B", accountId: "account.b" },
      { slot: 3, ign: "GmI_C", accountId: "account.c" },
      { slot: 4, ign: "GmI_MinChun", accountId: "account.d" },
    ],
  });
  const mismatchMatch = {
    id: "m_mis",
    createdAtMs: ev.start + 15 * MIN,
    mode: "squad",
    matchType: "official",
    rosters: [{ rank: 4, pids: ["p1", "p2", "p3", "p4"] }],
    parts: {
      p1: { accountId: "account.a", name: "GmI_A", kills: 2, damageDealt: 200, winPlace: 4, deathType: "byplayer" },
      p2: { accountId: "account.b", name: "GmI_B", kills: 1, damageDealt: 100, winPlace: 4, deathType: "byplayer" },
      p3: { accountId: "account.c", name: "GmI_C", kills: 0, damageDealt: 50, winPlace: 4, deathType: "byplayer" },
      p4: { accountId: "account.alt", name: "PineapplePxssy", kills: 5, damageDealt: 600, winPlace: 4, deathType: "byplayer" },
    },
  };
  const cls = KT.classify(mismatchMatch, team);
  assert.equal(cls.kind, "excluded");
  assert.equal(cls.code, "인원");
  assert.deepEqual(cls.mismatchIgns, ["PineapplePxssy"]);

  const rows = [
    {
      team_name: "1팀",
      match_id: "m_mis",
      seq: null,
      map: "Desert_Main",
      created_at: new Date(ev.start + 15 * MIN).toISOString(),
      damage_sum: null,
      kills: null,
      win_place: null,
      penalty: null,
      leave_flag: false,
      score: null,
      flags: { excluded: { code: "인원", reason: "3인(4번 빠짐)" }, mismatchIgns: ["PineapplePxssy"] },
      updated_at: new Date(ev.start + 40 * MIN).toISOString(),
    },
  ];
  const cfg = KT.normEventConfig({ scoring: "race", racePenalty: "none", teamGoals: { "1팀": 130 } }, 9);
  const pub = KT.buildBoard({ ev, teams: [team], cfg, rows, at: ev.start + 45 * MIN, admin: false });
  assert.equal(pub.teams[0].excludedCount, 1);
  assert.deepEqual(pub.teams[0].excludedGames, [{ at: ev.start + 15 * MIN, map: "미라마", why: "3인(4번 빠짐)" }]);
  assert.doesNotMatch(JSON.stringify(pub), /m_mis|PineapplePxssy|mismatchIgns/);

  const host = KT.buildBoard({ ev, teams: [team], cfg, rows, at: ev.start + 45 * MIN, admin: true });
  assert.equal(host.teams[0].excludedCount, 1);
  assert.deepEqual(host.teams[0].excludedGames, [{
    matchId: "m_mis",
    at: ev.start + 15 * MIN,
    map: "미라마",
    why: "3인(4번 빠짐)",
    mismatchIgns: ["PineapplePxssy"],
  }]);

  // aggregate() 실제 경로에서 event_matches.flags.mismatchIgns 가 DB 에 저장되는지 검증
  const savedRows = [];
  const kr = killraceMod.createKillrace({
    sbSelect: async (table) => {
      if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
      if (table === "event_teams") return [{ team_name: "1팀", platform: "steam", members: team.members }];
      return [];
    },
    sbUpsert: async (table, row) => { if (table === "event_matches") savedRows.push(...(Array.isArray(row) ? row : [row])); return row; },
    sbPatch: async () => {},
    pubgGet: async (path) => {
      const ids = decodeURIComponent(path.split("=")[1]).split(",");
      return { data: ids.map((id) => makePlayer(id, id, id === "account.d" ? [] : ["m_mis"])) };
    },
    pubgMatch: async () => ({
      createdAt: new Date(ev.start + 15 * MIN).toISOString(),
      duration: 1200,
      mapName: "Desert_Main",
      mode: "squad",
      matchType: "official",
      rosters: mismatchMatch.rosters,
      parts: mismatchMatch.parts,
    }),
    now: () => ev.start + 45 * MIN,
    sleep: async () => {},
    playersGapMs: 0,
    log: { log() {}, warn() {}, error() {} },
  });
  await kr.aggregate({ deathMode: "deathType" });
  const savedMis = savedRows.find((r) => r.match_id === "m_mis");
  assert.ok(savedMis);
  assert.deepEqual(savedMis.flags.mismatchIgns, ["PineapplePxssy"]);
});

// ═══════════════ 2. killrace-live.cjs 확장 옵션 · Discord 알림 · CSV ═══════════════

test("eventCreate: scoring · racePenalty · teamGoals · teamLabels · lateRevive · boost · discordChannelId 동시 저장", async () => {
  const savedCfg = {};
  const created = [];
  const killrace = {
    currentEvent: async () => { throw Object.assign(new Error("none"), { userMsg: "없음" }); },
    createEvent: async ({ name, start, end }) => { const ev = { id: 10, name, start, end }; created.push(ev); return ev; },
    saveConfig: async (id, patch) => { savedCfg[id] = { ...(savedCfg[id] || {}), ...patch }; return savedCfg[id]; },
    appendHostLog: async () => [],
  };
  const api = liveMod.createLive({
    killrace,
    isAdmin: (req) => req.headers["x-admin-key"] === "host",
    now: () => Date.parse("2026-12-10T10:00:00Z"),
    store: { load: async () => null, save: async () => {} },
    log: { log() {}, warn() {}, error() {} },
  });

  const res = fakeRes();
  await api.postAdmin({
    method: "POST",
    headers: { "x-admin-key": "host" },
    body: {
      action: "eventCreate",
      by: "자동화",
      name: "10회 GmI 레이스",
      start: "2026-12-10T11:30:00Z",
      end: "2026-12-10T13:30:00Z",
      scoring: "race",
      racePenalty: "none",
      teamGoals: { "1팀": 135, "2팀": 128 },
      teamLabels: { "1팀": "만두팀", "2팀": "여포팀" },
      lateRevive: "flag",
      boostMode: "seq",
      boostSeqs: [5, 7],
      boostMul: 1.5,
      discordChannelId: "123456789012345678",
    },
  }, res);

  assert.equal(res.code, 200);
  assert.equal(created.length, 1);
  assert.deepEqual(savedCfg[10], {
    scoring: "race",
    racePenalty: "none",
    teamGoals: { "1팀": 135, "2팀": 128 },
    teamLabels: { "1팀": "만두팀", "2팀": "여포팀" },
    lateRevive: "flag",
    boostMode: "seq",
    boostSeqs: [5, 7],
    boostMul: 1.5,
    discordChannelId: "123456789012345678",
  });
});

test("killrace-live: 목표 달성 + 미등록 닉 불인정 Discord 알림 멱등 발송(발송 성공 후 마킹 · discordChannelId 미설정 시 미발송)", async () => {
  const ev = { id: 10, name: "10회 킬내기", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const ops = new Map();
  const eventsLog = [];
  let cfg = { auto: true, liveTokens: {}, discordChannelId: null };
  const boardTeams = [
    {
      name: "만두팀",
      rawName: "1팀",
      rank: 1,
      total: 142,
      goal: 135,
      reachedAt: ev.start + 95 * MIN,
      reachedSeq: 6,
      games: 6,
      lastEnd: ev.start + 95 * MIN,
      excludedGames: [],
    },
    {
      name: "민천팀",
      rawName: "2팀",
      rank: 2,
      total: 88,
      goal: 130,
      reachedAt: null,
      games: 4,
      lastEnd: ev.start + 90 * MIN,
      excludedGames: [
        { matchId: "m_bad_1", at: ev.start + 20 * MIN, map: "미라마", why: "3인(4번 빠짐)", mismatchIgns: ["PineapplePxssy"] },
      ],
    },
  ];
  const killrace = {
    currentEvent: async () => ev,
    loadConfig: async () => cfg,
    aggregate: async () => ({ warn: [] }),
    board: async () => ({ event: ev, teams: boardTeams }),
  };
  const api = liveMod.createLive({
    killrace,
    isAdmin: () => true,
    now: () => ev.start + 100 * MIN,
    store: { load: async () => null, save: async () => {} },
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { eventsLog.push(["opsSet", k, JSON.parse(JSON.stringify(v))]); ops.set(k, v); },
    notifyDiscord: async (chId, text) => { eventsLog.push(["send", chId, text]); return true; },
    log: { log() {}, warn() {}, error() {} },
  });

  // 1) discordChannelId 미설정 → 알림 절대 안 감
  await api.run("auto", { ev });
  assert.equal(eventsLog.length, 0);

  // 2) discordChannelId 설정 → 실제 발송(send) 성공 후 opsSet 마킹이 실행되고, 두 건 모두 1회만 발송
  cfg = { ...cfg, discordChannelId: "998877665544332211" };
  await api.run("auto", { ev });
  assert.equal(eventsLog[0][0], "send");
  assert.equal(eventsLog[1][0], "send");
  assert.equal(eventsLog[2][0], "opsSet");
  assert.equal(eventsLog[2][1], "killrace:notified:10");
  const sent = eventsLog.filter((x) => x[0] === "send");
  assert.equal(sent.length, 2);
  assert.equal(sent[0][1], "998877665544332211");
  assert.equal(sent[0][2], "🏁 [10회 킬내기] 만두팀 목표 점수 달성! (142/135점 · 6판 22:05:00 확정) — 이제 쉬셔도 됩니다!");
  assert.equal(sent[1][2], "⚠️ [10회 킬내기] 민천팀 불인정 판 감지 (3인(4번 빠짐) · 미등록 닉: PineapplePxssy)");

  // 3) 재집계 실행 → 이미 마킹되어 중복 발송 0건!
  await api.run("auto", { ev });
  assert.equal(eventsLog.filter((x) => x[0] === "send").length, 2);
});

test("GET /api/killrace/board.csv: UTF-8 BOM + 시트지 컬럼 + Content-Disposition + 수식 이스케이프", async () => {
  const ev = { id: 9, name: "9회", start: 1000, end: 2000 };
  const killrace = {
    currentEvent: async () => ev,
    eventById: async (id) => ({ ...ev, id }),
    board: async () => ({
      event: ev,
      teams: [
        { rank: 1, name: "만두팀", goal: 135, total: 142, reachedAt: 1500, progress: 1.05, games: 6, kills: 70, damage: 6400, chickens: 1 },
        { rank: 2, name: "=evil팀", goal: 130, total: 91, reachedAt: null, progress: 0.7, games: 5, kills: 40, damage: 4300, chickens: 0 },
      ],
    }),
  };
  const api = liveMod.createLive({
    killrace,
    isAdmin: () => false,
    store: { load: async () => null, save: async () => {} },
    log: { log() {}, warn() {}, error() {} },
  });

  const res = fakeRes();
  await api.getBoardCsv({ method: "GET", query: { event: "9" }, headers: {} }, res);
  assert.equal(res.code, 200);
  assert.equal(res.headers["content-type"], "text/csv; charset=utf-8");
  assert.equal(res.headers["content-disposition"], 'attachment; filename="killnaegi-event-9.csv"');
  assert.equal(res.raw.startsWith("\uFEFF"), true);
  const lines = res.raw.slice(1).trim().split("\r\n");
  assert.equal(lines[0], "순위,팀명,목표,총점,달성여부,판수,총킬,총딜,치킨");
  assert.equal(lines[1], "1,만두팀,135,142,달성,6,70,6400,1");
  assert.equal(lines[2], '2,"\'=evil팀",130,91,70%,5,40,4300,0');
});

// ═══════════════ 3. killrace-auto.cjs 순수 함수 ═══════════════

test("computeTeamGoalAndQuotas: 4인 팀 목표 100~180 · 할당 합 = goal · 높은 CPS 가 더 높은 quota", () => {
  const team = {
    members: [
      { ign: "Ace", cps: 11.5 },
      { ign: "Sub", cps: 8.0 },
      { ign: "Mid", cps: 6.0 },
      { ign: "Low", cps: 3.5 },
    ],
  };
  const out = autoMod.computeTeamGoalAndQuotas(team, { durationMin: 120 });
  assert.ok(out.goal >= 100 && out.goal <= 180, `goal=${out.goal}`);
  assert.equal(out.members.reduce((s, m) => s + m.quotaPts, 0), out.goal);
  assert.ok(out.members[0].quotaPts > out.members[3].quotaPts);
  assert.ok(out.members[0].quotaKills >= out.members[3].quotaKills);
});

test("computeRelativeTiers: 16명 수능형 1~9 상대 티어 분포 및 동률 처리", () => {
  const players = Array.from({ length: 16 }, (_, i) => ({
    ign: `P${i + 1}`,
    games: 5,
    kills: (16 - i) * 3,
    damage: (16 - i) * 400,
    chickens: i < 3 ? 1 : 0,
  }));
  const ranked = autoMod.computeRelativeTiers(players);
  assert.equal(ranked.length, 16);
  assert.equal(ranked[0].relativeTier, 1);
  assert.equal(ranked[0].tierLabel, "챌린저");
  assert.equal(ranked[15].relativeTier, 9);
  assert.equal(ranked[15].tierLabel, "브론즈");
  // 단조 비감소 확인
  for (let i = 1; i < ranked.length; i++) {
    assert.ok(ranked[i].relativeTier >= ranked[i - 1].relativeTier);
  }
  // 동률 선수는 같은 순위 · 같은 티어
  const tied = autoMod.computeRelativeTiers([
    { ign: "A", games: 4, kills: 10, damage: 1000, chickens: 0 },
    { ign: "B", games: 4, kills: 10, damage: 1000, chickens: 0 },
    { ign: "C", games: 4, kills: 2, damage: 200, chickens: 0 },
  ]);
  assert.equal(tied[0].rank, 1);
  assert.equal(tied[1].rank, 1);
  assert.equal(tied[0].relativeTier, tied[1].relativeTier);
});

test("shouldAutoOpenNow: KST 요일 · 오픈 창 · 당일 중복 오픈 차단", () => {
  // 2026-12-10 은 목요일(KST dow = 4) · 시작 20:30 · 180분 전 = 17:30 KST
  const baseSchedule = { enabled: true, days: [1, 2, 3, 4, 6, 0], startHHMM: "20:30", durationMin: 120, openBeforeMin: 180 };
  const tEarly = Date.parse("2026-12-10T17:29:00+09:00");
  const tOpen = Date.parse("2026-12-10T17:30:00+09:00");
  const tPast = Date.parse("2026-12-10T20:30:00+09:00");
  const tFri = Date.parse("2026-12-11T18:00:00+09:00"); // 금요일(dow=5)

  assert.equal(autoMod.shouldAutoOpenNow({ ...baseSchedule, enabled: false }, null, tOpen).open, false);
  assert.equal(autoMod.shouldAutoOpenNow(baseSchedule, null, tEarly).reason, "too_early");
  assert.equal(autoMod.shouldAutoOpenNow(baseSchedule, null, tPast).reason, "past_start");
  assert.equal(autoMod.shouldAutoOpenNow(baseSchedule, null, tFri).reason, "day_off");

  const ok = autoMod.shouldAutoOpenNow(baseSchedule, null, tOpen);
  assert.equal(ok.open, true);
  assert.equal(ok.kstDate, "2026-12-10");

  // 같은 KST 날짜에 이미 열린 세션이 있으면 중복 오픈 차단
  assert.equal(autoMod.shouldAutoOpenNow(baseSchedule, { kstDate: "2026-12-10", status: "finished" }, tOpen).reason, "already_opened_today");
  // 이전 날짜 세션이 여전히 open/live 면 차단
  assert.equal(autoMod.shouldAutoOpenNow(baseSchedule, { kstDate: "2026-12-09", status: "open" }, tOpen).reason, "active_session_exists");
});

// ═══════════════ 4. killrace-auto.cjs 전체 HTTP 워크플로우 ═══════════════

function autoWorld({ nowMs = Date.parse("2026-12-10T18:00:00+09:00"), tiers = {} } = {}) {
  const ops = new Map();
  if (Object.keys(tiers).length) ops.set("killrace:tiers", { list: tiers });
  const events = new Map();
  const teamRows = [];
  const cfgSaves = [];
  let nextEvId = 20;
  let clock = nowMs;

  const clanRegistry = [
    { discord_id: "u_app_1", pubg_name: "GmI_AppOne", account_id: "account.app1" },
  ];

  const killrace = {
    createEvent: async ({ name, start, end }) => {
      const ev = { id: nextEvId++, name, start, end };
      events.set(ev.id, ev);
      return ev;
    },
    registerTeam: async ({ eventId, teamName, platform, igns, allowExpired }) => {
      assert.equal(allowExpired, false);
      teamRows.push({ eventId, teamName, platform, igns });
      return {
        ev: events.get(eventId),
        name: teamName,
        platform,
        members: igns.map((ign, i) => ({ slot: i + 1, ign, accountId: `account.${ign}` })),
        count: teamRows.length,
        replaced: false,
        inactiveWarnings: igns.includes("GmI_Dormant") ? [{ slot: igns.indexOf("GmI_Dormant") + 1, ign: "GmI_Dormant" }] : [],
      };
    },
    saveConfig: async (evId, patch) => { cfgSaves.push({ evId, patch }); return patch; },
    board: async ({ eventId }) => {
      const ev = events.get(eventId);
      if (!ev) throw Object.assign(new Error("no_event"), { userMsg: "없음" });
      return {
        event: { name: ev.name, start: ev.start, end: ev.end },
        scoring: "race",
        teams: [
          { rank: 1, name: "Ace팀", total: 148, goal: 138, reachedAt: ev.start + 90 * MIN, progress: 1.07, games: 6, kills: 65, damage: 7500, chickens: 1 },
          { rank: 2, name: "Beta팀", total: 120, goal: 132, reachedAt: null, progress: 0.91, games: 6, kills: 52, damage: 6800, chickens: 0 },
        ],
      };
    },
    players: async ({ eventId }) => {
      const ev = events.get(eventId);
      if (!ev) throw Object.assign(new Error("no_event"), { userMsg: "없음" });
      return {
        event: { name: ev.name, start: ev.start, end: ev.end },
        teams: [
          {
            name: "Ace팀",
            players: [
              { slot: 1, ign: "GmI_Ace", kills: 30, damage: 3500, deaths: 2, games: 6, chickens: 1 },
              { slot: 2, ign: "GmI_Two", kills: 15, damage: 1800, deaths: 4, games: 6, chickens: 1 },
            ],
          },
          {
            name: "Beta팀",
            players: [
              { slot: 1, ign: "GmI_Beta", kills: 22, damage: 2700, deaths: 3, games: 6, chickens: 0 },
              { slot: 2, ign: "GmI_Four", kills: 6, damage: 900, deaths: 5, games: 6, chickens: 0 },
            ],
          },
        ],
      };
    },
  };

  const api = autoMod.createAuto({
    killrace,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table, q) => {
      if (table === "clan_registry") {
        const m = /discord_id=eq\.([^&]+)/.exec(q || "");
        if (m) return clanRegistry.filter((r) => r.discord_id === decodeURIComponent(m[1]));
      }
      return [];
    },
    userOf: (req) => req.user || null,
    memberOf: async (dcId) => (dcId === "u_app_1" ? { id: 1, ign: "GmI_AppOne" } : null),
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    isOwner: (req) => !!(req.user && req.user.id === "owner_1"),
    now: () => clock,
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };
  return { ops, events, teamRows, cfgSaves, api, call, setClock: (t) => { clock = t; } };
}

test("auto: open(멱등) → signup(App JWT + Bot) → checkin → cancel(식스맨 자동승격) → launch(14명=3팀+2식스맨) → summary", async () => {
  const tiers = {
    gmi_appone: { ign: "GmI_AppOne", tier: 1, rank: 1 },
    gmi_p2: { ign: "GmI_P2", tier: 1.5, rank: 2 },
    gmi_p3: { ign: "GmI_P3", tier: 2, rank: 3 },
    gmi_p4: { ign: "GmI_P4", tier: 3, rank: 4 },
    gmi_p5: { ign: "GmI_P5", tier: 4, rank: 5 },
    gmi_p6: { ign: "GmI_P6", tier: 5, rank: 6 },
    gmi_p7: { ign: "GmI_P7", tier: 6, rank: 7 },
    gmi_p8: { ign: "GmI_P8", tier: 7, rank: 8 },
    gmi_p9: { ign: "GmI_P9", tier: 8, rank: 9 },
  };
  const { api, call, teamRows, cfgSaves } = autoWorld({ tiers });
  const hostHdr = { "x-admin-key": "host" };

  // 1) 무권한 open 거절
  assert.equal((await call(api.postOpen, { body: { title: "테스트" } })).code, 401);

  // 2) open + 멱등 재호출
  const o1 = await call(api.postOpen, {
    headers: hostHdr,
    body: { sessionId: "sess-1", title: "10회 자동 킬내기", scoring: "race", racePenalty: "none", discordChannelId: "123456789012345678" },
  });
  assert.equal(o1.code, 200);
  assert.equal(o1.body.session.status, "open");
  const o2 = await call(api.postOpen, { headers: hostHdr, body: { sessionId: "sess-1" } });
  assert.equal(o2.code, 200);
  assert.equal(o2.body.idempotent, true);

  // 3) App JWT 신청 (clan_registry + memberOf 자동 조회)
  const sApp = await call(api.postSignup, { user: { id: "u_app_1", name: "앱유저1" }, body: {} });
  assert.equal(sApp.code, 200);
  assert.equal(sApp.body.entry.pubgName, "GmI_AppOne");
  assert.equal(sApp.body.entry.clanVerified, true);
  assert.equal(sApp.body.entry.source, "app");

  // 같은 닉을 다른 디스코드 계정이 중복 신청 시 409
  const sDup = await call(api.postSignup, { headers: hostHdr, body: { discordId: "u_other", pubgName: "gmi_appone" } });
  assert.equal(sDup.code, 409);

  // 4) Bot 신청으로 13명 추가 (총 14명 확정) + 1명 sixman_wait
  for (let i = 2; i <= 14; i++) {
    const ign = i === 13 ? "GmI_Dormant" : `GmI_P${i}`;
    const r = await call(api.postSignup, {
      headers: hostHdr,
      body: { discordId: `dc_${i}`, discordName: `유저${i}`, pubgName: ign, role: "confirmed", grade: i <= 4 ? "G" : "m" },
    });
    assert.equal(r.code, 200);
  }
  const sWait = await call(api.postSignup, {
    headers: hostHdr,
    body: { discordId: "dc_wait_1", discordName: "대기1", pubgName: "GmI_Wait1", role: "sixman_wait" },
  });
  assert.equal(sWait.code, 200);
  assert.equal(sWait.body.session.counts.sixmanWait, 1);

  // 5) 체크인 (App JWT + Bot)
  const ci1 = await call(api.postCheckin, { user: { id: "u_app_1", name: "앱유저1" }, body: {} });
  assert.equal(ci1.code, 200);
  assert.equal(ci1.body.entry.checkedIn, true);
  const ci2 = await call(api.postCheckin, { headers: hostHdr, body: { discordId: "dc_2" } });
  assert.equal(ci2.code, 200);

  // 6) 확정자 1명 취소 → sixman_wait 1순위 자동 승격!
  const cn = await call(api.postCancel, { headers: hostHdr, body: { discordId: "dc_14" } });
  assert.equal(cn.code, 200);
  assert.equal(cn.body.promoted.pubgName, "GmI_Wait1");
  assert.equal(cn.body.promoted.role, "confirmed");
  assert.equal(cn.body.session.counts.confirmed, 14);
  assert.equal(cn.body.session.counts.sixmanWait, 0);

  // 7) Atomic launch (14명 → 3x4인 팀 + 2명 공식 식스맨 +5P)
  const ln = await call(api.postLaunch, { headers: hostHdr, body: { voiceRooms: ["스쿼드A", "스쿼드B", "스쿼드C"] } });
  assert.equal(ln.code, 200);
  assert.equal(ln.body.eventId, 20);
  assert.equal(ln.body.teams.length, 3);
  assert.equal(ln.body.sixmen.length, 2);
  assert.equal(ln.body.sixmen[0].honorBonusPoints, 5);
  assert.equal(ln.body.teams[0].voiceRoom, "스쿼드A");
  assert.match(ln.body.boardUrl, /killnaegi-board\.html\?event=20$/);
  assert.match(ln.body.obsUrl, /killnaegi-board\.html\?event=20&obs=1$/);
  assert.equal(teamRows.length, 3);
  assert.equal(cfgSaves.length, 1);
  assert.equal(cfgSaves[0].patch.scoring, "race");
  assert.equal(cfgSaves[0].patch.racePenalty, "none");
  assert.equal(cfgSaves[0].patch.discordChannelId, "123456789012345678");
  assert.equal(Object.keys(cfgSaves[0].patch.teamGoals).length, 3);
  assert.equal(Object.keys(cfgSaves[0].patch.teamLabels).length, 3);
  // 모든 팀 멤버 quotaPts 합 === 팀 goal
  for (const t of ln.body.teams) {
    assert.equal(t.members.reduce((s, m) => s + m.quotaPts, 0), t.goal);
  }
  // 공개 session 조회 정제 확인 (민감 키 없음)
  const pubSess = await call(api.getSession);
  assert.equal(pubSess.code, 200);
  assert.equal(pubSess.body.session.status, "live");
  assert.equal(pubSess.body.session.eventId, 20);
  assert.doesNotMatch(JSON.stringify(pubSess.body), /accountNumber|bank|realName/);

  // 8) 경기 요약 + 수능형 1~9 상대 티어
  const sum = await call(api.getPlayersSummary, { params: { eventId: "20" } });
  assert.equal(sum.code, 200);
  assert.equal(sum.body.eventId, 20);
  assert.equal(sum.body.rankings.length, 2);
  assert.equal(sum.body.players.length, 4);
  assert.equal(sum.body.players[0].ign, "GmI_Ace");
  assert.equal(sum.body.players[0].relativeTier, 1);
  assert.equal(sum.body.players[0].tierLabel, "챌린저");
  assert.equal(sum.body.players[3].relativeTier, 9);
});

test("auto: 8~11명 기본 4인 2팀+식스맨 · mode:'duo' 지정 시 듀오 · 7명 이하 거절 · schedule CRUD + tick 자동 오픈", async () => {
  const { api, call, setClock } = autoWorld({ nowMs: Date.parse("2026-12-10T18:00:00+09:00") });
  const hostHdr = { "x-admin-key": "host" };

  // 7명 이하 거절
  const players7 = Array.from({ length: 7 }, (_, i) => ({ pubgName: `P${i + 1}`, grade: "m" }));
  const r7 = await call(api.postLaunch, { headers: hostHdr, body: { players: players7 } });
  assert.equal(r7.code, 400);
  assert.equal(r7.body.error.code, "insufficient_players");

  // 9명 기본 → 2x4인 팀 + 1 식스맨
  const players9 = Array.from({ length: 9 }, (_, i) => ({ pubgName: `S${i + 1}`, grade: i < 2 ? "G" : "m" }));
  const r9Squad = await call(api.postLaunch, { headers: hostHdr, body: { players: players9 } });
  assert.equal(r9Squad.code, 200);
  assert.equal(r9Squad.body.teams.length, 2);
  assert.equal(r9Squad.body.teams[0].members.length, 4);
  assert.equal(r9Squad.body.sixmen.length, 1);

  // 9명 duo 모드 → 4x2인 팀 + 1 식스맨
  const r9Duo = await call(api.postLaunch, { headers: hostHdr, body: { players: players9, mode: "duo" } });
  assert.equal(r9Duo.code, 200);
  assert.equal(r9Duo.body.teams.length, 4);
  assert.equal(r9Duo.body.teams[0].members.length, 2);
  assert.equal(r9Duo.body.sixmen.length, 1);

  // schedule 기본값(enabled:false) → 업데이트(enabled:true) → tick 자동 오픈
  const g0 = await call(api.getSchedule, { headers: hostHdr });
  assert.equal(g0.code, 200);
  assert.equal(g0.body.schedule.enabled, false);
  assert.deepEqual(g0.body.schedule.days, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(await api.tick(), "disabled");

  const p1 = await call(api.postSchedule, { headers: hostHdr, body: { enabled: true, startHHMM: "20:30", openBeforeMin: 180 } });
  assert.equal(p1.code, 200);
  assert.equal(p1.body.schedule.enabled, true);

  // 다음 날 토요일(2026-12-12 · dow=6) 18:00 KST, 기존 live 세션을 끝낸 뒤 tick 이 자동 오픈
  const w2 = autoWorld({ nowMs: Date.parse("2026-12-12T18:00:00+09:00") });
  await w2.call(w2.api.postSchedule, { headers: hostHdr, body: { enabled: true, days: [1, 2, 3, 4, 6, 0], startHHMM: "20:30", openBeforeMin: 180 } });
  assert.equal(await w2.api.tick(), "opened");
  assert.equal(await w2.api.tick(), "already_opened_today");
  const cur = await w2.call(w2.api.getSession);
  assert.equal(cur.body.session.autoOpened, true);
  assert.equal(cur.body.session.kstDate, "2026-12-12");
  setClock(Date.parse("2026-12-12T18:05:00+09:00"));
});

// ═══════════════ 5. v2 하드닝 · 1-A / 2-A / 3-A / 단일봇 / 드롭아웃 3인 보정 ═══════════════

test("v2-2A: 공식 도메인 기본값 https://kill.mriacademy.gg 및 postLaunch URL 검증", async () => {
  assert.equal(autoMod.CLANCUP_BASE_DEFAULT, "https://kill.mriacademy.gg");
  const { api, call } = autoWorld();
  const hostHdr = { "x-admin-key": "host" };
  const players8 = Array.from({ length: 8 }, (_, i) => ({ pubgName: `GmI_Dom${i + 1}`, grade: i < 2 ? "G" : "m" }));
  const ln = await call(api.postLaunch, { headers: hostHdr, body: { players: players8 } });
  assert.equal(ln.code, 200);
  assert.equal(ln.body.boardUrl, "https://kill.mriacademy.gg/killnaegi-board.html?event=20");
  assert.equal(ln.body.obsUrl, "https://kill.mriacademy.gg/killnaegi-board.html?event=20&obs=1");
});

test("v2-보안: postSignup 웹앱 JWT — 비클랜원(not_clan_member) · 보류(hold_member_blocked) · 미등록스팀(no_registered_steam) · 휴면닉 경고(inactiveWarning)", async () => {
  const ops = new Map();
  const clanRegistry = [
    { discord_id: "u_ok", pubg_name: "GmI_RealUser", account_id: "account.real" },
    { discord_id: "u_dormant", pubg_name: "GmI_Dormant7d", account_id: "account.dorm" },
  ];
  const guildMap = {
    u_outsider: { member: false, roleIds: [] },
    u_hold: { member: true, roleIds: ["111", autoMod.HOLD_ROLE_ID] },
    u_noreg: { member: true, roleIds: ["111"] },
    u_ok: { member: true, roleIds: ["111"] },
    u_dormant: { member: true, roleIds: ["111"] },
    u_botdown: null, // 봇 일시 불가 → 비차단
  };
  const api = autoMod.createAuto({
    killrace: {},
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table, q) => {
      if (table === "clan_registry") {
        const m = /discord_id=eq\.([^&]+)/.exec(q || "");
        if (m) return clanRegistry.filter((r) => r.discord_id === decodeURIComponent(m[1]));
      }
      return [];
    },
    userOf: (req) => req.user || null,
    memberOf: async (dcId) => (dcId === "u_botdown" ? { id: 9, ign: "GmI_MemberOnly" } : null),
    clanMemberCheck: async (dcId) => (Object.prototype.hasOwnProperty.call(guildMap, dcId) ? guildMap[dcId] : null),
    checkRecentActivity: async (plat, ign) => {
      if (ign === "GmI_Dormant7d") return { inactive: true };
      if (ign === "GmI_MemberOnly") throw new Error("pubg_503");
      return { inactive: false };
    },
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    now: () => Date.parse("2026-12-10T18:00:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };
  await call(api.postOpen, { headers: { "x-admin-key": "host" }, body: { title: "보안 테스트" } });

  // 1) 비클랜원 → 403 not_clan_member
  const rOut = await call(api.postSignup, { user: { id: "u_outsider", name: "외부인" }, body: { pubgName: "GmI_RealUser" } });
  assert.equal(rOut.code, 403);
  assert.equal(rOut.body.error.code, "not_clan_member");

  // 2) 보류 역할(HOLD_ROLE) → 403 hold_member_blocked
  const rHold = await call(api.postSignup, { user: { id: "u_hold", name: "보류유저" }, body: { pubgName: "GmI_RealUser" } });
  assert.equal(rHold.code, 403);
  assert.equal(rHold.body.error.code, "hold_member_blocked");

  // 3) clan_registry · memberOf 둘 다 없는 유저가 body.pubgName 생전송 → 403 no_registered_steam
  const rNoReg = await call(api.postSignup, { user: { id: "u_noreg", name: "미등록" }, body: { pubgName: "SpoofedNick" } });
  assert.equal(rNoReg.code, 403);
  assert.equal(rNoReg.body.error.code, "no_registered_steam");

  // 4) 인증 클랜원이 다른 닉을 body로 보내도 등록된 스팀 닉(GmI_RealUser)만 사용
  const rOk = await call(api.postSignup, { user: { id: "u_ok", name: "정상유저" }, body: { pubgName: "AttemptedSpoof" } });
  assert.equal(rOk.code, 200);
  assert.equal(rOk.body.entry.pubgName, "GmI_RealUser");
  assert.equal(rOk.body.inactiveWarning, undefined);

  // 5) 7일 휴면 닉 → 신청은 비차단 통과 + entry 및 응답 양쪽에 inactiveWarning 부착
  const rDorm = await call(api.postSignup, { user: { id: "u_dormant", name: "휴면유저" }, body: {} });
  assert.equal(rDorm.code, 200);
  assert.equal(rDorm.body.inactiveWarning, "최근 7일 전적이 없는 닉이에요. 실제 플레이하는 스팀 닉인지 확인해 주세요!");
  assert.equal(rDorm.body.entry.inactiveWarning, "최근 7일 전적이 없는 닉이에요. 실제 플레이하는 스팀 닉인지 확인해 주세요!");

  // 6) 봇 조회 불가(null) + checkRecentActivity throw → memberOf 검증 닉으로 정상 신청(비차단)
  const rFallback = await call(api.postSignup, { user: { id: "u_botdown", name: "멤버유저" }, body: {} });
  assert.equal(rFallback.code, 200);
  assert.equal(rFallback.body.entry.pubgName, "GmI_MemberOnly");
  assert.equal(rFallback.body.inactiveWarning, undefined);
});

test("v2-단일봇알림: autoManaged→notifyInServer:false 기본 저장 · killrace-live 중복 알림 차단 · opt-in 시 허용", async () => {
  // 1) normEventConfig 보존 검증
  const cAuto = KT.normEventConfig({ autoManaged: true, discordChannelId: "123456789012345678" }, 20);
  assert.equal(cAuto.autoManaged, true);
  assert.equal(cAuto.notifyInServer, false);
  const cAutoOptIn = KT.normEventConfig({ autoManaged: true, notifyInServer: true }, 20);
  assert.equal(cAutoOptIn.autoManaged, true);
  assert.equal(cAutoOptIn.notifyInServer, true);
  const cManualOff = KT.normEventConfig({ notifyInServer: false }, 20);
  assert.equal(cManualOff.autoManaged, false);
  assert.equal(cManualOff.notifyInServer, false);

  // 2) postLaunch 가 autoManaged:true, notifyInServer:false 기본 저장 (b.notifyInServer:true 시 true)
  const w = autoWorld();
  const hostHdr = { "x-admin-key": "host" };
  const players8 = Array.from({ length: 8 }, (_, i) => ({ pubgName: `GmI_N${i + 1}`, grade: "m" }));
  await w.call(w.api.postLaunch, { headers: hostHdr, body: { players: players8, discordChannelId: "123456789012345678" } });
  assert.equal(w.cfgSaves[0].patch.autoManaged, true);
  assert.equal(w.cfgSaves[0].patch.notifyInServer, false);

  await w.call(w.api.postLaunch, { headers: hostHdr, body: { players: players8, discordChannelId: "123456789012345678", notifyInServer: true } });
  assert.equal(w.cfgSaves[1].patch.autoManaged, true);
  assert.equal(w.cfgSaves[1].patch.notifyInServer, true);

  // 3) killrace-live.cjs: notifyInServer === false 면 discordChannelId 가 있어도 notifyDiscord 0회 호출
  const ev = { id: 21, name: "자동 21회", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  let liveCfg = KT.normEventConfig({ autoManaged: true, notifyInServer: false, discordChannelId: "123456789012345678" }, 21);
  const sent = [];
  const liveApi = liveMod.createLive({
    killrace: {
      currentEvent: async () => ev,
      loadConfig: async () => liveCfg,
      aggregate: async () => ({ warn: [] }),
      board: async () => ({
        event: ev,
        teams: [{ name: "만두팀", rank: 1, total: 150, goal: 130, reachedAt: ev.start + 60 * MIN, games: 5, lastEnd: ev.start + 60 * MIN, excludedGames: [] }],
      }),
    },
    isAdmin: () => true,
    now: () => ev.start + 65 * MIN,
    store: { load: async () => null, save: async () => {} },
    notifyDiscord: async (ch, txt) => { sent.push([ch, txt]); },
    log: { log() {}, warn() {}, error() {} },
  });

  await liveApi.run("auto", { ev });
  assert.equal(sent.length, 0);

  // notifyInServer: true 로 전환하면 1회 정상 발송
  liveCfg = KT.normEventConfig({ autoManaged: true, notifyInServer: true, discordChannelId: "123456789012345678" }, 21);
  await liveApi.run("auto", { ev });
  assert.equal(sent.length, 1);
});

test("v2-1A: canOpen 플래그 · KST 일 3회 상한(daily_limit_reached) · 오너/강제호스트 예외 · 다음 날 리셋", async () => {
  const ops = new Map();
  let clock = Date.parse("2026-12-10T14:00:00+09:00");
  const api = autoMod.createAuto({
    killrace: {},
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    userOf: (req) => req.user || null,
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    isOwner: (req) => !!(req.user && req.user.id === "owner_1"),
    isOpener: async (req) => !!(req.user && req.user.id === "opener_1"),
    now: () => clock,
    log: { log() {}, warn() {}, error() {} },
  });
  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  // 1) GET /session canOpen 플래그
  assert.equal((await call(api.getSession)).body.canOpen, false);
  assert.equal((await call(api.getSession, { user: { id: "regular_1", name: "일반" } })).body.canOpen, false);
  assert.equal((await call(api.getSession, { user: { id: "opener_1", name: "진행가능" } })).body.canOpen, true);
  assert.equal((await call(api.getSession, { user: { id: "owner_1", name: "오너" } })).body.canOpen, true);
  assert.equal((await call(api.getSession, { headers: { "x-admin-key": "host" } })).body.canOpen, true);

  // 2) opener_1 이 같은 KST 날에 3회까지 오픈 가능 (직전 세션 종료 후 다음 세션 오픈)
  for (let i = 1; i <= 3; i++) {
    const r = await call(api.postOpen, { user: { id: "opener_1", name: "진행가능" }, body: { title: `번개 ${i}회` } });
    assert.equal(r.code, 200, `open #${i}`);
    // 세션 종료 처리
    const cur = ops.get(autoMod.AUTO_CURRENT_KEY);
    cur.status = "finished";
    ops.set(autoMod.AUTO_CURRENT_KEY, cur);
  }

  // 3) 4번째 오픈 시도 → 409 daily_limit_reached (limit: 3) — opener 는 force:true 여도 차단
  const r4 = await call(api.postOpen, { user: { id: "opener_1", name: "진행가능" }, body: { title: "번개 4회", force: true } });
  assert.equal(r4.code, 409);
  assert.equal(r4.body.error.code, "daily_limit_reached");
  assert.equal(r4.body.error.limit, 3);

  // 4) Host 도 force 없으면 3회 상한 적용 · Host + force:true 는 우회 허용 · Owner 도 우회 허용
  const rHostNoForce = await call(api.postOpen, { headers: { "x-admin-key": "host" }, body: { title: "호스트4회" } });
  assert.equal(rHostNoForce.code, 409);
  assert.equal(rHostNoForce.body.error.code, "daily_limit_reached");

  const rHostForce = await call(api.postOpen, { headers: { "x-admin-key": "host" }, body: { title: "호스트강제", force: true } });
  assert.equal(rHostForce.code, 200);
  const curF = ops.get(autoMod.AUTO_CURRENT_KEY);
  curF.status = "finished";
  ops.set(autoMod.AUTO_CURRENT_KEY, curF);

  const rOwner = await call(api.postOpen, { user: { id: "owner_1", name: "오너" }, body: { title: "오너추가" } });
  assert.equal(rOwner.code, 200);
  const curO = ops.get(autoMod.AUTO_CURRENT_KEY);
  curO.status = "finished";
  ops.set(autoMod.AUTO_CURRENT_KEY, curO);

  // 5) 다음 KST 날(2026-12-11) 00:05 KST → 카운트 리셋되어 opener_1 재오픈 성공
  clock = Date.parse("2026-12-11T00:05:00+09:00");
  const rNextDay = await call(api.postOpen, { user: { id: "opener_1", name: "진행가능" }, body: { title: "다음날 1회" } });
  assert.equal(rNextDay.code, 200);
});

test("v2-3A: racePenalty:'tier_scaled' — G/tier<=2(-4) vs m/I(-2) 차등 감점 저장 및 실집계·점수판 반영", async () => {
  // 1) open · schedule · launch 모두 tier_scaled 허용 + teamSlotPenalties 저장 검증
  const tiers = {
    gmi_t1: { ign: "GmI_T1", tier: 1, rank: 1 },
    gmi_t2: { ign: "GmI_T2", tier: 2, rank: 2 },
    gmi_t5: { ign: "GmI_T5", tier: 5, rank: 5 },
    gmi_t7: { ign: "GmI_T7", tier: 7, rank: 7 },
  };
  const w = autoWorld({ tiers });
  const hostHdr = { "x-admin-key": "host" };

  const schRes = await w.call(w.api.postSchedule, { headers: hostHdr, body: { racePenalty: "tier_scaled" } });
  assert.equal(schRes.code, 200);
  assert.equal(schRes.body.schedule.racePenalty, "tier_scaled");

  const openRes = await w.call(w.api.postOpen, { headers: hostHdr, body: { title: "차등감점 판", racePenalty: "tier_scaled" } });
  assert.equal(openRes.code, 200);
  assert.equal(openRes.body.session.racePenalty, "tier_scaled");

  const players8 = [
    { pubgName: "GmI_T1", grade: "G", tier: 1 },
    { pubgName: "GmI_T2", grade: "m", tier: 2 },
    { pubgName: "GmI_GOnly", grade: "G" },
    { pubgName: "GmI_T5", grade: "m", tier: 5 },
    { pubgName: "GmI_T7", grade: "I", tier: 7 },
    { pubgName: "GmI_Low1", grade: "I" },
    { pubgName: "GmI_Low2", grade: "m" },
    { pubgName: "GmI_Low3", grade: "I" },
  ];
  const ln = await w.call(w.api.postLaunch, { headers: hostHdr, body: { players: players8, racePenalty: "tier_scaled" } });
  assert.equal(ln.code, 200);
  assert.equal(w.cfgSaves[0].patch.racePenalty, "tier_scaled");
  const savedPens = w.cfgSaves[0].patch.teamSlotPenalties;
  assert.ok(savedPens && Object.keys(savedPens).length === 2);
  const expectedPenByIgn = {
    GmI_T1: 5,
    GmI_T2: 4,
    GmI_GOnly: 2, // 배치 전(null) → 임시 7T 기준 -2 (q_1797159)
    GmI_T5: 3,
    GmI_T7: 2,
    GmI_Low1: 2,
    GmI_Low2: 2,
    GmI_Low3: 2,
  };
  for (const team of ln.body.teams) {
    const arr = savedPens[team.name];
    assert.equal(arr.length, 4);
    team.members.forEach((m, idx) => {
      const expected = expectedPenByIgn[m.ign];
      assert.equal(arr[idx], expected, `${m.ign} penalty`);
      assert.equal(m.deathPenalty, expected);
    });
  }

  // 2) killrace.cjs aggregate() + buildBoard() 실집계 검증: G(-4) 1명 + I(-2) 1명 사망 = 총 -6점
  const ev = { id: 30, name: "30회 차등감점", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const teamMembers = [
    { slot: 1, ign: "GmI_G", accountId: "account.g1" },
    { slot: 2, ign: "GmI_M1", accountId: "account.m1" },
    { slot: 3, ign: "GmI_M2", accountId: "account.m2" },
    { slot: 4, ign: "GmI_I", accountId: "account.i1" },
  ];
  const savedMatches = [];
  const rawCfg = {
    scoring: "race",
    racePenalty: "tier_scaled",
    teamGoals: { "1팀": 120 },
    teamSlotPenalties: { "1팀": [4, 2, 2, 2] },
    lateRevive: "off",
  };
  const kr = killraceMod.createKillrace({
    sbSelect: async (table, q) => {
      if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
      if (table === "event_teams") return [{ team_name: "1팀", platform: "steam", members: teamMembers }];
      if (table === "ops_state" && String(q).includes("killrace%3Aevent%3A30")) return [{ value: rawCfg }];
      if (table === "event_matches") return savedMatches;
      return [];
    },
    sbUpsert: async (table, rows) => {
      if (table === "event_matches") {
        savedMatches.length = 0;
        savedMatches.push(...(Array.isArray(rows) ? rows : [rows]));
      }
      return rows;
    },
    sbPatch: async () => {},
    pubgGet: async (path) => {
      const ids = decodeURIComponent(path.split("=")[1]).split(",");
      return { data: ids.map((id) => makePlayer(id, id, ["m_ts_1"])) };
    },
    pubgMatch: async () => ({
      createdAt: new Date(ev.start + 10 * MIN).toISOString(),
      duration: 1200,
      mapName: "Baltic_Main",
      mode: "squad",
      matchType: "official",
      rosters: [{ rank: 2, pids: ["p1", "p2", "p3", "p4"] }],
      parts: {
        // 총 10킬 + 딜 1000(+10) = 20점 · 슬롯1(G,-4) 사망 + 슬롯4(I,-2) 사망 = -6점 → 14점!
        p1: { accountId: "account.g1", name: "GmI_G", kills: 5, damageDealt: 500, winPlace: 2, deathType: "byplayer", timeSurvived: 1000 },
        p2: { accountId: "account.m1", name: "GmI_M1", kills: 3, damageDealt: 300, winPlace: 2, deathType: "alive", timeSurvived: 1200 },
        p3: { accountId: "account.m2", name: "GmI_M2", kills: 2, damageDealt: 200, winPlace: 2, deathType: "alive", timeSurvived: 1200 },
        p4: { accountId: "account.i1", name: "GmI_I", kills: 0, damageDealt: 0, winPlace: 2, deathType: "byplayer", timeSurvived: 800 },
      },
    }),
    now: () => ev.start + 40 * MIN,
    sleep: async () => {},
    playersGapMs: 0,
    log: { log() {}, warn() {}, error() {} },
  });

  const agg = await kr.aggregate({ deathMode: "deathType" });
  assert.equal(agg.teams[0].games[0].penalty, 6);
  assert.equal(agg.teams[0].games[0].score, 14);
  assert.equal(agg.teams[0].total, 14);

  const board = await kr.board({ eventId: 30 });
  assert.equal(board.race.penalty, "tier_scaled");
  assert.equal(board.teams[0].total, 14);
  assert.equal(board.teams[0].rows[0].penalty, 6);
  assert.equal(board.teams[0].rows[0].score, 14);

  // 비교: racePenalty === "none" 은 여전히 감점 0 (20점 그대로)
  assert.equal(KT.raceScore(10, 1000, 2, 6, false, { penalty: "none" }), 20);
  assert.equal(KT.raceScore(10, 1000, 2, 6, false, { penalty: "tier_scaled" }), 14);
});

test("v2-드롭아웃: POST /dropout 식스맨 투입(sub_deployed) · 3인 보정(fallback_3man ×1.18 [4,3,2]) 실집계·보드 반영", async () => {
  // 1) POST /dropout — 식스맨 투입(sub_deployed) 및 3인 폴백(fallback_3man)
  const ops = new Map();
  const teamStore = new Map();
  const cfgStore = new Map();
  const subCalls = [];
  let nextEvId = 40;
  const events = new Map();
  const hostHdr = { "x-admin-key": "host" };

  const krMock = {
    createEvent: async ({ name, start, end }) => {
      const ev = { id: nextEvId++, name, start, end };
      events.set(ev.id, ev);
      return ev;
    },
    registerTeam: async ({ eventId, teamName, platform, igns }) => {
      const members = igns.map((ign, i) => ({ slot: i + 1, ign, accountId: `account.${ign}` }));
      const list = teamStore.get(eventId) || [];
      const filtered = list.filter((t) => t.name !== teamName);
      filtered.push({ name: teamName, platform, members, subs: [] });
      teamStore.set(eventId, filtered);
      return { ev: events.get(eventId), name: teamName, platform, members, count: filtered.length, replaced: false, inactiveWarnings: [] };
    },
    loadTeams: async (eventId) => teamStore.get(eventId) || [],
    loadConfig: async (eventId) => KT.normEventConfig(cfgStore.get(eventId) || {}, eventId),
    saveConfig: async (eventId, patch) => {
      const merged = { ...(cfgStore.get(eventId) || {}), ...patch };
      cfgStore.set(eventId, merged);
      return KT.normEventConfig(merged, eventId);
    },
    setSub: async ({ eventId, teamName, slot, ign }) => {
      subCalls.push({ eventId, teamName, slot, ign });
      return { ev: events.get(eventId), name: teamName, slot, sub: { ign, accountId: `account.${ign}` } };
    },
  };

  const api = autoMod.createAuto({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    userOf: (req) => req.user || null,
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    isOwner: (req) => !!(req.user && req.user.id === "owner_1"),
    now: () => Date.parse("2026-12-10T20:30:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });
  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  // 비권한 호출 401
  assert.equal((await call(api.postDropout, { body: { droppedIgn: "GmI_A" } })).code, 401);

  // 9명 런치 → 2팀(1팀, 2팀) + 식스맨 1명
  const players9 = Array.from({ length: 9 }, (_, i) => ({ pubgName: `GmI_D${i + 1}`, grade: i < 2 ? "G" : "m" }));
  const ln = await call(api.postLaunch, { headers: hostHdr, body: { players: players9 } });
  assert.equal(ln.code, 200);
  const team1 = ln.body.teams[0];
  const team2 = ln.body.teams[1];
  const sixman = ln.body.sixmen[0];

  // A) replacementIgn 제공 → sub_deployed (setSub 호출 + session.teams 갱신)
  const dropSub = await call(api.postDropout, {
    headers: hostHdr,
    body: { teamName: team1.displayName, droppedIgn: team1.members[3].ign, replacementIgn: sixman.ign },
  });
  assert.equal(dropSub.code, 200);
  assert.equal(dropSub.body.action, "sub_deployed");
  assert.equal(dropSub.body.eventId, 40);
  assert.equal(dropSub.body.teamName, team1.name);
  assert.equal(dropSub.body.replacementIgn, sixman.ign);
  assert.equal(subCalls.length, 1);
  assert.equal(subCalls[0].teamName, team1.name);
  assert.equal(subCalls[0].slot, 4);
  assert.equal(subCalls[0].ign, sixman.ign);

  const sessAfterSub = (await call(api.getSession)).body.session;
  assert.ok(sessAfterSub.teams[0].members.some((m) => m.ign === sixman.ign));

  // B) replacementIgn 생략 + teamName 생략 → droppedIgn 으로 팀 자동 탐색 → fallback_3man 저장
  const drop3 = await call(api.postDropout, {
    headers: hostHdr,
    body: { droppedIgn: team2.members[1].ign },
  });
  assert.equal(drop3.code, 200);
  assert.equal(drop3.body.action, "fallback_3man");
  assert.equal(drop3.body.eventId, 40);
  assert.equal(drop3.body.teamName, team2.name);
  assert.deepEqual(drop3.body.override, { teamSize: 3, scoreMultiplier: 1.18, slotPenalty: [4, 3, 2] });
  assert.deepEqual(cfgStore.get(40).teamOverrides[team2.name], { teamSize: 3, scoreMultiplier: 1.18, slotPenalty: [4, 3, 2] });

  const sessAfter3 = (await call(api.getSession)).body.session;
  assert.equal(sessAfter3.teams[1].fallback3Man, true);

  // 2) killrace.cjs 실집계 + buildBoard 3인 보정(teamSize:3 · slotPenalty:[4,3,2] · scoreMultiplier:1.18 · 이탈 -10 유지)
  const ev = { id: 41, name: "41회 3인보정", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const team4Members = [
    { slot: 1, ign: "GmI_S1", accountId: "account.s1" },
    { slot: 2, ign: "GmI_S2_Drop", accountId: "account.s2" },
    { slot: 3, ign: "GmI_S3", accountId: "account.s3" },
    { slot: 4, ign: "GmI_S4", accountId: "account.s4" },
  ];
  const savedRows = [];
  const rawCfg3 = {
    scoring: "race",
    racePenalty: "stored",
    teamGoals: { "2팀": 110 },
    teamOverrides: { "2팀": { teamSize: 3, scoreMultiplier: 1.18, slotPenalty: [4, 3, 2] } },
    lateRevive: "off",
  };
  const kr3 = killraceMod.createKillrace({
    sbSelect: async (table, q) => {
      if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
      if (table === "event_teams") return [{ team_name: "2팀", platform: "steam", members: team4Members }];
      if (table === "ops_state" && String(q).includes("killrace%3Aevent%3A41")) return [{ value: rawCfg3 }];
      if (table === "event_matches") return savedRows;
      return [];
    },
    sbUpsert: async (table, rows) => {
      if (table === "event_matches") {
        savedRows.length = 0;
        savedRows.push(...(Array.isArray(rows) ? rows : [rows]));
      }
      return rows;
    },
    sbPatch: async () => {},
    pubgGet: async (path) => {
      const ids = decodeURIComponent(path.split("=")[1]).split(",");
      // 슬롯2(s2)는 결원 — 슬롯 1, 3, 4 세 명만 m_3man 플레이
      return { data: ids.map((id) => makePlayer(id, id, id === "account.s2" ? [] : ["m_3man"])) };
    },
    pubgMatch: async () => ({
      createdAt: new Date(ev.start + 15 * MIN).toISOString(),
      duration: 1200,
      mapName: "Baltic_Main",
      mode: "squad",
      matchType: "official",
      rosters: [{ rank: 1, pids: ["p1", "p3", "p4"] }],
      parts: {
        // 10킬 + 딜 800(+8) + 치킨(+8) = 26점 · 슬롯4(3인 중 3번째 = -2) 사망 → 기본 24점 × 1.18 = 28.32 → 반올림 28점!
        p1: { accountId: "account.s1", name: "GmI_S1", kills: 5, damageDealt: 400, winPlace: 1, deathType: "alive", timeSurvived: 1200 },
        p3: { accountId: "account.s3", name: "GmI_S3", kills: 3, damageDealt: 250, winPlace: 1, deathType: "alive", timeSurvived: 1200 },
        p4: { accountId: "account.s4", name: "GmI_S4", kills: 2, damageDealt: 150, winPlace: 1, deathType: "byplayer", timeSurvived: 900 },
      },
    }),
    now: () => ev.start + 45 * MIN,
    sleep: async () => {},
    playersGapMs: 0,
    log: { log() {}, warn() {}, error() {} },
  });

  const agg3 = await kr3.aggregate({ deathMode: "deathType" });
  assert.equal(agg3.teams[0].games.length, 1);
  assert.equal(agg3.teams[0].games[0].penalty, 2); // 3인 슬롯 [1,3,4] → [4,3,2] 중 4번 = 2
  assert.equal(agg3.teams[0].games[0].score, Math.round(24 * 1.18)); // 28
  assert.equal(agg3.teams[0].total, 28);

  const board3 = await kr3.board({ eventId: 41 });
  assert.equal(board3.teams[0].fallback3Man, true);
  assert.equal(board3.teams[0].total, 28);

  // 이탈(-10) 및 음수/0 점수는 ×1.18 배수 미적용 확인
  const leaveScore = KT.scoreGame({
    members: [{ slot: 1, kills: 5, damage: 500 }, { slot: 2, kills: 3, damage: 300 }, { slot: 3, kills: 2, damage: 200 }],
    deadSlots: [],
    place: 2,
    leave: true,
    slotPenalty: [4, 3, 2],
    scoreMultiplier: 1.18,
  });
  assert.equal(leaveScore.score, -10);
  const negScore = KT.scoreGame({
    members: [{ slot: 1, kills: 0, damage: 0 }, { slot: 2, kills: 0, damage: 0 }, { slot: 3, kills: 0, damage: 0 }],
    deadSlots: [1, 2],
    place: 10,
    slotPenalty: [4, 3, 2],
    scoreMultiplier: 1.18,
  });
  assert.equal(negScore.penalty, 7);
  assert.equal(negScore.score, -7); // 음수는 ×1.18 안 곱함
});

test("공식/베타 시즌 전적 우선순위: 공식(event_id>=10) 보유자는 공식 전적 우선, 미보유자만 베타(1~8회) 폴백", async () => {
  assert.equal(autoMod.OFFICIAL_SINCE_EVENT_ID, 10);

  // 1) 순수 헬퍼 resolveCareerBySeason 검증
  const map = autoMod.resolveCareerBySeason({
    officialPlayers: [
      { ign: "GmI_Both", aka: ["OldBoth"], games: 12, kills: 60, damage: 7200, killsPerGame: 5, damagePerGame: 600, teamTopKills: 6 },
    ],
    betaPlayers: [
      { ign: "GmI_Both", aka: [], games: 20, kills: 10, damage: 1500, killsPerGame: 0.5, damagePerGame: 75, teamTopKills: 0 },
      { ign: "GmI_BetaOnly", aka: ["BetaAlt"], games: 15, kills: 45, damage: 5250, killsPerGame: 3, damagePerGame: 350, teamTopKills: 5 },
    ],
  });
  assert.equal(map.get("gmi_both").careerSeason, "official");
  assert.equal(map.get("gmi_both").killsPerGame, 5);
  assert.equal(map.get("oldboth").careerSeason, "official");
  assert.equal(map.get("gmi_betaonly").careerSeason, "beta");
  assert.equal(map.get("gmi_betaonly").killsPerGame, 3);
  assert.equal(map.get("betaalt").careerSeason, "beta");

  // 2) postLaunch 통합: 공식 전적(event_id=10, 10판 고화력) vs 베타 전적(event_id=5, 10판 저화력) vs 베타 전용(event_id=5, 10판)
  const empRows = [];
  const emRows = [];
  for (let i = 1; i <= 10; i++) {
    // 베타(event 5): GmI_Both 는 약체(0킬 50딜), GmI_BetaOnly 는 중위(3킬 350딜)
    emRows.push({ event_id: 5, team_name: "1팀", match_id: `b${i}`, seq: i, leave_flag: false, revive: null });
    empRows.push({ event_id: 5, team_name: "1팀", match_id: `b${i}`, account_id: "account.both", ign: "GmI_Both", kills: 0, damage: 50, bot_kills: 0, bot_dmg: 0, dead: true, started_at: `2026-10-08T12:${String(i).padStart(2, "0")}:00Z` });
    empRows.push({ event_id: 5, team_name: "1팀", match_id: `b${i}`, account_id: "account.beta", ign: "GmI_BetaOnly", kills: 3, damage: 350, bot_kills: 0, bot_dmg: 0, dead: true, started_at: `2026-10-08T12:${String(i).padStart(2, "0")}:00Z` });
    // 공식(event 10): GmI_Both 만 출전 · 강체(6킬 700딜)
    emRows.push({ event_id: 10, team_name: "1팀", match_id: `o${i}`, seq: i, leave_flag: false, revive: null });
    empRows.push({ event_id: 10, team_name: "1팀", match_id: `o${i}`, account_id: "account.both", ign: "GmI_Both", kills: 6, damage: 700, bot_kills: 0, bot_dmg: 0, dead: false, started_at: `2026-12-10T12:${String(i).padStart(2, "0")}:00Z` });
  }

  const ops = new Map();
  const krMock = {
    createEvent: async ({ name, start, end }) => ({ id: 50, name, start, end, season: "official" }),
    registerTeam: async ({ eventId, teamName, platform, igns }) => ({ ev: { id: eventId }, name: teamName, platform, members: igns.map((ign, i) => ({ slot: i + 1, ign })) }),
    saveConfig: async (_id, patch) => patch,
    loadConfig: async () => ({}),
    loadTeams: async () => [],
  };
  const api = autoMod.createAuto({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table, q) => {
      if (table === "event_match_players") {
        const off = Number((/offset=(\d+)/.exec(q) || [, 0])[1]);
        const lim = Number((/limit=(\d+)/.exec(q) || [, 1000])[1]);
        return empRows.slice(off, off + lim);
      }
      if (table === "event_matches") {
        const off = Number((/offset=(\d+)/.exec(q) || [, 0])[1]);
        const lim = Number((/limit=(\d+)/.exec(q) || [, 1000])[1]);
        return emRows.slice(off, off + lim);
      }
      return [];
    },
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    now: () => Date.parse("2026-12-11T20:30:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });

  const players8 = [
    { pubgName: "GmI_Both", grade: "m" },
    { pubgName: "GmI_BetaOnly", grade: "m" },
    { pubgName: "GmI_Fresh1", grade: "m" },
    { pubgName: "GmI_Fresh2", grade: "m" },
    { pubgName: "GmI_Fresh3", grade: "m" },
    { pubgName: "GmI_Fresh4", grade: "m" },
    { pubgName: "GmI_Fresh5", grade: "m" },
    { pubgName: "GmI_Fresh6", grade: "m" },
  ];
  const res = fakeRes();
  await api.postLaunch({ headers: { "x-admin-key": "host" }, body: { players: players8 } }, res);
  assert.equal(res.code, 200);
  const allMembers = res.body.teams.flatMap((t) => t.members);
  const bothMem = allMembers.find((m) => m.ign === "GmI_Both");
  const betaMem = allMembers.find((m) => m.ign === "GmI_BetaOnly");
  const freshMem = allMembers.find((m) => m.ign === "GmI_Fresh1");

  assert.equal(bothMem.careerSeason, "official");
  assert.equal(betaMem.careerSeason, "beta");
  assert.equal(freshMem.careerSeason, undefined);
  // 공식 전적(7킬 850딜)이 반영된 GmI_Both 가 베타(6킬 700딜) GmI_BetaOnly 보다 CPS가 높고, 둘 다 전적 없는 동등급 신규(Fresh1)보다 높음
  assert.ok(bothMem.cps > betaMem.cps, `expected official Both(${bothMem.cps}) > beta BetaOnly(${betaMem.cps})`);
  assert.ok(betaMem.cps > freshMem.cps, `expected beta BetaOnly(${betaMem.cps}) > fresh(${freshMem.cps})`);
});

test("B6 · postSignup host=true(디코 1-Tap x-admin-key): checkRecentActivity 휴면 경고 반환 및 활성 전환 시 경고 해제", async () => {
  const ops = new Map();
  let dormantState = true;
  const checked = [];
  const api = autoMod.createAuto({
    killrace: {},
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table) => (table === "clan_registry" ? [{ discord_id: "dc_dorm", pubg_name: "GmI_DormantBot", account_id: "account.d1" }] : []),
    checkRecentActivity: async (plat, ign) => {
      checked.push([plat, ign]);
      return { inactive: ign === "GmI_DormantBot" ? dormantState : false };
    },
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host",
    now: () => Date.parse("2026-12-11T19:00:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: { "x-admin-key": "host" }, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  await call(api.postOpen, { body: { title: "B6 디코 휴면 테스트" } });

  // 1) host=true(디코 봇 x-admin-key)로 휴면 유저 신청 → inactiveWarning 부착
  const r1 = await call(api.postSignup, { body: { discordId: "dc_dorm", discordName: "휴면클랜원", pubgName: "GmI_DormantBot", source: "discord" } });
  assert.equal(r1.code, 200);
  assert.deepEqual(checked, [["steam", "GmI_DormantBot"]]);
  assert.equal(r1.body.inactiveWarning, autoMod.INACTIVE_WARNING_MSG);
  assert.equal(r1.body.entry.inactiveWarning, autoMod.INACTIVE_WARNING_MSG);

  // 2) 활성 유저(host=true) 신청 → inactiveWarning 없음
  const r2 = await call(api.postSignup, { body: { discordId: "dc_active", discordName: "활성클랜원", pubgName: "GmI_ActiveBot", source: "discord" } });
  assert.equal(r2.code, 200);
  assert.equal(r2.body.inactiveWarning, undefined);
  assert.equal(r2.body.entry.inactiveWarning, undefined);

  // 3) 휴면 유저가 판을 뛴 뒤 재신청(host=true) → 기존 entry의 inactiveWarning 정상 해제
  dormantState = false;
  const r3 = await call(api.postSignup, { body: { discordId: "dc_dorm", discordName: "휴면클랜원", pubgName: "GmI_DormantBot", source: "discord" } });
  assert.equal(r3.code, 200);
  assert.equal(r3.body.updated, true);
  assert.equal(r3.body.inactiveWarning, undefined);
  assert.equal(r3.body.entry.inactiveWarning, undefined);
});

// ═══════════════ 5. v4.1 — 45기 텟생 안전 기본 티어 · 음성방 딥링크 · DM 요약 연동 ═══════════════

test("v4.1 순수 헬퍼: isRookiePlayer · normDiscordVoiceUrl 엄격 검증 · balancer 기존 텟생 prior 불변", () => {
  const balancerMod = require("../killrace-balancer.cjs");
  assert.equal(balancerMod.CLAN_GRADE_PRIOR["텟생"], 4.0);
  assert.equal(autoMod.ROOKIE_SAFE_TIER, 7);
  assert.equal(autoMod.tierToCpsPrior(7), 3.2);

  // isRookiePlayer: 확실한 텟생/45기/rookie 및 명시 플래그
  assert.equal(autoMod.isRookiePlayer({ isRookie: true }), true);
  assert.equal(autoMod.isRookiePlayer({ grade: "텟생" }), true);
  assert.equal(autoMod.isRookiePlayer({ grade: "45기 텟생" }), true);
  assert.equal(autoMod.isRookiePlayer({ grade: "45기" }), true);
  assert.equal(autoMod.isRookiePlayer({ grade: "45" }), true);
  assert.equal(autoMod.isRookiePlayer({ clanGrade: "ROOKIE" }), true);
  assert.equal(autoMod.isRookiePlayer({ grade: "m" }), false);
  assert.equal(autoMod.isRookiePlayer({ grade: "G" }), false);
  assert.equal(autoMod.isRookiePlayer({ grade: "I" }), false);
  assert.equal(autoMod.isRookiePlayer({ grade: "44기" }), false);
  assert.equal(autoMod.isRookiePlayer({ grade: "145" }), false);
  assert.equal(autoMod.isRookiePlayer(null), false);

  // 첫 참가자(전적 0판) + tier>=7 + isFirstTime:true
  assert.equal(autoMod.isRookiePlayer({ tier: 7, isFirstTime: true }, null), true);
  assert.equal(autoMod.isRookiePlayer({ tier: 8, isFirstTime: true }, { games: 0 }), true);
  assert.equal(autoMod.isRookiePlayer({ tier: 7, isFirstTime: true }, { games: 2 }), false);
  assert.equal(autoMod.isRookiePlayer({ tier: 6, isFirstTime: true }, null), false);
  assert.equal(autoMod.isRookiePlayer({ tier: 7, isFirstTime: false }, null), false);

  // normDiscordVoiceUrl: 오직 https://discord.com/channels/<5..25d>/<5..25d> 만 허용
  assert.equal(
    autoMod.normDiscordVoiceUrl("https://discord.com/channels/1234567890/9876543210"),
    "https://discord.com/channels/1234567890/9876543210"
  );
  assert.equal(
    autoMod.normDiscordVoiceUrl("  https://discord.com/channels/123456789012345678/987654321098765432  "),
    "https://discord.com/channels/123456789012345678/987654321098765432"
  );
  assert.equal(autoMod.normDiscordVoiceUrl("javascript:alert(1)"), null);
  assert.equal(autoMod.normDiscordVoiceUrl("https://evil.com/channels/1234567890/9876543210"), null);
  assert.equal(autoMod.normDiscordVoiceUrl("http://discord.com/channels/1234567890/9876543210"), null);
  assert.equal(autoMod.normDiscordVoiceUrl("https://discord.com/channels/1234567890/9876543210?x=1"), null);
  assert.equal(autoMod.normDiscordVoiceUrl("https://discord.com/channels/1234567890/9876543210/555555"), null);
  assert.equal(autoMod.normDiscordVoiceUrl("https://discord.com/channels/1234/9876543210"), null);
  assert.equal(autoMod.normDiscordVoiceUrl(""), null);
  assert.equal(autoMod.normDiscordVoiceUrl(null), null);
});

test("v4.1 HTTP 통합: 45기 텟생 안전 기본 티어(7 / CPS 3.2) · 음성방 딥링크 XSS 차단 · getPlayersSummary 공개 PII 차단 vs 호스트 discordId", async () => {
  const ops = new Map();
  const cfgStore = new Map();
  const registeredTeams = [];
  const hostHdr = { "x-admin-key": "host" };

  const krMock = {
    createEvent: async ({ name, start, end }) => ({ id: 60, name, start, end, season: "official" }),
    registerTeam: async ({ eventId, teamName, platform, igns }) => {
      const t = { eventId, teamName, platform, igns };
      registeredTeams.push(t);
      return { ev: { id: eventId }, name: teamName, platform, members: igns.map((ign, i) => ({ slot: i + 1, ign })) };
    },
    saveConfig: async (id, patch) => {
      cfgStore.set(id, { ...(cfgStore.get(id) || {}), ...patch });
      return cfgStore.get(id);
    },
    loadConfig: async (id) => cfgStore.get(id) || {},
    board: async ({ eventId }) => {
      const cfg = cfgStore.get(eventId) || {};
      const evTeams = registeredTeams.filter((t) => t.eventId === eventId);
      return {
        event: { id: eventId, name: "60회 45기 텟생 킬내기", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z"), season: "official" },
        scoring: "race",
        race: { penalty: "none" },
        prizePoolKrw: 40000,
        prizeSplitMode: "attainment",
        teams: evTeams.map((t, i) => ({
          rank: i + 1,
          name: (cfg.teamLabels && cfg.teamLabels[t.teamName]) || t.teamName,
          rawName: t.teamName,
          total: 120 - i * 10,
          goal: (cfg.teamGoals && cfg.teamGoals[t.teamName]) || 120,
          reachedAt: null,
          progress: 100 - i * 10,
          games: 5,
          kills: 30 - i * 4,
          damage: 3200,
          chickens: 1,
          members: t.igns.map((ign, mi) => ({ slot: mi + 1, ign })),
          rows: [],
        })),
      };
    },
    players: async ({ eventId }) => {
      const cfg = cfgStore.get(eventId) || {};
      const evTeams = registeredTeams.filter((t) => t.eventId === eventId);
      return {
        teams: evTeams.map((t) => ({
          name: (cfg.teamLabels && cfg.teamLabels[t.teamName]) || t.teamName,
          players: t.igns.map((ign, mi) => ({
            slot: mi + 1,
            ign,
            kills: 10 - mi * 2,
            damage: 1000 - mi * 150,
            deaths: 2,
            games: 5,
            chickens: 1,
          })),
        })),
      };
    },
  };

  const api = autoMod.createAuto({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    isHost: (req) => !!(req.headers && req.headers["x-admin-key"] === "host"),
    now: () => Date.parse("2026-12-11T20:00:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  // 1) 세션 오픈 + 8명 신청 (상금 0원 · 벌칙만 유지)
  await call(api.postOpen, { headers: hostHdr, body: { title: "v4.1 45기 텟생 킬내기", prizePoolKrw: 0 } });

  const signups = [
    { discordId: "100001", discordName: "텟생A", pubgName: "GmI_Rookie45A", grade: "45기 텟생" },
    { discordId: "100002", discordName: "텟생B", pubgName: "GmI_RookieB", grade: "텟생" },
    { discordId: "100003", discordName: "루키C", pubgName: "GmI_RookieFlag", isRookie: true },
    { discordId: "100004", discordName: "고수텟생", pubgName: "GmI_RookieTier4", grade: "45기 텟생", tier: 4 },
    { discordId: "100005", discordName: "정회원1", pubgName: "GmI_Vet1", grade: "G", tier: 2 },
    { discordId: "100006", discordName: "정회원2", pubgName: "GmI_Vet2", grade: "m", tier: 4 },
    { discordId: "100007", discordName: "정회원3", pubgName: "GmI_Vet3", grade: "m" },
    { discordId: "100008", discordName: "첫참가", pubgName: "GmI_FirstTimer" },
  ];
  for (const s of signups) {
    const r = await call(api.postSignup, { headers: hostHdr, body: s });
    assert.equal(r.code, 200);
    if (["GmI_Rookie45A", "GmI_RookieB", "GmI_RookieFlag", "GmI_RookieTier4"].includes(s.pubgName)) {
      assert.equal(r.body.entry.isRookie, true, `${s.pubgName} should have isRookie:true`);
    } else {
      assert.equal(r.body.entry.isRookie, undefined, `${s.pubgName} should not be rookie`);
    }
  }

  // 2) Launch: voiceLinks(유효 URL + guildId 조합 + XSS/외부 도메인 차단) 동시 검증
  const ln = await call(api.postLaunch, {
    headers: hostHdr,
    body: {
      guildId: "1234567890",
      voiceLinks: [
        { teamIndex: 1, voiceRoom: "1팀 음성방", voiceUrl: "https://discord.com/channels/1234567890/9876543210" },
        { teamIndex: 2, voiceChannelId: "9876543211" },
      ],
    },
  });
  assert.equal(ln.code, 200);
  assert.equal(ln.body.teams.length, 2);

  // 음성방 딥링크 확인
  assert.equal(ln.body.teams[0].voiceRoom, "1팀 음성방");
  assert.equal(ln.body.teams[0].voiceChannelId, "9876543210");
  assert.equal(ln.body.teams[0].voiceUrl, "https://discord.com/channels/1234567890/9876543210");
  assert.equal(ln.body.teams[1].voiceRoom, "🔫│킬내기 2팀");
  assert.equal(ln.body.teams[1].voiceChannelId, "9876543211");
  assert.equal(ln.body.teams[1].voiceUrl, "https://discord.com/channels/1234567890/9876543211");

  // 45기 텟생 안전 기본 티어(7) + bpiScore(3.2 → CPS 3.32) + 기존 비루키 불변 확인
  const allMembers = ln.body.teams.flatMap((t) => t.members);
  const byIgn = new Map(allMembers.map((m) => [m.ign, m]));

  for (const ign of ["GmI_Rookie45A", "GmI_RookieB", "GmI_RookieFlag"]) {
    const m = byIgn.get(ign);
    assert.ok(m, `missing ${ign}`);
    assert.equal(m.isRookie, true);
    assert.equal(m.isRookieStarter, true);
    assert.equal(m.tier, 7);
    // 0.85 * 3.2 + 0.15 * 4.0 = 3.32
    assert.equal(m.cps, 3.32);
  }
  // 명시 티어(4)를 가진 텟생은 덮어쓰지 않고 tier:4 유지 + isRookie:true 유지 · isRookieStarter 미부착!
  assert.equal(byIgn.get("GmI_RookieTier4").isRookie, true);
  assert.equal(byIgn.get("GmI_RookieTier4").isRookieStarter, undefined);
  assert.equal(byIgn.get("GmI_RookieTier4").tier, 4);
  assert.ok(byIgn.get("GmI_RookieTier4").cps > 5);

  // 일반 클랜원(grade:"m", 티어 미지정)은 변동 없음 · isRookieStarter 미부착
  assert.equal(byIgn.get("GmI_Vet1").isRookieStarter, undefined);
  assert.equal(byIgn.get("GmI_Vet2").isRookieStarter, undefined);
  assert.equal(byIgn.get("GmI_Vet3").isRookie, undefined);
  assert.equal(byIgn.get("GmI_Vet3").isRookieStarter, undefined);
  assert.equal(byIgn.get("GmI_Vet3").tier, null);
  assert.equal(byIgn.get("GmI_Vet3").cps, 6.5);

  // 무등급 첫참가자는 isFirstTime:true 마킹 · isRookie 미지정 · isRookieStarter 미부착 · 강제 티어7 미적용
  assert.equal(byIgn.get("GmI_FirstTimer").isFirstTime, true);
  assert.equal(byIgn.get("GmI_FirstTimer").isRookie, undefined);
  assert.equal(byIgn.get("GmI_FirstTimer").isRookieStarter, undefined);
  assert.equal(byIgn.get("GmI_FirstTimer").tier, null);

  // saveConfig teamQuotas 에도 정확히 자동 7T 텟생만 isRookieStarter:true 저장 확인
  const savedCfg60 = cfgStore.get(60);
  const allSavedQuotas = Object.values(savedCfg60.teamQuotas || {}).flat();
  const quotaByIgn = new Map(allSavedQuotas.map((q) => [q.ign, q]));
  for (const ign of ["GmI_Rookie45A", "GmI_RookieB", "GmI_RookieFlag"]) {
    assert.equal(quotaByIgn.get(ign).isRookieStarter, true, `teamQuotas.${ign} should have isRookieStarter:true`);
  }
  for (const ign of ["GmI_RookieTier4", "GmI_Vet1", "GmI_Vet2", "GmI_Vet3", "GmI_FirstTimer"]) {
    assert.equal(quotaByIgn.get(ign).isRookieStarter, undefined, `teamQuotas.${ign} should not have isRookieStarter`);
  }

  // 공개 getSession에도 음성 링크 및 isRookie · isRookieStarter 노출, discordId 완전 배제
  const pubSess = await call(api.getSession);
  assert.equal(pubSess.code, 200);
  assert.equal(pubSess.body.session.teams[0].voiceUrl, "https://discord.com/channels/1234567890/9876543210");
  assert.doesNotMatch(JSON.stringify(pubSess.body), /100001|discordId/);
  const pubSessMembers = pubSess.body.session.teams.flatMap((t) => t.members);
  assert.equal(pubSessMembers.find((m) => m.ign === "GmI_Rookie45A").isRookieStarter, true);
  assert.equal(pubSessMembers.find((m) => m.ign === "GmI_RookieTier4").isRookieStarter, undefined);
  assert.equal(pubSessMembers.find((m) => m.ign === "GmI_Vet1").isRookieStarter, undefined);

  // 3) getPlayersSummary: 공개 요청(PII 무노출 + isRookie 유지) vs 호스트 요청(discordId 포함 + private, no-store)
  const pubSum = await call(api.getPlayersSummary, { params: { eventId: "60" } });
  assert.equal(pubSum.code, 200);
  assert.equal(pubSum.headers["cache-control"], "no-store");
  assert.doesNotMatch(JSON.stringify(pubSum.body), /discordId|100001|100005/);
  const pubRookie = pubSum.body.players.find((p) => p.ign === "GmI_Rookie45A");
  const pubVet = pubSum.body.players.find((p) => p.ign === "GmI_Vet1");
  assert.equal(pubRookie.isRookie, true);
  assert.equal(pubVet.isRookie, undefined);
  const pubSplitRookie = pubSum.body.rankings.flatMap((r) => r.prizeSplit.members).find((m) => m.ign === "GmI_Rookie45A");
  assert.equal(pubSplitRookie.isRookie, true);
  assert.equal(pubSplitRookie.isRookieStarter, true);
  assert.equal(pubSplitRookie.discordId, undefined);
  const pubSplitTier4 = pubSum.body.rankings.flatMap((r) => r.prizeSplit.members).find((m) => m.ign === "GmI_RookieTier4");
  assert.equal(pubSplitTier4.isRookieStarter, undefined);

  const hostSum = await call(api.getPlayersSummary, { headers: hostHdr, params: { eventId: "60" } });
  assert.equal(hostSum.code, 200);
  assert.equal(hostSum.headers["cache-control"], "private, no-store");
  const hostRookie = hostSum.body.players.find((p) => p.ign === "GmI_Rookie45A");
  const hostVet = hostSum.body.players.find((p) => p.ign === "GmI_Vet1");
  assert.equal(hostRookie.isRookie, true);
  assert.equal(hostRookie.discordId, "100001");
  assert.equal(hostVet.discordId, "100005");
  const hostSplitRookie = hostSum.body.rankings.flatMap((r) => r.prizeSplit.members).find((m) => m.ign === "GmI_Rookie45A");
  assert.equal(hostSplitRookie.discordId, "100001");
  assert.equal(hostSplitRookie.isRookie, true);

  // 다른 eventId(61) 요청 시 현재 세션(eventId=60)의 discordId/isRookie 가 섞이지 않음
  registeredTeams.push({ eventId: 61, teamName: "1팀", platform: "steam", igns: ["GmI_Rookie45A", "GmI_Vet1"] });
  const otherSum = await call(api.getPlayersSummary, { headers: hostHdr, params: { eventId: "61" } });
  assert.equal(otherSum.code, 200);
  assert.equal(otherSum.body.players[0].discordId, undefined);
  assert.equal(otherSum.body.players[0].isRookie, undefined);

  // 4) 악성 voiceUrl(javascript: / evil.com) 및 map 형태 voiceLinks 검증
  const lnXss = await call(api.postLaunch, {
    headers: hostHdr,
    body: {
      players: signups,
      voiceLinks: {
        "1": { voiceUrl: "javascript:alert(1)" },
        "2": { voiceUrl: "https://evil.com/channels/1234567890/9876543210" },
      },
    },
  });
  assert.equal(lnXss.code, 200);
  assert.equal(lnXss.body.teams[0].voiceUrl, null);
  assert.equal(lnXss.body.teams[0].voiceChannelId, null);
  assert.equal(lnXss.body.teams[1].voiceUrl, null);
  assert.equal(lnXss.body.teams[1].voiceChannelId, null);
});

test("v4.1 레드팀 하드닝: postLaunch isRookieStarter 정밀 판별(미배정 7T 텟생 한정 · 명시 티어/BPI/전적 보유자 제외) + getPlayersSummary 150% 상금 캡", async () => {
  const ops = new Map();
  const cfgStore = new Map();
  const registeredTeams = [];
  const hostHdr = { "x-admin-key": "host" };

  const krMock = {
    createEvent: async ({ name, start, end }) => ({ id: 70, name, start, end, season: "official" }),
    registerTeam: async ({ eventId, teamName, platform, igns }) => {
      registeredTeams.push({ eventId, teamName, platform, igns });
      return { ev: { id: eventId }, name: teamName, platform, members: igns.map((ign, i) => ({ slot: i + 1, ign })) };
    },
    saveConfig: async (id, patch) => {
      const normed = KT.normEventConfig({ ...(cfgStore.get(id) || {}), ...patch }, id);
      cfgStore.set(id, normed);
      return normed;
    },
    loadConfig: async (id) => cfgStore.get(id) || {},
    board: async ({ eventId }) => {
      const cfg = cfgStore.get(eventId) || {};
      const evTeams = registeredTeams.filter((t) => t.eventId === eventId);
      return {
        event: { id: eventId, name: "70회 스머핑 캡", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z"), season: "official" },
        scoring: "race",
        race: { penalty: "none" },
        prizePoolKrw: 100_000,
        prizeSplitMode: "attainment",
        teams: evTeams.map((t, i) => ({
          rank: i + 1,
          name: (cfg.teamLabels && cfg.teamLabels[t.teamName]) || t.teamName,
          rawName: t.teamName,
          total: 150,
          goal: (cfg.teamGoals && cfg.teamGoals[t.teamName]) || 120,
          games: 5,
          kills: 60,
          damage: 6000,
          chickens: 0,
          members: t.igns.map((ign, mi) => ({ slot: mi + 1, ign })),
          rows: [],
        })),
      };
    },
    players: async ({ eventId }) => {
      const cfg = cfgStore.get(eventId) || {};
      const evTeams = registeredTeams.filter((t) => t.eventId === eventId);
      return {
        teams: evTeams.map((t) => {
          const quotas = (cfg.teamQuotas && cfg.teamQuotas[t.teamName]) || [];
          return {
            name: (cfg.teamLabels && cfg.teamLabels[t.teamName]) || t.teamName,
            players: t.igns.map((ign, mi) => {
              const q = quotas.find((x) => x.ign === ign);
              const qPts = q ? q.quotaPts : 20;
              // GmI_StarterSmurf 와 GmI_RookieTier4 모두 정확히 250% 달성(contrib = 2.5 * qPts)
              const targetContrib = (ign === "GmI_StarterSmurf" || ign === "GmI_RookieTier4") ? qPts * 2.5 : qPts * 1.0;
              return {
                slot: mi + 1,
                ign,
                kills: Math.round(targetContrib),
                damage: 0,
                deaths: 0,
                games: 5,
                chickens: 0,
              };
            }),
          };
        }),
      };
    },
  };

  const api = autoMod.createAuto({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    isHost: (req) => !!(req.headers && req.headers["x-admin-key"] === "host"),
    now: () => Date.parse("2026-12-11T20:00:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });

  const players8 = [
    { pubgName: "GmI_StarterSmurf", grade: "45기 텟생" },                                  // 미배정 7T 텟생 → isRookieStarter:true
    { pubgName: "GmI_RookieTier4", grade: "45기 텟생", tier: 4 },                           // 명시 티어 → isRookieStarter 없음
    { pubgName: "GmI_RookieWithBpi", grade: "텟생", bpiScore: 6.5 },                        // 명시 BPI → isRookieStarter 없음
    { pubgName: "GmI_RookieWithCareer", grade: "텟생", career: { games: 5, kills: 15, damage: 1800 } }, // 전적 보유 → isRookieStarter 없음
    { pubgName: "GmI_ClanA", grade: "G", tier: 2 },                                        // 일반 클랜원 → isRookieStarter 없음
    { pubgName: "GmI_ClanB", grade: "m", tier: 4 },                                        // 일반 클랜원 → isRookieStarter 없음
    { pubgName: "GmI_ClanC", grade: "m", tier: 5 },                                        // 일반 클랜원 → isRookieStarter 없음
    { pubgName: "GmI_ClanD", grade: "I", isRookieStarter: true },                          // 일반 클랜원 스푸핑 시도 → 무시(미부착)
  ];

  const lnRes = fakeRes();
  await api.postLaunch({ headers: hostHdr, body: { players: players8, prizePoolKrw: 0, prizeSplitMode: "attainment" } }, lnRes);
  assert.equal(lnRes.code, 200);
  // 상금 > 0 전달 시 상금 0 정책(PRIZE_POOL_MAX_KRW=0)으로 거절(400 bad_prize_pool)
  const lnPrizeReject = fakeRes();
  await api.postLaunch({ headers: hostHdr, body: { players: players8, prizePoolKrw: 100_000, prizeSplitMode: "attainment" } }, lnPrizeReject);
  assert.equal(lnPrizeReject.code, 400);
  assert.equal(lnPrizeReject.body.error.code, "bad_prize_pool");

  const launchedMembers = lnRes.body.teams.flatMap((t) => t.members);
  const byIgn = new Map(launchedMembers.map((m) => [m.ign, m]));
  assert.equal(byIgn.get("GmI_StarterSmurf").isRookieStarter, true);
  assert.equal(byIgn.get("GmI_StarterSmurf").tier, 7);
  for (const ign of ["GmI_RookieTier4", "GmI_RookieWithBpi", "GmI_RookieWithCareer", "GmI_ClanA", "GmI_ClanB", "GmI_ClanC", "GmI_ClanD"]) {
    assert.equal(byIgn.get(ign).isRookieStarter, undefined, `${ign} must not be marked isRookieStarter`);
  }

  // normEventConfig 를 거친 teamQuotas 에도 정확히 GmI_StarterSmurf 만 isRookieStarter:true 보존
  const savedQuotas = Object.values(cfgStore.get(70).teamQuotas || {}).flat();
  assert.equal(savedQuotas.find((q) => q.ign === "GmI_StarterSmurf").isRookieStarter, true);
  assert.equal(savedQuotas.filter((q) => q.isRookieStarter === true).length, 1);

  // getPlayersSummary: 상금 0원(벌칙만 유지) · 150% 상금 캡 폐지 · 정직 달성률 그대로 보존
  const sumRes = fakeRes();
  await api.getPlayersSummary({ headers: {}, params: { eventId: "70" } }, sumRes);
  assert.equal(sumRes.code, 200);
  assert.equal(sumRes.body.prizePoolKrw, 0);
  const splitMembers = sumRes.body.rankings.flatMap((r) => r.prizeSplit.members);
  const smurf = splitMembers.find((m) => m.ign === "GmI_StarterSmurf");
  const tier4Rookie = splitMembers.find((m) => m.ign === "GmI_RookieTier4");
  assert.equal(smurf.isRookieStarter, true);
  assert.equal(smurf.attainmentCapped, undefined);
  assert.ok(smurf.attainmentPct >= 249, `honest attainment preserved: ${smurf.attainmentPct}`);
  assert.equal(tier4Rookie.isRookieStarter, undefined);
  assert.equal(tier4Rookie.attainmentCapped, undefined);
  for (const r of sumRes.body.rankings) {
    assert.equal(r.prizeSplit.members.reduce((s, m) => s + m.prizeKrw, 0), 0);
  }
});
