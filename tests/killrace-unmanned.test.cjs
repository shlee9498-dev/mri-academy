"use strict";
// node --test tests/killrace-unmanned.test.cjs
// Item #209 (q_1797163 + q_1797165) — 듀얼계정 SSOT · 카배 샤드 집계 · 티어 분리 · 자동 편성 · 운영진 3버튼 · Part B 정합 통합 테스트
// 외부 의존성 0 (npm run check 및 npm run test:deps 모두 실행 가능)

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DP = require("../lib/killrace-dual-platform.js");
const UM = require("../lib/killrace-unmanned.js");

// 경량 Express 호환 테스트 라우터 (외부 express 의존성 없이 전 엔드포인트 실제 라우팅·미들웨어 검증)
function createMiniApp() {
  const routes = [];
  const register = (method, routePath, ...handlers) => {
    routes.push({ method, routePath, handlers });
  };
  return {
    get: (p, ...h) => register("GET", p, ...h),
    post: (p, ...h) => register("POST", p, ...h),
    async invoke(method, url, { body = {}, headers = {}, user = null } = {}) {
      const [pathname, qs] = String(url).split("?");
      const query = {};
      if (qs) {
        for (const [k, v] of new URLSearchParams(qs).entries()) query[k] = v;
      }
      const matches = routes.filter((r) => r.method === method && r.routePath === pathname);
      let statusCode = 200;
      let payload = null;
      let sent = false;
      const resHeaders = {};
      const req = { method, url, path: pathname, query, body, headers, user };
      const res = {
        setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
        status(code) { statusCode = code; return this; },
        json(obj) { payload = obj; sent = true; return this; },
      };
      for (const route of matches) {
        let idx = 0;
        let calledNext = false;
        const next = async () => {
          if (idx < route.handlers.length) {
            const fn = route.handlers[idx++];
            await fn(req, res, next);
          } else {
            calledNext = true;
          }
        };
        await next();
        if (sent) return { status: statusCode, body: payload, headers: resHeaders };
        if (!calledNext) break;
      }
      return { status: 404, body: { error: { code: "not_found" } }, headers: resHeaders };
    },
  };
}

// 인메모리 clan_registry + ops_state Mock DB (운영 DB 접촉 0)
function createFakeDb({ initialRegistry = [], simulateMissingKakaoCols = false } = {}) {
  let nextId = 100;
  const tables = {
    clan_registry: initialRegistry.map((r, i) => ({ id: r.id || i + 1, ...r })),
    registry_history: [],
  };
  const ops = new Map();

  function parseEqFilters(query) {
    const filters = [];
    for (const part of String(query || "").split("&")) {
      const m = /^([^=]+)=eq\.(.+)$/.exec(part);
      if (m) filters.push([m[1], decodeURIComponent(m[2])]);
    }
    return filters;
  }

  return {
    tables,
    ops,
    sbSelect: async (table, query) => {
      if (simulateMissingKakaoCols && table === "clan_registry" && /kakao_nick/.test(String(query))) {
        const err = new Error("PGRST204: Could not find the 'kakao_nick' column of 'clan_registry'");
        err.body = err.message;
        throw err;
      }
      const rows = (tables[table] || []).slice();
      const filters = parseEqFilters(query);
      return rows.filter((r) => filters.every(([k, v]) => String(r[k]) === String(v)));
    },
    sbInsert: async (table, row) => {
      if (!tables[table]) tables[table] = [];
      const created = { id: ++nextId, ...row };
      tables[table].push(created);
      return created;
    },
    sbPatch: async (table, filter, patch) => {
      if (simulateMissingKakaoCols && table === "clan_registry" && Object.prototype.hasOwnProperty.call(patch, "kakao_nick")) {
        const err = new Error("column clan_registry.kakao_nick does not exist");
        err.body = err.message;
        throw err;
      }
      const filters = parseEqFilters(filter);
      const updated = [];
      for (const r of tables[table] || []) {
        if (filters.every(([k, v]) => String(r[k]) === String(v))) {
          Object.assign(r, patch);
          updated.push(r);
        }
      }
      return updated;
    },
    opsGet: async (k) => (ops.has(k) ? JSON.parse(JSON.stringify(ops.get(k))) : null),
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); return v; },
  };
}

// ═══════════════ 1. 닉네임 유효성 검증 & 듀얼 계정 SSOT ═══════════════
test("validatePubgNick: GmI_academyMRI 통과 · 빈값/공백/금지문자 차단", () => {
  assert.equal(DP.validatePubgNick("GmI_academyMRI").ok, true);
  assert.equal(DP.validatePubgNick("GmI_academyMRI").nick, "GmI_academyMRI");
  assert.equal(DP.validatePubgNick("GmI_Sshin_-").ok, true);
  assert.equal(DP.validatePubgNick("10040825").ok, true);

  assert.equal(DP.validatePubgNick("").ok, false);
  assert.equal(DP.validatePubgNick("   ").ok, false);
  assert.equal(DP.validatePubgNick("a").ok, false);
  assert.equal(DP.validatePubgNick("bad nick").ok, false);
  assert.equal(DP.validatePubgNick("<script>alert(1)</script>").ok, false);
  assert.equal(DP.validatePubgNick("GmI_mri;DROP").ok, false);
  assert.equal(DP.validatePubgNick("한글닉").ok, false);
});

test("GET/POST /api/killrace/player-accounts: 스팀+카배 듀얼계정 SSOT · 카배 임시배치 · 권한 검증", async () => {
  const db = createFakeDb({
    initialRegistry: [
      { discord_id: "1001", discord_name: "무리", platform: "steam", pubg_name: "GmI_mri", season: 44 },
    ],
  });
  const app = createMiniApp();
  const unmanned = UM.createUnmannedKillrace({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "secret-admin",
    lookupSteamTier: async ({ ign }) => (ign === "GmI_mri" ? { tier: 2, games: 8, personalScore: 6.44 } : null),
    lookupKakaoTier: async () => null,
    now: () => Date.parse("2026-12-13T10:00:00+09:00"),
  });
  unmanned.mount(app);

  // 미인증 401
  const rUnauth = await app.invoke("GET", "/api/killrace/player-accounts?discordId=1001");
  assert.equal(rUnauth.status, 401);

  // 타인 계정 조회 시도 403
  const rOther = await app.invoke("GET", "/api/killrace/player-accounts?discordId=1001", {
    user: { id: "9999", name: "다른사람" },
  });
  assert.equal(rOther.status, 403);

  // 본인 조회: 스팀만 등록된 상태 → 카배는 null, effectiveKakaoTier=2, kakaoProvisional=true
  const rGet1 = await app.invoke("GET", "/api/killrace/player-accounts?discordId=1001", {
    user: { id: "1001", name: "무리" },
  });
  assert.equal(rGet1.status, 200);
  assert.equal(rGet1.body.steamNick, "GmI_mri");
  assert.equal(rGet1.body.kakaoNick, null);
  assert.equal(rGet1.body.steamTier, 2);
  assert.equal(rGet1.body.kakaoTier, null);
  assert.equal(rGet1.body.effectiveKakaoTier, 2);
  assert.equal(rGet1.body.kakaoProvisional, true);
  assert.equal(rGet1.body.kakaoProvisionalSource, "steam");
  assert.equal(rGet1.body.kakaoTierBadge, "2T (임시·스팀)");

  // 금지문자 카배 닉 차단
  const rBad = await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "1001", name: "무리" },
    body: { platform: "kakao", pubgNick: "bad;nick!" },
  });
  assert.equal(rBad.status, 400);

  // 유비서/봇(admin)을 통한 카배 닉 GmI_academyMRI 등록 통과
  const rReg = await app.invoke("POST", "/api/killrace/player-accounts", {
    headers: { "x-admin-key": "secret-admin" },
    body: { discordId: "1001", platform: "kakao", pubgNick: "GmI_academyMRI", discordName: "무리" },
  });
  assert.equal(rReg.status, 200);
  assert.equal(rReg.body.ok, true);
  assert.equal(rReg.body.steamNick, "GmI_mri");
  assert.equal(rReg.body.kakaoNick, "GmI_academyMRI");
  assert.equal(rReg.body.effectiveKakaoTier, 2);
  assert.equal(rReg.body.kakaoProvisional, true);
  assert.match(rReg.body.dmReply, /카카오 배그 닉네임이 \*\*GmI_academyMRI\*\*으로 등록됐어요/);

  // clan_registry에 steam + kakao 2행 저장 & kakao_nick 미러링 확인
  assert.equal(db.tables.clan_registry.length, 2);
  const steamRow = db.tables.clan_registry.find((r) => r.platform === "steam");
  const kakaoRow = db.tables.clan_registry.find((r) => r.platform === "kakao");
  assert.equal(steamRow.pubg_name, "GmI_mri");
  assert.equal(steamRow.kakao_nick, "GmI_academyMRI");
  assert.equal(kakaoRow.pubg_name, "GmI_academyMRI");
});

