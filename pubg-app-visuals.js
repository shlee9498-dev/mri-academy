// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app 시각화 정본 (Item #61 · Phase 3 · 2026-12-03)
//   서버/테스트는 require 로, 브라우저는 pubg-app.html 인라인 사본(window.MRI_PUBG_VISUALS)으로 같은 코드를 쓴다.
//   이 파일을 고치면 node scripts/sync-pubg-app-bank.cjs 로 HTML 사본을 갱신한다(테스트가 일치 여부를 검사).
//   · 바이럴 공유 카드: 1:1(1080×1080 · 인스타/카톡) · 9:16(1080×1920 · 릴스/쇼츠) 그리기 명세 + Canvas 렌더러
//   · 4대 맵 전술 미니맵: 에란겔 · 미라마 · 태이고 · 론도 + 공통 전술 — 능선 · 서클 · 건물 · 콜아웃 포인트
//   · Phase 5: GmI 5v5 폭파 랭크전 라이브 응답 정규화(화이트리스트 · 길이/범위 자르기 · 방 비밀번호 미노출)
//   안전선: 외부 이미지 · 폰트 파일 · 유료 에셋 0개(순수 코드 도형) · SVG 문자열의 모든 글자는 XML 이스케이프
//   지형은 실제 맵을 베낀 것이 아니라 맵 분위기만 살린 추상 도식이다(저작권 이미지 미사용).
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

// 문항 id 로 고정되는 의사 난수(같은 문항은 늘 같은 배치)
function seededRandom(seedText) {
  let h = 2166136261;
  const s = String(seedText || "mri");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return function next() {
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round1(n) { return Math.round(n * 10) / 10; }

// ── 1) 1분 실전 브리핑 등급 ──────────────────────────────────────────────────
const BRIEFING_GRADES = Object.freeze([
  Object.freeze({ letter: "S", minPct: 90, label: "실전 오더 장인", color: "#4F46E5" }),
  Object.freeze({ letter: "A", minPct: 75, label: "팀이 믿는 브리퍼", color: "#2563EB" }),
  Object.freeze({ letter: "B", minPct: 60, label: "콜이 붙는 중", color: "#0891B2" }),
  Object.freeze({ letter: "C", minPct: 40, label: "핵심만 남기는 연습 중", color: "#D97706" }),
  Object.freeze({ letter: "D", minPct: 0, label: "공식부터 다시", color: "#DC2626" }),
]);
const GRADE_MIN_SOLVED = 5;

function briefingGrade(input) {
  const solved = Math.max(0, Math.trunc(Number(input && input.solved) || 0));
  const correct = Math.max(0, Math.min(solved, Math.trunc(Number(input && input.correct) || 0)));
  const pct = solved ? Math.round((correct / solved) * 100) : 0;
  if (solved < GRADE_MIN_SOLVED) {
    return { letter: "-", label: GRADE_MIN_SOLVED + "문항 풀면 등급 공개", color: "#6B7280", accuracyPct: pct, solved: solved, measured: false };
  }
  const g = BRIEFING_GRADES.find(function (x) { return pct >= x.minPct; }) || BRIEFING_GRADES[BRIEFING_GRADES.length - 1];
  return { letter: g.letter, label: g.label, color: g.color, accuracyPct: pct, solved: solved, measured: true };
}

// ── 2) 바이럴 공유 카드 그리기 명세 (토스/애플 톤 클린 화이트) ────────────────
const SHARE_FORMATS = Object.freeze({
  square: Object.freeze({ key: "square", width: 1080, height: 1080, label: "1:1 인스타 · 카톡", fileSuffix: "1x1" }),
  story: Object.freeze({ key: "story", width: 1080, height: 1920, label: "9:16 릴스 · 쇼츠", fileSuffix: "9x16" }),
});
const SHARE_WATERMARK = "mriacademy.gg/pubg-app";
const CARD_COLORS = Object.freeze({
  page: "#F2F4F6",
  card: "#FFFFFF",
  line: "#E5E8EB",
  ink: "#191F28",
  sub: "#4E5968",
  mute: "#8B95A1",
  accent: "#4F46E5",
  accentSoft: "#EEF2FF",
  track: "#F2F4F6",
});
const CARD_FONT = "\"Pretendard Variable\", Pretendard, -apple-system, BlinkMacSystemFont, \"Apple SD Gothic Neo\", \"Malgun Gothic\", sans-serif";
const TIER_SHORTS = Object.freeze(["브론즈", "실버", "골드", "플래티넘", "크리스탈", "다이아", "서바이버"]);

function clampLevel(level) {
  const n = Math.trunc(Number(level) || 0);
  return Math.max(0, Math.min(7, n));
}

function cleanCode(code) {
  const c = String(code || "").toUpperCase();
  return /^[CF][AS][BI][RK]$/.test(c) ? c : "----";
}

function shortText(raw, max) {
  const s = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// data: { tierLevel, tierLabel, conceptScore, bgtiCode, bgtiTitle, bestPair, grade:{letter,label,color,accuracyPct,solved}, streakBest }
function buildShareCardSpec(formatKey, data) {
  const fmt = SHARE_FORMATS[formatKey] || SHARE_FORMATS.square;
  const W = fmt.width;
  const H = fmt.height;
  const d = data || {};
  const level = clampLevel(d.tierLevel);
  const code = cleanCode(d.bgtiCode);
  const grade = d.grade && d.grade.letter ? d.grade : briefingGrade({ solved: 0, correct: 0 });
  const story = fmt.key === "story";
  const ops = [];
  const pad = 72;
  const cardX = pad;
  const cardW = W - pad * 2;
  const cardY = story ? 220 : 72;
  const cardH = story ? H - 220 - 260 : H - 144;
  const inner = cardX + 64;
  const innerW = cardW - 128;

  ops.push({ type: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: CARD_COLORS.page });
  if (story) {
    ops.push({ type: "text", x: W / 2, y: 130, text: "나의 배그 개념 리포트", size: 52, weight: 800, color: CARD_COLORS.ink, align: "center" });
    ops.push({ type: "text", x: W / 2, y: 184, text: "1분 실전 브리핑 · 개념티어 · 배그 MBTI", size: 30, weight: 600, color: CARD_COLORS.mute, align: "center" });
  }
  ops.push({ type: "rect", x: cardX, y: cardY, w: cardW, h: cardH, r: 48, fill: CARD_COLORS.card, stroke: CARD_COLORS.line, lineWidth: 2 });

  let y = cardY + 96;
  ops.push({ type: "text", x: inner, y: y, text: "MRI 배그코치", size: 30, weight: 800, color: CARD_COLORS.accent, align: "left" });
  ops.push({ type: "pill", x: cardX + cardW - 64 - 236, y: y - 38, w: 236, h: 52, fill: CARD_COLORS.accentSoft, text: "경쟁전 독립 진단", size: 24, weight: 700, color: CARD_COLORS.accent });

  // 개념티어
  y += story ? 120 : 96;
  ops.push({ type: "text", x: inner, y: y, text: "배그 개념티어", size: 28, weight: 600, color: CARD_COLORS.mute, align: "left" });
  y += story ? 92 : 78;
  ops.push({ type: "text", x: inner, y: y, text: shortText(d.tierLabel || "개념 측정 전", 12), size: story ? 84 : 72, weight: 800, color: CARD_COLORS.ink, align: "left", maxWidth: innerW - 200 });
  ops.push({ type: "text", x: inner + innerW, y: y, text: (Math.max(0, Math.trunc(Number(d.conceptScore) || 0))) + "점", size: 40, weight: 800, color: CARD_COLORS.accent, align: "right" });

  // 7단계 사다리
  y += story ? 52 : 40;
  const gap = 10;
  const stepW = (innerW - gap * 6) / 7;
  for (let i = 0; i < 7; i++) {
    const on = level > 0 && i + 1 <= level;
    const cur = level === i + 1;
    ops.push({ type: "rect", x: round1(inner + i * (stepW + gap)), y: y, w: round1(stepW), h: 18, r: 9, fill: cur ? CARD_COLORS.accent : on ? "#A5B4FC" : CARD_COLORS.track });
  }
  y += 50;
  ops.push({ type: "text", x: inner, y: y, text: TIER_SHORTS[0], size: 22, weight: 600, color: CARD_COLORS.mute, align: "left" });
  ops.push({ type: "text", x: inner + innerW, y: y, text: TIER_SHORTS[6], size: 22, weight: 600, color: CARD_COLORS.mute, align: "right" });

  // 구분선
  y += story ? 70 : 44;
  ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 2, r: 0, fill: CARD_COLORS.line });

  // 배그 MBTI + 실전 브리핑 등급 (2열)
  y += story ? 86 : 70;
  const colW = (innerW - 40) / 2;
  const col2 = inner + colW + 40;
  ops.push({ type: "text", x: inner, y: y, text: "배그 MBTI", size: 28, weight: 600, color: CARD_COLORS.mute, align: "left" });
  ops.push({ type: "text", x: col2, y: y, text: "실전 브리핑 등급", size: 28, weight: 600, color: CARD_COLORS.mute, align: "left" });
  y += story ? 110 : 96;
  ops.push({ type: "text", x: inner, y: y, text: code, size: story ? 104 : 92, weight: 900, color: CARD_COLORS.ink, align: "left", letterSpacing: 4 });
  ops.push({ type: "text", x: col2, y: y, text: grade.letter, size: story ? 104 : 92, weight: 900, color: grade.color || CARD_COLORS.accent, align: "left" });
  y += story ? 58 : 50;
  ops.push({ type: "text", x: inner, y: y, text: shortText(d.bgtiTitle || "성향 측정 전", 13), size: 28, weight: 700, color: CARD_COLORS.sub, align: "left", maxWidth: colW });
  ops.push({ type: "text", x: col2, y: y, text: shortText(grade.label, 13), size: 28, weight: 700, color: CARD_COLORS.sub, align: "left", maxWidth: colW });
  y += 44;
  const pairText = d.bestPair ? "찰떡 깐부 " + cleanCode(d.bestPair) : "깐부 궁합 측정 전";
  ops.push({ type: "text", x: inner, y: y, text: pairText, size: 24, weight: 600, color: CARD_COLORS.mute, align: "left" });
  ops.push({ type: "text", x: col2, y: y, text: grade.measured ? "정답률 " + grade.accuracyPct + "% · " + grade.solved + "문항" : "정답률 측정 중", size: 24, weight: 600, color: CARD_COLORS.mute, align: "left" });

  if (story) {
    // 9:16 은 정답률 막대 + 스트릭 + 한 줄 도전장을 더한다
    y += 110;
    ops.push({ type: "text", x: inner, y: y, text: "실전 브리핑 정답률", size: 28, weight: 600, color: CARD_COLORS.mute, align: "left" });
    y += 28;
    ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 28, r: 14, fill: CARD_COLORS.track });
    const pct = Math.max(0, Math.min(100, Number(grade.accuracyPct) || 0));
    if (pct > 0) ops.push({ type: "rect", x: inner, y: y, w: round1(Math.max(28, innerW * pct / 100)), h: 28, r: 14, fill: CARD_COLORS.accent });
    y += 100;
    const best = Math.max(0, Math.trunc(Number(d.streakBest) || 0));
    ops.push({ type: "text", x: inner, y: y, text: "최고 연속 정답 " + best + "문항", size: 36, weight: 800, color: CARD_COLORS.ink, align: "left" });
    y += 120;
    ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 150, r: 28, fill: CARD_COLORS.accentSoft });
    ops.push({ type: "text", x: inner + innerW / 2, y: y + 66, text: "너도 1분 실전 콜 정리할 수 있어?", size: 38, weight: 800, color: CARD_COLORS.accent, align: "center" });
    ops.push({ type: "text", x: inner + innerW / 2, y: y + 114, text: "어디 → 상태 → 행동", size: 28, weight: 600, color: CARD_COLORS.sub, align: "center" });
  }

  // 워터마크
  const wmY = story ? H - 150 : cardY + cardH - 64;
  ops.push({ type: "text", x: W / 2, y: wmY, text: SHARE_WATERMARK, size: story ? 40 : 30, weight: 800, color: story ? CARD_COLORS.ink : CARD_COLORS.mute, align: "center", watermark: true });
  if (story) ops.push({ type: "text", x: W / 2, y: H - 96, text: "무료로 내 개념티어 측정하기", size: 28, weight: 600, color: CARD_COLORS.mute, align: "center" });

  return { format: fmt.key, width: W, height: H, fileName: "mri-pubg-card-" + (code === "----" ? "result" : code.toLowerCase()) + "-" + fmt.fileSuffix + ".png", ops: ops };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

