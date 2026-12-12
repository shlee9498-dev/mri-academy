"use strict";
// node --test scripts/killrace-v5-sheet.test.cjs
// q_1797158 + q_1797159 + q_1797160 + q_1797161 + q_1797162 통합 회귀/단위 테스트
// - TIER_ALLOT (+30% · ×80%), 티어별 사망감점표, 기여 0 사망만 티어 감점(4대 경계값), 상금 0
// - 배치(잠정) 폴백 (GmI_MinChun, yoonpyo, bbak, ILLPI, RED 검증) 및 이번 주 기록 시 자동 교체
// - sync-sheet 덮어쓰기 보호 + 101행+ D/E 수식 확장
// - 킬내기 v5 시트(GmI HEX 팔레트 · 손입력 🟡→봇확정 🟢 자동덮어쓰기 · 컷초과 0점 · 미등록 빨간줄)
// - 공개 GET /api/killrace/v5-sheet (15초 캐시 · CORS · ⏳ 대기 · 🔥 핫 · 💤 2연속0) & /v5-demo-round9
// - admin-only /sheets/inspect · /batch-update · /test-4tabs(원복 100% 검증) · /setup-v5 인증 401/403 & 시트ID 락

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const kr = require("../killrace.cjs");
const tierMod = require("../killrace-tier.cjs");
const tiersMod = require("../killrace-tiers.cjs");
const sheetsMod = require("../killrace-sheets-sync.cjs");
const capMod = require("../killrace-captain.cjs");
const v5Mod = require("../killrace-v5-sheet.cjs");

function makeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    status(c) { this.code = c; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    json(b) { this.body = b; return this; },
  };
}

function makeMockSheetsSync(initialGridByTab = {}, { failOnReadAfterWrite = false } = {}) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const saJson = JSON.stringify({
    client_email: "killrace-v5-test@test.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    token_uri: "https://oauth2.googleapis.com/token",
  });

  // 탭별 격자 저장소 (range string -> values 2D array)
  const store = new Map();
  for (const [k, v] of Object.entries(initialGridByTab)) {
    store.set(k, JSON.parse(JSON.stringify(v)));
  }
  const sheetTabs = [
    { sheetId: 101, title: "설정_룰북", index: 0, gridProperties: { rowCount: 100, columnCount: 20 } },
    { sheetId: 102, title: "GMI티어표", index: 1, gridProperties: { rowCount: 200, columnCount: 15 } },
    { sheetId: 103, title: "4대4", index: 2, gridProperties: { rowCount: 100, columnCount: 20 } },
    { sheetId: 104, title: "4대4대4", index: 3, gridProperties: { rowCount: 100, columnCount: 20 } },
    { sheetId: 105, title: "대형전", index: 4, gridProperties: { rowCount: 100, columnCount: 20 } },
    { sheetId: 106, title: "깐부전", index: 5, gridProperties: { rowCount: 100, columnCount: 20 } },
    { sheetId: 107, title: "역대기록", index: 6, gridProperties: { rowCount: 100, columnCount: 20 } },
  ];
  const calls = [];
  let writeCount = 0;

  const adapter = sheetsMod.createSheetsSync({
    env: {
      KILLRACE_SHEETS_ID: sheetsMod.DONGJU_SPREADSHEET_ID,
      KILLRACE_SHEETS_SA: Buffer.from(saJson).toString("base64"),
    },
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      let parsedBody = null;
      if (init.body && typeof init.body === "string" && init.body.trim().startsWith("{")) {
        try { parsedBody = JSON.parse(init.body); } catch (_) { parsedBody = init.body; }
      }
      calls.push({ method: init.method || "GET", pathname: u.pathname, search: u.search, body: parsedBody });
      if (u.hostname === "oauth2.googleapis.com") {
        return { ok: true, status: 200, json: async () => ({ access_token: "mock_v5_tok", expires_in: 3600 }) };
      }
      if (u.pathname.endsWith(":batchUpdate") && !u.pathname.includes("/values:")) {
        const reqs = (JSON.parse(init.body).requests) || [];
        const replies = reqs.map((r) => {
          if (r.addSheet) {
            const props = { sheetId: 999, ...r.addSheet.properties };
            sheetTabs.unshift(props);
            return { addSheet: { properties: props } };
          }
          return {};
        });
        return { ok: true, status: 200, json: async () => ({ replies }) };
      }
      if (u.pathname.endsWith("/values:batchUpdate")) {
        writeCount += 1;
        const body = JSON.parse(init.body);
        let totalCells = 0;
        for (const d of body.data || []) {
          store.set(d.range, JSON.parse(JSON.stringify(d.values || [])));
          totalCells += (d.values || []).reduce((s, r) => s + r.length, 0);
        }
        return { ok: true, status: 200, json: async () => ({ totalUpdatedCells: totalCells, totalUpdatedRows: (body.data || []).length }) };
      }
      if (u.pathname.endsWith("/values:batchGet")) {
        const ranges = u.searchParams.getAll("ranges");
        const opt = u.searchParams.get("valueRenderOption");
        if (failOnReadAfterWrite && writeCount === 1 && opt === "FORMATTED_VALUE") {
          return { ok: false, status: 500, json: async () => ({}) };
        }
        const valueRanges = ranges.map((rg) => ({
          range: rg,
          values: JSON.parse(JSON.stringify(store.get(rg) || [])),
        }));
        return { ok: true, status: 200, json: async () => ({ valueRanges }) };
      }
      // GET metadata
      return {
        ok: true,
        status: 200,
        json: async () => ({
          spreadsheetId: sheetsMod.DONGJU_SPREADSHEET_ID,
          properties: { title: "동주 GmI 킬내기 시트" },
          sheets: sheetTabs.map((p) => ({ properties: p })),
        }),
      };
    },
    now: () => Date.parse("2026-12-13T11:30:00Z"),
    log: { warn() {}, log() {} },
  });

  return { adapter, store, sheetTabs, calls };
}

// ═══════════════ 1. q_1797159 + q_1797160 정본 수치 · 기여 0 사망 경계값 4건 · 상금 0 ═══════════════

