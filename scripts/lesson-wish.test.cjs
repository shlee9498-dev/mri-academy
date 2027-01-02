"use strict";
// node --test scripts/lesson-wish.test.cjs — 원하는 시간 남기기(계약 trainer-portal-api §9.91.3) · 가짜 값
const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../lesson-wish.cjs");
const { RECEIVED_TEXT } = require("../lesson-intake.cjs");

const body = (over = {}) => ({ wishes: [{ day: "tue", start: "20:00" }], durationMin: 60, kind: "personal", ...over });
const err = (over) => W.readWish(body(over)).error;

test("본문 — 종류마다의 길이 · 30분 단위 · 5개까지 · 한마디 40자", () => {
  assert.equal(W.readWish(body()).text, "화 20:00 · 1시간 · 개인");
  assert.equal(W.readWish(body({ durationMin: 90, wishes: [{ day: "sat", start: "15:00" }, { day: "tue", start: "20:00" }, { day: "tue", start: "20:00" }], note: "  평일은\n늦게 " })).text,
    "화 20:00, 토 15:00 · 1시간 30분 · 개인 · 평일은 늦게");
  assert.equal(W.readWish(body({ kind: "group", durationMin: 240, wishes: [{ day: "mon", start: "20:00" }] })).text, "월 20:00 · 4시간 · 그룹");
  assert.equal(err({ kind: "group", durationMin: 60 }), "invalid_body");
  assert.equal(err({ kind: "personal", durationMin: 180 }), "invalid_body");
  assert.equal(err({ kind: "vip" }), "invalid_body");
  assert.equal(W.readWish(null).error, "invalid_body");
  assert.equal(err({ wishes: [] }), "invalid_wishes");
  assert.equal(err({ wishes: Array(6).fill({ day: "mon", start: "10:00" }) }), "invalid_wishes");
  for (const w of [{ day: "xyz", start: "10:00" }, { day: "mon", start: "10:15" }, { day: "mon", start: "08:30" }, { day: "mon", start: "23:30" }, { day: "mon", start: "1000" }, null]) assert.equal(err({ wishes: [w] }), "invalid_wishes");
  assert.equal(err({ note: "가".repeat(41) }), "note_too_long");
});

test("수·일 18:30~22:00 불가 — 1분이라도 걸치면 blocked_time, 맞닿는 시각은 허용(§9.91.2)", () => {
  for (const day of ["wed", "sun"]) {
    for (const start of ["18:00", "18:30", "19:30", "21:00", "21:30"]) assert.equal(err({ wishes: [{ day, start }] }), "blocked_time", `${day} ${start}`);
    for (const start of ["17:30", "22:00", "22:30"]) assert.equal(err({ wishes: [{ day, start }] }), undefined, `${day} ${start}`);
  }
  assert.equal(err({ wishes: [{ day: "wed", start: "15:00" }], kind: "group", durationMin: 240 }), "blocked_time");   // 15:00~19:00 → 18:30 걸침
  assert.equal(err({ wishes: [{ day: "wed", start: "14:30" }], kind: "group", durationMin: 240 }), undefined);        // 14:30~18:30 → 맞닿음 허용
});

test("화면을 보일 분 — 원장에게 배우는 분 · 처음부터 담당이 없던 분만", () => {
  const tr = (ids, closed = false) => ({ trainers: new Set(ids), closed });
  assert.equal(W.wishOpen(tr([4]), 4), true);
  assert.equal(W.wishOpen(tr([]), 4), true);
  assert.equal(W.wishOpen(tr([2]), 4), false);
  assert.equal(W.wishOpen(tr([], true), 4), false);          // 전에 배우던 분 · 원장이 아직 안 고름
  assert.equal(W.wishOpen(tr([4], true), 4), true);
  assert.equal(W.wishOpen(null, 4), false);
  assert.equal(W.wishOpen(tr([]), null), false);
});

