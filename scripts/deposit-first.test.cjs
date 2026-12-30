"use strict";
// node --test scripts/deposit-first.test.cjs — 레벨 테스트 「입금 뒤 신청」(계약 trainer-portal-api §9.93)
//   픽스처는 전부 가짜다(「홍길동」 · 「가짜닉」 · 디코 「gildong_01」 · 연락처 모양 숫자).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const D = require("../deposit-first.cjs");
const LT = require("../level-test-intake.cjs");
const { createSiteIntake } = require("../site-intake.cjs");

const HOUR = 3600_000, OWNER = "900000000000000001";
const NOW = Date.parse("2027-01-05T05:00:00Z");                    // KST 1/5(화) 14시
const iso = (ms) => new Date(ms).toISOString();
const EMBED = { title: "📥 새 수강 신청 — 홍길동", color: 1, fields: [{ name: "플랫폼/닉", value: "steam / 가짜닉" }, { name: "📅 가능 일정(입금 대기)", value: "1/7(목) 20:00~22:00" }, { name: "📞 연락처", value: "010-0000-0000" }] };
const row = (o = {}) => ({ id: 501, kind: "consult", source: "site", status: "pending", done_at: null, paid_status: "unpaid", intake_state: "awaiting_deposit", registered_by: LT.HELD_BY,
  student_name: "홍길동", phone: "010-0000-0000", game_nick: "가짜닉", platform: "steam", discord_handle: "gildong_01", depositor_name: "홍길동01", created_at: iso(NOW - 3 * HOUR),
  avail_windows: [{ date: "2027-01-07", from: "20:00", to: "22:00" }], play_slots: [], focus: "운영", memo: null, best_tier: "다이아", tier_note: null, avg_damage: 300, damage_basis: "ranked", ...o });
const alertRow = (o = {}) => ({ id: 9001, amount: 20000, direction: "in", counterparty: "홍길동", occurred_at: iso(NOW - HOUR), match_status: "none", match_kind: null, match_ref: null, ...o });

// 가짜 DB — 쓰는 조건을 그대로 거른다. hook 으로 실패를 끼운다
function fake({ consults = [], alerts = [], on = true, list, at = NOW } = {}) {
  const db = { consults: consults.map((r) => ({ ...r })), consult_cards: [], bank_alerts: alerts.map((r) => ({ ...r })), ops_state: [] };
  const st = { at, dms: [], posts: [], logs: [], dmOk: true, postOk: true, hook: {} };
  const setKey = (key, value) => { const r = db.ops_state.find((x) => x.key === key); if (r) r.value = value; else db.ops_state.push({ key, value }); };
  if (on !== null) setKey(D.SWITCH_KEY, { on });
  if (list !== undefined) setKey(D.LIST_KEY, { on: list });
  const dec = decodeURIComponent;
  const conds = (q) => q.split("&").filter((x) => !/^(select|order|limit)=/.test(x)).map((x) => { const i = x.indexOf("="); return [x.slice(0, i), dec(x.slice(i + 1))]; });
  const val = (r, k) => { const m = /^(\w+)->>(\w+)$/.exec(k); return (m ? (r[m[1]] || {})[m[2]] : r[k]) ?? null; };
  const hit = (r, [k, c]) => {
    const v = val(r, k), m = /^(eq|neq|gt|gte|in|is)\.(.*)$/.exec(c);
    if (!m) throw new Error(`모르는 조건 ${k}=${c}`);
    if (m[1] === "is") return v === null;
    if (v === null) return false;                                 // SQL 과 같다 — 빈 값은 neq 에도 안 걸린다
    const n = (x) => (/_at$/.test(k) ? Date.parse(x) : /^(id|consult_id|match_ref)$/.test(k) ? Number(x) : String(x));
    if (m[1] === "in") return m[2].slice(1, -1).split(",").includes(String(v));
    return m[1] === "eq" ? n(v) === n(m[2]) : m[1] === "neq" ? n(v) !== n(m[2]) : m[1] === "gt" ? n(v) > n(m[2]) : n(v) >= n(m[2]);
  };
  const find = (t, q) => db[t].filter((r) => conds(q).every((c) => hit(r, c)));
  const deps = { now: () => st.at, log: { log: (x) => st.logs.push(x), error: (...x) => st.logs.push(x.join(" ")) }, ownerId: () => OWNER, fee: async () => 20000,
    sbSelect: async (t, q) => { if (st.hook.select) st.hook.select(t, q); const l = find(t, q).map((r) => ({ ...r })); if (/order=id\.desc/.test(q)) l.sort((a, b) => b.id - a.id); else l.sort((a, b) => a.id - b.id); const m = /limit=(\d+)/.exec(q); return m ? l.slice(0, Number(m[1])) : l; },
    sbInsert: async (t, r) => { const k = t === "ops_state" ? "key" : "consult_id"; if (db[t].some((x) => x[k] === r[k])) throw Object.assign(new Error("dup"), { status: 409 }); db[t].push({ ...r }); return r; },
    sbPatch: async (t, q, p) => { if (st.hook.patch) st.hook.patch(t, p); const l = find(t, q); for (const r of l) Object.assign(r, p); return l.map((r) => ({ ...r })); },
    stateGet: async (k) => { if (st.hook.get) st.hook.get(k); return db.ops_state.find((x) => x.key === k)?.value || null; },
    stateSet: async (k, v) => { if (st.hook.set) st.hook.set(k); setKey(k, v); },
    dm: async (to, msg) => { if (st.dmOk) st.dms.push({ to, text: typeof msg === "string" ? msg : msg.content, components: msg.components || [] }); return st.dmOk; },
    post: async (body) => { if (st.postOk === "throw") throw new Error("timeout"); if (st.postOk) st.posts.push(body); return st.postOk === true; } };
  const make = () => D.createDepositFirst(deps);
  return { db, st, deps, setKey, make, d: make() };
}
const cards = (h) => h.st.posts.filter((p) => p.embeds);
const one = (h, id = 501) => h.db.consults.find((r) => r.id === id);
const click = (h, customId, userId = OWNER) => h.d.onButton({ customId, userId });

