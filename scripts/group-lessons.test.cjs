// node --test scripts/group-lessons.test.cjs — 산 P 규칙 · 그룹 레슨 차감 · 4시간 두 칸 · 두 번 빠짐 막기(계약 §9.91.5)
//   voucher-rules.cjs · group-lessons.cjs · lesson-record.cjs 를 진짜로 돌리고 DB 만 가짜다(§42 함수는 SQL 과 같은 순서로 흉내 낸다).
//   픽스처 값은 전부 가짜다(실제 이름 · id 금지).
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const V = require("../voucher-rules.cjs");
const R = require("../lesson-rules.js");

const { world, kst, T, S } = require("./group-world.cjs");
const [A, B, C] = require("../lesson-rules.js").GROUP_P.map((g) => g.games);   // 2 · 3 · 4시간 회차 — 숫자가 바뀌어도 시험이 따라간다
const D = "2027-01-20";
const slot = (id, hm, min, o = {}) => ({ id, slot_start: kst(o.day || D, hm), duration_min: min, ...o.x });
const two = (o = {}) => ({ slots: [slot(1, "18:00", 120), slot(2, "20:00", 120)], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }], ...o });
const OLD2_NEW10 = [{ size: 2, paid: "2027-01-08" }, { size: 10, paid: "2027-01-09" }];

test("차감표 — 새 규칙은 길이만 · 옛 규칙은 1판 1P 에 최대 · 판수가 비면 옛 규칙은 멈춘다", () => {
  const d = (rule, minutes, matches) => { const x = V.deduct({ rule, minutes, matches }); return x.ok ? x.games : x.code; };
  assert.deepEqual([120, 180, 240].map((m) => d(V.BY_LENGTH, m, null)), [A, B, C]);
  assert.deepEqual([120, 180, 240].map((m) => d(V.BY_LENGTH, m, 1)), [A, B, C]);
  assert.deepEqual([[120, 3], [120, 9], [180, 7], [180, 12], [240, 9], [240, 14]].map(([m, n]) => d(V.PER_MATCH, m, n)), [3, Math.min(9, A), Math.min(7, B), Math.min(12, B), Math.min(9, C), Math.min(14, C)]);
  assert.equal(d(V.PER_MATCH, 120, null), "games_required");
  // 사이트 · 공지에 적힌 표와 서버가 빼는 값이 같다
  for (const g of R.GROUP_P) assert.equal(d(V.BY_LENGTH, g.min, null), g.games);
});

test("기준일 — 1월 8일 결제는 1판 1P · 1월 9일 결제는 길이대로 · 8일 입금을 10일에 등록해도 8일 것", async () => {
  const run = async (e) => { const w = world({ enroll: [e], slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }] }); const r = await w.done(21, { matches: 3 }); return [r.points, r.gamesPlayed, r.rule]; };
  assert.deepEqual(await run({ size: 10, paid: "2027-01-08" }), [3, 3, "per_match"]);
  assert.deepEqual(await run({ size: 10, paid: "2027-01-09" }), [A, 3, "by_length"]);
  assert.deepEqual(await run({ size: 10, paid: "2027-01-08", registered: "2027-01-10" }), [3, 3, "per_match"]);
});

test("이용 기간 — 1월 9일부터 6개월 · 8월 31일은 2월 말까지 · 1월 8일까지 산 P 는 끝나는 날이 없다", async () => {
  assert.equal(R.endsOn("2027-01-09"), "2027-07-09");
  assert.equal(R.endsOn("2027-08-31"), "2028-02-29");
  const w = world({ enroll: OLD2_NEW10, now: kst("2027-07-10", "10:00") });
  assert.deepEqual(w.vouchers.periodsOf(await w.vouchers.load(S)), [{ remaining: 2, endsOn: null, ended: false }, { remaining: 10, endsOn: "2027-07-09", ended: true }]);
  assert.equal(await w.vouchers.endedFor({ studentId: S, trainerId: T, on: "2027-07-10", need: 5 }), true);
  assert.equal(await w.vouchers.endedFor({ studentId: S, trainerId: T, on: "2027-07-09", need: 5 }), false);
  assert.equal(w.db.lesson_enrollments[1].games_total, 10);                                   // 끝난 P 를 지우지 않는다
});

