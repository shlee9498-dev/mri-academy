"use strict";
// ═══════════════ GmI 킬내기 — 봇 양방향 동기화 어댑터 (mri-academy → gmi-bot) ═══════════════
// DDL 0건 · 완전 비차단(fire-and-forget safe) · 비밀키/토큰 로그 출력 금지.

const DEFAULT_BOT_API_BASE = "https://worker-production-06b8.up.railway.app";
const DEFAULT_SYNC_TIMEOUT_MS = 3000;
const DISCORD_SNOWFLAKE_RE = /^\d{5,25}$/;

function isValidSnowflake(v) {
  if (v == null || typeof v === "boolean" || typeof v === "object") return false;
  return DISCORD_SNOWFLAKE_RE.test(String(v).trim());
}

function buildDiscordThreadUrl(guildId, threadId) {
  if (!isValidSnowflake(guildId) || !isValidSnowflake(threadId)) return null;
  return `https://discord.com/channels/${String(guildId).trim()}/${String(threadId).trim()}`;
}

function resolveBotApiBase(env = process.env) {
  const e = env && typeof env === "object" ? env : {};
  if (String(e.GMI_BOT_SYNC_DISABLED || "").trim() === "1") return null;
  const explicit = e.GMI_BOT_API_BASE != null ? String(e.GMI_BOT_API_BASE).trim() : "";
  if (explicit) return explicit.replace(/\/+$/, "");
  if (String(e.NODE_ENV || "").trim().toLowerCase() === "test") return null;
  return DEFAULT_BOT_API_BASE.replace(/\/+$/, "");
}

function parseTierValue(raw) {
  if (raw == null || raw === "" || typeof raw === "boolean") return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (s) return s.slice(0, 16);
  }
  return null;
}

async function enrichEntryTier(entry, lookupTier) {
  if (!entry || typeof entry !== "object") return entry;
  if (entry.tier != null && entry.tier !== "") return entry;
  if (typeof lookupTier !== "function") return entry;
  const accountId = entry.accountId || entry.account_id || null;
  const pubgName = entry.pubgName || entry.ign || null;
  if (!accountId && !pubgName) return entry;
  try {
    const hit = await Promise.resolve(lookupTier(accountId, pubgName));
    if (hit == null) return entry;
    let rawTier = null;
    if (typeof hit === "object") {
      if (hit.found === false) return entry;
      rawTier = hit.tier;
    } else {
      rawTier = hit;
    }
    const parsed = parseTierValue(rawTier);
    if (parsed == null) return entry;
    return { ...entry, tier: parsed };
  } catch (_) {
    return entry;
  }
}

function sanitizeErrMsg(err, secret) {
  let msg = err && err.name === "AbortError"
    ? "timeout"
    : String((err && err.message) || err || "unknown").replace(/\s+/g, " ").trim();
  if (secret && typeof secret === "string" && secret.length >= 4) {
    msg = msg.split(secret).join("[redacted]");
  }
  return msg.slice(0, 100);
}

async function notifyBotSync(payload, opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const env = o.env && typeof o.env === "object" ? o.env : process.env;
  const log = o.log || console;

  const rawKey = o.adminKey !== undefined
    ? o.adminKey
    : (env.GDCUP_ADMIN_KEY || env.KILLRACE_ADMIN_KEY || "");
  const adminKey = rawKey != null ? String(rawKey).trim() : "";

  let baseUrl;
  if (o.botApiBase !== undefined) {
    baseUrl = o.botApiBase ? String(o.botApiBase).trim().replace(/\/+$/, "") : null;
  } else {
    baseUrl = resolveBotApiBase(env);
    if (!baseUrl && typeof o.fetchImpl === "function" && String(env.GMI_BOT_SYNC_DISABLED || "").trim() !== "1") {
      baseUrl = DEFAULT_BOT_API_BASE.replace(/\/+$/, "");
    }
  }

  if (!adminKey || !baseUrl) {
    return { skipped: true };
  }

  const fetchFn = typeof o.fetchImpl === "function" ? o.fetchImpl : globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return { skipped: true };
  }

  const timeoutMs = Number.isFinite(Number(o.timeoutMs)) && Number(o.timeoutMs) > 0
    ? Number(o.timeoutMs)
    : DEFAULT_SYNC_TIMEOUT_MS;

  const evName = payload && payload.event ? String(payload.event).slice(0, 24) : "unknown";
  const rev = payload && payload.rev != null ? Number(payload.rev) : null;
  const url = `${baseUrl}/api/killrace/sync`;

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => {
      try { controller.abort(); } catch (_) {}
    }, timeoutMs);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  try {
    const res = await fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-key": adminKey,
      },
      body: JSON.stringify(payload || {}),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res || !res.ok) {
      const status = res && Number.isFinite(Number(res.status)) ? Number(res.status) : 0;
      try {
        log.warn(`[killrace-auto-sync] push non-2xx event=${evName} rev=${rev} status=${status}`);
      } catch (_) {}
      return { ok: false, status };
    }
    return { ok: true, status: Number(res.status) || 200 };
  } catch (err) {
    try {
      log.warn(`[killrace-auto-sync] push error event=${evName} rev=${rev} err=${sanitizeErrMsg(err, adminKey)}`);
    } catch (_) {}
    return { ok: false, error: sanitizeErrMsg(err, adminKey) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = {
  DEFAULT_BOT_API_BASE,
  DEFAULT_SYNC_TIMEOUT_MS,
  DISCORD_SNOWFLAKE_RE,
  isValidSnowflake,
  buildDiscordThreadUrl,
  resolveBotApiBase,
  enrichEntryTier,
  notifyBotSync,
};
