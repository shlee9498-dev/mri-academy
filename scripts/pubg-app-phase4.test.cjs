"use strict";
// /pubg-app Phase 4 — 실전 30초 복기 · 약점 진단 · 스파크라인 · 데일리 3분 루틴(스트릭 · 6종 배지 · 주간 목표)
//   · 계정·데이터 삭제(메모리 · Supabase) · 오프라인 서비스워커 · iOS 안전 영역 · 스토어 심사 필수 요소 · 보안(XSS · ReDoS · 입력 검증)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const RET = require("../pubg-app-retention.js");
const VIS = require("../pubg-app-visuals.js");
const BANK = require("../pubg-app-bank.js");
const { assertNoForbiddenKeys, createCommunityStore } = require("../pubg-app-data.cjs");
const { createSupabaseRest, createPubgAppLiveStore, hashViewer } = require("../pubg-app-live.cjs");
const { isInSync, TARGETS } = require("./sync-pubg-app-bank.cjs");

const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
const SW = fs.readFileSync(path.join(ROOT, "sw-pubg-app.js"), "utf8");
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8"));
const Q = BANK.BRIEFING_QUESTIONS;
const VK = "vphase4viewer0001";
const quiet = { warn() {} };
// 2026-12-03 12:00 KST
const NOON = Date.parse("2026-12-03T03:00:00Z");
const DAY = 86400000;

// ── 1) 30초 복기 입력 검증 · 요약 ────────────────────────────────────────────
test("복기 입력 검증 — 4맵 · 5원인 · 숫자 범위 · 메모 정리(꺾쇠 전각 · 제어문자 제거 · 120자)", () => {
  assert.deepEqual(RET.REVIEW_MAP_KEYS, ["erangel", "miramar", "taego", "rondo"]);
  assert.deepEqual(RET.DEATH_CAUSE_KEYS, ["position", "fight", "ops", "intel", "circle"]);
  const ok = RET.normalizeReviewInput({ mapKey: "에란겔", cause: "intel", kills: "3", damage: 412.9, rank: 6, note: "<img src=x onerror=alert(1)>\u0000\u2028 다음엔 선연막" });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.mapKey, "erangel", "한글 맵 이름도 받는다");
  assert.equal(ok.value.damage, 412);
  assert.equal(ok.value.note.includes("<"), false);
  assert.equal(/[\u0000-\u001F\u2028]/.test(ok.value.note), false);
  assert.equal(ok.value.source, "manual");
  assert.equal(RET.normalizeReviewInput({ mapKey: "Baltic_Main", cause: "fight", kills: 0, damage: 0, rank: 1 }).value.mapKey, "erangel");
  assert.equal(RET.normalizeReviewInput({ mapKey: "vikendi", cause: "fight", kills: 1, damage: 1, rank: 1 }).error, "invalid_map");
  assert.equal(RET.normalizeReviewInput({ mapKey: "erangel", cause: "__proto__", kills: 1, damage: 1, rank: 1 }).error, "invalid_cause");
  assert.equal(RET.normalizeReviewInput({ mapKey: "erangel", cause: "ops", kills: "x", damage: 1, rank: 1 }).error, "invalid_number");
  assert.equal(RET.normalizeReviewInput({ mapKey: "erangel", cause: "ops", kills: 1, damage: 1, rank: NaN }).error, "invalid_number");
  const clamp = RET.normalizeReviewInput({ mapKey: "rondo", cause: "circle", kills: 999, damage: -5, rank: 0, note: "가".repeat(500), source: "api" }).value;
  assert.deepEqual([clamp.kills, clamp.damage, clamp.rank, clamp.note.length, clamp.source], [40, 0, 1, 120, "api"]);
  assert.equal(RET.normalizeReviewInput(null).ok, false);
});

