// node --test scripts/group-lessons-routes.test.cjs — 그룹 레슨 완료 · 미리보기 · 직접 적기 · 고치기의 앱 계약(§9.91.5 · §9.91.6)
//   진짜 라우트를 가짜 DB(group-world.cjs) 위에 띄운다. 날짜는 오늘 기준이다(기록하기는 7일 전까지만 받는다). 값은 전부 가짜다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
Object.assign(process.env, { SUPABASE_URL: "http://fake.test", SUPABASE_SERVICE_ROLE_KEY: "fake-key", SESSION_SECRET: "test-session-secret", RAILWAY_PORTAL_SHARED_SECRET: "test-portal-secret" });
const { world, T, S } = require("./group-world.cjs");
const createLessonRecorder = require("../lesson-record.cjs");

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
  const deps = { ...w.deps, sbSelect, sbPatch, sbUpsert: async (_t, r) => r, sbDelete: async () => { throw new Error("삭제 금지"); }, limit: () => (_q, _s, n) => n(), getUser: () => null, discordDM: async () => true };
  const app = express(); app.use(express.json());
  const portal = require("../student-portal.cjs")(app, deps), trainer = require("../trainer-portal.cjs")(app, { ...deps, portal });
  require("../booking-api.cjs")(app, { ...deps, portal, trainer, recorder: w.recorder });
  require("../trainer-lessons.cjs")(app, { ...deps, portal, trainer, recorder: createLessonRecorder({ ...deps }) });
  require("../trainer-automation.cjs").mountTrainerAutomation(app, { ...deps, portal, trainer });
  const server = app.listen(0); open.push(server);
  await new Promise((r) => server.once("listening", r)); await new Promise((r) => setTimeout(r, 30));
  const call = async (staffId, path, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/trainer-portal${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json",
      "x-portal-secret": "test-portal-secret", "x-portal-session": portal.issueSession({ provider: "discord", pid: `p${staffId}`, sub: staffId, scope: "trainer" }, 3600) } });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return { ...w, call, B: (id) => portal.opaqueId("booking", id), ST: (id) => portal.opaqueId("student", id), SE: (id) => portal.opaqueId("session", id) };
}
test.after(() => { for (const s of open) s.close(); });
const PAIR = { slots: [{ id: 1, slot_start: at(14), duration_min: 120 }, { id: 2, slot_start: at(16), duration_min: 120 }], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }] };
const OLD = [{ size: 2, paid: "2026-12-01" }];                    // 전에 산 P 2 — 새 P 는 결제일을 원장이 바로잡은 줄로 흉내 낸다
const withNew = (w, size) => { w.db.lesson_enrollments.push({ id: 190, student_id: S, trainer_id: w.db.trainer_slots[0]?.trainer_id || T, games_total: size, bonus_games: 0, status: "active", started_on: DAY, created_at: "2027-01-09T03:00:00Z" });
  w.db.admin_audit.push({ id: 1, action: "voucher.paid_on", target: "lesson_enrollments:190", detail: { date: "2027-01-09" } }); };

test("칸 목록 — 새 서버 표시 · 붙은 두 칸은 같은 linkKey", async () => {
  const w = await up({ ...PAIR, enroll: OLD });
  const r = await w.call(T, "/slots");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.groupRule, { lengths: [120, 180, 240] });
  assert.equal(typeof r.json.slots[0].linkKey, "string");
  assert.equal(r.json.slots[0].linkKey, r.json.slots[1].linkKey);
});

test("미리보기 → 완료 — 4시간 두 칸을 한 번에 · 예전 2P + 새 P · 3판 = 3P · games 는 빠진 P 그대로", async () => {
  const w = await up({ ...PAIR, enroll: OLD }); withNew(w, 10);
  const p = await w.call(T, `/bookings/${w.B(21)}/complete/preview`, "POST", { games: 3, pair: true });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.deepEqual([p.json.durationMin, p.json.games, p.json.gamesPlayed, p.json.pair.bookingId, p.json.needsGames], [240, 3, 3, w.B(22), false]);
  assert.deepEqual(p.json.rows.map((r) => [r.student.displayName, r.points, r.pointsEarlier, r.pointsNew, r.remainingAfter]), [["학생10", 3, 2, 1, 9]]);
  assert.equal(w.spent(), 0);
  const c = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3, pair: true, previewKey: p.json.previewKey, requestKey: "req-12345678" });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.deepEqual([c.json.outcome, c.json.games, c.json.points, c.json.gamesPlayed, c.json.pairClosed, c.json.remainingAfter, w.st(22)], ["recorded", 3, 3, 3, true, 9, "done"]);
  const again = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3, pair: true, requestKey: "req-12345678" });
  assert.deepEqual([again.status, again.json.repeated, again.json.points, w.spent()], [200, true, 3, 3]);
});

