"use strict";
// /pubg-app Phase 4 API 라우트 — /features · /review-summary · /recent-match(키 없음 폴백 · 오류 매핑) · /data/delete
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { mountPubgApp } = require("../pubg-app.cjs");
const { assertNoForbiddenKeys } = require("../pubg-app-data.cjs");

function start(deps = {}) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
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

const A = "vphase4routes001";

test("Phase 4 /features — PUBG 키(recentMatch 주입) 유무를 화면에 알린다", async () => {
  const off = await start();
  const on = await start({ recentMatch: async () => null });
  try {
    const a = await req(off.base, "/api/pubg-app/features");
    assert.deepEqual([a.status, a.data.recentMatch, a.data.dataDelete, a.data.offlineShell], [200, false, true, true]);
    const b = await req(on.base, "/api/pubg-app/features");
    assert.equal(b.data.recentMatch, true);
  } finally {
    off.server.close();
    on.server.close();
  }
});

test("Phase 4 /review-summary — 서버 요약 · 추천 문항은 정답키 없이 · 잘못된 입력 400", async () => {
  const { server, base } = await start();
  try {
    const ok = await req(base, "/api/pubg-app/review-summary", {
      method: "POST",
      body: { mapKey: "taego", cause: "intel", kills: 2, damage: 340, rank: 5, note: "<script>alert(1)</script>" },
    });
    assert.equal(ok.status, 200);
    assert.match(ok.type, /application\/json/);
    assert.equal(ok.data.summary.keyLines.length, 3);
    assert.equal(ok.data.recommended.length, 3);
    for (const q of ok.data.recommended) {
      assert.equal("correctIndex" in q, false, "정답키 미노출");
      assert.equal("explain" in q, false);
    }
    assert.equal(ok.data.input.note.includes("<"), false);
    assertNoForbiddenKeys(ok.data);
    for (const bad of [
      { mapKey: "sanhok", cause: "intel", kills: 1, damage: 1, rank: 1 },
      { mapKey: "taego", cause: "constructor", kills: 1, damage: 1, rank: 1 },
      { mapKey: "taego", cause: "intel", kills: "abc", damage: 1, rank: 1 },
      {},
    ]) {
      const r = await req(base, "/api/pubg-app/review-summary", { method: "POST", body: bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal(r.data.ok, false);
    }
  } finally {
    server.close();
  }
});

test("Phase 4 /recent-match — 키 없으면 503 + 직접 입력 폴백 · 닉네임/플랫폼 검증 · 응답에 닉네임 · 원본 미노출", async () => {
  const off = await start();
  try {
    const r = await req(off.base, "/api/pubg-app/recent-match?nickname=Muri_01&platform=kakao");
    assert.deepEqual([r.status, r.data.error, r.data.fallback], [503, "pubg_disabled", "manual"]);
    for (const q of ["nickname=a", "nickname=" + encodeURIComponent("<img>"), "nickname=" + "x".repeat(30), "nickname=" + encodeURIComponent("a b")]) {
      const bad = await req(off.base, `/api/pubg-app/recent-match?${q}&platform=kakao`);
      assert.deepEqual([bad.status, bad.data.error], [400, "invalid_nickname"], q);
    }
    const plat = await req(off.base, "/api/pubg-app/recent-match?nickname=Muri_01&platform=xbox");
    assert.deepEqual([plat.status, plat.data.error], [400, "invalid_platform"]);
  } finally {
    off.server.close();
  }

  const seen = [];
  const on = await start({
    recentMatch: async ({ platform, nickname }) => {
      seen.push([platform, nickname]);
      if (nickname === "NoSuchUser") { const e = new Error("404"); e.status = 404; throw e; }
      if (nickname === "Busy_User") { const e = new Error("429"); e.status = 429; throw e; }
      if (nickname === "Broken_Up") throw new Error("socket hang up");
      if (nickname === "Empty_User") return null;
      return { mapName: "Tiger_Main", gameMode: "squad", createdAt: "2026-12-03T11:00:00Z", kills: 4, damageDealt: 377.4, winPlace: 6, accountId: "account.secret", name: nickname };
    },
  });
  try {
    const ok = await req(on.base, "/api/pubg-app/recent-match?nickname=Muri_01&platform=steam");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.data.match, { mapKey: "taego", mapSupported: true, kills: 4, damage: 377, rank: 6, mode: "squad", playedAt: "2026-12-03T11:00:00Z", source: "api" });
    const dump = JSON.stringify(ok.data);
    assert.equal(dump.includes("Muri_01"), false, "닉네임을 다시 싣지 않는다");
    assert.equal(dump.includes("account."), false, "PUBG 원본 필드 미노출");
    assert.deepEqual(seen[0], ["steam", "Muri_01"]);
    const nf = await req(on.base, "/api/pubg-app/recent-match?nickname=NoSuchUser");
    assert.deepEqual([nf.status, nf.data.error, nf.data.fallback], [404, "player_not_found", "manual"]);
    const rl = await req(on.base, "/api/pubg-app/recent-match?nickname=Busy_User");
    assert.deepEqual([rl.status, rl.data.error], [429, "rate_limited"]);
    const up = await req(on.base, "/api/pubg-app/recent-match?nickname=Broken_Up");
    assert.deepEqual([up.status, up.data.error], [502, "upstream_error"]);
    assert.equal(JSON.stringify(up.data).includes("socket"), false, "내부 오류 문구 미노출");
    const em = await req(on.base, "/api/pubg-app/recent-match?nickname=Empty_User");
    assert.deepEqual([em.status, em.data.error], [404, "no_recent_match"]);
  } finally {
    on.server.close();
  }
});

test("Phase 4 /recent-match — 분당 호출 제한(limit 주입)을 별도 버킷으로 건다", async () => {
  const buckets = [];
  const limit = (name, max) => { buckets.push([name, max]); return (q, s, next) => next(); };
  const { server } = await start({ limit });
  server.close();
  assert.ok(buckets.some(([n, m]) => n === "pubg_app_recent_match" && m <= 10));
  assert.ok(buckets.some(([n, m]) => n === "pubg_app_erase" && m <= 5));
});

test("Phase 4 /data/delete — confirm 필수 · 잘못된 기기 열쇠 400 · 내 기록 삭제 후 내 글 · 통계가 사라진다", async () => {
  const { server, base } = await start();
  try {
    const post = await req(base, "/api/pubg-app/posts", { method: "POST", body: { viewerKey: A, category: "review_q", title: "삭제될 글", body: "데이터 삭제 시험 글입니다" } });
    assert.equal(post.status, 201);
    await req(base, "/api/pubg-app/stats", { method: "POST", body: { viewerKey: A, questionId: "bq-01", choiceIndex: 0, elapsedMs: 1200 } });
    await req(base, "/api/pubg-app/kkanbu", { method: "POST", body: { viewerKey: A, isPublic: true, intro: "삭제 시험" } });

    const noConfirm = await req(base, "/api/pubg-app/data/delete", { method: "POST", body: { viewerKey: A } });
    assert.deepEqual([noConfirm.status, noConfirm.data.error], [400, "confirm_required"]);
    const badKey = await req(base, "/api/pubg-app/data/delete", { method: "POST", body: { viewerKey: "x", confirm: "DELETE" } });
    assert.deepEqual([badKey.status, badKey.data.error], [400, "invalid_viewer"]);

    const del = await req(base, "/api/pubg-app/data/delete", { method: "POST", body: { viewerKey: A, confirm: "DELETE" } });
    assert.equal(del.status, 200);
    assert.equal(del.data.storage, "memory");
    assert.equal(del.data.erased.posts, 1);
    assert.equal(del.data.erased.profile, 1);
    assert.equal(del.data.erased.stats, 1);
    assertNoForbiddenKeys(del.data);
    assert.equal(JSON.stringify(del.data).includes(A), false);

    const gone = await req(base, `/api/pubg-app/posts/${post.data.post.id}?viewer=${A}`);
    assert.equal(gone.status, 404);
    const st = await req(base, `/api/pubg-app/stats?viewer=${A}`);
    assert.equal(st.data.mine.attempts, 0);
    const me = await req(base, `/api/pubg-app/kkanbu/me?viewer=${A}`);
    assert.equal(me.data.profile, null);
    const feed = await req(base, "/api/pubg-app/kkanbu");
    assert.equal(feed.data.items.some((k) => k.intro === "삭제 시험"), false, "공개 깐부 피드에서도 사라진다");
  } finally {
    server.close();
  }
});

test("Phase 4 /data/delete — Supabase 삭제가 실패하면 503 erase_retry (성공으로 속이지 않음)", async () => {
  const liveStore = {
    eraseViewerData: async () => ({ ok: false, error: "erase_retry", storage: "supabase" }),
  };
  const { server, base } = await start({ liveStore });
  try {
    const r = await req(base, "/api/pubg-app/data/delete", { method: "POST", body: { viewerKey: A, confirm: "DELETE" } });
    assert.deepEqual([r.status, r.data.ok, r.data.error], [503, false, "erase_retry"]);
  } finally {
    server.close();
  }
});
