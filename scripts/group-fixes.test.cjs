// node --test scripts/group-fixes.test.cjs — 회차가 틀리게 빠지던 길을 막았는지(검토 보고서 2026-12-30 의 번호대로 · 계약 §9.91.5 · §9.91.9)
//   진짜 규칙 · 기록 코드를 가짜 DB(group-world.cjs) 위에서 돌린다. 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, kst, T, S } = require("./group-world.cjs");
const { ownerGrants } = require("../owner-grants.cjs");
const [A, B, C] = require("../lesson-rules.js").GROUP_P.map((g) => g.games);   // 2 · 3 · 4시간 회차 — 숫자가 바뀌어도 시험이 따라간다
const D = "2027-01-20", OLD = "2026-12-01", NEW = "2027-01-09";
const slot = (id, hm, min, o = {}) => ({ id, slot_start: kst(o.day || D, hm), duration_min: min, ...(o.type ? { lesson_type: o.type } : {}) });
const PAIR = { slots: [slot(1, "18:00", 120), slot(2, "20:00", 120)], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }] };
const lessons = (w) => w.db.lesson_sessions.filter((r) => r.games > 0);
const metaOf = async (w, id) => (await w.vouchers.sessionsMeta([id])).get(id);
const re = async (w, row, v) => { const ch = await w.g.change("correct", row, await metaOf(w, row.id), v); if (ch.ok) await w.g.commit(ch, { staff: w.staff, studentId: S, trainerId: T }); return ch; };
const alive = (w) => { const gone = new Set(w.db.lesson_sessions.map((r) => /^void:(\d+)$/.exec(r.created_by)?.[1]).filter(Boolean).map(Number)); return lessons(w).filter((r) => !gone.has(r.id)); };
const nth = (fn, n) => { let k = 0; return (hit) => { if (hit && ++k === n) throw new Error(fn); }; };
const silent = async (fn) => { const e = console.error, l = console.log; console.error = console.log = () => {}; try { return await fn(); } finally { console.error = e; console.log = l; } };

test("2 붙은 두 칸 고치기 — 합쳐 다시 세고 다른 칸이 쓴 몫을 뺀다 · 짝 표시가 남는다", async () => {
  // [첫 칸 판수, 둘째 칸 판수, 고칠 칸, 새 판수, 두 칸 합]
  for (const [a, b, which, to, sum] of [[3, 9, 1, 8, C], [3, 9, 0, 5, C], [3, 9, 1, 2, 5], [2, 3, 0, 4, 7], [2, 3, 1, 1, 3]]) {
    const w = world({ ...PAIR, enroll: [{ size: 30, paid: OLD }] });
    await w.done(21, { matches: a }); await w.done(22, { matches: b });
    await re(w, lessons(w)[which], { games: to });
    assert.equal(w.spent(), sum, `${a}+${b} 의 ${which} 번 → ${to}`);
    const metas = [...(await w.vouchers.sessionsMeta(alive(w).map((r) => r.id))).values()];
    assert.deepEqual(metas.map((m) => m.pair_with || null).filter(Boolean), [[21]]);
  }
});
test("2 새 규칙의 두 칸 — 길이대로 · 2시간+2시간 · 3시간+1시간 모두 합이 4시간 몫", async () => {
  for (const [m1, m2, parts] of [[120, 120, [A, C - A]], [180, 60, [B, C - B]]]) {
    const w = world({ slots: [slot(1, "18:00", m1), slot(2, m1 === 180 ? "21:00" : "20:00", m2)], bookings: PAIR.bookings, enroll: [{ size: 30, paid: NEW }] });
    await w.done(21, { matches: 3 }); await w.done(22, { matches: 3 });
    assert.deepEqual(lessons(w).map((r) => r.games), parts);
    await re(w, lessons(w)[1], { games: 7 });
    assert.deepEqual(alive(w).map((r) => r.games), parts);
  }
});
test("2 다른 칸이 이미 더 썼으면 두 칸을 다시 나눈다 — 합이 새로 센 값과 같다", async () => {
  const w = world({ ...PAIR, enroll: [{ size: 30, paid: OLD }] });
  await w.done(21, { matches: 9 }); await w.done(22, { matches: 9 });               // 첫 칸 최대 + 나머지
  assert.deepEqual(lessons(w).map((r) => r.games), [A, C - A]);
  await re(w, alive(w)[0], { games: 1 }); assert.equal(w.spent(), C);              // 1 + 9 판
  await re(w, alive(w)[0], { games: 1 });
  assert.deepEqual([w.spent(), alive(w).map((r) => r.games)], [2, [1, 1]]);         // 1 + 1 판
});

