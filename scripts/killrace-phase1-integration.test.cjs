"use strict";
// Phase 1A 5대 축 통합 시험 — AI 밸런서 → 라이브(Half-Open 복구) → 유비서 틱-캐스터 → 7단계 티어 승급 감지 → 구글 시트 4탭 미러링
const test = require("node:test");
const assert = require("node:assert/strict");

const balancer = require("../killrace-balancer.cjs");
const liveMod = require("../killrace-live.cjs");
const casterMod = require("../killrace-caster.cjs");
const sheetsMod = require("../killrace-sheets-sync.cjs");
const tierMod = require("../killrace-tier.cjs");

const MIN = 60000;

test("Phase 1A E2E 통합: 14명 AI 편성(4인 3팀+식스맨2) → 장애 Half-Open 2m 자동복구 → 속보 → 승급감지 → 시트 4탭 동기화", async () => {
  // 1) 14명 체크인 (우선권 2명 + 고티어 3명 + 오더 3명 + 루키 포함)
  const applicants = [
    { id: "acc1", ign: "GmI_Ace1", bpiTier: "S", games: 20, ar: 1080, formBonus: 0.8, grade: "G", isTeamLeader: true, checkedInAt: 10 },
    { id: "acc2", ign: "GmI_Ace2", bpiTier: "T0", games: 15, ar: 900, formBonus: 0.5, grade: "G", isTeamLeader: true, checkedInAt: 20 },
    { id: "acc3", ign: "GmI_Ace3", bpiTier: "T0", games: 12, ar: 860, formBonus: 0.3, grade: "m", isTeamLeader: true, checkedInAt: 30 },
    { id: "acc4", ign: "GmI_Sub1", bpiTier: "T1", games: 14, ar: 650, formBonus: 0.2, grade: "m", checkedInAt: 40 },
    { id: "acc5", ign: "GmI_Sub2", bpiTier: "T1", games: 11, ar: 620, formBonus: 0.0, grade: "m", checkedInAt: 50 },
    { id: "acc6", ign: "GmI_Sub3", bpiTier: "T2", games: 10, ar: 540, formBonus: 0.1, grade: "m", checkedInAt: 60 },
    { id: "acc7", ign: "GmI_Mid1", bpiTier: "T2", games: 8, ar: 480, grade: "m", checkedInAt: 70 },
    { id: "acc8", ign: "GmI_Mid2", bpiTier: "T3", games: 6, ar: 440, grade: "I", checkedInAt: 80 },
    { id: "acc9", ign: "GmI_Mid3", bpiTier: "T3", games: 5, ar: 360, grade: "I", checkedInAt: 90 },
    { id: "acc10", ign: "GmI_Rook1", bpiTier: "T4", games: 3, ar: 310, grade: "I", checkedInAt: 100 },
    { id: "acc11", ign: "GmI_Wait1", bpiTier: "T4", games: 2, ar: 250, grade: "텟생", checkedInAt: 110 },
    { id: "acc12", ign: "GmI_Wait2", bpiTier: "T4", games: 2, ar: 240, grade: "텟생", checkedInAt: 120 },
    // 지난 회차 식스맨 우선권 보유자 2명 (늦게 체크인해도 정석 로스터 선발)
    { id: "acc13", ign: "GmI_Prio1", bpiTier: "T3", games: 3, ar: 380, grade: "I", checkedInAt: 130, priorityNextRound: true },
    { id: "acc14", ign: "GmI_Prio2", bpiTier: "T4", games: 0, ar: 0, grade: "텟생", checkedInAt: 140, priorityNextRound: true },
  ];

  const balanced = balancer.balanceTeams(applicants);
  assert.equal(balanced.mode, "squad4");
  assert.equal(balanced.teams.length, 3);
  assert.equal(balanced.sixthMen.length, 2);
  assert.equal(balanced.diagnostics.hardRule1Passed, true);
  assert.equal(balanced.diagnostics.hardRule2Passed, true);
  assert.deepEqual(balanced.sixthMen.map((s) => s.ign), ["GmI_Wait1", "GmI_Wait2"]);

  // 2) 라이브 엔진 + 유비서 캐스터 + 구글 시트 미러링(dry-run) 연결
  const EV = { id: 10, name: "10회 무인 GmI 킬내기", start: Date.parse("2026-12-04T12:00:00Z"), end: Date.parse("2026-12-04T14:00:00Z") };
  let clock = EV.start + 10 * MIN;
  const casterEvents = [];
  const sheetSnapshots = [];
  const aggLog = [];
  let savedLive = null;

  const caster = casterMod.createCaster({ dispatch: async (ev) => casterEvents.push(ev), now: () => clock });
  const sheets = sheetsMod.createSheetsSync({ env: {}, now: () => clock }); // env 미설정 안전 dry-run

  const totals = { "1팀": 12, "2팀": 10, "3팀": 8 };
  const rowsByTeam = { "1팀": [], "2팀": [], "3팀": [] };
  const failQueue = [];

  const killrace = {
    currentEvent: async () => EV,
    openEvents: async ({ at, graceMs }) => (at >= EV.start && at <= EV.end + graceMs ? [EV] : []),
    eventById: async () => EV,
    loadConfig: async () => ({ auto: true, liveTokens: { "1팀": "tok1", "2팀": "tok2", "3팀": "tok3" }, boostMode: "seq", boostSeqs: [5, 7], boostMul: 1.5 }),
    loadTeams: async () => balanced.teams.map((t) => ({ name: t.name })),
    aggregate: async (opts) => {
      aggLog.push({ at: clock, ...opts });
      const err = failQueue.shift();
      if (err) throw err;
      return { warn: [] };
    },
    board: async ({ live: lv }) => {
      const st = typeof lv === "function" ? await lv(EV) : lv;
      const sorted = balanced.teams.slice().sort((a, b) => totals[b.name] - totals[a.name]);
      return {
        event: { name: EV.name, start: EV.start, end: EV.end },
        serverNow: clock,
        teams: sorted.map((t, i) => ({
          name: t.name,
          rank: i + 1,
          total: totals[t.name],
          gameScore: totals[t.name],
          bonus: 0,
          games: rowsByTeam[t.name].length || 1,
          kills: Math.floor(totals[t.name] / 2),
          damage: totals[t.name] * 40,
          chickens: rowsByTeam[t.name].filter((r) => r.place === 1).length,
          lastEnd: 0,
          provisional: ((st && st.presses[t.name]) || []).length,
          rows: rowsByTeam[t.name],
        })),
      };
    },
  };

  const live = liveMod.createLive({
    killrace,
    isAdmin: () => false,
    now: () => clock,
    store: {
      load: async () => savedLive,
      save: async (_id, st) => { savedLive = JSON.parse(JSON.stringify(st)); },
    },
    log: { log() {}, warn() {}, error() {} },
    onAfterRun: async ({ ev, board, state, at }) => {
      await caster.onTick({ ev, board, ranks: state.ranks, gains: state.gains, at });
      const syncRes = await sheets.sync({ liveBoard: board });
      sheetSnapshots.push(syncRes);
    },
  });

  const fakeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {} });

  // 초기 정상 틱 (기준선 수립)
  assert.equal(await live.tick(), "ran");
  assert.equal(sheetSnapshots.length, 1);

  // 3) PUBG API 503 장애 3연속 발생 -> Half-Open 전환
  failQueue.push(new Error("503"), new Error("503"), new Error("503"));
  clock += 1 * MIN; assert.equal(await live.tick(), "failed");
  clock += 1 * MIN; assert.equal(await live.tick(), "failed");
  clock += 1 * MIN; assert.equal(await live.tick(), "failed");
  assert.equal(savedLive.run.circuitState, "half_open");
  assert.equal(savedLive.run.notice, liveMod.HALF_OPEN_NOTICE);

  // 장애 중에도 +1킬 잠정 버튼은 정상 작동 + 보드에 안내 문구 노출
  const pressRes = fakeRes();
  await live.postLive({ headers: {}, body: { t: "tok2", delta: 1 }, method: "POST" }, pressRes);
  assert.equal(pressRes.code, 200);
  assert.equal(pressRes.body.count, 1);

  const boardRes = fakeRes();
  await live.getBoard({ headers: {}, query: {}, method: "GET" }, boardRes);
  assert.equal(boardRes.body.apiNotice, liveMod.HALF_OPEN_NOTICE);
  assert.equal(boardRes.body.circuit.state, "half_open");

  // 2분 미만 경과 시 대기(paused), 2분 경과 시 자동 복구 + 소급 집계 + 선두 역전 속보 발화
  clock += 1 * MIN;
  assert.equal(await live.tick(), "paused");

  totals["2팀"] = 54; // 2팀이 5번째 버닝 판 치킨 +44점 폭주로 1위 역전
  rowsByTeam["2팀"].push({ seq: 5, matchId: "m5", boost: 1.5, kills: 15, place: 1, score: 44, penalty: 1 });
  clock += 1 * MIN; // 3번째 실패로부터 정확히 2분 경과
  assert.equal(await live.tick(), "ran");
  assert.equal(savedLive.run.circuitState, "closed");
  assert.equal(savedLive.run.notice, null);
  assert.equal(aggLog.at(-1).retroactive, true);
  assert.deepEqual(aggLog.at(-1).window, { start: EV.start, end: EV.end });
  assert.equal(casterEvents.length, 1);
  assert.equal(casterEvents[0].trigger, "lead_change");
  assert.equal(casterEvents[0].data.leader, "2팀");

  // 4) 회차 종료 → 7단계 티어 배치 완료 & 승급 감지 → 최종 우승 요약 + 4탭 시트 최종 스냅샷
  const prevCareer = [
    { key: "k_rook1", ign: "GmI_Rook1", games: 3, kills: 4, damage: 720, teamTopKills: 1 },
    { key: "k_ace3", ign: "GmI_Ace3", games: 9, kills: 27, damage: 3800, teamTopKills: 5 },
  ];
  const nextCareer = [
    { key: "k_rook1", ign: "GmI_Rook1", games: 5, kills: 11, damage: 1850, teamTopKills: 2 }, // 첫 4판 배치 완료 -> GOLD VANGUARD
    { key: "k_ace3", ign: "GmI_Ace3", games: 11, kills: 36, damage: 4950, teamTopKills: 6 },  // PLATINUM -> MASTER APEX 승급
  ];
  const promotions = tierMod.detectTierPromotions(prevCareer, nextCareer);
  assert.equal(promotions.length, 2);
  assert.equal(promotions.some((p) => p.ign === "GmI_Rook1" && p.isPlacementComplete), true);
  assert.equal(promotions.some((p) => p.ign === "GmI_Ace3" && p.isTierUp && p.toTier.code === "MASTER APEX"), true);

  clock = EV.end + 45 * MIN;
  const finalBoard = await killrace.board({ live: savedLive });
  const finRes = await caster.onTick({
    ev: EV,
    ended: true,
    board: finalBoard,
    players: [
      { ign: "GmI_Ace2", team: "2팀", slot: 1, grade: "G", kills: 21, damage: 2600 },
      { ign: "GmI_Rook1", team: "2팀", slot: 4, grade: "I", kills: 7, damage: 1130 },
    ],
    promotions,
    at: clock,
  });
  assert.equal(finRes.emitted, true);
  assert.equal(finRes.event.trigger, "final_summary");
  assert.equal(finRes.event.data.promotions.length, 2);

  const finalSheet = await sheets.sync({
    liveBoard: finalBoard,
    matchLedger: [{ eventId: EV.id, eventName: EV.name, teamName: "2팀", seq: 5, matchId: "m5", map: "에란겔", startedAt: EV.start + 60 * MIN, place: 1, kills: 15, damage: 2100, penalty: 1, boost: 1.5, score: 44, members: [] }],
    careerTiers: nextCareer,
    hallOfFame: [{
      eventId: EV.id, eventName: EV.name, eventDate: "2026-12-04",
      winnerTeam: finRes.event.data.winner.name, winnerScore: finRes.event.data.winner.total,
      overallMvp: finRes.event.data.mvp.overall, rookieMvp: finRes.event.data.mvp.rookie,
      promotions, rewardStatus: "자동산정완료",
    }],
  });
  assert.equal(finalSheet.ok, true);
  assert.equal(finalSheet.dryRun, true);
  assert.equal(finalSheet.tabCount, 4);
});
