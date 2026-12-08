"use strict";
// /pubg-app Phase 3 — 실서버 영속 계층(Supabase · 메모리 폴백) · 바이럴 공유 카드 · 4대 맵 전술 미니맵 SVG
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const VIS = require("../pubg-app-visuals.js");
const { assertNoForbiddenKeys } = require("../pubg-app-data.cjs");
const {
  TABLES, RPCS, hashViewer, isPostId, createSupabaseRest, createPubgAppLiveStore, cleanProfileInput,
} = require("../pubg-app-live.cjs");
const { isInSync, TARGETS } = require("./sync-pubg-app-bank.cjs");

const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
const VK = "vphase3viewer0001";
const quiet = { warn() {} };

// ── 1) 메모리 모드 영속 계층 ───────────────────────────────────────────────
test("Phase 3 메모리 모드 — 글 · 공감 토글 · 댓글 · 3명 신고 자동 숨김 · 내 글 내리기", async () => {
  let t = Date.parse("2026-12-03T10:00:00Z");
  const live = createPubgAppLiveStore({ rest: null, now: () => t, logger: quiet });
  assert.equal(live.mode, "memory");

  const first = await live.listPosts({ viewerKey: VK });
  assert.equal(first.storage, "memory");
  assert.ok(first.items.every((p) => p.isSample), "빈 피드는 운영팀 예시 글만");

  const created = await live.createPost({ viewerKey: VK, category: "review_q", title: "<b>제목</b>", body: "연락 010-1234-5678 주세요 www.evil.com" });
  assert.equal(created.ok, true);
  assert.equal(created.post.title, "＜b＞제목＜/b＞", "꺾쇠는 전각으로 저장");
  assert.match(created.post.body, /\[연락처 가림\]/);
  assert.match(created.post.body, /\[링크 차단\]/);
  assert.equal(created.post.mine, true);

  const tooFast = await live.createPost({ viewerKey: VK, category: "review_q", title: "두번째", body: "연속 작성 테스트" });
  assert.equal(tooFast.error, "too_fast");

  const id = created.post.id;
  assert.equal((await live.toggleLike({ viewerKey: VK, postId: id })).likedByMe, true);
  const un = await live.toggleLike({ viewerKey: VK, postId: id });
  assert.equal(un.likedByMe, false);
  assert.equal(un.likeCount, 0);

  const c = await live.addComment({ viewerKey: "vcommenter000001", postId: id, body: "좋은 콜이네요" });
  assert.equal(c.ok, true);
  const got = await live.getPost({ viewerKey: VK, postId: id });
  assert.equal(got.post.commentCount, 1);
  assert.equal(got.post.comments[0].mine, false);

  for (let i = 1; i <= 2; i++) {
    const r = await live.report({ viewerKey: `vreporter00000${i}`, targetType: "post", targetId: id, reason: "spam" });
    assert.equal(r.hiddenNow, false);
  }
  // 같은 사람이 여러 번 신고해도 1명으로 센다
  await live.report({ viewerKey: "vreporter000001", targetType: "post", targetId: id, reason: "abuse" });
  assert.equal((await live.getPost({ viewerKey: VK, postId: id })).ok, true);
  const third = await live.report({ viewerKey: "vreporter000003", targetType: "post", targetId: id, reason: "spam" });
  assert.equal(third.hiddenNow, true);
  assert.equal((await live.getPost({ viewerKey: VK, postId: id })).error, "post_not_found");

  t += 60_000;
  const second = await live.createPost({ viewerKey: VK, category: "brief_report", title: "두번째 글", body: "내릴 글입니다" });
  assert.equal((await live.removeOwnPost({ viewerKey: "vsomeoneelse0001", postId: second.post.id })).error, "post_not_found");
  assert.equal((await live.removeOwnPost({ viewerKey: VK, postId: second.post.id })).ok, true);
  assert.equal((await live.getPost({ viewerKey: VK, postId: second.post.id })).ok, false);

  // 응답 어디에도 기기 열쇠 원문 · 해시가 없다
  const dump = JSON.stringify(await live.listPosts({ viewerKey: VK }));
  assert.equal(dump.includes(VK), false);
  assert.equal(dump.includes(hashViewer(VK)), false);
  assertNoForbiddenKeys(JSON.parse(dump));
});

