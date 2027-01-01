// node --test scripts/trainer-automation.test.cjs
// §9.80.7 · §9.80.8 · §9.83 · §9.84 · §9.84.1 · §9.84.2 트레이너·수강생 앱 자동화 백엔드 단위·라우트 통합 시험
//   - 순수 수학(§9.80.7 10분 무료 · 초과 구간 · 트레이너 지각 감면 · 수강생 지각 연장 · 노쇼 1시간 상한 · 5분 끊김 보정)
//   - Express 전체 라우트 14종 + 수강생 /availability §9.84.1 확장 + scrub/scrubTrainer 가드 + period_locks + 503 schema_missing 폴백
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret-phaseb-980";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-shared-secret-phaseb-980";

const auto = require("../trainer-automation.cjs");
const { groupGamesForMinutes } = require("../lesson-lengths.cjs");
const mountStudentPortal = require("../student-portal.cjs");
const mountTrainerPortal = require("../trainer-portal.cjs");
const mountBookingApi = require("../booking-api.cjs");

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const T = (kstStr) => Date.parse(`${kstStr}+09:00`);
const ISO = (kstStr) => new Date(T(kstStr)).toISOString();

const DRAFT_KEYS = [
  "autoAt", "bookedMinutes", "draftGames", "draftId", "endAt", "joinedAt", "kind",
  "lateChoice", "lateSuggest", "lateWaiveGames", "leftAt", "rule", "startAt",
  "state", "studentLabel", "studentLateMin", "trainerLateMin", "voiceMinutes",
];
const UNAVAIL_KEYS = ["endMin", "id", "kind", "onDate", "overlaps", "startMin", "validFrom", "validTo", "weekday"];
const PENDING_KEYS = ["autoConfirmAt", "bookingId", "durationMin", "joined", "kind", "startAt", "studentLabel"];
const SCHED_KEYS = ["cancelledAt", "capacity", "durationMin", "id", "kind", "nextSlots", "startMin", "validFrom", "validTo", "weekday"];

const sortedKeys = (o) => Object.keys(o).sort();

// ═══════════════════════════════════════════════════════════
// 1. §9.80.7 순수 수학 테스트
// ═══════════════════════════════════════════════════════════

test("§9.80.7 개인 레슨 1시간(5P) — 정시 · 8분 무료 · 15분 +1P · 35분 +3P", () => {
  const slot = { id: 1, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: "personal" };
  const booking = { id: 101, slot_id: 1, student_id: 901, status: "booked", duration_min: 60, games_held: 5 };
  const student = { id: 901, name: "수강생A", discord_id: "stu_1" };
  const nowMs = T("2026-12-09T17:00:00");

  const run = (endKst) => auto.computeVoiceDraft({
    draftId: "bk_101", booking, slot, student, trainerDiscordId: "tr_5", nowMs,
    spans: [
      { channel_id: "vc1", discord_id: "tr_5", joined_at: ISO("2026-12-09T13:55:00"), left_at: ISO(endKst) },
      { channel_id: "vc1", discord_id: "stu_1", joined_at: ISO("2026-12-09T13:58:00"), left_at: ISO(endKst) },
    ],
  });

  const d1 = run("2026-12-09T15:00:00");
  assert.deepEqual(sortedKeys(d1), DRAFT_KEYS);
  assert.equal(d1.state, "ready");
  assert.equal(d1.voiceMinutes, 60);
  assert.equal(d1.draftGames, 5);
  assert.equal(d1.rule, "예약 시간 그대로");
  assert.equal(d1.studentLateMin, null);
  assert.equal(d1.trainerLateMin, 0);
  assert.equal(d1.lateWaiveGames, 0);

  const d2 = run("2026-12-09T15:08:00"); // 초과 8분 ≤ 10 무료
  assert.equal(d2.draftGames, 5);
  assert.equal(d2.voiceMinutes, 68);

  const d3 = run("2026-12-09T15:15:00"); // 초과 15분 → ceil(5/12)=1 → 6P
  assert.equal(d3.draftGames, 6);
  assert.match(d3.rule, /초과 15분 · \+1회/);

  const d4 = run("2026-12-09T15:35:00"); // 초과 35분 → ceil(25/12)=3 → 8P
  assert.equal(d4.draftGames, 8);
  assert.match(d4.rule, /초과 35분 · \+3회/);
});

test("§9.80.7 그룹 레슨 — 1시간 10분 무료 · 25분 +1P · 2시간 연강 5분 무료", () => {
  const [ONE, A] = [60, 120].map(groupGamesForMinutes);
  const student = { id: 902, name: "수강생B", discord_id: "stu_2" };
  const nowMs = T("2026-12-09T23:00:00");

  const runGroup = (dur, endKst, type = "participate") => auto.computeVoiceDraft({
    draftId: "bk_g",
    slot: { id: 2, trainer_id: 5, slot_start: ISO("2026-12-09T19:00:00"), duration_min: dur, lesson_type: type },
    booking: { id: 102, slot_id: 2, student_id: 902, status: "booked", duration_min: dur, games_held: 3 },
    student, trainerDiscordId: "tr_5", nowMs,
    spans: [
      { channel_id: "vc2", discord_id: "tr_5", joined_at: ISO("2026-12-09T19:00:00"), left_at: ISO(endKst) },
      { channel_id: "vc2", discord_id: "stu_2", joined_at: ISO("2026-12-09T19:00:00"), left_at: ISO(endKst) },
    ],
  });

  assert.equal(runGroup(60, "2026-12-09T20:00:00").draftGames, ONE);
  assert.equal(runGroup(60, "2026-12-09T20:10:00").draftGames, ONE); // 10분 무료 경계
  assert.equal(runGroup(60, "2026-12-09T20:25:00").draftGames, ONE + 1); // ceil(15/20)=1
  assert.equal(runGroup(120, "2026-12-09T21:05:00", "spectate").draftGames, A);
  assert.equal(runGroup(120, "2026-12-09T21:05:00", "spectate").kind, "group_watch");
});

