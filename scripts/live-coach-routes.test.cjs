// node --test scripts/live-coach-routes.test.cjs — 실시간 화면코칭 /api/live-coach/* 통합 시험(express 필요 → test:deps)
//   ① 킬스위치 · 로그인 ② 시작 → begin → 하트비트 → 분석 → 종료 한 바퀴 ③ 침묵 게이트(0.78) · 화면 · 표식
//   ④ 끊김 · 시간 만료 · 절대 만료 ⑤ 무료 1회 · 대기열 · Fast-Track · 무료 원가 상한 ⑥ 탭 이어받기(세대)
//   ⑦ 정산 무오염 — 가짜 DB 접근 기록에 payments · lesson_sessions 가 한 번도 안 나온다 ⑧ 응답 키가 guard 를 통과한다
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");

const mountLiveCoach = require("../live-coach.cjs");
const { createVoice, cueVersion } = require("../live-coach-voice.cjs");

const DRILL = "01_first_shot_recoil";
const SHEET = "data:image/jpeg;base64," + Buffer.alloc(300, 7).toString("base64");
const OWN_TABLES = ["training_drills", "training_tickets", "ai_point_usages", "training_sessions", "training_metrics"];
const BAD = { drillId: DRILL, captureFps: 60, shotsDetected: 10, shot1Px: [192, 236], shot2Px: [196, 184], verticalJump1to2Px: 52, avgStep2to10Px: 22, jumpRatio1to2: 2.36, horizSpreadPx: 19, pullReactionMs: 150, confidence: 0.93, audioConfirmed: true };
const MID = { ...BAD, shot2Px: [194, 206], verticalJump1to2Px: 30, jumpRatio1to2: 1.4, pullReactionMs: 100 };
const GOOD = { ...BAD, shot2Px: [193, 210], verticalJump1to2Px: 26, jumpRatio1to2: 1.2, pullReactionMs: 88 };

// 가짜 PostgREST — eq · neq · in · limit 만 안다. 표 접근을 전부 적어 둔다.
function fakeDb({ broken = false } = {}) {
  const tables = new Map(), log = [];
  let seq = 0;
  const rowsOf = (t) => { if (!tables.has(t)) tables.set(t, []); return tables.get(t); };
  const match = (row, query) => String(query).split("&").every((part) => {
    const eq = part.indexOf("="); const k = part.slice(0, eq), v = decodeURIComponent(part.slice(eq + 1));
    if (k === "select" || k === "limit" || k === "order") return true;
    if (v.startsWith("eq.")) return String(row[k]) === v.slice(3);
    if (v.startsWith("neq.")) return String(row[k]) !== v.slice(4);
    if (v.startsWith("in.(")) return v.slice(4, -1).split(",").includes(String(row[k]));
    throw new Error("가짜 DB 가 모르는 조건: " + part);
  });
  return {
    tables, log, rowsOf,
    select: async (t, q) => { log.push({ op: "select", t }); if (broken) throw new Error("42P01"); return rowsOf(t).filter((r) => match(r, q)).map((r) => ({ ...r })); },
    insert: async (t, row) => {
      log.push({ op: "insert", t });
      if (t === "training_tickets" && row.pay_method === "free_trial" && rowsOf(t).some((r) => r.discord_id === row.discord_id && r.pay_method === "free_trial" && r.status !== "void")) {
        const e = new Error("23505 duplicate key"); e.status = 409; throw e;
      }
      const r = { id: ++seq, ...row }; rowsOf(t).push(r); return { ...r };
    },
    patch: async (t, q, patch) => { log.push({ op: "patch", t }); for (const r of rowsOf(t)) if (match(r, q)) Object.assign(r, patch); },
    upsert: async (t, row, key) => { log.push({ op: "upsert", t }); const had = rowsOf(t).find((r) => r[key] === row[key]); if (had) Object.assign(had, row); else rowsOf(t).push({ ...row }); },
  };
}

