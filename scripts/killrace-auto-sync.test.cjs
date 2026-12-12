"use strict";
// node --test scripts/killrace-auto-sync.test.cjs — 킬내기 양방향 동기화 어댑터 · rev · bind-thread · 티어 보강 · 비차단 푸시 단위 시험
const test = require("node:test");
const assert = require("node:assert/strict");
const autoMod = require("../killrace-auto.cjs");
const syncMod = require("../killrace-auto-sync.cjs");

function fakeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    status(c) { this.code = c; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    json(o) { this.body = o; return this; },
  };
}

async function flushMicrotasks() {
  await new Promise((r) => setImmediate(r));
}

function makeWorld({
  clanRegistry = [],
  members = {},
  tierTable = {},
  onSessionMutated = null,
  guildId = "1404377122914701332",
  nowMs = Date.parse("2026-12-12T20:00:00+09:00"),
} = {}) {
  const ops = new Map();
  let clock = nowMs;
  let nextEvId = 100;
  const lookupCalls = [];

  const killrace = {
    createEvent: async ({ name, start, end }) => ({ id: nextEvId++, name, start, end }),
    registerTeam: async ({ eventId, teamName, platform, igns }) => ({
      ev: { id: eventId },
      name: teamName,
      platform,
      members: igns.map((ign, i) => ({ slot: i + 1, ign, accountId: `account.${ign}` })),
      inactiveWarnings: [],
    }),
    saveConfig: async (_id, patch) => patch,
    loadConfig: async () => ({}),
    loadTeams: async () => [],
  };

  const api = autoMod.createAuto({
    killrace,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    sbSelect: async (table, q) => {
      if (table === "clan_registry") {
        const mDc = /discord_id=eq\.([^&]+)/.exec(q || "");
        if (mDc) {
          const dc = decodeURIComponent(mDc[1]);
          return clanRegistry.filter((r) => String(r.discord_id) === dc);
        }
        const mIgn = /pubg_name=ilike\.([^&]+)/.exec(q || "");
        if (mIgn) {
          const ign = decodeURIComponent(mIgn[1]).replace(/\\/g, "").toLowerCase();
          return clanRegistry.filter((r) => String(r.pubg_name || "").toLowerCase() === ign);
        }
      }
      return [];
    },
    userOf: (req) => req.user || null,
    memberOf: async (dcId) => members[dcId] || null,
    isHost: (req) => !!(req.headers && req.headers["x-admin-key"] === "host-secret"),
    isOwner: (req) => !!(req.user && req.user.id === "owner_1"),
    lookupTier: async (accountId, pubgName) => {
      lookupCalls.push({ accountId, pubgName });
      if (accountId && Object.prototype.hasOwnProperty.call(tierTable, accountId)) {
        return tierTable[accountId];
      }
      const key = String(pubgName || "").toLowerCase();
      if (key && Object.prototype.hasOwnProperty.call(tierTable, key)) {
        return tierTable[key];
      }
      return { ign: pubgName || null, found: false };
    },
    onSessionMutated,
    guildId,
    now: () => clock,
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  return {
    ops,
    api,
    call,
    lookupCalls,
    advance: (ms) => { clock += ms; },
  };
}

// ═══════════════ 1. rev 단조 증가 + updatedAt ═══════════════

test("rev 단조 증가: open(1) → signup(2,3) → checkin(4) → cancel(5) → launch(6) · updatedAt ISO 갱신", async () => {
  const events = [];
  const w = makeWorld({
    onSessionMutated: async (payload) => { events.push(payload); },
  });
  const hostHdr = { "x-admin-key": "host-secret" };

  // open -> rev = 1
  const rOpen = await w.call(w.api.postOpen, {
    headers: hostHdr,
    body: { sessionId: "sync-rev-1", title: "동기화 테스트" },
  });
  assert.equal(rOpen.code, 200);
  assert.equal(rOpen.body.session.rev, 1);
  assert.match(rOpen.body.session.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  // 멱등 재오픈 -> rev 불변, 중복 이벤트 없음
  w.advance(1000);
  const rIdemp = await w.call(w.api.postOpen, {
    headers: hostHdr,
    body: { sessionId: "sync-rev-1" },
  });
  assert.equal(rIdemp.code, 200);
  assert.equal(rIdemp.body.idempotent, true);
  assert.equal(rIdemp.body.session.rev, 1);

  // signup #1 -> rev = 2
  w.advance(1000);
  const rS1 = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "111111111111111111", discordName: "철수", pubgName: "GmI_One" },
  });
  assert.equal(rS1.code, 200);
  assert.equal(rS1.body.session.rev, 2);

  // signup #2 -> rev = 3
  w.advance(1000);
  const rS2 = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "222222222222222222", discordName: "영희", pubgName: "GmI_Two" },
  });
  assert.equal(rS2.code, 200);
  assert.equal(rS2.body.session.rev, 3);

  // cancel #2 -> rev = 4
  w.advance(1000);
  const rCancel = await w.call(w.api.postCancel, {
    headers: hostHdr,
    body: { discordId: "222222222222222222" },
  });
  assert.equal(rCancel.code, 200);
  assert.equal(rCancel.body.session.rev, 4);

  // checkin #1 -> rev = 5
  w.advance(1000);
  const rCheckin = await w.call(w.api.postCheckin, {
    headers: hostHdr,
    body: { discordId: "111111111111111111" },
  });
  assert.equal(rCheckin.code, 200);
  assert.equal(rCheckin.body.session.rev, 5);

  // launch -> rev = 6
  w.advance(1000);
  const players8 = Array.from({ length: 8 }, (_, i) => ({ pubgName: `GmI_L${i + 1}`, grade: "m" }));
  const rLaunch = await w.call(w.api.postLaunch, {
    headers: hostHdr,
    body: { players: players8 },
  });
  assert.equal(rLaunch.code, 200);
  assert.equal(rLaunch.body.session.rev, 6);

  await flushMicrotasks();
  assert.deepEqual(
    events.map((e) => [e.event, e.rev]),
    [
      ["open", 1],
      ["signup", 2],
      ["signup", 3],
      ["cancel", 4],
      ["checkin", 5],
      ["launch", 6],
    ]
  );
  // rev 는 엄격 단조 증가
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i].rev > events[i - 1].rev);
  }
});

