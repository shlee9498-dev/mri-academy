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

// ═══════════════ 정본 개인점수 1~9T 상대평가 티어 엔진 (2026-12-12 오너 확정) ═══════════════

test("개인점수 공식: own_kills + own_damage/100 만 반영 · 팀딜 · 치킨 · 사망감점 영향 0%", () => {
  const autoMod = require("../killrace-auto.cjs");
  const base = { ign: "GmI_Solo", games: 10, kills: 20, damage: 3000 };
  const withTeamNoise = {
    ign: "GmI_Carried",
    games: 10,
    kills: 20,
    damage: 3000,
    teamDamage: 18000,
    teamKills: 95,
    chickens: 8,
    deaths: 10,
    deathPenalty: 40,
    ptsPerGame: 99.9, // 옛 치킨/팀점수 포함 필드가 들어와도 무시하고 개인점수 재계산
  };
  const s1 = tierMod.computePersonalScore(base);
  const s2 = tierMod.computePersonalScore(withTeamNoise);
  assert.equal(s1.personalScore, 5.0); // 2.0 + 300/100
  assert.equal(s2.personalScore, 5.0);
  assert.equal(s1.killsPerGame, 2.0);
  assert.equal(s1.avgDmg, 300);

  // 치킨을 10번 먹은 저딜 선수 vs 치킨 0번 고딜 선수 — 치킨 보너스는 티어에 영향 0%
  const ranked = autoMod.computeRelativeTiers([
    { ign: "LowDmgManyChickens", games: 10, kills: 6, damage: 1060, chickens: 10, teamDamage: 25000, deaths: 0 },
    { ign: "HighDmgNoChickens", games: 10, kills: 25, damage: 3500, chickens: 0, teamDamage: 3500, deaths: 10 },
  ]);
  assert.equal(ranked[0].ign, "HighDmgNoChickens");
  assert.equal(ranked[0].personalScore, 6.0);
  assert.equal(ranked[0].tier, 1);
  assert.equal(ranked[1].ign, "LowDmgManyChickens");
  assert.equal(ranked[1].personalScore, 1.66);
  assert.equal(ranked[1].tier, 9);
});

test("수능형 1~9T 상대평가 백분위 분포 (4 / 11 / 23 / 40 / 60 / 77 / 89 / 96 / 100%)", () => {
  const players = Array.from({ length: 101 }, (_, i) => ({
    ign: `Player_${String(i + 1).padStart(3, "0")}`,
    games: 15,
    kills: 15 * (100 - i) * 0.05,
    damage: 15 * (100 - i) * 6,
  }));
  const table = tierMod.computeOfficialTierTable(players);
  assert.equal(table.length, 101);
  // N=101 → rankIdx / 100 === 정확히 0.00, 0.01, ..., 1.00
  assert.equal(table[0].tier, 1);   // 0% -> 1T 챌린저
  assert.equal(table[4].tier, 1);   // 4% -> 1T 챌린저
  assert.equal(table[5].tier, 2);   // 5% -> 2T 그랜드마스터
  assert.equal(table[11].tier, 2);  // 11% -> 2T
  assert.equal(table[12].tier, 3);  // 12% -> 3T 마스터
  assert.equal(table[23].tier, 3);  // 23% -> 3T
  assert.equal(table[24].tier, 4);  // 24% -> 4T 다이아
  assert.equal(table[40].tier, 4);  // 40% -> 4T
  assert.equal(table[41].tier, 5);  // 41% -> 5T 에메랄드
  assert.equal(table[60].tier, 5);  // 60% -> 5T
  assert.equal(table[61].tier, 6);  // 61% -> 6T 플래티넘
  assert.equal(table[77].tier, 6);  // 77% -> 6T
  assert.equal(table[78].tier, 7);  // 78% -> 7T 골드
  assert.equal(table[89].tier, 7);  // 89% -> 7T
  assert.equal(table[90].tier, 8);  // 90% -> 8T 실버
  assert.equal(table[96].tier, 8);  // 96% -> 8T
  assert.equal(table[97].tier, 9);  // 97% -> 9T 브론즈
  assert.equal(table[100].tier, 9); // 100% -> 9T 브론즈
  assert.equal(table[0].tierLabel, "챌린저");
  assert.equal(table[100].tierLabel, "브론즈");
});

