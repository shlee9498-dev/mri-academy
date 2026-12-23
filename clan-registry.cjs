"use strict";
// GmI 클랜 시즌 등록계(/등록계) — 1인 최대 2계정(MAX 2) 핵심 로직 (Item #86 · 2026-12-04 오너 확정)
//   - 기존 1계정 데이터(clan_registry)와 100% 무손실 호환
//   - 동일 (discord_id, pubg_name) 대소문자 무시 또는 동일 account_id 재등록 → 기존 레코드 갱신
//   - 1계정 보유 상태에서 다른 닉네임 등록 → 2번째 등록계 추가 (현재 2/2개 등록 완료)
//   - 2계정 보유 상태에서 3번째 새 닉네임 등록 시도 → 차단 + 기존 등록 목록 2개 표시 + 등록 해제 안내
//   - 등록 해제(닉네임 또는 버튼) + 내 등록계 조회 지원 (SCD-2 registry_history 보존)

const {
  sortRegistryRows,
  resolveRegistryAccounts,
  pickRegisteredAccount,
  buildClanRegistryDiscordQuery,
  lookupUserClanRegistry,
} = require("./killrace-identity.cjs");

const MAX_CLAN_REGISTRY_PER_USER = 2;

const MAX_REGISTRY_BLOCK_MESSAGE =
  "등록계는 1인당 최대 2개까지 등록 가능합니다. 기존 등록 계정을 교체하려면 먼저 등록 해제 후 다시 등록해 주세요.";

function normalizeNickname(name) {
  return String(name || "").trim().toLowerCase();
}

function platformLabel(platform) {
  return String(platform || "").toLowerCase() === "kakao" ? "카카오" : "스팀";
}

function findMatchingAccount(existingRows, candidate = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const targetNick = normalizeNickname(candidate.pubgName || candidate.ign);
  const targetAcc = String(candidate.accountId || "").trim();

  if (targetNick) {
    const byNick = rows.find((r) => normalizeNickname(r?.pubg_name) === targetNick);
    if (byNick) return byNick;
  }
  if (targetAcc) {
    const byAcc = rows.find((r) => r?.account_id && String(r.account_id).trim() === targetAcc);
    if (byAcc) return byAcc;
  }
  return null;
}

function decideRegistryAction(existingRows, candidate = {}, maxAccounts = MAX_CLAN_REGISTRY_PER_USER) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;
  const matched = findMatchingAccount(rows, candidate);
  if (matched) {
    return {
      action: "update",
      matched,
      existing: rows,
      currentCount: rows.length,
      nextCount: rows.length,
      isSecondAccount: false,
      maxAccounts: limit,
    };
  }
  if (rows.length >= limit) {
    return {
      action: "block",
      matched: null,
      existing: rows,
      currentCount: rows.length,
      nextCount: rows.length,
      isSecondAccount: false,
      maxAccounts: limit,
      message: MAX_REGISTRY_BLOCK_MESSAGE,
    };
  }
  return {
    action: "insert",
    matched: null,
    existing: rows,
    currentCount: rows.length,
    nextCount: rows.length + 1,
    isSecondAccount: rows.length === 1,
    maxAccounts: limit,
  };
}

function resolveCommandAction({ actionOption, ign }) {
  const opt = String(actionOption || "").trim().toLowerCase();
  if (opt === "register" || opt === "list" || opt === "unregister") return opt;
  return String(ign || "").trim() ? "register" : "list";
}

function formatAccountList(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "(등록된 계정 없음)";
  return list
    .map((r, i) => `${i + 1}. **${r.pubg_name}** (${platformLabel(r.platform)})`)
    .join("\n");
}

function buildMaxReachedMessage(existingRows, maxAccounts = MAX_CLAN_REGISTRY_PER_USER) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;
  return (
    `❌ ${MAX_REGISTRY_BLOCK_MESSAGE}\n\n`
    + `📋 현재 등록된 계정 (${rows.length}/${limit}개)\n`
    + `${formatAccountList(rows)}\n\n`
    + `아래 버튼이나 \`/등록계 작업:등록 해제\`로 기존 계정을 해제한 뒤 다시 등록해 주세요.`
  );
}

