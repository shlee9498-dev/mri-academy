"use strict";
// /pubg-app Phase 3 API 라우트 — /posts · /posts/:id/like · /comments · /report · /kkanbu · /stats
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { mountPubgApp } = require("../pubg-app.cjs");
const { assertNoForbiddenKeys } = require("../pubg-app-data.cjs");
const { createSupabaseRest, createPubgAppLiveStore, hashViewer } = require("../pubg-app-live.cjs");

function start(deps = {}) {
  const app = express();
  app.use(express.json());
  mountPubgApp(app, deps);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function req(base, p, opts = {}) {
  const res = await fetch(base + p, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, type: res.headers.get("content-type") || "", data: await res.json() };
}

const A = "vroutesviewer0001";
const B = "vroutesviewer0002";

test("Phase 3 라우트 — 메모리 폴백으로 글 · 공감 · 댓글 · 신고 3명 자동 숨김 · 내 글 내리기", async () => {
  const { server, base } = await start();
  try {
    const list0 = await req(base, `/api/pubg-app/posts?viewer=${A}`);
    assert.equal(list0.status, 200);
    assert.equal(list0.data.storage, "memory");
    assert.equal(list0.data.freeForAll, true);
    assertNoForbiddenKeys(list0.data);

    const created = await req(base, "/api/pubg-app/posts", {
      method: "POST",
      body: { viewerKey: A, category: "brief_report", title: "<img src=x onerror=alert(1)>", body: "방위 045 능선 2명 콜 연습 중입니다" },
    });
    assert.equal(created.status, 201);
    assert.match(created.type, /application\/json/);
    assert.equal(created.data.post.title.includes("<"), false, "HTML 주입 무력화");
    const id = created.data.post.id;

    const like = await req(base, `/api/pubg-app/posts/${id}/like`, { method: "POST", body: { viewerKey: B } });
    assert.deepEqual([like.status, like.data.likedByMe, like.data.likeCount], [200, true, 1]);

    const cm = await req(base, `/api/pubg-app/posts/${id}/comments`, { method: "POST", body: { viewerKey: B, body: "좋아요 sample@test.com" } });
    assert.equal(cm.status, 201);
    assert.match(cm.data.comment.body, /\[이메일 가림\]/);
    const cms = await req(base, `/api/pubg-app/posts/${id}/comments?viewer=${A}`);
    assert.equal(cms.data.items.length, 1);
    assert.equal(cms.data.items[0].mine, false);

    // 댓글 신고(commentId) 3명 → 댓글만 숨김
    for (const k of ["vcmreporter00001", "vcmreporter00002", "vcmreporter00003"]) {
      await req(base, `/api/pubg-app/posts/${id}/report`, { method: "POST", body: { viewerKey: k, reason: "abuse", commentId: cm.data.comment.id } });
    }
    assert.equal((await req(base, `/api/pubg-app/posts/${id}/comments`)).data.items.length, 0);

    // 글 신고 3명 → 글 숨김
    let last = null;
    for (const k of ["vpostreporter001", "vpostreporter002", "vpostreporter003"]) {
      last = await req(base, `/api/pubg-app/posts/${id}/report`, { method: "POST", body: { viewerKey: k, reason: "spam" } });
    }
    assert.equal(last.data.hiddenNow, true);
    assert.equal((await req(base, `/api/pubg-app/posts/${id}`)).status, 404);

    const mine = await req(base, "/api/pubg-app/posts", { method: "POST", headers: { "x-pubg-app-viewer": B }, body: { category: "review_q", title: "내릴 글", body: "곧 내릴 글입니다" } });
    assert.equal(mine.status, 201);
    assert.equal((await req(base, `/api/pubg-app/posts/${mine.data.post.id}/remove`, { method: "POST", body: { viewerKey: A } })).status, 404, "남의 글은 못 내린다");
    assert.equal((await req(base, `/api/pubg-app/posts/${mine.data.post.id}/remove`, { method: "POST", body: { viewerKey: B } })).status, 200);

    // 구 커뮤니티 라우트와 같은 저장소를 공유한다
    const old = await req(base, `/api/pubg-app/community?viewer=${A}`);
    assert.equal(old.data.items.some((p) => p.id === id || p.id === mine.data.post.id), false);
  } finally {
    server.close();
  }
});

test("Phase 3 라우트 — 잘못된 입력은 4xx · 경로 조작 id 거절 · 응답에 기기 열쇠 없음", async () => {
  const { server, base } = await start();
  try {
    assert.equal((await req(base, "/api/pubg-app/posts", { method: "POST", body: { viewerKey: "x", category: "review_q", title: "aa", body: "bbbbb" } })).status, 400);
    assert.equal((await req(base, "/api/pubg-app/posts", { method: "POST", body: { viewerKey: A, category: "<script>", title: "aa", body: "bbbbb" } })).data.error, "invalid_category");
    for (const bad of ["%3Cscript%3E", "..%2F..%2Fadmin", "cp-sample-1%27%20OR%201%3D1"]) {
      const r = await req(base, `/api/pubg-app/posts/${bad}/like`, { method: "POST", body: { viewerKey: A } });
      assert.equal(r.status, 404, bad);
    }
    assert.equal((await req(base, "/api/pubg-app/posts/cp-sample-1/report", { method: "POST", body: { viewerKey: A, reason: "nope" } })).status, 400);
    const huge = await req(base, "/api/pubg-app/posts", { method: "POST", body: { viewerKey: A, category: "review_q", title: "긴 글", body: "a".repeat(60_000) + "@" } });
    assert.equal(huge.status, 201);
    assert.ok(huge.data.post.body.length <= 600);
    const dump = JSON.stringify((await req(base, `/api/pubg-app/posts?viewer=${A}`)).data);
    assert.equal(dump.includes(A), false);
    assert.equal(dump.includes(hashViewer(A)), false);
  } finally {
    server.close();
  }
});

test("Phase 3 라우트 — 깐부 프로필 기본 비공개 · 공개 시 피드 합류(isLive · ignVisible false) · 통계 서버 채점", async () => {
  const { server, base } = await start();
  try {
    assert.equal((await req(base, `/api/pubg-app/kkanbu/me?viewer=${A}`)).data.profile, null);
    const saved = await req(base, "/api/pubg-app/kkanbu", { method: "POST", body: { viewerKey: A, bgtiCode: "FSIR", conceptTierLevel: 6, mannerTags: ["backup_smoke"], intro: "포탑 백업 담당" } });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.profile.isPublic, false);
    let feed = await req(base, `/api/pubg-app/kkanbu?viewer=${B}`);
    assert.equal(feed.data.liveCount, 0);

    await req(base, "/api/pubg-app/kkanbu", { method: "POST", body: { viewerKey: A, isPublic: true, bgtiCode: "FSIR", conceptTierLevel: 6, mannerTags: ["backup_smoke"] } });
    feed = await req(base, `/api/pubg-app/kkanbu?viewer=${B}&myBgti=CABR`);
    assert.equal(feed.data.liveCount, 1);
    const liveItem = feed.data.items.find((i) => i.isLive);
    assert.ok(liveItem);
    assert.equal(liveItem.ignVisible, false);
    assert.equal("revealedIgnMask" in liveItem, false);
    assertNoForbiddenKeys(feed.data);
    assert.equal((await req(base, `/api/pubg-app/kkanbu?viewer=${A}`)).data.liveCount, 0, "내 프로필은 내 피드에 안 보인다");

    const ok = await req(base, "/api/pubg-app/stats", { method: "POST", body: { viewerKey: A, questionId: "bq-01", choiceIndex: 1, elapsedMs: 1500, isCorrect: false } });
    assert.equal(ok.data.isCorrect, true, "클라이언트 isCorrect 무시 · 서버 채점");
    const no = await req(base, "/api/pubg-app/stats", { method: "POST", body: { viewerKey: A, questionId: "bq-01", choiceIndex: 0, isCorrect: true } });
    assert.equal(no.data.isCorrect, false);
    assert.equal((await req(base, "/api/pubg-app/stats", { method: "POST", body: { viewerKey: A, questionId: "bq-77777", choiceIndex: 0 } })).status, 404);
    const st = await req(base, `/api/pubg-app/stats?viewer=${A}`);
    assert.equal(st.data.mine.attempts, 2);
    assert.equal(st.data.mine.accuracyPct, 50);
    assert.equal(st.data.global["bq-01"].attempts, 2);
    assertNoForbiddenKeys(st.data);
  } finally {
    server.close();
  }
});

