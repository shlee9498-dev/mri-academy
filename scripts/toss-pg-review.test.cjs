// 토스페이먼츠 PG 심사(상점 gshlees6xq) 필수 요건 가드 — 오너 12/4 토스 고객센터 통화 4조건 + 「동·호수까지 다 보여도 완벽하게」 승인
// ① 전 결제 동선 페이지 사업자 정보 = 토스 상점관리자 「회사·MID 정보」 등록 원문(동·호수 포함)
// ② 판매 상품 · 가격 · 서비스 제공 기간 · 환불 규정이 보인다
// ③ apply.html 신청 직후 토스 결제위젯이 기본으로 열리고, 계좌이체(depositStep)로 한 번에 바꿀 수 있다
// ④ 비밀키는 프론트에 없다
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// 토스 등록 원문 그대로 — 한 글자라도 바뀌면 심사 대조가 깨진다
const BIZ = [
  "상호명: 무리아카데미",
  "대표자: 이주형",
  "사업자등록번호: 761-10-02908",
  "통신판매업신고번호: 2026-화도수동-0325",
  "사업장 주소: [12187] 경기도 남양주시 화도읍 녹촌로 51 (신창현 두산 위브) 106동 2002호",
  "010-5264-9498",
  "shlee9498@gmail.com",
];
const PAGES = ["index.html", "apply.html", "terms.html", "privacy.html", "payment-success.html", "payment-fail.html"];

test("결제 동선 6쪽 모두 사업자 정보 원문(동·호수 포함)을 싣는다", () => {
  for (const p of PAGES) {
    const html = read(p);
    for (const s of BIZ) assert.ok(html.includes(s), `${p} — ${s}`);
    // 옛 짧은 주소(화도읍 · 동호수 없음)가 남아 있으면 등록 원문과 어긋난다
    assert.ok(!/주소: 경기도 남양주시 녹촌로 51/.test(html), `${p} 옛 주소`);
  }
});

test("결제 동선 쪽은 이용약관 · 개인정보처리방침 · 환불 규정 링크를 단다", () => {
  for (const p of ["index.html", "apply.html", "payment-success.html", "payment-fail.html"]) {
    const html = read(p);
    assert.ok(html.includes('href="terms.html">이용약관</a>'), p + " 이용약관");
    assert.ok(html.includes('href="privacy.html"><b>개인정보처리방침</b></a>'), p + " 개인정보처리방침");
    assert.ok(html.includes("환불 규정 (이용약관 제7조)"), p + " 환불 규정");
  }
  const files = read("site-files.txt").split(/\r?\n/).map((l) => l.trim());
  for (const p of PAGES) assert.ok(files.includes(p), "site-files.txt " + p);
});

// apply.html 의 consultFee 를 그대로 꺼내 돌린다
const APPLY = read("apply.html");
function loadConsultFee() {
  const i = APPLY.indexOf("function consultFee(applyType){");
  const j = APPLY.indexOf("\n}", i);
  assert.ok(i > 0 && j > i, "consultFee 블록");
  const box = {};
  vm.runInNewContext(APPLY.slice(i, j + 2) + "\nthis.consultFee = consultFee;", box);
  return (t) => JSON.parse(JSON.stringify(box.consultFee(t)));
}

test("신청서 5개 상품 = 결제위젯 금액 · 상품명(consultFee)", () => {
  const fee = loadConsultFee();
  const PRODUCTS = [
    ["레벨 테스트", 20000, "20,000원"],
    ["레슨 바로 시작 (10P)", 55000, "55,000원"],
    ["레슨 바로 시작 (20P)", 105000, "105,000원"],
    ["레슨 바로 시작 (30P)", 150000, "150,000원"],
    ["레슨 바로 시작 (100P)", 480000, "480,000원"],
  ];
  const radios = [...APPLY.matchAll(/name="applyType" value="([^"]+)"[^>]*>([^<]+)</g)];
  assert.equal(radios.length, PRODUCTS.length, "라디오 수");
  const names = new Set();
  for (const [type, amount, won] of PRODUCTS) {
    const r = radios.find((m) => m[1] === type);
    assert.ok(r, "라디오 " + type);
    assert.ok(r[2].includes(won), `${type} 라벨 금액 ${r[2]}`);
    const f = fee(type);
    assert.equal(f.amount, amount, type);
    assert.ok(f.name && f.name.length <= 100, type + " 상품명");   // 토스 orderName 100자 한도
    names.add(f.name);
  }
  assert.equal(names.size, PRODUCTS.length, "상품명이 서로 다르다");
  // 결제위젯에 그 값이 그대로 들어간다
  assert.ok(/setAmount\(\{ currency: "KRW", value: fee\.amount \}\)/.test(APPLY), "setAmount");
  assert.ok(APPLY.includes("orderName: currentFee.name"), "orderName");
});

test("신청 직후 토스 결제위젯이 기본 · 계좌이체 전환이 살아 있다", () => {
  assert.ok(/const PAYMENT_LIVE = true;/.test(APPLY), "PAYMENT_LIVE = true (오너 12/4 · PG 심사원이 결제창을 바로 봐야 함)");
  for (const id of ['id="payStep"', 'id="payment-method"', 'id="agreement"', 'id="payBtn"', 'id="depositStep"', 'id="toDeposit"', 'id="toCard"'])
    assert.ok(APPLY.includes(id), id);
  assert.ok(APPLY.includes("계좌이체(무통장 입금)로 신청하기"), "전환 버튼 문구");
  assert.ok(APPLY.includes('<script src="https://js.tosspayments.com/v2/standard"></script>'), "토스 SDK v2");
  assert.ok(APPLY.includes("renderPaymentMethods") && APPLY.includes("renderAgreement") && APPLY.includes("tossWidgets.requestPayment"), "위젯 렌더 · 결제 요청");
  assert.ok(APPLY.includes('"/payment-success.html"') && APPLY.includes('"/payment-fail.html"'), "success · fail 주소");
  // 계좌이체 안내는 결제창과 같이 미리 채워 둔다 — 전환할 때 신청을 다시 보내지 않는다
  assert.ok(/startDeposit\(payload\.applyType, depositor, d\.consultNo, d\.depositDueAt, d\.depositorName, !PAYMENT_LIVE\)/.test(APPLY), "startDeposit 미리 채움");
  assert.ok(APPLY.includes("토스뱅크 <b>1002-4781-4797</b>"), "입금 계좌 그대로");
});

test("서비스 제공 기간 · 환불 규정이 보인다", () => {
  const terms = read("terms.html");
  assert.ok(terms.includes("레슨 포인트(P)는 결제일부터 6개월"), "약관 제6조의2");
  assert.ok(terms.includes("<h2>제7조 (환불 규정)</h2>"), "약관 제7조");
  for (const p of ["index.html", "apply.html"]) {
    const html = read(p);
    assert.ok(html.includes("결제일로부터 6개월"), p + " 6개월");
    assert.ok(html.includes("예약한 날 진행"), p + " 레벨 테스트 진행일");
    assert.ok(html.includes("이용약관 제7조"), p + " 제7조");
  }
});

test("비밀키는 프론트에 없다 · 클라이언트 키는 심사 전 테스트 키", () => {
  const htmls = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html"));
  for (const f of htmls) assert.ok(!/(test|live)_g?sk_[A-Za-z0-9]/.test(read(f)), f + " 시크릿 키");
  assert.ok(/const TOSS_CLIENT_KEY = "test_gck_[A-Za-z0-9]+";/.test(APPLY), "테스트 위젯 클라이언트 키");
});
