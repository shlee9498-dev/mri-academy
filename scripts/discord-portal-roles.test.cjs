"use strict";
// node --test scripts/discord-portal-roles.test.cjs
// 1) MRI ACADEMY 디코 역할(상담 · 레슨생 · 수강생 · 이무리) 기반 수강생 앱 로그인·입장 확장
// 2) 결제 완료 시(입금 자동 반영 · 결제 승인 · 토스 확정) 상품별 반 역할 + 「수강생」 역할 멱등 자동 부여
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret-roles";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret-roles";

const mod = require("../discord-portal-roles.cjs");
const tossConfirm = require("../toss-confirm.cjs");
const bankMatchMod = require("../bank-match.cjs");

function fakeCollection(items = []) {
  const map = new Map(items.map((x) => [String(x.id), x]));
  map.find = (fn) => { for (const v of map.values()) if (fn(v)) return v; return undefined; };
  return map;
}

function makeFakeGuild({ roles = [], members = [], createError = null, addError = null } = {}) {
  let seq = 900;
  const roleMap = fakeCollection(roles);
  const memberMap = fakeCollection(members.map((m) => {
    const rMap = fakeCollection(m.roles || []);
    return {
      id: String(m.id),
      user: { bot: !!m.bot, username: m.username || `u_${m.id}`, tag: m.tag || `u_${m.id}#0001` },
      roles: {
        cache: rMap,
        add: async (role) => {
          if (addError) throw addError;
          addCalls.push({ memberId: String(m.id), roleId: String(role.id), roleName: role.name });
          rMap.set(String(role.id), role);
        },
      },
    };
  }));
  const createdRoles = [];
  const addCalls = [];
  let fetchMemberCalls = 0;
  let fetchRolesCalls = 0;
  const guild = {
    id: "guild_mri",
    roles: {
      cache: roleMap,
      fetch: async () => { fetchRolesCalls++; return roleMap; },
      create: async ({ name }) => {
        if (createError) throw createError;
        const r = { id: String(++seq), name };
        roleMap.set(r.id, r);
        createdRoles.push(r);
        return r;
      },
    },
    members: {
      cache: memberMap,
      fetch: async (id) => {
        fetchMemberCalls++;
        const m = memberMap.get(String(id));
        if (!m) { const e = new Error("Unknown Member"); e.code = 10007; throw e; }
        return m;
      },
    },
  };
  const client = {
    guilds: {
      cache: fakeCollection([guild]),
      fetch: async (gid) => (gid === guild.id ? guild : null),
    },
  };
  return { client, guild, roleMap, memberMap, createdRoles, addCalls, getFetchMemberCalls: () => fetchMemberCalls, getFetchRolesCalls: () => fetchRolesCalls };
}

const silent = { log() {}, warn() {}, error() {} };

// ════════════════ 1. 순수 함수 검증 ════════════════
test("isPortalEntryRole — 상담 · 레슨생 · 수강생 · 이무리(및 담당:무리/ROLE_LESSON_ID)만 허용", () => {
  for (const name of ["상담", " 레슨생 ", "수강생", "이무리", "담당강사:이무리", "담당강사:무리", "이무리 직강"]) {
    assert.equal(mod.isPortalEntryRole({ id: "1", name }), true, name);
  }
  assert.equal(mod.isPortalEntryRole({ id: "777", name: "커스텀레슨" }, { ROLE_LESSON_ID: "777" }), true);
  for (const bad of [null, {}, { id: "2", name: "" }, { id: "3", name: "@everyone" }, { id: "4", name: "방문자" }, { id: "5", name: "일반회원" }]) {
    assert.equal(mod.isPortalEntryRole(bad, {}), false);
  }
});

