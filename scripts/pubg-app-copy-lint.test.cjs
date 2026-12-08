"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app 사용자 노출 문구 린트 (Item #71 · 2026-12-04 오너 피드백)
//   · 배그 오탈자 재발 방지 — 핀(→핑, 수류탄 안전핀만 허용) · 재(→쟤/적/상대) · 솔로(→한 마리 남은 애/뿌락지)
//   · AI 번역투 · 교과서체 표현과 저장소 문구 규칙(CLAUDE.md) 금지어 차단
//   · 너무 긴 문장 방지 — 화면별 글자 수 상한
//   · 서버 정본(pubg-app-data.cjs)과 브라우저 사본(pubg-app.html)의 진단 · BG-TI · 티어 문구가 갈라지지 않게 대조
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

// ── 검사 대상 문구 모으기 ────────────────────────────────────────────────────
function bankTexts() {
  const out = [];
  const push = (where, s) => { if (typeof s === "string" && s) out.push({ where, s }); };
  for (const q of BANK.BRIEFING_QUESTIONS) {
    for (const k of ["mapTag", "badLabel", "badQuote", "prompt", "explain", "sceneAlt"]) push(`${q.id}.${k}`, q[k]);
    q.choices.forEach((c, i) => push(`${q.id}.choices[${i}]`, c));
    q.formulaPills.forEach((p, i) => push(`${q.id}.formulaPills[${i}]`, p));
    if (q.tactical3d) {
      push(`${q.id}.t3d.elevDiff`, q.tactical3d.elevDiff);
      if (q.tactical3d.target) push(`${q.id}.t3d.target`, q.tactical3d.target.tag);
      if (q.tactical3d.ally) push(`${q.id}.t3d.ally`, q.tactical3d.ally.tag);
      (q.tactical3d.callouts || []).forEach((co, i) => push(`${q.id}.t3d.callout[${i}]`, co.text));
    }
  }
  for (const ch of BANK.SURVIVOR_BOOK) {
    push(`${ch.id}.title`, ch.title);
    ch.sections.forEach((s, i) => { push(`${ch.id}.sections[${i}].heading`, s.heading); push(`${ch.id}.sections[${i}].body`, s.body); });
    ch.checklist.forEach((c) => push(`${ch.id}.${c.id}`, c.label));
    ch.quiz.forEach((q) => { push(`${q.id}.prompt`, q.prompt); push(`${q.id}.explain`, q.explain); q.options.forEach((o, i) => push(`${q.id}.options[${i}]`, o)); });
  }
  for (const c of BANK.CALLOUT_DICTIONARY) {
    push(`${c.id}.term`, c.term); push(`${c.id}.meaning`, c.meaning); push(`${c.id}.call`, c.call);
  }
  for (const t of BANK.MANNER_TAGS) push(`manner.${t.key}`, t.label);
  for (const c of BANK.COMMUNITY_CATEGORIES) { push(`community.${c.key}`, c.label); push(`community.${c.key}.hint`, c.hint); }
  // Phase 7: 수류탄 4초 쿠킹 타이머 · eDPI/스코프 감도 계산기 문구 전수 검사
  for (const m of BANK.COOK_MODES) { push(`cook.mode.${m.key}.label`, m.label); push(`cook.mode.${m.key}.desc`, m.desc); }
  for (const g of BANK.COOK_GRADES) { push(`cook.grade.${g.key}.badge`, g.badge); push(`cook.grade.${g.key}.comment`, g.comment); }
  for (const ms of [1200, 2500, 3300, 3800, 4100]) {
    const res = BANK.evaluateGrenadeCook(ms);
    push(`cook.share.${res.grade}`, BANK.formatCookShare({ bestErrorSec: 0.05, history: [res] }, res));
  }
  push("cook.share.idle", BANK.formatCookShare(null, null));
  for (const b of BANK.SENS_BANDS) {
    push(`sens.band.${b.key}.label`, b.label);
    push(`sens.band.${b.key}.range`, b.rangeText);
    push(`sens.band.${b.key}.tip`, b.tip);
  }
  for (const p of BANK.SENS_PRESETS) {
    push(`sens.preset.${p.id}.label`, p.label);
    push(`sens.preset.${p.id}.desc`, p.desc);
    const calc = BANK.computePubgSensitivity(p);
    push(`sens.preset.${p.id}.compare`, calc.starterCompareText);
    push(`sens.preset.${p.id}.share`, BANK.formatSensitivityShare(calc));
  }
  for (const s of BANK.SENS_SCOPES) { push(`sens.scope.${s.key}.label`, s.label); }
  return out;
}

