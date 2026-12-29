"use strict";
// 통장 알림 폰 신호(bank-phone.cjs · docs/bank-alerts.md §14) — 가짜 자료만 쓴다
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBankPhone, PING_KEY, READ_KEY, WATCH_KEY } = require("../bank-phone.cjs");
const { createBankAlerts } = require("../bank-alerts.cjs");

const H = 3600_000;
const T0 = Date.parse("2027-01-04T10:00:00+09:00");
const quiet = { log() {}, warn() {}, error() {} };
function rig(o = {}) {
  const s = { t: T0, db: o.db || new Map(), sent: [], dmOk: true, failGet: false, failSet: false, off: false };
  s.make = () => createBankPhone({ now: () => s.t, log: quiet, off: () => s.off,
    get: async (k) => { if (s.failGet) throw new Error("x"); return s.db.has(k) ? JSON.parse(s.db.get(k)) : null; },
    set: async (k, v) => { if (s.failSet) throw new Error("x"); s.db.set(k, JSON.stringify(v)); },
    dm: async (m) => { if (!s.dmOk) return false; s.sent.push(m); return true; } });
  s.p = s.make();
  // 10분마다 틱 · every 시간마다 신호
  s.run = async (hours, { ping = 0, read = 0 } = {}) => {
    for (let i = 1; i <= hours * 6; i++) {
      s.t += H / 6;
      if (ping && i % (ping * 6) === 0) await s.p.onPing("1");
      await s.p.tick();
      if (read && i % (read * 6) === 0) await s.p.onPing("read");
    }
  };
  return s;
}

test("신호가 온 적이 없으면 며칠이 지나도 말하지 않는다", async () => {
  const s = rig(); await s.run(72);
  assert.equal(s.sent.length, 0); assert.equal(await s.p.tick(), "never");
});

test("3시간마다 오면 조용하고, 한두 번 늦어도 조용하다", async () => {
  const s = rig(); await s.p.onPing("1"); await s.run(48, { ping: 3 }); await s.run(9); await s.run(24, { ping: 3 });
  assert.equal(s.sent.length, 0);
});

test("끊기면 하루 한 번, 다시 오면 한 번", async () => {
  const s = rig(); await s.p.onPing("1");
  await s.run(11.5); assert.equal(s.sent.length, 0);                    // 21:30
  await s.run(1); assert.equal(s.sent.length, 0);                       // 22시가 지나 밤에는 안 보낸다
  await s.run(11); assert.equal(s.sent.length, 1);                      // 아침 9시
  assert.match(s.sent[0], /23시간째 신호가 없어요/); assert.match(s.sent[0], /1월 4일 10:00/);
  await s.run(23); assert.equal(s.sent.length, 1);
  await s.run(2); assert.equal(s.sent.length, 2);
  await s.p.onPing("1"); await s.run(8, { ping: 3 });
  assert.equal(s.sent.length, 3); assert.match(s.sent[2], /다시 와요/); assert.match(s.sent[2], /1월 4일 10:00부터/);
});

test("서버가 다시 켜져도 또 보내지 않는다", async () => {
  const s = rig(); await s.p.onPing("1"); await s.run(24); assert.equal(s.sent.length, 1);
  s.p = s.make(); await s.run(3); assert.equal(s.sent.length, 1);
  await s.p.onPing("1"); await s.p.tick(); assert.equal(s.sent.length, 2);
  s.p = s.make(); await s.p.tick(); assert.equal(s.sent.length, 2);
});

test("이어졌다 금방 또 끊겨도 끊김 DM 은 24시간에 한 번", async () => {
  const s = rig(); s.t = Date.parse("2027-01-04T20:00:00+09:00"); await s.p.onPing("1");
  await s.run(13); assert.equal(s.sent.length, 1);                      // 1월 5일 9시
  await s.p.onPing("1"); await s.run(1); assert.equal(s.sent.length, 2);
  await s.run(12); assert.equal(s.sent.length, 2);
  await s.run(12); assert.equal(s.sent.length, 3);
});

