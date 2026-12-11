"use strict";
// node --test scripts/killrace-captain.test.cjs — GmI 킬내기 v4 (차등 상금 · 팀장 대조 · 팀 격리 인증 · 2시간 하드 컷오프 · 시트 I/O)
const test = require("node:test");
const assert = require("node:assert/strict");
const killraceMod = require("../killrace.cjs");
const liveMod = require("../killrace-live.cjs");
const autoMod = require("../killrace-auto.cjs");
const capMod = require("../killrace-captain.cjs");

const KT = killraceMod._test;
const LT = liveMod._test;
const MIN = 60_000;

function fakeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    raw: null,
    status(c) { this.code = c; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    json(o) { this.body = o; return this; },
    send(v) { this.raw = v; return this; },
    end(v) { this.raw = v; return this; },
  };
}

function makePlayer(id, name, matchIds) {
  return {
    id,
    attributes: { name },
    relationships: { matches: { data: (matchIds || []).map((mid) => ({ id: mid })) } },
  };
}

// ═══════════════ 1. computePrizeSplit — 동주 v3 차등 상금 분배 ═══════════════

test("computePrizeSplit: 동주 v3 정밀 공식 · 치킨 생존자 균등분배 · attainment/quota/hybrid 3모드", () => {
  const players = [
    { slot: 1, ign: "Ace", tier: 1, quotaPts: 50 },
    { slot: 2, ign: "Mid", tier: 3, quotaPts: 35 },
    { slot: 3, ign: "Sub", tier: 5, quotaPts: 25 },
    { slot: 4, ign: "Low", tier: 7, quotaPts: 15 },
  ];
  // 1판 치킨(1·2·3번 생존, 4번 사망 → 생존 3명이 치킨 8점 분배 = 8/3 = 2.6667점씩)
  // 2판 5위(전원 사망) · racePenalty="none" → 감점 0
  const games = [
    {
      seq: 1,
      place: 1,
      deadSlots: [4],
      members: [
        { slot: 1, ign: "Ace", kills: 10, damage: 1250 },
        { slot: 2, ign: "Mid", kills: 6, damage: 750 },
        { slot: 3, ign: "Sub", kills: 4, damage: 500 },
        { slot: 4, ign: "Low", kills: 2, damage: 300 },
      ],
    },
    {
      seq: 2,
      place: 5,
      deadSlots: [1, 2, 3, 4],
      members: [
        { slot: 1, ign: "Ace", kills: 5, damage: 600 },
        { slot: 2, ign: "Mid", kills: 4, damage: 450 },
        { slot: 3, ign: "Sub", kills: 3, damage: 300 },
        { slot: 4, ign: "Low", kills: 3, damage: 250 },
      ],
    },
  ];

  // Ace: kills=15, dmg=1850 (+18.5), chicken=8/3(2.6667) → contrib = round(36.1667*10)/10 = 36.2, att = 36.2/50 = 0.724
  // Mid: kills=10, dmg=1200 (+12.0), chicken=8/3(2.6667) → contrib = 24.7, att = 24.7/35 = 0.706
  // Sub: kills=7,  dmg=800  (+8.0),  chicken=8/3(2.6667) → contrib = 17.7, att = 17.7/25 = 0.708
  // Low: kills=5,  dmg=550  (+5.5),  chicken=0           → contrib = 10.5, att = 10.5/15 = 0.700
  const att = capMod.computePrizeSplit({
    team: { goal: 125 },
    players,
    games,
    racePenalty: "none",
    prizePoolKrw: 100_000,
    prizeSplitMode: "attainment",
  });
  assert.equal(att.mode, "attainment");
  assert.equal(att.prizePoolKrw, 100_000);
  assert.equal(att.legalCapKrw, 50_000);
  assert.equal(att.teamGoal, 125);
  assert.equal(att.members[0].contrib, 36.2);
  assert.equal(att.members[0].attainment, 0.724);
  assert.equal(att.members[0].attainmentPct, 72.4);
  assert.equal(att.members[3].chickenShare, 0);
  assert.equal(att.members[3].contrib, 10.5);
  assert.equal(att.members[3].attainment, 0.7);
  // 총합 === 상금 풀 100% 일치
  assert.equal(att.members.reduce((s, m) => s + m.prizeKrw, 0), 100_000);
  // 1000원 단위 배분 검증
  for (const m of att.members) assert.equal(m.prizeKrw % 1000, 0);

  // quota 모드: 할당량(50:35:25:15 = 125) 비율 그대로
  const qta = capMod.computePrizeSplit({
    players,
    games,
    racePenalty: "none",
    prizePoolKrw: 125_000,
    prizeSplitMode: "quota",
  });
  assert.equal(qta.mode, "quota");
  assert.deepEqual(qta.members.map((m) => m.prizeKrw), [50_000, 35_000, 25_000, 15_000]);
  assert.equal(qta.hasOverLegalCap, false);

  // hybrid 모드: 0.5*quotaShare + 0.5*attShare, 합계 정확히 100_000
  const hyb = capMod.computePrizeSplit({
    players,
    games,
    racePenalty: "none",
    prizePoolKrw: 100_000,
    prizeSplitMode: "hybrid",
  });
  assert.equal(hyb.mode, "hybrid");
  assert.equal(hyb.members.reduce((s, m) => s + m.prizeKrw, 0), 100_000);
  // Ace 의 quota 비중이 가장 크므로 hybrid 상금이 Low 보다 확실히 크다
  assert.ok(hyb.members[0].prizeKrw > hyb.members[3].prizeKrw);
});

