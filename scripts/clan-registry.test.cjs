"use strict";
// GmI /등록계 플랫폼별 최대 2계정(카카오 2 + 스팀 2 = 총 4계정) · 46시즌+ 카배·스배 최고 전적 1개 · PKL 단위 테스트
// (항목 1285 · 2027-01-02 오너 승인)
//   - 플랫폼별 최대 2개(카카오 2 + 스팀 2 = 총 4개) 경계 검증 (스팀 3번째 차단 · 스팀 2 보유 중 카카오 추가 허용 · 총 4개 초과 차단)
//   - 동일 닉네임 스팀/카카오 공존 허용 + 동일 플랫폼 내 대소문자 무시 중복/account_id 닉변 갱신
//   - 등록 해제(플랫폼 지정 닉네임 · 버튼 rowId · 타인 행 보호 · 중복 클릭 안전) 후 재등록 허용
//   - 46시즌 경계(45시즌 카카오 제외 vs 46시즌+ 카카오·스팀 샤드 통합 최고 전적 1개 반영) + 샤드 조회·장애 폴백 검증
//   - PWS→PKL 문구 동기화(확인 프롬프트 · 완료 카드 · gmi.html · slash-commands.cjs)
//   - DB 트리거(§121 플랫폼 2/총 4 · 구 §118 MAX 2 트리거 · 구 UNIQUE 제약) 에러 방어
//   - REST API(/api/clan-registry/policy · /api/clan-registry/me) 및 §118·§121 DDL 정합 검증
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const R = require("../clan-registry.cjs");
const S = require("../slash-commands.cjs");

function createFakeStore(initialRegistry = [], initialHistory = []) {
  let nextRegId = initialRegistry.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  let nextHistId = initialHistory.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  const tables = {
    clan_registry: initialRegistry.map((r) => ({ ...r })),
    registry_history: initialHistory.map((r) => ({ ...r })),
  };

  function parseFilters(query) {
    const conds = [];
    for (const part of String(query || "").split("&")) {
      if (!part) continue;
      const idx = part.indexOf("=");
      if (idx < 0) continue;
      const key = part.slice(0, idx);
      const val = part.slice(idx + 1);
      if (key === "select" || key === "order" || key === "limit") continue;
      if (val.startsWith("eq.")) {
        conds.push({ key, op: "eq", value: decodeURIComponent(val.slice(3)) });
      } else if (val === "is.null") {
        conds.push({ key, op: "is.null" });
      }
    }
    return conds;
  }

  function matches(row, conds) {
    return conds.every((c) => {
      if (c.op === "is.null") return row[c.key] === null || row[c.key] === undefined;
      if (c.op === "eq") return String(row[c.key]) === String(c.value);
      return true;
    });
  }

  return {
    tables,
    sbSelect: async (table, query) => {
      const conds = parseFilters(query);
      return tables[table]
        .filter((row) => matches(row, conds))
        .sort((a, b) => Number(a.id || 0) - Number(b.id || 0))
        .map((r) => ({ ...r }));
    },
    sbInsert: async (table, row) => {
      const id = table === "clan_registry" ? nextRegId++ : nextHistId++;
      const inserted = { id, valid_to: null, ...row };
      tables[table].push(inserted);
      return { ...inserted };
    },
    sbPatch: async (table, filter, patch) => {
      const conds = parseFilters(filter);
      const out = [];
      for (const row of tables[table]) {
        if (matches(row, conds)) {
          Object.assign(row, patch);
          out.push({ ...row });
        }
      }
      return out;
    },
    sbDelete: async (table, filter) => {
      const conds = parseFilters(filter);
      tables[table] = tables[table].filter((row) => !matches(row, conds));
    },
  };
}

function createMiniApp() {
  const routes = [];
  const register = (method, routePath, ...handlers) => routes.push({ method, routePath, handlers });
  const app = (req, res) => {
    const urlObj = new URL(req.url, "http://127.0.0.1");
    req.path = urlObj.pathname;
    req.query = Object.fromEntries(urlObj.searchParams.entries());
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => {
      if (!res.getHeader("Content-Type")) res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(obj));
      return res;
    };
    const match = routes.find((r) => r.method === req.method && r.routePath === req.path);
    if (!match) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    let idx = 0;
    const next = () => {
      const fn = match.handlers[idx++];
      if (!fn) return;
      Promise.resolve(fn(req, res, next)).catch(() => {
        if (!res.writableEnded) {
          res.statusCode = 500;
          res.end(JSON.stringify({ error: "internal_error" }));
        }
      });
    };
    next();
  };
  app.get = (p, ...h) => register("GET", p, ...h);
  return app;
}

