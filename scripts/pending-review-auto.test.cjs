// node --test scripts/pending-review-auto.test.cjs — 「완료 확인 필요」 자동 정리 · 가짜 DB(운영 DB 안 씀 · 실 DM 안 보냄)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../pending-review-auto.cjs");

const H = 3600_000, D = 86400_000;
const iso = (ms) => new Date(ms).toISOString();
const START = Date.parse("2026-12-08T13:00:00Z");                 // KST 12/8 22:00
const slot = (id, startMs, o = {}) => ({ id, trainer_id: 2, slot_start: iso(startMs), duration_min: 60, lesson_type: "personal", ...o });
const bk = (id, slotId, o = {}) => ({ id, slot_id: slotId, student_id: 10, status: "pending_review", span_head_id: null, ...o });
const ses = (id, playedAt, o = {}) => ({ id, student_id: 10, trainer_id: 2, played_at: playedAt, games: 5, created_by: "portal", memo: null, ...o });

// ── A ──
test("A — 시작 + 3시간 경계: 2:59:59 는 손대지 않고 3:00 부터 대상", () => {
  const slots = new Map([[1, slot(1, START)]]);
  const sessions = [ses(900, "2026-12-08")];
  assert.deepEqual(P.plan([bk(11, 1)], slots, sessions, [], {}, START + 3 * H - 1000), { done: [], ask: [], expire: [] });
  const p = P.plan([bk(11, 1)], slots, sessions, [], {}, START + 3 * H);
  assert.deepEqual(p.done.map((d) => [d.bookingId, d.sessionId]), [[11, 900]]);
});

test("A — 매칭 ±3일 경계(KST 날짜): 3일 차이는 맞고 4일 차이는 안 맞음 · 다른 학생 · 다른 트레이너는 안 맞음", () => {
  const slots = new Map([[1, slot(1, START)]]);
  const now = START + 4 * D;
  for (const [day, ok] of [["2026-12-05", true], ["2026-12-11", true], ["2026-12-04", false], ["2026-12-12", false]]) {
    const p = P.plan([bk(11, 1)], slots, [ses(900, day)], [], {}, now);
    assert.equal(p.done.length, ok ? 1 : 0, day);
  }
  assert.equal(P.plan([bk(11, 1)], slots, [ses(900, "2026-12-08", { student_id: 11 })], [], {}, now).done.length, 0);
  assert.equal(P.plan([bk(11, 1)], slots, [ses(900, "2026-12-08", { trainer_id: 3 })], [], {}, now).done.length, 0);
  // 칸 날짜는 KST — UTC 12/8 15:30 = KST 12/9 00:30 → 12/12 는 3일 차이라 맞는다
  const late = new Map([[1, slot(1, Date.parse("2026-12-08T15:30:00Z"))]]);
  assert.equal(P.plan([bk(11, 1)], late, [ses(900, "2026-12-12")], [], {}, now + D).done.length, 1);
});

// 짝짓기 도우미 — 예약 id 별 결과를 문자열로("done:기록" · 묻는 까닭)
const T0 = START + 20 * D;
const day = (n) => iso(START + n * D).slice(0, 10);
function judge(books, slotRows, sessions, others = [], st = {}) {
  const p = P.plan(books, new Map(slotRows.map((x) => [x.id, x])), sessions, others, st, T0);
  return Object.fromEntries([...p.done.map((d) => [d.bookingId, `done:${d.sessionId}`]), ...p.ask.map((a) => [a.bookingId, a.why])]);
}

test("1 — 다른 완료 예약이 쓴 기록은 못 씀(그 날짜에 완료 예약이 있음) · 안 쓴 기록이 따로 있으면 그쪽에 맞춤", () => {
  const slots = [slot(1, START), slot(2, START + 2 * D)];
  const others = [bk(20, 2, { status: "done" })];
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2))], others), { 11: "used" });
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2)), ses(901, day(-1))], others), { 11: "done:901" });
  // 완료 예약이 다른 학생 · 다른 트레이너 것이면 상관없다
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2))], [bk(20, 2, { status: "done", student_id: 77 })]), { 11: "done:900" });
  assert.deepEqual(judge([bk(11, 1)], [slot(1, START), slot(2, START + 2 * D, { trainer_id: 3 })], [ses(900, day(2))], others), { 11: "done:900" });
  // 직강 · 상담 칸은 수업 기록을 쓰지 않는다
  for (const lesson_type of ["course", "consult"]) {
    assert.deepEqual(judge([bk(11, 1)], [slot(1, START), slot(2, START + 2 * D, { lesson_type })], [ses(900, day(2))], others), { 11: "done:900" }, lesson_type);
  }
});

