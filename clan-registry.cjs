"use strict";
// GmI 클랜 시즌 등록계(/등록계) — 플랫폼별 최대 2계정(카카오 최대 2 + 스팀 최대 2 = 총 4계정)
// + 46시즌+ 카카오·스팀 통합 최고 전적 1개 반영 + PKL(구 PWS) 문구 정본 (항목 1285 · 오너 승인)
//   - 기존 1~2계정 데이터(clan_registry)와 100% 무손실 호환
//   - 플랫폼별 최대 2계정(카카오 2 + 스팀 2 = 총 4계정): 스팀 2개 보유 중에도 카카오 1~2개 추가 가능
//   - 동일 (discord_id, platform, pubg_name) 대소문자 무시 또는 동일 (platform, account_id) 재등록 → 기존 행 갱신
//   - 서로 다른 플랫폼(steam vs kakao)에 동일 닉네임 등록 시 별도 계정으로 정상 등록
//   - 46시즌부터는 등록된 카카오(kakao 샤드)·스팀(steam 샤드) 계정 중 최고 전적 1개만 승급심사·시즌 스탯에 반영
//   - 등록 해제(닉네임·플랫폼 또는 버튼) + 내 등록계 조회 지원 (SCD-2 registry_history 보존)

const {
  sortRegistryRows,
  resolveRegistryAccounts,
  pickRegisteredAccount,
  buildClanRegistryDiscordQuery,
  lookupUserClanRegistry,
} = require("./killrace-identity.cjs");

const MAX_CLAN_REGISTRY_PER_PLATFORM = 2;
const MAX_CLAN_REGISTRY_PER_USER = MAX_CLAN_REGISTRY_PER_PLATFORM * 2; // 카카오 2 + 스팀 2 = 총 4계정
const KAKAO_BEST_STATS_MIN_SEASON = 46;
const SUPPORTED_PLATFORMS = Object.freeze(["steam", "kakao"]);
const LEAGUE_NAME = "PKL";

const MAX_REGISTRY_BLOCK_MESSAGE =
  "등록계는 플랫폼별 최대 2개(카카오 최대 2개 + 스팀 최대 2개, 총 4개)까지 등록 가능합니다. 기존 등록 계정을 교체하려면 먼저 등록 해제 후 다시 등록해 주세요.";

function normalizeNickname(name) {
  return String(name || "").trim().toLowerCase();
}

function normalizePlatformStrict(platform) {
  const p = String(platform || "").trim().toLowerCase();
  if (p === "kakao" || p === "카카오" || p === "카배") return "kakao";
  if (p === "steam" || p === "스팀" || p === "스배") return "steam";
  return null;
}

function normalizePlatform(platform) {
  return normalizePlatformStrict(platform) === "kakao" ? "kakao" : "steam";
}

function pubgShardOf(platform) {
  return normalizePlatform(platform);
}

function platformLabel(platform) {
  return normalizePlatform(platform) === "kakao" ? "카카오" : "스팀";
}

function resolveLimits(limitOpts) {
  if (limitOpts && typeof limitOpts === "object") {
    const maxPerPlatform =
      Number.isInteger(limitOpts.maxPerPlatform) && limitOpts.maxPerPlatform > 0
        ? limitOpts.maxPerPlatform
        : MAX_CLAN_REGISTRY_PER_PLATFORM;
    const maxAccounts =
      Number.isInteger(limitOpts.maxAccounts) && limitOpts.maxAccounts > 0
        ? limitOpts.maxAccounts
        : maxPerPlatform * 2;
    return { maxPerPlatform, maxAccounts };
  }
  if (Number.isInteger(limitOpts) && limitOpts > 0) {
    const maxPerPlatform = limitOpts;
    return { maxPerPlatform, maxAccounts: maxPerPlatform * 2 };
  }
  return {
    maxPerPlatform: MAX_CLAN_REGISTRY_PER_PLATFORM,
    maxAccounts: MAX_CLAN_REGISTRY_PER_USER,
  };
}

function countByPlatform(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let steam = 0;
  let kakao = 0;
  for (const r of list) {
    if (normalizePlatform(r?.platform) === "kakao") kakao++;
    else steam++;
  }
  return { steam, kakao, total: list.length };
}

function formatPlatformSlotSummary(rows, maxPerPlatform = MAX_CLAN_REGISTRY_PER_PLATFORM) {
  const per = Number.isInteger(maxPerPlatform) && maxPerPlatform > 0
    ? maxPerPlatform
    : MAX_CLAN_REGISTRY_PER_PLATFORM;
  const counts = countByPlatform(rows);
  return `카카오 ${counts.kakao}/${per} · 스팀 ${counts.steam}/${per} · 총 ${counts.total}/${per * 2}개`;
}

