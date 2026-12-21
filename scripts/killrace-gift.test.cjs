"use strict";
// 킬내기 기프티콘함 · 상금 적립 안내(killrace-gift.cjs · 계약 docs/killrace-api.md §1.30) — 가짜 DB 만 쓴다(운영 DB 에 닿지 않는다).
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../killrace-gift.cjs");
const C = require("../killrace-coin.cjs");

const A = "account." + "a".repeat(32), B = "account." + "b".repeat(32);
const DAY = 86400e3;

test("넣기 입력: 기프티콘 만료일 없음 400 need_expiry · 코드 · 사진 둘 다 없음 need_payload · 실물은 만료일 · 코드 없이 통과", () => {
  assert.deepEqual(G.giftInput({ itemName: "치킨", code: "X" }, "2026-10-11"), { error: "need_expiry" });
  assert.deepEqual(G.giftInput({ itemName: "치킨", expiresOn: "2026-12-31" }, "2026-10-11"), { error: "need_payload" });
  assert.deepEqual(G.giftInput({ itemName: "치킨", code: "X", expiresOn: "2026-10-01" }, "2026-10-11"), { error: "already_expired" });
  assert.deepEqual(G.giftInput({ itemName: "치킨", code: "X", expiresOn: "2026-12-31", funding: "deposit" }, "2026-10-11"), { error: "invalid_body" });
  const ok = G.giftInput({ itemName: "치킨", code: "X", expiresOn: "2026-12-31", funding: "sponsor", eventId: 9, reason: "1등 팀" }, "2026-10-11");
  assert.deepEqual(ok.row, { kind: "gifticon", item_name: "치킨", funding: "sponsor", krw_value: null, reason: "1등 팀", event_id: 9, code: "X", expires_on: "2026-12-31" });
  assert.equal(G.giftInput({ kind: "physical", itemName: "패드" }, "2026-10-11").row.expires_on, null);
});

test("목록 줄에 코드 · 사진 경로 없음", () => {
  const v = G.giftView({ id: 1, kind: "gifticon", item_name: "치킨", code: "SECRET", image_path: "a/b.png", state: "registered", expires_on: "2026-12-31", created_at: "x" });
  assert.doesNotMatch(JSON.stringify(v), /SECRET|b\.png/);
});

test("정리: 받았어요 + 30일 · 만료 + 7일(안 받았으면 expired) · 실물 · 이미 비운 줄 빼기", () => {
  const t = Date.parse("2026-12-20T03:00:00Z");
  const rows = [
    { id: 1, kind: "gifticon", state: "received", received_at: new Date(t - 31 * DAY).toISOString(), expires_on: "2027-06-01" },
    { id: 2, kind: "gifticon", state: "received", received_at: new Date(t - 10 * DAY).toISOString(), expires_on: "2027-06-01" },
    { id: 3, kind: "gifticon", state: "registered", expires_on: "2026-12-10" },
    { id: 4, kind: "gifticon", state: "opened", expires_on: "2026-12-15" },
    { id: 5, kind: "physical", state: "registered" },
    { id: 6, kind: "gifticon", state: "registered", expires_on: "2026-12-01", purged_at: "x" },
  ];
  assert.deepEqual(G.purgeDue(rows, t), [{ id: 1, state: "received" }, { id: 3, state: "expired" }]);
});

test("적립 안내 대상: since 뒤 새 줄만 · 안내(실패 포함) 기록 있는 줄 빼기 · 지난 줄은 includeOld 일 때만", () => {
  const rows = [{ id: 1, kind: "accrue", created_at: "2026-10-01T00:00:00Z" }, { id: 2, kind: "accrue", created_at: "2026-10-12T00:00:00Z" },
    { id: 3, kind: "accrue", created_at: "2026-10-12T01:00:00Z" }, { id: 4, kind: "payout", created_at: "2026-10-12T01:00:00Z" }];
  const n = { _since: "2026-10-11T08:00:00Z", 3: { failedAt: "x" } };
  assert.deepEqual(G.notifyTargets(rows, n).map((r) => r.id), [2]);
  assert.deepEqual(G.notifyTargets(rows, n, { includeOld: true }).map((r) => r.id), [1, 2]);
  assert.doesNotMatch(G.accrueText(30000) + G.arrivedText(), /코드|계좌/);
});

// ── 길(가짜 DB) ──
function world({ owner = false, verified = true, gift = null, member = { id: 1, platform: "steam", account_id: A, ign: "Aaa" }, notifyOk = true } = {}) {
  const writes = [], dms = [], signed = [];
  const gifts = gift ? [gift] : [];
  const sb = {
    sbSelect: async (t, q) => {
      if (t === "killrace_prize_verifications") return verified ? [{ platform: "steam", account_id: A }] : [];
      if (t === "ops_state") return [];
      if (t === "killrace_gift_box") { const m = q.match(/id=eq\.(\d+)/); return m ? gifts.filter((g) => g.id === Number(m[1])) : gifts; }
      if (t === "killrace_members") return [{ discord_id: "d9", account_id: A, ign: "Aaa", platform: "steam" }];
      if (t === "event_match_players") return [{ account_id: A, ign: "Aaa" }];
      return [];
    },
    sbInsert: async (t, r) => { writes.push([t, r]); return { id: 5, ...r }; },
    sbPatch: async (t, f, r) => { writes.push([t, r]); return [r]; },
    sbUpsert: async (t, r) => { writes.push([t, r]); return r; },
    sbRpc: async () => 1,
  };
  const coin = C.createCoin({ ...sb, userOf: () => ({ id: "d1" }), memberOf: async () => member, log: { log() {}, warn() {} } });
  const api = G.createGift({ ...sb, isOwner: () => owner, personFromKillrace: coin.personFromKillrace, personFromPortal: coin.personFromPortal,
    storageSign: async (p, s) => { signed.push(s); return `https://x/sign/${p}?t=1`; }, storageUpload: async () => {}, storageRemove: async () => {},
    notifyUser: async (d, t) => { dms.push(t); return notifyOk; }, notifyOwner: async () => true, log: { log() {}, warn() {} } });
  const routes = {};
  api.mount({ get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); }, post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); } }, { shipInput: C.shipInput });
  const call = async (key, body = {}, params = {}) => { let out; await routes[key]({ body, params, query: {}, headers: {} },
    { status(c) { this.c = c; return this; }, json(b) { out = { code: this.c || 200, body: b }; return this; } }); return out; };
  return { call, writes, dms, signed, api };
}
const GIFT = { id: 7, kind: "gifticon", platform: "steam", account_id: A, item_name: "치킨", code: "SECRET-CODE", image_path: "p/x.png", expires_on: "2099-12-31", state: "registered", created_at: "2026-10-11" };

test("길: 넣기는 오너만(403) · 오너가 넣으면 받는 사람 DM 한 번 · DM 에 코드 없음 · DM 실패면 notify_failed_at 만", async () => {
  assert.equal((await world().call("POST /api/killrace/gifts/admin", { action: "add", ign: "Aaa", itemName: "치킨", code: "C1", expiresOn: "2099-12-31" })).code, 403);
  const w = world({ owner: true });
  const r = await w.call("POST /api/killrace/gifts/admin", { action: "add", ign: "Aaa", itemName: "치킨", code: "C1", expiresOn: "2099-12-31", funding: "sponsor" });
  assert.deepEqual([r.code, r.body.notified], [200, true]);
  assert.equal(w.dms.length, 1);
  assert.doesNotMatch(w.dms[0], /C1/);
  assert.equal(w.writes.find(([t]) => t === "killrace_gift_box")[1].funding, "sponsor");
  const f = world({ owner: true, notifyOk: false });
  await f.call("POST /api/killrace/gifts/admin", { action: "add", ign: "Aaa", itemName: "치킨", code: "C1", expiresOn: "2099-12-31" });
  assert.ok(f.writes.some(([t, r]) => t === "killrace_gift_box" && r.notify_failed_at));
  assert.equal((await world({ owner: true }).call("POST /api/killrace/gifts/admin", { action: "add", ign: "Aaa", itemName: "치킨", code: "C1" })).body.error.code, "need_expiry");
});

test("길: 목록에 코드 없음 · 열기만 코드 + 1분 서명 주소 · 받는 사람 아닌 열기 403 · 본인 확인 전 409", async () => {
  const w = world({ gift: { ...GIFT } });
  const l = await w.call("GET /api/killrace/me/gifts");
  assert.doesNotMatch(JSON.stringify(l.body), /SECRET|x\.png/);
  const o = await w.call("POST /api/killrace/me/gifts/:id/open", {}, { id: 7 });
  assert.deepEqual([o.code, o.body.code, o.body.imageExpiresIn, w.signed], [200, "SECRET-CODE", 60, [60]]);
  const other = world({ gift: { ...GIFT, account_id: B } });
  assert.equal((await other.call("POST /api/killrace/me/gifts/:id/open", {}, { id: 7 })).body.error.code, "not_yours");
  const unv = world({ gift: { ...GIFT }, verified: false });
  assert.equal((await unv.call("POST /api/killrace/me/gifts/:id/open", {}, { id: 7 })).body.error.code, "not_verified");
});