test("rolesForPayment — 상품별 반 역할 + 수강생 역할 매핑 · 레벨테스트/상담은 제외", () => {
  assert.deepEqual(mod.rolesForPayment({ productKey: "beginner", productLabel: "배린이반 1달" }), ["수강생", "배린이반"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "weekend", productLabel: "주말 자유반 (월)" }), ["수강생", "주말 자유반"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "weekendDirect", productLabel: "주말 자유반 직강생가 (월)" }), ["수강생", "주말 자유반"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "weekendTrial", productLabel: "주말 자유반 체험 (1일)" }), ["수강생", "주말 자유반"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "combo", productLabel: "통합반 (지정 8회 + 주말 자유반 4주)" }), ["수강생", "통합반", "주말 자유반"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "directSmall", productLabel: "이무리 직강 8시간", kind: "강의" }), ["수강생", "이무리 직강"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "direct8", productLabel: "이무리 직강 24시간", kind: "강의" }), ["수강생", "이무리 직강"]);
  assert.deepEqual(mod.rolesForPayment({ kind: "강의", memo: "이무리 직강 초급반" }), ["수강생", "초급반"]);
  assert.deepEqual(mod.rolesForPayment({ kind: "판수", productKey: "lesson10" }), ["수강생", "레슨생"]);
  assert.deepEqual(mod.rolesForPayment({ kind: "세트", memo: "세트 등록" }), ["수강생", "레슨생", "이무리 직강"]);
  assert.deepEqual(mod.rolesForPayment({ productKey: "levelTest", productLabel: "1:1 정밀 레벨 테스트 (단품)", kind: "상담" }), []);
  assert.deepEqual(mod.rolesForPayment({ kind: "상담", memo: "레벨테스트" }), []);
  assert.deepEqual(mod.rolesForPayment({ amount: 99000 }), []);
});

// ════════════════ 2. createPortalRoleGate 검증 ════════════════
test("createPortalRoleGate — 허용 역할 보유 여부 판정 · 30초 캐시 · 캐시 무효화 · 봇 미기동 시 안전 false", async () => {
  let clock = 1_000_000;
  const fg = makeFakeGuild({
    roles: [{ id: "r1", name: "상담" }, { id: "r2", name: "일반" }],
    members: [
      { id: "u_ok", roles: [{ id: "r1", name: "상담" }] },
      { id: "u_no", roles: [{ id: "r2", name: "일반" }] },
    ],
  });
  const gate = mod.createPortalRoleGate({ getClient: () => fg.client, guildId: "guild_mri", now: () => clock, log: silent });
  assert.equal(await gate.hasPortalRole("u_ok"), true);
  assert.equal(await gate.hasPortalRole("u_no"), false);
  assert.equal(await gate.hasPortalRole("u_absent"), false);

  // 역할 제거 직후 30초 이내엔 캐시 유지 → clearCache 또는 30초 경과 시 즉시 반영
  fg.memberMap.get("u_ok").roles.cache.delete("r1");
  assert.equal(await gate.hasPortalRole("u_ok"), true);
  gate.clearCache("u_ok");
  assert.equal(await gate.hasPortalRole("u_ok"), false);

  // 봇 미기동
  const offGate = mod.createPortalRoleGate({ getClient: () => null, guildId: "guild_mri", log: silent });
  assert.equal(await offGate.hasPortalRole("u_ok"), false);
});

