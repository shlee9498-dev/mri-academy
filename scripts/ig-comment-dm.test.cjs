// node --test scripts/ig-comment-dm.test.cjs — Meta 공식 Instagram 댓글→팔로우 확인→개인 DM + 3분기 트리아지 테스트 (Item #724 v2)
//   외부 의존성 0 (Node 내장 테스트 러너 전용 · 가짜 라우터 + 가짜 ops_state/fetch).
//   픽스처는 전부 가짜 데이터(실제 토큰 · 시크릿 · 개인정보 없음).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const mod = require("../lib/ig-comment-dm.cjs");
const {
  ENDPOINT,
  STATUS_ENDPOINT,
  STATE_KEY,
  POSTBACK_PREFIX,
  RECENT_MAX,
  PUBLIC_REPLY_VARIANTS,
  VIP_PUBLIC_REPLY,
  FOLLOW_CHECK_BUTTON_TITLE,
  STAGE1_PRIVATE_REPLY_TEXT,
  FOLLOW_NUDGE_TEXT,
  KEYWORD_FLOWS,
  FLOW_BY_SLUG,
  TRIAGE_FLOWS,
  TRIAGE_QUICK_REPLIES,
  computeSignature,
  verifySignature,
  matchKeywordFlow,
  parseVerifyFollowPayload,
  parseTriagePayload,
  pickPublicReply,
  mountIgCommentDm,
} = mod;

const NOW = Date.parse("2026-12-23T19:00:00+09:00");
const APP_SECRET = "fake-ig-app-secret-0123456789abcdef";
const VERIFY_TOKEN = "fake-ig-verify-token-9876543210";
const ACCESS_TOKEN = "fake-ig-access-token-do-not-leak";
const OWNER_KEY = "fake-owner-admin-key-0123456789";
const IG_ACCOUNT_ID = "17841400000000001";
const REFERRAL_RE = /친구|지인|추천인|무료 혜택/;

function createFakeApp() {
  const routes = new Map();
  const register = (method) => (routePath, ...handlers) => {
    routes.set(`${method} ${routePath}`, handlers);
  };
  const app = {
    get: register("GET"),
    post: register("POST"),
  };

  async function invoke(method, routePath, { headers = {}, query = {}, body = undefined, rawBody = undefined } = {}) {
    const handlers = routes.get(`${method} ${routePath}`);
    assert.ok(handlers, `route not registered: ${method} ${routePath}`);
    const lowerHeaders = {};
    for (const [k, v] of Object.entries(headers)) lowerHeaders[k.toLowerCase()] = v;
    const req = { method, path: routePath, headers: lowerHeaders, query, body, rawBody };
    const resHeaders = {};
    const res = {
      statusCode: 200,
      body: null,
      text: null,
      headers: resHeaders,
      headersSent: false,
      setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
      type(v) { resHeaders["content-type"] = v; return this; },
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; this.headersSent = true; return this; },
      send(data) { this.text = data; this.headersSent = true; return this; },
      end(data) { this.text = data; this.headersSent = true; return this; },
    };
    let idx = 0;
    const runNext = async () => {
      if (idx >= handlers.length || res.headersSent) return;
      const fn = handlers[idx++];
      let calledNext = false;
      const next = () => { calledNext = true; };
      const ret = fn(req, res, next);
      if (ret && typeof ret.then === "function") await ret;
      if (calledNext && !res.headersSent) await runNext();
    };
    await runNext();
    return res;
  }

  return { app, invoke };
}

function createHarness({
  env = {},
  opsState = {},
  fetchImpl = null,
  dbReady = true,
  nowStart = NOW,
  random = () => 0.1,
  getUser = () => null,
  reqOwner = () => null,
} = {}) {
  let currentNow = nowStart;
  const logs = { log: [], warn: [], error: [] };
  const fetchCalls = [];
  const stateWrites = [];

  const log = {
    log: (...a) => logs.log.push(a.join(" ")),
    warn: (...a) => logs.warn.push(a.join(" ")),
    error: (...a) => logs.error.push(a.join(" ")),
  };

  const stateGet = async (key) => opsState[key] || null;
  const stateSet = async (key, value) => {
    opsState[key] = value;
    stateWrites.push({ key, value });
  };

  const fetch = async (url, opts) => {
    const parsedBody = opts && opts.body ? JSON.parse(opts.body) : null;
    fetchCalls.push({ url, method: opts && opts.method, headers: opts && opts.headers, body: parsedBody });
    if (fetchImpl) return fetchImpl(url, opts, parsedBody);
    return { ok: true, status: 200, json: async () => ({ id: "ok" }) };
  };

  const fakeApp = createFakeApp();
  const instance = mountIgCommentDm(fakeApp.app, {
    isDbReady: () => dbReady,
    stateGet,
    stateSet,
    fetch,
    env: () => ({ OWNER_API_KEY: OWNER_KEY, ...env }),
    now: () => currentNow,
    random,
    log,
    getUser,
    reqOwner,
  });

  async function postSigned(payloadObj, { secret = APP_SECRET, signatureOverride = undefined, useRawBodyProp = false } = {}) {
    const rawBuf = Buffer.from(JSON.stringify(payloadObj), "utf8");
    const sig = signatureOverride !== undefined ? signatureOverride : computeSignature(rawBuf, secret);
    const headers = sig ? { "x-hub-signature-256": sig, "content-type": "application/json" } : { "content-type": "application/json" };
    return fakeApp.invoke("POST", ENDPOINT, {
      headers,
      body: useRawBodyProp ? payloadObj : rawBuf,
      rawBody: useRawBodyProp ? rawBuf : undefined,
    });
  }

  return {
    ...fakeApp,
    instance,
    logs,
    fetchCalls,
    stateWrites,
    opsState,
    postSigned,
    advanceMs(ms) { currentNow += ms; },
  };
}

