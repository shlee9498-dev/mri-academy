"use strict";
// node --test scripts/level-test-intake.test.cjs — 레벨 테스트 신청 v2(계약 §9.64) · 가짜 값
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../level-test-intake.cjs");

const NOW = Date.parse("2026-11-09T11:30:00Z");   // KST 11/9(월) 20:30
const body = (o = {}) => ({ discord: "gildong_01", phone: "", bestTier: "다이아", avgDamage: 350, damageBasis: "ranked",
  playSlots: ["mon:night", "sat:evening"], availWindows: [{ date: "2026-11-10", from: "20:00", to: "22:00" }, { date: "2026-11-12", from: "19:00", to: "21:00" }], ...o });

test("v2 판별 · 정상 저장 값 · 입금 대기 48시간", () => {
  assert.equal(L.isV2({}), false); assert.equal(L.isV2(body()), true);
  const r = L.parseV2(body(), NOW);
  assert.equal(r.ok, true);
  assert.equal(r.fields.intake_state, "awaiting_deposit");
  assert.equal(r.fields.deposit_due_at, "2026-11-11T11:30:00.000Z");
  assert.deepEqual(r.fields.avail_windows.map((w) => w.date), ["2026-11-10", "2026-11-12"]);
  assert.equal(r.fields.phone, null);
});

test("디스코드 아이디 필수(§9.66) · 휴대폰만으로는 안 됨 · 모양 검사", () => {
  assert.deepEqual(L.parseV2(body({ discord: "", phone: "" }), NOW), { error: "discord_required" });
  assert.deepEqual(L.parseV2(body({ discord: "  ", phone: "010-0000-0000" }), NOW), { error: "discord_required" });
  assert.deepEqual(L.parseV2(body({ discord: "010-0000-0000" }), NOW), { error: "invalid_discord" });
  assert.deepEqual(L.parseV2(body({ discord: "홍 길동" }), NOW), { error: "invalid_discord" });
  for (const ok of ["gildong_01", "@gildong.01", "Gildong#1234"]) assert.equal(L.parseV2(body({ discord: ok }), NOW).ok, true, ok);
  assert.equal(L.parseV2(body({ phone: "" }), NOW).ok, true, "휴대폰은 선택");
});

test("티어 · 딜 — 비워도 됨 · 딜엔 기준(경쟁전/일반) 필수", () => {
  assert.equal(L.parseV2(body({ bestTier: "", avgDamage: "", damageBasis: "" }), NOW).ok, true);
  assert.deepEqual(L.parseV2(body({ damageBasis: "" }), NOW), { error: "invalid_damage" });
  assert.deepEqual(L.parseV2(body({ avgDamage: 4000 }), NOW), { error: "invalid_damage" });
  assert.deepEqual(L.parseV2(body({ bestTier: "챌린저" }), NOW), { error: "invalid_tier" });
});

test("일정 — 날짜 · 시각만 · 7일 안 · 최소 2개 · 60분 이상 · 오늘 지난 시각 안 됨", () => {
  const w = (date, from, to) => ({ date, from, to });
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00")] }), NOW), { error: "invalid_avail" }, "1개");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-16", "20:00", "22:00")] }), NOW), { error: "invalid_avail" }, "7일 밖");
  assert.equal(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-15", "22:00", "23:30")] }), NOW).ok, true, "6일 뒤까지(일요일 22시부터는 된다)");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-15", "19:00", "21:00")] }), NOW), { error: "blocked_time" }, "일요일 18:30~22:00(§9.91.2)");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-11", "18:00", "19:00")] }), NOW), { error: "blocked_time" }, "수요일 18:30 걸침");
  assert.equal(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-11", "17:30", "18:30")] }), NOW).ok, true, "수요일 18:30 맞닿음 허용");
  assert.equal(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-11", "22:00", "23:30")] }), NOW).ok, true, "수요일 22시부터는 된다");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "22:00"), w("2026-11-15", "20:00", "22:00")] }), NOW), { error: "blocked_time" }, "일요일 20~22시 불가");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-09", "20:00", "22:00"), w("2026-11-10", "20:00", "22:00")] }), NOW), { error: "invalid_avail" }, "오늘 지난 시각");
  assert.equal(L.parseV2(body({ availWindows: [w("2026-11-09", "21:00", "22:30"), w("2026-11-10", "20:00", "22:00")] }), NOW).ok, true, "오늘 남은 시각");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "20:00", "20:30"), w("2026-11-11", "15:00", "17:00")] }), NOW), { error: "invalid_avail" }, "60분 미만");
  assert.deepEqual(L.parseV2(body({ availWindows: [w("2026-11-10", "저녁", ""), w("2026-11-11", "20:00", "22:00")] }), NOW), { error: "invalid_avail" }, "자유 글");
  assert.deepEqual(L.parseV2(body({ playSlots: [] }), NOW), { error: "invalid_play_slots" });
});

