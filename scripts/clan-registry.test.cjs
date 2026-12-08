"use strict";
// GmI /등록계 1인 최대 2계정(MAX 2) 단위 테스트 (Item #86 · 2026-12-04)
//   - 1계정 최초 등록 (0 → 1/2)
//   - 2계정 추가 허용 (1 → 2/2, 기존 1계정 무손실 보존)
//   - 동일 (discord_id, pubg_name) 대소문자 무시 중복 등록 → 기존 레코드 갱신 (행 추가 없음)
//   - 동일 account_id 닉변 갱신 → 기존 레코드 갱신 + SCD-2 이력 마감/추가
//   - 3계정 시도 차단 + 필수 안내 문구 + 기존 등록 목록 2개 표시
//   - 등록 해제(닉네임 · 버튼 rowId · 타인 행 보호 · 중복 클릭 안전) 후 재등록 허용
//   - 기존 1계정 레거시 데이터(account_id=null 포함) 100% 무손실 호환
//   - DB 트리거/구 제약 에러 방어, /등록계현황 2계정 집계, 슬래시 명령 옵션 호환 검증
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const R = require("../clan-registry.cjs");
const S = require("../slash-commands.cjs");

function createFakeStore(initialRegistry = [], initialHistory = []) {
  let nextRegId = initialRegistry.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  let nextHistId = initialHistory.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  const tables = {
    clan_registry: initialRegistry.map((r) => ({ ...r })),
    registry_history: initialHistory.map((r) => ({ ...r })),
  };

  function parseFilters(query) {
    const conds = [];
    for (const part of String(query || "").split("&")) {
      if (!part) continue;
      const idx = part.indexOf("=");
      if (idx < 0) continue;
      const key = part.slice(0, idx);
      const val = part.slice(idx + 1);
      if (key === "select" || key === "order" || key === "limit") continue;
      if (val.startsWith("eq.")) {
        conds.push({ key, op: "eq", value: decodeURIComponent(val.slice(3)) });
      } else if (val === "is.null") {
        conds.push({ key, op: "is.null" });
      }
    }
    return conds;
  }

  function matches(row, conds) {
    return conds.every((c) => {
      if (c.op === "is.null") return row[c.key] === null || row[c.key] === undefined;
      if (c.op === "eq") return String(row[c.key]) === String(c.value);
      return true;
    });
  }

  return {
    tables,
    sbSelect: async (table, query) => {
      const conds = parseFilters(query);
      return tables[table]
        .filter((row) => matches(row, conds))
        .sort((a, b) => Number(a.id || 0) - Number(b.id || 0))
        .map((r) => ({ ...r }));
    },
    sbInsert: async (table, row) => {
      const id = table === "clan_registry" ? nextRegId++ : nextHistId++;
      const inserted = { id, valid_to: null, ...row };
      tables[table].push(inserted);
      return { ...inserted };
    },
    sbPatch: async (table, filter, patch) => {
      const conds = parseFilters(filter);
      const out = [];
      for (const row of tables[table]) {
        if (matches(row, conds)) {
          Object.assign(row, patch);
          out.push({ ...row });
        }
      }
      return out;
    },
    sbDelete: async (table, filter) => {
      const conds = parseFilters(filter);
      tables[table] = tables[table].filter((row) => !matches(row, conds));
    },
  };
}

test("상수 및 필수 안내 문구 정본 검증", () => {
  assert.equal(R.MAX_CLAN_REGISTRY_PER_USER, 2);
  assert.equal(
    R.MAX_REGISTRY_BLOCK_MESSAGE,
    "등록계는 1인당 최대 2개까지 등록 가능합니다. 기존 등록 계정을 교체하려면 먼저 등록 해제 후 다시 등록해 주세요."
  );
});

