// node --test scripts/slot-sync.test.cjs — 칸 동기화 · 요청 판정 순수 함수(slot-sync.cjs)
//   의존성 0. 시각은 전부 KST 로 적고 ms 로 바꿔 비교한다. 픽스처 값은 전부 가짜다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../slot-sync.cjs");

const T = (s) => Date.parse(`${s}+09:00`);          // "2026-12-05T20:00" → KST ms
const H = 3600_000, M = 60_000;
// 금(12/4) · 토(12/5) 저녁 화이트리스트
const WL = [{ weekday: "fri", start: "19:00", end: "23:00" }, { weekday: 6, start: "13:00", end: "18:00" }];
const slot = (id, startKst, { dur = 30, status = "open", type = "personal", booked = false } = {}) => {
  const startMs = T(startKst);
  return { id, startMs, endMs: startMs + dur * M, status, lessonType: type, booked };
};

test("parseWhitelist — 요일 문자열 · 숫자 · 하루짜리 · 24:00 을 받고 격자 밖 · 뒤집힌 · 모르는 키는 거절", () => {
  assert.deepEqual(S.parseWhitelist(undefined), { windows: [] });
  assert.deepEqual(S.parseWhitelist(WL).windows, [{ weekday: 5, start: "19:00", end: "23:00" }, { weekday: 6, start: "13:00", end: "18:00" }]);
  assert.equal(S.parseWhitelist([{ date: "2026-12-25", start: "10:00", end: "24:00" }]).windows[0].date, "2026-12-25");
  assert.equal(S.parseWhitelist([{ weekday: 1, start: "10:15", end: "12:00" }]).error, "invalid_whitelist");
  assert.equal(S.parseWhitelist([{ weekday: 1, start: "12:00", end: "12:00" }]).error, "invalid_whitelist");
  assert.equal(S.parseWhitelist([{ weekday: 7, start: "12:00", end: "13:00" }]).error, "invalid_whitelist");
  assert.equal(S.parseWhitelist([{ date: "2026-02-30", start: "12:00", end: "13:00" }]).error, "invalid_whitelist");
  assert.equal(S.parseWhitelist([{ weekday: 1, start: "12:00", end: "13:00", foo: 1 }]).error, "invalid_whitelist");
  assert.equal(S.parseWhitelist("x").error, "invalid_whitelist");
});

test("expandWindows — 기간 안 요일만 절대 구간으로 · 겹치는 창은 합친다", () => {
  const w = S.parseWhitelist(WL).windows;
  const out = S.expandWindows(w, "2026-12-03", "2026-12-06");   // 목~일
  assert.deepEqual(out, [{ s: T("2026-12-04T19:00"), e: T("2026-12-04T23:00") }, { s: T("2026-12-05T13:00"), e: T("2026-12-05T18:00") }]);
  const merged = S.expandWindows([{ weekday: 5, start: "19:00", end: "21:00" }, { weekday: 5, start: "20:00", end: "23:00" }], "2026-12-04", "2026-12-04");
  assert.deepEqual(merged, [{ s: T("2026-12-04T19:00"), e: T("2026-12-04T23:00") }]);
});

test("parseBusy · padIntervals — 없으면 null(안 봤다) · 빈 배열은 [] · 버퍼 30분을 앞뒤로 더한다", () => {
  assert.equal(S.parseBusy(undefined).busy, null);
  assert.deepEqual(S.parseBusy([]).busy, []);
  assert.equal(S.parseBusy([{ start: "x", end: "y" }]).error, "invalid_busy");
  assert.equal(S.parseBusy([{ start: "2026-12-04T10:00:00Z", end: "2026-12-04T09:00:00Z" }]).error, "invalid_busy");
  const b = S.parseBusy([{ start: "2026-12-04T20:00:00+09:00", end: "2026-12-04T21:00:00+09:00" }]).busy;
  assert.deepEqual(S.padIntervals(b, 30), [{ s: T("2026-12-04T19:30"), e: T("2026-12-04T21:30") }]);
});

