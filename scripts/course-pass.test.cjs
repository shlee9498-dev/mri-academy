// node --test scripts/course-pass.test.cjs — 직강 시간권의 셈: 회차와 분, 고를 시간, 환불 미리 보기 · 전부 가짜 자료
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const CP = require("../course-pass.cjs");
const { mountPassRefund } = require("../pass-refund.cjs");
const { remainDigest } = require("../morning-digest.cjs");

const TERM = { origin: "pass", newRule: true, hours: 24, paidOn: "2027-01-09", paidWon: 290000, offAir: false, endsOn: "2027-07-09", fromGames: null, deductedUnits: 0 };

test("회차와 분 — 시간이 딱 떨어진다 · 빈 값은 빈 값", () => {
  assert.deepEqual([1, 0.33, 0.67, 2.67, 8, 16, 0.6, -0.33, 0].map(CP.minutesOf), [180, 60, 120, 480, 1440, 2880, 108, -60, 0]);
  assert.deepEqual([null, undefined, "", "x"].map(CP.minutesOf), [null, null, null, null]);
  assert.deepEqual([60, 480, 90, 0, 540, "60"].map(CP.minutesOk), [true, true, false, false, false, false]);
});

test("출석 때 고를 시간 — 연 길이와 남은 시간 가운데 작은 쪽 · 1시간 단위 · 개인레슨과 전에 산 회차에는 없다", () => {
  const h = (left, dur, cap = 4, term = TERM) => CP.hourlyOf(term, left, { durationMin: dur, capacity: cap });
  assert.deepEqual(h(8, 180), { defaultMinutes: 180, maxMinutes: 180 });
  assert.deepEqual(h(8, 360), { defaultMinutes: 180, maxMinutes: 360 });
  assert.deepEqual(h(0.67, 180), { defaultMinutes: 120, maxMinutes: 120 });
  assert.deepEqual(h(0.4, 180), { defaultMinutes: 60, maxMinutes: 60 }, "자투리만 남아도 1시간은 고를 수 있다");
  assert.deepEqual(h(8, 90), { defaultMinutes: 60, maxMinutes: 60 });
  assert.deepEqual([h(8, 180, 1), h(8, 180, 4, null), h(8, 0)], [null, null, null]);
});

test("환불 — 7일 안은 안 쓴 시간 전부 · 7일은 결제한 다음 날부터 센다 · 지나면 10% · 6개월 뒤 0원 · 우리가 그만두면 10% 안 뺀다", () => {
  const r = (on, hours, o = {}) => CP.refundPreview({ term: { ...TERM, ...o }, usedMinutes: hours * 60, on, byUs: o.byUs });
  assert.deepEqual([r("2027-01-09", 0).refundWon, r("2027-01-16", 0).refundWon, r("2027-01-17", 0).refundWon], [290000, 290000, 261000]);
  assert.deepEqual([r("2027-01-16", 6).refundWon, r("2027-01-17", 6).refundWon], [217500, 188500]);
  const late = r("2027-02-01", 6);
  assert.deepEqual([late.usedWon, late.feeWon, late.paidWon - late.usedWon - late.feeWon], [72500, 29000, late.refundWon]);
  assert.equal(r("2027-02-01", 23).refundWon, 0, "0원보다 작아지지 않는다");
  assert.deepEqual([r("2027-07-09", 6).refundWon, r("2027-07-10", 6).refundWon, r("2027-07-10", 6, { byUs: true }).refundWon], [188500, 0, 0]);
  assert.equal(r("2027-02-01", 6, { byUs: true }).refundWon, 217500);
  assert.equal(r("2027-02-01", 24).refundWon, 0);
  assert.equal(r("2027-01-08", 0).rule, "unknown", "결제하기 전 날");
  assert.deepEqual(CP.refundPreview({ term: { ...TERM, origin: "converted", newRule: false }, usedMinutes: 0 }), { rule: "old" });
  assert.equal(CP.refundPreview({ term: null, usedMinutes: 0 }), null);
});

