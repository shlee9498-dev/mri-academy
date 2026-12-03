"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그 성장 · 3초 브리핑 · 개념티어 · BG-TI · 깐부 매칭 · 복기/전자책 · 커뮤니티 API
// (Item #61 · Phase 1-1 + Phase 2 · DDL §116 · /api/pubg-app/*)
//
// 보안 원칙:
//   · 모든 응답 JSON 은 guarded()(portal/guard.ts 금지 필드 어간/정확키 동일) 통과 필수
//   · 브리핑 퀴즈 목록 API 는 correctIndex(정답키)를 절대 내려보내지 않음 (서버 채점 분리)
//   · 전자책 목록 API 도 퀴즈 정답을 내려보내지 않음 (POST /ebook/check 로 채점)
//   · 깐부 매칭 목록 API 는 수락 전 인게임 닉네임·외부 계정 ID 원문 절대 미노출
//   · 커뮤니티 API 는 기기 열쇠(viewerKey) 원문을 응답에 싣지 않음 (익명 표시명 + mine 불리언만)
//   · 환경변수 0개(로컬/CI 스모크)에서도 안전하게 기동·응답 (DB 미연결 시 시드/순수 계산 모드)
//     커뮤니티 파일 영속화는 deps.communityFile 또는 env PUBG_APP_COMMUNITY_FILE 이 있을 때만 켠다
// ═══════════════════════════════════════════════════════════════════════════════
const {
  guarded,
  BRIEFING_SEED_QUESTIONS,
  gradeBriefingAnswer,
  CONCEPT_TIERS,
  DIAGNOSTIC_QUESTIONS,
  evaluateConceptAndBgti,
  KKANBU_SEEDS,
  normalizeMannerTags,
  filterKkanbuList,
  generateQuickReviewCoachLine,
  EBOOK_CHAPTERS,
  gradeEbookChapter,
  PLAN_POLICY,
  BANK,
  createCommunityStore,
} = require("./pubg-app-data.cjs");

const MAP_KEYS = BANK.MAP_FILTERS.map((m) => m.key);

function sanitizeQuestionForClient(q) {
  return {
    id: q.id,
    mapTag: q.mapTag,
    mapKey: q.mapKey,
    sourceTag: q.sourceTag,
    category: q.category,
    categoryLabel: BANK.CATEGORY_LABELS[q.category] || q.category,
    svgPreset: q.svgPreset,
    badLabel: q.badLabel,
    badQuote: q.badQuote,
    prompt: q.prompt,
    choices: [...q.choices],
  };
}

function sanitizeKkanbuForFeed(item) {
  return {
    id: item.id,
    handle: item.handle,
    conceptTierLevel: item.conceptTierLevel,
    conceptTierLabel: item.conceptTierLabel,
    rankedBand: item.rankedBand,
    bgtiCode: item.bgtiCode,
    styleTag: item.styleTag,
    playTime: item.playTime,
    micOn: item.micOn,
    mannerTags: [...(item.mannerTags || [])],
    awayStatus: item.awayStatus,
    intro: item.intro,
    voiceRoomLabel: item.voiceRoomLabel,
    voiceServerLabel: item.voiceServerLabel,
    compatibilityPct: item.compatibilityPct,
    matchReasons: [...(item.matchReasons || [])],
    ignVisible: false,
  };
}

function sanitizeChapterForClient(ch) {
  return {
    id: ch.id,
    numberLabel: ch.numberLabel,
    title: ch.title,
    principleRef: ch.principleRef,
    readMinutes: ch.readMinutes,
    svgPreset: ch.svgPreset,
    sections: ch.sections.map((s) => ({ heading: s.heading, body: s.body })),
    checklist: ch.checklist.map((c) => ({ id: c.id, label: c.label })),
    quiz: ch.quiz.map((q) => ({ id: q.id, prompt: q.prompt, options: [...q.options] })),
  };
}

function viewerKeyFrom(req) {
  const fromHeader = req.get ? req.get("x-pubg-app-viewer") : "";
  const fromBody = req.body && typeof req.body === "object" ? req.body.viewerKey : "";
  return String(fromHeader || fromBody || req.query.viewer || "").trim().slice(0, 64);
}

const COMMUNITY_ERROR_STATUS = Object.freeze({
  post_not_found: 404,
  target_not_found: 404,
  too_fast: 429,
});