function buildMyAccountsMessage(existingRows, season, maxAccounts = MAX_CLAN_REGISTRY_PER_USER) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;
  if (!rows.length) {
    return (
      `📋 내 등록계 (시즌 ${season} · 0/${limit}개)\n`
      + `아직 등록된 계정이 없어요.\n\n`
      + `\`/등록계 플랫폼:스팀 인게임닉:닉네임\`으로 본인 명의 계정을 최대 ${limit}개까지 등록할 수 있어요.`
    );
  }
  return (
    `📋 내 등록계 (시즌 ${season} · ${rows.length}/${limit}개)\n`
    + `${formatAccountList(rows)}\n\n`
    + (rows.length < limit
      ? `여유 슬롯이 ${limit - rows.length}개 있어요. 다른 닉네임으로 \`/등록계\`를 실행하면 2번째 등록계로 추가돼요.\n`
      : `최대 ${limit}개까지 모두 등록됐어요. 계정을 교체하려면 아래 버튼으로 먼저 등록 해제해 주세요.\n`)
    + `승급심사·시즌 스탯 인증에서는 등록된 계정 중 최고 성적이 자동 반영돼요.`
  );
}

function buildConfirmPrompt({ platform, ign, existing, season, isReturning, maxAccounts = MAX_CLAN_REGISTRY_PER_USER }) {
  const rows = Array.isArray(existing) ? existing : [];
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;
  const matched = findMatchingAccount(rows, { pubgName: ign, platform });
  const nextSeason = Number(season) + 1;

  let slotLine;
  if (matched) {
    slotLine = `이미 등록된 계정(**${matched.pubg_name}**)을 갱신해요. (현재 ${rows.length}/${limit}개 등록 유지)\n`;
  } else if (rows.length === 1) {
    slotLine = `기존 등록계(**${rows[0].pubg_name}**)를 유지한 채 **2번째 등록계로 추가**해요. (현재 1/${limit}개 → 등록 후 2/${limit}개)\n`;
  } else {
    slotLine = `등록계는 **1인당 최대 ${limit}개**까지 등록할 수 있어요. (현재 ${rows.length}/${limit}개 등록)\n`;
  }

  return (
    `📝 등록 전 확인 (${platformLabel(platform)} · **${ign}**)\n\n`
    + `> **이 계정은 내가 직접 본인 인증한 본인 명의 계정이며, 가족 명의가 아니고, 계정거래·양도 이력이 없습니다.**\n\n`
    + slotLine
    + `교체가 필요할 때는 기존 계정을 먼저 등록 해제(\`/등록계 작업:등록 해제\`)한 뒤 다시 등록해 주세요.\n\n`
    + `나이는 **저장하지 않아요** — PWS 출전 자격 확인용으로 버튼만 나뉘어 있어요.\n`
    + `만 15세 미만이어도 **등록은 되고 클랜 활동도 그대로**예요. 대회 자격만 분리돼요.\n\n`
    + (isReturning
      ? `⚠️ **${season}시즌은 기존 등록자의 갱신을 허용해요.** 다만 **${nextSeason}시즌부터는 본인 명의만** 가능해요 — 지금 가족 명의라면 ${nextSeason}시즌 유지 심사 전에 전환해 주세요.\n\n`
      : "")
    + `위 문장이 사실이면 나이에 맞는 [확인]을, 아니면 [해당 없음]을 눌러 주세요.`
  );
}

