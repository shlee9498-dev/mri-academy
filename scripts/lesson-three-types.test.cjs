"use strict";
// 손님에게 보이는 수업 소개를 세 가지(레벨테스트 · 개인레슨 · 스쿼드 강의)로 나눈다(오너 2026-12-29).
// 결제창과 영수증에 나가는 이름 「1:1 정밀 레벨 테스트 (단품)」과 약관은 그대로 두고, 화면에 보이는 이름만 「레벨테스트」로 적는다(2026-12-30).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const LINES = [
  "내 판 다시보기로 어디서 막히는지 같이 찾아요",
  "이무리 원장과 둘이 하면서 내 습관을 하나씩 고쳐요",   // 상담 챗봇과 첫 화면(예전 글)
  "팀으로 같이 뛰면서 배워요. 이무리 원장이 직접 오더하는 직강도 있어요",
];
const between = (s, a, b) => { const i = s.indexOf(a); assert.ok(i >= 0, a); const j = s.indexOf(b, i); assert.ok(j > i, b); return s.slice(i, j); };

test("메인 첫 화면(예전 글)과 신청 화면에 세 가지 수업 소개가 있다", () => {
  const hero = between(read("index.html"), '<ul class="kinds"', "</ul>");
  const apply = between(read("apply.html"), '<ul class="kinds"', "\n        </ul>");
  for (const w of ["<b>레벨테스트</b>", "<b>개인레슨</b>", "<b>스쿼드 강의</b>", LINES[1]]) assert.ok(hero.includes(w), w);
  for (const l of ["<b>레벨테스트</b>", "<b>개인레슨, 이무리 직강</b>", "<b>스쿼드 강의</b>", LINES[0], "팀으로 같이 뛰면서 배워요. 주말 자유반과 통합반은 여기서 신청하고", "이 신청서로는 살 수 없어요"]) assert.ok(apply.includes(l), l);
  assert.doesNotMatch(hero, /\d원|₩|1:1/);
  assert.match(read("apply.html"), /<h1>레벨테스트, 개인레슨, 스쿼드 강의 신청<\/h1>/);
});

test("검색 설명과 앱 안내는 1:1 을 앞세우지 않는다", () => {
  const index = read("index.html");
  for (const m of index.matchAll(/<meta (?:name|property)="(?:og:)?description" content="([^"]*)"/g)) assert.doesNotMatch(m[1], /1:1/);
  assert.doesNotMatch(read("pubg-app.html"), /1:1 (실전 )?코칭(으로| 신청)/);
  assert.doesNotMatch(read("lib/ig-comment-dm.cjs"), /1:1/);
});

test("메인 첫 화면 제목 · FAQ — 레벨테스트로 붙여 쓰고, 개인레슨은 누구나 살 수 있고 조건은 직강에만", () => {
  const index = read("index.html");
  assert.match(index, /<h1 id="threeH">배그, 뭐부터 배울까요<\/h1>/);
  assert.match(index, /<h1 id="plainH">배그 실력, 레벨테스트부터 같이 봐요<\/h1>/);
  const text = index.replace(/<\/?b>/g, "");
  assert.ok(text.includes("세 가지 중에 고르시면 돼요. ① 실력 진단부터 받고 싶으면 레벨테스트(20,000원 · 단품)로 다시보기 2개 이상과 초탄 · 습관을 60~90분 진단받아요"));
  assert.ok(text.includes("이무리 원장과 둘이 배우고 싶으면 개인레슨이에요. 누구나 살 수 있어요. <span data-hp=\"applyhow\">디스코드로 신청해요</span>"));
  assert.ok(!text.includes("처음 사는 분은 레벨테스트를 먼저 받아요"));
  assert.ok(text.includes("직강 신청 기준은 최근 2시즌"));
  assert.doesNotMatch(index, /레벨 테스트 신청/);
});