// ═══ 스위치 · 범위 ═══
test("스위치 — 행이 없거나 못 읽거나 꺼져 있으면 옛 방식 · 켜져 있어도 「레벨 테스트」만", async () => {
  assert.equal(await fake({ on: null }).d.wants("레벨 테스트"), false);
  assert.equal(await fake({ on: false }).d.wants("레벨 테스트"), false);
  const bad = fake(); bad.st.hook.get = () => { throw new Error("db"); };
  assert.equal(await bad.d.wants("레벨 테스트"), false);
  const h = fake();
  assert.equal(await h.d.wants("레벨 테스트"), true);
  for (const t of ["주말 자유반", "주말 자유반 직강생가", "주말 자유반 체험", "통합반", "", null]) assert.equal(await h.d.wants(t), false, String(t));
});

test("신청 화면이 묻는 스위치 — 켜졌을 때만 true · 못 읽으면 false · 30초는 다시 읽지 않는다", async () => {
  const h = fake({ on: false });
  assert.equal(await h.d.isOpen(), false);
  h.setKey(D.SWITCH_KEY, { on: true }); assert.equal(await h.d.isOpen(), false);
  h.st.at += 30_000; assert.equal(await h.d.isOpen(), true);
  h.st.hook.get = () => { throw new Error("db"); };
  h.st.at += 30_000; assert.equal(await h.d.isOpen(), false);
});

// ═══ 입금 전 ═══
test("입금 전 — 몇 번을 돌아도 카드도 원장 글도 없다", async () => {
  const h = fake({ consults: [row()], list: false });
  await h.d.hold(501, EMBED);
  for (let i = 0; i < 3; i++) { await h.d.tick(); h.st.at += 60_000; }
  assert.deepEqual([h.st.posts.length, h.st.dms.length], [0, 0]);
  assert.equal(one(h).registered_by, LT.HELD_BY);
});
test("입금 전 — 사이트 신청 점검도 조용하다 · 서버에 들어와도 원장 줄은 없다(손님 DM 은 제 스위치대로)", async () => {
  const mk = (r, welcome) => {
    const h = fake({ consults: [{ linked_consult_id: null, scheduled_at: null, ...r }] }), sent = [];
    const sel = async (t, q) => (t === "consults" && /registered_by=is\.null/.test(q) ? h.db.consults.filter((x) => x.registered_by == null) : t === "consults" ? h.db.consults : t === "consult_cards" ? h.db.consult_cards : []);
    const s = createSiteIntake({ ...h.deps, sbSelect: sel, ownerDiscordId: OWNER, welcomeOn: () => welcome });
    return { h, s, sent, join: () => s.onMemberJoin({ username: "gildong_01", displayName: "가짜닉", send: async (t) => { sent.push(t); } }) };
  };
  const a = mk(row({ created_at: iso(NOW - HOUR) }), false);
  await a.s.tick();
  assert.equal((await a.join()).matched, true);
  assert.deepEqual([a.h.st.dms.length, a.sent.length], [0, 0]);
  const b = mk(row(), true); await b.join();
  assert.deepEqual([b.h.st.dms.length, b.sent.length], [0, 1], "손님 DM 스위치는 그대로");
  assert.ok(b.sent[0].includes("레벨 테스트는 입금이 확인되면 신청이 끝나요") && !b.sent[0].includes("신청 잘 받았어요"));
  assert.ok(b.sent[0].includes("■ 날짜는 입금이 확인된 뒤에 같이 잡아요\n") && !b.sent[0].includes("편한 시간대"));
  for (const o of [{ registered_by: null }, { paid_status: "paid" }]) {
    const p = mk(row(o), true); await p.join();
    assert.ok(p.sent[0].includes("레벨 테스트 신청 잘 받았어요") && p.sent[0].includes("■ 편한 시간대 2~3개를") && !p.sent[0].includes("입금이 확인"), "옛 방식이거나 입금이 확인됐으면 지금 글");
  }
  const c = mk(row({ registered_by: null }), false); await c.join();
  assert.equal(c.h.st.dms.length, 1, "옛 방식 신청은 종전대로 한 줄");
});

