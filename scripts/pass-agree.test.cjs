"use strict";
// 시간권 결제 전 화면 — 손님이 본 글과 서버가 남기는 글이 같은 파일에서 나오고, 글이 바뀌면 판도 바뀌는지 지킨다
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const H = require("../hour-pass.js"), A = require("../pass-agree.js"), PAGE = read("pass-agree.html");
const flat = (s) => s.replace(/<[^>]*>/g, " ").replace(/&middot;/g, "·").replace(/\s+/g, " ");
const ALL = [8, 24, 48].flatMap((h) => [A.build(h, false), A.build(h, true)]);

test("글의 지문 — 글이 바뀌면 VERSION 을 올리고 여기 지문도 같이 바꾼다", () => {
  const got = crypto.createHash("sha256").update(ALL.map((d) => d.text).join("\n\n")).digest("hex").slice(0, 16);
  assert.deepEqual([A.VERSION, got], ["2027-01-09-2", "ebd036d6ad4d1ee5"], "글이 바뀌었다. pass-agree.js 의 VERSION 을 올리고 이 줄을 고친다");
});

test("값은 hour-pass.js 와 같고, 안 파는 시간은 null", () => {
  assert.deepEqual(ALL.map((d) => [d.hours, d.offAir, d.won]), H.PASSES.flatMap((p) => [[p.hours, false, p.won], [p.hours, true, p.offAir]]));
  for (const h of [0, 10, "", null, undefined, "abc"]) assert.equal(A.build(h, false), null, String(h));
  for (const d of ALL) { assert.equal(typeof d.won, "number"); assert.ok(d.text.endsWith("글의 판: " + A.VERSION)); }
});

test("보여 줄 것이 다 있고, 환불과 취소 글은 hour-pass.js 글자 그대로다", () => {
  for (const d of ALL) {
    assert.deepEqual(d.sections.map((s) => s.h), ["판매자", "수업 내용", "값", "쓰는 기간", "예약을 취소할 때", "그만두고 환불받을 때", "만 19세가 안 된 분", "분쟁이 생겼을 때", "약관"]);
    for (const t of [H.PERIOD_TEXT, H.PERSONAL_TEXT, ...H.CANCEL_TEXT, ...H.REFUND_TEXT]) assert.ok(d.text.includes(t), t);
    for (const s of d.sections) for (const l of s.lines) assert.ok(d.text.includes("- " + l), l);
    assert.match(d.text, /그만둘 때는 이렇게 적어 보내면 돼요[^\n]*디스코드 아이디/, "그만둘 때 보낼 글");
    assert.match(d.text, /보호자가 동의하지 않은 계약은 본인이나 보호자가 취소할 수 있어요/);
    assert.doesNotMatch(d.text, /수수료/);
  }
  assert.match(A.build(8, false).text, /방송과 유튜브에 나갈 수 있어요/);
  assert.match(A.build(8, true).text, /방송하거나 유튜브에 올리지 않아요[\s\S]*계좌로 보내요/);
  assert.doesNotMatch(A.build(8, true).text, /카드로 결제하거나/);
});

test("판매자 정보와 분쟁 글은 이용약관에 있는 글자 그대로다", () => {
  const T = flat(read("terms.html"));
  for (const l of A.SELLER) assert.ok(T.includes(l), l);
  const ul = read("terms.html").match(/<ul class="dispute">([\s\S]*?)<\/ul>/)[1];   // 새 약관 제10조
  assert.deepEqual([...ul.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].trim()), A.DISPUTE);
});

