// node --test scripts/canonical-pricing-audit.test.cjs
// Item 250 · q_1797172 + q_1797174 §0
// (a) 정본 신규 가격표(10회 55,000 · 20회 105,000 · 30회 150,000/회원 135,000 · 100회 480,000/회원 432,000 · 레벨 테스트 20,000) & 30/100 멤버십 첫 결제 할인 전용(10/20 할인 없음)
// (b) 기존 수강생 12/31 1회 한정 옛 가격 경로 보존 + 2026-12-31T23:59:59+09:00 활성 / 2027-01-01T00:00:00+09:00 자동 종료(서버 · 챗봇 · 통장추론 · UI 게이팅)
// (c) 환불(admin-panel refundAmount) 및 트레이너 지급(computeStudent 0.70) 실제 낸 회당 단가 기준 검증 — 잠긴 월 · 기존 수강생 소급 영향 0%
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const loadPayments = () => import(pathToFileURL(path.join(ROOT, "config/payments.js")).href);

const priceBook = require("../price-book.cjs");
const payreqIntake = require("../payreq-intake.cjs");
const tossConfirm = require("../toss-confirm.cjs");
const bankMatch = require("../bank-match.cjs");
const paymentReceived = require("../payment-received.cjs");

// admin-panel 순수 엔진 마운트(DB/라우트 없음)
const mountAdmin = require("../admin-panel.js");
const noop = () => {};
mountAdmin({ use: noop, get: noop, post: noop, patch: noop, delete: noop, put: noop }, {
  getUser: () => null, sbSelect: async () => [], sbInsert: async () => ({}),
  sbPatch: async () => ({}), sbDelete: async () => ({}),
  schemaOptional: {
    "payments.net_amount": true, "payments.fee_amount": true, "payments.pay_channel": true,
    "payments.voided_at": true, "payments.settled_period": true,
  },
});
const E = require("../admin-panel.js")._engine;

const BEFORE_CUTOFF = Date.parse("2026-12-31T23:59:59+09:00");
const AT_CUTOFF = Date.parse("2027-01-01T00:00:00+09:00");

function runUiCutoffFn(html, nowMs) {
  const norm = html.replace(/\r\n/g, "\n");
  const i = norm.indexOf('const LEGACY_REPURCHASE_CUTOFF_ISO = "2027-01-01T00:00:00+09:00";');
  const j = norm.indexOf("applyLegacyRepurchaseCutoff(Date.now());", i);
  assert.ok(i > 0 && j > i, "UI cutoff 블록 존재");
  const untilEls = [...norm.matchAll(/data-legacy-repurchase-until="([^"]+)"/g)].map((m) => ({
    attr: m[1], hidden: false,
    getAttribute(k) { return k === "data-legacy-repurchase-until" ? this.attr : null; },
  }));
  const afterEls = [...norm.matchAll(/data-legacy-repurchase-after="([^"]+)"/g)].map((m) => ({
    attr: m[1], hidden: true,
    getAttribute(k) { return k === "data-legacy-repurchase-after" ? this.attr : null; },
  }));
  const box = {
    document: {
      querySelectorAll(sel) {
        if (sel === "[data-legacy-repurchase-until]") return untilEls;
        if (sel === "[data-legacy-repurchase-after]") return afterEls;
        return [];
      },
    },
  };
  const code = norm.slice(i, j) + `\nthis.res = applyLegacyRepurchaseCutoff(${JSON.stringify(nowMs)});`;
  vm.runInNewContext(code, box);
  return { active: box.res, untilEls, afterEls };
}

