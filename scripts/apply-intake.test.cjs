// 사이트 신청서(apply.html 의 @apply-intake 블록)가 보내는 칸 = 서버 검사(level-test-intake.cjs parseV2 · 계약 §9.64.1)
// 화면이 만든 값을 서버 검사에 그대로 넣어 통과하는지 · 경계(60분 · 7일 · 오늘 지난 시각 · 자정)를 같이 보는지 대조한다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const LT = require("../level-test-intake.cjs");

const ROOT = path.join(__dirname, "..");
// apply.html 안의 함수 블록을 그대로 꺼내 돌린다(공개 사이트엔 따로 .js 를 올리지 않는다 · site-files 규칙)
const HTML = fs.readFileSync(path.join(ROOT, "apply.html"), "utf8");
const SRC = HTML.slice(HTML.indexOf("// @apply-intake start"), HTML.indexOf("// @apply-intake end"));
const sandbox = { module: { exports: {} } };
vm.runInNewContext(SRC, sandbox);
// 다른 실행 공간(vm)에서 온 배열 · 객체는 원형이 달라 deepStrictEqual 이 틀리다 — JSON 으로 옮겨 비교한다
const RAW = sandbox.module.exports;
const AI = Object.fromEntries(Object.entries(RAW).map(([k, v]) => [k, typeof v === "function" ? (...a) => JSON.parse(JSON.stringify(v(...a)) ?? "null") : JSON.parse(JSON.stringify(v))]));
const KST = 9 * 3600_000;
// 2026-11-10 (화) 14:30 KST
const NOW = Date.parse("2026-11-10T14:30:00+09:00");

function base(over) {
  return Object.assign({
    name: "시험", applyType: "레벨 테스트", source: "etc", platform: "steam", nickname: "nick",
    focus: "교전", statsConsent: "동의", discord: "abc", phone: "",
    bestTier: null, avgDamage: null, damageBasis: null,
    playSlots: AI.toPlaySlots(["tue", "sat"], ["night"]),
    availWindows: AI.toWindows([{ date: "2026-11-12", s: 20 * 60, e: 22 * 60 }, { date: "2026-11-13", s: 19 * 60, e: 21 * 60 }]),
  }, over || {});
}

test("화면 기본 값 → 서버 v2 검사 통과", () => {
  const b = base();
  assert.equal(LT.isV2(b), true);
  const r = LT.parseV2(b, NOW);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.fields.avail_windows, [{ date: "2026-11-12", from: "20:00", to: "22:00" }, { date: "2026-11-13", from: "19:00", to: "21:00" }]);
  assert.deepEqual(r.fields.play_slots, ["tue:night", "sat:night"]);
});

test("티어 칩 값은 서버가 받는 값과 같다 · 딜은 기준과 함께", () => {
  for (const t of AI.TIERS) assert.ok(LT.TIERS.includes(t), t);
  assert.deepEqual([...AI.TIERS].sort(), [...LT.TIERS].sort());
  const d = AI.damage("350", "ranked");
  assert.equal(LT.parseV2(base({ bestTier: "다이아", avgDamage: d.avgDamage, damageBasis: d.damageBasis }), NOW).fields.damage_basis, "ranked");
  assert.deepEqual(AI.damage("", "ranked"), { avgDamage: null, damageBasis: null });   // 비우면 기준도 안 보냄
  assert.deepEqual(AI.damage("3001", "normal"), { avgDamage: null, damageBasis: null });
  assert.equal(AI.damage("0", "normal").damageBasis, "normal");
});

test("디스코드 아이디 필수 · 휴대폰 선택 — 화면 판정 = 서버 validDiscord(§9.66)", () => {
  const cases = ["e_muri", "@e_muri", "mri.test", "Name#1234", "ab", "a", "", "010-1234-5678", "01012345678", "has space", "x".repeat(33), "한글닉", "이름#1234", "a:b"];
  for (const c of cases) assert.equal(AI.validDiscord(c), LT.validDiscord(c), JSON.stringify(c));
  assert.equal(LT.parseV2(base({ discord: "", phone: "01012345678" }), NOW).error, "discord_required");
  assert.equal(LT.parseV2(base({ discord: "01012345678" }), NOW).error, "invalid_discord");
  assert.equal(LT.parseV2(base({ discord: "mri_test", phone: "" }), NOW).error, undefined);   // 휴대폰은 비워도 됨
  assert.equal(LT.parseV2(base({ discord: "mri_test", phone: "010-1234-5678" }), NOW).error, undefined);
});

