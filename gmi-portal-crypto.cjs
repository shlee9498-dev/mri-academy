"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// GmI 클랜 포털(gmi.mriacademy.gg) Phase 1 — AES-256-GCM 암호화 · 마스킹 · 블랙리스트 모듈
// Item #284 (2026-12-13)
//
//   보안 원칙:
//     · AES-256-GCM (랜덤 12바이트 IV + 16바이트 AuthTag · 포맷 v1:<iv_b64>:<tag_b64>:<ct_b64>)
//     · Fail-Closed: GMI_REGISTRY_ENC_KEY / GMI_REGISTRY_HASH_SALT 미설정·오류 시 즉시 실패
//     · 에러 메시지/반환값에 평문 PII(실명·전화번호) 및 키/솔트 원문 절대 포함 금지
//     · 영구 블랙리스트(338410761577693184 덕구) + 환경변수/DB 목록 + 중복 phone_hash 자동 플래그
// ═══════════════════════════════════════════════════════════════════════════════
const crypto = require("node:crypto");

const ENC_VERSION = "v1";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;

const MEMBER_TYPES = Object.freeze(["existing_clan", "batch_45_pass"]);
const PUBG_PLATFORMS = Object.freeze(["steam", "kakao"]);
const ONBOARDING_STATUSES = Object.freeze(["submitted", "verified", "blocked"]);
const BIRTH_YEAR_MIN = 1940;
const BIRTH_YEAR_MAX = 2015;
const MIN_JOIN_AGE = 18;
const MIN_PLAYTIME_HOURS = 500;
const MAX_PLAYTIME_HOURS = 200000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const REAL_NAME_MIN = 2;
const REAL_NAME_MAX = 20;
const PUBG_NICK_MIN = 2;
const PUBG_NICK_MAX = 32;

// 2026-12-21 확정 GmI 가입 최소 기준 차단 안내 정본 (중점 0개)
const UNDERAGE_BLOCK_MESSAGE =
  "죄송합니다! GmI 클랜은 만 18세 이상 성인분들만 가입 신청이 가능합니다. 성인이 되신 후 다시 찾아와 주세요!";
const PLAYTIME_BLOCK_MESSAGE =
  "죄송합니다! GmI 클랜은 원활한 합게임을 위해 배그 총 플레이타임 500시간 이상부터 가입 신청이 가능합니다. 플레이타임을 채우신 뒤 편하게 다시 신청해 주세요!";

// 영구 블랙리스트 Discord Snowflake ID (덕구 포함 — 해제 불가 하드 가드)
const PERMANENT_BLACKLIST_DISCORD_IDS = Object.freeze([
  "338410761577693184",
]);

