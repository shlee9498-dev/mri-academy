"use strict";
// 킬내기 공개 티어 읽기(killrace-tiers.cjs · 계약 §1.29) — 표 그대로 · 닉 · 티어 · 순위만 · 부계 닉도 본계 줄 · 가짜 DB 만 쓴다.
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../killrace-tiers.cjs");

const HYUN = "account." + "a".repeat(32); const HUDAL = "account." + "b".repeat(32); const OTHER = "account." + "c".repeat(32);
const TIERS = { v: 2, source: "x", list: { gmi_hyun: { ign: "GmI_Hyun", tier: 1.5, rank: 5 }, gmi_minchun: { ign: "GmI_MinChun", tier: 1, rank: 1 }, broken: { ign: "Broken", tier: "?" } } };
const PEOPLE = { merge: { [HUDAL]: HYUN } };
const EMP = [
  { account_id: HUDAL, ign: "GmI_HuDal", started_at: "2026-10-10T12:02:00Z" },
  { account_id: HYUN, ign: "GmI_Hyun", started_at: "2026-10-08T12:00:00Z" },
  { account_id: OTHER, ign: "Nobody", started_at: "2026-10-08T12:00:00Z" },
];

function world() {
  const calls = [];
  const sbSelect = async (table, q) => {
    calls.push(table);
    if (table === "ops_state" && /killrace%3Atiers/.test(q)) return [{ value: TIERS, updated_at: "2026-10-10T15:38:00Z" }];
    if (table === "ops_state" && /killrace%3Apeople/.test(q)) return [{ value: PEOPLE }];
    if (table === "event_match_players" && /ign=ilike\./.test(q)) {
      const want = decodeURIComponent(q.match(/ign=ilike\.([^&]+)/)[1]).replace(/\\(.)/g, "$1").toLowerCase();
      return EMP.filter((r) => r.ign.toLowerCase() === want).map(({ account_id, ign }) => ({ account_id, ign }));
    }
    if (table === "event_match_players") { const ids = q.match(/account_id=in\.\(([^)]+)\)/)[1].split(","); return EMP.filter((r) => ids.includes(r.account_id)); }
    return [];
  };
  let t = 0;
  const api = K.createTiers({ sbSelect, now: () => t, log: { warn() {} } });
  const call = async (query) => { let out; await api.get({ query }, { status(c) { this.c = c; return this; }, json(b) { out = { code: this.c || 200, body: b }; return this; } }); return out; };
  return { call, calls, tick: (ms) => { t += ms; } };
}

test("표 전체: 순위 순 · 닉 · 티어 · 순위만 · 숫자 아닌 티어는 뺀다 · updatedAt", async () => {
  const w = world();
  const r = await w.call({});
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { list: [{ ign: "GmI_MinChun", tier: 1, rank: 1 }, { ign: "GmI_Hyun", tier: 1.5, rank: 5 }], count: 2, updatedAt: "2026-10-10T15:38:00Z" });
  assert.doesNotMatch(JSON.stringify(r.body), /account\.|discord/);
});

test("?ign= — 표에 있는 닉은 그 줄(대소문자 무시) · 부계 닉은 본계 줄(GmI_HuDal → GmI_Hyun 1.5) · 없는 닉은 found false · 계정 번호 안 나감", async () => {
  const w = world();
  assert.deepEqual((await w.call({ ign: "gmi_hyun" })).body, { ign: "gmi_hyun", found: true, tier: 1.5, rank: 5, tierIgn: "GmI_Hyun", via: "self" });
  const hu = (await w.call({ ign: "GmI_HuDal" })).body;
  assert.deepEqual(hu, { ign: "GmI_HuDal", found: true, tier: 1.5, rank: 5, tierIgn: "GmI_Hyun", via: "merge" });
  assert.doesNotMatch(JSON.stringify(hu), /account\./);
  assert.deepEqual((await w.call({ ign: "Nobody" })).body, { ign: "Nobody", found: false });
  assert.deepEqual((await w.call({ ign: "ghost" })).body, { ign: "ghost", found: false });
  assert.equal((await w.call({ ign: "" })).code, 400);
  assert.equal((await w.call({ ign: "x".repeat(41) })).code, 400);
});

