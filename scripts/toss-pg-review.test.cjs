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
function loadConsultFee(globals = {}) {
  const i = APPLY.indexOf("function consultFee(applyType){");
  const j = APPLY.indexOf("\n}", i);
  assert.ok(i > 0 && j > i, "consultFee 블록");
  const box = { ...globals };
  vm.runInNewContext(APPLY.slice(i, j + 2) + "\nthis.consultFee = consultFee;", box);
  return (t) => JSON.parse(JSON.stringify(box.consultFee(t)));
}

test("신청서 5개 상품(레벨 테스트 + 주말 자유반·통합반 4종) = 결제위젯 금액 · 상품명(consultFee) · 임의 금액 결제칸 0건", () => {
  const fee = loadConsultFee();
  const PRODUCTS = [
    ["레벨 테스트", 20000, "20,000원"],
    ["주말 자유반", 199000, "199,000원"],
    ["주말 자유반 직강생가", 149000, "149,000원"],
    ["주말 자유반 체험", 39000, "39,000원"],
    ["통합반", 429000, "429,000원"],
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
    assert.ok(!/(?:충전|포인트|잔액|적립|\d+P\b)/.test(f.name), type + " 충전/포인트/P 표기 금지: " + f.name);
    names.add(f.name);
  }
  assert.equal(names.size, PRODUCTS.length, "상품명이 서로 다르다");
  // 주말 자유반 · 통합반 4종 키 직행 · 필수 안내 문구(직강생 전용가 · 체험 차감 · 정본 설명) 검증
  assert.equal(fee("weekend").amount, 199000);
  assert.equal(fee("weekend").grobleKey, "weekend");
  assert.ok(fee("weekend").note.includes("토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요"), "주말 자유반 정본 설명");
  assert.equal(fee("weekendDirect").amount, 149000);
  assert.equal(fee("weekendDirect").grobleKey, "weekendDirect");
  assert.ok(fee("weekendDirect").note.includes("이무리 직강 수강생 전용가 · 확인 후 적용"), "직강생가 필수 안내");
  assert.equal(fee("weekendTrial").amount, 39000);
  assert.equal(fee("weekendTrial").grobleKey, "weekendTrial");
  assert.ok(fee("weekendTrial").note.includes("정규 등록 시 39,000원 차감"), "체험 차감 필수 안내");
  assert.equal(fee("combo").amount, 429000);
  assert.equal(fee("combo").grobleKey, "combo");
  assert.ok(APPLY.includes('id="groblePayLink"'), "그로블 링크 슬롯 버튼");
  assert.ok(APPLY.includes("/api/payments/weekend-links"), "그로블 링크 슬롯 조회 API");
  for (const k of ['"weekend":', '"weekenddirect":', '"weekendtrial":', '"combo":']) {
    assert.ok(APPLY.includes(k), "결제 직행 ?pay= 매핑: " + k);
  }
  // 레슨 수강권과 시간권은 이 신청서에서 결제하지 않는다 — 시간권 값은 디스코드 신청 칸에만 보인다
  assert.ok(!/lesson(?:10|20|30|100)|applyType" value="레슨/.test(APPLY), "레슨 결제 상품 없음");
  // 결제위젯에 정해진 상품 금액만 들어가며 임의 금액 결제칸이 없다
  assert.ok(/setAmount\(\{ currency: "KRW", value: fee\.amount \}\)/.test(APPLY), "setAmount");
  assert.ok(APPLY.includes("orderName: currentFee.name"), "orderName");
  assert.ok(!/원하는\s*만큼/.test(APPLY), "원하는 만큼 결제 문구 없음");
  assert.ok(!/<input[^>]+name="(?:amount|customAmount|payAmount)"/i.test(APPLY), "임의 금액 입력 input 없음");
});

test("신청 직후 토스 결제위젯이 기본 · 계좌이체 전환이 살아 있다", () => {
  assert.ok(/const PAYMENT_LIVE = true;/.test(APPLY), "PAYMENT_LIVE = true (오너 12/4 · PG 심사원이 결제창을 바로 봐야 함)");
  assert.ok(APPLY.includes(".pay-switch[hidden],.contact-box[hidden]{display:none}"), "숨긴 버튼과 연락 칸이 display 때문에 다시 보이면 안 된다(주소 없는 그로블 버튼이 레슨 결제 화면에 보였다)");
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

function visibleHtmlText(html) {
  const s = String(html || "");
  const lower = s.toLowerCase();
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (s.startsWith("<!--", i)) {
      const end = s.indexOf("-->", i + 4);
      i = end < 0 ? s.length : end + 3;
    } else if (s[i] === "<") {
      const close = s.indexOf(">", i + 1);
      if (close < 0) break;
      const tag = lower.slice(i + 1, close).trim();
      const skip = /^script(?:\s|$|\/)/.test(tag) ? "</script" : /^style(?:\s|$|\/)/.test(tag) ? "</style" : null;
      i = close + 1;
      if (skip) {
        const end = lower.indexOf(skip, i);
        if (end < 0) break;
        const endGt = s.indexOf(">", end + skip.length);
        i = endGt < 0 ? s.length : endGt + 1;
      }
      out.push(" ");
    } else {
      const next = s.indexOf("<", i);
      out.push(next < 0 ? s.slice(i) : s.slice(i, next));
      i = next < 0 ? s.length : next;
    }
  }
  return out.join("").replace(/\s+/g, " ");
}

test("그로블 시간권 상품 셋은 새 시간권 카드에만 이어진다 — 화면 글에 옛 레슨 카드가 없다", () => {
  const H = require("../hour-pass.js"), index = read("index.html");
  assert.deepEqual(H.PASSES.map((p) => [p.hours, p.won, p.card]), [[8, 99000, "gD3mTv"], [24, 290000, "9tTaRh"], [48, 550000, "fKprge"]]);
  for (const p of H.PASSES) assert.ok(!index.includes(p.card), p.card);
  assert.ok(index.includes("data-hp-cards"));
});

function loadValidityFn(html) {
  const norm = html.replace(/\r\n/g, "\n");
  const i = norm.indexOf("function applyVoucherValidity(months){");
  const j = norm.indexOf("\n}\napplyVoucherValidity(", i);
  assert.ok(i > 0 && j > i, "applyVoucherValidity 블록");
  assert.ok(/const VOUCHER_VALIDITY_MONTHS = null;/.test(norm), "VOUCHER_VALIDITY_MONTHS = null 보류");
  return (months) => {
    const slots = [...norm.matchAll(/data-voucher-validity="([^"]+)"/g)].map((m) => ({
      tpl: m[1],
      textContent: "",
      hidden: true,
      getAttribute(k) { return k === "data-voucher-validity" ? this.tpl : null; },
    }));
    const box = { document: { querySelectorAll: () => slots } };
    vm.runInNewContext(norm.slice(i, j + 2) + "\napplyVoucherValidity(" + JSON.stringify(months) + ");", box);
    return slots;
  };
}