function dataTexts() {
  const out = [];
  const push = (where, s) => { if (typeof s === "string" && s) out.push({ where, s }); };
  for (const t of DATA.CONCEPT_TIERS) push(`tier.${t.code}`, t.tagline);
  for (const p of Object.values(DATA.BGTI_PROFILES)) {
    push(`bgti.${p.code}.title`, p.title); push(`bgti.${p.code}.tagline`, p.tagline);
    p.traits.forEach((t, i) => push(`bgti.${p.code}.traits[${i}]`, t));
  }
  for (const q of DATA.DIAGNOSTIC_QUESTIONS) {
    push(`${q.id}.title`, q.title); push(`${q.id}.prompt`, q.prompt);
    q.options.forEach((o) => push(`${q.id}.${o.id}`, o.label));
  }
  for (const k of DATA.KKANBU_SEEDS) { push(`${k.id}.intro`, k.intro); push(`${k.id}.styleTag`, k.styleTag); }
  for (const tag of ["재피킹주의", "서클운영", "연막·투척", "콜·소통", "차량보존", "없음"]) {
    push(`coach.${tag}`, DATA.generateQuickReviewCoachLine({ phase: "P5", tags: [tag], mapLabel: "미라마" }));
  }
  return out;
}

// HTML 안의 한글 문자열 리터럴 + 태그 사이 화면 글자 (자동 생성 뱅크 블록은 bankTexts 가 이미 본다)
function htmlTexts() {
  const out = [];
  const lits = HTML.match(/"(?:[^"\\\n]|\\.)*[가-힣](?:[^"\\\n]|\\.)*"|`[^`]*[가-힣][^`]*`/g) || [];
  lits.forEach((s, i) => out.push({ where: `html.literal[${i}]`, s: s.slice(1, -1) }));
  // 화면 글자만 본다(검사용으로 읽기만 하고 다시 HTML 로 쓰지 않는다) — 태그 경계로 잘라 글자 조각만 남긴다
  const bodyAt = HTML.indexOf("<body");
  const body = HTML.slice(bodyAt, HTML.indexOf("<script", bodyAt));
  body.split(/<[^>]*>/).flatMap((chunk) => chunk.split("\n"))
    .map((s) => s.trim()).filter((s) => /[가-힣]/.test(s))
    .forEach((s, i) => out.push({ where: `html.text[${i}]`, s }));
  return out;
}

const ALL = [...bankTexts(), ...dataTexts(), ...htmlTexts()];

function offenders(list, re) {
  return list.filter(({ s }) => re.test(s)).map(({ where, s }) => `${where}: ${s.slice(0, 80)}`);
}

// ── 1) 배그 오탈자 ───────────────────────────────────────────────────────────
test("오탈자: 위치 마커는 ‘핑’ — ‘핀’은 수류탄 안전핀만 허용", () => {
  const bad = offenders(ALL, /(?<!안전)핀/);
  assert.deepEqual(bad, [], `‘핀’ → ‘핑’으로 고칠 것\n${bad.join("\n")}`);
});

test("오탈자: 상대 지칭 ‘재’ 금지 — ‘쟤’ · ‘적’ · ‘상대’로", () => {
  // ‘재가 · 재는 · 재를 · 재한테 · 재랑 · 재네’처럼 사람을 가리키는 꼴만 잡는다(재피킹 · 재장전 · 현재는 통과)
  const re = /(^|[\s“"‘'(,!?])재(가|는|를|한테|랑|네|도|만)(?=[\s!?,.…”"’)]|$)/;
  const bad = offenders(ALL, re);
  assert.deepEqual(bad, [], `‘재’ → ‘쟤’로 고칠 것\n${bad.join("\n")}`);
  assert.equal(re.test("방금 재가 나 쳤어"), true, "린트 자체 점검");
  assert.equal(re.test("같은 각 재피킹"), false);
});

test("오탈자: 1명 남은 적을 ‘솔로’라 부르지 않는다", () => {
  const bad = offenders(ALL, /솔로/);
  assert.deepEqual(bad, [], `‘솔로’ → ‘한 마리 남은 애’ · ‘뿌락지’로 고칠 것\n${bad.join("\n")}`);
});

