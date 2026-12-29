"use strict";
// 1월 9일 개정 약관 · 공지 — 시행일은 lesson-rules.js 한 곳이고, 화면 글이 거기와 다르면 여기서 멈춘다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const R = require("../lesson-rules.js");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const T = read("terms.html");
const part = (a, b) => { const i = T.indexOf(a), j = T.indexOf(b, i); assert.ok(i > 0 && j > i, a); return T.slice(i, j); };
const NOTICE = part('id="notice"', "</section>");
const NOW = part('id="terms-now"', "</details>");
const NEXT = part('id="terms-next"', "</details>");
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const FROM = R.md(R.NEW_RULES_FROM), LAST = R.md(R.LAST_OLD_DAY);

test("시행일 — 공지 · 두 약관의 날짜가 모두 lesson-rules.js 와 같다", () => {
  assert.equal(R.NEW_RULES_FROM, "2027-01-09");
  assert.ok(NOTICE.includes(`시행일 2027년 ${FROM}`));
  assert.ok(NOTICE.includes(`${LAST}까지 결제`) && NOTICE.includes(`${FROM}부터 결제`));
  assert.ok(NOW.includes(`2027년 ${LAST}까지 시행하는 약관`));
  assert.ok(NEXT.includes(`2027년 ${FROM}부터 시행하는 약관`));
  assert.ok(NEXT.includes(`시행 2027년 ${FROM}`));
  const days = [...new Set(text(NEXT).match(/2027년 \d+월 \d+일/g))].sort();
  assert.deepEqual(days, ["2027년 1월 2일", `2027년 ${LAST}`, `2027년 ${FROM}`].sort());
});

test("시행 7일 전 공지(제3조) — 공지한 날과 시행일 사이가 7일 이상", () => {
  const m = NOTICE.match(/공지한 날 (\d{4})년 (\d+)월 (\d+)일/);
  const day = Date.UTC(+m[1], m[2] - 1, +m[3]);
  assert.ok(Date.parse(R.NEW_RULES_FROM) - day >= 7 * 86400_000);
});

test("그룹 레슨 P · 이용 기간 — 공지와 새 약관이 서버 표와 같다", () => {
  const h = (g) => g.min / 60;
  const p = R.groupText();
  assert.ok(NOTICE.includes(R.UNIT_NOTE) && !/\dP\b/.test(text(T)));      // 사이트 · 앱 모두 「회」 하나로 적는다
  assert.ok(NOTICE.includes(R.PERSONAL_USE), R.PERSONAL_USE);
  assert.equal(R.PERSONAL_USE, `개인레슨 1시간에 ${R.PERSONAL_P[0].games}회, 1시간 30분에 ${R.PERSONAL_P[1].games}회, 2시간에 ${R.PERSONAL_P[2].games}회를 써요`);
  assert.equal(NOTICE.split(p).length - 1, 2, "두 칸 모두 " + p);
  assert.ok(NEXT.includes("그룹 레슨 " + R.GROUP_P.map((g) => `${h(g)}시간 = ${g.games}회`).join(" · ")));
  assert.ok(NEXT.includes(R.GROUP_P.map((g) => `${h(g)}시간 ${g.games}회`).join(", ") + "를 넘지 않습니다"));
  assert.ok(NOTICE.includes(`결제일부터 ${R.VALID_MONTHS}개월`) && NEXT.includes(`결제일부터 ${R.VALID_MONTHS}개월`));
  assert.ok(NOTICE.includes(`${FROM}에 결제하면 ${R.md(R.endsOn(R.NEW_RULES_FROM))}까지`));
});

