// node --test scripts/clan-verify.test.cjs — GmI 정식 클랜원 비상연락망 비공개 등록 API + Google 주소록 동기화 시험 (Item #57)
//   ① 입력 검증(본명 2~20자 · 거주지 2~40자 · 한국 휴대폰 정규식 · 동의 필수)
//   ② 마스킹(전화번호 · 본명 · 거주지 · discord_id) + GET /me · POST /submit 원문 PII 미노출
//   ③ 오너 전용 export-contacts · mark-synced 권한 엄격 차단(401/403) + 오너 JWT / x-admin-key 통과
//   ④ students 교차대조: 본명(디코닉,클랜원) vs 본명(디코닉,클랜원/수강생) + Google Contacts CSV + OWASP 수식 방어
//   ⑤ 서버 로그 PII 원문 미출력 검증(discord_id 앞 4자리 + ok 만)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

const cv = require("../clan-verify.cjs");
const syncCli = require("./clan-contacts-sync.cjs");

const FIXED_NOW = Date.parse("2026-12-03T07:30:00+09:00");

// ── 가짜 PostgREST + Express 테스트 하네스 ────────────────────────────────────
function createHarness({ contacts = [], students = [], schemaMissing = false, ownerKey = "test-owner-secret-key" } = {}) {
  const db = {
    clan_member_contacts: contacts.map((r) => ({ ...r })),
    students: students.map((r) => ({ ...r })),
  };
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
    if (expr.startsWith("in.(") && expr.endsWith(")")) {
      const set = expr.slice(4, -1).split(",");
      return set.includes(String(val));
    }
    return true;
  }

  async function sbSelect(table, query) {
    if (schemaMissing && table === "clan_member_contacts") {
      const err = new Error("supabase_select_404 · PGRST205");
      err.status = 404;
      err.body = "PGRST205";
      throw err;
    }
    const rows = db[table] || [];
    const filters = parseFilters(query);
    return rows.filter((r) => filters.every((f) => matchRow(r, f))).map((r) => ({ ...r }));
  }

  async function sbUpsert(table, row, onConflict) {
    if (schemaMissing && table === "clan_member_contacts") {
      const err = new Error("supabase_upsert_404 · PGRST205");
      err.status = 404;
      err.body = "PGRST205";
      throw err;
    }
    const rows = db[table] || (db[table] = []);
    const key = onConflict || "discord_id";
    const idx = rows.findIndex((r) => String(r[key]) === String(row[key]));
    const saved = { synced_to_google_at: null, ...row };
    if (idx >= 0) {
      saved.synced_to_google_at = rows[idx].synced_to_google_at ?? null;
      rows[idx] = saved;
    } else {
      rows.push(saved);
    }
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

  const USERS = {
    "tok-member": { id: "111122223333444455", name: "홍길동닉", username: "gildong_pubg", isStaff: false },
    "tok-student": { id: "222233334444555566", name: "김영희닉", username: "younghee_gmi", isStaff: false },
    "tok-staff": { id: "333344445555666677", name: "트레이너A", username: "trainer_a", isStaff: true },
    "tok-owner": { id: "999988887777666655", name: "이무리", username: "muri_owner", isStaff: true },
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

  const app = express();
  app.use(express.json());
  cv.mountClanVerify(app, {
    getUser,
    reqOwner,
    sbSelect,
    sbUpsert,
    sbPatch,
    limit: () => (_req, _res, next) => next(),
    resolveGuildNick: async (id) => (id === "111122223333444455" ? "GmI_길동" : null),
    ownerKey: () => ownerKey,
    isDbReady: () => true,
    now: () => FIXED_NOW,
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

// ── 1. 순수 함수: 입력 검증 & 포맷팅 ──────────────────────────────────────────
test("normalizePhone & validateContactInput — 정상 입력 통과 및 하이픈 정규화", () => {
  assert.equal(cv.normalizePhone("01012345678"), "010-1234-5678");
  assert.equal(cv.normalizePhone("010-1234-5678"), "010-1234-5678");
  assert.equal(cv.normalizePhone("010 9876 5432"), "010-9876-5432");
  assert.equal(cv.normalizePhone("0111234567"), "011-123-4567");
  assert.equal(cv.normalizePhone("02-1234-5678"), null);
  assert.equal(cv.normalizePhone("010-123-456"), null);

  const ok = cv.validateContactInput({
    real_name: "  김민수  ",
    region: "  서울   강남구 ",
    phone: "01099887766",
    consent: true,
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, {
    real_name: "김민수",
    region: "서울 강남구",
    phone: "010-9988-7766",
  });
});

test("validateContactInput — 잘못된 본명·거주지·전화번호·동의 미체크 차단", () => {
  assert.equal(cv.validateContactInput({ real_name: "김", region: "서울 강남구", phone: "01012345678", consent: true }).code, "invalid_real_name");
  assert.equal(cv.validateContactInput({ real_name: "가".repeat(21), region: "서울 강남구", phone: "01012345678", consent: true }).code, "invalid_real_name");
  assert.equal(cv.validateContactInput({ real_name: "12345", region: "서울 강남구", phone: "01012345678", consent: true }).code, "invalid_real_name");
  assert.equal(cv.validateContactInput({ real_name: "<script>", region: "서울 강남구", phone: "01012345678", consent: true }).code, "invalid_real_name");

  assert.equal(cv.validateContactInput({ real_name: "홍길동", region: "서", phone: "01012345678", consent: true }).code, "invalid_region");
  assert.equal(cv.validateContactInput({ real_name: "홍길동", region: "가".repeat(41), phone: "01012345678", consent: true }).code, "invalid_region");

  assert.equal(cv.validateContactInput({ real_name: "홍길동", region: "서울 강남구", phone: "02-555-1234", consent: true }).code, "invalid_phone");
  assert.equal(cv.validateContactInput({ real_name: "홍길동", region: "서울 강남구", phone: "010-1234-5678", consent: false }).code, "consent_required");
  assert.equal(cv.validateContactInput({ real_name: "홍길동", region: "서울 강남구", phone: "010-1234-5678", consent: "true" }).code, "consent_required");
});

// ── 2. 순수 함수: 마스킹 & Google Contacts 표시명 양식 ────────────────────────
test("마스킹 함수 — 원문 숨김 확인", () => {
  assert.equal(cv.maskPhone("010-1234-5678"), "010-****-5678");
  assert.equal(cv.maskPhone("01012349876"), "010-****-9876");
  assert.equal(cv.maskName("홍길동"), "홍*동");
  assert.equal(cv.maskName("김철"), "김*");
  assert.equal(cv.maskName("남궁민수"), "남**수");
  assert.equal(cv.maskRegion("서울 강남구"), "서울 ***");
  assert.equal(cv.maskRegion("부산광역시 해운대구"), "부산광역시 ***");
  assert.equal(cv.maskDiscordId("111122223333444455"), "1111…");
});

test("formatContactName & toGoogleContactsCsv — 클랜원 vs 클랜원/수강생 + CSV 수식 방어", () => {
  assert.equal(cv.formatContactName("홍길동", "GmI_길동", false), "홍길동(GmI_길동,클랜원)");
  assert.equal(cv.formatContactName("김영희", "영희닉", true), "김영희(영희닉,클랜원/수강생)");

  // OWASP CSV formula injection 방어
  assert.equal(cv.csvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(cv.csvCell("+1234"), "'+1234");
  assert.equal(cv.csvCell("010-1234-5678"), "010-1234-5678");

  const entries = [
    cv.buildExportEntry(
      { discord_id: "111122223333444455", discord_nick: "GmI_길동", real_name: "홍길동", region: "서울 강남구", phone: "010-1111-2222" },
      new Set(["222233334444555566"])
    ),
    cv.buildExportEntry(
      { discord_id: "222233334444555566", discord_nick: "영희닉", real_name: "김영희", region: "부산 해운대구", phone: "010-3333-4444" },
      new Set(["222233334444555566"])
    ),
  ];
  const csv = cv.toGoogleContactsCsv(entries);
  assert.ok(csv.startsWith("\uFEFFName,Given Name,Group Membership,Phone 1 - Type,Phone 1 - Value,Address 1 - Formatted,Notes\r\n"));
  assert.ok(csv.includes('"홍길동(GmI_길동,클랜원)"'));
  assert.ok(csv.includes('"김영희(영희닉,클랜원/수강생)"'));
  assert.ok(csv.includes("GmI 클랜원 ::: * myContacts"));
  assert.ok(csv.includes("GmI 클랜원 ::: MRI 수강생 ::: * myContacts"));
});

// ── 3. 라우트 통합: GET /me · POST /submit · 재방문 upsert · PII 미노출 ───────
test("GET /me & POST /submit — 로그인 검증 · upsert · 응답/로그 PII 0% 노출", async () => {
  const h = await createHarness({
    students: [
      { id: 10, discord_id: "222233334444555566", merged_into: null },
      { id: 11, discord_id: "111122223333444455", merged_into: 10 }, // 합쳐진 행은 수강생 아님
    ],
  });
  try {
    // 비로그인 401
    const unauthMe = await h.req("GET", "/api/clan-verify/me");
    assert.equal(unauthMe.status, 401);
    const unauthPost = await h.req("POST", "/api/clan-verify/submit", {
      body: { real_name: "홍길동", region: "서울 강남구", phone: "01012345678", consent: true },
    });
    assert.equal(unauthPost.status, 401);

    // 최초 조회 (미제출)
    const me1 = await h.req("GET", "/api/clan-verify/me", {
      headers: { Authorization: "Bearer tok-member" },
    });
    assert.equal(me1.status, 200);
    assert.equal(me1.headers.get("cache-control"), "no-store");
    assert.equal(me1.json.submitted, false);
    assert.equal(me1.json.discord_nick, "GmI_길동");
    assert.equal(me1.json.discord_username, "gildong_pubg");
    assert.equal(me1.json.is_student, false);
    assert.equal(me1.json.summary, null);

    // 최초 제출
    const rawName = "박민재";
    const rawRegion = "경기 수원시 영통구";
    const rawPhone = "010-7788-9900";
    const sub1 = await h.req("POST", "/api/clan-verify/submit", {
      headers: { Authorization: "Bearer tok-member" },
      body: { real_name: rawName, region: rawRegion, phone: "01077889900", consent: true },
    });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.json.ok, true);
    assert.equal(sub1.json.submitted_date, "2026-12-03");
    assert.deepEqual(sub1.json.summary, {
      real_name_masked: "박*재",
      region_masked: "경기 ***",
      phone_masked: "010-****-9900",
    });

    // 응답 JSON 원문 PII 0% 검증
    assert.equal(sub1.text.includes(rawName), false);
    assert.equal(sub1.text.includes(rawRegion), false);
    assert.equal(sub1.text.includes(rawPhone), false);
    assert.equal(sub1.text.includes("7788"), false);

    // 재방문 조회 — 마스킹된 요약만 반환
    const me2 = await h.req("GET", "/api/clan-verify/me", {
      headers: { Authorization: "Bearer tok-member" },
    });
    assert.equal(me2.status, 200);
    assert.equal(me2.json.submitted, true);
    assert.equal(me2.json.submitted_date, "2026-12-03");
    assert.deepEqual(me2.json.summary, {
      real_name_masked: "박*재",
      region_masked: "경기 ***",
      phone_masked: "010-****-9900",
    });
    assert.equal(me2.text.includes(rawName), false);
    assert.equal(me2.text.includes(rawRegion), false);
    assert.equal(me2.text.includes("7788"), false);

    // 재제출(덮어쓰기 upsert) — 같은 discord_id 행이 1건으로 유지
    const sub2 = await h.req("POST", "/api/clan-verify/submit", {
      headers: { Authorization: "Bearer tok-member" },
      body: { real_name: "박민수", region: "부산 해운대구", phone: "010-2233-4455", consent: true },
    });
    assert.equal(sub2.status, 200);
    assert.equal(h.db.clan_member_contacts.length, 1);
    assert.equal(h.db.clan_member_contacts[0].phone, "010-2233-4455");
    assert.equal(sub2.json.summary.phone_masked, "010-****-4455");

    // 서버 로그 PII 미노출 검증 — 오직 discord_id 앞 4자리 + ok 만
    assert.ok(h.logs.length >= 2);
    for (const line of h.logs) {
      assert.equal(line.includes(rawName), false, `로그에 실명 노출: ${line}`);
      assert.equal(line.includes("박민수"), false, `로그에 실명 노출: ${line}`);
      assert.equal(line.includes(rawRegion), false, `로그에 지역 노출: ${line}`);
      assert.equal(line.includes("해운대구"), false, `로그에 지역 노출: ${line}`);
      assert.equal(line.includes("7788"), false, `로그에 번호 노출: ${line}`);
      assert.equal(line.includes("2233"), false, `로그에 번호 노출: ${line}`);
      assert.equal(line.includes("111122223333444455"), false, `로그에 전체 discord_id 노출: ${line}`);
    }
    assert.ok(h.logs.some((l) => l === "[clan-verify] submit 1111… ok"));
  } finally {
    await h.close();
  }
});

// ── 4. 오너 전용 export-contacts & mark-synced 권한 차단(401/403) + 교차대조 ──
test("GET /export-contacts & POST /mark-synced — 비오너 401/403 엄격 차단 · 오너 JSON/CSV · 교차대조", async () => {
  const h = await createHarness({
    contacts: [
      {
        discord_id: "111122223333444455",
        discord_nick: "GmI_길동",
        real_name: "홍길동",
        region: "서울 강남구",
        phone: "010-1234-5678",
        consent_at: "2026-12-03T01:00:00.000Z",
        updated_at: "2026-12-03T01:00:00.000Z",
        synced_to_google_at: null,
      },
      {
        discord_id: "222233334444555566",
        discord_nick: "영희닉",
        real_name: "김영희",
        region: "부산 해운대구",
        phone: "010-8765-4321",
        consent_at: "2026-12-03T02:00:00.000Z",
        updated_at: "2026-12-03T02:00:00.000Z",
        synced_to_google_at: "2026-12-03T02:10:00.000Z",
      },
    ],
    students: [
      { id: 101, discord_id: "222233334444555566", merged_into: null },
    ],
  });
  try {
    // 1) 미인증 → 401
    assert.equal((await h.req("GET", "/api/clan-verify/export-contacts")).status, 401);
    assert.equal((await h.req("POST", "/api/clan-verify/mark-synced", { body: { discord_ids: ["111122223333444455"] } })).status, 401);

    // 2) 일반 클랜원 JWT → 403
    assert.equal((await h.req("GET", "/api/clan-verify/export-contacts", {
      headers: { Authorization: "Bearer tok-member" },
    })).status, 403);

    // 3) 오너 아닌 스태프(트레이너) JWT → 403
    assert.equal((await h.req("GET", "/api/clan-verify/export-contacts", {
      headers: { Authorization: "Bearer tok-staff" },
    })).status, 403);

    // 4) 잘못된 x-admin-key → 403
    assert.equal((await h.req("GET", "/api/clan-verify/export-contacts", {
      headers: { "x-admin-key": "wrong-key" },
    })).status, 403);

    // 5) 오너 JWT → 200 JSON + students 교차대조
    const expJson = await h.req("GET", "/api/clan-verify/export-contacts", {
      headers: { Authorization: "Bearer tok-owner" },
    });
    assert.equal(expJson.status, 200);
    assert.equal(expJson.json.count, 2);
    const byId = Object.fromEntries(expJson.json.contacts.map((c) => [c.discord_id, c]));
    assert.equal(byId["111122223333444455"].display_name, "홍길동(GmI_길동,클랜원)");
    assert.equal(byId["111122223333444455"].is_student, false);
    assert.equal(byId["222233334444555566"].display_name, "김영희(영희닉,클랜원/수강생)");
    assert.equal(byId["222233334444555566"].is_student, true);

    // 6) 오너 x-admin-key + format=csv + only_unsynced=1
    const expCsv = await h.req("GET", "/api/clan-verify/export-contacts?format=csv&only_unsynced=1", {
      headers: { "x-admin-key": "test-owner-secret-key" },
    });
    assert.equal(expCsv.status, 200);
    assert.match(expCsv.headers.get("content-type"), /text\/csv/i);
    assert.match(expCsv.headers.get("content-disposition"), /gmi-clan-contacts-2026-12-03\.csv/);
    assert.ok(expCsv.text.includes("홍길동(GmI_길동,클랜원)"));
    assert.equal(expCsv.text.includes("김영희"), false);

    // 7) 오너 mark-synced → synced_to_google_at 기록
    const mark = await h.req("POST", "/api/clan-verify/mark-synced", {
      headers: { "x-admin-key": "test-owner-secret-key" },
      body: { discord_ids: ["111122223333444455"] },
    });
    assert.equal(mark.status, 200);
    assert.equal(mark.json.count, 1);
    assert.ok(h.db.clan_member_contacts.find((r) => r.discord_id === "111122223333444455").synced_to_google_at);

    // export 로그에도 PII 원문 0% 확인
    for (const line of h.logs) {
      assert.equal(line.includes("홍길동"), false);
      assert.equal(line.includes("김영희"), false);
      assert.equal(line.includes("010-1234-5678"), false);
    }
  } finally {
    await h.close();
  }
});

// ── 5. DDL 미실행 시 503 schema_missing degrade ──────────────────────────────
test("DDL 미실행(PGRST205) 시 503 schema_missing 으로 안전 응답", async () => {
  const h = await createHarness({ schemaMissing: true });
  try {
    const me = await h.req("GET", "/api/clan-verify/me", {
      headers: { Authorization: "Bearer tok-member" },
    });
    assert.equal(me.status, 503);
    assert.equal(me.json.error, "schema_missing");

    const sub = await h.req("POST", "/api/clan-verify/submit", {
      headers: { Authorization: "Bearer tok-member" },
      body: { real_name: "홍길동", region: "서울 강남구", phone: "01012345678", consent: true },
    });
    assert.equal(sub.status, 503);
    assert.equal(sub.json.error, "schema_missing");
  } finally {
    await h.close();
  }
});

// ── 6. Google 주소록 동기화 CLI 헬퍼 검증 ─────────────────────────────────────
test("clan-contacts-sync — CLI 인자 파싱 및 Google People API payload 생성", () => {
  const parsed = syncCli.parseCliArgs(["--mode", "people-api", "--only-unsynced", "--mark-synced", "--dry-run"]);
  assert.equal(parsed.mode, "people-api");
  assert.equal(parsed.onlyUnsynced, true);
  assert.equal(parsed.markSynced, true);
  assert.equal(parsed.dryRun, true);

  const payload = syncCli.buildPeoplePayload({
    display_name: "김영희(영희닉,클랜원/수강생)",
    phone: "010-8765-4321",
    region: "부산 해운대구",
    notes: "거주지: 부산 해운대구 | 구분: 클랜원/수강생",
  });
  assert.equal(payload.names[0].givenName, "김영희(영희닉,클랜원/수강생)");
  assert.equal(payload.phoneNumbers[0].value, "010-8765-4321");
  assert.equal(payload.addresses[0].formattedValue, "부산 해운대구");
});