function buildPlatformLimitBlockMessage(
  platform,
  maxPerPlatform = MAX_CLAN_REGISTRY_PER_PLATFORM,
  maxTotal = maxPerPlatform * 2
) {
  const per = Number.isInteger(maxPerPlatform) && maxPerPlatform > 0
    ? maxPerPlatform
    : MAX_CLAN_REGISTRY_PER_PLATFORM;
  const total = Number.isInteger(maxTotal) && maxTotal > 0 ? maxTotal : per * 2;
  const plat = normalizePlatformStrict(platform);
  if (!plat) return MAX_REGISTRY_BLOCK_MESSAGE;
  const label = platformLabel(plat);
  return (
    `${label} 등록계는 최대 ${per}개까지 등록 가능합니다. `
    + `(카카오 최대 ${per}개 + 스팀 최대 ${per}개, 총 ${total}개) `
    + `기존 ${label} 계정을 교체하려면 먼저 등록 해제 후 다시 등록해 주세요.`
  );
}

function findMatchingAccount(existingRows, candidate = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const targetPlatform = normalizePlatformStrict(candidate.platform);
  const pool = targetPlatform
    ? rows.filter((r) => normalizePlatform(r?.platform) === targetPlatform)
    : rows;
  const targetNick = normalizeNickname(candidate.pubgName || candidate.ign);
  const targetAcc = String(candidate.accountId || "").trim();

  if (targetNick) {
    const byNick = pool.find((r) => normalizeNickname(r?.pubg_name) === targetNick);
    if (byNick) return byNick;
  }
  if (targetAcc) {
    const byAcc = pool.find((r) => r?.account_id && String(r.account_id).trim() === targetAcc);
    if (byAcc) return byAcc;
  }
  return null;
}

function decideRegistryAction(existingRows, candidate = {}, limitOpts = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const { maxPerPlatform, maxAccounts } = resolveLimits(limitOpts);
  const targetPlatform = normalizePlatform(candidate.platform);
  const counts = countByPlatform(rows);
  const platformCount = counts[targetPlatform];
  const matched = findMatchingAccount(rows, { ...candidate, platform: targetPlatform });

  if (matched) {
    return {
      action: "update",
      matched,
      existing: rows,
      platform: targetPlatform,
      counts,
      platformCount,
      nextPlatformCount: platformCount,
      currentCount: rows.length,
      nextCount: rows.length,
      isSecondAccount: false,
      isAdditionalAccount: false,
      maxPerPlatform,
      maxAccounts,
    };
  }

  if (platformCount >= maxPerPlatform) {
    return {
      action: "block",
      reason: "platform_limit_exceeded",
      blockScope: "platform",
      matched: null,
      existing: rows,
      platform: targetPlatform,
      counts,
      platformCount,
      nextPlatformCount: platformCount,
      currentCount: rows.length,
      nextCount: rows.length,
      isSecondAccount: false,
      isAdditionalAccount: false,
      maxPerPlatform,
      maxAccounts,
      message: buildPlatformLimitBlockMessage(targetPlatform, maxPerPlatform, maxAccounts),
    };
  }

  if (rows.length >= maxAccounts) {
    return {
      action: "block",
      reason: "max_accounts_exceeded",
      blockScope: "total",
      matched: null,
      existing: rows,
      platform: targetPlatform,
      counts,
      platformCount,
      nextPlatformCount: platformCount,
      currentCount: rows.length,
      nextCount: rows.length,
      isSecondAccount: false,
      isAdditionalAccount: false,
      maxPerPlatform,
      maxAccounts,
      message: MAX_REGISTRY_BLOCK_MESSAGE,
    };
  }

  return {
    action: "insert",
    matched: null,
    existing: rows,
    platform: targetPlatform,
    counts,
    platformCount,
    nextPlatformCount: platformCount + 1,
    currentCount: rows.length,
    nextCount: rows.length + 1,
    isSecondAccount: platformCount === 1,
    isAdditionalAccount: rows.length >= 1,
    maxPerPlatform,
    maxAccounts,
  };
}

// ── 46시즌+ 카배·스배 통합 최고 전적 1개 반영 규칙 ────────────────────────────

function isKakaoRankedEligibleSeason(season) {
  const n = Number(season);
  return Number.isFinite(n) && n >= KAKAO_BEST_STATS_MIN_SEASON;
}

function filterAccountsForSeasonStats(accounts, season) {
  const list = Array.isArray(accounts) ? accounts : [];
  const allowKakao = isKakaoRankedEligibleSeason(season);
  return list
    .filter((r) => r && typeof r === "object")
    .filter((r) => allowKakao || normalizePlatform(r.platform) === "steam")
    .map((r) => ({
      ...r,
      platform: normalizePlatform(r.platform),
      shard: pubgShardOf(r.platform),
    }));
}