test("q_1797159/q_1797160 정본: TIER_ALLOT(+30%/×80%) · 티어별 사망감점표 · 기여 0 사망 4대 경계값 · 상금 0", () => {
  // 1) TIER_ALLOT & TIER_GOAL_80 전 구간
  assert.deepEqual(kr.TIER_ALLOT, { 1: 83, 1.5: 72, 2: 55, 3: 42, 4: 35, 5: 29, 6: 21, 7: 17, 8: 14, 9: 10 });
  assert.deepEqual(kr.TIER_GOAL_80, { 1: 66, 1.5: 57, 2: 44, 3: 33, 4: 28, 5: 23, 6: 17, 7: 14, 8: 11, 9: 8 });
  assert.equal(kr.tierAllotOf(null), 17);
  assert.equal(kr.tierGoal80Of(null), 14);

  // 2) 티어별 사망감점 정본 (1T/1.5T:-5 · 2~3T:-4 · 4~5T:-3 · 6~7T:-2 · 8~9T:-1 · 배치전/첫참가/null:-2)
  assert.deepEqual(
    [1, 1.5, 2, 3, 4, 5, 6, 7, 8, 9, null, undefined, ""].map(kr.tierDeathPenaltyOf),
    [5, 5, 4, 4, 3, 3, 2, 2, 1, 1, 2, 2, 2]
  );

  // 3) 기여 0 사망 4대 경계값 검증 (q_1797160 §3)
  // (1) 빈칸(미입력) 오감점 차단
  assert.equal(kr.isZeroContrib("", ""), false);
  assert.equal(kr.isZeroContrib(null, null), false);
  assert.equal(kr.isZeroContrib(0, ""), false);
  assert.equal(kr.isZeroContrib("", 0), false);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 1, dead: true, kills: "", damage: "" }), 0);

  // (2) 100딜 경계: 99딜 감점 / 100딜 감점 0
  assert.equal(kr.isZeroContrib(0, 99), true);
  assert.equal(kr.isZeroContrib(0, 100), false);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 1, dead: true, kills: 0, damage: 99 }), 5);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 1, dead: true, kills: 0, damage: 100 }), 0);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 3, dead: true, kills: 0, damage: 0 }), 4);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: null, dead: true, kills: 0, damage: 50 }), 2);

  // (3) 1킬+50딜 또는 0킬+100딜 -> 감점 0 / 생존 시에도 감점 0
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 1, dead: true, kills: 1, damage: 50 }), 0);
  assert.equal(kr.zeroContribDeathPenaltyOf({ tier: 2, dead: false, kills: 0, damage: 20 }), 0);

  // (4) scoreGame zeroContribOnly + 이탈(-10 고정 우선)
  const gZero = kr._test.scoreGame({
    zeroContribOnly: true,
    penBySlot: { 1: 5, 2: 4, 3: 3, 4: 2 },
    deadSlots: [1, 2, 3, 4],
    place: 2,
    members: [
      { slot: 1, kills: 0, damage: 99 },  // 기여 0 사망 → -5
      { slot: 2, kills: 0, damage: 100 }, // 100딜 → 감점 0!
      { slot: 3, kills: 1, damage: 50 },  // 1킬 → 감점 0!
      { slot: 4, kills: 0, damage: 0 },   // 기여 0 사망 → -2
    ],
  });
  assert.equal(gZero.penalty, 7); // 5 + 2만 감점 (슬롯 2·3 면제!)
  assert.equal(gZero.score, 1 + 2 - 7); // 1킬 + floor(249/100)=2 - 7 = -4

  const gLeave = kr._test.scoreGame({
    zeroContribOnly: true,
    penBySlot: { 1: 5 },
    deadSlots: [1],
    place: 2,
    leave: true,
    members: [{ slot: 1, kills: 10, damage: 1200 }],
  });
  assert.equal(gLeave.score, -10); // 이탈 -10 고정 우선

  // 4) 상금 0 · 벌칙만 유지
  assert.equal(kr.PRIZE_POOL_MAX_KRW, 0);
  assert.equal(kr._test.normEventConfig({ prizePoolKrw: 500_000 }, 20).prizePoolKrw, 0);
  const split = capMod.computePrizeSplit({
    players: [{ slot: 1, ign: "A", quotaPts: 40, kills: 20, damage: 2000, isRookieStarter: true }],
    prizePoolKrw: 200_000,
  });
  assert.equal(split.prizePoolKrw, 0);
  assert.equal(split.members[0].prizeKrw, 0);
  assert.equal(split.members[0].attainmentCapped, undefined);
});

// ═══════════════ 2. 배치(잠정) 폴백 — GmI_MinChun, yoonpyo, bbak, ILLPI, RED + 자동 교체 + 완전신규 ═══════════════

