"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app Phase 3 — 실서버 영속 계층 (Item #61 · DDL §117 · 2026-12-03)
//   · Supabase(PostgREST) 가 설정되면 pubg_app_* 테이블에 영속한다.
//   · 미설정 · 네트워크 오류 · 스키마 미실행(4xx/5xx) 이면 같은 호출을 메모리 저장소로 처리한다.
//     → 로컬 개발 · CI · 오프라인에서도 API 계약이 100% 같게 동작한다.
//
// 보안 원칙:
//   · 테이블/함수 이름은 고정 허용 목록만 쓴다(문자열 조립 0) · 필터 값은 URLSearchParams 로만 인코딩
//   · 기기 열쇠(viewerKey) 원문은 저장하지 않는다 — sha256 해시(viewer_hash)만 DB 에 둔다
//   · 응답에는 해시도 싣지 않는다(mine 불리언만)
//   · UGC 는 BANK.sanitizeUgcText(연락처·이메일·링크·멘션 가림) + 꺾쇠 전각 치환 + 길이 제한 후 저장
//   · 깐부 프로필은 기본 비공개(is_public=false) · 인게임 아이디 칸 자체가 없다
// ═══════════════════════════════════════════════════════════════════════════════
const nodeCrypto = require("node:crypto");
const {
  BANK,
  CONCEPT_TIERS,
  BRIEFING_SEED_QUESTIONS,
  gradeBriefingAnswer,
  isValidViewerKey,
  viewerHandle,
  normalizeMannerTags,
  createCommunityStore,
} = require("./pubg-app-data.cjs");

const TABLES = Object.freeze({
  posts: "pubg_app_posts",
  comments: "pubg_app_comments",
  likes: "pubg_app_post_likes",
  reports: "pubg_app_reports",
  kkanbu: "pubg_app_kkanbu_profiles",
  stats: "pubg_app_quiz_stats",
});
const ALLOWED_TABLES = new Set(Object.values(TABLES));
const RPCS = Object.freeze({
  toggleLike: "pubg_app_toggle_like",
  recordQuiz: "pubg_app_record_quiz",
  quizGlobal: "pubg_app_quiz_global",
});
const ALLOWED_RPCS = new Set(Object.values(RPCS));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_ID_RE = /^c[pc]-[a-z0-9-]{1,48}$/;
const BGTI_RE = /^[CF][AS][BI][RK]$/;
const AWAY_STATES = Object.freeze(["online", "in_game", "afk_smoke"]);
const MIN_POST_INTERVAL_MS = 15_000;
const KKANBU_PUBLIC_MAX = 40;
const KKANBU_FRESH_DAYS = 14;
const REMOTE_RETRY_MS = 30_000;

// HTML 주입 이중 방어 — 화면은 textContent 로만 그리지만, 저장 단계에서도 꺾쇠를 전각으로 바꿔 둔다
function cleanText(raw, maxLen) {
  return BANK.sanitizeUgcText(raw, maxLen).replace(/</g, "＜").replace(/>/g, "＞");
}

function hashViewer(viewerKey) {
  return nodeCrypto.createHash("sha256").update(`mri-pubg-viewer:${viewerKey}`).digest("hex");
}

function isPostId(id) {
  const s = String(id || "");
  return UUID_RE.test(s) || LOCAL_ID_RE.test(s);
}

