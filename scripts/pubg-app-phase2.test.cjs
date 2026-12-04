"use strict";
// Item #61 Phase 2 — 34문항 · 4대 맵 필터 · 오답노트 · 매너 태그 궁합 · 서바이버 교과서 3장 · 커뮤니티 저장소
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BANK = require("../pubg-app-bank.js");
const { isInSync } = require("./sync-pubg-app-bank.cjs");
const {
  assertNoForbiddenKeys,
  guarded,
  BRIEFING_SEED_QUESTIONS,
  KKANBU_SEEDS,
  computeBgtiCompatibility,
  computeKkanbuMatch,
  filterKkanbuList,
  EBOOK_CHAPTERS,
  gradeEbookChapter,
  PLAN_POLICY,
  createCommunityStore,
  viewerHandle,
  isValidViewerKey,
} = require("../pubg-app-data.cjs");

const ROOT = path.join(__dirname, "..");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
const VIEWER_A = "viewer_a_0123456789";
const VIEWER_B = "viewer_b_0123456789";
const VIEWER_C = "viewer_c_0123456789";

test("3초 브리핑 32문항+ — 4대 맵 각 7 · 공통 전술 6 · 고유 id · 선지 4 · 정답 범위 · 서버와 같은 정본", () => {
  assert.ok(BRIEFING_SEED_QUESTIONS.length >= 32);
  assert.equal(BRIEFING_SEED_QUESTIONS, BANK.BRIEFING_QUESTIONS, "서버와 브라우저가 같은 뱅크를 쓴다");
  const ids = new Set(BRIEFING_SEED_QUESTIONS.map((q) => q.id));
  assert.equal(ids.size, BRIEFING_SEED_QUESTIONS.length);

  const byMap = {};
  for (const q of BRIEFING_SEED_QUESTIONS) byMap[q.mapKey] = (byMap[q.mapKey] || 0) + 1;
  assert.deepEqual(byMap, { erangel: 7, miramar: 7, taego: 7, rondo: 7, common: 6 });

  for (const q of BRIEFING_SEED_QUESTIONS) {
    assert.equal(q.choices.length, 4, `${q.id} 선지 4개`);
    assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3, `${q.id} 정답 범위`);
    assert.equal(q.formulaPills.length, 3, `${q.id} 3초 공식 필 3개`);
    assert.ok(BANK.CATEGORY_LABELS[q.category], `${q.id} 카테고리 라벨 존재`);
    assert.ok(q.explain.length > 20 && q.prompt.length > 10);
    assert.ok(!/레벨\s*테스트/.test(JSON.stringify(q)), "유료 레벨테스트 명칭 충돌 금지");
  }
  // 정답 위치가 한쪽으로 몰리지 않게(신규 문항 분산) + 화면에서는 선지를 섞어 보여준다
  const positions = new Set(BRIEFING_SEED_QUESTIONS.map((q) => q.correctIndex));
  assert.equal(positions.size, 4);
});

test("리서치 반영 브리핑 함정 6종 + 4대 맵 핵심 콜아웃 지명 포함", () => {
  const joined = BRIEFING_SEED_QUESTIONS.map((q) => `${q.mapTag} ${q.prompt} ${q.choices.join(" ")} ${q.explain}`).join("\n");
  const traps = {
    "앞/뒷범퍼": ["앞범퍼", "뒷범퍼"],
    "시계/방위각": ["2시", "방위"],
    "2층 창문 좌/우": ["2층", "창문", "면"],
    "노힐 투척 타이밍": ["노힐", "수류탄"],
    "능선 좌/우 꺾임": ["능선", "꺾"],
    "킬로그 인원 역산": ["킬로그", "즉사", "생존"],
  };
  for (const [trap, words] of Object.entries(traps)) {
    for (const w of words) assert.ok(joined.includes(w), `${trap} 함정 키워드 누락: ${w}`);
  }
  for (const place of ["포친키", "학교", "페카도", "로스 레오네스", "호산", "자데나", "NEOX", "Yu Lin"]) {
    assert.ok(joined.includes(place), `콜아웃 지명 누락: ${place}`);
  }
  assert.ok(BRIEFING_SEED_QUESTIONS.every((q) => q.mapKey !== "vikendi"), "4대 맵 + 공통 전술 외 맵 키 없음");
});