test("1계정 등록 → 2계정 추가 허용 → 3계정 시도 차단 + 기존 2개 목록 표시", async () => {
  const store = createFakeStore();
  let tick = 0;
  const svc = R.createRegistryService({
    ...store,
    hasPwsEligibleCol: () => true,
    now: () => `2026-12-04T01:00:0${++tick}Z`,
  });

  // 1) 최초 1계정 등록 (0 → 1/2)
  const r1 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "steam",
    pubgName: "GmI_Main",
    accountId: "account.main1",
    activeHours: "밤",
    pwsEligible: true,
    season: 43,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.action, "insert");
  assert.equal(r1.isSecondAccount, false);
  assert.equal(r1.totalCount, 1);
  assert.equal(store.tables.clan_registry.length, 1);
  assert.equal(store.tables.registry_history.length, 1);
  assert.equal(store.tables.registry_history[0].note, "최초등록");

  const msg1 = R.buildRegisterSuccessMessage({
    action: r1.action,
    isSecondAccount: r1.isSecondAccount,
    season: 43,
    resolvedName: "GmI_Main",
    platform: "steam",
    tierText: "Master · 3500RP",
    activeHours: "밤",
    pwsEligible: true,
    isReturning: false,
    accounts: r1.accounts,
  });
  assert.ok(msg1.includes("현재 1/2개 등록 완료"));
  assert.ok(msg1.includes("GmI_Main"));

  // 2) 2번째 다른 닉네임 등록 (1 → 2/2, 기존 1계정 무손실 유지)
  const r2 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "kakao",
    pubgName: "GmI_Sub",
    accountId: "account.sub2",
    activeHours: "밤",
    pwsEligible: true,
    season: 43,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.action, "insert");
  assert.equal(r2.isSecondAccount, true);
  assert.equal(r2.totalCount, 2);
  assert.equal(store.tables.clan_registry.length, 2);
  assert.deepEqual(
    store.tables.clan_registry.map((x) => x.pubg_name),
    ["GmI_Main", "GmI_Sub"]
  );
  // 1번째 계정의 history는 여전히 유효(valid_to === null)해야 한다!
  assert.equal(store.tables.registry_history.length, 2);
  assert.equal(store.tables.registry_history[0].valid_to, null);
  assert.equal(store.tables.registry_history[1].note, "2번째 등록계 추가");

  const msg2 = R.buildRegisterSuccessMessage({
    action: r2.action,
    isSecondAccount: r2.isSecondAccount,
    season: 43,
    resolvedName: "GmI_Sub",
    platform: "kakao",
    tierText: "Diamond · 3100RP",
    activeHours: "밤",
    pwsEligible: true,
    isReturning: false,
    accounts: r2.accounts,
  });
  assert.ok(msg2.includes("2번째 등록계 추가 완료"));
  assert.ok(msg2.includes("현재 2/2개 등록 완료"));
  assert.ok(msg2.includes("GmI_Main") && msg2.includes("GmI_Sub"));

  // 3) 3번째 새 닉네임 등록 시도 → 차단!
  const r3 = await svc.registerAccount({
    discordId: "u100",
    discordName: "MuriPlayer",
    realName: "홍길동",
    platform: "steam",
    pubgName: "GmI_Third",
    accountId: "account.third3",
    activeHours: "새벽",
    pwsEligible: true,
    season: 43,
  });
  assert.equal(r3.ok, false);
  assert.equal(r3.reason, "max_accounts_exceeded");
  assert.equal(r3.message, R.MAX_REGISTRY_BLOCK_MESSAGE);
  assert.equal(r3.totalCount, 2);
  assert.equal(store.tables.clan_registry.length, 2, "차단 시 DB 행이 늘어나면 안 된다");

  const blockMsg = R.buildMaxReachedMessage(r3.existing);
  assert.ok(blockMsg.includes(R.MAX_REGISTRY_BLOCK_MESSAGE));
  assert.ok(blockMsg.includes("GmI_Main"));
  assert.ok(blockMsg.includes("GmI_Sub"));
  assert.ok(blockMsg.includes("2/2개"));
});