test("planSync — 화이트리스트 빈 시간을 연속 칸으로 열고, 일정(버퍼 포함)과 겹치는 빈 칸만 닫는다", () => {
  const nowMs = T("2026-12-04T10:00");
  const whitelist = S.expandWindows(S.parseWhitelist(WL).windows, "2026-12-04", "2026-12-05");
  const busy = S.padIntervals([{ s: T("2026-12-04T20:00"), e: T("2026-12-04T21:00") }], 30);   // 19:30~21:30 막힘
  const slots = [
    slot(1, "2026-12-04T20:00"),                                  // 빈 개인 칸 · 일정과 겹침 → 닫는다
    slot(2, "2026-12-04T19:30", { booked: true }),                // 예약 칸 · 겹침 → 절대 안 닫는다
    slot(3, "2026-12-04T21:00", { type: "participate", dur: 60 }),// 그룹 칸 · 겹침 → 보고만
    slot(4, "2026-12-04T22:00"),                                  // 빈 개인 칸 · 안 겹침 → 그대로(이미 열림)
  ];
  const p = S.planSync({ nowMs, whitelist, busy, slots });
  assert.deepEqual(p.toClose, [1]);
  assert.deepEqual(p.keptBooked, [2]);
  assert.deepEqual(p.keptOtherType, [3]);
  // 금 19:00~23:00 중 19:30~21:30 막힘 · 19:30 예약 칸 · 21:00 그룹(~22:00) · 22:00 열림 → 열 것: 19:00(30분) · 22:30(30분)
  // 토 13:00~18:00 → 통째로 1회(300분)
  assert.deepEqual(p.toOpen.map((r) => [S.kstDate(r.startMs), new Date(r.startMs + 9 * H).toISOString().slice(11, 16), r.spanMin]),
    [["2026-12-04", "19:00", 30], ["2026-12-04", "22:30", 30], ["2026-12-05", "13:00", 300]]);
  assert.equal(p.alreadyOpen, 2);                                 // 21:30 칸(그룹 칸이 덮음) · 22:00 칸(열려 있음)

  // 멱등 — 계획을 적용한 뒤 같은 입력이면 빈 계획
  const after = slots.filter((s) => s.id !== 1).concat(p.toOpen.flatMap((r, i) => {
    const out = []; for (let t = r.startMs; t < r.startMs + r.spanMin * M; t += 30 * M) out.push({ id: 100 + i * 50 + out.length, startMs: t, endMs: t + 30 * M, status: "open", lessonType: "personal", booked: false });
    return out;
  }));
  const p2 = S.planSync({ nowMs, whitelist, busy, slots: after });
  assert.deepEqual(p2.toClose, []);
  assert.deepEqual(p2.toOpen, []);
});

test("planSync — 마감(3시간) 안쪽 칸은 열지 않고 · 지난 칸은 닫지 않는다 · close/open 스위치", () => {
  const nowMs = T("2026-12-04T18:00");
  const whitelist = S.expandWindows(S.parseWhitelist(WL).windows, "2026-12-04", "2026-12-04");
  const busy = S.padIntervals([{ s: T("2026-12-04T22:00"), e: T("2026-12-04T23:00") }], 0);
  const past = slot(9, "2026-12-04T09:00");                     // 과거 빈 칸 — 겹침과 무관하게 손대지 않는다
  past.startMs = T("2026-12-04T09:00"); past.endMs = past.startMs + 30 * M;
  const p = S.planSync({ nowMs, whitelist, busy, slots: [past, slot(10, "2026-12-04T22:00")] });
  // 19:00 · 19:30 · 20:00 · 20:30 은 지금(18:00)+180분 = 21:00 전 → 안 연다. 21:00~22:00 만 연다(22:00~23:00 은 일정)
  assert.deepEqual(p.toOpen.map((r) => [new Date(r.startMs + 9 * H).toISOString().slice(11, 16), r.spanMin]), [["21:00", 60]]);
  assert.deepEqual(p.toClose, [10]);
  const noClose = S.planSync({ nowMs, whitelist, busy, slots: [slot(10, "2026-12-04T22:00")], doClose: false });
  assert.deepEqual(noClose.toClose, []);
  const noOpen = S.planSync({ nowMs, whitelist, busy, slots: [slot(10, "2026-12-04T22:00")], doOpen: false });
  assert.deepEqual(noOpen.toOpen, []);
});

