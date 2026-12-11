"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Item #61 Phase 6 성장 엔진 시험 — 7단계 온보딩 · 4주 성장 곡선 · Pro 소프트 페이월 · 전환 퍼널
//   · 단위: 응답 정규화 · 진단 1줄 · 예상치 범위(+85~140딜) · '예상' 명기 · 3초 체험 문항 선택 · SVG · 공유카드 명세
//   · 페이월: ₩3,900 / ₩29,900 · 36% · 혜택 4줄 · 얼리버드 50% · /apply.html 연결 · 「무료로 계속 사용하기」 2곳
//   · 퍼널: 8개 이벤트만 · 고정 값만 · 기기 열쇠 미노출 · 의향 RPM · 서버 라우트 · 데이터 삭제 연동
//   · 화면 감사: 첫 방문 자동 진입 · 저장 키 접두사 · innerHTML 보간은 escG 또는 허용 목록만 · 디자인 토큰
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const G = require("../pubg-app-growth.js");
const BANK = require("../pubg-app-bank.js");
const VIS = require("../pubg-app-visuals.js");
const { mountPubgApp } = require("../pubg-app.cjs");
const { assertNoForbiddenKeys } = require("../pubg-app-data.cjs");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

const SAMPLE = Object.freeze({ mode: "ranked", tier: "pd", damage: 310, death: "angle", map: "miramar", hours: "h3plus", goal: "master" });

function allCombos() {
  const out = [];
  const opts = (k) => G.stepByKey(k).options.map((o) => o.key);
  const damages = [];
  for (let d = G.DAMAGE_RANGE.min; d <= G.DAMAGE_RANGE.max; d += 40) damages.push(d);
  damages.push(G.DAMAGE_RANGE.max);
  for (const mode of opts("mode")) for (const tier of opts("tier")) for (const damage of damages)
    for (const death of opts("death")) for (const map of opts("map")) for (const hours of opts("hours")) for (const goal of opts("goal"))
      out.push({ mode, tier, damage, death, map, hours, goal });
  return out;
}

// ── 1) 온보딩 7단계 ─────────────────────────────────────────────────────────
test("온보딩: 7단계 · 순서 · 선택지가 명세와 같다", () => {
  assert.deepEqual(G.STEP_KEYS, ["mode", "tier", "damage", "death", "map", "hours", "goal"]);
  const labels = (k) => G.stepByKey(k).options.map((o) => o.label);
  assert.deepEqual(labels("mode"), ["스팀 경쟁전", "일반전", "폭파 · 내전"]);
  assert.deepEqual(labels("tier"), ["배린이 · 배치 중", "브론즈 ~ 골드", "플래티넘 ~ 다이아", "마스터 이상"]);
  assert.deepEqual(labels("death"), ["양각 · 등따임", "자리 · 서클 오더", "초탄 · 연사 에임", "팀 브리핑 꼬임"]);
  assert.deepEqual(labels("map"), ["에란겔", "미라마", "태이고", "론도"]);
  assert.deepEqual(labels("hours"), ["1시간 미만", "1 ~ 3시간", "3시간 이상"]);
  assert.deepEqual(labels("goal"), ["플래티넘", "다이아", "마스터", "서바이버"]);
  const slider = G.stepByKey("damage");
  assert.equal(slider.kind, "slider");
  assert.deepEqual({ ...slider.range }, { min: 100, max: 500, step: 10, initial: 220 });
  assert.equal(G.damageLabel(500), "500+");
  assert.equal(G.damageLabel(240), "240");
  for (const s of G.ONBOARDING_STEPS) {
    assert.ok(Object.isFrozen(s));
    assert.ok([...s.title].length <= 20, `${s.key} 제목 20자 이하`);
    if (s.options) for (const o of s.options) assert.ok([...o.label].length <= 12, `${s.key}.${o.key} 선택지 12자 이하`);
  }
});

test("온보딩: 저장된 응답은 허용 키 · 범위만 남기고 진행 단계를 복원한다", () => {
  assert.deepEqual(G.normalizeAnswers(null), {});
  assert.deepEqual(G.normalizeAnswers({ mode: "<script>", tier: "pd", damage: "9999", junk: 1, map: { x: 1 } }), { tier: "pd", damage: 500 });
  assert.equal(G.snapDamage(23), 100);
  assert.equal(G.snapDamage(247), 250);
  assert.equal(G.snapDamage("abc"), null);
  assert.equal(G.nextStepIndex({}), 0);
  assert.equal(G.nextStepIndex({ mode: "ranked", tier: "bsg" }), 2);
  assert.equal(G.nextStepIndex(SAMPLE), 7);
  assert.equal(G.isComplete(SAMPLE), true);
  assert.equal(G.isComplete({ ...SAMPLE, goal: "nope" }), false);
  assert.equal(G.progressPct(0), 0);
  assert.equal(G.progressPct(7), 100);
  assert.equal(G.diagnose({ mode: "ranked" }), null, "다 답하기 전에는 진단하지 않는다");
});

