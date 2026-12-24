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

test("BLOCK-2 회귀: DB 읽기 장애 시 벌칙 방어권 초기화 방지(503) + 비인증 GET /season/metrics 쓰기 및 ?refresh=1 차단", async () => {
  const makeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const upserts = [];
  let dbDown = true;

  const api = seasonMod.createSeason({
    sbSelect: async () => {
      if (dbDown) throw new Error("supabase_timeout");
      return [];
    },
    sbUpsert: async (t, row) => { upserts.push({ t, row }); return row; },
    tiersApi: {
      readTable: async () => ({
        pub: [{ ign: "P1", discordName: "유저1", games: 6, tier: 3, tierLabel: "마스터", avgDmg: 300, killsPerGame: 2.0, provisional: false }],
        _careerPlayers: [{ ign: "P1", events: [10], matchSeries: [] }],
        events: [10],
        updatedAt: "2026-12-12T15:00:00Z",
      }),
    },
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "ok",
    now: () => Date.parse("2026-12-12T15:00:00Z"),
    log: { warn() {} },
  });

  // 1) DB 읽기 실패 시 postGrantShield / postUseShield → 503 storage_unavailable, sbUpsert 0회 (기존 방어권 삭제 원천 차단!)
  const rG = makeRes();
  await api.postGrantShield({ headers: { "x-admin-key": "ok" }, body: { ign: "Gmi_brw" } }, rG);
  assert.equal(rG.code, 503);
  assert.equal(rG.body.error.code, "storage_unavailable");

  const rU = makeRes();
  await api.postUseShield({ headers: { "x-admin-key": "ok" }, body: { ign: "Gmi_brw" } }, rU);
  assert.equal(rU.code, 503);
  assert.equal(rU.body.error.code, "storage_unavailable");
  assert.equal(upserts.length, 0);

  // 2) 비인증 GET /season/metrics?refresh=1 → 401 차단
  dbDown = false;
  const rRefUnauth = makeRes();
  await api.getSeasonMetrics({ headers: {}, query: { refresh: "1" } }, rRefUnauth);
  assert.equal(rRefUnauth.code, 401);
  assert.equal(upserts.length, 0);

  // 3) 비인증 GET /season/metrics (미저장 상태) → 읽기 전용 계산만 반환, ops_state 쓰기 0회
  const rPubGet = makeRes();
  await api.getSeasonMetrics({ headers: {}, query: {} }, rPubGet);
  assert.equal(rPubGet.code, 200);
  assert.equal(rPubGet.body.source, "live_computed_readonly");
  assert.equal(rPubGet.body.persisted, false);
  assert.equal(upserts.length, 0);

  // 4) 어드민 GET /season/metrics?refresh=1 → 정상 적재
  const rRefAdmin = makeRes();
  await api.getSeasonMetrics({ headers: { "x-admin-key": "ok" }, query: { refresh: "1" } }, rRefAdmin);
  assert.equal(rRefAdmin.code, 200);
  assert.equal(rRefAdmin.body.source, "admin_refreshed");
  assert.equal(rRefAdmin.body.persisted, true);
  assert.equal(upserts.length, 1);
});

