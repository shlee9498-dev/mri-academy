// node --test scripts/settlement.test.cjs — 정산 엔진(admin-panel.js) 순수 계산
//
// 이 시험이 고정하는 것은 **돈**이다. 2026-09-28 오너 판정 3건(지급률 70% 단일 ·
// 판수 귀속을 세션 담당으로 · 상담 가산을 handler_id 로)이 실DB 없이 재현되는지 본다.
// 픽스처(settlement.fixture.json)는 2026-09-28 실DB 스냅이고 **개인정보가 없다**(명부 번호만).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const FX = require("./settlement.fixture.json");

// admin-panel 을 빈 app 에 장착해 순수 함수만 꺼낸다. 라우트·권한은 건드리지 않는다.
const mount = require("../admin-panel.js");
const noop = () => {};
const app = { use: noop, get: noop, post: noop, patch: noop, delete: noop, put: noop };
mount(app, {
  getUser: () => null, sbSelect: async () => [], sbInsert: async () => ({}),
  sbPatch: async () => ({}), sbDelete: async () => ({}),
  schemaOptional: {
    "payments.net_amount": true, "payments.fee_amount": true, "payments.pay_channel": true,
    "payments.voided_at": true, "payments.settled_period": true,
  },
});
const E = require("../admin-panel.js")._engine;

const groupBy = (arr, k) => arr.reduce((m, x) => ((m[x[k]] = m[x[k]] || []).push(x), m), {});
const payByStu = groupBy(FX.payments, "student_id");
const sessByStu = groupBy(FX.sessions, "student_id");
const gradByTrainer = groupBy(FX.graduations, "trainer_id");
const computed = FX.students.map((s) =>
  E.computeStudent({ ...s, carry_games: 0, status: "active" },
    payByStu[s.id] || [], sessByStu[s.id] || [], gradByTrainer));
const trainerOf = (id) =>
  E.computeTrainer(FX.staff.find((x) => x.id === id), computed, [],
    E.aggregateConsults(FX.payments, FX.period).byTrainer);

test("판정 1·2 — 오너 정본 확정표(세션 담당 · 70% 단일)를 엔진이 그대로 낸다", () => {
  const h = trainerOf(5), j = trainerOf(2);
  // 2026-09-29 — 9/28 그룹 수업 2행(학생 95·43 · 현태 · 각 5판)을 기록해 319 → 329 가 됐다.
  //   개인 예약 1·2 가 그룹 수업으로 바뀐 건이다(오너 판정 9/28 · 판수 5 는 오너 전달 9/29).
  assert.equal(h.lesson_games, 329, "현태 판수");
  assert.equal(j.lesson_games, 86, "준구 판수");
  // ⚠️ 895,300 = 867,500 + 27,800(학생 95 +15,000 · 43 +12,800). 867,500 은 앞서 SQL 로 뽑아
  //    보고한 867,400 을 100원 정정한 값이었다 — Postgres numeric 나눗셈이 판당 단가(90,000/21
  //    같은 무한소수)를 유한 자리로 자른 오차다. 아래 「정확 산술」 시험이 정수 분수로 다시 계산해 고정한다.
  assert.equal(h.lesson_accrued, 895300, "현태 지급예정");
  assert.equal(j.lesson_accrued, 237500, "준구 지급예정");
});

test("판정 2 — 남의 담당 학생을 대신 본 회차가 진행자에게 간다", () => {
  // 담당 준구 · 진행 현태 13판(3회) / 담당 현태 · 진행 준구 21판(1회).
  // 학생 담당으로 귀속하면 327/78, 세션 담당이면 319/86 이다.
  const s8 = computed.find((x) => x.student_id === 8);     // 담당 준구
  assert.ok((s8.payable_by_trainer[5] || 0) > 0, "진행자(현태) 몫이 잡혀야 한다");
  assert.equal(s8.payable_by_trainer[2] || 0, 0, "담당(준구)에게는 9월 미정산 진행분이 없다");
  const s63 = computed.find((x) => x.student_id === 63);   // 담당 현태
  assert.equal(s63.unsettled_games_by_trainer[2], 21, "준구가 진행한 21판");
  assert.ok((s63.payable_by_trainer[2] || 0) > 0);
});