// ── 2) 진단 · 4주 예상 성장 ─────────────────────────────────────────────────
test("진단: 대표 응답 → 무릎 탁 1줄 · 예상 손실 · 4주 곡선", () => {
  const d = G.diagnose(SAMPLE);
  assert.equal(d.line, "에임은 다이아급인데 양각 등따임으로 매 판 예상 -140딜 까먹는 타입");
  assert.equal(d.gainText, "예상 +140딜");
  assert.deepEqual(d.projection.routine, [310, 371, 415, 441, 450]);
  assert.deepEqual(d.projection.baseline, [310, 312, 314, 316, 318]);
  assert.equal(d.projection.reachWeek, 3);
  assert.equal(d.goalLine, "매일 3분 루틴이면 3주차에 마스터 구간 딜 도달 예상");
  const aim = G.diagnose({ ...SAMPLE, death: "aim", damage: 180, tier: "bsg", hours: "lt1", goal: "diamond" });
  // 초탄 유형은 딜 구간을 「딜은 X급」으로 부른다(「자리는 {에임 구간}급」 오기 수정)
  assert.match(aim.line, /^딜은 골드급 나오는데 초탄이 흔들려 교전마다 예상 -\d+딜 흘리는 타입$/);
  for (const death of ["angle", "position", "aim", "comms"]) assert.equal(/자리는 \S+급/.test(G.diagnose({ ...SAMPLE, death }).line), false, death);
  assert.match(G.diagnose({ ...SAMPLE, death: "comms" }).line, /브리핑이 꼬여 팀 교전마다 예상 -\d+딜 새는 타입$/);
  assert.match(G.diagnose({ ...SAMPLE, death: "position" }).line, /자리 서클 손해로 매 판 예상 -\d+딜 까먹는 타입$/);
});

test("진단: 전 조합에서 예상 +85~140딜 · 손실 80~160딜 · 모든 추정치에 ‘예상’ · 곡선 단조 증가", () => {
  const combos = allCombos();
  assert.ok(combos.length > 20000);
  for (const a of combos) {
    const d = G.diagnose(a);
    const p = d.projection;
    assert.ok(p.gain >= G.GAIN_RANGE.min && p.gain <= G.GAIN_RANGE.max, `gain ${p.gain}`);
    assert.ok(d.leak >= 80 && d.leak <= 160 && d.leak % 10 === 0);
    for (const s of [d.line, d.goalLine, d.gainText]) assert.ok(s.includes("예상"), `‘예상’ 누락: ${s}`);
    assert.ok([...d.line].length <= 42, `진단 1줄 42자 이하: ${d.line}`);
    for (let w = 1; w <= p.weeks; w++) {
      assert.ok(p.routine[w] >= p.routine[w - 1]);
      assert.ok(p.routine[w] >= p.baseline[w]);
    }
    assert.ok(p.baseline[p.weeks] - p.start <= 10, "그냥 플레이는 정체선");
    assert.equal(p.routine[p.weeks] - p.start, p.gain);
  }
});

test("3초 체험: 주력 맵 × 약점 카테고리 문항을 고르고 없으면 카테고리 → 맵 → 첫 문항", () => {
  const Q = BANK.BRIEFING_QUESTIONS;
  for (const death of ["angle", "position", "aim", "comms"]) for (const map of ["erangel", "miramar", "taego", "rondo"]) {
    const d = G.diagnose({ ...SAMPLE, death, map });
    const q = G.pickMagicQuestion(Q, d);
    assert.ok(q && Array.isArray(q.choices) && Number.isInteger(q.correctIndex), `${death}/${map}`);
    assert.ok(d.categories.includes(q.category) || q.mapKey === map, `${death}/${map} → ${q.id}`);
  }
  assert.equal(G.pickMagicQuestion(Q, G.diagnose(SAMPLE)).id, "bq-02", "미라마 × 능선");
  assert.equal(G.pickMagicQuestion([], null), null);
  const only = [{ id: "x", mapKey: "rondo", category: "smoke", choices: ["a"], correctIndex: 0 }];
  assert.equal(G.pickMagicQuestion(only, G.diagnose(SAMPLE)).id, "x");
});

