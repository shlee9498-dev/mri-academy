// node --test scripts/group-numbers.test.cjs — 그룹 레슨 회차 숫자는 lesson-rules.js 한 곳(계약 §9.91.5)
//   정해진 숫자 · 개인레슨은 따로 · 화면과 공지와 약관의 글 · 두 칸이 4시간 몫을 넘지 않는지 · 다른 숫자(홀수 포함)로 바꿔도 그룹 시험이 모두 맞는지.
//   GROUP_SET=5,8,10 처럼 주면 그 숫자로만 셈 시험을 돌린다(맨 아래 시험이 스스로 그렇게 부른다).
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const R = require("../lesson-rules.js");
const L = require("../lesson-lengths.cjs");
const { rewrite, count, stray, siteFiles } = require("./set-group-numbers.cjs");
const { world, kst } = require("./group-world.cjs");
const [A, B, C] = R.GROUP_P.map((g) => g.games);
const PINNED = !process.env.GROUP_SET;                              // 숫자를 바꿔 돌리는 중이면 정해진 숫자 · 적힌 글은 보지 않는다
const D = "2027-01-20", OLD = "2026-12-01", NEW = "2027-01-09";
const slot = (id, hm, min) => ({ id, slot_start: kst(D, hm), duration_min: min });
const one = (min) => ({ slots: [slot(1, "18:00", min)], bookings: [{ id: 21, slot_id: 1 }] });
const PAIR = { slots: [slot(1, "18:00", 120), slot(2, "20:00", 120)], bookings: [{ id: 21, slot_id: 1 }, { id: 22, slot_id: 2 }] };

test("정해진 숫자 — 그룹 레슨 2시간 5 · 3시간 7 · 4시간 9(오너 2026-12-30) · 개인레슨은 1시간 5 · 1시간 30분 8 · 2시간 10 그대로", { skip: !PINNED }, () => {
  assert.deepEqual(R.GROUP_P, [{ min: 120, games: 5 }, { min: 180, games: 7 }, { min: 240, games: 9 }]);
  assert.deepEqual(L.PERSONAL_LENGTHS.map((p) => [p.min, p.games]).slice(0, 3), [[60, 5], [90, 8], [120, 10]]);
});

test("숫자가 적힌 글 — 첫 화면(전에 산 분) · 공지와 약관 · 계약 문서가 규칙 파일과 같다(다르면 node scripts/set-group-numbers.cjs)", { skip: !PINNED }, () => {
  // 자리 수도 센다 — 글 모양이 바뀌어 스크립트가 못 찾는 곳이 생기면 여기서 멈춘다
  for (const [f, n] of [["index.html", 1], ["apply.html", 0], ["terms.html", 2], ["docs/trainer-portal-api.md", 2]]) {
    const t = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    assert.equal(count(t), n, f + " 자리 수");
    assert.equal(rewrite(t), t, f + " 숫자");
    assert.deepEqual(stray(t), [], f + " 어긋난 문구");
  }
  // 전체 사이트 파일 · 첫 화면과 약관의 개인레슨 세 줄도 PERSONAL_P 와 맞는지 확인한다
  for (const f of siteFiles()) {
    const t = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    assert.deepEqual(stray(t), [], f + " 어긋난 문구");
  }
  const index = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const terms = fs.readFileSync(path.join(__dirname, "..", "terms.html"), "utf8");
  const pUse = R.PERSONAL_P.map((p) => `${p.min === 90 ? "1시간 30분" : `${p.min / 60}시간`}에 ${p.games}회`).join(", ");
  const pCmp = R.PERSONAL_P.map((p) => `${p.min === 90 ? "1시간 30분" : `${p.min / 60}시간`} ${p.games}회`).join(", ");
  assert.ok(index.includes(`개인레슨 ${pUse}`), "index.html 개인레슨 회차");
  assert.ok(terms.includes(`<td>개인레슨</td><td data-th="전에 산 회차">${pCmp}</td>`), "terms.html 비교표 개인레슨 회차");
});