test("상수 및 정본 문구 검증 (플랫폼별 MAX 2 · 총 4 · 46시즌+ · PKL)", () => {
  assert.equal(R.MAX_CLAN_REGISTRY_PER_PLATFORM, 2);
  assert.equal(R.MAX_CLAN_REGISTRY_PER_USER, 4);
  assert.equal(R.KAKAO_BEST_STATS_MIN_SEASON, 46);
  assert.equal(R.LEAGUE_NAME, "PKL");
  assert.deepEqual([...R.SUPPORTED_PLATFORMS], ["steam", "kakao"]);
  assert.ok(R.MAX_REGISTRY_BLOCK_MESSAGE.includes("카카오 최대 2개 + 스팀 최대 2개, 총 4개"));
  assert.equal(R.pubgShardOf("kakao"), "kakao");
  assert.equal(R.pubgShardOf("카카오"), "kakao");
  assert.equal(R.pubgShardOf("steam"), "steam");
});

test("플랫폼별 최대 2개 + 총 4개 경계: 스팀 2 → 스팀 3 차단 → 카카오 1·2 허용 → 총 4/4 후 양 플랫폼 차단", async () => {
  const store = createFakeStore();
  let tick = 0;
  const svc = R.createRegistryService({
    ...store,
    hasPwsEligibleCol: () => true,
    now: () => `2027-01-02T01:00:0${++tick}Z`,
  });

  // 1) 스팀 #1 (스팀 1/2 · 카카오 0/2 · 총 1/4)
  const s1 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "steam",
    pubgName: "GmI_Steam1",
    accountId: "account.s1",
    activeHours: "밤",
    pklEligible: true,
    season: 46,
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.action, "insert");
  assert.equal(s1.totalCount, 1);
  assert.deepEqual(s1.counts, { steam: 1, kakao: 0, total: 1 });
  assert.equal(store.tables.clan_registry[0].pws_eligible, true);

  // 2) 스팀 #2 (스팀 2/2 · 카카오 0/2 · 총 2/4)
  const s2 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "steam",
    pubgName: "GmI_Steam2",
    accountId: "account.s2",
    activeHours: "밤",
    pklEligible: true,
    season: 46,
  });
  assert.equal(s2.ok, true);
  assert.equal(s2.isSecondAccount, true);
  assert.deepEqual(s2.counts, { steam: 2, kakao: 0, total: 2 });

  // 3) 스팀 #3 시도 → 총 2/4여도 스팀 2/2 상한으로 차단! + 카카오 여유 슬롯 안내
  const s3 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "steam",
    pubgName: "GmI_Steam3",
    accountId: "account.s3",
    season: 46,
  });
  assert.equal(s3.ok, false);
  assert.equal(s3.reason, "platform_limit_exceeded");
  assert.equal(s3.blockScope, "platform");
  assert.equal(s3.platform, "steam");
  assert.equal(store.tables.clan_registry.length, 2, "스팀 상한 차단 시 DB 행 불변");

  const steamBlockMsg = R.buildMaxReachedMessage(s3.existing, { platform: "steam" });
  assert.ok(steamBlockMsg.includes("스팀 등록계는 최대 2개까지 등록 가능합니다"));
  assert.ok(steamBlockMsg.includes("카카오 슬롯은 아직 2개 남아 있어요"));
  assert.ok(steamBlockMsg.includes("카카오 0/2 · 스팀 2/2 · 총 2/4개"));

  // 4) 스팀 2/2 가득 찬 상태에서도 카카오 #1 추가 허용! (총 3/4)
  const k1 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "kakao",
    pubgName: "GmI_Kakao1",
    accountId: "account.k1",
    pklEligible: true,
    season: 46,
  });
  assert.equal(k1.ok, true);
  assert.equal(k1.action, "insert");
  assert.deepEqual(k1.counts, { steam: 2, kakao: 1, total: 3 });

  // 5) 카카오 #2 추가 허용! (스팀 2/2 · 카카오 2/2 · 총 4/4)
  const k2 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "kakao",
    pubgName: "GmI_Kakao2",
    accountId: "account.k2",
    pklEligible: true,
    season: 46,
  });
  assert.equal(k2.ok, true);
  assert.equal(k2.isSecondAccount, true);
  assert.deepEqual(k2.counts, { steam: 2, kakao: 2, total: 4 });
  assert.equal(store.tables.clan_registry.length, 4);

  // 6) 총 4/4 상태에서 카카오 #3, 스팀 #3 모두 차단
  const k3 = await svc.registerAccount({
    discordId: "u100",
    realName: "홍길동",
    platform: "kakao",
    pubgName: "GmI_Kakao3",
    accountId: "account.k3",
    season: 46,
  });
  assert.equal(k3.ok, false);
  assert.equal(k3.reason, "platform_limit_exceeded");
  assert.equal(store.tables.clan_registry.length, 4);

  const kakaoFullMsg = R.buildMaxReachedMessage(k3.existing, { platform: "kakao" });
  assert.ok(kakaoFullMsg.includes("카카오 2/2 · 스팀 2/2 · 총 4/4개"));
  assert.ok(!kakaoFullMsg.includes("슬롯은 아직"), "양쪽 다 찼을 때는 여유 슬롯 힌트 미출력");
});