test("예전 P 가 1P 라도 남으면 그 수업은 통째로 옛 규칙 · 관전으로 적힌 옛 칸도 같다", async () => {
  for (const lesson_type of ["participate", "spectate"]) {
    const w = world({ enroll: OLD2_NEW10, slots: [slot(1, "18:00", 180, { x: { lesson_type } })], bookings: [{ id: 21, slot_id: 1 }] });
    const r = await w.done(21, { matches: 6 });
    assert.deepEqual([r.points, r.pointsEarlier, r.pointsNew, r.remainingAfter], [6, 2, 4, 6]);
  }
});

test("4시간 두 칸을 한 번에 — 예전 2P + 새 10P · 3판이면 합쳐서 3P · 두 칸이 함께 닫힌다", async () => {
  const w = world(two({ enroll: OLD2_NEW10 }));
  const p = await w.g.preview({ h: await w.g.head(21), matches: 3, pair: true });
  assert.deepEqual([p.plan.games, p.plan.fromOld, p.plan.fromNew, p.minutes, p.partner.bookingId], [3, 2, 1, 240, 22]);
  assert.equal(w.spent(), 0);
  const r = await w.done(21, { matches: 3, pair: true, previewKey: p.previewKey });
  assert.deepEqual([r.points, r.pointsEarlier, r.pointsNew, r.durationMin, r.pairClosed, w.spent(), w.st(21), w.st(22)], [3, 2, 1, 240, true, 3, "done", "done"]);
});

test("4시간 두 칸 — 새 P 는 4시간 몫 한 번 · 예전 P 는 12판이어도 그 최대까지 · 어느 칸에서 눌러도 같다", async () => {
  for (const id of [21, 22]) {
    const a = world(two({ enroll: [{ size: 20, paid: "2027-01-09" }] }));
    assert.deepEqual([(await a.done(id, { matches: 7, pair: true })).points, a.spent()], [C, C]);
    const b = world(two({ enroll: [{ size: 20, paid: "2027-01-01" }] }));
    assert.deepEqual([(await b.done(id, { matches: 12, pair: true })).points, b.spent()], [C, C]);
  }
});

test("옛 앱이 칸마다 따로 눌러도 — 규칙은 첫 칸 때 것 · 판수와 최대는 두 칸 합", async () => {
  const w = world(two({ enroll: OLD2_NEW10 }));
  assert.equal((await w.done(21, { matches: 2 })).points, 2);                                 // 예전 P 가 여기서 다 떨어진다
  assert.deepEqual([(await w.done(22, { matches: 1 })).points, w.spent(), w.st(22)], [1, 3, "done"]);   // 그래도 둘째 칸은 옛 규칙
  const b = world(two({ enroll: [{ size: 30, paid: "2027-01-01" }] }));
  await b.done(21, { matches: 5 }); await b.done(22, { matches: 9 });
  assert.equal(b.spent(), C);                                                                 // 5 + 9 판이어도 4시간 최대까지
  const c = world(two({ enroll: [{ size: 30, paid: "2027-01-01" }] }));
  await c.done(21, { matches: 3 });
  assert.deepEqual([(await c.done(22)).points, c.spent(), c.st(22)], [0, 3, "done"]);         // 둘째 칸 판수를 비우면 첫 칸에 적은 것이 전부
});