function extractRankedMetrics(entry) {
  const stats = entry?.stats || entry?.ranked || entry || {};
  const tierIdx = Number.isFinite(Number(stats.tierIdx)) ? Number(stats.tierIdx) : -1;
  const bestRP = Number.isFinite(Number(stats.bestRP ?? stats.bestRankPoint ?? stats.rankPoint))
    ? Number(stats.bestRP ?? stats.bestRankPoint ?? stats.rankPoint)
    : -1;
  const avgDamage = Number.isFinite(Number(stats.avgDamage)) ? Number(stats.avgDamage) : -1;
  const rounds = Number.isFinite(Number(stats.rounds ?? stats.roundsPlayed))
    ? Number(stats.rounds ?? stats.roundsPlayed)
    : 0;
  const hasRanked = Boolean(
    stats.hasRanked === true
    || (stats.hasRanked !== false && (tierIdx > 0 || bestRP > 0 || rounds > 0))
  );
  const platform = normalizePlatform(entry?.platform ?? stats.platform);
  const pubgName = String(entry?.pubg_name || entry?.pubgName || stats.playerName || "").trim();
  return { hasRanked, tierIdx, bestRP, avgDamage, rounds, platform, pubgName };
}

// 양수면 a 가 b 보다 높은 전적(우선 선택), 음수면 b 가 우선
function compareRankedRecords(a, b) {
  const ma = extractRankedMetrics(a);
  const mb = extractRankedMetrics(b);
  if (ma.hasRanked !== mb.hasRanked) return ma.hasRanked ? 1 : -1;
  if (ma.tierIdx !== mb.tierIdx) return ma.tierIdx - mb.tierIdx;
  if (ma.bestRP !== mb.bestRP) return ma.bestRP - mb.bestRP;
  if (ma.avgDamage !== mb.avgDamage) return ma.avgDamage - mb.avgDamage;
  if (ma.rounds !== mb.rounds) return ma.rounds - mb.rounds;
  // 동률 시 결정론적 타이브레이커: steam 우선 → 닉네임 오름차순
  if (ma.platform !== mb.platform) return ma.platform === "steam" ? 1 : -1;
  return mb.pubgName.toLowerCase().localeCompare(ma.pubgName.toLowerCase());
}

// 등록된 계정 전적 목록에서 시즌 규칙에 따라 최고 전적 1개만 선택한다.
//   - 46시즌 이상: 카카오(kakao 샤드) + 스팀(steam 샤드) 통합 비교 → 최고 전적 1개
//   - 46시즌 미만: 스팀 계정만 반영(카카오 제외) → 최고 전적 1개
function selectBestSeasonRecord(entries, season) {
  const list = Array.isArray(entries) ? entries : [];
  const s = Number(season);
  const kakaoIncluded = isKakaoRankedEligibleSeason(s);
  const eligible = list
    .filter((e) => e && typeof e === "object")
    .filter((e) => kakaoIncluded || normalizePlatform(e.platform) === "steam")
    .map((e) => ({
      ...e,
      platform: normalizePlatform(e.platform),
      shard: pubgShardOf(e.platform),
    }));

  const sorted = eligible.slice().sort((a, b) => compareRankedRecords(b, a));
  const best = sorted.find((item) => extractRankedMetrics(item).hasRanked) || null;

  return {
    season: Number.isFinite(s) ? s : null,
    kakaoIncluded,
    evaluatedCount: eligible.length,
    excludedCount: list.length - eligible.length,
    best,
    candidates: sorted,
  };
}

// 등록 계정 배열에 대해 kakao/steam 샤드별로 전적을 조회하고 최고 전적 1개를 산출한다.
async function fetchBestSeasonRecord({ accounts, season, fetchRanked, preloaded = null }) {
  const eligible = filterAccountsForSeasonStats(accounts, season);
  if (!eligible.length || typeof fetchRanked !== "function") {
    return selectBestSeasonRecord([], season);
  }
  const cacheMap = preloaded instanceof Map ? preloaded : null;
  const evaluated = [];
  for (const acc of eligible) {
    const accountId = String(acc.account_id || acc.accountId || "").trim();
    if (!accountId) continue;
    const shard = acc.shard;
    const cacheKey = `${shard}:${accountId}`;
    let stats = null;
    if (cacheMap && cacheMap.has(cacheKey)) {
      stats = cacheMap.get(cacheKey);
    } else {
      try {
        stats = await fetchRanked(shard, accountId, acc);
      } catch (_) {
        stats = { hasRanked: false };
      }
    }
    evaluated.push({
      platform: shard,
      shard,
      pubg_name: acc.pubg_name || acc.pubgName || "",
      account_id: accountId,
      stats: stats || { hasRanked: false },
    });
  }
  return selectBestSeasonRecord(evaluated, season);
}

function formatBestRecordSummary(bestEntry) {
  if (!bestEntry) return null;
  const stats = bestEntry.stats || bestEntry.ranked || bestEntry;
  const label = stats.tierLabel || stats.tier || "랭크 기록";
  const rp = stats.bestRP ?? stats.bestRankPoint ?? stats.rankPoint;
  const nick = bestEntry.pubg_name || bestEntry.pubgName || "";
  const plat = platformLabel(bestEntry.platform);
  const rpText = rp != null ? ` · ${rp}RP` : "";
  return nick ? `${plat} **${nick}** (${label}${rpText})` : `${plat} (${label}${rpText})`;
}

// ── 커맨드 · 안내 문구 (PKL · 플랫폼별 최대 2개 · 46시즌+ 최고 전적 1개) ──────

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

