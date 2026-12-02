// node --test scripts/live-coach-unit.test.cjs — 실시간 화면코칭 순수 함수 · 훈련 파일 · 정적 규칙(의존성 없음 → npm run check)
//   ① 조건식 평가기(eval 없음) ② 훈련 플러그인 4종 형식 · 판정 ③ 성적표 ④ 유비서 발음 변환 · 동시 합성 상한
//   ⑤ 티켓(무료 1회 · 포인트 닫힘 · 포인트 경로) ⑥ 화면 파일 · DDL · 서버 연결의 정적 규칙
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const lc = require("../live-coach.cjs");
const voiceMod = require("../live-coach-voice.cjs");
const { createBilling, TIERS } = require("../live-coach-billing.cjs");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("조건식 평가기 — 비교 · && · || · 괄호만 받고, 모르는 값 · 이상한 식은 전부 거짓", () => {
  const ev = lc.evalCondition;
  assert.equal(ev("jumpRatio1to2 >= 1.65 && pullReactionMs > 115", { jumpRatio1to2: 2, pullReactionMs: 150 }), true);
  assert.equal(ev("jumpRatio1to2 >= 1.65 && pullReactionMs > 115", { jumpRatio1to2: 2 }), false);
  assert.equal(ev("setNo >= 2 || jumpRatio1to2 >= 2.1", { setNo: 1, jumpRatio1to2: 2.2 }), true);
  assert.equal(ev("shot2HigherThanShot1 === false && verticalJump1to2Px < -8", { shot2HigherThanShot1: false, verticalJump1to2Px: -12 }), true);
  assert.equal(ev("(a > 1 || b > 1) && c === true", { a: 0, b: 2, c: true }), true);
  assert.equal(ev("false", {}), false);
  assert.equal(ev("true", {}), true);
  for (const bad of ["process.exit(1)", "a; b", "constructor", "a > ", "1 + 1 === 2", "require('fs')", "a = 1", "", "((a > 1)", "__proto__ === 1"]) assert.equal(ev(bad, { a: 5 }), false, bad);
  assert.equal(ev("toString !== 1", {}), false, "프로토타입 값은 못 읽는다");
});

test("훈련 플러그인 4종 — 형식 · 조건식 · 금지어 · 한 줄 길이", () => {
  const drills = lc.loadDrills();
  assert.deepEqual([...drills.keys()], ["01_first_shot_recoil", "02_aim_lab_standard", "03_spray_control", "04_moving_tracking"]);
  const probe = { setNo: 1, shotsDetected: 10, jumpRatio1to2: 1, pullReactionMs: 1, horizSpreadPx: 1, verticalJump1to2Px: 1, shot2HigherThanShot1: true,
    lateHorizSpreadPx: 1, lateDriftPx: 1, hits: 1, accuracyPct: 1, overshootPx: 1, remainSec: 1, steppingRatio: 1, underLeadPx: 1, onTargetPct: 1, avgStep2to10Px: 1 };
  for (const d of drills.values()) {
    assert.ok(d.titleKo && d.badge && d.summaryKo && d.recommendedSec > 0 && d.eventKind, d.drillId);
    if (d.clientReady) for (const k of ["centerRoiNorm", "ammoRoiNorm"]) assert.ok(Array.isArray(d.cvPipeline[k]) && d.cvPipeline[k].length === 4, `${d.drillId} ${k}`);
    // 링 버퍼가 한 세트(600rpm 기준 발당 0.1초 + 앞뒤 여유)를 담을 만큼 길어야 한다
    if (d.clientReady) assert.ok(d.cvPipeline.ringBufferSec >= d.cvPipeline.burstShotsCount * 0.1 + 0.9, `${d.drillId} 링 버퍼`);
    assert.ok(d.faultCatalog.length >= 3 && d.fallbackSubtitle, d.drillId);
    const codes = d.faultCatalog.map((f) => f.code);
    assert.equal(new Set(codes).size, codes.length, `${d.drillId} 코드 겹침`);
    for (const f of d.faultCatalog) {
      // 조건식에 나오는 이름은 전부 서버가 받는 실측 칸이어야 한다(오타면 그 멘트가 영영 안 나온다)
      for (const id of `${f.condition} ${f.dynamicTtsWhen || ""}`.match(/[A-Za-z_][A-Za-z0-9_]*/g) || []) if (!["true", "false"].includes(id)) assert.ok(id in probe, `${d.drillId} ${f.code}: ${id}`);
      assert.match(f.prebakedCueFile, /^\/audio\/yubi-coach\/[a-z0-9_]{3,64}\.mp3$/);
      for (const line of [f.prebakedSubtitle, f.dynamicTemplate].filter(Boolean)) {
        assert.ok(!voiceMod.hasBannedWord(line), line);
        assert.ok(line.length <= 100, `${line.length}자: ${line}`);
        assert.doesNotMatch(line, /!!|~~|습니다|하세요|사용자님/, line);
        for (const k of line.match(/\{([A-Za-z0-9_]+)\}/g) || []) assert.ok(k.slice(1, -1) in probe, `${f.code} ${k}`);
      }
    }
    for (const tip of d.deepTips || []) assert.ok(!voiceMod.hasBannedWord(tip) && tip.length <= 90, tip);
  }
  assert.deepEqual([...drills.values()].map((d) => d.clientReady), [true, false, true, false]);
});