async function boot(over = {}) {
  let clock = Date.parse("2026-12-02T03:00:00Z");
  const calls = { gemini: [], tts: [] };
  const ext = { gemini: { screen_state: "IN_DRILL", confidence: 0.92, markers_consistent: true }, ttsFail: false };
  const db = over.db === null ? null : (over.db || fakeDb());
  const fetchImpl = async (url, opt) => {
    if (String(url).includes("generativelanguage")) {
      calls.gemini.push({ url, headers: opt.headers, body: JSON.parse(opt.body) });
      if (ext.gemini === "fail") return { ok: false, status: 500 };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(ext.gemini) }] } }] }) };
    }
    if (String(url).includes("elevenlabs")) {
      calls.tts.push({ url, headers: opt.headers, body: JSON.parse(opt.body) });
      if (ext.ttsFail) return { ok: false, status: 500 };
      return { ok: true, arrayBuffer: async () => Buffer.alloc(900, 3) };
    }
    throw new Error("시험이 모르는 외부 호출: " + url);
  };
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  const deps = {
    now: () => clock, fetchImpl, timers: false, enabled: true, geminiApiKey: "test-gemini", elevenLabsApiKey: "test-eleven",
    getUser: (req) => { const h = req.headers["x-test-user"]; if (!h) return null; const [id, name, staff] = String(h).split("|"); return { id, name: decodeURIComponent(name || "tester"), isStaff: staff === "1" }; },
    ...(db ? { sbSelect: db.select, sbInsert: db.insert, sbPatch: db.patch, sbUpsert: db.upsert, forceDb: true } : {}),
    ...over,
  };
  delete deps.db;
  const coach = mountLiveCoach(app, deps);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const seen = [];
  const call = async (method, p, { user, body } = {}) => {
    const headers = {};
    if (user) headers["x-test-user"] = user;
    if (body) headers["content-type"] = "application/json";
    const r = await fetch(base + "/api/live-coach" + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get("content-type") || "";
    const json = ct.includes("json") ? await r.json() : null;
    if (json) seen.push(json);
    return { status: r.status, json, type: ct, raw: json ? null : Buffer.from(await r.arrayBuffer()) };
  };
  // 시작 → begin 까지 한 번에
  const open = async (user, tier = "TRIAL_3M") => {
    const s = await call("POST", "/session/start", { user, body: { drillId: DRILL, tier } });
    assert.equal(s.status, 200, JSON.stringify(s.json));
    const b = await call("POST", `/session/${s.json.sessionToken}/begin`, { user, body: { epoch: s.json.epoch } });
    assert.equal(b.status, 200);
    return b.json;
  };
  const analyze = (user, s, cv, sheet = SHEET) => call("POST", `/session/${s.sessionToken}/analyze`, { user, body: { epoch: s.epoch, cv, sheet } });
  return { coach, call, open, analyze, calls, ext, db, seen, advance: (ms) => { clock += ms; }, close: () => new Promise((r) => server.close(r)) };
}
const U1 = "111|" + encodeURIComponent("홍길동"), U2 = "222|kim", STAFF = "900|staff|1";

test("킬스위치 — 기본은 닫힘 · env 로 열어도 ops_state 스위치가 켜지면 닫힌다 · 로그인 없으면 401", async () => {
  const saved = process.env.LIVE_COACH_ENABLED; delete process.env.LIVE_COACH_ENABLED;
  const a = await boot({ enabled: undefined });
  try {
    assert.equal((await a.call("GET", "/config")).json.enabled, false);
    assert.equal((await a.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } })).status, 503);
  } finally { await a.close(); if (saved !== undefined) process.env.LIVE_COACH_ENABLED = saved; }

  const b = await boot({ opsGet: async (k) => (k === "live_coach:killswitch" ? { on: true } : null) });
  try {
    const r = await b.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(r.status, 503); assert.equal(r.json.error, "coach_closed");
  } finally { await b.close(); }

  const c = await boot();
  try {
    const cfg = (await c.call("GET", "/config")).json;
    assert.equal(cfg.enabled, true);
    assert.deepEqual(cfg.drills.map((d) => [d.drillId, d.ready]), [["01_first_shot_recoil", true], ["02_aim_lab_standard", false], ["03_spray_control", true], ["04_moving_tracking", false]]);
    assert.deepEqual(cfg.tiers.map((t) => [t.tier, t.minutes, t.pointCost, t.open]), [["TRIAL_3M", 3, 0, true], ["STD_15M", 15, 1, false], ["DEEP_30M", 30, 2, false]]);
    assert.equal((await c.call("POST", "/session/start", { body: { drillId: DRILL, tier: "TRIAL_3M" } })).status, 401);
    assert.equal((await c.call("POST", "/session/start", { user: U1, body: { drillId: "02_aim_lab_standard", tier: "TRIAL_3M" } })).json.error, "bad_drill");
    assert.equal((await c.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "FREE_99H" } })).json.error, "bad_tier");
  } finally { await c.close(); }
});