function makeCommentWebhook({ commentId = "17890001", fromId = "17841499999", text = "진단", mediaId = "17895001", entryId = IG_ACCOUNT_ID } = {}) {
  return {
    object: "instagram",
    entry: [{
      id: entryId,
      time: Math.floor(NOW / 1000),
      changes: [{
        field: "comments",
        value: {
          id: commentId,
          text,
          from: { id: fromId, username: "test_viewer" },
          media: { id: mediaId },
        },
      }],
    }],
  };
}

function makePostbackWebhook({ senderId = "17841499999", payload = `${POSTBACK_PREFIX}scan`, entryId = IG_ACCOUNT_ID } = {}) {
  return {
    object: "instagram",
    entry: [{
      id: entryId,
      time: Math.floor(NOW / 1000),
      messaging: [{
        sender: { id: senderId },
        recipient: { id: entryId },
        timestamp: Math.floor(NOW / 1000),
        postback: { title: FOLLOW_CHECK_BUTTON_TITLE, payload },
      }],
    }],
  };
}

function makeQuickReplyWebhook({ senderId = "17841499999", payload = `${POSTBACK_PREFIX}scan`, entryId = IG_ACCOUNT_ID } = {}) {
  return {
    object: "instagram",
    entry: [{
      id: entryId,
      time: Math.floor(NOW / 1000),
      messaging: [{
        sender: { id: senderId },
        recipient: { id: entryId },
        timestamp: Math.floor(NOW / 1000),
        message: {
          mid: "m_test_qr_1",
          text: FOLLOW_CHECK_BUTTON_TITLE,
          quick_reply: { payload },
        },
      }],
    }],
  };
}

// ═══════════════ 1. GET /api/webhooks/instagram 구독 검증 ═══════════════