test("3 저장은 됐는데 답이 끊겨도 두 번 넣지 않는다 — 바로 적기 한 번 · 둘째 칸 합 4시간 몫", async () => {
  const lose = (n) => (d) => { const f = d.sbInsertMany, cut = nth("answer lost", n); d.sbInsertMany = async (t, r) => { const v = await f(t, r); cut(t === "lesson_sessions"); return v; }; };
  await silent(async () => {
    const w = world({ enroll: [{ size: 30, paid: NEW }], wrap: lose(1) });
    await w.g.direct({ staff: w.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3 });
    assert.equal(w.spent(), A);
    const x = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }], wrap: lose(1) });
    await x.done(21, { matches: 3 }); await x.done(22, { matches: 3 });
    assert.deepEqual([x.spent(), x.told.map((t) => !!t.found)], [C, [true]]);               // 찾아서 이었다는 것을 원장에게 한 번 알린다
  });
});
test("3 정말 안 들어갔으면 넣지 않은 것으로 답한다 · 칸이 없다는 오류일 때만 칸을 빼고 다시 넣는다", async () => {
  await silent(async () => {
    let tries = 0;
    const w = world({ enroll: [{ size: 30, paid: NEW }], wrap: (d) => { d.sbInsertMany = async () => { tries++; throw Object.assign(new Error("500"), { status: 500, body: "{}" }); }; } });
    await assert.rejects(w.g.direct({ staff: w.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3 }), (e) => e.code === "portal_unavailable");
    assert.deepEqual([tries, w.spent()], [1, 0]);
    const x = world({ enroll: [{ size: 30, paid: NEW }], wrap: (d) => { const f = d.sbInsertMany; let k = 0; d.sbInsertMany = async (t, r) => { if (!k++) throw Object.assign(new Error("400"), { status: 400, body: JSON.stringify({ code: "PGRST204" }) }); return f(t, r); }; } });
    await x.g.direct({ staff: x.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3 });
    assert.equal(x.spent(), A);
  });
});

test("4 뒤에 잡아 둔 예약은 규칙에 끼어들지 않는다 · 앱에 보이는 남은 회차는 그대로", async () => {
  const mk = () => world({ enroll: [{ size: 5, paid: OLD }, { size: 10, paid: NEW }], slots: [slot(1, "18:00", 120), slot(2, "18:00", 60, { day: "2027-01-28", type: "personal" })],
    bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2, games_held: 5, booked_at: kst("2027-01-19", "12:00") }] });
  const w = mk(), shown = async (x) => { let n = 0; for (const s of (await x.vouchers.load(S)).values()) n += s.packs.reduce((a, p) => a + p.left, 0) - s.debt; return n; };
  assert.equal(await shown(w), 10);
  const r = await w.done(21, { matches: 2 });
  assert.deepEqual([r.points, r.rule, r.pointsEarlier], [2, "per_match", 2]);
  assert.equal(await shown(w), 8);
});

test("5 원장이 고친 결제한 날은 등록한 날과 상관없이 쓴다 — 양쪽 다", async () => {
  const w = world({ ...PAIR, enroll: [{ size: 20, paid: "2027-01-08" }] });                        // 등록 1월 8일
  const fix = (date) => w.db.admin_audit.push({ id: 8000 + w.db.admin_audit.length, action: "voucher.paid_on", target: "lesson_enrollments:100", detail: { date } });
  const rule = async () => (await w.vouchers.plan({ studentId: S, trainerId: T, minutes: 120, matches: 2, day: D })).rule;
  assert.equal(await rule(), "per_match");
  fix("2027-01-10"); assert.equal(await rule(), "by_length");
  fix("2027-01-08"); assert.equal(await rule(), "per_match");
});
test("5 승인 전에 고친 결제한 날이 입금 알림보다 먼저다 — 등록된 뒤 직접 고친 것이 가장 나중", async () => {
  const w = world({ enroll: [{ size: 10, paid: "2027-01-12" }] });
  w.db.payment_requests.push({ id: 70, lesson_enrollment_id: 100, paid_on: "2027-01-12" });
  w.db.bank_alerts.push({ id: 1, match_kind: "payment_request", direction: "in", match_ref: 70, occurred_at: kst("2027-01-11", "10:00") });
  const pack = async () => (await w.vouchers.packsOf(w.db.lesson_enrollments))[0];
  assert.equal((await pack()).paidOn, "2027-01-11");
  w.db.admin_audit.push({ id: 7001, action: "payreq.paid_on", target: "payment_requests:70", detail: { date: "2027-01-08" } });
  assert.deepEqual([(await pack()).paidOn, (await pack()).old, (await pack()).paidFrom], ["2027-01-08", true, "owner"]);
  w.db.admin_audit.push({ id: 7002, action: "voucher.paid_on", target: "lesson_enrollments:100", detail: { date: "2027-01-10" } });
  assert.equal((await pack()).paidOn, "2027-01-10");
});