test("카카오 2/2 단독 보유 시 카카오 #3 차단 + 스팀 #1 추가 허용 경계", async () => {
  const store = createFakeStore([
    { id: 1, discord_id: "u150", platform: "kakao", pubg_name: "KOne", account_id: "acc.k1", season: 46 },
    { id: 2, discord_id: "u150", platform: "kakao", pubg_name: "KTwo", account_id: "acc.k2", season: 46 },
  ]);
  const svc = R.createRegistryService({ ...store, now: () => "2027-01-02T01:30:00Z" });

  const k3 = await svc.registerAccount({
    discordId: "u150",
    realName: "카배유저",
    platform: "kakao",
    pubgName: "KThree",
    accountId: "acc.k3",
    season: 46,
  });
  assert.equal(k3.ok, false);
  assert.equal(k3.reason, "platform_limit_exceeded");

  const s1 = await svc.registerAccount({
    discordId: "u150",
    realName: "카배유저",
    platform: "steam",
    pubgName: "SOne",
    accountId: "acc.s1",
    season: 46,
  });
  assert.equal(s1.ok, true);
  assert.deepEqual(s1.counts, { steam: 1, kakao: 2, total: 3 });
});

test("스팀·카카오 동일 닉네임 공존 허용 + 동일 플랫폼 중복·닉변 갱신 + 4/4 가득 찬 상태 기존 계정 갱신", async () => {
  const store = createFakeStore([
    { id: 10, discord_id: "u200", real_name: "김철수", platform: "steam", pubg_name: "SameNick", account_id: "acc.s1", season: 46, active_hours: "저녁" },
    { id: 11, discord_id: "u200", real_name: "김철수", platform: "steam", pubg_name: "SteamAlt", account_id: "acc.s2", season: 46, active_hours: "저녁" },
  ]);
  const svc = R.createRegistryService({ ...store, now: () => "2027-01-02T02:00:00Z" });

  // 스팀에 SameNick 이 있어도 카카오에 SameNick 등록 → 덮어쓰기가 아니라 새 카카오 행 추가!
  const addKakaoSameNick = await svc.registerAccount({
    discordId: "u200",
    realName: "김철수",
    platform: "kakao",
    pubgName: "SameNick",
    accountId: "acc.k1",
    activeHours: "밤",
    season: 46,
  });
  assert.equal(addKakaoSameNick.ok, true);
  assert.equal(addKakaoSameNick.action, "insert");
  assert.deepEqual(addKakaoSameNick.counts, { steam: 2, kakao: 1, total: 3 });

  // 카카오 2번째 계정 추가 → 총 4/4
  const addKakao2 = await svc.registerAccount({
    discordId: "u200",
    realName: "김철수",
    platform: "kakao",
    pubgName: "KakaoAlt",
    accountId: "acc.k2",
    season: 46,
  });
  assert.equal(addKakao2.ok, true);
  assert.deepEqual(addKakao2.counts, { steam: 2, kakao: 2, total: 4 });

  // 4/4 가득 찬 상태에서도 동일 플랫폼 대소문자 무시 재등록 → 차단 없이 기존 행 갱신!
  const updKakao = await svc.registerAccount({
    discordId: "u200",
    realName: "김철수",
    platform: "kakao",
    pubgName: "samenick",
    accountId: "acc.k1",
    activeHours: "새벽",
    season: 46,
  });
  assert.equal(updKakao.ok, true);
  assert.equal(updKakao.action, "update");
  assert.equal(updKakao.totalCount, 4);
  assert.equal(store.tables.clan_registry.find((r) => r.account_id === "acc.k1").active_hours, "새벽");
  assert.equal(store.tables.clan_registry.find((r) => r.account_id === "acc.s1").active_hours, "저녁", "스팀 SameNick 행 무영향");

  // 동일 플랫폼 + 동일 account_id 닉변 갱신 → 새 슬롯 소비 없이 갱신 + SCD-2 이력 기록
  const renameSteam = await svc.registerAccount({
    discordId: "u200",
    realName: "김철수",
    platform: "steam",
    pubgName: "SteamRenamed",
    accountId: "acc.s2",
    season: 46,
  });
  assert.equal(renameSteam.ok, true);
  assert.equal(renameSteam.action, "update");
  assert.equal(renameSteam.totalCount, 4);
  assert.equal(store.tables.clan_registry.find((r) => r.id === 11).pubg_name, "SteamRenamed");
});