test("1 — 애매하면 묻는다: 제 날짜 기록이 없는 완료 예약이 옆에 있음 · 그 날짜에 아직 열린 예약이 있음 · 후보 기록이 둘", () => {
  const slots = [slot(1, START), slot(2, START + 3 * D), slot(3, START + 2 * D)];
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2))], [bk(20, 2, { status: "done" })]), { 11: "ambiguous" });
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2))], [bk(20, 3, { status: "booked" })]), { 11: "ambiguous" });
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(1)), ses(901, day(2))]), { 11: "ambiguous" });
  // 옆 완료 예약의 기록을 이 작업이 전에 맞춰 뒀으면 애매하지 않다
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(2)), ses(901, day(4))], [bk(20, 2, { status: "done" })], { done: { 20: { sessionId: 901 } } }), { 11: "done:900" });
});

test("1 — 이 작업이 전에 맞춘 기록은 다시 안 씀(30일이 지나도) · 닫다 만 줄은 예약이 열려 있으면 다시 본다", () => {
  const slots = [slot(1, START)];
  const old = { at: iso(START - 60 * D), sessionId: 900 };
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(0))], [], { done: { 5: old } }), { 11: "used" });
  assert.equal(P.prune({ done: { 5: old } }, T0).done[5].sessionId, 900);
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(0))], [], { done: { 11: { at: iso(START), sessionId: 900, closing: true } } }), { 11: "done:900" });
  assert.deepEqual(judge([bk(11, 1)], slots, [ses(900, day(0))], [], { done: { 5: { ...old, closing: true } } }), { 11: "used" });
});

test("1 — 두 예약이 기록 하나를 두고 겨루면 둘 다 묻는다 · 날짜가 딱 맞는 짝은 먼저 정해진다 · 줄 순서와 무관", () => {
  const perms = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  const same = (books, slots, sessions, want) => {
    for (const b of perms(books)) for (const x of perms(sessions)) assert.deepEqual(judge(b, slots, x), want);
  };
  same([bk(11, 1), bk(12, 1)], [slot(1, START)], [ses(900, day(0))], { 11: "ambiguous", 12: "ambiguous" });
  same([bk(11, 1), bk(12, 2)], [slot(1, START), slot(2, START + 2 * D)], [ses(900, day(1))], { 11: "ambiguous", 12: "ambiguous" });
  same([bk(11, 1), bk(12, 2)], [slot(1, START), slot(2, START + 2 * D)], [ses(900, day(2))], { 11: "used", 12: "done:900" });
  same([bk(11, 1), bk(12, 2), bk(13, 3)], [slot(1, START), slot(2, START + D), slot(3, START + 2 * D)],
    [ses(900, day(0)), ses(901, day(2)), ses(902, day(3))], { 11: "done:900", 12: "done:902", 13: "done:901" });
  // 기록 번호 하나가 두 예약에 가는 일은 없다
  const p = P.plan([bk(11, 1), bk(12, 1)], new Map([[1, slot(1, START)]]), [ses(900, day(0)), ses(901, day(0))], [], {}, T0);
  assert.equal(new Set(p.done.map((d) => d.sessionId)).size, p.done.length);
  assert.equal(p.done.length, 0);
});

test("4 — 437 · 442 칸은 맞는 기록이 있어도 완료하지 않고 묻는다 · 다른 칸은 그대로", () => {
  assert.deepEqual([...P.ASK_FIRST_SLOTS], [437, 442]);
  const slots = [slot(437, START), slot(442, START + 8 * D), slot(443, START + 14 * D)];
  assert.deepEqual(judge([bk(11, 437), bk(12, 442), bk(13, 443)], slots, [ses(900, day(0)), ses(901, day(8)), ses(902, day(14))]),
    { 11: "ask_first", 12: "ask_first", 13: "done:902" });
  assert.deepEqual(judge([bk(11, 437)], slots, []), { 11: "no_record" });
});

