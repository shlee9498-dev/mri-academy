// node --test scripts/jarvis-lessons.test.cjs — 자비스 수업 자동 개폐(jarvis-lessons.cjs · Item #105)
//   진짜 라우트를 가짜 PostgREST 위에 띄운다. 가짜 DB 함수는 앱이 쓰는 함수(record_course_attendance · record_lesson_from_booking ·
//   cancel_course_attendance · open_course_slot · book_course_slot …)의 상태 전이만 흉내 낸다.
//   픽스처 값은 전부 가짜다(실제 이름 · id · 디스코드 id 금지). 시각은 KST 2026-12-05(토) 10:00 으로 고정한다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";

const { mountJarvisLessons, readEvidence, attendeeMatches, reviewText, planClose } = require("../jarvis-lessons.cjs");

const T = (s) => Date.parse(`${s}+09:00`);
const ISO = (s) => new Date(T(s)).toISOString();
const NOW = T("2026-12-05T10:00");
const KEY = "test-owner-key-0123456789";

// ── 가짜 PostgREST ──
function match(v, expr) {
  if (expr === "is.null") return v == null;
  if (expr === "not.is.null") return v != null;
  const i = expr.indexOf(".");
  const op = expr.slice(0, i), arg = expr.slice(i + 1);
  const isTime = (x) => /^\d{4}-\d{2}-\d{2}T/.test(String(x));
  const cmp = (a, b) => (isTime(a) || isTime(b) ? Date.parse(a) - Date.parse(b) : typeof a === "number" ? a - Number(b) : String(a).localeCompare(String(b)));
  if (op === "neq") return v == null || String(v) !== arg;
  if (v == null) return false;
  switch (op) {
    case "eq": return isTime(v) && isTime(arg) ? Date.parse(v) === Date.parse(arg) : String(v) === arg;
    case "in": return arg.slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(v));
    case "gte": return cmp(v, arg) >= 0;
    case "gt": return cmp(v, arg) > 0;
    case "lt": return cmp(v, arg) < 0;
    case "lte": return cmp(v, arg) <= 0;
    default: throw new Error(`fake: 모르는 연산 ${expr}`);
  }
}
function parseQuery(q) {
  let cols = null, limit = Infinity, desc = false;
  const filters = [];
  for (const p of q.split("&")) {
    if (!p) continue;
    const i = p.indexOf("=");
    const k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "select") cols = v.split(",");
    else if (k === "limit") limit = Number(v);
    else if (k === "order") desc = /desc/.test(v);
    else filters.push([k, v]);
  }
  return { cols, limit, desc, filters };
}
let db = {}, nextId = 1000;
const calls = { rpc: [] };
async function sbSelect(table, query) {
  if (!db[table]) throw Object.assign(new Error("supabase_select_404 PGRST205"), { status: 404, body: "PGRST205" });
  const { cols, limit, desc, filters } = parseQuery(query);
  const val = (r, k) => { const m = k.split(/->>?/); return m.length > 1 ? r[m[0]]?.[m[1]] : r[k]; };
  let rows = db[table].filter((r) => filters.every(([k, v]) => match(val(r, k), v)));
  if (desc) rows = [...rows].sort((a, b) => b.id - a.id);
  return rows.slice(0, limit).map((r) => {
    if (!cols) return { ...r };
    return Object.fromEntries(cols.map((c) => { if (!(c in r)) throw new Error(`fake: 없는 칸 ${table}.${c}`); return [c, r[c]]; }));
  });
}
async function sbInsert(table, row) {
  const out = { id: nextId++, created_at: new Date(NOW).toISOString(), ...row };
  (db[table] = db[table] || []).push(out);
  return out;
}
async function sbPatch(table, filter, patch) {
  const { filters } = parseQuery(filter);
  const hit = (db[table] || []).filter((r) => filters.every(([k, v]) => match(r[k], v)));
  for (const r of hit) Object.assign(r, patch);
  return hit.map((r) => ({ ...r }));
}
const slotOf = (id) => db.trainer_slots.find((s) => s.id === id);
const courseOf = (sid) => db.courses.find((c) => c.student_id === sid && c.status === "active");
const rpc = {
  open_course_slot: (a) => {
    const s = Date.parse(a.p_start), e = s + a.p_span_min * 60_000;
    if (db.trainer_slots.some((x) => x.trainer_id === a.p_trainer_id && x.status !== "cancelled"
      && Date.parse(x.slot_start) < e && s < Date.parse(x.slot_start) + x.duration_min * 60_000)) return { error: "slot_taken" };
    const row = { id: nextId++, trainer_id: a.p_trainer_id, slot_start: a.p_start, duration_min: a.p_span_min, lesson_type: "course", capacity: a.p_capacity, status: "open", course_level: a.p_level };
    db.trainer_slots.push(row);
    return { created: 1, firstId: row.id, durationMin: a.p_span_min };
  },
  open_trainer_slots: (a) => {
    const row = { id: nextId++, trainer_id: a.p_trainer_id, slot_start: a.p_start, duration_min: a.p_span_min, lesson_type: a.p_lesson_type, capacity: 1, status: "open", course_level: null };
    db.trainer_slots.push(row);
    return { created: 1, firstId: row.id, durationMin: a.p_span_min };
  },
  book_course_slot: (a) => {
    const c = courseOf(a.p_student_id);
    if (!c) return { error: "no_course" };
    if (db.slot_bookings.some((b) => b.slot_id === a.p_slot_id && b.student_id === a.p_student_id)) return { error: "already_booked" };
    const row = { id: nextId++, slot_id: a.p_slot_id, student_id: a.p_student_id, status: "booked", games_held: 0, duration_min: null, span_head_id: null };
    db.slot_bookings.push(row);
    return { bookingId: row.id, gamesHeld: 0, courseId: c.id, unitsLeft: 8 };
  },
  book_slot_trainer: (a) => {
    const row = { id: nextId++, slot_id: a.p_slot_id, student_id: a.p_student_id, status: "booked", games_held: 5, duration_min: a.p_duration_min, span_head_id: null };
    db.slot_bookings.push(row);
    return { bookingId: row.id, gamesHeld: 5 };
  },
  record_course_attendance: (a) => {
    const slot = slotOf(a.p_slot_id);
    if (slot.trainer_id !== a.p_trainer_id) return { error: "scope_denied" };
    let ses = db.course_sessions.find((s) => s.slot_id === slot.id);
    if (!ses) { ses = { id: nextId++, slot_id: slot.id, held_on: "2026-12-04" }; db.course_sessions.push(ses); }
    const recorded = [];
    for (const sid of a.p_present) {
      const c = courseOf(sid);
      if (db.course_attendance.some((x) => x.session_id === ses.id && x.course_id === c.id && x.status === "done")) continue;
      db.course_attendance.push({ id: nextId++, session_id: ses.id, course_id: c.id, status: "done", units: 1 });
      recorded.push({ studentId: sid, courseId: c.id, unitsLeft: 7, overdrawn: false });
    }
    for (const b of db.slot_bookings) if (b.slot_id === slot.id && a.p_present.includes(b.student_id) && ["booked", "pending_review"].includes(b.status)) b.status = "done";
    return { sessionId: ses.id, heldOn: ses.held_on, recorded, alreadyRecorded: [], noShow: [] };
  },
  record_lesson_from_booking: (a) => {
    const b = db.slot_bookings.find((x) => x.id === a.p_booking_id);
    const slot = slotOf(b.slot_id);
    if (slot.trainer_id !== a.p_trainer_id) return { error: "scope_denied" };
    if (!["booked", "pending_review"].includes(b.status)) return { already: b.status };
    const games = a.p_games ?? b.games_held;
    const ls = { id: nextId++, student_id: b.student_id, trainer_id: slot.trainer_id, played_at: "2026-12-04", games, created_by: "portal", settled_period: null, lesson_enrollment_id: null };
    db.lesson_sessions.push(ls);
    b.status = "done";
    return { recorded: true, games, playedAt: ls.played_at, sessionId: ls.id, remainingAfter: 10, remainingWasShort: false };
  },
  cancel_course_attendance: (a) => {
    const att = db.course_attendance.find((x) => x.id === a.p_attendance_id);
    if (!att) return { error: "not_found" };
    if (att.status !== "done") return { error: "already_cancelled" };
    att.status = "cancelled";
    const ses = db.course_sessions.find((s) => s.id === att.session_id);
    const sid = db.courses.find((c) => c.id === att.course_id).student_id;
    for (const b of db.slot_bookings) if (b.slot_id === ses.slot_id && b.student_id === sid && b.status === "done") b.status = "no_show";
    return { cancelled: true, attendanceId: att.id, courseId: att.course_id, studentId: sid, unitsLeft: 8 };
  },
};
async function sbRpc(fn, args) { calls.rpc.push([fn, args]); if (!rpc[fn]) throw new Error(`fake: 모르는 함수 ${fn}`); return rpc[fn](args); }

