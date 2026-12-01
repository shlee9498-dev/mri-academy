"use strict";
// killrace-caster.cjs 단위 시험 — 5대 트리거(선두역전 · 버닝대박/대참사 · 루키맹활약 · 마감15분전 · 최종우승/승급) · 3분 쿨다운 · dispatch 주입
const test = require("node:test");
const assert = require("node:assert/strict");
const casterMod = require("../killrace-caster.cjs");

const MIN = 60000;
const EV = { id: 10, name: "10회 무인 GmI 킬내기", start: Date.parse("2026-12-04T12:00:00Z"), end: Date.parse("2026-12-04T14:00:00Z") };

test("트리거 1: 선두 역전(lead_change) 감지 및 3분(180,000ms) 쿨다운 준수", async () => {
  const sent = [];
  let clock = EV.start + 30 * MIN;
  const caster = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });

  const board = {
    teams: [
      { name: "2팀", rank: 1, total: 58, rows: [{ seq: 3, place: 1, score: 28 }] },
      { name: "1팀", rank: 2, total: 55, rows: [] },
    ],
  };
  const r1 = await caster.onTick({
    ev: EV,
    board,
    ranks: { prev: { "1팀": 1, "2팀": 2 }, cur: { "2팀": 1, "1팀": 2 } },
    gains: [{ team: "2팀", delta: 28, at: clock }],
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.emitted, true);
  assert.equal(r1.dispatched, true);
  assert.equal(r1.event.trigger, "lead_change");
  assert.equal(r1.event.data.gap, 3);
  assert.match(r1.event.message, /2팀/);
  assert.match(r1.event.message, /\+28점/);
  assert.match(r1.event.message, /3점/);
  assert.equal(sent.length, 1);

  // 2분 59초 뒤 다시 역전 -> 쿨다운(3분)으로 차단
  clock += 179 * 1000;
  const r2 = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "1팀", rank: 1, total: 70, rows: [] }, { name: "2팀", rank: 2, total: 58, rows: [] }] },
    ranks: { prev: { "2팀": 1, "1팀": 2 }, cur: { "1팀": 1, "2팀": 2 } },
    gains: [{ team: "1팀", delta: 15, at: clock }],
  });
  assert.equal(r2.emitted, false);
  assert.equal(r2.reason, "cooldown");
  assert.equal(r2.remainingMs, 1000);
  assert.equal(sent.length, 1);

  // 1초 더 경과(총 3분) -> 정상 송출
  clock += 1000;
  const r3 = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "1팀", rank: 1, total: 70, rows: [] }, { name: "2팀", rank: 2, total: 58, rows: [] }] },
    ranks: { prev: { "2팀": 1, "1팀": 2 }, cur: { "1팀": 1, "2팀": 2 } },
    gains: [{ team: "1팀", delta: 15, at: clock }],
  });
  assert.equal(r3.emitted, true);
  assert.equal(sent.length, 2);
});

test("트리거 2: 버닝 판(5·7번째 판) 대박 및 대참사 감지 + 중복 발화 방지", async () => {
  const sent = [];
  let clock = EV.start + 60 * MIN;
  const caster = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });

  // 5번째 버닝 판 대박 (+42점)
  const r1 = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "3팀", rank: 1, total: 90, rows: [{ seq: 5, matchId: "m5", boost: 1.5, kills: 16, place: 1, score: 42 }] }] },
    ranks: { prev: {}, cur: { "3팀": 1 } },
  });
  assert.equal(r1.emitted, true);
  assert.equal(r1.event.trigger, "burning_swing");
  assert.equal(r1.event.data.kind, "jackpot");
  assert.match(r1.event.message, /5번째 1\.5배 버닝 판/);
  assert.match(r1.event.message, /\+42점/);

  // 쿨다운 지나도 같은 매치는 중복 발화 안 함
  clock += 4 * MIN;
  const dup = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "3팀", rank: 1, total: 90, rows: [{ seq: 5, matchId: "m5", boost: 1.5, kills: 16, place: 1, score: 42 }] }] },
    ranks: { prev: {}, cur: { "3팀": 1 } },
  });
  assert.equal(dup.emitted, false);
  assert.equal(dup.reason, "no_trigger");

  // 7번째 버닝 판 대참사 (늦은 부활 -10점)
  const r2 = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "2팀", rank: 2, total: 40, rows: [{ seq: 7, matchId: "m7", boost: 1.5, kills: 2, place: 12, score: -10, reviveOut: true }] }] },
    ranks: { prev: {}, cur: { "2팀": 2 } },
  });
  assert.equal(r2.emitted, true);
  assert.equal(r2.event.trigger, "burning_swing");
  assert.equal(r2.event.data.kind, "disaster");
  assert.match(r2.event.message, /7번째/);
  assert.match(r2.event.message, /-10점/);
});