test("원장 DM 한 장 — 닉 · 일정 · 티어/딜 · 연락처 값 없음", () => {
  const r = { id: 41, game_nick: "Gildong_PUBG", platform: "steam", discord_handle: "gildong_01", phone: "010-0000-0000", best_tier: "다이아", avg_damage: 350, damage_basis: "ranked",
    play_slots: ["mon:night", "sat:night"], avail_windows: [{ date: "2026-11-10", from: "20:00", to: "22:00" }, { date: "2026-11-12", from: "19:00", to: "21:00" }], focus: "운영" };
  const t = L.confirmedLine(r);
  assert.match(t, /^✅ 레벨 테스트 신청 완료 · #41 · 입금 확인됨/);
  assert.match(t, /가능 일정 11\/10\(화\) 20:00~22:00 · 11\/12\(목\) 19:00~21:00/);
  assert.match(t, /티어 다이아 · 평균 딜 350\(경쟁전\)/);
  assert.match(t, /주로 하는 시간 월토 밤/);
  assert.ok(!t.includes("010"));
});

// 가짜 DB — 쓰는 조건을 그대로 거른다(이름은 전부 가짜). dmOk = DM 이 닿았나 · onSelect = 읽는 사이에 끼어들기
const HOUR = 3600_000;
function fake({ consults = [], cards = [], dmOk = () => true, onSelect = () => {}, at = NOW } = {}) {
  const db = { consults: consults.map((r) => ({ status: "pending", done_at: null, paid_status: "unpaid", intake_state: "awaiting_deposit", game_nick: `닉${r.id}`, platform: "steam", avail_windows: [], play_slots: [], ...r })), consult_cards: cards };
  const st = { at, dms: [], reads: [], patches: [] };
  const conds = (q) => q.split("&").filter((x) => !/^(select|order|limit)=/.test(x)).map((x) => { const i = x.indexOf("="); return [x.slice(0, i), decodeURIComponent(x.slice(i + 1))]; });
  const hit = (r, [k, c]) => {
    const v = r[k] ?? null, m = /^(eq|gt|lte|in|is|not\.is)\.(.*)$/.exec(c);
    if (!m) throw new Error("모르는 조건 " + k + "=" + c);
    if (m[1] === "is") return v === null; if (m[1] === "not.is") return v !== null;
    if (v === null) return false;
    if (m[1] === "in") return m[2].slice(1, -1).split(",").includes(String(v));
    const n = (x) => (/_at$/.test(k) ? Date.parse(x) : k === "id" || k === "consult_id" ? Number(x) : String(x));
    return m[1] === "eq" ? n(v) === n(m[2]) : m[1] === "gt" ? n(v) > n(m[2]) : n(v) <= n(m[2]);
  };
  const find = (t, q) => db[t].filter((r) => conds(q).every((c) => hit(r, c)));
  const deps = { now: () => st.at, log: { log() {}, error() {} }, ownerDiscordId: "o",
    sbSelect: async (t, q) => { st.reads.push([t, q]); onSelect(db, st, t, q); return find(t, q).sort((x, y) => x.id - y.id).slice(0, Number(/limit=(\d+)/.exec(q)[1])).map((r) => ({ ...r })); },
    sbInsert: async (t, r) => { if (db[t].some((x) => x.consult_id === r.consult_id)) { const e = new Error("dup"); e.status = 409; throw e; } db[t].push({ ...r }); return r; },
    sbPatch: async (t, q, body) => { if (st.failPatch && st.failPatch(body)) throw new Error("patch"); const got = find(t, q); st.patches.push([t, body]); for (const r of got) Object.assign(r, body); return got.map((r) => ({ ...r })); },
    dm: async (id, text) => { const ok = dmOk(); if (ok) st.dms.push(text); return ok; } };
  return { db, st, make: (ok) => L.createLevelTestIntake(ok ? { ...deps, dm: async (id, text) => { const r = await ok(); if (r) st.dms.push(text); return r; } } : deps) };
}
const due = (ms) => new Date(NOW + ms).toISOString();

test("tick — 입금 확인되면 신청 완료 + DM 한 번(이틀이 지났어도)", async () => {
  const h = fake({ consults: [{ id: 1, paid_status: "paid", deposit_due_at: due(HOUR) }, { id: 2, paid_status: "paid", deposit_due_at: due(-HOUR) }] });
  const t = h.make();
  assert.deepEqual(await t.tick(), { confirmed: 2, asked: 0 });
  assert.deepEqual(h.db.consults.map((r) => r.intake_state), ["confirmed", "confirmed"]);
  assert.equal(h.st.dms.length, 2); assert.ok(h.st.dms.every((x) => /입금 확인됨/.test(x)));
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 0 });
});