test("6 어느 칸에서 눌러도 앞 칸부터 닫는다 · 바로 적는 사이 끼어든 기록도 원장에게 알린다", async () => {
  for (const press of [21, 22]) {
    const order = [], w = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }], wrap: (d) => { const f = d.sbRpc; d.sbRpc = (fn, a) => { if (fn === "record_lesson_from_booking") order.push(a.p_booking_id); return f(fn, a); }; } });
    const r = await w.done(press, { matches: 3, pair: true });
    assert.deepEqual([order, r.points, r.pairClosed, w.st(21), w.st(22)], [[21, 22], C, true, "done", "done"]);
  }
  const w = world({ enroll: [{ size: 30, paid: NEW }], wrap: (d, db) => { const f = d.sbInsertMany; d.sbInsertMany = async (t, r) => { const v = await f(t, r); db.lesson_sessions.push({ ...v[0], id: 7777 }); return v; }; } });
  await w.g.direct({ staff: w.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3 });
  assert.deepEqual([w.told.length, w.told[0].twice, w.told[0].studentId], [1, true, S]);
});

test("7 둘째 칸을 닫다가 답이 끊기면 — 다시 누를 때 찾아서 원장에게 한 번 알린다", async () => {
  await silent(async () => {
    const cut = nth("answer lost", 2), w = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }], wrap: (d) => { const f = d.sbRpc; d.sbRpc = async (fn, a) => { const v = await f(fn, a); cut(fn === "record_lesson_from_booking"); return v; }; } });
    await w.done(21, { matches: 3 });
    await assert.rejects(w.done(22, { matches: 3, requestKey: "req-12345678" }));
    assert.equal(w.told.length, 0);
    for (let i = 0; i < 3; i++) assert.equal((await w.done(22, { matches: 3, requestKey: "req-12345678" })).stopped, "already_recorded");
    assert.deepEqual([w.told.length, w.told[0].lost, w.told[0].bookingId], [1, true, 22]);
  });
});

test("4 표시를 끝내 못 남기면 원장에게 한 번 알린다 — 완료 · 바로 적기", async () => {
  await silent(async () => {
    const w = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }] }); w.fail.audit = "group.session";
    await w.done(21, { matches: 3 });
    assert.deepEqual([w.spent(), w.told.length, w.told[0].unmarked, w.told[0].bookingId], [A, 1, true, 21]);
    const x = world({ enroll: [{ size: 30, paid: NEW }] }); x.fail.audit = "group.session";
    await x.g.direct({ staff: x.staff, trainerId: T, studentIds: [S], day: D, minutes: 120, matches: 3 });
    assert.deepEqual([x.spent(), x.told.length, x.told[0].unmarked, x.told[0].studentId], [A, 1, true, S]);
  });
});
test("4 취소한 기록이 있는 날 두 칸을 한 번에 닫다가 답이 끊기면 — 뒤 칸을 다시 누를 때 원장에게 한 번 알린다", async () => {
  await silent(async () => {
    const cut = nth("answer lost", 1);
    const w = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }], sessions: [{ played_at: D, games: 5 }, { played_at: D, games: -5, created_by: "void:500" }],
      wrap: (d) => { const f = d.sbRpc; d.sbRpc = async (fn, a) => { const v = await f(fn, a); cut(fn === "record_lesson_from_booking"); return v; }; } });
    await assert.rejects(w.done(22, { matches: 3, pair: true }));
    assert.deepEqual([w.st(21), w.st(22), w.told.length], ["done", "booked", 0]);
    for (let i = 0; i < 2; i++) assert.equal((await w.done(22, { matches: 3, pair: true })).stopped, "pair_not_found");
    assert.deepEqual([w.told.length, w.told[0].lost, w.told[0].bookingId], [1, true, 22]);
    // 처음부터 짝이 없는 칸이면 알리지 않는다
    const x = world({ slots: [PAIR.slots[1]], bookings: [PAIR.bookings[1]], enroll: [{ size: 30, paid: NEW }] });
    assert.deepEqual([(await x.done(22, { matches: 3, pair: true })).stopped, x.told.length], ["pair_not_found", 0]);
  });
});