test("A — 수업이 아닌 행(판수 조정 · 정정 · 0 이하 · 취소한 기록)에는 안 맞춤 · 되살린 기록에는 맞춤", () => {
  const slots = new Map([[1, slot(1, START)]]);
  const run = (sessions) => P.plan([bk(11, 1)], slots, sessions, [], {}, START + D);
  const voided = [ses(900, "2026-12-08"), ses(901, "2026-12-08", { games: -5, created_by: "void:900" })];
  for (const rows of [
    [ses(900, "2026-12-08", { created_by: "adjreq:29" })],
    [ses(900, "2026-12-08", { memo: "정정: 5판" })],
    [ses(900, "2026-12-08", { games: 0 })],
    voided,
  ]) {
    const p = run(rows);
    assert.equal(p.done.length, 0);
    assert.equal(p.ask.length, 1);
  }
  assert.deepEqual(run([...voided, ses(902, "2026-12-08", { created_by: "void:900:rev" })]).done.map((d) => d.sessionId), [900]);
  // 조정 행이 더 가까워도 진짜 수업 기록을 고른다
  assert.deepEqual(run([ses(900, "2026-12-08", { created_by: "adjreq:29" }), ses(901, "2026-12-10")]).done.map((d) => d.sessionId), [901]);
});

test("A — 대상 아님: 꼬리 줄 · 이미 닫힌 상태 · 테스트 계정 · 칸 없음", () => {
  const slots = new Map([[1, slot(1, START)]]);
  const s = [ses(900, "2026-12-08"), ses(901, "2026-12-08", { student_id: 106 })];
  const books = [bk(11, 1, { span_head_id: 10 }), bk(12, 1, { status: "booked" }), bk(13, 1, { status: "done" }), bk(14, 1, { student_id: 106 }), bk(15, 99)];
  assert.deepEqual(P.plan(books, slots, s, [], {}, START + D), { done: [], ask: [], expire: [] });
});

// ── 가짜 DB ──
const DONE = { PENDING_REVIEW_AUTO_DONE: "1" }, DM = { PENDING_REVIEW_DM_SEND: "1" };
const httpErr = (status) => Object.assign(new Error(`rpc ${status}`), { status });
function rig({ books = [], slots = [], sessions = [], staff = [{ id: 2, discord_id: "555", active: true }], studs = [{ id: 10, name: "실명", discord_nick: "닉네임" }],
  state = null, env = {}, sendOk = true, patchFail = null, ddl = true, selectFail = null } = {}) {
  const store = { [P.STATE_KEY]: state };
  const calls = { select: [], patch: [], dm: [], rpc: [], insert: [] };
  const deps = {
    now: () => rig.now,
    env,
    log: { log() {}, error() {} },
    stateGet: async (k) => (store[k] == null ? null : JSON.parse(JSON.stringify(store[k]))),
    stateSet: async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); },
    sbSelect: async (table, q) => {
      calls.select.push([table, q]);
      if (selectFail && selectFail(table, q)) throw new Error("read failed");
      if (table === "slot_bookings") {
        const st = q.includes("status=eq.pending_review") ? ["pending_review"] : ["done", "booked"];
        return books.filter((b) => st.includes(b.status) && b.span_head_id == null);
      }
      if (table === "trainer_slots") return slots;
      if (table === "lesson_sessions") return sessions;
      if (table === "staff") return staff;
      if (table === "students") return studs;
      return [];
    },
    sbPatch: async (table, filter, patch) => {
      calls.patch.push([table, filter, patch]);
      if (patchFail && patchFail(filter, patch)) { const e = new Error("check violation"); e.status = 400; throw e; }
      const m = filter.match(/^id=eq\.(\d+)&status=eq\.pending_review$/);
      if (m) { const b = books.find((x) => x.id === Number(m[1]) && x.status === "pending_review"); if (!b) return []; Object.assign(b, patch); return [b]; }
      return [];
    },
    sbRpc: async (...a) => { calls.rpc.push(a); if (ddl instanceof Error) throw ddl; return ddl; },
    sbUpsert: async (...a) => { calls.insert.push(a); return []; },
    sbInsert: async (...a) => { calls.insert.push(a); return []; },
    sendDM: async (to, msg) => { calls.dm.push([to, msg]); return sendOk; },
  };
  return { pr: P.createPendingReviewAuto(deps), store, calls, books };
}