test("(a) 정본 신규 가격표 & 30/100 멤버십 첫 결제 할인 전용(10/20 할인 없음) — 전 표면 단일 일치", async () => {
  const m = await loadPayments();
  assert.deepEqual(m.PRICES, {
    lesson10: 55000,
    lesson20: 105000,
    lesson30: 150000,
    lesson100: 480000,
    levelTest: 20000,
    direct8: 290000,
    weekend: 199000,
    weekendDirect: 149000,
    weekendTrial: 39000,
    combo: 429000,
  });
  assert.deepEqual(m.MEMBERSHIP_FIRST_PRICES, { lesson30: 135000, lesson100: 432000 });
  assert.equal("lesson10" in m.MEMBERSHIP_FIRST_PRICES, false, "10회 멤버십 할인 없음");
  assert.equal("lesson20" in m.MEMBERSHIP_FIRST_PRICES, false, "20회 멤버십 할인 없음");

  // toss-confirm 정본 검증: 10/20은 정가만, 30/100은 정가 + 멤버십 첫 결제 할인가만 허용
  const byName = (prefix) => tossConfirm.PRODUCTS.find((p) => p.name.startsWith(prefix));
  assert.deepEqual([...byName("1:1 정밀 레벨 테스트").amounts], [20000]);
  assert.deepEqual([...byName("레슨 10회 수강권").amounts], [55000]);
  assert.deepEqual([...byName("레슨 20회 수강권").amounts], [105000]);
  assert.deepEqual([...byName("레슨 30회 수강권").amounts], [150000, 135000]);
  assert.deepEqual([...byName("레슨 100회 수강권").amounts], [480000, 432000]);
  assert.equal(tossConfirm.matchProduct("레슨 10회 수강권 (첫날 진단 포함)", 49500), false, "10회 10% 임의 할인 차단");
  assert.equal(tossConfirm.matchProduct("레슨 20회 수강권 (첫날 진단 포함)", 94500), false, "20회 10% 임의 할인 차단");

  // payreq-intake & payment-received 정본 일치
  const portalProds = await payreqIntake.loadProducts();
  assert.deepEqual(portalProds.map((p) => [p.key, p.games, p.amount]), [
    ["lesson10", 10, 55000],
    ["lesson20", 20, 105000],
    ["lesson30", 30, 150000],
    ["lesson100", 100, 480000],
  ]);
  const recvProds = await paymentReceived.loadReceivedProducts();
  assert.deepEqual(recvProds.map((p) => [p.key, p.games, p.amount]), [
    ["lesson10", 10, 55000],
    ["lesson20", 20, 105000],
    ["lesson30", 30, 150000],
    ["lesson100", 100, 480000],
    ["levelTest", 0, 20000],
  ]);
});

test("(b) 기존 수강생 12/31 1회 한정 옛 가격 경로 — 2026-12-31T23:59:59+09:00 활성 / 2027-01-01T00:00:00+09:00 자동 종료(서버·챗봇·통장·UI)", async () => {
  const m = await loadPayments();
  // 1) config/payments.js + payreq-intake.cjs 경계 테스트
  assert.equal(m.isLegacyRepurchaseActive(BEFORE_CUTOFF), true);
  assert.equal(m.isLegacyRepurchaseActive(AT_CUTOFF), false);
  assert.equal(payreqIntake.isLegacyRepurchaseActive(BEFORE_CUTOFF), true);
  assert.equal(payreqIntake.isLegacyRepurchaseActive(AT_CUTOFF), false);

  const priorPay = [{ id: 1, kind: "lesson", games: 21, amount: 90000, paid_at: "2026-11-30", voided_at: null }];
  const newOnlyPay = [{ id: 2, kind: "lesson", games: 10, amount: 55000, paid_at: "2026-12-01", voided_at: null }];
  assert.equal(payreqIntake.checkLegacyEligibility({ payments: priorPay, paymentRequests: [], nowMs: BEFORE_CUTOFF }).eligible, true);
  assert.equal(payreqIntake.checkLegacyEligibility({ payments: priorPay, paymentRequests: [], nowMs: AT_CUTOFF }).reason, "expired");
  assert.equal(payreqIntake.checkLegacyEligibility({ payments: newOnlyPay, paymentRequests: [], nowMs: BEFORE_CUTOFF }).reason, "not_existing_student");
  assert.equal(payreqIntake.checkLegacyEligibility({
    payments: priorPay,
    paymentRequests: [{ id: 9, status: "approved", games: 10, amount: 45000, paid_on: "2026-12-15", memo: "앱 입금 신청 · 기존 수강생 1회 재결제" }],
    nowMs: BEFORE_CUTOFF,
  }).reason, "already_used");

  // 2) price-book.cjs 챗봇 안내 경계
  const factsBefore = priceBook.chatbotPriceFacts(m.PRICES, m.VOUCHER_VALIDITY_MONTHS, { membershipPrices: m.MEMBERSHIP_FIRST_PRICES, nowMs: BEFORE_CUTOFF });
  const factsAt = priceBook.chatbotPriceFacts(m.PRICES, m.VOUCHER_VALIDITY_MONTHS, { membershipPrices: m.MEMBERSHIP_FIRST_PRICES, nowMs: AT_CUTOFF });
  assert.ok(factsBefore.includes("레슨 10회 수강권 45,000원 · 21회 90,000원 · 33회 140,000원"));
  assert.equal(/(?<![0-9,])45,000원/.test(factsAt), false);
  assert.equal(/(?<![0-9,])90,000원/.test(factsAt), false);
  assert.equal(/(?<![0-9,])140,000원/.test(factsAt), false);

  // 3) bank-match.cjs legacyUntil 만료 판정 경계
  const leg33 = m.DEPOSIT_PRODUCTS.find((p) => p.key === "lesson33");
  assert.equal(bankMatch.isLegacyExpired(leg33, BEFORE_CUTOFF), false);
  assert.equal(bankMatch.isLegacyExpired(leg33, AT_CUTOFF), true);

  // 4) index.html & apply.html UI 게이팅 경계(보존 확인 + 자동 숨김)
  for (const page of ["index.html", "apply.html"]) {
    const html = read(page);
    assert.ok(html.includes("12월 31일") && html.includes("45,000원") && html.includes("90,000원") && html.includes("140,000원"), `${page} 기존 수강생 12/31 공지 보존`);
    const before = runUiCutoffFn(html, BEFORE_CUTOFF);
    assert.equal(before.active, true, `${page} 12/31 23:59:59 활성`);
    assert.ok(before.untilEls.length >= 1 && before.untilEls.every((e) => e.hidden === false), `${page} 12/31 23:59:59 노출`);
    assert.ok(before.afterEls.every((e) => e.hidden === true), `${page} 12/31 23:59:59 after 숨김`);

    const at = runUiCutoffFn(html, AT_CUTOFF);
    assert.equal(at.active, false, `${page} 2027-01-01 00:00:00 비활성`);
    assert.ok(at.untilEls.every((e) => e.hidden === true), `${page} 2027-01-01 00:00:00 자동 숨김`);
    assert.ok(at.afterEls.every((e) => e.hidden === false), `${page} 2027-01-01 00:00:00 after 노출`);
  }

  // 5) terms.html 부칙 제5항 보존 + 자동 종료 명시 확인
  const terms = read("terms.html");
  assert.ok(terms.includes("2026년 12월 31일까지 기존 가격(레슨 10회 수강권 45,000원 · 21회 90,000원 · 33회 140,000원)으로 1회 재결제"));
  assert.ok(terms.includes("2027년 1월 1일 0시 KST 자동 종료"));
});