test("듀얼계정 SSOT: 추가형 kakao_nick 컬럼 미적용(PGRST204) DB에서도 무중단 동작", async () => {
  const db = createFakeDb({
    initialRegistry: [
      { discord_id: "2001", discord_name: "현성", platform: "steam", pubg_name: "GmI_Hyun", season: 44 },
    ],
    simulateMissingKakaoCols: true,
  });
  const svc = DP.createDualAccountService({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
  });
  const reg = await svc.registerPlayerAccount({
    discordId: "2001",
    platform: "kakao",
    pubgNick: "GmI_Hyun_KK",
    discordName: "현성",
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.steamNick, "GmI_Hyun");
  assert.equal(reg.kakaoNick, "GmI_Hyun_KK");
  assert.equal(reg.persistedToDb, true);
});

// ═══════════════ 2. 오늘/내일 1버튼 참가·취소 통합 SSOT & 미등록 닉 차단 ═══════════════
test("POST /api/killrace/auto/join & cancel & GET /sessions: 카배 미등록 1회 DM → 등록 후 무질문 참가 → 취소 시 식스맨 자동 승격", async () => {
  const db = createFakeDb({
    initialRegistry: [
      { discord_id: "u1", discord_name: "무리", platform: "steam", pubg_name: "GmI_mri", season: 44 },
    ],
  });
  const app = createMiniApp();
  let clock = Date.parse("2026-12-13T18:00:00+09:00");
  const unmanned = UM.createUnmannedKillrace({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "admin-key",
    lookupSteamTier: async ({ ign }) => (ign === "GmI_mri" ? { tier: 2, games: 8, personalScore: 6.44 } : null),
    now: () => clock,
  });
  unmanned.mount(app);

  // 1) 스팀 닉만 있는 무리가 카카오 회차 참가 클릭 → 미등록 차단 + 최초 1회 DM(shouldSendDm: true)
  const j1 = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "u1", name: "무리" },
    body: { slot: "today", platform: "kakao", source: "discord" },
  });
  assert.equal(j1.status, 409);
  assert.equal(j1.body.ok, false);
  assert.equal(j1.body.code, "no_registered_nick");
  assert.equal(j1.body.platform, "kakao");
  assert.equal(j1.body.prompt, "배그 닉 한 줄만 적어 주세요");
  assert.equal(j1.body.shouldSendDm, true);

  // 2) 미등록 상태에서 재클릭 → 중복 DM 금지 (shouldSendDm: false)
  const j1Retry = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "u1", name: "무리" },
    body: { slot: "today", platform: "kakao", source: "discord" },
  });
  assert.equal(j1Retry.status, 409);
  assert.equal(j1Retry.body.shouldSendDm, false);

  // 3) 카배 닉 GmI_academyMRI 등록 후 재참가 → 다시 묻지 않고 즉시 참가 성공 + 2T (임시·스팀)
  const reg = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "u1", name: "무리" },
    body: { slot: "tomorrow", platform: "steam", source: "app" },
  });
  assert.equal(reg.status, 200);
  assert.equal(reg.body.ok, true);
  assert.equal(reg.body.entry.pubgNick, "GmI_mri");

  await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "u1", name: "무리" },
    body: { platform: "kakao", pubgNick: "GmI_academyMRI", discordName: "무리" },
  });
  const j2 = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "u1", name: "무리" },
    body: { slot: "today", platform: "kakao", source: "app" },
  });
  assert.equal(j2.status, 200);
  assert.equal(j2.body.ok, true);
  assert.equal(j2.body.entry.pubgNick, "GmI_academyMRI");
  assert.equal(j2.body.entry.tierBadge, "2T (임시·스팀)");
  assert.equal(j2.body.entry.provisionalSource, "steam");

  // 4) GET /api/killrace/auto/sessions 공개 조회 시 discordId(PII) 미노출 확인
  const pubSess = await app.invoke("GET", "/api/killrace/auto/sessions?slot=today&platform=kakao");
  assert.equal(pubSess.status, 200);
  assert.equal(pubSess.body.sessions.length, 1);
  assert.equal(pubSess.body.sessions[0].entries.length, 1);
  assert.equal(pubSess.body.sessions[0].entries[0].discordId, undefined);
  assert.equal(pubSess.body.sessions[0].platformLabel, "[카카오]");
  assert.equal(pubSess.body.sessions[0].platformAppLabel, "카카오");

  // 5) 9명 채워서 4:4(8명) + 식스맨 1명 편성 후 팀원 1명 취소 → 식스맨 자동 승격 확인
  for (let i = 2; i <= 9; i++) {
    clock += 1000;
    await app.invoke("POST", "/api/killrace/player-accounts", {
      headers: { "x-admin-key": "admin-key" },
      body: { discordId: `u${i}`, platform: "kakao", pubgNick: `KK_Player_${i}`, discordName: `유저${i}` },
    });
    const rj = await app.invoke("POST", "/api/killrace/auto/join", {
      headers: { "x-admin-key": "admin-key" },
      body: { slot: "today", platform: "kakao", discordId: `u${i}` },
    });
    assert.equal(rj.status, 200);
  }
  const fRes = await app.invoke("POST", "/api/killrace/auto/form", {
    headers: { "x-admin-key": "admin-key" },
    body: { slot: "today", platform: "kakao" },
  });
  assert.equal(fRes.status, 200);
  assert.equal(fRes.body.formation.format, "4:4");
  assert.equal(fRes.body.formation.teams.length, 2);
  assert.equal(fRes.body.formation.waitlist.length, 1);
  const sixmanDcId = fRes.body.formation.waitlist[0].discordId;
  assert.equal(sixmanDcId, "u9"); // 가장 늦게 신청한 유저9가 식스맨

  // 확정 멤버(u2) 취소 → u9 자동 승격
  const cRes = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: "u2", name: "유저2" },
    body: { slot: "today", platform: "kakao" },
  });
  assert.equal(cRes.status, 200);
  assert.equal(cRes.body.ok, true);
  assert.ok(cRes.body.promoted);
  assert.equal(cRes.body.promoted.pubgNick, "KK_Player_9");
  assert.equal(cRes.body.session.waitlist.length, 0);
  const allTeamNicks = cRes.body.session.teams.flatMap((t) => t.members.map((m) => m.pubgNick));
  assert.ok(allTeamNicks.includes("KK_Player_9"));
  assert.ok(!allTeamNicks.includes("KK_Player_2"));
});

