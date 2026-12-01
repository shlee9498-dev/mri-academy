"use strict";
// killrace-preset.cjs 단위·통합 시험 — Phase 0A 무료 일겜 킬내기 1클릭 프리셋 (npm run check 에 포함)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const preset = require("../killrace-preset.cjs");
const killrace = require("../killrace.cjs");
const killraceApply = require("../killrace-apply.cjs");

const KR = killrace._test;
const AP = killraceApply._test;

function fakeRes() {
  return {
    code: 200,
    headers: {},
    body: null,
    status(c) { this.code = c; return this; },
    json(o) { this.body = o; return this; },
    send(t) { this.body = t; return this; },
    setHeader(k, v) { this.headers[k] = v; },
  };
}

function setupWorld(over = {}) {
  const w = {
    clock: over.clock || Date.parse("2026-12-01T09:00:00Z"), // 2026-12-01 18:00 KST (20:30 이전)
    events: over.events ? over.events.map((e) => ({ ...e })) : [
      { id: 9, name: "9회 GmI 킬내기", start: Date.parse("2026-11-27T12:00:00Z"), end: Date.parse("2026-11-27T14:00:00Z") },
    ],
    eventCfgs: { ...(over.eventCfgs || {}) },
    logs: {},
    ops: { ...(over.ops || {}) },
    applyStore: { list: {}, pay: {}, intro: {}, kind: {}, fee: {}, info: null },
    created: [],
    writes: [],
  };

  const kr = {
    currentEvent: async () => {
      if (!w.events.length) throw Object.assign(new Error("no_event"), { userMsg: "없음" });
      return { ...w.events.slice().sort((a, b) => b.id - a.id)[0] };
    },
    createEvent: async ({ name, start, end }) => {
      const id = w.events.length ? Math.max(...w.events.map((x) => x.id)) + 1 : 1;
      const ev = { id, name, start, end };
      w.events.push(ev);
      w.created.push({ ...ev });
      w.writes.push(`event:${id}`);
      return { ...ev };
    },
    loadConfig: async (id) => KR.normEventConfig(w.eventCfgs[id] || {}, id),
    saveConfig: async (id, patch) => {
      w.eventCfgs[id] = { ...(w.eventCfgs[id] || {}), ...patch };
      w.writes.push(`eventcfg:${id}`);
      return KR.normEventConfig(w.eventCfgs[id], id);
    },
    appendHostLog: async (id, entry) => {
      (w.logs[id] = w.logs[id] || []).push({ at: w.clock, ...entry });
      w.writes.push(`hostlog:${id}`);
      return w.logs[id];
    },
  };

  const presetApi = preset.createPreset({
    killrace: kr,
    isHost: (req) => req.headers["x-admin-key"] === "host" || req.headers.authorization === "owner",
    isOwner: (req) => req.headers.authorization === "owner",
    ownerNameOf: (req) => (req.headers.authorization === "owner" ? "무리" : null),
    loadApplyCfg: async () => w.ops[preset.APPLY_CFG_KEY] || null,
    saveApplyCfg: async (cfg) => {
      w.ops[preset.APPLY_CFG_KEY] = JSON.parse(JSON.stringify(cfg));
      w.writes.push("applycfg");
    },
    loadPosterCfg: async () => w.ops[preset.POSTER_CFG_KEY] || null,
    now: () => w.clock,
    log: { log() {}, warn() {}, error() {} },
  });

  let seq = 0;
  const applyApi = killraceApply.createApplyApi({
    store: {
      load: async (r) => w.applyStore.list[r] || null,
      save: async (s, r) => { w.applyStore.list[r] = JSON.parse(JSON.stringify(s)); },
      loadPay: async (r) => w.applyStore.pay[r] || null,
      savePay: async (p, r) => { w.applyStore.pay[r] = JSON.parse(JSON.stringify(p)); },
      loadIntro: async (r) => w.applyStore.intro[r] || null,
      saveIntro: async (v, r) => { w.applyStore.intro[r] = JSON.parse(JSON.stringify(v)); },
      loadKind: async (r) => w.applyStore.kind[r] || null,
      saveKind: async (v, r) => { w.applyStore.kind[r] = JSON.parse(JSON.stringify(v)); },
      loadFee: async (r) => w.applyStore.fee[r] || null,
      saveFee: async (v, r) => { w.applyStore.fee[r] = JSON.parse(JSON.stringify(v)); },
      loadInfo: async () => w.applyStore.info,
      loadCfg: async () => w.ops[preset.APPLY_CFG_KEY] || null,
    },
    lookup: async (_platform, ign) => ({ ign, ranked: "Platinum 2", grade: "T2", avgDamage: 260, kda: 2.1 }),
    isAdmin: (req) => req.headers["x-admin-key"] === "host",
    isOwner: (req) => req.headers.authorization === "owner",
    newId: () => `ap${++seq}`,
    now: () => w.clock,
    log: { log() {}, warn() {}, error() {} },
  });

  const call = async (fn, req = {}) => {
    const res = fakeRes();
    await fn({ headers: {}, body: {}, query: {}, path: "", ...req }, res);
    return res;
  };

  return { w, kr, presetApi, applyApi, call };
}