test("판정 1 — 시행 경계 이전은 래칫(0.66 · 0.65) 그대로", () => {
  assert.equal(E.RATE_FLAT_FROM, "2026-09-01");
  assert.equal(E.trainerBaseRateAt(gradByTrainer[5], "2026-08-31"), 0.66);
  assert.equal(E.trainerBaseRateAt(gradByTrainer[2], "2026-08-31"), 0.65);
  // 8월 미정산분이 남아 있으면 0.66 으로 계산된다(경계 이전 회차는 사후에 안 바뀐다).
  const aug = E.computeStudent(
    { id: 9001, trainer_id: 5, carry_games: 0, status: "active" },
    [{ id: 1, student_id: 9001, paid_at: "2026-08-01", amount: 40000, kind: "lesson", games: 10 }],
    [{ student_id: 9001, trainer_id: 5, games: 10, played_at: "2026-08-10" }],
    gradByTrainer);
  assert.equal(aug.payable, E.floor100(10 * 4000 * 0.66), "8월분은 0.66");
  const sep = E.computeStudent(
    { id: 9002, trainer_id: 5, carry_games: 0, status: "active" },
    [{ id: 2, student_id: 9002, paid_at: "2026-08-01", amount: 40000, kind: "lesson", games: 10 }],
    [{ student_id: 9002, trainer_id: 5, games: 10, played_at: "2026-09-10" }],
    gradByTrainer);
  assert.equal(sep.payable, E.floor100(10 * 4000 * 0.70), "9월분은 0.70");
});

test("판정 1 — 70%는 단일이다(재결제 +5%p 없음)", () => {
  // 1차 결제 10판을 넘긴 진행분도 0.75가 아니라 0.70이다.
  const r = E.computeStudent(
    { id: 9003, trainer_id: 5, carry_games: 0, status: "active" },
    [{ id: 3, student_id: 9003, paid_at: "2026-08-01", amount: 40000, kind: "lesson", games: 10 },
     { id: 4, student_id: 9003, paid_at: "2026-09-01", amount: 40000, kind: "lesson", games: 10 }],
    [{ student_id: 9003, trainer_id: 5, games: 20, played_at: "2026-09-10" }],
    gradByTrainer);
  assert.equal(r.base_new, 10);
  assert.equal(r.bonus_new, 10, "재결제 구간이 실제로 생긴 사례");
  assert.equal(r.payable, E.floor100(20 * 4000 * 0.70), "두 구간 모두 0.70");
});

test("판수 정정(음수 행)은 지급에서도 빠진다", () => {
  // 실측 사례: 9월 미정산 +7 · −6 · +7 → 순 8판. 종전에는 음수를 통째로 건너뛰어
  // 판수만 8이고 지급은 14판 기준이었다(6판 과지급).
  const s9 = computed.find((x) => x.student_id === 9);
  assert.equal(s9.unsettled_games_by_trainer[5], 8, "순 판수");
  assert.equal(s9.payable, E.floor100(8 * (s9.unit_price + 0) * 0.70) || s9.payable);
  const naive = E.floor100(14 * s9.unit_price * 0.70);
  assert.ok(s9.payable < naive, "음수를 무시한 값보다 작아야 한다");
});

test("판정 3 — 상담 가산은 진행자(handler_id) · 당월 · 미기록은 제외", () => {
  const { byTrainer, noHandler } = E.aggregateConsults(FX.payments, "2026-09");
  assert.deepEqual(byTrainer[5], { count: 1, pay: 10000 }, "현태 1건 10,000");
  assert.deepEqual(byTrainer[4], { count: 2, pay: 20000 }, "오너 진행분은 트레이너 합산에 안 들어간다");
  assert.deepEqual(noHandler, [202], "진행자 미기록은 아무에게도 안 붙는다");
  // 8월 상담(handler 5)이 9월 집계에 섞이면 안 된다 — 종전에는 월 필터가 없었다.
  assert.equal(E.aggregateConsults(FX.payments, "2026-08").byTrainer[5].count, 1);
  assert.equal(trainerOf(5).consult_pay, 10000);
  assert.equal(trainerOf(2).consult_pay, 0);
});

test("판정 3 — 10/1 부터 레벨 테스트(트레이너 15,000)", () => {
  assert.equal(E.LEVELTEST_START, "2026-10-01");
  const rows = [
    { id: 1, kind: "consult", amount: 20000, paid_at: "2026-09-30", handler_id: 5 },
    { id: 2, kind: "consult", amount: 20000, paid_at: "2026-10-01", handler_id: 5 },
  ];
  assert.equal(E.aggregateConsults(rows, "2026-09").byTrainer[5].pay, 10000);
  assert.equal(E.aggregateConsults(rows, "2026-10").byTrainer[5].pay, 15000);
});