test("트리거 3: 루키 맹활약(4번 슬롯 / I등급 고킬·고딜) 감지", async () => {
  let clock = EV.start + 45 * MIN;
  const caster = casterMod.createCaster({ now: () => clock }); // dispatch 미주입 -> dry-run 안전 동작

  const r = await caster.onTick({
    ev: EV,
    board: { teams: [] },
    recentPlayerStats: [
      { team: "1팀", ign: "GmI_Ace", slot: 1, grade: "G", kills: 8, damage: 900, seq: 2 },        // 고티어 -> 루키 아님
      { team: "2팀", ign: "GmI_NewStar", slot: 4, grade: "I", kills: 5, damage: 680, seq: 2 },    // 4번 슬롯 I등급 루키
    ],
  });
  assert.equal(r.ok, true);
  assert.equal(r.emitted, true);
  assert.equal(r.dispatched, false);
  assert.equal(r.event.trigger, "rookie_carry");
  assert.equal(r.event.data.ign, "GmI_NewStar");
  assert.match(r.event.message, /4번 슬롯 I등급/);
  assert.match(r.event.message, /5킬 680딜/);
});

test("트리거 4: 마감 15분 전 역전 필요 킬/점수 계산기(closing_15m_calc)", async () => {
  const sent = [];
  let clock = EV.end - 14 * MIN; // 마감 14분 전
  const caster = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });

  const r = await caster.onTick({
    ev: EV,
    board: {
      teams: [
        { name: "1팀", rank: 1, total: 100 },
        { name: "2팀", rank: 2, total: 86, nextBoost: true }, // 14점 차 -> 역전 15점 필요 -> 치킨(8) 기준 7킬
      ],
    },
  });
  assert.equal(r.emitted, true);
  assert.equal(r.event.trigger, "closing_15m_calc");
  assert.equal(r.event.data.gap, 14);
  assert.equal(r.event.data.needPoints, 15);
  assert.equal(r.event.data.needKillsWithChicken, 7);
  assert.equal(r.event.data.nextBoost, true);
  assert.equal(r.event.data.burningBaseNeeded, 10);
  assert.equal(r.event.data.burningKillsWithChicken, 2);
  assert.match(r.event.message, /7킬/);
  assert.match(r.event.message, /22시 59분/);

  // 같은 회차에서 1회만 발송
  clock += 5 * MIN;
  const r2 = await caster.onTick({
    ev: EV,
    board: { teams: [{ name: "1팀", rank: 1, total: 100 }, { name: "2팀", rank: 2, total: 86 }] },
  });
  assert.equal(r2.emitted, false);
});