test("어긋난 문구 검사(stray) — 덧붙인 틀린 그룹 문장과 틀린 개인레슨 표 숫자를 모두 잡는다", { skip: !PINNED }, () => {
  // 그룹 새 문장 오기
  assert.equal(stray("그룹 레슨 4시간은 최대 10회예요").length, 1);
  assert.equal(stray("그룹 레슨 3시간에 8회예요").length, 1);
  assert.equal(stray("그룹 레슨 2시간은 6회예요").length, 1);
  // 맞는 그룹 문장 · 옛 숫자 설명 · 2시간 30분은 통과
  assert.deepEqual(stray("그룹 레슨 4시간은 최대 9회예요 · 그룹 레슨 3시간은 7회예요"), []);
  assert.deepEqual(stray("§9.70.2 에 적힌 그룹 1시간 3P · 3시간 8P · 4시간 10P 는 옛 숫자다."), []);
  assert.deepEqual(stray("개인레슨 2시간 30분 13P"), []);
  // 개인레슨 오기(표 · 본문 · 태그 포함)
  assert.equal(stray("개인레슨 2시간<b>9회</b>").length, 1);
  assert.equal(stray("개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 9회를 써요").length, 1);
  assert.equal(stray("<tr><td>개인레슨</td><td>1시간 4회, 1시간 30분 8회, 2시간 10회</td></tr>").length, 1);
  assert.equal(stray("개인레슨 1시간 30분 7회").length, 1);
  // 맞는 개인레슨 + 그룹 레슨이 한 줄에 같이 있어도 통과
  assert.deepEqual(stray("그룹 레슨은 2시간 5회, 3시간 7회, 4시간 9회예요. 개인 레슨은 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회입니다."), []);
});

test("글 바꾸기 — 그룹 숫자만 바뀌고 개인레슨 숫자와 글은 그대로 · 되돌리면 처음과 같다", () => {
  const to = (...n) => R.GROUP_P.map((g, i) => ({ min: g.min, games: n[i] }));
  const t = "개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회 · 그룹 2시간 5회, 3시간 7회, 4시간 9회 · <b>2시간 = 5회 · 3시간 = 7회 · 4시간 = 9회</b> 개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회 · 그룹 레슨 3시간<b>7회</b> 개인레슨 2시간<b>10회</b>";
  const b = rewrite(t, to(4, 6, 8));
  assert.equal(b, "개인레슨 1시간에 5회, 1시간 30분에 8회, 2시간에 10회 · 그룹 2시간 4회, 3시간 6회, 4시간 8회 · <b>2시간 = 4회 · 3시간 = 6회 · 4시간 = 8회</b> 개인 레슨 1시간 = 5회 · 1시간30분 = 8회 · 2시간 = 10회 · 그룹 레슨 3시간<b>6회</b> 개인레슨 2시간<b>10회</b>");
  assert.equal(rewrite(b, to(5, 7, 9)), t);
});

test("4시간 두 칸 — 어떤 판수로 나눠 눌러도 합이 4시간 몫을 넘지 않고, 전 규칙이 새 규칙보다 많이 빠지지 않는다", async () => {
  for (const [paid, want] of [[NEW, () => C], [OLD, (a, b) => Math.min(a + b, C)]]) for (let a = 1; a <= 12; a++) for (const b of [1, 4, 5, 9, 12]) {
    for (const order of [[21, 22], [22, 21]]) {                   // 뒤 칸을 먼저 눌러도 같다
      const w = world({ ...PAIR, enroll: [{ size: 30, paid }] });
      await w.done(order[0], { matches: a }); await w.done(order[1], { matches: b });
      assert.equal(w.spent(), want(a, b), `${paid} ${order} ${a}+${b}`);
    }
    const w = world({ ...PAIR, enroll: [{ size: 30, paid }] });
    await w.done(21, { matches: a + b, pair: true });
    assert.equal(w.spent(), want(a, b), `${paid} 한 번에 ${a + b}`);
  }
});

