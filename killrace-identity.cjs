"use strict";
// GmI 킬내기 1인 2계정(/등록계 MAX 2) 정본 식별 · 자동 별칭(auto-alias) 헬퍼 (Item #771 Track B-1)
//   - clan_registry 다중 행 조회 시 season.desc, updated_at.desc 정렬 + platform='steam' 우선 선택 (카카오 단독 보유 시 graceful fallback)
//   - 같은 discord_id 를 공유하는 복수 스팀 account_id 를 killrace:people explicit merge 와 충돌 없이 자동 별칭 병합
//   - explicit merge(ops_state 'killrace:people') > killrace_members 활성 연결 > clan_registry 최신 시즌/갱신 스팀 순으로 canonical root 결정
//   - 서로 다른 discord_id 가 같은 account_id 를 공유하는 모호한 경우는 자동 병합에서 제외 (타인 명의·계정 공유 보호)

const CLAN_REGISTRY_SELECT = "discord_id,discord_name,pubg_name,account_id,platform,season,updated_at";
const CLAN_REGISTRY_ORDER = "season.desc,updated_at.desc";
const CLAN_REGISTRY_USER_LIMIT = 5;
const CLAN_REGISTRY_ALL_LIMIT = 2000;
const ACCOUNT_ID_RE = /^account\.[0-9a-f]{32}$/;

function normalizePlatform(platform) {
  return String(platform || "").trim().toLowerCase() === "kakao" ? "kakao" : "steam";
}

function isSteamRow(row) {
  return normalizePlatform(row && row.platform) === "steam";
}

function parseTimestampMs(val) {
  if (val == null || val === "") return -Infinity;
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) ? ms : -Infinity;
}

function parseSeasonNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : -Infinity;
}

function parseRowId(val) {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : Infinity;
}

function escapePostgrestIlike(text) {
  return encodeURIComponent(String(text || "").replace(/[\\%_*]/g, (c) => "\\" + c));
}

function buildClanRegistryDiscordQuery(discordId, { limit = CLAN_REGISTRY_USER_LIMIT } = {}) {
  const lim = Number.isInteger(limit) && limit > 0 ? limit : CLAN_REGISTRY_USER_LIMIT;
  return `select=${CLAN_REGISTRY_SELECT}&discord_id=eq.${encodeURIComponent(String(discordId))}&order=${CLAN_REGISTRY_ORDER}&limit=${lim}`;
}

function buildClanRegistryIgnQuery(pubgName, { limit = CLAN_REGISTRY_USER_LIMIT } = {}) {
  const lim = Number.isInteger(limit) && limit > 0 ? limit : CLAN_REGISTRY_USER_LIMIT;
  return `select=${CLAN_REGISTRY_SELECT}&pubg_name=ilike.${escapePostgrestIlike(pubgName)}&order=${CLAN_REGISTRY_ORDER}&limit=${lim}`;
}

// clan_registry 행 결정론적 정렬:
//   1) preferPlatform 우선 (기본 'steam' — 스팀이 카카오보다 항상 우선, 카카오가 더 최신이어도 스팀 우선)
//   2) season 내림차순 (예: S43 > S42)
//   3) updated_at 내림차순 (최신 갱신 우선)
//   4) tie-breaker: id 오름차순 → pubg_name 소문자 오름차순 → account_id 오름차순
function sortRegistryRows(rows, { preferPlatform = "steam" } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(
    (r) => r && typeof r === "object" && (String(r.account_id || "").trim() || String(r.pubg_name || "").trim())
  );
  const pref = preferPlatform === "steam" || preferPlatform === "kakao" ? preferPlatform : null;

  return list.slice().sort((a, b) => {
    if (pref) {
      const pa = normalizePlatform(a.platform) === pref ? 0 : 1;
      const pb = normalizePlatform(b.platform) === pref ? 0 : 1;
      if (pa !== pb) return pa - pb;
    }
    const sa = parseSeasonNum(a.season);
    const sb = parseSeasonNum(b.season);
    if (sa !== sb) return sb - sa;

    const ua = parseTimestampMs(a.updated_at);
    const ub = parseTimestampMs(b.updated_at);
    if (ua !== ub) return ub - ua;

    const ia = parseRowId(a.id);
    const ib = parseRowId(b.id);
    if (ia !== ib) return ia - ib;

    const na = String(a.pubg_name || "").trim().toLowerCase();
    const nb = String(b.pubg_name || "").trim().toLowerCase();
    if (na !== nb) return na.localeCompare(nb);

    const aa = String(a.account_id || "").trim();
    const ab = String(b.account_id || "").trim();
    return aa < ab ? -1 : aa > ab ? 1 : 0;
  });
}