test("완료 화면 연락 길 — https 초대 주소만 · 서버 CONTACT 값이 화면 판정을 통과", () => {
  assert.equal(AI.safeHttps(LT.CONTACT.discordInvite), LT.CONTACT.discordInvite);
  assert.equal(AI.validDiscord(LT.CONTACT.ownerDiscord), true);
  assert.equal(AI.safeHttps("javascript:alert(1)"), "");
  assert.equal(AI.safeHttps("http://mriacademy.gg/discord"), "");
  assert.equal(AI.safeHttps('https://x.y/"onmouseover'), "");
});

test("요일 · 시간대 키 = 서버 키", () => {
  for (const d of AI.DAYS) for (const b of AI.BLOCKS) assert.equal(LT.parseV2(base({ playSlots: [d + ":" + b] }), NOW).error, undefined, d + ":" + b);
});

test("고를 수 있는 시각은 전부 서버가 받는다 — 7일 · 오늘 지난 시각 · 60분 · 자정", () => {
  const dates = AI.weekDates(NOW);
  assert.equal(dates.length, 7);
  assert.equal(dates[0], "2026-11-10");
  assert.equal(dates[6], "2026-11-16");
  // 오늘은 15시부터(14:30 다음 정각)
  assert.equal(AI.startChoices(dates[0], NOW)[0], 15 * 60);
  let n = 0;
  for (const date of dates) {
    for (const s of AI.startChoices(date, NOW)) {
      for (const e of AI.endChoices(s, date)) {
        assert.ok(e - s >= 60, `${date} ${s}-${e}`);
        const other = date === "2026-11-16" ? "2026-11-15" : "2026-11-16";
        const w = AI.toWindows([{ date, s, e }, { date: other, s: 10 * 60, e: 12 * 60 }]);
        const r = LT.parseV2(base({ availWindows: w }), NOW);
        assert.equal(r.error, undefined, JSON.stringify(w));
        n++;
      }
    }
  }
  assert.ok(n > 500, "조합 " + n);
  // 끝은 자정(23:59)까지 · 날짜를 넘지 않는다
  assert.equal(AI.hhmm(AI.endChoices(22 * 60).slice(-1)[0]), "23:59");
  assert.equal(AI.startChoices(dates[2], NOW).slice(-1)[0], 22 * 60);
});

test("화면이 막는 것은 서버도 막는다", () => {
  const w = (date, from, to) => [{ date, from, to }, { date: "2026-11-12", from: "10:00", to: "12:00" }];
  assert.equal(LT.parseV2(base({ availWindows: w("2026-11-13", "20:00", "20:59") }), NOW).error, "invalid_avail");   // 60분 미만
  assert.equal(LT.parseV2(base({ availWindows: w("2026-11-10", "14:00", "16:00") }), NOW).error, "invalid_avail");   // 오늘 지난 시각
  assert.equal(LT.parseV2(base({ availWindows: w("2026-11-17", "10:00", "12:00") }), NOW).error, "invalid_avail");   // 7일 밖
  assert.equal(LT.parseV2(base({ availWindows: [w("2026-11-13", "20:00", "22:00")[0]] }), NOW).error, "invalid_avail");   // 1개
});