const tokenOf = (req) => (req.headers.authorization || "").replace(/^Bearer /, "");
const held = [];
const app = express();
app.use(express.json());
mountJarvisLessons(app, {
  sbSelect, sbInsert, sbPatch, sbRpc,
  getUser: (req) => (tokenOf(req) === "owner-token" ? { id: "900000000000000001", isStaff: true } : tokenOf(req) === "staff-token" ? { id: "900000000000000002", isStaff: true } : null),
  reqOwner: (req) => (tokenOf(req) === "owner-token" ? { id: "900000000000000001" } : tokenOf(req) === "staff-token" ? false : null),
  ownerKey: () => KEY, now: () => NOW, onHeld: (x) => { held.push(x); return true; },
});
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
async function call(method, path, body, headers = { "x-admin-key": KEY }) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
}

// ── 픽스처 — 원장(staff 1) · 트레이너(staff 2) · 직강생 2명(11 · 12) · 예약 없이 온 직강생 13 · 개인 수강생 14 ──
function seed() {
  nextId = 1000; calls.rpc.length = 0;
  db = {
    staff: [
      { id: 1, name: "원장", role: "owner", active: true, discord_id: "900000000000000001" },
      { id: 2, name: "코치", role: "trainer", active: true, discord_id: "900000000000000002" },
    ],
    students: [
      { id: 11, name: "가수강", pubg_name: "Ga_PUBG", discord_nick: "가닉", discord_id: "700000000000000011", status: "active" },
      { id: 12, name: "나수강", pubg_name: "Na_PUBG", discord_nick: "나닉", discord_id: "700000000000000012", status: "active" },
      { id: 13, name: "다수강", pubg_name: "Da_PUBG", discord_nick: "다닉", discord_id: "700000000000000013", status: "active" },
      { id: 14, name: "라수강", pubg_name: "Ra_PUBG", discord_nick: "라닉", discord_id: "700000000000000014", status: "active" },
    ],
    courses: [
      { id: 21, student_id: 11, status: "active" }, { id: 22, student_id: 12, status: "active" }, { id: 23, student_id: 13, status: "active" },
    ],
    trainer_slots: [
      { id: 301, trainer_id: 1, slot_start: ISO("2026-12-04T17:30"), duration_min: 180, lesson_type: "course", capacity: 3, status: "open", course_level: null },
      { id: 302, trainer_id: 2, slot_start: ISO("2026-12-03T20:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", course_level: null },
      { id: 303, trainer_id: 1, slot_start: ISO("2026-12-04T13:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", course_level: null },
      { id: 304, trainer_id: 1, slot_start: ISO("2026-12-02T21:00"), duration_min: 120, lesson_type: "participate", capacity: 4, status: "open", course_level: null },
    ],
    slot_bookings: [
      { id: 501, slot_id: 301, student_id: 11, status: "booked", games_held: 0, duration_min: null, span_head_id: null },
      { id: 502, slot_id: 301, student_id: 12, status: "booked", games_held: 0, duration_min: null, span_head_id: null },
      { id: 503, slot_id: 302, student_id: 14, status: "booked", games_held: 5, duration_min: 60, span_head_id: null },
      { id: 504, slot_id: 303, student_id: 14, status: "booked", games_held: 5, duration_min: 60, span_head_id: null },
      { id: 505, slot_id: 304, student_id: 14, status: "booked", games_held: 0, duration_min: null, span_head_id: null },
    ],
    course_sessions: [], course_attendance: [], lesson_sessions: [], lesson_reviews: [], admin_audit: [], period_locks: [],
  };
}

const EVIDENCE = {
  recording_file: "D:/rec/2026-12-04 17-00-52.mkv", duration_min: 193,
  summary_bullets: ["1판: 정보 하나 · 생각 하나 · 제안 하나를 한 줄로 말하기", "6판: 차를 끝까지 올려서 쓰기"],
  homework: "브리핑 한 줄 연습", attended_students: ["가수강", "Da_PUBG"],
};

// ── 순수 함수 ──
test("readEvidence · attendeeMatches · reviewText", () => {
  assert.equal(readEvidence({ nope: 1 }), null);
  assert.equal(readEvidence({ summary_bullets: [""] }), null);
  assert.deepEqual(readEvidence(undefined).attended, []);
  const st = { id: 11, name: "가수강", pubg_name: "Ga_PUBG", discord_nick: "가닉", discord_id: "700000000000000011", status: "active" };
  assert.ok(attendeeMatches("ga_pubg", st));
  assert.ok(attendeeMatches(" 가 수강 ", st));
  assert.ok(attendeeMatches(11, st));
  assert.ok(attendeeMatches("700000000000000011", st));
  assert.ok(attendeeMatches({ discordId: "700000000000000011" }, st));
  assert.ok(!attendeeMatches("나수강", st));
  const r = reviewText("course", T("2026-12-04T17:30"), readEvidence(EVIDENCE));
  assert.equal(r.title, "12/4(금) 직강 복기");
  assert.match(r.body, /숙제: 브리핑 한 줄 연습/);
  assert.equal(reviewText("course", T("2026-12-04T17:30"), readEvidence({})), null);
});

// ⑥ 인증
test("인증 — 헤더 없음 401 · 틀린 키 403 · 오너 아닌 스태프 403 · 오너 JWT · 키 통과", async () => {
  seed();
  assert.equal((await call("GET", "/api/jarvis/lessons/unclosed", undefined, {})).status, 401);
  assert.equal((await call("GET", "/api/jarvis/lessons/unclosed", undefined, { "x-admin-key": "wrong" })).status, 403);
  assert.equal((await call("GET", "/api/jarvis/lessons/unclosed", undefined, { authorization: "Bearer staff-token" })).status, 403);
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-close", { slotId: 301 }, {})).status, 401);
  assert.equal((await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 501, reason: "노쇼" }, { "x-admin-key": "wrong" })).status, 403);
  assert.equal((await call("GET", "/api/jarvis/lessons/unclosed", undefined, { authorization: "Bearer owner-token" })).status, 200);
  assert.equal((await call("GET", "/api/jarvis/lessons/unclosed")).status, 200);
  assert.equal(calls.rpc.length, 0);
});

