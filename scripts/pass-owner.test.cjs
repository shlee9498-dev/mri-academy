// node --test scripts/pass-owner.test.cjs — 직강 시간권: 원장이 손으로 고치는 길과 원장에게 알리기 · 전부 가짜 자료
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { mountPassOwner, passNotices, noticeText } = require("../pass-owner.cjs");

const err = (o) => Object.assign(new Error("x"), o);
const STRIKES = [
  { id: 4, booking_id: 54, course_id: 1, kind: "late", minutes: 60, warning_no: null, cleared_by: null, voided_at: null, void_reason: null, created_at: "2027-02-04T00:00:00Z" },
  { id: 3, booking_id: 53, course_id: 1, kind: "warning", minutes: 60, warning_no: 3, cleared_by: 3, voided_at: null, void_reason: null, created_at: "2027-02-03T00:00:00Z" },
  { id: 2, booking_id: 52, course_id: 1, kind: "warning", minutes: 0, warning_no: 2, cleared_by: 3, voided_at: null, void_reason: null, created_at: "2027-02-02T00:00:00Z" },
  { id: 5, booking_id: 55, course_id: 1, kind: "warning", minutes: 0, warning_no: 1, cleared_by: null, voided_at: null, void_reason: null, created_at: "2027-02-05T00:00:00Z" },
  { id: 6, booking_id: 56, course_id: 1, kind: "warning", minutes: 0, warning_no: 2, cleared_by: null, voided_at: "2027-02-07T00:00:00Z", void_reason: "착오", created_at: "2027-02-06T00:00:00Z" },
];
async function ask(method, path, body, { who = { id: "9", name: "원장" }, rpc, strikes = STRIKES, auditFail } = {}) {
  const w = { rpc: [], audit: [] }, app = express(); app.use(express.json());
  mountPassOwner(app, { reqOwner: () => who, limit: () => (_q, _s, n) => n(),
    sbSelect: async (t) => { if (strikes instanceof Error) throw strikes; return t === "course_strikes" ? strikes : t === "slot_bookings" ? strikes.map((s) => ({ id: s.booking_id, trainer_slots: { slot_start: "2027-02-01T10:00:00Z", capacity: s.booking_id === 54 ? 1 : 6 } })) : []; },
    sbInsert: async (t, r) => { if (auditFail) throw err({ status: 500 }); w.audit.push([t, r.action, r.target, r.detail]); return r; },
    sbRpc: async (n, a) => { w.rpc.push([n, a]); if (rpc instanceof Error) throw rpc; return rpc; } });
  const srv = app.listen(0); await new Promise((r) => srv.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/owner/${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json(), ...w };
  } finally { srv.close(); srv.closeAllConnections?.(); }
}
const quiet = async (fn) => { const keep = [console.error, console.log], lines = []; console.error = console.log = (...a) => lines.push(a.join(" ")); try { return [await fn(), lines]; } finally { [console.error, console.log] = keep; } };

test("셋 다 원장만 — 로그인 안 했으면 401 · 원장이 아니면 403 · DB 는 부르지 않는다", async () => {
  for (const [m, p, b] of [["GET", "course-strikes?studentId=10"], ["POST", "course-strikes/55/void", { reason: "우리 사정" }], ["POST", "course-passes/1/refund-answer", { answer: "kept" }]])
    for (const [who, status] of [[null, 401], [false, 403]]) { const r = await ask(m, p, b, { who, rpc: { ok: true } }); assert.deepEqual([r.status, r.rpc.length], [status, 0], p); }
});

test("경고 목록 — 살아 있는 경고만 센다 · 세 번째에 묶인 앞의 경고는 세 번째부터 되돌린다 · 이미 되돌린 것은 못 누른다", async () => {
  const r = await ask("GET", "course-strikes?studentId=10");
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.warnings, { count: 1, max: 3 });
  assert.deepEqual(r.json.strikes.map((s) => [s.bookingId, s.canVoid, s.thirdBookingId, s.personal]), [[54, true, null, true], [53, true, null, false], [52, false, 53, false], [55, true, null, false], [56, false, null, false]]);
  assert.deepEqual((await ask("GET", "course-strikes?studentId=10", null, { strikes: [] })).json, { studentId: 10, warnings: { count: 0, max: 3 }, strikes: [] });
  for (const q of ["", "?studentId=0", "?studentId=1,2", "?studentId=x"]) assert.equal((await ask("GET", `course-strikes${q}`)).status, 400, q);
  const [down] = await quiet(() => ask("GET", "course-strikes?studentId=10", null, { strikes: err({ status: 500 }) }));
  assert.equal(down.status, 503, "못 읽었는데 경고가 없다고 하지 않는다");
});

