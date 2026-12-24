"use strict";
// 유입 리포트(계약 §9.89) 시험 — 분류 · 글 모양 · 구간 · 숫자만(이름 · #번호 없음)
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../inflow-report.cjs");

test("utm_source 가 정본 · 없으면 접수 채널 · site 인데 꼬리표 없으면 없음", () => {
  assert.equal(R.bucketOf({ utm_source: "discord" }), "discord");
  assert.equal(R.bucketOf({ utm_source: "YouTube" }), "youtube");
  assert.equal(R.bucketOf({ utm_source: "soop" }), "soop");
  assert.equal(R.bucketOf({ utm_source: "soomgo" }), "soomgo");
  assert.equal(R.bucketOf({ utm_source: "site" }), "site");
  assert.equal(R.bucketOf({ utm_source: "instagram" }), "instagram");
  assert.equal(R.bucketOf({ utm_source: "TikTok" }), "tiktok");
  assert.equal(R.bucketOf({ utm_source: "naver_blog" }), "naver_blog");
  assert.equal(R.bucketOf({ utm_source: "test" }), "other");
  assert.equal(R.bucketOf({ utm_source: null, source: "soomgo" }), "soomgo");
  assert.equal(R.bucketOf({ utm_source: "", source: "discord" }), "discord");
  assert.equal(R.bucketOf({ utm_source: null, source: "site" }), "none");
  assert.equal(R.bucketOf({}), "none");
});

test("유튜브 나눠 보기 — medium · content 로 롱폼 · 쇼츠 · QR", () => {
  assert.equal(R.ytSubOf({ utm_medium: "longform" }), "longform");
  assert.equal(R.ytSubOf({ utm_medium: "shorts" }), "shorts");
  assert.equal(R.ytSubOf({ utm_medium: "qr" }), "qr");
  assert.equal(R.ytSubOf({ utm_medium: "channel_link" }), "etc");
});

test("어제 · 7일 구간은 KST 날짜 경계", () => {
  // 2026-12-08 09:05 KST = 00:05Z
  const w = R.windows(Date.parse("2026-12-08T00:05:00Z"));
  assert.equal(w.day, "2026-12-07");
  assert.equal(w.weekFrom, "2026-12-01");
  assert.equal(w.yFrom, "2026-12-06T15:00:00.000Z");
  assert.equal(w.until, "2026-12-07T15:00:00.000Z");
  assert.equal(w.weekStart, "2026-11-30T15:00:00.000Z");
});

test("글 — 10줄 이내 · 맨 위 다음 줄에 어제 신청 · 숫자만", () => {
  const y = [
    { utm_source: "discord" }, { utm_source: "youtube", utm_medium: "shorts", paid_status: "paid", payment_id: 7 },
    { utm_source: null, source: "site" },
  ];
  const week = [...y, { utm_source: "youtube", utm_medium: "longform", payment_id: 9 }, { utm_source: "soomgo" }];
  const text = R.buildReport({ day: "2026-12-07", weekFrom: "2026-12-01", yesterdayRows: y, weekRows: week, payAmounts: { 7: 20000, 9: 150000 } });
  const lines = text.split("\n");
  assert.ok(lines.length <= 10);
  assert.match(lines[0], /12\/7\(월\)/);
  assert.equal(lines[1], "어제 신청 3건 (디코 1 · 유튜브 1 · 없음 1)");
  assert.match(text, /어제 신청 중 결제 1건/);
  assert.match(text, /최근 7일\(12\/1~12\/7\) 신청 5건 \(디코 1 · 유튜브 2 · 숨고 1 · 없음 1\)/);
  assert.match(text, /7일 유튜브: 롱폼 1 · 쇼츠 1/);
  assert.match(text, /7일 결제 2건 · 금액 170,000원\(결제 행이 이어진 2건\)/);
  assert.doesNotMatch(text, /#\d/);   // 신청 번호 · 사람 정보 없음
});

test("신청 0건이어도 글은 나간다(조용한 날도 확인되게)", () => {
  const text = R.buildReport({ day: "2026-12-07", weekFrom: "2026-12-01", yesterdayRows: [], weekRows: [], payAmounts: {} });
  assert.match(text, /^📊 유입 리포트 · 12\/7\(월\)\n어제 신청 0건\n/);
  assert.match(text, /7일 결제 0건/);
});

test("run — 7일 한 번 읽고 어제를 걸러 · 무효 아닌 결제 금액만 · 정해진 채널에 한 통", async () => {
  const calls = [];
  const rows = [
    { created_at: "2026-12-07T01:00:00Z", utm_source: "discord", payment_id: 3, paid_status: "paid" },
    { created_at: "2026-12-03T01:00:00Z", utm_source: "site" },
  ];
  let posted = null;
  const r = await R.run({
    now: () => Date.parse("2026-12-08T00:05:00Z"),
    sbSelect: async (t, q) => { calls.push([t, q]); return t === "consults" ? rows : [{ id: 3, amount: 20000 }]; },
    post: async (ch, text) => { posted = { ch, text }; },
  });
  assert.equal(calls[0][0], "consults");
  assert.match(calls[1][1], /id=in\.\(3\)&voided_at=is\.null/);
  assert.equal(posted.ch, R.CHANNEL_ID);
  assert.match(posted.text, /어제 신청 1건 \(디코 1\)/);
  assert.match(posted.text, /금액 20,000원/);
  assert.deepEqual(r, { day: "2026-12-07", yesterday: 1, week: 2 });
});
