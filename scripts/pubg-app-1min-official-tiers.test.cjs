"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app 1분 실전 브리핑 전면 전환 & GmI 공식 시즌(9회~) 1~9티어 라이브 연동 검증
//   · 화면·메타·매니페스트·정본 모듈 어디에도 비현실적인 "3초 브리핑" 0건
//   · 1분(60초) 실전 호흡 타이머 & 기존 4맵 34문항·오답노트·72종 사전 100% 유지
//   · /api/killrace/career?season=official → 1~9 상대 티어 정규화(killrace-auto.cjs 정본 일치)
//   · pubg-app.html GmI 공식 1~9티어 라이브 카드 & killnaegi-tiers.html 원탭 연결 검증
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const VIS = require("../pubg-app-visuals.js");
const GROWTH = require("../pubg-app-growth.js");
const RET = require("../pubg-app-retention.js");
const DATA = require("../pubg-app-data.cjs");
const { mountPubgApp } = require("../pubg-app.cjs");
const { computeRelativeTiers } = require("../killrace-auto.cjs");

const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");
const MANIFEST = fs.readFileSync(path.join(ROOT, "pubg-app.webmanifest"), "utf8").replace(/\r\n/g, "\n");
const SW = fs.readFileSync(path.join(ROOT, "sw-pubg-app.js"), "utf8").replace(/\r\n/g, "\n");

test("비현실적 '3초 브리핑' 0건 감사 — HTML · 매니페스트 · 정본 모듈 전수 점검", () => {
  const files = [
    "pubg-app.html",
    "pubg-app.webmanifest",
    "pubg-app-bank.js",
    "pubg-app-data.cjs",
    "pubg-app-growth.js",
    "pubg-app-retention.js",
    "pubg-app-visuals.js",
    "pubg-app.cjs",
  ];
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.equal(/3초\s*(브리핑|콜|오더|퀴즈|카운트다운|체험)/.test(text), false, `${f} 에 옛 '3초 브리핑/콜' 문구가 남아 있음`);
  }
  assert.ok(HTML.includes("1분 실전 브리핑 · 상황 판단 훈련"), "메인 헤딩 1분 실전 브리핑 전환");
  assert.ok(HTML.includes("1분 실전 브리핑"), "HTML 내 1분 실전 브리핑 표기");
  assert.ok(MANIFEST.includes("1분 실전 브리핑"), "매니페스트 1분 실전 브리핑 표기");
  assert.ok(BANK.BRIEFING_QUESTIONS.length === 34, "기존 4맵 34문항 유지");
  assert.ok(BANK.CALLOUT_DICTIONARY.length === 72, "기존 72종 브리핑 사전 유지");
  assert.ok(GROWTH.PRO_BENEFITS[0].title.includes("1분 실전 브리핑"));
  assert.ok(RET.dailyRoutine({}).tasks[0].label.includes("1분 실전 브리핑"));
  assert.ok(DATA.PLAN_POLICY.tiers[0].highlights.some((h) => h.text.includes("1분 실전 브리핑")));
});

test("1분(60초) 실전 호흡 타이머 — computeCountdownState 60000ms 지원 & 기존 3000ms 호환", () => {
  const s60 = BANK.computeCountdownState(60000, 60000);
  assert.equal(s60.phase, "safe");
  assert.equal(s60.ratio, 1);
  assert.equal(s60.secondsText, "60.0s");
  assert.equal(s60.urgent, false);

  const sDef = BANK.computeCountdownState(45000);
  assert.equal(sDef.limitMs, 60000);
  assert.equal(sDef.secondsText, "45.0s");
  assert.equal(sDef.phase, "safe");

  const sWarn = BANK.computeCountdownState(30000, 60000);
  assert.equal(sWarn.phase, "warn");
  assert.equal(sWarn.secondsText, "30.0s");

  const sDanger = BANK.computeCountdownState(15000, 60000);
  assert.equal(sDanger.phase, "danger");
  assert.equal(sDanger.urgent, true);

  const sExp = BANK.computeCountdownState(0, 60000);
  assert.equal(sExp.phase, "expired");
  assert.equal(sExp.secondsText, "0.0s");

  // 기존 3000ms 명시 호출 하위 호환 유지
  const compat = BANK.computeCountdownState(1500, 3000);
  assert.equal(compat.limitMs, 3000);
  assert.equal(compat.secondsText, "1.5s");
});