test("옛 앱 — 칸마다 { games } 만 보내도 받는다 · 판수가 없으면 400 games_required · 모르는 칸은 400", async () => {
  const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }] });
  assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", {})).json.error.code, "games_required");
  const a = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 4 });
  const b = await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 9 });
  assert.deepEqual([a.json.games, a.json.outcome, b.json.games, w.spent()], [4, "recorded", 6, 10]);
  assert.equal((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 9 })).json.error.code, "already_recorded");
  assert.equal((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 9, requestKey: "x" })).status, 400);
});

test("원장이 다른 트레이너의 끝난 수업을 닫는다 — 그 트레이너 기록 · 음수는 한 번 더 · 누가 눌렀는지 · 다른 트레이너는 403", async () => {
  const w = await up({ ...PAIR, enroll: [{ size: 2, paid: "2026-12-01" }], trainer: 2 });
  assert.equal((await w.call(5, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 })).status, 403);
  assert.equal((await w.call(5, `/bookings/${w.B(21)}/complete/preview`, "POST", { games: 3 })).status, 403);
  const no = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3, pair: true });
  assert.deepEqual([no.status, no.json.error.code, no.json.error.remainingAfter, w.spent(), w.st(21)], [409, "negative_confirm", -1, 0, "booked"]);
  const ok = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3, pair: true, negativeOk: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(w.db.lesson_sessions.map((s) => [s.trainer_id, s.games]), [[2, 3]]);
  const log = w.db.admin_audit.filter((a) => a.action === "booking.complete_for");
  assert.deepEqual([log.length, log[0].actor_id, log[0].detail.trainer_id], [1, `staff:${T}`, 2]);
});