test("10판 미만 경쟁전 블렌딩: 카마(~106딜 · 26판) vs 뿌뿌(경쟁전 마스터 ~400딜 · <10판) 정확 산정", () => {
  const VIS = require("../pubg-app-visuals.js");
  // 현실적 20인 로스터 시뮬레이션 (고티어 ~ 저티어 + 카마 + 뿌뿌 + 첫참가)
  const pool = [
    { ign: "Ace1", games: 30, kills: 120, damage: 14400 },               // ps = 8.80
    { ign: "Ace2", games: 25, kills: 85, damage: 11250 },                // ps = 7.90
    { ign: "Ace3", games: 20, kills: 58, damage: 8000 },                 // ps = 6.90
    { ign: "Mid1", games: 20, kills: 44, damage: 6400 },                 // ps = 5.40
    { ign: "Mid2", games: 20, kills: 36, damage: 5600 },                 // ps = 4.60
    { ign: "Mid3", games: 20, kills: 32, damage: 5000 },                 // ps = 4.10
    { ign: "Mid4", games: 20, kills: 28, damage: 4600 },                 // ps = 3.70
    { ign: "Mid5", games: 20, kills: 26, damage: 4200 },                 // ps = 3.40
    { ign: "Mid6", games: 20, kills: 24, damage: 3800 },                 // ps = 3.10
    { ign: "Mid7", games: 20, kills: 22, damage: 3600 },                 // ps = 2.90
    { ign: "Mid8", games: 20, kills: 20, damage: 3400 },                 // ps = 2.70
    { ign: "Mid9", games: 20, kills: 18, damage: 3200 },                 // ps = 2.50
    { ign: "Low1", games: 20, kills: 16, damage: 2800 },                 // ps = 2.20
    { ign: "Low2", games: 20, kills: 14, damage: 2600 },                 // ps = 2.00
    { ign: "Low3", games: 20, kills: 12, damage: 2400 },                 // ps = 1.80
    { ign: "Low4", games: 20, kills: 8, damage: 1800 },                  // ps = 1.30
    { ign: "Low5", games: 20, kills: 6, damage: 1400 },                  // ps = 1.00
    // 카마(Gmi_brw): 26판 >= 10판, 평딜 106, 판당 0.65킬, 팀 치킨 8회 노이즈
    { ign: "Gmi_brw", discordName: "카마", games: 26, kills: 17, damage: 2749, chickens: 8, teamDamage: 30000 },
    // 뿌뿌(GmI_bbubbu): 킬내기 3판(<10판) + 경쟁전 마스터 평딜 400 · 평균 2.5킬
    {
      ign: "GmI_bbubbu",
      discordName: "뿌뿌",
      games: 3,
      kills: 6,
      damage: 900, // killrace personalScore = 2.0 + 3.0 = 5.0
      rankedStats: { tier: "Master", roundsPlayed: 80, avgDamage: 400, avgKills: 2.5, bestRp: 3550 },
    },
    // 첫참가: 킬내기 0판 + 경쟁전 없음
    { ign: "GmI_BrandNew", discordName: "신입", games: 0, kills: 0, damage: 0 },
  ];

  const table = tierMod.computeOfficialTierTable(pool);
  const byIgn = Object.fromEntries(table.map((p) => [p.ign, p]));

  // 카마: 26판(100% 킬내기), 개인점수 1.71 (90%) + 팀점수 4.81 (10%) → 1:9 종합점수 2.02 → 여전히 7~9T (구 4T 거품 제거)
  assert.equal(byIgn.Gmi_brw.blendMode, "killrace_only");
  assert.equal(byIgn.Gmi_brw.killraceWeight, 1);
  assert.equal(byIgn.Gmi_brw.rankedWeight, 0);
  assert.equal(byIgn.Gmi_brw.personalScore, 1.71);
  assert.equal(byIgn.Gmi_brw.teamWeight, 0.1);
  assert.equal(byIgn.Gmi_brw.personalWeight, 0.9);
  assert.ok(byIgn.Gmi_brw.teamScore > 0);
  assert.equal(byIgn.Gmi_brw.combinedScore, 2.02);
  assert.equal(byIgn.Gmi_brw.finalScore, 2.02);
  assert.equal(byIgn.Gmi_brw.provisional, false);
  assert.ok(byIgn.Gmi_brw.tier >= 7 && byIgn.Gmi_brw.tier <= 9, `카마 티어는 7~9T 범위여야 함 (실제 ${byIgn.Gmi_brw.tier}T)`);

  // 뿌뿌: 3판(<=5판 잠정, <10판 블렌딩) → 킬내기(0.3 × 5.0 = 1.50) + 경쟁전 마스터(0.7 × (2.5 + 4.0 + 0.8) = 5.11) = 6.61 → 상위 2~3T
  assert.equal(byIgn.GmI_bbubbu.blendMode, "blended");
  assert.equal(byIgn.GmI_bbubbu.provisional, true);
  assert.equal(byIgn.GmI_bbubbu.provisionalLabel, "잠정");
  assert.equal(byIgn.GmI_bbubbu.killraceWeight, 0.3);
  assert.equal(byIgn.GmI_bbubbu.rankedWeight, 0.7);
  assert.equal(byIgn.GmI_bbubbu.rankedScore, 7.3);
  assert.equal(byIgn.GmI_bbubbu.finalScore, 6.61);
  assert.ok(byIgn.GmI_bbubbu.tier >= 1 && byIgn.GmI_bbubbu.tier <= 3, `뿌뿌 티어는 1~3T 상위권이어야 함 (실제 ${byIgn.GmI_bbubbu.tier}T)`);

  // 첫참가: tier null · tierLabel "첫참가" · 상대평가 모수(19명)에서 제외
  assert.equal(byIgn.GmI_BrandNew.isFirstParticipation, true);
  assert.equal(byIgn.GmI_BrandNew.tier, null);
  assert.equal(byIgn.GmI_BrandNew.tierLabel, "첫참가");
  assert.equal(byIgn.GmI_BrandNew.rank, null);
  assert.equal(byIgn.GmI_BrandNew.percentile, null);
  assert.equal(byIgn.GmI_BrandNew.finalScore, null);

  // 첫참가 20명을 더 추가해도 기존 19명의 순위 · 백분위 · 티어는 1도 변하지 않는다
  const extraFirst = Array.from({ length: 20 }, (_, i) => ({ ign: `First_${i}`, games: 0, kills: 0, damage: 0 }));
  const tableWithManyFirst = tierMod.computeOfficialTierTable([...pool, ...extraFirst]);
  const byIgn2 = Object.fromEntries(tableWithManyFirst.map((p) => [p.ign, p]));
  assert.equal(byIgn2.Gmi_brw.tier, byIgn.Gmi_brw.tier);
  assert.equal(byIgn2.Gmi_brw.percentile, byIgn.Gmi_brw.percentile);
  assert.equal(byIgn2.GmI_bbubbu.tier, byIgn.GmI_bbubbu.tier);
  assert.equal(byIgn2.GmI_bbubbu.finalScore, byIgn.GmI_bbubbu.finalScore);

  // pubg-app-visuals.js 와 순위 · 1~9T · 첫참가 100% 일치 확인
  const vis = VIS.normalizeOfficialCareer({ season: "official", players: pool });
  assert.equal(vis.ok, true);
  assert.equal(vis.firstParticipationCount, 1);
  const visByIgn = Object.fromEntries(vis.players.map((p) => [p.ign, p]));
  assert.equal(visByIgn.Gmi_brw.relativeTier, byIgn.Gmi_brw.tier);
  assert.equal(visByIgn.GmI_bbubbu.relativeTier, byIgn.GmI_bbubbu.tier);
  assert.equal(visByIgn.GmI_BrandNew.isFirstParticipation, true);
  assert.equal(visByIgn.GmI_BrandNew.tierLabel, "첫참가");
});