test("POST /api/pubg-app/grade — 1분(60000ms) 실전 타이머 채점 지원 & 기본값 하위 호환", async () => {
  const app = express();
  app.use(express.json());
  mountPubgApp(app, {});
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const ok1m = await fetch(`${baseUrl}/api/pubg-app/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "bq-01", choiceIndex: 1, elapsedMs: 28000, limitMs: 60000, enforceTimeout: true }),
    }).then((r) => r.json());
    assert.equal(ok1m.isCorrect, true);
    assert.equal(ok1m.timedOut, false);

    const late1m = await fetch(`${baseUrl}/api/pubg-app/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionId: "bq-01", choiceIndex: 1, elapsedMs: 62000, limitMs: 60000, enforceTimeout: true }),
    }).then((r) => r.json());
    assert.equal(late1m.isCorrect, false);
    assert.equal(late1m.timedOut, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("GmI 공식 시즌(9회~) 1~9티어 정규화 — killrace-auto.cjs 상대 티어 정본 100% 일치 · 보안/이상입력 방어", () => {
  const sampleCareer = {
    season: "official",
    officialSinceEventId: 10,
    events: [10],
    minGames: 10,
    updatedAt: "2026-12-11T04:00:00.000Z",
    players: [
      { key: "k1", ign: "GmI_Hyun", games: 10, kills: 28, damage: 3890, killsPerGame: 2.8, damagePerGame: 389, teamTopKills: 6, sample: "ok" },
      { key: "k2", ign: "PineapplePxssy", games: 12, kills: 27, damage: 4098, killsPerGame: 2.25, damagePerGame: 342, teamTopKills: 4, sample: "ok" },
      { key: "k3", ign: "GmI_mri", games: 5, kills: 16, damage: 2879, killsPerGame: 3.2, damagePerGame: 576, teamTopKills: 3, sample: "low" },
      { key: "k4", ign: "<img src=x onerror=alert(1)>", games: 10, kills: 11, damage: 1553, killsPerGame: 1.1, damagePerGame: 155, teamTopKills: 2, sample: "ok" },
      { key: "k5", ign: "GmI_W00DY\u202E", games: 5, kills: 0, damage: 503, killsPerGame: 0, damagePerGame: 101, teamTopKills: 0, sample: "low" },
    ],
  };

  const norm = VIS.normalizeOfficialCareer(sampleCareer);
  assert.equal(norm.ok, true);
  assert.equal(norm.season, "official");
  assert.equal(norm.officialSinceEventId, 10);
  assert.deepEqual(norm.events, [10]);
  assert.equal(norm.totalPlayers, 5);
  assert.equal(norm.qualifiedCount, 3);
  assert.equal(norm.placementCount, 2);
  assert.equal(norm.tierCounts.length, 9);
  assert.equal(norm.tierCounts.reduce((s, c) => s + c.count, 0), 5);
  assert.equal(norm.topPlayers.length, 5);

  // killrace-auto.cjs computeRelativeTiers 와 순위·1~9티어 100% 일치 확인
  const autoRanked = computeRelativeTiers(sampleCareer.players.map((p) => ({
    ign: VIS.bombText(p.ign, 24),
    games: p.games,
    kills: p.kills,
    damage: p.damage,
    chickens: 0,
    killsPerGame: p.killsPerGame,
    avgDmg: p.damagePerGame,
  })));
  assert.deepEqual(
    norm.players.map((p) => ({ ign: p.ign, rank: p.rank, tier: p.relativeTier, label: p.tierLabel })),
    autoRanked.map((p) => ({ ign: p.ign, rank: p.rank, tier: p.relativeTier, label: p.tierLabel }))
  );

  // 내부 key 미노출 & 제어문자/양방향 덮어쓰기 제거
  assert.equal("key" in norm.players[0], false);
  assert.ok(norm.players.some((p) => p.ign === "GmI_W00DY"));
  assert.ok(VIS.officialCareerSummary(norm).includes("공식 시즌 참여 5명"));

  // 이상 입력 방어
  for (const bad of [null, undefined, [], "x", {}, { players: "nope" }]) {
    assert.deepEqual(VIS.normalizeOfficialCareer(bad), { ok: false });
  }
  assert.ok(VIS.officialCareerSummary(null).includes("분배표"));
});

test("pubg-app.html GmI 공식 1~9티어 라이브 카드 DOM · API 경로 · 원탭 분배표 링크 · SW v11 검증", () => {
  for (const id of ["gmi-official-tiers-card", "gmi-tier-status", "gmi-tier-summary", "gmi-tier-dist", "gmi-tier-list", "gmi-tier-link"]) {
    assert.ok(HTML.includes(`id="${id}"`), `요소 누락: #${id}`);
  }
  assert.ok(HTML.includes("🏆 GmI 공식 1~9티어 현황 (9회~)"));
  assert.ok(HTML.includes("/api/killrace/career?season=official"));
  assert.ok(HTML.includes('href="https://kill.mriacademy.gg/killnaegi-tiers.html"'));
  assert.ok(HTML.includes("loadGmiOfficialTiers();"));
  assert.ok(HTML.includes("const BRIEFING_TIMER_MS = 60000;"));
  assert.match(SW, /mri-pubg-app-shell-v11/);
});
