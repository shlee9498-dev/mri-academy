"use strict";
// killrace-sheets-sync.cjs 단위 시험 — 4탭 스냅샷 빌더 · batchUpdate 변환 · env 미설정 dry-run · mock RS256 전송 · 비밀값 미노출
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const sheets = require("../killrace-sheets-sync.cjs");

const SAMPLE_SNAPSHOT = {
  liveBoard: {
    event: { name: "10회 GmI 킬내기" },
    serverNow: Date.parse("2026-12-04T13:00:00Z"),
    teams: [
      {
        name: "만두팀", rank: 1, total: 162, gameScore: 158, bonus: 4, games: 7, kills: 62, damage: 7850, chickens: 3,
        provisional: 2, nextBoost: false,
        boosts: [{ seq: 5, state: "applied" }, { seq: 7, state: "applied" }],
        rows: [{ seq: 1, penalty: 4 }, { seq: 2, penalty: 3 }],
      },
    ],
  },
  matchLedger: [
    {
      eventId: 10, eventName: "10회 GmI 킬내기", teamName: "만두팀", seq: 5, matchId: "m-005",
      map: "에란겔", startedAt: Date.parse("2026-12-04T12:40:00Z"), place: 1, kills: 16, damage: 2140,
      penalty: 1, boost: 1.5, score: 42,
      members: [
        { slot: 1, ign: "GmI_RED", kills: 6, damage: 780, dead: false },
        { slot: 2, ign: "GmI_Poxy", kills: 5, damage: 640, dead: false },
        { slot: 3, ign: "GmI_Mid", kills: 3, damage: 410, dead: false },
        { slot: 4, ign: "GmI_New", kills: 2, damage: 310, dead: true },
      ],
    },
  ],
  careerTiers: [
    { key: "k_red", ign: "GmI_RED", games: 20, kills: 70, damage: 9600, killsPerGame: 3.5, damagePerGame: 480, teamTopKills: 12, bpi: 10, cps: 10.4 },
    { key: "k_new", ign: "GmI_New", games: 3, kills: 4, damage: 600, killsPerGame: 1.33, damagePerGame: 200, teamTopKills: 0, bpi: 4, cps: 4.1 },
  ],
  hallOfFame: [
    {
      eventId: 10, eventName: "10회 GmI 킬내기", eventDate: "2026-12-04",
      winnerTeam: "만두팀", winnerScore: 162,
      overallMvp: { ign: "GmI_RED", kills: 27, damage: 3100 },
      rookieMvp: { ign: "GmI_New", kills: 9, damage: 1240 },
      promotions: [{ ign: "GmI_New", toTier: { code: "GOLD VANGUARD" } }],
      rewardStatus: "지급대기",
    },
  ],
};

test("4개 탭 스냅샷 빌더 및 spreadsheets.values.batchUpdate 페이로드 정합성", () => {
  const req = sheets.buildBatchUpdateRequest({
    spreadsheetId: "sheet_test_123",
    ...SAMPLE_SNAPSHOT,
    updatedAt: Date.parse("2026-12-04T13:05:00Z"),
  });

  assert.equal(req.method, "POST");
  assert.equal(req.url, "https://sheets.googleapis.com/v4/spreadsheets/sheet_test_123/values:batchUpdate");
  assert.equal(req.body.valueInputOption, "USER_ENTERED");
  assert.equal(req.body.data.length, 4);

  const ranges = req.body.data.map((d) => d.range);
  assert.deepEqual(ranges, [
    "'LIVE_이번회차_전광판'!A1",
    "'회차별_매치상세원장'!A1",
    "'커리어_티어표_자동산정'!A1",
    "'명예의전당_시상원장'!A1",
  ]);

  // 1) LIVE_이번회차_전광판
  const liveValues = req.body.data[0].values;
  assert.equal(liveValues.length, 2);
  assert.equal(liveValues[1][1], "만두팀");
  assert.equal(liveValues[1][2], 162);
  assert.equal(liveValues[1][9], 7); // 사망감점합 4+3

  // 2) 회차별_매치상세원장
  const matchValues = req.body.data[1].values;
  assert.equal(matchValues.length, 2);
  assert.equal(matchValues[1][12], 1.5);
  assert.equal(matchValues[1][13], 42);
  assert.match(matchValues[1][15], /GmI_RED\(6K\/780D\/생존\)/);
  assert.match(matchValues[1][18], /GmI_New\(2K\/310D\/사망\)/);

  // 3) 커리어_티어표_자동산정 — 7단계 티어 자동 산정 반영
  const careerValues = req.body.data[2].values;
  assert.equal(careerValues.length, 3);
  assert.equal(careerValues[1][2], "GmI_RED");
  assert.equal(careerValues[1][10], "CHALLENGER:SURVIVOR"); // AR=1114 >= 1050, 20판+, 현역 TOP3
  assert.equal(careerValues[2][2], "GmI_New");
  assert.equal(careerValues[2][10], "IRON ROOKIE");
  assert.equal(careerValues[2][12], "배치중");

  // 4) 명예의전당_시상원장
  const hofValues = req.body.data[3].values;
  assert.equal(hofValues.length, 2);
  assert.equal(hofValues[1][3], "만두팀");
  assert.equal(hofValues[1][5], "GmI_RED");
  assert.equal(hofValues[1][7], "GmI_New");
  assert.match(hofValues[1][9], /GOLD VANGUARD/);
});