test("오너 확정 A안 스펙 기본값 전체 검증 (참가비 0원 · teamSize 4 · seq [5,7] ×1.5 · lateRevive penalty 4페이즈)", () => {
  const p = preset.FREE_NORMAL_PRESET;
  assert.equal(p.id, "free_normal");
  assert.equal(p.entryFee, 0);
  assert.deepEqual(p.fee, { external: 0 });
  assert.equal(p.needAccount, false);
  assert.equal(p.teamSize, 4);
  assert.equal(p.boostMode, "seq");
  assert.deepEqual(p.boostSeqs, [5, 7]);
  assert.equal(p.boostMul, 1.5);
  assert.equal(p.lateRevive, "penalty");
  assert.equal(p.revivePhase, 4);

  const rawCfg = preset.buildFreeNormalEventConfig();
  assert.equal(rawCfg.entryFee, 0);
  assert.deepEqual(rawCfg.fee, { external: 0 });
  assert.equal(rawCfg.teamSize, 4);
  assert.equal(rawCfg.boostMode, "seq");
  assert.deepEqual(rawCfg.boostSeqs, [5, 7]);
  assert.equal(rawCfg.boostMul, 1.5);
  assert.equal(rawCfg.lateRevive, "penalty");
  assert.equal(rawCfg.revivePhase, 4);

  // killrace.cjs normEventConfig 와 100% 호환 — 회차 번호가 1이든 10이든 명시값 그대로 적용
  for (const evId of [1, 4, 10]) {
    const norm = KR.normEventConfig(rawCfg, evId);
    assert.equal(norm.teamSize, 4);
    assert.equal(norm.boostMode, "seq");
    assert.deepEqual(norm.boostSeqs, [5, 7]);
    assert.equal(norm.boostMul, 1.5);
    assert.equal(norm.boostAt, null);
    assert.equal(norm.lateRevive, "penalty");
    assert.equal(norm.revivePhase, 4);
    assert.equal(norm.auto, true);
  }

  // 판 모드 옵션(low/high)
  assert.equal(KR.normEventConfig(preset.buildFreeNormalEventConfig({ mode: "low" }), 10).mode, "low");
  assert.equal(KR.normEventConfig(preset.buildFreeNormalEventConfig({ mode: "high" }), 10).mode, "high");
  assert.equal(KR.normEventConfig(preset.buildFreeNormalEventConfig({ mode: "bad" }), 10).mode, null);
});