test("등록 해제(플랫폼 지정 동일 닉 구분 · rowId · 타인 보호) 후 슬롯 복구 재등록", async () => {
  const store = createFakeStore(
    [
      { id: 31, discord_id: "u400", platform: "steam", pubg_name: "TwinNick", account_id: "acc.s1", season: 46 },
      { id: 32, discord_id: "u400", platform: "steam", pubg_name: "SteamTwo", account_id: "acc.s2", season: 46 },
      { id: 33, discord_id: "u400", platform: "kakao", pubg_name: "TwinNick", account_id: "acc.k1", season: 46 },
      { id: 34, discord_id: "u999", platform: "steam", pubg_name: "OtherUser", account_id: "acc.9", season: 46 },
    ],
    [
      { id: 10, discord_id: "u400", season: 46, platform: "steam", pubg_name: "TwinNick", account_id: "acc.s1", valid_to: null },
      { id: 11, discord_id: "u400", season: 46, platform: "kakao", pubg_name: "TwinNick", account_id: "acc.k1", valid_to: null },
    ]
  );
  const svc = R.createRegistryService({ ...store, now: () => "2027-01-02T04:00:00Z" });

  // 타인의 rowId 삭제 시도 → 차단(not_found)
  const hijack = await svc.unregisterAccount({ discordId: "u400", season: 46, rowId: 34 });
  assert.equal(hijack.ok, false);
  assert.equal(hijack.reason, "not_found");
  assert.equal(store.tables.clan_registry.length, 4);

  // platform="kakao" 지정으로 TwinNick 해제 → 스팀 TwinNick 은 유지되고 카카오 TwinNick 만 해제!
  const delKakao = await svc.unregisterAccount({ discordId: "u400", season: 46, pubgName: "twinnick", platform: "kakao" });
  assert.equal(delKakao.ok, true);
  assert.equal(delKakao.removed.id, 33);
  assert.deepEqual(delKakao.counts, { steam: 2, kakao: 0, total: 2 });
  assert.equal(store.tables.registry_history.find((h) => h.account_id === "acc.k1").valid_to, "2027-01-02T04:00:00Z");
  assert.equal(store.tables.registry_history.find((h) => h.account_id === "acc.s1").valid_to, null);

  // 스팀 1개 rowId 로 해제 → 스팀 1/2로 열림 → 새 스팀 계정 등록 허용!
  const delSteam = await svc.unregisterAccount({ discordId: "u400", season: 46, rowId: 31 });
  assert.equal(delSteam.ok, true);
  assert.deepEqual(delSteam.counts, { steam: 1, kakao: 0, total: 1 });

  const addSteamNew = await svc.registerAccount({
    discordId: "u400",
    realName: "테스터",
    platform: "steam",
    pubgName: "SteamFresh",
    accountId: "acc.s3",
    season: 46,
  });
  assert.equal(addSteamNew.ok, true);
  assert.deepEqual(addSteamNew.counts, { steam: 2, kakao: 0, total: 2 });
});

