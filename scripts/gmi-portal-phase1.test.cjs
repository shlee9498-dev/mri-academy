// node --test scripts/gmi-portal-phase1.test.cjs
// GmI 클랜 통합 포털(gmi.mriacademy.gg) Phase 1 보안 · 암호화 · IDOR · 감사 로그 시험 (Item #284)
//   - npm run check(의존성 설치 전) 와 npm run test:deps(Express 설치 후) 양쪽에서 100% 통과하도록 설계
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const gmiCrypto = require("../gmi-portal-crypto.cjs");
const gmiPortal = require("../gmi-portal.cjs");

const ROOT = path.join(__dirname, "..");
const FIXED_NOW = Date.parse("2026-12-21T13:26:00Z"); // 2026-12-21 22:26:00 KST

// 테스트 전용 가상 키·솔트 (실운영 비밀 아님 · 로그 미출력 검증 대상)
const TEST_ENC_KEY_HEX = crypto.randomBytes(32).toString("hex");
const TEST_ENC_KEY_B64 = crypto.randomBytes(32).toString("base64");
const TEST_WRONG_KEY_HEX = crypto.randomBytes(32).toString("hex");
const TEST_HASH_SALT = "test-gmi-portal-salt-" + crypto.randomBytes(12).toString("hex");

// 합성 테스트 픽스처 (실제 인물 아님)
const SYNTH_NAME_A = "홍길동";
const SYNTH_PHONE_A = "010-1234-5678";
const SYNTH_NAME_B = "김철";
const SYNTH_PHONE_B = "010-9876-5432";
const SYNTH_NAME_BL = "차단유저";
const SYNTH_PHONE_BL = "010-5555-6666";

// Express 가 설치돼 있으면 실제 Express 사용, check(사전 설치 전) 환경에서는 호환 미니 HTTP 앱 사용
function createAppCompat() {
  try {
    const express = require("express");
    const app = express();
    app.use(express.json());
    return app;
  } catch (_) {
    const routes = [];
    const register = (method, routePath, ...handlers) => {
      routes.push({ method, routePath, handlers });
    };
    const app = (req, res) => {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      req.path = urlObj.pathname;
      req.query = Object.fromEntries(urlObj.searchParams.entries());
      let raw = "";
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        if (raw) {
          try { req.body = JSON.parse(raw); } catch (_) { req.body = {}; }
        } else {
          req.body = {};
        }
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
      });
    };
    app.get = (p, ...h) => register("GET", p, ...h);
    app.post = (p, ...h) => register("POST", p, ...h);
    return app;
  }
}