test("판정 — 위에서부터 처음 맞는 조건 하나 · 실측 숫자를 멘트에 그대로 싣는다", () => {
  const d = lc.loadDrills().get("01_first_shot_recoil");
  const cv = (o) => lc.normalizeCv({ shotsDetected: 10, shot1Px: [192, 236], shot2Px: [196, 184], horizSpreadPx: 19, ...o });
  let j = lc.judge(d, cv({ jumpRatio1to2: 2.36, pullReactionMs: 150 }), 1);
  assert.equal(j.faultCode, "FAULT_1_2_JUMP_HIGH"); assert.match(j.dynamicLine, /2\.4배.*150밀리초/);
  j = lc.judge(d, cv({ jumpRatio1to2: 1.8, pullReactionMs: 150 }), 1);
  assert.equal(j.faultCode, "FAULT_1_2_JUMP_HIGH"); assert.equal(j.dynamicLine, "", "첫 세트 · 2.1배 미만이면 사전 녹음 멘트");
  assert.equal(lc.judge(d, cv({ jumpRatio1to2: 1.8, pullReactionMs: 100 }), 1).faultCode, "FAULT_1_2_JUMP_MID");
  assert.equal(lc.judge(d, cv({ jumpRatio1to2: -0.8, verticalJump1to2Px: -14, shot2Px: [196, 250], pullReactionMs: 60 }), 1).faultCode, "FAULT_OVER_PULL_DOWN");
  assert.equal(lc.judge(d, cv({ jumpRatio1to2: 1.3, pullReactionMs: 160 }), 2).faultCode, "FAULT_LATE_PULL");
  assert.equal(lc.judge(d, cv({ jumpRatio1to2: 1.3, pullReactionMs: 90, horizSpreadPx: 40 }), 1).faultCode, "FAULT_HORIZ_DRIFT");
  j = lc.judge(d, cv({ jumpRatio1to2: 1.2, pullReactionMs: 88 }), 1);
  assert.equal(j.faultCode, "GOOD_SURVIVOR_FIRST_SHOT"); assert.equal(j.good, true);
  assert.equal(lc.judge(d, cv({ jumpRatio1to2: 1.4, pullReactionMs: 100 }), 1).faultCode, "OK_PASS_FIRST_SHOT");
  j = lc.judge(d, cv({ jumpRatio1to2: 1.55, pullReactionMs: 100 }), 1);
  assert.equal(j.faultCode, "NONE"); assert.equal(j.subtitle, d.fallbackSubtitle);
  // 받아들이는 칸만 남긴다
  const n = lc.normalizeCv({ jumpRatio1to2: "2", hits: NaN, evil: 1, stanceDetected: "standing<script>", trail: [[1, 2], "x", [3, 4, 5]], shot1Px: [1, 2, 3] });
  assert.deepEqual(n, { trail: [[1, 2]], stanceDetected: "standingscript" });
  assert.equal(lc.inRange(d, cv({ jumpRatio1to2: 12.5 })), false);
  assert.equal(lc.inRange(d, cv({ jumpRatio1to2: 2, shotsDetected: 1 })), false);
  assert.equal(lc.maskName("이무리"), "이**"); assert.equal(lc.maskName(""), "수강생"); assert.equal(lc.maskName("A"), "A*");
});