// ════════════════ 3. createPaymentRoleGranter 멱등 · 생성 · 실패 격리 ════════════════
test("createPaymentRoleGranter — 역할 자동 생성 + 멱등 부여 + 동시성 중복 생성 방지 + 실패 격리", async () => {
  const fg = makeFakeGuild({
    roles: [{ id: "r_stu", name: "수강생" }],
    members: [{ id: "d_100", username: "buyer_one", roles: [] }],
  });
  const cleared = [];
  const granter = mod.createPaymentRoleGranter({
    getClient: () => fg.client,
    guildId: "guild_mri",
    sbSelect: async (t, q) => {
      if (t === "students" && q.includes("id=eq.10")) return [{ discord_id: "d_100" }];
      if (t === "consults" && q.includes("id=eq.55")) return [{ student_id: null, discord_handle: "@Buyer_One" }];
      return [];
    },
    onGranted: (did) => cleared.push(did),
    log: silent,
  });

  // 1) 배린이반 역할이 서버에 없어도 안전하게 생성 후 「수강생」 + 「배린이반」 부여
  const r1 = await granter.grantForPayment({ studentId: 10, productKey: "beginner", productLabel: "배린이반 1달" });
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.created, ["배린이반"]);
  assert.deepEqual(r1.granted, ["수강생", "배린이반"]);
  assert.deepEqual(r1.alreadyHad, []);
  assert.deepEqual(cleared, ["d_100"]);

  // 2) 같은 결제/재시도 시 멱등 — roles.add 재호출 없음
  const callsBefore = fg.addCalls.length;
  const r2 = await granter.grantForPayment({ studentId: 10, productKey: "beginner", productLabel: "배린이반 1달" });
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.granted, []);
  assert.deepEqual(r2.alreadyHad, ["수강생", "배린이반"]);
  assert.equal(fg.addCalls.length, callsBefore);

  // 3) 동시 통합반 결제 — 없는 역할(통합반 · 주말 자유반)이 중복 생성되지 않는다
  const [c1, c2] = await Promise.all([
    granter.grantForPayment({ consultNo: 55, productKey: "combo", productLabel: "통합반" }),
    granter.grantForPayment({ consultNo: 55, productKey: "combo", productLabel: "통합반" }),
  ]);
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.deepEqual(fg.createdRoles.map((r) => r.name).filter((n) => n === "통합반"), ["통합반"]);
  assert.deepEqual(fg.createdRoles.map((r) => r.name).filter((n) => n === "주말 자유반"), ["주말 자유반"]);

  // 4) Discord 권한 오류(50013)가 발생해도 예외를 던지지 않고 격리 반환
  const fgErr = makeFakeGuild({
    roles: [{ id: "r_stu", name: "수강생" }],
    members: [{ id: "d_200", roles: [] }],
    createError: Object.assign(new Error("Missing Permissions"), { code: 50013 }),
    addError: Object.assign(new Error("Missing Permissions"), { code: 50013 }),
  });
  const errGranter = mod.createPaymentRoleGranter({
    getClient: () => fgErr.client, guildId: "guild_mri", log: silent,
  });
  const failRes = await errGranter.grantForPayment({ discordId: "d_200", productKey: "weekend", productLabel: "주말 자유반" });
  assert.equal(failRes.ok, false);
  assert.deepEqual(failRes.failed, ["수강생", "주말 자유반"]);
});

