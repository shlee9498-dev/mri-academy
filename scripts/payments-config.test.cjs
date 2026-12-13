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

test("네 곳의 키 목록이 같다 · 정본 신규 가격표(10·20·30·100회 · 레벨 테스트 · 원장 직강 8회)", async () => {
  const m = await loadConfig();
  const keys = [...m.PRODUCT_KEYS].sort();
  for (const [name, obj] of [["PRICES", m.PRICES], ["GROBLE_LINKS", m.GROBLE_LINKS], ["PRODUCT_LABELS", m.PRODUCT_LABELS]])
    assert.deepEqual(Object.keys(obj).sort(), keys, name);
  assert.equal(new Set(m.PRODUCT_KEYS).size, m.PRODUCT_KEYS.length);
  assert.deepEqual(m.PRICES, {
    lesson10: 55000,
    lesson20: 105000,
    lesson30: 150000,
    lesson100: 480000,
    levelTest: 20000,
    direct8: 290000,
  });
  assert.deepEqual(m.MEMBERSHIP_FIRST_PRICES, { lesson30: 135000, lesson100: 432000 });
  assert.equal(m.PRODUCT_LABELS.levelTest, "레벨 테스트");
  assert.equal(m.PRODUCT_LABELS.lesson10, "레슨 10회 수강권");
  assert.equal(m.PRODUCT_LABELS.lesson20, "레슨 20회 수강권");
  assert.equal(m.PRODUCT_LABELS.lesson30, "레슨 30회 수강권");
  assert.equal(m.PRODUCT_LABELS.lesson100, "레슨 100회 수강권");
  assert.equal(m.PRODUCT_LABELS.direct8, "원장 직강 8회");
  assert.equal(m.VOUCHER_VALIDITY_MONTHS, null);
  for (const old of ["consultLesson", "consultCourse", "lesson21", "lesson33", "lesson99"])
    assert.equal(m.PRODUCT_KEYS.includes(old), false, old);
});

test("기존 수강생 12/31 1회 한정 옛 가격 경로 보존 + 2027-01-01 00:00:00 KST 자동 종료 · 폐지 키 부재", async () => {
  const m = await loadConfig();
  assert.equal(m.LEGACY_REPURCHASE_CUTOFF_ISO, "2027-01-01T00:00:00+09:00");
  assert.equal(m.isLegacyRepurchaseActive(Date.parse("2026-12-31T23:59:59+09:00")), true);
  assert.equal(m.isLegacyRepurchaseActive(Date.parse("2027-01-01T00:00:00+09:00")), false);
  assert.deepEqual(
    m.LEGACY_REPURCHASE_PRODUCTS.map((p) => [p.key, p.games, p.amount, p.quantityMax, p.legacyUntil]),
    [
      ["legacy_lesson10", 10, 45000, 1, "2026-12-31"],
      ["legacy_lesson21", 21, 90000, 1, "2026-12-31"],
      ["legacy_lesson33", 33, 140000, 1, "2026-12-31"],
    ],
  );
  // 2026-10-19 원장 직강 290,000 하나 · 세트 폐지(docs/direct-price-unify.md §3)
  assert.equal(m.PRICES.direct8, 290000);
  for (const gone of ["direct8_beginner", "direct8_inter", "direct8_advanced", "setEntry", "setLeap", "setMaster"])
    assert.equal(m.PRODUCT_KEYS.includes(gone), false, gone);
  assert.equal(m.SET_COMPONENTS, undefined);
  assert.equal(m.setListPrice, undefined);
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