test("실전 점수 · 30초 핵심 요약 3줄 · 추천 3초 브리핑 3문항(맵 + 원인 카테고리 우선 · 결정적)", () => {
  assert.equal(RET.reviewScore({ rank: 1, kills: 10, damage: 1000 }), 100);
  assert.equal(RET.reviewScore({ rank: 100, kills: 0, damage: 0 }), 0);
  assert.equal(RET.reviewScore({ rank: 25, kills: 0, damage: 0 }), 0);
  const v = RET.normalizeReviewInput({ mapKey: "miramar", cause: "position", kills: 1, damage: 480, rank: 9 }).value;
  const s = RET.buildReviewSummary(v, Q);
  assert.equal(s.keyLines.length, 3);
  assert.match(s.keyLines[0], /미라마 #9 · 1킬 · 480딜/);
  assert.match(s.keyLines[2], /마무리/, "딜 많고 킬 적으면 마무리 코칭");
  assert.equal(s.causeLabel, "포지션");
  assert.equal(s.recommendedIds.length, 3);
  assert.equal(new Set(s.recommendedIds).size, 3);
  const cats = RET.DEATH_CAUSES.find((c) => c.key === "position").categories;
  const first = Q.find((q) => q.id === s.recommendedIds[0]);
  assert.equal(first.mapKey, "miramar");
  assert.ok(cats.includes(first.category));
  assert.deepEqual(RET.buildReviewSummary(v, Q).recommendedIds, s.recommendedIds, "같은 입력 → 같은 추천");
  // 모든 맵 × 원인 조합이 3문항을 채운다
  for (const m of RET.REVIEW_MAP_KEYS) for (const c of RET.DEATH_CAUSE_KEYS) {
    assert.equal(RET.pickRecommendedQuestions(Q, m, c, 3).length, 3, `${m}/${c}`);
  }
  assertNoForbiddenKeys(s);
});

test("약점 진단 리포트 — 최근 10판 · 예전 기록 형식 호환 · 패인 최다 · 추이 상승/주춤", () => {
  const hist = [];
  for (let i = 0; i < 12; i++) hist.unshift({ mapKey: i % 2 ? "taego" : "erangel", cause: i < 8 ? "intel" : "fight", kills: i, damage: i * 80, rank: Math.max(1, 20 - i) });
  hist.push({ map: "미라마", rank: 2, kills: 4, dmg: 1048 }); // Phase 2 예전 형식
  const rep = RET.weaknessReport(hist, 10);
  assert.equal(rep.games, 10);
  assert.equal(rep.scores.length, 10);
  assert.ok(rep.trendDelta > 3, "최근일수록 점수가 높다");
  assert.match(rep.trendLabel, /상승/);
  assert.equal(rep.topCause.key, "intel");
  assert.equal(rep.byMap.find((b) => b.mapKey === "miramar").games, 0, "10판 밖의 예전 기록은 빠진다");
  assert.equal(RET.weaknessReport([], 10).trendLabel, "4판 이상 기록하면 추이가 보여요");
  const old = RET.weaknessReport([{ map: "미라마", rank: 2, kills: 4, dmg: 1048 }]);
  assert.equal(old.byMap.find((b) => b.mapKey === "miramar").games, 1);
});

// ── 2) 순수 SVG 스파크라인 · 공유카드 ─────────────────────────────────────────
test("스파크라인 — 외부 라이브러리 0개 순수 SVG · 숫자만 그림 · 라벨 XML 이스케이프 · 최근 10개", () => {
  const svg = RET.sparklineSvg([5, "<script>", 50, 120, -3, 70, 1, 2, 3, 4, 5, 6], { label: "<img src=x onerror=alert(1)>" });
  assert.match(svg, /^<svg class="spark-svg"/);
  assert.match(svg, /data-points="10"/);
  assert.equal(svg.includes("<img"), false);
  assert.equal(svg.includes("<script"), false);
  assert.ok(svg.includes("&lt;img"));
  // 태그는 그리기용 7종뿐 · 링크 · 이벤트 속성 · 외부 이미지 없음(라벨 글자는 이스케이프된 텍스트로만 남는다)
  const tags = [...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(tags)].sort(), ["circle", "line", "path", "rect", "svg", "text", "title"]);
  const noLabel = svg.replace(/aria-label="[^"]*"/, "").replace(/<title>[^<]*<\/title>/, "");
  assert.equal(/\s(href|xlink:href|on[a-z]+)\s*=/i.test(noLabel), false);
  assert.equal((svg.match(/<circle/g) || []).length, 10);
  const empty = RET.sparklineSvg([]);
  assert.match(empty, /복기를 저장하면 추이가 그려져요/);
  assert.match(RET.sparklineSvg([42]), /42점/);
});