test("배치(잠정) 정본: 대표 5인(GmI_MinChun/yoonpyo/bbak/ILLPI/RED) 산정 · 이번 주 기록 시 자동 교체 · 완전신규 첫참가 · GMI티어표 표기", async () => {
  // 시나리오:
  // - 이번 시즌(official): GmI_HYE0N(10판), Gmi_brw(12판)만 기록 보유
  // - 지난 시즌(beta 1~8회): GmI_MinChun(12판 최상위 1T), GmI_bbak(8판 중상위 3T)
  // - 경쟁전 20판+ 스냅샷: GmI_MinChun(Master 480딜 -> effectiveAdr 500 = 1T), yoonpyo(Survivor 460딜 -> 505 = 1T, 단 최신 시즌 5판 미만은 스킵하고 과거 45판 시즌 채택!)
  // - 동주 기준선 최후 폴백: GmI_RED (기록·스냅샷 모두 없는 기존 클랜원 -> 3T), GmI_ILLPI (기록·스냅샷 없음 -> 8T)
  // - 완전 신규: GmI_BrandNew (기록·경쟁전·기준선 모두 없음 -> 첫참가)
  let minChunPlayedCurrent = false;

  const fakeCareer = {
    career: async (_ids, { season }) => {
      if (season === "beta") {
        return {
          season: "beta",
          events: [1, 2, 3, 4, 5, 6, 7, 9],
          updatedAt: "2026-12-13T01:00:00.000Z",
          players: [
            { ign: "GmI_MinChun", games: 12, kills: 54, damage: 6400, killsPerGame: 4.5, damagePerGame: 533, aka: [] },
            { ign: "GmI_bbak", games: 8, kills: 20, damage: 2800, killsPerGame: 2.5, damagePerGame: 350, aka: [] },
            { ign: "GmI_ArchiveLow", games: 10, kills: 5, damage: 900, killsPerGame: 0.5, damagePerGame: 90, aka: [] },
          ],
        };
      }
      const curPlayers = [
        { ign: "GmI_HYE0N", games: 10, kills: 35, damage: 4500, killsPerGame: 3.5, damagePerGame: 450, aka: [] },
        { ign: "Gmi_brw", games: 12, kills: 8, damage: 1200, killsPerGame: 0.67, damagePerGame: 100, aka: [] },
      ];
      if (minChunPlayedCurrent) {
        curPlayers.push({ ign: "GmI_MinChun", games: 2, kills: 10, damage: 1200, killsPerGame: 5.0, damagePerGame: 600, aka: [] });
      }
      return {
        season: "official",
        events: [10],
        updatedAt: "2026-12-13T01:00:00.000Z",
        players: curPlayers,
      };
    },
  };

  const sbSelect = async (table) => {
    if (table === "clan_registry") {
      return [
        { pubg_name: "GmI_MinChun", discord_name: "민천", account_id: "account." + "1".repeat(32), platform: "steam" },
        { pubg_name: "yoonpyo", discord_name: "윤표", account_id: "account." + "2".repeat(32), platform: "steam" },
        { pubg_name: "bbak", discord_name: "빡", account_id: "account." + "3".repeat(32), platform: "steam" },
        { pubg_name: "ILLPI", discord_name: "일피", account_id: "account." + "4".repeat(32), platform: "steam" },
        { pubg_name: "RED", discord_name: "레드", account_id: "account." + "5".repeat(32), platform: "steam" },
        { pubg_name: "GmI_BrandNew", discord_name: "완전신입", account_id: "account." + "6".repeat(32), platform: "steam" },
      ];
    }
    if (table === "student_snapshots") {
      return [
        // yoonpyo: 최신 시즌 5판(20판 미달 → 스킵) + 과거 최고 시즌 45판 Survivor 460딜(effectiveAdr 505 → 1T!)
        { player_name: "yoonpyo", account_id: "account." + "2".repeat(32), tier: "Gold", avg_damage: 150, avg_kills: 1.0, rounds_played: 5, season_id: "s44" },
        { player_name: "yoonpyo", account_id: "account." + "2".repeat(32), tier: "Survivor", best_rank_point: 3800, avg_damage: 460, avg_kills: 3.1, rounds_played: 45, season_id: "s42" },
        // GmI_MinChun: Master 480딜 (effectiveAdr 500 → 1T) + 1~8회 12판 1T → 7:3 블렌딩 = 1T
        { player_name: "GmI_MinChun", account_id: "account." + "1".repeat(32), tier: "Master", best_rank_point: 3650, avg_damage: 480, avg_kills: 3.2, rounds_played: 80, season_id: "s43" },
      ];
    }
    return [];
  };

  const api = tiersMod.createTiers({
    sbSelect,
    career: fakeCareer,
    now: () => Date.parse("2026-12-13T01:40:00Z"),
    log: { warn() {} },
  });

  // 1) 이번 주 0판 상태 조회 → 대표 5인 전원 누락 없이 배치(잠정) 숫자 티어 1~9 부여!
  const r1 = makeRes();
  await api.get({ query: { season: "current" } }, r1);
  assert.equal(r1.code, 200);
  const byIgn = Object.fromEntries(r1.body.list.map((x) => [x.ign, x]));

  // GmI_MinChun: 예전 킬내기 12판(1T) + 경쟁전 마스터 480딜(1T) → archive_and_ranked 1T 배치(잠정)
  assert.equal(byIgn.GmI_MinChun.tier, 1);
  assert.equal(byIgn.GmI_MinChun.isPlacementProvisional, true);
  assert.equal(byIgn.GmI_MinChun.isFirstParticipation, false);
  assert.equal(byIgn.GmI_MinChun.tierSource, "placement_provisional");
  assert.equal(byIgn.GmI_MinChun.placementBasis, "archive_and_ranked");
  assert.equal(byIgn.GmI_MinChun.provisionalLabel, "배치(잠정)");

  // yoonpyo: 20판+ 최고 시즌(Survivor 460딜 → 505 → 1T) 선택 → ranked_only 1T 배치(잠정)
  assert.equal(byIgn.yoonpyo.tier, 1);
  assert.equal(byIgn.yoonpyo.isPlacementProvisional, true);
  assert.equal(byIgn.yoonpyo.placementBasis, "ranked_only");
  assert.equal(byIgn.yoonpyo.provisionalLabel, "배치(잠정)");

  // bbak (archive GmI_bbak 8판 매칭): archive_only 배치(잠정)
  const bbakRow = byIgn.GmI_bbak || byIgn.bbak;
  assert.ok(bbakRow);
  assert.equal(bbakRow.isPlacementProvisional, true);
  assert.equal(bbakRow.placementBasis, "archive_only");
  assert.ok(bbakRow.tier >= 1 && bbakRow.tier <= 9);

  // RED (기록·경쟁전 없음 → DONGJU_BASELINE_TIERS gmi_red: 3T 최후 폴백 배치(잠정))
  assert.equal(byIgn.RED.tier, 3);
  assert.equal(byIgn.RED.isPlacementProvisional, true);
  assert.equal(byIgn.RED.placementBasis, "dongju_baseline");
  assert.equal(byIgn.RED.provisionalLabel, "배치(잠정)");

  // ILLPI (기록·경쟁전 없음 → DONGJU_BASELINE_TIERS gmi_illpi: 8T 최후 폴백 배치(잠정))
  assert.equal(byIgn.ILLPI.tier, 8);
  assert.equal(byIgn.ILLPI.isPlacementProvisional, true);
  assert.equal(byIgn.ILLPI.placementBasis, "dongju_baseline");
  assert.equal(byIgn.ILLPI.provisionalLabel, "배치(잠정)");

  // GmI_BrandNew: 완전 신규만 첫참가 유지!
  assert.equal(byIgn.GmI_BrandNew.isFirstParticipation, true);
  assert.equal(byIgn.GmI_BrandNew.tier, null);
  assert.equal(byIgn.GmI_BrandNew.tierLabel, "첫참가");

  // 2) 동주 시트 GMI티어표 출력 검증: 배치(잠정)는 B열 숫자 1~9, F열 '· 배치(잠정)', L열 '배치(잠정)' · 첫참가만 B열 ""
  const gmi = sheetsMod.buildGmiTierTableRows(r1.body.list, { gmiTierMinRows: 0 });
  const minChunIdx = gmi.acValues.findIndex((r) => r[0] === "GmI_MinChun");
  assert.ok(minChunIdx >= 0);
  assert.equal(gmi.acValues[minChunIdx][1], 1); // B열 숫자 티어 1 (VLOOKUP 정상 작동!)
  assert.match(gmi.fmValues[minChunIdx + 1][0], /배치\(잠정\)/); // F열 상태/라벨 반영
  assert.equal(gmi.fmValues[minChunIdx + 1][6], "배치(잠정)");  // L열 산정근거 = "배치(잠정)"

  const redIdx = gmi.acValues.findIndex((r) => r[0] === "RED");
  assert.ok(redIdx >= 0);
  assert.equal(gmi.acValues[redIdx][1], 3);
  assert.equal(gmi.fmValues[redIdx + 1][6], "배치(잠정)");

  const newIdx = gmi.acValues.findIndex((r) => r[0] === "GmI_BrandNew");
  assert.ok(newIdx >= 0);
  assert.equal(gmi.acValues[newIdx][1], ""); // 완전 신규만 빈칸(첫참가 폴백 -2/14)

  // 3) 이번 주(공식 시즌) 기록이 생기면 즉시 배치(잠정) → 실제 기록 기반 1:9 티어로 자동 교체!
  minChunPlayedCurrent = true;
  api.clearCaches();
  const r2 = makeRes();
  await api.get({ query: { season: "current" } }, r2);
  const mcAfter = r2.body.list.find((x) => x.ign === "GmI_MinChun");
  assert.equal(mcAfter.games, 2);
  assert.equal(mcAfter.isPlacementProvisional, false);
  assert.equal(mcAfter.tierSource, "blended"); // 2판(<10판) + 마스터 경쟁전 블렌딩!
  assert.equal(mcAfter.provisionalLabel, "잠정"); // 5판 이하 일반 잠정 (배치(잠정) 졸업)
  assert.equal(mcAfter.tier, 1);
});

// ═══════════════ 3. sync-sheet 덮어쓰기 보호 + 101행+ D/E 수식 확장 ═══════════════

