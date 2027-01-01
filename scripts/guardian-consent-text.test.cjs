"use strict";
// 보호자 동의서 — 화면(consent.html)의 판 · 글과 서버가 저장하는 전문이 같은지, 앞 판으로 온 제출도 그 판의 글로 남는지
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const html = read("consent.html"), server = read("server.js");
const block = server.slice(server.indexOf("const GC_CONSENT_VERSION"), server.indexOf("const gcHits"));
const S = new Function(`${block}\nreturn { GC_CONSENT_VERSION, GC_CONSENT_TEXT, gcConsentText };`)();
const flat = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, "");
const OLD = "web-2026-09-27.v1";

test("화면과 서버의 판이 같다", () => {
  assert.equal(html.match(/const CONSENT_VERSION = "([^"]+)"/)[1], S.GC_CONSENT_VERSION);
  assert.notEqual(S.GC_CONSENT_VERSION, OLD);
});
test("화면의 전문 글이 서버 전문에 그대로 있다", () => {
  const terms = html.match(/<div class="terms">([\s\S]*?)<\/div>/)[1], text = flat(S.GC_CONSENT_TEXT).replace(/-/g, "");
  const parts = [...terms.matchAll(/<(p|li)>([\s\S]*?)<\/\1>/g)].map((m) => flat(m[2]).replace(/-/g, ""));
  assert.equal(parts.length, 10);
  for (const p of parts) assert.ok(text.includes(p), p);
  assert.match(S.GC_CONSENT_TEXT, /동의 철회 — 이무리 원장님께 말씀하시거나 디스코드로 알려주시면 처리합니다\./);
});
test("앞 판으로 온 제출은 앞 판의 글로 저장하고, 모르는 판은 비운다", () => {
  assert.equal(S.gcConsentText(S.GC_CONSENT_VERSION), S.GC_CONSENT_TEXT);
  const old = S.gcConsentText(OLD).split("\n"), cur = S.GC_CONSENT_TEXT.split("\n");
  assert.equal(old.length, cur.length);
  assert.deepEqual(old.filter((l, i) => l !== cur[i]), ["동의 철회 — 담당 트레이너에게 말씀하시거나 디스코드로 알려주시면 처리합니다."]);
  for (const v of ["", "unknown", "web-2020.v1", "toString"]) assert.equal(S.gcConsentText(v), null);
  assert.match(server, /consent_text: gcConsentText\(str\(b\.consent_version, 60\)\)/);
});
