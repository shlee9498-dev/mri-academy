"use strict";
// 1월 2일 개편본 — 화면의 값 하나하나가 서버 · 가격 정본 · 스위치와 맞는가. 가격 옆 한 줄은 price-unit, 심사 필수 문구는 toss-pg-review 가 본다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { INTAKE, BLOCKED } = require("../lesson-intake.cjs");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const INDEX = read("index.html"), APPLY = read("apply.html");
const PAGES = read("site-files.txt").split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".html"));
const MAIN = INDEX.match(/^<main id="top"[^>]*>/m)[0];
const attr = (n) => MAIN.match(new RegExp(`data-${n}="([^"]*)"`))?.[1];
const won = (n) => n.toLocaleString("en-US") + "원";

test("개인레슨 · 그룹 레슨을 받는지 — 첫 화면과 서버의 값이 같다", () => {
  assert.deepEqual({ personal: attr("personal"), group: attr("group") }, { ...INTAKE });
  assert.ok(["three", "ask", "off"].includes(attr("first")));
});

// 화면 코드를 그대로 꺼내 단추를 눌러 본다
function askBox(personal) {
  const i = INDEX.indexOf("  var KIND = {"), start = INDEX.lastIndexOf("(function(){", i), end = INDEX.indexOf("\n})();", i) + 6;
  const el = () => { const a = {}; return { a, on: {}, setAttribute: (k, v) => { a[k] = v; }, getAttribute: (k) => a[k], addEventListener(t, f) { this.on[t] = f; }, click() { this.on.click?.call(this); } }; };
  const ids = {}, $ = (id) => (ids[id] ||= el());
  $("top").a["data-personal"] = personal;
  const opts = [...INDEX.matchAll(/class="ask-opt" data-ask="(\w+)"/g)].map((m) => { const e = el(); e.a["data-ask"] = m[1]; return e; });
  vm.runInNewContext(INDEX.slice(start, end), { document: { querySelectorAll: () => opts, getElementById: $ }, window: {} });
  return { opts, $ };
}
test("「너 어디서 자꾸 죽어?」 — 다섯 가지 모두 수업 하나 · 까닭 · 갈 곳이 나오고 가격이 정본과 같다", async () => {
  const { PRICES, DEPOSIT_PRODUCTS } = await import("../config/payments.js");
  const p10 = DEPOSIT_PRODUCTS.find((p) => !p.old && p.kind === "레슨" && p.games === 10 && p.amount === 55000) || DEPOSIT_PRODUCTS.find((p) => p.amount === 55000);
  assert.ok(p10, "정본의 10회 가격");
  const expect = { 레벨테스트: won(PRICES.levelTest), 개인레슨: `10회 ${won(55000)}부터`, "스쿼드 강의": "직강 8회 290,000원" };
  assert.ok(INDEX.includes('<b>원장 직강 8회</b>1회 3시간</span><span class="won">290,000원</span>'), "직강 가격 칸");
  const { opts, $ } = askBox("open");
  assert.equal(opts.length, 5);
  for (const o of opts) {
    o.click();
    const name = $("askName").textContent;
    assert.equal($("askWon").textContent, expect[name], o.a["data-ask"]);
    assert.ok($("askWhy").textContent.length > 20 && $("askGo").a.href);
    assert.ok(fs.existsSync(path.join(__dirname, "..", $("askPic").src)), $("askPic").src);
    assert.equal(o.a["aria-pressed"], "true");
    // 자기장 · 차는 그 장면의 그림이 나온다(첫 카드와 같은 그림이 되풀이되지 않게)
    if (["zone", "car"].includes(o.a["data-ask"])) assert.match($("askPic").src, /^assets\/pubg-app\/tactical\/view_0[17]\.webp$/);
  }
  assert.match(INDEX, /id="askPic" src="assets\/pubg-app\/tactical\/view_07\.webp"/);
  // 첫 화면 카드의 가격도 같다
  for (const [n, w] of Object.entries(expect)) assert.ok(INDEX.includes(`<span class="nm">${n}</span><span class="won">${w}</span>`), n);
});
test("개인레슨을 닫으면 고르기 결과도 레벨테스트로 바뀐다", () => {
  const { opts, $ } = askBox("closed");
  for (const o of opts) { o.click(); assert.notEqual($("askName").textContent, "개인레슨", o.a["data-ask"]); }
});