test("GET /api/webhooks/instagram: 정상 subscribe 200 challenge, 토큰 불일치/모드 오류 403, 미설정 503", async () => {
  // 1) 미설정 -> fail-closed 503
  const unconfigured = createHarness({ env: {} });
  const r503 = await unconfigured.invoke("GET", ENDPOINT, {
    query: { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1158201444" },
  });
  assert.equal(r503.statusCode, 503);
  assert.deepEqual(r503.body, { ok: false, error: "not_configured" });

  // 2) 정상 설정 -> 200 text/plain raw challenge
  const h = createHarness({ env: { IG_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN } });
  const r200 = await h.invoke("GET", ENDPOINT, {
    query: { "hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1158201444" },
  });
  assert.equal(r200.statusCode, 200);
  assert.equal(r200.text, "1158201444");
  assert.match(r200.headers["content-type"], /^text\/plain/);

  // 3) 토큰 불일치 -> 403
  const rBadTok = await h.invoke("GET", ENDPOINT, {
    query: { "hub.mode": "subscribe", "hub.verify_token": "wrong-token", "hub.challenge": "1158201444" },
  });
  assert.equal(rBadTok.statusCode, 403);
  assert.deepEqual(rBadTok.body, { ok: false, error: "forbidden" });

  // 4) hub.mode !== subscribe -> 403
  const rBadMode = await h.invoke("GET", ENDPOINT, {
    query: { "hub.mode": "unsubscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "1158201444" },
  });
  assert.equal(rBadMode.statusCode, 403);
  assert.deepEqual(rBadMode.body, { ok: false, error: "forbidden" });
});

// ═══════════════ 2. POST /api/webhooks/instagram 원본 바이트 HMAC-SHA256 서명 검증 ═══════════════

test("POST /api/webhooks/instagram: 유효 서명 200, 누락/위조 서명 403, IG_APP_SECRET 미설정 503", async () => {
  // 1) 미설정 -> 503
  const unconfigured = createHarness({ env: {} });
  const r503 = await unconfigured.postSigned(makeCommentWebhook());
  assert.equal(r503.statusCode, 503);
  assert.deepEqual(r503.body, { ok: false, error: "not_configured" });

  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
  });

  // 2) 서명 누락 -> 403 + 외부 호출 0건
  const rNoSig = await h.postSigned(makeCommentWebhook(), { signatureOverride: "" });
  assert.equal(rNoSig.statusCode, 403);
  assert.deepEqual(rNoSig.body, { ok: false, error: "invalid_signature" });

  // 3) 위조 서명 -> 403 + 외부 호출 0건
  const rBadSig = await h.postSigned(makeCommentWebhook(), { signatureOverride: "sha256=" + "a".repeat(64) });
  assert.equal(rBadSig.statusCode, 403);
  assert.deepEqual(rBadSig.body, { ok: false, error: "invalid_signature" });

  // 4) rawBody 없이 이미 파싱된 객체만 들어온 경우 fail-closed 403
  const parsedOnly = await h.invoke("POST", ENDPOINT, {
    headers: { "x-hub-signature-256": computeSignature(JSON.stringify(makeCommentWebhook()), APP_SECRET) },
    body: makeCommentWebhook(),
  });
  assert.equal(parsedOnly.statusCode, 403);
  assert.equal(h.fetchCalls.length, 0);

  // 5) 원본 바이트(Buffer) 유효 서명 -> 200
  const rOk = await h.postSigned(makeCommentWebhook({ commentId: "c_sig_ok", fromId: "u_sig_ok", text: "진단" }));
  assert.equal(rOk.statusCode, 200);
  assert.equal(rOk.body.ok, true);
  assert.equal(rOk.body.processed, 1);

  // 6) req.rawBody(express.json verify 콜백 방식)도 정상 검증 -> 200
  const rRawProp = await h.postSigned(makeCommentWebhook({ commentId: "c_sig_ok_2", fromId: "u_sig_ok_2", text: "클랜" }), { useRawBodyProp: true });
  assert.equal(rRawProp.statusCode, 200);
  assert.equal(rRawProp.body.ok, true);

  // 7) non-instagram object -> 200 ignored
  const rIgnored = await h.postSigned({ object: "page", entry: [{ id: "1" }] });
  assert.equal(rIgnored.statusCode, 200);
  assert.deepEqual(rIgnored.body, { ok: true, ignored: true });

  // verifySignature 순수 함수 검증
  const buf = Buffer.from('{"hello":"world"}', "utf8");
  assert.equal(verifySignature(buf, computeSignature(buf, APP_SECRET), APP_SECRET), true);
  assert.equal(verifySignature(Buffer.from('{"hello":"tampered"}', "utf8"), computeSignature(buf, APP_SECRET), APP_SECRET), false);
});

// ═══════════════ 3. 6대 키워드 매칭 (대소문자/공백 무시) + 비매칭/자기 댓글 무시 ═══════════════

test("키워드 매칭: 6종(scan, leveltest, clan, settings, map, partner) 대소문자/공백 변형 + 비매칭/자기 댓글 무시", async () => {
  assert.equal(KEYWORD_FLOWS.length, 6);

  // scan
  assert.equal(matchKeywordFlow("진단")?.slug, "scan");
  assert.equal(matchKeywordFlow("  자 가 진 단  ")?.slug, "scan");
  assert.equal(matchKeywordFlow("M R I 해보고 싶어요")?.slug, "scan");

  // leveltest
  assert.equal(matchKeywordFlow("레벨 테스트 신청합니다")?.slug, "leveltest");
  assert.equal(matchKeywordFlow("레벨")?.slug, "leveltest");
  assert.equal(matchKeywordFlow("수 강 문의")?.slug, "leveltest");
  assert.equal(matchKeywordFlow("신청해요")?.slug, "leveltest");
  assert.equal(matchKeywordFlow("강의 궁금해요")?.slug, "leveltest");

  // clan
  assert.equal(matchKeywordFlow("클랜 들어가고 싶어요")?.slug, "clan");
  assert.equal(matchKeywordFlow("G M I")?.slug, "clan");
  assert.equal(matchKeywordFlow("가 입 조건 알려주세요")?.slug, "clan");

  // settings
  assert.equal(matchKeywordFlow("키 설 정 궁금해요")?.slug, "settings");
  assert.equal(matchKeywordFlow("감도 공유 부탁드려요")?.slug, "settings");
  assert.equal(matchKeywordFlow("인게임 설정")?.slug, "settings");

  // map (v2 NEW)
  assert.equal(matchKeywordFlow("지도 알려주세요")?.slug, "map");
  assert.equal(matchKeywordFlow("지 명 정리")?.slug, "map");
  assert.equal(matchKeywordFlow("미 라 마 공략")?.slug, "map");
  assert.equal(matchKeywordFlow("에란겔 운영")?.slug, "map");

  // partner VIP (v2 NEW)
  assert.equal(matchKeywordFlow("협업 제안드립니다")?.slug, "partner");
  assert.equal(matchKeywordFlow("브랜드 협 찬")?.slug, "partner");
  assert.equal(matchKeywordFlow("파 트 너 문의")?.slug, "partner");
  assert.equal(matchKeywordFlow("비즈니스 문의드립니다")?.slug, "partner");
  assert.equal(matchKeywordFlow("MRI 협업 제안")?.slug, "partner");

  // non-matching
  assert.equal(matchKeywordFlow("오늘 영상 너무 재밌어요 ㅋㅋ"), null);
  assert.equal(matchKeywordFlow("   "), null);

  // 자기 댓글 + 비매칭 댓글은 웹훅에서 무시 (API 호출 0건)
  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
  });

  const rSelf = await h.postSigned(makeCommentWebhook({ commentId: "c_self", fromId: IG_ACCOUNT_ID, text: "진단" }));
  assert.equal(rSelf.statusCode, 200);
  assert.equal(rSelf.body.results[0].action, "ignored_self");

  const rNoKw = await h.postSigned(makeCommentWebhook({ commentId: "c_nokw", fromId: "u_other", text: "멋져요!" }));
  assert.equal(rNoKw.statusCode, 200);
  assert.equal(rNoKw.body.results[0].action, "ignored_no_keyword");

  assert.equal(h.fetchCalls.length, 0);
});