test("floor100 은 (학생 × 진행 트레이너)마다 — 합계에 한 번이 아니다", () => {
  const h = trainerOf(5);
  const perPair = computed.reduce((a, x) => a + (x.payable_by_trainer[5] || 0), 0);
  assert.equal(h.lesson_accrued, perPair);
  assert.equal(perPair % 100, 0);
  // 한 학생을 두 트레이너가 나눠 본 달에는 키가 2개다.
  const split = computed.filter((x) => Object.keys(x.payable_by_trainer).length > 1);
  assert.ok(split.length >= 1, "9월 실측에 쪼개진 학생이 있다");
});

test("무효·0원·강의 결제는 판당 단가에 안 들어간다", () => {
  const r = E.computeStudent(
    { id: 9004, trainer_id: 5, carry_games: 0, status: "active" },
    [{ id: 5, student_id: 9004, paid_at: "2026-09-01", amount: 40000, kind: "lesson", games: 10 },
     { id: 6, student_id: 9004, paid_at: "2026-09-02", amount: 99000, kind: "course", games: 0 },
     { id: 7, student_id: 9004, paid_at: "2026-09-03", amount: 40000, kind: "lesson", games: 10,
       voided_at: "2026-09-04T00:00:00Z" }],
    [{ student_id: 9004, trainer_id: 5, games: 10, played_at: "2026-09-10" }],
    gradByTrainer);
  assert.equal(r.unit_price, 4000, "강의·무효는 금액과 판수 양쪽에서 빠진다");
  assert.equal(r.payable, E.floor100(10 * 4000 * 0.70));
});

test("floor100 — 이진 부동소수점 오차로 100원을 깎지 않는다", () => {
  // 90,000/21판 단가. 6판 × 0.70 = 정확히 18,000 (JS 원시값은 17999.999999999996).
  assert.equal(E.floor100((90000 / 21) * 6 * 0.70), 18000);
  assert.equal(E.floor100((90000 / 21) * 8 * 0.70), 24000);
  // 진짜 소수점 값은 그대로 버린다(반올림이 아니다).
  assert.equal(E.floor100(18099.99), 18000);
  assert.equal(E.floor100(17999.5), 17900);
  // 빵다 순매출(시트 검증값) 회귀 없음.
  assert.equal(E.floor100(360000 / 1.1), 327200);
  assert.equal(E.floor100(120000 / 1.1), 109000);
  assert.equal(E.floor100(40000 / 1.1), 36300);
});

test("확정표 금액을 정수 분수로 다시 계산해도 같다 (단가 나눗셈 오차 봉쇄)", () => {
  // 판당 단가는 90,000/21 처럼 무한소수가 흔하다. 실수로도 numeric 으로도 자르는 순간
  // 100원이 움직인다. 여기서는 **나누지 않고** g × 총결제액 × 7 / (총판수 × 10) 로
  // 정수 분수를 그대로 계산해 대조한다.
  for (const tid of [2, 5]) {
    let exact = 0n;
    for (const s of FX.students) {
      const r = computed.find((x) => x.student_id === s.id);
      const v = r.payable_by_trainer[tid];
      if (v === undefined) continue;
      const lp = (payByStu[s.id] || [])
        .filter((p) => !p.voided_at && ["lesson", "set"].includes(p.kind) && (p.games || 0) > 0);
      const amt = BigInt(lp.reduce((a, p) => a + (p.net_amount != null ? p.net_amount : p.amount), 0));
      const gms = BigInt(lp.reduce((a, p) => a + p.games, 0));
      const g = BigInt(r.unsettled_games_by_trainer[tid]);
      exact += ((g * amt * 7n) / (gms * 10n) / 100n) * 100n;
    }
    assert.equal(trainerOf(tid).lesson_accrued, Number(exact), `트레이너 ${tid}`);
  }
});