test("맵/카테고리 필터 — 6탭(전체·4맵·공통) 정확 분리", () => {
  assert.deepEqual(BANK.MAP_FILTERS.map((m) => m.key), ["all", "erangel", "miramar", "taego", "rondo", "common"]);
  assert.equal(BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: "all" }).length, BRIEFING_SEED_QUESTIONS.length);
  const rondo = BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: "rondo" });
  assert.equal(rondo.length, 7);
  assert.ok(rondo.every((q) => q.mapKey === "rondo"));
  const common = BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: "common" });
  assert.ok(common.some((q) => q.category === "smoke") && common.some((q) => q.category === "vehicle") && common.some((q) => q.category === "knock"),
    "공통 전술 탭 = 연막 · 차량 · 기절 대처");
  const knock = BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: "all", category: "knock" });
  assert.ok(knock.length >= 2 && knock.every((q) => q.category === "knock"));
});

test("오답노트 — 오답 누적 · 다시 맞히면 제거 · 많이 틀린 순 다시 풀기", () => {
  let st = BANK.applyWrongNote({}, "bq-16", false, 1000);
  st = BANK.applyWrongNote(st, "bq-20", false, 2000);
  st = BANK.applyWrongNote(st, "bq-16", false, 3000);
  assert.equal(st.items["bq-16"].wrongCount, 2);
  assert.equal(Object.keys(st.items).length, 2);

  const retry = BANK.buildRetryList(st, BRIEFING_SEED_QUESTIONS);
  assert.deepEqual(retry.map((q) => q.id), ["bq-16", "bq-20"], "많이 틀린 문항 먼저");

  // 노트에 없는 문항을 맞혀도 cleared 는 늘지 않는다
  st = BANK.applyWrongNote(st, "bq-01", true, 4000);
  assert.equal(st.cleared, 0);
  st = BANK.applyWrongNote(st, "bq-16", true, 5000);
  assert.equal(st.items["bq-16"], undefined);
  assert.equal(st.cleared, 1);
  assert.deepEqual(BANK.buildRetryList(st, BRIEFING_SEED_QUESTIONS).map((q) => q.id), ["bq-20"]);
  // 존재하지 않는 id 는 다시 풀기 목록에서 건너뛴다
  st = BANK.applyWrongNote(st, "bq-999", false, 6000);
  assert.deepEqual(BANK.buildRetryList(st, BRIEFING_SEED_QUESTIONS).map((q) => q.id), ["bq-20"]);
});

test("깐부 매너 태그 5종 · 궁합 % — 오더↔백업 보완 · 오더 충돌 · 마이크 필수 · 태그 없으면 BG-TI 궁합과 동일", () => {
  assert.deepEqual(BANK.MANNER_TAGS.map((t) => t.label), ["3초 브리핑 지향", "마이크 필수", "멘탈 클린", "오더 선호", "백업/연막"]);
  assert.equal(computeBgtiCompatibility("CABR", "FSIR"), 97);

  const plain = filterKkanbuList(KKANBU_SEEDS, { myBgti: "CABR" });
  for (const k of plain) assert.equal(k.compatibilityPct, computeBgtiCompatibility("CABR", k.bgtiCode), "태그 없으면 하위 호환");

  const kk06 = KKANBU_SEEDS.find((k) => k.id === "kk-06"); // 백업/연막 · 듣코
  const kk02 = KKANBU_SEEDS.find((k) => k.id === "kk-02"); // 오더 선호
  const order = computeKkanbuMatch({ bgti: "CABR", tags: ["order_pref"] }, kk06);
  assert.ok(order.reasons.includes("오더 ↔ 백업 역할 보완"));
  assert.ok(order.pct > computeBgtiCompatibility("CABR", kk06.bgtiCode));
  const clash = computeKkanbuMatch({ bgti: "CABR", tags: ["order_pref"] }, kk02);
  assert.ok(clash.reasons.includes("오더 두 명 · 콜 충돌 주의"));
  assert.ok(clash.pct < computeBgtiCompatibility("CABR", kk02.bgtiCode));
  const micNeed = computeKkanbuMatch({ bgti: "CABR", tags: ["mic_required"] }, kk06);
  assert.ok(micNeed.reasons.includes("마이크 필수 조건 불일치"));
  assert.ok(micNeed.pct >= 40 && micNeed.pct <= 99);

  // 필수 태그 · 자리비움 숨김 필터
  const req = filterKkanbuList(KKANBU_SEEDS, { requireTags: ["backup_smoke"] });
  assert.ok(req.length > 0 && req.every((k) => k.mannerTags.includes("backup_smoke")));
  const noAfk = filterKkanbuList(KKANBU_SEEDS, { hideAway: true });
  assert.ok(noAfk.every((k) => k.awayStatus !== "afk_smoke"));
  assert.ok(KKANBU_SEEDS.some((k) => k.awayStatus === "afk_smoke"), "🚬 자리비움 안전 상태 시드 유지");
  assert.ok(KKANBU_SEEDS.every((k) => Array.isArray(k.mannerTags) && k.mannerTags.length > 0));
});