test("§9.80.7 트레이너 지각 감면 — 개인 3분(-1P)·13분(-2P) · 그룹 25분(-2P) · 0 하한", () => {
  const student = { id: 903, name: "수강생C", discord_id: "stu_3" };
  const nowMs = T("2026-12-09T20:00:00");

  const runLate = (type, trJoinKst) => auto.computeVoiceDraft({
    draftId: "bk_late",
    slot: { id: 3, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: type },
    booking: { id: 103, slot_id: 3, student_id: 903, status: "booked", duration_min: 60, games_held: 5 },
    student, trainerDiscordId: "tr_5", nowMs,
    spans: [
      { channel_id: "vc1", discord_id: "stu_3", joined_at: ISO("2026-12-09T14:00:00"), left_at: ISO("2026-12-09T15:00:00") },
      { channel_id: "vc1", discord_id: "tr_5", joined_at: ISO(trJoinKst), left_at: ISO("2026-12-09T15:00:00") },
    ],
  });

  const p3 = runLate("personal", "2026-12-09T14:03:00");
  assert.equal(p3.trainerLateMin, 3);
  assert.equal(p3.lateWaiveGames, 1);
  assert.equal(p3.draftGames, 4);

  const p13 = runLate("personal", "2026-12-09T14:13:00");
  assert.equal(p13.trainerLateMin, 13);
  assert.equal(p13.lateWaiveGames, 2);
  assert.equal(p13.draftGames, 3);

  const g25 = runLate("participate", "2026-12-09T14:25:00");
  assert.equal(g25.trainerLateMin, 25);
  assert.equal(g25.lateWaiveGames, 2);
  assert.equal(g25.draftGames, Math.max(0, groupGamesForMinutes(60) - 2));
});

test("§9.80.7 노쇼 · 늦은 취소 상한(한 시간분) · 전날 자정 이전 취소 제외", () => {
  const student = { id: 904, name: "수강생D", discord_id: "stu_4" };
  const nowMs = T("2026-12-09T20:00:00");

  // 개인 2시간(10P) 노쇼 → 최대 1시간분 = 5P
  const nsP = auto.computeVoiceDraft({
    draftId: "bk_ns1",
    slot: { id: 4, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 120, lesson_type: "personal" },
    booking: { id: 104, slot_id: 4, student_id: 904, status: "booked", duration_min: 120, games_held: 10 },
    student, trainerDiscordId: "tr_5", nowMs, spans: [],
  });
  assert.equal(nsP.state, "ready");
  assert.equal(nsP.voiceMinutes, 0);
  assert.equal(nsP.draftGames, 5);

  // 그룹 2시간 노쇼 → 최대 1시간분
  const nsG = auto.computeVoiceDraft({
    draftId: "bk_ns2",
    slot: { id: 5, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 120, lesson_type: "participate" },
    booking: { id: 105, slot_id: 5, student_id: 904, status: "no_show", duration_min: 120, games_held: 5 },
    student, trainerDiscordId: "tr_5", nowMs, spans: [],
  });
  assert.equal(nsG.draftGames, groupGamesForMinutes(60));

  // 전날 23:59 KST 취소 → 차감 대상 아님(null)
  const earlyCancel = auto.computeVoiceDraft({
    draftId: "bk_early",
    slot: { id: 6, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: "personal" },
    booking: { id: 106, slot_id: 6, student_id: 904, status: "cancelled", cancelled_at: ISO("2026-12-08T23:59:00"), duration_min: 60 },
    student, trainerDiscordId: "tr_5", nowMs, spans: [],
  });
  assert.equal(earlyCancel, null);
});

test("§9.80.7 수강생 지각 >10분 연장 추천 vs 예약 기준 · 5분 끊김 보정 · pending/none 상태", () => {
  const slot = { id: 7, trainer_id: 5, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: "personal" };
  const student = { id: 905, name: "수강생E", discord_id: "stu_5" };
  const spans = [
    { channel_id: "vc1", discord_id: "tr_5", joined_at: ISO("2026-12-09T14:00:00"), left_at: ISO("2026-12-09T15:15:00") },
    // 15분 지각 입장 + 3분 잠깐 끊김(5분 이내라 이어짐) → 15:15 퇴장
    { channel_id: "vc1", discord_id: "stu_5", joined_at: ISO("2026-12-09T14:15:00"), left_at: ISO("2026-12-09T14:40:00") },
    { channel_id: "vc1", discord_id: "stu_5", joined_at: ISO("2026-12-09T14:43:00"), left_at: ISO("2026-12-09T15:15:00") },
  ];

  // 다음 수업 비어 있으면 extend 추천 → 15:15 끝은 연장 기준 0분 초과 = 5P
  const ext = auto.computeVoiceDraft({
    draftId: "bk_ext",
    booking: { id: 107, slot_id: 7, student_id: 905, status: "booked", duration_min: 60 },
    slot, student, trainerDiscordId: "tr_5", spans, nextBookingStartMs: null, nowMs: T("2026-12-09T16:00:00"),
  });
  assert.equal(ext.studentLateMin, 15);
  assert.equal(ext.lateSuggest, "extend");
  assert.equal(ext.voiceMinutes, 60); // 3분 끊김 보정으로 14:15~15:15 = 60분
  assert.equal(ext.draftGames, 5);

  // 다음 수업이 15:00 에 있으면 booked 추천 → 15:15 끝은 15분 초과 = 6P
  const bkd = auto.computeVoiceDraft({
    draftId: "bk_bkd",
    booking: { id: 108, slot_id: 7, student_id: 905, status: "booked", duration_min: 60 },
    slot, student, trainerDiscordId: "tr_5", spans, nextBookingStartMs: T("2026-12-09T15:00:00"), nowMs: T("2026-12-09T16:00:00"),
  });
  assert.equal(bkd.lateSuggest, "booked");
  assert.equal(bkd.draftGames, 6);

  // 수업 종료 5분 뒤(10분 미만) → pending
  const pend = auto.computeVoiceDraft({
    draftId: "bk_p",
    booking: { id: 109, slot_id: 7, student_id: 905, status: "booked", duration_min: 60 },
    slot, student, trainerDiscordId: "tr_5", spans, nowMs: T("2026-12-09T15:05:00"),
  });
  assert.equal(pend.state, "pending");
  assert.equal(pend.draftGames, null);

  // 디코 미연결 → none
  const none = auto.computeVoiceDraft({
    draftId: "bk_n",
    booking: { id: 110, slot_id: 7, student_id: 905, status: "booked", duration_min: 60 },
    slot, student: { id: 905, name: "수강생E", discord_id: null }, trainerDiscordId: "tr_5", spans: [], nowMs: T("2026-12-09T16:00:00"),
  });
  assert.equal(none.state, "none");
  assert.equal(none.draftGames, null);
  assert.equal(none.rule, "");
});

