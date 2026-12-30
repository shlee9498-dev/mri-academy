// node --test scripts/course-pass-api.test.cjs — 직강 시간권: DB 에 새 표와 함수가 있을 때 앱이 받는 값(docs/course-cancel-info.md)
//   규칙 셈은 DB 함수가 한다(되돌림 시험으로 따로 봤다). 여기서는 서버가 무엇을 넘기고 무엇을 그대로 돌려주는지만 본다.
//   함수가 아직 없는 DB 는 scripts/course-class.test.cjs 가 본다. 픽스처 값은 전부 가짜다. 10 = 시간으로 산 분 · 11 = 전에 산 회차.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { coursePass } = require("../course-pass.cjs");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";

let db = {}, rpcOut = {}, rpcArgs = [], dms = [];
const EMBED = { trainer_slots: "slot_id", courses: "course_id", course_sessions: "session_id" };
const hit = (v, e) => {
  if (e === "is.null") return v == null;
  if (e === "not.is.null") return v != null;
  if (e.startsWith("eq.")) return String(v) === e.slice(3);
  if (e.startsWith("neq.")) return v == null || String(v) !== e.slice(4);
  if (e.startsWith("in.(")) return e.slice(4, -1).split(",").includes(String(v));
  const m = /^(gte|gt|lte|lt)\.(.+)$/.exec(e); if (!m || v == null) return !m;
  const c = /T/.test(m[2]) ? Date.parse(v) - Date.parse(m[2]) : String(v).localeCompare(m[2]);
  return m[1] === "gte" ? c >= 0 : m[1] === "gt" ? c > 0 : m[1] === "lte" ? c <= 0 : c < 0;
};
const sbSelect = async (t, q) => {
  let lim = Infinity; const conds = [];
  for (const p of String(q).split("&")) {
    const i = p.indexOf("="), k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "limit") lim = Number(v); else if (!["select", "order", "offset", "or"].includes(k)) conds.push([k, v]);
  }
  return (db[t] || []).map((r) => { const o = { ...r }; for (const [e, fk] of Object.entries(EMBED)) if (r[fk] != null && db[e]) o[e] = db[e].find((x) => x.id === r[fk]) || null; return o; })
    .filter((r) => conds.every(([k, v]) => { const [a, b] = k.split("."); return hit(b ? r[a]?.[b] : r[a], v); })).slice(0, lim);
};
const sbRpc = async (fn, a) => {
  rpcArgs.push([fn, a]);
  if (rpcOut[fn] === undefined) throw Object.assign(new Error("supabase_rpc_404"), { status: 404, body: '{"code":"PGRST202"}' });
  return typeof rpcOut[fn] === "function" ? rpcOut[fn](a) : rpcOut[fn];
};
const deps = { sbSelect, sbRpc, sbInsert: async (_t, r) => ({ id: 9000, ...r }), sbPatch: async () => [], sbUpsert: async (_t, r) => r, sbDelete: async () => {},
  limit: () => (_q, _s, n) => n(), getUser: () => null, discordDM: async (to, text) => { dms.push([to, text]); return true; } };
const HOUR = 3600_000, START = new Date(Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR).toISOString();
const today = new Date(Date.now() + 9 * HOUR).toISOString().slice(0, 10);
const course = (id, student_id, units_total, o = {}) => ({ id, student_id, level: "중급반", scheme: "new", started_on: "2026-08-01", ended_on: null, status: "active", units_total, confirmed_units: 0, session_minutes: 180, trainer_id: 4, memo: null, ...o });
const reset = (o = {}) => {
  db = { staff: [{ id: 4, name: "원장", role: "owner", active: true, discord_id: "t4" }],
    students: [10, 11].map((id) => ({ id, name: `가짜${id}`, status: "active", trainer_id: 4, discord_id: `s${id}`, merged_into: null, pubg_name: null, level: null, carry_games: 0, created_at: "2025-01-01T00:00:00Z" })),
    courses: [course(1, 10, 2.67), course(2, 11, 4)], course_terms: [{ course_id: 1, origin: "pass", hours: 8, paid_on: "2027-01-09", paid_won: 99000, off_air: false, ends_on: "2099-07-08", from_games: null }],
    course_strikes: [], course_attendance: [], course_sessions: [], lesson_sessions: [], lesson_enrollments: [], payments: [], student_trainer_endings: [],
    trainer_slots: [{ id: 900, trainer_id: 4, slot_start: START, lesson_type: "course", capacity: 6, status: "open", duration_min: 360, course_level: null, created_at: "2026-10-01T00:00:00Z" }],
    slot_bookings: [], ...o };
  rpcOut = {}; rpcArgs = []; dms = [];
};
const argsOf = (fn) => rpcArgs.filter(([f]) => f === fn).map(([, a]) => a);