test("Phase 3 입력 검증 — 잘못된 기기 열쇠 · 글 id · 신고 사유는 저장 전에 거절", async () => {
  const live = createPubgAppLiveStore({ rest: null, logger: quiet });
  assert.equal((await live.createPost({ viewerKey: "short", category: "review_q", title: "제목", body: "본문 다섯자" })).error, "invalid_viewer");
  assert.equal((await live.createPost({ viewerKey: VK, category: "drop table", title: "제목", body: "본문 다섯자" })).error, "invalid_category");
  for (const bad of ["../../etc/passwd", "<script>", "1;drop", "cp-UPPER", "x".repeat(80), ""]) {
    assert.equal(isPostId(bad), false, bad);
    assert.equal((await live.toggleLike({ viewerKey: VK, postId: bad })).error, "post_not_found");
  }
  assert.equal(isPostId("2f1c7a5e-6b0d-4b8e-9f3a-0c1d2e3f4a5b"), true);
  assert.equal(isPostId("cp-sample-1"), true);
  assert.equal((await live.report({ viewerKey: VK, targetType: "post", targetId: "cp-sample-1", reason: "nope" })).error, "invalid_reason");
  assert.equal((await live.report({ viewerKey: VK, targetType: "user", targetId: "cp-sample-1", reason: "spam" })).error, "invalid_target_type");
});

test("Phase 3 깐부 프로필 — 기본 비공개 · 공개를 켠 프로필만 피드 · 본인 제외 · 인게임 아이디 칸 없음", async () => {
  const live = createPubgAppLiveStore({ rest: null, logger: quiet });
  const priv = await live.saveKkanbuProfile({ viewerKey: VK, bgtiCode: "fsir", conceptTierLevel: 5, mannerTags: ["brief3s", "nope"], intro: "<i>hi</i> 010-1111-2222", pubgIgn: "Steam_Leak" });
  assert.equal(priv.profile.isPublic, false, "isPublic 미지정 = 비공개");
  assert.equal(priv.profile.bgtiCode, "FSIR");
  assert.deepEqual(priv.profile.mannerTags, ["brief3s"]);
  assert.equal(priv.profile.intro.includes("<"), false);
  assert.match(priv.profile.intro, /\[연락처 가림\]/);
  assert.equal(JSON.stringify(priv).includes("Steam_Leak"), false);
  assert.equal((await live.listPublicKkanbu({ viewerKey: "vother0000000001" })).items.length, 0);

  await live.saveKkanbuProfile({ viewerKey: VK, isPublic: true, bgtiCode: "FSIR", conceptTierLevel: 9 });
  const feed = await live.listPublicKkanbu({ viewerKey: "vother0000000001" });
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].isLive, true);
  assert.equal(feed.items[0].conceptTierLevel, 0, "범위 밖 티어는 0");
  assert.equal((await live.listPublicKkanbu({ viewerKey: VK })).items.length, 0, "내 프로필은 내 피드에서 제외");
  assert.equal((await live.getKkanbuProfile({ viewerKey: VK })).profile.isPublic, true);

  const clean = cleanProfileInput({ isPublic: "true", awayStatus: "hacker", bgtiCode: "ZZZZ" });
  assert.equal(clean.isPublic, false, "문자열 true 는 공개로 보지 않는다");
  assert.equal(clean.awayStatus, "online");
  assert.equal(clean.bgtiCode, null);
});

test("Phase 3 퀴즈 통계 — 정답은 서버가 채점 · 맵별 집계 · 전체 정답률", async () => {
  const live = createPubgAppLiveStore({ rest: null, logger: quiet });
  const q = BANK.BRIEFING_QUESTIONS[0];
  assert.equal((await live.recordQuizAttempt({ viewerKey: VK, questionId: q.id, choiceIndex: q.correctIndex, elapsedMs: 1800 })).isCorrect, true);
  assert.equal((await live.recordQuizAttempt({ viewerKey: VK, questionId: q.id, choiceIndex: (q.correctIndex + 1) % 4, elapsedMs: 900, isCorrect: true })).isCorrect, false);
  assert.equal((await live.recordQuizAttempt({ viewerKey: VK, questionId: "bq-999", choiceIndex: 0 })).error, "question_not_found");
  const st = await live.getStats({ viewerKey: VK });
  assert.equal(st.mine.attempts, 2);
  assert.equal(st.mine.correct, 1);
  assert.equal(st.mine.accuracyPct, 50);
  assert.equal(st.mine.byMap[q.mapKey].attempts, 2);
  assert.deepEqual(st.global[q.id], { attempts: 2, accuracyPct: 50 });
  assertNoForbiddenKeys(st);
});