test("A — tick: 예약만 done · games_held 칸 · lesson_sessions 쓰기 · rpc 0건(차감 0) · 기록 번호를 줄에 남김", async () => {
  const r = rig({ books: [bk(11, 1, { games_held: 10 })], slots: [slot(1, START)], sessions: [ses(900, "2026-12-09")], env: DONE });
  rig.now = START + 3 * H;
  const out = await r.pr.run();
  assert.equal(out.done, 1);
  assert.equal(r.books[0].status, "done");
  assert.equal(r.books[0].games_held, 10, "선차감 칸은 그대로");
  for (const [table, , patch] of r.calls.patch) {
    assert.equal(table, "slot_bookings");
    assert.deepEqual(Object.keys(patch), ["status"]);
  }
  assert.equal(r.calls.patch.filter(([t]) => t === "lesson_sessions").length, 0);
  assert.equal(r.calls.rpc.length, 0);
  assert.equal(r.calls.insert.length, 0);
  assert.equal(r.calls.dm.length, 0);
  const st = r.store[P.STATE_KEY];
  assert.equal(st.done[11].sessionId, 900);
  assert.equal(st.done[11].closing, undefined);
  assert.equal(st.log[0].kind, "done");
  assert.match(P.decisionsOf(st, rig.now, { 10: "닉네임" })[0].line, /닉네임 12\/8 22:00 예약을 완료로 닫았어요 · 수업 기록 #900 확인/);
});

// ── B ──
test("2 — 스위치 둘: 정확히 \"1\" 일 때만 켜짐(기본 꺼짐)", () => {
  assert.equal(P.sendEnabled({}), false);
  for (const v of ["", "0", "true", "TRUE", "yes", " 1"]) assert.equal(P.sendEnabled({ PENDING_REVIEW_DM_SEND: v }), false, v);
  assert.equal(P.sendEnabled({ PENDING_REVIEW_DM_SEND: "1" }), true);
  assert.equal(P.doneEnabled({}), false);
  for (const v of ["", "0", "true", "TRUE", "yes", " 1"]) assert.equal(P.doneEnabled({ PENDING_REVIEW_AUTO_DONE: v }), false, v);
  assert.equal(P.doneEnabled({ PENDING_REVIEW_AUTO_DONE: "1" }), true);
  assert.equal(P.doneEnabled(DM), false);
  assert.equal(P.sendEnabled(DONE), false);
});

// 한 판에 A 대상(11) · B 대상(12) · C 대상(13 · 72시간 지난 DM) 을 다 둔다
const mixed = (o = {}) => rig({
  books: [bk(11, 1), bk(12, 2, { student_id: 11 }), bk(13, 3, { student_id: 12 })],
  slots: [slot(1, START), slot(2, START), slot(3, START)], sessions: [ses(900, "2026-12-08")],
  state: { asked: { 13: { at: iso(START), sentAt: iso(START), claimedAt: iso(START), trainerDiscordId: "555", trainerId: 2, studentId: 12, startAt: iso(START), tries: 1 } } }, ...o });
const statuses = (r) => r.books.map((b) => b.status);

test("2 — 둘 다 꺼짐: slot_bookings 쓰기 0 · DM 0 · DDL 확인도 안 함 · lastRun 에 건수와 칸 번호만", async () => {
  const r = mixed(); rig.now = START + 80 * H;
  const before = r.store[P.STATE_KEY];
  for (let i = 0; i < 2; i++) { await r.pr.run(); rig.now += 5 * D; }
  assert.deepEqual([r.calls.patch.length, r.calls.dm.length, r.calls.rpc.length, r.calls.insert.length], [0, 0, 0, 0]);
  assert.deepEqual(statuses(r), ["pending_review", "pending_review", "pending_review"]);
  const st = r.store[P.STATE_KEY];
  assert.deepEqual(st.asked, before.asked, "물어봄 표시를 새로 남기지 않는다");
  assert.deepEqual([st.done, st.cancelled, st.log], [{}, {}, []]);
  const { at, ...last } = st.lastRun;
  assert.ok(at);
  assert.deepEqual(last, { autoDone: false, dmSend: false, ddl: "unchecked", done: { count: 1, slots: [1] }, ask: { count: 1, slots: [2], notSent: "switch_off" } });
  assert.deepEqual(Object.keys(r.store), [P.STATE_KEY]);
});

test("2 — 자동 완료만 켜짐: 맞는 예약만 done · DM 0 · 자동 취소 0", async () => {
  const r = mixed({ env: DONE }); rig.now = START + 80 * H;
  const o = await r.pr.run();
  assert.deepEqual([o.done, o.asked, o.cancelled], [1, 0, 0]);
  assert.deepEqual(statuses(r), ["done", "pending_review", "pending_review"]);
  assert.equal(r.calls.dm.length, 0);
  assert.equal(r.store[P.STATE_KEY].asked[12], undefined);
});

test("2 — DM 만 켜짐(DDL 적용됨): 묻기 · 72시간 자동 취소만 · 완료 대상은 닫지도 묻지도 않음", async () => {
  const r = mixed({ env: DM }); rig.now = START + 80 * H;
  const o = await r.pr.run();
  assert.deepEqual([o.done, o.wouldDone, o.asked, o.cancelled], [0, 1, 1, 1]);
  assert.deepEqual(statuses(r), ["pending_review", "pending_review", "cancelled"]);
  assert.deepEqual(r.calls.dm.map(([, m]) => m.buttons.held), ["prauto:held:12"]);
  assert.equal(r.store[P.STATE_KEY].asked[11], undefined);
  assert.deepEqual(r.calls.rpc, [[P.DDL_READY_FN, {}]]);
});

test("2 — 닫기 직전에 맞춘 기록을 먼저 저장 · 그새 사람이 닫았으면 줄을 지움 · 읽기 실패면 아무것도 안 씀", async () => {
  let saved = null;
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)], sessions: [ses(900, "2026-12-08")], env: DONE,
    patchFail: () => { saved = r.store[P.STATE_KEY].done[11]; return false; } });
  rig.now = START + D;
  await r.pr.run();
  assert.deepEqual([saved.sessionId, saved.closing], [900, true]);
  const books = [bk(11, 1)];
  const g = rig({ books, slots: [slot(1, START)], sessions: [ses(900, "2026-12-08")], env: DONE, patchFail: () => { books[0].status = "cancelled"; return false; } });
  assert.equal((await g.pr.run()).done, 0);
  assert.equal(g.store[P.STATE_KEY].done[11], undefined);
  for (const bad of [(t, q) => t === "slot_bookings" && q.includes("in.(done"), (t) => t === "trainer_slots", (t) => t === "lesson_sessions"]) {
    const f = mixed({ env: { ...DONE, ...DM }, selectFail: bad });
    await assert.rejects(f.pr.run());
    assert.deepEqual([f.calls.patch.length, f.calls.dm.length], [0, 0]);
  }
});

