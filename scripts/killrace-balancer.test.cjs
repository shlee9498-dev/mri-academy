"use strict";
// killrace-balancer.cjs 단위 시험 — CPS 산출 · 스네이크+2-Opt 제약 최적화 · 4인/식스맨/듀오/합게임 분기 · T+0m 3인 보정
const test = require("node:test");
const assert = require("node:assert/strict");
const bal = require("../killrace-balancer.cjs");

test("computeCPS: 10판+ 경력자 공식 및 10판 미만 신규 공식 · GDCUP_BPI_SCALE 호환", () => {
  // 10판+ 경력자: 0.45*BPI + 0.40*Career + 0.15*Form
  // BPI=10(T0), AR=650 -> Career = 1 + (500/1000)*12 = 7.0, Form=+1.0
  // CPS = 0.45*10 + 0.40*7.0 + 0.15*1.0 = 4.5 + 2.8 + 0.15 = 7.45
  const vet = bal.computeCPS({
    ign: "GmI_Vet",
    bpiResult: { suggested: { tier: "T0", bpi: 10 } },
    games: 15,
    ar: 650,
    formBonus: 1.0,
  });
  assert.equal(vet.mode, "career");
  assert.equal(vet.bpi, 10);
  assert.equal(vet.career, 7);
  assert.equal(vet.form, 1);
  assert.equal(vet.cps, 7.45);

  // 10판 미만 신규: 0.85*BPI + 0.15*ClanGradePrior(G=10, m=6.5, I=3.5, 텟생=4.0)
  // BPI=6(T2), grade="I"(3.5) -> 0.85*6 + 0.15*3.5 = 5.1 + 0.525 = 5.63
  const rookie = bal.computeCPS({ ign: "GmI_New", bpiTier: "T2", games: 3, grade: "I" });
  assert.equal(rookie.mode, "newbie");
  assert.equal(rookie.bpi, 6);
  assert.equal(rookie.prior, 3.5);
  assert.equal(rookie.cps, 5.63);

  // 등급별 prior 정확 확인
  assert.deepEqual(
    ["G", "m", "I", "텟생"].map(bal.clanGradePrior),
    [10, 6.5, 3.5, 4.0]
  );

  // Form 클램프 및 CPS [1.0, 15.0] 클램프
  assert.equal(bal.resolveFormBonus({ formBonus: 9.9 }), 1.0);
  assert.equal(bal.resolveFormBonus({ formBonus: -9.9 }), -1.0);
  assert.equal(bal.computeCPS({ bpi: 0.1, games: 0, grade: "I" }).cps, 1.38);
  assert.equal(bal.computeCPS({ cps: 99 }).cps, 15.0);
  assert.equal(bal.computeCPS({ cps: -5 }).cps, 1.0);
});