test("길: 받았어요는 연 뒤에만 · 취소는 받기 전만 · 취소는 코드 · 사진 즉시 비움", async () => {
  const w = world({ gift: { ...GIFT } });
  assert.equal((await w.call("POST /api/killrace/me/gifts/:id/received", {}, { id: 7 })).body.error.code, "open_first");
  const o = world({ gift: { ...GIFT, state: "opened" } });
  assert.equal((await o.call("POST /api/killrace/me/gifts/:id/received", {}, { id: 7 })).code, 200);
  const c = world({ owner: true, gift: { ...GIFT } });
  const r = await c.call("POST /api/killrace/gifts/admin", { action: "cancel", id: 7, reason: "잘못 넣음" });
  assert.equal(r.code, 200);
  const patch = c.writes.find(([t, x]) => t === "killrace_gift_box" && x.state === "cancelled")[1];
  assert.deepEqual([patch.code, patch.image_path, !!patch.purged_at], [null, null, true]);
  const done = world({ owner: true, gift: { ...GIFT, state: "received" } });
  assert.equal((await done.call("POST /api/killrace/gifts/admin", { action: "cancel", id: 7 })).body.error.code, "bad_state");
});

test("길: 실물 기프티콘함 — 열기 대신 배송 · 동의 없음 400 · 저장은 세 칸 + 동의 버전", async () => {
  const w = world({ gift: { ...GIFT, kind: "physical", code: null, image_path: null, expires_on: null } });
  assert.equal((await w.call("POST /api/killrace/me/gifts/:id/open", {}, { id: 7 })).body.error.code, "use_shipping");
  assert.equal((await w.call("POST /api/killrace/me/gifts/:id/address", { name: "가", address: "서울시 어딘가", phone: "010-1234-5678" }, { id: 7 })).body.error.code, "consent_required");
  const r = await w.call("POST /api/killrace/me/gifts/:id/address", { consent: true, name: "가", address: "서울시 어딘가", phone: "010-1234-5678" }, { id: 7 });
  assert.equal(r.code, 200);
  assert.doesNotMatch(JSON.stringify(r.body), /서울|010/);
  const ins = w.writes.find(([t]) => t === "killrace_coin_shipping")[1];
  assert.deepEqual([ins.gift_id, ins.consent_version], [7, C.SHIP_CONSENT_VERSION]);
});

// ── 켜기 전 고칠 것(검수 10/11 · §1.28.6a · §1.30.3 · §1.28.11b 기프티콘함 실물) ──
function physWorld({ shipState = null, owner = false } = {}) {
  const writes = [], dms = [];
  const gift = { id: 8, kind: "physical", platform: "steam", account_id: A, item_name: "패드", code: null, image_path: null, expires_on: null, state: "registered", created_at: "2026-10-11", event_id: 9, reason: "1등 팀" };
  const ship = shipState ? { id: 3, gift_id: 8, ship_state: shipState, tracking: shipState === "requested" ? [] : [{ no: "777777" }], address: "서울시 어딘가", phone: "010-1234-5678" } : null;
  const sb = {
    sbSelect: async (t, q) => {
      if (t === "killrace_prize_verifications") return [{ platform: "steam", account_id: A }];
      if (t === "killrace_gift_box") return [gift];
      if (t === "killrace_coin_shipping") return ship ? [ship] : [];
      if (t === "killrace_members") return [{ discord_id: "d9", account_id: A, ign: "Aaa", platform: "steam" }];
      if (t === "event_defs") return [{ id: 9, name: "7회" }];
      return [];
    },
    sbInsert: async (t, r) => { writes.push([t, r]); return { id: 5, ...r }; },
    sbPatch: async (t, f, r) => { writes.push([t, r]); return [r]; },
    sbUpsert: async (t, r) => r,
  };
  const coin = C.createCoin({ ...sb, sbRpc: async () => 1, userOf: () => ({ id: "d1" }), memberOf: async () => ({ id: 1, platform: "steam", account_id: A, ign: "Aaa" }), log: { log() {}, warn() {} } });
  const api = G.createGift({ ...sb, isOwner: () => owner, personFromKillrace: coin.personFromKillrace, personFromPortal: coin.personFromPortal,
    storageSign: async () => null, storageUpload: async () => {}, storageRemove: async () => {},
    notifyUser: async (d, t) => { dms.push(t); return true; }, notifyOwner: async (t) => { dms.push(t); return true; }, log: { log() {}, warn() {} } });
  return { api, coin, writes, dms };
}

test("기프티콘함 목록: { linked, verified, items } · 실물만 ship { state, trackingNo } · 주소 칸 없음 · 기프티콘은 ship null", async () => {
  const w = physWorld({ shipState: "shipped" });
  const l = await w.api.listMine(await w.coin.personOfDiscord("d1"));
  assert.deepEqual(Object.keys(l), ["linked", "verified", "items"]);
  assert.deepEqual(Object.keys(l.items[0]).sort(), ["createdAt", "event", "expiresOn", "id", "item", "kind", "openedAt", "purged", "reason", "receivedAt", "ship", "state"]);
  assert.deepEqual(l.items[0].ship, { state: "shipped", trackingNo: "777777" });
  assert.doesNotMatch(JSON.stringify(l), /서울|010-/);
  assert.equal(G.giftView({ id: 1, kind: "gifticon", state: "registered" }, {}, { ship_state: "shipped" }).ship, null);
  assert.equal((await physWorld().api.listMine(await physWorld().coin.personOfDiscord("d1"))).items[0].ship, null);   // 받을 곳 안 적음
});

test("기프티콘함 실물: 「못 받았어요」는 발송함만 · 세 칸 비움 → reship_pending · 오너 「발송함」(requested 만 · 송장) · 「분실」 · 오너 아니면 403", async () => {
  assert.equal((await physWorld({ shipState: "requested" }).api.lost(await physWorld().coin.personOfDiscord("d1"), 8)).code, "not_shipped");
  const w = physWorld({ shipState: "shipped" });
  const r = await w.api.lost(await w.coin.personOfDiscord("d1"), 8);
  assert.deepEqual(r.body, { ok: true, shipState: "reship_pending" });
  const p = w.writes.find(([t]) => t === "killrace_coin_shipping")[1];
  assert.deepEqual([p.recipient_name, p.address, p.phone, !!p.purged_at], [null, null, null, true]);
  assert.equal(w.dms.length, 1);
  const o = physWorld({ shipState: "requested" });
  assert.equal((await o.api.shipGift(8, "shipped", { trackingNo: "x" })).code, "bad_tracking");
  assert.deepEqual((await o.api.shipGift(8, "shipped", { trackingNo: "123456" })).body, { ok: true, shipState: "shipped" });
  assert.doesNotMatch(o.dms.join(), /123456|서울/);
  assert.equal((await physWorld({ shipState: "shipped" }).api.shipGift(8, "shipped", { trackingNo: "123456" })).code, "bad_state");
  assert.equal((await physWorld().api.shipGift(8, "shipped", { trackingNo: "123456" })).code, "no_address");
  assert.deepEqual((await physWorld({ shipState: "shipped" }).api.shipGift(8, "lost")).body, { ok: true, shipState: "reship_pending" });
  const routes = {};
  physWorld({ shipState: "requested" }).api.mount({ get: (pth, ...h) => { routes[`GET ${pth}`] = h.at(-1); }, post: (pth, ...h) => { routes[`POST ${pth}`] = h.at(-1); } }, { shipInput: C.shipInput });
  let out; await routes["POST /api/killrace/gifts/admin"]({ body: { action: "shipped", id: 8, trackingNo: "123456" }, params: {}, query: {}, headers: {} },
    { status(c) { this.c = c; return this; }, json(b) { out = { code: this.c || 200, body: b }; return this; } });
  assert.equal(out.code, 403);
  assert.ok(routes["POST /api/killrace/me/gifts/:id/lost"] && routes["POST /api/student-portal/clan/gifts/:id/lost"]);
});

// ═══════════════ 12/20 G드컵 15마리 BBQ 황금올리브(뼈/순살 2종) 0-DDL 시험 (Item #588) ═══════════════
test("12/20 G드컵 2종 선택 검증: bone · boneless 만 허용 · 그 외 거절", () => {
  assert.equal(G.normalizeChoice("bone").itemName, "BBQ 황금올리브 (뼈)");
  assert.equal(G.normalizeChoice("boneless").itemName, "BBQ 황금올리브 (순살)");
  assert.equal(G.normalizeChoice(" BONE ").key, "bone");
  for (const bad of [null, undefined, "", "yangnyeom", "half", "후라이드", "뼈", 123, {}, []]) {
    assert.equal(G.normalizeChoice(bad), null, String(bad));
  }
});