// ═══════════════ 3. 자동 편성 엔진 (포맷 · 식스맨 · 밸런싱 · 팀장/팀명 · 목표점수) ═══════════════
test("selectFormationFormat & formTeamsForSession: 0~7 보류 · 8~11 4:4 · 12~15 4:4:4 · 16+ 대형전(최대6팀) · 밸런싱", () => {
  assert.equal(UM.selectFormationFormat(0).ok, false);
  assert.equal(UM.selectFormationFormat(7).ok, false);
  assert.equal(UM.selectFormationFormat(7).code, "insufficient_players");

  assert.deepEqual(
    { f: UM.selectFormationFormat(8).format, k: UM.selectFormationFormat(8).teamCount, w: UM.selectFormationFormat(8).waitlistCount },
    { f: "4:4", k: 2, w: 0 }
  );
  assert.deepEqual(
    { f: UM.selectFormationFormat(11).format, k: UM.selectFormationFormat(11).teamCount, w: UM.selectFormationFormat(11).waitlistCount },
    { f: "4:4", k: 2, w: 3 }
  );
  assert.deepEqual(
    { f: UM.selectFormationFormat(14).format, k: UM.selectFormationFormat(14).teamCount, w: UM.selectFormationFormat(14).waitlistCount },
    { f: "4:4:4", k: 3, w: 2 }
  );
  assert.deepEqual(
    { f: UM.selectFormationFormat(20).format, k: UM.selectFormationFormat(20).teamCount, w: UM.selectFormationFormat(20).waitlistCount },
    { f: "대형전", k: 5, w: 0 }
  );
  // 최대 6팀(24명) 상한 + 초과분 식스맨
  assert.deepEqual(
    { f: UM.selectFormationFormat(26).format, k: UM.selectFormationFormat(26).teamCount, w: UM.selectFormationFormat(26).waitlistCount },
    { f: "대형전", k: 6, w: 2 }
  );

  // 14명 편성 테스트: 4:4:4(3팀 12명) + 식스맨 2명 + 전날/우선권 정렬 + 팀장=최고티어 + 팀명={팀장 디코닉}팀 + 목표점수 합산
  const players14 = [
    { discordId: "1", discordName: "민천", steamNick: "P1", steamTier: 1, personalScore: 9.0, registeredAt: 100 },
    { discordId: "2", discordName: "무리", steamNick: "P2", steamTier: 2, personalScore: 7.5, registeredAt: 200 },
    { discordId: "3", discordName: "현성", steamNick: "P3", steamTier: 2, personalScore: 7.2, registeredAt: 300 },
    { discordId: "4", discordName: "새벽", steamNick: "P4", steamTier: 3, personalScore: 6.5, registeredAt: 400 },
    { discordId: "5", discordName: "장", steamNick: "P5", steamTier: 4, personalScore: 5.8, registeredAt: 500 },
    { discordId: "6", discordName: "선우", steamNick: "P6", steamTier: 4, personalScore: 5.4, registeredAt: 600 },
    { discordId: "7", discordName: "성희", steamNick: "P7", steamTier: 5, personalScore: 4.5, registeredAt: 700 },
    { discordId: "8", discordName: "라라", steamNick: "P8", steamTier: 5, personalScore: 4.1, registeredAt: 800 },
    { discordId: "9", discordName: "살구", steamNick: "P9", steamTier: 6, personalScore: 3.0, registeredAt: 900 },
    { discordId: "10", discordName: "민이", steamNick: "P10", steamTier: 6, personalScore: 2.8, registeredAt: 1000 },
    { discordId: "11", discordName: "우디", steamNick: "P11", steamTier: 7, personalScore: 2.0, registeredAt: 1100 },
    { discordId: "12", discordName: "카마", steamNick: "P12", steamTier: 9, personalScore: 1.4, registeredAt: 1200 },
    // 13번째는 늦게 신청했지만 직전 회차 식스맨 우선권 보유 → 확정 선발!
    { discordId: "13", discordName: "우선권유저", steamNick: "P13", steamTier: 5, personalScore: 4.0, registeredAt: 9000, nextRoundPriority: true },
    // 14번째는 늦게 신청 → 대기 식스맨!
    { discordId: "14", discordName: "늦참유저", steamNick: "P14", steamTier: 8, personalScore: 1.8, registeredAt: 9500 },
  ];

  const res = UM.formTeamsForSession(players14, { platform: "steam", seed: 1 });
  assert.equal(res.ok, true);
  assert.equal(res.format, "4:4:4");
  assert.equal(res.teams.length, 3);
  assert.equal(res.waitlist.length, 2);
  // 우선권유저가 확정 로스터에 포함되고, 카마(1200)와 늦참유저(9500)가 식스맨 배정됨
  const activeIds = res.teams.flatMap((t) => t.members.map((m) => m.discordId));
  assert.ok(activeIds.includes("13"));
  assert.deepEqual(res.waitlist.map((w) => w.discordId), ["12", "14"]);

  // 밸런싱: 팀 티어합 편차 <= 2, 각 팀 팀장 = 팀 내 최소 티어 숫자, 팀명 = {팀장 디코닉}팀, 목표점수 = 4명 할당 합
  assert.ok(res.balanceMetrics.tierSpread <= 2, `expected tierSpread <= 2, got ${res.balanceMetrics.tierSpread}`);
  for (const t of res.teams) {
    assert.equal(t.members.length, 4);
    const minTierInTeam = Math.min(...t.members.map((m) => m.effectiveTier));
    assert.equal(t.members[0].effectiveTier, minTierInTeam);
    assert.equal(t.members[0].isCaptain, true);
    assert.equal(t.captainName, t.members[0].displayName);
    assert.equal(t.teamName, `${t.captainName}팀`);
    assert.equal(t.voiceRoom, `🔫│킬내기 ${UM.KEYCAP_NUMS[t.teamIndex - 1]}${t.captainName}팀`);
    const expectedGoal = t.members.reduce((s, m) => s + DP.tierGoalAllotmentOf(m.effectiveTier), 0);
    assert.equal(t.goalScore, expectedGoal);
  }
});