// ⑤ 닫지 않은 수업 조회
test("unclosed — 담당 · 정산 영향 · 자동 닫기 가능 여부", async () => {
  seed();
  const r = await call("GET", "/api/jarvis/lessons/unclosed");
  assert.equal(r.status, 200);
  assert.equal(r.body.count, 5);
  const by = Object.fromEntries(r.body.items.map((i) => [i.bookingId, i]));
  assert.equal(by[501].autoClose, "allowed");
  assert.equal(by[501].settlementImpact, "owner_self");
  assert.equal(by[501].studentName, "가수강");
  assert.equal(by[503].autoClose, "blocked_trainer_payout");
  assert.equal(by[503].settlementImpact, "trainer_payout");
  assert.equal(by[503].trainerName, "코치");
  assert.equal(by[505].autoClose, "manual_group");
  assert.equal(r.body.autoClosable, 3);
});

// ② 원장 직강 자동 완료 + 복기 저장
test("auto-close — 원장 직강: 근거에 있는 예약자만 출석 · 복기 · 감사 · 예약 없는 참석자는 보고만", async () => {
  seed();
  const dry = await call("POST", "/api/jarvis/lessons/auto-close", { startAt: ISO("2026-12-04T17:05"), evidence: EVIDENCE, dryRun: true });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.slotId, 301);
  assert.equal(calls.rpc.length, 0);                                             // dryRun 은 쓰지 않는다

  const r = await call("POST", "/api/jarvis/lessons/auto-close", { startAt: ISO("2026-12-04T17:05"), evidence: EVIDENCE });
  assert.equal(r.status, 200);
  assert.equal(r.body.closed, 1);
  const by = Object.fromEntries(r.body.results.map((x) => [x.bookingId, x]));
  assert.equal(by[501].action, "closed");
  assert.equal(by[501].outcome, "attended");
  assert.equal(by[502].action, "not_in_evidence");                               // 근거에 없는 예약자는 노쇼로도 안 바꾼다
  assert.deepEqual(r.body.unbookedAttendees, ["Da_PUBG"]);                       // 예약 없이 온 직강생 — 출석 미기입
  const [fn, args] = calls.rpc[0];
  assert.equal(fn, "record_course_attendance");
  assert.deepEqual(args.p_present, [11]);
  assert.equal(args.p_trainer_id, 1);
  assert.equal(args.p_same_day_ok, false);
  assert.equal(args.p_actor, "staff:1");
  assert.equal(db.slot_bookings.find((b) => b.id === 501).status, "done");
  assert.equal(db.slot_bookings.find((b) => b.id === 502).status, "booked");
  assert.equal(db.course_attendance.filter((a) => a.status === "done").length, 1);
  assert.equal(db.trainer_slots.find((s) => s.id === 301).status, "closed");      // 끝난 직강 칸은 닫는다(앱과 같다)
  const rv = db.lesson_reviews[0];
  assert.equal(rv.author_role, "trainer");
  assert.equal(rv.anchor_kind, "course");
  assert.equal(rv.student_id, 11);
  assert.equal(rv.status, "published");
  assert.match(rv.body, /차를 끝까지 올려서 쓰기/);
  assert.ok(db.admin_audit.some((a) => a.action === "jarvis.auto_close" && a.target === "slot_bookings:501"));

  // 같은 근거로 다시 불러도 두 번 기록 · 두 번 복기하지 않는다(멱등)
  const again = await call("POST", "/api/jarvis/lessons/auto-close", { slotId: 301, evidence: EVIDENCE });
  assert.equal(again.status, 200);
  assert.equal(again.body.closed, 0);
  assert.equal(db.course_attendance.filter((a) => a.status === "done").length, 1);
  assert.equal(db.lesson_reviews.length, 1);
});