test("9 같은 날 개인 레슨이 끝나 있어도 그룹 레슨을 완료할 수 있다 — 예약 완료 · 앱에서 바로 적기 둘 다", async () => {
  const day = { slots: [slot(1, "14:00", 60, { type: "personal" }), slot(2, "18:00", 120)], enroll: [{ size: 30, paid: NEW }] };
  const w = world({ ...day, bookings: [{ id: 21, slot_id: 1, status: "done" }, { id: 22, slot_id: 2 }], sessions: [{ played_at: D, games: 5 }] });
  assert.equal((await w.done(22, { matches: 3 })).points, A);
  assert.deepEqual([w.spent(), w.told.length], [5 + A, 0]);
  const x = world({ ...day, bookings: [{ id: 22, slot_id: 2 }], sessions: [{ played_at: D, games: 5 }] });
  x.db.admin_audit.push({ id: 1, action: "session.app_record", target: "x", detail: { kind: "personal", played_at: D, session_ids: [500] } });
  assert.equal((await x.done(22, { matches: 3 })).points, A);
});
test("9 확실하지 않으면 멈추고 예약마다 한 번만 알린다", async () => {
  const w = world({ slots: [slot(1, "14:00", 120), slot(2, "18:00", 120)], bookings: [{ id: 21, slot_id: 1, status: "done" }, { id: 22, slot_id: 2 }], sessions: [{ played_at: D, games: 5 }], enroll: [{ size: 30, paid: NEW }] });
  for (let i = 0; i < 3; i++) assert.equal((await w.done(22, { matches: 3 })).stopped, "same_day_unclear");
  assert.deepEqual([w.told.length, w.spent(), w.st(22)], [1, 5, "booked"]);
});

test("10 1월 9일부터 길이 없이 온 그룹 — 그날 예약의 길이를 쓰고 · 모르면 받지 않는다 · 1월 8일까지는 종전 그대로", async () => {
  const go = (w, day = D) => w.g.direct({ staff: w.staff, trainerId: T, studentIds: [S], day, matches: 9 }).then((r) => r.rows[0].plan.games, (e) => e.code);
  const enroll = [{ size: 30, paid: NEW }];
  assert.equal(await go(world({ enroll, slots: [slot(1, "18:00", 180)], bookings: [{ id: 21, slot_id: 1 }] })), B);
  assert.equal(await go(world({ ...PAIR, enroll })), C);
  const none = world({ enroll }); assert.equal(await go(none), "duration_required"); assert.equal(none.spent(), 0);
  assert.equal(await go(world({ enroll, slots: [slot(1, "10:00", 120), slot(2, "20:00", 120)], bookings: PAIR.bookings })), "duration_required");
  assert.equal(await go(world({ enroll: [{ size: 30, paid: OLD }], now: kst("2027-01-08", "23:00") }), "2027-01-08"), 9);
});