test("성장 곡선 SVG: 순수 SVG · 꺾은선 2개 · 점 5개 · tabular-nums · ‘예상’ 라벨 · 이스케이프", () => {
  const d = G.diagnose(SAMPLE);
  const svg = G.growthCurveSvg(d.projection);
  assert.ok(svg.startsWith("<svg ") && svg.endsWith("</svg>"));
  assert.equal((svg.match(/<polyline /g) || []).length, 2);
  assert.equal((svg.match(/<circle /g) || []).length, 5);
  assert.match(svg, /tabular-nums/);
  assert.match(svg, /aria-label="4주 예상 성장 곡선/);
  assert.match(svg, /목표 마스터 420딜/);
  assert.equal(/<script|on\w+=|javascript:|href=/i.test(svg), false);
  const evil = G.growthCurveSvg(d.projection, { ariaLabel: "\"><script>alert(1)</script>" });
  assert.equal(evil.includes("<script>"), false);
  assert.match(evil, /&quot;&gt;&lt;script&gt;/);
});

test("공유카드: 1:1 · 9:16 명세 · 캔버스 안쪽 · ‘예상’ 명기 · 기존 엔진(drawShareCard)이 poly · dot 까지 그린다", () => {
  const d = G.diagnose(SAMPLE);
  for (const fmt of ["square", "story"]) {
    const spec = G.buildGrowthCardSpec(fmt, d);
    assert.equal(spec.width, 1080);
    assert.equal(spec.height, fmt === "story" ? 1920 : 1080);
    assert.equal(spec.fileName, `mri-pubg-growth-angle-${fmt === "story" ? "9x16" : "1x1"}.png`);
    const texts = spec.ops.filter((o) => o.type === "text").map((o) => o.text);
    assert.ok(texts.some((t) => t === "예상 +140딜"));
    assert.ok(texts.includes("모든 수치는 응답 기반 예상치예요"));
    assert.ok(texts.includes("mriacademy.gg/pubg-app"));
    for (const o of spec.ops) {
      const pts = o.type === "poly" ? o.points : [[o.x, o.y]];
      for (const [x, y] of pts) assert.ok(x >= 0 && x <= spec.width && y >= 0 && y <= spec.height, `${o.type} 범위 밖 (${x},${y})`);
    }
    // 카드 안쪽 내용(머리글 · 워터마크 제외)은 카드 테두리를 넘지 않는다 — 9:16 하단 상자가 삐져나오던 회귀 방지
    const card = spec.ops.find((o) => o.type === "rect" && o.stroke);
    const inside = spec.ops.slice(spec.ops.indexOf(card) + 1).filter((o) => !o.watermark && !(o.type === "text" && o.y > card.y + card.h));
    for (const o of inside) {
      const bottom = o.type === "rect" || o.type === "pill" ? o.y + o.h : o.type === "dot" ? o.y + o.r : o.type === "poly" ? Math.max(...o.points.map((p) => p[1])) : o.y;
      const right = o.type === "dot" ? o.x + o.r : o.type === "rect" || o.type === "pill" ? o.x + o.w : o.type === "poly" ? Math.max(...o.points.map((p) => p[0])) : o.x;
      assert.ok(bottom <= card.y + card.h - 20, `${fmt} ${o.type} 카드 아래로 넘침 (${bottom})`);
      assert.ok(right <= card.x + card.w - 20, `${fmt} ${o.type} 카드 오른쪽으로 넘침 (${right})`);
    }
    const calls = [];
    const ctx = new Proxy({}, {
      get: (t, k) => (k in t ? t[k] : (...args) => calls.push([k, args])),
      set: (t, k, v) => { t[k] = v; return true; },
    });
    VIS.drawShareCard(ctx, spec);
    assert.ok(calls.filter((c) => c[0] === "arc").length >= 5, "점(dot)");
    assert.ok(calls.filter((c) => c[0] === "lineTo").length >= 8, "꺾은선(poly)");
    assert.ok(calls.some((c) => c[0] === "fillText" && c[1][0] === "예상 +140딜"));
  }
  assert.match(G.growthShareText(d), /^\[MRI 배그코치 4주 성장 진단\]\n에임은 다이아급인데/);
});

// ── 3) Pro 소프트 페이월 ────────────────────────────────────────────────────
test("페이월: 월간 ₩3,900 · 연간 ₩29,900(예정 · 36% 절약 · 추천) · 혜택 4줄 · 출시 알림만 · 정직한 문구", () => {
  assert.deepEqual(G.PRO_PLANS.map((p) => [p.key, p.price, p.priceText, p.period]), [["monthly", 3900, "₩3,900", "/월"], ["yearly", 29900, "₩29,900", "/년"]]);
  assert.equal(G.planByKey("yearly").recommended, true);
  assert.equal(G.yearlyDiscountPct(), 36);
  assert.deepEqual(G.PRO_BENEFITS.map((b) => b.title), ["무제한 4맵 1분 실전 브리핑", "약점 오답 자동 반복", "10판 복기 정밀 리포트", "광고 없는 깐부매칭 우선 노출"]);
  assert.equal(G.LEVELTEST_URL, "/apply.html");
  assert.equal(G.planPriceLine(), "월 ₩3,900 · 연 ₩29,900 (예정 · 36% 절약)");
  assert.deepEqual({ ...G.PRO_NOTIFY }, {
    cta: "Pro 출시 알림 받기",
    doneTitle: "출시 알림 신청됐어요",
    doneText: "출시 시 가장 먼저 안내해 드릴게요. 기본 기능은 지금 바로 무료로 쓸 수 있어요",
  });
  // 선할인 · 대체 결제수단 · 해지 약속은 정본에서 사라졌다
  for (const gone of ["earlybirdPrice", "EARLYBIRD_CHANNELS", "EARLYBIRD_CHANNEL_KEYS", "EARLYBIRD_DISCOUNT_PCT"]) assert.equal(gone in G, false, gone);
  const src = fs.readFileSync(path.join(ROOT, "pubg-app-growth.js"), "utf8");
  assert.equal(/50% 특가|50% 할인|포인트\(P\)|언제든 해지|다시 연결되면/.test(src), false);
});

test("페이월 화면: 우상단 · 하단 「무료로 계속 사용하기」 · 결제 없음 안내 · 강제 잠금 없음 · 외부 결제 링크 0 · 1:1 코칭은 홈 카드로 분리", () => {
  const sheet = HTML.slice(HTML.indexOf('<div class="modal-backdrop" id="paywall-modal"'), HTML.indexOf('<!-- Item #61 Phase 6: Pro 출시 알림 받기'));
  assert.ok(sheet.length > 500);
  assert.equal((sheet.match(/data-pw-free>무료로 계속 사용하기</g) || []).length, 2);
  assert.match(sheet, /class="pw-close" id="pw-close-top" data-pw-free/);
  assert.match(sheet, /지금은 결제가 되지 않아요. 기본 기능은 계속 무료예요/);
  assert.match(sheet, /<p class="pw-price-line" id="pw-price-line">월 ₩3,900 · 연 ₩29,900 \(예정 · 36% 절약\)<\/p>/);
  assert.match(sheet, /id="pw-cta">Pro 출시 알림 받기</);
  // 스토어 심사: Pro 디지털 구독 시트 안에는 외부 결제 · 레벨테스트 · 포인트 결제 유도가 없다
  assert.equal(/apply\.html|레벨\s*테스트|<a\s|포인트|50%|<s>|line-through/.test(sheet), false);
  const eb = HTML.slice(HTML.indexOf('<div class="modal-backdrop" id="earlybird-modal"'), HTML.indexOf("<!-- Phase 4: 설정 · 개인정보"));
  assert.equal(/포인트|50%|<s>|line-through|사전예약|다시 연결/.test(eb), false);
  assert.match(eb, /출시 시 가장 먼저 안내해 드릴게요. 기본 기능은 지금 바로 무료로 쓸 수 있어요/);
  // 1:1 코칭(레벨테스트)은 페이월 밖 브리핑 탭 홈 카드에서만
  const panel = HTML.slice(HTML.indexOf('id="panel-briefing"'), HTML.indexOf("<!-- ==================== 탭 2"));
  assert.match(panel, /<a class="coach-card" id="coach-leveltest" href="\/apply\.html">[\s\S]*?직접 1:1 교정받고 싶다면\? 이무리 원장 레벨테스트 보기/);
  // 결제 SDK · 외부 결제 링크 없음 — 토스 · 인앱 결제 호출을 하지 않는다
  assert.equal(/TossPayments|requestPayment|loadPaymentWidget|PaymentRequest\(|getDigitalGoodsService/.test(HTML), false);
  // 기존 무료 vs Pro 안내 시트도 새 가격과 맞춘다
  assert.ok(HTML.includes("월 3,900원 · 연 29,900원 예정"));
});

// ── 4) 퍼널 ────────────────────────────────────────────────────────────────
test("퍼널: 8개 이벤트만 · plan/format 은 고정 값만 · 나머지 필드는 버린다", () => {
  assert.deepEqual([...G.FUNNEL_EVENTS], ["onboarding_start", "onboarding_complete", "magic_trial_complete", "paywall_view",
    "plan_select", "earlybird_submit", "leveltest_cta_click", "share_card_click"]);
  assert.equal(G.normalizeFunnelEvent({ event: "page_view" }), null);
  assert.equal(G.normalizeFunnelEvent({ event: "plan_select" }), null, "플랜 없으면 무효");
  assert.equal(G.normalizeFunnelEvent({ event: "plan_select", plan: "weekly" }), null);
  assert.deepEqual(G.normalizeFunnelEvent({ event: "plan_select", plan: "yearly", nickname: "Muri", viewerKey: "vabcdefabcdef12" }), { event: "plan_select", plan: "yearly" });
  assert.deepEqual(G.normalizeFunnelEvent({ event: "share_card_click", format: "x" }), { event: "share_card_click", format: "square" });
  assert.deepEqual(G.normalizeFunnelEvent("paywall_view"), { event: "paywall_view" });
  assert.deepEqual(G.normalizeFunnelEvent({ event: "earlybird_submit", plan: "monthly", channel: "points" }), { event: "earlybird_submit", plan: "monthly" }, "결제수단 값은 받지 않는다");
  assert.equal(G.normalizeFunnelEvent({ event: "earlybird_submit" }), null, "플랜 없으면 무효");
});

test("퍼널 요약: 단계 전환율 · 연간 비중 · 의향 RPM(진입 1,000명당 예상)", () => {
  let s = G.emptyFunnel();
  const push = (n, ev) => { for (let i = 0; i < n; i++) s = G.recordFunnel(s, ev); };
  push(200, { event: "onboarding_start" });
  push(150, { event: "onboarding_complete" });
  push(100, { event: "magic_trial_complete" });
  push(100, { event: "paywall_view" });
  push(10, { event: "plan_select", plan: "monthly" });
  push(30, { event: "plan_select", plan: "yearly" });
  push(4, { event: "earlybird_submit", plan: "monthly" });
  push(16, { event: "earlybird_submit", plan: "yearly", channel: "points" });
  push(5, { event: "leveltest_cta_click" });
  push(3, { event: "share_card_click", format: "story" });
  push(1, { event: "bogus" });
  const sum = G.funnelSummary(s);
  assert.deepEqual(sum.steps.map((x) => [x.event, x.count, x.fromPrevPct]), [
    ["onboarding_start", 200, 100], ["onboarding_complete", 150, 75], ["magic_trial_complete", 100, 66.7],
    ["paywall_view", 100, 100], ["plan_select", 40, 40], ["earlybird_submit", 20, 50],
  ]);
  assert.equal(sum.steps[5].fromStartPct, 10);
  assert.deepEqual(sum.planMix, { monthly: 10, yearly: 30, yearlyPct: 75 });
  assert.equal(sum.paywallToSelectPct, 40);
  assert.equal(sum.intentKrw, 4 * 3900 + 16 * 29900);
  assert.equal(sum.intentRpm, Math.round(((4 * 3900 + 16 * 29900) / 200) * 1000));
  assert.equal(sum.side.leveltest_cta_click.perPaywallPct, 5);
  assert.equal(sum.side.share_card_click.story, 3);
  assert.ok(sum.note.includes("예상치"));
  assertNoForbiddenKeys(sum);
  // 손상된 저장값도 안전하게 읽는다
  assert.equal(G.normalizeFunnel({ counts: { onboarding_start: -5, paywall_view: "x" } }).counts.onboarding_start, 0);
  assert.equal(G.funnelSummary(null).intentRpm, 0);
});

test("서버 저장소: 사전예약은 기기 열쇠로 한 번만 세고 · 요약에 열쇠가 실리지 않고 · 삭제하면 잊는다", () => {
  const st = G.createGrowthStore({ keyMax: 2 });
  const key = "vabcdef0123456789";
  assert.deepEqual(st.submitEarlybird({ plan: "yearly", channel: "points", viewerKey: key }), { ok: true, already: false, plan: "yearly" }, "channel 은 버린다");
  assert.equal(st.submitEarlybird({ plan: "monthly", viewerKey: key }).already, true);
  assert.equal(st.submitEarlybird({ plan: "nope", viewerKey: key }).ok, false);
  assert.equal(st.summary().steps[5].count, 1);
  assert.equal(JSON.stringify(st.summary()).includes(key), false);
  assert.equal(JSON.stringify(st.snapshot()).includes(key), false);
  assert.deepEqual(st.forget(key), { ok: true, removed: 1 });
  assert.equal(st.submitEarlybird({ plan: "yearly", viewerKey: key }).already, false);
  // 상한을 넘으면 세기만 한다(메모리 고정)
  st.submitEarlybird({ plan: "yearly", viewerKey: "vkey00000000002" });
  st.submitEarlybird({ plan: "yearly", viewerKey: "vkey00000000003" });
  assert.equal(st.submitEarlybird({ plan: "yearly", viewerKey: "vkey00000000003" }).already, false);
  assert.equal(st.record({ event: "nope" }).ok, false);
});

// ── 5) API 라우트 ──────────────────────────────────────────────────────────
// 외부 의존성 0개 — express 없이 라우트 핸들러를 직접 돌리는 메모리 앱(CI syntax 잡은 node_modules 없이 npm run check 를 돈다)
function createMockApp() {
  const routes = [];
  const add = (method) => (p, ...handlers) => {
    const keys = [];
    // 경로는 /api/pubg-app/... 고정 문자열 + :param 조각뿐이다 — 조각별로 비교해 정규식 이스케이프가 필요 없다
    const parts = p.split("/").map((seg) => (seg.startsWith(":") ? (keys.push(seg.slice(1)), null) : seg));
    const re = {
      test: (pathname) => Boolean(re.exec(pathname)),
      exec: (pathname) => {
        const segs = pathname.split("/");
        if (segs.length !== parts.length) return null;
        const vals = [];
        for (let i = 0; i < parts.length; i++) {
          if (parts[i] === null) { if (!segs[i]) return null; vals.push(segs[i]); } else if (parts[i] !== segs[i]) return null;
        }
        return [pathname, ...vals];
      },
    };
    routes.push({ method, re, keys, handlers });
  };
  const app = { get: add("GET"), post: add("POST"), use() {} };
  app.inject = (method, url, body, reqHeaders) => new Promise((resolve, reject) => {
    const u = new URL(url, "http://mock.local");
    const route = routes.find((r) => r.method === method && r.re.test(u.pathname));
    if (!route) return resolve({ status: 404, data: { ok: false, error: "not_found" } });
    const m = route.re.exec(u.pathname);
    const headers = {};
    const req = {
      method, path: u.pathname, url,
      query: Object.fromEntries(u.searchParams),
      params: Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])),
      body: body === undefined ? {} : JSON.parse(JSON.stringify(body)),
      headers: Object.fromEntries(Object.entries(reqHeaders || {}).map(([k, v]) => [k.toLowerCase(), v])), ip: "127.0.0.1",
      get(h) { return this.headers[String(h).toLowerCase()]; },
    };
    const res = {
      statusCode: 200, headersSent: false,
      status(c) { this.statusCode = c; return this; },
      setHeader(k, v) { headers[k.toLowerCase()] = v; return this; },
      set(k, v) { return this.setHeader(k, v); },
      type() { return this; },
      json(v) { this.headersSent = true; resolve({ status: this.statusCode, data: JSON.parse(JSON.stringify(v)), headers }); return this; },
      send(v) { this.headersSent = true; resolve({ status: this.statusCode, data: v, headers }); return this; },
    };
    let i = 0;
    const next = (err) => {
      if (err) return reject(err);
      const h = route.handlers[i++];
      if (!h) return resolve({ status: 404, data: { ok: false, error: "not_found" } });
      try { h(req, res, next); } catch (e) { reject(e); }
    };
    next();
  });
  return app;
}