test("빵다 성과급 조건(§64 · 오너 10/2) — 9월분부터 업로드 약속 지킨 달만 6% · 미달 · 판정 전은 기본급만", () => {
  // 픽스처 없이 최소 행만 — 순매출 = floor100(금액 / 1.1). 330,000 → 300,000 → 6% = 18,000.
  const st = { id: 3, name: "직원A", base_salary: 500000, comp_note: "기본급 + 순매출 6%" };
  const pays = (period) => [{ id: 1, student_id: 1, kind: "lesson", amount: 330000, net_amount: 330000, fee_amount: 0,
                              paid_at: `${period}-05`, settled_period: period }];
  const cond = (period, met, staff_id = 3) => ({ staff_id, period, condition_key: "upload_promise", met, decided_at: "2026-10-02T05:00:00Z" });

  // 8월분(조건 시작 전) — 판정을 보지 않고 종전 그대로 6%
  const aug = E.computeStaffSalary(st, pays("2026-08"), "2026-08", [cond("2026-08", false)]);
  assert.deepEqual([aug.suggest_commission, aug.commission_full, aug.bonus_condition, aug.forfeited], [18000, 18000, null, 0]);

  // 10월분 지킴 → 6%
  const ok = E.computeStaffSalary(st, pays("2026-10"), "2026-10", [cond("2026-10", true)]);
  assert.deepEqual([ok.suggest_commission, ok.bonus_condition.met, ok.forfeited], [18000, true, 0]);
  assert.match(ok.note, /지킴/);

  // 10월분 미달 → 0 · 6% 몫은 귀속(forfeited)
  const miss = E.computeStaffSalary(st, pays("2026-10"), "2026-10", [cond("2026-10", false)]);
  assert.deepEqual([miss.suggest_commission, miss.commission_full, miss.bonus_condition.met, miss.forfeited], [0, 18000, false, 18000]);
  assert.match(miss.note, /미달/);

  // 판정 줄 없음 → 0(판정 전) · 귀속은 아직 아니다
  const none = E.computeStaffSalary(st, pays("2026-10"), "2026-10", []);
  assert.deepEqual([none.suggest_commission, none.bonus_condition.met, none.forfeited], [0, null, 0]);
  assert.match(none.note, /판정 전/);

  // 다른 직원 · 다른 달 판정은 안 본다 · 조건 인자 생략도 판정 전
  assert.equal(E.computeStaffSalary(st, pays("2026-10"), "2026-10", [cond("2026-10", true, 9), cond("2026-09", true)]).suggest_commission, 0);
  assert.equal(E.computeStaffSalary(st, pays("2026-10"), "2026-10").suggest_commission, 0);

  // 6% 대상이 아닌 직원은 판정과 무관하게 기본급만(종전 그대로)
  const plain = E.computeStaffSalary({ id: 7, name: "직원B", base_salary: 300000, comp_note: "기본급" }, pays("2026-10"), "2026-10", []);
  assert.deepEqual([plain.suggest_commission, plain.bonus_condition, plain.note], [0, null, "기본급만"]);
  assert.equal(E.BONUS_CONDITION_START, "2026-09");
});