test("computePrizeSplit: 음수 기여 클램프 · 0판 균등분배 · 3인팀 · 동률 잔액 단일 1위 · 비-1000원 풀 · 5만원 초과 경고", () => {
  // 1) 음수 기여 클램프 (racePenalty="stored" 로 1번이 사망 감점 폭탄 → contrib 음수 → weight=0)
  const neg = capMod.computePrizeSplit({
    players: [
      { slot: 1, ign: "Feed", quotaPts: 40, kills: 0, damage: 0, deaths: 5 }, // 0 - 20 = -20 -> weight 0
      { slot: 2, ign: "Carry", quotaPts: 20, kills: 20, damage: 2000, deaths: 0 }, // 40 -> att 2.0 -> 100%
    ],
    racePenalty: "stored",
    prizePoolKrw: 60_000,
    prizeSplitMode: "attainment",
  });
  assert.equal(neg.members[0].contrib, -20);
  assert.equal(neg.members[0].prizeKrw, 0);
  assert.equal(neg.members[1].prizeKrw, 60_000);
  assert.equal(neg.members[1].overLegalCap, true);
  assert.equal(neg.hasOverLegalCap, true);

  // 2) 0판 / 전원 기여 <= 0 → 전원 균등분배 1/N + 동률 시 ign asc -> slot asc 단일 1위가 잔액 수령
  const zero = capMod.computePrizeSplit({
    players: [
      { slot: 1, ign: "Bravo", quotaPts: 30 },
      { slot: 2, ign: "Alpha", quotaPts: 30 },
      { slot: 3, ign: "Charlie", quotaPts: 30 },
    ],
    games: [],
    prizePoolKrw: 10_000,
    prizeSplitMode: "attainment",
  });
  assert.equal(zero.members.reduce((s, m) => s + m.prizeKrw, 0), 10_000);
  // unit=1000 → 각 3000원 + 잔액 1000원은 ign 오름차순 "Alpha" 에게 단독 귀속
  assert.equal(zero.members.find((m) => m.ign === "Alpha").prizeKrw, 4_000);
  assert.equal(zero.members.find((m) => m.ign === "Bravo").prizeKrw, 3_000);
  assert.equal(zero.members.find((m) => m.ign === "Charlie").prizeKrw, 3_000);

  // 3) 3인 팀 치킨(dead 미상 → 8/3 균등) + 100원 단위 / 1원 단위 풀
  const odd100 = capMod.computePrizeSplit({
    team: { slotPenalties: [4, 3, 2] },
    players: [
      { slot: 1, ign: "A", quotaPts: 30, kills: 10, damage: 1000 },
      { slot: 2, ign: "B", quotaPts: 30, kills: 10, damage: 1000 },
      { slot: 3, ign: "C", quotaPts: 30, kills: 10, damage: 1000 },
    ],
    games: [{ seq: 1, place: 1 }],
    prizePoolKrw: 12_500,
    prizeSplitMode: "attainment",
  });
  assert.equal(odd100.members.reduce((s, m) => s + m.prizeKrw, 0), 12_500);
  assert.equal(odd100.members[0].chickenShare, 2.67);

  const odd1 = capMod.computePrizeSplit({
    players: [
      { slot: 1, ign: "A", quotaPts: 30, kills: 5, damage: 500 },
      { slot: 2, ign: "B", quotaPts: 30, kills: 5, damage: 500 },
      { slot: 3, ign: "C", quotaPts: 30, kills: 5, damage: 500 },
    ],
    prizePoolKrw: 12_345,
    prizeSplitMode: "attainment",
  });
  assert.equal(odd1.members.reduce((s, m) => s + m.prizeKrw, 0), 12_345);

  // 4) 상금 0원
  const free = capMod.computePrizeSplit({
    players: [{ slot: 1, ign: "A", quotaPts: 30, kills: 5, damage: 500 }],
    prizePoolKrw: 0,
  });
  assert.equal(free.members[0].prizeKrw, 0);
  assert.equal(free.hasOverLegalCap, false);
});