test("3 — DDL 미적용 · 확인 오류 · 애매한 답이면 DM 도 자동 취소도 없음 · 물어봄 표시 없음 · 까닭을 남김", async () => {
  for (const [ddl, why] of [[false, "ddl_missing"], [null, "ddl_missing"], ["true", "ddl_missing"], [1, "ddl_missing"], [[true], "ddl_missing"], [{}, "ddl_missing"],
    [httpErr(404), "ddl_missing"], [httpErr(500), "ddl_check_error"], [httpErr(401), "ddl_check_error"], [new Error("fetch failed"), "ddl_check_error"]]) {
    const r = mixed({ env: DM, ddl }); rig.now = START + 80 * H;
    const o = await r.pr.run();
    const tag = String(ddl?.message || JSON.stringify(ddl));
    assert.deepEqual([o.asked, o.cancelled, r.calls.dm.length, r.calls.patch.length], [0, 0, 0, 0], tag);
    const st = r.store[P.STATE_KEY];
    assert.equal(st.asked[12], undefined, tag);
    assert.equal(st.lastRun.ask.notSent, why, tag);
    // DDL 이 들어오면 그때 한 번 묻는다
    const r2 = mixed({ env: DM, ddl: true, state: st });
    assert.equal((await r2.pr.run()).asked, 1, tag);
  }
});