test("새 첫 화면 끄기 — 값 하나로 예전 글이 나오고, 신청 자리는 켜고 꺼도 그대로 있다", () => {
  assert.ok(INDEX.includes('[data-first="off"] .f-plain{display:block}') && INDEX.includes('[data-first="off"] .f-three,[data-first="off"] .f-ask{display:none}'));
  assert.equal((INDEX.match(/id="start"/g) || []).length, 1, "#start 는 하나");
  const go = INDEX.slice(INDEX.indexOf('id="start"'), INDEX.indexOf("</section>", INDEX.indexOf('id="start"')));
  assert.ok(go.includes('href="apply.html?') && !/data-open-if|\bhidden\b/.test(go));
  assert.ok(INDEX.indexOf('id="start"') < INDEX.indexOf('id="plans"'));
  assert.ok(!/\[data-first[^{]*\.go\b[^{]*\{[^}]*none/.test(INDEX));
});

test("카드 버튼 — 회차 · 금액 · 상품 주소가 한 줄에서 맞고 처음 값은 꺼짐이다", () => {
  assert.equal(attr("lesson-card"), "off");
  const rows = INDEX.split("\n").filter((l) => l.includes('class="pl-acts card-buy"'));
  assert.deepEqual(rows.map((l) => [l.match(/레슨 (\d+)회 수강권/)[1], l.match(/class="won">([\d,]+)원/)[1], l.match(/groble\.im\/products\/(\w+)/)[1]]),
    [["10", "55,000", "gD3mTv"], ["20", "105,000", "9tTaRh"], ["30", "150,000", "fKprge"]]);
});

test("막힌 시간 — 서버 표와 화면 글이 같다", () => {
  assert.deepEqual(BLOCKED.map((b) => ({ ...b })), [{ day: "wed", from: "18:00", to: "21:00" }, { day: "sun", from: "18:00", to: "21:00" }]);
  // 직강 안내 글도 신청 화면과 같은 시간을 말한다(두 곳)
  for (const t of ["토요일 07~12시, 18시 이후", "일요일 07~12시, 21시 이후", "평일 저녁(수요일은 21시 이후)"]) assert.equal(INDEX.split(t).length - 1, 2, t);
  assert.ok(!/주말 07~12시/.test(INDEX));
  for (const [n, h] of [["index", INDEX], ["apply", APPLY]]) assert.ok(h.includes("수요일과 일요일 오후 6시부터 9시는 고를 수 없어요"), n);
});

test("새 화면에 쓰지 않기로 한 글이 없다", () => {
  for (const [n, h] of [["index", INDEX], ["apply", APPLY]]) {
    const text = h.replace(/<!--[\s\S]*?-->/g, " ").replace(/^\s*\/\/.*$/gm, "")
      .replace("그룹 · 관전형 레슨 1판 = 1회", "");                  // 토스 심사 원문(1월 8일까지 결제분 줄) 한 곳만 남는다
    for (const w of ["관전형", "실제 레슨 장면", "예: SHORTS10"]) assert.ok(!text.includes(w), `${n} ${w}`);
    assert.ok(!/친구[^<\n]{0,20}등록[^<\n]{0,20}무료/.test(text), `${n} 친구 혜택은 적지 않는다`);
  }
  // 시간이 정해진 것처럼 말하지 않는다
  assert.ok(APPLY.includes("원하는 요일과 시간을 남겨 주시면 확인하고 알려 드려요") || INDEX.includes("원하는 요일과 시간을 남겨 주시면 확인하고 알려 드려요"));
});

test("화면 안의 링크 — 올리는 파일만 가리키고, 같은 쪽 자리는 실제로 있다", () => {
  const files = new Set(read("site-files.txt").split("\n").map((l) => l.trim()));
  for (const [n, h] of [["index.html", INDEX], ["apply.html", APPLY], ["terms.html", read("terms.html")]]) {
    const ids = new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of h.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
      const u = m[1];
      if (/^(https?:|mailto:|tel:|\/)/.test(u) || u === "#") continue;
      const [file, hash] = u.split("#");
      if (hash === "vip") assert.ok(ids.has("vipRoom"), n);          // 주소 #vip 는 창을 여는 신호다
      else if (!file) assert.ok(ids.has(hash), `${n} ${u}`);
      else { const f = file.split("?")[0]; assert.ok(PAGES.includes(f) || files.has(f), `${n} ${u}`); }
    }
  }
});
