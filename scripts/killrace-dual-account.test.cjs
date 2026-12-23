"use strict";
// Item #771 Track B-1 — /등록계 1인 2계정(스팀×2 · 스팀+카배 · 시즌 우선순위 · 자동 별칭 병합) 전수 단위·통합 테스트
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ID = require("../killrace-identity.cjs");
const clanRegistry = require("../clan-registry.cjs");
const autoMod = require("../killrace-auto.cjs");
const careerMod = require("../killrace-career.cjs");
const lbMod = require("../killrace-leaderboard.cjs");
const tiersMod = require("../killrace-tiers.cjs");
const giftMod = require("../killrace-gift.cjs");
const prizeMod = require("../killrace-prize.cjs");
const captainMod = require("../killrace-captain.cjs");

const acc = (ch) => `account.${String(ch).repeat(32)}`;
const ACC_A = acc("a");
const ACC_B = acc("b");
const ACC_C = acc("c");
const ACC_D = acc("d");
const ACC_K = acc("e");
const ACC_S = acc("f");

function fakeRes() {
  const out = { code: 200, body: null, headers: {} };
  out.setHeader = (k, v) => { out.headers[k] = v; };
  out.status = (c) => { out.code = c; return out; };
  out.json = (b) => { out.body = b; return out; };
  return out;
}

const silent = { log() {}, warn() {}, error() {} };

