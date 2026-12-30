"use strict";
// 관리 화면 「카드 결제 넣기」 시간권 고르기 · 「환불 미리 보기」 — staff-panel.html 의 진짜 코드를 떼어 가짜 화면에서 돌린다. 이름과 번호는 모두 지어낸 것
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const HP = require("../hour-pass.js");
const { refundPreview } = require("../course-pass.cjs");

const html = fs.readFileSync(path.join(__dirname, "..", "staff-panel.html"), "utf8").replace(/\r\n/g, "\n");
const block = html.slice(html.indexOf("// ── 카드 결제 넣기(원장)"), html.indexOf("// ── 📊 전적 스냅샷 (Phase T1"));
const won = (n) => Number(n || 0).toLocaleString("ko-KR");
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function panel(hourPass, reply = async () => ({ ok: true, requestId: 1, cardSent: true })) {
  const els = {}, calls = [], toasts = [];
  const el = (id) => (els[id] ||= { _v: "", get value() { return this._v; }, set value(x) { this._v = String(x); }, innerHTML: "", disabled: false });      // 진짜 입력 칸처럼 글자로 바꿔 담는다
  const fn = new Function("window", "document", "api", "toast", "won", "esc",
    `${block}\nreturn { renderCardPay, cpWon, sendCardPay, loadRefund, refundRow };`)(
    { HOUR_PASS: hourPass }, { getElementById: el }, async (p, m, b) => { calls.push([p, m, b]); return reply(p, m, b); }, (t, bad) => toasts.push([t, !!bad]), won, esc);
  fn.renderCardPay();
  return { ...fn, el, calls, toasts, page: el("cardwrap").innerHTML, set: (o) => { for (const [k, v] of Object.entries(o)) el(k).value = v; } };
}
const ON = { ...HP, SALE_OPEN: true }, OFF = { ...HP, SALE_OPEN: false };
const options = (page) => [...page.slice(0, page.indexOf("</select>")).matchAll(/<option value="([^"]+)">([^<]+)/g)].map((m) => m.slice(1));
const text = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("판매 스위치가 꺼져 있거나 hour-pass.js 를 못 읽으면 전 화면 그대로다", async () => {
  for (const hp of [OFF, undefined]) {
    const p = panel(hp);
    assert.deepEqual(options(p.page), [["10", "이무리 개인레슨 10회 (2시간)"], ["20", "이무리 개인레슨 20회 (4시간)"], ["30", "이무리 개인레슨 30회 (6시간)"]]);
    assert.doesNotMatch(p.page, /직강|optgroup|환불|rf_/);
    assert.match(p.page, /value="55000" aria-label="낸 돈\(원\)"/);
    p.set({ cp_sid: "12", cp_g: "20", cp_q: "2", cp_ord: "FAKE-0001", cp_day: "2027-01-01" });
    p.cpWon();
    assert.equal(p.el("cp_won").value, "210000");
    await p.sendCardPay({});
    assert.deepEqual(p.calls, [["/api/owner/card-payments", "POST", { studentId: 12, games: 20, quantity: 2, amount: 210000, orderNo: "FAKE-0001", paidOn: "2027-01-01" }]]);
  }
  const bad = panel(OFF, async () => { throw new Error("invalid_date"); });
  bad.set({ cp_sid: "12", cp_g: "10", cp_q: "1", cp_won: "55000", cp_ord: "FAKE-0001", cp_day: "2027-01-10" });
  await bad.sendCardPay({});
  assert.deepEqual(bad.toasts, [["결제한 날을 확인해 주세요", true]]);
});

test("켜지면 8 · 24 · 48시간을 고를 수 있고 games 없이 hours 로 보낸다", async () => {
  const { parseCardPayment } = require("../owner-card-payment.cjs");
  const p = panel(ON);
  assert.deepEqual(options(p.page).map((o) => o[0]), ["h8", "h24", "h48", "10", "20", "30"]);
  assert.match(p.page, /value="99000" aria-label="낸 돈\(원\)"/, "처음 골라진 8시간 값");
  for (const [pick, hours, price] of [["h8", 8, 99000], ["h24", 24, 290000], ["h48", 48, 550000]]) {
    p.set({ cp_sid: "12", cp_g: pick, cp_q: "1", cp_ord: "FAKE-0002", cp_day: "2027-01-09" });
    p.cpWon();
    await p.sendCardPay({});
    const body = p.calls.at(-1)[2];
    assert.deepEqual(body, { studentId: 12, hours, quantity: 1, amount: price, orderNo: "FAKE-0002", paidOn: "2027-01-09" });
    assert.equal(parseCardPayment(body, "2027-01-12").hours, hours, "서버가 받는 모양이다");
  }
  p.set({ cp_sid: "12", cp_g: "10", cp_ord: "FAKE-0003", cp_day: "2027-01-01" }); p.cpWon();
  await p.sendCardPay({});
  assert.deepEqual([p.calls.at(-1)[2].games, "hours" in p.calls.at(-1)[2], p.calls.at(-1)[2].amount], [10, false, 55000]);
});

test("날이 안 맞으면 어느 상품이 언제 것인지 알려 준다", async () => {
  const p = panel(ON, async () => { throw new Error("invalid_date"); });
  p.set({ cp_sid: "12", cp_g: "h8", cp_q: "1", cp_won: "99000", cp_ord: "FAKE-0004", cp_day: "2027-01-01" });
  const btn = {};
  await p.sendCardPay(btn);
  assert.match(p.toasts[0][0], /시간권은 1월 9일부터, 개인레슨은 1월 1일까지/);
  assert.deepEqual([btn.disabled, p.el("cp_ord").value], [false, "FAKE-0004"], "적던 것이 남는다");
});

