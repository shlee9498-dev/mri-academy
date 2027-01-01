// node --test scripts/owner-periods.test.cjs — 원장이 보는 이용 기간(계약 §9.91.8)
//   진짜 라우트를 가짜 DB 위에 띄운다. 픽스처 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { mountOwnerPeriods, checkPaidOn, checkEndsOn, NO_TEST } = require("../owner-periods.cjs");

let db, who, down;
const now = Date.parse("2027-02-01T03:00:00Z");
const at = (d) => `${d}T03:00:00Z`;
const enr = (id, student_id, day, games_total = 10) => ({ id, student_id, trainer_id: 4, games_total, created_at: at(day), status: "active" });
const fresh = () => ({
  students: [{ id: 1, name: "가", carry_games: 0 }, { id: 2, name: "나", carry_games: 0 }, { id: 3, name: "다", carry_games: 0 }, { id: 4, name: "라", carry_games: 3 }],
  staff: [{ id: 4, name: "원장" }],
  lesson_enrollments: [enr(10, 1, "2026-12-01"), enr(11, 1, "2027-01-10"), enr(12, 2, "2027-01-11"), enr(13, 3, "2027-01-12"), enr(14, 4, "2027-01-13")],
  payments: [{ lesson_enrollment_id: 11, paid_at: "2027-01-10", voided_at: null }, { lesson_enrollment_id: 13, paid_at: "2027-01-12", voided_at: null },
             { lesson_enrollment_id: 14, paid_at: "2027-01-13", voided_at: null }],
  consults: [], intake_applications: [],
  lesson_sessions: [{ id: 30, student_id: 1, trainer_id: 4, played_at: "2027-01-20", games: 6, created_by: "trainer:4" },
                    { id: 31, student_id: 1, trainer_id: 4, played_at: "2027-01-21", games: 6, created_by: "trainer:4" },
                    { id: 32, student_id: 1, trainer_id: 4, played_at: "2027-01-22", games: 6, created_by: "trainer:4" },
                    { id: 33, student_id: 1, trainer_id: 4, played_at: "2027-01-22", games: -6, created_by: "void:32" }],
  admin_audit: [30, 31, 32].map((id, i) => ({ id: i + 1, action: "group.session", target: `lesson_sessions:${id}`, detail: { matches: 6, unknown_length: true } }))
    .concat({ id: 4, action: "group.session", target: "lesson_sessions:31", detail: { matches: 6, minutes: 120 } }),   // 31 은 길이를 고쳤다
});
// 거르는 조건만 흉내 낸다 — 모르는 조건은 멈춘다(실제와 다른 줄이 조용히 섞이지 않게)
async function sbSelect(table, query) {
  if (down) throw Object.assign(new Error("db"), { status: 500 });
  let rows = db[table]; if (!rows) return [];
  for (const [k, v] of new URLSearchParams(query)) {
    if (["select", "limit"].includes(k)) continue;
    if (k === "order") { const [c, d] = v.split("."); rows = [...rows].sort((a, b) => (d === "desc" ? b[c] - a[c] : a[c] - b[c])); continue; }
    const get = (r) => (k === "detail->>unknown_length" ? (r.detail?.unknown_length == null ? null : String(r.detail.unknown_length)) : r[k]);
    if (v === "is.null") rows = rows.filter((r) => get(r) == null);
    else if (v === "not.is.null") rows = rows.filter((r) => get(r) != null);
    else if (v.startsWith("eq.")) rows = rows.filter((r) => String(get(r)) === v.slice(3));
    else if (v.startsWith("gte.")) rows = rows.filter((r) => Date.parse(get(r)) >= Date.parse(v.slice(4)));
    else if (v.startsWith("in.(")) { const set = v.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, "")); rows = rows.filter((r) => set.includes(String(get(r)))); }
    else throw new Error(`fake: ${k}=${v}`);
  }
  return rows.map((r) => ({ ...r }));
}
const app = express();
app.use(express.json());
mountOwnerPeriods(app, { sbSelect, now: () => now, limit: () => (_q, _s, next) => next(), reqOwner: () => who,
  sbInsert: async (t, row) => { assert.equal(t, "admin_audit", "감사 줄 말고는 쓰지 않는다"); db[t].push({ id: db[t].length + 1, ...row }); } });
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}/api/owner/lesson-periods`; });
test.after(() => server.close());
test.beforeEach(() => { db = fresh(); who = { id: "o1", name: "원장" }; down = false; });
const get = async () => { const r = await fetch(base); return { status: r.status, json: await r.json() }; };
const post = async (body) => { const r = await fetch(base, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
const pack = (j, id) => j.packs.find((p) => p.enrollmentId === id);

test("원장만 — 로그인 없음 401 · 트레이너 403 · 읽기와 쓰기 둘 다", async () => {
  for (const [w, code] of [[null, 401], [false, 403]]) {
    who = w;
    assert.equal((await get()).status, code);
    assert.equal((await post({ enrollmentId: 11, field: "paidOn", date: "2027-01-10" })).status, code);
  }
  assert.equal(db.admin_audit.length, 4);
});

test("목록 — 1월 9일부터 등록된 것만 · 결제일을 모르는 것은 전에 산 것으로 치고 드러낸다", async () => {
  const { json } = await get();
  assert.deepEqual(json.packs.map((p) => p.enrollmentId), [14, 13, 12, 11]);
  assert.deepEqual([pack(json, 11).paidOn, pack(json, 11).endsOn, pack(json, 11).newRule], ["2027-01-10", "2027-07-10", true]);
  assert.deepEqual([pack(json, 12).paidOn, pack(json, 12).paidFrom, pack(json, 12).endsOn, pack(json, 12).newRule], [null, "unknown", null, false]);
});

test("레벨 테스트 표시 — 처음 산 분에게만 · 기록이 있으면 안 붙는다 · 「처음」이라고 단정하지 않는다", async () => {
  let { json } = await get();
  assert.equal(pack(json, 13).check, NO_TEST);
  assert.ok(!/처음/.test(NO_TEST));
  assert.equal(pack(json, 11).check, undefined, "전에 산 것이 있다");
  assert.equal(pack(json, 14).check, undefined, "이월 판수가 있다");
  db.consults = [{ id: 1, student_id: 3, kind: "consult", status: "pending" }];
  assert.equal(pack((await get()).json, 13).check, NO_TEST, "아직 안 한 상담은 기록이 아니다");
  db.consults[0].status = "done";
  assert.equal(pack((await get()).json, 13).check, undefined);
  db.consults = []; db.intake_applications = [{ id: 1, student_id: 3, tested_at: at("2027-01-11") }];
  assert.equal(pack((await get()).json, 13).check, undefined);
  db.intake_applications = []; db.courses = [{ id: 1, student_id: 3 }];
  assert.equal(pack((await get()).json, 13).check, undefined, "직강");
  db.courses = []; db.payments.push({ student_id: 3, kind: "etc", voided_at: null });
  assert.equal(pack((await get()).json, 13).check, undefined, "배린이반 · 주말 자유반 결제");
  db.payments.at(-1).voided_at = at("2027-01-12");
  assert.equal(pack((await get()).json, 13).check, NO_TEST, "무효로 한 결제는 기록이 아니다");
});

test("길이 없이 적힌 그룹 수업 — 고친 것과 취소한 것은 빠진다", async () => {
  const { json } = await get();
  assert.deepEqual(json.lengthless.map((l) => [l.lessonId, l.points, l.gamesPlayed]), [[30, 6, 6]]);
});

test("결제일을 바로잡으면 기간이 다시 정해진다 · 같은 값을 또 보내면 줄이 늘지 않는다", async () => {
  const r = await post({ enrollmentId: 12, field: "paidOn", date: "2027-01-31" });
  assert.deepEqual([r.status, r.json.changed, r.json.endsOn, r.json.paidFrom], [200, true, "2027-07-31", "owner"]);
  const n = db.admin_audit.length;
  assert.deepEqual([db.admin_audit[n - 1].action, db.admin_audit[n - 1].target, db.admin_audit[n - 1].detail.before], ["voucher.paid_on", "lesson_enrollments:12", null]);
  assert.equal((await post({ enrollmentId: 12, field: "paidOn", date: "2027-01-31" })).json.changed, false);
  assert.equal(db.admin_audit.length, n);
  const old = await post({ enrollmentId: 12, field: "paidOn", date: "2027-01-08" });
  assert.deepEqual([old.json.newRule, old.json.endsOn], [false, null], "1월 8일 결제는 전에 산 것");
});

test("끝나는 날은 미루기만 · 결제일을 뒤로 고쳐도 6개월보다 짧아지지 않는다", async () => {
  assert.equal((await post({ enrollmentId: 11, field: "endsOn", date: "2027-07-09" })).json.error, "before_period");
  const r = await post({ enrollmentId: 11, field: "endsOn", date: "2027-07-20" });
  assert.deepEqual([r.json.endsOn, r.json.extended], ["2027-07-20", true]);
  const later = await post({ enrollmentId: 11, field: "paidOn", date: "2027-01-31" });
  assert.deepEqual([later.json.endsOn, later.json.extended], ["2027-07-31", false]);
  assert.equal((await post({ enrollmentId: 12, field: "endsOn", date: "2027-12-01" })).status, 409, "결제일을 모르면 먼저 결제일");
});

test("못 받는 값 — 없는 날 · 앞날 · 기간이 없는 수강권의 끝나는 날 · 없는 번호 · DB 가 멈춤", async () => {
  assert.equal(checkPaidOn("2027-02-30", "2027-03-01"), "invalid_date");
  assert.equal(checkPaidOn("2027-03-02", "2027-03-01"), "future_date");
  assert.equal(checkPaidOn("2025-03-02", "2027-03-01"), "too_old");
  assert.equal(checkEndsOn("2030-01-01", { paidOn: "2027-01-10" }), "too_far");
  assert.equal((await post({ enrollmentId: 10, field: "endsOn", date: "2027-08-10" })).status, 409);
  assert.equal((await post({ enrollmentId: 99, field: "paidOn", date: "2027-01-10" })).status, 404);
  for (const b of [{}, { enrollmentId: "11", field: "paidOn", date: "2027-01-10" }, { enrollmentId: 11, field: "games", date: "2027-01-10" }]) assert.equal((await post(b)).status, 400);
  assert.equal(db.admin_audit.length, 4);
  down = true;
  assert.equal((await get()).status, 503);
  assert.equal((await post({ enrollmentId: 11, field: "paidOn", date: "2027-01-10" })).status, 503);
});

test("1월 8일까지 등록됐어도 결제한 날을 고치면 그 날을 따른다 — 직전 한 달 것은 따로 보이고, 더 오래된 것도 고친 뒤에는 보인다", async () => {
  db.lesson_enrollments.push(enr(15, 2, "2027-01-08"));
  let j = (await get()).json;
  assert.deepEqual([pack(j, 15).early, pack(j, 15).newRule, pack(j, 10)], [true, false, undefined]);
  const r = await post({ enrollmentId: 15, field: "paidOn", date: "2027-01-10" });
  assert.deepEqual([r.status, r.json.newRule, r.json.endsOn], [200, true, "2027-07-10"]);
  assert.equal((await post({ enrollmentId: 10, field: "paidOn", date: "2027-01-09" })).status, 200);
  j = (await get()).json;
  assert.deepEqual([pack(j, 10).endsOn, pack(j, 15).endsOn, pack(j, 15).paidFrom], ["2027-07-09", "2027-07-10", "owner"]);
});