test("서바이버 교과서 3장 — 제목 정본 · 체크리스트+퀴즈 완료 시에만 다음 장 해금", () => {
  assert.equal(EBOOK_CHAPTERS.length, 3);
  assert.match(EBOOK_CHAPTERS[0].title, /불리한 각.*조급한 피킹 끊기/);
  assert.match(EBOOK_CHAPTERS[1].title, /Where → State → Action/);
  assert.match(EBOOK_CHAPTERS[2].title, /노힐 즉시 투척.*킬로그 인원 역산/);
  for (const ch of EBOOK_CHAPTERS) {
    assert.ok(ch.sections.length >= 3, `${ch.id} 본문 3절 이상`);
    assert.ok(ch.checklist.length >= 3, `${ch.id} 체크리스트 3개 이상`);
    assert.ok(ch.quiz.length >= 2, `${ch.id} 중간 퀴즈 2문항 이상`);
  }

  const ch1 = EBOOK_CHAPTERS[0];
  assert.equal(BANK.unlockedChapterCount(EBOOK_CHAPTERS, {}), 1);
  const halfDone = { checked: ch1.checklist.map((c) => c.id), answers: { [ch1.quiz[0].id]: ch1.quiz[0].correctIndex } };
  assert.equal(BANK.evaluateChapterProgress(ch1, halfDone).complete, false);
  assert.equal(BANK.unlockedChapterCount(EBOOK_CHAPTERS, { [ch1.id]: halfDone }), 1);

  const wrongAnswer = { checked: ch1.checklist.map((c) => c.id), answers: Object.fromEntries(ch1.quiz.map((q) => [q.id, (q.correctIndex + 1) % q.options.length])) };
  assert.equal(BANK.evaluateChapterProgress(ch1, wrongAnswer).quizPassed, false);

  const done1 = { checked: ch1.checklist.map((c) => c.id), answers: Object.fromEntries(ch1.quiz.map((q) => [q.id, q.correctIndex])) };
  assert.equal(BANK.evaluateChapterProgress(ch1, done1).complete, true);
  assert.equal(BANK.unlockedChapterCount(EBOOK_CHAPTERS, { [ch1.id]: done1 }), 2);

  const graded = gradeEbookChapter("ch-1", done1);
  assert.equal(graded.ok, true);
  assert.equal(graded.complete, true);
  assertNoForbiddenKeys(graded);
  assert.equal(gradeEbookChapter("ch-9", done1).ok, false);
});