test("0판 + 경쟁전만 보유 / <10판 경쟁전 미보유 / 첫참가 밸런서 안전 기본값 확인", () => {
  const bal = require("../killrace-balancer.cjs");
  // 0판이지만 경쟁전 마스터 400딜 → ranked_only 로 1~9T 배치
  const table = tierMod.computeOfficialTierTable([
    { ign: "RankedMasterOnly", games: 0, rankedStats: { tier: "Master", roundsPlayed: 50, avgDamage: 400, avgKills: 2.5 } },
    { ign: "LowSampleNoRanked", games: 4, kills: 4, damage: 600 }, // ps = 2.50, ranked 없음
    { ign: "PureFirst", games: 0 },
  ]);
  const byIgn = Object.fromEntries(table.map((p) => [p.ign, p]));
  assert.equal(byIgn.RankedMasterOnly.blendMode, "ranked_only");
  assert.equal(byIgn.RankedMasterOnly.finalScore, 7.3);
  assert.equal(byIgn.RankedMasterOnly.tier, 1);

  assert.equal(byIgn.LowSampleNoRanked.blendMode, "killrace_low_sample");
  assert.equal(byIgn.LowSampleNoRanked.finalScore, 2.5);
  assert.equal(byIgn.LowSampleNoRanked.tier, 9);

  assert.equal(byIgn.PureFirst.isFirstParticipation, true);
  assert.equal(byIgn.PureFirst.tier, null);

  // 밸런서: 첫참가 선수는 clanGradePrior 안전 기본값 사용, 1~9T 선수는 tierToCpsPrior 반영
  const firstCps = bal.computeCPS({ ign: "PureFirst", isFirstParticipation: true, tier: null, grade: "텟생", games: 0 });
  assert.equal(firstCps.bpi, 4.0);
  assert.equal(firstCps.mode, "newbie");
  const tier2Cps = bal.computeCPS({ ign: "GmI_bbubbu", tier: 2, games: 3, grade: "G" });
  assert.equal(tier2Cps.bpi, 10.0);
});

