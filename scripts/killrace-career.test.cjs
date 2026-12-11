"use strict";
// 킬내기 개인 누적 지표(killrace-career.cjs · 계약 §1.11) — 계정으로 세기 · 닉이 바뀌어도 한 사람 · 인정 판만 · 팀 내 킬 1등 · 표본 부족 · 불투명 키 · 이어 읽기.
// 가짜 DB 만 쓴다(운영 DB 에 닿지 않는다).
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../killrace-career.cjs");
const T = C._test;

const keyOf = T.keyMaker("test-secret");
const row = (ev, team, mid, acc, ign, kills, damage, dead = true, at = "2026-10-05T10:00:00Z") =>
  ({ event_id: ev, team_name: team, match_id: mid, account_id: acc, ign, kills, damage, bot_kills: 0, bot_dmg: 0, dead, started_at: at });
const match = (ev, team, mid, seq, leave = false) => ({ event_id: ev, team_name: team, match_id: mid, seq, leave_flag: leave });

test("누적: 계정으로 센다 — 닉이 바뀌어도 한 사람(가장 최근 닉) · 회차를 넘어 합친다 · 판당 킬 · 딜 · 사망", () => {
  const rows = [
    row(2, "가팀", "m1", "account.a1", "OldNick", 3, 250.6, true, "2026-10-05T10:05:00Z"),
    row(2, "가팀", "m1", "account.a2", "Bee", 1, 99, true, "2026-10-05T10:05:00Z"),
    row(3, "나팀", "m7", "account.a1", "NewNick", 5, 400, false, "2026-10-06T11:00:00Z"),
    row(3, "나팀", "m7", "account.b1", "Cat", 5, 410, true, "2026-10-06T11:00:00Z"),
  ];
  const matches = [match(2, "가팀", "m1", 1), match(3, "나팀", "m7", 1)];
  const out = C.buildCareer({ rows, matches, keyOf });
  const a1 = out.find((p) => p.key === keyOf("account.a1"));
  assert.deepEqual([a1.ign, a1.games, a1.kills, a1.damage, a1.deaths, a1.killsPerGame, a1.damagePerGame, a1.events], ["NewNick", 2, 8, 650, 1, 4, 325, [2, 3]]);
  assert.equal(out.length, 3);
});

test("인정 판만: 이탈 판 · 판 무효(순번 없음) · 제외 판은 빼고, 팀 내 킬 1등은 공동 포함 · 0킬 판은 안 센다", () => {
  const rows = [
    row(4, "가팀", "g1", "A", "A", 4, 100), row(4, "가팀", "g1", "B", "B", 4, 300), row(4, "가팀", "g1", "C", "C", 1, 50),
    row(4, "가팀", "g2", "A", "A", 0, 10), row(4, "가팀", "g2", "B", "B", 0, 0),                 // 0킬 판 — 1등 없음
    row(4, "가팀", "g3", "A", "A", 9, 900),                                                       // 이탈 판(leave) — 안 센다
    row(4, "가팀", "g4", "A", "A", 7, 700),                                                       // 판 무효(seq null) — 안 센다
    row(4, "가팀", "g5", "A", "A", 6, 600),                                                       // event_matches 에 없는 줄 — 안 센다
  ];
  const matches = [match(4, "가팀", "g1", 1), match(4, "가팀", "g2", 2), match(4, "가팀", "g3", 3, true), match(4, "가팀", "g4", null)];
  const out = C.buildCareer({ rows, matches, keyOf });
  const by = (acc) => out.find((p) => p.key === keyOf(acc));
  assert.deepEqual([by("A").games, by("A").kills, by("A").teamTopKills], [2, 4, 1]);
  assert.deepEqual([by("B").games, by("B").teamTopKills], [2, 1]);
  assert.deepEqual([by("C").games, by("C").teamTopKills], [1, 0]);
});