test("복기 공유카드 — 1080×1080 명세 · drawShareCard 와 같은 ops 형식 · 파일명 안전", () => {
  const v = RET.normalizeReviewInput({ mapKey: "taego", cause: "circle", kills: 2, damage: 300, rank: 4 }).value;
  const spec = RET.buildReviewCardSpec(RET.buildReviewSummary(v, Q));
  assert.deepEqual([spec.width, spec.height], [1080, 1080]);
  assert.match(spec.fileName, /^mri-pubg-review-taego-\d{1,3}\.png$/);
  assert.ok(spec.ops.some((o) => o.watermark && o.text === "mriacademy.gg/pubg-app"));
  for (const op of spec.ops) assert.ok(["rect", "pill", "text"].includes(op.type));
  const log = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...a) => log.push(k)),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  VIS.drawShareCard(ctx, spec);
  assert.ok(log.filter((k) => k === "fillText").length >= 8);
  const evil = RET.buildReviewCardSpec({ mapKey: "../../etc", score: 999, keyLines: ["a"] });
  assert.match(evil.fileName, /^mri-pubg-review-map-100\.png$/);
  assert.deepEqual(RET.wrapText("가 ".repeat(40), 30, 2).length, 2);
});

test("PUBG 최근 전적 → 복기 입력 정리 — 4대 맵만 지원 · 범위 고정 · 날짜 형식 검증", () => {
  const m = RET.matchToReviewInput({ mapName: "Neon_Main", kills: 5, damageDealt: 612.7, winPlace: 3, gameMode: "squad-fpp", createdAt: "2026-12-03T10:11:12Z" });
  assert.deepEqual([m.mapKey, m.mapSupported, m.kills, m.damage, m.rank, m.source], ["rondo", true, 5, 613, 3, "api"]);
  assert.equal(m.playedAt, "2026-12-03T10:11:12Z");
  const odd = RET.matchToReviewInput({ mapName: "Savage_Main", kills: -1, damageDealt: 1e9, winPlace: 0, createdAt: "<b>" });
  assert.deepEqual([odd.mapKey, odd.mapSupported, odd.kills, odd.damage, odd.rank, odd.playedAt], [null, false, 0, 5000, 1, null]);
});

// ── 3) 리텐션 — 스트릭 · 루틴 · 배지 · 주간 목표 ──────────────────────────────
test("출석 스트릭 — KST 날짜 경계 · 오늘 미활동이어도 어제까지면 유지 · 하루 빠지면 끊김 · 최고 기록 보존", () => {
  assert.equal(RET.dayKey(Date.parse("2026-12-02T15:30:00Z")), "2026-12-03", "UTC 15:30 = KST 다음날 00:30");
  assert.equal(RET.weekKey("2026-12-03"), "2026-11-30", "목요일 → 그 주 월요일");
  assert.equal(RET.weekKey("2026-11-30"), "2026-11-30");
  assert.equal(RET.weekKey("2026-12-06"), "2026-11-30", "일요일은 같은 주");
  let s = RET.emptyRetention();
  for (let d = 4; d >= 1; d--) s = RET.recordActivity(s, "briefing_q", NOON - d * DAY);
  const st = RET.computeStreak(s, NOON);
  assert.deepEqual([st.current, st.activeToday], [4, false], "오늘 안 했어도 어제까지 4일");
  s = RET.recordActivity(s, "review", NOON);
  assert.equal(RET.computeStreak(s, NOON).current, 5);
  assert.equal(RET.computeStreak(s, NOON + 2 * DAY).current, 0, "하루 건너뛰면 0");
  assert.equal(RET.computeStreak(s, NOON + 2 * DAY).best, 5);
  assert.equal(RET.recordActivity(s, "hack", NOON).days["2026-12-03"].hack, undefined, "모르는 활동은 무시");
});

test("데일리 3분 루틴 · 주간 목표 — 브리핑 5문항 · 복기 1판 · 교과서/매너 1회", () => {
  let s = RET.emptyRetention();
  let r = RET.dailyRoutine(s, NOON);
  assert.deepEqual([r.doneCount, r.pct, r.complete], [0, 0, false]);
  for (let i = 0; i < 5; i++) s = RET.recordActivity(s, "briefing_q", NOON);
  s = RET.recordActivity(s, "review", NOON);
  r = RET.dailyRoutine(s, NOON);
  assert.deepEqual([r.doneCount, r.complete], [2, false]);
  s = RET.recordActivity(s, "manner", NOON);
  r = RET.dailyRoutine(s, NOON);
  assert.deepEqual([r.doneCount, r.pct, r.complete], [3, 100, true]);
  const w = RET.weeklyGoal(s, NOON);
  assert.equal(w.weekKey, "2026-11-30");
  assert.deepEqual(w.goals.map((g) => [g.key, g.have]), [["active_days", 1], ["briefing_sets", 0], ["reviews", 1]]);
  // 지난주 기록은 이번 주 목표에 들어가지 않는다
  const last = RET.recordActivity(RET.emptyRetention(), "review", NOON - 7 * DAY);
  assert.equal(RET.weeklyGoal(last, NOON).goals.find((g) => g.key === "reviews").have, 0);
});

