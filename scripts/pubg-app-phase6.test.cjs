"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 6 단위 시험 (Item #73)
//   · 스쿼드(4인) 중심 깐부 매칭 기본 모드 · 빈 포지션 4종(메인오더·돌격·포탑·서폿)
//   · BG-TI 16×16 궁합도(%) + 한 줄 케미 엔진 · 디코방/스쿼드 구인 한 줄 복사
//   · 「오늘의 배그 3문제」 KST 시드 결정성 · todayDone 정규화 · Wordle 이모지 공유 포맷
//   · 3초 카운트다운 실시간 게이지 상태 · 연속 정답 콤보 배지 · Web Audio 안전성 & HTML 동기화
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

test("스쿼드 기본 모드 · 빈 포지션 4종 정본 & 깐부 시드 필터링", () => {
  assert.equal(BANK.DEFAULT_KKANBU_PARTY_MODE, "squad");
  assert.deepEqual(BANK.SQUAD_MODES.map((m) => m.key), ["squad", "duo", "all"]);
  assert.deepEqual(BANK.SQUAD_ROLES.map((r) => r.label), ["메인오더", "돌격", "포탑", "서폿"]);
  assert.equal(BANK.normalizePartyMode("DUO"), "duo");
  assert.equal(BANK.normalizePartyMode("unknown"), "squad");
  assert.deepEqual(BANK.normalizeSquadRoles(["igl", "ENTRY", "bad", "igl", "support"]), ["igl", "entry", "support"]);

  // 기본 필터 미지정 시 전체 반환(하위 호환), squad 지정 시 스쿼드만, duo 지정 시 듀오만
  const all = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, { myBgti: "CSBR" });
  const squads = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, { myBgti: "CSBR", partyMode: "squad" });
  const duos = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, { myBgti: "CSBR", partyMode: "duo" });
  assert.equal(all.length, DATA.KKANBU_SEEDS.length);
  assert.ok(squads.length >= 4, `스쿼드 시드 ${squads.length}건`);
  assert.ok(duos.length >= 2, `듀오 시드 ${duos.length}건`);
  assert.equal(squads.length + duos.length, all.length);
  assert.ok(squads.every((k) => k.partyMode === "squad"));
  assert.ok(duos.every((k) => k.partyMode === "duo"));

  // 빈 포지션 필터(돌격)
  const needEntry = DATA.filterKkanbuList(DATA.KKANBU_SEEDS, { myBgti: "CSBR", partyMode: "squad", needRole: "entry" });
  assert.ok(needEntry.length >= 2);
  assert.ok(needEntry.every((k) => k.needRoles.includes("entry")));
});

test("BG-TI 16×16 궁합도(%) + 한 줄 케미 설명 엔진 — 256조합 완주 · 대칭성 · 탈-AI/오탈자 0건", () => {
  const codes = Object.keys(DATA.BGTI_PROFILES);
  assert.equal(codes.length, 16);

  const csbrFair = DATA.describeBgtiChemistry("CSBR", "FAIR");
  assert.equal(csbrFair.pct, 97);
  assert.equal(csbrFair.tier, "찰떡");
  assert.equal(csbrFair.pairLabel, "CSBR × FAIR");
  assert.equal(csbrFair.line, "뒤에서 오더 불러주면 앞에서 바로 뚫어줌");
  assert.ok(csbrFair.summary.includes("CSBR × FAIR · 97% 찰떡!"));

  const fairCsbr = DATA.describeBgtiChemistry("FAIR", "CSBR");
  assert.equal(fairCsbr.line, csbrFair.line, "양방향 케미 문구 일관성");

  const forbidden = /(?<!안전)핀|솔로|!!|~~|전술적 우위|사령탑|뇌지컬|극대화|압도적|완벽하게/;
  for (const a of codes) {
    for (const b of codes) {
      const chem = DATA.describeBgtiChemistry(a, b);
      assert.ok(chem.pct >= 74 && chem.pct <= 97, `${a}×${b} pct=${chem.pct}`);
      assert.ok(chem.line.length >= 10 && chem.line.length <= 45, `${a}×${b} line=${chem.line}`);
      assert.ok(chem.summary.includes(`${a} × ${b}`), `${a}×${b} summary`);
      assert.equal(forbidden.test(chem.summary), false, `금지어 발견: ${chem.summary}`);
    }
  }

  // 이상 입력 안전 폴백
  const fallback = DATA.describeBgtiChemistry("XXXX", null);
  assert.equal(fallback.myCode, "CABR");
  assert.equal(fallback.partnerCode, "FSIR");
  assert.equal(fallback.pct, 97);
});

