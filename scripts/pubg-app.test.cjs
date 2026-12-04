"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  ForbiddenFieldError,
  isForbiddenKey,
  assertNoForbiddenKeys,
  guarded,
  BRIEFING_SEED_QUESTIONS,
  gradeBriefingAnswer,
  updateStreak,
  CONCEPT_TIERS,
  BGTI_PROFILES,
  DIAGNOSTIC_QUESTIONS,
  conceptTierForScore,
  evaluateConceptAndBgti,
  KKANBU_SEEDS,
  computeBgtiCompatibility,
  filterKkanbuList,
  generateQuickReviewCoachLine,
  EBOOK_CHAPTERS,
  PLAN_POLICY,
} = require("../pubg-app-data.cjs");

const {
  PACKAGE_NAME: TWA_PACKAGE_NAME,
  normalizeFingerprint,
  buildAssetLinks,
  syncAssetLinks,
} = require("../mobile/pubg-app-twa/sync-assetlinks.cjs");

const {
  DEFAULT_MRI_GUILD_ID,
  parseCliArgs,
  stripMentionsAndPii,
  detectMapName,
  extractCalloutTags,
  normalizeAttachments,
  normalizeMapMessage,
  mergeMapSeedRecords,
  matchesMapInfoChannel,
  runCli,
} = require("./backfill-map-info.cjs");

const ROOT = path.join(__dirname, "..");

test("portal/guard.ts 금지 필드 가드 — 신원·정산 어간 차단 및 안전한 DTO 통과", () => {
  assert.equal(isForbiddenKey("discordId"), true);
  assert.equal(isForbiddenKey("student_id"), true);
  assert.equal(isForbiddenKey("phone"), true);
  assert.equal(isForbiddenKey("realName"), true);
  assert.equal(isForbiddenKey("paymentAmount"), true);
  assert.equal(isForbiddenKey("memoText"), true);
  assert.equal(isForbiddenKey("feedback"), false);
  assert.equal(isForbiddenKey("handle"), false);
  assert.equal(isForbiddenKey("voiceRoomLabel"), false);

  assert.throws(
    () => assertNoForbiddenKeys({ ok: true, profile: { discord_id: "12345" } }),
    ForbiddenFieldError
  );
  assert.throws(
    () => assertNoForbiddenKeys({ items: [{ real_name: "홍길동" }] }),
    ForbiddenFieldError
  );
  const safe = guarded({ ok: true, handle: "익명 #포탑장인", bgtiCode: "FSIR" });
  assert.equal(safe.bgtiCode, "FSIR");
});

test("3초 브리핑 퀴즈 시드 — 32문항 이상(34문항), 민기님 핵심 원칙 포함, 채점·타임아웃·스트릭 정확성", () => {
  assert.ok(BRIEFING_SEED_QUESTIONS.length >= 12, `기대 >=12, 실제 ${BRIEFING_SEED_QUESTIONS.length}`);
  assert.equal(BRIEFING_SEED_QUESTIONS.length, 34);

  const ids = new Set(BRIEFING_SEED_QUESTIONS.map((q) => q.id));
  assert.equal(ids.size, BRIEFING_SEED_QUESTIONS.length);

  // 차량 범퍼, 능선, 2층 창문, 연막 타이밍 필수 포함 확인
  const joined = BRIEFING_SEED_QUESTIONS.map((q) => `${q.prompt} ${q.choices.join(" ")}`).join("\n");
  for (const kw of ["앞범퍼", "뒷범퍼", "능선", "2층", "창문", "연막"]) {
    assert.ok(joined.includes(kw), `핵심 브리핑 원칙 누락: ${kw}`);
  }

  for (const q of BRIEFING_SEED_QUESTIONS) {
    assert.equal(q.choices.length, 4, `${q.id} 선지 4개`);
    assert.ok(q.correctIndex >= 0 && q.correctIndex <= 3, `${q.id} 정답 인덱스 범위`);
    assert.equal(q.formulaPills.length, 3, `${q.id} 3초 공식 필 3개`);
  }

  // 정답 채점
  const hit = gradeBriefingAnswer("bq-01", 1, 1850, 3000, true);
  assert.equal(hit.ok, true);
  assert.equal(hit.isCorrect, true);
  assert.equal(hit.timedOut, false);

  // 오답 채점
  const miss = gradeBriefingAnswer("bq-01", 0, 1200, 3000, true);
  assert.equal(miss.isCorrect, false);
  assert.equal(miss.timedOut, false);

  // 3초 타임아웃 강제 오답
  const late = gradeBriefingAnswer("bq-01", 1, 3400, 3000, true);
  assert.equal(late.isCorrect, false);
  assert.equal(late.timedOut, true);

  // 없는 문항
  assert.equal(gradeBriefingAnswer("bq-999", 0).ok, false);

  // 스트릭 누적 · 초기화
  let st = updateStreak({}, true);
  st = updateStreak(st, true);
  assert.equal(st.current, 2);
  assert.equal(st.best, 2);
  st = updateStreak(st, false);
  assert.equal(st.current, 0);
  assert.equal(st.best, 2);
  assert.equal(st.totalSolved, 3);
  assert.equal(st.accuracyPct, 67);
});

