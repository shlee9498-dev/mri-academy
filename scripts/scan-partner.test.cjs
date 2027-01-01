"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const HOUR_PASS = require("../hour-pass.js");

const ROOT = path.join(__dirname, "..");
const SCAN_HTML = fs.readFileSync(path.join(ROOT, "scan.html"), "utf8");
const PARTNER_HTML = fs.readFileSync(path.join(ROOT, "partner.html"), "utf8");

function extractInlineScript(html) {
  const lower = html.toLowerCase();
  const blocks = [];
  let pos = 0;
  while (pos < lower.length) {
    const start = lower.indexOf("<script", pos);
    if (start === -1) break;
    const openEnd = lower.indexOf(">", start);
    if (openEnd === -1) break;
    const closeStart = lower.indexOf("</script", openEnd + 1);
    if (closeStart === -1) break;
    const closeEnd = lower.indexOf(">", closeStart);
    if (closeEnd === -1) break;
    const attrs = lower.slice(start + 7, openEnd);
    const body = html.slice(openEnd + 1, closeStart).trim();
    if (!/\bsrc\s*=/i.test(attrs) && body) blocks.push(body);
    pos = closeEnd + 1;
  }
  assert.ok(blocks.length >= 1, "인라인 스크립트가 있어야 한다");
  return blocks.join("\n");
}

function extractXmlLocs(xml) {
  const locs = new Set();
  let pos = 0;
  while (pos < xml.length) {
    const start = xml.indexOf("<loc>", pos);
    if (start === -1) break;
    const end = xml.indexOf("</loc>", start + 5);
    if (end === -1) break;
    locs.add(xml.slice(start + 5, end).trim());
    pos = end + 6;
  }
  return locs;
}

function loadCore(html, globalName, extraGlobals = {}) {
  const code = extractInlineScript(html);
  const sandbox = {
    window: {},
    encodeURIComponent,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Math,
    HOUR_PASS,
    ...extraGlobals,
  };
  sandbox.window = sandbox.window || {};
  vm.runInNewContext(code, sandbox);
  return { core: sandbox.window[globalName], sandbox };
}

test("/scan: 5개 문항 · 4개 진단 유형 · 정본 가격표 · GA4/UTM 정합성", () => {
  const { core } = loadCore(SCAN_HTML, "MriScanCore");
  assert.ok(core, "MriScanCore export 확인");
  assert.equal(core.QUESTIONS.length, 5);
  for (const q of core.QUESTIONS) {
    assert.equal(q.options.length, 4, `${q.id} 선택지 4개`);
    assert.doesNotMatch(q.prompt, /\bHP\s*\d+/i, "억지 수치 금지");
    for (const opt of q.options) {
      assert.ok(Object.prototype.hasOwnProperty.call(core.DIAGNOSIS_TYPES, opt.type));
      assert.doesNotMatch(opt.text, /\bHP\s*\d+/i, "억지 수치 금지");
    }
  }

  // 4개 진단 유형 정밀 판정 & 처방 2가지 & UTM URL
  const expectedTypes = [
    ["overpush", "교전 타이밍 과속형", 199000],
    ["zone_trap", "자기장 지각·동선 고립형", HOUR_PASS.onSale()[0].won],
    ["aim_duel", "초탄 흔들림·교전 손해형", 99000],
    ["info_blind", "정보·오더 공백형", 20000],
  ];
  for (const [slug, title, expectedPrice] of expectedTypes) {
    const evalRes = core.evaluateAnswers([slug, slug, slug, "overpush", "zone_trap"]);
    assert.equal(evalRes.winner, slug);
    assert.equal(evalRes.result.title, title);
    assert.equal(evalRes.result.prescriptions.length, 2);
    assert.equal(evalRes.result.cta.price, expectedPrice);
    assert.equal(
      evalRes.ctaUrl,
      `https://mriacademy.gg/apply.html?utm_source=mri_scan&utm_medium=diagnosis&utm_content=${slug}${slug === "zone_trap" ? "#hourPass" : ""}`
    );
    const pctSum = evalRes.breakdown.reduce((acc, item) => acc + item.pct, 0);
    assert.equal(pctSum, 100);
  }

  // 2026-12-13 정본 정가 4종 검증
  const priceMap = Object.fromEntries(core.CANONICAL_PRODUCTS.map((p) => [p.key, p.price]));
  assert.deepEqual(priceMap, {
    levelTest: 20000,
    beginner: 99000,
    weekend: 199000,
    hourPass: HOUR_PASS.onSale()[0].won,
  });
  // 값 파일을 못 읽어도 화면이 멈추지 않고 옛 값도 나오지 않는다
  const bare = loadCore(SCAN_HTML, "MriScanCore", { HOUR_PASS: undefined }).core.CANONICAL_PRODUCTS.find((p) => p.key === "hourPass");
  assert.equal(bare.priceText, "값은 디스코드에서 안내");
});