test("한 바퀴 — 시작(시간 안 흐름) → begin → 하트비트 차감 → 분석(맞춤 합성) → 종료 성적표", async () => {
  const t = await boot();
  try {
    const st = await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(st.json.status, "ready"); assert.equal(st.json.remainingMs, 180_000);
    t.advance(60_000);   // 프리플라이트에서 1분을 써도 시간은 그대로다
    const s = (await t.call("POST", `/session/${st.json.sessionToken}/begin`, { user: U1, body: { epoch: 1 } })).json;
    assert.equal(s.status, "active"); assert.equal(s.remainingMs, 180_000);
    t.advance(5_000);
    assert.equal((await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } })).json.remainingMs, 175_000);

    const r = (await t.analyze(U1, s, BAD)).json;
    assert.equal(r.silent, false); assert.equal(r.faultCode, "FAULT_1_2_JUMP_HIGH"); assert.equal(r.good, false);
    assert.match(r.coachTip, /2\.4배/); assert.match(r.coachTip, /150밀리초/);
    assert.equal(r.verified, true); assert.equal(r.confidence, 0.92); assert.equal(r.speakMode, "voice");
    // Vision 요청 — 키는 헤더로만, 구조화 출력, 시트 1장
    assert.equal(t.calls.gemini.length, 1);
    assert.match(t.calls.gemini[0].url, /gemini-2\.5-flash:generateContent$/);
    assert.equal(t.calls.gemini[0].headers["x-goog-api-key"], "test-gemini");
    assert.equal(t.calls.gemini[0].body.generationConfig.responseMimeType, "application/json");
    assert.equal(t.calls.gemini[0].body.contents[0].parts[1].inlineData.mimeType, "image/jpeg");
    // 합성 요청 — 세나 정본 설정 그대로 · 숫자는 한글로 읽힌다
    const tts = t.calls.tts[0];
    assert.match(tts.url, /text-to-speech\/vJ170fCwESgE1tjW39So\?/);
    assert.equal(tts.headers["xi-api-key"], "test-eleven");
    assert.equal(tts.body.model_id, "eleven_v4");
    assert.deepEqual(tts.body.voice_settings, { stability: 0, similarity_boost: 0.8, style: 0.6, use_speaker_boost: true, speed: 1.08 });
    assert.doesNotMatch(tts.body.text, /\d/); assert.match(tts.body.text, /이 점 사배|이 점 사 배/); assert.match(tts.body.text, /백오십/);
    const audio = await t.call("GET", r.voiceUrl.replace("/api/live-coach", ""));
    assert.equal(audio.status, 200); assert.match(audio.type, /audio\/mpeg/); assert.equal(audio.raw.length, 900);

    // 좋아진 세트 2개(쿨다운 4.5초를 넘겨서)
    t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    const r2 = (await t.analyze(U1, s, MID)).json;
    assert.equal(r2.faultCode, "OK_PASS_FIRST_SHOT"); assert.equal(r2.good, true); assert.equal(r2.speakMode, "cue"); assert.match(r2.cueUrl, /^\/api\/live-coach\/cue\/recoil_pass_01\?v=[a-f0-9]{10}$/);   // 칭찬은 넣어 둔 녹음으로
    assert.equal((await t.call("GET", r2.cueUrl.replace("/api/live-coach", ""))).status, 200);
    t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    const r3 = (await t.analyze(U1, s, GOOD)).json;
    assert.equal(r3.faultCode, "GOOD_SURVIVOR_FIRST_SHOT"); assert.equal(r3.setNo, 3); assert.match(r3.coachTip, /세 세트째/);

    const end = (await t.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 1 } })).json;
    assert.equal(end.status, "completed");
    const rep = end.report;
    assert.match(rep.reportCode, /^LCR_[A-F0-9]{10}$/);
    assert.equal(rep.setsCounted, 3); assert.equal(rep.firstShotRatioFrom, 2.36); assert.equal(rep.bestFirstShotRatio, 1.2);
    assert.equal(rep.pullReactionMsFrom, 150); assert.equal(rep.bestPullReactionMs, 88); assert.equal(rep.bestHorizSpreadPx, 19);
    assert.equal(rep.passed, true); assert.equal(rep.nextStep, "direct"); assert.ok(["S", "A", "B"].includes(rep.grade));
    assert.equal(rep.usedMs, 15_000); assert.equal(rep.timeline.length, 3);
    assert.match(rep.directorBriefing, /2\.36x→1\.2x/);
    // 끝난 세션 — 하트비트는 410, 성적표는 다시 읽힌다
    assert.equal((await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } })).status, 410);
    assert.equal((await t.call("GET", `/session/${s.sessionToken}/report?epoch=1`, { user: U1 })).json.report.reportCode, rep.reportCode);
    assert.equal((await t.call("GET", `/session/${s.sessionToken}/report?epoch=1`, { user: U2 })).status, 404);

    // DB — 이름은 가려서 · 티켓은 소진 · 세트 3줄
    const row = t.db.rowsOf("training_sessions")[0];
    assert.equal(row.discord_name_masked, "홍**"); assert.equal(row.status, "completed"); assert.equal(row.overall_grade, rep.grade);
    assert.equal(row.remaining_ms, 165_000); assert.equal(row.vision_calls, 3); assert.ok(row.est_cost_krw >= 2);
    assert.equal(t.db.rowsOf("training_tickets")[0].status, "consumed");
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(t.db.rowsOf("training_metrics").map((m) => [m.set_no, m.fault_code, m.recoil_jump_ratio]), [[1, "FAULT_1_2_JUMP_HIGH", 2.36], [2, "OK_PASS_FIRST_SHOT", 1.4], [3, "GOOD_SURVIVOR_FIRST_SHOT", 1.2]]);
  } finally { await t.close(); }
});