test("스쿼드 구인 한 줄 복사 문구 — 포지션 · BG-TI 궁합 · 링크 포함 · 인게임 ID 미노출", () => {
  const seed = DATA.KKANBU_SEEDS.find((k) => k.id === "kk-01");
  const copy = BANK.buildSquadRecruitCopy(seed, { myBgti: "CABR", compatPct: 97 });
  assert.ok(copy.includes("스쿼드(4인)"));
  assert.ok(copy.includes("메인오더·돌격"));
  assert.ok(copy.includes("CABR×FSIR"));
  assert.ok(copy.includes("97%"));
  assert.ok(copy.includes("https://mriacademy.gg/pubg-app#kkanbu"));
  assert.equal(copy.includes(seed.revealedIgnMask), false, "수락 전 인게임 ID 노출 금지");
});

test("오늘의 배그 3문제 — KST 자정 경계 · 시드 결정성 · 30일 다양성 · 중복 없음", () => {
  // KST = UTC+9: 2026-12-03T14:59:59Z → 2026-12-03, 15:00:00Z → 2026-12-04
  assert.equal(BANK.kstDateKey(Date.parse("2026-12-03T14:59:59Z")), "2026-12-03");
  assert.equal(BANK.kstDateKey(Date.parse("2026-12-03T15:00:00Z")), "2026-12-04");
  assert.equal(BANK.kstDateKey("2026-12-04"), "2026-12-04");

  const d1a = BANK.pickDailyThreeQuestions(BANK.BRIEFING_QUESTIONS, "2026-12-04");
  const d1b = BANK.pickDailyThreeQuestions(BANK.BRIEFING_QUESTIONS, "2026-12-04");
  assert.equal(d1a.length, 3);
  assert.deepEqual(d1a.map((q) => q.id), d1b.map((q) => q.id), "같은 KST 날짜는 항상 같은 3문제");
  assert.equal(new Set(d1a.map((q) => q.id)).size, 3, "3문제 중복 없음");

  // 30일 연속 다른 세트 출제 확인
  const seenSets = new Set();
  let prevSig = "";
  for (let day = 1; day <= 30; day++) {
    const key = `2026-12-${String(day).padStart(2, "0")}`;
    const picked = BANK.pickDailyThreeQuestions(BANK.BRIEFING_QUESTIONS, key);
    assert.equal(picked.length, 3);
    assert.equal(new Set(picked.map((q) => q.id)).size, 3);
    const sig = picked.map((q) => q.id).join(",");
    assert.notEqual(sig, prevSig, `${key} 전날과 완전히 같은 세트 금지`);
    prevSig = sig;
    seenSets.add(sig);
  }
  assert.ok(seenSets.size >= 28, `30일 중 고유 세트 ${seenSets.size}개`);
});

test("오늘의 배그 3문제 — todayDone 정규화(자정 리셋) & Wordle 이모지 공유 포맷", () => {
  const saved = {
    dateKey: "2026-12-04",
    todayDone: true,
    results: [true, true, false],
    completedAt: Date.parse("2026-12-04T02:00:00+09:00"),
    history: { "2026-12-03": 3, "2026-12-04": 2, "bad-key": 9 },
  };
  const sameDay = BANK.normalizeDailyThreeState(saved, "2026-12-04");
  assert.equal(sameDay.todayDone, true);
  assert.equal(sameDay.score, 2);
  assert.deepEqual(sameDay.results, [true, true, false]);
  assert.deepEqual(sameDay.history, { "2026-12-03": 3, "2026-12-04": 2 });

  // 다음 날(KST)로 넘어가면 todayDone 자동 초기화 + 과거 history 유지
  const nextDay = BANK.normalizeDailyThreeState(saved, "2026-12-05");
  assert.equal(nextDay.todayDone, false);
  assert.equal(nextDay.score, 0);
  assert.deepEqual(nextDay.results, []);
  assert.equal(nextDay.history["2026-12-04"], 2);

  // Wordle 이모지 결과 한 줄 공유 포맷 검증
  const share = BANK.formatDailyThreeShare({
    dateKey: "2026-12-04",
    results: [true, true, false],
    bgtiCode: "CSBR",
  });
  assert.equal(
    share,
    "MRI 배그코치 12/04 오늘의 3문제 🟩🟩🟥 (2/3) · 내 유형 CSBR 👉 https://mriacademy.gg/pubg-app"
  );

  const shareNoBgti = BANK.formatDailyThreeShare({
    dateKey: "2026-12-04",
    results: [true, true, true],
    bgtiCode: "",
  });
  assert.equal(
    shareNoBgti,
    "MRI 배그코치 12/04 오늘의 3문제 🟩🟩🟩 (3/3) 👉 https://mriacademy.gg/pubg-app"
  );
});