// ── 라우트 — 가짜 앱 · 가짜 DB(활성 줄은 한 사람에 하나)
function harness({ student = { id: 7, name: "가짜이름", trainer_id: 4 }, enrollments = [], sessions = [], dm = async () => true, insertFails = false, env = {}, now } = {}) {
  const db = [], dms = [], logs = [], routes = {};
  let currentMs = Date.parse("2027-01-02T03:00:00Z");
  const clock = now || (() => currentMs);
  const stats = { inserts: 0, patches: 0 };
  const app = { get: (p, ...h) => { routes.GET = h; }, post: (p, ...h) => { routes.POST = h; } };
  W.mountLessonWish(app, {
    limit: () => (q, r, n) => n(),
    sbSelect: async (t, q) => {
      if (t === "staff") return [{ id: 4, name: "원장", active: true }];
      if (t === "students") return [student];
      if (t === "lesson_enrollments") return enrollments;
      if (t === "lesson_sessions") return sessions;
      return db.filter((r) => r.active && q.includes(`student_id=eq.${r.student_id}`))
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    },
    sbInsert: async (t, row) => {
      stats.inserts += 1;
      if (insertFails) throw Object.assign(new Error("x"), { status: 500 });
      assert.ok(!db.some((r) => r.active && r.student_id === row.student_id));
      const r = { id: db.length + 1, active: true, created_at: new Date(clock()).toISOString(), ...row };
      db.push(r);
      return r;
    },
    sbPatch: async (t, q, p) => {
      stats.patches += 1;
      const at = /superseded_at=eq\.([^&]+)/.exec(q);
      const hit = db.filter((r) => (at ? r.superseded_at === decodeURIComponent(at[1]) : r.active && q.includes(`student_id=eq.${r.student_id}`)));
      hit.forEach((r) => Object.assign(r, p));
      return hit;
    },
    portal: { fail: (res, code, c) => res.status(code).json({ error: { code: c } }), scrub: (x) => x, requireStudent: (q, r, n) => n() },
    dm: async (id, text) => { dms.push([id, text]); return dm(); }, ownerDiscordId: "900", env, now: clock,
    log: { log: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) },
  });
  const call = async (m, b, sub = student.id) => {
    const res = { code: 200, status(c) { res.code = c; return res; }, json(x) { res.body = x; return res; } };
    const h = routes[m];
    await h[h.length - 1]({ method: m, body: b, portal: { sub } }, res);
    return res;
  };
  return { call, db, dms, logs, stats, setNow: (iso) => { currentMs = Date.parse(iso); } };
}

test("평문 오너 DM 기본 OFF — 저장·조회는 100% 유지되고 구 평문 DM은 WISH_PLAIN_DM_ENABLED=1 일 때만 보낸다", async () => {
  assert.equal(W.isPlainDmEnabled({}), false);
  assert.equal(W.isPlainDmEnabled({ WISH_PLAIN_DM_ENABLED: "0" }), false);
  assert.equal(W.isPlainDmEnabled({ WISH_PLAIN_DM_ENABLED: "false" }), false);
  assert.equal(W.isPlainDmEnabled({ WISH_PLAIN_DM_ENABLED: "1" }), true);
  assert.equal(W.isPlainDmEnabled({ WISH_PLAIN_DM_ENABLED: " 1 " }), true);

  const text = "화 20:00 · 1시간 · 개인 · 평일 늦게";
  const off = harness();
  const rOff = await off.call("POST", body({ note: "평일 늦게" }));
  assert.equal(rOff.code, 200); assert.equal(rOff.body.message, RECEIVED_TEXT); assert.match(rOff.body.message, /^받았어요/);
  assert.equal(off.dms.length, 0);   // 기본 OFF: 구 평문 DM 억제
  assert.equal(off.db.length, 1); assert.equal(off.db[0].memo, text); assert.equal(off.db[0].trainer_id, 4); assert.deepEqual(off.db[0].slots, ["tue:night"]);
  const g = await off.call("GET"); assert.equal(g.body.mine.text, text); assert.equal(g.body.show, true);
  assert.deepEqual(g.body.blocked, [{ day: "wed", from: "18:30", to: "22:00" }, { day: "sun", from: "18:30", to: "22:00" }]);
  assert.ok(!/확정|잡혔|예약됐/.test(JSON.stringify(g.body) + rOff.body.message));     // 정해진 것처럼 읽히는 말 없음
  assert.ok(!off.logs.join("").includes("가짜이름") && !off.logs.join("").includes("평일"));

  const on = harness({ env: { WISH_PLAIN_DM_ENABLED: "1" } });
  const rOn = await on.call("POST", body({ note: "평일 늦게" }));
  assert.equal(rOn.code, 200);
  assert.equal(on.dms.length, 1); assert.equal(on.dms[0][0], "900");
  assert.ok(on.dms[0][1].includes(text)); assert.ok(on.dms[0][1].includes("예약은 아직이야"));
});