test("computePrizeSplit: 자동 7티어 텟생(isRookieStarter) 150% 달성률 캡(부계/스머핑 방지) · 비스타터 250% 비캡 · decorate 연동", async () => {
  assert.equal(capMod.ROOKIE_STARTER_ATTAINMENT_CAP, 1.5);

  // 동일하게 250% 달성(contrib=50, quotaPts=20)한 자동 7T 텟생 vs 일반 클랜원 비교
  const players = [
    { slot: 1, ign: "Vet250", tier: 4, quotaPts: 20, kills: 30, damage: 2000 },                        // 50/20 = 2.5 (비캡)
    { slot: 2, ign: "RookieStarter250", tier: 7, quotaPts: 20, kills: 30, damage: 2000, isRookieStarter: true }, // 50/20 = 2.5 -> 가중치 1.5 캡
    { slot: 3, ign: "RookieStarter150", tier: 7, quotaPts: 20, kills: 15, damage: 1500, isRookieStarter: true }, // 30/20 = 1.5 (경계값, 미캡)
    { slot: 4, ign: "Normal100", tier: 5, quotaPts: 20, kills: 10, damage: 1000 },                     // 20/20 = 1.0
  ];

  // 1) attainment 모드: 가중치 2.5 : 1.5 : 1.5 : 1.0 (합 6.5)
  const att = capMod.computePrizeSplit({
    players,
    prizePoolKrw: 65_000,
    prizeSplitMode: "attainment",
  });
  assert.equal(att.members.reduce((s, m) => s + m.prizeKrw, 0), 65_000);
  const vet = att.members.find((m) => m.ign === "Vet250");
  const rk250 = att.members.find((m) => m.ign === "RookieStarter250");
  const rk150 = att.members.find((m) => m.ign === "RookieStarter150");
  const norm = att.members.find((m) => m.ign === "Normal100");

  // 실제 달성률 표시(attainment / attainmentPct)는 정직하게 250% 유지!
  assert.equal(rk250.attainment, 2.5);
  assert.equal(rk250.attainmentPct, 250);
  assert.equal(rk250.isRookieStarter, true);
  assert.equal(rk250.attainmentCapped, true);

  // 비스타터 250%는 캡 미적용 → 25,000원, 스타터 250%는 150% 캡 → 15,000원(150% 경계 스타터와 동일 가중치)
  assert.equal(vet.isRookieStarter, undefined);
  assert.equal(vet.attainmentCapped, undefined);
  assert.equal(vet.prizeKrw, 25_000);
  assert.equal(rk250.prizeKrw, 15_000);
  assert.equal(rk150.isRookieStarter, true);
  assert.equal(rk150.attainmentCapped, undefined);
  assert.equal(rk150.prizeKrw, 15_000);
  assert.equal(norm.prizeKrw, 10_000);

  // 2) hybrid 모드에서도 effectiveAttainment(1.5 캡) 반영 · 총합 100% 일치
  const hyb = capMod.computePrizeSplit({
    players,
    prizePoolKrw: 100_000,
    prizeSplitMode: "hybrid",
  });
  assert.equal(hyb.members.reduce((s, m) => s + m.prizeKrw, 0), 100_000);
  const hybVet = hyb.members.find((m) => m.ign === "Vet250");
  const hybRk250 = hyb.members.find((m) => m.ign === "RookieStarter250");
  assert.equal(hybRk250.attainmentCapped, true);
  assert.equal(hybRk250.isRookieStarter, true);
  assert.ok(hybVet.prizeKrw > hybRk250.prizeKrw, `hybrid vet(${hybVet.prizeKrw}) should exceed capped rookie(${hybRk250.prizeKrw})`);

  // 3) normEventConfig + computeEventDecorations 라운드트립: teamQuotas.isRookieStarter 보존 및 자동 캡 적용
  const normCfg = KT.normEventConfig({
    scoring: "race",
    prizePoolKrw: 40_000,
    prizeSplitMode: "attainment",
    teamQuotas: {
      "1팀": [
        { slot: 1, ign: "Vet250", tier: 4, quotaPts: 20, quotaKills: 9 },
        { slot: 2, ign: "RookieStarter250", tier: 7, quotaPts: 20, quotaKills: 9, isRookieStarter: true },
      ],
    },
  }, 99);
  assert.equal(normCfg.teamQuotas["1팀"][0].isRookieStarter, undefined);
  assert.equal(normCfg.teamQuotas["1팀"][1].isRookieStarter, true);

  const ev = { id: 99, name: "99회 캡 검증", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z") };
  const cap = capMod.createCaptain({
    killrace: {
      loadConfig: async () => normCfg,
      players: async () => ({
        teams: [{
          name: "1팀",
          players: [
            { slot: 1, ign: "Vet250", kills: 30, damage: 2000, deaths: 0, games: 2, chickens: 0 },
            { slot: 2, ign: "RookieStarter250", kills: 30, damage: 2000, deaths: 0, games: 2, chickens: 0 },
          ],
        }],
      }),
    },
    opsGet: async () => null,
    opsSet: async () => {},
    log: { log() {}, warn() {}, error() {} },
  });
  const board = {
    event: ev,
    scoring: "race",
    race: { penalty: "none" },
    teams: [{
      name: "1팀",
      rank: 1,
      total: 100,
      goal: 40,
      members: [{ slot: 1, ign: "Vet250" }, { slot: 2, ign: "RookieStarter250" }],
      rows: [],
    }],
  };
  await cap.decorate(board, ev);
  const split = board.teams[0].prizeSplit;
  assert.equal(split.members.reduce((s, m) => s + m.prizeKrw, 0), 40_000);
  // 가중치 2.5 : 1.5 = 25,000 : 15,000
  assert.equal(split.members[0].prizeKrw, 25_000);
  assert.equal(split.members[0].attainmentCapped, undefined);
  assert.equal(split.members[1].prizeKrw, 15_000);
  assert.equal(split.members[1].isRookieStarter, true);
  assert.equal(split.members[1].attainmentCapped, true);
});

// ═══════════════ 2. reconcileTeamReports — 팀장 보고 ↔ API 자동 대조 ═══════════════

test("reconcileTeamReports: VERIFIED · DIFF(킬/딜/치킨/이탈/늦은부활) · PENDING_API → VERIFIED 이중합산 0건 · API_ONLY", () => {
  const apiGames = [
    { seq: 1, map: "에란겔", kills: 12, damage: 1980, place: 1, leave: false, reviveOut: false, score: 39 },
    { seq: 2, map: "미라마", kills: 8, damage: 1200, place: 4, leave: false, reviveOut: true, score: -10 },
    { seq: 3, map: "태이고", kills: 6, damage: 800, place: 9, leave: false, reviveOut: false, score: 14 },
  ];
  const reports = [
    // 1판: 킬 일치, 딜 차이 +20 (<=50 허용), 치킨 일치 → VERIFIED
    { seq: 1, map: "Baltic_Main", kills: 12, damage: 2000, chicken: true },
    // 2판: 킬 +2 불일치, 딜 +150 (>50), 치킨 불일치, reviveOut 플래그 → DIFF
    { seq: 2, map: "미라마", kills: 10, damage: 1350, chicken: true },
    // 4판: 아직 API 미수신 → PENDING_API (provisionalScore = 10 + 15 + 8 = 33)
    { seq: 4, map: "론도", kills: 10, damage: 1500, chicken: true },
  ];

  const r1 = capMod.reconcileTeamReports(apiGames, reports, { scoring: "race", racePenalty: "none" });
  assert.equal(r1.counts.verified, 1);
  assert.equal(r1.counts.diff, 1);
  assert.equal(r1.counts.pending, 1);
  assert.equal(r1.counts.apiOnly, 1); // 3판 태이고는 팀장 미보고 -> API_ONLY
  assert.equal(r1.reports[0].verifyStatus, "VERIFIED");
  assert.equal(r1.reports[1].verifyStatus, "DIFF");
  assert.match(r1.reports[1].diffSummary, /킬 \+2/);
  assert.match(r1.reports[1].diffSummary, /딜 \+150/);
  assert.match(r1.reports[1].diffSummary, /치킨/);
  assert.match(r1.reports[1].diffSummary, /늦은부활 -10/);
  assert.equal(r1.reports[2].verifyStatus, "PENDING_API");
  assert.equal(r1.reports[2].provisionalScore, 33);
  // pendingScore 는 오직 PENDING_API 1건(33점)만 포함 — VERIFIED/DIFF 이중합산 절대 없음!
  assert.equal(r1.pendingScore, 33);

  // 4판이 API에 들어온 뒤 재대조 → VERIFIED 로 전환되고 pendingScore === 0!
  const apiGamesAfter = [
    ...apiGames,
    { seq: 4, map: "론도", kills: 10, damage: 1500, place: 1, leave: false, reviveOut: false, score: 33 },
  ];
  const r2 = capMod.reconcileTeamReports(apiGamesAfter, reports, { scoring: "race", racePenalty: "none" });
  assert.equal(r2.counts.verified, 2);
  assert.equal(r2.counts.pending, 0);
  assert.equal(r2.pendingScore, 0);
});

// ═══════════════ 3. 팀 격리 인증 · IDOR 차단 · decorate 불변성 ═══════════════

test("captain HTTP: 팀 토큰 격리(IDOR 403 · 쿼리토큰 무시 401) · JWT 타팀 403 / 본인팀 200 · 마감 차단 · decorate total/rank 불변", async () => {
  const ev = { id: 77, name: "77회 v4", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z") };
  let clock = ev.start + 60 * MIN;
  const ops = new Map();
  const cfg = {
    scoring: "race",
    race: { goal: 130, penalty: "none", teamGoals: { "1팀": 130, "2팀": 125 }, goalBy: "fixed" },
    timeCutMode: "hard",
    prizePoolKrw: 100_000,
    prizeSplitMode: "attainment",
    sheetUrl: "https://docs.google.com/spreadsheets/d/test123/edit",
    teamLabels: { "1팀": "에이스팀", "2팀": "베타팀" },
    liveTokens: { "1팀": "tok_team1_secret_aaa", "2팀": "tok_team2_secret_bbb" },
    teamQuotas: {
      "1팀": [
        { slot: 1, ign: "GmI_A1", tier: 1, quotaPts: 50, quotaKills: 22 },
        { slot: 2, ign: "GmI_A2", tier: 4, quotaPts: 30, quotaKills: 14 },
      ],
      "2팀": [
        { slot: 1, ign: "GmI_B1", tier: 2, quotaPts: 45, quotaKills: 20 },
        { slot: 2, ign: "GmI_B2", tier: 5, quotaPts: 25, quotaKills: 11 },
      ],
    },
  };
  const dbTeams = [
    { name: "1팀", platform: "steam", members: [{ slot: 1, ign: "GmI_A1", accountId: "account.a1" }, { slot: 2, ign: "GmI_A2", accountId: "account.a2" }], subs: [] },
    { name: "2팀", platform: "steam", members: [{ slot: 1, ign: "GmI_B1", accountId: "account.b1" }, { slot: 2, ign: "GmI_B2", accountId: "account.b2" }], subs: [] },
  ];
  const boardStub = () => ({
    event: { name: ev.name, start: ev.start, end: ev.end },
    scoring: "race",
    race: { goal: 130, penalty: "none", goalBy: "fixed" },
    timeCutMode: "hard",
    prizePoolKrw: 100_000,
    prizeSplitMode: "attainment",
    sheetUrl: cfg.sheetUrl,
    teams: [
      {
        name: "에이스팀",
        rank: 1,
        total: 39,
        goal: 130,
        games: 1,
        kills: 12,
        damage: 1900,
        chickens: 1,
        members: [{ slot: 1, ign: "GmI_A1" }, { slot: 2, ign: "GmI_A2" }],
        rows: [{ seq: 1, map: "에란겔", kills: 12, damage: 1900, place: 1, score: 39, deadSlots: [] }],
      },
      {
        name: "베타팀",
        rank: 2,
        total: 20,
        goal: 125,
        games: 1,
        kills: 8,
        damage: 1200,
        chickens: 0,
        members: [{ slot: 1, ign: "GmI_B1" }, { slot: 2, ign: "GmI_B2" }],
        rows: [{ seq: 1, map: "미라마", kills: 8, damage: 1200, place: 5, score: 20, deadSlots: [1, 2] }],
      },
    ],
  });
  const krMock = {
    currentEvent: async () => ev,
    eventById: async (id) => (Number(id) === ev.id ? ev : Promise.reject(Object.assign(new Error("no"), { userMsg: "없음" }))),
    loadConfig: async () => cfg,
    loadTeams: async () => dbTeams,
    board: async () => boardStub(),
    players: async () => ({
      teams: [
        { name: "에이스팀", players: [{ slot: 1, ign: "GmI_A1", kills: 8, damage: 1200, deaths: 0, games: 1, chickens: 1 }, { slot: 2, ign: "GmI_A2", kills: 4, damage: 700, deaths: 0, games: 1, chickens: 1 }] },
        { name: "베타팀", players: [{ slot: 1, ign: "GmI_B1", kills: 5, damage: 800, deaths: 1, games: 1, chickens: 0 }, { slot: 2, ign: "GmI_B2", kills: 3, damage: 400, deaths: 1, games: 1, chickens: 0 }] },
      ],
    }),
  };

  const cap = capMod.createCaptain({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    isHost: (req) => req.headers["x-admin-key"] === "host",
    isOwner: (req) => !!(req.user && req.user.id === "owner_1"),
    userOf: (req) => req.user || null,
    memberOf: async (dcId) => (dcId === "dc_a1" ? { account_id: "account.a1", ign: "GmI_A1" } : dcId === "dc_b1" ? { account_id: "account.b1", ign: "GmI_B1" } : null),
    now: () => clock,
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, query: {}, ...req }, res);
    return res;
  };

  // 1) 쿼리 스트링 토큰 (?t=...) 은 무시 → 401 unauthorized
  const rQueryTok = await call(cap.postReport, {
    query: { t: "tok_team1_secret_aaa" },
    body: { teamName: "1팀", seq: 1, map: "에란겔", kills: 12, damage: 1900, chicken: true },
  });
  assert.equal(rQueryTok.code, 401);

  // 2) 타팀 토큰으로 1팀 보고 시도(IDOR) → 403 forbidden_team_token
  const rIdorTok = await call(cap.postReport, {
    headers: { "x-live-token": "tok_team2_secret_bbb" },
    body: { teamName: "1팀", seq: 1, map: "에란겔", kills: 12, damage: 1900, chicken: true },
  });
  assert.equal(rIdorTok.code, 403);
  assert.equal(rIdorTok.body.error.code, "forbidden_team_token");

  // 3) 타팀 Discord JWT 로 1팀 보고 시도 → 403 forbidden_team
  const rOtherJwt = await call(cap.postReport, {
    user: { id: "dc_b1" },
    body: { teamName: "에이스팀", seq: 1, map: "에란겔", kills: 12, damage: 1900, chicken: true },
  });
  assert.equal(rOtherJwt.code, 403);
  assert.equal(rOtherJwt.body.error.code, "forbidden_team");

  // 4) 본인 팀 Discord JWT 로 1팀 1판(VERIFIED) 보고 → 200
  const rOwnJwt = await call(cap.postReport, {
    user: { id: "dc_a1" },
    body: { teamName: "에이스팀", seq: 1, map: "에란겔", kills: 12, damage: 1900, chicken: true },
  });
  assert.equal(rOwnJwt.code, 200);
  assert.equal(rOwnJwt.body.reconciliation.counts.verified, 1);

  // 5) 본인 팀 liveToken(헤더) 으로 1팀 2판(PENDING_API, 10킬 1500딜 치킨=33점) 보고 → 200
  const rOwnTok = await call(cap.postReport, {
    headers: { "x-live-token": "tok_team1_secret_aaa" },
    body: { teamName: "1팀", seq: 2, map: "론도", kills: 10, damage: 1500, chicken: true },
  });
  assert.equal(rOwnTok.code, 200);
  assert.equal(rOwnTok.body.reconciliation.counts.pending, 1);
  assert.equal(rOwnTok.body.reconciliation.pendingScore, 33);

  // 6) decorate(body, ev) 검증 — team.total(39) · team.rank(1) 절대 불변, liveTotal=72, prizeSplit 합계=100,000
  const board = boardStub();
  await cap.decorate(board, ev);
  assert.equal(board.teams[0].total, 39);
  assert.equal(board.teams[0].rank, 1);
  assert.equal(board.teams[0].pendingScore, 33);
  assert.equal(board.teams[0].liveTotal, 72);
  assert.equal(board.teams[0].liveProgress, Math.round((72 / 130) * 1000) / 1000);
  assert.equal(board.teams[0].verification.verified, 1);
  assert.equal(board.teams[0].verification.pending, 1);
  assert.equal(board.teams[0].prizeSplit.members.reduce((s, m) => s + m.prizeKrw, 0), 100_000);
  assert.equal(board.verificationSummary.verified, 1);
  assert.equal(board.verificationSummary.pending, 1);
  assert.equal(board.verificationSummary.apiOnly, 1);
  assert.doesNotMatch(JSON.stringify(board), /tok_team1_secret_aaa|tok_team2_secret_bbb/);

  // 7) 공개 GET /reports 에 토큰·discordId 누출 없음
  const rGet = await call(cap.getReports, { query: { event: "77" } });
  assert.equal(rGet.code, 200);
  assert.doesNotMatch(JSON.stringify(rGet.body), /tok_team|dc_a1|dc_b1/);

  // 8) 대회 마감 + 15분 초과 후 비관리자 쓰기 → 403 event_closed, 호스트는 200
  clock = ev.end + killraceMod.HARD_END_GRACE_MS + 1000;
  const rClosed = await call(cap.postReport, {
    user: { id: "dc_a1" },
    body: { teamName: "1팀", seq: 3, kills: 5, damage: 500 },
  });
  assert.equal(rClosed.code, 403);
  assert.equal(rClosed.body.error.code, "event_closed");

  const rHostDel = await call(cap.deleteReport, {
    headers: { "x-admin-key": "host" },
    body: { teamName: "1팀", seq: 2 },
  });
  assert.equal(rHostDel.code, 200);
  assert.equal(rHostDel.body.removed, true);
});

// ═══════════════ 4. 오프너 자율 런치 · 중복 409 · 플레이어 스푸핑 차단 · myCaptainToken 격리 ═══════════════

test("auto postLaunch: isOpener 자율 런치 200 · 중복 런치 409 · 스푸핑 차단 · myCaptainToken 본인팀 한정 노출", async () => {
  const ops = new Map();
  const cfgSaves = [];
  let nextEv = 100;
  const events = new Map();
  const krMock = {
    createEvent: async ({ name, start, end }) => {
      const ev = { id: nextEv++, name, start, end };
      events.set(ev.id, ev);
      return ev;
    },
    registerTeam: async ({ eventId, teamName, platform, igns }) => ({
      ev: events.get(eventId),
      name: teamName,
      platform,
      members: igns.map((ign, i) => ({ slot: i + 1, ign, accountId: `account.${ign}` })),
      count: 1,
      replaced: false,
      inactiveWarnings: [],
    }),
    saveConfig: async (evId, patch) => { cfgSaves.push({ evId, patch }); return patch; },
    loadConfig: async (evId) => (cfgSaves.find((c) => c.evId === evId) || {}).patch || {},
    board: async ({ eventId }) => {
      const ev = events.get(eventId);
      const saved = (cfgSaves.find((c) => c.evId === eventId) || {}).patch || {};
      return {
        event: ev,
        scoring: "race",
        race: { goal: 130, penalty: "none" },
        timeCutMode: saved.timeCutMode,
        prizePoolKrw: saved.prizePoolKrw,
        prizeSplitMode: saved.prizeSplitMode,
        sheetUrl: saved.sheetUrl,
        teams: [{ rank: 1, name: "1팀", total: 100, goal: 130, games: 3, kills: 40, damage: 4500, chickens: 1, rows: [] }],
      };
    },
    players: async () => ({
      teams: [{
        name: "1팀",
        players: [
          { slot: 1, ign: "GmI_U1", kills: 20, damage: 2200, deaths: 1, games: 3, chickens: 1 },
          { slot: 2, ign: "GmI_U2", kills: 20, damage: 2300, deaths: 1, games: 3, chickens: 1 },
        ],
      }],
    }),
  };

  const api = autoMod.createAuto({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    userOf: (req) => req.user || null,
    isHost: (req) => req.headers["x-admin-key"] === "host",
    isOwner: () => false,
    isOpener: async (req) => !!(req.user && req.user.id === "opener_dc"),
    now: () => Date.parse("2026-12-11T19:00:00+09:00"),
    log: { log() {}, warn() {}, error() {} },
  });
  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, params: {}, query: {}, ...req }, res);
    return res;
  };

  // 1) 오프너가 세션 오픈 (prizePoolKrw, timeCutMode, sheetUrl 포함)
  const op = await call(api.postOpen, {
    user: { id: "opener_dc", name: "팀장오프너" },
    body: {
      title: "매일 2시간 v4",
      timeCutMode: "hard",
      prizePoolKrw: 80_000,
      prizeSplitMode: "attainment",
      sheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
    },
  });
  assert.equal(op.code, 200);
  assert.equal(op.body.session.timeCutMode, "hard");
  assert.equal(op.body.session.prizePoolKrw, 80_000);
  assert.equal(op.body.session.sheetUrl, "https://docs.google.com/spreadsheets/d/abc/edit");
  // openedByDiscordId 비노출 검증
  assert.equal(op.body.session.openedByDiscordId, undefined);

  // 2) 오프너가 세션 인원 0명 상태에서 b.players 스푸핑 시도 → 무시되어 400 insufficient_players
  const fake8 = Array.from({ length: 8 }, (_, i) => ({ pubgName: `Spoof_${i}`, grade: "m" }));
  const rSpoof = await call(api.postLaunch, {
    user: { id: "opener_dc", name: "팀장오프너" },
    body: { players: fake8 },
  });
  assert.equal(rSpoof.code, 400);
  assert.equal(rSpoof.body.error.code, "insufficient_players");

  // 3) 8명 정상 신청 (호스트/봇 경로) 후 오프너가 자율 런치 → 200!
  for (let i = 1; i <= 8; i++) {
    const r = await call(api.postSignup, {
      headers: { "x-admin-key": "host" },
      body: { discordId: `dc_u${i}`, discordName: `유저${i}`, pubgName: `GmI_U${i}`, grade: i <= 2 ? "G" : "m" },
    });
    assert.equal(r.code, 200);
  }
  const ln = await call(api.postLaunch, {
    user: { id: "opener_dc", name: "팀장오프너" },
    body: {},
  });
  assert.equal(ln.code, 200);
  assert.equal(ln.body.eventId, 100);
  assert.equal(ln.body.teams.length, 2); // 8명 기본 4:4 2팀
  assert.equal(ln.body.teams[0].members.length, 4);
  assert.equal(ln.body.timeCutMode, "hard");
  assert.equal(ln.body.prizePoolKrw, 80_000);
  // quota & targetKills 호환 별칭 존재 확인
  const m0 = ln.body.teams[0].members[0];
  assert.equal(m0.quota, m0.quotaPts);
  assert.equal(m0.targetKills, m0.quotaKills);
  // saveConfig 에 liveTokens · teamQuotas · v4 설정 저장 확인
  assert.equal(Object.keys(cfgSaves[0].patch.liveTokens).length, 2);
  assert.equal(Object.keys(cfgSaves[0].patch.teamQuotas).length, 2);

  // 4) 오프너 중복 런치 시도 → 409 already_launched
  const lnDup = await call(api.postLaunch, {
    user: { id: "opener_dc", name: "팀장오프너" },
    body: {},
  });
  assert.equal(lnDup.code, 409);
  assert.equal(lnDup.body.error.code, "already_launched");

  // 5) 공개 getSession 에는 liveTokens 절대 없음 · 팀원 JWT 로그인 시 본인 팀 myCaptainToken 만 반환
  const pubSess = await call(api.getSession);
  assert.equal(pubSess.code, 200);
  assert.equal(pubSess.body.session.liveTokens, undefined);
  assert.equal(pubSess.body.session.myCaptainToken, undefined);
  const allToks = Object.values(cfgSaves[0].patch.liveTokens);
  for (const tok of allToks) assert.equal(JSON.stringify(pubSess.body).includes(tok), false);

  const memSess = await call(api.getSession, { user: { id: "dc_u1", name: "유저1" } });
  assert.equal(memSess.code, 200);
  assert.ok(typeof memSess.body.session.myCaptainToken === "string" && memSess.body.session.myCaptainToken.length >= 16);
  // 다른 팀 토큰은 절대 포함되지 않음
  const otherTok = allToks.find((t) => t !== memSess.body.session.myCaptainToken);
  assert.equal(JSON.stringify(memSess.body).includes(otherTok), false);

  // 6) getPlayersSummary v4 필드 + prizeSplit + verificationSummary 포함
  const sum = await call(api.getPlayersSummary, { params: { eventId: "100" } });
  assert.equal(sum.code, 200);
  assert.equal(sum.body.timeCutMode, "hard");
  assert.equal(sum.body.prizePoolKrw, 80_000);
  assert.equal(sum.body.rankings[0].prizeSplit.members.reduce((s, m) => s + m.prizeKrw, 0), 80_000);
  assert.ok(sum.body.verificationSummary);
});

