"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그 성장 · 1분 실전 브리핑 · 개념티어 · BG-TI · 깐부 매칭 · 복기/전자책 · 커뮤니티 API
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
const fs = require("node:fs");
const nodePath = require("node:path");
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
const { createPubgAppLiveStore } = require("./pubg-app-live.cjs");
const RETENTION = require("./pubg-app-retention.js");
const GROWTH = require("./pubg-app-growth.js");

// PUBG 닉네임 · 플랫폼 입력 검증 — 고정 길이 문자 클래스만(ReDoS 없음)
const PUBG_NICK_RE = /^[A-Za-z0-9_-]{2,24}$/;
const RECENT_MATCH_PLATFORMS = Object.freeze(["kakao", "steam"]);
const RECENT_MATCH_ERRORS = Object.freeze({ 404: "player_not_found", 429: "rate_limited", 503: "pubg_disabled" });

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
    sceneImg: q.sceneImg || "",
    sceneVideo: q.sceneVideo || "",
    sceneAlt: q.sceneAlt || "",
    tactical3d: q.tactical3d || null,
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
    server: item.server || "steam",
    serverLabel: item.serverLabel || (item.server === "kakao" ? "카카오" : "스팀"),
    conceptTierLevel: item.conceptTierLevel,
    conceptTierLabel: item.conceptTierLabel,
    rankedBand: item.rankedBand,
    bgtiCode: item.bgtiCode,
    styleTag: item.styleTag,
    playStyle: item.playStyle || "balanced",
    playStyleLabel: item.playStyleLabel || "밸런스",
    playTime: item.playTime,
    micOn: item.micOn,
    micMode: item.micMode || (item.micOn === false ? "listen_only" : "required"),
    micModeLabel: item.micModeLabel || (item.micOn === false ? "듣기만" : "마이크 필수"),
    partyMode: item.partyMode || "squad",
    squadFill: item.squadFill || "2/4",
    needRoles: [...(item.needRoles || [])],
    mannerTags: [...(item.mannerTags || [])],
    awayStatus: item.awayStatus,
    intro: item.intro,
    voiceRoomLabel: item.voiceRoomLabel,
    voiceServerLabel: item.voiceServerLabel,
    compatibilityPct: item.compatibilityPct,
    matchReasons: [...(item.matchReasons || [])],
    chemistryLine: item.chemistryLine || "",
    chemistrySummary: item.chemistrySummary || "",
    chemistryTier: item.chemistryTier || "",
    recruitCopy: item.recruitCopy || "",
    inviteCardCopy: item.inviteCardCopy || "",
    isLive: item.isLive === true,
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
  question_not_found: 404,
  too_fast: 429,
});