function buildRegisterSuccessMessage({
  action,
  isSecondAccount,
  season,
  resolvedName,
  platform,
  tierText,
  activeHours,
  pwsEligible,
  isReturning,
  accounts,
  maxAccounts = MAX_CLAN_REGISTRY_PER_USER,
}) {
  const list = Array.isArray(accounts) ? accounts : [];
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;
  const totalCount = list.length || 1;

  let header;
  if (action === "update") {
    header = `✅ 등록계 갱신 완료 (시즌 ${season} · 현재 ${totalCount}/${limit}개 등록 완료)`;
  } else if (isSecondAccount || totalCount >= limit) {
    header = `✅ 2번째 등록계 추가 완료 (시즌 ${season} · 현재 ${totalCount}/${limit}개 등록 완료)`;
  } else {
    header = `✅ 등록계 등록 완료 (시즌 ${season} · 현재 ${totalCount}/${limit}개 등록 완료)`;
  }

  return (
    `${header}\n`
    + `· 닉: **${resolvedName}**\n· 플랫폼: ${platformLabel(platform)}\n· ${season}시즌 최고: ${tierText}\n`
    + (activeHours ? `· 주 접속: ${activeHours}\n` : "")
    + `· 명의 확인: ✅ 본인 명의·가족 명의 아님·거래 이력 없음\n`
    + (typeof pwsEligible === "boolean"
      ? `· PWS 출전 자격: ${pwsEligible ? "✅ 만 15세 이상" : "❌ 만 15세 미만(클랜 활동은 그대로)"}\n`
      : "")
    + (list.length
      ? `\n📋 현재 등록된 계정 (${totalCount}/${limit}개)\n${formatAccountList(list)}\n`
      : "")
    + (action === "update" ? "\n♻️ 기존 등록계 정보가 갱신됐어요(이력 보존).\n" : "")
    + `\n📌 등록계는 1인당 최대 ${limit}개까지 등록할 수 있고, 승급심사·시즌 스탯 인증에 자동 연동돼요.`
    + `\n📌 본인 명의(본인 인증) 계정만 등록 가능해요. 가족 명의는 실사용자가 본인이어도 불가하며, 대회 규정상 타인 명의 계정은 인정되지 않아요.`
    + (isReturning
      ? `\n📌 ${Number(season) + 1}시즌부터 본인 명의 필수예요. 지금 가족 명의로 등록돼 있다면 ${Number(season) + 1}시즌 유지 심사 전에 본인 명의로 전환해 주세요.`
      : "")
  );
}

function summarizeSeasonStatus(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byDiscord = new Map();
  const byAcc = new Map();

  for (const r of list) {
    const uid = String(r?.discord_id || "");
    if (!uid) continue;
    if (!byDiscord.has(uid)) byDiscord.set(uid, []);
    byDiscord.get(uid).push(r);

    if (r?.account_id) {
      const aid = String(r.account_id);
      if (!byAcc.has(aid)) byAcc.set(aid, []);
      byAcc.get(aid).push(r);
    }
  }

  let multiAccountMembers = 0;
  const hourCnt = Object.create(null);
  let hourBlank = 0;

  for (const [, memberRows] of byDiscord) {
    if (memberRows.length >= 2) multiAccountMembers++;
    const withHour = memberRows.find((r) => r.active_hours);
    if (withHour) {
      hourCnt[withHour.active_hours] = (hourCnt[withHour.active_hours] || 0) + 1;
    } else {
      hourBlank++;
    }
  }

  // 서로 다른 discord_id가 같은 account_id를 공유하는 경우만 타인 명의·계정 공유 의심으로 분류
  const dupAcc = [];
  for (const [aid, entries] of byAcc) {
    const distinctUsers = new Set(entries.map((e) => String(e.discord_id || "")));
    if (distinctUsers.size > 1) {
      dupAcc.push([aid, entries.map((e) => e.pubg_name)]);
    }
  }

  return {
    totalAccounts: list.length,
    uniqueMembers: byDiscord.size,
    multiAccountMembers,
    discordIds: new Set(byDiscord.keys()),
    unconfirmed: list.filter((r) => !r.ownership_confirmed),
    hourCnt,
    hourBlank,
    dupAcc,
  };
}

function isLegacyUniqueConstraintError(err) {
  const text = `${err?.body || ""} ${err?.message || ""}`;
  return /clan_registry_discord_id_season_key/i.test(text);
}

function isMaxAccountsTriggerError(err) {
  const text = `${err?.body || ""} ${err?.message || ""}`;
  return /clan_registry_max_accounts_exceeded/i.test(text);
}