test("침묵 게이트 — 확신 0.78 미만 · 다른 화면 · 표식 불일치 · 범위 밖 · 빠진 값이면 말하지 않는다", async () => {
  const t = await boot();
  try {
    const s = await t.open(U1);
    const say = async (cv, sheet) => { t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } }); return (await t.analyze(U1, s, cv, sheet)).json; };
    t.ext.gemini = { screen_state: "IN_DRILL", confidence: 0.77, markers_consistent: true };
    let r = await say(BAD); assert.equal(r.silent, true); assert.equal(r.quietReason, "confidence"); assert.equal(r.counted, false); assert.equal(r.coachTip, undefined);
    t.ext.gemini = { screen_state: "IN_DRILL", confidence: 0.78, markers_consistent: true };
    r = await say(BAD); assert.equal(r.silent, false);
    t.ext.gemini = { screen_state: "LOBBY", confidence: 0.99, markers_consistent: true };
    r = await say(BAD); assert.equal(r.quietReason, "screen");
    t.ext.gemini = { screen_state: "IN_DRILL", confidence: 0.99, markers_consistent: false };
    r = await say(BAD); assert.equal(r.quietReason, "markers");
    t.ext.gemini = { screen_state: "IN_DRILL", confidence: 1.7, markers_consistent: true };   // 모양이 틀린 답 → Vision 없음으로 본다
    r = await say({ ...BAD, confidence: 0.84 }); assert.equal(r.quietReason, "confidence");
    t.ext.gemini = { screen_state: "IN_DRILL", confidence: 0.95, markers_consistent: true };
    const before = t.calls.gemini.length;
    r = await say({ ...BAD, jumpRatio1to2: 50 }); assert.equal(r.quietReason, "range");
    r = await say({ ...BAD, shot2Px: [900, 10] }); assert.equal(r.quietReason, "range");
    r = await say({ drillId: DRILL, confidence: 0.99 }); assert.equal(r.quietReason, "incomplete");
    assert.equal(t.calls.gemini.length, before, "말이 안 되는 세트에는 Vision 을 쓰지 않는다");
    // 쿨다운 — 4.5초 안의 두 번째 세트는 기록만 하고 말하지 않는다
    r = await say(BAD); assert.equal(r.silent, false);
    r = (await t.analyze(U1, s, MID)).json; assert.equal(r.quietReason, "cooldown"); assert.equal(r.counted, true);
    // 일시정지 중에는 분석을 받지 않는다
    await t.call("POST", `/session/${s.sessionToken}/pause`, { user: U1, body: { epoch: 1, reason: "black_screen" } });
    const p = await t.analyze(U1, s, BAD); assert.equal(p.status, 409); assert.equal(p.json.error, "session_not_active"); assert.equal(p.json.pauseReason, "black_screen");
  } finally { await t.close(); }
});

