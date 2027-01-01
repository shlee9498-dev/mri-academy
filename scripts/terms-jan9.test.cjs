"use strict";
// 1월 9일 개정 약관 · 공지 — 시행일은 lesson-rules.js 한 곳이고, 화면 글이 거기와 다르면 여기서 멈춘다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const R = require("../lesson-rules.js");
const H = require("../hour-pass.js");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8").replace(/\r/g, "");
const T = read("terms.html");
const part = (a, b) => { const i = T.indexOf(a), j = T.indexOf(b, i); assert.ok(i > 0 && j > i, a); return T.slice(i, j); };
const NOTICE = part('id="notice"', "</section>");
const NOW = part('id="terms-now"', "</details>");
const NEXT = part('id="terms-next"', "</details>");
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const FROM = R.md(H.PASS_FROM), LAST = R.md(R.dayBefore(H.PASS_FROM));

test("시행일 — 공지 · 두 약관의 날짜가 모두 hour-pass.js PASS_FROM(2027-01-02)과 같다", () => {
  assert.equal(H.PASS_FROM, "2027-01-02");
  assert.ok(NOTICE.includes(`시행일 2027년 ${FROM}`));
  assert.ok(NOW.includes(`2027년 ${LAST}까지 시행하는 약관`));
  assert.ok(NEXT.includes(`2027년 ${FROM}부터 시행하는 약관`));
  assert.ok(NEXT.includes(`시행 2027년 ${FROM}`));
  const days = [...new Set(text(NEXT).match(/2027년 \d+월 \d+일/g))].sort();
  assert.deepEqual(days, [`2027년 ${FROM}`]);
});

test("공지일과 시간권 시행일 — 2027년 1월 2일 일치(기존 결제 회차 불리 소급 없음)", () => {
  const m = NOTICE.match(/공지한 날 (\d{4})년 (\d+)월 (\d+)일/);
  const day = Date.UTC(+m[1], m[2] - 1, +m[3]);
  assert.equal(day, Date.parse(H.PASS_FROM));
});

test("전에 산 회차의 차감 — 공지와 새 약관이 서버 표와 같고, 시간권의 이용 기간은 hour-pass.js 와 같다", () => {
  assert.ok(!/\dP\b/.test(text(T)));      // 사이트 · 앱 모두 「회」 하나로 적는다
  assert.equal(R.PERSONAL_USE, `개인레슨 1시간에 ${R.PERSONAL_P[0].games}회, 1시간 30분에 ${R.PERSONAL_P[1].games}회, 2시간에 ${R.PERSONAL_P[2].games}회를 써요`);
  assert.ok(text(NOTICE).includes(`개인레슨 1시간 ${R.PERSONAL_P[0].games}회, 1시간 30분 ${R.PERSONAL_P[1].games}회, 2시간 ${R.PERSONAL_P[2].games}회`));
  assert.ok(NOTICE.includes(R.groupText()));
  assert.ok(NEXT.includes(R.groupText("", ", ") + "를 넘지 않습니다"));
  assert.ok(text(NOTICE).includes(`결제한 날부터 ${H.MONTHS}개월`) && text(NEXT).includes(`결제일부터 ${H.MONTHS}개월`));
  assert.ok(text(NEXT).includes(`개인레슨은 1회에 ${H.PERSONAL_HOURS}시간을 차감합니다`));
});