test("캐시 2분: 같은 요청은 DB 를 다시 읽지 않고 · 지나면 다시 읽는다", async () => {
  const w = world();
  await w.call({}); await w.call({ ign: "GmI_HuDal" });
  const n = w.calls.length;
  await w.call({}); await w.call({ ign: "gmi_hudal" });
  assert.equal(w.calls.length, n);
  w.tick(K._test.CACHE_MS + 1);
  await w.call({});
  assert.equal(w.calls.length, n + 1);
});

test("본계로 뛰어도 부계 쪽 티어(양방향 · §1.26 묶기 재사용)", () => {
  const list = { gmi_old: { ign: "GmI_Old", tier: 1, rank: 1 } };
  const r = K.lookup({ ign: "NewMain", list, merge: { [HUDAL]: HYUN }, accountsOfIgn: [HYUN],
    ignRows: [{ account_id: HYUN, ign: "NewMain" }, { account_id: HUDAL, ign: "GmI_Old" }] });
  assert.deepEqual(r, { ign: "NewMain", found: true, tier: 1, rank: 1, tierIgn: "GmI_Old", via: "merge" });
});

test("정본 개인점수 라이브 모드: /api/killrace/tiers · /official · ?ign= · 디코닉 · 경쟁전 블렌딩 · 첫참가 · PII 차단", async () => {
  const upserts = [];
  const sheetCalls = [];
  const fakeCareer = {
    career: async (_ids, { season }) => ({
      season,
      updatedAt: "2026-12-12T13:00:00.000Z",
      players: [
        { key: "secret_k1", ign: "GmI_yoonpyo", games: 12, kills: 49, damage: 5736, killsPerGame: 4.08, damagePerGame: 478, aka: [] },
        { key: "secret_k2", ign: "GmI_bbubbu", games: 4, kills: 8, damage: 1200, killsPerGame: 2.0, damagePerGame: 300, aka: ["bbubbu1993"] },
        { key: "secret_k3", ign: "Gmi_brw", games: 26, kills: 17, damage: 2749, killsPerGame: 0.65, damagePerGame: 106, aka: [] },
      ],
    }),
  };
  const sbSelect = async (table, q) => {
    if (table === "clan_registry") {
      return [
        { pubg_name: "Gmi_brw", discord_name: "카마", discord_id: "999999999", real_name: "홍길동", account_id: "account." + "1".repeat(32), platform: "steam" },
        { pubg_name: "GmI_bbubbu", discord_name: "뿌뿌", discord_id: "888888888", real_name: "김철수", account_id: "account." + "2".repeat(32), platform: "steam" },
      ];
    }
    if (table === "killrace_members") {
      return [
        { ign: "GmI_Newbie", display_name: "신입회원", discord_id: "777777777", account_id: "account." + "3".repeat(32), platform: "steam" },
      ];
    }
    if (table === "student_snapshots") {
      return [
        { player_name: "GmI_bbubbu", account_id: "account." + "2".repeat(32), tier: "Master", sub_tier: null, rank_point: 3500, best_rank_point: 3600, avg_damage: 400, avg_kills: 2.5, rounds_played: 75, season_id: "division.bro.official.pc-2018-41" },
      ];
    }
    return [];
  };
  const sbUpsert = async (table, row) => { upserts.push({ table, row }); return row; };
  const api = K.createTiers({
    sbSelect,
    sbUpsert,
    career: fakeCareer,
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "ok",
    fetchRankedStats: async ({ ign }) => (ign === "GmI_Newbie" ? null : { tier: "Master", roundsPlayed: 80, avgDamage: 400, avgKills: 2.5 }),
    sheetsSync: {
      sync: async (snap, opts) => {
        sheetCalls.push({ snap, opts });
        return { ok: true, dryRun: true, reason: "env_not_configured", tabs: ["'GMI티어표'!A1"] };
      },
    },
    now: () => Date.parse("2026-12-12T13:00:00.000Z"),
    log: { warn() {} },
  });

  const makeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

  // 1) 전체 공개 테이블 조회 (기본 season=current · 1:9 공식 · 스위치 포함)
  const rAll = makeRes();
  await api.get({ query: {} }, rAll);
  assert.equal(rAll.code, 200);
  assert.equal(rAll.body.formula, "team1_personal9_v1");
  assert.equal(rAll.body.season, "current");
  assert.deepEqual(rAll.body.weights, { team: 0.1, personal: 0.9 });
  assert.equal(rAll.body.config.oneTierStepLimit, true);
  assert.equal(rAll.body.config.timeCutMode, "karaoke");
  assert.equal(rAll.body.count, 4);
  assert.equal(rAll.body.tieredCount, 3);
  assert.equal(rAll.body.firstParticipationCount, 1);

  const byIgn = Object.fromEntries(rAll.body.list.map((x) => [x.ign, x]));
  assert.equal(byIgn.GmI_yoonpyo.tier, 1);
  assert.equal(byIgn.GmI_yoonpyo.provisional, false);
  assert.equal(byIgn.GmI_bbubbu.discordName, "뿌뿌");
  assert.equal(byIgn.GmI_bbubbu.blendMode, "blended");
  assert.equal(byIgn.GmI_bbubbu.provisional, true);
  assert.equal(byIgn.GmI_bbubbu.finalScore, 6.38); // 0.4 * 5.0 + 0.6 * 7.3 = 2.0 + 4.38
  assert.equal(byIgn.Gmi_brw.discordName, "카마");
  assert.equal(byIgn.Gmi_brw.personalScore, 1.71);
  assert.equal(byIgn.Gmi_brw.tier, 9);
  assert.equal(byIgn.GmI_Newbie.isFirstParticipation, true);
  assert.equal(byIgn.GmI_Newbie.tier, null);
  assert.equal(byIgn.GmI_Newbie.tierLabel, "첫참가");

  // PII 절대 미노출 검증 (discord_id · real_name · account_id · opaque key 전부 없음)
  const serialized = JSON.stringify(rAll.body);
  assert.doesNotMatch(serialized, /999999999|888888888|777777777|홍길동|김철수|account\.|secret_k/);

  // 2) ?ign= 부계 aka 조회 및 미등록 닉 조회
  const rAka = makeRes();
  await api.get({ query: { ign: "bbubbu1993" } }, rAka);
  assert.equal(rAka.code, 200);
  assert.equal(rAka.body.found, true);
  assert.equal(rAka.body.tierIgn, "GmI_bbubbu");
  assert.equal(rAka.body.finalScore, 6.38);

  const rUnknown = makeRes();
  await api.get({ query: { ign: "UnknownPlayer" } }, rUnknown);
  assert.equal(rUnknown.body.found, false);
  assert.equal(rUnknown.body.isFirstParticipation, true);
  assert.equal(rUnknown.body.tierLabel, "첫참가");

  // 3) 잘못된 season 400
  const rBad = makeRes();
  await api.get({ query: { season: "invalid" } }, rBad);
  assert.equal(rBad.code, 400);

  // 4) POST /refresh 권한 검사 + ops_state v3 저장 + 동주 시트 동기화 호출
  const rUnauth = makeRes();
  await api.postRefresh({ headers: {}, body: {} }, rUnauth);
  assert.equal(rUnauth.code, 401);

  const rRef = makeRes();
  await api.postRefresh({ headers: { "x-admin-key": "ok" }, body: { syncSheet: true } }, rRef);
  assert.equal(rRef.code, 200);
  assert.equal(rRef.body.ok, true);
  assert.equal(rRef.body.persisted, true);
  assert.equal(upserts.some((u) => u.row.key === "killrace:tiers" && u.row.value.v === 3), true);
  assert.equal(sheetCalls.length, 1);
  assert.equal(sheetCalls[0].opts.spreadsheetId, "1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE");

  // 5) POST /sync-sheet 단독 호출
  const rSync = makeRes();
  await api.postSyncSheet({ headers: { "x-admin-key": "ok" }, body: { dryRun: true } }, rSync);
  assert.equal(rSync.code, 200);
  assert.equal(rSync.body.ok, true);
  assert.equal(rSync.body.dryRun, true);
  assert.equal(sheetCalls.length, 2);
});