// spec 을 2D 컨텍스트에 그린다(브라우저 Canvas · 테스트용 기록 컨텍스트 모두 동작)
function drawShareCard(ctx, spec, fontFamily) {
  const family = fontFamily || CARD_FONT;
  ctx.textBaseline = "alphabetic";
  spec.ops.forEach(function (op) {
    if (op.type === "rect" || op.type === "pill") {
      ctx.fillStyle = op.fill;
      roundRectPath(ctx, op.x, op.y, op.w, op.h, op.type === "pill" ? op.h / 2 : op.r);
      ctx.fill();
      if (op.stroke) {
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = op.lineWidth || 1;
        ctx.stroke();
      }
      if (op.type === "pill") {
        ctx.fillStyle = op.color;
        ctx.font = op.weight + " " + op.size + "px " + family;
        ctx.textAlign = "center";
        ctx.fillText(op.text, op.x + op.w / 2, op.y + op.h / 2 + op.size * 0.36);
      }
      return;
    }
    // 성장 곡선 카드(pubg-app-growth.js)용 꺾은선 · 점
    if (op.type === "poly") {
      if (!Array.isArray(op.points) || op.points.length < 2) return;
      ctx.strokeStyle = op.stroke;
      ctx.lineWidth = op.lineWidth || 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (ctx.setLineDash) ctx.setLineDash(op.dash || []);
      ctx.beginPath();
      op.points.forEach(function (p, i) { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
      ctx.stroke();
      if (ctx.setLineDash) ctx.setLineDash([]);
      return;
    }
    if (op.type === "dot") {
      ctx.fillStyle = op.fill;
      ctx.beginPath();
      ctx.arc(op.x, op.y, op.r, 0, Math.PI * 2);
      ctx.fill();
      if (op.stroke) {
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = op.lineWidth || 1;
        ctx.stroke();
      }
      return;
    }
    if (op.type === "text") {
      ctx.fillStyle = op.color;
      ctx.font = op.weight + " " + op.size + "px " + family;
      ctx.textAlign = op.align || "left";
      if ("letterSpacing" in ctx && op.letterSpacing) ctx.letterSpacing = op.letterSpacing + "px";
      if (op.maxWidth) ctx.fillText(op.text, op.x, op.y, op.maxWidth);
      else ctx.fillText(op.text, op.x, op.y);
      if ("letterSpacing" in ctx && op.letterSpacing) ctx.letterSpacing = "0px";
    }
  });
}

function shareCardText(data) {
  const d = data || {};
  const grade = d.grade && d.grade.letter ? d.grade : briefingGrade({ solved: 0, correct: 0 });
  return [
    "[MRI 배그 개념 리포트]",
    "배그 개념티어 " + (d.tierLabel || "측정 전") + " (" + (Math.trunc(Number(d.conceptScore) || 0)) + "점 · 경쟁전 독립)",
    "배그 MBTI " + cleanCode(d.bgtiCode) + " " + (d.bgtiTitle || ""),
    "실전 브리핑 등급 " + grade.letter + " " + grade.label,
    "https://" + SHARE_WATERMARK,
  ].join("\n");
}

// ── 3) 4대 맵 전술 미니맵 SVG ────────────────────────────────────────────────
const MINIMAP_W = 320;
const MINIMAP_H = 200;
const GRID_COLS = 8;
const GRID_ROWS = 5;
const GRID_LETTERS = "ABCDEFGH";

// 맵 분위기만 살린 추상 지형(실제 맵 이미지 미사용)
const MAP_THEMES = Object.freeze({
  erangel: Object.freeze({
    label: "에란겔", water: "#BFDBFE", land: "#D9F0C9", land2: "#BFE3A8", ink: "#14532D",
    island: "M22 40 L96 18 L178 22 L250 14 L300 44 L304 104 L282 150 L214 176 L140 168 L74 182 L28 150 L14 96 Z",
    extra: "M118 184 L168 178 L190 196 L120 198 Z",
    river: "M150 22 C140 70 178 104 160 140 C150 158 156 170 150 178",
  }),
  miramar: Object.freeze({
    label: "미라마", water: "#BFDBFE", land: "#F3E2C3", land2: "#E7CB9A", ink: "#78350F",
    island: "M8 8 L312 8 L312 170 L262 192 L170 186 L96 194 L8 178 Z",
    extra: "",
    river: "M40 60 C110 80 120 40 190 70 C240 92 270 80 312 96",
  }),
  taego: Object.freeze({
    label: "태이고", water: "#BAE6FD", land: "#E2EBC6", land2: "#C9D99A", ink: "#3F6212",
    island: "M14 22 L120 10 L232 16 L306 34 L310 128 L292 182 L190 192 L84 186 L16 164 L8 90 Z",
    extra: "",
    river: "M12 120 C80 110 120 140 180 126 C230 114 270 132 310 120",
  }),
  rondo: Object.freeze({
    label: "론도", water: "#C7D2FE", land: "#E3E8EE", land2: "#CBD5E1", ink: "#1E293B",
    island: "M10 16 L150 8 L304 18 L312 110 L300 188 L160 194 L18 186 L8 100 Z",
    extra: "",
    river: "M160 8 C150 60 196 90 170 130 C156 154 168 176 160 194",
  }),
  common: Object.freeze({
    label: "공통 전술", water: "#E5E7EB", land: "#F3F4F6", land2: "#E5E7EB", ink: "#1F2937",
    island: "M8 8 L312 8 L312 192 L8 192 Z",
    extra: "",
    river: "",
  }),
});

const SCENE_KIND = Object.freeze({
  bumper: "vehicle", vehicle: "vehicle",
  ridge: "ridge",
  window: "building",
  smoke: "smoke",
  circle: "circle",
  grenade: "grenade",
  killfeed: "killfeed", knock: "killfeed",
  bearing: "bearing",
  rotation: "rotation",
  comms: "comms",
});

const SCENE_LABELS = Object.freeze({
  vehicle: "차량 엄폐 · 앞/뒷범퍼 기준",
  ridge: "능선 · 첫 바위 · 등고선",
  building: "건물 · 층수 · 창문 면",
  smoke: "연막 벽 · 이동 경로",
  circle: "서클 · 자기장 · 진입로",
  grenade: "투척 궤적 · 노힐 마감",
  killfeed: "킬로그 · 기절 수 역산",
  bearing: "나침반 방위각 콜",
  rotation: "그리드 핑 · 이동로",
  comms: "콜 규율 · 핵심 압축",
});

function calloutFromQuestion(q) {
  const pills = (q && q.formulaPills) || [];
  const first = String(pills[0] || "");
  const cleaned = first.replace(/^[①-⑩]\s*/, "").replace(/^(어디|위치|Where)\s*:\s*/, "");
  return shortText(cleaned || (q && q.mapTag) || "콜아웃", 18);
}

function bearingFromQuestion(q) {
  const text = String((q && q.prompt) || "") + " " + ((q && q.formulaPills) || []).join(" ");
  const m = text.match(/(?:^|[^0-9])([0-3][0-9]{2})(?![0-9])/);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v >= 0 && v < 360 ? v : 45;
}

function gridCellLabel(x, y) {
  const col = Math.max(0, Math.min(GRID_COLS - 1, Math.floor(x / (MINIMAP_W / GRID_COLS))));
  const row = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor(y / (MINIMAP_H / GRID_ROWS))));
  return GRID_LETTERS.charAt(col) + (row + 1);
}

