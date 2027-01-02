"use strict";
// node --test scripts/bank-alert-filter.test.cjs — 통장 알림 게시 거르기 · 하루 한 줄(lib/bank-alert-filter.cjs · 주문함 12/24). 픽스처는 전부 가짜 값이다.
const test = require("node:test");
const assert = require("node:assert/strict");
const f = require("../lib/bank-alert-filter.cjs");
const b = require("../bank-alerts.cjs");
const c = require("../bank-channel.cjs");

const NOW = Date.parse("2026-12-24T12:00:00+09:00");
const rowOf = (text) => b.rowOf("toss", text, b.parseAlert(text, NOW), {});
const kindOf = (text) => f.classifyBankAlertForDiscord(rowOf(text));
const quiet = { log() {}, warn() {}, error() {} };

test("입금 · 출금 · 이체로 읽힌 것은 금액이 있거나 「입금」·「출금」 낱말이 있으면 항상 게시 — 투자 낱말이 섞여도", () => {
  for (const direction of ["in", "out", "transfer"]) {
    assert.equal(f.classifyBankAlertForDiscord({ direction, amount: 10000, raw_masked: "환전 모으기 (광고) 인기글" }), "post");
    assert.equal(f.classifyBankAlertForDiscord({ direction, amount: null, raw_masked: "달러 이자 입금" }), "post");
    assert.equal(f.classifyBankAlertForDiscord({ direction, amount: null, raw_masked: "계좌 출금 알림" }), "post");
    assert.equal(f.classifyBankAlertForDiscord({ direction, amount: null, raw_masked: null }), "unclassified");
  }
  assert.equal(kindOf("140,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장"), "post");
  assert.equal(kindOf("140,000원 입금\n모으기 → 내 토스뱅크 개인사업자 통장"), "post");
  assert.equal(kindOf("홍길동님이 45,000원을 보냈어요"), "post");
  assert.equal(kindOf("30,000원 출금\n내 토스뱅크 개인사업자 통장 → 홍길동"), "post");
  assert.equal(kindOf("토스뱅크 체크카드 결제 12,000원"), "post");
  assert.equal(kindOf("토스뱅크\n홍길동님에게 30,000원을 보냈어요"), "post");
});

test("항목 1214 — 금액도 입금·출금 말도 없는 토스 소식 글은 바로 올리지 않고 건수만 세기(unclassified)", async () => {
  const news = [
    "토스\n친구 초대 혜택을 받았어요",
    "토스증권\n내가 쓴 글이 공감을 받았어요",
    "토스\n홍길동님이 응원 메시지를 보냈어요",
    "토스\n홍길동님에게 선물을 보내 보세요",
    "토스페이\n간편 결제 혜택이 도착했어요",
    "토스뱅크\n입출금 알림 설정이 바뀌었어요",
    "토스뱅크\n새 소식이 있어요",
  ];
  for (const t of news) {
    const p = b.parseAlert(t, NOW);
    assert.deepEqual([p.direction, p.amount, p.counterparty, p.status], [null, null, null, "unparsed"], t);
    assert.equal(kindOf(t), "unclassified", t);
  }
  // 이미 direction 이 붙어 들어온 줄이어도 금액도 입금·출금 말도 없으면 울리지 않는다
  for (const direction of ["in", "out", "transfer"]) {
    assert.equal(f.classifyBankAlertForDiscord({ account_key: "toss", direction, amount: null, raw_masked: "토스\n선물을 받았어요" }), "unclassified");
    assert.equal(f.classifyBankAlertForDiscord({ account_key: "toss", direction, amount: 0, raw_masked: "토스페이\n결제 이벤트 안내" }), "unclassified");
    assert.equal(f.classifyBankAlertForDiscord({ account_key: "toss", direction, amount: null, raw_masked: "토스\n입출금 알림 설정" }), "unclassified");
  }
  // 실제 채널 연동: 바로 울리지 않고(sent=0) 21시 하루 한 줄에만 건수로 묶인다
  const sent = [], state = { "bank_alerts:channel_result": { channelId: "1" } };
  const get = async (k) => state[k] || null, set = async (k, v) => { state[k] = v; };
  let now = Date.parse("2026-12-31T13:18:00+09:00");
  const m = c.mountBankChannel({ log: quiet, env: {}, opsGet: get, opsSet: set, stateGet: get, stateSet: set, now: () => now });
  m.attach({ channels: { fetch: async () => ({ send: async (x) => { sent.push(x); } }) }, isReady: () => false, once() {} }, {});
  for (const t of news.slice(0, 3)) assert.equal(await m.onSaved(rowOf(t)), false);
  assert.equal(sent.length, 0, "토스 소식 글은 바로 올리지 않는다");
  assert.equal(state[f.UNCLASSIFIED_KEY].pending, 3);
  now = Date.parse("2026-12-31T21:05:00+09:00");
  await m.digest();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, "분류 못 한 알림 3건");
});