test("12/20 G드컵 15마리 프리셋 생성: 1등4·2등3·3등2·4등1(10) + isshoman 찬조팀4 + 비클랜 시청자1 = 15슬롯 · 중복 수령 독립 슬롯 · 상한 검증", () => {
  const built = G.buildGcupPresetSlots({
    rank1: ["Alpha", "Bravo", "Charlie", "Delta"],
    rank2: ["Echo", "Foxtrot", "Golf"],
    rank3: ["Hotel", "India"],
    rank4: ["Juliet"],
    sponsorTeam: ["Alpha", "Bravo", "Kilo", "Lima"], // Alpha · Bravo 중복 수령!
    viewer: { name: "유튜브시청자01", note: "방송 채팅 정답 추첨", choice: "boneless" },
  }, { nowIso: "2026-12-20T13:00:00.000Z" });
  assert.equal(built.ok, true);
  assert.equal(built.slots.length, 15);
  assert.equal(built.slots.filter((s) => s.funding === "clan").length, 10);
  assert.equal(built.slots.filter((s) => s.funding === "sponsor" && s.sponsor === "isshoman").length, 5);
  assert.equal(built.slots.filter((s) => s.recipientType === "viewer").length, 1);
  // 중복 수령자 Alpha 는 rank1 + sponsor_team 독립 슬롯 2개 보유
  const alphaSlots = built.slots.filter((s) => s.ign === "Alpha");
  assert.equal(alphaSlots.length, 2);
  assert.notEqual(alphaSlots[0].slotId, alphaSlots[1].slotId);
  assert.deepEqual(alphaSlots.map((s) => [s.category, s.funding]), [["rank1", "clan"], ["sponsor_team", "sponsor"]]);
  // 비클랜원 시청자 슬롯은 PUBG/디코 계정 불필요
  const vw = built.slots.find((s) => s.recipientType === "viewer");
  assert.deepEqual([vw.viewerName, vw.accountId, vw.choice, vw.sponsor], ["유튜브시청자01", null, "boneless", "isshoman"]);
  // 상한 초과 거절(2등은 3명까지, 4번 저티어 제외)
  assert.equal(G.buildGcupPresetSlots({ rank2: ["A", "B", "C", "D"] }).error, "slot_limit_exceeded");
  assert.equal(G.buildGcupPresetSlots({ rank4: ["A", "B"] }).error, "slot_limit_exceeded");
  assert.equal(G.buildGcupPresetSlots({ viewer: { name: "V", choice: "yangnyeom" } }).error, "invalid_choice");
  assert.equal(G.buildGcupPresetSlots({}).error, "empty_slots");
});

test("12/20 G드컵 실시간 집계(tallyGcupSlots): 뼈/순살/미선택/지급완료/대기/취소제외 정확 계산", () => {
  const slots = [
    { slotId: "r1-1", category: "rank1", funding: "clan", recipientType: "clan", choice: "bone", giftId: 101, status: "active" },
    { slotId: "r1-2", category: "rank1", funding: "clan", recipientType: "clan", choice: "boneless", giftId: 102, status: "active" },
    { slotId: "r1-3", category: "rank1", funding: "clan", recipientType: "clan", choice: "bone", giftId: null, status: "active" },
    { slotId: "r1-4", category: "rank1", funding: "clan", recipientType: "clan", choice: null, giftId: null, status: "active" },
    { slotId: "sp-1", category: "sponsor_team", funding: "sponsor", recipientType: "clan", choice: "boneless", giftId: null, status: "active" },
    { slotId: "vw-1", category: "viewer", funding: "sponsor", recipientType: "viewer", choice: "bone", manualDispatchedAt: "2026-12-20T14:00:00Z", status: "active" },
    { slotId: "r4-1", category: "rank4", funding: "clan", recipientType: "clan", choice: "bone", giftId: null, status: "cancelled" },
  ];
  const t = G.tallyGcupSlots(slots, { 101: "received", 102: "registered" });
  assert.equal(t.total, 6);
  assert.equal(t.bone, 3);
  assert.equal(t.boneless, 2);
  assert.equal(t.pendingChoice, 1);
  assert.equal(t.delivered, 3);
  assert.equal(t.undelivered, 3);
  assert.equal(t.readyToDeliver, 2);
  assert.equal(t.received, 2); // gift 101 received + viewer manualDispatched
  assert.equal(t.clanTotal, 5);
  assert.equal(t.viewerTotal, 1);
  assert.equal(t.cancelled, 1);
  assert.equal(t.byFunding.clan.total, 4);
  assert.equal(t.byFunding.sponsor.total, 2);
  assert.equal(t.byCategory.viewer.delivered, 1);
});

// ── 12/20 G드컵 통합 가상 DB(ops_state + killrace_gift_box 상태 유지) ──
function gcupWorld({ owner = false, actor = "A", verified = true } = {}) {
  const ops = new Map();
  const gifts = [];
  const dms = [];
  const uploads = [];
  let seq = 100;
  const members = [
    { id: 1, discord_id: "dA", platform: "steam", account_id: A, ign: "Alpha" },
    { id: 2, discord_id: "dB", platform: "steam", account_id: B, ign: "Bravo" },
  ];
  const actorMap = {
    A: { id: "dA", member: members[0] },
    B: { id: "dB", member: members[1] },
    unlinked: { id: "dU", member: null },
  };
  let curActor = actor;
  let curOwner = owner;

  const sb = {
    sbSelect: async (t, q) => {
      if (t === "ops_state") {
        const m = q.match(/key=eq\.([^&]+)/);
        const key = m ? decodeURIComponent(m[1]) : null;
        return ops.has(key) ? [{ value: structuredClone(ops.get(key)) }] : [];
      }
      if (t === "killrace_prize_verifications") {
        if (!verified) return [];
        const mem = actorMap[curActor].member;
        return mem ? [{ platform: mem.platform, account_id: mem.account_id }] : [];
      }
      if (t === "killrace_gift_box") {
        const mId = q.match(/id=eq\.(\d+)/);
        if (mId) return gifts.filter((g) => g.id === Number(mId[1])).map((g) => ({ ...g }));
        const mIn = q.match(/id=in\.\(([^)]+)\)/);
        if (mIn) {
          const set = new Set(mIn[1].split(",").map(Number));
          return gifts.filter((g) => set.has(g.id)).map((g) => ({ ...g }));
        }
        const mAcc = q.match(/account_id=eq\.([^&]+)/);
        if (mAcc) return gifts.filter((g) => g.account_id === decodeURIComponent(mAcc[1])).map((g) => ({ ...g }));
        return gifts.map((g) => ({ ...g }));
      }
      if (t === "killrace_members") {
        const mAcc = q.match(/account_id=eq\.([^&]+)/);
        if (mAcc) return members.filter((m) => m.account_id === decodeURIComponent(mAcc[1]));
        const mIgn = q.match(/ign=ilike\.([^&]+)/);
        if (mIgn) {
          const target = decodeURIComponent(mIgn[1]).replace(/\\/g, "").toLowerCase();
          return members.filter((m) => m.ign.toLowerCase() === target);
        }
        return members;
      }
      if (t === "event_match_players") return members.map((m) => ({ account_id: m.account_id, ign: m.ign }));
      return [];
    },
    sbInsert: async (t, r) => {
      if (t === "killrace_gift_box") {
        const row = { id: ++seq, state: "registered", created_at: "2026-12-20T13:30:00.000Z", opened_at: null, received_at: null, purged_at: null, ...r };
        gifts.push(row);
        return { ...row };
      }
      return { id: ++seq, ...r };
    },
    sbPatch: async (t, f, r) => {
      if (t === "killrace_gift_box") {
        const mId = f.match(/id=eq\.(\d+)/);
        if (mId) {
          const g = gifts.find((x) => x.id === Number(mId[1]));
          if (g) Object.assign(g, r);
        }
      }
      return [r];
    },
    sbUpsert: async (t, r) => {
      if (t === "ops_state") ops.set(r.key, structuredClone(r.value));
      return r;
    },
    sbRpc: async () => 1,
  };
  const coin = C.createCoin({
    ...sb,
    userOf: () => ({ id: actorMap[curActor].id }),
    memberOf: async (did) => members.find((m) => m.discord_id === did) || null,
    log: { log() {}, warn() {} },
  });
  const api = G.createGift({
    ...sb,
    isOwner: () => curOwner,
    personFromKillrace: coin.personFromKillrace,
    personFromPortal: coin.personFromPortal,
    personFromSite: coin.personFromKillrace,
    storageUpload: async (p, buf, type) => { uploads.push({ p, len: buf.length, type }); },
    storageSign: async (p, s) => `https://signed.example/${p}?exp=${s}`,
    storageRemove: async () => {},
    notifyUser: async (d, text) => { dms.push({ d, text }); return true; },
    notifyOwner: async () => true,
    log: { log() {}, warn() {} },
  });
  const routes = {};
  api.mount({
    get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); },
    post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); },
  }, { shipInput: C.shipInput });
  const call = async (key, body = {}, params = {}, query = {}) => {
    let out;
    await routes[key]({ body, params, query, headers: {} }, {
      status(c) { this.c = c; return this; },
      json(b) { out = { code: this.c || 200, body: b }; return this; },
    });
    return out;
  };
  return {
    call, routes, gifts, dms, uploads,
    setOwner(v) { curOwner = v; },
    setActor(a) { curActor = a; },
  };
}