test("6종 실력 배지 — 7일 스트릭 · 4맵 정복(서버 통계 동기화) · 오답 제로 · 깐부 매너 · 복기 7일 · 100문항", () => {
  assert.deepEqual(RET.BADGES.map((b) => b.key), ["streak7", "map4", "zero", "manner", "review7", "brief100"]);
  let s = RET.emptyRetention();
  for (let d = 6; d >= 0; d--) {
    s = RET.recordActivity(s, "review", NOON - d * DAY);
    s = RET.recordActivity(s, "manner", NOON - d * DAY);
  }
  s = RET.recordActivity(s, "briefing_set", NOON, { mapKey: "erangel", correct: 5, total: 5 });
  s = RET.recordActivity(s, "briefing_set", NOON, { mapKey: "miramar", correct: 4, total: 5 });
  s = RET.recordActivity(s, "briefing_set", NOON, { mapKey: "taego", correct: 3, total: 5 });
  let b = Object.fromEntries(RET.evaluateBadges(s, NOON, { totalSolved: 40 }).map((x) => [x.key, x]));
  assert.equal(b.streak7.earned, true);
  assert.equal(b.review7.earned, true);
  assert.equal(b.manner.earned, true);
  assert.deepEqual([b.map4.have, b.map4.earned], [2, false], "태이고 60% 는 정복 아님");
  assert.deepEqual([b.zero.have, b.brief100.have], [1, 40]);
  // 서버 통계(/api/pubg-app/stats mine)가 있으면 태이고 · 론도 정확도로 채운다 · 누적 문항은 더 큰 쪽
  const mine = { attempts: 130, byMap: { taego: { attempts: 6, accuracyPct: 83 }, rondo: { attempts: 9, accuracyPct: 89 }, common: { attempts: 5, accuracyPct: 100 } } };
  b = Object.fromEntries(RET.evaluateBadges(s, NOON, { totalSolved: 40, serverStats: mine }).map((x) => [x.key, x]));
  assert.deepEqual([b.map4.have, b.map4.earned, b.brief100.earned], [4, true, true]);
  // 오답노트를 비우면 오답 제로 배지
  s = RET.recordActivity(s, "briefing_set", NOON, { mapKey: "", correct: 2, total: 3, wrongNoteCleared: true });
  assert.equal(RET.evaluateBadges(s, NOON, {}).find((x) => x.key === "zero").earned, true);
  const snap = RET.retentionSnapshot(s, NOON, { serverStats: mine });
  assert.ok(snap.earnedCount >= 5);
  assertNoForbiddenKeys(snap);
});

test("리텐션 상태 정규화 — 조작된 localStorage 값(이상한 날짜 · 거대한 수 · 프로토타입 키)을 걸러 낸다", () => {
  const s = RET.normalizeRetention({
    days: { "2026-12-03": { briefing_q: 1e12, review: -4, evil: 9 }, "not-a-day": { review: 1 }, "__proto__": { review: 1 }, "2026-13-45": { review: 1 } },
    mapsCleared: { erangel: true, vikendi: true, miramar: "yes" },
    perfectSets: "1e99",
    bestStreak: -10,
  });
  assert.deepEqual(Object.keys(s.days), ["2026-12-03"]);
  assert.deepEqual(s.days["2026-12-03"], { briefing_q: 500 });
  assert.deepEqual(s.mapsCleared, { erangel: true });
  assert.equal(s.perfectSets, 100000);
  assert.equal(s.bestStreak, 0);
  assert.equal(Object.getPrototypeOf(s.days), Object.prototype);
  assert.deepEqual(RET.normalizeRetention("garbage"), RET.emptyRetention());
  // 120일만 남긴다
  let big = RET.emptyRetention();
  for (let d = 0; d < 150; d++) big = RET.recordActivity(big, "briefing_q", NOON - d * DAY);
  assert.equal(Object.keys(big.days).length, 120);
});