// ── 2) AI 번역투 · 금지어 ───────────────────────────────────────────────────
const AI_PHRASES = [
  // 오너가 짚은 AI 문체
  "전술적 우위", "사령탑", "역산·노힐", "확보한다", "한 치 오차", "극대화", "압도적", "뇌지컬", "마에스트로",
  // 앱 전용 기술 용어가 문구로 새는 것
  "정본 콜", "정본 브리핑",
  // CLAUDE.md 문구 규칙 금지어
  "확실하게", "완벽하게", "완벽히", "체계적으로", "특별한", "최고의", "함께 성장", "여러분의",
];
test("AI 번역투 · 금지어 0건", () => {
  const bad = [];
  for (const w of AI_PHRASES) for (const o of offenders(ALL, new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))) bad.push(`[${w}] ${o}`);
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("문구 규칙: ‘!!’ · ‘~~’ 금지", () => {
  const bad = offenders(ALL, /!!|~~/);
  assert.deepEqual(bad, [], bad.join("\n"));
});

// ── 3) 너무 긴 문장 방지 ────────────────────────────────────────────────────
function overLimit(items, max) {
  return items.filter(([, s]) => [...s].length > max).map(([w, s]) => `${w} (${[...s].length}자 > ${max}): ${s}`);
}
test("길이: BG-TI 제목 13자 · 한 줄 소개 32자 · 특징 10자 이하", () => {
  const P = Object.values(DATA.BGTI_PROFILES);
  const bad = [
    ...overLimit(P.map((p) => [`${p.code}.title`, p.title]), 13),
    ...overLimit(P.map((p) => [`${p.code}.tagline`, p.tagline]), 32),
    ...overLimit(P.flatMap((p) => p.traits.map((t) => [`${p.code}.trait`, t])), 10),
  ];
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("길이: 개념티어 한 줄 26자 · 진단 제목 20자 · 질문 60자 · 선택지 36자 이하", () => {
  const bad = [
    ...overLimit(DATA.CONCEPT_TIERS.map((t) => [t.code, t.tagline]), 26),
    ...overLimit(DATA.DIAGNOSTIC_QUESTIONS.map((q) => [`${q.id}.title`, q.title]), 20),
    ...overLimit(DATA.DIAGNOSTIC_QUESTIONS.map((q) => [`${q.id}.prompt`, q.prompt]), 60),
    ...overLimit(DATA.DIAGNOSTIC_QUESTIONS.flatMap((q) => q.options.map((o) => [`${q.id}.${o.id}`, o.label])), 36),
  ];
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("길이: 3초 브리핑 해설 90자 · 복기 코칭 한 줄 70자 이하", () => {
  const coach = ["재피킹주의", "서클운영", "연막·투척", "콜·소통", "차량보존", "없음"]
    .map((t) => [`coach.${t}`, DATA.generateQuickReviewCoachLine({ phase: "P5", tags: [t], mapLabel: "미라마" })]);
  const bad = [
    ...overLimit(BANK.BRIEFING_QUESTIONS.map((q) => [`${q.id}.explain`, q.explain]), 90),
    ...overLimit(coach, 70),
  ];
  assert.deepEqual(bad, [], bad.join("\n"));
});

test("길이: Phase 7 쿠킹 코멘트 40자 · 감도 실전 팁 65자 이하", () => {
  const bad = [
    ...overLimit(BANK.COOK_GRADES.map((g) => [`cook.${g.key}.comment`, g.comment]), 40),
    ...overLimit(BANK.SENS_BANDS.map((b) => [`sens.${b.key}.tip`, b.tip]), 65),
  ];
  assert.deepEqual(bad, [], bad.join("\n"));
});

// ── 4) 서버 정본 ↔ 브라우저 사본 대조 ───────────────────────────────────────
function htmlConst(name, open, close) {
  const start = HTML.indexOf(`const ${name} = ${open}`);
  assert.ok(start > 0, `pubg-app.html 에 ${name} 없음`);
  const from = start + `const ${name} = `.length;
  const end = HTML.indexOf(`\n  ${close};`, from);
  return vm.runInNewContext(`(${HTML.slice(from, end + 3 + close.length)})`);
}

test("대조: BG-TI 16유형 제목 · 소개 · 찰떡 깐부가 서버와 화면에서 같다", () => {
  const client = htmlConst("BGTI_PROFILES", "{", "}");
  assert.deepEqual(Object.keys(client).sort(), Object.keys(DATA.BGTI_PROFILES).sort());
  for (const [code, p] of Object.entries(DATA.BGTI_PROFILES)) {
    assert.deepEqual(
      { title: client[code].title, tagline: client[code].tagline, bestPair: client[code].bestPair },
      { title: p.title, tagline: p.tagline, bestPair: p.bestPair }, code);
  }
  assert.ok(HTML.includes(`CABR · ${DATA.BGTI_PROFILES.CABR.title}</h3>`), "결과 화면 기본값도 같은 제목");
});

test("대조: 개념티어 7단계 문구 · 점수선이 서버와 화면에서 같다", () => {
  const client = htmlConst("CONCEPT_TIERS", "[", "]");
  assert.equal(client.length, DATA.CONCEPT_TIERS.length);
  DATA.CONCEPT_TIERS.forEach((t, i) => {
    assert.equal(client[i].label, t.label);
    assert.equal(client[i].minScore, t.minScore);
    assert.equal(client[i].tagline, t.tagline, t.code);
  });
});

test("대조: 진단 12문항 문구 · 점수 · 성향 글자가 서버와 화면에서 같다", () => {
  const client = htmlConst("DIAG_QUESTIONS", "[", "]");
  assert.equal(client.length, 12);
  DATA.DIAGNOSTIC_QUESTIONS.forEach((q, i) => {
    const c = client[i];
    assert.equal(c.id, q.id);
    assert.equal(c.title, q.title, `${q.id}.title`);
    assert.equal(c.prompt, q.prompt, `${q.id}.prompt`);
    assert.equal(c.options.length, q.options.length);
    q.options.forEach((o, j) => {
      const co = c.options[j];
      assert.equal(co.id, o.id);
      assert.equal(co.label.replace(/ \([A-Z]\)$/, ""), o.label, `${q.id}.${o.id}`);
      if (q.section === "concept") assert.equal(co.pts, o.conceptPoints, `${q.id}.${o.id} 점수`);
      else { assert.equal(co.letter, o.letter); assert.equal(c.w, q.weight); assert.equal(c.axis, q.axis); }
    });
  });
});