// ═══════════════ 5. 2시간 하드 컷오프 (inHardWindow · aggregateOnce · skipReason · v4Config) ═══════════════

test("2시간 하드 컷오프: inHardWindow(+30초 허용 / +120초 제외) · aggregateOnce hard vs legacy start_only · rankRace 가드", async () => {
  const ev = { id: 88, name: "88회 하드컷", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z") };

  // 순수 inHardWindow 테스트
  assert.equal(KT.inHardWindow(ev.start + 1000, ev.end + 30_000, ev), true);
  assert.equal(KT.inHardWindow(ev.start + 1000, ev.end + 60_000, ev), true);
  assert.equal(KT.inHardWindow(ev.start + 1000, ev.end + 120_000, ev), false);
  assert.equal(KT.inHardWindow(ev.end, ev.end + 10_000, ev), false);
  assert.equal(KT.inHardWindow(ev.start - 1000, ev.start + 10_000, ev), false);

  // rankRace: goal=0 방어 + 동일 reachedAt 동률 타이브레이크
  const raced = KT.rankRace([
    { team: { name: "B팀" }, total: 140, kills: 40, chickens: 1, damage: 4000, games: [{ seq: 1, score: 140, doneAt: 5000 }] },
    { team: { name: "A팀" }, total: 150, kills: 50, chickens: 1, damage: 5000, games: [{ seq: 1, score: 150, doneAt: 5000 }] },
  ], { goal: 0, penalty: "none", teamGoals: {} });
  assert.equal(raced[0].team.name, "A팀");
  assert.equal(raced[0].goal, 1);
  assert.equal(Number.isFinite(raced[0].progress), true);

  // aggregateOnce 통합: m_ok(end+30s 종료) 인정 vs m_late(end+120s 종료) 제외
  const members = [
    { slot: 1, ign: "P1", accountId: "account.p1" },
    { slot: 2, ign: "P2", accountId: "account.p2" },
  ];
  const matchesMap = {
    m_ok: {
      createdAt: new Date(ev.end - 10 * MIN).toISOString(),
      duration: 630, // end + 30초 종료
      mapName: "Baltic_Main",
      mode: "squad",
      matchType: "official",
      rosters: [{ rank: 2, pids: ["x1", "x2"] }],
      parts: {
        x1: { accountId: "account.p1", name: "P1", kills: 5, damageDealt: 500, winPlace: 2, deathType: "byplayer", timeSurvived: 630 },
        x2: { accountId: "account.p2", name: "P2", kills: 3, damageDealt: 300, winPlace: 2, deathType: "byplayer", timeSurvived: 600 },
      },
    },
    m_late: {
      createdAt: new Date(ev.end - 10 * MIN).toISOString(),
      duration: 720, // end + 120초 종료 → 하드컷 초과!
      mapName: "Desert_Main",
      mode: "squad",
      matchType: "official",
      rosters: [{ rank: 1, pids: ["y1", "y2"] }],
      parts: {
        y1: { accountId: "account.p1", name: "P1", kills: 8, damageDealt: 800, winPlace: 1, deathType: "alive", timeSurvived: 720 },
        y2: { accountId: "account.p2", name: "P2", kills: 4, damageDealt: 400, winPlace: 1, deathType: "alive", timeSurvived: 720 },
      },
    },
  };

  async function runWithMode(timeCutMode) {
    const rawCfg = { lateRevive: "off", ...(timeCutMode ? { timeCutMode } : {}) };
    const kr = killraceMod.createKillrace({
      sbSelect: async (table, q) => {
        if (table === "event_defs") return [{ id: ev.id, name: ev.name, window_start: new Date(ev.start).toISOString(), window_end: new Date(ev.end).toISOString() }];
        if (table === "event_teams") return [{ team_name: "1팀", platform: "steam", members }];
        if (table === "ops_state" && String(q).includes("killrace%3Aevent%3A88")) return [{ value: rawCfg }];
        return [];
      },
      sbUpsert: async () => [],
      sbPatch: async () => {},
      pubgGet: async (path) => {
        const ids = decodeURIComponent(path.split("=")[1]).split(",");
        return { data: ids.map((id) => makePlayer(id, id, ["m_ok", "m_late"])) };
      },
      pubgMatch: async (_plat, id) => matchesMap[id],
      now: () => ev.end + 5 * MIN,
      sleep: async () => {},
      playersGapMs: 0,
      log: { log() {}, warn() {}, error() {} },
    });
    return kr.aggregate({ deathMode: "deathType" });
  }

  // hard 모드: m_ok 만 인정(1판), m_late 는 2시간 마감 초과 제외!
  const hardAgg = await runWithMode("hard");
  assert.equal(hardAgg.teams[0].games.length, 1);
  assert.equal(hardAgg.teams[0].games[0].matchId, "m_ok");
  assert.equal(hardAgg.teams[0].excluded.length, 1);
  assert.match(hardAgg.teams[0].excluded[0].excluded.reason, /2시간 마감 초과.*노래방룰 폐지/);

  // legacy(미지정 → start_only): m_ok, m_late 둘 다 인정(2판, 기존 1~10회 100% 유지)
  const legacyAgg = await runWithMode(undefined);
  assert.equal(legacyAgg.teams[0].games.length, 2);

  // killrace-live skipReason: hard 모드는 15분 후 after_end, legacy 는 45분까지 유지
  assert.equal(LT.skipReason({ ev, cfg: { auto: true, timeCutMode: "hard" }, run: {}, teamCount: 2, at: ev.end + 14 * MIN }), null);
  assert.equal(LT.skipReason({ ev, cfg: { auto: true, timeCutMode: "hard" }, run: {}, teamCount: 2, at: ev.end + 16 * MIN }), "after_end");
  assert.equal(LT.skipReason({ ev, cfg: { auto: true }, run: {}, teamCount: 2, at: ev.end + 30 * MIN }), null);

  // killrace-live v4Config 액션 (camelCase + snake_case 폴백)
  const v4Parsed = LT.parseV4ConfigInput({
    time_cut_mode: "hard",
    prize_pool_krw: 50000,
    prize_split_mode: "hybrid",
    sheet_url: "https://docs.google.com/spreadsheets/d/xyz/edit",
  });
  assert.equal(v4Parsed.ok, true);
  assert.deepEqual(v4Parsed.patch, {
    timeCutMode: "hard",
    prizePoolKrw: 50000,
    prizeSplitMode: "hybrid",
    sheetUrl: "https://docs.google.com/spreadsheets/d/xyz/edit",
  });
  assert.equal(LT.parseV4ConfigInput({ sheetUrl: "https://evil.com/spreadsheets/1" }).ok, false);
});

// ═══════════════ 6. 시트 TSV 임포트 + 수식 주입 방어 CSV 익스포트 ═══════════════

test("sheet-import(동주 TSV 파서) + sheet-export(수식 주입 '=SUM' 방어 CSV & JSON)", async () => {
  const ev = { id: 91, name: "91회 시트테스트", start: Date.parse("2026-12-11T11:30:00Z"), end: Date.parse("2026-12-11T13:30:00Z") };
  const ops = new Map();
  const cfg = {
    scoring: "race",
    race: { goal: 120, penalty: "none" },
    timeCutMode: "hard",
    prizePoolKrw: 40_000,
    prizeSplitMode: "attainment",
    sheetUrl: "https://docs.google.com/spreadsheets/d/sheet91/edit",
    teamLabels: { "1팀": "=SUM(A1:A5)" }, // 수식 주입 팀명 테스트!
    liveTokens: { "1팀": "tok_91_ok" },
    teamQuotas: { "1팀": [{ slot: 1, ign: "+evil_cmd", tier: 1, quotaPts: 40, quotaKills: 18 }] },
  };
  const krMock = {
    currentEvent: async () => ev,
    eventById: async () => ev,
    loadConfig: async () => cfg,
    loadTeams: async () => [{ name: "1팀", platform: "steam", members: [{ slot: 1, ign: "+evil_cmd", accountId: "account.e1" }], subs: [] }],
    board: async () => ({
      event: ev,
      scoring: "race",
      race: { goal: 120, penalty: "none" },
      timeCutMode: "hard",
      prizePoolKrw: 40_000,
      prizeSplitMode: "attainment",
      sheetUrl: cfg.sheetUrl,
      teams: [{
        rank: 1,
        name: "=SUM(A1:A5)",
        total: 41,
        goal: 120,
        games: 1,
        kills: 12,
        damage: 2100,
        chickens: 1,
        members: [{ slot: 1, ign: "+evil_cmd" }],
        rows: [{ seq: 1, map: "에란겔", kills: 12, damage: 2100, place: 1, score: 41, deadSlots: [] }],
      }],
    }),
    players: async () => ({
      teams: [{ name: "=SUM(A1:A5)", players: [{ slot: 1, ign: "+evil_cmd", kills: 12, damage: 2100, deaths: 0, games: 1, chickens: 1 }] }],
    }),
  };

  const cap = capMod.createCaptain({
    killrace: krMock,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, JSON.parse(JSON.stringify(v))); },
    isHost: (req) => req.headers["x-admin-key"] === "host",
    now: () => ev.start + 30 * MIN,
    log: { log() {}, warn() {}, error() {} },
  });

  // 1) 동주 시트 TSV 복사-붙여넣기 임포트
  const tsv = [
    "판\t맵\t킬\t딜\t치킨",
    "1판\t에란겔\t12킬\t2,100\tO",
    "2\t미라마\t8\t1,450\tX",
  ].join("\n");
  const rImp = fakeRes();
  await cap.postSheetImport({
    headers: { "x-live-token": "tok_91_ok" },
    body: { eventId: 91, teamName: "1팀", tsv },
  }, rImp);
  assert.equal(rImp.code, 200);
  assert.equal(rImp.body.imported, 2);
  const tOut = rImp.body.teams["=SUM(A1:A5)"];
  assert.equal(tOut.counts.verified, 1);
  assert.equal(tOut.counts.pending, 1);
  assert.equal(tOut.pendingScore, 22); // 8 + 14 = 22

  // 2) CSV 익스포트 — UTF-8 BOM + 수식 주입 셀 '=SUM(A1:A5), '+evil_cmd 방어 확인
  const rCsv = fakeRes();
  await cap.getSheetExport({ headers: {}, query: { event: "91", format: "csv" } }, rCsv);
  assert.equal(rCsv.code, 200);
  assert.equal(rCsv.headers["content-type"], "text/csv; charset=utf-8");
  assert.equal(rCsv.raw.startsWith("\uFEFF"), true);
  assert.match(rCsv.raw, /"'=SUM\(A1:A5\)"/);
  assert.match(rCsv.raw, /"'\+evil_cmd"/);

  // 3) JSON 익스포트 확인
  const rJson = fakeRes();
  await cap.getSheetExport({ headers: {}, query: { event: "91", format: "json" } }, rJson);
  assert.equal(rJson.code, 200);
  assert.equal(rJson.body.timeCutMode, "hard");
  assert.equal(rJson.body.prizePoolKrw, 40_000);
  assert.equal(rJson.body.teams[0].prizeSplit.members[0].prizeKrw, 40_000);

  // 4) sanitizeCell 직접 단위 검증
  assert.equal(capMod.sanitizeCell("=SUM(1,2)"), `"'=SUM(1,2)"`);
  assert.equal(capMod.sanitizeCell("@cmd"), `"'@cmd"`);
  assert.equal(capMod.sanitizeCell("-1+2"), `"'-1+2"`);
  assert.equal(capMod.sanitizeCell("정상팀"), "정상팀");
});