// ═══════════════ 2. postSignup 티어 보강 · discordName 보강 · requireRegistered 403 ═══════════════

test("postSignup: lookupTier 자동 티어 보강 + clan_registry discord_name 보강 + requireRegistered 미등록 403 no_registered_steam", async () => {
  const w = makeWorld({
    clanRegistry: [
      {
        discord_id: "300001",
        discord_name: "등록디코닉",
        pubg_name: "GmI_RegAce",
        account_id: "account.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    ],
    members: {
      "300002": {
        id: 2,
        ign: "GmI_AppMember",
        account_id: "account.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      },
    },
    tierTable: {
      "account.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": { found: true, tier: 1.5, rank: 2, tierIgn: "GmI_RegAce", via: "self" },
      "gmi_appmember": { found: true, tier: 4, rank: 20, tierIgn: "GmI_AppMember", via: "self" },
      "gmi_legacy": { found: true, tier: 6, rank: 50, tierIgn: "GmI_Legacy", via: "self" },
    },
  });
  const hostHdr = { "x-admin-key": "host-secret" };

  await w.call(w.api.postOpen, { headers: hostHdr, body: { sessionId: "sync-tier-1" } });

  // 1) 봇이 pubgName · discordName 없이 discordId만 전송 → clan_registry 자동 조회 + discord_name 보강 + lookupTier(accountId, pubgName) 티어 보강
  const rReg = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "300001" },
  });
  assert.equal(rReg.code, 200);
  assert.equal(rReg.body.entry.pubgName, "GmI_RegAce");
  assert.equal(rReg.body.entry.discordName, "등록디코닉");
  assert.equal(rReg.body.entry.tier, 1.5);
  assert.equal(rReg.body.entry.clanVerified, true);

  // 2) 봇이 pubgName 없이 killrace_members 에만 등록된 유저 신청 → 정상 통과 + 티어 보강
  const rMem = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "300002", discordName: "멤버유저", requireRegistered: true },
  });
  assert.equal(rMem.code, 200);
  assert.equal(rMem.body.entry.pubgName, "GmI_AppMember");
  assert.equal(rMem.body.entry.tier, 4);

  // 3) 봇이 pubgName 없이 미등록 유저 discordId만 보냄 → 403 no_registered_steam
  const rNoReg1 = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "999999", discordName: "미등록봇유저" },
  });
  assert.equal(rNoReg1.code, 403);
  assert.equal(rNoReg1.body.error.code, "no_registered_steam");

  // 4) 봇이 requireRegistered: true + 임의 pubgName 보내도 미등록이면 → 403 no_registered_steam
  const rNoReg2 = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "999998", discordName: "미등록유저2", pubgName: "FakeSteamNick", requireRegistered: true },
  });
  assert.equal(rNoReg2.code, 403);
  assert.equal(rNoReg2.body.error.code, "no_registered_steam");

  // 5) 앱 JWT 유저 미등록 → 403 no_registered_steam
  const rAppNoReg = await w.call(w.api.postSignup, {
    user: { id: "999997", name: "미등록앱유저" },
    body: { pubgName: "Spoofed" },
  });
  assert.equal(rAppNoReg.code, 403);
  assert.equal(rAppNoReg.body.error.code, "no_registered_steam");

  // 6) 기존 세션에 tier가 빠진 레거시 엔트리가 있어도 GET /session 에서 읽기 전용 lookupTier 보강
  const rawCur = w.ops.get(autoMod.AUTO_CURRENT_KEY);
  rawCur.entries.push({
    discordId: "300009",
    discordName: "레거시",
    pubgName: "GmI_Legacy",
    role: "confirmed",
    checkedIn: false,
    registeredAt: Date.now(),
    source: "discord",
    tier: null,
  });
  w.ops.set(autoMod.AUTO_CURRENT_KEY, rawCur);

  const rGet = await w.call(w.api.getSession);
  assert.equal(rGet.code, 200);
  const leg = rGet.body.session.entries.find((e) => e.pubgName === "GmI_Legacy");
  assert.equal(leg.tier, 6);
  // 읽기 전용 확인: ops_state 원본 레거시 엔트리는 변조되지 않음
  assert.equal(
    w.ops.get(autoMod.AUTO_CURRENT_KEY).entries.find((e) => e.pubgName === "GmI_Legacy").tier,
    null
  );
});