// ── 다시 확인한 보고서(2026-12-30)의 다 · 라 · 마 ──
const BOTH = [{ size: 5, paid: OLD }, { size: 30, paid: NEW }];
test("다 같은 날 더 늦게 시작하는 개인 레슨은 낮 그룹의 규칙에 끼어들지 않는다 — 잡아 둔 것 · 먼저 완료한 것 둘 다", async () => {
  const slots = (hm) => [slot(1, "14:00", 120), slot(2, hm, 60, { type: "personal" })];
  const held = (hm) => world({ slots: slots(hm), bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2, games_held: 5 }], enroll: BOTH });
  const done = (hm) => world({ slots: slots(hm), bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2, status: "done" }], sessions: [{ played_at: D, games: 5 }], enroll: BOTH });
  for (const make of [held, done]) {
    assert.equal((await make("20:00").done(21, { matches: 2 })).points, 2);                  // 저녁 레슨은 아직 안 쓴 것 — 옛 회차가 남아 있다
    assert.equal((await make("10:00").done(21, { matches: 2 })).points, A);                  // 오전 레슨이 옛 회차를 다 썼다
  }
});
test("라 돌려드린 회차와 무료 회차는 이미 끝난 수업에 쓰이지 않는다 — 다음 그룹이 옛 규칙대로 빠진다", async () => {
  for (const [type, paid] of [["return", OLD], ["free", "2027-01-08"]]) {
    const w = world({ slots: [slot(1, "14:00", 120)], bookings: [{ id: 21, slot_id: 1 }], enroll: [{ size: 10, paid: OLD }, { size: 10, paid: NEW }],
      sessions: [{ played_at: "2026-12-20", games: 10 }, { played_at: "2027-01-15", games: 5 }] });
    const at = kst("2027-01-19", "12:00");
    w.db.games_adjust_requests.push({ id: 60, student_id: S, trainer_id: T, kind: "compensation", remaining_delta: 5, status: "approved", decided_at: at, created_at: at });
    w.db.lesson_sessions.push({ id: 700, student_id: S, trainer_id: T, played_at: "2027-01-19", games: -5, created_by: "adjreq:60", created_at: at });
    await w.vouchers.saveGrant(60, { type, staff, date: paid, ...(type === "return" ? { enrollmentId: 100, paidOn: OLD } : {}) });
    assert.deepEqual((await packs(w)).map((p) => p[0]), [5, 5], type);                       // 1월 15일 수업은 새 회차에서 빠진 그대로
    assert.equal((await w.done(21, { matches: 2 })).points, 2, type);
  }
});
test("마 둘째 칸이 저장됐는지 모르면 예약을 다시 열지 않고 원장에게 알린다 — 다시 눌러도 더 빠지지 않는다", async () => {
  await silent(async () => {
    let blind = false;
    const w = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }], wrap: (d) => {
      const put = d.sbInsertMany, get = d.sbSelect;
      d.sbInsertMany = async (t, r) => { const v = await put(t, r); if (t === "lesson_sessions") { blind = true; throw new Error("answer lost"); } return v; };
      d.sbSelect = async (t, q) => { if (blind && t === "lesson_sessions") throw new Error("read lost"); return get(t, q); };
    } });
    await w.done(21, { matches: 3 });
    await w.done(22, { matches: 3 }).catch(() => {});
    assert.deepEqual([w.st(22), w.told.length, w.told[0]?.lost, w.spent()], ["done", 1, true, C]);
    blind = false;
    await w.done(22, { matches: 3 });
    assert.deepEqual([w.spent(), w.told.length], [C, 1]);
  });
});