test("balanceTeams: 16명(4팀) — Hard Rule 1(고티어 동시기용 금지) · Hard Rule 2(±1.5pt 캡 / 격차<=2.0pt) · 슬롯 감점 직결", () => {
  const players = [
    // S/T0 고티어 4명 (CPS >= 9.5) — 팀당 정확히 1명씩 분산되어야 함
    { id: "p1", ign: "Ace1", cps: 12.2, grade: "G", isTeamLeader: true },
    { id: "p2", ign: "Ace2", cps: 11.4, grade: "G", isTeamLeader: true },
    { id: "p3", ign: "Ace3", cps: 10.6, grade: "m", isTeamLeader: true },
    { id: "p4", ign: "Ace4", cps: 9.8, position: "오더" },
    // 중상위 ~ 루키 12명
    { id: "p5", ign: "Mid1", cps: 8.4, grade: "m" },
    { id: "p6", ign: "Mid2", cps: 8.1, grade: "m" },
    { id: "p7", ign: "Mid3", cps: 7.6, grade: "m" },
    { id: "p8", ign: "Mid4", cps: 7.2, grade: "m" },
    { id: "p9", ign: "Low1", cps: 6.1, grade: "I" },
    { id: "p10", ign: "Low2", cps: 5.7, grade: "I" },
    { id: "p11", ign: "Low3", cps: 5.2, grade: "I" },
    { id: "p12", ign: "Low4", cps: 4.8, grade: "I" },
    { id: "p13", ign: "Rookie1", cps: 3.9, grade: "텟생" },
    { id: "p14", ign: "Rookie2", cps: 3.4, grade: "텟생" },
    { id: "p15", ign: "Rookie3", cps: 2.9, grade: "텟생" },
    { id: "p16", ign: "Rookie4", cps: 2.3, grade: "텟생" },
  ];

  const res = bal.balanceTeams(players);
  assert.equal(res.mode, "squad4");
  assert.equal(res.teamSize, 4);
  assert.equal(res.teams.length, 4);
  assert.equal(res.sixthMen.length, 0);

  // Hard Rule 1: 고티어 동시 기용 0건 (팀당 1명)
  assert.equal(res.diagnostics.hardRule1Passed, true);
  for (const t of res.teams) {
    assert.equal(t.highTierCount, 1);
    assert.equal(t.orderCount >= 1, true);
    // 팀 내 CPS 내림차순 1~4번 슬롯 & SLOT_PENALTY=[4,3,2,1] 직결
    assert.deepEqual(t.members.map((m) => m.slot), [1, 2, 3, 4]);
    assert.deepEqual(t.members.map((m) => m.deathPenalty), [4, 3, 2, 1]);
    for (let i = 1; i < t.members.length; i++) {
      assert.ok(t.members[i - 1].cps >= t.members[i].cps);
    }
  }
  // Hard Rule 2: 모든 팀 합산 평균 대비 ±1.5pt 이내 & 격차 <= 2.0pt
  assert.equal(res.diagnostics.hardRule2Passed, true);
  assert.ok(res.diagnostics.maxDeviation <= 1.5);
  assert.ok(res.diagnostics.maxSpread <= 2.0);
  assert.ok(res.diagnostics.swapsEvaluated <= 2000);
});

test("balanceTeams: 고티어 총원이 팀 수 K를 초과할 때 최소 분산(ceil(H/K)) 허용", () => {
  // 12명(3팀)인데 CPS>=9.5 선수가 4명 -> maxHighPerTeam = ceil(4/3) = 2 (한 팀에 3명 몰빵 금지)
  const players = Array.from({ length: 12 }, (_, i) => ({
    id: `h${i + 1}`,
    ign: `P${i + 1}`,
    cps: i < 4 ? 11.5 - i * 0.4 : 6.0 - (i - 4) * 0.3,
  }));
  const res = bal.balanceTeams(players);
  assert.equal(res.diagnostics.maxHighPerTeam, 2);
  assert.equal(res.diagnostics.hardRule1Passed, true);
  assert.deepEqual(res.teams.map((t) => t.highTierCount).sort(), [1, 1, 2]);
});

test("balanceTeams: 직전 2회차 연속 동일 팀 페어 패널티(+0.4)로 팀원 분산 유도", () => {
  const players = Array.from({ length: 12 }, (_, i) => ({
    id: `u${i + 1}`,
    ign: `User${i + 1}`,
    cps: 7.0, // 동등 전투력으로 페어 패널티 효과를 명확히 검증
  }));
  // 직전 2회차 연속 같은 팀이었던 구성
  const prevTeams = [
    ["u1", "u2", "u3", "u4"],
    ["u5", "u6", "u7", "u8"],
    ["u9", "u10", "u11", "u12"],
  ];
  const res = bal.balanceTeams(players, {
    recentHistory: [{ teams: prevTeams }, { teams: prevTeams }],
  });
  // 원래는 팀당 C(4,2)=6쌍 × 3팀 = 18쌍 중복 가능하지만, 최적화 후 극소화되어야 함
  assert.ok(res.diagnostics.repeatPairsRemaining <= 3);
});