test("auto-close — 원장 개인 레슨은 앱 「완료」와 같은 함수(record_lesson_from_booking · p_source app)", async () => {
  seed();
  const r = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 504, evidence: { attended_students: [14], summary_bullets: ["자기장 끝 운영"] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.results[0].outcome, "recorded");
  const [fn, args] = calls.rpc[0];
  assert.equal(fn, "record_lesson_from_booking");
  assert.equal(args.p_source, "app");
  assert.equal(args.p_games, null);                                              // 선차감분 그대로
  assert.equal(db.lesson_reviews[0].anchor_kind, "lesson");
});

test("auto-close — 같은 날 기록이 그룹 레슨 것뿐이면 개인 레슨을 닫지 않고 원장에게 한 번 알린다", async () => {
  seed(); held.length = 0;
  db.lesson_sessions.push({ id: 700, student_id: 14, trainer_id: 1, played_at: "2026-12-04", games: 3, created_by: "portal" });
  db.admin_audit.push({ id: 1, action: "group.session", target: "lesson_sessions:700", detail: { rule: "match" } });
  for (let i = 0; i < 2; i++) {
    const r = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 504, evidence: { attended_students: [14] } });
    assert.deepEqual([r.status, r.body.closed, r.body.results[0].action, r.body.results[0].reason], [200, 0, "suggested_review", "same_day_group"]);
  }
  assert.deepEqual([calls.rpc.length, db.slot_bookings.find((b) => b.id === 504).status, held.length, held[0].bookingId], [0, "booked", 1, 504]);
  // 그룹 표시(group.session)가 빠진 날에도 닫지 않고 원장에게 알린다
  seed(); held.length = 0;
  db.lesson_sessions.push({ id: 701, student_id: 14, trainer_id: 1, played_at: "2026-12-04", games: 3, created_by: "portal" });
  db.admin_audit.push({ id: 2, action: "group.matches", target: "slot_bookings:505", detail: { student_id: 14, trainer_id: 1, played_at: "2026-12-04", booking_ids: [505] } });
  const r2 = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 504, evidence: { attended_students: [14] } });
  assert.deepEqual([r2.status, r2.body.closed, r2.body.results[0].action, r2.body.results[0].reason], [200, 0, "suggested_review", "same_day_unmarked"]);
  assert.deepEqual([calls.rpc.length, db.slot_bookings.find((b) => b.id === 504).status, held.length], [0, "booked", 1]);
});