// 비동기 라우트 — 예외는 내부 정보 없이 500 으로만 응답한다
function asyncRoute(fn) {
  return (req, res) => {
    Promise.resolve(fn(req, res)).catch((err) => {
      console.error("pubg_app_route_error", err && err.message ? err.message : String(err));
      if (!res.headersSent) res.status(500).json({ ok: false, error: "server_error" });
    });
  };
}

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
  // Phase 3 영속 계층: Supabase 가 주입되면 pubg_app_* 테이블, 아니면 같은 community 메모리 저장소를 쓴다
  const live = deps.liveStore || createPubgAppLiveStore({ rest: null, community });

  // 1) 브리핑 퀴즈 문항 조회 (정답키 분리 · 4대 맵 + 공통 전술 필터 · 카테고리 필터 · 오답노트 ids · Phase 6 오늘의 3문제 daily3)
  app.get("/api/pubg-app/questions", readLimit, (req, res) => {
    const mode = String(req.query.mode || "daily").toLowerCase();
    const mapFilter = String(req.query.map || "all").toLowerCase();
    const category = String(req.query.category || "all").toLowerCase();
    if (mode === "daily3") {
      const rawDate = String(req.query.date || "").trim();
      const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : BANK.kstDateKey(Date.now());
      const picked = BANK.pickDailyThreeQuestions(BRIEFING_SEED_QUESTIONS, dateKey);
      return res.json(guarded({
        ok: true,
        mode: "daily3",
        dateKey,
        map: "all",
        totalPool: BRIEFING_SEED_QUESTIONS.length,
        filteredPool: picked.length,
        items: picked.map(sanitizeQuestionForClient),
      }));
    }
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

  // 2) 브리핑 퀴즈 서버 채점 (최대 60초 실전 판단 타이머 지원 · 미지정 시 기존 3초 호환 유지)
  app.post("/api/pubg-app/grade", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const questionId = String(body.questionId || "").trim();
    const choiceIndex = Number(body.choiceIndex);
    const elapsedMs = Number(body.elapsedMs || 0);
    const enforceTimeout = body.enforceTimeout === true;
    const limitMs = Math.max(1000, Math.min(60000, Number(body.limitMs || 3000)));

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

  // 4) 프라이버시 깐부 매칭 피드 (수락 전 인게임 ID 100% 비공개 · 서버·티어·마이크·플레이성향 4중 동시 필터)
  app.get("/api/pubg-app/kkanbu", readLimit, asyncRoute(async (req, res) => {
    const minTier = Math.max(0, Math.min(7, Number(req.query.minTier || 0) || 0));
    const axisFilter = String(req.query.axis || "all").trim();
    const micOnly = req.query.micOnly === "1" || req.query.micOnly === "true";
    const hideAway = req.query.hideAway === "1" || req.query.hideAway === "true";
    const myMicOn = !(req.query.myMic === "0" || req.query.myMic === "false");
    const myBgti = String(req.query.myBgti || "CABR").toUpperCase().replace(/[^CFASBIRK]/g, "").slice(0, 4) || "CABR";
    const myTags = normalizeMannerTags(String(req.query.tags || ""));
    const requireTags = normalizeMannerTags(String(req.query.require || ""));
    const partyMode = BANK.normalizePartyMode(req.query.partyMode, "all");
    const needRole = String(req.query.role || "all").trim().toLowerCase();
    const server = BANK.normalizeKkanbuServer(req.query.server, "all");
    const micMode = BANK.normalizeKkanbuMicMode(req.query.micMode, "all");
    const playStyle = BANK.normalizeKkanbuPlayStyle(req.query.playStyle, "all");
    const blockedRaw = String(req.query.blocked || "").trim();
    const blockedIds = blockedRaw ? blockedRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50) : [];

    const livePublic = await live.listPublicKkanbu({ viewerKey: viewerKeyFrom(req) });
    const pool = [...(livePublic.ok ? livePublic.items : []), ...KKANBU_SEEDS];
    const filtered = filterKkanbuList(pool, {
      minTier, axisFilter, micOnly, blockedIds, myBgti, myTags, myMicOn, requireTags, hideAway, partyMode, needRole,
      server, micMode, playStyle,
    });
    return res.json(guarded({
      ok: true,
      defaultPartyMode: BANK.DEFAULT_KKANBU_PARTY_MODE,
      squadModes: BANK.SQUAD_MODES.map((m) => ({ key: m.key, label: m.label, size: m.size })),
      squadRoles: BANK.SQUAD_ROLES.map((r) => ({ key: r.key, label: r.label })),
      servers: BANK.KKANBU_SERVERS.map((s) => ({ key: s.key, label: s.label })),
      micModes: BANK.KKANBU_MIC_MODES.map((m) => ({ key: m.key, label: m.label })),
      playStyles: BANK.KKANBU_PLAY_STYLES.map((p) => ({ key: p.key, label: p.label })),
      voiceInviteUrl: BANK.KKANBU_VOICE_INVITE_URL,
      mannerTags: BANK.MANNER_TAGS.map((t) => ({ key: t.key, label: t.label })),
      liveCount: livePublic.ok ? livePublic.items.length : 0,
      storage: livePublic.storage,
      items: filtered.map(sanitizeKkanbuForFeed),
    }));
  }));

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

  // 6-1) Item #61 Phase 6 성장 엔진 — 전환 퍼널 합계 · 얼리버드 사전예약 (pubg-app-growth.js 정본)
  //   퍼널은 허용된 이벤트 이름과 고정 값만 센다. 기기 열쇠 · 응답 내용 · IP 는 저장하지 않는다
  //   사전예약은 결제가 아니라 의향 기록이다. 기기 열쇠는 중복 확인에만 쓰고 응답 · 요약에 싣지 않는다
  const growthStore = deps.growthStore || GROWTH.createGrowthStore();
  app.post("/api/pubg-app/funnel", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    // 사전예약 접수는 /earlybird 가 센다(중복 방지) — 여기로 들어오면 두 번 세지 않게 막는다
    if (body.event === "earlybird_submit") return res.status(400).json(guarded({ ok: false, error: "use_earlybird_route" }));
    const result = growthStore.record({ event: body.event, plan: body.plan, channel: body.channel, format: body.format });
    return res.status(result.ok ? 200 : 400).json(guarded(result));
  });
  // 전환율 · 의향 RPM 은 운영 지표라 공개하지 않는다 — 운영 키(x-admin-key, server.js 가 isAdmin 으로 주입) 없으면 401/403.
  //   isAdmin 이 주입되지 않은 환경은 항상 막는다(실패 시 닫힘)
  const isAdmin = typeof deps.isAdmin === "function" ? deps.isAdmin : () => false;
  app.get("/api/pubg-app/funnel/summary", readLimit, (req, res) => {
    const key = req.headers ? req.headers["x-admin-key"] : undefined;
    if (!key) return res.status(401).json(guarded({ ok: false, error: "admin_key_required" }));
    if (!isAdmin(req)) return res.status(403).json(guarded({ ok: false, error: "forbidden" }));
    return res.json(guarded({ ok: true, summary: growthStore.summary() }));
  });
  app.post("/api/pubg-app/earlybird", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const result = growthStore.submitEarlybird({ plan: body.plan, channel: body.channel, viewerKey: body.viewerKey });
    return res.status(result.ok ? 200 : 400).json(guarded(result));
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

  // ═══ 8) Phase 3 실서버 영속 API (Supabase §117 · 미설정/오류 시 메모리 폴백 · 응답 storage 로 표시) ═══
  const bodyOf = (req) => (req.body && typeof req.body === "object" ? req.body : {});

  // 8-1) 커뮤니티 글 목록 · 글쓰기
  app.get("/api/pubg-app/posts", readLimit, asyncRoute(async (req, res) => {
    const result = await live.listPosts({
      viewerKey: viewerKeyFrom(req),
      category: String(req.query.category || "all"),
      limit: req.query.limit,
    });
    return res.json(guarded({
      ok: true,
      storage: result.storage,
      categories: BANK.COMMUNITY_CATEGORIES.map((c) => ({ key: c.key, label: c.label, hint: c.hint })),
      reportReasons: BANK.COMMUNITY_REPORT_REASONS.map((r) => ({ key: r.key, label: r.label })),
      freeForAll: true,
      items: result.items,
    }));
  }));

  app.post("/api/pubg-app/posts", ugcLimit, asyncRoute(async (req, res) => {
    const body = bodyOf(req);
    return sendCommunity(res, await live.createPost({
      viewerKey: viewerKeyFrom(req),
      category: String(body.category || ""),
      title: body.title,
      body: body.body,
    }), 201);
  }));

  app.get("/api/pubg-app/posts/:postId", readLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.getPost({ viewerKey: viewerKeyFrom(req), postId: req.params.postId }));
  }));

  // 8-2) 공감 토글
  app.post("/api/pubg-app/posts/:postId/like", writeLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.toggleLike({ viewerKey: viewerKeyFrom(req), postId: req.params.postId }));
  }));

  // 8-3) 댓글 목록 · 댓글 달기
  app.get("/api/pubg-app/posts/:postId/comments", readLimit, asyncRoute(async (req, res) => {
    const result = await live.getPost({ viewerKey: viewerKeyFrom(req), postId: req.params.postId });
    if (!result.ok) return sendCommunity(res, result);
    return res.json(guarded({ ok: true, storage: result.storage, postId: result.post.id, items: result.post.comments }));
  }));

  app.post("/api/pubg-app/posts/:postId/comments", ugcLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.addComment({
      viewerKey: viewerKeyFrom(req),
      postId: req.params.postId,
      body: bodyOf(req).body,
    }), 201);
  }));

  // 8-4) 신고 (글 또는 commentId 로 그 글의 댓글) — 서로 다른 3명 이상이면 자동 숨김
  app.post("/api/pubg-app/posts/:postId/report", writeLimit, asyncRoute(async (req, res) => {
    const body = bodyOf(req);
    const commentId = String(body.commentId || "").trim();
    return sendCommunity(res, await live.report({
      viewerKey: viewerKeyFrom(req),
      targetType: commentId ? "comment" : "post",
      targetId: commentId || req.params.postId,
      reason: String(body.reason || ""),
    }));
  }));

  app.post("/api/pubg-app/posts/:postId/remove", writeLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.removeOwnPost({ viewerKey: viewerKeyFrom(req), postId: req.params.postId }));
  }));

  // 8-5) 내 깐부 프로필 (기본 비공개 · 공개로 바꾼 사람만 피드에 노출 · 인게임 아이디 칸 없음)
  app.get("/api/pubg-app/kkanbu/me", readLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.getKkanbuProfile({ viewerKey: viewerKeyFrom(req) }));
  }));

  app.post("/api/pubg-app/kkanbu", writeLimit, asyncRoute(async (req, res) => {
    const body = bodyOf(req);
    return sendCommunity(res, await live.saveKkanbuProfile({
      viewerKey: viewerKeyFrom(req),
      isPublic: body.isPublic === true,
      bgtiCode: body.bgtiCode,
      conceptTierLevel: body.conceptTierLevel,
      mannerTags: Array.isArray(body.mannerTags) ? body.mannerTags.slice(0, 10) : [],
      micOn: body.micOn,
      awayStatus: body.awayStatus,
      styleTag: body.styleTag,
      playTime: body.playTime,
      intro: body.intro,
    }));
  }));

  // 8-6) 1분 실전 브리핑 통계 (정답 여부는 서버가 다시 채점 · 클라이언트 isCorrect 는 받지 않는다)
  app.get("/api/pubg-app/stats", readLimit, asyncRoute(async (req, res) => {
    return sendCommunity(res, await live.getStats({ viewerKey: viewerKeyFrom(req) }));
  }));

  app.post("/api/pubg-app/stats", writeLimit, asyncRoute(async (req, res) => {
    const body = bodyOf(req);
    return sendCommunity(res, await live.recordQuizAttempt({
      viewerKey: viewerKeyFrom(req),
      questionId: String(body.questionId || "").slice(0, 16),
      choiceIndex: body.choiceIndex,
      elapsedMs: body.elapsedMs,
    }));
  }));

  // ═══ 9) Phase 4 실전 30초 복기 · 데이터 삭제 ═══
  const recentLimit = limitFn("pubg_app_recent_match", 10, 60_000);
  const eraseLimit = limitFn("pubg_app_erase", 5, 60_000);

  // 9-0) 기능 스위치 — 화면이 「최근 전적 불러오기」 버튼을 켤지 미리 안다(키 없으면 버튼을 잠그고 직접 입력 안내)
  app.get("/api/pubg-app/features", readLimit, (req, res) => {
    return res.json(guarded({ ok: true, recentMatch: typeof deps.recentMatch === "function", dataDelete: true, offlineShell: true }));
  });

  // 9-1) 30초 핵심 복기 요약 (맵 · 사망 원인 · 킬/딜/등수 → 점수 · 3줄 요약 · 추천 1분 실전 브리핑 3문항)
  app.post("/api/pubg-app/review-summary", writeLimit, (req, res) => {
    const input = RETENTION.normalizeReviewInput(bodyOf(req));
    if (!input.ok) return res.status(400).json(guarded({ ok: false, error: input.error }));
    const summary = RETENTION.buildReviewSummary(input.value, BRIEFING_SEED_QUESTIONS);
    const recommended = summary.recommendedIds
      .map((id) => BRIEFING_SEED_QUESTIONS.find((q) => q.id === id))
      .filter(Boolean)
      .map(sanitizeQuestionForClient);
    return res.json(guarded({ ok: true, input: input.value, summary, recommended }));
  });

  // 9-2) 최근 전적 1클릭 불러오기 — 서버에 PUBG 키가 없으면 503 + fallback:"manual"(직접 입력으로 안전 폴백)
  //   닉네임은 응답에 다시 싣지 않는다 · PUBG 원본 응답도 그대로 넘기지 않고 복기 입력값으로만 정리한다
  app.get("/api/pubg-app/recent-match", recentLimit, asyncRoute(async (req, res) => {
    const nick = String(req.query.nickname || "").trim();
    const platform = String(req.query.platform || "kakao").toLowerCase();
    if (!PUBG_NICK_RE.test(nick)) return res.status(400).json(guarded({ ok: false, error: "invalid_nickname", fallback: "manual" }));
    if (!RECENT_MATCH_PLATFORMS.includes(platform)) return res.status(400).json(guarded({ ok: false, error: "invalid_platform", fallback: "manual" }));
    if (typeof deps.recentMatch !== "function") {
      return res.status(503).json(guarded({ ok: false, error: "pubg_disabled", fallback: "manual" }));
    }
    try {
      const raw = await deps.recentMatch({ platform, nickname: nick });
      if (!raw) return res.status(404).json(guarded({ ok: false, error: "no_recent_match", fallback: "manual" }));
      return res.json(guarded({ ok: true, match: RETENTION.matchToReviewInput(raw) }));
    } catch (err) {
      const status = Number(err && err.status) || 502;
      const code = RECENT_MATCH_ERRORS[status] || "upstream_error";
      return res.status(RECENT_MATCH_ERRORS[status] ? status : 502).json(guarded({ ok: false, error: code, fallback: "manual" }));
    }
  }));

  // 9-2-1) Phase 7 PUBG 최근 10판 자동 약점 진단 & 오늘의 3분 맞춤 루틴 (읽기 전용 · 타임아웃 보호 · 오프라인/데모 안전 폴백)
  //   닉네임 · API 키 · 원본 accountId 는 응답에 절대 싣지 않는다
  const statsDiagTimeoutMs = Math.max(500, Math.min(12000, Number(deps.statsDiagnosisTimeoutMs) || 6500));
  app.get("/api/pubg-app/stats-diagnosis", recentLimit, asyncRoute(async (req, res) => {
    const nick = String(req.query.nickname || "").trim();
    const platform = String(req.query.platform || "kakao").toLowerCase();
    if (!PUBG_NICK_RE.test(nick)) {
      return res.status(400).json(guarded({ ok: false, error: "invalid_nickname" }));
    }
    if (!RECENT_MATCH_PLATFORMS.includes(platform)) {
      return res.status(400).json(guarded({ ok: false, error: "invalid_platform" }));
    }
    const buildFallback = (reason) => {
      const demoMatches = BANK.buildDemoStatsMatches(platform, nick);
      const diag = BANK.analyzePubgStatsDiagnosis(demoMatches, {
        platform,
        mode: "demo_fallback",
        fallbackReason: reason,
        seedKey: nick,
      });
      return res.json(guarded({ ok: true, diagnosis: diag }));
    };
    if (typeof deps.recentMatches !== "function") {
      return buildFallback("pubg_api_unavailable");
    }
    let timer = null;
    const ctrl = new AbortController();
    try {
      const matches = await Promise.race([
        Promise.resolve().then(() => deps.recentMatches({ platform, nickname: nick, count: 10, signal: ctrl.signal })),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            ctrl.abort();
            const err = new Error("stats_diagnosis_timeout");
            err.code = "TIMEOUT";
            reject(err);
          }, statsDiagTimeoutMs);
        }),
      ]);
      if (!Array.isArray(matches) || !matches.length) {
        return buildFallback("no_recent_matches");
      }
      const diag = BANK.analyzePubgStatsDiagnosis(matches, { platform, mode: "live_api" });
      return res.json(guarded({ ok: true, diagnosis: diag }));
    } catch (err) {
      if (err && err.code === "TIMEOUT") return buildFallback("upstream_timeout");
      const status = Number(err && err.status) || 0;
      if (status === 404) return buildFallback("player_not_found");
      if (status === 429) return buildFallback("rate_limited");
      return buildFallback("upstream_error");
    } finally {
      if (timer) clearTimeout(timer);
    }
  }));

  // 9-3) 계정·데이터 삭제 (Apple 5.1.1(v) · Google Play 데이터 삭제 요구) — confirm:"DELETE" 가 있어야만 지운다
  app.post("/api/pubg-app/data/delete", eraseLimit, asyncRoute(async (req, res) => {
    const body = bodyOf(req);
    if (body.confirm !== "DELETE") return res.status(400).json(guarded({ ok: false, error: "confirm_required" }));
    growthStore.forget(viewerKeyFrom(req));
    const result = await live.eraseViewerData({ viewerKey: viewerKeyFrom(req) });
    if (!result.ok) {
      const status = result.error === "invalid_viewer" ? 400 : 503;
      return res.status(status).json(guarded({ ok: false, error: result.error, storage: result.storage }));
    }
    return res.json(guarded(result));
  }));
}

