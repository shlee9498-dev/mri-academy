"use strict";
// 손님에게 보이는 수업 소개를 세 가지(레벨테스트 · 개인레슨 · 스쿼드 강의)로 나눈다(오너 2026-12-29).
// 결제 상품명 「1:1 정밀 레벨 테스트 (단품)」과 가격표 · 약관은 토스 심사 대상이라 그대로여야 한다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const LINES = [
  "내 판 다시보기로 어디서 막히는지 같이 찾아요",
  "서바이버 트레이너와 같이 게임하면서 나한테 맞춰 배워요",
  "팀으로 같이 뛰면서 배워요. 이무리 원장이 직접 오더하는 직강도 있어요",
];
const GROUP = "트레이너 그룹 레슨은 레슨 수강권으로 들어요";
const START = "레벨테스트부터 받아도 되고, 개인레슨으로 바로 시작해도 돼요";
const between = (s, a, b) => { const i = s.indexOf(a); assert.ok(i >= 0, a); const j = s.indexOf(b, i); assert.ok(j > i, b); return s.slice(i, j); };

test("메인 첫 화면과 신청 화면에 세 가지 수업 소개가 그대로 있다", () => {
  const hero = between(read("index.html"), '<ul class="kinds"', "</ul>");
  const apply = between(read("apply.html"), '<ul class="kinds"', "</ul>");
  for (const l of LINES) assert.ok(hero.includes(l), l);
  for (const l of [LINES[0], LINES[1], "팀으로 같이 뛰면서 배워요. 주말 자유반과 통합반은 여기서 신청하고", GROUP]) assert.ok(apply.includes(l), l);
  assert.match(read("apply.html"), /<h1>레벨테스트, 개인레슨, 스쿼드 강의 신청<\/h1>/);
});

test("시작하는 순서의 스쿼드 강의는 수업 네 가지를 묶고 가격 대신 문의로 보낸다", () => {
  const flow = between(read("index.html"), 'id="flowH"', "</section>");
  const squad = between(flow, "<h3>스쿼드 강의</h3>", "</div></div>");
  for (const w of ["이무리 원장 직강", "친구끼리 신청하는 팀 수업", "주말 자유반", "통합반", GROUP, "문의"]) assert.ok(squad.includes(w), w);
  assert.doesNotMatch(squad, /\d원|₩/);
  assert.doesNotMatch(flow, /1:1/);
});

test("검색 설명과 앱 안내는 1:1 을 앞세우지 않는다", () => {
  const index = read("index.html");
  for (const m of index.matchAll(/<meta (?:name|property)="(?:og:)?description" content="([^"]*)"/g)) assert.doesNotMatch(m[1], /1:1/);
  assert.doesNotMatch(read("pubg-app.html"), /1:1 (실전 )?코칭(으로| 신청)/);
  assert.doesNotMatch(read("lib/ig-comment-dm.cjs"), /1:1/);
});

test("메인 첫 화면 · FAQ 는 레벨테스트를 필수로 말하지 않고 붙여 쓴다(clan-ops 검토 2026-12-29)", () => {
  const index = read("index.html");
  assert.ok(index.includes(START + " · 궁금한 건 디스코드로 바로 물어봐요"));
  assert.match(index, /<h1>배그 실력,<br><em>레벨테스트<\/em>부터<br>같이 봐요<\/h1>/);
  const text = index.replace(/<\/?b>/g, "");
  assert.ok(text.includes("세 가지 중에 고르시면 돼요. ① 실력 진단부터 받고 싶으면 레벨테스트(20,000원 · 단품)로 다시보기 2개 이상과 초탄 · 습관을 60~90분 진단받아요. ② 바로 배우고 싶으면 레벨테스트 없이 개인레슨을 신청하면 돼요. 첫날 수업에서 진단과 코칭을 함께 시작해요. ③ 팀으로 같이 뛰면서 배우고 싶으면 스쿼드 강의를 디스코드로 문의해 주세요. 크리스탈 · 220딜 · 50판 전이라면 개인레슨부터 권해요."));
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

test("결제 상품명은 그대로다", () => {
  assert.match(read("apply.html"), /name: "1:1 정밀 레벨 테스트 \(단품\)"/);
  assert.match(read("index.html"), /<h3>1:1 정밀 레벨 테스트 \(단품\)<\/h3>/);
});

test("상담 챗봇은 1:1 문의를 개인레슨으로 알아듣는다", () => {
  const s = read("server.js");
  for (const l of LINES) assert.ok(s.includes(l), l);
  assert.match(s, /손님이 「1:1」이나 「1:1 레슨」이라고 물으면 개인레슨으로 알아듣고/);
});

test("처음 오는 분은 레벨테스트와 바로 시작 중에 고른다(2026-12-01 오너 결정) — 챗봇 지시문 · 가격 줄", async () => {
  const start = "레벨테스트부터 받아도 되고, 테스트 없이 개인레슨으로 바로 시작해도 돼요";
  const server = read("server.js");
  const priceBook = require("../price-book.cjs");
  const facts = priceBook.chatbotPriceFacts((await priceBook.loadPrices()).PRICES);
  for (const s of [server.slice(server.indexOf("const SYSTEM_TEMPLATE"), server.indexOf("const priceBook = require")), facts]) {
    assert.ok(s.includes(start), start);
    assert.doesNotMatch(s, /처음이면 레벨 테스트부터|모두 레벨 테스트부터/);
  }
  // 스쿼드 강의를 원장 직강만 있는 것처럼 적지 않는다
  for (const f of ["index.html", "apply.html", "lib/ig-comment-dm.cjs", "server.js"]) assert.ok(!read(f).includes("이무리 원장이 같은 팀으로 들어가 직접 오더하면서 가르쳐요"), f);
});

test("수업등록 명령은 이름만 바뀌고 저장값은 그대로다", () => {
  assert.match(read("slash-commands.cjs"), /\{ name: "개인레슨 \(기본\)", value: "개인" \}/);
});