test("수·일 18:30~22:00 불가 — 화면과 서버가 같은 표를 보고, 경계를 같이 막는다(§9.91.2)", () => {
  const LI = require("../lesson-intake.cjs");
  assert.deepEqual(LI.BLOCKED.map((b) => ({ ...b })), [{ day: "wed", from: "18:30", to: "22:00" }, { day: "sun", from: "18:30", to: "22:00" }]);
  assert.deepEqual(AI.BLOCKED, { 0: [18 * 60 + 30, 22 * 60], 3: [18 * 60 + 30, 22 * 60] });
  for (const date of AI.weekDates(NOW).slice(1)) {
    const dow = new Date(date + "T00:00:00Z").getUTCDay();
    const choices = AI.startChoices(date, NOW);
    if (dow === 0 || dow === 3) {
      assert.equal(choices.length, 19, date);     // 0~17시 + 22시 (18·19·20·21시 시작은 18:30~22:00에 걸림)
      assert.equal(choices.includes(17 * 60), true, date + " 17시");
      for (const h of [18, 19, 20, 21]) assert.equal(choices.includes(h * 60), false, `${date} ${h}시`);
      assert.equal(choices.includes(22 * 60), true, date + " 22시");
      assert.deepEqual(AI.endChoices(17 * 60, date), [18 * 60], date + " 17시 끝");
      assert.deepEqual(AI.endChoices(22 * 60, date), [23 * 60, 23 * 60 + 59], date + " 22시 끝");
    } else {
      assert.equal(choices.length, 23, date);     // 0시부터 22시까지 전부
    }
  }
  const ok = (date, s, e) => LT.parseV2(base({ availWindows: AI.toWindows([{ date: "2026-11-12", s: 10 * 60, e: 12 * 60 }, { date, s, e }]) }), NOW);
  for (const date of ["2026-11-11", "2026-11-15"]) {
    assert.equal(ok(date, 18 * 60, 19 * 60).error, "blocked_time", `${date} 18:00~19:00`);
    assert.equal(ok(date, 18 * 60 + 30, 20 * 60).error, "blocked_time", `${date} 18:30~20:00`);
    assert.equal(ok(date, 21 * 60, 22 * 60).error, "blocked_time", `${date} 21:00~22:00`);
    assert.equal(ok(date, 21 * 60 + 30, 22 * 60 + 30).error, "blocked_time", `${date} 21:30~22:30`);
    assert.equal(ok(date, 17 * 60 + 30, 18 * 60 + 30).error, undefined, `${date} 17:30~18:30 맞닿음 허용`);
    assert.equal(ok(date, 22 * 60, 23 * 60 + 30).error, undefined, `${date} 22:00~23:30 맞닿음 허용`);
  }
  // 반 이름 · 옛 시각을 못 박는 글이 없고, 수·일 18:30~22:00 불가와 바라는 시간 안내를 적는다
  assert.doesNotMatch(HTML, /오전반|오후반|저녁반|오후 6시|부터 8시까지/);
  assert.ok(HTML.includes("수요일과 일요일 18:30~22:00은 고를 수 없어요"));
  assert.ok(HTML.includes("고른 시간은 바라는 시간이에요. 여는 시간은 디스코드에서 알려 드려요"));
});

test("크리스탈 — DB 제약에 없는 값이라 best_tier 는 비우고 tier_note 에 적는다 · 알림에는 크리스탈로 보인다", () => {
  const f = LT.parseV2(base({ bestTier: "크리스탈", avgDamage: 250, damageBasis: "ranked" }), NOW).fields;
  assert.equal(f.best_tier, null); assert.equal(f.tier_note, "크리스탈"); assert.equal(LT.tierOf(f), "크리스탈");
  assert.match(LT.confirmedLine({ id: 1, ...f }), /티어 크리스탈 · 평균 딜 250\(경쟁전\)/);
  const d = LT.parseV2(base({ bestTier: "다이아" }), NOW).fields;
  assert.equal(d.best_tier, "다이아"); assert.ok(!("tier_note" in d), "다른 티어는 메모를 건드리지 않는다");
  assert.equal(LT.tierOf({ best_tier: "다이아", tier_note: "크리스탈" }), "다이아", "다시 고른 티어가 먼저");
  assert.equal(LT.tierOf({ best_tier: null, tier_note: null }), null);
  // 이미 적힌 메모 — 지우지 않고 잇는다 · 두 번 적지 않는다 · 40자 안
  assert.equal(LT.joinTierNote("지난 시즌 기록 없음", "크리스탈"), "지난 시즌 기록 없음 · 크리스탈");
  assert.equal(LT.joinTierNote("크리스탈", "크리스탈"), "크리스탈"); assert.equal(LT.joinTierNote(null, "크리스탈"), "크리스탈");
  const long = LT.joinTierNote("가".repeat(40), "크리스탈"); assert.ok(long.length <= 40 && long.endsWith(" · 크리스탈"));
  const sql = fs.readFileSync(path.join(ROOT, "supabase_admin_panel.sql"), "utf8"), ok = sql.match(/chk_consults_best_tier\s+check \(best_tier is null or best_tier in \(([^)]*)\)/)[1];
  for (const t of LT.TIERS) { const v = LT.parseV2(base({ bestTier: t }), NOW).fields.best_tier; assert.ok(v === null || ok.includes("'" + v + "'"), t); }
});

