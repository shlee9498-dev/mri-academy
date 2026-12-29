// node --test tests/yubi-leveltest.test.cjs — 유비서 AI 1:1 밀착 레벨테스트 비공개 베타 MVP 통합 테스트
//   ① Demo 모드 scan → 3턴 turn (폴백 + Gemini 2.5 Flash 목) → report → GET /api/yubi/diag/:token E2E
//   ② 10 RPM Rate-limit(분당 최대 6콜) 보호 & 동일 닉네임 30분 캐시 히트(외부 API 0회) + 텔레메트리 파싱
//   ③ 기존 index.html 비공개 제약 · apply.html 호환성 · 시드 30건 무중단 교체 · server.js 구문 회귀
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const express = require("express");

const yubiMod = require("../yubi-leveltest.cjs");
const mountYubi = yubiMod.mountYubiLevelTest;

const ROOT = path.join(__dirname, "..");
const SAMPLE_TELE = require(path.join(ROOT, "tests", "fixtures", "telemetry-sample.json"));
const MID1 = "11111111-2222-4333-8444-555555555555";
const TELE_URL = "https://telemetry-cdn.pubg.com/bluehole-pubg/steam/2026/12/01/0/0/sample-telemetry.json";

function fakeMatch(id) {
  const parts = [
    { id: "account.fake-mri-a", name: "MRI_A", place: 6, kills: 1, dmg: 260, survived: 820 },
    { id: "account.fake-enemy-01", name: "SECRET_ENEMY_NICK", place: 18, kills: 0, dmg: 90, survived: 400 },
  ].map((p, i) => ({
    type: "participant",
    id: "p-" + i,
    attributes: { stats: { name: p.name, playerId: p.id, winPlace: p.place, kills: p.kills, damageDealt: p.dmg, timeSurvived: p.survived } },
  }));
  return {
    data: { type: "match", id, attributes: { mapName: "Baltic_Main", gameMode: "squad-fpp", matchType: "competitive", duration: 1700 } },
    included: [
      ...parts,
      { type: "asset", id: "as1", attributes: { name: "telemetry", URL: TELE_URL } },
    ],
  };
}

function boot(over = {}) {
  const calls = { computeBPI: 0, findPlayer: 0, pubgGet: 0, fetchTele: 0, gemini: 0 };
  let clock = Date.parse("2026-12-01T05:00:00Z");
  const app = express();
  app.use(express.json());

  const deps = {
    now: () => clock,
    hasPubgKey: () => true,
    geminiApiKey: "",
    computeBPI: async (shard, name) => {
      calls.computeBPI++;
      if (String(name).toLowerCase() === "ghost404") {
        const e = new Error("not found");
        e.status = 404;
        throw e;
      }
      return {
        nickname: name,
        accountId: "account.fake-mri-a",
        platform: shard,
        rankedTier: "Platinum IV",
        ranked: { currentRankPoint: 2480, roundsPlayed: 64, kda: 1.45, avgDamage: 184 },
        sample: { roundsPlayed: 20, kills: 26, avgDamage: 210 },
        basis: { avgDamage: 184, damageSource: "ranked", rankedRounds: 64 },
      };
    },
    findPlayer: async (shard, name) => {
      calls.findPlayer++;
      return {
        id: "account.fake-mri-a",
        attributes: { name },
        relationships: { matches: { data: [{ id: MID1 }] } },
      };
    },
    pubgGet: async (p) => {
      calls.pubgGet++;
      if (p.endsWith(MID1)) return fakeMatch(MID1);
      const e = new Error("404");
      e.status = 404;
      throw e;
    },
    fetchImpl: async (url, opts) => {
      if (url === TELE_URL) {
        calls.fetchTele++;
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(SAMPLE_TELE) };
      }
      let parsedHost = "";
      try { parsedHost = new URL(String(url)).hostname; } catch (_) {}
      if (parsedHost === "generativelanguage.googleapis.com") {
        calls.gemini++;
        if (over.geminiResponse) return over.geminiResponse(url, opts);
      }
      return { ok: false, status: 404, headers: { get: () => null }, text: async () => "" };
    },
    ...over,
  };

  const api = mountYubi(app, deps);
  return new Promise((resolve) => {
    const srv = app.listen(0, () => {
      resolve({
        srv,
        api,
        calls,
        base: `http://127.0.0.1:${srv.address().port}`,
        tick: (ms) => { clock += ms; },
      });
    });
  });
}

