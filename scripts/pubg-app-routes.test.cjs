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
    assert.equal(qDaily.data.totalPool, 34);
    assertNoForbiddenKeys(qDaily.data);
    for (const item of qDaily.data.items) {
      assert.equal("correctIndex" in item, false, "클라이언트 응답에 정답키 노출 금지");
      assert.equal("explain" in item, false);
    }

    const qAll = await reqJson(baseUrl, "/api/pubg-app/questions?mode=all");
    assert.equal(qAll.data.items.length, 34);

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
    assert.equal(ebook.data.chapters.length, 3);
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

test("pubg-app Phase 2 라우트 — 맵 필터 · 오답노트 retry · 매너 태그 궁합 · 교과서 채점 · 커뮤니티 글/공감/댓글/신고/차단", async () => {
  const { server, baseUrl } = await startTestServer();
  const A = "route_viewer_a_000001";
  const B = "route_viewer_b_000001";
  try {
    // 맵 필터 · 잘못된 맵 400 · 맵별 문항 수
    const rondo = await reqJson(baseUrl, "/api/pubg-app/questions?mode=all&map=rondo");
    assert.equal(rondo.status, 200);
    assert.equal(rondo.data.items.length, 7);
    assert.ok(rondo.data.items.every((q) => q.mapKey === "rondo" && !("correctIndex" in q)));
    assertNoForbiddenKeys(rondo.data);
    const bad = await reqJson(baseUrl, "/api/pubg-app/questions?map=vikendi");
    assert.equal(bad.status, 400);
    const maps = await reqJson(baseUrl, "/api/pubg-app/maps");
    assert.deepEqual(maps.data.maps.map((m) => m.count), [34, 7, 7, 7, 7, 6]);

    // 오답노트 다시 풀기: 요청한 id 만 · 정답키 없음
    const retry = await reqJson(baseUrl, "/api/pubg-app/questions?mode=retry&ids=bq-20,bq-16,bq-999");
    assert.equal(retry.data.mode, "retry");
    assert.deepEqual(retry.data.items.map((q) => q.id).sort(), ["bq-16", "bq-20"]);

    // 신규 문항 서버 채점
    const g = await reqJson(baseUrl, "/api/pubg-app/grade", { method: "POST", body: { questionId: "bq-16", choiceIndex: 2 } });
    assert.equal(g.data.isCorrect, true);

    // 매너 태그 궁합 · 자리비움 숨김 · 인게임 ID 비공개
    const kk = await reqJson(baseUrl, "/api/pubg-app/kkanbu?myBgti=CABR&tags=order_pref,bad_tag&hideAway=1");
    assert.equal(kk.status, 200);
    assertNoForbiddenKeys(kk.data);
    assert.equal(kk.data.mannerTags.length, 5);
    assert.ok(kk.data.items.every((k) => k.awayStatus !== "afk_smoke" && k.ignVisible === false && !("revealedIgnMask" in k)));
    assert.ok(kk.data.items.some((k) => k.matchReasons.includes("오더 ↔ 백업 역할 보완")));

    // 교과서: 목록엔 정답 없음 · 채점 API
    const ebook = await reqJson(baseUrl, "/api/pubg-app/ebook");
    const ch1 = ebook.data.chapters[0];
    assert.ok(ch1.quiz.every((q) => !("correctIndex" in q)));
    const { EBOOK_CHAPTERS } = require("../pubg-app-data.cjs");
    const full = EBOOK_CHAPTERS[0];
    const check = await reqJson(baseUrl, "/api/pubg-app/ebook/check", {
      method: "POST",
      body: { chapterId: "ch-1", checked: full.checklist.map((c) => c.id), answers: Object.fromEntries(full.quiz.map((q) => [q.id, q.correctIndex])) },
    });
    assert.equal(check.status, 200);
    assert.equal(check.data.complete, true);
    assertNoForbiddenKeys(check.data);

    // 커뮤니티: 예시 글 · 글쓰기 201 · 공감 · 댓글 · 신고 · 차단 · 열쇠 원문 미노출
    const list0 = await reqJson(baseUrl, `/api/pubg-app/community?viewer=${A}`);
    assert.equal(list0.status, 200);
    assert.equal(list0.data.freeForAll, true);
    assert.equal(list0.data.categories.length, 3);
    assert.equal(list0.data.reportReasons.length, 4);
    const created = await reqJson(baseUrl, "/api/pubg-app/community/posts", {
      method: "POST",
      body: { viewerKey: A, category: "brief_report", title: "2층 창문 콜 제보", body: "남쪽 면 동쪽 끝 창문으로 부르니 안 헷갈려요" },
    });
    assert.equal(created.status, 201);
    const pid = created.data.post.id;
    const like = await reqJson(baseUrl, `/api/pubg-app/community/posts/${pid}/like`, { method: "POST", body: { viewerKey: B } });
    assert.equal(like.data.likeCount, 1);
    const cmt = await reqJson(baseUrl, `/api/pubg-app/community/posts/${pid}/comments`, { method: "POST", body: { viewerKey: B, body: "좋은 제보 감사해요" } });
    assert.equal(cmt.status, 201);
    const fast = await reqJson(baseUrl, "/api/pubg-app/community/posts", {
      method: "POST", body: { viewerKey: A, category: "review_q", title: "연속 글", body: "바로 또 올리기" },
    });
    assert.equal(fast.status, 429);
    const rep = await reqJson(baseUrl, "/api/pubg-app/community/report", { method: "POST", body: { viewerKey: B, targetType: "post", targetId: pid, reason: "spam" } });
    assert.equal(rep.status, 200);
    const listB = await reqJson(baseUrl, `/api/pubg-app/community?viewer=${B}`);
    assertNoForbiddenKeys(listB.data);
    assert.ok(!JSON.stringify(listB.data).includes(A) && !JSON.stringify(listB.data).includes(B), "기기 열쇠 원문 미노출");
    const mineView = listB.data.items.find((p) => p.id === pid);
    assert.equal(mineView.likedByMe, true);
    const blk = await reqJson(baseUrl, "/api/pubg-app/community/block", { method: "POST", body: { viewerKey: B, targetHandle: mineView.authorHandle } });
    assert.equal(blk.status, 200);
    const afterBlock = await reqJson(baseUrl, `/api/pubg-app/community?viewer=${B}`);
    assert.equal(afterBlock.data.items.some((p) => p.id === pid), false);
    const badPost = await reqJson(baseUrl, "/api/pubg-app/community/posts/nope/like", { method: "POST", body: { viewerKey: B } });
    assert.equal(badPost.status, 404);

  } finally {
    await new Promise((r) => server.close(r));
  }
});
