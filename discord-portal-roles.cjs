"use strict";
// ═══════════════ MRI ACADEMY 디코 역할 연동 — 앱 입장 권한 확장 + 결제 완료 역할 자동 부여 ═══════════════
//   1) 앱 입장 권한 확장: MRI ACADEMY 서버(GUILD_ID)에서 「상담 / 레슨생 / 수강생 / 이무리」 역할 중 하나라도
//      가진 사람은 수강 등록 전(students 행 없음 또는 prospect)이어도 수강생 앱에 로그인·입장할 수 있다.
//   2) 결제 완료 시 디코 역할 자동 부여: 입금 자동 반영(bank-match) · 결제 신청 승인(payreq) · 토스 라이브 결제 확정(toss-confirm) 시
//      구매 상품(배린이반 · 주말 자유반 · 통합반 · 시간권/직강 · 레슨 등)에 맞는 반 역할과 「수강생」 역할을
//      MRI ACADEMY 서버에 멱등 자동 부여한다(해당 역할이 없으면 안전하게 생성 후 부여 · 실패해도 결제 흐름에 영향 없음).

const PORTAL_ENTRY_ROLES = Object.freeze(["상담", "레슨생", "수강생", "이무리"]);
const BASE_STUDENT_ROLE = "수강생";
const DEFAULT_ROLE_TTL_MS = 30_000;

// MRI ACADEMY 서버에서 수강생 앱 입장이 허용되는 역할인가
function isPortalEntryRole(role, env = process.env) {
  if (!role) return false;
  const lessonId = String((env && env.ROLE_LESSON_ID) || "").trim();
  if (lessonId && String(role.id || "") === lessonId) return true;
  const n = String(role.name || "").trim();
  if (!n) return false;
  if (PORTAL_ENTRY_ROLES.includes(n)) return true;
  if (n.includes("이무리")) return true;
  if (n.includes("담당") && n.includes("무리")) return true;
  return false;
}

// 결제 상품 정보 → 부여할 MRI ACADEMY 디코 역할 이름 목록(순서 보존 · 중복 제거)
//   단독 레벨 테스트/상담 결제는 수강생 역할을 주지 않는다([]).
function rolesForPayment({ productKey, productLabel, kind, memo, amount } = {}) {
  const key = String(productKey || "").trim();
  const k = String(kind || "").trim();
  const text = [productLabel, memo].filter(Boolean).join(" ").trim();
  const out = [];
  const push = (...names) => { for (const nm of names) if (nm && !out.includes(nm)) out.push(nm); };

  // 1) 배린이반
  if (key === "beginner" || /배린이반/.test(text)) {
    push(BASE_STUDENT_ROLE, "배린이반");
    return out;
  }
  // 2) 통합반 (지정 8회 + 주말 자유반 4주)
  if (key === "combo" || /통합반/.test(text)) {
    push(BASE_STUDENT_ROLE, "통합반", "주말 자유반");
    return out;
  }
  // 3) 주말 자유반 (월 · 직강생가 · 체험)
  if (["weekend", "weekendDirect", "weekendTrial"].includes(key) || /주말\s*자유반|주말반/.test(text)) {
    push(BASE_STUDENT_ROLE, "주말 자유반");
    return out;
  }
  // 4) 세트 (레슨 + 직강)
  if (/^set/i.test(key) || k === "세트" || /세트/.test(text)) {
    push(BASE_STUDENT_ROLE, "레슨생", "이무리 직강");
    return out;
  }
  // 5) 시간권 · 이무리 직강 · 강의
  if (/^direct/i.test(key) || k === "강의" || /시간권|이무리\s*직강|직강/.test(text)) {
    if (/초급반|초급/.test(text)) push(BASE_STUDENT_ROLE, "초급반");
    else if (/중급반|중급/.test(text)) push(BASE_STUDENT_ROLE, "중급반");
    else if (/심화반|심화/.test(text)) push(BASE_STUDENT_ROLE, "심화반");
    else push(BASE_STUDENT_ROLE, "이무리 직강");
    return out;
  }
  // 6) 레슨 수강권 (판수)
  if (/^lesson/i.test(key) || k === "판수" || (/레슨/.test(text) && !/레벨\s*테스트|진단|상담/.test(text))) {
    push(BASE_STUDENT_ROLE, "레슨생");
    return out;
  }
  // 7) 상담 · 레벨 테스트 및 미분류 상품 → 자동 부여 없음
  if (key === "levelTest" || k === "상담" || /레벨\s*테스트|진단/.test(text)) return [];
  // 금액만으로는 추측하지 않는다(99,000원 = 배린이반 vs 시간권 8시간 등 충돌 가능)
  void amount;
  return out;
}