// ③ 타 트레이너 유료 차감 기본 차단
test("auto-close — 다른 트레이너 칸은 기본 차단(suggested_review · 쓰기 0)", async () => {
  seed();
  const r = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 503, evidence: { attended_students: ["라수강"] } });
  assert.equal(r.status, 200);
  assert.equal(r.body.settlementImpact, "trainer_payout");
  assert.equal(r.body.closed, 0);
  assert.equal(r.body.results[0].action, "suggested_review");
  assert.equal(r.body.results[0].reason, "trainer_payout_guard");
  assert.equal(calls.rpc.length, 0);
  assert.equal(db.slot_bookings.find((b) => b.id === 503).status, "booked");
  assert.equal(db.admin_audit.length, 0);
  // 그룹 칸도 Phase 1 에서는 사람 몫
  const g = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 505, evidence: { attended_students: ["라수강"] } });
  assert.equal(g.body.results[0].reason, "group_manual");
  assert.equal(calls.rpc.length, 0);
  // 근거(참석자)가 없으면 닫지 않는다
  const e = await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 504, evidence: {} });
  assert.equal(e.body.results[0].reason, "evidence_missing");
  assert.equal(calls.rpc.length, 0);
  // 형식 오류
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-close", { slotId: 301, bookingId: 501 })).status, 400);
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-close", { slotId: 301, evidence: { x: 1 } })).body.error.code, "invalid_evidence");
});