// ── 2) Supabase 모드 (가짜 fetch) ──────────────────────────────────────────
function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const out = await handler(String(url), init);
    if (out && out.status && out.status >= 400) return { ok: false, status: out.status, text: async () => "{}" };
    return { ok: true, status: 200, text: async () => JSON.stringify(out == null ? [] : out) };
  };
  fn.calls = calls;
  return fn;
}

test("Phase 3 Supabase 클라이언트 — 허용 목록 · 인코딩 · 서비스 키 헤더 · 잘못된 설정은 null", async () => {
  assert.equal(createSupabaseRest({ url: "", serviceKey: "k" }), null);
  assert.equal(createSupabaseRest({ url: "https://x.supabase.co/rest?evil=1", serviceKey: "k" }), null);
  assert.equal(createSupabaseRest({ url: "javascript:alert(1)", serviceKey: "k" }), null);
  assert.equal(createSupabaseRest({ url: "https://x.supabase.co", serviceKey: "" }), null);

  const f = fakeFetch(() => []);
  const rest = createSupabaseRest({ url: "https://abc.supabase.co/", serviceKey: "svc", fetchImpl: f });
  await rest.select(TABLES.posts, [["category", "eq.a&b=c"], ["select", "id"]]);
  assert.equal(f.calls[0].url, "https://abc.supabase.co/rest/v1/pubg_app_posts?category=eq.a%26b%3Dc&select=id");
  assert.equal(f.calls[0].headers.Authorization, "Bearer svc");
  assert.throws(() => rest.select("payments", []), /not_allowed/);
  assert.throws(() => rest.rpc("exec_sql", {}), /not_allowed/);
});

test("Phase 3 Supabase 모드 — 해시만 저장 · RPC 공감 토글 · 신고 upsert · 오류 시 메모리 폴백", async () => {
  const POST_ID = "2f1c7a5e-6b0d-4b8e-9f3a-0c1d2e3f4a5b";
  let fail = false;
  const f = fakeFetch((url, init) => {
    if (fail) return { status: 503 };
    if (url.includes("/rpc/pubg_app_toggle_like")) return [{ post_found: true, liked: true, total_likes: 4 }];
    if (url.includes("/rpc/")) return [];
    if (init.method === "POST" && url.includes("pubg_app_posts")) {
      const b = JSON.parse(init.body);
      return [{ id: POST_ID, created_at: "2026-12-03T10:00:00Z", like_count: 0, ...b }];
    }
    if (url.includes("pubg_app_posts") && url.includes("select=hidden")) return [{ hidden: true }];
    if (url.includes("pubg_app_posts") && url.includes("created_at=gt.")) return [];
    if (url.includes("pubg_app_posts")) return [{ id: POST_ID }];
    return [];
  });
  const rest = createSupabaseRest({ url: "https://abc.supabase.co", serviceKey: "svc", fetchImpl: f });
  const live = createPubgAppLiveStore({ rest, logger: quiet });
  assert.equal(live.mode, "supabase");

  const created = await live.createPost({ viewerKey: VK, category: "review_q", title: "제목입니다", body: "본문 다섯 글자 이상" });
  assert.equal(created.storage, "supabase");
  assert.equal(created.post.mine, true);
  const insert = f.calls.find((c) => c.method === "POST" && c.url.includes("pubg_app_posts"));
  assert.equal(insert.body.author_hash, hashViewer(VK));
  assert.equal(JSON.stringify(insert.body).includes(VK), false, "기기 열쇠 원문은 DB 로 보내지 않는다");
  assert.equal(JSON.stringify(created).includes(hashViewer(VK)), false, "응답에 해시 미포함");

  const liked = await live.toggleLike({ viewerKey: VK, postId: POST_ID });
  assert.deepEqual({ ok: liked.ok, likedByMe: liked.likedByMe, likeCount: liked.likeCount }, { ok: true, likedByMe: true, likeCount: 4 });
  const rpc = f.calls.find((c) => c.url.endsWith(`/rpc/${RPCS.toggleLike}`));
  assert.deepEqual(rpc.body, { p_post_id: POST_ID, p_viewer_hash: hashViewer(VK) });

  const rep = await live.report({ viewerKey: VK, targetType: "post", targetId: POST_ID, reason: "spam" });
  assert.equal(rep.hiddenNow, true);
  const repCall = f.calls.find((c) => c.url.includes("pubg_app_reports"));
  assert.match(repCall.url, /on_conflict=target_type%2Ctarget_id%2Creporter_hash/);
  assert.match(repCall.headers.Prefer, /ignore-duplicates/);

  // 운영팀 예시 글(비 uuid)은 Supabase 로 보내지 않고 메모리에서 처리
  const before = f.calls.length;
  const sampleLike = await live.toggleLike({ viewerKey: VK, postId: "cp-sample-1" });
  assert.equal(sampleLike.storage, "memory");
  assert.equal(f.calls.length, before);

  await live.recordQuizAttempt({ viewerKey: VK, questionId: "bq-01", choiceIndex: 1, elapsedMs: 1000 });
  const rq = f.calls.find((c) => c.url.endsWith(`/rpc/${RPCS.recordQuiz}`));
  assert.equal(rq.body.p_correct, true);
  assert.equal(rq.body.p_map_key, "erangel");

  // Supabase 장애 → 같은 요청을 메모리로 처리(앱은 계속 동작)
  fail = true;
  const fb = await live.createPost({ viewerKey: "vfallback0000001", category: "review_q", title: "폴백 제목", body: "폴백 본문 다섯자" });
  assert.equal(fb.ok, true);
  assert.equal(fb.storage, "memory");
  const list = await live.listPosts({ viewerKey: "vfallback0000001" });
  assert.equal(list.storage, "memory");
  assert.ok(list.items.some((p) => p.title === "폴백 제목"));

  // 차단기: 실패 직후 30초는 Supabase 를 다시 두드리지 않는다
  fail = false;
  const callsBefore = f.calls.length;
  assert.equal((await live.getStats({ viewerKey: VK })).storage, "memory");
  assert.equal(f.calls.length, callsBefore);
});