// ═══ 입금 뒤 ═══
test("입금 확인 — 카드 한 번 · 원장 DM 한 번 · 신청 완료 · 다시 돌아도 그대로 · 붙잡아 둔 값은 지운다", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
  await h.d.hold(501, EMBED);
  assert.equal((await h.d.tick()).done, 1);
  assert.equal(cards(h).length, 1); assert.equal(h.st.dms.length, 1);
  const f = cards(h)[0].embeds[0].fields;
  assert.deepEqual(f[0], { name: "입금 상태", value: "✅ 입금 확인 · 신청 #501", inline: false });
  assert.ok(f.some((x) => x.name === "📅 가능 일정") && !JSON.stringify(f).includes("입금 대기"));
  assert.match(h.st.dms[0].text, /^✅ 레벨 테스트 신청 완료 · #501 · 입금 확인됨/);
  assert.deepEqual([one(h).intake_state, one(h).registered_by, one(h).paid_status], ["confirmed", null, "paid"]);
  assert.ok(!JSON.stringify(h.db.ops_state).includes("010-0000"), "연락처를 남기지 않는다");
  await h.d.tick(); await h.make().tick();
  assert.deepEqual([cards(h).length, h.st.dms.length], [1, 1]);
});
test("서버가 둘이어도 한 번 · 자동 입금 완료(confirmed 로 먼저 바뀐 줄)도 카드가 나간다", async () => {
  const h = fake({ consults: [row({ paid_status: "paid", intake_state: "confirmed" })], list: false });
  await Promise.all([h.make().tick(), h.make().tick()]);
  await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length, one(h).registered_by], [1, 1, null]);
});
test("카드 보내기 실패 — 신청 완료로 두지 않고 다음 번에 다시 · 원장 DM 은 따로 한 번", async () => {
  for (const bad of [false, "throw"]) {
    const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
    h.st.postOk = bad;
    await h.d.tick(); await h.d.tick();
    assert.deepEqual([cards(h).length, h.st.dms.length, one(h).intake_state, one(h).registered_by], [0, 1, "awaiting_deposit", LT.HELD_BY]);
    h.st.postOk = true; await h.d.tick(); await h.d.tick();
    assert.deepEqual([cards(h).length, h.st.dms.length, one(h).intake_state, one(h).registered_by], [1, 1, "confirmed", null]);
  }
});
test("원장 DM 실패 — 카드는 다시 안 나가고 DM 만 다시", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
  h.st.dmOk = false; await h.d.tick(); await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length, one(h).registered_by], [1, 0, LT.HELD_BY]);
  h.st.dmOk = true; await h.d.tick(); await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length, one(h).registered_by], [1, 1, null]);
});
test("보냈는데 「보냄」을 못 적어도 같은 서버는 다시 보내지 않는다", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
  let n = 0;
  h.st.hook.patch = (t, p) => { if (t === "consult_cards" && p.intake_notified_at && Date.parse(p.intake_notified_at) > Date.parse("2000-01-01") && n++ === 0) throw new Error("db"); };
  await h.d.tick(); h.st.at += 10 * 60_000; await h.d.tick(); await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length, one(h).registered_by], [1, 1, null]);
});
test("보내는 중에 서버가 꺼졌으면 5분 뒤 다시", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
  h.db.consult_cards.push({ consult_id: 501, intake_notified_at: iso(NOW - LT.SENDING_BACK), confirmed_dm_at: null });
  await h.d.tick(); assert.equal(cards(h).length, 0);
  h.st.at += 6 * 60_000; await h.d.tick(); assert.equal(cards(h).length, 1);
});
test("붙잡아 둔 카드를 못 찾아도 신청 줄로 카드를 만든다 · 서버에 이미 들어온 분이면 한 줄", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], list: false });
  h.db.consult_cards.push({ consult_id: 501, welcome_dm_at: iso(NOW) });
  await h.d.tick();
  const t = JSON.stringify(cards(h)[0]);
  for (const w of ["홍길동", "steam / 가짜닉", "1/7(목) 20:00~22:00", "gildong_01", "✅ 입금 확인 · 신청 #501"]) assert.ok(t.includes(w), w);
  assert.match(h.st.dms[0].text, /이미 MRI 서버에 들어와 있어요$/);
});
test("취소된 신청은 돈이 들어와도 카드를 보내지 않는다", async () => {
  const h = fake({ consults: [row({ paid_status: "paid", status: "cancelled" })], list: false });
  await h.d.tick(); assert.deepEqual([h.st.posts.length, h.st.dms.length], [0, 0]);
});