test("「이미 배우고 있어요」 — 표시만 보내고, 화면은 명부에 있는지 말하지 않는다", () => {
  assert.ok(HTML.includes("<span>이미 배우고 있어요</span>") && HTML.includes("returning: returningEl.checked"));
  assert.ok(HTML.includes('trainer: "", returning') && !HTML.includes('name="trainer"'), "트레이너를 고르거나 적는 칸이 없다");
  assert.ok(!HTML.includes("원하는 트레이너") && HTML.includes("받았어요. 확인하고 알려 드릴게요"));
  assert.doesNotMatch(HTML.slice(HTML.indexOf("form.addEventListener(\"submit\"")), /명부에|등록된 수강생|이미 등록/);
});

test("끝난 할인 — 코드가 붙은 주소로 온 분에게만 보이고 정가로 그대로 신청된다", () => {
  assert.ok(HTML.includes('<div class="sec" id="discountSec" hidden>') && !/placeholder="예: SHORTS10"/.test(HTML));
  const auto = HTML.slice(HTML.indexOf("(function autoCode(){"), HTML.indexOf("})();", HTML.indexOf("(function autoCode(){")));
  assert.ok(auto.indexOf("if (!c) return;") < auto.indexOf('getElementById("discountSec").hidden = false'));
  assert.ok(HTML.includes('"끝난 할인이에요") + ". 신청은 정가로 그대로 할 수 있어요"'));
});

test("KST 날짜 — UTC 자정 근처에서도 KST 오늘", () => {
  const ms = Date.parse("2026-11-10T16:30:00Z");   // KST 11/11 01:30
  assert.equal(AI.kstClock(ms).today, "2026-11-11");
  assert.equal(AI.weekDates(ms)[0], "2026-11-11");
  assert.equal(AI.startChoices("2026-11-11", ms)[0], 2 * 60);
  assert.equal(new Date(ms + KST).toISOString().slice(0, 10), "2026-11-11");
});

test("apply.html 이 v2 칸 이름으로 보내고 서버 오류 키를 다 안다", () => {
  const html = HTML;
  for (const k of ["bestTier", "avgDamage", "damageBasis", "playSlots", "availWindows", "friendRequested", 'name="discord"', 'name="phone"']) assert.ok(html.includes(k), k);
  for (const k of ["discord_required", "invalid_discord", "invalid_tier", "invalid_damage", "invalid_play_slots", "invalid_avail"]) assert.ok(html.includes(k + ":"), k);
  assert.ok(SRC.length > 1000 && typeof AI.toWindows === "function");
  for (const d of AI.DAYS) assert.ok(html.includes(`name="playDay" value="${d}"`), d);
  for (const t of AI.TIERS) assert.ok(html.includes(`name="tierPick" value="${t}"`), t);
});

test("입금자명 = 서버가 준 depositorName 그대로 · 7일 환불 확정 문장(#673)", () => {
  assert.ok(HTML.includes("depositor, memo"), "보내는 칸 depositor");
  assert.ok(HTML.includes("d.depositorName"), "응답 depositorName 을 읽는다");
  assert.ok(!HTML.includes("depositorTag"), "화면에서 따로 만들지 않는다");
  assert.ok(HTML.includes("신청 뒤 7일 안에 일정을 맞추지 못하면 20,000원을 전액 환불해요"));
  const doc = fs.readFileSync(path.join(ROOT, "docs/trainer-portal-api.md"), "utf8");
  assert.ok(doc.includes("신청 뒤 7일 안에 일정을 맞추지 못하면 20,000원을 전액 환불해요"), "계약 문장과 같다");
});

test("서버 사람 문구 = 화면 문구표(디코 두 줄) · 모르는 코드는 코드 글자 대신 문구", () => {
  for (const [k, v] of Object.entries(LT.ERROR_TEXT)) assert.ok(HTML.includes(`${k}: "${v}"`), k);
  assert.ok(!/ERRORS\[d\.error\] \|\| d\.error/.test(HTML), "코드 글자를 그대로 보여 주는 길이 없다");
  assert.ok(HTML.includes("d.contact"), "완료 화면이 응답 contact 를 읽는다");
});