// Phase 9: 실사 배그 장면 WebP · 무음 루프 영상 MP4 정적 서빙 (/pubg-app-scenes/*.webp|*.mp4)
//   기동 시 화이트리스트 파일만 메모리 Map 에 적재 → 요청 경로로 파일시스템에 접근하지 않는다(경로 조작 0%).
//   MP4 는 모바일 Safari/Chrome 호환을 위해 HTTP Range (206 Partial Content) 를 지원한다.
const SCENE_FILE_RE = /^[a-z0-9_-]{1,64}\.(webp|mp4)$/;
const WEBP_ASSET_RE = /^[a-z0-9_-]{1,64}\.webp$/;
const SOUND_ASSET_RE = /^[a-z0-9_-]{1,64}\.(webp|mp3)$/;
const RANGE_RE = /^bytes=(\d+)-(\d*)$/;

function loadPubgAppScenes(dir = nodePath.join(__dirname, "pubg-app-scenes")) {
  const map = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return map; }
  for (const name of names) {
    if (!SCENE_FILE_RE.test(name)) continue;
    try {
      const buf = fs.readFileSync(nodePath.join(dir, name));
      if (buf.length > 0) map.set(name, buf);
    } catch { /* unreadable file skipped */ }
  }
  return map;
}

function loadAssetDir(dir, allowRe) {
  const map = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return map; }
  for (const name of names) {
    if (!allowRe.test(name)) continue;
    try {
      const buf = fs.readFileSync(nodePath.join(dir, name));
      if (buf.length > 0) map.set(name, buf);
    } catch { /* unreadable file skipped */ }
  }
  return map;
}

