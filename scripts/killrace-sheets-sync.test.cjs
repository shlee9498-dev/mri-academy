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

test("동주 시트 v4.2 GMI티어표 VLOOKUP 양방향(배그닉/디코닉) · D/E 수식 보존 · 잔여행 클리어 · 수식 이스케이프", async () => {
  assert.equal(sheets.TABS.GMI_TIER_TABLE, "GMI티어표");
  assert.equal(sheets.DONGJU_SPREADSHEET_ID, "1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE");

  // 실시트 기존 A1:C12 모사: 1~2행 타이틀, 3행 헤더(B3='티어'), 4~11행 기존 8개 행(끝에 '신규추가' 템플릿 1행 포함)
  const existingGmiRows = [
    ["GmI 공식 킬내기 티어표 v4.2", "", ""],
    ["D·E열 수식 수정 금지", "", ""],
    ["닉네임", "티어", "구분"],
    ["OldPlayer1", "1", "배그닉"],
    ["OldPlayer2", "2", "배그닉"],
    ["OldPlayer3", "3", "배그닉"],
    ["OldPlayer4", "4", "배그닉"],
    ["OldPlayer5", "5", "배그닉"],
    ["OldPlayer6", "6", "배그닉"],
    ["OldPlayer7", "7", "배그닉"],
    ["OldPlayer8", "8", "배그닉"],
    ["", "", "신규추가"],
  ];

  const samplePlayers = [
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
  ];

  const req = sheets.buildBatchUpdateRequest({
    spreadsheetId: sheets.DONGJU_SPREADSHEET_ID,
    gmiTierTable: samplePlayers,
    existingGmiRows,
    updatedAt: Date.parse("2026-12-12T13:00:00Z"),
  });

  assert.equal(req.url, "https://sheets.googleapis.com/v4/spreadsheets/1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE/values:batchUpdate");
  assert.equal(req.body.data.length, 2);

  // D열(사망감점) · E열(목표할당) 및 1~3행 A:E 헤더는 어떤 범위에도 절대 포함되지 않는다!
  const acEntry = req.body.data[0];
  const fmEntry = req.body.data[1];
  assert.equal(acEntry.range, "'GMI티어표'!A4:C12");
  assert.equal(fmEntry.range, "'GMI티어표'!F3:M12");
  for (const d of req.body.data) {
    assert.doesNotMatch(d.range, /![A-E]*[DE]\d|!A[123]:/, `D/E열 또는 A1~3 헤더를 덮어쓰는 범위 감지: ${d.range}`);
  }

  // A:C 양방향 VLOOKUP 행 검증: 4명 × (배그닉 + 디코닉) = 8행 + 보존된 '신규추가' 템플릿 1행 = 9행
  assert.equal(acEntry.values.length, 9);
  // 1위 윤표 (배그닉 + 디코닉 동일 숫자 티어 1)
  assert.deepEqual(acEntry.values[0], ["GmI_yoonpyo", 1, "배그닉"]);
  assert.deepEqual(acEntry.values[1], ["윤표", 1, "디코닉"]);
  // 2위 뿌뿌 (배그닉 + 디코닉)
  assert.equal(acEntry.values[2][0], "GmI_bbubbu");
  assert.equal(acEntry.values[2][2], "배그닉");
  assert.equal(acEntry.values[3][0], "뿌뿌");
  assert.equal(acEntry.values[3][1], acEntry.values[2][1]);
  assert.equal(acEntry.values[3][2], "디코닉");
  // 3위 카마 (수식 주입 이스케이프 '=카마)
  assert.equal(acEntry.values[4][0], "Gmi_brw");
  assert.equal(acEntry.values[5][0], "'=카마");
  assert.equal(acEntry.values[5][2], "디코닉");
  // 첫참가 (B열은 숫자 티어 대신 빈 문자열 "")
  assert.deepEqual(acEntry.values[6], ["GmI_First", "", "배그닉"]);
  assert.deepEqual(acEntry.values[7], ["신입", "", "디코닉"]);
  // 기존 '신규추가' 템플릿 행 보존
  assert.deepEqual(acEntry.values[8], ["", "", "신규추가"]);

  // F:M 산정 근거 열 검증 (F3:M3 헤더 + 9 데이터 행 = 10행)
  assert.equal(fmEntry.values.length, 10);
  assert.deepEqual(fmEntry.values[0], ["티어라벨", "판수", "판당킬", "판당딜", "개인점수", "경쟁전보정", "산정근거", "갱신시각"]);
  assert.equal(fmEntry.values[1][0], "챌린저");
  assert.equal(fmEntry.values[1][6], "킬내기(10판+)");
  assert.match(fmEntry.values[3][5], /Master 400딜/);
  assert.equal(fmEntry.values[3][6], "킬내기+경쟁전 보정");
  assert.equal(fmEntry.values[5][4], 1.71);
  assert.equal(fmEntry.values[7][0], "첫참가");

  // 선수 수가 이전(12행)보다 줄어들었을 때 잔여 행 빈 셀 클리어 확인 (Secondary 7)
  const shrunk = sheets.buildBatchUpdateRequest({
    spreadsheetId: sheets.DONGJU_SPREADSHEET_ID,
    gmiTierTable: [{ ign: "OnlyOne", games: 10, kills: 20, damage: 3000 }],
    existingGmiRows,
  });
  assert.equal(shrunk.body.data[0].range, "'GMI티어표'!A4:C12");
  assert.equal(shrunk.body.data[0].values.length, 9);
  assert.deepEqual(shrunk.body.data[0].values[0], ["OnlyOne", 1, "배그닉"]);
  assert.deepEqual(shrunk.body.data[0].values[1], ["", "", "신규추가"]);
  for (let i = 2; i < 9; i++) {
    assert.deepEqual(shrunk.body.data[0].values[i], ["", "", ""], `잔여행 ${i} 클리어 누락`);
    assert.equal(shrunk.body.data[1].values[i + 1].every((c) => c === ""), true);
  }

  // 라이브 sync() 가 먼저 GET GMI티어표!A1:C500 으로 헤더/행수를 읽은 뒤 D:E 를 피해 batchUpdate 호출하는지 검증
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const saJson = JSON.stringify({
    client_email: "killrace-bot@test-project.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    token_uri: "https://oauth2.googleapis.com/token",
  });
  const calls = [];
  const adapter = sheets.createSheetsSync({
    env: { KILLRACE_SHEETS_ID: sheets.DONGJU_SPREADSHEET_ID, KILLRACE_SHEETS_SA: Buffer.from(saJson).toString("base64") },
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body });
      if (new URL(url).hostname === "oauth2.googleapis.com") {
        return { ok: true, status: 200, json: async () => ({ access_token: "tok_gmi", expires_in: 3600 }) };
      }
      if (init.method === "GET") {
        return { ok: true, status: 200, json: async () => ({ values: existingGmiRows }) };
      }
      return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: 99, totalUpdatedRows: 10 }) };
    },
    now: () => Date.parse("2026-12-12T13:00:00Z"),
    log: { warn() {}, log() {} },
  });
  const liveRes = await adapter.sync({ gmiTierTable: samplePlayers });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.dryRun, false);
  assert.equal(calls.length, 3); // 1: OAuth token, 2: GET A1:C500, 3: POST batchUpdate
  assert.equal(calls[1].method, "GET");
  assert.match(calls[1].url, /values\/.*A1%3AC500/);
  assert.equal(calls[2].method, "POST");
  const sentBody = JSON.parse(calls[2].body);
  assert.deepEqual(sentBody.data.map((d) => d.range), ["'GMI티어표'!A4:C12", "'GMI티어표'!F3:M12"]);
});

