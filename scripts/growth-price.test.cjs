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

test("챗봇 가격 — 정본(config/payments.js)에서 만든다 · 신규 가격 통일 · 기존 수강생 12/31 안내 자동 종료 · 유효기간 보류 슬롯", async () => {
  const { PRICES, MEMBERSHIP_FIRST_PRICES, VOUCHER_VALIDITY_MONTHS } = await priceBook.loadPrices();
  assert.equal(VOUCHER_VALIDITY_MONTHS, null);
  const beforeCutoff = Date.parse("2026-12-31T23:59:59+09:00");
  const afterCutoff = Date.parse("2027-01-01T00:00:00+09:00");
  const t = priceBook.chatbotPriceFacts(PRICES, VOUCHER_VALIDITY_MONTHS, { membershipPrices: MEMBERSHIP_FIRST_PRICES, nowMs: beforeCutoff });
  for (const want of [
    "레슨 10회 수강권 55,000원", "20회 105,000원", "30회 150,000원", "100회 480,000원",
    "30회 수강권 135,000원", "100회 수강권 432,000원", "10회 · 20회 수강권은 멤버십 할인이 없습니다",
    "그룹(참여형) 레슨(2시간 연강부터) 2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회 · 개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회",
    "레벨 테스트: 20,000원 · 60~90분",
    "원장 직강 8회: 290,000원(1회 3시간 × 8번 = 총 24시간)", "세트 상품은 없습니다",
    "주말 자유반 월 199,000원(직강생 149,000원 · 체험 39,000원, 등록하면 차감)",
    "토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요",
    "통합반(지정 8회 + 주말 자유반 4주) 429,000원",
    "VIP 룸(https://mriacademy.gg/#vip)", "최소 레슨 10회 수강권 55,000원",
    "2026년 12월 31일까지 기존 가격(레슨 10회 수강권 45,000원 · 21회 90,000원 · 33회 140,000원)으로 1회 재결제",
  ]) assert.ok(t.includes(want), want);
  assert.equal(t.includes("6개월"), false, "유효기간 null 시 6개월 미노출");
  assert.ok(priceBook.chatbotPriceFacts(PRICES, 6, { membershipPrices: MEMBERSHIP_FIRST_PRICES, nowMs: beforeCutoff }).includes("구매일부터 6개월"), "유효기간 값 주입 시 구매일부터 N개월 표시");
  // 2027-01-01 00:00:00 KST 이후에는 기존 수강생 12/31 한시 안내 자동 제거
  const tAfter = priceBook.chatbotPriceFacts(PRICES, VOUCHER_VALIDITY_MONTHS, { membershipPrices: MEMBERSHIP_FIRST_PRICES, nowMs: afterCutoff });
  assert.equal(/(?<![0-9,])45,000원/.test(tAfter), false, "2027-01-01 이후 옛 가격 안내 제거");
  assert.equal(/(?<![0-9,])90,000원/.test(tAfter), false);
  assert.equal(/(?<![0-9,])140,000원/.test(tAfter), false);
  assert.ok(tAfter.includes("레슨 10회 수강권 55,000원"));
  // 원장 1:1 · VIP DAY PASS · 직강 단계 가격 · 세트 가격 · 주말 자유반 구 가격(249,000 · 통합반 449,000) 및 시간 계산 문구는 남지 않는다
  for (const gone of [/(?<![0-9,])50,000원/, /(?<![0-9,])70,000원/, /첫 체험/, /420,000/,
                      /250,000/, /270,000/, /280,000/, /340,000/, /405,000/, /초급 세트|중급 세트|심화 세트/,
                      /249,000/, /449,000/, /40시간/, /10시간/, /시간당/, /1판\s*=\s*1회/, /그룹\s*(?:10|20|30|100)판/]) assert.equal(gone.test(t), false, String(gone));
  // server.js 안내문 본문에도 손으로 적은 옛 금액이 없어야 한다(가격 줄은 {{PRICE_FACTS}} 자리로만 들어간다)
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const tpl = src.slice(src.indexOf("const SYSTEM_TEMPLATE"), src.indexOf("const priceBook = require"));
  assert.ok(tpl.includes("{{PRICE_FACTS}}"));
  assert.ok(tpl.includes("10회·20회·30회·100회"));
  assert.ok(tpl.includes("그룹(참여형) 레슨(2시간 연강부터) 2시간 = 5회 · 3시간 = 8회 · 4시간 = 10회"));
  for (const stale of ["40,000", "80,000", "120,000", "15,000", "390,000", "480,000", "판당 4,000", "레벨테스트 무관",
                       "학원법", "해당 상담 금액", "입문 세트", "도약 세트", "마스터 세트",
                       "250,000", "270,000", "280,000", "340,000", "405,000", "레벨테스트 80%", "99판", "1판 = 1회"]) {
    assert.equal(tpl.includes(stale), false, stale);
  }
});

test("테스트 계정 표 — 한 벌(공개 지표 · 트레이너 명부 isTest)", () => {
  assert.equal(isTestStudent(106), true);
  assert.equal(isTestStudent("106"), true);
  assert.equal(isTestStudent(10), false);
});