function marker(x, y, kind, label) {
  const fill = kind === "enemy" ? "#EF4444" : kind === "knocked" ? "#F59E0B" : "#2563EB";
  const parts = ["<g class=\"mm-" + kind + "\">"];
  if (kind === "knocked") {
    parts.push("<path d=\"M" + (x - 5) + " " + (y - 5) + " L" + (x + 5) + " " + (y + 5) + " M" + (x + 5) + " " + (y - 5) + " L" + (x - 5) + " " + (y + 5) + "\" stroke=\"" + fill + "\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  } else {
    parts.push("<circle cx=\"" + x + "\" cy=\"" + y + "\" r=\"6\" fill=\"" + fill + "\" stroke=\"#FFFFFF\" stroke-width=\"2\"/>");
  }
  if (label) {
    parts.push("<text x=\"" + (x + 9) + "\" y=\"" + (y + 4) + "\" font-size=\"9.5\" font-weight=\"800\" fill=\"" + fill + "\" paint-order=\"stroke\" stroke=\"#FFFFFF\" stroke-width=\"3\">" + escapeXml(label) + "</text>");
  }
  parts.push("</g>");
  return parts.join("");
}

function sceneOverlay(kind, rnd, q, pts) {
  const e = pts.enemy;
  const a = pts.ally;
  const out = [];
  if (kind === "vehicle") {
    out.push("<g class=\"mm-vehicle\"><rect x=\"" + (e.x - 30) + "\" y=\"" + (e.y - 9) + "\" width=\"26\" height=\"18\" rx=\"4\" fill=\"#B91C1C\" stroke=\"#7F1D1D\"/>"
      + "<text x=\"" + (e.x - 46) + "\" y=\"" + (e.y - 13) + "\" font-size=\"8\" font-weight=\"700\" fill=\"#1E3A8A\">앞범퍼</text>"
      + "<text x=\"" + (e.x - 14) + "\" y=\"" + (e.y + 22) + "\" font-size=\"8\" font-weight=\"800\" fill=\"#92400E\">뒷범퍼</text></g>");
  } else if (kind === "ridge") {
    for (let i = 0; i < 3; i++) {
      const off = i * 12;
      out.push("<path class=\"mm-ridge\" d=\"M" + (e.x - 70 + off) + " " + (e.y + 22 - off) + " Q" + e.x + " " + (e.y - 30 - off) + " " + (e.x + 70 - off) + " " + (e.y + 18 - off) + "\" fill=\"none\" stroke=\"#92400E\" stroke-opacity=\"" + (0.35 + i * 0.2) + "\" stroke-width=\"1.6\"/>");
    }
    out.push("<path d=\"M" + (e.x - 8) + " " + (e.y + 7) + " L" + e.x + " " + (e.y - 6) + " L" + (e.x + 9) + " " + (e.y + 7) + " Z\" fill=\"#78716C\"/>");
  } else if (kind === "building") {
    out.push("<g class=\"mm-building\"><rect x=\"" + (e.x - 22) + "\" y=\"" + (e.y - 18) + "\" width=\"44\" height=\"34\" rx=\"3\" fill=\"#FFFFFF\" stroke=\"#334155\" stroke-width=\"1.6\"/>"
      + "<rect x=\"" + (e.x - 16) + "\" y=\"" + (e.y - 12) + "\" width=\"10\" height=\"8\" fill=\"#93C5FD\"/><rect x=\"" + (e.x + 6) + "\" y=\"" + (e.y - 12) + "\" width=\"10\" height=\"8\" fill=\"#FCA5A5\"/>"
      + "<text x=\"" + (e.x - 20) + "\" y=\"" + (e.y + 28) + "\" font-size=\"8\" font-weight=\"800\" fill=\"#334155\">2층 · 창문 면</text></g>");
    out.push("<rect x=\"" + (e.x + 34) + "\" y=\"" + (e.y - 4) + "\" width=\"22\" height=\"18\" rx=\"2\" fill=\"#F8FAFC\" stroke=\"#64748B\"/>");
  } else if (kind === "smoke") {
    for (let i = 0; i < 4; i++) {
      const sx = a.x + (e.x - a.x) * (0.3 + i * 0.13);
      const sy = a.y + (e.y - a.y) * (0.3 + i * 0.13) - 14;
      out.push("<circle class=\"mm-smoke\" cx=\"" + round1(sx) + "\" cy=\"" + round1(sy) + "\" r=\"11\" fill=\"#CBD5E1\" fill-opacity=\"0.85\"/>");
    }
    out.push("<path d=\"M" + a.x + " " + a.y + " Q" + round1((a.x + e.x) / 2) + " " + round1((a.y + e.y) / 2 + 26) + " " + (e.x - 20) + " " + (e.y + 10) + "\" fill=\"none\" stroke=\"#2563EB\" stroke-width=\"2\" stroke-dasharray=\"4 3\"/>");
  } else if (kind === "circle") {
    const cx = round1(MINIMAP_W * (0.45 + rnd() * 0.15));
    const cy = round1(MINIMAP_H * (0.42 + rnd() * 0.12));
    out.push("<circle class=\"mm-bluezone\" cx=\"" + cx + "\" cy=\"" + cy + "\" r=\"86\" fill=\"none\" stroke=\"#2563EB\" stroke-width=\"2\" stroke-opacity=\"0.7\"/>");
    out.push("<circle class=\"mm-safezone\" cx=\"" + round1(cx + 18) + "\" cy=\"" + round1(cy - 6) + "\" r=\"44\" fill=\"#FFFFFF\" fill-opacity=\"0.35\" stroke=\"#FFFFFF\" stroke-width=\"2.4\"/>");
    out.push("<path d=\"M" + a.x + " " + a.y + " L" + round1(cx + 4) + " " + round1(cy + 18) + "\" stroke=\"#0F172A\" stroke-width=\"2\" stroke-dasharray=\"5 3\" marker-end=\"url(#" + pts.arrowId + ")\"/>");
  } else if (kind === "grenade") {
    out.push("<path class=\"mm-throw\" d=\"M" + a.x + " " + a.y + " Q" + round1((a.x + e.x) / 2) + " " + round1(Math.min(a.y, e.y) - 46) + " " + e.x + " " + e.y + "\" fill=\"none\" stroke=\"#B45309\" stroke-width=\"2\" stroke-dasharray=\"3 3\"/>");
    out.push("<circle cx=\"" + e.x + "\" cy=\"" + e.y + "\" r=\"16\" fill=\"#FDE68A\" fill-opacity=\"0.6\" stroke=\"#F59E0B\" stroke-width=\"1.4\"/>");
  } else if (kind === "killfeed") {
    out.push(marker(e.x + 20, e.y - 14, "knocked", ""));
    out.push(marker(e.x - 18, e.y + 16, "knocked", ""));
    out.push("<g class=\"mm-feed\"><rect x=\"206\" y=\"10\" width=\"104\" height=\"36\" rx=\"6\" fill=\"#0F172A\" fill-opacity=\"0.78\"/>"
      + "<text x=\"214\" y=\"24\" font-size=\"8.5\" font-weight=\"700\" fill=\"#FCA5A5\">기절 2 · 남은 적 1~2</text>"
      + "<text x=\"214\" y=\"38\" font-size=\"8.5\" font-weight=\"700\" fill=\"#E2E8F0\">스쿼드 4 − 확킬/기절 역산</text></g>");
  } else if (kind === "bearing") {
    const deg = bearingFromQuestion(q);
    const rad = (deg - 90) * Math.PI / 180;
    const ex = round1(a.x + Math.cos(rad) * 70);
    const ey = round1(a.y + Math.sin(rad) * 70);
    out.push("<circle class=\"mm-compass\" cx=\"" + a.x + "\" cy=\"" + a.y + "\" r=\"30\" fill=\"#FFFFFF\" fill-opacity=\"0.6\" stroke=\"#334155\" stroke-width=\"1.2\"/>");
    out.push("<path d=\"M" + a.x + " " + a.y + " L" + ex + " " + ey + "\" stroke=\"#4F46E5\" stroke-width=\"2.4\" marker-end=\"url(#" + pts.arrowId + ")\"/>");
    out.push("<text class=\"mm-bearing\" x=\"" + (a.x - 14) + "\" y=\"" + (a.y + 44) + "\" font-size=\"10\" font-weight=\"900\" fill=\"#4F46E5\">방위 " + String(deg).padStart(3, "0") + "</text>");
  } else if (kind === "rotation") {
    out.push("<path class=\"mm-route\" d=\"M" + a.x + " " + a.y + " C" + round1(a.x + 40) + " " + round1(a.y - 50) + " " + round1(e.x - 50) + " " + round1(e.y + 40) + " " + e.x + " " + e.y + "\" fill=\"none\" stroke=\"#0F766E\" stroke-width=\"2.4\" stroke-dasharray=\"6 4\"/>");
    out.push("<path d=\"M" + e.x + " " + (e.y - 22) + " l6 10 h-12 Z\" fill=\"#F59E0B\" stroke=\"#FFFFFF\"/>");
  } else if (kind === "comms") {
    out.push("<g class=\"mm-comms\"><rect x=\"" + (a.x + 10) + "\" y=\"" + (a.y - 38) + "\" width=\"86\" height=\"24\" rx=\"12\" fill=\"#FFFFFF\" stroke=\"#4F46E5\"/>"
      + "<text x=\"" + (a.x + 22) + "\" y=\"" + (a.y - 22) + "\" font-size=\"9\" font-weight=\"800\" fill=\"#4F46E5\">어디 → 상태 → 행동</text></g>");
  }
  return out.join("");
}

// q: 브리핑 문항(BANK.BRIEFING_QUESTIONS 항목) · opts: { compact }
function renderMinimapSvg(q, opts) {
  const o = opts || {};
  const mapKey = q && MAP_THEMES[q.mapKey] ? q.mapKey : "common";
  const theme = MAP_THEMES[mapKey];
  const kind = SCENE_KIND[q && q.category] || "comms";
  const rnd = seededRandom((q && q.id) || "mri");
  const ally = { x: Math.round(56 + rnd() * 60), y: Math.round(118 + rnd() * 44) };
  const enemy = { x: Math.round(176 + rnd() * 70), y: Math.round(58 + rnd() * 54) };
  const callout = calloutFromQuestion(q);
  const cell = gridCellLabel(enemy.x, enemy.y);
  const arrowId = "mm-arrow-" + String((q && q.id) || "x").replace(/[^A-Za-z0-9-]/g, "") + (o.compact ? "-c" : "");
  const title = theme.label + " 전술 미니맵 · " + SCENE_LABELS[kind];
  const parts = [];
  parts.push("<svg class=\"mm-svg\" viewBox=\"0 0 " + MINIMAP_W + " " + MINIMAP_H + "\" xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"" + escapeXml(title + " · " + callout) + "\" data-map=\"" + mapKey + "\" data-scene=\"" + kind + "\">");
  parts.push("<defs><marker id=\"" + arrowId + "\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"6\" markerHeight=\"6\" orient=\"auto-start-reverse\"><path d=\"M0 0 L10 5 L0 10 Z\" fill=\"#0F172A\"/></marker></defs>");
  parts.push("<rect width=\"" + MINIMAP_W + "\" height=\"" + MINIMAP_H + "\" fill=\"" + theme.water + "\"/>");
  parts.push("<path class=\"mm-land\" d=\"" + theme.island + "\" fill=\"" + theme.land + "\" stroke=\"" + theme.land2 + "\" stroke-width=\"2\"/>");
  if (theme.extra) parts.push("<path d=\"" + theme.extra + "\" fill=\"" + theme.land + "\" stroke=\"" + theme.land2 + "\" stroke-width=\"2\"/>");
  // 지형 질감(맵별 분위기): 언덕 등고선 · 논 · 도심 블록
  for (let i = 0; i < 5; i++) {
    const hx = round1(30 + rnd() * 260);
    const hy = round1(30 + rnd() * 140);
    if (mapKey === "rondo") {
      parts.push("<rect x=\"" + hx + "\" y=\"" + hy + "\" width=\"" + round1(12 + rnd() * 16) + "\" height=\"" + round1(10 + rnd() * 12) + "\" fill=\"" + theme.land2 + "\" opacity=\"0.8\"/>");
    } else if (mapKey === "taego") {
      parts.push("<rect x=\"" + hx + "\" y=\"" + hy + "\" width=\"26\" height=\"14\" fill=\"none\" stroke=\"" + theme.land2 + "\" stroke-width=\"1.4\"/>");
    } else if (mapKey !== "common") {
      parts.push("<ellipse cx=\"" + hx + "\" cy=\"" + hy + "\" rx=\"" + round1(14 + rnd() * 18) + "\" ry=\"" + round1(8 + rnd() * 10) + "\" fill=\"none\" stroke=\"" + theme.land2 + "\" stroke-width=\"1.4\"/>");
    }
  }
  if (theme.river) parts.push("<path class=\"mm-river\" d=\"" + theme.river + "\" fill=\"none\" stroke=\"" + theme.water + "\" stroke-width=\"7\" stroke-linecap=\"round\"/>");
  // 그리드(A~H · 1~5)
  const gw = MINIMAP_W / GRID_COLS;
  const gh = MINIMAP_H / GRID_ROWS;
  const grid = [];
  for (let c = 1; c < GRID_COLS; c++) grid.push("M" + round1(c * gw) + " 0V" + MINIMAP_H);
  for (let r = 1; r < GRID_ROWS; r++) grid.push("M0 " + round1(r * gh) + "H" + MINIMAP_W);
  parts.push("<path class=\"mm-grid\" d=\"" + grid.join(" ") + "\" stroke=\"#0F172A\" stroke-opacity=\"0.12\" stroke-width=\"1\"/>");
  if (!o.compact) {
    for (let c = 0; c < GRID_COLS; c++) parts.push("<text x=\"" + round1(c * gw + 3) + "\" y=\"10\" font-size=\"7\" font-weight=\"700\" fill=\"#0F172A\" fill-opacity=\"0.45\">" + GRID_LETTERS.charAt(c) + "</text>");
    for (let r = 0; r < GRID_ROWS; r++) parts.push("<text x=\"3\" y=\"" + round1(r * gh + 20) + "\" font-size=\"7\" font-weight=\"700\" fill=\"#0F172A\" fill-opacity=\"0.45\">" + (r + 1) + "</text>");
  }
  // 상황 오버레이 + 아군/적 콜아웃
  parts.push(sceneOverlay(kind, rnd, q, { ally: ally, enemy: enemy, arrowId: arrowId }));
  parts.push(marker(ally.x, ally.y, "ally", "아군"));
  parts.push(marker(enemy.x, enemy.y, "enemy", callout));
  // 나침반 N · 그리드 셀 · 맵 라벨
  parts.push("<g class=\"mm-north\"><circle cx=\"" + (MINIMAP_W - 18) + "\" cy=\"" + (MINIMAP_H - 20) + "\" r=\"11\" fill=\"#FFFFFF\" stroke=\"#334155\"/><path d=\"M" + (MINIMAP_W - 18) + " " + (MINIMAP_H - 29) + " l4 9 h-8 Z\" fill=\"#DC2626\"/><text x=\"" + (MINIMAP_W - 21) + "\" y=\"" + (MINIMAP_H - 13) + "\" font-size=\"7\" font-weight=\"900\" fill=\"#334155\">N</text></g>");
  parts.push("<g class=\"mm-badge\"><rect x=\"8\" y=\"" + (MINIMAP_H - 26) + "\" width=\"" + (o.compact ? 76 : 118) + "\" height=\"18\" rx=\"9\" fill=\"#FFFFFF\" fill-opacity=\"0.92\"/><text x=\"16\" y=\"" + (MINIMAP_H - 13) + "\" font-size=\"9\" font-weight=\"800\" fill=\"" + theme.ink + "\">" + escapeXml(theme.label + " · " + cell + (o.compact ? "" : " 그리드")) + "</text></g>");
  parts.push("</svg>");
  return parts.join("");
}

function minimapMeta(q) {
  const mapKey = q && MAP_THEMES[q.mapKey] ? q.mapKey : "common";
  const kind = SCENE_KIND[q && q.category] || "comms";
  return { mapKey: mapKey, mapLabel: MAP_THEMES[mapKey].label, scene: kind, sceneLabel: SCENE_LABELS[kind], callout: calloutFromQuestion(q) };
}

// ── 4) Phase 5: GmI 5v5 폭파 랭크전 라이브 관전 & 시즌 랭킹 카드 ──────────────
//   공개 읽기 전용 CORS 엔드포인트를 30초마다 읽는다(브라우저 fetch · 쿠키 미전송 · 8초 타임아웃).
//   응답은 믿지 않는다: 필드를 화이트리스트로만 골라 길이·범위를 자르고, 화면에는 textContent 로만 넣는다(innerHTML 0).
//   room_pw(내전 방 비밀번호) · room_name 은 공개 앱에 띄우지 않는다 — 방 정보는 GmI 디스코드에서만 안내.
const BOMB_LIVE = Object.freeze({
  url: "https://worker-production-06b8.up.railway.app/bomb/live",
  pollMs: 30000,
  timeoutMs: 8000,
  maxBytes: 65536,
  discordUrl: "https://discord.gg/YfZD8d22wJ",
  teamSize: 5,
  topMax: 10,
});
const BOMB_STATUS_LABELS = Object.freeze({
  playing: "경기 중",
  live: "경기 중",
  waiting: "대기 중",
  lobby: "대기 중",
  picking: "팀 구성 중",
  drafting: "팀 구성 중",
  finished: "경기 종료",
  done: "경기 종료",
});

// 제어문자 · 양방향 덮어쓰기 문자(RLO 등) · 영폭 문자를 지우고 코드포인트 기준으로 자른다
function bombText(raw, max) {
  const s = String(raw == null ? "" : raw)
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, "")
    .trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join("");
}

