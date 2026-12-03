"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 6 API 라우트 시험 (Item #73)
//   · GET /api/pubg-app/questions?mode=daily3&date=YYYY-MM-DD (정답키 분리 · KST 시드 결정성)
//   · GET /api/pubg-app/kkanbu?partyMode=squad&role=entry&myBgti=CSBR (스쿼드 필터 · 케미 · 구인 복사 · 금지필드 0)
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { mountPubgApp } = require("../pubg-app.cjs");
const { assertNoForbiddenKeys } = require("../pubg-app-data.cjs");

function startTestServer() {
  const app = express();
  app.use(express.json());
  mountPubgApp(app, {});
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function reqJson(baseUrl, pathname) {
  const res = await fetch(baseUrl + pathname);
  return { status: res.status, data: await res.json() };
}

test("Phase 6 라우트 — daily3 KST 결정성 · 정답키 분리 · 스쿼드/포지션/케미 깐부 API · 금지필드 0", async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1) 오늘의 3문제 API (같은 날짜 2회 호출 → 동일 3문제, 다른 날짜 → 다른 세트, 정답키 미노출)
    const a1 = await reqJson(baseUrl, "/api/pubg-app/questions?mode=daily3&date=2026-12-04");
    const a2 = await reqJson(baseUrl, "/api/pubg-app/questions?mode=daily3&date=2026-12-04");
    const b1 = await reqJson(baseUrl, "/api/pubg-app/questions?mode=daily3&date=2026-12-05");
    assert.equal(a1.status, 200);
    assert.equal(a1.data.mode, "daily3");
    assert.equal(a1.data.dateKey, "2026-12-04");
    assert.equal(a1.data.items.length, 3);
    assert.deepEqual(a1.data.items.map((q) => q.id), a2.data.items.map((q) => q.id));
    assert.notDeepEqual(a1.data.items.map((q) => q.id), b1.data.items.map((q) => q.id));
    assertNoForbiddenKeys(a1.data);
    for (const q of a1.data.items) {
      assert.equal("correctIndex" in q, false);
      assert.equal("explain" in q, false);
    }

    // 2) 스쿼드 중심 깐부 매칭 API (partyMode=squad, role=entry, myBgti=CSBR)
    const kk = await reqJson(baseUrl, "/api/pubg-app/kkanbu?partyMode=squad&role=entry&myBgti=CSBR");
    assert.equal(kk.status, 200);
    assertNoForbiddenKeys(kk.data);
    assert.equal(kk.data.defaultPartyMode, "squad");
    assert.equal(kk.data.squadRoles.length, 4);
    assert.ok(kk.data.items.length >= 2);
    for (const it of kk.data.items) {
      assert.equal(it.partyMode, "squad");
      assert.ok(it.needRoles.includes("entry"));
      assert.equal(it.ignVisible, false);
      assert.equal("revealedIgnMask" in it, false);
      assert.ok(it.chemistrySummary.includes("CSBR ×"));
      assert.ok(it.recruitCopy.includes("스쿼드(4인)"));
    }
  } finally {
    await new Promise((r) => server.close(r));
  }
});
