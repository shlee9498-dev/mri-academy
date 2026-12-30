"use strict";
// node --test scripts/bank-alerts.test.cjs — 통장 입출금 알림 받기(docs/bank-alerts.md · §69)
//   픽스처는 전부 가짜다(이름 「홍길동」 · 계좌 모양 숫자 · 금액). 실제 알림 글 · 계좌 번호 · 이름을 넣지 않는다.
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const b = require("../bank-alerts.cjs");

const KST = (s) => Date.parse(`${s}+09:00`);
const RECV = KST("2026-10-07T21:16:00");
const SECRET = "x".repeat(16) + "-test-secret-0001";          // 24자 이상(가짜)

// 은행 알림 모양 셋(가짜 값) — 문자형(여러 줄) · 푸시형(한 줄) · 제목 + 내용
const SMS_IN = "[KB]10/07 21:15\n778899**012\n홍길동\n전자금융입금\n10,000\n잔액1,234,567";
const SMS_OUT = "[KB]10/07 21:20\n778899**012\n홍길동\nFBS출금\n50,000\n잔액1,184,567";
const PUSH_IN = "홍길동님 10,000원 입금 (잔액 1,234,567원)";
const TITLED_OUT = "입출금 알림\n10/07 21:30 출금 30,000원 잔액 1,204,567원";

test("글 정리 · 중복 키 — 공백 · 빈 줄 차이는 같은 키 · 통장 이름표가 다르면 다른 키 · sha256 hex", () => {
  assert.equal(b.normText("  a \t b\r\n\r\n​c  "), "a b\nc");
  const k1 = b.dedupeKey("sabi", SMS_IN);
  assert.match(k1, /^[0-9a-f]{64}$/);
  assert.equal(b.dedupeKey("sabi", SMS_IN.replace(/\n/g, "\n\n  ")), k1);
  assert.notEqual(b.dedupeKey("deposit", SMS_IN), k1);
  assert.notEqual(b.dedupeKey("sabi", SMS_OUT), k1);
});

test("비밀 값 대조 — 같으면 통과 · 다르거나 비면 거절", () => {
  assert.equal(b.keyOk(SECRET, SECRET), true);
  assert.equal(b.keyOk(SECRET + "1", SECRET), false);
  assert.equal(b.keyOk("", SECRET), false);
  assert.equal(b.keyOk(SECRET, ""), false);
});

test("본문 두 모양 — 줄 모양(따옴표 · 줄바꿈이 있어도 됨) · JSON · 구분 줄(---)이 없으면 거절 · 시험 표시", () => {
  const plain = `key=${SECRET}\naccount: sabi\napp=com.example.bank\n---\n입금 "알림"\n${SMS_IN}`;
  const r = b.readBody(plain);
  assert.equal(r.key, SECRET);
  assert.equal(r.account, "sabi");
  assert.equal(r.app, "com.example.bank");
  assert.equal(r.content, `입금 "알림"\n${SMS_IN}`);
  assert.equal(r.test, false);
  assert.equal(b.readBody(`key=${SECRET}\naccount=sabi\ntest=1\n---\n`).test, true);
  assert.equal(b.readBody("key=x\naccount=sabi\n입금 10,000"), null);
  assert.equal(b.readBody(""), null);
  const j = b.readBody({ key: SECRET, account: " sabi ", title: "입금", text: "10,000원", test: true });
  assert.deepEqual([j.account, j.content, j.test], ["sabi", "입금\n10,000원", true]);
  assert.equal(b.readBody([1, 2]), null);
});

test("알림 시각 — MM/DD HH:mm(KST) · 연도 넣기 · 12월 → 1월 넘어감 · 연도가 있는 모양 · 엉터리는 null", () => {
  assert.equal(b.timeOf("[KB]10/07 21:15", RECV), "2026-10-07T12:15:00.000Z");
  assert.equal(b.timeOf("12/31 23:50 입금", KST("2027-01-01T00:05:00")), "2026-12-31T14:50:00.000Z");
  assert.equal(b.timeOf("2026.10.07 21:15:03 입금", RECV), "2026-10-07T12:15:00.000Z");
  assert.equal(b.timeOf("13/40 25:61", RECV), null);
  assert.equal(b.timeOf("입금 10,000원", RECV), null);
});

test("문자형 입금 — 입금 · 금액 · 잔액 · 시각 · 입금자 · 계좌 모양은 금액으로 안 읽는다", () => {
  const p = b.parseAlert(SMS_IN, RECV);
  assert.deepEqual(p, { direction: "in", amount: 10000, balance: 1234567, occurredAt: "2026-10-07T12:15:00.000Z", counterparty: "홍길동", status: "ok" });
});

test("문자형 출금 — 출금 · 금액 · 잔액 · 출금에는 이름을 남기지 않는다", () => {
  const p = b.parseAlert(SMS_OUT, RECV);
  assert.equal(p.direction, "out");
  assert.equal(p.amount, 50000);
  assert.equal(p.balance, 1184567);
  assert.equal(p.counterparty, null);
  assert.equal(p.status, "ok");
});

test("푸시형 한 줄 — 「○○님 n원 입금 (잔액 …)」 · 제목에 「입출금」이 있어도 출금으로 읽지 않는다", () => {
  const p = b.parseAlert(PUSH_IN, RECV);
  assert.deepEqual([p.direction, p.amount, p.balance, p.counterparty, p.status], ["in", 10000, 1234567, "홍길동", "ok"]);
  const q = b.parseAlert(TITLED_OUT, RECV);
  assert.deepEqual([q.direction, q.amount, q.balance, q.occurredAt, q.status], ["out", 30000, 1204567, "2026-10-07T12:30:00.000Z", "ok"]);
  const r = b.parseAlert("입출금 알림\n입금 20,000원\n잔액 1,254,567원", RECV);
  assert.deepEqual([r.direction, r.amount], ["in", 20000]);
});

test("입금 · 출금이 함께 나오면 금액 줄로 · 부호만 있으면 부호로 · 취소 알림은 방향을 단정하지 않는다", () => {
  const both = b.parseAlert("출금계좌 확인\n입금\n15,000원", RECV);
  assert.deepEqual([both.direction, both.amount], ["in", 15000]);
  const sign = b.parseAlert("KB 거래\n-7,000원", RECV);
  assert.deepEqual([sign.direction, sign.amount, sign.status], ["out", 7000, "ok"]);
  const cancel = b.parseAlert("입금취소 10,000원 잔액 1,224,567원", RECV);
  assert.deepEqual([cancel.direction, cancel.amount, cancel.status, cancel.counterparty], [null, 10000, "partial", null]);
});

test("다 못 읽은 알림 — 금액도 방향도 없으면 unparsed · 계좌 모양(별표 · 하이픈 묶음 · 8자리 넘는 숫자)은 금액이 아니다", () => {
  assert.equal(b.parseAlert("KB스타뱅킹 보안 알림", RECV).status, "unparsed");
  const acc = b.parseAlert("입금\n123-456-789012\n98765432101\n123456**789", RECV);
  assert.deepEqual([acc.direction, acc.amount, acc.status], ["in", null, "partial"]);
  assert.equal(b.parseAlert("", RECV).status, "unparsed");
  const mixed = b.parseAlert("입금\n123-***-456\n5,000원", RECV);                  // 별표 · 하이픈 섞인 계좌 모양은 통째로 지운다
  assert.deepEqual([mixed.direction, mixed.amount], ["in", 5000]);
  assert.equal(b.parseAlert("입금\n1234-5678", RECV).amount, null);
  assert.equal(b.parseAlert("입금 10,000원 잔액 99999999999999999999", RECV).balance, null);   // 표 칸 범위 밖 잔액은 버린다
});

test("글자 모양 — 숫자 → 9 · 낱말표 밖 한글(이름) → 가 · 로마자 → a · 원래 숫자 · 이름이 남지 않는다", () => {
  const s = b.shapeOf(SMS_IN);
  assert.equal(s, "[KB]99/99 99:99\n999999**999\n가가가\n전자금융입금\n99,999\n잔액9,999,999");
  assert.ok(!/[0-8]/.test(s) && !s.includes("홍길동"));
  assert.equal(b.shapeOf("홍길동님 김원희 Kim"), "가가가가 가가가 aaa");     // 이름 속 「원」 · 「님」도 남지 않는다
  assert.ok(b.shapeOf("가".repeat(400)).length <= 300);
});

test("표 한 줄 — 원문 · 계좌 숫자 없음 · 이름은 입금 줄만 · 모양은 다 못 읽은 줄만 · 앱 보낸 시각(초 · ms · ISO)", () => {
  const ok = b.rowOf("sabi", SMS_IN, b.parseAlert(SMS_IN, RECV), { app: "com.example.bank", posted: 1791382500 });
  assert.equal(ok.shape, null);
  assert.equal(ok.counterparty, "홍길동");
  assert.equal(ok.posted_at, new Date(1791382500 * 1000).toISOString());
  const noKey = JSON.stringify({ ...ok, dedupe_key: null, raw_masked: null });
  assert.ok(!noKey.includes("778899") && !noKey.includes("**012"), "계좌 모양 숫자가 줄에 없다");
  const out = b.rowOf("sabi", SMS_OUT, b.parseAlert(SMS_OUT, RECV), {});
  assert.equal(out.counterparty, null);
  const part = b.rowOf("sabi", "입금취소 10,000원", b.parseAlert("입금취소 10,000원", RECV), { posted: "nope" });
  assert.equal(part.parse_status, "partial");
  assert.equal(part.shape, "입금취소 99,999원");
  assert.equal(part.posted_at, null);
  assert.deepEqual(Object.keys(ok).sort(), ["account_key", "amount", "balance", "counterparty", "dedupe_key", "direction",
    "occurred_at", "parse_status", "posted_at", "raw_masked", "shape", "source_app"]);
  assert.ok(!ok.raw_masked.includes("778899") && ok.raw_masked.includes("[계좌]"), "원문은 계좌를 가린 뒤 저장");
});

// ── HTTP — 가짜 저장 · 가짜 응답 ──
function harness({ secret = SECRET, insert } = {}) {
  const rows = [];
  const logs = [];
  const log = { log: (...a) => logs.push(a.join(" ")), warn: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) };
  const api = b.createBankAlerts({ secret: () => secret, now: () => RECV, log, insert: insert || (async (r) => { rows.push(r); return r; }) });
  const call = async (body, headers = {}) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
    await api.handle({ body, headers }, res);
    return res;
  };
  return { api, rows, logs, call };
}
const plain = (content, extra = "") => `key=${SECRET}\naccount=sabi\n${extra}---\n${content}`;

test("받기 — 저장 · 같은 알림 두 번이면 한 줄(두 번째는 duplicate) · 로그에 금액 · 이름 없음", async () => {
  const seen = new Set();
  const h = harness({ insert: async (r) => { if (seen.has(r.dedupe_key)) { const e = new Error("supabase_insert_409"); e.status = 409; e.body = '{"code":"23505"}'; throw e; } seen.add(r.dedupe_key); return r; } });
  const r1 = await h.call(plain(SMS_IN));
  assert.equal(r1.code, 200);
  assert.deepEqual(r1.body, { ok: true, saved: true, parse: "ok" });
  const r2 = await h.call(plain(SMS_IN.replace(/\n/g, "\n\n")));          // 앱이 한 번 더 보냄(빈 줄만 다름)
  assert.deepEqual(r2.body, { ok: true, saved: false, duplicate: true });
  assert.equal(seen.size, 1);
  for (const l of h.logs) assert.ok(!/10,?000|1,?234,?567|홍길동|778899/.test(l), `로그에 값 없음: ${l}`);
  assert.ok(h.logs.some((l) => l.includes("[bank-alert] saved account=sabi parse=ok dir=in")));
});

test("받기 — 비밀 값이 없거나 짧으면 503 · 틀리면 401(머리글 · 본문 둘 다) · 통장 이름표 모르면 400 · 본문 모양이 틀리면 400", async () => {
  assert.equal((await harness({ secret: "" }).call(plain(SMS_IN))).code, 503);
  assert.equal((await harness({ secret: "short-secret" }).call(plain(SMS_IN))).body.error.code, "not_configured");
  const h = harness();
  assert.equal((await h.call(plain(SMS_IN).replace(SECRET, "wrong-wrong-wrong-wrong-wrong"))).code, 401);
  const viaHeader = await h.call(`account=sabi\n---\n${SMS_IN}`, { "x-bank-alert-key": SECRET });
  assert.equal(viaHeader.code, 200);
  assert.equal((await h.call(`account=sabi\n---\n${SMS_OUT}`, { "x-bank-alert-key": "nope" })).code, 401);
  assert.equal((await h.call(plain(SMS_IN).replace("account=sabi", "account=other"))).body.error.code, "bad_account");
  assert.equal((await h.call(plain(SMS_IN).replace("account=sabi", "account=__proto__"))).body.error.code, "bad_account");
  assert.equal((await h.call("그냥 글")).body.error.code, "bad_body");
  assert.equal((await h.call(plain("   "))).body.error.code, "empty_text");
  assert.equal(h.rows.length, 1);
});

test("받기 — 시험 보내기(test=1)는 저장하지 않고 ok · JSON 본문도 받는다 · 표가 없으면 503 · 그 밖 실패는 500", async () => {
  const h = harness();
  const t = await h.call(plain("", "test=1\n"));
  assert.deepEqual(t.body, { ok: true, test: true });
  assert.equal(h.rows.length, 0);
  const j = await h.call({ key: SECRET, account: "sabi", title: "KB스타뱅킹", text: PUSH_IN, app: "com.example.bank" });
  assert.deepEqual(j.body, { ok: true, saved: true, parse: "ok" });
  assert.equal(h.rows[0].source_app, "com.example.bank");
  const missing = harness({ insert: async () => { const e = new Error("x"); e.status = 404; e.body = "PGRST205"; throw e; } });
  assert.equal((await missing.call(plain(SMS_IN))).body.error.code, "table_missing");
  const boom = harness({ insert: async () => { throw new Error("network"); } });
  const r = await boom.call(plain(SMS_IN));
  assert.equal(r.code, 500);
  assert.equal(r.body.error.code, "server_error");
});

test("길 붙이기 — POST /api/bank-alerts + 별칭 /hooks/bank-alert · 빈도 제한 → text/plain 읽기 → 처리 순서", () => {
  const routes = [];
  const app = { post: (path, ...fns) => routes.push({ path, n: fns.length, first: fns[0] }) };
  const limiter = () => {};
  const express = { text: (o) => { assert.deepEqual(o, { type: ["text/*"], limit: "8kb" }); return function textParser() {}; } };
  harness().api.mount(app, { express, limiter });
  assert.equal(routes.length, 2);
  assert.deepEqual(routes.map((r) => r.path), ["/api/bank-alerts", "/hooks/bank-alert"]);
  assert.equal(routes[1].first, limiter);
  assert.equal(routes[0].n, 3);
  assert.equal(routes[0].first, limiter);
});

// ════════ 계약 §9.45 — 토스뱅크 입금 → 열린 신청 짝 찾기 → 오너 DM (가짜 알림 10종 · 가짜 신청) ════════
const m = require("../bank-match.cjs");
const NOW = KST("2026-10-28T15:00:00");
const ago = (h) => new Date(NOW - h * 3600_000).toISOString();
// 가짜 알림 원문 10종(토스뱅크 푸시 모양 추정 + 문자형 · 이름은 전부 가짜)
const ALERTS = {
  tossIn:      "토스뱅크\n홍길동님이 45,000원을 보냈어요\n잔액 1,045,000원",
  tossInTitle: "입금 45,000원\n홍길동 → 내 토스뱅크 통장",
  tossOut:     "토스뱅크\n홍길동님에게 30,000원을 보냈어요",
  noName:      "토스뱅크 입금 20,000원",
  comma:       "토스뱅크\n김철수님이 1,250,000원을 보냈어요",
  guardian:    "토스뱅크\n이영희(민수)님이 20,000원을 보냈어요",
  withAcct:    "입금 45,000원\n홍길동\n100-1234-5678-90 토스뱅크",
  unparsed:    "토스뱅크\n새 소식이 있어요",
  cancel:      "토스뱅크\n입금취소 45,000원",
  outPay:      "토스뱅크 체크카드 결제 12,000원",
};

test("§9.45 가짜 알림 10종 — 입금 · 출금 · 이름 없음 · 큰 금액 콤마 · 보호자(자녀) 이름 · 계좌 가림 · 못 읽음 · 취소 · 카드 결제", () => {
  const p = (k) => b.parseAlert(ALERTS[k], NOW);
  assert.deepEqual([p("tossIn").direction, p("tossIn").amount, p("tossIn").counterparty, p("tossIn").balance, p("tossIn").status], ["in", 45000, "홍길동", 1045000, "ok"]);
  assert.deepEqual([p("tossInTitle").direction, p("tossInTitle").amount], ["in", 45000]);
  assert.deepEqual([p("tossOut").direction, p("tossOut").amount, p("tossOut").counterparty], ["out", 30000, null]);
  assert.deepEqual([p("noName").direction, p("noName").amount, p("noName").counterparty], ["in", 20000, null]);
  assert.equal(p("comma").amount, 1250000);
  assert.equal(p("guardian").counterparty, "이영희(민수)");
  assert.deepEqual([p("withAcct").direction, p("withAcct").amount], ["in", 45000]);
  assert.equal(p("unparsed").status, "unparsed");
  assert.deepEqual([p("cancel").direction, p("cancel").status], [null, "partial"]);
  assert.equal(p("outPay").direction, "out");
  // 원문 가림 — 하이픈 계좌 · 별표 계좌 · 쉼표 없는 긴 숫자는 「[계좌]」, 금액 · 이름은 남는다
  const raw = b.maskRaw(ALERTS.withAcct);
  assert.ok(!/1234|5678/.test(raw) && raw.includes("[계좌]") && raw.includes("45,000") && raw.includes("홍길동"));
  assert.equal(b.maskRaw("입금 10,000원 3333012345678"), "입금 10,000원 [계좌]");
  assert.equal(b.maskRaw("778899**012 입금"), "[계좌] 입금");
});

test("§9.45 이름 비슷 — 같은 이름 2 · 성 빠짐/품음 1 · 괄호 안(자녀 이름) · 다른 이름 0", () => {
  assert.equal(m.nameScore("홍길동", "홍 길동"), 2);
  assert.equal(m.nameScore("길동", "홍길동"), 1);
  assert.equal(m.nameScore("이영희(민수)", "김민수"), 1);
  assert.equal(m.nameScore("이영희(김민수)", "김민수"), 2);
  assert.equal(m.nameScore("홍길동", "김철수"), 0);
  assert.equal(m.nameScore("", "김철수"), 0);
});

test("§9.45 짝 정하기 — 금액 + 이름 + 48시간 · 하나면 matched · 같은 점수 둘이면 multiple · 이름 안 맞으면 none(금액만 같은 건 참고)", () => {
  const alert = { amount: 45000, counterparty: "홍길동", occurred_at: new Date(NOW).toISOString() };
  const c = (kind, id, name, amount, h) => ({ kind, id, name, amount, created_at: ago(h) });
  let d = m.decide(alert, [c("payment_request", 7, "홍길동", 45000, 2), c("payment_request", 8, "김철수", 45000, 3), c("consult", 9, "홍길동", 45000, 49)], { now: NOW });
  assert.deepEqual([d.status, d.pick.id, d.amountOnly.map((x) => x.id)], ["matched", 7, [8]]);    // 49시간 전 신청은 창 밖
  d = m.decide(alert, [c("payment_request", 7, "홍길동", 45000, 2), c("consult", 9, "홍길동", 45000, 5)], { now: NOW });
  assert.deepEqual([d.status, d.others.map((x) => x.id)], ["multiple", [7, 9]]);
  d = m.decide(alert, [c("payment_request", 7, "홍길동", 40000, 2)], { now: NOW });                  // 금액 다름
  assert.equal(d.status, "none");
  d = m.decide({ ...alert, counterparty: null }, [c("payment_request", 7, "홍길동", 45000, 2)], { now: NOW });
  assert.deepEqual([d.status, d.amountOnly.length], ["none", 1]);                                     // 이름 없는 입금은 짝으로 안 정한다
  d = m.decide(alert, [c("payment_request", 7, "홍길동", 45000, -2)], { now: NOW });                  // 입금보다 2시간 뒤 신청은 아님
  assert.equal(d.status, "none");
});