async function fetchGuild(client, gid) {
  if (!client || !gid) return null;
  const cached = client.guilds?.cache?.get?.(gid);
  if (cached) return cached;
  if (typeof client.guilds?.fetch === "function") {
    try { return await client.guilds.fetch(gid); } catch (_) { return null; }
  }
  return null;
}

async function fetchMember(guild, discordId) {
  if (!guild || !discordId) return null;
  const id = String(discordId).trim();
  if (!id) return null;
  const cached = guild.members?.cache?.get?.(id);
  if (cached) return cached;
  if (typeof guild.members?.fetch === "function") {
    try { return await guild.members.fetch(id); } catch (_) { return null; }
  }
  return null;
}

function memberRolesArray(member) {
  const cache = member?.roles?.cache;
  if (!cache) return [];
  if (typeof cache.values === "function") return [...cache.values()];
  if (Array.isArray(cache)) return cache;
  return [];
}

// ── 1) 앱 입장 권한 게이트 (30초 캐시 · 실패 시 안전하게 false) ──
function createPortalRoleGate({ getClient, guildId, env = () => process.env, ttlMs = DEFAULT_ROLE_TTL_MS, now = () => Date.now(), log = console } = {}) {
  const cache = new Map(); // discordId → { allowed, at }
  const resolveEnv = () => (typeof env === "function" ? env() : env) || process.env;
  const resolveGuildId = () => String((typeof guildId === "function" ? guildId() : guildId) || resolveEnv().GUILD_ID || "").trim();

  async function hasPortalRole(discordId) {
    const id = String(discordId || "").trim();
    if (!id) return false;
    const hit = cache.get(id);
    if (hit && now() - hit.at < ttlMs) return hit.allowed;
    try {
      const client = typeof getClient === "function" ? getClient() : null;
      const gid = resolveGuildId();
      if (!client || !gid) return false;
      const guild = await fetchGuild(client, gid);
      if (!guild) return false;
      const member = await fetchMember(guild, id);
      const allowed = !!member && memberRolesArray(member).some((r) => isPortalEntryRole(r, resolveEnv()));
      if (cache.size > 5000) cache.clear();
      cache.set(id, { allowed, at: now() });
      return allowed;
    } catch (e) {
      log.error("[portal-roles] check_error", e?.code || e?.message || "unknown");
      return false;
    }
  }

  function clearCache(discordId) {
    if (discordId == null) cache.clear();
    else cache.delete(String(discordId).trim());
  }

  return { hasPortalRole, clearCache };
}