test("sync-sheet 보호: 설정_룰북·4탭·GMI티어표 D/E 기존수식 차단 + 101행 이후 D/E 수식 자동 확장", () => {
  // 보호 탭 덮어쓰기 차단
  for (const badRange of ["'설정_룰북'!B11", "'설정_룰북'!I6:I16", "'4대4'!A1:E10", "'깐부전 (4:4 / 4:4)'!A1:D5", "'GMI티어표'!D4:E50", "'GMI티어표'!A1:C3"]) {
    assert.throws(() => sheetsMod.validateSyncWriteRanges([{ range: badRange, values: [["x"]] }]), /protected_/);
  }
  // 정상 GMI티어표 A4:C120 · F3:M120 은 통과
  assert.doesNotThrow(() =>
    sheetsMod.validateSyncWriteRanges([
      { range: "'GMI티어표'!A4:C120", values: [] },
      { range: "'GMI티어표'!F3:M120", values: [] },
    ])
  );

  // 101행 이후 D/E 수식 확장 (기존 1~100행은 절대 덮어쓰지 않고 101~105행만 행 시프트 복사, $절대참조 유지)
  const existingDE = [];
  for (let r = 1; r <= 100; r++) {
    if (r < 4) existingDE.push(["", ""]);
    else existingDE.push([
      `=IF(A${r}="","",IFERROR(INDEX('설정_룰북'!$I$6:$I$15,MATCH(B${r},'설정_룰북'!$F$6:$F$15,0)),'설정_룰북'!$I$16))`,
      `=IF(A${r}="","",IFERROR(INDEX('설정_룰북'!$K$6:$K$15,MATCH(B${r},'설정_룰북'!$F$6:$F$15,0)),'설정_룰북'!$K$16))`,
    ]);
  }
  const ext = sheetsMod.buildGmiFormulaExtension(existingDE, { dataStartRow: 4, endRow: 105 });
  assert.ok(ext);
  assert.equal(ext.range, "'GMI티어표'!D101:E105");
  assert.equal(ext.values.length, 5);
  assert.equal(
    ext.values[0][0],
    `=IF(A101="","",IFERROR(INDEX('설정_룰북'!$I$6:$I$15,MATCH(B101,'설정_룰북'!$F$6:$F$15,0)),'설정_룰북'!$I$16))`
  );
  assert.equal(
    ext.values[4][1],
    `=IF(A105="","",IFERROR(INDEX('설정_룰북'!$K$6:$K$15,MATCH(B105,'설정_룰북'!$F$6:$F$15,0)),'설정_룰북'!$K$16))`
  );
});

// ═══════════════ 4. 킬내기 v5 시트 구조 · GmI HEX · 안내 금지어 검증 · 봇 자동 덮어쓰기(🟡→🟢) ═══════════════

test("킬내기 v5: GmI HEX 팔레트 · 안내 문구 금지어 0건 · ISNUMBER 기여0 수식 · 🟡잠정→🟢확정 자동 덮어쓰기 · 컷초과 0점", async () => {
  // 1) 안내 문구 금지어 검증
  const guideAll = `${v5Mod.V5_GUIDE_LINE_1}\n${v5Mod.V5_GUIDE_LINE_2}`;
  for (const forbidden of ["30초", "제한시간 내 미입력 감점", "사망 체크", "150%캡", "차등 분배", "버닝"]) {
    assert.equal(guideAll.includes(forbidden), false, `안내 문구에 금지어 포함: ${forbidden}`);
  }
  assert.match(v5Mod.V5_GUIDE_LINE_1, /다음 판 비행기에서 뛰어내리기 전까지/);
  assert.match(v5Mod.V5_GUIDE_LINE_1, /22시 끝난 뒤 5분간/);

  // 2) GmI 6팀 고정 HEX 팔레트
  assert.equal(v5Mod.GMI_TEAM_PALETTE[0].obs, "#FF3352");
  assert.equal(v5Mod.GMI_TEAM_PALETTE[1].obs, "#00D9FF");
  assert.equal(v5Mod.GMI_TEAM_PALETTE[2].obs, "#1AE66B");
  assert.equal(v5Mod.GMI_TEAM_PALETTE[3].obs, "#B47CFF");
  assert.equal(v5Mod.GMI_TEAM_PALETTE[4].obs, "#FFB830");
  assert.equal(v5Mod.GMI_TEAM_PALETTE[5].obs, "#F0A3CF");

  // 3) 기여 0 사망 수식 ISNUMBER + <100 경계 확인
  const fPen = v5Mod.buildZeroContribPenaltyFormula(15);
  assert.match(fPen, /ISNUMBER\(F15\),ISNUMBER\(G15\),F15=0,G15<100/);
  const fScore = v5Mod.buildGameScoreFormula(15);
  assert.match(fScore, /시간 초과 · 0점/);
  assert.match(fScore, /이탈/);

  // 4) 손입력(🟡 잠정) → 봇 집계(🟢 확정) 자동 덮어쓰기 + 회색 차이 노트
  const ev = { id: 20, name: "v5 테스트", start: Date.parse("2026-12-13T20:00:00+09:00"), end: Date.parse("2026-12-13T22:00:00+09:00") };
  const initialGrid = v5Mod.buildV5SheetInitialValues({
    eventId: 20,
    teams: [{ name: "동주팀", captain: "동주", members: ["동주", "성인", "뿌뿌", "지녁"], goal: 120 }],
    updatedAtMs: Date.parse("2026-12-13T20:10:00+09:00"),
    ledgerRows: 20,
  });
  // 15행(1판)에 손입력(🟡 잠정)이 먼저 적혀 있음 (총 10킬 1100딜)
  initialGrid[v5Mod.V5_LEDGER_START_ROW - 1] = [
    1, "동주팀", v5Mod.STATUS_PROVISIONAL, "",
    "동주", 5, 550, "성인", 3, 350, "뿌뿌", 2, 200, "지녁", 0, 0,
    -2, 19, "", "", "20:05:00", "", "",
  ];

  const v5FullRange = `'킬내기 v5'!A1:W${v5Mod.V5_LEDGER_START_ROW + v5Mod.V5_MAX_LEDGER_ROWS}`;
  const mock = makeMockSheetsSync({ [v5FullRange]: initialGrid });
  const api = v5Mod.createV5SheetApi({
    sheetsSync: mock.adapter,
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "secret",
    now: () => Date.parse("2026-12-13T20:30:00+09:00"),
    log: { warn() {}, log() {} },
  });

  // 봇 확정 집계 (동주 봇 2킬 210딜 제외, 지녁 0킬 80딜 사망 → 7T -2 감점)
  const syncOut = await api.syncMatchToV5Sheet({
    ev,
    teamName: "동주팀",
    seq: 1,
    matchId: "match-v5-1",
    startedAtMs: Date.parse("2026-12-13T20:05:00+09:00"),
    place: 2,
    members: [
      { slot: 1, ign: "wuslrhdwb", discordName: "동주", tier: 2, kills: 5, damage: 550, botKills: 2, botDmg: 210, dead: true },
      { slot: 2, ign: "GmI_SIN", discordName: "성인", tier: 5, kills: 3, damage: 350, botKills: 0, botDmg: 0, dead: true },
      { slot: 3, ign: "GmI_bbubbu", discordName: "뿌뿌", tier: 3, kills: 2, damage: 200, botKills: 0, botDmg: 0, dead: true },
      { slot: 4, ign: "10040825", discordName: "지녁", tier: 7, kills: 0, damage: 80, botKills: 0, botDmg: 0, dead: true },
    ],
    unregisteredMembers: ["미등록유저"],
  });
  assert.equal(syncOut.ok, true);
  assert.equal(syncOut.dryRun, false);
  assert.equal(syncOut.overwroteManual, true);
  assert.equal(syncOut.targetRow, 15);
  assert.equal(syncOut.confirmed.status, "confirmed");
  assert.equal(syncOut.confirmed.statusLabel, "🟢 확정");
  assert.equal(syncOut.confirmed.kills, 8);        // 10 - 2 bot
  assert.equal(syncOut.confirmed.damage, 970);     // (550+350+200+80=1180) - 210 bot = 970
  assert.equal(syncOut.confirmed.zeroContribPenalty, 2); // 지녁(7T) 0킬 80딜만 -2
  assert.equal(syncOut.confirmed.score, 8 + 9 - 2); // 8킬 + floor(970/100)=9 - 2 = 15
  assert.equal(syncOut.confirmed.botExcluded.kills, 2);
  assert.equal(syncOut.confirmed.botExcluded.damage, 210);
  assert.equal(syncOut.confirmed.botExcluded.pointDiff, 4); // 2킬 + (11-9)딜점수 = 4점
  assert.match(syncOut.confirmed.diffNote, /봇 2킬 · 210딜 제외 → -4점 \| 손 10킬 → 확정 8킬/);
  // 미등록 빨간 줄 B2 업데이트 확인
  assert.deepEqual(mock.store.get("'킬내기 v5'!B2"), [["등록 필요: 미등록유저"]]);

  // 5) 컷 초과(started_at KST 22:02:00 > 22:00:59) → '시간 초과 · 0점'
  const cutOut = await api.syncMatchToV5Sheet({
    ev,
    teamName: "동주팀",
    seq: 2,
    matchId: "match-v5-late",
    startedAtMs: Date.parse("2026-12-13T22:02:00+09:00"),
    place: 1,
    members: [{ slot: 1, discordName: "동주", tier: 2, kills: 12, damage: 1500, dead: false }],
    dryRun: true,
  });
  assert.equal(cutOut.confirmed.status, "cutoff_exceeded");
  assert.equal(cutOut.confirmed.statusLabel, "시간 초과 · 0점");
  assert.equal(cutOut.confirmed.score, 0);
});