// ═══════════════════════════════════════════════════════════
// 2. 가짜 PostgREST + Express 라우트 통합 하네스
// ═══════════════════════════════════════════════════════════

function createFakeDb() {
  let nextId = 9000;
  const state = {
    tables: {},
    missingTables: new Set(),
    missingCols: new Set(),
    rpcLog: [],
    auditLog: [],
  };

  function cmp(a, b) {
    if (typeof a === "number" && !Number.isNaN(Number(b))) return a - Number(b);
    if (/T/.test(String(a)) || /T/.test(String(b))) return Date.parse(a) - Date.parse(b);
    return String(a).localeCompare(String(b));
  }
  function matchExpr(v, expr) {
    if (expr === "is.null") return v == null;
    if (expr === "not.is.null") return v != null;
    if (expr === "is.true") return v === true;
    if (expr === "is.false") return v === false;
    const dot = expr.indexOf(".");
    const op = expr.slice(0, dot), arg = expr.slice(dot + 1);
    if (v == null && op !== "neq") return false;
    switch (op) {
      case "eq": return /T/.test(arg) && /T/.test(String(v)) ? Date.parse(v) === Date.parse(arg) : String(v) === arg;
      case "neq": return v == null || String(v) !== arg;
      case "in": return arg.slice(1, -1).split(",").includes(String(v));
      case "gte": return cmp(v, arg) >= 0;
      case "gt": return cmp(v, arg) > 0;
      case "lt": return cmp(v, arg) < 0;
      case "lte": return cmp(v, arg) <= 0;
      default: throw new Error(`unsupported op ${expr}`);
    }
  }
  function matchOr(row, raw) {
    const inner = raw.slice(1, -1);
    return inner.split(",").some((part) => {
      const i = part.indexOf(".");
      return matchExpr(row[part.slice(0, i)], part.slice(i + 1));
    });
  }
  function parseQuery(q) {
    let cols = ["*"], limit = Infinity;
    const filters = [];
    for (const part of String(q || "").split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const k = part.slice(0, eq), v = decodeURIComponent(part.slice(eq + 1));
      if (k === "select") cols = v.split(",");
      else if (k === "limit") limit = Number(v);
      else if (k === "order") continue;
      else filters.push([k, v]);
    }
    return { cols, limit, filters };
  }
  function checkCols(table, cols) {
    for (const c of cols) {
      if (c === "*") continue;
      if (state.missingCols.has(`${table}.${c}`)) {
        const e = new Error(`column ${table}.${c} does not exist (42703)`);
        e.status = 400; e.body = `{"code":"42703","message":"column ${c} does not exist"}`;
        throw e;
      }
    }
  }

  async function sbSelect(table, query) {
    if (state.missingTables.has(table) || !state.tables[table]) {
      const e = new Error(`table ${table} missing (PGRST205)`);
      e.status = 404; e.body = `{"code":"PGRST205"}`;
      throw e;
    }
    const { cols, limit, filters } = parseQuery(query);
    checkCols(table, cols);
    const rows = state.tables[table].filter((r) => filters.every(([k, v]) => (
      k === "or" ? matchOr(r, v) : matchExpr(r[k], v)
    )));
    return rows.slice(0, limit).map((r) => (
      cols[0] === "*" ? { ...r } : Object.fromEntries(cols.map((c) => [c, r[c] ?? null]))
    ));
  }

  async function sbInsert(table, payload) {
    if (state.missingTables.has(table) || !state.tables[table]) {
      const e = new Error(`table ${table} missing (PGRST205)`);
      e.status = 404; e.body = `{"code":"PGRST205"}`;
      throw e;
    }
    const row = { id: nextId++, created_at: new Date().toISOString(), ...payload };
    if (table === "admin_audit") state.auditLog.push(row);
    state.tables[table].push(row);
    return { ...row };
  }

  async function sbPatch(table, query, patch) {
    if (state.missingTables.has(table) || !state.tables[table]) {
      const e = new Error(`table ${table} missing (PGRST205)`);
      e.status = 404; e.body = `{"code":"PGRST205"}`;
      throw e;
    }
    checkCols(table, Object.keys(patch));
    const { filters } = parseQuery(query);
    const updated = [];
    for (const r of state.tables[table]) {
      if (filters.every(([k, v]) => (k === "or" ? matchOr(r, v) : matchExpr(r[k], v)))) {
        Object.assign(r, patch);
        updated.push({ ...r });
      }
    }
    return updated;
  }

  async function sbRpc(name, args) {
    state.rpcLog.push({ name, args });
    if (name === "record_lesson_from_booking") {
      const b = state.tables.slot_bookings.find((x) => x.id === args.p_booking_id);
      if (!b) return { error: "not_found" };
      if (b.status === "done") return { already: "session" };
      b.status = "done";
      return { recorded: true, games: args.p_games, sessionId: 7700 + b.id };
    }
    if (name === "trainer_cancel_booking") {
      const b = state.tables.slot_bookings.find((x) => x.id === args.p_booking_id);
      if (!b) return { error: "not_found" };
      if (b.status === "cancelled") return { error: "already_cancelled" };
      b.status = "cancelled";
      return { ok: true, studentId: b.student_id, gamesRestored: Number(b.games_held || 0) };
    }
    throw new Error(`unexpected rpc ${name}`);
  }

  return { state, sbSelect, sbInsert, sbPatch, sbRpc };
}

