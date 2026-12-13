// node --test scripts/weekend-bundle-pricing.test.cjs — 주말 자유반·통합반 가격 인하 회귀 검증 (2026-12-13 · q_1797181)
//   ① 정본 가격(config/payments.js · PRICES · DEPOSIT_PRODUCTS): 주말 자유반 199,000 / 직강생가 149,000 / 체험 39,000 / 통합반 429,000
//   ② 설명 문구 통일: "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요" + 시간 계산 문구 0건
//   ③ 구가격(249,000 / 249000 / 449,000 / 449000) 잔존 0건 (코드·HTML·가격표 전수)
//   ④ 사이트(index.html · apply.html · terms.html · yubi-test.html) + 백엔드(toss-confirm · price-book · bank-match · yubi-leveltest) 동기화
//   ⑤ 기존 결제자 소급 없음(admin-panel.js 환불은 결제 당시 paid_amount 스냅샷 기준)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const loadConfig = () => import(pathToFileURL(path.join(ROOT, "config/payments.js")).href);

const COPY = "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요";
const TIME_CALC_RE = /시간당|총\s*\d+\s*시간|주\s*\d+\s*시간|월\s*\d+\s*시간|회당\s*\d+\s*시간/;
const OLD_PRICE_RE = /249,000|249000|449,000|449000/;

test("config/payments.js — 주말 자유반(199,000)·직강생가(149,000)·체험(39,000)·통합반(429,000) 정본 & 입금 매칭 유일성", async () => {
  const m = await loadConfig();
  const bankMatch = require("../bank-match.cjs");

  assert.equal(m.PRICES.weekend, 199000);
  assert.equal(m.PRICES.weekendDirect, 149000);
  assert.equal(m.PRICES.weekendTrial, 39000);
  assert.equal(m.PRICES.combo, 429000);

  // 입금 추론표(DEPOSIT_PRODUCTS) 금액 유일 매칭 검증
  assert.equal(bankMatch.productFor(m.DEPOSIT_PRODUCTS, 199000)?.key, "weekend");
  assert.equal(bankMatch.productFor(m.DEPOSIT_PRODUCTS, 149000)?.key, "weekendDirect");
  assert.equal(bankMatch.productFor(m.DEPOSIT_PRODUCTS, 39000)?.key, "weekendTrial");
  assert.equal(bankMatch.productFor(m.DEPOSIT_PRODUCTS, 429000)?.key, "combo");

  // 구가격 249,000 / 449,000 매칭 0건
  assert.equal(bankMatch.productsFor(m.DEPOSIT_PRODUCTS, 249000).length, 0);
  assert.equal(bankMatch.productsFor(m.DEPOSIT_PRODUCTS, 449000).length, 0);

  // DEPOSIT_PRODUCTS 전 항목 금액 충돌 0건
  const amounts = m.DEPOSIT_PRODUCTS.map((p) => p.amount);
  assert.equal(new Set(amounts).size, amounts.length, "DEPOSIT_PRODUCTS 금액 중복 없음");
});

test("index.html — 가격 카드 · JSON-LD · 통일 설명 문구 · 시간 계산 문구 0건 · 구가격 0건", () => {
  const html = read("index.html");

  // JSON-LD Offers 동기화
  assert.ok(html.includes('"name": "주말 자유반 (월)", "price": "199000"'), "JSON-LD 주말 자유반 199000");
  assert.ok(html.includes('"name": "통합반", "price": "429000"'), "JSON-LD 통합반 429000");

  // #direct 섹션 가격 카드 & 통일 문구
  const directStart = html.indexOf('id="direct"');
  const directEnd = html.indexOf('id="records"');
  const directHtml = html.slice(directStart, directEnd);

  assert.ok(directHtml.includes("월 199,000원"), "주말 자유반 월 199,000원");
  assert.ok(directHtml.includes("직강생 149,000원"), "주말 자유반 직강생 149,000원");
  assert.ok(directHtml.includes("체험 39,000원(등록하면 차감)"), "주말 자유반 체험 39,000원");
  assert.ok(directHtml.includes("429,000원"), "통합반 429,000원");
  assert.ok(directHtml.includes(COPY), "주말 자유반 통일 설명 문구");

  // 주말 자유반/통합반 카드 블록에 시간 계산 표현 0건
  const weekendCard = directHtml.slice(directHtml.indexOf("<b>주말 자유반</b>"), directHtml.indexOf('<p class="again">'));
  assert.equal(TIME_CALC_RE.test(weekendCard), false, "주말 자유반·통합반 카드에 시간 계산 문구 금지");

  // index.html 전체에 구가격 0건
  assert.equal(OLD_PRICE_RE.test(html), false, "index.html 구가격 잔존 0건");
});