test("3 — DDL §121: 확인 함수는 읽기만(stable · SELECT) · service_role 만 실행 · 이름이 코드와 같음", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase_admin_panel.sql"), "utf8");
  const sec = sql.slice(sql.indexOf("-- §121 "));
  const fn = sec.slice(sec.indexOf("create or replace function"), sec.indexOf("$$;"));
  assert.ok(fn.includes(`public.${P.DDL_READY_FN}()`));
  assert.match(fn, /returns boolean language sql stable/);
  assert.doesNotMatch(fn, /\b(insert|update|delete|alter|drop|security definer)\b/i);
  assert.ok(sec.includes(`revoke all on function public.${P.DDL_READY_FN}() from public, anon, authenticated;`));
  assert.ok(sec.indexOf("'system','auto')") < sec.indexOf("create or replace function"), "제약이 먼저");
});

test("4 — 437 · 442: 자동 완료 스위치를 켜도 안 닫음 · 맞을 수도 있는 기록이 있으면 72시간 뒤에도 자동 취소 안 함", async () => {
  const r = rig({ books: [bk(11, 442)], slots: [slot(442, START)], sessions: [ses(900, "2026-12-08")], env: { ...DONE, ...DM } });
  rig.now = START + D;
  assert.deepEqual((({ done, asked }) => [done, asked])(await r.pr.run()), [0, 1]);
  assert.doesNotMatch(r.calls.dm[0][1].content, /자동 취소/);
  rig.now += 10 * D;
  assert.equal((await r.pr.run()).cancelled, 0);
  assert.equal(r.books[0].status, "pending_review");
});

test("B — 스위치 켜짐: 트레이너에게 한 번 · 닉네임 표기(#번호 없음) · 버튼 2개 · 다시 돌아도 안 보냄(멱등)", async () => {
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)], env: { PENDING_REVIEW_DM_SEND: "1" } });
  rig.now = START + 3 * H;
  const o = await r.pr.run();
  assert.equal(o.asked, 1);
  assert.equal(r.calls.dm.length, 1);
  const [to, msg] = r.calls.dm[0];
  assert.equal(to, "555");
  assert.match(msg.content, /^닉네임 님 12\/8 22:00 수업 기록이 아직 없어요/);
  assert.doesNotMatch(msg.content, /#\d/);
  assert.doesNotMatch(msg.content, /실명/);
  assert.match(msg.content, /72시간 안에 답이 없으면/);
  assert.deepEqual(msg.buttons, { held: "prauto:held:11", cancel: "prauto:cancel:11" });
  await r.pr.run(); rig.now += D; await r.pr.run();
  assert.equal(r.calls.dm.length, 1, "같은 예약 DM 은 한 번");
});

test("B — 드라이런 뒤 스위치를 켜면 그때 한 번 보냄", async () => {
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)] });
  rig.now = START + 3 * H;
  await r.pr.run();
  const r2 = rig({ books: [bk(11, 1)], slots: [slot(1, START)], state: r.store[P.STATE_KEY], env: { PENDING_REVIEW_DM_SEND: "1" } });
  await r2.pr.run(); await r2.pr.run();
  assert.equal(r2.calls.dm.length, 1);
});

test("B — 보내기 전에 줄을 먼저 저장(보내다 멈춰도 다시 안 보냄) · 실패는 한 번 더 · 두 번 실패면 그만", async () => {
  const seen = [];
  rig.now = START + 3 * H;
  // 보내는 순간 저장소에 claimedAt 이 이미 있는지
  const r3 = rig({ books: [bk(11, 1)], slots: [slot(1, START)], env: { PENDING_REVIEW_DM_SEND: "1" } });
  r3.pr = P.createPendingReviewAuto({
    now: () => rig.now, env: { PENDING_REVIEW_DM_SEND: "1" }, log: { log() {}, error() {} },
    stateGet: async () => (r3.store.s ? JSON.parse(JSON.stringify(r3.store.s)) : null),
    stateSet: async (_k, v) => { r3.store.s = JSON.parse(JSON.stringify(v)); },
    sbSelect: async (t, q) => (t === "slot_bookings" ? (q.includes("pending_review") ? [bk(11, 1)] : []) : t === "trainer_slots" ? [slot(1, START)] : t === "staff" ? [{ id: 2, discord_id: "555" }] : []),
    sbPatch: async () => [], sbRpc: async () => true,
    sendDM: async () => { seen.push(r3.store.s.asked[11].claimedAt); throw new Error("crash"); },
  });
  await r3.pr.run();
  assert.ok(seen[0], "보내기 전에 claimedAt 저장");
  // 실패 → 다음 날 한 번 더 → 또 실패면 그만
  const f = rig({ books: [bk(11, 1)], slots: [slot(1, START)], env: { PENDING_REVIEW_DM_SEND: "1" }, sendOk: false });
  await f.pr.run(); rig.now += D; await f.pr.run(); rig.now += D; await f.pr.run();
  assert.equal(f.calls.dm.length, 2);
  assert.equal(f.store[P.STATE_KEY].asked[11].sentAt, undefined);
});