function createRegistryService({
  sbSelect,
  sbInsert,
  sbPatch,
  sbDelete,
  hasPwsEligibleCol = () => false,
  now = () => new Date().toISOString(),
  maxAccounts = MAX_CLAN_REGISTRY_PER_USER,
}) {
  const limit = Number.isInteger(maxAccounts) && maxAccounts > 0 ? maxAccounts : MAX_CLAN_REGISTRY_PER_USER;

  async function listUserAccounts(discordId, season) {
    const enc = encodeURIComponent(String(discordId));
    const s = Number(season);
    const rows = await sbSelect(
      "clan_registry",
      `select=id,discord_id,discord_name,real_name,platform,pubg_name,account_id,season,active_hours,ownership_confirmed,verified_at,updated_at&discord_id=eq.${enc}&season=eq.${s}&order=id.asc`
    );
    return Array.isArray(rows) ? rows : [];
  }

  async function closeHistoryForAccount({ discordId, season, accountId, pubgName, nowIso }) {
    const enc = encodeURIComponent(String(discordId));
    const s = Number(season);
    let filter = `discord_id=eq.${enc}&season=eq.${s}&valid_to=is.null`;
    if (accountId) {
      filter += `&account_id=eq.${encodeURIComponent(String(accountId))}`;
    } else if (pubgName) {
      filter += `&pubg_name=eq.${encodeURIComponent(String(pubgName))}`;
    }
    await sbPatch("registry_history", filter, { valid_to: nowIso });
  }

  async function registerAccount({
    discordId,
    discordName,
    realName,
    platform,
    pubgName,
    accountId,
    activeHours,
    pwsEligible,
    season,
    historyNote,
    replaceRowId,
  }) {
    const uid = String(discordId);
    const enc = encodeURIComponent(uid);
    const s = Number(season);
    const nowIso = now();
    const existing = await listUserAccounts(uid, s);

    let decision;
    if (replaceRowId !== undefined && replaceRowId !== null) {
      const target = existing.find((r) => Number(r.id) === Number(replaceRowId)) || null;
      decision = target
        ? {
            action: "update",
            matched: target,
            existing,
            currentCount: existing.length,
            nextCount: existing.length,
            isSecondAccount: false,
            maxAccounts: limit,
          }
        : decideRegistryAction(existing, { platform, pubgName, accountId }, limit);
    } else {
      decision = decideRegistryAction(existing, { platform, pubgName, accountId }, limit);
    }

    if (decision.action === "block") {
      return {
        ok: false,
        reason: "max_accounts_exceeded",
        message: MAX_REGISTRY_BLOCK_MESSAGE,
        existing,
        totalCount: existing.length,
        maxAccounts: limit,
      };
    }

    const rowPayload = {
      discord_id: uid,
      real_name: realName,
      platform,
      pubg_name: pubgName,
      account_id: accountId,
      season: s,
      verified_at: nowIso,
      updated_at: nowIso,
      ownership_confirmed: true,
      confirmed_at: nowIso,
    };
    if (discordName) rowPayload.discord_name = discordName;
    if (activeHours) rowPayload.active_hours = activeHours;
    if (hasPwsEligibleCol() && typeof pwsEligible === "boolean") {
      rowPayload.pws_eligible = pwsEligible;
    }

    if (decision.action === "update") {
      const matched = decision.matched;
      const changed =
        matched.account_id !== accountId
        || matched.platform !== platform
        || normalizeNickname(matched.pubg_name) !== normalizeNickname(pubgName);

      const patchPayload = { ...rowPayload };
      delete patchPayload.discord_id;
      delete patchPayload.season;

      const patchedRows = await sbPatch(
        "clan_registry",
        `id=eq.${Number(matched.id)}&discord_id=eq.${enc}`,
        patchPayload
      );
      const updatedRow = (Array.isArray(patchedRows) ? patchedRows[0] : patchedRows) || {
        ...matched,
        ...patchPayload,
      };

      if (changed) {
        try {
          await closeHistoryForAccount({
            discordId: uid,
            season: s,
            accountId: matched.account_id,
            pubgName: matched.pubg_name,
            nowIso,
          });
          await sbInsert("registry_history", {
            discord_id: uid,
            season: s,
            platform,
            pubg_name: pubgName,
            account_id: accountId,
            real_name: realName,
            valid_from: nowIso,
            note: historyNote || "등록계 변경",
          });
        } catch (e) {
          console.error("registry_history", e?.message);
        }
      }

      const accounts = existing.map((r) => (Number(r.id) === Number(matched.id) ? updatedRow : r));
      return {
        ok: true,
        action: "update",
        isSecondAccount: false,
        row: updatedRow,
        prev: matched,
        accounts,
        totalCount: accounts.length,
        maxAccounts: limit,
      };
    }

    // decision.action === "insert"
    let inserted;
    try {
      inserted = await sbInsert("clan_registry", rowPayload);
    } catch (e) {
      if (isMaxAccountsTriggerError(e)) {
        const latest = await listUserAccounts(uid, s).catch(() => existing);
        return {
          ok: false,
          reason: "max_accounts_exceeded",
          message: MAX_REGISTRY_BLOCK_MESSAGE,
          existing: latest,
          totalCount: latest.length,
          maxAccounts: limit,
        };
      }
      if (isLegacyUniqueConstraintError(e)) {
        const err = new Error("clan_registry_legacy_unique_constraint");
        err.code = "LEGACY_UNIQUE_CONSTRAINT";
        err.cause = e;
        throw err;
      }
      throw e;
    }

    try {
      await sbInsert("registry_history", {
        discord_id: uid,
        season: s,
        platform,
        pubg_name: pubgName,
        account_id: accountId,
        real_name: realName,
        valid_from: nowIso,
        note: historyNote || (existing.length === 0 ? "최초등록" : "2번째 등록계 추가"),
      });
    } catch (e) {
      console.error("registry_history", e?.message);
    }

    const finalRow = inserted || rowPayload;
    const accounts = [...existing, finalRow];
    return {
      ok: true,
      action: "insert",
      isSecondAccount: existing.length === 1,
      row: finalRow,
      prev: null,
      accounts,
      totalCount: accounts.length,
      maxAccounts: limit,
    };
  }

  async function unregisterAccount({ discordId, season, rowId, pubgName }) {
    const uid = String(discordId);
    const enc = encodeURIComponent(uid);
    const s = Number(season);
    const existing = await listUserAccounts(uid, s);

    let target = null;
    if (rowId !== undefined && rowId !== null) {
      const idNum = Number(rowId);
      if (Number.isInteger(idNum) && idNum > 0) {
        target = existing.find((r) => Number(r.id) === idNum) || null;
      }
    } else if (pubgName) {
      const norm = normalizeNickname(pubgName);
      target = existing.find((r) => normalizeNickname(r.pubg_name) === norm) || null;
    }

    if (!target) {
      return {
        ok: false,
        reason: "not_found",
        existing,
        totalCount: existing.length,
        maxAccounts: limit,
      };
    }

    await sbDelete("clan_registry", `id=eq.${Number(target.id)}&discord_id=eq.${enc}`);

    const nowIso = now();
    try {
      await closeHistoryForAccount({
        discordId: uid,
        season: s,
        accountId: target.account_id,
        pubgName: target.pubg_name,
        nowIso,
      });
    } catch (e) {
      console.error("registry_history_unregister", e?.message);
    }

    const remaining = existing.filter((r) => Number(r.id) !== Number(target.id));
    return {
      ok: true,
      removed: target,
      remaining,
      totalCount: remaining.length,
      maxAccounts: limit,
    };
  }

  return {
    MAX_CLAN_REGISTRY_PER_USER: limit,
    listUserAccounts,
    registerAccount,
    unregisterAccount,
  };
}

module.exports = {
  MAX_CLAN_REGISTRY_PER_USER,
  MAX_REGISTRY_BLOCK_MESSAGE,
  normalizeNickname,
  platformLabel,
  findMatchingAccount,
  decideRegistryAction,
  resolveCommandAction,
  formatAccountList,
  buildMaxReachedMessage,
  buildMyAccountsMessage,
  buildConfirmPrompt,
  buildRegisterSuccessMessage,
  summarizeSeasonStatus,
  isLegacyUniqueConstraintError,
  isMaxAccountsTriggerError,
  createRegistryService,
  sortRegistryRows,
  resolveRegistryAccounts,
  pickRegisteredAccount,
  buildClanRegistryDiscordQuery,
  lookupUserClanRegistry,
};
