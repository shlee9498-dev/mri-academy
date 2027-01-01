// node --test scripts/growth-price.test.cjs — 「내 성장」(growth.cjs · 명세 §3 · §8) · 챗봇 가격 정본(price-book.cjs) · 테스트 계정 표
//   픽스처 값은 전부 가짜다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { computeGrowth, tierLabel } = require("../growth.cjs");
const priceBook = require("../price-book.cjs");
const { isTestStudent } = require("../test-accounts.cjs");

const snap = (o) => ({ account_id: "acc1", season_id: "S43", tier: "Diamond", sub_tier: "2", rank_point: 2800,
  best_rank_point: 2900, rounds_played: 40, created_at: "2026-09-10T20:00:00Z", ...o });

test("내 성장 — 같은 시즌 · 같은 계정의 첫 · 끝 차이", () => {
  const g = computeGrowth([
    snap({ rank_point: 2700, rounds_played: 30, created_at: "2026-09-05T20:00:00Z" }),
    snap({ rank_point: 2750, rounds_played: 35 }),
    snap({ rank_point: 2810, rounds_played: 52, tier: "Diamond", sub_tier: "1", created_at: "2026-09-29T20:00:00Z" }),
  ]);
  assert.deepEqual(g, { rpDelta30: 110, tierNow: "Diamond 1", games30: 22, asOf: "2026-09-29T20:00:00Z" });
});

test("내 성장 — 시즌이 바뀌면 새 시즌끼리만 · 계정이 다르면 빼지 않는다 · 두 장이 안 되면 null", () => {
  // 창 안에서 42 → 43 전환: 43 시즌 두 장만 비교(42 시즌 3,500 과 빼면 -1,000 같은 가짜 하락이 된다)
  const g = computeGrowth([
    snap({ season_id: "S42", rank_point: 3500, created_at: "2026-09-02T20:00:00Z" }),
    snap({ season_id: "S43", rank_point: 2400, rounds_played: 5, created_at: "2026-09-20T20:00:00Z" }),
    snap({ season_id: "S43", rank_point: 2500, rounds_played: 9, created_at: "2026-09-29T20:00:00Z" }),
  ]);
  assert.deepEqual([g.rpDelta30, g.games30], [100, 4]);
  assert.equal(computeGrowth([snap({ season_id: "S42" }), snap({ season_id: "S43" })]), null);          // 새 시즌 한 장뿐
  assert.equal(computeGrowth([snap({ account_id: "a" }), snap({ account_id: "b" })]), null);            // 계정 바뀜
  assert.equal(computeGrowth([snap({ rank_point: null }), snap({ rank_point: null })]), null);          // 경쟁전 미참여
  assert.equal(computeGrowth([]), null);
  assert.equal(computeGrowth([snap({ rounds_played: 50 }), snap({ rounds_played: 45 })]).games30, 0);   // 음수로 안 내린다
});

test("티어 표기 — server.js tierLabel 과 같은 식(best RP 3,700 이상 = 서바이버 · 티어 없음 = Unranked)", () => {
  assert.equal(tierLabel("Master", "1", 3750), "서바이버");
  assert.equal(tierLabel("Master", "1", 3600), "Master 1");
  assert.equal(tierLabel(null, null, 0), "Unranked");
  assert.equal(tierLabel("Crystal", "3", 2100), "Crystal 3");
});