// ── 4) ReDoS · 입력 길이 방어 ──────────────────────────────────────────────────
test("ReDoS 점검 — 악성 긴 입력에도 정리 · 검증 함수가 즉시 끝난다", () => {
  const evil = "a".repeat(200000) + "!";
  const t0 = process.hrtime.bigint();
  RET.cleanLine(evil + "<".repeat(50000) + " ".repeat(50000), 120);
  RET.normalizeReviewInput({ mapKey: evil, cause: evil, kills: evil, damage: evil, rank: evil, note: evil });
  RET.matchToReviewInput({ mapName: evil, createdAt: "2026-12-03T" + "0".repeat(100000) + "Z" });
  /^[A-Za-z0-9_-]{2,24}$/.test("_".repeat(100000) + "!");
  RET.wrapText(" ".repeat(100000) + "가".repeat(1000), 30, 2);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, `${ms}ms`);
});

// ── 5) 계정·데이터 삭제 ─────────────────────────────────────────────────────
test("데이터 삭제(메모리) — 내 글 · 댓글 · 공감 · 신고 · 차단 · 깐부 프로필 · 퀴즈 통계 삭제 · 남의 글 숨김은 유지", async () => {
  let t = Date.parse("2026-12-03T10:00:00Z");
  const community = createCommunityStore({ now: () => t });
  const live = createPubgAppLiveStore({ rest: null, community, now: () => t, logger: quiet });
  const OTHER = "vphase4other0001";
  const mine = await live.createPost({ viewerKey: VK, category: "review_q", title: "내 글", body: "지워질 글입니다" });
  t += 60_000;
  const theirs = await live.createPost({ viewerKey: OTHER, category: "review_q", title: "남의 글", body: "남아 있을 글입니다" });
  await live.addComment({ viewerKey: VK, postId: theirs.post.id, body: "내 댓글" });
  await live.toggleLike({ viewerKey: VK, postId: theirs.post.id });
  // 남의 글을 3명이 신고해 숨김 — 내가 그중 한 명
  for (const k of [VK, "vphase4rep00002", "vphase4rep00003"]) await live.report({ viewerKey: k, targetType: "post", targetId: theirs.post.id, reason: "spam" });
  community.block({ viewerKey: VK, targetHandle: community.viewerHandle(OTHER) });
  await live.saveKkanbuProfile({ viewerKey: VK, isPublic: true, bgtiCode: "CABR", conceptTierLevel: 3, mannerTags: [], intro: "안녕하세요" });
  await live.recordQuizAttempt({ viewerKey: VK, questionId: Q[0].id, choiceIndex: Q[0].correctIndex, elapsedMs: 900 });

  const out = await live.eraseViewerData({ viewerKey: VK });
  assert.equal(out.ok, true);
  assert.equal(out.storage, "memory");
  assert.deepEqual(out.erased, { posts: 1, comments: 1, likes: 1, reports: 1, blocks: 1, profile: 1, stats: 1 });
  assert.equal((await live.getPost({ viewerKey: VK, postId: mine.post.id })).ok, false);
  assert.equal((await live.getPost({ viewerKey: OTHER, postId: theirs.post.id })).ok, false, "신고로 숨긴 남의 글은 계속 숨김");
  assert.equal((await live.getKkanbuProfile({ viewerKey: VK })).profile, null);
  assert.equal((await live.getStats({ viewerKey: VK })).mine.attempts, 0);
  assert.equal((await live.eraseViewerData({ viewerKey: "bad" })).error, "invalid_viewer");
  assertNoForbiddenKeys(out);
});

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), method: init.method });
    const out = await handler(String(url), init);
    if (out && out.status && out.status >= 400) return { ok: false, status: out.status, text: async () => "{}" };
    return { ok: true, status: 200, text: async () => JSON.stringify(out == null ? [] : out) };
  };
  fn.calls = calls;
  return fn;
}