test("폰은 살아 있는데 알림을 못 읽으면 따로 알린다. 읽기 신호를 쓴 적이 없으면 따지지 않는다", async () => {
  const a = rig(); await a.p.onPing("1"); await a.run(72, { ping: 3 }); assert.equal(a.sent.length, 0);
  const b = rig(); await b.p.onPing("read"); await b.run(24, { ping: 3 });
  assert.equal(b.sent.length, 1); assert.match(b.sent[0], /알림을 못 읽고 있어요/);
  await b.p.onPing("read"); await b.p.tick(); assert.match(b.sent[1], /다시 와요/);
});

test("폰이 막 돌아와 읽기 신호가 몇 초 늦어도 잘못 알리지 않는다", async () => {
  const s = rig(); await s.p.onPing("read"); await s.run(46); assert.equal(s.sent.length, 1);
  s.t += 2 * H; await s.p.onPing("1"); await s.p.tick();
  assert.equal(s.sent.length, 2); assert.match(s.sent[1], /다시 와요/);
});

test("못 읽거나 못 적으면 보내지 않고, 못 보냈으면 다음 틱에 다시 한다", async () => {
  const s = rig(); await s.p.onPing("1"); s.t += 24 * H;
  s.failGet = true; assert.equal(await s.p.tick(), "error"); s.failGet = false;
  s.failSet = true; assert.equal(await s.p.tick(), "error"); s.failSet = false;
  assert.equal(s.sent.length, 0);
  s.dmOk = false; assert.equal(await s.p.tick(), "not_sent"); s.dmOk = true;
  assert.equal(await s.p.tick(), "down"); assert.equal(s.sent.length, 1);
});

test("끄면 아무것도 안 한다", async () => {
  const s = rig(); await s.p.onPing("1"); s.t += 24 * H; s.off = true; assert.equal(await s.p.tick(), "off");
});

// ── 받는 주소 ──
const KEY = "fake-key-for-test-0123456789";
async function post(body, { onPing, headers = {} } = {}) {
  const got = { rows: [], pings: [], status: 200, json: null };
  const api = createBankAlerts({ secret: () => KEY, log: quiet, insert: async (r) => { got.rows.push(r); return [r]; },
    onPing: onPing === undefined ? async (k) => { got.pings.push(k); } : onPing });
  const res = { status(c) { got.status = c; return res; }, json(j) { got.json = j; return res; } };
  await api.handle({ body, headers }, res);
  return got;
}

test("신호는 알림 표에 들어가지 않는다", async () => {
  for (const [body, kind] of [[`key=${KEY}\nping=1\n---\n`, "1"], [`key=${KEY}\nping=read\n---`, "read"], [{ key: KEY, ping: 1 }, "1"],
    [`key=${KEY}\naccount=toss\nping=1\n---\n가짜님이 10,000원을 보냈어요`, "1"]]) {
    const r = await post(body); assert.equal(r.status, 200); assert.deepEqual(r.pings, [kind]); assert.equal(r.rows.length, 0);
  }
});

test("비밀 값이 틀리면 신호도 안 받고, 모르는 신호 값은 400 이다", async () => {
  const bad = await post("key=wrong\nping=1\n---"); assert.equal(bad.status, 401); assert.equal(bad.pings.length, 0);
  const odd = await post(`key=${KEY}\naccount=toss\nping=2\n---\n글`); assert.equal(odd.status, 400); assert.equal(odd.rows.length, 0);
  const err = await post(`key=${KEY}\nping=1\n---`, { onPing: async () => { throw new Error("x"); } }); assert.equal(err.status, 500);
});

test("보통 입금 알림은 종전 그대로 저장한다", async () => {
  const r = await post(`key=${KEY}\naccount=toss\n---\n가짜님이 10,000원을 보냈어요`);
  assert.equal(r.json.saved, true); assert.equal(r.rows.length, 1); assert.equal(r.pings.length, 0);
});

test("서버 연결 — 신호 받기 · 매 틱 · 상태 칸 이름", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(src, /onPing: \(kind\) => bankPhone\.onPing\(kind\)/);
  assert.match(src, /if \(botClient\) await bankPhone\.tick\(\)/);
  assert.equal(new Set([PING_KEY, READ_KEY, WATCH_KEY]).size, 3);
});
