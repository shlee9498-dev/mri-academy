// node --test scripts/level-test-payment-gate-leaks.test.cjs
// [q_1797169 + q_1797170] 레벨 테스트 입금 선확인 게이트 누수 4종 + fee=0 수강권 48시간 비만료 불변성 종합 검증
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret-lt-gate";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret-lt-gate";

const ROOT = path.join(__dirname, "..");
const L = require("../level-test-intake.cjs");
const consultCards = require("../consult-cards.cjs");
const siteIntake = require("../site-intake.cjs");
const bankMatch = require("../bank-match.cjs");
const mountStudentPortal = require("../student-portal.cjs");
const mountTrainerPortal = require("../trainer-portal.cjs");
const mountConsultBoard = require("../consult-board.cjs");
const mountBookingApi = require("../booking-api.cjs");
const { mountTrainerAutomation: mountTrainerAuto } = require("../trainer-automation.cjs");
const mountSlotSync = require("../slot-sync.cjs");
const mountIntakeTrainer = require("../intake-trainer.cjs");
const intakeCards = require("../intake-cards.cjs");
const goLt = require("../go-level-test.cjs");

const HOUR = 3600_000;
const DAY = 86400_000;
const T = (s) => Date.parse(`${s}+09:00`);
const ISO = (s) => new Date(T(s)).toISOString();

// ── 경량 PostgREST 모사 DB (eq · neq · in · is.null · not.is.null · gte · gt · lt · lte · or · !inner) ──
function makeFakeDb(initial) {
  const db = JSON.parse(JSON.stringify(initial));
  const queries = [];
  let nextId = 9000;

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
  function cmp(a, b) {
    if (typeof a === "number" && !Number.isNaN(Number(b))) return a - Number(b);
    if (/T/.test(String(a)) || /T/.test(String(b))) return Date.parse(a) - Date.parse(b);
    return String(a).localeCompare(String(b));
  }
  function matchExpr(v, expr) {
    if (expr === "is.null") return v == null;
    if (expr === "not.is.null") return v != null;
    if (expr.startsWith("not.in.")) return !matchExpr(v, expr.slice(4));
    const i = expr.indexOf(".");
    const op = expr.slice(0, i), arg = expr.slice(i + 1);
    if (v == null) return op === "neq";
    switch (op) {
      case "eq": return /T/.test(arg) && /T/.test(String(v)) ? Date.parse(v) === Date.parse(arg) : String(v) === arg;
      case "neq": return String(v) !== arg;
      case "in": return arg.slice(1, -1).split(",").includes(String(v));
      case "gte": return cmp(v, arg) >= 0;
      case "gt": return cmp(v, arg) > 0;
      case "lt": return cmp(v, arg) < 0;
      case "lte": return cmp(v, arg) <= 0;
      case "like": {
        const re = new RegExp("^" + arg.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "s");
        return re.test(String(v));
      }
      default: throw new Error(`unsupported op ${expr}`);
    }
  }
  function parseQuery(query) {
    let cols = ["*"], embeds = {}, limit = Infinity, offset = 0, order = null;
    const filters = [], embFilters = [];
    for (const p of String(query || "").split("&")) {
      if (!p) continue;
      const i = p.indexOf("=");
      const k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
      if (k === "select") {
        cols = []; embeds = {};
        for (const part of splitTop(v)) {
          const m = part.match(/^(\w+)(!inner)?\((.*)\)$/);
          if (m) embeds[m[1]] = { cols: splitTop(m[3]), inner: !!m[2] }; else cols.push(part);
        }
      } else if (k === "limit") limit = Number(v);
      else if (k === "offset") offset = Number(v);
      else if (k === "order") { const [col, dir] = v.split(",")[0].split("."); order = { col, desc: dir === "desc" }; }
      else if (k.includes(".")) { const [emb, col] = k.split("."); embFilters.push([emb, col, v]); }
      else filters.push([k, v]);
    }
    return { cols, embeds, limit, offset, order, filters, embFilters };
  }
  function rowMatches(r, filters) {
    return filters.every(([k, v]) => {
      if (k === "or") {
        const inner = v.slice(1, -1);
        return splitTop(inner).some((part) => {
          const d = part.indexOf(".");
          return matchExpr(r[part.slice(0, d)], part.slice(d + 1));
        });
      }
      return matchExpr(r[k], v);
    });
  }
  const pick = (row, cols) => Object.fromEntries(cols.map((c) => [c, row[c] ?? null]));

  async function sbSelect(table, query) {
    queries.push(`${table}?${query}`);
    const list = db[table] || [];
    const { cols, embeds, limit, offset, order, filters, embFilters } = parseQuery(query);
    let rows = list.filter((r) => rowMatches(r, filters));
    const embOf = (r, emb) => (db[emb] || []).find((x) => x.id === r.slot_id) || null;
    rows = rows.filter((r) => Object.entries(embeds).every(([emb, e]) => {
      if (!e.inner) return true;
      const hit = embOf(r, emb);
      return !!hit && embFilters.filter(([en]) => en === emb).every(([, col, v]) => matchExpr(hit[col], v));
    }));
    if (order) rows = [...rows].sort((a, b) => (order.desc ? -1 : 1) * cmp(a[order.col], b[order.col]));
    return rows.slice(offset, offset + limit).map((r) => {
      const out = cols[0] === "*" ? { ...r } : pick(r, cols);
      for (const [emb, e] of Object.entries(embeds)) {
        const hit = embOf(r, emb);
        out[emb] = hit ? pick(hit, e.cols) : null;
      }
      return out;
    });
  }
  async function sbInsert(table, row) {
    const out = { id: nextId++, ...row };
    (db[table] = db[table] || []).push(out);
    return { ...out };
  }
  async function sbPatch(table, filter, patch) {
    const hits = (db[table] || []).filter((r) => rowMatches(r, parseQuery(filter).filters));
    for (const r of hits) Object.assign(r, patch);
    return hits.map((r) => ({ ...r }));
  }
  return { db, queries, sbSelect, sbInsert, sbPatch };
}

