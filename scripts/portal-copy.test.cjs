// node --test scripts/portal-copy.test.cjs — 포털 API 사용자 노출 문구의 수강권 단위 = P (계약 §9.82.1 · 12/1 P 전환)
//   수강생 · 트레이너 앱이 받는 응답 · DM 문구에 구버전 「판 · 판수」 단위가 남지 않았는지 본다.
//   저장 칸 이름(games · games_total · games_held · carry_games)과 주석 · 로그는 대상이 아니다 — 문자열 리터럴만 본다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
// games-view.cjs — 판수 내역 줄 라벨(「33판 등록」)이 #749 에서 빠져 있었다(Item #102 에서 추가)
const MODULES = ["student-portal.cjs", "trainer-portal.cjs", "booking-api.cjs", "slot-sync.cjs", "games-view.cjs"];

// 수강권 단위로 쓰인 「판」만 잡는다. 「판정 · 판단 · 판별」 같은 낱말은 단위가 아니다.
const LEGACY_UNIT = /판수|\d\s*판(?![가-힣])|\d\s*판[이가을은에]|판(?:이|을|은|에)\s|판\s복원/;

/** 주석 · console 로그를 걷어내고 문자열 리터럴(" ' `)만 모은다. */
function userStrings(src) {
  const noComments = src
    .replace(/\/\*[\s\S]*?\*\//g, "")                        // 블록 주석
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1")              // 줄 주석(URL 의 // 는 남긴다)
    .replace(/console\.\w+\([^\n]*\)/g, "");                 // 로그
  const out = [];
  const re = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
  let m;
  while ((m = re.exec(noComments))) out.push(m[0]);
  return out;
}

for (const file of MODULES) {
  test(`${file} — 사용자 노출 문자열에 구버전 「판」 단위 0건`, () => {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    const hits = userStrings(src).filter((s) => LEGACY_UNIT.test(s));
    assert.deepEqual(hits, [], `${file}: ${hits.join(" | ")}`);
  });
}

test("예약 DM 의 차감 문장은 수강권(회) 단위로 쓴다(booking-api heldLine · 취소 복원 · 충전/포인트/P 0건)", () => {
  const src = fs.readFileSync(path.join(ROOT, "booking-api.cjs"), "utf8");
  for (const must of ["수강권 회차 차감은 없어요", "수강권 회차는 쓰지 않아요", "회가 먼저 차감되고", "수강권 회차는 수업 후에 차감돼요", "회 복원", "예약으로 잡아 둔 수업 회차는 돌아왔어요", "3회가 차감됐어요"])
    assert.ok(src.includes(must), `없음: ${must}`);
  for (const gone of ["P 차감은 없어요", "P는 쓰지 않아요", "P가 먼저 차감되고", "P는 수업 후에 차감돼요", "P 복원", "잡아 둔 P는 돌아왔어요", "3P가 빠졌어요"])
    assert.equal(src.includes(gone), false, `구 문구 잔존: ${gone}`);
});

test("단위 감지기 자체 점검 — 단위는 잡고 낱말은 지나친다", () => {
  for (const s of ["\"잔여 5판\"", "\"판수는 그대로\"", "`${n}판 복원`", "\"3판이 빠졌어요\""]) assert.ok(LEGACY_UNIT.test(s), s);
  for (const s of ["\"판정불가\"", "\"판단\"", "\"잔여 5P\"", "\"최근 10경기\""]) assert.ok(!LEGACY_UNIT.test(s), s);
});
