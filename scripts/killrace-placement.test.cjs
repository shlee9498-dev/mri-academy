"use strict";
// 첫 참가자 자동 배치표 & 45기 100명+ 일괄 배치 단위 테스트 (killrace-placement.cjs · q_1797129 §2)
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../killrace-placement.cjs");

test("selectPeakQualifiedSeason: 20판+ 최고 티어 선택 · 20판 미만 최고 티어는 차상위 20판+ 시즌으로 폴백", () => {
  // 최고 티어(Survivor 8판 < 20판) → 차상위 20판+ 시즌(Diamond 45판) 폴백
  const sel = P.selectPeakQualifiedSeason([
    { seasonId: "S44", tier: "Survivor", bestRp: 3800, roundsPlayed: 8, avgDamage: 480 },
    { seasonId: "S42", tier: "Diamond 2", bestRp: 3250, roundsPlayed: 45, avgDamage: 340 },
    { seasonId: "S40", tier: "Crystal 1", bestRp: 2950, roundsPlayed: 120, avgDamage: 300 },
  ]);
  assert.ok(sel.qualified);
  assert.equal(sel.qualified.seasonId, "S42");
  assert.equal(sel.qualified.tierKey, "diamond");
  assert.equal(sel.qualified.avgDamage, 340);
  assert.equal(sel.fallbackUsed, true);
  assert.equal(sel.skippedLowSampleCount, 1);

  // 최고 티어가 이미 20판+ 이면 폴백 없이 바로 선택
  const direct = P.selectPeakQualifiedSeason([
    { seasonId: "S44", tier: "Master 1", bestRp: 3600, roundsPlayed: 55, avgDamage: 410 },
    { seasonId: "S43", tier: "Diamond 1", bestRp: 3300, roundsPlayed: 90, avgDamage: 430 },
  ]);
  assert.equal(direct.qualified.seasonId, "S44");
  assert.equal(direct.fallbackUsed, false);

  // 전 시즌 20판 미만 → qualified: null
  const low = P.selectPeakQualifiedSeason([
    { seasonId: "S44", tier: "Master 1", roundsPlayed: 12, avgDamage: 350 },
    { seasonId: "S43", tier: "Diamond 2", roundsPlayed: 19, avgDamage: 300 },
  ]);
  assert.equal(low.qualified, null);
  assert.equal(low.reason, "under_20_games_all_seasons");
});

test("placePlayer: 1~8T & 1~9T 병기 · 첫 5판 잠정 vs 6판+ 확정 · 1~8회 지난 시즌 참고 · 기록부족 9T", () => {
  const archiveMap = new Map([
    ["gmi_returner", { tier: 5, games: 14, avgDmg: 210, killsPerGame: 1.3 }],
  ]);

  // 1) 경쟁전 Master 20판+ 400딜 · 첫 참가(0판) → 보정 420 → 2T (1~8T=2, 1~9T=2), 잠정
  const masterNew = P.placePlayer({
    discordName: "에이스신입",
    steamName: "NewAce_45",
    rankedTier: "Master 1",
    rankedAvgDmg: 400,
    rankedGames: 60,
    killraceGames: 0,
  });
  assert.equal(masterNew.tier1to8, 2);
  assert.equal(masterNew.tier1to9, 2);
  assert.equal(masterNew.provisional, true);
  assert.equal(masterNew.provisionalLabel, "잠정");
  assert.equal(masterNew.effectiveAdr, 420);

  // 2) 킬내기 6판(>5판) 보유자 → 잠정 졸업, 실전 킬내기 티어 확정
  const confirmed = P.placePlayer({
    discordName: "확정자",
    steamName: "Confirmed_6g",
    killraceGames: 6,
    killraceTier: 4,
    rankedTier: "Gold 2",
    rankedAvgDmg: 150,
    rankedGames: 50,
  });
  assert.equal(confirmed.provisional, false);
  assert.equal(confirmed.status, "confirmed_killrace");
  assert.equal(confirmed.tier1to8, 4);
  assert.equal(confirmed.tier1to9, 4);

  // 3) 경쟁전 20판 미만이지만 1~8회 지난 시즌 참고 기록 존재
  const ret = P.placePlayer({
    discordName: "복귀자",
    steamName: "GmI_Returner",
    rankedTier: "Crystal 3",
    rankedAvgDmg: 250,
    rankedGames: 10,
  }, { archiveMap });
  assert.equal(ret.status, "placed_archive_reference");
  assert.equal(ret.tier1to8, 5);
  assert.equal(ret.tier1to9, 5);
  assert.equal(ret.provisional, true);
  assert.ok(ret.archiveRef && ret.archiveRef.tier === 5);

  // 4) 경쟁전·지난시즌 모두 기록 부족 → 1~8T=null(첫참가), 1~9T=9(오너 확정 대기)
  const newbie = P.placePlayer({ discordName: "완전신입", steamName: "Fresh_45" });
  assert.equal(newbie.status, "insufficient_record");
  assert.equal(newbie.tier1to8, null);
  assert.equal(newbie.tier1to9, 9);
  assert.equal(newbie.pendingOwnerConfirmation9T, true);
  assert.equal(newbie.provisional, true);
});

