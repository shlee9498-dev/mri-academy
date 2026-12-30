// node --test scripts/student-periods.test.cjs — 수강생 앱의 이용 기간 · 진행한 판수(계약 §9.91.4)
//   진짜 라우트를 가짜 DB 위에 띄운다. 픽스처 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
process.env.SESSION_SECRET = "test-session-secret";
process.env.RAILWAY_PORTAL_SHARED_SECRET = "test-portal-secret";

let now = Date.parse("2027-02-01T03:00:00Z"), broken = false, db;
const at = (d) => `${d}T03:00:00Z`;
const fresh = () => ({
  students: [{ id: 7, name: "가나다", trainer_id: 4, carry_games: 0, pubg_name: "nick", discord_id: "stu-d" }],
  staff: [{ id: 4, name: "원장", role: "owner", active: true }],
  // 전에 산 10P · 1월 10일에 산 10P(7월 10일까지)
  lesson_enrollments: [{ id: 1, trainer_id: 4, games_total: 10, created_at: at("2026-12-01"), started_on: "2026-12-01", status: "active" },
                       { id: 2, trainer_id: 4, games_total: 10, created_at: at("2027-01-10"), started_on: "2027-01-10", status: "active" }],
  payments: [{ lesson_enrollment_id: 2, paid_at: "2027-01-10", voided_at: null }],
  lesson_sessions: [{ id: 31, played_at: "2027-01-15", games: 5, trainer_id: 4, created_at: at("2027-01-15"), created_by: "trainer:4", memo: null },
                    { id: 32, played_at: "2026-12-10", games: 3, trainer_id: 4, created_at: at("2026-12-10"), created_by: "trainer:4", memo: null }],
  admin_audit: [{ id: 1, action: "group.session", target: "lesson_sessions:31", detail: { matches: 9, games: 5, rule: "per_match" } }],
});
const remaining = () => db.lesson_enrollments.reduce((n, e) => n + e.games_total, 0) - db.lesson_sessions.reduce((n, s) => n + s.games, 0);
const deps = {
  now: () => now,
  sbSelect: async (t, q) => {
    if (t === "payments" && broken) throw Object.assign(new Error("db"), { status: 500 });
    const rows = db[t] || [];
    if (t !== "admin_audit") return rows.map((r) => ({ ...r }));
    return rows.filter((r) => decodeURIComponent(q).includes(`"${r.target}"`) && q.includes(r.action)).map((r) => ({ ...r }));
  },
  sbInsert: async () => { throw new Error("쓰면 안 된다"); },
  sbPatch: async () => [],
  sbRpc: async (fn) => (fn === "portal_remaining_by_trainer" ? (remaining() ? [{ trainerId: 4, remaining: remaining() }] : []) : null),
  limit: () => (_q, _s, next) => next(),
};
const app = express();
app.use(express.json());
const portal = require("../student-portal.cjs")(app, deps);
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api/student-portal`; });
test.after(() => server.close());
const get = async (path) => {
  const session = portal.issueSession({ provider: "discord", pid: "stu-d", sub: 7, scope: "student" }, 3600);
  const r = await fetch(base + path, { headers: { "x-portal-secret": "test-portal-secret", "x-portal-session": session } });
  return { status: r.status, json: await r.json() };
};

test("GET /summary — 쓰는 순서대로 기간 없는 P 먼저 · 기준일은 서버 값", async () => {
  db = fresh(); now = Date.parse("2027-02-01T03:00:00Z");
  const { status, json } = await get("/summary");
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.lesson.newRulesFrom, "2027-01-09");
  assert.deepEqual(json.lesson.periods, [{ remaining: 2, endsOn: null, ended: false }, { remaining: 10, endsOn: "2027-07-10", ended: false }]);
  assert.deepEqual([json.lesson.remainingGames, json.remainingByTrainer[0].remaining, json.lesson.byTrainer[0].remainingGames], [12, 12, 12]);
  assert.equal("endedGames" in json.lesson.byTrainer[0], false);
});

test("GET /summary — 마지막 날까지는 쓸 수 있고 다음 날부터 남은 P 에서 빠진다 · 지우지는 않는다", async () => {
  db = fresh();
  now = Date.parse("2027-07-10T14:59:00Z");                                 // 7월 10일 23:59 KST
  assert.equal((await get("/summary")).json.lesson.remainingGames, 12);
  now = Date.parse("2027-07-10T15:01:00Z");                                 // 7월 11일 00:01 KST
  const { json } = await get("/summary");
  assert.deepEqual(json.lesson.periods, [{ remaining: 2, endsOn: null, ended: false }, { remaining: 10, endsOn: "2027-07-10", ended: true }]);
  assert.deepEqual([json.lesson.remainingGames, json.lesson.status, json.remainingByTrainer[0].remaining], [2, "ok", 2]);
  assert.deepEqual([json.lesson.byTrainer[0].remainingGames, json.lesson.byTrainer[0].endedGames, json.lesson.registeredGames], [2, 10, 20]);
  // 원장이 끝나는 날을 미루면 다시 쓸 수 있다
  db.admin_audit.push({ id: 2, action: "voucher.ends_on", target: "lesson_enrollments:2", detail: { date: "2027-08-31" } });
  const later = (await get("/summary")).json.lesson;
  assert.deepEqual([later.remainingGames, later.periods[1]], [12, { remaining: 10, endsOn: "2027-08-31", ended: false }]);
});

test("GET /summary — 다 끝났으면 0 · 트레이너 줄도 빠진다 · 기간을 못 읽으면 종전 숫자 그대로 periods 만 없다", async () => {
  db = fresh(); db.lesson_sessions.push({ id: 33, played_at: "2027-02-02", games: 2, trainer_id: 4, created_at: at("2027-02-02"), created_by: "trainer:4", memo: null });
  now = Date.parse("2027-08-01T03:00:00Z");
  let { json } = await get("/summary");
  assert.deepEqual([json.lesson.remainingGames, json.lesson.status, json.remainingByTrainer], [0, "exhausted", []]);
  broken = true;
  try { json = (await get("/summary")).json; } finally { broken = false; }
  assert.deepEqual([json.lesson.remainingGames, "periods" in json.lesson, json.remainingByTrainer[0].remaining], [10, false, 10]);
});

test("GET /sessions — games 는 빠진 P · gamesPlayed 는 트레이너가 적은 판수 · 모르는 줄에는 키가 없다", async () => {
  db = fresh();
  const { json } = await get("/sessions");
  assert.deepEqual(json.sessions.map((s) => [s.playedAt, s.games, s.gamesPlayed]), [["2027-01-15", 5, 9], ["2026-12-10", 3, undefined]]);
  assert.equal("gamesPlayed" in json.sessions[1], false);
});