test("투자 · 홍보 알림은 게시 안 함 — 12/23 저녁 7건의 모양 + 판매 성공 · 광고", () => {
  const noise = [
    "모으기 준비 완료\n오늘 모으기에 부족한 100,000원을 미리 채웠어요.",
    "100,000원 채우기\n내 기업은행 | 홍길동",
    "지금 SCHD 인기글\n\"개인 투자자 1000명 리포트\"",
    "$10.00 환전 완료\n주식 구매를 위해 14,000원을 달러로 환전했어요.",
    "$20.00 환전 완료\n주식 구매를 위해 28,000원을 달러로 환전했어요.",
    "알파벳 A 구매 성공\n14,000원($10.00) 구매했어요.",
    "SCHD 구매 성공\n14,000원($10.00) 구매했어요.",
    "테슬라 1주 판매 성공\n주당 500,000원 ($350.00)에 판매했어요.",
    "백달러 도전(토스뱅크)\n(광고) 환율 90% 우대받고 달러 모을 수 있어요.",
  ];
  for (const t of noise) assert.equal(kindOf(t), "suppress_noise", t.split("\n")[0]);
});

test("안전망 — 방향을 못 읽어도 「입금」 글자 · 「→ 내 토스뱅크」 모양이면 게시(투자 낱말보다 먼저)", () => {
  const u = (raw_masked) => f.classifyBankAlertForDiscord({ direction: null, raw_masked });
  assert.equal(u("입금 취소 10,000원"), "post");
  assert.equal(u("환전 뒤 입금 안내"), "post");
  for (const a of ["→", "->", "=>", "→ ", "-> "]) assert.equal(u(`홍길동 ${a}내 토스뱅크 통장`), "post", a);
  assert.equal(u("내 토스뱅크 통장 안내"), "unclassified");
});

test("나머지는 분류 못 함 — 조용히 버리지 않는다 · 빈 값도 터지지 않는다", () => {
  for (const t of ["약관 개정\n약관이 변경돼요.", "자동이체 실패\n잔액이 부족하여 자동이체하지 못했어요", "100,000원 이체 예정\n내일 자동이체가 있어요."]) assert.equal(kindOf(t), "unclassified", t);
  assert.equal(f.classifyBankAlertForDiscord(null), "unclassified");
  assert.equal(f.classifyBankAlertForDiscord({}), "unclassified");
});

// ── 하루 한 줄 ──
function digestHarness(at) {
  const h = { state: {}, sent: [], now: Date.parse(at), postOk: true, getFail: false, setFail: false };
  h.make = () => f.createUnclassifiedDigest({
    get: async (k) => { if (h.getFail) throw new Error("db"); await null; return h.state[k] || null; },
    set: async (k, v) => { if (h.setFail) throw new Error("db"); await null; h.state[k] = v; },
    post: async (t) => { if (h.postOk) h.sent.push(t); return h.postOk; }, now: () => h.now, log: quiet });
  h.d = h.make();
  h.pending = () => (h.state[f.UNCLASSIFIED_KEY] || {}).pending || 0;
  return h;
}