async function postJson(base, p, body) {
  const r = await fetch(base + p, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, headers: r.headers, body: await r.json() };
}

async function getJson(base, p) {
  const r = await fetch(base + p);
  return { status: r.status, body: await r.json() };
}

// ── ① Demo 모드 E2E (scan → 3턴 turn → report → GET /api/yubi/diag/:token) ──
test("E2E Demo 모드: scan(API 0콜) → 3턴 turn → report → diag/:token 조회", async (t) => {
  const s = await boot();
  t.after(() => s.srv.close());

  // 1) Demo scan — 외부 PUBG API 호출 0회
  const scan = await postJson(s.base, "/api/yubi/scan", { demo: true, preset: "rookie", shard: "steam" });
  assert.equal(scan.status, 200);
  assert.equal(scan.body.ok, true);
  assert.equal(scan.body.demo, true);
  assert.equal(s.calls.computeBPI, 0);
  assert.equal(s.calls.findPlayer, 0);
  assert.equal(s.calls.pubgGet, 0);
  assert.ok(scan.body.sessionId.startsWith("ys_"));
  assert.equal(scan.body.totalTurns, 3);
  assert.equal(scan.body.candidateCards.length, 3);
  assert.ok(scan.body.currentTurn && scan.body.currentTurn.turnIndex === 0);

  // 2) 3턴 turn (결정론적 폴백 + 마지막 턴 PII 포함 freeNote 마스킹 검증)
  let sessionId = scan.body.sessionId;
  for (let i = 0; i < 3; i++) {
    const turn = await postJson(s.base, "/api/yubi/turn", {
      sessionId,
      turnIndex: i,
      choiceKey: i === 2 ? "B" : "A",
      userReply: i === 2 ? "B" : "A",
      freeNote: i === 2 ? "4페이즈 오더가 어려워요 연락처 010-1234-5678 test@example.com" : "",
    });
    assert.equal(turn.status, 200);
    assert.equal(turn.body.ok, true);
    assert.equal(turn.body.engine, "deterministic_fallback");
    assert.ok(s.api.seeds.expressions.includes(turn.body.expressionKey));
    assert.ok(typeof turn.body.reaction === "string" && turn.body.reaction.length > 5);
    if (i < 2) {
      assert.equal(turn.body.readyForQuiz, false);
      assert.equal(turn.body.nextTurn.turnIndex, i + 1);
    } else {
      assert.equal(turn.body.readyForQuiz, true);
      assert.equal(turn.body.nextTurn, null);
      assert.equal(turn.body.quizzes.length, 3);
    }
  }

  // 3) Report 발급
  const rep = await postJson(s.base, "/api/yubi/report", {
    sessionId,
    quizAnswers: ["B", "A", "B"],
  });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.ok, true);
  assert.match(rep.body.diagToken, /^YUBI_[A-Z0-9]{10}$/);
  assert.equal(rep.body.report.radar.values.length, 6);
  assert.equal(rep.body.report.top3.length, 3);
  assert.equal(rep.body.report.quizSummary.correct, 2);
  assert.ok(rep.body.report.graduateCase && rep.body.report.graduateCase.maskedNick);
  assert.ok(rep.body.report.primaryPrescription.oneStepRule.length > 10);
  // PII 마스킹 확인
  assert.ok(!rep.body.report.freeNote.includes("010-1234-5678"));
  assert.ok(!rep.body.report.freeNote.includes("test@example.com"));
  assert.ok(rep.body.report.freeNote.includes("[PHONE_MASKED]"));
  assert.ok(rep.body.report.freeNote.includes("[EMAIL_MASKED]"));

  // 4) GET /api/yubi/diag/:token 조회
  const diag = await getJson(s.base, `/api/yubi/diag/${rep.body.diagToken}`);
  assert.equal(diag.status, 200);
  assert.equal(diag.body.ok, true);
  assert.equal(diag.body.diagToken, rep.body.diagToken);
  assert.ok(diag.body.applyMemoSummary.includes(rep.body.diagToken));
  assert.ok(Array.isArray(diag.body.report.applyFocusTags) && diag.body.report.applyFocusTags.length >= 1);

  // 정책 검증: JSON 응답 전체에 '병명'/'임상' 0건 + 100% 가상 사례 표기 확인
  const allJson = JSON.stringify({ scan: scan.body, rep: rep.body, diag: diag.body });
  assert.ok(!/병명|임상/.test(allJson), "API JSON 응답에 '병명' 또는 '임상' 문구 금지");
  assert.equal(rep.body.report.graduateCase.isVirtual, true);
  assert.match(rep.body.report.graduateCase.title, /가상 사례/);
  assert.ok(!/지\*\*|차\*\*|제\*\*|세\*\*/.test(allJson), "실제 개인 상담 사례 익명 닉네임 미포함");

  // 없는 토큰 / 형식 오류 검증
  assert.equal((await getJson(s.base, "/api/yubi/diag/YUBI_NOTFOUND99")).status, 404);
  assert.equal((await getJson(s.base, "/api/yubi/diag/bad-token")).status, 400);
});