// ═══════════════ 4. 운영진 수동 제어 3버튼 & 권한 Fail-Closed ═══════════════
test("운영진 3버튼(reshuffle / swap / cancel): 권한 fail-closed · 팀장 자동승격 · 2단계 취소확인", async () => {
  const db = createFakeDb();
  const app = createMiniApp();
  const players10 = Array.from({ length: 10 }, (_, i) => ({
    discordId: `p${i + 1}`,
    discordName: `멤버${i + 1}`,
    steamNick: `IGN_${i + 1}`,
    steamTier: [1, 2, 3, 4, 5, 5, 6, 7, 8, 9][i],
    personalScore: 10 - i * 0.8,
    registeredAt: (i + 1) * 1000,
  }));

  // A) isAdmin 미주입 인스턴스 → fail-closed 차단 확인
  const lockedApp = createMiniApp();
  UM.createUnmannedKillrace({ userOf: (req) => req.user || null }).mount(lockedApp);
  const rLocked = await lockedApp.invoke("POST", "/api/killrace/auto/admin/reshuffle", {
    user: { id: "any", name: "일반유저" },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(rLocked.status, 403);
  assert.equal(rLocked.body.ephemeralMessage, UM.ADMIN_FORBIDDEN_EPHEMERAL);

  // B) 정상 관리자 인스턴스
  const unmanned = UM.createUnmannedKillrace({
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "op-secret",
    now: () => Date.parse("2026-12-13T19:00:00+09:00"),
  });
  unmanned.mount(app);

  // 비인가 호출 차단 (401 / 403)
  assert.equal((await app.invoke("POST", "/api/killrace/auto/admin/reshuffle", { body: {} })).status, 401);
  assert.equal((await app.invoke("POST", "/api/killrace/auto/admin/swap", { user: { id: "normal" }, body: {} })).status, 403);
  assert.equal((await app.invoke("POST", "/api/killrace/auto/admin/cancel", { user: { id: "normal" }, body: {} })).status, 403);

  // 초기 편성 (10명 → 4:4 2팀 + 식스맨 2명)
  const formRes = await app.invoke("POST", "/api/killrace/auto/form", {
    headers: { "x-admin-key": "op-secret" },
    body: { slot: "today", platform: "steam", players: players10, dryRun: true },
  });
  assert.equal(formRes.status, 200);
  assert.equal(formRes.body.formation.teams.length, 2);
  assert.equal(formRes.body.formation.waitlist.length, 2);
  // Item #206 v5 시트 페이로드 & ?obs=1 URL 생성 검증
  assert.equal(formRes.body.v5SheetPayload.endpoint, "/api/killrace/sheets/setup-v5");
  assert.equal(formRes.body.v5SheetPayload.dryRun, true);
  assert.equal(formRes.body.v5SheetPayload.prizePoolKrw, 0);
  assert.match(formRes.body.obsPayload.obsUrl, /^https:\/\/kill\.mriacademy\.gg\/killnaegi-app\.html\?obs=1/);

  // [팀 다시 섞기]
  const reshuf = await app.invoke("POST", "/api/killrace/auto/admin/reshuffle", {
    headers: { "x-admin-key": "op-secret" },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(reshuf.status, 200);
  assert.equal(reshuf.body.action, "reshuffle");
  assert.equal(reshuf.body.seed, 2);
  assert.equal(reshuf.body.reshuffleCount, 1);

  // [한 명 바꾸기]: 1팀 팀장 ↔ 대기 식스맨 1번 교체 → 팀장 자동 승격 + 팀명/목표점수 재계산 확인
  const team1CapBefore = reshuf.body.formation.teams[0].captainName;
  const sub1 = reshuf.body.formation.waitlist[0].displayName;
  const swapRes = await app.invoke("POST", "/api/killrace/auto/admin/swap", {
    headers: { "x-admin-key": "op-secret" },
    body: { slot: "today", platform: "steam", playerA: team1CapBefore, playerB: sub1 },
  });
  assert.equal(swapRes.status, 200);
  assert.equal(swapRes.body.action, "swap");
  assert.notEqual(swapRes.body.teams[0].captainName, team1CapBefore);
  assert.equal(swapRes.body.teams[0].teamName, `${swapRes.body.teams[0].captainName}팀`);
  assert.ok(swapRes.body.waitlist.some((w) => w.displayName === team1CapBefore));

  // [취소]: 2단계 확인 / 사유 누락 시 fail-closed 400 차단
  const cancelFail = await app.invoke("POST", "/api/killrace/auto/admin/cancel", {
    headers: { "x-admin-key": "op-secret" },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(cancelFail.status, 400);
  assert.equal(cancelFail.body.code, "cancel_confirmation_required");

  // 2단계 확인 + 사유 입력 시 취소 완료 + 음성방 원복 리스트 생성
  const cancelOk = await app.invoke("POST", "/api/killrace/auto/admin/cancel", {
    headers: { "x-admin-key": "op-secret" },
    body: { slot: "today", platform: "steam", confirmCancel: true, reason: "클랜회의로 인한 회차 취소" },
  });
  assert.equal(cancelOk.status, 200);
  assert.equal(cancelOk.body.status, "cancelled");
  assert.equal(cancelOk.body.cardBanner, "🚫 회차 취소됨");
  assert.equal(cancelOk.body.voiceRoomRestores.length, 2);
  assert.equal(cancelOk.body.voiceRoomRestores[0].to, "🔫│킬내기 1팀");
  assert.equal(cancelOk.body.voiceRoomRestores[1].to, "🔫│킬내기 2팀");
});

// ═══════════════ 5. PUBG API kakao 샤드 집계 + 봇(ai.*) 킬·딜 제외 + Item #206 정본 ═══════════════
test("aggregatePlatformEvent(platform='kakao'): kakao 샤드 조회 · 봇(ai.*) 킬/딜 제외 · 기여0감점 · 큐마감 0점 · 벌칙대상 산출", async () => {
  const startMs = Date.parse("2026-12-13T20:30:00+09:00");
  const queueCutMs = Date.parse("2026-12-13T22:15:00+09:00");
  const endMs = Date.parse("2026-12-13T22:30:00+09:00");
  const requestedShards = [];

  const teams = [
    {
      teamIndex: 1,
      teamName: "무리팀",
      captainName: "무리",
      goalScore: 100,
      members: [
        { ign: "GmI_academyMRI", discordName: "무리", effectiveTier: 2 },
        { ign: "KK_B", discordName: "성희", effectiveTier: 5 },
      ],
    },
    {
      teamIndex: 2,
      teamName: "현성팀",
      captainName: "현성",
      goalScore: 100,
      members: [
        { ign: "KK_C", discordName: "현성", effectiveTier: 2 },
        { ign: "KK_D", discordName: "민이", effectiveTier: 6 },
      ],
    },
  ];

  const res = await DP.aggregatePlatformEvent({
    platform: "kakao",
    teams,
    windowStartMs: startMs,
    windowEndMs: endMs,
    queueCutoffMs: queueCutMs,
    excludeBots: true,
    pubgLookupPlayers: async (shard, nicks) => {
      requestedShards.push(shard);
      return nicks.map((n) => ({
        id: `account.${n}`,
        attributes: { name: n },
        relationships: { matches: { data: [{ id: "m-valid-1" }, { id: "m-after-cut" }] } },
      }));
    },
    pubgFetchMatch: async (shard, matchId) => {
      requestedShards.push(shard);
      if (matchId === "m-valid-1") {
        return {
          createdAt: "2026-12-13T20:45:00+09:00",
          mapName: "Baltic_Main",
          parts: {
            p1: { accountId: "account.GmI_academyMRI", name: "GmI_academyMRI", kills: 5, damageDealt: 650, winPlace: 1, deathType: "alive" },
            p2: { accountId: "account.KK_B", name: "KK_B", kills: 0, damageDealt: 50, winPlace: 1, deathType: "byplayer" }, // 기여0 사망(5T → -3)
            p3: { accountId: "account.KK_C", name: "KK_C", kills: 2, damageDealt: 240, winPlace: 5, deathType: "byplayer" }, // 기여 있음 → 감점 0
            p4: { accountId: "account.KK_D", name: "KK_D", kills: 0, damageDealt: 80, winPlace: 5, deathType: "byplayer" }, // 기여0 사망(6T → -2)
            bot1: { accountId: "ai.9999", name: "Bot_1", kills: 10, damageDealt: 999, winPlace: 1, deathType: "byplayer" },
          },
          // 텔레메트리: 무리가 봇(ai.9999)에게 2킬 250딜 → 인간 3킬 400딜만 인정!
          telemetryEvents: [
            { _T: "LogPlayerKillV2", _D: "2026-12-13T11:50:00Z", killer: { accountId: "account.GmI_academyMRI" }, victim: { accountId: "ai.9999" } },
            { _T: "LogPlayerKillV2", _D: "2026-12-13T11:51:00Z", killer: { accountId: "account.GmI_academyMRI" }, victim: { accountId: "ai.8888" } },
            { _T: "LogPlayerTakeDamage", _D: "2026-12-13T11:49:00Z", attacker: { accountId: "account.GmI_academyMRI" }, victim: { accountId: "ai.9999" }, damage: 250 },
          ],
        };
      }
      // 큐 마감(22:15) 이후 22:20 시작 매치 → 시간 초과 · 0점
      return {
        createdAt: "2026-12-13T22:20:00+09:00",
        mapName: "Desert_Main",
        parts: {
          p1: { accountId: "account.GmI_academyMRI", name: "GmI_academyMRI", kills: 10, damageDealt: 1000, winPlace: 1, deathType: "alive" },
          p2: { accountId: "account.KK_B", name: "KK_B", kills: 5, damageDealt: 500, winPlace: 1, deathType: "alive" },
          p3: { accountId: "account.KK_C", name: "KK_C", kills: 10, damageDealt: 1000, winPlace: 2, deathType: "byplayer" },
          p4: { accountId: "account.KK_D", name: "KK_D", kills: 5, damageDealt: 500, winPlace: 2, deathType: "byplayer" },
        },
      };
    },
  });

  // 모든 PUBG API 호출이 kakao 샤드로만 향했는지 확인
  assert.ok(requestedShards.length >= 3);
  assert.ok(requestedShards.every((s) => s === "kakao"));
  assert.equal(res.platform, "kakao");
  assert.equal(res.statusBadge, "🟢확정");
  assert.equal(res.prizePoolKrw, 0);

  // 무리팀 계산: 인간 3킬 + floor((400+50)/100)=4 + 치킨 8 + 기여0사망(5T=-3) = 12점, 봇 2킬/250딜 제외!
  const muriTeam = res.standings.find((t) => t.teamName === "무리팀");
  assert.equal(muriTeam.kills, 3);
  assert.equal(muriTeam.damage, 450);
  assert.equal(muriTeam.botKillsExcluded, 2);
  assert.equal(muriTeam.botDmgExcluded, 250);
  assert.equal(muriTeam.totalScore, 12);
  assert.equal(muriTeam.validGames, 1);
  assert.equal(muriTeam.excludedGames, 1);
  assert.equal(muriTeam.matches.find((m) => m.matchId === "m-after-cut").statusLabel, "시간 초과 · 0점");

  // 현성팀 계산: 인간 2킬 + floor((240+80)/100)=3 + 치킨 0 + 기여0사망(6T=-2) = 3점 → 진 팀 벌칙 대상!
  const hsTeam = res.standings.find((t) => t.teamName === "현성팀");
  assert.equal(hsTeam.totalScore, 3);
  assert.equal(res.losingTeams.length, 1);
  assert.equal(res.losingTeams[0].teamName, "현성팀");
  assert.deepEqual(res.penaltyTargets.map((p) => p.discordName), ["현성", "민이"]);

  // 결과 카드 🟢확정 게이트 & 상금/돈 문구 0건 검증
  const card = UM.buildFinalResultCardPayload(res, { kstDate: "2026-12-13" });
  assert.equal(card.ok, true);
  const fullText = [card.title, ...card.rankingLines, card.penaltyBlock, ...card.metaLines].join("\n");
  assert.equal(/상금|₩|배당|참가비|0원/.test(fullText), false, `금지 문구 포함됨: ${fullText}`);
  assert.equal(/\b(steam|kakao)\b/i.test(fullText), false, `영문 플랫폼 노출됨: ${fullText}`);

  // 🟡잠정 상태 발행 차단 게이트 검증
  const blocked = UM.buildFinalResultCardPayload({ ...res, status: "provisional", provisional: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "not_confirmed_yet");
});

// ═══════════════ 6. 스팀 · 카배 티어 완전 분리 + 3단계 카배 임시 배치 ═══════════════
test("티어 완전 분리 & 카배 3단계 임시 배치: 혼합 0건 · 1.5T 보존 · 카배 1회 완주 시 임시 해제", () => {
  // 스팀 기록과 카배 기록이 한 배열에 들어와도 완벽 격리
  const separated = DP.computePlatformSeparatedTiers([
    { platform: "steam", discordId: "u1", discordName: "무리", ign: "GmI_mri", kills: 6, damage: 600, eventId: 10 },
    { platform: "steam", discordId: "u2", discordName: "민이", ign: "GmI_MINE", kills: 1, damage: 150, eventId: 10 },
    // 카배 기록에는 u2만 출전 (u1은 카배 미출전)
    { platform: "kakao", discordId: "u2", discordName: "민이", ign: "KK_MINE", kills: 8, damage: 800, eventId: 101 },
  ]);

  assert.equal(separated.steam.count, 2);
  assert.equal(separated.kakao.count, 1);
  assert.equal(separated.kakao.byDiscordId["u1"], undefined); // 스팀 기록이 카배에 절대 섞이지 않음
  assert.ok(separated.kakao.byDiscordId["u2"]);
  assert.equal(separated.steam.byIgn["kk_mine"], undefined); // 카배 기록이 스팀에 절대 섞이지 않음

  // Case 1: 카배 공식 기록 1회+ 보유자 → 카배 전용 티어 (임시 아님)
  const c1 = DP.resolveEffectiveTierForPlatform({ platform: "kakao", steamTier: 6, kakaoTier: 3, kakaoCompletedRounds: 1 });
  assert.equal(c1.effectiveTier, 3);
  assert.equal(c1.provisional, false);
  assert.equal(c1.tierBadge, "3T");

  // Case 2: 카배 미기록 + 스팀 1.5T 보유 → 1.5T 손실 없이 임시 배치 (할당 57 / 감점 -5)
  const c2 = DP.resolveEffectiveTierForPlatform({ platform: "kakao", steamTier: 1.5, kakaoTier: null, kakaoCompletedRounds: 0 });
  assert.equal(c2.effectiveTier, 1.5);
  assert.equal(c2.provisional, true);
  assert.equal(c2.provisionalSource, "steam");
  assert.equal(c2.tierBadge, "1.5T (임시·스팀)");
  assert.equal(c2.shortBadge, "1.5T*");
  assert.equal(c2.goalAllotment, 57);
  assert.equal(c2.deathPenaltyZeroContrib, -5);

  // Case 3: 양쪽 모두 0회 → 배치전(임시 7T) (할당 17 / 목표 14 / 감점 -2)
  const c3 = DP.resolveEffectiveTierForPlatform({ platform: "kakao", steamTier: null, kakaoTier: null });
  assert.equal(c3.effectiveTier, 7);
  assert.equal(c3.isPlacement, true);
  assert.equal(c3.provisional, true);
  assert.equal(c3.tierBadge, "배치전(임시 7T)");
  assert.equal(c3.baseAllotment, 17);
  assert.equal(c3.goalAllotment, 14);
  assert.equal(c3.deathPenaltyZeroContrib, -2);
});

// ═══════════════ 7. 추가형 DDL 정적 안전성 검사 (DROP / ALTER TYPE / DELETE 0건) ═══════════════
test("migrations/20261213_killrace_dual_platform_additive.sql: 추가형 DDL 전용 · 파괴 구문 0건", () => {
  const sqlPath = path.join(__dirname, "..", "migrations", "20261213_killrace_dual_platform_additive.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  // 주석 줄 제거 후 실행 DDL 본문만 엄격 검사
  const body = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  assert.equal(/\bDROP\b/i.test(body), false, "DROP 구문 금지 위반");
  assert.equal(/\bDELETE\b/i.test(body), false, "DELETE 구문 금지 위반");
  assert.equal(/\bTRUNCATE\b/i.test(body), false, "TRUNCATE 구문 금지 위반");
  assert.equal(/ALTER\s+COLUMN\b.*\bTYPE\b/i.test(body), false, "ALTER TYPE 구문 금지 위반");

  assert.ok(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+kakao_nick\b/i.test(body));
  assert.ok(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+kakao_account_id\b/i.test(body));
  assert.ok(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+kakao_verified_at\b/i.test(body));
  assert.ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.killrace_platform_tiers\b/i.test(body));
  assert.ok(/ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(body));
  assert.ok(/NOTIFY\s+pgrst,\s*'reload schema'/i.test(body));
});

// ═══════════════ 8. 레거시 /auto/cancel 하위호환 · 팀장 타이브레이커 · 감점/할당표 · Part B 문구 무결성 ═══════════════
test("fallbackToLegacyCancel: slot 미지정 요청은 기존 killAuto.postCancel로 무손실 패스스루", async () => {
  const app = createMiniApp();
  const unmanned = UM.createUnmannedKillrace({
    userOf: (req) => req.user || null,
    isAdmin: () => true,
  });
  unmanned.mount(app, { fallbackToLegacyCancel: true });
  let legacyHit = false;
  app.post("/api/killrace/auto/cancel", (req, res) => {
    legacyHit = true;
    res.json({ ok: true, legacy: true });
  });

  const res = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: "u1" },
    body: { pubgName: "GmI_mri" }, // slot/sessionKey 없음
  });
  assert.equal(res.status, 200);
  assert.equal(legacyHit, true);
  assert.equal(res.body.legacy, true);
});

test("팀장 동률 타이브레이커: 공식 카배 티어 보유자가 스팀 임시배치자보다 우선 선출", () => {
  const players8 = [
    // 같은 2T: 카배공식(공식 2T) vs 무리(2T 임시·스팀, 점수 더 높아도 공식 티어 우선!)
    { discordId: "a1", discordName: "카배공식", kakaoNick: "KK_Official", kakaoTier: 2, kakaoCompletedRounds: 3, kakaoScore: 5.5, registeredAt: 500 },
    { discordId: "a2", discordName: "무리", kakaoNick: "GmI_academyMRI", steamTier: 2, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 6.8, registeredAt: 100 },
    { discordId: "a3", discordName: "유저3", kakaoNick: "KK_3", kakaoTier: 4, kakaoCompletedRounds: 2, registeredAt: 200 },
    { discordId: "a4", discordName: "유저4", kakaoNick: "KK_4", steamTier: 4, kakaoTier: null, registeredAt: 300 },
    { discordId: "a5", discordName: "유저5", kakaoNick: "KK_5", kakaoTier: 6, kakaoCompletedRounds: 1, registeredAt: 400 },
    { discordId: "a6", discordName: "유저6", kakaoNick: "KK_6", steamTier: 6, kakaoTier: null, registeredAt: 600 },
    { discordId: "a7", discordName: "유저7", kakaoNick: "KK_7", steamTier: 8, kakaoTier: null, registeredAt: 700 },
    { discordId: "a8", discordName: "유저8", kakaoNick: "KK_8", steamTier: null, kakaoTier: null, registeredAt: 800 }, // 배치전(임시 7T)
  ];
  const formed = UM.formTeamsForSession(players8, { platform: "kakao", seed: 1 });
  assert.equal(formed.ok, true);
  // 1팀 팀장은 공식 2T 보유자인 '카배공식', 2팀 팀장은 '무리'
  assert.equal(formed.teams[0].captainName, "카배공식");
  assert.equal(formed.teams[0].teamName, "카배공식팀");
  assert.equal(formed.teams[1].captainName, "무리");
  assert.equal(formed.teams[1].teamName, "무리팀");
  // 배치전 유저8은 7T 목표할당 14 / 기여0 감점 -2
  const rookie = formed.teams.flatMap((t) => t.members).find((m) => m.discordId === "a8");
  assert.equal(rookie.effectiveTier, 7);
  assert.equal(rookie.tierBadge, "배치전(임시 7T)");
  assert.equal(rookie.goalAllotment, 14);
  assert.equal(rookie.deathPenaltyZeroContrib, -2);
});

test("Item #206 감점표 · 이탈/늦부활 -10 · 개인할당 +30% · Part B 문구 금지어 0건 전수 검사", () => {
  assert.equal(DP.contributionZeroDeathPenaltyOf(1), -5);
  assert.equal(DP.contributionZeroDeathPenaltyOf(1.5), -5);
  assert.equal(DP.contributionZeroDeathPenaltyOf(2), -4);
  assert.equal(DP.contributionZeroDeathPenaltyOf(3), -4);
  assert.equal(DP.contributionZeroDeathPenaltyOf(4), -3);
  assert.equal(DP.contributionZeroDeathPenaltyOf(5), -3);
  assert.equal(DP.contributionZeroDeathPenaltyOf(6), -2);
  assert.equal(DP.contributionZeroDeathPenaltyOf(7), -2);
  assert.equal(DP.contributionZeroDeathPenaltyOf(8), -1);
  assert.equal(DP.contributionZeroDeathPenaltyOf(9), -1);
  assert.equal(DP.contributionZeroDeathPenaltyOf(null, { isPlacement: true }), -2);
  assert.equal(DP.personalQuota30Of(2), Math.round(44 * 1.3));

  const leaveScored = DP.scoreMatchItem206({
    members: [{ ign: "P1", kills: 5, damage: 500, dead: false, tier: 2 }],
    winPlace: 1,
    leave: true,
  });
  assert.equal(leaveScored.score, -10);

  const lateReviveScored = DP.scoreMatchItem206({
    members: [{ ign: "P1", kills: 5, damage: 500, dead: false, tier: 2 }],
    winPlace: 1,
    lateRevive: true,
  });
  assert.equal(lateReviveScored.score, -10);

  // Part B 문구 전수 검사: 상금/돈/₩/배당/참가비/0원 0건 & 사용자 UI 영문 steam/kakao 0건
  const sampleSess = {
    kstDate: "2026-12-13",
    platform: "kakao",
    startAt: Date.parse("2026-12-13T20:30:00+09:00"),
    queueCutoffAt: Date.parse("2026-12-13T22:15:00+09:00"),
    endAt: Date.parse("2026-12-13T22:30:00+09:00"),
    format: "4:4",
    formatLabel: "4:4 (2팀전)",
    entries: [{ displayName: "무리", tierBadge: "2T (임시·스팀)" }],
    teams: [
      {
        teamIndex: 1,
        teamName: "무리팀",
        captainName: "무리",
        goalScore: 120,
        voiceRoom: "🔫│킬내기 1️⃣무리팀",
        voiceUrl: "https://discord.com/channels/1404377122914701332/1234567890",
        members: [{ slot: 1, isCaptain: true, displayName: "무리", pubgNick: "GmI_academyMRI", tierBadge: "2T (임시·스팀)", shortBadge: "2T*" }],
      },
    ],
    waitlist: [{ displayName: "대기자", tierBadge: "5T" }],
  };
  const texts = [
    UM.buildNickRequestDm("steam"),
    UM.buildNickRequestDm("kakao"),
    UM.buildNickRegisteredDm({ platform: "kakao", pubgNick: "GmI_academyMRI", slot: "today", tierInfo: { effectiveTier: 2, provisionalSource: "steam", tierBadge: "2T (임시·스팀)" } }),
    UM.buildFreeNickReply({ platform: "kakao", pubgNick: "GmI_academyMRI" }),
    UM.buildRecruitCardPayload(sampleSess, sampleSess).description,
    UM.buildRecruitCardPayload(sampleSess, sampleSess).footer,
    UM.buildFormationCardPayload(sampleSess).summary,
    ...UM.buildFormationMemberDms(sampleSess).map((d) => d.content),
    UM.buildProgressNotification("start", sampleSess).content,
    UM.buildProgressNotification("queue_cutoff", sampleSess).content,
    UM.buildProgressNotification("end", sampleSess).content,
  ];
  for (const txt of texts) {
    assert.equal(/상금|₩|배당|참가비|0원/.test(txt), false, `금지 문구 감지: ${txt}`);
    assert.equal(/\b(steam|kakao)\b/i.test(txt), false, `영문 플랫폼 원문 노출: ${txt}`);
  }
});

// ═══════════════ 9. 보안/정합 회귀 테스트 (1-pass 리뷰 결함 1~3 전수 차단 검증) ═══════════════
test("[회귀 #1 IDOR] POST /api/killrace/auto/cancel: 비관리자가 타인 pubgNick/discordId로 강제 취소 불가 (admin만 허용)", async () => {
  const db = createFakeDb({
    initialRegistry: [
      { discord_id: "victim", discord_name: "피해자", platform: "steam", pubg_name: "Victim_IGN", season: 44 },
      { discord_id: "attacker", discord_name: "공격자", platform: "steam", pubg_name: "Attacker_IGN", season: 44 },
    ],
  });
  const app = createMiniApp();
  const unmanned = UM.createUnmannedKillrace({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "admin-key",
    now: () => Date.parse("2026-12-13T18:00:00+09:00"),
  });
  unmanned.mount(app);

  // 피해자만 참가 신청
  const jv = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "victim", name: "피해자" },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(jv.status, 200);

  // 1) 미참가 공격자가 타인의 pubgNick으로 취소 시도 → 404 (피해자 무사)
  const attackByNick = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: "attacker", name: "공격자" },
    body: { slot: "today", platform: "steam", pubgNick: "Victim_IGN" },
  });
  assert.equal(attackByNick.status, 404);
  assert.equal(attackByNick.body.code, "not_signed_up");

  // 2) 공격자가 타인의 discordId로 취소 시도 → 403 forbidden
  const attackByDc = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: "attacker", name: "공격자" },
    body: { slot: "today", platform: "steam", discordId: "victim" },
  });
  assert.equal(attackByDc.status, 403);
  assert.equal(attackByDc.body.code, "forbidden");

  // 피해자가 여전히 참가 중인지 확인
  const s1 = await app.invoke("GET", "/api/killrace/auto/sessions?slot=today&platform=steam");
  assert.equal(s1.body.sessions[0].entries.length, 1);
  assert.equal(s1.body.sessions[0].entries[0].pubgNick, "Victim_IGN");

  // 3) 공격자도 참가한 뒤 타인 pubgNick을 넘겨 취소 시도 → 본인(Attacker_IGN)만 취소되고 피해자(Victim_IGN) 유지!
  await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "attacker", name: "공격자" },
    body: { slot: "today", platform: "steam" },
  });
  const selfOnly = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: "attacker", name: "공격자" },
    body: { slot: "today", platform: "steam", pubgNick: "Victim_IGN" },
  });
  assert.equal(selfOnly.status, 200);
  assert.equal(selfOnly.body.removed.pubgNick, "Attacker_IGN");
  assert.equal(selfOnly.body.session.entries.length, 1);
  assert.equal(selfOnly.body.session.entries[0].pubgNick, "Victim_IGN");

  // 4) admin은 pubgNick으로 지정 취소 가능
  const adminCancel = await app.invoke("POST", "/api/killrace/auto/cancel", {
    headers: { "x-admin-key": "admin-key" },
    body: { slot: "today", platform: "steam", pubgNick: "Victim_IGN" },
  });
  assert.equal(adminCancel.status, 200);
  assert.equal(adminCancel.body.removed.pubgNick, "Victim_IGN");
  assert.equal(adminCancel.body.session.entries.length, 0);
});