function buildMaxReachedMessage(existingRows, opts = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const normalizedOpts = typeof opts === "number" ? { maxPerPlatform: opts } : (opts || {});
  const { maxPerPlatform, maxAccounts } = resolveLimits(normalizedOpts);
  const blockedPlatform = normalizePlatformStrict(normalizedOpts.platform);
  const counts = countByPlatform(rows);

  const headMsg = blockedPlatform && counts[blockedPlatform] >= maxPerPlatform
    ? buildPlatformLimitBlockMessage(blockedPlatform, maxPerPlatform, maxAccounts)
    : MAX_REGISTRY_BLOCK_MESSAGE;

  const otherPlatform = blockedPlatform === "steam" ? "kakao" : blockedPlatform === "kakao" ? "steam" : null;
  const otherRemaining = otherPlatform ? Math.max(0, maxPerPlatform - counts[otherPlatform]) : 0;
  const otherHint = otherPlatform && otherRemaining > 0
    ? `💡 ${platformLabel(otherPlatform)} 슬롯은 아직 ${otherRemaining}개 남아 있어요.\n`
    : "";

  return (
    `❌ ${headMsg}\n\n`
    + `📋 현재 등록된 계정 (${formatPlatformSlotSummary(rows, maxPerPlatform)})\n`
    + `${formatAccountList(rows)}\n\n`
    + otherHint
    + `아래 버튼이나 \`/등록계 작업:등록 해제\`로 기존 계정을 해제한 뒤 다시 등록해 주세요.`
  );
}

function buildMyAccountsMessage(existingRows, season, opts = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  const { maxPerPlatform, maxAccounts } = resolveLimits(opts);
  const counts = countByPlatform(rows);
  const remKakao = Math.max(0, maxPerPlatform - counts.kakao);
  const remSteam = Math.max(0, maxPerPlatform - counts.steam);
  const statsRuleLine = isKakaoRankedEligibleSeason(season)
    ? `승급심사·시즌 스탯 인증에서는 등록된 카카오·스팀 계정 중 최고 전적 1개가 자동 반영돼요.`
    : `46시즌부터는 등록된 카카오·스팀 계정 중 최고 전적 1개가 승급심사·시즌 스탯 인증에 자동 반영돼요.`;

  if (!rows.length) {
    return (
      `📋 내 등록계 (시즌 ${season} · ${formatPlatformSlotSummary(rows, maxPerPlatform)})\n`
      + `아직 등록된 계정이 없어요.\n\n`
      + `\`/등록계 플랫폼:스팀 인게임닉:닉네임\` 또는 \`플랫폼:카카오\`로 본인 명의 계정을 플랫폼별 최대 ${maxPerPlatform}개(카카오 ${maxPerPlatform} + 스팀 ${maxPerPlatform}, 총 ${maxAccounts}개)까지 등록할 수 있어요.`
    );
  }
  return (
    `📋 내 등록계 (시즌 ${season} · ${formatPlatformSlotSummary(rows, maxPerPlatform)})\n`
    + `${formatAccountList(rows)}\n\n`
    + (counts.total < maxAccounts
      ? `남은 슬롯: 카카오 ${remKakao}개 · 스팀 ${remSteam}개. 다른 닉네임으로 \`/등록계\`를 실행하면 추가 등록돼요.\n`
      : `카카오 ${maxPerPlatform}개 + 스팀 ${maxPerPlatform}개(총 ${maxAccounts}개)가 모두 등록됐어요. 계정을 교체하려면 아래 버튼으로 먼저 등록 해제해 주세요.\n`)
    + statsRuleLine
  );
}

