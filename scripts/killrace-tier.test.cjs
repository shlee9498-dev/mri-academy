"use strict";
// killrace-tier.cjs 단위 시험 — 7단계 티어 사다리 · AR 계산 · 현역 TOP 3 챌린저 · 배치 완료/승급 감지 · 커리어/라이브 연동 export
const test = require("node:test");
const assert = require("node:assert/strict");
const tierMod = require("../killrace-tier.cjs");
const careerMod = require("../killrace-career.cjs");
const liveMod = require("../killrace-live.cjs");

test("computeAR: (KPG * 140) + (DPG * 1.15) + (팀내킬1등률 * 120) 정본 계산", () => {
  // KPG=3.0 -> 420, DPG=400 -> 460, topRate=0.5 -> 60 => 940
  assert.equal(tierMod.computeAR({ killsPerGame: 3.0, damagePerGame: 400, teamTopKillRate: 0.5 }), 940);
  // killrace-career.cjs 출력 형태 호환
  assert.equal(tierMod.computeAR({ games: 10, kills: 20, damage: 3000, teamTopKills: 4 }), 2 * 140 + 300 * 1.15 + 0.4 * 120);
  // 0판 방어
  assert.equal(tierMod.computeAR({ games: 0, kills: 0, damage: 0, teamTopKills: 0 }), 0);
});

test("7단계 티어 경계값: IRON ROOKIE ~ CHALLENGER:SURVIVOR 전 구간 정확 매핑 및 판수 게이트", () => {
  assert.equal(tierMod.classifyTier({ games: 0, ar: 500 }).code, "UNRANKED");
  assert.equal(tierMod.classifyTier({ games: 1, ar: 900 }).code, "IRON ROOKIE");
  assert.equal(tierMod.classifyTier({ games: 3, ar: 1200 }).code, "IRON ROOKIE");
  assert.equal(tierMod.classifyTier({ games: 3, ar: 1200 }).gamesToPlacement, 1);

  assert.equal(tierMod.classifyTier({ games: 4, ar: 319.9 }).code, "BRONZE/SILVER STRIKER");
  assert.equal(tierMod.classifyTier({ games: 4, ar: 320 }).code, "GOLD VANGUARD");
  // 판수 미달(5판 < 6판)이면 AR이 높아도 GOLD VANGUARD 상한 유지
  assert.equal(tierMod.classifyTier({ games: 5, ar: 700 }).code, "GOLD VANGUARD");

  assert.equal(tierMod.classifyTier({ games: 6, ar: 450 }).code, "PLATINUM GUARD");
  // 판수 미달(9판 < 10판)이면 AR이 높아도 PLATINUM GUARD 상한 유지
  assert.equal(tierMod.classifyTier({ games: 9, ar: 1100 }).code, "PLATINUM GUARD");

  assert.equal(tierMod.classifyTier({ games: 10, ar: 600 }).code, "DIAMOND PHANTOM");
  assert.equal(tierMod.classifyTier({ games: 10, ar: 799.9 }).code, "DIAMOND PHANTOM");
  assert.equal(tierMod.classifyTier({ games: 10, ar: 800 }).code, "MASTER APEX");
  assert.equal(tierMod.classifyTier({ games: 10, ar: 1049.9 }).code, "MASTER APEX");
  assert.equal(tierMod.classifyTier({ games: 10, ar: 1100, isTop3Active: false }).code, "MASTER APEX");
  assert.equal(tierMod.classifyTier({ games: 10, ar: 1050, isTop3Active: true }).code, "CHALLENGER:SURVIVOR");
});

