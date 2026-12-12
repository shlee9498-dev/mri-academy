"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const killraceMod = require("../killrace.cjs");
const liveMod = require("../killrace-live.cjs");

function mkRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    json(b) { this.body = b; return this; },
  };
}

test("B5 정본 MAP_DROP_RULES: 맵 4개 고정 순서 + 에란겔 낙하지 4곳(포트야드 포함) + 미라마/태이고/비켄디 각 3곳", () => {
  const r = killraceMod.getDropRules();
  assert.equal(r.section, "§1.33.5");
  assert.deepEqual(r.mapOrder, ["에란겔", "미라마", "태이고", "비켄디"]);
  assert.equal(r.maps.length, 4);

  const byKey = Object.fromEntries(r.maps.map((m) => [m.key, m]));
  assert.equal(byKey.erangel.label, "에란겔");
  assert.equal(byKey.erangel.count, 4);
  assert.deepEqual(byKey.erangel.zones, [
    "학교(수영장 가능 · 아파트 불가)",
    "밀베 ㄷ자",
    "강남 컨테이너",
    "포트야드(Port Yard)",
  ]);
  assert.deepEqual(byKey.erangel.mapNames, ["Baltic_Main", "Erangel_Main"]);

  assert.equal(byKey.miramar.count, 3);
  assert.deepEqual(byKey.miramar.zones, [
    "파워그리드(투창 · 빵집)",
    "페카도(체육관)",
    "하시엔다(뜨집)",
  ]);

  assert.equal(byKey.taego.count, 3);
  assert.deepEqual(byKey.taego.zones, ["북산사", "팰리스", "용천"]);

  assert.equal(byKey.vikendi.count, 3);
  assert.deepEqual(byKey.vikendi.zones, ["럼버야드", "트레인", "공룡공원(임시 표기)"]);
});

test("B5 불변성: getDropRules() 반환 객체 변조가 MAP_DROP_RULES 원본에 영향 없음", () => {
  const a = killraceMod.getDropRules();
  a.mapOrder.push("사녹");
  a.maps[0].zones.push("임의낙하지");

  const b = killraceMod.getDropRules();
  assert.equal(b.mapOrder.length, 4);
  assert.equal(b.maps[0].zones.length, 4);
  assert.equal(Object.isFrozen(killraceMod.MAP_DROP_RULES), true);
  assert.equal(Object.isFrozen(killraceMod.MAP_DROP_RULES.maps[0].zones), true);
});

test("GET /api/killrace/rules: 현재 회차 · 명시 회차 · 캐시 · 민감정보 비노출 검증", async () => {
  let loadConfigCalls = 0;
  const ev10 = { id: 10, name: "10회 공식 킬내기", start: 1765540800000, end: 1765548000000, lateReviveCutSec: 1006 };
  const fakeKillrace = {
    currentEvent: async () => ev10,
    eventById: async (id) => {
      if (id === 10) return ev10;
      const err = new Error("missing");
      err.userMsg = "없는 회차예요";
      throw err;
    },
    loadConfig: async () => {
      loadConfigCalls += 1;
      return {
        boostMode: "seq",
        boostSeqs: [5, 7],
        boostMul: 1.5,
        lateRevive: "penalty",
        revivePhase: 4,
        reviveGraceSec: 45,
        timeCutMode: "hard",
        // 민감/내부 필드 — 응답에 절대 노출되면 안 됨
        liveTokens: { "1팀": "secret-token-123" },
        bonus: { "1팀": 10 },
        discordChannelId: "1501165822679322624",
      };
    },
  };
  let fakeNow = 1765540900000;
  const live = liveMod.createLive({
    killrace: fakeKillrace,
    store: { load: async () => null, save: async () => {} },
    isAdmin: () => false,
    now: () => fakeNow,
    log: { log() {}, warn() {}, error() {} },
  });

  // mount 경로 등록 확인
  const routes = [];
  live.mount({
    get: (p, fn) => routes.push(["GET", p, fn]),
    post: (p, fn) => routes.push(["POST", p, fn]),
  });
  assert.ok(routes.some(([m, p]) => m === "GET" && p === "/api/killrace/rules"));

  // 1) 현재 회차 조회
  const res1 = mkRes();
  await live.getRules({ query: {} }, res1);
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.section, "§1.33.5");
  assert.equal(res1.body.event.id, 10);
  assert.equal(res1.body.timeCutMode, "hard");
  assert.equal(res1.body.lateRevive.cutSec, 1006);
  assert.deepEqual(res1.body.mapOrder, ["에란겔", "미라마", "태이고", "비켄디"]);
  const erangel = res1.body.dropZones.find((m) => m.key === "erangel");
  assert.equal(erangel.count, 4);
  assert.ok(erangel.zones.includes("포트야드(Port Yard)"));

  // 민감 필드 비노출 검증
  const rawJson = JSON.stringify(res1.body);
  assert.equal(rawJson.includes("secret-token-123"), false);
  assert.equal(rawJson.includes("liveTokens"), false);
  assert.equal(rawJson.includes("discordChannelId"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(res1.body, "bonus"), false);

  // 2) 30초 이내 캐시 적중
  const resCached = mkRes();
  await live.getRules({ query: {} }, resCached);
  assert.equal(loadConfigCalls, 1);

  // 3) 30초 경과 후 갱신
  fakeNow += 31000;
  const resFresh = mkRes();
  await live.getRules({ query: {} }, resFresh);
  assert.equal(loadConfigCalls, 2);

  // 4) 잘못된 event 파라미터 → 400 bad_event
  const resBad = mkRes();
  await live.getRules({ query: { event: "abc" } }, resBad);
  assert.equal(resBad.statusCode, 400);
  assert.equal(resBad.body.error.code, "bad_event");

  // 5) 없는 event 번호 → 404 no_event
  const resMissing = mkRes();
  await live.getRules({ query: { event: "999" } }, resMissing);
  assert.equal(resMissing.statusCode, 404);
  assert.equal(resMissing.body.error.code, "no_event");
});

test("GET /api/killrace/rules: 열린 회차가 없어도 기본 룰 + 에란겔 4곳 정본 정상 응답", async () => {
  const live = liveMod.createLive({
    killrace: {
      currentEvent: async () => {
        const err = new Error("none");
        err.userMsg = "등록된 대회가 없어요";
        throw err;
      },
    },
    store: { load: async () => null, save: async () => {} },
    isAdmin: () => false,
    log: { log() {}, warn() {}, error() {} },
  });
  const res = mkRes();
  await live.getRules({ query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.event, null);
  assert.equal(res.body.dropZones[0].count, 4);
  assert.ok(res.body.dropZones[0].zones.includes("포트야드(Port Yard)"));
});

test("문서-코드 정합: docs/killrace-api.md §1.33.5 표에 에란겔 4곳(포트야드 포함)이 모두 기재됨", () => {
  const apiDoc = fs.readFileSync(path.join(__dirname, "..", "docs", "killrace-api.md"), "utf8");
  const idx = apiDoc.indexOf("#### §1.33.5");
  assert.ok(idx >= 0, "§1.33.5 절이 존재해야 함");
  const sec = apiDoc.slice(idx, idx + 1200);
  for (const zone of killraceMod.MAP_DROP_RULES.maps[0].zones) {
    assert.ok(sec.includes(zone), `§1.33.5 문서에 에란겔 낙하지 '${zone}' 누락`);
  }
  assert.ok(sec.includes("GET /api/killrace/rules"), "§1.33.5 문서에 GET /api/killrace/rules 안내 누락");
});