// ═══════════════ 3. postCancel 승격 + onSessionMutated 스냅샷 검증 ═══════════════

test("postCancel: sixman_wait → confirmed 자동 승격 + onSessionMutated(event='cancel', promotedDiscordId, 최신 entries)", async () => {
  const pushed = [];
  const w = makeWorld({
    onSessionMutated: async (payload) => {
      pushed.push(payload);
      // 예외를 던져도 API 응답을 절대 깨뜨리지 않아야 함
      if (payload.event === "signup") throw new Error("bot_unreachable");
    },
  });
  const hostHdr = { "x-admin-key": "host-secret" };

  await w.call(w.api.postOpen, { headers: hostHdr, body: { sessionId: "sync-cancel-1" } });

  const s1 = await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "400001", discordName: "확정1", pubgName: "GmI_Conf1", role: "confirmed" },
  });
  assert.equal(s1.code, 200);

  w.advance(1000);
  await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "400002", discordName: "대기1순위", pubgName: "GmI_WaitFirst", role: "sixman_wait" },
  });
  w.advance(1000);
  await w.call(w.api.postSignup, {
    headers: hostHdr,
    body: { discordId: "400003", discordName: "대기2순위", pubgName: "GmI_WaitSecond", role: "sixman_wait" },
  });

  // 확정1 취소 → 대기1순위(400002) 승격
  w.advance(1000);
  const cn = await w.call(w.api.postCancel, {
    headers: hostHdr,
    body: { discordId: "400001" },
  });
  assert.equal(cn.code, 200);
  assert.equal(cn.body.promoted.pubgName, "GmI_WaitFirst");
  assert.equal(cn.body.promoted.role, "confirmed");

  await flushMicrotasks();
  const cancelEvt = pushed.find((e) => e.event === "cancel");
  assert.ok(cancelEvt, "cancel event must be emitted");
  assert.equal(cancelEvt.sessionId, "sync-cancel-1");
  assert.equal(cancelEvt.rev, cn.body.session.rev);
  assert.equal(cancelEvt.actorDiscordId, "400001");
  assert.equal(cancelEvt.promotedDiscordId, "400002");
  assert.equal(cancelEvt.counts.confirmed, 1);
  assert.equal(cancelEvt.counts.sixmanWait, 1);
  // 최신 entries 스냅샷 (400001 제거, 400002 confirmed, 400003 sixman_wait, 봇용 discordId 포함)
  assert.equal(cancelEvt.session.entries.length, 2);
  const promotedInSnap = cancelEvt.session.entries.find((e) => e.discordId === "400002");
  assert.ok(promotedInSnap);
  assert.equal(promotedInSnap.role, "confirmed");
  const stillWait = cancelEvt.session.entries.find((e) => e.discordId === "400003");
  assert.equal(stillWait.role, "sixman_wait");
});

