"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// GmI 클랜 통합 포털(gmi.mriacademy.gg) Phase 1 — 인증·암호화 REST API
// Item #284 (Owner Muri Approved · Option 1 · 2026-12-13)
//
//   라우트:
//     · GET  /api/gmi/me              — 디스코드 로그인 본인 상태 + 마스킹 요약만 반환(타인 접근 불가)
//     · POST /api/gmi/register        — 본인(req session discord_id) 신상 AES-256-GCM 암호화 등록 + 블랙리스트/중복 탐지
//     · GET  /api/gmi/admin/summary   — 원장/승인 임원 전용(일반 회원 403) · 집계 카운터 + 마스킹 목록
//     · POST /api/gmi/admin/status    — 원장/승인 임원 전용 · 온보딩 상태 변경 + 감사 로그 기록
//     · POST /api/gmi/admin/reveal    — 원장/승인 임원 전용 · 사유 필수 1건 복호화(Cache-Control: no-store + 감사 로그 필수)
//
//   보안 · 무유출 원칙:
//     · 서버 로그·에러 페이로드·감사 로그에 평문 실명·전화번호·암호화 키·솔트 절대 출력 금지
//     · POST /api/gmi/register 는 클라이언트 전달 discord_id/status/flag 전부 무시(IDOR 원천 차단)
//     · Fail-Closed: 키/솔트 누락 또는 감사 로그 기록 실패 시 즉시 거부
// ═══════════════════════════════════════════════════════════════════════════════
const gmiCrypto = require("./gmi-portal-crypto.cjs");

const REGISTRY_TABLE = "gmi_member_registry";
const AUDIT_TABLE = "gmi_registry_audit_logs";
const OPS_STATE_TABLE = "ops_state";
const META_KEY_PREFIX = "gmi:portal:meta:";
const PAGE_LIMIT = 2000;
const REASON_MIN = 3;
const REASON_MAX = 200;

function isSchemaMissingError(err) {
  const status = Number(err && err.status);
  const msg = String((err && (err.body || err.message)) || "");
  return status === 404 || /PGRST205|42P01|does not exist|schema cache/i.test(msg);
}