// ── 무료 회차와 돌려드린 회차(약관 제6조의2) ──
const staff = { actorId: "o1", name: "원장" };
const grants = (w) => ownerGrants({ ...w.deps, vouchers: w.vouchers });
const packs = async (w) => (await w.vouchers.load(S)).get(T).packs.filter((p) => p.left > 0).map((p) => [p.left, p.paidOn, p.endsOn]);
test("무료로 드림 — 드린 날이 결제한 날 · 1월 9일부터는 6개월 · 1월 8일까지는 기간 없음", async () => {
  for (const [day, ends] of [["2027-01-09", "2027-07-09"], ["2027-01-20", "2027-07-20"], ["2027-01-08", null]]) {
    const w = world({ now: kst(day, "12:00") });
    w.db.students[0].merged_into = null; w.db.staff = [{ id: T, name: "원장", role: "owner" }];
    assert.equal((await grants(w).give({ studentId: S, trainerId: T, games: 3, reason: "가짜 이벤트", type: "free" }, { staff })).remainingAfter, 3);
    assert.deepEqual(await packs(w), [[3, day, ends]]);
  }
});
test("수업 문제로 돌려드림 — 원래 결제한 날을 따른다 · 끝나는 날을 미룬 것도 같이", async () => {
  const w = world({ enroll: [{ size: 10, paid: "2027-01-10" }], sessions: [{ played_at: "2027-01-15", games: 5 }], now: kst("2027-03-01", "12:00") });
  w.db.students[0].merged_into = null; w.db.staff = [{ id: T, name: "원장", role: "owner" }];
  const g = grants(w), body = { studentId: S, trainerId: T, games: 5, reason: "가짜 까닭", type: "return" };
  await assert.rejects(g.give(body, { staff }), (e) => e.code === "pick_payment");
  await assert.rejects(g.give({ ...body, type: undefined }, { staff }), (e) => e.code === "pick_type");
  assert.equal(w.db.games_adjust_requests.length, 0);
  assert.deepEqual((await g.payments(S)).map((p) => [p.enrollmentId, p.paidOn, p.endsOn]), [[100, "2027-01-10", "2027-07-10"]]);
  await g.give({ ...body, enrollmentId: 100 }, { staff });
  assert.deepEqual((await packs(w)).map((p) => p.slice(1)), [["2027-01-10", "2027-07-10"], ["2027-01-10", "2027-07-10"]]);
  w.db.admin_audit.push({ id: 9999999, action: "voucher.ends_on", target: "lesson_enrollments:100", detail: { date: "2027-08-31" } });
  assert.deepEqual((await packs(w)).map((p) => p[2]), ["2027-08-31", "2027-08-31"]);
});
test("표시를 못 남기면 회차를 넣지 않는다 · 답이 끊겨도 들어간 것은 들어갔다고 답한다", async () => {
  await silent(async () => {
    const w = world(); w.db.students[0].merged_into = null; w.db.staff = [{ id: T, name: "원장", role: "owner" }]; w.fail.audit = "voucher.grant";
    const body = { studentId: S, trainerId: T, games: 3, reason: "가짜 까닭", type: "free" };
    await assert.rejects(grants(w).give(body, { staff }), (e) => e.code === "unavailable");
    assert.deepEqual([w.spent(), w.db.games_adjust_requests[0].status], [0, "cancelled"]);
    const x = world({ wrap: (d) => { const f = d.sbRpc; d.sbRpc = async (fn, a) => { const v = await f(fn, a); if (fn === "decide_games_adjustment") throw new Error("answer lost"); return v; }; } });
    x.db.students[0].merged_into = null; x.db.staff = w.db.staff;
    assert.equal((await grants(x).give(body, { staff })).remainingAfter, null);
    assert.deepEqual([x.spent(), x.db.games_adjust_requests[0].status], [-3, "approved"]);
  });
});
test("먼저 들어간 회차는 나중에 고를 수 있다 — 드린 날은 넣은 날 · 안 고른 것은 그날까지 쓴 것으로 되돌아간다", async () => {
  const w = world({ enroll: [{ size: 10, paid: "2027-01-10" }], sessions: [{ played_at: "2027-01-15", games: 5 }, { played_at: "2027-02-10", games: 5 }], now: kst("2027-02-20", "12:00") });
  w.db.games_adjust_requests.push({ id: 60, student_id: S, trainer_id: T, kind: "compensation", remaining_delta: 2, status: "approved", target_session_id: null, decided_at: kst("2027-01-20", "12:00"), created_at: kst("2027-01-20", "12:00") });
  w.db.lesson_sessions.push({ id: 700, student_id: S, trainer_id: T, played_at: "2027-01-20", games: -2, created_by: "adjreq:60", created_at: kst("2027-01-20", "12:00") });
  assert.deepEqual(await packs(w), [[2, "2027-01-10", "2027-07-10"]]);
  await grants(w).mark(60, { type: "free" }, { staff });
  assert.deepEqual(await packs(w), [[2, "2027-01-20", "2027-07-20"]]);
});
test("이미 처리된 요청은 표시도 바꾸지 않는다", async () => {
  const w = world(); w.db.games_adjust_requests.push({ id: 61, student_id: S, trainer_id: T, remaining_delta: 2, status: "approved" });
  await assert.rejects(grants(w).approve(61, { type: "free" }, { staff }), (e) => e.code === "already_decided" && e.was === "approved");
  assert.equal(w.db.admin_audit.length, 0);
});

test("끝나는 날 직전 예약 — 예약하는 순간이 기준 · 7월 9일 23:59 에 7월 15일 수업은 되고 7월 10일 0시부터는 안 된다", async () => {
  for (const [day, hm, blocked] of [["2027-07-09", "23:59", false], ["2027-07-10", "00:00", true]]) {
    const w = world({ enroll: [{ size: 10, paid: NEW }], now: kst(day, hm) });
    assert.equal(await w.vouchers.endedFor({ studentId: S, trainerId: T, on: w.vouchers.today(), need: 5 }), blocked, day);
  }
  // 기간 안에 잡아 둔 수업은 끝난 뒤에 해도 그 묶음에서 빠진다
  const w = world({ enroll: [{ size: 10, paid: NEW }], slots: [slot(1, "18:00", 120, { day: "2027-07-15" })], bookings: [{ id: 21, slot_id: 1 }], now: kst("2027-07-15", "23:00") });
  assert.equal((await w.done(21, { matches: 3 })).points, A);
  assert.deepEqual(await packs(w), [[10 - A, "2027-01-09", "2027-07-09"]]);
});