test("HTTP GET /placement/table & POST /placement/batch: 45기 120명 일괄 배치(JSON + TSV) + 1~8회 참고", async () => {
  const api = P.createPlacement({
    tiersApi: {
      readTable: async ({ season }) => season === "archive"
        ? { pub: [{ ign: "Test45_001", tier: 4, games: 12, avgDmg: 280, killsPerGame: 1.7 }] }
        : { pub: [] },
    },
    now: () => Date.parse("2026-12-12T14:30:00Z"),
  });
  const makeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

  // 1) 환산표 조회
  const rTab = makeRes();
  api.getTable({}, rTab);
  assert.equal(rTab.code, 200);
  assert.equal(rTab.body.ok, true);
  assert.equal(rTab.body.calibration.sampleCount, 31);
  assert.equal(rTab.body.conversionMatrix.length, 9);
  assert.equal(rTab.body.conversionMatrix[8].tier1to9, 9);
  assert.equal(rTab.body.conversionMatrix[8].pendingOwnerConfirmation, true);

  // 2) 120명 45기 일괄 배치 (JSON 배열)
  const tiers = ["Master 1", "Diamond 2", "Crystal 1", "Platinum 3", "Gold 1", null];
  const batch120 = Array.from({ length: 120 }, (_, i) => ({
    discordName: `45기_${String(i + 1).padStart(3, "0")}`,
    steamName: `Test45_${String(i + 1).padStart(3, "0")}`,
    rankedTier: tiers[i % tiers.length],
    rankedAvgDmg: tiers[i % tiers.length] ? 110 + ((i * 37) % 380) : null,
    rankedGames: tiers[i % tiers.length] ? (i % 7 === 0 ? 12 : 45) : 0,
  }));
  const rBatch = makeRes();
  await api.postBatch({ body: { players: batch120 } }, rBatch);
  assert.equal(rBatch.code, 200);
  assert.equal(rBatch.body.ok, true);
  assert.equal(rBatch.body.total, 120);
  assert.equal(rBatch.body.rows.length, 120);
  assert.equal(rBatch.body.summary.provisionalCount, 120);
  assert.equal(rBatch.body.summary.archiveRefCount, 1);
  assert.match(rBatch.body.tsv, /45기_001\tTest45_001/);

  // 3) TSV 텍스트 일괄 입력 지원
  const tsvText = [
    "디코닉\t배그닉\t티어\t평딜\t판수",
    "신입A\tNewA\tDiamond 1\t350\t40",
    "신입B\tNewB\tGold 2\t160\t25",
  ].join("\n");
  const rTsv = makeRes();
  await api.postBatch({ body: { text: tsvText } }, rTsv);
  assert.equal(rTsv.code, 200);
  assert.equal(rTsv.body.total, 2);
  assert.equal(rTsv.body.rows[0].tier1to9, 3); // 350 + 10 = 360 -> 3T
  assert.equal(rTsv.body.rows[1].tier1to9, 7); // 160 - 20 = 140 -> 7T

  // 4) 빈 입력 400
  const rEmpty = makeRes();
  await api.postBatch({ body: {} }, rEmpty);
  assert.equal(rEmpty.code, 400);
});