test("apply.html & toss-confirm.cjs — 4종 선택 · 결제 금액 · 위변조 검증 · 통일 설명 문구", () => {
  const apply = read("apply.html");
  const TC = require("../toss-confirm.cjs");

  // consultFee 추출
  const i = apply.indexOf("function consultFee(applyType){");
  const j = apply.indexOf("\n}", i);
  const box = {};
  vm.runInNewContext(apply.slice(i, j + 2) + "\nthis.consultFee = consultFee;", box);
  const fee = (t) => box.consultFee(t);

  const cases = [
    ["주말 자유반", 199000, "주말 자유반 (월 · 4주)"],
    ["주말 자유반 (직강생가)", 149000, "주말 자유반 (직강생가 · 월 4주)"],
    ["주말 자유반 체험", 39000, "주말 자유반 체험 (1일 · 등록 시 차감)"],
    ["통합반", 429000, "통합반 (지정 8회 + 주말 자유반 4주)"],
  ];

  for (const [type, amt, orderName] of cases) {
    const f = fee(type);
    assert.equal(f.amount, amt, `${type} 금액`);
    assert.equal(f.name, orderName, `${type} 상품명`);
    assert.ok(f.desc.includes(COPY), `${type} 통일 설명 문구`);
    assert.equal(TIME_CALC_RE.test(f.desc), false, `${type} 시간 계산 문구 금지`);
    assert.equal(TC.allowedAmount(amt), true, `toss-confirm 허용 금액 ${amt}`);
    assert.equal(TC.matchProduct(orderName, amt), true, `toss-confirm 짝 일치 ${orderName}`);
  }

  // 구가격 위변조 차단
  assert.equal(TC.allowedAmount(249000), false, "구가격 249,000원 차단");
  assert.equal(TC.allowedAmount(449000), false, "구가격 449,000원 차단");
  assert.equal(TC.matchProduct("주말 자유반 (직강생가 · 월 4주)", 199000), false, "직강생가 구가격 199,000원 차단");
  assert.equal(OLD_PRICE_RE.test(apply), false, "apply.html 구가격 잔존 0건");
});

test("terms.html — 주말 자유반 · 통합반 환불 기준 · 정확 검산 숫자 · 소급 없음 부칙 · 시간 계산 문구 0건", () => {
  const terms = read("terms.html");

  const wkIdx = terms.indexOf('id="refund-weekend"');
  const cbIdx = terms.indexOf('id="refund-combo"');
  const bgIdx = terms.indexOf("<td>배린이반</td>");
  assert.ok(wkIdx > 0 && cbIdx > wkIdx && bgIdx > cbIdx, "제7조 주말 자유반 · 통합반 행 존재");

  const block = terms.slice(wkIdx, bgIdx);
  assert.ok(block.includes(COPY), "약관 통일 설명 문구");
  assert.equal(TIME_CALC_RE.test(block), false, "약관 주말 자유반·통합반 시간 계산 문구 금지");

  // 정확 환불 검산 숫자 검증
  assert.equal((199000 * 3) / 4, 149250);
  assert.equal((199000 * 2) / 4, 99500);
  assert.equal((149000 * 3) / 4, 111750);
  assert.equal((149000 * 2) / 4, 74500);
  assert.equal(429000 / 2, 214500);
  for (const num of ["199,000원", "149,000원", "39,000원", "429,000원", "149,250원", "111,750원", "99,500원", "74,500원", "214,500원", "290,000 : 199,000"]) {
    assert.ok(block.includes(num), "약관 환불 검산 숫자: " + num);
  }

  // 부칙 8: 2026-12-13 새 신청분부터 · 기존 결제자 소급 없음
  assert.ok(terms.includes("2026년 12월 13일 이후 새 신청분부터 주말 자유반"), "부칙 시행일");
  assert.ok(terms.includes("소급 변경하지 않습니다"), "부칙 소급 없음 명시");
  assert.equal(OLD_PRICE_RE.test(terms), false, "terms.html 구가격 잔존 0건");
});

test("price-book.cjs · yubi-leveltest.cjs · yubi-test.html — 신가격·통일 문구 동기화 & 구가격 0건", async () => {
  const { PRICES, VOUCHER_VALIDITY_MONTHS } = await require("../price-book.cjs").loadPrices();
  const facts = require("../price-book.cjs").chatbotPriceFacts(PRICES, VOUCHER_VALIDITY_MONTHS);

  assert.ok(facts.includes("주말 자유반: 월 199,000원(직강생가 149,000원 · 체험 39,000원, 등록하면 차감)"), "챗봇 주말 자유반 가격");
  assert.ok(facts.includes(COPY), "챗봇 주말 자유반 통일 설명 문구");
  assert.ok(facts.includes("통합반(지정 8회 + 주말 자유반 4주): 429,000원"), "챗봇 통합반 가격");
  const wkLine = facts.split("\n").find((l) => l.includes("주말 자유반")) || "";
  assert.equal(TIME_CALC_RE.test(wkLine), false, "챗봇 주말 자유반 시간 계산 문구 금지");

  // 유비서 진단 추천 문구 & 화면 동기화
  const yubiJs = read("yubi-leveltest.cjs");
  const yubiHtml = read("yubi-test.html");
  assert.ok(yubiJs.includes("주말 자유반 월 199,000원"), "yubi-leveltest.cjs 신가격");
  assert.ok(yubiHtml.includes("290,000원 / 월 199,000원"), "yubi-test.html 신가격");

  // 핵심 런타임/사이트 파일 전수 구가격(249,000 / 449,000) 0건
  for (const file of ["config/payments.js", "price-book.cjs", "index.html", "apply.html", "terms.html", "toss-confirm.cjs", "yubi-leveltest.cjs", "yubi-test.html"]) {
    assert.equal(OLD_PRICE_RE.test(read(file)), false, `${file} 구가격 잔존 0건`);
  }
});

test("기존 결제자 소급 0건 증명 — admin-panel.js 환불은 결제 당시 paid_amount 스냅샷만 사용", () => {
  const adminSrc = read("admin-panel.js");
  const idx = adminSrc.indexOf("function refundAmount(enr, playedGames)");
  assert.ok(idx > 0, "refundAmount 함수 존재");
  const fnBody = adminSrc.slice(idx, adminSrc.indexOf("\n  }", idx) + 4);
  assert.ok(fnBody.includes("enr.paid_amount"), "등록 행 paid_amount 스냅샷 사용");
  assert.equal(/config\/payments|PRICES|199000|429000/.test(adminSrc), false, "admin-panel.js 정가표 참조 0건 (소급 없음)");
});