test("buildGmiTierTsv: 동주 시트 GMI티어표 수동 복붙 TSV · D:E 수식 보호 · 1:9/잠정/한칸제한/지난시즌참고 출력", () => {
  const rows = [
    {
      ign: "Gmi_brw", discordName: "카마", prevTier: 4, rawTier: 9, tier: 9, stepCapped: false,
      tierLabel: "브론즈", games: 12, killsPerGame: 0.5, avgDmg: 71, personalScore: 1.21, teamScore: 1.28,
      finalScore: 1.22, provisional: false, blendMode: "killrace_only", isFirstParticipation: false,
      archiveRef: { tier: 7, games: 19, avgDmg: 110 },
    },
    {
      ign: "GmI_Rising", discordName: "급상승", prevTier: 6, rawTier: 3, tier: 5, stepCapped: true,
      tierLabel: "에메랄드", games: 4, killsPerGame: 2.5, avgDmg: 350, personalScore: 6.0, teamScore: 5.0,
      finalScore: 5.9, provisional: true, blendMode: "killrace_low_sample", isFirstParticipation: false,
    },
  ];
  const exp = sheets.buildGmiTierTsv(rows, { updatedAt: "2026-12-12T14:30:00Z" });
  assert.equal(exp.tabName, "GMI티어표");
  assert.deepEqual(exp.formulaProtectedCols, ["D", "E"]);
  assert.match(exp.acRange, /^A4:C\d+$/);
  assert.match(exp.fmRange, /^F3:M\d+$/);
  assert.match(exp.acTsv, /Gmi_brw\t9\t배그닉/);
  assert.match(exp.acTsv, /카마\t9\t디코닉/);
  assert.match(exp.tsv, /Gmi_brw\t카마\t4\t9\t9\t-\t브론즈\t12\t0\.5\t71\t1\.21\t1\.28\t1\.22\t확정\t7T\(19판\/110딜\)/);
  assert.match(exp.tsv, /GmI_Rising\t급상승\t6\t5\t3\t제한적용\t에메랄드\t4\t2\.5\t350\t6\t5\t5\.9\t잠정/);
});