// ═══════════════ 4. 사용자 문구 규칙 준수 (가운뎃점 0건 · 단독 leveltest "무료" 0건 · 친구 추천 혜택 0건) ═══════════════

test("사용자 문구 준수: 전 구간 가운뎃점(·) 0건, 단독 leveltest 문구 '무료' 0건, 4종 츤데레+VIP 답글, 친구 추천 혜택 0건", () => {
  assert.equal(PUBLIC_REPLY_VARIANTS.length, 4);
  assert.equal(TRIAGE_FLOWS.length, 3);
  assert.equal(TRIAGE_QUICK_REPLIES.length, 3);

  const allUserFacingStrings = [
    ...PUBLIC_REPLY_VARIANTS,
    VIP_PUBLIC_REPLY,
    FOLLOW_CHECK_BUTTON_TITLE,
    STAGE1_PRIVATE_REPLY_TEXT,
    FOLLOW_NUDGE_TEXT,
    ...KEYWORD_FLOWS.flatMap((f) => [f.ctaTitle, f.dmText, ...f.buttons.map((b) => b.title)]),
    ...TRIAGE_FLOWS.flatMap((t) => [t.title, t.dmText, ...t.buttons.map((b) => b.title)]),
  ];

  for (const s of allUserFacingStrings) {
    assert.ok(!s.includes("·"), `가운뎃점(·) 금지 위반: ${s}`);
  }

  // 단독 leveltest 문구·버튼에 "무료" 절대 금지
  const lt = FLOW_BY_SLUG.leveltest;
  assert.ok(!lt.dmText.includes("무료"), `leveltest dmText 에 '무료' 금지: ${lt.dmText}`);
  assert.ok(!lt.ctaTitle.includes("무료"), `leveltest ctaTitle 에 '무료' 금지: ${lt.ctaTitle}`);
  for (const b of lt.buttons) {
    assert.ok(!b.title.includes("무료"), `leveltest button 에 '무료' 금지: ${b.title}`);
  }
  assert.match(lt.dmText, /20,000원/);

  // 4종 츤데레 공개 답글 선택 + VIP 전용 비즈니스 답글 확인
  const pickedSet = new Set([0, 0.25, 0.5, 0.75].map((r) => pickPublicReply(FLOW_BY_SLUG.scan, () => r)));
  assert.equal(pickedSet.size, 4);
  assert.equal(pickPublicReply(FLOW_BY_SLUG.partner, () => 0.5), VIP_PUBLIC_REPLY);

  // 어느 문구에도 친구 추천 혜택이 없고, 처방전 DM 은 군더더기 줄바꿈 없이 끝난다
  for (const s of allUserFacingStrings) assert.doesNotMatch(s, REFERRAL_RE, `친구 추천 혜택 금지 위반: ${s}`);
  for (const t of TRIAGE_FLOWS) {
    assert.equal(t.dmText, t.dmText.trimEnd(), `${t.payload} 끝 줄바꿈`);
    assert.match(t.dmText, /레벨 테스트\(20,000원\)[^\n]*!$/);
    assert.ok(t.title.length <= 20, `Quick reply title 20자 초과: ${t.title}`);
    for (const b of t.buttons) {
      assert.ok(b.title.length <= 20, `Button title 20자 초과: ${b.title}`);
    }
  }
  for (const f of KEYWORD_FLOWS) {
    for (const b of f.buttons) {
      assert.ok(b.title.length <= 20, `Flow button title 20자 초과: ${b.title}`);
    }
  }

  // 핵심 URL 정합성
  assert.equal(FLOW_BY_SLUG.scan.url, "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=scan");
  assert.equal(FLOW_BY_SLUG.leveltest.url, "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=leveltest");
  assert.equal(FLOW_BY_SLUG.clan.url, "https://discord.gg/YfZD8d22wJ");
  assert.equal(FLOW_BY_SLUG.settings.url, "https://youtu.be/cx12jXleqGw");
  assert.equal(FLOW_BY_SLUG.map.url, "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=map");
  assert.equal(FLOW_BY_SLUG.partner.url, "https://mriacademy.gg/partner?utm_source=instagram&utm_medium=dm");
  assert.match(FLOW_BY_SLUG.partner.dmText, /shlee9498@gmail\.com/);
});