// ── ①-b Gemini 2.5 Flash 연동 및 장애/금지어 폴백 검증 ──
test("Turn 엔진: Gemini 2.5 Flash JSON 응답 채택 및 장애/금지어 시 결정론적 폴백", async (t) => {
  let mode = "ok";
  const s = await boot({
    geminiApiKey: "fake-gemini-key-for-test",
    geminiResponse: async () => {
      if (mode === "ok") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    reaction: "창고 하나 더 털다 검문소에서 차 터진 거 딱 걸렸네. 다음 판부턴 25초 시계만 보자.",
                    expressionKey: "sat/04_tease",
                    nextQuestionLead: "다음 질문 바로 간다.",
                  }),
                }],
              },
            }],
          }),
        };
      }
      if (mode === "banned") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [{
              content: { parts: [{ text: JSON.stringify({ reaction: "분석 결과 사용자님께 최고의 전략을 추천드려요.", expressionKey: "sat/04_tease" }) }] },
            }],
          }),
        };
      }
      return { ok: false, status: 503, json: async () => ({}) };
    },
  });
  t.after(() => s.srv.close());

  const scan = await postJson(s.base, "/api/yubi/scan", { demo: true, preset: "rookie" });
  const sid = scan.body.sessionId;

  // 정상 Gemini JSON
  const t0 = await postJson(s.base, "/api/yubi/turn", { sessionId: sid, turnIndex: 0, choiceKey: "A" });
  assert.equal(t0.status, 200);
  assert.equal(t0.body.engine, "gemini_2_5_flash");
  assert.equal(t0.body.expressionKey, "sat/04_tease");
  assert.match(t0.body.reaction, /검문소/);

  // 금지어 포함 응답 → 자동 폴백
  mode = "banned";
  const t1 = await postJson(s.base, "/api/yubi/turn", { sessionId: sid, turnIndex: 1, choiceKey: "A" });
  assert.equal(t1.status, 200);
  assert.equal(t1.body.engine, "deterministic_fallback");
  assert.ok(!t1.body.reaction.includes("사용자님"));

  // Gemini 503 장애 → 자동 폴백
  mode = "error";
  const t2 = await postJson(s.base, "/api/yubi/turn", { sessionId: sid, turnIndex: 2, choiceKey: "B" });
  assert.equal(t2.status, 200);
  assert.equal(t2.body.engine, "deterministic_fallback");
  assert.equal(t2.body.readyForQuiz, true);
});