test("applycfg 자동 생성 결과 및 killrace-apply.cjs normApplyCfg · publicView · adminView 호환성", () => {
  const start = Date.parse("2026-12-04T12:00:00Z"); // 2026-12-04 21:00 KST
  const end = Date.parse("2026-12-04T14:00:00Z");   // 2026-12-04 23:00 KST
  const built = preset.buildFreeNormalApplyCfg({
    eventId: 10,
    name: "10회 무료 일겜 킬내기",
    start,
    end,
    currentCfg: { round: "r8" },
  });

  assert.equal(built.preset, "free_normal");
  assert.equal(built.round, "r10");
  assert.equal(built.label, "10회");
  assert.equal(built.closeAt, "2026-12-04T11:30:00.000Z"); // 20:30 KST (시작 30분 전)
  assert.equal(built.endAt, "2026-12-04T14:00:00.000Z");
  assert.equal(built.needAccount, false);
  assert.equal(built.entryFee, 0);
  assert.deepEqual(built.fee, { external: 0 });
  assert.deepEqual(built.deposit, { external: 0 });
  assert.equal(built.mode, null);
  assert.equal(built.eventId, 10);

  const norm = killraceApply.normApplyCfg(built);
  assert.equal(norm.round, "r10");
  assert.equal(norm.label, "10회");
  assert.equal(norm.closeAt, Date.parse("2026-12-04T11:30:00.000Z"));
  assert.equal(norm.endAt, end);
  assert.equal(norm.needAccount, false);
  assert.equal(norm.entryFee, 0);
  assert.deepEqual(norm.fee, { external: 0 });
  assert.deepEqual(norm.deposit, { external: 0 });
  assert.equal(norm.preset, "free_normal");

  // 계좌 입력 없이 신청 통과 · 보내와도 버림
  const noAcct = AP.normApply({ discord: "p1", ign: "GmI_Free1", platform: "steam", agree: true }, norm.needAccount);
  assert.equal(noAcct.error, undefined);
  assert.equal(noAcct.pay, null);

  // 공개 응답에 fee.external=0 · entryFee=0 · needAccount=false 반영
  const pub = AP.publicView(AP.emptyState(), start - 3600e3, {}, null, norm);
  assert.deepEqual(pub.fee, { external: 0 });
  assert.equal(pub.entryFee, 0);
  assert.equal(pub.needAccount, false);
  assert.equal(pub.preset, "free_normal");
  assert.equal(pub.closed, false);

  // 기존 유료 applycfg(fee/entryFee 미지정)는 종전 10,000원 유지(하위 호환)
  const legacyNorm = killraceApply.normApplyCfg({ round: "r8", closeAt: "2026-10-16T11:30:00Z", label: "7회", needAccount: false });
  const legacyPub = AP.publicView(AP.emptyState(), Date.parse("2026-10-16T10:00:00Z"), {}, null, legacyNorm);
  assert.deepEqual(legacyPub.fee, { external: 10000 });
  assert.equal("entryFee" in legacyPub, false);
});

test("1클릭 기본 일정 제안(suggestFreeNormalDefaults) 및 round 자동 증가(nextRoundKey)", () => {
  // 18:00 KST (20:30 마감 전) → 당일 21:00~23:00 KST, 마감 20:30 KST
  const before = preset.suggestFreeNormalDefaults(Date.parse("2026-12-01T09:00:00Z"), {
    currentEvent: { id: 9, name: "9회 GmI 킬내기" },
    currentApplyCfg: { round: "r8" },
  });
  assert.equal(before.name, "10회 무료 일겜 킬내기");
  assert.equal(before.startIso, "2026-12-01T12:00:00.000Z");
  assert.equal(before.endIso, "2026-12-01T14:00:00.000Z");
  assert.equal(before.closeAtIso, "2026-12-01T11:30:00.000Z");
  assert.equal(before.round, "r10");
  assert.equal(before.label, "10회");

  // 20:45 KST (20:30 마감 후) → 다음 날 21:00~23:00 KST
  const after = preset.suggestFreeNormalDefaults(Date.parse("2026-12-01T11:45:00Z"), {
    currentEvent: null,
    currentApplyCfg: null,
  });
  assert.equal(after.name, "12/2 무료 일겜 킬내기");
  assert.equal(after.startIso, "2026-12-02T12:00:00.000Z");
  assert.equal(after.endIso, "2026-12-02T14:00:00.000Z");
  assert.equal(after.closeAtIso, "2026-12-02T11:30:00.000Z");
  assert.equal(after.round, "r10");

  // nextRoundKey 충돌 방지: 현재 round 가 eventId 이상이면 current+1 로 올린다
  assert.equal(preset.nextRoundKey("r10", 10), "r11");
  assert.equal(preset.nextRoundKey("r12", 10), "r13");
  assert.equal(preset.nextRoundKey("r8", 10), "r10");
  assert.equal(preset.nextRoundKey("r999", 10), "r999");
});