async function startTestServer(nowMs = T("2026-12-09T18:00:00")) {
  // /availability 는 booking-api.cjs 가 실시간 Date.now() 를 쓰므로 미래 슬롯을 항상 현재 시각 이후로 배치해 CI 날짜와 무관하게 안정화
  const realToday = auto.kstDate(Date.now());
  const futureBaseMs = Math.max(nowMs, Date.now());
  const futD1 = auto.kstDate(futureBaseMs + 2 * DAY); // 항상 2일 뒤
  const futD2 = auto.kstDate(futureBaseMs + 9 * DAY); // 항상 9일 뒤(같은 요일)
  const futWd = auto.weekdayOf(futD1);
  const availSlot1Start = ISO(`${futD1}T14:00:00`);
  const availSlot2Start = ISO(`${futD1}T20:00:00`);
  const availSlot3Start = ISO(`${futD2}T20:00:00`);

  const fake = createFakeDb();
  fake.state.tables = {
    staff: [
      { id: 8, name: "현태", role: "trainer", active: true, discord_id: "tr_8" },
      { id: 2, name: "준구", role: "trainer", active: true, discord_id: "tr_2" },
      { id: 4, name: "이무리", role: "owner", active: true, discord_id: "owner_4" },
    ],
    students: [
      { id: 901, name: "수강생A", trainer_id: 8, status: "active", discord_id: "stu_901", merged_into: null },
      { id: 902, name: "수강생B", trainer_id: 8, status: "active", discord_id: "stu_902", merged_into: null },
      { id: 903, name: "수강생C", trainer_id: 8, status: "active", discord_id: null, merged_into: null },
    ],
    lesson_sessions: [],
    courses: [],
    course_attendance: [],
    period_locks: [],
    admin_audit: [],
    trainer_slots: [
      // 음성 초안용 당일 슬롯들 (현태=5)
      { id: 10, trainer_id: 8, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", schedule_id: null },
      { id: 11, trainer_id: 8, slot_start: ISO("2026-12-09T15:30:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", schedule_id: null },
      { id: 12, trainer_id: 8, slot_start: ISO("2026-12-09T17:30:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", schedule_id: null }, // 아직 안 끝남(pending)
      { id: 13, trainer_id: 2, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", schedule_id: null }, // 준구 슬롯(남의 것)
      // 미래 슬롯(pending-bookings · unavailability 겹침 · /availability 용)
      { id: 20, trainer_id: 8, slot_start: availSlot1Start, duration_min: 60, lesson_type: "personal", capacity: 1, status: "closed", schedule_id: null },
      { id: 21, trainer_id: 8, slot_start: availSlot2Start, duration_min: 120, lesson_type: "participate", capacity: 4, status: "open", schedule_id: 50 },
      { id: 22, trainer_id: 8, slot_start: availSlot3Start, duration_min: 120, lesson_type: "participate", capacity: 4, status: "open", schedule_id: 50 }, // 빈 정기 칸
    ],
    slot_bookings: [
      // 1001: 현태 14:00 개인, 15분 초과 + 트레이너 3분 지각(-1P) → 5+1-1 = 5P (ready)
      { id: 1001, slot_id: 10, student_id: 901, status: "booked", duration_min: 60, games_held: 5, span_head_id: null, confirm_state: "confirmed", created_at: ISO("2026-12-08T10:00:00") },
      // 1002: 현태 15:30 개인, 수강생 15분 지각 (ready)
      { id: 1002, slot_id: 11, student_id: 902, status: "booked", duration_min: 60, games_held: 5, span_head_id: null, confirm_state: "confirmed", created_at: ISO("2026-12-08T10:00:00") },
      // 1003: 현태 17:30 개인, 18:00 현재 아직 안 끝남 (pending)
      { id: 1003, slot_id: 12, student_id: 901, status: "booked", duration_min: 60, games_held: 5, span_head_id: null, confirm_state: "confirmed", created_at: ISO("2026-12-08T10:00:00") },
      // 1004: 준구 14:00 개인 (남의 것)
      { id: 1004, slot_id: 13, student_id: 901, status: "booked", duration_min: 60, games_held: 5, span_head_id: null, confirm_state: "pending", created_at: ISO("2026-12-08T10:00:00") },
      // 2001: 미래 가예약(pending) — 현태 futD1 14:00 개인 (수강생A)
      { id: 2001, slot_id: 20, student_id: 901, status: "booked", duration_min: 60, games_held: 5, span_head_id: null, confirm_state: "pending", created_at: new Date(futureBaseMs).toISOString() },
      // 2002: 미래 가예약(pending) — 현태 futD1 20:00 그룹 참여형 (수강생B, 정기 칸 50)
      { id: 2002, slot_id: 21, student_id: 902, status: "booked", duration_min: 120, games_held: 5, span_head_id: null, confirm_state: "pending", created_at: new Date(futureBaseMs).toISOString() },
    ],
    lesson_voice_spans: [
      // 1001: 트레이너 14:03 입장(3분 지각 → 1P 감면), 15:15 퇴장(초과 15분 → +1P)
      { id: 1, channel_id: "vc_h", discord_id: "tr_8", joined_at: ISO("2026-12-09T14:03:00"), left_at: ISO("2026-12-09T15:15:00") },
      { id: 2, channel_id: "vc_h", discord_id: "stu_901", joined_at: ISO("2026-12-09T14:00:00"), left_at: ISO("2026-12-09T15:15:00") },
      // 1002: 수강생 15분 지각(15:45~16:45)
      { id: 3, channel_id: "vc_h", discord_id: "tr_8", joined_at: ISO("2026-12-09T15:30:00"), left_at: ISO("2026-12-09T16:45:00") },
      { id: 4, channel_id: "vc_h", discord_id: "stu_902", joined_at: ISO("2026-12-09T15:45:00"), left_at: ISO("2026-12-09T16:45:00") },
    ],
    staff_unavailability: [
      { id: 30, staff_id: 8, kind: "weekly", on_date: null, weekday: 1, start_min: 0, end_min: 480, valid_from: "2026-01-01", valid_to: null, memo: "수면", created_by: "staff:5", cancelled_at: null },
      { id: 31, staff_id: 2, kind: "once", on_date: futD1, weekday: null, start_min: 600, end_min: 720, valid_from: null, valid_to: null, memo: "개인", created_by: "staff:2", cancelled_at: null },
    ],
    group_schedules: [
      { id: 50, staff_id: 8, weekday: futWd, start_min: 1200, duration_min: 120, kind: "group_join", capacity: 4, valid_from: "2026-01-01", valid_to: null, memo: "정기 그룹", created_by: "staff:5", cancelled_at: null },
    ],
    lesson_journals: [],
    journal_feedback: [],
    lesson_session_titles: [],
  };

  const app = express();
  app.use(express.json());
  const noopLimit = () => (_req, _res, next) => next();

  const studentPortal = mountStudentPortal(app, {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbUpsert: fake.sbPatch, sbPatch: fake.sbPatch,
    sbRpc: fake.sbRpc, limit: noopLimit,
  });
  const trainerPortal = mountTrainerPortal(app, {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbUpsert: fake.sbPatch, sbPatch: fake.sbPatch,
    sbDelete: async () => [], sbRpc: fake.sbRpc, limit: noopLimit, getUser: () => null, portal: studentPortal,
  });
  mountBookingApi(app, {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch, sbRpc: fake.sbRpc,
    limit: noopLimit, discordDM: async () => {}, portal: studentPortal, trainer: trainerPortal,
  });
  auto.mountTrainerAutomation(app, {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch, sbRpc: fake.sbRpc,
    limit: noopLimit, portal: studentPortal, trainer: trainerPortal,
    now: () => nowMs, log: { error() {}, log() {} },
  });

  // booking-api probe 완료 대기
  await new Promise((r) => setTimeout(r, 20));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = server.address().port;

  const trainerToken = (staffId) => studentPortal.issueSession({ provider: "discord", pid: `p_${staffId}`, sub: staffId, scope: "trainer" }, 3600);
  const studentToken = (stuId) => studentPortal.issueSession({ provider: "discord", pid: `stu_${stuId}`, sub: stuId, scope: "student" }, 3600);

  async function reqTrainer(staffId, method, path, body) {
    const res = await fetch(`http://127.0.0.1:${port}/api/trainer-portal${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-portal-secret": process.env.RAILWAY_PORTAL_SHARED_SECRET,
        "x-portal-session": trainerToken(staffId),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }

  async function reqStudent(stuId, method, path) {
    const res = await fetch(`http://127.0.0.1:${port}/api/student-portal${path}`, {
      method,
      headers: {
        "x-portal-secret": process.env.RAILWAY_PORTAL_SHARED_SECRET,
        "x-portal-session": studentToken(stuId),
      },
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }

  return { fake, studentPortal, reqTrainer, reqStudent, futD1, futD2, futWd, realToday, close: () => new Promise((r) => server.close(r)) };
}

// ═══════════════════════════════════════════════════════════
// 3. §9.80.8 음성 차감 초안 라우트 테스트
// ═══════════════════════════════════════════════════════════

test("§9.80.8 GET/accept/fix/late-choice/waive — 정상 · 오류 코드 · 트레이너 지각 감면 강제 · 잠긴 달", async () => {
  const srv = await startTestServer();
  try {
    // GET voice-drafts (현태=5) → 1001, 1002, 1003 만(준구 1004 제외)
    const list = await srv.reqTrainer(8, "GET", "/trainer/voice-drafts?date=2026-12-09");
    assert.equal(list.status, 200);
    assert.equal(list.json.length, 3);
    for (const d of list.json) assert.deepEqual(sortedKeys(d), DRAFT_KEYS);

    const d1 = list.json.find((d) => d.studentLabel === "#901 수강생A" && d.state === "ready");
    assert.equal(d1.trainerLateMin, 3);
    assert.equal(d1.lateWaiveGames, 1);
    assert.equal(d1.draftGames, 5); // 5 + 1(초과 15분) - 1(지각 감면) = 5

    const d2 = list.json.find((d) => d.studentLabel === "#902 수강생B");
    assert.equal(d2.studentLateMin, 15);
    assert.equal(d2.lateSuggest, "extend");
    assert.equal(d2.draftGames, 5);

    const d3 = list.json.find((d) => d.state === "pending");
    assert.ok(d3);

    // pending 초안에 accept → 409 not_ready
    const notReady = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d3.draftId)}/accept`);
    assert.equal(notReady.status, 409);
    assert.equal(notReady.json.error.code, "not_ready");

    // 남의 초안(준구=2의 1004)에 현태(5)가 accept → 403 not_yours
    const otherId = srv.studentPortal.opaqueId("booking", 1004);
    const notYours = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(otherId)}/accept`);
    assert.equal(notYours.status, 403);
    assert.equal(notYours.json.error.code, "not_yours");

    // late-choice → "booked" 선택 시 15분 초과로 6P 로 바뀜
    const lc = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d2.draftId)}/late-choice`, { choice: "booked" });
    assert.equal(lc.status, 200);
    assert.deepEqual(sortedKeys(lc.json), DRAFT_KEYS);
    assert.equal(lc.json.lateChoice, "booked");
    assert.equal(lc.json.draftGames, 6);

    // fix 범위 밖(16P, -1P) → 422 bad_games
    const badHi = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d1.draftId)}/fix`, { games: 16 });
    assert.equal(badHi.status, 422);
    assert.equal(badHi.json.error.code, "bad_games");
    const badLo = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d1.draftId)}/fix`, { games: -1 });
    assert.equal(badLo.status, 422);
    assert.equal(badLo.json.error.code, "bad_games");

    // fix 7P on d1(트레이너 3분 지각 1P 감면) → 서버가 1P 빼서 6P 로 기록!
    const fixed = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d1.draftId)}/fix`, { games: 7, reason: "추가 복기" });
    assert.equal(fixed.status, 200);
    assert.equal(fixed.json.ok, true);
    assert.equal(fixed.json.games, 6);
    assert.ok(fixed.json.sessionId);

    // 이미 기록된 초안에 다시 accept → 409 already_recorded
    const dup = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d1.draftId)}/accept`);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, "already_recorded");

    // 잠긴 달(2026-12) → accept · waive 모두 409 locked_month
    srv.fake.state.tables.period_locks.push({ period: "2026-12", released_at: null });
    const locked = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d2.draftId)}/accept`);
    assert.equal(locked.status, 409);
    assert.equal(locked.json.error.code, "locked_month");

    // 잠금 해제 후 waive → { ok: true, games: 0 }
    srv.fake.state.tables.period_locks = [];
    const waived = await srv.reqTrainer(8, "POST", `/trainer/voice-drafts/${encodeURIComponent(d2.draftId)}/waive`);
    assert.equal(waived.status, 200);
    assert.deepEqual(waived.json, { ok: true, games: 0 });
  } finally {
    await srv.close();
  }
});

