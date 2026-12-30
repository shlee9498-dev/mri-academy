// node --test scripts/lesson-old-rule.test.cjs — 레슨 회차는 언제 넣어도 전 규칙이다(2026-12-30 오너 · 1월 2일부터 새로 안 판다)
//   운영 기본값(lesson-rules.js NEW_FOR_LESSONS = false)을 그대로 두고 본다. 1월 9일 새 규칙 셈을 보는 시험들은 그 값을 켜고 돈다. 전부 가짜 자료
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../lesson-rules.js");
const V = require("../voucher-rules.cjs");
const { ruleText } = require("../payreq-paid-on.cjs");
const { world, kst, T, S } = require("./group-world.cjs");

const slot = (min) => [{ id: 1, slot_start: kst("2027-01-20", "18:00"), duration_min: min }];

test("운영 기본값은 꺼짐 — 어느 날에 결제했든 새 규칙이 아니고 끝나는 날이 없다", () => {
  assert.equal(R.NEW_FOR_LESSONS, false);
  for (const d of ["2026-09-01", "2027-01-08", "2027-01-09", "2027-03-01", "2030-01-01", null, undefined, ""]) assert.equal(R.isNewRule(d), false, String(d));
  assert.match(ruleText("2027-02-01"), /전 규칙 · 이용 기간 없음/);
});

test("1월 9일 뒤에 넣은 회차와 무료 회차도 — 한 판에 1회 · 2시간 5회, 3시간 7회, 4시간 9회까지", async () => {
  assert.deepEqual(R.GROUP_P.map((g) => [g.min, g.games]), [[120, 5], [180, 7], [240, 9]]);
  for (const paid of ["2027-01-09", "2027-02-01", null]) for (const [min, matches, want] of [[120, 3, 3], [120, 9, 5], [180, 6, 6], [180, 12, 7]]) {
    const w = world({ enroll: [{ size: 10, paid, registered: "2027-01-15" }], slots: slot(min), bookings: [{ id: 21, slot_id: 1 }] });
    const r = await w.done(21, { matches });
    assert.deepEqual([r.points, r.rule], [want, V.PER_MATCH], `${paid} ${min}분 ${matches}판`);
  }
});

test("1월 9일 뒤에 넣은 회차도 기간이 없다 — 6개월이 지나도 그대로 쓴다", async () => {
  const w = world({ enroll: [{ size: 10, paid: "2027-01-10" }, { size: 5, paid: null, registered: "2027-01-11" }], now: kst("2028-01-10", "10:00") });
  assert.deepEqual(w.vouchers.periodsOf(await w.vouchers.load(S)).map((p) => [p.remaining, p.endsOn, p.ended]), [[15, null, false]]);
  assert.equal(await w.vouchers.endedFor({ studentId: S, trainerId: T, on: "2028-01-10", need: 5 }), false);
});