test("BLOCKER 1 · BLOCKER 2 · BLOCKER 3 · BLOCKER 4 · Secondary 6 회귀 검증", async () => {
  const kr = require("../killrace.cjs");
  const casualMod = require("../killrace-casual.cjs");

  // BLOCKER 1: toStoredTierState 는 첫참가(tier: null)를 stored.list 에 절대 넣지 않는다
  const stored = K.toStoredTierState([
    { ign: "Ace", tier: 1, rank: 1, tierLabel: "챌린저", games: 12, kills: 40, damage: 5000, personalScore: 7.5, finalScore: 7.5, blendMode: "killrace_only", isFirstParticipation: false },
    { ign: "GmI_First", tier: null, rank: null, tierLabel: "첫참가", games: 0, kills: 0, damage: 0, personalScore: null, finalScore: null, blendMode: "first_participation", isFirstParticipation: true },
  ]);
  assert.equal("ace" in stored.list, true);
  assert.equal("gmi_first" in stored.list, false, "첫참가는 stored.list 에 들어가면 안 된다");
  assert.equal("gmi_first" in stored.firstParticipationList, true);
  // killrace.cjs tierPenaltyMap 은 첫참가가 팀에 있을 때 0티어(-4)로 오인하지 않고 null(슬롯 순서 폴백)을 반환해야 한다
  const pen = kr._test.tierPenaltyMap(
    [
      { slot: 1, ign: "Ace", accountId: "account." + "1".repeat(32) },
      { slot: 2, ign: "GmI_First", accountId: "account." + "2".repeat(32) },
    ],
    stored
  );
  assert.equal(pen, null);

  // BLOCKER 2 + BLOCKER 3 + Secondary 6: 첫참가 killrace_members 조회는 found:false → killrace-casual.cjs 에서 opener 역할 정상 통과
  const queries = [];
  const NEWBIE_ACC = "account." + "9".repeat(32);
  const RANKED_ONLY_ACC = "account." + "8".repeat(32);
  const fakeCareer = {
    career: async () => ({
      season: "all",
      updatedAt: "2026-12-12T13:00:00.000Z",
      players: [
        { ign: "GmI_Ace", games: 15, kills: 45, damage: 6000, killsPerGame: 3.0, damagePerGame: 400, aka: [] },
      ],
    }),
  };
  const sbSelect = async (table, q) => {
    queries.push({ table, q });
    if (table === "killrace_members") {
      return [
        { ign: "GmI_FirstOpener", display_name: "첫참가팀장", account_id: NEWBIE_ACC, platform: "steam" },
        { ign: "GmI_RankedOnly", display_name: "경쟁전마스터", account_id: RANKED_ONLY_ACC, platform: "steam" },
      ];
    }
    if (table === "student_snapshots") {
      return [
        { player_name: "GmI_RankedOnly", account_id: RANKED_ONLY_ACC, tier: "Master", avg_damage: 400, avg_kills: 2.5, rounds_played: 60 },
      ];
    }
    return [];
  };
  const tiersApi = K.createTiers({ sbSelect, career: fakeCareer, now: () => Date.parse("2026-12-12T13:00:00.000Z"), log: { warn() {} } });

  const tableRes = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await tiersApi.get({ query: {} }, tableRes);
  // Secondary 6: role_event_entries 쿼리에 verified_at=not.is.null 필터 포함
  const roleQ = queries.find((x) => x.table === "role_event_entries");
  assert.ok(roleQ && roleQ.q.includes("verified_at=not.is.null"), "role_event_entries 쿼리에 verified_at=not.is.null 필수");

  // BLOCKER 3 + q_1797158 배치(잠정): 0판 + 경쟁전 20판+ 보유자 → placement_provisional (배치(잠정) · 숫자 1~9T · rankedBlended:true)
  const rkRow = tableRes.body.list.find((r) => r.ign === "GmI_RankedOnly");
  assert.equal(rkRow.rankedBlended, true);
  assert.equal(rkRow.tierSource, "placement_provisional");
  assert.equal(rkRow.placementBasis, "ranked_only");
  assert.equal(rkRow.isPlacementProvisional, true);
  assert.equal(rkRow.provisionalLabel, "배치(잠정)");
  assert.equal(rkRow.tier, 2); // Master(400 + 20 = 420 -> 2T 395~489)
  assert.equal(rkRow.ptsPerGame, 7.3);

  // BLOCKER 2: 첫참가 회원의 lookupAccount / lookupIgn 은 found:false 이면서 isFirstParticipation:true 유지
  const accLookup = await tiersApi.lookupAccount(NEWBIE_ACC, "GmI_FirstOpener");
  assert.equal(accLookup.found, false);
  assert.equal(accLookup.tier, null);
  assert.equal(accLookup.isFirstParticipation, true);
  assert.equal(accLookup.tierLabel, "첫참가");
  assert.equal(accLookup.discordName, "첫참가팀장");

  // killrace-casual.cjs 통합: opener 역할을 가진 첫참가 회원은 roleIdsOf 가 정상 호출되어 canOpen=true
  let roleLookupCalled = 0;
  const casual = casualMod.createCasual({
    sbSelect: async () => [],
    sbInsert: async (_t, row) => [row],
    sbPatch: async () => [],
    userOf: () => ({ id: "dc_first_opener" }),
    memberOf: async () => ({ id: 1, discord_id: "dc_first_opener", display_name: "첫참가팀장", account_id: NEWBIE_ACC, ign: "GmI_FirstOpener" }),
    tierOf: tiersApi.lookupAccount,
    roleIdsOf: async () => { roleLookupCalled += 1; return [casualMod.CASUAL_OPENER_ROLE_IDS[0]]; },
    ownerId: () => "owner_other",
    now: () => Date.parse("2026-12-12T10:00:00Z"),
    log: { log() {}, warn() {} },
  });
  const casualRes = { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } };
  await casual.getList({ query: {} }, casualRes);
  assert.equal(casualRes.code, 200);
  assert.equal(roleLookupCalled, 1, "첫참가 회원도 roleIdsOf 가 호출되어야 함");
  assert.equal(casualRes.body.me.canOpen, true);
  assert.equal(casualRes.body.me.via, "role");

  // BLOCKER 4: PUBG API 502 / 429 일시 장애 시 기존 정상 캐시 보존 · null 음수 캐시 미기록 · 429 즉시 조기 중단
  const savedOps = new Map();
  savedOps.set(K.RANKED_CACHE_KEY, {
    v: 1,
    updatedAt: "2026-12-12T00:00:00.000Z", // >6h 만료된 기존 정상 캐시
    byIgn: {
      p_transient502: {
        ign: "P_Transient502",
        rankedStats: { tier: "Master", avgDamage: 400, avgKills: 2.5, roundsPlayed: 50, rankedScore: 7.3 },
        fetchedAt: "2026-12-12T00:00:00.000Z",
      },
    },
  });
  const fetchCalls = [];
  const api429 = K.createTiers({
    sbSelect: async (table, q) => {
      if (table === "ops_state" && q.includes(encodeURIComponent(K.RANKED_CACHE_KEY))) {
        return [{ value: savedOps.get(K.RANKED_CACHE_KEY) }];
      }
      return [];
    },
    sbUpsert: async (_t, row) => { savedOps.set(row.key, row.value); return row; },
    career: {
      career: async () => ({
        season: "all",
        updatedAt: "2026-12-12T13:00:00.000Z",
        players: [
          { ign: "P_Ok", games: 3, kills: 24, damage: 3000 },            // 1위(ps=18.0) -> 1번째 조회 성공
          { ign: "P_Transient502", games: 4, kills: 8, damage: 1200 },   // 2위(캐시 Master 블렌딩 6.38) -> 2번째 조회 502(캐시 보존)
          { ign: "P_Rate429", games: 5, kills: 10, damage: 1500 },       // 3위(ps=5.0) -> 3번째 조회 429(즉시 조기 중단)
          { ign: "P_ShouldNotRun", games: 2, kills: 2, damage: 200 },    // 4위(ps=2.0) -> 429 이후 호출 금지
        ],
      }),
    },
    fetchRankedStats: async ({ ign }) => {
      fetchCalls.push(ign);
      if (ign === "P_Ok") return { tier: "Diamond", roundsPlayed: 40, avgDamage: 300, avgKills: 2.0 };
      if (ign === "P_Transient502") throw Object.assign(new Error("pubg_502"), { status: 502 });
      if (ign === "P_Rate429") throw Object.assign(new Error("rate_limit"), { status: 429 });
      return { tier: "Gold", roundsPlayed: 20, avgDamage: 180, avgKills: 1.0 };
    },
    now: () => Date.parse("2026-12-12T13:00:00.000Z"),
    log: { warn() {} },
  });

  const refOut = await api429.refreshTable({ refreshRanked: true, maxFetch: 15 });
  assert.equal(refOut.ok, true);
  assert.equal(refOut.rankedRefreshed, 1);
  assert.equal(refOut.rankedFailed, 2);
  assert.equal(refOut.rateLimited, true);
  // 429 이후 P_ShouldNotRun 은 호출되지 않고 조기 중단되어야 한다
  assert.deepEqual(fetchCalls, ["P_Ok", "P_Transient502", "P_Rate429"]);
  const nextCache = savedOps.get(K.RANKED_CACHE_KEY);
  // P_Ok 는 신규 정상 캐시 저장
  assert.equal(nextCache.byIgn.p_ok.rankedStats.tier, "Diamond");
  // P_Transient502 는 502 장애에도 기존 Master(7.3) 정상 캐시가 오염 없이 그대로 보존되어야 함!
  assert.equal(nextCache.byIgn.p_transient502.rankedStats.tier, "Master");
  assert.equal(nextCache.byIgn.p_transient502.rankedStats.avgDamage, 400);
  // P_Rate429 는 6시간 null 음수 캐시가 기록되지 않아야 함!
  assert.equal("p_rate429" in nextCache.byIgn, false);
});