test("회귀 보증: 팀 매치 점수식 · 상금 분배 · 3인 보정 점수 계산은 일절 변경되지 않음", () => {
  const kr = require("../killrace.cjs");
  const cap = require("../killrace-captain.cjs");
  const bal = require("../killrace-balancer.cjs");

  // 1) killrace.cjs 팀 매치 점수: 킬 + floor(딜/100) + 치킨(+8) - 사망감점
  assert.equal(kr._test.baseScore(10, 1550, 1, 4), 10 + 15 + 8 - 4);
  assert.equal(kr._test.finalScore(29, false, 1.5), 44);
  assert.equal(kr._test.finalScore(29, true, 1.5), -10);

  // 2) killrace-balancer.cjs 3인 보정 매치 점수
  const m3 = bal.scoreThreePlayerMatch({ kills: 10, damage: 1000, place: 1, deadSlots: [3] });
  assert.equal(m3.score, Math.round(20 * 1.18) + 8 - 2);

  // 3) killrace-captain.cjs 기여도·달성률 유지 + 상금 0원(벌칙만 유지 · q_1797159)
  const prize = cap.computePrizeSplit({
    team: { goal: 120, members: [{ slot: 1, ign: "A" }, { slot: 2, ign: "B" }] },
    players: [
      { slot: 1, ign: "A", kills: 20, damage: 2000, deaths: 1, quotaPts: 60 },
      { slot: 2, ign: "B", kills: 10, damage: 1000, deaths: 1, quotaPts: 60 },
    ],
    games: [],
    racePenalty: "none",
    prizePoolKrw: 100000,
    prizeSplitMode: "attainment",
  });
  assert.equal(prize.prizePoolKrw, 0);
  assert.equal(prize.members.reduce((s, m) => s + m.prizeKrw, 0), 0);
  assert.ok(prize.members[0].sharePct > prize.members[1].sharePct);
});