test("표본: 10판 미만은 low · 표본 있는 사람 먼저 · 같은 값이면 늘 같은 순서 · 응답에 계정 번호가 없다", () => {
  const rows = []; const matches = [];
  for (let i = 0; i < 10; i++) {
    matches.push(match(2, "가팀", `x${i}`, i + 1));
    rows.push(row(2, "가팀", `x${i}`, "account.vet", "Vet", 1, 100));
  }
  matches.push(match(2, "나팀", "y0", 1));
  rows.push(row(2, "나팀", "y0", "account.new", "Rookie", 9, 900));
  const out = C.buildCareer({ rows, matches, keyOf });
  assert.deepEqual(out.map((p) => [p.ign, p.games, p.sample]), [["Vet", 10, "ok"], ["Rookie", 1, "low"]]);
  const text = JSON.stringify(out);
  assert.ok(!text.includes("account."));
  assert.equal(out[0].key.length, 16);
  assert.notEqual(T.keyMaker("other-secret")("account.vet"), out[0].key);             // 키가 다르면 다른 값(키 없이는 못 잇는다)
  assert.equal(keyOf("account.vet"), out[0].key);                                    // 같은 키 · 같은 계정 = 늘 같은 값
});

test("회차 고르기 · 거절 · 이어 읽기(1000줄씩) · 캐시 · 표가 없으면 503", async () => {
  assert.deepEqual(T.eventsParam("4,2,2"), { ok: true, ids: [2, 4] });
  assert.deepEqual(T.eventsParam(""), { ok: true, ids: null });
  assert.equal(T.eventsParam("2,x").ok, false);
  assert.equal(T.eventsParam(Array.from({ length: 51 }, (_, i) => i + 1).join(",")).ok, false);
  const calls = [];
  const many = Array.from({ length: 1500 }, (_, i) => row(2, "가팀", `m${Math.floor(i / 4)}`, `acc${i % 4}`, `n${i % 4}`, 1, 10));
  const ms = Array.from({ length: 375 }, (_, i) => match(2, "가팀", `m${i}`, i + 1));
  const sbSelect = async (table, q) => {
    calls.push([table, q]);
    const off = Number(/offset=(\d+)/.exec(q)[1]); const lim = Number(/limit=(\d+)/.exec(q)[1]);
    const src = table === "event_match_players" ? many : ms;
    return src.slice(off, off + lim);
  };
  let t = 0;
  const api = C.createCareer({ sbSelect, secret: "s", now: () => t, log: { warn() {}, log() {} } });
  const res = () => { const r = { code: 200, body: null }; return { r, status(c) { r.code = c; return this; }, json(b) { r.body = b; return this; } }; };
  const a = res(); await api.get({ query: { events: "2" } }, a);
  assert.equal(a.r.code, 200);
  assert.equal(a.r.body.players.length, 4);
  assert.equal(a.r.body.players[0].games, 375);
  assert.ok(calls.some(([tb, q]) => tb === "event_match_players" && q.includes("event_id=in.(2)") && q.includes("offset=1000")));
  const n = calls.length;
  const b = res(); await api.get({ query: { events: "2" } }, b);
  assert.equal(calls.length, n);                                                      // 60초 캐시
  t += 61e3;
  await api.get({ query: { events: "2" } }, res());
  assert.ok(calls.length > n);
  const bad = res(); await api.get({ query: { events: "2;drop" } }, bad);
  assert.deepEqual([bad.r.code, bad.r.body.error.code], [400, "bad_events"]);
  const gone = C.createCareer({ sbSelect: async () => { throw Object.assign(new Error("supabase_select_404"), { status: 404, body: '{"code":"PGRST205"}' }); }, secret: "s", log: { warn() {} } });
  const g = res(); await gone.get({ query: {} }, g);
  assert.deepEqual([g.r.code, g.r.body.error.code], [503, "table_missing"]);
});