test("BLOCK-1 회귀: fetchMissing 어드민 게이트(fail-closed) · 외부조회 상한 · 플랫폼 화이트리스트 · 429/5xx 비캐시 · TTL/크기 제한 · TSV 수식 이스케이프", async () => {
  const makeRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

  // 1) isAdmin 미설정 시 fetchMissing:true → 403 fail-closed
  const apiNoAdmin = P.createPlacement({ fetchRankedHistory: async () => [] });
  const rForb = makeRes();
  await apiNoAdmin.postBatch({ body: { fetchMissing: true, players: [{ steamName: "A" }] } }, rForb);
  assert.equal(rForb.code, 403);

  // 2) isAdmin 존재 + 비인증 → 401
  const fetched = [];
  let nowMs = Date.parse("2026-12-12T15:00:00Z");
  let failOnce = true;
  const apiAdmin = P.createPlacement({
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "ok",
    maxExternalFetch: 3,
    historyCacheTtlMs: 60_000,
    historyCacheMax: 2,
    now: () => nowMs,
    fetchRankedHistory: async ({ ign, platform }) => {
      fetched.push({ ign, platform });
      if (ign === "TransientErr" && failOnce) {
        failOnce = false;
        throw Object.assign(new Error("pubg_502"), { status: 502 });
      }
      return [{ seasonId: "S44", tier: "Diamond 1", roundsPlayed: 40, avgDamage: 360 }];
    },
  });

  const rUnauth = makeRes();
  await apiAdmin.postBatch({ headers: {}, body: { fetchMissing: true, players: [{ steamName: "P1" }] } }, rUnauth);
  assert.equal(rUnauth.code, 401);
  assert.equal(fetched.length, 0);

  // 3) 어드민 fetchMissing:true → 외부조회 상한(maxExternalFetch=3) 준수 + 플랫폼 화이트리스트(악성 문자열 → steam)
  const rCap = makeRes();
  await apiAdmin.postBatch({
    headers: { "x-admin-key": "ok" },
    body: {
      fetchMissing: true,
      players: [
        { steamName: "P1", platform: "../evil/shard" },
        { steamName: "P2", platform: "kakao" },
        { steamName: "TransientErr", platform: "steam" },
        { steamName: "P4", platform: "steam" }, // 상한 3 초과 → 조회 안 됨
      ],
    },
  }, rCap);
  assert.equal(rCap.code, 200);
  assert.equal(rCap.body.summary.externalFetchCount, 3);
  assert.equal(rCap.body.summary.externalFetchFailed, 1);
  assert.deepEqual(fetched.map((x) => x.platform), ["steam", "kakao", "steam"]);
  assert.equal(fetched.some((x) => x.ign === "P4"), false);

  // 4) 502 실패한 TransientErr 는 빈 배열로 캐시되지 않아 다음 요청에서 재시도 성공!
  const rRetry = makeRes();
  await apiAdmin.postBatch({
    headers: { "x-admin-key": "ok" },
    body: { fetchMissing: true, players: [{ steamName: "TransientErr" }] },
  }, rRetry);
  assert.equal(rRetry.code, 200);
  assert.equal(rRetry.body.rows[0].tier1to9, 3); // Diamond 1 + 360 -> 370 -> 3T

  // 5) 캐시 TTL 만료 검증 (60초 경과 후 P2 재조회)
  const beforeTtl = fetched.length;
  nowMs += 61_000;
  await apiAdmin.postBatch({
    headers: { "x-admin-key": "ok" },
    body: { fetchMissing: true, players: [{ steamName: "P2", platform: "kakao" }] },
  }, makeRes());
  assert.equal(fetched.length, beforeTtl + 1);

  // 6) buildBatchPlacementTsv 수식 주입(=, +, -, @) 이스케이프 검증
  const tsv = P.buildBatchPlacementTsv([
    { discordName: "=CMD()", steamName: "+1+1", tier1to8: 5, tier1to9: 5, provisional: true, basis: "@SUM(A1)" },
    { discordName: "-evil", steamName: "Normal", tier1to8: 6, tier1to9: 6, provisional: false, basis: "ok" },
  ]);
  assert.match(tsv, /'=CMD\(\)\t'\+1\+1/);
  assert.match(tsv, /'@SUM\(A1\)/);
  assert.match(tsv, /'-evil\tNormal/);
});