test("Phase 3 라우트 — 새 라우트 전부 레이트 리밋 통과 · 저장소 예외는 일반 500", async () => {
  const used = [];
  const limit = (name, max, windowMs) => {
    used.push({ name, max, windowMs });
    return (rq, rs, next) => next();
  };
  const broken = new Proxy({}, { get: (t, prop) => (prop === "mode" ? "memory" : async () => { throw new Error("db password leaked?"); }) });
  const { server, base } = await start({ limit, liveStore: broken });
  try {
    // Phase 4 가 전적 조회 · 데이터 삭제 전용 버킷 2개를 더했다(더 좁은 한도)
    assert.deepEqual(used.map((u) => u.name).sort(), ["pubg_app_erase", "pubg_app_read", "pubg_app_recent_match", "pubg_app_ugc", "pubg_app_write"]);
    assert.ok(used.find((u) => u.name === "pubg_app_ugc").max <= 20);
    const r = await req(base, `/api/pubg-app/posts?viewer=${A}`);
    assert.equal(r.status, 500);
    assert.deepEqual(r.data, { ok: false, error: "server_error" }, "내부 오류 문구를 내보내지 않는다");
  } finally {
    server.close();
  }
});

test("Phase 3 라우트 — Supabase 주입 시 storage=supabase · 장애 시 memory 로 계속 응답", async () => {
  let down = false;
  const fetchImpl = async (url, init) => {
    if (down) return { ok: false, status: 502, text: async () => "" };
    const u = String(url);
    if (u.includes("/rpc/pubg_app_quiz_global")) return { ok: true, status: 200, text: async () => JSON.stringify([{ question_id: "bq-01", attempts: 10, correct_count: 7 }]) };
    if (init.method === "GET") return { ok: true, status: 200, text: async () => "[]" };
    return { ok: true, status: 200, text: async () => "" };
  };
  const rest = createSupabaseRest({ url: "https://abc.supabase.co", serviceKey: "svc", fetchImpl });
  const { server, base } = await start({ liveStore: createPubgAppLiveStore({ rest, logger: { warn() {} } }) });
  try {
    const st = await req(base, `/api/pubg-app/stats?viewer=${A}`);
    assert.equal(st.data.storage, "supabase");
    assert.deepEqual(st.data.global["bq-01"], { attempts: 10, accuracyPct: 70 });
    const posts = await req(base, `/api/pubg-app/posts?viewer=${A}`);
    assert.equal(posts.data.storage, "supabase");
    assert.ok(posts.data.items.every((p) => p.isSample), "DB 가 비면 예시 글만");
    down = true;
    const fb = await req(base, `/api/pubg-app/posts?viewer=${A}`);
    assert.equal(fb.status, 200);
    assert.equal(fb.data.storage, "memory");
  } finally {
    server.close();
  }
});