// ── 1) 최소 PostgREST 클라이언트 (허용 목록 · 인코딩 강제 · 시간 제한) ─────────────
function createSupabaseRest({ url, serviceKey, fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const base = String(url || "").replace(/\/+$/, "");
  if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(base) || !serviceKey || typeof fetchImpl !== "function") return null;

  function headers(extra) {
    return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json", ...extra };
  }

  async function call(path, init) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}${path}`, { ...init, signal: ctrl.signal });
      if (!res.ok) {
        const err = new Error(`pubg_app_supabase_${res.status}`);
        err.status = res.status;
        throw err;
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(timer);
    }
  }

  function tablePath(table, params) {
    if (!ALLOWED_TABLES.has(table)) throw new Error("pubg_app_table_not_allowed");
    const qs = new URLSearchParams(params || []).toString();
    return `/rest/v1/${table}${qs ? `?${qs}` : ""}`;
  }

  return {
    select(table, params) {
      return call(tablePath(table, params), { method: "GET", headers: headers() });
    },
    insert(table, row, { ignoreDuplicates = false, onConflict = "" } = {}) {
      const params = onConflict ? [["on_conflict", onConflict]] : [];
      const prefer = ignoreDuplicates ? "return=representation,resolution=ignore-duplicates" : "return=representation";
      return call(tablePath(table, params), { method: "POST", headers: headers({ Prefer: prefer }), body: JSON.stringify(row) });
    },
    upsert(table, row, onConflict) {
      return call(tablePath(table, [["on_conflict", onConflict]]), {
        method: "POST",
        headers: headers({ Prefer: "return=representation,resolution=merge-duplicates" }),
        body: JSON.stringify(row),
      });
    },
    patch(table, params, patch) {
      return call(tablePath(table, params), { method: "PATCH", headers: headers({ Prefer: "return=representation" }), body: JSON.stringify(patch) });
    },
    // 행 삭제(계정·데이터 삭제 전용) — 필터가 하나도 없으면 거절해 테이블 전체 삭제를 원천 차단한다
    remove(table, params) {
      const filters = (params || []).filter((p) => Array.isArray(p) && p[0] !== "select" && /^eq./.test(String(p[1] || "")));
      if (!filters.length) throw new Error("pubg_app_delete_needs_filter");
      return call(tablePath(table, params), { method: "DELETE", headers: headers({ Prefer: "return=representation" }) });
    },
    rpc(fn, args) {
      if (!ALLOWED_RPCS.has(fn)) throw new Error("pubg_app_rpc_not_allowed");
      return call(`/rest/v1/rpc/${fn}`, { method: "POST", headers: headers(), body: JSON.stringify(args || {}) });
    },
  };
}

// ── 2) 메모리 저장소(깐부 프로필 · 퀴즈 통계) — 커뮤니티는 기존 createCommunityStore 재사용 ──
function createMemoryExtras() {
  const profiles = new Map(); // viewerHash → profile row
  const stats = new Map(); // viewerHash → Map(questionId → row)
  const global = new Map(); // questionId → { attempts, correct }
  return { profiles, stats, global };
}

function tierLabelFor(level) {
  const t = CONCEPT_TIERS.find((x) => x.level === level);
  return t ? t.label : "개념 측정 전";
}

function cleanProfileInput(input = {}) {
  const bgti = String(input.bgtiCode || "").toUpperCase();
  const level = Math.trunc(Number(input.conceptTierLevel));
  const away = String(input.awayStatus || "online");
  return {
    isPublic: input.isPublic === true,
    bgtiCode: BGTI_RE.test(bgti) ? bgti : null,
    conceptTierLevel: Number.isInteger(level) && level >= 0 && level <= 7 ? level : 0,
    mannerTags: normalizeMannerTags(input.mannerTags || []),
    micOn: input.micOn !== false,
    awayStatus: AWAY_STATES.includes(away) ? away : "online",
    styleTag: cleanText(input.styleTag || "", 20).replace(/\n+/g, " "),
    playTime: cleanText(input.playTime || "", 30).replace(/\n+/g, " "),
    intro: cleanText(input.intro || "", 80).replace(/\n+/g, " "),
  };
}

function viewProfile(p, viewerKey) {
  return {
    id: p.publicId,
    handle: p.handle,
    isPublic: p.isPublic,
    bgtiCode: p.bgtiCode,
    conceptTierLevel: p.conceptTierLevel,
    conceptTierLabel: tierLabelFor(p.conceptTierLevel),
    mannerTags: [...p.mannerTags],
    micOn: p.micOn,
    awayStatus: p.awayStatus,
    styleTag: p.styleTag,
    playTime: p.playTime,
    intro: p.intro,
    updatedAt: p.updatedAt,
    mine: Boolean(viewerKey) && p.handle === viewerHandle(viewerKey),
  };
}

// 공개 프로필 → 깐부 피드(filterKkanbuList) 입력 형태
function profileToFeedItem(p) {
  return {
    id: p.publicId,
    handle: p.handle,
    conceptTierLevel: p.conceptTierLevel,
    conceptTierLabel: tierLabelFor(p.conceptTierLevel),
    rankedBand: "자가 진단",
    bgtiCode: p.bgtiCode || "CABR",
    styleTag: p.styleTag || "스타일 미입력",
    playTime: p.playTime || "시간대 미입력",
    micOn: p.micOn,
    partyMode: "squad",
    squadFill: "1/4",
    needRoles: ["igl", "entry", "turret", "support"],
    mannerTags: [...p.mannerTags],
    awayStatus: p.awayStatus,
    intro: p.intro || "",
    voiceRoomLabel: "🎧 수락 후 4인 스쿼드 임시방 안내",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    isLive: true,
  };
}

function rowToProfile(r) {
  return {
    publicId: r.public_id,
    handle: r.handle,
    isPublic: r.is_public === true,
    bgtiCode: r.bgti_code || null,
    conceptTierLevel: Number(r.concept_tier_level) || 0,
    mannerTags: normalizeMannerTags(r.manner_tags || []),
    micOn: r.mic_on !== false,
    awayStatus: AWAY_STATES.includes(r.away_status) ? r.away_status : "online",
    styleTag: r.style_tag || "",
    playTime: r.play_time || "",
    intro: r.intro || "",
    updatedAt: r.updated_at,
  };
}

function summarizeStats(rows) {
  const byMap = {};
  let attempts = 0;
  let correct = 0;
  for (const r of rows) {
    attempts += r.attempts;
    correct += r.correct;
    const k = r.mapKey || "common";
    byMap[k] = byMap[k] || { attempts: 0, correct: 0, accuracyPct: 0 };
    byMap[k].attempts += r.attempts;
    byMap[k].correct += r.correct;
  }
  for (const v of Object.values(byMap)) v.accuracyPct = v.attempts ? Math.round((v.correct / v.attempts) * 100) : 0;
  const weakest = rows
    .filter((r) => r.attempts > 0)
    .map((r) => ({ questionId: r.questionId, accuracyPct: Math.round((r.correct / r.attempts) * 100), attempts: r.attempts }))
    .sort((a, b) => a.accuracyPct - b.accuracyPct || b.attempts - a.attempts)
    .slice(0, 5);
  return {
    attempts,
    correct,
    accuracyPct: attempts ? Math.round((correct / attempts) * 100) : 0,
    solvedQuestions: rows.length,
    byMap,
    weakest,
  };
}

// ── 3) 영속 저장소 (Supabase 우선 · 실패 시 메모리) ─────────────────────────────
function createPubgAppLiveStore({ rest = null, community = null, now = () => Date.now(), logger = console } = {}) {
  const mem = community || createCommunityStore({ now });
  const extras = createMemoryExtras();
  let lastWarnAt = 0;

  function warn(op, err) {
    const t = now();
    if (t - lastWarnAt < 60_000) return;
    lastWarnAt = t;
    if (logger && typeof logger.warn === "function") {
      logger.warn("pubg_app_live_fallback", op, err && err.message ? err.message : String(err));
    }
  }

  // Supabase 경로를 시도하고, 실패하면 메모리 경로로 같은 요청을 처리한다.
  //   실패 뒤 30초는 Supabase 를 건너뛴다(§117 미실행 · 장애 때 요청마다 헛도는 왕복을 막는 차단기)
  let remoteDownUntil = 0;
  async function withFallback(op, remoteFn, localFn) {
    if (rest && now() >= remoteDownUntil) {
      try {
        const out = await remoteFn();
        if (out !== undefined) return { ...out, storage: "supabase" };
      } catch (err) {
        remoteDownUntil = now() + REMOTE_RETRY_MS;
        warn(op, err);
      }
    }
    const out = await localFn();
    return { ...out, storage: "memory" };
  }

  function sampleId(id) {
    return String(id || "").startsWith("cp-sample-");
  }

  // ── 커뮤니티 글 ──
  function viewRemotePost(r, myHash, likedSet, commentsByPost) {
    const cat = BANK.COMMUNITY_CATEGORIES.find((c) => c.key === r.category);
    const comments = (commentsByPost.get(r.id) || []).map((c) => ({
      id: c.id,
      authorHandle: c.author_handle,
      body: c.body,
      createdAt: c.created_at,
      mine: c.author_hash === myHash,
    }));
    return {
      id: r.id,
      category: r.category,
      categoryLabel: cat ? cat.label : r.category,
      title: r.title,
      body: r.body,
      authorHandle: r.author_handle,
      isSample: false,
      createdAt: r.created_at,
      likeCount: Number(r.like_count) || 0,
      likedByMe: likedSet.has(r.id),
      mine: r.author_hash === myHash,
      commentCount: comments.length,
      comments,
    };
  }

  async function fetchRemotePosts({ viewerKey, category, limit, onlyId = null }) {
    const myHash = isValidViewerKey(viewerKey) ? hashViewer(viewerKey) : "";
    const params = [
      ["select", "id,category,title,body,author_handle,author_hash,like_count,created_at"],
      ["hidden", "eq.false"],
      ["deleted", "eq.false"],
      ["order", "created_at.desc"],
      ["limit", String(limit)],
    ];
    if (onlyId) params.push(["id", `eq.${onlyId}`]);
    else if (category !== "all") params.push(["category", `eq.${category}`]);
    const rows = (await rest.select(TABLES.posts, params)) || [];
    const blocked = new Set(mem.blockedHandles(viewerKey));
    const visible = rows.filter((r) => !blocked.has(r.author_handle));
    const ids = visible.map((r) => r.id).filter((id) => UUID_RE.test(id));
    const likedSet = new Set();
    const commentsByPost = new Map();
    if (ids.length) {
      const inList = `in.(${ids.join(",")})`;
      if (myHash) {
        const likes = (await rest.select(TABLES.likes, [["select", "post_id"], ["viewer_hash", `eq.${myHash}`], ["post_id", inList]])) || [];
        for (const l of likes) likedSet.add(l.post_id);
      }
      const comments = (await rest.select(TABLES.comments, [
        ["select", "id,post_id,author_handle,author_hash,body,created_at"],
        ["post_id", inList],
        ["hidden", "eq.false"],
        ["order", "created_at.asc"],
        ["limit", "1000"],
      ])) || [];
      for (const c of comments) {
        if (blocked.has(c.author_handle)) continue;
        if (!commentsByPost.has(c.post_id)) commentsByPost.set(c.post_id, []);
        commentsByPost.get(c.post_id).push(c);
      }
    }
    return visible.map((r) => viewRemotePost(r, myHash, likedSet, commentsByPost));
  }

  async function listPosts({ viewerKey = "", category = "all", limit = 50 } = {}) {
    const cat = BANK.COMMUNITY_CATEGORIES.some((c) => c.key === category) ? category : "all";
    const max = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 50));
    return withFallback("listPosts", async () => {
      const items = await fetchRemotePosts({ viewerKey, category: cat, limit: max });
      // 운영팀 예시 글은 항상 실제 글 아래에 붙인다(빈 피드 방지)
      const samples = mem.list({ viewerKey, category: cat, limit: 100 }).filter((p) => p.isSample);
      return { ok: true, items: [...items, ...samples].slice(0, max) };
    }, () => ({ ok: true, items: mem.list({ viewerKey, category: cat, limit: max }) }));
  }

  async function getPost({ viewerKey = "", postId } = {}) {
    const id = String(postId || "");
    if (!isPostId(id)) return { ok: false, error: "post_not_found", storage: rest ? "supabase" : "memory" };
    return withFallback("getPost", async () => {
      if (!UUID_RE.test(id)) return undefined;
      const [post] = await fetchRemotePosts({ viewerKey, category: "all", limit: 1, onlyId: id });
      return post ? { ok: true, post } : { ok: false, error: "post_not_found" };
    }, () => {
      const post = mem.getPost({ viewerKey, postId: id });
      return post ? { ok: true, post } : { ok: false, error: "post_not_found" };
    });
  }

  async function createPost({ viewerKey, category, title, body } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    if (!BANK.COMMUNITY_CATEGORIES.some((c) => c.key === category)) return { ok: false, error: "invalid_category" };
    const cleanTitle = cleanText(title, BANK.COMMUNITY_LIMITS.titleMax).replace(/\n+/g, " ");
    const cleanBody = cleanText(body, BANK.COMMUNITY_LIMITS.bodyMax);
    if (cleanTitle.length < 2) return { ok: false, error: "title_too_short" };
    if (cleanBody.length < 5) return { ok: false, error: "body_too_short" };
    const myHash = hashViewer(viewerKey);
    return withFallback("createPost", async () => {
      const since = new Date(now() - MIN_POST_INTERVAL_MS).toISOString();
      const recent = (await rest.select(TABLES.posts, [["select", "id"], ["author_hash", `eq.${myHash}`], ["created_at", `gt.${since}`], ["limit", "1"]])) || [];
      if (recent.length) return { ok: false, error: "too_fast" };
      const [row] = (await rest.insert(TABLES.posts, {
        category,
        title: cleanTitle,
        body: cleanBody,
        author_hash: myHash,
        author_handle: viewerHandle(viewerKey),
      })) || [];
      if (!row) throw new Error("insert_empty");
      return { ok: true, post: viewRemotePost(row, myHash, new Set(), new Map()) };
    }, () => mem.createPost({ viewerKey, category, title: cleanTitle, body: cleanBody }));
  }

  async function toggleLike({ viewerKey, postId } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const id = String(postId || "");
    if (!isPostId(id)) return { ok: false, error: "post_not_found" };
    return withFallback("toggleLike", async () => {
      if (!UUID_RE.test(id)) return undefined;
      const out = await rest.rpc(RPCS.toggleLike, { p_post_id: id, p_viewer_hash: hashViewer(viewerKey) });
      const row = Array.isArray(out) ? out[0] : out;
      if (!row || row.post_found !== true) return { ok: false, error: "post_not_found" };
      return { ok: true, likedByMe: row.liked === true, likeCount: Number(row.total_likes) || 0 };
    }, () => mem.toggleLike({ viewerKey, postId: id }));
  }

  async function addComment({ viewerKey, postId, body } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const id = String(postId || "");
    if (!isPostId(id)) return { ok: false, error: "post_not_found" };
    const cleanBody = cleanText(body, BANK.COMMUNITY_LIMITS.commentMax);
    if (cleanBody.length < 1) return { ok: false, error: "body_too_short" };
    return withFallback("addComment", async () => {
      if (!UUID_RE.test(id)) return undefined;
      const exists = (await rest.select(TABLES.posts, [["select", "id"], ["id", `eq.${id}`], ["hidden", "eq.false"], ["deleted", "eq.false"]])) || [];
      if (!exists.length) return { ok: false, error: "post_not_found" };
      const myHash = hashViewer(viewerKey);
      const [row] = (await rest.insert(TABLES.comments, {
        post_id: id,
        body: cleanBody,
        author_hash: myHash,
        author_handle: viewerHandle(viewerKey),
      })) || [];
      if (!row) throw new Error("insert_empty");
      return {
        ok: true,
        comment: { id: row.id, authorHandle: row.author_handle, body: row.body, createdAt: row.created_at, mine: true },
      };
    }, () => mem.addComment({ viewerKey, postId: id, body: cleanBody }));
  }

  async function report({ viewerKey, targetType, targetId, reason } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    if (!BANK.COMMUNITY_REPORT_REASONS.some((r) => r.key === reason)) return { ok: false, error: "invalid_reason" };
    if (targetType !== "post" && targetType !== "comment") return { ok: false, error: "invalid_target_type" };
    const id = String(targetId || "");
    if (!isPostId(id)) return { ok: false, error: "target_not_found" };
    return withFallback("report", async () => {
      if (!UUID_RE.test(id)) return undefined;
      const table = targetType === "post" ? TABLES.posts : TABLES.comments;
      const found = (await rest.select(table, [["select", "id"], ["id", `eq.${id}`]])) || [];
      if (!found.length) return { ok: false, error: "target_not_found" };
      await rest.insert(TABLES.reports, {
        target_type: targetType,
        target_id: id,
        reason,
        reporter_hash: hashViewer(viewerKey),
      }, { ignoreDuplicates: true, onConflict: "target_type,target_id,reporter_hash" });
      // 3명 이상 신고 시 자동 숨김은 DB 트리거(pubg_app_reports_autohide)가 처리한다
      const after = (await rest.select(table, [["select", "hidden"], ["id", `eq.${id}`]])) || [];
      return { ok: true, hiddenNow: Boolean(after[0] && after[0].hidden) };
    }, () => mem.report({ viewerKey, targetType, targetId: id, reason }));
  }

  // 내 글 내리기 — 소프트 삭제(deleted=true) · 신고 이력 보존
  async function removeOwnPost({ viewerKey, postId } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const id = String(postId || "");
    if (!isPostId(id)) return { ok: false, error: "post_not_found" };
    return withFallback("removeOwnPost", async () => {
      if (!UUID_RE.test(id)) return undefined;
      const rows = (await rest.patch(TABLES.posts, [["id", `eq.${id}`], ["author_hash", `eq.${hashViewer(viewerKey)}`]], { deleted: true })) || [];
      return rows.length ? { ok: true } : { ok: false, error: "post_not_found" };
    }, () => mem.removeOwnPost({ viewerKey, postId: id }));
  }

  // ── 깐부 프로필 (기본 비공개) ──
  async function saveKkanbuProfile({ viewerKey, ...input } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const clean = cleanProfileInput(input);
    const myHash = hashViewer(viewerKey);
    const publicId = `kp-${myHash.slice(0, 12)}`;
    const handle = viewerHandle(viewerKey);
    const stamp = new Date(now()).toISOString();
    return withFallback("saveKkanbuProfile", async () => {
      const [row] = (await rest.upsert(TABLES.kkanbu, {
        viewer_hash: myHash,
        public_id: publicId,
        handle,
        is_public: clean.isPublic,
        bgti_code: clean.bgtiCode,
        concept_tier_level: clean.conceptTierLevel,
        manner_tags: clean.mannerTags,
        mic_on: clean.micOn,
        away_status: clean.awayStatus,
        style_tag: clean.styleTag,
        play_time: clean.playTime,
        intro: clean.intro,
        updated_at: stamp,
      }, "viewer_hash")) || [];
      if (!row) throw new Error("upsert_empty");
      return { ok: true, profile: viewProfile(rowToProfile(row), viewerKey) };
    }, () => {
      const p = { publicId, handle, ...clean, updatedAt: stamp };
      extras.profiles.set(myHash, p);
      return { ok: true, profile: viewProfile(p, viewerKey) };
    });
  }

  async function getKkanbuProfile({ viewerKey } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const myHash = hashViewer(viewerKey);
    return withFallback("getKkanbuProfile", async () => {
      const rows = (await rest.select(TABLES.kkanbu, [["select", "*"], ["viewer_hash", `eq.${myHash}`], ["limit", "1"]])) || [];
      return { ok: true, profile: rows[0] ? viewProfile(rowToProfile(rows[0]), viewerKey) : null };
    }, () => {
      const p = extras.profiles.get(myHash);
      return { ok: true, profile: p ? viewProfile(p, viewerKey) : null };
    });
  }

  async function listPublicKkanbu({ viewerKey = "" } = {}) {
    const myHandle = isValidViewerKey(viewerKey) ? viewerHandle(viewerKey) : "";
    const since = new Date(now() - KKANBU_FRESH_DAYS * 86_400_000).toISOString();
    return withFallback("listPublicKkanbu", async () => {
      const rows = (await rest.select(TABLES.kkanbu, [
        ["select", "public_id,handle,is_public,bgti_code,concept_tier_level,manner_tags,mic_on,away_status,style_tag,play_time,intro,updated_at"],
        ["is_public", "eq.true"],
        ["updated_at", `gt.${since}`],
        ["order", "updated_at.desc"],
        ["limit", String(KKANBU_PUBLIC_MAX)],
      ])) || [];
      return { ok: true, items: rows.map(rowToProfile).filter((p) => p.handle !== myHandle).map(profileToFeedItem) };
    }, () => {
      const items = [...extras.profiles.values()]
        .filter((p) => p.isPublic && p.handle !== myHandle && String(p.updatedAt) > since)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, KKANBU_PUBLIC_MAX)
        .map(profileToFeedItem);
      return { ok: true, items };
    });
  }

  // ── 퀴즈 통계 (정답 여부는 서버가 채점) ──
  async function recordQuizAttempt({ viewerKey, questionId, choiceIndex, elapsedMs } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const qid = String(questionId || "");
    const q = BRIEFING_SEED_QUESTIONS.find((x) => x.id === qid);
    if (!q) return { ok: false, error: "question_not_found" };
    const idx = Math.trunc(Number(choiceIndex));
    const ms = Math.max(0, Math.min(600_000, Math.trunc(Number(elapsedMs)) || 0));
    const graded = gradeBriefingAnswer(qid, Number.isInteger(idx) ? idx : -1, ms, 3000, false);
    const isCorrect = graded.ok && graded.isCorrect === true;
    const myHash = hashViewer(viewerKey);
    return withFallback("recordQuizAttempt", async () => {
      await rest.rpc(RPCS.recordQuiz, {
        p_viewer_hash: myHash,
        p_question_id: qid,
        p_map_key: q.mapKey,
        p_correct: isCorrect,
        p_elapsed_ms: ms,
      });
      return { ok: true, questionId: qid, isCorrect };
    }, () => {
      const mine = extras.stats.get(myHash) || new Map();
      const row = mine.get(qid) || { questionId: qid, mapKey: q.mapKey, attempts: 0, correct: 0, bestMs: null };
      row.attempts += 1;
      if (isCorrect) {
        row.correct += 1;
        row.bestMs = row.bestMs == null ? ms : Math.min(row.bestMs, ms);
      }
      mine.set(qid, row);
      extras.stats.set(myHash, mine);
      const g = extras.global.get(qid) || { attempts: 0, correct: 0 };
      g.attempts += 1;
      if (isCorrect) g.correct += 1;
      extras.global.set(qid, g);
      return { ok: true, questionId: qid, isCorrect };
    });
  }

  function globalView(rows) {
    const out = {};
    for (const r of rows) {
      if (!r.attempts) continue;
      out[r.questionId] = { attempts: r.attempts, accuracyPct: Math.round((r.correct / r.attempts) * 100) };
    }
    return out;
  }

  async function getStats({ viewerKey = "" } = {}) {
    const myHash = isValidViewerKey(viewerKey) ? hashViewer(viewerKey) : "";
    return withFallback("getStats", async () => {
      let mineRows = [];
      if (myHash) {
        const rows = (await rest.select(TABLES.stats, [
          ["select", "question_id,map_key,attempts,correct_count,best_ms"],
          ["viewer_hash", `eq.${myHash}`],
          ["limit", "200"],
        ])) || [];
        mineRows = rows.map((r) => ({
          questionId: r.question_id, mapKey: r.map_key, attempts: Number(r.attempts) || 0, correct: Number(r.correct_count) || 0, bestMs: r.best_ms,
        }));
      }
      const g = (await rest.rpc(RPCS.quizGlobal, {})) || [];
      const globalRows = g.map((r) => ({ questionId: r.question_id, attempts: Number(r.attempts) || 0, correct: Number(r.correct_count) || 0 }));
      return { ok: true, mine: summarizeStats(mineRows), global: globalView(globalRows) };
    }, () => {
      const mineRows = myHash && extras.stats.has(myHash) ? [...extras.stats.get(myHash).values()] : [];
      const globalRows = [...extras.global.entries()].map(([questionId, v]) => ({ questionId, ...v }));
      return { ok: true, mine: summarizeStats(mineRows), global: globalView(globalRows) };
    });
  }

  // ── Phase 4: 계정·데이터 삭제 (Apple 5.1.1(v) · Google Play 데이터 보안 · 앱 안에서 원클릭) ──
  //   이 기기 열쇠가 남긴 글 · 댓글 · 공감 · 신고 · 깐부 프로필 · 퀴즈 통계를 Supabase 와 메모리 양쪽에서 지운다.
  //   Supabase 삭제가 실패하면 성공으로 속이지 않는다(ok:false · error:"erase_retry") — 메모리 쪽은 이미 지운 상태로 둔다.
  async function eraseViewerData({ viewerKey } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const myHash = hashViewer(viewerKey);
    const local = mem.eraseViewer({ viewerKey });
    const erased = { ...(local.ok ? local.erased : {}), profile: extras.profiles.delete(myHash) ? 1 : 0, stats: 0 };
    if (extras.stats.has(myHash)) {
      erased.stats = extras.stats.get(myHash).size;
      extras.stats.delete(myHash);
    }
    if (!rest) return { ok: true, storage: "memory", erased };
    try {
      const count = (rows) => (Array.isArray(rows) ? rows.length : 0);
      // 글을 지우면 그 글의 댓글 · 공감은 FK ON DELETE CASCADE 로 함께 지워진다
      erased.posts += count(await rest.remove(TABLES.posts, [["author_hash", `eq.${myHash}`]]));
      erased.comments += count(await rest.remove(TABLES.comments, [["author_hash", `eq.${myHash}`]]));
      erased.likes += count(await rest.remove(TABLES.likes, [["viewer_hash", `eq.${myHash}`]]));
      erased.reports += count(await rest.remove(TABLES.reports, [["reporter_hash", `eq.${myHash}`]]));
      erased.profile += count(await rest.remove(TABLES.kkanbu, [["viewer_hash", `eq.${myHash}`]]));
      erased.stats += count(await rest.remove(TABLES.stats, [["viewer_hash", `eq.${myHash}`]]));
      return { ok: true, storage: "supabase", erased };
    } catch (err) {
      warn("eraseViewerData", err);
      return { ok: false, error: "erase_retry", storage: "supabase" };
    }
  }

  return {
    mode: rest ? "supabase" : "memory",
    eraseViewerData,
    community: mem,
    listPosts,
    getPost,
    createPost,
    toggleLike,
    addComment,
    report,
    removeOwnPost,
    saveKkanbuProfile,
    getKkanbuProfile,
    listPublicKkanbu,
    recordQuizAttempt,
    getStats,
    isSampleId: sampleId,
  };
}

module.exports = {
  TABLES,
  RPCS,
  hashViewer,
  isPostId,
  createSupabaseRest,
  createPubgAppLiveStore,
  cleanProfileInput,
  summarizeStats,
};