// ═══════════════ 5. 중복 차단 (comment_id 영구/30일 + user+slug 24시간 + ops_state 영속) ═══════════════

test("중복 차단: 동일 comment_id 및 24시간 이내 동일 (user_id, slug) 차단, 24시간 경과 후 재허용", async () => {
  const sharedOps = {};
  const h1 = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
    opsState: sharedOps,
  });

  // 1차 수신 -> 공개 대댓글 + 1차 Private Reply = 2회 Graph 호출
  const r1 = await h1.postSigned(makeCommentWebhook({ commentId: "c_dup_1", fromId: "u_dup_1", text: "진단" }));
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.body.results[0].duplicate, false);
  assert.equal(h1.fetchCalls.length, 2);

  // 동일 comment_id 재전송 -> 차단 (추가 API 호출 0건)
  const r2 = await h1.postSigned(makeCommentWebhook({ commentId: "c_dup_1", fromId: "u_dup_1", text: "진단" }));
  assert.equal(r2.body.results[0].duplicate, true);
  assert.equal(h1.fetchCalls.length, 2);

  // 다른 comment_id 지만 24시간 이내 동일 유저 + 동일 슬러그 -> 차단
  h1.advanceMs(2 * 3600_000);
  const r3 = await h1.postSigned(makeCommentWebhook({ commentId: "c_dup_2", fromId: "u_dup_1", text: "MRI" }));
  assert.equal(r3.body.results[0].duplicate, true);
  assert.equal(h1.fetchCalls.length, 2);

  // 동일 유저라도 다른 슬러그(map)면 정상 발송
  const rOtherSlug = await h1.postSigned(makeCommentWebhook({ commentId: "c_dup_3", fromId: "u_dup_1", text: "미라마" }));
  assert.equal(rOtherSlug.body.results[0].duplicate, false);
  assert.equal(rOtherSlug.body.results[0].slug, "map");
  assert.equal(h1.fetchCalls.length, 4);

  // ops_state 영속 후 새 인스턴스 재기동 시에도 중복 차단 유지
  await h1.instance._flushPersist();
  assert.ok(sharedOps[STATE_KEY], "ops_state 저장 확인");

  const h2 = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
    opsState: sharedOps,
    nowStart: NOW + 3 * 3600_000,
  });
  const rRebootDup = await h2.postSigned(makeCommentWebhook({ commentId: "c_dup_1", fromId: "u_dup_1", text: "진단" }));
  assert.equal(rRebootDup.body.results[0].duplicate, true);
  assert.equal(h2.fetchCalls.length, 0);

  // 24시간 경과 후 새 comment_id 로 동일 유저 + 동일 슬러그 재요청 시 허용
  h2.advanceMs(25 * 3600_000);
  const rAfter24h = await h2.postSigned(makeCommentWebhook({ commentId: "c_after_24h", fromId: "u_dup_1", text: "진단" }));
  assert.equal(rAfter24h.body.results[0].duplicate, false);
  assert.equal(h2.fetchCalls.length, 2);
});

// ═══════════════ 6. VIP partner 팔로우 게이트 즉시 우회 ═══════════════

test("GmI 클랜 안내 문구: 「가입비 없음」 정본 · 「회비」「무료」 0건 · 가입 기준 유지 (2026-12-27 오너)", () => {
  const clan = FLOW_BY_SLUG.clan.dmText;
  const squad = TRIAGE_FLOWS.find((t) => t.payload === "TRIAGE_SQUAD").dmText;
  assert.ok(clan.includes("가입비 없음! 필요한 건 인성과 게임 열정뿐!"), `가입비 정본 문구 누락: ${clan}`);
  assert.ok(squad.includes("5v5 내전까지 가입비 없이 함께할 수 있어.\n필요한 건 인성과 게임 열정뿐!"), `가입비 문구 누락: ${squad}`);
  for (const s of [clan, squad]) {
    assert.ok(!s.includes("회비"), `「회비」 금지 위반: ${s}`);
    assert.ok(!s.includes("무료 가입"), s);
  }
  assert.ok(!clan.includes("무료"));
  for (const k of ["만 18세 이상", "500시간 이상", "주 2회 접속"]) assert.ok(clan.includes(k), `가입 기준 누락: ${k}`);
});