// ═══════════════ 4. POST /api/killrace/auto/bind-thread + sanitizeSession 공개/봇 분리 ═══════════════

test("POST /api/killrace/auto/bind-thread: 인증(403) · snowflake(400) · sessionId 불일치(409) · 정상 바인딩 후 공개/봇 응답 분리", async () => {
  const guildId = "1404377122914701332";
  const forumId = "1550000000000000001";
  const threadId = "1550000000000000002";
  const messageId = "1550000000000000003";
  const w = makeWorld({ guildId });
  const hostHdr = { "x-admin-key": "host-secret" };

  await w.call(w.api.postOpen, { headers: hostHdr, body: { sessionId: "sync-bind-1" } });

  // 1) 인증 실패 -> 403 (무헤더 · 잘못된 키 · 일반 JWT)
  assert.equal((await w.call(w.api.postBindThread, { body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId } })).code, 403);
  assert.equal((await w.call(w.api.postBindThread, { headers: { "x-admin-key": "wrong" }, body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId } })).code, 403);
  assert.equal((await w.call(w.api.postBindThread, { user: { id: "owner_1" }, body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId } })).code, 403);

  // 2) snowflake / sessionId 검증 실패 -> 400
  assert.equal((await w.call(w.api.postBindThread, { headers: hostHdr, body: { sessionId: "", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId } })).code, 400);
  assert.equal((await w.call(w.api.postBindThread, { headers: hostHdr, body: { sessionId: "sync-bind-1", discordForumId: "abc", discordThreadId: threadId, discordMessageId: messageId } })).code, 400);
  assert.equal((await w.call(w.api.postBindThread, { headers: hostHdr, body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: "123", discordMessageId: messageId } })).code, 400);
  assert.equal((await w.call(w.api.postBindThread, { headers: hostHdr, body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: threadId, discordMessageId: "javascript:1" } })).code, 400);

  // 3) sessionId 불일치 -> 409
  const rMismatch = await w.call(w.api.postBindThread, {
    headers: hostHdr,
    body: { sessionId: "other-session-id", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId },
  });
  assert.equal(rMismatch.code, 409);

  // 4) 정상 바인딩 -> 200 + 봇 응답에 원시 ID 3종 + discordThreadUrl 포함
  const rOk = await w.call(w.api.postBindThread, {
    headers: hostHdr,
    body: { sessionId: "sync-bind-1", discordForumId: forumId, discordThreadId: threadId, discordMessageId: messageId },
  });
  assert.equal(rOk.code, 200);
  assert.equal(rOk.body.ok, true);
  assert.equal(rOk.body.session.discordForumId, forumId);
  assert.equal(rOk.body.session.discordThreadId, threadId);
  assert.equal(rOk.body.session.discordMessageId, messageId);
  assert.equal(rOk.body.session.discordThreadUrl, `https://discord.com/channels/${guildId}/${threadId}`);
  assert.equal(rOk.body.session.rev, 2);

  // 5) 공개 GET /session: discordThreadUrl 노출, 원시 내부 ID(discordForumId/discordThreadId/discordMessageId) 미노출
  const pubGet = await w.call(w.api.getSession);
  assert.equal(pubGet.code, 200);
  assert.equal(pubGet.body.session.discordThreadUrl, `https://discord.com/channels/${guildId}/${threadId}`);
  assert.equal(pubGet.body.session.discordForumId, undefined);
  assert.equal(pubGet.body.session.discordThreadId, undefined);
  assert.equal(pubGet.body.session.discordMessageId, undefined);

  // 6) 봇 GET /session (x-admin-key): 원시 내부 ID 3종 + discordThreadUrl 모두 노출
  const botGet = await w.call(w.api.getSession, { headers: hostHdr });
  assert.equal(botGet.code, 200);
  assert.equal(botGet.body.session.discordForumId, forumId);
  assert.equal(botGet.body.session.discordThreadId, threadId);
  assert.equal(botGet.body.session.discordMessageId, messageId);
  assert.equal(botGet.body.session.discordThreadUrl, `https://discord.com/channels/${guildId}/${threadId}`);

  // 7) sanitizeSession(s, false) vs sanitizeSession(s, true) boolean 인자 직접 호환 검증
  const raw = w.ops.get(autoMod.AUTO_CURRENT_KEY);
  const sPub = autoMod.sanitizeSession(raw, false);
  const sBot = autoMod.sanitizeSession(raw, true);
  assert.equal(sPub.discordThreadUrl, `https://discord.com/channels/${guildId}/${threadId}`);
  assert.equal(sPub.discordThreadId, undefined);
  assert.equal(sBot.discordThreadId, threadId);
  assert.equal(sBot.discordForumId, forumId);
  assert.equal(sBot.discordMessageId, messageId);
});