// ── C ──
function sentState(sentAtMs) {
  return { asked: { 11: { at: iso(sentAtMs), sentAt: iso(sentAtMs), claimedAt: iso(sentAtMs), trainerDiscordId: "555", trainerId: 2, studentId: 10, startAt: iso(START), tries: 1 } }, done: {}, cancelled: {}, log: [] };
}

test("C — 72시간 경계: 71:59:59 는 그대로 · 72:00 에 cancelled · cancel_by auto · cancel_reason · games_held 그대로", async () => {
  const sent = START + 4 * H;
  const r = rig({ books: [bk(11, 1, { games_held: 10 })], slots: [slot(1, START)], state: sentState(sent), env: { PENDING_REVIEW_DM_SEND: "1" } });
  rig.now = sent + 72 * H - 1000;
  assert.equal((await r.pr.run()).cancelled, 0);
  assert.equal(r.books[0].status, "pending_review");
  rig.now = sent + 72 * H;
  assert.equal((await r.pr.run()).cancelled, 1);
  const b = r.books[0];
  assert.equal(b.status, "cancelled");
  assert.equal(b.cancel_by, "auto");
  assert.equal(b.cancel_reason, "기록 없음 자동 정리");
  assert.equal(b.cancelled_at, iso(rig.now));
  assert.equal(b.games_held, 10);
  const st = r.store[P.STATE_KEY];
  assert.equal(st.cancelled[11].by, "auto");
  const line = P.decisionsOf(st, rig.now, { 10: "닉네임" })[0];
  assert.equal(line.kind, "cancelled");
  assert.match(line.line, /닉네임 12\/8 22:00 예약을 취소했어요 · 기록 없음/);
  assert.equal(r.calls.dm.length, 0, "C 는 DM 을 다시 보내지 않는다");
});

test("C — 그사이 기록이 생기면 취소 대신 완료(A 가 먼저) · 트레이너가 「진행함」이면 취소 안 함", async () => {
  const sent = START + 4 * H;
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)], sessions: [ses(900, "2026-12-08")], state: sentState(sent), env: { ...DONE, ...DM } });
  rig.now = sent + 80 * H;
  const o = await r.pr.run();
  assert.deepEqual([o.done, o.cancelled], [1, 0]);
  const st = sentState(sent); st.asked[11].reply = { kind: "held", at: iso(sent + H) };
  const r2 = rig({ books: [bk(11, 1)], slots: [slot(1, START)], state: st, env: DM });
  assert.equal((await r2.pr.run()).cancelled, 0);
  assert.equal(r2.books[0].status, "pending_review");
});

test("C — cancel_by 쓰기 실패는 줄에 남기고 상태는 그대로 · 다음 날 다시 봄", async () => {
  const sent = START + 4 * H;
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)], state: sentState(sent), env: DM, patchFail: (_f, p) => p.cancel_by === "auto" });
  rig.now = sent + 73 * H;
  const o = await r.pr.run();
  assert.deepEqual([o.cancelled, o.errors], [0, 1]);
  assert.ok(r.store[P.STATE_KEY].asked[11].cancelError);
  assert.equal(r.store[P.STATE_KEY].log.length, 0);
});