test("/scan: GA4 이벤트 호출 및 gtag 미로드 시 안전 가드 + Canvas 렌더러 동작", () => {
  // 1) gtag 없을 때 throw 없이 false 반환
  const noGtag = loadCore(SCAN_HTML, "MriScanCore");
  assert.equal(noGtag.core.trackScanEvent("scan_start", { page: "/scan" }), false);

  // 2) gtag 있을 때 이벤트 정상 전달
  const calls = [];
  const withGtag = loadCore(SCAN_HTML, "MriScanCore", {
    window: {
      gtag: (...args) => calls.push(args),
    },
  });
  assert.equal(withGtag.core.trackScanEvent("scan_start", { page: "/scan" }), true);
  assert.equal(withGtag.core.trackScanEvent("scan_complete", { diagnosis_type: "aim_duel" }), true);
  assert.equal(withGtag.core.trackScanEvent("scan_card_save", { diagnosis_type: "aim_duel" }), true);
  assert.equal(withGtag.core.trackScanEvent("scan_cta_click", { diagnosis_type: "aim_duel" }), true);
  assert.deepEqual(
    calls.map((c) => c[1]),
    ["scan_start", "scan_complete", "scan_card_save", "scan_cta_click"]
  );

  // 3) Canvas 카드 렌더러가 예외 없이 그려지는지 mock 2d context 로 검증 (+ 긴 닉네임 말줄임 · 레이더 · 스탬프)
  const drawnTexts = [];
  const mockCtx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    save() {},
    restore() {},
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    closePath() {},
    fill() {},
    stroke() {},
    measureText(t) { return { width: String(t).length * 14 }; },
    fillText(t) { drawnTexts.push(String(t)); },
  };
  const mockCanvas = { width: 0, height: 0, getContext: (k) => (k === "2d" ? mockCtx : null) };
  const evaluation = withGtag.core.evaluateAnswers(["zone_trap", "zone_trap", "zone_trap", "aim_duel", "info_blind"]);
  assert.equal(evaluation.topPct, 60);
  assert.equal(evaluation.severity, "CRITICAL");
  assert.equal(withGtag.core.renderShareCard(mockCanvas, evaluation, "VeryLongPubgNicknameForEllipsisCheck_123456"), true);
  assert.equal(mockCanvas.width, 1080);
  assert.equal(mockCanvas.height, 1260);
  assert.ok(drawnTexts.some((t) => t.startsWith("PLAYER · ") && t.endsWith("…")), "긴 닉네임 자동 말줄임");
  assert.ok(drawnTexts.some((t) => t.includes("자기장 지각·동선 고립형")));
  assert.ok(drawnTexts.some((t) => t.includes("MRI-02 · LATE CIRCLE")));
  assert.ok(drawnTexts.some((t) => t.includes(HOUR_PASS.fromText())));
  assert.ok(drawnTexts.includes("mriacademy.gg/scan"));
  assert.ok(drawnTexts.includes("VERIFIED"));
});