function startServer() {
  const app = createMockApp();
  // 운영 키 판정은 server.js 의 gdcupAdmin 대신 고정 시험 키로 주입한다
  mountPubgApp(app, { isAdmin: (req) => req.headers["x-admin-key"] === ADMIN_TEST_KEY });
  return Promise.resolve({ app });
}
const ADMIN_TEST_KEY = "test-admin-key-0123456789";
async function call(app, p, body, headers) {
  return app.inject(body ? "POST" : "GET", p, body, headers);
}

test("라우트: POST /funnel · POST /earlybird · GET /funnel/summary · 데이터 삭제 연동 · 금지필드 0", async () => {
  const { app: base } = await startServer();
  try {
    for (const ev of ["onboarding_start", "onboarding_start", "onboarding_complete", "magic_trial_complete", "paywall_view"]) {
      const r = await call(base, "/api/pubg-app/funnel", { event: ev });
      assert.equal(r.status, 200);
      assert.deepEqual(r.data, { ok: true, event: ev });
    }
    assert.equal((await call(base, "/api/pubg-app/funnel", { event: "plan_select", plan: "yearly" })).status, 200);
    assert.equal((await call(base, "/api/pubg-app/funnel", { event: "drop_table" })).status, 400);
    assert.equal((await call(base, "/api/pubg-app/funnel", { event: "plan_select" })).status, 400);
    const dup = await call(base, "/api/pubg-app/funnel", { event: "earlybird_submit", plan: "yearly" });
    assert.equal(dup.status, 400);
    assert.equal(dup.data.error, "use_earlybird_route");

    const viewerKey = "ve2e0123456789abcd";
    const eb = await call(base, "/api/pubg-app/earlybird", { plan: "yearly", viewerKey });
    assert.equal(eb.status, 200);
    assert.deepEqual(eb.data, { ok: true, already: false, plan: "yearly" });
    assert.equal((await call(base, "/api/pubg-app/earlybird", { plan: "yearly", viewerKey })).data.already, true);
    assert.equal((await call(base, "/api/pubg-app/earlybird", { plan: "free", viewerKey })).status, 400);

    // 운영 지표는 운영 키 없이는 401 · 틀린 키는 403 · 응답에 지표가 실리지 않는다
    const noKey = await call(base, "/api/pubg-app/funnel/summary");
    assert.equal(noKey.status, 401);
    assert.deepEqual(noKey.data, { ok: false, error: "admin_key_required" });
    const badKey = await call(base, "/api/pubg-app/funnel/summary", undefined, { "x-admin-key": "wrong-key" });
    assert.equal(badKey.status, 403);
    assert.equal("summary" in badKey.data, false);
    const sum = await call(base, "/api/pubg-app/funnel/summary", undefined, { "x-admin-key": ADMIN_TEST_KEY });
    assert.equal(sum.status, 200);
    assertNoForbiddenKeys(sum.data);
    const steps = Object.fromEntries(sum.data.summary.steps.map((s) => [s.event, s.count]));
    assert.deepEqual(steps, { onboarding_start: 2, onboarding_complete: 1, magic_trial_complete: 1, paywall_view: 1, plan_select: 1, earlybird_submit: 1 });
    assert.equal(sum.data.summary.intentRpm, Math.round((29900 / 2) * 1000));
    assert.equal(JSON.stringify(sum.data).includes(viewerKey), false, "요약에 기기 열쇠 없음");

    const del = await call(base, "/api/pubg-app/data/delete", { confirm: "DELETE", viewerKey });
    assert.equal(del.status, 200);
    assert.equal((await call(base, "/api/pubg-app/earlybird", { plan: "yearly", viewerKey })).data.already, false, "삭제 후 다시 신청 가능");
  } finally {
    // 메모리 앱이라 닫을 서버가 없다
  }
});