test("BLOCK-3 회귀: killrace-auto tier_config(timeCutMode) 연동 + 1인1일1판 teams/history 매칭 + 비권한 allowSecondRound 우회 차단", async () => {
  const ops = new Map();
  const savedConfigs = [];
  const makeRes = () => ({ code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });

  // 기본 tier_config 미설정 시 DEFAULT_SCHEDULE.timeCutMode === "start_only" (karaoke)
  assert.equal(autoMod.DEFAULT_SCHEDULE.timeCutMode, "start_only");

  // tier_config 를 hard_cut 으로 설정해두면 openSession/postLaunch 에 "hard" 로 자동 반영
  ops.set("killrace:tier_config", { oneTierStepLimit: true, timeCutMode: "hard_cut" });
  // 오늘(2026-12-13) 이전 세션에 "PlayerA" 가 teams 2차원 배열로 이미 참가한 이력
  ops.set("killrace:auto:history", {
    v: 1,
    rounds: [{
      sessionId: "auto-2026-12-13-prev",
      kstDate: "2026-12-13",
      teams: [["PlayerA", "PlayerB", "PlayerC", "PlayerD"]],
      participantDiscordIds: ["11111"],
    }],
  });

  let nextEvId = 20;
  const fakeKr = {
    createEvent: async ({ name, start, end }) => ({ id: nextEvId++, name, start, end }),
    registerTeam: async () => ({ ok: true }),
    saveConfig: async (id, cfg) => { savedConfigs.push({ id, cfg }); },
  };
  const auto = autoMod.createAuto({
    killrace: fakeKr,
    opsGet: async (k) => ops.get(k) || null,
    opsSet: async (k, v) => { ops.set(k, v); },
    isHost: (req) => req.headers && req.headers["x-admin-key"] === "host-ok",
    isOwner: () => false,
    userOf: (req) => (req.headers && req.headers["x-user"] ? JSON.parse(req.headers["x-user"]) : null),
    memberOf: async (id) => (id === "11111" ? { ign: "PlayerA", account_id: "account." + "a".repeat(32) } : { ign: "PlayerZ", account_id: "account." + "z".repeat(32) }),
    now: () => Date.parse("2026-12-13T10:00:00Z"),
    log: { log() {}, warn() {} },
  });

  // 1) openSession 시 명시 timeCutMode 없으면 tier_config('hard_cut') -> 'hard' 적용
  const rOpen = makeRes();
  await auto.postOpen({
    headers: { "x-admin-key": "host-ok" },
    body: { startAt: "2026-12-13T20:00:00+09:00", title: "2회차" },
  }, rOpen);
  assert.equal(rOpen.code, 200);
  assert.equal(rOpen.body.session.timeCutMode, "hard");

  // 2) 일반 JWT 유저가 오늘 이미 참가한 상태에서 allowSecondRound:true 를 보내도 우회 불가 → sixman_wait 강제!
  const rJwtBypass = makeRes();
  await auto.postSignup({
    headers: { "x-user": JSON.stringify({ id: "11111", name: "유저A" }) },
    body: { role: "confirmed", allowSecondRound: true },
  }, rJwtBypass);
  assert.equal(rJwtBypass.code, 200);
  assert.equal(rJwtBypass.body.dailyLimitWaitlisted, true);
  assert.equal(rJwtBypass.body.entry.role, "sixman_wait");

  // 3) 같은 팀 이력에 IGN(PlayerB)만 있어도 host 신청(allowSecondRound 미지정) 시 sixman_wait 강제
  const rHostIgn = makeRes();
  await auto.postSignup({
    headers: { "x-admin-key": "host-ok" },
    body: { pubgName: "PlayerB", role: "confirmed" },
  }, rHostIgn);
  assert.equal(rHostIgn.code, 200);
  assert.equal(rHostIgn.body.dailyLimitWaitlisted, true);
  assert.equal(rHostIgn.body.entry.role, "sixman_wait");

  // 4) host 의 allowSecondRound:true 는 정상 허용 (관리자 예외)
  const rHostOverride = makeRes();
  await auto.postSignup({
    headers: { "x-admin-key": "host-ok" },
    body: { pubgName: "PlayerC", role: "confirmed", allowSecondRound: true },
  }, rHostOverride);
  assert.equal(rHostOverride.code, 200);
  assert.equal(rHostOverride.body.entry.role, "confirmed");
});

