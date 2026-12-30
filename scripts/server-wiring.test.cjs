// node --test scripts/server-wiring.test.cjs — 운영(server.js)이 모듈에 넘기는 것과 모듈이 꺼내 쓰는 것을 견준다(2026-12-30 · 기록 함수에 sbPatch 가 빠져 있던 일)
//   모듈이 쓰는데 운영이 안 넘기는 이름은 아래 두 목록에 있는 것뿐이어야 한다. 새로 생기면 server.js 에 넣거나, 안 넘겨도 되는 까닭을 여기 적는다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mounts, wants } = require("./server-wiring.cjs");
// 시계 · 기록 · 통신 · 환경 — 안 주면 진짜 것을 쓴다. 시험만 바꿔 끼운다
const INJECT = new Set(("now log logError logger sleep today fetch fetchImpl env timers timeoutMs limiter writeLimiter portalLimiter express newId newSeed makeToken randomUUID "
  + "hasKey ownerKey secret key token dmGapMs playersGapMs cacheMs cacheTtlMs cooldownMs eventTtlMs isDbReady isConfigured").split(" "));
// 수업 · 회차 · 돈 — 여기 있는 모듈은 하나하나 본다. 값 = 안 넘겨도 되는 것과 까닭
const MONEY = { "lesson-record.cjs": {}, "booking-api.cjs": {}, "trainer-lessons.cjs": {}, "trainer-automation.cjs": {}, "auto-complete.cjs": {}, "student-portal.cjs": {}, "trainer-portal.cjs": {},
  "jarvis-lessons.cjs": {}, "slot-sync.cjs": {}, "owner-periods.cjs": {}, "owner-grants.cjs": {}, "owner-card-payment.cjs": {}, "payment-received.cjs": { loadProducts: "없으면 가격표에서 읽는다" },
  "ledger-reconcile.cjs": {}, "games-short.cjs": {}, "groble-webhook.cjs": { passCards: "직강 시간권 카드 결제를 신청으로 올리는 스위치. 승인하면 시간이 들어가는 길이 생긴 뒤에 켠다. 그 전에는 원장에게 DM 만 간다" }, "bank-match.cjs": {}, "consult-record.cjs": {}, "lesson-wish.cjs": {}, "trainer-pick.cjs": {}, "toss-confirm.cjs": {}, "deposit-first.cjs": {} };

test("수업 · 회차 · 돈 모듈 — 쓰는 것을 운영이 모두 넘긴다", () => {
  const list = mounts();
  for (const [file, ok] of Object.entries(MONEY)) {
    const hit = list.filter((m) => m.file === file);
    assert.ok(hit.length, `server.js 에서 ${file} 를 부르는 곳을 못 찾았다`);
    for (const m of hit) assert.deepEqual(wants(file).filter((k) => !m.keys.includes(k) && !INJECT.has(k) && !(k in ok)), [], `${file} — server.js 가 안 넘긴다`);
  }
});
test("기록 함수 — 개인을 바로 적을 때 같은 날 그룹 예약을 열어 두려면 sbPatch 가 있어야 한다", () => {
  assert.ok(mounts().find((m) => m.file === "lesson-record.cjs").keys.includes("sbPatch"));
});