test("HTTP 통합: GET/POST /api/killrace/preset/free → 이벤트 생성 + eventConfig + applycfg 주입 → killrace-apply 실제 신청 흐름 호환", async () => {
  const { w, presetApi, applyApi, call } = setupWorld({
    ops: {
      [preset.POSTER_CFG_KEY]: { on: true, channelId: "123456789012345678" },
    },
  });

  // 1) 미인증 거절
  assert.equal((await call(presetApi.getFreePreset)).code, 401);
  assert.equal((await call(presetApi.postFreePreset, { body: {} })).code, 401);

  // 2) GET 미리보기 + 현재 상태(포스터 포함)
  const g = await call(presetApi.getFreePreset, { headers: { authorization: "owner" } });
  assert.equal(g.code, 200);
  assert.equal(g.body.ok, true);
  assert.equal(g.body.preset.entryFee, 0);
  assert.equal(g.body.defaults.name, "10회 무료 일겜 킬내기");
  assert.equal(g.body.current.event.id, 9);
  assert.equal(g.body.current.poster.on, true);
  assert.equal(g.body.current.poster.channelId, "123456789012345678");

  // 3) 오너 JWT 1클릭 생성 (본문 비워도 기본값으로 생성 + by 자동 채움)
  const p = await call(presetApi.postFreePreset, { headers: { authorization: "owner" }, body: {} });
  assert.equal(p.code, 200);
  assert.equal(p.body.ok, true);
  assert.equal(p.body.preset, "free_normal");
  assert.equal(p.body.event.id, 10);
  assert.equal(p.body.event.name, "10회 무료 일겜 킬내기");
  assert.equal(p.body.event.boostAt, null);
  assert.equal(p.body.eventConfig.entryFee, 0);
  assert.deepEqual(p.body.eventConfig.fee, { external: 0 });
  assert.equal(p.body.eventConfig.teamSize, 4);
  assert.equal(p.body.eventConfig.boostMode, "seq");
  assert.deepEqual(p.body.eventConfig.boostSeqs, [5, 7]);
  assert.equal(p.body.eventConfig.boostMul, 1.5);
  assert.equal(p.body.eventConfig.lateRevive, "penalty");
  assert.equal(p.body.eventConfig.revivePhase, 4);
  assert.equal(p.body.applyCfg.round, "r10");
  assert.equal(p.body.applyCfg.needAccount, false);
  assert.deepEqual(p.body.applyCfg.fee, { external: 0 });
  assert.equal(p.body.applyCfg.entryFee, 0);
  assert.equal(w.logs[10].length, 1);
  assert.equal(w.logs[10][0].by, "무리");
  assert.equal(w.logs[10][0].action, "presetFreeNormal");

  // 4) 주입된 applycfg 로 실제 killrace-apply GET/POST 흐름 검증
  const pubApply = await call(applyApi.list);
  assert.equal(pubApply.code, 200);
  assert.equal(pubApply.body.label, "10회");
  assert.equal(pubApply.body.needAccount, false);
  assert.deepEqual(pubApply.body.fee, { external: 0 });
  assert.equal(pubApply.body.entryFee, 0);
  assert.equal(pubApply.body.preset, "free_normal");
  assert.equal(pubApply.body.closed, false);

  // 계좌 입력 없이 외부 참가자도 0원 신청 성공 · 계좌 저장 0건 · 미납 목록 0건
  const sub = await call(applyApi.apply, {
    body: { discord: "free_player", ign: "GmI_FreePlayer", platform: "steam", kind: "external", agree: true },
  });
  assert.equal(sub.code, 200);
  assert.equal(sub.body.ok, true);
  assert.equal(w.applyStore.list.r10.list.length, 1);
  assert.equal(w.applyStore.pay.r10, undefined);

  const admApply = await call(applyApi.list, { headers: { "x-admin-key": "host" } });
  assert.equal(admApply.code, 200);
  assert.deepEqual(admApply.body.feeUnpaid, []);
  assert.deepEqual(admApply.body.depositUnpaid, []);
});