test("정해진 글 — 전에 산 분 · 1월 2일~8일 · 환불 · 문의처", () => {
  assert.ok(text(NOTICE).includes("이미 결제하신 분은 낸 만큼 그대로 받으세요. 남은 회차는 한 분씩 확인해서 알려 드려요"));
  for (const w of ["본인이 좋다고 한 다음에만", "그 전에는 회차 그대로 써요", "환불을 고를 수도 있어요", "직강 회차는 첫 수업일부터 3개월 그대로예요", "시간으로 바꾼 뒤에는 둘 다 기간을 두지 않아요"]) assert.ok(text(NOTICE).includes(w), w);
  for (const w of ["이용자가 고른 뒤에만 시간으로 바꿉니다", "바꾸는 대신 제7조에 따른 환불을 고를 수 있습니다", "바꾼 시간에는 이용 기간을 두지 않습니다"]) assert.ok(text(NEXT).includes(w), w);
  // 시간권은 1월 2일부터 바로 판다
  assert.ok(text(NOTICE).includes("1월 2일부터 레슨 수강권과 직강 회차 대신 원장 시간권을 팔아요"));
  assert.ok(text(NEXT).includes(`시간권은 2027년 ${FROM}부터 판매합니다`));
  assert.doesNotMatch(text(NOTICE) + text(NEXT), /8일까지 시간권을 결제하는 분|8일 사이에 시간권을 사는 분/);
  for (const s of [NOTICE, NEXT]) { assert.ok(s.includes("관전형 포함")); for (const w of ["배린이반", "주말 자유반", "통합반"]) assert.ok(s.includes(w), w); }
  assert.doesNotMatch(text(NOTICE) + text(NEXT), /5회(?:를|는|가)? ?=? ?3시간|처음 (?:사는|결제하는) 분은/);
  assert.ok(!/010-\d{4}-\d{4}/.test(NOTICE) && /href="https:\/\/discord\.gg\/[A-Za-z0-9]+"/.test(NOTICE));
  assert.ok(NEXT.includes("고객센터 또는 디스코드로 사정을 알리면"));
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
    vm.runInNewContext(code, { window: { LESSON_RULES, HOUR_PASS: H }, document, location: { hash: "" }, addEventListener() {} });
    return [now.open, now.st.textContent, next.open, next.st.textContent];
  };
  assert.deepEqual(run("2027-01-01T23:59:00+09:00"), [true, "시행 중", false, "1월 2일 시행 예정"]);
  assert.deepEqual(run("2027-01-02T00:00:00+09:00"), [false, "지난 약관", true, "시행 중"]);
});

test("첫 화면에서 공지로 가고, 규칙 파일이 사이트에 실린다", () => {
  assert.ok(read("index.html").includes('href="terms.html#notice"'));
  assert.ok(read("site-files.txt").split("\n").includes("lesson-rules.js"));
  assert.ok(T.includes('<script src="lesson-rules.js"></script>'));
});

test("날짜 셈 — 1월 8일 · 9일 · 말일", () => {
  assert.equal(R.isNewRule("2027-01-09"), false, "레슨 회차는 언제 넣어도 전 규칙이다(1월 2일부터 새로 안 판다)");
  R.NEW_FOR_LESSONS = true;   // 날짜 셈 자체는 그대로 있다
  assert.equal(R.isNewRule("2027-01-08"), false);
  assert.equal(R.isNewRule("2027-01-09"), true);
  assert.equal(R.isNewRule(null), false);
  assert.equal(R.endsOn("2027-01-08"), null);
  assert.equal(R.endsOn("2027-01-09"), "2027-07-09");
  assert.equal(R.endsOn("2027-08-31"), "2028-02-29");
  assert.equal(R.endsOn("2028-08-31"), "2029-02-28");
  assert.equal(R.kstToday(Date.parse("2027-01-08T14:59:59Z")), "2027-01-08");
  assert.equal(R.kstToday(Date.parse("2027-01-08T15:00:00Z")), "2027-01-09");
  R.NEW_FOR_LESSONS = false;
});

test("제6조의2 — 무료로 드린 회차와 돌려드린 회차에도 이용 기간이 없다 · 지금 약관에는 없는 줄", () => {
  const line = "이 회차에는 이용 기간이 없습니다. 무료로 드린 회차와 수업 문제로 돌려드린 회차도 같습니다.";
  assert.equal(text(NEXT).split(line).length - 1, 1);
  assert.equal(text(NOW).includes(line), false);
});

// ── 개인정보처리방침: 유비서 · 사진 읽기 · 수업 피드백 안내(1월 2일 고지 · 1월 9일 시행) — 넣고 빼는 값은 privacy-switch.cjs
const S = require("./privacy-switch.cjs");
const PAGE = read("privacy.html");
const ALL_SW = (v) => Object.fromEntries(Object.keys(S.ON).map((k) => [k, v]));
// 값 하나가 넣는 글(켜면 있고 끄면 없다) · 끌 때만 있는 글
const SW_TEXT = {
  google: { on: ["Google LLC (googlekrsupport@google.com)", "Google 데이터센터가 있는 국가", "Google 55일"], off: [] },
  aiOff: { on: ["[AI 답 끄기]", "「AI 답 꺼 줘」", "방에서 부르실 때에도 함께 꺼집니다"], off: ["유비서에게 글을 보내지 않고 운영진에게 직접 문의하셔도 됩니다"] },
  eraseDm: { on: ["「내 기록을 지워 주세요」"], off: [] },
  dmYear: { on: ["유비서 DM 대화와 질문 기록: 작성일부터 1년"], off: [] },
  nameMask: { on: ["수강생 이름을 가린 뒤 전달됩니다", "닉네임은 가린 뒤 보냄"], off: ["이름을 가리지 않고 전달됩니다", "닉네임이 들어 있을 수 있음"] },
};