test("챗봇 가격 — 정본(config/payments.js · hour-pass.js)에서 만든다 · 옛 금액이 안 남는다", async () => {
  const HP = require("../hour-pass.js");
  const { PRICES } = await priceBook.loadPrices();
  const t = priceBook.chatbotPriceFacts(PRICES, { ...HP, SALE_OPEN: false });
  for (const want of ["8시간 99,000원, 24시간 290,000원, 48시간 550,000원", "아직 팔지 않습니다", "「1월 9일부터 신청할 수 있어요」", "지금 신청이나 결제를 받는다고 말하지 마세요",
    HP.PERSONAL_TEXT, HP.PERIOD_TEXT, ...[HP.CANCEL_TEXT, HP.CANCEL_BEFORE_TEXT].flat(), "이제 새로 팔지 않습니다",
    "개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회를 씁니다", "수업 시간에 따라 빠지는 단위입니다",
    "1판에 1회이고 2시간 5회, 3시간 7회, 4시간 9회를 넘지 않습니다", "무료로 받은 회차에는 이용 기간이 없습니다",
    "레벨 테스트: 20,000원 · 60~90분", "세트 상품은 없습니다",
    "주말 자유반 월 199,000원(직강생 149,000원 · 체험 39,000원, 등록하면 차감)",
    "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요",
    "통합반(지정 8회 + 주말 자유반 4주) 429,000원",
    "주말 자유반 수강생은 시간 제한 없이 자리를 최우선 배정받고, 매주 금요일 참여 가능한 요일·시간대를 확답받아 진행합니다",
    "참여할 때도 똑같이 1시간씩 차감됩니다",
    "VIP 룸(https://mriacademy.gg/#vip)", "이무리 직강 8시간 99,000원"]) assert.ok(t.includes(want), want);
  const open = priceBook.chatbotPriceFacts(PRICES, { ...HP, SALE_OPEN: true });
  assert.ok(open.includes("8시간 99,000원, 24시간 290,000원, 48시간 550,000원") && !/아직 팔지 않습니다|1월 9일부터 신청/.test(open), "스위치를 켜면 아직 안 판다는 말이 사라진다");
  for (const s of [t, open, priceBook.passRefundFacts()]) assert.ok(!/카드 수수료|24,750/.test(s), "오너가 쓰지 말라고 한 말");
  // 원장 1:1 · VIP DAY PASS 는 가격 미확정 · 판매 0건(2026-10-02 사이트 개편 · VIP 룸 #481) — 금액을 싣지 않는다
  // 직강 단계 가격 · 세트 가격은 2026-10-19 폐지(docs/direct-price-unify.md §4) — 숫자가 남으면 안 된다
  // 주말 자유반 구 가격(249,000 · 통합반 449,000) 및 시간 계산 문구(40시간 · 10시간 · 시간당) 금지 (2026-12-13)
  for (const gone of [/(?<![0-9,])50,000원/, /(?<![0-9,])70,000원/, /첫 체험/, /undefined|NaN/, /관전형|트레이너가/,
                      /45,000원/, /(?<![0-9,])55,000원/, /105,000원/, /(?<!8시간 )150,000원/, /480,000원/, /(?<![0-9,])90,000원/, /140,000/, /420,000/, /21회|33회|99판/,
                      /250,000/, /270,000/, /280,000/, /340,000/, /405,000/, /초급 세트|중급 세트|심화 세트/,
                      /249,000/, /449,000/, /40시간/, /10시간/, /시간당/]) assert.equal(gone.test(t), false, String(gone));
  // server.js 안내문 본문에도 손으로 적은 옛 금액이 없어야 한다(가격 줄은 {{PRICE_FACTS}} 자리로만 들어간다)
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const tpl = src.slice(src.indexOf("const SYSTEM_TEMPLATE"), src.indexOf("const priceBook = require"));
  assert.ok(tpl.includes("{{PRICE_FACTS}}"));
  for (const stale of ["40,000", "80,000", "120,000", "15,000", "390,000", "480,000", "판당 4,000", "레벨테스트 무관",
                       "학원법", "해당 상담 금액", "입문 세트", "도약 세트", "마스터 세트",
                       "250,000", "270,000", "280,000", "340,000", "405,000", "레벨테스트 80%"]) {
    assert.equal(tpl.includes(stale), false, stale);
  }
});

test("테스트 계정 표 — 한 벌(공개 지표 · 트레이너 명부 isTest)", () => {
  assert.equal(isTestStudent(106), true);
  assert.equal(isTestStudent("106"), true);
  assert.equal(isTestStudent(10), false);
});