const app = express(); app.use(express.json()); reset();
const portal = require("../student-portal.cjs")(app, deps);
const trainer = require("../trainer-portal.cjs")(app, { ...deps, portal });
require("../booking-api.cjs")(app, { ...deps, portal, trainer });
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api`; await new Promise((r) => setTimeout(r, 25)); });
test.after(() => server.close());
const call = async (scope, id, p, method = "GET", body) => {
  const r = await fetch(`${base}/${scope}-portal${p}`, { method, headers: { "content-type": "application/json", "x-portal-secret": "test-portal-secret",
    "x-portal-session": portal.issueSession({ provider: "discord", pid: `${scope[0]}${id}`, sub: id, scope }, 3600) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const owner = (p, body) => call("trainer", 4, p, "POST", body);
const O = (k, id) => portal.opaqueId(k, id), S = (id) => O("student", id);
const err = (r) => [r.status, r.json?.error?.code];

for (const [name, path, slotId] of [["칸 없이", "/course-attendance", null], ["칸에서", null, 900]])
  test(`출석(${name}) — 사람마다 들은 시간을 받아 DB 로 넘기고, 실제로 빠진 분을 돌려준다`, async () => {
    reset();
    const p = path || `/slots/${O("slot", 900)}/attendance`, b = path ? { heldOn: today, startTime: "18:00", durationMin: 180 } : {};
    rpcOut.record_course_hours = { sessionId: 70, heldOn: today, level: null, alreadyRecorded: [], noShow: [],
      recorded: [{ studentId: 10, courseId: 1, unitsLeft: "2.34", overdrawn: false, deductMinutes: 60 }, { studentId: 11, courseId: 2, unitsLeft: "3.00", overdrawn: false }] };
    const r = await owner(p, { ...b, present: [S(10), S(11)], minutes: [{ studentId: S(10), minutes: 60 }] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const a = argsOf("record_course_hours")[0];
    assert.deepEqual([a.p_slot_id, a.p_present, a.p_minutes, a.p_mark_absent], [slotId, [10, 11], [{ studentId: 10, minutes: 60 }], slotId != null]);
    const [x, y] = r.json.recorded;
    assert.deepEqual([x.deductMinutes, x.minutesLeft, x.minutesTotal], [60, 420, 480]);
    assert.ok(!("deductMinutes" in y) && !("minutesLeft" in y), "전에 산 회차에는 분이 안 붙는다");
    assert.equal(argsOf("record_course_attendance").length, 0);

    rpcArgs = [];                                              // 틀린 값은 DB 까지 안 간다
    for (const minutes of [[{ studentId: S(10), minutes: 70 }], [{ studentId: S(10), minutes: 0 }], [{ studentId: S(10), minutes: "60" }], [{ studentId: S(12), minutes: 60 }],
      [{ studentId: S(10), minutes: 60 }, { studentId: S(10), minutes: 120 }], [{ studentId: S(10), minutes: 60, x: 1 }], { studentId: S(10), minutes: 60 }])
      assert.deepEqual(err(await owner(p, { ...b, present: [S(10), S(11)], minutes })), [400, "invalid_minutes"], JSON.stringify(minutes));
    assert.equal(argsOf("record_course_hours").length, 0);
    rpcOut.record_course_hours = { error: "invalid_minutes" };  // 남은 시간을 넘거나 전에 산 회차 분을 넣은 것은 DB 가 막는다
    assert.deepEqual(err(await owner(p, { ...b, present: [S(11)], minutes: [{ studentId: S(11), minutes: 60 }] })), [400, "invalid_minutes"]);
    await owner(p, { ...b, present: [S(10)] });
    assert.equal(argsOf("record_course_hours").at(-1).p_minutes, null, "안 보내면 처음 값은 DB 가 정한다");
  });

test("원장이 수강생 사정으로 취소 — 경고 번호와 빠진 분을 그대로 돌려준다 · 안 빠지면 둘 다 null", async () => {
  reset();
  const go = async (out, body = { late: "student" }) => {
    rpcOut.trainer_cancel_booking = { cancelled: true, gamesRestored: 0, studentId: 10, slotStart: START, lessonType: "course", durationMin: 180, lateWindow: false, lateCharged: 0, ...out };
    const r = await owner(`/bookings/${O("booking", 50)}/cancel`, body);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return ["warningNo" in r.json, r.json.warningNo ?? null, r.json.deductMinutes ?? null, r.json.lateCharged];
  };
  assert.deepEqual(await go({ warningNo: null, deductMinutes: null }), [true, null, null, 0]);
  assert.deepEqual(await go({ warningNo: 3, deductMinutes: 60 }), [true, 3, 60, 0]);
  assert.equal(argsOf("trainer_cancel_booking")[0].p_late, "student");
  assert.deepEqual(await go({}, {}), [false, null, null, 0], "우리 사정이면 값이 없다");
  rpcOut.trainer_cancel_booking = { error: "already_started" };
  assert.deepEqual(err(await owner(`/bookings/${O("booking", 50)}/cancel`, { late: "student" })), [409, "already_started"]);
});

test("반 명단에 고를 수 있는 시간 — 연 길이와 남은 시간 가운데 작은 쪽 · 전에 산 회차에는 없다 · 취소 값은 DB 가 준 그대로", async () => {
  reset();
  const info = { newRule: true, until: "a", warnUntil: "b", ifNow: "free", warningNo: null, deductMinutes: null, noShowMinutes: 60, nextChangeAt: "a" };
  rpcOut.course_cancel_infos = (a) => a.p_items.map((x) => (x.studentId === 10 ? { ...info, courseId: 1, slotId: 900 } : { error: "no_course" }));
  const r = await call("trainer", 4, `/course-classes?slotId=${O("slot", 900)}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const of = (id) => r.json.students.find((s) => s.studentKey === S(id)).courses[0];
  assert.deepEqual([of(10).hourly, of(10).cancelInfo, of(10).minutesLeft], [{ defaultMinutes: 180, maxMinutes: 360 }, info, 480]);
  assert.ok(!("hourly" in of(11)) && !("cancelInfo" in of(11)) && !("minutesLeft" in of(11)));
});

