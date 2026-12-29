// 그룹 레슨 시험의 가짜 DB 한 벌(group-lessons.test.cjs · group-lessons-routes.test.cjs) — §42 함수는 SQL 과 같은 순서로 흉내 낸다.
//   픽스처 값은 전부 가짜다(실제 이름 · id 금지).
"use strict";
const assert = require("node:assert/strict");
const V = require("../voucher-rules.cjs");
const { groupLessons } = require("../group-lessons.cjs");
const createLessonRecorder = require("../lesson-record.cjs");
const { wired } = require("./server-wiring.cjs");

const T = 4, S = 10;                                              // 트레이너 · 수강생(가짜)
const kst = (ymd, hm) => new Date(`${ymd}T${hm}:00+09:00`).toISOString();
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);

function splitTop(s) { const out = []; let d = 0, c = "", q = false; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === "(") d++; if (!q && ch === ")") d--; if (ch === "," && !d && !q) { out.push(c); c = ""; } else c += ch; } if (c) out.push(c); return out; }
function world({ enroll = [], sessions = [], slots = [], bookings = [], now = kst("2027-01-20", "23:00"), slow = false, wrap = null } = {}) {
  const db = {
    students: [{ id: S, trainer_id: T, carry_games: 0 }, { id: 11, trainer_id: T, carry_games: 0 }],
    lesson_enrollments: [], payments: [], payment_requests: [], bank_alerts: [], admin_audit: [], games_adjust_requests: [],
    lesson_sessions: sessions.map((s, i) => ({ id: 500 + i, student_id: S, trainer_id: T, created_by: "portal", lesson_enrollment_id: null, memo: null, ...s })),
    trainer_slots: slots.map((s) => ({ trainer_id: T, lesson_type: "participate", ...s })),
    slot_bookings: bookings.map((b) => ({ student_id: S, status: "booked", games_held: 0, span_head_id: null, duration_min: null, ...b })),
  };
  // enroll: { size, paid } — paid 는 결제한 날(YYYY-MM-DD). 등록은 그날 낮
  enroll.forEach((e, i) => { const id = 100 + i;
    db.lesson_enrollments.push({ id, student_id: e.student || S, trainer_id: e.trainer || T, games_total: e.size, bonus_games: 0, status: "active", started_on: e.paid, created_at: kst(e.registered || e.paid, "12:00") });
    db.payments.push({ lesson_enrollment_id: id, paid_at: e.paid, voided_at: null }); });
  let seq = 9000; const tick = () => (slow ? new Promise((r) => setTimeout(r, 2)) : Promise.resolve());
  const val = (row, path) => { const m = path.split(/->>?/); return m.length > 1 ? row[m[0]]?.[m[1]] : row[path]; };
  const ok = (v, ex) => {
    if (ex.startsWith("not.")) return !ok(v, ex.slice(4));
    const i = ex.indexOf("."), op = ex.slice(0, i), a = ex.slice(i + 1);
    if (op === "is") return v == null;
    if (v == null) return false;
    const c = /T\d\d:/.test(String(v)) ? Date.parse(v) - Date.parse(a) : typeof v === "number" ? v - Number(a) : String(v).localeCompare(a);
    if (op === "eq") return String(v) === a;
    if (op === "in") return splitTop(a.slice(1, -1)).map((x) => x.replace(/^"|"$/g, "")).includes(String(v));
    if (op === "gte") return c >= 0; if (op === "lte") return c <= 0; if (op === "gt") return c > 0; if (op === "lt") return c < 0;
    throw new Error("fake op " + op);
  };
  const sbSelect = async (table, q) => {
    await tick();
    const ps = q.split("&").map((p) => { const i = p.indexOf("="); return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))]; });
    const sel = ps.find((p) => p[0] === "select")[1], lim = Number(ps.find((p) => p[0] === "limit")?.[1] || 1e9);
    let rows = (db[table] || []).map((r) => (sel.includes("trainer_slots") ? { ...r, trainer_slots: db.trainer_slots.find((s) => s.id === r.slot_id) || null } : { ...r }));
    for (const [k, v] of ps) { if (["select", "order", "limit"].includes(k)) continue;
      rows = rows.filter((r) => (k.startsWith("trainer_slots.") ? r.trainer_slots && ok(r.trainer_slots[k.slice(14)], v) : ok(val(r, k), v))); }
    return JSON.parse(JSON.stringify(rows.sort((a, b) => (a.id || 0) - (b.id || 0)).slice(0, lim)));
  };
  const fail = { audit: null };
  const sbInsert = async (table, row) => { await tick(); if (table === "admin_audit" && fail.audit === row.action) throw new Error("audit down"); const r = { id: ++seq, ...(table === "games_adjust_requests" ? { status: "pending", created_at: now } : {}), ...row }; (db[table] = db[table] || []).push(r); return r; };
  const sbInsertMany = async (table, rows) => { await tick(); return rows.map((row) => { const r = { id: ++seq, ...row }; db[table].push(r); return { ...r }; }); };
  const sbPatch = async (table, q, patch) => { const f = q.split("&").map((x) => { const i = x.indexOf("="); return [x.slice(0, i), x.slice(i + 1)]; }); const hit = db[table].filter((r) => f.every(([k, v]) => ok(r[k], v))); for (const r of hit) Object.assign(r, patch); return hit; };
  const left = () => db.lesson_enrollments.filter((e) => e.student_id === S).reduce((n, e) => n + e.games_total, 0) - db.lesson_sessions.filter((s) => s.student_id === S).reduce((n, s) => n + s.games, 0);
  const sbRpc = async (fn, a) => {
    await tick();
    if (fn === "portal_remaining_for_trainer") return left();
    if (fn === "decide_games_adjustment") {                          // §46 — 대기 중일 때만 · 승인이면 반대 부호의 줄 하나
      const q = db.games_adjust_requests.find((x) => x.id === a.p_request_id);
      if (!q) return { error: "not_found" };
      if (q.status !== "pending") return { error: "already_decided", status: q.status };
      q.status = a.p_approve ? "approved" : "rejected"; q.decided_by = a.p_decided_by; q.decided_at = now;
      if (!a.p_approve) return { ok: true, studentId: q.student_id };
      const row = { id: ++seq, student_id: q.student_id, trainer_id: q.trainer_id, played_at: q.played_at, games: -q.remaining_delta, created_by: `adjreq:${q.id}`, created_at: now, memo: null };
      db.lesson_sessions.push(row); return { ok: true, sessionId: row.id, studentId: q.student_id, remainingAfter: left() };
    }
    if (fn === "complete_bookings_for_session") { let n = 0; for (const b of db.slot_bookings) { const s = db.trainer_slots.find((x) => x.id === b.slot_id);
      if (a.p_student_ids.includes(b.student_id) && s.trainer_id === a.p_trainer_id && kstDate(s.slot_start) === a.p_played_at && ["booked", "pending_review"].includes(b.status)) { b.status = "done"; n++; } } return { closed: n }; }
    assert.equal(fn, "record_lesson_from_booking");
    const b = db.slot_bookings.find((x) => x.id === a.p_booking_id), s = b && db.trainer_slots.find((x) => x.id === b.slot_id);
    if (!b) return { error: "not_found" };
    if (s.trainer_id !== a.p_trainer_id) return { error: "scope_denied" };
    const day = a.p_played_at || kstDate(s.slot_start);
    const has = db.lesson_sessions.some((x) => x.student_id === b.student_id && x.trainer_id === s.trainer_id && x.played_at === day && x.games > 0 && !String(x.created_by).startsWith("adjreq:"));
    if (!["booked", "pending_review"].includes(b.status)) return { already: b.status, hasSession: has, playedAt: day };
    if (has) { b.status = "done"; return { already: "session", hasSession: true, playedAt: day }; }
    if (!(a.p_games > 0)) return { error: "games_required" };
    const row = { id: ++seq, student_id: b.student_id, trainer_id: s.trainer_id, played_at: day, games: a.p_games, created_by: "portal", memo: null, lesson_enrollment_id: null };
    db.lesson_sessions.push(row); b.status = "done";
    return { recorded: true, games: a.p_games, playedAt: day, sessionId: row.id, remainingAfter: left() };
  };
  const deps = { sbSelect, sbInsert, sbInsertMany, sbPatch, sbRpc }; wrap?.(deps, db);   // 답이 끊기는 경우 따위를 시험이 끼워 넣는다
  const vouchers = V.voucherRules({ ...deps, now: () => Date.parse(now) });
  const told = [];
  const recorder = createLessonRecorder(wired("lesson-record.cjs", { ...deps, onGamesChanged: () => {}, onFound: (x) => told.push({ ...x, found: true }) }));   // 운영이 넘기는 것만
  const g = groupLessons({ ...deps, recorder, vouchers, notifyOwner: (x) => told.push(x) });
  const staff = { id: T, name: "가짜 트레이너" };
  const done = async (id, o = {}) => { try { return await g.complete({ staff, h: await g.head(id), ...o }); } catch (e) { if (!e.stop) throw e; return { stopped: e.code }; } };
  return { db, deps, g, vouchers, recorder, staff, told, done, fail, spent: () => db.lesson_sessions.reduce((n, s) => n + s.games, 0), st: (id) => db.slot_bookings.find((b) => b.id === id).status };
}

module.exports = { world, kst, T, S };
