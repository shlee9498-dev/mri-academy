// node --test scripts/payments-config.test.cjs — config/payments.js(결제 트랙 정본) 키 정합 + 옛 상담 키 잔존 검사
//   2026-10-02 결제 트랙 결정: consultLesson(15,000) 삭제 · consultCourse → levelTest(「레벨 테스트」 · 20,000).
//   네 곳(PRODUCT_KEYS · PRICES · GROBLE_LINKS · PRODUCT_LABELS)이 어긋나거나, 옛 키를 읽는 코드가 남으면 여기서 멈춘다
//   (가격표를 못 찾으면 각 모듈은 0 · null 로 조용히 넘어가서 화면만 이상해진다 — 런타임 전에 잡는다).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const loadConfig = () => import(pathToFileURL(path.join(ROOT, "config/payments.js")).href);

test("네 곳의 키 목록이 같다 · 레벨 테스트는 levelTest 하나(20,000 · 「레벨 테스트」)", async () => {
  const m = await loadConfig();
  const keys = [...m.PRODUCT_KEYS].sort();
  for (const [name, obj] of [["PRICES", m.PRICES], ["GROBLE_LINKS", m.GROBLE_LINKS], ["PRODUCT_LABELS", m.PRODUCT_LABELS]])
    assert.deepEqual(Object.keys(obj).sort(), keys, name);
  assert.equal(new Set(m.PRODUCT_KEYS).size, m.PRODUCT_KEYS.length);
  assert.equal(m.PRICES.levelTest, 20000);
  assert.equal(m.PRODUCT_LABELS.levelTest, "레벨 테스트");
  // 2027-01-02 부터 레슨 수강권을 새로 안 판다 · 직강 시간권은 스위치(hour-pass.js SALE_OPEN)가 켜져야 목록에 들어온다
  assert.equal(m.PRODUCT_KEYS.some((k) => k.startsWith("lesson")), false);
  assert.equal(m.PRODUCT_KEYS.some((k) => k.startsWith("direct")), require("../hour-pass.js").SALE_OPEN);
  for (const old of ["consultLesson", "consultCourse"]) assert.equal(m.PRODUCT_KEYS.includes(old), false, old);
});

test("멈춘 수강권 10 · 20 · 30 · 100회는 이름표와 늦은 입금에만 · 옛 상품은 안 팔고 읽기만 · 세트 이름 초급 · 중급 · 심화(2026-10-02 사이트 개편 · 오너 「정식상품처리해도돼」)", async () => {
  const m = await loadConfig();
  assert.deepEqual(m.STOPPED_LESSONS.map((p) => [p.label, p.amount, p.games]), [["레슨 10회 수강권", 55000, 10], ["레슨 20회 수강권", 105000, 20], ["레슨 30회 수강권", 150000, 30], ["레슨 100회 수강권", 480000, 100]]);
  for (const gone of ["lesson21", "lesson33", "lesson99"]) assert.equal(m.PRODUCT_KEYS.includes(gone), false, gone);
  // 옛 가격은 두 곳에만 — 지난 신청 이름표(PAST_LESSONS)와 통장 입금 짝 찾기(oldPrice 표시)
  assert.deepEqual(m.PAST_LESSONS.map((p) => [p.amount, p.games]), [[45000, 10], [90000, 21], [140000, 33], [420000, 99]]);
  assert.deepEqual(m.DEPOSIT_PRODUCTS.filter((p) => p.oldPrice).map((p) => [p.amount, p.games]), [[45000, 10], [90000, 21], [140000, 33], [420000, 99]]);
  assert.deepEqual(m.DEPOSIT_PRODUCTS.filter((p) => p.kind === "판수" && !p.oldPrice).map((p) => [p.amount, p.games]), [[55000, 10], [105000, 20], [150000, 30], [135000, 30], [480000, 100], [432000, 100]]);
  // 2026-10-19 원장 직강 290,000 하나 · 세트 폐지(docs/direct-price-unify.md §3)
  for (const gone of ["direct8_beginner", "direct8_inter", "direct8_advanced", "setEntry", "setLeap", "setMaster"])
    assert.equal(m.PRODUCT_KEYS.includes(gone), false, gone);
  assert.equal(m.SET_COMPONENTS, undefined);
  assert.equal(m.setListPrice, undefined);
  // 원장 1:1 · VIP DAY PASS 금액 키는 지웠다(2026-10-02 · 가격 미확정 · 판매 0건 · 읽는 코드 0곳)
  for (const gone of ["oneOnOneTrial", "oneOnOne", "vipDayPass"]) assert.equal(m.PRODUCT_KEYS.includes(gone), false, gone);
});