test("정해진 글 — 관전형 · 제5조 · 처음 사는 분 · 문의처", () => {
  assert.ok(!/지금처럼 한 판/.test(T));
  assert.ok(NOTICE.includes("관전형 포함"));
  assert.equal(NEXT.split("그룹 레슨(관전형 포함)").length - 1, 2, "제6조의2 · 부칙 10");
  assert.ok(NEXT.includes("레벨 테스트(부칙 6에 따라 받아야 하는 분만) 및 결제를 완료한 뒤"));
  for (const s of [NOTICE, NEXT]) for (const w of ["배린이반", "주말 자유반"]) assert.ok(s.includes(w), w);
  assert.ok(/배린이반, 주말 자유반, 레벨 테스트 가운데 하나라도 받은 적이/.test(NOTICE));
  assert.ok(/배린이반, 주말 자유반, 레벨 테스트 가운데 하나라도 받은 적이/.test(NEXT));
  assert.ok(!/010-\d{4}-\d{4}/.test(NOTICE) && /href="https:\/\/discord\.gg\/[A-Za-z0-9]+"/.test(NOTICE));
  assert.ok(NEXT.includes("고객센터 또는 디스코드로 알리고"));
  assert.ok(NEXT.includes("고객센터: 010-5264-9498"), "사업자 정보의 번호는 그대로");
});

test("지금 약관은 한 글자도 바뀌지 않는다", () => {
  const crypto = require("crypto");
  const art = NOW.slice(NOW.indexOf('<article class="doc">'), NOW.indexOf("</article>"));
  assert.equal(crypto.createHash("sha256").update(art).digest("hex"), "270440c1fc051f3c2a970157112b263cf1cdd118c8b5972965b3461c7001d7e9");
});

test("시행 중인 약관이 한국 날짜 0시에 저절로 펴진다", () => {
  const code = T.match(/<script>\n(\/\/ 시행 중인 약관[\s\S]*?)<\/script>/)[1];
  const run = (iso) => {
    const el = () => ({ open: null, querySelector: () => ({ textContent: "", hidden: true }) });
    const mk = () => { const st = { textContent: "", hidden: true }; return { open: null, st, querySelector: () => st }; };
    const now = mk(), next = mk();
    const document = { getElementById: (id) => (id === "terms-now" ? now : next), querySelectorAll: () => [], querySelector: el };
    const LESSON_RULES = { ...R, kstToday: () => R.kstToday(Date.parse(iso)) };
    vm.runInNewContext(code, { window: { LESSON_RULES }, document, location: { hash: "" }, addEventListener() {} });
    return [now.open, now.st.textContent, next.open, next.st.textContent];
  };
  assert.deepEqual(run("2027-01-08T23:59:00+09:00"), [true, "시행 중", false, "1월 9일 시행 예정"]);
  assert.deepEqual(run("2027-01-09T00:00:00+09:00"), [false, "지난 약관", true, "시행 중"]);
});

test("첫 화면에서 공지로 가고, 규칙 파일이 사이트에 실린다", () => {
  assert.ok(read("index.html").includes('href="terms.html#notice"'));
  assert.ok(read("site-files.txt").split("\n").includes("lesson-rules.js"));
  assert.ok(T.includes('<script src="lesson-rules.js"></script>'));
});

test("날짜 셈 — 1월 8일 · 9일 · 말일", () => {
  assert.equal(R.isNewRule("2027-01-08"), false);
  assert.equal(R.isNewRule("2027-01-09"), true);
  assert.equal(R.isNewRule(null), false);
  assert.equal(R.endsOn("2027-01-08"), null);
  assert.equal(R.endsOn("2027-01-09"), "2027-07-09");
  assert.equal(R.endsOn("2027-08-31"), "2028-02-29");
  assert.equal(R.endsOn("2028-08-31"), "2029-02-28");
  assert.equal(R.kstToday(Date.parse("2027-01-08T14:59:59Z")), "2027-01-08");
  assert.equal(R.kstToday(Date.parse("2027-01-08T15:00:00Z")), "2027-01-09");
});

test("제6조의2 — 무료로 드린 회차와 돌려드린 회차의 결제일 한 줄 · 지금 약관에는 없다", () => {
  const line = "무료로 드린 회차는 드린 날을 결제일로 봅니다. 수업 문제로 돌려드린 회차는 원래 결제일을 따릅니다.";
  assert.equal(text(NEXT).split(line).length - 1, 1);
  assert.equal(text(NOW).includes(line), false);
});