test("수강권 표기 · 쓰는 규칙 · 환불 규정 · 충전/포인트 흔적 0건 · 유효기간 보류 슬롯", () => {
  const RULE = "그룹 · 관전형 레슨 1판 = 1회 · 개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회";
  const REFUND = "남은 회차 × 회당 단가 · 위약금 없음 · 처음 결제한 수단으로 환불";
  const HOUR_REFUND = "결제 금액 − 쓴 시간의 값 − 결제 금액의 10%(위약금)";
  const terms = read("terms.html");
  assert.ok(terms.includes("회원 간 양도 및 현금화가 불가"), "약관 제6조의2 양도·현금화 불가");
  assert.ok(terms.includes("온라인 1:1·그룹 교육 수강권"), "약관 제6조의2 온라인 교육 수강권 명시");
  assert.ok(terms.includes("<h2>제7조 (환불 규정)</h2>"), "약관 제7조");
  assert.ok(terms.includes(RULE), "약관 쓰는 규칙");
  assert.ok(terms.includes(REFUND) && terms.includes(HOUR_REFUND), "약관 환불 문구 — 전에 산 회차 · 시간권");

  // 결제/약관/영수증 전 페이지에서 충전·포인트·잔액·적립·P·하드코딩 6개월 흔적 0건
  const FORBIDDEN_COPY = /충전|포인트|잔액|적립|판수\s*충전|포인트\s*마켓|\b(?:10|20|30|100)P\b|1P당|남은\s*P|잔여\s*P|수강권\(P\)|결제일로부터\s*6개월|○개월/;
  for (const p of ["index.html", "apply.html", "terms.html", "payment-success.html", "payment-fail.html"]) {
    const txt = visibleHtmlText(read(p));
    const m = FORBIDDEN_COPY.exec(txt);
    assert.equal(m, null, `${p} 금지 문구 잔존: ${m && m[0]}`);
  }

  for (const p of ["index.html", "apply.html"]) {
    const html = read(p);
    assert.ok(/남은 회차 × 회당 단가/.test(html) && /위약금은 없/.test(html) && html.includes("처음 결제한 수단으로 돌려드려요"), `${p} 전에 산 회차 환불`);
    assert.ok(/양도와 현금화(?:는 되지|가 되지) 않아요/.test(html), `${p} 양도·현금화 불가`);
    assert.ok(html.includes("예약한 날 진행"), `${p} 레벨 테스트 진행일`);
    assert.ok(html.includes("이용약관 제7조") || html.includes("제6조의2 · 제7조"), `${p} 제7조`);
    assert.ok(html.includes("data-hp-terms") && html.includes("data-hp-cancel"), `${p} 시간권 조건 · 취소 규칙`);
  }
  for (const p of ["terms.html"]) {
    const html = read(p);
    // 유효기간 보류 슬롯: null → 숨김/빈 문자열, 6 주입 → 구매일부터 6개월 표시
    const runValidity = loadValidityFn(html);
    const hiddenSlots = runValidity(null);
    assert.ok(hiddenSlots.length >= 1, `${p} 유효기간 슬롯 존재`);
    for (const s of hiddenSlots) {
      assert.equal(s.hidden, true, `${p} null 시 숨김`);
      assert.equal(s.textContent, "", `${p} null 시 텍스트 비움`);
    }
    const shownSlots = runValidity(6);
    for (const s of shownSlots) {
      assert.equal(s.hidden, false, `${p} 값 주입 시 노출`);
      assert.ok(s.textContent.includes("구매일부터 6개월"), `${p} 구매일부터 6개월 표시: ${s.textContent}`);
    }
  }
});

