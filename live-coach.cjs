// live-coach.cjs — 유비서 실시간 화면코칭 AI 트레이너 서버(/api/live-coach/* · 설계서 v2.0 Option B · DDL §114)
//
//   화면 캡처와 60fps 계산은 전부 수강생 브라우저가 한다. 서버는 세트가 끝날 때 실측 JSON + 4분할 시트 1장만 받는다.
//   판정은 결정론이다 — 로컬 CV 수치를 data/drills/*.json 의 faultCatalog 조건식에 넣어 멘트를 고른다.
//   Gemini 2.5 Flash 는 시트가 진짜 훈련 화면인지(screen_state · confidence)만 확인한다. 확신이 0.78 밑이면 말하지 않는다.
//
//   동시 100명 가드
//     · 세션 시간은 메모리에서 깎고 DB 에는 30초마다 묶어 쓴다(일시정지 · 종료 · 종료 신호 때는 바로 쓴다)
//     · 하트비트가 12초 넘게 끊기면 마지막 하트비트 시각에서 멈춘 것으로 본다(끊긴 시간은 깎지 않는다)
//     · 티켓별 Vision 상한(25 · 120 · 240) · 절대 만료 시각 · 계정당 열린 세션 1개 · 새 탭이 잡으면 옛 탭은 409
//     · 동시 세션이 상한(기본 120)을 넘으면 무료 체험만 줄을 선다(포인트 · 운영진은 바로 들어간다)
//     · LIVE_COACH_ENABLED=1 이 아니면 전부 닫혀 있다(기본 닫힘) · ops_state 'live_coach:killswitch' 로도 끈다
//
//   정산 무오염 — 이 파일과 live-coach-billing.cjs 가 쓰는 표는 training_* · ai_point_usages 뿐이다.
//   payments · lesson_sessions 는 읽지도 쓰지도 않는다.
//
//   응답 키는 수강생 앱 guard.ts 의 금지 어간(fee · amount · price · payment · student · discord · name · memo · net …)을 피한다.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createBilling, TIERS } = require("./live-coach-billing.cjs");
const { createVoice, hasBannedWord } = require("./live-coach-voice.cjs");

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_TIMEOUT_MS = 6_000;
const CONFIDENCE_GATE = 0.78;            // 이 밑이면 침묵(Silence-on-Doubt)
const CV_ONLY_GATE = 0.85;               // Vision 확인이 없을 때는 로컬 CV 확신을 더 높게 요구한다
const HEARTBEAT_MS = 5_000;
const DISCONNECT_MS = 12_000;
const FLUSH_MS = 30_000;
const SWEEP_MS = 5_000;
const READY_TTL_MS = 10 * 60_000;        // 시작만 누르고 화면 공유를 안 한 세션
const PAUSE_GRACE_MS = 30 * 60_000;      // 절대 만료 = 시작 + 총 시간 + 일시정지 여유
const DONE_KEEP_MS = 2 * 3600_000;
const COACH_COOLDOWN_MS = 4_500;
const SAME_FAULT_LIMIT = 3;
const DEFAULT_MAX_ACTIVE = 120;
const DEFAULT_DAILY_FREE_CAP_KRW = 50_000;
const QUEUE_STALE_MS = 20_000;
const QUEUE_RETRY_MS = 5_000;
const SHEET_MAX_CHARS = 200_000;
const SHEET_RE = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/;
const TOKEN_RE = /^LCS_[A-F0-9]{24}$/;
const OK_SCREENS = new Set(["IN_DRILL", "RESULT_MODAL"]);
const VISION_KRW = 0.77;
const TTS_KRW_PER_CHAR = 0.116;
const SESSION_TABLE = "training_sessions";
const METRIC_TABLE = "training_metrics";
const DRILL_TABLE = "training_drills";

// ── 훈련 플러그인(data/drills/*.json) ──
function loadDrills(dir) {
  const d = dir || process.env.LIVE_COACH_DRILLS_DIR || path.join(__dirname, "data", "drills");
  const out = new Map();
  let files = [];
  try { files = fs.readdirSync(d).filter((f) => /^[0-9a-z_]+\.json$/.test(f)).sort(); } catch { return out; }
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
      if (!j || typeof j.drillId !== "string" || j.drillId !== path.basename(f, ".json")) continue;
      if (!Array.isArray(j.faultCatalog) || !j.cvPipeline || !j.titleKo) continue;
      out.set(j.drillId, j);
    } catch (e) { console.error(`[live-coach] 훈련 파일을 못 읽었다 ${f}: ${e.message}`); }
  }
  return out;
}