test("하루 한 줄 — 21시 전 침묵 · 21시 뒤 한 번 · 같은 날 다시 안 감 · 늦게 온 것은 다음 날 · 0건 침묵", async () => {
  const h = digestHarness("2026-12-24T10:00:00+09:00");
  await Promise.all([h.d.add(), h.d.add(), h.d.add()]);
  assert.equal(h.pending(), 3, "동시에 와도 건수가 안 준다");
  assert.equal((await h.d.digest()).status, "early");
  h.now = Date.parse("2026-12-24T21:05:00+09:00");
  h.d = h.make();                                    // 재배포 뒤에도 건수는 ops_state 에 있다
  await Promise.all([h.d.digest(), h.d.digest()]);
  assert.deepEqual(h.sent, ["분류 못 한 알림 3건"]);
  await h.d.add();
  h.now = Date.parse("2026-12-24T23:50:00+09:00");
  assert.equal((await h.d.digest()).status, "done_today");
  h.now = Date.parse("2026-12-25T21:00:00+09:00");
  assert.equal((await h.d.digest()).status, "posted");
  h.now = Date.parse("2026-12-26T21:00:00+09:00");
  assert.equal((await h.d.digest()).status, "none");
  assert.deepEqual(h.sent, ["분류 못 한 알림 3건", "분류 못 한 알림 1건"]);
});

test("하루 한 줄 — 못 올리면 건수를 되돌려 다음 틱에 · DB 가 잠깐 안 되면 건수를 지우지 않고 다음에 합친다", async () => {
  const h = digestHarness("2026-12-24T21:00:00+09:00");
  h.getFail = true; await h.d.add();
  await assert.rejects(h.d.digest());
  assert.equal(h.sent.length, 0);
  h.getFail = false; await h.d.add();
  assert.equal(h.pending(), 2);
  h.setFail = true; await assert.rejects(h.d.digest());
  assert.equal(h.sent.length, 0, "오늘 몫을 못 적으면 보내지 않는다");
  h.setFail = false; h.postOk = false;
  assert.equal((await h.d.digest()).status, "post_failed");
  assert.equal(h.pending(), 2);
  h.postOk = true;
  await h.d.digest();
  assert.deepEqual(h.sent, ["분류 못 한 알림 2건"]);
});

// ── 채널까지 ──
test("채널 — 입금은 게시 · 투자는 침묵 · 분류 못 함은 세기만 · 멘션 없음 · 하루 한 줄에 알림 글 없음", async () => {
  const sent = [], state = { "bank_alerts:channel_result": { channelId: "1" } };
  const get = async (k) => state[k] || null, set = async (k, v) => { state[k] = v; };
  let now = Date.parse("2026-12-24T12:00:00+09:00");
  const m = c.mountBankChannel({ log: quiet, env: {}, opsGet: get, opsSet: set, stateGet: get, stateSet: set, now: () => now });
  m.attach({ channels: { fetch: async () => ({ send: async (x) => { sent.push(x); } }) }, isReady: () => false, once() {} }, {});
  assert.equal(await m.onSaved(rowOf("45,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장")), true);
  assert.equal(await m.onSaved(rowOf("SCHD 구매 성공\n14,000원($10.00) 구매했어요.")), false);
  assert.equal(await m.onSaved(rowOf("홍길동님 지원금 소식\n자세히 보기")), false);
  assert.equal(await m.onSaved({ account_key: "toss", direction: "in", amount: null, parse_status: "partial", raw_masked: "달러 이자 입금" }), true);
  assert.equal(sent.length, 2);
  assert.match(sent[0].content, /^\[사업\] 입금 45,000원 · 홍길동/);
  assert.match(sent[1].content, /^\[사업\] 입금 · 금액 못 읽음/);
  now = Date.parse("2026-12-24T21:00:00+09:00");
  await m.digest();
  assert.equal(sent[2].content, "분류 못 한 알림 1건");
  assert.deepEqual(state[f.UNCLASSIFIED_KEY], { pending: 0, lastDay: "2026-12-24" });
  for (const x of sent) assert.deepEqual(x.allowedMentions, { parse: [] });
});

test("받기 — 거르기는 저장을 막지 않는다: 투자 · 분류 못 함 · 입금 셋 다 bank_alerts 에 들어간다", async () => {
  const SECRET = "x".repeat(16) + "-test-secret-0001", saved = [], posted = [];
  const h = b.createBankAlerts({ secret: () => SECRET, log: quiet, env: {}, insert: async (r) => { saved.push(r); return [r]; },
    onSaved: (r) => { if (f.classifyBankAlertForDiscord(r) === "post") posted.push(r); } });
  for (const t of ["SCHD 구매 성공\n14,000원 구매했어요.", "약관 개정", "10,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장"]) {
    await h.handle({ headers: {}, body: `key=${SECRET}\naccount=toss\n---\n${t}` }, { status() { return this; }, json() { return this; } });
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(saved.length, 3);
  assert.equal(posted.length, 1);
});