test("runsOf — 48칸(24시간) 넘는 연속 칸은 호출을 나눈다", () => {
  const cells = []; for (let i = 0; i < 50; i++) cells.push(T("2026-12-04T00:00") + i * 30 * M);
  const runs = S.runsOf(cells);
  assert.deepEqual(runs.map((r) => r.spanMin), [1440, 60]);
});

test("verdictFor — 화이트리스트 안 · 캘린더 빈 시간 · 마감 밖이면 auto_open_eligible · 그 밖은 needs_owner_approval + 이유", () => {
  const nowMs = T("2026-12-04T10:00");
  const whitelist = S.expandWindows(S.parseWhitelist(WL).windows, "2026-12-04", "2026-12-04");
  const busy = S.padIntervals([{ s: T("2026-12-04T20:00"), e: T("2026-12-04T21:00") }], 30);
  const ok = S.verdictFor({ startMs: T("2026-12-04T22:00"), durationMin: 60, nowMs, whitelist, busy, slots: [] });
  assert.equal(ok.auto_open_eligible, true); assert.equal(ok.needs_owner_approval, false); assert.deepEqual(ok.reasons, []);
  // 화이트리스트 밖(낮 2시)
  const outside = S.verdictFor({ startMs: T("2026-12-04T14:00"), durationMin: 60, nowMs, whitelist, busy, slots: [] });
  assert.equal(outside.needs_owner_approval, true); assert.deepEqual(outside.reasons, ["outside_whitelist"]);
  // 캘린더와 겹침(버퍼 30분에 닿음 — 21:00 시작은 21:30 까지 막힘)
  const clash = S.verdictFor({ startMs: T("2026-12-04T21:00"), durationMin: 60, nowMs, whitelist, busy, slots: [] });
  assert.deepEqual(clash.reasons, ["calendar_busy"]);
  // 캘린더를 안 봤다(busy null) → 자동 아님
  const unchecked = S.verdictFor({ startMs: T("2026-12-04T22:00"), durationMin: 60, nowMs, whitelist, busy: null, slots: [] });
  assert.deepEqual(unchecked.reasons, ["calendar_unchecked"]); assert.equal(unchecked.calendarFree, null);
  // 마감 안(지금 20:00 → 22:00 시작은 2시간 뒤)
  const late = S.verdictFor({ startMs: T("2026-12-04T22:00"), durationMin: 60, nowMs: T("2026-12-04T20:00"), whitelist, busy, slots: [] });
  assert.deepEqual(late.reasons, ["booking_closed"]);
  // 격자 밖(22:10)
  const off = S.verdictFor({ startMs: T("2026-12-04T22:10"), durationMin: 60, nowMs, whitelist, busy, slots: [] });
  assert.ok(off.reasons.includes("off_grid"));
  // 그 자리에 예약 칸 → slot_booked · 이미 열린 개인 칸 2개로 덮이면 alreadyOpen
  const bookedThere = S.verdictFor({ startMs: T("2026-12-04T22:00"), durationMin: 60, nowMs, whitelist, busy, slots: [slot(1, "2026-12-04T22:30", { booked: true, status: "closed" })] });
  assert.deepEqual(bookedThere.reasons, ["slot_booked"]); assert.equal(bookedThere.slotBooked, true);
  const openThere = S.verdictFor({ startMs: T("2026-12-04T22:00"), durationMin: 60, nowMs, whitelist, busy, slots: [slot(1, "2026-12-04T22:00"), slot(2, "2026-12-04T22:30")] });
  assert.equal(openThere.alreadyOpen, true); assert.equal(openThere.auto_open_eligible, true);
});

test("kstLabel · addDays · hhmmToMin — 표기 · 날짜 산술", () => {
  assert.equal(S.kstLabel(T("2026-12-05T20:00")), "12월 5일(토) 20시");
  assert.equal(S.kstLabel(T("2026-12-05T20:30")), "12월 5일(토) 20시 30분");
  assert.equal(S.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(S.hhmmToMin("24:00"), 1440);
  assert.equal(S.hhmmToMin("24:30"), null);
  assert.equal(S.weekdayOf("2026-12-05"), 6);
});
