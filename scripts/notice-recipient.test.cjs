// node --test scripts/notice-recipient.test.cjs — 트레이너에게 저절로 가는 알림의 받는 사람(계약 §9.90.6)
//   closed-trainers.cjs 의 목록에 있는 사람 몫은 원장이 받는다 · 한 가지 일에 한 통 · 그 사람에게는 안 간다 · 다른 트레이너는 그대로.
//   픽스처 값은 전부 가짜다. 5 · 2 = 목록에 있는 사람 · 22 = 트레이너 · 4 = 원장.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";
process.env.MRI_OWNER_ID = "t4";

const closed = require("../closed-trainers.cjs");
const STAFF = [
  { id: 22, name: "트레이너A", role: "trainer", active: true, discord_id: "t22" },
  { id: 4, name: "원장", role: "owner", active: true, discord_id: "t4" },
  { id: 5, name: "마감A", role: "trainer", active: true, discord_id: "t5" },
  { id: 2, name: "마감B", role: "trainer", active: true, discord_id: "t2" },
];

// ── 가짜 PostgREST ── eq · in · is.null · not.is.null · limit · trainer_slots 임베드(다른 조건은 통과)
let db = {}, rpcOut = {}, dms = [];
const EMBED = { slot_bookings: { trainer_slots: "slot_id" } };
const hit = (v, e) => {
  if (e === "is.null") return v == null;
  if (e === "not.is.null") return v != null;
  if (e.startsWith("eq.")) return String(v) === e.slice(3);
  if (e.startsWith("neq.")) return String(v) !== e.slice(4);
  if (e.startsWith("in.(")) return e.slice(4, -1).split(",").includes(String(v));
  return true;
};
const sbSelect = async (t, q) => {
  let lim = Infinity; const conds = [];
  for (const p of String(q).split("&")) {
    const i = p.indexOf("="), k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "limit") lim = Number(v); else if (!["select", "order", "offset", "or"].includes(k)) conds.push([k, v]);
  }
  const cols = /select=([\w,]+)(?:&|$)/.exec(q)?.[1]?.split(",");
  return (db[t] || []).map((r) => { const o = { ...r }; for (const [e, fk] of Object.entries(EMBED[t] || {})) o[e] = (db[e] || []).find((x) => x.id === r[fk]) || null; return o; })
    .filter((r) => conds.every(([k, v]) => { const [a, b] = k.split("."); return hit(b ? r[a]?.[b] : r[a], v); })).slice(0, lim)
    .map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : r));   // 고른 칸만 준다 — id 를 안 고르면 받는 사람을 못 가린다
};
const sbInsert = async (t, row) => { const r = { id: 9000 + (db[t] || []).length, ...row }; (db[t] = db[t] || []).push(r); return { ...r }; };
const sbPatch = async (t, f, patch) => {
  const conds = f.split("&").map((p) => [p.slice(0, p.indexOf("=")), decodeURIComponent(p.slice(p.indexOf("=") + 1))]);
  const rows = (db[t] || []).filter((r) => conds.every(([k, v]) => hit(r[k], v)));
  rows.forEach((r) => Object.assign(r, patch));
  return rows.map((r) => ({ ...r }));
};
const sbRpc = async (fn, a) => { const v = rpcOut[fn]; return typeof v === "function" ? v(a) : v ?? null; };
const discordDM = async (to, text) => { if (!to) return false; dms.push([String(to), text]); return true; };
const stu = (id, trainer_id, o = {}) => ({ id, name: `가짜${id}`, status: "active", trainer_id, discord_id: `s${id}`, merged_into: null, pubg_name: null, ...o });
const START = new Date(Date.now() + 2 * 86400_000).toISOString();
const slot = (id, trainer_id, o = {}) => ({ id, trainer_id, slot_start: START, lesson_type: "personal", capacity: 1, status: "open", duration_min: 60, course_level: null, ...o });
const reset = (o = {}) => { db = { staff: STAFF.map((s) => ({ ...s })), students: [], ...o }; rpcOut = {}; dms = []; };
const settle = () => new Promise((r) => setTimeout(r, 25));
const toOf = () => dms.map((d) => d[0]);
const staffDms = () => dms.filter(([to]) => !to.startsWith("s"));