// ── 버튼 ──
test("버튼 — DM 받은 트레이너만 · 진행함 = 예약 그대로(어떤 스위치에서도 완료로 안 닫음) · 취소 = cancel_by trainer · 두 번째는 이미 답함", async () => {
  const sent = START + 4 * H;
  rig.now = sent + H;
  const r = rig({ books: [bk(11, 1)], slots: [slot(1, START)], state: sentState(sent) });
  assert.equal((await r.pr.onButton("prauto:cancel:11", "999")).ok, false);
  assert.equal(r.books[0].status, "pending_review");
  const c = await r.pr.onButton("prauto:cancel:11", "555");
  assert.equal(c.ok, true);
  assert.deepEqual([r.books[0].status, r.books[0].cancel_by], ["cancelled", "trainer"]);
  assert.equal((await r.pr.onButton("prauto:held:11", "555")).reply, "이미 답했어요");
  const r2 = rig({ books: [bk(11, 1)], slots: [slot(1, START)], state: sentState(sent) });
  assert.equal((await r2.pr.onButton("prauto:held:11", "555")).ok, true);
  assert.equal(r2.books[0].status, "pending_review");
  assert.equal(r2.calls.patch.length, 0);
  assert.equal(P.parseButton("other:held:1"), null);
  assert.equal((await r2.pr.onButton("prauto:held:12", "555")).ok, false, "드라이런 · 모르는 예약은 버튼이 없다");
});

// ── 스케줄 ──
test("스케줄 — 매일 04:00 KST · cronTick 의 maybeRunDaily 에 걸려 있다", () => {
  assert.equal(P.RUN_AT, "04:00");
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(src, /maybeRunDaily\("pendingReviewAuto", pendingReviewAutoMod\.RUN_AT, \(\) => pendingReviewAuto\.run\(\)/);
  const tick = src.slice(src.indexOf("async function cronTick()"), src.indexOf("// ── 유입 리포트(계약 §9.89)"));
  assert.ok(tick.includes('maybeRunDaily("pendingReviewAuto"'), "cronTick 안에서 부른다");
  // maybeRunDaily 는 hm < hhmm 이면 건너뛴다 — 03:59 는 안 돌고 04:00 부터
  assert.ok("03:59" < P.RUN_AT && !("04:00" < P.RUN_AT));
});

test("2 — 04:00 뒤 배포(기동 첫 틱이 바로 돈다): 스위치 꺼짐이면 예약 쓰기 0 · DM 0", async () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");
  const from = src.indexOf("async function maybeRunDaily(");
  const body = src.slice(from, src.indexOf("\n}\n", from) + 2);
  const cron = {};
  const maybeRunDaily = new Function("kstNow", "opsStateGet", "opsStateSet", "ownerDM", "console", `${body}; return maybeRunDaily;`)(
    () => ({ date: "2026-12-25", hm: "15:00" }), async (k) => cron[k] || null, async (k, v) => { cron[k] = v; }, async () => { throw new Error("DM"); }, { log() {}, error() {} });
  const r = mixed(); rig.now = START + 80 * H;
  let ran = 0;
  for (let i = 0; i < 2; i++) await maybeRunDaily("pendingReviewAuto", P.RUN_AT, () => { ran++; return r.pr.run(); }, "x");
  assert.equal(ran, 1, "배포 직후 한 번 돈다");
  assert.equal(cron["cron:pendingReviewAuto"].status, "success");
  assert.deepEqual([r.calls.patch.length, r.calls.dm.length], [0, 0]);
  assert.equal(r.store[P.STATE_KEY].lastRun.done.count, 1);
});

test("decisionsOf — 최근 7일 · 새것부터 · 이름 없으면 「수강생」", () => {
  const now = START + 10 * D;
  const st = { log: [
    { at: iso(now - 8 * D), kind: "done", sessionId: 1, studentId: 10, startAt: iso(START) },
    { at: iso(now - 2 * D), kind: "done", sessionId: 2, studentId: 10, startAt: iso(START) },
    { at: iso(now - 1 * D), kind: "cancelled", studentId: 11, startAt: iso(START) },
  ] };
  const out = P.decisionsOf(st, now, { 10: "닉네임" });
  assert.deepEqual(out.map((l) => l.kind), ["cancelled", "done"]);
  assert.match(out[0].line, /^수강생 /);
  assert.deepEqual(P.decisionsOf(null, now), []);
});
