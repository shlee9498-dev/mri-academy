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
  assert.equal(req.body.valueInputOption, "RAW");
  assert.equal(req.body.data.length, 4);

  const ranges = req.body.data.map((d) => d.range);
  assert.deepEqual(ranges, [
    "'LIVE_이번회차_전광판'!A1",
    "'회차별_매치상세원장'!A1",
    "'커리어_티어표_자동산정'!A1",
    "'명예의전당_시상원장'!A1",
  ]);

  // 1) LIVE_이번회차_전광판 — 헤더 1행 + 최소 LIVE_BOARD_MIN_ROWS(12) 팀 슬롯 패딩(잔여 행 클리어)
  const liveValues = req.body.data[0].values;
  assert.equal(liveValues.length, 1 + sheets.LIVE_BOARD_MIN_ROWS);
  assert.equal(liveValues[1][1], "만두팀");
  assert.equal(liveValues[1][2], 162);
  assert.equal(liveValues[1][9], 7); // 사망감점합 4+3
  // 2번째 팀 슬롯 이후 패딩 행은 전부 빈 문자열("")로 덮어씌워 잔여 행 제거
  assert.equal(liveValues[2].length, liveValues[0].length);
  assert.equal(liveValues[2].every((cell) => cell === ""), true);
  assert.equal(liveValues[sheets.LIVE_BOARD_MIN_ROWS].every((cell) => cell === ""), true);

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

test("회귀: 수식 주입(=, +, -, @, \\t, \\r) 이스케이프 + 기본 RAW 모드 + 팀 수 감소 시 LIVE 잔여 행 클리어 패딩", () => {
  assert.equal(sheets.sanitizeCell("=IMPORTXML(\"http://evil\",\"//a\")"), "'=IMPORTXML(\"http://evil\",\"//a\")");
  assert.equal(sheets.sanitizeCell("+1+1"), "'+1+1");
  assert.equal(sheets.sanitizeCell("-cmd|' /C calc'!A0"), "'-cmd|' /C calc'!A0");
  assert.equal(sheets.sanitizeCell("@SUM(A1:A5)"), "'@SUM(A1:A5)");
  assert.equal(sheets.sanitizeCell("\t=1+1"), "'\t=1+1");
  assert.equal(sheets.sanitizeCell("\r=1+1"), "'\r=1+1");
  // 일반 텍스트 및 숫자(음수 점수 포함)는 원본 그대로 보존
  assert.equal(sheets.sanitizeCell("GmI_Normal"), "GmI_Normal");
  assert.equal(sheets.sanitizeCell(-10), -10);

  const req = sheets.buildBatchUpdateRequest({
    spreadsheetId: "sid_safe",
    liveBoard: {
      event: { name: "=HYPERLINK(\"http://bad\",\"click\")" },
      teams: [
        { name: "@EvilTeam", rank: 1, total: -10, gameScore: -10, bonus: 0, games: 1, kills: 0, damage: 0, chickens: 0, rows: [] },
        { name: "+PlusTeam", rank: 2, total: -20, gameScore: -20, bonus: 0, games: 1, kills: 0, damage: 0, chickens: 0, rows: [] },
      ],
    },
    careerTiers: [
      { key: "k1", ign: "=1+1", games: 4, kills: 8, damage: 1200, teamTopKills: 1 },
    ],
    liveBoardMinRows: 6,
  });

  assert.equal(req.body.valueInputOption, "RAW");
  const liveRows = req.body.data[0].values;
  assert.equal(liveRows.length, 7); // 헤더 1 + 6팀 슬롯 (3~6번 슬롯 빈 셀 패딩으로 이전 회차 잔여 행 제거)
  assert.equal(liveRows[1][1], "'@EvilTeam");
  assert.equal(liveRows[1][2], -10); // 음수 숫자는 그대로 숫자
  assert.equal(liveRows[1][13], "'=HYPERLINK(\"http://bad\",\"click\")");
  assert.equal(liveRows[2][1], "'+PlusTeam");
  for (let r = 3; r <= 6; r++) {
    assert.equal(liveRows[r].every((c) => c === ""), true);
  }
  const careerRows = req.body.data[1].values;
  assert.equal(careerRows[1][2], "'=1+1");
});

test("동주 시트 v4.2 GMI티어표 탭 빌더: 개인점수 1~9T · <10판 경쟁전 블렌딩 · 첫참가 · 수식 이스케이프", () => {
  assert.equal(sheets.TABS.GMI_TIER_TABLE, "GMI티어표");
  assert.equal(sheets.DONGJU_SPREADSHEET_ID, "1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE");

  const req = sheets.buildBatchUpdateRequest({
    spreadsheetId: sheets.DONGJU_SPREADSHEET_ID,
    gmiTierTable: [
      { ign: "GmI_yoonpyo", discordName: "윤표", games: 12, kills: 49, damage: 5736 },
      {
        ign: "GmI_bbubbu",
        discordName: "뿌뿌",
        games: 4,
        kills: 8,
        damage: 1200,
        rankedStats: { tier: "Master", roundsPlayed: 80, avgDamage: 400, avgKills: 2.5 },
      },
      { ign: "Gmi_brw", discordName: "=카마", games: 26, kills: 17, damage: 2749, chickens: 9 },
      { ign: "GmI_First", discordName: "신입", games: 0 },
    ],
    updatedAt: Date.parse("2026-12-12T13:00:00Z"),
  });

  assert.equal(req.url, "https://sheets.googleapis.com/v4/spreadsheets/1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE/values:batchUpdate");
  assert.equal(req.body.data.length, 1);
  assert.equal(req.body.data[0].range, "'GMI티어표'!A1");

  const rows = req.body.data[0].values;
  assert.equal(rows.length, 5); // 헤더 1 + 4명
  assert.equal(rows[0][1], "티어");
  assert.equal(rows[0][8], "개인점수");
  assert.equal(rows[0][12], "최종점수");

  // 1위 윤표 (1T)
  assert.equal(rows[1][0], 1);
  assert.equal(rows[1][1], "1T");
  assert.equal(rows[1][3], "GmI_yoonpyo");
  assert.equal(rows[1][14], "킬내기(10판+)");

  // 2위 뿌뿌 (경쟁전 보정)
  assert.equal(rows[2][3], "GmI_bbubbu");
  assert.equal(rows[2][9], "Master");
  assert.equal(rows[2][10], 400);
  assert.equal(rows[2][14], "킬내기+경쟁전 보정");

  // 3위 카마 (수식 주입 이스케이프 '=카마, 치킨 무시 개인점수 1.71)
  assert.equal(rows[3][3], "Gmi_brw");
  assert.equal(rows[3][4], "'=카마");
  assert.equal(rows[3][8], 1.71);

  // 4행 첫참가
  assert.equal(rows[4][0], "");
  assert.equal(rows[4][1], "첫참가");
  assert.equal(rows[4][2], "첫참가");
  assert.equal(rows[4][3], "GmI_First");
  assert.equal(rows[4][14], "첫참가");
});