test("§9.64.9 이틀이 지난 미입금 신청 — 취소하지 않고 원장에게 한 번만 알린다(48시간 바로 앞 · 뒤)", async () => {
  const applied = NOW - L.DUE_MS;
  const h = fake({ consults: [{ id: 160, deposit_due_at: new Date(applied + L.DUE_MS).toISOString() }], at: NOW - 1 });
  const t = h.make(), before = JSON.stringify(h.db.consults);
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 0 }, "47시간 59분 59초");
  assert.equal(h.st.dms.length, 0);
  h.st.at = NOW;
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 1 }, "48시간");
  assert.match(h.st.dms[0], /^이틀이 지났는데 입금 확인이 안 됐어\. 통장을 확인해 줘\n· 신청 #160 · 닉 닉160 \(steam\) · 입금자 이름 끝 번호 60\n/);
  await t.tick(); h.st.at += 30 * 24 * HOUR; await t.tick();
  await h.make().tick();                                          // 서버를 다시 켜도
  await Promise.all([h.make().tick(), h.make().tick()]);          // 서버가 둘 떠 있어도
  assert.equal(h.st.dms.length, 1);
  assert.equal(JSON.stringify(h.db.consults), before, "신청 줄은 하나도 안 바뀐다");
});

test("§9.93 돈을 안 받기로 한 신청은 이틀이 지나도 통장을 묻지 않는다", async () => {
  const h = fake({ consults: [{ id: 6, charge_type: "free", deposit_due_at: due(-HOUR) }, { id: 7, deposit_due_at: due(-HOUR) }] });
  assert.deepEqual(await h.make().tick(), { confirmed: 0, asked: 1 });
  assert.match(h.st.dms[0], /#7 /); assert.doesNotMatch(h.st.dms[0], /#6 /);
});

test("§9.64.9 서버 둘이 같은 때 돌아도 DM 은 한 번", async () => {
  const h = fake({ consults: [{ id: 5, deposit_due_at: due(-HOUR) }] });
  await Promise.all([h.make().tick(), h.make().tick()]);
  assert.equal(h.st.dms.length, 1);
});

test("§9.64.9 DM 이 안 가면 보냈다고 적지 않고 다음에 다시 보낸다", async () => {
  let up = false;
  const h = fake({ consults: [{ id: 5, deposit_due_at: due(-HOUR) }], dmOk: () => up });
  const t = h.make();
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 0 });
  assert.equal(h.db.consult_cards[0].deposit_reminded_at, null);
  up = true;
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 1 });
  assert.equal(h.st.dms.length, 1); assert.ok(h.db.consult_cards[0].deposit_reminded_at);
  // 보내다 오류가 나도 같다
  const g = fake({ consults: [{ id: 6, deposit_due_at: due(-HOUR) }], dmOk: () => { throw new Error("x"); } });
  await g.make().tick(); assert.equal(g.db.consult_cards[0].deposit_reminded_at, null);
});