test("VIP partner 키워드: 정중한 비즈니스 공개 답글 + 팔로우 게이트 없이 미디어킷·이메일 CTA DM 즉시 발송", async () => {
  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
  });

  const res = await h.postSigned(makeCommentWebhook({ commentId: "c_vip_1", fromId: "u_brand_1", text: "협업 문의드립니다" }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.results[0].slug, "partner");
  assert.equal(res.body.results[0].vipBypass, true);
  assert.equal(res.body.results[0].action, "vip_cta_sent");

  assert.equal(h.fetchCalls.length, 2);
  // 1) 공개 답글: 비즈니스 정중 톤
  assert.equal(h.fetchCalls[0].url, "https://graph.instagram.com/v21.0/c_vip_1/replies");
  assert.equal(h.fetchCalls[0].body.message, VIP_PUBLIC_REPLY);

  // 2) Private Reply: 팔로우 확인 quick_reply 없이 바로 CTA 버튼 템플릿 + shlee9498@gmail.com
  assert.equal(h.fetchCalls[1].url, `https://graph.instagram.com/v21.0/${IG_ACCOUNT_ID}/messages`);
  assert.deepEqual(h.fetchCalls[1].body.recipient, { comment_id: "c_vip_1" });
  const tpl = h.fetchCalls[1].body.message.attachment.payload;
  assert.equal(tpl.template_type, "button");
  assert.match(tpl.text, /shlee9498@gmail\.com/);
  assert.equal(tpl.buttons[0].url, "https://mriacademy.gg/partner?utm_source=instagram&utm_medium=dm");
  assert.equal(h.fetchCalls[1].body.message.quick_replies, undefined);

  assert.equal(h.instance.getCounters().vipBypassSent, 1);
});

// ═══════════════ 7. Stage 2 팔로우 확인 (postback + quick_reply) & Stage 3 3분기 트리아지 처방전 ═══════════════

test("Stage 2 팔로우 확인(postback·quick_reply): true -> CTA 카드 + 3분기 트리아지 버튼, false -> 팔로우 안내 + 재확인 버튼", async () => {
  let followFlag = true;
  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
    fetchImpl: async (url) => {
      if (url.includes("fields=username")) {
        return { ok: true, status: 200, json: async () => ({ username: "viewer_test", is_user_follow_business: followFlag }) };
      }
      return { ok: true, status: 200, json: async () => ({ message_id: "m_sent_1" }) };
    },
  });

  // 1) postback + is_user_follow_business === true -> CTA web_url 카드 + 3분기 트리아지 quick_replies
  followFlag = true;
  const rTrue = await h.postSigned(makePostbackWebhook({ senderId: "u_follow_yes", payload: `${POSTBACK_PREFIX}leveltest` }));
  assert.equal(rTrue.statusCode, 200);
  assert.equal(rTrue.body.results[0].action, "cta_sent");
  assert.equal(rTrue.body.results[0].followed, true);

  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.fetchCalls[0].method, "GET");
  assert.match(h.fetchCalls[0].url, /^https:\/\/graph\.instagram\.com\/v21\.0\/u_follow_yes\?fields=username%2Cis_user_follow_business$/);
  assert.equal(h.fetchCalls[1].method, "POST");
  assert.equal(h.fetchCalls[1].body.recipient.id, "u_follow_yes");
  const ctaPayload = h.fetchCalls[1].body.message.attachment.payload;
  assert.equal(ctaPayload.template_type, "button");
  assert.equal(ctaPayload.buttons[0].url, FLOW_BY_SLUG.leveltest.url);
  assert.ok(!ctaPayload.text.includes("무료"));
  // 3분기 트리아지 Quick Replies 동시 제공 확인
  const qrs = h.fetchCalls[1].body.message.quick_replies;
  assert.equal(qrs.length, 3);
  assert.deepEqual(qrs.map((q) => q.payload), ["TRIAGE_AIM", "TRIAGE_MACRO", "TRIAGE_SQUAD"]);

  // 2) quick_reply + is_user_follow_business === false -> 팔로우 유도 + 재확인 payload
  followFlag = false;
  const rFalse = await h.postSigned(makeQuickReplyWebhook({ senderId: "u_follow_no", payload: `${POSTBACK_PREFIX}scan` }));
  assert.equal(rFalse.statusCode, 200);
  assert.equal(rFalse.body.results[0].action, "follow_nudged");
  assert.equal(rFalse.body.results[0].followed, false);

  assert.equal(h.fetchCalls.length, 4);
  const nudgeMsg = h.fetchCalls[3].body.message;
  assert.equal(nudgeMsg.text, FOLLOW_NUDGE_TEXT);
  assert.equal(nudgeMsg.quick_replies[0].payload, `${POSTBACK_PREFIX}scan`);
});