// ════════════════ 4. 수강생 앱 인증/입장 게이트 통합 테스트 ════════════════
test("student-portal + booking-api — 상담/레슨생/수강생/이무리 역할자는 미등록·prospect여도 입장 가능 · 기존 보안 유지", async () => {
  const db = {
    students: [
      { id: 1, name: "기존수강생", status: "active", discord_id: "d_active", trainer_id: 4, carry_games: 0, pubg_name: "p1" },
      { id: 2, name: "예비상담자", status: "prospect", discord_id: "d_prospect_role", trainer_id: null, carry_games: 0, pubg_name: null },
      { id: 3, name: "역할없는예비", status: "prospect", discord_id: "d_prospect_none", trainer_id: null, carry_games: 0, pubg_name: null },
      { id: 4, name: "중복A", status: "active", discord_id: "d_dup", trainer_id: 4, carry_games: 0 },
      { id: 5, name: "중복B", status: "active", discord_id: "d_dup", trainer_id: 4, carry_games: 0 },
    ],
    staff: [{ id: 4, name: "이무리", role: "owner", active: true }],
    lesson_enrollments: [], lesson_sessions: [], slot_bookings: [], trainer_slots: [],
    courses: [], course_sessions: [], course_attendance: [], payment_requests: [],
    lesson_session_titles: [], lesson_journals: [], journal_feedback: [],
  };
  const roleAllowedSet = new Set(["d_role_only", "d_prospect_role"]);
  let roleChecks = 0;

  const sbSelect = async (t, q) => {
    const rows = db[t] || [];
    const mId = /id=eq\.(\d+)/.exec(q);
    const mDid = /discord_id=eq\.([^&]+)/.exec(q);
    return rows.filter((r) => {
      if (mId && Number(r.id) !== Number(mId[1])) return false;
      if (mDid && String(r.discord_id || "") !== decodeURIComponent(mDid[1])) return false;
      return true;
    });
  };
  const origFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url) === "https://discord.com/api/users/@me") {
      const tok = String(opts?.headers?.Authorization || "").replace(/^Bearer /, "");
      if (!tok || tok === "bad") return { ok: false, status: 401, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ id: tok, username: tok }) };
    }
    return origFetch(url, opts);
  };

  const app = express();
  app.use(express.json());
  const deps = {
    sbSelect, sbInsert: async () => ({ id: 1 }), sbPatch: async () => [], sbUpsert: async (_t, r) => r,
    sbDelete: async () => [], sbRpc: async () => null, limit: () => (_q, _s, n) => n(),
    getUser: () => null, discordDM: async () => true,
    hasPortalRole: async (did) => { roleChecks++; return roleAllowedSet.has(did); },
  };
  const portal = require("../student-portal.cjs")(app, deps);
  const trainer = require("../trainer-portal.cjs")(app, { ...deps, portal });
  require("../booking-api.cjs")(app, { ...deps, portal, trainer });

  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}/api/student-portal`;
  await new Promise((r) => setTimeout(r, 20));

  const call = async (p, { method = "GET", discordToken, sid, body } = {}) => {
    const r = await origFetch(`${base}${p}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-portal-secret": process.env.RAILWAY_PORTAL_SHARED_SECRET,
        ...(discordToken ? { "x-discord-token": discordToken } : {}),
        ...(sid ? { "x-portal-session": sid } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };

  try {
    // 1) 기존 active 수강생 — 역할 조회 없이 기존 흐름대로 로그인
    const rAct = await call("/exchange", { method: "POST", discordToken: "d_active" });
    assert.equal(rAct.status, 200);
    assert.ok(rAct.json.sid);
    assert.equal(roleChecks, 0, "기존 수강생은 디코 역할 조회를 타지 않는다");

    // 2) 미등록 + 허용 역할 없음 → 403 account_link_pending
    const rNo = await call("/exchange", { method: "POST", discordToken: "d_stranger" });
    assert.deepEqual([rNo.status, rNo.json.error.code], [403, "account_link_pending"]);

    // 3) 미등록 + 허용 역할(상담/레슨생/수강생/이무리) 있음 → 200 로그인 성공 + 읽기 라우트 전부 200 + 쓰기는 403 차단
    const rRole = await call("/exchange", { method: "POST", discordToken: "d_role_only" });
    assert.equal(rRole.status, 200);
    const sid = rRole.json.sid;
    assert.equal((await call("/summary", { sid })).status, 200);
    assert.deepEqual((await call("/sessions", { sid })).json, { sessions: [], courseSessions: [] });
    assert.deepEqual((await call("/games-ledger", { sid })).json, { remaining: 0, mismatch: false, trainers: [], rows: [] });
    assert.deepEqual((await call("/payment-requests", { sid })).json, { requests: [] });
    assert.equal((await call("/pay-info", { sid })).status, 200);
    assert.equal((await call("/availability", { sid })).status, 200);
    // DB 미연결 역할 전용 세션은 결제신청/예약 쓰기 불가(보안)
    assert.equal((await call("/payment-requests", { method: "POST", sid, body: { productKey: "lesson10", depositorName: "가" } })).status, 403);
    assert.equal((await call("/bookings", { method: "POST", sid, body: { slotId: portal.opaqueId("slot", 1) } })).status, 403);

    // 역할 회수 시 즉시 401 session_expired
    roleAllowedSet.delete("d_role_only");
    assert.deepEqual([(await call("/summary", { sid })).status, (await call("/availability", { sid })).status], [401, 401]);

    // 4) prospect + 역할 없음 → 403 application_pending / prospect + 역할 있음 → 200 로그인
    assert.deepEqual([(await call("/exchange", { method: "POST", discordToken: "d_prospect_none" })).status, (await call("/exchange", { method: "POST", discordToken: "d_prospect_none" })).json.error.code], [403, "application_pending"]);
    const rPros = await call("/exchange", { method: "POST", discordToken: "d_prospect_role" });
    assert.equal(rPros.status, 200);
    assert.equal((await call("/summary", { sid: rPros.json.sid })).status, 200);

    // 5) 중복 discord_id(2건 이상)는 역할 여부와 무관하게 차단 유지
    roleAllowedSet.add("d_dup");
    assert.deepEqual([(await call("/exchange", { method: "POST", discordToken: "d_dup" })).status, (await call("/exchange", { method: "POST", discordToken: "d_dup" })).json.error.code], [403, "account_link_pending"]);
  } finally {
    global.fetch = origFetch;
    server.close();
  }
});