function buildConfirmPrompt({
  platform,
  ign,
  existing,
  season,
  isReturning,
  maxPerPlatform = MAX_CLAN_REGISTRY_PER_PLATFORM,
  maxAccounts,
}) {
  const rows = Array.isArray(existing) ? existing : [];
  const limits = resolveLimits({ maxPerPlatform, maxAccounts });
  const plat = normalizePlatform(platform);
  const counts = countByPlatform(rows);
  const platCount = counts[plat];
  const matched = findMatchingAccount(rows, { pubgName: ign, platform: plat });
  const nextSeason = Number(season) + 1;

  let slotLine;
  if (matched) {
    slotLine = `이미 등록된 ${platformLabel(plat)} 계정(**${matched.pubg_name}**)을 갱신해요. (현재 ${formatPlatformSlotSummary(rows, limits.maxPerPlatform)})\n`;
  } else if (platCount >= 1) {
    slotLine = `기존 등록계를 유지한 채 **${platformLabel(plat)} ${platCount + 1}번째 등록계로 추가**해요. (${platformLabel(plat)} ${platCount}/${limits.maxPerPlatform} → ${platCount + 1}/${limits.maxPerPlatform} · 총 ${rows.length + 1}/${limits.maxAccounts}개)\n`;
  } else if (rows.length >= 1) {
    slotLine = `기존 등록계를 유지한 채 **${platformLabel(plat)} 첫 등록계로 추가**해요. (${platformLabel(plat)} 0/${limits.maxPerPlatform} → 1/${limits.maxPerPlatform} · 총 ${rows.length + 1}/${limits.maxAccounts}개)\n`;
  } else {
    slotLine = `등록계는 **플랫폼별 최대 ${limits.maxPerPlatform}개(카카오 ${limits.maxPerPlatform} + 스팀 ${limits.maxPerPlatform}, 총 ${limits.maxAccounts}개)**까지 등록할 수 있어요. (현재 ${formatPlatformSlotSummary(rows, limits.maxPerPlatform)})\n`;
  }

  return (
    `📝 등록 전 확인 (${platformLabel(plat)} · **${ign}**)\n\n`
    + `> **이 계정은 내가 직접 본인 인증한 본인 명의 계정이며, 가족 명의가 아니고, 계정거래·양도 이력이 없습니다.**\n\n`
    + slotLine
    + `교체가 필요할 때는 기존 계정을 먼저 등록 해제(\`/등록계 작업:등록 해제\`)한 뒤 다시 등록해 주세요.\n\n`
    + `나이는 **저장하지 않아요** — ${LEAGUE_NAME} 출전 자격 확인용으로 버튼만 나뉘어 있어요.\n`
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
  bestTierText,
  activeHours,
  pklEligible,
  pwsEligible,
  isReturning,
  accounts,
  maxPerPlatform = MAX_CLAN_REGISTRY_PER_PLATFORM,
  maxAccounts,
}) {
  const list = Array.isArray(accounts) ? accounts : [];
  const limits = resolveLimits({ maxPerPlatform, maxAccounts });
  const plat = normalizePlatform(platform);
  const counts = countByPlatform(list.length ? list : [{ platform: plat }]);
  const slotSummary = formatPlatformSlotSummary(list.length ? list : [{ platform: plat }], limits.maxPerPlatform);
  const eligible = typeof pklEligible === "boolean" ? pklEligible : pwsEligible;

  let header;
  if (action === "update") {
    header = `✅ 등록계 갱신 완료 (시즌 ${season} · ${slotSummary})`;
  } else if (isSecondAccount || counts[plat] >= limits.maxPerPlatform) {
    header = `✅ ${platformLabel(plat)} ${counts[plat]}번째 등록계 추가 완료 (시즌 ${season} · ${slotSummary})`;
  } else if (counts.total >= 2) {
    header = `✅ ${platformLabel(plat)} 등록계 추가 완료 (시즌 ${season} · ${slotSummary})`;
  } else {
    header = `✅ 등록계 등록 완료 (시즌 ${season} · ${slotSummary})`;
  }

  return (
    `${header}\n`
    + `· 닉: **${resolvedName}**\n· 플랫폼: ${platformLabel(plat)}\n· ${season}시즌 최고: ${tierText}\n`
    + (bestTierText ? `· ${season}시즌 반영 최고 전적(카배·스배 통합 1개): ${bestTierText}\n` : "")
    + (activeHours ? `· 주 접속: ${activeHours}\n` : "")
    + `· 명의 확인: ✅ 본인 명의·가족 명의 아님·거래 이력 없음\n`
    + (typeof eligible === "boolean"
      ? `· ${LEAGUE_NAME} 출전 자격: ${eligible ? "✅ 만 15세 이상" : "❌ 만 15세 미만(클랜 활동은 그대로)"}\n`
      : "")
    + (list.length
      ? `\n📋 현재 등록된 계정 (${slotSummary})\n${formatAccountList(list)}\n`
      : "")
    + (action === "update" ? "\n♻️ 기존 등록계 정보가 갱신됐어요(이력 보존).\n" : "")
    + `\n📌 등록계는 플랫폼별 최대 ${limits.maxPerPlatform}개(카카오 ${limits.maxPerPlatform} + 스팀 ${limits.maxPerPlatform}, 총 ${limits.maxAccounts}개)까지 등록할 수 있어요.`
    + `\n📌 46시즌부터는 등록된 카카오·스팀 계정 중 최고 전적 1개가 승급심사·시즌 스탯 인증에 자동 반영돼요.`
    + `\n📌 본인 명의(본인 인증) 계정만 등록 가능해요. 가족 명의는 실사용자가 본인이어도 불가하며, ${LEAGUE_NAME} 등 대회 규정상 타인 명의 계정은 인정되지 않아요.`
    + (isReturning
      ? `\n📌 ${Number(season) + 1}시즌부터 본인 명의 필수예요. 지금 가족 명의로 등록돼 있다면 ${Number(season) + 1}시즌 유지 심사 전에 본인 명의로 전환해 주세요.`
      : "")
  );
}