test("3초 카운트다운 실시간 게이지 & 연속 정답 콤보 배지 상태 계산", () => {
  const s3 = BANK.computeCountdownState(3000, 3000);
  assert.equal(s3.phase, "safe");
  assert.equal(s3.ratio, 1);
  assert.equal(s3.secondsText, "3.0s");
  assert.equal(s3.urgent, false);

  const sWarn = BANK.computeCountdownState(1500, 3000);
  assert.equal(sWarn.phase, "warn");
  assert.equal(sWarn.secondsText, "1.5s");
  assert.equal(sWarn.urgent, false);

  const sDanger = BANK.computeCountdownState(900, 3000);
  assert.equal(sDanger.phase, "danger");
  assert.equal(sDanger.secondsText, "0.9s");
  assert.equal(sDanger.urgent, true);

  const sExp = BANK.computeCountdownState(-50, 3000);
  assert.equal(sExp.phase, "expired");
  assert.equal(sExp.ratio, 0);
  assert.equal(sExp.secondsText, "0.0s");
  assert.equal(sExp.urgent, true);

  assert.equal(BANK.comboBadgeMeta(0).active, false);
  assert.equal(BANK.comboBadgeMeta(1).active, false);
  assert.deepEqual(BANK.comboBadgeMeta(2), { active: true, count: 2, label: "🔥 2연속!", tier: "warm" });
  assert.deepEqual(BANK.comboBadgeMeta(3), { active: true, count: 3, label: "🔥 3연속!", tier: "hot" });
  assert.deepEqual(BANK.comboBadgeMeta(5), { active: true, count: 5, label: "🔥 5연속 콤보!", tier: "blaze" });
});

test("pubg-app.html Phase 6 감사 — 스쿼드 기본 · 데일리 3문제 · Web Audio 제스처 안전 · 정본 동기화", () => {
  // 1) 필수 DOM 요소 존재
  for (const id of [
    "daily3-card", "daily3-tiles", "daily3-start-btn", "daily3-copy-btn", "mode-daily3-btn",
    "quiz-combo-badge", "sfx-toggle-btn", "top-sfx-btn", "timer-track-wrap",
    "party-mode-row", "role-filter-row", "my-role-row",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `요소 누락: #${id}`);
  }

  // 2) 스쿼드(4인) 기본 선택 확인
  assert.match(HTML, /class="seg-btn on"[^>]*data-party="squad"/, "스쿼드 (4인) 탭 기본 활성화");
  assert.ok(HTML.includes("let kFilterPartyMode = BANK.DEFAULT_KKANBU_PARTY_MODE;"));
  assert.ok(HTML.includes("data-copy-recruit-id"));

  // 3) UI 효과음은 순수 Web Audio API · 외부 오디오 URL 0건 (Phase 9 사운드 퀴즈는 1st-party /assets/pubg-app/sound/sq_01..06.mp3 전용)
  assert.ok(!/https?:\/\/[^\s"'<>]+\.(?:mp3|wav|ogg)/i.test(HTML), "외부 URL 오디오 파일 미사용");
  assert.ok(!/\.(?:wav|ogg)\b/i.test(HTML), "비허용 오디오 확장자 미사용");
  const mp3Paths = HTML.match(/\/[^\s"'<>]+\.mp3/gi) || [];
  assert.ok(mp3Paths.every((p) => /^\/assets\/pubg-app\/sound\/sq_0[1-6]\.mp3$/.test(p)), `1st-party 사운드 퀴즈 MP3만 허용: ${mp3Paths.join(",")}`);
  assert.ok(HTML.includes("window.AudioContext || window.webkitAudioContext"));
  assert.ok(HTML.includes("function ensureAudioCtx()"));
  assert.ok(HTML.includes('daily3: "mri_pubg_app_daily3_v1"'), "데이터 초기화 대상 키 접두사");
  assert.ok(HTML.includes('sfx: "mri_pubg_app_sfx_v1"'), "데이터 초기화 대상 키 접두사");

  // 4) 인라인 사본 3종 정본 일치
  for (const t of sync.TARGETS) {
    assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), `${t.file} 동기화`);
  }

  // 5) KKANBU_LIST ↔ KKANBU_SEEDS 핵심 필드 동기화
  for (const seed of DATA.KKANBU_SEEDS) {
    assert.ok(HTML.includes(`id: "${seed.id}"`), `${seed.id} 존재`);
    assert.ok(HTML.includes(`partyMode: "${seed.partyMode}"`), `${seed.id} partyMode 동기화`);
  }
});