test("라우트: isAdmin 이 주입되지 않으면 맞는 키를 보내도 퍼널 요약은 403(실패 시 닫힘) · server.js 는 x-admin-key 판정을 주입", async () => {
  const app = createMockApp();
  mountPubgApp(app, {});
  assert.equal((await app.inject("GET", "/api/pubg-app/funnel/summary")).status, 401);
  assert.equal((await app.inject("GET", "/api/pubg-app/funnel/summary", undefined, { "x-admin-key": ADMIN_TEST_KEY })).status, 403);
  const server = fs.readFileSync(path.join(ROOT, "server.js"), "utf8").replace(/\r\n/g, "\n");
  assert.match(server, /recentMatch: pubgAppRecentMatch,\n[^\n]*\n\s+isAdmin: gdcupAdmin,/);
  // 화면은 요약 API 를 부르지 않는다(운영자 전용)
  assert.equal(HTML.includes("/api/pubg-app/funnel/summary"), false);
});

// ── 6) 화면 감사 ───────────────────────────────────────────────────────────
function growthClient() {
  const a = HTML.indexOf("  // ── Item #61 Phase 6: Cal AI식");
  const b = HTML.indexOf("  // ── /Item #61 Phase 6 성장 엔진 끝 ──");
  assert.ok(a > 0 && b > a, "Phase 6 클라이언트 블록");
  return HTML.slice(a, b);
}
function interpolations(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== "$" || src[i + 1] !== "{") continue;
    let depth = 1;
    let j = i + 2;
    while (depth > 0 && j < src.length) { if (src[j] === "{") depth++; else if (src[j] === "}") depth--; j++; }
    out.push(src.slice(i + 2, j - 1));
  }
  return out;
}