test("두 번 누르기 — 같은 예약 · 짝까지 닫은 뒤 짝을 또 눌러도 한 번만 빠진다", async () => {
  const w = world(two({ enroll: OLD2_NEW10, slow: true }));
  const r = await Promise.all([w.done(21, { matches: 3, pair: true }), w.done(21, { matches: 3, pair: true })]);
  assert.deepEqual([r.filter((x) => x.points === 3).length, r.filter((x) => x.stopped === "already_recorded").length, w.spent()], [1, 1, 3]);
  assert.equal((await w.done(22, { matches: 3 })).stopped, "already_recorded");
  assert.equal(w.spent(), 3);
});

test("두 칸을 거의 같이 누르기 — 따로 눌러도 합쳐 세고 · 둘 다 pair 여도 한 번만", async () => {
  const w = world(two({ enroll: [{ size: 30, paid: "2027-01-09" }], slow: true }));
  await Promise.all([w.done(21, { matches: 3 }), w.done(22, { matches: 3 })]);
  assert.deepEqual([w.spent(), w.st(21), w.st(22)], [C, "done", "done"]);
  const b = world(two({ enroll: [{ size: 30, paid: "2027-01-09" }], slow: true }));
  await Promise.all([b.done(21, { matches: 3, pair: true }), b.done(22, { matches: 3, pair: true })]);
  assert.equal(b.spent(), C);
});

test("같은 requestKey 로 다시 보내면 처음 결과를 돌려준다 · 미리 본 뒤 달라졌으면 멈춘다", async () => {
  const w = world(two({ enroll: OLD2_NEW10 })), requestKey = "abcdefgh-1234";
  const a = await w.done(21, { matches: 3, pair: true, requestKey }), b = await w.done(21, { matches: 3, pair: true, requestKey });
  assert.deepEqual([b.repeated, b.points, b.pointsEarlier, b.pointsNew, b.gamesPlayed, w.spent()], [true, a.points, 2, 1, 3, 3]);
  const c = world({ enroll: OLD2_NEW10, slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }] });
  const p = await c.g.preview({ h: await c.g.head(21), matches: 4 });
  c.db.lesson_sessions.push({ id: 1, student_id: S, trainer_id: T, played_at: "2027-01-15", games: 2, created_by: "portal" });
  assert.deepEqual([(await c.done(21, { matches: 4, previewKey: p.previewKey })).stopped, c.spent(), c.st(21)], ["preview_changed", 2, "booked"]);
});

test("바로 적은 수업이 이미 있으면 예약만 닫고 또 빼지 않는다 · 거의 같이 와도 한 번", async () => {
  const mk = (slow) => world({ enroll: [{ size: 30, paid: "2027-01-01" }], slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }], slow });
  const direct = (w, o = {}) => w.g.direct({ staff: w.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3,
    dup: async (force) => { if (o.sameDayOk && !force) return; if ((await w.recorder.recordedOn(T, [S], D)).size) throw Object.assign(new Error("x"), { stop: true, code: "already_recorded_today" }); } });
  const w = mk(); await direct(w);
  assert.equal(w.st(21), "done"); w.db.slot_bookings[0].status = "booked";                     // 예약이 열린 채 남은 경우
  assert.deepEqual([(await w.done(21, { matches: 3 })).stopped, w.spent(), w.st(21)], ["already_recorded", 3, "done"]);
  for (const order of [0, 1]) {
    const c = mk(true), jobs = [() => direct(c).catch((e) => e.code), () => c.done(21, { matches: 3 })];
    await Promise.all((order ? jobs.reverse() : jobs).map((f) => f()));
    assert.equal(c.spent(), 3);
  }
});