test("[회귀 #2 verifyPubg fail-open & accountId 주입 차단] 404/429 오류 삼킴 금지 · 비관리자 accountId 주입 403", async () => {
  const db = createFakeDb();
  let mode = "404_throw";
  const app = createMiniApp();
  const unmanned = UM.createUnmannedKillrace({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "admin-key",
    findPlayer: async (_plat, nick) => {
      if (mode === "404_throw") {
        throw Object.assign(new Error("PUBG player not found"), { status: 404 });
      }
      if (mode === "429_throw") {
        throw Object.assign(new Error("rate limit exceeded"), { status: 429 });
      }
      if (mode === "ok") {
        return { id: `account.verified_${nick}`, attributes: { name: nick } };
      }
      return null;
    },
  });
  unmanned.mount(app);

  // 1) verifyPubg=true + findPlayer 404 throw → 절대 저장되지 않고 404 반환
  const r404 = await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "u1", name: "유저1" },
    body: { platform: "kakao", pubgNick: "Ghost_Nick", verifyPubg: true },
  });
  assert.equal(r404.status, 404);
  assert.equal(r404.body.code, "pubg_player_not_found");
  assert.equal(db.tables.clan_registry.length, 0);

  // 2) verifyPubg=true + 429 일시 오류 → fail-open 금지, 503 pubg_rate_limited
  mode = "429_throw";
  const r429 = await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "u1", name: "유저1" },
    body: { platform: "kakao", pubgNick: "GmI_academyMRI", verifyPubg: true },
  });
  assert.equal(r429.status, 503);
  assert.equal(r429.body.code, "pubg_rate_limited");
  assert.equal(db.tables.clan_registry.length, 0);

  // 3) 비관리자가 임의 accountId를 body에 주입 시도 → 403 account_id_admin_only 차단
  mode = "ok";
  const rSpoof = await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "u1", name: "유저1" },
    body: { platform: "kakao", pubgNick: "GmI_academyMRI", accountId: "account.stolen_id" },
  });
  assert.equal(rSpoof.status, 403);
  assert.equal(rSpoof.body.code, "account_id_admin_only");
  assert.equal(db.tables.clan_registry.length, 0);

  // 4) 비관리자가 accountId 없이 verifyPubg=true 호출 → 서버 findPlayer 결과로만 account_id 저장
  const rOk = await app.invoke("POST", "/api/killrace/player-accounts", {
    user: { id: "u1", name: "유저1" },
    body: { platform: "kakao", pubgNick: "GmI_academyMRI", verifyPubg: true },
  });
  assert.equal(rOk.status, 200);
  assert.equal(db.tables.clan_registry.length, 1);
  assert.equal(db.tables.clan_registry[0].account_id, "account.verified_GmI_academyMRI");

  // 5) admin은 명시적 accountId 지정 허용
  const rAdmin = await app.invoke("POST", "/api/killrace/player-accounts", {
    headers: { "x-admin-key": "admin-key" },
    body: { discordId: "u2", platform: "steam", pubgNick: "Admin_Set_IGN", accountId: "account.admin_id" },
  });
  assert.equal(rAdmin.status, 200);
  assert.equal(db.tables.clan_registry.find((r) => r.discord_id === "u2").account_id, "account.admin_id");
});