// ═══════════════ 5. killrace-auto-sync.cjs 어댑터 · 타임아웃/네트워크/500 비차단 · 비밀키 미노출 ═══════════════

test("killrace-auto-sync: resolveBotApiBase · isValidSnowflake · buildDiscordThreadUrl · enrichEntryTier", async () => {
  assert.equal(syncMod.DEFAULT_BOT_API_BASE, "https://worker-production-06b8.up.railway.app");
  assert.equal(syncMod.resolveBotApiBase({ GMI_BOT_SYNC_DISABLED: "1" }), null);
  assert.equal(syncMod.resolveBotApiBase({ GMI_BOT_API_BASE: "https://bot.example.com///" }), "https://bot.example.com");
  assert.equal(syncMod.resolveBotApiBase({ NODE_ENV: "test" }), null);
  assert.equal(syncMod.resolveBotApiBase({ NODE_ENV: "production" }), syncMod.DEFAULT_BOT_API_BASE);

  assert.equal(syncMod.isValidSnowflake("1404377122914701332"), true);
  assert.equal(syncMod.isValidSnowflake("12345"), true);
  assert.equal(syncMod.isValidSnowflake("1234"), false);
  assert.equal(syncMod.isValidSnowflake("abc123456"), false);
  assert.equal(syncMod.isValidSnowflake(null), false);
  assert.equal(syncMod.isValidSnowflake(true), false);

  assert.equal(
    syncMod.buildDiscordThreadUrl("1404377122914701332", "1550000000000000002"),
    "https://discord.com/channels/1404377122914701332/1550000000000000002"
  );
  assert.equal(syncMod.buildDiscordThreadUrl("bad", "1550000000000000002"), null);
  assert.equal(syncMod.buildDiscordThreadUrl("1404377122914701332", "bad"), null);

  // enrichEntryTier: 비어 있으면 채움 · 이미 있으면 미호출 · 실패 시 비차단 유지
  let calls = 0;
  const filled = await syncMod.enrichEntryTier({ pubgName: "GmI_A", tier: null }, async () => {
    calls++;
    return { found: true, tier: 2 };
  });
  assert.equal(filled.tier, 2);
  assert.equal(calls, 1);

  const already = await syncMod.enrichEntryTier({ pubgName: "GmI_B", tier: 5 }, async () => {
    calls++;
    return { found: true, tier: 1 };
  });
  assert.equal(already.tier, 5);
  assert.equal(calls, 1);

  const failed = await syncMod.enrichEntryTier({ pubgName: "GmI_C", tier: null }, async () => {
    throw new Error("db_down");
  });
  assert.equal(failed.tier, null);
});