test("인정 판만: 늦은 블루칩 부활로 −10 이 된 판(§1.14 · penalty)도 이탈 판처럼 뺀다 · 의심 표시(flag) · 확인 못 함은 센다", () => {
  const rows = [row(5, "가팀", "h1", "A", "A", 3, 300), row(5, "가팀", "h2", "A", "A", 8, 800), row(5, "가팀", "h3", "A", "A", 5, 500), row(5, "가팀", "h4", "A", "A", 2, 200)];
  const late = (rule) => ({ state: "late", rule, phase: 4, who: [{ slot: 1, ign: "A", sec: 991 }] });
  const matches = [{ ...match(5, "가팀", "h1", 1), revive: { state: "ok", rule: "penalty" } }, { ...match(5, "가팀", "h2", 2), revive: late("penalty") },
    { ...match(5, "가팀", "h3", 3), revive: late("flag") }, { ...match(5, "가팀", "h4", 4), revive: { state: "unknown", rule: "penalty" } }];
  const a = C.buildCareer({ rows, matches, keyOf }).find((p) => p.key === keyOf("A"));
  assert.deepEqual([a.games, a.kills], [3, 10]);
});

test("§1.24 2회(event 2)부터 개인 킬 · 딜에서 저장된 봇 몫(bot_kills · bot_dmg)을 뺀다 · 아직 빈 판은 공식 값 잠정 · 1회는 그대로", () => {
  const { humanRows } = require("../killrace-detail.cjs");
  const raw = [
    { ...row(1, "가팀", "x1", "A", "A", 5, 500), bot_kills: null, bot_dmg: null },   // 1회 — 그대로
    { ...row(2, "가팀", "y1", "A", "A", 5, 500), bot_kills: 4, bot_dmg: 300 },        // 봇 킬 4 · 봇 딜 300 빼기
    { ...row(2, "가팀", "y2", "A", "A", 2, 200), bot_kills: null, bot_dmg: null },   // 봇 몫 아직 — 공식 값 잠정
    { ...row(2, "가팀", "y3", "A", "A", 1, 50), bot_kills: 3, bot_dmg: 80 },          // 음수는 0
  ];
  const matches = [match(1, "가팀", "x1", 1), match(2, "가팀", "y1", 1), match(2, "가팀", "y2", 2), match(2, "가팀", "y3", 3)];
  const [a] = C.buildCareer({ rows: humanRows(raw), matches, keyOf });
  assert.deepEqual([a.games, a.kills, a.damage, a.pendingGames], [4, 8, 900, 1]);
});

test("합치기(§1.29): killrace:people merge 로 묶인 계정은 한 사람 — 부계 · 본계 어느 닉으로 찾아도 같은 줄 · 사슬 끝(본계) 키 · 합친 계정 수 · 다른 닉", () => {
  const rows = [
    row(8, "가팀", "x1", "account.alt", "GmI_HuDal", 1, 286, true, "2026-10-10T12:02:00Z"),
    row(5, "나팀", "x2", "account.main", "GmI_Hyun", 3, 500, true, "2026-10-08T12:10:00Z"),
    row(3, "다팀", "x3", "account.old", "HyunOld", 2, 100, false, "2026-10-01T12:10:00Z"),
    row(5, "나팀", "x2", "account.z", "Zed", 0, 10, true, "2026-10-08T12:10:00Z"),
  ];
  const matches = [match(8, "가팀", "x1", 1), match(5, "나팀", "x2", 1), match(3, "다팀", "x3", 1)];
  const merge = { "account.old": "account.alt", "account.alt": "account.main" };       // 사슬: old → alt → main
  const out = C.buildCareer({ rows, matches, keyOf, merge });
  assert.equal(out.length, 2);
  const p = out.find((x) => x.key === keyOf("account.main"));
  assert.deepEqual([p.ign, p.games, p.kills, p.damage, p.deaths, p.accounts, p.aka, p.events], ["GmI_Hyun", 3, 6, 886, 2, 3, ["GmI_HuDal", "HyunOld"], [3, 5, 8]]);   // 대표 닉 = 본계 닉(부계가 더 최근이어도 · 10/11 지휘)
  assert.deepEqual([out.find((x) => x.ign === "Zed").accounts, out.find((x) => x.ign === "Zed").aka], [1, []]);
  // 본계 계정 판이 하나도 없으면 전체에서 가장 최근 닉
  const noMain = C.buildCareer({ rows: rows.filter((r) => r.account_id !== "account.main"), matches, keyOf, merge });
  assert.equal(noMain.find((x) => x.key === keyOf("account.main")).ign, "GmI_HuDal");
  // 본계 안에서 닉이 바뀌었으면 본계의 가장 최근 닉
  const renamed = C.buildCareer({ rows: [...rows, row(8, "가팀", "x1", "account.main", "GmI_HyunNew", 0, 0, false, "2026-10-10T12:02:00Z")], matches, keyOf, merge });
  assert.equal(renamed.find((x) => x.key === keyOf("account.main")).ign, "GmI_HyunNew");
  // merge 없으면 종전 그대로(계정마다 한 줄)
  assert.equal(C.buildCareer({ rows, matches, keyOf }).length, 4);
  // 고리가 있어도 멈춘다
  assert.equal(C.mergeRootOf({ a: "b", b: "a" })("a"), "b");
});