test("데이터 삭제(Supabase) — 6개 테이블 DELETE · 필터는 내 해시 eq 만 · 실패하면 성공으로 속이지 않음", async () => {
  let fail = false;
  const f = fakeFetch((url, init) => {
    if (fail) return { status: 500 };
    if (init.method === "DELETE") return [{ id: 1 }];
    return [];
  });
  const rest = createSupabaseRest({ url: "https://abc.supabase.co", serviceKey: "svc", fetchImpl: f });
  // 필터 없는 삭제는 클라이언트가 거절한다(테이블 통째 삭제 차단)
  assert.throws(() => rest.remove("pubg_app_posts", []), /needs_filter/);
  assert.throws(() => rest.remove("pubg_app_posts", [["select", "*"]]), /needs_filter/);
  assert.throws(() => rest.remove("students", [["id", "eq.1"]]), /not_allowed/);
  const live = createPubgAppLiveStore({ rest, logger: quiet });
  const out = await live.eraseViewerData({ viewerKey: VK });
  assert.equal(out.ok, true);
  assert.equal(out.storage, "supabase");
  const dels = f.calls.filter((c) => c.method === "DELETE");
  assert.equal(dels.length, 6);
  const h = hashViewer(VK);
  for (const c of dels) {
    assert.match(c.url, /^https:\/\/abc\.supabase\.co\/rest\/v1\/pubg_app_[a-z_]+\?/);
    assert.ok(c.url.endsWith(`=eq.${h}`), c.url);
    assert.equal(c.url.includes(VK), false, "기기 열쇠 원문은 보내지 않는다");
  }
  assert.deepEqual(
    dels.map((c) => new URL(c.url).pathname.split("/").pop()).sort(),
    ["pubg_app_comments", "pubg_app_kkanbu_profiles", "pubg_app_post_likes", "pubg_app_posts", "pubg_app_quiz_stats", "pubg_app_reports"],
  );
  fail = true;
  const bad = await live.eraseViewerData({ viewerKey: VK });
  assert.deepEqual([bad.ok, bad.error], [false, "erase_retry"]);
});

// ── 6) 화면 · PWA · 스토어 심사 요소 ─────────────────────────────────────────
test("HTML 인라인 사본 3종 일치 · 정본 동기화 대상에 retention 포함", () => {
  assert.ok(TARGETS.some((t) => t.file === "pubg-app-retention.js"));
  for (const t of TARGETS) {
    assert.ok(isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), t.file);
  }
});