// ═══════════════════════════════════════════════════════════════
// 1. Fix 1 — consult-board.cjs (view=open 필터 + PATCH 409 payment_required)
// ═══════════════════════════════════════════════════════════════
test("Fix 1: consult-board view=open 은 awaiting_deposit/expired 제외 · view=all 포함 · PATCH scheduledAt 미입금 409 payment_required", async () => {
  const nowMs = T("2026-12-13T12:00:00");
  const isoAgo = (h) => new Date(nowMs - h * HOUR).toISOString();
  const baseRow = {
    kind: "consult", consult_type: "level_test", student_id: null, trainer_id: 2, handler_id: null,
    handover_to: null, handover_at: null, handover_note: null, status: "pending", paid_status: "unpaid",
    charge_type: "paid", fee: 20000, payment_id: null, scheduled_at: null, done_at: null, duration_min: null,
    memo: null, source: "site", registered_by: null, registered_at: "2026-12-13", created_at: isoAgo(2),
    updated_at: isoAgo(1), booking_id: null, application_id: null, outcome: null, outcome_note: null,
    outcome_at: null, outcome_by: null, game_nick: "TestNick", alias: null, intake_state: null,
  };
  const fake = makeFakeDb({
    staff: [
      { id: 2, name: "트레이너A", role: "trainer", active: true, discord_id: "900000000000000002" },
      { id: 4, name: "원장A", role: "owner", active: true, discord_id: "900000000000000004" },
    ],
    students: [],
    slot_bookings: [],
    intake_applications: [],
    admin_audit: [],
    consults: [
      { ...baseRow, id: 1, student_name: "입금대기", intake_state: "awaiting_deposit", paid_status: "unpaid" },
      { ...baseRow, id: 2, student_name: "만료신청", intake_state: "expired", status: "cancelled", paid_status: "unpaid" },
      { ...baseRow, id: 3, student_name: "입금완료", intake_state: "confirmed", paid_status: "paid" },
      { ...baseRow, id: 4, student_name: "레거시입금", intake_state: null, paid_status: "unpaid", payment_id: 77 },
      { ...baseRow, id: 5, student_name: "무료레테", intake_state: null, charge_type: "free", fee: 0, paid_status: "unpaid" },
      { ...baseRow, id: 6, student_name: "클랜상담", kind: "clan", consult_type: "clan", charge_type: "free", fee: 0, paid_status: "unpaid" },
      { ...baseRow, id: 7, student_name: "미입금유료", intake_state: null, paid_status: "unpaid", payment_id: null },
      { ...baseRow, id: 8, student_name: "대기상태유료", intake_state: "awaiting_deposit", paid_status: "paid", payment_id: 88 },
    ],
  });
  const app = express();
  app.use(express.json());
  const deps = {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch,
    sbUpsert: async () => ({}), sbDelete: async () => {}, sbRpc: async () => null,
    limit: () => (_req, _res, next) => next(), getUser: () => null, discordDM: async () => true,
  };
  const portal = mountStudentPortal(app, deps);
  const trainerApi = mountTrainerPortal(app, { ...deps, portal });
  mountConsultBoard(app, { sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch, limit: deps.limit, portal, trainer: trainerApi, now: () => nowMs });
  const srv = app.listen(0);
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}/api/trainer-portal`;
  const sess = (id) => portal.issueSession({ provider: "discord", pid: `p${id}`, sub: id, scope: "trainer" }, 3600);
  const call = async (staffId, p, method = "GET", body) => {
    const r = await fetch(base + p, {
      method,
      headers: { "x-portal-secret": "test-portal-secret-lt-gate", "x-portal-session": sess(staffId), ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  try {
    // view=open: awaiting_deposit(#1, #8) · expired(#2) 제외
    const open = await call(4, "/consults");
    assert.equal(open.status, 200);
    const openNames = open.json.consults.map((c) => c.target.displayName).sort();
    assert.deepEqual(openNames, ["레거시입금", "무료레테", "미입금유료", "입금완료", "클랜상담"]);

    // view=all: 오너 감사 용도로 전부 보임
    const all = await call(4, "/consults?view=all");
    assert.equal(all.status, 200);
    assert.equal(all.json.consults.length, 8);

    const nextSlot = new Date(nowMs + DAY).toISOString();
    const C = (id) => portal.opaqueId("consult", id);

    // 미입금 유료 레벨테스트(#7) · awaiting_deposit(#1, #8) → 409 payment_required
    for (const id of [1, 7, 8]) {
      const r = await call(4, `/consults/${C(id)}`, "PATCH", { scheduledAt: nextSlot });
      assert.equal(r.status, 409, `consult #${id}`);
      assert.equal(r.json.error.code, "payment_required", `consult #${id}`);
    }
    // 입금 완료(#3), 레거시 payment_id(#4), 무료(#5), 클랜(#6) → 200 허용
    for (const id of [3, 4, 5, 6]) {
      const r = await call(4, `/consults/${C(id)}`, "PATCH", { scheduledAt: nextSlot });
      assert.equal(r.status, 200, `consult #${id}`);
      assert.equal(r.json.consult.stage, "scheduled", `consult #${id}`);
    }
    // 일정 비우기(scheduledAt: null)는 차단하지 않음
    const clear = await call(4, `/consults/${C(7)}`, "PATCH", { scheduledAt: null });
    assert.equal(clear.status, 200);
  } finally {
    srv.close();
  }
});