// ═══════════════════════════════════════════════════════════
// 4. §9.83 예약 확인 · 못 하는 시간 라우트 테스트
// ═══════════════════════════════════════════════════════════

test("§9.83 pending-bookings · confirm · decline · unavailability(memo 차단 · overlaps · 원장 조회)", async () => {
  const srv = await startTestServer();
  try {
    // GET pending-bookings (현태=5) → 2001(personal), 2002(group_join)
    const pend = await srv.reqTrainer(8, "GET", "/trainer/pending-bookings");
    assert.equal(pend.status, 200);
    assert.equal(pend.json.length, 2);
    for (const row of pend.json) assert.deepEqual(sortedKeys(row), PENDING_KEYS);
    assert.equal(pend.json[0].kind, "personal");
    assert.equal(pend.json[1].kind, "group_join");

    // POST confirm 2001 → { ok: true, confirmState: "confirmed" }, 재호출 409 already_confirmed
    const c1 = await srv.reqTrainer(8, "POST", `/trainer/bookings/${encodeURIComponent(pend.json[0].bookingId)}/confirm`);
    assert.equal(c1.status, 200);
    assert.deepEqual(c1.json, { ok: true, confirmState: "confirmed" });
    const cDup = await srv.reqTrainer(8, "POST", `/trainer/bookings/${encodeURIComponent(pend.json[0].bookingId)}/confirm`);
    assert.equal(cDup.status, 409);
    assert.equal(cDup.json.error.code, "already_confirmed");

    // 남의 예약(준구 1004) confirm → 403 not_yours
    const otherBk = srv.studentPortal.opaqueId("booking", 1004);
    const notYours = await srv.reqTrainer(8, "POST", `/trainer/bookings/${encodeURIComponent(otherBk)}/confirm`);
    assert.equal(notYours.status, 403);
    assert.equal(notYours.json.error.code, "not_yours");

    // POST decline 2002 → { ok: true, refundedGames: 5 }, 재호출 409 already_cancelled
    const dec = await srv.reqTrainer(8, "POST", `/trainer/bookings/${encodeURIComponent(pend.json[1].bookingId)}/decline`, { reason: "일정 겹침" });
    assert.equal(dec.status, 200);
    assert.deepEqual(dec.json, { ok: true, refundedGames: 5 });
    const decDup = await srv.reqTrainer(8, "POST", `/trainer/bookings/${encodeURIComponent(pend.json[1].bookingId)}/decline`, {});
    assert.equal(decDup.status, 409);
    assert.equal(decDup.json.error.code, "already_cancelled");

    // GET unavailability → 정확히 9키(memo 없음!)
    const uList = await srv.reqTrainer(8, "GET", `/trainer/unavailability?from=${srv.futD1}&to=${srv.futD2}`);
    assert.equal(uList.status, 200);
    assert.equal(uList.json.length, 1);
    assert.deepEqual(sortedKeys(uList.json[0]), UNAVAIL_KEYS);
    assert.equal("memo" in uList.json[0], false);

    // 원장(4)은 ?staffId= 로 준구(2) 것 조회 가능 · 현태(5)는 403 not_yours
    const junguKey = srv.studentPortal.opaqueId("trainer", 2);
    const ownerView = await srv.reqTrainer(4, "GET", `/trainer/unavailability?from=${srv.futD1}&to=${srv.futD2}&staffId=${encodeURIComponent(junguKey)}`);
    assert.equal(ownerView.status, 200);
    assert.equal(ownerView.json.length, 1);
    const denyView = await srv.reqTrainer(8, "GET", `/trainer/unavailability?from=${srv.futD1}&to=${srv.futD2}&staffId=${encodeURIComponent(junguKey)}`);
    assert.equal(denyView.status, 403);
    assert.equal(denyView.json.error.code, "not_yours");

    // POST unavailability: memo 포함 시 400 invalid_body (§9.84.2-1)
    const memoReject = await srv.reqTrainer(8, "POST", "/trainer/unavailability", {
      kind: "once", onDate: srv.futD1, startMin: 780, endMin: 900, memo: "금지",
    });
    assert.equal(memoReject.status, 400);
    assert.equal(memoReject.json.error.code, "invalid_body");

    // POST unavailability: 30분 단위 위반 / endMin <= startMin → 422 bad_range
    const badRange = await srv.reqTrainer(8, "POST", "/trainer/unavailability", {
      kind: "once", onDate: srv.futD1, startMin: 615, endMin: 660,
    });
    assert.equal(badRange.status, 422);
    assert.equal(badRange.json.error.code, "bad_range");

    // POST unavailability: futD1 13:30~15:00 → 확정된 예약 2001(14:00~15:00)과 overlaps = 1 (자동 취소 안 함!)
    const created = await srv.reqTrainer(8, "POST", "/trainer/unavailability", {
      kind: "once", onDate: srv.futD1, startMin: 810, endMin: 900,
    });
    assert.equal(created.status, 200);
    assert.deepEqual(sortedKeys(created.json), ["id", "overlaps"]);
    assert.equal(created.json.overlaps, 1);
    // 기존 예약 2001 은 여전히 booked 유지
    assert.equal(srv.fake.state.tables.slot_bookings.find((b) => b.id === 2001).status, "booked");

    // DELETE unavailability → { ok: true }, 재삭제 409 already_cancelled
    const del = await srv.reqTrainer(8, "DELETE", `/trainer/unavailability/${encodeURIComponent(created.json.id)}`);
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });
    const delDup = await srv.reqTrainer(8, "DELETE", `/trainer/unavailability/${encodeURIComponent(created.json.id)}`);
    assert.equal(delDup.status, 409);
    assert.equal(delDup.json.error.code, "already_cancelled");
  } finally {
    await srv.close();
  }
});