test("Phase 3 차단기 — 30초 뒤 Supabase 재시도", async () => {
  let t = 1_000_000;
  let fail = true;
  const f = fakeFetch(() => (fail ? { status: 404 } : []));
  const live = createPubgAppLiveStore({
    rest: createSupabaseRest({ url: "https://abc.supabase.co", serviceKey: "svc", fetchImpl: f }),
    now: () => t,
    logger: quiet,
  });
  assert.equal((await live.getStats({ viewerKey: VK })).storage, "memory");
  fail = false;
  t += 29_000;
  assert.equal((await live.getStats({ viewerKey: VK })).storage, "memory");
  t += 2_000;
  assert.equal((await live.getStats({ viewerKey: VK })).storage, "supabase");
});

// ── 3) 바이럴 공유 카드 ────────────────────────────────────────────────────
const SAMPLE = {
  tierLevel: 5, tierLabel: "개념 크리스탈", conceptScore: 84, bgtiCode: "CABR", bgtiTitle: "치킨 설계 야전사령관",
  bestPair: "FSIR", grade: VIS.briefingGrade({ solved: 20, correct: 17 }), streakBest: 7,
};

test("Phase 3 공유 카드 — 1:1 1080×1080 · 9:16 1080×1920 · 워터마크 · 7단계 · 화면 밖 요소 0", () => {
  for (const [key, w, h] of [["square", 1080, 1080], ["story", 1080, 1920]]) {
    const spec = VIS.buildShareCardSpec(key, SAMPLE);
    assert.equal(spec.width, w);
    assert.equal(spec.height, h);
    assert.match(spec.fileName, new RegExp(`^mri-pubg-card-cabr-${key === "story" ? "9x16" : "1x1"}\\.png$`));
    const texts = spec.ops.filter((o) => o.type === "text").map((o) => o.text);
    assert.ok(texts.includes("mriacademy.gg/pubg-app"), "워터마크");
    assert.ok(texts.includes("개념 크리스탈"));
    assert.ok(texts.includes("CABR"));
    assert.ok(texts.includes("A"), "17/20=85% → A 등급");
    assert.ok(texts.every((t) => typeof t === "string" && t.length && !t.includes("undefined") && !t.includes("NaN")));
    const ladder = spec.ops.filter((o) => o.type === "rect" && o.h === 18);
    assert.equal(ladder.length, 7);
    assert.equal(ladder.filter((o) => o.fill === VIS.CARD_COLORS.accent).length, 1, "현재 티어 칸 1개 강조");
    for (const o of spec.ops) {
      assert.ok(o.x >= 0 && o.x <= w && o.y >= 0 && o.y <= h, `${key} 범위 밖 ${JSON.stringify(o)}`);
      if (o.w) assert.ok(o.x + o.w <= w + 0.5);
      if (o.h) assert.ok(o.y + o.h <= h + 0.5);
    }
    assert.equal(spec.ops[0].fill, VIS.CARD_COLORS.page, "클린 화이트 톤 배경");
  }
  // 진단 전에도 안전하게 그린다
  const empty = VIS.buildShareCardSpec("nope", {});
  assert.equal(empty.format, "square");
  assert.ok(empty.ops.some((o) => o.text === "----"));
  assert.ok(empty.ops.some((o) => o.text === "-"));
});