function createHarness({
  encKey = TEST_ENC_KEY_HEX,
  hashSalt = TEST_HASH_SALT,
  failAuditInsert = false,
  blacklistDiscordIds = "",
  blacklistPhoneHashes = "",
  initialRows = [],
  nowMs = FIXED_NOW,
} = {}) {
  const db = {
    gmi_member_registry: initialRows.map((r) => ({ ...r })),
    gmi_registry_audit_logs: [],
    ops_state: [],
  };
  let auditSeq = 1;
  const logs = [];
  const log = {
    log: (...args) => logs.push(args.map(String).join(" ")),
    warn: (...args) => logs.push(args.map(String).join(" ")),
    error: (...args) => logs.push(args.map(String).join(" ")),
  };

  function parseFilters(query) {
    const out = [];
    for (const part of String(query || "").split("&")) {
      if (!part) continue;
      const i = part.indexOf("=");
      if (i < 0) continue;
      const k = part.slice(0, i);
      const v = decodeURIComponent(part.slice(i + 1));
      if (["select", "order", "limit", "offset"].includes(k)) continue;
      out.push([k, v]);
    }
    return out;
  }

  function matchRow(row, [k, expr]) {
    const val = row[k];
    if (expr === "is.null") return val == null;
    if (expr === "not.is.null") return val != null;
    if (expr.startsWith("eq.")) return String(val) === expr.slice(3);
    if (expr.startsWith("like.")) {
      const pat = expr.slice(5).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      return new RegExp(`^${pat}$`).test(String(val || ""));
    }
    return true;
  }

  async function sbSelect(table, query) {
    const rows = db[table] || [];
    const filters = parseFilters(query);
    return rows.filter((r) => filters.every((f) => matchRow(r, f))).map((r) => ({ ...r }));
  }

  async function sbUpsert(table, row, onConflict) {
    const rows = db[table] || (db[table] = []);
    const key = onConflict || "discord_id";
    const idx = rows.findIndex((r) => String(r[key]) === String(row[key]));
    const saved = { ...row };
    if (idx >= 0) rows[idx] = saved;
    else rows.push(saved);
    return { ...saved };
  }

  async function sbPatch(table, idFilter, patch) {
    const rows = db[table] || [];
    const filters = parseFilters(idFilter);
    const updated = [];
    for (const r of rows) {
      if (filters.every((f) => matchRow(r, f))) {
        Object.assign(r, patch);
        updated.push({ ...r });
      }
    }
    return updated;
  }

  async function sbInsert(table, row) {
    if (table === "gmi_registry_audit_logs" && failAuditInsert) {
      const err = new Error("audit_write_denied");
      err.status = 500;
      throw err;
    }
    const rows = db[table] || (db[table] = []);
    const saved = { id: auditSeq++, ...row };
    rows.push(saved);
    return { ...saved };
  }

  const USERS = {
    "tok-member-a": { id: "111122223333444455", name: "GmI_Alpha", username: "alpha_pubg", isStaff: false },
    "tok-member-b": { id: "222233334444555566", name: "GmI_Beta", username: "beta_45", isStaff: false },
    "tok-non-admin-staff": { id: "333344445555666677", name: "StaffNotAllowed", username: "staff_other", isStaff: true },
    "tok-officer": { id: "444455556666777788", name: "GmI_Officer", username: "officer_gmi", isStaff: true },
    "tok-owner": { id: "999988887777666655", name: "이무리", username: "muri_owner", isStaff: true },
    "tok-blacklisted": { id: "338410761577693184", name: "BlockedUser", username: "blocked_id", isStaff: false },
    "tok-alt-evader": { id: "777788889999000011", name: "AltAccount", username: "alt_evader", isStaff: false },
  };

  function getUser(req) {
    const m = String(req.headers.authorization || "").match(/^Bearer (.+)$/);
    return m ? (USERS[m[1]] || null) : null;
  }

  function reqOwner(req) {
    const u = getUser(req);
    if (!u || !u.isStaff) return null;
    return u.id === "999988887777666655" ? u : false;
  }

  const app = createAppCompat();
  gmiPortal.mountGmiPortal(app, {
    getUser,
    reqOwner,
    adminDiscordIds: () => ["999988887777666655", "444455556666777788"],
    sbSelect,
    sbInsert,
    sbUpsert,
    sbPatch,
    limit: () => (_req, _res, next) => next(),
    resolveGuildNick: async (id) => (id === "111122223333444455" ? "GmI_길동" : null),
    encKey: () => encKey,
    hashSalt: () => hashSalt,
    blacklistDiscordIds: () => blacklistDiscordIds,
    blacklistPhoneHashes: () => blacklistPhoneHashes,
    isDbReady: () => true,
    now: () => nowMs,
    log,
  });

  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      const base = `http://127.0.0.1:${port}`;
      async function req(method, urlPath, { headers = {}, body } = {}) {
        const res = await fetch(base + urlPath, {
          method,
          headers: body !== undefined ? { "Content-Type": "application/json", ...headers } : headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        return { status: res.status, headers: res.headers, text, json };
      }
      resolve({
        db,
        logs,
        req,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// ═══ 1. AES-256-GCM 암호화 & Fail-Closed 검증 ═══

test("AES-256-GCM roundtrip (hex & base64 key) + random 12-byte IV", () => {
  const c1 = gmiCrypto.encryptField(SYNTH_NAME_A, TEST_ENC_KEY_HEX);
  const c2 = gmiCrypto.encryptField(SYNTH_NAME_A, TEST_ENC_KEY_HEX);
  assert.match(c1, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
  assert.notEqual(c1, c2, "동일 평문도 매번 랜덤 12바이트 IV 로 다른 암호문 생성");
  assert.equal(gmiCrypto.decryptField(c1, TEST_ENC_KEY_HEX), SYNTH_NAME_A);
  assert.equal(gmiCrypto.decryptField(c2, TEST_ENC_KEY_HEX), SYNTH_NAME_A);

  const cb = gmiCrypto.encryptField(SYNTH_PHONE_A, TEST_ENC_KEY_B64);
  assert.equal(gmiCrypto.decryptField(cb, TEST_ENC_KEY_B64), SYNTH_PHONE_A);
});

test("AES-256-GCM wrong key & tampered authTag/ciphertext fail closed without secret leak", () => {
  const enc = gmiCrypto.encryptField(SYNTH_PHONE_A, TEST_ENC_KEY_HEX);

  // 잘못된 키
  assert.throws(
    () => gmiCrypto.decryptField(enc, TEST_WRONG_KEY_HEX),
    (err) => err.code === "DECRYPT_FAILED" && !String(err.message).includes(SYNTH_PHONE_A) && !String(err.message).includes(TEST_WRONG_KEY_HEX)
  );

  // authTag 1바이트 변조
  const parts = enc.split(":");
  const tagBuf = Buffer.from(parts[2], "base64");
  tagBuf[0] ^= 0xff;
  const tamperedTag = [parts[0], parts[1], tagBuf.toString("base64"), parts[3]].join(":");
  assert.throws(() => gmiCrypto.decryptField(tamperedTag, TEST_ENC_KEY_HEX), { code: "DECRYPT_FAILED" });

  // ciphertext 1바이트 변조
  const ctBuf = Buffer.from(parts[3], "base64");
  ctBuf[0] ^= 0x01;
  const tamperedCt = [parts[0], parts[1], parts[2], ctBuf.toString("base64")].join(":");
  assert.throws(() => gmiCrypto.decryptField(tamperedCt, TEST_ENC_KEY_HEX), { code: "DECRYPT_FAILED" });

  // 키/솔트 누락 시 Fail-Closed
  assert.throws(() => gmiCrypto.encryptField(SYNTH_NAME_A, ""), { code: "ENC_KEY_MISSING" });
  assert.throws(() => gmiCrypto.encryptField(SYNTH_NAME_A, "short-key"), { code: "ENC_KEY_INVALID" });
  assert.throws(() => gmiCrypto.computePhoneHash(SYNTH_PHONE_A, ""), { code: "HASH_SALT_MISSING" });
});

// ═══ 2. 휴대폰 정규화 · HMAC-SHA256 해시 · 마스킹 ═══

test("Korean 010 phone normalization, deterministic HMAC-SHA256 phone_hash, and strict masking", () => {
  assert.equal(gmiCrypto.normalizeKoreanPhone("01012345678"), "010-1234-5678");
  assert.equal(gmiCrypto.normalizeKoreanPhone("010-1234-5678"), "010-1234-5678");
  assert.equal(gmiCrypto.normalizeKoreanPhone("010 1234 5678"), "010-1234-5678");
  assert.equal(gmiCrypto.normalizeKoreanPhone("011-1234-5678"), null);
  assert.equal(gmiCrypto.normalizeKoreanPhone("010-123-5678"), null);
  assert.equal(gmiCrypto.normalizeKoreanPhone("010-1234-abcd"), null);

  const h1 = gmiCrypto.computePhoneHash("010-1234-5678", TEST_HASH_SALT);
  const h2 = gmiCrypto.computePhoneHash("01012345678", TEST_HASH_SALT);
  const h3 = gmiCrypto.computePhoneHash("010-1234-5678", "other-salt-value-123");
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(h1, h2, "동일 번호 포맷이 달라도 동일 phone_hash 생성");
  assert.notEqual(h1, h3, "다른 솔트면 다른 해시");

  assert.equal(gmiCrypto.maskRealName("홍길동"), "홍*동");
  assert.equal(gmiCrypto.maskRealName("홍길"), "홍*");
  assert.equal(gmiCrypto.maskRealName("남궁길동"), "남**동");
  assert.equal(gmiCrypto.maskRealName("홍"), "*");
  assert.equal(gmiCrypto.maskPhone("010-1234-5678"), "010-****-5678");
  assert.equal(gmiCrypto.maskPhone("01012345678"), "010-****-5678");
  assert.equal(gmiCrypto.maskPhone("invalid"), "010-****-****");
});

// ═══ 3. 인증 우회 · IDOR · 스푸핑 방어 ═══

test("Unauthenticated requests return 401 across all /api/gmi/* routes", async () => {
  const h = await createHarness();
  try {
    for (const [method, url, body] of [
      ["GET", "/api/gmi/me", undefined],
      ["POST", "/api/gmi/register", { privacy_agreed: true }],
      ["GET", "/api/gmi/admin/summary", undefined],
      ["POST", "/api/gmi/admin/status", { target_discord_id: "111122223333444455", onboarding_status: "verified" }],
      ["POST", "/api/gmi/admin/reveal", { target_discord_id: "111122223333444455", reason: "test reason" }],
    ]) {
      const res = await h.req(method, url, { body });
      assert.equal(res.status, 401, `${method} ${url} -> 401`);
      assert.equal(res.json.error, "login_required");
      assert.match(res.headers.get("cache-control") || "", /no-store/);
    }
  } finally {
    await h.close();
  }
});

test("Non-admin members & non-allowlisted staff get 403 on all /api/gmi/admin/* endpoints", async () => {
  const h = await createHarness();
  try {
    for (const tok of ["tok-member-a", "tok-non-admin-staff"]) {
      const headers = { Authorization: `Bearer ${tok}` };
      const r1 = await h.req("GET", "/api/gmi/admin/summary", { headers });
      assert.equal(r1.status, 403);
      assert.equal(r1.json.error, "admin_only");

      const r2 = await h.req("POST", "/api/gmi/admin/status", {
        headers,
        body: { target_discord_id: "111122223333444455", onboarding_status: "verified" },
      });
      assert.equal(r2.status, 403);

      const r3 = await h.req("POST", "/api/gmi/admin/reveal", {
        headers,
        body: { target_discord_id: "111122223333444455", reason: "unauthorized attempt" },
      });
      assert.equal(r3.status, 403);
    }
  } finally {
    await h.close();
  }
});

test("IDOR prevention: POST /api/gmi/register ignores spoofed discord_id/status & GET /api/gmi/me returns masked self only", async () => {
  const h = await createHarness();
  try {
    // Member A 가 Member B 의 discord_id 와 verified/is_admin 을 스푸핑 시도
    const regA = await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-a" },
      body: {
        discord_id: "222233334444555566",
        onboarding_status: "verified",
        is_admin: true,
        blacklist_flag: false,
        member_type: "existing_clan",
        real_name: SYNTH_NAME_A,
        phone: "01012345678",
        birth_year: 1998,
        playtime_hours: 1200,
        pubg_nick: "GmI_AlphaMain",
        pubg_platform: "steam",
        privacy_agreed: true,
      },
    });
    assert.equal(regA.status, 200);
    assert.equal(regA.json.discord_id, "111122223333444455", "세션 discord_id 만 사용(스푸핑 무시)");
    assert.equal(regA.json.onboarding_status, "submitted", "클라이언트 verified 스푸핑 무시");
    assert.equal(regA.json.real_name_masked, "홍*동");
    assert.equal(regA.json.phone_masked, "010-****-5678");
    assert.equal(regA.json.playtime_hours, 1200);
    assert.equal(regA.text.includes(SYNTH_NAME_A), false, "응답에 원문 실명 미포함");
    assert.equal(regA.text.includes(SYNTH_PHONE_A), false, "응답에 원문 휴대폰 미포함");

    // DB 행은 반드시 Member A ID 로만 저장 + 암호문 저장 확인 + ops_state 0-DDL 메타 저장 확인
    assert.equal(h.db.gmi_member_registry.length, 1);
    const saved = h.db.gmi_member_registry[0];
    assert.equal(saved.discord_id, "111122223333444455");
    assert.ok(saved.real_name_enc.startsWith("v1:"));
    assert.ok(saved.phone_enc.startsWith("v1:"));
    assert.equal(saved.real_name_enc.includes(SYNTH_NAME_A), false);
    assert.equal(saved.phone_enc.includes("1234"), false);
    assert.equal(saved.playtime_hours, undefined, "0-DDL 원칙: gmi_member_registry 에 미존재 컬럼 미삽입");
    const metaRow = h.db.ops_state.find((r) => r.key === "gmi:portal:meta:111122223333444455");
    assert.ok(metaRow, "0-DDL ops_state 에 플레이타임 메타 기록");
    assert.equal(metaRow.value.playtime_hours, 1200);
    assert.equal(JSON.stringify(metaRow).includes(SYNTH_NAME_A), false, "ops_state 에 평문 PII 미포함");
    assert.equal(JSON.stringify(metaRow).includes(SYNTH_PHONE_A), false, "ops_state 에 평문 휴대폰 미포함");

    // Member B 가 GET /api/gmi/me 조회 시 Member A 정보 전혀 노출 안 됨
    const meB = await h.req("GET", "/api/gmi/me", {
      headers: { Authorization: "Bearer tok-member-b" },
    });
    assert.equal(meB.status, 200);
    assert.equal(meB.json.submitted, false);
    assert.equal(meB.json.discord_id, "222233334444555566");
    assert.equal(meB.json.is_admin, false);
    assert.equal(meB.text.includes("GmI_AlphaMain"), false);

    // Member A 본인 GET /api/gmi/me 는 마스킹 요약만 반환
    const meA = await h.req("GET", "/api/gmi/me", {
      headers: { Authorization: "Bearer tok-member-a" },
    });
    assert.equal(meA.status, 200);
    assert.equal(meA.json.submitted, true);
    assert.equal(meA.json.real_name_masked, "홍*동");
    assert.equal(meA.json.phone_masked, "010-****-5678");
    assert.equal(meA.json.playtime_hours, 1200);
    assert.equal(meA.json.real_name_enc, undefined);
    assert.equal(meA.json.phone_hash, undefined);
    assert.equal(meA.text.includes(SYNTH_NAME_A), false);
    assert.equal(meA.text.includes(SYNTH_PHONE_A), false);
  } finally {
    await h.close();
  }
});

// ═══ 4. 영구 블랙리스트(338410761577693184 덕구) 자동 차단 + 중복 phone_hash 자동 플래그 ═══

test("Permanent blacklist (338410761577693184) auto-blocks & duplicate phone_hash flags + alt-account evasion blocks", async () => {
  const h = await createHarness();
  try {
    // 1) 영구 블랙리스트 ID 등록 시도 → blacklist_flag=true, onboarding_status='blocked' 강제
    const blRes = await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-blacklisted" },
      body: {
        member_type: "batch_45_pass",
        real_name: SYNTH_NAME_BL,
        phone: SYNTH_PHONE_BL,
        birth_year: 1995,
        playtime_hours: 800,
        pubg_nick: "BlockedMain",
        pubg_platform: "steam",
        privacy_agreed: true,
      },
    });
    assert.equal(blRes.status, 200);
    assert.equal(blRes.json.onboarding_status, "blocked");
    const blRow = h.db.gmi_member_registry.find((r) => r.discord_id === "338410761577693184");
    assert.equal(blRow.blacklist_flag, true);
    assert.equal(blRow.onboarding_status, "blocked");
    assert.match(blRow.flag_reason, /blacklist_discord_id/);

    // 2) 부계정(alt-evader)이 영구 블랙리스트와 동일한 전화번호로 우회 등록 시도 → 중복 + 블랙리스트 연동 자동 차단
    const altRes = await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-alt-evader" },
      body: {
        member_type: "batch_45_pass",
        real_name: "우회시도",
        phone: SYNTH_PHONE_BL,
        birth_year: 1995,
        playtime_hours: 700,
        pubg_nick: "AltMain",
        pubg_platform: "kakao",
        privacy_agreed: true,
      },
    });
    assert.equal(altRes.status, 200);
    assert.equal(altRes.json.onboarding_status, "blocked");
    const altRow = h.db.gmi_member_registry.find((r) => r.discord_id === "777788889999000011");
    assert.equal(altRow.duplicate_flag, true);
    assert.equal(altRow.blacklist_flag, true);
    assert.match(altRow.flag_reason, /duplicate_phone_hash/);
    assert.match(altRow.flag_reason, /blacklist_linked_phone/);

    // 3) 일반 회원 A 등록 후, 일반 회원 B 가 같은 번호로 등록 → duplicate_flag=true 자동 플래그
    await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-a" },
      body: {
        member_type: "existing_clan",
        real_name: SYNTH_NAME_A,
        phone: SYNTH_PHONE_A,
        birth_year: 1999,
        playtime_hours: 650,
        pubg_nick: "AlphaOne",
        pubg_platform: "steam",
        privacy_agreed: true,
      },
    });
    const dupRes = await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-b" },
      body: {
        member_type: "batch_45_pass",
        real_name: SYNTH_NAME_B,
        phone: SYNTH_PHONE_A,
        birth_year: 2000,
        playtime_hours: 500,
        pubg_nick: "BetaTwo",
        pubg_platform: "kakao",
        privacy_agreed: true,
      },
    });
    assert.equal(dupRes.status, 200);
    const dupRow = h.db.gmi_member_registry.find((r) => r.discord_id === "222233334444555566");
    assert.equal(dupRow.duplicate_flag, true);
    assert.equal(dupRow.blacklist_flag, false);
    assert.equal(dupRow.flag_reason, "duplicate_phone_hash");

    // 감사 로그에 평문 PII 0건 검증
    const auditDump = JSON.stringify(h.db.gmi_registry_audit_logs);
    assert.equal(auditDump.includes(SYNTH_PHONE_BL), false);
    assert.equal(auditDump.includes(SYNTH_PHONE_A), false);
    assert.equal(auditDump.includes(SYNTH_NAME_BL), false);
  } finally {
    await h.close();
  }
});