test("46시즌 경계 · kakao/steam 샤드 조회 · 최고 전적 1개 자동 반영 검증", async () => {
  assert.equal(R.isKakaoRankedEligibleSeason(45), false);
  assert.equal(R.isKakaoRankedEligibleSeason(46), true);
  assert.equal(R.isKakaoRankedEligibleSeason(47), true);

  const accounts = [
    { platform: "steam", pubg_name: "SteamMain", account_id: "acc.s1" },
    { platform: "steam", pubg_name: "SteamSub", account_id: "acc.s2" },
    { platform: "kakao", pubg_name: "KakaoMain", account_id: "acc.k1" },
    { platform: "kakao", pubg_name: "KakaoSub", account_id: "acc.k2" },
  ];

  const statsMap = {
    "steam:acc.s1": { hasRanked: true, tierIdx: 6, tierLabel: "Diamond 2", bestRP: 3150, avgDamage: 240, rounds: 80 },
    "steam:acc.s2": { hasRanked: true, tierIdx: 5, tierLabel: "Crystal 3", bestRP: 2700, avgDamage: 190, rounds: 40 },
    "kakao:acc.k1": { hasRanked: true, tierIdx: 8, tierLabel: "서바이버", bestRP: 3850, avgDamage: 410, rounds: 110 },
    "kakao:acc.k2": { hasRanked: false },
  };

  // 1) 45시즌(경계 미만): 카카오 샤드는 조회하지 않고 스팀 최고 전적 1개(SteamMain)만 반영!
  const calledShards45 = [];
  const res45 = await R.fetchBestSeasonRecord({
    accounts,
    season: 45,
    fetchRanked: async (shard, accountId) => {
      calledShards45.push(`${shard}:${accountId}`);
      return statsMap[`${shard}:${accountId}`];
    },
  });
  assert.equal(res45.kakaoIncluded, false);
  assert.equal(res45.evaluatedCount, 2);
  assert.deepEqual(calledShards45, ["steam:acc.s1", "steam:acc.s2"]);
  assert.equal(res45.best.platform, "steam");
  assert.equal(res45.best.pubg_name, "SteamMain");
  assert.equal(res45.best.stats.bestRP, 3150);

  // 2) 46시즌(경계 이상): 카카오 샤드 + 스팀 샤드 전부 조회 → 통합 최고 전적 1개(KakaoMain · 서바이버 3850RP) 반영!
  const calledShards46 = [];
  const preloaded = new Map([["steam:acc.s1", statsMap["steam:acc.s1"]]]);
  const res46 = await R.fetchBestSeasonRecord({
    accounts,
    season: 46,
    preloaded,
    fetchRanked: async (shard, accountId) => {
      calledShards46.push(`${shard}:${accountId}`);
      if (accountId === "acc.k2") throw new Error("transient_404"); // 개별 오류 비차단
      return statsMap[`${shard}:${accountId}`];
    },
  });
  assert.equal(res46.kakaoIncluded, true);
  assert.equal(res46.evaluatedCount, 4);
  assert.ok(!calledShards46.includes("steam:acc.s1"), "preloaded 계정은 중복 API 호출 생략");
  assert.ok(calledShards46.includes("kakao:acc.k1"), "kakao 샤드 실조회");
  assert.equal(res46.best.platform, "kakao");
  assert.equal(res46.best.shard, "kakao");
  assert.equal(res46.best.pubg_name, "KakaoMain");
  assert.equal(res46.best.stats.bestRP, 3850);
  assert.ok(R.formatBestRecordSummary(res46.best).includes("카카오 **KakaoMain** (서바이버 · 3850RP)"));

  // 3) 46시즌+ 스팀이 더 높으면 스팀 1개 선택 · 전부 미기록이면 best=null
  const steamWins = R.selectBestSeasonRecord([
    { platform: "kakao", pubg_name: "KHigh", stats: { hasRanked: true, tierIdx: 6, bestRP: 3100, avgDamage: 260, rounds: 50 } },
    { platform: "steam", pubg_name: "SHigher", stats: { hasRanked: true, tierIdx: 7, bestRP: 3550, avgDamage: 320, rounds: 60 } },
  ], 46);
  assert.equal(steamWins.best.pubg_name, "SHigher");
  assert.equal(steamWins.best.platform, "steam");

  const noneRanked = R.selectBestSeasonRecord([
    { platform: "kakao", pubg_name: "K0", stats: { hasRanked: false } },
    { platform: "steam", pubg_name: "S0", stats: { hasRanked: false } },
  ], 46);
  assert.equal(noneRanked.best, null);
});