// ── ② 10 RPM Rate-limit 보호 & 30분 캐시 히트 · 순차 호출 · __proto__ 방어 테스트 ──
test("10 RPM 보호: findPlayer→computeBPI 순차 호출 + 30분 캐시(API 0회) + 분당 최대 2스캔(≤6 RPM) 초과 시 429", async (t) => {
  const order = [];
  const s = await boot({
    maxRpm: 6,
    findPlayer: async (shard, name) => {
      order.push("findPlayer:start:" + name);
      await new Promise((r) => setTimeout(r, 10));
      order.push("findPlayer:end:" + name);
      s.calls.findPlayer++;
      return {
        id: "account.fake-mri-a",
        attributes: { name },
        relationships: { matches: { data: [{ id: MID1 }] } },
      };
    },
    computeBPI: async (shard, name) => {
      order.push("computeBPI:start:" + name);
      s.calls.computeBPI++;
      return {
        nickname: name,
        accountId: "account.fake-mri-a",
        platform: shard,
        rankedTier: "Platinum IV",
        ranked: { currentRankPoint: 2480, roundsPlayed: 64, kda: 1.45, avgDamage: 184 },
        sample: { roundsPlayed: 20, kills: 26, avgDamage: 210 },
        basis: { avgDamage: 184, damageSource: "ranked", rankedRounds: 64 },
      };
    },
  });
  t.after(() => s.srv.close());

  // 1회차 실전 스캔 (비용 3콜: 3/6 사용 + findPlayer 완료 후 computeBPI 순차 호출 + 상대 닉네임 비노출)
  const r1 = await postJson(s.base, "/api/yubi/scan", { pubgName: "MRI_A", shard: "steam" });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.cached, false);
  assert.equal(s.calls.computeBPI, 1);
  assert.equal(s.calls.findPlayer, 1);
  assert.equal(s.calls.fetchTele, 1);
  assert.deepEqual(order.slice(0, 3), ["findPlayer:start:MRI_A", "findPlayer:end:MRI_A", "computeBPI:start:MRI_A"]);
  assert.ok(!JSON.stringify(r1.body).includes("SECRET_ENEMY_NICK"), "상대 닉네임 비식별 보장");

  // 2회차 동일 닉네임(대소문자 무관) → 30분 캐시 적중, 외부 API·토큰 추가 소모 0회!
  const r2 = await postJson(s.base, "/api/yubi/scan", { pubgName: "mri_a", shard: "steam" });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.cached, true);
  assert.equal(s.calls.computeBPI, 1);
  assert.equal(s.calls.findPlayer, 1);
  assert.equal(s.api.stat.scanCacheHits, 1);

  // 2번째 신규 닉네임 → 누적 6콜(2스캔 × 3콜)까지 허용
  const r3 = await postJson(s.base, "/api/yubi/scan", { pubgName: "Player_2", shard: "steam" });
  assert.equal(r3.status, 200);
  assert.equal(s.calls.computeBPI, 2);
  assert.equal(s.api.stat.pubgCalls, 6);

  // 3번째 신규 닉네임 → 6콜 한도 초과(6+3 > 6) → 429 + Retry-After + PUBG API 추가 호출 0회!
  const blocked = await postJson(s.base, "/api/yubi/scan", { pubgName: "Player_3", shard: "steam" });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, "rate_limit_busy");
  assert.ok(blocked.body.retryAfterSec >= 1);
  assert.ok(blocked.headers.get("retry-after"));
  assert.equal(s.calls.computeBPI, 2);

  // 61초 경과 → 토큰 버킷 회복 → Player_3 통과
  s.tick(61_000);
  const afterWait = await postJson(s.base, "/api/yubi/scan", { pubgName: "Player_3", shard: "steam" });
  assert.equal(afterWait.status, 200);
  assert.equal(s.calls.computeBPI, 3);

  // 31분 경과 → MRI_A 캐시 만료 → 재조회 발생
  s.tick(31 * 60_000);
  const expired = await postJson(s.base, "/api/yubi/scan", { pubgName: "MRI_A", shard: "steam" });
  assert.equal(expired.status, 200);
  assert.equal(expired.body.cached, false);
  assert.equal(s.calls.computeBPI, 4);
});

// ── ②-b 프로토타입 키(__proto__ / constructor / toString) 502 차단 회귀 테스트 ──
test("Demo preset 보안 회귀: __proto__ / constructor / toString 입력 시 502 없이 rookie 안전 폴백", async (t) => {
  const s = await boot();
  t.after(() => s.srv.close());

  for (const badPreset of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]) {
    const r = await postJson(s.base, "/api/yubi/scan", { demo: true, preset: badPreset, shard: "steam" });
    assert.equal(r.status, 200, `preset=${badPreset} must return 200`);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.demo, true);
    assert.equal(r.body.player.pubgName, "GmI_Rookie44");
    assert.equal(r.body.player.tier, "Platinum IV");
  }
});