// ═══ 5. 관리자 요약(마스킹 전용) · 상태변경 · 사유필수 평문 열람(감사로그 + no-store) · 로그 PII 0건 ═══

test("Admin summary masks PII, status update logs audit, reveal requires reason & logs audit with Cache-Control: no-store, zero plaintext logs", async () => {
  const h = await createHarness();
  try {
    // 2명 등록 (기존 클랜원 1 + 45기 합격자 1)
    await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-a" },
      body: {
        member_type: "existing_clan",
        real_name: SYNTH_NAME_A,
        phone: SYNTH_PHONE_A,
        birth_year: 1998,
        playtime_hours: 1200,
        pubg_nick: "GmI_Alpha",
        pubg_platform: "steam",
        privacy_agreed: true,
      },
    });
    await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-b" },
      body: {
        member_type: "batch_45_pass",
        real_name: SYNTH_NAME_B,
        phone: SYNTH_PHONE_B,
        birth_year: 2001,
        playtime_hours: "500",
        pubg_nick: "GmI_Beta45",
        pubg_platform: "kakao",
        privacy_agreed: true,
      },
    });

    // 승인 임원 요약 조회: 마스킹만 반환 (평문 0건)
    const sumRes = await h.req("GET", "/api/gmi/admin/summary", {
      headers: { Authorization: "Bearer tok-officer" },
    });
    assert.equal(sumRes.status, 200);
    assert.equal(sumRes.json.counters.total, 2);
    assert.equal(sumRes.json.counters.existing_clan, 1);
    assert.equal(sumRes.json.counters.batch_45_pass, 1);
    assert.equal(sumRes.json.counters.submitted, 2);
    const alphaSummary = sumRes.json.members.find((m) => m.discord_id === "111122223333444455");
    const betaSummary = sumRes.json.members.find((m) => m.discord_id === "222233334444555566");
    assert.equal(alphaSummary.playtime_hours, 1200);
    assert.equal(betaSummary.playtime_hours, 500);
    assert.equal(sumRes.text.includes(SYNTH_NAME_A), false);
    assert.equal(sumRes.text.includes(SYNTH_PHONE_A), false);
    assert.equal(sumRes.text.includes(SYNTH_NAME_B), false);
    assert.equal(sumRes.text.includes(SYNTH_PHONE_B), false);

    // 원장 1클릭 승인(verified) + 감사 로그 확인
    const stRes = await h.req("POST", "/api/gmi/admin/status", {
      headers: { Authorization: "Bearer tok-owner" },
      body: {
        target_discord_id: "222233334444555566",
        onboarding_status: "verified",
        reason: "45기 합격 대조 완료",
      },
    });
    assert.equal(stRes.status, 200);
    assert.equal(stRes.json.onboarding_status, "verified");
    assert.equal(stRes.json.audit_logged, true);

    // 평문 열람 — 사유 누락/짧은 사유 차단 (400)
    const badRev = await h.req("POST", "/api/gmi/admin/reveal", {
      headers: { Authorization: "Bearer tok-owner" },
      body: { target_discord_id: "111122223333444455", reason: "ok" },
    });
    assert.equal(badRev.status, 400);
    assert.equal(badRev.json.error, "reason_required");
    assert.equal(badRev.text.includes(SYNTH_NAME_A), false);

    // 평문 열람 — 정상 사유 → 복호화 반환 + Cache-Control: no-store + 감사 로그 생성 (감사 로그엔 평문 미포함!)
    const revRes = await h.req("POST", "/api/gmi/admin/reveal", {
      headers: { Authorization: "Bearer tok-owner" },
      body: { target_discord_id: "111122223333444455", reason: "긴급 연락처 확인" },
    });
    assert.equal(revRes.status, 200);
    assert.match(revRes.headers.get("cache-control") || "", /no-store/);
    assert.equal(revRes.json.real_name, SYNTH_NAME_A);
    assert.equal(revRes.json.phone, SYNTH_PHONE_A);
    assert.equal(revRes.json.playtime_hours, 1200);
    assert.equal(revRes.json.audit_logged, true);

    const revealLog = h.db.gmi_registry_audit_logs.find((l) => l.action === "reveal_pii");
    assert.ok(revealLog, "reveal_pii 감사 로그 행 존재");
    assert.equal(revealLog.actor_discord_id, "999988887777666655");
    assert.equal(revealLog.target_discord_id, "111122223333444455");
    assert.equal(revealLog.meta_json.reason, "긴급 연락처 확인");
    const auditText = JSON.stringify(revealLog);
    assert.equal(auditText.includes(SYNTH_NAME_A), false, "감사 로그에 평문 실명 저장 금지");
    assert.equal(auditText.includes(SYNTH_PHONE_A), false, "감사 로그에 평문 휴대폰 저장 금지");

    // 서버 콘솔 로그 전수 검사: 평문 PII·키·솔트 0건 검증
    const logDump = h.logs.join("\n");
    for (const secret of [SYNTH_NAME_A, SYNTH_PHONE_A, SYNTH_NAME_B, SYNTH_PHONE_B, TEST_ENC_KEY_HEX, TEST_HASH_SALT]) {
      assert.equal(logDump.includes(secret), false, "서버 로그에 평문 PII 또는 키 절대 미출력");
    }
  } finally {
    await h.close();
  }
});