test("12/20 G드컵 E2E 흐름: 오너 권한 · 15마리 일괄등록 · 중복수령 2슬롯 개별선택/변경 · 남의슬롯 403 · 지급후 잠금 · 비클랜 시청자 수동지급 · 1분서명 열기", async () => {
  const w = gcupWorld({ owner: false, actor: "A" });
  // 1) 오너 아닌 사용자의 어드민 접근 차단(403 owner_only)
  assert.equal((await w.call("GET /api/killrace/gifts/admin/gcup")).code, 403);
  assert.equal((await w.call("POST /api/killrace/gifts/admin/gcup", { action: "batch_award", rank4: ["Alpha"] })).code, 403);

  // 2) 오너가 15마리 일괄 등록 (Alpha 는 1등 + isshoman 찬조 중복 수령!)
  w.setOwner(true);
  const batch = await w.call("POST /api/killrace/gifts/admin/gcup", {
    action: "batch_award",
    rank1: ["Alpha", "Bravo", "C3", "C4"],
    rank2: ["D1", "D2", "D3"],
    rank3: ["E1", "E2"],
    rank4: ["F1"],
    sponsorTeam: ["Alpha", "G2", "G3", "G4"],
    viewer: { name: "시청자민수", note: "유튜브 정답" },
  });
  assert.equal(batch.code, 200);
  assert.equal(batch.body.added, 15);
  assert.equal(batch.body.tally.total, 15);
  assert.equal(batch.body.tally.pendingChoice, 15);
  assert.equal(batch.body.tally.viewerTotal, 1);
  assert.equal(w.dms.length, 0); // 일괄 등록만으로는 DM 발송 안 함

  // 3) Alpha 로그인 → 본인 2개 독립 슬롯(r1-1, sp-1)만 조회 · 각각 뼈 / 순살 선택 · 지급 전 수정 가능
  w.setOwner(false);
  w.setActor("A");
  const mineA = await w.call("GET /api/killrace/me/gifts/choices");
  assert.equal(mineA.code, 200);
  assert.equal(mineA.body.slots.length, 2);
  assert.deepEqual(mineA.body.slots.map((s) => s.slotId), ["r1-1", "sp-1"]);
  // 잘못된 옵션 거절
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "spicy" }, { slotId: "r1-1" })).body.error.code, "invalid_choice");
  // r1-1 → bone, sp-1 → boneless
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "bone" }, { slotId: "r1-1" })).code, 200);
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "boneless" }, { slotId: "sp-1" })).code, 200);
  // 지급 전에는 수정 가능 (r1-1: bone → boneless → bone)
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "boneless" }, { slotId: "r1-1" })).body.slot.choice, "boneless");
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "bone" }, { slotId: "r1-1" })).body.slot.choice, "bone");

  // 4) Bravo 가 Alpha 의 슬롯(r1-1) 또는 시청자 슬롯(vw-1)을 건드리면 403 not_yours
  w.setActor("B");
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "boneless" }, { slotId: "r1-1" })).code, 403);
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "bone" }, { slotId: "vw-1" })).code, 403);
  // Bravo 본인 슬롯(r1-2)은 정상 선택
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "boneless" }, { slotId: "r1-2" })).code, 200);

  // 5) 오너가 Alpha 의 두 슬롯을 각각 지급(이미지 업로드 + 쿠폰코드) → killrace_gift_box funding 매핑(clan→owner, sponsor→sponsor)
  w.setOwner(true);
  const pngB64 = Buffer.from("fake-png-bytes").toString("base64");
  const disp1 = await w.call("POST /api/killrace/gifts/admin/gcup", {
    action: "dispatch", slotId: "r1-1", expiresOn: "2099-12-31", image: { base64: pngB64, type: "image/png" },
  });
  assert.equal(disp1.code, 200);
  assert.equal(w.uploads.length, 1);
  assert.equal(w.gifts[0].item_name, "BBQ 황금올리브 (뼈)");
  assert.equal(w.gifts[0].funding, "owner");

  const disp2 = await w.call("POST /api/killrace/gifts/admin/gcup", {
    action: "dispatch", slotId: "sp-1", expiresOn: "2099-12-31", code: "BBQ-SPONSOR-777",
  });
  assert.equal(disp2.code, 200);
  assert.equal(w.gifts[1].item_name, "BBQ 황금올리브 (순살)");
  assert.equal(w.gifts[1].funding, "sponsor");

  // 지급 후 Alpha 가 선택 변경 시도 → 409 choice_locked!
  w.setOwner(false);
  w.setActor("A");
  assert.equal((await w.call("POST /api/killrace/me/gifts/choices/:slotId", { choice: "boneless" }, { slotId: "r1-1" })).body.error.code, "choice_locked");

  // Alpha 가 /api/gdcup/gifts/me 조회 → 목록에 코드/이미지 경로 미노출 · 열기에서만 1분 서명 URL/코드 반환
  const meView = await w.call("GET /api/gdcup/gifts/me");
  assert.equal(meView.code, 200);
  assert.equal(meView.body.gifts.items.length, 2);
  assert.doesNotMatch(JSON.stringify(meView.body), /BBQ-SPONSOR-777|account\.aaa/);
  const opened = await w.call("POST /api/gdcup/gifts/me/:id/open", {}, { id: disp2.body.giftId });
  assert.equal(opened.code, 200);
  assert.equal(opened.body.code, "BBQ-SPONSOR-777");
  // Bravo 가 Alpha 의 기프티콘을 열려고 하면 403 not_yours!
  w.setActor("B");
  assert.equal((await w.call("POST /api/gdcup/gifts/me/:id/open", {}, { id: disp2.body.giftId })).code, 403);

  // 6) 비클랜원 시청자 슬롯(vw-1): dispatch 는 use_manual_deliver 거절 · choice 없이 manual_deliver 는 need_choice · 선택+수동지급 성공!
  w.setOwner(true);
  assert.equal((await w.call("POST /api/killrace/gifts/admin/gcup", { action: "dispatch", slotId: "vw-1", expiresOn: "2099-12-31", code: "X" })).body.error.code, "use_manual_deliver");
  assert.equal((await w.call("POST /api/killrace/gifts/admin/gcup", { action: "manual_deliver", slotId: "vw-1" })).body.error.code, "need_choice");
  const vwDone = await w.call("POST /api/killrace/gifts/admin/gcup", { action: "manual_deliver", slotId: "vw-1", choice: "bone", note: "유튜브 디엠 전달완료" });
  assert.equal(vwDone.code, 200);
  assert.equal(vwDone.body.delivered, true);

  // 7) 최종 오너 실시간 집계 확인 (코드·계정번호 미노출)
  const adminView = await w.call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(adminView.code, 200);
  assert.equal(adminView.body.tally.total, 15);
  assert.equal(adminView.body.tally.bone, 2);       // Alpha r1-1 + viewer vw-1
  assert.equal(adminView.body.tally.boneless, 2);   // Alpha sp-1 + Bravo r1-2
  assert.equal(adminView.body.tally.pendingChoice, 11);
  assert.equal(adminView.body.tally.delivered, 3);  // r1-1, sp-1, vw-1
  assert.equal(adminView.body.tally.undelivered, 12);
  assert.doesNotMatch(JSON.stringify(adminView.body), /BBQ-SPONSOR-777|account\.aaa/);

  // 8) 포털 경로(/api/student-portal/clan/gifts/choices*)도 마운트 확인
  assert.ok(w.routes["GET /api/student-portal/clan/gifts/choices"]);
  assert.ok(w.routes["POST /api/student-portal/clan/gifts/choices/:slotId"]);
});