// ④ 되돌리기
test("reopen — 직강: 출석 취소 · 예약 다시 열기 · 칸 다시 열기 · 복기 숨김 · 두 번 불러도 한 번", async () => {
  seed();
  await call("POST", "/api/jarvis/lessons/auto-close", { slotId: 301, evidence: EVIDENCE });
  calls.rpc.length = 0;
  const r = await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 501, reason: "노쇼였어" });
  assert.equal(r.status, 200);
  assert.equal(r.body.reopened, true);
  assert.equal(calls.rpc[0][0], "cancel_course_attendance");
  assert.equal(db.course_attendance[0].status, "cancelled");
  assert.equal(db.slot_bookings.find((b) => b.id === 501).status, "booked");
  assert.equal(db.trainer_slots.find((s) => s.id === 301).status, "open");
  assert.ok(db.lesson_reviews[0].hidden_at);
  const again = await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 501, reason: "노쇼였어" });
  assert.equal(again.body.already, true);
  assert.equal(calls.rpc.length, 1);
  // 자비스가 닫지 않은 예약은 되돌리지 않는다
  db.slot_bookings.find((b) => b.id === 502).status = "done";
  assert.equal((await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 502, reason: "테스트" })).body.error.code, "not_jarvis_closed");
  assert.equal((await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 501, reason: "x" })).status, 400);
});

