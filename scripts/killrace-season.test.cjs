"use strict";
// 12/12 92점 컷 · 운영정책(동시 2파티 · 12/13 클랜회의) · 시간컷 스위치 · 시즌 종합지표(40/40/20) · 보상 · 벌칙 방어권 단위 테스트
const test = require("node:test");
const assert = require("node:assert/strict");
const cutMod = require("../killrace-1212-cut.cjs");
const autoMod = require("../killrace-auto.cjs");
const seasonMod = require("../killrace-season.cjs");

test("12/12 깐부전 92점 컷: 정확한 endedAt 컷 시각 산출 · post_92pt_cut 비파괴 마킹 · 승패 결과 보존 · PII 0", async () => {
  const timedMatches = [
    // A 깐부 (현태팀 + 동주팀): 동주1(33) + 현태1(1) + 동주2(19) + 현태2(-5) + 현태3(-3) + 동주3(20) = 65 -> 현태4(+39) = 104 (>=92) at 21:20:00 KST!
    { teamName: "동주팀", alliance: "A", seq: 1, matchId: "m-dj-1", score: 33, startedAt: "2026-12-12T11:36:00Z", endedAt: "2026-12-12T11:55:00Z", members: [{ ign: "wuslrhdwb", kills: 7, damage: 578, dead: true }] },
    { teamName: "현태팀", alliance: "A", seq: 1, matchId: "m-ht-1", score: 1, startedAt: "2026-12-12T11:37:00Z", endedAt: "2026-12-12T11:45:00Z", members: [{ ign: "GmI_HYE0N", kills: 0, damage: 86, dead: true }] },
    { teamName: "현태팀", alliance: "A", seq: 2, matchId: "m-ht-2", score: -5, startedAt: "2026-12-12T11:47:00Z", endedAt: "2026-12-12T11:52:00Z", members: [{ ign: "GmI_HYE0N", kills: 0, damage: 12, dead: true }] },
    { teamName: "현태팀", alliance: "A", seq: 3, matchId: "m-ht-3", score: -3, startedAt: "2026-12-12T11:54:00Z", endedAt: "2026-12-12T11:59:00Z", members: [{ ign: "GmI_HYE0N", kills: 0, damage: 202, dead: true }] },
    { teamName: "동주팀", alliance: "A", seq: 2, matchId: "m-dj-2", score: 19, startedAt: "2026-12-12T11:57:00Z", endedAt: "2026-12-12T12:12:00Z", members: [{ ign: "wuslrhdwb", kills: 5, damage: 271, dead: true }] },
    { teamName: "동주팀", alliance: "A", seq: 3, matchId: "m-dj-3", score: 20, startedAt: "2026-12-12T12:14:00Z", endedAt: "2026-12-12T12:25:00Z", members: [{ ign: "wuslrhdwb", kills: 5, damage: 366, dead: true }] },
    { teamName: "현태팀", alliance: "A", seq: 4, matchId: "m-ht-4", score: 39, startedAt: "2026-12-12T12:02:00Z", endedAt: "2026-12-12T12:30:00Z", members: [{ ign: "GmI_HYE0N", kills: 12, damage: 1675, dead: true }] },
    // 컷(12:30:00Z = 21:30:00 KST) 이후 시작한 판들 → 비파괴 excluded: true
    { teamName: "현태팀", alliance: "A", seq: 5, matchId: "m-ht-5", score: 3, startedAt: "2026-12-12T12:33:00Z", endedAt: "2026-12-12T12:41:00Z", members: [{ ign: "GmI_Xerath", kills: 1, damage: 213, dead: true }] },
    { teamName: "현성팀", alliance: "B", seq: 5, matchId: "m-hs-5", score: 16, startedAt: "2026-12-12T12:15:00Z", endedAt: "2026-12-12T12:38:00Z", members: [{ ign: "Gmi_brw", kills: 0, damage: 0, dead: true }] },
    { teamName: "현성팀", alliance: "B", seq: 6, matchId: "m-hs-6", score: 3, startedAt: "2026-12-12T12:42:47Z", endedAt: "2026-12-12T12:55:00Z", members: [{ ign: "Gmi_brw", kills: 0, damage: 122, dead: true }] },
  ];

  const cut = cutMod.compute92PtCut(timedMatches, { source: "pubg_api" });
  assert.equal(cut.timestampsResolved, true);
  assert.equal(cut.cutAtUtc, "2026-12-12T12:30:00.000Z");
  assert.equal(cut.cutAtKst, "2026-12-12T21:30:00+09:00");
  assert.equal(cut.cutMatch.matchId, "m-ht-4");
  assert.equal(cut.cutMatch.cumScoreA, 104);
  // 비파괴: 전체 10판 그대로 보존, 2판만 excluded: true
  assert.equal(cut.totalMatches, 10);
  assert.equal(cut.includedCount, 8);
  assert.equal(cut.excludedCount, 2);
  assert.deepEqual(cut.excludedMatches.map((m) => m.matchId), ["m-ht-5", "m-hs-6"]);
  assert.equal(cut.excludedMatches[0].excludeReason, "post_92pt_cut");
  assert.equal(cut.excludedMatches[0].cutAt, "2026-12-12T12:30:00.000Z");
  // 현성팀 5판은 컷 전(12:15Z)에 시작했으므로 제외되지 않음!
  assert.equal(cut.matches.find((m) => m.matchId === "m-hs-5").excluded, false);
  // 승패 결과 불변
  assert.equal(cut.outcome.summary, "A 깐부 승 · 벌칙 민이 · 카마");

  // 라우트 PII 0 검증
  const resolver = cutMod.create1212CutResolver({ now: () => Date.parse("2026-12-12T14:00:00Z") });
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await resolver.getCutRoute({ query: {} }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.ok, true);
  assert.doesNotMatch(JSON.stringify(res.body), /account\.|discordId/);
});