test("예약 없이 적기 — 미리보기와 같은 값 · 여러 명이면 사람마다 · 같은 날 또 적으면 묻는다 · 목록에 판수와 빠진 P", async () => {
  const w = await up({ enroll: [{ size: 30, paid: "2026-12-01" }, { size: 30, paid: "2026-12-01", student: 11 }] });
  const body = { kind: "group", studentIds: [w.ST(S), w.ST(11)], playedAt: DAY, durationMin: 180, games: 12 };
  const p = await w.call(T, "/lessons/preview", "POST", body);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.deepEqual(p.json.rows.map((r) => [r.points, r.maxPoints, r.recordedToday]), [[8, 8, false], [8, 8, false]]);
  const r = await w.call(T, "/lessons", "POST", { ...body, previewKey: p.json.previewKey, requestKey: "lesson-000001" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.recorded.map((x) => [x.games, x.points, x.gamesPlayed, x.durationMin]), [[8, 8, 12, 180], [8, 8, 12, 180]]);
  assert.equal((await w.call(T, "/lessons", "POST", { ...body, requestKey: "lesson-000001" })).json.repeated, true);
  assert.equal((await w.call(T, "/lessons", "POST", body)).json.error.code, "already_recorded_today");
  assert.equal(w.spent(), 16);
  const [row] = (await w.call(T, `/students/${w.ST(S)}/lessons`)).json.lessons;
  assert.deepEqual([row.kind, row.games, row.points, row.gamesPlayed, row.durationMin], ["group", 8, 8, 12, 180]);
  // 고치기 — 판수를 6 으로 바꾸면 그때 규칙으로 6P · 판수와 길이가 새 줄에 이어진다
  const fix = await w.call(T, `/lessons/${row.sessionId}/correct`, "POST", { games: 6, reason: "판수 틀림" });
  assert.equal(fix.status, 200, JSON.stringify(fix.json));
  assert.deepEqual([fix.json.recorded.games, fix.json.recorded.gamesPlayed, fix.json.recorded.durationMin, w.spent()], [6, 6, 180, 14]);
});

// ── 검토 보고서(2026-12-30)의 번호대로 ──
const talk = (a, b) => [`d${T}`, `s${S}`].map((id, i) => ({ id: i + 1, channel_id: "v", discord_id: id, joined_at: at(a), left_at: at(b) }));
test("1 음성 초안 — 그룹은 목록에 없고 「맞음」 · 「고치기」 도 받지 않는다 · 개인 레슨은 그대로", async () => {
  const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }], spans: talk(14, 18) });
  assert.deepEqual((await w.call(T, `/trainer/voice-drafts?date=${DAY}`)).json, []);
  for (const [path, body] of [["accept", undefined], ["fix", { games: 6 }]]) {
    const r = await w.call(T, `/trainer/voice-drafts/${w.B(21)}/${path}`, "POST", body);
    assert.deepEqual([r.status, r.json.error], [409, { code: "use_complete", message: "수업 완료에서 판수를 적어 주세요" }]);
  }
  assert.deepEqual([w.spent(), w.st(21), w.db.admin_audit.length], [0, "booked", 0]);
  const p = await up({ slots: [{ ...PAIR.slots[0], duration_min: 60, lesson_type: "personal" }], bookings: [PAIR.bookings[0]], enroll: [{ size: 30, paid: "2026-12-01" }], spans: talk(14, 15) });
  assert.equal((await p.call(T, `/trainer/voice-drafts?date=${DAY}`)).json.length, 1);
  assert.equal((await p.call(T, `/trainer/voice-drafts/${p.B(21)}/accept`, "POST")).status, 200);
  assert.equal(p.spent(), 5);
});
test("2 고치기 라우트 — 3판 + 9판에서 9 → 8 은 합 10 · 3 → 5 도 합 10 · 9 → 1 은 합 4 · 나머지가 0 이면 한 줄로 합친다", async () => {
  const live = (w) => { const gone = new Set(w.db.lesson_sessions.filter((r) => String(r.created_by).startsWith("void:")).map((r) => Number(r.created_by.split(":")[1]))); return w.db.lesson_sessions.filter((r) => r.games > 0 && !gone.has(r.id)); };
  for (const [which, to, sum, n] of [[1, 8, 10, 2], [0, 5, 10, 2], [1, 1, 4, 2]]) {
    const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }] });
    await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 }); await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 9 });
    const r = await w.call(T, `/lessons/${w.SE(live(w)[which].id)}/correct`, "POST", { games: to, reason: "가짜 까닭" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([w.spent(), live(w).length], [sum, n]);
  }
  // 첫 칸 9판(최대 5) + 둘째 칸 1판(5) → 둘째를 먼저 줄이면 9+1=10판이라 5 그대로 · 첫 칸을 1판으로 고치면 합 2판인데 둘째가 5 를 썼다 → 한 줄로 합친다
  const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }] });
  await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 9 }); await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 1 });
  assert.equal(w.spent(), 10);
  const r = await w.call(T, `/lessons/${w.SE(live(w)[0].id)}/correct`, "POST", { games: 1, reason: "가짜 까닭" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([w.spent(), live(w).length, r.json.recorded.points], [5, 1, 5]);
});
test("9 그룹이 먼저 끝난 날의 개인 레슨 완료 — 개인 회차도 따로 빠진다", async () => {
  const w = await up({ slots: [{ ...PAIR.slots[0] }, { id: 2, slot_start: at(18), duration_min: 60, lesson_type: "personal" }], bookings: [PAIR.bookings[0], { id: 22, slot_id: 2, games_held: 5 }], enroll: [{ size: 30, paid: "2026-12-01" }] });
  assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 })).status, 200);
  const r = await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 5 });
  assert.deepEqual([r.status, r.json.outcome, w.spent(), w.st(22)], [200, "recorded", 8, "done"]);
});
test("9 예약 없이 개인으로 적으면 같은 날 그룹 예약은 열어 둔다", async () => {
  const w = await up({ slots: [{ ...PAIR.slots[1] }], bookings: [PAIR.bookings[1]], enroll: [{ size: 30, paid: "2026-12-01" }] });
  const r = await w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "personal", games: 5, playedAt: DAY });
  assert.deepEqual([r.status, w.st(22), w.spent()], [200, "booked", 5], JSON.stringify(r.json));
  assert.equal((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 3 })).status, 200);
  assert.equal(w.spent(), 8);
});