function sanitizeReason(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

function cleanDiscordUsername(raw, fallback) {
  const s = gmiCrypto.normalizeText(String(raw || fallback || "member"))
    .replace(/[\u0000-\u001f\u007f]/g, "");
  return s ? Array.from(s).slice(0, 64).join("") : "member";
}

function setNoStoreHeaders(res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function parseIdSet(raw) {
  const set = new Set();
  const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
  for (const item of list) {
    const s = String(item || "").trim();
    if (s) set.add(s);
  }
  return set;
}

function extractPlaytimeHours(meta) {
  if (!meta || typeof meta !== "object") return null;
  const n = Number(meta.playtime_hours);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function buildMaskedMemberView(row, encKey, meta = null) {
  let realNameMasked = "***";
  let phoneMasked = "010-****-****";
  try {
    const ptName = gmiCrypto.decryptField(row.real_name_enc, encKey);
    realNameMasked = gmiCrypto.maskRealName(ptName);
  } catch (_) {
    realNameMasked = "***";
  }
  try {
    const ptPhone = gmiCrypto.decryptField(row.phone_enc, encKey);
    phoneMasked = gmiCrypto.maskPhone(ptPhone);
  } catch (_) {
    phoneMasked = "010-****-****";
  }
  return {
    discord_id: String(row.discord_id),
    discord_username: row.discord_username || "",
    member_type: row.member_type,
    real_name_masked: realNameMasked,
    phone_masked: phoneMasked,
    birth_year: Number(row.birth_year),
    playtime_hours: extractPlaytimeHours(meta),
    pubg_nick: row.pubg_nick || "",
    pubg_platform: row.pubg_platform,
    onboarding_status: row.onboarding_status || "submitted",
    duplicate_flag: Boolean(row.duplicate_flag),
    blacklist_flag: Boolean(row.blacklist_flag),
    flag_reason: row.flag_reason || null,
    privacy_agreed_at: row.privacy_agreed_at || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
}

/**
 * Express 라우트 마운트
 * deps:
 *   getUser(req)             -> { id, name, username?, isStaff } | null
 *   reqOwner?(req)           -> ownerUser | false | null
 *   adminDiscordIds?()       -> Iterable<string> | string (Owner + approved GmI officers)
 *   sbSelect, sbInsert, sbUpsert, sbPatch
 *   limit?(name, max, winMs)
 *   resolveGuildNick?(id)    -> Promise<string | null>
 *   encKey?()                -> string (GMI_REGISTRY_ENC_KEY)
 *   hashSalt?()              -> string (GMI_REGISTRY_HASH_SALT)
 *   blacklistDiscordIds?()   -> Iterable<string> | string
 *   blacklistPhoneHashes?()  -> Iterable<string> | string
 *   isDbReady?()             -> boolean
 *   now?()                   -> number (epoch ms)
 *   log?                     -> { log, warn, error }
 */
function mountGmiPortal(app, deps) {
  const {
    getUser,
    sbSelect,
    sbInsert,
    sbUpsert,
    sbPatch,
    limit,
  } = deps;
  const reqOwner = typeof deps.reqOwner === "function" ? deps.reqOwner : () => false;
  const resolveGuildNick = deps.resolveGuildNick || (async () => null);
  const encKeyFn = deps.encKey || (() => process.env.GMI_REGISTRY_ENC_KEY || "");
  const hashSaltFn = deps.hashSalt || (() => process.env.GMI_REGISTRY_HASH_SALT || "");
  const adminIdsFn = deps.adminDiscordIds || (() => [
    process.env.MRI_OWNER_ID || "",
    ...(process.env.GMI_OFFICER_DISCORD_IDS || "").split(","),
    ...(process.env.GMI_ADMIN_DISCORD_IDS || "").split(","),
  ]);
  const blDiscordFn = deps.blacklistDiscordIds || (() => process.env.GMI_BLACKLIST_DISCORD_IDS || "");
  const blPhoneFn = deps.blacklistPhoneHashes || (() => process.env.GMI_BLACKLIST_PHONE_HASHES || "");
  const isDbReady = deps.isDbReady || (() => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY));
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const mw = (name, max, winMs) => (typeof limit === "function" ? limit(name, max, winMs) : (_req, _res, next) => next());

  function isAdminUser(req, user) {
    if (!user || !user.id) return false;
    const allow = parseIdSet(adminIdsFn());
    if (allow.has(String(user.id))) return true;
    try {
      return Boolean(reqOwner(req));
    } catch (_) {
      return false;
    }
  }

  function requireAdmin(req) {
    const u = getUser(req);
    if (!u) return { ok: false, status: 401, code: "login_required" };
    if (!isAdminUser(req, u)) return { ok: false, status: 403, code: "admin_only" };
    return { ok: true, user: u };
  }

  function getValidatedEncKey() {
    try {
      return gmiCrypto.parseEncryptionKey(encKeyFn());
    } catch (_) {
      return null;
    }
  }

  function getValidatedHashSalt() {
    try {
      return gmiCrypto.parseHashSalt(hashSaltFn());
    } catch (_) {
      return null;
    }
  }

  async function resolveNick(user) {
    try {
      const g = await resolveGuildNick(String(user.id));
      if (g && String(g).trim()) return cleanDiscordUsername(g, user.name);
    } catch (_) { /* 길드 미가입·봇 미연결 시 OAuth 이름으로 폴백 */ }
    return cleanDiscordUsername(user.name || user.username, "클랜원");
  }

  async function writeAuditLog({ actorId, targetId, action, meta }) {
    const ts = new Date(now()).toISOString();
    const row = {
      actor_discord_id: String(actorId),
      target_discord_id: String(targetId),
      action,
      created_at: ts,
      meta_json: meta && typeof meta === "object" ? meta : {},
    };
    await sbInsert(AUDIT_TABLE, row);
    return ts;
  }

  function metaKey(discordId) {
    return META_KEY_PREFIX + String(discordId);
  }

  async function readMemberMeta(discordId) {
    try {
      const rows = await sbSelect(
        OPS_STATE_TABLE,
        `select=value&key=eq.${encodeURIComponent(metaKey(discordId))}&limit=1`
      );
      const val = Array.isArray(rows) && rows.length ? rows[0].value : null;
      return val && typeof val === "object" ? val : null;
    } catch (_) {
      return null;
    }
  }

  async function readAllMemberMetaMap() {
    const map = new Map();
    try {
      const rows = await sbSelect(
        OPS_STATE_TABLE,
        `select=key,value&key=like.${encodeURIComponent(META_KEY_PREFIX + "*")}&limit=${PAGE_LIMIT}`
      );
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r && typeof r.key === "string" && r.key.startsWith(META_KEY_PREFIX) && r.value && typeof r.value === "object") {
            map.set(r.key.slice(META_KEY_PREFIX.length), r.value);
          }
        }
      }
    } catch (_) { /* ops_state 미존재/일시 오류 시 null 폴백 */ }
    return map;
  }

  async function writeMemberMeta(discordId, playtimeHours, ts) {
    try {
      await sbUpsert(
        OPS_STATE_TABLE,
        {
          key: metaKey(discordId),
          value: {
            playtime_hours: playtimeHours,
            updated_at: ts,
          },
          updated_at: ts,
        },
        "key"
      );
    } catch (metaErr) {
      log.warn(`[gmi-portal] meta_write ${gmiCrypto.maskDiscordId(discordId)} err=${metaErr?.status || "unknown"}`);
    }
  }

  // 0) POST /api/gmi/eligibility — 가입 최소 기준(만 18세 이상 · 배그 총 플레이타임 500시간 이상) 서버 사전 검증 (DB 무기록)
  app.post("/api/gmi/eligibility", mw("gmi_eligibility", 30, 60_000), (req, res) => {
    setNoStoreHeaders(res);
    const checked = gmiCrypto.validateEligibility(req.body, now());
    if (!checked.ok) {
      return res.status(400).json({
        ok: false,
        eligible: false,
        error: checked.code,
        message: checked.message,
      });
    }
    return res.json({
      ok: true,
      eligible: true,
      min_age: gmiCrypto.MIN_JOIN_AGE,
      min_playtime_hours: gmiCrypto.MIN_PLAYTIME_HOURS,
      birth_year: checked.value.birth_year,
      playtime_hours: checked.value.playtime_hours,
    });
  });

  // 1) GET /api/gmi/me — 로그인 본인 상태 + 마스킹 필드만 반환 (타인 행 조회 불가)
  app.get("/api/gmi/me", mw("gmi_me", 40, 60_000), async (req, res) => {
    setNoStoreHeaders(res);
    const u = getUser(req);
    if (!u) return res.status(401).json({ error: "login_required" });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const uid = String(u.id);
    const admin = isAdminUser(req, u);
    try {
      const [rows, discordNick, memberMeta] = await Promise.all([
        sbSelect(
          REGISTRY_TABLE,
          `select=discord_id,discord_username,member_type,real_name_enc,phone_enc,birth_year,pubg_nick,pubg_platform,privacy_agreed_at,onboarding_status,created_at,updated_at&discord_id=eq.${encodeURIComponent(uid)}&limit=1`
        ),
        resolveNick(u),
        readMemberMeta(uid),
      ]);
      const row = Array.isArray(rows) && rows.length ? rows[0] : null;
      if (!row) {
        return res.json({
          authenticated: true,
          discord_id: uid,
          discord_username: u.username || u.name || "",
          discord_nick: discordNick,
          is_admin: admin,
          submitted: false,
          member_type: null,
          real_name_masked: null,
          phone_masked: null,
          birth_year: null,
          playtime_hours: null,
          pubg_nick: null,
          pubg_platform: null,
          onboarding_status: null,
          privacy_agreed_at: null,
          updated_at: null,
        });
      }

      const encKey = getValidatedEncKey();
      if (!encKey) {
        log.error(`[gmi-portal] me ${gmiCrypto.maskDiscordId(uid)} crypto_unavailable`);
        return res.status(503).json({ error: "crypto_unavailable" });
      }
      const masked = buildMaskedMemberView(row, encKey, memberMeta);
      return res.json({
        authenticated: true,
        discord_id: uid,
        discord_username: u.username || row.discord_username || "",
        discord_nick: discordNick,
        is_admin: admin,
        submitted: true,
        member_type: masked.member_type,
        real_name_masked: masked.real_name_masked,
        phone_masked: masked.phone_masked,
        birth_year: masked.birth_year,
        playtime_hours: masked.playtime_hours,
        pubg_nick: masked.pubg_nick,
        pubg_platform: masked.pubg_platform,
        onboarding_status: masked.onboarding_status,
        privacy_agreed_at: masked.privacy_agreed_at,
        updated_at: masked.updated_at,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[gmi-portal] me ${gmiCrypto.maskDiscordId(uid)} err=${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 2) POST /api/gmi/register — 본인 신상 AES-256-GCM 암호화 등록 (IDOR 원천 차단 + 만 18세/500시간 하드 검증)
  app.post("/api/gmi/register", mw("gmi_register", 10, 60_000), async (req, res) => {
    setNoStoreHeaders(res);
    const u = getUser(req);
    if (!u) return res.status(401).json({ error: "login_required" });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const validated = gmiCrypto.validateRegistrationInput(req.body, now());
    if (!validated.ok) {
      return res.status(400).json({ error: validated.code, message: validated.message });
    }

    const encKey = getValidatedEncKey();
    const hashSalt = getValidatedHashSalt();
    if (!encKey || !hashSalt) {
      log.error(`[gmi-portal] register ${gmiCrypto.maskDiscordId(u.id)} crypto_unavailable`);
      return res.status(503).json({ error: "crypto_unavailable", message: "보안 암호화 설정이 준비되지 않았습니다." });
    }

    const uid = String(u.id);
    const val = validated.value;
    let realNameEnc;
    let phoneEnc;
    let phoneHash;
    try {
      realNameEnc = gmiCrypto.encryptField(val.real_name, encKey);
      phoneEnc = gmiCrypto.encryptField(val.phone, encKey);
      phoneHash = gmiCrypto.computePhoneHash(val.phone, hashSalt);
    } catch (_) {
      log.error(`[gmi-portal] register ${gmiCrypto.maskDiscordId(uid)} encrypt_failed`);
      return res.status(500).json({ error: "encrypt_failed" });
    }

    try {
      const [existingSelfRows, samePhoneRows, discordNick] = await Promise.all([
        sbSelect(
          REGISTRY_TABLE,
          `select=discord_id,onboarding_status,created_at&discord_id=eq.${encodeURIComponent(uid)}&limit=1`
        ),
        sbSelect(
          REGISTRY_TABLE,
          `select=discord_id,blacklist_flag,onboarding_status&phone_hash=eq.${encodeURIComponent(phoneHash)}&limit=20`
        ),
        resolveNick(u),
      ]);

      const existingSelf = Array.isArray(existingSelfRows) && existingSelfRows.length ? existingSelfRows[0] : null;
      const risk = gmiCrypto.evaluateRiskFlags({
        discordId: uid,
        phoneHash,
        existingRowsForPhoneHash: samePhoneRows,
        blacklistDiscordIds: blDiscordFn(),
        blacklistPhoneHashes: blPhoneFn(),
      });

      // 블랙리스트는 무조건 blocked 강제; 기존 blocked 사용자는 자가 해제 불가
      let onboardingStatus = risk.recommended_status;
      if (existingSelf && existingSelf.onboarding_status === "blocked") {
        onboardingStatus = "blocked";
      }

      const ts = new Date(now()).toISOString();
      const row = {
        discord_id: uid,
        discord_username: cleanDiscordUsername(u.username || discordNick, u.name),
        member_type: val.member_type,
        real_name_enc: realNameEnc,
        phone_enc: phoneEnc,
        phone_hash: phoneHash,
        birth_year: val.birth_year,
        pubg_nick: val.pubg_nick,
        pubg_platform: val.pubg_platform,
        privacy_agreed_at: ts,
        onboarding_status: onboardingStatus,
        duplicate_flag: risk.duplicate_flag,
        blacklist_flag: risk.blacklist_flag,
        flag_reason: risk.flag_reason,
        created_at: existingSelf?.created_at || ts,
        updated_at: ts,
      };

      await sbUpsert(REGISTRY_TABLE, row, "discord_id");
      // 0-DDL 안전 저장: 비식별 플레이타임 메타데이터를 기존 ops_state JSONB 에 기록
      await writeMemberMeta(uid, val.playtime_hours, ts);

      if (risk.blacklist_flag || risk.duplicate_flag) {
        try {
          await writeAuditLog({
            actorId: "system",
            targetId: uid,
            action: risk.blacklist_flag ? "blacklist_auto_block" : "duplicate_flag",
            meta: {
              flag_reason: risk.flag_reason,
              member_type: val.member_type,
              onboarding_status: onboardingStatus,
              playtime_hours: val.playtime_hours,
            },
          });
        } catch (auditErr) {
          log.warn(`[gmi-portal] risk_audit ${gmiCrypto.maskDiscordId(uid)} err=${auditErr?.status || "unknown"}`);
        }
      }

      // 서버 로그에 평문 PII 절대 금지 (마스킹 ID + 상태만 기록)
      log.log(`[gmi-portal] register ${gmiCrypto.maskDiscordId(uid)} type=${val.member_type} status=${onboardingStatus}`);

      return res.json({
        ok: true,
        submitted: true,
        discord_id: uid,
        member_type: val.member_type,
        real_name_masked: gmiCrypto.maskRealName(val.real_name),
        phone_masked: gmiCrypto.maskPhone(val.phone),
        birth_year: val.birth_year,
        playtime_hours: val.playtime_hours,
        pubg_nick: val.pubg_nick,
        pubg_platform: val.pubg_platform,
        onboarding_status: onboardingStatus,
        privacy_agreed_at: ts,
        updated_at: ts,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[gmi-portal] register ${gmiCrypto.maskDiscordId(uid)} err=${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 3) GET /api/gmi/admin/summary — 원장/승인 임원 전용 카운터 + 마스킹 명단 (원문 미반환!)
  app.get("/api/gmi/admin/summary", mw("gmi_admin_summary", 30, 60_000), async (req, res) => {
    setNoStoreHeaders(res);
    const auth = requireAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.code });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const encKey = getValidatedEncKey();
    if (!encKey) return res.status(503).json({ error: "crypto_unavailable" });

    try {
      const [rows, metaMap] = await Promise.all([
        sbSelect(
          REGISTRY_TABLE,
          `select=discord_id,discord_username,member_type,real_name_enc,phone_enc,birth_year,pubg_nick,pubg_platform,privacy_agreed_at,onboarding_status,duplicate_flag,blacklist_flag,flag_reason,created_at,updated_at&order=updated_at.desc&limit=${PAGE_LIMIT}`
        ),
        readAllMemberMetaMap(),
      ]);
      const list = Array.isArray(rows) ? rows : [];

      const counters = {
        total: list.length,
        existing_clan: 0,
        batch_45_pass: 0,
        verified: 0,
        submitted: 0,
        blocked: 0,
        flagged: 0,
      };
      for (const r of list) {
        if (r.member_type === "existing_clan") counters.existing_clan++;
        else if (r.member_type === "batch_45_pass") counters.batch_45_pass++;
        if (r.onboarding_status === "verified") counters.verified++;
        else if (r.onboarding_status === "blocked") counters.blocked++;
        else counters.submitted++;
        if (r.duplicate_flag || r.blacklist_flag) counters.flagged++;
      }

      const filterType = typeof req.query?.member_type === "string" ? req.query.member_type.trim() : "";
      const filterStatus = typeof req.query?.onboarding_status === "string" ? req.query.onboarding_status.trim() : "";
      const onlyFlagged = String(req.query?.flagged || "") === "1" || String(req.query?.flagged || "") === "true";

      const filtered = list.filter((r) => {
        if (filterType && gmiCrypto.MEMBER_TYPES.includes(filterType) && r.member_type !== filterType) return false;
        if (filterStatus && gmiCrypto.ONBOARDING_STATUSES.includes(filterStatus) && r.onboarding_status !== filterStatus) return false;
        if (onlyFlagged && !r.duplicate_flag && !r.blacklist_flag) return false;
        return true;
      });

      const members = filtered.map((r) => buildMaskedMemberView(r, encKey, metaMap.get(String(r.discord_id)) || null));
      log.log(`[gmi-portal] admin_summary actor=${gmiCrypto.maskDiscordId(auth.user.id)} count=${members.length}`);

      return res.json({
        generated_at: new Date(now()).toISOString(),
        counters,
        members,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[gmi-portal] admin_summary actor=${gmiCrypto.maskDiscordId(auth.user.id)} err=${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 4) POST /api/gmi/admin/status — 원장/승인 임원 전용 온보딩 상태 변경 + 감사 로그
  app.post("/api/gmi/admin/status", mw("gmi_admin_status", 30, 60_000), async (req, res) => {
    setNoStoreHeaders(res);
    const auth = requireAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.code });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const b = req.body && typeof req.body === "object" ? req.body : {};
    const targetId = String(b.target_discord_id || "").trim();
    const nextStatus = typeof b.onboarding_status === "string" ? b.onboarding_status.trim() : "";
    const reason = sanitizeReason(b.reason || "").slice(0, REASON_MAX);

    if (!gmiCrypto.isValidSnowflake(targetId)) {
      return res.status(400).json({ error: "invalid_target_discord_id" });
    }
    if (!gmiCrypto.ONBOARDING_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ error: "invalid_onboarding_status" });
    }

    try {
      const existingRows = await sbSelect(
        REGISTRY_TABLE,
        `select=discord_id,onboarding_status&discord_id=eq.${encodeURIComponent(targetId)}&limit=1`
      );
      const target = Array.isArray(existingRows) && existingRows.length ? existingRows[0] : null;
      if (!target) return res.status(404).json({ error: "member_not_found" });

      const ts = new Date(now()).toISOString();
      await sbPatch(
        REGISTRY_TABLE,
        `discord_id=eq.${encodeURIComponent(targetId)}`,
        { onboarding_status: nextStatus, updated_at: ts }
      );
      await writeAuditLog({
        actorId: auth.user.id,
        targetId,
        action: "status_change",
        meta: {
          from_status: target.onboarding_status,
          to_status: nextStatus,
          reason: reason || null,
        },
      });

      log.log(
        `[gmi-portal] admin_status actor=${gmiCrypto.maskDiscordId(auth.user.id)} target=${gmiCrypto.maskDiscordId(targetId)} status=${nextStatus}`
      );
      return res.json({
        ok: true,
        target_discord_id: targetId,
        from_status: target.onboarding_status,
        onboarding_status: nextStatus,
        updated_at: ts,
        audit_logged: true,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[gmi-portal] admin_status actor=${gmiCrypto.maskDiscordId(auth.user.id)} err=${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });

  // 5) POST /api/gmi/admin/reveal — 원장/승인 임원 전용 1건 평문 열람 (사유 필수 · 감사 로그 선기록 · no-store)
  app.post("/api/gmi/admin/reveal", mw("gmi_admin_reveal", 15, 60_000), async (req, res) => {
    setNoStoreHeaders(res);
    const auth = requireAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.code });
    if (!isDbReady()) return res.status(503).json({ error: "unavailable" });

    const b = req.body && typeof req.body === "object" ? req.body : {};
    const targetId = String(b.target_discord_id || "").trim();
    const reason = sanitizeReason(b.reason || "");

    if (!gmiCrypto.isValidSnowflake(targetId)) {
      return res.status(400).json({ error: "invalid_target_discord_id" });
    }
    if (Array.from(reason).length < REASON_MIN || Array.from(reason).length > REASON_MAX) {
      return res.status(400).json({
        error: "reason_required",
        message: `열람 사유를 ${REASON_MIN}~${REASON_MAX}자로 입력해야 합니다.`,
      });
    }

    const encKey = getValidatedEncKey();
    if (!encKey) return res.status(503).json({ error: "crypto_unavailable" });

    try {
      const [rows, memberMeta] = await Promise.all([
        sbSelect(
          REGISTRY_TABLE,
          `select=discord_id,discord_username,member_type,real_name_enc,phone_enc,birth_year,pubg_nick,pubg_platform,onboarding_status,duplicate_flag,blacklist_flag,flag_reason&discord_id=eq.${encodeURIComponent(targetId)}&limit=1`
        ),
        readMemberMeta(targetId),
      ]);
      const target = Array.isArray(rows) && rows.length ? rows[0] : null;
      if (!target) return res.status(404).json({ error: "member_not_found" });

      let realName;
      let phone;
      try {
        realName = gmiCrypto.decryptField(target.real_name_enc, encKey);
        phone = gmiCrypto.decryptField(target.phone_enc, encKey);
      } catch (_) {
        log.error(`[gmi-portal] admin_reveal actor=${gmiCrypto.maskDiscordId(auth.user.id)} target=${gmiCrypto.maskDiscordId(targetId)} decrypt_failed`);
        return res.status(500).json({ error: "decrypt_failed" });
      }

      // Fail-Closed: 감사 로그 기록 성공 후에만 평문 응답 반환 (감사 로그에 평문 PII 절대 미포함)
      let revealedAt;
      try {
        revealedAt = await writeAuditLog({
          actorId: auth.user.id,
          targetId,
          action: "reveal_pii",
          meta: {
            reason,
            fields: ["real_name", "phone"],
          },
        });
      } catch (auditErr) {
        log.error(`[gmi-portal] admin_reveal actor=${gmiCrypto.maskDiscordId(auth.user.id)} audit_failed=${auditErr?.status || "unknown"}`);
        return res.status(502).json({ error: "audit_log_failed" });
      }

      // 서버 콘솔에는 마스킹 ID 와 ok 만 기록 (평문 실명·번호 절대 출력 금지)
      log.log(`[gmi-portal] admin_reveal actor=${gmiCrypto.maskDiscordId(auth.user.id)} target=${gmiCrypto.maskDiscordId(targetId)} ok`);

      return res.json({
        ok: true,
        target_discord_id: targetId,
        discord_username: target.discord_username || "",
        member_type: target.member_type,
        real_name: realName,
        phone,
        birth_year: Number(target.birth_year),
        playtime_hours: extractPlaytimeHours(memberMeta),
        pubg_nick: target.pubg_nick || "",
        pubg_platform: target.pubg_platform,
        onboarding_status: target.onboarding_status,
        duplicate_flag: Boolean(target.duplicate_flag),
        blacklist_flag: Boolean(target.blacklist_flag),
        flag_reason: target.flag_reason || null,
        audit_logged: true,
        revealed_at: revealedAt,
      });
    } catch (e) {
      if (isSchemaMissingError(e)) return res.status(503).json({ error: "schema_missing" });
      log.error(`[gmi-portal] admin_reveal actor=${gmiCrypto.maskDiscordId(auth.user.id)} err=${e?.status || "unknown"}`);
      return res.status(502).json({ error: "db_error" });
    }
  });
}

module.exports = {
  REGISTRY_TABLE,
  AUDIT_TABLE,
  OPS_STATE_TABLE,
  META_KEY_PREFIX,
  REASON_MIN,
  REASON_MAX,
  isSchemaMissingError,
  sanitizeReason,
  buildMaskedMemberView,
  mountGmiPortal,
};