test("Stage 3 3분기 트리아지 처방전 (TRIAGE_AIM · TRIAGE_MACRO · TRIAGE_SQUAD): postback·quick_reply 모두 처리 + 친구 추천 혜택 0건", async () => {
  assert.equal(parseTriagePayload("TRIAGE_AIM")?.payload, "TRIAGE_AIM");
  assert.equal(parseTriagePayload("TRIAGE_MACRO")?.payload, "TRIAGE_MACRO");
  assert.equal(parseTriagePayload("TRIAGE_SQUAD")?.payload, "TRIAGE_SQUAD");
  assert.equal(parseTriagePayload("TRIAGE_UNKNOWN"), null);
  assert.equal(parseVerifyFollowPayload(`${POSTBACK_PREFIX}map`)?.slug, "map");
  assert.equal(parseVerifyFollowPayload(`${POSTBACK_PREFIX}unknown`), null);

  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_DM_AUTOMATION_ENABLED: "true",
    },
  });

  // 1) TRIAGE_AIM (quick_reply)
  const rAim = await h.postSigned(makeQuickReplyWebhook({ senderId: "u_tri_1", payload: "TRIAGE_AIM" }));
  assert.equal(rAim.statusCode, 200);
  assert.equal(rAim.body.results[0].stage, 3);
  assert.equal(rAim.body.results[0].triage, "TRIAGE_AIM");
  assert.equal(rAim.body.results[0].action, "triage_sent");
  const aimTpl = h.fetchCalls[0].body.message.attachment.payload;
  assert.doesNotMatch(aimTpl.text, REFERRAL_RE);
  assert.ok(aimTpl.buttons.some((b) => b.url === "https://youtu.be/cx12jXleqGw"));
  assert.ok(aimTpl.buttons.some((b) => b.url.startsWith("https://mriacademy.gg/scan")));
  assert.ok(aimTpl.buttons.some((b) => b.url.startsWith("https://mriacademy.gg/apply.html")));

  // 2) TRIAGE_MACRO (postback)
  const rMacro = await h.postSigned(makePostbackWebhook({ senderId: "u_tri_2", payload: "TRIAGE_MACRO" }));
  assert.equal(rMacro.statusCode, 200);
  assert.equal(rMacro.body.results[0].action, "triage_sent");
  const macroTpl = h.fetchCalls[1].body.message.attachment.payload;
  assert.doesNotMatch(macroTpl.text, REFERRAL_RE);
  assert.ok(macroTpl.buttons.some((b) => b.url === "https://youtu.be/lPeFwhOlN6M"));

  // 3) TRIAGE_SQUAD (quick_reply)
  const rSquad = await h.postSigned(makeQuickReplyWebhook({ senderId: "u_tri_3", payload: "TRIAGE_SQUAD" }));
  assert.equal(rSquad.statusCode, 200);
  assert.equal(rSquad.body.results[0].action, "triage_sent");
  const squadTpl = h.fetchCalls[2].body.message.attachment.payload;
  assert.doesNotMatch(squadTpl.text, REFERRAL_RE);
  assert.ok(squadTpl.buttons.some((b) => b.url === "https://discord.gg/YfZD8d22wJ"));
  assert.ok(squadTpl.buttons.some((b) => b.url.startsWith("https://mriacademy.gg/apply.html")));

  assert.equal(h.instance.getCounters().stage3TriageSent, 3);
});

// ═══════════════ 8. Dry-Run 안전 잠금 (기본값 OFF: 외부 fetch 0건) ═══════════════

test("Dry-Run 기본 잠금: IG_DM_AUTOMATION_ENABLED 미설정/'false' 시 외부 fetch 0건 + 시뮬레이션 카운터·링버퍼 기록", async () => {
  for (const flagVal of [undefined, "", "false", "0", "TRUE_NOT_EXACT"]) {
    const h = createHarness({
      env: {
        IG_APP_SECRET: APP_SECRET,
        IG_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
        IG_ACCESS_TOKEN: ACCESS_TOKEN,
        IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
        ...(flagVal !== undefined ? { IG_DM_AUTOMATION_ENABLED: flagVal } : {}),
      },
    });

    const r1 = await h.postSigned(makeCommentWebhook({ commentId: "c_dry_1", fromId: "u_dry_1", text: "진단" }));
    const rVip = await h.postSigned(makeCommentWebhook({ commentId: "c_dry_vip", fromId: "u_dry_vip", text: "파트너" }));
    const r2 = await h.postSigned(makePostbackWebhook({ senderId: "u_dry_1", payload: `${POSTBACK_PREFIX}scan` }));
    const r3 = await h.postSigned(makeQuickReplyWebhook({ senderId: "u_dry_1", payload: "TRIAGE_AIM" }));

    assert.equal(r1.body.dryRun, true);
    assert.equal(r1.body.results[0].action, "dry_run_simulated");
    assert.equal(rVip.body.results[0].action, "vip_bypass_dry_run");
    assert.equal(r2.body.results[0].action, "dry_run_simulated");
    assert.equal(r3.body.results[0].action, "dry_run_simulated");

    // 절대 외부 HTTP 호출 0건
    assert.equal(h.fetchCalls.length, 0);
    const c = h.instance.getCounters();
    assert.equal(c.stage1DryRun, 2);
    assert.equal(c.vipBypassDryRun, 1);
    assert.equal(c.stage2DryRun, 1);
    assert.equal(c.stage3DryRun, 1);
    assert.equal(h.instance.getRecent().length, 4);
  }
});

