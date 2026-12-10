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

test("killrace-live: 목표 달성 + 미등록 닉 불인정 Discord 알림 멱등 발송(발송 전 마킹 · discordChannelId 미설정 시 미발송)", async () => {
  const ev = { id: 10, name: "10회 킬내기", start: Date.parse("2026-12-10T11:30:00Z"), end: Date.parse("2026-12-10T13:30:00Z") };
  const ops = new Map();
  const eventsLog = [];
  let cfg = { auto: true, liveTokens: {}, discordChannelId: null };
  const boardTeams = [
    {
      name: "만두팀",
      rank: 1,
      total: 142,
      goal: 135,
      reachedAt: ev.start + 95 * MIN,
      games: 6,
      lastEnd: ev.start + 95 * MIN,
      excludedGames: [],
    },
    {
      name: "민천팀",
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
    notifyDiscord: async (chId, text) => { eventsLog.push(["send", chId, text]); },
    log: { log() {}, warn() {}, error() {} },
  });

  // 1) discordChannelId 미설정 → 알림 절대 안 감
  await api.run("auto", { ev });
  assert.equal(eventsLog.length, 0);

  // 2) discordChannelId 설정 → opsSet 마킹이 notifyDiscord 보다 먼저 실행되고, 두 건 모두 1회만 발송
  cfg = { ...cfg, discordChannelId: "998877665544332211" };
  await api.run("auto", { ev });
  assert.equal(eventsLog[0][0], "opsSet");
  assert.equal(eventsLog[0][1], "killrace:notified:10");
  const sent = eventsLog.filter((x) => x[0] === "send");
  assert.equal(sent.length, 2);
  assert.equal(sent[0][1], "998877665544332211");
  assert.equal(sent[0][2], "🏁 [10회 킬내기] 만두팀 목표 점수 달성! (142/135점 · 6판 확정) — 수고하셨습니다!");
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
  assert.deepEqual(g0.body.schedule.days, [1, 2, 3, 4, 6, 0]);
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