test("BLOCK-4 회귀: 12/12 eventId 동적 반영 · seq==null 제외 · 봇 스탯 이중 차감 금지 · PUBG API 전체 로스터 탐색 및 미완성 결과 비저장", async () => {
  // 1) compute92PtCut eventId 동적 반영 (eventId: 12)
  const cutCustom = cutMod.compute92PtCut([
    { eventId: 12, teamName: "동주팀", alliance: "A", seq: 1, matchId: "m1", score: 95, startedAt: "2026-12-12T11:36:00Z", endedAt: "2026-12-12T11:55:00Z", members: [{ ign: "wuslrhdwb", kills: 10, damage: 1000, dead: false }] },
  ]);
  assert.equal(cutCustom.eventId, 12);

  // 2) Supabase 경로: seq==null 무효 판 제외 + 봇 킬/딜 이중 차감 금지 (10K-2bot=8K, 1000D-200bot=800D 가 toCareerInputsFrom1212 후에도 8K/800D 유지!)
  //    + Item #694: event_defs 실제 컬럼(window_start, window_end)만 조회(start_at/end_at 금지)
  const eventDefQueries = [];
  const sbSelect = async (table, query) => {
    if (table === "event_defs") {
      eventDefQueries.push(String(query || ""));
      assert.equal(/start_at|end_at/.test(String(query || "")), false, "event_defs must not query start_at/end_at");
      assert.equal(String(query || "").includes("window_start") && String(query || "").includes("window_end"), true);
      return [{ id: 15, name: "이벤트", window_start: "2026-12-12T11:35:00Z", window_end: "2026-12-12T14:35:00Z" }];
    }
    if (table === "event_matches") {
      return [
        { event_id: 15, team_name: "현태팀", match_id: "m_ok", seq: 1, created_at: "2026-12-12T11:36:00Z", score: 95, leave_flag: false, win_place: 1 },
        { event_id: 15, team_name: "현태팀", match_id: "m_void", seq: null, created_at: "2026-12-12T11:40:00Z", score: 10, leave_flag: false, win_place: 5 },
      ];
    }
    if (table === "event_match_players") {
      return [
        { event_id: 15, team_name: "현태팀", match_id: "m_ok", ign: "GmI_HYE0N", kills: 10, damage: 1000, bot_kills: 2, bot_dmg: 200, dead: false },
      ];
    }
    if (table === "event_match_player_detail") {
      return [{ team_name: "현태팀", match_id: "m_ok", time_survived_s: 1200 }];
    }
    return [];
  };
  const upserts = [];
  const resSb = cutMod.create1212CutResolver({
    sbSelect,
    sbUpsert: async (_t, row) => { upserts.push(row); return row; },
    now: () => Date.parse("2026-12-12T15:00:00Z"),
  });
  const cutSb = await resSb.resolve();
  assert.equal(cutSb.eventId, 15);
  assert.equal(cutSb.totalMatches, 1); // seq==null 인 m_void 제외됨
  const careerIn = cutMod.toCareerInputsFrom1212(cutSb);
  assert.equal(careerIn.rows[0].kills, 8);    // 이중 차감(6)이 아닌 정확히 8!
  assert.equal(careerIn.rows[0].damage, 800); // 이중 차감(600)이 아닌 정확히 800!

  // 3) PUBG API 경로: 팀장 미참여 판(현태팀 5R: 제라스+1n98) 포착 + 에러/팀 누락 시 persistCut 절대 미호출
  const apiUpserts = [];
  const queriedPlayers = [];
  const resApi = cutMod.create1212CutResolver({
    sbUpsert: async (_t, row) => { apiUpserts.push(row); return row; },
    findPlayer: async (_plat, ign) => {
      queriedPlayers.push(ign);
      if (ign === "GmI_Xerath") {
        return { id: "p-xer", relationships: { matches: { data: [{ id: "m-ht-5-only-xerath" }] } } };
      }
      if (ign === "GmI_Hyun") {
        throw Object.assign(new Error("pubg_502"), { status: 502 }); // 일시 장애
      }
      return { id: `p-${ign}`, relationships: { matches: { data: [] } } };
    },
    pubgMatch: async (_plat, mid) => ({
      data: { id: mid, attributes: { createdAt: "2026-12-12T12:35:00Z", duration: 600, gameMode: "squad", mapName: "Erangel" } },
      included: [
        { type: "participant", id: "p1", attributes: { stats: { playerId: "account.1", name: "GmI_Xerath", kills: 1, damageDealt: 213, deathType: "byplayer", timeSurvived: 500 } } },
        { type: "participant", id: "p2", attributes: { stats: { playerId: "account.2", name: "1n98", kills: 3, damageDealt: 162, deathType: "byplayer", timeSurvived: 520 } } },
        { type: "roster", id: "r1", attributes: { stats: { rank: 10 } }, relationships: { participants: { data: [{ id: "p1" }, { id: "p2" }] } } },
      ],
    }),
    now: () => Date.parse("2026-12-12T15:00:00Z"),
  });
  const cutApi = await resApi.resolve();
  assert.ok(queriedPlayers.includes("GmI_Xerath"), "비팀장 로스터(GmI_Xerath)도 반드시 탐색해야 함");
  assert.ok(cutApi.matches.some((m) => m.matchId === "m-ht-5-only-xerath"), "팀장 불참 5R 판도 포착되어야 함");
  assert.equal(cutApi.hadError, true);
  assert.equal(cutApi.complete, false);
  assert.equal(apiUpserts.length, 0, "불완전/에러 결과는 절대 ops_state 에 영구 저장하면 안 됨");
});