test("balanceTeams: 14명(4의 배수 아님) — 4인 3팀 + 공식 식스맨 2명 분리 · 다음 회차 우선권 보유자 우선 선발", () => {
  const players = Array.from({ length: 14 }, (_, i) => ({
    id: `m${i + 1}`,
    ign: `Mem${i + 1}`,
    cps: 5.0 + (i % 5),
    checkedInAt: 1000 + i * 10,
    // 늦게 체크인한 13·14번이 지난 회차 식스맨 우선권 보유 -> 정석 로스터에 반드시 선발
    priorityNextRound: i === 12 || i === 13,
  }));

  const res = bal.balanceTeams(players);
  assert.equal(res.mode, "squad4");
  assert.equal(res.teams.length, 3);
  assert.equal(res.activeCount, 12);
  assert.equal(res.sixthMen.length, 2);

  const activeIds = new Set(res.teams.flatMap((t) => t.members.map((m) => m.id)));
  assert.equal(activeIds.has("m13"), true);
  assert.equal(activeIds.has("m14"), true);

  // 초과 2명은 공식 식스맨 메타 보유
  assert.deepEqual(res.sixthMen.map((s) => s.id), ["m11", "m12"]);
  assert.equal(res.sixthMen[0].role, "sixth_man");
  assert.equal(res.sixthMen[0].subPriority, 1);
  assert.equal(res.sixthMen[0].nextRoundPriority, true);
  assert.equal(res.sixthMen[0].honorBonusPoints, 5);
  assert.equal(res.sixthMen[1].subPriority, 2);
});

test("balanceTeams: 8~11명 기본 4인 정석(squad4) · forceTeamSize===2 명시 시에만 듀오(duo2) · 8명 미만 합게임 폴백", () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ id: `d${i + 1}`, ign: `Duo${i + 1}`, cps: 4 + i * 0.6 }));
  const squadRes = bal.balanceTeams(nine);
  assert.equal(squadRes.mode, "squad4");
  assert.equal(squadRes.teamSize, 4);
  assert.equal(squadRes.teams.length, 2);
  assert.equal(squadRes.sixthMen.length, 1);
  assert.deepEqual(squadRes.teams[0].members.map((m) => m.deathPenalty), [4, 3, 2, 1]);

  // 문자열 "2" 등 모호한 값은 듀오로 전환되지 않는다 (엄격 정수 2만 허용)
  const fuzzyRes = bal.balanceTeams(nine, { forceTeamSize: "2" });
  assert.equal(fuzzyRes.mode, "squad4");
  assert.equal(fuzzyRes.teamSize, 4);

  // forceTeamSize: 2 명시 시 듀오(4팀 × 2명 + 식스맨 1명)
  const duoRes = bal.balanceTeams(nine, { forceTeamSize: 2 });
  assert.equal(duoRes.mode, "duo2");
  assert.equal(duoRes.teamSize, 2);
  assert.equal(duoRes.teams.length, 4);
  assert.equal(duoRes.sixthMen.length, 1);
  assert.deepEqual(duoRes.teams[0].members.map((m) => m.deathPenalty), [4, 3]);

  const six = Array.from({ length: 6 }, (_, i) => ({ id: `c${i + 1}`, ign: `Cas${i + 1}`, cps: 5 + i }));
  const casualRes = bal.balanceTeams(six);
  assert.equal(casualRes.mode, "casual_fallback");
  assert.equal(casualRes.fallback, true);
  assert.equal(casualRes.reason, "insufficient_players");
  assert.equal(casualRes.teams.length, 0);
  assert.equal(casualRes.casualSquads.length, 2);
  assert.equal(casualRes.casualSquads[0].length, 4);
  assert.equal(casualRes.casualSquads[1].length, 2);
});