test("설정집 · 수강 후기 · 강의 일정의 신청 버튼도 레벨테스트로 붙여 쓴다", () => {
  for (const f of ["settings.html", "success.html", "lesson-schedule.html"]) {
    const buttons = [...read(f).matchAll(/<a class="(?:cta|btn)" href="apply\.html[^"]*">([^<]*)</g)].map((m) => m[1]);
    assert.ok(buttons.some((b) => b.startsWith("레벨테스트")), f);
    assert.ok(buttons.every((b) => !b.includes("레벨 테스트")), f);
  }
});

// from 부터 to 까지를 모두 잘라 낸다 — 주석 · 스크립트 · 스타일을 빼고 화면에 보이는 글만 견준다
const cut = (h, from, to) => { let out = "", i = 0; for (;;) { const s = h.indexOf(from, i), e = s < 0 ? -1 : h.indexOf(to, s); if (e < 0) return out + h.slice(i); out += h.slice(i, s); i = e + to.length; } };

test("결제창에 보내는 이름은 그대로고 화면에는 「레벨테스트」로 보인다", () => {
  const apply = read("apply.html"), seen = (h) => cut(cut(cut(h, "<!--", "-->"), "<script", "</script>"), "<style", "</style>");
  assert.match(apply, /name: "1:1 정밀 레벨 테스트 \(단품\)", label: "레벨테스트"/);
  assert.match(apply, /orderName: currentFee\.name,/);
  assert.match(apply, /currentFee = \{ name: fee\.name,/);
  for (const id of ["payName", "depName"]) for (const m of apply.matchAll(new RegExp(`getElementById\\("${id}"\\)\\.textContent = ([^;]+);`, "g"))) assert.match(m[1], /^shownName\(/, id);
  assert.match(read("index.html"), /<h3>레벨테스트<\/h3>/);
  for (const f of ["index.html", "apply.html"]) assert.doesNotMatch(seen(read(f)), /1:1 정밀 레벨 ?테스트|트레이너 레슨/, f);
});

test("상담 챗봇은 1:1 문의를 개인레슨으로 알아듣는다", () => {
  const s = read("server.js");
  for (const l of LINES) assert.ok(s.includes(l), l);
  assert.match(s, /손님이 「1:1」이나 「1:1 레슨」이라고 물으면 개인레슨으로 알아듣고/);
});

test("챗봇 — 시간권은 1월 2일부터 디스코드 신청 · 레벨테스트가 먼저인 분을 갈라 말한다 · 수업 시간은 확정하지 않는다 · 새 신청은 원장", async () => {
  const server = read("server.js");
  const priceBook = require("../price-book.cjs");
  const tpl = server.slice(server.indexOf("const SYSTEM_TEMPLATE"), server.indexOf("const priceBook = require"));
  const facts = priceBook.chatbotPriceFacts((await priceBook.loadPrices()).PRICES);
  for (const w of ["신청은 디스코드로 받습니다", "반드시 **이무리 직강 8시간 99,000원**을 시작점으로", "레슨 수강권(10회 · 20회 · 30회 · 100회)은 이제 새로 팔지 않습니다", "여럿이 듣는 직강 기준이 아직 안 되는 분이 먼저 받습니다. 개인레슨만 할 분은 안 받아도 됩니다"]) assert.ok(facts.includes(w), w);
  for (const w of ["여는 시간은 디스코드에서 알려 드립니다", "확정됐다고 말하지 마세요", "새로 신청하는 분은 이무리 원장이 맡습니다"]) assert.ok(tpl.includes(w), w);
  for (const s of [tpl, facts]) assert.doesNotMatch(s, /24시간 모든|테스트 없이 개인레슨으로 바로|서바이버 트레이너|21회|33회|99판|관전형/);
  // 스쿼드 강의를 원장 직강만 있는 것처럼 적지 않는다
  for (const f of ["index.html", "apply.html", "lib/ig-comment-dm.cjs", "server.js"]) assert.ok(!read(f).includes("이무리 원장이 같은 팀으로 들어가 직접 오더하면서 가르쳐요"), f);
});

test("수업등록 명령은 이름만 바뀌고 저장값은 그대로다", () => {
  assert.match(read("slash-commands.cjs"), /\{ name: "개인레슨 \(기본\)", value: "개인" \}/);
});
