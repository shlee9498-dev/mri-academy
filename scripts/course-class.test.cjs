// node --test scripts/course-class.test.cjs — 원장 직강 반 수업(§59 · 계약 §9.21)
//   칸 열기(원장만) · 넣기 · 수강생 예약 · 칸 출석 · 칸 없이 출석 · 「완료」 분기 · 칸 목록 · 수강생 칸 목록 ·
//   칸 닫기 가드 · 원장 명부(테스트 계정 숨김 · 직강 이력).
//   §59d · 계약 §9.22 — 반 목록 · 칸 있는 날 가드(slot_exists) · 회차 정정(추가 · 보강 · 취소 · 사유 · 기록) ·
//   원장 홈 직강 숫자 · 수강생 직강 카드(출석 이력 · 다음 강의).
//   진짜 라우트(student-portal · trainer-portal · booking-api · 가드 포함)를 가짜 PostgREST 위에 띄운다.
//   DB 함수(open_course_slot · book_course_slot · record_course_attendance)의 판정은 운영 DB 에서 되돌림 시험으로 봤다
//   (supabase_admin_panel.sql §59) — 여기서는 서버가 **어느 함수를 어떤 인자로** 부르고 결과를 어떻게 내리는지를 본다.
//   가짜 DB 는 select= 로 고른 칸만 돌려준다 — 코드가 안 고른 칸을 쓰면 시험이 깨진다.
//   픽스처 값은 전부 가짜다(실제 이름 · id · 디스코드 id 금지).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";

// ── 가짜 PostgREST ── eq · neq · in · is.null · not.is.null · gt(e) · lt(e) · select 투영 · 임베드(!inner · left) · limit/offset
//   값은 URL 디코드한다(코드가 encodeURIComponent 로 싣는 시각 · 진짜 PostgREST 와 같다). 쓰기는 db 를 바꾸고 calls.write 에 남긴다.
function splitTop(s) {
  const out = []; let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function parseSelect(sel) {
  const cols = [], embeds = {};
  for (const part of splitTop(sel)) {
    const m = part.match(/^(\w+)(!inner)?\((.*)\)$/);
    if (m) embeds[m[1]] = { cols: splitTop(m[3]), inner: !!m[2] }; else cols.push(part);
  }
  return { cols, embeds };
}
function cmp(a, b) {
  if (typeof a === "number") return a - Number(b);
  if (/T/.test(String(a)) || /T/.test(String(b))) return Date.parse(a) - Date.parse(b);
  return String(a).localeCompare(String(b));
}
function match(v, expr) {
  if (expr === "is.null") return v == null;
  if (expr === "not.is.null") return v != null;
  if (expr.startsWith("not.in.")) return !match(v, expr.slice(4));
  const i = expr.indexOf(".");
  const op = expr.slice(0, i), arg = expr.slice(i + 1);
  if (v == null && op !== "neq") return false;
  switch (op) {
    case "eq": return String(v) === arg;
    case "neq": return v == null || String(v) !== arg;
    case "in": return arg.slice(1, -1).split(",").includes(String(v));
    case "gte": return cmp(v, arg) >= 0;
    case "gt": return cmp(v, arg) > 0;
    case "lt": return cmp(v, arg) < 0;
    case "lte": return cmp(v, arg) <= 0;
    default: throw new Error(`fake: 모르는 연산 ${expr}`);
  }
}
const pick = (row, cols) => Object.fromEntries(cols.map((c) => {
  if (!(c in row)) throw new Error(`fake: 없는 칸 ${c}`);
  return [c, row[c]];
}));
// 임베드 → 이 표의 외래키 칸(진짜 PostgREST 는 FK 로 찾는다)
const EMBED_FK = { trainer_slots: "slot_id", courses: "course_id", course_sessions: "session_id" };
let db = {};
const calls = { select: [], rpc: [], write: [], rpcArgs: [] };
let rpcOut = {};                                          // 함수 이름 → 돌려줄 값(함수면 인자로 불러서) · 없으면 null
function parseQuery(query) {
  let sel = { cols: ["*"], embeds: {} }, limit = Infinity, offset = 0;
  const filters = [];
  for (const p of query.split("&")) {
    const i = p.indexOf("=");
    const k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "select") sel = parseSelect(v);
    else if (k === "limit") limit = Number(v);
    else if (k === "offset") offset = Number(v);
    else if (k === "order") continue;
    else filters.push([k, v]);
  }
  return { sel, limit, offset, filters };
}
const passes = (r, filters) => filters.every(([k, v]) => {
  const dot = k.indexOf(".");
  return match(dot > 0 ? r[k.slice(0, dot)]?.[k.slice(dot + 1)] : r[k], v);
});
async function sbSelect(table, query) {
  calls.select.push(`${table}?${query}`);
  const rows = db[table];
  if (!rows) return [];                                   // 기동 프로브(없는 표) — 빈 결과
  const { sel, limit, offset, filters } = parseQuery(query);
  let out = rows.map((r) => ({ ...r }));
  for (const [emb, e] of Object.entries(sel.embeds)) {
    const fk = EMBED_FK[emb] || "slot_id";
    out = out.map((r) => ({ ...r, [emb]: (db[emb] || []).find((x) => x.id === r[fk]) || null }))
      .filter((r) => !e.inner || r[emb]);
  }
  out = out.filter((r) => passes(r, filters)).slice(offset, offset + limit);
  return out.map((r) => {
    const base = sel.cols[0] === "*" ? { ...r } : pick(r, sel.cols);
    for (const [emb, e] of Object.entries(sel.embeds)) base[emb] = r[emb] ? pick(r[emb], e.cols) : null;
    return base;
  });
}
const NEW_FN = new Set(["course_cancel_infos", "record_course_hours", "correct_course_hours", "cancel_course_hours"]);
let nextRowId = 5000;
const deps = {
  sbSelect,
  sbInsert: async (table, row) => {
    calls.write.push(["insert", table, row]);
    const out = { id: nextRowId++, ...row };
    (db[table] = db[table] || []).push(out);
    return out;
  },
  sbUpsert: async (table, row, onConflict) => {
    calls.write.push(["upsert", table, row]);
    const keys = String(onConflict || "id").split(",");
    const list = (db[table] = db[table] || []);
    const i = list.findIndex((r) => keys.every((k) => String(r[k]) === String(row[k])));
    if (i >= 0) list[i] = { ...list[i], ...row }; else list.push({ ...row });
    return row;
  },
  sbPatch: async (table, filter, patch) => {
    calls.write.push(["patch", table, filter, patch]);
    const { filters } = parseQuery(filter);
    const hit = (db[table] || []).filter((r) => passes(r, filters));
    for (const r of hit) Object.assign(r, patch);
    return hit.map((r) => ({ ...r }));
  },
  sbDelete: async (table, filter) => {
    calls.write.push(["delete", table, filter]);
    const { filters } = parseQuery(filter);
    db[table] = (db[table] || []).filter((r) => !passes(r, filters));
  },
  sbRpc: async (fn, args) => {
    // 직강 시간권 함수(§127)가 아직 없는 DB — 진짜 PostgREST 처럼 404. 있는 DB 는 scripts/course-pass-api.test.cjs 가 본다
    if (NEW_FN.has(fn)) throw Object.assign(new Error("supabase_rpc_404"), { status: 404, body: '{"code":"PGRST202"}' });
    calls.rpc.push(fn);
    calls.rpcArgs.push([fn, args]);
    const v = rpcOut[fn];
    return typeof v === "function" ? v(args) : v ?? null;
  },
  limit: () => (_req, _res, next) => next(),
  getUser: () => null,
  discordDM: async (to, text) => { dms.push({ to, text }); },
  payreqCard: async () => true,
};

let dms = [];
const app = express();
app.use(express.json());
const portal = require("../student-portal.cjs")(app, deps);
const trainerApi = require("../trainer-portal.cjs")(app, { ...deps, portal });
db = { trainer_slots: [], slot_bookings: [] };          // 기동 프로브(예약 표) — 마운트 전에 있어야 예약 API 가 켜진다
// 자동 완료 기록(§9.39) — 가짜 ops_state 한 칸(시험마다 acState 로 바꾼다)
let acState = null;
const acFake = require("../auto-complete.cjs").createAutoComplete({ sbSelect: deps.sbSelect, sbRpc: deps.sbRpc,
  stateGet: async () => (acState == null ? null : JSON.parse(JSON.stringify(acState))), stateSet: async (_k, v) => { acState = v; }, log: { log() {}, error() {} } });