test("§9.45 DM 문안 — 짝 · 후보 여럿 · 짝 없음 · 계좌 번호 없음", () => {
  const alert = { amount: 45000, counterparty: "홍길동", occurred_at: new Date(NOW).toISOString() };
  const pick = { kind: "payment_request", id: 7, product: "레슨" };
  const t1 = m.dmText(alert, { status: "matched", pick, others: [], amountOnly: [] });
  assert.match(t1, /입금 확인 · 45,000원 · 홍길동 · 10\/28 15:00/);
  assert.match(t1, /짝: 결제 신청 #7 · 레슨\n→ 상담 진행해 주세요/);
  const t2 = m.dmText(alert, { status: "multiple", pick: null, others: [pick, { kind: "consult", id: 9 }], amountOnly: [] });
  assert.match(t2, /짝 후보가 2개라 못 골랐어요: 결제 신청 #7, 상담 신청 #9/);
  const t3 = m.dmText({ ...alert, counterparty: null }, { status: "none", pick: null, others: [], amountOnly: [{ kind: "intake", id: 3 }] });
  assert.match(t3, /짝 없는 입금 · 45,000원 · 10\/28 15:00/);
  assert.match(t3, /참고 · 금액만 같은 신청: 레벨 테스트 신청 #3/);
});

// 받기 → 저장 → 짝 → DM 한 통(가짜 DB · 가짜 DM)
function e2e({ tables = {}, dmOk = true, levelFee = 20000 } = {}) {
  const db = { bank_alerts: [], payment_requests: [], intake_applications: [], consults: [], ...tables };
  const dms = [];
  const reads = [];
  let nextId = 1;
  const sbSelect = async (table, q) => {
    reads.push([table, q]);
    const amt = /amount=eq\.(\d+)|fee=eq\.(\d+)/.exec(q);
    const want = amt ? Number(amt[1] || amt[2]) : null;
    return (db[table] || []).filter((r) => {
      if (table === "payment_requests") return r.status === "pending" && r.amount === want;
      if (table === "consults") return r.paid_status === "unpaid" && r.fee === want;
      if (table === "intake_applications") return ["booked", "tested"].includes(r.status) && !r.deposit_confirmed_at;
      return true;
    }).filter((r) => !/created_at=gte\.([^&]+)/.test(q) || Date.parse(r.created_at) >= Date.parse(/created_at=gte\.([^&]+)/.exec(q)[1]));
  };
  const sbPatch = async (table, filter, patch) => {
    const id = Number(/id=eq\.(\d+)/.exec(filter)[1]);
    const hit = db[table].filter((r) => r.id === id && (!/notified_at=is\.null/.test(filter) || r.notified_at == null)
      && (!/paid_status=eq\.unpaid/.test(filter) || r.paid_status === "unpaid") && (!/status=neq\.cancelled/.test(filter) || r.status !== "cancelled"));
    hit.forEach((r) => Object.assign(r, patch));
    return hit.map((r) => ({ ...r }));
  };
  const insert = async (row) => {
    if (db.bank_alerts.some((r) => r.dedupe_key === row.dedupe_key)) { const e = new Error("dup"); e.status = 409; throw e; }
    const out = { id: nextId++, received_at: new Date(NOW).toISOString(), ...row };
    db.bank_alerts.push(out);
    return out;
  };
  const silent = { log() {}, warn() {}, error() {} };
  const match = m.createBankMatch({ sbSelect, sbPatch, now: () => NOW, log: silent, levelTestFee: async () => levelFee,
    notifyOwner: async (text) => { dms.push(text); return dmOk; } });
  const api = b.createBankAlerts({ secret: () => SECRET, now: () => NOW, log: silent, insert, afterSave: (row) => match.onSaved(row) });
  const send = async (content, account = "toss") => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
    await api.handle({ body: `account=${account}\n---\n${content}`, headers: { "x-bank-alert-key": SECRET } }, res);
    return res;
  };
  return { db, dms, reads, send };
}

test("§9.45 끝까지 — 가짜 입금 알림 → bank_alerts 1줄 · 짝 맞는 결제 신청 → 오너 DM 1통 · 같은 알림 다시 와도 DM 없음", async () => {
  const h = e2e({ tables: { payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", kind: "레슨", amount: 45000, created_at: ago(3) }] } });
  const r = await h.send(ALERTS.tossIn);
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { ok: true, saved: true, parse: "ok", match: "matched" });
  assert.equal(h.db.bank_alerts.length, 1);
  const row = h.db.bank_alerts[0];
  assert.deepEqual([row.account_key, row.direction, row.amount, row.match_status, row.match_kind, row.match_ref], ["toss", "in", 45000, "matched", "payment_request", 41]);
  assert.ok(row.notified_at && !row.notify_failed_at && row.raw_masked);
  assert.equal(h.dms.length, 1);
  assert.match(h.dms[0], /입금 확인 · 45,000원 · 홍길동/);
  assert.match(h.dms[0], /결제 신청 #41 · 레슨/);
  assert.equal(h.db.payment_requests[0].status, "pending", "결제 신청 상태는 바꾸지 않는다");
  const again = await h.send(ALERTS.tossIn);
  assert.deepEqual(again.body, { ok: true, saved: false, duplicate: true });
  assert.deepEqual([h.db.bank_alerts.length, h.dms.length], [1, 1]);
});

test("§9.45 끝까지 — 레벨 테스트 신청 · 상담 짝 · 짝 없음 · 출금 · 못 읽음 · 킬내기 통장은 DM 없음 · DM 실패는 표시만", async () => {
  // 레벨 테스트비(20,000)와 같은 금액 · 보호자(자녀) 이름
  let h = e2e({ tables: { intake_applications: [{ id: 5, status: "booked", real_name: "김민수", display_name: "민수짱", deposit_confirmed_at: null, created_at: ago(5) }] } });
  await h.send(ALERTS.guardian);
  assert.deepEqual([h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_ref, h.dms.length], ["intake", 5, 1]);
  assert.match(h.dms[0], /레벨 테스트 신청 #5/);
  // 레벨 테스트비가 아닌 금액이면 신청 창구 표는 읽지도 않는다
  h = e2e({ tables: { consults: [{ id: 12, paid_status: "unpaid", student_name: "김철수", kind: "상담", fee: 1250000, created_at: ago(1) }] } });
  await h.send(ALERTS.comma);
  assert.ok(!h.reads.some(([t]) => t === "intake_applications"));
  assert.deepEqual([h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_ref], ["consult", 12]);
  // 짝 없음 — 이름 없는 입금 · 금액만 같은 결제 신청은 참고로만
  h = e2e({ tables: { payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", kind: "레벨 테스트", amount: 20000, created_at: ago(3) }] } });
  const r = await h.send(ALERTS.noName);
  assert.equal(r.body.match, "none");
  assert.deepEqual([h.db.bank_alerts[0].match_status, h.db.bank_alerts[0].match_ref], ["none", null]);
  assert.match(h.dms[0], /짝 없는 입금 · 20,000원/);
  assert.match(h.dms[0], /참고 · 금액만 같은 신청: 결제 신청 #41/);
  // 출금 · 못 읽음 · 취소 — 저장만 · DM 없음
  h = e2e();
  for (const k of ["tossOut", "unparsed", "cancel", "outPay"]) assert.equal((await h.send(ALERTS[k])).body.saved, true);
  assert.deepEqual([h.db.bank_alerts.length, h.dms.length], [4, 0]);
  assert.ok(h.db.bank_alerts.every((x) => x.match_status === undefined && x.notified_at === undefined));
  // 킬내기 통장(sabi)은 쌓기만
  h = e2e({ tables: { payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", kind: "레슨", amount: 45000, created_at: ago(3) }] } });
  await h.send(ALERTS.tossIn, "sabi");
  assert.deepEqual([h.db.bank_alerts.length, h.dms.length], [1, 0]);
  // DM 실패 — notify_failed_at 만 남긴다(다시 보내는 것은 renotify 몫 · §9.45.8 ⑤)
  h = e2e({ dmOk: false, tables: { payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", kind: "레슨", amount: 45000, created_at: ago(3) }] } });
  await h.send(ALERTS.tossIn);
  assert.ok(h.db.bank_alerts[0].notify_failed_at);
  assert.equal(h.dms.length, 1);
});

test("§9.45 짝 찾기가 터져도 받기는 200 · 저장은 그대로", async () => {
  const silent = { log() {}, warn() {}, error() {} };
  const rows = [];
  const api = b.createBankAlerts({ secret: () => SECRET, now: () => NOW, log: silent, insert: async (r) => { rows.push(r); return { id: 1, ...r }; },
    afterSave: async () => { throw new Error("boom"); } });
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await api.handle({ body: `account=toss\n---\n${ALERTS.tossIn}`, headers: { "x-bank-alert-key": SECRET } }, res);
  assert.deepEqual([res.code, res.body.saved, rows.length], [200, true, 1]);
});

test("§9.55 사이트 레벨 테스트 신청(금액 칸 0)도 레벨 테스트비와 같은 입금이면 짝 후보", async () => {
  const h = e2e({ levelFee: 45000, tables: { consults: [{ id: 28, paid_status: "unpaid", fee: 0, source: "site", student_name: "홍길동", kind: "consult", created_at: ago(2) }] } });
  // 가짜 DB 는 fee 로만 거른다 — 사이트 줄(fee=eq.0)을 읽는지 확인
  const r = await h.send(ALERTS.tossIn);
  assert.equal(r.body.match, "matched");
  assert.deepEqual([h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_ref], ["consult", 28]);
  assert.ok(h.reads.some(([t, q]) => t === "consults" && /source=eq\.site/.test(q) && /fee=eq\.0/.test(q)));
  assert.equal(h.db.consults[0].paid_status, "unpaid", "확정하지 않는다");
});

test("입금자명 끝 신청 번호 두 자리(§9.64.3) — 이름 + 번호면 먼저 · 번호만 맞으면 안 됨 · 번호 없으면 지금처럼", () => {
  const bm = require("../bank-match.cjs");
  assert.equal(bm.consultCode(41), "41"); assert.equal(bm.consultCode(105), "05"); assert.equal(bm.consultCode(7), "07");
  const at = "2026-11-09T12:00:00Z";
  const c = (id, name, code) => ({ kind: "consult", id, name, amount: 20000, created_at: "2026-11-09T11:00:00Z", ...(code ? { code } : {}) });
  const alert = (who) => ({ amount: 20000, counterparty: who, occurred_at: at });
  const two = [c(41, "홍길동", "41"), c(42, "홍길동", "42")];
  assert.equal(bm.decide(alert("홍길동42"), two).pick.id, 42, "번호로 가른다");
  assert.equal(bm.decide(alert("홍길동"), two).status, "multiple", "번호 없으면 사람이 확인");
  assert.equal(bm.codeScore("김철수42", two[1]), 0, "번호만 맞고 이름 다름");
});

test("§9.45.6 입금자명 끝 번호도 이름으로 읽는다 — 「홍길동48님」 · 「홍길동 48님」 · 이름 줄 「홍길동48」 · 긴 숫자는 이름이 아니다", () => {
  const p = (t) => b.parseAlert(t, NOW);
  assert.deepEqual([p("토스뱅크\n홍길동48님이 20,000원을 보냈어요").counterparty, p("토스뱅크\n홍길동48님이 20,000원을 보냈어요").amount], ["홍길동48", 20000]);
  assert.equal(p("토스뱅크\n홍길동 48님이 20,000원을 보냈어요").counterparty, "홍길동 48");
  assert.equal(p("입금 20,000원\n홍길동48").counterparty, "홍길동48");
  assert.equal(p("입금 20,000원\n홍길동12345").counterparty, null);
  assert.equal(p(ALERTS.tossIn).counterparty, "홍길동", "번호 없는 이름은 그대로");
});

test("§9.45.6 자동 입금 완료 — 번호 + 이름 + 20,000원이면 상담 paid · confirmed + DM 에 적음 · 이름만 맞으면 그대로 · 취소된 신청은 그대로", async () => {
  const bm = require("../bank-match.cjs");
  const site = (o) => ({ id: 48, paid_status: "unpaid", fee: 0, source: "site", kind: "consult", status: "pending", intake_state: "awaiting_deposit",
    student_name: "홍길동", depositor_name: "홍길동", created_at: ago(2), ...o });
  // ① 번호 + 이름 + 20,000원 → 자동
  let h = e2e({ tables: { consults: [site()] } });
  let r = await h.send("토스뱅크\n홍길동48님이 20,000원을 보냈어요");
  assert.equal(r.body.match, "matched");
  assert.deepEqual([h.db.consults[0].paid_status, h.db.consults[0].intake_state], ["paid", "confirmed"]);
  assert.equal(h.dms.length, 1);
  assert.match(h.dms[0], /상담 신청 #48 입금 완료로 바꿨어요\(번호 · 이름 · 20,000원 일치\)/);
  // 같은 알림이 다시 와도 두 번 바꾸지 않는다(저장 단계에서 끝)
  assert.equal((await h.send("토스뱅크\n홍길동48님이 20,000원을 보냈어요")).body.duplicate, true);
  assert.equal(h.dms.length, 1);
  // ② 번호 없이 이름만 → 후보 알림만 · 상태 그대로
  h = e2e({ tables: { consults: [site()] } });
  await h.send("토스뱅크\n홍길동님이 20,000원을 보냈어요");
  assert.deepEqual([h.db.consults[0].paid_status, h.db.consults[0].intake_state], ["unpaid", "awaiting_deposit"]);
  assert.match(h.dms[0], /짝: 상담 신청 #48/);
  assert.doesNotMatch(h.dms[0], /입금 완료로 바꿨어요/);
  // ③ 번호는 맞는데 이름이 다름 → 짝 없음 · 그대로
  h = e2e({ tables: { consults: [site()] } });
  await h.send("토스뱅크\n김철수48님이 20,000원을 보냈어요");
  assert.equal(h.db.consults[0].paid_status, "unpaid");
  // ④ 취소된 신청 → 바꾸지 않고 「직접 확인」
  h = e2e({ tables: { consults: [site({ status: "cancelled", intake_state: "expired" })] } });
  await h.send("토스뱅크\n홍길동48님이 20,000원을 보냈어요");
  assert.deepEqual([h.db.consults[0].paid_status, h.db.consults[0].status], ["unpaid", "cancelled"]);
  assert.match(h.dms[0], /이미 입금 완료이거나 취소된 신청이라 그대로 뒀어요/);
  // ⑤ 20,000원이 아닌 금액은 번호 + 이름이 맞아도 자동 아님(규칙 함수)
  const pick = { kind: "consult", id: 48, score: 3 };
  assert.equal(bm.autoConfirmable({ amount: 45000 }, { status: "matched", pick }), false);
  assert.equal(bm.autoConfirmable({ amount: 20000 }, { status: "matched", pick }), true);
  assert.equal(bm.autoConfirmable({ amount: 20000 }, { status: "matched", pick: { ...pick, kind: "payment_request" } }), false);
  assert.equal(bm.autoConfirmable({ amount: 20000 }, { status: "matched", pick: { ...pick, score: 2 } }), false);
});

// ════════ §9.45.7 짝 없는 입금 추론 (2026-12-02 · 오너 「추론해서 네가 확인할 순 없어?」 · 확정 「29만원 외 레슨 금액은 다 트레이너 P로 · 폭시만 예외」) — 가짜 이름 · 가짜 금액 ════════
// 계기: 12/2 토스뱅크 푸시 ②(「290,000원 입금 ⏎ ○○○ → 내 토스뱅크 개인사업자 통장」)에서 이름을 못 읽어 「짝 없는 입금」만 왔다.
const T12 = KST("2026-12-02T09:14:00");
const agoD = (d) => new Date(T12 - d * 86400_000).toISOString();
const PRODUCTS = [
  { key: "p10", label: "10P", amount: 55000, kind: "판수", games: 10 },
  { key: "p30", label: "30P", amount: 150000, kind: "판수", games: 30 },
  { key: "lesson33", label: "33P(옛 가격)", amount: 140000, kind: "판수", games: 33, legacyUntil: "2026-12-31" },
  { key: "levelTest", label: "레벨 테스트", amount: 20000, kind: "상담", games: 0 },
  { key: "direct8", label: "이무리 직강 8회(심화 · 현 단일가)", amount: 290000, kind: "강의", games: 0 },
  { key: "directBasic8", label: "이무리 직강 초급 8회(옛 가격)", amount: 250000, kind: "강의", games: 0, legacyUntil: "2026-10-18" },
];

test("§9.45.7 토스뱅크 푸시 ② — 「n원 입금 ⏎ 이름 → 내 토스뱅크 통장」 · 한 줄 모양(이름 뒤 금액 · 금액 뒤 이름)에서 입금자 이름을 읽는다", () => {
  const p = (t) => b.parseAlert(t, T12);
  let r = p("290,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장");
  assert.deepEqual([r.direction, r.amount, r.counterparty, r.status], ["in", 290000, "홍길동", "ok"]);
  r = p("140,000원 입금\n홍길동 → 내 토스뱅크 통장");
  assert.deepEqual([r.amount, r.counterparty], [140000, "홍길동"]);
  assert.equal(p(ALERTS.tossInTitle).counterparty, "홍길동", "종전 픽스처(화살표 모양)도 이제 이름이 잡힌다");
  assert.equal(p("홍길동 290,000원 입금").counterparty, "홍길동");
  assert.equal(p("[토스뱅크] 입금 290,000원 홍길동").counterparty, "홍길동");
  assert.equal(p("홍길동 48 → 내 토스뱅크 통장\n20,000원 입금").counterparty, "홍길동 48", "끝 번호는 이름에 남는다(§9.64.3)");
  assert.equal(p("이영희(민수) 20,000원 입금").counterparty, "이영희(민수)");
  // 출금 · 이름 없는 입금 · 계좌 모양은 그대로
  assert.equal(p("출금 10,000원\n홍길동 → 김철수").counterparty, null);
  assert.equal(p(ALERTS.noName).counterparty, null);
  assert.equal(p("입금 20,000원\n홍길동12345").counterparty, null);
  assert.equal(p("290,000원 입금\n내 토스뱅크 통장 → 홍길동").counterparty, null, "「내 토스뱅크 통장」은 이름이 아니다");
});

test("§9.45.7 이름 후보 · 정가표 — nameVariants(번호 · 괄호) · productsFor/productFor(금액 하나만 · 겹치면 null) · prodLabel(레슨 P · 직강 회)", () => {
  assert.deepEqual(m.nameVariants("홍길동48"), ["홍길동48", "홍길동"]);
  assert.deepEqual(m.nameVariants("이영희(민수)"), ["이영희(민수)", "이영희", "민수"]);
  assert.deepEqual(m.nameVariants(""), []);
  // 클랜 · 아카데미 꼬리표(11/30 실측 「gmi폭시」) — 떼고도 본다 · 대소문자 · 띄어쓰기 · 기호 무관 · 꼬리표만 남으면 안 뗀다
  assert.deepEqual(m.nameVariants("gmi폭시"), ["gmi폭시", "폭시"]);
  assert.deepEqual(m.nameVariants("MRI 홍길동48"), ["MRI 홍길동48", "MRI 홍길동", "홍길동48", "홍길동"]);
  assert.deepEqual(m.nameVariants("GmI_길동"), ["GmI_길동", "길동"]);
  assert.deepEqual(m.nameVariants("gmi"), ["gmi"]);
  assert.deepEqual(m.nameParts("gmi폭시"), ["gmi폭시", "폭시"]);
  assert.equal(m.nameScore("gmi폭시", "폭시"), 2);
  assert.equal(m.nameScore("GmI 홍길동", "홍길동"), 2);
  assert.equal(m.productFor(PRODUCTS, 140000).key, "lesson33");
  assert.equal(m.productFor(PRODUCTS, 123), null);
  assert.equal(m.productFor([...PRODUCTS, { key: "x", amount: 140000 }], 140000), null, "같은 금액 둘이면 하나로 안 고른다");
  assert.equal(m.productsFor([...PRODUCTS, { key: "x", amount: 140000 }], 140000).length, 2);
  assert.equal(m.prodLabel(PRODUCTS[2]), "33P(옛 가격)");
  assert.equal(m.prodLabel({ label: "옛 묶음", kind: "판수", games: 21 }), "옛 묶음 21P");
  assert.equal(m.prodLabel(PRODUCTS[4]), "이무리 직강 8회(심화 · 현 단일가)");
  assert.ok(!/판/.test(PRODUCTS.map(m.prodLabel).join(" ")), "레슨 단위는 P · 직강은 회");
});

test("§9.45.7 infer — 2순위 14일 신청 · 3순위 명부 한 명 + 정가 · 동명이인 차단 · 금액 겹침 차단 · 3-b 명부에 없음 · 4순위 이름 없음(신청 하나 · 잔여 후보)", () => {
  const none = { status: "none", pick: null, others: [], amountOnly: [] };
  const al = (amount, who) => ({ id: 7, amount, counterparty: who, occurred_at: new Date(T12).toISOString() });
  const req = (id, name, amount, d) => ({ kind: "payment_request", id, name, amount, created_at: agoD(d), product: "판수" });
  // 짝이 있으면 추론 없음
  assert.equal(m.infer(al(140000, "홍길동"), { ...none, status: "matched" }, {}), null);
  // 2순위 — 5일 전 결제 신청(48시간 창 밖)
  let i = m.infer(al(140000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [req(41, "홍길동", 140000, 5)], students: [{ id: 99, name: "홍길동" }] });
  assert.deepEqual([i.tier, i.picks[0].kind, i.picks[0].ref.id], [2, "request", 41]);
  // 2순위 같은 점수 둘 → 버튼 없음
  i = m.infer(al(140000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [req(41, "홍길동", 140000, 5), req(42, "홍길동", 140000, 6)] });
  assert.deepEqual([i.tier, i.picks.length, i.ambiguous.length], [2, 0, 2]);
  // 3순위 — 명부 한 명 + 정가표(레슨 P)
  i = m.infer(al(140000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [], students: [{ id: 99, name: "홍길동", trainerName: "현태", remain: 2 }] });
  assert.deepEqual([i.tier, i.picks[0].kind, i.picks[0].student.id, i.picks[0].product.key, i.multi], [3, "student", 99, "lesson33", false]);
  assert.equal(m.inferLines(i).join("\n"), "후보: 명부 홍길동 #99 · 담당 현태 · 잔여 2P · 상품 후보 33P(옛 가격) (재결제 후보)");
  // 3순위 — 명부 한 명 + 직강 금액 → 후보(강의) · 버튼은 직강으로
  i = m.infer(al(290000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [], students: [{ id: 99, name: "홍길동" }] });
  assert.deepEqual([i.picks[0].product.key, i.picks[0].reason], ["direct8", "후보"]);
  assert.equal(m.buttonsFor(al(290000, "홍길동"), i)[0].components[0].label, "이무리 직강 8회 로 반영");
  // 동명이인 2명 → 버튼 없음 · 참고만
  i = m.infer(al(140000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [], students: [{ id: 1, name: "홍길동" }, { id: 2, name: "홍길동" }] });
  assert.deepEqual([i.tier, i.picks.length, i.ambiguous.length], [3, 0, 2]);
  assert.match(i.hints[0], /같은 이름이 명부에 2명이라 자동 반영 안 해요: 홍길동 #1, 홍길동 #2/);
  assert.deepEqual(m.buttonsFor(al(140000, "홍길동"), i), []);
  // 금액이 두 상품에 걸림 → 둘 다 적고 버튼 없음(틀린 상품으로 단정 금지)
  const twin = [...PRODUCTS, { key: "x", label: "다른 상품", amount: 140000, kind: "강의", games: 0 }];
  i = m.infer(al(140000, "홍길동"), none, { products: twin, now: T12, wide: [], students: [{ id: 99, name: "홍길동" }] });
  assert.deepEqual([i.picks.length, i.product], [0, null]);
  assert.match(i.hints.join("\n"), /금액이 맞는 상품이 2개라 버튼은 안 달았어요: 33P\(옛 가격\) \/ 다른 상품/);
  // 명부 한 명인데 금액이 정가표에 없음 → 참고만
  i = m.infer(al(123456, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [], students: [{ id: 99, name: "홍길동" }] });
  assert.deepEqual([i.picks.length, i.hints], [0, ["명부 홍길동 #99", "금액이 정가표에 없어요"]]);
  // 3-b — 명부에 없는 이름 · 직강 금액 · 이름 같은 상담 신청 참고
  i = m.infer(al(290000, "홍길동"), none, { products: PRODUCTS, now: T12, wide: [], students: [], sameName: [{ kind: "consult", id: 60, name: "홍길동", created_at: agoD(2), product: "사이트 레벨 테스트 신청" }] });
  assert.deepEqual([i.tier, i.picks[0].kind, i.picks[0].name, i.picks[0].product.key], [3, "new", "홍길동", "direct8"]);
  assert.equal(m.inferLines(i).join("\n"), "후보: 상품 후보 이무리 직강 8회(심화 · 현 단일가) · 홍길동 이름이 명부에 없어요\n참고 · 이름 같은 최근 신청: 상담 신청 #60(11/30 · 사이트 레벨 테스트 신청)");
  // 4순위 — 이름 없음 · 최근 7일 금액 같은 신청 하나
  i = m.infer(al(150000, null), none, { products: PRODUCTS, now: T12, recent: [req(50, "김철수", 150000, 3)] });
  assert.deepEqual([i.tier, i.picks[0].kind, i.picks[0].ref.id], [4, "request", 50]);
  // 4순위 — 신청 없음 · 잔여 ≤5P 후보(정렬 · 5명까지) · 버튼 4개 + 직접 처리
  const low = [{ id: 3, name: "가", remain: 5 }, { id: 1, name: "나", remain: 0 }, { id: 2, name: "다", remain: 2 }, { id: 4, name: "라", remain: 9 }, { id: 5, name: "마", remain: 1 }, { id: 6, name: "바", remain: 3 }, { id: 7, name: "사", remain: 4 }];
  i = m.infer(al(150000, null), none, { products: PRODUCTS, now: T12, recent: [], low });
  assert.deepEqual([i.tier, i.multi, i.picks.map((p) => p.student.id)], [4, true, [1, 5, 2, 6, 7]]);
  const rows = m.buttonsFor(al(150000, null), i);
  assert.equal(rows[0].components.length, 5);
  assert.deepEqual(rows[0].components.map((c) => c.custom_id), ["bankok:7:1:p30", "bankok:7:5:p30", "bankok:7:2:p30", "bankok:7:6:p30", "bankno:7"]);
  assert.deepEqual(rows[0].components.map((c) => c.label), ["나 #1 · 30P", "마 #5 · 30P", "다 #2 · 30P", "바 #6 · 30P", "다른 상품 · 직접 처리"]);
  assert.ok(rows[0].components.every((c) => !/원|,000|판/.test(c.label)), "버튼에 금액 · 「판」 없음");
  // 4순위 — 금액이 정가표에 없으면 후보 없이 참고만
  i = m.infer(al(1, null), none, { products: PRODUCTS, now: T12, recent: [], low });
  assert.deepEqual([i.picks.length, i.hints], [0, ["금액이 정가표에 없어요"]]);
});

test("§9.45.7 DM 문안 — 후보 줄 + 버튼 안내 · 짝(matched) 문안은 그대로 · 자동 반영 문안 · 「판」 없음", () => {
  const alert = { id: 7, amount: 140000, counterparty: "홍길동", occurred_at: new Date(T12).toISOString() };
  const none = { status: "none", pick: null, others: [], amountOnly: [] };
  const inf = m.infer(alert, none, { products: PRODUCTS, now: T12, wide: [], students: [{ id: 99, name: "홍길동", trainerName: "현태" }] });
  const t = m.dmText(alert, none, null, inf);
  assert.equal(t, "💰 짝 없는 입금 · 140,000원 · 홍길동 · 12/2 09:14\n48시간 안 열린 신청 중 금액 · 이름이 맞는 게 없어요\n후보: 명부 홍길동 #99 · 담당 현태 · 상품 후보 33P(옛 가격) (재결제 후보)\n→ 맞는 버튼을 눌러 주세요 · 다른 상품이거나 따로 합의한 건이면 직접 처리");
  assert.equal((t.match(/💰/g) || []).length, 1, "이모지 1개");
  assert.ok(!/판/.test(t));
  assert.deepEqual(m.buttonsFor(alert, inf)[0].components.map((c) => [c.custom_id, c.label, c.style]), [["bankok:7:99:lesson33", "33P 로 반영", 3], ["bankno:7", "다른 상품 · 직접 처리", 2]]);
  // 추론 없음(종전 문안)
  assert.match(m.dmText(alert, none, null, null), /→ 누구 입금인지 확인해 주세요$/);
  // 자동 반영
  const applied = { ok: true, requestId: 77, paymentId: 300, enrollmentId: 40, student: { id: 99, name: "홍길동" }, product: PRODUCTS[2], created: false };
  assert.equal(m.dmText(alert, none, "known", inf, applied), "💰 입금 확인 · 140,000원 · 홍길동 · 12/2 09:14\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n결제 신청 #77 승인 · 홍길동 #99 · 33P(옛 가격)\npayments #300 · 등록 #40");
  // 강의는 수동 편입 안내
  assert.equal(m.appliedLine({ ...applied, paymentId: null, enrollmentId: null, product: PRODUCTS[4], created: true }), "결제 신청 #77 승인 · 홍길동 #99 · 이무리 직강 8회(심화 · 현 단일가) · 예비 수강생 새로 등록\n강의 결제라 본표는 수동 편입이에요");
});

// 가짜 DB(PostgREST 필터 흉내: eq · in · gte · is.null · neq) + 가짜 §18d 트리거(판수 승인 → payments · 등록 행) — 추론 끝까지
function e2e7({ tables = {}, autoKnown = false, autoExclude = [], ownerId = "owner1", products = PRODUCTS, start = T12, dmOk = () => true, hook = {}, account = "toss", idBase = 100, state = {}, ready = () => true } = {}) {
  // hook = DB 를 부르는 사이에 끼어들기(끊김 · 느림) · state = ops_state · 같은 tables · state 를 주면 다시 켜진 서버 · 두 번째 서버가 된다
  let t = start;
  const logs = [];
  const db = { bank_alerts: [], admin_audit: [], payment_requests: [], intake_applications: [], consults: [], students: [], student_aliases: [], lesson_sessions: [], staff: [{ id: 4, name: "무리", role: "owner", active: true }, { id: 5, name: "현태", role: "trainer", active: true }], payments: [], lesson_enrollments: [], ...tables };
  const dms = [];
  const ids = {};
  const nextId = (t) => (ids[t] = (ids[t] || idBase) + 1);
  const dec = (s) => decodeURIComponent(String(s));
  const test1 = (r, k, op, v) => {
    const x = r[k];
    if (op === "eq") return String(x) === v;
    if (op === "neq") return String(x) !== v;
    if (op === "gte") return String(x) >= v;
    if (op === "gt") return Number(x) > Number(v);
    if (op === "lt") return Number(x) < Number(v);
    if (op === "not.is") return x != null;
    if (op === "is") return v === "null" ? x == null : x != null;
    if (op === "in") return v.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")).includes(String(x));
    if (op === "like") return x != null && new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(String(x));
    if (op === "ilike") return new RegExp(`^${v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i").test(String(x ?? ""));
    return true;
  };
  const where = (q) => {
    const conds = [], ors = [];
    for (const part of String(q).split("&")) {
      const [k, v] = part.split("=");
      if (!v || ["select", "limit", "order"].includes(k)) continue;
      if (k === "or") {   // or=(col.op.v,col.op.v) — 쉼표가 값 안에 없는 꼴만(이 시험의 쓰임)
        ors.push(dec(v).replace(/^\(|\)$/g, "").split(",").map((s) => { const m3 = /^([a-z_]+)\.(eq|neq|gte|gt|lt|in|is|not\.is|ilike)\.(.*)$/.exec(s); return m3 && { k: m3[1], op: m3[2], v: m3[3] }; }).filter(Boolean));
        continue;
      }
      const mm = /^(eq|neq|gte|gt|lt|in|is|not\.is|ilike|like)\.(.*)$/.exec(dec(v));
      if (!mm) continue;
      conds.push({ k, op: mm[1], v: mm[2] });
    }
    return (r) => conds.every(({ k, op, v }) => test1(r, k, op, v)) && ors.every((alts) => alts.some(({ k, op, v }) => test1(r, k, op, v)));
  };
  const iso = () => new Date(t).toISOString();
  const sbSelect = async (t, q) => { if (hook.select) await hook.select(t, q); if (!db[t]) { const e = new Error("supabase_select_404"); e.status = 404; throw e; } const rows = db[t].filter(where(q)).map((r) => ({ ...r })); return /(^|&)order=id\.desc/.test(q) ? rows.sort((a, b) => b.id - a.id) : rows; };
  const sbInsert = async (t, row) => { if (hook.insert) await hook.insert(t, row); const r = { id: nextId(t), created_at: iso(), ...row }; db[t].push(r); if (hook.inserted) await hook.inserted(t, r); return { ...r }; };
  // bank_alerts 표의 check 제약(supabase_admin_panel.sql §88 · §90)과 같은 거절
  const checkAlert = (r) => {
    const st = r.match_status ?? null, k = r.match_kind ?? null, ref = r.match_ref ?? null;
    if (![null, "matched", "multiple", "none"].includes(st) || ![null, "payment_request", "intake", "consult"].includes(k) || (k === null) !== (ref === null) || (k !== null && st !== "matched"))
      throw Object.assign(new Error("supabase_patch_400"), { status: 400, body: JSON.stringify({ code: "23514", message: "bank_alerts check" }) });
  };
  const sbPatch = async (t, f, patch) => {
    if (hook.patch) await hook.patch(t, patch);
    if (db.failApprove && t === "payment_requests" && patch.status === "approved") throw Object.assign(new Error("supabase_patch"), { status: db.failApprove, body: "{}" });      // 400 = DB 가 거부 · 500 = 답을 못 받음
    const hit = (db[t] || []).filter(where(f));
    if (t === "bank_alerts") for (const r of hit) checkAlert({ ...r, ...patch });
    for (const r of hit) {
      const was = r.status;
      Object.assign(r, patch);
      // §18d 흉내 — 결제 신청이 pending → approved 가 되면 판수 · 상담만 본표에 넣는다(강의 · 기타는 manual)
      if (t === "payment_requests" && was !== "approved" && r.status === "approved") {
        if (!r.student_id) { r.status = was; throw Object.assign(new Error("supabase_patch_400"), { status: 400, body: JSON.stringify({ message: "명부 미연결" }) }); }
        if (r.kind === "판수" || r.kind === "상담") {
          let eid = null;
          if (r.kind === "판수") { eid = nextId("lesson_enrollments"); db.lesson_enrollments.push({ id: eid, student_id: r.student_id, trainer_id: r.trainer_id, games_total: r.games, status: "active" }); }
          const pid = nextId("payments"); db.payments.push({ id: pid, student_id: r.student_id, amount: r.amount, games: r.games || 0, kind: r.kind === "판수" ? "lesson" : "consult", lesson_enrollment_id: eid });
          r.payment_id = pid; r.lesson_enrollment_id = eid;
        }
      }
    }
    if (hook.patched) await hook.patched(t, patch);
    return hit.map((r) => ({ ...r }));
  };
  const insert = async (row) => {
    if (db.bank_alerts.some((r) => r.dedupe_key === row.dedupe_key)) { const e = new Error("dup"); e.status = 409; throw e; }
    const out = { id: nextId("bank_alerts"), received_at: iso(), ...row };
    db.bank_alerts.push(out);
    return { ...out };
  };
  const silent = { log: (x) => logs.push(String(x)), warn: (x) => logs.push(String(x)), error: (x) => logs.push(String(x)) };
  const lastSame = async (row) => (db.bank_alerts.filter((x) => x.account_key === row.account_key && x.direction === "in" && Number(x.amount) === Number(row.amount) && (x.counterparty || null) === (row.counterparty || null))
    .sort((x, y) => Date.parse(y.received_at) - Date.parse(x.received_at))[0]) || null;
  const deps = {}, match = m.createBankMatch({ applyPass: (...x) => (deps.applyPass ? deps.applyPass(...x) : null), sbSelect, sbPatch, sbInsert, now: () => t, log: silent, levelTestFee: async () => 20000, products: async () => products,
    lowRemaining: async () => (db.students || []).filter((s) => s.status === "active" && Number.isFinite(s.remain)).map((s) => ({ id: s.id, name: s.name, remain: s.remain })),
    autoKnown: () => autoKnown, autoExclude: () => autoExclude,
    ready, stateGet: async (k) => state[k] || null, stateSet: async (k, v) => { state[k] = v; },
    notifyOwner: async (text, extra) => { dms.push({ text, components: (extra && extra.components) || [] }); return dmOk(); } });
  const api = b.createBankAlerts({ secret: () => SECRET, now: () => t, log: silent, insert, lastSame, afterSave: (row) => match.onSaved(row) });
  const send = async (content) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
    await api.handle({ body: `account=${account}\n---\n${content}`, headers: { "x-bank-alert-key": SECRET } }, res);
    return res;
  };
  const click = (customId, userId = ownerId) => match.onButton({ customId, userId, ownerId });
  const tick = (ms) => { t += ms; };
  // 신청 카드의 「승인」(server.js payreq go) — 확인을 거치고 승인 뒤 입금 줄을 잇는다. sure = 「따로 들어온 돈이 맞아요」
  const card = async (reqId, sure = null) => {
    const q = db.payment_requests.find((x) => x.id === reqId);
    const r = await match.approveCard({ ...q }, q.student_id, { sure,
      patch: () => sbPatch("payment_requests", `id=eq.${reqId}&status=eq.pending`, { status: "approved", decided_by: "owner1", decided_at: new Date(t).toISOString() }) });
    return r.guard || { warn: false, approved: r.patched.length > 0 };
  };
  const points = () => db.lesson_enrollments.reduce((x, e) => x + Number(e.games_total || 0), 0);
  const last = () => dms[dms.length - 1];
  const buttons = (d = last()) => (d.components || []).flatMap((x) => x.components);
  return { db, deps, dms, logs, send, click, match, tick, card, points, last, buttons, sbSelect, sbInsert, sbPatch, state, clock: (ms) => { t = ms; }, today: () => new Date(t + 9 * 3600_000).toISOString().slice(0, 10) };
}
const DEP33 = "140,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장";   // 기존 수강생 레슨 금액 모양(가짜)
const DEP8 = "290,000원 입금\n김철수 → 내 토스뱅크 개인사업자 통장";    // 명부에 없는 이름 · 직강 금액(가짜)

test("§9.45.7 끝까지(자동 꺼짐) — 명부 한 명 + 레슨 금액 → 후보 DM + 버튼 → 누르면 결제 신청 생성 · 승인 · 본표 · 알림 줄 짝 기록 · 두 번째 클릭은 안 함", async () => {
  const h = e2e7({ tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5, remain: 2 }] } });
  const r = await h.send(DEP33);
  assert.deepEqual([r.body.parse, r.body.match], ["ok", "none"]);
  assert.equal(h.dms.length, 1);
  assert.match(h.dms[0].text, /짝 없는 입금 · 140,000원 · 홍길동/);
  assert.match(h.dms[0].text, /후보: 명부 홍길동 #99 · 담당 현태 · 잔여 2P · 상품 후보 33P\(옛 가격\) \(재결제 후보\)/);
  const alertId = h.db.bank_alerts[0].id;
  assert.deepEqual(h.dms[0].components[0].components.map((c) => [c.custom_id, c.label]), [[`bankok:${alertId}:99:lesson33`, "33P 로 반영"], [`bankno:${alertId}`, "다른 상품 · 직접 처리"]]);
  assert.deepEqual([h.db.payment_requests.length, h.db.payments.length], [0, 0], "버튼 전에는 아무것도 안 만든다");
  // 오너가 아닌 사람
  assert.equal((await h.click(`bankok:${alertId}:99:lesson33`, "someone")).ephemeral, "원장만 누를 수 있어요");
  // 오너 클릭 → 반영
  const c = await h.click(`bankok:${alertId}:99:lesson33`);
  assert.match(c.content, /^✅ 반영했어요\n결제 신청 #\d+ 승인 · 홍길동 #99 · 33P\(옛 가격\)\npayments #\d+ · 등록 #\d+\n결제한 날 2026-12-02 · 전 규칙 · 이용 기간 없음$/);
  assert.deepEqual(c.components, []);
  const q = h.db.payment_requests[0];
  assert.deepEqual([q.status, q.student_id, q.kind, q.games, q.amount, q.paid_on, q.pay_channel, q.trainer_id, q.trainer_name, q.requested_by, q.decided_by],
    ["approved", 99, "판수", 33, 140000, "2026-12-02", "transfer", null, "미배정", `bank:${alertId}`, "owner1"]);
  assert.match(q.memo, /통장 알림 #\d+ 추론 · 입금자 홍길동 · 옛 가격/);
  assert.deepEqual([h.db.payments.length, h.db.payments[0].games, h.db.lesson_enrollments[0].games_total], [1, 33, 33]);
  const a = h.db.bank_alerts[0];
  assert.deepEqual([a.match_status, a.match_kind, a.match_ref], ["matched", "payment_request", q.id]);
  // 같은 버튼 다시 → 이미 처리
  const again = await h.click(`bankok:${alertId}:99:lesson33`);
  assert.match(again.content, /반영 안 함 · 이미 결제 신청 #\d+ 로 처리됐어요/);
  assert.deepEqual([h.db.payment_requests.length, h.db.payments.length], [1, 1]);
  // 「다른 상품 · 직접 처리」
  assert.match((await h.click(`bankno:${alertId}`)).content, /직접 처리로 두었어요/);
});

test("§9.45.7 동명이인 — 같은 이름 둘(명부 · 별칭)이면 후보만 적고 버튼 없음 · 자동 켜도 안 함 · 오너가 번호를 콕 집은 클릭만 반영", async () => {
  const h = e2e7({ autoKnown: true, tables: { students: [{ id: 1, name: "홍길동", status: "active", trainer_id: 5 }, { id: 2, name: "홍 길동", status: "done", trainer_id: null }], student_aliases: [{ student_id: 2, alias: "홍길동", kind: "name" }] } });
  await h.send(DEP33);
  assert.match(h.dms[0].text, /참고 · 같은 이름이 명부에 2명이라 자동 반영 안 해요: 홍길동 #1, 홍 길동 #2/);
  assert.deepEqual([h.dms[0].components, h.db.payment_requests.length], [[], 0]);
  const c = await h.click(`bankok:${h.db.bank_alerts[0].id}:1:lesson33`);
  assert.match(c.content, /✅ 반영했어요/, "명부 번호를 콕 집어 누른 건 그 사람으로 반영(오너가 고른 것)");
});

test("§9.45.7 명부에 없는 이름 · 직강 금액 — 이름 같은 상담 신청 참고 + 「새 수강생」 버튼 → 예비 수강생 + 강의 결제 신청 승인(본표는 수동) · 자동 켜도 직강은 자동 아님", async () => {
  const h = e2e7({ autoKnown: true, tables: { consults: [{ id: 60, student_name: "김철수", kind: "consult", fee: 0, paid_status: "unpaid", source: "site", created_at: agoD(2) }] } });
  await h.send(DEP8);
  const t = h.dms[0].text;
  assert.match(t, /짝 없는 입금 · 290,000원 · 김철수/);
  assert.match(t, /후보: 상품 후보 이무리 직강 8회\(심화 · 현 단일가\) · 김철수 이름이 명부에 없어요\n참고 · 이름 같은 최근 신청: 상담 신청 #60\(11\/30 · 사이트 레벨 테스트 신청\)/);
  assert.ok(!/판/.test(t));
  const alertId = h.db.bank_alerts[0].id;
  assert.deepEqual(h.dms[0].components[0].components.map((c) => [c.custom_id, c.label]), [[`banknew:${alertId}:direct8`, "새 수강생 · 이무리 직강 8회 로 반영"], [`bankno:${alertId}`, "다른 상품 · 직접 처리"]]);
  assert.deepEqual([h.db.payment_requests.length, h.db.students.length], [0, 0], "직강 · 새 이름은 자동 아님");
  const c = await h.click(`banknew:${alertId}:direct8`);
  assert.match(c.content, /✅ 반영했어요\n결제 신청 #\d+ 승인 · 김철수 #\d+ · 이무리 직강 8회\(심화 · 현 단일가\) · 예비 수강생 새로 등록\n강의 결제라 본표는 수동 편입이에요/);
  const s = h.db.students[0], q = h.db.payment_requests[0];
  assert.deepEqual([s.name, s.status, s.trainer_id, q.kind, q.games, q.status, q.student_id, q.trainer_name], ["김철수", "active", 4, "강의", null, "approved", s.id, "무리"]);
  assert.equal(h.db.payments.length, 0, "강의는 §18d 가 만들지 않는다");
  // 명부에 있는 사람의 직강 금액 — 자동 켜도 버튼(직강은 회 · 오너 확인)
  const h2 = e2e7({ autoKnown: true, tables: { students: [{ id: 9, name: "김철수", status: "paused", trainer_id: null }] } });
  await h2.send(DEP8);
  assert.match(h2.dms[0].text, /후보: 명부 김철수 #9 · 상품 후보 이무리 직강 8회\(심화 · 현 단일가\) \(후보\)/);
  assert.deepEqual([h2.db.payment_requests.length, h2.dms[0].components[0].components[0].label], [0, "이무리 직강 8회 로 반영"]);
  assert.match((await h2.click(`banknew:${h2.db.bank_alerts[0].id}:direct8`)).content, /같은 이름이 명부에 있어요: #9/, "같은 이름이 있으면 새로 만들지 않는다");
  assert.equal(h2.db.students.length, 1);
  // 옛 직강 초급 금액(250,000)도 직강 후보로 적는다
  const h3 = e2e7({ autoKnown: true, tables: { students: [{ id: 9, name: "김철수", status: "active", trainer_id: 5 }] } });
  await h3.send("250,000원 입금\n김철수 → 내 토스뱅크 개인사업자 통장");
  assert.match(h3.dms[0].text, /상품 후보 이무리 직강 초급 8회\(옛 가격\)/);
  assert.equal(h3.db.payment_requests.length, 0);
});

test("§9.45.7 2순위 — 48시간 넘긴 대기 결제 신청(5일 전) → 「결제 신청 #N 승인」 버튼 → 승인 · 명부 번호가 없으면 이름 한 명으로 잇는다", async () => {
  const h = e2e7({ tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }],
    payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", student_id: null, kind: "판수", games: 33, amount: 140000, trainer_id: 5, trainer_name: "현태", created_at: agoD(5), paid_on: "2026-11-27" }] } });
  const r = await h.send(DEP33);
  assert.equal(r.body.match, "none", "48시간 창에서는 여전히 짝 없음");
  assert.match(h.dms[0].text, /후보: 결제 신청 #41 · 판수 \(48시간이 지난 신청\)/);
  const alertId = h.db.bank_alerts[0].id;
  assert.equal(h.dms[0].components[0].components[0].custom_id, `bankreq:${alertId}:41`);
  const c = await h.click(`bankreq:${alertId}:41`);
  assert.match(c.content, /✅ 반영했어요\n결제 신청 #41 승인 · 홍길동 #99 · 33P\(옛 가격\)\npayments #\d+/);
  assert.deepEqual([h.db.payment_requests[0].status, h.db.payment_requests[0].student_id, h.db.payment_requests.length, h.db.bank_alerts[0].match_ref], ["approved", 99, 1, 41]);
  assert.match((await h.click(`bankreq:${alertId}:41`)).content, /이미 결제 신청 #41 로 처리됐어요/);
});

test("§9.45.7 4순위 — 입금자명이 없으면 최근 7일 금액 같은 신청 하나 · 없으면 잔여 ≤5P 후보 버튼(후보 클릭 = 그 수강생 P 결제)", async () => {
  let h = e2e7({ tables: { payment_requests: [{ id: 50, status: "pending", student_name: "김철수", student_id: 7, kind: "판수", games: 30, amount: 150000, trainer_id: 5, trainer_name: "현태", created_at: agoD(3), paid_on: "2026-11-29" }], students: [{ id: 7, name: "김철수", status: "active", trainer_id: 5 }] } });
  await h.send("토스뱅크 입금 150,000원");
  assert.match(h.dms[0].text, /짝 없는 입금 · 150,000원 · 12\/2 09:14\n.*\n후보: 결제 신청 #50 · 판수 \(최근 7일 금액 같은 결제 신청 하나\)/);   // 3일 전 신청은 48시간 「참고」에는 없고 후보에만
  assert.equal(h.dms[0].components[0].components[0].custom_id, `bankreq:${h.db.bank_alerts[0].id}:50`);
  h = e2e7({ autoKnown: true, tables: { students: [{ id: 1, name: "가", status: "active", trainer_id: 5, remain: 1 }, { id: 2, name: "나", status: "active", trainer_id: null, remain: 9 }, { id: 3, name: "다", status: "active", trainer_id: 5, remain: 4 }, { id: 4, name: "라", status: "done", remain: 0 }] } });
  await h.send("토스뱅크 입금 150,000원");
  assert.match(h.dms[0].text, /후보\(재결제 임박 · 상품 후보 30P\): 가 #1 · 담당 현태 · 잔여 1P \/ 다 #3 · 담당 현태 · 잔여 4P/);
  assert.equal(h.db.payment_requests.length, 0, "이름 없는 입금은 자동 켜도 자동 아님");
  const alertId = h.db.bank_alerts[0].id;
  assert.deepEqual(h.dms[0].components[0].components.map((c) => c.label), ["가 #1 · 30P", "다 #3 · 30P", "다른 상품 · 직접 처리"]);
  const c = await h.click(`bankok:${alertId}:3:p30`);
  assert.match(c.content, /결제 신청 #\d+ 승인 · 다 #3 · 30P/);
  assert.deepEqual([h.db.payment_requests[0].games, h.db.payment_requests[0].student_id, h.db.payments.length], [30, 3, 1]);
});

test("§9.45.7 자동 치환(오너 확정 · server 기본 켬) — 명부 한 명 + 레슨 P 금액(옛 가격 포함)은 버튼 없이 바로 트레이너 P 반영 · 원장 직접 담당(autoExclude · 폭시)은 버튼만 · 같은 금액 신청이 살아 있으면 두 번 안 넣음", async () => {
  let h = e2e7({ autoKnown: true, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5, remain: 2 }] } });
  await h.send(DEP33);
  assert.match(h.dms[0].text, /^💰 입금 확인 · 140,000원 · 홍길동 · 12\/2 09:14\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n결제 신청 #\d+ 승인 · 홍길동 #99 · 33P\(옛 가격\)\npayments #\d+ · 등록 #\d+\n결제한 날 2026-12-02 · 전 규칙 · 이용 기간 없음$/);
  assert.deepEqual([h.dms[0].components, h.db.payment_requests[0].status, h.db.payment_requests[0].decided_by, h.db.payments.length, h.db.bank_alerts[0].match_kind], [[], "approved", "auto", 1, "payment_request"]);
  // 현행 P 상품(30P)도 같다
  h = e2e7({ autoKnown: true, tables: { students: [{ id: 7, name: "김철수", status: "active", trainer_id: 5 }] } });
  await h.send("150,000원 입금\n김철수 → 내 토스뱅크 개인사업자 통장");
  assert.deepEqual([h.db.payment_requests[0].games, h.db.payments[0].games], [30, 30]);
  // 꼬리표 닉(11/30 실측 모양 「gmi폭시」 · 가짜 이름) — 「gmi」를 떼고 디코 닉(「닉#1234」)으로 명부 한 명을 찾아 자동 반영
  h = e2e7({ autoKnown: true, tables: { students: [{ id: 7, name: "김철수", discord_nick: "별명이#1234", status: "active", trainer_id: 5 }, { id: 8, name: "박영희", discord_nick: "다른닉", status: "active", trainer_id: 5 }] } });
  await h.send("140,000원 입금\ngmi별명이 → 내 토스뱅크 개인사업자 통장");
  assert.match(h.dms[0].text, /입금 확인 · 140,000원 · gmi별명이 · 12\/2 09:14\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n결제 신청 #\d+ 승인 · 김철수 #7 · 33P\(옛 가격\)/);
  assert.deepEqual([h.db.payment_requests.length, h.db.payment_requests[0].student_id], [1, 7]);
  // 꼬리표 뗀 이름이 명부 이름 행과 디코 닉 행 둘에 걸리면 동명이인 → 자동 아님
  h = e2e7({ autoKnown: true, tables: { students: [{ id: 7, name: "김철수", discord_nick: "별명이", status: "active", trainer_id: 5 }, { id: 9, name: "별명이", status: "prospect", trainer_id: null }] } });
  await h.send("140,000원 입금\ngmi별명이 → 내 토스뱅크 개인사업자 통장");
  assert.match(h.dms[0].text, /같은 이름이 명부에 2명이라 자동 반영 안 해요: 김철수 #7, 별명이 #9/);
  assert.equal(h.db.payment_requests.length, 0);
  // 원장이 직접 맡는 수강생(폭시 — 명부 번호는 env 로 · 여기선 가짜 #55)은 자동에서 빼고 버튼만
  h = e2e7({ autoKnown: true, autoExclude: [55], tables: { students: [{ id: 55, name: "홍길동", status: "active", trainer_id: 5 }] } });
  await h.send(DEP33);
  assert.match(h.dms[0].text, /후보: 명부 홍길동 #55 · 담당 현태 · 상품 후보 33P\(옛 가격\) \(재결제 후보\)\n참고 · 홍길동 #55 은 원장이 직접 맡는 수강생이라 자동 반영 안 해요/);
  assert.deepEqual([h.db.payment_requests.length, h.dms[0].components[0].components[0].label], [0, "33P 로 반영"]);
  // 같은 금액 승인 신청이 14일 안에 있으면 자동 아님 · 버튼도 중복을 막는다
  h = e2e7({ autoKnown: true, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }],
    payment_requests: [{ id: 60, status: "approved", student_id: 99, student_name: "홍길동", kind: "판수", games: 33, amount: 140000, created_at: agoD(1), payment_id: 5 }] } });
  await h.send(DEP33);
  assert.match(h.dms[0].text, /최근 승인한 신청이 있어서 저절로 넣지 않았어요\n받은 금액: 140,000원 · 33P\(옛 가격\)\n있는 신청: 결제 신청 #60 · 140,000원 · 33P · 승인됨/);
  assert.equal(h.db.payment_requests.length, 1);
  assert.match((await h.click(`bankok:${h.db.bank_alerts[0].id}:99:lesson33`)).content, /아직 넣지 않았어요 · 한 번 더 확인해 주세요/);
  assert.equal(h.db.payment_requests.length, 1);
  // 끄면(AUTO_MATCH_KNOWN_STUDENT=0) 버튼만
  h = e2e7({ autoKnown: false, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }] } });
  await h.send(DEP33);
  assert.deepEqual([h.db.payment_requests.length, h.dms[0].components.length], [0, 1]);
});

test("§9.92 옛 가격 입금 — 12월 31일 23:59 까지 통장에 들어온 돈은 저절로 · 1월 1일 0시부터와 시각을 못 읽은 돈은 원장에게 · 알림이 온 때로는 가르지 않는다", async () => {
  const { DEPOSIT_PRODUCTS } = await import("../config/payments.js");
  const LATE = "2027-01-02T15:00:00+09:00";                                 // 알림이 늦게 온 때(개편 뒤)
  const run = async (occurred_at, { amount = 140000, posted_at = null, received_at = LATE, tables = {} } = {}) => {
    const h = e2e7({ autoKnown: true, products: DEPOSIT_PRODUCTS, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }], ...tables } });
    const row = { id: 1, direction: "in", amount, counterparty: "홍길동", occurred_at, posted_at, received_at, notified_at: null, match_kind: null };
    h.db.bank_alerts.push(row);
    await h.match.onSaved({ ...row });
    return h;
  };
  // 12월 31일 23:59 에 넣은 돈 — 알림이 1월 2일에 와도 옛 가격 33회 · 결제한 날은 31일
  let h = await run("2026-12-31T23:59:00+09:00");
  assert.deepEqual([h.db.payments.length, h.db.payments[0].games, h.db.payment_requests[0].paid_on], [1, 33, "2026-12-31"]);
  // 0시부터 — 넣지 않고 DM · 버튼은 남는다
  for (const t of ["2027-01-01T00:00:00+09:00", "2027-01-01T00:01:00+09:00", "2027-01-05T10:00:00+09:00"]) {
    h = await run(t);
    assert.equal(h.db.payment_requests.length + h.db.payments.length, 0, t);
    assert.equal(h.dms.length, 1);
    assert.match(h.dms[0].text, /참고 · 1월 1일부터 들어온 옛 가격이라 저절로 넣지 않았어요/);
    assert.equal(h.dms[0].components[0].components[0].label, "33P 로 반영");
  }
  await h.click("bankok:1:99:lesson33");                                     // 원장이 받기로 하고 누르면 들어간다
  assert.deepEqual([h.db.payments.length, h.db.payments[0].games], [1, 33]);
  // 은행 시각을 못 읽었다 — 알림이 뜬 때 · 받은 때가 31일이어도 묻는다
  for (const x of [{}, { posted_at: "2026-12-31T20:00:00+09:00" }, { received_at: "2026-12-31T20:00:00+09:00" }]) for (const t of [null, "모름"]) {
    h = await run(t, x);
    assert.equal(h.db.payment_requests.length, 0);
    assert.match(h.dms[0].text, /통장에 들어온 시각을 못 읽어서/);
  }
  // 새 가격 금액은 1월 1일까지 들어왔으면 저절로 · 150,000 은 직강 8시간(방송 안 나감)과 값이 같아 신청이 없으면 묻는다
  assert.equal((await run("2027-01-01T00:00:00+09:00", { amount: 105000 })).db.payments[0].games, 20);
  for (const t of [null, "2027-01-01T00:00:00+09:00"]) {
    h = await run(t, { amount: 150000 });
    assert.deepEqual([h.db.payments.length, h.db.payment_requests.length], [0, 0]);
    assert.match(h.dms[0].text, /30P \/ 이무리 직강 8시간\(방송 안 나감\)/);
  }
  // 옛 가격으로 신청해 둔 분 — 신청은 그대로 짝이 되고 1월부터면 한 줄이 붙는다. 승인하면 신청에 적힌 옛 회차가 들어간다
  const req = (created_at) => ({ payment_requests: [{ id: 41, status: "pending", student_id: 99, student_name: "홍길동", kind: "판수", games: 33, amount: 140000, paid_on: "2026-12-31", pay_channel: "transfer", hold_note: null, created_at }] });
  h = await run("2026-12-31T23:59:00+09:00", { tables: req("2026-12-31T14:50:00Z") });
  assert.match(h.dms[0].text, /짝: 결제 신청 #41/);
  assert.doesNotMatch(h.dms[0].text, /옛 가격/);
  h = await run("2027-01-01T00:00:00+09:00", { tables: req("2026-12-31T14:50:00Z") });
  assert.match(h.dms[0].text, /짝: 결제 신청 #41 · 판수\n참고 · 1월 1일부터 들어온 옛 가격이라/);
  h = await run("2027-01-01T00:00:00+09:00", { tables: req("2026-12-27T00:00:00Z") });
  assert.match(h.dms[0].text, /참고 · 1월 1일부터 들어온 옛 가격이라/);
  assert.equal(h.dms[0].components[0].components[0].custom_id, "bankreq:1:41");
  await h.click("bankreq:1:41");
  assert.deepEqual([h.db.payment_requests[0].status, h.db.payments[0].games, h.db.payments[0].amount], ["approved", 33, 140000]);
});

test("§9.92.1 통장 입금으로 카드 결제 신청을 승인하지 않는다 — 짝 후보에서 빼고 · 전에 보낸 버튼도 누를 때 막는다 · 멈춘 신청과 결제한 날을 모르는 신청도", async () => {
  const card = { id: 50, status: "pending", student_id: 7, student_name: "김철수", kind: "판수", games: 30, amount: 150000, paid_on: "2026-11-29", pay_channel: "groble", hold_note: null, memo: "앱 카드 결제 신청" };
  const students = [{ id: 7, name: "김철수", status: "active", trainer_id: 5 }];
  // 후보 — 이름 없는 입금(7일) · 이름 같은 신청(48시간 · 14일) 어디에도 안 나온다
  for (const [text, days] of [["토스뱅크 입금 150,000원", 3], ["150,000원 입금\n김철수 → 내 토스뱅크 개인사업자 통장", 1], ["150,000원 입금\n김철수 → 내 토스뱅크 개인사업자 통장", 5]]) {
    const h = e2e7({ tables: { students, payment_requests: [{ ...card, created_at: agoD(days) }] } });
    const r = await h.send(text);
    assert.equal(r.body.match, "none");
    assert.ok(!JSON.stringify(h.dms).includes("#50") && !JSON.stringify(h.dms).includes("bankreq"), text);
  }
  // 전에 보낸 버튼
  const unknown = "앱 카드 결제 신청 · 결제일 안 적음";
  for (const [x, want] of [[{}, /그로블 카드 결제라/], [{ hold_note: "그로블에서 환불된 결제야" }, /그로블 카드 결제라/], [{ memo: unknown }, /그로블 카드 결제라/],
    [{ pay_channel: "transfer", hold_note: "금액 정정 중" }, /승인이 멈춰 있어요\(금액 정정 중\)/], [{ pay_channel: null, memo: unknown }, /결제한 날을 몰라요/]]) {
    const h = e2e7({ tables: { students, payment_requests: [{ ...card, created_at: agoD(3), ...x }], bank_alerts: [{ id: 1, direction: "in", amount: 150000, counterparty: null, match_kind: null }] } });
    const c = await h.click("bankreq:1:50");
    assert.match(c.ephemeral, want);
    assert.doesNotMatch(c.ephemeral, /\n/, "한 줄");
    assert.equal(c.content, undefined, "입금 글과 버튼은 그대로 둔다");
    assert.deepEqual([h.db.payment_requests[0].status, h.db.payments.length, h.db.bank_alerts[0].match_kind], ["pending", 0, null]);
  }
  // 계좌이체 신청은 종전대로 · 읽은 뒤 승인 직전에 멈춰도 넣지 않는다
  const ok = { ...card, pay_channel: "transfer", memo: "앱 입금 신청 · 입금자 김철수", created_at: agoD(3) };
  let h = e2e7({ tables: { students, payment_requests: [{ ...ok }] } });
  await h.send("토스뱅크 입금 150,000원");
  await h.click(`bankreq:${h.db.bank_alerts[0].id}:50`);
  assert.equal(h.db.payments[0].games, 30);
  h = e2e7({ tables: { payment_requests: [{ ...ok }], bank_alerts: [{ id: 1, direction: "in", amount: 150000, counterparty: null, match_kind: null }] } });
  Object.defineProperty(h.db, "students", { get() { h.db.payment_requests[0].hold_note = "방금 멈춤"; return students; } });
  assert.match((await h.click("bankreq:1:50")).content, /방금 처리됐거나 승인이 멈췄어요/);
  assert.equal(h.db.payments.length, 0);
});

test("§9.45.7 대기 중인 신청이 있으면 넣지 않고 확인을 받는다 — 카드 신청은 카드라고 알려 준다 · 반려하고 처음 버튼을 다시 눌러도 들어간다 · 한 번만", async () => {
  const students = [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }];
  for (const [pay_channel, want, not] of [["groble", /있는 신청: 카드 결제 신청 #60 [^]*카드로 결제하지 않고 통장으로 보낸 거면: 아래 반영을 누르고 신청 #60 은 신청 카드에서 반려/, /다른 금액으로 보낸 거면/], ["transfer", /있는 신청: 결제 신청 #60 [^]*다른 금액으로 보낸 거면[^]*신청 카드에서 승인/, /카드로 결제/]]) {
    const setup = () => e2e7({ autoKnown: true, tables: { students, bank_alerts: [{ id: 1, direction: "in", amount: 140000, counterparty: "홍길동", occurred_at: new Date(T12).toISOString(), match_kind: null }],
      payment_requests: [{ id: 60, status: "pending", student_id: 99, student_name: "홍길동", kind: "판수", games: 33, amount: 140000, pay_channel, created_at: agoD(1) }] } });
    const h = setup(), c = await h.click("bankok:1:99:lesson33"), ids = c.components[0].components.map((b) => b.custom_id);
    assert.match(c.content, want); assert.doesNotMatch(c.content, not);
    assert.match(ids[0], /^bankgo:1:99:lesson33:/); assert.equal(ids[1], "bankno:1");
    assert.equal(h.db.payments.length, 0, "아직 넣지 않았다");
    h.db.payment_requests[0].status = "rejected";
    assert.match((await h.click("bankok:1:99:lesson33")).content, /✅ 반영했어요/);
    assert.deepEqual((await h.click("bankok:1:99:lesson33")).components, [], "들어간 뒤에는 버튼을 거둔다");
    assert.equal((await h.click(ids[0])).components.length, 0);
    assert.equal(h.db.payments.length, 1);
    // 반려하지 않고 확인 버튼으로 — 따로 들어온 돈으로 한 번만
    const h2 = setup(), g = (await h2.click("bankok:1:99:lesson33")).components[0].components[0].custom_id;
    assert.match((await h2.click(g)).content, /✅ 반영했어요/); await h2.click(g);
    assert.deepEqual([h2.db.payments.length, h2.db.payment_requests[0].status], [1, "pending"]);
  }
});

test("§9.91.8 입금 시각을 못 읽었고 신청한 날과 알림이 온 날의 규칙이 갈리면 — 저절로 정하지 않고 날을 고르게 한다 · 고르면 그날로 적고 승인된다", async () => {
  const setup = (alert, paid_on = "2027-01-08") => e2e7({ tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }],
    payment_requests: [{ id: 41, status: "pending", student_id: 99, student_name: "홍길동", kind: "판수", games: 30, amount: 150000, paid_on, pay_channel: "transfer", hold_note: null, created_at: agoD(3) }],
    bank_alerts: [{ id: 1, direction: "in", amount: 150000, counterparty: null, match_kind: null, occurred_at: null, posted_at: null, ...alert }] } });
  const NIGHT = "2027-01-09T00:01:00+09:00";
  for (const [key, day] of [["20270108", "2027-01-08"], ["20270109", "2027-01-09"]]) {
    const h = setup({ posted_at: NIGHT });
    const c = await h.click("bankreq:1:41");
    assert.match(c.content, /통장에 들어온 시각을 못 읽어서[\s\S]*2027-01-08 · 전 규칙 · 이용 기간 없음\n→ 2027-01-09 · 새 규칙 · 2027-07-09까지/);
    assert.deepEqual(c.components[0].components.map((b) => b.custom_id), ["bankreq:1:41:20270108", "bankreq:1:41:20270109", "bankno:1"]);
    assert.deepEqual([h.db.payments.length, h.db.payment_requests[0].status, h.db.admin_audit.length], [0, "pending", 0]);
    h.clock(Date.parse("2027-01-09T10:00:00+09:00"));
    const done = (await h.click(`bankreq:1:41:${key}`)).content;
    assert.match(done, /✅ 반영했어요/); assert.ok(done.endsWith(`\n결제한 날 ${day} · ${key === "20270108" ? "전 규칙 · 이용 기간 없음" : "새 규칙 · 2027-07-09까지"}`), done);
    assert.deepEqual([h.db.payment_requests[0].paid_on, h.db.payments.length, h.db.admin_audit[0].action, h.db.admin_audit[0].detail.date], [day, 1, "payreq.paid_on", day]);
  }
  // 두 날이 아닌 날은 받지 않는다 · 은행 시각을 읽었거나 규칙이 같으면 묻지 않는다
  const odd = setup({ posted_at: NIGHT });
  assert.equal((await odd.click("bankreq:1:41:20270101")).result.code, "pick_day");
  assert.equal(odd.db.payments.length, 0);
  for (const [a, p] of [[{ occurred_at: NIGHT }, "2027-01-08"], [{ posted_at: "2027-01-08T23:59:00+09:00" }, "2027-01-08"], [{ posted_at: NIGHT }, "2027-01-09"]])
    assert.match((await setup(a, p).click("bankreq:1:41")).content, /✅ 반영했어요/);
});

test("§9.91.8 날을 고른 뒤 승인이 막혔으면 — 다시 고른 날로 들어가고, 결과 글에 들어간 날이 보인다", async () => {
  const NIGHT = "2027-01-09T00:01:00+09:00", K = { "2027-01-08": "20270108", "2027-01-09": "20270109" };
  const rule = { "2027-01-08": "전 규칙 · 이용 기간 없음", "2027-01-09": "새 규칙 · 2027-07-09까지" };
  const setup = (alert = {}) => { const h = e2e7({ tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }],
    payment_requests: [{ id: 41, status: "pending", student_id: 99, student_name: "홍길동", kind: "판수", games: 30, amount: 150000, paid_on: "2027-01-08", pay_channel: "transfer", hold_note: null, created_at: agoD(3) }],
    bank_alerts: [{ id: 1, direction: "in", amount: 150000, counterparty: null, match_kind: null, occurred_at: null, posted_at: NIGHT, ...alert }] } });
    h.clock(Date.parse("2027-01-09T10:00:00+09:00")); return h; };
  for (const [first, second] of [["2027-01-08", "2027-01-09"], ["2027-01-09", "2027-01-08"], ["2027-01-08", null], ["2027-01-09", null]]) {
    const h = setup();
    h.db.failApprove = 400;                                        // DB 가 승인만 거부한다
    const blocked = await h.click(`bankreq:1:41:${K[first]}`);
    assert.equal(blocked.result.ok, false);
    assert.deepEqual([h.db.payments.length, h.db.payment_requests[0].paid_on], [0, first]);
    h.db.failApprove = false;
    const c = await h.click(`bankreq:1:41${second ? `:${K[second]}` : ""}`), want = second || first;
    assert.ok(c.content.endsWith(`\n결제한 날 ${want} · ${rule[want]}`), c.content);
    assert.deepEqual([h.db.payment_requests[0].paid_on, h.db.payments.length, h.db.admin_audit.at(-1).detail.date], [want, 1, want]);
  }
  // 답을 못 받았으면(500) 들어갔는지 모른다 — 입금은 그 신청에 이은 채로 두고 신청 카드에서 이어서 승인한다. 글의 버튼으로는 더 넣지 않는다(§9.45.8)
  const u = setup(); u.db.failApprove = 500; await u.click(`bankreq:1:41:${K["2027-01-08"]}`); u.db.failApprove = 0;
  assert.match((await u.click(`bankreq:1:41:${K["2027-01-09"]}`)).content, /신청 카드에서 승인해 주세요/);
  assert.deepEqual([u.db.payments.length, u.db.payment_requests[0].paid_on, u.db.admin_audit.length], [0, "2027-01-08", 1]);
  const card = realCard(u); await card.press("payreq_ok:41");
  assert.match(card.screen.content, /결제한 날: \*\*2027-01-08\*\* → 전 규칙/);
  await card.press("payreq_set:41:20270109");
  assert.match(card.screen.content, /결제한 날: \*\*2027-01-09\*\* → 새 규칙/);
  await card.press("payreq_go:41:99"); await card.press("payreq_go:41:99"); await u.click(`bankreq:1:41:${K["2027-01-08"]}`);
  assert.deepEqual([u.db.payments.length, u.db.payment_requests[0].status, u.db.payment_requests[0].paid_on, u.db.admin_audit.at(-1).detail.date], [1, "approved", "2027-01-09", "2027-01-09"]);
  // 신청 없이 들어온 입금 — 기준일에 온 알림이고 은행 시각을 못 읽었으면 한 번 보라고 적는다 · 읽었으면 적지 않는다
  for (const [a, more] of [[{}, true], [{ occurred_at: NIGHT }, false], [{ posted_at: "2027-01-10T00:01:00+09:00" }, false]]) {
    const h = setup({ counterparty: "홍길동", ...a }); h.db.payment_requests.length = 0; h.clock(Date.parse("2027-01-10T10:00:00+09:00"));
    const c = (await h.click("bankok:1:99:p30")).content;
    assert.match(c, /\n결제한 날 2027-01-(09 · 새 규칙 · 2027-07-09|10 · 새 규칙 · 2027-07-10)까지/);
    assert.equal(/알림이 온 날로 적었어요/.test(c), more, c);
  }
});

test("§9.45.7 48시간 짝이 있으면 종전 그대로 — 후보 · 버튼 없음 · 추론 재료 표가 없어도 DM 은 간다", async () => {
  const h = e2e7({ autoKnown: true, tables: { payment_requests: [{ id: 41, status: "pending", student_name: "홍길동", student_id: 99, kind: "판수", games: 33, amount: 140000, created_at: agoD(1) }], students: [{ id: 99, name: "홍길동", status: "active" }] } });
  const r = await h.send(DEP33);
  assert.equal(r.body.match, "matched");
  assert.match(h.dms[0].text, /입금 확인 · 140,000원 · 홍길동 · 12\/2 09:14\n짝: 결제 신청 #41 · 판수/);
  assert.deepEqual([h.dms[0].components, h.db.payment_requests[0].status], [[], "pending"]);
  // 추론 재료 읽기가 터져도(students 표 없음 = 404) 짝 없는 입금 DM 은 간다
  const h2 = e2e7();
  delete h2.db.students;
  await h2.send(DEP33);
  assert.match(h2.dms[0].text, /짝 없는 입금 · 140,000원 · 홍길동/);
});

test("Item #261 새 수강생 판수 입금(banknew) — 최근 상담 utm_content · trainer_id · intake preferred_trainer_id 로 트레이너 자동 연결 (새로 안 받거나 듣던 분만 받는 트레이너면 원장 §9.91 · 직강은 원장 유지)", async () => {
  assert.equal(m.trainerNameFromUtm("hyuntae"), "현태");
  assert.equal(m.trainerNameFromUtm(" JUNGU "), "준구");
  assert.equal(m.trainerNameFromUtm("unknown"), null);
  assert.equal(m.trainerNameFromUtm(null), null);

  // ① 사이트 트레이너 페이지(utm_content: hyuntae) 상담 뒤 55,000원(10P) 입금 → 명부에도 없던 새 분이라 원장(4)이 맡는다(§9.91)
  let h = e2e7({
    tables: {
      staff: [
        { id: 2, name: "준구", role: "trainer", active: true },
        { id: 4, name: "무리", role: "owner", active: true },
        { id: 5, name: "현태", role: "trainer", active: true },
      ],
      consults: [{ id: 62, student_name: "홍길동", kind: "consult", fee: 0, paid_status: "unpaid", source: "site", trainer_id: null, utm_content: "hyuntae", created_at: agoD(1) }],
    },
  });
  await h.send("55,000원 입금\n홍길동62 → 내 토스뱅크 개인사업자 통장");
  const alertId = h.db.bank_alerts[0].id;
  const c = await h.click(`banknew:${alertId}:p10`);
  assert.match(c.content, /✅ 반영했어요/);
  assert.deepEqual([h.db.students[0].trainer_id ?? null, h.db.payment_requests[0].trainer_id, h.db.payment_requests[0].trainer_name, h.db.lesson_enrollments[0].trainer_id],
    [4, 4, "무리", 4], "새로 받지 않는 트레이너 링크로 온 새 분 — 원장(§9.91)");

  // ② 상담에 trainer_id 가 직접 지정돼 있으면 utm 보다 우선 — 듣던 분만 받는 준구면 새 분은 원장, 새 신청을 받는 사람이면 그대로
  h = e2e7({
    tables: {
      staff: [
        { id: 2, name: "준구", role: "trainer", active: true },
        { id: 4, name: "무리", role: "owner", active: true },
        { id: 5, name: "현태", role: "trainer", active: true },
      ],
      consults: [{ id: 63, student_name: "이영희", kind: "consult", fee: 0, paid_status: "unpaid", source: "site", trainer_id: 2, utm_content: "hyuntae", created_at: agoD(1) }],
    },
  });
  await h.send("55,000원 입금\n이영희 → 내 토스뱅크 개인사업자 통장");
  await h.click(`banknew:${h.db.bank_alerts[0].id}:p10`);
  assert.deepEqual([h.db.students[0].trainer_id, h.db.payment_requests[0].trainer_id, h.db.payment_requests[0].trainer_name], [4, 4, "무리"]);
  h = e2e7({
    tables: {
      staff: [{ id: 4, name: "무리", role: "owner", active: true }, { id: 5, name: "현태", role: "trainer", active: true }, { id: 8, name: "새트레이너", role: "trainer", active: true }],
      consults: [{ id: 65, student_name: "이영희", kind: "consult", fee: 0, paid_status: "unpaid", source: "site", trainer_id: 8, utm_content: "hyuntae", created_at: agoD(1) }],
    },
  });
  await h.send("55,000원 입금\n이영희 → 내 토스뱅크 개인사업자 통장");
  await h.click(`banknew:${h.db.bank_alerts[0].id}:p10`);
  assert.deepEqual([h.db.students[0].trainer_id, h.db.payment_requests[0].trainer_id], [8, 8]);

  // ③ 상담은 없고 intake_applications.preferred_trainer_id 만 있는 경우
  h = e2e7({
    tables: {
      intake_applications: [{ id: 12, real_name: "박민수", preferred_trainer_id: 5, created_at: agoD(1) }],
    },
  });
  await h.send("55,000원 입금\n박민수 → 내 토스뱅크 개인사업자 통장");
  await h.click(`banknew:${h.db.bank_alerts[0].id}:p10`);
  assert.deepEqual([h.db.students[0].trainer_id ?? null, h.db.payment_requests[0].trainer_id, h.db.payment_requests[0].trainer_name], [4, 4, "무리"]);

  // ④ 직강 상품(direct8 · kind='강의')은 consults.utm_content='hyuntae' 여도 여전히 원장(무리 #4)
  h = e2e7({
    tables: {
      consults: [{ id: 64, student_name: "김철수", kind: "consult", fee: 0, paid_status: "unpaid", source: "site", trainer_id: null, utm_content: "hyuntae", created_at: agoD(1) }],
    },
  });
  await h.send(DEP8);
  await h.click(`banknew:${h.db.bank_alerts[0].id}:direct8`);
  assert.deepEqual([h.db.students[0].trainer_id, h.db.payment_requests[0].trainer_id, h.db.payment_requests[0].trainer_name], [4, 4, "무리"]);
});

// ════════ Item #680 — bank-match done 수강생 자동 활성 전환 + 24시간 무수신 Dead-Man's Switch ════════
test("Item #680: bank-match 레슨 결제 승인 시 done 수강생 자동 active 전환 + trainer_id 빈칸 채움", async () => {
  const h = e2e7({
    autoKnown: true,
    tables: {
      students: [{ id: 45, name: "홍길동", status: "done", trainer_id: null, merged_into: null }],
    },
  });
  await h.send(DEP33);
  const s = h.db.students.find((x) => x.id === 45);
  assert.equal(s.status, "active", "done 수강생도 레슨 결제 자동 반영 후 active 로 전환되어야 함");
  assert.ok(Number(s.trainer_id) > 0, "비어 있던 trainer_id 가 채워져야 함");
});

test("Item #680 Dead-Man's Switch: <48h 침묵 · >=48h 1회 경고+쿨다운 · 24h 내 중복 0건 · 신규 수신 시 자동 복구 · 빈표/미설정 안전 no-op", async () => {
  const silent = { log() {}, warn() {}, error() {} };
  const baseMs = Date.parse("2026-12-23T09:00:00+09:00");
  const envOk = { BANK_ALERT_SECRET: SECRET };
  const alertsSent = [];
  const state = {};
  let latestRows = [];
  let nowMs = baseMs;

  const runCheck = (overrides = {}) => b.checkBankAlertSilence({
    sbSelect: overrides.sbSelect || (async () => latestRows),
    opsGet: async (k) => state[k] || null,
    opsSet: async (k, v) => { state[k] = v; },
    env: () => overrides.env || envOk,
    now: () => nowMs,
    log: silent,
    notify: async (msg) => { alertsSent.push(msg); return true; },
    ...overrides,
  });

  // 1) 빈 표 → 안전 no-op
  let r = await runCheck();
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["empty", false, 0]);

  // 2) 미설정(BANK_ALERT_SECRET 없음) → 안전 no-op
  r = await runCheck({ env: {} });
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["unconfigured", false, 0]);

  // 3) BANK_ALERT_SILENCE_ENABLED=0 → 비활성
  r = await runCheck({ env: { BANK_ALERT_SECRET: SECRET, BANK_ALERT_SILENCE_ENABLED: "0" } });
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["disabled", false, 0]);

  // 4) DB 오류(표 미존재 등) → throw 없이 안전 반환
  r = await runCheck({ sbSelect: async () => { const e = new Error("PGRST205"); e.status = 404; throw e; } });
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["error", false, 0]);

  // 5) 47시간 59분 전 수신 (<48h) → 침묵
  latestRows = [{ id: 100, received_at: new Date(baseMs - (48 * 3600_000 - 60_000)).toISOString() }];
  r = await runCheck();
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["ok", false, 0]);

  // 6) 49시간 전 수신 (>=48h) → 1회 경고 + ops_state 쿨다운 기록 (비-PII 문구 확인)
  latestRows = [{ id: 100, received_at: new Date(baseMs - 49 * 3600_000).toISOString() }];
  r = await runCheck();
  assert.equal(r.status, "alerted");
  assert.equal(r.alerted, true);
  assert.equal(r.hoursSilent, 49);
  assert.equal(alertsSent.length, 1);
  assert.match(alertsSent[0], /49시간째 수신되지 않았습니다/);
  assert.doesNotMatch(alertsSent[0], /<@|@everyone|@here/, "멘션 없음");
  assert.match(alertsSent[0], /MacroDroid/);
  assert.ok(state[b.SILENCE_STATE_KEY], "ops_state 쿨다운 키가 저장되어야 함");

  // 7) 2시간 뒤 재틱 (24h 쿨다운 이내) → 중복 경고 0건
  nowMs = baseMs + 2 * 3600_000;
  r = await runCheck();
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["cooldown", false, 1]);

  // 8) 25시간 뒤 재틱 (24h 쿨다운 경과, 여전히 미수신) → 1회 추가 경고
  nowMs = baseMs + 25 * 3600_000;
  r = await runCheck();
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["alerted", true, 2]);
  assert.equal(r.hoursSilent, 74);

  // 9) 새 bank_alerts 수신(1시간 전) → 자동 정상 복귀(침묵)
  latestRows = [{ id: 101, received_at: new Date(nowMs - 3600_000).toISOString() }];
  r = await runCheck();
  assert.deepEqual([r.status, r.alerted, alertsSent.length], ["ok", false, 2]);
});

test("무수신 감시 — 같은 끊김엔 10분 틱이 사흘 돌아도 하루 한 번 · 다시 끊기면 새로 센다", async () => {
  const state = {}, sent = [], H = 3600_000;
  let last = Date.parse("2026-12-20T00:00:00Z"), nowMs = last;
  const tick = () => b.checkBankAlertSilence({ sbSelect: async () => [{ id: 1, received_at: new Date(last).toISOString() }],
    opsGet: async (k) => state[k] || null, opsSet: async (k, v) => { state[k] = v; }, env: () => ({ BANK_ALERT_SECRET: SECRET }),
    now: () => nowMs, log: { warn() {} }, notify: async () => { sent.push((nowMs - last) / H); return true; } });
  for (; nowMs < last + 5 * 24 * H; nowMs += 600_000) await tick();
  assert.deepEqual(sent, [48, 72, 96]);
  // 다시 받음 → 정상 → 새 끊김(짧은 임계여도 옛 쿨다운에 안 묶인다)
  last = nowMs; assert.equal((await tick()).status, "ok");
  state[b.SILENCE_STATE_KEY].alertedAt = new Date(last + 47 * H).toISOString();
  nowMs = last + 48 * H; assert.equal((await tick()).status, "alerted");
  assert.equal(sent.length, 4);
});

test("무수신 감시 — 기록을 못 읽거나 못 적으면 보내지 않는다 · 채널에 못 올리면 기록을 되돌려 다음 틱에 다시", async () => {
  const nowMs = Date.parse("2026-12-24T00:00:00Z"), sent = [];
  let state = null, ok = true;
  const run = (o = {}) => b.checkBankAlertSilence({ sbSelect: async () => [{ id: 1, received_at: "2026-12-20T00:00:00Z" }],
    opsGet: async () => state, opsSet: async (_, v) => { state = v; }, env: () => ({ BANK_ALERT_SECRET: SECRET }), now: () => nowMs, log: { warn() {} },
    notify: async (m) => { if (ok) sent.push(m); return ok; }, ...o });
  const boom = async () => { throw new Error("db"); };
  assert.equal((await run({ opsGet: boom })).status, "error");
  assert.equal((await run({ opsSet: boom })).status, "error");
  assert.equal(sent.length, 0);
  ok = false; assert.equal((await run()).status, "notify_skipped");
  ok = true; assert.equal((await run()).status, "alerted");
  assert.equal((await run()).status, "cooldown");
  assert.equal(sent.length, 1);
});

// ── 사업자계좌 분리(Item 687) — 가짜 푸시 모양 · 계좌 번호 없음 ──
const BIZ_IN = "290,000원 입금\n홍길동 → 내 토스뱅크 개인사업자 통장";
const PERSONAL_IN = "50,000원 입금\n홍길동 → 내 토스뱅크 통장";
const PERSONAL_OUT = "30,000원 출금\n내 토스뱅크 통장 → 홍길동";
const KB_IN = "[KB]12/20 10:00\n홍길동\n전자금융입금\n10,000\n잔액100,000";

test("사업자계좌 분리 — 도착 통장이 사업자면 toss · 다른 내 통장이면 toss_personal · KB 면 kb · 단서 없으면 그대로", () => {
  assert.equal(b.scopeAccount("toss", BIZ_IN, {}), "toss");
  assert.equal(b.scopeAccount("toss", PERSONAL_IN, {}), "toss_personal");
  assert.equal(b.scopeAccount("toss", PERSONAL_OUT, {}), "toss_personal");
  assert.equal(b.scopeAccount("toss", KB_IN, {}), "kb");
  assert.equal(b.scopeAccount("toss", "홍길동님이 10,000원을 보냈어요", {}), "toss", "단서 없는 옛 모양은 종전대로");
  assert.equal(b.scopeAccount("sabi", PERSONAL_IN, {}), "sabi", "toss 가 아니면 손대지 않는다");
  assert.equal(b.scopeAccount("toss", "10,000원 입금\n홍길동 → 내 토스뱅크 MRI 통장", { BANK_BUSINESS_HINT: "MRI, 개인사업자" }), "toss", "env 로 사업자 표시 낱말 지정");
  assert.equal(b.scopeAccount("toss", BIZ_IN, { BANK_BUSINESS_HINT: "MRI" }), "toss_personal", "env 를 주면 기본 낱말 대신 그것만");
});

test("사업자계좌 분리 — 개인 토스 · KB 입금은 저장만 하고 짝 찾기(대사)에 들어가지 않는다 · 사업자 입금은 들어간다", async () => {
  const silent = { log() {}, warn() {}, error() {} };
  const rows = []; const matched = [];
  const api = b.createBankAlerts({ secret: () => SECRET, now: () => RECV, log: silent, env: {},
    insert: async (r) => { rows.push(r); return { id: rows.length, ...r }; }, afterSave: async (row) => { matched.push(row.account_key); return { match_status: "none" }; } });
  const send = async (content) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
    await api.handle({ body: `account=toss\n---\n${content}`, headers: { "x-bank-alert-key": SECRET } }, res);
    return res;
  };
  for (const t of [PERSONAL_IN, KB_IN, BIZ_IN]) assert.equal((await send(t)).code, 200);
  assert.deepEqual(rows.map((r) => r.account_key), ["toss_personal", "kb", "toss"]);
  assert.deepEqual(matched, ["toss"], "사업자 통장 줄만 대사로");
  for (const r of rows) assert.match(r.account_key, /^[a-z][a-z0-9_]{1,23}$/, "표 check 제약 모양");
});

// ═══════════════ §9.45.8 두 번 들어가는 것 막기 — 이름 · 금액은 전부 가짜 ═══════════════
const LIVE = require("../config/payments.js").DEPOSIT_PRODUCTS;       // 실제 가격표(가격이 바뀌면 이 시험도 같이 본다)
const JAN = KST("2027-01-01T10:00:00");
const dep = (amount, who = "홍길동") => `${amount.toLocaleString("ko-KR")}원 입금\n${who} → 내 토스뱅크 개인사업자 통장`;
const reqRow = (id, amount, games, o = {}) => ({ id, status: "pending", student_name: "홍길동", student_id: 99, kind: "판수", games, amount, trainer_id: 5, trainer_name: "현태",
  pay_channel: null, requested_by: "app:1", created_at: new Date(JAN - 3600_000).toISOString(), paid_on: "2027-01-01", ...o });
const guard7 = (reqs = [], o = {}) => e2e7({ autoKnown: true, products: LIVE, start: JAN, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5, remain: 2 }], payment_requests: reqs }, ...o });

test("§9.45.8 열네 가지 — 신청과 입금이 어긋나도 포인트는 한 번만 들어간다", async () => {
  const cases = [
    ["옛 가격 신청 45,000 · 새 가격 55,000 입금", [reqRow(41, 45000, 10)], [55000], 0, "conflict"],
    ["새 가격 신청 55,000 · 옛 가격 45,000 입금", [reqRow(41, 55000, 10)], [45000], 0, "conflict"],
    ["신청 없이 옛 가격 45,000(1월부터는 묻는다 §9.92)", [], [45000], 0, "ask"],
    ["신청 90,000 · 입금 90,000", [reqRow(41, 90000, 20)], [90000], 0, "matched"],
    ["신청 없이 90,000(1월부터는 묻는다)", [], [90000], 0, "ask"],
    ["신청 135,000 · 입금 135,000", [reqRow(41, 135000, 30)], [135000], 0, "matched"],
    ["신청 없이 135,000", [], [135000], 30, "auto"],
    ["신청 없이 새 가격 55,000", [], [55000], 10, "auto"],
    ["신청 110,000 · 입금 110,000", [reqRow(41, 110000, 20)], [110000], 0, "matched"],
    ["신청 없이 110,000(가격표에 없음)", [], [110000], 0, "ask"],
    ["옛 가격 신청 90,000 · 105,000 입금", [reqRow(41, 90000, 21)], [105000], 0, "conflict"],
    ["옛 가격 신청 140,000 · 150,000 입금(직강 8시간과 값이 같다)", [reqRow(41, 140000, 33)], [150000], 0, "ask"],
    ["신청 150,000 · 입금 150,000", [reqRow(41, 150000, 30)], [150000], 0, "matched"],
    ["신청 없이 150,000(직강 8시간과 값이 같다)", [], [150000], 0, "ask"],
    ["신청 45,000 · 입금 45,000", [reqRow(41, 45000, 10)], [45000], 0, "matched"],
    ["50시간 지난 신청 45,000 · 입금 45,000", [reqRow(41, 45000, 10, { created_at: new Date(JAN - 50 * 3600_000).toISOString() })], [45000], 0, "button"],
    ["신청 90,000 · 입금자 이름이 다름", [reqRow(41, 90000, 20)], [90000], 0, "ask", "박영수"],
    ["신청 45,000 · 45,000 뒤에 차액 10,000", [reqRow(41, 45000, 10)], [45000, 10000], 0, "ask"],
  ];
  for (const [name, reqs, amounts, pts, want, who] of cases) {
    const h = guard7(reqs);
    for (const a of amounts) await h.send(dep(a, who));
    assert.equal(h.points(), pts, `${name} — 입금만으로 들어간 포인트`);
    assert.equal(h.dms.length, amounts.length, `${name} — 입금마다 DM 한 통`);
    const t = h.last().text;
    if (want === "conflict") {
      const q = reqs[0], n = (x) => x.toLocaleString("ko-KR");
      assert.ok(t.includes(`받은 금액: ${n(amounts[0])}원`) && t.includes(`있는 신청: 결제 신청 #41 · ${n(q.amount)}원 · ${q.games}P · 대기 중`), `${name} — 받은 금액 · 신청 금액 · 번호`);
      assert.deepEqual(h.buttons().map((c) => c.custom_id.split(":")[0]), ["bankgo", "bankno"], name);
      // 신청대로 승인하면 신청 포인트만, 입금대로 넣고 신청을 승인하려 하면 한 번 더 묻는다
      const viaCard = await h.card(41);
      assert.equal(viaCard.approved, true, name);
      assert.equal(h.points(), q.games, `${name} — 신청 승인 한 번`);
      const h2 = guard7(reqs.map((x) => ({ ...x, status: "pending" })));
      await h2.send(dep(amounts[0]));
      assert.match((await h2.click(h2.buttons()[0].custom_id)).content, /^✅ 반영했어요/, name);
      const once = h2.points();
      const g = await h2.card(41);
      assert.deepEqual([g.warn, h2.points()], [true, once], `${name} — 이미 들어간 뒤 신청 승인은 확인부터`);
    } else if (want === "auto") assert.match(t, /자동 반영했어요/, name);
    else if (want === "matched") {
      assert.match(t, /짝: 결제 신청 #41/, name);
      assert.equal((await h.card(41)).approved, true, name);
      assert.equal(h.points(), reqs[0].games, name);
    } else if (want === "button") assert.equal(h.buttons()[0].custom_id.split(":")[0], "bankreq", name);
  }
});

test("§9.45.8 제대로 두 번 산 분은 막지 않는다 — 신청 둘 · 입금 둘", async () => {
  const h = guard7([reqRow(41, 45000, 10), reqRow(42, 90000, 20)]);
  await h.send(dep(45000)); await h.send(dep(90000));
  assert.deepEqual(h.db.bank_alerts.map((a) => a.match_ref), [41, 42]);
  assert.deepEqual([(await h.card(41)).approved, (await h.card(42)).approved, h.points()], [true, true, 30]);
});

test("§9.45.8 같은 날 같은 금액 두 번 — 신청 둘 · 글자가 똑같은 입금 둘도 하나씩 이어진다", async () => {
  const h = guard7([reqRow(41, 55000, 10), reqRow(42, 55000, 10)]);
  await h.send(dep(55000));
  assert.match(h.last().text, /짝 후보가 2개라 못 골랐어요/);
  h.tick(30 * 60_000);
  await h.send(dep(55000));
  assert.deepEqual(h.buttons().map((c) => c.label), ["새 입금", "같은 입금"]);
  await h.click(h.buttons()[0].custom_id);
  assert.deepEqual([(await h.card(41)).approved, (await h.card(42)).approved, h.points()], [true, true, 20]);
  assert.deepEqual(h.db.bank_alerts.map((a) => a.match_ref), [41, 42], "입금 하나에 신청 하나");
});

test("§9.45.8 신청 없이 같은 금액을 두 번 보낸 분 — 「새 입금」이면 한 번 더 들어가고 「같은 입금」이면 그대로", async () => {
  const h = guard7();
  await h.send(dep(55000));
  assert.equal(h.points(), 10);
  h.tick(90 * 60_000);
  const r = await h.send(dep(55000));
  assert.deepEqual([r.body.saved, h.points()], [true, 10], "저장은 하고 포인트는 넣지 않는다");
  assert.match(h.last().text, /^💰 새 입금인지 확인 필요 · 55,000원 · 홍길동 · 1\/1 11:30\n글자가 똑같은 알림이 또 와서 아직 아무것도 넣지 않았어요\n앞에 같은 이름과 금액으로 들어온 때: 1\/1 10:00 · 결제 신청 #\d+\n→ 통장에 두 번 찍혀 있으면 「새 입금」 · 한 번이면 「같은 입금」$/);
  const [yes, no] = h.buttons().map((c) => c.custom_id);
  assert.deepEqual(await h.click(yes, "someone"), { ephemeral: "원장만 누를 수 있어요" });
  assert.match((await h.click(no)).content, /같은 입금으로 두었어요/);
  assert.equal(h.points(), 10);
  assert.match((await h.click(yes)).content, /자동 반영했어요/, "잘못 눌렀으면 남은 버튼으로 되돌릴 수 있다");
  assert.equal(h.points(), 20);
  assert.match((await h.click(yes)).content, /이미 결제 신청 #\d+ 로 처리됐어요/);
  assert.equal(h.points(), 20, "두 번 눌러도 한 번");
  const h2 = guard7();
  await h2.send(dep(55000)); h2.tick(3600_000); await h2.send(dep(55000));
  const id = h2.buttons()[0].custom_id;
  await Promise.all([h2.click(id), h2.click(id), h2.click(id)]);
  assert.equal(h2.points(), 20, "동시에 눌러도 한 번");
});

test("§9.45.8 1분 기준 — 59초 · 60초는 폰이 두 번 보낸 것 · 61초부터 묻는다 · 버린 횟수는 로그에(이름 · 금액 없음)", async () => {
  for (const [sec, asks] of [[3, false], [59, false], [60, false], [61, true]]) {
    const h = guard7();
    await h.send(dep(55000)); h.tick(sec * 1000);
    const r = await h.send(dep(55000));
    assert.deepEqual([r.body.saved, h.dms.length, h.db.bank_alerts.length, h.points()], asks ? [true, 2, 2, 10] : [false, 1, 1, 10], `${sec}초`);
    if (!asks) assert.ok(h.logs.some((l) => l === `[bank-alert] duplicate account=toss dir=in gap=${sec}s dropped=1`), h.logs.join("|"));
    assert.ok(!h.logs.some((l) => /홍길동|55,?000/.test(l)), "로그에 이름 · 금액 없음");
  }
});

test("§9.45.8 답하지 않은 · 「같은 입금」인 알림은 돈으로 세지 않는다 — 신청의 짝으로 이어지지 않는다", async () => {
  const h = guard7();
  await h.send(dep(55000)); h.tick(3600_000); await h.send(dep(55000));
  await h.click(h.buttons()[1].custom_id);
  h.db.payment_requests.push(reqRow(77, 55000, 10, { created_at: new Date(JAN + 2 * 3600_000).toISOString() }));
  const g = await h.card(77);
  assert.deepEqual([g.warn, g.link ?? null, h.points()], [true, null, 10]);
  assert.match(g.lines.join("\n"), /들어간 포인트: 결제 신청 #\d+ · 55,000원 · 10P/);
  assert.equal((await h.card(77, g.latest)).approved, true, "따로 들어온 돈이라고 확인하면 승인된다");
});

test("§9.45.8 가족 이름으로 보낸 입금 — 저절로 넣지 않고 신청 승인은 막지 않는다", async () => {
  const h = guard7([reqRow(41, 55000, 10)]);
  await h.send(dep(55000, "홍부모"));
  assert.equal(h.points(), 0);
  assert.equal((await h.card(41)).approved, true);
  assert.equal(h.points(), 10);
});

test("§9.45.8 읽기 · 기록이 안 되면 넣지 않는다 — 신청을 못 읽음 · 카드 확인을 못 읽음 · DM 실패 · 본 신청이 바뀜", async () => {
  const h = guard7([reqRow(41, 45000, 10)]);
  await h.send(dep(55000));
  const go = h.buttons()[0].custom_id;
  h.db.payment_requests.push(reqRow(43, 90000, 20));
  assert.match((await h.click(go)).content, /그 사이 신청이 바뀌었어요/);
  assert.equal(h.points(), 0);
  const h2 = guard7();
  delete h2.db.payment_requests;
  await h2.send(dep(55000));
  assert.equal(h2.points(), 0);
  assert.match(h2.last().text, /지난 결제 신청을 못 읽어서 넣지 않았어요/);
  const h3 = guard7([reqRow(41, 55000, 10)]);
  delete h3.db.bank_alerts;
  const g = await h3.match.approvalGuard(h3.db.payment_requests[0], 99);
  assert.deepEqual([g.warn, /못 읽어서/.test(g.lines.join())], [true, true]);
  const h4 = guard7([], { dmOk: () => false });
  await h4.send(dep(55000)); h4.tick(3600_000); await h4.send(dep(55000));
  assert.ok(h4.db.bank_alerts[1].notify_failed_at, "DM 이 안 가면 표시가 남는다");
  assert.equal(h4.points(), 10);
});

test("§9.45.8 server.js — 신청 승인은 확인을 거친 뒤에만 쓴다 · 새 버튼이 두 정규식에 다 있다", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "server.js"), "utf8");
  assert.match(src, /const write = \(\) => sbPatch\("payment_requests", `id=eq\.\$\{reqId\}&status=eq\.pending`, patch\);/, "대기 중일 때만 바꾼다");
  assert.match(src, /approve \? await bankMatch\.approveCard\(q, target\.id, \{[^}]*patch: write, sameDay: [^\n]*\}\) : \{ patched: await write\(\) \}/, "승인은 확인과 한 묶음으로만");
  assert.match(src, /onDropped: \(row\) => \{ if \(bankChannel\) bankChannel\.onDropped\(row\); \}/);
  assert.match(src, /\^payreq_\(ok\|no\|go\|sure\|/);
  assert.match(src, /handleBankButton\(itx, \{ match: bankMatch, ownerId: process\.env\.MRI_OWNER_ID \}\)/);
  assert.match(src, /bankMatch\.renotify\(\)/);
  for (const k of ["ok", "new", "req", "no", "go", "rep", "same"]) assert.ok(m.BUTTON_RE.test(`bank${k}:7`), k);
});

// ═══════════════ §9.45.8 독립 검토에서 나온 것(2026-12-31) — 앞의 기호는 검토 보고서의 번호 · 이름 · 금액은 전부 가짜 ═══════════════
const HR = 3600_000, MN = 60_000, DY = 86400_000;
const atH = (h) => new Date(JAN + h * HR).toISOString();
const wait5 = () => new Promise((r) => setTimeout(r, 5));
const never = new Promise(() => {});
const oneStudent = () => [{ id: 99, name: "홍길동", status: "active", trainer_id: 5, remain: 2 }];
const alert7 = (o) => ({ id: 7, account_key: "toss", direction: "in", amount: 55000, counterparty: "홍길동", received_at: atH(0), match_status: "none", match_kind: null, match_ref: null, notified_at: atH(0), notify_failed_at: null, ...o });
// 같은 DB 를 보는 서버 두 대(DB 왕복 5ms)
const twoServers = (tables = {}, o = {}) => {
  const hook = { select: wait5, insert: wait5, patched: wait5 }, state = {};
  const t = { bank_alerts: [], payment_requests: [], intake_applications: [], consults: [], students: oneStudent(), student_aliases: [], staff: [{ id: 5, name: "현태", role: "trainer", active: true }], payments: [], lesson_enrollments: [], ...tables };
  return [guard7([], { hook, tables: t, state, ...o }), guard7([], { hook, tables: t, state, idBase: 500, ...o }), t];
};
// 서버가 다시 켜짐 — DB 와 ops_state 는 그대로 · 메모리는 새로
const reboot = (h, ms, o = {}) => guard7([], { tables: h.db, state: h.state, start: JAN + ms, idBase: 500, ...o });
// 디스코드에서 버튼을 누른 것 — acked 를 나눠 쓰면 한 번 누른 것이 서버 두 대에 간 것
const press = (h, customId, { acked = { n: 0 }, editFails = false, userId = "owner1", message = "앞 글\n→ 안내" } = {}) => {
  const log = [];
  const itx = { isButton: () => true, customId, user: { id: userId }, message: { content: message },
    deferUpdate: async () => { log.push("defer"); if (acked.n++) throw new Error("already acknowledged"); },
    editReply: async (x) => { log.push("edit"); if (editFails) throw new Error("network"); itx.edited = x; },
    followUp: async (x) => { log.push("follow"); (itx.follows ||= []).push(x); } };
  return m.handleBankButton(itx, { match: h.match, ownerId: "owner1", log: { error() {} } }).then(() => ({ log, edited: itx.edited, follows: itx.follows || [] }));
};
const lecture = async () => { const h = guard7(); await h.send(dep(290000)); h.tick(3 * DY); await h.send(dep(290000)); return h; };   // 직강 금액 = 자동 아님 · 버튼으로 고른다

test("§9.45.8 A1 「새 입금」의 답이 화면에 안 닿아도 다시 누르면 고를 버튼이 돌아온다 · 누르지 않아도 다시 알린다", async () => {
  const h = await lecture();
  await h.match.renotify();
  const yes = h.buttons()[0].custom_id;
  const first = await press(h, yes, { editFails: true });
  assert.equal(first.edited, undefined);
  const row = h.db.bank_alerts[1];
  assert.ok(row.notify_failed_at, "답이 안 닿은 줄은 표시가 남는다");
  h.tick(10 * MN); await h.match.renotify();
  assert.match(h.last().text, /^다시 알려요 · /);
  assert.ok(h.buttons().some((c) => /^bankok:/.test(c.custom_id)), "다시 알린 DM 에도 고를 버튼이 있다");
  const again = await press(h, yes);
  assert.ok(again.edited.components[0].components.some((c) => /^bankok:/.test(c.custom_id)));
  assert.deepEqual([row.match_ref ?? null, row.notify_failed_at, h.points()], [null, null, 0], "보여 주기만 했다");
});
test("§9.45.8 A2 「새 입금」을 빠르게 두 번 — 어느 답이 남아도 고를 버튼이 있다", async () => {
  const h = await lecture(), yes = h.buttons()[0].custom_id;
  const rs = await Promise.all([h.click(yes), h.click(yes)]);
  assert.ok(rs.every((r) => r.ephemeral || r.components.length));
  assert.equal(rs.filter((r) => r.components).length, 1);
});
test("§9.45.8 A3 이미 넣은 입금에 「같은 입금」을 누르면 넣은 신청을 말한다", async () => {
  const h = guard7();
  await h.send(dep(55000)); h.tick(HR); await h.send(dep(55000));
  const [yes, no] = h.buttons().map((c) => c.custom_id);
  await h.click(yes);
  const r = await h.click(no);
  assert.doesNotMatch(r.content, /넣은 포인트 없음/);
  assert.match(r.content, /이미 결제 신청 #\d+ 로 처리됐어요/);
  assert.deepEqual([h.points(), h.db.bank_alerts[1].match_status], [20, "matched"]);
});
test("§9.45.8 A4 누른 것을 먼저 잡고 처리한다 — DB 가 느려도 디코 3초 제한에 안 걸린다 · 남이 누르면 그대로", async () => {
  const seen = []; const hook = { select: async () => { seen.push("db"); } };
  const h = guard7([], { hook });
  await h.send(dep(55000)); h.tick(HR); await h.send(dep(55000)); seen.length = 0;
  const id = h.buttons()[0].custom_id;
  const other = await press(h, id, { userId: "someone" });
  assert.deepEqual([other.log, other.follows[0].ephemeral, seen.length, h.points()], [["defer", "follow"], true, 0, 10]);
  const r = await press(h, id, { message: `긴 글 ${"가".repeat(1900)}` });
  assert.deepEqual(r.log, ["defer", "edit"]);
  assert.ok(r.edited.content.length <= 1900 && /자동 반영했어요/.test(r.edited.content), "앞 글이 길어도 답은 잘리지 않는다");
  assert.equal(h.points(), 20);
});

test("§9.45.8 B1 사흘 전 신청을 방금 승인한 뒤 다른 금액이 들어오면 묻는다(승인한 때로 잰다)", async () => {
  const h = guard7([reqRow(41, 45000, 10, { created_at: atH(-72) })]);
  assert.equal((await h.card(41)).approved, true);
  h.tick(5 * MN); await h.send(dep(55000));
  assert.equal(h.points(), 10);
  assert.match(h.last().text, /최근 승인한 신청이 있어서 저절로 넣지 않았어요/);
});
test("§9.45.8 B2 신청을 고쳐 다시 낸 분 — 입금과 짝지어 승인한 신청이 있으면 옛 신청 승인은 묻는다", async () => {
  const h = guard7([reqRow(41, 45000, 10, { created_at: atH(-2) }), reqRow(42, 55000, 10)]);
  await h.send(dep(55000)); assert.equal(h.db.bank_alerts[0].match_ref, 42);
  assert.equal((await h.card(42)).approved, true);
  h.tick(HR);
  const g = await h.card(41);
  assert.deepEqual([g.warn, h.points()], [true, 10]);
  assert.match(g.lines.join("\n"), /들어간 포인트: 결제 신청 #42 · 55,000원 · 10P/);
});
test("§9.45.8 B3 명부 번호 없이 별칭 · 디코 닉 · 입금자명으로 올린 대기 신청도 본다 — 남의 신청으로는 안 묻는다", async () => {
  const cases = [["길동이", {}, true], ["닉가짜", {}, true], ["아무개", { memo: "입금자 홍길동" }, true], ["박영수", {}, false], ["홍길", {}, false]];
  for (const [name, o, asks] of cases) {
    const h = guard7([reqRow(41, 45000, 10, { student_id: null, student_name: name, requested_by: "555", ...o })]);
    h.db.students[0].discord_nick = "닉가짜#1234";
    h.db.student_aliases.push({ id: 1, student_id: 99, alias: "길동이" });
    await h.send(dep(55000));
    assert.equal(h.points(), asks ? 0 : 10, name);
  }
});

test("§9.45.8 C1 시각이나 잔액이 있는 알림이 뒤에 또 오면 예전처럼 한 줄", async () => {
  for (const text of ["[KB]01/01 09:59\n778899**012\n홍길동\n전자금융입금\n10,000\n잔액1,234,567", "[KB]01/01 09:59\n778899**012\n홍길동\n전자금융입금\n10,000", "홍길동님 55,000원 입금\n잔액 1,234,567원"]) {
    const h = guard7([], { account: "sabi" });
    await h.send(text); h.tick(2 * MN);
    assert.ok(h.db.bank_alerts[0].occurred_at || h.db.bank_alerts[0].balance, text);
    assert.deepEqual([(await h.send(text)).body.duplicate, h.db.bank_alerts.length], [true, 1], text);
  }
});

test("§9.45.8 D1 입금 줄에는 적혔는데 답만 끊김 — 다시 읽어서 이어 간다", async () => {
  let once = true;
  const hook = { patched: async (t, p) => { if (once && t === "bank_alerts" && p.match_kind === "payment_request") { once = false; throw new Error("fetch failed"); } } };
  const h = guard7([], { hook });
  await h.send(dep(55000));
  assert.deepEqual([h.points(), h.db.payment_requests.map((q) => q.status)], [10, ["approved"]]);
  assert.match(h.last().text, /자동 반영했어요/);
});
test("§9.45.8 D1 거둔 신청에 이어진 채 남은 줄 — 처리됐다고 하지 않고 고를 버튼을 준다", async () => {
  const h = guard7([reqRow(41, 55000, 10, { status: "void", requested_by: "bank:7", decided_by: "bank:7" })]);
  h.db.bank_alerts.push(alert7({ match_status: "matched", match_kind: "payment_request", match_ref: 41 }));
  const r = await h.click("bankok:7:99:p10");
  assert.doesNotMatch(r.content, /이미 .*처리/);
  await h.click(r.components[0].components[0].custom_id);
  assert.equal(h.points(), 10);
});
test("§9.45.8 D1 승인 답이 끊김 — 승인됐으면 반영으로, 모르면 거두고 두 번 넣지 않는다", async () => {
  const cut = (when) => { let once = true; return { [when]: async (t, p) => { if (once && t === "payment_requests" && p.status === "approved") { once = false; throw new Error("fetch failed"); } } }; };
  const a = guard7([], { hook: cut("patched") });              // DB 에는 승인됨
  await a.send(dep(55000));
  assert.deepEqual([a.points(), a.db.payment_requests.map((q) => q.status), !!a.db.bank_alerts[0].match_ref], [10, ["approved"], true]);
  const c = guard7([], { hook: cut("patch") });                // DB 에 안 감
  await c.send(dep(55000));
  assert.deepEqual([c.points(), c.db.payment_requests.map((q) => q.status), c.db.bank_alerts[0].match_ref], [0, ["void"], null]);
  await c.click(c.buttons()[0].custom_id);
  assert.equal(c.points(), 10);
});
test("§9.45.8 D2 DB 가 승인을 거부하면 만들던 신청을 거둔다 — 카드 없는 대기 신청이 안 남는다", async () => {
  let bad = true;
  const hook = { patch: async (t, p) => { if (bad && t === "payment_requests" && p.status === "approved") throw Object.assign(new Error("x"), { status: 400, body: JSON.stringify({ message: "잠긴 달" }) }); } };
  const h = guard7([], { hook });
  await h.send(dep(55000)); bad = false;
  assert.match(h.last().text, /DB 가 승인을 거부했어요 — 잠긴 달 · 만들던 신청은 거뒀어요/);
  assert.deepEqual(h.db.payment_requests.map((q) => q.status), ["void"]);
  assert.match((await h.click(h.buttons()[0].custom_id)).content, /^✅ 반영했어요/);
  assert.equal(h.points(), 10);
});
test("§9.45.8 D3 넣는 도중 서버가 꺼짐 — 10분 · 1시간 · 하루 뒤 알리기만 하고, 버튼을 누르면 한 번 들어간다", async () => {
  const hook = { patched: async (t, p) => { if (t === "bank_alerts" && p.match_kind === "payment_request") await never; } };
  const h = guard7([], { hook });
  await h.match.renotify();
  h.send(dep(55000)); await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([h.points(), h.dms.length, h.db.payment_requests[0].status, h.db.bank_alerts[0].match_kind], [0, 0, "pending", "payment_request"]);
  let n = 0, last = null;
  for (let ms = 5 * MN; ms <= 25 * DY; ms += 25 * MN) { const s = reboot(h, ms); await s.match.renotify(); n += s.dms.length; if (s.dms.length) last = s; }
  assert.ok(n >= 1 && n <= 4, `${n}통`);
  assert.equal(h.points(), 0, "알리기는 넣지 않는다");
  assert.match(last.last().text, /승인 전에 멈췄어요 · 포인트는 아직 안 들어갔어요/);
  const ids = last.buttons().map((c) => c.custom_id);
  assert.match(ids[0], /^bankreq:/); assert.match(ids[1], /^payreq_no:/);
  await Promise.all([last.click(ids[0]), last.click(ids[0])]);
  assert.match((await last.click(ids[0])).content, /이미 결제 신청 #\d+ 로 처리됐어요/);
  assert.equal(h.points(), 10);
});
test("§9.45.8 D4 묻는 DM 이 안 가면 다시 알린다 — 닿으면 끝", async () => {
  let ok = false;
  const h = guard7([reqRow(41, 45000, 10)], { dmOk: () => ok });
  await h.match.renotify();
  await h.send(dep(55000));
  assert.deepEqual([h.points(), !!h.db.bank_alerts[0].notify_failed_at], [0, true]);
  h.tick(9 * MN); assert.equal((await h.match.renotify()).due, 0, "9분에는 아직");
  h.tick(MN); assert.deepEqual(await h.match.renotify(), { due: 1, sent: 0, failed: 1 });
  h.tick(5 * MN); assert.equal((await h.match.renotify()).due, 0, "같은 차례에 두 번 안 보낸다");
  ok = true; h.tick(45 * MN); assert.equal((await h.match.renotify()).sent, 1);
  assert.match(h.last().text, /^다시 알려요 · 앞 알림이 안 갔을 수 있는 입금이에요\n💰 입금 확인 필요 · 55,000원 · 홍길동/);
  assert.deepEqual(h.buttons().map((c) => c.custom_id.split(":")[0]), ["bankgo", "bankno"]);
  const n = h.dms.length;
  for (let i = 0; i < 40; i++) { h.tick(DY); await h.match.renotify(); }
  assert.deepEqual([h.dms.length, h.points()], [n, 0]);
});

test("§9.45.8 E1 배포 앞에 보낸 버튼 — 한 번 더 묻고 그다음 한 번만", async () => {
  const h = guard7([reqRow(41, 45000, 10)]);
  h.db.bank_alerts.push(alert7());
  const r = await h.click("bankok:7:99:p10"); assert.match(r.content, /한 번 더 확인/);
  const go = r.components[0].components[0].custom_id;
  await Promise.all([h.click(go), h.click(go), h.click("bankok:7:99:p10")]);
  assert.equal(h.points(), 10);
});
test("§9.45.8 E2 「새 수강생」을 동시에 두 번 — 포인트 한 번 · 예비 명부 한 줄", async () => {
  const h = guard7(); h.db.students.length = 0;
  await h.send(dep(55000, "김새롬"));
  const id = h.buttons()[0].custom_id;
  await Promise.all([h.click(id), h.click(id)]);
  assert.deepEqual([h.points(), h.db.students.length], [10, 1]);
});
test("§9.45.8 E3 한 입금이 글 모양만 다른 알림 둘로 같은 순간에 와도 한 번만 넣고 묻는다", async () => {
  const h = guard7([], { hook: { select: wait5, insert: wait5 } });
  await Promise.all([h.send(dep(55000)), h.send("홍길동님 55,000원 입금")]);
  assert.deepEqual([h.db.bank_alerts.length, h.points()], [2, 10]);
  assert.match(h.last().text, /저절로 넣지 않았어요/);
});
test("§9.45.8 E4 금액이 다른 두 묶음을 나눠 보내면 둘 다 저절로", async () => {
  const h = guard7(); await h.send(dep(55000)); h.tick(MN); await h.send(dep(105000));
  assert.equal(h.points(), 30);
});

test("§9.45.8 F1 배포로 서버가 겹침 — 한 번 누른 버튼은 먼저 잡은 서버만 처리한다", async () => {
  const [a, c] = twoServers({ bank_alerts: [alert7()] });
  const acked = { n: 0 };
  const rs = await Promise.all([press(a, "bankok:7:99:p10", { acked }), press(c, "bankok:7:99:p10", { acked })]);
  assert.deepEqual(rs.map((r) => r.log), [["defer", "edit"], ["defer"]]);
  assert.equal(a.points(), 10);
});
test("§9.45.8 F2 서버 두 대가 「새 입금」을 함께 처리해도 어느 답에나 고를 버튼이 있다", async () => {
  const [a, c] = twoServers({ bank_alerts: [alert7({ amount: 290000, match_status: null })] });
  const rs = await Promise.all([a.click("bankrep:7"), c.click("bankrep:7")]);
  assert.ok(rs.every((r) => r.components.length), rs.map((r) => r.content).join("|"));
});
test("§9.45.8 F3 서버 두 대가 같은 반영을 함께 처리해도 한 번", async () => {
  const [a, c] = twoServers({ bank_alerts: [alert7()] });
  await Promise.all([a.click("bankok:7:99:p10"), c.click("bankok:7:99:p10")]);
  assert.equal(a.points(), 10);
});
test("§9.45.8 F4 이름을 못 이은 대기 신청은 승인할 때 묻는다(뒷방어)", async () => {
  const h = guard7([reqRow(41, 45000, 10, { student_id: null, student_name: "모르는별명", requested_by: "555" })]);
  await h.send(dep(55000));
  assert.equal((await h.match.approvalGuard({ ...h.db.payment_requests[0] }, 99)).warn, true);
});
test("§9.45.8 F5 되돌림 — 넣은 입금 줄에는 옛 코드가 보는 짝 표시(match_kind)가 늘 있다", async () => {
  const h = guard7([reqRow(41, 45000, 10)]);
  await h.send(dep(55000)); await h.click(h.buttons()[0].custom_id);
  h.tick(HR); await h.send(dep(55000)); await h.click(h.buttons()[0].custom_id);
  for (const q of h.db.payment_requests.filter((x) => x.status === "approved")) assert.equal(h.db.bank_alerts.filter((x) => x.match_kind === "payment_request" && x.match_ref === q.id).length, 1);
  assert.equal(h.points(), 10 * h.db.payment_requests.filter((x) => x.status === "approved").length);
});
test("§9.45.8 G1 로그에 이름 · 금액 없음(위 흐름 섞어서 · 다시 알리기 포함)", async () => {
  let ok = true;
  const h = guard7([reqRow(41, 45000, 10)], { dmOk: () => ok });
  await h.match.renotify();
  await h.send(dep(55000)); await h.click(h.buttons()[0].custom_id); h.tick(HR); ok = false; await h.send(dep(55000)); ok = true;
  h.tick(HR); await h.match.renotify(); await h.click(h.buttons()[0].custom_id); await h.card(41);
  assert.ok(h.logs.some((l) => /renotify=unsent dm=sent/.test(l)));
  assert.ok(!h.logs.some((l) => /홍길동|55,?000|45,?000/.test(l)), h.logs.join("|"));
});

test("§9.45.8 다시 알리기 — DM 이 계속 안 가도 9번까지 · 서버가 매번 다시 켜져도 같은 횟수", async () => {
  const steps = [];
  const h = guard7([], { dmOk: () => false });
  await h.match.renotify(); await h.send(dep(55000));
  for (let ms = 0; ms <= 30 * DY; ms += 5 * MN) { const s = reboot(h, ms, { dmOk: () => false }); await s.match.renotify(); if (s.dms.length) steps.push(ms / MN); }
  assert.deepEqual(steps, [10, 60, 1440, 2880, 4320, 5760, 7200, 8640, 10080]);
  assert.equal(h.points(), 10, "처음 자동으로 들어간 것뿐");
});
test("§9.45.8 다시 알리기 — 이 코드가 켜지기 전에 받은 줄은 보지 않는다 · 기준 시각은 다시 켜져도 그대로 · 못 읽으면 쉰다", async () => {
  const old = [1, 2, 3].map((id) => alert7({ id, received_at: atH(-id), notified_at: atH(-id), notify_failed_at: atH(-id) }));
  const h = guard7([], { dmOk: () => false });
  h.db.bank_alerts.push(...old, alert7({ id: 4, received_at: atH(-5), notified_at: null }));
  await h.match.renotify();
  assert.deepEqual(h.state[m.RENOTIFY_KEY], { at: new Date(JAN).toISOString() });
  for (const d of [1, 3, 8]) { const s = reboot(h, d * DY); assert.equal((await s.match.renotify()).due, 0); }
  assert.deepEqual(h.state[m.RENOTIFY_KEY], { at: new Date(JAN).toISOString() });
  const s = reboot(h, DY); s.db.bank_alerts.push(alert7({ id: 9, received_at: atH(1), notified_at: atH(1), notify_failed_at: atH(1) }));
  const bad = m.createBankMatch({ sbSelect: async () => { throw new Error("x"); }, sbPatch: async () => [], notifyOwner: async () => assert.fail("보내면 안 된다"), stateGet: async () => { throw new Error("x"); }, stateSet: async () => {} });
  await assert.rejects(bad.renotify());
  assert.equal((await s.match.renotify()).sent, 1, "켜진 뒤 받은 줄은 알린다");
});
test("§9.45.8 다시 알리기 — 서버 두 대여도 한 통 · 봇이 뜨기 전에는 차례를 쓰지 않음 · 한 번에 다섯 통까지", async () => {
  const rows = Array.from({ length: 7 }, (_, i) => alert7({ id: i + 1, received_at: atH(0), notify_failed_at: atH(0) }));
  let up = false;
  const [a, c] = twoServers({ bank_alerts: rows }, { ready: () => up });
  assert.deepEqual(await a.match.renotify(), { skipped: "not_ready" });
  a.tick(20 * MN); c.tick(20 * MN);
  assert.deepEqual([await a.match.renotify(), a.dms.length], [{ skipped: "not_ready" }, 0]);
  up = true;
  await Promise.all([a.match.renotify(), c.match.renotify()]);
  const first = a.dms.length + c.dms.length;
  assert.equal(first, 5);
  a.tick(5 * MN); await a.match.renotify();
  assert.equal(a.dms.length + c.dms.length, 7);
  a.tick(5 * MN); assert.equal((await a.match.renotify()).due, 0);
});
test("§9.45.8 다시 알리기 — 저장만 되고 판정을 못 한 줄은 버튼으로만 · 「새 입금인가」를 묻던 줄은 다시 묻기만 · 반려한 신청은 조용히", async () => {
  const h = guard7(); await h.match.renotify();
  h.db.bank_alerts.push(alert7({ match_status: null, notified_at: null }));
  h.tick(10 * MN); await h.match.renotify();
  assert.deepEqual([h.points(), h.dms.length, h.buttons()[0].custom_id], [0, 1, "bankok:7:99:p10"]);
  h.db.bank_alerts.push(alert7({ id: 8, match_status: null, received_at: atH(1), notified_at: atH(1), notify_failed_at: atH(1) }));
  h.tick(2 * HR); await h.match.renotify();
  assert.deepEqual(h.buttons().map((c) => c.custom_id), ["bankrep:8", "banksame:8"]);
  await h.click("banksame:8");
  h.db.payment_requests.push(reqRow(50, 55000, 10, { status: "rejected", decided_by: "owner1" }));
  h.db.bank_alerts.push(alert7({ id: 9, match_status: "matched", match_kind: "payment_request", match_ref: 50 }));
  for (let i = 0; i < 25; i++) { h.tick(DY); await h.match.renotify(); }
  assert.deepEqual([h.dms.length, h.points()], [2, 0]);
});
test("§9.45.8 다시 알리기 — 짝 신청이 하루 넘게 승인 전이면 한 번만", async () => {
  const h = guard7([reqRow(41, 55000, 10)]); await h.match.renotify();
  await h.send(dep(55000)); assert.equal(h.dms.length, 1);
  h.tick(23 * HR); await h.match.renotify(); assert.equal(h.dms.length, 1);
  h.tick(HR); await h.match.renotify();
  assert.match(h.last().text, /하루 넘게 승인 전인 신청의 입금이에요[\s\S]*결제 신청 #41 과 짝이에요/);
  for (let i = 0; i < 25; i++) { h.tick(DY); await h.match.renotify(); }
  assert.deepEqual([h.dms.length, h.points()], [2, 0]);
});

test("§9.45.8 반영한 뒤 남은 대기 신청은 이어서 온 글의 반려 버튼으로 바로 정리할 수 있다", async () => {
  const h = guard7([reqRow(41, 45000, 10)]);
  await h.send(dep(55000));
  assert.ok(!h.buttons().some((c) => /^payreq_no/.test(c.custom_id)), "반영 앞에는 없다 — 반려하면 그 글이 바뀌어 반영 버튼이 사라진다");
  const r = await press(h, h.buttons()[0].custom_id);
  assert.match(r.edited.content, /✅ 반영했어요/);
  assert.equal(r.follows.length, 1);
  assert.match(r.follows[0].content, /결제 신청 #41 · 45,000원 · 10P 은 아직 대기 중이에요/);
  assert.deepEqual(r.follows[0].components[0].components.map((c) => c.custom_id), ["payreq_no:41"]);
  assert.match("payreq_no:41", /^payreq_(ok|no|go|sure|pick|pickm|sel):(\d+)(?::(\d+))?(?::(\d+))?$/);
});

// ═══════════════ §9.45.8 두 번째 독립 검토에서 나온 것(2027-01) — 「둘째 N」 = 그 보고서의 번호 · 이름 · 금액은 전부 가짜 ═══════════════
const OTHER = "김영희";                                                  // 신청에 적은 입금자 이름(수강생 이름과 다름)
const byOther = (id, amount, games, o = {}) => reqRow(id, amount, games, { memo: `앱 입금 신청 · 입금자 ${OTHER}`, requested_by: "app:99", ...o });
const idsOf = (h) => h.buttons().map((c) => c.custom_id);
const linksOf = (h) => h.db.bank_alerts.map((a) => a.match_ref ?? null);

test("§9.45.8 둘째 2 신청 둘 · 하나를 카드로 먼저 승인 · 알림이 늦게 옴 — 남은 신청에 짝짓지 않고, 승인하려 하면 묻는다", async () => {
  const h = guard7([reqRow(41, 55000, 10), reqRow(42, 55000, 10)]);
  assert.equal((await h.card(41)).approved, true);
  h.tick(10 * MN); await h.send(dep(55000));
  assert.deepEqual([linksOf(h), h.points()], [[null], 10]);
  assert.match(h.last().text, /먼저 승인한 신청의 돈일 수 있어서 아무것도 넣지 않았어요\n먼저 승인한 신청: 결제 신청 #41 · 55,000원 · 10P · 승인됨\n남은 신청: 결제 신청 #42 · 55,000원 · 10P · 대기 중/);
  assert.match(h.last().text, /한 번만 찍혀 있으면 넣을 것이 없어요 · 신청 #42 은 반려/);
  const g = await h.card(42);
  assert.deepEqual([g.warn, h.points()], [true, 10]);
  assert.match(g.lines.join("\n"), /들어간 포인트: 결제 신청 #41 · 55,000원 · 10P .* 입금 알림 없이 승인[\s\S]*입금 알림 #101 은 먼저 승인한 신청 #41 의 돈일 수 있어요/);
  // 정말 따로 들어온 돈이면 DM 버튼으로 넣을 수 있고, 그 입금 줄에 이어진다
  assert.match((await h.click(idsOf(h)[0])).content, /^✅ 반영했어요/);
  assert.deepEqual([linksOf(h), h.points()], [[42], 20]);
});
test("§9.45.8 둘째 2 먼저 승인 → 늦은 알림 → 같은 금액 신청이 또 옴 — 승인 앞에 묻는다 · 확인하면 그 입금에 이어진다", async () => {
  const h = guard7([reqRow(41, 55000, 10)]);
  await h.card(41); h.tick(10 * MN); await h.send(dep(55000));
  assert.equal(h.points(), 10);
  h.tick(5 * HR); h.db.payment_requests.push(reqRow(42, 55000, 10, { created_at: atH(5) }));
  const g = await h.card(42);
  assert.deepEqual([g.warn, h.points()], [true, 10]);
  assert.equal((await h.card(42, g.latest)).approved, true);
  assert.deepEqual([linksOf(h), h.points()], [[42], 20]);
});
test("§9.45.8 둘째 2 먼저 승인한 신청마다 입금이 하나씩 오면 막지 않는다 — 신청 둘 · 입금 둘(하나는 먼저 승인)", async () => {
  const h = guard7([reqRow(41, 55000, 10), reqRow(42, 105000, 20)]);
  assert.equal((await h.card(41)).approved, true);
  h.tick(5 * MN); await h.send(dep(55000)); h.tick(5 * MN); await h.send(dep(105000));
  assert.equal(h.db.bank_alerts[1].match_ref, 42, "앞 입금이 41 의 돈이라 뒤 입금은 42 의 짝");
  assert.deepEqual([(await h.card(42)).approved, h.points()], [true, 30]);
});
test("§9.45.8 둘째 2 카드 승인과 DM 버튼을 같은 순간에 눌러도 한 번", async () => {
  const h = guard7([reqRow(41, 45000, 10)], { hook: { select: wait5, patch: wait5 } });
  await h.send(dep(55000));
  const [c] = await Promise.all([h.card(41), h.click(idsOf(h)[0])]);
  assert.deepEqual([c.approved, h.points()], [true, 10]);
  const h2 = guard7([reqRow(41, 45000, 10)], { hook: { select: wait5, patch: wait5 } });
  await h2.send(dep(55000));
  const [, g] = await Promise.all([h2.click(idsOf(h2)[0]), h2.card(41)]);
  assert.deepEqual([g.warn, h2.points()], [true, 10]);
});

test("§9.45.8 둘째 3 입금자 이름이 수강생 이름과 다르고 금액도 다름 — 신청으로 찾아서 묻고, 어느 순서로 눌러도 한 번", async () => {
  const mk = async () => { const h = guard7([byOther(41, 45000, 10)]); await h.send(dep(55000, OTHER)); return h; };
  const h = await mk();
  assert.match(h.last().text, /이 수강생에게 대기 중인 신청이 있어서[\s\S]*있는 신청: 결제 신청 #41 · 45,000원 · 10P · 대기 중/);
  assert.doesNotMatch(h.last().text, /신청에 없어요/);
  assert.match(idsOf(h)[0], /^bankgo:101:99:p10:/);
  assert.match((await h.click(idsOf(h)[0])).content, /^✅ 반영했어요/);
  const g = await h.card(41);
  assert.deepEqual([g.warn, h.points(), h.db.lesson_enrollments.map((e) => e.student_id)], [true, 10, [99]]);
  const h2 = await mk();
  assert.equal((await h2.card(41)).approved, true);
  const r = await h2.click(idsOf(h2)[0]);
  assert.deepEqual([/신청이 바뀌었어요|한 번 더 확인/.test(r.content), h2.points()], [true, 10]);
});
test("§9.45.8 둘째 3 입금자 이름이 명부의 다른 수강생과 같음 — 저절로 넣지 않고 두 사람 버튼 · 승인 앞 확인도 같다", async () => {
  const mk = async (o) => { const h = guard7([byOther(41, 45000, 10, o)]); h.db.students.push({ id: 77, name: OTHER, status: "active", trainer_id: 5, remain: 2 }); await h.send(dep(55000, OTHER)); return h; };
  const h = await mk();
  assert.deepEqual([h.points(), h.dms.length], [0, 1], "저절로 들어가지 않는다");
  assert.match(h.last().text, /이 입금자 이름으로 대기 중인 신청이 있어서[\s\S]*#41 · 45,000원 · 10P · 대기 중 · 홍길동/);
  assert.deepEqual(idsOf(h).map((x) => x.split(":").slice(0, 3).join(":")), ["bankgo:101:77", "bankgo:101:99", "bankno:101"]);
  assert.deepEqual(h.buttons().map((c) => c.label).slice(0, 2), [`${OTHER} #77 에게 10P 반영`, "홍길동 #99 에게 10P 반영"]);
  for (const i of [0, 1]) {
    const x = await mk(); await x.click(idsOf(x)[i]);
    const g = await x.card(41);
    assert.deepEqual([g.warn, x.points(), x.db.lesson_enrollments.map((e) => e.student_id)], [true, 10, [[77, 99][i]]], `버튼 ${i}`);
  }
  // 신청을 카드로 먼저 승인하고 알림이 늦게 와도 저절로 넣지 않는다
  const y = guard7([byOther(41, 45000, 10)]); y.db.students.push({ id: 77, name: OTHER, status: "active", trainer_id: 5, remain: 2 });
  await y.card(41); y.tick(5 * MN); await y.send(dep(55000, OTHER));
  assert.equal(y.points(), 10);
});
test("§9.45.8 둘째 3 신청에 적은 입금자 이름으로 온 같은 금액 입금 — 짝이 되고 그대로 승인된다 · 남의 이름은 섞이지 않는다", async () => {
  const h = guard7([byOther(41, 55000, 10), reqRow(43, 45000, 10, { student_id: 88, student_name: "박영수" })]);
  h.db.students.push({ id: 88, name: "박영수", status: "active", trainer_id: 5, remain: 2 });
  await h.send(dep(55000, OTHER));
  assert.equal(h.db.bank_alerts[0].match_ref, 41);
  assert.equal((await h.card(41)).approved, true);
  assert.deepEqual([(await h.card(43)).approved, h.points()], [true, 20], "박영수 신청은 홍길동의 포인트 때문에 묻지 않는다");
});

for (const where of ["만든 직후 꺼짐", "만들었는데 답이 끊김"]) test(`§9.45.8 둘째 4 ${where} — 자기가 만든 신청을 남의 짝으로 보지 않고 승인 버튼이 달린 DM 을 보낸다`, async () => {
  let on = true; const hook = {};
  if (where === "만든 직후 꺼짐") hook.patch = async (t, p) => { if (t === "bank_alerts" && p.match_kind) await never; };
  else hook.inserted = async (t) => { if (on && t === "payment_requests") { on = false; throw Object.assign(new Error("fetch failed"), { status: 503 }); } };
  const h = guard7([], { hook });
  await h.match.renotify(); h.tick(MN);
  const p = h.send(dep(55000)); await Promise.race([p, new Promise((r) => setTimeout(r, 60))]);
  assert.deepEqual([h.points(), h.db.payment_requests.map((q) => [q.status, q.requested_by])], [0, [["pending", "bank:101"]]]);
  const h2 = reboot(h, 20 * MN); await h2.match.renotify(); h2.tick(2 * HR); await h2.match.renotify();
  assert.ok(h2.dms.length >= 1, "다시 알린다");
  assert.deepEqual(idsOf(h2), ["bankreq:101:101", "payreq_no:101"]);
  assert.match(h2.last().text, /승인 전에 멈췄어요 · 포인트는 아직 안 들어갔어요/);
  assert.doesNotMatch(h2.last().text, /짝: |→ 신청 카드에서 승인/);
  await Promise.all([h2.click(idsOf(h2)[0]), h2.click(idsOf(h2)[0])]);
  assert.deepEqual([h2.points(), h2.db.payment_requests.map((q) => q.status)], [10, ["approved"]]);
});
test("§9.45.8 둘째 4 그 상태에서 앞 DM 의 버튼을 눌러도 신청을 새로 만들지 않고 이어서 쓴다", async () => {
  const h = guard7([reqRow(50, 55000, 10, { requested_by: "bank:7" })]);
  h.db.bank_alerts.push(alert7());
  assert.match((await h.click("bankok:7:99:p10")).content, /^✅ 반영했어요/);
  assert.deepEqual([h.points(), h.db.payment_requests.map((q) => [q.id, q.status])], [10, [[50, "approved"]]]);
});

test("§9.45.8 무작위 순서에서 나온 것 — 명부를 못 읽으면 「새 수강생」이 같은 이름을 하나 더 만들지 않는다", async () => {
  let cut = true;
  const h = guard7([], { hook: { select: async (t, q) => { if (cut && t === "students" && /name=eq/.test(q)) throw Object.assign(new Error("net"), { status: 503 }); } } });
  await h.send(dep(55000));
  assert.match(idsOf(h)[0], /^banknew:101:p10/);
  const r = await h.click(idsOf(h)[0]);
  assert.match(r.ephemeral, /명부를 못 읽어서 넣지 않았어요 · 잠시 뒤 다시 눌러 주세요/);
  cut = false;
  const again = await h.click(idsOf(h)[0]);
  assert.equal(h.db.students.length, 1);
  await h.click(again.components[0].components[0].custom_id);
  assert.deepEqual([h.points(), h.db.lesson_enrollments[0].student_id], [10, 99]);
});
test("§9.45.8 무작위 순서에서 나온 것 — 먼저 승인한 신청의 돈이 늦게 보이면, 이틀이 지나 다른 금액 신청을 승인할 때도 묻는다", async () => {
  const h = guard7([reqRow(41, 55000, 10), reqRow(43, 45000, 10)]);
  await h.card(41); h.tick(10 * MN); await h.send(dep(55000));
  h.tick(3 * DY);
  const g = await h.card(43);
  assert.deepEqual([g.warn, h.points()], [true, 10]);
});

// server.js 의 실제 신청 카드 처리기(payreq_*)를 떼어 돌린다 — 디스코드 · DB 는 가짜
function realCard(h, sbPatch = h.sbPatch, passRpc = async () => ({ error: "not_pass" })) {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");
  const a = src.indexOf("  const PAYREQ_MARK ="), z = src.indexOf("  // 현금영수증 「발급함」", a);
  assert.ok(a > 0 && z > a, "신청 카드 처리기 자리");
  const handlers = [], told = [], PO = require("../payreq-paid-on.cjs"), PP = require("../pass-payment.cjs");
  const deps = { client: { on: (_e, f) => handlers.push(f), users: { fetch: async () => ({ send: async (x) => { told.push(x); } }) } }, bankMatch: h.match, isPayreqOwner: () => true,
    process: { env: { MRI_OWNER_ID: "owner1", OWNER_DISCORD_IDS: "owner1" } }, console: { log() {}, warn() {}, error() {} }, discordDM: async (...x) => { told.push(x); },
    passPayMod: PP, passOfRequest: require("../course-hours.cjs").passOfRequest, passPay: PP.passPayment({ sbSelect: h.sbSelect, sbPatch: h.sbPatch, sbRpc: passRpc, log: { log() {}, warn() {}, error() {} } }),
    emitPaymentConfirmed: async (x) => { told.push(x); }, isEligibleKind: () => false, sbPatch,
    closedTrainers: { clearedTrainer: () => ({}) }, trainerPick: { tick: async () => {} }, payreqPaidOn: { ...PO, fixPaidOn: (d, ...x) => PO.fixPaidOn({ ...d, today: h.today() }, ...x) }, payreqIntake: new Proxy({}, { get: () => () => "" }),
    won: (n) => String(n), staffNameMap: async () => ({}), sbRpc: async () => 0, compareIgn: () => "", NOT_MERGED: "", ensureStudentActiveOnPayment: async () => {}, hasRate: () => false, CHANNEL_LABEL: {}, channelLine: () => "", welcomeGuide: { run: async () => ({}) },
    ActionRowBuilder: class { constructor() { this.components = []; } addComponents(...x) { this.components.push(...x.flat()); return this; } },
    ButtonBuilder: class { setCustomId(x) { this.id = x; return this; } setLabel(x) { this.label = x; return this; } setStyle() { return this; } }, ButtonStyle: {},
    sbInsert: h.sbInsert, sbSelect: async (t, q) => { if (t === "admin_audit" || t === "bank_alerts") return h.sbSelect(t, q); const id = /(?:^|&)id=eq\.(\d+)/.exec(q); return (h.db[t] || []).filter((r) => !id || r.id === Number(id[1])).map((r) => ({ ...r })); } };
  const scope = new Proxy(deps, { has: (t, k) => typeof k === "string" && !(k in globalThis && !(k in t)), get: (t, k) => (k === Symbol.unscopables ? undefined : t[k]) });
  new Function("scope", `with (scope) { ${src.slice(a, z).replace(/const isPayreqOwner =[^\n]*\n/, "\n")} }`)(scope);
  // 화면 = 카드에 지금 보이는 글과 버튼(update 가 바꾼다)
  const screen = { content: "카드", buttons: [] };
  const press = async (customId) => {
    const said = [];
    const itx = { customId, isButton: () => true, isStringSelectMenu: () => false, isModalSubmit: () => false, isFromMessage: () => true, user: { id: "owner1" }, message: { content: screen.content },
      reply: async (x) => { said.push(x.content); }, update: async (x) => { said.push(x.content); screen.content = x.content; screen.buttons = (x.components || []).flatMap((r) => r.components.map((b) => b.id || b.custom_id)); },
      deferUpdate: async () => { itx.deferred = true; }, editReply: async (x) => itx.update(x), followUp: async (x) => { said.push(x.content); } };
    await Promise.all(handlers.map((f) => f(itx)));
    return said;
  };
  return { press, told, screen };
}
test("직강 시간권 — 신청 카드와 통장 글 버튼 어느 쪽으로 승인해도 산 시간이 들어간다 · DB 가 준비 안 됐으면 다시 넣는 버튼", async () => {
  const JAN = Date.parse("2027-01-10T12:00:00+09:00");
  const world = (rows) => { const h = e2e7({ start: JAN, tables: { payment_requests: rows, students: [{ id: 99, name: "홍길동", status: "done", trainer_id: 4, merged_into: null }], payments: [], lesson_enrollments: [] } }); return h; };
  const row = (o) => ({ id: 41, status: "pending", student_id: 99, student_name: "홍길동", kind: "강의", amount: 290000, quantity: 1, games: null, trainer_id: 4, trainer_name: "무리", pay_channel: "groble", paid_on: "2027-01-10", memo: "그로블 ORDER1 · 이무리 직강 24시간", requested_by: "groble:webhook", hold_note: null, payment_id: null, created_at: new Date(JAN - 3600_000).toISOString(), ...o });
  const calls = [];
  let ready = false;
  const rpc = async (name, a) => { calls.push([name, a.p_payreq_id, a.p_hours, a.p_paid_on]); if (!ready) throw Object.assign(new Error("x"), { status: 404 }); return { ok: true, courseId: 55, paymentId: 66, endsOn: "2027-07-10" }; };
  const h = world([row()]), card = realCard(h, h.sbPatch, rpc);
  await card.press("payreq_ok:41");
  assert.match(card.screen.content, /2027-01-10\*\* → 직강 시간권 24시간 · 새 규칙 · 2027-07-10까지/);
  assert.equal(calls.length, 0, "승인하기 전에는 넣지 않는다");
  await card.press("payreq_go:41:99");
  assert.equal(h.db.payment_requests[0].status, "approved");
  assert.match(card.screen.content, /직강 24시간은 아직 안 들어갔음 · 시간권 표가 아직 DB 에 없음/);
  assert.deepEqual(card.screen.buttons, ["payreq_pass:41"]);
  assert.match((await card.press("payreq_ok:41"))[0], /이미 처리됐어\(승인\)\. 그런데 산 시간이 아직 안 들어갔어/);
  assert.deepEqual(card.screen.buttons, ["payreq_pass:41"]);
  // 통장으로 들어온 돈 — 이름이 없어도 금액으로 안다
  ready = true;
  const b = world([row({ pay_channel: "transfer", memo: "신청", amount: 150000, requested_by: "owner1" })]);
  const PP = require("../pass-payment.cjs").passPayment({ sbSelect: b.sbSelect, sbPatch: b.sbPatch, sbRpc: rpc, log: { log() {}, warn() {}, error() {} } });
  b.deps.applyPass = (id, by) => PP.apply(id, by);
  b.db.bank_alerts.push({ id: 7, direction: "in", amount: 150000, counterparty: "홍길동", account_key: "toss", occurred_at: "2027-01-10T11:50:00+09:00", received_at: "2027-01-10T11:51:00+09:00", match_status: "none", match_kind: null, match_ref: null });
  const out = await b.click("bankreq:7:41");
  assert.match(out.content, /^✅ 반영했어요[\s\S]*직강 8시간 들어감 · 강의 #55 · 2027-07-10까지[\s\S]*결제한 날 2027-01-10 · 직강 시간권 8시간\(방송 안 나감\) · 새 규칙/);
  assert.deepEqual(calls.at(-1), ["course_pass_apply", 41, 8, "2027-01-10"]);
  assert.equal(b.db.students[0].status, "active");
});
test("§9.45.8 둘째 나중 1 카드의 반려가 DM 의 승인보다 늦게 닿음 — 승인된 채로 두고 실제 상태대로 답한다 · 안내도 안 나간다", async () => {
  const h = guard7([reqRow(41, 55000, 10, { requested_by: "bank:7" })]);
  h.db.bank_alerts.push(alert7({ match_status: "matched", match_kind: "payment_request", match_ref: 41 }));
  let go; const gate = new Promise((r) => { go = r; });
  const card = realCard(h, async (t, f, p) => { await gate; return h.sbPatch(t, f, p); });
  const rej = card.press("payreq_no:41"); await wait5();
  assert.match((await h.click("bankreq:7:41")).content, /^✅ 반영했어요/);
  go(); const said = await rej;
  assert.deepEqual([h.db.payment_requests[0].status, h.points()], ["approved", 10]);
  assert.deepEqual(said, ["#41은 이미 처리됐어(승인)."]);
  assert.equal(card.told.length, 0, "반려 안내가 나가지 않는다");
  assert.deepEqual(await card.press("payreq_no:41"), ["#41은 이미 처리됐어(승인)."]);
});
test("§9.45.8 둘째 나중 1 카드의 승인도 대기 중일 때만 — 반려된 신청은 되살리지 않는다 · 대기 중이면 전처럼 반려된다", async () => {
  const h = guard7([reqRow(41, 55000, 10), reqRow(42, 55000, 10)]);
  let first = true;
  const card = realCard(h, async (t, f, p) => { if (first) { first = false; h.db.payment_requests[0].status = "rejected"; } return h.sbPatch(t, f, p); });
  await card.press("payreq_ok:41");
  assert.deepEqual(card.screen.buttons.slice(0, 1), ["payreq_go:41:99"]);
  assert.deepEqual(await card.press("payreq_go:41:99"), ["#41은 이미 처리됐어(반려)."]);
  assert.deepEqual([h.points(), card.told.length], [0, 0]);
  await card.press("payreq_no:42").catch(() => {});
  assert.equal(h.db.payment_requests[1].status, "rejected");
});

test("§9.45.8 둘째 나중 2 폰이 같은 글을 2분마다 되풀이 — 줄은 다 남고 DM 은 묶어서 몇 통만 · 몇 번 더 왔는지 적는다", async () => {
  const h = guard7([]); await h.match.renotify();
  await h.send(dep(55000));
  for (let i = 0; i < 90; i++) { h.tick(2 * MN); await h.send(dep(55000)); if (i % 3 === 0) await h.match.renotify(); }      // 세 시간
  assert.equal(h.db.bank_alerts.length, 91, "알림은 하나도 안 버린다");
  assert.equal(h.points(), 10);
  assert.ok(h.dms.length >= 3 && h.dms.length <= 5, `${h.dms.length}통`);
  assert.match(h.last().text, /그 뒤로 똑같은 알림이 \d+번 더 왔어요 · 마지막 1\/1 \d\d:\d\d/);
  h.tick(4 * HR); await h.match.renotify();
  assert.match(h.last().text, /그 뒤로 똑같은 알림이 89번 더 왔어요/, "마지막에는 모두 알린다");
  const n = h.dms.length;
  for (let i = 0; i < 30; i++) { h.tick(DY); await h.match.renotify(); }
  assert.equal(h.dms.length, n, "새로 온 것이 없으면 다시 묻지 않는다");
});
test("§9.45.8 둘째 나중 2 묶인 알림 가운데 진짜가 둘 — 「새 입금」을 누르면 남은 것을 이어서 묻는다 · 서버가 다시 켜져도 묻히지 않는다", async () => {
  const h = guard7([]); await h.match.renotify();
  await h.send(dep(55000)); h.tick(5 * MN); await h.send(dep(55000)); h.tick(5 * MN); await h.send(dep(55000));
  assert.deepEqual([h.dms.length, h.db.bank_alerts.length], [2, 3], "셋째는 아직 DM 없이 줄만");
  const h2 = reboot(h, HR); await h2.match.renotify();
  assert.match(h2.last().text, /더 왔어요/);
  const r = await press(h2, idsOf(h2)[0]);
  assert.equal(h2.points(), 20);
  assert.equal(r.follows.length, 1, "남은 하나를 이어서 묻는다");
  const more = r.follows[0].components[0].components.map((c) => c.custom_id);
  assert.deepEqual(more, ["bankrep:103", "banksame:103"]);
  await h2.click(more[0]);
  assert.equal(h2.points(), 30);
});
test("§9.45.8 둘째 나중 2 DM 이 안 가면 묶음째 다시 알린다 · 다른 분 · 다른 금액은 묶지 않는다", async () => {
  let ok = true; const h = guard7([], { dmOk: () => ok }); await h.match.renotify();
  await h.send(dep(55000)); ok = false;
  h.tick(5 * MN); await h.send(dep(55000)); h.tick(2 * MN); await h.send(dep(55000));
  ok = true; const n = h.dms.length; h.tick(HR); await h.match.renotify();
  assert.equal(h.dms.length, n + 1);
  assert.match(h.last().text, /그 뒤로 똑같은 알림이 1번 더 왔어요/);
  assert.ok(h.db.bank_alerts.every((a) => a.notified_at && !a.notify_failed_at));
  await h.send(dep(105000)); h.tick(2 * MN); const m0 = h.dms.length; await h.send(dep(105000));
  assert.equal(h.dms.length, m0 + 1, "다른 금액의 첫 물음은 바로");
});
test("§9.45.8 둘째 나중 3 1분 안의 똑같은 알림 — 저장하지 않되 채널에 남길 것을 넘긴다 · 시각이나 잔액이 있는 글은 넘기지 않는다", async () => {
  const rows = [], got = []; let t = JAN;
  const api = b.createBankAlerts({ secret: () => SECRET, now: () => t, log: { log() {}, warn() {}, error() {} }, env: {},
    insert: async (r) => { if (rows.some((x) => x.dedupe_key === r.dedupe_key)) throw Object.assign(new Error("dup"), { status: 409 }); rows.push({ ...r, received_at: new Date(t).toISOString() }); return rows[rows.length - 1]; },
    lastSame: async (r) => rows.filter((x) => x.amount === r.amount).pop() || null, onDropped: (row, gap) => got.push([row.amount, row.counterparty, gap]) });
  const send = (c) => api.handle({ body: `account=toss\n---\n${c}`, headers: { "x-bank-alert-key": SECRET } }, { status() { return this; }, json() { return this; } });
  await send(dep(55000)); t += 40_000; await send(dep(55000));
  assert.deepEqual([rows.length, got], [1, [[55000, "홍길동", 40]]]);
  await send("홍길동님 55,000원 입금\n잔액 1,234,567원"); await send("홍길동님 55,000원 입금\n잔액 1,234,567원");
  assert.equal(got.length, 1);
});

// ═══ §9.45.8 셋째 — 먼저 승인한 신청의 돈이 신청과 다른 금액으로 이틀을 넘겨 늦게 알려짐 ═══
test("§9.45.8 셋째 신청 45,000 을 승인한 뒤 55,000 알림이 늦게 옴 — 14일 안이면 묻고 저절로 넣지 않는다 · 15일이면 따로 낸 돈으로 본다", async () => {
  for (const [ask, got] of [[45000, 55000], [55000, 45000], [90000, 105000]]) for (const [hours, asks] of [[1, true], [47, true], [49, true], [3 * 24, true], [13 * 24, true], [15 * 24, false]]) {
    const h = guard7([reqRow(41, ask, 10)]), what = `${ask} 신청 · ${got} 입금 · ${hours}시간 뒤`;
    assert.equal((await h.card(41)).approved, true, what);
    h.tick(hours * HR); await h.send(dep(got));
    assert.equal(h.dms.length, 1, what);
    if (!asks && got === 45000) { assert.equal(h.points(), 10, what); assert.match(h.last().text, /옛 가격을 저절로 넣지 않았어요/, what); continue; }     // 옛 가격은 1월부터 묻는다(§9.92)
    if (!asks) { assert.equal(h.points(), 10, what); assert.match(h.last().text, /새로 팔지 않는 레슨 금액이라/, what); continue; }          // 보름 뒤면 1월 2일이 지났다 — 신청 없이 온 레슨 금액은 묻는다
    if (!asks) { assert.ok(h.points() > 10, what); assert.match(h.last().text, /자동 반영했어요/, what); continue; }
    assert.deepEqual([h.points(), linksOf(h)], [10, [null]], what);
    assert.match(h.last().text, /최근 승인한 신청이 있어서 저절로 넣지 않았어요/, what);
    assert.deepEqual(idsOf(h).map((x) => x.split(":")[0]), ["bankgo", "bankno"], what);
  }
});
test("§9.45.8 셋째 신청을 오래 두었다가 승인 — 이틀 뒤가 아니라 승인한 때부터 14일로 잰다", async () => {
  const h = guard7([reqRow(41, 45000, 10, { created_at: atH(-30 * 24) })]);
  await h.card(41); h.tick(10 * DY); await h.send(dep(55000));
  assert.equal(h.points(), 10);
});
test("§9.45.8 셋째 정말 따로 낸 돈이면 버튼 한 번에 들어간다 · 또 눌러도 한 번", async () => {
  const h = guard7([reqRow(41, 45000, 10)]);
  await h.card(41); h.tick(3 * DY); await h.send(dep(55000));
  const go = idsOf(h)[0];
  assert.match((await h.click(go)).content, /^✅ 반영했어요/);
  assert.equal(h.points(), 20);
  await h.click(go);
  assert.equal(h.points(), 20);
});
test("§9.45.8 셋째 같은 금액 새 신청이 있어도 짝짓지 않고 묻는다 — 신청 카드의 승인도 묻는다 · 버튼 한 번이면 들어간다", async () => {
  const start = async () => { const h = guard7([reqRow(41, 45000, 10)]); await h.card(41); h.tick(3 * DY); h.db.payment_requests.push(reqRow(42, 55000, 10, { created_at: atH(71) })); await h.send(dep(55000)); return h; };
  const h = await start();
  assert.deepEqual([linksOf(h), h.points()], [[null], 10]);
  const g = await h.card(42);
  assert.deepEqual([g.warn, h.points()], [true, 10]);
  const h2 = await start();
  assert.match((await h2.click(idsOf(h2)[0])).content, /^✅ 반영했어요/);
  assert.deepEqual([linksOf(h2), h2.points()], [[42], 20]);
});
test("§9.45.8 셋째 먼저 승인한 신청의 돈이 이미 와 있으면 다음 입금은 전처럼 저절로 들어간다", async () => {
  // [먼저 온 돈, 승인 뒤 몇 시간, 다음 입금까지 몇 시간]
  for (const [first, late, gap] of [[45000, 1, 1], [45000, 1, 72], [45000, 72, 24], [55000, 1, 1], [55000, 1, 72], [55000, 72, 24], [55000, 13 * 24, 24]]) {
    const h = guard7([reqRow(41, 45000, 10)]), what = `${first} 이 ${late}시간 뒤 · 다음은 ${gap}시간 뒤`;
    await h.card(41); h.tick(late * HR); await h.send(dep(first));
    assert.equal(h.points(), 10, what);
    h.tick(gap * HR); await h.send(dep(105000));
    assert.doesNotMatch(h.last().text, /최근 승인한 신청이 있어서|있는 신청/, what);                   // 먼저 승인한 신청과는 엮지 않는다
    if (JAN + (late + gap) * HR >= KST("2027-01-02T00:00:00")) { assert.match(h.last().text, /새로 팔지 않는 레슨 금액이라/, what); assert.equal(h.points(), 10, what); await h.click(idsOf(h)[0]); }
    else assert.match(h.last().text, /자동 반영했어요/, what);
    assert.equal(h.points(), 30, what);
  }
});
test("§9.45.8 셋째 레슨 금액이 아닌 다른 돈은 먼저 승인한 신청을 갚은 것으로 치지 않는다 — 앞에 왔든 뒤에 왔든 늦은 알림을 묻는다", async () => {
  for (const other of [290000, 10000]) {
    const before = guard7([]);                                             // 직강 · 차액 입금 → 닷새 뒤 신청을 먼저 승인 → 늦은 알림
    await before.send(dep(other)); before.tick(5 * DY);
    before.db.payment_requests.push(reqRow(41, 45000, 10, { created_at: atH(119) }));
    await before.card(41); before.tick(HR); await before.send(dep(55000));
    assert.equal(before.points(), 10, `${other} 이 앞에`);
    for (const [a, z] of [[24, 12], [72, 24]]) {
      const after = guard7([reqRow(41, 45000, 10)]);
      await after.card(41); after.tick(a * HR); await after.send(dep(other)); after.tick(z * HR); await after.send(dep(55000));
      assert.equal(after.points(), 10, `${other} 이 승인 ${a}시간 뒤`);
    }
  }
});
test("§9.45.8 셋째 신청 카드의 승인도 같다 — 사이에 직강 · 차액 입금이 있어도, 먼저 승인한 신청의 늦은 돈으로 새 신청을 그냥 승인하지 않는다", async () => {
  for (const other of [290000, 10000]) {
    const h = guard7([reqRow(41, 45000, 10)]);
    await h.card(41); h.tick(DY); await h.send(dep(other)); h.tick(2 * DY);
    h.db.payment_requests.push(reqRow(42, 55000, 10, { created_at: atH(71) }));
    await h.send(dep(55000));
    const g = await h.card(42);
    assert.deepEqual([!!g.warn, h.points()], [true, 10], String(other));
    assert.equal((await h.card(42, g.latest)).approved, true);
    assert.deepEqual([h.points(), h.db.bank_alerts[1].match_ref], [20, 42], "확인하고 누르면 그 입금에 이어진다");
  }
});
test("§9.45.8 셋째 닷새 앞에 넣지 않고 남겨 둔 레슨 금액도 새로 승인한 신청의 돈으로 보지 않는다", async () => {
  const h = guard7([]);
  h.db.bank_alerts.push(alert7({ amount: 105000 })); h.tick(5 * DY);
  h.db.payment_requests.push(reqRow(41, 45000, 10, { created_at: atH(119) }));
  await h.card(41); h.tick(HR); await h.send(dep(55000));
  assert.equal(h.points(), 10);
});
test("§9.45.8 셋째 알림이 아직 안 왔는데 금액이 다른 신청 둘을 이틀 넘게 떨어져 카드에서 승인 — 둘째는 묻는다 · 그 신청의 입금이 와 있거나 15일이 지났으면 묻지 않는다", async () => {
  for (const [hours, warn] of [[47, true], [49, true], [13 * 24, true], [15 * 24, false]]) {
    const h = guard7([reqRow(41, 55000, 10), reqRow(42, 45000, 10)]);
    await h.card(41); h.tick(hours * HR);
    const g = await h.card(42);
    assert.deepEqual([!!g.warn, h.points()], [warn, warn ? 10 : 20], `${hours}시간 뒤`);
    if (warn) { assert.equal((await h.card(42, g.latest)).approved, true, "따로 들어온 돈이 맞으면 한 번 더 눌러 승인"); assert.equal(h.points(), 20); }
  }
  const h = guard7([reqRow(41, 55000, 10), reqRow(42, 45000, 10)]);
  await h.card(41); h.tick(HR); await h.send(dep(55000)); h.tick(3 * DY); await h.send(dep(45000));
  assert.deepEqual([(await h.card(42)).approved, h.points(), h.db.bank_alerts[1].match_ref], [true, 20, 42]);
});
test("§9.45.8 셋째 저절로 넣은 DM 에 이름이 다른 같은 금액의 대기 신청 번호를 적는다 — 다른 금액 · 끝난 신청 · 15일 지난 신청은 적지 않는다", async () => {
  const who = { student_id: 77, student_name: "박영수" };
  const h = guard7([reqRow(41, 55000, 10, { ...who, created_at: atH(-120) }), reqRow(42, 45000, 10, who), reqRow(43, 55000, 10, { ...who, status: "rejected" }), reqRow(44, 55000, 10, { ...who, created_at: atH(-15 * 24) })]);
  await h.send(dep(55000));
  assert.equal(h.points(), 10);
  assert.match(h.last().text, /자동 반영했어요/);
  assert.match(h.last().text, /\n참고 · 같은 금액의 대기 신청이 있어요: 결제 신청 #41 · 그 신청의 돈인지 봐 주세요$/);
  const h2 = guard7([]); await h2.send(dep(55000));
  assert.doesNotMatch(h2.last().text, /대기 신청/);
});

test("§9.45.8 셋째 카드(그로블) 신청은 「따로 들어온 돈」 버튼으로 승인하게 하지 않는다 — 계좌이체 신청이 함께 있으면 그것만 묻는다", async () => {
  const card = (id) => reqRow(id, 55000, 10, { pay_channel: "groble", requested_by: "groble:owner" });
  for (const first of [55000, 45000]) {
    const h = guard7([reqRow(40, first, 10), card(41)]);
    await h.card(40); h.tick(HR); await h.send(dep(55000));
    assert.deepEqual([h.points(), idsOf(h).filter((x) => x.startsWith("bankreq:"))], [10, []], String(first));
    const h2 = guard7([reqRow(40, first, 10), card(41), reqRow(42, 55000, 10)]);
    await h2.card(40); h2.tick(HR); await h2.send(dep(55000));
    assert.deepEqual([h2.points(), idsOf(h2).map((x) => x.split(":").slice(0, 3).join(":"))], [10, ["bankreq:101:42", "bankno:101"]], String(first));
    await h2.click(idsOf(h2)[0]);
    assert.deepEqual(h2.db.payment_requests.map((q) => q.status), ["approved", "pending", "approved"], String(first));
  }
});

// ═══ §9.45.8 넷째 — 답하지 않은 입금 글이 남은 채, 이틀을 넘겨 다른 금액 신청을 카드로 먼저 승인한 뒤 옛 글의 버튼을 누름 ═══
const oldNote = async (paid, hours, asked, g, o = {}) => {                  // 입금(묻는 글) → hours 뒤 신청 #41 → 카드로 승인 → 한 시간 뒤
  const h = guard7([], { autoKnown: false });
  await h.send(dep(paid));
  const old = idsOf(h).find((x) => x.startsWith("bankok"));
  h.tick(hours * HR); h.db.payment_requests.push(reqRow(41, asked, g, { created_at: atH(hours), ...o }));
  assert.equal((await h.card(41)).approved, true);
  h.tick(HR);
  return { h, old, p: h.points() };
};
test("§9.45.8 넷째 옛 입금 글을 두고 이틀 넘게 뒤 다른 금액 신청을 카드로 승인했으면, 옛 글의 반영 버튼은 묻는다 · 정말 따로 낸 돈이면 물은 뒤 한 번 들어간다", async () => {
  for (const [paid, asked, g] of [[45000, 55000, 10], [90000, 105000, 20], [55000, 45000, 10]]) for (const ch of ["transfer", null]) for (const hours of [47, 49, 4 * 24, 13 * 24]) {
    const { h, old, p } = await oldNote(paid, hours, asked, g, { pay_channel: ch }), what = `${paid} 입금 · ${hours}시간 뒤 ${asked} 신청(${ch})`;
    const r = await h.click(old);
    assert.deepEqual([h.points(), linksOf(h)], [p, [null]], what);
    assert.match(r.content, /#41/, what);
    const go = r.components.flatMap((c) => c.components).map((b) => b.custom_id).find((x) => x.startsWith("bankgo"));
    assert.match((await h.click(go)).content, /^✅ 반영했어요/, what);
    const after = h.points();
    assert.ok(after > p, what);
    await h.click(go); await h.click(old);
    assert.equal(h.points(), after, `${what} · 또 눌러도 한 번`);
  }
});
test("§9.45.8 넷째 뒤에 승인한 신청의 돈이 따로 와 있거나, 카드 결제이거나, 입금하고 14일을 넘겨 신청했으면 옛 글의 버튼은 전처럼 바로 들어간다", async () => {
  const own = await oldNote(45000, 72, 55000, 10); await own.h.send(dep(55000));
  const card = await oldNote(45000, 72, 55000, 10, { pay_channel: "groble" });
  const far = await oldNote(45000, 15 * 24, 55000, 10);
  for (const [what, { h, old }] of Object.entries({ own, card, far })) {
    const p = h.points();
    assert.match((await h.click(old)).content, /^✅ 반영했어요/, what);
    assert.equal(h.points(), p + 10, what);
  }
});
test("§9.45.8 넷째 옛 글이 대기 신청과 짝지어져 있을 때도 같다 — 글의 버튼도, 그 신청의 카드도 묻는다", async () => {
  const start = async (before) => {                                         // before = 입금 몇 시간 앞에 신청했나 — 이틀을 넘겼으면 글에 그 신청의 승인 버튼이 달린다
    const h = guard7([reqRow(40, 45000, 10, { created_at: atH(-before) })], { autoKnown: false });
    await h.send(dep(45000)); const old = idsOf(h).find((x) => x.startsWith("bankreq"));
    h.tick(3 * DY); h.db.payment_requests.push(reqRow(41, 55000, 10, { created_at: atH(72) }));
    assert.equal((await h.card(41)).approved, true); h.tick(HR);
    return { h, old };
  };
  const a = await start(60); assert.ok(a.old); await a.h.click(a.old);
  assert.equal(a.h.points(), 10, "글의 버튼");
  for (const before of [1, 60]) {
    const b = await start(before), g = await b.h.card(40);
    assert.deepEqual([!!g.warn, b.h.points()], [true, 10], `신청 카드 · ${before}`);
    assert.equal((await b.h.card(40, g.latest)).approved, true);
    assert.deepEqual([b.h.points(), linksOf(b.h)], [20, [40]], "확인하고 누르면 그 입금에 이어진다");
  }
});

test("§9.45.8 넷째 글의 버튼이 거의 같은 때 두 번 처리돼도 한 번 들어간다 — 서버 하나 · 둘, DB 왕복 0 · 40 · 200ms, 0 ~ 400ms 차이, 재결제 · 새 수강생, 카드 신청을 반려한 뒤", async () => {
  const sleep = (n) => new Promise((r) => setTimeout(r, n));
  const one = async (kind, two, L, d, card) => {
    const what = `${kind} · 서버 ${two ? "둘" : "하나"} · DB ${L}ms · ${d}ms 차이${card ? " · 카드 반려 뒤" : ""}`, hook = {}, who = kind === "banknew" ? "김새봄" : "홍길동";
    const [a, c, t] = twoServers({}, { hook, autoKnown: false });
    await a.send(dep(55000, who));
    if (card) t.payment_requests.push(reqRow(41, 55000, 10, { status: "rejected", decided_at: atH(0), pay_channel: "groble", student_id: kind === "banknew" ? null : 99, student_name: who }));
    const btn = idsOf(a).find((x) => x.startsWith(kind));
    assert.ok(btn, what);
    if (L) for (const k of ["select", "insert", "inserted", "patch", "patched"]) hook[k] = () => sleep(L / 2);
    await Promise.all([a.click(btn), sleep(d).then(() => (two ? c : a).click(btn))]);
    assert.deepEqual([t.payments.length, a.points(), t.payment_requests.filter((q) => q.status === "pending").length], [1, 10, 0], what);
    assert.equal(t.bank_alerts[0].match_ref, t.payment_requests.find((q) => q.status === "approved").id, what);
  };
  const all = [];
  for (const kind of ["bankok", "banknew"]) for (const two of [false, true]) for (const L of [0, 40, 200]) for (const d of [0, 30, 100, 150, 400]) for (const card of [false, true]) all.push(one(kind, two, L, d, card));
  await Promise.all(all);
});

// ═══════════════ 두 번 막기(§9.45.8)와 결제한 날 고르기(§9.91.8)가 만나는 자리 ═══════════════
const D8 = "2027-01-08", D9 = "2027-01-09", keyOf = (d) => d.replace(/-/g, "");
const splitAlert = (o = {}) => ({ id: 1, account_key: "toss", direction: "in", amount: 55000, counterparty: null, occurred_at: null, posted_at: `${D9}T00:01:00+09:00`, received_at: new Date(KST(`${D9}T00:01:00`)).toISOString(), match_status: "none", match_kind: null, match_ref: null, ...o });
const dayReq = (id, o = {}) => reqRow(id, 55000, 10, { paid_on: D8, hold_note: null, created_at: new Date(KST(`${D8}T20:00:00`)).toISOString(), ...o });
test("§9.45.8 × §9.91.8 날 고르는 버튼이 거의 같은 때 두 번 처리돼도 한 번 들어가고, 들어간 날과 기록한 날이 같다 — 같은 날 두 번 · 다른 날 하나씩 · 다른 날을 다시 고른 뒤 두 번", async () => {
  const sleep = (n) => new Promise((r) => setTimeout(r, n));
  const one = async (two, L, d, first, second, blocked) => {
    const what = `서버 ${two ? "둘" : "하나"} · DB ${L}ms · ${d}ms 차이 · ${first} → ${second}${blocked ? ` · 앞서 ${blocked} 가 막힘` : ""}`, hook = {};
    const [a, c, t] = twoServers({ admin_audit: [], payment_requests: [dayReq(41)], bank_alerts: [splitAlert()] }, { hook, autoKnown: false, start: KST(`${D9}T10:00:00`) });
    if (blocked) { t.failApprove = 400; a.db.failApprove = 400; await a.click(`bankreq:1:41:${keyOf(blocked)}`); t.failApprove = 0; a.db.failApprove = 0; assert.deepEqual([t.payments.length, t.payment_requests[0].paid_on], [0, blocked], what); }
    if (L) for (const k of ["select", "insert", "inserted", "patch", "patched"]) hook[k] = () => sleep(L / 2);
    const [x, y] = await Promise.all([a.click(`bankreq:1:41:${keyOf(first)}`), sleep(d).then(() => (two ? c : a).click(`bankreq:1:41:${keyOf(second)}`))]);
    const q = t.payment_requests[0], won = [x, y].filter((r) => /^✅ 반영했어요/.test(r.content || ""));
    assert.deepEqual([t.payments.length, a.points(), q.status, won.length], [1, 10, "approved", 1], what);
    const day = won[0] === x ? first : second;
    assert.deepEqual([q.paid_on, t.admin_audit.at(-1).detail.date], [day, day], `${what} · 진 쪽이 날을 바꾸지 않는다`);
    assert.ok(won[0].content.includes(`결제한 날 ${day} · `), what);
  };
  const all = [];
  for (const two of [false, true]) for (const L of [0, 40, 200]) for (const d of [0, 30, 100, 150, 400, 1000]) for (const [x, y, b] of [[D8, D8], [D9, D9], [D8, D9], [D9, D8], [D9, D9, D8], [D8, D8, D9], [D9, D8, D8]]) all.push(one(two, L, d, x, y, b));
  await Promise.all(all);
});
test("§9.45.8 × §9.91.8 고른 날을 못 적으면 승인하지 않고 입금 줄도 놓는다 — 다시 누르면 들어간다", async () => {
  const hook = {}, h = guard7([dayReq(41)], { hook, autoKnown: false, start: KST(`${D9}T10:00:00`) }); h.db.bank_alerts.push(splitAlert());
  hook.insert = (t) => { if (t === "admin_audit") throw Object.assign(new Error("down"), { status: 503 }); };
  assert.match((await h.click(`bankreq:1:41:${keyOf(D8)}`)).ephemeral, /결제한 날을 읽거나 적지 못했어요/);
  assert.deepEqual([h.points(), h.db.payment_requests[0].status, h.db.bank_alerts[0].match_kind], [0, "pending", null]);
  delete hook.insert;
  assert.match((await h.click(`bankreq:1:41:${keyOf(D9)}`)).content, new RegExp(`결제한 날 ${D9} · 새 규칙`));
  assert.equal(h.points(), 10);
});
test("§9.45.8 × §9.91.8 입금 글 — 「따로 들어온 돈」 확인과 날 고르기가 둘 다 필요하면 확인부터 받고 이어서 고른다 · 확인을 건너뛴 날 버튼은 넣지 않는다", async () => {
  const start = async () => {
    const h = guard7([dayReq(40), dayReq(41)], { autoKnown: false, start: KST(`${D8}T21:00:00`) });
    assert.equal((await h.card(40)).approved, true);                          // 짝 입금 없이 먼저 승인한 같은 금액 신청
    h.clock(KST(`${D9}T10:00:00`)); h.db.bank_alerts.push(splitAlert({ counterparty: "홍길동" }));
    return h;
  };
  for (const day of [D8, D9]) {
    const h = await start();
    for (const skip of ["bankreq:1:41", `bankreq:1:41:${keyOf(day)}`]) { const r = await h.click(skip); assert.equal(r.result.code, "conflict", skip); assert.equal(h.points(), 10, skip); }
    const ask = await h.click("bankreq:1:41"), go = ask.components.flatMap((x) => x.components).find((b) => /^bankreq:1:41:/.test(b.custom_id)).custom_id;
    const pick = await h.click(go);
    assert.match(pick.content, /실제로 들어온 날을 골라 주세요/); assert.equal(h.points(), 10);
    const btn = pick.components[0].components.map((b) => b.custom_id).find((x) => x.includes(`:${keyOf(day)}:`));
    assert.ok(btn, "본 신청 목록이 날 버튼에 실린다");
    assert.match((await h.click(btn)).content, new RegExp(`^✅ 반영했어요[^]*결제한 날 ${day} · `)); await h.click(btn);
    assert.deepEqual([h.points(), h.db.payment_requests[1].paid_on], [20, day]);
  }
});
test("§9.45.8 × §9.91.8 신청 카드 — 승인하면서 이을 입금의 날이 화면과 다르면 넣지 않고 새 날을 보인다 · 「따로 들어온 돈이 맞아요」도 같다", async () => {
  // 신청한 날 8일 · 이름이 있는 입금이 9일에 들어왔는데 아직 안 이어졌다
  for (const occurred of [`${D9}T00:01:00+09:00`, null]) {
    const h = guard7([dayReq(41)], { autoKnown: false, start: KST(`${D9}T10:00:00`) }), card = realCard(h);
    h.db.bank_alerts.push(splitAlert({ counterparty: "홍길동", occurred_at: occurred }));
    await card.press("payreq_ok:41"); assert.match(card.screen.content, /\*\*2027-01-08\*\* → 전 규칙/);
    await card.press("payreq_go:41:99");
    assert.deepEqual([h.points(), h.db.payment_requests[0].status, h.db.bank_alerts[0].match_ref], [0, "pending", 41]);
    if (occurred) assert.match(card.screen.content, /\*\*2027-01-09\*\* → 새 규칙[^]*결제한 날이 바뀌었어/);
    else { assert.ok(card.screen.buttons.includes("payreq_set:41:20270108") && !card.screen.buttons.some((b) => /^payreq_go/.test(b)), "갈렸으면 승인 버튼 없이 날부터"); await card.press("payreq_set:41:20270109"); }
    assert.ok(card.screen.buttons.includes("payreq_go:41:99"));
    await card.press("payreq_go:41:99"); await card.press("payreq_go:41:99");
    assert.deepEqual([h.points(), h.db.payment_requests[0].status], [10, "approved"]);
  }
  // 최근 승인이 있어 한 번 더 묻는 신청 — 묻는 글에도 날이 있고, 그사이 날이 바뀌면 sure 도 넣지 않는다
  const h = guard7([dayReq(40), dayReq(41)], { autoKnown: false, start: KST(`${D9}T10:00:00`) }), card = realCard(h);
  assert.equal((await h.card(40)).approved, true);
  await card.press("payreq_ok:41"); await card.press("payreq_go:41:99");
  const sure = card.screen.buttons.find((b) => /^payreq_sure:41:99:/.test(b));
  assert.ok(sure, card.screen.content); assert.match(card.screen.content, /\*\*2027-01-08\*\* → 전 규칙/);
  h.db.bank_alerts.push(splitAlert({ occurred_at: `${D9}T00:01:00+09:00`, match_status: "matched", match_kind: "payment_request", match_ref: 41 }));
  await card.press(sure);
  assert.deepEqual([h.points(), h.db.payment_requests[1].status], [10, "pending"]);
  assert.match(card.screen.content, /\*\*2027-01-09\*\* → 새 규칙[^]*결제한 날이 바뀌었어/);
});

test("§9.45.8 넷째 새 수강생 버튼이 서버 둘에 갔고, 신청을 만든 직후 다른 서버가 그 신청을 입금에 이어 두기만 했어도 — 만든 쪽이 끝까지 넣는다 · 한 번만", async () => {
  for (const kind of ["banknew", "bankok"]) {
    const hook = {}, [a, c, t] = twoServers({}, { hook, autoKnown: false }), who = kind === "banknew" ? "김새봄" : "홍길동";
    await a.send(dep(55000, who));
    const btn = idsOf(a).find((x) => x.startsWith(kind));
    let other = null;
    hook.inserted = async (tb) => { if (tb === "payment_requests" && !other) { other = c.click(btn); await other; } };
    const r = await a.click(btn);
    assert.ok(other, kind);
    assert.match(r.content, /^✅ 반영했어요|이미 .*처리됐어요/, kind);
    assert.deepEqual([t.payments.length, a.points(), t.payment_requests.filter((q) => q.status === "pending").length], [1, 10, 0], kind);
    await a.click(btn); await c.click(btn);
    assert.equal(a.points(), 10, kind);
  }
});

// 신청 카드의 같은 버튼을 거의 같은 때 두 번 — 서버 하나(둘째는 줄을 선다) · 서버 둘. 두 누름 모두 누를 때의 화면을 들고 간다
const cardTwice = async (alerts, req, { two, gap, start }) => {
  const [a, c, t] = twoServers({ admin_audit: [], payment_requests: [dayReq(41, req)] }, { autoKnown: false, start: KST(start) });
  const one = realCard(a), other = realCard(two ? c : a);
  await one.press("payreq_ok:41"); assert.ok(one.screen.buttons.includes("payreq_go:41:99"), one.screen.content);
  t.bank_alerts.push(...alerts); other.screen.content = one.screen.content;
  await Promise.all([one.press("payreq_go:41:99"), (async () => { for (let i = 0; i < gap; i++) await wait5(); await other.press("payreq_go:41:99"); })()]);
  return { a, c, t, one, other };
};
const TWICE = [false, true].flatMap((two) => [0, 1, 2, 4, 8, 12].map((gap) => ({ two, gap })));
const atDay = (d, hm) => new Date(KST(`${d}T${hm}:00`)).toISOString();
test("§9.45.8 × §9.91.8 신청 카드의 승인을 거의 같은 때 두 번 — 입금의 날이 화면과 다르면 둘째 누름도 넣지 않는다 · 은행 시각이 없으면 날부터 고른다", async () => {
  await Promise.all(TWICE.flatMap((o) => [atDay(D9, "09:00"), null].map(async (occurred) => {
    const why = JSON.stringify({ ...o, occurred });
    const { a, t, one, other } = await cardTwice([splitAlert({ counterparty: "홍길동", occurred_at: occurred })], {}, { ...o, start: `${D9}T10:00:00` });
    assert.deepEqual([a.points(), t.payment_requests[0].status, t.bank_alerts[0].match_ref], [0, "pending", 41], why);
    // 멈춘 뒤 다시 누르면 이어 간다
    for (const s of new Set([one, other])) assert.match(s.screen.content, occurred ? /\*\*2027-01-09\*\* → 새 규칙/ : /통장에 들어온 시각을 못 읽었어/, why);
    if (!occurred) { assert.ok(!one.screen.buttons.some((b) => /^payreq_go/.test(b)), why); await one.press("payreq_set:41:20270109"); }
    await one.press("payreq_go:41:99");
    assert.deepEqual([a.points(), t.payment_requests[0].status, t.payments.length], [10, "approved", 1], why);
  })));
});
test("§9.45.8 신청 카드의 승인을 거의 같은 때 두 번 — 같은 분이 같은 금액을 두 번 보냈으면 둘째 입금은 그 신청에 묶이지 않고 따로 들어간다", async () => {
  await Promise.all(TWICE.map(async (o) => {
    const why = JSON.stringify(o), two = [1, 2].map((id) => splitAlert({ id, counterparty: "홍길동", occurred_at: atDay(D9, `0${7 + id}:00`), received_at: atDay(D9, `0${7 + id}:00`) }));
    const { a, t, one, other } = await cardTwice(two, { paid_on: D9, created_at: atDay(D9, "07:00") }, { ...o, start: `${D9}T10:00:00` });
    assert.deepEqual([a.points(), t.payment_requests[0].status, t.bank_alerts.map((r) => r.match_ref)], [10, "approved", [41, null]], why);
    if (!o.two) assert.equal(t.bank_alerts[1].notify_failed_at || null, null, `${why} 묶었다 풀지 않았으니 다시 알릴 것도 없다`);
    for (const s of new Set([one, other])) assert.ok(!s.screen.buttons.some((b) => /^payreq_(go|sure)/.test(b)), why);
    const r = await a.click("bankok:2:99:p10"), go = (r.components || []).flatMap((x) => x.components).map((b) => b.custom_id).find((x) => /^bankgo/.test(x));
    if (go) await a.click(go);
    assert.equal(a.points(), 20, `${why} ${r.content || r.ephemeral}`);
  }));
});
test("§9.45.8 신청 카드가 상태를 본 뒤 입금을 잇기 전에 다른 서버가 다른 입금으로 승인 — 이은 입금을 풀어 둔다 · 넣다가 끊긴 뒤 다시 누르면 이어 간다", async () => {
  // 카드는 1번 입금을 이으려 하고, 그 사이 다른 서버의 통장 글 버튼이 2번 입금으로 같은 신청을 승인한다
  for (const day of [D8, D9]) {                                             // D8 = 화면의 날과도 다르다
    const hook = {}, [a, c, t] = twoServers({ admin_audit: [], payment_requests: [dayReq(41, day === D9 ? { paid_on: D9, created_at: atDay(D9, "07:00") } : {})] }, { hook, autoKnown: false, start: KST(`${D9}T10:00:00`) }), card = realCard(a);
    await card.press("payreq_ok:41");
    for (const id of [1, 2]) t.bank_alerts.push(splitAlert({ id, counterparty: "홍길동", occurred_at: atDay(D9, `0${7 + id}:00`), received_at: atDay(D9, `0${7 + id}:00`) }));
    let done = null;
    hook.patch = async (tb, p) => { if (tb === "bank_alerts" && p.match_ref === 41 && !done) { hook.patch = null; done = c.click("bankreq:2:41"); const r = await done; if (/^[^✅]/.test(r.content || "")) for (const b of (r.components || []).flatMap((x) => x.components)) if (/^bankreq:2:41:/.test(b.custom_id)) { await c.click(b.custom_id); break; } } };
    await card.press("payreq_go:41:99");
    assert.ok(done, day);
    assert.deepEqual([a.points(), t.payment_requests[0].status, t.bank_alerts.map((r) => r.match_ref)], [10, "approved", [null, 41]], day);
    assert.match(card.screen.content, /이미 처리됐어\(승인\)/, day);
    await a.match.renotify(); await a.click("bankok:1:99:p10").then(async (r) => { const go = (r.components || []).flatMap((x) => x.components).map((b) => b.custom_id).find((x) => /^bankgo/.test(x)); if (go) await a.click(go); });
    assert.equal(a.points(), 20, "풀어 둔 입금은 따로 들어간다");
  }
  // 입금 줄을 이은 뒤 승인이 끊겼다 — 이은 채로 남고, 다시 누르면 그 입금으로 한 번 들어간다
  const h = guard7([dayReq(41, { paid_on: D9 })], { autoKnown: false, start: KST(`${D9}T10:00:00`) }), card = realCard(h);
  h.db.bank_alerts.push(splitAlert({ counterparty: "홍길동", occurred_at: atDay(D9, "09:00") }));
  await card.press("payreq_ok:41"); h.db.failApprove = 500; await card.press("payreq_go:41:99"); h.db.failApprove = 0;
  assert.deepEqual([h.points(), h.db.bank_alerts[0].match_ref], [0, 41]);
  await card.press("payreq_go:41:99"); assert.deepEqual([h.points(), h.db.payment_requests[0].status], [10, "approved"]);
});

// ── 무작위 순서 — 한 번 낸 돈(55,000원) · 신청 0~3건 · 끊김 · 꺼짐 · 겹쳐 누름. 원장은 정직하다(통장에 한 번 찍힌 것을 안다).
//   셋 가운데 하나(번호가 3의 배수)는 알림이 며칠씩 늦는다 — 시작한 때부터 많아야 13일쯤이라 늘 14일 안이다.
//   또 하나(나머지가 1)는 입금이 온 뒤 이틀을 넘겨 다른 금액 신청이 들어온다 — 옛 입금 글이 답 없이 남아 있을 때.
//   BANK_FUZZ_RUNS=5000 BANK_FUZZ_FROM=1 node --test scripts/bank-alerts.test.cjs 로 더 돌린다
async function randomOrder(seed) {
  let x = Math.imul(seed, 2654435761) >>> 0 || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const tr = []; let faults = true, gen = 0, ms = 0, id = 500;
  const mkHook = () => {
    const mine = gen, dead = async () => { if (gen !== mine) await never; };
    const f = async (p, w) => { await dead(); if (faults && rnd() < p) { tr.push(w); throw Object.assign(new Error("net"), { status: 503 }); } };
    const kill = async (w) => { if (faults && rnd() < 0.04) { tr.push(`꺼짐:${w}`); gen += 1; await never; } };
    return { select: () => f(0.02, "읽기끊김"), insert: (t) => f(0.03, `넣기끊김:${t}`), patch: async (t) => { await f(0.04, `쓰기끊김:${t}`); await kill(t); },
      inserted: async (t) => { await kill(t); await f(0.06, `넣은뒤끊김:${t}`); }, patched: (t) => f(0.05, `쓴뒤끊김:${t}`) };
  };
  const dmOk = () => !(faults && rnd() < 0.2);
  const payer = rnd() < 0.5 ? OTHER : "홍길동", inRoster = payer === OTHER && rnd() < 0.5;
  const reqs = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => (payer === OTHER ? byOther : reqRow)(41 + i, pick([55000, 55000, 45000]), 10, { created_at: new Date(JAN - pick([1, 5, 30, 60]) * HR).toISOString() }));
  const students = [...oneStudent(), ...(inRoster ? [{ id: 77, name: OTHER, status: "active", trainer_id: 5, remain: 2 }] : [])];
  const late = reqs.length > 1 && rnd() < 0.4 ? reqs.pop() : null;          // 하나는 나중에 들어온다
  tr.push(`입금자=${payer}${inRoster ? "(명부)" : ""}`, ...reqs.map((r) => `#${r.id}:${r.amount}`), ...(late ? [`늦게#${late.id}:${late.amount}`] : []));
  let h = guard7([], { hook: mkHook(), dmOk, tables: { students, payment_requests: reqs } }), my = 0;
  const dms = [], all = () => [...dms, ...h.dms];
  const run = (p) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((r) => { let n = 12; const go = () => (n-- ? setImmediate(go) : r("멈춤")); go(); })]);
  const heal = () => { if (gen === my) return; my = gen; dms.push(...h.dms); h = guard7([], { tables: h.db, state: h.state, start: JAN + ms, idBase: (id += 500), hook: mkHook(), dmOk }); };
  const tick = (n) => { ms += n; h.tick(n); };
  const btns = (d) => (d.components || []).flatMap((c) => c.components);
  // 정직한 원장: 한 번 찍힌 돈이라 「같은 입금」만 · 이미 승인된 신청이 보이는 확인은 누르지 않는다
  const okay = (d, c) => /^bank(ok|new|req|go|same)/.test(c.custom_id) && !(/승인됨/.test(d.text) && /^bank(go|req:\d+:\d+:go)/.test(c.custom_id));
  const click = async (d, c, times = 1) => {
    tr.push(c.custom_id);
    const rs = await run(Promise.all(Array.from({ length: times }, () => h.click(c.custom_id).catch(() => null))));
    if (Array.isArray(rs)) for (const r of rs) if (r) { if ((r.components || []).length) h.dms.push({ text: r.content, components: r.components, screen: true }); for (const f of r.follow || []) h.dms.push({ text: f.content, components: f.components, screen: true }); }
  };
  const pending = () => h.db.payment_requests.filter((q) => q.status === "pending" && /^app:/.test(q.requested_by));
  const card = async () => { const q = pending().length && pick(pending()); if (q) { tr.push(`카드#${q.id}`); await run(h.card(q.id)); } };
  await run(h.match.renotify()); heal();
  let idle = seed % 3 === 1 ? pick([2, 3, 5]) * DY + HR : 0, after = 0;          // idle = 입금 뒤 새 신청까지 비는 시간
  let sent = false, room = seed % 3 === 0 ? 10 * DY : 0;                      // room = 알림이 더 늦을 수 있는 시간
  const hurry = room ? 0.1 : 0.5;
  for (let i = 0, n = 8 + Math.floor(rnd() * 14); i < n; i++) {
    const r = rnd();
    if ((!sent && r < hurry) || r < 0.06) { tr.push("알림"); await run(h.send(dep(55000, payer))); sent = h.db.bank_alerts.length > 0; }
    else if (r < 0.36) { const d = all().length && pick(all()); const c = d && btns(d).find((y) => okay(d, y)); if (c) await click(d, c, rnd() < 0.3 ? 2 : 1); }
    else if (r < 0.5) await card();
    else if (r < 0.55 && pending().length > 1) { const q = pick(pending()); tr.push(`반려#${q.id}`); await run(h.sbPatch("payment_requests", `id=eq.${q.id}&status=eq.pending`, { status: "rejected", decided_at: new Date(JAN + ms).toISOString() })); }
    else if (r < 0.6 && late && !h.db.payment_requests.some((q) => q.id === late.id)) { tr.push(`신청#${late.id}`); h.db.payment_requests.push({ ...late, created_at: new Date(JAN + ms).toISOString() }); }
    else if (r < 0.68) { gen += 1; tr.push("다시켜짐"); }
    else { tr.push("다시알리기"); await run(h.match.renotify()); }
    heal(); tick(pick([MN, 5 * MN, 20 * MN, 3 * HR]));
    if (sent && idle && rnd() < 0.4) {
      tick(idle); tr.push(`${idle / HR}시간 비고 신청#49`); idle = 0; after = 1;
      h.db.payment_requests.push((payer === OTHER ? byOther : reqRow)(49, 45000, 10, { created_at: new Date(JAN + ms).toISOString() }));
    }
    if (!sent && room > 0) { const d = Math.min(room, pick([HR, DY, 2 * DY, 3 * DY])); room -= d; tick(d); tr.push(`${d / HR}시간 지남`); }
  }
  // 끊김이 풀린 뒤 — 원장이 DM 과 신청 카드만으로 끝낼 수 있어야 한다
  faults = false; heal();
  if (!h.db.bank_alerts.length) await h.send(dep(55000, payer));
  for (let i = 0; i < 60; i++) { tick(30 * MN); await h.match.renotify(); }
  const dmCount = all().filter((d) => !d.screen).length, mid = h.points();
  const tried = new Set();
  for (let i = 0; i < 12 && !h.points(); i++) {                                 // 마지막 DM 부터 하나씩 눌러 보고, 안 되면 신청 카드
    const d = all().reverse().find((y) => !tried.has(y) && btns(y).some((c) => okay(y, c)));
    if (d) { tried.add(d); await click(d, btns(d).find((c) => okay(d, c))); }
    if (!h.points()) { const q = pending()[0]; if (q) { const g = await h.card(q.id); if (g.warn) tr.push(`경고#${q.id}`); } }
  }
  const end = h.points();
  for (const q of pending()) await h.card(q.id);                                // 남은 신청을 그냥 승인하려 해도 확인이 막는다
  for (const d of all()) for (const c of btns(d)) if (/^bank(ok|new|req)/.test(c.custom_id) && okay(d, c)) await h.click(c.custom_id).catch(() => null);
  const first = h.db.bank_alerts[0], early = h.db.payment_requests.filter((q) => q.status === "approved" && /^app:/.test(q.requested_by) && Number(q.amount) !== 55000);
  const lateBy = Math.max(0, ...early.map((q) => Date.parse(first.received_at) - Date.parse(q.decided_at)));      // 다른 금액 신청을 승인하고 알림이 온 때까지
  return { h, tr, dmCount, mid, end, lateBy, after, points: h.points() };
}
test("§9.45.8 무작위 순서 — 신청이 여럿이고 입금자 이름이 달라도, 한 번 낸 돈은 한 번만 들어가고 원장이 끝낼 수 있다", async () => {
  const from = Number(process.env.BANK_FUZZ_FROM || 1), runs = Number(process.env.BANK_FUZZ_RUNS || 400);
  const bad = {}; let slow = 0, later = 0;
  for (let seed = from; seed < from + runs; seed++) {
    const r = await randomOrder(seed);
    if (r.lateBy > 2 * DY) slow += 1;
    later += r.after;
    const why = r.points > 10 ? "두 번 들어감" : r.end < 10 ? "끝낼 수 없음" : !r.dmCount ? "DM 없음" : r.dmCount > 12 ? "DM 이 너무 많음" : null;
    if (why) (bad[why] = bad[why] || []).push(`seed ${seed} · ${r.points}P · DM ${r.dmCount} · ${r.tr.join(" > ")} · 신청 ${r.h.db.payment_requests.map((q) => `${q.id}:${q.amount}:${q.status}:${q.requested_by}`).join(" ")} · 줄 ${r.h.db.bank_alerts.map((a) => `${a.id}:${a.match_status}:${a.match_ref}`).join(" ")}`);
  }
  assert.deepEqual(Object.entries(bad).map(([k, v]) => `${k} ${v.length}건\n${v.slice(0, 2).join("\n")}`), []);
  if (runs >= 400) assert.ok(slow >= 5, `이틀 넘게 늦은 순서가 ${slow}가지뿐`);
  if (runs >= 400) assert.ok(later >= 50, `입금 뒤 이틀 넘게 비고 신청한 순서가 ${later}가지뿐`);
});

// ═══════════════ 두 막기를 함께 — §9.45.8(먼저 승인한 신청의 돈) × §9.92.1(통장으로 승인하면 안 되는 신청) ═══════════════
test("§9.45.8 × §9.92.1 카드 신청은 언제 온 입금이든 승인 버튼이 달리지 않고, 「따로 들어온 돈」 번호까지 만들어 눌러도 승인되지 않는다", async () => {
  const card = reqRow(41, 55000, 10, { pay_channel: "groble", requested_by: "groble:owner" });
  for (const wait of [1, 47, 49, 72, 240]) for (const first of [null, 55000, 45000]) {
    const h = guard7([...(first ? [reqRow(40, first, 10)] : []), { ...card }]), what = `${wait}시간 · 먼저 승인 ${first}`;
    if (first) await h.card(40);
    h.tick(wait * HR); await h.send(dep(55000));
    assert.deepEqual(idsOf(h).filter((x) => x.startsWith("bankreq:")), [], what);
    const before = h.points();
    for (const id of ["bankreq:101:41", "bankreq:101:41:go:40", "bankreq:101:41:go:40,41"]) await h.click(id);
    assert.equal(h.db.payment_requests.find((q) => q.id === 41).status, "pending", what);
    assert.equal(h.points(), before, what);
  }
});
test("§9.45.8 × §9.92.1 「따로 들어온 돈」 버튼도 멈춘 신청과 결제한 날을 모르는 신청은 승인하지 않는다 — 풀리면 같은 버튼으로 된다", async () => {
  const { DAY_UNKNOWN } = require("../payreq-paid-on.cjs");
  for (const [stop, clear, why] of [[{ hold_note: "금액 정정 중" }, { hold_note: null }, /승인이 멈춰 있어요/], [{ memo: DAY_UNKNOWN }, { memo: null }, /결제한 날을 몰라요/]]) for (const first of [55000, 45000]) {
    const h = guard7([reqRow(40, first, 10, { hold_note: null }), reqRow(41, 55000, 10, { hold_note: null })]);
    await h.card(40); h.tick(HR); await h.send(dep(55000));
    const go = idsOf(h).find((x) => x.startsWith("bankreq:101:41:go:"));
    assert.ok(go, String(first));
    Object.assign(h.db.payment_requests[1], stop);
    const r = await h.click(go);
    assert.match(r.ephemeral, why);
    assert.deepEqual([h.db.payment_requests[1].status, h.db.bank_alerts[0].match_kind || null, h.points()], ["pending", null, 10]);
    Object.assign(h.db.payment_requests[1], clear);
    await h.click(go);
    assert.deepEqual([h.db.payment_requests[1].status, h.points()], ["approved", 20]);
  }
});
test("§9.45.8 × §9.92 12월 31일에 넣은 옛 가격 — 알림이 1월에 와도 저절로 들어가지만, 먼저 승인한 신청이 있으면 묻는다", async () => {
  const pay = async (occurred, late, first) => {
    const h = guard7(first ? [reqRow(40, first, 10, { created_at: "2026-12-31T10:00:00Z" })] : [], { start: KST("2026-12-31T20:00:00") });
    if (first) await h.card(40);
    h.tick(Date.parse(occurred) - KST("2026-12-31T20:00:00") + late);
    const row = { id: 101, account_key: "toss", direction: "in", amount: 45000, counterparty: "홍길동", occurred_at: new Date(Date.parse(occurred)).toISOString(), posted_at: null,
      received_at: new Date(Date.parse(occurred) + late).toISOString(), notified_at: null, match_kind: null };
    h.db.bank_alerts.push(row); await h.match.onSaved({ ...row });
    return h;
  };
  const LAST = "2026-12-31T23:59:59+09:00", NEW = "2027-01-01T00:00:00+09:00";
  for (const late of [1000, 49 * HR, 5 * DY]) {
    assert.equal((await pay(LAST, late)).points(), 10, `31일 · ${late}`);
    assert.equal((await pay(NEW, late)).points(), 0, `1일 · ${late}`);
    for (const first of [45000, 55000]) for (const at of [LAST, NEW]) assert.equal((await pay(at, late, first)).points(), 10, `먼저 승인 ${first} · ${at} · ${late}`);
  }
});

test("§9.93 레벨 테스트비 입금 — 짝이 없거나 이름만 맞으면 기다리는 신청 단추를 붙인다 · 번호까지 맞아 저절로 끝났거나 결제 신청의 돈이면 안 붙인다", async () => {
  const calls = [];
  const levelTest = { attach: async ({ alert, pick, text, components }) => { calls.push(pick); return { text: `${text}\n단추`, components: [...components, { type: 1, components: [{ custom_id: `ltpaid:ask:1:${alert.id}` }] }] }; } };
  const run = async (consults, who, requests = []) => {
    const db = { bank_alerts: [{ id: 1, amount: 20000, counterparty: who, direction: "in", occurred_at: new Date(NOW).toISOString(), received_at: new Date(NOW).toISOString() }], consults, payment_requests: requests }, dms = [];
    const match = m.createBankMatch({ levelTest, now: () => NOW, log: { log() {}, warn() {}, error() {} }, levelTestFee: async () => 20000, products: async () => [],
      sbSelect: async (t, q) => (t === "consults" ? db.consults.filter((r) => r.paid_status === "unpaid" && (!/fee=eq\.20000/.test(q))) : t === "payment_requests" ? (/status=eq\.pending&amount/.test(q) ? db.payment_requests : []) : []),
      sbPatch: async (t, f, p) => { const r = (db[t] || []).filter((x) => new RegExp(`(^|&)id=eq\\.${x.id}(&|$)`).test(f)); r.forEach((x) => Object.assign(x, p)); return r; },
      notifyOwner: async (text, extra) => { dms.push({ text, components: extra.components }); return true; } });
    await match.onSaved({ ...db.bank_alerts[0] });
    return dms[0];
  };
  const c = (o = {}) => ({ id: 148, student_name: "홍길동", kind: "consult", fee: 0, paid_status: "unpaid", status: "pending", depositor_name: "홍길동48", created_at: ago(3), ...o });
  assert.match((await run([], "모르는사람")).text, /단추$/); assert.deepEqual(calls.splice(0), [0]);
  assert.match((await run([c()], "홍길동")).text, /단추$/); assert.deepEqual(calls.splice(0), [148]);
  const auto = await run([c()], "홍길동48");
  assert.match(auto.text, /입금 완료로 바꿨어요/); assert.deepEqual(calls.splice(0), []);
  const free = c({ charge_type: "free" }), gift = await run([free], "홍길동48");      // 돈을 안 받기로 한 신청은 번호와 이름이 맞는 돈이 와도 그대로다
  assert.doesNotMatch(gift.text, /입금 완료로 바꿨어요/); assert.equal(free.paid_status, "unpaid"); assert.deepEqual(calls.splice(0), [0]);
  await run([], "홍길동", [{ id: 7, status: "pending", student_name: "홍길동", kind: "상담", amount: 20000, created_at: ago(3) }]);
  assert.deepEqual(calls, []);
});

test("§9.92 1월 2일부터 새로 팔지 않는 레슨 금액 — 신청 없이 오면 저절로 넣지 않고 원장에게 한 통 · 누르면 들어간다 · 그 전에 들어온 돈과 신청해 둔 분은 그대로", async () => {
  const { DEPOSIT_PRODUCTS } = await import("../config/payments.js");
  const NOTE = /1월 2일부터 새로 팔지 않는 레슨 금액이라 저절로 넣지 않았어요/;
  const run = async (amount, x = {}, tables = {}) => {
    const h = e2e7({ autoKnown: true, products: DEPOSIT_PRODUCTS, tables: { students: [{ id: 99, name: "홍길동", status: "active", trainer_id: 5 }], ...tables } });
    const row = { id: 1, direction: "in", amount, counterparty: "홍길동", occurred_at: null, posted_at: null, received_at: "2027-01-05T10:00:00+09:00", notified_at: null, match_kind: null, ...x };
    h.db.bank_alerts.push(row); await h.match.onSaved({ ...row });
    return h;
  };
  for (const [amount, games] of [[55000, 10], [105000, 20], [480000, 100], [135000, 30], [432000, 100]]) {
    for (const x of [{ occurred_at: "2027-01-02T00:00:00+09:00" }, { occurred_at: "2027-01-20T09:00:00+09:00" }, {}, { posted_at: "2027-01-02T00:00:00+09:00" }]) {
      const h = await run(amount, x), what = amount + JSON.stringify(x);
      assert.deepEqual([h.db.payment_requests.length, h.db.payments.length, h.dms.length], [0, 0, 1], what);
      assert.match(h.dms[0].text, NOTE, what);
      await h.click(h.dms[0].components[0].components[0].custom_id);                 // 원장이 보고 누르면 들어간다
      assert.deepEqual([h.db.payments.length, h.db.payments[0].games], [1, games], what);
    }
    // 1월 1일까지 들어왔다 — 은행 시각을 못 읽었어도 알림이 그 전에 왔으면 돈도 그 전이다
    for (const x of [{ occurred_at: "2027-01-01T23:59:00+09:00" }, { posted_at: "2027-01-01T23:59:00+09:00" }, { received_at: "2027-01-01T23:59:00+09:00" }])
      { const h = await run(amount, x); assert.deepEqual([h.db.payments.map((p) => p.games), h.dms.length], [[games], 1], amount + JSON.stringify(x) + h.last().text); }
  }
  // 그 전에 신청하고 입금만 남은 분 — 신청과 짝이 되고 한 줄이 붙지 않는다
  const req = { id: 41, status: "pending", student_id: 99, student_name: "홍길동", kind: "판수", games: 20, amount: 105000, paid_on: "2027-01-01", pay_channel: "transfer", hold_note: null, created_at: "2027-01-01T14:00:00Z" };
  const h = await run(105000, { occurred_at: "2027-01-02T09:00:00+09:00", received_at: "2027-01-02T09:00:00+09:00" }, { payment_requests: [req] });
  assert.match(h.dms[0].text, /결제 신청 #41/); assert.doesNotMatch(h.dms[0].text, NOTE);
  assert.deepEqual([h.db.bank_alerts[0].match_kind, h.db.bank_alerts[0].match_ref, h.db.payment_requests.length], ["payment_request", 41, 1]);   // 신청 카드에서 승인하면 신청에 적힌 회차가 들어간다
});