function mountPubgApp(app, deps = {}) {
  const limitFn = typeof deps.limit === "function"
    ? deps.limit
    : () => (req, res, next) => next();

  const readLimit = limitFn("pubg_app_read", 120, 60_000);
  const writeLimit = limitFn("pubg_app_write", 60, 60_000);
  const ugcLimit = limitFn("pubg_app_ugc", 20, 60_000);

  const communityFile = deps.communityFile !== undefined
    ? deps.communityFile
    : (process.env.PUBG_APP_COMMUNITY_FILE || null);
  const community = deps.communityStore || createCommunityStore({ filePath: communityFile || null });

  // 1) 브리핑 퀴즈 문항 조회 (정답키 분리 · 4대 맵 + 공통 전술 필터 · 카테고리 필터 · 오답노트 ids)
  app.get("/api/pubg-app/questions", readLimit, (req, res) => {
    const mode = String(req.query.mode || "daily").toLowerCase();
    const mapFilter = String(req.query.map || "all").toLowerCase();
    const category = String(req.query.category || "all").toLowerCase();
    if (!MAP_KEYS.includes(mapFilter)) {
      return res.status(400).json(guarded({ ok: false, error: "invalid_map" }));
    }
    let pool = BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: mapFilter, category });
    if (mode === "retry") {
      const ids = String(req.query.ids || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 60);
      const wanted = new Set(ids);
      pool = BRIEFING_SEED_QUESTIONS.filter((q) => wanted.has(q.id));
    }
    const resolvedMode = mode === "all" || mode === "retry" ? mode : "daily";
    const items = (resolvedMode === "daily" ? pool.slice(0, 5) : pool).map(sanitizeQuestionForClient);
    return res.json(guarded({
      ok: true,
      mode: resolvedMode,
      map: mapFilter,
      totalPool: BRIEFING_SEED_QUESTIONS.length,
      filteredPool: pool.length,
      items,
    }));
  });

  // 1-1) 맵 필터 탭 · 카테고리 라벨 · 맵별 문항 수
  app.get("/api/pubg-app/maps", readLimit, (req, res) => {
    const maps = BANK.MAP_FILTERS.map((m) => ({
      key: m.key,
      label: m.label,
      count: BANK.filterQuestions(BRIEFING_SEED_QUESTIONS, { map: m.key }).length,
    }));
    // 카테고리는 키를 값으로 내린다("killfeed" 같은 키는 guard 금지 어간 "fee" 에 걸린다)
    const categories = Object.entries(BANK.CATEGORY_LABELS).map(([key, label]) => ({ key, label }));
    return res.json(guarded({ ok: true, maps, categories }));
  });

  // 2) 브리핑 퀴즈 서버 채점 (3초 타임아웃 옵션 포함)
  app.post("/api/pubg-app/grade", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const questionId = String(body.questionId || "").trim();
    const choiceIndex = Number(body.choiceIndex);
    const elapsedMs = Number(body.elapsedMs || 0);
    const enforceTimeout = body.enforceTimeout === true;
    const limitMs = Math.max(1000, Math.min(10000, Number(body.limitMs || 3000)));

    const result = gradeBriefingAnswer(questionId, choiceIndex, elapsedMs, limitMs, enforceTimeout);
    if (!result.ok) {
      return res.status(404).json(guarded({ ok: false, error: result.error }));
    }
    return res.json(guarded(result));
  });

  // 3) 개념티어(7단계) · 배그 MBTI(BG-TI 16유형) 문항 및 진단 평가
  app.get("/api/pubg-app/diagnostic", readLimit, (req, res) => {
    const questions = DIAGNOSTIC_QUESTIONS.map((q) => ({
      id: q.id,
      section: q.section,
      title: q.title,
      prompt: q.prompt,
      options: q.options.map((o) => ({ id: o.id, label: o.label })),
    }));
    const tiers = CONCEPT_TIERS.map((t) => ({
      level: t.level,
      code: t.code,
      label: t.label,
      badge: t.badge,
      minScore: t.minScore,
      tagline: t.tagline,
    }));
    return res.json(guarded({ ok: true, questions, tiers }));
  });

  app.post("/api/pubg-app/evaluate", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const answers = body.answers && typeof body.answers === "object" ? body.answers : {};
    const evaluation = evaluateConceptAndBgti(answers);
    return res.json(guarded({ ok: true, result: evaluation }));
  });

  // 4) 프라이버시 깐부 매칭 피드 (수락 전 인게임 ID 100% 비공개 · 매너 태그 궁합 · 자리비움 숨김 옵션)
  app.get("/api/pubg-app/kkanbu", readLimit, (req, res) => {
    const minTier = Math.max(0, Math.min(7, Number(req.query.minTier || 0) || 0));
    const axisFilter = String(req.query.axis || "all").trim();
    const micOnly = req.query.micOnly === "1" || req.query.micOnly === "true";
    const hideAway = req.query.hideAway === "1" || req.query.hideAway === "true";
    const myMicOn = !(req.query.myMic === "0" || req.query.myMic === "false");
    const myBgti = String(req.query.myBgti || "CABR").toUpperCase().replace(/[^CFASBIRK]/g, "").slice(0, 4) || "CABR";
    const myTags = normalizeMannerTags(String(req.query.tags || ""));
    const requireTags = normalizeMannerTags(String(req.query.require || ""));
    const blockedRaw = String(req.query.blocked || "").trim();
    const blockedIds = blockedRaw ? blockedRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50) : [];

    const filtered = filterKkanbuList(KKANBU_SEEDS, {
      minTier, axisFilter, micOnly, blockedIds, myBgti, myTags, myMicOn, requireTags, hideAway,
    });
    return res.json(guarded({
      ok: true,
      mannerTags: BANK.MANNER_TAGS.map((t) => ({ key: t.key, label: t.label })),
      items: filtered.map(sanitizeKkanbuForFeed),
    }));
  });

  // 5) 30초 퀵 복기 코칭 피드백 & 서바이버 교과서 3개 챕터
  app.post("/api/pubg-app/review-coach", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const phase = String(body.phase || "P5").slice(0, 16);
    const mapLabel = String(body.mapLabel || "에란겔").slice(0, 20);
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).slice(0, 20)).slice(0, 8) : [];
    const coachLine = generateQuickReviewCoachLine({ phase, tags, mapLabel });
    return res.json(guarded({ ok: true, coachLine }));
  });

  app.get("/api/pubg-app/ebook", readLimit, (req, res) => {
    return res.json(guarded({ ok: true, chapters: EBOOK_CHAPTERS.map(sanitizeChapterForClient) }));
  });

  app.post("/api/pubg-app/ebook/check", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const checked = Array.isArray(body.checked) ? body.checked.map((c) => String(c).slice(0, 16)).slice(0, 20) : [];
    const answers = {};
    if (body.answers && typeof body.answers === "object") {
      for (const [k, v] of Object.entries(body.answers).slice(0, 20)) answers[String(k).slice(0, 16)] = Number(v);
    }
    const result = gradeEbookChapter(String(body.chapterId || ""), { checked, answers });
    if (!result.ok) return res.status(404).json(guarded({ ok: false, error: result.error }));
    return res.json(guarded(result));
  });

  // 6) 무료 vs Pro 수익화 · 프라이버시 정책 정본 (Phase 1 얼리액세스 무료 개방)
  app.get("/api/pubg-app/plan", readLimit, (req, res) => {
    return res.json(guarded({ ok: true, policy: PLAN_POLICY }));
  });

  // 7) 커뮤니티 피드 — 공감 · 글쓰기 · 댓글 100% 무료 · 신고/차단
  const sendCommunity = (res, result, okStatus = 200) => {
    if (!result.ok) {
      const status = COMMUNITY_ERROR_STATUS[result.error] || 400;
      return res.status(status).json(guarded({ ok: false, error: result.error }));
    }
    return res.status(okStatus).json(guarded(result));
  };

  app.get("/api/pubg-app/community", readLimit, (req, res) => {
    const viewerKey = viewerKeyFrom(req);
    const category = String(req.query.category || "all");
    const items = community.list({ viewerKey, category, limit: req.query.limit });
    return res.json(guarded({
      ok: true,
      categories: BANK.COMMUNITY_CATEGORIES.map((c) => ({ key: c.key, label: c.label, hint: c.hint })),
      reportReasons: BANK.COMMUNITY_REPORT_REASONS.map((r) => ({ key: r.key, label: r.label })),
      freeForAll: true,
      items,
    }));
  });

  app.post("/api/pubg-app/community/posts", ugcLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    return sendCommunity(res, community.createPost({
      viewerKey: viewerKeyFrom(req),
      category: String(body.category || ""),
      title: body.title,
      body: body.body,
    }), 201);
  });

  app.post("/api/pubg-app/community/posts/:postId/like", writeLimit, (req, res) => {
    return sendCommunity(res, community.toggleLike({ viewerKey: viewerKeyFrom(req), postId: req.params.postId }));
  });

  app.post("/api/pubg-app/community/posts/:postId/comments", ugcLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    return sendCommunity(res, community.addComment({
      viewerKey: viewerKeyFrom(req),
      postId: req.params.postId,
      body: body.body,
    }), 201);
  });

  app.post("/api/pubg-app/community/posts/:postId/remove", writeLimit, (req, res) => {
    return sendCommunity(res, community.removeOwnPost({ viewerKey: viewerKeyFrom(req), postId: req.params.postId }));
  });

  app.post("/api/pubg-app/community/report", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    return sendCommunity(res, community.report({
      viewerKey: viewerKeyFrom(req),
      targetType: String(body.targetType || ""),
      targetId: String(body.targetId || ""),
      reason: String(body.reason || ""),
    }));
  });

  app.post("/api/pubg-app/community/block", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    if (body.reset === true) return sendCommunity(res, community.unblockAll({ viewerKey: viewerKeyFrom(req) }));
    return sendCommunity(res, community.block({ viewerKey: viewerKeyFrom(req), targetHandle: body.targetHandle }));
  });
}

module.exports = {
  mountPubgApp,
  sanitizeQuestionForClient,
  sanitizeKkanbuForFeed,
  sanitizeChapterForClient,
};