test("트리거 5: 최종 우승 & 승급 발표(final_summary) — 쿨다운 우회 · 1회 한정 · 상태 직렬화 복원", async () => {
  const sent = [];
  let clock = EV.end - 10 * MIN;
  const caster = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });

  // 마감 15분 전 먼저 발송
  await caster.onTick({ ev: EV, board: { teams: [{ name: "만두팀", rank: 1, total: 162 }, { name: "2팀", rank: 2, total: 140 }] } });
  assert.equal(sent.length, 1);

  // 1분 뒤(쿨다운 중) 경기 종료 -> final_summary는 쿨다운 우회하여 즉시 발송
  clock += 1 * MIN;
  const rFin = await caster.onTick({
    ev: EV,
    ended: true,
    board: { teams: [{ name: "만두팀", rank: 1, total: 162, kills: 60, chickens: 3, games: 7 }, { name: "2팀", rank: 2, total: 140, kills: 48, chickens: 1, games: 7 }] },
    players: [
      { ign: "GmI_RED", team: "만두팀", slot: 1, grade: "G", kills: 27, damage: 3100 },
      { ign: "GmI_Sprout", team: "2팀", slot: 4, grade: "I", kills: 11, damage: 1450 },
    ],
    promotions: [
      { ign: "GmI_Sprout", isPlacementComplete: true, fromTier: { code: "IRON ROOKIE" }, toTier: { code: "GOLD VANGUARD" }, motionCue: { durationSec: 4.5, template: "promotion-overlay" } },
    ],
  });
  assert.equal(rFin.emitted, true);
  assert.equal(rFin.event.trigger, "final_summary");
  assert.equal(rFin.event.data.winner.name, "만두팀");
  assert.equal(rFin.event.data.mvp.overall.ign, "GmI_RED");
  assert.equal(rFin.event.data.mvp.rookie.ign, "GmI_Sprout");
  assert.equal(rFin.event.data.promotions.length, 1);
  assert.equal(rFin.event.data.assets.posterRequested, true);
  assert.match(rFin.event.message, /만두팀/);
  assert.match(rFin.event.message, /GOLD VANGUARD/);

  // 상태 직렬화 -> 새 인스턴스 복원 시 finalSent 보존(중복 발표 차단)
  const snapshot = caster.getState(EV.id);
  const restored = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });
  restored.loadState(EV.id, snapshot);
  const dup = await restored.onTick({ ev: EV, ended: true, board: { teams: [] } });
  assert.equal(dup.emitted, false);
});