function bombInt(raw, min, max) {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function bombPlayer(p, rank) {
  const o = p && typeof p === "object" ? p : {};
  const wins = bombInt(o.wins, 0, 99999);
  const losses = bombInt(o.losses, 0, 99999);
  const games = wins + losses;
  return {
    rank: rank,
    nick: bombText(o.nick, 16) || "익명",
    tier: bombText(o.tier, 12),
    rp: bombInt(o.rp, 0, 999999),
    mmr: bombInt(o.mmr, 0, 99999),
    wins: wins,
    losses: losses,
    winRatePct: games ? Math.round((wins / games) * 100) : 0,
  };
}

function bombTeam(raw) {
  return (Array.isArray(raw) ? raw : []).slice(0, BOMB_LIVE.teamSize).map(function (p) { return bombPlayer(p, 0); });
}

function bombAvg(raw, team) {
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return Math.round(Math.min(n, 99999));
  if (!team.length) return 0;
  return Math.round(team.reduce(function (a, p) { return a + p.mmr; }, 0) / team.length);
}

function bombMatch(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const teamA = bombTeam(raw.team_a);
  const teamB = bombTeam(raw.team_b);
  const statusKey = String(raw.status || "").toLowerCase();
  const winnerKey = String(raw.winner || "").toLowerCase();
  return {
    id: bombInt(raw.id, 0, 99999999),
    status: Object.prototype.hasOwnProperty.call(BOMB_STATUS_LABELS, statusKey) ? statusKey : "unknown",
    statusLabel: BOMB_STATUS_LABELS[statusKey] || "진행 상황 확인 중",
    teamA: teamA,
    teamB: teamB,
    avgA: bombAvg(raw.a_avg_mmr, teamA),
    avgB: bombAvg(raw.b_avg_mmr, teamB),
    scoreA: raw.score_a == null ? null : bombInt(raw.score_a, 0, 99),
    scoreB: raw.score_b == null ? null : bombInt(raw.score_b, 0, 99),
    winner: winnerKey === "a" || winnerKey === "team_a" ? "A" : winnerKey === "b" || winnerKey === "team_b" ? "B" : "",
  };
}

// /bomb/live 응답 → 화면용 안전한 객체(실패·이상 응답이면 ok:false)
function normalizeBombLive(json) {
  if (!json || typeof json !== "object" || Array.isArray(json) || json.ok !== true) return { ok: false };
  const top = (Array.isArray(json.season_top) ? json.season_top : []).slice(0, BOMB_LIVE.topMax)
    .map(function (p, i) { return bombPlayer(p, i + 1); });
  return {
    ok: true,
    season: bombInt(json.season, 0, 999),
    lobbyCount: bombInt(json.lobby_count, 0, 9999),
    active: bombMatch(json.active_match),
    last: bombMatch(json.last_match),
    top: top,
  };
}

function bombLiveHeadline(state) {
  if (!state || !state.ok) return "지금은 라이브 정보를 불러올 수 없어요";
  const a = state.active;
  if (a && (a.status === "playing" || a.status === "unknown")) {
    return "LIVE · 시즌 " + state.season + " 5v5 " + a.statusLabel + " · 평균 MMR " + a.avgA + " vs " + a.avgB;
  }
  if (a) return "시즌 " + state.season + " · " + a.statusLabel + " · 대기실 " + state.lobbyCount + "명";
  return "시즌 " + state.season + " · 지금 진행 중인 경기 없음 · 대기실 " + state.lobbyCount + "명";
}

// ── 5) Phase 9: 실사 장면 위 3D 전술 SVG 오버레이 (시야각 콘 · 3D 투시 화살표 · 연막 구름 · 접지 링) ──
const T3D_W = 960;
const T3D_H = 540;
const T3D_TONES = Object.freeze({
  danger: Object.freeze({ stroke: "#FB7185", glow: "#EF4444", fill: "#EF4444" }),
  ally: Object.freeze({ stroke: "#38BDF8", glow: "#2563EB", fill: "#38BDF8" }),
  warn: Object.freeze({ stroke: "#FBBF24", glow: "#D97706", fill: "#F59E0B" }),
  smoke: Object.freeze({ stroke: "#E2E8F0", glow: "#94A3B8", fill: "#F8FAFC" }),
});

function pctX(v) { return round1(Math.max(2, Math.min(98, Number(v) || 50)) * T3D_W / 100); }
function pctY(v) { return round1(Math.max(2, Math.min(98, Number(v) || 50)) * T3D_H / 100); }

function renderTacticalSceneSvg(q) {
  const item = q && typeof q === "object" ? q : {};
  const t = item.tactical3d && typeof item.tactical3d === "object" ? item.tactical3d : null;
  const rawId = String(item.id || "q").replace(/[^a-zA-Z0-9_-]/g, "");
  const uid = "t3d-" + (rawId || "q");
  if (!t) {
    return "<svg class=\"t3d-svg\" viewBox=\"0 0 " + T3D_W + " " + T3D_H + "\" aria-hidden=\"true\"></svg>";
  }
  const parts = [];
  parts.push("<svg class=\"t3d-svg\" viewBox=\"0 0 " + T3D_W + " " + T3D_H + "\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\">");
  parts.push("<defs>");
  for (const toneKey of ["danger", "ally", "warn", "smoke"]) {
    const c = T3D_TONES[toneKey];
    parts.push("<marker id=\"" + uid + "-arr-" + toneKey + "\" viewBox=\"0 0 12 12\" refX=\"9\" refY=\"6\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto\">"
      + "<path d=\"M1 1.5 L11 6 L1 10.5 L3.4 6 Z\" fill=\"" + c.stroke + "\"/></marker>");
  }
  parts.push("<radialGradient id=\"" + uid + "-cone-danger\" cx=\"0%\" cy=\"50%\" r=\"100%\"><stop offset=\"0%\" stop-color=\"#EF4444\" stop-opacity=\"0.42\"/><stop offset=\"100%\" stop-color=\"#EF4444\" stop-opacity=\"0\"/></radialGradient>");
  parts.push("<radialGradient id=\"" + uid + "-cone-ally\" cx=\"0%\" cy=\"50%\" r=\"100%\"><stop offset=\"0%\" stop-color=\"#38BDF8\" stop-opacity=\"0.38\"/><stop offset=\"100%\" stop-color=\"#38BDF8\" stop-opacity=\"0\"/></radialGradient>");
  parts.push("<filter id=\"" + uid + "-glow\" x=\"-20%\" y=\"-20%\" width=\"140%\" height=\"140%\"><feDropShadow dx=\"0\" dy=\"4\" stdDeviation=\"4\" flood-color=\"#020617\" flood-opacity=\"0.65\"/></filter>");
  parts.push("</defs>");

  // 1) 시야각 / 사선 콘
  if (t.cone) {
    const cx = pctX(t.cone.fromX);
    const cy = pctY(t.cone.fromY);
    const ang = Number(t.cone.angle) || 0;
    const sp = Math.max(16, Math.min(90, Number(t.cone.spread) || 44));
    const len = 250;
    const a1 = (ang - sp / 2) * Math.PI / 180;
    const a2 = (ang + sp / 2) * Math.PI / 180;
    const x1 = round1(cx + Math.cos(a1) * len);
    const y1 = round1(cy + Math.sin(a1) * len);
    const x2 = round1(cx + Math.cos(a2) * len);
    const y2 = round1(cy + Math.sin(a2) * len);
    const coneTone = t.cone.tone === "ally" ? "ally" : "danger";
    const strokeC = T3D_TONES[coneTone].stroke;
    parts.push("<path class=\"t3d-cone\" d=\"M" + cx + " " + cy + " L" + x1 + " " + y1 + " A" + len + " " + len + " 0 0 1 " + x2 + " " + y2 + " Z\" fill=\"url(#" + uid + "-cone-" + coneTone + ")\" stroke=\"" + strokeC + "\" stroke-opacity=\"0.42\" stroke-width=\"1.6\" stroke-dasharray=\"6 5\"/>");
  }

  // 2) 투시 곡선 화살표 + 연막 볼륨
  const arrows = Array.isArray(t.arrows) ? t.arrows : [];
  arrows.forEach(function (ar) {
    const x1 = pctX(ar.x1);
    const y1 = pctY(ar.y1);
    const cx = pctX(ar.cx);
    const cy = pctY(ar.cy);
    const x2 = pctX(ar.x2);
    const y2 = pctY(ar.y2);
    const tk = T3D_TONES[ar.tone] ? ar.tone : "ally";
    const tc = T3D_TONES[tk];
    if (tk === "smoke") {
      // 베지어 경로를 따라 연막 구름 5개를 띄운다
      for (let i = 0; i <= 4; i++) {
        const u = i / 4;
        const mu = 1 - u;
        const sx = round1(mu * mu * x1 + 2 * mu * u * cx + u * u * x2);
        const sy = round1(mu * mu * y1 + 2 * mu * u * cy + u * u * y2);
        parts.push("<ellipse class=\"t3d-smoke-puff\" cx=\"" + sx + "\" cy=\"" + sy + "\" rx=\"" + (34 + (i % 2) * 8) + "\" ry=\"" + (22 + (i % 2) * 4) + "\" fill=\"#F8FAFC\" fill-opacity=\"0.46\" stroke=\"#CBD5E1\" stroke-opacity=\"0.55\" stroke-width=\"1.5\"/>");
      }
      parts.push("<path class=\"t3d-arrow\" d=\"M" + x1 + " " + y1 + " Q" + cx + " " + cy + " " + x2 + " " + y2 + "\" fill=\"none\" stroke=\"#F8FAFC\" stroke-width=\"3\" stroke-dasharray=\"8 6\" stroke-linecap=\"round\" filter=\"url(#" + uid + "-glow)\"/>");
    } else {
      const dash = tk === "warn" ? " stroke-dasharray=\"10 6\"" : "";
      parts.push("<path class=\"t3d-arrow-shadow\" d=\"M" + x1 + " " + (y1 + 6) + " Q" + cx + " " + (cy + 8) + " " + x2 + " " + (y2 + 6) + "\" fill=\"none\" stroke=\"#020617\" stroke-opacity=\"0.45\" stroke-width=\"7\" stroke-linecap=\"round\"/>");
      parts.push("<path class=\"t3d-arrow\" d=\"M" + x1 + " " + y1 + " Q" + cx + " " + cy + " " + x2 + " " + y2 + "\" fill=\"none\" stroke=\"" + tc.stroke + "\" stroke-width=\"4.5\" stroke-linecap=\"round\"" + dash + " marker-end=\"url(#" + uid + "-arr-" + tk + ")\" filter=\"url(#" + uid + "-glow)\"/>");
    }
  });

  // 3) 적 · 아군 접지 3D 타원 링
  if (t.target) {
    const tx = pctX(t.target.x);
    const ty = pctY(t.target.y);
    parts.push("<g class=\"t3d-ring-enemy\">"
      + "<ellipse cx=\"" + tx + "\" cy=\"" + ty + "\" rx=\"34\" ry=\"15\" fill=\"#EF4444\" fill-opacity=\"0.22\" stroke=\"#FB7185\" stroke-width=\"2.4\"/>"
      + "<ellipse cx=\"" + tx + "\" cy=\"" + ty + "\" rx=\"16\" ry=\"7\" fill=\"#EF4444\" fill-opacity=\"0.45\" stroke=\"#FFFFFF\" stroke-width=\"1.6\"/>"
      + "</g>");
  }
  if (t.ally) {
    const ax = pctX(t.ally.x);
    const ay = pctY(t.ally.y);
    parts.push("<g class=\"t3d-ring-ally\">"
      + "<ellipse cx=\"" + ax + "\" cy=\"" + ay + "\" rx=\"28\" ry=\"12\" fill=\"#2563EB\" fill-opacity=\"0.24\" stroke=\"#38BDF8\" stroke-width=\"2.2\"/>"
      + "<ellipse cx=\"" + ax + "\" cy=\"" + ay + "\" rx=\"12\" ry=\"5.5\" fill=\"#38BDF8\" fill-opacity=\"0.55\" stroke=\"#FFFFFF\" stroke-width=\"1.5\"/>"
      + "</g>");
  }

  parts.push("</svg>");
  return parts.join("");
}

// ── 6) GmI 공식 시즌(9회~) 1~9티어 라이브 정규화 (/api/killrace/career?season=official · /api/killrace/tiers 공용) ──
const GMI_OFFICIAL_TIERS = Object.freeze({
  path: "/api/killrace/career?season=official",
  tiersPath: "/api/killrace/tiers",
  boardUrl: "https://kill.mriacademy.gg/killnaegi-tiers.html",
  timeoutMs: 8000,
  maxBytes: 131072,
  topMax: 6,
  officialSinceEventId: 10,
});

// 수능형 1~9 상대 티어 컷라인 (killrace-tier.cjs SSOT 정본과 동일)
const GMI_OFFICIAL_TIER_META = Object.freeze([
  Object.freeze({ tier: 1, label: "챌린저", short: "챌린저", band: "상위 4%", cutoff: 0.04 }),
  Object.freeze({ tier: 2, label: "그랜드마스터", short: "그마", band: "상위 11%", cutoff: 0.11 }),
  Object.freeze({ tier: 3, label: "마스터", short: "마스터", band: "상위 23%", cutoff: 0.23 }),
  Object.freeze({ tier: 4, label: "다이아", short: "다이아", band: "상위 40%", cutoff: 0.40 }),
  Object.freeze({ tier: 5, label: "에메랄드", short: "에메랄드", band: "상위 60%", cutoff: 0.60 }),
  Object.freeze({ tier: 6, label: "플래티넘", short: "플래티넘", band: "상위 77%", cutoff: 0.77 }),
  Object.freeze({ tier: 7, label: "골드", short: "골드", band: "상위 89%", cutoff: 0.89 }),
  Object.freeze({ tier: 8, label: "실버", short: "실버", band: "상위 96%", cutoff: 0.96 }),
  Object.freeze({ tier: 9, label: "브론즈", short: "브론즈", band: "하위 4%", cutoff: 1.0 }),
]);

const GMI_RANKED_TIER_BONUS = Object.freeze({
  survivor: 1.2,
  master: 0.8,
  diamond: 0.5,
  crystal: 0.3,
  platinum: 0.15,
  gold: 0,
  silver: 0,
  bronze: 0,
});
const GMI_RANKED_TIER_FALLBACK = Object.freeze({
  survivor: 8.0,
  master: 6.5,
  diamond: 5.2,
  crystal: 4.4,
  platinum: 3.6,
  gold: 2.8,
  silver: 2.1,
  bronze: 1.5,
});

function round2Num(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function parseOfficialRankedScore(p) {
  const rk = p && p.rankedStats && typeof p.rankedStats === "object" ? p.rankedStats : null;
  if (!rk) return null;
  if (rk.rankedScore != null && Number.isFinite(Number(rk.rankedScore))) {
    return { rankedScore: round2Num(Number(rk.rankedScore)), avgDamage: rk.avgDamage != null ? Math.round(Number(rk.avgDamage)) : 0, avgKills: rk.avgKills != null ? round2Num(Number(rk.avgKills)) : 0 };
  }
  const rp = rk.bestRp != null ? Number(rk.bestRp) : (rk.rp != null ? Number(rk.rp) : 0);
  const s = String(rk.tierLabel || rk.tier || "").trim().toLowerCase();
  let key = null;
  if (rp >= 3700 || s.indexOf("survivor") >= 0 || s.indexOf("서바이버") >= 0) key = "survivor";
  else if (s.indexOf("master") >= 0 || s.indexOf("마스터") >= 0) key = "master";
  else if (s.indexOf("diamond") >= 0 || s.indexOf("다이아") >= 0) key = "diamond";
  else if (s.indexOf("crystal") >= 0 || s.indexOf("크리스탈") >= 0) key = "crystal";
  else if (s.indexOf("platinum") >= 0 || s.indexOf("플래티넘") >= 0) key = "platinum";
  else if (s.indexOf("gold") >= 0 || s.indexOf("골드") >= 0) key = "gold";
  else if (s.indexOf("silver") >= 0 || s.indexOf("실버") >= 0) key = "silver";
  else if (s.indexOf("bronze") >= 0 || s.indexOf("브론즈") >= 0) key = "bronze";
  const hasDmg = rk.avgDamage != null && rk.avgDamage !== "" && Number.isFinite(Number(rk.avgDamage));
  const hasKills = rk.avgKills != null && rk.avgKills !== "" && Number.isFinite(Number(rk.avgKills));
  if (!hasDmg && !hasKills && !key) return null;
  const bonus = key && Object.prototype.hasOwnProperty.call(GMI_RANKED_TIER_BONUS, key) ? GMI_RANKED_TIER_BONUS[key] : 0;
  let score;
  let avgDamage = 0;
  let avgKills = 0;
  if (hasDmg || hasKills) {
    avgDamage = hasDmg ? Math.max(0, Number(rk.avgDamage)) : Math.max(0, Number(rk.avgKills)) * 150;
    avgKills = hasKills ? Math.max(0, Number(rk.avgKills)) : Math.max(0, Number(rk.avgDamage)) / 160;
    score = round2Num(avgKills + avgDamage / 100 + bonus);
  } else {
    score = round2Num(GMI_RANKED_TIER_FALLBACK[key] || 2.0);
  }
  return { rankedScore: score, avgDamage: Math.round(avgDamage), avgKills: round2Num(avgKills) };
}

function normalizeOfficialCareer(json) {
  const srcList = json && typeof json === "object" && !Array.isArray(json)
    ? (Array.isArray(json.players) ? json.players : (Array.isArray(json.list) ? json.list : null))
    : null;
  if (!srcList) {
    return { ok: false };
  }
  const events = Array.isArray(json.events)
    ? json.events.map(function (n) { return Math.trunc(Number(n)); }).filter(function (n) { return Number.isFinite(n) && n > 0; })
    : [];
  const minGames = bombInt(json.minGames == null ? 10 : json.minGames, 1, 100);
  const prepared = [];
  const firstPool = [];
  for (let i = 0; i < srcList.length && i < 200; i++) {
    const p = srcList[i];
    if (!p || typeof p !== "object") continue;
    const ign = bombText(p.ign, 24);
    if (!ign) continue;
    const games = bombInt(p.games, 0, 9999);
    const kills = bombInt(p.kills, 0, 99999);
    const damage = bombInt(p.damage, 0, 9999999);
    const killsPerGame = Number.isFinite(Number(p.killsPerGame))
      ? round2Num(Math.max(0, Number(p.killsPerGame)))
      : (games > 0 ? round2Num(kills / games) : 0);
    const damagePerGame = Number.isFinite(Number(p.damagePerGame))
      ? Math.max(0, Math.round(Number(p.damagePerGame)))
      : (Number.isFinite(Number(p.avgDmg))
        ? Math.max(0, Math.round(Number(p.avgDmg)))
        : (games > 0 ? Math.round(damage / games) : 0));
    const personalScore = games > 0 ? round2Num((kills + damage / 100) / games) : null;
    let teamScore = null;
    let combinedScore = personalScore;
    if (games > 0 && personalScore != null) {
      const hasTeam = p.teamDamage != null || p.teamDamagePerGame != null || p.teamChickens != null || p.chickens != null || p.teamChickenRate != null || p.teamWinStreakBonus != null || p.teamWinStreakPerGame != null;
      if (hasTeam) {
        const tSize = Math.max(1, Math.min(4, Number(p.teamSizeAvg != null ? p.teamSizeAvg : (p.teamSize != null ? p.teamSize : 4)) || 4));
        const tDpg = p.teamDamagePerGame != null ? Math.max(0, Number(p.teamDamagePerGame) || 0) : (p.teamDamage != null ? Math.max(0, Number(p.teamDamage) || 0) / games : 0);
        const cRate = p.teamChickenRate != null ? Math.max(0, Math.min(1, Number(p.teamChickenRate) || 0)) : Math.max(0, Math.min(1, (Number(p.teamChickens != null ? p.teamChickens : (p.chickens || 0)) || 0) / games));
        const sPg = p.teamWinStreakPerGame != null ? Math.max(0, Number(p.teamWinStreakPerGame) || 0) : (p.teamWinStreakBonus != null ? Math.max(0, Number(p.teamWinStreakBonus) || 0) / games : 0);
        teamScore = round2Num(((tDpg / tSize) / 100) * 1.4 + cRate * 2.5 + sPg);
        combinedScore = round2Num(0.9 * personalScore + 0.1 * teamScore);
      }
    }
    const rk = parseOfficialRankedScore(p);
    let finalScore = null;
    let isFirst = false;
    let blendMode = "first_participation";
    let tierSource = "first_participation";
    let rankedBlended = false;
    if (games >= minGames && combinedScore != null) {
      finalScore = combinedScore;
      blendMode = "killrace_only";
      tierSource = "killrace";
      rankedBlended = false;
    } else if (games > 0 && combinedScore != null && rk) {
      const wKr = round2Num(games / minGames);
      const wRk = round2Num((minGames - games) / minGames);
      finalScore = round2Num(combinedScore * wKr + rk.rankedScore * wRk);
      blendMode = "blended";
      tierSource = "blended";
      rankedBlended = true;
    } else if (games > 0 && combinedScore != null) {
      finalScore = combinedScore;
      blendMode = "killrace_low_sample";
      tierSource = "killrace";
      rankedBlended = false;
    } else if (rk) {
      finalScore = rk.rankedScore;
      blendMode = "ranked_only";
      tierSource = "ranked_only";
      rankedBlended = true;
    } else {
      isFirst = true;
    }
    const sample = p.sample === "ok" || games >= minGames ? "ok" : "low";
    const row = {
      idx: i,
      ign: ign,
      games: games,
      kills: kills,
      damage: damage,
      killsPerGame: killsPerGame,
      damagePerGame: damagePerGame,
      ptsPerGame: finalScore != null ? finalScore : (combinedScore != null ? combinedScore : 0),
      personalScore: personalScore,
      teamScore: teamScore,
      combinedScore: combinedScore,
      finalScore: finalScore,
      provisional: games <= 5,
      blendMode: blendMode,
      tierSource: tierSource,
      rankedBlended: rankedBlended,
      tieDmg: games > 0 ? damagePerGame : (rk ? rk.avgDamage : 0),
      tieKpg: games > 0 ? killsPerGame : (rk ? rk.avgKills : 0),
      teamTopKills: bombInt(p.teamTopKills, 0, 9999),
      sample: sample,
      isFirstParticipation: isFirst,
    };
    if (isFirst) firstPool.push(row);
    else prepared.push(row);
  }
  prepared.sort(function (a, b) {
    return (b.finalScore - a.finalScore)
      || (b.tieDmg - a.tieDmg)
      || (b.tieKpg - a.tieKpg)
      || (b.games - a.games)
      || a.ign.localeCompare(b.ign)
      || (a.idx - b.idx);
  });
  const N = prepared.length;
  const counts = GMI_OFFICIAL_TIER_META.map(function (m) {
    return { tier: m.tier, label: m.label, short: m.short, band: m.band, count: 0 };
  });
  const ranked = prepared.map(function (item, i) {
    let rankIdx = i;
    while (
      rankIdx > 0 &&
      prepared[rankIdx - 1].finalScore === item.finalScore &&
      prepared[rankIdx - 1].tieDmg === item.tieDmg &&
      prepared[rankIdx - 1].tieKpg === item.tieKpg
    ) {
      rankIdx--;
    }
    const pct = N <= 1 ? 0 : rankIdx / (N - 1);
    let meta = GMI_OFFICIAL_TIER_META[GMI_OFFICIAL_TIER_META.length - 1];
    for (let t = 0; t < GMI_OFFICIAL_TIER_META.length; t++) {
      if (pct <= GMI_OFFICIAL_TIER_META[t].cutoff + 1e-9) {
        meta = GMI_OFFICIAL_TIER_META[t];
        break;
      }
    }
    counts[meta.tier - 1].count += 1;
    return {
      rank: rankIdx + 1,
      ign: item.ign,
      games: item.games,
      kills: item.kills,
      damage: item.damage,
      killsPerGame: item.killsPerGame,
      damagePerGame: item.damagePerGame,
      ptsPerGame: item.ptsPerGame,
      personalScore: item.personalScore,
      finalScore: item.finalScore,
      blendMode: item.blendMode,
      tierSource: item.tierSource,
      rankedBlended: item.rankedBlended,
      teamTopKills: item.teamTopKills,
      sample: item.sample,
      isFirstParticipation: false,
      relativeTier: meta.tier,
      tierLabel: meta.label,
      tierShort: meta.short,
      tierBand: meta.band,
      percentile: Math.round(pct * 1000) / 10,
    };
  });
  firstPool.sort(function (a, b) { return a.ign.localeCompare(b.ign) || (a.idx - b.idx); });
  for (let i = 0; i < firstPool.length; i++) {
    const item = firstPool[i];
    ranked.push({
      rank: null,
      ign: item.ign,
      games: 0,
      kills: 0,
      damage: 0,
      killsPerGame: 0,
      damagePerGame: 0,
      ptsPerGame: 0,
      personalScore: null,
      finalScore: null,
      blendMode: "first_participation",
      tierSource: "first_participation",
      rankedBlended: false,
      teamTopKills: 0,
      sample: "low",
      isFirstParticipation: true,
      relativeTier: null,
      tierLabel: "첫참가",
      tierShort: "첫참가",
      tierBand: "첫참가",
      percentile: null,
    });
  }
  const qualifiedCount = ranked.filter(function (p) { return p.sample === "ok"; }).length;
  return {
    ok: true,
    season: bombText(json.season || "official", 16) || "official",
    officialSinceEventId: bombInt(json.officialSinceEventId == null ? 10 : json.officialSinceEventId, 1, 999),
    events: events,
    eventCount: events.length,
    minGames: minGames,
    totalPlayers: ranked.length,
    qualifiedCount: qualifiedCount,
    placementCount: ranked.length - qualifiedCount,
    firstParticipationCount: firstPool.length,
    tierCounts: counts,
    players: ranked,
    topPlayers: ranked.filter(function (p) { return !p.isFirstParticipation; }).slice(0, GMI_OFFICIAL_TIERS.topMax),
    updatedAt: typeof json.updatedAt === "string" ? json.updatedAt.slice(0, 32) : "",
  };
}

function officialCareerSummary(state) {
  if (!state || !state.ok) {
    return "지금은 공식 시즌 데이터를 불러올 수 없어요. 아래 버튼에서 전체 분배표를 바로 볼 수 있어요";
  }
  if (!state.totalPlayers) {
    return "공식 시즌(9회~) 기록을 집계 중이에요. 분배표에서 최신 현황을 확인해 보세요";
  }
  return "공식 시즌 참여 " + state.totalPlayers + "명 (정규 " + state.minGames + "판+ " + state.qualifiedCount
    + "명 · 배치 중 " + state.placementCount + "명) · 킬·딜 기준 1~9 상대 티어";
}

// ── 7) Item #61 Phase 8: 4대 경쟁전 맵 1분 전술 보드 기하학 SVG + 주간 성장 PNG 공유 카드 ──
const TBOARD_W = 360;
const TBOARD_H = 220;
const TBOARD_MAP_PALETTES = Object.freeze({
  erangel: Object.freeze({ label: "에란겔", bg: "#F4F7F2", tint: "#E4EFE0", contour: "#94A3B8" }),
  miramar: Object.freeze({ label: "미라마", bg: "#FAF6EE", tint: "#F1E6D2", contour: "#B45309" }),
  taego: Object.freeze({ label: "태이고", bg: "#F4F7F5", tint: "#E2EDE8", contour: "#64748B" }),
  rondo: Object.freeze({ label: "론도", bg: "#F4F6FA", tint: "#E5EAF5", contour: "#475569" }),
});

function renderTacticalBoardSvg(scenario, opts) {
  const sc = scenario && typeof scenario === "object" ? scenario : null;
  const b = sc && sc.board && typeof sc.board === "object" ? sc.board : null;
  const o = opts && typeof opts === "object" ? opts : {};
  const mapKey = sc && TBOARD_MAP_PALETTES[sc.mapKey] ? sc.mapKey : "erangel";
  const pal = TBOARD_MAP_PALETTES[mapKey];
  const uid = "tb-" + String((sc && sc.id) || "map").replace(/[^A-Za-z0-9_-]/g, "");
  const parts = [];
  const aria = pal.label + " 실제 위성 지형 전술 오버레이" + (sc && sc.title ? " · " + sc.title : "");

  // Phase 9: 흰 배경/가짜 격자 영구 퇴출 — 실제 HD 위성 지형 이미지 위에 투명 PGC 2026 WWCD ROUTE 스타일 핀·서클·동선만 오버레이
  parts.push("<svg class=\"tb-svg tb-svg-overlay\" viewBox=\"0 0 " + TBOARD_W + " " + TBOARD_H + "\" xmlns=\"http://www.w3.org/2000/svg\" role=\"img\" aria-label=\"" + escapeXml(aria) + "\" data-map=\"" + mapKey + "\" data-overlay=\"satellite\">");
  parts.push("<defs>"
    + "<marker id=\"" + uid + "-arr-ind\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"6\" markerHeight=\"6\" orient=\"auto\"><path d=\"M0 1 L9 5 L0 9 Z\" fill=\"#6366F1\"/></marker>"
    + "<marker id=\"" + uid + "-arr-ok\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"6\" markerHeight=\"6\" orient=\"auto\"><path d=\"M0 1 L9 5 L0 9 Z\" fill=\"#10B981\"/></marker>"
    + "<marker id=\"" + uid + "-arr-mute\" viewBox=\"0 0 10 10\" refX=\"8\" refY=\"5\" markerWidth=\"5.5\" markerHeight=\"5.5\" orient=\"auto\"><path d=\"M0 1 L9 5 L0 9 Z\" fill=\"#F8FAFC\"/></marker>"
    + "</defs>");

  // 실제 위성 사진 가독성을 높이는 아주 옅은 가장자리 비네트(흰 격자 0)
  parts.push("<rect x=\"0\" y=\"0\" width=\"" + TBOARD_W + "\" height=\"" + TBOARD_H + "\" rx=\"10\" fill=\"#0F172A\" fill-opacity=\"0.14\"/>");

  if (b) {
    // 1) 능선 · 주요 지형선 (반투명 하이라이트)
    (Array.isArray(b.ridges) ? b.ridges : []).forEach(function (rg) {
      parts.push("<path class=\"tb-ridge\" d=\"" + escapeXml(rg.d) + "\" fill=\"none\" stroke=\"#FDE68A\" stroke-width=\"2.2\" stroke-dasharray=\"5 3\" stroke-opacity=\"0.86\" stroke-linecap=\"round\"/>");
    });

    // 2) 현재 자기장(블루존) & 다음 안전구역(화이트존) 서클
    if (b.outerCircle) {
      parts.push("<circle class=\"tb-zone-cur\" cx=\"" + b.outerCircle.cx + "\" cy=\"" + b.outerCircle.cy + "\" r=\"" + b.outerCircle.r + "\" fill=\"none\" stroke=\"#60A5FA\" stroke-width=\"2\" stroke-opacity=\"0.92\"/>");
    }
    if (b.nextCircle) {
      parts.push("<circle class=\"tb-zone-next\" cx=\"" + b.nextCircle.cx + "\" cy=\"" + b.nextCircle.cy + "\" r=\"" + b.nextCircle.r + "\" fill=\"#FFFFFF\" fill-opacity=\"0.10\" stroke=\"#FFFFFF\" stroke-width=\"2.2\" stroke-dasharray=\"6 4\" stroke-opacity=\"0.96\"/>");
    }

    // 3) 적 위협 시야각 콘
    (Array.isArray(b.enemies) ? b.enemies : []).forEach(function (en) {
      const ang = Number(en.angle) || 0;
      const sp = Math.max(20, Math.min(80, Number(en.spread) || 40));
      const len = Math.max(30, Math.min(90, Number(en.range) || 58));
      const a1 = (ang - sp / 2) * Math.PI / 180;
      const a2 = (ang + sp / 2) * Math.PI / 180;
      const x1 = round1(en.x + Math.cos(a1) * len);
      const y1 = round1(en.y + Math.sin(a1) * len);
      const x2 = round1(en.x + Math.cos(a2) * len);
      const y2 = round1(en.y + Math.sin(a2) * len);
      parts.push("<path class=\"tb-threat-cone\" d=\"M" + en.x + " " + en.y + " L" + x1 + " " + y1 + " A" + len + " " + len + " 0 0 1 " + x2 + " " + y2 + " Z\" fill=\"#EF4444\" fill-opacity=\"0.24\" stroke=\"#FCA5A5\" stroke-opacity=\"0.78\" stroke-width=\"1.2\" stroke-dasharray=\"3 3\"/>");
    });

    // 4) 중앙 거점 / 건물 핀
    (Array.isArray(b.compounds) ? b.compounds : []).forEach(function (cp) {
      const isCenter = cp.kind === "center";
      const fill = isCenter ? "#F59E0B" : "#E2E8F0";
      const stroke = isCenter ? "#FFFBEB" : "#0F172A";
      parts.push("<g class=\"tb-compound\">"
        + "<rect x=\"" + cp.x + "\" y=\"" + cp.y + "\" width=\"" + cp.w + "\" height=\"" + cp.h + "\" rx=\"3\" fill=\"" + fill + "\" fill-opacity=\"0.38\" stroke=\"" + stroke + "\" stroke-width=\"1.6\"/>"
        + "<text x=\"" + round1(cp.x + cp.w / 2) + "\" y=\"" + (cp.y - 4) + "\" text-anchor=\"middle\" font-size=\"8.5\" font-weight=\"800\" fill=\"#FEF3C7\" paint-order=\"stroke\" stroke=\"#0F172A\" stroke-width=\"3\">" + escapeXml(cp.label) + "</text>"
        + "</g>");
    });

    // 5) 외곽 고지대 · 능선 핀 (삼각형)
    (Array.isArray(b.highGrounds) ? b.highGrounds : []).forEach(function (hg) {
      const r = Math.max(8, Math.min(20, Number(hg.r) || 14));
      parts.push("<g class=\"tb-highground\">"
        + "<circle cx=\"" + hg.x + "\" cy=\"" + hg.y + "\" r=\"" + r + "\" fill=\"#4F46E5\" fill-opacity=\"0.22\" stroke=\"#C7D2FE\" stroke-width=\"1.4\" stroke-dasharray=\"3 2\"/>"
        + "<polygon points=\"" + hg.x + "," + (hg.y - 6) + " " + (hg.x - 6) + "," + (hg.y + 5) + " " + (hg.x + 6) + "," + (hg.y + 5) + "\" fill=\"#6366F1\" stroke=\"#FFFFFF\" stroke-width=\"1.1\"/>"
        + "<text x=\"" + hg.x + "\" y=\"" + (hg.y + r + 9) + "\" text-anchor=\"middle\" font-size=\"8.5\" font-weight=\"800\" fill=\"#E0E7FF\" paint-order=\"stroke\" stroke=\"#0F172A\" stroke-width=\"3\">" + escapeXml(hg.label) + "</text>"
        + "</g>");
    });

    // 6) 전술 선택지 경로 A / B / C (WWCD ROUTE 스타일)
    const routes = Array.isArray(b.routes) ? b.routes : [];
    routes.forEach(function (rt) {
      const isRevealedCorrect = o.revealCorrectKey && rt.optionKey === o.revealCorrectKey;
      const isSelected = o.selectedKey && rt.optionKey === o.selectedKey;
      const stroke = isRevealedCorrect ? "#10B981" : isSelected ? "#6366F1" : "#F8FAFC";
      const badgeFill = isRevealedCorrect ? "#047857" : isSelected ? "#4F46E5" : "#1E293B";
      const width = isRevealedCorrect || isSelected ? 2.6 : 1.7;
      const opacity = isRevealedCorrect || isSelected ? "0.98" : "0.82";
      const markerId = isRevealedCorrect ? uid + "-arr-ok" : isSelected ? uid + "-arr-ind" : uid + "-arr-mute";
      parts.push("<path class=\"tb-route\" data-option=\"" + escapeXml(rt.optionKey) + "\" d=\"M" + rt.x1 + " " + rt.y1 + " Q" + rt.cx + " " + rt.cy + " " + rt.x2 + " " + rt.y2 + "\" fill=\"none\" stroke=\"" + stroke + "\" stroke-width=\"" + width + "\" stroke-opacity=\"" + opacity + "\" stroke-dasharray=\"5 3\" marker-end=\"url(#" + markerId + ")\"/>");
      parts.push("<g class=\"tb-opt-badge\">"
        + "<circle cx=\"" + rt.x2 + "\" cy=\"" + rt.y2 + "\" r=\"9\" fill=\"" + badgeFill + "\" stroke=\"#FFFFFF\" stroke-width=\"1.8\"/>"
        + "<text x=\"" + rt.x2 + "\" y=\"" + (rt.y2 + 3.2) + "\" text-anchor=\"middle\" font-size=\"9\" font-weight=\"800\" fill=\"#FFFFFF\">" + escapeXml(rt.optionKey) + "</text>"
        + "</g>");
    });

    // 7) 적 핀
    (Array.isArray(b.enemies) ? b.enemies : []).forEach(function (en) {
      parts.push("<g class=\"tb-enemy\">"
        + "<circle cx=\"" + en.x + "\" cy=\"" + en.y + "\" r=\"5.5\" fill=\"#EF4444\" stroke=\"#FFFFFF\" stroke-width=\"1.8\"/>"
        + "<text x=\"" + en.x + "\" y=\"" + (en.y - 8) + "\" text-anchor=\"middle\" font-size=\"8.5\" font-weight=\"800\" fill=\"#FEE2E2\" paint-order=\"stroke\" stroke=\"#0F172A\" stroke-width=\"3\">" + escapeXml(en.label) + "</text>"
        + "</g>");
    });

    // 8) 우리 스쿼드 핀
    if (b.squad) {
      parts.push("<g class=\"tb-squad\">"
        + "<circle cx=\"" + b.squad.x + "\" cy=\"" + b.squad.y + "\" r=\"7\" fill=\"#4F46E5\" stroke=\"#FFFFFF\" stroke-width=\"2.2\"/>"
        + "<text x=\"" + b.squad.x + "\" y=\"" + (b.squad.y - 10) + "\" text-anchor=\"middle\" font-size=\"9\" font-weight=\"800\" fill=\"#FFFFFF\" paint-order=\"stroke\" stroke=\"#0F172A\" stroke-width=\"3.2\">" + escapeXml(b.squad.label) + "</text>"
        + "</g>");
    }
  }

  // 9) 상단 위성 배지 & 하단 범례 (어두운 반투명 필 — 위성 지형 위 선명한 대비)
  parts.push("<g class=\"tb-map-pill\">"
    + "<rect x=\"12\" y=\"12\" width=\"104\" height=\"20\" rx=\"10\" fill=\"#0F172A\" fill-opacity=\"0.78\" stroke=\"#FFFFFF\" stroke-opacity=\"0.28\" stroke-width=\"1\"/>"
    + "<text x=\"64\" y=\"25.5\" text-anchor=\"middle\" font-size=\"9\" font-weight=\"800\" fill=\"#FFFFFF\">" + escapeXml(pal.label + " 실제 위성") + "</text>"
    + "</g>");
  parts.push("<g class=\"tb-legend\">"
    + "<rect x=\"12\" y=\"" + (TBOARD_H - 28) + "\" width=\"246\" height=\"18\" rx=\"9\" fill=\"#0F172A\" fill-opacity=\"0.78\" stroke=\"#FFFFFF\" stroke-opacity=\"0.22\" stroke-width=\"1\"/>"
    + "<circle cx=\"24\" cy=\"" + (TBOARD_H - 19) + "\" r=\"3.5\" fill=\"#6366F1\" stroke=\"#FFFFFF\" stroke-width=\"0.9\"/>"
    + "<text x=\"31\" y=\"" + (TBOARD_H - 16) + "\" font-size=\"8\" font-weight=\"700\" fill=\"#F8FAFC\">아군</text>"
    + "<circle cx=\"58\" cy=\"" + (TBOARD_H - 19) + "\" r=\"3.5\" fill=\"#EF4444\" stroke=\"#FFFFFF\" stroke-width=\"0.9\"/>"
    + "<text x=\"65\" y=\"" + (TBOARD_H - 16) + "\" font-size=\"8\" font-weight=\"700\" fill=\"#F8FAFC\">적 위협각</text>"
    + "<polygon points=\"114," + (TBOARD_H - 23) + " 110," + (TBOARD_H - 16) + " 118," + (TBOARD_H - 16) + "\" fill=\"#6366F1\" stroke=\"#FFFFFF\" stroke-width=\"0.7\"/>"
    + "<text x=\"122\" y=\"" + (TBOARD_H - 16) + "\" font-size=\"8\" font-weight=\"700\" fill=\"#F8FAFC\">외곽 고지</text>"
    + "<rect x=\"168\" y=\"" + (TBOARD_H - 22.5) + "\" width=\"7\" height=\"7\" rx=\"1.5\" fill=\"#F59E0B\" stroke=\"#FFFFFF\" stroke-width=\"0.9\"/>"
    + "<text x=\"179\" y=\"" + (TBOARD_H - 16) + "\" font-size=\"8\" font-weight=\"700\" fill=\"#F8FAFC\">중앙 거점</text>"
    + "</g>");

  parts.push("</svg>");
  return parts.join("");
}

// ── 주간 성장 PNG 공유 카드 명세 (Toss / Apple 클린 화이트 · 1080×1350 · 이모지/유튜브 링크 0건) ──
const WEEKLY_CARD_COLORS = Object.freeze({
  page: "#F7F8FA",
  card: "#FFFFFF",
  header: "#4F46E5",
  accent: "#4F46E5",
  accentSoft: "#EEF2FF",
  line: "#E5E8EB",
  ink: "#191F28",
  sub: "#4E5968",
  mute: "#6B7684",
  track: "#EEF2F6",
  ok: "#0F766E",
  okSoft: "#ECFDF5",
});

function weeklyRatingForScore(score) {
  const n = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  if (n >= 90) return { letter: "S", label: "서바이버 운영 감각" };
  if (n >= 75) return { letter: "A", label: "스쿼드 중심 오더" };
  if (n >= 60) return { letter: "B", label: "안정적 상승 궤도" };
  if (n >= 40) return { letter: "C", label: "기초 루틴 정착 중" };
  return { letter: "D", label: "첫 주간 기록 시작" };
}

function cleanCardLine(raw, max) {
  return String(raw == null ? "" : raw)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\S*/gi, "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max || 48);
}

function buildWeeklyGrowthCardSpec(data) {
  const d = data && typeof data === "object" ? data : {};
  const W = 1080;
  const H = 1350;
  const pad = 64;
  const cardX = pad;
  const cardY = pad;
  const cardW = W - pad * 2;
  const cardH = H - pad * 2;
  const inner = cardX + 56;
  const innerW = cardW - 112;
  const ops = [];

  const tierLevel = clampLevel(d.tierLevel);
  const tierLabel = cleanCardLine(d.tierLabel || "개념 측정 전", 16) || "개념 측정 전";
  const conceptScore = Math.max(0, Math.min(100, Math.round(Number(d.conceptScore) || 0)));
  const tacticalPct = Math.max(0, Math.min(100, Math.round(Number(d.tacticalPct) || 0)));
  const tacticalSolved = Math.max(0, Math.min(12, Math.trunc(Number(d.tacticalSolved) || 0)));
  const briefingPct = Math.max(0, Math.min(100, Math.round(Number(d.briefingPct) || 0)));
  const briefingGradeLetter = cleanCardLine(d.briefingGrade || "-", 4) || "-";
  const weeklyScore = Math.round((conceptScore * 0.4) + (tacticalPct * 0.35) + (briefingPct * 0.25));
  const rating = weeklyRatingForScore(weeklyScore);
  const weekLabel = cleanCardLine(d.weekLabel || "이번 주 성장 기록", 24);
  const nickname = cleanCardLine(d.nickname || "MRI 스쿼드 플레이어", 18) || "MRI 스쿼드 플레이어";
  const weaknessLabel = cleanCardLine(d.weaknessLabel || "최근 10판 진단 전 · 기본 3분 루틴", 34);
  const routineSummary = cleanCardLine(d.routineSummary || "5~15초 브리핑 -> 4맵 전술 보드 -> 콜아웃 복습", 46);
  const weeklyAttendedDays = Math.max(0, Math.min(7, Math.trunc(Number(d.weeklyAttendedDays) || 0)));
  const weeklyTargetDays = Math.max(1, Math.min(7, Math.trunc(Number(d.weeklyTargetDays) || 5)));
  const weeklyGoalPct = Math.max(0, Math.min(100, Math.round(Number(d.weeklyGoalPct) || 0)));
  const weeklyGoalText = cleanCardLine(d.weeklyGoalText || ("주 " + weeklyTargetDays + "일 출석 · 평균 85점"), 32);

  // 배경 & 본 카드
  ops.push({ type: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: WEEKLY_CARD_COLORS.page });
  ops.push({ type: "rect", x: cardX, y: cardY, w: cardW, h: cardH, r: 44, fill: WEEKLY_CARD_COLORS.card, stroke: WEEKLY_CARD_COLORS.line, lineWidth: 2 });

  // 상단 인디고 헤더 배너
  ops.push({ type: "rect", x: cardX, y: cardY, w: cardW, h: 196, r: 44, fill: WEEKLY_CARD_COLORS.header });
  ops.push({ type: "rect", x: cardX, y: cardY + 148, w: cardW, h: 48, r: 0, fill: WEEKLY_CARD_COLORS.header });
  ops.push({ type: "text", x: inner, y: cardY + 76, text: "MRI PUBG COACH · 주간 성장 리포트", size: 28, weight: 700, color: "#E0E7FF", align: "left" });
  ops.push({ type: "text", x: inner, y: cardY + 146, text: nickname, size: 52, weight: 800, color: "#FFFFFF", align: "left", maxWidth: innerW - 260 });
  ops.push({ type: "pill", x: cardX + cardW - 56 - 246, y: cardY + 94, w: 246, h: 52, fill: "#3730A3", text: weekLabel, size: 22, weight: 700, color: "#FFFFFF" });

  // 섹션 1: 개념티어 & 주간 레이팅
  let y = cardY + 258;
  ops.push({ type: "text", x: inner, y: y, text: "개념티어 · 주간 레이팅", size: 26, weight: 700, color: WEEKLY_CARD_COLORS.mute, align: "left" });
  y += 70;
  ops.push({ type: "text", x: inner, y: y, text: tierLabel, size: 62, weight: 800, color: WEEKLY_CARD_COLORS.ink, align: "left", maxWidth: innerW - 220 });
  ops.push({ type: "text", x: inner + innerW, y: y - 4, text: rating.letter + " · " + weeklyScore + "점", size: 50, weight: 900, color: WEEKLY_CARD_COLORS.accent, align: "right" });
  y += 36;
  ops.push({ type: "text", x: inner, y: y, text: "개념 진단 " + conceptScore + "점 · " + rating.label, size: 24, weight: 600, color: WEEKLY_CARD_COLORS.sub, align: "left" });

  // 7단계 티어 바
  y += 30;
  const gap = 10;
  const stepW = (innerW - gap * 6) / 7;
  for (let i = 0; i < 7; i++) {
    const on = tierLevel > 0 && i + 1 <= tierLevel;
    const cur = tierLevel === i + 1;
    ops.push({ type: "rect", x: round1(inner + i * (stepW + gap)), y: y, w: round1(stepW), h: 16, r: 8, fill: cur ? WEEKLY_CARD_COLORS.accent : on ? "#A5B4FC" : WEEKLY_CARD_COLORS.track });
  }

  // 섹션 2: 최근 전적 약점 진단 & 3분 맞춤 루틴
  y += 44;
  ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 184, r: 28, fill: WEEKLY_CARD_COLORS.page, stroke: WEEKLY_CARD_COLORS.line, lineWidth: 2 });
  ops.push({ type: "text", x: inner + 32, y: y + 48, text: "최근 전적 약점 진단 · 3분 맞춤 루틴", size: 23, weight: 700, color: WEEKLY_CARD_COLORS.accent, align: "left" });
  ops.push({ type: "text", x: inner + 32, y: y + 100, text: weaknessLabel, size: 34, weight: 800, color: WEEKLY_CARD_COLORS.ink, align: "left", maxWidth: innerW - 64 });
  ops.push({ type: "text", x: inner + 32, y: y + 148, text: routineSummary, size: 23, weight: 600, color: WEEKLY_CARD_COLORS.sub, align: "left", maxWidth: innerW - 64 });

  // 섹션 3: 4맵 전술 보드 & 실전 브리핑 2열 카드
  y += 208;
  const boxGap = 24;
  const boxW = (innerW - boxGap) / 2;
  const box2X = inner + boxW + boxGap;

  // 좌측: 4맵 1분 전술 보드
  ops.push({ type: "rect", x: inner, y: y, w: boxW, h: 226, r: 28, fill: WEEKLY_CARD_COLORS.card, stroke: WEEKLY_CARD_COLORS.line, lineWidth: 2 });
  ops.push({ type: "text", x: inner + 28, y: y + 48, text: "4맵 1분 전술 보드", size: 24, weight: 700, color: WEEKLY_CARD_COLORS.mute, align: "left" });
  ops.push({ type: "text", x: inner + 28, y: y + 116, text: tacticalPct + "%", size: 62, weight: 900, color: WEEKLY_CARD_COLORS.accent, align: "left" });
  ops.push({ type: "text", x: inner + 28, y: y + 158, text: "완료 " + tacticalSolved + " / 12 상황", size: 23, weight: 700, color: WEEKLY_CARD_COLORS.sub, align: "left" });
  ops.push({ type: "rect", x: inner + 28, y: y + 184, w: boxW - 56, h: 14, r: 7, fill: WEEKLY_CARD_COLORS.track });
  if (tacticalPct > 0) {
    ops.push({ type: "rect", x: inner + 28, y: y + 184, w: round1(Math.max(14, (boxW - 56) * tacticalPct / 100)), h: 14, r: 7, fill: WEEKLY_CARD_COLORS.accent });
  }

  // 우측: 1분 실전 브리핑
  ops.push({ type: "rect", x: box2X, y: y, w: boxW, h: 226, r: 28, fill: WEEKLY_CARD_COLORS.card, stroke: WEEKLY_CARD_COLORS.line, lineWidth: 2 });
  ops.push({ type: "text", x: box2X + 28, y: y + 48, text: "1분 실전 브리핑", size: 24, weight: 700, color: WEEKLY_CARD_COLORS.mute, align: "left" });
  ops.push({ type: "text", x: box2X + 28, y: y + 116, text: briefingGradeLetter + " · " + briefingPct + "%", size: 54, weight: 900, color: WEEKLY_CARD_COLORS.ink, align: "left", maxWidth: boxW - 56 });
  ops.push({ type: "text", x: box2X + 28, y: y + 158, text: "4맵 포지션 · 콜아웃 훈련", size: 23, weight: 700, color: WEEKLY_CARD_COLORS.sub, align: "left" });
  ops.push({ type: "rect", x: box2X + 28, y: y + 184, w: boxW - 56, h: 14, r: 7, fill: WEEKLY_CARD_COLORS.track });
  if (briefingPct > 0) {
    ops.push({ type: "rect", x: box2X + 28, y: y + 184, w: round1(Math.max(14, (boxW - 56) * briefingPct / 100)), h: 14, r: 7, fill: WEEKLY_CARD_COLORS.ok });
  }

  // 섹션 4 (Phase 9 연동): 이번 주 3분 루틴 출석 & 주간 목표 달성률
  y += 248;
  ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 122, r: 24, fill: WEEKLY_CARD_COLORS.accentSoft, stroke: "#C7D2FE", lineWidth: 2 });
  ops.push({ type: "text", x: inner + 30, y: y + 44, text: "3분 루틴 주간 출석 " + weeklyAttendedDays + " / " + weeklyTargetDays + "일 · 목표 " + weeklyGoalText, size: 23, weight: 800, color: WEEKLY_CARD_COLORS.ink, align: "left", maxWidth: innerW - 180 });
  ops.push({ type: "text", x: inner + innerW - 30, y: y + 44, text: weeklyGoalPct + "%", size: 30, weight: 900, color: WEEKLY_CARD_COLORS.accent, align: "right" });
  ops.push({ type: "rect", x: inner + 30, y: y + 74, w: innerW - 60, h: 18, r: 9, fill: "#FFFFFF" });
  if (weeklyGoalPct > 0) {
    ops.push({ type: "rect", x: inner + 30, y: y + 74, w: round1(Math.max(18, (innerW - 60) * weeklyGoalPct / 100)), h: 18, r: 9, fill: WEEKLY_CARD_COLORS.accent });
  }

  // 하단 구분선 & 워터마크 (유튜브 링크 0건 · 이모지 0건)
  const footLineY = cardY + cardH - 104;
  ops.push({ type: "rect", x: inner, y: footLineY, w: innerW, h: 2, r: 0, fill: WEEKLY_CARD_COLORS.line });
  ops.push({ type: "text", x: inner, y: footLineY + 56, text: SHARE_WATERMARK, size: 30, weight: 800, color: WEEKLY_CARD_COLORS.ink, align: "left", watermark: true });
  ops.push({ type: "text", x: inner + innerW, y: footLineY + 56, text: "주간 출석 · 스쿼드 챌린지 카드", size: 24, weight: 700, color: WEEKLY_CARD_COLORS.mute, align: "right" });

  return {
    format: "weekly",
    width: W,
    height: H,
    fileName: "mri-pubg-weekly-card.png",
    rating: rating,
    weeklyScore: weeklyScore,
    weeklyAttendedDays: weeklyAttendedDays,
    weeklyTargetDays: weeklyTargetDays,
    weeklyGoalPct: weeklyGoalPct,
    ops: ops,
  };
}