test("비밀키는 프론트에 없다 · 클라이언트 키는 심사 전 테스트 키", () => {
  const htmls = fs.readdirSync(ROOT).filter((f) => f.endsWith(".html"));
  for (const f of htmls) assert.ok(!/(test|live)_g?sk_[A-Za-z0-9]/.test(read(f)), f + " 시크릿 키");
  assert.ok(/const TOSS_CLIENT_KEY = "test_gck_[A-Za-z0-9]+";/.test(APPLY), "테스트 위젯 클라이언트 키");
});

// ═══ 레드팀 FIX_BEFORE_MERGE 4건(#768 · 12/4) ═══
const TC = require("../toss-confirm.cjs");

function fakeRes() {
  const r = { code: 200, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}
// 토스 API · 디스코드 웹훅 · Supabase 를 흉내 낸다(네트워크 없음 · express 없음)
function harness({ secret = "live_gsk_x", toss = {}, patchRows = [{ id: 1 }], supabase = "https://sb", consults = [] } = {}) {
  const calls = { toss: [], hook: [], patch: [], select: [] };
  const fetch = async (url, opt) => {
    if (url.startsWith("https://hook")) { calls.hook.push(JSON.parse(opt.body)); return { ok: true, json: async () => ({}) }; }
    calls.toss.push({ url, body: JSON.parse(opt.body) });
    const data = url.endsWith("/cancel") ? { status: "CANCELED" }
      : { orderId: toss.orderId, orderName: toss.orderName, totalAmount: toss.totalAmount, method: "카드", approvedAt: "2026-12-04T12:00:00+09:00" };
    return { ok: true, status: 200, json: async () => data };
  };
  const sbPatch = async (table, filter, patch) => { calls.patch.push({ table, filter, patch }); return patchRows; };
  const sbSelect = async (_t, q) => { calls.select.push(q); if (consults === "fail") throw Object.assign(new Error("x"), { status: 500 }); return consults.filter((c) => q.includes(`id=eq.${c.id}&`)); };
  const handler = TC.createTossConfirm({ fetch, sbPatch, sbSelect, env: () => ({ TOSS_SECRET_KEY: secret, DISCORD_APPLY_WEBHOOK: "https://hook", SUPABASE_URL: supabase }),
    log: { warn() {}, error() {}, log() {} }, now: () => Date.parse("2026-12-04T03:00:00Z") });
  return { calls, run: async (body) => { const res = fakeRes(); await handler({ body }, res); await new Promise((r) => setImmediate(r)); return res; } };
}
const L30 = "레슨 30회 수강권 (첫날 진단 포함)";
const AT = 1767884340000;                                                     // 레슨을 멈추기 전에 연 결제창(2026-01-08 밤)

test("신청서의 상품은 모두 서버 정본 상품표에 같은 이름 · 금액으로 있다 · 레슨 수강권은 서버에만 남는다(늦은 결제 확인용)", () => {
  const fee = loadConsultFee();
  for (const t of ["레벨 테스트", "주말 자유반", "주말 자유반 직강생가", "주말 자유반 체험", "통합반"]) {
    const f = fee(t);
    const p = TC.PRODUCTS.find((x) => x.key === f.key);
    assert.ok(p && (p.until || p.name) === f.name, "서버 상품표에 " + f.name);
    assert.deepEqual([...p.amounts], [f.amount], f.name + " 정가");
  }
  assert.deepEqual([...TC.ALLOWED_AMOUNTS].sort((a, b) => a - b), [20000, 39000, 55000, 105000, 135000, 149000, 150000, 199000, 429000, 432000, 480000]);
  // 상품 키 표시가 없던 때 열린 결제창 — 이름과 금액으로
  const old = (orderName, amount) => TC.matchProduct({ orderId: "MRI-A7-1733-abcdef", orderName, amount });
  assert.ok(old(L30, 135000) && old("레슨 30회 수강권", 150000) && !old(L30, 20000) && !old("아무 상품", 20000));
});

test("주문번호에 상품 키가 들어가고, 누를 때 이름을 다시 읽는다", () => {
  assert.ok(APPLY.indexOf("currentFee.name = consultFee(currentFee.applyType).name;") < APPLY.indexOf("orderName: currentFee.name"), "누를 때 이름을 다시 읽는다");
  assert.ok(APPLY.includes('"P" + currentFee.key + "-" + Date.now()'), "주문번호에 상품 키");
});

test("1월 8일 밤에 결제창을 열고 0시가 지나 마친 결제 — 옛 이름이든 새 이름이든 상품 키와 금액으로 승인 · 이름은 결제창에 뜬 그대로", async () => {
  const orderId = "MRI-A42-Plesson30-1767884340000-abcdefgh";
  for (const [orderName, shown] of [[L30, L30], ["레슨 30회 수강권", "레슨 30회 수강권"], ["레슨 30회", "레슨 30회 수강권"]]) {
    const h = harness({ toss: { orderId, orderName, totalAmount: 150000 } });
    const res = await h.run({ paymentKey: "pk_night", orderId, amount: 150000 });
    assert.deepEqual([res.code, res.body.ok, res.body.orderName, res.body.consultPaid], [200, true, shown, true], orderName);
    assert.ok(h.calls.hook[0].content.includes("· 항목: " + shown + "\n"));
    assert.equal(h.calls.toss.length, 1, "취소하지 않는다");
  }
  // 창을 열어 둔 사이 서버만 새로 올라간 때 — 키가 없는 주문번호
  const h0 = harness({ toss: { orderId: "MRI-A42-1767884340000-abcdefgh", orderName: L30, totalAmount: 150000 } });
  assert.equal((await h0.run({ paymentKey: "pk_old", orderId: "MRI-A42-1767884340000-abcdefgh", amount: 150000 })).code, 200);
  // 키와 금액이 안 맞거나 · 이름이 다른 상품이거나 · 모르는 키면 취소
  for (const bad of [{ orderId: "MRI-PlevelTest-1-abcdef", orderName: L30, totalAmount: 150000 },
                     { orderId: "MRI-PlevelTest-1-abcdef", orderName: "레슨 100회 수강권", totalAmount: 20000 },
                     { orderId: "MRI-Plesson99-1-abcdef", orderName: L30, totalAmount: 150000 }]) {
    const h = harness({ toss: bad });
    const res = await h.run({ paymentKey: "pk_bad", orderId: bad.orderId, amount: bad.totalAmount });
    assert.deepEqual([res.code, res.body.error, res.body.cancelled], [400, "amount_mismatch", true], bad.orderId + bad.orderName);
    assert.equal(h.calls.patch.length + h.calls.hook.length, 0);
  }
  // 가장 긴 주문번호도 토스 한도(64자) 안
  assert.ok(("MRI-A999999999999-PweekendDirect-1767884340000-abcdefgh").length <= 64);
  assert.equal(TC.consultNoFromOrderId(orderId), 42);
  assert.equal(TC.productKeyFromOrderId("MRI-A42-PweekendTrial-1-x"), "weekendTrial");
});

test("주말 자유반 · 통합반 4종 서버 금액 검증 — 정상 승인 4종 + 위변조/구가격 400 차단 + 짝 불일치 자동 취소 400", async () => {
  const NEW4 = [
    { name: "주말 자유반 (월)", amount: 199000, badMatchAmount: 149000 },
    { name: "주말 자유반 직강생가 (월)", amount: 149000, badMatchAmount: 39000 },
    { name: "주말 자유반 체험 (1일)", amount: 39000, badMatchAmount: 20000 },
    { name: "통합반 (지정 8회 + 주말 자유반 4주)", amount: 429000, badMatchAmount: 199000 },
  ];
  // 1) 4종 정상 승인 (라이브 + 신청번호 없음/있음)
  for (let i = 0; i < NEW4.length; i++) {
    const item = NEW4[i];
    const orderId = `MRI-1734000${i}-wkndtest`;
    const h = harness({ secret: "live_gsk_wk", toss: { orderId, orderName: item.name, totalAmount: item.amount } });
    const res = await h.run({ paymentKey: `pk_wk_${i}`, orderId, amount: item.amount });
    assert.equal(res.code, 200, item.name + " 정상 승인");
    assert.equal(res.body.ok, true);
    assert.equal(res.body.orderName, item.name);
    assert.equal(res.body.amount, item.amount);
    assert.equal(h.calls.toss.length, 1);
    assert.equal(h.calls.hook.length, 1);
  }
  // 2) 구 가격(249,000 · 449,000) 및 1원 위변조 금액은 토스 호출 없이 즉시 400 invalid_amount
  for (const tampered of [249000, 449000, 198999, 148999, 38999, 428999, 199001, 429001]) {
    const h = harness({ toss: { orderId: "MRI-1734-tamper", orderName: "주말 자유반 (월)", totalAmount: tampered } });
    const res = await h.run({ paymentKey: "pk_tamper", orderId: "MRI-1734-tamper", amount: tampered });
    assert.equal(res.code, 400, "위변조 금액 차단: " + tampered);
    assert.equal(res.body.error, "invalid_amount");
    assert.equal(h.calls.toss.length, 0, "토스 승인 API 미호출: " + tampered);
    assert.equal(h.calls.patch.length, 0);
  }
  // 3) 허용 금액이지만 상품명 · 금액 짝 불일치(예: 주말 자유반 199k 이름에 직강생가 149k 결제) → 승인 직후 자동 취소 + 400
  for (const item of NEW4) {
    const h = harness({ toss: { orderId: "MRI-A88-1-mismatch", orderName: item.name, totalAmount: item.badMatchAmount } });
    const res = await h.run({ paymentKey: "pk_mis", orderId: "MRI-A88-1-mismatch", amount: item.badMatchAmount });
    assert.equal(res.code, 400, item.name + " 짝 불일치 400");
    assert.equal(res.body.error, "amount_mismatch");
    assert.equal(res.body.cancelled, true);
    assert.ok(h.calls.toss.some((c) => c.url.endsWith("/pk_mis/cancel")), item.name + " 자동 취소 호출");
    assert.equal(h.calls.patch.length, 0, "신청 상태 미변경");
    assert.equal(h.calls.hook.length, 0, "결제 완료 알림 미발송");
  }
});

test("금액 위변조 — 정본에 없는 금액은 토스 승인 요청 없이 400", async () => {
  for (const amount of [100, 19999, 1, "20000원", 999999]) {
    const h = harness({ toss: { orderId: "MRI-A7-1-abcdef", orderName: L30, totalAmount: 100 } });
    const res = await h.run({ paymentKey: "pk_1", orderId: "MRI-A7-1-abcdef", amount });
    assert.equal(res.code, 400, "amount " + amount);
    assert.equal(res.body.error, "invalid_amount");
    assert.equal(h.calls.toss.length, 0, "토스에 보내지 않는다");
    assert.equal(h.calls.patch.length, 0);
  }
});

test("금액 위변조 — 상품명 · 금액 짝이 어긋나면 승인 직후 취소하고 400 · 신청은 그대로", async () => {
  const h = harness({ toss: { orderId: "MRI-A7-1-abcdef", orderName: "레슨 100회 수강권 (첫날 진단 포함)", totalAmount: 20000 } });
  const res = await h.run({ paymentKey: "pk_1", orderId: "MRI-A7-1-abcdef", amount: 20000 });
  assert.equal(res.code, 400);
  assert.equal(res.body.error, "amount_mismatch");
  assert.ok(h.calls.toss.some((c) => c.url.endsWith("/pk_1/cancel")), "자동 취소");
  assert.equal(h.calls.patch.length, 0, "신청 상태 안 바꿈");
  assert.equal(h.calls.hook.length, 0, "결제 완료 알림 없음");
});

test("테스트 키(test_) 결제 — isTest: true · 운영 알림 라벨 · 신청(슬롯) 상태 안 건드림", async () => {
  const h = harness({ secret: "test_gsk_abc", toss: { orderId: `MRI-A42-${AT}-abcdef`, orderName: L30, totalAmount: 150000 } });
  const res = await h.run({ paymentKey: "pk_1", orderId: `MRI-A42-${AT}-abcdef`, amount: 150000 });
  assert.equal(res.code, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.isTest, true);
  assert.equal(h.calls.patch.length, 0, "테스트 결제는 consults 를 바꾸지 않는다");
  assert.equal(h.calls.hook.length, 1);
  assert.ok(h.calls.hook[0].content.includes("[PG 심사 테스트 결제 — 실제 입금 아님]"), "디스코드 라벨");
  assert.ok(!h.calls.hook[0].content.includes("결제 완료 (실제 결제)"), "실제 결제 알림과 분리");
});

test("라이브 결제 — orderId 신청 번호의 consult 를 paid 로(이틀 뒤 「통장을 확인해 줘」 DM 이 가지 않게) · isTest: false", async () => {
  const h = harness({ secret: "live_gsk_abc", toss: { orderId: `MRI-A42-${AT}-abcdef`, orderName: L30, totalAmount: 135000 } });
  const res = await h.run({ paymentKey: "pk_1", orderId: `MRI-A42-${AT}-abcdef`, amount: 135000 });
  assert.equal(res.code, 200);
  assert.equal(res.body.isTest, false);
  assert.equal(res.body.consultNo, 42);
  assert.equal(res.body.consultPaid, true);
  assert.equal(h.calls.patch.length, 1);
  const p = h.calls.patch[0];
  assert.equal(p.table, "consults");
  assert.equal(p.filter, "id=eq.42&paid_status=eq.unpaid&status=neq.cancelled", "입금 전 · 취소 아닌 신청만");
  assert.equal(p.patch.paid_status, "paid");
  assert.ok(!("intake_state" in p.patch), "신청 완료 전환 · 원장 DM 은 level-test-intake 틱이 한다");
  assert.ok(h.calls.hook[0].content.includes("신청 #42: 입금 완료로 바꿈"));
  // level-test-intake 는 paid_status=eq.unpaid 인 신청만 원장에게 묻고, 이틀이 지나도 취소하지 않는다(§9.64.9)
  const intake = read("level-test-intake.cjs");
  assert.ok(intake.includes("paid_status=eq.unpaid"), "입금 전 신청만 묻는다");
  assert.ok(!/status:\s*"cancelled"/.test(intake), "저절로 취소하지 않는다");
  // 신청 번호 없는 주문(결제 직행 ?pay=)은 아무 신청도 바꾸지 않는다
  const h2 = harness({ toss: { orderId: `MRI-${AT}-abcdef`, orderName: L30, totalAmount: 150000 } });
  const r2 = await h2.run({ paymentKey: "pk_2", orderId: `MRI-${AT}-abcdef`, amount: 150000 });
  assert.equal(r2.code, 200);
  assert.equal(h2.calls.patch.length, 0);
  assert.equal(TC.consultNoFromOrderId("MRI-A9-1-x"), 9);
  assert.equal(TC.consultNoFromOrderId("XMRI-A9-1-x"), null);
});

test("server.js 는 toss-confirm.cjs 하나로 승인한다 · weekend-links 라우트 · npm run check 에 실린다", () => {
  const srv = read("server.js");
  assert.ok(srv.includes('app.post("/api/payments/confirm", require("./toss-confirm.cjs").createTossConfirm('), "라우트");
  assert.ok(srv.includes('app.get("/api/payments/weekend-links", payreqIntake.createWeekendLinksHandler())'), "주말 자유반 그로블 링크 슬롯 라우트");
  assert.equal((srv.match(/api\.tosspayments\.com\/v1\/payments\/confirm/g) || []).length, 0, "옛 인라인 승인 없음");
  assert.ok(read("package.json").includes("node --check toss-confirm.cjs"), "check");
});

test("payStep 맨 위 — 실제 수강생용 계좌이체 바로 접수(테스트 키 동안) · 심사원 결제위젯은 그대로", () => {
  assert.ok(APPLY.includes('const isTestMode = TOSS_CLIENT_KEY.startsWith("test_");'), "isTestMode");
  const ps = APPLY.indexOf('id="payStep"');
  const guard = APPLY.indexOf('id="testGuard"');
  const h2 = APPLY.indexOf("<h2>결제하기</h2>");
  assert.ok(ps > 0 && guard > ps && guard < h2, "결제창 제목보다 위");
  assert.ok(APPLY.includes("<b>수강료는 계좌이체로 보내 주세요</b><br>카드와 간편결제는 심사를 받고 있어서 아래 결제창으로는 돈이 나가지 않아요"), "안내 문구");
  assert.ok(APPLY.includes('id="toDepositTop" type="button">입금 안내 보기</button>'), "버튼");
  assert.ok(APPLY.includes('document.getElementById("payHint").hidden = isTestMode;'), "시험용 결제창에서는 「결제가 끝나면」 줄을 숨긴다");
  assert.ok(APPLY.includes('document.getElementById("testGuard").hidden = !isTestMode;'), "테스트 키일 때만");
  // 버튼 → 신청 재제출 없이 depositStep
  const i = APPLY.indexOf('getElementById("toDepositTop").addEventListener');
  const blk = APPLY.slice(i, APPLY.indexOf("\n});", i));
  assert.ok(blk.includes('showPayStep("depositStep")') && !blk.includes("/api/apply"), "재제출 없음");
  // 심사원 요건 — 위젯 · 약관 · 결제하기 버튼은 그대로
  assert.ok(APPLY.includes('<div id="payment-method"></div>') && APPLY.includes('<div id="agreement"'), "위젯 자리");
  assert.ok(APPLY.includes('id="payBtn" type="button" disabled style="margin-top:14px">결제하기</button>'), "결제하기");
  // successUrl · failUrl 에 신청 번호
  assert.ok(APPLY.includes('const consultQ = currentFee.consultNo ? "?consultNo=" + currentFee.consultNo : "";'));
  assert.ok(APPLY.includes('"/payment-success.html" + consultQ') && APPLY.includes('"/payment-fail.html" + consultQ'));
});

test("payment-success — isTest 면 끝난 것처럼 보이지 않고 보낼 곳을 알린다", () => {
  const html = read("payment-success.html");
  assert.ok(html.includes("if (d.isTest === true)"), "isTest 분기");
  const t = html.slice(html.indexOf("if (d.isTest === true)"), html.indexOf("\n    }", html.indexOf("if (d.isTest === true)")));
  for (const w of ['"doneIcon").hidden = true', '"doneTitle").textContent = "아직 결제되지 않았어요"', '"dAmountLabel").textContent = "신청 금액"', '"testNote").hidden = false']) assert.ok(t.includes(w), w);
  const note = html.slice(html.indexOf('id="testNote" hidden'), html.indexOf('id="useNote"'));
  for (const w of ["계좌이체로 보내 주세요", "1002-4781-4797", "입금이 확인되면 시간을 확정해 드려요"]) assert.ok(note.includes(w), w);
  assert.ok(APPLY.includes("<b>입금이 확인되면 시간을 확정해 드려요</b>"), "신청이 끝난 화면");
  const fail = html.slice(html.indexOf('id="failbox"'), html.indexOf("</main>"));
  assert.ok(!fail.includes('href="apply.html"'), "실패 시 새 신청서로 보내지 않는다");
});

test("레슨 수강권을 팔지 않으니 멤버십 할인 안내도 없다", () => {
  for (const p of ["index.html", "apply.html"]) assert.doesNotMatch(visibleHtmlText(read(p)), /멤버십 (?:가입 시 )?첫 결제|10% 할인|135,000|432,000/, p);
});

test("index.html 금액 · 배린이반과 이무리 직강 비교 카드 · 주말 자유반 · 통합반", () => {
  const INDEX = read("index.html");
  for (const price of ["20,000원", "99,000원", "199,000원", "149,000원", "39,000원", "429,000원"]) assert.ok(INDEX.includes(price), "금액 유지: " + price);
  assert.ok(!INDEX.includes("249,000원") && !INDEX.includes('"249000"'), "구 주말 자유반 가격(249,000) 제거");
  assert.ok(!INDEX.includes("449,000원") && !INDEX.includes('"449000"'), "구 통합반 가격(449,000) 제거");
  assert.ok(!INDEX.includes("직강생 199,000원"), "구 직강생가(199,000) 제거");
  assert.ok(INDEX.includes('"price": "199000"') && INDEX.includes('"price": "429000"'), "JSON-LD 주말 자유반 199000 · 통합반 429000");
  assert.ok(!/"price": "(?:55000|105000|150000|480000|290000|550000)"/.test(INDEX), "JSON-LD 에 옛 레슨 · 직강 값 없음");
  assert.ok(INDEX.includes("토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요"), "주말 자유반 정본 설명 문구");
  assert.ok(INDEX.includes("체험 39,000원(등록하면 차감) · 직강생 149,000원"), "주말 자유반 체험 39,000 유지 · 직강생 149,000");

  const directStart = INDEX.indexOf('id="direct"');
  const directEnd = INDEX.indexOf('id="records"');
  assert.ok(directStart > 0 && directEnd > directStart, "#direct 섹션 범위");
  const directHtml = INDEX.slice(directStart, directEnd);
  assert.ok(directHtml.includes('id="directCompare"'), "비교 섹션 존재");
  assert.ok(directHtml.includes("<h3>배린이반</h3>") && directHtml.includes("월 99,000원"), "비교 카드1: 배린이반 99,000원");
  assert.ok(directHtml.includes('<h3>이무리 직강</h3></div><div class="cmp-price"><b data-hp="from">'), "비교 카드2: 이무리 직강 — 값은 hour-pass.js");
  assert.equal((directHtml.match(/class="cmp-card/g) || []).length, 2, "비교 카드 2장");
  assert.equal((directHtml.match(/class="cmp-fit"/g) || []).length, 2, "카드별 누구에게 맞는지 한 줄 설명 2건");
  assert.ok(directHtml.includes('href="https://discord.gg/szFa7teEJs"'), "디스코드 신청 CTA 유지");
  assert.ok(directHtml.includes('href="https://groble.im/products/saMB9R"'), "배린이반 그로블 카드 결제 CTA 유지");
  assert.ok(!directHtml.includes("data-groble-slot="), "#direct 주말/통합 카드는 그로블 단추 1개만 둔다");
  assert.ok(directHtml.includes('<a class="btn ghost sm" href="https://groble.im/products/6ufTWn" target="_blank" rel="noopener">카드로 결제하기</a>'), "#direct 주말 자유반 그로블 카드로 결제하기 버튼");
  assert.ok(directHtml.includes('<a class="btn ghost sm" href="https://groble.im/products/Phptqp" target="_blank" rel="noopener">카드로 결제하기</a>'), "#direct 통합반 그로블 카드로 결제하기 버튼");
  for (const banned of ["월 40시간", "주 10시간", "시간당"]) assert.ok(!directHtml.includes(banned), "#direct 시간 계산 문구 금지: " + banned);

  const TERMS = read("terms.html");
  for (const want of ["월 199,000원", "직강생 149,000원", "체험 39,000원", "통합반(429,000원", "290,000 : 199,000", "소급 적용하지 않고"]) assert.ok(TERMS.includes(want), "terms.html 주말 자유반·통합반 문구: " + want);
  for (const banned of ["249,000", "449,000", "월 40시간", "주 10시간", "시간당"]) assert.ok(!TERMS.includes(banned), "terms.html 구 가격·시간 계산 문구 금지: " + banned);
});

test("payment-fail — 새 빈 신청서로 보내지 않는다(중복 방지) · 뒤로 가기 우선 · 이어서 진행 안내", () => {
  const html = read("payment-fail.html");
  assert.ok(!/<a[^>]+href="apply\.html"/.test(html), "apply.html 링크 없음");
  assert.ok(html.includes("history.back()"), "뒤로 가기");
  assert.ok(html.includes("이미 접수된 신청서가 있으니") && html.includes("e_muri") && html.includes("1002-4781-4797"), "이어서 진행 안내");
});

test("1월 2일부터 옛 화면에서 연 레슨 결제 — 상품 키가 없어도 토스에 보내기 전에 거절 · 그 전에 신청했거나 창을 열었으면 받는다 · 못 읽으면 잠시 뒤 다시", async () => {
  const stop = Date.parse("2027-01-02T00:00:00+09:00"), before = [{ id: 42, created_at: "2027-01-01T14:59:59Z" }], after = [{ id: 42, created_at: "2027-01-01T15:00:00Z" }];
  const go = async (orderId, amount, consults, orderName = "레슨 10회 수강권") => { const h = harness({ consults, toss: { orderId, orderName, totalAmount: amount } }); return [await h.run({ paymentKey: "pk", orderId, amount }), h]; };
  for (const [amount, name] of [[55000, "레슨 10회 수강권"], [105000, "레슨 20회 수강권"], [150000, "레슨 30회 수강권"], [135000, "레슨 30회 수강권"], [480000, "레슨 100회 수강권"], [432000, "레슨 100회 수강권"]])
    for (const id of [`MRI-${stop}-abcdef`, `MRI-A42-${stop}-abcdef`, "MRI-A42-1-abcdef"]) {
      let [r, h] = await go(id, amount, after, name);
      assert.deepEqual([r.code, r.body, h.calls.toss.length, h.calls.patch.length, h.calls.hook.length], [400, { error: "product_stopped", message: "지금은 새로 신청할 수 없는 상품이에요" }, 0, 0, 0], id + amount);
      if (!id.includes("A42")) continue;
      [r, h] = await go(id, amount, before, name);                               // 그 전에 신청하고 결제만 남은 분
      assert.deepEqual([r.code, h.calls.toss.length], [200, 1], id + amount);
      [r, h] = await go(id, amount, "fail", name);
      assert.deepEqual([r.code, r.body.error, h.calls.toss.length], [503, "check_failed", 0], id + amount);
      assert.match(r.body.message, /돈은 나가지 않았으니/);
    }
  const [ok, h0] = await go(`MRI-${stop - 1}-abcdef`, 55000, []);                // 그 전에 연 결제창
  assert.deepEqual([ok.code, h0.calls.select.length], [200, 0]);
  for (const [name, amount] of [["1:1 정밀 레벨 테스트 (단품)", 20000], ["주말 자유반 (월)", 199000]]) {
    const [r, h] = await go(`MRI-A42-${stop + 1}-abcdef`, amount, "fail", name);
    assert.deepEqual([r.code, h.calls.select.length], [200, 0], name);
  }
  assert.ok(read("payment-success.html").includes("d.message || d.error"), "결과 화면이 그 글을 보여 준다");
  assert.ok(/createTossConfirm\(\{[^}]*sbSelect/.test(read("server.js")), "server.js 가 읽는 함수를 준다");
});

test("신청서 할인 코드 줄은 글자로만 넣는다", () => {
  assert.ok(!/badgeEl\.innerHTML/.test(APPLY));
  assert.ok(APPLY.includes("badgeEl.replaceChildren("));
});

test("apply.html 그로블 카드 결제 링크 — API 응답 대기 전에도 폴백 링크 즉시 표시 후 env 오버라이드 갱신", async () => {
  const norm = APPLY.replace(/\r\n/g, "\n");
  assert.ok(norm.includes('combo: "https://groble.im/products/Phptqp"'), "GROBLE_FALLBACK_LINKS.combo");
  assert.ok(norm.includes('weekend: "https://groble.im/products/6ufTWn"'), "GROBLE_FALLBACK_LINKS.weekend");
  assert.ok(norm.includes("const fallback = AI.safeHttps(GROBLE_FALLBACK_LINKS[grobleKey]);"), "syncGroblePayLink 즉시 폴백");

  const start = norm.indexOf("const GROBLE_FALLBACK_LINKS = {");
  const end = norm.indexOf("\n}\n\nasync function startPayment(", start);
  assert.ok(start > 0 && end > start, "syncGroblePayLink 블록 추출");
  const block = norm.slice(start, end + 2);

  // @apply-intake 의 safeHttps 그대로 사용
  const aiStart = norm.indexOf("// @apply-intake start");
  const aiEnd = norm.indexOf("// @apply-intake end", aiStart);
  assert.ok(aiStart > 0 && aiEnd > aiStart, "@apply-intake 블록 추출");
  const aiBox = { module: { exports: {} } };
  vm.runInNewContext(norm.slice(aiStart, aiEnd), aiBox);
  const AI = aiBox.module.exports;

  function makeHarness(fetchImpl) {
    const el = {
      hidden: true,
      href: "",
      removeAttribute(attr) { if (attr === "href") delete this.href; },
    };
    const box = {
      API_BASE: "https://example.invalid",
      AI,
      currentFee: null,
      fetch: fetchImpl,
      document: { getElementById: (id) => (id === "groblePayLink" ? el : null) },
    };
    vm.runInNewContext(block + "\nthis.syncGroblePayLink = syncGroblePayLink;", box);
    return { box, el };
  }

  // 1) API 응답 대기 중에도 combo · weekend 즉시 폴백 표시 후 env 오버라이드 반영
  let resolveFetch;
  const pendingFetch = () => new Promise((resolve) => { resolveFetch = resolve; });
  const h1 = makeHarness(pendingFetch);
  h1.box.currentFee = { grobleKey: "combo" };
  h1.box.syncGroblePayLink("combo");
  assert.equal(h1.el.hidden, false, "응답 대기 중에도 combo 링크 즉시 노출");
  assert.equal(h1.el.href, "https://groble.im/products/Phptqp", "combo 즉시 폴백 URL");

  resolveFetch({ ok: true, json: async () => ({ ok: true, links: { combo: "https://groble.im/products/OverrideCombo" } }) });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(h1.el.hidden, false, "오버라이드 후에도 노출 유지");
  assert.equal(h1.el.href, "https://groble.im/products/OverrideCombo", "env 오버라이드 갱신");

  // 2) grobleKey 없음(레벨 테스트 등)은 즉시 숨김 + href 제거
  h1.box.currentFee = { grobleKey: "" };
  h1.box.syncGroblePayLink("");
  assert.equal(h1.el.hidden, true, "grobleKey 없으면 숨김");
  assert.equal("href" in h1.el, false, "grobleKey 없으면 href 제거");

  // 3) API 실패 시에도 weekend 즉시 폴백 유지 · 상품 전환 시 지연 응답 무시
  let resolveLate;
  const h2 = makeHarness(() => new Promise((resolve) => { resolveLate = resolve; }));
  h2.box.currentFee = { grobleKey: "weekend" };
  h2.box.syncGroblePayLink("weekend");
  assert.equal(h2.el.hidden, false, "weekend 즉시 노출");
  assert.equal(h2.el.href, "https://groble.im/products/6ufTWn", "weekend 즉시 폴백 URL");

  // 사용자가 레벨 테스트로 바꾼 뒤 이전 응답이 늦게 도착해도 다시 열리지 않는다
  h2.box.currentFee = { grobleKey: "" };
  h2.box.syncGroblePayLink("");
  resolveLate({ ok: true, json: async () => ({ ok: true, links: { weekend: "https://groble.im/products/LateWeekend" } }) });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(h2.el.hidden, true, "상품 전환 뒤 늦은 응답으로 다시 열리지 않음");

  // 4) 네트워크 오류 시에도 즉시 폴백 유지
  const h3 = makeHarness(() => Promise.reject(new Error("network down")));
  h3.box.currentFee = { grobleKey: "weekendTrial" };
  h3.box.syncGroblePayLink("weekendTrial");
  assert.equal(h3.el.hidden, false, "오류 전 즉시 노출");
  assert.equal(h3.el.href, "https://groble.im/products/6ufTWn", "weekendTrial 즉시 폴백");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(h3.el.hidden, false, "네트워크 오류 후에도 폴백 노출 유지");
  assert.equal(h3.el.href, "https://groble.im/products/6ufTWn", "네트워크 오류 후에도 폴백 URL 유지");
});