// ═══════════════════════════════════════════════════════════
// 5. §9.84 그룹 정기 시간표 + §9.84.1 수강생 /availability
// ═══════════════════════════════════════════════════════════

test("§9.84 group-schedules GET/POST/DELETE(keptSlots · overlap · bad_range) + §9.84.1 /availability", async () => {
  const srv = await startTestServer();
  try {
    // 1) 수강생 /availability 에서 가예약 confirmState · autoConfirmAt 및 정기 칸 scheduleId · recurring 노출 확인
    const av = await srv.reqStudent(901, "GET", "/availability?days=14");
    assert.equal(av.status, 200);
    const pendingBid = srv.studentPortal.opaqueId("booking", 2001);
    const myPending = av.json.slots.find((s) => s.bookingId === pendingBid);
    assert.ok(myPending);
    assert.equal(myPending.bookedByMe, true);
    assert.equal(myPending.confirmState, "pending");
    assert.ok(myPending.autoConfirmAt);
    assert.equal(myPending.scheduleId, null);
    assert.equal(myPending.recurring, null);

    const recGroup = av.json.slots.find((s) => s.lessonType === "participate" && s.scheduleId === 50);
    assert.ok(recGroup);
    assert.equal(recGroup.bookedByMe, false);
    assert.equal(recGroup.confirmState, null); // 내 예약 아니면 null
    assert.equal(recGroup.autoConfirmAt, null);
    assert.deepEqual(recGroup.recurring, { weekday: srv.futWd, startMin: 1200, durationMin: 120 });

    // 2) GET group-schedules (정확히 10키 · memo 없음 · cancelledAt: null)
    const list = await srv.reqTrainer(8, "GET", "/trainer/group-schedules");
    assert.equal(list.status, 200);
    assert.equal(list.json.length, 1);
    assert.deepEqual(sortedKeys(list.json[0]), SCHED_KEYS);
    assert.equal(list.json[0].cancelledAt, null);
    assert.ok(list.json[0].nextSlots.length >= 2);

    // 3) POST overlap: 기존 정기(futWd 20:00~22:00)와 겹침 → 409 overlap
    const ov1 = await srv.reqTrainer(8, "POST", "/trainer/group-schedules", {
      weekday: srv.futWd, startMin: 1260, durationMin: 60, kind: "group_watch", validFrom: "2026-12-09",
    });
    assert.equal(ov1.status, 409);
    assert.equal(ov1.json.error.code, "overlap");

    // POST overlap: 못 하는 시간(월 00:00~08:00)과 겹침 → 409 overlap
    const ov2 = await srv.reqTrainer(8, "POST", "/trainer/group-schedules", {
      weekday: 1, startMin: 420, durationMin: 60, kind: "group_watch", validFrom: "2026-12-09",
    });
    assert.equal(ov2.status, 409);
    assert.equal(ov2.json.error.code, "overlap");

    // POST bad_range: capacity 5 / durationMin 90 → 422 bad_range
    const otherWd = (srv.futWd + 2) % 7 === 1 ? (srv.futWd + 3) % 7 : (srv.futWd + 2) % 7;
    const br = await srv.reqTrainer(8, "POST", "/trainer/group-schedules", {
      weekday: otherWd, startMin: 1200, durationMin: 90, kind: "group_join", capacity: 4, validFrom: "2026-12-09",
    });
    assert.equal(br.status, 422);
    assert.equal(br.json.error.code, "bad_range");

    // POST 정상 등록(겹치지 않는 요일 20:00 1시간 관전형 정원 3)
    const created = await srv.reqTrainer(8, "POST", "/trainer/group-schedules", {
      weekday: otherWd, startMin: 1200, durationMin: 60, kind: "group_watch", capacity: 3, validFrom: "2026-12-09",
    });
    assert.equal(created.status, 200);
    assert.deepEqual(sortedKeys(created.json), ["id", "nextSlots"]);
    assert.ok(created.json.nextSlots.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));

    // 3시간도 연다(§9.91.5 ⑦) · 4시간 한 줄은 받지 않는다(두 줄로 연다) · 자정을 넘기면 안 된다 (3 = 2026-12-09 수요일 픽스처 슬롯 12 제외)
    const wd3 = [0, 1, 2, 3, 4, 5, 6].find((d) => d !== otherWd && d !== srv.futWd && d !== 1 && d !== 3);
    const open = (startMin, durationMin) => srv.reqTrainer(8, "POST", "/trainer/group-schedules", {
      weekday: wd3, startMin, durationMin, kind: "group_join", capacity: 4, validFrom: "2026-12-09" });
    assert.deepEqual([(await open(1080, 240)).status, (await open(1320, 180)).status], [422, 422]);
    const h3 = await open(1080, 180);
    assert.equal(h3.status, 200, JSON.stringify(h3.json));
    assert.equal((await open(1230, 120)).json.error.code, "overlap", "3시간 끝까지 겹침으로 본다");
    assert.equal((await open(1260, 120)).status, 200, "맞닿은 다음 칸은 된다");

    // DELETE 기존 정기(50): 슬롯 21은 예약 2002 존재(유지 → keptSlots=1), 슬롯 22는 빈 칸(취소)
    const sched50Id = srv.studentPortal.opaqueId("schedule", 50);
    const stopped = await srv.reqTrainer(8, "DELETE", `/trainer/group-schedules/${encodeURIComponent(sched50Id)}`);
    assert.equal(stopped.status, 200);
    assert.deepEqual(sortedKeys(stopped.json), ["id", "keptSlots", "ok"]);
    assert.equal(stopped.json.ok, true);
    assert.equal(stopped.json.keptSlots, 1);
    assert.equal(srv.fake.state.tables.trainer_slots.find((s) => s.id === 21).status, "open");
    assert.equal(srv.fake.state.tables.trainer_slots.find((s) => s.id === 22).status, "cancelled");
  } finally {
    await srv.close();
  }
});

