"use strict";
// ═══════════════ 킬내기 기프티콘함 · 상금 적립 안내 (docs/killrace-api.md §1.30 · DDL §76) ═══════════════
// 소관 GmI(카지노 트랙 휴면 중 MRIacademy 대행 · 지휘 10/11). 앱은 택배 상자와 송장만 든다 — 오너가 함에 넣고, 받는 사람만 연다.
// **이 모듈은 돈을 보내지 않는다**(이체 · 결제 실행 코드 없음). 현금 상금은 §1.20 원장 길 그대로이고, 여기서는 「적립 안내」 DM 만 한다.
// ⚠️ 코드 · 사진 주소는 받는 사람의 「열기」 응답에만 싣는다 — 목록 · 로그 · DM · 카드 · 오너 목록 어디에도 없다. 계정 번호 · 디스코드 번호도 응답에 없다.

const GIFT = "killrace_gift_box";
const SHIP = "killrace_coin_shipping";
const BUCKET = "killrace-gifts";
const NOTIFIED_KEY = "killrace:prize:notified";    // { _since: ISO, [원장 줄 id]: ISO | { failedAt } }
const PENDING_KEY = "killrace:gift:pending";        // 오너가 코드 · 만료일을 넣기 전 준비 줄(§1.30.4)
const GCUP_KEY_PREFIX = "killrace:gift:gcup:";      // 0-DDL G드컵 치킨 선택 · 일괄 지급 캠페인(ops_state · §1.30.6)
const GCUP_DEFAULT_CAMPAIGN = "2026-12-20";
const GCUP_CAMPAIGN_RE = /^[A-Za-z0-9_-]{1,32}$/;
const GCUP_SLOT_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const GCUP_CHOICES = Object.freeze({
  bone: Object.freeze({ key: "bone", shortLabel: "뼈", label: "BBQ 황금올리브 (뼈)", itemName: "BBQ 황금올리브 (뼈)" }),
  boneless: Object.freeze({ key: "boneless", shortLabel: "순살", label: "BBQ 황금올리브 (순살)", itemName: "BBQ 황금올리브 (순살)" }),
});
const GCUP_CHOICE_LIST = Object.freeze([GCUP_CHOICES.bone, GCUP_CHOICES.boneless]);
const GCUP_CATEGORIES = Object.freeze({
  rank1: Object.freeze({ key: "rank1", prefix: "r1", label: "1등 (팀원 1~4번)", maxSlots: 4, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  rank2: Object.freeze({ key: "rank2", prefix: "r2", label: "2등 (팀원 1~3번)", maxSlots: 3, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  rank3: Object.freeze({ key: "rank3", prefix: "r3", label: "3등 (팀원 1~2번)", maxSlots: 2, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  rank4: Object.freeze({ key: "rank4", prefix: "r4", label: "4등 (팀원 1번)", maxSlots: 1, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  solo_rank1: Object.freeze({ key: "solo_rank1", prefix: "s1", label: "솔로전 1등 (태이고 35명)", maxSlots: 1, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  solo_kill1: Object.freeze({ key: "solo_kill1", prefix: "sk", label: "솔로전 킬 1등", maxSlots: 1, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  killrace9_rank1: Object.freeze({ key: "killrace9_rank1", prefix: "kr9", label: "12/10 9회 킬내기 1등 (현성팀)", maxSlots: 4, defaultFunding: "clan", sponsor: null, recipientType: "clan" }),
  sponsor_team: Object.freeze({ key: "sponsor_team", prefix: "sp", label: "isshoman(진환) 응원팀 찬조", maxSlots: 4, defaultFunding: "sponsor", sponsor: "isshoman", recipientType: "clan" }),
  viewer: Object.freeze({ key: "viewer", prefix: "vw", label: "isshoman(진환) 시청자 추첨", maxSlots: 1, defaultFunding: "sponsor", sponsor: "isshoman", recipientType: "viewer" }),
});
const GCUP_CATEGORY_KEYS = Object.freeze(Object.keys(GCUP_CATEGORIES));
// 12/20 G드컵 최종 확정 12명 + 12/10 9회 킬내기(event_id=10) 1등 현성팀 4명 = 총 16마리 정본 시드(0-DDL · 개인 디스코드 ID/실명/연락처 0)
const GCUP_2026_12_20_SEED_VERSION = "2026-12-20-confirmed-16-v4";
const GCUP_2026_12_20_PREV_TITLES = Object.freeze([
  "12/20 G드컵 BBQ 황금올리브 지급 (15마리)",
  "12/20 G드컵 BBQ 황금올리브 지급 (확정 11명 + 추가 예정)",
  "12/20 G드컵 BBQ 황금올리브 지급 (최종 확정 12명)",
]);
const GCUP_2026_12_20_CONFIRMED_12 = Object.freeze([
  Object.freeze({ slotId: "r1-1", category: "rank1", slotOrder: 1, ign: "Xerath07", reason: "3R 1등 (2팀 민준07팀 1번)", note: "민준07" }),
  Object.freeze({ slotId: "r1-2", category: "rank1", slotOrder: 2, ign: "bhj_04_", proxyIgn: "Xerath07", isGuest: true, reason: "3R 1등 (2팀 민준07팀 2번 · 지인)", note: "수인 (민준07 지인 · 대리선택)" }),
  Object.freeze({ slotId: "r1-3", category: "rank1", slotOrder: 3, ign: "qwjqiorfjqoi", proxyIgn: "Xerath07", isGuest: true, reason: "3R 1등 (2팀 민준07팀 3번 · 지인)", note: "세종 (민준07 지인 · 대리선택)" }),
  Object.freeze({ slotId: "r1-4", category: "rank1", slotOrder: 4, ign: "GmI_Shelter", reason: "3R 1등 (2팀 민준07팀 4번)", note: "쉘터" }),
  Object.freeze({ slotId: "r2-1", category: "rank2", slotOrder: 1, ign: "Dobal04", reason: "3R 2등 (6팀 범석팀 1번)", note: "범석" }),
  Object.freeze({ slotId: "r2-2", category: "rank2", slotOrder: 2, ign: "Sorry_1vs4", reason: "3R 2등 (6팀 범석팀 2번)", note: "용개" }),
  Object.freeze({ slotId: "r2-3", category: "rank2", slotOrder: 3, ign: "GODOCY", reason: "3R 2등 (6팀 범석팀 3번)", note: "위켄드" }),
  Object.freeze({ slotId: "r3-1", category: "rank3", slotOrder: 1, ign: "GmI_Hyun", reason: "3R 3등 (7팀 현성팀 1번)", note: "현성" }),
  Object.freeze({ slotId: "r3-2", category: "rank3", slotOrder: 2, ign: "OPPA_Hi_OwO", reason: "3R 3등 (7팀 현성팀 2번)", note: "넓적부리황새" }),
  Object.freeze({ slotId: "r4-1", category: "rank4", slotOrder: 1, ign: "GmI_seonw00", reason: "3R 4등 (12팀 선우팀 1번)", note: "선우" }),
  Object.freeze({ slotId: "s1-1", category: "solo_rank1", slotOrder: 1, ign: "TERY_-", reason: "솔로전 1등 (태이고 35명)", note: "테리" }),
  Object.freeze({ slotId: "sk-1", category: "solo_kill1", slotOrder: 1, ign: "GmI_yoonpyo", reason: "솔로전 킬 1등 (클랜장 최종 확정)", note: "윤표" }),
]);
const KILLRACE_9TH_2026_12_10_WINNERS_4 = Object.freeze([
  Object.freeze({ slotId: "kr9-1", category: "killrace9_rank1", slotOrder: 1, platform: "steam", eventId: 10, ign: "GmI_Hyun", reason: "12/10 9회 킬내기 1등 (현성팀 1번)", note: "현성" }),
  Object.freeze({ slotId: "kr9-2", category: "killrace9_rank1", slotOrder: 2, platform: "steam", eventId: 10, ign: "GmI_Lara", reason: "12/10 9회 킬내기 1등 (현성팀 2번)", note: "라라" }),
  Object.freeze({ slotId: "kr9-3", category: "killrace9_rank1", slotOrder: 3, platform: "steam", eventId: 10, ign: "GmI_salgu2", altIgns: Object.freeze(["GmI_salgu22"]), reason: "12/10 9회 킬내기 1등 (현성팀 3번)", note: "살구 (GmI_salgu22)" }),
  Object.freeze({ slotId: "kr9-4", category: "killrace9_rank1", slotOrder: 4, platform: "steam", eventId: 10, ign: "GmI_MINE", reason: "12/10 9회 킬내기 1등 (현성팀 4번)", note: "민이" }),
]);
const GCUP_2026_12_20_CONFIRMED_16 = Object.freeze([
  ...GCUP_2026_12_20_CONFIRMED_12,
  ...KILLRACE_9TH_2026_12_10_WINNERS_4,
]);
const GCUP_CONFIRMED_SEEDS = Object.freeze({
  [GCUP_DEFAULT_CAMPAIGN]: Object.freeze({
    version: GCUP_2026_12_20_SEED_VERSION,
    title: "12/20 G드컵(12명) + 12/10 9회 킬내기(4명) BBQ 황금올리브 지급 (총 16마리)",
    slots: GCUP_2026_12_20_CONFIRMED_16,
  }),
});
const SIGN_SECONDS = 60;
const KEEP_AFTER_RECEIVED_MS = 30 * 86400e3;
const KEEP_AFTER_EXPIRY_MS = 7 * 86400e3;
const { APP_HOME: APP_URL } = require("./killrace-members.cjs");   // 킬내기 앱 주소 정본
const { shipOut } = require("./killrace-coin.cjs");                 // 배송 칸 { state, trackingNo } 정본(§1.28.6a)

const kstDay = (ms) => new Date(Number(ms) + 9 * 3600e3).toISOString().slice(0, 10);
const kstHour = (ms) => new Date(Number(ms) + 9 * 3600e3).getUTCHours();

// ═══════════════ 순수 함수 (scripts/killrace-gift.test.cjs) ═══════════════
// 넣기 입력 검사 — 기프티콘은 만료일 필수(need_expiry) · 사진 또는 코드 하나 이상(need_payload) · 실물은 둘 다 해당 없음
function giftInput(b, today) {
  if (!b || typeof b !== "object") return { error: "invalid_body" };
  const kind = b.kind === "physical" ? "physical" : b.kind == null || b.kind === "gifticon" ? "gifticon" : null;
  if (!kind) return { error: "invalid_body" };
  const itemName = typeof b.itemName === "string" ? b.itemName.trim() : "";
  if (itemName.length < 1 || itemName.length > 40) return { error: "invalid_body" };
  const funding = b.funding == null ? "owner" : b.funding;
  if (!["owner", "sponsor"].includes(funding)) return { error: "invalid_body" };
  const krw = b.krwValue == null || b.krwValue === "" ? null : Number(b.krwValue);
  if (krw != null && !(Number.isInteger(krw) && krw >= 0 && krw <= 1000000)) return { error: "invalid_body" };
  const reason = b.reason == null ? null : String(b.reason).trim().slice(0, 40) || null;
  const eventId = b.eventId == null || b.eventId === "" ? null : Number(b.eventId);
  if (eventId != null && !(Number.isInteger(eventId) && eventId > 0)) return { error: "invalid_body" };
  const code = b.code == null || b.code === "" ? null : String(b.code).trim();
  if (code != null && (code.length < 1 || code.length > 200)) return { error: "invalid_body" };
  const hasImage = !!b.image;
  let expiresOn = null;
  if (kind === "gifticon") {
    if (!b.expiresOn) return { error: "need_expiry" };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.expiresOn)) || Number.isNaN(Date.parse(b.expiresOn))) return { error: "invalid_body" };
    if (today && String(b.expiresOn) < today) return { error: "already_expired" };
    if (!code && !hasImage) return { error: "need_payload" };
    expiresOn = String(b.expiresOn);
  }
  return { ok: true, row: { kind, item_name: itemName, funding, krw_value: krw, reason, event_id: eventId, code: kind === "gifticon" ? code : null, expires_on: expiresOn }, hasImage: kind === "gifticon" && hasImage };
}

// 목록 한 줄(받는 사람 · 오너 공통) — 코드 · 사진 주소 없음 · 실물만 ship(§1.28.6a · 주소 · 연락처 없음)
function giftView(r, eventNames = {}, sh = null) {
  return { id: Number(r.id), kind: r.kind, item: r.item_name, event: r.event_id ? { id: Number(r.event_id), name: eventNames[Number(r.event_id)] || null } : null,
    reason: r.reason || null, expiresOn: r.expires_on || null, state: r.state, createdAt: r.created_at, openedAt: r.opened_at || null,
    receivedAt: r.received_at || null, purged: !!r.purged_at, ship: r.kind === "physical" ? shipOut(sh) : null };
}

// 정리 대상 — 받았어요 + 30일 · 만료일 + 7일(안 받았으면 expired) · 이미 비운 줄은 빼고
function purgeDue(rows, t) {
  const out = [];
  for (const r of rows || []) {
    if (r.purged_at || r.kind === "physical") continue;
    if (r.state === "received" && r.received_at && t - Date.parse(r.received_at) >= KEEP_AFTER_RECEIVED_MS) { out.push({ id: r.id, state: "received" }); continue; }
    if (r.expires_on && ["registered", "opened", "received", "expired"].includes(r.state)) {
      const exp = Date.parse(`${r.expires_on}T23:59:59+09:00`);
      if (t - exp >= KEEP_AFTER_EXPIRY_MS) out.push({ id: r.id, state: r.state === "received" ? "received" : "expired" });
    }
  }
  return out;
}

// 적립 안내 대상 — since 뒤에 생긴 적립 줄 중 안내 기록이 없는 것(실패도 기록이라 다시 안 보낸다)
function notifyTargets(rows, notified, { includeOld = false } = {}) {
  const since = notified && notified._since ? Date.parse(notified._since) : Infinity;
  return (rows || []).filter((r) => r.kind === "accrue" && !(notified && notified[r.id]) && (includeOld || Date.parse(r.created_at) >= since));
}
const won = (n) => `${Number(n || 0).toLocaleString("en-US")}원`;
const accrueText = (amount) => `킬내기 상금 ${won(amount)}이 적립됐어요. 3만 원부터 앱 「내 상금」에서 지급 요청할 수 있어요 ${APP_URL}`;
const arrivedText = () => `기프티콘함에 선물이 도착했어요. 앱에서 열어 주세요 ${APP_URL}`;

// ═══════════════ 12/20 G드컵 BBQ 황금올리브(뼈/순살 2종) 0-DDL 순수 함수 ═══════════════
function normCampaignId(raw) {
  if (raw == null || raw === "") return GCUP_DEFAULT_CAMPAIGN;
  const s = String(raw).trim();
  return GCUP_CAMPAIGN_RE.test(s) ? s : null;
}
const gcupOpsKey = (campaignId) => `${GCUP_KEY_PREFIX}${campaignId}`;

// 2종 통일 상품 검증 — "bone" | "boneless" 만 허용
function normalizeChoice(raw) {
  if (typeof raw !== "string") return null;
  const k = raw.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(GCUP_CHOICES, k) ? GCUP_CHOICES[k] : null;
}

function defaultCampaign(campaignId) {
  return {
    id: campaignId,
    title: campaignId === GCUP_DEFAULT_CAMPAIGN ? "12/20 G드컵(12명) + 12/10 9회 킬내기(4명) BBQ 황금올리브 지급 (총 16마리)" : `G드컵 BBQ 황금올리브 지급 (${campaignId})`,
    eventId: null,
    slots: [],
    createdAt: null,
    updatedAt: null,
  };
}

function materializeSeedSlots(seedList, nowIso = "2026-12-20T15:04:00.000Z") {
  return (seedList || []).map((entry) => {
    const cat = GCUP_CATEGORIES[entry.category] || GCUP_CATEGORIES.rank1;
    const eventId = entry.eventId != null && Number.isInteger(Number(entry.eventId)) && Number(entry.eventId) > 0 ? Number(entry.eventId) : null;
    return {
      slotId: entry.slotId,
      category: cat.key,
      categoryLabel: cat.label,
      slotOrder: Number(entry.slotOrder) || 1,
      reason: String(entry.reason || cat.label).slice(0, 40),
      funding: cat.defaultFunding,
      sponsor: cat.sponsor,
      recipientType: cat.recipientType === "viewer" ? "viewer" : "clan",
      platform: cat.recipientType === "viewer" ? null : (entry.platform === "kakao" ? "kakao" : "steam"),
      accountId: null,
      accountResolved: false,
      resolveHint: null,
      ign: entry.ign || null,
      ...(Array.isArray(entry.altIgns) && entry.altIgns.length ? { altIgns: [...entry.altIgns] } : {}),
      proxyIgn: entry.proxyIgn || null,
      isGuest: !!entry.isGuest,
      viewerName: entry.viewerName || null,
      note: entry.note || null,
      eventId,
      choice: null,
      choiceAt: null,
      choiceBy: null,
      giftId: null,
      dispatchedAt: null,
      manualDispatchedAt: null,
      manualNote: null,
      status: "active",
      cancelReason: null,
      cancelledAt: null,
      seeded: true,
      createdAt: nowIso,
    };
  });
}

// 기존 ops_state를 비파괴 보존하면서 시드 업그레이드 시 누락 슬롯(예: 11명 → 12명 윤표)만 안전·멱등 보강
function shouldApplySeedMerge(stored, seedCfg) {
  if (!seedCfg || !Array.isArray(seedCfg.slots) || seedCfg.slots.length === 0) return false;
  if (!stored || typeof stored !== "object") return true;
  if (stored.seedApplied === "manual_replace") return false;
  if (stored.seedApplied === seedCfg.version) return false;
  if (stored.seedApplied) return true;
  const slots = Array.isArray(stored.slots) ? stored.slots : [];
  if (slots.length === 0) return true;
  if (slots.some((s) => s && s.seeded === true)) return true;
  return false;
}

function mergeSeedSlots(campaign, seedCfg, { nowIso = "2026-12-20T15:04:00.000Z" } = {}) {
  if (!shouldApplySeedMerge(campaign, seedCfg)) return { campaign, added: 0, upgraded: false };
  const seedById = new Map((seedCfg.slots || []).filter((e) => e && e.slotId).map((e) => [e.slotId, e]));
  const existingSlots = (Array.isArray(campaign && campaign.slots) ? campaign.slots : []).map((s) => {
    if (!s || !s.slotId || s.giftId != null || s.manualDispatchedAt) return s;
    const seed = seedById.get(s.slotId);
    if (!seed || !Array.isArray(seed.altIgns) || !seed.altIgns.length) return s;
    const sIgnLow = String(s.ign || "").toLowerCase();
    const matchesAlt = seed.altIgns.some((a) => a && String(a).toLowerCase() === sIgnLow);
    if (!matchesAlt) return s;
    return {
      ...s,
      ign: seed.ign || s.ign,
      altIgns: [...seed.altIgns],
      note: seed.note || s.note,
    };
  });
  const existingIds = new Set(existingSlots.map((s) => s && s.slotId).filter(Boolean));
  const existingCatIgn = new Set();
  for (const s of existingSlots) {
    if (!s || !s.category) continue;
    if (s.ign) existingCatIgn.add(`${s.category}:${String(s.ign).toLowerCase()}`);
    if (Array.isArray(s.altIgns)) {
      for (const a of s.altIgns) if (a) existingCatIgn.add(`${s.category}:${String(a).toLowerCase()}`);
    }
  }
  const missingEntries = seedCfg.slots.filter((entry) => {
    if (!entry || !entry.slotId) return false;
    if (existingIds.has(entry.slotId)) return false;
    if (entry.category && entry.ign && existingCatIgn.has(`${entry.category}:${String(entry.ign).toLowerCase()}`)) return false;
    if (entry.category && Array.isArray(entry.altIgns) && entry.altIgns.some((a) => a && existingCatIgn.has(`${entry.category}:${String(a).toLowerCase()}`))) return false;
    return true;
  });
  const addedSlots = materializeSeedSlots(missingEntries, nowIso);
  const curTitle = campaign && campaign.title;
  const nextTitle = (!curTitle || GCUP_2026_12_20_PREV_TITLES.includes(curTitle))
    ? (seedCfg.title || curTitle)
    : curTitle;
  const next = {
    ...(campaign && typeof campaign === "object" ? campaign : {}),
    title: nextTitle,
    seedApplied: seedCfg.version || "v2",
    slots: [...existingSlots, ...addedSlots],
  };
  return { campaign: next, added: addedSlots.length, upgraded: true };
}

// 12/20 G드컵 15마리 프리셋(1등4 · 2등3 · 3등2 · 4등1 + 솔로전 + isshoman 찬조팀4 + 비클랜원 시청자1) 슬롯 생성 · 검증
function buildGcupPresetSlots(body, { existingIds = new Set(), nowIso = new Date().toISOString() } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_body" };
  const eventId = body.eventId == null || body.eventId === "" ? null : Number(body.eventId);
  if (eventId != null && !(Number.isInteger(eventId) && eventId > 0)) return { error: "invalid_body" };
  const used = new Set(existingIds);
  const nextId = (prefix, idx) => {
    let id = `${prefix}-${idx}`;
    let n = idx;
    while (used.has(id)) { n += 1; id = `${prefix}-${n}`; }
    used.add(id);
    return id;
  };
  const slots = [];
  const teamGroups = [
    ["rank1", body.rank1],
    ["rank2", body.rank2],
    ["rank3", body.rank3],
    ["rank4", body.rank4],
    ["solo_rank1", body.soloRank1 ?? body.solo_rank1],
    ["solo_kill1", body.soloKill1 ?? body.solo_kill1],
    ["sponsor_team", body.sponsorTeam ?? body.sponsor_team],
  ];
  for (const [catKey, rawList] of teamGroups) {
    if (rawList == null) continue;
    if (!Array.isArray(rawList)) return { error: "invalid_body" };
    const cat = GCUP_CATEGORIES[catKey];
    const cleaned = rawList
      .map((entry) => {
        if (typeof entry === "string") return { ign: entry.trim(), platform: "steam", note: null, choice: null };
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          return {
            ign: typeof entry.ign === "string" ? entry.ign.trim() : "",
            platform: entry.platform === "kakao" ? "kakao" : "steam",
            note: entry.note == null ? null : String(entry.note).trim().slice(0, 80) || null,
            choice: entry.choice == null || entry.choice === "" ? null : entry.choice,
          };
        }
        return null;
      })
      .filter((x) => x === null || x.ign !== "");
    if (cleaned.some((x) => x === null)) return { error: "invalid_body" };
    if (cleaned.length > cat.maxSlots) return { error: "slot_limit_exceeded", category: catKey, max: cat.maxSlots };
    for (let i = 0; i < cleaned.length; i++) {
      const item = cleaned[i];
      if (item.ign.length < 1 || item.ign.length > 40) return { error: "invalid_body" };
      let choiceKey = null;
      if (item.choice != null) {
        const c = normalizeChoice(item.choice);
        if (!c) return { error: "invalid_choice" };
        choiceKey = c.key;
      }
      const order = i + 1;
      const reason = `${cat.label} #${order}`.slice(0, 40);
      slots.push({
        slotId: nextId(cat.prefix, order),
        category: cat.key,
        categoryLabel: cat.label,
        slotOrder: order,
        reason,
        funding: cat.defaultFunding,
        sponsor: cat.sponsor,
        recipientType: "clan",
        platform: item.platform,
        accountId: null,
        accountResolved: false,
        resolveHint: null,
        ign: item.ign,
        viewerName: null,
        note: item.note,
        eventId,
        choice: choiceKey,
        choiceAt: choiceKey ? nowIso : null,
        choiceBy: choiceKey ? "admin" : null,
        giftId: null,
        dispatchedAt: null,
        manualDispatchedAt: null,
        manualNote: null,
        status: "active",
        cancelReason: null,
        cancelledAt: null,
        createdAt: nowIso,
      });
    }
  }
  if (body.viewer != null && body.viewer !== false) {
    const v = typeof body.viewer === "string" ? { name: body.viewer } : body.viewer;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "invalid_body" };
    const viewerName = String(v.name ?? v.viewerName ?? "").trim();
    if (viewerName) {
      if (viewerName.length > 40) return { error: "invalid_body" };
      let choiceKey = null;
      if (v.choice != null && v.choice !== "") {
        const c = normalizeChoice(v.choice);
        if (!c) return { error: "invalid_choice" };
        choiceKey = c.key;
      }
      const cat = GCUP_CATEGORIES.viewer;
      const note = v.note == null ? null : String(v.note).trim().slice(0, 80) || null;
      slots.push({
        slotId: nextId(cat.prefix, 1),
        category: cat.key,
        categoryLabel: cat.label,
        slotOrder: 1,
        reason: cat.label.slice(0, 40),
        funding: cat.defaultFunding,
        sponsor: cat.sponsor,
        recipientType: "viewer",
        platform: null,
        accountId: null,
        accountResolved: false,
        resolveHint: null,
        ign: null,
        viewerName,
        note,
        eventId,
        choice: choiceKey,
        choiceAt: choiceKey ? nowIso : null,
        choiceBy: choiceKey ? "admin" : null,
        giftId: null,
        dispatchedAt: null,
        manualDispatchedAt: null,
        manualNote: null,
        status: "active",
        cancelReason: null,
        cancelledAt: null,
        createdAt: nowIso,
      });
    }
  }
  if (!slots.length) return { error: "empty_slots" };
  return { ok: true, slots };
}

function buildSingleGcupSlot(body, { existingIds = new Set(), nowIso = new Date().toISOString() } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_body" };
  const catKey = typeof body.category === "string" && Object.prototype.hasOwnProperty.call(GCUP_CATEGORIES, body.category) ? body.category : null;
  if (!catKey) return { error: "invalid_body" };
  const cat = GCUP_CATEGORIES[catKey];
  const recipientType = body.recipientType === "viewer" || cat.recipientType === "viewer" ? "viewer" : "clan";
  const funding = body.funding === "sponsor" || body.funding === "clan" ? body.funding : cat.defaultFunding;
  const sponsor = funding === "sponsor" ? String(body.sponsor || cat.sponsor || "isshoman").trim().slice(0, 30) || "isshoman" : null;
  const eventId = body.eventId == null || body.eventId === "" ? null : Number(body.eventId);
  if (eventId != null && !(Number.isInteger(eventId) && eventId > 0)) return { error: "invalid_body" };
  let choiceKey = null;
  if (body.choice != null && body.choice !== "") {
    const c = normalizeChoice(body.choice);
    if (!c) return { error: "invalid_choice" };
    choiceKey = c.key;
  }
  let ign = null, viewerName = null, platform = null;
  if (recipientType === "viewer") {
    viewerName = String(body.viewerName ?? body.name ?? "").trim();
    if (!viewerName || viewerName.length > 40) return { error: "invalid_body" };
  } else {
    ign = String(body.ign || "").trim();
    if (!ign || ign.length > 40) return { error: "invalid_body" };
    platform = body.platform === "kakao" ? "kakao" : "steam";
  }
  const slotOrder = Number.isInteger(Number(body.slotOrder)) && Number(body.slotOrder) >= 1 && Number(body.slotOrder) <= 99 ? Number(body.slotOrder) : 1;
  let id = `${cat.prefix}-${slotOrder}`;
  let n = slotOrder;
  while (existingIds.has(id)) { n += 1; id = `${cat.prefix}-${n}`; }
  const reason = (typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : `${cat.label}${recipientType === "clan" ? ` #${slotOrder}` : ""}`).slice(0, 40);
  const note = body.note == null ? null : String(body.note).trim().slice(0, 80) || null;
  return {
    ok: true,
    slot: {
      slotId: id,
      category: cat.key,
      categoryLabel: cat.label,
      slotOrder,
      reason,
      funding,
      sponsor,
      recipientType,
      platform,
      accountId: null,
      accountResolved: false,
      resolveHint: null,
      ign,
      viewerName,
      note,
      eventId,
      choice: choiceKey,
      choiceAt: choiceKey ? nowIso : null,
      choiceBy: choiceKey ? "admin" : null,
      giftId: null,
      dispatchedAt: null,
      manualDispatchedAt: null,
      manualNote: null,
      status: "active",
      cancelReason: null,
      cancelledAt: null,
      createdAt: nowIso,
    },
  };
}

function isSlotLocked(slot) {
  return !!(slot && (slot.giftId != null || slot.manualDispatchedAt || slot.status === "cancelled"));
}

function slotState(slot) {
  if (!slot) return "pending_choice";
  if (slot.status === "cancelled") return "cancelled";
  if (slot.giftId != null || slot.manualDispatchedAt) return "delivered";
  if (slot.choice === "bone" || slot.choice === "boneless") return "chosen";
  return "pending_choice";
}

function slotIgnMatches(slot, targetIgn) {
  if (!slot || !targetIgn) return false;
  const low = String(targetIgn).toLowerCase();
  if (slot.ign && String(slot.ign).toLowerCase() === low) return true;
  if (Array.isArray(slot.altIgns) && slot.altIgns.some((a) => a && String(a).toLowerCase() === low)) return true;
  return false;
}

function slotMatchKind(slot, p) {
  if (!slot || !p || slot.recipientType !== "clan" || slot.status === "cancelled") return null;
  const pAcc = p.linked ? p.accountId : (p.siteAccountId || null);
  const pIgn = p.linked ? p.ign : (p.siteIgn || null);
  const extraAccs = Array.isArray(p.accountIds) ? p.accountIds.filter(Boolean) : [];
  const extraIgns = Array.isArray(p.siteIgns) ? p.siteIgns.filter(Boolean) : [];
  const allIgns = [pIgn, ...extraIgns].filter(Boolean);
  if (!pAcc && !extraAccs.length && !allIgns.length) return null;
  if (!slot.isGuest) {
    if (slot.accountId && pAcc && (!p.linked || slot.platform === p.platform) && slot.accountId === pAcc) return "self";
    if (slot.accountId && extraAccs.length && (!slot.platform || slot.platform === "steam") && extraAccs.includes(slot.accountId)) return "self";
    if (allIgns.some((n) => slotIgnMatches(slot, n))) return "self";
  } else if (allIgns.some((n) => slotIgnMatches(slot, n))) {
    return "self";
  }
  if (slot.proxyIgn && allIgns.some((n) => String(slot.proxyIgn).toLowerCase() === String(n).toLowerCase())) return "proxy";
  return null;
}

function slotBelongsToPerson(slot, p) {
  return !!slotMatchKind(slot, p);
}

function gcupSlotView(slot, giftRow = null, { admin = false, matchKind = null } = {}) {
  const ch = slot.choice ? GCUP_CHOICES[slot.choice] || null : null;
  const locked = isSlotLocked(slot);
  const st = slotState(slot);
  const base = {
    slotId: slot.slotId,
    category: slot.category,
    categoryLabel: slot.categoryLabel || (GCUP_CATEGORIES[slot.category] && GCUP_CATEGORIES[slot.category].label) || slot.category,
    slotOrder: Number(slot.slotOrder) || 1,
    reason: slot.reason || null,
    funding: slot.funding === "sponsor" ? "sponsor" : "clan",
    sponsor: slot.sponsor || null,
    recipientType: slot.recipientType === "viewer" ? "viewer" : "clan",
    ign: slot.ign || null,
    viewerName: slot.viewerName || null,
    note: slot.note || null,
    isGuest: !!slot.isGuest,
    proxyChoice: matchKind === "proxy" || slot.choiceBy === "proxy",
    choice: ch ? ch.key : null,
    choiceLabel: ch ? ch.label : null,
    choiceShort: ch ? ch.shortLabel : null,
    choiceAt: slot.choiceAt || null,
    choiceBy: slot.choiceBy || null,
    locked,
    canEditChoice: !locked && slot.status !== "cancelled",
    state: st,
    giftId: slot.giftId != null ? Number(slot.giftId) : null,
    giftState: giftRow ? giftRow.state : null,
    dispatchedAt: slot.dispatchedAt || null,
    manualDispatchedAt: slot.manualDispatchedAt || null,
    createdAt: slot.createdAt || null,
  };
  if (admin) {
    base.platform = slot.platform || null;
    base.accountResolved = !!(slot.accountId || slot.accountResolved);
    base.resolveHint = slot.resolveHint || null;
    base.proxyIgn = slot.proxyIgn || null;
    base.seeded = !!slot.seeded;
    base.manualNote = slot.manualNote || null;
    base.cancelReason = slot.cancelReason || null;
    base.cancelledAt = slot.cancelledAt || null;
  }
  return base;
}

// 실시간 집계 — 뼈 N · 순살 M · 미선택 K / 총 T건 · 지급완료 X / 대기 Y
function tallyGcupSlots(slots, giftStateById = {}) {
  const emptyBucket = () => ({ total: 0, bone: 0, boneless: 0, pendingChoice: 0, delivered: 0, undelivered: 0 });
  const byCategory = Object.fromEntries(GCUP_CATEGORY_KEYS.map((k) => [k, emptyBucket()]));
  const byFunding = { clan: emptyBucket(), sponsor: emptyBucket() };
  let total = 0, bone = 0, boneless = 0, pendingChoice = 0, delivered = 0, readyToDeliver = 0, received = 0, clanTotal = 0, viewerTotal = 0, cancelled = 0;
  for (const s of slots || []) {
    if (!s) continue;
    if (s.status === "cancelled") { cancelled += 1; continue; }
    total += 1;
    const isBone = s.choice === "bone";
    const isBoneless = s.choice === "boneless";
    const isDeliv = s.giftId != null || !!s.manualDispatchedAt;
    const gState = s.giftId != null ? giftStateById[Number(s.giftId)] || null : null;
    const isRecv = gState === "received" || !!s.manualDispatchedAt;
    if (isBone) bone += 1;
    else if (isBoneless) boneless += 1;
    else pendingChoice += 1;
    if (isDeliv) delivered += 1;
    else if (isBone || isBoneless) readyToDeliver += 1;
    if (isRecv) received += 1;
    if (s.recipientType === "viewer") viewerTotal += 1;
    else clanTotal += 1;
    const cb = byCategory[s.category];
    if (cb) {
      cb.total += 1;
      if (isBone) cb.bone += 1;
      else if (isBoneless) cb.boneless += 1;
      else cb.pendingChoice += 1;
      if (isDeliv) cb.delivered += 1;
      else cb.undelivered += 1;
    }
    const fb = byFunding[s.funding === "sponsor" ? "sponsor" : "clan"];
    if (fb) {
      fb.total += 1;
      if (isBone) fb.bone += 1;
      else if (isBoneless) fb.boneless += 1;
      else fb.pendingChoice += 1;
      if (isDeliv) fb.delivered += 1;
      else fb.undelivered += 1;
    }
  }
  return {
    total,
    bone,
    boneless,
    pendingChoice,
    delivered,
    undelivered: total - delivered,
    readyToDeliver,
    received,
    clanTotal,
    viewerTotal,
    cancelled,
    byCategory,
    byFunding,
  };
}

// ═══════════════ 서버 ═══════════════
// deps: sbSelect · sbInsert · sbPatch · sbUpsert · isOwner(req) · personFromKillrace(req) · personFromPortal(req)(킬내기 코인 모듈 것 · 합치기 · 본인 확인 포함)
//       storageUpload(path, buffer, contentType) · storageSign(path, seconds) → url · storageRemove(path) · notifyOwner · notifyUser(discordId, text) · now · log
function createGift(deps) {
  const { sbSelect, sbInsert, sbPatch, sbUpsert } = deps;
  const isOwner = deps.isOwner || (() => false);
  const personFromKillrace = deps.personFromKillrace;
  const personFromPortal = deps.personFromPortal;
  const personFromSite = deps.personFromSite || null;
  const defaultSeeds = deps.defaultSeeds && typeof deps.defaultSeeds === "object" ? deps.defaultSeeds : {};
  const storageUpload = deps.storageUpload || (async () => { throw Object.assign(new Error("storage_unavailable"), { code: "storage_unavailable" }); });
  const storageSign = deps.storageSign || (async () => null);
  const storageRemove = deps.storageRemove || (async () => {});
  const notifyOwner = deps.notifyOwner || (async () => false);
  const notifyUser = deps.notifyUser || (async () => false);
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const enc = encodeURIComponent;
  const fail = (res, status, code) => res.status(status).json({ error: { code } });
  const isMissing = (e) => !!e && (e.status === 404 || /PGRST205|42P01|42703/.test(String(e.body || e.message || "")));
  const failErr = (res, e, where) => {
    if (isMissing(e)) return fail(res, 503, "table_missing");
    log.warn(`[gift] ${where} failed`, String((e && e.message) || e).slice(0, 80));
    return fail(res, 500, "error");
  };
  const opsGet = async (key) => { const r = await sbSelect("ops_state", `select=value&key=eq.${enc(key)}&limit=1`); return r[0] ? r[0].value : null; };
  const opsPut = (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date(now()).toISOString() }, "key");
  const GIFT_COLS = "id,kind,platform,account_id,ign,event_id,reason,item_name,krw_value,funding,expires_on,state,notified_at,notify_failed_at,opened_at,received_at,purged_at,cancel_reason,created_at";
  async function eventNames() {
    const rows = await sbSelect("event_defs", "select=id,name&limit=500").catch(() => []);
    return Object.fromEntries(rows.map((r) => [Number(r.id), r.name]));
  }
  async function discordOf(platform, accountId) {
    const m = await sbSelect("killrace_members", `select=discord_id&platform=eq.${enc(platform)}&account_id=eq.${enc(accountId)}&limit=1`).catch(() => []);
    return m[0] ? m[0].discord_id : null;
  }

  // 닉 → 받는 사람 계정(대소문자 무시 · 회차 팀 줄 · 회원 연결 계정) — 여러 계정이면 409 ambiguous
  async function recipientOf(ign, platform = "steam") {
    const q = String(ign || "").trim();
    if (!q || q.length > 40) return { error: "invalid_body" };
    const pat = enc(q.replace(/[\\%_*]/g, (c) => "\\" + c));
    const [a, b] = await Promise.all([
      sbSelect("event_match_players", `select=account_id,ign&ign=ilike.${pat}&limit=50`).catch(() => []),
      sbSelect("killrace_members", `select=account_id,ign,platform&ign=ilike.${pat}&limit=10`).catch(() => []),
    ]);
    const accs = [...new Set([...a, ...b.filter((m) => !m.platform || m.platform === platform)].filter((r) => String(r.ign).toLowerCase() === q.toLowerCase()).map((r) => r.account_id).filter(Boolean))];
    if (!accs.length) return { error: "not_found" };
    if (accs.length > 1) return { error: "ambiguous" };
    return { platform, accountId: accs[0], ign: q };
  }

  // 넣기(오너만) — 봇 /기프티콘넣기(클랜CODE)도 이 함수를 부른다. body: { ign | target, kind, itemName, expiresOn, code?, image?{ base64, type }, eventId?, reason?, krwValue?, funding? }
  async function addGift(body, { by = "오너" } = {}) {
    const g = giftInput(body, kstDay(now()));
    if (g.error) return { status: 400, code: g.error };
    const who = body.target && body.target.accountId ? { platform: body.target.platform || "steam", accountId: body.target.accountId, ign: body.target.ign || null }
      : await recipientOf(body.ign, body.platform || "steam");
    if (who.error) return { status: who.error === "invalid_body" ? 400 : who.error === "ambiguous" ? 409 : 404, code: who.error };
    let imagePath = null;
    if (g.hasImage) {
      const img = body.image || {};
      const type = ["image/png", "image/jpeg", "image/webp"].includes(img.type) ? img.type : null;
      const buf = typeof img.base64 === "string" ? Buffer.from(img.base64, "base64") : null;
      if (!type || !buf || !buf.length || buf.length > 3 * 1024 * 1024) return { status: 400, code: "bad_image" };
      imagePath = `${kstDay(now())}/${now()}-${Math.random().toString(36).slice(2, 10)}.${type.split("/")[1]}`;
      await storageUpload(imagePath, buf, type);
    }
    const row = await sbInsert(GIFT, { ...g.row, image_path: imagePath, platform: who.platform, account_id: who.accountId, ign: who.ign, created_by: String(by).slice(0, 20) });
    log.log(`[gift] added id=${row.id} kind=${row.kind}`);
    // 도착 알림 — 코드 · 사진 없음 · 실패하면 한 번만 적고 다시 안 보낸다
    const did = await discordOf(who.platform, who.accountId);
    const sent = did ? await notifyUser(did, arrivedText()).catch(() => false) : false;
    const at = new Date(now()).toISOString();
    await sbPatch(GIFT, `id=eq.${row.id}`, sent ? { notified_at: at } : { notify_failed_at: at }).catch(() => {});
    return { body: { ok: true, id: Number(row.id), notified: !!sent } };
  }

  async function cancelGift(id, reason) {
    const r = (await sbSelect(GIFT, `select=id,state,image_path&id=eq.${Number(id)}&limit=1`))[0];
    if (!r) return { status: 404, code: "not_found" };
    if (!["registered", "opened"].includes(r.state)) return { status: 409, code: "bad_state" };
    await sbPatch(GIFT, `id=eq.${r.id}&state=in.(registered,opened)`, { state: "cancelled", cancel_reason: reason ? String(reason).slice(0, 100) : null, code: null, image_path: null, purged_at: new Date(now()).toISOString() });
    if (r.image_path) await storageRemove(r.image_path).catch(() => {});
    await sbPatch(SHIP, `gift_id=eq.${r.id}&purged_at=is.null`, { ship_state: "closed", recipient_name: null, address: null, phone: null, purged_at: new Date(now()).toISOString() }).catch(() => {});
    log.log(`[gift] cancelled id=${r.id} · purged`);
    return { body: { ok: true, id: r.id, state: "cancelled" } };
  }

  async function adminList() {
    const [rows, names, pending, notified, accr] = await Promise.all([
      sbSelect(GIFT, `select=${GIFT_COLS}&order=id.desc&limit=200`), eventNames(), opsGet(PENDING_KEY).catch(() => null), opsGet(NOTIFIED_KEY).catch(() => null),
      sbSelect("killrace_prize_ledger", "select=id,ign,amount,event_id,created_at&kind=eq.accrue&order=id.desc&limit=200").catch(() => []),
    ]);
    const n = notified || {};
    return {
      gifts: rows.map((r) => ({ ...giftView(r, names), ign: r.ign, krwValue: r.krw_value, funding: r.funding, notified: !!r.notified_at, notifyFailed: !!r.notify_failed_at, cancelReason: r.cancel_reason || null })),
      pending: ((pending && pending.items) || []).map((p) => ({ eventId: p.eventId, team: p.team, ign: p.ign, item: p.itemName, reason: p.reason, funding: p.funding, done: !!p.giftId })),
      accrualNotice: accr.map((r) => ({ id: r.id, ign: r.ign, amount: r.amount, event: r.event_id, notified: typeof n[r.id] === "string", failed: !!(n[r.id] && n[r.id].failedAt) })),
    };
  }

  // ── 받는 사람 길 ──
  async function myGift(p, id) {
    if (!p.linked) return { status: 409, code: "not_linked" };
    const r = (await sbSelect(GIFT, `select=${GIFT_COLS},code,image_path&id=eq.${Number(id)}&limit=1`))[0];
    if (!r || r.platform !== p.platform || r.account_id !== p.accountId) return { status: 403, code: "not_yours" };
    return { row: r };
  }
  async function listMine(p) {
    if (!p.linked) return { linked: false, verified: false, items: [] };
    const [rows, names] = await Promise.all([sbSelect(GIFT, `select=${GIFT_COLS}&platform=eq.${enc(p.platform)}&account_id=eq.${enc(p.accountId)}&order=id.desc&limit=100`), eventNames()]);
    const live = rows.filter((r) => r.state !== "cancelled");
    const phys = live.filter((r) => r.kind === "physical").map((r) => Number(r.id));
    const ships = phys.length ? await sbSelect(SHIP, `select=gift_id,ship_state,tracking&gift_id=in.(${phys.join(",")})`).catch(() => []) : [];
    const shipOf = Object.fromEntries(ships.map((x) => [Number(x.gift_id), x]));
    return { linked: true, verified: !!p.verified, items: live.map((r) => giftView(r, names, shipOf[Number(r.id)])) };
  }
  async function open(p, id) {
    const g = await myGift(p, id);
    if (g.code) return g;
    if (!p.verified) return { status: 409, code: "not_verified" };
    const r = g.row;
    if (r.kind === "physical") return { status: 409, code: "use_shipping" };
    if (r.purged_at || r.state === "cancelled") return { status: 410, code: "purged" };
    if (r.state === "expired") return { status: 410, code: "expired" };
    const url = r.image_path ? await storageSign(r.image_path, SIGN_SECONDS).catch(() => null) : null;
    if (r.state === "registered") await sbPatch(GIFT, `id=eq.${r.id}&state=eq.registered`, { state: "opened", opened_at: new Date(now()).toISOString() }).catch(() => {});
    log.log(`[gift] opened id=${r.id}`);
    return { body: { id: Number(r.id), code: r.code || null, imageUrl: url, imageExpiresIn: url ? SIGN_SECONDS : null, expiresOn: r.expires_on } };
  }
  async function received(p, id) {
    const g = await myGift(p, id);
    if (g.code) return g;
    const r = g.row;
    if (r.kind === "physical") {
      const sh = (await sbSelect(SHIP, `select=id,ship_state&gift_id=eq.${r.id}&limit=1`))[0];
      if (!sh || sh.ship_state !== "shipped") return { status: 409, code: "not_shipped" };
      const at = new Date(now()).toISOString();
      await sbPatch(SHIP, `id=eq.${sh.id}&ship_state=eq.shipped`, { ship_state: "received", recipient_name: null, address: null, phone: null, purged_at: at });
      await sbPatch(GIFT, `id=eq.${r.id}`, { state: "received", received_at: at });
      log.log(`[coin] ship_purged gift=${r.id} · received`);
      return { body: { ok: true, state: "received" } };
    }
    if (r.state !== "opened") return { status: 409, code: r.state === "received" ? "already_received" : "open_first" };
    await sbPatch(GIFT, `id=eq.${r.id}&state=eq.opened`, { state: "received", received_at: new Date(now()).toISOString() });
    return { body: { ok: true, state: "received" } };
  }
  // 실물 「못 받았어요」 — 「발송함」 상태만 · 세 칸 바로 비움 → reship_pending · 오너에게 알림(교환 줄과 같은 규칙 · §1.28.11b)
  async function lost(p, id) {
    const g = await myGift(p, id);
    if (g.code) return g;
    if (g.row.kind !== "physical") return { status: 409, code: "not_physical" };
    const sh = (await sbSelect(SHIP, `select=id,ship_state&gift_id=eq.${g.row.id}&limit=1`))[0];
    if (!sh || sh.ship_state !== "shipped") return { status: 409, code: "not_shipped" };
    await sbPatch(SHIP, `id=eq.${sh.id}&ship_state=eq.shipped`, { ship_state: "reship_pending", recipient_name: null, address: null, phone: null, purged_at: new Date(now()).toISOString() });
    log.log(`[coin] ship_purged gift=${g.row.id} · lost`);
    await notifyOwner(`[기프티콘함] 실물 #${g.row.id} 을(를) 못 받았다는 신고가 왔어 · 받는 사람이 새 주소를 넣으면 다시 보내 줘`).catch(() => false);
    return { body: { ok: true, shipState: "reship_pending" } };
  }
  // 오너 — 실물 「발송함」(첫 발송 · 재발송 모두 배송 단계 requested 일 때) · 「분실」(발송함 → reship_pending)
  async function shipGift(id, action, body) {
    const r = (await sbSelect(GIFT, `select=id,kind,state,platform,account_id&id=eq.${Number(id)}&limit=1`))[0];
    if (!r) return { status: 404, code: "not_found" };
    if (r.kind !== "physical") return { status: 409, code: "not_physical" };
    if (r.state === "cancelled") return { status: 409, code: "bad_state" };
    const sh = (await sbSelect(SHIP, `select=id,ship_state,tracking&gift_id=eq.${r.id}&limit=1`))[0];
    if (!sh) return { status: 409, code: "no_address" };
    const at = new Date(now()).toISOString();
    if (action === "shipped") {
      const no = String((body && body.trackingNo) || "").trim();
      if (!/^[0-9A-Za-z-]{6,30}$/.test(no)) return { status: 400, code: "bad_tracking" };
      if (sh.ship_state !== "requested") return { status: 409, code: "bad_state" };
      await sbPatch(SHIP, `id=eq.${sh.id}&ship_state=eq.requested`, { ship_state: "shipped", shipped_at: at, tracking: [...(sh.tracking || []), { no, at }] });
      log.log(`[coin] ship_shipped gift=${r.id}`);
      const did = await discordOf(r.platform, r.account_id);
      if (did) await notifyUser(did, "기프티콘함 선물을 택배로 보냈어요. 받으면 앱에서 「받았어요」를 눌러 주세요").catch(() => false);
      return { body: { ok: true, shipState: "shipped" } };
    }
    if (action === "lost") {
      if (sh.ship_state !== "shipped") return { status: 409, code: "not_shipped" };
      await sbPatch(SHIP, `id=eq.${sh.id}&ship_state=eq.shipped`, { ship_state: "reship_pending", recipient_name: null, address: null, phone: null, purged_at: at });
      log.log(`[coin] ship_purged gift=${r.id} · lost`);
      return { body: { ok: true, shipState: "reship_pending" } };
    }
    return { status: 400, code: "bad_action" };
  }

  // 실물 받는 곳(§1.28.11b 와 같은 규칙 · 만 14세 미만 막음)
  async function address(p, id, body, shipInput) {
    const g = await myGift(p, id);
    if (g.code) return g;
    if (g.row.kind !== "physical") return { status: 409, code: "not_physical" };
    if (!p.verified) return { status: 409, code: "not_verified" };
    if (!p.age14) return { status: 403, code: "under_14" };
    const s = shipInput(body);
    if (s.error) return { status: 400, code: s.error };
    const sh = (await sbSelect(SHIP, `select=id,ship_state&gift_id=eq.${g.row.id}&limit=1`))[0];
    const at = new Date(now()).toISOString();
    const vals = { ship_state: "requested", recipient_name: s.ship.name, address: s.ship.address, phone: s.ship.phone, consent_version: s.ship.consent_version, consented_at: at, purged_at: null };
    if (!sh) await sbInsert(SHIP, { gift_id: g.row.id, ...vals });
    else if (sh.ship_state === "reship_pending") await sbPatch(SHIP, `id=eq.${sh.id}&ship_state=eq.reship_pending`, vals);
    else return { status: 409, code: "already_given" };
    log.log(`[coin] ship_saved gift=${g.row.id}`);
    return { body: { ok: true, shipState: "requested" } };
  }

  // ── 적립 안내(§1.30.2) — 새 적립 줄만 자동 · 지난 줄(2 ~ 5회)은 오너 한마디 뒤 backlog() 로만 ──
  async function notifyAccruals({ includeOld = false } = {}) {
    const notified = (await opsGet(NOTIFIED_KEY).catch(() => null)) || {};
    if (!notified._since) { notified._since = new Date(now()).toISOString(); await opsPut(NOTIFIED_KEY, notified); if (!includeOld) return { sent: 0, failed: 0 }; }
    const rows = await sbSelect("killrace_prize_ledger", "select=id,kind,platform,account_id,amount,created_at&kind=eq.accrue&order=id.asc&limit=1000");
    const todo = notifyTargets(rows, notified, { includeOld });
    let sent = 0, failed = 0;
    for (const r of todo) {
      const did = await discordOf(r.platform, r.account_id);
      const ok = did ? await notifyUser(did, accrueText(r.amount)).catch(() => false) : false;
      notified[r.id] = ok ? new Date(now()).toISOString() : { failedAt: new Date(now()).toISOString() };
      if (ok) sent++; else failed++;
    }
    if (todo.length) { await opsPut(NOTIFIED_KEY, notified); log.log(`[gift] accrual_notice sent=${sent} failed=${failed}`); }
    return { sent, failed };
  }

  // 매일 10:00 KST — 코드 · 사진 정리 · 만료 7일 전 미수령 오너 DM
  let lastDaily = null;
  async function daily() {
    const t = now();
    const rows = await sbSelect(GIFT, "select=id,kind,state,expires_on,received_at,purged_at,image_path&purged_at=is.null&kind=eq.gifticon&limit=1000");
    const due = purgeDue(rows, t);
    for (const d of due) {
      const r = rows.find((x) => x.id === d.id);
      await sbPatch(GIFT, `id=eq.${d.id}&purged_at=is.null`, { state: d.state, code: null, image_path: null, purged_at: new Date(t).toISOString() }).catch(() => {});
      if (r && r.image_path) await storageRemove(r.image_path).catch(() => {});
      log.log(`[gift] purged id=${d.id}`);
    }
    const soon = rows.filter((r) => ["registered", "opened"].includes(r.state) && r.expires_on && Date.parse(`${r.expires_on}T23:59:59+09:00`) - t <= 7 * 86400e3 && Date.parse(`${r.expires_on}T23:59:59+09:00`) > t);
    if (soon.length) await notifyOwner(`[기프티콘함] 안 받은 기프티콘이 ${soon.length}개예요 · 7일 안에 만료돼요`).catch(() => false);
    return { purged: due.length, expiringSoon: soon.length };
  }
  async function tick() {
    try {
      await notifyAccruals();
      const t = now(); const day = kstDay(t);
      if (kstHour(t) === 10 && lastDaily !== day) { lastDaily = day; await daily(); }
    } catch (e) { if (!isMissing(e)) log.warn("[gift] tick failed", String((e && e.message) || e).slice(0, 80)); }
  }

  // ── 12/20 G드컵 BBQ 황금올리브(뼈/순살 2종) 0-DDL 캠페인 관리 ──
  const campaignLocks = new Map();
  function withCampaignLock(cid, fn) {
    const prev = campaignLocks.get(cid) || Promise.resolve();
    const run = prev.then(fn, fn);
    const cleanup = run.finally(() => { if (campaignLocks.get(cid) === cleanup) campaignLocks.delete(cid); });
    campaignLocks.set(cid, cleanup);
    return run;
  }
  async function loadCampaign(rawCid) {
    const cid = normCampaignId(rawCid);
    if (!cid) return { error: "invalid_campaign" };
    const stored = await opsGet(gcupOpsKey(cid)).catch(() => null);
    const seedCfg = Object.prototype.hasOwnProperty.call(defaultSeeds, cid) ? defaultSeeds[cid] : null;
    const base = defaultCampaign(cid);
    if (stored && typeof stored === "object") {
      const current = { ...base, ...stored, id: cid, slots: Array.isArray(stored.slots) ? [...stored.slots] : [] };
      if (seedCfg && shouldApplySeedMerge(stored, seedCfg)) {
        const merged = mergeSeedSlots(current, seedCfg);
        return { cid, campaign: { ...merged.campaign, id: cid } };
      }
      return { cid, campaign: current };
    }
    if (seedCfg && Array.isArray(seedCfg.slots) && seedCfg.slots.length > 0) {
      const merged = mergeSeedSlots(base, seedCfg);
      return { cid, campaign: { ...merged.campaign, id: cid } };
    }
    return { cid, campaign: base };
  }
  async function saveCampaign(cid, campaign) {
    const at = new Date(now()).toISOString();
    const next = { ...campaign, id: cid, createdAt: campaign.createdAt || at, updatedAt: at };
    await opsPut(gcupOpsKey(cid), next);
    return next;
  }
  async function resolveSlotAccount(slot) {
    if (!slot || slot.recipientType !== "clan" || !slot.ign) return slot;
    const pref = slot.platform === "kakao" ? "kakao" : "steam";
    let who = await recipientOf(slot.ign, pref);
    if (who.error === "not_found") who = await recipientOf(slot.ign, pref === "steam" ? "kakao" : "steam");
    if (!who.error) {
      return { ...slot, platform: who.platform, accountId: who.accountId, accountResolved: true, resolveHint: null };
    }
    return { ...slot, accountId: null, accountResolved: false, resolveHint: who.error };
  }
  async function giftStatesFor(slots) {
    const ids = [...new Set((slots || []).map((s) => s && s.giftId).filter((x) => Number.isInteger(Number(x)) && Number(x) > 0).map(Number))];
    if (!ids.length) return {};
    const rows = await sbSelect(GIFT, `select=id,state,opened_at,received_at&id=in.(${ids.join(",")})`).catch(() => []);
    return Object.fromEntries(rows.map((r) => [Number(r.id), r]));
  }
  function gcupMeta(c) {
    return {
      id: c.id,
      title: c.title,
      eventId: c.eventId || null,
      products: GCUP_CHOICE_LIST,
      categories: Object.values(GCUP_CATEGORIES),
      updatedAt: c.updatedAt || null,
    };
  }

  async function listMyChoices(p, rawCid) {
    const hasIdentity = !!(p && (p.linked || p.siteIgn || p.siteAccountId || (Array.isArray(p.accountIds) && p.accountIds.length) || (Array.isArray(p.siteIgns) && p.siteIgns.length)));
    if (!hasIdentity) return { linked: false, verified: false, campaign: null, products: GCUP_CHOICE_LIST, slots: [] };
    const loaded = await loadCampaign(rawCid);
    if (loaded.error) return { status: 400, code: loaded.error };
    const matched = [];
    for (const s of loaded.campaign.slots) {
      const kind = slotMatchKind(s, p);
      if (kind) matched.push({ slot: s, kind });
    }
    const giftById = await giftStatesFor(matched.map((x) => x.slot));
    return {
      linked: !!p.linked,
      verified: !!p.verified,
      campaign: gcupMeta(loaded.campaign),
      products: GCUP_CHOICE_LIST,
      slots: matched.map(({ slot, kind }) => gcupSlotView(slot, slot.giftId != null ? giftById[Number(slot.giftId)] || null : null, { matchKind: kind })),
    };
  }

  async function chooseGcupSlot(p, slotId, body) {
    const hasIdentity = !!(p && (p.linked || p.siteIgn || p.siteAccountId || (Array.isArray(p.accountIds) && p.accountIds.length) || (Array.isArray(p.siteIgns) && p.siteIgns.length)));
    if (!hasIdentity) return { status: 409, code: "not_linked" };
    const sid = String(slotId || "").trim();
    if (!GCUP_SLOT_ID_RE.test(sid)) return { status: 400, code: "invalid_body" };
    const b = body && typeof body === "object" ? body : {};
    const ch = normalizeChoice(b.choice);
    if (!ch) return { status: 400, code: "invalid_choice" };
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const idx = c.slots.findIndex((s) => s && s.slotId === sid);
      if (idx < 0) return { status: 404, code: "not_found" };
      const slot = c.slots[idx];
      if (slot.status === "cancelled") return { status: 409, code: "cancelled" };
      const matchKind = slotMatchKind(slot, p);
      if (!matchKind) return { status: 403, code: "not_yours" };
      if (isSlotLocked(slot)) return { status: 409, code: "choice_locked" };
      const at = new Date(now()).toISOString();
      const bindOwnAccount = matchKind === "self" && p.linked && p.accountId;
      const updated = {
        ...slot,
        platform: slot.accountId ? slot.platform : (bindOwnAccount ? p.platform : slot.platform),
        accountId: slot.accountId || (bindOwnAccount ? p.accountId : null),
        accountResolved: bindOwnAccount ? true : !!slot.accountResolved,
        resolveHint: bindOwnAccount ? null : (slot.resolveHint || null),
        choice: ch.key,
        choiceAt: at,
        choiceBy: matchKind === "proxy" ? "proxy" : "recipient",
      };
      c.slots[idx] = updated;
      await saveCampaign(cid, c);
      log.log(`[gift] gcup_choice campaign=${cid} slot=${sid} choice=${ch.key} by=${updated.choiceBy}`);
      return { body: { ok: true, slot: gcupSlotView(updated, null, { matchKind }) } };
    });
  }

  async function adminGcupGet(rawCid) {
    const loaded = await loadCampaign(rawCid);
    if (loaded.error) return { status: 400, code: loaded.error };
    const c = loaded.campaign;
    const giftById = await giftStatesFor(c.slots);
    const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
    const tally = tallyGcupSlots(c.slots, stateMap);
    return {
      body: {
        campaign: gcupMeta(c),
        tally,
        slots: c.slots.map((s) => gcupSlotView(s, s.giftId != null ? giftById[Number(s.giftId)] || null : null, { admin: true })),
      },
    };
  }

  async function batchAwardGcup(body) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const replace = b.replace === true;
      if (replace && c.slots.some((s) => s && (s.giftId != null || s.manualDispatchedAt))) {
        return { status: 409, code: "has_dispatched" };
      }
      const existingIds = new Set(replace ? [] : c.slots.map((s) => s.slotId));
      const at = new Date(now()).toISOString();
      const built = buildGcupPresetSlots(b, { existingIds, nowIso: at });
      if (built.error) return { status: 400, code: built.error };
      const resolved = [];
      for (const s of built.slots) resolved.push(await resolveSlotAccount(s));
      const nextSlots = replace ? resolved : [...c.slots, ...resolved];
      const title = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, 60) : c.title;
      const eventId = b.eventId == null || b.eventId === "" ? c.eventId : Number(b.eventId);
      const seedMarker = c.seedApplied || (replace ? "manual_replace" : undefined);
      const saved = await saveCampaign(cid, { ...c, title, eventId, slots: nextSlots, ...(seedMarker ? { seedApplied: seedMarker } : {}) });
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      const tally = tallyGcupSlots(saved.slots, stateMap);
      log.log(`[gift] gcup_batch_award campaign=${cid} added=${resolved.length} total=${saved.slots.length}`);
      return {
        body: {
          ok: true,
          campaign: gcupMeta(saved),
          added: resolved.length,
          tally,
          slots: saved.slots.map((s) => gcupSlotView(s, s.giftId != null ? giftById[Number(s.giftId)] || null : null, { admin: true })),
        },
      };
    });
  }

  async function addGcupSlot(body) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const existingIds = new Set(c.slots.map((s) => s.slotId));
      const built = buildSingleGcupSlot(b, { existingIds, nowIso: new Date(now()).toISOString() });
      if (built.error) return { status: 400, code: built.error };
      const resolved = await resolveSlotAccount(built.slot);
      c.slots.push(resolved);
      const saved = await saveCampaign(cid, c);
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      return {
        body: {
          ok: true,
          slot: gcupSlotView(resolved, null, { admin: true }),
          tally: tallyGcupSlots(saved.slots, stateMap),
        },
      };
    });
  }

  async function updateGcupSlot(body) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    const sid = String(b.slotId || "").trim();
    if (!GCUP_SLOT_ID_RE.test(sid)) return { status: 400, code: "invalid_body" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const idx = c.slots.findIndex((s) => s && s.slotId === sid);
      if (idx < 0) return { status: 404, code: "not_found" };
      const cur = c.slots[idx];
      if (cur.status === "cancelled") return { status: 409, code: "bad_state" };
      if (isSlotLocked(cur)) return { status: 409, code: "choice_locked" };
      let next = { ...cur };
      if (b.choice !== undefined) {
        if (b.choice === null || b.choice === "") {
          next.choice = null;
          next.choiceAt = null;
          next.choiceBy = null;
        } else {
          const ch = normalizeChoice(b.choice);
          if (!ch) return { status: 400, code: "invalid_choice" };
          next.choice = ch.key;
          next.choiceAt = new Date(now()).toISOString();
          next.choiceBy = "admin";
        }
      }
      if (b.note !== undefined) next.note = b.note == null ? null : String(b.note).trim().slice(0, 80) || null;
      if (b.reason !== undefined && typeof b.reason === "string" && b.reason.trim()) next.reason = b.reason.trim().slice(0, 40);
      if (next.recipientType === "viewer" && b.viewerName !== undefined) {
        const vn = String(b.viewerName || "").trim();
        if (!vn || vn.length > 40) return { status: 400, code: "invalid_body" };
        next.viewerName = vn;
      }
      if (next.recipientType === "clan" && b.ign !== undefined) {
        const ign = String(b.ign || "").trim();
        if (!ign || ign.length > 40) return { status: 400, code: "invalid_body" };
        if (b.platform === "kakao" || b.platform === "steam") next.platform = b.platform;
        next.ign = ign;
        next = await resolveSlotAccount(next);
      }
      c.slots[idx] = next;
      const saved = await saveCampaign(cid, c);
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      return {
        body: {
          ok: true,
          slot: gcupSlotView(next, null, { admin: true }),
          tally: tallyGcupSlots(saved.slots, stateMap),
        },
      };
    });
  }

  async function dispatchGcupSlot(body, { by = "오너" } = {}) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    const sid = String(b.slotId || "").trim();
    if (!GCUP_SLOT_ID_RE.test(sid)) return { status: 400, code: "invalid_body" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const idx = c.slots.findIndex((s) => s && s.slotId === sid);
      if (idx < 0) return { status: 404, code: "not_found" };
      let slot = c.slots[idx];
      if (slot.status === "cancelled") return { status: 409, code: "bad_state" };
      if (slot.giftId != null || slot.manualDispatchedAt) return { status: 409, code: "already_dispatched" };
      if (slot.recipientType === "viewer") return { status: 409, code: "use_manual_deliver" };
      const rawChoice = b.choice != null && b.choice !== "" ? b.choice : slot.choice;
      if (!rawChoice) return { status: 400, code: "need_choice" };
      const ch = normalizeChoice(rawChoice);
      if (!ch) return { status: 400, code: "invalid_choice" };
      if (!slot.accountId) slot = await resolveSlotAccount(slot);
      const addBody = {
        kind: "gifticon",
        itemName: ch.itemName,
        expiresOn: b.expiresOn,
        code: b.code,
        image: b.image,
        funding: slot.funding === "sponsor" ? "sponsor" : "owner",
        eventId: b.eventId ?? slot.eventId ?? c.eventId ?? null,
        reason: slot.reason || slot.categoryLabel || "12/20 G드컵",
        krwValue: b.krwValue ?? null,
      };
      if (slot.accountId) addBody.target = { platform: slot.platform || "steam", accountId: slot.accountId, ign: slot.ign };
      else { addBody.ign = slot.ign; addBody.platform = slot.platform || "steam"; }
      const added = await addGift(addBody, { by });
      if (added.code) return added;
      const at = new Date(now()).toISOString();
      const updated = {
        ...slot,
        choice: ch.key,
        choiceAt: slot.choiceAt || at,
        choiceBy: slot.choiceBy || "admin",
        giftId: Number(added.body.id),
        dispatchedAt: at,
      };
      c.slots[idx] = updated;
      const saved = await saveCampaign(cid, c);
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      log.log(`[gift] gcup_dispatched campaign=${cid} slot=${sid} giftId=${added.body.id}`);
      return {
        body: {
          ok: true,
          slotId: sid,
          giftId: Number(added.body.id),
          notified: !!added.body.notified,
          slot: gcupSlotView(updated, { state: "registered" }, { admin: true }),
          tally: tallyGcupSlots(saved.slots, stateMap),
        },
      };
    });
  }

  async function manualDeliverGcupSlot(body) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    const sid = String(b.slotId || "").trim();
    if (!GCUP_SLOT_ID_RE.test(sid)) return { status: 400, code: "invalid_body" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const idx = c.slots.findIndex((s) => s && s.slotId === sid);
      if (idx < 0) return { status: 404, code: "not_found" };
      const slot = c.slots[idx];
      if (slot.status === "cancelled") return { status: 409, code: "bad_state" };
      if (slot.giftId != null || slot.manualDispatchedAt) return { status: 409, code: "already_dispatched" };
      const rawChoice = b.choice != null && b.choice !== "" ? b.choice : slot.choice;
      if (!rawChoice) return { status: 400, code: "need_choice" };
      const ch = normalizeChoice(rawChoice);
      if (!ch) return { status: 400, code: "invalid_choice" };
      const at = new Date(now()).toISOString();
      const updated = {
        ...slot,
        choice: ch.key,
        choiceAt: slot.choiceAt || at,
        choiceBy: slot.choiceBy || "admin",
        manualDispatchedAt: at,
        manualNote: b.note == null ? null : String(b.note).trim().slice(0, 100) || null,
      };
      c.slots[idx] = updated;
      const saved = await saveCampaign(cid, c);
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      log.log(`[gift] gcup_manual_delivered campaign=${cid} slot=${sid}`);
      return {
        body: {
          ok: true,
          slotId: sid,
          delivered: true,
          slot: gcupSlotView(updated, null, { admin: true }),
          tally: tallyGcupSlots(saved.slots, stateMap),
        },
      };
    });
  }

  async function cancelGcupSlot(body) {
    const b = body && typeof body === "object" ? body : {};
    const cid = normCampaignId(b.campaignId);
    if (!cid) return { status: 400, code: "invalid_campaign" };
    const sid = String(b.slotId || "").trim();
    if (!GCUP_SLOT_ID_RE.test(sid)) return { status: 400, code: "invalid_body" };
    return withCampaignLock(cid, async () => {
      const loaded = await loadCampaign(cid);
      const c = loaded.campaign;
      const idx = c.slots.findIndex((s) => s && s.slotId === sid);
      if (idx < 0) return { status: 404, code: "not_found" };
      const slot = c.slots[idx];
      if (slot.status === "cancelled") return { status: 409, code: "bad_state" };
      if (slot.manualDispatchedAt) return { status: 409, code: "already_dispatched" };
      if (slot.giftId != null) {
        const cr = await cancelGift(slot.giftId, b.reason || "G드컵 슬롯 취소");
        if (cr.code) return cr;
      }
      const at = new Date(now()).toISOString();
      const updated = {
        ...slot,
        status: "cancelled",
        cancelReason: b.reason ? String(b.reason).trim().slice(0, 100) : null,
        cancelledAt: at,
      };
      c.slots[idx] = updated;
      const saved = await saveCampaign(cid, c);
      const giftById = await giftStatesFor(saved.slots);
      const stateMap = Object.fromEntries(Object.entries(giftById).map(([k, v]) => [k, v.state]));
      return {
        body: {
          ok: true,
          slotId: sid,
          state: "cancelled",
          tally: tallyGcupSlots(saved.slots, stateMap),
        },
      };
    });
  }

  // ── 길 ──
  const send = (res, r) => (r.code ? fail(res, r.status, r.code) : res.json(r.body));
  function mount(app, { limiter, portalLimiter, shipInput } = {}) {
    const mw = limiter ? [limiter] : [];
    const withP = (personOf) => (fn) => async (req, res) => {
      try { const p = await personOf(req); if (p.code) return fail(res, p.status, p.code); return await fn(req, res, p); }
      catch (e) { return failErr(res, e, "me"); }
    };
    for (const [prefix, personOf, m] of [["/api/killrace/me", personFromKillrace, mw], ["/api/student-portal/clan", personFromPortal, portalLimiter ? [portalLimiter] : mw]]) {
      const w = withP(personOf);
      app.get(`${prefix}/gifts`, ...m, w(async (req, res, p) => res.json(await listMine(p))));
      app.get(`${prefix}/gifts/choices`, ...m, w(async (req, res, p) => {
        const r = await listMyChoices(p, req.query && req.query.campaignId);
        return r.code ? fail(res, r.status, r.code) : res.json(r);
      }));
      app.post(`${prefix}/gifts/choices/:slotId`, ...m, w(async (req, res, p) => send(res, await chooseGcupSlot(p, req.params.slotId, req.body))));
      app.post(`${prefix}/gifts/:id/open`, ...m, w(async (req, res, p) => send(res, await open(p, req.params.id))));
      app.post(`${prefix}/gifts/:id/received`, ...m, w(async (req, res, p) => send(res, await received(p, req.params.id))));
      app.post(`${prefix}/gifts/:id/lost`, ...m, w(async (req, res, p) => send(res, await lost(p, req.params.id))));
      app.post(`${prefix}/gifts/:id/address`, ...m, w(async (req, res, p) => send(res, await address(p, req.params.id, req.body, shipInput))));
    }
    if (personFromSite) {
      const ws = withP(personFromSite);
      app.get("/api/gdcup/gifts/me", ...mw, ws(async (req, res, p) => {
        const cid = req.query && req.query.campaignId;
        const [gifts, choices] = await Promise.all([listMine(p), listMyChoices(p, cid)]);
        if (choices.code) return fail(res, choices.status, choices.code);
        return res.json({ linked: !!p.linked, verified: !!p.verified, ign: p.ign || p.siteIgn || null, isOwner: !!isOwner(req), gifts, choices });
      }));
      app.post("/api/gdcup/gifts/me/choices/:slotId", ...mw, ws(async (req, res, p) => send(res, await chooseGcupSlot(p, req.params.slotId, req.body))));
      app.post("/api/gdcup/gifts/me/:id/open", ...mw, ws(async (req, res, p) => send(res, await open(p, req.params.id))));
      app.post("/api/gdcup/gifts/me/:id/received", ...mw, ws(async (req, res, p) => send(res, await received(p, req.params.id))));
    }
    const owner = (fn) => async (req, res) => { try { if (!isOwner(req)) return fail(res, 403, "owner_only"); return await fn(req, res); } catch (e) { return failErr(res, e, "admin"); } };
    app.get("/api/killrace/gifts/admin", ...mw, owner(async (req, res) => res.json(await adminList())));
    app.post("/api/killrace/gifts/admin", ...mw, owner(async (req, res) => {
      const b = req.body || {};
      if (b.action === "add") return send(res, await addGift(b));
      if (b.action === "cancel") return send(res, await cancelGift(b.id, b.reason));
      if (b.action === "shipped" || b.action === "lost") return send(res, await shipGift(b.id, b.action, b));
      return fail(res, 400, "bad_action");
    }));
    app.get("/api/killrace/gifts/admin/gcup", ...mw, owner(async (req, res) => send(res, await adminGcupGet(req.query && req.query.campaignId))));
    app.post("/api/killrace/gifts/admin/gcup", ...mw, owner(async (req, res) => {
      const b = req.body || {};
      if (b.action === "batch_award") return send(res, await batchAwardGcup(b));
      if (b.action === "add_slot") return send(res, await addGcupSlot(b));
      if (b.action === "update_slot") return send(res, await updateGcupSlot(b));
      if (b.action === "dispatch") return send(res, await dispatchGcupSlot(b));
      if (b.action === "manual_deliver") return send(res, await manualDeliverGcupSlot(b));
      if (b.action === "cancel_slot") return send(res, await cancelGcupSlot(b));
      return fail(res, 400, "bad_action");
    }));
  }
  return {
    mount, tick, daily, addGift, cancelGift, shipGift, adminList, notifyAccruals, recipientOf, listMine, open, received, lost,
    listMyChoices, chooseGcupSlot, adminGcupGet, batchAwardGcup, addGcupSlot, updateGcupSlot, dispatchGcupSlot, manualDeliverGcupSlot, cancelGcupSlot,
  };
}

module.exports = {
  createGift, giftInput, giftView, purgeDue, notifyTargets, accrueText, arrivedText,
  NOTIFIED_KEY, PENDING_KEY, BUCKET, SIGN_SECONDS,
  GCUP_KEY_PREFIX, GCUP_DEFAULT_CAMPAIGN, GCUP_CHOICES, GCUP_CHOICE_LIST, GCUP_CATEGORIES, GCUP_CATEGORY_KEYS,
  GCUP_2026_12_20_SEED_VERSION, GCUP_2026_12_20_CONFIRMED_12, KILLRACE_9TH_2026_12_10_WINNERS_4, GCUP_2026_12_20_CONFIRMED_16, GCUP_CONFIRMED_SEEDS, materializeSeedSlots, shouldApplySeedMerge, mergeSeedSlots,
  normCampaignId, gcupOpsKey, normalizeChoice, buildGcupPresetSlots, buildSingleGcupSlot,
  isSlotLocked, slotState, slotMatchKind, slotBelongsToPerson, gcupSlotView, tallyGcupSlots,
};
