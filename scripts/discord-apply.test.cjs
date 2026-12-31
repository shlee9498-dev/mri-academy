"use strict";
// 디스코드로 신청하기 — 단추를 누르면 그 자리에서 세 단계가 보이고, 디스코드로 신청하는 상품은 모두 같은 부품을 쓴다(2026-12-30)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const D = require("../discord-apply.js");
const H = require("../hour-pass.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const SRC = read("discord-apply.js");
const PAGES = ["index.html", "apply.html"];
const uses = (h) => [...h.matchAll(/<a [^>]*data-discord-apply="([^"]+)"[^>]*>([^<]+)</g)];

test("복사되는 말 — 상품마다 다르고, ②단계에서 보내라고 한 말로 시작한다", () => {
  assert.equal(D.message("배린이반"), "배린이반 신청하고 싶어요. 배그 닉네임은 (   )이에요");
  assert.equal(D.message("직강", 24), "수업 신청하고 싶어요. 시간권 24시간으로 할게요. 배그 닉네임은 (   )이에요");
  assert.equal(D.sendText("직강"), '디스코드에 들어오신 뒤 이무리 원장(e_muri)에게 친구 추가하고 "수업 신청"이라고 메시지 주세요');
  assert.equal(D.sendText("배린이반"), '디스코드에 들어오신 뒤 이무리 원장(e_muri)에게 친구 추가하고 "배린이반 신청"이라고 메시지 주세요');
  for (const [name, p] of Object.entries(D.PRODUCTS)) assert.ok(D.message(name, 8).startsWith(p.what), name);
});

test("디스코드로 신청하는 단추는 모두 같은 부품 — 파일을 못 읽어도 초대 주소로 열린다", () => {
  for (const p of PAGES) {
    const h = read(p), all = uses(h);
    assert.ok(all.length >= 2, p);
    for (const [tag, name, label] of all) {
      assert.ok(D.PRODUCTS[name], `${p} ${name}`);
      assert.equal(label, "디스코드로 신청하기", p);
      assert.ok(tag.includes(`href="${D.INVITE}"`) && tag.includes('aria-expanded="false"'), p);
    }
    assert.match(h, /<script src="hour-pass\.js"><\/script>\n<script src="discord-apply\.js"><\/script>/, p);
    // 초대 주소로 바로 나가는 「신청」 단추가 남아 있지 않다
    for (const [tag] of h.matchAll(/<a [^>]*href="https:\/\/discord\.gg\/[^>]*>[^<]*신청[^<]*</g)) assert.ok(tag.includes("data-discord-apply"), `${p} ${tag}`);
  }
  assert.ok(read("site-files.txt").split("\n").includes("discord-apply.js"));
});

test("시간권 단추는 판매 스위치를 켜야 나온다", () => {
  assert.equal(H.SALE_OPEN, false);
  for (const p of PAGES) for (const m of read(p).matchAll(/<(?:div class="sale-on"[^>]*><)?a [^>]*data-discord-apply="직강"[^>]*>/g)) assert.match(m[0], /sale-on/, p);
});

test("순서 — 보낼 말, 원장에게 보내기, 돈은 맨 나중", () => {
  const at = ["보낼 말 복사하기", "원장에게 보내기", "답장을 받고 결제하기"].map((w) => SRC.indexOf(`step("${w}")`));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
  for (const w of ["돈은 맨 나중이에요", "복사했어요", "디스코드 열기", "디스코드가 처음이면 가입이 먼저예요", "https://discord.com/register", "그 전에는 돈을 보내지 마세요"]) assert.ok(SRC.includes(w), w);
  assert.doesNotMatch(SRC.replace(/^\s*\/\/.*$/gm, ""), /discord\.com\/users|\d{17,}/, "번호로 여는 주소는 쓰지 않는다");
});