test("경고 되돌리기 — 사유가 있어야 하고, DB 가 막은 까닭을 그대로 알려 준다 · 기록에 못 남겨도 된 것은 된 것이다", async () => {
  const go = (body, o) => ask("POST", "course-strikes/53/void", body, o);
  const ok = await go({ reason: " 우리 사정 " }, { rpc: { ok: true, minutesBack: 60, unitsLeft: "2.67" } });
  assert.deepEqual([ok.status, ok.json], [200, { ok: true, bookingId: 53, minutesBack: 60, unitsLeft: 2.67 }]);
  assert.deepEqual(ok.rpc, [["course_strike_void", { p_booking_id: 53, p_reason: "우리 사정" }]]);
  assert.deepEqual(ok.audit, [["admin_audit", "course.strike.void", "slot_bookings:53", { reason: "우리 사정", minutesBack: 60 }]]);
  for (const b of [{}, { reason: "x" }, { reason: "가".repeat(201) }, { reason: 1 }]) { const r = await go(b); assert.deepEqual([r.status, r.rpc.length], [400, 0]); }
  assert.equal((await ask("POST", "course-strikes/0/void", { reason: "사유" })).status, 400);
  for (const [out, status] of [[{ error: "not_found" }, 404], [{ error: "already_voided" }, 409]]) { const r = await go({ reason: "사유" }, { rpc: out }); assert.deepEqual([r.status, r.json.error, r.audit.length], [status, out.error, 0]); }
  assert.deepEqual((await go({ reason: "사유" }, { rpc: { error: "void_third_first", thirdBookingId: 53 } })).json, { error: "void_third_first", thirdBookingId: 53 });
  assert.equal((await go({ reason: "사유" }, { rpc: err({ status: 404, body: '{"code":"PGRST202"}' }) })).status, 503);
  const [late] = await quiet(() => go({ reason: "사유" }, { rpc: { ok: true, minutesBack: 0, unitsLeft: "1" }, auditFail: true }));
  assert.equal(late.status, 200);
});

test("일부 환불에 답하기 — 정해 둔 두 답만 · DB 가 정한 상태를 돌려준다", async () => {
  const go = (body, rpc) => ask("POST", "course-passes/1/refund-answer", body, { rpc });
  const r = await go({ answer: "kept" }, { ok: true, state: "none" });
  assert.deepEqual([r.status, r.json, r.rpc], [200, { ok: true, courseId: 1, state: "none" }, [["course_refund_answer", { p_course_id: 1, p_answer: "kept" }]]]);
  assert.deepEqual(r.audit, [["admin_audit", "course.refund.answer", "courses:1", { answer: "kept" }]]);
  for (const b of [{}, { answer: "yes" }, { answer: true }]) { const x = await go(b, { ok: true }); assert.deepEqual([x.status, x.rpc.length], [400, 0]); }
  assert.equal((await go({ answer: "refunded" }, { error: "not_found" })).status, 404);
});

test("원장에게 가는 글 — 출석에서 다 못 뺀 것 · 환불했는데 잡힌 예약", () => {
  const short = { kind: "short", studentId: 10, detail: { heldOn: "2027-02-01", askedMinutes: 180, minutes: 96, heldMinutes: 60 } };
  assert.equal(noticeText(short, "가짜"), "**직강 시간이 모자랐어: 가짜**\n· 2월 1일 출석에서 3시간 가운데 1시간 36분만 뺐어\n· 뒤에 잡아 둔 예약 몫 1시간을 남겨 두느라 그래. 출석은 그대로 적혔어");
  assert.match(noticeText({ ...short, detail: { ...short.detail, minutes: 0, heldMinutes: 0 } }), /수강생 #10\*\*[\s\S]*가운데 0시간만 뺐어\n· 남은 시간이 모자라서 그래/);
  assert.match(noticeText({ kind: "refund_booked", studentId: 10, detail: { starts: ["2027-02-01T19:00:00", "2027-02-03T20:30:00"] } }, "가짜"), /2월 1일 19:00, 2월 3일 20:30\n· 저절로 지우지 않았어/);
});

test("알리기 — 한 건에 한 번 · 못 보내면 적지 않고 다음 차례에 다시 · 함수가 없으면 10분 쉰다 · 로그에 이름과 번호 없음", async () => {
  let at = 0, list = [{ id: 1, kind: "short", studentId: 10, detail: {} }, { id: 2, kind: "short", studentId: 10, detail: {} }], up = false, absent = false;
  const sent = [], patched = [], logs = []; let asked = 0;
  const n = passNotices({ now: () => at, log: { log: (...a) => logs.push(a.join(" ")) }, ownerDM: async (m) => { if (!up) return false; sent.push(m); return true; },
    sbSelect: async () => [{ id: 10, name: "가짜이름" }], sbPatch: async (t, f, b) => { patched.push([t, f, Object.keys(b)]); list = list.filter((x) => !f.startsWith(`id=eq.${x.id}&`)); return [{}]; },
    sbRpc: async (name) => { asked++; assert.equal(name, "course_notices_due"); if (absent) throw err({ status: 404, body: '{"code":"PGRST202"}' }); return list; } });
  assert.deepEqual([await n.tick(), sent.length, patched.length], [0, 0, 0]);
  up = true;
  assert.equal(await n.tick(), 2);
  assert.deepEqual([sent.length, patched], [2, [["course_notices", "id=eq.1&sent_at=is.null", ["sent_at"]], ["course_notices", "id=eq.2&sent_at=is.null", ["sent_at"]]]]);
  assert.equal(await n.tick(), 0);
  assert.deepEqual(logs, ["[pass-owner] notices 2"]);
  absent = true; asked = 0;
  await n.tick(); await n.tick(); assert.equal(asked, 1);
  at = 600_000; await n.tick(); assert.equal(asked, 2);
});
