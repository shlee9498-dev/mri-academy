"use strict";
// 2027-01-03 무할인 전환율 개선(scan → apply 개인화 연동 · index 모바일 첫 화면 CTA · apply 마찰 축소) 타깃 테스트
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const HOUR_PASS = require("../hour-pass.js");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const INDEX = read("index.html");
const SCAN = read("scan.html");
const APPLY = read("apply.html");

function loadScanCore() {
  const start = SCAN.indexOf("<script>\n(function () {");
  const end = SCAN.indexOf("</script>", start);
  assert.ok(start > 0 && end > start, "scan.html 인라인 스크립트");
  const code = SCAN.slice(start + "<script>\n".length, end);
  const sandbox = { window: {}, encodeURIComponent, Number, String, Boolean, Array, Object, Math, HOUR_PASS };
  vm.runInNewContext(code, sandbox);
  return sandbox.window.MriScanCore;
}

function loadApplyIntake() {
  const src = APPLY.slice(APPLY.indexOf("// @apply-intake start"), APPLY.indexOf("// @apply-intake end"));
  const box = { module: { exports: {} } };
  vm.runInNewContext(src, box);
  return box.module.exports;
}

test("scan.html: 결과 상단(캔버스 위)에 맞춤 CTA + 20,000원 레벨테스트 바로가기가 있고 닉네임·약점이 이어진다", () => {
  const reportNextIdx = SCAN.indexOf('id="reportNextBox"');
  const shareCanvasIdx = SCAN.indexOf('id="shareCanvas"');
  assert.ok(reportNextIdx > 0 && shareCanvasIdx > reportNextIdx, "맞춤 CTA가 대형 캔버스보다 위에 있다");
  assert.ok(SCAN.includes('id="btnQuickApply"') && SCAN.includes('id="btnQuickLevelTest"'));

  const core = loadScanCore();
  assert.equal(
    core.buildApplyUrl("overpush", ""),
    "https://mriacademy.gg/apply.html?utm_source=mri_scan&utm_medium=diagnosis&utm_content=overpush"
  );
  assert.equal(
    core.buildApplyUrl("zone_trap", "MuriPlayer"),
    "https://mriacademy.gg/apply.html?utm_source=mri_scan&utm_medium=diagnosis&utm_content=zone_trap&nick=MuriPlayer#hourPass"
  );
  assert.equal(
    core.buildApplyUrl("zone_trap", "MuriPlayer", { levelTestOnly: true }),
    "https://mriacademy.gg/apply.html?utm_source=mri_scan&utm_medium=diagnosis_lt&utm_content=zone_trap&nick=MuriPlayer"
  );
  assert.equal(
    core.buildApplyUrl("invalid_slug", "  abc  "),
    "https://mriacademy.gg/apply.html?utm_source=mri_scan&utm_medium=diagnosis&utm_content=overpush&nick=abc"
  );
});

test("index.html: 모바일 첫 화면(카드 위)에 레벨테스트 신청 + 30초 자가진단 CTA가 보이고 1:1/할인/회비무료 표현이 없다", () => {
  const threeSec = INDEX.slice(INDEX.indexOf('id="three"'), INDEX.indexOf("</section>", INDEX.indexOf('id="three"')));
  const ctaIdx = threeSec.indexOf('class="first-cta"');
  const doorsIdx = threeSec.indexOf('<ul class="doors">');
  assert.ok(ctaIdx > 0 && doorsIdx > ctaIdx, "모바일 첫 화면 CTA가 카드 목록보다 위에 있다");
  assert.ok(threeSec.includes('href="apply.html?utm_source=site&amp;utm_medium=first_quick">레벨테스트 신청 <small>20,000원</small></a>'));
  assert.ok(threeSec.includes('href="scan.html">30초 약점 자가진단</a>'));
  assert.ok(INDEX.includes('<a href="scan.html">30초 자가진단</a>'), "상단 메뉴에도 자가진단 진입점");
  assert.ok(INDEX.includes("가입비 없음"), "회비무료 대신 가입비 없음 유지");
  assert.doesNotMatch(threeSec, /할인|1:1|회비\s*무료|레벨 테스트 신청/);
});

test("apply.html: scan.html 유입 프리필(4유형 · diagnosis_lt · 닉네임 정제) + 첫 날짜 자동 선택 + 누락 칸 포커스 + 입금 정보 원탭 복사", () => {
  const AI = loadApplyIntake();
  assert.equal(AI.scanPrefill(new URLSearchParams("utm_source=site&utm_content=overpush")), null);
  assert.equal(AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_content=unknown")), null);

  const op = AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_medium=diagnosis&utm_content=overpush&nick=Test<1>"));
  assert.equal(op.code, "MRI-01");
  assert.equal(op.applyType, "주말 자유반");
  assert.deepEqual([...op.focus], ["교전", "포지션"]);
  assert.equal(op.nick, "Test1");
  assert.equal(op.memo, "[MRI자가진단:MRI-01 교전 타이밍 과속형]");

  const opLt = AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_medium=diagnosis_lt&utm_content=overpush"));
  assert.equal(opLt.applyType, "레벨 테스트", "레벨테스트 바로가기 유입은 레벨 테스트 유지");

  const zt = AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_medium=diagnosis&utm_content=zone_trap"));
  assert.equal(zt.code, "MRI-02");
  assert.equal(zt.applyType, "레벨 테스트");
  assert.deepEqual([...zt.focus], ["운영 판단", "포지션"]);

  const ad = AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_medium=diagnosis&utm_content=aim_duel"));
  assert.equal(ad.code, "MRI-03");
  assert.deepEqual([...ad.focus], ["샷 피지컬", "교전"]);

  const ib = AI.scanPrefill(new URLSearchParams("utm_source=mri_scan&utm_medium=diagnosis&utm_content=info_blind"));
  assert.equal(ib.code, "MRI-04");
  assert.deepEqual([...ib.focus], ["오더/브리핑", "운영 판단"]);

  assert.ok(APPLY.includes('id="scanDiagBox" hidden'), "자가진단 연동 배지 기본 숨김");
  assert.ok(APPLY.includes("firstAvailRadio"), "첫 가능 날짜 자동 선택");
  assert.ok(APPLY.includes("focusField("), "누락 필수 칸 포커스/스크롤");
  assert.ok(APPLY.includes('id="copyDepAll"'), "입금 정보 원탭 복사 버튼");
});