// ═══════════════ Item #614 · #623 · #648: 12/20 G드컵 12명 + 12/10 9회 킬내기 4명(총 16마리) 멱등 시드 · 비파괴 머지 · 지인 대리선택 · 중복 당첨자 멀티슬롯 시험 ═══════════════
test("Item #623 · #648: 12/20 확정 12명 + 12/10 9회 킬내기 1등 현성팀 4명 = 총 16마리 정본 검증(개인 디코ID 0)", () => {
  const list12 = G.GCUP_2026_12_20_CONFIRMED_12;
  const list4 = G.KILLRACE_9TH_2026_12_10_WINNERS_4;
  const list16 = G.GCUP_2026_12_20_CONFIRMED_16;
  assert.equal(list12.length, 12);
  assert.equal(list4.length, 4);
  assert.equal(list16.length, 16);
  assert.equal(G.GCUP_2026_12_20_SEED_VERSION, "2026-12-20-confirmed-16-v4");
  assert.deepEqual(
    list16.map((s) => [s.slotId, s.category, s.ign]),
    [
      ["r1-1", "rank1", "Xerath07"],
      ["r1-2", "rank1", "bhj_04_"],
      ["r1-3", "rank1", "qwjqiorfjqoi"],
      ["r1-4", "rank1", "GmI_Shelter"],
      ["r2-1", "rank2", "Dobal04"],
      ["r2-2", "rank2", "Sorry_1vs4"],
      ["r2-3", "rank2", "GODOCY"],
      ["r3-1", "rank3", "GmI_Hyun"],
      ["r3-2", "rank3", "OPPA_Hi_OwO"],
      ["r4-1", "rank4", "GmI_seonw00"],
      ["s1-1", "solo_rank1", "TERY_-"],
      ["sk-1", "solo_kill1", "GmI_yoonpyo"],
      ["kr9-1", "killrace9_rank1", "GmI_Hyun"],
      ["kr9-2", "killrace9_rank1", "GmI_Lara"],
      ["kr9-3", "killrace9_rank1", "GmI_salgu2"],
      ["kr9-4", "killrace9_rank1", "GmI_MINE"],
    ]
  );
  // 12번째 당첨자 윤표 메타 확인
  const yoonpyo = list16.find((s) => s.slotId === "sk-1");
  assert.equal(yoonpyo.note, "윤표");
  assert.equal(!!yoonpyo.isGuest, false);
  // 12/10 9회 킬내기 4명 메타 확인 (eventId=10, steam, reason, 살구 부계 altIgns)
  assert.deepEqual(
    list4.map((s) => [s.slotId, s.eventId, s.platform, s.note, s.reason]),
    [
      ["kr9-1", 10, "steam", "현성", "12/10 9회 킬내기 1등 (현성팀 1번)"],
      ["kr9-2", 10, "steam", "라라", "12/10 9회 킬내기 1등 (현성팀 2번)"],
      ["kr9-3", 10, "steam", "살구 (GmI_salgu22)", "12/10 9회 킬내기 1등 (현성팀 3번)"],
      ["kr9-4", 10, "steam", "민이", "12/10 9회 킬내기 1등 (현성팀 4번)"],
    ]
  );
  assert.deepEqual(list4.find((s) => s.slotId === "kr9-3").altIgns, ["GmI_salgu22"]);
  // 별도 추가 추첨(sponsor_team · viewer)은 통합 정본 16명 시드에 미포함(찬조 상금 풀 통합)
  assert.equal(list16.some((s) => ["sponsor_team", "viewer"].includes(s.category)), false);
  // 외부 지인 2명은 민준07(Xerath07) 대리 선택 설정
  const guests = list16.filter((s) => s.isGuest);
  assert.deepEqual(guests.map((g) => [g.ign, g.proxyIgn]), [["bhj_04_", "Xerath07"], ["qwjqiorfjqoi", "Xerath07"]]);
  // 공개 레포 안전: 개인 디스코드 ID(17~19자리 숫자) 및 PUBG accountId 미포함
  assert.doesNotMatch(JSON.stringify(list16), /\b\d{17,19}\b/);
  assert.doesNotMatch(JSON.stringify(list16), /account\.[0-9a-f]{32}/i);
});

test("Item #623: 12/20 최종 확정 12명 멱등 시드 · 민준07 지인 대리선택 · 테리/윤표 선택 · 기존 ops_state 비파괴 보존", async () => {
  const ops = new Map();
  const minjunAcc = "account." + "1".repeat(32);
  let curPerson = { linked: true, platform: "steam", accountId: minjunAcc, ign: "Xerath07", verified: true };
  let curOwner = false;

  const sb = {
    sbSelect: async (t, q) => {
      if (t === "ops_state") {
        const m = q.match(/key=eq\.([^&]+)/);
        const key = m ? decodeURIComponent(m[1]) : null;
        return ops.has(key) ? [{ value: structuredClone(ops.get(key)) }] : [];
      }
      return [];
    },
    sbInsert: async (t, r) => ({ id: 1, ...r }),
    sbPatch: async (t, f, r) => [r],
    sbUpsert: async (t, r) => {
      if (t === "ops_state") ops.set(r.key, structuredClone(r.value));
      return r;
    },
  };
  const api = G.createGift({
    ...sb,
    defaultSeeds: G.GCUP_CONFIRMED_SEEDS,
    isOwner: () => curOwner,
    personFromKillrace: async () => curPerson,
    personFromPortal: async () => curPerson,
    personFromSite: async () => curPerson,
    log: { log() {}, warn() {} },
  });
  const routes = {};
  api.mount({
    get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); },
    post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); },
  });
  const call = async (key, body = {}, params = {}, query = {}) => {
    let out;
    await routes[key]({ body, params, query, headers: {} }, {
      status(c) { this.c = c; return this; },
      json(b) { out = { code: this.c || 200, body: b }; return this; },
    });
    return out;
  };

  // 1) 빈 ops_state에서도 오너 대시보드에 최종 확정 16마리가 즉시 표시(쓰기 없음)
  curOwner = true;
  const admin0 = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(admin0.code, 200);
  assert.equal(admin0.body.tally.total, 16);
  assert.equal(admin0.body.tally.pendingChoice, 16);
  assert.equal(admin0.body.tally.byCategory.solo_rank1.total, 1);
  assert.equal(admin0.body.tally.byCategory.solo_kill1.total, 1);
  assert.equal(admin0.body.tally.byCategory.killrace9_rank1.total, 4);
  assert.equal(ops.size, 0);

  // 2) 민준07 로그인 → 본인(r1-1) + 지인 수인(r1-2)·세종(r1-3) 총 3슬롯 조회 및 선택
  curOwner = false;
  const minjunMe = await call("GET /api/gdcup/gifts/me");
  assert.equal(minjunMe.code, 200);
  assert.deepEqual(minjunMe.body.choices.slots.map((s) => s.slotId), ["r1-1", "r1-2", "r1-3"]);
  assert.equal(minjunMe.body.choices.slots[0].proxyChoice, false);
  assert.equal(minjunMe.body.choices.slots[1].proxyChoice, true);
  assert.equal(minjunMe.body.choices.slots[2].proxyChoice, true);

  const p1 = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "r1-1" });
  const p2 = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "boneless" }, { slotId: "r1-2" });
  assert.equal(p1.code, 200);
  assert.equal(p2.code, 200);
  assert.equal(p1.body.slot.choiceBy, "recipient");
  assert.equal(p2.body.slot.choiceBy, "proxy");

  // 지인 대리선택 시 민준07의 accountId가 지인 슬롯(r1-2)에 덮어써지지 않아야 함!
  const storedAfterMinjun = ops.get(G.gcupOpsKey("2026-12-20"));
  assert.equal(storedAfterMinjun.slots.length, 16);
  assert.equal(storedAfterMinjun.slots.find((s) => s.slotId === "r1-1").accountId, minjunAcc);
  assert.equal(storedAfterMinjun.slots.find((s) => s.slotId === "r1-2").accountId, null);

  // 3) killrace_members 미연결이지만 clan_registry(siteIgn)로 매칭된 테리(TERY_-) & 윤표(GmI_yoonpyo) → 각각 즉시 선택 가능!
  curPerson = { linked: false, verified: false, siteIgn: "TERY_-", siteAccountId: null };
  const terryMe = await call("GET /api/gdcup/gifts/me");
  assert.equal(terryMe.code, 200);
  assert.equal(terryMe.body.ign, "TERY_-");
  assert.deepEqual(terryMe.body.choices.slots.map((s) => s.slotId), ["s1-1"]);
  const pTerry = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "boneless" }, { slotId: "s1-1" });
  assert.equal(pTerry.code, 200);
  assert.equal(pTerry.body.slot.choice, "boneless");

  curPerson = { linked: false, verified: false, siteIgn: "GmI_yoonpyo", siteAccountId: null };
  const yoonpyoMe = await call("GET /api/gdcup/gifts/me");
  assert.equal(yoonpyoMe.code, 200);
  assert.equal(yoonpyoMe.body.ign, "GmI_yoonpyo");
  assert.deepEqual(yoonpyoMe.body.choices.slots.map((s) => s.slotId), ["sk-1"]);
  const pYoonpyo = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "sk-1" });
  assert.equal(pYoonpyo.code, 200);
  assert.equal(pYoonpyo.body.slot.choice, "bone");
  // 남의 슬롯(r1-1)은 여전히 403 차단
  assert.equal((await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "r1-1" })).code, 403);

  // 4) 오너가 추가 슬롯을 넣어도 기존 16명 선택·데이터 유지 + 중복 없음
  curOwner = true;
  const added = await call("POST /api/killrace/gifts/admin/gcup", { action: "add_slot", category: "viewer", viewerName: "특별이벤트시청자", note: "테스트 추가" });
  assert.equal(added.code, 200);
  assert.equal(added.body.tally.total, 17);
  assert.equal(added.body.tally.bone, 2);
  assert.equal(added.body.tally.boneless, 2);

  // 5) 오너가 기존 슬롯을 취소해도 다시 로드 시 시드가 부활시키지 않음(멱등성)
  const cancelled = await call("POST /api/killrace/gifts/admin/gcup", { action: "cancel_slot", slotId: "r4-1", reason: "테스트 취소" });
  assert.equal(cancelled.code, 200);
  const adminAfterCancel = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(adminAfterCancel.body.tally.total, 16);
  assert.equal(adminAfterCancel.body.tally.cancelled, 1);

  // 6) 이미 기존 커스텀 ops_state 레코드가 있는 캠페인은 시드가 절대 덮어쓰지 않음
  ops.set(G.gcupOpsKey("2026-12-20"), {
    id: "2026-12-20",
    title: "오너 기존 데이터",
    slots: [{ slotId: "custom-1", category: "rank1", slotOrder: 1, funding: "clan", recipientType: "clan", ign: "CustomUser", choice: "bone", status: "active" }],
  });
  const adminPreserved = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(adminPreserved.body.tally.total, 1);
  assert.equal(adminPreserved.body.slots[0].slotId, "custom-1");
});