test("§9.64.9 보내는 중에 서버가 꺼지면 — 5분 뒤 다시 보낸다 · 보냄을 적은 뒤에는 다시 안 간다", async () => {
  const DEAD = () => new Promise(() => {}), MIN = 60_000;
  // ① 표시를 적은 뒤 DM 이 나가기 전에 꺼짐 = 끝나지 않는 DM
  const h = fake({ consults: [{ id: 5, deposit_due_at: due(-HOUR) }], dmOk: DEAD });
  h.make(DEAD).tick(); await new Promise((r) => setImmediate(r));
  assert.match(h.db.consult_cards[0].deposit_reminded_at, /^1976-/, "보내는 중");
  h.st.at += 4 * MIN; assert.deepEqual(await h.make(() => true).tick(), { confirmed: 0, asked: 0 }, "아직 보내는 중일 수 있다");
  h.st.at += 2 * MIN;
  const both = await Promise.all([h.make(() => true).tick(), h.make(() => true).tick()]);
  assert.equal(both[0].asked + both[1].asked, 1, "서버가 둘이어도 한쪽만 다시 잡는다");
  assert.equal(h.db.consult_cards[0].deposit_reminded_at, new Date(h.st.at).toISOString(), "보냄 = 보낸 시각");
  h.st.at += 90 * 24 * HOUR; assert.deepEqual(await h.make(() => true).tick(), { confirmed: 0, asked: 0 });
  assert.equal(h.st.dms.length, 1);
  // ② DM 이 실패했고 되돌리기도 실패 → 5분 뒤 다시
  const g = fake({ consults: [{ id: 6, deposit_due_at: due(-HOUR) }] });
  g.st.failPatch = (b) => b.deposit_reminded_at === null;
  await g.make(() => false).tick(); assert.match(g.db.consult_cards[0].deposit_reminded_at, /^1976-/);
  g.st.at += 6 * MIN; assert.equal((await g.make(() => true).tick()).asked, 1);
  // ③ DM 은 갔는데 「보냄」을 못 적음 → 같은 서버는 다시 보내지 않고 적기만 다시 한다
  const k = fake({ consults: [{ id: 7, deposit_due_at: due(-HOUR) }] }), t = k.make(() => true);
  k.st.failPatch = (b) => /^20/.test(String(b.deposit_reminded_at));
  await t.tick(); k.st.at += 10 * MIN; await t.tick();
  assert.match(k.db.consult_cards[0].deposit_reminded_at, /^1976-/);
  k.st.failPatch = null; k.st.at += 10 * MIN; await t.tick();
  assert.match(k.db.consult_cards[0].deposit_reminded_at, /^2026-/); assert.equal(k.st.dms.length, 1);
});

test("§9.64.9 그사이 입금이 확인됐으면 묻지 않는다 · 늦은 입금도 신청 완료가 된다", async () => {
  // 기한 지난 신청을 읽은 다음, 보내기 전에 입금이 확인됨
  const h = fake({ consults: [{ id: 5, deposit_due_at: due(-HOUR) }], onSelect: (db, st, t) => { if (t === "consult_cards") db.consults[0].paid_status = "paid"; } });
  const t = h.make();
  assert.deepEqual(await t.tick(), { confirmed: 0, asked: 0 });
  assert.deepEqual(await t.tick(), { confirmed: 1, asked: 0 });
  assert.equal(h.st.dms.length, 1); assert.match(h.st.dms[0], /입금 확인됨/);
  const g = fake({ consults: [{ id: 6, deposit_due_at: due(-HOUR) }] }), u = g.make();
  await u.tick(); g.db.consults[0].paid_status = "paid"; g.st.at += 5 * 24 * HOUR;
  assert.deepEqual(await u.tick(), { confirmed: 1, asked: 0 });
});