test("배그 개념티어(7단계) · 배그 MBTI(16유형) 산출 정확성 및 독립 명칭 준수", () => {
  assert.equal(CONCEPT_TIERS.length, 7);
  assert.equal(Object.keys(BGTI_PROFILES).length, 16);
  assert.ok(DIAGNOSTIC_QUESTIONS.length >= 8 && DIAGNOSTIC_QUESTIONS.length <= 12);

  // 경계값 7단계 전부 매핑 검증
  assert.equal(conceptTierForScore(0).label, "개념 브론즈");
  assert.equal(conceptTierForScore(30).label, "개념 실버");
  assert.equal(conceptTierForScore(45).label, "개념 골드");
  assert.equal(conceptTierForScore(60).label, "개념 플래티넘");
  assert.equal(conceptTierForScore(75).label, "개념 크리스탈");
  assert.equal(conceptTierForScore(90).label, "개념 다이아");
  assert.equal(conceptTierForScore(100).label, "개념 서바이버");

  // 16개 BG-TI 전 조합 생성 검증
  const seen = new Set();
  for (const cf of ["C", "F"]) {
    for (const as of ["A", "S"]) {
      for (const bi of ["B", "I"]) {
        for (const rk of ["R", "K"]) {
          const res = evaluateConceptAndBgti({
            "diag-01": "c", "diag-02": "c", "diag-03": "c", "diag-04": "c",
            "diag-05": cf, "diag-06": cf,
            "diag-07": as, "diag-08": as,
            "diag-09": bi, "diag-10": bi,
            "diag-11": rk, "diag-12": rk,
          });
          assert.equal(res.conceptScore, 100);
          assert.equal(res.conceptTier.label, "개념 서바이버");
          assert.equal(res.bgtiCode, `${cf}${as}${bi}${rk}`);
          assert.ok(res.bgtiProfile.title.length > 0);
          assert.ok(res.shareText.includes(res.bgtiCode));
          assert.ok(!/레벨\s*테스트/.test(res.shareText), "유료 상담 상품명 충돌 금지");
          seen.add(res.bgtiCode);
        }
      }
    }
  }
  assert.equal(seen.size, 16);
});

test("깐부 매칭 — 궁합 계산, 티어/성향/마이크/차단 필터, 자리비움 상태 포함", () => {
  assert.equal(computeBgtiCompatibility("CABR", "FSIR"), 97);
  const all = filterKkanbuList(KKANBU_SEEDS, { myBgti: "CABR" });
  assert.equal(all.length, KKANBU_SEEDS.length);
  assert.ok(all.some((k) => k.awayStatus === "afk_smoke"), "자리비움 상태 배지 포함");

  // 차단 즉시 제외
  const afterBlock = filterKkanbuList(KKANBU_SEEDS, { blockedIds: ["kk-01"], myBgti: "CABR" });
  assert.equal(afterBlock.some((k) => k.id === "kk-01"), false);

  // 크리스탈 이상 + 마이크 ON 필터
  const highMic = filterKkanbuList(KKANBU_SEEDS, { minTier: 5, micOnly: true, myBgti: "CABR" });
  assert.ok(highMic.length > 0);
  assert.ok(highMic.every((k) => k.conceptTierLevel >= 5 && k.micOn));

  // 복기 코칭 & 전자책 챕터
  const coach = generateQuickReviewCoachLine({ phase: "P5", tags: ["재피킹주의"], mapLabel: "미라마" });
  assert.ok(coach.includes("미라마") && coach.includes("재피킹"));
  assert.equal(EBOOK_CHAPTERS.length, 3);
});