test("키가 없을 때 — Vision 없이 로컬 확신 0.85 문턱 · 합성 없이 자막 + 브라우저 음성 · 합성 실패도 같은 길", async () => {
  const t = await boot({ geminiApiKey: "", elevenLabsApiKey: "" });
  try {
    const s = await t.open(U1);
    let r = (await t.analyze(U1, s, { ...BAD, confidence: 0.84 })).json; assert.equal(r.quietReason, "confidence");
    t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    r = (await t.analyze(U1, s, { ...BAD, confidence: 0.86 })).json;
    assert.equal(r.silent, false); assert.equal(r.verified, false); assert.equal(r.speakMode, "subtitle"); assert.equal(r.voiceUrl, null); assert.ok(r.coachTip.length > 10);
    assert.equal(t.calls.gemini.length + t.calls.tts.length, 0);
    assert.equal((await t.call("GET", "/config")).json.voiceLive, false);
  } finally { await t.close(); }

  const f = await boot();
  try {
    f.ext.ttsFail = true; f.ext.gemini = "fail";
    const s = await f.open(U1);
    const r = (await f.analyze(U1, s, BAD)).json;
    assert.equal(r.silent, false); assert.equal(r.verified, false); assert.equal(r.speakMode, "subtitle"); assert.equal(f.calls.tts.length, 1);
    // 시트가 JPEG data URL 이 아니면 Vision 에 보내지 않는다
    f.advance(5_000); await f.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    await f.analyze(U1, s, BAD, "data:text/html;base64,PHNjcmlwdD4=");
    assert.equal(f.calls.gemini.length, 1);
    assert.equal((await f.call("GET", "/voice/" + "a".repeat(64))).status, 404);
    assert.equal((await f.call("GET", "/cue/..%2F..%2Fserver")).status, 404);
  } finally { await f.close(); }
});