test("BLOCKER 3 · Secondary 5: rankedBlended · tierSource · ptsPerGame 전 모드 + 0판 비전투 rankedStats 폴백 + standing 전달", async () => {
  const standingMod = require("../killrace-standing.cjs");
  // Secondary 5: roundsPlayed=0 & avgDamage=0 & avgKills=0 이고 tier="Master" 만 있으면 폴백 6.5 (0.8 아님!)
  const zeroCombatMaster = tierMod.normalizeRankedStats({ tier: "Master", roundsPlayed: 0, avgDamage: 0, avgKills: 0 });
  assert.ok(zeroCombatMaster);
  assert.equal(zeroCombatMaster.rankedScore, 6.5);

  const table = tierMod.computeOfficialTierTable([
    { ign: "FullKr", games: 15, kills: 45, damage: 6000 }, // >=10g killrace_only (7.0)
    { ign: "Blended", games: 4, kills: 8, damage: 1200, rankedStats: { tier: "Master", roundsPlayed: 60, avgDamage: 400, avgKills: 2.5 } }, // 0.4*5 + 0.6*7.3 = 6.38
    { ign: "LowNoRk", games: 5, kills: 10, damage: 1500 }, // <10g no ranked (5.0)
    { ign: "RankedOnly", games: 0, rankedStats: { tier: "Diamond", roundsPlayed: 40, avgDamage: 320, avgKills: 2.0 } }, // 2.0 + 3.2 + 0.5 = 5.7
    { ign: "FirstGuy", games: 0 },
  ]);
  const by = Object.fromEntries(table.map((p) => [p.ign, p]));

  assert.equal(by.FullKr.rankedBlended, false);
  assert.equal(by.FullKr.tierSource, "killrace");
  assert.equal(by.FullKr.ptsPerGame, 7.0);

  assert.equal(by.Blended.rankedBlended, true);
  assert.equal(by.Blended.tierSource, "blended");
  assert.equal(by.Blended.ptsPerGame, 6.38);

  assert.equal(by.LowNoRk.rankedBlended, false);
  assert.equal(by.LowNoRk.tierSource, "killrace");
  assert.equal(by.LowNoRk.ptsPerGame, 5.0);

  assert.equal(by.RankedOnly.rankedBlended, true);
  assert.equal(by.RankedOnly.tierSource, "ranked_only");
  assert.equal(by.RankedOnly.ptsPerGame, 5.7);

  assert.equal(by.FirstGuy.rankedBlended, false);
  assert.equal(by.FirstGuy.tierSource, "first_participation");
  assert.equal(by.FirstGuy.ptsPerGame, 0);

  // killrace-standing.cjs 가 rankedBlended · tierSource · ptsPerGame · blendMode 를 그대로 전달
  const standing = standingMod.createStanding({
    userOf: () => ({ id: "d1" }),
    memberOf: async () => ({ account_id: "account." + "a".repeat(32), ign: "Blended" }),
    tierOf: async () => ({
      found: true, tier: 2, rank: 2, tierIgn: "Blended", via: "self",
      tierLabel: "그랜드마스터", isFirstParticipation: false,
      rankedBlended: true, tierSource: "blended", blendMode: "blended",
      ptsPerGame: 6.38, personalScore: 5.0, finalScore: 6.38,
    }),
    standingOf: async () => ({ rank: null }),
    log: { log() {}, warn() {} },
  });
  const res = { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } };
  await standing.get({}, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.tier.rankedBlended, true);
  assert.equal(res.body.tier.tierSource, "blended");
  assert.equal(res.body.tier.ptsPerGame, 6.38);
});