// ── 조건식 평가기(eval 없음) — 식별자 · 숫자 · true/false · 비교 · && · || · 괄호 · 단항 - 만 받는다 ──
function tokenize(src) {
  const re = /\s*(===|!==|>=|<=|&&|\|\||[()<>!-]|\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*)/y;
  const out = []; let m; re.lastIndex = 0;
  const s = String(src);
  while (re.lastIndex < s.length) {
    if (/^\s*$/.test(s.slice(re.lastIndex))) break;
    m = re.exec(s);
    if (!m) throw new Error("bad_condition");
    out.push(m[1]);
  }
  return out;
}
function evalCondition(src, ctx) {
  let toks;
  try { toks = tokenize(src); } catch { return false; }
  let i = 0;
  const peek = () => toks[i], take = () => toks[i++];
  function primary() {
    const t = take();
    if (t === undefined) throw new Error("eof");
    if (t === "(") { const v = orExpr(); if (take() !== ")") throw new Error("paren"); return v; }
    if (t === "-") { const v = primary(); return typeof v === "number" ? -v : NaN; }
    if (t === "!") return !primary();
    if (/^\d/.test(t)) return Number(t);
    if (t === "true") return true;
    if (t === "false") return false;
    if (/^[A-Za-z_]/.test(t)) return Object.prototype.hasOwnProperty.call(ctx, t) ? ctx[t] : undefined;
    throw new Error("token");
  }
  function cmp() {
    const a = primary();
    const op = peek();
    if (!["===", "!==", ">=", "<=", ">", "<"].includes(op)) return a;
    take();
    const b = primary();
    if (a === undefined || b === undefined || a === null || b === null) return false;   // 모르는 값은 조건을 만족시키지 않는다
    if (typeof a === "number" && Number.isNaN(a)) return false;
    if (typeof b === "number" && Number.isNaN(b)) return false;
    switch (op) {
      case "===": return a === b;
      case "!==": return a !== b;
      case ">=": return a >= b;
      case "<=": return a <= b;
      case ">": return a > b;
      default: return a < b;
    }
  }
  function andExpr() { let v = cmp(); while (peek() === "&&") { take(); const r = cmp(); v = !!v && !!r; } return v; }
  function orExpr() { let v = andExpr(); while (peek() === "||") { take(); const r = andExpr(); v = !!v || !!r; } return v; }
  try {
    const v = orExpr();
    if (i !== toks.length) return false;
    return v === true;
  } catch { return false; }
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round = (v, d = 0) => { const k = 10 ** d; return Math.round(v * k) / k; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function pt(v) {
  return Array.isArray(v) && v.length === 2 && num(v[0]) !== null && num(v[1]) !== null ? [round(v[0], 1), round(v[1], 1)] : null;
}

// 브라우저가 보낸 실측 JSON 을 받아들일 칸만 추린다(모르는 칸은 버린다)
function normalizeCv(raw) {
  const cv = raw && typeof raw === "object" ? raw : {};
  const o = {};
  for (const k of ["captureFps", "shotsDetected", "verticalJump1to2Px", "avgStep2to10Px", "jumpRatio1to2", "horizSpreadPx",
    "pullReactionMs", "lateHorizSpreadPx", "lateDriftPx", "hits", "accuracyPct", "overshootPx", "remainSec",
    "steppingRatio", "underLeadPx", "onTargetPct", "confidence"]) {
    const v = num(cv[k]); if (v !== null) o[k] = v;
  }
  for (const k of ["shot1Px", "shot2Px"]) { const p = pt(cv[k]); if (p) o[k] = p; }
  if (Array.isArray(cv.trail)) o.trail = cv.trail.slice(0, 42).map(pt).filter(Boolean);
  if (typeof cv.audioConfirmed === "boolean") o.audioConfirmed = cv.audioConfirmed;
  if (typeof cv.stanceDetected === "string") o.stanceDetected = cv.stanceDetected.slice(0, 16).replace(/[^a-z_]/gi, "");
  if (o.shot1Px && o.shot2Px) o.shot2HigherThanShot1 = o.shot2Px[1] < o.shot1Px[1];
  return o;
}
// 훈련 파일의 ranges 밖이면 그 세트는 말하지 않는다(환각 방어 — accuracy > 100 같은 값)
function inRange(drill, cv) {
  const ranges = drill.ranges || {};
  for (const [k, r] of Object.entries(ranges)) {
    if (cv[k] === undefined) continue;
    if (!Array.isArray(r) || cv[k] < r[0] || cv[k] > r[1]) return false;
  }
  for (const p of [cv.shot1Px, cv.shot2Px]) if (p && (p[0] < 0 || p[0] > 384 || p[1] < 0 || p[1] > 384)) return false;
  return true;
}
function requiredPresent(drill, cv) {
  const mode = drill.cvPipeline.mode;
  if (mode === "RECOIL_60FPS_ALIGNED_DIFF" || mode === "SPRAY_30_HULL_60FPS") {
    return !!(cv.shot1Px && cv.shot2Px) && cv.jumpRatio1to2 !== undefined && cv.shotsDetected !== undefined;
  }
  if (mode === "AIMLAB_OCR_AND_FLICK_60FPS") return cv.hits !== undefined && cv.accuracyPct !== undefined;
  if (mode === "TRACKING_FLOW_60FPS") return cv.steppingRatio !== undefined && cv.onTargetPct !== undefined;
  return false;
}
function fillTemplate(tpl, ctx) {
  return String(tpl || "").replace(/\{([A-Za-z0-9_]+)\}/g, (_, k) => {
    const v = ctx[k];
    if (typeof v !== "number") return "";
    return String(Math.abs(v) >= 10 ? Math.round(v) : round(v, 1));
  });
}
// 실측 수치 → 멘트 한 줄(결정론). faultCatalog 는 위에서부터 처음 맞는 조건 하나만 쓴다.
function judge(drill, cv, setNo) {
  const ctx = { ...cv, setNo };
  delete ctx.shot1Px; delete ctx.shot2Px; delete ctx.trail;
  for (const f of drill.faultCatalog) {
    if (!evalCondition(f.condition, ctx)) continue;
    const dynamic = f.dynamicTemplate && evalCondition(f.dynamicTtsWhen || "false", ctx) ? fillTemplate(f.dynamicTemplate, ctx) : "";
    return { faultCode: f.code, subtitle: f.prebakedSubtitle, cueFile: f.prebakedCueFile, dynamicLine: dynamic, good: /^(GOOD|OK)_/.test(f.code) };
  }
  return { faultCode: "NONE", subtitle: drill.fallbackSubtitle || "", cueFile: drill.fallbackCueFile || null, dynamicLine: "", good: false };
}

// ── Vision 확인(Gemini 2.5 Flash 구조화 출력) — 시트가 훈련 화면인지와 확신도만 묻는다 ──
async function inspectSheet({ apiKey, fetchImpl, drill, cv, sheetB64 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GEMINI_TIMEOUT_MS);
  try {
    const prompt = [
      "배틀그라운드 훈련장 화면을 60fps 로 잘라 만든 2x2 시트다(좌상 F0 발사 전 · 우상 F1 1발 직후 · 좌하 F2 2발 직후 · 우하 마지막 탄착군, ①② 표식은 로컬 CV 가 찍은 1발 · 2발 자리).",
      "너는 탄흔 순서를 추측하지 않는다. 아래 실측값이 시트와 어긋나지 않는지만 본다.",
      `훈련: ${drill.titleKo} · 실측: ${JSON.stringify({ shots: cv.shotsDetected, shot1Px: cv.shot1Px, shot2Px: cv.shot2Px, jumpRatio: cv.jumpRatio1to2 })}`,
      "screen_state — IN_DRILL(훈련장에서 벽 · 표적을 보고 있다) · RESULT_MODAL(결과 창) · LOBBY · BLACK(검은 화면) · OTHER 중 하나.",
      "confidence — 이 시트가 실측값과 맞는 진짜 훈련 화면이라는 확신 0~1. 흐리거나 다른 화면이면 낮게 준다.",
      "markers_consistent — ①② 표식 자리에 실제로 새 탄흔이 보이면 true.",
    ].join("\n");
    const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType: "image/jpeg", data: sheetB64 } }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              screen_state: { type: "STRING", enum: ["IN_DRILL", "RESULT_MODAL", "LOBBY", "BLACK", "OTHER"] },
              confidence: { type: "NUMBER" },
              markers_consistent: { type: "BOOLEAN" },
            },
            required: ["screen_state", "confidence", "markers_consistent"],
          },
          temperature: 0,
          maxOutputTokens: 120,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
    if (!r.ok) return { error: `http_${r.status}` };
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const j = JSON.parse(text);
    const confidence = num(j.confidence);
    if (confidence === null || confidence < 0 || confidence > 1 || typeof j.screen_state !== "string") return { error: "bad_shape" };
    return { screenState: j.screen_state, confidence, markersConsistent: j.markers_consistent === true };
  } catch (e) {
    return { error: e.name === "AbortError" ? "timeout" : "failed" };
  } finally { clearTimeout(timer); }
}