// ═══════════════════════════════════════════════════════════
// 6. DDL 미실행 시 503 schema_missing & /availability 무중단 폴백
// ═══════════════════════════════════════════════════════════

test("DDL §105/§110/§111 미실행 시 자동화 라우트 503 schema_missing · /availability 는 null 폴백으로 정상 응답", async () => {
  const srv = await startTestServer();
  try {
    srv.fake.state.missingTables.add("lesson_voice_spans");
    srv.fake.state.missingTables.add("staff_unavailability");
    srv.fake.state.missingTables.add("group_schedules");
    srv.fake.state.missingCols.add("slot_bookings.confirm_state");
    srv.fake.state.missingCols.add("trainer_slots.schedule_id");

    const r1 = await srv.reqTrainer(8, "GET", "/trainer/voice-drafts?date=2026-12-09");
    assert.equal(r1.status, 503);
    assert.equal(r1.json.error.code, "schema_missing");

    const r2 = await srv.reqTrainer(8, "GET", "/trainer/pending-bookings");
    assert.equal(r2.status, 503);
    assert.equal(r2.json.error.code, "schema_missing");

    const r3 = await srv.reqTrainer(8, "GET", "/trainer/unavailability");
    assert.equal(r3.status, 503);
    assert.equal(r3.json.error.code, "schema_missing");

    const r4 = await srv.reqTrainer(8, "GET", "/trainer/group-schedules");
    assert.equal(r4.status, 503);
    assert.equal(r4.json.error.code, "schema_missing");

    // 수강생 /availability 는 절대 깨지지 않고 confirmState/scheduleId/recurring = null 로 응답!
    const av = await srv.reqStudent(901, "GET", "/availability?days=14");
    assert.equal(av.status, 200);
    assert.ok(av.json.slots.length > 0);
    for (const s of av.json.slots) {
      assert.equal(s.confirmState, null);
      assert.equal(s.autoConfirmAt, null);
      assert.equal(s.scheduleId, null);
      assert.equal(s.recurring, null);
    }
  } finally {
    await srv.close();
  }
});