test("회귀: 선두 역전 1회 발화 후 동일 선두 유지 중 반복 evaluate() 재발화 0건 · 하위 트리거 기아 없음 · 신규 선두 역전 시 재발화", async () => {
  const sent = [];
  let clock = EV.start + 20 * MIN;
  const caster = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });

  // 1) 2팀이 1팀을 제치고 1위 등극 (killrace-live afterRun()이 이후 순위 변동 없을 때 같은 prev/cur/at을 유지하는 상황 재현)
  const rankAt1 = clock;
  const stickyRanks = { prev: { "1팀": 1, "2팀": 2, "3팀": 3 }, cur: { "2팀": 1, "1팀": 2, "3팀": 3 }, at: rankAt1 };
  const board1 = {
    teams: [
      { name: "2팀", rank: 1, total: 42, rows: [{ seq: 2, place: 1, score: 22 }] },
      { name: "1팀", rank: 2, total: 38, rows: [] },
      { name: "3팀", rank: 3, total: 20, rows: [] },
    ],
  };

  const r1 = await caster.evaluate({ ev: EV, board: board1, ranks: stickyRanks, gains: [{ team: "2팀", delta: 22, at: clock }] });
  assert.equal(r1.emitted, true);
  assert.equal(r1.event.trigger, "lead_change");
  assert.equal(r1.event.data.leader, "2팀");
  assert.equal(sent.length, 1);

  // 2) 3분+ 경과 후 동일한 ranks.prev -> cur 상태로 반복 호출 → 재발화 0건
  clock += 4 * MIN;
  const rRepeat1 = await caster.evaluate({ ev: EV, board: board1, ranks: stickyRanks, gains: [] });
  assert.equal(rRepeat1.emitted, false);
  assert.equal(rRepeat1.reason, "no_trigger");

  clock += 4 * MIN;
  const rRepeat2 = await caster.evaluate({ ev: EV, board: board1, ranks: stickyRanks, gains: [] });
  assert.equal(rRepeat2.emitted, false);
  assert.equal(sent.length, 1);

  // 3) 동일 선두 유지 상태에서 하위 트리거(버닝 대박 · 루키 맹활약)가 선두 역전에 기아되지 않고 정상 발화
  clock += 4 * MIN;
  const boardWithBurning = {
    teams: [
      { name: "2팀", rank: 1, total: 42, rows: [] },
      { name: "1팀", rank: 2, total: 38, rows: [] },
      { name: "3팀", rank: 3, total: 35, rows: [{ seq: 5, matchId: "m5-burn", boost: 1.5, kills: 12, place: 1, score: 32 }] },
    ],
  };
  const rBurn = await caster.evaluate({ ev: EV, board: boardWithBurning, ranks: stickyRanks, gains: [] });
  assert.equal(rBurn.emitted, true);
  assert.equal(rBurn.event.trigger, "burning_swing");

  clock += 4 * MIN;
  const rRookie = await caster.evaluate({
    ev: EV,
    board: board1,
    ranks: stickyRanks,
    recentPlayerStats: [{ team: "3팀", ign: "GmI_Sprout", slot: 4, grade: "I", kills: 5, damage: 640, seq: 6 }],
  });
  assert.equal(rRookie.emitted, true);
  assert.equal(rRookie.event.trigger, "rookie_carry");

  // 4) 직렬화/복원 후에도 lastLeader("2팀") 유지되어 동일 선두 재발화 차단
  const saved = caster.getState(EV.id);
  assert.equal(saved.lastLeader, "2팀");
  const restored = casterMod.createCaster({ dispatch: async (ev) => sent.push(ev), now: () => clock });
  restored.loadState(EV.id, saved);
  clock += 4 * MIN;
  assert.equal((await restored.evaluate({ ev: EV, board: board1, ranks: stickyRanks })).emitted, false);

  // 5) 이후 진짜 새로운 선두(3팀)로 역전 시 정상 재발화, 그 뒤 다시 2팀이 재역전해도 정상 발화
  clock += 4 * MIN;
  const ranks3 = { prev: { "2팀": 1, "1팀": 2, "3팀": 3 }, cur: { "3팀": 1, "2팀": 2, "1팀": 3 }, at: clock };
  const board3 = {
    teams: [
      { name: "3팀", rank: 1, total: 68, rows: [] },
      { name: "2팀", rank: 2, total: 60, rows: [] },
      { name: "1팀", rank: 3, total: 45, rows: [] },
    ],
  };
  const rNewLead = await restored.evaluate({ ev: EV, board: board3, ranks: ranks3, gains: [{ team: "3팀", delta: 33, at: clock }] });
  assert.equal(rNewLead.emitted, true);
  assert.equal(rNewLead.event.trigger, "lead_change");
  assert.equal(rNewLead.event.data.leader, "3팀");

  clock += 4 * MIN;
  const ranks2Again = { prev: { "3팀": 1, "2팀": 2, "1팀": 3 }, cur: { "2팀": 1, "3팀": 2, "1팀": 3 }, at: clock };
  const board2Again = {
    teams: [
      { name: "2팀", rank: 1, total: 75, rows: [] },
      { name: "3팀", rank: 2, total: 68, rows: [] },
      { name: "1팀", rank: 3, total: 45, rows: [] },
    ],
  };
  const rReclaim = await restored.evaluate({ ev: EV, board: board2Again, ranks: ranks2Again, gains: [{ team: "2팀", delta: 15, at: clock }] });
  assert.equal(rReclaim.emitted, true);
  assert.equal(rReclaim.event.trigger, "lead_change");
  assert.equal(rReclaim.event.data.leader, "2팀");
});