test("Item #623: 기존 11명 ops_state(선택·지급·취소 포함)에 윤표(sk-1)만 비파괴·멱등 보강(additive merge)", async () => {
  const ops = new Map();
  const minjunAcc = "account." + "1".repeat(32);
  const yoonpyoAcc = "account." + "9".repeat(32);
  // PR #830 시점에 이미 저장된 11명 시드 상태 재현 (기존 선택 · 지급 · 취소 상태 포함!)
  const v1Slots = G.materializeSeedSlots(G.GCUP_2026_12_20_CONFIRMED_12.slice(0, 11), "2026-12-20T14:35:00.000Z");
  v1Slots[0] = { ...v1Slots[0], accountId: minjunAcc, accountResolved: true, choice: "bone", choiceAt: "2026-12-20T14:40:00.000Z", choiceBy: "recipient" };
  v1Slots[1] = { ...v1Slots[1], choice: "boneless", choiceAt: "2026-12-20T14:41:00.000Z", choiceBy: "proxy" };
  v1Slots[3] = { ...v1Slots[3], choice: "bone", choiceAt: "2026-12-20T14:42:00.000Z", choiceBy: "recipient", giftId: 501, dispatchedAt: "2026-12-20T14:45:00.000Z" };
  v1Slots[9] = { ...v1Slots[9], status: "cancelled", cancelReason: "기존 취소 테스트", cancelledAt: "2026-12-20T14:46:00.000Z" };
  v1Slots[10] = { ...v1Slots[10], choice: "boneless", choiceAt: "2026-12-20T14:47:00.000Z", choiceBy: "recipient" };

  ops.set(G.gcupOpsKey("2026-12-20"), {
    id: "2026-12-20",
    title: "12/20 G드컵 BBQ 황금올리브 지급 (확정 11명 + 추가 예정)",
    eventId: null,
    seedApplied: "2026-12-20-confirmed-11-v1",
    slots: v1Slots,
    createdAt: "2026-12-20T14:40:00.000Z",
    updatedAt: "2026-12-20T14:47:00.000Z",
  });

  let curPerson = { linked: true, platform: "steam", accountId: yoonpyoAcc, ign: "GmI_yoonpyo", verified: true };
  let curOwner = true;
  const sb = {
    sbSelect: async (t, q) => {
      if (t === "ops_state") {
        const m = q.match(/key=eq\.([^&]+)/);
        const key = m ? decodeURIComponent(m[1]) : null;
        return ops.has(key) ? [{ value: structuredClone(ops.get(key)) }] : [];
      }
      if (t === "killrace_gift_box") return [{ id: 501, state: "registered", opened_at: null, received_at: null }];
      return [];
    },
    sbInsert: async (t, r) => ({ id: 1, ...r }),
    sbPatch: async (t, f, r) => [r],
    sbUpsert: async (t, r) => {
      if (t === "ops_state") ops.set(r.key, structuredClone(r.value));
      return r;
    },
  };
  const api = G.createGift({
    ...sb,
    defaultSeeds: G.GCUP_CONFIRMED_SEEDS,
    isOwner: () => curOwner,
    personFromKillrace: async () => curPerson,
    personFromPortal: async () => curPerson,
    personFromSite: async () => curPerson,
    log: { log() {}, warn() {} },
  });
  const routes = {};
  api.mount({
    get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); },
    post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); },
  });
  const call = async (key, body = {}, params = {}, query = {}) => {
    let out;
    await routes[key]({ body, params, query, headers: {} }, {
      status(c) { this.c = c; return this; },
      json(b) { out = { code: this.c || 200, body: b }; return this; },
    });
    return out;
  };

  // 1) 오너 대시보드 조회: 기존 11명 선택/지급/취소는 그대로 보존 + 누락된 윤표(sk-1) + 9회 킬내기 4명(kr9-1~4) 5건 비파괴 보강
  const admin1 = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(admin1.code, 200);
  assert.equal(admin1.body.slots.length, 16);
  assert.equal(admin1.body.campaign.title, "12/20 G드컵(12명) + 12/10 9회 킬내기(4명) BBQ 황금올리브 지급 (총 16마리)");
  assert.equal(admin1.body.tally.total, 15);      // 16슬롯 중 r4-1(선우) 취소 상태 유지 → 활성 15건
  assert.equal(admin1.body.tally.cancelled, 1);
  assert.equal(admin1.body.tally.bone, 2);        // r1-1(민준07) + r1-4(쉘터)
  assert.equal(admin1.body.tally.boneless, 2);    // r1-2(수인) + s1-1(테리)
  assert.equal(admin1.body.tally.delivered, 1);   // r1-4(쉘터 giftId 501)
  assert.equal(admin1.body.tally.byCategory.solo_kill1.total, 1);
  assert.equal(admin1.body.tally.byCategory.killrace9_rank1.total, 4);
  const skSlot = admin1.body.slots.find((s) => s.slotId === "sk-1");
  assert.equal(skSlot.ign, "GmI_yoonpyo");
  assert.equal(skSlot.note, "윤표");
  assert.equal(skSlot.choice, null);

  // 2) 윤표 로그인 → sk-1 조회 및 순살 선택 → ops_state에 v3(16슬롯) 안전 저장, 기존 11명 100% 보존
  curOwner = false;
  const meY = await call("GET /api/gdcup/gifts/me");
  assert.equal(meY.code, 200);
  assert.deepEqual(meY.body.choices.slots.map((s) => s.slotId), ["sk-1"]);

  const pickY = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "boneless" }, { slotId: "sk-1" });
  assert.equal(pickY.code, 200);
  assert.equal(pickY.body.slot.choice, "boneless");

  const saved = ops.get(G.gcupOpsKey("2026-12-20"));
  assert.equal(saved.seedApplied, G.GCUP_2026_12_20_SEED_VERSION);
  assert.equal(saved.slots.length, 16);
  assert.equal(saved.slots.find((s) => s.slotId === "r1-1").choice, "bone");
  assert.equal(saved.slots.find((s) => s.slotId === "r1-1").accountId, minjunAcc);
  assert.equal(saved.slots.find((s) => s.slotId === "r1-2").choice, "boneless");
  assert.equal(saved.slots.find((s) => s.slotId === "r1-4").giftId, 501);
  assert.equal(saved.slots.find((s) => s.slotId === "r4-1").status, "cancelled");
  assert.equal(saved.slots.find((s) => s.slotId === "s1-1").choice, "boneless");
  assert.equal(saved.slots.find((s) => s.slotId === "sk-1").choice, "boneless");
  assert.equal(saved.slots.find((s) => s.slotId === "sk-1").accountId, yoonpyoAcc);

  // 3) 멱등성: 윤표 슬롯을 취소한 뒤 다시 로드해도 절대 중복 생성·부활하지 않음
  curOwner = true;
  assert.equal((await call("POST /api/killrace/gifts/admin/gcup", { action: "cancel_slot", slotId: "sk-1", reason: "멱등 확인" })).code, 200);
  const admin2 = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(admin2.body.slots.length, 16);
  assert.equal(admin2.body.slots.filter((s) => s.slotId === "sk-1").length, 1);
  assert.equal(admin2.body.slots.find((s) => s.slotId === "sk-1").state, "cancelled");

  // 4) 순수 mergeSeedSlots 엣지 케이스: 이미 수동 등록된 윤표(sk-9)가 있으면 윤표는 중복 추가 안 함(9회 킬내기 4건만 보강) + manual_replace는 머지 안 함
  const withManualYoonpyo = {
    id: "2026-12-20",
    title: "오너 커스텀 제목",
    seedApplied: "2026-12-20-confirmed-11-v1",
    slots: [
      ...v1Slots,
      { slotId: "sk-9", category: "solo_kill1", slotOrder: 1, ign: "gmi_yoonpyo", choice: "bone", status: "active" },
    ],
  };
  const m1 = G.mergeSeedSlots(withManualYoonpyo, G.GCUP_CONFIRMED_SEEDS["2026-12-20"]);
  assert.equal(m1.added, 4);
  assert.equal(m1.campaign.slots.length, 16);
  assert.equal(m1.campaign.title, "오너 커스텀 제목"); // 커스텀 제목 보존
  assert.equal(m1.campaign.slots.find((s) => s.slotId === "sk-9").choice, "bone");
  assert.equal(m1.campaign.slots.some((s) => s.slotId === "sk-1"), false);

  const manualReplaced = { id: "2026-12-20", seedApplied: "manual_replace", slots: [{ slotId: "r1-1", category: "rank1", ign: "OnlyOne", status: "active" }] };
  const m2 = G.mergeSeedSlots(manualReplaced, G.GCUP_CONFIRMED_SEEDS["2026-12-20"]);
  assert.equal(m2.upgraded, false);
  assert.equal(m2.added, 0);
  assert.equal(m2.campaign.slots.length, 1);

  // 5) seedApplied가 없더라도 seeded:true 표시된 기존 11명 저장본은 누락 5건(윤표 + 9회 킬내기 4명)만 안전 보강
  const legacyNoVersion = { id: "2026-12-20", slots: v1Slots };
  const m3 = G.mergeSeedSlots(legacyNoVersion, G.GCUP_CONFIRMED_SEEDS["2026-12-20"]);
  assert.equal(m3.upgraded, true);
  assert.equal(m3.added, 5);
  assert.equal(m3.campaign.slots.length, 16);
  assert.equal(m3.campaign.slots.find((s) => s.slotId === "sk-1").ign, "GmI_yoonpyo");
  assert.deepEqual(m3.campaign.slots.slice(-4).map((s) => s.slotId), ["kr9-1", "kr9-2", "kr9-3", "kr9-4"]);
});