test("(c) 환불(refundAmount) & 트레이너 지급(0.70) — 실제 낸 회당 단가 기준 · 가격표 미참조 · 잠긴 월/기존 수강생 소급 0%", () => {
  // admin-panel.js 는 config/payments.js 또는 price-book.cjs 를 import/require 하지 않는다(구조적 격리 증명)
  const adminSrc = read("admin-panel.js");
  assert.equal(/config\/payments\.js|price-book\.cjs/.test(adminSrc), false, "admin-panel.js 는 가격표 정본을 읽지 않음");

  // ① 환불액 = round100(실제 paid_amount × 유상잔여 ÷ 유상회차) · 보너스 먼저 차감
  // 구 가격(140,000 / 33회) 기존 수강생: 3회 진행 → 30회 남음 → 140,000 × 30 / 33 = 127,272.7 → 127,300 (새 가격 150,000/30 기준 150,000이 아님!)
  assert.equal(E.refundAmount({ games_total: 33, bonus_games: 0, paid_amount: 140000 }, 3), 127300);
  // 구 가격(45,000 / 10회) + 보너스 2회(총 12회): 4회 진행 → 보너스 2회 먼저 차감 + 유상 2회 차감 → 유상잔여 8회 → 45,000 × 8 / 10 = 36,000
  assert.equal(E.refundAmount({ games_total: 12, bonus_games: 2, paid_amount: 45000 }, 4), 36000);
  // 신 가격 멤버십 할인가(135,000 / 30회): 10회 진행 → 20회 남음 → 실제 낸 135,000 × 20 / 30 = 90,000 (정가 150,000 기준 100,000이 아님!)
  assert.equal(E.refundAmount({ games_total: 30, bonus_games: 0, paid_amount: 135000 }, 10), 90000);
  // 신 가격 정가(55,000 / 10회): 2회 진행 → 8회 남음 → 55,000 × 8 / 10 = 44,000
  assert.equal(E.refundAmount({ games_total: 10, bonus_games: 0, paid_amount: 55000 }, 2), 44000);
  // paid_amount 미기입 → 가격표로 추정하지 않고 null
  assert.equal(E.refundAmount({ games_total: 10, bonus_games: 0, paid_amount: null }, 2), null);

  // ② 트레이너 지급(회당 0.70 · BUNDLE_UNIT_FROM 2026-12-01 FIFO 묶음별 실제 단가) & 잠긴 월(settled_period) 소급 0%
  assert.equal(E.RATE_FLAT, 0.70);
  assert.equal(E.BUNDLE_UNIT_FROM, "2026-12-01");
  const student = { id: 8801, trainer_id: 5, carry_games: 0, status: "active" };
  const pays = [
    { student_id: 8801, kind: "lesson", games: 10, amount: 45000, paid_at: "2026-11-15" },   // 기존 4,500/회
    { student_id: 8801, kind: "lesson", games: 30, amount: 135000, paid_at: "2026-12-05" },  // 멤버십 할인 4,500/회
    { student_id: 8801, kind: "lesson", games: 10, amount: 55000, paid_at: "2026-12-10" },   // 신규 정가 5,500/회
  ];
  const lockedNov = { student_id: 8801, trainer_id: 5, games: 5, played_at: "2026-11-25", settled_period: "2026-11" }; // 마감월 동결
  const decOldAndMember = { student_id: 8801, trainer_id: 5, games: 35, played_at: "2026-12-12" }; // 기존 5회(4,500) + 멤버십 30회(4,500)
  const decNew = { student_id: 8801, trainer_id: 5, games: 4, played_at: "2026-12-13" };           // 신규 4회(5,500)

  const out = E.computeStudent(student, pays, [lockedNov, decOldAndMember, decNew], {});
  assert.equal(out.settled_games, 5, "잠긴 11월 5회는 settled_games 로 동결");
  assert.equal(out.unsettled_games, 39, "12월 미정산 39회만 지급 대상");
  // 지급액 = floor100((5*4500 + 30*4500 + 4*5500) * 0.70) = floor100(179500 * 0.70) = floor100(125650) = 125600
  assert.equal(out.payable, E.floor100((5 * 4500 + 30 * 4500 + 4 * 5500) * 0.70));
  assert.equal(out.payable, 125600);
});

