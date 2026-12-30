"use strict";
// 관리 화면 「카드 결제 넣기」 시간권 고르기 · 「환불 미리 보기」 · 「직강 출석과 경고」 — staff-panel.html 의 진짜 코드를 떼어 가짜 화면에서 돌린다. 이름과 번호는 모두 지어낸 것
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
  const els = {}, calls = [], toasts = [], asks = [];
  const el = (id) => (els[id] ||= { _v: "", get value() { return this._v; }, set value(x) { this._v = String(x); }, innerHTML: "", textContent: "", checked: false, disabled: false, focus() {}, insertAdjacentHTML(_w, h) { this.innerHTML += h; } });      // 진짜 입력 칸처럼 글자로 바꿔 담는다
  const fn = new Function("window", "document", "api", "toast", "won", "esc", "confirm",
    `${block}\nreturn { renderCardPay, cpWon, sendCardPay, loadRefund, refundRow, loadStrikes, voidStrike, attendRow, openCancel, closeCancel, cancelWord, cancelAttend, answerRefund, loadPassTools, showRefund };`)(
    { HOUR_PASS: hourPass }, { getElementById: el }, async (p, m, b) => { calls.push([p, m, b]); return reply(p, m, b); }, (t, bad) => toasts.push([t, !!bad]), won, esc, (t) => { asks.push(t); return reply.yes !== false; });
  fn.renderCardPay();
  return { ...fn, el, calls, toasts, asks, page: el("cardwrap").innerHTML, set: (o) => { for (const [k, v] of Object.entries(o)) el(k).value = v; } };
}
const ON = { ...HP, SALE_OPEN: true }, OFF = { ...HP, SALE_OPEN: false };
const options = (page) => [...page.slice(0, page.indexOf("</select>")).matchAll(/<option value="([^"]+)">([^<]+)/g)].map((m) => m.slice(1));
const text = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("판매 스위치가 꺼져 있거나 hour-pass.js 를 못 읽으면 전 화면 그대로다", async () => {
  for (const hp of [OFF, undefined]) {
    const p = panel(hp);
    assert.deepEqual(options(p.page), [["10", "이무리 개인레슨 10회 (2시간)"], ["20", "이무리 개인레슨 20회 (4시간)"], ["30", "이무리 개인레슨 30회 (6시간)"]]);
    assert.doesNotMatch(p.page, /직강|optgroup|환불|경고|출석|rf_|sk_|at_/);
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

test("판매를 꺼도 새로 산 시간권이 있으면 환불과 출석 칸은 남는다", async () => {
  for (const hp of [OFF, undefined]) for (const [reply, shown] of [[async () => ({ any: true }), true], [async () => ({ any: false }), false], [async () => { throw new Error("unavailable"); }, true], [async () => { throw new TypeError("Failed to fetch"); }, true], [async () => { throw new Error("HTTP 404"); }, false]]) {
    const p = panel(hp, reply);
    await p.loadPassTools(); await p.loadPassTools();
    const now = p.el("cardwrap").innerHTML;
    assert.ok(now.startsWith(p.page), "위 칸은 그대로다"); assert.doesNotMatch(now, /optgroup/, "시간권은 고를 수 없다");
    assert.deepEqual([now === p.page, now.split('id="rf_sid"').length - 1, now.split('id="sk_sid"').length - 1], shown ? [false, 1, 1] : [true, 0, 0]);
    assert.deepEqual(p.calls[0], ["/api/owner/course-passes/any", undefined, undefined]);
  }
  const on = panel(ON); await on.loadPassTools(); assert.equal(on.calls.length, 0, "켜져 있으면 물을 것도 없다");
  const t = text(panel(undefined).refundRow(pass("2027-01-17", 6))); assert.match(t, /돌려줄 돈 188,500원 .*환불했어 계속 쓰셔/); assert.doesNotMatch(t, /undefined/);
});

const TERM = { newRule: true, paidWon: 290000, hours: 24, paidOn: "2027-01-09", endsOn: "2027-07-09" };
const pass = (on, usedHours, term = TERM) => {            // 서버 pass-refund.cjs 가 보내는 모양
  const r = refundPreview({ term, usedMinutes: usedHours * 60, on });
  return { courseId: 1, status: "active", rule: r.rule, paidOn: r.paidOn, endsOn: r.endsOn, days: r.days, paidWon: r.paidWon, hours: r.hours, usedHours: r.usedHours, leftHours: r.leftHours,
    within7Days: !!r.withinDays, ended: r.ended, usedWon: r.usedWon, feeWon: r.feeWon, refundWon: r.refundWon, byUsWon: refundPreview({ term, usedMinutes: usedHours * 60, on, byUs: true }).refundWon, refunds: [], refundState: null, refundedOn: null, keptOn: null };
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

const strike = (o) => ({ bookingId: 1, courseId: 9, kind: "warning", minutes: 0, warningNo: 1, slotStart: "2027-01-20T10:00:00Z", personal: false, createdAt: "2027-01-20T08:00:00Z", voidedAt: null, voidReason: null, canVoid: true, thirdBookingId: null, ...o });

test("경고 되돌리기 — 서버가 준 대로 보이고, 까닭을 적고 누르면 한 번 보낸 뒤 다시 불러온다", async () => {
  let list = [strike({ bookingId: 13, warningNo: 3, minutes: 60 }), strike({ bookingId: 12, warningNo: 2, canVoid: false, thirdBookingId: 13 }), strike({ bookingId: 11, kind: "no_show", warningNo: null, minutes: 180, personal: true }),
    strike({ bookingId: 10, kind: "late", warningNo: null, minutes: 60 }), strike({ bookingId: 9, voidedAt: "2027-01-21T00:00:00Z", voidReason: "<b>가짜 까닭", canVoid: false })];
  const p = panel(ON, async (path, m) => (m === "POST" ? { ok: true, bookingId: 13, minutesBack: 60, unitsLeft: 5 } : /attendance/.test(path) ? { studentId: 12, items: [] } : { studentId: 12, warnings: { count: 0, max: 3 }, strikes: list }));
  assert.match(p.page, /직강 출석과 경고/);
  p.set({ sk_sid: "12" });
  await p.loadStrikes({});
  const shown = p.el("sk_out").innerHTML, t = text(shown);
  for (const x of ["지금 경고 0번", "경고 3번째 · 1시간 빠짐 직강 · 1월 20일 오후 7:00", "안 옴 · 3시간 빠짐 개인레슨", "늦은 취소 · 1시간 빠짐", "세 번째를 먼저 되돌리면", "까닭: &lt;b&gt;가짜 까닭"]) assert.ok(t.includes(x), x + " :: " + t);
  assert.deepEqual([...shown.matchAll(/voidStrike\((\d+)/g)].map((m) => m[1]), ["13", "11", "10"], "되돌릴 수 있는 것에만 단추가 있다");
  p.set({ sk_r13: " " });
  await p.voidStrike(13, {});
  assert.deepEqual([p.calls.length, p.toasts.at(-1)], [2, ["까닭을 두 글자 이상 적어 주세요", true]]);
  p.set({ sk_r13: " 우리 사정 ", sk_sid: "99" });               // 칸에 다른 번호를 적다 말아도 보던 분을 다시 부른다
  list = [];
  await p.voidStrike(13, {});
  assert.deepEqual(p.calls.slice(2), [["/api/owner/course-strikes/13/void", "POST", { reason: "우리 사정" }], ["/api/owner/course-attendance?studentId=12", undefined, undefined], ["/api/owner/course-strikes?studentId=12", undefined, undefined]]);
  assert.deepEqual(p.toasts.at(-1), ["명부 번호 12 · 되돌렸어요. 1시간이 돌아왔어요", false]);
  assert.match(text(p.el("sk_out").innerHTML), /경고나 빠진 시간이 없어요/);
});

test("경고 되돌리기 — 못 하면 까닭을 알려 주고, 앞에 본 분의 기록은 남기지 않는다", async () => {
  let err = "void_third_first";
  const p = panel(ON, async (path, m) => { if (m === "POST" || err === "unavailable") throw new Error(err); return { studentId: 12, items: [], warnings: { count: 1, max: 3 }, strikes: [strike({ bookingId: 5 })] }; });
  p.set({ sk_sid: "12", sk_r5: "가짜 까닭" });
  await p.loadStrikes({});
  for (const [code, want] of [["void_third_first", /세 번째 경고를 먼저/], ["already_voided", /이미 되돌린/], ["HTTP 500", /확인하지 못했어요/]]) { err = code; await p.voidStrike(5, {}); assert.match(p.toasts.at(-1)[0], want); }
  err = "unavailable"; const btn = {};
  await p.loadStrikes(btn);
  assert.match(text(p.el("sk_out").innerHTML), /^경고를 못 불러왔어요/); assert.equal(btn.disabled, false);
  p.set({ sk_sid: "-1" }); const n = p.calls.length;
  await p.loadStrikes({});
  assert.deepEqual([p.calls.length, p.el("sk_out").innerHTML], [n, ""]);
});

const seen = (o) => ({ attendanceId: 31, bookingId: null, courseId: 9, courseLevel: "중급반", heldOn: "2027-02-01", startTime: "19:00", personal: false, kind: "attended", units: 1, minutes: 180, cancelled: false, cancelReason: null, canCancel: true, canNoShow: true, ...o });
const none = { studentId: 12, warnings: { count: 0, max: 3 }, strikes: [] };

test("출석 목록 — 되는 줄에만 취소 단추가 있고, 옛 강의는 회차로 보인다", () => {
  const { attendRow } = panel(ON), row = (o) => attendRow(seen(o));
  assert.match(text(row()), /^출석 · 3시간 빠짐 직강 중급반 · 2월 1일 19:00 출석 취소$/);
  assert.match(text(row({ minutes: null, units: 1, personal: true, startTime: null, courseLevel: null })), /^출석 · 1회 빠짐 개인레슨 · 2월 1일 출석 취소$/);
  assert.match(text(row({ minutes: 0, units: 0 })), /^출석 · 안 빠짐/);
  const gone = row({ cancelled: true, cancelReason: "<i>가짜 까닭", canCancel: false }), miss = row({ kind: "no_show", attendanceId: null, bookingId: 77, canCancel: false, canNoShow: false }), bulk = row({ minutes: null, units: 8, canCancel: false });
  assert.match(gone, /까닭: &lt;i&gt;가짜 까닭/); assert.match(text(gone), /^취소한 출석 · 3시간 돌아옴/); assert.match(text(miss), /^안 옴 · 3시간 빠짐/); assert.match(text(bulk), /^출석 · 8회 빠짐/);
  assert.match(text(row({ minutes: null, units: 1, cancelled: true, canCancel: false })), /^취소한 출석 · 1회 적혀 있었음/, "옛 회차는 같은 날 다른 칸으로 옮겨 갔을 수 있어 돌아왔다고 하지 않는다");
  for (const h of [gone, miss, bulk]) assert.doesNotMatch(h, /<button/);
});

test("출석 취소 — 돌아올 시간을 먼저 보여 주고, 「안 온 것」은 골라야만 간다", async () => {
  let out = { ok: true, attendanceId: 31, unitsLeft: 5, minutesLeft: 900, minutesTotal: 1440, deductMinutes: 0 };
  const p = panel(ON, async (path, m) => (m === "POST" ? out : /attendance/.test(path) ? { studentId: 12, items: [seen(), seen({ attendanceId: 32, canNoShow: false, minutes: null })] } : none));
  p.set({ sk_sid: "12" });
  await p.loadStrikes({});
  p.openCancel(31);
  assert.equal(p.calls.length, 2, "여는 것만으로는 아무것도 안 보낸다");
  assert.match(p.el("at_f31").innerHTML, /되돌리는 단추는 없어요\. 잘못 취소했으면 같은 수업에 출석을 다시 적어 주세요/); assert.equal(p.el("at_h31").textContent, "");
  assert.match(p.el("at_f31").innerHTML, /type="checkbox" onchange/); assert.doesNotMatch(p.el("at_f31").innerHTML, /checked/);
  assert.deepEqual([p.el("at_w31").textContent, p.el("at_g31").textContent], ["명부 번호 12 · 우리 사정으로 취소하면 3시간이 돌아와요", "우리 사정으로 취소"]);
  await p.cancelAttend(31, {});
  assert.deepEqual([p.calls.length, p.toasts.at(-1)], [2, ["까닭을 두 글자 이상 적어 주세요", true]]);
  p.set({ at_r31: " 잘못 적음 " });
  await p.cancelAttend(31, {});
  assert.deepEqual(p.calls[2], ["/api/owner/course-attendance/31/cancel", "POST", { reason: "잘못 적음", noShow: false }]);
  assert.deepEqual([p.calls.length, p.toasts.at(-1)], [5, ["명부 번호 12 · 출석을 취소했어요. 남은 시간은 15시간이에요", false]], "보낸 뒤 두 목록을 다시 읽는다");
  p.el("at_n31").checked = true; p.cancelWord(31);
  assert.match(p.el("at_w31").textContent, /^명부 번호 12 · 3시간이 돌아와요\. 예약이 있던 수업이면 안 온 규칙대로 다시 빠져요$/); assert.match(p.el("at_h31").textContent, /^예약 없이 적은 출석이면 빠지는 시간이 없고/); assert.equal(p.el("at_g31").textContent, "안 온 것으로 바꾸기");
  out = { ...out, deductMinutes: 180, minutesLeft: 720 };
  await p.cancelAttend(31, {});
  assert.deepEqual([p.calls[5][2].noShow, p.toasts.at(-1)[0]], [true, "명부 번호 12 · 안 온 것으로 바꿨어요. 3시간이 빠졌어요. 남은 시간은 12시간이에요"]);
  p.el("at_n32").checked = true;                                   // 고를 수 없는 줄은 남아 있던 값이 있어도 안 보낸다
  p.openCancel(32); p.set({ at_r32: "잘못 적음" });
  assert.equal(p.el("at_w32").textContent, "명부 번호 12 · 우리 사정으로 취소하면 이 줄의 1회를 되돌려요"); assert.match(p.el("at_h32").textContent, /^같은 날 다른 시간도 들었으면 남은 회차가 그대로일 수 있어요/); assert.doesNotMatch(p.el("at_f32").innerHTML, /checkbox/);
  out = { ok: true, attendanceId: 32, unitsLeft: 3 };
  await p.cancelAttend(32, {});
  assert.deepEqual([p.calls[8][2], p.toasts.at(-1)[0]], [{ reason: "잘못 적음", noShow: false }, "명부 번호 12 · 출석을 취소했어요. 남은 회차는 3회예요"]);
  p.openCancel(31); p.closeCancel(31);
  assert.equal(p.el("at_f31").innerHTML, ""); assert.match(p.el("at_b31").innerHTML, /openCancel\(31\)/);
});

test("출석 취소 — 못 하면 까닭을 알려 주고, 경고를 못 읽어도 출석은 보인다", async () => {
  let err = "already_cancelled";
  const p = panel(ON, async (path, m) => { if (m === "POST") throw new Error(err); if (/strikes/.test(path)) throw new Error("unavailable"); return { studentId: 12, items: Array.from({ length: 11 }, (_, i) => seen({ attendanceId: 31 + i })) }; });
  p.set({ sk_sid: "12", at_r31: "가짜 까닭" });
  await p.loadStrikes({});
  assert.match(text(p.el("at_out").innerHTML), /명부 번호 12 · 출석 .*전 출석 3개 더 보기/); assert.match(p.el("sk_out").innerHTML, /경고를 못 불러왔어요/);
  for (const [code, want] of [["already_cancelled", /이미 취소한/], ["bulk_row", /한 줄로 옮긴/], ["not_found", /찾지 못했어요/], ["HTTP 500", /확인하지 못했어요/]]) { err = code; await p.cancelAttend(31, {}); assert.match(p.toasts.at(-1)[0], want); }
});

test("일부 환불에 답하기 — 새로 산 시간권에만 있고, 「환불했어」는 돌려드린 금액을 보고 한 번 더 답해야 간다", async () => {
  const shown = panel(ON), unknown = { courseId: 1, rule: "unknown", hours: 8, usedHours: 0, leftHours: 8, paidWon: null };
  assert.match(text(shown.refundRow(pass("2027-01-17", 6))), /「계속 쓰셔」로 되돌릴 수 없는 때가 있어요\. .*나중에 모두 돌려드렸으면 여기서 「환불했어」를 다시 눌러 주세요\. 환불했어 계속 쓰셔$/);
  for (const r of [pass("2027-01-17", 6), unknown]) assert.match(shown.refundRow(r), /answerRefund\(1,'refunded'\)[\s\S]*answerRefund\(1,'kept'\)/);
  assert.doesNotMatch(shown.refundRow({ rule: "old", hours: 8, usedHours: 2, leftHours: 6, fromGames: 8, paidWon: null }), /answerRefund/);

  let state = "refunded", list = [{ day: "2027-01-20", won: 50000, from: "groble" }, { day: "2027-01-22", won: null, from: "groble" }, { day: "2027-01-25", won: 30000, from: "unlinked" }], fail = "";
  const reply = async (path, m) => { if (/preview/.test(path)) return { studentId: 12, on: "2027-01-17", passes: [{ ...pass("2027-01-17", 6), refundState: state }] }; if (fail) throw new Error(fail); return m === "POST" ? { ok: true, courseId: 1, state } : { courseId: 1, studentId: 12, hours: 24, paidWon: 290000, refunds: list }; };
  const p = panel(ON, reply), sent = () => p.calls.filter((c) => c[1] === "POST").map((c) => c[2].answer), last = () => p.toasts.at(-1);
  await p.answerRefund(1, "refunded"); assert.equal(p.calls.length, 0, "불러온 분이 없으면 아무것도 안 한다");
  p.set({ rf_sid: "12", rf_on: "2027-01-17" }); await p.loadRefund({});
  p.set({ rf_sid: "99" });                                        // 칸에 다른 번호를 적다 말아도 보던 분이다
  reply.yes = false; await p.answerRefund(1, "refunded");
  assert.deepEqual(p.calls.slice(1), [["/api/owner/course-passes/1/refunds", undefined, undefined]], "아니라고 하면 안 보낸다"); assert.equal(p.el("rf_y1").disabled, false);
  assert.match(p.asks[0], /^명부 번호 12\n직강 24시간 · 낸 돈 290,000원\n\n돌려드린 금액\n· 1월 20일 50,000원 \(그로블 알림\)\n· 1월 22일 금액 모름 \(그로블 알림\)\n· 1월 25일 30,000원 \(어느 결제인지 안 적힘\)\n\n「환불했어」로 적을까요\?/);
  await p.answerRefund(1, "kept"); assert.match(p.asks[1], /^명부 번호 12\n\n「계속 쓰셔」로 적을까요\?\n.*모두 돌려드린 기록이 있으면 바뀌지 않아요\.$/); assert.deepEqual(sent(), []);
  reply.yes = true; list = []; await p.answerRefund(1, "refunded");
  assert.match(p.asks[2], /돌려드린 기록이 없어요\. 통장과 그로블을 먼저/);
  assert.deepEqual([sent(), last()], [["refunded"], ["명부 번호 12 · 환불했다고 적었어요. 새 예약이 멈춰요", false]]);
  assert.equal(p.calls.at(-1)[0], "/api/owner/refund-preview?studentId=12&on=2027-01-17", "적은 뒤 보던 분의 지금 상태를 다시 읽는다");
  await p.answerRefund(1, "kept"); assert.match(last()[0], /^명부 번호 12 · 모두 돌려드린 기록이 있어서/);
  state = null; await p.answerRefund(1, "kept"); assert.equal(last()[0], "명부 번호 12 · 계속 쓴다고 적었어요. 예약도 그대로 돼요");
  await p.answerRefund(1, "refunded"); assert.equal(sent().at(-1), "refunded", "「계속 쓰셔」 뒤에도 바꿀 수 있다");
  const n = [sent().length, p.asks.length]; fail = "unavailable"; await p.answerRefund(1, "refunded");
  assert.deepEqual([[sent().length, p.asks.length], p.el("rf_y1").disabled], [n, false], "금액을 못 읽으면 묻지도 보내지도 않는다"); assert.match(last()[0], /^명부 번호 12 · .*못 읽었어요/);
  fail = "not_found"; await p.answerRefund(1, "kept"); assert.match(last()[0], /^명부 번호 12 · .*찾지 못했어요/);
});

// 답을 붙잡아 두었다가 원할 때 돌려주는 가짜 서버
const held = (when, answer) => { let go; const gate = new Promise((r) => { go = r; }); return { go, reply: async (path, m, b) => { if (when(path, m)) await gate; return answer(path, m, b); } }; };
const refundReply = (path, m) => (/preview/.test(path) ? { studentId: Number(/studentId=(\d+)/.exec(path)[1]), on: "2027-01-17", passes: [{ ...pass("2027-01-17", 6), courseId: /=12/.test(path) ? 1 : 2 }] } : m === "POST" ? { ok: true, state: "refunded" } : { courseId: 1, studentId: 12, hours: 24, paidWon: 290000, refunds: [] });

test("되풀이 막기 — 「환불했어」 답이 늦는 사이 다른 분을 불렀으면 창을 띄우지 않고 그만둔다", async () => {
  const h = held((path) => /\/refunds$/.test(path), refundReply), p = panel(ON, h.reply);
  p.set({ rf_sid: "12" }); await p.loadRefund({});
  const slow = p.answerRefund(1, "refunded");
  p.set({ rf_sid: "34" }); await p.loadRefund({});
  h.go(); await slow;
  assert.deepEqual([p.asks, p.calls.filter((c) => c[1] === "POST")], [[], []], "묻지도 보내지도 않는다");
  assert.deepEqual(p.toasts, [["명부 번호 12 · 그 사이 다른 분을 불러서 그만뒀어요. 적은 것은 없어요", true]]);
  assert.match(text(p.el("rf_out").innerHTML), /^명부 번호 34 /);
  // 서버가 말한 번호가 보던 분과 달라도 그만둔다
  const q = panel(ON, async (path, m) => (/\/refunds$/.test(path) ? { ...refundReply(path, m), studentId: 77 } : refundReply(path, m)));
  q.set({ rf_sid: "12" }); await q.loadRefund({}); await q.answerRefund(1, "refunded");
  assert.deepEqual([q.asks.length, q.calls.filter((c) => c[1] === "POST").length], [0, 0]); assert.match(q.toasts[0][0], /다른 분의 시간권/);
});

test("보내는 동안 두 단추를 함께 잠그고, 늦게 끝나도 보고 있는 다른 분의 화면은 안 건드린다", async () => {
  const h = held((_p, m) => m === "POST", refundReply), p = panel(ON, h.reply);
  p.set({ rf_sid: "12" }); await p.loadRefund({});
  const slow = p.answerRefund(1, "kept");
  assert.deepEqual([p.el("rf_y1").disabled, p.el("rf_k1").disabled], [true, true]);
  await p.answerRefund(1, "refunded"); assert.equal(p.calls.length, 2, "겹쳐 눌러도 하나만 간다");
  assert.equal(p.refundRow(pass("2027-01-17", 6)).match(/ disabled>/g).length, 2, "그 사이 다시 그려도 잠겨 있다");
  p.set({ rf_sid: "34" }); await p.loadRefund({});
  const n = p.calls.length; h.go(); await slow;
  assert.equal(p.calls.length, n, "다른 분을 보고 있으면 다시 안 읽는다"); assert.match(p.toasts.at(-1)[0], /^명부 번호 12 · /);
  assert.deepEqual([p.el("rf_y1").disabled, p.el("rf_k1").disabled], [false, false]); assert.doesNotMatch(p.refundRow(pass("2027-01-17", 6)), / disabled>/);
});

test("환불 미리 보기 — 앞사람의 답이 늦게 와도 지금 보는 분을 덮지 않는다", async () => {
  const h = held((path) => /=12/.test(path), refundReply), p = panel(ON, h.reply);
  p.set({ rf_sid: "12" }); const slow = p.loadRefund({});
  p.set({ rf_sid: "34" }); await p.loadRefund({});
  h.go(); await slow;
  assert.match(text(p.el("rf_out").innerHTML), /^명부 번호 34 /);
});

test("이미 돌려드린 돈은 「돌려줄 돈」 옆에 따로 보이고, 빼지 않은 금액이라고 적는다", () => {
  const { refundRow } = panel(ON), row = (o) => text(refundRow({ ...pass("2027-01-17", 6), ...o }));
  const g = { day: "2027-01-12", won: 50000, from: "groble" };
  assert.match(row({ refunds: [g] }), /돌려줄 돈 188,500원 이미 돌려드린 돈을 빼지 않은 금액이에요 이미 돌려드린 돈 1월 12일 50,000원 \(그로블 알림\) 결제한 지 .*217,500원이에요\. 이것도 빼지 않은 금액이에요/);
  assert.match(row({ refunds: [g, { ...g, day: "2027-01-13", won: null }] }), /1월 13일 금액 모름 \(그로블 알림\) 그로블은 그때까지의 합으로 알릴 때도 있어요/);
  assert.doesNotMatch(row({}), /이미 돌려드린|빼지 않은/);
  assert.match(row({ rule: "unknown", refundWon: null, refunds: [g] }), /이미 돌려드린 돈 1월 12일 50,000원/);
});

test("카드에 지금 무엇으로 적혀 있는지 보인다", () => {
  const { refundRow } = panel(ON);
  for (const [o, want] of [[{}, "아직 고른 것이 없어요"], [{ refundState: "refunded", refundedOn: "2027-02-03" }, "지금은 「환불했어」로 적혀 있어요 (2월 3일)"], [{ refundState: "refunded", keptOn: "2027-02-04", refunds: [{ day: "2027-02-03", won: 290000, from: "groble" }] }, "돌려드린 기록이 있어서 지금은 환불한 것으로 봐요"], [{ refundState: "refunded" }, "결제가 모두 무효로 적혀 있어서 지금은 환불한 것으로 봐요"],
    [{ keptOn: "2027-02-04" }, "지금은 「계속 쓰셔」로 적혀 있어요 (2월 4일)"], [{ refundState: "unclear" }, "환불 기록이 있는데 아직 안 골랐어요"], [{ refundState: "unclear", keptOn: "2027-02-04" }, "「계속 쓰셔」로 적은 뒤(2월 4일) 환불이 또 적혔어요. 다시 골라 주세요"]])
    assert.ok(text(refundRow({ ...pass("2027-01-17", 6), ...o })).includes(want), want);
});

test("되풀이 막기 — 경고 되돌리기는 누구의 무엇인지 묻고, 앞사람 일이 늦게 끝나도 지금 적던 까닭을 지우지 않는다", async () => {
  const answer = (path, m) => (m === "POST" ? { ok: true, minutesBack: 60, unitsLeft: 5, minutesLeft: 900, deductMinutes: 0 } : /attendance/.test(path) ? { studentId: 12, items: [seen()] } : { ...none, strikes: [strike({ bookingId: 13, warningNo: 3, minutes: 60 })] });
  for (const run of [(p) => p.voidStrike(13, {}), (p) => p.cancelAttend(31, {})]) {
    const h = held((_p, m) => m === "POST", answer), p = panel(ON, h.reply);
    p.set({ sk_sid: "12", sk_r13: "가짜 까닭", at_r31: "가짜 까닭" }); await p.loadStrikes({});
    const slow = run(p);
    p.set({ sk_sid: "34" }); await p.loadStrikes({});
    const n = p.calls.length; h.go(); await slow;
    assert.equal(p.calls.length, n, "34번 화면을 다시 그리지 않는다"); assert.match(p.toasts.at(-1)[0], /^명부 번호 12 · /);
  }
  const no = async (...a) => answer(...a); no.yes = false;
  const p = panel(ON, no); p.set({ sk_sid: "12", sk_r13: "가짜 까닭" }); await p.loadStrikes({});
  assert.match(text(p.el("sk_out").innerHTML), /^명부 번호 12 · 지금 경고 0번/);
  await p.voidStrike(13, {});
  assert.deepEqual([p.asks[0], p.calls.length, p.el("sk_r13").value], ["명부 번호 12\n경고 3번째 · 1시간 빠짐 · 직강 1월 20일 오후 7:00\n\n이 기록을 되돌릴까요?\n되돌린 기록은 다시 살릴 수 없어요.\n이 경고로 지워진 앞의 경고 두 개는 다시 살아나요.", 2, "가짜 까닭"], "아니라고 하면 안 보내고 까닭은 남는다");
});

test("출석과 경고 화면이 읽는 이름이 서버가 보내는 이름과 같다", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "pass-owner.cjs"), "utf8"), part = (a, b) => block.slice(block.indexOf(a), block.indexOf(b));
  for (const [, , k] of [...part("const atAmount", "function closeCancel").matchAll(/\b(a)\.(\w+)/g), ...part("function strikeRow", "async function loadStrikes").matchAll(/\b(s)\.(\w+)/g)]) assert.match(server, new RegExp(`\\b${k}\\b`), k);
  for (const u of ["/api/owner/course-attendance", "/api/owner/course-strikes", "/refund-answer"]) assert.ok(server.includes(u) && block.includes(u), u);
});
