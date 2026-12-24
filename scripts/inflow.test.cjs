// node --test scripts/inflow.test.cjs — 신청서 「어디서 보고 오셨어요?」(inflow.cjs · 계약 docs/intake-design.md §12)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { INFLOW_OPTIONS, normalizeInflow } = require("../inflow.cjs");

test("선택지 10개 — 오너 10/19 목록 + 12/23 인스타 · 틱톡 · 네이버 블로그(Item 756) · 순서 그대로", () => {
  assert.deepEqual(INFLOW_OPTIONS.map((o) => o.label),
    ["유튜브 쇼츠", "유튜브 롱폼", "SOOP 방송", "디스코드", "지인 소개", "검색", "인스타그램", "틱톡", "네이버 블로그", "기타"]);
});

test("apply.html 의 <select name=source> 가 같은 목록 · 필수 · 고르기만(입력칸 없음)", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "apply.html"), "utf8");
  const m = /<select name="source"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  assert.ok(m, "select 없음");
  assert.match(m[0], /\brequired\b/);
  const opts = [...m[1].matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((x) => [x[1], x[2]]);
  assert.deepEqual(opts.slice(1), INFLOW_OPTIONS.map((o) => [o.key, o.label]));
  assert.equal(opts[0][0], "");                                                         // 빈 첫 줄 = 안 고르면 못 보낸다
  assert.ok(!/name="source(Etc|Other|Text)"/.test(html), "유입 경로 직접 입력칸이 없어야 한다");
  assert.match(html, /어디서 보고 오셨어요\?/);
  // Item 756 — utm_source 로 미리 고르기(인스타 · 틱톡 · 네이버 블로그) · 이미 고른 값은 덮지 않는다
  assert.match(html, /PRESET_INFLOW = \{ instagram: "instagram", tiktok: "tiktok", naver_blog: "naver_blog" \}/);
  assert.match(html, /!sel\.value/);
});

test("normalizeInflow — 키 · 이름 둘 다 받음 · 비면 null · 옛 선택지는 기타 + 원래 값", () => {
  assert.deepEqual(normalizeInflow("yt_shorts"), { label: "유튜브 쇼츠", legacy: null });
  assert.deepEqual(normalizeInflow("SOOP 방송"), { label: "SOOP 방송", legacy: null });
  assert.equal(normalizeInflow(""), null);
  assert.equal(normalizeInflow(undefined), null);
  assert.deepEqual(normalizeInflow("instagram"), { label: "인스타그램", legacy: null });
  assert.deepEqual(normalizeInflow("naver_blog"), { label: "네이버 블로그", legacy: null });
  assert.deepEqual(normalizeInflow("틱톡"), { label: "틱톡", legacy: null });
  assert.deepEqual(normalizeInflow("네이버 카페"), { label: "기타", legacy: "네이버 카페" });
  assert.equal(normalizeInflow("x".repeat(80)).legacy.length, 50);
});