test("assignTiers: CHALLENGER:SURVIVOR는 현역 TOP 3(10판+ & AR>=1050) 한정 · 4위 및 휴면자는 MASTER APEX", () => {
  const players = [
    { key: "p1", ign: "Top1", games: 20, ar: 1300, active: true },
    { key: "p2", ign: "Retired", games: 30, ar: 1400, active: false }, // 비현역은 TOP 3 제외
    { key: "p3", ign: "Top2", games: 15, ar: 1200, active: true },
    { key: "p4", ign: "Top3", games: 12, ar: 1060, active: true },
    { key: "p5", ign: "Fourth", games: 25, ar: 1055, active: true },    // 현역 4위 -> MASTER APEX
    { key: "p6", ign: "LowGames", games: 9, ar: 1250, active: true },  // 10판 미만 -> PLATINUM GUARD
  ];
  const res = tierMod.assignTiers(players);
  const byKey = Object.fromEntries(res.map((p) => [p.key, p]));

  assert.equal(byKey.p1.tier.code, "CHALLENGER:SURVIVOR");
  assert.equal(byKey.p1.tier.challengerRank, 1);
  assert.equal(byKey.p3.tier.code, "CHALLENGER:SURVIVOR");
  assert.equal(byKey.p3.tier.challengerRank, 2);
  assert.equal(byKey.p4.tier.code, "CHALLENGER:SURVIVOR");
  assert.equal(byKey.p4.tier.challengerRank, 3);

  assert.equal(byKey.p2.tier.code, "MASTER APEX");
  assert.equal(byKey.p5.tier.code, "MASTER APEX");
  assert.equal(byKey.p6.tier.code, "PLATINUM GUARD");
});

test("detectTierPromotions: 첫 4판 배치 완료 및 티어 상승 감지 · 유지/강등은 제외", () => {
  const prev = [
    { key: "rookie", ign: "GmI_Rookie", games: 3, ar: 360 },        // IRON ROOKIE
    { key: "climber", ign: "GmI_Climber", games: 9, ar: 620 },      // PLATINUM GUARD
    { key: "steady", ign: "GmI_Steady", games: 12, ar: 650 },       // DIAMOND PHANTOM
    { key: "dropper", ign: "GmI_Dropper", games: 12, ar: 820 },     // MASTER APEX
  ];
  const next = [
    { key: "rookie", ign: "GmI_Rookie", games: 4, ar: 350 },        // 배치 완료 -> GOLD VANGUARD
    { key: "brandnew", ign: "GmI_BrandNew", games: 4, ar: 280 },    // 신규 4판 배치 완료 -> BRONZE/SILVER STRIKER
    { key: "climber", ign: "GmI_Climber", games: 10, ar: 640 },     // PLATINUM -> DIAMOND 승급
    { key: "steady", ign: "GmI_Steady", games: 14, ar: 670 },       // 유지
    { key: "dropper", ign: "GmI_Dropper", games: 14, ar: 750 },     // 강등(이벤트 제외)
  ];

  const events = tierMod.detectTierPromotions(prev, next);
  assert.equal(events.length, 3);
  const byKey = Object.fromEntries(events.map((e) => [e.key, e]));

  // 1) 정식 티어 상승
  assert.equal(byKey.climber.isPlacementComplete, false);
  assert.equal(byKey.climber.isTierUp, true);
  assert.equal(byKey.climber.fromTier.code, "PLATINUM GUARD");
  assert.equal(byKey.climber.toTier.code, "DIAMOND PHANTOM");
  assert.equal(byKey.climber.motionCue.durationSec, 4.5);

  // 2) 3판 -> 4판 배치 완료
  assert.equal(byKey.rookie.isPlacementComplete, true);
  assert.equal(byKey.rookie.fromTier.code, "IRON ROOKIE");
  assert.equal(byKey.rookie.toTier.code, "GOLD VANGUARD");

  // 3) 0판(미존재) -> 4판 당일 배치 완료
  assert.equal(byKey.brandnew.isPlacementComplete, true);
  assert.equal(byKey.brandnew.fromTier.code, "UNRANKED");
  assert.equal(byKey.brandnew.toTier.code, "BRONZE/SILVER STRIKER");
});

test("커리어 · 라이브 모듈 티어 연동 export 확인", () => {
  assert.equal(careerMod.tier.TIERS_7.length, 7);
  assert.equal(liveMod.tier.TIERS_7.length, 7);
  const enriched = careerMod.enrichCareerWithTiers([
    { key: "k1", ign: "GmI_One", games: 10, kills: 30, damage: 4500, killsPerGame: 3.0, damagePerGame: 450, teamTopKills: 5 },
  ]);
  assert.equal(enriched[0].tier.code, "MASTER APEX");
});