// ═══════════════ 5. 공개 GET /api/killrace/v5-sheet (15초 캐시 · CORS · ⏳/🔥/💤) & /v5-demo-round9 ═══════════════

test("공개 GET /api/killrace/v5-sheet (15초 캐시 · CORS · ⏳ 대기 · 🔥 핫 · 💤 2연속기여0) & /v5-demo-round9 시연", async () => {
  const demo = v5Mod.buildV5DemoRound9();
  assert.equal(demo.ok, true);
  assert.equal(demo.totalFrames, 6);

  // Frame 1 (🟡 잠정) → Frame 2 (🟢 확정 자동 덮어쓰기) 전환 확인
  const f1 = demo.frames[1].data;
  const f2 = demo.frames[2].data;
  assert.equal(f1.games[0].status, "provisional");
  assert.equal(f1.games[0].score, 26);
  assert.equal(f1.teams.find((t) => t.name === "현태팀").pendingLabel, "⏳ 1판 대기");
  assert.equal(f2.games[0].status, "confirmed");
  assert.equal(f2.games[0].score, 22);
  assert.equal(f2.games[0].botExcluded.kills, 2);
  assert.match(f2.games[0].manualDiff, /손 12킬 → 확정 10킬/);
  assert.ok(f2.games[0].confirmedAt);

  // Frame 4: 🔥 핫한 사람 & 💤 2판 연속 기여 0(카마)
  const f4 = demo.frames[4].data;
  assert.equal(f4.highlights.hotPlayer.nick, "동주");
  assert.ok(f4.highlights.coldStreakPlayers.some((p) => p.nick === "카마" && p.consecutiveZeroGames === 2));

  // Frame 5: 22:00+5분 유예 상태 & 컷 초과 판 제외(0점)
  const f5 = demo.frames[5].data;
  assert.equal(f5.event.inGrace, true);
  assert.equal(f5.games.some((g) => g.status === "cutoff_exceeded" && g.score === 0), true);
  assert.equal(f5.teams[0].name, "동주팀");
  assert.ok(f5.teams[0].attainmentPct >= 100);

  // HTTP GET /api/killrace/v5-sheet 캐시 15초 동작 & CORS 검증
  const v5Range = `'킬내기 v5'!A1:W${v5Mod.V5_LEDGER_START_ROW + v5Mod.V5_MAX_LEDGER_ROWS}`;
  const grid = v5Mod.buildV5SheetInitialValues({
    eventId: 10,
    teams: [
      { name: "1팀", captain: "동주", members: ["동주", "성인"], goal: 80 },
      { name: "2팀", captain: "현태", members: ["현태", "카마"], goal: 80 },
    ],
    unregisteredMembers: ["새멤버"],
    ledgerRows: 10,
  });
  grid[14] = [1, "1팀", "🟢 확정", "O", "동주", 6, 700, "성인", 2, 200, "", "", "", "", "", "", 0, 25, "", "", "20:10:00", "2026-12-13T11:30:00.000Z", "m1"];
  const mock = makeMockSheetsSync({ [v5Range]: grid });
  let clock = Date.parse("2026-12-13T11:31:00.000Z");
  const api = v5Mod.createV5SheetApi({
    sheetsSync: mock.adapter,
    isAdmin: () => false,
    now: () => clock,
    cacheTtlMs: 15_000,
    log: { warn() {}, log() {} },
  });

  const rA = makeRes();
  await api.getV5Sheet({ query: {} }, rA);
  assert.equal(rA.code, 200);
  assert.equal(rA.headers["access-control-allow-origin"], "*");
  assert.equal(rA.body.cached, false);
  assert.deepEqual(rA.body.unregisteredMembers, ["새멤버"]);
  assert.equal(rA.body.teams.find((t) => t.name === "2팀").pendingLabel, "⏳ 1판 대기");

  // 5초 뒤 재호출 → 메모리 캐시 히트 (Sheets API 재호출 0)
  clock += 5_000;
  const callsBefore = mock.calls.length;
  const rB = makeRes();
  await api.getV5Sheet({ query: {} }, rB);
  assert.equal(rB.body.cached, true);
  assert.equal(mock.calls.length, callsBefore);

  // /v5-demo-round9 단건 프레임 조회 및 잘못된 프레임 400
  const rDemo = makeRes();
  api.getDemoRound9({ query: { frame: "2" } }, rDemo);
  assert.equal(rDemo.code, 200);
  assert.equal(rDemo.body.frame, 2);
  const rDemoBad = makeRes();
  api.getDemoRound9({ query: { frame: "99" } }, rDemoBad);
  assert.equal(rDemoBad.code, 400);
});