test("성적표 — 처음 → 가장 좋았던 세트 · 기준 통과면 직강, 아니면 레슨", () => {
  const drills = lc.loadDrills();
  const set = (r, p, h, counted = true) => ({ setNo: 1, drillId: "01_first_shot_recoil", atMs: 0, counted, silent: false, coachTip: "", faultCode: "X", cv: { jumpRatio1to2: r, pullReactionMs: p, horizSpreadPx: h } });
  const base = { reportCode: "LCR_T", drillId: "01_first_shot_recoil", totalMs: 180000, remainingMs: 60000 };
  const pass = lc.buildReport({ ...base, sets: [set(2.22, 150, 30), set(1.6, 110, 24), set(1.31, 88, 19), set(0.9, 50, 5, false)] }, drills);
  assert.deepEqual([pass.setsCounted, pass.firstShotRatioFrom, pass.bestFirstShotRatio, pass.pullReactionMsFrom, pass.bestPullReactionMs, pass.bestHorizSpreadPx], [3, 2.22, 1.31, 150, 88, 19]);
  assert.equal(pass.passed, true); assert.equal(pass.nextStep, "direct"); assert.equal(pass.usedMs, 120000);
  assert.ok(pass.radarScores.firstShot > 90 && pass.radarScores.reaction === 100);
  const fail = lc.buildReport({ ...base, sets: [set(2.4, 180, 40), set(2.1, 170, 44)] }, drills);
  assert.equal(fail.passed, false); assert.equal(fail.nextStep, "lesson"); assert.match(fail.coachTip, /1\.35배 안쪽/); assert.ok(["B", "C"].includes(fail.grade));
  const none = lc.buildReport({ ...base, sets: [set(1.2, 80, 10, false)] }, drills);
  assert.equal(none.grade, null); assert.equal(none.setsCounted, 0); assert.equal(none.nextStep, "lesson");
});

test("유비서 발음 변환 — 숫자 · 단위 · 총기명을 읽는 소리로 · 속도 상한 1.12", () => {
  const s = voiceMod.sanitizeForYubiTts;
  assert.equal(voiceMod.sinoNumber("150"), "백오십"); assert.equal(voiceMod.sinoNumber("2.4"), "이 점 사"); assert.equal(voiceMod.sinoNumber("10500"), "만오백");
  assert.equal(s("명중률 80%!!"), "명중률 팔십 퍼센트!");
  assert.equal(s("M416 반응 95ms, 1.35x"), "엠포 반응 구십오 밀리초, 일 점 삼오 배");
  assert.doesNotMatch(s("AKM 30발 중 28px 샜어"), /[0-9A-Z]/);
  assert.ok(s("가".repeat(500)).length <= 140);
  assert.equal(voiceMod.hasBannedWord("처방을 내릴게"), true); assert.equal(voiceMod.hasBannedWord("손목을 당겨 봐"), false);
  assert.deepEqual([voiceMod.YUBI_VOICE.voiceId, voiceMod.YUBI_VOICE.modelId, voiceMod.YUBI_VOICE.stability, voiceMod.YUBI_VOICE.similarityBoost, voiceMod.YUBI_VOICE.style, voiceMod.YUBI_VOICE.useSpeakerBoost],
    ["vJ170fCwESgE1tjW39So", "eleven_v4", 0, 0.8, 0.6, true]);
  assert.equal(voiceMod.createVoice({ speed: 1.5, elevenLabsApiKey: "" }).voice.speed, 1.12);
  assert.equal(voiceMod.createVoice({ speed: 1.0, elevenLabsApiKey: "" }).voice.speed, 1.0);
});