async function ask(query, { who = { id: "9" }, terms, fail, gone, state = null, marks = [], answered = {} } = {}) {
  const wrote = [], rpcs = [], app = express();
  const T = { courses: [{ id: 1, student_id: 101, level: "중급반", scheme: "new", started_on: "2027-01-09", status: "active", units_total: 8, confirmed_units: 0.33, session_minutes: 180 }, { id: 2, student_id: 101, level: "중급반", scheme: "new", started_on: "2026-10-01", status: "active", units_total: 8, confirmed_units: 0, session_minutes: 180 },
    { id: 3, student_id: 101, level: "중급반", scheme: "new", started_on: "2026-11-01", status: "active", units_total: 10, confirmed_units: 0, session_minutes: 180 }],
    course_attendance: [{ course_id: 1, units: 1.67, session_id: 5, status: "done" }], course_sessions: [],
    course_terms: terms || [{ course_id: 1, origin: "pass", hours: 24, paid_on: "2027-01-09", paid_won: 290000, off_air: false, ends_on: "2027-07-09", from_games: null }, { course_id: 3, origin: "converted", hours: 30, paid_on: null, paid_won: 200000, off_air: false, ends_on: null, from_games: 49 }],
    course_strikes: [{ course_id: 1, units: 0.33 }], payments: [], course_refund_marks: marks };
  mountPassRefund(app, { reqOwner: () => who, limit: () => (_q, _s, n) => n(), today: () => "2027-02-01", sbRpc: async (f, a) => { rpcs.push([f, a]); if (f === fail) throw new Error("down"); return state; },
    sbSelect: async (t, q) => { if (t === gone) throw Object.assign(new Error("supabase_404"), { status: 404, body: '{"code":"PGRST205"}' }); if (t === fail) throw Object.assign(new Error("down"), { status: 500 }); if (!T[t]) throw new Error(t); return /&course_id=eq\.1&origin=eq\.pass$/.test(q) ? [{ ...T.course_terms[0], payreq_id: 70, order_no: null, refunded_on: null, refund_kept_at: null, ...answered }] : T[t]; }, sbPatch: (...x) => wrote.push(x), sbInsert: (...x) => wrote.push(x) });
  const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
  try { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/owner/refund-preview${query}`); return { status: r.status, json: await r.json(), wrote, rpcs }; } finally { srv.close(); srv.closeAllConnections?.(); }
}
test("환불 미리 보기 화면 자료 — 새로 산 시간권만 금액 · 바꾼 시간은 바꾸기 전 회차와 낸 돈 · 전에 산 회차는 안 나온다 · 아무것도 안 쓴다", async () => {
  const r = await ask("?studentId=101");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { studentId: 101, on: "2027-02-01", passes: [
    { courseId: 1, status: "active", rule: "new", paidOn: "2027-01-09", endsOn: "2027-07-09", days: 23, paidWon: 290000, hours: 24, usedHours: 6, leftHours: 18, within7Days: false, ended: false, usedWon: 72500, feeWon: 29000, refundWon: 188500, byUsWon: 217500, refunds: [], refundState: null, refundedOn: null, keptOn: null },
    { courseId: 3, status: "active", rule: "old", hours: 30, usedHours: 0, leftHours: 30, fromGames: 49, paidWon: 200000 }] });
  assert.equal((await ask("?studentId=101&on=2027-01-10")).json.passes[0].refundWon, 217500);
  assert.equal(r.wrote.length, 0);
  for (const q of ["", "?studentId=0", "?studentId=x", "?studentId=101&on=2027-02-30", "?studentId=101&on=1/2"]) assert.equal((await ask(q)).status, 400, q);
  assert.deepEqual([(await ask("?studentId=101", { who: null })).status, (await ask("?studentId=101", { who: false })).status], [401, 403]);
  assert.equal((await ask("?studentId=101", { fail: "course_terms" })).status, 503, "못 읽었는데 시간권이 없다고 하지 않는다");
  const before = await ask("?studentId=101", { gone: "course_terms" });
  assert.deepEqual([before.status, before.json.passes], [200, []], "SQL 이 아직 안 들어간 DB 에서는 오류가 아니라 시간권이 없는 것이다");
  assert.deepEqual(r.rpcs, [["course_refund_", { p_course_id: 1 }]], "묻는 함수는 읽기만 하는 하나다. 바꾼 시간은 묻지 않는다");
  const src = fs.readFileSync(path.join(__dirname, "..", "pass-refund.cjs"), "utf8");
  assert.doesNotMatch(src, /sbInsert|sbPatch|app\.(post|put|delete)/); assert.deepEqual([...src.matchAll(/sbRpc\(([^,]+)/g)].map((m) => m[1]), ['"course_refund_"']);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "supabase_admin_panel.sql"), "utf8"), /function public\.course_refund_\(p_course_id bigint\) returns text\s+language sql stable/);
});

test("되풀이 막기 — 강의나 출석을 하나라도 못 읽으면 0시간으로 셈하지 않고 503 · 앱이 쓰는 loadCourseProgress 는 전처럼 넘어간다", async () => {
  const keep = console.error; console.error = () => {};
  try {
    for (const fail of ["courses", "course_attendance", "course_terms", "course_strikes", "payments", "course_refund_marks", "course_refund_"]) {
      const r = await ask("?studentId=101", { fail });
      assert.deepEqual([r.status, r.json], [503, { error: "unavailable" }], fail);
    }
    assert.equal((await ask("?studentId=101", { fail: "course_sessions" })).json.passes[0].refundWon, 188500, "다음 수업 날은 셈과 상관없다");
    const { loadCourseProgress } = require("../course-progress.cjs"), row = { id: 1, student_id: 101, level: "중급반", scheme: "new", started_on: "2027-01-09", status: "active", units_total: 8, confirmed_units: 0, session_minutes: 180 };
    const app = (bad) => loadCourseProgress(async (t) => { if (t === bad) throw new Error("down"); return t === "courses" ? [row] : []; }, { studentIds: [101] });
    assert.equal((await app("courses")).size, 0); assert.equal((await app("course_attendance")).get(101).length, 1);
  } finally { console.error = keep; }
});

test("환불 미리 보기에 이미 돌려드린 돈과 지금 상태가 함께 온다 — 돌려줄 돈에서 빼지는 않는다", async () => {
  const p = (await ask("?studentId=101", { marks: [{ id: 1, day: "2027-01-20", won: 50000 }], state: "unclear", answered: { refund_kept_at: "2027-01-18T16:00:00Z" } })).json.passes[0];
  assert.deepEqual([p.refundWon, p.refunds, p.refundState, p.refundedOn, p.keptOn], [188500, [{ day: "2027-01-20", won: 50000, from: "groble" }], "unclear", null, "2027-01-19"]);
  assert.equal((await ask("?studentId=101", { state: "refunded", answered: { refunded_on: "2027-01-21" } })).json.passes[0].refundedOn, "2027-01-21");
});

test("돌려드린 금액 보기 — 이 시간권의 환불만, 더하지 않고 하나씩 · 못 읽으면 503 · 원장만", async () => {
  const go = async ({ id = 1, who = { id: "9" }, term = { hours: 24, paid_on: "2027-01-09", paid_won: 290000, payreq_id: 70, order_no: "FAKE-1" }, fail } = {}) => {
    const app = express(), seen = [];
    mountPassRefund(app, { reqOwner: () => who, limit: () => (_q, _s, n) => n(), sbSelect: async (t, q) => {
      seen.push(t); if (t === fail) throw Object.assign(new Error("down"), { status: 500 });
      if (t === "course_terms") return term ? [term] : [];
      if (t === "courses") return [{ id: 1, student_id: 101 }];
      if (t === "course_refund_marks") return /payreq_id=eq\.70/.test(q) ? [{ id: 1, day: "2027-01-20", won: 50000 }, { id: 2, day: "2027-01-22", won: null }] : /order_no=eq\.FAKE-1/.test(q) ? [{ id: 1, day: "2027-01-20", won: 50000 }] : assert.fail(q);
      if (/&course_id=eq\.1$/.test(q)) return [{ id: 1, kind: "course", amount: 290000, paid_at: "2027-01-09", deposit_ref: "groble:FAKE-1" }, { id: 2, kind: "refund", amount: -10000, paid_at: "2027-01-21", deposit_ref: null }];
      assert.match(q, /student_id=eq\.101&course_id=is\.null&lesson_enrollment_id=is\.null/); assert.match(q, /voided_at=is\.null/);
      return [{ id: 3, kind: "refund", amount: -20000, paid_at: "2027-01-23", deposit_ref: "FAKE-1" }, { id: 4, kind: "refund", amount: 30000, paid_at: "2027-01-25", deposit_ref: null }, { id: 5, kind: "refund", amount: -7000, paid_at: "2027-01-02", deposit_ref: null }, { id: 6, kind: "lesson", amount: -5000, paid_at: "2027-01-26", deposit_ref: null }, { id: 7, kind: "course", amount: 99000, paid_at: "2027-01-27", deposit_ref: null }];
    } });
    const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
    try { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/owner/course-passes/${id}/refunds`); return { status: r.status, json: await r.json(), seen }; } finally { srv.close(); srv.closeAllConnections?.(); }
  };
  assert.deepEqual((await go()).json, { courseId: 1, studentId: 101, hours: 24, paidWon: 290000, refunds: [
    { day: "2027-01-20", won: 50000, from: "groble" }, { day: "2027-01-21", won: 10000, from: "payment" }, { day: "2027-01-22", won: null, from: "groble" }, { day: "2027-01-23", won: 20000, from: "payment" }, { day: "2027-01-25", won: 30000, from: "unlinked" }] });
  assert.deepEqual([(await go({ id: 0 })).status, (await go({ term: null })).status], [400, 404]);
  for (const [who, status] of [[null, 401], [false, 403]]) { const r = await go({ who }); assert.deepEqual([r.status, r.seen.length], [status, 0]); }
  const keep = console.error; console.error = () => {};
  try { for (const fail of ["payments", "course_refund_marks", "course_terms"]) assert.equal((await go({ fail })).status, 503, fail); } finally { console.error = keep; }
});

