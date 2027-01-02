// node --test scripts/group-lessons-routes.test.cjs — 그룹 레슨 완료 · 미리보기 · 직접 적기 · 고치기의 앱 계약(§9.91.5 · §9.91.6)
//   진짜 라우트를 가짜 DB(group-world.cjs) 위에 띄운다. 날짜는 오늘 기준이다(기록하기는 7일 전까지만 받는다). 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const { up, closeAll, at, DAY, PAIR, T, S } = require("./group-routes-world.cjs");
test.after(closeAll);
const [A, B, C] = require("../lesson-rules.js").GROUP_P.map((g) => g.games);   // 2 · 3 · 4시간 회차 — 숫자가 바뀌어도 시험이 따라간다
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
  assert.deepEqual([a.json.games, a.json.outcome, b.json.games, w.spent()], [4, "recorded", C - 4, C]);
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
  assert.deepEqual(p.json.rows.map((r) => [r.points, r.maxPoints, r.recordedToday]), [[B, B, false], [B, B, false]]);
  const r = await w.call(T, "/lessons", "POST", { ...body, previewKey: p.json.previewKey, requestKey: "lesson-000001" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.recorded.map((x) => [x.games, x.points, x.gamesPlayed, x.durationMin]), [[B, B, 12, 180], [B, B, 12, 180]]);
  assert.equal((await w.call(T, "/lessons", "POST", { ...body, requestKey: "lesson-000001" })).json.repeated, true);
  assert.equal((await w.call(T, "/lessons", "POST", body)).json.error.code, "already_recorded_today");
  assert.equal(w.spent(), B + B);
  const [row] = (await w.call(T, `/students/${w.ST(S)}/lessons`)).json.lessons;
  assert.deepEqual([row.kind, row.games, row.points, row.gamesPlayed, row.durationMin], ["group", B, B, 12, 180]);
  // 고치기 — 판수를 5 로 바꾸면 그때 규칙으로 5P · 판수와 길이가 새 줄에 이어진다
  const fix = await w.call(T, `/lessons/${row.sessionId}/correct`, "POST", { games: 5, reason: "판수 틀림" });
  assert.equal(fix.status, 200, JSON.stringify(fix.json));
  assert.deepEqual([fix.json.recorded.games, fix.json.recorded.gamesPlayed, fix.json.recorded.durationMin, w.spent()], [5, 5, 180, B + 5]);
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
test("사 음성 초안의 「맞음」 — 같은 날 그룹이 먼저 끝났어도 개인 회차가 따로 빠진다 · 두 번 눌러도 한 번", async () => {
  const day = { slots: [{ ...PAIR.slots[0] }, { id: 2, slot_start: at(18), duration_min: 60, lesson_type: "personal" }], bookings: [PAIR.bookings[0], { id: 22, slot_id: 2, games_held: 5 }], enroll: [{ size: 30, paid: "2026-12-01" }], spans: talk(18, 19) };
  const w = await up(day);
  assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 })).status, 200);
  const r = await w.call(T, `/trainer/voice-drafts/${w.B(22)}/accept`, "POST");
  assert.deepEqual([r.status, w.spent(), w.st(22)], [200, 8, "done"], JSON.stringify(r.json));
  assert.equal((await w.call(T, `/trainer/voice-drafts/${w.B(22)}/accept`, "POST")).status, 409);
  assert.equal(w.spent(), 8);
});
test("2 고치기 라우트 — 3판 + 9판에서 9 → 8 · 3 → 5 는 4시간 최대 · 9 → 1 은 합 4 · 다른 칸이 더 썼으면 다시 나눈다", async () => {
  const live = (w) => { const gone = new Set(w.db.lesson_sessions.filter((r) => String(r.created_by).startsWith("void:")).map((r) => Number(r.created_by.split(":")[1]))); return w.db.lesson_sessions.filter((r) => r.games > 0 && !gone.has(r.id)); };
  for (const [which, to, sum, n] of [[1, 8, C, 2], [0, 5, C, 2], [1, 1, 4, 2]]) {
    const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }] });
    await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 }); await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 9 });
    const r = await w.call(T, `/lessons/${w.SE(live(w)[which].id)}/correct`, "POST", { games: to, reason: "가짜 까닭" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([w.spent(), live(w).length], [sum, n]);
  }
  // 첫 칸 9판(2시간 최대) + 둘째 칸 1판(4시간 최대까지 나머지) → 첫 칸을 1판으로 고치면 합 2판인데 둘째가 더 썼다 → 1 + 1 로 다시 나눈다
  const w = await up({ ...PAIR, enroll: [{ size: 30, paid: "2026-12-01" }] });
  await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 9 }); await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 1 });
  assert.equal(w.spent(), C);
  const r = await w.call(T, `/lessons/${w.SE(live(w)[0].id)}/correct`, "POST", { games: 1, reason: "가짜 까닭" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([w.spent(), live(w).length, r.json.recorded.points, r.json.recorded.pairChanged], [2, 2, 1, true]);
});
test("9 그룹이 먼저 끝난 날의 개인 레슨 완료 — 개인 회차도 따로 빠진다", async () => {
  const w = await up({ slots: [{ ...PAIR.slots[0] }, { id: 2, slot_start: at(18), duration_min: 60, lesson_type: "personal" }], bookings: [PAIR.bookings[0], { id: 22, slot_id: 2, games_held: 5 }], enroll: [{ size: 30, paid: "2026-12-01" }] });
  assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 })).status, 200);
  const r = await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 5 });
  assert.deepEqual([r.status, r.json.outcome, w.spent(), w.st(22)], [200, "recorded", 8, "done"]);
});
test("4 그룹이 먼저 끝난 날 개인 완료의 답이 끊기면 — 원장에게 한 번 알린다 · 진짜 끝난 예약을 다시 누르면 안 알린다", async () => {
  const day = { slots: [{ ...PAIR.slots[0] }, { id: 2, slot_start: at(18), duration_min: 60, lesson_type: "personal" }], bookings: [PAIR.bookings[0], { id: 22, slot_id: 2, games_held: 5 }], enroll: [{ size: 30, paid: "2026-12-01" }] };
  const err = console.error; console.error = () => {};
  try {
    let n = 0;
    const w = await up({ ...day, wrap: (d) => { const f = d.sbRpc; d.sbRpc = async (fn, a) => { const v = await f(fn, a); if (fn === "record_lesson_from_booking" && a.p_booking_id === 22 && !n++) throw new Error("answer lost"); return v; }; } });
    await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 });
    assert.ok((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 5 })).status >= 500);
    for (let i = 0; i < 2; i++) assert.equal((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 5 })).status, 409);
    assert.deepEqual([w.st(22), w.spent(), w.told.length, w.told[0].lost, w.told[0].bookingId], ["done", 3, 1, true, 22]);
  } finally { console.error = err; }
  const ok = await up(day);
  await ok.call(T, `/bookings/${ok.B(21)}/complete`, "POST", { games: 3 });
  for (const s of [200, 409]) assert.equal((await ok.call(T, `/bookings/${ok.B(22)}/complete`, "POST", { games: 5 })).status, s);
  assert.deepEqual([ok.spent(), ok.told.length], [8, 0]);
});
test("고친 개인 레슨은 옛 줄의 표시를 이어받는다 — 길이만 · 날짜만 · 두 번 · 예약으로 끝난 것도 같은 날 그룹이 따로 빠진다", async () => {
  const before = new Date(Date.parse(`${DAY}T12:00:00+09:00`) - 86400_000).toISOString().slice(0, 10);
  const last = (w) => w.db.lesson_sessions.filter((r) => r.games > 0 && !String(r.created_by).startsWith("void:")).at(-1).id;
  const fix = async (w, body) => { const r = await w.call(T, `/lessons/${w.SE(last(w))}/correct`, "POST", { reason: "가짜 까닭", ...body }); assert.equal(r.status, 200, JSON.stringify(r.json)); };
  const group = async (w, sum, why) => {
    const r = await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 3 });
    assert.deepEqual([r.status, w.spent(), w.st(22)], [200, sum, "done"], why + JSON.stringify(r.json));
  };
  const day = { slots: [{ ...PAIR.slots[1] }], bookings: [PAIR.bookings[1]], enroll: [{ size: 30, paid: "2026-12-01" }] };
  const write = (w, playedAt) => w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "personal", durationMin: 60, playedAt });
  // 옛 서버가 남긴 고침 이력에는 kind 가 없다 — 이력만으로도 이어받아야 한다
  for (const old of [false, true]) {
    const strip = (w) => { if (old) for (const a of w.db.admin_audit) if (a.action === "session.correct") delete a.detail.kind; };
    let w = await up(day); await write(w, DAY); await fix(w, { durationMin: 90 }); strip(w); await group(w, 8 + 3, "길이만 ");
    w = await up(day); await write(w, before); await fix(w, { playedAt: DAY }); strip(w); await group(w, 5 + 3, "날짜만 ");
    w = await up(day); await write(w, before); await fix(w, { durationMin: 90 }); await fix(w, { playedAt: DAY }); strip(w); await group(w, 8 + 3, "두 번 ");
  }
  // 개인 예약을 「완료」한 줄을 고친 날
  const w = await up({ slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }, PAIR.slots[1]], bookings: PAIR.bookings, enroll: [{ size: 30, paid: "2026-12-01" }] });
  assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 5 })).status, 200);
  await fix(w, { durationMin: 90 }); await group(w, 8 + 3, "예약 ");
});
test("9 예약 없이 개인으로 적으면 같은 날 그룹 예약은 열어 둔다", async () => {
  const w = await up({ slots: [{ ...PAIR.slots[1] }], bookings: [PAIR.bookings[1]], enroll: [{ size: 30, paid: "2026-12-01" }] });
  const r = await w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "personal", games: 5, playedAt: DAY });
  assert.deepEqual([r.status, w.st(22), w.spent()], [200, "booked", 5], JSON.stringify(r.json));
  assert.equal((await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 3 })).status, 200);
  assert.equal(w.spent(), 8);
});