// ── 묶음별 단가(§9.82.3 · 주문함 [19] (가) · 오너 OK 2026-11-27) ──────────────
// 옛 33판 120,000 + 새 33판 140,000. 첫 묶음을 11월에 다 쓰고 12/2 에 10판 → 새 묶음 단가로 잰다.
// 주문함 [19] 예시: 섞은 단가면 27,500 · 묶음별이면 29,600(+2,100).
test("묶음별 단가 — 12/1 이후 수업분은 그 판이 속한 결제 묶음 단가(FIFO)", () => {
  assert.equal(E.BUNDLE_UNIT_FROM, "2026-12-01");
  const s = { id: 9001, trainer_id: 5, carry_games: 0, status: "active" };
  const pays = [
    { student_id: 9001, kind: "lesson", games: 33, amount: 120000, paid_at: "2026-10-01" },
    { student_id: 9001, kind: "lesson", games: 33, amount: 140000, paid_at: "2026-11-10" },
  ];
  const old = { student_id: 9001, trainer_id: 5, games: 33, played_at: "2026-11-20", settled_period: "2026-11" };
  const dec = { student_id: 9001, trainer_id: 5, games: 10, played_at: "2026-12-02" };
  assert.equal(E.computeStudent(s, pays, [old, dec], {}).payable, 29600);
  // 같은 10판이 11월이면 종전 섞은 단가(260,000 ÷ 66) 그대로 — 소급 없음
  const nov = { ...dec, played_at: "2026-11-28" };
  assert.equal(E.computeStudent(s, pays, [old, nov], {}).payable, 27500);
});
test("묶음별 단가 — 묶음 경계를 넘는 세션은 나눠 잰다 · 초과분은 마지막 묶음 단가", () => {
  const s = { id: 9002, trainer_id: 5, carry_games: 0, status: "active" };
  const pays = [
    { student_id: 9002, kind: "lesson", games: 10, amount: 45000, paid_at: "2026-11-01" },   // 4,500/판
    { student_id: 9002, kind: "lesson", games: 10, amount: 60000, paid_at: "2026-11-02" },   // 6,000/판
  ];
  const a = { student_id: 9002, trainer_id: 5, games: 5, played_at: "2026-11-20", settled_period: "2026-11" };
  const b = { student_id: 9002, trainer_id: 5, games: 10, played_at: "2026-12-03" };        // 5판 × 4,500 + 5판 × 6,000
  assert.equal(E.computeStudent(s, pays, [a, b], {}).payable, Math.floor((5 * 4500 + 5 * 6000) * 0.7 / 100) * 100);
  const c = { student_id: 9002, trainer_id: 5, games: 8, played_at: "2026-12-05" };         // 5판 6,000 + 초과 3판 6,000
  assert.equal(E.computeStudent(s, pays, [a, b, c], {}).payable, Math.floor((5 * 4500 + 13 * 6000) * 0.7 / 100) * 100);
  // 12월 정정 −2판 → 직전에 쓴 판(새 묶음)의 단가로 뺀다
  const d = { student_id: 9002, trainer_id: 5, games: -2, played_at: "2026-12-06" };
  assert.equal(E.computeStudent(s, pays, [a, b, d], {}).payable, Math.floor((5 * 4500 + 3 * 6000) * 0.7 / 100) * 100);
});