test("사전 녹음 멘트 — 파일이 서버에 있으면 그 파일을 튼다(합성 호출 없음) · 같은 지적 3번째는 다른 팁", async () => {
  const cueDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-cue-"));
  for (const f of ["recoil_jump_mid_01.mp3", "recoil_tip_02.mp3"]) fs.writeFileSync(path.join(cueDir, f), Buffer.alloc(400, 9));
  const calls = [];
  const voice = createVoice({ cueDir, elevenLabsApiKey: "k", fetchImpl: async (u) => { calls.push(u); return { ok: false, status: 500 }; } });
  const t = await boot({ voice });
  try {
    const s = await t.open(U1);
    const cv = { ...BAD, jumpRatio1to2: 1.8, pullReactionMs: 100 };   // 손은 제때 · 폭이 모자람
    const say = async () => { t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } }); return (await t.analyze(U1, s, cv)).json; };
    const r1 = await say();
    assert.equal(r1.faultCode, "FAULT_1_2_JUMP_MID"); assert.equal(r1.speakMode, "cue"); const v = cueVersion(Buffer.alloc(400, 9)); assert.equal(r1.cueUrl, `/api/live-coach/cue/recoil_jump_mid_01?v=${v}`);
    const a = await t.call("GET", r1.cueUrl.replace("/api/live-coach", "")); assert.equal(a.status, 200); assert.equal(a.raw.length, 400);
    // 판 번호가 없거나 옛 것이면 소리를 주지 않는다 — 화면 글과 다른 소리가 나가지 않게
    for (const q of ["", "?v=", "?v=0000000000"]) assert.equal((await t.call("GET", "/cue/recoil_jump_mid_01" + q)).status, 404, q);
    const r2 = await say(); assert.equal(r2.coachTip, r1.coachTip);
    const r3 = await say(); assert.notEqual(r3.coachTip, r1.coachTip); assert.match(r3.coachTip, /수직 감도/); assert.equal(r3.speakMode, "subtitle");
    const r4 = await say(); assert.match(r4.coachTip, /자세부터/); assert.equal(r4.cueUrl, `/api/live-coach/cue/recoil_tip_02?v=${v}`);   // 팁도 녹음이 있으면 그 파일로
    assert.equal(calls.length, 0);
  } finally { await t.close(); fs.rmSync(cueDir, { recursive: true, force: true }); }
});

test("끊김 · 만료 — 12초 넘게 끊기면 그 시간은 안 깎는다 · 3분을 다 쓰면 끝 · 일시정지로도 절대 만료는 못 넘긴다", async () => {
  const t = await boot();
  try {
    const s = await t.open(U1);
    const beat = () => t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    t.advance(5_000); assert.equal((await beat()).json.remainingMs, 175_000);
    t.advance(40_000);   // 브라우저가 죽었다
    let v = (await beat()).json;
    assert.equal(v.status, "paused"); assert.equal(v.pauseReason, "disconnect"); assert.equal(v.remainingMs, 175_000);
    t.advance(600_000);   // 멈춘 동안은 안 깎인다
    assert.equal((await t.call("GET", "/session/current", { user: U1 })).json.remainingMs, 175_000);
    v = (await t.call("POST", `/session/${s.sessionToken}/resume`, { user: U1, body: { epoch: 1 } })).json; assert.equal(v.status, "active");
    for (let i = 0; i < 34; i++) { t.advance(5_000); v = await beat(); }
    assert.equal(v.json.remainingMs, 5_000);
    t.advance(5_000); v = await beat();
    assert.equal(v.status, 410); assert.equal(v.json.error, "session_ended"); assert.equal(v.json.remainingMs, 0);
    const end = (await t.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 1 } })).json;
    assert.equal(end.report.usedMs, 180_000); assert.equal(end.report.setsCounted, 0); assert.equal(end.report.grade, null);
    assert.equal((await t.call("GET", "/session/current", { user: U1 })).json.open, false);

    // 절대 만료 — 시작 + 3분 + 여유 30분
    const s2 = await t.open(U2);
    await t.call("POST", `/session/${s2.sessionToken}/pause`, { user: U2, body: { epoch: 1, reason: "user" } });
    t.advance(180_000 + 30 * 60_000 + 1);
    t.coach.sweep();
    assert.equal(t.coach.sessions.get(s2.sessionToken).status, "completed");
    assert.equal(t.coach.sessions.get(s2.sessionToken).pauseReason, "hard_timeout");
    // 스윕 — 하트비트가 끊긴 세션을 12초 뒤에 멈춘다
    const s3 = await t.open(STAFF, "STD_15M");
    t.advance(13_000); t.coach.sweep();
    assert.equal(t.coach.sessions.get(s3.sessionToken).status, "paused");
    assert.equal(t.coach.sessions.get(s3.sessionToken).remainingMs, 900_000);
  } finally { await t.close(); }
});