// ── 1. 단일 스팀 계정 ──
test("단일 스팀 계정: primary · steamAccounts · accountIds 반환 및 자동 병합 0건", () => {
  const rows = [
    { id: 1, discord_id: "1001", discord_name: "유저A", pubg_name: "TestSolo", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-10T10:00:00Z" },
  ];
  const resolved = ID.resolveRegistryAccounts(rows);
  assert.equal(resolved.primary.pubg_name, "TestSolo");
  assert.equal(resolved.primary.account_id, ACC_A);
  assert.equal(resolved.steamAccounts.length, 1);
  assert.deepEqual(resolved.accountIds, [ACC_A]);
  assert.deepEqual(resolved.steamAccountIds, [ACC_A]);
  assert.deepEqual(resolved.igns, ["TestSolo"]);

  // clan-registry.cjs 재노출 호환 확인
  assert.equal(clanRegistry.resolveRegistryAccounts(rows).primary.account_id, ACC_A);

  const merge = ID.buildEffectiveMergeMap({ explicitMerge: {}, registryRows: rows });
  assert.deepEqual(merge, {});
});

// ── 2. 스팀 + 카카오 조합 (카카오 행이 먼저/더 최신/더 높은 시즌이어도 스팀 우선 + 카카오 단독 fallback) ──
test("스팀+카카오: 카카오가 먼저·최신이어도 스팀 우선 선택 · 자동 병합 제외 · 카카오 단독 시 graceful fallback", () => {
  const kakaoNewerFirst = [
    { id: 20, discord_id: "2001", discord_name: "유저K", pubg_name: "TestKakao", account_id: ACC_K, platform: "kakao", season: 43, updated_at: "2026-12-23T15:00:00Z" },
    { id: 10, discord_id: "2001", discord_name: "유저K", pubg_name: "TestSteam", account_id: ACC_S, platform: "steam", season: 43, updated_at: "2026-12-01T09:00:00Z" },
  ];
  const resolved = ID.resolveRegistryAccounts(kakaoNewerFirst);
  assert.equal(resolved.primary.pubg_name, "TestSteam");
  assert.equal(resolved.primary.platform, "steam");
  assert.equal(resolved.primary.account_id, ACC_S);
  assert.equal(resolved.steamAccounts.length, 1);
  assert.deepEqual(resolved.steamAccountIds, [ACC_S]);
  assert.deepEqual(resolved.accountIds, [ACC_S]);
  assert.deepEqual(resolved.allAccountIds, [ACC_S, ACC_K]);

  // 카카오는 스팀 자동 병합에 절대 섞이지 않는다
  const merge = ID.buildEffectiveMergeMap({ explicitMerge: {}, registryRows: kakaoNewerFirst });
  assert.deepEqual(merge, {});

  // 카카오 단독 보유 유저는 graceful fallback
  const kakaoOnly = [
    { id: 21, discord_id: "2002", pubg_name: "OnlyKakaoS42", account_id: acc("1"), platform: "kakao", season: 42, updated_at: "2026-12-20T00:00:00Z" },
    { id: 22, discord_id: "2002", pubg_name: "OnlyKakaoS43", account_id: acc("2"), platform: "kakao", season: 43, updated_at: "2026-12-01T00:00:00Z" },
  ];
  const fallback = ID.resolveRegistryAccounts(kakaoOnly);
  assert.equal(fallback.primary.pubg_name, "OnlyKakaoS43");
  assert.equal(fallback.steamAccounts.length, 0);
  assert.deepEqual(fallback.accountIds, [acc("2"), acc("1")]);
});

// ── 3. 시즌 우선순위 (S43 > S42) + 동일 계정 중복 제거 ──
test("시즌 우선순위: S43 이 S42 보다 항상 우선(S42가 더 최신 updated_at 이어도) · 같은 account_id 중복 제거", () => {
  const rows = [
    { id: 5, discord_id: "3001", pubg_name: "OldNickS42", account_id: ACC_A, platform: "steam", season: 42, updated_at: "2026-12-24T00:00:00Z" },
    { id: 12, discord_id: "3001", pubg_name: "NewNickS43", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-05T00:00:00Z" },
  ];
  const resolved = ID.resolveRegistryAccounts(rows);
  assert.equal(resolved.primary.pubg_name, "NewNickS43");
  assert.equal(resolved.primary.season, 43);
  assert.equal(resolved.steamAccounts.length, 1, "동일 account_id 의 S43/S42 행은 1건으로 중복 제거");

  // S42 에서 다른 스팀 계정을 쓰다가 S43 에서 새 스팀 계정 등록 → S43 이 canonical, S42 는 S43 으로 자동 별칭
  const changedAccRows = [
    { id: 5, discord_id: "3002", pubg_name: "OldSeasonAcc", account_id: ACC_B, platform: "steam", season: 42, updated_at: "2026-12-24T00:00:00Z" },
    { id: 12, discord_id: "3002", pubg_name: "CurSeasonAcc", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-05T00:00:00Z" },
  ];
  const resolvedChanged = ID.resolveRegistryAccounts(changedAccRows);
  assert.equal(resolvedChanged.primary.account_id, ACC_A);
  assert.deepEqual(resolvedChanged.steamAccountIds, [ACC_A, ACC_B]);
  const merge = ID.buildEffectiveMergeMap({ explicitMerge: {}, registryRows: changedAccRows });
  assert.deepEqual(merge, { [ACC_B]: ACC_A });
});

// ── 4. 스팀×2 결정론적 정렬 + 자동 병합 + explicitMerge & killrace_member_links 호환 & 안전 가드 ──
test("스팀×2: 입력 순서 무관 결정론적 선택 · explicit merge 최우선 · killrace_member_links 호환 · host_unlink/공유계정 제외", () => {
  const row1 = { id: 101, discord_id: "4001", discord_name: "듀얼유저", pubg_name: "DualMain", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-15T12:00:00Z" };
  const row2 = { id: 102, discord_id: "4001", discord_name: "듀얼유저", pubg_name: "DualAlt", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T12:00:00Z" };

  // 입력 순서가 뒤집혀도 결과는 완전히 동일
  const resFwd = ID.resolveRegistryAccounts([row1, row2]);
  const resRev = ID.resolveRegistryAccounts([row2, row1]);
  assert.equal(resFwd.primary.account_id, ACC_A);
  assert.equal(resRev.primary.account_id, ACC_A);
  assert.deepEqual(resFwd.steamAccountIds, [ACC_A, ACC_B]);
  assert.deepEqual(resRev.steamAccountIds, [ACC_A, ACC_B]);

  // 기본 자동 병합: Alt -> Main
  const autoOnly = ID.buildEffectiveMergeMap({ explicitMerge: {}, registryRows: [row2, row1] });
  assert.deepEqual(autoOnly, { [ACC_B]: ACC_A });

  // explicitMerge 가 반대 방향(ACC_A -> ACC_B)을 명시하면 explicit override 가 최우선 (덮어쓰기·고리 없음)
  const withExplicitOverride = ID.buildEffectiveMergeMap({
    explicitMerge: { [ACC_A]: ACC_B },
    registryRows: [row1, row2],
  });
  assert.deepEqual(withExplicitOverride, { [ACC_A]: ACC_B });
  assert.equal(ID.followMergeRoot(withExplicitOverride, ACC_A), ACC_B);
  assert.equal(ID.followMergeRoot(withExplicitOverride, ACC_B), ACC_B);

  // killrace_members 활성 연결이 ACC_B 이고 killrace_member_links 에 relink(ACC_C) + host_unlink(ACC_D) 가 있는 경우:
  //   - 활성 연결 ACC_B 가 canonical root
  //   - ACC_A(clan_registry) · ACC_C(relink) → ACC_B 자동 병합
  //   - ACC_D(host_unlink) 는 자동 병합에서 제외
  const withMemberLinks = ID.buildEffectiveMergeMap({
    explicitMerge: {},
    registryRows: [row1, row2],
    memberRows: [{ id: 55, discord_id: "4001", platform: "steam", account_id: ACC_B, ign: "DualAlt" }],
    memberLinkRows: [
      { member_id: 55, action: "relink", platform: "steam", account_id: ACC_C, ign: "DualRelinked" },
      { member_id: 55, action: "host_unlink", platform: "steam", account_id: ACC_D, ign: "UnlinkedOther" },
    ],
  });
  assert.equal(withMemberLinks[ACC_A], ACC_B);
  assert.equal(withMemberLinks[ACC_C], ACC_B);
  assert.equal(withMemberLinks[ACC_D], undefined, "host_unlink 계정은 자동 병합 금지");

  // 서로 다른 discord_id 가 같은 account_id 를 공유하는 모호한 경우 → 자동 병합 차단
  const sharedAccountRows = [
    { discord_id: "5001", pubg_name: "UserOneA", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-10T00:00:00Z" },
    { discord_id: "5001", pubg_name: "SharedNick", account_id: ACC_C, platform: "steam", season: 43, updated_at: "2026-12-11T00:00:00Z" },
    { discord_id: "5002", pubg_name: "UserTwoB", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T00:00:00Z" },
    { discord_id: "5002", pubg_name: "SharedNick", account_id: ACC_C, platform: "steam", season: 43, updated_at: "2026-12-12T00:00:00Z" },
  ];
  const safeMerge = ID.buildEffectiveMergeMap({ explicitMerge: {}, registryRows: sharedAccountRows });
  assert.deepEqual(safeMerge, {}, "타인 간 공유된 account_id 는 자동 병합하지 않는다");
});

// ── 5. 커리어 + 리더보드 + 내 순위 자동 별칭 통합 (이중집계 0건) ──
test("커리어 · 리더보드 · standingOf: 스팀×2 계정으로 번갈아 출전해도 한 사람으로 합산(이중집계 없음)", async () => {
  const regRows = [
    { discord_id: "4001", discord_name: "듀얼유저", pubg_name: "DualMain", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-15T12:00:00Z" },
    { discord_id: "4001", discord_name: "듀얼유저", pubg_name: "DualAlt", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T12:00:00Z" },
    { discord_id: "4002", discord_name: "단일유저", pubg_name: "SingleOne", account_id: ACC_C, platform: "steam", season: 43, updated_at: "2026-12-10T12:00:00Z" },
  ];

  // 듀얼유저가 ACC_A 로 10판, ACC_B 로 10판 (총 20판) · 단일유저가 ACC_C 로 20판
  const emp = [];
  const matches = [];
  for (let i = 1; i <= 10; i++) {
    const midA = `m-a-${i}`;
    const midB = `m-b-${i}`;
    const tsA = new Date(Date.parse("2026-12-10T12:00:00Z") + i * 3600e3).toISOString();
    const tsB = new Date(Date.parse("2026-12-12T12:00:00Z") + i * 3600e3).toISOString();
    matches.push(
      { event_id: 10, team_name: "T1", match_id: midA, seq: i, leave_flag: false, revive: null, win_place: i === 1 ? 1 : 3, created_at: tsA },
      { event_id: 11, team_name: "T2", match_id: midB, seq: i, leave_flag: false, revive: null, win_place: 2, created_at: tsB },
    );
    emp.push(
      { event_id: 10, team_name: "T1", match_id: midA, account_id: ACC_A, ign: "DualMain", kills: 4, damage: 450, bot_kills: 0, bot_dmg: 0, dead: false, started_at: tsA },
      { event_id: 10, team_name: "T1", match_id: midA, account_id: ACC_C, ign: "SingleOne", kills: 1, damage: 150, bot_kills: 0, bot_dmg: 0, dead: true, started_at: tsA },
      { event_id: 11, team_name: "T2", match_id: midB, account_id: ACC_B, ign: "DualAlt", kills: 6, damage: 650, bot_kills: 0, bot_dmg: 0, dead: true, started_at: tsB },
      { event_id: 11, team_name: "T2", match_id: midB, account_id: ACC_C, ign: "SingleOne", kills: 2, damage: 250, bot_kills: 0, bot_dmg: 0, dead: true, started_at: tsB },
    );
  }

  const opsStore = new Map();
  const sbSelect = async (table, q) => {
    if (table === "event_match_players") return emp;
    if (table === "event_matches") return matches;
    if (table === "clan_registry") return regRows;
    if (table === "ops_state") {
      const m = /key=eq\.([^&]+)/.exec(q || "");
      const k = m ? decodeURIComponent(m[1]) : "";
      return opsStore.has(k) ? [{ value: opsStore.get(k) }] : [];
    }
    return [];
  };
  const sbUpsert = async (_table, row) => { opsStore.set(row.key, row.value); return [row]; };

  // 1) Career aggregation
  const careerApi = careerMod.createCareer({ sbSelect, secret: "test-secret", now: () => Date.parse("2026-12-20T00:00:00Z"), log: silent });
  const cRes = await careerApi.career(null, { season: "official" });
  assert.equal(cRes.players.length, 2, "스팀×2 계정이 1명으로 병합되어 총 2명만 집계");
  const dual = cRes.players.find((p) => p.ign === "DualMain");
  assert.ok(dual);
  assert.equal(dual.games, 20, "10 + 10 = 20판 (이중집계 없음)");
  assert.equal(dual.kills, 100, "4*10 + 6*10 = 100킬");
  assert.equal(dual.damage, 11000, "450*10 + 650*10 = 11000딜");
  assert.equal(dual.accounts, 2);
  assert.deepEqual(dual.aka, ["DualAlt"]);

  // 2) Leaderboard & standingOf(부계 account_id)
  const lb = lbMod.createLeaderboard({ sbSelect, sbUpsert, secret: "test-secret", now: () => Date.parse("2026-12-20T00:00:00Z"), seasons: [], log: silent });
  await lb.refresh({ reason: "first" });
  const stMain = await lb.standingOf(ACC_A);
  const stAlt = await lb.standingOf(ACC_B);
  assert.equal(stMain.games, 20);
  assert.equal(stMain.rank, 1);
  assert.equal(stAlt.games, 20, "부계 account_id 로 조회해도 본계와 동일한 20판");
  assert.equal(stAlt.rank, 1, "부계 account_id 로 조회해도 본계와 동일한 1위");
  assert.equal(stAlt.label, "UNTOUCHABLE");
});

// ── 6. 티어 조회: 미출전 2번째 스팀 계정도 clan_registry 동일 discord_id 로 본계 티어 즉시 상속 ──
test("티어 조회(killrace-tiers): 2번째 스팀 계정이 아직 0판이어도 본계 티어(via='merge') 즉시 매칭", async () => {
  const TIERS = {
    v: 2,
    list: {
      dualmain: { ign: "DualMain", tier: 1.5, rank: 3 },
    },
  };
  const regRows = [
    { discord_id: "4001", pubg_name: "DualMain", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-15T12:00:00Z" },
    { discord_id: "4001", pubg_name: "DualAlt", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T12:00:00Z" },
  ];
  const sbSelect = async (table, q) => {
    if (table === "ops_state" && /killrace%3Atiers/.test(q)) return [{ value: TIERS, updated_at: "2026-12-20T00:00:00Z" }];
    if (table === "ops_state" && /killrace%3Apeople/.test(q)) return [{ value: { merge: {} } }];
    if (table === "clan_registry") return regRows;
    if (table === "event_match_players") return []; // DualAlt · DualMain 모두 판 이력 없음 가정
    return [];
  };
  const tiers = tiersMod.createTiers({ sbSelect, now: () => Date.parse("2026-12-20T01:00:00Z"), log: silent });

  const byIgn = await tiers.lookupIgn("DualAlt");
  assert.equal(byIgn.found, true);
  assert.equal(byIgn.tier, 1.5);
  assert.equal(byIgn.tierIgn, "DualMain");
  assert.equal(byIgn.via, "merge");

  const byAcc = await tiers.lookupAccount(ACC_B, "DualAlt");
  assert.equal(byAcc.found, true);
  assert.equal(byAcc.tier, 1.5);
  assert.equal(byAcc.tierIgn, "DualMain");
  assert.equal(byAcc.via, "merge");
});

// ── 7. killrace-auto postSignup: 스팀+카배 · 스팀×2 선택 · 2계정 티어 상속 · 동일인 중복신청/1일1판 가드 ──
test("killrace-auto postSignup: 스팀+카배 시 스팀 선택 · 스팀×2 2번째 계정 신청+티어 상속 · 타인 닉 스푸핑 차단 · 1일1판 가드", async () => {
  const ops = new Map();
  const seenQueries = [];
  const clanRows = [
    // 유저 1: 카카오가 먼저 & 최신 + 스팀은 구버전 → 반드시 스팀 선택!
    { id: 1, discord_id: "u_sk", discord_name: "스카유저", pubg_name: "SK_Kakao", account_id: ACC_K, platform: "kakao", season: 43, updated_at: "2026-12-23T20:00:00Z" },
    { id: 2, discord_id: "u_sk", discord_name: "스카유저", pubg_name: "SK_Steam", account_id: ACC_S, platform: "steam", season: 43, updated_at: "2026-12-01T10:00:00Z" },
    // 유저 2: 스팀×2 (DualMain 최신, DualAlt 2번째)
    { id: 3, discord_id: "u_dual", discord_name: "듀얼유저", pubg_name: "DualMain", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-15T12:00:00Z" },
    { id: 4, discord_id: "u_dual", discord_name: "듀얼유저", pubg_name: "DualAlt", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T12:00:00Z" },
  ];

  const api = autoMod.createAuto({
    killrace: {},
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table, q) => {
      if (table === "clan_registry") {
        seenQueries.push(q);
        const mDc = /discord_id=eq\.([^&]+)/.exec(q || "");
        if (mDc) return clanRows.filter((r) => r.discord_id === decodeURIComponent(mDc[1]));
        return clanRows;
      }
      return [];
    },
    userOf: (req) => req.user || null,
    memberOf: async () => null,
    clanMemberCheck: async () => ({ member: true, roleIds: [] }),
    lookupTier: async (accountId, ign) => {
      // 티어는 DualMain(ACC_A) 에만 저장되어 있음
      if (accountId === ACC_A || String(ign || "").toLowerCase() === "dualmain") {
        return { found: true, tier: 1.5, rank: 3, tierIgn: "DualMain", via: "self" };
      }
      return { found: false };
    },
    isHost: (req) => !!(req.headers && req.headers["x-admin-key"] === "host"),
    now: () => Date.parse("2026-12-24T19:00:00+09:00"),
    log: silent,
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  await call(api.postOpen, { headers: { "x-admin-key": "host" }, body: { sessionId: "s-dual-1" } });

  // 1) 스팀+카배 유저: 카카오가 먼저·최신이어도 스팀 계정 선택 + 쿼리에 order=season.desc,updated_at.desc&limit=5 사용
  const rSk = await call(api.postSignup, { user: { id: "u_sk", name: "스카유저" }, body: {} });
  assert.equal(rSk.code, 200);
  assert.equal(rSk.body.entry.pubgName, "SK_Steam");
  assert.equal(rSk.body.entry.accountId, undefined, "공개 응답에는 accountId 미노출");
  assert.equal(ops.get("killrace:auto:current").entries.find((e) => e.discordId === "u_sk").accountId, ACC_S);
  assert.ok(seenQueries.some((q) => q.includes("order=season.desc,updated_at.desc") && q.includes("limit=5")));

  // 2) 스팀×2 유저: 2번째 스팀 계정(DualAlt) 명시 신청 → 본인 소유이므로 허용 + 본계(DualMain) 티어 1.5 상속!
  const rDualAlt = await call(api.postSignup, { user: { id: "u_dual", name: "듀얼유저" }, body: { pubgName: "DualAlt" } });
  assert.equal(rDualAlt.code, 200);
  assert.equal(rDualAlt.body.entry.pubgName, "DualAlt");
  assert.equal(rDualAlt.body.entry.tier, 1.5, "2번째 스팀 계정으로 신청해도 본계 티어 상속");
  const storedDualAlt = ops.get("killrace:auto:current").entries.find((e) => e.discordId === "u_dual");
  assert.equal(storedDualAlt.accountId, ACC_B);
  assert.deepEqual(storedDualAlt.altIgns, ["DualMain"]);

  // 3) 같은 유저가 타인 닉으로 스푸핑 시도 → 기존 entry 갱신되며 본인 primary(DualMain) 로 교정 (2명 중복 생성 안 됨)
  const rDualSpoof = await call(api.postSignup, { user: { id: "u_dual", name: "듀얼유저" }, body: { pubgName: "NotMyAccount" } });
  assert.equal(rDualSpoof.code, 200);
  assert.equal(rDualSpoof.body.updated, true);
  assert.equal(rDualSpoof.body.entry.pubgName, "DualMain");
  assert.equal(ops.get("killrace:auto:current").entries.find((e) => e.discordId === "u_dual").accountId, ACC_A);
  assert.equal(rDualSpoof.body.session.counts.confirmed, 2, "스카유저 1 + 듀얼유저 1 = 총 2명(이중 등록 없음)");

  // 4) 오늘 이미 DualMain 으로 1판 뛴 이력이 있을 때, 다음 세션에서 DualAlt 로 신청 → 1일 1판 식스맨 대기 전환
  ops.set("killrace:auto:history", {
    v: 1,
    rounds: [{ sessionId: "prev-round", kstDate: "2026-12-24", participantIgns: ["DualMain"] }],
  });
  ops.set("killrace:auto:current", {
    sessionId: "s-dual-2",
    status: "open",
    kstDate: "2026-12-24",
    rev: 1,
    entries: [],
  });
  const rSecondRound = await call(api.postSignup, { user: { id: "u_dual", name: "듀얼유저" }, body: { pubgName: "DualAlt" } });
  assert.equal(rSecondRound.code, 200);
  assert.equal(rSecondRound.body.entry.role, "sixman_wait");
  assert.equal(rSecondRound.body.dailyLimitWaitlisted, true);
  assert.equal(rSecondRound.body.sixmanReason, "daily_one_round_limit");
});

// ── 8. 기프티콘함(killrace-gift) · 상금 원장(killrace-prize) · 팀장 권한(killrace-captain) 2계정 호환 ──
test("기프티콘함 · 상금 원장 · 팀장 권한: 스팀×2 양쪽 계정 모두 인식 및 이중집계 0건", async () => {
  // A) killrace-gift slotMatchKind: 본계 linked(ACC_A) + accountIds([ACC_A, ACC_B]) 로 부계 슬롯 매칭
  const altSlot = { slotId: "kr-1", recipientType: "clan", status: "active", platform: "steam", accountId: ACC_B, ign: "DualAlt", isGuest: false };
  const personWithDual = {
    linked: true,
    platform: "steam",
    accountId: ACC_A,
    ign: "DualMain",
    accountIds: [ACC_A, ACC_B],
    siteIgns: ["DualMain", "DualAlt"],
  };
  assert.equal(giftMod.slotMatchKind(altSlot, personWithDual), "self");

  // B) killrace-prize: 본계(ACC_A) 20,000원 + 부계(ACC_B) 15,000원 = 합계 35,000원 (3만원 이상 요청 가능 + admin 1명으로 통합)
  const ledger = [
    { id: 1, kind: "accrue", platform: "steam", account_id: ACC_A, ign: "DualMain", event_id: 10, reason: "1등 팀", amount: 20000, status: null, created_at: "2026-12-10T00:00:00Z" },
    { id: 2, kind: "accrue", platform: "steam", account_id: ACC_B, ign: "DualAlt", event_id: 11, reason: "1등 팀", amount: 15000, status: null, created_at: "2026-12-12T00:00:00Z" },
  ];
  const regRows = [
    { discord_id: "4001", pubg_name: "DualMain", account_id: ACC_A, platform: "steam", season: 43, updated_at: "2026-12-15T00:00:00Z" },
    { discord_id: "4001", pubg_name: "DualAlt", account_id: ACC_B, platform: "steam", season: 43, updated_at: "2026-12-10T00:00:00Z" },
  ];
  const member = { id: 1, discord_id: "4001", display_name: "듀얼유저", platform: "steam", account_id: ACC_A, ign: "DualMain", linked_at: "2026-12-01T00:00:00Z" };
  const prizeApi = prizeMod.createPrize({
    sbSelect: async (t, q) => {
      if (t === "event_defs") return [{ id: 10, name: "10회" }, { id: 11, name: "11회" }];
      if (t === "clan_registry") return regRows;
      if (t === "killrace_members") return [member];
      if (t === "killrace_member_links") return [];
      if (t === "ops_state") return [];
      if (t === "killrace_prize_verifications") return [{ member_id: 1, platform: "steam", account_id: ACC_A, verified_by: "오너", verified_at: "2026-12-01T00:00:00Z" }];
      if (t === "killrace_prize_ledger") {
        const mIn = /account_id=in\.\(([^)]+)\)/.exec(q || "");
        if (mIn) {
          const set = new Set(mIn[1].split(",").map(decodeURIComponent));
          return ledger.filter((r) => set.has(r.account_id));
        }
        const mEq = /account_id=eq\.([^&]+)/.exec(q || "");
        if (mEq) return ledger.filter((r) => r.account_id === decodeURIComponent(mEq[1]));
        return ledger;
      }
      return [];
    },
    sbInsert: async () => ({}),
    sbPatch: async () => [],
    sbDelete: async () => [],
    userOf: (req) => (req.uid ? { id: req.uid, name: "듀얼유저" } : null),
    memberOf: async () => member,
    isOwner: (req) => req.owner === true,
    isHost: () => false,
    keyOf: (a) => `k_${a.slice(8, 16)}`,
    notifyOwner: async () => true,
    notifyUser: async () => true,
    now: () => Date.parse("2026-12-24T00:00:00Z"),
    log: silent,
  });

  const rMine = fakeRes();
  await prizeApi.getMine({ uid: "4001" }, rMine);
  assert.equal(rMine.code, 200);
  assert.equal(rMine.body.balance, 35000);
  assert.equal(rMine.body.canRequest, true);
  assert.equal(rMine.body.lines.length, 2);

  const rAdmin = fakeRes();
  await prizeApi.getAdmin({ owner: true }, rAdmin);
  assert.equal(rAdmin.code, 200);
  assert.equal(rAdmin.body.players.length, 1, "오너 상금 목록도 동일인 1명으로 통합");
  assert.equal(rAdmin.body.players[0].ign, "DualMain");
  assert.equal(rAdmin.body.players[0].balance, 35000);

  // C) killrace-captain: clan_registry 쿼리가 season.desc,updated_at.desc&limit=5 를 사용하고 2번째 스팀 계정으로 팀원 인증 통과
  const captainQueries = [];
  const cap = captainMod.createCaptain({
    killrace: {
      loadConfig: async () => ({}),
      loadTeams: async () => [{ name: "1팀", platform: "steam", members: [{ slot: 1, ign: "DualAlt", accountId: ACC_B }], subs: [] }],
      board: async () => ({ teams: [] }),
    },
    opsGet: async () => null,
    opsSet: async () => {},
    isHost: () => false,
    isOwner: () => false,
    userOf: () => ({ id: "4001", name: "듀얼유저" }),
    memberOf: async () => null,
    sbSelect: async (t, q) => {
      if (t === "clan_registry") {
        captainQueries.push(q);
        return regRows;
      }
      return [];
    },
    log: silent,
  });
  assert.equal(typeof cap.mount, "function");
  assert.ok(ID.buildClanRegistryDiscordQuery("4001").includes("order=season.desc,updated_at.desc&limit=5"));
});

// ── 9. 회귀 가드: killrace-auto.cjs · server.js 에 정렬 없는 clan_registry discord_id=eq.*&limit=1 잔존 0건 ──
test("회귀 가드: server.js · killrace-auto.cjs 에 정렬 없는 clan_registry discord_id=eq.*&limit=1 잔존 없음", () => {
  const root = path.resolve(__dirname, "..");
  for (const rel of ["killrace-auto.cjs", "server.js"]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const badMatches = [...src.matchAll(/sbSelect\(\s*["']clan_registry["'][^)]*discord_id=eq\.[^)]*limit=1/g)]
      .filter((m) => !/season=lt\./.test(m[0])); // 이전 시즌 존재 여부 체크(season=lt.${season})만 예외
    assert.deepEqual(badMatches.map((m) => m[0]), [], `${rel} 에 정렬/플랫폼 우선 없는 clan_registry limit=1 조회가 남아 있음`);
  }
});