test("지운 키(consultLesson · consultCourse · oneOnOneTrial · oneOnOne · vipDayPass · 직강 단계 3키 · 세트 3키)를 읽는 코드가 없다 — 주석의 경위 설명만 남는다", () => {
  const skip = new Set(["node_modules", "docs", "scripts", ".git", ".claude"]);
  const hits = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (!/\.(c?js|mjs|html)$/.test(ent.name)) continue;
      fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        const t = line.trim();
        if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return;
        if (/\b(consult(Lesson|Course)|oneOnOne(Trial)?|vipDayPass|direct8_(beginner|inter|advanced)|set(Entry|Leap|Master)|SET_COMPONENTS|setListPrice)\b/.test(line)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`);
      });
    }
  };
  walk(ROOT);
  assert.deepEqual(hits, []);
});

test("주말 자유반 · 통합반 정본 가격 및 DEPOSIT_PRODUCTS 금액 충돌 0건 (2026-12-13 · q_1797181)", async () => {
  const m = await loadConfig();
  assert.deepEqual(m.WEEKEND_BUNDLE_PRICES, {
    weekend: 199000,
    weekendDirect: 149000,
    weekendTrial: 39000,
    combo: 429000,
  });
  assert.equal(m.WEEKEND_FREE_DESC, "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요");
  for (const banned of ["40시간", "10시간", "시간당"]) {
    assert.equal(m.WEEKEND_FREE_DESC.includes(banned), false, banned);
  }
  const byKey = Object.fromEntries(m.DEPOSIT_PRODUCTS.map((p) => [p.key, p]));
  assert.equal(byKey.weekend.amount, 199000);
  assert.equal(byKey.weekendDirect.amount, 149000);
  assert.equal(byKey.weekendTrial.amount, 39000);
  assert.equal(byKey.combo.amount, 429000);
  // PRODUCT_KEYS · PRICES · GROBLE_LINKS · PRODUCT_LABELS 에 4종 정식 반영 (q_1797184 그로블 상품 링크 연결)
  for (const [k, price, label, grobleUrl] of [
    ["weekend", 199000, "주말 자유반 (월)", "https://groble.im/products/6ufTWn"],
    ["weekendDirect", 149000, "주말 자유반 직강생가 (월)", "https://groble.im/products/6ufTWn"],
    ["weekendTrial", 39000, "주말 자유반 체험 (1일)", "https://groble.im/products/6ufTWn"],
    ["combo", 429000, "통합반 (지정 8회 + 주말 자유반 4주)", "https://groble.im/products/Phptqp"],
  ]) {
    assert.equal(m.PRODUCT_KEYS.includes(k), true, "PRODUCT_KEYS " + k);
    assert.equal(m.PRICES[k], price, "PRICES " + k);
    assert.equal(m.PRODUCT_LABELS[k], label, "PRODUCT_LABELS " + k);
    assert.equal(m.GROBLE_LINKS[k], grobleUrl, "GROBLE_LINKS 정본 URL " + k);
    assert.equal(m.hasLink(k), true, "hasLink true " + k);
  }
  // 통장 입금 추정표 금액 유일성 검증 (199,000 등 중복 시 bank-match 오매칭/버튼 숨김 방지)
  //   겹치는 것은 둘뿐이다. 150,000 = 30P · 직강 8시간(방송 안 나감), 판매를 켜면 99,000 = 배린이반 · 직강 8시간. 겹친 금액은 신청과 짝이 맞을 때만 이어지고 아니면 원장에게 묻는다
  const amounts = m.DEPOSIT_PRODUCTS.map((p) => p.amount);
  const twice = [...new Set(amounts.filter((a, i) => amounts.indexOf(a) !== i))].sort((a, b) => a - b);
  assert.deepEqual(twice, require("../hour-pass.js").SALE_OPEN ? [99000, 150000] : [150000]);
});