test("무료 1회 · 포인트는 닫힘 · 탭 이어받기 — 옛 탭은 409 session_superseded", async () => {
  const t = await boot();
  try {
    const s = await t.open(U1);
    // 진행 중에 또 시작 → 열린 세션을 알려 준다
    const again = await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(again.status, 409); assert.equal(again.json.error, "session_open"); assert.equal(again.json.sessionToken, s.sessionToken);
    // 새 탭이 이어받는다
    const claim = (await t.call("POST", `/session/${s.sessionToken}/claim`, { user: U1 })).json;
    assert.equal(claim.epoch, 2); assert.equal(claim.status, "paused"); assert.equal(claim.pauseReason, "claimed");
    const old = await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } });
    assert.equal(old.status, 409); assert.equal(old.json.error, "session_superseded");
    assert.equal((await t.analyze(U1, s, BAD)).json.error, "session_superseded");
    assert.equal((await t.call("POST", `/session/${s.sessionToken}/claim`, { user: U2 })).status, 404);
    assert.equal((await t.call("POST", `/session/${s.sessionToken}/resume`, { user: U1, body: { epoch: 2 } })).json.status, "active");
    await t.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 2 } });
    // 무료 체험은 계정당 한 번
    const twice = await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(twice.status, 409); assert.equal(twice.json.error, "trial_used");
    // 포인트 차감은 지갑 잔여식이 바뀌기 전까지 닫혀 있다
    const pts = await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "STD_15M" } });
    assert.equal(pts.status, 409); assert.equal(pts.json.error, "points_not_open");
    assert.equal(t.db.rowsOf("ai_point_usages").length, 0);
    // 시작만 하고 나간 세션은 티켓을 태우지 않는다
    const st = (await t.call("POST", "/session/start", { user: U2, body: { drillId: DRILL, tier: "TRIAL_3M" } })).json;
    const left = (await t.call("POST", `/session/${st.sessionToken}/end`, { user: U2, body: { epoch: 1 } })).json;
    assert.equal(left.status, "aborted"); assert.equal(left.report, null);
    assert.equal(t.db.rowsOf("training_tickets").find((k) => k.discord_id === "222").status, "available");
    assert.equal((await t.call("POST", "/session/start", { user: U2, body: { drillId: DRILL, tier: "TRIAL_3M" } })).status, 200);
    assert.equal(t.db.rowsOf("training_tickets").filter((k) => k.discord_id === "222").length, 1);
  } finally { await t.close(); }
});