// ── 화면 ── 필요한 만큼만 흉내 낸 문서에서 화면 스크립트를 그대로 돌린다
const SCRIPT = PAGE.slice(PAGE.lastIndexOf("<script>") + 8, PAGE.lastIndexOf("</script>"));
function node(tag) {
  return { tag, kids: [], a: {}, hidden: false, textContent: "", value: "", checked: false, disabled: false, on: {},
    appendChild(k) { this.kids.push(k); }, setAttribute(k, v) { this.a[k] = v; }, getAttribute(k) { return this.a[k] ?? null; },
    addEventListener(t, f) { this.on[t] = f; }, focus() { this.focused = true; } };
}
function open({ search = "", sale = true, reply } = {}) {
  const ids = {}, sent = [];
  for (const m of PAGE.matchAll(/<[^>]* id="([^"]+)"[^>]*>/g)) { ids[m[1]] = node("x"); ids[m[1]].hidden = / hidden/.test(m[0]); }
  const radios = { off: ["0", "1"], adult: ["1", "0"] }, r = [];
  for (const [name, vs] of Object.entries(radios)) for (const v of vs) r.push(Object.assign(node("input"), { name, value: v, checked: name === "off" && v === "0" }));
  // 라디오는 하나를 고르면 같은 이름의 나머지가 풀린다
  const one = (x) => { let c = x.checked; Object.defineProperty(x, "checked", { get: () => c, set(v) { if (v) for (const y of every()) if (y !== x && y.name === x.name) y.checked = false; c = v; } }); return x; };
  const every = () => [...r, ...ids.hours.kids.map((l) => l.kids[0])];
  r.forEach(one);
  const document = {
    getElementById: (i) => ids[i], createElement: node, createTextNode: (t) => ({ textContent: t }), addEventListener() {}, body: node("body"),
    querySelectorAll: () => every(),
    querySelector(s) { const n = /name="(\w+)"/.exec(s)[1], v = /value="(\w+)"/.exec(s); return every().find((x) => x.name === n && (v ? x.value === v[1] : !s.includes(":checked") || x.checked)) || null; },
  };
  const box = { document, location: { search }, URLSearchParams, setTimeout: () => 0, clearTimeout() {}, AbortController, navigator: {}, console,
    HOUR_PASS: { ...H, SALE_OPEN: sale }, PASS_AGREE: A, scrollTo() {},
    fetch: async (url, o) => { sent.push([url, JSON.parse(o.body)]); if (reply instanceof Error) throw reply; return { status: reply.s, json: async () => reply.j }; } };
  box.window = box;
  vm.runInNewContext(SCRIPT, box);
  const pick = (name, v) => { for (const x of every()) if (x.name === name) x.checked = x.value === String(v) || x.value === v; ids.f.on.change({ target: { name } }); };
  const fillIn = () => { ids.name.value = " 가짜 수강생 "; ids.discord.value = "fake_student"; pick("adult", "1"); ids.ok.checked = true; };
  const submit = async () => { ids.f.on.submit({ preventDefault() {} }); await new Promise((d) => setImmediate(() => setImmediate(d))); };
  return { ids, sent, pick, fillIn, submit };
}
const OK = { s: 200, j: { ok: true, id: "00000000-0000-4000-8000-000000000000", agreedAt: "2027-01-09T03:00:00.000Z" } };

test("판매가 꺼져 있으면 「1월 9일부터 신청할 수 있어요」만 보인다", () => {
  const p = open({ sale: false });
  assert.deepEqual([p.ids.wait.hidden, p.ids.lead.hidden, p.ids.open.hidden], [false, true, true]);
  assert.ok(PAGE.includes(`<p id="wait">${H.SALE_WAIT}</p>`));
  assert.equal(H.SALE_OPEN, false, "처음 값은 꺼짐이다");
});

test("동의하면 일곱 값만 보내고, 그다음에야 결제 방법이 나온다", async () => {
  const p = open({ search: "?h=48", reply: OK });
  assert.deepEqual([p.ids.wait.hidden, p.ids.open.hidden, p.ids.done.hidden, p.ids.sumWon.textContent], [true, false, true, "550,000원"]);
  p.fillIn(); await p.submit();
  assert.deepEqual(p.sent, [["https://mri-academy-production.up.railway.app/api/hour-pass/agree", { name: "가짜 수강생", discord: "fake_student", hours: 48, offAir: false, won: 550000, version: A.VERSION, adult: true }]]);
  assert.deepEqual([p.ids.f.hidden, p.ids.done.hidden, p.ids.card.hidden, p.ids.card.href, p.ids.disc.hidden], [true, false, false, "https://groble.im/products/fKprge", true]);
  assert.match(p.ids.doneHow.textContent, /답장을 받은 다음에 결제해 주세요/);
});