test("#배그맵정보 읽기전용 수집기 — 파서·PII 마스킹·첨부 메타·멱등 병합·토큰 미설정 안전 종료", async () => {
  assert.equal(DEFAULT_MRI_GUILD_ID, "1150568122621902900");
  assert.equal(detectMapName("에란겔 포친키 빨간 2층집 좌측 창문"), "erangel");
  assert.equal(detectMapName("미라마 페카도 능선 바위 210 방위"), "miramar");
  assert.equal(detectMapName("태이고 호산 차량 뒷범퍼 엄폐"), "taego");
  assert.equal(detectMapName("론도 자데나 점서클 돌파"), "rondo");
  assert.equal(detectMapName("일반 연막 3초 타이밍"), "common");

  const sanitized = stripMentionsAndPii("<@123456789012345678> 연락처 010-1234-5678 test@example.com 110-123-456789");
  assert.ok(!sanitized.includes("123456789012345678"));
  assert.ok(!sanitized.includes("010-1234-5678"));
  assert.ok(!sanitized.includes("test@example.com"));
  assert.ok(!sanitized.includes("110-123-456789"));

  const tags = extractCalloutTags("빨간 다치아 뒷범퍼 1명 반피! 앞 연막 치고 2층 창문 포탑 봐줘");
  assert.ok(tags.includes("차량·범퍼"));
  assert.ok(tags.includes("연막·투척"));
  assert.ok(tags.includes("건물·창문"));
  assert.ok(tags.includes("포탑·교전"));

  const atts = normalizeAttachments([
    { id: "att1", name: "erangel_callouts.png", contentType: "image/png", width: 1280, height: 720, size: 204800, url: "https://cdn.discordapp.com/attachments/1/2/erangel.png" },
  ]);
  assert.equal(atts.length, 1);
  assert.equal(atts[0].is_image, true);
  assert.equal(atts[0].url_host, "cdn.discordapp.com");

  const rec1 = normalizeMapMessage({
    id: "9001",
    channelId: "8001",
    content: "미라마 페카도 2층 창문 브리핑 정본\n좌/중/우 창문 고정 콜",
    createdTimestamp: Date.parse("2026-12-01T12:00:00Z"),
    pinned: true,
    attachments: [{ id: "a1", name: "miramar.png", contentType: "image/png", width: 800, height: 600, size: 10000 }],
  });
  assert.equal(rec1.source_ref, "mri_map:8001:9001");
  assert.equal(rec1.map_name, "miramar");
  assert.equal(rec1.image_count, 1);
  assert.equal(rec1.pinned, true);

  // 멱등 병합: 동일 source_ref 는 중복 생성 없이 갱신
  const merged = mergeMapSeedRecords([rec1], [{ ...rec1, callout_title: "갱신됨" }]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].callout_title, "갱신됨");

  // 채널 매칭 확인
  assert.equal(matchesMapInfoChannel({ id: "1", name: "🗺️│배그맵정보" }, { channelName: "배그맵정보" }), true);
  assert.equal(matchesMapInfoChannel({ id: "2", name: "자유채팅" }, { channelName: "배그맵정보" }), false);

  // 토큰 없이 CLI 실행 시 크래시 없이 안전 안내 후 종료
  const noTokRes = await runCli([], {});
  assert.equal(noTokRes.ok, false);
  assert.equal(noTokRes.reason, "missing_discord_token");

  // 오프라인 fixture 모드 CLI 실행 및 멱등 출력 검증
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "map-backfill-"));
  const fixturePath = path.join(tmpDir, "fixture.json");
  const outPath = path.join(tmpDir, "out.json");
  fs.writeFileSync(fixturePath, JSON.stringify([
    { id: "101", channelId: "55", content: "에란겔 차량 뒷범퍼 엄폐 각", createdAt: "2026-12-02T10:00:00Z" },
    { id: "102", channelId: "55", content: "", attachments: [] },
  ]), "utf8");
  const r1 = await runCli(["--fixture", fixturePath, "--out", outPath], {});
  assert.equal(r1.ok, true);
  assert.equal(r1.count, 1);
  const r2 = await runCli(["--fixture", fixturePath, "--out", outPath], {});
  assert.equal(r2.count, 1, "재실행 시 멱등 유지");
  const args = parseCliArgs(["--guild-id", "123", "--max", "50", "--dry-run"]);
  assert.equal(args.guildId, "123");
  assert.equal(args.max, 50);
  assert.equal(args.dryRun, true);
});