test("커뮤니티 저장소 — 글쓰기 · 공감 토글 · 댓글 · 마스킹 · 신고 3건 자동 숨김 · 차단 · 내 글 내리기 · 열쇠 원문 미노출", () => {
  let clock = Date.parse("2026-12-03T10:00:00Z");
  const store = createCommunityStore({ now: () => clock });
  assert.ok(isValidViewerKey(VIEWER_A));
  assert.equal(isValidViewerKey("short"), false);
  assert.match(viewerHandle(VIEWER_A), /^익명 #[0-9A-F]{4}$/);

  const initial = store.list({ viewerKey: VIEWER_A });
  assert.equal(initial.length, 3, "운영팀 예시 글 3개");
  assert.ok(initial.every((p) => p.isSample));

  assert.equal(store.createPost({ viewerKey: "bad", category: "review_q", title: "제목", body: "본문입니다" }).error, "invalid_viewer");
  assert.equal(store.createPost({ viewerKey: VIEWER_A, category: "free", title: "제목", body: "본문입니다" }).error, "invalid_category");
  assert.equal(store.createPost({ viewerKey: VIEWER_A, category: "review_q", title: "a", body: "본문입니다" }).error, "title_too_short");

  const created = store.createPost({
    viewerKey: VIEWER_A,
    category: "brief_report",
    title: "능선 꺾임 콜 제보",
    body: "연락처 010-1234-5678 / 메일 test@example.com / https://steamcommunity-gift.xyz/free 링크 / <@123456789012345678>",
  });
  assert.equal(created.ok, true);
  const post = created.post;
  assert.ok(post.body.includes("[연락처 가림]") && post.body.includes("[이메일 가림]") && post.body.includes("[링크 차단]") && post.body.includes("[멘션]"));
  assert.ok(!post.body.includes("010-1234-5678") && !post.body.includes("steamcommunity-gift"));
  assert.equal(post.mine, true);
  assert.equal(store.list({ viewerKey: VIEWER_A })[0].id, post.id, "실제 글이 예시 글보다 위");

  // 도배 방지: 15초 안에 연속 글쓰기 금지
  assert.equal(store.createPost({ viewerKey: VIEWER_A, category: "review_q", title: "두 번째", body: "본문입니다" }).error, "too_fast");
  clock += 20_000;

  // 공감 토글
  assert.deepEqual(store.toggleLike({ viewerKey: VIEWER_B, postId: post.id }), { ok: true, likedByMe: true, likeCount: 1 });
  assert.deepEqual(store.toggleLike({ viewerKey: VIEWER_B, postId: post.id }), { ok: true, likedByMe: false, likeCount: 0 });
  store.toggleLike({ viewerKey: VIEWER_B, postId: post.id });

  // 댓글
  const cm = store.addComment({ viewerKey: VIEWER_B, postId: post.id, body: "방위 숫자로 말하면 해결돼요" });
  assert.equal(cm.ok, true);
  assert.equal(cm.commentCount, 1);
  assert.equal(store.addComment({ viewerKey: VIEWER_B, postId: "nope", body: "x" }).error, "post_not_found");

  // 응답 어디에도 기기 열쇠 원문 · 금지 필드 없음
  const viewB = store.list({ viewerKey: VIEWER_B });
  const serialized = JSON.stringify(viewB);
  assert.ok(!serialized.includes(VIEWER_A) && !serialized.includes(VIEWER_B));
  assertNoForbiddenKeys(guarded({ ok: true, items: viewB }));
  const seenByB = viewB.find((p) => p.id === post.id);
  assert.equal(seenByB.likedByMe, true);
  assert.equal(seenByB.mine, false);
  assert.equal(seenByB.comments[0].mine, true);

  // 차단: B 가 A 를 차단하면 A 의 글이 B 피드에서 사라진다(A 에게는 그대로)
  assert.equal(store.block({ viewerKey: VIEWER_B, targetHandle: viewerHandle(VIEWER_B) }).error, "cannot_block_self");
  assert.equal(store.block({ viewerKey: VIEWER_B, targetHandle: "MRI 운영팀 예시" }).error, "invalid_target");
  assert.equal(store.block({ viewerKey: VIEWER_B, targetHandle: post.authorHandle }).ok, true);
  assert.equal(store.list({ viewerKey: VIEWER_B }).some((p) => p.id === post.id), false);
  assert.equal(store.list({ viewerKey: VIEWER_A }).some((p) => p.id === post.id), true);
  store.unblockAll({ viewerKey: VIEWER_B });
  assert.equal(store.list({ viewerKey: VIEWER_B }).some((p) => p.id === post.id), true);

  // 신고: 사유 검증 · 같은 사람 중복 신고는 1건 · 서로 다른 3명이면 자동 숨김
  assert.equal(store.report({ viewerKey: VIEWER_B, targetType: "post", targetId: post.id, reason: "hate" }).error, "invalid_reason");
  assert.equal(store.report({ viewerKey: VIEWER_B, targetType: "post", targetId: post.id, reason: "abuse" }).hiddenNow, false);
  assert.equal(store.report({ viewerKey: VIEWER_B, targetType: "post", targetId: post.id, reason: "spam" }).hiddenNow, false);
  assert.equal(store.report({ viewerKey: VIEWER_C, targetType: "post", targetId: post.id, reason: "scam" }).hiddenNow, false);
  assert.equal(store.report({ viewerKey: "viewer_d_0123456789", targetType: "post", targetId: post.id, reason: "privacy" }).hiddenNow, true);
  assert.equal(store.list({ viewerKey: VIEWER_A }).some((p) => p.id === post.id), false);

  // 내 글 내리기(소프트) — 남의 글은 못 내린다
  clock += 20_000;
  const mine = store.createPost({ viewerKey: VIEWER_C, category: "kkanbu_review", title: "깐부 후기", body: "연막 타이밍 잘 맞춰 줬어요" }).post;
  assert.equal(store.removeOwnPost({ viewerKey: VIEWER_A, postId: mine.id }).error, "post_not_found");
  assert.equal(store.removeOwnPost({ viewerKey: VIEWER_C, postId: mine.id }).ok, true);
  assert.equal(store.list({ viewerKey: VIEWER_C }).some((p) => p.id === mine.id), false);

  // 말머리 필터
  assert.ok(store.list({ category: "review_q" }).every((p) => p.category === "review_q"));
});

test("커뮤니티 파일 영속화 — 재시작해도 글·댓글·공감 유지", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pubg-community-"));
  const file = path.join(dir, "community.json");
  const s1 = createCommunityStore({ filePath: file });
  const p = s1.createPost({ viewerKey: VIEWER_A, category: "review_q", title: "영속 테스트", body: "재시작 후에도 남아야 함" }).post;
  s1.toggleLike({ viewerKey: VIEWER_B, postId: p.id });
  s1.addComment({ viewerKey: VIEWER_B, postId: p.id, body: "남아 있나요" });
  assert.ok(fs.existsSync(file));

  const s2 = createCommunityStore({ filePath: file });
  const again = s2.list({ viewerKey: VIEWER_B }).find((x) => x.id === p.id);
  assert.ok(again);
  assert.equal(again.likeCount, 1);
  assert.equal(again.commentCount, 1);
  assert.equal(again.likedByMe, true);
});

