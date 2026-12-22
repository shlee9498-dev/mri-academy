"use strict";
// node --test scripts/yubiseo-bridge.test.cjs — 수강생 앱 → GmI 유비서 브리지(Item 669) · 가짜 fetch · 가짜 디코 id
const test = require("node:test");
const assert = require("node:assert/strict");
const m = require("../yubiseo-bridge.cjs");

const ON = { YUBISEO_BRIDGE_ENABLED: "1", YUBISEO_BRIDGE_URL: "https://bot.example/", YUBISEO_BRIDGE_KEY: "k" };
const STU = { name: "김무독", discord_id: "100000000000000001" };
const TR = { name: "트레이너 A", discord_id: "100000000000000002" };
const quiet = { error() {} };

function fakeFetch(status = 200) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: status < 400, status }; };
  f.calls = calls;
  return f;
}

test("기본 OFF — 스위치 · URL(https) · 키 중 하나라도 없으면 호출 0", async () => {
  for (const env of [{}, { ...ON, YUBISEO_BRIDGE_ENABLED: "" }, { ...ON, YUBISEO_BRIDGE_ENABLED: "true" }, { ...ON, YUBISEO_BRIDGE_URL: "" },
    { ...ON, YUBISEO_BRIDGE_URL: "http://bot.example" }, { ...ON, YUBISEO_BRIDGE_KEY: "" }]) {
    const f = fakeFetch();
    const b = m.createYubiseoBridge({ env, fetchImpl: f, log: quiet });
    assert.equal(b.enabled, false);
    assert.deepEqual(await b.emit(m.reviewEvent({ reviewId: 1, visibility: "students", student: STU, trainer: TR })), { sent: false, why: "off" });
    assert.equal(f.calls.length, 0);
  }
});

test("비공개 복기 — visibility private · 제목 없음(값 없음 · 모르는 값도 private)", () => {
  for (const v of ["private", undefined, null, "group", "everyone"]) {
    const e = m.reviewEvent({ reviewId: 7, visibility: v, title: "자기장 3페이즈", student: STU, trainer: TR });
    assert.equal(e.visibility, "private");
    assert.equal("reviewTitle" in e, false);
    assert.ok(!JSON.stringify(e).includes("자기장"));
  }
  const pub = m.reviewEvent({ reviewId: 7, visibility: "students", title: "자기장 3페이즈", student: STU, trainer: TR });
  assert.equal(pub.visibility, "students");
  assert.equal(pub.reviewTitle, "자기장 3페이즈");
  assert.equal(pub.eventId, "review_published:7");
});

test("예약 이벤트 — eventId 고정 · 시각 · 유형 · 공개 범위 없음", () => {
  const e = m.bookingEvent({ bookingId: 55, slot: { slot_start: "2026-12-23T11:00:00Z", lesson_type: "personal" }, student: STU, trainer: TR });
  assert.equal(e.eventId, "booking_created:55");
  assert.equal(e.type, "booking_created");
  assert.equal("visibility" in e, false);
  assert.equal(e.lessonType, "personal");
  assert.equal(e.student.discordId, STU.discord_id);
  assert.equal(m.bookingEvent({ bookingId: 1, slot: null, student: { discord_id: "abc" } }).student.discordId, null);
});

test("켜짐 — 키 헤더 · 경로 · 같은 eventId 는 한 번만 · 실패면 다시 시도 가능", async () => {
  const f = fakeFetch();
  const b = m.createYubiseoBridge({ env: ON, fetchImpl: f, log: quiet });
  const ev = m.reviewEvent({ reviewId: 9, visibility: "students", student: STU, trainer: TR });
  assert.deepEqual(await b.emit(ev), { sent: true });
  assert.deepEqual(await b.emit(ev), { sent: false, why: "dup" });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "https://bot.example/api/mri/student-event");
  assert.equal(f.calls[0].init.headers["x-mri-event-key"], "k");

  const bad = fakeFetch(503);
  const b2 = m.createYubiseoBridge({ env: ON, fetchImpl: bad, log: quiet });
  assert.equal((await b2.emit(ev)).why, "http");
  assert.equal((await b2.emit(ev)).why, "http");                  // 실패한 건은 dup 로 막지 않는다
  assert.equal(bad.calls.length, 2);

  const boom = m.createYubiseoBridge({ env: ON, fetchImpl: async () => { throw new Error("x"); }, log: quiet });
  assert.equal((await boom.emit(ev)).why, "network");
});

test("로그엔 단계 · 코드만 — 이름 · 디코 id · 키 · URL 없음", async () => {
  const lines = [];
  const b = m.createYubiseoBridge({ env: ON, fetchImpl: fakeFetch(500), log: { error: (s) => lines.push(s) } });
  await b.emit(m.reviewEvent({ reviewId: 3, visibility: "students", title: "t", student: STU, trainer: TR }));
  assert.equal(lines.length, 1);
  for (const s of ["김무독", STU.discord_id, "bot.example", '"k"']) assert.ok(!lines[0].includes(s));
});