test("중복 POST 멱등 반환 — 동일 학생·동일 memo 미확정(open) 행이 있으면 중복 insert·patch·DM 없이 기존 행 반환", async () => {
  const h = harness({ env: { WISH_PLAIN_DM_ENABLED: "1" } });
  const r1 = await h.call("POST", body({ wishes: [{ day: "sat", start: "15:00" }, { day: "tue", start: "20:00" }], note: "평일 늦게" }));
  assert.equal(r1.code, 200);
  assert.equal(r1.body.deduplicated, undefined);
  assert.equal(h.db.length, 1);
  assert.equal(h.stats.inserts, 1);
  assert.equal(h.stats.patches, 1);
  assert.equal(h.dms.length, 1);
  const firstUpdatedAt = r1.body.mine.updatedAt;

  // 시각이 흐른 뒤 순서·공백만 다른 동일 내용 재전송 → 중복 insert/patch/DM 없이 기존 행 멱등 반환
  h.setNow("2027-01-02T03:05:00Z");
  const r2 = await h.call("POST", body({ wishes: [{ day: "tue", start: "20:00" }, { day: "sat", start: "15:00" }], note: "  평일  늦게 " }));
  assert.equal(r2.code, 200);
  assert.equal(r2.body.ok, true);
  assert.equal(r2.body.deduplicated, true);
  assert.equal(r2.body.message, RECEIVED_TEXT);
  assert.equal(r2.body.mine.text, r1.body.mine.text);
  assert.equal(r2.body.mine.updatedAt, firstUpdatedAt);
  assert.equal(h.db.length, 1);
  assert.equal(h.db[0].active, true);
  assert.equal(h.stats.inserts, 1);
  assert.equal(h.stats.patches, 1);
  assert.equal(h.dms.length, 1);
  assert.ok(!h.logs.join("").includes("가짜이름") && !h.logs.join("").includes("평일"));

  // 기존 행이 확정 마감(active=false)된 뒤 같은 memo 로 다시 남기면 새 open 행으로 정상 등록된다
  h.db[0].active = false;
  h.setNow("2027-01-02T04:00:00Z");
  const r3 = await h.call("POST", body({ wishes: [{ day: "tue", start: "20:00" }, { day: "sat", start: "15:00" }], note: "평일 늦게" }));
  assert.equal(r3.code, 200);
  assert.equal(r3.body.deduplicated, undefined);
  assert.equal(h.db.length, 2);
  assert.equal(h.stats.inserts, 2);
  assert.equal(h.db.filter((x) => x.active).length, 1);
  assert.equal(r3.body.mine.updatedAt, "2027-01-02T04:00:00.000Z");
});

test("다시 남기면 지난 글은 기록으로 · DM 이 실패해도 저장은 남는다 · 저장이 실패하면 지난 글을 되살리고 503 · DM 없음", async () => {
  const h = harness({ dm: async () => false, env: { WISH_PLAIN_DM_ENABLED: "1" } });
  await h.call("POST", body()); const r = await h.call("POST", body({ durationMin: 120 }));
  assert.equal(r.code, 200); assert.equal(h.db.length, 2); assert.equal(h.db.filter((x) => x.active).length, 1); assert.equal(h.db.find((x) => x.active).memo, "화 20:00 · 2시간 · 개인");
  const f = harness({ insertFails: true, env: { WISH_PLAIN_DM_ENABLED: "1" } }); f.db.push({ student_id: 7, active: true, memo: "지난 글", trainer_id: 4 });
  const e = await f.call("POST", body());
  assert.equal(e.code, 503); assert.equal(f.dms.length, 0); assert.equal(f.db[0].active, true);
});

test("수·일 18:30~22:00은 400 blocked_time · 담당이 다른 분은 409 · 처음부터 담당이 없던 분은 된다", async () => {
  const b = await harness().call("POST", body({ wishes: [{ day: "sun", start: "19:00" }] }));
  assert.equal(b.code, 400); assert.equal(b.body.error.code, "blocked_time");
  const ok = await harness().call("POST", body({ wishes: [{ day: "sun", start: "22:00" }] }));
  assert.equal(ok.code, 200);
  const h = harness({ student: { id: 7, trainer_id: 2 } });
  assert.equal((await h.call("POST", body())).code, 409); assert.equal(h.db.length, 0); assert.equal((await h.call("GET")).body.show, false);
  assert.equal((await harness({ student: { id: 7, trainer_id: null } }).call("POST", body())).code, 200);
});