const TERM = { newRule: true, paidWon: 290000, hours: 24, paidOn: "2027-01-09", endsOn: "2027-07-09" };
const pass = (on, usedHours, term = TERM) => {            // 서버 pass-refund.cjs 가 보내는 모양
  const r = refundPreview({ term, usedMinutes: usedHours * 60, on });
  return { courseId: 1, status: "active", rule: r.rule, paidOn: r.paidOn, endsOn: r.endsOn, days: r.days, paidWon: r.paidWon, hours: r.hours, usedHours: r.usedHours, leftHours: r.leftHours,
    within7Days: !!r.withinDays, ended: r.ended, usedWon: r.usedWon, feeWon: r.feeWon, refundWon: r.refundWon, byUsWon: refundPreview({ term, usedMinutes: usedHours * 60, on, byUs: true }).refundWon };
};

test("7일 안 · 그 뒤 · 기간이 끝난 뒤", () => {
  const row = (...a) => text(panel(ON).refundRow(pass(...a)));
  const day7 = row("2027-01-16", 0), day8 = row("2027-01-17", 6), over = row("2027-07-10", 6);
  assert.match(day7, /쓴 시간 0시간 .*남은 시간 24시간 빼는 돈 0원 돌려줄 돈 290,000원 .*7일 안이라/);
  assert.match(day8, /쓴 시간 6시간 72,500원어치 남은 시간 18시간 빼는 돈 29,000원 돌려줄 돈 188,500원 결제한 지 8일 됐어요\. 7일이 지나서 결제 금액의 10%를 빼요 우리 쪽 사정으로 그만두면 217,500원/);
  assert.match(over, /돌려줄 돈 0원 .*이용 기간이 끝나서/);
  assert.doesNotMatch(over, /원어치/, "값이 없는 것을 0원으로 적지 않는다");
  assert.match(row("2027-01-10", 21.4), /쓴 시간 21\.4시간 .*남은 시간 2\.6시간/, "2.6000000000000014 로 보이지 않는다");
});

test("화면은 셈하지 않고 서버 숫자를 그대로 쓴다", () => {
  const t = text(panel(ON).refundRow({ ...pass("2027-01-17", 6), usedWon: 11, feeWon: 22, refundWon: 33, byUsWon: 44 }));
  assert.match(t, / 11원어치 .*빼는 돈 22원 돌려줄 돈 33원 .*그만두면 44원/);
});

test("전 규칙이거나 셈하지 못한 것은 돌려줄 돈을 적지 않는다", () => {
  const { refundRow } = panel(ON);
  const old = text(refundRow({ rule: "old", hours: 8, usedHours: 2, leftHours: 6, fromGames: 8, paidWon: null }));
  assert.match(old, /바꾸기 전 8회 · 낸 돈 모름 쓴 시간 2시간 남은 시간 6시간 .*전 환불 규칙/);
  const unknown = text(refundRow({ rule: "unknown", hours: 8, usedHours: 0, leftHours: 8, fromGames: null, paidWon: null }));
  assert.match(unknown, /금액을 셈하지 못했어요/);
  for (const t of [old, unknown]) assert.doesNotMatch(t, /돌려줄 돈|빼는 돈|0원/);
});

test("환불 미리 보기는 읽기만 하고, 앞사람 금액을 남기지 않는다", async () => {
  let reply = async () => ({ studentId: 12, on: "2027-01-17", passes: [pass("2027-01-17", 6)] });
  const p = panel(ON, (...a) => reply(...a)), out = p.el("rf_out"), btn = {};
  p.set({ rf_sid: "12", rf_on: "2027-01-17" });
  await p.loadRefund(btn);
  assert.deepEqual(p.calls, [["/api/owner/refund-preview?studentId=12&on=2027-01-17", undefined, undefined]]);
  assert.match(out.innerHTML, /188,500원/);
  reply = async () => { throw new Error("unavailable"); };
  p.set({ rf_sid: "13", rf_on: "" });
  await p.loadRefund(btn);
  assert.equal(p.calls.at(-1)[0], "/api/owner/refund-preview?studentId=13", "날짜를 비우면 보내지 않는다");
  assert.equal(text(out.innerHTML), "환불 금액을 못 불러왔어요. 잠시 뒤 다시 눌러 주세요");
  reply = async () => ({ studentId: 14, on: "2027-01-17", passes: [] });
  p.set({ rf_sid: "14" });
  await p.loadRefund(btn);
  assert.match(out.innerHTML, /이분에게는 시간권이 없어요/);
  p.set({ rf_sid: "" });
  await p.loadRefund(btn);
  assert.deepEqual([p.calls.length, out.innerHTML, btn.disabled], [3, "", false]);
});

test("서버가 보내는 이름과 맞고, 쓰지 않기로 한 말이 없다", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "pass-refund.cjs"), "utf8");
  for (const [, k] of block.slice(block.indexOf("function refundRow")).matchAll(/\bp\.(\w+)/g)) assert.match(server, new RegExp(`\\b${k}\\b`), k);
  assert.doesNotMatch(block, /카드 수수료|수수료/);
  assert.match(html, /<script src="hour-pass\.js"><\/script>\n<script>/);
});