// ═══════════════ 6. Admin-Only 시트 관리 엔드포인트 인증 거부(401/403) · 타겟락 · 4탭 원복 검증 · setup-v5 ═══════════════

test("Admin-Only 시트 관리: fail-closed 401/403 · 시트ID 락 403 · /inspect · /batch-update · /test-4tabs 100% 원복(에러 시에도) · /setup-v5", async () => {
  const mock = makeMockSheetsSync({
    "'설정_룰북'!A1:Z120": [["룰북", "티어표 감점"]],
    "'설정_룰북'!F16": [["첨참가"]],
    "'4대4'!B5:C6": [["", ""], ["=SUM(F5:F6)", ""]],
    "'4대4'!A1:E10": [["4대4 결과", "28"]],
  });

  // 1) isAdmin 미주입 → 403 forbidden (fail-closed)
  const noAuthApi = v5Mod.createV5SheetApi({ sheetsSync: mock.adapter, isAdmin: null, log: { warn() {}, log() {} } });
  for (const fn of [noAuthApi.getInspect, noAuthApi.postBatchUpdate, noAuthApi.postTest4Tabs, noAuthApi.postSetupV5, noAuthApi.postSyncMatch]) {
    const r = makeRes();
    await fn({ headers: {}, query: {}, body: {} }, r);
    assert.equal(r.code, 403);
  }

  // 2) 잘못된 키 → 401 unauthorized · 다른 spreadsheetId → 403 spreadsheet_id_mismatch
  const api = v5Mod.createV5SheetApi({
    sheetsSync: mock.adapter,
    isAdmin: (req) => req.headers && req.headers["x-admin-key"] === "admin-ok",
    now: () => Date.parse("2026-12-13T11:30:00.000Z"),
    log: { warn() {}, log() {} },
  });
  const adminHdr = { "x-admin-key": "admin-ok" };

  for (const fn of [api.getInspect, api.postBatchUpdate, api.postTest4Tabs, api.postSetupV5, api.postSyncMatch]) {
    const r401 = makeRes();
    await fn({ headers: { "x-admin-key": "wrong" }, query: {}, body: {} }, r401);
    assert.equal(r401.code, 401);
  }
  const rMismatch = makeRes();
  await api.getInspect({ headers: adminHdr, query: { spreadsheetId: "OTHER_SHEET_ID" } }, rMismatch);
  assert.equal(rMismatch.code, 403);
  assert.equal(rMismatch.body.error.code, "spreadsheet_id_mismatch");

  // 3) GET /api/killrace/sheets/inspect
  const rIns = makeRes();
  await api.getInspect({ headers: adminHdr, query: { tabs: "설정_룰북" } }, rIns);
  assert.equal(rIns.code, 200);
  assert.equal(rIns.body.tabs.length, 7);
  assert.equal(rIns.body.inspected.length, 1);

  // 4) POST /api/killrace/sheets/batch-update (dryRun → live)
  const rDry = makeRes();
  await api.postBatchUpdate({
    headers: adminHdr,
    body: { dryRun: true, valueInputOption: "USER_ENTERED", updates: [{ range: "'설정_룰북'!F16", values: [["첫참가"]] }] },
  }, rDry);
  assert.equal(rDry.code, 200);
  assert.equal(rDry.body.dryRun, true);
  assert.deepEqual(mock.store.get("'설정_룰북'!F16"), [["첨참가"]]); // dryRun은 실제 미수정

  const rUpd = makeRes();
  await api.postBatchUpdate({
    headers: adminHdr,
    body: { valueInputOption: "USER_ENTERED", updates: [{ range: "'설정_룰북'!F16", values: [["첫참가"]] }] },
  }, rUpd);
  assert.equal(rUpd.code, 200);
  assert.deepEqual(rUpd.body.before[0].values, [["첨참가"]]);
  assert.deepEqual(mock.store.get("'설정_룰북'!F16"), [["첫참가"]]);

  // 5) POST /api/killrace/sheets/test-4tabs — 가짜 입력 → 결과 읽기 → 100% 원복 & 전/후 일치 검증
  const rTest = makeRes();
  await api.postTest4Tabs({
    headers: adminHdr,
    body: {
      tests: [{
        tab: "4대4",
        writeRanges: [{ range: "'4대4'!B5:C6", values: [["__FAKE_P1__", "10"], ["__FAKE_P2__", "20"]] }],
        readRanges: ["'4대4'!A1:E10"],
      }],
    },
  }, rTest);
  assert.equal(rTest.code, 200);
  assert.equal(rTest.body.ok, true);
  assert.equal(rTest.body.restored, true);
  assert.equal(rTest.body.restoreMatched, true);
  assert.deepEqual(rTest.body.restoreDiffs, []);
  // 원본 수식 "=SUM(F5:F6)" 100% 원복 검증!
  assert.deepEqual(mock.store.get("'4대4'!B5:C6"), [["", ""], ["=SUM(F5:F6)", ""]]);

  // 5b) 중간 읽기 오류 발생 시에도 finally 에서 100% 원복되는지 검증
  const failMock = makeMockSheetsSync({ "'4대4'!B5:C6": [["orig", "=SUM(F5:F6)"]] }, { failOnReadAfterWrite: true });
  const failApi = v5Mod.createV5SheetApi({ sheetsSync: failMock.adapter, isAdmin: () => true, log: { warn() {}, log() {} } });
  const rFail = makeRes();
  await failApi.postTest4Tabs({
    headers: adminHdr,
    body: {
      tests: [{ tab: "4대4", writeRanges: [{ range: "'4대4'!B5:C6", values: [["dirty", "99"]] }], readRanges: ["'4대4'!A1:E10"] }],
    },
  }, rFail);
  assert.equal(rFail.code, 200);
  assert.equal(rFail.body.ok, false);
  assert.equal(rFail.body.restored, true);
  assert.equal(rFail.body.restoreMatched, true);
  assert.deepEqual(failMock.store.get("'4대4'!B5:C6"), [["orig", "=SUM(F5:F6)"]]);

  // 6) POST /api/killrace/sheets/setup-v5 — 기존 7개 탭 보존 + 맨 앞(index 0) '킬내기 v5' 생성 & 서식 적용
  const rSetup = makeRes();
  await api.postSetupV5({
    headers: adminHdr,
    body: {
      eventId: 21,
      eventName: "12/13 킬내기 v5",
      teams: [{ name: "1팀", captain: "동주", members: ["동주", "성인", "뿌뿌", "지녁"], goal: 120 }],
    },
  }, rSetup);
  assert.equal(rSetup.code, 200);
  assert.equal(rSetup.body.ok, true);
  assert.equal(rSetup.body.created, true);
  assert.equal(rSetup.body.preservesExistingTabs, true);
  assert.equal(rSetup.body.existingTabsCount, 7);
  assert.equal(mock.sheetTabs[0].title, "킬내기 v5");
  assert.equal(mock.sheetTabs.length, 8); // 기존 7개 탭 + 새 킬내기 v5 = 8개
});