// ── 2) 결제 완료 시 디코 역할 멱등 자동 부여 (없으면 안전 생성 · 실패 격리) ──
function createPaymentRoleGranter({ getClient, guildId, sbSelect, env = () => process.env, onGranted, log = console } = {}) {
  const creating = new Map(); // `${guildId}:${roleName}` → Promise<{ role, created }>
  const resolveEnv = () => (typeof env === "function" ? env() : env) || process.env;
  const resolveGuildId = () => String((typeof guildId === "function" ? guildId() : guildId) || resolveEnv().GUILD_ID || "").trim();

  function findRole(guild, roleName) {
    const roles = guild?.roles?.cache;
    if (!roles) return null;
    if (typeof roles.find === "function") return roles.find((r) => String(r?.name || "").trim() === roleName) || null;
    const vals = typeof roles.values === "function" ? [...roles.values()] : Array.isArray(roles) ? roles : [];
    return vals.find((r) => String(r?.name || "").trim() === roleName) || null;
  }

  async function ensureRole(guild, roleName) {
    const cached = findRole(guild, roleName);
    if (cached) return { role: cached, created: false };
    const lockKey = `${guild.id || "g"}:${roleName}`;
    if (creating.has(lockKey)) return creating.get(lockKey);
    const task = (async () => {
      try {
        if (typeof guild.roles?.fetch === "function") {
          try { await guild.roles.fetch(); } catch (_) {}
          const fetched = findRole(guild, roleName);
          if (fetched) return { role: fetched, created: false };
        }
        if (typeof guild.roles?.create !== "function") return { role: null, created: false };
        const role = await guild.roles.create({ name: roleName, reason: "MRI 결제 완료 자동 역할 부여" });
        log.log(`[payment-roles] role_created name=${roleName}`);
        return { role: role || null, created: !!role };
      } catch (e) {
        log.error("[payment-roles] role_create_failed", roleName, e?.code || e?.message || "unknown");
        return { role: null, created: false };
      } finally {
        creating.delete(lockKey);
      }
    })();
    creating.set(lockKey, task);
    return task;
  }

  async function resolveDiscordId({ discordId, studentId, consultNo }, guild) {
    if (discordId && String(discordId).trim()) return String(discordId).trim();
    if (studentId != null && typeof sbSelect === "function") {
      try {
        const [stu] = await sbSelect("students", `select=discord_id&id=eq.${Number(studentId)}&limit=1`);
        if (stu?.discord_id) return String(stu.discord_id).trim();
      } catch (e) {
        log.error("[payment-roles] student_lookup", e?.status || e?.message || "error");
      }
    }
    if (consultNo != null && typeof sbSelect === "function") {
      try {
        const [c] = await sbSelect("consults", `select=student_id,discord_handle&id=eq.${Number(consultNo)}&limit=1`);
        if (c?.student_id) {
          const [stu] = await sbSelect("students", `select=discord_id&id=eq.${Number(c.student_id)}&limit=1`);
          if (stu?.discord_id) return String(stu.discord_id).trim();
        }
        const handle = String(c?.discord_handle || "").trim().replace(/^@/, "").toLowerCase();
        if (handle && guild?.members?.cache) {
          const all = typeof guild.members.cache.values === "function" ? [...guild.members.cache.values()] : [];
          const hits = all.filter((m) => {
            if (!m || m.user?.bot) return false;
            const u = String(m.user?.username || "").trim().toLowerCase();
            const t = String(m.user?.tag || "").trim().toLowerCase();
            return u === handle || t === handle;
          });
          if (hits.length === 1) return String(hits[0].id);
        }
      } catch (e) {
        log.error("[payment-roles] consult_lookup", e?.status || e?.message || "error");
      }
    }
    return null;
  }

  async function grantForPayment(info = {}) {
    try {
      const roleNames = rolesForPayment(info);
      if (!roleNames.length) return { ok: true, skipped: "no_roles", granted: [], alreadyHad: [], created: [], failed: [] };

      const client = typeof getClient === "function" ? getClient() : null;
      const gid = resolveGuildId();
      if (!client || !gid) return { ok: false, skipped: "bot_not_ready", granted: [], alreadyHad: [], created: [], failed: [] };

      const guild = await fetchGuild(client, gid);
      if (!guild) return { ok: false, skipped: "guild_not_found", granted: [], alreadyHad: [], created: [], failed: [] };

      const discordId = await resolveDiscordId(info, guild);
      if (!discordId) return { ok: false, skipped: "no_discord_id", granted: [], alreadyHad: [], created: [], failed: [] };

      const member = await fetchMember(guild, discordId);
      if (!member) return { ok: false, skipped: "member_not_found", granted: [], alreadyHad: [], created: [], failed: [] };

      const granted = [], alreadyHad = [], created = [], failed = [];
      for (const roleName of roleNames) {
        try {
          const ensured = await ensureRole(guild, roleName);
          if (ensured.created) created.push(roleName);
          if (!ensured.role) { failed.push(roleName); continue; }
          const has = typeof member.roles?.cache?.has === "function"
            ? member.roles.cache.has(ensured.role.id)
            : memberRolesArray(member).some((r) => String(r?.id) === String(ensured.role.id));
          if (has) { alreadyHad.push(roleName); continue; }
          await member.roles.add(ensured.role, "MRI 결제 완료 자동 역할 부여");
          granted.push(roleName);
        } catch (e) {
          failed.push(roleName);
          log.error("[payment-roles] role_add_failed", roleName, e?.code || e?.message || "unknown");
        }
      }
      if (granted.length && typeof onGranted === "function") {
        try { onGranted(discordId, granted); } catch (_) {}
      }
      log.log(`[payment-roles] student=${info.studentId ?? "-"} granted=${granted.join(",") || "-"} already=${alreadyHad.join(",") || "-"} created=${created.join(",") || "-"} failed=${failed.join(",") || "-"}`);
      return { ok: failed.length === 0, granted, alreadyHad, created, failed };
    } catch (e) {
      log.error("[payment-roles] unexpected", e?.code || e?.message || "unknown");
      return { ok: false, error: e?.message || "error", granted: [], alreadyHad: [], created: [], failed: [] };
    }
  }

  return { grantForPayment, ensureRole };
}

module.exports = {
  PORTAL_ENTRY_ROLES,
  BASE_STUDENT_ROLE,
  isPortalEntryRole,
  rolesForPayment,
  createPortalRoleGate,
  createPaymentRoleGranter,
};