const app = express(); app.use(express.json()); reset();
const deps = { sbSelect, sbInsert, sbPatch, sbRpc, sbUpsert: async (_t, r) => r, sbDelete: async () => {}, limit: () => (_q, _s, n) => n(), getUser: () => null, discordDM };
const portal = require("../student-portal.cjs")(app, deps);
const trainerApi = require("../trainer-portal.cjs")(app, { ...deps, portal });
require("../booking-api.cjs")(app, { ...deps, portal, trainer: trainerApi });
const events = [];
require("../review-api.cjs")(app, { ...deps, portal, yubiseoBridge: { enabled: true, emit: async (e) => { events.push(e); } } });
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api`; await settle(); });
test.after(() => server.close());
const call = async (scope, id, p, method = "GET", body) => {
  const r = await fetch(`${base}/${scope}-portal${p}`, { method, headers: { "content-type": "application/json", "x-portal-secret": "test-portal-secret",
    "x-portal-session": portal.issueSession({ provider: "discord", pid: `${scope === "student" ? "s" : "t"}${id}`, sub: id, scope }, 3600) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const O = (k, id) => portal.opaqueId(k, id);

test("받는 사람 — 목록에 있으면 원장 · 원장 번호를 모르면 아무에게도 안 보낸다 · 그 밖은 본인", () => {
  assert.deepEqual(STAFF.map((s) => closed.noticeTo(s)), ["t22", "t4", "t4", "t4"]);
  assert.deepEqual([closed.noticeTo(STAFF[2], null), closed.noticeTo(null), closed.noticeTo({ id: 22, discord_id: null })], [null, null, null]);
  assert.deepEqual([closed.noticeFor(STAFF[2]), closed.noticeFor(STAFF[0]), closed.noticeFor(null)], ["마감A", null, null]);
});

test("복기 — 받을 사람 목록에서 빠지고 원장이 처음 골라진다 · 다른 트레이너가 기본이면 그대로", async () => {
  const day = (n) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const les = (id, student_id, trainer_id, n) => ({ id, student_id, trainer_id, played_at: day(n), games: 5, created_by: "portal", memo: null });
  const names = async (sid) => (await call("student", sid, "/reviews/recipients")).json.recipients.map((x) => [x.displayName, x.isPrimary]);
  reset({ students: [stu(31, 5), stu(32, 22), stu(33, 5)], lesson_sessions: [les(1, 31, 5, 3), les(2, 32, 22, 2), les(3, 32, 2, 9), les(4, 33, 22, 9), les(5, 33, 2, 1)] });
  assert.deepEqual(await names(31), [["원장", true]]);
  assert.deepEqual(await names(32), [["트레이너A", true], ["원장", false]]);
  assert.deepEqual(await names(33), [["트레이너A", false], ["원장", true]]);
  db.staff.find((s) => s.id === 5).active = false;                    // 쉬는 것으로 바뀌어도 원장이 받는다
  assert.deepEqual(await names(31), [["원장", true]]);
});

test("복기 보내기 — 그 사람 수업에 이은 복기도 · 미리 받아 둔 목록에서 고른 값도 원장이 받는다 · 유비서로도 원장", async () => {
  const rv = (id, o) => ({ id, student_id: 34, author_role: "student", anchor_kind: "none", lesson_session_id: null, course_id: null, course_session_id: null, source: "app",
    status: "draft", visibility: "private", title: null, body: "x", hidden_at: null, recipient_trainer_id: null, published_at: null, updated_at: START, created_at: START, ...o });
  reset({ students: [stu(34, 5)], lesson_sessions: [{ id: 9, student_id: 34, trainer_id: 5, played_at: new Date().toISOString().slice(0, 10), games: 5, created_by: "portal", memo: null }],
    lesson_reviews: [rv(1, { anchor_kind: "lesson", lesson_session_id: 9 }), rv(2)] });
  events.length = 0;
  const a = await call("student", 34, `/reviews/${O("review", 1)}/publish`, "POST", { visibility: "private" });
  const b = await call("student", 34, `/reviews/${O("review", 2)}/publish`, "POST", { visibility: "private", recipientTrainerId: O("staff", 5) });
  await settle();
  assert.deepEqual([a.status, a.json.recipientDisplayName, b.status, b.json.recipientDisplayName], [200, "원장", 200, "원장"]);
  assert.deepEqual(db.lesson_reviews.map((r) => r.recipient_trainer_id), [4, 4]);
  assert.deepEqual(events.map((e) => e.trainer.name), ["원장", "원장"]);
  assert.deepEqual([db.students[0].trainer_id, db.lesson_sessions[0].trainer_id], [5, 5], "담당과 지난 기록은 그대로");
});

test("복기 연결 바뀜 — 답한 사람이 목록에 있으면 원장에게 한 통 · 새로 받는 사람도 원장으로", async () => {
  reset({ students: [stu(35, 5)], lesson_sessions: [{ id: 9, student_id: 35, trainer_id: 5, played_at: "2026-12-20", games: 5, created_by: "portal", memo: null, status: "done" }],
    lesson_reviews: [{ id: 3, student_id: 35, author_role: "student", anchor_kind: "none", lesson_session_id: null, course_id: null, course_session_id: null, source: "app", status: "published",
      visibility: "private", title: null, body: "x", hidden_at: null, recipient_trainer_id: 2, published_at: START, updated_at: START, created_at: START }] });
  rpcOut.relink_review_anchor = () => { Object.assign(db.lesson_reviews[0], { anchor_kind: "lesson", lesson_session_id: 9, recipient_trainer_id: 5 });
    return { relinked: true, from_kind: "none", to_kind: "lesson", from_played_at: null, to_played_at: "2026-12-20", from_trainer_id: 2, to_trainer_id: 5, feedback_trainer_ids: [5, 2, 4, 22] }; };
  const r = await call("student", 35, `/reviews/${O("review", 3)}`, "PUT", { anchorKind: "lesson", sessionId: O("session", 9) });
  await settle();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(db.lesson_reviews[0].recipient_trainer_id, 4);
  assert.deepEqual(toOf().sort(), ["t22", "t4"]);
  assert.match(dms.find((d) => d[0] === "t22")[1], /이제 원장/);
  assert.doesNotMatch(dms.find((d) => d[0] === "t4")[1], /이제/);
});

test("예약 취소 — 진행 · 담당이 목록에 있으면 원장에게 한 통 · 누가 진행하는지 적는다 · 다른 트레이너는 그대로", async () => {
  rpcOut = {};
  const cancel = async (tr, own) => {
    reset({ students: [stu(41, own)], trainer_slots: [slot(700, tr)], slot_bookings: [{ id: 800, slot_id: 700, student_id: 41, status: "booked" }] });
    rpcOut.cancel_booking = { gamesRestored: 3 };
    assert.equal((await call("student", 41, `/bookings/${O("booking", 800)}`, "DELETE")).status, 200);
    await settle();
    return staffDms();
  };
  let d = await cancel(5, 5); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.match(d[0][1], /진행 마감A/);
  d = await cancel(5, 2); assert.deepEqual(d.map((x) => x[0]), ["t4"]);
  d = await cancel(4, 5); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.doesNotMatch(d[0][1], /진행/);
  d = await cancel(5, 22); assert.deepEqual(d.map((x) => x[0]), ["t4", "t22"]);
  d = await cancel(22, 5); assert.deepEqual(d.map((x) => x[0]), ["t22", "t4"]);
  d = await cancel(22, 22); assert.deepEqual(d.map((x) => x[0]), ["t22"]); assert.doesNotMatch(d[0][1], /진행/);
});

test("트레이너가 바꾸거나 취소 — 담당 몫은 원장에게 · 3시간 안이면 원장이 받던 글 하나만 · 원장이 직접 바꾸면 안 보낸다", async () => {
  const change = async (by, own, lateWindow) => {
    reset({ students: [stu(42, own)], admin_audit: [] });
    rpcOut.trainer_cancel_booking = { studentId: 42, slotStart: START, lessonType: "personal", durationMin: 60, lateWindow, gamesRestored: 3 };
    assert.equal((await call("trainer", by, `/bookings/${O("booking", 1)}/cancel`, "POST", lateWindow ? { late: "agreed" } : {})).status, 200);
    await settle();
    return staffDms();
  };
  let d = await change(22, 5, false); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.match(d[0][1], /담당 수강생 예약 취소/);
  d = await change(22, 5, true); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.match(d[0][1], /3시간 안 취소/);
  assert.deepEqual(await change(4, 5, false), []);
  d = await change(4, 22, false); assert.deepEqual(d.map((x) => x[0]), ["t22"]);
  // 원장이 담당인 수업 — 늦게 바꿔도 한 통 · 원장이 직접 바꾸면 안 보낸다
  d = await change(22, 4, true); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.match(d[0][1], /3시간 안 취소/);
  d = await change(22, 4, false); assert.deepEqual(d.map((x) => x[0]), ["t4"]); assert.match(d[0][1], /담당 수강생 예약 취소/);
  assert.deepEqual([await change(4, 4, false), await change(4, 4, true)], [[], []]);
});

test("남은 회차 모자람 — 원장이 받고 누구 회차인지 적는다 · 담당까지 켜도 원장에게 한 통", async () => {
  reset({ students: [stu(51, 2), stu(52, 22)], games_short_notices: [] });
  rpcOut.portal_short_pools = [{ student_id: 51, trainer_id: 5, remaining: -3 }, { student_id: 52, trainer_id: 22, remaining: -1 }];
  const short = require("../games-short.cjs")({ sbSelect, sbInsert: async (t, r) => sbInsert(t, { notified_at: null, hold: false, cleared_at: null, ...r }), sbPatch, sbRpc, discordDM, notifyAssigned: true });
  await short.run();
  assert.deepEqual(staffDms(), [["t4", "가짜51 님 마감A 판수가 3판 모자라요 · 결제 안내해 주세요"], ["t22", "가짜52 님 판수가 1판 모자라요 · 결제 안내해 주세요"]]);
});

test("앱 안내문 — 담당이 목록에 있거나 그 사람이 신청했으면 원장이 받는다 · 안내문은 원장님과 일정을 맞춘다고 쓴다", async () => {
  const W = require("../welcome-guide.cjs");
  reset({ students: [stu(61, 5, { discord_id: null }), stu(62, null, { discord_id: null })], staff: [...STAFF, { id: 2, discord_id: "222222222222222222" }].filter((s) => s.discord_id !== "t2") });
  const ops = {};
  const w = W.createWelcome({ sbSelect, sbInsert, discordDM, opsGet: async (k) => ops[k] || null, opsSet: async (k, v) => { ops[k] = v; } });
  await w.run({ studentId: 61, trainerId: 5, kind: "판수" });
  await w.run({ studentId: 62, trainerId: null, requestedBy: "222222222222222222", kind: "판수" });
  assert.deepEqual(toOf(), ["t4", "t4"]);
  assert.match(W.welcomeText("가나"), /지금처럼 이무리 원장님과 디엠으로/);
});

test("안 닫은 수업 아침 알림 — 원장 것과 한 통에 · 진행 이름 · 쉬는 트레이너는 빼지만 목록에 있는 사람 몫은 원장에게", () => {
  const U = require("../unclosed-lessons.cjs");
  const r = (slotId, trainerId) => ({ slotId, trainerId, studentId: slotId, startAt: "2026-12-28T10:00:00Z", lessonType: "personal" });
  const staff = [...STAFF.map((s) => (s.id === 5 ? { ...s, active: false } : s)), { id: 30, name: "쉬는중", discord_id: "t30", active: false }];
  const m = U.byRecipient([r(1, 4), r(2, 5), r(3, 2), r(4, 22), r(5, 30)], staff);
  assert.deepEqual([...m].map(([to, l]) => [to, l.map((x) => x.slotId)]), [["t4", [1, 2, 3]], ["t22", [4]]]);
  const text = U.trainerDmText(m.get("t4"), { 1: "가", 2: "나", 3: "다" }, Date.parse("2026-12-30T00:00:00Z"));
  assert.match(text, /^닫지 않은 수업 3건이 있어요\n· 가 .*2일째\n· 나 .*2일째 · 진행 마감A\n· 다 .*진행 마감B/);
});

test("끝난 수업 벨 — 원장이 받는다 · 진행 이름 · 원장이 누를 수 없는 노쇼 단추는 뺀다", async () => {
  const B = require("../trainer-bot.cjs");
  const now = Date.now(), at = new Date(now - 3 * 3600_000).toISOString();
  reset({ students: [stu(71, 5), stu(72, 22)], trainer_slots: [slot(1, 5, { slot_start: at }), slot(2, 22, { slot_start: at })],
    slot_bookings: [1, 2].map((i) => ({ id: i, slot_id: i, student_id: 70 + i, status: "booked", duration_min: 60, games_held: 3, span_head_id: null })) });
  const targets = await B.bellTargets(sbSelect, now, "t4");
  assert.deepEqual(targets.map((t) => [t.trainerDiscordId, t.byName]), [["t4", "마감A"], ["t22", undefined]]);
  const sent = [];
  const bot = B.createTrainerBot({ bellTargets: async () => targets, stateGet: async (k) => (k === "trainer_bell" || /bell/i.test(k) ? { since: new Date(now - 86400_000).toISOString(), items: {} } : null),
    stateSet: async () => {}, sendDM: async (to, p) => { sent.push([to, p]); return true; }, now: () => now, log: { log() {}, error() {}, warn() {} } });
  await bot.bellTick();
  assert.deepEqual(sent.map(([to, p]) => [to, p.components[0].components.map((c) => c.label).includes("노쇼")]), [["t4", false], ["t22", true]]);
  assert.match(sent[0][1].content, /진행 마감A 수업 끝났어요/);
});

test("상담 — 30분 전 알림은 원장에게 · 아침 목록은 원장 전체 한 통뿐", async () => {
  const { createConsultCards } = require("../consult-cards.cjs");
  const run = async (nowIso, atIso) => {
    reset({ consults: [{ id: 40, kind: "consult", consult_type: "level_test", student_name: "가짜", trainer_id: 5, handler_id: 5, status: "scheduled", scheduled_at: atIso, duration_min: 60, source: "app", channel_msg_id: null, updated_at: atIso }], consult_cards: [], consult_digests: [] });
    await createConsultCards({ sbSelect, sbPatch, sbInsert, dm: discordDM, ownerDiscordId: "t4", now: () => Date.parse(nowIso), log: { log() {}, warn() {}, error() {} },
      getClient: () => ({ isReady: () => true, channels: { fetch: async () => ({ send: async () => ({ id: "m1" }), messages: { edit: async () => {}, delete: async () => {} } }) } }) }).tick();
    return toOf();
  };
  assert.deepEqual(await run("2026-11-03T06:00:00Z", "2026-11-03T06:20:00Z"), ["t4"]);
  assert.deepEqual(await run("2026-11-03T00:05:00Z", "2026-11-03T12:00:00Z"), ["t4"]);
});

test("등록 DM — 고른 이름이 목록에 있으면 원장님께 물어보라고 쓴다", () => {
  const { dmEnrolled } = require("../intake-cards.cjs");
  assert.match(dmEnrolled({ name: "가짜", trainer: closed.CLOSED[0].name, appUrl: null }), /궁금한 건 이무리 원장님께 편하게 물어보세요~$/);
  assert.match(dmEnrolled({ name: "가짜", trainer: "트레이너A", appUrl: null }), /궁금한 건 트레이너A 트레이너에게/);
});

test("server.js — 티어가 오른 분 · 안 닫은 수업 · 보류 알림도 같은 함수를 지난다", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i > 0, a); return src.slice(i, src.indexOf(b, i)); };
  const promo = cut("for (const p of statsRun.promotions) {", "statsRun.promoDelivery = promoDelivery");
  assert.match(promo, /closedTrainers\.noticeTo\(tr\)/); assert.match(promo, /users\.fetch\(to\)/); assert.doesNotMatch(promo, /fetch\(tr\.discord_id\)/);
  assert.match(cut("async function runUnclosedLessonsAlert", "\n}"), /unclosedLessons\.byRecipient\(rows, staff\)/);
  const hold = cut("async function runHoldDigest", "\n}");
  assert.match(hold, /closedTrainers\.noticeTo\(t\)/); assert.doesNotMatch(hold, /discordDM\(t\.discord_id/);
});

test("아무에게도 못 가는 알림 — 서버 기록에 까닭 한 줄 · 같은 까닭은 한 시간에 한 번 · 이름과 디스코드 번호는 안 적는다", async () => {
  const lines = [], log = { warn: (s) => lines.push(s) }, t = Date.now();
  for (const now of [t, t + 60_000, t + 3599_999, t + 3600_000]) assert.equal(closed.noticeMiss("시험 알림", closed.NO_OWNER, { log, now }), false);
  assert.deepEqual(lines, Array(2).fill("[notice] 못 보냄 · 시험 알림 · 원장 번호(MRI_OWNER_ID)가 비어 있음"));
  const warn = console.warn, got = []; console.warn = (s) => got.push(String(s));
  try {
    assert.equal(closed.noticeTo({ id: 77, name: "가짜 트레이너", discord_id: "" }), null);
    assert.equal(closed.noticeTo({ ...STAFF[2] }, ""), null);
  } finally { console.warn = warn; }
  assert.ok(got.some((s) => /직원 #77 몫 알림 · 디스코드 번호가 비어 있음/.test(s)), got.join());
  assert.ok(got.every((s) => !/가짜 트레이너|마감A|t5/.test(s)));
  const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.ok((srv.match(/closedTrainers\.NO_OWNER/g) || []).length >= 5, "원장에게 가는 글이 멈추는 곳마다 한 줄");
});