function summarizeSeasonStatus(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byDiscord = new Map();
  const byAcc = new Map();
  let steamAccounts = 0;
  let kakaoAccounts = 0;

  for (const r of list) {
    const uid = String(r?.discord_id || "");
    if (!uid) continue;
    if (!byDiscord.has(uid)) byDiscord.set(uid, []);
    byDiscord.get(uid).push(r);

    if (normalizePlatform(r?.platform) === "kakao") kakaoAccounts++;
    else steamAccounts++;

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
    steamAccounts,
    kakaoAccounts,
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

function isPlatformLimitTriggerError(err) {
  const text = `${err?.body || ""} ${err?.message || ""}`;
  return /clan_registry_platform_limit_exceeded/i.test(text);
}

function isMaxAccountsTriggerError(err) {
  const text = `${err?.body || ""} ${err?.message || ""}`;
  return /clan_registry_(max_accounts|platform_limit)_exceeded/i.test(text);
}

function createRegistryService({
  sbSelect,
  sbInsert,
  sbPatch,
  sbDelete,
  hasPwsEligibleCol = () => false,
  now = () => new Date().toISOString(),
  maxPerPlatform = MAX_CLAN_REGISTRY_PER_PLATFORM,
  maxAccounts,
}) {
  const limits = resolveLimits({ maxPerPlatform, maxAccounts });

  async function listUserAccounts(discordId, season) {
    const enc = encodeURIComponent(String(discordId));
    const s = Number(season);
    const rows = await sbSelect(
      "clan_registry",
      `select=id,discord_id,discord_name,real_name,platform,pubg_name,account_id,season,active_hours,ownership_confirmed,verified_at,updated_at&discord_id=eq.${enc}&season=eq.${s}&order=id.asc`
    );
    return Array.isArray(rows) ? rows : [];
  }

  async function closeHistoryForAccount({ discordId, season, platform, accountId, pubgName, nowIso }) {
    const enc = encodeURIComponent(String(discordId));
    const s = Number(season);
    let filter = `discord_id=eq.${enc}&season=eq.${s}&valid_to=is.null`;
    if (platform) {
      filter += `&platform=eq.${encodeURIComponent(normalizePlatform(platform))}`;
    }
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
    pklEligible,
    pwsEligible,
    season,
    historyNote,
    replaceRowId,
  }) {
    const uid = String(discordId);
    const enc = encodeURIComponent(uid);
    const s = Number(season);
    const plat = normalizePlatform(platform);
    const eligible = typeof pklEligible === "boolean" ? pklEligible : pwsEligible;
    const nowIso = now();
    const existing = await listUserAccounts(uid, s);

    let decision;
    if (replaceRowId !== undefined && replaceRowId !== null) {
      const target = existing.find((r) => Number(r.id) === Number(replaceRowId)) || null;
      const counts = countByPlatform(existing);
      decision = target
        ? {
            action: "update",
            matched: target,
            existing,
            platform: plat,
            counts,
            platformCount: counts[plat],
            nextPlatformCount: counts[plat],
            currentCount: existing.length,
            nextCount: existing.length,
            isSecondAccount: false,
            isAdditionalAccount: false,
            maxPerPlatform: limits.maxPerPlatform,
            maxAccounts: limits.maxAccounts,
          }
        : decideRegistryAction(existing, { platform: plat, pubgName, accountId }, limits);
    } else {
      decision = decideRegistryAction(existing, { platform: plat, pubgName, accountId }, limits);
    }

    if (decision.action === "block") {
      return {
        ok: false,
        reason: decision.reason || "max_accounts_exceeded",
        blockScope: decision.blockScope || "platform",
        platform: plat,
        message: decision.message,
        existing,
        counts: decision.counts,
        platformCount: decision.platformCount,
        totalCount: existing.length,
        maxPerPlatform: limits.maxPerPlatform,
        maxAccounts: limits.maxAccounts,
      };
    }

    const rowPayload = {
      discord_id: uid,
      real_name: realName,
      platform: plat,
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
    if (hasPwsEligibleCol() && typeof eligible === "boolean") {
      // DB 컬럼명은 기존 스키마 호환을 위해 pws_eligible 유지 (값 = PKL 출전 자격 자기신고)
      rowPayload.pws_eligible = eligible;
    }

    if (decision.action === "update") {
      const matched = decision.matched;
      const changed =
        matched.account_id !== accountId
        || normalizePlatform(matched.platform) !== plat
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
            platform: matched.platform,
            accountId: matched.account_id,
            pubgName: matched.pubg_name,
            nowIso,
          });
          await sbInsert("registry_history", {
            discord_id: uid,
            season: s,
            platform: plat,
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
      const counts = countByPlatform(accounts);
      return {
        ok: true,
        action: "update",
        platform: plat,
        isSecondAccount: false,
        row: updatedRow,
        prev: matched,
        accounts,
        counts,
        platformCount: counts[plat],
        totalCount: accounts.length,
        maxPerPlatform: limits.maxPerPlatform,
        maxAccounts: limits.maxAccounts,
      };
    }

    // decision.action === "insert"
    let inserted;
    try {
      inserted = await sbInsert("clan_registry", rowPayload);
    } catch (e) {
      if (isMaxAccountsTriggerError(e)) {
        const latest = await listUserAccounts(uid, s).catch(() => existing);
        const latestCounts = countByPlatform(latest);
        // 구 §118 MAX 2 트리거가 아직 DB에 남아 3·4번째(타 플랫폼) 추가를 막은 경우 별도 코드로 분류
        if (
          !isPlatformLimitTriggerError(e)
          && latestCounts[plat] < limits.maxPerPlatform
          && latest.length < limits.maxAccounts
        ) {
          const err = new Error("clan_registry_legacy_max_two_trigger");
          err.code = "LEGACY_MAX_TWO_TRIGGER";
          err.cause = e;
          throw err;
        }
        const hitPlatform = isPlatformLimitTriggerError(e) || latestCounts[plat] >= limits.maxPerPlatform;
        return {
          ok: false,
          reason: hitPlatform ? "platform_limit_exceeded" : "max_accounts_exceeded",
          blockScope: hitPlatform ? "platform" : "total",
          platform: plat,
          message: hitPlatform
            ? buildPlatformLimitBlockMessage(plat, limits.maxPerPlatform, limits.maxAccounts)
            : MAX_REGISTRY_BLOCK_MESSAGE,
          existing: latest,
          counts: latestCounts,
          platformCount: latestCounts[plat],
          totalCount: latest.length,
          maxPerPlatform: limits.maxPerPlatform,
          maxAccounts: limits.maxAccounts,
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
        platform: plat,
        pubg_name: pubgName,
        account_id: accountId,
        real_name: realName,
        valid_from: nowIso,
        note: historyNote || (existing.length === 0 ? "최초등록" : `${platformLabel(plat)} ${decision.nextPlatformCount}번째 등록계 추가`),
      });
    } catch (e) {
      console.error("registry_history", e?.message);
    }

    const finalRow = inserted || rowPayload;
    const accounts = [...existing, finalRow];
    const counts = countByPlatform(accounts);
    return {
      ok: true,
      action: "insert",
      platform: plat,
      isSecondAccount: decision.isSecondAccount,
      row: finalRow,
      prev: null,
      accounts,
      counts,
      platformCount: counts[plat],
      totalCount: accounts.length,
      maxPerPlatform: limits.maxPerPlatform,
      maxAccounts: limits.maxAccounts,
    };
  }

  async function unregisterAccount({ discordId, season, rowId, pubgName, platform }) {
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
      const plat = normalizePlatformStrict(platform);
      const pool = plat ? existing.filter((r) => normalizePlatform(r.platform) === plat) : existing;
      target = pool.find((r) => normalizeNickname(r.pubg_name) === norm) || null;
    }

    if (!target) {
      return {
        ok: false,
        reason: "not_found",
        existing,
        counts: countByPlatform(existing),
        totalCount: existing.length,
        maxPerPlatform: limits.maxPerPlatform,
        maxAccounts: limits.maxAccounts,
      };
    }

    await sbDelete("clan_registry", `id=eq.${Number(target.id)}&discord_id=eq.${enc}`);

    const nowIso = now();
    try {
      await closeHistoryForAccount({
        discordId: uid,
        season: s,
        platform: target.platform,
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
      counts: countByPlatform(remaining),
      totalCount: remaining.length,
      maxPerPlatform: limits.maxPerPlatform,
      maxAccounts: limits.maxAccounts,
    };
  }

  async function getBestSeasonRecord({ discordId, season, fetchRanked, preloaded = null }) {
    const accounts = await listUserAccounts(discordId, season);
    return fetchBestSeasonRecord({ accounts, season, fetchRanked, preloaded });
  }

  return {
    MAX_CLAN_REGISTRY_PER_PLATFORM: limits.maxPerPlatform,
    MAX_CLAN_REGISTRY_PER_USER: limits.maxAccounts,
    KAKAO_BEST_STATS_MIN_SEASON,
    listUserAccounts,
    registerAccount,
    unregisterAccount,
    getBestSeasonRecord,
  };
}

// ── REST API 마운트 (읽기 전용 정책 + 로그인 본인 등록계·46시즌+ 최고 전적 조회) ──

function getRegistryPolicy({ currentSeason } = {}) {
  const cur = Number.isInteger(Number(currentSeason)) && Number(currentSeason) > 0
    ? Number(currentSeason)
    : null;
  return {
    maxPerPlatform: MAX_CLAN_REGISTRY_PER_PLATFORM,
    maxTotal: MAX_CLAN_REGISTRY_PER_USER,
    platforms: [...SUPPORTED_PLATFORMS],
    kakaoStatsMinSeason: KAKAO_BEST_STATS_MIN_SEASON,
    bestRecordCount: 1,
    bestRecordRule: "46시즌부터 등록된 카카오·스팀 계정 중 최고 전적 1개 자동 반영",
    leagueName: LEAGUE_NAME,
    currentSeason: cur,
    kakaoStatsActiveNow: cur != null ? isKakaoRankedEligibleSeason(cur) : null,
  };
}

function mountClanRegistryApi(app, deps = {}) {
  const {
    getUser,
    sbSelect,
    pubgRankedByAccount,
    limit,
  } = deps;
  const currentSeasonFn = typeof deps.currentSeason === "function"
    ? deps.currentSeason
    : () => Number(deps.currentSeason || 41);
  const isDbReady = deps.isDbReady || (() => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY));
  const mw = (name, max, winMs) => (typeof limit === "function" ? limit(name, max, winMs) : (_req, _res, next) => next());

  // 1) GET /api/clan-registry/policy — 공개 정책 정본 (PII 없음 · DB 불필요)
  app.get("/api/clan-registry/policy", mw("clan_registry_policy", 60, 60_000), (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.json(getRegistryPolicy({ currentSeason: currentSeasonFn() }));
  });

  // 2) GET /api/clan-registry/me — 로그인 본인 등록계 목록 + 플랫폼별 슬롯 + 선택적 46시즌+ 최고 전적 1개
  app.get("/api/clan-registry/me", mw("clan_registry_me", 30, 60_000), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const u = typeof getUser === "function" ? getUser(req) : null;
    if (!u || !u.id) return res.status(401).json({ error: "login_required" });
    if (!isDbReady() || typeof sbSelect !== "function") {
      return res.status(503).json({ error: "unavailable" });
    }

    const seasonParam = Number(req.query?.season);
    const season = Number.isInteger(seasonParam) && seasonParam > 0 ? seasonParam : currentSeasonFn();
    const includeStats = String(req.query?.include_stats || "") === "1" || String(req.query?.include_stats || "") === "true";

    try {
      const enc = encodeURIComponent(String(u.id));
      const rows = await sbSelect(
        "clan_registry",
        `select=id,platform,pubg_name,account_id,season,active_hours,ownership_confirmed,verified_at,updated_at&discord_id=eq.${enc}&season=eq.${season}&order=id.asc`
      );
      const list = Array.isArray(rows) ? rows : [];
      const counts = countByPlatform(list);
      const accounts = list.map((r) => ({
        id: r.id,
        platform: normalizePlatform(r.platform),
        shard: pubgShardOf(r.platform),
        pubg_name: r.pubg_name || "",
        account_id: r.account_id || null,
        season: Number(r.season) || season,
        active_hours: r.active_hours || null,
        ownership_confirmed: Boolean(r.ownership_confirmed),
        verified_at: r.verified_at || null,
        updated_at: r.updated_at || null,
      }));

      let bestRecord = null;
      if (includeStats && typeof pubgRankedByAccount === "function" && accounts.length) {
        bestRecord = await fetchBestSeasonRecord({
          accounts,
          season,
          fetchRanked: (shard, accountId) => pubgRankedByAccount(shard, accountId),
        });
      }

      return res.json({
        season,
        leagueName: LEAGUE_NAME,
        limits: {
          perPlatform: MAX_CLAN_REGISTRY_PER_PLATFORM,
          total: MAX_CLAN_REGISTRY_PER_USER,
        },
        counts,
        remaining: {
          steam: Math.max(0, MAX_CLAN_REGISTRY_PER_PLATFORM - counts.steam),
          kakao: Math.max(0, MAX_CLAN_REGISTRY_PER_PLATFORM - counts.kakao),
          total: Math.max(0, MAX_CLAN_REGISTRY_PER_USER - counts.total),
        },
        kakaoStatsMinSeason: KAKAO_BEST_STATS_MIN_SEASON,
        kakaoStatsEligible: isKakaoRankedEligibleSeason(season),
        accounts,
        bestRecord,
      });
    } catch (e) {
      return res.status(502).json({ error: "db_error" });
    }
  });
}

module.exports = {
  MAX_CLAN_REGISTRY_PER_PLATFORM,
  MAX_CLAN_REGISTRY_PER_USER,
  KAKAO_BEST_STATS_MIN_SEASON,
  SUPPORTED_PLATFORMS,
  LEAGUE_NAME,
  MAX_REGISTRY_BLOCK_MESSAGE,
  normalizeNickname,
  normalizePlatformStrict,
  normalizePlatform,
  pubgShardOf,
  platformLabel,
  countByPlatform,
  formatPlatformSlotSummary,
  buildPlatformLimitBlockMessage,
  findMatchingAccount,
  decideRegistryAction,
  isKakaoRankedEligibleSeason,
  filterAccountsForSeasonStats,
  compareRankedRecords,
  selectBestSeasonRecord,
  fetchBestSeasonRecord,
  formatBestRecordSummary,
  resolveCommandAction,
  formatAccountList,
  buildMaxReachedMessage,
  buildMyAccountsMessage,
  buildConfirmPrompt,
  buildRegisterSuccessMessage,
  summarizeSeasonStatus,
  isLegacyUniqueConstraintError,
  isPlatformLimitTriggerError,
  isMaxAccountsTriggerError,
  createRegistryService,
  getRegistryPolicy,
  mountClanRegistryApi,
  sortRegistryRows,
  resolveRegistryAccounts,
  pickRegisteredAccount,
  buildClanRegistryDiscordQuery,
  lookupUserClanRegistry,
};