// ════════════════ 5. 토스 결제 확정 & 통장 입금 자동 반영 연동 격리 테스트 ════════════════
test("toss-confirm — 라이브 결제 확정 시 비동기 역할 부여 호출(실패해도 200 유지) · 테스트 키는 미호출", async () => {
  const calls = [];
  const make = (secret, onConfirmed) => tossConfirm.createTossConfirm({
    env: () => ({ TOSS_SECRET_KEY: secret, SUPABASE_URL: "http://fake.test" }),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ orderId: "MRI-A77-Pweekend-1-abcdef", orderName: "주말 자유반 (월)", totalAmount: 199000, method: "카드", approvedAt: "2027-01-02T01:00:00+09:00" }) }),
    sbPatch: async () => [{ id: 77 }],
    sbSelect: async () => [],
    onConfirmed,
    log: silent,
  });
  const invoke = async (handler) => {
    const res = { code: 200, status(c) { res.code = c; return res; }, json(b) { res.body = b; return res; } };
    await handler({ body: { paymentKey: "pk_123456", orderId: "MRI-A77-Pweekend-1-abcdef", amount: 199000 } }, res);
    return res;
  };

  // 라이브 키 — onConfirmed 가 실패(reject)해도 결제 응답은 200 ok
  const live = make("live_gsk_secret", async (info) => { calls.push(info); throw new Error("discord down"); });
  const rLive = await invoke(live);
  await new Promise((r) => setImmediate(r));
  assert.equal(rLive.code, 200);
  assert.equal(rLive.body.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].productKey, calls[0].consultNo, calls[0].amount], ["weekend", 77, 199000]);

  // 테스트 키 — onConfirmed 미호출
  const testOnly = make("test_gsk_secret", async (info) => { calls.push(info); });
  const rTest = await invoke(testOnly);
  await new Promise((r) => setImmediate(r));
  assert.equal(rTest.code, 200);
  assert.equal(calls.length, 1);
});

test("bank-match afterApprove — 상품 키·라벨·금액을 전달하고 역할 부여가 실패해도 입금 반영은 성공", async () => {
  const seen = [];
  const db = {
    students: [{ id: 21, name: "홍길동", status: "active", trainer_id: 4, discord_id: "d_21", merged_into: null }],
    staff: [{ id: 4, name: "이무리", role: "owner", active: true }],
    bank_alerts: [{ id: 501, account_key: "toss", direction: "in", parse_status: "ok", amount: 99000, counterparty: "홍길동", received_at: new Date().toISOString(), posted_at: new Date().toISOString(), occurred_at: new Date().toISOString(), match_kind: null, match_ref: null, match_status: "none" }],
    payment_requests: [], lesson_enrollments: [], lesson_sessions: [], consults: [], intake_applications: [],
  };
  let idSeq = 800;
  const matcher = bankMatchMod.createBankMatch({
    sbSelect: async (t, q) => {
      const rows = db[t] || [];
      const m = /id=eq\.(\d+)/.exec(q);
      return m ? rows.filter((r) => Number(r.id) === Number(m[1])) : rows;
    },
    sbInsert: async (t, r) => { const row = { id: ++idSeq, ...r }; (db[t] = db[t] || []).push(row); return row; },
    sbPatch: async (t, q, p) => {
      const rows = (db[t] || []).filter((r) => { const m = /id=eq\.(\d+)/.exec(q); return !m || Number(r.id) === Number(m[1]); });
      rows.forEach((r) => Object.assign(r, p));
      return rows;
    },
    products: async () => [{ key: "beginner", label: "배린이반 1달", amount: 99000, kind: "기타", games: 0 }],
    levelTestFee: async () => 20000,
    lowRemaining: async () => [],
    autoKnown: () => false,
    autoExclude: () => [],
    notifyOwner: async () => true,
    afterApprove: async (info) => { seen.push(info); throw new Error("discord role error"); },
    log: silent,
  });

  const out = await matcher.onButton({ customId: "bankok:501:21:beginner", userId: "owner1", ownerId: "owner1" });
  assert.match(out.content, /반영했어요/);
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].studentId, seen[0].productKey, seen[0].productLabel, seen[0].amount], [21, "beginner", "배린이반 1달", 99000]);
  assert.deepEqual(mod.rolesForPayment(seen[0]), ["수강생", "배린이반"]);
});
