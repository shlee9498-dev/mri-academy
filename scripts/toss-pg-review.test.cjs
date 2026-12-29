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

test("신청서 9개 상품(기존 5종 + 주말 자유반·통합반 4종) = 결제위젯 금액 · 상품명(consultFee) · 임의 금액 결제칸 0건", () => {
  const fee = loadConsultFee();
  const PRODUCTS = [
    ["레벨 테스트", 20000, "20,000원"],
    ["레슨 10회 수강권", 55000, "55,000원"],
    ["레슨 20회 수강권", 105000, "105,000원"],
    ["레슨 30회 수강권", 150000, "150,000원"],
    ["레슨 100회 수강권", 480000, "480,000원"],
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
  // 구 ?pay=10p 등 딥링크 하위호환도 동일 금액·수강권 상품명으로 연결
  assert.equal(fee("레슨 바로 시작 (10P)").name, "레슨 10회 수강권 (첫날 진단 포함)");
  assert.equal(fee("레슨 바로 시작 (30P)").amount, 150000);
  // 결제위젯에 정해진 상품 금액만 들어가며 임의 금액 결제칸이 없다
  assert.ok(/setAmount\(\{ currency: "KRW", value: fee\.amount \}\)/.test(APPLY), "setAmount");
  assert.ok(APPLY.includes("orderName: currentFee.name"), "orderName");
  assert.ok(!/원하는\s*만큼/.test(APPLY), "원하는 만큼 결제 문구 없음");
  assert.ok(!/<input[^>]+name="(?:amount|customAmount|payAmount)"/i.test(APPLY), "임의 금액 입력 input 없음");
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

// 「10회(앱에서 10P)」 · 「20회(앱에서 20P)」 · 「30회(앱에서 30P)」 — 그 회차의 레슨 카드 버튼 바로 앞에 붙어 있을 때만 지나간다(총무 2026-12-30).
// 다른 자리 · 다른 숫자 · 짝이 안 맞는 버튼 옆의 P 는 그대로 남아 아래 FORBIDDEN_COPY 에 걸린다.
const LESSON_CARD = { 10: "gD3mTv", 20: "9tTaRh", 30: "fKprge" };
function withoutCardUnit(html) {
  return html.replace(/<span class="card-unit">(10|20|30)회\(앱에서 \1P\)<\/span>(<a class="pl-pay" href="https:\/\/groble\.im\/products\/(\w+)")/g,
    (all, n, a, id) => (LESSON_CARD[n] === id ? a : all));
}

test("카드 버튼 옆 「10회(앱에서 10P)」 말고 다른 P 는 여전히 걸린다", () => {
  const P = /\b(?:10|20|30|100)P\b/;
  const btn = (n, id) => `<span class="card-unit">${n}회(앱에서 ${n}P)</span><a class="pl-pay" href="https://groble.im/products/${id}">카드로 결제하기</a>`;
  for (const [n, id] of Object.entries(LESSON_CARD)) assert.ok(!P.test(visibleHtmlText(withoutCardUnit(btn(n, id)))), n);
  for (const bad of [btn(100, "gD3mTv"), btn(10, "9tTaRh"), btn(10, "gD3mTv").replace("10P", "20P"), "<p>10회(앱에서 10P)</p>", '<span class="card-unit">10회(앱에서 10P)</span>', "<b>10P</b>", btn(10, "gD3mTv") + "<p>20P</p>"])
    assert.ok(P.test(visibleHtmlText(withoutCardUnit(bad))), bad);
  const index = read("index.html");
  for (const [n, id] of Object.entries(LESSON_CARD)) assert.ok(index.includes(`<span class="card-unit">${n}회(앱에서 ${n}P)</span><a class="pl-pay" href="https://groble.im/products/${id}"`), n + "회 카드 버튼");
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
  const terms = read("terms.html");
  assert.ok(terms.includes("회원 간 양도 및 현금화가 불가"), "약관 제6조의2 양도·현금화 불가");
  assert.ok(terms.includes("온라인 1:1·그룹 교육 수강권"), "약관 제6조의2 온라인 교육 수강권 명시");
  assert.ok(terms.includes("<h2>제7조 (환불 규정)</h2>"), "약관 제7조");
  assert.ok(terms.includes(RULE), "약관 쓰는 규칙");
  assert.ok(terms.includes(REFUND), "약관 환불 문구");

  // 결제/약관/영수증 전 페이지에서 충전·포인트·잔액·적립·P·하드코딩 6개월 흔적 0건
  const FORBIDDEN_COPY = /충전|포인트|잔액|적립|판수\s*충전|포인트\s*마켓|\b(?:10|20|30|100)P\b|1P당|남은\s*P|잔여\s*P|수강권\(P\)|결제일로부터\s*6개월|○개월/;
  for (const p of ["index.html", "apply.html", "terms.html", "payment-success.html", "payment-fail.html"]) {
    const txt = visibleHtmlText(withoutCardUnit(read(p)));
    const m = FORBIDDEN_COPY.exec(txt);
    assert.equal(m, null, `${p} 금지 문구 잔존: ${m && m[0]}`);
  }

  for (const p of ["index.html", "apply.html", "terms.html"]) {
    const html = read(p);
    assert.ok(html.includes(REFUND), `${p} 환불 문구`);
    assert.ok(html.includes("양도·현금화 불가") || html.includes("양도·현금화가 불가") || html.includes("양도 및 현금화가 불가"), `${p} 양도·현금화 불가`);
    if (p !== "terms.html") {
      assert.ok(html.includes("예약한 날 진행"), `${p} 레벨 테스트 진행일`);
      assert.ok(html.includes("이용약관 제7조") || html.includes("제6조의2 · 제7조"), `${p} 제7조`);
    }
    if (p === "index.html") {
      assert.ok(html.includes("그룹 · 관전형 레슨") && html.includes("1판 = 1회") && html.includes("개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회"), "index.html 쓰는 규칙");
    } else {
      assert.ok(html.includes(RULE), `${p} 쓰는 규칙`);
    }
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
function harness({ secret = "live_gsk_x", toss = {}, patchRows = [{ id: 1 }], supabase = "https://sb" } = {}) {
  const calls = { toss: [], hook: [], patch: [] };
  const fetch = async (url, opt) => {
    if (url.startsWith("https://hook")) { calls.hook.push(JSON.parse(opt.body)); return { ok: true, json: async () => ({}) }; }
    calls.toss.push({ url, body: JSON.parse(opt.body) });
    const data = url.endsWith("/cancel") ? { status: "CANCELED" }
      : { orderId: toss.orderId, orderName: toss.orderName, totalAmount: toss.totalAmount, method: "카드", approvedAt: "2026-12-04T12:00:00+09:00" };
    return { ok: true, status: 200, json: async () => data };
  };
  const sbPatch = async (table, filter, patch) => { calls.patch.push({ table, filter, patch }); return patchRows; };
  const handler = TC.createTossConfirm({ fetch, sbPatch, env: () => ({ TOSS_SECRET_KEY: secret, DISCORD_APPLY_WEBHOOK: "https://hook", SUPABASE_URL: supabase }),
    log: { warn() {}, error() {}, log() {} }, now: () => Date.parse("2026-12-04T03:00:00Z") });
  return { calls, run: async (body) => { const res = fakeRes(); await handler({ body }, res); await new Promise((r) => setImmediate(r)); return res; } };
}
const L30 = "레슨 30회 수강권 (첫날 진단 포함)";

test("서버 정본 상품표 = apply.html consultFee 이름 · 금액(기존 5종 + 주말 자유반·통합반 4종)", () => {
  const fee = loadConsultFee();
  const ALL_TYPES = [
    "레벨 테스트", "레슨 10회 수강권", "레슨 20회 수강권", "레슨 30회 수강권", "레슨 100회 수강권",
    "주말 자유반", "주말 자유반 직강생가", "주말 자유반 체험", "통합반",
  ];
  assert.equal(TC.PRODUCTS.length, ALL_TYPES.length, "서버 상품 수 9종");
  for (const t of ALL_TYPES) {
    const f = fee(t);
    const p = TC.PRODUCTS.find((x) => x.key === f.key);
    assert.ok(p && (p.until || p.name) === f.name, "서버 상품표에 " + f.name);
    assert.equal(p.amounts[0], f.amount, f.name + " 정가");
    if (f.member) assert.deepEqual([...p.amounts], [f.amount, f.member], f.name + " 회원가");
    else assert.equal(p.amounts.length, 1, f.name);
  }
  assert.deepEqual([...TC.ALLOWED_AMOUNTS].sort((a, b) => a - b), [20000, 39000, 55000, 105000, 135000, 149000, 150000, 199000, 429000, 432000, 480000]);
  // 상품 키 표시가 없던 때 열린 결제창 — 이름과 금액으로
  const old = (orderName, amount) => TC.matchProduct({ orderId: "MRI-A7-1733-abcdef", orderName, amount });
  assert.ok(old(L30, 135000) && old("레슨 30회 수강권", 150000) && !old(L30, 20000) && !old("아무 상품", 20000));
});

test("결제 상품 이름 — 1월 8일까지 「(첫날 진단 포함)」 · 1월 9일 0시(KST)부터 빠진다 · 금액과 키는 그대로", () => {
  const R = require("../lesson-rules.js");
  const at = (iso) => loadConsultFee({ LESSON_RULES: { ...R, kstToday: () => R.kstToday(Date.parse(iso)) } });
  const before = at("2027-01-08T23:59:59+09:00"), after = at("2027-01-09T00:00:00+09:00");
  for (const [n, amount] of [[10, 55000], [20, 105000], [30, 150000], [100, 480000]]) {
    const a = before(`레슨 ${n}회 수강권`), b = after(`레슨 ${n}회 수강권`);
    assert.deepEqual([a.name, b.name], [`레슨 ${n}회 수강권 (첫날 진단 포함)`, `레슨 ${n}회 수강권`]);
    assert.deepEqual([a.key, a.amount, b.key, b.amount], [`lesson${n}`, amount, `lesson${n}`, amount]);
  }
  for (const t of ["레벨 테스트", "주말 자유반", "통합반"]) assert.deepEqual(before(t), after(t), t);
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
  const h = harness({ secret: "test_gsk_abc", toss: { orderId: "MRI-A42-1-abcdef", orderName: L30, totalAmount: 150000 } });
  const res = await h.run({ paymentKey: "pk_1", orderId: "MRI-A42-1-abcdef", amount: 150000 });
  assert.equal(res.code, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.isTest, true);
  assert.equal(h.calls.patch.length, 0, "테스트 결제는 consults 를 바꾸지 않는다");
  assert.equal(h.calls.hook.length, 1);
  assert.ok(h.calls.hook[0].content.includes("[PG 심사 테스트 결제 — 실제 입금 아님]"), "디스코드 라벨");
  assert.ok(!h.calls.hook[0].content.includes("결제 완료 (실제 결제)"), "실제 결제 알림과 분리");
});

test("라이브 결제 — orderId 신청 번호의 consult 를 paid 로(48시간 자동 취소 방지) · isTest: false", async () => {
  const h = harness({ secret: "live_gsk_abc", toss: { orderId: "MRI-A42-1733-abcdef", orderName: L30, totalAmount: 135000 } });
  const res = await h.run({ paymentKey: "pk_1", orderId: "MRI-A42-1733-abcdef", amount: 135000 });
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
  // level-test-intake 의 기한 만료 조건은 paid_status=neq.paid — paid 가 된 신청은 취소되지 않는다
  assert.ok(read("level-test-intake.cjs").includes("paid_status=neq.paid"), "만료 쪽 조건");
  // 신청 번호 없는 주문(결제 직행 ?pay=)은 아무 신청도 바꾸지 않는다
  const h2 = harness({ toss: { orderId: "MRI-1733-abcdef", orderName: L30, totalAmount: 150000 } });
  const r2 = await h2.run({ paymentKey: "pk_2", orderId: "MRI-1733-abcdef", amount: 150000 });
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
  assert.ok(APPLY.includes("실제 수강 접수는 아래 [계좌이체(무통장 입금)로 바로 접수]를 이용해 주세요</b> · 카드·간편결제는 PG 심사 연동 확인(테스트) 중입니다"), "안내 문구");
  assert.ok(APPLY.includes('id="toDepositTop" type="button">계좌이체(무통장 입금)로 바로 접수</button>'), "버튼");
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

test("payment-success — isTest 면 테스트 결제라고 분명히 표시", () => {
  const html = read("payment-success.html");
  assert.ok(html.includes("if (d.isTest === true)"), "isTest 분기");
  assert.ok(html.includes("PG 심사 테스트 결제 확인 완료 (실제 청구가 발생하지 않은 테스트 건입니다)"), "문구");
  assert.ok(!html.includes('href="apply.html">신청 페이지로'), "실패 시 새 신청서로 보내지 않는다");
});

test("이무리 유튜브 멤버십 첫 결제 10% 할인 안내 — 30회 · 100회 수강권만 · 전 등급 · 가입 링크", () => {
  const fee = loadConsultFee();
  assert.equal(fee("레슨 30회 수강권").member, 135000);
  assert.equal(fee("레슨 100회 수강권").member, 432000);
  for (const t of ["레벨 테스트", "레슨 10회 수강권", "레슨 20회 수강권"]) assert.equal(fee(t).member, undefined, t);
  const YT_JOIN = "https://www.youtube.com/@mriacademy-w6v/join";
  assert.ok(APPLY.includes("이무리 유튜브 멤버십 가입 시 첫 결제 ${f.member.toLocaleString()}원(무독이들 · MRI회원 등 전 등급 · 1회 10% 할인)은 신청·상담 시 멤버십 가입 화면 확인 후 적용돼요(계좌이체로 할인 금액 입금 가능)"), "apply.html 통일 문구");
  assert.ok(APPLY.includes("30회 수강권부터 멤버십 첫 결제 할인"), "apply.html 30회부터 안내");
  assert.ok(APPLY.includes("10회 · 20회 할인 없음"), "apply.html 10회/20회 할인 없음 명시");
  assert.ok(APPLY.includes(YT_JOIN), "apply.html 유튜브 멤버십 가입 링크");
  assert.ok(!APPLY.includes("유튜브 MRI 회원") && !APPLY.includes("유튜브 MRI회원"), "apply.html 구 문구 제거");
  for (const id of ["formMemberNote", "payMemberNote", "depMemberNote"]) {
    assert.ok(APPLY.includes(`id="${id}" hidden`), id);
    assert.ok(APPLY.includes(`setMemberNote("${id}"`), id + " 채움");
  }
});

test("index.html 레슨 수강권 멤버십 문구 통일 · 금액 불변 · 30회부터 구분 · 이무리 직강 비교 카드", () => {
  const INDEX = read("index.html");
  const YT_JOIN = "https://www.youtube.com/@mriacademy-w6v/join";
  // 금액 숫자 검증 (2026-12-13 주말 자유반 199,000 · 직강생 149,000 · 체험 39,000 · 통합반 429,000 인하 반영)
  for (const price of ["55,000원", "105,000원", "150,000원", "135,000원", "480,000원", "432,000원", "99,000원", "290,000원", "550,000원", "199,000원", "149,000원", "39,000원", "429,000원", "20,000원"]) {
    assert.ok(INDEX.includes(price), "금액 유지: " + price);
  }
  // 주말 자유반 · 통합반 구 가격 제거 및 신규 설명 문구(시간 계산 금지) 검증 (2026-12-13 · q_1797181)
  assert.ok(!INDEX.includes("249,000원") && !INDEX.includes('"249000"'), "구 주말 자유반 가격(249,000) 제거");
  assert.ok(!INDEX.includes("449,000원") && !INDEX.includes('"449000"'), "구 통합반 가격(449,000) 제거");
  assert.ok(!INDEX.includes("직강생 199,000원"), "구 직강생가(199,000) 제거");
  assert.ok(INDEX.includes('"price": "199000"') && INDEX.includes('"price": "429000"'), "JSON-LD 주말 자유반 199000 · 통합반 429000");
  assert.ok(INDEX.includes("토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요"), "주말 자유반 신규 정본 설명 문구");
  assert.ok(INDEX.includes("체험 39,000원(등록하면 차감) · 직강생 149,000원"), "주말 자유반 체험 39,000 유지 · 직강생 149,000");
  // 레슨 수강권 문구 통일 + 등급 + 링크 + 30회부터 명확 구분
  assert.ok(INDEX.includes("이무리 유튜브 멤버십 가입 시 첫 결제 135,000원"), "30회 통일 문구");
  assert.ok(INDEX.includes("이무리 유튜브 멤버십 가입 시 첫 결제 432,000원"), "100회 통일 문구");
  assert.ok(INDEX.includes("30회 수강권부터 멤버십 첫 결제 할인"), "30회부터 할인 배너");
  assert.ok(INDEX.includes("무독이들 · MRI회원 등 전 등급"), "등급 이름 명시");
  assert.ok(INDEX.includes("멤버십 할인 없음 · 30회부터 적용"), "10회/20회 비할인 구분");
  assert.ok(INDEX.includes(`href="${YT_JOIN}"`), "유튜브 멤버십 가입 링크");
  assert.ok(!INDEX.includes("유튜브 MRI회원") && !INDEX.includes("유튜브 MRI 회원"), "구 문구 완전 제거");

  // 이무리 직강 탭(#direct) 내 배린이반(99,000원) vs 이무리 직강(290,000원) 비교 카드 2장
  const directStart = INDEX.indexOf('id="direct"');
  const directEnd = INDEX.indexOf('id="records"');
  assert.ok(directStart > 0 && directEnd > directStart, "#direct 섹션 범위");
  const directHtml = INDEX.slice(directStart, directEnd);
  assert.ok(directHtml.includes('id="directCompare"'), "비교 섹션 존재");
  assert.ok(directHtml.includes("<h3>배린이반</h3>") && directHtml.includes("월 99,000원"), "비교 카드1: 배린이반 99,000원");
  assert.ok(directHtml.includes("<h3>이무리 직강</h3>") && directHtml.includes("290,000원"), "비교 카드2: 이무리 직강 290,000원");
  assert.equal((directHtml.match(/class="cmp-card/g) || []).length, 2, "비교 카드 2장");
  assert.equal((directHtml.match(/class="cmp-fit"/g) || []).length, 2, "카드별 누구에게 맞는지 한 줄 설명 2건");
  assert.ok(directHtml.includes('href="https://discord.gg/szFa7teEJs"'), "디스코드 신청 CTA 유지");
  assert.ok(directHtml.includes('href="https://groble.im/products/saMB9R"'), "배린이반 그로블 카드 결제 CTA 유지");
  // 주말 자유반 · 통합반 4종 카드 결제 버튼(토스 직행 + 그로블 슬롯 속성 + 배린이반 동일 모양 「카드로 결제하기」 그로블 버튼)
  for (const key of ["weekend", "weekendDirect", "weekendTrial", "combo"]) {
    assert.ok(directHtml.includes(`href="apply.html?pay=${key}&amp;utm_source=site&amp;utm_medium=direct_card"`), `#direct ${key} 카드결제 버튼`);
    assert.ok(directHtml.includes(`data-groble-slot="${key}"`), `#direct ${key} 그로블 슬롯`);
  }
  assert.ok(directHtml.includes('<a class="btn ghost sm" href="https://groble.im/products/6ufTWn" target="_blank" rel="noopener">카드로 결제하기</a>'), "#direct 주말 자유반 그로블 카드로 결제하기 버튼");
  assert.ok(directHtml.includes('<a class="btn ghost sm" href="https://groble.im/products/Phptqp" target="_blank" rel="noopener">카드로 결제하기</a>'), "#direct 통합반 그로블 카드로 결제하기 버튼");
  for (const banned of ["월 40시간", "주 10시간", "시간당"]) {
    assert.ok(!directHtml.includes(banned), "#direct 시간 계산 문구 금지: " + banned);
  }

  // terms.html 제7조 · 부칙 주말 자유반 · 통합반 정합 검증
  const TERMS = read("terms.html");
  for (const want of ["월 199,000원", "직강생 149,000원", "체험 39,000원", "통합반(429,000원", "290,000 : 199,000", "소급 적용하지 않고"]) {
    assert.ok(TERMS.includes(want), "terms.html 주말 자유반·통합반 문구: " + want);
  }
  for (const banned of ["249,000", "449,000", "월 40시간", "주 10시간", "시간당"]) {
    assert.ok(!TERMS.includes(banned), "terms.html 구 가격·시간 계산 문구 금지: " + banned);
  }
});

test("payment-fail — 새 빈 신청서로 보내지 않는다(중복 방지) · 뒤로 가기 우선 · 이어서 진행 안내", () => {
  const html = read("payment-fail.html");
  assert.ok(!/<a[^>]+href="apply\.html"/.test(html), "apply.html 링크 없음");
  assert.ok(html.includes("history.back()"), "뒤로 가기");
  assert.ok(html.includes("이미 접수된 신청서가 있으니") && html.includes("e_muri") && html.includes("1002-4781-4797"), "이어서 진행 안내");
});