test("예전 회차와 새 회차가 섞인 분 — 예전 것부터 쓰고 그 수업은 판수대로 · 최대는 새 숫자 · 예전 것이 떨어진 다음 수업부터 길이대로", async () => {
  for (const [min, cap] of [[120, A], [180, B]]) {
    const w = world({ ...one(min), enroll: [{ size: 2, paid: OLD }, { size: 10, paid: NEW }] });
    const r = await w.done(21, { matches: 12 });
    assert.deepEqual([r.rule, r.points, r.pointsEarlier, r.pointsNew, r.remainingAfter], ["per_match", cap, 2, cap - 2, 12 - cap]);
  }
  const p = world({ ...PAIR, enroll: [{ size: 2, paid: OLD }, { size: 10, paid: NEW }] });
  const r = await p.done(21, { matches: 12, pair: true });
  assert.deepEqual([r.points, r.pointsEarlier, r.pointsNew, r.remainingAfter], [C, 2, C - 2, 12 - C]);
  const n = world({ ...one(180), enroll: [{ size: 2, paid: OLD }, { size: 10, paid: NEW }], sessions: [{ played_at: "2027-01-10", games: 2 }] });
  const s = await n.done(21, { matches: 1 });
  assert.deepEqual([s.rule, s.points, s.pointsEarlier, s.pointsNew], ["by_length", B, 0, B]);
});

test("남은 회차가 모자란 분 — 수업은 그대로 기록하고 모자란 만큼을 알린다 · 더 빠지지도 덜 빠지지도 않는다", async () => {
  for (const [min, want] of [[180, B], [240, C]]) for (const left of [want - 1, 1]) for (const paid of [NEW, OLD]) {
    const w = world({ ...(min === 240 ? PAIR : one(min)), enroll: [{ size: left, paid }] });
    const r = await w.done(21, { matches: 12, ...(min === 240 ? { pair: true } : {}) });
    assert.deepEqual([r.points, r.remainingAfter, r.remainingWasShort, w.spent()], [want, left - want, true, want], `${min}분 · 남은 ${left} · ${paid}`);
  }
  // 두 칸을 따로 눌러도 같다 — 첫 칸에서 다 써도 둘째 칸은 4시간 몫의 나머지만
  const w = world({ ...PAIR, enroll: [{ size: A, paid: NEW }] });
  await w.done(21, { matches: 3 }); const r = await w.done(22, { matches: 3 });
  assert.deepEqual([r.points, r.remainingAfter, w.spent()], [C - A, A - C, C]);
});

test("이미 빠진 회차는 다시 세지 않는다 — 숫자가 바뀐 뒤 날짜만 고쳐도 그때 값 그대로 · 첫 칸만 끝나 있던 4시간은 나머지만", async () => {
  const w = world(), was = B + 1;                                  // 숫자가 바뀌기 전에 더 많이 빠진 3시간 수업
  const meta = { rule: "by_length", minutes: 180, matches: 6, games: was, from_old: 0, from_new: was, booking_ids: [21] }, row = { id: 1, games: was, student_id: 10, trainer_id: 4, played_at: D };
  assert.equal((await w.g.change("correct", row, meta, { playedAt: "2027-01-19" })).next[0].plan.games, was);
  assert.equal((await w.g.change("correct", row, meta, { durationMin: 120 })).next[0].plan.games, A);   // 길이를 고치면 그때는 지금 숫자로
  const h = world({ ...PAIR, enroll: [{ size: 30, paid: NEW }] });
  await h.done(21, { matches: 3 });
  const first = h.db.lesson_sessions[0].games, r = await h.done(22, { matches: 3 });
  assert.deepEqual([h.db.lesson_sessions[0].games, r.points, h.spent()], [first, C - first, C]);
});

test("다른 숫자로 바꿔도 — 5·8·10 / 5·7·9 / 4·6·8 셋 모두 그룹 레슨 시험이 통과한다", { skip: !PINNED }, () => {
  const files = ["group-lessons", "group-fixes", "group-lessons-routes", "group-mix", "lesson-lengths", "trainer-automation", "group-numbers"].map((f) => path.join(__dirname, f + ".test.cjs"));
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;     // 시험 안에서 시험을 따로 돌린다
  for (const set of ["5,8,10", "5,7,9", "4,6,8"]) {
    const r = spawnSync(process.execPath, ["--require", path.join(__dirname, "group-set.cjs"), "--test", ...files], { env: { ...env, GROUP_SET: set, NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, "group-set.cjs").replace(/\\/g, "/"))}` }, encoding: "utf8", timeout: 100_000 });
    assert.equal(r.status, 0, set + "\n" + String(r.stdout).split("\n").filter((l) => /✖|not ok|Error/.test(l)).slice(0, 12).join("\n") + r.stderr);
    assert.match(r.stdout, /(pass) [1-9]\d/);
  }
});