test("진행 중 회차 보호(409 event_open → confirm:true 통과) · 입력 검증 · applyOnly 모드", async () => {
  const now = Date.parse("2026-12-01T12:30:00Z"); // 21:30 KST (현재 회차 진행 중)
  const { w, presetApi, call } = setupWorld({
    clock: now,
    events: [{ id: 10, name: "10회 무료 일겜 킬내기", start: Date.parse("2026-12-01T12:00:00Z"), end: Date.parse("2026-12-01T14:00:00Z") }],
  });
  const hostReq = (body) => call(presetApi.postFreePreset, { headers: { "x-admin-key": "host" }, body });

  // x-admin-key 는 by 필수 · boostAt 금지(409 boost_by_seq) · 창 길이/라운드/모드 검증
  assert.equal((await hostReq({})).body.error.code, "need_by");
  assert.equal((await hostReq({ by: "진행자A", boostAt: "2026-12-02T13:00:00Z" })).code, 409);
  assert.equal((await hostReq({ by: "진행자A", boostAt: "2026-12-02T13:00:00Z" })).body.error.code, "boost_by_seq");
  assert.equal((await hostReq({ by: "진행자A", start: "bad" })).body.error.code, "bad_time");
  assert.equal((await hostReq({ by: "진행자A", start: "2026-12-02T12:00:00Z", end: "2026-12-02T20:00:00Z" })).body.error.code, "bad_window");
  assert.equal((await hostReq({ by: "진행자A", round: "bad" })).body.error.code, "bad_round");
  assert.equal((await hostReq({ by: "진행자A", mode: "ultra" })).body.error.code, "bad_mode");

  // 진행 중 회차가 있으면 confirm:true 없이 409 event_open
  const ask = await hostReq({ by: "진행자A" });
  assert.equal(ask.code, 409);
  assert.equal(ask.body.error.code, "event_open");
  assert.equal(ask.body.current.id, 10);
  assert.equal(w.created.length, 0);

  // applyOnly: true 는 새 event_defs 를 만들지 않고 applycfg 만 갱신
  const only = await hostReq({ by: "진행자A", applyOnly: true, round: "r11", mode: "low" });
  assert.equal(only.code, 200);
  assert.equal(only.body.applyOnly, true);
  assert.equal(w.created.length, 0);
  assert.equal(w.ops[preset.APPLY_CFG_KEY].round, "r11");
  assert.equal(w.ops[preset.APPLY_CFG_KEY].mode, "low");
  assert.equal(w.ops[preset.APPLY_CFG_KEY].needAccount, false);
  assert.deepEqual(w.ops[preset.APPLY_CFG_KEY].fee, { external: 0 });

  // confirm: true 로 새 회차 생성
  const ok = await hostReq({ by: "진행자A", confirm: true, mode: "high" });
  assert.equal(ok.code, 200);
  assert.equal(ok.body.event.id, 11);
  assert.equal(ok.body.eventConfig.mode, "high");
  assert.equal(ok.body.applyCfg.round, "r12"); // 현재 r11 다음 번호 자동 채번
});

test("진행자 화면(staff-panel.html)에 무료 일겜 1클릭 프리셋 UI와 API 연결이 포함된다", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8");
  assert.match(html, /\/api\/killrace\/preset\/free/);
  assert.match(html, /무료 일겜 킬내기 1클릭/);
  assert.match(html, /applyFreeKillracePreset/);
  assert.match(html, /loadKillracePreset/);
});