// ═══════════════════════════════════════════════════════════════
// 2. Fix 2 — slot-sync.cjs owner-briefing + consult-cards.cjs (#상담일정-공유 · 캘린더 · 09시 요약 · 30분 알림)
// ═══════════════════════════════════════════════════════════════
test("Fix 2: slot-sync owner-briefing 과 consult-cards 는 미입금/awaiting_deposit 유료 레벨테스트를 차단하고 무료/비레테/레거시 입금을 보존", async () => {
  const nowMs = T("2026-12-13T09:05:00");
  const todayAt = (hhmm) => ISO(`2026-12-13T${hhmm}:00`);
  const fake = makeFakeDb({
    staff: [{ id: 1, name: "원장", role: "owner", active: true, discord_id: "900000000000000001" }],
    students: [{ id: 11, name: "수강생1", discord_id: "7001", trainer_id: 1, status: "active", carry_games: 0, merged_into: null }],
    lesson_enrollments: [{ id: 1, student_id: 11, games_total: 10, trainer_id: 1, status: "active" }],
    lesson_sessions: [],
    payments: [],
    slot_open_requests: [],
    trainer_slots: [
      { id: 201, trainer_id: 1, slot_start: todayAt("14:00"), duration_min: 90, lesson_type: "consult", capacity: 1, status: "open" },
      { id: 202, trainer_id: 1, slot_start: todayAt("16:00"), duration_min: 90, lesson_type: "consult", capacity: 1, status: "open" },
    ],
    slot_bookings: [
      { id: 301, slot_id: 201, student_id: 11, status: "booked", duration_min: 90, span_head_id: null },
      { id: 302, slot_id: 202, student_id: 11, status: "booked", duration_min: 90, span_head_id: null },
    ],
    intake_applications: [],
    consults: [
      // 차단 대상 1: unpaid paid level_test (booking 301 연결)
      { id: 1, student_name: "미입금유료", student_id: 11, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: todayAt("10:00"), duration_min: 90, handler_id: 1, trainer_id: 1, charge_type: "paid", fee: 20000, paid_status: "unpaid", payment_id: null, intake_state: null, booking_id: 301, channel_msg_id: null, write_up: null, updated_at: null },
      // 차단 대상 2: awaiting_deposit (paid_status='paid' 여도 awaiting_deposit 차단)
      { id: 2, student_name: "입금대기유료", student_id: null, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: todayAt("11:00"), duration_min: 90, handler_id: 1, trainer_id: 1, charge_type: "paid", fee: 20000, paid_status: "paid", payment_id: 12, intake_state: "awaiting_deposit", booking_id: null, channel_msg_id: null, write_up: null, updated_at: null },
      // 허용 1: paid + confirmed (booking 302 연결)
      { id: 3, student_name: "확정유료", student_id: 11, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: todayAt("12:00"), duration_min: 90, handler_id: 1, trainer_id: 1, charge_type: "paid", fee: 20000, paid_status: "paid", payment_id: 13, intake_state: "confirmed", booking_id: 302, channel_msg_id: null, write_up: null, updated_at: null },
      // 허용 2: legacy payment_id only
      { id: 4, student_name: "레거시결제", student_id: null, kind: "consult", consult_type: null, status: "scheduled", scheduled_at: todayAt("13:00"), duration_min: 90, handler_id: 1, trainer_id: 1, charge_type: null, fee: 20000, paid_status: "unpaid", payment_id: 99, intake_state: null, booking_id: null, channel_msg_id: null, write_up: null, updated_at: null },
      // 허용 3: 무료 레벨테스트
      { id: 5, student_name: "무료레테", student_id: null, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: todayAt("15:00"), duration_min: 90, handler_id: 1, trainer_id: 1, charge_type: "free", fee: 0, paid_status: "unpaid", payment_id: null, intake_state: null, booking_id: null, channel_msg_id: null, write_up: null, updated_at: null },
      // 허용 4: 비-레벨테스트(클랜)
      { id: 6, student_name: "클랜상담", student_id: null, kind: "clan", consult_type: "clan", status: "scheduled", scheduled_at: todayAt("17:00"), duration_min: 60, handler_id: 1, trainer_id: 1, charge_type: "free", fee: 0, paid_status: "unpaid", payment_id: null, intake_state: null, booking_id: null, channel_msg_id: null, write_up: null, updated_at: null },
    ],
    consult_cards: [],
    consult_digests: [],
    bank_alerts: [],
    inbound_alerts: [],
  });

  // A) slot-sync owner-briefing 검증
  const app = express();
  app.use(express.json());
  mountSlotSync(app, {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch, sbRpc: async () => null,
    limit: () => (_req, _res, next) => next(),
    getUser: () => ({ id: "900000000000000001", name: "owner", isStaff: true }),
    reqOwner: () => ({ id: "900000000000000001", name: "owner" }),
    discordDM: async () => true, stateGet: async () => null, stateSet: async () => {},
    now: () => nowMs, calendar: () => null,
  });
  const srv = app.listen(0);
  await new Promise((r) => srv.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/yubi-academy/owner-briefing`);
    const body = await r.json();
    assert.equal(r.status, 200);
    const consultNames = body.schedule.today.filter((x) => x.kind === "consult").map((x) => x.studentName).sort();
    assert.deepEqual(consultNames, ["레거시결제", "무료레테", "클랜상담", "확정유료"]);
    const bookingIds = body.schedule.today.filter((x) => x.kind === "lesson").map((x) => x.bookingId);
    assert.deepEqual(bookingIds, [302], "미입금 consult booking #301 은 원장 브리핑에서 제외");
  } finally {
    srv.close();
  }

  // B) consult-cards (#상담일정-공유 · 구글 캘린더 · 09시 요약) 검증
  const posted = [], calUpserts = [], dms = [];
  let seq = 0;
  const ch = {
    send: async ({ content }) => { const id = `m${++seq}`; posted.push(content); return { id }; },
    messages: { edit: async () => {}, delete: async () => {} },
  };
  const cards = consultCards.createConsultCards({
    sbSelect: fake.sbSelect, sbPatch: fake.sbPatch, sbInsert: fake.sbInsert,
    getClient: () => ({ isReady: () => true, channels: { fetch: async () => ch } }),
    dm: async (to, text) => { dms.push({ to, text }); return true; },
    ownerDiscordId: "900000000000000001",
    calendar: { upsert: async (id, body) => { calUpserts.push(body.summary); return id || `ev${calUpserts.length}`; } },
    now: () => nowMs, log: { log() {}, warn() {}, error() {} },
  });
  await cards.tick();
  assert.equal(posted.length, 4, "#상담일정-공유에는 입금확정/레거시/무료/클랜 4건만 게시");
  assert.ok(!posted.some((t) => t.includes("미입금유료") || t.includes("입금대기유료")));
  assert.equal(calUpserts.length, 4, "구글 캘린더에도 4건만 동기화");
  assert.ok(!calUpserts.some((s) => s.includes("미입금유료") || s.includes("입금대기유료")));
  const digest = dms.find((d) => d.text.startsWith("🗓️"));
  assert.ok(digest && digest.text.startsWith("🗓️ 오늘 상담 4건"), digest?.text);
  assert.ok(!digest.text.includes("미입금유료") && !digest.text.includes("입금대기유료"));
});

// ═══════════════════════════════════════════════════════════════
// 3. Fix 3 — 예약 생성 차단(go-level-test · intake-trainer · booking-api) + 방어 필터(trainer-portal · booking-api · trainer-automation)
// ═══════════════════════════════════════════════════════════════
test("Fix 3: booking-api POST /bookings consult 칸 미입금 409 차단 + trainer-portal/booking-api/trainer-automation 방어 필터", async () => {
  const nowMs = Date.now();
  const futureIso = (h) => new Date(nowMs + h * HOUR).toISOString();
  const fake = makeFakeDb({
    staff: [
      { id: 2, name: "트레이너A", role: "trainer", active: true, discord_id: "900000000000000002" },
      { id: 4, name: "원장A", role: "owner", active: true, discord_id: "900000000000000004" },
    ],
    students: [
      { id: 10, name: "미입금학생", status: "prospect", trainer_id: 2, pubg_name: "Unpaid", discord_id: "s10", merged_into: null, level: null, carry_games: 0 },
      { id: 11, name: "입금학생", status: "prospect", trainer_id: 2, pubg_name: "Paid", discord_id: "s11", merged_into: null, level: null, carry_games: 0 },
      { id: 12, name: "일반수강생", status: "active", trainer_id: 2, pubg_name: "Reg", discord_id: "s12", merged_into: null, level: "beginner", carry_games: 0 },
    ],
    lesson_enrollments: [{ id: 1, student_id: 12, trainer_id: 2, games_total: 10, status: "active" }],
    lesson_sessions: [],
    course_sessions: [],
    course_attendance: [],
    courses: [],
    student_trainer_endings: [],
    trainer_unavailability: [],
    group_schedules: [],
    admin_audit: [],
    trainer_slots: [
      { id: 700, trainer_id: 2, slot_start: futureIso(10), lesson_type: "consult", capacity: 1, status: "open", duration_min: 90, course_level: null },
      { id: 701, trainer_id: 2, slot_start: futureIso(12), lesson_type: "consult", capacity: 1, status: "open", duration_min: 90, course_level: null },
      { id: 702, trainer_id: 2, slot_start: futureIso(14), lesson_type: "consult", capacity: 1, status: "open", duration_min: 90, course_level: null },
      { id: 703, trainer_id: 2, slot_start: futureIso(16), lesson_type: "personal", capacity: 1, status: "closed", duration_min: 30, course_level: null },
    ],
    // 방어 필터 검증용: 기존 잔존 미입금 consult 예약(#801) vs 입금확정 consult 예약(#802) vs 일반 personal 예약(#803)
    slot_bookings: [
      { id: 801, slot_id: 701, student_id: 10, status: "booked", duration_min: 90, span_head_id: null, booked_at: futureIso(-1), created_at: futureIso(-1), confirm_state: "pending", course_id: null, games_held: 0 },
      { id: 802, slot_id: 702, student_id: 11, status: "booked", duration_min: 90, span_head_id: null, booked_at: futureIso(-1), created_at: futureIso(-1), confirm_state: "pending", course_id: null, games_held: 0 },
      { id: 803, slot_id: 703, student_id: 12, status: "booked", duration_min: 30, span_head_id: null, booked_at: futureIso(-1), created_at: futureIso(-1), confirm_state: "pending", course_id: null, games_held: 5 },
    ],
    consults: [
      { id: 501, kind: "consult", consult_type: "level_test", student_id: 10, charge_type: "paid", paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", booking_id: 801, status: "pending" },
      { id: 502, kind: "consult", consult_type: "level_test", student_id: 11, charge_type: "paid", paid_status: "paid", payment_id: 55, intake_state: "confirmed", booking_id: 802, status: "scheduled" },
    ],
    intake_applications: [],
  });
  const rpcCalls = [];
  const deps = {
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch,
    sbUpsert: async () => ({}), sbDelete: async () => {},
    sbRpc: async (fn, args) => {
      rpcCalls.push([fn, args]);
      if (fn === "sweep_pending_review") return null;
      if (fn === "book_slot") return { bookingId: 899, gamesHeld: 0 };
      return null;
    },
    limit: () => (_req, _res, next) => next(), getUser: () => null, discordDM: async () => true,
  };

  const app = express();
  app.use(express.json());
  const portal = mountStudentPortal(app, deps);
  const trainerApi = mountTrainerPortal(app, { ...deps, portal });
  mountBookingApi(app, { ...deps, portal, trainer: trainerApi });
  mountTrainerAuto(app, { ...deps, portal, trainer: trainerApi, now: () => nowMs });
  const srv = app.listen(0);
  await new Promise((r) => srv.once("listening", r));
  const root = `http://127.0.0.1:${srv.address().port}`;
  const callStu = async (stuId, p, method = "GET", body) => {
    const sess = portal.issueSession({ provider: "discord", pid: `s${stuId}`, sub: stuId, scope: "student" }, 3600);
    const r = await fetch(`${root}/api/student-portal${p}`, {
      method,
      headers: { "x-portal-secret": "test-portal-secret-lt-gate", "x-portal-session": sess, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const callTr = async (staffId, p) => {
    const sess = portal.issueSession({ provider: "discord", pid: `p${staffId}`, sub: staffId, scope: "trainer" }, 3600);
    const r = await fetch(`${root}/api/trainer-portal${p}`, {
      headers: { "x-portal-secret": "test-portal-secret-lt-gate", "x-portal-session": sess },
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  try {
    // 1) POST /student-portal/bookings: 미입금 학생(#10)이 consult 슬롯(#700) 예약 시도 → 409 payment_required (book_slot 미호출)
    const blocked = await callStu(10, "/bookings", "POST", { slotId: portal.opaqueId("slot", 700) });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error.code, "payment_required");
    assert.equal(rpcCalls.filter(([f]) => f === "book_slot").length, 0);

    // 2) POST /student-portal/bookings: 입금 확인 학생(#11)은 consult 슬롯(#700) 예약 허용
    const allowed = await callStu(11, "/bookings", "POST", { slotId: portal.opaqueId("slot", 700) });
    assert.equal(allowed.status, 200);
    assert.equal(rpcCalls.filter(([f]) => f === "book_slot").length, 1);

    // 3) booking-api GET /trainer-portal/slots 방어 필터: 미입금 #801 제외 · 입금확정 #802 + 일반 #803 노출
    const trSlots = await callTr(2, "/slots?days=7");
    assert.equal(trSlots.status, 200);
    const slotBkIds = trSlots.json.slots.flatMap((s) => s.bookings.map((b) => portal.readOpaqueId("booking", b.id))).sort();
    assert.deepEqual(slotBkIds, [802, 803]);

    // 4) trainer-automation GET /trainer-portal/trainer/pending-bookings 방어 필터: #801 제외 · #802 + #803 노출
    const pend = await callTr(2, "/trainer/pending-bookings");
    assert.equal(pend.status, 200);
    const pendIds = pend.json.map((b) => portal.readOpaqueId("booking", b.bookingId)).sort();
    assert.deepEqual(pendIds, [802, 803]);

    // 5) trainer-portal GET /trainer-portal/owner/dashboard 방어 필터: #801 제외 · #802 + #803 노출
    const slotDay = new Date(Date.parse(futureIso(12)) + 9 * HOUR).toISOString().slice(0, 10);
    const dash = await callTr(4, `/owner/dashboard?date=${slotDay}`);
    assert.equal(dash.status, 200);
    const dashBkIds = dash.json.lessons.filter((l) => l.kind === "booking").map((l) => portal.readOpaqueId("booking", l.key)).sort();
    assert.deepEqual(dashBkIds, [802, 803]);
  } finally {
    srv.close();
  }
});

test("Fix 3: go-level-test 와 intake-trainer 는 입금 확정 전 slot_bookings 를 생성하지 않는다", async () => {
  // A) go-level-test: /api/go/book 및 /api/go/paid 에서 slot_bookings=0, sweep 승인 시 비로소 book_slot 호출
  const nowMs = T("2026-12-13T12:00:00");
  const fakeGo = makeFakeDb({
    staff: [{ id: 2, name: "트레이너A", role: "trainer", discord_id: "1001", active: true }],
    trainer_slots: [{ id: 50, trainer_id: 2, slot_start: ISO("2026-12-15T18:00:00"), lesson_type: "consult", status: "open", duration_min: 90 }],
    go_applications: [{ id: 7, email: "g@example.test", display_name: "손님", contact: "g", v: "v1", lt_state: null, is_test: false }],
    students: [], consults: [], payment_requests: [], slot_bookings: [],
  });
  const routes = {};
  const fakeApp = { get: (p, _l, h) => { routes["GET " + p] = h; }, post: (p, _l, h) => { routes["POST " + p] = h; } };
  let rpcBooked = 0;
  const goApi = goLt.mountGoLevelTest(fakeApp, {
    sbSelect: fakeGo.sbSelect, sbInsert: fakeGo.sbInsert, sbPatch: fakeGo.sbPatch,
    sbRpc: async (fn, a) => {
      if (fn === "book_slot") { rpcBooked++; const r = await fakeGo.sbInsert("slot_bookings", { slot_id: a.p_slot_id, student_id: a.p_student_id, status: "booked" }); return { bookingId: r.id }; }
      return { cancelled: true };
    },
    limit: () => null, whoami: async () => ({ id: "u1", email: "g@example.test", name: "손님" }),
    opaqueId: (k, id) => `${k}~${id}`, readOpaqueId: (k, s) => Number(String(s).split("~")[1]),
    dm: async () => true, ownerDiscordId: "1004", bank: () => ({ name: "은행", account: "000", holder: "아카데미" }),
    cardLink: () => null, fee: () => 20000, now: () => nowMs, log: { log() {}, error() {} },
  });
  const invoke = async (k, body = {}) => {
    let status = 200, json = null;
    await routes[k]({ headers: { authorization: "Bearer x" }, body, query: {} }, { set() { return this; }, status(s) { status = s; return this; }, json(j) { json = j; return this; } });
    return { status, json };
  };
  const rBook = await invoke("POST /api/go/book", { slotKey: "goslot~50", payMethod: "transfer" });
  assert.equal(rBook.status, 200);
  assert.equal(rpcBooked, 0);
  assert.equal(fakeGo.db.slot_bookings.length, 0);
  assert.equal(fakeGo.db.consults[0].intake_state, "awaiting_deposit");

  const rPaid = await invoke("POST /api/go/paid", { depositorName: "손님" });
  assert.equal(rPaid.status, 200);
  assert.equal(rpcBooked, 0);
  assert.equal(fakeGo.db.slot_bookings.length, 0);

  fakeGo.db.payment_requests[0].status = "approved";
  fakeGo.db.payment_requests[0].payment_id = 321;
  const sw = await goApi.sweep();
  assert.equal(sw.confirmed, 1);
  assert.equal(rpcBooked, 1);
  assert.equal(fakeGo.db.slot_bookings.length, 1);
  assert.equal(fakeGo.db.consults[0].intake_state, "confirmed");
  assert.equal(fakeGo.db.consults[0].paid_status, "paid");

  // B) intake-trainer: deposit_confirmed_at 없으면 409 payment_required
  const fakeIn = makeFakeDb({
    staff: [{ id: 2, name: "트레이너A", role: "trainer", active: true, discord_id: "9002" }],
    students: [{ id: 31, name: "신청자", status: "prospect", trainer_id: null, pubg_name: "N", merged_into: null, level: null }],
    intake_applications: [{ id: 102, status: "claimed", student_id: 31, discord_id: "99", display_name: "디코", real_name: "신청자", age: 22, preferred_trainer_id: 2, assigned_trainer_id: 2, booking_id: null, deposit_confirmed_at: null }],
    intake_cards: [], trainer_slots: [{ id: 700, trainer_id: 2, slot_start: new Date(Date.now() + 2 * DAY).toISOString(), lesson_type: "consult", capacity: 1, status: "open", duration_min: 60 }],
    slot_bookings: [],
  });
  const app = express(); app.use(express.json());
  let inBookRpc = 0;
  const deps = {
    sbSelect: fakeIn.sbSelect, sbInsert: fakeIn.sbInsert, sbPatch: fakeIn.sbPatch, sbUpsert: async () => ({}), sbDelete: async () => {},
    sbRpc: async (fn) => { if (fn === "book_slot") { inBookRpc++; return { bookingId: 901, gamesHeld: 0 }; } return null; },
    limit: () => (_req, _res, next) => next(), getUser: () => null, discordDM: async () => true,
  };
  const portal = mountStudentPortal(app, deps);
  const tr = mountTrainerPortal(app, { ...deps, portal });
  const flow = intakeCards.mountIntakeFlow({ ...deps, ownerDiscordId: "9004", bank: () => ({ name: "은", account: "1", holder: "아" }), levelTestWon: () => 20000, send: async () => ({ channelId: "c", messageId: "m" }), edit: async () => true, log: () => {}, logError: () => {} });
  mountIntakeTrainer(app, { sbSelect: fakeIn.sbSelect, limit: deps.limit, trainer: tr, portal, flow: () => flow });
  const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
  try {
    const sess = portal.issueSession({ provider: "discord", pid: "p2", sub: 2, scope: "trainer" }, 3600);
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/trainer-portal/applications/${portal.opaqueId("application", 102)}/assign`, {
      method: "POST", headers: { "content-type": "application/json", "x-portal-secret": "test-portal-secret-lt-gate", "x-portal-session": sess },
      body: JSON.stringify({ slotId: portal.opaqueId("slot", 700) }),
    });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, "payment_required");
    assert.equal(inBookRpc, 0);
  } finally { srv.close(); }
});

// ═══════════════════════════════════════════════════════════════
// 4. Fix 4 — 입금 전 맞춤 DM 차단 + site-intake onMemberJoin 필터 + fee=0 수강권 48시간 비만료 불변성
// ═══════════════════════════════════════════════════════════════
test("Fix 4: server.js v2p 신청 직후 intakeDm 차단 · level-test-intake 입금 확인 후에만 발송 · site-intake PostgREST or 필터", async () => {
  const srvSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  assert.match(srvSrc, /if\s*\(\s*intakeDm\s*&&\s*savedConsultId\s*&&\s*!v2p\s*\)/, "v2p 신청 시 intakeDm.onApply 즉시 호출 차단");
  assert.match(srvSrc, /createLevelTestIntake\(\{[^}]*intakeDm\s*\}\)/, "level-test-intake 에 intakeDm 전달");

  // level-test-intake tick: 입금 확인된 레벨테스트만 intakeDm.onApply 호출, direct_lecture / 미입금은 호출 안 함
  const nowMs = T("2026-12-13T12:00:00");
  const dmCalls = [], ownerDms = [];
  const rows = [
    { id: 10, kind: "consult", consult_type: "level_test", charge_type: "paid", fee: 0, status: "pending", done_at: null, paid_status: "paid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: ISO("2026-12-15T12:00:00"), discord_handle: "paid_user", best_tier: "골드", play_slots: ["mon:night"], avail_windows: [], focus: "에임", memo: null },
    { id: 11, kind: "consult", consult_type: "level_test", charge_type: "paid", fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: ISO("2026-12-15T12:00:00"), discord_handle: "unpaid_user", best_tier: "실버", play_slots: [], avail_windows: [], focus: "운영", memo: null },
    { id: 12, kind: "direct_lecture", consult_type: null, charge_type: null, fee: 0, status: "pending", done_at: null, paid_status: "paid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: ISO("2026-12-15T12:00:00"), discord_handle: "pass_user", best_tier: null, play_slots: [], avail_windows: [], focus: "수강권", memo: "신청: 레슨 10회 수강권" },
  ];
  const lt = L.createLevelTestIntake({
    now: () => nowMs, log: { log() {}, error() {} }, ownerDiscordId: "owner1",
    sbSelect: async () => rows, sbInsert: async () => ({}),
    sbPatch: async () => [{}],
    dm: async (_to, text) => { ownerDms.push(text); return true; },
    intakeDm: { onApply: async (arg) => { dmCalls.push(arg); return { sent: true }; } },
  });
  const out = await lt.tick();
  assert.deepEqual(out, { rows: 3, confirmed: 2, expired: 0 });
  assert.equal(dmCalls.length, 1);
  assert.equal(dmCalls[0].consultId, 10);
  assert.equal(dmCalls[0].handle, "paid_user");

  // site-intake onMemberJoin: PostgREST or=(intake_state.is.null,intake_state.eq.confirmed) + awaiting_deposit/expired 제외
  const seenQueries = [];
  const joinedDms = [];
  const si = siteIntake.createSiteIntake({
    now: () => nowMs, ownerDiscordId: "owner1", log: { log() {}, error() {} }, welcomeOn: () => true,
    dm: async (_t, text) => { joinedDms.push(text); return true; },
    sbSelect: async (_t, q) => {
      seenQueries.push(q);
      return [
        { id: 1, discord_handle: "waiter", status: "pending", scheduled_at: null, intake_state: "awaiting_deposit" },
        { id: 2, discord_handle: "expired_u", status: "pending", scheduled_at: null, intake_state: "expired" },
        { id: 3, discord_handle: "confirmed_u", status: "pending", scheduled_at: null, intake_state: "confirmed" },
        { id: 4, discord_handle: "legacy_u", status: "pending", scheduled_at: null, intake_state: null },
      ];
    },
    sbInsert: async () => ({}),
    sbPatch: async () => [{}],
  });
  assert.equal((await si.onMemberJoin({ username: "waiter", send: async () => {} })).matched, false);
  assert.equal((await si.onMemberJoin({ username: "expired_u", send: async () => {} })).matched, false);
  assert.ok(seenQueries[0].includes("&or=(intake_state.is.null,intake_state.eq.confirmed)"), seenQueries[0]);
  assert.equal((await si.onMemberJoin({ username: "confirmed_u", send: async () => {} })).id, 3);
  assert.equal((await si.onMemberJoin({ username: "legacy_u", send: async () => {} })).id, 4);
});

test("Fix 4C: fee=0 수강권 계좌이체 · 비-레벨테스트 신청은 48시간 자동만료되지 않으며, 20,000원 bank-match 에 오매칭되지 않는다", async () => {
  const nowMs = T("2026-12-13T12:00:00");
  const pastDue = ISO("2026-12-11T10:00:00"); // 50시간 전 만료 기한

  // 1) server.js applyType 분류기 검증
  for (const t of ["레슨 10회 수강권", "레슨 20회 수강권", "레슨 30회 수강권", "레슨 100회 수강권", "레슨 바로 시작 (10P)", "이무리 직강", "강의 신청"]) {
    assert.equal(L.isCourseApplyType(t), true, t);
  }
  assert.equal(L.isCourseApplyType("레벨 테스트"), false);

  // 2) level-test-intake shouldAutoExpire & tick 검증
  const rows = [
    // 수강권(direct_lecture, fee=0) → 48시간 지나도 자동만료 금지
    { id: 101, kind: "direct_lecture", consult_type: null, charge_type: null, fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: pastDue, memo: "신청: 레슨 10회 수강권" },
    // 패치 전 생성된 fee=0 수강권 행(kind='consult' + 수강권 메모) → 48시간 지나도 자동만료 금지
    { id: 102, kind: "consult", consult_type: null, charge_type: null, fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: pastDue, memo: "신청: 레슨 30회 수강권" },
    // 무료 레벨테스트 → 48시간 자동만료 금지
    { id: 103, kind: "consult", consult_type: "level_test", charge_type: "free", fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: pastDue, memo: null },
    // 클랜/일반 상담 → 48시간 자동만료 금지
    { id: 104, kind: "clan", consult_type: "clan", charge_type: "free", fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: pastDue, memo: null },
    // 진짜 미입금 유료 레벨테스트 → 48시간 만료 정상 작동
    { id: 105, kind: "consult", consult_type: "level_test", charge_type: "paid", fee: 0, status: "pending", done_at: null, paid_status: "unpaid", payment_id: null, intake_state: "awaiting_deposit", deposit_due_at: pastDue, memo: "유튜브 보고 신청" },
  ];
  const patched = [];
  const lt = L.createLevelTestIntake({
    now: () => nowMs, log: { log() {}, error() {} }, ownerDiscordId: "owner1",
    sbSelect: async () => rows, sbInsert: async () => ({}),
    sbPatch: async (_t, q, body) => { patched.push({ q, body }); return [{}]; },
    dm: async () => true,
  });
  const res = await lt.tick();
  assert.deepEqual(res, { rows: 5, confirmed: 0, expired: 1 });
  assert.equal(patched.length, 1);
  assert.match(patched[0].q, /^id=eq\.105&/);
  assert.match(patched[0].q, /kind=neq\.direct_lecture/);
  assert.equal(patched[0].body.intake_state, "expired");

  // 3) bank-match.cjs:308 — 20,000원 레벨테스트 매칭은 kind=eq.consult 만 조회하므로 direct_lecture(fee=0) 수강권 신청과 오매칭되지 않음
  const bmDb = makeFakeDb({
    payment_requests: [],
    intake_applications: [],
    consults: [
      { id: 201, kind: "direct_lecture", student_name: "홍길동", fee: 0, paid_status: "unpaid", source: "site", registered_by: null, depositor_name: "홍길동01", created_at: ISO("2026-12-13T11:00:00") },
      { id: 202, kind: "consult", student_name: "홍길동", fee: 0, paid_status: "unpaid", source: "site", registered_by: null, depositor_name: "홍길동02", created_at: ISO("2026-12-13T11:30:00") },
    ],
  });
  const bm = bankMatch.createBankMatch({
    sbSelect: bmDb.sbSelect, sbPatch: bmDb.sbPatch, sbInsert: bmDb.sbInsert,
    notifyOwner: async () => true, levelTestFee: () => 20000, products: () => [], now: () => nowMs, log: { log() {}, warn() {}, error() {} },
  });
  const cands = await bm.candidates({ amount: 20000, occurred_at: ISO("2026-12-13T11:50:00") });
  assert.deepEqual(cands.map((x) => x.id), [202], "direct_lecture(fee=0) 수강권 신청 #201 은 20,000원 레벨테스트 후보에서 제외");
});

// ═══════════════════════════════════════════════════════════════
// 5. BLOCK #1 — /go 취소·undo intake_state 전이 + level-test-intake limit=50 쿼리 기아 방지
// ═══════════════════════════════════════════════════════════════
test("BLOCK #1a: /go 취소 · 만료 · undoBook 은 consults.intake_state 를 awaiting_deposit 에서 expired 로 전이하고, 확정 후 취소는 confirmed 유지", async () => {
  const nowMs = T("2026-12-13T12:00:00");
  const ALLOWED_STATES = new Set([null, "awaiting_deposit", "confirmed", "expired"]);
  const makeHarness = ({ raceOnPatch = false } = {}) => {
    const fake = makeFakeDb({
      staff: [{ id: 2, name: "트레이너A", role: "trainer", discord_id: "1001", active: true }],
      trainer_slots: [{ id: 50, trainer_id: 2, slot_start: ISO("2026-12-15T18:00:00"), lesson_type: "consult", status: "open", duration_min: 90 }],
      go_applications: [{ id: 7, email: "g@example.test", display_name: "손님", contact: "g", v: "v1", lt_state: null, is_test: false }],
      students: [], consults: [], payment_requests: [], slot_bookings: [],
    });
    const routes = {};
    const fakeApp = { get: (p, _l, h) => { routes["GET " + p] = h; }, post: (p, _l, h) => { routes["POST " + p] = h; } };
    const sbPatch = async (tb, f, p) => {
      if (raceOnPatch && tb === "go_applications") return [];
      return fake.sbPatch(tb, f, p);
    };
    const api = goLt.mountGoLevelTest(fakeApp, {
      sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch,
      sbRpc: async (fn, a) => {
        if (fn === "book_slot") { const r = await fake.sbInsert("slot_bookings", { slot_id: a.p_slot_id, student_id: a.p_student_id, status: "booked" }); return { bookingId: r.id }; }
        return { cancelled: true };
      },
      limit: () => null, whoami: async () => ({ id: "u1", email: "g@example.test", name: "손님" }),
      opaqueId: (k, id) => `${k}~${id}`, readOpaqueId: (k, s) => Number(String(s).split("~")[1]),
      dm: async () => true, ownerDiscordId: "1004", bank: () => ({ name: "은행", account: "000", holder: "아카데미" }),
      cardLink: () => null, fee: () => 20000, now: () => nowMs, log: { log() {}, error() {} },
    });
    const invoke = async (k, body = {}) => {
      let status = 200, json = null;
      await routes[k]({ headers: { authorization: "Bearer x" }, body, query: {} }, { set() { return this; }, status(s) { status = s; return this; }, json(j) { json = j; return this; } });
      return { status, json };
    };
    return { fake, api, invoke };
  };

  // (i) waiting 상태에서 손님 취소(release) → status='cancelled', intake_state='expired'
  const h1 = makeHarness();
  await h1.invoke("POST /api/go/book", { slotKey: "goslot~50", payMethod: "transfer" });
  assert.equal(h1.fake.db.consults[0].intake_state, "awaiting_deposit");
  const rCancel = await h1.invoke("POST /api/go/cancel");
  assert.equal(rCancel.status, 200);
  assert.equal(h1.fake.db.consults[0].status, "cancelled");
  assert.equal(h1.fake.db.consults[0].intake_state, "expired");
  assert.ok(ALLOWED_STATES.has(h1.fake.db.consults[0].intake_state));

  // (ii) 중복 선택 레이스(undoBook) → status='cancelled', intake_state='expired'
  const h2 = makeHarness({ raceOnPatch: true });
  const rRace = await h2.invoke("POST /api/go/book", { slotKey: "goslot~50", payMethod: "transfer" });
  assert.equal(rRace.status, 409);
  assert.equal(h2.fake.db.consults[0].status, "cancelled");
  assert.equal(h2.fake.db.consults[0].intake_state, "expired");
  assert.ok(ALLOWED_STATES.has(h2.fake.db.consults[0].intake_state));

  // (iii) 입금 확정(confirmed) 뒤 손님 취소 → intake_state 는 confirmed 유지
  const h3 = makeHarness();
  await h3.invoke("POST /api/go/book", { slotKey: "goslot~50", payMethod: "transfer" });
  await h3.invoke("POST /api/go/paid", { depositorName: "손님" });
  h3.fake.db.payment_requests[0].status = "approved";
  await h3.api.sweep();
  assert.equal(h3.fake.db.consults[0].intake_state, "confirmed");
  const rAfter = await h3.invoke("POST /api/go/cancel");
  assert.equal(rAfter.status, 200);
  assert.equal(h3.fake.db.consults[0].status, "cancelled");
  assert.equal(h3.fake.db.consults[0].intake_state, "confirmed");
});

test("BLOCK #1b: level-test-intake tick 쿼리는 cancelled 및 direct_lecture 를 제외해 limit=50 창 기아를 막는다", async () => {
  const nowMs = T("2026-12-13T12:00:00");
  const consults = [];
  // 앞쪽 30건: cancelled + awaiting_deposit (레거시/고아 행)
  for (let i = 1; i <= 30; i++) {
    consults.push({
      id: i, kind: "consult", consult_type: "level_test", charge_type: "paid", fee: 20000,
      status: "cancelled", done_at: null, paid_status: "unpaid", payment_id: null,
      intake_state: "awaiting_deposit", deposit_due_at: null, discord_handle: `cx_${i}`,
      game_nick: null, platform: null, best_tier: null, avg_damage: null, damage_basis: null,
      play_slots: [], avail_windows: [], focus: null, memo: null,
    });
  }
  // 다음 30건: direct_lecture(수강권) + awaiting_deposit (비만료)
  for (let i = 31; i <= 60; i++) {
    consults.push({
      id: i, kind: "direct_lecture", consult_type: null, charge_type: null, fee: 0,
      status: "pending", done_at: null, paid_status: "unpaid", payment_id: null,
      intake_state: "awaiting_deposit", deposit_due_at: ISO("2026-12-10T00:00:00"), discord_handle: `dl_${i}`,
      game_nick: null, platform: null, best_tier: null, avg_damage: null, damage_basis: null,
      play_slots: [], avail_windows: [], focus: null, memo: "신청: 레슨 10회 수강권",
    });
  }
  // 61번(50건 창 너머): 입금 완료된 정상 레벨테스트 → 기아 없이 반드시 처리돼야 함!
  consults.push({
    id: 61, kind: "consult", consult_type: "level_test", charge_type: "paid", fee: 0,
    status: "pending", done_at: null, paid_status: "paid", payment_id: 999,
    intake_state: "awaiting_deposit", deposit_due_at: ISO("2026-12-15T12:00:00"), discord_handle: "fresh_user",
    game_nick: "Fresh", platform: "steam", best_tier: "골드", avg_damage: 300, damage_basis: "ranked",
    play_slots: ["mon:night"], avail_windows: [], focus: "에임", memo: null,
  });
  const fake = makeFakeDb({ consults, consult_cards: [] });
  const dmCalls = [];
  const lt = L.createLevelTestIntake({
    now: () => nowMs, log: { log() {}, error() {} }, ownerDiscordId: "owner1",
    sbSelect: fake.sbSelect, sbInsert: fake.sbInsert, sbPatch: fake.sbPatch,
    dm: async () => true,
    intakeDm: { onApply: async (arg) => { dmCalls.push(arg); return { sent: true }; } },
  });
  const out = await lt.tick();
  assert.ok(fake.queries[0].includes("status=neq.cancelled"), fake.queries[0]);
  assert.ok(fake.queries[0].includes("or=(kind.is.null,kind.neq.direct_lecture)"), fake.queries[0]);
  assert.deepEqual(out, { rows: 1, confirmed: 1, expired: 0 });
  assert.equal(fake.db.consults.find((c) => c.id === 61).intake_state, "confirmed");
  assert.equal(dmCalls.length, 1);
  assert.equal(dmCalls[0].consultId, 61);
});

// ═══════════════════════════════════════════════════════════════
// 6. BLOCK #2 — bank-match.cjs 20,000원 자동 입금 확인 해피패스 intakeDm.onApply 호출
// ═══════════════════════════════════════════════════════════════
test("BLOCK #2: bank-match.cjs 20,000원 자동 확정 시 intakeDm.onApply 가 호출되고 server.js 가 getter 로 연결한다", async () => {
  const srvSrc = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  assert.match(srvSrc, /createBankMatch\(\{[\s\S]*?intakeDm:\s*\(\)\s*=>\s*intakeDm/, "server.js 는 bankMatch 에 intakeDm getter 를 넘긴다");

  const nowMs = T("2026-12-13T12:00:00");
  const fake = makeFakeDb({
    bank_alerts: [
      { id: 501, direction: "in", amount: 20000, counterparty: "홍길동48", occurred_at: ISO("2026-12-13T11:55:00"), notified_at: null, match_status: null, match_kind: null, match_ref: null },
    ],
    payment_requests: [],
    intake_applications: [],
    consults: [
      {
        id: 48, kind: "consult", consult_type: "level_test", student_name: "홍길동",
        fee: 0, paid_status: "unpaid", status: "pending", source: "site", registered_by: null,
        depositor_name: "홍길동48", intake_state: "awaiting_deposit",
        discord_handle: "@gildong_01", best_tier: "다이아", focus: "운영 판단", memo: "메모",
        play_slots: ["mon:night", "sat:evening"], created_at: ISO("2026-12-13T11:00:00"),
      },
    ],
  });
  const dmCalls = [], ownerDms = [];
  let lateIntakeDm = null;
  const bm = bankMatch.createBankMatch({
    sbSelect: fake.sbSelect, sbPatch: fake.sbPatch, sbInsert: fake.sbInsert,
    notifyOwner: async (text) => { ownerDms.push(text); return true; },
    levelTestFee: () => 20000, products: () => [],
    intakeDm: () => lateIntakeDm,
    now: () => nowMs, log: { log() {}, warn() {}, error() {} },
  });
  // server.js 기동 순서 재현: createBankMatch 이후에 intakeDm 초기화
  lateIntakeDm = { onApply: async (arg) => { dmCalls.push(arg); return { sent: true }; } };

  const r = await bm.onSaved(fake.db.bank_alerts[0]);
  assert.equal(r.auto, "paid");
  assert.equal(fake.db.consults[0].paid_status, "paid");
  assert.equal(fake.db.consults[0].intake_state, "confirmed");
  assert.equal(dmCalls.length, 1, "자동 입금 확인 해피패스에서 일정 조율 DM 발송");
  assert.equal(dmCalls[0].consultId, 48);
  assert.equal(dmCalls[0].handle, "@gildong_01");
  assert.equal(dmCalls[0].fields.nick, "gildong_01");
  assert.equal(dmCalls[0].fields.tier, "다이아");
  assert.equal(dmCalls[0].fields.focus, "운영 판단");
  assert.equal(dmCalls[0].fields.playtime, "토 저녁 · 월 밤");
  assert.equal(ownerDms.length, 1);

  // intakeDm.onApply 가 실패해도 auto='paid' · 오너 알림은 망가지지 않고, 두 번째 호출(이미 notified_at 채워짐)은 중복 발송 안 함
  const fake2 = makeFakeDb({
    bank_alerts: [
      { id: 502, direction: "in", amount: 20000, counterparty: "홍길동49", occurred_at: ISO("2026-12-13T11:55:00"), notified_at: null },
    ],
    payment_requests: [], intake_applications: [],
    consults: [
      {
        id: 49, kind: "consult", student_name: "홍길동", fee: 0, paid_status: "unpaid", status: "pending",
        source: "site", registered_by: null, depositor_name: "홍길동49", intake_state: "awaiting_deposit",
        discord_handle: "fail_dm_user", best_tier: null, focus: "에임", memo: null, play_slots: [],
        created_at: ISO("2026-12-13T11:00:00"),
      },
    ],
  });
  let failCalls = 0;
  const bm2 = bankMatch.createBankMatch({
    sbSelect: fake2.sbSelect, sbPatch: fake2.sbPatch, sbInsert: fake2.sbInsert,
    notifyOwner: async () => true, levelTestFee: () => 20000, products: () => [],
    intakeDm: { onApply: async () => { failCalls++; throw new Error("discord_down"); } },
    now: () => nowMs, log: { log() {}, warn() {}, error() {} },
  });
  const r2 = await bm2.onSaved(fake2.db.bank_alerts[0]);
  assert.equal(r2.auto, "paid");
  assert.equal(failCalls, 1);
  const r2Dup = await bm2.onSaved(fake2.db.bank_alerts[0]);
  assert.equal(r2Dup.already, true);
  assert.equal(failCalls, 1, "재호출 시 중복 발송 없음");
});
