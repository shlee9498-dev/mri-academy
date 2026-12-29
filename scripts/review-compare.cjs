"use strict";
// 토스 심사하는 쪽이 보는 것 — 지금 공개된 화면(기본 origin/main)과 이 폴더의 화면을 견준다.
//   node scripts/review-compare.cjs [견줄 커밋]   → 표(마크다운)로 찍는다. 「그대로여야 하는 것」이 다르면 끝값 1.
//   화면을 띄우지 않고 파일만 읽는다. 아무것도 고치지 않는다.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const base = process.argv[2] || "origin/main";
if (!/^[\w./-]+$/.test(base) || base.startsWith("-")) { console.error("커밋 이름이 이상해요"); process.exit(2); }
const now = (f) => { try { return fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r/g, ""); } catch (_) { return ""; } };
const old = (f) => { try { return execFileSync("git", ["show", `${base}:${f}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64e6, stdio: ["ignore", "pipe", "ignore"] }).replace(/\r/g, ""); } catch (_) { return ""; } };
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const between = (h, a, b) => { const i = h.indexOf(a); if (i < 0) return ""; const j = h.indexOf(b, i + a.length); return h.slice(i, j < 0 ? undefined : j); };
const grab = (h, re) => (h.match(re) || [])[0] || "";

const TYPES = ["1:1 정밀 레벨 테스트 (단품)", "레슨 10회 수강권", "레슨 20회 수강권", "레슨 30회 수강권", "레슨 100회 수강권", "주말 자유반", "주말 자유반 직강생가", "주말 자유반 체험", "통합반"];
const products = (h) => {
  const i = h.indexOf("function consultFee(applyType){"), j = h.indexOf("\n}", i);
  if (i < 0) return "";
  const box = {}; vm.runInNewContext(h.slice(i, j + 2) + "\nthis.f = consultFee;", box);
  return TYPES.map((t) => { const p = box.f(t); return `${p.name} ${p.amount.toLocaleString("en-US")}원`; });
};
const BIZ = ["상호명: 무리아카데미", "대표자: 이주형", "사업자등록번호: 761-10-02908", "통신판매업신고번호: 2026-화도수동-0325", "사업장 주소: [12187] 경기도 남양주시 화도읍 녹촌로 51 (신창현 두산 위브) 106동 2002호", "010-5264-9498", "shlee9498@gmail.com"];
// 약관 — 지금 시행 중인 본문의 환불 조항(새 약관이 같은 쪽에 함께 실려도 먼저 나오는 것이 지금 것이다)
const refund = (h) => text(between(h, "제7조 (환불 규정)</h2>", "<h2>"));

// [이름, 뽑는 법, 그대로여야 하나]
const ROWS = [
  ...["index.html", "apply.html", "terms.html", "privacy.html", "payment-success.html", "payment-fail.html"].map((f) => [`사업자 정보 · ${f}`, (g) => { const h = g(f); return BIZ.map((s) => (h.includes(s) ? "있음" : `없음(${s.split(":")[0]})`)).join(" ").replace(/^(있음 ?)+$/, "7줄 모두 있음"); }, true]),
  ["신청 화면의 상품 이름과 가격(1월 8일까지)", (g) => products(g("apply.html")), true],
  ["결제창 키", (g) => grab(g("apply.html"), /TOSS_CLIENT_KEY = "[^"]+"/), true],
  ["시험 결제 안내 글", (g) => text(between(g("apply.html"), 'id="testGuard"', "</p>").replace(/^[^>]*>/, "")), true],
  ["신청 직후 결제창이 열리는 자리(#payStep)", (g) => (g("apply.html").includes('id="payStep"') ? "있음" : "없음"), true],
  ["결제가 끝나면 가는 쪽", (g) => [...g("apply.html").matchAll(/(?:successUrl|failUrl):\s*([^,\n]+)/g)].map((m) => m[1].trim()), true],
  ["환불 규정(시행 중인 약관 제7조)", (g) => refund(g("terms.html")), true],
  ["개인정보처리방침", (g) => text(g("privacy.html")), true],
  ["신청 자리 주소 #start", (g) => ((g("index.html").match(/id="start"/g) || []).length === 1 ? "있음" : "없음"), false],
  ["첫 화면 가격 칸", (g) => [...g("index.html").matchAll(/<b>(레슨 \d+회[^<]*)<\/b>[\s\S]*?class="won">([\d,]+원)/g)].map((m) => `${m[1]} ${m[2]}`), false],
  ["첫 화면 큰 제목", (g) => text((g("index.html").match(/<h1\b[\s\S]*?<\/h1>/) || [""])[0]), false],
  ["약관 쪽에 실린 약관 수", (g) => String((g("terms.html").match(/제7조 \(환불 규정\)<\/h2>/g) || []).length), false],
];
const cell = (v) => (Array.isArray(v) ? v.join("<br>") : v).replace(/[\\|]/g, "\\$&");
const cut = (s) => (s.length > 160 ? s.slice(0, 160) + "…" : s) || "없음";
let bad = 0;
console.log(`| 심사 화면에서 보는 것 | 지금(${base}) | 새 화면 | 결과 |\n|---|---|---|---|`);
for (const [name, get, must] of ROWS) {
  const a = cell(get(old)), b = cell(get(now)), same = a === b;
  if (!same && must) bad++;
  const long = !/<br>/.test(a + b);
  console.log(`| ${name} | ${long ? cut(a) : a} | ${same ? "같음" : long ? cut(b) : b} | ${same ? "그대로" : must ? "**달라짐. 확인 필요**" : "일부러 바꿈"} |`);
}
console.log(bad ? `\n그대로여야 하는 것 가운데 ${bad}가지가 달라요` : "\n그대로여야 하는 것은 모두 같아요");
process.exitCode = bad ? 1 : 0;