test("§9.64.9 50건 넘게 쌓여도 새 신청과 입금 확인이 밀리지 않는다 · 밀린 알림은 한 통으로 묶는다", async () => {
  const old = Array.from({ length: 130 }, (_, i) => ({ id: i + 1, deposit_due_at: due(-90 * 24 * HOUR) }));
  const told = old.map((r) => ({ consult_id: r.id, deposit_reminded_at: due(-80 * 24 * HOUR) }));
  const h = fake({ consults: [...old, { id: 131, deposit_due_at: due(-HOUR) }, { id: 132, paid_status: "paid", deposit_due_at: due(HOUR) }], cards: told });
  assert.deepEqual(await h.make().tick(), { confirmed: 1, asked: 1 });
  assert.ok(h.st.dms.some((x) => x.includes("신청 #131")));
  // 알린 적 없는 신청이 한꺼번에 있어도 DM 은 한 통(20건씩)
  const g = fake({ consults: Array.from({ length: 55 }, (_, i) => ({ id: i + 1, deposit_due_at: due(-HOUR) })) }), t = g.make();
  assert.deepEqual([(await t.tick()).asked, (await t.tick()).asked, (await t.tick()).asked, (await t.tick()).asked], [20, 20, 15, 0]);
  assert.equal(g.st.dms.length, 3); assert.match(g.st.dms[0], /안 된 신청이 20건 있어/); assert.ok(g.st.dms.every((x) => x.length < 2000));
  assert.equal(new Set(g.st.dms.flatMap((x) => x.match(/#\d+/g))).size, 55);
});

test("§9.64.9 묻지 않는 신청 — 상담을 마침 · 취소 · 노쇼 · 환불 · 이미 닫힌 옛 신청 · 기한 없음", async () => {
  const d = due(-HOUR);
  const h = fake({ consults: [{ id: 1, status: "done", deposit_due_at: d }, { id: 2, done_at: d, deposit_due_at: d }, { id: 3, status: "cancelled", deposit_due_at: d }, { id: 4, status: "noshow", deposit_due_at: d },
    { id: 5, paid_status: "refunded", deposit_due_at: d }, { id: 6, status: "cancelled", intake_state: "expired", deposit_due_at: d }, { id: 7, intake_state: null, deposit_due_at: d }, { id: 8, deposit_due_at: null }] });
  assert.deepEqual(await h.make().tick(), { confirmed: 0, asked: 0 });
  assert.deepEqual([h.st.dms.length, h.st.patches.length, h.db.consult_cards.length], [0, 0, 0]);
});

test("완료 화면 연락 길(§9.67) — 초대 링크 · 원장 디코 아이디", () => {
  assert.deepEqual(L.CONTACT, { discordInvite: "https://mriacademy.gg/discord", ownerDiscord: "e_muri" });
  assert.ok(Object.isFrozen(L.CONTACT));
});

test("30분 안 같은 사람 재신청 찾기(§9.66.5) — 닉 · 디코 대소문자 무시 · 다른 사람 · 정보 모자라면 없음", async () => {
  const seen = [];
  const rows = [{ id: 50, game_nick: "Other", discord_handle: "x" }, { id: 49, game_nick: "Gildong_PUBG", discord_handle: "@GilDong_01", depositor_name: "홍길동49" }];
  const sel = async (t, q) => { seen.push(q); return rows; };
  const hit = await L.findRecentDuplicate(sel, { nick: "gildong_pubg", platform: "steam", discord: "gildong_01", now: NOW });
  assert.equal(hit.id, 49);
  assert.match(seen[0], /intake_state=eq\.awaiting_deposit&paid_status=eq\.unpaid&platform=eq\.steam&created_at=gte\.2026-11-09T11%3A00%3A00\.000Z/);
  assert.equal(await L.findRecentDuplicate(sel, { nick: "nobody", platform: "steam", discord: "gildong_01", now: NOW }), null);
  assert.equal(await L.findRecentDuplicate(sel, { nick: "x", platform: "steam", discord: "", now: NOW }), null);
});