test("환경변수 미설정 시 안전하게 dry-run/no-op 동작 (네트워크 호출 0 · 비밀값 로그 0)", async () => {
  let called = 0;
  const warnings = [];
  const adapter = sheets.createSheetsSync({
    env: {},
    fetchImpl: async () => { called++; throw new Error("should_not_call"); },
    log: { warn: (...a) => warnings.push(a.join(" ")), log() {} },
  });
  assert.equal(adapter.enabled, false);
  assert.equal(adapter.configured, false);

  const res = await adapter.sync(SAMPLE_SNAPSHOT);
  assert.equal(res.ok, true);
  assert.equal(res.dryRun, true);
  assert.equal(res.reason, "env_not_configured");
  assert.equal(res.tabCount, 4);
  assert.equal(called, 0);

  // 깨진 SA 입력 시 원문 비밀값을 로그에 노출하지 않고 dry-run 유지
  const bad = sheets.createSheetsSync({
    env: { KILLRACE_SHEETS_ID: "sid", KILLRACE_SHEETS_SA: "SECRET_SHOULD_NOT_APPEAR_IN_LOGS" },
    log: { warn: (...a) => warnings.push(a.join(" ")), log() {} },
  });
  assert.equal(bad.enabled, false);
  assert.equal(warnings.some((w) => w.includes("SECRET_SHOULD_NOT_APPEAR")), false);
});

test("mock fetchImpl 기반 RS256 토큰 발급 + spreadsheets.values.batchUpdate 전송 검증", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const saJson = JSON.stringify({
    client_email: "killrace-bot@test-project.iam.gserviceaccount.com",
    private_key: pem,
    token_uri: "https://oauth2.googleapis.com/token",
  });

  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    if (new URL(url).hostname === "oauth2.googleapis.com") {
      return { ok: true, status: 200, json: async () => ({ access_token: "mock_tok", expires_in: 3600 }) };
    }
    return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 48, totalUpdatedRows: 7 }) };
  };

  const adapter = sheets.createSheetsSync({
    env: {
      KILLRACE_SHEETS_ID: "sheet_mock_999",
      KILLRACE_SHEETS_SA: Buffer.from(saJson).toString("base64"),
    },
    fetchImpl,
    now: () => 1796000000000,
    log: { warn() {}, log() {} },
  });

  assert.equal(adapter.enabled, true);
  const res = await adapter.sync(SAMPLE_SNAPSHOT);
  assert.equal(res.ok, true);
  assert.equal(res.dryRun, false);
  assert.equal(res.tabCount, 4);
  assert.equal(res.totalUpdatedCells, 48);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://oauth2.googleapis.com/token");
  assert.match(requests[0].init.body, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/);
  assert.equal(requests[1].url, "https://sheets.googleapis.com/v4/spreadsheets/sheet_mock_999/values:batchUpdate");
  assert.equal(requests[1].init.headers.Authorization, "Bearer mock_tok");

  // 두 번째 호출은 캐시된 토큰 재사용 (OAuth 재호출 없음)
  await adapter.sync({ liveBoard: SAMPLE_SNAPSHOT.liveBoard });
  assert.equal(requests.length, 3);
});
