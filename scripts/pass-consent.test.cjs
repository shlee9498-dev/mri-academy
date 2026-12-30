// node --test scripts/pass-consent.test.cjs — 시간권 결제 전 동의(pass-consent.cjs). 가짜 DB 위에서 본다 · 값은 모두 가짜다
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { mountPassConsent } = require("../pass-consent.cjs");

const TEXT = { build: (h, off) => ({ 8: { won: off ? 150000 : 99000 }, 24: { won: 290000 } }[h] ? { version: "v1", won: h === 24 ? 290000 : off ? 150000 : 99000, text: `글 ${h} ${off}` } : null) };
async function run(o, fn) {
  const rows = [], guard = o.guardians || [], logs = [];
  let t = Date.parse("2027-01-09T16:30:00Z");
  const app = express(); app.use(express.json());
  mountPassConsent(app, { now: () => t, hourPass: { SALE_OPEN: o.sale ?? true }, loadText: o.loadText || (() => TEXT),
    sbSelect: async (table, q) => { assert.equal(table, "guardian_consents"); assert.match(q, /withdrawn_at=is\.null/); return guard; },
    sbInsert: async (table, row) => { if (o.fail) throw o.fail; assert.equal(table, "pass_agreements"); rows.push(row); return { id: "11111111-2222-3333-4444-555555555555", ...row }; } });
  const server = app.listen(0); await new Promise((r) => server.once("listening", r));
  const err = console.error; console.error = (...a) => logs.push(a.join(" "));
  const send = async (b, ip = "1.1.1.1") => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/hour-pass/agree`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  try { await fn({ send, rows, logs, tick: (ms) => { t += ms; } }); } finally { console.error = err; server.close(); }
}
const good = { name: "가나다", discord: "@Some_One", hours: 8, offAir: false, won: 99000, version: "v1", adult: true };

test("동의 — 때와 글 전문은 서버가 적는다 · 화면이 보낸 글은 안 본다", () => run({}, async ({ send, rows }) => {
  assert.deepEqual(await send({ ...good, text: "손님이 바꾼 글", agreedAt: "2020-01-01" }), [200, { ok: true, id: "11111111-2222-3333-4444-555555555555", agreedAt: "2027-01-09T16:30:00.000Z" }]);
  assert.deepEqual(rows, [{ agreed_at: "2027-01-09T16:30:00.000Z", name: "가나다", discord: "Some_One", hours: 8, off_air: false, won: 99000, version: "v1", terms_text: "글 8 false",
    adult: true, guardian_consent_id: null, retention_until: "2032-01-10" }]);
}));
test("판매 스위치가 꺼져 있으면 아무것도 안 적는다", () => run({ sale: false }, async ({ send, rows }) => {
  assert.deepEqual(await send(good), [409, { error: "not_on_sale" }]); assert.equal(rows.length, 0);
}));
test("금액이나 글의 판이 다르면 안 받는다 · 안 나가는 값도 따로 본다", () => run({}, async ({ send, rows }) => {
  for (const b of [{ won: 1000 }, { version: "v0" }, { offAir: true }, { hours: 24 }]) assert.deepEqual(await send({ ...good, ...b }), [409, { error: "version_mismatch" }], JSON.stringify(b));
  assert.equal(rows.length, 0);
  assert.equal((await send({ ...good, offAir: true, won: 150000 }))[0], 200); assert.equal(rows[0].won, 150000);
}));
test("빈 값과 틀린 값은 어느 칸인지 알려 준다", () => run({}, async ({ send, rows }) => {
  let n = 0;
  for (const [field, v] of [["name", " "], ["name", "가".repeat(41)], ["discord", "@"], ["discord", 5], ["hours", "8"], ["hours", 9], ["offAir", undefined], ["won", "99000"], ["version", ""], ["adult", "yes"]])
    assert.deepEqual(await send({ ...good, [field]: v }, `2.2.2.${n++}`), [400, { error: "invalid", field }], `${field} ${v}`);
  assert.equal(rows.length, 0);
}));
test("만 19세 미만 — 같은 아이디로 낸 보호자 동의서가 있어야 한다", () => run({ guardians: [{ id: 9, student_discord: "someXone" }, { id: 7, student_discord: " some_one " }] }, async ({ send, rows }) => {
  assert.deepEqual(await send({ ...good, discord: "other", adult: false }), [409, { error: "guardian_required" }]);
  assert.equal((await send({ ...good, adult: false }))[0], 200); assert.equal(rows[0].guardian_consent_id, 7); assert.equal(rows[0].adult, false);
}));
test("1분에 열 번까지 · 1분이 지나면 다시 된다", () => run({}, async ({ send, tick }) => {
  for (let i = 0; i < 10; i++) assert.equal((await send(good))[0], 200);
  assert.equal((await send(good))[0], 429); assert.equal((await send(good, "3.3.3.3"))[0], 200);
  tick(61_000); assert.equal((await send(good))[0], 200);
}));
test("DB 가 안 되거나 글 파일이 없으면 503 · 로그에 이름과 아이디가 없다", async () => {
  const fail = Object.assign(new Error("supabase_insert_400 · Failing row contains (가나다, Some_One)"), { status: 400, body: '{"code":"23514","details":"Failing row contains (가나다, Some_One)"}' });
  await run({ fail }, async ({ send, logs }) => {
    assert.deepEqual(await send(good), [503, { error: "unavailable" }]);
    assert.match(logs.join("\n"), /400 23514/); assert.doesNotMatch(logs.join("\n"), /가나다|Some_One/i);
  });
  await run({ loadText: () => { throw new Error("Cannot find module"); } }, async ({ send }) => assert.deepEqual(await send(good), [503, { error: "unavailable" }]));
});