test("정원 · 대기열 · Fast-Track · 무료 원가 상한", async () => {
  const t = await boot({ maxActive: 1 });
  try {
    const a = await t.open(U1);
    const q1 = await t.call("POST", "/session/start", { user: U2, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(q1.status, 202); assert.deepEqual([q1.json.queued, q1.json.queuePosition, q1.json.retryAfterMs], [true, 1, 5000]);
    const q2 = await t.call("POST", "/session/start", { user: "333|lee", body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(q2.json.queuePosition, 2);
    assert.deepEqual((await t.call("GET", "/config")).json.queue, { active: 1, max: 1, waiting: 2 });
    // 운영진(시험용 15분)은 줄을 서지 않는다 — 돈 · 포인트는 안 움직인다
    const st = await t.open(STAFF, "STD_15M");
    assert.equal(st.totalMs, 900_000);
    assert.equal(t.db.rowsOf("training_tickets").find((k) => k.discord_id === "900").pay_method, "owner_grant");
    await t.call("POST", `/session/${st.sessionToken}/end`, { user: STAFF, body: { epoch: 1 } });
    await t.call("POST", `/session/${a.sessionToken}/end`, { user: U1, body: { epoch: 1 } });
    // 자리가 났다 — 2번은 아직, 1번이 먼저
    assert.equal((await t.call("POST", "/session/start", { user: "333|lee", body: { drillId: DRILL, tier: "TRIAL_3M" } })).status, 202);
    assert.equal((await t.call("POST", "/session/start", { user: U2, body: { drillId: DRILL, tier: "TRIAL_3M" } })).status, 200);
  } finally { await t.close(); }

  const c = await boot({ dailyFreeCapKrw: 39 });
  try {
    await c.open(U1);
    const r = await c.call("POST", "/session/start", { user: U2, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(r.status, 429); assert.equal(r.json.error, "free_cap_reached");
  } finally { await c.close(); }
});

test("정산 무오염 · write-behind — 다섯 표만 만지고, 하트비트는 DB 를 치지 않는다", async () => {
  const t = await boot();
  try {
    const s = await t.open(U1);
    await t.analyze(U1, s, BAD);
    const before = t.db.log.length;
    for (let i = 0; i < 6; i++) { t.advance(5_000); await t.call("POST", `/session/${s.sessionToken}/heartbeat`, { user: U1, body: { epoch: 1 } }); }
    assert.equal(t.db.log.length, before, "하트비트 6번 동안 DB 호출 0");
    assert.equal(t.db.rowsOf("training_sessions")[0].remaining_ms, 180_000);
    await t.coach.flushAll();
    assert.equal(t.db.rowsOf("training_sessions")[0].remaining_ms, 150_000);
    assert.equal(t.db.log.length, before + 1);
    // 재기동 직전 — 살아 있는 세션을 멈춘 상태로 적는다
    await t.coach.shutdown();
    assert.equal(t.db.rowsOf("training_sessions")[0].status, "paused");
    await t.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 1 } });
    const touched = [...new Set(t.db.log.map((l) => l.t))].sort();
    assert.deepEqual(touched.filter((x) => !OWN_TABLES.includes(x)), []);
    assert.ok(!touched.includes("payments") && !touched.includes("lesson_sessions"));
    assert.equal(t.db.rowsOf("training_drills").length, 4);
  } finally { await t.close(); }

  // 표가 아직 없으면(§114 미실행) 시작을 받지 않는다 — 화면은 「준비 중」으로 읽는다
  const b = await boot({ db: fakeDb({ broken: true }) });
  try {
    const r = await b.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    assert.equal(r.status, 503); assert.equal(r.json.error, "schema_missing");
  } finally { await b.close(); }

  // DB 없이(로컬 · 스모크)도 한 바퀴 돈다
  const m = await boot({ db: null });
  try {
    const s = await m.open(U1);
    assert.equal((await m.analyze(U1, s, BAD)).json.silent, false);
    assert.equal((await m.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 1 } })).json.report.setsCounted, 1);
  } finally { await m.close(); }
});

test("응답 키 — 개인정보 · 돈 줄기 낱말이 든 키를 한 번도 싣지 않는다(앱 guard 와 같은 규칙)", async () => {
  const t = await boot();
  try {
    await t.call("GET", "/config");
    const s = await t.open(U1);
    await t.analyze(U1, s, BAD);
    t.ext.gemini = { screen_state: "LOBBY", confidence: 0.2, markers_consistent: false };
    await t.analyze(U1, s, BAD);
    await t.call("GET", "/session/current", { user: U1 });
    await t.call("POST", `/session/${s.sessionToken}/end`, { user: U1, body: { epoch: 1 } });
    await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "TRIAL_3M" } });
    await t.call("POST", "/session/start", { user: U1, body: { drillId: DRILL, tier: "STD_15M" } });
    const EXACT = new Set(["studentid", "discordid", "name", "realname", "phone", "email"]);
    const STEMS = ["payout", "settle", "fee", "commission", "net", "revenue", "amount", "price", "payment", "memo", "createdby", "student", "discord", "phone", "email"];
    const keys = new Set();
    const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } };
    t.seen.forEach(walk);
    assert.ok(keys.size > 40, `본 키 ${keys.size}개`);
    const bad = [...keys].filter((k) => { const n = k.toLowerCase().replace(/_/g, ""); return EXACT.has(n) || STEMS.some((st) => n.includes(st)); });
    assert.deepEqual(bad, []);
    // 값에도 디스코드 ID · 실명이 새지 않는다
    const text = JSON.stringify(t.seen);
    assert.ok(!text.includes("홍길동") && !/"111"/.test(text));
    assert.ok(!text.includes("test-gemini") && !text.includes("test-eleven"));
  } finally { await t.close(); }
});