test("일정 변경(12/13 22시 클랜회의 미개최) · 시간 컷 모드(karaoke vs hard_cut) · 1인 1일 1판 식스맨 대기", async () => {
  // 1) 12/13(일) 22:00 자동 오픈 차단
  const sch = { enabled: true, days: [0, 1, 2, 3, 4, 5, 6], startHHMM: "22:00", openBeforeMin: 180 };
  const dec13_2000 = Date.parse("2026-12-13T20:00:00+09:00");
  const chk = autoMod.shouldAutoOpenNow(sch, null, dec13_2000);
  assert.equal(chk.open, false);
  assert.equal(chk.reason, "cancelled_override");
  assert.equal(chk.overrideReason, "클랜회의");

  // 같은 날 20:00 회차는 정상 오픈 가능
  const chk20 = autoMod.shouldAutoOpenNow({ ...sch, startHHMM: "20:00" }, null, Date.parse("2026-12-13T18:00:00+09:00"));
  assert.equal(chk20.open, true);

  // 2) 시간 컷 스위치: karaoke(노래방룰) vs hard_cut(도중 컷)
  const evStart = Date.parse("2026-12-12T20:00:00+09:00");
  const evEnd = Date.parse("2026-12-12T22:00:00+09:00");
  const inProgressStart = Date.parse("2026-12-12T21:50:00+09:00");
  const lateEnd = Date.parse("2026-12-12T22:15:00+09:00");

  const karaokeRes = autoMod.evaluateMatchTimeCutoff({ startedAtMs: inProgressStart, endedAtMs: lateEnd, eventStartMs: evStart, eventEndMs: evEnd, timeCutMode: "karaoke" });
  assert.equal(karaokeRes.allowed, true);
  assert.equal(karaokeRes.engineMode, "start_only");

  const hardRes = autoMod.evaluateMatchTimeCutoff({ startedAtMs: inProgressStart, endedAtMs: lateEnd, eventStartMs: evStart, eventEndMs: evEnd, timeCutMode: "hard_cut" });
  assert.equal(hardRes.allowed, false);
  assert.equal(hardRes.reason, "ended_after_hard_cutoff");

  const afterStartKaraoke = autoMod.evaluateMatchTimeCutoff({ startedAtMs: Date.parse("2026-12-12T22:02:00+09:00"), endedAtMs: Date.parse("2026-12-12T22:20:00+09:00"), eventStartMs: evStart, eventEndMs: evEnd, timeCutMode: "karaoke" });
  assert.equal(afterStartKaraoke.allowed, false);
});