test("DB 트리거(§121 플랫폼 2 / 총 4 · 구 §118 MAX 2) 및 구 UNIQUE 제약 에러 방어", async () => {
  // 1) §121 플랫폼 2계정 동시 레이스 트리거 차단
  const existingSteam2 = [
    { id: 1, discord_id: "u500", platform: "steam", pubg_name: "S1", account_id: "s1", season: 46 },
    { id: 2, discord_id: "u500", platform: "steam", pubg_name: "S2", account_id: "s2", season: 46 },
  ];
  let callA = 0;
  const svcPlatTrigger = R.createRegistryService({
    sbSelect: async () => (++callA === 1 ? [existingSteam2[0]] : existingSteam2),
    sbInsert: async () => {
      const err = new Error("supabase_insert_400 · clan_registry_platform_limit_exceeded");
      err.body = "clan_registry_platform_limit_exceeded";
      throw err;
    },
    sbPatch: async () => [],
    sbDelete: async () => {},
  });
  const resPlat = await svcPlatTrigger.registerAccount({
    discordId: "u500",
    realName: "동시",
    platform: "steam",
    pubgName: "S3",
    accountId: "s3",
    season: 46,
  });
  assert.equal(resPlat.ok, false);
  assert.equal(resPlat.reason, "platform_limit_exceeded");

  // 2) 구 §118 MAX 2 트리거가 DB에 남아 스팀 2 보유 상태에서 카카오 1 추가를 막은 경우 → LEGACY_MAX_TWO_TRIGGER
  const svcLegacyMaxTwo = R.createRegistryService({
    sbSelect: async () => existingSteam2,
    sbInsert: async () => {
      const err = new Error("supabase_insert_400 · clan_registry_max_accounts_exceeded");
      err.body = "clan_registry_max_accounts_exceeded";
      throw err;
    },
    sbPatch: async () => [],
    sbDelete: async () => {},
  });
  await assert.rejects(
    () =>
      svcLegacyMaxTwo.registerAccount({
        discordId: "u500",
        realName: "구트리거",
        platform: "kakao",
        pubgName: "K1",
        accountId: "k1",
        season: 46,
      }),
    (err) => err.code === "LEGACY_MAX_TWO_TRIGGER"
  );

  // 3) 구 UNIQUE(discord_id, season) 제약 → LEGACY_UNIQUE_CONSTRAINT
  const svcLegacyUnique = R.createRegistryService({
    sbSelect: async () => [existingSteam2[0]],
    sbInsert: async () => {
      const err = new Error("supabase_insert_409 · duplicate key value violates unique constraint \"clan_registry_discord_id_season_key\"");
      err.body = "clan_registry_discord_id_season_key";
      throw err;
    },
    sbPatch: async () => [],
    sbDelete: async () => {},
  });
  await assert.rejects(
    () =>
      svcLegacyUnique.registerAccount({
        discordId: "u500",
        realName: "레거시",
        platform: "steam",
        pubgName: "S2",
        accountId: "s2",
        season: 46,
      }),
    (err) => err.code === "LEGACY_UNIQUE_CONSTRAINT"
  );
});

