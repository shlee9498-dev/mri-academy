// node --test scripts/closed-trainer.test.cjs — 새로 받지 않는 트레이너 · 담당 고르기(계약 §9.90)
//   closed-trainers.cjs · trainer-pick.cjs 와, 그 둘을 쓰는 길(통장 입금 · 앱 결제 신청 · 예약 · 칸 열기)을 가짜 DB 하나 위에서 끝까지 본다.
//   픽스처 값은 전부 가짜다(실제 이름 · 번호 금지). 5 = 새로 받지 않는 트레이너 · 2 = 새로 받지 않는 트레이너 · 22 = 트레이너 · 4 = 원장.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";

require("./lesson-sale.cjs");   // 앱이 레슨을 팔던 때의 목록으로 신청 길을 본다
const closed = require("../closed-trainers.cjs");
const pickMod = require("../trainer-pick.cjs");
const bm = require("../bank-match.cjs");

// ── 가짜 PostgREST ── eq · neq · in · ilike · is.null · not.is.null · gt(e) · lt(e) · limit · trainer_slots 임베드 · or 는 전부 통과
let db = {};
const EMBED = { trainer_slots: "slot_id" };
function hit(v, expr) {
  if (expr === "is.null") return v == null;
  if (expr === "not.is.null") return v != null;
  if (expr.startsWith("not.")) return !hit(v, expr.slice(4));
  const i = expr.indexOf("."), op = expr.slice(0, i), arg = expr.slice(i + 1);
  if (v == null) return op === "neq";
  const c = /T/.test(arg) && /T/.test(String(v)) ? Date.parse(v) - Date.parse(arg) : typeof v === "number" ? v - Number(arg) : String(v).localeCompare(arg);
  switch (op) {
    case "eq": return String(v) === arg;
    case "neq": return String(v) !== arg;
    case "in": return arg.slice(1, -1).split(",").map((s) => s.replace(/^"|"$/g, "")).includes(String(v));
    case "ilike": return new RegExp(`^${arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i").test(String(v));
    case "gte": return c >= 0; case "gt": return c > 0; case "lt": return c < 0; case "lte": return c <= 0;
    default: return true;
  }
}
function parse(query) {
  const conds = []; let limit = Infinity, offset = 0;
  for (const p of String(query).split("&")) {
    const i = p.indexOf("="), k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "limit") limit = Number(v); else if (k === "offset") offset = Number(v);
    else if (["select", "order", "or"].includes(k)) continue; else conds.push([k, v]);
  }
  return { limit, offset, ok: (r) => conds.every(([k, v]) => { const d = k.indexOf("."); return hit(d > 0 ? r[k.slice(0, d)]?.[k.slice(d + 1)] : r[k], v); }) };
}
let nextId = 1000;
const sbSelect = async (t, q) => {
  const p = parse(q);
  return (db[t] || []).map((r) => (t === "slot_bookings" ? { ...r, trainer_slots: (db.trainer_slots || []).find((s) => s.id === r[EMBED.trainer_slots]) || null } : { ...r })).filter(p.ok).slice(p.offset, p.offset + p.limit);
};
const sbInsert = async (t, row) => { const r = { id: nextId++, created_at: new Date().toISOString(), ...row }; (db[t] = db[t] || []).push(r); return { ...r }; };
const sbPatch = async (t, f, patch) => {
  const rows = (db[t] || []).filter(parse(f).ok);
  for (const r of rows) {
    const was = r.status;
    Object.assign(r, patch);
    if (t === "payment_requests" && was !== "approved" && r.status === "approved" && ["판수", "세트"].includes(r.kind)) {   // §18d 흉내
      r.lesson_enrollment_id = nextId++;
      db.lesson_enrollments.push({ id: r.lesson_enrollment_id, student_id: r.student_id, trainer_id: r.trainer_id ?? null, games_total: r.games, status: "active", created_at: new Date().toISOString() });
      r.payment_id = nextId++;
      db.payments.push({ id: r.payment_id, student_id: r.student_id, amount: r.amount, games: r.games });
    }
  }
  return rows.map((r) => ({ ...r }));
};
let rpcOut = {}; const rpcCalls = [];
const sbRpc = async (fn, args) => { rpcCalls.push([fn, args]); const v = rpcOut[fn]; return typeof v === "function" ? v(args) : v ?? null; };
const STAFF = [
  { id: 22, name: "트레이너A", role: "trainer", active: true, discord_id: "t22" },
  { id: 4, name: "원장", role: "owner", active: true, discord_id: "t4" },
  { id: 5, name: "현태", role: "trainer", active: true, discord_id: "t5" },
];
const stu = (id, trainer_id, o = {}) => ({ id, name: `가짜${id}`, status: "active", trainer_id, discord_id: `s${id}`, carry_games: 0, merged_into: null, pubg_name: null, created_at: "2025-01-01T00:00:00Z", ...o });
const reset = (o = {}) => {
  db = { staff: STAFF.map((s) => ({ ...s })), students: [], student_aliases: [], consults: [], intake_applications: [], payment_requests: [], payments: [], lesson_enrollments: [], lesson_sessions: [], bank_alerts: [], trainer_slots: [], slot_bookings: [], courses: [], course_sessions: [], course_attendance: [], student_trainer_endings: [], ...o };
  rpcOut = {}; rpcCalls.length = 0; dms.length = 0; assigned.length = 0; state = {}; dmOk = true; clock = Date.now(); cards.length = 0; trainerDms.length = 0;
};

// ── 담당 고르기 ──
const dms = [], assigned = [], cards = [], trainerDms = [];
let state = {}, dmOk = true, clock = Date.now();
const silent = { log() {}, warn() {}, error() {} };
const makePick = () => pickMod.createTrainerPick({ sbSelect, sbPatch, now: () => clock, log: silent,
  stateGet: async (k) => (state[k] ? JSON.parse(JSON.stringify(state[k])) : null), stateSet: async (k, v) => { state[k] = v; },
  notifyOwner: async (text, { components }) => { if (dmOk === "throw") throw new Error("dm"); if (!dmOk) return false; dms.push({ text, ids: components.flatMap((r) => r.components.map((c) => c.custom_id)) }); return true; },
  onAssigned: async (x) => { assigned.push(x); } });
let pick = makePick();
const press = (customId, userId = "owner1") => pick.onButton({ customId, userId, ownerId: "owner1" });

// ── 통장 입금 ──
const PRODUCTS = [
  { key: "lesson10", label: "10P", amount: 45000, games: 10, kind: "판수" },
  { key: "direct8", label: "직강 8회", amount: 290000, games: null, kind: "강의" },
];
const match = bm.createBankMatch({ sbSelect, sbPatch, sbInsert, log: silent, levelTestFee: async () => 20000, products: async () => PRODUCTS, lowRemaining: async () => [],
  autoKnown: () => false, autoExclude: () => [], notifyOwner: async () => true, afterApprove: (info) => { if (info.trainerId == null) return pick.tick(); } });
const alertRow = (amount, who) => { const r = { id: nextId++, received_at: new Date().toISOString(), posted_at: new Date().toISOString(), occurred_at: null, match_kind: null, match_ref: null, direction: "in", parse_status: "ok", bank: "toss", amount, counterparty: who, dedupe_key: `k${nextId}`, match_status: "none" }; db.bank_alerts.push(r); return r; };
const bankPress = (customId) => match.onButton({ customId, userId: "owner1", ownerId: "owner1" });

// ── 앱(수강생 · 트레이너) ──
const app = express();
app.use(express.json());
reset();
const deps = { sbSelect, sbInsert, sbPatch, sbRpc, sbUpsert: async (_t, r) => r, sbDelete: async () => {}, limit: () => (_q, _s, n) => n(), getUser: () => null,
  discordDM: async (id, text) => { trainerDms.push({ id, text }); }, payreqCard: async (row) => { cards.push(row); return true; } };
const portal = require("../student-portal.cjs")(app, deps);
const trainerApi = require("../trainer-portal.cjs")(app, { ...deps, portal });
require("../booking-api.cjs")(app, { ...deps, portal, trainer: trainerApi });
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api`; await new Promise((r) => setTimeout(r, 20)); });
test.after(() => server.close());
const call = async (scope, id, path, method = "GET", body) => {
  const r = await fetch(`${base}/${scope}-portal${path}`, { method, headers: { "content-type": "application/json", "x-portal-secret": "test-portal-secret",
    "x-portal-session": portal.issueSession({ provider: "discord", pid: `${scope === "student" ? "s" : "t"}${id}`, sub: id, scope }, 3600) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const buy = (sid, extra = {}) => call("student", sid, "/payment-requests", "POST", { productKey: "lesson10", depositorName: "가짜", ...extra });
const T = (id) => portal.opaqueId("trainer", id);

test("닫힌 사람 판정 — 번호 · 링크 꼬리표 · 적은 이름 · 레슨 결제만 비운다", () => {
  assert.deepEqual([closed.isClosedId(5), closed.isClosedId("5"), closed.isClosedId(22), closed.isClosedId(null), closed.isClosedId("")], [true, true, false, false, false]);
  assert.deepEqual([closed.isClosedUtm(" HYUNTAE "), closed.isClosedUtm("someone"), closed.isClosedUtm(undefined)], [true, false, false]);
  assert.deepEqual([closed.isClosedName("현태 "), closed.isClosedName("현태 트레이너"), closed.isClosedName("현태희"), closed.isClosedName("")], [true, true, false, false]);
  assert.deepEqual(closed.clearedTrainer({ kind: "판수", trainer_id: 5 }), { trainer_id: null, trainer_name: "미배정" });
  assert.deepEqual([closed.clearedTrainer({ kind: "상담", trainer_id: 5 }), closed.clearedTrainer({ kind: "판수", trainer_id: 22 }), closed.clearedTrainer({ kind: "세트", trainer_id: null })], [{}, {}, {}]);
});

// ════════ 통장 입금 — 세 갈래 ════════
test("통장 ① 담당이 닫힌 사람 — 포인트는 바로 · 담당은 빈칸 · 명부 담당 그대로 · 원장에게 고르기 DM", async () => {
  reset({ students: [stu(31, 5)] });
  const a = alertRow(45000, "가짜31");
  const r = await bankPress(`bankok:${a.id}:31:lesson10`);
  assert.match(r.content, /반영했어요/);
  await pick.tick();
  const [q] = db.payment_requests, [e] = db.lesson_enrollments;
  assert.deepEqual([q.status, q.trainer_id, q.trainer_name, e.trainer_id, e.games_total, db.payments.length], ["approved", null, "미배정", null, 10, 1]);
  assert.equal(db.students[0].trainer_id, 5, "이미 있는 담당은 바꾸지 않는다");
  assert.equal(dms.length, 1);
  assert.deepEqual(dms[0].ids, [`trpick:${q.id}:22`, `trpick:${q.id}:4`], "닫힌 사람은 고르는 버튼에 없다");
});
test("통장 ② 대기 중 신청에 닫힌 사람이 적혀 있음(담당은 다른 사람 · 그쪽 포인트가 모자라 앱이 적은 것) — 승인하며 비운다", async () => {
  reset({ students: [stu(32, 22)], payment_requests: [{ id: 70, status: "pending", student_id: 32, student_name: "가짜32", kind: "판수", games: 10, amount: 45000, trainer_id: 5, trainer_name: "현태", created_at: new Date().toISOString() }] });
  const a = alertRow(45000, "가짜32");
  assert.match((await bankPress(`bankreq:${a.id}:70`)).content, /반영했어요/);
  await pick.tick();
  assert.deepEqual([db.payment_requests[0].trainer_id, db.lesson_enrollments[0].trainer_id, db.students[0].trainer_id, dms.length], [null, null, 22, 1]);
});
test("통장 ③ 담당은 비었지만 신청할 때 닫힌 사람을 고름 — 링크 · 상담 담당 · 레벨 테스트 희망 배운 자취가 있으면 셋 다 비운다 · 처음 온 분은 원장(§9.91)", async () => {
  const day = new Date(Date.now() - 86400_000).toISOString();
  for (const extra of [
    { consults: [{ id: 81, student_name: "가짜33", kind: "consult", trainer_id: null, utm_content: "hyuntae", created_at: day }] },
    { consults: [{ id: 82, student_name: "가짜33", kind: "consult", trainer_id: 5, utm_content: null, created_at: day }] },
    { intake_applications: [{ id: 83, student_id: 33, real_name: "가짜33", preferred_trainer_id: 5, created_at: day }] },
  ]) {
    for (const [past, want] of [[[{ id: 900, student_id: 33, trainer_id: 5, played_at: "2026-10-01" }], null], [[], 4]]) {
      reset({ students: [stu(33, null)], lesson_sessions: past, ...extra });
      const a = alertRow(45000, "가짜33");
      await bankPress(`bankok:${a.id}:33:lesson10`);
      assert.deepEqual([db.payment_requests[0]?.trainer_id, db.lesson_enrollments[0]?.trainer_id], [want, want], `${Object.keys(extra)[0]} · ${past.length}`);
    }
  }
});
test("통장 — 다른 트레이너 담당은 그대로 · 직강 입금은 원장", async () => {
  reset({ students: [stu(34, 22), stu(35, 5)] });
  await bankPress(`bankok:${alertRow(45000, "가짜34").id}:34:lesson10`);
  await bankPress(`bankok:${alertRow(290000, "가짜35").id}:35:direct8`);
  assert.deepEqual(db.payment_requests.map((q) => q.trainer_id), [22, 4]);
  await pick.tick();
  assert.equal(dms.length, 0);
});

// ════════ 앱 결제 신청 — 세 갈래 ════════
test("앱 — 담당이 닫힌 사람 · 그쪽 포인트만 모자람 · 직접 고름 모두 담당을 비우고 받는다 · 그 트레이너에게 DM 이 안 간다", async () => {
  reset({ students: [stu(41, 5)] });
  assert.equal((await buy(41)).status, 200);
  assert.deepEqual([db.payment_requests[0].trainer_id, db.payment_requests[0].trainer_name], [null, "미배정"]);
  assert.equal(trainerDms.some((d) => d.id === "t5"), false);

  reset({ students: [stu(42, 22)], lesson_sessions: [{ id: 901, student_id: 42, trainer_id: 5, played_at: "2026-10-01" }] });
  rpcOut.portal_remaining_by_trainer = [{ trainerId: 22, remaining: 3 }, { trainerId: 5, remaining: -4 }];
  assert.equal((await buy(42)).status, 200);
  assert.equal(db.payment_requests[0].trainer_id, null, "담당이 22번이어도 마지막에 정해진 사람이 5번이면 비운다");

  reset({ students: [stu(43, null)] });
  const r = await buy(43, { trainerId: T(5) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(db.payment_requests[0].trainer_id, 4, "처음 온 분이 닫힌 사람을 골랐으면 원장(§9.91)");
});
test("앱 — 다른 트레이너는 그대로 간다 · 결제 화면에 닫힌 사람을 담당으로 안 보낸다", async () => {
  reset({ students: [stu(44, 22), stu(45, 5)] });
  await buy(44);
  assert.equal(db.payment_requests[0].trainer_id, 22);
  assert.equal((await call("student", 44, "/pay-info")).json.assignedTrainer?.trainerName, "트레이너A");
  assert.equal((await call("student", 45, "/pay-info")).json.assignedTrainer ?? null, null);
});

// ════════ 고르기 버튼 ════════
const waitingReq = (o = {}) => { reset({ students: [stu(51, null)], payment_requests: [{ id: 90, status: "approved", student_id: 51, student_name: "가짜51", kind: "판수", games: 10, amount: 45000, trainer_id: null, trainer_name: "미배정", lesson_enrollment_id: 91, ...o.q }],
  lesson_enrollments: [{ id: 91, student_id: 51, trainer_id: null, games_total: 10, status: "active", ...o.e }] }); };
test("버튼 — 원장만 · 한 번만 적용 · 두 번째는 다른 사람을 눌러도 안 바뀐다", async () => {
  waitingReq();
  assert.equal((await press("trpick:90:22", "someone")).ephemeral, "원장만 누를 수 있어요");
  assert.equal(db.lesson_enrollments[0].trainer_id, null);
  const r = await press("trpick:90:22");
  assert.deepEqual([r.applied, r.content, r.components], [true, "✅ 담당을 트레이너A(으)로 넣었어요", []]);
  assert.deepEqual([db.lesson_enrollments[0].trainer_id, db.payment_requests[0].trainer_id, db.payment_requests[0].trainer_name, db.students[0].trainer_id], [22, 22, "트레이너A", 22]);
  const again = await press("trpick:90:4");
  assert.deepEqual([again.applied, again.content], [false, "이미 트레이너A(으)로 정해져 있어요"]);
  assert.deepEqual([db.lesson_enrollments[0].trainer_id, db.students[0].trainer_id, assigned.length], [22, 22, 1]);
});
test("버튼 — 동시에 두 번 눌러도 한 사람 · 명부에 담당이 있으면 명부는 그대로 · 닫힌 사람 버튼은 안 먹는다", async () => {
  waitingReq();
  const rs = await Promise.all([press("trpick:90:22"), press("trpick:90:4")]);
  assert.equal(rs.filter((r) => r.applied).length, 1);
  assert.equal(assigned.length, 1);
  waitingReq(); db.students[0].trainer_id = 5;
  await press("trpick:90:4");
  assert.deepEqual([db.lesson_enrollments[0].trainer_id, db.students[0].trainer_id], [4, 5]);
  waitingReq();
  assert.match((await press("trpick:90:5")).ephemeral, /고를 수 없는/);
  assert.equal(db.lesson_enrollments[0].trainer_id, null);
  assert.equal(await press("bankok:1:2:x"), null, "남의 버튼은 건드리지 않는다");
});
test("버튼 — 이미 담당이 있는 등록 · 취소된 등록 · 승인 안 된 신청은 안 바꾼다", async () => {
  waitingReq({ e: { trainer_id: 4 } });
  await press("trpick:90:22");
  assert.equal(db.lesson_enrollments[0].trainer_id, 4);
  waitingReq({ e: { status: "cancelled" } });
  await press("trpick:90:22");
  assert.equal(db.lesson_enrollments[0].trainer_id, null);
  waitingReq({ q: { status: "rejected" } });
  await press("trpick:90:22");
  assert.deepEqual([db.lesson_enrollments[0].trainer_id, db.students[0].trainer_id], [null, null]);
});
test("DM — 한 번 보내면 하루 조용 · 하루 뒤 다시 · 고르면 멈춘다 · 서버가 다시 켜져도 같다", async () => {
  waitingReq();
  await pick.tick(); await pick.tick();
  assert.equal(dms.length, 1);
  assert.match(dms[0].text, /담당을 골라 주세요\n결제 신청 #90 · 가짜51 #51 · 10회/);
  pick = makePick();                                     // 다시 켜짐 — 자국은 ops_state 에 있다
  clock += 23 * 3600_000; await pick.tick();
  assert.equal(dms.length, 1);
  clock += 2 * 3600_000; await pick.tick();
  assert.equal(dms.length, 2);
  assert.match(dms[1].text, /아직 비어 있어요/);
  await press("trpick:90:22");
  clock += 48 * 3600_000; await pick.tick();
  assert.equal(dms.length, 2);
});
test("DM 이 실패하면(거절 · 오류) 다음 점검에 다시 보낸다 · 포인트는 그대로 들어가 있다", async () => {
  for (const bad of [false, "throw"]) {
    waitingReq(); dmOk = bad;
    assert.equal((await pick.tick()).failed, 1);
    assert.equal(db.lesson_enrollments[0].games_total, 10);
    dmOk = true;
    assert.equal((await pick.tick()).sent, 1);
    assert.equal(dms.length, 1);
  }
});

// ════════ 예약 · 칸 ════════
// 요일·시각에 상관없이 수·일 18:30~22:00 불가 구간과 겹치지 않는 KST 10:00(이틀 뒤)으로 고정한다
const kstDay2 = new Date(Date.now() + 9 * 3600_000 + 2 * 86400_000).toISOString().slice(0, 10);
const slotAt = new Date(`${kstDay2}T10:00:00+09:00`).toISOString();
const nextDowIso = (dow, hm) => {
  const baseMs = Date.now() + 9 * 3600_000 + 86400_000;
  for (let i = 0; i < 7; i++) {
    const d = new Date(baseMs + i * 86400_000);
    if (d.getUTCDay() === dow) return new Date(`${d.toISOString().slice(0, 10)}T${hm}:00+09:00`).toISOString();
  }
};
const slot = (id, trainer_id, o = {}) => ({ id, trainer_id, slot_start: slotAt, lesson_type: "personal", capacity: 1, status: "open", duration_min: 30, course_level: null, created_at: slotAt, ...o });
const book = (sid, slotId) => call("student", sid, "/bookings", "POST", { slotId: portal.opaqueId("slot", slotId), durationMin: 60 });
test("예약 — 담당이 빈 포인트만 있으면 「포인트 부족」이 아니라 담당을 정하는 중 · 진짜 부족이면 종전 답", async () => {
  reset({ students: [stu(61, null), stu(62, 22)], trainer_slots: [slot(700, 4)], lesson_enrollments: [{ id: 95, student_id: 61, trainer_id: null, games_total: 10, status: "active" }, { id: 96, student_id: 62, trainer_id: 22, games_total: 1, status: "active" }] });
  rpcOut.book_slot = { error: "insufficient_games" };
  const r = await book(61, 700);
  assert.deepEqual([r.status, r.json.error.code, r.json.error.message], [409, "trainer_pending", "담당 선생님을 정하는 중이에요. 원장에게 문의해 주세요"]);
  assert.equal((await book(62, 700)).json.error.code, "insufficient_games");
});
test("예약 — 원장 수·일 18:30~22:00 칸은 목록에서 숨기고 예약 시 409 blocked_time · 22:00부터는 허용(§9.91.2)", async () => {
  const wedBlock = nextDowIso(3, "18:30"), sunBlock = nextDowIso(0, "21:00"), sunOk = nextDowIso(0, "22:00");
  reset({
    students: [stu(65, 4)],
    trainer_slots: [slot(710, 4, { slot_start: wedBlock }), slot(711, 4, { slot_start: sunBlock }), slot(712, 4, { slot_start: sunOk })],
    lesson_enrollments: [{ id: 97, student_id: 65, trainer_id: 4, games_total: 20, status: "active" }],
  });
  const avail = JSON.stringify((await call("student", 65, "/availability")).json);
  assert.equal(avail.includes(portal.opaqueId("slot", 710)), false, "수 18:30 숨김");
  assert.equal(avail.includes(portal.opaqueId("slot", 711)), false, "일 21:00 숨김");
  assert.equal(avail.includes(portal.opaqueId("slot", 712)), true, "일 22:00 표시");
  const r1 = await book(65, 710);
  assert.deepEqual([r1.status, r1.json.error.code], [409, "blocked_time"]);
  const r2 = await book(65, 711);
  assert.deepEqual([r2.status, r2.json.error.code], [409, "blocked_time"]);
  rpcOut.book_slot = { bookingId: 999 };
  const r3 = await book(65, 712);
  assert.equal(r3.status, 200);
});
test("칸 — 닫힌 트레이너 칸은 목록에 없고 예약도 안 된다 · 이미 잡은 예약은 보인다 · 새 칸도 못 연다", async () => {
  reset({ students: [stu(63, 22), stu(64, 5)], trainer_slots: [slot(701, 5), slot(702, 22), slot(703, 5, { status: "closed", slot_start: new Date(Date.parse(slotAt) + 3600_000).toISOString() })],
    slot_bookings: [{ id: 801, slot_id: 703, student_id: 64, status: "booked", games_held: 5, duration_min: 30, span_head_id: null, booked_at: slotAt, cancelled_at: null, course_id: null }] });
  const seen = async (sid) => { const r = await call("student", sid, "/availability"); assert.equal(r.status, 200, JSON.stringify(r.json)); return JSON.stringify(r.json); };
  const a = await seen(63);
  assert.equal(a.includes(portal.opaqueId("slot", 701)), false);
  assert.equal(a.includes(portal.opaqueId("slot", 702)), true);
  assert.equal((await seen(64)).includes(portal.opaqueId("slot", 703)), true, "이미 잡힌 예약은 숨기지 않는다");
  assert.deepEqual([(await book(63, 701)).status, rpcCalls.some(([f]) => f === "book_slot")], [404, false]);
  const open = await call("trainer", 5, "/slots", "POST", { startAt: slotAt, lessonType: "personal", durationMin: 60 });
  assert.deepEqual([open.status, open.json.error.code], [403, "closed_for_new"]);
});

// ════════ 신청 ════════
test("사이트 신청 알림 — 옛 링크 · 직접 적은 이름이면 담당 정하기 칸 하나 · 그 밖은 없음", () => {
  for (const b of [{ utm_content: "hyuntae" }, { trainer: "현태" }, { trainer: "현태 트레이너", utm_content: "jungu" }]) {
    const f = closed.applyNotice(b);
    assert.deepEqual([f.length, f[0].name], [1, "⚠️ 담당 정하기"]);
  }
  assert.deepEqual([closed.applyNotice({ trainer: "가짜 트레이너" }), closed.applyNotice({}), closed.applyNotice(null)], [[], [], []]);
});
test("레벨 테스트 신청 카드 — 닫힌 사람 · 듣던 분만 받는 사람을 골랐으면 원장과 새 신청을 받는 트레이너에게 간다", () => {
  const ic = require("../intake-cards.cjs");
  const to = (p) => ic.recipientsFor({ preferred_trainer_id: p }, [...STAFF, { id: 8, name: "새트레이너", role: "trainer", active: true, discord_id: "t8" }], "t4").map((r) => r.staffId).sort((x, y) => x - y);
  assert.deepEqual([to(5), to(null), to(2), to(8)], [[4, 8, 22], [4, 8, 22], [4, 8, 22], [4, 8]]);
});