test("전에 산 회차 안내 — 1시간 칸이면 같은 날 세 시간까지 1회 · 긴 칸이면 시간으로 바꾸라는 말은 1월 9일부터 · 개인레슨 칸과 시간으로 산 분에게는 없다", async (t) => {
  let at;
  t.mock.method(Date, "now", () => Date.parse(at));
  const note = async (duration_min, capacity, now) => {
    at = now;
    reset();
    Object.assign(db.trainer_slots.find((s) => s.id === 900), { duration_min, capacity });
    rpcOut.course_cancel_infos = (a) => a.p_items.map((x) => ({ newRule: false, until: "a", warnUntil: null, ifNow: "free", warningNo: null, deductMinutes: null, noShowMinutes: 0, nextChangeAt: "a", courseId: x.courseId, slotId: 900 }));
    const r = await call("trainer", 4, `/course-classes?slotId=${O("slot", 900)}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const of = (id) => r.json.students.find((s) => s.studentKey === S(id)).courses[0].unitNote ?? null;
    assert.equal(of(10), null, "시간으로 산 분");
    return of(11);
  };
  const before = "2027-01-08T23:59:59+09:00", after = "2027-01-09T00:00:00+09:00";
  for (const now of [before, after]) {
    assert.equal(await note(60, 3, now), "전에 산 회차는 1시간 칸을 같은 날 세 시간까지 들어도 1회예요. 네 번째 시간부터 1회가 더 빠져요");
    assert.equal(await note(60, 1, now), null);
  }
  for (const min of [90, 180, 210]) {
    assert.equal(await note(min, 3, before), "전에 산 회차라 1시간만 들어도 1회가 빠져요");
    assert.equal(await note(min, 3, after), "전에 산 회차라 1시간만 들어도 1회가 빠져요. 시간으로 바꾸면 1시간만 빠져요");
  }
});

test("수강생이 취소 — 실제로 된 경고와 빠진 분", async () => {
  reset({ slot_bookings: [{ id: 50, slot_id: 900, student_id: 10, status: "booked", games_held: 0, duration_min: null, span_head_id: null, booked_at: START, cancelled_at: null, course_id: 1 }] });
  rpcOut.cancel_booking = { cancelled: true, gamesRestored: 0, newRule: true, warningNo: 2, deductMinutes: null };
  const r = await call("student", 10, `/bookings/${O("booking", 50)}`, "DELETE");
  assert.deepEqual([r.status, r.json.warningNo, r.json.deductMinutes], [200, 2, null], JSON.stringify(r.json));
});

test("원장이 출석을 취소 — 기본은 안 빠진다 · 안 온 것이면 불참 규칙대로 · 전에 산 회차에는 분이 안 붙는다 · 함수가 없으면 전 함수", async () => {
  reset();
  const go = (body) => owner(`/course-attendance/${O("course_attendance", 26)}/cancel`, { reason: "잘못 누름", ...body });
  const out = (o) => ({ cancelled: true, attendanceId: 26, courseId: 1, studentId: 10, heldOn: today, unitsLeft: "2.67", deductMinutes: 0, ...o });
  rpcOut.cancel_course_hours = out();
  const ours = await go({});
  assert.deepEqual([ours.status, ours.json.deductMinutes, ours.json.minutesLeft], [200, 0, 480], JSON.stringify(ours.json));
  assert.equal(argsOf("cancel_course_hours")[0].p_no_show, false);
  rpcOut.cancel_course_hours = out({ unitsLeft: "2.34", deductMinutes: 60 });
  const absent = await go({ noShow: true });
  assert.deepEqual([absent.json.deductMinutes, absent.json.minutesLeft, argsOf("cancel_course_hours")[1].p_no_show], [60, 420, true]);
  for (const noShow of ["true", 1, null]) assert.deepEqual(err(await go({ noShow })), [400, "invalid_body"]);
  assert.equal(argsOf("cancel_course_hours").length, 2);
  rpcOut.cancel_course_hours = out({ courseId: 2, studentId: 11, unitsLeft: "4.00" });
  assert.ok(!("deductMinutes" in (await go({})).json));
  assert.equal(argsOf("cancel_course_attendance").length, 0);
});

test("새 함수가 아직 없으면 — 분을 보낸 출석은 아무것도 안 쓰고 400 · 안 보내면 전 함수로 적는다", async () => {
  reset();
  rpcOut.record_course_attendance = { sessionId: 70, heldOn: today, level: null, alreadyRecorded: [], noShow: [], recorded: [{ studentId: 11, courseId: 2, unitsLeft: "3.00" }] };
  const b = { heldOn: today, present: [S(11)] };
  assert.deepEqual(err(await owner("/course-attendance", { ...b, minutes: [{ studentId: S(11), minutes: 60 }] })), [400, "invalid_minutes"]);
  assert.equal(argsOf("record_course_attendance").length, 0);
  assert.equal((await owner("/course-attendance", b)).status, 200);
  assert.ok(!("p_minutes" in argsOf("record_course_attendance")[0]));
});

// 산 방식(courseOrigin) — 예약 칸, 열린 칸, 다음 수업, 예약 응답에 같은 값. 없으면 "없음"
const originOf = async (origin, { newRule = origin === "pass", courseId = 1, broken = false } = {}) => {
  const bk = { id: 50, slot_id: 900, student_id: 10, status: "booked", games_held: 0, duration_min: null, span_head_id: null, booked_at: START, cancelled_at: null, course_id: 1 };
  const got = [];
  for (const booked of [true, false]) {
    reset({ slot_bookings: booked ? [bk] : [] });
    if (origin === null) db.course_terms = []; else db.course_terms[0].origin = origin;
    if (broken) Object.defineProperty(db, "course_terms", { get() { throw Object.assign(new Error("supabase_500"), { status: 500 }); } });
    rpcOut.course_cancel_infos = (a) => a.p_items.map(() => ({ newRule, until: "a", warnUntil: null, ifNow: "free", warningNo: null, deductMinutes: null, noShowMinutes: 0, nextChangeAt: "a", courseId, slotId: 900 }));
    rpcOut.book_course_slot = { bookingId: 51, courseId: 1, unitsLeft: "2.67", lessonType: "course" };
    const av = await call("student", 10, "/availability?weeks=2");
    const other = booked ? (await call("student", 10, "/summary")).json.nextBooking : (await call("student", 10, "/bookings", "POST", { slotId: O("slot", 900) })).json;
    for (const o of [av.json.slots[0], other]) {
      assert.equal(o.cancelInfo.newRule, newRule);
      assert.ok(!("courseOrigin" in o.cancelInfo), "cancelInfo 모양은 그대로다");
      got.push("courseOrigin" in o ? o.courseOrigin : "없음");
    }
  }
  assert.equal(new Set(got).size, 1, got.join(" "));
  return got[0];
};
test("수강생 앱의 산 방식 — 전에 산 회차 units · 바꾼 시간 converted · 새 시간권 pass", async () => {
  assert.equal(await originOf(null), "units");
  assert.equal(await originOf("converted"), "converted");
  assert.equal(await originOf("pass"), "pass");
});
test("수강생 앱의 산 방식 — 확실하지 않으면 키가 없다(표를 못 읽음 · 표가 없음 · 강의를 모름 · 모르는 값 · 취소 규칙과 안 맞음)", async () => {
  const quiet = console.error; console.error = () => {};
  try { assert.equal(await originOf("converted", { broken: true }), "없음"); } finally { console.error = quiet; }
  assert.equal(await originOf(null, { courseId: null }), "없음");
  assert.equal(await originOf("gift"), "없음");
  assert.equal(await originOf(null, { newRule: true }), "없음");
  assert.equal(await originOf("pass", { newRule: false }), "없음");
  const { originKeys } = coursePass({ sbRpc, sbSelect: async () => { throw Object.assign(new Error("x"), { status: 404, body: "PGRST205" }); } });
  assert.deepEqual(await originKeys([{ info: { newRule: false }, courseId: 1 }, null]), [{}, {}]);
});
test("트레이너 앱 응답에는 산 방식이 없다", async () => {
  reset({ slot_bookings: [{ id: 50, slot_id: 900, student_id: 10, status: "booked", games_held: 0, duration_min: null, span_head_id: null, booked_at: START, cancelled_at: null, course_id: 1 }] });
  rpcOut.course_cancel_infos = (a) => a.p_items.map(() => ({ newRule: true, until: "a", warnUntil: null, ifNow: "free", warningNo: null, deductMinutes: null, noShowMinutes: 60, nextChangeAt: "a", courseId: 1, slotId: 900 }));
  for (const p of ["/slots", `/course-classes?slotId=${O("slot", 900)}`]) {
    const r = await call("trainer", 4, p), text = JSON.stringify(r.json);
    assert.equal(r.status, 200, text);
    assert.ok(text.includes("cancelInfo") && !text.includes("courseOrigin"), p);
  }
});

test("수강생 앱 — 예약 칸, 다음 수업, 예약 응답에 취소 값과 남은 분이 온다 · 시간이 모자라면 보여 줄 말", async () => {
  const bk = { id: 50, slot_id: 900, student_id: 10, status: "booked", games_held: 0, duration_min: null, span_head_id: null, booked_at: START, cancelled_at: null, course_id: 1 };
  const info = { newRule: true, until: "a", warnUntil: "b", ifNow: "free", warningNo: null, deductMinutes: null, noShowMinutes: 60, nextChangeAt: "a" };
  const infos = (a) => a.p_items.map(() => ({ ...info, courseId: 1, slotId: 900 }));
  reset({ slot_bookings: [bk] });
  rpcOut.course_cancel_infos = infos;
  const av = await call("student", 10, "/availability?weeks=2"), sm = await call("student", 10, "/summary");
  assert.deepEqual([av.status, sm.status], [200, 200], JSON.stringify([av.json, sm.json]).slice(0, 400));
  const found = (o) => (o && typeof o === "object" ? [...(o.cancelInfo ? [o.cancelInfo] : []), ...Object.values(o).flatMap(found)] : []);
  assert.deepEqual(found(av.json)[0], info);
  assert.deepEqual(sm.json.nextBooking.cancelInfo, info);

  reset(); rpcOut.course_cancel_infos = infos;
  rpcOut.book_course_slot = { bookingId: 51, courseId: 1, unitsLeft: "2.67", lessonType: "course" };
  const ok = await call("student", 10, "/bookings", "POST", { slotId: O("slot", 900) });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual([ok.json.cancelInfo, ok.json.minutesLeft, ok.json.minutesTotal], [info, 480, 480]);
  const said = [];
  for (const solo of [false, true]) {
    rpcOut.book_course_slot = { error: "hours_short", solo };
    const r = await call("student", 10, "/bookings", "POST", { slotId: O("slot", 900) });
    assert.deepEqual(err(r), [409, "hours_short"]);
    said.push(r.json.error.message);
  }
  assert.ok(said[0] && said[1] && said[0] !== said[1], JSON.stringify(said));
  rpcOut.book_course_slot = { error: "pass_refunded" };
  const gone = await call("student", 10, "/bookings", "POST", { slotId: O("slot", 900) });
  assert.deepEqual([...err(gone), /환불한 시간권/.test(gone.json.error.message)], [409, "pass_refunded", true]);
  // 규칙을 못 정하면 칸을 아예 안 보낸다
  reset({ slot_bookings: [bk] });
  assert.equal(found((await call("student", 10, "/summary")).json).length, 0);
});