function loadWebpDir(dir) {
  return loadAssetDir(dir, WEBP_ASSET_RE);
}

function sendByteRangeAsset(req, res, buf, mime, allowRange) {
  res.setHeader("Cache-Control", "public, max-age=604800");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Accept-Ranges", "bytes");
  if (allowRange && typeof req.headers.range === "string") {
    const m = RANGE_RE.exec(req.headers.range.trim());
    if (m) {
      const total = buf.length;
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start >= total || start > end) {
        res.setHeader("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      const chunk = buf.subarray(start, end + 1);
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Content-Length", String(chunk.length));
      return res.type(mime).send(chunk);
    }
  }
  res.setHeader("Content-Length", String(buf.length));
  return res.type(mime).send(buf);
}

function loadMediaManifest(filePath = nodePath.join(__dirname, "pubg-app-media-manifest.json")) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.scenarios && typeof parsed.scenarios === "object") {
      return parsed;
    }
  } catch { /* fallback to BANK manifest */ }
  return BANK.TACTICAL_MEDIA_MANIFEST_FALLBACK;
}

function mountPubgAppScenes(app, deps = {}) {
  const limitFn = typeof deps.limit === "function" ? deps.limit : () => (req, res, next) => next();
  const sceneLimit = limitFn("pubg_app_scene", 240, 60_000);
  const scenes = loadPubgAppScenes(deps.dir);
  const tacticalAssets = loadWebpDir(deps.tacticalDir || nodePath.join(__dirname, "assets", "pubg-app", "tactical"));
  const soundAssets = loadAssetDir(deps.soundDir || nodePath.join(__dirname, "assets", "pubg-app", "sound"), SOUND_ASSET_RE);
  const manifestPath = deps.manifestPath || nodePath.join(__dirname, "pubg-app-media-manifest.json");

  app.get("/pubg-app-scenes/:sceneFile", sceneLimit, (req, res) => {
    const key = String(req.params.sceneFile || "");
    if (!SCENE_FILE_RE.test(key) || !scenes.has(key)) {
      return res.status(404).type("text/plain").send("scene_not_found");
    }
    const buf = scenes.get(key);
    const isMp4 = key.endsWith(".mp4");
    const mime = isMp4 ? "video/mp4" : "image/webp";
    res.setHeader("Cache-Control", "public, max-age=604800");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", "bytes");
    if (isMp4 && typeof req.headers.range === "string") {
      const m = RANGE_RE.exec(req.headers.range.trim());
      if (m) {
        const total = buf.length;
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start >= total || start > end) {
          res.setHeader("Content-Range", `bytes */${total}`);
          return res.status(416).end();
        }
        const chunk = buf.subarray(start, end + 1);
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(chunk.length));
        return res.type(mime).send(chunk);
      }
    }
    res.setHeader("Content-Length", String(buf.length));
    return res.type(mime).send(buf);
  });

  // Phase 9: 24장 실제 배그 현장 사진(view_01..12) + 공식 HD 위성 지형(map_01..12) 정적 서빙 (메모리 화이트리스트)
  app.get("/assets/pubg-app/tactical/:assetFile", sceneLimit, (req, res) => {
    const key = String(req.params.assetFile || "");
    if (!WEBP_ASSET_RE.test(key) || !tacticalAssets.has(key)) {
      return res.status(404).type("text/plain").send("tactical_asset_not_found");
    }
    const buf = tacticalAssets.get(key);
    res.setHeader("Cache-Control", "public, max-age=604800");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Length", String(buf.length));
    return res.type("image/webp").send(buf);
  });

  // Phase 9: 실제 배그 리플레이 순수 게임 사운드 퀴즈 에셋(sq_01..06.webp / sq_01..06.mp3) 정적 서빙 (Range 206 지원)
  app.get("/assets/pubg-app/sound/:assetFile", sceneLimit, (req, res) => {
    const key = String(req.params.assetFile || "");
    if (!SOUND_ASSET_RE.test(key) || !soundAssets.has(key)) {
      return res.status(404).type("text/plain").send("sound_asset_not_found");
    }
    const buf = soundAssets.get(key);
    const isMp3 = key.endsWith(".mp3");
    const mime = isMp3 ? "audio/mpeg" : "image/webp";
    return sendByteRangeAsset(req, res, buf, mime, isMp3);
  });

  const sendManifest = (req, res) => {
    const manifest = loadMediaManifest(manifestPath);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.json(guarded(manifest));
  };
  app.get("/pubg-app-media-manifest.json", sceneLimit, sendManifest);
  app.get("/api/pubg-app/media-manifest", sceneLimit, sendManifest);

  return scenes;
}

module.exports = {
  mountPubgApp,
  mountPubgAppScenes,
  loadPubgAppScenes,
  sanitizeQuestionForClient,
  sanitizeKkanbuForFeed,
  sanitizeChapterForClient,
};