test("reopen — 개인 레슨: 반대 행(void:<id>) · 잠긴 달은 막는다", async () => {
  seed();
  await call("POST", "/api/jarvis/lessons/auto-close", { bookingId: 504, evidence: { attended_students: [14] } });
  const sid = db.lesson_sessions[0].id;
  db.period_locks.push({ period: "2026-12", released_at: null });
  assert.equal((await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 504, reason: "취소해" })).body.error.code, "period_locked");
  db.period_locks.length = 0;
  const r = await call("POST", "/api/jarvis/lessons/reopen", { bookingId: 504, reason: "취소해" });
  assert.equal(r.status, 200);
  const mark = db.lesson_sessions.find((x) => x.created_by === `void:${sid}`);
  assert.equal(mark.games, -5);
  assert.equal(db.slot_bookings.find((b) => b.id === 504).status, "booked");
});

// ① 자동 열기 + 멱등
test("auto-open — 직강 칸 + 예약 카드를 만들고 같은 요청은 다시 만들지 않는다", async () => {
  seed();
  const body = { startAt: ISO("2026-12-06T17:30"), lessonType: "course", studentName: "나수강", source: "dm" };
  const r = await call("POST", "/api/jarvis/lessons/auto-open", body);
  assert.equal(r.status, 200);
  assert.equal(r.body.slotCreated, true);
  assert.equal(r.body.bookingCreated, true);
  assert.deepEqual(calls.rpc.map((c) => c[0]), ["open_course_slot", "book_course_slot"]);
  assert.equal(calls.rpc[0][1].p_trainer_id, 1);
  assert.equal(calls.rpc[1][1].p_by_staff, 1);
  const again = await call("POST", "/api/jarvis/lessons/auto-open", body);
  assert.equal(again.status, 200);
  assert.equal(again.body.slotCreated, false);
  assert.equal(again.body.bookingCreated, false);
  assert.equal(again.body.bookingId, r.body.bookingId);
  assert.equal(calls.rpc.length, 2);                                             // 두 번째는 쓰기 0
  assert.equal(db.slot_bookings.filter((b) => b.slot_id === r.body.slotId).length, 1);
  // 겹치는 다른 칸이면 멈춘다 · 끝난 시각 · 형식 오류
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-open", { startAt: ISO("2026-12-06T18:00"), lessonType: "personal" })).body.error.code, "slot_conflict");
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-open", { startAt: ISO("2026-12-01T10:00"), lessonType: "course" })).body.error.code, "already_ended");
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-open", { startAt: ISO("2026-12-06T17:10"), lessonType: "course" })).status, 400);
  assert.equal((await call("POST", "/api/jarvis/lessons/auto-open", { startAt: ISO("2026-12-07T17:30"), lessonType: "participate" })).status, 400);
  const dry = await call("POST", "/api/jarvis/lessons/auto-open", { startAt: ISO("2026-12-07T13:00"), lessonType: "personal", studentId: 14, dryRun: true });
  assert.deepEqual(dry.body.plan, { slot: "open", booking: "create" });
  assert.equal(calls.rpc.length, 2);
});

test("planClose — 테스트 계정 · 닫힌 예약은 건너뛴다", () => {
  const slot = { id: 1, trainer_id: 1, slot_start: ISO("2026-12-04T17:30"), duration_min: 180, lesson_type: "course" };
  const ev = readEvidence({ attended_students: [106, 11] });
  const p = planClose({ slot, ownerId: 1, ev, nowMs: NOW, students: new Map([[11, { id: 11 }], [106, { id: 106 }]]),
    bookings: [{ id: 1, student_id: 106, status: "booked" }, { id: 2, student_id: 11, status: "done" }, { id: 3, student_id: 11, status: "pending_review" }] });
  assert.deepEqual(p.map((x) => x.action), ["skip", "skip", "close"]);
});