// ── 항목 1158: 같은 날 개인 · 그룹 전 순서 · 고침 · 끊김 · 4시간 한 칸 남음 ──
test("1158-1 예약 없이 그룹을 적으면 같은 날 개인 예약은 열어 두고, 그룹 예약만 닫는다", async () => {
  // 개인 예약만 열린 날 그룹 직접 적기 → 개인 예약은 그대로 · 뒤이어 개인 완료 시 합 8(3+5)
  const w = await up({ slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }], bookings: [{ id: 21, slot_id: 1, games_held: 5 }], enroll: [{ size: 30, paid: "2026-12-01" }] });
  const g = await w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "group", durationMin: 120, games: 3, playedAt: DAY });
  assert.deepEqual([g.status, w.st(21), w.spent(), w.told.length], [200, "booked", 3, 0], JSON.stringify(g.json));
  const p = await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 5 });
  assert.deepEqual([p.status, p.json.outcome, w.st(21), w.spent(), w.told.length], [200, "recorded", "done", 8, 0], JSON.stringify(p.json));
  // 개인 예약과 그룹 예약이 둘 다 열린 날 그룹 직접 적기 → 그룹 예약만 닫고 개인 예약은 남긴다
  const both = await up({
    slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }, { id: 2, slot_start: at(18), duration_min: 120, lesson_type: "participate" }],
    bookings: [{ id: 21, slot_id: 1, games_held: 5 }, { id: 22, slot_id: 2 }],
    enroll: [{ size: 30, paid: "2026-12-01" }],
  });
  const g2 = await both.call(T, "/lessons", "POST", { studentIds: [both.ST(S)], kind: "group", durationMin: 120, games: 3, playedAt: DAY });
  assert.deepEqual([g2.status, both.st(21), both.st(22), both.spent()], [200, "booked", "done", 3], JSON.stringify(g2.json));
  const p2 = await both.call(T, `/bookings/${both.B(21)}/complete`, "POST", { games: 5 });
  assert.deepEqual([p2.status, both.st(21), both.spent(), both.told.length], [200, "done", 8, 0], JSON.stringify(p2.json));
});