test("아침 잔여 알림 — 시간으로 산 직강은 시간으로 적는다", () => {
  const row = (o) => ({ axis: "lec", id: 1, name: "가짜", course_id: 5, remain: 1.67, used: 6.33, total: 8, ...o });
  assert.match(remainDigest([row({ hourly: true })], {}).text, /가짜 #1: 잔여 5시간 \(수강 19시간 \/ 24시간\)/);
  assert.match(remainDigest([row({ remain: 1, used: 7 })], {}).text, /잔여 1회 \(수강 7\/8\)/);
});

test("운영에 붙어 있다 — 동의 기록 · 환불 미리 보기 · 원장이 고치는 길과 알림 · 새 표 다섯은 없어도 켜진다", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  for (const re of [/mountPassConsent\(app, \{ sbSelect, sbInsert \}\)/, /mountPassRefund\(app, \{ sbSelect, sbRpc, reqOwner, limit \}\)/, /mountPassOwner\(app, \{ sbSelect, sbInsert, sbRpc, reqOwner, limit \}\)/, /if \(botClient\) await passNotices\.tick\(\)/, /SCHEMA_OPTIONAL\.course_terms = /, /SCHEMA_OPTIONAL\.course_refund_marks = /, /SCHEMA_OPTIONAL\.course_notices = /, /SCHEMA_OPTIONAL\.course_strikes = /, /SCHEMA_OPTIONAL\.pass_agreements = /]) assert.match(src, re);
});