// ═══════════════ 9. GET /api/webhooks/instagram/status 오너 인증 + 시크릿 0건 노출 + 최근 20건 링버퍼 ═══════════════

test("GET /api/webhooks/instagram/status: 401/403/200 오너 인증 + 시크릿 원문 0건 + 최근 20건 링버퍼", async () => {
  let activeUser = null;
  let ownerUser = null;
  const h = createHarness({
    env: {
      IG_APP_SECRET: APP_SECRET,
      IG_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
      IG_ACCESS_TOKEN: ACCESS_TOKEN,
      IG_BUSINESS_ACCOUNT_ID: IG_ACCOUNT_ID,
    },
    getUser: () => activeUser,
    reqOwner: () => ownerUser,
  });

  // 1) 미인증 -> 401
  const r401 = await h.invoke("GET", STATUS_ENDPOINT);
  assert.equal(r401.statusCode, 401);

  // 2) 일반 로그인 유저 -> 403
  activeUser = { id: "55555" };
  ownerUser = null;
  const r403User = await h.invoke("GET", STATUS_ENDPOINT);
  assert.equal(r403User.statusCode, 403);

  // 3) 틀린 x-admin-key -> 403
  const r403Key = await h.invoke("GET", STATUS_ENDPOINT, { headers: { "x-admin-key": "wrong-key" } });
  assert.equal(r403Key.statusCode, 403);

  // 25건 Dry-Run 이벤트 생성 -> 최근 20건만 링버퍼 유지
  for (let i = 1; i <= 25; i++) {
    h.advanceMs(1000);
    await h.postSigned(makeCommentWebhook({ commentId: `c_ring_${i}`, fromId: `u_ring_${i}`, text: "진단" }));
  }

  // 4) x-admin-key 인증 -> 200
  const rKey = await h.invoke("GET", STATUS_ENDPOINT, { headers: { "x-admin-key": OWNER_KEY } });
  assert.equal(rKey.statusCode, 200);
  assert.equal(rKey.body.ok, true);
  assert.equal(rKey.body.enabled, false);
  assert.equal(rKey.body.mode, "dry_run");
  assert.deepEqual(rKey.body.configured, {
    appSecret: true,
    verifyToken: true,
    accessToken: true,
    igAccountId: true,
  });
  assert.equal(rKey.body.recent.length, RECENT_MAX);

  // 5) 오너 JWT 인증 -> 200
  ownerUser = { id: "900001" };
  const rJwt = await h.invoke("GET", STATUS_ENDPOINT);
  assert.equal(rJwt.statusCode, 200);

  // 시크릿·토큰 원문이 응답·로그 어디에도 0건 노출
  const dumped = JSON.stringify({ status: rKey.body, logs: h.logs });
  for (const secret of [APP_SECRET, VERIFY_TOKEN, ACCESS_TOKEN, OWNER_KEY]) {
    assert.ok(!dumped.includes(secret), `시크릿 누출 감지: ${secret}`);
  }
});

// ═══════════════ 10. server.js 마운트 및 raw-body 선행 배치 정적 가드 ═══════════════

test("server.js: express.raw 가 전역 express.json 보다 앞서 배치되고 lib/ig-comment-dm.cjs 마운트·무사고 원칙 준수", () => {
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const rawIdx = srv.indexOf('app.use("/api/webhooks/instagram"');
  const jsonIdx = srv.indexOf('app.use(express.json({ limit: "256kb" }))');
  assert.ok(rawIdx > 0, "server.js 에 /api/webhooks/instagram raw body 미들웨어 누락");
  assert.ok(jsonIdx > 0, "server.js 에 전역 express.json 미들웨어 누락");
  assert.ok(rawIdx < jsonIdx, "raw body 미들웨어는 전역 express.json 보다 먼저 등록되어야 함");

  const mountIdx = srv.indexOf('require("./lib/ig-comment-dm.cjs").mountIgCommentDm');
  assert.ok(mountIdx > 0, "server.js 에 lib/ig-comment-dm.cjs 마운트 누락");
  const block = srv.slice(mountIdx, mountIdx + 400);
  assert.ok(!block.includes("sbInsert"), "sbInsert 주입 금지");
  assert.ok(!block.includes("sbPatch"), "sbPatch 주입 금지");
  assert.ok(!block.includes("sbDelete"), "sbDelete 주입 금지");
  assert.ok(!block.includes("sbRpc"), "sbRpc 주입 금지");
});