test("1158 같은 날 개인과 그룹을 어떤 순서로 적어도 회차가 정확히 빠지고 알림이 없다", async () => {
  const mk = () => up({
    slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }, { id: 2, slot_start: at(18), duration_min: 120, lesson_type: "participate" }],
    bookings: [{ id: 21, slot_id: 1, games_held: 5 }, { id: 22, slot_id: 2 }],
    enroll: [{ size: 30, paid: "2026-12-01" }],
  });
  const pDone = (w) => w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 5 });
  const gDone = (w) => w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 3 });
  const pDir = (w, sameDayOk = false) => w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "personal", durationMin: 60, playedAt: DAY, ...(sameDayOk ? { sameDayOk: true } : {}) });
  const gDir = (w, sameDayOk = false) => w.call(T, "/lessons", "POST", { studentIds: [w.ST(S)], kind: "group", durationMin: 120, games: 3, playedAt: DAY, ...(sameDayOk ? { sameDayOk: true } : {}) });
  const orders = [
    ["개인완료→그룹완료", (w) => pDone(w), (w) => gDone(w)],
    ["그룹완료→개인완료", (w) => gDone(w), (w) => pDone(w)],
    ["개인직접→그룹완료", (w) => pDir(w), (w) => gDone(w)],
    ["그룹직접→개인완료", (w) => gDir(w), (w) => pDone(w)],
    ["개인완료→그룹직접", (w) => pDone(w), (w) => gDir(w, true)],
    ["그룹완료→개인직접", (w) => gDone(w), (w) => pDir(w, true)],
    ["개인직접→그룹직접", (w) => pDir(w), (w) => gDir(w, true)],
    ["그룹직접→개인직접", (w) => gDir(w), (w) => pDir(w, true)],
  ];
  for (const [label, first, second] of orders) {
    const w = await mk();
    const r1 = await first(w), r2 = await second(w);
    assert.deepEqual([r1.status, r2.status, w.spent(), w.st(21), w.st(22), w.told.length], [200, 200, 8, "done", "done", 0], `${label} ${JSON.stringify([r1.json, r2.json])}`);
  }
});