// ── 항목 1163: 원장 + 트레이너 혼합 수강생 정산 단가 · 원장 몫 분리 ──────────────
test("항목 1163 — 혼합 수강생: 원장 회차(결제·수업)가 트레이너 묶음 단가·FIFO 위치를 바꾸지 않는다", () => {
  const staff = [
    { id: 4, name: "이무리", role: "owner" },
    { id: 5, name: "트레이너A", role: "trainer" },
    { id: 2, name: "트레이너B", role: "trainer" },
  ];
  const s = { id: 9101, name: "혼합학생1", trainer_id: 5, carry_games: 0, status: "active" };
  const enrollments = [
    { id: 101, student_id: 9101, trainer_id: 5, games_total: 10, started_on: "2026-10-01", paid_amount: 40000 }, // 4,000/판
    { id: 102, student_id: 9101, trainer_id: 5, games_total: 10, started_on: "2026-11-01", paid_amount: 50000 }, // 5,000/판
    { id: 103, student_id: 9101, trainer_id: 4, games_total: 10, started_on: "2026-11-05", paid_amount: 100000 }, // 원장 10,000/판
  ];
  const pays = [
    { id: 1, student_id: 9101, kind: "lesson", games: 10, amount: 40000, paid_at: "2026-10-01", lesson_enrollment_id: 101 },
    { id: 2, student_id: 9101, kind: "lesson", games: 10, amount: 50000, paid_at: "2026-11-01", lesson_enrollment_id: 102 },
    { id: 3, student_id: 9101, kind: "lesson", games: 10, amount: 100000, paid_at: "2026-11-05", lesson_enrollment_id: 103 },
  ];
  const sess = [
    { student_id: 9101, trainer_id: 5, games: 5, played_at: "2026-11-10", settled_period: "2026-11", lesson_enrollment_id: 101 },
    { student_id: 9101, trainer_id: 4, games: 10, played_at: "2026-11-15", lesson_enrollment_id: 103 }, // 원장 10판 — FIFO 밀면 안 됨
    { student_id: 9101, trainer_id: 5, games: 5, played_at: "2026-12-05", lesson_enrollment_id: 101 },  // 트레이너 1차 묶음 잔여 5판(4,000/판)
  ];
  const r = E.computeStudent(s, pays, sess, {}, { staff, enrollments });
  // 원장 10판이 트레이너 FIFO 를 밀지 않았으므로 12/5 5판은 1차 묶음(4,000/판)으로 계산 → 5 × 4,000 × 0.70 = 14,000원
  assert.equal(r.payable, 14000, "원장 몫 제외 · 트레이너 1차 묶음 단가 유지");
  assert.deepEqual(r.payable_by_trainer, { 5: 14000 });
  assert.deepEqual(r.unsettled_games_by_trainer, { 5: 5 });
  assert.equal(r.paid_amount, 90000, "트레이너 정산 대상 결제금액만");
  assert.equal(r.paid_games, 20, "트레이너 정산 대상 결제판수만");
  assert.equal(r.unit_price, 4500, "원장 100,000/10판이 트레이너 단가를 끌어올리지 않는다");
  assert.equal(E.computeTrainer(staff[1], [r], [], {}).lesson_accrued, 14000);

  // 원장 결제가 트레이너 결제보다 먼저 들어온 경우에도 트레이너 수업이 원장 단가(10,000/판)를 먹지 않는다
  const s2 = { id: 9102, name: "혼합학생2", trainer_id: 5, carry_games: 0, status: "active" };
  const enr2 = [
    { id: 201, student_id: 9102, trainer_id: 4, games_total: 10, started_on: "2026-09-01", paid_amount: 100000 },
    { id: 202, student_id: 9102, trainer_id: 5, games_total: 21, started_on: "2026-10-01", paid_amount: 90000 },
  ];
  const pays2 = [
    { id: 11, student_id: 9102, kind: "lesson", games: 10, amount: 100000, paid_at: "2026-09-01", lesson_enrollment_id: 201 },
    { id: 12, student_id: 9102, kind: "lesson", games: 21, amount: 90000, paid_at: "2026-10-01", lesson_enrollment_id: 202 },
  ];
  const sess2 = [
    { student_id: 9102, trainer_id: 4, games: 5, played_at: "2026-12-01", lesson_enrollment_id: 201 },
    { student_id: 9102, trainer_id: 5, games: 6, played_at: "2026-12-03", lesson_enrollment_id: 202 },
    { student_id: 9102, trainer_id: 4, games: -2, played_at: "2026-12-04", lesson_enrollment_id: 201 }, // 원장 음수 정정도 트레이너 지급에 무영향
  ];
  const r2 = E.computeStudent(s2, pays2, sess2, {}, { staff, enrollments: enr2 });
  assert.equal(r2.payable, 18000, "6 × (90,000/21) × 0.70 = 18,000");
  assert.deepEqual(r2.payable_by_trainer, { 5: 18000 });
  assert.equal(r2.unit_price, Math.round(90000 / 21));

  // 묶음 시행 전(11월 · 섞은 단가 구간)에도 원장 결제는 트레이너 단가에서 제외된다
  const r2Nov = E.computeStudent(s2, pays2, [
    { student_id: 9102, trainer_id: 4, games: 5, played_at: "2026-11-10" },
    { student_id: 9102, trainer_id: 5, games: 6, played_at: "2026-11-20" },
  ], {}, { staff, enrollments: enr2 });
  assert.equal(r2Nov.payable, 18000);
  assert.deepEqual(r2Nov.payable_by_trainer, { 5: 18000 });

  // 두 트레이너 대타 진행은 종전처럼 트레이너 풀 공유 · 원장만 분리
  const r2Sub = E.computeStudent(s2, pays2, [
    { student_id: 9102, trainer_id: 4, games: 5, played_at: "2026-12-01" },
    { student_id: 9102, trainer_id: 2, games: 6, played_at: "2026-12-02" }, // 트레이너B 대타
  ], {}, { staff, enrollments: enr2 });
  assert.deepEqual(r2Sub.payable_by_trainer, { 2: 18000 });
  assert.equal(r2Sub.payable, 18000);
});