test("동일 (discord_id, pubg_name) 대소문자 무시 중복 등록 → 1계정/2계정 상태 모두 갱신(중복 추가 없음)", async () => {
  const store = createFakeStore([
    {
      id: 10,
      discord_id: "u200",
      discord_name: "OldDisc",
      real_name: "김철수",
      platform: "steam",
      pubg_name: "GmI_Alpha",
      account_id: "account.alpha",
      season: 43,
      active_hours: "저녁",
      ownership_confirmed: true,
    },
  ]);
  const svc = R.createRegistryService({ ...store, now: () => "2026-12-04T02:00:00Z" });

  // 1계정 상태에서 대소문자만 다른 동일 닉 재등록 → 기존 행 갱신 (1/2 유지)
  const upd1 = await svc.registerAccount({
    discordId: "u200",
    discordName: "NewDisc",
    realName: "김철수",
    platform: "steam",
    pubgName: "gmi_alpha",
    accountId: "account.alpha",
    activeHours: "밤",
    season: 43,
  });
  assert.equal(upd1.ok, true);
  assert.equal(upd1.action, "update");
  assert.equal(upd1.totalCount, 1);
  assert.equal(store.tables.clan_registry.length, 1);
  assert.equal(store.tables.clan_registry[0].id, 10);
  assert.equal(store.tables.clan_registry[0].active_hours, "밤");

  // 2번째 계정 추가 (1 → 2/2)
  const add2 = await svc.registerAccount({
    discordId: "u200",
    discordName: "NewDisc",
    realName: "김철수",
    platform: "steam",
    pubgName: "GmI_Beta",
    accountId: "account.beta",
    activeHours: "밤",
    season: 43,
  });
  assert.equal(add2.ok, true);
  assert.equal(add2.totalCount, 2);

  // 2계정 가득 찬 상태에서도 기존 등록 닉(대소문자 무시) 재등록은 차단되지 않고 갱신!
  const upd2 = await svc.registerAccount({
    discordId: "u200",
    discordName: "NewDisc",
    realName: "김철수",
    platform: "steam",
    pubgName: "GMI_BETA",
    accountId: "account.beta",
    activeHours: "새벽",
    season: 43,
  });
  assert.equal(upd2.ok, true);
  assert.equal(upd2.action, "update");
  assert.equal(upd2.totalCount, 2);
  assert.equal(store.tables.clan_registry.length, 2);
  assert.equal(store.tables.clan_registry.find((x) => x.account_id === "account.beta").active_hours, "새벽");
});