test("Fail-Closed: reveal refuses to return plaintext if audit log write fails, and missing key returns 503", async () => {
  const hNoKey = await createHarness({ encKey: "", hashSalt: "" });
  try {
    const res = await hNoKey.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-a" },
      body: {
        member_type: "existing_clan",
        real_name: SYNTH_NAME_A,
        phone: SYNTH_PHONE_A,
        birth_year: 1998,
        playtime_hours: 600,
        pubg_nick: "GmI_Alpha",
        pubg_platform: "steam",
        privacy_agreed: true,
      },
    });
    assert.equal(res.status, 503);
    assert.equal(res.json.error, "crypto_unavailable");
  } finally {
    await hNoKey.close();
  }

  const preEncryptedRow = {
    discord_id: "111122223333444455",
    discord_username: "alpha_pubg",
    member_type: "existing_clan",
    real_name_enc: gmiCrypto.encryptField(SYNTH_NAME_A, TEST_ENC_KEY_HEX),
    phone_enc: gmiCrypto.encryptField(SYNTH_PHONE_A, TEST_ENC_KEY_HEX),
    phone_hash: gmiCrypto.computePhoneHash(SYNTH_PHONE_A, TEST_HASH_SALT),
    birth_year: 1998,
    pubg_nick: "GmI_Alpha",
    pubg_platform: "steam",
    privacy_agreed_at: new Date(FIXED_NOW).toISOString(),
    onboarding_status: "submitted",
    duplicate_flag: false,
    blacklist_flag: false,
    flag_reason: null,
  };
  const hFailAudit = await createHarness({ failAuditInsert: true, initialRows: [preEncryptedRow] });
  try {
    const rev = await hFailAudit.req("POST", "/api/gmi/admin/reveal", {
      headers: { Authorization: "Bearer tok-owner" },
      body: { target_discord_id: "111122223333444455", reason: "감사 실패 시 차단 검증" },
    });
    assert.equal(rev.status, 502);
    assert.equal(rev.json.error, "audit_log_failed");
    assert.equal(rev.text.includes(SYNTH_NAME_A), false);
    assert.equal(rev.text.includes(SYNTH_PHONE_A), false);
  } finally {
    await hFailAudit.close();
  }
});