test("화면: 인라인 정본 일치 · 첫 방문 자동 진입 · 다시 보기 진입점 · 저장 키 접두사 · 2.2초 분석 · 1분 실전 체험", () => {
  const t = sync.TARGETS.find((x) => x.file === "pubg-app-growth.js");
  assert.ok(t && sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open));
  for (const id of ["ob-root", "ob-back", "ob-prog", "ob-count", "ob-skip", "ob-body", "ob-foot", "paywall-modal", "pw-plans", "pw-benefits",
    "pw-cta", "pw-price-line", "coach-leveltest", "earlybird-modal", "eb-submit", "eb-done", "growth-strip", "set-growth-btn"]) {
    assert.ok(HTML.includes(`id="${id}"`), `요소 누락: #${id}`);
  }
  const code = growthClient();
  assert.match(code, /if \(!growthState\.completedAt && !growthState\.skipped\) openOnboarding\("auto"\);/);
  assert.match(HTML, /loadLiveKkanbu\(\);\n  initGrowth\(\);/);
  assert.match(code, /const OB_ANALYZE_MS = 2200;/);
  assert.match(code, /const OB_MAGIC_MS = 60000;/);
  for (const t3 of ["교전 패턴 대조 중", "에임 · 운영 괴리도 계산", "4주 맞춤 성장 곡선 생성"]) assert.ok(code.includes(`"${t3}"`), t3);
  assert.ok(code.includes("지금 바로 내 약점 맵 1분 실전 브리핑 1문제 체험하기"));
  const keys = [...code.matchAll(/"(mri_pubg_app_[a-z0-9_]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["mri_pubg_app_growth_v1", "mri_pubg_app_funnel_v1", "mri_pubg_app_earlybird_v1"], "데이터 초기화가 지우는 접두사");
  // 퍼널 전송 본문은 정규화된 이벤트뿐 — 기기 열쇠 · 응답을 싣지 않는다
  assert.match(code, /fetch\(API_BASE \+ "\/api\/pubg-app\/funnel", \{\n\s+method: "POST", headers: \{ "Content-Type": "application\/json" \}, body: JSON\.stringify\(ev\), keepalive: true,/);
  assert.equal(/viewerKey/.test(code.slice(code.indexOf("function trackFunnel"), code.indexOf("window.MRI_PUBG_FUNNEL_SUMMARY"))), false);
  // 스페이스바 쿠킹 단축키는 온보딩이 열려 있으면 동작하지 않는다
  assert.ok(HTML.includes('document.querySelector(".modal-backdrop.open, .ob-root.open")'));
});

test("XSS 감사: 성장 블록의 모든 템플릿 보간은 escG() 또는 검토한 숫자 · 상수 · 조건식뿐", () => {
  const code = growthClient();
  const REVIEWED = new Set([
    "ob.index + 1", "total", "r.min", "r.max", "r.step", "ob.slider", "GROWTH.aimBandLabel(ob.slider)",
    'cur === o.key ? " on" : ""', "cur === o.key", "GROWTH.growthCurveSvg(p)", "p.finalDamage", "p.baseline[p.weeks]",
    "i", "left", "sec.toFixed(1)", "q.correctIndex + 1", 'ob.plan === p.key ? " on" : ""', "ob.plan === p.key", "off",
    "d.gainText",
  ]);
  const list = interpolations(code);
  assert.ok(list.length >= 40);
  for (const e of list) {
    const ok = e.startsWith("escG(")
      || REVIEWED.has(e)
      || /^[\w.()|[\] ]+\.map\(\((\w+)(, i)?\) => `[\s\S]*`\)\.join\(""\)$/.test(e) // 안쪽 보간은 따로 다시 검사된다
      || /^[\w.]+ \? `[\s\S]*` : ""$/.test(e); // 조건부 조각 — 안쪽 보간은 따로 다시 검사된다
    assert.ok(ok, `검토 안 된 보간: \${${e.slice(0, 80)}}`);
  }
  assert.equal(/\beval\(|new Function\(|document\.write\(|insertAdjacentHTML|outerHTML\s*=/.test(code), false);
  // 문항 텍스트 · 해설 · 장면 경로는 escG 로만 들어간다
  for (const f of ["q.prompt", "q.explain", "q.mapTag", "q.sceneImg", "d.line", "d.goalLine", "d.focus"]) {
    assert.ok(code.includes(`escG(${f})`), `${f} 이스케이프`);
  }
});

test("디자인: 오프화이트 × 인디고 토큰만 · 네온 글로우 · 금색 · text-shadow 없음 · tabular-nums", () => {
  const css = HTML.slice(HTML.indexOf("/* Item #61 Phase 6: Cal AI식"), HTML.indexOf("</style>"));
  assert.ok(css.length > 3000);
  const hexes = [...new Set((css.match(/#[0-9A-Fa-f]{3,8}\b/g) || []).map((h) => h.toUpperCase()))];
  assert.deepEqual(hexes.sort(), ["#9CA3AF", "#FFFFFF"], "색은 토큰 변수로");
  assert.equal(/text-shadow|0 0 \d+px|gold|#FFD700|#F5C518/i.test(css), false);
  assert.ok((css.match(/tabular-nums/g) || []).length >= 8);
  assert.match(HTML, /--bg: #F7F8FA;/);
  assert.match(HTML, /--indigo: #4F46E5;/);
});

test("문구: 배그 오탈자 · 금지어 · 느낌표 남발 없음 (생성 문장 전수)", () => {
  const texts = [];
  for (const s of G.ONBOARDING_STEPS) { texts.push(s.title, s.sub); (s.options || []).forEach((o) => texts.push(o.label, o.hint)); }
  for (const death of Object.keys(G.DEATH_PROFILES)) for (const goal of ["platinum", "diamond", "master", "survivor"]) {
    const d = G.diagnose({ ...SAMPLE, death, goal });
    texts.push(d.line, d.goalLine, d.focus, d.weakLabel, G.growthShareText(d));
  }
  G.PRO_BENEFITS.forEach((b) => texts.push(b.title, b.sub));
  Object.values(G.PRO_NOTIFY).forEach((t) => texts.push(t));
  texts.push(G.planPriceLine());
  Object.values(G.FUNNEL_LABELS).forEach((l) => texts.push(l));
  const code = growthClient();
  (code.match(/"[^"\n]*[가-힣][^"\n]*"|`[^`]*[가-힣][^`]*`/g) || []).forEach((s) => texts.push(s));
  const bad = [];
  for (const s of texts.filter(Boolean)) {
    if (/(?<!안전)핀/.test(s)) bad.push(`핀: ${s}`);
    if (/(^|[\s“"‘'(,!?])재(가|는|를|한테|랑|네|도|만)(?=[\s!?,.…”"’)]|$)/.test(s)) bad.push(`재: ${s}`);
    if (/솔로/.test(s)) bad.push(`솔로: ${s}`);
    if (/!!|~~|확실하게|완벽하게|체계적으로|특별한|최고의|함께 성장|여러분의|극대화|압도적/.test(s)) bad.push(`금지어: ${s}`);
  }
  assert.deepEqual(bad, [], bad.join("\n"));
  const bangs = (code.match(/[가-힣]!/g) || []).length;
  assert.ok(bangs <= 1, `느낌표 ${bangs}개`);
});