// 동일 유저의 clan_registry 행들을 중복 제거 · 우선순위 정렬하여 반환
// - primary: 스팀 우선 1순위 (스팀이 없으면 카카오 fallback)
// - steamAccounts: 등록된 모든 스팀 계정 행 (중복 제거 · 우선순위 순)
// - accountIds / steamAccountIds / allAccountIds / igns / steamIgns
function resolveRegistryAccounts(rows, { preferPlatform = "steam" } = {}) {
  const sorted = sortRegistryRows(rows, { preferPlatform });
  const seen = new Set();
  const accounts = [];

  for (const r of sorted) {
    const plat = normalizePlatform(r.platform);
    const acc = String(r.account_id || "").trim();
    const nick = String(r.pubg_name || "").trim();
    const key = acc ? `${plat}|acc:${acc}` : `${plat}|ign:${nick.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    accounts.push(r);
  }

  const steamAccounts = accounts.filter(isSteamRow);
  const effectivePool = preferPlatform === "steam" && steamAccounts.length ? steamAccounts : accounts;

  const uniqueStrings = (arr, getter) => {
    const out = [];
    const s = new Set();
    for (const item of arr) {
      const v = String(getter(item) || "").trim();
      if (!v) continue;
      const k = v.toLowerCase();
      if (s.has(k)) continue;
      s.add(k);
      out.push(v);
    }
    return out;
  };

  const uniqueExact = (arr, getter) => {
    const out = [];
    const s = new Set();
    for (const item of arr) {
      const v = String(getter(item) || "").trim();
      if (!v || s.has(v)) continue;
      s.add(v);
      out.push(v);
    }
    return out;
  };

  return {
    primary: accounts[0] || null,
    accounts,
    steamAccounts,
    accountIds: uniqueExact(effectivePool, (r) => r.account_id),
    steamAccountIds: uniqueExact(steamAccounts, (r) => r.account_id),
    allAccountIds: uniqueExact(accounts, (r) => r.account_id),
    igns: uniqueStrings(effectivePool, (r) => r.pubg_name),
    steamIgns: uniqueStrings(steamAccounts, (r) => r.pubg_name),
  };
}

// 2계정 보유 유저가 본인 등록 스팀 닉/계정을 명시한 경우 해당 등록계 선택, 타인/미등록 닉이면 primary 반환
function pickRegisteredAccount(resolved, { preferredIgn = null, preferredAccountId = null, preferPlatform = "steam" } = {}) {
  if (!resolved || !Array.isArray(resolved.accounts) || !resolved.accounts.length) return null;
  const pool = preferPlatform === "steam" && resolved.steamAccounts && resolved.steamAccounts.length
    ? resolved.steamAccounts
    : resolved.accounts;

  const wantAcc = String(preferredAccountId || "").trim();
  if (wantAcc) {
    const byAcc = pool.find((r) => String(r.account_id || "").trim() === wantAcc);
    if (byAcc) return byAcc;
  }

  const wantIgn = String(preferredIgn || "").trim().toLowerCase();
  if (wantIgn) {
    const byIgn = pool.find((r) => String(r.pubg_name || "").trim().toLowerCase() === wantIgn);
    if (byIgn) return byIgn;
  }

  return resolved.primary || pool[0] || null;
}

// 고리 안전 루트 추적기 (killrace-career mergeRootOf 와 동일 규약)
function followMergeRoot(merge, acc) {
  let cur = acc;
  const seen = new Set([cur]);
  while (typeof merge[cur] === "string" && merge[cur] && !seen.has(merge[cur])) {
    cur = merge[cur];
    seen.add(cur);
  }
  return cur;
}

// canonical 에서 따라갔을 때 acc 에 도달하면 고리 생성
function wouldCreateCycle(merge, acc, canonical) {
  let cur = canonical;
  const seen = new Set();
  while (typeof cur === "string" && cur && !seen.has(cur)) {
    if (cur === acc) return true;
    seen.add(cur);
    cur = merge[cur];
  }
  return false;
}

// explicitMerge(ops_state 'killrace:people') + clan_registry + killrace_members + killrace_member_links 를 합쳐
// 같은 discord_id 소속 복수 스팀 account_id 를 자동 별칭 병합한 effective merge map 을 만든다.
//   - explicitMerge 의 기존 매핑은 절대 덮어쓰지 않는다 (explicit override 최우선).
//   - 스팀 계정만 자동 병합한다 (kakao 제외).
//   - 2명 이상의 서로 다른 discord_id 에 동시에 나타나는 account_id 는 안전상 자동 병합에서 제외한다.
//   - 단일 계정 유저 · 미연결 유저는 0건 변경 (무영향).
//   - host_unlink 이력은 자동 병합에 포함하지 않는다 (link / relink 만 반영).
function buildEffectiveMergeMap({
  explicitMerge = null,
  registryRows = [],
  memberRows = [],
  memberLinkRows = [],
} = {}) {
  const out = {};
  const explicitTargets = new Set();
  const explicitParticipants = new Set();

  if (explicitMerge && typeof explicitMerge === "object") {
    for (const [rawFrom, rawTo] of Object.entries(explicitMerge)) {
      const from = String(rawFrom || "").trim();
      const to = String(rawTo || "").trim();
      if (!from || !to || from === to) continue;
      out[from] = to;
      explicitTargets.add(to);
      explicitParticipants.add(from);
      explicitParticipants.add(to);
    }
  }

  // member_id -> discord_id 역인덱스 (killrace_member_links 연동용)
  const memberDiscordById = new Map();
  const activeMemberAccByDiscord = new Map();
  const ownersByAcc = new Map();
  const addOwner = (acc, uid) => {
    if (!acc || !uid) return;
    if (!ownersByAcc.has(acc)) ownersByAcc.set(acc, new Set());
    ownersByAcc.get(acc).add(uid);
  };

  const regRowsByDiscord = new Map();
  for (const r of Array.isArray(registryRows) ? registryRows : []) {
    if (!r || typeof r !== "object" || !isSteamRow(r)) continue;
    const uid = String(r.discord_id || "").trim();
    const acc = String(r.account_id || "").trim();
    if (!uid || !acc) continue;
    addOwner(acc, uid);
    if (!regRowsByDiscord.has(uid)) regRowsByDiscord.set(uid, []);
    regRowsByDiscord.get(uid).push(r);
  }

  const extraAccsByDiscord = new Map();
  const addExtra = (uid, acc) => {
    if (!uid || !acc) return;
    if (!extraAccsByDiscord.has(uid)) extraAccsByDiscord.set(uid, []);
    extraAccsByDiscord.get(uid).push(acc);
  };

  for (const m of Array.isArray(memberRows) ? memberRows : []) {
    if (!m || typeof m !== "object") continue;
    const uid = String(m.discord_id || "").trim();
    if (m.id != null && uid) memberDiscordById.set(Number(m.id), uid);
    if (!uid || !isSteamRow(m)) continue;
    const acc = String(m.account_id || "").trim();
    if (!acc) continue;
    addOwner(acc, uid);
    if (!activeMemberAccByDiscord.has(uid)) activeMemberAccByDiscord.set(uid, acc);
    addExtra(uid, acc);
  }

  for (const lk of Array.isArray(memberLinkRows) ? memberLinkRows : []) {
    if (!lk || typeof lk !== "object" || !isSteamRow(lk)) continue;
    const action = String(lk.action || "").trim().toLowerCase();
    if (action !== "link" && action !== "relink") continue;
    const uid = lk.discord_id != null
      ? String(lk.discord_id).trim()
      : (lk.member_id != null ? memberDiscordById.get(Number(lk.member_id)) || "" : "");
    const acc = String(lk.account_id || "").trim();
    if (!uid || !acc) continue;
    addOwner(acc, uid);
    addExtra(uid, acc);
  }

  // 2개 이상 discord_id 가 공유하는 account_id 는 자동 병합 제외
  const ambiguousAccs = new Set();
  for (const [acc, uids] of ownersByAcc.entries()) {
    if (uids.size > 1) ambiguousAccs.add(acc);
  }

  const allDiscordIds = [...new Set([...regRowsByDiscord.keys(), ...extraAccsByDiscord.keys()])].sort();

  for (const uid of allDiscordIds) {
    const userReg = resolveRegistryAccounts(regRowsByDiscord.get(uid) || [], { preferPlatform: "steam" });
    const orderedAccs = [];
    const seen = new Set();
    const pushAcc = (acc) => {
      if (!acc || ambiguousAccs.has(acc) || seen.has(acc)) return;
      seen.add(acc);
      orderedAccs.push(acc);
    };

    const memberAcc = activeMemberAccByDiscord.get(uid) || null;
    if (memberAcc) pushAcc(memberAcc);
    for (const acc of userReg.steamAccountIds) pushAcc(acc);
    for (const acc of extraAccsByDiscord.get(uid) || []) pushAcc(acc);

    if (orderedAccs.length < 2) continue;

    // Canonical root 결정 우선순위:
    //   1) explicitMerge 에 참여 중인 계정 중 명시적 루트(타겟이면서 송신자가 아닌 계정) 우선, 없으면 참여 계정의 explicit root
    //   2) killrace_members 활성 연결 스팀 계정
    //   3) clan_registry 최우선(최신 시즌 · 최신 updated_at) 스팀 계정
    let canonical = null;
    const explicitRootCand = orderedAccs.find(
      (acc) => explicitTargets.has(acc) && !Object.prototype.hasOwnProperty.call(out, acc)
    );
    if (explicitRootCand) {
      canonical = explicitRootCand;
    } else {
      const explicitAny = orderedAccs.find((acc) => explicitParticipants.has(acc));
      if (explicitAny) {
        canonical = followMergeRoot(out, explicitAny);
      } else if (memberAcc && !ambiguousAccs.has(memberAcc)) {
        canonical = followMergeRoot(out, memberAcc);
      } else {
        canonical = followMergeRoot(out, orderedAccs[0]);
      }
    }

    if (!canonical) continue;

    for (const acc of orderedAccs) {
      if (acc === canonical) continue;
      if (Object.prototype.hasOwnProperty.call(out, acc)) continue;
      if (followMergeRoot(out, acc) === canonical) continue;
      if (wouldCreateCycle(out, acc, canonical)) continue;
      out[acc] = canonical;
    }
  }

  return out;
}

// merge 그래프에서 accountId 와 같은 사람으로 묶인 모든 account_id (양방향 연결 성분)
function aliasGroupOf(accountId, merge = {}) {
  const start = String(accountId || "").trim();
  if (!start) return [];
  const group = new Set([start]);
  const entries = Object.entries(merge && typeof merge === "object" ? merge : {});
  for (let grew = true; grew;) {
    grew = false;
    for (const [a, b] of entries) {
      if (!a || !b) continue;
      if (group.has(a) && !group.has(b)) { group.add(b); grew = true; }
      if (group.has(b) && !group.has(a)) { group.add(a); grew = true; }
    }
  }
  return [...group].sort();
}

// event_match_players 이력이 아직 없는 2번째 스팀 계정도 tierRowsByMerge 에서 닉을 찾을 수 있게 fallback ignRows 생성
function buildRegistryIgnRows(registryRows = [], memberRows = []) {
  const out = [];
  const sortedReg = sortRegistryRows(
    (Array.isArray(registryRows) ? registryRows : []).filter(isSteamRow),
    { preferPlatform: "steam" }
  );
  for (const r of sortedReg) {
    const acc = String(r.account_id || "").trim();
    const ign = String(r.pubg_name || "").trim();
    if (acc && ign) out.push({ account_id: acc, ign, started_at: r.updated_at || null });
  }
  for (const m of Array.isArray(memberRows) ? memberRows : []) {
    if (!m || typeof m !== "object" || !isSteamRow(m)) continue;
    const acc = String(m.account_id || "").trim();
    const ign = String(m.ign || "").trim();
    if (acc && ign) out.push({ account_id: acc, ign, started_at: m.updated_at || m.linked_at || null });
  }
  return out;
}

// ── Async Supabase 조회 헬퍼 (읽기 전용 · 실패 시 비차단 빈 결과) ──

async function lookupUserClanRegistry(sbSelect, discordId, opts = {}) {
  if (!sbSelect || !discordId) return resolveRegistryAccounts([], opts);
  try {
    const uid = String(discordId).trim();
    const rows = await sbSelect("clan_registry", buildClanRegistryDiscordQuery(uid, opts));
    const filtered = (Array.isArray(rows) ? rows : []).filter(
      (r) => r && (r.discord_id == null || String(r.discord_id).trim() === uid)
    );
    return resolveRegistryAccounts(filtered, opts);
  } catch (_) {
    return resolveRegistryAccounts([], opts);
  }
}

async function lookupPubgNameClanRegistry(sbSelect, pubgName, opts = {}) {
  if (!sbSelect || !pubgName) return resolveRegistryAccounts([], opts);
  try {
    const want = String(pubgName).trim().toLowerCase();
    const rows = await sbSelect("clan_registry", buildClanRegistryIgnQuery(pubgName, opts));
    const exact = (Array.isArray(rows) ? rows : []).filter(
      (r) => r && String(r.pubg_name || "").trim().toLowerCase() === want
    );
    return resolveRegistryAccounts(exact, opts);
  } catch (_) {
    return resolveRegistryAccounts([], opts);
  }
}

async function loadEffectiveMerge(sbSelect, explicitMerge = null, { includeMemberLinks = true, limit = CLAN_REGISTRY_ALL_LIMIT } = {}) {
  const baseExplicit = explicitMerge && typeof explicitMerge === "object" ? explicitMerge : null;
  if (!sbSelect) {
    return {
      merge: buildEffectiveMergeMap({ explicitMerge: baseExplicit || {} }),
      registryRows: [],
      memberRows: [],
      memberLinkRows: [],
    };
  }
  const lim = Number.isInteger(limit) && limit > 0 ? limit : CLAN_REGISTRY_ALL_LIMIT;
  const [peopleRows, registryRows, memberRows, memberLinkRows] = await Promise.all([
    baseExplicit
      ? Promise.resolve(null)
      : sbSelect("ops_state", "select=value&key=eq.killrace%3Apeople&limit=1").catch(() => []),
    sbSelect(
      "clan_registry",
      `select=${CLAN_REGISTRY_SELECT}&discord_id=not.is.null&order=${CLAN_REGISTRY_ORDER}&limit=${lim}`
    ).catch(() => []),
    sbSelect(
      "killrace_members",
      `select=id,discord_id,platform,account_id,ign,linked_at,updated_at&account_id=not.is.null&limit=${lim}`
    ).catch(() => []),
    includeMemberLinks
      ? sbSelect(
          "killrace_member_links",
          `select=member_id,action,platform,account_id,ign,created_at&member_id=not.is.null&order=created_at.desc&limit=${lim}`
        ).catch(() => [])
      : Promise.resolve([]),
  ]);

  const explicit = baseExplicit
    || (Array.isArray(peopleRows) && peopleRows[0] && peopleRows[0].value && typeof peopleRows[0].value.merge === "object"
      ? peopleRows[0].value.merge
      : {});

  const safeReg = Array.isArray(registryRows) ? registryRows : [];
  const safeMem = Array.isArray(memberRows) ? memberRows : [];
  const safeLinks = Array.isArray(memberLinkRows) ? memberLinkRows : [];

  return {
    merge: buildEffectiveMergeMap({
      explicitMerge: explicit,
      registryRows: safeReg,
      memberRows: safeMem,
      memberLinkRows: safeLinks,
    }),
    registryRows: safeReg,
    memberRows: safeMem,
    memberLinkRows: safeLinks,
  };
}

module.exports = {
  CLAN_REGISTRY_SELECT,
  CLAN_REGISTRY_ORDER,
  CLAN_REGISTRY_USER_LIMIT,
  CLAN_REGISTRY_ALL_LIMIT,
  ACCOUNT_ID_RE,
  normalizePlatform,
  isSteamRow,
  buildClanRegistryDiscordQuery,
  buildClanRegistryIgnQuery,
  sortRegistryRows,
  resolveRegistryAccounts,
  pickRegisteredAccount,
  followMergeRoot,
  buildEffectiveMergeMap,
  aliasGroupOf,
  buildRegistryIgnRows,
  lookupUserClanRegistry,
  lookupPubgNameClanRegistry,
  loadEffectiveMerge,
};