test("Phase 3 공유 카드 — 3초 브리핑 등급 경계 · Canvas 렌더러 호출 · 텍스트 공유본", () => {
  assert.equal(VIS.briefingGrade({ solved: 4, correct: 4 }).measured, false);
  assert.equal(VIS.briefingGrade({ solved: 10, correct: 9 }).letter, "S");
  assert.equal(VIS.briefingGrade({ solved: 20, correct: 15 }).letter, "A");
  assert.equal(VIS.briefingGrade({ solved: 10, correct: 6 }).letter, "B");
  assert.equal(VIS.briefingGrade({ solved: 10, correct: 4 }).letter, "C");
  assert.equal(VIS.briefingGrade({ solved: 10, correct: 1 }).letter, "D");
  assert.equal(VIS.briefingGrade({ solved: 10, correct: 99 }).accuracyPct, 100, "정답 수는 풀이 수로 자른다");

  const log = [];
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return (...args) => log.push([prop, ...args]);
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  const spec = VIS.buildShareCardSpec("story", SAMPLE);
  VIS.drawShareCard(ctx, spec);
  const filled = log.filter((c) => c[0] === "fillText").map((c) => c[1]);
  assert.ok(filled.includes("mriacademy.gg/pubg-app"));
  assert.ok(filled.includes("경쟁전 독립 진단"));
  assert.ok(log.filter((c) => c[0] === "fill").length >= 10);

  const txt = VIS.shareCardText(SAMPLE);
  assert.match(txt, /개념 크리스탈/);
  assert.match(txt, /CABR/);
  assert.match(txt, /https:\/\/mriacademy\.gg\/pubg-app/);
});

