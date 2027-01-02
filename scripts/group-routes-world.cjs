// 진짜 라우트를 가짜 DB(group-world.cjs) 위에 띄운다 — group-lessons-routes.test · group-mix.test 가 같이 쓴다. 값은 전부 가짜다.
"use strict";
const express = require("express");
Object.assign(process.env, { SUPABASE_URL: "http://fake.test", SUPABASE_SERVICE_ROLE_KEY: "fake-key", SESSION_SECRET: "test-session-secret", RAILWAY_PORTAL_SHARED_SECRET: "test-portal-secret" });
const { world, T, S } = require("./group-world.cjs");
const { wired } = require("./server-wiring.cjs");

const DAY = new Date(Date.now() + 9 * 3600_000 - 86400_000).toISOString().slice(0, 10);          // 어제(KST) — 끝난 수업
const at = (h) => new Date(Date.parse(`${DAY}T${String(h).padStart(2, "0")}:00:00+09:00`)).toISOString();
const open = [];
async function up(o) {
  const w = world({ now: new Date().toISOString(), ...o });
  w.db.staff = [[2, "트레이너A", "trainer"], [T, "원장", "owner"], [5, "트레이너B", "trainer"]].map(([id, name, role]) => ({ id, name, role, active: true, discord_id: `d${id}`, contact_phone: "000", contact_consent_at: null }));
  w.db.students = [S, 11].map((id) => ({ id, name: `학생${id}`, status: "active", trainer_id: o.trainer || T, carry_games: 0, pubg_name: null, discord_nick: null, discord_id: `s${id}`, merged_into: null, level: null, note: null, created_at: "2026-01-01T00:00:00Z" }));
  for (const s of w.db.trainer_slots) Object.assign(s, { capacity: 4, status: "open", course_level: null, trainer_id: o.trainer || T });
  for (const b of w.db.slot_bookings) Object.assign(b, { booked_at: at(1), course_id: null });
  for (const e of w.db.lesson_enrollments) e.trainer_id = o.trainer || T;
  w.db.period_locks = [];
  w.db.lesson_voice_spans = o.spans || [];
  // 음성 초안은 조건이 다른 PATCH 를 쓴다 — eq · in 만 넓게 흉내 낸다
  const sbPatch = async (t, q, p) => { const f = q.split("&").map((x) => { const i = x.indexOf("="); return [x.slice(0, i), x.slice(i + 1)]; }); const hit = w.db[t].filter((r) => f.every(([k, v]) => (v.startsWith("eq.") ? String(r[k]) === v.slice(3) : v.startsWith("in.(") ? v.slice(4, -1).split(",").includes(String(r[k])) : v === "is.null" ? r[k] == null : false)));
    for (const r of hit) Object.assign(r, p); return hit; };
  const sbSelect = async (t, q) => (t === "lesson_voice_spans" ? w.db.lesson_voice_spans : w.deps.sbSelect(t, q.replace("&status=neq.cancelled", "")));
  let bookSeq = 800;
  const sbRpc = async (fn, a) => {
    if (fn === "book_slot" || fn === "book_slot_trainer") {
      const s = w.db.trainer_slots.find((x) => x.id === a.p_slot_id);
      if (!s || s.status === "cancelled") return { error: "slot_not_found" };
      const taken = w.db.slot_bookings.filter((b) => b.slot_id === s.id && b.status === "booked");
      if (taken.some((b) => b.student_id === a.p_student_id)) return { error: "slot_taken" };
      if (taken.length >= Number(s.capacity || 1)) return { error: "slot_full" };
      const id = ++bookSeq;
      w.db.slot_bookings.push({ id, slot_id: s.id, student_id: a.p_student_id, status: "booked", games_held: 0, span_head_id: null, duration_min: a.p_duration_min ?? null, booked_at: new Date().toISOString(), course_id: null });
      return { bookingId: id, gamesHeld: 0 };
    }
    return w.deps.sbRpc(fn, a);
  };
  const deps = { ...w.deps, sbSelect, sbPatch, sbRpc, onGroupUnclear: (x) => { w.told.push(x); return true; }, onGamesChanged: () => {}, sbUpsert: async (_t, r) => r, sbDelete: async () => { throw new Error("삭제 금지"); }, limit: () => (_q, _s, n) => n(), getUser: () => null, discordDM: async () => true };
  const app = express(); app.use(express.json());
  const portal = require("../student-portal.cjs")(app, deps), trainer = require("../trainer-portal.cjs")(app, { ...deps, portal });
  // 운영(server.js)이 넘기는 것만 넘긴다 — 거기서 빠지면 여기서도 빠져 시험이 멈춘다
  const recorder = require("../lesson-record.cjs")(wired("lesson-record.cjs", { ...deps, onFound: (x) => w.told.push({ ...x, found: true }) }));
  const all = { ...deps, portal, trainer, recorder };
  require("../booking-api.cjs")(app, wired("booking-api.cjs", all));
  require("../trainer-lessons.cjs")(app, wired("trainer-lessons.cjs", all));
  require("../trainer-automation.cjs").mountTrainerAutomation(app, wired("trainer-automation.cjs", all));
  const server = app.listen(0); open.push(server);
  await new Promise((r) => server.once("listening", r)); await new Promise((r) => setTimeout(r, o.wait ?? 30));
  const call = async (staffId, path, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/trainer-portal${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json",
      "x-portal-secret": "test-portal-secret", "x-portal-session": portal.issueSession({ provider: "discord", pid: `p${staffId}`, sub: staffId, scope: "trainer" }, 3600) } });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const callStudent = async (studentId, path, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/student-portal${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json",
      "x-portal-secret": "test-portal-secret", "x-portal-session": portal.issueSession({ provider: "discord", pid: `s${studentId}`, sub: studentId, scope: "student" }, 3600) } });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { ...w, call, callStudent, B: (id) => portal.opaqueId("booking", id), SL: (id) => portal.opaqueId("slot", id), ST: (id) => portal.opaqueId("student", id), SE: (id) => portal.opaqueId("session", id) };
}
const PAIR = { slots: [{ id: 1, slot_start: at(14), duration_min: 120 }, { id: 2, slot_start: at(16), duration_min: 120 }], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }] };
const closeAll = () => { for (const s of open.splice(0)) s.close(); };
module.exports = { up, closeAll, at, DAY, PAIR, T, S };
