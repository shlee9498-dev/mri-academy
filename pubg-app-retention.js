// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app Phase 4 정본 — 실전 30초 복기 · 약점 진단 · 데일리 3분 루틴 리텐션 (Item #61 · 2026-12-03)
//   서버/테스트는 require 로, 브라우저는 pubg-app.html 인라인 사본(window.MRI_PUBG_RETENTION)으로 같은 코드를 쓴다.
//   이 파일을 고치면 node scripts/sync-pubg-app-bank.cjs 로 HTML 사본을 갱신한다(테스트가 일치 여부를 검사).
//   · 30초 복기: 맵(4) · 사망 원인(5) · 킬/딜/등수 → 점수 · 핵심 3줄 요약 · 추천 1분 실전 브리핑 3문항 · 공유카드 명세
//   · 최근 10판 실력 추이: 순수 SVG 스파크라인(외부 라이브러리 0개 · 숫자만 그리고 글자는 XML 이스케이프)
//   · 리텐션: 연속 출석 스트릭 · 6종 실력 배지 · 주간 목표 · 데일리 3분 루틴 — 상태는 순수 함수로만 바꾼다
//   안전선: 사용자가 쓴 글은 길이 제한 · 제어문자 제거 · 꺾쇠 전각 치환 후에만 저장 · 정규식은 고정 길이(ReDoS 없음)
// ═══════════════════════════════════════════════════════════════════════════════
(function (root) {
"use strict";

// ── 0) 공용 ────────────────────────────────────────────────────────────────
function escapeXml(raw) {
  return String(raw == null ? "" : raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function round1(n) { return Math.round(n * 10) / 10; }

// 제어문자 · 폭 없는 공백 · 줄/문단 구분자 · BOM (소스에 보이지 않는 글자를 두지 않으려고 코드값으로 만든다)
const INVISIBLE_RE = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) +
  String.fromCharCode(0x200B) + "-" + String.fromCharCode(0x200F) + String.fromCharCode(0x2028, 0x2029, 0xFEFF) + "]", "g");

// 자유 입력 한 줄 — 제어문자 제거 · 공백 정리 · 꺾쇠 전각 · 길이 제한
function cleanLine(raw, max) {
  const s = String(raw == null ? "" : raw)
    .replace(INVISIBLE_RE, " ")
    .replace(/</g, "＜")
    .replace(/>/g, "＞")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? s.slice(0, max) : s;
}

// ── 1) 맵 · 사망 원인 ─────────────────────────────────────────────────────────
const REVIEW_MAPS = Object.freeze([
  Object.freeze({ key: "erangel", label: "에란겔", matchNames: Object.freeze(["Baltic_Main", "Erangel_Main"]) }),
  Object.freeze({ key: "miramar", label: "미라마", matchNames: Object.freeze(["Desert_Main"]) }),
  Object.freeze({ key: "taego", label: "태이고", matchNames: Object.freeze(["Tiger_Main"]) }),
  Object.freeze({ key: "rondo", label: "론도", matchNames: Object.freeze(["Neon_Main"]) }),
]);
const REVIEW_MAP_KEYS = Object.freeze(REVIEW_MAPS.map(function (m) { return m.key; }));

// 사망 원인 5종 → 1분 실전 브리핑 문항 카테고리(pubg-app-bank.js CATEGORY_LABELS 키)와 연결
const DEATH_CAUSES = Object.freeze([
  Object.freeze({
    key: "position", label: "포지션", icon: "📍",
    categories: Object.freeze(["ridge", "window", "vehicle"]),
    diagnosis: "각이 열린 자리에서 먼저 맞았어요. 엄폐 두 개 이상이 이어지는 자리를 먼저 잡는 게 핵심이에요.",
    drill: "다음 판 교전 전: 내 자리에서 맞을 수 있는 방향이 2개 이상이면 먼저 옮기기",
  }),
  Object.freeze({
    key: "fight", label: "교전", icon: "⚔️",
    categories: Object.freeze(["knock", "grenade", "smoke"]),
    diagnosis: "교전 순서가 꼬였어요. 기절 확인 → 투척 → 진입 순서를 지키면 같은 실력에서도 이깁니다.",
    drill: "다음 판 교전 전: 같은 각 재피킹 금지 · 선연막 후 각 바꾸기",
  }),
  Object.freeze({
    key: "ops", label: "운영", icon: "🧭",
    categories: Object.freeze(["rotation", "vehicle", "circle"]),
    diagnosis: "이동 타이밍이 늦거나 길이 겹쳤어요. 서클 발표 직후 30초 안에 이동 경로를 정하면 사고가 줄어요.",
    drill: "다음 판 운영: 서클 발표 30초 안에 차량 · 경로 · 도착 자리 한 줄로 정하기",
  }),
  Object.freeze({
    key: "intel", label: "정보부족", icon: "📡",
    categories: Object.freeze(["killfeed", "bearing", "comms"]),
    diagnosis: "적 위치 · 인원을 모른 채 움직였어요. 킬로그와 방위 콜로 남은 적 수부터 세는 습관이 필요해요.",
    drill: "다음 판 정보: 교전 전 킬로그로 상대 팀 남은 인원 먼저 세고 방위 숫자로 콜하기",
  }),
  Object.freeze({
    key: "circle", label: "서클", icon: "⭕",
    categories: Object.freeze(["circle", "rotation", "smoke"]),
    diagnosis: "자기장 · 서클 바깥에서 밀렸어요. 다음 서클 안쪽 자리를 한 페이즈 먼저 잡아야 해요.",
    drill: "다음 판 서클: 페이즈가 줄기 전 다음 원 안쪽 엄폐를 먼저 점찍기",
  }),
]);
const DEATH_CAUSE_KEYS = Object.freeze(DEATH_CAUSES.map(function (c) { return c.key; }));

function mapByKey(key) {
  return REVIEW_MAPS.find(function (m) { return m.key === key; }) || null;
}
function causeByKey(key) {
  return DEATH_CAUSES.find(function (c) { return c.key === key; }) || null;
}
// 예전 복기 기록(맵 이름 한글)과 PUBG 매치 mapName 모두 받는다
function mapKeyFrom(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return null;
  for (let i = 0; i < REVIEW_MAPS.length; i++) {
    const m = REVIEW_MAPS[i];
    if (m.key === s.toLowerCase() || m.label === s || m.matchNames.indexOf(s) >= 0) return m.key;
  }
  return null;
}

const REVIEW_LIMITS = Object.freeze({ killsMax: 40, damageMax: 5000, rankMax: 100, noteMax: 120, historyMax: 30, trendSize: 10 });

// ── 2) 입력 검증 ──────────────────────────────────────────────────────────────
// raw: { mapKey, cause, kills, damage, rank, note?, source? } → { ok, value } | { ok:false, error }
function normalizeReviewInput(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const mapKey = mapKeyFrom(r.mapKey);
  if (!mapKey) return { ok: false, error: "invalid_map" };
  const cause = String(r.cause == null ? "" : r.cause);
  if (DEATH_CAUSE_KEYS.indexOf(cause) < 0) return { ok: false, error: "invalid_cause" };
  const kills = clampInt(r.kills, 0, REVIEW_LIMITS.killsMax, NaN);
  const damage = clampInt(r.damage, 0, REVIEW_LIMITS.damageMax, NaN);
  const rank = clampInt(r.rank, 1, REVIEW_LIMITS.rankMax, NaN);
  if (!Number.isFinite(kills) || !Number.isFinite(damage) || !Number.isFinite(rank)) return { ok: false, error: "invalid_number" };
  return {
    ok: true,
    value: {
      mapKey: mapKey,
      cause: cause,
      kills: kills,
      damage: damage,
      rank: rank,
      note: cleanLine(r.note, REVIEW_LIMITS.noteMax),
      source: r.source === "api" ? "api" : "manual",
    },
  };
}

// ── 3) 실력 점수 (0~100) · 30초 핵심 복기 요약 ────────────────────────────────
//   등수 50점(25위 밖 0점) · 킬 25점(10킬 만점) · 딜 25점(1000딜 만점)
function reviewScore(v) {
  const rank = clampInt(v && v.rank, 1, REVIEW_LIMITS.rankMax, REVIEW_LIMITS.rankMax);
  const kills = clampInt(v && v.kills, 0, REVIEW_LIMITS.killsMax, 0);
  const damage = clampInt(v && v.damage, 0, REVIEW_LIMITS.damageMax, 0);
  const place = Math.max(0, 1 - (rank - 1) / 24) * 50;
  const k = Math.min(kills, 10) / 10 * 25;
  const d = Math.min(damage, 1000) / 1000 * 25;
  return Math.round(place + k + d);
}

const SCORE_BANDS = Object.freeze([
  Object.freeze({ min: 80, label: "치킨권 운영", tone: "good" }),
  Object.freeze({ min: 60, label: "후반 경쟁력 충분", tone: "good" }),
  Object.freeze({ min: 40, label: "중반 고비 넘기는 중", tone: "mid" }),
  Object.freeze({ min: 20, label: "초중반 생존부터", tone: "low" }),
  Object.freeze({ min: 0, label: "기본기 다지는 판", tone: "low" }),
]);
function scoreBand(score) {
  const s = clampInt(score, 0, 100, 0);
  return SCORE_BANDS.find(function (b) { return s >= b.min; }) || SCORE_BANDS[SCORE_BANDS.length - 1];
}

// 같은 입력이면 늘 같은 3문항(맵 + 원인 카테고리 우선 → 공통 전술 → 같은 맵 → 아무거나)
function pickRecommendedQuestions(questions, mapKey, cause, count) {
  const list = Array.isArray(questions) ? questions : [];
  const want = Math.max(1, Math.min(5, Math.trunc(Number(count) || 3)));
  const c = causeByKey(cause);
  const cats = c ? c.categories : [];
  const tiers = [
    function (q) { return q.mapKey === mapKey && cats.indexOf(q.category) >= 0; },
    function (q) { return q.mapKey === "common" && cats.indexOf(q.category) >= 0; },
    function (q) { return cats.indexOf(q.category) >= 0; },
    function (q) { return q.mapKey === mapKey; },
    function () { return true; },
  ];
  const out = [];
  const seen = {};
  for (let t = 0; t < tiers.length && out.length < want; t++) {
    for (let i = 0; i < list.length && out.length < want; i++) {
      const q = list[i];
      if (!q || !q.id || seen[q.id]) continue;
      if (tiers[t](q)) { seen[q.id] = true; out.push(q.id); }
    }
  }
  return out;
}

// v: normalizeReviewInput().value → 30초 핵심 복기 요약
function buildReviewSummary(v, questions) {
  const m = mapByKey(v.mapKey) || REVIEW_MAPS[0];
  const c = causeByKey(v.cause) || DEATH_CAUSES[0];
  const score = reviewScore(v);
  const band = scoreBand(score);
  const resultLine = m.label + " #" + v.rank + " · " + v.kills + "킬 · " + v.damage + "딜 → 실전 점수 " + score + "점 (" + band.label + ")";
  let statLine;
  if (v.damage >= 400 && v.kills <= 1) statLine = "딜은 충분한데 마무리가 약해요. 기절 후 확킬 · 투척 마무리를 연습하면 킬이 따라옵니다.";
  else if (v.kills >= 4 && v.rank > 10) statLine = "교전은 이기는데 일찍 끝났어요. 킬 뒤 회복 · 자리 정리 10초가 순위를 올립니다.";
  else if (v.rank <= 5 && v.kills <= 1) statLine = "생존 운영은 좋아요. 후반 한 번의 교전 각만 만들면 치킨권입니다.";
  else if (v.damage < 150) statLine = "첫 교전 딜이 적어요. 교전 전 방위 콜로 먼저 보고 먼저 쏘는 판을 만들어 보세요.";
  else statLine = "기록이 고르게 나왔어요. 패인 하나만 고치면 다음 판 점수가 바로 오릅니다.";
  return {
    score: score,
    band: band.label,
    tone: band.tone,
    mapKey: m.key,
    mapLabel: m.label,
    cause: c.key,
    causeLabel: c.label,
    causeIcon: c.icon,
    headline: c.icon + " 패인 " + c.label + " · " + score + "점",
    keyLines: [resultLine, c.diagnosis, statLine],
    drill: c.drill,
    recommendedIds: pickRecommendedQuestions(questions, m.key, c.key, 3),
  };
}

// ── 4) 약점 진단 리포트 (최근 N판) ────────────────────────────────────────────
// 예전 기록({ map:"에란겔", rank, kills, dmg })도 그대로 받는다
function coerceReview(item) {
  const it = item && typeof item === "object" ? item : {};
  const mapKey = mapKeyFrom(it.mapKey) || mapKeyFrom(it.map);
  const cause = DEATH_CAUSE_KEYS.indexOf(it.cause) >= 0 ? it.cause : null;
  const v = {
    mapKey: mapKey,
    cause: cause,
    kills: clampInt(it.kills, 0, REVIEW_LIMITS.killsMax, 0),
    damage: clampInt(it.damage != null ? it.damage : it.dmg, 0, REVIEW_LIMITS.damageMax, 0),
    rank: clampInt(it.rank, 1, REVIEW_LIMITS.rankMax, REVIEW_LIMITS.rankMax),
  };
  v.score = Number.isFinite(Number(it.score)) ? clampInt(it.score, 0, 100, 0) : reviewScore(v);
  return v;
}

// history 는 최신이 앞(unshift 순서) — 차트용 값은 오래된 것 → 최신 순으로 돌려준다
function weaknessReport(history, size) {
  const n = Math.max(1, Math.min(30, Math.trunc(Number(size) || REVIEW_LIMITS.trendSize)));
  const recent = (Array.isArray(history) ? history : []).slice(0, n).map(coerceReview);
  const scores = recent.map(function (r) { return r.score; }).reverse();
  const causeCounts = {};
  DEATH_CAUSE_KEYS.forEach(function (k) { causeCounts[k] = 0; });
  const mapAgg = {};
  recent.forEach(function (r) {
    if (r.cause) causeCounts[r.cause] += 1;
    if (r.mapKey) {
      mapAgg[r.mapKey] = mapAgg[r.mapKey] || { games: 0, total: 0 };
      mapAgg[r.mapKey].games += 1;
      mapAgg[r.mapKey].total += r.score;
    }
  });
  const byMap = REVIEW_MAPS.map(function (m) {
    const a = mapAgg[m.key];
    return { mapKey: m.key, mapLabel: m.label, games: a ? a.games : 0, avgScore: a ? Math.round(a.total / a.games) : null };
  });
  let topCause = null;
  DEATH_CAUSES.forEach(function (c) {
    if (causeCounts[c.key] > 0 && (!topCause || causeCounts[c.key] > causeCounts[topCause.key])) topCause = c;
  });
  const avg = scores.length ? Math.round(scores.reduce(function (a, b) { return a + b; }, 0) / scores.length) : 0;
  // 추이: 앞 절반 평균 대비 뒤 절반 평균
  let delta = 0;
  if (scores.length >= 4) {
    const half = Math.floor(scores.length / 2);
    const early = scores.slice(0, half);
    const late = scores.slice(scores.length - half);
    const mean = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
    delta = Math.round(mean(late) - mean(early));
  }
  const played = byMap.filter(function (b) { return b.games > 0; });
  let weakestMap = null;
  played.forEach(function (b) { if (!weakestMap || b.avgScore < weakestMap.avgScore) weakestMap = b; });
  return {
    games: recent.length,
    scores: scores,
    avgScore: avg,
    trendDelta: delta,
    trendLabel: scores.length < 4 ? "4판 이상 기록하면 추이가 보여요" : delta > 3 ? "실력 상승 중 ▲" + delta : delta < -3 ? "최근 주춤 ▼" + Math.abs(delta) : "꾸준히 유지 중",
    causeCounts: causeCounts,
    topCause: topCause ? { key: topCause.key, label: topCause.label, icon: topCause.icon, count: causeCounts[topCause.key], drill: topCause.drill } : null,
    byMap: byMap,
    weakestMap: weakestMap && played.length >= 2 ? weakestMap : null,
  };
}

// ── 5) 순수 SVG 스파크라인 (외부 라이브러리 0개) ──────────────────────────────
function sparklineSvg(values, opts) {
  const o = opts || {};
  const W = clampInt(o.width, 120, 800, 320);
  const H = clampInt(o.height, 48, 300, 96);
  const max = Number.isFinite(Number(o.max)) ? Number(o.max) : 100;
  const pad = 10;
  const vals = (Array.isArray(values) ? values : []).slice(-REVIEW_LIMITS.trendSize).map(function (x) {
    const n = Number(x);
    return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0;
  });
  const label = escapeXml(o.label || "최근 복기 실전 점수 추이");
  const parts = ["<svg class=\"spark-svg\" viewBox=\"0 0 " + W + " " + H + "\" width=\"100%\" role=\"img\" aria-label=\"" + label + "\" xmlns=\"http://www.w3.org/2000/svg\" data-points=\"" + vals.length + "\">"];
  parts.push("<title>" + label + "</title>");
  parts.push("<rect x=\"0\" y=\"0\" width=\"" + W + "\" height=\"" + H + "\" rx=\"12\" fill=\"#F7F8FA\"/>");
  // 기준선 50점
  const yOf = function (v) { return round1(H - pad - (v / max) * (H - pad * 2)); };
  parts.push("<line x1=\"" + pad + "\" y1=\"" + yOf(max / 2) + "\" x2=\"" + (W - pad) + "\" y2=\"" + yOf(max / 2) + "\" stroke=\"#D1D5DB\" stroke-dasharray=\"4 4\" stroke-width=\"1\"/>");
  if (!vals.length) {
    parts.push("<text x=\"" + (W / 2) + "\" y=\"" + round1(H / 2 + 4) + "\" text-anchor=\"middle\" font-size=\"12\" font-weight=\"700\" fill=\"#6B7280\">복기를 저장하면 추이가 그려져요</text>");
    parts.push("</svg>");
    return parts.join("");
  }
  const step = vals.length > 1 ? (W - pad * 2) / (vals.length - 1) : 0;
  const pts = vals.map(function (v, i) { return { x: round1(vals.length > 1 ? pad + i * step : W / 2), y: yOf(v), v: v }; });
  const line = pts.map(function (p, i) { return (i ? "L" : "M") + p.x + " " + p.y; }).join(" ");
  if (pts.length > 1) {
    parts.push("<path class=\"spark-area\" d=\"" + line + " L" + pts[pts.length - 1].x + " " + (H - pad) + " L" + pts[0].x + " " + (H - pad) + " Z\" fill=\"#4F46E5\" fill-opacity=\"0.12\"/>");
    parts.push("<path class=\"spark-line\" d=\"" + line + "\" fill=\"none\" stroke=\"#4F46E5\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/>");
  }
  pts.forEach(function (p, i) {
    const last = i === pts.length - 1;
    parts.push("<circle class=\"spark-dot\" cx=\"" + p.x + "\" cy=\"" + p.y + "\" r=\"" + (last ? 4.5 : 3) + "\" fill=\"" + (last ? "#4F46E5" : "#FFFFFF") + "\" stroke=\"#4F46E5\" stroke-width=\"2\"/>");
  });
  const lp = pts[pts.length - 1];
  const tx = Math.min(W - pad - 4, Math.max(pad + 14, lp.x));
  const ty = lp.y < 22 ? lp.y + 18 : lp.y - 9;
  parts.push("<text class=\"spark-last\" x=\"" + tx + "\" y=\"" + round1(ty) + "\" text-anchor=\"end\" font-size=\"11\" font-weight=\"800\" fill=\"#4F46E5\">" + Math.round(lp.v) + "점</text>");
  parts.push("</svg>");
  return parts.join("");
}

// ── 6) 복기 공유카드 그리기 명세 (pubg-app-visuals.js drawShareCard 와 같은 ops 형식) ──
const REVIEW_CARD = Object.freeze({ width: 1080, height: 1080, watermark: "mriacademy.gg/pubg-app" });
function shortText(raw, max) {
  const s = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
// 긴 한 줄을 카드 폭에 맞춰 최대 2줄로 나눈다(글자 수 기준 · 측정 없이 결정적)
function wrapText(raw, perLine, maxLines) {
  const s = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  const out = [];
  let rest = s;
  while (rest.length && out.length < maxLines) {
    if (rest.length <= perLine) { out.push(rest); rest = ""; break; }
    let cut = rest.lastIndexOf(" ", perLine);
    if (cut < perLine * 0.5) cut = perLine;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.length && out.length) out[out.length - 1] = shortText(out[out.length - 1] + " " + rest, perLine);
  return out;
}

function buildReviewCardSpec(summary) {
  const s = summary || {};
  const W = REVIEW_CARD.width;
  const H = REVIEW_CARD.height;
  const ink = "#191F28";
  const sub = "#4E5968";
  const mute = "#8B95A1";
  const accent = "#4F46E5";
  const ops = [];
  ops.push({ type: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: "#F2F4F6" });
  ops.push({ type: "rect", x: 64, y: 64, w: W - 128, h: H - 128, r: 48, fill: "#FFFFFF", stroke: "#E5E8EB", lineWidth: 2 });
  ops.push({ type: "text", x: 128, y: 160, text: "MRI 배그코치 · 30초 복기", size: 30, weight: 800, color: accent, align: "left" });
  ops.push({ type: "pill", x: W - 128 - 220, y: 122, w: 220, h: 52, fill: "#EEF2FF", text: shortText(s.mapLabel || "맵", 6), size: 26, weight: 800, color: accent });
  const score = clampInt(s.score, 0, 100, 0);
  ops.push({ type: "text", x: 128, y: 330, text: String(score), size: 160, weight: 900, color: ink, align: "left" });
  ops.push({ type: "text", x: 128 + (score >= 100 ? 290 : score >= 10 ? 200 : 110), y: 330, text: "점", size: 52, weight: 800, color: mute, align: "left" });
  ops.push({ type: "text", x: W - 128, y: 280, text: shortText(s.band || "", 12), size: 34, weight: 800, color: accent, align: "right" });
  ops.push({ type: "text", x: W - 128, y: 330, text: "패인 " + shortText(s.causeLabel || "-", 6), size: 34, weight: 800, color: ink, align: "right" });
  ops.push({ type: "rect", x: 128, y: 372, w: W - 256, h: 24, r: 12, fill: "#F2F4F6" });
  if (score > 0) ops.push({ type: "rect", x: 128, y: 372, w: round1(Math.max(24, (W - 256) * score / 100)), h: 24, r: 12, fill: accent });
  let y = 480;
  const lines = Array.isArray(s.keyLines) ? s.keyLines.slice(0, 3) : [];
  lines.forEach(function (ln, i) {
    const wrapped = wrapText(ln, 30, 2);
    ops.push({ type: "text", x: 128, y: y, text: String(i + 1), size: 30, weight: 900, color: accent, align: "left" });
    wrapped.forEach(function (w, j) {
      ops.push({ type: "text", x: 176, y: y + j * 44, text: w, size: 30, weight: i === 0 ? 800 : 600, color: i === 0 ? ink : sub, align: "left", maxWidth: W - 176 - 128 });
    });
    y += 44 * Math.max(1, wrapped.length) + 34;
  });
  const drill = wrapText(s.drill || "다음 판 한 가지만 고치기", 28, 2);
  const boxY = Math.max(y - 24, 790);
  ops.push({ type: "rect", x: 128, y: boxY, w: W - 256, h: drill.length > 1 ? 124 : 88, r: 24, fill: "#EEF2FF" });
  drill.forEach(function (ln, j) {
    ops.push({ type: "text", x: W / 2, y: boxY + 54 + j * 40, text: ln, size: 27, weight: 800, color: accent, align: "center", maxWidth: W - 300 });
  });
  ops.push({ type: "text", x: W / 2, y: H - 92, text: REVIEW_CARD.watermark, size: 28, weight: 800, color: mute, align: "center", watermark: true });
  const mk = mapKeyFrom(s.mapKey) || "map";
  return { format: "square", width: W, height: H, fileName: "mri-pubg-review-" + mk + "-" + score + ".png", ops: ops };
}

// ── 7) PUBG 최근 전적 1건 → 복기 입력값 (서버 응답 정리 · 미지원 맵은 null) ──
function matchToReviewInput(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    mapKey: mapKeyFrom(r.mapName),
    mapSupported: Boolean(mapKeyFrom(r.mapName)),
    kills: clampInt(r.kills, 0, REVIEW_LIMITS.killsMax, 0),
    damage: clampInt(Math.round(Number(r.damageDealt) || 0), 0, REVIEW_LIMITS.damageMax, 0),
    rank: clampInt(r.winPlace, 1, REVIEW_LIMITS.rankMax, REVIEW_LIMITS.rankMax),
    mode: cleanLine(r.gameMode, 24),
    playedAt: /^\d{4}-\d{2}-\d{2}T[0-9:.]{5,15}Z$/.test(String(r.createdAt || "")) ? String(r.createdAt) : null,
    source: "api",
  };
}

// ── 8) 리텐션 — 출석 스트릭 · 데일리 3분 루틴 · 6종 배지 · 주간 목표 ───────────
const KST_OFFSET_MIN = 540;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVITY_TYPES = Object.freeze(["briefing_q", "briefing_set", "review", "ebook", "manner"]);
const RETENTION_LIMITS = Object.freeze({ daysKept: 120, perDayMax: 500 });

function dayKey(ts, offsetMin) {
  const off = Number.isFinite(Number(offsetMin)) ? Number(offsetMin) : KST_OFFSET_MIN;
  const d = new Date((Number(ts) || 0) + off * 60000);
  return d.toISOString().slice(0, 10);
}
function dayIndex(key) { return Math.floor(Date.parse(key + "T00:00:00Z") / 86400000); }
function keyFromIndex(idx) { return new Date(idx * 86400000).toISOString().slice(0, 10); }
// 그 주 월요일(ISO 주 시작)
function weekKey(key) {
  const idx = dayIndex(key);
  const dow = (new Date(idx * 86400000).getUTCDay() + 6) % 7; // 월=0
  return keyFromIndex(idx - dow);
}

function emptyRetention() {
  return { v: 1, days: {}, mapsCleared: {}, perfectSets: 0, wrongZeroClears: 0, bestStreak: 0 };
}

// localStorage 에서 읽은 값은 믿지 않는다 — 형식 · 범위를 다시 맞춘다
function normalizeRetention(raw) {
  const s = emptyRetention();
  const r = raw && typeof raw === "object" ? raw : {};
  const days = r.days && typeof r.days === "object" ? r.days : {};
  Object.keys(days).filter(function (k) { return DAY_RE.test(k) && Number.isFinite(dayIndex(k)); }).sort().slice(-RETENTION_LIMITS.daysKept).forEach(function (k) {
    const src = days[k] && typeof days[k] === "object" ? days[k] : {};
    const row = {};
    ACTIVITY_TYPES.forEach(function (t) {
      const n = clampInt(src[t], 0, RETENTION_LIMITS.perDayMax, 0);
      if (n > 0) row[t] = n;
    });
    if (Object.keys(row).length) s.days[k] = row;
  });
  const mc = r.mapsCleared && typeof r.mapsCleared === "object" ? r.mapsCleared : {};
  REVIEW_MAP_KEYS.forEach(function (k) { if (mc[k] === true) s.mapsCleared[k] = true; });
  s.perfectSets = clampInt(r.perfectSets, 0, 100000, 0);
  s.wrongZeroClears = clampInt(r.wrongZeroClears, 0, 100000, 0);
  s.bestStreak = clampInt(r.bestStreak, 0, 100000, 0);
  return s;
}

// 활동 1건 기록 (불변 — 새 상태를 돌려준다)
// meta: briefing_set → { mapKey, correct, total }, briefing_q 등은 없음
function recordActivity(state, type, nowTs, meta) {
  const s = normalizeRetention(state);
  if (ACTIVITY_TYPES.indexOf(type) < 0) return s;
  const k = dayKey(nowTs);
  const row = s.days[k] || {};
  row[type] = Math.min(RETENTION_LIMITS.perDayMax, (row[type] || 0) + 1);
  s.days[k] = row;
  const m = meta || {};
  if (type === "briefing_set") {
    const total = clampInt(m.total, 0, 100, 0);
    const correct = clampInt(m.correct, 0, total, 0);
    if (total >= 5 && correct === total) s.perfectSets += 1;
    if (total >= 5 && correct / total >= 0.8 && REVIEW_MAP_KEYS.indexOf(m.mapKey) >= 0) s.mapsCleared[m.mapKey] = true;
    if (m.wrongNoteCleared === true) s.wrongZeroClears += 1;
  }
  const st = computeStreak(s, nowTs);
  s.bestStreak = Math.max(s.bestStreak, st.best);
  return normalizeRetention(s);
}

// 오늘 활동이 없어도 어제까지 이어졌으면 스트릭은 살아 있다(오늘 안에 이어 가면 된다)
function computeStreak(state, nowTs) {
  const s = state && state.days ? state : normalizeRetention(state);
  const keys = Object.keys(s.days).sort();
  const today = dayIndex(dayKey(nowTs));
  const set = {};
  keys.forEach(function (k) { set[dayIndex(k)] = true; });
  let start = set[today] ? today : set[today - 1] ? today - 1 : null;
  let current = 0;
  if (start !== null) { while (set[start - current]) current += 1; }
  let best = 0;
  let run = 0;
  let prev = null;
  keys.map(dayIndex).forEach(function (idx) {
    run = prev !== null && idx === prev + 1 ? run + 1 : 1;
    prev = idx;
    if (run > best) best = run;
  });
  return { current: current, best: Math.max(best, clampInt(s.bestStreak, 0, 100000, 0), current), activeToday: Boolean(set[today]) };
}

// 데일리 3분 루틴 — 브리핑 5문항(1분) · 30초 복기 1건 · 교과서 1장 또는 매너 활동 1회
function dailyRoutine(state, nowTs) {
  const s = state && state.days ? state : normalizeRetention(state);
  const row = s.days[dayKey(nowTs)] || {};
  const tasks = [
    { key: "briefing", label: "1분 실전 브리핑 5문항", minutes: "1분", have: Math.min(5, row.briefing_q || 0), goal: 5, tab: "briefing" },
    { key: "review", label: "실전 30초 복기 1판", minutes: "30초", have: Math.min(1, row.review || 0), goal: 1, tab: "review" },
    { key: "growth", label: "교과서 1장 또는 깐부 매너 1회", minutes: "1분 30초", have: Math.min(1, (row.ebook || 0) + (row.manner || 0)), goal: 1, tab: "review" },
  ];
  tasks.forEach(function (t) { t.done = t.have >= t.goal; });
  const doneCount = tasks.filter(function (t) { return t.done; }).length;
  const pct = Math.round(tasks.reduce(function (a, t) { return a + t.have / t.goal; }, 0) / tasks.length * 100);
  return { tasks: tasks, doneCount: doneCount, pct: pct, complete: doneCount === tasks.length };
}

function sumRange(s, fromIdx, toIdx, type) {
  let total = 0;
  Object.keys(s.days).forEach(function (k) {
    const i = dayIndex(k);
    if (i >= fromIdx && i <= toIdx) total += type ? (s.days[k][type] || 0) : 1;
  });
  return total;
}

function weeklyGoal(state, nowTs) {
  const s = state && state.days ? state : normalizeRetention(state);
  const wk = weekKey(dayKey(nowTs));
  const from = dayIndex(wk);
  const to = from + 6;
  const goals = [
    { key: "active_days", label: "이번 주 5일 출석", have: sumRange(s, from, to, null), goal: 5 },
    { key: "briefing_sets", label: "브리핑 세트 5회 완주", have: sumRange(s, from, to, "briefing_set"), goal: 5 },
    { key: "reviews", label: "30초 복기 3판", have: sumRange(s, from, to, "review"), goal: 3 },
  ];
  goals.forEach(function (g) { g.have = Math.min(g.have, g.goal * 4); g.pct = Math.min(100, Math.round(g.have / g.goal * 100)); g.done = g.have >= g.goal; });
  return { weekKey: wk, goals: goals, pct: Math.round(goals.reduce(function (a, g) { return a + g.pct; }, 0) / goals.length) };
}

// ── 9) 6종 실력 배지 ──────────────────────────────────────────────────────────
const BADGES = Object.freeze([
  Object.freeze({ key: "streak7", icon: "🔥", label: "7일 연속 출석", desc: "하루 3분 루틴을 7일 이어 가기", goal: 7 }),
  Object.freeze({ key: "map4", icon: "🗺️", label: "4맵 브리핑 정복", desc: "에란겔 · 미라마 · 태이고 · 론도 세트 정답률 80% 이상", goal: 4 }),
  Object.freeze({ key: "zero", icon: "💯", label: "오답 제로 클리어", desc: "5문항 만점 세트 3번 또는 오답노트 비우기", goal: 3 }),
  Object.freeze({ key: "manner", icon: "🤝", label: "깐부 매너", desc: "깐부 프로필 · 매너 태그 · 응원 댓글 같은 매너 활동 5회", goal: 5 }),
  Object.freeze({ key: "review7", icon: "📝", label: "30초 복기 7일", desc: "서로 다른 7일에 실전 복기 남기기", goal: 7 }),
  Object.freeze({ key: "brief100", icon: "⚡", label: "브리핑 100문항", desc: "1분 실전 브리핑 누적 100문항 풀기", goal: 100 }),
]);

// ext: { totalSolved, serverStats(/api/pubg-app/stats 응답의 mine) } — 서버 통계가 있으면 더 큰 쪽을 쓴다
function evaluateBadges(state, nowTs, ext) {
  const s = state && state.days ? state : normalizeRetention(state);
  const e = ext || {};
  const mine = e.serverStats && typeof e.serverStats === "object" ? e.serverStats : null;
  const streak = computeStreak(s, nowTs);
  const maps = {};
  REVIEW_MAP_KEYS.forEach(function (k) { if (s.mapsCleared[k]) maps[k] = true; });
  if (mine && mine.byMap && typeof mine.byMap === "object") {
    REVIEW_MAP_KEYS.forEach(function (k) {
      const b = mine.byMap[k];
      if (b && Number(b.attempts) >= 5 && Number(b.accuracyPct) >= 80) maps[k] = true;
    });
  }
  let manner = 0;
  let reviewDays = 0;
  Object.keys(s.days).forEach(function (k) {
    manner += s.days[k].manner || 0;
    if (s.days[k].review) reviewDays += 1;
  });
  const localSolved = clampInt(e.totalSolved, 0, 10000000, 0);
  const serverSolved = mine ? clampInt(mine.attempts, 0, 10000000, 0) : 0;
  const have = {
    streak7: streak.best,
    map4: Object.keys(maps).length,
    zero: s.wrongZeroClears > 0 ? 3 : s.perfectSets,
    manner: manner,
    review7: reviewDays,
    brief100: Math.max(localSolved, serverSolved),
  };
  return BADGES.map(function (b) {
    const h = Math.min(b.goal, have[b.key] || 0);
    return { key: b.key, icon: b.icon, label: b.label, desc: b.desc, have: h, goal: b.goal, pct: Math.round(h / b.goal * 100), earned: h >= b.goal };
  });
}

function retentionSnapshot(state, nowTs, ext) {
  const s = normalizeRetention(state);
  const badges = evaluateBadges(s, nowTs, ext);
  return {
    streak: computeStreak(s, nowTs),
    routine: dailyRoutine(s, nowTs),
    weekly: weeklyGoal(s, nowTs),
    badges: badges,
    earnedCount: badges.filter(function (b) { return b.earned; }).length,
  };
}

const RETENTION = {
  escapeXml: escapeXml,
  cleanLine: cleanLine,
  REVIEW_MAPS: REVIEW_MAPS,
  REVIEW_MAP_KEYS: REVIEW_MAP_KEYS,
  DEATH_CAUSES: DEATH_CAUSES,
  DEATH_CAUSE_KEYS: DEATH_CAUSE_KEYS,
  REVIEW_LIMITS: REVIEW_LIMITS,
  mapKeyFrom: mapKeyFrom,
  normalizeReviewInput: normalizeReviewInput,
  reviewScore: reviewScore,
  scoreBand: scoreBand,
  pickRecommendedQuestions: pickRecommendedQuestions,
  buildReviewSummary: buildReviewSummary,
  weaknessReport: weaknessReport,
  sparklineSvg: sparklineSvg,
  wrapText: wrapText,
  buildReviewCardSpec: buildReviewCardSpec,
  matchToReviewInput: matchToReviewInput,
  KST_OFFSET_MIN: KST_OFFSET_MIN,
  ACTIVITY_TYPES: ACTIVITY_TYPES,
  dayKey: dayKey,
  weekKey: weekKey,
  emptyRetention: emptyRetention,
  normalizeRetention: normalizeRetention,
  recordActivity: recordActivity,
  computeStreak: computeStreak,
  dailyRoutine: dailyRoutine,
  weeklyGoal: weeklyGoal,
  BADGES: BADGES,
  evaluateBadges: evaluateBadges,
  retentionSnapshot: retentionSnapshot,
};

if (typeof module === "object" && module.exports) module.exports = RETENTION;
else root.MRI_PUBG_RETENTION = RETENTION;
})(typeof self !== "undefined" ? self : this);