test("1:9 공식(team1_personal9_v1) · 봇 킬/딜 엄격 제외 · 한 칸 승급 제한(oneTierStepLimit) · 잠정(<=5판) · 스위치 정규화", () => {
  assert.equal(tierMod.FORMULA_VERSION, "team1_personal9_v1");
  assert.equal(tierMod.TEAM_SCORE_WEIGHT, 0.1);
  assert.equal(tierMod.PERSONAL_SCORE_WEIGHT, 0.9);
  assert.equal(tierMod.PROVISIONAL_MAX_GAMES, 5);

  // 1) 봇 킬 · 봇 딜 엄격 제외
  const ps = tierMod.computePersonalScore({ games: 5, kills: 20, damage: 2500, botKills: 10, botDmg: 1000 });
  assert.equal(ps.kills, 10);
  assert.equal(ps.damage, 1500);
  assert.equal(ps.killsPerGame, 2.0);
  assert.equal(ps.avgDmg, 300);
  assert.equal(ps.personalScore, 5.0);

  // 2) 팀 점수(10%) + 개인 점수(90%) 정확 가중 합산
  const comb = tierMod.computeCombinedKillraceScore({
    games: 10,
    kills: 20,
    damage: 2000, // personalScore = 2.0 + 2.0 = 4.0
    teamDamage: 10000, // 1000/g -> 250/player -> 2.5 * 1.4 = 3.5
    teamChickens: 2, // 0.2 * 2.5 = 0.5
    teamWinStreakBonus: 0, // teamScore = 4.0
  });
  assert.equal(comb.personalScore, 4.0);
  assert.equal(comb.teamScore, 4.0);
  assert.equal(comb.combinedScore, 4.0);
  assert.equal(comb.personalWeight, 0.9);
  assert.equal(comb.teamWeight, 0.1);

  // 연승 보너스 반영 확인
  const combStreak = tierMod.computeCombinedKillraceScore({
    games: 10,
    kills: 20,
    damage: 2000,
    teamDamage: 10000,
    teamChickens: 2,
    teamWinStreakBonus: 2.0, // +0.2/g -> teamScore = 4.2 -> combined = 0.9*4.0 + 0.1*4.2 = 4.02
  });
  assert.equal(combStreak.teamScore, 4.2);
  assert.equal(combStreak.combinedScore, 4.02);

  // 3) 한 번에 한 칸만 승급(oneTierStepLimit): 승급은 최대 1칸 제한, 강등은 즉시 반영
  const promoCapped = tierMod.applyOneTierStepLimit({ rawTier: 2, prevTier: 5, oneTierStepLimit: true });
  assert.equal(promoCapped.tier, 4);
  assert.equal(promoCapped.rawTier, 2);
  assert.equal(promoCapped.prevTier, 5);
  assert.equal(promoCapped.stepCapped, true);

  const promoOff = tierMod.applyOneTierStepLimit({ rawTier: 2, prevTier: 5, oneTierStepLimit: false });
  assert.equal(promoOff.tier, 2);
  assert.equal(promoOff.stepCapped, false);

  const demoImmediate = tierMod.applyOneTierStepLimit({ rawTier: 8, prevTier: 4, oneTierStepLimit: true });
  assert.equal(demoImmediate.tier, 8);
  assert.equal(demoImmediate.rawTier, 8);
  assert.equal(demoImmediate.stepCapped, false);

  // Nit: rawTier 가 유효하지 않을 때도 prevTier 는 1~9 범위 검증된 cleanPrev 만 반환
  const invalidRaw = tierMod.applyOneTierStepLimit({ rawTier: null, prevTier: 99, oneTierStepLimit: true });
  assert.equal(invalidRaw.tier, null);
  assert.equal(invalidRaw.prevTier, null);
  const invalidRawValidPrev = tierMod.applyOneTierStepLimit({ rawTier: null, prevTier: 4, oneTierStepLimit: true });
  assert.equal(invalidRawValidPrev.prevTier, 4);

  // 4) 스위치 정규화 (기본값: oneTierStepLimit=true, timeCutMode='karaoke')
  assert.deepEqual(tierMod.normalizeTierConfig(null), { oneTierStepLimit: true, timeCutMode: "karaoke" });
  assert.deepEqual(tierMod.normalizeTierConfig({ oneTierStepLimit: false, time_cut_mode: "hard_cut" }), { oneTierStepLimit: false, timeCutMode: "hard_cut" });
  assert.deepEqual(tierMod.normalizeTierConfig({ timeCutMode: "start_only" }), { oneTierStepLimit: true, timeCutMode: "karaoke" });
  assert.deepEqual(tierMod.normalizeTierConfig({ timeCutMode: "hard" }), { oneTierStepLimit: true, timeCutMode: "hard_cut" });
});