// ═══ 6. 마이그레이션 SQL & gmi.html 계약 검증 ═══

test("Migration SQL & gmi.html satisfy schema, RLS, UI tab & noindex contracts", () => {
  const sqlPath = path.join(ROOT, "supabase", "migrations", "20261213_0119_gmi_member_portal_phase1.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.gmi_member_registry/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.gmi_registry_audit_logs/);
  assert.match(sql, /CHECK \(member_type IN \('existing_clan', 'batch_45_pass'\)\)/);
  assert.match(sql, /CHECK \(birth_year BETWEEN 1940 AND 2015\)/);
  assert.match(sql, /CHECK \(pubg_platform IN \('steam', 'kakao'\)\)/);
  assert.match(sql, /CHECK \(onboarding_status IN \('submitted', 'verified', 'blocked'\)\)/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.gmi_member_registry FROM PUBLIC, anon, authenticated/);

  const html = fs.readFileSync(path.join(ROOT, "gmi.html"), "utf8");
  assert.match(html, /name="robots"\s+content="noindex,nofollow"/i);
  assert.match(html, /https:\/\/kill\.mriacademy\.gg\//);
  assert.match(html, /class="[^"]*hidden[^"]*"[^>]*id="tabBtnAdmin"/);
  assert.match(html, /\/api\/gmi\/me/);
  assert.match(html, /\/api\/gmi\/register/);
  assert.match(html, /\/api\/gmi\/admin\/summary/);
  assert.match(html, /\/api\/gmi\/admin\/status/);
  assert.match(html, /\/api\/gmi\/admin\/reveal/);

  // PR #370 (12/15 확정) + Item #401 (12/16 G등급 400+ 확정) 4등급(G/m/I/병아리) 정본 동기화 계약
  assert.match(html, /병아리/);
  assert.match(html, /크리스탈 4/);
  assert.match(html, /150/);
  assert.match(html, /3500/);
  assert.match(html, /250/);
  assert.match(html, /4000/);
  assert.match(html, /평균딜 400\+/);
  assert.doesNotMatch(html, /평균딜\s*350|평딜\s*350|350\+/);
  assert.doesNotMatch(html, /45기 합격 시 I 자동 부여|45기 합격 \+ 신상등록 승인 완료 시 부여/);
  assert.doesNotMatch(html, /팀장 자격/);
  assert.doesNotMatch(html, /50판|140딜|조준|부서장|3400|44기/);

  // Item #642 (2026-12-21 확정): 만 18세 이상 · 배그 총 플레이타임 500시간 이상 최소 기준 계약
  assert.match(html, /만 18세 이상/);
  assert.match(html, /500시간 이상/);
  assert.match(html, /id="birthDateInput"/);
  assert.match(html, /id="playtimeHoursInput"/);
  assert.ok(html.includes(gmiCrypto.UNDERAGE_BLOCK_MESSAGE), "gmi.html 에 정본 미성년자 차단 문구 포함");
  assert.ok(html.includes(gmiCrypto.PLAYTIME_BLOCK_MESSAGE), "gmi.html 에 정본 플레이타임 차단 문구 포함");
  assert.doesNotMatch(html, /부모님 통화|증인|보증|가입 기준 삭제|가입 기준 없이 누구나 입단/);

  // 2026-12-27 오너 정본: 클랜 안내는 「가입비 없음」 — 「회비 0원」 · 「무료」 금지
  assert.match(html, /가입비 없음/);
  assert.match(html, /주 2회 접속/);
  assert.doesNotMatch(html, /회비|무료/);
});

// ═══ 7. Item #642 (2026-12-21) 최소 기준 하드 검증 (만 18세 이상 · 플레이타임 500시간 이상 · 중점 0개 · DB 무오염) ═══

test("Item #642 canonical block messages contain zero middle dots and match exact text", () => {
  assert.equal(
    gmiCrypto.UNDERAGE_BLOCK_MESSAGE,
    "죄송합니다! GmI 클랜은 만 18세 이상 성인분들만 가입 신청이 가능합니다. 성인이 되신 후 다시 찾아와 주세요!"
  );
  assert.equal(
    gmiCrypto.PLAYTIME_BLOCK_MESSAGE,
    "죄송합니다! GmI 클랜은 원활한 합게임을 위해 배그 총 플레이타임 500시간 이상부터 가입 신청이 가능합니다. 플레이타임을 채우신 뒤 편하게 다시 신청해 주세요!"
  );
  assert.equal(gmiCrypto.UNDERAGE_BLOCK_MESSAGE.includes("·"), false, "미성년자 차단 문구 중점 0개");
  assert.equal(gmiCrypto.PLAYTIME_BLOCK_MESSAGE.includes("·"), false, "플레이타임 차단 문구 중점 0개");
});

test("Item #642 unit: KST age boundary (2010/16yo, 17yo, 18yo before/on/after birthday, KST midnight) & playtime parsing", () => {
  const kstDec21 = Date.parse("2026-12-21T13:26:00Z"); // 2026-12-21 22:26:00 KST

  // 2010년생 16살 썸머 케이스 (birth_year / birth_date / age 전부 차단)
  for (const payload of [
    { birth_year: 2010, playtime_hours: 1200 },
    { birth_date: "2010-06-15", birth_year: 2010, playtime_hours: 1200 },
    { birth_year: 1998, age: 16, playtime_hours: 1200 },
  ]) {
    const r = gmiCrypto.validateEligibility(payload, kstDec21);
    assert.equal(r.ok, false);
    assert.equal(r.code, "underage_blocked");
    assert.equal(r.message, gmiCrypto.UNDERAGE_BLOCK_MESSAGE);
  }

  // 만 17세 (2009년생 / explicit age 17)
  for (const payload of [
    { birth_year: 2009, playtime_hours: 600 },
    { birth_date: "2009-01-01", playtime_hours: 600 },
    { birth_year: 2000, age: 17, playtime_hours: 600 },
  ]) {
    const r = gmiCrypto.validateEligibility(payload, kstDec21);
    assert.equal(r.ok, false);
    assert.equal(r.code, "underage_blocked");
    assert.equal(r.message, gmiCrypto.UNDERAGE_BLOCK_MESSAGE);
  }

  // 경계 연도 2008: 생일 1일 전(2008-12-22) 및 생년월일 누락 우회(birth_year: 2008 단독) 차단
  for (const payload of [
    { birth_date: "2008-12-22", birth_year: 2008, playtime_hours: 500 },
    { birth_year: 2008, playtime_hours: 500 },
  ]) {
    const r = gmiCrypto.validateEligibility(payload, kstDec21);
    assert.equal(r.ok, false);
    assert.equal(r.code, "underage_blocked");
    assert.equal(r.message, gmiCrypto.UNDERAGE_BLOCK_MESSAGE);
  }

  // 경계 연도 2008: 생일 당일(2008-12-21) · 생일 경과(2008-12-20) 통과
  for (const bd of ["2008-12-21", "2008-12-20", "2008-01-01"]) {
    const r = gmiCrypto.validateEligibility({ birth_date: bd, birth_year: 2008, playtime_hours: 500 }, kstDec21);
    assert.equal(r.ok, true, `${bd} 는 만 18세 이상 통과`);
    assert.equal(r.value.birth_year, 2008);
    assert.equal(r.value.age_kst, 18);
  }

  // KST 자정 정밀 경계 (UTC 2026-12-20T14:59:59Z = KST 12/20 23:59:59 vs UTC 15:00:00Z = KST 12/21 00:00:00)
  const beforeKstMidnight = Date.parse("2026-12-20T14:59:59Z");
  const atKstMidnight = Date.parse("2026-12-20T15:00:00Z");
  assert.equal(
    gmiCrypto.validateEligibility({ birth_date: "2008-12-21", playtime_hours: 500 }, beforeKstMidnight).ok,
    false,
    "KST 12/20 23:59:59 시점에는 2008-12-21 생일 미경과 차단"
  );
  assert.equal(
    gmiCrypto.validateEligibility({ birth_date: "2008-12-21", playtime_hours: 500 }, atKstMidnight).ok,
    true,
    "KST 12/21 00:00:00 시점에는 2008-12-21 만 18세 통과"
  );

  // 플레이타임 경계 & 안전 파싱
  for (const badPt of [0, 100, 499, "499"]) {
    const r = gmiCrypto.validateEligibility({ birth_year: 1998, playtime_hours: badPt }, kstDec21);
    assert.equal(r.ok, false);
    assert.equal(r.code, "playtime_insufficient");
    assert.equal(r.message, gmiCrypto.PLAYTIME_BLOCK_MESSAGE);
  }
  for (const invalidPt of ["", null, undefined, NaN, -10, "-500", "abc", "500시간", 499.9, true, {}]) {
    const r = gmiCrypto.validateEligibility({ birth_year: 1998, playtime_hours: invalidPt }, kstDec21);
    assert.equal(r.ok, false);
    assert.equal(r.code, "invalid_playtime_hours");
    assert.equal(r.message, gmiCrypto.PLAYTIME_BLOCK_MESSAGE);
  }
  for (const [raw, expected] of [[500, 500], ["500", 500], [1200, 1200], ["1,200", 1200], [" 12,345 ", 12345]]) {
    const r = gmiCrypto.validateEligibility({ birth_year: 1998, playtime_hours: raw }, kstDec21);
    assert.equal(r.ok, true, `playtime ${JSON.stringify(raw)} 통과`);
    assert.equal(r.value.playtime_hours, expected);
  }
});

test("Item #642 API hard gate: POST /api/gmi/register & /api/gmi/eligibility return 400 with zero DB rows on minor or <500h", async () => {
  const h = await createHarness({ nowMs: Date.parse("2026-12-21T13:26:00Z") });
  try {
    const baseValid = {
      member_type: "batch_45_pass",
      real_name: SYNTH_NAME_A,
      phone: SYNTH_PHONE_A,
      birth_date: "1998-05-10",
      birth_year: 1998,
      playtime_hours: 500,
      pubg_nick: "GmI_Adult500",
      pubg_platform: "steam",
      privacy_agreed: true,
    };

    // 1) POST /api/gmi/register 미성년자 차단 케이스 (전부 400 + DB 0행)
    for (const override of [
      { birth_date: "2010-07-01", birth_year: 2010 },
      { birth_date: undefined, birth_year: 2010 },
      { birth_date: "2009-01-15", birth_year: 2009 },
      { birth_date: "2008-12-22", birth_year: 2008 },
      { birth_date: undefined, birth_year: 2008 },
      { age: 16 },
    ]) {
      const res = await h.req("POST", "/api/gmi/register", {
        headers: { Authorization: "Bearer tok-member-a" },
        body: { ...baseValid, ...override },
      });
      assert.equal(res.status, 400);
      assert.equal(res.json.error, "underage_blocked");
      assert.equal(res.json.message, gmiCrypto.UNDERAGE_BLOCK_MESSAGE);
      assert.equal(h.db.gmi_member_registry.length, 0, "차단 시 DB 레지스트리 insert 0건");
      assert.equal(h.db.ops_state.length, 0, "차단 시 ops_state 메타 insert 0건");
    }

    // 2) POST /api/gmi/register 플레이타임 미달/비정상 차단 케이스 (전부 400 + DB 0행)
    for (const badPt of [0, 100, 499, "", null, "abc", -5]) {
      const res = await h.req("POST", "/api/gmi/register", {
        headers: { Authorization: "Bearer tok-member-a" },
        body: { ...baseValid, playtime_hours: badPt },
      });
      assert.equal(res.status, 400);
      assert.equal(res.json.message, gmiCrypto.PLAYTIME_BLOCK_MESSAGE);
      assert.equal(h.db.gmi_member_registry.length, 0, "플레이타임 미달 시 DB insert 0건");
      assert.equal(h.db.ops_state.length, 0, "플레이타임 미달 시 ops_state insert 0건");
    }

    // 3) POST /api/gmi/eligibility 공개 사전 검증 (DB 무오염)
    const eMinor = await h.req("POST", "/api/gmi/eligibility", {
      body: { birth_year: 2010, playtime_hours: 600 },
    });
    assert.equal(eMinor.status, 400);
    assert.equal(eMinor.json.error, "underage_blocked");
    assert.equal(eMinor.json.message, gmiCrypto.UNDERAGE_BLOCK_MESSAGE);

    const ePt = await h.req("POST", "/api/gmi/eligibility", {
      body: { birth_year: 1998, playtime_hours: 100 },
    });
    assert.equal(ePt.status, 400);
    assert.equal(ePt.json.error, "playtime_insufficient");
    assert.equal(ePt.json.message, gmiCrypto.PLAYTIME_BLOCK_MESSAGE);

    const eOk = await h.req("POST", "/api/gmi/eligibility", {
      body: { birth_date: "2008-12-21", playtime_hours: "1,200" },
    });
    assert.equal(eOk.status, 200);
    assert.equal(eOk.json.eligible, true);
    assert.equal(eOk.json.playtime_hours, 1200);
    assert.equal(h.db.gmi_member_registry.length, 0, "사전 검증은 DB 행 0건 유지");

    // 4) 만 18세 생일 당일(2008-12-21) + 1,200시간 정상 등록 성공
    const okRes = await h.req("POST", "/api/gmi/register", {
      headers: { Authorization: "Bearer tok-member-a" },
      body: {
        ...baseValid,
        birth_date: "2008-12-21",
        birth_year: 2008,
        playtime_hours: "1,200",
      },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.ok, true);
    assert.equal(okRes.json.birth_year, 2008);
    assert.equal(okRes.json.playtime_hours, 1200);
    assert.equal(h.db.gmi_member_registry.length, 1);
  } finally {
    await h.close();
  }
});