test("notifyBotSync: 정상 200 · 키/베이스 미설정 skip · 3s 타임아웃 · 네트워크 실패 · 500 응답 비차단 + 키 로그 미노출", async () => {
  const SECRET_KEY = "SUPER_SECRET_ADMIN_KEY_9999";

  // 1) 키 또는 baseUrl 비어 있으면 조용히 skipped: true
  const warnings0 = [];
  const log0 = { warn: (m) => warnings0.push(String(m)) };
  assert.deepEqual(
    await syncMod.notifyBotSync({ event: "signup" }, { adminKey: "", botApiBase: "https://bot.test", log: log0 }),
    { skipped: true }
  );
  assert.deepEqual(
    await syncMod.notifyBotSync({ event: "signup" }, { adminKey: SECRET_KEY, botApiBase: null, log: log0 }),
    { skipped: true }
  );
  assert.equal(warnings0.length, 0);

  // 2) 정상 200 호출 계약 검증 (POST /api/killrace/sync + x-admin-key + JSON body)
  const sentReqs = [];
  const okRes = await syncMod.notifyBotSync(
    { event: "signup", sessionId: "s1", rev: 2 },
    {
      adminKey: SECRET_KEY,
      botApiBase: "https://bot.test/",
      fetchImpl: async (url, init) => {
        sentReqs.push({ url, init });
        return { ok: true, status: 200 };
      },
      log: log0,
    }
  );
  assert.equal(okRes.ok, true);
  assert.equal(sentReqs.length, 1);
  assert.equal(sentReqs[0].url, "https://bot.test/api/killrace/sync");
  assert.equal(sentReqs[0].init.method, "POST");
  assert.equal(sentReqs[0].init.headers["x-admin-key"], SECRET_KEY);
  assert.equal(sentReqs[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(sentReqs[0].init.body), { event: "signup", sessionId: "s1", rev: 2 });

  // 3) 500 응답 → 예외 없이 { ok: false, status: 500 } + 경고 1줄 + 비밀키 미노출
  const warnings500 = [];
  const res500 = await syncMod.notifyBotSync(
    { event: "cancel", sessionId: "s1", rev: 3 },
    {
      adminKey: SECRET_KEY,
      botApiBase: "https://bot.test",
      fetchImpl: async () => ({ ok: false, status: 500 }),
      log: { warn: (m) => warnings500.push(String(m)) },
    }
  );
  assert.equal(res500.ok, false);
  assert.equal(res500.status, 500);
  assert.equal(warnings500.length, 1);
  assert.doesNotMatch(warnings500[0], new RegExp(SECRET_KEY));

  // 4) 네트워크 실패 (에러 메시지에 비밀키가 섞여도 마스킹) → 예외 없이 비차단 + 키 미노출
  const warningsNet = [];
  const resNet = await syncMod.notifyBotSync(
    { event: "checkin", sessionId: "s1", rev: 4 },
    {
      adminKey: SECRET_KEY,
      botApiBase: "https://bot.test",
      fetchImpl: async () => { throw new Error(`connect ECONNREFUSED key=${SECRET_KEY}`); },
      log: { warn: (m) => warningsNet.push(String(m)) },
    }
  );
  assert.equal(resNet.ok, false);
  assert.equal(warningsNet.length, 1);
  assert.doesNotMatch(warningsNet[0], new RegExp(SECRET_KEY));

  // 5) 타임아웃 (AbortController) → 예외 없이 비차단 + 키 미노출
  const warningsTo = [];
  const resTo = await syncMod.notifyBotSync(
    { event: "open", sessionId: "s1", rev: 1 },
    {
      adminKey: SECRET_KEY,
      botApiBase: "https://bot.test",
      timeoutMs: 30,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
      log: { warn: (m) => warningsTo.push(String(m)) },
    }
  );
  assert.equal(resTo.ok, false);
  assert.equal(warningsTo.length, 1);
  assert.match(warningsTo[0], /timeout/);
  assert.doesNotMatch(warningsTo[0], new RegExp(SECRET_KEY));
});