test("(d) 그룹(참여형) 레슨 차감 정본 문구(e3777+e3779) — 2시간=5회·3시간=8회·4시간=10회 통일 및 구 1판=1회/그룹 N판 잔존 0건", () => {
  const CANONICAL_GROUP_RULE = "그룹(참여형) 레슨(2시간 연강부터) 2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회";
  const CANONICAL_PERSONAL_RULE = "개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회";
  const STALE_PATTERNS = [
    /그룹\s*·?\s*관전형\s*레슨\s*1판\s*=\s*1회/,
    /1판\s*=\s*1회/,
    /그룹\s*(?:10|20|30|100)판/,
    /실제로\s*한\s*판\s*수만큼/,
  ];

  // 1) index.html: 수강권 4종 카드(10/20/30/100회) + 상단 규칙 + 하단 '수강권 쓰는 규칙' 표 + FAQ
  const indexHtml = read("index.html");
  for (const required of [
    "개인 2시간 또는 그룹 4시간(2시간×2회)",
    "개인 4시간 또는 그룹 8시간",
    "개인 6시간 또는 그룹 12시간",
    "개인 20시간 또는 그룹 40시간",
    "그룹(참여형) 레슨(2시간 연강부터)",
    "2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회",
    CANONICAL_PERSONAL_RULE,
    "<h3>수강권 쓰는 규칙</h3>",
    "그룹(참여형) 2시간 (2시간 연강부터)<b>5회</b>",
    "그룹(참여형) 3시간<b>8회</b>",
    "그룹(참여형) 4시간<b>10회</b>",
  ]) {
    assert.ok(indexHtml.includes(required), `index.html 누락: ${required}`);
  }

  // 2) 전 결제/약관/프리뷰/챗봇 표면 정본 일치 + 오해 소지 문구 0건
  for (const file of ["index.html", "apply.html", "terms.html", "preview-a.html", "preview-b.html", "price-book.cjs"]) {
    const src = read(file);
    assert.ok(src.includes("2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회"), `${file} 그룹 차감 규칙 누락`);
    assert.ok(src.includes(CANONICAL_PERSONAL_RULE), `${file} 개인 차감 규칙 누락`);
    if (file !== "index.html") {
      assert.ok(src.includes(CANONICAL_GROUP_RULE), `${file} 그룹(참여형) 정본 문구 누락`);
    }
    for (const pat of STALE_PATTERNS) {
      assert.equal(pat.test(src), false, `${file} 구 문구 잔존: ${pat}`);
    }
  }

  // 3) server.js 챗봇 SYSTEM_TEMPLATE 도 정본 일치 + 1판 = 1회 0건
  const serverSrc = read("server.js");
  const tpl = serverSrc.slice(serverSrc.indexOf("const SYSTEM_TEMPLATE"), serverSrc.indexOf("const priceBook = require"));
  assert.ok(tpl.includes(CANONICAL_GROUP_RULE), "server.js SYSTEM_TEMPLATE 그룹 차감 규칙 누락");
  assert.ok(tpl.includes(CANONICAL_PERSONAL_RULE), "server.js SYSTEM_TEMPLATE 개인 차감 규칙 누락");
  for (const pat of STALE_PATTERNS) {
    assert.equal(pat.test(tpl), false, `server.js SYSTEM_TEMPLATE 구 문구 잔존: ${pat}`);
  }
});
