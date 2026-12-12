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

  // 1) 전체 공개 테이블 조회
  const rAll = makeRes();
  await api.get({ query: {} }, rAll);
  assert.equal(rAll.code, 200);
  assert.equal(rAll.body.formula, "personal_score_v1");
  assert.equal(rAll.body.count, 4);
  assert.equal(rAll.body.tieredCount, 3);
  assert.equal(rAll.body.firstParticipationCount, 1);

  const byIgn = Object.fromEntries(rAll.body.list.map((x) => [x.ign, x]));
  assert.equal(byIgn.GmI_yoonpyo.tier, 1);
  assert.equal(byIgn.GmI_bbubbu.discordName, "뿌뿌");
  assert.equal(byIgn.GmI_bbubbu.blendMode, "blended");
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