// ── 4) 4대 맵 전술 미니맵 SVG ──────────────────────────────────────────────
test("Phase 3 미니맵 — 34문항 전부 렌더 · 4대 맵 + 공통 · 외부 에셋 0 · 고유 id", () => {
  const maps = new Set();
  const ids = new Set();
  for (const q of BANK.BRIEFING_QUESTIONS) {
    const svg = VIS.renderMinimapSvg(q);
    const meta = VIS.minimapMeta(q);
    maps.add(meta.mapKey);
    assert.match(svg, /^<svg class="mm-svg" viewBox="0 0 320 200"/);
    assert.ok(svg.endsWith("</svg>"));
    assert.ok(svg.includes(`data-map="${meta.mapKey}"`));
    assert.ok(svg.includes("mm-enemy") && svg.includes("mm-ally") && svg.includes("mm-north") && svg.includes("mm-grid"), q.id);
    assert.equal(/<image|<foreignObject|<script|href=|on[a-z]+=/i.test(svg), false, `${q.id} 외부 참조/스크립트 금지`);
    assert.equal((svg.match(/https?:\/\/[^"]+/g) || []).every((u) => u === "http://www.w3.org/2000/svg"), true);
    const id = svg.match(/<marker id="([^"]+)"/)[1];
    assert.equal(ids.has(id), false, "문항마다 마커 id 가 달라야 한다");
    ids.add(id);
    assert.equal(VIS.renderMinimapSvg(q), svg, "같은 문항은 늘 같은 지도");
    assert.ok(VIS.renderMinimapSvg(q, { compact: true }).includes("-c\""), "오답노트용 축약판은 별도 id");
  }
  for (const k of ["erangel", "miramar", "taego", "rondo", "common"]) assert.ok(maps.has(k), k);
  const scenes = new Set(BANK.BRIEFING_QUESTIONS.map((q) => VIS.minimapMeta(q).scene));
  for (const s of ["vehicle", "ridge", "building", "circle", "smoke", "bearing"]) assert.ok(scenes.has(s), s);
});

test("Phase 3 미니맵 — 글자 이스케이프 · 방위각 추출 · 그리드 셀", () => {
  const evil = {
    id: "bq-x\"><script>", mapKey: "erangel", category: "bearing",
    prompt: "방위 210 능선", formulaPills: ["① 어디: <img src=x onerror=alert(1)>\"&'"], mapTag: "x",
  };
  const svg = VIS.renderMinimapSvg(evil);
  assert.equal(svg.includes("<img"), false);
  assert.equal(svg.includes("<script"), false);
  assert.ok(svg.includes("&lt;img"));
  assert.ok(svg.includes("방위 210"));
  assert.equal(VIS.bearingFromQuestion({ prompt: "방위 045 능선" }), 45);
  assert.equal(VIS.bearingFromQuestion({ prompt: "1200m 앞" }), 45, "4자리 숫자는 방위로 보지 않는다");
  assert.equal(VIS.gridCellLabel(0, 0), "A1");
  assert.equal(VIS.gridCellLabel(319, 199), "H5");
  assert.equal(VIS.escapeXml(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
});

// ── 5) 정규식 ReDoS 내성 ──────────────────────────────────────────────────
test("Phase 3 정규식 내성 — 악성 긴 입력도 즉시 처리", () => {
  const nasty = ["a".repeat(50_000) + "@", "1-".repeat(20_000), "www." + "a".repeat(40_000), "0".repeat(30_000)];
  for (const n of nasty) {
    const t0 = Date.now();
    BANK.sanitizeUgcText(n, 600);
    VIS.bearingFromQuestion({ prompt: n });
    VIS.escapeXml(n);
    isPostId(n);
    assert.ok(Date.now() - t0 < 500, "선형 시간");
  }
});

// ── 6) HTML · 동기화 · DDL ────────────────────────────────────────────────
test("Phase 3 HTML — 인라인 사본 동기화 · 공유 카드 · 미니맵 · 새 API 사용", () => {
  for (const t of TARGETS) {
    assert.ok(isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} — node scripts/sync-pubg-app-bank.cjs 실행 필요`);
  }
  for (const id of ["share-canvas", "download-card-btn", "copy-card-btn", "copy-result-btn", "q-minimap", "wrong-map-card", "kk-profile-card", "kk-public-toggle"]) {
    assert.ok(HTML.includes(`id="${id}"`), id);
  }
  assert.ok(HTML.includes('data-share-format="square"') && HTML.includes('data-share-format="story"'));
  assert.ok(HTML.includes("/api/pubg-app/posts"));
  assert.ok(HTML.includes("/api/pubg-app/stats"));
  assert.ok(HTML.includes("/api/pubg-app/kkanbu/me"));
  assert.equal(HTML.includes("/api/pubg-app/community/report"), false, "신고는 /posts/:id/report 로 이전");
  assert.ok(HTML.includes("ClipboardItem"), "이미지 클립보드 복사");
  assert.equal(/<img[^>]+src="https?:/i.test(HTML), false, "외부 이미지 에셋 0");
});

test("Phase 3 DDL — 5+1 테이블 · RLS · 권한 회수 · 3명 자동 숨김 · 기본 비공개 · 3곳 동기", () => {
  const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261203_0117_pubg_app_phase3_live.sql"), "utf8");
  const admin = fs.readFileSync(path.join(ROOT, "supabase_admin_panel.sql"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  for (const table of Object.values(TABLES)) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(`), table);
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`), `${table} RLS`);
    assert.ok(admin.includes(`public.${table}`), `supabase_admin_panel.sql 미러 ${table}`);
    assert.ok(server.includes(`  ${table}: [`), `REQUIRED_SCHEMA ${table}`);
  }
  assert.match(sql, /FROM anon, authenticated;/);
  assert.equal(/CREATE POLICY/i.test(sql), false, "anon/authenticated 정책 0개 = 전면 거부");
  assert.match(sql, /is_public\s+boolean NOT NULL DEFAULT false/);
  assert.match(sql, /IF v_reporters >= 3 THEN/);
  assert.match(sql, /UNIQUE \(target_type, target_id, reporter_hash\)/);
  assert.equal(/pubg_ign|discord_id|ign\b/.test(sql.replace(/--.*$/gm, "")), false, "인게임 · 디스코드 아이디 칸 없음");
  for (const fn of Object.values(RPCS)) assert.match(sql, new RegExp(`FUNCTION public\\.${fn}\\(`), fn);
  assert.match(sql, /NOTIFY pgrst, 'reload schema';/);
  assert.equal(/\bDROP TABLE\b|\bALTER TABLE [^\n]+ (DROP|ALTER COLUMN)/i.test(sql), false, "더하기만 하는 DDL");
});
