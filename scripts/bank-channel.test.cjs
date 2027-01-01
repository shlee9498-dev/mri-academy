"use strict";
// node --test scripts/bank-channel.test.cjs — 통장 알림 채널 한 줄(bank-channel.cjs · 주문함 11/27). 픽스처는 전부 가짜 값이다.
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../bank-channel.cjs");
const b = require("../bank-alerts.cjs");

test("앞머리 — toss [사업] · ibk [개인] · sabi [방지턱] · 시험 표시", () => {
  const base = { direction: "in", amount: 45000, parse_status: "ok", occurred_at: "2026-11-27T04:43:00Z" };
  assert.match(c.lineOf({ ...base, account_key: "toss" }), /^\[사업\] 입금 45,000원 · 11\/27 13:43$/);
  assert.match(c.lineOf({ ...base, account_key: "ibk" }), /^\[개인\] /);
  assert.match(c.lineOf({ ...base, account_key: "sabi" }), /^\[방지턱\] /);
  assert.match(c.lineOf({ ...base, account_key: "toss" }, { test: true }), /^\[시험\] \[사업\] /);
});

test("이동 · 잔액 · 출금 줄엔 상대 이름 없음", () => {
  const l = c.lineOf({ account_key: "sabi", direction: "out", amount: 50000, balance: 1000, counterparty: "홍길동", parse_status: "ok", occurred_at: "2026-11-27T05:00:00Z" }, { moved: true });
  assert.equal(l, "[방지턱] 출금 50,000원 · 11/27 14:00 · 잔액 1,000원 · 이동");
});

test("가리기 — 10자리 넘는 숫자는 통째로 [계좌] · 금액은 그대로 · 못 읽은 알림은 가린 원문", () => {
  assert.equal(c.maskLong("계좌 1234567890123 끝"), "계좌 [계좌] 끝");
  assert.equal(c.maskLong("100-2003-004005"), "[계좌]");
  assert.equal(c.maskLong("10,000원 123456789"), "10,000원 123456789");
  const l = c.lineOf({ account_key: "ibk", parse_status: "partial", raw_masked: "알림 98765432109876" });
  assert.match(l, /\n> 알림 \[계좌\]$/);
  assert.ok(!/9876/.test(l), "끝 4자리도 남기지 않는다(Item 687)");
  assert.doesNotMatch(l, /98765432109876/);
});

test("시험 글 — 받기 쪽 가리기를 지나면 계좌 숫자가 남지 않는다", () => {
  const row = b.rowOf("toss", c.TEST_TEXT, b.parseAlert(c.TEST_TEXT, Date.now()), {});
  const l = c.lineOf(row, { test: true });
  assert.doesNotMatch(l, /1234567890123|004005/);
  assert.doesNotMatch(row.raw_masked, /1234567890123|004005/);
});

test("받기 → 채널 — 새 줄 onSaved 한 번 · 중복은 안 부름 · test=1 + 글이면 onTest(저장 안 함) · ibk 받음", async () => {
  const SECRET = "x".repeat(16) + "-test-secret-0001";
  const seen = [], tests = [], saved = [];
  let dup = false;
  const h = b.createBankAlerts({ secret: () => SECRET, log: { log() {}, warn() {}, error() {} },
    insert: async (row) => { if (dup) { const e = new Error("23505"); e.status = 409; throw e; } saved.push(row); return [row]; },
    onSaved: (row) => { seen.push(row.account_key); }, onTest: (row) => { tests.push(row.account_key); } });
  const call = async (body) => { let out; const res = { status(s) { this.s = s; return this; }, json(j) { out = { s: this.s || 200, j }; return this; } }; await h.handle({ headers: {}, body }, res); await new Promise((r) => setImmediate(r)); return out; };
  const body = (acc, extra = "") => `key=${SECRET}\naccount=${acc}\n${extra}---\n홍길동님 10,000원 입금`;
  assert.equal((await call(body("ibk"))).j.saved, true);
  assert.deepEqual(seen, ["ibk"]);
  dup = true;
  assert.equal((await call(body("ibk"))).j.duplicate, true);
  assert.deepEqual(seen, ["ibk"]);
  assert.equal((await call(body("toss", "test=1\n"))).j.test, true);
  assert.deepEqual(tests, ["toss"]);
  assert.equal(saved.length, 1);
});