test("PWS→PKL 문구 동기화 · 안내 메시지 · /등록계현황 플랫폼별 집계 검증", () => {
  assert.equal(R.resolveCommandAction({ actionOption: null, ign: "" }), "list");
  assert.equal(R.resolveCommandAction({ actionOption: null, ign: "MyNick" }), "register");
  assert.equal(R.resolveCommandAction({ actionOption: "list", ign: "MyNick" }), "list");
  assert.equal(R.resolveCommandAction({ actionOption: "unregister", ign: "" }), "unregister");

  const confirmMsg = R.buildConfirmPrompt({
    platform: "kakao",
    ign: "GmI_K1",
    existing: [{ pubg_name: "GmI_S1", platform: "steam" }],
    season: 46,
    isReturning: false,
  });
  assert.ok(confirmMsg.includes("PKL 출전 자격"));
  assert.ok(!confirmMsg.includes("PWS"), "확인 프롬프트에 구 PWS 잔존 금지");

  const successMsg = R.buildRegisterSuccessMessage({
    action: "insert",
    isSecondAccount: false,
    season: 46,
    resolvedName: "GmI_K1",
    platform: "kakao",
    tierText: "Master · 3600RP",
    bestTierText: "카카오 **GmI_K1** (Master · 3600RP)",
    activeHours: "밤",
    pklEligible: true,
    isReturning: false,
    accounts: [
      { pubg_name: "GmI_S1", platform: "steam" },
      { pubg_name: "GmI_K1", platform: "kakao" },
    ],
  });
  assert.ok(successMsg.includes("PKL 출전 자격"));
  assert.ok(!successMsg.includes("PWS"), "완료 메시지에 구 PWS 잔존 금지");
  assert.ok(successMsg.includes("카카오 1/2 · 스팀 1/2 · 총 2/4개"));
  assert.ok(successMsg.includes("46시즌부터는 등록된 카카오·스팀 계정 중 최고 전적 1개"));
  assert.ok(successMsg.includes("반영 최고 전적(카배·스배 통합 1개)"));

  const list0 = R.buildMyAccountsMessage([], 46);
  assert.ok(list0.includes("카카오 0/2 · 스팀 0/2 · 총 0/4개"));
  assert.ok(!list0.includes("PWS"));

  const list2 = R.buildMyAccountsMessage(
    [
      { pubg_name: "First", platform: "steam" },
      { pubg_name: "Second", platform: "kakao" },
    ],
    46
  );
  assert.ok(list2.includes("카카오 1/2 · 스팀 1/2 · 총 2/4개"));
  assert.ok(list2.includes("남은 슬롯: 카카오 1개 · 스팀 1개"));

  // /등록계현황 집계: 3계정 보유자 1명(스팀2+카카오1) + 1계정 보유자 2명 = 총 3명 · 5계정 (스팀 3 · 카카오 2)
  const status = R.summarizeSeasonStatus([
    { discord_id: "u1", platform: "steam", pubg_name: "U1_S1", account_id: "acc.1a", active_hours: "밤", ownership_confirmed: true },
    { discord_id: "u1", platform: "steam", pubg_name: "U1_S2", account_id: "acc.1b", active_hours: "밤", ownership_confirmed: true },
    { discord_id: "u1", platform: "kakao", pubg_name: "U1_K1", account_id: "acc.1k", active_hours: "밤", ownership_confirmed: true },
    { discord_id: "u2", platform: "kakao", pubg_name: "U2_K1", account_id: "acc.shared", active_hours: "저녁", ownership_confirmed: false },
    { discord_id: "u3", platform: "steam", pubg_name: "U3_S1", account_id: "acc.shared", active_hours: null, ownership_confirmed: true },
  ]);
  assert.equal(status.uniqueMembers, 3);
  assert.equal(status.totalAccounts, 5);
  assert.equal(status.steamAccounts, 3);
  assert.equal(status.kakaoAccounts, 2);
  assert.equal(status.multiAccountMembers, 1);
  assert.equal(status.hourCnt["밤"], 1, "다계정 유저의 시간대가 중복 집계되면 안 된다");
  assert.equal(status.dupAcc.length, 1);
});