test("iOS 노치 · 홈 인디케이터 대응 — viewport-fit=cover · safe-area 상/하/좌/우 · iOS 입력 확대 방지", () => {
  assert.match(HTML, /viewport-fit=cover/);
  for (const side of ["top", "bottom", "left", "right"]) assert.ok(HTML.includes(`env(safe-area-inset-${side}`), side);
  assert.match(HTML, /\.toast \{ bottom: calc\(82px \+ env\(safe-area-inset-bottom/);
  assert.match(HTML, /@supports \(-webkit-touch-callout: none\)/);
  assert.match(HTML, /apple-mobile-web-app-title/);
});

test("스토어 심사 — 개인정보처리방침 · 이용약관 · UGC 신고/차단 정책 · 계정·데이터 삭제가 앱 안에서 바로 열린다", () => {
  assert.match(HTML, /id="open-settings-btn"/);
  assert.match(HTML, /id="settings-modal"/);
  assert.match(HTML, /href="\/privacy\.html"/);
  assert.match(HTML, /href="\/terms\.html"/);
  assert.match(HTML, /id="set-ugc"[\s\S]*신고[\s\S]*차단/);
  assert.match(HTML, /data-open-settings="set-ugc"/, "푸터에서 UGC 정책 원클릭");
  assert.match(HTML, /data-open-settings="set-erase"/, "푸터에서 데이터 초기화 원클릭");
  assert.match(HTML, /id="erase-all-btn"[^>]*disabled/, "확인 체크 전에는 삭제 버튼이 잠겨 있다");
  assert.match(HTML, /\/api\/pubg-app\/data\/delete/);
  assert.match(HTML, /confirm: "DELETE"/);
  assert.match(HTML, /k\.startsWith\("mri_pubg_app_"\)/, "이 기기 기록 전부 삭제");
  // 신고 · 차단 UI 는 Phase 2/3 그대로 유지
  assert.match(HTML, /id="cm-report-modal"/);
  assert.match(HTML, /id="report-modal"/);
});

test("PWA 매니페스트 — 바로가기(30초 복기 · 3분 루틴) · 아이콘 · 관련 앱 우선 아님", () => {
  assert.equal(MANIFEST.id, "/pubg-app");
  assert.equal(MANIFEST.start_url, "/pubg-app");
  assert.equal(MANIFEST.display, "standalone");
  assert.equal(MANIFEST.prefer_related_applications, false);
  assert.ok(MANIFEST.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512"));
  assert.deepEqual(MANIFEST.shortcuts.map((s) => s.url), ["/pubg-app#review", "/pubg-app#briefing"]);
  for (const s of MANIFEST.shortcuts) assert.ok(fs.existsSync(path.join(ROOT, s.icons[0].src)));
});

test("오프라인 서비스워커 — /api 와 다른 출처는 절대 가로채지 않음 · GET 만 · 정적 셸만 캐시 · 옛 캐시 정리", () => {
  assert.match(SW, /if \(req\.method !== "GET"\) return;/);
  assert.match(SW, /if \(url\.origin !== self\.location\.origin\) return;/);
  assert.match(SW, /if \(url\.pathname\.startsWith\("\/api\/"\)\) return;/);
  assert.match(SW, /response\.status !== 200 \|\| response\.type !== "basic"/);
  assert.match(SW, /k\.startsWith\(SHELL_PREFIX\) && k !== SHELL_CACHE/);
  const assets = SW.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/)[1];
  assert.equal(/api|\.json|community|stats/i.test(assets), false, "셸 목록에 데이터 경로 없음");
  assert.match(HTML, /navigator\.serviceWorker\.register\("\/sw-pubg-app\.js", \{ scope: "\/pubg-app" \}\)/);
  // 정적 사이트에도 올라간다 · 헤더는 캐시 금지
  assert.ok(fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8").split(/\r?\n/).includes("sw-pubg-app.js"));
  assert.match(fs.readFileSync(path.join(ROOT, "_headers"), "utf8"), /\/sw-pubg-app\.js\r?\n  Content-Type: application\/javascript\r?\n  Cache-Control: no-cache/);
});

test("화면 XSS 점검 — innerHTML 에는 정적 문자열 · 숫자 · 이스케이프된 값 · 정본 SVG 생성기 결과만 들어간다", () => {
  // Item #61 Phase 6 성장 엔진 블록은 pubg-app-growth.test.cjs 가 더 엄격한 규칙(모든 보간 escG · 허용 목록)으로 따로 본다
  const mainAll = HTML.slice(HTML.lastIndexOf("<script>"));
  const g6a = mainAll.indexOf("  // ── Item #61 Phase 6: Cal AI식");
  const g6b = mainAll.indexOf("  // ── /Item #61 Phase 6 성장 엔진 끝 ──");
  assert.ok(g6a > 0 && g6b > g6a, "Phase 6 성장 블록 경계");
  const main = mainAll.slice(0, g6a) + mainAll.slice(g6b);
  const SAFE_INTERP = /^(displayIdx \+ 1|i \+ 1|streakState\.(current|best)|acc|row\.pct)$/;
  const lines = main.split(/\r?\n/).filter((l) => /\.innerHTML\s*=/.test(l));
  assert.ok(lines.length >= 10);
  for (const l of lines) {
    const rhs = l.slice(l.indexOf("innerHTML") + 9).replace(/^\s*=\s*/, "").trim();
    if (rhs === "`") continue; // 여러 줄 템플릿은 아래에서 따로 본다
    const ok = rhs === '"";'
      || /^(VIS|RET)\.[a-zA-Z]+\(/.test(rhs)
      || /^renderTacticalSvg\(/.test(rhs)
      || (rhs.startsWith("`") && [...rhs.matchAll(/\$\{([^}]*)\}/g)].every((m) => SAFE_INTERP.test(m[1].trim())));
    assert.ok(ok, `검토 안 된 innerHTML: ${l.trim()}`);
  }
  // 깐부 카드(여러 줄 템플릿) — 서버 공개 프로필 값은 전부 esc() 로 감싼다
  const start = main.indexOf("card.innerHTML = `");
  const block = main.slice(start, main.indexOf("`;", start));
  const raw = [...block.matchAll(/(.{0,4})\bk\.(handle|tierLabel|bgti|style|time|ign|voice|id|intro)\b/g)];
  assert.ok(raw.length >= 8);
  for (const m of raw) assert.ok(m[1].endsWith("esc("), `이스케이프 없는 값: ${m[0]}`);
  assert.match(main, /card\.querySelector\("\[data-intro\]"\)\.textContent = k\.intro;/);
  assert.match(main, /RET\.sparklineSvg\(rep\.scores/);
  assert.equal(/\beval\(|new Function\(|document\.write\(|insertAdjacentHTML|outerHTML\s*=/.test(main), false);
});

