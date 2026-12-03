"use strict";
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

async function reqJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(baseUrl + pathname, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test("pubg-app API 라우트 — 정답키 분리 · portal/guard 금지필드 0건 · 채점 · 진단 · 깐부 비공개", async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1) 문항 목록: 정답키(correctIndex) 미포함 + 금지필드 0건
    const qDaily = await reqJson(baseUrl, "/api/pubg-app/questions?mode=daily");
    assert.equal(qDaily.status, 200);
    assert.equal(qDaily.data.items.length, 5);
    assert.equal(qDaily.data.totalPool, 15);
    assertNoForbiddenKeys(qDaily.data);
    for (const item of qDaily.data.items) {
      assert.equal("correctIndex" in item, false, "클라이언트 응답에 정답키 노출 금지");
      assert.equal("explain" in item, false);
    }

    const qAll = await reqJson(baseUrl, "/api/pubg-app/questions?mode=all");
    assert.equal(qAll.data.items.length, 15);

    // 2) 서버 채점: 정답 + 타임아웃 오답
    const gOk = await reqJson(baseUrl, "/api/pubg-app/grade", {
      method: "POST",
      body: { questionId: "bq-01", choiceIndex: 1, elapsedMs: 1500, enforceTimeout: true },
    });
    assert.equal(gOk.status, 200);
    assert.equal(gOk.data.isCorrect, true);
    assertNoForbiddenKeys(gOk.data);

    const gLate = await reqJson(baseUrl, "/api/pubg-app/grade", {
      method: "POST",
      body: { questionId: "bq-01", choiceIndex: 1, elapsedMs: 3600, enforceTimeout: true },
    });
    assert.equal(gLate.status, 200);
    assert.equal(gLate.data.isCorrect, false);
    assert.equal(gLate.data.timedOut, true);

    // 3) 개념티어 · 배그 MBTI 진단 API
    const diag = await reqJson(baseUrl, "/api/pubg-app/diagnostic");
    assert.equal(diag.status, 200);
    assert.equal(diag.data.questions.length, 12);
    assert.equal(diag.data.tiers.length, 7);
    assertNoForbiddenKeys(diag.data);

    const evalRes = await reqJson(baseUrl, "/api/pubg-app/evaluate", {
      method: "POST",
      body: {
        answers: {
          "diag-01": "c", "diag-02": "c", "diag-03": "c", "diag-04": "b",
          "diag-05": "F", "diag-06": "F", "diag-07": "S", "diag-08": "S",
          "diag-09": "I", "diag-10": "I", "diag-11": "R", "diag-12": "R",
        },
      },
    });
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.data.result.conceptTier.label, "개념 다이아");
    assert.equal(evalRes.data.result.bgtiCode, "FSIR");
    assertNoForbiddenKeys(evalRes.data);

    // 4) 깐부 매칭 피드: 인게임 ID 비공개 + 차단 필터 + 금지필드 0건
    const kk = await reqJson(baseUrl, "/api/pubg-app/kkanbu?minTier=5&micOnly=1&blocked=kk-02&myBgti=CABR");
    assert.equal(kk.status, 200);
    assertNoForbiddenKeys(kk.data);
    assert.ok(kk.data.items.length > 0);
    assert.equal(kk.data.items.some((x) => x.id === "kk-02"), false);
    for (const item of kk.data.items) {
      assert.equal(item.ignVisible, false);
      assert.equal("revealedIgnMask" in item, false, "수락 전 인게임 닉네임 노출 금지");
    }

    // 5) 복기 코칭 & 전자책 챕터 API
    const coach = await reqJson(baseUrl, "/api/pubg-app/review-coach", {
      method: "POST",
      body: { mapLabel: "에란겔", phase: "P7", tags: ["서클운영"] },
    });
    assert.equal(coach.status, 200);
    assert.ok(coach.data.coachLine.length > 10);
    assertNoForbiddenKeys(coach.data);

    const ebook = await reqJson(baseUrl, "/api/pubg-app/ebook");
    assert.equal(ebook.status, 200);
    assert.equal(ebook.data.chapters.length, 4);
    assertNoForbiddenKeys(ebook.data);

    // 6) 무료 vs Pro 정책 API: 금지필드 0건 · Phase 1 얼리액세스 무료 개방 확인
    const plan = await reqJson(baseUrl, "/api/pubg-app/plan");
    assert.equal(plan.status, 200);
    assert.equal(plan.data.policy.earlyAccessOpen, true);
    assert.equal(plan.data.policy.billingSdkConnected, false);
    assert.equal(plan.data.policy.tiers.length, 2);
    assertNoForbiddenKeys(plan.data);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