test("판매 스위치가 꺼져 있어도 원장이 고치는 길은 열려 있다 — 환불 미리 보기 · 환불 답하기 · 출석 취소 · 경고 되돌리기", async () => {
  const HP = require("../hour-pass.js"), was = HP.SALE_OPEN, { mountPassOwner } = require("../pass-owner.cjs");
  try {
    for (const open of [false, true]) {
      HP.SALE_OPEN = open;
      const app = express(), deps = { limit: () => (q, s, n) => n(), reqOwner: () => ({ id: "1", username: "owner" }), sbInsert: async (t, r) => r, sbRpc: async () => ({ ok: true, cancelled: true, courseId: 1, studentId: 101 }),
        sbSelect: async (t) => (t === "staff" ? [{ id: 1, discord_id: "1" }] : []) };
      app.use(express.json()); mountPassOwner(app, deps); mountPassRefund(app, deps);
      const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
      try {
        for (const [m, p, b] of [["GET", "refund-preview?studentId=101"], ["GET", "course-strikes?studentId=101"], ["GET", "course-attendance?studentId=101"], ["POST", "course-passes/1/refund-answer", { answer: "kept" }], ["POST", "course-attendance/9/cancel", { reason: "잘못 적음" }], ["POST", "course-strikes/5/void", { reason: "우리 사정" }]]) {
          const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/owner/${p}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) });
          assert.equal(r.status, 200, `${open} ${p} ${await r.text()}`);
        }
      } finally { srv.close(); srv.closeAllConnections?.(); }
    }
  } finally { HP.SALE_OPEN = was; }
  for (const f of ["pass-owner.cjs", "pass-refund.cjs"]) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", f), "utf8"), /SALE_OPEN|passOpen|not_on_sale/, f);
});

test("DB 에 적힌 값표와 시작일이 hour-pass.js 와 같다 — 한쪽만 고치면 승인이 막힌다", () => {
  const { PASSES, PASS_FROM } = require("../hour-pass.js");
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase_admin_panel.sql"), "utf8");
  const body = sql.slice(sql.lastIndexOf("function public.course_pass_price_(")).split("$$")[1];
  assert.ok(body, "course_pass_price_ 를 못 찾음");
  for (const p of PASSES) for (const won of [p.won, p.offAir]) assert.ok(new RegExp(`\\b${won}\\b`).test(body), `${p.hours}시간 ${won}`);
  assert.deepEqual([...body.matchAll(/\b\d{5,6}\b/g)].map(Number).sort((a, b) => a - b), PASSES.flatMap((p) => [p.won, p.offAir]).sort((a, b) => a - b));
  const s127 = sql.slice(sql.indexOf("-- §127 직강 시간권"));
  assert.ok(s127.includes(`paid_on >= date '${PASS_FROM}'`), "chk_course_terms_pass PASS_FROM 일치");
  assert.ok(s127.includes(`r.paid_on < date '${PASS_FROM}'`), "course_refund_mark PASS_FROM 일치");
  assert.ok(s127.includes(`v_day < date '${PASS_FROM}'`), "course_pass_apply PASS_FROM 일치");
});