test("REST API(/api/clan-registry/policy · /api/clan-registry/me) 동작 및 46시즌+ 카배·스배 최고 전적 조회 검증", async () => {
  const store = createFakeStore([
    { id: 1, discord_id: "777", platform: "steam", pubg_name: "ApiSteam", account_id: "acc.as1", season: 46, ownership_confirmed: true },
    { id: 2, discord_id: "777", platform: "kakao", pubg_name: "ApiKakao", account_id: "acc.ak1", season: 46, ownership_confirmed: true },
  ]);
  const app = createMiniApp();
  R.mountClanRegistryApi(app, {
    getUser: (req) => (req.headers.authorization === "Bearer tok-777" ? { id: "777" } : null),
    sbSelect: store.sbSelect,
    pubgRankedByAccount: async (shard, accId) => {
      if (shard === "kakao" && accId === "acc.ak1") {
        return { hasRanked: true, tierIdx: 7, tierLabel: "Master", bestRP: 3650, avgDamage: 340, rounds: 70 };
      }
      return { hasRanked: true, tierIdx: 6, tierLabel: "Diamond 1", bestRP: 3250, avgDamage: 270, rounds: 60 };
    },
    isDbReady: () => true,
    currentSeason: () => 46,
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const pol = await fetch(`${base}/api/clan-registry/policy`);
    assert.equal(pol.status, 200);
    const polJson = await pol.json();
    assert.equal(polJson.maxPerPlatform, 2);
    assert.equal(polJson.maxTotal, 4);
    assert.equal(polJson.kakaoStatsMinSeason, 46);
    assert.equal(polJson.bestRecordCount, 1);
    assert.equal(polJson.leagueName, "PKL");

    const unauth = await fetch(`${base}/api/clan-registry/me`);
    assert.equal(unauth.status, 401);

    const me = await fetch(`${base}/api/clan-registry/me?season=46&include_stats=1`, {
      headers: { Authorization: "Bearer tok-777" },
    });
    assert.equal(me.status, 200);
    assert.equal(me.headers.get("cache-control"), "no-store");
    const meJson = await me.json();
    assert.deepEqual(meJson.counts, { steam: 1, kakao: 1, total: 2 });
    assert.deepEqual(meJson.remaining, { steam: 1, kakao: 1, total: 2 });
    assert.equal(meJson.kakaoStatsEligible, true);
    assert.equal(meJson.bestRecord.best.platform, "kakao");
    assert.equal(meJson.bestRecord.best.pubg_name, "ApiKakao");
    assert.equal(meJson.bestRecord.best.stats.bestRP, 3650);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("슬래시 명령(/등록계) · gmi.html · §118/§121 마이그레이션 DDL 정합 검증", () => {
  assert.equal(S.REGISTRY_CMD.name, "등록계");
  assert.ok(S.REGISTRY_CMD.description.includes("카배 2 + 스배 2, 총 4계정"));
  assert.ok(!S.REGISTRY_CMD.description.includes("본계정 1개만"));
  assert.ok(!S.REGISTRY_CMD.description.includes("1인 최대 2계정"));
  const optNames = S.REGISTRY_CMD.options.map((o) => o.name);
  assert.deepEqual(optNames, ["플랫폼", "인게임닉", "실명", "시간대", "작업"]);

  const gmiHtml = fs.readFileSync(path.join(__dirname, "..", "gmi.html"), "utf8");
  assert.ok(gmiHtml.includes("카배 2 + 스배 2"));
  assert.ok(gmiHtml.includes("총 4개"));
  assert.ok(gmiHtml.includes("46시즌"));
  assert.ok(gmiHtml.includes("PKL"));
  assert.ok(!gmiHtml.includes("MAX 2"), "gmi.html 에 구 MAX 2 문구 잔존 금지");

  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase_admin_panel.sql"), "utf8");
  assert.ok(sql.includes("§118."), "supabase_admin_panel.sql에 §118 섹션이 있어야 한다");
  assert.ok(sql.includes("§121."), "supabase_admin_panel.sql에 §121 섹션이 있어야 한다");
  assert.ok(sql.includes("uq_clan_registry_user_season_platform_nick"));
  assert.ok(sql.includes("clan_registry_platform_limit_exceeded"));
  assert.ok(sql.includes("v_total_cnt >= 4"));

  const mig121 = fs.readFileSync(
    path.join(__dirname, "..", "supabase", "migrations", "20270102_0121_clan_registry_platform_max_two.sql"),
    "utf8"
  );
  assert.ok(mig121.includes("uq_clan_registry_user_season_platform_nick"));
  assert.ok(mig121.includes("clan_registry_platform_limit_exceeded"));
  assert.ok(mig121.includes("clan_registry_max_accounts_exceeded"));
});