test("/partner: 정본 수치 100% 반영 · 3티어 견적 계산기 · 문의 메일 템플릿", () => {
  const { core } = loadCore(PARTNER_HTML, "MriPartnerCore");
  assert.ok(core, "MriPartnerCore export 확인");
  assert.equal(core.CONTACT_EMAIL, "shlee9498@gmail.com");

  // 베이직 1개월 / 3개월 / 초기 1~2호 특가
  const b1 = core.calculateQuote({ tier: "basic", months: 1, promo: false });
  assert.equal(b1.totalText, "20만 원");
  assert.match(b1.metaText, /VAT 별도/);
  assert.match(b1.metaText, /100% 선입금/);

  const b1Promo = core.calculateQuote({ tier: "basic", months: 1, promo: true });
  assert.equal(b1Promo.totalText, "15만 원");

  const b3Promo = core.calculateQuote({ tier: "basic", months: 3, promo: true });
  assert.equal(b3Promo.totalText, "45만 원");

  // 스탠다드 1개월 / 3개월 (특가는 베이직 전용이라 무시)
  const s1 = core.calculateQuote({ tier: "standard", months: 1, promo: true, brand: "테스트기어", product: "게이밍 키보드" });
  assert.equal(s1.totalText, "40만 원");
  assert.equal(s1.promo, false);
  assert.match(s1.subject, /테스트기어/);
  assert.match(s1.body, /게이밍 키보드/);
  assert.match(s1.mailtoUrl, /^mailto:shlee9498@gmail\.com\?subject=/);

  const s3 = core.calculateQuote({ tier: "standard", months: 3 });
  assert.equal(s3.totalText, "120만 원");

  // 프리미엄 1개월 / 3개월
  const p1 = core.calculateQuote({ tier: "premium", months: 1 });
  assert.equal(p1.totalText, "70~100만 원");
  const p3 = core.calculateQuote({ tier: "premium", months: 3 });
  assert.equal(p3.totalText, "210~300만 원");

  // 정본 수치 HTML 포함 확인
  for (const token of [
    "1,700명+",
    "MRI 1,200+",
    "GmI 500+",
    "110명+",
    "50명+",
    "1,400명+",
    "200건",
    "4,000회+",
    "60명+",
    "644개",
    "10.3%",
    "월 20만 원",
    "월 15만 원",
    "월 40만 원",
    "월 70~100만 원",
    "shlee9498@gmail.com",
    "G-GP1RBE148D",
  ]) {
    assert.ok(PARTNER_HTML.includes(token), `partner.html 정본 문구 누락: ${token}`);
  }
});

test("보안·정적배포·카피 레드라인: 키·개인계좌·전화번호 노출 0건 & site-files/_redirects/sitemap 등록", () => {
  for (const [name, html] of [["scan.html", SCAN_HTML], ["partner.html", PARTNER_HTML]]) {
    assert.ok(html.includes("G-GP1RBE148D"), `${name} GA4 측정 ID 포함`);
    assert.ok(html.includes('src="/ga.js"'), `${name} ga.js 포함`);
    assert.ok(html.includes("tabular-nums"), `${name} tabular-nums 적용`);
    assert.doesNotMatch(html, /010[-.\s]?\d{3,4}[-.\s]?\d{4}/, `${name} 개인 전화번호 노출 금지`);
    assert.doesNotMatch(html, /TOSS_SECRET|SUPABASE_SERVICE|PUBG_API_KEY|DISCORD_TOKEN/i, `${name} 시크릿 노출 금지`);
    assert.doesNotMatch(html, /확실하게|완벽하게|체계적으로|최고의|함께 성장|여러분의/, `${name} 금지어 0건`);
  }

  const siteFiles = fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8");
  assert.match(siteFiles, /^scan\.html$/m);
  assert.match(siteFiles, /^partner\.html$/m);

  const redirects = fs.readFileSync(path.join(ROOT, "_redirects"), "utf8");
  assert.match(redirects, /^\/scan\s+\/scan\.html\s+200$/m);
  assert.match(redirects, /^\/partner\s+\/partner\.html\s+200$/m);

  const sitemap = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  const sitemapLocs = extractXmlLocs(sitemap);
  assert.ok(sitemapLocs.has("https://mriacademy.gg/scan"));
  assert.ok(sitemapLocs.has("https://mriacademy.gg/partner"));
});
