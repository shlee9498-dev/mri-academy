"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그 성장 · 3초 브리핑 · 개념티어 · BG-TI · 깐부 매칭 · 복기/전자책 API
// (Item #61 · Phase 1-1 · DDL §116 · /api/pubg-app/*)
//
// 보안 원칙:
//   · 모든 응답 JSON 은 guarded()(portal/guard.ts 금지 필드 어간/정확키 동일) 통과 필수
//   · 브리핑 퀴즈 목록 API 는 correctIndex(정답키)를 절대 내려보내지 않음 (서버 채점 분리)
//   · 깐부 매칭 목록 API 는 수락 전 인게임 닉네임·외부 계정 ID 원문 절대 미노출
//   · 환경변수 0개(로컬/CI 스모크)에서도 안전하게 기동·응답 (DB 미연결 시 시드/순수 계산 모드)
// ═══════════════════════════════════════════════════════════════════════════════
const {
  guarded,
  BRIEFING_SEED_QUESTIONS,
  gradeBriefingAnswer,
  CONCEPT_TIERS,
  DIAGNOSTIC_QUESTIONS,
  evaluateConceptAndBgti,
  KKANBU_SEEDS,
  filterKkanbuList,
  generateQuickReviewCoachLine,
  EBOOK_CHAPTERS,
  PLAN_POLICY,
} = require("./pubg-app-data.cjs");

function sanitizeQuestionForClient(q) {
  return {
    id: q.id,
    mapTag: q.mapTag,
    mapKey: q.mapKey,
    sourceTag: q.sourceTag,
    category: q.category,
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
    awayStatus: item.awayStatus,
    intro: item.intro,
    voiceRoomLabel: item.voiceRoomLabel,
    voiceServerLabel: item.voiceServerLabel,
    compatibilityPct: item.compatibilityPct,
    ignVisible: false,
  };
}

function mountPubgApp(app, deps = {}) {
  const limitFn = typeof deps.limit === "function"
    ? deps.limit
    : () => (req, res, next) => next();

  const readLimit = limitFn("pubg_app_read", 120, 60_000);
  const writeLimit = limitFn("pubg_app_write", 60, 60_000);

  // 1) 브리핑 퀴즈 문항 조회 (정답키 분리)
  app.get("/api/pubg-app/questions", readLimit, (req, res) => {
    const mode = String(req.query.mode || "daily").toLowerCase();
    const mapFilter = String(req.query.map || "all").toLowerCase();
    let pool = BRIEFING_SEED_QUESTIONS;
    if (mapFilter !== "all") {
      pool = pool.filter((q) => q.mapKey === mapFilter);
    }
    const items = (mode === "all" ? pool : pool.slice(0, 5)).map(sanitizeQuestionForClient);
    return res.json(guarded({
      ok: true,
      mode: mode === "all" ? "all" : "daily",
      totalPool: BRIEFING_SEED_QUESTIONS.length,
      items,
    }));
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

  // 4) 프라이버시 깐부 매칭 피드 (수락 전 인게임 ID 100% 비공개)
  app.get("/api/pubg-app/kkanbu", readLimit, (req, res) => {
    const minTier = Math.max(0, Math.min(7, Number(req.query.minTier || 0) || 0));
    const axisFilter = String(req.query.axis || "all").trim();
    const micOnly = req.query.micOnly === "1" || req.query.micOnly === "true";
    const myBgti = String(req.query.myBgti || "CABR").toUpperCase().replace(/[^CFASBIRK]/g, "").slice(0, 4) || "CABR";
    const blockedRaw = String(req.query.blocked || "").trim();
    const blockedIds = blockedRaw ? blockedRaw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50) : [];

    const filtered = filterKkanbuList(KKANBU_SEEDS, { minTier, axisFilter, micOnly, blockedIds, myBgti });
    return res.json(guarded({
      ok: true,
      items: filtered.map(sanitizeKkanbuForFeed),
    }));
  });

  // 5) 30초 퀵 복기 코칭 피드백 & 전자책 챕터 목록
  app.post("/api/pubg-app/review-coach", writeLimit, (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const phase = String(body.phase || "P5").slice(0, 16);
    const mapLabel = String(body.mapLabel || "에란겔").slice(0, 20);
    const tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).slice(0, 20)).slice(0, 8) : [];
    const coachLine = generateQuickReviewCoachLine({ phase, tags, mapLabel });
    return res.json(guarded({ ok: true, coachLine }));
  });

  app.get("/api/pubg-app/ebook", readLimit, (req, res) => {
    const chapters = EBOOK_CHAPTERS.map((ch) => ({
      id: ch.id,
      numberLabel: ch.numberLabel,
      title: ch.title,
      principleRef: ch.principleRef,
      summary: ch.summary,
      clipTitle: ch.clipTitle,
      quizPrompt: ch.quizPrompt,
      quizOptions: ch.quizOptions.map((o) => ({ label: o.label })),
    }));
    return res.json(guarded({ ok: true, chapters }));
  });

  // 6) 무료 vs Pro 수익화 · 프라이버시 정책 정본 (Phase 1 얼리액세스 무료 개방)
  app.get("/api/pubg-app/plan", readLimit, (req, res) => {
    return res.json(guarded({ ok: true, policy: PLAN_POLICY }));
  });
}

module.exports = {
  mountPubgApp,
  sanitizeQuestionForClient,
  sanitizeKkanbuForFeed,
};