const UNSAFE_TEXT_RE = /[<>"'`\\\u0000-\u001f\u007f]/;
const REAL_NAME_ALLOWED_RE = /^[가-힣a-zA-Z\s.\-]+$/;
const PUBG_NICK_ALLOWED_RE = /^[A-Za-z0-9_.\-가-힣]+$/;
const PHONE_CHARS_RE = /^[0-9\-\s.]+$/;
const KR_010_RE = /^010\d{8}$/;
const SNOWFLAKE_RE = /^\d{15,22}$/;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

function normalizeText(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

function charLen(str) {
  return Array.from(str).length;
}

/**
 * 32바이트 AES-256 키 파싱 (64자리 hex 또는 base64/base64url 또는 Buffer).
 * Fail-Closed: 누락·길이 불일치 시 키 원문을 노출하지 않고 에러 throw.
 */
function parseEncryptionKey(rawKey) {
  if (Buffer.isBuffer(rawKey)) {
    if (rawKey.length === KEY_BYTES) return Buffer.from(rawKey);
    const err = new Error("enc_key_invalid");
    err.code = "ENC_KEY_INVALID";
    throw err;
  }
  const s = typeof rawKey === "string" ? rawKey.trim() : "";
  if (!s) {
    const err = new Error("enc_key_missing");
    err.code = "ENC_KEY_MISSING";
    throw err;
  }
  if (HEX_64_RE.test(s)) {
    return Buffer.from(s, "hex");
  }
  // Base64 / Base64url 검증 (엄격: 공백·비정상 문자 불허, 정확히 32바이트 디코딩)
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) {
    const normalized = s.replace(/-/g, "+").replace(/_/g, "/");
    const buf = Buffer.from(normalized, "base64");
    if (buf.length === KEY_BYTES) return buf;
  }
  const err = new Error("enc_key_invalid");
  err.code = "ENC_KEY_INVALID";
  throw err;
}

/**
 * HMAC-SHA256 솔트 검증 (Fail-Closed).
 */
function parseHashSalt(rawSalt) {
  const s = typeof rawSalt === "string" ? rawSalt.trim() : "";
  if (!s) {
    const err = new Error("hash_salt_missing");
    err.code = "HASH_SALT_MISSING";
    throw err;
  }
  return s;
}

/**
 * AES-256-GCM 필드 암호화 → `v1:<iv_b64>:<tag_b64>:<ct_b64>`
 */
function encryptField(plaintext, rawKey) {
  const keyBuf = parseEncryptionKey(rawKey);
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    const err = new Error("plaintext_required");
    err.code = "PLAINTEXT_REQUIRED";
    throw err;
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, iv, { authTagLength: AUTH_TAG_BYTES });
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_VERSION}:${iv.toString("base64")}:${tag.toString("base64")}:${ct.toString("base64")}`;
}

/**
 * AES-256-GCM 필드 복호화 — 키 오류·태그 변조·포맷 오류 시 안전 에러만 throw (Fail-Closed).
 */
function decryptField(encoded, rawKey) {
  const keyBuf = parseEncryptionKey(rawKey);
  if (typeof encoded !== "string" || !encoded) {
    const err = new Error("decrypt_failed");
    err.code = "DECRYPT_FAILED";
    throw err;
  }
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== ENC_VERSION) {
    const err = new Error("decrypt_failed");
    err.code = "DECRYPT_FAILED";
    throw err;
  }
  try {
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const ct = Buffer.from(parts[3], "base64");
    if (iv.length !== IV_BYTES || tag.length !== AUTH_TAG_BYTES || ct.length === 0) {
      throw new Error("invalid_envelope");
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, iv, { authTagLength: AUTH_TAG_BYTES });
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return pt.toString("utf8");
  } catch (_) {
    const err = new Error("decrypt_failed");
    err.code = "DECRYPT_FAILED";
    throw err;
  }
}

/**
 * 한국 010 휴대폰 번호 엄격 정규화 → `010-XXXX-XXXX` 또는 null
 */
function normalizeKoreanPhone(raw) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s || !PHONE_CHARS_RE.test(s)) return null;
  const digits = s.replace(/\D/g, "");
  if (!KR_010_RE.test(digits)) return null;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
}

/**
 * 정규화된 휴대폰 번호의 HMAC-SHA256 해시 계산 (중복·블랙리스트 탐지용).
 */
function computePhoneHash(rawPhone, rawSalt) {
  const salt = parseHashSalt(rawSalt);
  const normalized = normalizeKoreanPhone(rawPhone);
  if (!normalized) {
    const err = new Error("invalid_phone");
    err.code = "INVALID_PHONE";
    throw err;
  }
  return crypto.createHmac("sha256", salt).update(normalized, "utf8").digest("hex");
}

/**
 * 실명 마스킹: '홍길동' -> '홍*동', '홍길' -> '홍*', '남궁길동' -> '남**동'
 */
function maskRealName(name) {
  const chars = Array.from(normalizeText(name));
  if (chars.length <= 1) return "*";
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

/**
 * 휴대폰 마스킹: '010-1234-5678' -> '010-****-5678'
 */
function maskPhone(phone) {
  const normalized = normalizeKoreanPhone(phone);
  if (!normalized) return "010-****-****";
  const parts = normalized.split("-");
  return `${parts[0]}-****-${parts[2]}`;
}

/**
 * 로그용 Discord ID 앞 4자리 마스킹 (PII/전체 ID 노출 차단)
 */
function maskDiscordId(id) {
  const s = String(id || "").trim();
  if (!s) return "anon";
  return s.slice(0, 4) + "…";
}

function parseCsvIds(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(",");
  return list.map((x) => String(x || "").trim()).filter(Boolean);
}

function getBlacklistDiscordIds(envIds, extraIds) {
  const set = new Set(PERMANENT_BLACKLIST_DISCORD_IDS);
  for (const id of parseCsvIds(envIds)) set.add(id);
  for (const id of parseCsvIds(extraIds)) set.add(id);
  return set;
}

function getBlacklistPhoneHashes(envHashes, extraHashes) {
  const set = new Set();
  for (const h of parseCsvIds(envHashes)) set.add(h.toLowerCase());
  for (const h of parseCsvIds(extraHashes)) set.add(h.toLowerCase());
  return set;
}

/**
 * 블랙리스트(영구 ID + env/DB 설정 + 블랙리스트 연동 번호) 및 중복 phone_hash 판정.
 * 반환 flag_reason 에는 평문 PII 를 절대 담지 않는다.
 */
function evaluateRiskFlags({
  discordId,
  phoneHash,
  existingRowsForPhoneHash = [],
  blacklistDiscordIds,
  blacklistPhoneHashes,
} = {}) {
  const uid = String(discordId || "").trim();
  const pHash = String(phoneHash || "").trim().toLowerCase();
  const blDiscord = blacklistDiscordIds instanceof Set
    ? new Set([...PERMANENT_BLACKLIST_DISCORD_IDS, ...blacklistDiscordIds])
    : getBlacklistDiscordIds(blacklistDiscordIds);
  const blPhones = blacklistPhoneHashes instanceof Set
    ? blacklistPhoneHashes
    : getBlacklistPhoneHashes(blacklistPhoneHashes);

  const otherRows = (Array.isArray(existingRowsForPhoneHash) ? existingRowsForPhoneHash : [])
    .filter((r) => r && String(r.discord_id || "").trim() !== uid);

  let blacklistFlag = false;
  let duplicateFlag = false;
  const reasons = [];

  if (uid && blDiscord.has(uid)) {
    blacklistFlag = true;
    reasons.push("blacklist_discord_id");
  }
  if (pHash && blPhones.has(pHash)) {
    blacklistFlag = true;
    reasons.push("blacklist_phone_hash");
  }
  if (otherRows.length > 0) {
    duplicateFlag = true;
    reasons.push("duplicate_phone_hash");
    if (otherRows.some((r) => r.blacklist_flag === true || blDiscord.has(String(r.discord_id || "").trim()))) {
      blacklistFlag = true;
      reasons.push("blacklist_linked_phone");
    }
  }

  return {
    duplicate_flag: duplicateFlag,
    blacklist_flag: blacklistFlag,
    flag_reason: reasons.length ? reasons.join(",") : null,
    recommended_status: blacklistFlag ? "blocked" : "submitted",
  };
}

function getKstDateParts(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

/**
 * 생년월일 문자열 엄격 파싱 (YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD).
 * 실제 달력에 존재하지 않는 날짜(예: 2007-02-29, 2008-13-01)는 null 반환.
 */
function parseStrictBirthDate(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() + 1 !== month
    || check.getUTCDate() !== day
  ) {
    return null;
  }
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, iso };
}

/**
 * KST 현재 날짜 기준 정밀 만 나이 계산.
 */
function calculateKstAge(birthDateParts, kstNow) {
  let age = kstNow.year - birthDateParts.year;
  if (
    kstNow.month < birthDateParts.month
    || (kstNow.month === birthDateParts.month && kstNow.day < birthDateParts.day)
  ) {
    age -= 1;
  }
  return age;
}

/**
 * 배그 총 플레이타임(시간) 안전 파싱.
 * 500, "500", "1,200" 등 정수/천단위 콤마 허용; 빈값·NaN·음수·소수·비숫자 차단(null).
 */
function parsePlaytimeHours(raw) {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) return null;
    return raw;
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) return Number(s);
    if (/^\d{1,3}(,\d{3})+$/.test(s)) return Number(s.replace(/,/g, ""));
    return null;
  }
  return null;
}

/**
 * KST 기준 만 18세 이상 하드 검증 (출생연도 · 생년월일 · 명시적 age 필드 전수 검사).
 * 경계 연도(예: 2026년 기준 2008년생)는 생년월일 없이 연도만 넘기면 Fail-Closed 차단.
 */
function validateAgeEligibility(body, nowMs = Date.now()) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const kstNow = getKstDateParts(nowMs);
  const boundaryYear = kstNow.year - MIN_JOIN_AGE;

  // 1) 명시적 age 필드가 전달된 경우 최우선 검증
  if (b.age !== undefined && b.age !== null && String(b.age).trim() !== "") {
    const rawAge = typeof b.age === "number"
      ? b.age
      : (typeof b.age === "string" && /^-?\d+$/.test(b.age.trim()) ? Number(b.age.trim()) : NaN);
    if (!Number.isInteger(rawAge) || rawAge < 0 || rawAge > 120) {
      return { ok: false, code: "invalid_age", message: UNDERAGE_BLOCK_MESSAGE };
    }
    if (rawAge < MIN_JOIN_AGE) {
      return { ok: false, code: "underage_blocked", message: UNDERAGE_BLOCK_MESSAGE };
    }
  }

  const hasBirthDate = b.birth_date !== undefined && b.birth_date !== null && String(b.birth_date).trim() !== "";
  const hasBirthYear = b.birth_year !== undefined && b.birth_year !== null && String(b.birth_year).trim() !== "";

  let parsedDate = null;
  if (hasBirthDate) {
    parsedDate = parseStrictBirthDate(String(b.birth_date));
    if (!parsedDate || parsedDate.year < BIRTH_YEAR_MIN || parsedDate.year > kstNow.year) {
      return {
        ok: false,
        code: "invalid_birth_date",
        message: "생년월일을 YYYY-MM-DD 형식으로 정확히 입력해 주세요.",
      };
    }
    // 미래 날짜 차단
    if (
      parsedDate.year === kstNow.year
      && (parsedDate.month > kstNow.month || (parsedDate.month === kstNow.month && parsedDate.day > kstNow.day))
    ) {
      return {
        ok: false,
        code: "invalid_birth_date",
        message: "생년월일을 YYYY-MM-DD 형식으로 정확히 입력해 주세요.",
      };
    }
  }

  let parsedYear = null;
  if (hasBirthYear) {
    const rawBirth = b.birth_year;
    const y = typeof rawBirth === "number"
      ? rawBirth
      : (typeof rawBirth === "string" && /^\d{4}$/.test(rawBirth.trim()) ? Number(rawBirth.trim()) : NaN);
    if (!Number.isInteger(y) || y < BIRTH_YEAR_MIN || y > kstNow.year) {
      return {
        ok: false,
        code: "invalid_birth_year",
        message: `출생연도는 ${BIRTH_YEAR_MIN}~${boundaryYear} 사이 4자리 숫자로 입력해 주세요.`,
      };
    }
    parsedYear = y;
  }

  if (!parsedDate && parsedYear === null) {
    return {
      ok: false,
      code: "birth_info_required",
      message: "생년월일 또는 출생연도를 정확히 입력해 주세요.",
    };
  }

  if (parsedDate && parsedYear !== null && parsedDate.year !== parsedYear) {
    return {
      ok: false,
      code: "birth_year_mismatch",
      message: "생년월일과 출생연도가 일치하지 않습니다.",
    };
  }

  if (parsedDate) {
    const kstAge = calculateKstAge(parsedDate, kstNow);
    if (kstAge < MIN_JOIN_AGE) {
      return {
        ok: false,
        code: "underage_blocked",
        message: UNDERAGE_BLOCK_MESSAGE,
      };
    }
    if (parsedDate.year > BIRTH_YEAR_MAX) {
      return {
        ok: false,
        code: "invalid_birth_year",
        message: `출생연도는 ${BIRTH_YEAR_MIN}~${Math.min(boundaryYear, BIRTH_YEAR_MAX)} 사이 4자리 숫자로 입력해 주세요.`,
      };
    }
    return {
      ok: true,
      birth_year: parsedDate.year,
      birth_date: parsedDate.iso,
      age_kst: kstAge,
    };
  }

  // birth_year 단독 입력 시: 경계 연도 초과(미성년 확정) 및 경계 연도 생일 미확인(Fail-Closed) 전부 차단
  if (parsedYear > boundaryYear) {
    return {
      ok: false,
      code: "underage_blocked",
      message: UNDERAGE_BLOCK_MESSAGE,
    };
  }
  if (parsedYear === boundaryYear && !(kstNow.month === 12 && kstNow.day === 31)) {
    return {
      ok: false,
      code: "underage_blocked",
      message: UNDERAGE_BLOCK_MESSAGE,
    };
  }
  if (parsedYear > BIRTH_YEAR_MAX) {
    return {
      ok: false,
      code: "invalid_birth_year",
      message: `출생연도는 ${BIRTH_YEAR_MIN}~${Math.min(boundaryYear, BIRTH_YEAR_MAX)} 사이 4자리 숫자로 입력해 주세요.`,
    };
  }

  return {
    ok: true,
    birth_year: parsedYear,
    birth_date: null,
    age_kst: kstNow.year - parsedYear,
  };
}

/**
 * 배그 총 플레이타임 500시간 이상 하드 검증.
 */
function validatePlaytimeEligibility(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const parsed = parsePlaytimeHours(b.playtime_hours);
  if (parsed === null || parsed < 0) {
    return {
      ok: false,
      code: "invalid_playtime_hours",
      message: PLAYTIME_BLOCK_MESSAGE,
    };
  }
  if (parsed > MAX_PLAYTIME_HOURS) {
    return {
      ok: false,
      code: "invalid_playtime_hours",
      message: "배그 총 플레이타임은 정상 범위의 시간 숫자로 입력해 주세요.",
    };
  }
  if (parsed < MIN_PLAYTIME_HOURS) {
    return {
      ok: false,
      code: "playtime_insufficient",
      message: PLAYTIME_BLOCK_MESSAGE,
    };
  }
  return {
    ok: true,
    playtime_hours: parsed,
  };
}

/**
 * GmI 가입 최소 기준 통합 검증 (만 18세 이상 + 플레이타임 500시간 이상).
 */
function validateEligibility(body, nowMs = Date.now()) {
  const ageRes = validateAgeEligibility(body, nowMs);
  if (!ageRes.ok) return ageRes;
  const ptRes = validatePlaytimeEligibility(body);
  if (!ptRes.ok) return ptRes;
  return {
    ok: true,
    value: {
      birth_year: ageRes.birth_year,
      birth_date: ageRes.birth_date,
      age_kst: ageRes.age_kst,
      playtime_hours: ptRes.playtime_hours,
    },
  };
}

/**
 * 등록 폼 입력 엄격 검증 — 클라이언트 전달 discord_id/status/flag 필드는 무시한다.
 */
function validateRegistrationInput(body, nowMs = Date.now()) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};

  if (b.privacy_agreed !== true) {
    return {
      ok: false,
      code: "privacy_consent_required",
      message: "개인정보 수집·이용 및 사기방지 보관 동의에 체크해 주세요.",
    };
  }

  const memberType = typeof b.member_type === "string" ? b.member_type.trim() : "";
  if (!MEMBER_TYPES.includes(memberType)) {
    return {
      ok: false,
      code: "invalid_member_type",
      message: "회원 구분(기존 클랜원 / 45기 합격자)을 선택해 주세요.",
    };
  }

  const realName = normalizeText(b.real_name);
  if (
    !realName
    || charLen(realName) < REAL_NAME_MIN
    || charLen(realName) > REAL_NAME_MAX
    || UNSAFE_TEXT_RE.test(realName)
    || !REAL_NAME_ALLOWED_RE.test(realName)
  ) {
    return {
      ok: false,
      code: "invalid_real_name",
      message: `실명은 ${REAL_NAME_MIN}~${REAL_NAME_MAX}자 한글 또는 영문으로 입력해 주세요.`,
    };
  }

  const phone = normalizeKoreanPhone(b.phone);
  if (!phone) {
    return {
      ok: false,
      code: "invalid_phone",
      message: "휴대폰 번호는 010-XXXX-XXXX 형식으로 입력해 주세요.",
    };
  }

  const ageCheck = validateAgeEligibility(b, nowMs);
  if (!ageCheck.ok) {
    return ageCheck;
  }

  const playtimeCheck = validatePlaytimeEligibility(b);
  if (!playtimeCheck.ok) {
    return playtimeCheck;
  }

  const pubgNick = normalizeText(b.pubg_nick);
  if (
    !pubgNick
    || charLen(pubgNick) < PUBG_NICK_MIN
    || charLen(pubgNick) > PUBG_NICK_MAX
    || UNSAFE_TEXT_RE.test(pubgNick)
    || !PUBG_NICK_ALLOWED_RE.test(pubgNick)
  ) {
    return {
      ok: false,
      code: "invalid_pubg_nick",
      message: `배그 본계 닉네임은 ${PUBG_NICK_MIN}~${PUBG_NICK_MAX}자로 정확히 입력해 주세요.`,
    };
  }

  const pubgPlatform = typeof b.pubg_platform === "string" ? b.pubg_platform.trim().toLowerCase() : "";
  if (!PUBG_PLATFORMS.includes(pubgPlatform)) {
    return {
      ok: false,
      code: "invalid_pubg_platform",
      message: "배그 플랫폼(Steam / Kakao)을 선택해 주세요.",
    };
  }

  return {
    ok: true,
    value: {
      member_type: memberType,
      real_name: realName,
      phone,
      birth_year: ageCheck.birth_year,
      birth_date: ageCheck.birth_date,
      playtime_hours: playtimeCheck.playtime_hours,
      pubg_nick: pubgNick,
      pubg_platform: pubgPlatform,
      privacy_agreed: true,
    },
  };
}

function isValidSnowflake(id) {
  return typeof id === "string" && SNOWFLAKE_RE.test(id.trim());
}

module.exports = {
  ENC_VERSION,
  IV_BYTES,
  AUTH_TAG_BYTES,
  KEY_BYTES,
  MEMBER_TYPES,
  PUBG_PLATFORMS,
  ONBOARDING_STATUSES,
  BIRTH_YEAR_MIN,
  BIRTH_YEAR_MAX,
  MIN_JOIN_AGE,
  MIN_PLAYTIME_HOURS,
  MAX_PLAYTIME_HOURS,
  UNDERAGE_BLOCK_MESSAGE,
  PLAYTIME_BLOCK_MESSAGE,
  PERMANENT_BLACKLIST_DISCORD_IDS,
  normalizeText,
  getKstDateParts,
  parseStrictBirthDate,
  calculateKstAge,
  parsePlaytimeHours,
  parseEncryptionKey,
  parseHashSalt,
  encryptField,
  decryptField,
  normalizeKoreanPhone,
  computePhoneHash,
  maskRealName,
  maskPhone,
  maskDiscordId,
  getBlacklistDiscordIds,
  getBlacklistPhoneHashes,
  evaluateRiskFlags,
  validateAgeEligibility,
  validatePlaytimeEligibility,
  validateEligibility,
  validateRegistrationInput,
  isValidSnowflake,
};