// ── ③ 시드 30건 무중단 교체 · 비공개 제약 · 기존 파일 회귀 테스트 ──
test("시드 30건 무중단 교체 + 비공개 베타 제약 + 기존 페이지/서버 무손상 검증", () => {
  // 1) 30건 커스텀 시드 JSON 무중단 교체 검증
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yubi-seeds-"));
  const baseSeeds = yubiMod.loadClinicalSeeds();
  assert.ok(baseSeeds.cards.length >= 14, `기본 시드 ${baseSeeds.cards.length}건`);
  const fake30 = Array.from({ length: 30 }, (_, i) => ({
    ...baseSeeds.cards[i % baseSeeds.cards.length],
    card_code: `CLINIC-EXT-${String(i + 1).padStart(3, "0")}`,
  }));
  const extPath = path.join(tmpDir, "yubi_clinical_seeds_30.json");
  fs.writeFileSync(extPath, JSON.stringify({ cards: fake30 }), "utf8");
  const swapped = yubiMod.loadClinicalSeeds(extPath);
  assert.equal(swapped.cards.length, 30);
  assert.equal(swapped.cards[29].card_code, "CLINIC-EXT-030");

  // 2) 절대 금지 #1: index.html에 yubi-test.html 공개 링크가 없어야 함
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(!indexHtml.includes("yubi-test.html"), "index.html에 비공개 베타 링크를 걸면 안 된다");

  // 3) yubi-test.html 필수 구성요소 + 정책 금지어('병명'/'임상') 0건 검증
  const yubiHtml = fs.readFileSync(path.join(ROOT, "yubi-test.html"), "utf8");
  assert.match(yubiHtml, /noindex,\s*nofollow/);
  assert.match(yubiHtml, /비공개 베타/);
  assert.match(yubiHtml, /실전 스캔/);
  assert.match(yubiHtml, /샘플 즉시 체험/);
  assert.match(yubiHtml, /KRAFTON, Inc\./);
  assert.match(yubiHtml, /100% 가상/);
  assert.ok(!/병명|임상/.test(yubiHtml), "yubi-test.html 화면/스크립트에 '병명'·'임상' 표현 금지");
  assert.ok(!/AIzaSy|sk-ant-|eyJhbGciOi/.test(yubiHtml), "API 키 하드코딩 금지");

  // 4) data/yubi_clinical_seeds.json 정책 검증 ('병명'/'임상' 0건 + 100% 가상 사례)
  const seedsRaw = fs.readFileSync(path.join(ROOT, "data", "yubi_clinical_seeds.json"), "utf8");
  assert.ok(!/병명|임상/.test(seedsRaw), "기본 시드 JSON에 '병명'·'임상' 표현 금지");
  assert.ok(baseSeeds.graduateCases.every((c) => c.isVirtual === true), "내장 기본 사례는 100% 가상 사례여야 한다");

  // 5) apply.html 초진 차트 자동 첨부 연동 & 기존 폼 무손상 검증 ('병명'/'임상' 0건)
  const applyHtml = fs.readFileSync(path.join(ROOT, "apply.html"), "utf8");
  assert.match(applyHtml, /유비서 AI 초진 차트 자동 첨부됨/);
  assert.match(applyHtml, /\/api\/yubi\/diag\//);
  assert.match(applyHtml, /yubiDiagToken/);
  assert.match(applyHtml, /1:1 정밀 레벨 테스트 \(20,000원 · 단품\)/);
  assert.ok(!/병명|임상/.test(applyHtml), "apply.html에 '병명'·'임상' 표현 금지");

  // 5) server.js & yubi-leveltest.cjs 구문 검사 + 주말 자유반 199,000원 정합 검증 (2026-12-13)
  assert.ok(yubiHtml.includes("290,000원 / 월 199,000원"), "yubi-test.html 주말 자유반 월 199,000원");
  assert.ok(!yubiHtml.includes("249,000"), "yubi-test.html 구 주말 자유반 가격(249,000) 제거");
  // GmI 클랜 카드 = 가입 기준 정본(오너 2026-12-21 · 딜량 컷 폐지) · 「가입비 없음」(12/27)
  assert.ok(yubiHtml.includes("만 18세 이상 · 배그 총 500시간 이상 · 주 2회 접속"), "클랜 카드 가입 기준 정본");
  assert.ok(yubiHtml.includes("가입비 · 참가비 없음"), "클랜 카드 가입비 문구");
  assert.ok(!/입단은 누구나|평딜 150|회비/.test(yubiHtml), "클랜 카드 옛 기준 · 회비 표현 금지");
  const yubiSrv = fs.readFileSync(path.join(ROOT, "yubi-leveltest.cjs"), "utf8");
  assert.ok(yubiSrv.includes("주말 자유반 월 199,000원") && yubiSrv.includes("주말 자유반은 월 199,000원이야"), "yubi-leveltest.cjs 주말 자유반 199,000원");
  assert.ok(!yubiSrv.includes("249,000"), "yubi-leveltest.cjs 구 주말 자유반 가격(249,000) 제거");
  execFileSync(process.execPath, ["--check", path.join(ROOT, "server.js")]);
  execFileSync(process.execPath, ["--check", path.join(ROOT, "yubi-leveltest.cjs")]);
});