test("동일 account_id 인게임 닉변 갱신 + 레거시 account_id=null 1계정 무손실 호환", async () => {
  const store = createFakeStore(
    [
      {
        id: 20,
        discord_id: "u300",
        real_name: "박영희",
        platform: "steam",
        pubg_name: "LegacyOne",
        account_id: null,
        season: 43,
        ownership_confirmed: false,
      },
    ],
    [
      {
        id: 1,
        discord_id: "u300",
        season: 43,
        platform: "steam",
        pubg_name: "LegacyOne",
        account_id: null,
        valid_from: "2026-10-01T00:00:00Z",
        valid_to: null,
        note: "최초등록",
      },
    ]
  );
  const svc = R.createRegistryService({ ...store, now: () => "2026-12-04T03:00:00Z" });

  // 레거시 1계정에 대소문자 무시로 재등록 → account_id 채워지고 1행 유지
  const r1 = await svc.registerAccount({
    discordId: "u300",
    realName: "박영희",
    platform: "steam",
    pubgName: "legacyone",
    accountId: "account.leg1",
    season: 43,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.action, "update");
  assert.equal(r1.totalCount, 1);
  assert.equal(store.tables.clan_registry[0].account_id, "account.leg1");
  assert.equal(store.tables.clan_registry[0].ownership_confirmed, true);

  // 같은 account_id로 닉변 재등록 → 새 슬롯 추가가 아니라 기존 행 갱신!
  const r2 = await svc.registerAccount({
    discordId: "u300",
    realName: "박영희",
    platform: "steam",
    pubgName: "RenamedOne",
    accountId: "account.leg1",
    season: 43,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.action, "update");
  assert.equal(r2.totalCount, 1);
  assert.equal(store.tables.clan_registry[0].pubg_name, "RenamedOne");
  // 기존 history valid_to 마감 + 새 history 추가
  assert.ok(store.tables.registry_history.some((h) => h.pubg_name === "RenamedOne" && h.valid_to === null));
});

test("등록 해제(닉네임 · rowId) + 타인 계정 보호 + 해제 후 신규 계정 재등록 허용", async () => {
  const store = createFakeStore(
    [
      { id: 31, discord_id: "u400", platform: "steam", pubg_name: "SlotOne", account_id: "acc.1", season: 43 },
      { id: 32, discord_id: "u400", platform: "kakao", pubg_name: "SlotTwo", account_id: "acc.2", season: 43 },
      { id: 33, discord_id: "u999", platform: "steam", pubg_name: "OtherUser", account_id: "acc.9", season: 43 },
    ],
    [
      { id: 10, discord_id: "u400", season: 43, platform: "steam", pubg_name: "SlotOne", account_id: "acc.1", valid_to: null },
      { id: 11, discord_id: "u400", season: 43, platform: "kakao", pubg_name: "SlotTwo", account_id: "acc.2", valid_to: null },
    ]
  );
  const svc = R.createRegistryService({ ...store, now: () => "2026-12-04T04:00:00Z" });

  // 타인의 rowId 삭제 시도 → 차단(not_found) & 타인 데이터 보존
  const hijack = await svc.unregisterAccount({ discordId: "u400", season: 43, rowId: 33 });
  assert.equal(hijack.ok, false);
  assert.equal(hijack.reason, "not_found");
  assert.equal(store.tables.clan_registry.length, 3);

  // 본인 SlotOne 대소문자 무시 닉네임 해제 → SlotTwo만 남음 (1/2)
  const del1 = await svc.unregisterAccount({ discordId: "u400", season: 43, pubgName: "slotone" });
  assert.equal(del1.ok, true);
  assert.equal(del1.removed.id, 31);
  assert.equal(del1.totalCount, 1);
  assert.deepEqual(del1.remaining.map((r) => r.pubg_name), ["SlotTwo"]);
  // 해제된 SlotOne의 history만 valid_to 마감, SlotTwo는 null 유지
  assert.equal(store.tables.registry_history.find((h) => h.account_id === "acc.1").valid_to, "2026-12-04T04:00:00Z");
  assert.equal(store.tables.registry_history.find((h) => h.account_id === "acc.2").valid_to, null);

  // 중복 해제 시도 → 안전하게 not_found
  const delAgain = await svc.unregisterAccount({ discordId: "u400", season: 43, rowId: 31 });
  assert.equal(delAgain.ok, false);
  assert.equal(delAgain.reason, "not_found");

  // 빈 슬롯에 새 닉네임(SlotThree) 등록 → 2번째 등록계로 허용!
  const addNew = await svc.registerAccount({
    discordId: "u400",
    realName: "테스터",
    platform: "steam",
    pubgName: "SlotThree",
    accountId: "acc.3",
    season: 43,
  });
  assert.equal(addNew.ok, true);
  assert.equal(addNew.action, "insert");
  assert.equal(addNew.isSecondAccount, true);
  assert.equal(addNew.totalCount, 2);
  assert.deepEqual(
    addNew.accounts.map((r) => r.pubg_name),
    ["SlotTwo", "SlotThree"]
  );
});

test("동시 요청 DB 트리거 초과 에러 및 레거시 UNIQUE 제약 에러 방어", async () => {
  const existing2 = [
    { id: 1, discord_id: "u500", platform: "steam", pubg_name: "A", account_id: "a1", season: 43 },
    { id: 2, discord_id: "u500", platform: "steam", pubg_name: "B", account_id: "a2", season: 43 },
  ];
  let callCount = 0;
  const svcTrigger = R.createRegistryService({
    sbSelect: async () => (++callCount === 1 ? [existing2[0]] : existing2),
    sbInsert: async () => {
      const err = new Error("supabase_insert_400 · clan_registry_max_accounts_exceeded");
      err.body = "clan_registry_max_accounts_exceeded";
      throw err;
    },
    sbPatch: async () => [],
    sbDelete: async () => {},
  });
  const res = await svcTrigger.registerAccount({
    discordId: "u500",
    realName: "동시",
    platform: "steam",
    pubgName: "C",
    accountId: "a3",
    season: 43,
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "max_accounts_exceeded");
  assert.equal(res.totalCount, 2);

  const svcLegacy = R.createRegistryService({
    sbSelect: async () => [existing2[0]],
    sbInsert: async () => {
      const err = new Error("supabase_insert_409 · duplicate key value violates unique constraint \"clan_registry_discord_id_season_key\"");
      err.body = "clan_registry_discord_id_season_key";
      throw err;
    },
    sbPatch: async () => [],
    sbDelete: async () => {},
  });
  await assert.rejects(
    () =>
      svcLegacy.registerAccount({
        discordId: "u500",
        realName: "레거시",
        platform: "steam",
        pubgName: "B",
        accountId: "a2",
        season: 43,
      }),
    (err) => err.code === "LEGACY_UNIQUE_CONSTRAINT"
  );
});

test("명령 작업 해석(resolveCommandAction) · 안내 문구 · /등록계현황 2계정 집계", () => {
  assert.equal(R.resolveCommandAction({ actionOption: null, ign: "" }), "list");
  assert.equal(R.resolveCommandAction({ actionOption: null, ign: "MyNick" }), "register");
  assert.equal(R.resolveCommandAction({ actionOption: "list", ign: "MyNick" }), "list");
  assert.equal(R.resolveCommandAction({ actionOption: "unregister", ign: "" }), "unregister");
  assert.equal(R.resolveCommandAction({ actionOption: "register", ign: "" }), "register");

  const list0 = R.buildMyAccountsMessage([], 43);
  assert.ok(list0.includes("0/2개"));
  const list1 = R.buildMyAccountsMessage([{ pubg_name: "OnlyOne", platform: "steam" }], 43);
  assert.ok(list1.includes("1/2개") && list1.includes("OnlyOne") && list1.includes("여유 슬롯이 1개"));
  const list2 = R.buildMyAccountsMessage(
    [
      { pubg_name: "First", platform: "steam" },
      { pubg_name: "Second", platform: "kakao" },
    ],
    43
  );
  assert.ok(list2.includes("2/2개") && list2.includes("First") && list2.includes("Second"));

  // /등록계현황 집계: 2계정 보유자 1명 + 1계정 보유자 2명 = 총 3명 · 4계정
  // 타인 간 동일 account_id만 중복 감지
  const status = R.summarizeSeasonStatus([
    { discord_id: "u1", pubg_name: "U1_A", account_id: "acc.1a", active_hours: "밤", ownership_confirmed: true },
    { discord_id: "u1", pubg_name: "U1_B", account_id: "acc.1b", active_hours: "밤", ownership_confirmed: true },
    { discord_id: "u2", pubg_name: "U2_A", account_id: "acc.shared", active_hours: "저녁", ownership_confirmed: false },
    { discord_id: "u3", pubg_name: "U3_A", account_id: "acc.shared", active_hours: null, ownership_confirmed: true },
  ]);
  assert.equal(status.uniqueMembers, 3);
  assert.equal(status.totalAccounts, 4);
  assert.equal(status.multiAccountMembers, 1);
  assert.equal(status.hourCnt["밤"], 1, "2계정 유저의 시간대가 2번 집계되면 안 된다");
  assert.equal(status.hourCnt["저녁"], 1);
  assert.equal(status.hourBlank, 1);
  assert.equal(status.unconfirmed.length, 1);
  assert.equal(status.dupAcc.length, 1);
  assert.equal(status.dupAcc[0][0], "acc.shared");
});

test("슬래시 명령(/등록계) 정의 및 §118 마이그레이션 DDL 정합 검증", () => {
  assert.equal(S.REGISTRY_CMD.name, "등록계");
  assert.ok(S.REGISTRY_CMD.description.includes("최대 2계정"));
  assert.ok(!S.REGISTRY_CMD.description.includes("본계정 1개만"));
  const optNames = S.REGISTRY_CMD.options.map((o) => o.name);
  assert.deepEqual(optNames, ["플랫폼", "인게임닉", "실명", "시간대", "작업"]);

  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase_admin_panel.sql"), "utf8");
  assert.ok(sql.includes("§118."), "supabase_admin_panel.sql에 §118 섹션이 있어야 한다");
  assert.ok(sql.includes("DROP CONSTRAINT IF EXISTS clan_registry_discord_id_season_key"));
  assert.ok(sql.includes("uq_clan_registry_user_season_nick"));
  assert.ok(sql.includes("uq_clan_registry_user_season_account"));
  assert.ok(sql.includes("trg_clan_registry_max_two"));
  assert.ok(sql.includes("clan_registry_max_accounts_exceeded"));
});
