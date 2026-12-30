// node --test scripts/course-hours.test.cjs — 직강 시간권 셈(course-hours.cjs) · 시간과 값은 hour-pass.js 한 곳
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const H = require("../course-hours.cjs");
const HP = require("../hour-pass.js");

test("시간 ↔ 회차 — 8 · 24 · 48시간 · 개인 두 번 뒤 남는 2시간", () => {
  assert.deepEqual([8, 24, 48].map(H.unitsOf), [2.67, 8, 16]);
  assert.deepEqual([2.67, 1.67, 0.67, 8, 16, 0, -0.33].map(H.hoursOf), [8, 5, 2, 24, 48, 0, -1]);
  assert.deepEqual([null, undefined, "", "x"].map(H.hoursOf), [null, null, null, null]);
  assert.deepEqual([0, -1, null, "8", NaN].map(H.unitsOf), [null, null, null, null, null]);
  assert.equal(H.hoursText(2.67), "8시간");
});

test("개인레슨은 3시간이 다 남아야 한다 — 0.67회(2시간)로는 못 잡고, 셀 회차가 없는 강의는 막지 않는다", () => {
  assert.deepEqual([2.67, 1, 0.99, 0.67, 0, null].map(H.canPersonal), [true, true, false, false, false, true]);
});

test("이용 기간 — 1월 9일부터 새로 산 시간권만 6개월 · 그 전과 날을 모르는 것은 없다", () => {
  assert.equal(H.PASS_FROM, "2027-01-09");
  assert.deepEqual(["2027-01-08", "2027-01-09", "2027-08-31", null, "", "2027-1-9"].map(H.passEndsOn), [null, "2027-07-09", "2028-02-29", null, null, null]);
});

test("전에 산 회차를 시간으로 — 5회가 3시간 · 자투리는 올림", () => {
  assert.deepEqual([0, 1, 4, 5, 10, 20, 30, 49, 50].map(H.hoursFromGames), [0, 1, 3, 3, 6, 12, 18, 30, 30]);
  assert.deepEqual([-1, 2.5, null].map(H.hoursFromGames), [null, null, null]);
});

test("상품 번호와 이름으로 시간권을 안다 — 전에 팔던 레슨 이름은 시간권이 아니다", () => {
  for (const p of HP.PASSES) assert.equal(H.passByCard(p.card), H.passByName(`이무리 직강 ${p.hours}시간`));
  for (const n of ["이무리 개인레슨 10회 (2시간)", "이무리 직강 8회", "이무리 직강 12시간", "이무리 직강 8시간 특가", "", null]) assert.equal(H.passByName(n), null, String(n));
  assert.equal(H.passByCard(""), null);
  assert.equal(H.passByCard("9001"), null);
});

test("판매 스위치 — 꺼져 있으면 파는 상품에 시간권이 없고 전의 직강 회차 입금은 그대로 알아본다", async () => {
  assert.equal(H.passOpen(), HP.SALE_OPEN === true);
  const m = await import("../config/payments.js");
  const row = (p) => [p.key, p.amount];
  const direct = m.DEPOSIT_PRODUCTS.filter((p) => /^direct(Small|8|16)$/.test(p.key)).map(row);
  if (HP.SALE_OPEN) assert.deepEqual(direct, [["directSmall", 99000], ["direct8", 290000], ["direct16", 550000]]);
  else {
    assert.deepEqual(m.HOUR_PASSES, []);
    assert.ok(!m.PRODUCT_KEYS.some((k) => k.startsWith("direct") || k.startsWith("lesson")));
    assert.deepEqual(direct, [["direct8", 290000], ["direct16", 550000]]);
  }
  assert.deepEqual(m.livePasses(HP.PASSES, false), []);
  assert.deepEqual(m.livePasses(HP.PASSES, true).map((p) => [p.key, p.hours, p.won]).slice(0, 1), [["directSmall", 8, 99000]]);
});

test("1월 2일부터 옛 신청 화면에서 온 레슨 신청은 받지 않는다 — 그 전 · 다른 신청은 그대로", () => {
  const stop = Date.parse("2027-01-02T00:00:00+09:00");
  const old = ["레슨 10회 수강권", "레슨 20회 수강권", "레슨 30회 수강권 (첫날 진단 포함)", "레슨 100회 수강권", "레슨 바로 시작 (10P)", " 레슨 10회 "];
  for (const n of old) assert.deepEqual([H.stoppedApply(n, stop - 1), H.stoppedApply(n, stop)], [false, true], n);
  for (const n of ["레벨 테스트", "주말 자유반", "주말 자유반 체험", "통합반", "레슨 문의", "이무리 직강 8시간", "", null, undefined]) assert.equal(H.stoppedApply(n, stop + 1), false, String(n));
  assert.equal(H.STOPPED_TEXT, "지금은 새로 신청할 수 없는 상품이에요");
  // 저장하고 알리기 전에 거른다
  const srv = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "server.js"), "utf8");
  const a = srv.indexOf('app.post("/api/apply"'), g = srv.indexOf("courseHours.stoppedApply(b.applyType)", a), s = srv.indexOf('sbInsert("consults"', a);
  assert.ok(a > 0 && g > a && s > g, "신청을 저장하기 전에 본다");
});