test("시즌 구분(OFFICIAL_SINCE_EVENT_ID=10): ?season=official|beta|all · events 교집합 · invalid 400 · 캐시 분리", async () => {
  assert.equal(C.OFFICIAL_SINCE_EVENT_ID, 10);
  assert.equal(T.OFFICIAL_SINCE_EVENT_ID, 10);
  assert.deepEqual(T.seasonParam(undefined), { ok: true, mode: "all" });
  assert.deepEqual(T.seasonParam(""), { ok: true, mode: "all" });
  assert.deepEqual(T.seasonParam("OFFICIAL"), { ok: true, mode: "official" });
  assert.deepEqual(T.seasonParam("beta"), { ok: true, mode: "beta" });
  assert.deepEqual(T.seasonParam("all"), { ok: true, mode: "all" });
  assert.equal(T.seasonParam("invalid").ok, false);

  const allRows = [
    row(5, "가팀", "m5", "account.betaOnly", "BetaOnly", 2, 200, true, "2026-10-08T12:00:00Z"),
    row(9, "가팀", "m9", "account.both", "BothBeta", 1, 100, true, "2026-10-16T12:00:00Z"),
    row(10, "나팀", "m10", "account.both", "BothOfficial", 6, 650, false, "2026-12-10T12:00:00Z"),
    row(10, "나팀", "m10", "account.offOnly", "OffOnly", 4, 420, true, "2026-12-10T12:00:00Z"),
    row(11, "다팀", "m11", "account.offOnly", "OffOnly", 3, 300, true, "2026-12-12T12:00:00Z"),
  ];
  const allMatches = [
    match(5, "가팀", "m5", 1),
    match(9, "가팀", "m9", 1),
    match(10, "나팀", "m10", 1),
    match(11, "다팀", "m11", 1),
  ];

  const filterByQuery = (list, q) => {
    const gte = /event_id=gte\.(\d+)/.exec(q);
    if (gte) return list.filter((x) => Number(x.event_id) >= Number(gte[1]));
    const lt = /event_id=lt\.(\d+)/.exec(q);
    if (lt) return list.filter((x) => Number(x.event_id) < Number(lt[1]));
    const inc = /event_id=in\.\(([\d,]+)\)/.exec(q);
    if (inc) {
      const set = new Set(inc[1].split(",").map(Number));
      return list.filter((x) => set.has(Number(x.event_id)));
    }
    return list;
  };

  const calls = [];
  const sbSelect = async (table, q) => {
    calls.push([table, q]);
    if (table === "ops_state") return [];
    const off = Number((/offset=(\d+)/.exec(q) || [, 0])[1]);
    const lim = Number((/limit=(\d+)/.exec(q) || [, 1000])[1]);
    const src = filterByQuery(table === "event_match_players" ? allRows : allMatches, q);
    return src.slice(off, off + lim);
  };

  const t = 1000;
  const api = C.createCareer({ sbSelect, secret: "season-secret", now: () => t, log: { warn() {}, log() {} } });
  const callGet = async (query = {}) => {
    const r = { code: 200, body: null };
    await api.get({ query }, { status(c) { r.code = c; return this; }, json(b) { r.body = b; return this; } });
    return r;
  };

  // 1) ?season=official → event_id=gte.10, events=[10, 11]
  const off = await callGet({ season: "official" });
  assert.equal(off.code, 200);
  assert.equal(off.body.season, "official");
  assert.equal(off.body.officialSinceEventId, 10);
  assert.deepEqual(off.body.events, [10, 11]);
  assert.deepEqual(off.body.players.map((p) => p.ign).sort(), ["BothOfficial", "OffOnly"]);
  assert.ok(calls.some(([tb, q]) => tb === "event_match_players" && q.includes("event_id=gte.10")));

  // 2) 같은 시각(캐시 유효)에 ?season=beta 호출 → 캐시 충돌 없이 별도 조회, events=[5, 9]
  const callsAfterOff = calls.length;
  const beta = await callGet({ season: "beta" });
  assert.equal(beta.code, 200);
  assert.ok(calls.length > callsAfterOff);
  assert.equal(beta.body.season, "beta");
  assert.equal(beta.body.officialSinceEventId, 10);
  assert.deepEqual(beta.body.events, [5, 9]);
  assert.deepEqual(beta.body.players.map((p) => p.ign).sort(), ["BetaOnly", "BothBeta"]);
  assert.ok(calls.some(([tb, q]) => tb === "event_match_players" && q.includes("event_id=lt.10")));

  // 3) ?season=all 및 미지정 → 전체 집계 + 동일 캐시 키("all:*") 공유
  const callsAfterBeta = calls.length;
  const allRes = await callGet({ season: "all" });
  assert.equal(allRes.code, 200);
  assert.ok(calls.length > callsAfterBeta);
  assert.equal(allRes.body.season, "all");
  assert.equal(allRes.body.officialSinceEventId, 10);
  assert.deepEqual(allRes.body.events, [5, 9, 10, 11]);
  assert.equal(allRes.body.players.length, 3);

  const callsAfterAll = calls.length;
  const omitted = await callGet({});
  assert.equal(omitted.code, 200);
  assert.equal(omitted.body.season, "all");
  assert.equal(calls.length, callsAfterAll); // "all:*" 캐시 히트

  // 4) events + season 교집합 필터
  const inter = await callGet({ season: "official", events: "5,9,10" });
  assert.equal(inter.code, 200);
  assert.deepEqual(inter.body.events, [10]);
  assert.ok(calls.some(([tb, q]) => tb === "event_match_players" && q.includes("event_id=in.(10)")));

  // 교집합이 빈 경우 DB에 잘못된 event_id=in.() 쿼리를 보내지 않고 빈 결과 반환
  const callsBeforeEmpty = calls.length;
  const emptyInter = await callGet({ season: "official", events: "1,2,9" });
  assert.equal(emptyInter.code, 200);
  assert.equal(emptyInter.body.season, "official");
  assert.equal(emptyInter.body.officialSinceEventId, 10);
  assert.deepEqual(emptyInter.body.events, []);
  assert.deepEqual(emptyInter.body.players, []);
  assert.equal(calls.length, callsBeforeEmpty);

  // 5) 유효하지 않은 season → 400 bad_season
  const bad = await callGet({ season: "invalid" });
  assert.deepEqual([bad.code, bad.body.error.code], [400, "bad_season"]);
});