// ── 성적표(세션 종료 시 서버가 계산) ──
const lerpScore = (v, best, worst) => Math.round(clamp(100 - ((v - best) / (worst - best)) * 80, 20, 100));
function buildReport(session, drills) {
  const sets = session.sets.filter((s) => s.counted);
  const recoil = sets.filter((s) => s.cv.jumpRatio1to2 !== undefined);
  const out = {
    reportCode: session.reportCode,
    drillTitle: drills.get(session.drillId)?.titleKo || "",
    setsCounted: sets.length,
    usedMs: session.totalMs - session.remainingMs,
    grade: null, radarScores: null, bestFirstShotRatio: null, firstShotRatioFrom: null, bestPullReactionMs: null,
    pullReactionMsFrom: null, bestHorizSpreadPx: null, passed: false, nextStep: "lesson", coachTip: "", directorBriefing: "",
    timeline: session.sets.slice(-40).map((s) => ({ setNo: s.setNo, atMs: s.atMs, coachTip: s.coachTip, faultCode: s.faultCode, silent: s.silent })),
  };
  if (!recoil.length) {
    out.coachTip = "이번엔 기록된 세트가 없어. 훈련장 벽 앞에서 10발씩 쏘면 바로 잡아 줄게.";
    return out;
  }
  const bench = drills.get(recoil[0].drillId)?.muriBenchmark || {};
  const goal = bench.goalJumpRatio || 1.35, reactGoal = bench.targetPullReactionMs || 95, spreadGoal = bench.maxHorizSpreadPx || 28;
  const ratios = recoil.map((s) => Math.abs(s.cv.jumpRatio1to2));
  const reacts = recoil.map((s) => s.cv.pullReactionMs).filter((v) => v !== undefined);
  const spreads = recoil.map((s) => s.cv.horizSpreadPx).filter((v) => v !== undefined);
  const best = Math.min(...ratios), bestReact = reacts.length ? Math.min(...reacts) : null, bestSpread = spreads.length ? Math.min(...spreads) : null;
  const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const sd = Math.sqrt(ratios.reduce((a, b) => a + (b - mean) ** 2, 0) / ratios.length);
  const radar = {
    firstShot: lerpScore(best, 1.25, 2.5),
    reaction: bestReact === null ? 50 : lerpScore(bestReact, 95, 220),
    horizontal: bestSpread === null ? 50 : lerpScore(bestSpread, 18, 70),
    steadiness: ratios.length < 2 ? 50 : lerpScore(sd, 0.08, 0.6),
  };
  const avg = (radar.firstShot + radar.reaction + radar.horizontal + radar.steadiness) / 4;
  out.radarScores = radar;
  out.grade = avg >= 88 ? "S" : avg >= 75 ? "A" : avg >= 60 ? "B" : "C";
  out.bestFirstShotRatio = round(best, 2);
  out.firstShotRatioFrom = round(ratios[0], 2);
  out.bestPullReactionMs = bestReact === null ? null : Math.round(bestReact);
  out.pullReactionMsFrom = reacts.length ? Math.round(reacts[0]) : null;
  out.bestHorizSpreadPx = bestSpread === null ? null : Math.round(bestSpread);
  out.passed = best <= goal && (bestReact === null || bestReact <= reactGoal) && (bestSpread === null || bestSpread <= spreadGoal);
  out.nextStep = out.passed ? "direct" : "lesson";
  out.coachTip = out.passed
    ? `초탄 점프 ${out.bestFirstShotRatio}배까지 붙였어. 사격장 기초는 넘겼으니까 이제 인게임 판단을 배울 차례야.`
    : `초탄 점프 ${out.firstShotRatioFrom}배에서 ${out.bestFirstShotRatio}배까지 왔어. ${goal}배 안쪽이 목표니까 같은 훈련을 한 번 더 하자.`;
  out.directorBriefing = `[60fps 실측] 초탄 점프비 ${out.firstShotRatioFrom}x→${out.bestFirstShotRatio}x`
    + (out.bestPullReactionMs === null ? "" : ` · 손목 반응 ${out.bestPullReactionMs}ms`)
    + (out.bestHorizSpreadPx === null ? "" : ` · 좌우 ${out.bestHorizSpreadPx}px`)
    + ` · ${recoil.length}세트 · ${out.passed ? "피지컬 기준 통과" : "피지컬 기준 미달"}`;
  return out;
}