test("동시 합성 상한 — 8개까지만 동시에 · 0.5초 넘게 기다리면 포기하고 자막으로 · 같은 문장은 한 번만 합성", async () => {
  const sem = voiceMod.createSemaphore(2, 30);
  assert.equal(await sem.acquire(), true); assert.equal(await sem.acquire(), true);
  const third = sem.acquire(); assert.equal(sem.stats().waiting, 1);
  sem.release(); assert.equal(await third, true);
  assert.equal(await sem.acquire(), false, "대기 상한을 넘기면 false");
  sem.release(); sem.release(); assert.equal(sem.stats().active, 0);

  let live = 0, peak = 0, calls = 0;
  const gate = []; const fetchImpl = async () => { calls++; live++; peak = Math.max(peak, live); await new Promise((r) => gate.push(r)); live--; return { ok: true, arrayBuffer: async () => Buffer.alloc(500, 1) }; };
  const v = voiceMod.createVoice({ fetchImpl, elevenLabsApiKey: "k", maxWaitMs: 40 });
  assert.equal(voiceMod.TTS_MAX_CONCURRENT, 8);
  const jobs = Array.from({ length: 12 }, (_, i) => v.synthesize(`손목을 ${i + 1}번 당겨 봐`));
  const dup = v.synthesize("손목을 1번 당겨 봐");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(peak, 8); assert.equal(calls, 8);
  gate.splice(0).forEach((r) => r());
  const out = await Promise.all(jobs);
  assert.equal(out.filter(Boolean).length, 8); assert.equal(out.filter((x) => x === null).length, 4);
  assert.deepEqual(await dup, out[0]);
  assert.equal(v.stats().ttsBusy, 4);
  assert.equal((await v.synthesize("손목을 1번 당겨 봐")).cached, true); assert.equal(calls, 8);
  assert.equal(await v.synthesize("최적의 처방이야"), null);
  assert.equal(await voiceMod.createVoice({ elevenLabsApiKey: "" }).synthesize("안녕"), null);
  assert.equal(v.resolveCue("/audio/yubi-coach/../../server.mp3").cueUrl, null);
  assert.equal(v.resolveCue("/audio/yubi-coach/BAD NAME.mp3"), null);
});

test("티켓 — 무료 3분은 계정당 1회 · 포인트는 닫혀 있고, 열어도 ai_point_usages 에만 적는다", async () => {
  assert.deepEqual(Object.values(TIERS).map((t) => [t.tier, t.durationSec, t.points, t.wonLater]), [["TRIAL_3M", 180, 0, 0], ["STD_15M", 900, 1, 5000], ["DEEP_30M", 1800, 2, 10000]]);
  const b = createBilling({ now: () => 0 });
  const u = { id: "u1", name: "a", isStaff: false };
  const t1 = await b.issue(u, "TRIAL_3M");
  assert.match(t1.ticket_code, /^LCT_[A-F0-9]{18}$/); assert.equal(t1.pay_method, "free_trial");
  assert.equal((await b.issue(u, "TRIAL_3M")).id, t1.id, "안 쓴 티켓은 다시 준다");
  await b.markInUse(t1.id); await b.markConsumed(t1.id);
  await assert.rejects(b.issue(u, "TRIAL_3M"), (e) => e.code === "trial_used" && e.status === 409);
  await assert.rejects(b.issue(u, "STD_15M"), (e) => e.code === "points_not_open");
  await assert.rejects(b.issue(u, "NOPE"), (e) => e.code === "bad_tier");
  assert.equal(b.pointsOpen(), false);
  assert.equal((await b.issue({ id: "s", isStaff: true }, "DEEP_30M")).pay_method, "owner_grant");

  // 포인트 경로(오너 OK 뒤에 여는 길) — 잔여 3P 에서 2P → 1P 순으로, 모자라면 거절
  const p = createBilling({ now: () => 0, remainingPoints: async () => 3, findStudentRow: async (id) => (id === "u1" ? 77 : null) });
  const deep = await p.issue(u, "DEEP_30M");
  assert.deepEqual([deep.pay_method, deep.points_spent, deep.student_id, deep.price_krw], ["mri_points", 2, 77, 0]);
  assert.equal(await p.committedPoints(77), 2);
  await p.issue(u, "STD_15M"); assert.equal(await p.committedPoints(77), 3);
  await assert.rejects(p.issue(u, "STD_15M"), (e) => e.code === "points_short" && e.pointsLeft === 0);
  await assert.rejects(p.issue({ id: "nobody" }, "STD_15M"), (e) => e.code === "no_wallet");
  assert.equal(p._mem.usages.length, 2);
});