test("Item #648: v2(12명 · 기존 5명 선택 보존) → v3(16명) 비파괴 머지 · 현성 2슬롯(r3-1 + kr9-1) 독립 선택/지급 · 라라/살구/민이 개별 선택", async () => {
  const ops = new Map();
  const gifts = [];
  let seq = 800;
  const hyunAcc = "account." + "2".repeat(32);
  const laraAcc = "account." + "3".repeat(32);
  const salguAcc = "account." + "4".repeat(32);
  const mineAcc = "account." + "5".repeat(32);
  const dobalAcc = "account." + "6".repeat(32);
  const sorryAcc = "account." + "7".repeat(32);

  // 라이브 실운영 상태 그대로 재현: 12명 시드(v2) + 이미 선택된 5명(bone=3, boneless=2) 타임스탬프 포함
  const v2Slots = G.materializeSeedSlots(G.GCUP_2026_12_20_CONFIRMED_12, "2026-12-20T15:04:00.000Z");
  const patchSlot = (id, extra) => {
    const idx = v2Slots.findIndex((s) => s.slotId === id);
    v2Slots[idx] = { ...v2Slots[idx], ...extra };
  };
  patchSlot("r2-1", { accountId: dobalAcc, accountResolved: true, choice: "boneless", choiceAt: "2026-12-21T01:00:00.000Z", choiceBy: "recipient" }); // Dobal04
  patchSlot("r2-2", { accountId: sorryAcc, accountResolved: true, choice: "bone", choiceAt: "2026-12-21T01:05:00.000Z", choiceBy: "recipient" });     // Sorry_1vs4
  patchSlot("r3-2", { choice: "bone", choiceAt: "2026-12-21T01:10:00.000Z", choiceBy: "recipient" });                                                    // OPPA_Hi_OwO
  patchSlot("s1-1", { choice: "bone", choiceAt: "2026-12-21T01:15:00.000Z", choiceBy: "recipient" });                                                    // TERY_-
  patchSlot("sk-1", { choice: "boneless", choiceAt: "2026-12-21T01:20:00.000Z", choiceBy: "recipient" });                                                // GmI_yoonpyo

  ops.set(G.gcupOpsKey("2026-12-20"), {
    id: "2026-12-20",
    title: "12/20 G드컵 BBQ 황금올리브 지급 (최종 확정 12명)",
    eventId: null,
    seedApplied: "2026-12-20-confirmed-12-v2",
    slots: v2Slots,
    createdAt: "2026-12-20T15:04:00.000Z",
    updatedAt: "2026-12-21T01:20:00.000Z",
  });

  const members = [
    { discord_id: "dH", platform: "steam", account_id: hyunAcc, ign: "GmI_Hyun" },
    { discord_id: "dL", platform: "steam", account_id: laraAcc, ign: "GmI_Lara" },
    { discord_id: "dS", platform: "steam", account_id: salguAcc, ign: "GmI_salgu2" },
    { discord_id: "dM", platform: "steam", account_id: mineAcc, ign: "GmI_MINE" },
  ];
  let curPerson = { linked: true, platform: "steam", accountId: hyunAcc, ign: "GmI_Hyun", verified: true };
  let curOwner = true;
  let upsertCount = 0;

  const sb = {
    sbSelect: async (t, q) => {
      if (t === "ops_state") {
        const m = q.match(/key=eq\.([^&]+)/);
        const key = m ? decodeURIComponent(m[1]) : null;
        return ops.has(key) ? [{ value: structuredClone(ops.get(key)) }] : [];
      }
      if (t === "killrace_gift_box") {
        const mIn = q.match(/id=in\.\(([^)]+)\)/);
        if (mIn) {
          const set = new Set(mIn[1].split(",").map(Number));
          return gifts.filter((g) => set.has(g.id)).map((g) => ({ ...g }));
        }
        return gifts.map((g) => ({ ...g }));
      }
      if (t === "killrace_members") {
        const mAcc = q.match(/account_id=eq\.([^&]+)/);
        if (mAcc) return members.filter((m) => m.account_id === decodeURIComponent(mAcc[1]));
        const mIgn = q.match(/ign=ilike\.([^&]+)/);
        if (mIgn) {
          const target = decodeURIComponent(mIgn[1]).replace(/\\/g, "").toLowerCase();
          return members.filter((m) => m.ign.toLowerCase() === target);
        }
        return members;
      }
      if (t === "event_match_players") return members.map((m) => ({ account_id: m.account_id, ign: m.ign }));
      return [];
    },
    sbInsert: async (t, r) => {
      if (t === "killrace_gift_box") {
        const row = { id: ++seq, state: "registered", created_at: "2026-12-21T15:00:00.000Z", opened_at: null, received_at: null, purged_at: null, ...r };
        gifts.push(row);
        return { ...row };
      }
      return { id: ++seq, ...r };
    },
    sbPatch: async (t, f, r) => [r],
    sbUpsert: async (t, r) => {
      if (t === "ops_state") {
        upsertCount += 1;
        ops.set(r.key, structuredClone(r.value));
      }
      return r;
    },
  };
  const api = G.createGift({
    ...sb,
    defaultSeeds: G.GCUP_CONFIRMED_SEEDS,
    isOwner: () => curOwner,
    personFromKillrace: async () => curPerson,
    personFromPortal: async () => curPerson,
    personFromSite: async () => curPerson,
    notifyUser: async () => true,
    log: { log() {}, warn() {} },
  });
  const routes = {};
  api.mount({
    get: (p, ...h) => { routes[`GET ${p}`] = h.at(-1); },
    post: (p, ...h) => { routes[`POST ${p}`] = h.at(-1); },
  });
  const call = async (key, body = {}, params = {}, query = {}) => {
    let out;
    await routes[key]({ body, params, query, headers: {} }, {
      status(c) { this.c = c; return this; },
      json(b) { out = { code: this.c || 200, body: b }; return this; },
    });
    return out;
  };

  // 1) 읽기 전용 오너 조회: DB 쓰기 0건 · 16슬롯(12+4) 노출 · 기존 5명(bone=3, boneless=2) 100% 보존
  const admin0 = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(admin0.code, 200);
  assert.equal(upsertCount, 0);
  assert.equal(admin0.body.slots.length, 16);
  assert.equal(admin0.body.tally.total, 16);
  assert.equal(admin0.body.tally.bone, 3);
  assert.equal(admin0.body.tally.boneless, 2);
  assert.equal(admin0.body.tally.pendingChoice, 11);
  assert.equal(admin0.body.tally.byCategory.killrace9_rank1.total, 4);
  const byId0 = Object.fromEntries(admin0.body.slots.map((s) => [s.slotId, s]));
  assert.deepEqual(
    [
      [byId0["r2-1"].ign, byId0["r2-1"].choice, byId0["r2-1"].choiceAt],
      [byId0["r2-2"].ign, byId0["r2-2"].choice, byId0["r2-2"].choiceAt],
      [byId0["r3-2"].ign, byId0["r3-2"].choice, byId0["r3-2"].choiceAt],
      [byId0["s1-1"].ign, byId0["s1-1"].choice, byId0["s1-1"].choiceAt],
      [byId0["sk-1"].ign, byId0["sk-1"].choice, byId0["sk-1"].choiceAt],
    ],
    [
      ["Dobal04", "boneless", "2026-12-21T01:00:00.000Z"],
      ["Sorry_1vs4", "bone", "2026-12-21T01:05:00.000Z"],
      ["OPPA_Hi_OwO", "bone", "2026-12-21T01:10:00.000Z"],
      ["TERY_-", "bone", "2026-12-21T01:15:00.000Z"],
      ["GmI_yoonpyo", "boneless", "2026-12-21T01:20:00.000Z"],
    ]
  );

  // 2) 중복 당첨자 현성(GmI_Hyun) 로그인 → 12/20 3등(r3-1) + 12/10 9회 킬내기 1등(kr9-1) 총 2개 슬롯 모두 조회!
  curOwner = false;
  const hyunMe = await call("GET /api/gdcup/gifts/me");
  assert.equal(hyunMe.code, 200);
  assert.deepEqual(hyunMe.body.choices.slots.map((s) => s.slotId), ["r3-1", "kr9-1"]);
  assert.equal(hyunMe.body.choices.slots[0].category, "rank3");
  assert.equal(hyunMe.body.choices.slots[1].category, "killrace9_rank1");

  // 현성 r3-1 → bone 선택 (kr9-1은 미선택 유지!)
  const pHyun1 = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "r3-1" });
  assert.equal(pHyun1.code, 200);
  assert.equal(pHyun1.body.slot.choice, "bone");
  const hyunAfter1 = await call("GET /api/gdcup/gifts/me");
  assert.deepEqual(hyunAfter1.body.choices.slots.map((s) => [s.slotId, s.choice]), [["r3-1", "bone"], ["kr9-1", null]]);

  // 현성 kr9-1 → boneless 선택 (r3-1은 bone 그대로 유지!)
  const pHyun2 = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "boneless" }, { slotId: "kr9-1" });
  assert.equal(pHyun2.code, 200);
  assert.equal(pHyun2.body.slot.choice, "boneless");
  const hyunAfter2 = await call("GET /api/gdcup/gifts/me");
  assert.deepEqual(hyunAfter2.body.choices.slots.map((s) => [s.slotId, s.choice]), [["r3-1", "bone"], ["kr9-1", "boneless"]]);

  // 현성 r3-1 지급 후 r3-1만 잠금(409 choice_locked), kr9-1은 여전히 독립 수정 가능!
  curOwner = true;
  const dispR3 = await call("POST /api/killrace/gifts/admin/gcup", { action: "dispatch", slotId: "r3-1", expiresOn: "2099-12-31", code: "HYUN-GCUP-1" });
  assert.equal(dispR3.code, 200);
  assert.equal(gifts[0].event_id, null);

  curOwner = false;
  assert.equal((await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "boneless" }, { slotId: "r3-1" })).body.error.code, "choice_locked");
  const pHyunEditKr9 = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "kr9-1" });
  assert.equal(pHyunEditKr9.code, 200);
  assert.equal(pHyunEditKr9.body.slot.choice, "bone");

  // 오너가 현성 kr9-1 지급 시 event_id=10 및 사유 정확 기록
  curOwner = true;
  const dispKr9 = await call("POST /api/killrace/gifts/admin/gcup", { action: "dispatch", slotId: "kr9-1", expiresOn: "2099-12-31", code: "HYUN-KR9-2" });
  assert.equal(dispKr9.code, 200);
  assert.equal(gifts[1].event_id, 10);
  assert.equal(gifts[1].reason, "12/10 9회 킬내기 1등 (현성팀 1번)");
  assert.equal(gifts[1].funding, "owner");

  // 3) 라라(kr9-2 · siteIgn) · 살구(kr9-3 · 본계 GmI_salgu2 및 대회계정 GmI_salgu22 모두 매칭) · 민이(kr9-4) 각각 본인 1슬롯만 조회·선택, 남의 슬롯 403 차단
  curOwner = false;
  for (const [person, expectedId, pick] of [
    [{ linked: false, verified: false, siteIgn: "GmI_Lara", siteAccountId: laraAcc }, "kr9-2", "boneless"],
    [{ linked: true, platform: "steam", accountId: salguAcc, ign: "GmI_salgu2", verified: true }, "kr9-3", "bone"],
    [{ linked: false, verified: false, siteIgn: "GmI_salgu22", siteAccountId: null }, "kr9-3", "boneless"],
    [{ linked: true, platform: "steam", accountId: mineAcc, ign: "GmI_MINE", verified: true }, "kr9-4", "boneless"],
  ]) {
    curPerson = person;
    const me = await call("GET /api/gdcup/gifts/me");
    assert.equal(me.code, 200);
    assert.deepEqual(me.body.choices.slots.map((s) => s.slotId), [expectedId]);
    const picked = await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: pick }, { slotId: expectedId });
    assert.equal(picked.code, 200);
    assert.equal(picked.body.slot.choice, pick);
    assert.equal((await call("POST /api/gdcup/gifts/me/choices/:slotId", { choice: "bone" }, { slotId: "r3-1" })).code, 403);
  }

  // 4) 최종 ops_state 검증: 기존 5명 선택·타임스탬프·accountId 1도 훼손 없이 100% 보존 + 신규 4명 + 현성 r3-1 반영
  const finalSaved = ops.get(G.gcupOpsKey("2026-12-20"));
  assert.equal(finalSaved.seedApplied, "2026-12-20-confirmed-16-v4");
  assert.equal(finalSaved.slots.length, 16);
  const fById = Object.fromEntries(finalSaved.slots.map((s) => [s.slotId, s]));
  assert.deepEqual(
    [
      [fById["r2-1"].choice, fById["r2-1"].choiceAt, fById["r2-1"].accountId],
      [fById["r2-2"].choice, fById["r2-2"].choiceAt, fById["r2-2"].accountId],
      [fById["r3-2"].choice, fById["r3-2"].choiceAt],
      [fById["s1-1"].choice, fById["s1-1"].choiceAt],
      [fById["sk-1"].choice, fById["sk-1"].choiceAt],
    ],
    [
      ["boneless", "2026-12-21T01:00:00.000Z", dobalAcc],
      ["bone", "2026-12-21T01:05:00.000Z", sorryAcc],
      ["bone", "2026-12-21T01:10:00.000Z"],
      ["bone", "2026-12-21T01:15:00.000Z"],
      ["boneless", "2026-12-21T01:20:00.000Z"],
    ]
  );
  assert.deepEqual(
    [fById["r3-1"].choice, fById["kr9-1"].choice, fById["kr9-2"].choice, fById["kr9-3"].choice, fById["kr9-4"].choice],
    ["bone", "bone", "boneless", "boneless", "boneless"]
  );

  // 5) v3(GmI_salgu22) → v4(GmI_salgu2 + altIgns) 비파괴 업그레이드 시 기존 선택 보존 검증
  const v3Campaign = {
    id: "2026-12-20",
    seedApplied: "2026-12-20-confirmed-16-v3",
    slots: [
      ...v2Slots,
      { slotId: "kr9-1", category: "killrace9_rank1", slotOrder: 1, ign: "GmI_Hyun", choice: null, status: "active" },
      { slotId: "kr9-2", category: "killrace9_rank1", slotOrder: 2, ign: "GmI_Lara", choice: null, status: "active" },
      { slotId: "kr9-3", category: "killrace9_rank1", slotOrder: 3, ign: "GmI_salgu22", choice: "bone", choiceAt: "2026-12-21T15:05:00.000Z", status: "active" },
      { slotId: "kr9-4", category: "killrace9_rank1", slotOrder: 4, ign: "GmI_MINE", choice: null, status: "active" },
    ],
  };
  const v4Merged = G.mergeSeedSlots(v3Campaign, G.GCUP_CONFIRMED_SEEDS["2026-12-20"]);
  assert.equal(v4Merged.added, 0);
  assert.equal(v4Merged.campaign.slots.length, 16);
  const kr93Up = v4Merged.campaign.slots.find((s) => s.slotId === "kr9-3");
  assert.equal(kr93Up.ign, "GmI_salgu2");
  assert.deepEqual(kr93Up.altIgns, ["GmI_salgu22"]);
  assert.equal(kr93Up.choice, "bone");
  assert.equal(kr93Up.choiceAt, "2026-12-21T15:05:00.000Z");

  // 6) 멱등성: 이미 v4 저장 후 kr9-4 취소해도 재조회 시 부활하지 않음
  curOwner = true;
  assert.equal((await call("POST /api/killrace/gifts/admin/gcup", { action: "cancel_slot", slotId: "kr9-4", reason: "멱등 검증" })).code, 200);
  const adminAfter = await call("GET /api/killrace/gifts/admin/gcup");
  assert.equal(adminAfter.body.slots.length, 16);
  assert.equal(adminAfter.body.slots.filter((s) => s.slotId === "kr9-4").length, 1);
  assert.equal(adminAfter.body.slots.find((s) => s.slotId === "kr9-4").state, "cancelled");
});