test("화면은 지금 값으로 만든 글과 같다 — 다르면 node scripts/privacy-switch.cjs", () => {
  assert.equal(S.apply(PAGE), PAGE);
  assert.deepEqual(Object.keys(SW_TEXT), Object.keys(S.ON));
});

test("값 하나씩 — 켜면 그 글만 들어가고 끄면 화면에서 사라진다", () => {
  for (const [name, { on, off }] of Object.entries(SW_TEXT)) for (const base of [false, true]) {
    const yes = S.apply(PAGE, { ...ALL_SW(base), [name]: true }), no = S.apply(PAGE, { ...ALL_SW(base), [name]: false });
    for (const t of on) assert.ok(yes.includes(t) && !no.includes(t), `${name} · ${t}`);
    for (const t of off) assert.ok(no.includes(t) && !yes.includes(t), `${name} 끔 · ${t}`);
    for (const h of [yes, no]) for (const tag of ["table", "tr", "td", "ul", "li", "div", "p"]) {
      assert.equal((h.match(new RegExp(`<${tag}[ >]`, "g")) || []).length, (h.match(new RegExp(`</${tag}>`, "g")) || []).length, `${name} <${tag}>`);
    }
    assert.equal(S.apply(yes), PAGE, "값을 되돌리면 지금 화면으로 돌아온다");
  }
});

test("개인정보처리방침 — 시간권 결제 전 동의는 1월 2일부터, 외부 AI·상담 7일 예고는 1월 9일 유지", () => {
  assert.equal(R.NEW_RULES_FROM, "2027-01-09");
  assert.ok(PAGE.includes("시간권 결제 전 동의<br>(2027년 1월 2일부터)"));
  assert.ok(PAGE.includes("2027년 1월 2일 고지 · 같은 날 시행: 시간권 결제 전 동의 항목 추가"));
  assert.ok(PAGE.includes("2027년 1월 2일 고지 · 2027년 1월 9일 시행: 디스코드 상담방과 유비서 DM의 수집 항목·보관 기간·삭제 방법, AI 이용과 국외 이전 안내 추가"));
  for (const t of ["상담 (디스코드 상담방)<br>", "유비서 (디스코드 DM, 방에서 부르기, 숙제)<br>", "사진 읽기와 화면코칭<br>", "수업 피드백<br>",
    "수업 피드백 기록 ", "AI 답변과 국외 이전 ", "상담 기록 삭제 방법 "]) assert.ok(PAGE.includes(t + "(2027년 1월 9일부터)"), t);
  for (const t of [
    "트레이너가 수업 뒤에 쓴 피드백 글(수강생 앱의 수업 복기에 적은 것 포함)과 사이트에 올리려고 다듬은 글",
    "수강생 앱의 수업 기록과 수업 복기(트레이너 피드백 포함): 지워 달라고 하실 때까지.",
    "사이트에 올리려고 모은 수업 피드백 글: 작성일부터 1년",
    "수강생 앱의 수업 기록과 수업 복기는 아래 개인정보 보호책임자 이메일이나 유비서 DM으로 「수업 기록을 지워 주세요」라고 보내시면 됩니다.",
  ]) assert.ok(PAGE.includes(t), t);
});

test("화면코칭 — 사진 한 장과 측정 숫자가 서버로 간다고 적고, 밖으로 안 보낸다는 말은 없다", () => {
  const h = read("live-coach.html");
  assert.ok(h.includes("영상은 내 브라우저 안에서 계산해요. 한 세트가 끝날 때마다 화면을 잘라 만든 사진 한 장과 측정 숫자만 우리 서버로 보내고, 사진은 저장하지 않아요"));
  assert.doesNotMatch(h, /밖으로 보내지 않|브라우저 안에서만/);
  assert.match(h, /body: \{ epoch: state\.s\.epoch, cv: m\.cv, sheet: m\.sheet \}/);
});