test("[회귀 #3] 우선권 자가부여 차단 · 편성후 대기0 취소 시 유령팀원 제거/8명미만 편성보류 · live/finished/cancelled 상태가드", async () => {
  const reg = [];
  for (let i = 1; i <= 12; i++) {
    reg.push({ discord_id: `m${i}`, discord_name: `선수${i}`, platform: "steam", pubg_name: `IGN_${i}`, season: 44 });
  }
  const db = createFakeDb({ initialRegistry: reg });
  const app = createMiniApp();
  let clock = Date.parse("2026-12-13T18:00:00+09:00");
  const tierByIgn = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`ign_${i + 1}`, { tier: [1, 2, 3, 4, 4, 5, 5, 6, 6, 7, 8, 9][i], games: 10, personalScore: 10 - i * 0.7 }])
  );
  const unmanned = UM.createUnmannedKillrace({
    sbSelect: db.sbSelect,
    sbInsert: db.sbInsert,
    sbPatch: db.sbPatch,
    opsGet: db.opsGet,
    opsSet: db.opsSet,
    userOf: (req) => req.user || null,
    isAdmin: (req) => req.headers["x-admin-key"] === "admin-key",
    lookupSteamTier: async ({ ign }) => (ign ? tierByIgn[ign.toLowerCase()] || null : null),
    now: () => clock,
  });
  unmanned.mount(app);

  // 1) 우선권 자가부여 차단: 비관리자가 today 슬롯에 priorDaySignup/fixedParticipant/nextRoundPriority=true 전송해도 모두 false!
  const jSelf = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "m1", name: "선수1" },
    body: {
      slot: "today",
      platform: "steam",
      priorDaySignup: true,
      fixedParticipant: true,
      nextRoundPriority: true,
      source: "discord",
    },
  });
  assert.equal(jSelf.status, 200);
  assert.equal(jSelf.body.entry.priorDaySignup, false);
  assert.equal(jSelf.body.entry.nextRoundPriority, false);
  assert.equal(jSelf.body.entry.source, "app");

  // tomorrow 슬롯은 서버 측 자동 priorDaySignup=true
  const jTmr = await app.invoke("POST", "/api/killrace/auto/join", {
    user: { id: "m1", name: "선수1" },
    body: { slot: "tomorrow", platform: "steam" },
  });
  assert.equal(jTmr.status, 200);
  assert.equal(jTmr.body.entry.priorDaySignup, true);

  // 2) 12명(4:4:4 3팀 · 대기 식스맨 0명) 편성 후 1팀 팀장 취소 → 유령 팀원 0, 팀장 자동 승격, 목표점수 재계산!
  for (let i = 2; i <= 12; i++) {
    clock += 1000;
    await app.invoke("POST", "/api/killrace/auto/join", {
      user: { id: `m${i}`, name: `선수${i}` },
      body: { slot: "today", platform: "steam" },
    });
  }
  const f12 = await app.invoke("POST", "/api/killrace/auto/form", {
    headers: { "x-admin-key": "admin-key" },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(f12.status, 200);
  assert.equal(f12.body.formation.teams.length, 3);
  assert.equal(f12.body.formation.waitlist.length, 0);
  const t1Cap = f12.body.formation.teams[0].members[0];
  const t1GoalBefore = f12.body.formation.teams[0].goalScore;

  const cCap = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: t1Cap.discordId, name: t1Cap.displayName },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(cCap.status, 200);
  assert.equal(cCap.body.memberRemovedFromTeam, true);
  assert.equal(cCap.body.formationReverted, undefined);
  const allTeamMembersAfter = cCap.body.session.teams.flatMap((t) => t.members);
  assert.equal(allTeamMembersAfter.length, 11);
  assert.equal(allTeamMembersAfter.some((m) => m.pubgNick === t1Cap.pubgNick), false, "유령 팀원이 남아있음");
  const updatedTeamWith3 = cCap.body.session.teams.find((t) => t.members.length === 3);
  assert.ok(updatedTeamWith3);
  assert.notEqual(updatedTeamWith3.captainName, t1Cap.displayName);
  assert.equal(updatedTeamWith3.teamName, `${updatedTeamWith3.captainName}팀`);
  assert.ok(updatedTeamWith3.goalScore < t1GoalBefore);

  // 3) 8명까지 취소 후 1명 더 취소(7명 < 8명) → 편성 보류(status='open', teams=[]) 자동 원복!
  const remainingIds = f12.body.session.entries
    .map((e) => e.discordId)
    .filter((id) => id !== t1Cap.discordId);
  // 현재 11명 → 4명 더 취소하면 7명
  for (let k = 0; k < 3; k++) {
    await app.invoke("POST", "/api/killrace/auto/cancel", {
      user: { id: remainingIds[k], name: `p` },
      body: { slot: "today", platform: "steam" },
    });
  }
  const cDropBelow8 = await app.invoke("POST", "/api/killrace/auto/cancel", {
    user: { id: remainingIds[3], name: `p` },
    body: { slot: "today", platform: "steam" },
  });
  assert.equal(cDropBelow8.status, 200);
  assert.equal(cDropBelow8.body.formationReverted, true);
  assert.equal(cDropBelow8.body.formationRevertedReason, "insufficient_players");
  assert.equal(cDropBelow8.body.session.status, "open");
  assert.equal(cDropBelow8.body.session.teams.length, 0);

  // 4) live / finished / cancelled 상태에서 admin reshuffle & swap 일관 차단 검증
  const rawState = await db.opsGet(UM.UNMANNED_SESSIONS_KEY);
  const key = Object.keys(rawState.byKey)[0];
  for (const [st, expectedCode] of [["live", "session_already_live"], ["finished", "session_finished"], ["cancelled", "session_cancelled"]]) {
    rawState.byKey[key].status = st;
    await db.opsSet(UM.UNMANNED_SESSIONS_KEY, rawState);

    const rResh = await app.invoke("POST", "/api/killrace/auto/admin/reshuffle", {
      headers: { "x-admin-key": "admin-key" },
      body: { sessionKey: key, slot: "today", platform: "steam" },
    });
    assert.equal(rResh.status, 409);
    assert.equal(rResh.body.code, expectedCode);

    const rSwap = await app.invoke("POST", "/api/killrace/auto/admin/swap", {
      headers: { "x-admin-key": "admin-key" },
      body: { sessionKey: key, slot: "today", platform: "steam", playerA: "IGN_1", playerB: "IGN_2" },
    });
    assert.equal(rSwap.status, 409);
    assert.equal(rSwap.body.code, expectedCode);
  }
});


