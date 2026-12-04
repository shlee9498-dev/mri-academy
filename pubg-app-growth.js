// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app 성장 엔진 정본 — 7단계 온보딩 · 4주 성장 곡선 · Pro 소프트 페이월 · 전환 퍼널 (Item #61 Phase 6 · 2026-12-04)
//   서버/테스트는 require 로, 브라우저는 pubg-app.html 인라인 사본(window.MRI_PUBG_GROWTH)으로 같은 코드를 쓴다.
//   이 파일을 고치면 node scripts/sync-pubg-app-bank.cjs 로 HTML 사본을 갱신한다(테스트가 일치 여부를 검사).
//   · 온보딩: 한 화면 1질문 · 7단계 · 응답은 고정 선택지 키만 저장(자유 입력 0개 · 개인정보 0개)
//   · 진단: 응답 조합 → 1줄 진단 · 예상 손실 딜 · 4주 예상 성장 곡선(그냥 플레이 vs 매일 3분 루틴)
//   · 페이월: 월간 ₩3,900 · 연간 ₩29,900 · 결제 연동 전에는 얼리버드 사전예약 · MRI 포인트 신청만 받는다
//   · 퍼널: 허용된 8개 이벤트 이름과 고정 값(plan · channel · format)만 센다. 기기 열쇠 · 닉네임 · 시각은 집계에 남기지 않는다
//   모든 추정치에는 '예상'을 붙인다. 숫자는 응답에서 나온 규칙 계산이고 실제 전적이 아니다.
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
function round10(n) { return Math.round(n / 10) * 10; }
function formatWon(n) { return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

function freezeList(list) { return Object.freeze(list.map(function (x) { return Object.freeze(x); })); }

// ── 1) 7단계 온보딩 질문 ─────────────────────────────────────────────────────
const DAMAGE_RANGE = Object.freeze({ min: 100, max: 500, step: 10, initial: 220 });

const ONBOARDING_STEPS = Object.freeze([
  Object.freeze({
    key: "mode", kind: "choice", title: "주로 어떤 판을 돌려요?", sub: "제일 많이 하는 모드 하나만 골라 주세요",
    options: freezeList([
      { key: "ranked", label: "스팀 경쟁전", hint: "랭크 점수 걸고 하는 판" },
      { key: "normal", label: "일반전", hint: "빠른 매칭 · 연습 겸" },
      { key: "bomb", label: "폭파 · 내전", hint: "클랜 내전 · 커스텀" },
    ]),
  }),
  Object.freeze({
    key: "tier", kind: "choice", title: "지금 티어는 어디쯤이에요?", sub: "이번 시즌 기준이면 돼요",
    options: freezeList([
      { key: "rookie", label: "배린이 · 배치 중", hint: "아직 티어가 없어요" },
      { key: "bsg", label: "브론즈 ~ 골드", hint: "" },
      { key: "pd", label: "플래티넘 ~ 다이아", hint: "" },
      { key: "master", label: "마스터 이상", hint: "" },
    ]),
  }),
  Object.freeze({
    key: "damage", kind: "slider", title: "한 판 평균 딜량은요?", sub: "최근 10판 느낌으로 대충 맞춰 주세요",
    range: DAMAGE_RANGE,
  }),
  Object.freeze({
    key: "death", kind: "choice", title: "제일 억울하게 죽는 건 언제예요?", sub: "요즘 가장 자주 당하는 걸로요",
    options: freezeList([
      { key: "angle", label: "양각 · 등따임", hint: "보던 각 말고 다른 데서 맞아요" },
      { key: "position", label: "자리 · 서클 오더", hint: "자기장 밀리다 길에서 터져요" },
      { key: "aim", label: "초탄 · 연사 에임", hint: "먼저 봤는데 교전에서 져요" },
      { key: "comms", label: "팀 브리핑 꼬임", hint: "콜이 엇갈려서 같이 무너져요" },
    ]),
  }),
  Object.freeze({
    key: "map", kind: "choice", title: "주력 맵은 어디예요?", sub: "제일 많이 걸리는 맵 하나",
    options: freezeList([
      { key: "erangel", label: "에란겔", hint: "" },
      { key: "miramar", label: "미라마", hint: "" },
      { key: "taego", label: "태이고", hint: "" },
      { key: "rondo", label: "론도", hint: "" },
    ]),
  }),
  Object.freeze({
    key: "hours", kind: "choice", title: "하루에 얼마나 해요?", sub: "평일 기준으로요",
    options: freezeList([
      { key: "lt1", label: "1시간 미만", hint: "" },
      { key: "h1to3", label: "1 ~ 3시간", hint: "" },
      { key: "h3plus", label: "3시간 이상", hint: "" },
    ]),
  }),
  Object.freeze({
    key: "goal", kind: "choice", title: "4주 뒤 목표 티어는요?", sub: "닿고 싶은 곳으로 골라 주세요",
    options: freezeList([
      { key: "platinum", label: "플래티넘", hint: "" },
      { key: "diamond", label: "다이아", hint: "" },
      { key: "master", label: "마스터", hint: "" },
      { key: "survivor", label: "서바이버", hint: "" },
    ]),
  }),
]);
const STEP_KEYS = Object.freeze(ONBOARDING_STEPS.map(function (s) { return s.key; }));

function stepByKey(key) { return ONBOARDING_STEPS.find(function (s) { return s.key === key; }) || null; }
function optionOf(stepKey, optKey) {
  const s = stepByKey(stepKey);
  return s && s.options ? (s.options.find(function (o) { return o.key === optKey; }) || null) : null;
}
function optionLabel(stepKey, optKey) {
  const o = optionOf(stepKey, optKey);
  return o ? o.label : "";
}

function snapDamage(raw) {
  const n = clampInt(raw, DAMAGE_RANGE.min, DAMAGE_RANGE.max, NaN);
  if (!Number.isFinite(n)) return null;
  return Math.max(DAMAGE_RANGE.min, Math.min(DAMAGE_RANGE.max, round10(n)));
}
function damageLabel(d) { return d >= DAMAGE_RANGE.max ? DAMAGE_RANGE.max + "+" : String(d); }

// 저장된 응답을 믿지 않는다 — 허용된 키 · 범위만 남긴다
function normalizeAnswers(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  ONBOARDING_STEPS.forEach(function (s) {
    if (s.kind === "slider") {
      const d = snapDamage(src[s.key]);
      if (d != null) out[s.key] = d;
    } else if (typeof src[s.key] === "string" && optionOf(s.key, src[s.key])) {
      out[s.key] = src[s.key];
    }
  });
  return out;
}

function isComplete(answers) {
  const a = normalizeAnswers(answers);
  return STEP_KEYS.every(function (k) { return a[k] != null; });
}

// 처음 비어 있는 단계(0부터) · 다 찼으면 단계 수
function nextStepIndex(answers) {
  const a = normalizeAnswers(answers);
  const i = STEP_KEYS.findIndex(function (k) { return a[k] == null; });
  return i < 0 ? STEP_KEYS.length : i;
}

function progressPct(stepIndex) {
  const i = clampInt(stepIndex, 0, STEP_KEYS.length, 0);
  return Math.round((i / STEP_KEYS.length) * 100);
}

// ── 2) 진단 규칙 ────────────────────────────────────────────────────────────
const TIER_EXPECTED_DAMAGE = Object.freeze({ rookie: 130, bsg: 210, pd: 300, master: 390 });
const GOAL_TARGET_DAMAGE = Object.freeze({ platinum: 300, diamond: 360, master: 420, survivor: 480 });
const HOURS_GAIN = Object.freeze({ lt1: 85, h1to3: 110, h3plus: 140 });
const GAIN_RANGE = Object.freeze({ min: 85, max: 140 });
const MODE_LEAK_ADJ = Object.freeze({ ranked: 10, normal: 0, bomb: -10 });

const AIM_BANDS = freezeList([
  { max: 159, label: "브론즈" },
  { max: 229, label: "골드" },
  { max: 309, label: "플래" },
  { max: 389, label: "다이아" },
  { max: 9999, label: "마스터" },
]);
function aimBandLabel(damage) {
  const d = Number(damage) || 0;
  return (AIM_BANDS.find(function (b) { return d <= b.max; }) || AIM_BANDS[AIM_BANDS.length - 1]).label;
}

// 사망 상황 → 진단 문장 · 루틴 초점 · 3초 브리핑 카테고리(pubg-app-bank.js CATEGORY_LABELS 키)
const DEATH_PROFILES = Object.freeze({
  angle: Object.freeze({
    baseLeak: 120,
    line: function (aim, leak) { return "에임은 " + aim + "급인데 양각 등따임으로 매 판 예상 -" + leak + "딜 까먹는 타입"; },
    focus: "들어가기 전에 열린 각 두 개부터 지우는 콜",
    weakLabel: "양각 · 등따임",
    categories: Object.freeze(["ridge", "window", "bearing"]),
  }),
  position: Object.freeze({
    baseLeak: 110,
    line: function (aim, leak) { return "에임은 " + aim + "급인데 자리 서클 손해로 매 판 예상 -" + leak + "딜 까먹는 타입"; },
    focus: "자기장 두 번 앞을 보고 먼저 자리 잡는 콜",
    weakLabel: "자리 · 서클 오더",
    categories: Object.freeze(["circle", "rotation", "ridge"]),
  }),
  aim: Object.freeze({
    baseLeak: 90,
    line: function (aim, leak) { return "자리는 " + aim + "급인데 초탄이 흔들려 교전마다 예상 -" + leak + "딜 흘리는 타입"; },
    focus: "엄폐 끼고 첫 탄 각만 보여 주는 피킹",
    weakLabel: "초탄 · 연사 에임",
    categories: Object.freeze(["bumper", "vehicle", "window"]),
  }),
  comms: Object.freeze({
    baseLeak: 100,
    line: function (aim, leak) { return "개인 딜은 " + aim + "급인데 브리핑이 꼬여 팀 교전마다 예상 -" + leak + "딜 새는 타입"; },
    focus: "어디 → 상태 → 행동 순서로 3초 안에 끝내는 콜",
    weakLabel: "팀 브리핑 꼬임",
    categories: Object.freeze(["comms", "killfeed", "knock"]),
  }),
});

function estimateLeak(a) {
  const prof = DEATH_PROFILES[a.death];
  const expected = TIER_EXPECTED_DAMAGE[a.tier] || 200;
  const raw = prof.baseLeak + (MODE_LEAK_ADJ[a.mode] || 0) + (a.damage >= expected ? 10 : 0);
  return Math.max(80, Math.min(160, round10(raw)));
}

// ── 3) 4주 예상 성장 곡선 ───────────────────────────────────────────────────
const CURVE_WEEKS = 4;
const BASELINE_DRIFT_PER_WEEK = 2; // 그냥 플레이: 주당 2딜 남짓 · 사실상 정체선
const DAMAGE_CEIL = 650;

function projectGrowth(answers) {
  const a = normalizeAnswers(answers);
  const start = a.damage != null ? a.damage : DAMAGE_RANGE.initial;
  const expected = TIER_EXPECTED_DAMAGE[a.tier] || 200;
  let gain = HOURS_GAIN[a.hours] || HOURS_GAIN.h1to3;
  if (start < expected) gain += 10; // 티어 평균보다 아래면 올라갈 여지가 더 크다
  gain = Math.max(GAIN_RANGE.min, Math.min(GAIN_RANGE.max, gain));
  const goalTarget = GOAL_TARGET_DAMAGE[a.goal] || GOAL_TARGET_DAMAGE.diamond;
  const baseline = [];
  const routine = [];
  for (let w = 0; w <= CURVE_WEEKS; w++) {
    const t = w / CURVE_WEEKS;
    baseline.push(Math.min(DAMAGE_CEIL, start + Math.round(BASELINE_DRIFT_PER_WEEK * w)));
    routine.push(Math.min(DAMAGE_CEIL, start + Math.round(gain * (1 - Math.pow(1 - t, 2)))));
  }
  let reachWeek = null;
  for (let w = 0; w <= CURVE_WEEKS; w++) { if (routine[w] >= goalTarget) { reachWeek = w; break; } }
  return {
    weeks: CURVE_WEEKS,
    start: start,
    gain: routine[CURVE_WEEKS] - start,
    baseline: baseline,
    routine: routine,
    goalTarget: goalTarget,
    goalLabel: optionLabel("goal", a.goal) || "다이아",
    reachWeek: reachWeek,
    finalDamage: routine[CURVE_WEEKS],
  };
}

function diagnose(answers) {
  const a = normalizeAnswers(answers);
  if (!isComplete(a)) return null;
  const prof = DEATH_PROFILES[a.death];
  const aim = aimBandLabel(a.damage);
  const leak = estimateLeak(a);
  const proj = projectGrowth(a);
  const goalLine = proj.reachWeek == null
    ? "4주 뒤 예상 " + proj.finalDamage + "딜 · 목표 " + proj.goalLabel + " 구간까지 예상 " + (proj.goalTarget - proj.finalDamage) + "딜 남아요"
    : proj.reachWeek === 0
      ? "지금 딜은 이미 " + proj.goalLabel + " 구간이에요 · 약점만 막으면 예상 +" + proj.gain + "딜"
      : "매일 3분 루틴이면 " + proj.reachWeek + "주차에 " + proj.goalLabel + " 구간 딜 도달 예상";
  return {
    answers: a,
    line: prof.line(aim, leak),
    aimBand: aim,
    leak: leak,
    weakKey: a.death,
    weakLabel: prof.weakLabel,
    focus: prof.focus,
    categories: prof.categories.slice(),
    mapKey: a.map,
    mapLabel: optionLabel("map", a.map),
    modeLabel: optionLabel("mode", a.mode),
    tierLabel: optionLabel("tier", a.tier),
    goalLabel: proj.goalLabel,
    damageLabel: damageLabel(a.damage),
    projection: proj,
    goalLine: goalLine,
    gainText: "예상 +" + proj.gain + "딜",
  };
}

// 3초 마법 체험 1문제 — 주력 맵 × 약점 카테고리 → 카테고리만 → 맵만 → 첫 문항 순으로 고른다(결정적)
function pickMagicQuestion(questions, diag) {
  const list = Array.isArray(questions) ? questions.filter(function (q) { return q && Array.isArray(q.choices); }) : [];
  if (!list.length) return null;
  const cats = diag && Array.isArray(diag.categories) ? diag.categories : [];
  const mapKey = diag ? diag.mapKey : "";
  for (let i = 0; i < cats.length; i++) {
    const hit = list.find(function (q) { return q.mapKey === mapKey && q.category === cats[i]; });
    if (hit) return hit;
  }
  for (let i = 0; i < cats.length; i++) {
    const hit = list.find(function (q) { return q.category === cats[i]; });
    if (hit) return hit;
  }
  return list.find(function (q) { return q.mapKey === mapKey; }) || list[0];
}

// ── 4) 4주 성장 곡선 SVG (외부 라이브러리 0개 · 숫자 외 글자는 XML 이스케이프) ──
const CURVE_COLORS = Object.freeze({
  grid: "#E8ECF2", axis: "#6B7280", baseline: "#9CA3AF", routine: "#4F46E5",
  goal: "#A5B4FC", goalText: "#4338CA", dotFill: "#FFFFFF", ink: "#111827",
});

function curveScale(proj, h, top, bottom) {
  const all = proj.baseline.concat(proj.routine, [proj.goalTarget]);
  const lo = Math.max(0, Math.floor((Math.min.apply(null, all) - 30) / 50) * 50);
  const hi = Math.ceil((Math.max.apply(null, all) + 30) / 50) * 50;
  return {
    lo: lo, hi: hi,
    y: function (v) { return round1(top + (1 - (v - lo) / Math.max(1, hi - lo)) * (h - top - bottom)); },
  };
}

function growthCurveSvg(proj, opts) {
  const o = opts || {};
  const W = 340;
  const H = 210;
  const L = 40;
  const R = 16;
  const T = 26;
  const B = 34;
  const s = curveScale(proj, H, T, B);
  const x = function (w) { return round1(L + (w / proj.weeks) * (W - L - R)); };
  const pts = function (arr) { return arr.map(function (v, i) { return x(i) + "," + s.y(v); }).join(" "); };
  const num = 'font-variant-numeric="tabular-nums" style="font-variant-numeric:tabular-nums"';
  const out = [];
  const label = o.ariaLabel || ("4주 예상 성장 곡선. 그냥 플레이 " + proj.baseline[proj.weeks] + "딜, 매일 3분 루틴 " + proj.finalDamage + "딜 예상");
  out.push('<svg class="growth-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + escapeXml(label) + '" font-family="Pretendard Variable, Pretendard, -apple-system, sans-serif">');
  out.push("<title>" + escapeXml(label) + "</title>");
  // 가로 눈금 3줄
  [s.lo, Math.round((s.lo + s.hi) / 2), s.hi].forEach(function (v) {
    const yy = s.y(v);
    out.push('<line x1="' + L + '" y1="' + yy + '" x2="' + (W - R) + '" y2="' + yy + '" stroke="' + CURVE_COLORS.grid + '" stroke-width="1"/>');
    out.push('<text x="' + (L - 6) + '" y="' + round1(yy + 4) + '" text-anchor="end" font-size="10" fill="' + CURVE_COLORS.axis + '" ' + num + ">" + v + "</text>");
  });
  // 목표 딜 선
  const gy = s.y(proj.goalTarget);
  out.push('<line x1="' + L + '" y1="' + gy + '" x2="' + (W - R) + '" y2="' + gy + '" stroke="' + CURVE_COLORS.goal + '" stroke-width="1.5" stroke-dasharray="4 4"/>');
  out.push('<text x="' + (L + 4) + '" y="' + round1(gy - 6) + '" font-size="10.5" font-weight="700" fill="' + CURVE_COLORS.goalText + '" ' + num + ">" + escapeXml("목표 " + proj.goalLabel + " " + proj.goalTarget + "딜") + "</text>");
  // 그냥 플레이(정체선) · 매일 3분 루틴
  out.push('<polyline points="' + pts(proj.baseline) + '" fill="none" stroke="' + CURVE_COLORS.baseline + '" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round" stroke-linejoin="round"/>');
  out.push('<polyline points="' + pts(proj.routine) + '" fill="none" stroke="' + CURVE_COLORS.routine + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>');
  proj.routine.forEach(function (v, i) {
    out.push('<circle cx="' + x(i) + '" cy="' + s.y(v) + '" r="' + (i === proj.weeks ? 5 : 3.5) + '" fill="' + (i === proj.weeks ? CURVE_COLORS.routine : CURVE_COLORS.dotFill) + '" stroke="' + CURVE_COLORS.routine + '" stroke-width="2"/>');
  });
  // 끝점 숫자
  const endX = x(proj.weeks);
  out.push('<text x="' + round1(endX - 8) + '" y="' + round1(s.y(proj.finalDamage) - 10) + '" text-anchor="end" font-size="12" font-weight="800" fill="' + CURVE_COLORS.routine + '" ' + num + ">" + proj.finalDamage + "</text>");
  out.push('<text x="' + round1(endX - 8) + '" y="' + round1(s.y(proj.baseline[proj.weeks]) + 16) + '" text-anchor="end" font-size="11" font-weight="700" fill="' + CURVE_COLORS.axis + '" ' + num + ">" + proj.baseline[proj.weeks] + "</text>");
  // 주차 눈금
  for (let w = 0; w <= proj.weeks; w++) {
    out.push('<text x="' + x(w) + '" y="' + (H - 12) + '" text-anchor="middle" font-size="10.5" fill="' + CURVE_COLORS.axis + '" ' + num + ">" + (w === 0 ? "지금" : w + "주") + "</text>");
  }
  out.push("</svg>");
  return out.join("");
}

// ── 5) 성장 진단 공유 카드 명세 (pubg-app-visuals.js drawShareCard 와 같은 ops 형식 · poly/dot 추가) ──
const GROWTH_CARD_FORMATS = Object.freeze({
  square: Object.freeze({ key: "square", width: 1080, height: 1080, fileSuffix: "1x1" }),
  story: Object.freeze({ key: "story", width: 1080, height: 1920, fileSuffix: "9x16" }),
});
const GROWTH_CARD_COLORS = Object.freeze({
  page: "#F2F4F6", card: "#FFFFFF", line: "#E5E8EB", ink: "#191F28", sub: "#4E5968",
  mute: "#8B95A1", accent: "#4F46E5", accentSoft: "#EEF2FF", baseline: "#B0B8C1", goal: "#A5B4FC",
});
const GROWTH_WATERMARK = "mriacademy.gg/pubg-app";

function wrapLine(raw, perLine, maxLines) {
  const words = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let cur = "";
  words.forEach(function (w) {
    const next = cur ? cur + " " + w : w;
    if ([...next].length > perLine && cur) { lines.push(cur); cur = w; } else cur = next;
  });
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/.$/, "…");
    return kept;
  }
  return lines;
}

function buildGrowthCardSpec(formatKey, diag) {
  const fmt = GROWTH_CARD_FORMATS[formatKey] || GROWTH_CARD_FORMATS.square;
  const W = fmt.width;
  const H = fmt.height;
  const C = GROWTH_CARD_COLORS;
  const story = fmt.key === "story";
  const d = diag || diagnose({ mode: "ranked", tier: "bsg", damage: DAMAGE_RANGE.initial, death: "angle", map: "erangel", hours: "h1to3", goal: "diamond" });
  const proj = d.projection;
  const ops = [];
  const pad = 72;
  const cardX = pad;
  const cardW = W - pad * 2;
  const cardY = story ? 230 : 64;
  const cardH = story ? H - 230 - 250 : H - 128;
  const inner = cardX + 60;
  const innerW = cardW - 120;

  ops.push({ type: "rect", x: 0, y: 0, w: W, h: H, r: 0, fill: C.page });
  if (story) {
    ops.push({ type: "text", x: W / 2, y: 132, text: "나의 4주 배그 성장 진단", size: 52, weight: 800, color: C.ink, align: "center" });
    ops.push({ type: "text", x: W / 2, y: 186, text: "약점 한 줄 · 예상 성장 곡선", size: 30, weight: 600, color: C.mute, align: "center" });
  }
  ops.push({ type: "rect", x: cardX, y: cardY, w: cardW, h: cardH, r: 48, fill: C.card, stroke: C.line, lineWidth: 2 });

  let y = cardY + 92;
  ops.push({ type: "text", x: inner, y: y, text: "MRI 배그코치", size: 30, weight: 800, color: C.accent, align: "left" });
  ops.push({ type: "pill", x: cardX + cardW - 60 - 220, y: y - 38, w: 220, h: 52, fill: C.accentSoft, text: "4주 성장 진단", size: 24, weight: 700, color: C.accent });

  y += story ? 100 : 78;
  ops.push({ type: "text", x: inner, y: y, text: "내 약점 한 줄", size: 26, weight: 600, color: C.mute, align: "left" });
  const lines = wrapLine(d.line, story ? 17 : 19, 3);
  lines.forEach(function (ln) {
    y += story ? 66 : 56;
    ops.push({ type: "text", x: inner, y: y, text: ln, size: story ? 48 : 42, weight: 800, color: C.ink, align: "left", maxWidth: innerW });
  });

  // 곡선 영역
  y += story ? 70 : 44;
  const chartTop = y;
  const chartH = story ? 440 : 300;
  const chartL = inner + 30;
  const chartR = inner + innerW - 30;
  const all = proj.baseline.concat(proj.routine, [proj.goalTarget]);
  const lo = Math.min.apply(null, all) - 30;
  const hi = Math.max.apply(null, all) + 30;
  const cy = function (v) { return round1(chartTop + 20 + (1 - (v - lo) / Math.max(1, hi - lo)) * (chartH - 70)); };
  const cx = function (w) { return round1(chartL + (w / proj.weeks) * (chartR - chartL)); };
  ops.push({ type: "rect", x: inner, y: chartTop, w: innerW, h: chartH, r: 28, fill: "#F9FAFB" });
  ops.push({ type: "poly", points: [[chartL, cy(proj.goalTarget)], [chartR, cy(proj.goalTarget)]], stroke: C.goal, lineWidth: 3, dash: [12, 10] });
  ops.push({ type: "text", x: chartL + 6, y: cy(proj.goalTarget) - 14, text: "목표 " + proj.goalLabel + " " + proj.goalTarget + "딜", size: 24, weight: 700, color: C.accent, align: "left" });
  ops.push({ type: "poly", points: proj.baseline.map(function (v, i) { return [cx(i), cy(v)]; }), stroke: C.baseline, lineWidth: 5, dash: [14, 12] });
  ops.push({ type: "poly", points: proj.routine.map(function (v, i) { return [cx(i), cy(v)]; }), stroke: C.accent, lineWidth: 8 });
  proj.routine.forEach(function (v, i) {
    ops.push({ type: "dot", x: cx(i), y: cy(v), r: i === proj.weeks ? 13 : 9, fill: i === proj.weeks ? C.accent : C.card, stroke: C.accent, lineWidth: 5 });
  });
  for (let w = 0; w <= proj.weeks; w++) {
    ops.push({ type: "text", x: cx(w), y: chartTop + chartH - 18, text: w === 0 ? "지금" : w + "주", size: 22, weight: 600, color: C.mute, align: "center" });
  }

  // 숫자 요약 2열
  y = chartTop + chartH + (story ? 96 : 70);
  const colW = (innerW - 40) / 2;
  const col2 = inner + colW + 40;
  ops.push({ type: "text", x: inner, y: y, text: "매일 3분 루틴 4주 뒤", size: 24, weight: 600, color: C.mute, align: "left" });
  ops.push({ type: "text", x: col2, y: y, text: "그냥 플레이하면", size: 24, weight: 600, color: C.mute, align: "left" });
  y += story ? 76 : 62;
  ops.push({ type: "text", x: inner, y: y, text: "예상 +" + proj.gain + "딜", size: story ? 64 : 54, weight: 900, color: C.accent, align: "left" });
  ops.push({ type: "text", x: col2, y: y, text: "예상 +" + (proj.baseline[proj.weeks] - proj.start) + "딜", size: story ? 64 : 54, weight: 900, color: C.sub, align: "left" });
  if (story) {
    y += 70;
    ops.push({ type: "text", x: inner, y: y, text: d.mapLabel + " · " + d.modeLabel + " · 지금 " + d.damageLabel + "딜", size: 28, weight: 700, color: C.sub, align: "left", maxWidth: innerW });
    y += 110;
    ops.push({ type: "rect", x: inner, y: y, w: innerW, h: 150, r: 28, fill: C.accentSoft });
    ops.push({ type: "text", x: inner + innerW / 2, y: y + 66, text: "너는 매 판 몇 딜 흘리고 있어?", size: 38, weight: 800, color: C.accent, align: "center" });
    ops.push({ type: "text", x: inner + innerW / 2, y: y + 114, text: "7문항 30초 진단 · 무료", size: 28, weight: 600, color: C.sub, align: "center" });
  }

  const wmY = story ? H - 150 : cardY + cardH - 52;
  ops.push({ type: "text", x: W / 2, y: wmY, text: GROWTH_WATERMARK, size: story ? 40 : 28, weight: 800, color: story ? C.ink : C.mute, align: "center", watermark: true });
  if (story) ops.push({ type: "text", x: W / 2, y: H - 96, text: "모든 수치는 응답 기반 예상치예요", size: 26, weight: 600, color: C.mute, align: "center" });
  else ops.push({ type: "text", x: W / 2, y: wmY - 40, text: "모든 수치는 응답 기반 예상치예요", size: 22, weight: 600, color: C.mute, align: "center" });

  return { format: fmt.key, width: W, height: H, fileName: "mri-pubg-growth-" + d.weakKey + "-" + fmt.fileSuffix + ".png", ops: ops };
}

function growthShareText(diag) {
  const d = diag;
  if (!d) return "";
  return [
    "[MRI 배그코치 4주 성장 진단]",
    d.line,
    "매일 3분 루틴 4주 " + d.gainText + " (" + d.projection.start + " → " + d.projection.finalDamage + "딜)",
    "목표 " + d.goalLabel + " · 주력 " + d.mapLabel,
    "https://" + GROWTH_WATERMARK,
  ].join("\n");
}

// ── 6) Pro 소프트 페이월 · 얼리버드 ───────────────────────────────────────────
const PRO_PLANS = freezeList([
  { key: "monthly", label: "월간 Pro", price: 3900, priceText: "₩3,900", period: "/월", note: "언제든 해지" },
  { key: "yearly", label: "연간 Pro", price: 29900, priceText: "₩29,900", period: "/년", note: "월 2,492원꼴", recommended: true },
]);
const PRO_PLAN_KEYS = Object.freeze(PRO_PLANS.map(function (p) { return p.key; }));
function planByKey(key) { return PRO_PLANS.find(function (p) { return p.key === key; }) || null; }

// 연간을 월간 12개월과 비교한 할인율(반올림 %) — 29,900 / (3,900 × 12) → 36%
function yearlyDiscountPct() {
  const m = planByKey("monthly").price * 12;
  return Math.round((1 - planByKey("yearly").price / m) * 100);
}

const PRO_BENEFITS = freezeList([
  { key: "briefing", title: "무제한 4맵 3초 브리핑", sub: "에란겔 · 미라마 · 태이고 · 론도 전 문항" },
  { key: "wrongloop", title: "약점 오답 자동 반복", sub: "틀린 유형만 다음 날 다시 출제" },
  { key: "review10", title: "10판 복기 정밀 리포트", sub: "사망 원인 · 딜 흐름을 10판 단위로" },
  { key: "kkanbu", title: "광고 없는 깐부매칭 우선 노출", sub: "내 카드가 목록 위쪽에 먼저 떠요" },
]);

const LEVELTEST_URL = "/apply.html";
const EARLYBIRD_DISCOUNT_PCT = 50;
const EARLYBIRD_CHANNELS = freezeList([
  { key: "earlybird", label: "출시 얼리버드 50% 특가 사전예약", sub: "출시하면 첫 결제 50% 할인 · 지금은 결제 없음" },
  { key: "points", label: "MRI 포인트(P) 우선 신청", sub: "아카데미 포인트로 먼저 쓸 수 있게 줄 세워 둘게요" },
]);
const EARLYBIRD_CHANNEL_KEYS = Object.freeze(EARLYBIRD_CHANNELS.map(function (c) { return c.key; }));

function earlybirdPrice(planKey) {
  const p = planByKey(planKey);
  if (!p) return null;
  const v = Math.round(p.price * (100 - EARLYBIRD_DISCOUNT_PCT) / 100 / 10) * 10;
  return { plan: p.key, price: v, priceText: "₩" + formatWon(v), period: p.period };
}

// ── 7) 전환 퍼널 (RPM 계산용 · 개인정보 0) ──────────────────────────────────
const FUNNEL_EVENTS = Object.freeze([
  "onboarding_start", "onboarding_complete", "magic_trial_complete", "paywall_view",
  "plan_select", "earlybird_submit", "leveltest_cta_click", "share_card_click",
]);
const FUNNEL_LABELS = Object.freeze({
  onboarding_start: "온보딩 시작",
  onboarding_complete: "온보딩 완료",
  magic_trial_complete: "3초 체험 완료",
  paywall_view: "페이월 노출",
  plan_select: "플랜 선택",
  earlybird_submit: "사전예약 접수",
  leveltest_cta_click: "원장 1:1 교정 이동",
  share_card_click: "공유카드 클릭",
});
// 단계 전환율을 계산하는 본선 순서(1:1 교정 이동 · 공유는 곁가지)
const FUNNEL_MAIN = Object.freeze(["onboarding_start", "onboarding_complete", "magic_trial_complete", "paywall_view", "plan_select", "earlybird_submit"]);
const SHARE_FORMAT_KEYS = Object.freeze(["square", "story"]);

function normalizeFunnelEvent(raw) {
  const src = raw && typeof raw === "object" ? raw : { event: raw };
  const event = typeof src.event === "string" ? src.event : "";
  if (FUNNEL_EVENTS.indexOf(event) < 0) return null;
  const out = { event: event };
  if (event === "plan_select" || event === "earlybird_submit") {
    if (PRO_PLAN_KEYS.indexOf(src.plan) < 0) return null;
    out.plan = src.plan;
  }
  if (event === "earlybird_submit") {
    if (EARLYBIRD_CHANNEL_KEYS.indexOf(src.channel) < 0) return null;
    out.channel = src.channel;
  }
  if (event === "share_card_click") out.format = SHARE_FORMAT_KEYS.indexOf(src.format) >= 0 ? src.format : "square";
  return out;
}

function emptyFunnel() {
  const counts = {};
  FUNNEL_EVENTS.forEach(function (e) { counts[e] = 0; });
  return { v: 1, counts: counts, plans: { monthly: 0, yearly: 0 }, earlybird: { monthly: 0, yearly: 0 }, channels: { earlybird: 0, points: 0 }, shares: { square: 0, story: 0 } };
}

const FUNNEL_COUNT_MAX = 1e9;
function safeCount(v) { return clampInt(v, 0, FUNNEL_COUNT_MAX, 0); }

function normalizeFunnel(raw) {
  const base = emptyFunnel();
  const src = raw && typeof raw === "object" ? raw : {};
  FUNNEL_EVENTS.forEach(function (e) { base.counts[e] = safeCount(src.counts && src.counts[e]); });
  ["plans", "earlybird"].forEach(function (g) { PRO_PLAN_KEYS.forEach(function (k) { base[g][k] = safeCount(src[g] && src[g][k]); }); });
  EARLYBIRD_CHANNEL_KEYS.forEach(function (k) { base.channels[k] = safeCount(src.channels && src.channels[k]); });
  SHARE_FORMAT_KEYS.forEach(function (k) { base.shares[k] = safeCount(src.shares && src.shares[k]); });
  return base;
}

// 순수 함수 — 새 상태를 돌려준다(잘못된 이벤트면 그대로)
function recordFunnel(state, rawEvent) {
  const ev = normalizeFunnelEvent(rawEvent);
  const s = normalizeFunnel(state);
  if (!ev) return s;
  s.counts[ev.event] = Math.min(FUNNEL_COUNT_MAX, s.counts[ev.event] + 1);
  if (ev.event === "plan_select") s.plans[ev.plan] += 1;
  if (ev.event === "earlybird_submit") { s.earlybird[ev.plan] += 1; s.channels[ev.channel] += 1; }
  if (ev.event === "share_card_click") s.shares[ev.format] += 1;
  return s;
}

function pct(a, b) { return b > 0 ? round1((a / b) * 100) : 0; }

// 대시보드 요약 — 단계별 전환율 · 플랜 비중 · 의향 RPM(진입 1,000명당 사전예약 정가 합계 · 예상치)
function funnelSummary(state) {
  const s = normalizeFunnel(state);
  const c = s.counts;
  const start = c.onboarding_start;
  const steps = FUNNEL_MAIN.map(function (e, i) {
    const prev = i === 0 ? start : c[FUNNEL_MAIN[i - 1]];
    return { event: e, label: FUNNEL_LABELS[e], count: c[e], fromPrevPct: i === 0 ? (start > 0 ? 100 : 0) : pct(c[e], prev), fromStartPct: pct(c[e], start) };
  });
  const intentKrw = PRO_PLANS.reduce(function (sum, p) { return sum + s.earlybird[p.key] * p.price; }, 0);
  const selects = s.plans.monthly + s.plans.yearly;
  return {
    steps: steps,
    side: {
      leveltest_cta_click: { label: FUNNEL_LABELS.leveltest_cta_click, count: c.leveltest_cta_click, perPaywallPct: pct(c.leveltest_cta_click, c.paywall_view) },
      share_card_click: { label: FUNNEL_LABELS.share_card_click, count: c.share_card_click, perCompletePct: pct(c.share_card_click, c.onboarding_complete), square: s.shares.square, story: s.shares.story },
    },
    planMix: { monthly: s.plans.monthly, yearly: s.plans.yearly, yearlyPct: pct(s.plans.yearly, selects) },
    earlybird: { monthly: s.earlybird.monthly, yearly: s.earlybird.yearly, channels: { earlybird: s.channels.earlybird, points: s.channels.points } },
    paywallToSelectPct: pct(c.plan_select, c.paywall_view),
    intentKrw: intentKrw,
    intentRpm: start > 0 ? Math.round((intentKrw / start) * 1000) : 0,
    note: "의향 RPM 은 사전예약을 정가로 환산한 예상치예요. 실제 결제 매출이 아니에요",
  };
}

// ── 8) 서버 메모리 저장소 (사전예약 중복 방지 · 퍼널 합계) ─────────────────────
//   기기 열쇠는 중복 확인에만 쓰고 응답 · 요약에는 절대 싣지 않는다. 상한을 넘으면 새 열쇠는 세기만 한다
const EARLYBIRD_KEYS_MAX = 50000;
const VIEWER_KEY_RE = /^[A-Za-z0-9_-]{12,64}$/;

function createGrowthStore(opts) {
  const o = opts || {};
  const keyMax = clampInt(o.keyMax, 1, 1e6, EARLYBIRD_KEYS_MAX);
  let funnel = emptyFunnel();
  const signed = new Map();
  return {
    record: function (rawEvent) {
      const ev = normalizeFunnelEvent(rawEvent);
      if (!ev) return { ok: false, error: "invalid_event" };
      funnel = recordFunnel(funnel, ev);
      return { ok: true, event: ev.event };
    },
    submitEarlybird: function (raw) {
      const src = raw && typeof raw === "object" ? raw : {};
      const ev = normalizeFunnelEvent({ event: "earlybird_submit", plan: src.plan, channel: src.channel });
      if (!ev) return { ok: false, error: "invalid_plan" };
      const key = VIEWER_KEY_RE.test(String(src.viewerKey || "")) ? String(src.viewerKey) : "";
      if (key && signed.has(key)) {
        signed.set(key, { plan: ev.plan, channel: ev.channel });
        return { ok: true, already: true, plan: ev.plan, channel: ev.channel };
      }
      if (key && signed.size < keyMax) signed.set(key, { plan: ev.plan, channel: ev.channel });
      funnel = recordFunnel(funnel, ev);
      return { ok: true, already: false, plan: ev.plan, channel: ev.channel };
    },
    // 계정·데이터 삭제 — 이 기기 열쇠로 남은 사전예약 표시를 지운다(합계 숫자는 개인을 가리키지 않아 그대로 둔다)
    forget: function (viewerKey) {
      const key = String(viewerKey || "");
      return { ok: true, removed: signed.delete(key) ? 1 : 0 };
    },
    summary: function () { return funnelSummary(funnel); },
    snapshot: function () { return normalizeFunnel(funnel); },
  };
}

const GROWTH = {
  escapeXml: escapeXml,
  DAMAGE_RANGE: DAMAGE_RANGE,
  ONBOARDING_STEPS: ONBOARDING_STEPS,
  STEP_KEYS: STEP_KEYS,
  stepByKey: stepByKey,
  optionLabel: optionLabel,
  snapDamage: snapDamage,
  damageLabel: damageLabel,
  normalizeAnswers: normalizeAnswers,
  isComplete: isComplete,
  nextStepIndex: nextStepIndex,
  progressPct: progressPct,
  TIER_EXPECTED_DAMAGE: TIER_EXPECTED_DAMAGE,
  GOAL_TARGET_DAMAGE: GOAL_TARGET_DAMAGE,
  GAIN_RANGE: GAIN_RANGE,
  DEATH_PROFILES: DEATH_PROFILES,
  aimBandLabel: aimBandLabel,
  estimateLeak: estimateLeak,
  projectGrowth: projectGrowth,
  diagnose: diagnose,
  pickMagicQuestion: pickMagicQuestion,
  growthCurveSvg: growthCurveSvg,
  GROWTH_CARD_FORMATS: GROWTH_CARD_FORMATS,
  buildGrowthCardSpec: buildGrowthCardSpec,
  growthShareText: growthShareText,
  wrapLine: wrapLine,
  PRO_PLANS: PRO_PLANS,
  PRO_PLAN_KEYS: PRO_PLAN_KEYS,
  planByKey: planByKey,
  yearlyDiscountPct: yearlyDiscountPct,
  PRO_BENEFITS: PRO_BENEFITS,
  LEVELTEST_URL: LEVELTEST_URL,
  EARLYBIRD_DISCOUNT_PCT: EARLYBIRD_DISCOUNT_PCT,
  EARLYBIRD_CHANNELS: EARLYBIRD_CHANNELS,
  EARLYBIRD_CHANNEL_KEYS: EARLYBIRD_CHANNEL_KEYS,
  earlybirdPrice: earlybirdPrice,
  FUNNEL_EVENTS: FUNNEL_EVENTS,
  FUNNEL_LABELS: FUNNEL_LABELS,
  FUNNEL_MAIN: FUNNEL_MAIN,
  normalizeFunnelEvent: normalizeFunnelEvent,
  emptyFunnel: emptyFunnel,
  normalizeFunnel: normalizeFunnel,
  recordFunnel: recordFunnel,
  funnelSummary: funnelSummary,
  createGrowthStore: createGrowthStore,
};

if (typeof module === "object" && module.exports) module.exports = GROWTH;
else root.MRI_PUBG_GROWTH = GROWTH;
})(typeof self !== "undefined" ? self : this);