test("항목 1163 — 미연결 결제(메모·등록 일치)와 원장 이월판수(carry_games)도 원장·트레이너를 정확히 가른다", () => {
  const staff = [
    { id: 4, name: "이무리", role: "owner" },
    { id: 5, name: "트레이너A", role: "trainer" },
  ];
  // 1) lesson_enrollment_id 없이 memo(담당 이무리 · 이무리 개인레슨)로 원장 결제 판별
  const s = { id: 9103, trainer_id: 5, carry_games: 0, status: "active" };
  const pays = [
    { id: 21, student_id: 9103, kind: "lesson", games: 10, amount: 55000, paid_at: "2026-11-01", memo: "payreq#1 대응 · 담당 이무리 · 승인 자동 편입" },
    { id: 22, student_id: 9103, kind: "lesson", games: 10, amount: 55000, paid_at: "2026-11-02", memo: "원장이 손으로 올림 · 이무리 개인레슨 10회" },
    { id: 23, student_id: 9103, kind: "lesson", games: 10, amount: 45000, paid_at: "2026-11-03", memo: "payreq#2 대응 · 담당 트레이너A" },
  ];
  const r = E.computeStudent(s, pays, [
    { student_id: 9103, trainer_id: 4, games: 10, played_at: "2026-12-01" },
    { student_id: 9103, trainer_id: 5, games: 10, played_at: "2026-12-02" },
  ], {}, { staff });
  assert.equal(r.unit_price, 4500);
  assert.equal(r.payable, E.floor100(10 * 4500 * 0.70));

  // 2) 메모도 없고 lesson_enrollment_id도 없을 때 (시작일·판수·금액) 일치 등록으로 원장 결제 판별
  const enr = [
    { id: 301, student_id: 9104, trainer_id: 4, games_total: 10, started_on: "2026-11-05", paid_amount: 100000 },
    { id: 302, student_id: 9104, trainer_id: 5, games_total: 10, started_on: "2026-11-06", paid_amount: 40000 },
  ];
  const rMatch = E.computeStudent(
    { id: 9104, trainer_id: 5, carry_games: 0, status: "active" },
    [
      { id: 31, student_id: 9104, kind: "lesson", games: 10, amount: 100000, paid_at: "2026-11-05" },
      { id: 32, student_id: 9104, kind: "lesson", games: 10, amount: 40000, paid_at: "2026-11-06" },
    ],
    [{ student_id: 9104, trainer_id: 5, games: 5, played_at: "2026-12-05" }],
    {}, { staff, enrollments: enr },
  );
  assert.equal(rMatch.payable, E.floor100(5 * 4000 * 0.70));

  // 3) 원장 담당 학생의 carry_games 는 트레이너 FIFO 위치를 밀지 않는다
  const rCarry = E.computeStudent(
    { id: 9105, trainer_id: 4, carry_games: 10, status: "active" },
    [
      { id: 41, student_id: 9105, kind: "lesson", games: 10, amount: 40000, paid_at: "2026-10-01", lesson_enrollment_id: 401 },
      { id: 42, student_id: 9105, kind: "lesson", games: 10, amount: 60000, paid_at: "2026-11-01", lesson_enrollment_id: 402 },
    ],
    [{ student_id: 9105, trainer_id: 5, games: 5, played_at: "2026-12-05" }],
    {},
    {
      staff,
      enrollments: [
        { id: 401, student_id: 9105, trainer_id: 5, games_total: 10, started_on: "2026-10-01", paid_amount: 40000 },
        { id: 402, student_id: 9105, trainer_id: 5, games_total: 10, started_on: "2026-11-01", paid_amount: 60000 },
      ],
    },
  );
  assert.equal(rCarry.payable, E.floor100(5 * 4000 * 0.70), "원장 이월 10판이 트레이너 1차 묶음(4,000원)을 건너뛰게 하지 않는다");
});

