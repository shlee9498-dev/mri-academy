"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 7 단위 시험 (Item #73)
//   · 수류탄 4초 쿠킹 타이머 판정 구간(조기/빠름/골든존/극한/폭발) · 3.30s 오차 · 10판 평균 · 공유 문구
//   · eDPI & 360° cm 계산 정확도(PUBG 공식 지수 곡선) · 4구간 성향 진단 · 배율별 계산 · 스타터 비교
//   · pubg-app-data.cjs ↔ pubg-app-bank.js ↔ pubg-app.html 동기화 · Web Audio 안전성 · 금지필드/오탈자 0건
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const sync = require("./sync-pubg-app-bank.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

test("수류탄 4초 쿠킹 타이머 — 5개 판정 구간 경계값 · 3.30s 오차 · 골든존 · 안전 폴백", () => {
  assert.equal(BANK.COOK_CONFIG.fuseSec, 4.0);
  assert.equal(BANK.COOK_CONFIG.targetSec, 3.3);
  assert.equal(BANK.COOK_CONFIG.blindHideSec, 1.0);
  assert.equal(DATA.evaluateGrenadeCook, BANK.evaluateGrenadeCook, "pubg-app-data.cjs 정본 동기화");

  // 1) 조기 투척 (< 2.00s)
  const early0 = BANK.evaluateGrenadeCook(0);
  assert.equal(early0.grade, "early");
  assert.equal(early0.elapsedSec, 0);
  assert.equal(early0.boom, false);
  assert.equal(early0.comment, "너무 일찍 던짐! 적이 피하고 역투척 각");

  const earlyEdge = BANK.evaluateGrenadeCook(1990);
  assert.equal(earlyEdge.grade, "early");
  assert.equal(earlyEdge.elapsedSec, 1.99);
  assert.equal(earlyEdge.errorSec, 1.31);

  // 2) 조금 빠름 (2.00s ~ 2.99s) · 시각 골든존(2.80~3.60s) 플래그 확인
  const shortLow = BANK.evaluateGrenadeCook(2000);
  assert.equal(shortLow.grade, "short");
  assert.equal(shortLow.inVisualGolden, false);

  const shortHigh = BANK.evaluateGrenadeCook(2900);
  assert.equal(shortHigh.grade, "short");
  assert.equal(shortHigh.inVisualGolden, true);
  assert.equal(shortHigh.deltaText, "-0.40s");

  // 3) 공중폭발 골든존 (3.00s ~ 3.65s)
  const goldLow = BANK.evaluateGrenadeCook(3000);
  assert.equal(goldLow.grade, "golden");
  assert.equal(goldLow.isGolden, true);
  assert.equal(goldLow.comment, "공중폭발 각! 엄폐물 뒤 적 반응도 못 함");

  const goldTarget = BANK.evaluateGrenadeCook(3300);
  assert.equal(goldTarget.grade, "golden");
  assert.equal(goldTarget.errorSec, 0);
  assert.equal(goldTarget.deltaText, "+0.00s");
  assert.equal(goldTarget.errorText, "±0.00s");

  const goldHigh = BANK.evaluateGrenadeCook(3650);
  assert.equal(goldHigh.grade, "golden");
  assert.equal(goldHigh.isGolden, true);

  // 4) 극한 쿠킹 (3.66s ~ 3.99s) — 3999ms 도 4.00s 폭발 전까지 극한으로 고정
  const extLow = BANK.evaluateGrenadeCook(3660);
  assert.equal(extLow.grade, "extreme");
  assert.equal(extLow.boom, false);
  assert.equal(extLow.comment, "간발의 차 극한 쿠킹! 손에 땀남");

  const extEdge = BANK.evaluateGrenadeCook(3999);
  assert.equal(extEdge.grade, "extreme");
  assert.equal(extEdge.elapsedSec, 3.99);
  assert.equal(extEdge.boom, false);

  // 5) 4.00s 이상 손에서 폭발
  const boom4 = BANK.evaluateGrenadeCook(4000);
  assert.equal(boom4.grade, "boom");
  assert.equal(boom4.elapsedSec, 4.0);
  assert.equal(boom4.boom, true);
  assert.equal(boom4.comment, "내 손에서 터짐… 팀원 살려줘");

  const boomOver = BANK.evaluateGrenadeCook(5800);
  assert.equal(boomOver.grade, "boom");
  assert.equal(boomOver.elapsedSec, 4.0);

  // 이상 입력 안전 폴백 & 금지필드 가드
  const badIn = BANK.evaluateGrenadeCook(-300);
  assert.equal(badIn.elapsedSec, 0);
  assert.equal(BANK.evaluateGrenadeCook(NaN).elapsedSec, 0);
  DATA.assertNoForbiddenKeys(goldTarget);
});

test("수류탄 쿠킹 통계 — 최고 오차(폭발 제외) · 최근 10판 평균 · 한 줄 공유 포맷", () => {
  let stats = BANK.normalizeCookStats(null);
  assert.equal(stats.bestErrorSec, null);
  assert.equal(stats.avgErrorSec, null);
  assert.equal(stats.totalThrows, 0);

  // 첫 판이 손에서 폭발이면 bestErrorSec 은 여전히 null
  const boomRes = BANK.evaluateGrenadeCook(4200);
  stats = BANK.recordCookAttempt(stats, boomRes, "blind");
  assert.equal(stats.bestErrorSec, null);
  assert.equal(stats.totalThrows, 1);
  assert.equal(stats.goldenCount, 0);

  // 12판 누적해 10판 슬라이딩 윈도우 & 최고 오차 확인
  const throwsMs = [1500, 2800, 3250, 3320, 3400, 3100, 3500, 3310, 3290, 3700, 3350];
  let last = boomRes;
  for (const ms of throwsMs) {
    last = BANK.evaluateGrenadeCook(ms);
    stats = BANK.recordCookAttempt(stats, last, "blind");
  }
  assert.equal(stats.totalThrows, 12);
  assert.equal(stats.history.length, 10, "최근 10판만 유지");
  assert.equal(stats.bestErrorSec, 0.01, "3.31s / 3.29s 의 오차 ±0.01s");
  assert.ok(stats.goldenCount >= 7);
  const expectedAvg = Math.round((stats.history.reduce((s, h) => s + h.errorSec, 0) / 10) * 100) / 100;
  assert.equal(stats.avgErrorSec, expectedAvg);

  const share = BANK.formatCookShare(stats, last);
  assert.ok(share.includes("MRI 배그 수류탄 4초 쿠킹"));
  assert.ok(share.includes("3.35s"));
  assert.ok(share.includes("최고 ±0.01s"));
  assert.ok(share.includes("10판 평균"));
  assert.ok(share.includes("https://mriacademy.gg/pubg-app#cook"));

  const boomShare = BANK.formatCookShare(stats, boomRes);
  assert.ok(boomShare.includes("4.00s (손에서 폭발)"));
  DATA.assertNoForbiddenKeys(stats);
});

test("eDPI · 스코프 감도 계산기 — PUBG 지수 곡선 정확도 · 360° cm 물리 일관성 · 배율별 계산", () => {
  // PUBG 공식 LastConvertedMouseSensitivity = 0.002 * 10^(S/50)
  assert.ok(Math.abs(BANK.pubgConvertedSensitivity(50) - 0.02) < 1e-9);
  assert.ok(Math.abs(BANK.pubgConvertedSensitivity(100) - 0.2) < 1e-9);
  assert.ok(Math.abs(BANK.pubgConvertedSensitivity(35) - 0.01002374) < 1e-6);

  // 이무리 스타터 기본값: DPI 800 · 일반 35 · 수직 1.2
  const starter = BANK.computePubgSensitivity({ dpi: 800, general: 35, vertical: 1.2 });
  assert.equal(starter.edpi, 401);
  assert.equal(starter.verticalEdpi, 481);
  assert.ok(Math.abs(starter.cm360 - 36.3) <= 0.1, `cm360=${starter.cm360}`);
  assert.equal(starter.band.key, "pro_low");
  assert.equal(starter.band.label, "프로 표준 저감도");
  assert.ok(starter.starterCompareText.includes("거의 같은 속도"));

  // 물리 등가 검증: 400 DPI · 일반 50 ≈ 800 DPI · 일반 35 ≈ 1600 DPI · 일반 20
  const pro400 = BANK.computePubgSensitivity({ dpi: 400, general: 50, vertical: 1.0 });
  const dpi1600 = BANK.computePubgSensitivity({ dpi: 1600, general: 20, vertical: 1.0 });
  assert.equal(pro400.edpi, 400);
  assert.ok(Math.abs(pro400.cm360 - 36.4) <= 0.1, `pro400 cm360=${pro400.cm360}`);
  assert.ok(Math.abs(dpi1600.edpi - 402) <= 1);
  assert.ok(Math.abs(dpi1600.cm360 - 36.2) <= 0.1);
  assert.ok(Math.abs(pro400.cm360 - starter.cm360) <= 0.2, "실제 360° 회전 거리 일치");

  // 배율(ADS, 2x, 3x, 4x, 6x, 8x) 6종 계산 및 줌 배율 증가 시 360° 거리 단조 증가
  assert.deepEqual(starter.scopes.map((s) => s.key), ["ads", "x2", "x3", "x4", "x6", "x8"]);
  for (let i = 1; i < starter.scopes.length; i++) {
    assert.ok(
      starter.scopes[i].cm360 > starter.scopes[i - 1].cm360,
      `${starter.scopes[i].shortLabel}(${starter.scopes[i].cm360}) > ${starter.scopes[i - 1].shortLabel}(${starter.scopes[i - 1].cm360})`
    );
  }

  // 범위 밖 입력 안전 클램프 & 금지필드 가드
  const clamped = BANK.computePubgSensitivity({ dpi: 99999, general: -5, vertical: 9, ads: 200 });
  assert.equal(clamped.input.dpi, 6400);
  assert.equal(clamped.input.general, 1);
  assert.equal(clamped.input.vertical, 2.0);
  assert.equal(clamped.input.ads, 100);
  DATA.assertNoForbiddenKeys(starter);
});

test("감도 4구간 성향 진단 · 스타터 프리셋 · 한 줄 복사 포맷", () => {
  assert.equal(BANK.classifySensitivityBand(220).key, "ultra_low");
  assert.equal(BANK.classifySensitivityBand(279).key, "ultra_low");
  assert.equal(BANK.classifySensitivityBand(280).key, "pro_low");
  assert.equal(BANK.classifySensitivityBand(480).key, "pro_low");
  assert.equal(BANK.classifySensitivityBand(481).key, "balanced");
  assert.equal(BANK.classifySensitivityBand(760).key, "balanced");
  assert.equal(BANK.classifySensitivityBand(761).key, "high");
  assert.equal(BANK.classifySensitivityBand(1200).key, "high");

  assert.equal(BANK.SENS_BANDS.length, 4);
  assert.deepEqual(BANK.SENS_DPI_PRESETS, [400, 800, 1600]);
  assert.ok(BANK.SENS_PRESETS.length >= 4);

  const highCalc = BANK.computePubgSensitivity({ dpi: 800, general: 50, vertical: 1.2, ads: 48, x2: 45, x3: 42, x4: 40, x6: 38, x8: 36 });
  assert.equal(highCalc.edpi, 800);
  assert.equal(highCalc.band.key, "high");
  assert.ok(highCalc.starterCompareText.includes("빠름"));

  const share = BANK.formatSensitivityShare(highCalc);
  assert.ok(share.includes("DPI 800"));
  assert.ok(share.includes("일반 50"));
  assert.ok(share.includes("수직 1.20"));
  assert.ok(share.includes("ADS 48"));
  assert.ok(share.includes("2x 45 · 3x 42 · 4x 40 · 6x 38 · 8x 36"));
  assert.ok(share.includes("eDPI 800"));
  assert.ok(share.includes("고감도"));
  assert.ok(share.includes("https://mriacademy.gg/pubg-app#sens"));
});

test("pubg-app.html Phase 7 감사 — 미니툴 2종 DOM · Web Audio SFX · 로컬 키 · 정본 동기화", () => {
  for (const id of [
    "minitool-launch-bar", "jump-cook-btn", "jump-sens-btn", "minitools-card", "minitools-seg",
    "tool-tab-cook", "tool-tab-sens", "tool-panel-cook", "tool-panel-sens",
    "cook-mode-blind", "cook-mode-visual", "cook-stage", "cook-time", "cook-gauge-fill",
    "cook-action-btn", "cook-result-box", "cook-best-val", "cook-avg-val", "cook-copy-btn",
    "sens-presets-row", "sens-edpi-val", "sens-cm360-val", "sens-band-bar", "sens-band-tip",
    "sens-dpi-chips", "sens-dpi", "sens-general", "sens-vertical",
    "sens-ads", "sens-x2", "sens-x3", "sens-x4", "sens-x6", "sens-x8",
    "sens-scope-table", "sens-copy-btn",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `요소 누락: #${id}`);
  }

  // 기본 모드(눈감고 실전) 활성화 + 안전핀 표기 준수 + 외부 URL 오디오 0 (Phase 9 사운드 퀴즈는 1st-party 로컬 MP3 전용)
  assert.match(HTML, /class="chip-mini on"[^>]*id="cook-mode-blind"/, "눈감고 실전 기본 활성화");
  assert.ok(HTML.includes('kind === "pin"') && HTML.includes('kind === "throw"') && HTML.includes('kind === "boom"'), "쿠킹 3종 Web Audio SFX");
  assert.ok(!/https?:\/\/[^\s"'<>]+\.(?:mp3|wav|ogg)/i.test(HTML), "외부 URL 오디오 파일 0개");
  assert.ok(!/\.(?:wav|ogg)\b/i.test(HTML), "비허용 오디오 확장자 0개");
  assert.ok(HTML.includes('cook: "mri_pubg_app_cook_v1"'), "쿠킹 기록 초기화 대상 키");
  assert.ok(HTML.includes('sens: "mri_pubg_app_sens_v1"'), "감도 설정 초기화 대상 키");
  assert.ok(HTML.includes("applySensState(sensState, true, true);"), "초기 렌더 시 localStorage 미기록(데이터 삭제 후 잔여 키 0건)");
  assert.ok(HTML.includes("#top-tier-badge { display: none; }"), "430px 모바일 셸 상단바 제목 잘림 방지");
  assert.ok(HTML.includes('initialHash === "tools" || initialHash === "cook" || initialHash === "sens"'), "해시 진입 지원");

  // 정본 3종 인라인 동기화 100% 일치
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 동기화`);
  }
});