test("방송에 안 나가는 값은 카드 상품이 없어 계좌만 안내한다", async () => {
  const p = open({ search: "?h=8&off=1", reply: OK });
  p.fillIn(); await p.submit();
  assert.deepEqual([p.sent[0][1].offAir, p.sent[0][1].won], [true, 150000]);
  assert.deepEqual([p.ids.card.hidden, p.ids.card.href, p.ids.disc.hidden], [true, undefined, false]);
  assert.match(p.ids.doneHow.textContent, /계좌로만 받아요/);
});

test("빈칸이 있거나 체크하지 않으면 보내지 않고, 고른 것을 바꾸면 체크가 풀린다", async () => {
  const p = open({ reply: OK });
  await p.submit(); p.ids.name.value = "가짜 수강생"; await p.submit(); p.ids.discord.value = "fake"; await p.submit(); p.pick("adult", "1"); await p.submit();
  assert.match(p.ids.msg.textContent, /동의에 체크/);
  p.ids.ok.checked = true; p.pick("hours", 8);
  assert.equal(p.ids.ok.checked, false);
  await p.submit();
  assert.equal(p.sent.length, 0);
});

test("서버가 받지 않으면 결제로 넘기지 않는다", async () => {
  const cases = [[{ s: 409, j: { error: "guardian_required" } }, /보호자 동의서를 아직 못 찾았어요/], [{ s: 409, j: { error: "version_mismatch" } }, /새로 읽고 다시 동의/], [{ s: 409, j: { error: "not_on_sale" } }, /결제하지 말고/],
    [{ s: 400, j: { error: "invalid", field: "discord" } }, /다시 확인/], [{ s: 429, j: {} }, /1분 뒤/], [{ s: 503, j: {} }, /남기지 못했어요/], [{ s: 200, j: {} }, /남기지 못했어요/], [{ s: 200, j: { ok: true } }, /남기지 못했어요/], [new Error("끊김"), /연결이 끊겨서/]];
  for (const [reply, want] of cases) {
    const p = open({ reply }); p.fillIn(); await p.submit();
    assert.match(p.ids.msg.textContent, want);
    assert.deepEqual([p.ids.done.hidden, p.ids.card.hidden, p.ids.f.hidden, p.ids.send.disabled, p.ids.name.value.trim()], [true, true, false, false, "가짜 수강생"]);
  }
});

test("만 19세가 안 됐다고 고르면 보호자 동의서로 안내하고 adult 를 false 로 보낸다", async () => {
  const p = open({ reply: OK }); p.fillIn(); p.pick("adult", "0");
  assert.equal(p.ids.minor.hidden, false);
  assert.match(PAGE, /id="minor"[\s\S]{0,400}href="consent\.html"/);
  await p.submit();
  assert.equal(p.sent[0][1].adult, false);
});

test("검색에 내지 않고, 이름을 받는 화면이라 방문 기록 스크립트를 싣지 않는다", () => {
  assert.match(PAGE, /<meta name="robots" content="noindex,nofollow">/);
  assert.doesNotMatch(PAGE, /googletagmanager|ga\.js/);
  assert.doesNotMatch(read("sitemap.xml"), /pass-agree/);
  assert.doesNotMatch(PAGE, /groble\.im\/products\/\w/, "상품 번호는 hour-pass.js 한 곳에만 있다");
  for (const f of ["pass-agree.html", "pass-agree.js"]) assert.ok(read("site-files.txt").split("\n").includes(f), f);
});