// ═══ 옛 신청 · 되돌리기 ═══
test("켜기 전에 들어온 신청(표시 없음) — 이 모듈은 건드리지 않고 옛 점검이 끝낸다 · 새 신청은 옛 점검이 건너뛴다", async () => {
  const h = fake({ consults: [row({ id: 400, registered_by: null, paid_status: "paid" }), row({ paid_status: "paid" })], list: false });
  await LT.createLevelTestIntake({ ...h.deps, ownerDiscordId: OWNER, sbSelect: async (t, q) => (/paid_status=eq\.paid/.test(q) ? h.deps.sbSelect(t, q) : []) }).tick();
  assert.deepEqual([one(h, 400).intake_state, one(h).intake_state], ["confirmed", "awaiting_deposit"]);
  assert.equal(h.st.dms.length, 1); assert.match(h.st.dms[0].text, /#400/);
  await h.d.tick();
  assert.equal(cards(h).length, 1); assert.match(cards(h)[0].embeds[0].fields[0].value, /#501/);
});
test("스위치를 끄면 — 붙잡아 둔 입금 전 신청을 카드와 함께 옛 방식으로 돌려보낸다 · 한 번만 · 못 읽으면 가만히 둔다", async () => {
  const h = fake({ consults: [row()], list: false });
  await h.d.hold(501, EMBED);
  h.st.hook.get = (k) => { if (k === D.SWITCH_KEY) throw new Error("db"); };
  await h.d.tick(); assert.equal(h.st.posts.length, 0);
  h.st.hook = {}; h.setKey(D.SWITCH_KEY, { on: false });
  assert.equal((await h.d.tick()).back, 1); await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length], [1, 1]);
  assert.match(cards(h)[0].embeds[0].fields[0].value, /^입금 확인 전 · 신청 #501/);
  assert.deepEqual([one(h).registered_by, one(h).intake_state, one(h).paid_status], [null, "awaiting_deposit", "unpaid"]);
});
test("스위치를 꺼도 이미 입금된 새 신청은 끝까지 간다", async () => {
  const h = fake({ consults: [row({ paid_status: "paid" })], on: false });
  assert.equal((await h.d.tick()).done, 1); assert.equal(cards(h).length, 1);
});

// ═══ 저장 실패 ═══
test("저장 실패 — 오너에게 DM(실명 · 연락처 없음) · DM 도 안 되면 채널에 개인정보 없이", async () => {
  const h = fake();
  assert.equal(await h.d.saveFailed({ nick: "가짜닉", discord: "gildong_01", name: "홍길동", phone: "010-0000-0000" }), true);
  assert.match(h.st.dms[0].text, /저장하지 못했어 · 닉 가짜닉 · 디코 gildong_01/);
  assert.ok(!/홍길동|010-/.test(h.st.dms[0].text));
  h.st.dmOk = false; await h.d.saveFailed({ nick: "가짜닉", discord: "gildong_01" });
  assert.ok(h.st.posts[0].content && !/가짜닉|gildong/.test(h.st.posts[0].content));
});

// ═══ 단추 ═══
test("통장 글 — 레벨 테스트비와 같은 입금에만 기다리는 신청 단추 · 짝은 짓지 않는다", async () => {
  const h = fake({ consults: [row(), row({ id: 502, registered_by: null }), row({ id: 503, kind: "direct_lecture" }), row({ id: 504, status: "cancelled" }), row({ id: 505, paid_status: "paid" })], alerts: [alertRow()] });
  const m = await h.d.attach({ alert: alertRow(), text: "💰 짝 없는 입금", components: [] });
  assert.deepEqual(m.components.flatMap((r) => r.components).map((b) => b.custom_id), ["ltpaid:ask:502:9001", "ltpaid:ask:501:9001"]);
  assert.match(m.text, /신청 2건이에요/);
  assert.equal(h.db.bank_alerts[0].match_kind, null);
  const same = { text: "x", components: [] };
  assert.deepEqual(await h.d.attach({ alert: alertRow({ amount: 45000 }), ...same }), same, "다른 금액");
  assert.deepEqual(await fake({ consults: [row()], on: false }).d.attach({ alert: alertRow(), ...same }), same, "꺼짐");
  assert.deepEqual(await fake().d.attach({ alert: alertRow(), ...same }), same, "기다리는 신청 없음");
  assert.deepEqual(await h.d.attach({ alert: alertRow(), pick: 505, ...same }), same, "이어 둔 상담이 이미 끝남");
});
test("통장 글 — 이름만 맞은 신청이 맨 앞 · 앞 단추까지 다섯 줄을 넘지 않는다", async () => {
  const h = fake({ consults: Array.from({ length: 30 }, (_, i) => row({ id: 501 + i })) });
  const m = await h.d.attach({ alert: alertRow(), pick: 501, text: "짝: 상담 신청 #501\n→ 상담 진행해 주세요", components: [{ type: 1, components: [] }] });
  assert.equal(m.components[1].components[0].custom_id, "ltpaid:ask:501:9001");
  assert.ok(m.components.length <= 5 && !m.text.includes("상담 진행해 주세요") && m.text.includes("30건 가운데 20건"));
  assert.ok(m.components.slice(1).every((r) => r.components.length <= 5 && r.components.every((b) => b.label.length <= 80)));
});
test("단추 — 오너만 · 누르면 누구의 얼마인지 다시 보여 주고 아직 바꾸지 않는다", async () => {
  const h = fake({ consults: [row()], alerts: [alertRow()] });
  for (const id of ["ltpaid:ask:501:9001", "ltpaid:yes:501:9001", "ltpaid:no"]) assert.deepEqual(await click(h, id, "900000000000000002"), { ephemeral: "원장만 누를 수 있어요" });
  const r = (await click(h, "ltpaid:ask:501:9001")).asked;
  for (const w of ["신청 #501", "닉 가짜닉", "입금자 이름 홍길동01", "통장 입금 20,000원 · 홍길동 · 1/5 13:00", "입금 확인으로 바꿀까요?"]) assert.ok(r.content.includes(w), w);
  assert.deepEqual(r.components[0].components.map((b) => b.custom_id), ["ltpaid:yes:501:9001", "ltpaid:no"]);
  assert.equal(one(h).paid_status, "unpaid");
  assert.equal((await click(h, "ltpaid:no")).content, "바꾸지 않았어요");
  assert.match((await click(h, "ltpaid:ask:501:0")).asked.content, /받을 금액 20,000원 · 통장에 들어왔는지 먼저/);
  assert.equal(await click(h, "bankok:1:2:x"), null);
});
test("확인 — 입금 완료로 바꾸고 입금 줄을 잇는다 · 두 번 눌러도 카드는 하나", async () => {
  const h = fake({ consults: [row()], alerts: [alertRow()], list: false });
  const [a, b] = await Promise.all([click(h, "ltpaid:yes:501:9001"), click(h, "ltpaid:yes:501:9001")]);
  assert.match(a.content, /^✅ 신청 #501 입금을 확인했어요/); assert.ok(b.ephemeral);
  assert.match((await click(h, "ltpaid:yes:501:9001")).content, /이미 입금 확인된 신청/);
  assert.deepEqual([h.db.bank_alerts[0].match_status, h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_ref], ["matched", "consult", 501]);
  await h.d.tick(); await h.d.tick();
  assert.deepEqual([cards(h).length, h.st.dms.length, one(h).intake_state], [1, 1, "confirmed"]);
});
test("확인 — 입금 한 건은 신청 하나에만 · 이름만 맞아 이어 둔 짝은 옮길 수 있다", async () => {
  const h = fake({ consults: [row(), row({ id: 502 })], alerts: [alertRow()] });
  await click(h, "ltpaid:yes:501:9001");
  assert.match((await click(h, "ltpaid:yes:502:9001")).content, /이미 다른 신청에 쓰였어요/);
  assert.equal(one(h, 502).paid_status, "unpaid");
  const pay = fake({ consults: [row()], alerts: [alertRow({ match_status: "matched", match_kind: "payment_request", match_ref: 7 })] });
  assert.match((await click(pay, "ltpaid:yes:501:9001")).content, /이미 다른 신청에 쓰였어요/);
  const move = fake({ consults: [row(), row({ id: 502 })], alerts: [alertRow({ match_status: "matched", match_kind: "consult", match_ref: 502 })] });
  await click(move, "ltpaid:yes:501:9001");
  assert.deepEqual([one(move).paid_status, one(move, 502).paid_status, move.db.bank_alerts[0].match_ref], ["paid", "unpaid", 501]);
  const amt = fake({ consults: [row()], alerts: [alertRow({ amount: 45000 })] });
  assert.match((await click(amt, "ltpaid:yes:501:9001")).content, /금액과 다른 입금/); assert.equal(one(amt).paid_status, "unpaid");
});
test("확인 — 취소 · 끝난 신청은 안 바꾼다 · 저장이 실패하면 입금 줄을 되돌린다", async () => {
  for (const o of [{ status: "cancelled" }, { status: "done", done_at: iso(NOW) }, { intake_state: null }, { paid_status: "refunded" }]) {
    const h = fake({ consults: [row(o)], alerts: [alertRow()] });
    assert.match((await click(h, "ltpaid:yes:501:9001")).content, /바꾸지 않았어요/);
    assert.equal(h.db.bank_alerts[0].match_kind, null);
  }
  const h = fake({ consults: [row()], alerts: [alertRow()] });
  h.st.hook.patch = (t) => { if (t === "consults") throw new Error("db"); };
  await assert.rejects(click(h, "ltpaid:yes:501:9001"));
  assert.deepEqual([one(h).paid_status, h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_status], ["unpaid", null, "none"]);
});
test("디스코드 어댑터 — 확인 글은 따로 보내 통장 글을 남긴다 · 오류면 다시 누르라고 한다", async () => {
  const h = fake({ consults: [row()], alerts: [alertRow()] });
  const itx = (customId) => { const out = { edits: [], follow: [] }; return { out, isButton: () => true, customId, user: { id: OWNER }, deferUpdate: async () => {}, editReply: async (x) => { out.edits.push(x); }, followUp: async (x) => { out.follow.push(x); } }; };
  const a = itx("ltpaid:ask:501:9001"); await h.d.handle(a);
  assert.deepEqual([a.out.edits.length, a.out.follow.length], [0, 1]);
  h.st.hook.patch = () => { throw new Error("db"); };
  const b = itx("ltpaid:yes:501:9001"); await h.d.handle(b);
  assert.equal(b.out.edits.length, 0); assert.match(b.out.follow[0].content, /잠시 뒤 다시 눌러 주세요/);
  const c = itx("bankno:1"); await h.d.handle(c); assert.equal(c.out.follow.length, 0);
});

// ═══ 하루 한 번 목록 ═══
test("목록 DM — 새 방식이 켜지면 같이 켜진다 · 낮에 하루 한 통 · 다음 날 다시", async () => {
  const h = fake({ consults: [row(), row({ id: 502, created_at: iso(NOW - 80 * HOUR) })] });
  await h.d.tick(); await h.d.tick(); await h.make().tick();
  assert.equal(h.st.dms.length, 1);
  assert.match(h.st.dms[0].text, /^입금을 기다리는 레벨테스트 신청이 2건 있어\n· 신청 #501 · 닉 가짜닉 · 입금자 이름 홍길동01 · 3시간째\n· 신청 #502 .* 3일째/);
  assert.deepEqual(h.st.dms[0].components[0].components.map((b) => b.custom_id), ["ltpaid:ask:501:0", "ltpaid:ask:502:0"]);
  h.st.at += 24 * HOUR; await h.d.tick(); assert.equal(h.st.dms.length, 2);
});
test("목록 DM — 기다리는 분이 없는 날 · 밤 · 목록만 끔 · 새 방식 꺼짐이면 안 간다", async () => {
  const none = fake(); await none.d.tick(); assert.equal(none.st.dms.length, 0);
  for (const t of ["2027-01-05T03:59:00Z", "2027-01-05T09:00:00Z", "2027-01-04T18:00:00Z"]) { const h = fake({ consults: [row()], at: Date.parse(t) }); await h.d.tick(); assert.equal(h.st.dms.length, 0, t); }
  const off = fake({ consults: [row()], list: false }); await off.d.tick(); assert.equal(off.st.dms.length, 0);
  const old = fake({ consults: [row({ registered_by: null })], on: false }); await old.d.tick(); assert.equal(old.st.dms.length, 0);
});
test("목록 DM — 신청한 날부터 7일 뒤가 마지막 · 그날 줄 끝에 알리고 다음 날부터 뺀다 · 신청 기록은 그대로", async () => {
  const at = (s) => iso(Date.parse(s));
  const h = fake({ consults: [
    row({ id: 510, created_at: at("2026-12-28T14:59:00Z") }),     // KST 12/28 23:59 — 8일 전
    row({ id: 511, created_at: at("2026-12-28T15:00:00Z") }),     // KST 12/29 00:00 — 7일 전 · 마지막 날
    row({ id: 512, created_at: at("2026-12-29T14:59:00Z") }),     // KST 12/29 23:59 — 7일 전 · 마지막 날
    row({ id: 513, created_at: at("2026-12-29T15:00:00Z") }) ] }); // KST 12/30 00:00 — 6일 전
  const before = JSON.stringify(h.db.consults);
  await h.d.tick();
  const lines = h.st.dms[0].text.split("\n");
  assert.match(lines[0], /3건 있어$/);
  assert.deepEqual(lines.slice(1, 4).map((l) => [/#(\d+)/.exec(l)[1], l.endsWith(" · 내일부터 목록에서 빠져")]), [["511", true], ["512", true], ["513", false]]);
  assert.deepEqual(h.st.dms[0].components.flatMap((r) => r.components).map((b) => b.custom_id), ["ltpaid:ask:511:0", "ltpaid:ask:512:0", "ltpaid:ask:513:0"]);
  assert.equal(JSON.stringify(h.db.consults), before);
  h.st.at += 24 * HOUR; await h.d.tick();
  assert.match(h.st.dms[1].text, /1건 있어\n· 신청 #513 .* · 내일부터 목록에서 빠져\n/);
  h.st.at += 24 * HOUR; await h.d.tick();
  assert.equal(h.st.dms.length, 2, "모두 빠졌으면 보내지 않는다");
  const m = await h.d.attach({ alert: alertRow(), text: "x", components: [] });
  assert.deepEqual(m.components.flatMap((r) => r.components).map((b) => b.custom_id), [513, 512, 511, 510].map((n) => `ltpaid:ask:${n}:9001`), "통장 글 단추에는 계속 나온다");
});
test("목록 DM — 서버가 둘이어도 한 통 · 못 보냈으면 다시", async () => {
  const h = fake({ consults: [row()] });
  await Promise.all([h.make().tick(), h.make().tick()]); assert.equal(h.st.dms.length, 1);
  const f = fake({ consults: [row()] });
  f.st.dmOk = false; await f.d.tick(); f.st.dmOk = true; await f.d.tick(); await f.d.tick();
  assert.equal(f.st.dms.length, 1);
});
test("돈을 안 받기로 한 신청 — 목록과 통장 글 단추에 안 나오고 전에 나간 단추를 눌러도 안 바뀐다", async () => {
  const free = { charge_type: "free", free_reason: "service" };
  const h = fake({ consults: [row(), row({ id: 502, ...free }), row({ id: 503, registered_by: "session", intake_state: null, ...free })] });
  const before = JSON.stringify(h.db.consults.slice(1));
  await h.d.tick();
  assert.match(h.st.dms[0].text, /1건 있어\n· 신청 #501 /);
  const ids = (l) => l.flatMap((r) => r.components).map((b) => b.custom_id);
  assert.deepEqual(ids(h.st.dms[0].components), ["ltpaid:ask:501:0"]);
  assert.deepEqual(ids((await h.d.attach({ alert: alertRow(), text: "x", components: [] })).components), ["ltpaid:ask:501:9001"]);
  assert.match((await click(h, "ltpaid:ask:502:0")).asked.content, /안 받기로 한 신청/);
  assert.match((await click(h, "ltpaid:yes:502:0")).content, /안 받기로 한 신청/);
  assert.equal(JSON.stringify(h.db.consults.slice(1)), before);
  const only = fake({ consults: [row({ ...free })] }); await only.d.tick(); assert.equal(only.st.dms.length, 0, "무료 신청만 있으면 목록을 보내지 않는다");
});

// ═══ 이어 붙인 곳(글로 확인) ═══
test("신청 받는 길 — 저장할 때 표시 · 저장 실패면 503 · 붙잡았으면 원장 글과 카드를 보내지 않는다", () => {
  const S = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const a = S.slice(S.indexOf('app.post("/api/apply"'), S.indexOf('app.post("/api/trainer-apply"'));
  for (const w of ["if (holdWanted) row.registered_by = levelTestIntakeMod.HELD_BY;", "intake_state, registered_by, ...upd }", "if (holdWanted && !savedConsultId)", 'error: "apply_save_failed"',
    "if (process.env.MRI_OWNER_ID && !held)", "const wr = held ? null : await fetch(WEBHOOK", "pendingDeposit: true"]) assert.ok(a.includes(w), w);
  assert.ok(a.indexOf("if (holdWanted && !savedConsultId)") < a.indexOf("const wr = held"), "저장 실패를 카드보다 먼저 본다");
  assert.ok(S.includes("depositFirst.tick()") && S.includes("depositFirst.handle(itx)") && S.includes("levelTest: depositFirst"));
});
test("신청 화면 — 서버가 알려 줄 때만 문구를 바꾼다", () => {
  assert.equal(D.PENDING_TEXT, "아직 신청 전이에요. 입금이 확인되면 신청이 끝나요");
  assert.ok(D.PENDING_TEXT.length <= 80);
  const H = fs.readFileSync(path.join(__dirname, "..", "apply.html"), "utf8");
  assert.ok(H.includes("if (d.pendingDeposit === true) pendingTexts("));
  for (const id of ["friendNote", "depLate", "receivedText"]) assert.ok(H.includes(`id="${id}"`), id);
  // 화면에 처음부터 적힌 글은 옛 글이고, 새 글은 pendingTexts 안에만 있다
  assert.ok(H.includes('id="friendNote">친구 추가가 되면 원장이 DM으로 일정을 잡아 드려요 💬<') && H.includes('let depNoWord = "신청 #";'));
  const i = H.indexOf("function pendingTexts("), fn = H.slice(i, H.indexOf("\n}", i));
  for (const w of ["친구 추가를 해 두시면, 입금이 확인된 뒤 원장이 DM으로 일정을 잡아 드려요 💬", 'depNoWord = "번호 #";']) { assert.ok(fn.includes(w), w); assert.equal(H.split(w).length, 2, w); }
  assert.ok(H.indexOf("pendingTexts(document") < H.indexOf("startDeposit(payload.applyType"), "번호를 적기 전에 말을 바꾼다");
});
test("신청 단추 — 켜져 있고 레벨테스트일 때만 「입금 안내 받기」 · 못 읽으면 지금 글 · 보내는 중에는 안 바꾼다", async () => {
  const H = fs.readFileSync(path.join(__dirname, "..", "apply.html"), "utf8").replace(/\r\n/g, "\n");
  const i = H.indexOf("let depositFirstOn = false;"), end = ".catch(() => {});", code = H.slice(i, H.indexOf(end, i) + end.length);
  const run = async (reply, value, disabled = false) => {
    const box = { API_BASE: "https://x", submit: { disabled, textContent: disabled ? "보내는 중…" : "신청하고 입금 안내 받기" }, document: { querySelector: () => ({ value }) }, fetch: async (u) => { assert.equal(u, "https://x/api/apply/mode"); if (reply === "throw") throw new Error("net"); return reply; } };
    vm.runInNewContext(code, box); await new Promise((r) => setTimeout(r, 0)); return box.submit.textContent;
  };
  const res = (d) => ({ ok: true, json: async () => d });
  assert.equal(await run(res({ depositFirst: true }), "레벨 테스트"), "입금 안내 받기");
  for (const v of ["주말 자유반", "주말 자유반 직강생가", "주말 자유반 체험", "통합반"]) assert.equal(await run(res({ depositFirst: true }), v), "신청하고 입금 안내 받기", v);
  for (const r of [res({ depositFirst: false }), res({}), { ok: false }, "throw"]) assert.equal(await run(r, "레벨 테스트"), "신청하고 입금 안내 받기");
  assert.equal(await run(res({ depositFirst: true }), "레벨 테스트", true), "보내는 중…");
  assert.ok(H.includes("submit.disabled = false; paintSubmit();") && H.includes("placeRules(el.value); paintSubmit();"));
  const S = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.ok(S.includes('app.get("/api/apply/mode"') && S.includes("fields: { held, nick:"));
});