test("T+0m 최후 결원 3인 보정 헬퍼: teamSize=3 · 사망감점 [4,3,2] · 판당 (킬+딜) ×1.18 배율", () => {
  const fb = bal.buildThreePlayerFallbackTeam({
    name: "결원팀",
    members: [
      { ign: "Low", cps: 4.0 },
      { ign: "High", cps: 10.2 },
      { ign: "Mid", cps: 7.5 },
    ],
  });
  assert.equal(fb.teamSize, 3);
  assert.deepEqual(fb.members.map((m) => [m.ign, m.slot, m.deathPenalty]), [
    ["High", 1, 4],
    ["Mid", 2, 3],
    ["Low", 3, 2],
  ]);
  assert.equal(fb.compensation.active, true);
  assert.equal(fb.compensation.scoreMultiplier, 1.18);

  // 10킬 + 1050딜(10점) = raw 20 -> ×1.18 = 23.6 -> round 24 + 치킨 8 - 2번 사망(3) = 29
  const s1 = bal.scoreThreePlayerMatch({ kills: 10, damage: 1050, place: 1, deadSlots: [2] });
  assert.equal(s1.rawCombat, 20);
  assert.equal(s1.compensatedCombatExact, 23.6);
  assert.equal(s1.compensatedCombat, 24);
  assert.equal(s1.chicken, 8);
  assert.equal(s1.penalty, 3);
  assert.equal(s1.base, 29);
  assert.equal(s1.score, 29);

  // 5번째 버닝 판(1.5배): 29 * 1.5 = 43.5 -> 44
  const sBoost = bal.scoreThreePlayerMatch({ kills: 10, damage: 1050, place: 1, deadSlots: [2], boost: 1.5 });
  assert.equal(sBoost.score, 44);

  // 이탈(-10 고정)
  const sLeave = bal.scoreThreePlayerMatch({ kills: 10, damage: 1050, place: 1, leave: true });
  assert.equal(sLeave.score, -10);

  assert.throws(() => bal.buildThreePlayerFallbackTeam({ members: [{ ign: "A", cps: 5 }] }), /requires_3_members/);
});

test("회귀: gmi-casino-bot#237 페이로드({ discordId, pubgName, accountId }) 14명 입력 시 실제 닉네임 100% 보존(Player1 치환 0건)", () => {
  const realNicks = [
    "GmI_Muri", "GmI_RED", "GmI_Poxy", "GmI_MinChun",
    "GmI_Pompitz", "GmI_Hyun", "GmI_DaeSeung", "GmI_Salgu",
    "GmI_Mandu", "GmI_Haneul", "GmI_Bora", "GmI_Sora",
    "GmI_RookieA", "GmI_RookieB",
  ];
  const payload237 = realNicks.map((pubgName, i) => ({
    discordId: `1000000000000000${i}`,
    pubgName: i === 13 ? undefined : pubgName,
    ...(i === 13 ? { pubg_name: pubgName } : {}), // snake_case pubg_name 도 함께 검증
    accountId: `account.${String(i + 1).padStart(32, "a")}`,
    bpiTier: i < 3 ? "T0" : i < 8 ? "T2" : "T4",
    games: i < 10 ? 12 : 2,
    ar: i < 3 ? 920 : i < 8 ? 520 : 280,
    grade: i < 3 ? "G" : i < 8 ? "m" : "I",
    isTeamLeader: i < 3,
    checkedInAt: 1700000000000 + i * 1000,
  }));

  const res = bal.balanceTeams(payload237);
  assert.equal(res.mode, "squad4");
  assert.equal(res.teams.length, 3);
  assert.equal(res.sixthMen.length, 2);

  const allAssigned = [...res.teams.flatMap((t) => t.members), ...res.sixthMen];
  assert.equal(allAssigned.length, 14);
  // Player1~N 기본 치환 0건, 실제 14명 닉네임 100% 일치
  assert.equal(allAssigned.some((m) => /^Player\d+$/.test(m.ign)), false);
  assert.deepEqual(allAssigned.map((m) => m.ign).sort(), realNicks.slice().sort());

  // 3인 보정 헬퍼도 pubgName / pubg_name 정상 보존
  const fb3 = bal.buildThreePlayerFallbackTeam({
    name: "보정팀",
    members: [
      { discordId: "1", pubgName: "GmI_One", cps: 9.2 },
      { discordId: "2", pubg_name: "GmI_Two", cps: 6.4 },
      { discordId: "3", pubgName: "GmI_Three", cps: 4.1 },
    ],
  });
  assert.deepEqual(fb3.members.map((m) => m.ign), ["GmI_One", "GmI_Two", "GmI_Three"]);
});