function weeklyGrowthCardText(data) {
  const spec = buildWeeklyGrowthCardSpec(data);
  const d = data && typeof data === "object" ? data : {};
  const tierLabel = cleanCardLine(d.tierLabel || "개념 측정 전", 16) || "개념 측정 전";
  const weaknessLabel = cleanCardLine(d.weaknessLabel || "최근 10판 진단 전", 34);
  const tacticalPct = Math.max(0, Math.min(100, Math.round(Number(d.tacticalPct) || 0)));
  const briefingPct = Math.max(0, Math.min(100, Math.round(Number(d.briefingPct) || 0)));
  return [
    "[MRI 배그코치 주간 성장 리포트]",
    "개념티어: " + tierLabel + " · 주간 레이팅 " + spec.rating.letter + " (" + spec.weeklyScore + "점)",
    "주간 출석: " + spec.weeklyAttendedDays + "/" + spec.weeklyTargetDays + "일 · 목표 달성 " + spec.weeklyGoalPct + "%",
    "약점 루틴: " + weaknessLabel,
    "4맵 전술 보드 " + tacticalPct + "% · 실전 브리핑 " + briefingPct + "%",
    "https://" + SHARE_WATERMARK + "#weekly-card",
  ].join("\n");
}

const VISUALS = {
  escapeXml: escapeXml,
  seededRandom: seededRandom,
  BRIEFING_GRADES: BRIEFING_GRADES,
  GRADE_MIN_SOLVED: GRADE_MIN_SOLVED,
  briefingGrade: briefingGrade,
  SHARE_FORMATS: SHARE_FORMATS,
  SHARE_WATERMARK: SHARE_WATERMARK,
  CARD_COLORS: CARD_COLORS,
  CARD_FONT: CARD_FONT,
  buildShareCardSpec: buildShareCardSpec,
  drawShareCard: drawShareCard,
  shareCardText: shareCardText,
  MAP_THEMES: MAP_THEMES,
  SCENE_KIND: SCENE_KIND,
  SCENE_LABELS: SCENE_LABELS,
  renderMinimapSvg: renderMinimapSvg,
  renderTacticalSceneSvg: renderTacticalSceneSvg,
  minimapMeta: minimapMeta,
  gridCellLabel: gridCellLabel,
  bearingFromQuestion: bearingFromQuestion,
  BOMB_LIVE: BOMB_LIVE,
  BOMB_STATUS_LABELS: BOMB_STATUS_LABELS,
  bombText: bombText,
  normalizeBombLive: normalizeBombLive,
  bombLiveHeadline: bombLiveHeadline,
  GMI_OFFICIAL_TIERS: GMI_OFFICIAL_TIERS,
  GMI_OFFICIAL_TIER_META: GMI_OFFICIAL_TIER_META,
  normalizeOfficialCareer: normalizeOfficialCareer,
  officialCareerSummary: officialCareerSummary,
  TBOARD_MAP_PALETTES: TBOARD_MAP_PALETTES,
  renderTacticalBoardSvg: renderTacticalBoardSvg,
  WEEKLY_CARD_COLORS: WEEKLY_CARD_COLORS,
  weeklyRatingForScore: weeklyRatingForScore,
  buildWeeklyGrowthCardSpec: buildWeeklyGrowthCardSpec,
  weeklyGrowthCardText: weeklyGrowthCardText,
};

if (typeof module === "object" && module.exports) module.exports = VISUALS;
else root.MRI_PUBG_VISUALS = VISUALS;
})(typeof self !== "undefined" ? self : this);