test("떨어진 두 칸은 다른 수업 — 따로 빠진다 · 어느 수업 기록인지 모르면 안 빼고 멈춰서 알린다", async () => {
  const far = { slots: [slot(1, "14:00", 120), slot(2, "20:00", 120)], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }], enroll: [{ size: 30, paid: "2027-01-09" }] };
  const w = world(far);
  await w.done(21, { matches: 3 }); await w.done(22, { matches: 3 });
  assert.deepEqual([w.spent(), w.told.length], [A + A, 0]);
  // 첫 칸이 표시 없이 기록돼 있다(이 기능 전의 기록) — 둘째 칸
  const u = world({ ...far, bookings: [{ id: 21, slot_id: 1, status: "done" }, { id: 22, slot_id: 2 }], sessions: [{ played_at: D, games: 3 }] });
  assert.deepEqual([(await u.done(22, { matches: 3 })).stopped, u.spent(), u.st(22), u.told.length], ["same_day_unclear", 3, "booked", 1]);
});

test("판수를 먼저 못 남기면 P 도 안 빠지고 예약도 열린 채 · 판수가 비면 안 닫는다", async () => {
  const w = world({ enroll: OLD2_NEW10, slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }] });
  w.fail.audit = "group.matches";
  await assert.rejects(() => w.done(21, { matches: 3 }));
  assert.deepEqual([w.spent(), w.st(21)], [0, "booked"]);
  w.fail.audit = null;
  assert.deepEqual([(await w.done(21)).stopped, w.spent(), w.st(21)], ["games_required", 0, "booked"]);
  assert.equal((await w.done(21, { matches: 3, pair: true })).stopped, "pair_not_found");
});

test("취소한 기록만 있던 날 — 다시 완료하면 빠진다 · 자정을 넘긴 두 칸도 한 수업", async () => {
  const w = world({ enroll: OLD2_NEW10, slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }],
    sessions: [{ id: 700, played_at: D, games: 4 }, { id: 701, played_at: D, games: -4, created_by: "void:700" }] });
  assert.deepEqual([(await w.done(21, { matches: 3 })).points, w.spent()], [3, 3]);
  const n = world({ enroll: [{ size: 30, paid: "2027-01-09" }], slots: [slot(1, "22:00", 120), slot(2, "00:00", 120, { day: "2027-01-21" })], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }] });
  await n.done(21, { matches: 3 }); await n.done(22, { matches: 3 });
  assert.equal(n.spent(), C);
});

test("고치기 — 그때 규칙으로 다시 센다 · 옛 앱이 빠진 P 를 그대로 되보내면 판수는 안 바뀐 것", async () => {
  const w = world(), meta = { rule: "per_match", minutes: 180, matches: 12, games: B, from_old: B, from_new: 0, booking_ids: [21] }, row = { id: 1, games: B, student_id: S, trainer_id: T, played_at: "2027-01-20" };
  const plan = async (m, v) => (({ games, matches }) => [games, matches])((await w.g.change("correct", row, m, v)).next[0].plan);
  assert.deepEqual(await plan(meta, { games: 5 }), [5, 5]);
  assert.deepEqual(await plan(meta, { games: 4, durationMin: 240 }), [4, 4]);
  assert.equal((await w.g.change("correct", row, meta, { games: B })).code, "invalid_body");          // 바뀌는 것이 없다
  assert.deepEqual(await plan(meta, { games: B, playedAt: "2027-01-19" }), [B, 12]);                 // 날짜만 고쳤다
  assert.deepEqual(await plan({ ...meta, rule: "by_length" }, { games: 3 }), [B, 3]);
});

test("서버 두 대가 겹친 사이 다른 쪽에서 같은 날 기록이 끼어들면 원장에게 알린다", async () => {
  const w = world({ enroll: OLD2_NEW10, slots: [slot(1, "18:00", 120)], bookings: [{ id: 21, slot_id: 1 }] }), push = w.db.lesson_sessions.push.bind(w.db.lesson_sessions);
  w.db.lesson_sessions.push = (r) => { push(r); return push({ ...r, id: 1 }); };                // 같은 순간 다른 서버가 쓴 줄
  await w.done(21, { matches: 3 });
  assert.deepEqual([w.told.length, w.told[0].twice], [1, true]);
});