test("안전선 감사 — pubg-app.html · SQL 마이그레이션에 유료 레벨테스트 충돌·안티치트 위험 코드 0건", () => {
  const html = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
  const sql = fs.readFileSync(path.join(ROOT, "supabase", "migrations", "20261203_0116_mri_pubg_app_mvp.sql"), "utf8");

  // 앱 안의 무료 진단을 「레벨테스트」라 부르지 않는다. 유일한 예외는 홈 1:1 코칭 카드의 유료 상품(/apply.html) 연결 문구 한 곳(Item #61 Phase 6 · 페이월 밖)
  const LEVELTEST_CTA = "직접 1:1 교정받고 싶다면? 이무리 원장 레벨테스트 보기";
  assert.equal(html.split(LEVELTEST_CTA).length - 1, 1, "레벨테스트 언급은 홈 코칭 카드 연결 문구 한 곳");
  assert.match(html, /<a class="coach-card" id="coach-leveltest" href="\/apply\.html">/);
  assert.ok(!/레벨\s*테스트/.test(html.split(LEVELTEST_CTA).join("")), "pubg-app.html 내 유료 레벨테스트 명칭 충돌 금지");
  assert.ok(!/레벨\s*테스트/.test(sql), "마이그레이션 SQL 내 레벨테스트 명칭 충돌 금지");
  assert.ok(!/SendInput|robotjs|keybd_event|nut-js|autoHotkey/i.test(html), "외부 키 주입·매크로 코드 금지");
  assert.ok(html.includes("자리비움") && html.includes("Steam Link"), "안전 상태 배지 + Steam Link 안내 포함");
  assert.ok(html.includes("신고/차단") || html.includes("신고 및 즉시 차단"), "UGC 신고/차단 UI 포함");

  // SQL 테이블 전부 RLS ENABLE 확인
  const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.([a-z0-9_]+)/gi)].map((m) => m[1]);
  assert.ok(tables.length >= 12, `신규 테이블 수 확인 (${tables.length})`);
  for (const t of tables) {
    assert.ok(
      sql.includes(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`),
      `RLS 미활성 테이블 발견: ${t}`
    );
  }
});

test("무료 vs Pro 정책 정본(Phase 1 얼리액세스) & Play Store TWA assetlinks 동기화 검증", () => {
  // 1) PLAN_POLICY 가 금지필드 가드 통과 + 얼리액세스·무료 보호 정본 준수
  const safePolicy = guarded(PLAN_POLICY);
  assert.equal(safePolicy.earlyAccessOpen, true);
  assert.equal(safePolicy.billingSdkConnected, false);
  assert.equal(safePolicy.externalCheckoutLinks, false);
  assert.equal(safePolicy.limits.dailyFreeBriefingSets, 1);
  assert.equal(safePolicy.limits.dailyFreeBriefingCount, 5);
  assert.equal(safePolicy.limits.freeDiagnosticRuns, 1);
  assert.equal(safePolicy.limits.dailyFreeKkanbuRequestsMax, 3);
  assert.equal(safePolicy.limits.communityUnlimitedFree, true);
  assert.equal(safePolicy.limits.ignPrivateByDefaultFree, true);
  assert.equal(safePolicy.tiers.length, 2);

  // 2) pubg-app.html 내 무료 vs Pro 안내 시트 & 얼리액세스 표시 + privacy.html 계정 삭제 앵커 확인
  const html = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
  assert.ok(html.includes('id="plan-modal"'), "무료 vs Pro 안내 시트 존재");
  assert.ok(html.includes("얼리액세스 무료 개방 중"), "얼리액세스 배지 존재");
  assert.ok(html.includes("아이디 기본 비공개"), "아이디 기본 비공개 무료 보호 문구");
  assert.ok(html.includes("월 3,900원 · 연 29,900원 예정"), "Pro 예정 요금대 명시");
  assert.ok(html.includes("/privacy.html#account-delete"), "계정 삭제 안내 링크 포함");

  const privacyHtml = fs.readFileSync(path.join(ROOT, "privacy.html"), "utf8");
  assert.ok(privacyHtml.includes('id="account-delete"'), "privacy.html 내 계정 삭제 앵커 존재");

  // 3) TWA packageId & sync-assetlinks.cjs SHA-256 정규화·출력 검증
  assert.equal(TWA_PACKAGE_NAME, "gg.mriacademy.pubgapp");
  const sampleHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const norm = normalizeFingerprint(sampleHex);
  assert.equal(norm.split(":").length, 32);
  const built = buildAssetLinks([sampleHex, norm]);
  assert.equal(built[0].target.package_name, "gg.mriacademy.pubgapp");
  assert.equal(built[0].target.sha256_cert_fingerprints.length, 1, "중복 지문 자동 제거");
  assert.throws(() => buildAssetLinks(["INVALID_SHA"]), /유효하지 않은 SHA-256/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "assetlinks-"));
  const outFile = path.join(tmpDir, "assetlinks.json");
  const synced = syncAssetLinks([norm], outFile);
  assert.equal(synced.count, 1);
  const parsed = JSON.parse(fs.readFileSync(outFile, "utf8"));
  assert.equal(parsed[0].target.sha256_cert_fingerprints[0], norm);
});