test("무료/Pro 정책 정본 — 커뮤니티 글쓰기·공감·댓글 100% 무료 · 아이디 기본 비공개 무료 보호", () => {
  const p = guarded(PLAN_POLICY);
  assert.equal(p.limits.communityUnlimitedFree, true);
  assert.equal(p.limits.communityWriteFree, true);
  assert.equal(p.limits.communityCommentFree, true);
  assert.equal(p.limits.communityLikeFree, true);
  assert.equal(p.limits.ignPrivateByDefaultFree, true);
  assert.equal(p.billingSdkConnected, false);
  assert.ok(p.tiers[0].highlights.some((h) => h.text.includes("글쓰기·공감·댓글 100% 무료")));
});

test("pubg-app.html Phase 2 — 인라인 뱅크 정본 일치 · 5탭 · 오답노트 · 맵 필터 · 매너 태그 · 커뮤니티 신고/차단 · SVG 프리셋 완비 · 안전선", () => {
  // 브라우저 사본은 페이지 안 인라인 블록 — 정본(pubg-app-bank.js)과 한 글자도 다르면 실패
  assert.ok(isInSync(HTML, fs.readFileSync(path.join(ROOT, "pubg-app-bank.js"), "utf8")), "node scripts/sync-pubg-app-bank.cjs 실행 필요");
  for (const id of ["map-filter-row", "mode-retry-btn", "quiz-wrong-btn", "q-cat-tag", "my-manner-row", "filter-away-btn",
    "panel-community", "cm-form", "cm-agree", "cm-report-modal", "cm-block-btn", "ebook-chapters"]) {
    assert.ok(HTML.includes(`id="${id}"`), `요소 누락: #${id}`);
  }
  assert.ok(HTML.includes('data-tab="community"'));
  assert.ok(!HTML.includes("const BRIEFING_QUESTIONS = ["), "문항 사본을 HTML 에 두지 않는다(뱅크 단일 정본)");
  // 뱅크가 쓰는 모든 SVG 프리셋이 HTML 렌더러에 있다
  const presets = new Set([...BRIEFING_SEED_QUESTIONS.map((q) => q.svgPreset), ...EBOOK_CHAPTERS.map((c) => c.svgPreset)]);
  for (const p of presets) assert.ok(HTML.includes(`      ${p}: \``), `SVG 프리셋 누락: ${p}`);
  assert.ok(HTML.includes("커뮤니티 글쓰기 · 공감 · 댓글 100% 무료"));
  assert.ok(HTML.includes("아이디 기본 비공개"));
  assert.ok(HTML.includes("자리비움"));
  // 예외는 홈 1:1 코칭 카드의 유료 상품(/apply.html) 연결 문구 한 곳뿐(Item #61 Phase 6 · 페이월 밖)
  assert.ok(!/레벨\s*테스트/.test(HTML.split("직접 1:1 교정받고 싶다면? 이무리 원장 레벨테스트 보기").join("")));
  assert.ok(!/SendInput|robotjs|keybd_event|nut-js|autoHotkey/i.test(HTML));

  const bankSrc = fs.readFileSync(path.join(ROOT, "pubg-app-bank.js"), "utf8");
  assert.ok(!/레벨\s*테스트/.test(bankSrc));
  const siteFiles = fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8").split(/\r?\n/).map((l) => l.trim());
  assert.ok(!siteFiles.includes("pubg-app-bank.js"), "정적 사이트 허용 목록에는 .js 를 올리지 않는다(인라인 사본 사용)");
});
