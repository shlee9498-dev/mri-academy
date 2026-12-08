"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// GmI 정식 클랜원 비상연락망 비공개 등록 API (Item #57 · DDL §115 · /clan-verify)
//
//   보안 · 방송 유출 0% 원칙:
//     · GET  /api/clan-verify/me              — 디스코드 로그인 본인 상태(실명·지역·번호 원문 절대 미반환, 마스킹 요약 + is_student 만)
//     · POST /api/clan-verify/submit          — 디스코드 로그인 본인 검증 + 입력 검증 → public.clan_member_contacts upsert
//     · GET  /api/clan-verify/export-contacts — 오너 전용(오너 JWT 또는 x-admin-key) · JSON 또는 Google Contacts CSV 반환
//     · POST /api/clan-verify/mark-synced     — 오너 전용 · Google 주소록 동기화 완료 시각(synced_to_google_at) 기록
//
//   로그 PII 금지:
//     · 서버 로그에는 실명 · 지역 · 휴대폰번호 · 전체 discord_id 를 절대 출력하지 않는다.
//     · 오직 discord_id 앞 4자리 마스킹(예: 1234…) + 상태 코드/건수만 기록한다.
// ═══════════════════════════════════════════════════════════════════════════════
const crypto = require("node:crypto");

const TABLE = "clan_member_contacts";
const KST_MS = 9 * 3600_000;
const REAL_NAME_MIN = 2;
const REAL_NAME_MAX = 20;
const REGION_MIN = 2;
const REGION_MAX = 40;
const NICK_MAX = 60;
const KR_MOBILE_RE = /^01[016789]\d{7,8}$/;
const UNSAFE_TEXT_RE = /[<>"'`\\\u0000-\u001f\u007f]/;
const REAL_NAME_ALLOWED_RE = /^[가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z\s.\-]+$/;
const PAGE_LIMIT = 5000;

// ── 순수 함수 (scripts/clan-verify.test.cjs) ──────────────────────────────────

function normalizeText(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

function charLen(str) {
  return Array.from(str).length;
}

function normalizePhone(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const digits = String(raw).replace(/\D/g, "");
  if (!KR_MOBILE_RE.test(digits)) return null;
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function validateContactInput(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const realName = normalizeText(b.real_name);
  const region = normalizeText(b.region);
  const phone = normalizePhone(b.phone);
  const consent = b.consent === true;

  if (!realName || charLen(realName) < REAL_NAME_MIN || charLen(realName) > REAL_NAME_MAX
      || UNSAFE_TEXT_RE.test(realName) || !REAL_NAME_ALLOWED_RE.test(realName)) {
    return {
      ok: false,
      code: "invalid_real_name",
      message: `본명은 ${REAL_NAME_MIN}~${REAL_NAME_MAX}자 한글 또는 영문으로 적어 주세요.`,
    };
  }
  if (!region || charLen(region) < REGION_MIN || charLen(region) > REGION_MAX || UNSAFE_TEXT_RE.test(region)) {
    return {
      ok: false,
      code: "invalid_region",
      message: `거주 지역은 ${REGION_MIN}~${REGION_MAX}자로 시·구 정도만 적어 주세요.`,
    };
  }
  if (!phone) {
    return {
      ok: false,
      code: "invalid_phone",
      message: "휴대폰 번호 형식을 다시 확인해 주세요. (예: 010-1234-5678)",
    };
  }
  if (!consent) {
    return {
      ok: false,
      code: "consent_required",
      message: "개인정보 수집·이용 동의에 체크해 주세요.",
    };
  }
  return {
    ok: true,
    value: {
      real_name: realName,
      region,
      phone,
    },
  };
}

function maskDiscordId(id) {
  const s = String(id || "").trim();
  if (!s) return "anon";
  return s.slice(0, 4) + "…";
}

function maskPhone(phone) {
  const normalized = normalizePhone(phone);
  if (!normalized) return "***-****-****";
  const parts = normalized.split("-");
  return `${parts[0]}-****-${parts[2]}`;
}

function maskName(name) {
  const chars = Array.from(normalizeText(name));
  if (chars.length === 0) return "*";
  if (chars.length === 1) return "*";
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

function maskRegion(region) {
  const clean = normalizeText(region);
  if (!clean) return "***";
  const parts = clean.split(" ");
  if (parts.length >= 2) return `${parts[0]} ***`;
  const chars = Array.from(clean);
  if (chars.length <= 2) return `${chars[0]}***`;
  return `${chars.slice(0, 2).join("")}***`;
}

function kstDateOf(isoStr) {
  if (!isoStr) return null;
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + KST_MS).toISOString().slice(0, 10);
}

function buildMaskedSummary(row) {
  if (!row) return null;
  return {
    real_name_masked: maskName(row.real_name),
    region_masked: maskRegion(row.region),
    phone_masked: maskPhone(row.phone),
  };
}

function cleanNick(raw) {
  const s = normalizeText(raw || "").replace(/[\u0000-\u001f\u007f]/g, "");
  return s ? Array.from(s).slice(0, NICK_MAX).join("") : "익명";
}

// Google 주소록 표시명 양식:
//   일반 클랜원: 본명(디코닉,클랜원)
//   수강생 겸임: 본명(디코닉,클랜원/수강생)
function formatContactName(realName, discordNick, isStudent) {
  const name = normalizeText(realName);
  const nick = cleanNick(discordNick);
  const roleTag = isStudent ? "클랜원/수강생" : "클랜원";
  return `${name}(${nick},${roleTag})`;
}

function buildExportEntry(row, studentDiscordIds) {
  const isStudent = studentDiscordIds.has(String(row.discord_id));
  const displayName = formatContactName(row.real_name, row.discord_nick, isStudent);
  const roleTag = isStudent ? "클랜원/수강생" : "클랜원";
  const groupLabel = isStudent
    ? "GmI 클랜원 ::: MRI 수강생 ::: * myContacts"
    : "GmI 클랜원 ::: * myContacts";
  return {
    discord_id: String(row.discord_id),
    discord_nick: cleanNick(row.discord_nick),
    real_name: normalizeText(row.real_name),
    region: normalizeText(row.region),
    phone: normalizePhone(row.phone) || String(row.phone || ""),
    is_student: isStudent,
    role_tag: roleTag,
    display_name: displayName,
    group_label: groupLabel,
    notes: `거주지: ${normalizeText(row.region)} | Discord: ${cleanNick(row.discord_nick)} (ID: ${row.discord_id}) | 구분: ${roleTag}`,
    consent_at: row.consent_at || null,
    updated_at: row.updated_at || null,
    synced_to_google_at: row.synced_to_google_at || null,
  };
}

// OWASP CSV 수식 주입 방어(= + - @ 탭 CR 시작 시 ' 접두) + RFC4180 이스케이프
function csvCell(v) {
  if (v == null) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Google Contacts 웹(contacts.google.com → 가져오기) 표준 CSV 헤더
const GOOGLE_CONTACTS_CSV_HEADERS = [
  "Name",
  "Given Name",
  "Group Membership",
  "Phone 1 - Type",
  "Phone 1 - Value",
  "Address 1 - Formatted",
  "Notes",
];

function toGoogleContactsCsv(entries) {
  const rows = [GOOGLE_CONTACTS_CSV_HEADERS];
  for (const e of entries) {
    rows.push([
      e.display_name,
      e.display_name,
      e.group_label,
      "Mobile",
      e.phone,
      e.region,
      e.notes,
    ]);
  }
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function isSchemaMissingError(err) {
  const status = Number(err && err.status);
  const msg = String((err && (err.body || err.message)) || "");
  return status === 404 || /PGRST205|42P01|does not exist|schema cache/i.test(msg);
}

function timingSafeKeyMatch(provided, expected) {
  const a = Buffer.from(String(provided || ""));
  const b = Buffer.from(String(expected || ""));
  if (!a.length || !b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── Express 라우트 마운트 ─────────────────────────────────────────────────────
// deps:
//   getUser(req)            → { id, name, username?, isStaff } | null
//   reqOwner(req)           → ownerUser | false | null
//   sbSelect, sbUpsert, sbPatch
//   limit(name, max, winMs)
//   resolveGuildNick?(id)   → Promise<string | null>
//   ownerKey?()             → string (CLAN_VERIFY_OWNER_KEY || OWNER_API_KEY)
//   isDbReady?()            → boolean
//   now?()                  → number (epoch ms)
//   log?                    → { log, warn, error }
function mountClanVerify(app, deps) {
  const {
    getUser,
    reqOwner,
    sbSelect,
    sbUpsert,
    sbPatch,
    limit,
  } = deps;
  const resolveGuildNick = deps.resolveGuildNick || (async () => null);
  const ownerKey = deps.ownerKey || (() => process.env.CLAN_VERIFY_OWNER_KEY || process.env.OWNER_API_KEY || "");
  const isDbReady = deps.isDbReady || (() => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY));
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const mw = (name, max, winMs) => (typeof limit === "function" ? limit(name, max, winMs) : (_req, _res, next) => next());

  function checkOwner(req) {
    const rawKey = typeof req.headers["x-admin-key"] === "string" ? req.headers["x-admin-key"].trim() : "";
    if (rawKey) {
      const expected = String(ownerKey() || "").trim();
      if (expected && timingSafeKeyMatch(rawKey, expected)) {
        return { ok: true, actor: "key" };
      }
      return { ok: false, status: 403, code: "owner_only" };
    }
    const u = getUser(req);
    if (!u) return { ok: false, status: 401, code: "login_required" };
    const owner = reqOwner(req);
    if (!owner) return { ok: false, status: 403, code: "owner_only" };
    return { ok: true, actor: maskDiscordId(owner.id) };
  }

  async function resolveNickFor(user) {
    try {
      const g = await resolveGuildNick(String(user.id));
      if (g && String(g).trim()) return cleanNick(g);
    } catch (_) { /* 봇 미연결 · 길드 밖이면 OAuth 표시명으로 폴백 */ }
    return cleanNick(user.name || user.username || "익명");
  }

  async function checkIsStudent(discordId) {
    try {
      const rows = await sbSelect(
        "students",
        `select=id&discord_id=eq.${encodeURIComponent(String(discordId))}&merged_into=is.null&limit=1`
      );
      return Array.isArray(rows) && rows.length > 0;
    } catch (_) {
      return false;
    }
  }

  // 1) 본인 제출 상태 조회 — 원문 실명·지역·번호 절대 미반환!
  app.get("/api/clan-verify/me", mw("clan_verify_me", 30, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const u = getUser(req);
    if (!u) return res.status(401).json({ error: "login_required" });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    try {
      const [contactRows, isStudent, resolvedNick] = await Promise.all([
        sbSelect(
          TABLE,
          `select=discord_id,discord_nick,real_name,region,phone,consent_at,updated_at&discord_id=eq.${encodeURIComponent(String(u.id))}&limit=1`
        ),
        checkIsStudent(u.id),
        resolveNickFor(u),
      ]);
      const row = Array.isArray(contactRows) && contactRows.length ? contactRows[0] : null;
      return res.json({
        authenticated: true,
        discord_id: String(u.id),
        discord_username: u.username || null,
        discord_nick: resolvedNick,
        submitted: !!row,
        submitted_at: row ? (row.consent_at || row.updated_at || null) : null,
        updated_at: row ? (row.updated_at || null) : null,
        submitted_date: row ? kstDateOf(row.updated_at || row.consent_at) : null,
        is_student: isStudent,
        summary: row ? buildMaskedSummary(row) : null,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[clan-verify] me ${maskDiscordId(u.id)} err ${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 2) 비상연락망 등록 / 수정(upsert)
  app.post("/api/clan-verify/submit", mw("clan_verify_submit", 10, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const u = getUser(req);
    if (!u) return res.status(401).json({ error: "login_required" });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const validated = validateContactInput(req.body);
    if (!validated.ok) {
      return res.status(400).json({ error: validated.code, message: validated.message });
    }

    try {
      const discordNick = await resolveNickFor(u);
      const ts = new Date(now()).toISOString();
      const row = {
        discord_id: String(u.id),
        discord_nick: discordNick,
        real_name: validated.value.real_name,
        region: validated.value.region,
        phone: validated.value.phone,
        consent_at: ts,
        updated_at: ts,
      };
      await sbUpsert(TABLE, row, "discord_id");
      // PII 절대 로깅 금지: discord_id 앞 4자리 + ok 만 기록
      log.log(`[clan-verify] submit ${maskDiscordId(u.id)} ok`);
      return res.json({
        ok: true,
        submitted: true,
        submitted_at: ts,
        updated_at: ts,
        submitted_date: kstDateOf(ts),
        summary: buildMaskedSummary(row),
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[clan-verify] submit ${maskDiscordId(u.id)} err ${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 3) 오너 전용 Google 주소록 동기화용 내보내기(JSON / Google Contacts CSV)
  app.get("/api/clan-verify/export-contacts", mw("clan_verify_export", 20, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const auth = checkOwner(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.code });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    try {
      const onlyUnsynced = String(req.query?.only_unsynced || "") === "1";
      const contactQuery =
        "select=discord_id,discord_nick,real_name,region,phone,consent_at,updated_at,synced_to_google_at"
        + (onlyUnsynced ? "&synced_to_google_at=is.null" : "")
        + `&order=updated_at.desc&limit=${PAGE_LIMIT}`;

      const [contacts, studentRows] = await Promise.all([
        sbSelect(TABLE, contactQuery),
        sbSelect("students", `select=discord_id&discord_id=not.is.null&merged_into=is.null&limit=${PAGE_LIMIT}`).catch(() => []),
      ]);

      const studentIds = new Set(
        (Array.isArray(studentRows) ? studentRows : [])
          .map((s) => (s && s.discord_id != null ? String(s.discord_id) : ""))
          .filter(Boolean)
      );

      const entries = (Array.isArray(contacts) ? contacts : []).map((row) => buildExportEntry(row, studentIds));
      const format = String(req.query?.format || "json").toLowerCase();
      log.log(`[clan-verify] export ${auth.actor} count=${entries.length} format=${format}`);

      if (format === "csv") {
        const ymd = kstDateOf(new Date(now()).toISOString()) || "export";
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="gmi-clan-contacts-${ymd}.csv"`);
        return res.send(toGoogleContactsCsv(entries));
      }

      return res.json({
        generated_at: new Date(now()).toISOString(),
        count: entries.length,
        contacts: entries,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[clan-verify] export ${auth.actor} err ${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 4) 오너 전용 Google 주소록 동기화 완료 시각 마킹
  app.post("/api/clan-verify/mark-synced", mw("clan_verify_sync_mark", 20, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const auth = checkOwner(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.code });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });
    if (typeof sbPatch !== "function") return res.status(503).json({ error: "unavailable" });

    const ids = Array.isArray(req.body?.discord_ids)
      ? [...new Set(req.body.discord_ids.map((x) => String(x || "").trim()).filter((x) => /^\d{15,22}$/.test(x)))]
      : [];
    if (!ids.length || ids.length > 500) {
      return res.status(400).json({ error: "invalid_discord_ids" });
    }

    try {
      const ts = new Date(now()).toISOString();
      await sbPatch(TABLE, `discord_id=in.(${ids.join(",")})`, { synced_to_google_at: ts });
      log.log(`[clan-verify] mark-synced ${auth.actor} count=${ids.length}`);
      return res.json({ ok: true, count: ids.length, synced_to_google_at: ts });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[clan-verify] mark-synced ${auth.actor} err ${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });
}

module.exports = {
  TABLE,
  REAL_NAME_MIN,
  REAL_NAME_MAX,
  REGION_MIN,
  REGION_MAX,
  GOOGLE_CONTACTS_CSV_HEADERS,
  normalizeText,
  normalizePhone,
  validateContactInput,
  maskDiscordId,
  maskPhone,
  maskName,
  maskRegion,
  kstDateOf,
  buildMaskedSummary,
  cleanNick,
  formatContactName,
  buildExportEntry,
  csvCell,
  toGoogleContactsCsv,
  mountClanVerify,
};