test("1158-2 개인+그룹 끝난 날의 개인을 날짜만 옮겨도 · 9번 날짜 고쳐도 그룹 예약을 닫지 않고 정확히 빠진다 · 종류를 모르면 멈추고 원장 알림", async () => {
  const prevDay = (n) => new Date(Date.parse(`${DAY}T12:00:00+09:00`) - n * 86400_000).toISOString().slice(0, 10);
  const atDay = (d, h) => new Date(Date.parse(`${d}T${String(h).padStart(2, "0")}:00:00+09:00`)).toISOString();
  const lastLive = (w) => w.db.lesson_sessions.filter((r) => r.games > 0 && !String(r.created_by).startsWith("void:")).at(-1).id;
  // (a) Day1 에 개인 + 그룹 모두 완료 → 개인을 날짜만 바꿔 그룹 예약이 열린 Day2 로 옮김
  const d1 = prevDay(1);
  const w1 = await up({
    slots: [
      { id: 1, slot_start: atDay(d1, 14), duration_min: 60, lesson_type: "personal" },
      { id: 2, slot_start: atDay(d1, 18), duration_min: 120, lesson_type: "participate" },
      { id: 3, slot_start: at(18), duration_min: 120, lesson_type: "participate" },
    ],
    bookings: [{ id: 21, slot_id: 1, games_held: 5 }, { id: 22, slot_id: 2 }, { id: 23, slot_id: 3 }],
    enroll: [{ size: 30, paid: "2026-12-01" }],
  });
  assert.equal((await w1.call(T, `/bookings/${w1.B(21)}/complete`, "POST", { games: 5 })).status, 200);
  const pId = lastLive(w1);
  assert.equal((await w1.call(T, `/bookings/${w1.B(22)}/complete`, "POST", { games: 3 })).status, 200);
  const mv = await w1.call(T, `/lessons/${w1.SE(pId)}/correct`, "POST", { playedAt: DAY, reason: "날짜 정정" });
  assert.deepEqual([mv.status, w1.st(23)], [200, "booked"], JSON.stringify(mv.json));
  const g2 = await w1.call(T, `/bookings/${w1.B(23)}/complete`, "POST", { games: 3 });
  assert.deepEqual([g2.status, w1.spent(), w1.st(23), w1.told.length], [200, 11, "done", 0], JSON.stringify(g2.json));

  // (b) 바로 적은 개인 레슨을 날짜만 9번 고쳐 그룹 예약이 열린 날로 옮겨도 그룹 예약이 남고 합이 맞는다
  const w2 = await up({ slots: [{ id: 1, slot_start: at(18), duration_min: 120, lesson_type: "participate" }], bookings: [{ id: 21, slot_id: 1 }], enroll: [{ size: 30, paid: "2026-12-01" }] });
  assert.equal((await w2.call(T, "/lessons", "POST", { studentIds: [w2.ST(S)], kind: "personal", durationMin: 60, playedAt: prevDay(3) })).status, 200);
  for (let i = 0; i < 9; i++) {
    const targetDay = i === 8 ? DAY : prevDay((i % 2) + 1);
    const r = await w2.call(T, `/lessons/${w2.SE(lastLive(w2))}/correct`, "POST", { playedAt: targetDay, reason: "날짜 정정" });
    assert.equal(r.status, 200, `step ${i}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(w2.st(21), "booked");
  const g3 = await w2.call(T, `/bookings/${w2.B(21)}/complete`, "POST", { games: 3 });
  assert.deepEqual([g3.status, w2.spent(), w2.st(21), w2.told.length], [200, 8, "done", 0], JSON.stringify(g3.json));

  // (c) 종류를 알 수 없는 옛 줄을 날짜만 바꿔 그룹 예약이 열린 날로 옮기면 그룹 예약을 닫지 않고, 그룹 완료 때 멈추고 원장에게 알린다
  const w3 = await up({
    slots: [{ id: 1, slot_start: at(18), duration_min: 120, lesson_type: "participate" }],
    bookings: [{ id: 21, slot_id: 1 }],
    sessions: [{ id: 500, played_at: prevDay(1), games: 5, created_by: "bot_legacy" }],
    enroll: [{ size: 30, paid: "2026-12-01" }],
  });
  const mv3 = await w3.call(T, `/lessons/${w3.SE(500)}/correct`, "POST", { playedAt: DAY, reason: "날짜 정정" });
  assert.deepEqual([mv3.status, w3.st(21)], [200, "booked"], JSON.stringify(mv3.json));
  const stop = await w3.call(T, `/bookings/${w3.B(21)}/complete`, "POST", { games: 3 });
  assert.deepEqual([stop.status, stop.json.error.code, w3.st(21), w3.spent(), w3.told.length], [409, "same_day_unclear", "booked", 5, 1]);
});

test("1158-3 취소한 기록만 있는 날 개인 완료 답이 끊기면 원장에게 알린다 · 이미 끝난 뒤 취소한 예약을 다시 눌러도 거짓 알림 없음", async () => {
  const err = console.error; console.error = () => {};
  try {
    let n = 0;
    const w = await up({
      slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }],
      bookings: [{ id: 21, slot_id: 1, games_held: 5 }],
      sessions: [{ id: 500, played_at: DAY, games: 5 }, { id: 501, played_at: DAY, games: -5, created_by: "void:500" }],
      enroll: [{ size: 30, paid: "2026-12-01" }],
      wrap: (d) => { const f = d.sbRpc; d.sbRpc = async (fn, a) => { const v = await f(fn, a); if (fn === "record_lesson_from_booking" && a.p_booking_id === 21 && !n++) throw new Error("answer lost"); return v; }; },
    });
    assert.ok((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 5 })).status >= 500);
    assert.deepEqual([w.st(21), w.spent(), w.told.length, w.told[0].lost, w.told[0].bookingId], ["done", 0, 1, true, 21]);
  } finally { console.error = err; }
  // 이미 정상 완료 후 취소한 예약을 다시 누른 경우(already: "done")는 거짓 알림 없음
  const ok = await up({
    slots: [{ id: 1, slot_start: at(14), duration_min: 60, lesson_type: "personal" }],
    bookings: [{ id: 21, slot_id: 1, status: "done", games_held: 5 }],
    sessions: [{ id: 500, played_at: DAY, games: 5 }, { id: 501, played_at: DAY, games: -5, created_by: "void:500" }],
    enroll: [{ size: 30, paid: "2026-12-01" }],
  });
  assert.equal((await ok.call(T, `/bookings/${ok.B(21)}/complete`, "POST", { games: 5 })).status, 409);
  assert.equal(ok.told.length, 0);
});

test("1158-4 표시가 빠진 그룹 기록이 있는 날 개인 완료가 0회로 닫히면 원장에게 알린다", async () => {
  const err = console.error; console.error = () => {};
  try {
    const w = await up({
      slots: [{ id: 1, slot_start: at(14), duration_min: 120, lesson_type: "participate" }, { id: 2, slot_start: at(18), duration_min: 60, lesson_type: "personal" }],
      bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2, games_held: 5 }],
      enroll: [{ size: 30, paid: "2026-12-01" }],
    });
    w.fail.audit = "group.session";
    assert.equal((await w.call(T, `/bookings/${w.B(21)}/complete`, "POST", { games: 3 })).status, 200);
    w.fail.audit = null;
    assert.deepEqual([w.told.length, w.told[0].unmarked], [1, true]);
    const p = await w.call(T, `/bookings/${w.B(22)}/complete`, "POST", { games: 5 });
    assert.deepEqual([p.status, p.json.error.code, w.st(22), w.told.length, w.told[1].lost, w.told[1].bookingId], [409, "already_recorded", "done", 2, true, 22]);
  } finally { console.error = err; }
});

test("1158 4시간 그룹 레슨 — 한 칸만 예약하면 POST /bookings · GET /availability · GET /summary · 트레이너 /slots 가 한 칸 남음을 알리고, 두 칸 다 잡으면 사라진다", async () => {
  const fut = new Date(Date.now() + 3 * 86400_000 + 9 * 3600_000).toISOString().slice(0, 10);
  const fAt = (h) => new Date(Date.parse(`${fut}T${String(h).padStart(2, "0")}:00:00+09:00`)).toISOString();
  const w = await up({
    slots: [
      { id: 1, slot_start: fAt(14), duration_min: 120, lesson_type: "participate" },
      { id: 2, slot_start: fAt(16), duration_min: 120, lesson_type: "participate" },
    ],
    bookings: [],
    enroll: [{ size: 30, paid: "2026-12-01" }],
    trainer: T,
  });
  // 앞 칸만 예약 → POST /bookings 응답에 pairRemaining 포함
  const b1 = await w.callStudent(S, "/bookings", "POST", { slotId: w.SL(1) });
  assert.equal(b1.status, 200, JSON.stringify(b1.json));
  assert.deepEqual([b1.json.pairRemaining.slotId, b1.json.pairRemaining.durationMin, b1.json.pairRemaining.totalDurationMin, b1.json.pairRemaining.seatsLeft, b1.json.pairRemaining.bookable],
    [w.SL(2), 120, 240, 4, true]);
  assert.match(b1.json.pairRemaining.message, /한 칸만 예약/);
  // GET /availability → 내 예약 칸(1번)에 pairRemaining 포함
  const av1 = await w.callStudent(S, "/availability?days=14");
  assert.equal(av1.status, 200, JSON.stringify(av1.json));
  const s1 = av1.json.slots.find((x) => x.id === w.SL(1)), s2 = av1.json.slots.find((x) => x.id === w.SL(2));
  assert.equal(s1.pairRemaining.slotId, w.SL(2));
  assert.equal(s1.pairRemaining.bookable, true);
  assert.equal(s2.pairRemaining, undefined);
  // GET /summary → nextBooking.pairRemaining 포함
  const sum1 = await w.callStudent(S, "/summary");
  assert.equal(sum1.status, 200, JSON.stringify(sum1.json));
  assert.equal(sum1.json.nextBooking.pairRemaining.slotId, w.SL(2));
  // 트레이너 GET /slots → 해당 예약에 pairRemaining 포함
  const ts1 = await w.call(T, "/slots?days=14");
  assert.equal(ts1.status, 200, JSON.stringify(ts1.json));
  assert.equal(ts1.json.slots[0].bookings[0].pairRemaining.slotId, w.SL(2));
  // 뒤 칸도 예약 → 모든 응답에서 pairRemaining 사라짐
  const b2 = await w.callStudent(S, "/bookings", "POST", { slotId: w.SL(2) });
  assert.deepEqual([b2.status, b2.json.pairRemaining], [200, undefined], JSON.stringify(b2.json));
  const av2 = await w.callStudent(S, "/availability?days=14");
  assert.ok(av2.json.slots.every((x) => x.pairRemaining === undefined));
  const sum2 = await w.callStudent(S, "/summary");
  assert.equal(sum2.json.nextBooking.pairRemaining, undefined);
  const ts2 = await w.call(T, "/slots?days=14");
  assert.ok(ts2.json.slots.every((sl) => sl.bookings.every((bk) => bk.pairRemaining === undefined)));
  // 트레이너 대신 넣기로 다른 학생(11)에게 뒤 칸만 넣어도 앞 칸 남음을 알린다
  const tr = await w.call(T, `/slots/${w.SL(2)}/bookings`, "POST", { studentId: w.ST(11) });
  assert.equal(tr.status, 200, JSON.stringify(tr.json));
  assert.equal(tr.json.pairRemaining.slotId, w.SL(1));
  assert.equal(tr.json.pairRemaining.bookable, true);
});