// ═══════════════ 7. PR #802 리뷰 BLOCK 1·2·3 + 경합/캐시/수식/범위 보강 회귀 테스트 ═══════════════

test("PR #802 리뷰 BLOCK 1·2·3 + 비블로킹 보강 5건 회귀 검증", async () => {
  // [BLOCK 1] scoreGame & computeV5ConfirmedGame: null/""/undefined/NaN 미입력 오감점 차단 + 경계값(1K/50D, 0K/99D, 0K/100D)
  const gMissing = kr._test.scoreGame({
    zeroContribOnly: true,
    penBySlot: { 1: 5, 2: 4, 3: 3, 4: 2 },
    deadSlots: [1, 2, 3, 4],
    place: 2,
    members: [
      { slot: 1, kills: null, damage: "" },
      { slot: 2, kills: undefined, damage: 0 },
      { slot: 3, kills: NaN, damage: 50 },
      { slot: 4, kills: 0, damage: NaN },
    ],
  });
  assert.equal(gMissing.penalty, 0, "미입력(null/\"\"/undefined/NaN)은 절대 감점되면 안 됨");

  const gBounds = kr._test.scoreGame({
    zeroContribOnly: true,
    penBySlot: { 1: 5, 2: 4, 3: 3, 4: 2 },
    deadSlots: [1, 2, 3, 4],
    place: 2,
    members: [
      { slot: 1, kills: 1, damage: 50 },   // 1킬+50딜 → 감점 0
      { slot: 2, kills: 0, damage: 99 },   // 0킬+99딜 → -4
      { slot: 3, kills: 0, damage: 100 },  // 0킬+100딜 → 감점 0
      { slot: 4, kills: "", damage: "" },  // 미입력 → 감점 0
    ],
  });
  assert.equal(gBounds.penalty, 4);

  const v5Missing = v5Mod.computeV5ConfirmedGame({
    teamName: "1팀",
    seq: 1,
    place: 2,
    members: [
      { slot: 1, discordName: "A", tier: 1, kills: null, damage: "", dead: true },
      { slot: 2, discordName: "B", tier: 2, kills: undefined, damage: NaN, dead: true },
      { slot: 3, discordName: "C", tier: 3, kills: 1, damage: 50, dead: true },
      { slot: 4, discordName: "D", tier: 4, kills: 0, damage: 100, dead: true },
    ],
  });
  assert.equal(v5Missing.zeroContribPenalty, 0);
  assert.equal(v5Missing.sheetRow[5], ""); // A 킬 미입력 → 빈칸
  assert.equal(v5Missing.sheetRow[6], ""); // A 딜 미입력 → 빈칸

  const v5Edge99 = v5Mod.computeV5ConfirmedGame({
    teamName: "1팀",
    seq: 2,
    place: 2,
    members: [
      { slot: 1, discordName: "A", tier: 1, kills: 0, damage: 99, dead: true },  // -5
      { slot: 2, discordName: "B", tier: 2, kills: 0, damage: 100, dead: true }, // 0
      { slot: 3, discordName: "C", tier: 3, kills: 1, damage: 50, dead: true },  // 0
      { slot: 4, discordName: "D", tier: 4, kills: null, damage: null, dead: true }, // 0
    ],
  });
  assert.equal(v5Edge99.zeroContribPenalty, 5);
  assert.equal(v5Edge99.score, 1 + 2 - 5); // 1킬 + floor(249/100)=2 - 5 = -2

  // [BLOCK 2] excludeBots 회차: scoreGame 이 telemetry.players[accountId] 봇 킬/딜을 차감하여 DB 점수 === v5 시트 점수 일치!
  const gBotZero = kr._test.scoreGame({
    zeroContribOnly: true,
    penBySlot: { 1: 5, 2: 4 },
    deadSlots: [1, 2],
    place: 2,
    botAdj: { kills: 1, damage: 120 },
    telemetry: {
      players: {
        "account.p1": { botKills: 1, botDmg: 120 }, // 봇 1킬 120딜만 기록 → 인간 0킬 0딜 사망 → -5!
        "account.p2": { botKills: 0, botDmg: 0 },   // 인간 2킬 250딜 → 감점 0
      },
    },
    members: [
      { slot: 1, accountId: "account.p1", kills: 1, damage: 120 },
      { slot: 2, accountId: "account.p2", kills: 2, damage: 250 },
    ],
  });
  assert.equal(gBotZero.kills, 2);
  assert.equal(gBotZero.damage, 250);
  assert.equal(gBotZero.penalty, 5, "excludeBots 시 봇 킬/딜 차감 후 인간 0킬 0딜이면 티어 감점 -5 적용");
  assert.equal(gBotZero.score, 2 + 2 - 5);

  const v5BotZero = v5Mod.computeV5ConfirmedGame({
    teamName: "1팀",
    seq: 1,
    place: 2,
    members: [
      { slot: 1, discordName: "P1", tier: 1, kills: 1, damage: 120, botKills: 1, botDmg: 120, dead: true },
      { slot: 2, discordName: "P2", tier: 2, kills: 2, damage: 250, botKills: 0, botDmg: 0, dead: true },
    ],
  });
  assert.equal(v5BotZero.zeroContribPenalty, gBotZero.penalty);
  assert.equal(v5BotZero.score, gBotZero.score);

  // [BLOCK 3] syncAggregatedMatchesToV5: botPending === true 이면 🟢 확정 덮어쓰기 및 syncedKeys 잠금 보류 → 텔레메트리 완료 후 정상 동기화
  const ev = { id: 30, name: "30회", start: Date.parse("2026-12-13T20:00:00+09:00"), end: Date.parse("2026-12-13T22:00:00+09:00") };
  const v5Range = `'킬내기 v5'!A1:W${v5Mod.V5_LEDGER_START_ROW + v5Mod.V5_MAX_LEDGER_ROWS}`;
  const mock3 = makeMockSheetsSync({ [v5Range]: v5Mod.buildV5SheetInitialValues({ eventId: 30, ledgerRows: 10 }) });
  const api3 = v5Mod.createV5SheetApi({
    sheetsSync: mock3.adapter,
    isAdmin: () => true,
    now: () => Date.parse("2026-12-13T20:30:00+09:00"),
    log: { warn() {}, log() {} },
  });
  const syncedKeys = new Set();
  const tierMap = { gmi_ace: { discordName: "에이스", tier: 1 } };

  // Tick 1: botPending: true → 🟢 확정 기입 0건, syncedKeys 미등록!
  const tick1 = await v5Mod.syncAggregatedMatchesToV5({
    ev,
    cfg: { excludeBots: true },
    agg: {
      teams: [{
        team: { name: "1팀" },
        games: [{
          seq: 1, matchId: "m-pending-1", createdAtMs: Date.parse("2026-12-13T20:10:00+09:00"),
          place: 2, deadSlots: [1], botPending: true, telemetry: null,
          members: [{ slot: 1, accountId: "account.ace", ign: "GmI_Ace", kills: 3, damage: 320 }],
        }],
      }],
    },
    v5Sheet: api3,
    tierMap,
    syncedKeys,
  });
  assert.equal(tick1.synced, 0);
  assert.equal(tick1.skippedPending, 1);
  assert.equal(syncedKeys.size, 0, "botPending 판은 syncedKeys에 잠그면 안 됨");

  // Tick 2: 텔레메트리 확보(botPending: false, 봇 2킬 210딜) → 순수 인간 1킬 110딜로 🟢 확정 기입 & 잠금!
  const tick2 = await v5Mod.syncAggregatedMatchesToV5({
    ev,
    cfg: { excludeBots: true },
    agg: {
      teams: [{
        team: { name: "1팀" },
        games: [{
          seq: 1, matchId: "m-pending-1", createdAtMs: Date.parse("2026-12-13T20:10:00+09:00"),
          place: 2, deadSlots: [1], botPending: false,
          telemetry: { players: { "account.ace": { botKills: 2, botDmg: 210 } } },
          members: [{ slot: 1, accountId: "account.ace", ign: "GmI_Ace", kills: 3, damage: 320 }],
        }],
      }],
    },
    v5Sheet: api3,
    tierMap,
    syncedKeys,
  });
  assert.equal(tick2.synced, 1);
  assert.equal(tick2.skippedPending, 0);
  assert.equal(syncedKeys.size, 1);
  const writtenRow = mock3.store.get("'킬내기 v5'!A15:W15")[0];
  assert.equal(writtenRow[2], "🟢 확정");
  assert.equal(writtenRow[5], 1);   // 3 - 2 bot = 1 인간 킬
  assert.equal(writtenRow[6], 110); // 320 - 210 bot = 110 인간 딜
  assert.match(writtenRow[19], /봇 2킬 · 210딜 제외/);

  // Tick 3: 이미 확정된 판은 중복 기입 건너뜀
  const tick3 = await v5Mod.syncAggregatedMatchesToV5({
    ev, cfg: { excludeBots: true },
    agg: { teams: [{ team: { name: "1팀" }, games: [{ seq: 1, matchId: "m-pending-1", botPending: false, members: [] }] }] },
    v5Sheet: api3, tierMap, syncedKeys,
  });
  assert.equal(tick3.synced, 0);
  assert.equal(tick3.skippedAlready, 1);

  // [보강 1] 동시 syncMatchToV5Sheet 호출 직렬화 → 서로 다른 행(15, 16)에 안전 기입 (경합 0)
  const baseGrid = v5Mod.buildV5SheetInitialValues({ eventId: 31, ledgerRows: 10 });
  const liveGrid = JSON.parse(JSON.stringify(baseGrid));
  const raceMockAdapter = {
    configured: true,
    spreadsheetId: sheetsMod.DONGJU_SPREADSHEET_ID,
    batchGetValues: async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { valueRanges: [{ values: JSON.parse(JSON.stringify(liveGrid)) }] };
    },
    batchUpdateValues: async (_id, data) => {
      for (const d of data) {
        const m = /!A(\d+):W\d+$/.exec(d.range);
        if (m) liveGrid[Number(m[1]) - 1] = d.values[0];
      }
      return { totalUpdatedCells: 23, totalUpdatedRows: 1 };
    },
  };
  const raceApi = v5Mod.createV5SheetApi({ sheetsSync: raceMockAdapter, isAdmin: () => true, log: { warn() {}, log() {} } });
  const [s1, s2] = await Promise.all([
    raceApi.syncMatchToV5Sheet({ teamName: "1팀", seq: 1, matchId: "m-race-1", members: [{ slot: 1, discordName: "A", kills: 2, damage: 200 }] }),
    raceApi.syncMatchToV5Sheet({ teamName: "2팀", seq: 1, matchId: "m-race-2", members: [{ slot: 1, discordName: "B", kills: 3, damage: 300 }] }),
  ]);
  assert.equal(s1.targetRow, 15);
  assert.equal(s2.targetRow, 16);

  // [보강 2] getV5Sheet 세대 번호(cacheGen): 쓰기(clearV5Cache) 전 시작된 구 읽기가 캐시를 오염시키지 않음
  let releaseOldRead;
  let readSeq = 0;
  const genAdapter = {
    configured: true,
    spreadsheetId: sheetsMod.DONGJU_SPREADSHEET_ID,
    batchGetValues: async () => {
      const idx = ++readSeq;
      if (idx === 1) await new Promise((r) => { releaseOldRead = r; });
      const g = v5Mod.buildV5SheetInitialValues({ eventId: idx, unregisteredMembers: [idx === 1 ? "구스냅샷" : "신스냅샷"], ledgerRows: 5 });
      return { valueRanges: [{ values: g }] };
    },
  };
  const genApi = v5Mod.createV5SheetApi({ sheetsSync: genAdapter, isAdmin: () => false, cacheTtlMs: 15_000, log: { warn() {}, log() {} } });
  const rOld = makeRes();
  const pOld = genApi.getV5Sheet({ query: {} }, rOld);
  await new Promise((r) => setTimeout(r, 5));
  genApi.clearV5Cache(); // 읽기 진행 중 쓰기 발생!
  releaseOldRead();
  await pOld;
  assert.deepEqual(rOld.body.unregisteredMembers, ["구스냅샷"]);
  const rNew = makeRes();
  await genApi.getV5Sheet({ query: {} }, rNew);
  assert.equal(rNew.body.cached, false, "구 읽기는 캐시에 저장되지 않았으므로 새 읽기를 수행해야 함");
  assert.deepEqual(rNew.body.unregisteredMembers, ["신스냅샷"]);

  // [보강 3] buildZeroContribPenaltyFormula: GMI티어표 D열 "" 반환에도 ISNUMBER 가드로 폴백 2 안전 반환
  assert.match(v5Mod.buildZeroContribPenaltyFormula(15), /IFERROR\(IF\(ISNUMBER\(VLOOKUP\([^)]+\)\),ABS\(VLOOKUP\([^)]+\)\),2\),2\)/);

  // [보강 4] validateSyncWriteRanges: 2글자 열(A4:AA100) · 단일셀(D4) · 전체열(D:E) · 헤더행(1:3) 모두 차단
  for (const sneaky of ["'GMI티어표'!A4:AA100", "'GMI티어표'!D4", "'GMI티어표'!E12", "'GMI티어표'!D:E", "'GMI티어표'!1:3"]) {
    assert.throws(() => sheetsMod.validateSyncWriteRanges([{ range: sneaky, values: [["x"]] }]), /protected_/);
  }
  assert.doesNotThrow(() => sheetsMod.validateSyncWriteRanges([{ range: "'GMI티어표'!F3:AA120", values: [] }]));

  // [보강 5] postSetupV5 legacyPatches 입력 검증 (잘못된 범위 400 bad_legacy_patches)
  const rBadPatch = makeRes();
  await api3.postSetupV5({
    headers: { "x-admin-key": "ok" },
    body: { dryRun: true, legacyPatches: [{ range: "NO_BANG_RANGE", values: [["x"]] }] },
  }, rBadPatch);
  assert.equal(rBadPatch.code, 400);
  assert.equal(rBadPatch.body.error.code, "bad_legacy_patches");
});