require("../booking-api.cjs")(app, { ...deps, portal, trainer: trainerApi, autoComplete: acFake });
let base, server;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  await new Promise((r) => setTimeout(r, 20));
});
test.after(() => server.close());
const sessionOf = (staffId) => portal.issueSession({ provider: "discord", pid: `p${staffId}`, sub: staffId, scope: "trainer" }, 3600);
const call = async (staffId, path, method = "GET", body) => {
  const r = await fetch(`${base}/trainer-portal${path}`, { method, headers: { "x-portal-secret": "test-portal-secret",
    "x-portal-session": sessionOf(staffId), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const callStudent = async (studentId, path, method = "GET", body) => {
  const r = await fetch(`${base}/student-portal${path}`, { method, headers: { "x-portal-secret": "test-portal-secret",
    "x-portal-session": portal.issueSession({ provider: "discord", pid: `s${studentId}`, sub: studentId, scope: "student" }, 3600),
    ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const S = (id) => portal.opaqueId("student", id);
const SL = (id) => portal.opaqueId("slot", id);
const B = (id) => portal.opaqueId("booking", id);
const HOUR = 3600_000, DAY = 86400_000;
const at = (ms) => new Date(ms).toISOString();
const kst = (ms) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);
const grid = (ms) => Math.floor(ms / (30 * 60_000)) * 30 * 60_000;      // 30분 격자

const STAFF = [
  { id: 22, name: "트레이너A", role: "trainer", active: true, discord_id: "t22" },
  { id: 4, name: "원장", role: "owner", active: true, discord_id: "t4" },
];
const stu = (id, name, o = {}) => ({ id, name, status: "active", trainer_id: 22, carry_games: 0, pubg_name: null,
  discord_id: `s${id}`, merged_into: null, level: null, created_at: "2025-01-01T00:00:00Z", note: "메모", ...o });
const course = (id, student_id, level, o = {}) => ({ id, student_id, level, scheme: "new", started_on: "2026-08-01", ended_on: null,
  status: "active", units_total: 8, confirmed_units: 0, session_minutes: 180, trainer_id: 4, memo: "x", ...o });
const slot = (id, o = {}) => ({ id, trainer_id: 4, slot_start: at(grid(Date.now() + 2 * DAY)), lesson_type: "course", capacity: 3,
  status: "open", duration_min: 180, course_level: "심화반", created_at: "2026-10-01T00:00:00Z", ...o });
const bk = (id, slot_id, student_id, status = "booked", o = {}) => ({ id, slot_id, student_id, status, games_held: 0,
  duration_min: null, span_head_id: null, booked_at: "2026-10-01T00:00:00Z", cancelled_at: null, course_id: null, ...o });
const baseDb = () => ({
  staff: STAFF,
  students: [stu(10, "가"), stu(11, "나", { trainer_id: null }), stu(12, "다"), stu(106, "테스트")],
  courses: [course(1, 10, "심화반", { confirmed_units: 2 }), course(2, 11, "중급반"), course(3, 106, "심화반")],
  course_attendance: [], course_sessions: [],
  trainer_slots: [], slot_bookings: [],
  lesson_sessions: [], lesson_enrollments: [], payments: [],
  student_trainer_endings: [],
});
const reset = (extra = {}) => { db = { ...baseDb(), ...extra }; calls.select.length = 0; calls.rpc.length = 0; calls.rpcArgs.length = 0; calls.write.length = 0; rpcOut = {}; dms = []; };
const argsOf = (fn) => calls.rpcArgs.filter(([f]) => f === fn).map(([, a]) => a);

// ════════ 칸 열기 ════════
test("칸 열기 — 원장만 · 반 선택(§59e 반 없는 칸) · 길이 180 · 정원 3 기본 · open_course_slot 으로 · 매주 반복", async () => {
  reset();
  rpcOut.open_course_slot = (a) => ({ created: 1, firstId: 900, durationMin: a.p_span_min });
  const startAt = at(grid(Date.now() + 3 * DAY));
  assert.deepEqual(await call(22, "/slots", "POST", { startAt, lessonType: "course", courseLevel: "advanced" }),
    { status: 403, json: { error: { code: "owner_only" } } });
  const noLevel = await call(4, "/slots", "POST", { startAt, lessonType: "course" });                                      // 반 없는 칸(§59e)
  assert.equal(noLevel.status, 200);
  assert.deepEqual(argsOf("open_course_slot")[0], { p_trainer_id: 4, p_start: startAt, p_span_min: 180, p_capacity: 3, p_level: null });
  assert.equal((await call(4, "/slots", "POST", { startAt, lessonType: "course", courseLevel: null })).status, 200);
  calls.rpcArgs.length = 0;
  assert.equal((await call(4, "/slots", "POST", { startAt, lessonType: "course", courseLevel: "expert" })).status, 400);   // 반 키 밖
  assert.equal((await call(4, "/slots", "POST", { startAt, lessonType: "participate", courseLevel: "advanced" })).status, 400);
  const r = await call(4, "/slots", "POST", { startAt, lessonType: "course", courseLevel: "advanced" });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.created, r.json.durationMin, r.json.firstId], [1, 180, SL(900)]);
  assert.deepEqual(argsOf("open_course_slot")[0], { p_trainer_id: 4, p_start: startAt, p_span_min: 180, p_capacity: 3, p_level: "심화반" });
  assert.deepEqual(argsOf("open_trainer_slots"), []);                                    // 레슨 칸 함수는 안 탄다
  calls.rpcArgs.length = 0;
  const r2 = await call(4, "/slots", "POST", { startAt, lessonType: "course", courseLevel: "beginner", durationMin: 120, capacity: 5, repeat: { weeks: 3 } });
  assert.equal(r2.status, 200);
  assert.deepEqual(argsOf("open_course_slot").map((a) => [a.p_level, a.p_span_min, a.p_capacity]),
    [["초급반", 120, 5], ["초급반", 120, 5], ["초급반", 120, 5]]);
  assert.equal(r2.json.created, 3);
  // §59b 전 — 칸은 못 연다(503 · 칸 없이 출석은 된다)
  rpcOut.open_course_slot = { error: "course_slots_not_ready" };
  assert.deepEqual(await call(4, "/slots", "POST", { startAt, lessonType: "course", courseLevel: "advanced" }),
    { status: 503, json: { error: { code: "course_slots_not_ready" } } });
});

// ════════ 넣기 · 수강생 예약 ════════
test("넣기 — 직강 칸은 book_course_slot(원장 · 담당 범위 검사 없음) · 길이 거절 · 회차 코드 · DM 은 원장님이", async () => {
  reset({ trainer_slots: [slot(900)] });
  rpcOut.book_course_slot = (a) => ({ bookingId: 50, gamesHeld: 0, courseId: 2, unitsLeft: "6.00" });
  // 나(#11)는 원장 담당도 아니고 최근 레슨도 없다 — 레슨 칸이면 scope_denied 지만 직강 칸은 강의로 판정한다
  const r = await call(4, `/slots/${SL(900)}/bookings`, "POST", { studentId: S(11) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { bookingId: B(50), gamesHeld: 0, remainingAfter: null, unitsLeft: 6 });
  assert.deepEqual(argsOf("book_course_slot")[0], { p_student_id: 11, p_slot_id: 900, p_by_staff: 4, p_course_id: null });
  assert.deepEqual(argsOf("book_slot"), []);
  await new Promise((r2) => setTimeout(r2, 20));
  assert.ok(dms.some((d) => d.to === "s11" && d.text.startsWith("원장님이 예약을 잡아 줬어요") && d.text.includes("직강 심화반")
    && d.text.includes("수업에 나오면 직강 남은 회차에서 1회가 빠져요")), JSON.stringify(dms));
  assert.equal((await call(4, `/slots/${SL(900)}/bookings`, "POST", { studentId: S(11), durationMin: 60 })).status, 400);
  for (const code of ["no_units_left", "no_course", "level_mismatch", "already_booked", "slot_full", "booking_closed"]) {
    rpcOut.book_course_slot = { error: code };
    assert.deepEqual(await call(4, `/slots/${SL(900)}/bookings`, "POST", { studentId: S(11) }),
      { status: 409, json: { error: { code } } }, code);
  }
  assert.equal((await call(22, `/slots/${SL(900)}/bookings`, "POST", { studentId: S(11) })).status, 403);   // 남의 칸
});

test("반 없는 칸 넣기(§59e) — 진행 중 반 수업 강의가 둘 이상이면 409 course_choice_needed(고를 강의) · courseKey 로 고른다 · 하나면 묻지 않는다", async () => {
  reset({ trainer_slots: [slot(905, { course_level: null })] });
  db.courses.push(course(4, 12, "초급반", { started_on: "2026-09-01", units_total: 10 }), course(5, 12, "중급반", { started_on: "2026-07-01" }),
    course(6, 12, "개인강의", { started_on: "2026-06-01" }));                       // 개인강의는 반 수업 칸이 깎지 않는다
  rpcOut.book_course_slot = (a) => ({ bookingId: 52, gamesHeld: 0, courseId: a.p_course_id ?? 2, unitsLeft: "9.00" });
  const ask = await call(4, `/slots/${SL(905)}/bookings`, "POST", { studentId: S(12) });
  assert.equal(ask.status, 409);
  assert.equal(ask.json.error.code, "course_choice_needed");
  assert.deepEqual(ask.json.error.courses.map((c) => [c.courseKey, c.courseLevel, c.level, c.unitsLeft, c.unitsTotal, c.startedOn]),
    [[portal.opaqueId("course", 5), "intermediate", "중급반", 8, 8, "2026-07-01"], [portal.opaqueId("course", 4), "beginner", "초급반", 10, 10, "2026-09-01"]]);
  assert.deepEqual(argsOf("book_course_slot"), []);                                   // 고르기 전에는 넣지 않는다
  const pick = await call(4, `/slots/${SL(905)}/bookings`, "POST", { studentId: S(12), courseKey: portal.opaqueId("course", 4) });
  assert.equal(pick.status, 200);
  assert.deepEqual(argsOf("book_course_slot")[0], { p_student_id: 12, p_slot_id: 905, p_by_staff: 4, p_course_id: 4 });
  assert.deepEqual(pick.json, { bookingId: B(52), gamesHeld: 0, remainingAfter: null, unitsLeft: 9 });
  // 강의가 하나뿐이면 묻지 않고 바로 넣는다(#11 · 중급반 하나)
  calls.rpcArgs.length = 0;
  assert.equal((await call(4, `/slots/${SL(905)}/bookings`, "POST", { studentId: S(11) })).status, 200);
  assert.deepEqual(argsOf("book_course_slot")[0], { p_student_id: 11, p_slot_id: 905, p_by_staff: 4, p_course_id: null });
  // 틀린 courseKey · 다른 종류 키 · 레슨 칸에 courseKey → 400
  assert.equal((await call(4, `/slots/${SL(905)}/bookings`, "POST", { studentId: S(12), courseKey: "zzz" })).status, 400);
  assert.equal((await call(4, `/slots/${SL(905)}/bookings`, "POST", { studentId: S(12), courseKey: S(12) })).status, 400);
  db.trainer_slots.push(slot(906, { lesson_type: "participate", course_level: null }));
  assert.equal((await call(4, `/slots/${SL(906)}/bookings`, "POST", { studentId: S(12), courseKey: portal.opaqueId("course", 4) })).status, 400);
  // 반이 있는 칸은 그 반 강의만 센다 — 심화반 칸에 #12 는 고를 것이 없어 함수가 판정한다(level_mismatch)
  db.trainer_slots.push(slot(907));
  rpcOut.book_course_slot = { error: "level_mismatch" };
  assert.deepEqual(await call(4, `/slots/${SL(907)}/bookings`, "POST", { studentId: S(12) }), { status: 409, json: { error: { code: "level_mismatch" } } });
});

test("반 없는 칸(§59e) — 수강생 앱은 진행 중 반 수업 강의가 있으면 반과 상관없이 보인다 · 칸 목록 남은 회차는 고른 강의 기준", async () => {
  const soon = at(grid(Date.now() + 2 * DAY));
  reset({ trainer_slots: [slot(908, { slot_start: soon, course_level: null })], slot_bookings: [bk(62, 908, 12, "booked", { course_id: 4 })] });
  db.courses.push(course(4, 12, "초급반", { started_on: "2026-09-01", units_total: 10 }), course(5, 12, "중급반", { started_on: "2026-07-01" }));
  const r10 = await callStudent(10, "/availability");                                 // 심화반 강의 → 반 없는 칸도 보인다
  assert.deepEqual(r10.json.slots.filter((x) => x.lessonType === "course").map((x) => [x.id, x.courseLevel, x.unitsLeft]), [[SL(908), null, 6]]);
  const r11 = await callStudent(11, "/availability");                                 // 중급반 강의
  assert.deepEqual(r11.json.slots.filter((x) => x.lessonType === "course").map((x) => x.id), [SL(908)]);
  const t = await call(4, "/slots");
  const sl = t.json.slots.find((x) => x.id === SL(908));
  assert.equal(sl.courseLevel, null);
  assert.deepEqual(sl.bookings.map((b) => [b.studentKey, b.unitsLeft]), [[S(12), 10]]);   // 고른 강의(초급반 10회) — 먼저 시작한 중급반(8회)이 아니다
});

test("수강생 — 그 반 강의가 있는 사람만 직강 칸이 보인다 · 남은 회차 · 예약은 book_course_slot", async () => {
  const soon = at(grid(Date.now() + 2 * DAY));
  reset({ trainer_slots: [slot(900, { slot_start: soon }), slot(901, { slot_start: soon, course_level: "중급반", trainer_id: 4 }),
    slot(902, { slot_start: at(grid(Date.now() + 3 * DAY)), lesson_type: "participate", course_level: null, trainer_id: 22 })] });
  db.trainer_slots[1].slot_start = at(grid(Date.now() + 2 * DAY) + 4 * HOUR);
  const r = await callStudent(10, "/availability");
  assert.equal(r.status, 200);
  const course = r.json.slots.filter((s) => s.lessonType === "course");
  assert.deepEqual(course.map((s) => [s.id, s.courseLevel, s.unitsLeft, s.durationMin, s.slotMinutes]), [[SL(900), "advanced", 6, 180, 30]]);
  assert.ok(r.json.slots.some((s) => s.lessonType === "participate"));               // 레슨 칸은 그대로
  assert.equal("courseLevel" in r.json.slots.find((s) => s.lessonType === "participate"), false);
  const r11 = await callStudent(11, "/availability");                                 // 중급반 강의 → 중급 칸만
  assert.deepEqual(r11.json.slots.filter((s) => s.lessonType === "course").map((s) => [s.id, s.courseLevel]), [[SL(901), "intermediate"]]);
  const r12 = await callStudent(12, "/availability");                                 // 강의 없음 → 직강 칸 없음
  assert.deepEqual(r12.json.slots.filter((s) => s.lessonType === "course"), []);

  rpcOut.book_course_slot = { bookingId: 51, gamesHeld: 0, courseId: 1, unitsLeft: "6.00" };
  const b = await callStudent(10, "/bookings", "POST", { slotId: SL(900) });
  assert.equal(b.status, 200);
  assert.deepEqual(b.json, { bookingId: B(51), gamesHeld: 0, unitsLeft: 6 });
  assert.deepEqual(argsOf("book_course_slot")[0], { p_student_id: 10, p_slot_id: 900, p_by_staff: null });
  assert.deepEqual(argsOf("book_slot"), []);
  assert.equal((await callStudent(10, "/bookings", "POST", { slotId: SL(900), durationMin: 60 })).status, 400);
  rpcOut.book_course_slot = { error: "no_units_left" };
  assert.deepEqual(await callStudent(10, "/bookings", "POST", { slotId: SL(900) }), { status: 409, json: { error: { code: "no_units_left" } } });
});

// ════════ 출석 ════════
test("칸 출석 — 명단 → record_course_attendance(결석 표시) · 응답은 불투명 키 · 막힌 사람별 코드 · 형식 오류 400", async () => {
  reset({ trainer_slots: [slot(900)] });
  rpcOut.record_course_attendance = { sessionId: 70, heldOn: "2026-10-01", level: "심화반",
    recorded: [{ studentId: 10, courseId: 1, unitsLeft: "5.00", overdrawn: false }], alreadyRecorded: [12], noShow: [11] };
  const r = await call(4, `/slots/${SL(900)}/attendance`, "POST", { present: [S(10), S(12)] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, {
    sessionKey: portal.opaqueId("course_session", 70), heldOn: "2026-10-01", courseLevel: "advanced",
    recorded: [{ studentKey: S(10), unitsLeft: 5, overdrawn: false }], alreadyRecorded: [S(12)], noShow: [S(11)],
  });
  assert.deepEqual(argsOf("record_course_attendance")[0], { p_trainer_id: 4, p_slot_id: 900, p_present: [10, 12],
    p_held_on: null, p_actor: "staff:4", p_same_day_ok: false, p_mark_absent: true });
  // 빈 명단 = 전원 결석(칸 출석만)
  assert.equal((await call(4, `/slots/${SL(900)}/attendance`, "POST", { present: [] })).status, 200);
  rpcOut.record_course_attendance = { error: "students_rejected", rejected: [{ studentId: 11, code: "level_mismatch" }, { studentId: 12, code: "already_today" }] };
  assert.deepEqual(await call(4, `/slots/${SL(900)}/attendance`, "POST", { present: [S(11), S(12)] }), { status: 409, json: { error: {
    code: "students_rejected", rejected: [{ studentKey: S(11), code: "level_mismatch" }, { studentKey: S(12), code: "already_today" }] } } });
  for (const bad of [{ present: [S(10), S(10)] }, { present: ["x"] }, { present: S(10) }, { present: [S(10)], heldOn: "2026-13-01" },
    { present: [S(10)], sameDayOk: "yes" }, { present: [S(10)], games: 5 }])
    assert.equal((await call(4, `/slots/${SL(900)}/attendance`, "POST", bad)).status, 400, JSON.stringify(bad));
  rpcOut.record_course_attendance = { error: "future_date" };
  assert.equal((await call(4, `/slots/${SL(900)}/attendance`, "POST", { present: [S(10)] })).status, 400);
  rpcOut.record_course_attendance = { error: "scope_denied" };
  assert.equal((await call(22, `/slots/${SL(900)}/attendance`, "POST", { present: [S(10)] })).status, 403);
});

test("§9.44.4 지난 칸 — 목록 ended 표시 · 끝난 직강 칸은 출석 뒤 closed · 안 끝난 칸은 그대로", async () => {
  const past = at(grid(Date.now() - DAY));
  reset({ trainer_slots: [slot(900, { slot_start: past }), slot(901)] });
  const r = await call(4, "/slots");
  assert.deepEqual(r.json.slots.map((s) => [s.status, s.ended]), [["open", true], ["open", false]]);
  rpcOut.record_course_attendance = { sessionId: 71, heldOn: "2026-10-01", level: "심화반", recorded: [], alreadyRecorded: [], noShow: [] };
  assert.equal((await call(4, `/slots/${SL(900)}/attendance`, "POST", { present: [] })).status, 200);
  assert.equal(db.trainer_slots.find((s) => s.id === 900).status, "closed");
  assert.equal((await call(4, `/slots/${SL(901)}/attendance`, "POST", { present: [] })).status, 200);
  assert.equal(db.trainer_slots.find((s) => s.id === 901).status, "open");                  // 시작 전 칸은 닫지 않는다
});

test("칸 없이 출석(원장 수업 기록하기) — 원장만 · 반 · 날짜 31일 · 시작 시각 · 길이 기본 180", async () => {
  reset();
  const today = kst(Date.now());
  rpcOut.record_course_attendance = { sessionId: 71, heldOn: today, level: "중급반",
    recorded: [{ studentId: 11, courseId: 2, unitsLeft: "-1.00", overdrawn: true }], alreadyRecorded: [], noShow: [] };
  const body = { courseLevel: "intermediate", heldOn: today, present: [S(11)], startTime: "19:00" };
  assert.deepEqual(await call(22, "/course-attendance", "POST", body), { status: 403, json: { error: { code: "owner_only" } } });
  const r = await call(4, "/course-attendance", "POST", body);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.recorded, [{ studentKey: S(11), unitsLeft: -1, overdrawn: true }]);     // 0 이하도 막지 않고 알린다
  assert.deepEqual(argsOf("record_course_attendance")[0], { p_trainer_id: 4, p_slot_id: null, p_present: [11], p_held_on: today,
    p_level: "중급반", p_start_time: "19:00", p_duration_min: 180, p_actor: "staff:4", p_same_day_ok: false, p_mark_absent: false });
  // 반 없이(§59e) — courseLevel 생략 · null 이면 p_level null(수강생마다 진행 중인 반 수업 강의에서 빠진다)
  calls.rpcArgs.length = 0;
  const { courseLevel: _lv, ...noLevel } = body;
  assert.equal((await call(4, "/course-attendance", "POST", noLevel)).status, 200);
  assert.equal((await call(4, "/course-attendance", "POST", { ...body, courseLevel: null })).status, 200);
  assert.deepEqual(argsOf("record_course_attendance").map((a) => a.p_level), [null, null]);
  const tomorrow = kst(Date.now() + DAY), old = kst(Date.now() - 40 * DAY);
  assert.deepEqual(await call(4, "/course-attendance", "POST", { ...body, heldOn: tomorrow }), { status: 400, json: { error: { code: "future_date" } } });
  for (const bad of [{ ...body, heldOn: old }, { ...body, present: [] }, { ...body, courseLevel: "중급반" }, { ...body, startTime: "7pm" },
    { ...body, durationMin: 200 }, { ...body, heldOn: "2026-02-30" }])
    assert.equal((await call(4, "/course-attendance", "POST", bad)).status, 400, JSON.stringify(bad));
});

test("「완료」 — 직강 칸 예약은 그 한 명 출석 · 판수 함수 안 탐 · 판수 · 레벨 거절 · 이미 출석이면 409", async () => {
  reset({ trainer_slots: [slot(900)], slot_bookings: [bk(60, 900, 10, "booked", { course_id: 1 })] });
  rpcOut.record_course_attendance = { sessionId: 72, heldOn: "2026-10-01", level: "심화반",
    recorded: [{ studentId: 10, courseId: 1, unitsLeft: "5.00", overdrawn: false }], alreadyRecorded: [], noShow: [] };
  const r = await call(4, `/bookings/${B(60)}/complete`, "POST", {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { resolved: true, status: "done", outcome: "attended", games: 0, playedAt: "2026-10-01",
    remainingAfter: null, remainingWasShort: false, unitsLeft: 5, overdrawn: false });
  assert.deepEqual(argsOf("record_course_attendance")[0], { p_trainer_id: 4, p_slot_id: 900, p_present: [10], p_held_on: null,
    p_actor: "staff:4", p_same_day_ok: false, p_mark_absent: false });
  assert.deepEqual(argsOf("record_lesson_from_booking"), []);
  assert.equal((await call(4, `/bookings/${B(60)}/complete`, "POST", { games: 5 })).status, 400);
  assert.equal((await call(4, `/bookings/${B(60)}/complete`, "POST", { level: "advanced" })).status, 400);
  rpcOut.record_course_attendance = { sessionId: 72, heldOn: "2026-10-01", level: "심화반", recorded: [], alreadyRecorded: [10], noShow: [] };
  assert.deepEqual(await call(4, `/bookings/${B(60)}/complete`, "POST", {}), { status: 409, json: { error: { code: "already_recorded" } } });
  rpcOut.record_course_attendance = { error: "students_rejected", rejected: [{ studentId: 10, code: "already_today" }] };
  assert.deepEqual(await call(4, `/bookings/${B(60)}/complete`, "POST", {}), { status: 409, json: { error: { code: "already_today" } } });
  calls.rpcArgs.length = 0;
  rpcOut.record_course_attendance = { sessionId: 73, heldOn: "2026-10-01", level: "심화반",
    recorded: [{ studentId: 10, courseId: 1, unitsLeft: "4.00", overdrawn: false }], alreadyRecorded: [], noShow: [] };
  assert.equal((await call(4, `/bookings/${B(60)}/complete`, "POST", { sameDayOk: true })).status, 200);
  assert.equal(argsOf("record_course_attendance")[0].p_same_day_ok, true);
  assert.equal((await call(22, `/bookings/${B(60)}/complete`, "POST", {})).status, 403);       // 남의 칸
  // 레슨 예약에 sameDayOk 는 없는 칸이다
  db.trainer_slots.push(slot(901, { lesson_type: "participate", course_level: null, trainer_id: 4 }));
  db.slot_bookings.push(bk(61, 901, 10));
  assert.equal((await call(4, `/bookings/${B(61)}/complete`, "POST", { sameDayOk: true })).status, 400);
});

// ════════ 칸 목록 · 닫기 ════════
test("칸 목록 — 직강 칸에 반 · 출석 명단(예약 없이 온 사람 포함) · 예약마다 출석 · 남은 회차 · 등록 누락 배지 없음", async () => {
  const start = at(grid(Date.now() - 2 * HOUR));
  reset({
    trainer_slots: [slot(900, { slot_start: start })],
    slot_bookings: [bk(60, 900, 10, "done", { course_id: 1 }), bk(61, 900, 11, "no_show", { course_id: 2 })],
    course_sessions: [{ id: 80, slot_id: 900, held_on: kst(Date.now()), start_time: "10:00:00", end_time: "13:00:00", status: "done",
      duration_min: 180, label: "심화반", trainer_id: 4 }],
    course_attendance: [{ id: 1, session_id: 80, course_id: 1, units: 1, status: "done" }, { id: 2, session_id: 80, course_id: 3, units: 1, status: "done" }],
  });
  const r = await call(4, "/slots");
  assert.equal(r.status, 200);
  const [s] = r.json.slots;
  assert.deepEqual([s.lessonType, s.courseLevel, s.durationMin, s.slotMinutes], ["course", "advanced", 180, 30]);
  assert.deepEqual(s.bookings.map((b) => [b.studentDisplayName, b.status, b.attended, b.unitsLeft, b.registrationMissing, b.studentKey]), [
    ["가", "done", true, 5, false, S(10)],
    ["나", "no_show", false, null, false, S(11)],                 // 나는 중급반 강의뿐 — 이 칸 반(심화)의 남은 회차 없음
  ]);
  assert.deepEqual(s.attendance.taken, true);
  assert.equal(s.attendance.sessionKey, portal.opaqueId("course_session", 80));
  assert.deepEqual(s.attendance.students.map((x) => [x.studentDisplayName, x.booked, x.unitsLeft]), [["가", true, 5], ["테스트", false, 7]]);
  assert.equal(s.attendance.count, 2);
  // 레슨 칸에는 직강 키가 없다
  db.trainer_slots.push(slot(901, { slot_start: at(grid(Date.now() + DAY)), lesson_type: "participate", course_level: null }));
  const r2 = await call(4, "/slots");
  const lesson = r2.json.slots.find((x) => x.lessonType === "participate");
  assert.equal("courseLevel" in lesson || "attendance" in lesson, false);
});

test("칸 닫기 — 출석을 받은 직강 칸은 409 attendance_recorded · 출석 전이면 닫히고 DM 은 회차 그대로", async () => {
  reset({ trainer_slots: [slot(900)], slot_bookings: [bk(60, 900, 10)],
    course_sessions: [{ id: 80, slot_id: 900, held_on: "2026-10-01", status: "done" }] });
  rpcOut.cancel_slot = { cancelled: true, studentIds: [10] };
  assert.deepEqual(await call(4, `/slots/${SL(900)}`, "DELETE"), { status: 409, json: { error: { code: "attendance_recorded" } } });
  assert.deepEqual(argsOf("cancel_slot"), []);
  db.course_sessions = [];
  const r = await call(4, `/slots/${SL(900)}`, "DELETE");
  assert.deepEqual(r, { status: 200, json: { cancelled: true, notified: 1 } });
  await new Promise((r2) => setTimeout(r2, 20));
  assert.ok(dms.some((d) => d.to === "s10" && d.text.includes("직강 남은 회차는 그대로예요") && !d.text.includes("복원")), JSON.stringify(dms));
});

// ════════ 원장 명부 ════════
test("원장 명부 — 테스트 계정은 기본으로 빠지고 includeTest=1 이면 들어온다 · 트레이너는 종전 그대로", async () => {
  reset();
  const r = await call(4, "/students");
  assert.equal(r.status, 200);
  assert.equal(r.json.students.some((s) => s.displayName === "테스트"), false);
  const all = await call(4, "/students?includeTest=1");
  const t = all.json.students.find((s) => s.displayName === "테스트");
  assert.equal(t?.isTest, true);
});

test("원장 상세 — 직강 이력: 반 · 상태 · 회차 · 출석(종류 · 사유 · 취소 가능) · 취소한 출석 따로 · 결제일 · 환불일(금액 없음) · 트레이너는 없음", async () => {
  reset({
    courses: [course(1, 10, "심화반", { confirmed_units: 2 }), course(4, 10, "초급반", { status: "cancelled", started_on: "2026-05-01" })],
    course_sessions: [
      { id: 80, held_on: "2026-09-28", start_time: "19:00:00", slot_id: null, status: "done", source: "panel" },
      { id: 81, held_on: "2026-09-30", start_time: "09:00:00", slot_id: 900, status: "done", source: "panel" },
      { id: 82, held_on: "2026-09-29", start_time: null, slot_id: null, status: "cancelled", source: "panel" },
      { id: 83, held_on: "2026-01-16", start_time: null, slot_id: null, status: "done", source: "sheet_import" },
      { id: 84, held_on: "2026-09-27", start_time: "19:00:00", slot_id: null, status: "done", source: "panel" },
      { id: 85, held_on: "2026-09-26", start_time: "09:00:00", slot_id: null, status: "done", source: "panel" },
    ],
    course_attendance: [
      { id: 1, session_id: 80, course_id: 1, units: 1, status: "done", memo: "이관 메모 긴 글", adjust_reason: null },
      { id: 2, session_id: 81, course_id: 1, units: 1, status: "done", memo: null, adjust_reason: null },
      { id: 3, session_id: 82, course_id: 1, units: 1, status: "done", memo: null, adjust_reason: null },
      { id: 4, session_id: 83, course_id: 1, units: 2, status: "done", memo: "구 체계 이월 메모", adjust_reason: null },
      { id: 5, session_id: 84, course_id: 1, units: 1, status: "done", memo: "추가", adjust_reason: "출석 누락" },
      { id: 6, session_id: 85, course_id: 1, units: 1, status: "cancelled", memo: "보강", adjust_reason: "잘못 누름" },
    ],
    payments: [
      { id: 1, course_id: 1, paid_at: "2026-08-01", kind: "course", voided_at: null, amount: 290000 },
      { id: 2, course_id: 4, paid_at: "2026-05-01", kind: "course", voided_at: null, amount: 250000 },
      { id: 3, course_id: 4, paid_at: "2026-06-01", kind: "refund", voided_at: null, amount: -100000 },
      { id: 4, course_id: 1, paid_at: "2026-08-02", kind: "course", voided_at: "2026-08-03T00:00:00Z", amount: 1 },
    ],
  });
  const CA = (id) => portal.opaqueId("course_attendance", id);
  const r = await call(4, `/students/${S(10)}`);
  assert.equal(r.status, 200);
  const [c1, c4] = r.json.courseHistory;
  // 완료 = done 출석 1+1+1(취소 회차의 출석도 DB 식과 같이 센다)+2+1 = 6 · 확인 완료 2 → 8 · 취소한 출석(6)은 안 센다
  assert.deepEqual([c1.courseKey, c1.level, c1.courseLevel, c1.status, c1.unitsTotal, c1.completedUnits, c1.remainingUnits, c1.ownerConfirmedUnits],
    [portal.opaqueId("course", 1), "심화반", "advanced", "active", 8, 8, 0, 2]);
  assert.deepEqual(c1.attendance, [
    { attendanceKey: CA(2), on: "2026-09-30", startTime: "09:00", units: 1, fromSlot: true, kind: "attend", reason: null, cancellable: true },
    { attendanceKey: CA(1), on: "2026-09-28", startTime: "19:00", units: 1, fromSlot: false, kind: "attend", reason: null, cancellable: true },
    { attendanceKey: CA(5), on: "2026-09-27", startTime: "19:00", units: 1, fromSlot: false, kind: "add", reason: "출석 누락", cancellable: true },
    { attendanceKey: CA(4), on: "2026-01-16", startTime: null, units: 2, fromSlot: false, kind: "import", reason: null, cancellable: false },
  ]);                                                                         // 취소된 회차(9/29)는 목록에서 빠진다
  assert.deepEqual(c1.cancelledAttendance, [{ attendanceKey: CA(6), on: "2026-09-26", startTime: "09:00", units: 1, reason: "잘못 누름" }]);
  assert.deepEqual([c1.paidOn, c1.refundedOn], [["2026-08-01"], []]);        // 무효 결제는 빠진다
  assert.deepEqual([c4.status, c4.paidOn, c4.refundedOn, c4.attendance, c4.cancelledAttendance], ["cancelled", ["2026-05-01"], ["2026-06-01"], [], []]);
  const body = JSON.stringify(r.json);
  for (const leak of ["290000", "이관 메모", "구 체계 이월 메모"]) assert.equal(body.includes(leak), false, leak);   // 금액 · 메모 원문은 없다
  assert.ok(!calls.select.some((q) => q.startsWith("payments?") && q.includes("amount")), "금액 칸은 읽지도 않는다");
  // 트레이너 계정 상세에는 직강 이력이 없다(담당 수강생이어도)
  const r2 = await call(22, `/students/${S(10)}`);
  assert.equal(r2.status, 200);
  assert.equal("courseHistory" in r2.json, false);
});

// ════════ §59d · 계약 §9.22 — 반 목록 · 회차 정정 · 원장 홈 · 수강생 직강 카드 ════════
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const kstAt = (ymd, hhmm) => new Date(Date.parse(`${ymd}T${hhmm}:00+09:00`)).toISOString();
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const wdOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const CA = (id) => portal.opaqueId("course_attendance", id);
const auditRows = () => calls.write.filter(([op, t]) => op === "insert" && t === "admin_audit").map(([, , row]) => row);

test("반 목록 — 원장만 · 반 3개 · 요일 시각 묶음(칸 + 칸 없이 기록한 회차) · 인원 · 체크 명단(남은 회차) · 다음 칸 · 최근 회차", async () => {
  const today = kst(Date.now());
  const past = addDays(today, -7), soon = addDays(today, 7), d3 = addDays(today, -3);
  reset({
    trainer_slots: [
      slot(901, { slot_start: kstAt(soon, "19:00") }),                       // 다가오는 칸(같은 요일 · 시각)
      slot(900, { slot_start: kstAt(past, "19:00") }),                       // 지난 칸 — 순서가 뒤섞여 와도 시각순으로 본다
      slot(902, { slot_start: kstAt(soon, "21:00"), status: "cancelled" }),  // 취소 칸은 안 온다
      slot(903, { slot_start: kstAt(soon, "10:00"), trainer_id: 22 }),        // 남의 칸은 안 온다
    ],
    slot_bookings: [bk(60, 901, 10, "booked", { course_id: 1 }), bk(61, 901, 106, "cancelled", { course_id: 3 })],
    course_sessions: [
      { id: 81, slot_id: 900, held_on: past, start_time: "19:00:00", duration_min: 180, label: "심화반", status: "done", trainer_id: 4 },
      { id: 82, slot_id: null, held_on: d3, start_time: "09:00:00", duration_min: 120, label: "중급반", status: "done", trainer_id: 4 },
      { id: 83, slot_id: null, held_on: d3, start_time: null, duration_min: 180, label: "중급반", status: "done", trainer_id: 4 },   // 시각 없음 — 묶음 없음
    ],
    course_attendance: [
      { id: 1, session_id: 81, course_id: 1, units: 1, status: "done" },
      { id: 2, session_id: 81, course_id: 3, units: 1, status: "done" },
      { id: 3, session_id: 81, course_id: 2, units: 1, status: "cancelled" },
      { id: 4, session_id: 82, course_id: 2, units: 1, status: "done" },
    ],
  });
  assert.deepEqual(await call(22, "/course-classes"), { status: 403, json: { error: { code: "owner_only" } } });
  const r = await call(4, "/course-classes");
  assert.equal(r.status, 200);
  assert.equal(r.json.today, today);
  assert.deepEqual(r.json.levels.map((l) => [l.courseLevel, l.level, l.headcount]),
    [["beginner", "초급반", 0], ["intermediate", "중급반", 1], ["advanced", "심화반", 1]]);
  const [beg, mid, adv] = r.json.levels;
  assert.deepEqual([beg.students, beg.classes], [[], []]);
  assert.deepEqual(mid.students, [{ studentKey: S(11), studentDisplayName: "나", studentPubgName: null, unitsLeft: 7, unitsTotal: 8, overdrawn: false }]);
  assert.deepEqual(mid.classes, [{ classKey: `intermediate|${wdOf(d3)}|09:00`, courseLevel: "intermediate", weekday: wdOf(d3), weekdayLabel: WD[wdOf(d3)],
    startTime: "09:00", durationMin: 120, capacity: null, headcount: 1, nextSlot: null,
    recent: [{ on: d3, slotId: null, sessionKey: portal.opaqueId("course_session", 82), attendedCount: 1 }] }]);
  assert.deepEqual(adv.students.map((x) => [x.studentKey, x.unitsLeft]), [[S(10), 5]]);       // 테스트 계정(#106)은 빠진다
  assert.deepEqual(adv.classes, [{ classKey: `advanced|${wdOf(past)}|19:00`, courseLevel: "advanced", weekday: wdOf(past), weekdayLabel: WD[wdOf(past)],
    startTime: "19:00", durationMin: 180, capacity: 3, headcount: 1,
    nextSlot: { slotId: SL(901), startAt: kstAt(soon, "19:00"), bookedCount: 1, seatsLeft: 2 },
    recent: [{ on: past, slotId: SL(900), sessionKey: portal.opaqueId("course_session", 81), attendedCount: 2 }] }]);
  const all = await call(4, "/course-classes?includeTest=1");
  assert.deepEqual(all.json.levels[2].students.map((x) => x.studentKey), [S(10), S(106)]);    // 이름순
  assert.equal(all.json.levels[2].headcount, 2);
  // 반 없는 칸이 없으면 반 없는 묶음은 비어 있고, 명단은 진행 중인 반 수업 강의가 있는 사람 전부다
  assert.deepEqual(r.json.classes, []);
  assert.equal(r.json.headcount, 2);
  assert.deepEqual(r.json.students.map((x) => [x.studentKey, x.courseLevel, x.unitsLeft, x.courses.length]), [[S(10), "advanced", 5, 1], [S(11), "intermediate", 7, 1]]);
  assert.deepEqual(r.json.students[0].courses, [{ courseKey: portal.opaqueId("course", 1), courseLevel: "advanced", level: "심화반", unitsLeft: 5, unitsTotal: 8 }]);
});

test("반 목록 — 반 없는 칸(§59e) 묶음 · 반 없이 기록한 회차 · 명단 = 전체(강의 둘이면 courses 둘)", async () => {
  const today = kst(Date.now());
  const past = addDays(today, -7), soon = addDays(today, 7);
  reset({
    trainer_slots: [slot(921, { slot_start: kstAt(soon, "19:00"), course_level: null }), slot(920, { slot_start: kstAt(past, "19:00"), course_level: null })],
    slot_bookings: [bk(63, 921, 10, "booked", { course_id: 1 })],
    course_sessions: [
      { id: 84, slot_id: 920, held_on: past, start_time: "19:00:00", duration_min: 180, label: null, status: "done", trainer_id: 4 },
      { id: 85, slot_id: null, held_on: past, start_time: "09:00:00", duration_min: 180, label: null, status: "done", trainer_id: 4 },
    ],
    course_attendance: [
      { id: 5, session_id: 84, course_id: 1, units: 1, status: "done" },
      { id: 6, session_id: 84, course_id: 2, units: 1, status: "done" },
      { id: 7, session_id: 85, course_id: 2, units: 1, status: "done" },
    ],
  });
  db.courses.push(course(4, 11, "초급반", { started_on: "2026-09-01" }));
  const r = await call(4, "/course-classes");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.classes.map((c) => [c.classKey, c.courseLevel, c.startTime, c.headcount, c.nextSlot?.slotId ?? null,
    c.recent.map((d) => [d.on, d.attendedCount])]),
    [[`all|${wdOf(past)}|09:00`, null, "09:00", 2, null, [[past, 1]]],
     [`all|${wdOf(past)}|19:00`, null, "19:00", 2, SL(921), [[past, 2]]]]);
  assert.deepEqual(r.json.levels.map((l) => l.classes.length), [0, 0, 0]);          // 반 없는 칸은 반 묶음에 안 들어간다
  const nb = r.json.students.find((x) => x.studentKey === S(11));
  assert.deepEqual(nb.courses.map((c) => c.courseLevel), ["intermediate", "beginner"]);   // 먼저 시작한 강의부터
});

test("칸 있는 날 가드 — 그날 같은 반 직강 칸이 있으면 칸 없이 출석 · 정정을 409 slot_exists(칸 id)로 돌려보낸다", async () => {
  const today = kst(Date.now());
  reset({ trainer_slots: [slot(911, { slot_start: kstAt(today, "21:00"), status: "cancelled" }), slot(910, { slot_start: kstAt(today, "19:00") })] });
  rpcOut.record_course_attendance = { sessionId: 75, heldOn: today, level: "심화반", recorded: [], alreadyRecorded: [], noShow: [] };
  const body = { courseLevel: "advanced", heldOn: today, present: [S(10)] };
  const exists = { status: 409, json: { error: { code: "slot_exists", slotId: SL(910) } } };
  assert.deepEqual(await call(4, "/course-attendance", "POST", { ...body, startTime: "19:00" }), exists);
  assert.deepEqual(await call(4, "/course-attendance", "POST", body), exists);                    // 시각을 안 주면 그날 그 반 칸 아무거나
  assert.deepEqual(argsOf("record_course_attendance"), []);
  assert.equal((await call(4, "/course-attendance", "POST", { ...body, startTime: "21:00" })).status, 200);   // 취소 칸 시각은 막지 않는다
  assert.equal((await call(4, "/course-attendance", "POST", { ...body, startTime: "09:00" })).status, 200);   // 다른 시각 수업
  assert.equal((await call(4, "/course-attendance", "POST", { ...body, courseLevel: "intermediate" })).status, 200);   // 다른 반
  // 정정도 칸 없이 보낼 때 같은 가드를 탄다
  assert.deepEqual(await call(4, "/course-attendance/corrections", "POST",
    { kind: "add", studentId: S(10), reason: "출석 누락", courseLevel: "advanced", heldOn: today, startTime: "19:00" }), exists);
  assert.deepEqual(argsOf("correct_course_attendance"), []);
  // 반 없이 기록하면 어느 반 칸이든 걸린다
  assert.deepEqual(await call(4, "/course-attendance", "POST", { heldOn: today, present: [S(10)], startTime: "19:00" }), exists);
  // 반 없는 칸(§59e)은 어느 반 기록이든 걸린다
  db.trainer_slots.push(slot(912, { slot_start: kstAt(today, "09:00"), course_level: null }));
  assert.deepEqual(await call(4, "/course-attendance", "POST", { ...body, courseLevel: "intermediate", startTime: "09:00" }),
    { status: 409, json: { error: { code: "slot_exists", slotId: SL(912) } } });
});

test("회차 정정 — 출석 추가 · 보강: 원장만 · 사유 필수 · 칸 없이(반 · 날짜) 또는 칸으로 · 응답 키 · 기록(admin_audit) · DB 코드", async () => {
  const today = kst(Date.now()), d2 = addDays(today, -2), d1 = addDays(today, -1);
  reset({ trainer_slots: [slot(920, { slot_start: kstAt(d1, "19:00") })] });
  const fake = (sessionId, heldOn) => (a) => {
    db.course_attendance.push({ id: 700 + db.course_attendance.length, session_id: sessionId, course_id: 1, units: 1, status: "done" });
    return { sessionId, heldOn, level: "심화반", kind: a.p_kind,
      recorded: [{ studentId: 10, courseId: 1, unitsLeft: "4.00", overdrawn: false }], alreadyRecorded: [], noShow: [] };
  };
  rpcOut.correct_course_attendance = fake(90, d2);
  const body = { kind: "makeup", studentId: S(10), reason: "  월요일 결석 보강  ", courseLevel: "advanced", heldOn: d2, startTime: "14:00" };
  assert.deepEqual(await call(22, "/course-attendance/corrections", "POST", body), { status: 403, json: { error: { code: "owner_only" } } });
  const r = await call(4, "/course-attendance/corrections", "POST", body);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { kind: "makeup", attendanceKey: CA(700), sessionKey: portal.opaqueId("course_session", 90),
    heldOn: d2, courseLevel: "advanced", studentKey: S(10), unitsLeft: 4, overdrawn: false });
  assert.deepEqual(argsOf("correct_course_attendance")[0], { p_trainer_id: 4, p_kind: "makeup", p_student_id: 10, p_held_on: d2, p_level: "심화반",
    p_slot_id: null, p_start_time: "14:00", p_duration_min: 180, p_reason: "월요일 결석 보강", p_actor: "staff:4", p_same_day_ok: false });
  assert.deepEqual(auditRows().map((x) => [x.actor_id, x.action, x.target, x.detail.reason, x.detail.heldOn, x.detail.studentId]),
    [["staff:4", "course.attendance.makeup", "course_attendance:700", "월요일 결석 보강", d2, 10]]);

  // 칸으로 — 반 · 시각 · 길이는 칸이 정한다(같이 보내면 400) · 가드를 타지 않는다
  calls.rpcArgs.length = 0;
  rpcOut.correct_course_attendance = fake(91, d1);
  const r2 = await call(4, "/course-attendance/corrections", "POST", { kind: "add", studentId: S(10), reason: "체크 누락", slotId: SL(920), sameDayOk: true });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.kind, "add");
  assert.deepEqual(argsOf("correct_course_attendance")[0], { p_trainer_id: 4, p_kind: "add", p_student_id: 10, p_held_on: null, p_level: null,
    p_slot_id: 920, p_start_time: null, p_duration_min: null, p_reason: "체크 누락", p_actor: "staff:4", p_same_day_ok: true });

  // 형식 · 사유 · 날짜 — 전부 400
  const old = addDays(today, -400), tomorrow = addDays(today, 1);
  for (const [bad, code] of [
    [{ ...body, kind: "fix" }, "invalid_body"], [{ ...body, studentId: "x" }, "invalid_body"], [{ ...body, studentId: SL(10) }, "invalid_body"],
    [{ ...body, reason: undefined }, "reason_required"], [{ ...body, reason: " 가 " }, "reason_required"],
    [{ ...body, reason: "가".repeat(201) }, "reason_required"], [{ ...body, reason: 5 }, "invalid_body"],
    [{ ...body, slotId: SL(920) }, "invalid_body"],                                          // 칸과 반을 같이
    [{ kind: "add", studentId: S(10), reason: "사유", slotId: SL(920), startTime: "19:00" }, "invalid_body"],
    [{ kind: "add", studentId: S(10), reason: "사유", slotId: "x" }, "invalid_body"],
    [{ ...body, heldOn: tomorrow }, "future_date"], [{ ...body, heldOn: old }, "invalid_body"], [{ ...body, heldOn: "2026-02-30" }, "invalid_body"],
    [{ ...body, startTime: "7pm" }, "invalid_body"], [{ ...body, durationMin: 200 }, "invalid_body"], [{ ...body, sameDayOk: "y" }, "invalid_body"],
    [{ ...body, games: 1 }, "invalid_body"],
  ]) {
    const x = await call(4, "/course-attendance/corrections", "POST", bad);
    assert.deepEqual([x.status, x.json?.error?.code], [400, code], JSON.stringify(bad));
  }
  // DB 판정 코드 그대로 — 한 명이라 사람별 코드를 바로 · 그 회차에 이미 있으면 already_recorded
  for (const [out, status, code] of [
    [{ error: "students_rejected", rejected: [{ studentId: 10, code: "level_mismatch" }] }, 409, "level_mismatch"],
    [{ error: "students_rejected", rejected: [{ studentId: 10, code: "already_today" }] }, 409, "already_today"],
    [{ sessionId: 90, heldOn: d2, level: "심화반", recorded: [], alreadyRecorded: [10], noShow: [] }, 409, "already_recorded"],
    [{ error: "already_recorded" }, 409, "already_recorded"], [{ error: "session_cancelled" }, 409, "session_cancelled"],
    [{ error: "reason_required" }, 400, "reason_required"], [{ error: "future_date" }, 400, "future_date"],
  ]) {
    rpcOut.correct_course_attendance = out;
    const x = await call(4, "/course-attendance/corrections", "POST", body);
    assert.deepEqual([x.status, x.json?.error?.code], [status, code], JSON.stringify(out));
  }
  assert.equal(auditRows().length, 2);                                                       // 실패는 기록하지 않는다
});

test("회차 정정 — 출석 취소: 원장만 · 사유 필수 · cancel_course_attendance · 응답 키 · 기록 · 묶음 행 · 이미 취소 · 없는 출석", async () => {
  reset();
  rpcOut.cancel_course_attendance = { cancelled: true, attendanceId: 26, courseId: 1, studentId: 10, heldOn: "2026-09-30", unitsLeft: "6.00" };
  assert.deepEqual(await call(22, `/course-attendance/${CA(26)}/cancel`, "POST", { reason: "잘못 누름" }),
    { status: 403, json: { error: { code: "owner_only" } } });
  const r = await call(4, `/course-attendance/${CA(26)}/cancel`, "POST", { reason: " 잘못 누름 " });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { cancelled: true, attendanceKey: CA(26), courseKey: portal.opaqueId("course", 1), studentKey: S(10),
    heldOn: "2026-09-30", unitsLeft: 6 });
  assert.deepEqual(argsOf("cancel_course_attendance")[0], { p_trainer_id: 4, p_attendance_id: 26, p_reason: "잘못 누름", p_actor: "staff:4" });
  assert.deepEqual(auditRows().map((x) => [x.action, x.target, x.detail.reason, x.detail.studentId]),
    [["course.attendance.cancel", "course_attendance:26", "잘못 누름", 10]]);
  for (const [path, body, code] of [
    [`/course-attendance/${CA(26)}/cancel`, {}, "reason_required"],
    [`/course-attendance/${CA(26)}/cancel`, { reason: "x" }, "reason_required"],
    [`/course-attendance/${CA(26)}/cancel`, { reason: "사유", extra: 1 }, "invalid_body"],
    ["/course-attendance/zz/cancel", { reason: "사유" }, "invalid_body"],
    [`/course-attendance/${S(26)}/cancel`, { reason: "사유" }, "invalid_body"],             // 다른 종류의 키
  ]) assert.deepEqual((await call(4, path, "POST", body)).json, { error: { code } }, path + JSON.stringify(body));
  for (const [code, status] of [["already_cancelled", 409], ["bulk_row", 409], ["not_found", 404]]) {
    rpcOut.cancel_course_attendance = { error: code };
    assert.deepEqual(await call(4, `/course-attendance/${CA(26)}/cancel`, "POST", { reason: "사유" }), { status, json: { error: { code } } });
  }
  assert.equal(auditRows().length, 1);
});

test("원장 홈 — 직강 숫자(이번 주 강의 · 오늘 · 출석 · 결석) · 남은 회차 적은 직강생(2 이하 · 음수 먼저 · 테스트 제외) · 취소 출석은 명단 밖", async () => {
  reset({
    trainer_slots: [
      slot(950, { slot_start: "2025-01-07T10:00:00Z" }),                                   // 1/7 19:00 KST
      slot(951, { slot_start: "2025-01-08T00:00:00Z" }),                                   // 1/8 09:00 KST(오늘)
      slot(952, { slot_start: "2025-01-09T00:00:00Z", status: "cancelled" }),
    ],
    slot_bookings: [bk(960, 950, 10, "done", { course_id: 1 }), bk(961, 950, 11, "no_show"), bk(962, 951, 10, "booked", { course_id: 1 })],
    course_sessions: [
      { id: 970, held_on: "2025-01-07", start_time: "19:00:00", duration_min: 180, label: "심화반", status: "done", slot_id: 950, trainer_id: 4 },
      { id: 971, held_on: "2025-01-08", start_time: "14:00:00", duration_min: 180, label: "중급반", status: "done", slot_id: null, trainer_id: 4 },
      { id: 972, held_on: "2025-01-09", start_time: "14:00:00", duration_min: 180, label: "중급반", status: "done", slot_id: null, trainer_id: 4 },
    ],
    course_attendance: [
      { id: 1, session_id: 970, course_id: 1, units: 1, status: "done" },
      { id: 2, session_id: 970, course_id: 3, units: 1, status: "cancelled" },
      { id: 3, session_id: 971, course_id: 2, units: 1, status: "done" },
      { id: 4, session_id: 972, course_id: 2, units: 1, status: "cancelled" },
    ],
    courses: [course(1, 10, "심화반", { confirmed_units: 6 }), course(2, 11, "중급반"), course(3, 106, "심화반", { units_total: 2 }),
      course(5, 12, "초급반", { units_total: 4, confirmed_units: 5 })],
  });
  const r = await call(4, "/owner/dashboard?date=2025-01-08");
  assert.equal(r.status, 200);
  const { courseSummary: cs, lessons } = r.json;
  // 강의 = 직강 칸 2(취소 칸 제외) + 칸 없이 기록한 회차 중 출석 있는 것 1(취소 출석뿐인 972 제외)
  assert.deepEqual([cs.classesWeek, cs.classesToday, cs.attendanceWeek, cs.absentWeek], [3, 2, 2, 1]);
  assert.deepEqual(cs.lowUnits, [
    { studentKey: S(12), displayName: "다", pubgName: null, courseLevel: "beginner", unitsLeft: -1, unitsTotal: 4 },
    { studentKey: S(10), displayName: "가", pubgName: null, courseLevel: "advanced", unitsLeft: 1, unitsTotal: 8 },
  ]);                                                                                       // #106(테스트 · 남은 2)은 빠진다
  assert.deepEqual(lessons.find((l) => l.key === portal.opaqueId("course_session", 970)).students.map((x) => x.displayName), ["가"]);
  assert.deepEqual(lessons.find((l) => l.key === portal.opaqueId("course_session", 972)).students, []);
  assert.equal(r.json.thresholds.courseLowUnits, 2);
});

test("수강생 직강 카드 — 출석 이력(최근부터 · 종류 · 취소 · 취소 회차 제외 · 메모 원문 없음) · 다음 강의(그 강의 예약 중 가장 이른 것) · 내부 id 없음", async () => {
  const t1 = at(grid(Date.now() + 2 * DAY)), t2 = at(grid(Date.now() + 9 * DAY));
  reset({
    courses: [course(1, 10, "심화반", { confirmed_units: 2 }), course(6, 10, "심화반", { status: "cancelled", started_on: "2026-06-01" })],
    course_sessions: [
      { id: 980, held_on: "2026-09-28", start_time: "19:00:00", status: "done", source: "panel" },
      { id: 981, held_on: "2026-01-16", start_time: null, status: "done", source: "sheet_import" },
      { id: 982, held_on: "2026-09-29", start_time: "19:00:00", status: "cancelled", source: "panel" },
      { id: 983, held_on: "2026-09-30", start_time: "09:00:00", status: "done", source: "panel" },
      { id: 984, held_on: "2026-09-27", start_time: "09:00:00", status: "done", source: "panel" },
    ],
    course_attendance: [
      { id: 1, session_id: 980, course_id: 1, units: 1, status: "done", memo: null },
      { id: 2, session_id: 981, course_id: 1, units: 3, status: "done", memo: "이관 메모 원문" },
      { id: 3, session_id: 982, course_id: 1, units: 1, status: "done", memo: null },
      { id: 4, session_id: 983, course_id: 1, units: 1, status: "done", memo: "보강" },
      { id: 5, session_id: 984, course_id: 1, units: 1, status: "cancelled", memo: "추가" },
    ],
    trainer_slots: [slot(991, { slot_start: t2 }), slot(990, { slot_start: t1 }),
      slot(992, { slot_start: t1, lesson_type: "participate", course_level: null, trainer_id: 22 })],
    slot_bookings: [bk(996, 991, 10, "booked", { course_id: 1 }), bk(995, 990, 10, "booked", { course_id: 1 }), bk(997, 992, 10, "booked")],
  });
  const r = await callStudent(10, "/summary");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.courses.length, 1);                                                    // 취소 강의는 숨김(종전 그대로)
  const [c] = r.json.courses;
  assert.deepEqual(c.attendance, [
    { on: "2026-09-30", startTime: "09:00", units: 1, kind: "makeup" },
    { on: "2026-09-28", startTime: "19:00", units: 1, kind: "attend" },
    { on: "2026-01-16", startTime: null, units: 3, kind: "import" },
  ]);
  assert.deepEqual(c.nextClass, { bookingId: B(995), startAt: t1, durationMin: 180, courseLevel: "advanced" });
  // 완료 = done 1 + 3 + 1(취소 회차의 출석도 DB 식처럼 센다) + 1 = 6 · 확인 2 → 8 · 남은 0
  assert.deepEqual([c.unitsTotal, c.completedUnits, c.remainingUnits], [8, 8, 0]);
  const body = JSON.stringify(r.json);
  for (const leak of ["courseId", "이관 메모"]) assert.equal(body.includes(leak), false, leak);
});

// ════════ 닫지 않은 수업(계약 trainer-portal-api §9.34 · 지휘 10/7) — GET /slots 의 unclosed ════════
test("GET /slots unclosed — 끝난 시각이 지난 열린 예약만 · 개인(예약 길이) · 참여형 · 직강 · 진행 중 · done · 테스트 계정 · 남의 칸 · 상태는 안 바뀐다", async () => {
  const now = Date.now();
  const ago = (h) => at(grid(now - h * HOUR));
  reset({
    trainer_slots: [
      slot(950, { slot_start: ago(30), lesson_type: "personal", duration_min: 30, course_level: null }),       // 개인 — 예약 길이 60
      slot(951, { slot_start: ago(26), lesson_type: "participate", duration_min: 120, course_level: null }),   // 참여형 — 예약 셋(하나는 테스트 계정)
      slot(952, { slot_start: ago(5) }),                                                                       // 직강(180분)
      slot(953, { slot_start: at(grid(now - 1 * HOUR)), lesson_type: "participate", duration_min: 120, course_level: null }),  // 아직 진행 중
      slot(954, { slot_start: ago(50), lesson_type: "personal", duration_min: 30, course_level: null }),       // 48시간 지나 「확인 필요」
      slot(955, { trainer_id: 22, slot_start: ago(30), lesson_type: "personal", duration_min: 30, course_level: null }),  // 남의 칸
    ],
    slot_bookings: [
      bk(70, 950, 12, "booked", { duration_min: 60 }),
      bk(71, 951, 10), bk(72, 951, 12), bk(73, 951, 106),
      bk(74, 952, 10),
      bk(75, 953, 12),
      bk(76, 954, 12, "pending_review"),
      bk(77, 950, 10, "done"),
      bk(78, 955, 12),
    ],
  });
  const before = JSON.stringify(db.slot_bookings);
  const r = await call(4, "/slots");
  assert.equal(r.status, 200);
  const u = r.json.unclosed;
  assert.deepEqual(u.items.map((x) => x.bookingId), [B(76), B(70), B(71), B(72), B(74)]);      // 끝난 순 · 같으면 번호 순
  assert.deepEqual([u.count, u.lessons], [5, 4]);
  assert.equal(u.oldestEndAt, new Date(grid(now - 50 * HOUR) + 30 * 60_000).toISOString());
  assert.deepEqual(u.items[1], { bookingId: B(70), slotId: SL(950), startAt: ago(30),
    endAt: new Date(grid(now - 30 * HOUR) + 60 * 60_000).toISOString(), lessonType: "personal", needsReview: false });
  assert.deepEqual([u.items[0].needsReview, u.items[4].lessonType], [true, "course"]);
  // 같은 응답의 카드로 바로 간다 — id 가 칸 목록의 예약 · 칸 id 와 같다
  const cards = new Set(r.json.slots.flatMap((s) => s.bookings.map((b) => `${s.id}|${b.id}`)));
  for (const x of u.items) assert.ok(cards.has(`${x.slotId}|${x.bookingId}`), x.bookingId);
  assert.ok(!JSON.stringify(u).includes(S(12)) && !JSON.stringify(u).includes("studentKey"), "수강생을 싣지 않는다");
  // 세기만 한다 — 예약 표를 쓰지 않는다
  assert.equal(JSON.stringify(db.slot_bookings), before);
  assert.deepEqual(calls.write.filter(([, t]) => t === "slot_bookings"), []);
  // 남의 칸은 그 트레이너에게만 · 칸이 없으면 0 모양
  assert.deepEqual((await call(22, "/slots")).json.unclosed.items.map((x) => x.bookingId), [B(78)]);
  reset();
  assert.deepEqual((await call(22, "/slots")).json.unclosed, { count: 0, lessons: 0, oldestEndAt: null, items: [] });
});

// ════════ 트레이너봇 한 줄 예약의 마감 예외(§83 · 계약 §9.37.1) ════════
test("대신 넣기 untilStart — 개인 칸 book_slot_trainer · 함수 없으면 409 booking_closed · 앱(플래그 없음)은 book_slot 그대로", async () => {
  const personal = slot(910, { trainer_id: 22, lesson_type: "personal", capacity: 1, duration_min: null, course_level: null,
    slot_start: at(grid(Date.now() + HOUR)) });
  const group = slot(911, { trainer_id: 22, lesson_type: "participate", course_level: null, duration_min: 60 });
  reset({ trainer_slots: [personal, group] });
  rpcOut.book_slot_trainer = () => ({ bookingId: 60, gamesHeld: 5, slotsHeld: 2 });
  rpcOut.book_slot = () => ({ error: "booking_closed" });
  const ok = await call(22, `/slots/${SL(910)}/bookings`, "POST", { studentId: S(10), durationMin: 60, untilStart: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.bookingId, B(60));
  assert.deepEqual(argsOf("book_slot_trainer")[0], { p_student_id: 10, p_slot_id: 910, p_duration_min: 60 });
  assert.deepEqual(argsOf("book_slot"), []);
  // 플래그 없음 = 종전 길(3시간 마감)
  assert.deepEqual(await call(22, `/slots/${SL(910)}/bookings`, "POST", { studentId: S(10), durationMin: 60 }),
    { status: 409, json: { error: { code: "booking_closed" } } });
  // 값은 true 만
  assert.equal((await call(22, `/slots/${SL(910)}/bookings`, "POST", { studentId: S(10), durationMin: 60, untilStart: false })).status, 400);
  // §83 미실행(PostgREST 404 → throw) — 3시간 마감과 같게 답한다
  rpcOut.book_slot_trainer = () => { throw new Error("PGRST202"); };
  assert.deepEqual(await call(22, `/slots/${SL(910)}/bookings`, "POST", { studentId: S(10), durationMin: 60, untilStart: true }),
    { status: 409, json: { error: { code: "booking_closed" } } });
});

// 그룹 칸도 트레이너 대신 넣기는 시작 시각까지(오너 10/17 「트레이너는 열기」) · 수강생 본인 예약 · 상담은 3시간 마감 그대로
test("대신 넣기 untilStart — 시작 2시간 남은 그룹 칸에 2명 넣기 · 선차감 0 · 플래그 없으면 3시간 마감 · 상담 칸은 400", async () => {
  const soon = at(grid(Date.now() + 2 * HOUR));
  const group = slot(912, { trainer_id: 22, lesson_type: "participate", capacity: 3, course_level: null, duration_min: 120, slot_start: soon });
  const watch = slot(913, { trainer_id: 22, lesson_type: "spectate", capacity: 3, course_level: null, duration_min: 120, slot_start: soon });
  const consult = slot(914, { trainer_id: 22, lesson_type: "consult", capacity: 1, course_level: null, duration_min: 60, slot_start: soon });
  reset({ trainer_slots: [group, watch, consult] });
  let n = 70;
  rpcOut.book_slot_trainer = () => ({ bookingId: n++, gamesHeld: 0, slotsHeld: 1 });
  rpcOut.book_slot = () => ({ error: "booking_closed" });   // 수강생 길 = 3시간 마감
  for (const sid of [10, 12]) {
    const r = await call(22, `/slots/${SL(912)}/bookings`, "POST", { studentId: S(sid), untilStart: true });
    assert.equal(r.status, 200, `student ${sid}`);
    assert.equal(r.json.gamesHeld, 0);
  }
  assert.deepEqual(argsOf("book_slot_trainer").map((a) => [a.p_student_id, a.p_slot_id, a.p_duration_min]), [[10, 912, null], [12, 912, null]]);
  assert.equal((await call(22, `/slots/${SL(913)}/bookings`, "POST", { studentId: S(10), untilStart: true })).status, 200);
  // 플래그 없음(앱 · 수강생과 같은 book_slot) = 3시간 마감 그대로
  assert.deepEqual(await call(22, `/slots/${SL(912)}/bookings`, "POST", { studentId: S(10) }),
    { status: 409, json: { error: { code: "booking_closed" } } });
  // 상담 칸은 예외 없음
  assert.equal((await call(22, `/slots/${SL(914)}/bookings`, "POST", { studentId: S(10), untilStart: true })).status, 400);
  assert.equal(argsOf("book_slot_trainer").length, 3);
});

// ════════ 예약 한 건 바꾸기 · 취소(§84 · 계약 §9.38 · 트레이너봇) ════════
test("바꾸기 · 취소 라우트 — 본문 검사 · 함수 인자 · 기록 · 수강생 DM · 원장 DM 은 3시간 안 · 트레이너 것만 · 함수 없으면 503", async () => {
  reset();
  process.env.MRI_OWNER_ID = "owner-dm";
  const start = Date.parse("2026-10-20T12:00:00Z"), next = Date.parse("2026-10-21T11:00:00Z");
  rpcOut.trainer_cancel_booking = (a) => ({ cancelled: true, gamesRestored: 10, studentId: 10, slotStart: at(start), lessonType: "personal",
    durationMin: 120, lateWindow: a.p_late != null, late: a.p_late, lateCharged: a.p_late === "student" ? 3 : 0,
    lateRequestId: a.p_late === "student" ? 77 : null, remainingAfter: a.p_late === "student" ? 17 : null });
  // 본문 검사 — late 값 · 모르는 칸 · id
  assert.equal((await call(22, `/bookings/${B(50)}/cancel`, "POST", { late: "maybe" })).status, 400);
  assert.equal((await call(22, `/bookings/${B(50)}/cancel`, "POST", { why: "x" })).status, 400);
  assert.equal((await call(22, `/bookings/50/cancel`, "POST", {})).status, 400);
  assert.deepEqual(argsOf("trainer_cancel_booking"), []);
  // 3시간 밖 취소
  const c1 = await call(22, `/bookings/${B(50)}/cancel`, "POST", {});
  assert.deepEqual(c1, { status: 200, json: { cancelled: true, gamesRestored: 10, late: null, lateCharged: 0, remainingAfter: null } });
  assert.deepEqual(argsOf("trainer_cancel_booking")[0], { p_trainer_id: 22, p_booking_id: 50, p_late: null });
  assert.deepEqual(dms.map((d) => d.to), ["s10"]);                     // 담당 = 진행 · 3시간 밖 → 원장 DM 없음
  assert.equal(dms[0].text, "수업이 취소됐어요 — 10/20(화) 21:00\n예약으로 잡아 둔 수업 회차는 돌아왔어요\n궁금한 건 이무리 원장님께 물어보세요");
  assert.equal(auditRows().at(-1).action, "booking.trainer_cancel");
  // 3시간 안 · 수강생 사정 → 3판 문구 · 원장 DM(#번호)
  dms = [];
  const c2 = await call(22, `/bookings/${B(50)}/cancel`, "POST", { late: "student" });
  assert.equal(c2.json.lateCharged, 3);
  assert.equal(c2.json.remainingAfter, 17);
  assert.match(dms.find((d) => d.to === "s10").text, /시작 3시간 안 취소라 약관대로 3회가 차감됐어요/);
  assert.equal(dms.find((d) => d.to === "owner-dm").text, "[트레이너봇] 3시간 안 취소 — 트레이너A · #10 · 10/20(화) 21:00 취소 · 수강생 사정(늦은 취소 3회)");
  assert.equal(auditRows().at(-1).detail.late_request_id, 77);
  // 원장 본인이 한 것은 원장 DM 없음
  dms = [];
  await call(4, `/bookings/${B(50)}/cancel`, "POST", { late: "agreed" });
  assert.equal(dms.some((d) => d.to === "owner-dm"), false);
  // 함수 오류 코드 → 상태
  rpcOut.trainer_cancel_booking = () => ({ error: "late_reason_required" });
  assert.deepEqual(await call(22, `/bookings/${B(50)}/cancel`, "POST", {}), { status: 400, json: { error: { code: "late_reason_required" } } });
  rpcOut.trainer_cancel_booking = () => ({ error: "already_started" });
  assert.equal((await call(22, `/bookings/${B(50)}/cancel`, "POST", {})).status, 409);
  // §84 미실행(함수 없음 → throw) — 503 · 아무것도 안 바뀐다
  rpcOut.trainer_cancel_booking = () => { throw new Error("PGRST202"); };
  assert.deepEqual(await call(22, `/bookings/${B(50)}/cancel`, "POST", {}), { status: 503, json: { error: { code: "portal_unavailable" } } });

  // 옮기기
  dms = [];
  rpcOut.trainer_move_booking = (a) => ({ bookingId: 61, gamesHeld: 13, unitsLeft: null, studentId: 10, oldStart: at(start), oldDurationMin: 120,
    newStart: a.p_new_start, durationMin: a.p_duration_min ?? 120, lessonType: "personal", lateWindow: a.p_late != null, late: a.p_late,
    lateCharged: a.p_late === "student" ? 3 : 0, lateRequestId: null, remainingAfter: null });
  assert.equal((await call(22, `/bookings/${B(50)}/move`, "POST", { startAt: "어제" })).status, 400);
  assert.equal((await call(22, `/bookings/${B(50)}/move`, "POST", { startAt: at(next), durationMin: 45 })).status, 400);
  const m1 = await call(22, `/bookings/${B(50)}/move`, "POST", { startAt: at(next), durationMin: 150, late: "agreed" });
  assert.deepEqual(m1, { status: 200, json: { bookingId: B(61), gamesHeld: 13, late: "agreed", lateCharged: 0, remainingAfter: null } });
  assert.deepEqual(argsOf("trainer_move_booking")[0], { p_trainer_id: 22, p_booking_id: 50, p_new_start: at(next), p_duration_min: 150, p_late: "agreed" });
  assert.equal(dms.find((d) => d.to === "s10").text, "수업 시간이 바뀌었어요 — 10/20(화) 21:00 → 10/21(수) 20:00 · 진행 트레이너A\n궁금한 건 이무리 원장님께 물어보세요");
  assert.equal(dms.find((d) => d.to === "owner-dm").text, "[트레이너봇] 3시간 안 변경 — 트레이너A · #10 · 10/20(화) 21:00 → 10/21(수) 20:00 · 사전 합의(차감 없음)");
  assert.equal(auditRows().at(-1).action, "booking.trainer_move");
  rpcOut.trainer_move_booking = () => ({ error: "no_course_slot" });
  assert.deepEqual(await call(4, `/bookings/${B(52)}/move`, "POST", { startAt: at(next) }), { status: 409, json: { error: { code: "no_course_slot" } } });
  delete process.env.MRI_OWNER_ID;
});

// ════════ 트레이너봇 그룹 잡기(계약 §9.37.1b) — 기존 길(칸 열기 · 대신 넣기)만 쓴다 ════════
test("그룹 잡기 — 칸 하나 + 두 명 넣기 → 두 수강생 앱 일정에 같은 칸 · 선차감 0(book_slot 길이 없음 · 판수 줄 없음)", async () => {
  const start = grid(Date.now() + 2 * DAY);
  reset({ trainer_slots: [slot(930, { trainer_id: 22, lesson_type: "spectate", capacity: 4, duration_min: 120, course_level: null, slot_start: at(start) })] });
  let nextId = 70;
  rpcOut.book_slot = (a) => {
    db.slot_bookings.push(bk(nextId, a.p_slot_id, a.p_student_id, "booked", { games_held: 0 }));
    return { bookingId: nextId++, gamesHeld: 0, slotsHeld: 1 };
  };
  for (const sid of [10, 12]) {
    const r = await call(22, `/slots/${SL(930)}/bookings`, "POST", { studentId: S(sid) });
    assert.equal(r.status, 200);
    assert.equal(r.json.gamesHeld, 0);
  }
  assert.deepEqual(argsOf("book_slot").map((a) => a.p_duration_min), [null, null]);   // 그룹 = 길이 없음 → 함수가 선차감 0
  assert.equal(calls.write.filter(([, t]) => t === "lesson_sessions").length, 0);      // 수업 전 판수 줄 없음
  for (const sid of [10, 12]) {
    const a = await callStudent(sid, "/availability");
    assert.equal(a.status, 200);
    const mine = (a.json.slots || []).filter((x) => x.id === SL(930));
    assert.equal(mine.length, 1, `#${sid} 앱 일정에 그 칸`);
    assert.equal(mine[0].bookedByMe, true);
    assert.equal(mine[0].seatsLeft, 2);                                               // 남은 자리는 다른 수강생이 앱에서
  }
  assert.ok(dms.some((d) => d.to === "s10" && /수강권 회차는 수업 후에 차감돼요/.test(d.text)));
});

// ════════ [수업 안 함] hold · 지난 예약 휴강(계약 §9.39.2 · §9.31) ════════
test("hold — 칸 트레이너 · 원장만 · 개인 · 열린 예약 · 끝난 수업만 · 켜지기 전 409 · 기록만(예약 · 판수 안 바뀜)", async () => {
  const ended = at(grid(Date.now() - 5 * HOUR)), soon = at(grid(Date.now() + 5 * HOUR));
  reset({ trainer_slots: [slot(920, { trainer_id: 22, lesson_type: "personal", course_level: null, duration_min: 30, slot_start: ended }),
    slot(921, { trainer_id: 22, lesson_type: "personal", course_level: null, duration_min: 30, slot_start: soon }),
    slot(922, { trainer_id: 22, lesson_type: "participate", course_level: null, duration_min: 60, slot_start: ended })],
  slot_bookings: [bk(70, 920, 10, "booked", { games_held: 10, duration_min: 120 }), bk(71, 921, 10, "booked", { games_held: 5, duration_min: 60 }),
    bk(72, 922, 10), bk(73, 920, 12, "done", { games_held: 10, duration_min: 120 })] });
  acState = null;
  assert.deepEqual(await call(22, `/bookings/${B(70)}/hold`, "POST"), { status: 409, json: { error: { code: "not_ready" } } });
  acState = { since: at(Date.now() - DAY), hold: {}, done: {}, skip: {} };
  const before = JSON.stringify(db.slot_bookings);
  const ok = await call(22, `/bookings/${B(70)}/hold`, "POST");
  assert.deepEqual(ok, { status: 200, json: { held: true, already: false } });
  assert.equal(acState.hold[70].by, 22);
  assert.equal(JSON.stringify(db.slot_bookings), before);                            // 예약 · 판수는 그대로(원장이 휴강으로 닫는다)
  assert.equal((await call(4, `/bookings/${B(70)}/hold`, "POST")).json.already, true);   // 원장도 · 두 번 = 한 번
  assert.equal((await call(22, `/bookings/${B(71)}/hold`, "POST")).json.error.code, "not_ended");
  assert.equal((await call(22, `/bookings/${B(72)}/hold`, "POST")).status, 400);          // 그룹
  assert.equal((await call(22, `/bookings/${B(73)}/hold`, "POST")).json.error.code, "not_open");
  db.trainer_slots[0].trainer_id = 9;
  assert.equal((await call(22, `/bookings/${B(70)}/hold`, "POST")).status, 403);         // 남의 칸
});

test("cancel-past — 원장만 · 사유 2~200 · 지난 예약만 · 머리 + 꼬리 줄 cancelled · 선차감 풀림 · 기록 · 이미 닫힌 건 409", async () => {
  const ended = at(grid(Date.now() - 5 * HOUR)), soon = at(grid(Date.now() + 5 * HOUR));
  reset({ trainer_slots: [slot(930, { trainer_id: 22, lesson_type: "personal", course_level: null, duration_min: 30, slot_start: ended }),
    slot(931, { trainer_id: 22, lesson_type: "personal", course_level: null, duration_min: 30, slot_start: soon })],
  slot_bookings: [bk(80, 930, 10, "pending_review", { games_held: 10, duration_min: 60 }), bk(81, 930, 10, "booked", { span_head_id: 80 }),
    bk(82, 931, 10, "booked", { games_held: 5, duration_min: 60 }), bk(83, 930, 12, "done", { games_held: 5, duration_min: 60 })] });
  assert.deepEqual(await call(22, `/bookings/${B(80)}/cancel-past`, "POST", { reason: "휴강 — 원장 사정" }),
    { status: 403, json: { error: { code: "owner_only" } } });
  assert.equal((await call(4, `/bookings/${B(80)}/cancel-past`, "POST", { reason: "x" })).status, 400);
  assert.equal((await call(4, `/bookings/${B(82)}/cancel-past`, "POST", { reason: "휴강" })).json.error.code, "not_past");
  assert.equal((await call(4, `/bookings/${B(83)}/cancel-past`, "POST", { reason: "휴강" })).json.error.code, "not_cancellable");
  const ok = await call(4, `/bookings/${B(80)}/cancel-past`, "POST", { reason: "휴강 — 원장 사정" });
  assert.deepEqual(ok, { status: 200, json: { bookingId: B(80), status: "cancelled", gamesRestored: 10 } });
  assert.deepEqual(db.slot_bookings.filter((r) => [80, 81].includes(r.id)).map((r) => r.status), ["cancelled", "cancelled"]);
  assert.equal(db.slot_bookings.find((r) => r.id === 82).status, "booked");
  const audit = (db.admin_audit || []).find((r) => r.action === "booking.cancel");
  assert.equal(audit.target, "slot_bookings:80");
  assert.equal(audit.detail.reason, "휴강 — 원장 사정");
  assert.equal(dms.length, 0);                                                         // 수강생 DM 없음
  assert.equal((await call(4, `/bookings/${B(80)}/cancel-past`, "POST", { reason: "휴강" })).json.error.code, "not_cancellable");
});