test("시즌 분리(current/archive/all) · 스위치(GET/POST /config) · 12/12 컷 병합 · sheet-export TSV · onTiersRefreshed 훅", async () => {
  const cutMod = require("../killrace-1212-cut.cjs");
  const opsStore = new Map();
  let refreshedHookPayload = null;
  const fakeCareer = {
    career: async (_ids, { season }) => {
      if (season === "beta") {
        return {
          season: "beta",
          events: [1, 2, 3, 4, 5, 6, 7, 9],
          updatedAt: "2026-12-12T14:00:00.000Z",
          players: [
            { ign: "Gmi_brw", games: 19, kills: 13, damage: 2090, killsPerGame: 0.68, damagePerGame: 110, aka: [] },
            { ign: "GmI_bbubbu", games: 16, kills: 31, damage: 4789, killsPerGame: 1.94, damagePerGame: 299, aka: [] },
            { ign: "GmI_OldOnly", games: 15, kills: 30, damage: 4500, killsPerGame: 2.0, damagePerGame: 300, aka: [] },
          ],
        };
      }
      return {
        season: "official",
        events: [10],
        updatedAt: "2026-12-12T14:00:00.000Z",
        players: [
          { ign: "Gmi_brw", games: 7, kills: 4, damage: 651, killsPerGame: 0.57, damagePerGame: 93, teamDamage: 7000, teamSizeAvg: 4, teamChickens: 0, aka: [] },
          { ign: "GmI_Hyun", games: 10, kills: 28, damage: 3890, killsPerGame: 2.8, damagePerGame: 389, teamDamage: 14000, teamSizeAvg: 4, teamChickens: 2, aka: [] },
          // 이전 티어 6T(동주 시트)에서 급상승 케이스: rawTier=1T → oneTierStepLimit ON 이면 5T 로 제한!
          { ign: "GmI_Terror", games: 10, kills: 50, damage: 6000, killsPerGame: 5.0, damagePerGame: 600, teamDamage: 18000, teamSizeAvg: 4, teamChickens: 4, aka: [] },
        ],
      };
    },
  };
  const sbSelect = async (table, q) => {
    if (table === "ops_state") {
      for (const [k, v] of opsStore.entries()) {
        if (q.includes(encodeURIComponent(k))) return [{ value: v, updated_at: "2026-12-12T14:00:00.000Z" }];
      }
    }
    if (table === "killrace_members") {
      return [{ ign: "GmI_OldOnly", display_name: "복귀예정", account_id: "account." + "7".repeat(32), platform: "steam" }];
    }
    return [];
  };
  const sbUpsert = async (_t, row) => { opsStore.set(row.key, row.value); return row; };
  const cutResolver = {
    resolve: async () => cutMod.compute92PtCut(cutMod.DONGJU_SHEET_1212_MATCHES, { source: "dongju_sheet_fallback" }),
  };

  const api = K.createTiers({
    sbSelect,
    sbUpsert,
    career: fakeCareer,
    cut1212Resolver: cutResolver,
    onTiersRefreshed: async (payload) => { refreshedHookPayload = payload; return { ok: true, totalPlayers: payload.rows.length }; },
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "secret",
    now: () => Date.parse("2026-12-12T14:00:00.000Z"),
    log: { warn() {} },
  });
  const makeRes = () => ({ code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });

  // 1) 기본 ?season=current: 9회 + 12/12 컷 적용(제외 2판 빠짐) + 지난 시즌(1~8회) 보관 메타 + 1칸 승급 제한 확인
  const rCur = makeRes();
  await api.get({ query: {} }, rCur);
  assert.equal(rCur.code, 200);
  assert.equal(rCur.body.season, "current");
  assert.deepEqual(rCur.body.events, [10, 11]);
  assert.equal(rCur.body.archiveSeason.readOnly, true);
  assert.equal(rCur.body.cut1212.excludedCount, 2);

  const byCur = Object.fromEntries(rCur.body.list.map((x) => [x.ign, x]));
  // 카마: 9회 7판 + 12/12 인정 5판(6판 제외!) = 12판
  assert.equal(byCur.Gmi_brw.games, 12);
  assert.equal(byCur.Gmi_brw.provisional, false);
  assert.ok(byCur.Gmi_brw.archiveRef && byCur.Gmi_brw.archiveRef.games === 19);
  // 뿌뿌: 12/12 인정 3판 <= 5판 → 잠정
  assert.equal(byCur.GmI_bbubbu.games, 3);
  assert.equal(byCur.GmI_bbubbu.provisional, true);
  // GmI_Terror: 이전 6T → rawTier=1T → oneTierStepLimit ON 이므로 5T 로 1칸 제한!
  assert.equal(byCur.GmI_Terror.prevTier, 6);
  assert.equal(byCur.GmI_Terror.rawTier, 1);
  assert.equal(byCur.GmI_Terror.tier, 5);
  assert.equal(byCur.GmI_Terror.stepCapped, true);
  // 1~8회만 참여(이번 시즌 0판): 예전 킬내기 기록 기반으로 배치(잠정) 숫자 티어 자동 부여 (첫참가 탈락 방지!)
  assert.equal(byCur.GmI_OldOnly.games, 0);
  assert.equal(byCur.GmI_OldOnly.isFirstParticipation, false);
  assert.equal(byCur.GmI_OldOnly.isPlacementProvisional, true);
  assert.equal(byCur.GmI_OldOnly.tierSource, "placement_provisional");
  assert.equal(byCur.GmI_OldOnly.provisionalLabel, "배치(잠정)");
  assert.ok(byCur.GmI_OldOnly.tier >= 1 && byCur.GmI_OldOnly.tier <= 9);
  assert.ok(byCur.GmI_OldOnly.placementRef && byCur.GmI_OldOnly.placementRef.usage === "placement_provisional");

  // 2) ?season=archive: 1~8회 보관만 반환
  const rArc = makeRes();
  await api.get({ query: { season: "archive" } }, rArc);
  assert.equal(rArc.code, 200);
  assert.equal(rArc.body.season, "archive");
  assert.ok(rArc.body.list.some((x) => x.ign === "GmI_OldOnly" && x.games === 15));

  // 3) GET/POST /api/killrace/tiers/config 스위치 변경 (admin 인증 필수 · 잘못된 값 400)
  const rCfgUnauth = makeRes();
  await api.postConfig({ headers: {}, body: { oneTierStepLimit: false } }, rCfgUnauth);
  assert.equal(rCfgUnauth.code, 401);

  const rCfgBad = makeRes();
  await api.postConfig({ headers: { "x-admin-key": "secret" }, body: { timeCutMode: "unknown" } }, rCfgBad);
  assert.equal(rCfgBad.code, 400);

  const rCfgSet = makeRes();
  await api.postConfig({ headers: { "x-admin-key": "secret" }, body: { oneTierStepLimit: false, timeCutMode: "hard_cut" } }, rCfgSet);
  assert.equal(rCfgSet.code, 200);
  assert.equal(rCfgSet.body.config.oneTierStepLimit, false);
  assert.equal(rCfgSet.body.config.timeCutMode, "hard_cut");

  // oneTierStepLimit OFF 적용 후 재조회 → GmI_Terror 가 1T 그대로 반영됨
  const rCurOff = makeRes();
  await api.get({ query: { season: "current" } }, rCurOff);
  const terrorOff = rCurOff.body.list.find((x) => x.ign === "GmI_Terror");
  assert.equal(terrorOff.tier, 1);
  assert.equal(terrorOff.stepCapped, false);

  // 4) GET /api/killrace/tiers/sheet-export (JSON + TSV)
  const rExp = makeRes();
  await api.getSheetExport({ query: { season: "current" } }, rExp);
  assert.equal(rExp.code, 200);
  assert.equal(rExp.body.ok, true);
  assert.equal(rExp.body.tabName, "GMI티어표");
  assert.match(rExp.body.acTsv, /Gmi_brw/);

  const rExpTsv = makeRes();
  await api.getSheetExport({ query: { season: "current", format: "tsv" } }, rExpTsv);
  assert.equal(rExpTsv.code, 200);
  assert.match(rExpTsv.headers["Content-Type"], /tab-separated-values/);
  assert.match(rExpTsv.body, /배그닉\t디코닉/);

  // 5) POST /refresh → onTiersRefreshed(시즌 종합지표 적재 훅) 호출 확인
  const rRef = makeRes();
  await api.postRefresh({ headers: { "x-admin-key": "secret" }, body: { refreshRanked: false } }, rRef);
  assert.equal(rRef.code, 200);
  assert.ok(refreshedHookPayload && refreshedHookPayload.rows.length > 0);
  assert.equal(rRef.body.seasonMetrics.ok, true);

  // Nit: mergeCareerWith1212 연승 보너스 재계산 및 matchSeries 시간순 정렬 확인
  const streakCut = cutMod.compute92PtCut([
    { eventId: 11, teamName: "동주팀", alliance: "A", seq: 2, matchId: "s2", score: 50, chicken: true, place: 1, startedAt: "2026-12-12T12:10:00Z", endedAt: "2026-12-12T12:25:00Z", members: [{ ign: "wuslrhdwb", kills: 5, damage: 500, dead: false }] },
    { eventId: 11, teamName: "동주팀", alliance: "A", seq: 1, matchId: "s1", score: 50, chicken: true, place: 1, startedAt: "2026-12-12T11:40:00Z", endedAt: "2026-12-12T12:00:00Z", members: [{ ign: "wuslrhdwb", kills: 5, damage: 500, dead: false }] },
  ]);
  let capturedCareer = null;
  const apiStreak = K.createTiers({
    sbSelect: async () => [],
    career: { career: async (_i, { season }) => ({ season, events: [10], updatedAt: "2026-12-12T15:00:00Z", players: [{ ign: "wuslrhdwb", games: 1, kills: 3, damage: 300, teamDamage: 1200, teamChickens: 0, teamWinStreakBonus: 0, matchSeries: [{ eventId: 10, startedAt: "2026-12-10T11:40:00Z", kills: 3, damage: 300, personalScore: 6.0 }], events: [10], aka: [] }] }) },
    cut1212Resolver: { resolve: async () => streakCut },
    onTiersRefreshed: async (p) => { capturedCareer = p.careerPlayers; return { ok: true }; },
    isAdmin: () => true,
    now: () => Date.parse("2026-12-12T15:00:00Z"),
    log: { warn() {} },
  });
  await apiStreak.refreshTable({ refreshRanked: false });
  const dj = capturedCareer.find((p) => p.ign === "wuslrhdwb");
  assert.equal(dj.games, 3);
  assert.equal(dj.teamWinStreakBonus, 0.5);
  assert.ok(dj.teamWinStreakPerGame > 0);
  assert.deepEqual(dj.matchSeries.map((m) => m.startedAt), [
    "2026-12-10T11:40:00Z",
    "2026-12-12T11:40:00.000Z",
    "2026-12-12T12:10:00.000Z",
  ]);
});