test("운영정책(ops-policy) · 시즌 종합지표(40/40/20 · 상금 0 · 5회 자격) · 시즌 보상(원포인트 레슨 0건) · 벌칙 방어권 인벤토리", async () => {
  const ops = new Map();
  const sbSelect = async (_t, q) => {
    for (const [k, v] of ops.entries()) {
      if (q.includes(encodeURIComponent(k))) return [{ value: v, updated_at: "2026-12-12T14:30:00Z" }];
    }
    return [];
  };
  const sbUpsert = async (_t, row) => { ops.set(row.key, row.value); return row; };
  const makeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

  const seasonApi = seasonMod.createSeason({
    sbSelect,
    sbUpsert,
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "admin-ok",
    now: () => Date.parse("2026-12-12T14:30:00Z"),
  });

  // 1) GET /api/killrace/ops-policy
  const rPol = makeRes();
  seasonApi.getOpsPolicy({}, rPol);
  assert.equal(rPol.code, 200);
  assert.equal(rPol.body.policy.prizePoolKrw, 0);
  assert.equal(rPol.body.policy.rules.length, 5);
  assert.equal(rPol.body.policy.scheduleOverrides[0].date, "2026-12-13");
  assert.equal(rPol.body.policy.scheduleOverrides[0].startHHMM, "22:00");
  assert.equal(rPol.body.policy.scheduleOverrides[0].reason, "클랜회의");

  // 2) 시즌 종합지표(40/40/20) 계산: 첫 3판 vs 마지막 3판 성장 + 5회 참여 자격
  const growthUp = seasonMod.computeGrowthMetric([
    { kills: 1, damage: 100 }, { kills: 1, damage: 100 }, { kills: 1, damage: 100 }, // first3 avg = 2.0
    { kills: 3, damage: 300 }, { kills: 3, damage: 300 }, { kills: 3, damage: 300 }, // last3 avg = 6.0 -> delta +4.0 -> score 100
  ]);
  assert.equal(growthUp.sample, "full_3v3");
  assert.equal(growthUp.scoreDelta, 4.0);
  assert.equal(growthUp.growthScore, 100);

  const acc = await seasonApi.accumulateSeasonMetrics({
    rows: [
      { ign: "GmI_Active", discordName: "열정러", games: 20, tier: 2, tierLabel: "그랜드마스터", avgDmg: 350, killsPerGame: 2.5, provisional: false },
      { ign: "GmI_Casual", discordName: "신규러", games: 4, tier: 5, tierLabel: "에메랄드", avgDmg: 200, killsPerGame: 1.2, provisional: true },
    ],
    careerPlayers: [
      {
        ign: "GmI_Active",
        events: [10, 11, 12, 13, 14], // 5회 참여 → eligible: true
        matchSeries: [
          { kills: 1, damage: 150 }, { kills: 1, damage: 150 }, { kills: 1, damage: 150 },
          { kills: 3, damage: 350 }, { kills: 3, damage: 350 }, { kills: 3, damage: 350 },
        ],
      },
      { ign: "GmI_Casual", events: [10, 11], matchSeries: [{ kills: 1, damage: 200 }] },
    ],
    events: [10, 11, 12, 13, 14],
  });
  assert.equal(acc.persisted, true);
  assert.equal(acc.prizePoolKrw, 0);
  assert.equal(acc.eligibleCount, 1);
  assert.equal(acc.players[0].ign, "GmI_Active");
  assert.equal(acc.players[0].eligible, true);
  assert.equal(acc.players[1].eligible, false);

  const rMet = makeRes();
  await seasonApi.getSeasonMetrics({ query: {} }, rMet);
  assert.equal(rMet.code, 200);
  assert.equal(rMet.body.source, "persisted");
  assert.equal(rMet.body.totalPlayers, 2);

  // 3) GET /api/killrace/season/rewards — 정본 4종 & '원포인트' 문구 0건
  const rRew = makeRes();
  seasonApi.getSeasonRewards({}, rRew);
  assert.equal(rRew.code, 200);
  assert.equal(rRew.body.prizePoolKrw, 0);
  assert.deepEqual(rRew.body.rewards.map((x) => x.name), [
    "리플 피드백권",
    "킬내기 벌칙 방어권",
    "시즌 칭호 역할",
    "협찬품 추첨권",
  ]);
  assert.doesNotMatch(JSON.stringify(rRew.body), /원포인트/);

  // 4) 벌칙 방어권 인벤토리: 인증 검사 · 시즌당 최대 1장(멱등) · 사용 시 소멸 · 2회 사용 409 차단
  const rUnauth = makeRes();
  await seasonApi.postGrantShield({ headers: {}, body: { ign: "Gmi_brw" } }, rUnauth);
  assert.equal(rUnauth.code, 401);

  const rGrant1 = makeRes();
  await seasonApi.postGrantShield({ headers: { "x-admin-key": "admin-ok" }, body: { ign: "Gmi_brw", discordName: "카마" } }, rGrant1);
  assert.equal(rGrant1.code, 200);
  assert.equal(rGrant1.body.idempotent, false);
  assert.equal(rGrant1.body.record.activeCount, 1);

  // 같은 시즌 중복 지급 → 멱등(최대 1장 유지!)
  const rGrant2 = makeRes();
  await seasonApi.postGrantShield({ headers: { "x-admin-key": "admin-ok" }, body: { ign: "Gmi_brw", discordName: "카마" } }, rGrant2);
  assert.equal(rGrant2.code, 200);
  assert.equal(rGrant2.body.idempotent, true);
  assert.equal(rGrant2.body.alreadyGranted, true);
  assert.equal(rGrant2.body.record.activeCount, 1);

  // 공개 조회 (PII 0 · grantedBy/usedBy 미노출)
  const rPub = makeRes();
  await seasonApi.getPenaltyShields({ headers: {}, query: {} }, rPub);
  assert.equal(rPub.code, 200);
  assert.equal(rPub.body.activeTotal, 1);
  assert.equal(rPub.body.list[0].ign, "Gmi_brw");
  assert.equal("grantedBy" in rPub.body.list[0], false);

  // 사용 시 소멸
  const rUse1 = makeRes();
  await seasonApi.postUseShield({ headers: { "x-admin-key": "admin-ok" }, body: { ign: "Gmi_brw", eventId: 12 } }, rUse1);
  assert.equal(rUse1.code, 200);
  assert.equal(rUse1.body.record.status, "used");
  assert.equal(rUse1.body.record.activeCount, 0);
  assert.equal(rUse1.body.record.usedEventId, 12);

  // 재사용 시도 → 409 already_used
  const rUse2 = makeRes();
  await seasonApi.postUseShield({ headers: { "x-admin-key": "admin-ok" }, body: { ign: "Gmi_brw", eventId: 13 } }, rUse2);
  assert.equal(rUse2.code, 409);
  assert.equal(rUse2.body.error.code, "already_used");

  // 미보유자 사용 시도 → 404 no_active_shield
  const rUseNone = makeRes();
  await seasonApi.postUseShield({ headers: { "x-admin-key": "admin-ok" }, body: { ign: "NoShieldUser" } }, rUseNone);
  assert.equal(rUseNone.code, 404);
  assert.equal(rUseNone.body.error.code, "no_active_shield");
});