test("항목 1163 — /api/admin/overview 와 /api/admin/export.csv 의 지급예정에 원장 몫이 섞이지 않는다", async () => {
  const prevUrl = process.env.SUPABASE_URL, prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY, prevSec = process.env.SESSION_SECRET;
  Object.assign(process.env, { SUPABASE_URL: "http://fake.test", SUPABASE_SERVICE_ROLE_KEY: "fake-key", SESSION_SECRET: "fake-secret" });
  try {
    const routes = {};
    const fakeApp = {
      use: () => {},
      get: (path, fn) => { routes[path] = fn; },
      post: () => {}, patch: () => {}, delete: () => {}, put: () => {},
    };
    const db = {
      staff: [
        { id: 4, name: "이무리", role: "owner", discord_id: "owner1", active: true },
        { id: 5, name: "트레이너A", role: "trainer", discord_id: "tr5", active: true },
      ],
      students: [
        { id: 10, name: "혼합수강생", discord_nick: "mix10", trainer_id: 5, carry_games: 0, status: "active" },
        { id: 11, name: "원장전용", discord_nick: "own11", trainer_id: 4, carry_games: 0, status: "active" },
      ],
      lesson_enrollments: [
        { id: 101, student_id: 10, trainer_id: 5, games_total: 21, started_on: "2026-11-01", status: "active", paid_amount: 90000, bonus_games: 0 },
        { id: 102, student_id: 10, trainer_id: 4, games_total: 10, started_on: "2026-11-10", status: "active", paid_amount: 100000, bonus_games: 0 },
        { id: 103, student_id: 11, trainer_id: 4, games_total: 10, started_on: "2026-11-12", status: "active", paid_amount: 100000, bonus_games: 0 },
      ],
      payments: [
        { id: 1, student_id: 10, kind: "lesson", games: 21, amount: 90000, net_amount: 90000, paid_at: "2026-11-01", lesson_enrollment_id: 101 },
        { id: 2, student_id: 10, kind: "lesson", games: 10, amount: 100000, net_amount: 100000, paid_at: "2026-11-10", lesson_enrollment_id: 102 },
        { id: 3, student_id: 11, kind: "lesson", games: 10, amount: 100000, net_amount: 100000, paid_at: "2026-11-12", lesson_enrollment_id: 103 },
      ],
      lesson_sessions: [
        { student_id: 10, trainer_id: 4, games: 5, played_at: "2026-12-02", settled_period: null, lesson_enrollment_id: 102 },
        { student_id: 10, trainer_id: 5, games: 6, played_at: "2026-12-05", settled_period: null, lesson_enrollment_id: 101 },
        { student_id: 11, trainer_id: 4, games: 5, played_at: "2026-12-03", settled_period: null, lesson_enrollment_id: 103 },
      ],
      payouts: [], graduations: [], courses: [], v_panel_roster: [], staff_month_conditions: [],
    };
    mount(fakeApp, {
      getUser: () => ({ id: "owner1", name: "이무리", isStaff: true }),
      sbSelect: async (t, q) => {
        const rows = db[t] || [];
        if (t === "staff" && /discord_id=eq\.owner1/.test(q)) return [db.staff[0]];
        return rows;
      },
      sbInsert: async () => ({}), sbPatch: async () => ({}), sbDelete: async () => ({}),
      schemaOptional: { "payments.net_amount": true, "payments.fee_amount": true, "payments.voided_at": true, "payments.settled_period": true },
    });

    const invoke = async (path) => {
      let status = 200, body = null;
      const res = {
        status(code) { status = code; return this; },
        setHeader() {},
        json(v) { body = v; return this; },
        send(v) { body = v; return this; },
      };
      await routes[path]({ query: {}, originalUrl: path, method: "GET" }, res);
      return { status, body };
    };

    const ov = await invoke("/api/admin/overview");
    assert.equal(ov.status, 200);
    const mix = ov.body.students.find((x) => x.student_id === 10);
    const own = ov.body.students.find((x) => x.student_id === 11);
    assert.equal(mix.payable, 18000, "overview 혼합 학생 줄: 트레이너 몫 18,000원만 (원장 몫 제외)");
    assert.deepEqual(mix.payable_by_trainer, { 5: 18000 });
    assert.equal(mix.payable_by_trainer[4], undefined);
    assert.equal(own.payable, 0, "overview 원장 전용 학생 줄: 지급예정 0원");
    assert.deepEqual(own.payable_by_trainer, {});
    assert.equal(ov.body.trainers.find((t) => t.staff_id === 5).lesson_accrued, 18000);

    const csvRes = await invoke("/api/admin/export.csv");
    assert.equal(csvRes.status, 200);
    const lines = String(csvRes.body).replace(/^\uFEFF/, "").split("\r\n");
    const mixRow = lines.find((l) => l.startsWith("혼합수강생,")).split(",");
    const ownRow = lines.find((l) => l.startsWith("원장전용,")).split(",");
    // head: 수강생[0],디코닉[1],담당트레이너ID[2],결제금액[3],결제판수[4],1차판수[5],이월판수[6],신규진행[7],남은판수[8],지급율[9],재결제분[10],지급예정[11]
    assert.deepEqual([mixRow[3], mixRow[4], mixRow[7], mixRow[11]], ["90000", "21", "6", "18000"]);
    assert.deepEqual([ownRow[3], ownRow[4], ownRow[7], ownRow[11]], ["0", "0", "0", "0"]);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevSec === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = prevSec;
  }
});