test("정적 규칙 — 서버 코드는 다섯 표만 · 화면에 키 없음 · 정본 주소 · 인라인 워커 · DDL §114", () => {
  // ① 서버 모듈 3개 — payments · lesson_sessions 를 읽지도 쓰지도 않는다(주석은 빼고 본다)
  for (const f of ["live-coach.cjs", "live-coach-billing.cjs", "live-coach-voice.cjs"]) {
    const code = read(f).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /["'`](payments|lesson_sessions|payouts|students)["'`]/, f);
    assert.doesNotMatch(code, /\beval\(|new Function\(/, f);
    assert.doesNotMatch(code, /sk_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}/, f);
  }
  // ② 화면 — 키 · 깨진 자리표시 · 개발자 배지 없음, 정본 주소, 워커는 이 파일 안
  const html = read("live-coach.html");
  assert.match(html, /<link rel="canonical" href="https:\/\/mriacademy\.gg\/live-coach\.html">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/mriacademy\.gg\/live-coach\.html">/);
  assert.doesNotMatch(html, /github\.io/);
  assert.doesNotMatch(html, /xi-api-key|ELEVENLABS|GEMINI_API|x-goog-api-key|sk_[a-zA-Z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(html, /sat\/01_id|PREVIEW MODE|DEBUG|lorem ipsum|TODO/i);
  assert.match(html, /getDisplayMedia\(\{ video: \{ frameRate: 60 \}, audio: true \}\)/);
  assert.match(html, /new Worker\(workerUrl\(\)\)/); assert.match(html, /new Blob\(\[src\]/);
  assert.doesNotMatch(html, /<script[^>]+src=/, "따로 떨어진 프론트 .js 는 두지 않는다");
  assert.doesNotMatch(html, /backdrop-filter|text-shadow|linear-gradient/);
  // v3 라이트 에디토리얼 팔레트(Item #56) — 웜 오프화이트 · 순백 카드 · 소프트 서피스 · 잉크 · 인디고(CTA · 선택) · 코랄(레드닷) · 민트그린(정중앙 · 통과)
  for (const c of ["#F7F7F5", "#FFFFFF", "#F0F1F5", "rgba(20, 22, 28, .08)", "#141518", "#646A78", "#5B5CE6", "#E5484D", "#16A34A"]) assert.ok(html.includes(c), c);
  for (const c of ["#111317", "#F04438", "#22C55E"]) assert.ok(!html.includes(c), `v2 다크 팔레트 잔재 ${c}`);
  assert.match(html, /color-scheme: light/); assert.match(html, /<meta name="theme-color" content="#F7F7F5">/);
  assert.match(html, /Pretendard Variable/); assert.match(html, /Plus Jakarta Sans/); assert.doesNotMatch(html, /GmarketSans/);
  // 로고는 타이포 워드마크 · 유비서 2.0 코치 카드는 히어로에 · 원장 크레딧은 밝은 포트레이트
  assert.match(html, /<span class="mk" aria-hidden="true">M<\/span><b>MRI<\/b><i class="sep" aria-hidden="true"><\/i><em>Live Coach<\/em>/);
  assert.match(html, /<div class="yc" id="ybCard">[\s\S]{0,400}img\/yubiseo\/yubi-v2-coach-main\.webp/);
  assert.match(html, /id="btnHello"/);
  assert.match(html, /img\/trainers\/mr-frame\.jpg/); assert.doesNotMatch(html, /img\/trainers\/mr-lead\.jpg/);
  assert.match(html, /filter: brightness\(1\.06\) contrast\(\.96\)/);
  assert.equal((html.match(/\bfunction speak\(/g) || []).length, 1, "HUD speak 함수는 로비 보이스와 이름이 겹치지 않는다");
  for (const img of html.match(/img\/yubiseo\/[a-z0-9-]+\.webp/g)) assert.ok(fs.statSync(path.join(ROOT, img)).size > 5000, img);
  // 화면 문구 — 합쇼체 · 금지어 · 겹친 느낌표 없음(태그 밖 글자와 따옴표 안 한글 문장만 본다)
  const cssFrom = html.indexOf("<style>"), cssTo = html.indexOf("</style>");
  const copy = (html.slice(0, cssFrom) + html.slice(cssTo + 8)).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.doesNotMatch(copy, /습니다|하십시오|바랍니다|확실하게|완벽하게|체계적으로|특별한|최고의|함께 성장|여러분의|[가-힣]!!|~~/);
  // ③ 서버 연결 — 마운트 한 줄 · 선택 표 5개
  const server = read("server.js");
  assert.match(server, /require\("\.\/live-coach\.cjs"\)\(app, \{[\s\S]{0,200}?opsGet/);
  for (const t of ["training_drills", "training_tickets", "ai_point_usages", "training_sessions", "training_metrics"]) assert.ok(server.includes(`${t}:`) || server.includes(`"${t}"`) || server.includes(`${t} `), `SCHEMA_OPTIONAL ${t}`);
  // ④ DDL §114 — 다섯 표 · 무료 1회 유일 색인 · 기존 표는 안 건드린다 · 스키마 다시 읽기
  const sql = read("supabase_admin_panel.sql");
  const at = sql.search(/^--.*§114/m);
  assert.ok(at > 0, "§114 머리말");
  const nextSec = sql.slice(at + 1).search(/^-- §(?!114\b)\d+/m);
  const sec = nextSec > 0 ? sql.slice(at, at + 1 + nextSec) : sql.slice(at);
  for (const t of ["training_drills", "training_tickets", "ai_point_usages", "training_sessions", "training_metrics"]) assert.match(sec, new RegExp(`create table if not exists (public\\.)?${t}\\b`, "i"), t);
  assert.match(sec, /uq_training_tickets_free_once/);
  assert.equal((sec.match(/enable row level security/gi) || []).length, 5, "다섯 표 전부 RLS");
  assert.match(sec, /notify pgrst, 'reload schema'/i);
  const live = sec.split("\n").filter((l) => !/^\s*--/.test(l)).join("\n");
  assert.doesNotMatch(live, /\b(alter|drop|update|delete|insert)\b[^;]*\b(payments|lesson_sessions)\b/i, "기존 정산 표는 무접촉");
  // ⑤ 배포 목록 — 화면과 초상만 나가고 서버 파일 · 훈련 JSON 은 안 나간다
  const list = read("site-files.txt");
  assert.match(list, /^live-coach\.html$/m);
  assert.doesNotMatch(list, /live-coach.*\.cjs|data\/drills/);
  assert.match(read("_headers"), /\/live-coach\*\r?\n\s+X-Robots-Tag: noindex/);
});