function maskName(n) {
  const s = [...String(n || "").trim()];
  if (!s.length) return "수강생";
  if (s.length === 1) return s[0] + "*";
  return s[0] + "*".repeat(Math.min(4, s.length - 1));
}
const kstDay = (t) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);

function mountLiveCoach(app, deps = {}) {
  const now = deps.now || Date.now;
  const fetchImpl = deps.fetchImpl || fetch;
  const getUser = deps.getUser || (() => null);
  const limit = deps.limit || (() => (_q, _s, n) => n());
  const getGeminiKey = () => (deps.geminiApiKey !== undefined ? deps.geminiApiKey : process.env.GEMINI_API_KEY || "");
  const envEnabled = () => (deps.enabled !== undefined ? !!deps.enabled : process.env.LIVE_COACH_ENABLED === "1");
  const maxActive = Math.max(1, Number(deps.maxActive ?? process.env.MAX_ACTIVE_COACH_SESSIONS ?? DEFAULT_MAX_ACTIVE) || DEFAULT_MAX_ACTIVE);
  const dailyFreeCap = Math.max(0, Number(deps.dailyFreeCapKrw ?? process.env.LIVE_COACH_DAILY_FREE_CAP_KRW ?? DEFAULT_DAILY_FREE_CAP_KRW));
  const drills = loadDrills(deps.drillsDir);

  const hasSb = !!(deps.sbSelect && deps.sbInsert && deps.sbPatch) && (deps.forceDb || !!process.env.SUPABASE_URL);
  const db = hasSb ? { select: deps.sbSelect, insert: deps.sbInsert, patch: deps.sbPatch, upsert: deps.sbUpsert } : null;
  const voice = deps.voice || createVoice({ fetchImpl, elevenLabsApiKey: deps.elevenLabsApiKey });
  const billing = deps.billing || createBilling({ now, db, remainingPoints: deps.remainingPoints, findStudentRow: deps.findStudentRow });

  const sessions = new Map();     // sessionToken → 세션
  const openByUser = new Map();   // user id → sessionToken(ready · active · paused)
  const waiting = new Map();      // user id → { at, seen }
  const freeSpend = new Map();    // KST 날짜 → 그날 무료 체험 추정 원가 합
  const stat = { started: 0, completed: 0, analyzed: 0, silenced: 0, visionCalls: 0, visionErrors: 0, queued: 0, superseded: 0, flushes: 0, flushErrors: 0 };
  let kill = { at: 0, on: false };
  let schema = { at: 0, ok: !db };
  let drillsSynced = false;

  // ── 킬스위치 ──
  async function isOpen() {
    if (!envEnabled()) return false;
    if (deps.opsGet && now() - kill.at > 30_000) {
      kill.at = now();
      try { const v = await deps.opsGet("live_coach:killswitch"); kill.on = !!(v && (v === true || v.on === true)); } catch { /* 못 읽으면 종전 값 유지 */ }
    }
    return !kill.on;
  }
  async function schemaReady() {
    if (!db) return true;
    if (schema.ok || now() - schema.at < 60_000) return schema.ok;
    schema.at = now();
    try {
      await Promise.all([
        db.select(SESSION_TABLE, "select=id&limit=0"), db.select("training_tickets", "select=id&limit=0"),
        db.select("ai_point_usages", "select=id&limit=0"), db.select(METRIC_TABLE, "select=id&limit=0"),
        db.select(DRILL_TABLE, "select=drill_id&limit=0"),
      ]);
      schema.ok = true;
    } catch { schema.ok = false; }
    return schema.ok;
  }
  async function syncDrills() {
    if (!db || drillsSynced) return;
    for (const d of drills.values()) {
      const row = { drill_id: d.drillId, version: d.version || "2.0.0", title_ko: d.titleKo, recommended_sec: d.recommendedSec || 300, benchmark_json: d.muriBenchmark || {}, enabled: d.enabled !== false, updated_at: new Date(now()).toISOString() };
      if (db.upsert) await db.upsert(DRILL_TABLE, row, "drill_id");
      else { const had = await db.select(DRILL_TABLE, `select=drill_id&drill_id=eq.${d.drillId}&limit=1`); if (!had.length) await db.insert(DRILL_TABLE, row); }
    }
    drillsSynced = true;
  }

  const openCount = () => { let n = 0; for (const s of sessions.values()) if (s.status === "ready" || s.status === "active" || s.status === "paused") n++; return n; };
  const publicDrill = (d) => ({
    drillId: d.drillId, order: d.order, titleKo: d.titleKo, badge: d.badge, summaryKo: d.summaryKo || "",
    recommendedSec: d.recommendedSec, ready: d.clientReady === true && d.enabled !== false,
    cvPipeline: d.cvPipeline, benchmark: d.muriBenchmark || {},
  });
  const view = (s) => ({
    sessionToken: s.token, epoch: s.epoch, status: s.status, pauseReason: s.pauseReason || null, tier: s.tier, drillId: s.drillId,
    totalMs: s.totalMs, remainingMs: Math.max(0, Math.round(s.remainingMs)), visionLeft: Math.max(0, s.visionCap - s.visionCalls),
    setsDone: s.sets.length, heartbeatMs: HEARTBEAT_MS, serverNow: now(),
  });

  function dbRow(s) {
    return {
      status: s.status === "ready" ? "ready" : s.status, pause_reason: s.pauseReason || null, remaining_ms: Math.max(0, Math.round(s.remainingMs)),
      session_epoch: s.epoch, started_at: s.startedAt ? new Date(s.startedAt).toISOString() : null,
      last_heartbeat_at: s.lastBeatAt ? new Date(s.lastBeatAt).toISOString() : null,
      hard_expires_at: s.hardExpiresAt ? new Date(s.hardExpiresAt).toISOString() : null,
      completed_at: s.completedAt ? new Date(s.completedAt).toISOString() : null,
      vision_calls: s.visionCalls, tts_chars_dynamic: s.ttsChars, tts_cues_prebaked: s.cuesPrebaked, est_cost_krw: Math.round(s.estCostKrw),
      overall_grade: s.report?.grade || null, radar_scores: s.report?.radarScores || null,
      summary_json: s.report ? { bestFirstShotRatio: s.report.bestFirstShotRatio, bestPullReactionMs: s.report.bestPullReactionMs, setsCounted: s.report.setsCounted, passed: s.report.passed } : null,
      director_briefing: s.report?.directorBriefing || null,
    };
  }
  async function flushOne(s) {
    if (!db || !s.dbId || !s.dirty) return;
    s.dirty = false;
    try { await db.patch(SESSION_TABLE, `id=eq.${s.dbId}`, dbRow(s)); stat.flushes++; }
    catch (e) { s.dirty = true; stat.flushErrors++; console.error(`[live-coach] 세션 기록 실패 #${s.dbId}: ${String(e.message).slice(0, 120)}`); }
  }
  async function flushAll() { await Promise.all([...sessions.values()].map(flushOne)); }

  function finish(s, status, reason) {
    if (s.status === "completed" || s.status === "aborted") return;
    const began = !!s.startedAt;
    s.status = status; s.pauseReason = reason || null; s.completedAt = now(); s.dirty = true;
    if (openByUser.get(s.userId) === s.token) openByUser.delete(s.userId);
    if (began) {
      s.report = buildReport(s, drills);
      stat.completed++;
      billing.markConsumed(s.ticketId).catch((e) => console.error(`[live-coach] 티켓 소진 기록 실패: ${e.message}`));
    } else {
      billing.markAvailable(s.ticketId).catch(() => {});   // 시작도 안 한 세션 — 티켓은 그대로 남긴다
    }
    flushOne(s);
  }

  // 시간 깎기 — 살아 있는 동안만 깎고, 12초 넘게 끊겼으면 마지막 하트비트에서 멈춘 것으로 본다
  function tally(s) {
    const t = now();
    if (s.status === "active") {
      const gap = t - s.lastBeatAt;
      if (gap > DISCONNECT_MS) { s.status = "paused"; s.pauseReason = "disconnect"; }
      else s.remainingMs -= Math.max(0, gap);
      s.lastBeatAt = t; s.dirty = true;
      if (s.remainingMs <= 0) { s.remainingMs = 0; finish(s, "completed", "time_up"); }
    }
    if ((s.status === "active" || s.status === "paused") && s.hardExpiresAt && t >= s.hardExpiresAt) finish(s, "completed", "hard_timeout");
    return s;
  }

  function sweep() {
    const t = now();
    for (const s of sessions.values()) {
      if (s.status === "active") {
        if (t - s.lastBeatAt > DISCONNECT_MS) { s.status = "paused"; s.pauseReason = "disconnect"; s.dirty = true; flushOne(s); }
        else if (s.remainingMs - (t - s.lastBeatAt) <= 0) tally(s);
      }
      if ((s.status === "active" || s.status === "paused") && s.hardExpiresAt && t >= s.hardExpiresAt) finish(s, "completed", "hard_timeout");
      if (s.status === "ready" && t - s.createdAt > READY_TTL_MS) finish(s, "aborted", "never_began");
      if ((s.status === "completed" || s.status === "aborted") && t - (s.completedAt || t) > DONE_KEEP_MS) sessions.delete(s.token);
    }
    for (const [u, w] of waiting) if (t - w.seen > QUEUE_STALE_MS) waiting.delete(u);
  }
  const timers = [];
  if (deps.timers !== false) {
    timers.push(setInterval(sweep, SWEEP_MS), setInterval(() => { flushAll().catch(() => {}); }, FLUSH_MS));
    for (const t of timers) if (t.unref) t.unref();
  }

  function newSession(user, ticket, drillId) {
    const T = TIERS[ticket.tier];
    const token = "LCS_" + crypto.randomBytes(12).toString("hex").toUpperCase();
    const s = {
      token, dbId: null, ticketId: ticket.id, userId: user.id, nameMasked: maskName(user.name), drillId, tier: ticket.tier,
      status: "ready", pauseReason: null, totalMs: T.durationSec * 1000, remainingMs: T.durationSec * 1000, epoch: 1,
      createdAt: now(), startedAt: null, lastBeatAt: null, hardExpiresAt: null, completedAt: null,
      visionCap: T.visionCap, visionCalls: 0, ttsChars: 0, cuesPrebaked: 0, estCostKrw: 0,
      lastCoachAt: 0, lastFault: null, sameFault: 0, setNoByDrill: {}, sets: [], report: null, dirty: false,
      reportCode: "LCR_" + crypto.randomBytes(5).toString("hex").toUpperCase(),
    };
    sessions.set(token, s); openByUser.set(user.id, token);
    return s;
  }

  // 재기동 뒤 DB 에 남은 열린 세션을 다시 올린다(멈춘 상태로) — 남은 시간은 마지막으로 쓴 값이다
  async function rehydrate(userId) {
    if (!db) return null;
    try {
      const rows = await db.select(SESSION_TABLE, `select=id,session_token,ticket_id,primary_drill_id,status,remaining_ms,total_ms,session_epoch,started_at,hard_expires_at,vision_calls,tts_chars_dynamic,tts_cues_prebaked,est_cost_krw&discord_id=eq.${encodeURIComponent(userId)}&status=in.(active,paused)&limit=1`);
      const r = rows[0];
      if (!r || sessions.has(r.session_token)) return r ? sessions.get(r.session_token) : null;
      const tk = (await db.select("training_tickets", `select=id,tier&id=eq.${r.ticket_id}&limit=1`))[0];
      const T = TIERS[tk?.tier] || TIERS.TRIAL_3M;
      const s = {
        token: r.session_token, dbId: r.id, ticketId: r.ticket_id, userId, nameMasked: "", drillId: r.primary_drill_id, tier: T.tier,
        status: "paused", pauseReason: "disconnect", totalMs: r.total_ms, remainingMs: r.remaining_ms, epoch: r.session_epoch,
        createdAt: now(), startedAt: r.started_at ? Date.parse(r.started_at) : now(), lastBeatAt: now(),
        hardExpiresAt: r.hard_expires_at ? Date.parse(r.hard_expires_at) : now() + r.remaining_ms + PAUSE_GRACE_MS, completedAt: null,
        visionCap: T.visionCap, visionCalls: r.vision_calls || 0, ttsChars: r.tts_chars_dynamic || 0, cuesPrebaked: r.tts_cues_prebaked || 0, estCostKrw: r.est_cost_krw || 0,
        lastCoachAt: 0, lastFault: null, sameFault: 0, setNoByDrill: {}, sets: [], report: null, dirty: true,
        reportCode: "LCR_" + crypto.randomBytes(5).toString("hex").toUpperCase(),
      };
      sessions.set(s.token, s); openByUser.set(userId, s.token);
      return s;
    } catch { return null; }
  }
  async function findOpen(userId) {
    const tok = openByUser.get(userId);
    if (tok && sessions.has(tok)) return tally(sessions.get(tok));
    return rehydrate(userId);
  }

  // ── 공통 게이트 ──
  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      if (e && e.code && e.status) return res.status(e.status).json({ error: e.code, ...(e.pointsLeft !== undefined ? { pointsLeft: e.pointsLeft } : {}) });
      console.error("[live-coach]", e && e.message ? String(e.message).slice(0, 200) : e);
      res.status(500).json({ error: "server_error" });
    }
  };
  async function gate(req, res) {
    if (!(await isOpen())) { res.status(503).json({ error: "coach_closed" }); return null; }
    const user = getUser(req);
    if (!user) { res.status(401).json({ error: "login_required" }); return null; }
    return user;
  }
  // 세션 라우트 공통 — 본인 · 세대(epoch) 확인. 새 탭이 잡은 뒤의 옛 탭은 409 session_superseded
  async function own(req, res, { allowDone = false } = {}) {
    const user = await gate(req, res);
    if (!user) return null;
    const tok = String(req.params.token || "");
    const s = TOKEN_RE.test(tok) ? sessions.get(tok) : null;
    if (!s || s.userId !== user.id) { res.status(404).json({ error: "session_not_found" }); return null; }
    const epoch = Number(req.body?.epoch ?? req.query?.epoch);
    if (epoch !== s.epoch) { stat.superseded++; res.status(409).json({ error: "session_superseded" }); return null; }
    tally(s);
    if (!allowDone && (s.status === "completed" || s.status === "aborted")) { res.status(410).json({ error: "session_ended", ...view(s) }); return null; }
    return s;
  }

  const rlRead = limit("lc_read", 120, 60_000);
  const rlStart = limit("lc_start", 12, 60_000);
  const rlBeat = limit("lc_beat", 90, 60_000);
  const rlAnalyze = limit("lc_analyze", 40, 60_000);

  // 열려 있는지 · 훈련 목록 · 티켓 종류 · 대기열 — 로그인 없이 읽는다(키 · 원가는 싣지 않는다)
  app.get("/api/live-coach/config", rlRead, wrap(async (_req, res) => {
    const open = await isOpen();
    res.json({
      enabled: open,
      drills: [...drills.values()].filter((d) => d.enabled !== false).sort((a, b) => a.order - b.order).map(publicDrill),
      tiers: Object.values(TIERS).map((t) => ({ tier: t.tier, minutes: t.durationSec / 60, pointCost: t.points, wonLater: t.wonLater, open: t.tier === "TRIAL_3M" || billing.pointsOpen() })),
      queue: { active: openCount(), max: maxActive, waiting: waiting.size },
      voiceLive: voice.hasKey(),
    });
  }));

  // 내 열린 세션(새로고침 · 재접속 「이어하기」)
  app.get("/api/live-coach/session/current", rlRead, wrap(async (req, res) => {
    const user = await gate(req, res); if (!user) return;
    const s = await findOpen(user.id);
    if (!s || s.status === "completed" || s.status === "aborted") return res.json({ open: false });
    res.json({ open: true, ...view(s) });
  }));

  // 세션 시작 — 정원 확인 → 티켓 → 세션(ready). 시간은 begin 부터 흐른다.
  app.post("/api/live-coach/session/start", rlStart, wrap(async (req, res) => {
    const user = await gate(req, res); if (!user) return;
    const drillId = String(req.body?.drillId || ""), tier = String(req.body?.tier || "");
    const drill = drills.get(drillId);
    if (!drill || drill.enabled === false || drill.clientReady !== true) return res.status(400).json({ error: "bad_drill" });
    if (!TIERS[tier]) return res.status(400).json({ error: "bad_tier" });
    if (!(await schemaReady())) return res.status(503).json({ error: "schema_missing" });

    const had = await findOpen(user.id);
    if (had && (had.status === "active" || had.status === "paused")) return res.status(409).json({ error: "session_open", ...view(had) });
    if (had && had.status === "ready") finish(had, "aborted", "restarted");

    // 정원 — 무료 체험만 줄을 선다. 포인트 · 운영진은 바로 들어간다(Fast-Track)
    const fastTrack = tier !== "TRIAL_3M" || user.isStaff;
    if (!fastTrack) {
      const free = maxActive - openCount();
      const w = waiting.get(user.id);
      const order = [...waiting.keys()];
      const pos = w ? order.indexOf(user.id) + 1 : order.length + 1;
      if (free <= 0 || pos > free) {
        if (w) w.seen = now(); else { waiting.set(user.id, { at: now(), seen: now() }); stat.queued++; }
        return res.status(202).json({ queued: true, queuePosition: pos, retryAfterMs: QUEUE_RETRY_MS });
      }
      waiting.delete(user.id);
      const day = kstDay(now());
      if (dailyFreeCap > 0 && (freeSpend.get(day) || 0) + TIERS.TRIAL_3M.estCostKrw > dailyFreeCap) return res.status(429).json({ error: "free_cap_reached" });
    }

    const ticket = await billing.issue(user, tier);
    await syncDrills();
    const s = newSession(user, ticket, drillId);
    if (db) {
      const row = await db.insert(SESSION_TABLE, {
        session_token: s.token, ticket_id: ticket.id, discord_id: user.id, discord_name_masked: s.nameMasked,
        primary_drill_id: drillId, status: "ready", total_ms: s.totalMs, remaining_ms: s.remainingMs, session_epoch: 1,
      });
      s.dbId = row?.id || null;
    }
    stat.started++;
    res.json(view(s));
  }));

  // 다른 탭 · 새로고침이 세션을 이어받는다 — 세대를 올려 옛 탭을 끊는다
  app.post("/api/live-coach/session/:token/claim", rlStart, wrap(async (req, res) => {
    const user = await gate(req, res); if (!user) return;
    const s = sessions.get(String(req.params.token || ""));
    if (!s || s.userId !== user.id) return res.status(404).json({ error: "session_not_found" });
    tally(s);
    if (s.status === "completed" || s.status === "aborted") return res.status(410).json({ error: "session_ended" });
    s.epoch++;
    if (s.status === "active") { s.status = "paused"; s.pauseReason = "claimed"; }
    s.dirty = true; flushOne(s);
    res.json(view(s));
  }));

  // 프리플라이트 통과 → 시간이 흐르기 시작한다
  app.post("/api/live-coach/session/:token/begin", rlStart, wrap(async (req, res) => {
    const s = await own(req, res); if (!s) return;
    if (s.status === "ready") {
      const t = now();
      s.status = "active"; s.startedAt = t; s.lastBeatAt = t; s.hardExpiresAt = t + s.totalMs + PAUSE_GRACE_MS; s.dirty = true;
      if (s.tier === "TRIAL_3M") { const day = kstDay(t); freeSpend.set(day, (freeSpend.get(day) || 0) + TIERS.TRIAL_3M.estCostKrw); }
      await billing.markInUse(s.ticketId);
      await flushOne(s);
    }
    res.json(view(s));
  }));

  app.post("/api/live-coach/session/:token/heartbeat", rlBeat, wrap(async (req, res) => {
    const s = await own(req, res); if (!s) return;
    res.json(view(s));
  }));

  // 일시정지 — 사람이 누르거나(user), 검은 화면 · 멈춘 화면을 워커가 잡았거나(black_screen · frozen_screen)
  app.post("/api/live-coach/session/:token/pause", rlBeat, wrap(async (req, res) => {
    const s = await own(req, res); if (!s) return;
    const reason = ["user", "black_screen", "frozen_screen", "share_ended", "hidden"].includes(req.body?.reason) ? req.body.reason : "user";
    if (s.status === "active") { s.status = "paused"; s.pauseReason = reason; s.dirty = true; await flushOne(s); }
    res.json(view(s));
  }));

  app.post("/api/live-coach/session/:token/resume", rlBeat, wrap(async (req, res) => {
    const s = await own(req, res); if (!s) return;
    if (s.status === "paused") { s.status = "active"; s.pauseReason = null; s.lastBeatAt = now(); s.dirty = true; await flushOne(s); }
    res.json(view(s));
  }));

  app.post("/api/live-coach/session/:token/end", rlStart, wrap(async (req, res) => {
    const s = await own(req, res, { allowDone: true }); if (!s) return;
    if (s.status === "ready") finish(s, "aborted", "left");
    else finish(s, "completed", "user_end");
    await flushOne(s);
    res.json({ ...view(s), report: s.report });
  }));

  app.get("/api/live-coach/session/:token/report", rlRead, wrap(async (req, res) => {
    const s = await own(req, res, { allowDone: true }); if (!s) return;
    if (!s.report) return res.status(409).json({ error: "session_running" });
    res.json({ ...view(s), report: s.report });
  }));

  // 세트 분석 — 실측 JSON(+ 4분할 시트)을 받아 멘트 한 줄을 돌려준다. 의심스러우면 말하지 않는다.
  app.post("/api/live-coach/session/:token/analyze", rlAnalyze, wrap(async (req, res) => {
    const s = await own(req, res); if (!s) return;
    if (s.status !== "active") return res.status(409).json({ error: "session_not_active", ...view(s) });
    const drill = drills.get(String(req.body?.cv?.drillId || s.drillId));
    if (!drill || drill.enabled === false || drill.clientReady !== true) return res.status(400).json({ error: "bad_drill" });
    const cv = normalizeCv(req.body?.cv);
    const sheet = typeof req.body?.sheet === "string" && req.body.sheet.length <= SHEET_MAX_CHARS ? SHEET_RE.exec(req.body.sheet) : null;
    stat.analyzed++;

    const setNo = (s.setNoByDrill[drill.drillId] = (s.setNoByDrill[drill.drillId] || 0) + 1);
    const entry = { setNo, drillId: drill.drillId, atMs: s.totalMs - Math.round(s.remainingMs), cv, counted: false, silent: true, silentWhy: null, faultCode: null, coachTip: "", confidence: null };
    s.sets.push(entry); if (s.sets.length > 200) s.sets.shift();
    const quiet = (why) => {
      entry.silentWhy = why; stat.silenced++; s.dirty = true;
      persistMetric(s, drill, entry);
      return res.json({ silent: true, quietReason: why, setNo, counted: entry.counted, ...view(s) });
    };

    if (!requiredPresent(drill, cv)) return quiet("incomplete");
    if (!inRange(drill, cv)) return quiet("range");

    // 확인 — 시트가 있고 키가 있고 상한이 남았으면 Vision, 아니면 로컬 CV 확신만으로(더 높은 문턱)
    let confidence = cv.confidence ?? 0, verified = false;
    const key = getGeminiKey();
    if (sheet && key && s.visionCalls < s.visionCap) {
      s.visionCalls++; stat.visionCalls++; s.estCostKrw += VISION_KRW;
      const v = await inspectSheet({ apiKey: key, fetchImpl, drill, cv, sheetB64: sheet[1] });
      if (v.error) stat.visionErrors++;
      else {
        verified = true; confidence = v.confidence; entry.confidence = round(confidence, 2);
        if (!OK_SCREENS.has(v.screenState)) return quiet("screen");
        if (!v.markersConsistent) return quiet("markers");
        if (confidence < CONFIDENCE_GATE) return quiet("confidence");
      }
    }
    if (!verified) {
      entry.confidence = round(confidence, 2);
      if (confidence < CV_ONLY_GATE) return quiet("confidence");
    }
    entry.counted = true;   // 여기부터는 성적표에 들어가는 세트다

    const j = judge(drill, cv, setNo);
    entry.faultCode = j.faultCode;
    if (now() - s.lastCoachAt < COACH_COOLDOWN_MS) return quiet("cooldown");

    let line = j.subtitle, cueFile = j.cueFile, dynamicLine = j.dynamicLine;
    if (!j.good && j.faultCode === s.lastFault) s.sameFault++; else s.sameFault = j.good || j.faultCode === "NONE" ? 0 : 1;
    s.lastFault = j.faultCode;
    if (s.sameFault >= SAME_FAULT_LIMIT && Array.isArray(drill.deepTips) && drill.deepTips.length) {
      const k = (s.sameFault - SAME_FAULT_LIMIT) % drill.deepTips.length;
      line = drill.deepTips[k]; cueFile = (drill.deepTipCueFiles || [])[k] || null; dynamicLine = "";   // 같은 잔소리 3번째부터는 다른 팁
    }
    if (dynamicLine && !hasBannedWord(dynamicLine)) line = dynamicLine;
    if (!line || hasBannedWord(line)) return quiet("wording");

    // 목소리 — 고정 문장은 사전 녹음 파일, 숫자가 든 문장은 맞춤 합성. 둘 다 없으면 자막만
    let cueUrl = null, voiceUrl = null, speakMode = "subtitle";
    if (line !== dynamicLine && cueFile) {
      const cue = voice.resolveCue(cueFile);
      if (cue && cue.cueUrl) { cueUrl = cue.cueUrl; speakMode = "cue"; s.cuesPrebaked++; }
    }
    if (!cueUrl && line === dynamicLine) {
      const tts = await voice.synthesize(line);
      if (tts) { voiceUrl = tts.voiceUrl; speakMode = "voice"; s.ttsChars += tts.chars; s.estCostKrw += tts.chars * TTS_KRW_PER_CHAR; }
    }
    entry.silent = false; entry.coachTip = line; s.lastCoachAt = now(); s.dirty = true;
    persistMetric(s, drill, entry);
    res.json({
      silent: false, setNo, counted: true, faultCode: j.faultCode, good: j.good, coachTip: line, cueUrl, voiceUrl, speakMode,
      confidence: entry.confidence, verified, ...view(s),
    });
  }));

  function persistMetric(s, drill, e) {
    if (!db || !s.dbId) return;
    const c = e.cv;
    db.insert(METRIC_TABLE, {
      session_id: s.dbId, drill_id: drill.drillId, set_no: e.setNo, elapsed_ms: Math.max(0, e.atMs), event_kind: drill.eventKind || "recoil_set_60fps",
      hits_count: c.hits ?? null, accuracy_pct: c.accuracyPct ?? null,
      recoil_jump_ratio: c.jumpRatio1to2 === undefined ? null : clamp(round(c.jumpRatio1to2, 2), -99.99, 99.99),
      pull_reaction_ms: c.pullReactionMs === undefined ? null : Math.round(c.pullReactionMs),
      horiz_spread_px: c.horizSpreadPx === undefined ? null : Math.round(c.horizSpreadPx),
      trajectory_json: c.shot1Px ? { shot1: c.shot1Px, shot2: c.shot2Px, jumpPx: c.verticalJump1to2Px ?? null, trail: c.trail || [] } : null,
      fault_code: e.faultCode || (e.silentWhy ? `SILENT_${String(e.silentWhy).toUpperCase()}` : null),
      confidence: e.confidence === null ? null : clamp(e.confidence, 0, 1), coach_line: e.coachTip || null,
    }).catch((err) => console.error(`[live-coach] 세트 기록 실패: ${String(err.message).slice(0, 120)}`));
  }

  voice.mount(app, { limit });

  async function shutdown() {
    for (const t of timers) clearInterval(t);
    for (const s of sessions.values()) if (s.status === "active") { tally(s); if (s.status === "active") { s.status = "paused"; s.pauseReason = "disconnect"; } s.dirty = true; }
    await flushAll();
  }

  return {
    drills, sessions, stats: () => ({ ...stat, open: openCount(), waiting: waiting.size, voice: voice.stats() }),
    sweep, flushAll, shutdown, _tally: tally, _finish: finish, billing, voice,
  };
}

module.exports = mountLiveCoach;
Object.assign(module.exports, {
  mountLiveCoach, loadDrills, evalCondition, normalizeCv, inRange, judge, buildReport, maskName, inspectSheet,
  CONFIDENCE_GATE, CV_ONLY_GATE, HEARTBEAT_MS, DISCONNECT_MS, FLUSH_MS, COACH_COOLDOWN_MS, DEFAULT_MAX_ACTIVE,
});