test("키 불일치 — 묶음 줄 · 건수만 · 0건이면 빈 줄", () => {
  assert.equal(c.badKeyLine({}), "");
  assert.equal(c.badKeyLine({ "bank-alert": 0 }), "");
  const l = c.badKeyLine({ "bank-alert": 3, "inbound-alert": 1 });
  assert.match(l, /^⚠ 키 불일치 · 최근 10분 통장 알림 3건 · 숨고 알림 1건/);
});

test("키 불일치 — 첫 건은 바로 한 줄 · 10분 안 추가분은 묶어 두고 강제 비우기 때 한 줄 · 받기 쪽은 401 그대로", async () => {
  const sent = [];
  const ch = { send: async (m) => { sent.push(m.content); } };
  const m = c.mountBankChannel({ log: { log() {}, error() {} }, env: {}, opsGet: async () => ({ channelId: "1" }), opsSet: async () => {} });
  m.attach({ channels: { fetch: async () => ch }, isReady: () => false, once() {} }, {});
  m.onBadKey("bank-alert");
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  m.onBadKey("bank-alert"); m.onBadKey("inbound-alert");
  await new Promise((r) => setImmediate(r));
  assert.equal(sent.length, 1);
  await m.flushBadKey(true);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /통장 알림 1건 · 숨고 알림 1건/);
  const SECRET = "x".repeat(16) + "-test-secret-0001"; const kinds = [];
  const h = b.createBankAlerts({ secret: () => SECRET, log: { log() {}, warn() {}, error() {} }, insert: async () => [], onBadKey: (k) => kinds.push(k) });
  let st; await h.handle({ headers: {}, body: `key=wrong-key-000000000000000\naccount=toss\n---\n글` }, { status(s) { st = s; return this; }, json() { return this; } });
  assert.equal(st, 401); assert.deepEqual(kinds, ["bank-alert"]);
});

test("1분 안에 또 온 똑같은 입금 알림(계약 §9.45.8) — 채널에 한 줄 · 10분 안 추가분은 묶고, 못 올리면 다음에 다시", async () => {
  const sent = []; let up = false;
  const ch = { send: async (m) => { if (!up) throw new Error("x"); sent.push(m.content); } };
  const m = c.mountBankChannel({ log: { log() {}, error() {} }, env: {}, opsGet: async () => ({ channelId: "1" }), opsSet: async () => {} });
  m.attach({ channels: { fetch: async () => ch }, isReady: () => false, once() {} }, {});
  const row = { account_key: "toss", direction: "in", amount: 55000, counterparty: "가짜이름" };
  const wait = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  m.onDropped(row); await wait();
  assert.equal(sent.length, 0, "못 올림");
  up = true; m.onDropped(row); m.onDropped({ ...row, amount: 10000, counterparty: null }); await wait();
  assert.equal(sent.length, 0, "10분 안에는 다시 두드리지 않는다");
  await m.flushDropped(true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^↩ 1분 안에 똑같은 입금 알림이 또 와서 저장하지 않았어요\n\[사업\] 55,000원 · 가짜이름 · \d+\/\d+ \d\d:\d\d · 2번\n\[사업\] 10,000원 · \d+\/\d+ \d\d:\d\d · 1번\n→ 통장에 두 번 찍혀 있으면 한 번은 직접 넣어 주세요$/);
  assert.equal(await m.flushDropped(true), false, "남은 것이 없으면 올리지 않는다");
  assert.equal(c.droppedLine([]), "");
});

test("금액 없는 안내 알림 — 채널에 안 올린다 · 시험 줄은 올린다", async () => {
  const sent = [];
  const ch = { send: async (m) => { sent.push(m.content); } };
  const m = c.mountBankChannel({ log: { log() {}, error() {} }, env: {}, opsGet: async () => ({ channelId: "1" }), opsSet: async () => {} });
  m.attach({ channels: { fetch: async () => ch }, isReady: () => false, once() {} }, {});
  assert.equal(await m.onSaved({ account_key: "toss", parse_status: "unparsed", amount: null, raw_masked: "안내" }), false);
  assert.equal(sent.length, 0);
  assert.equal(await m.onSaved({ account_key: "toss", parse_status: "unparsed", amount: null, raw_masked: "안내" }, { test: true }), true);
  assert.equal(await m.onSaved({ account_key: "toss", parse_status: "ok", direction: "in", amount: 1000, occurred_at: "2026-11-27T08:00:00Z" }), true);
  assert.equal(sent.length, 2);
});
