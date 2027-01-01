// node --test scripts/group-mix.test.cjs — 붙은 그룹 레슨 칸의 완료 · 고치기 · 취소 · 되살리기를 마음대로 섞어도 회차 합이 맞는가(계약 §9.91.5 · 2026-12-30 검토 「나」 「자」)
//   진짜 라우트를 돈다. 무엇을 누르든 그때마다 살아 있는 칸들의 판수와 길이를 합쳐 다시 센 값 = 실제로 빠진 합 이어야 한다.
//   옛 규칙 · 새 규칙 · 섞인 분 · 1시간부터 4시간 칸 · 두 칸과 세 칸 · 저장 실패와 끊긴 답까지. MIX_RUNS · MIX_SEED 로 더 돌린다. 값은 전부 가짜다.
"use strict";
require("../lesson-rules.js").NEW_FOR_LESSONS = true;   // 1월 9일 새 규칙 셈을 본다 — 운영은 꺼져 있다(레슨 회차를 새로 안 판다 · scripts/lesson-old-rule.test.cjs)
const test = require("node:test");
const assert = require("node:assert/strict");
const { up, closeAll, at, DAY, T, S } = require("./group-routes-world.cjs");
const { deduct } = require("../voucher-rules.cjs");
const { voidRef, voidState } = require("../ops-status.cjs");
test.after(closeAll);
const RUNS = Number(process.env.MIX_RUNS || 400), SEED = Number(process.env.MIX_SEED || 20261230);
const SHAPES = [[120, 120], [180, 60], [60, 180], [60, 60], [120, 60], [60, 120], [90, 90], [30, 30], [240], [180], [60, 60, 60], [120, 120, 120], [180, 180], [60, 30, 30]];

function dice(seed) { let x = seed >>> 0 || 1; const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32; }; r(); r();
  return { r, pick: (a) => a[Math.floor(r() * a.length)] }; }
const newPack = (w, size) => { w.db.lesson_enrollments.push({ id: 190, student_id: S, trainer_id: T, games_total: size, bonus_games: 0, status: "active", started_on: DAY, created_at: "2027-01-09T03:00:00Z" });
  w.db.admin_audit.push({ id: 1, action: "voucher.paid_on", target: "lesson_enrollments:190", detail: { date: "2027-01-09" } }); };

async function run(seed) {
  const { r, pick } = dice(seed), shape = pick(SHAPES), kind = pick(["old", "new", "mixed"]);
  let h = 8; const slots = shape.map((min, i) => { const s = { id: i + 1, slot_start: new Date(Date.parse(at(8)) + (h - 8) * 3600_000).toISOString(), duration_min: min }; h += min / 60; return s; });
  const w = await up({ slots, bookings: slots.map((s) => ({ id: 20 + s.id, slot_id: s.id })), enroll: kind === "new" ? [] : [{ size: kind === "old" ? 200 : pick([1, 3, 6]), paid: "2026-12-01" }], wait: 0,
    wrap: (d) => { const real = d.sbInsertMany; d.sbInsertMany = async (t, rows) => { const f = hit.next; hit.next = null; if (f === "down") throw new Error("down"); const out = await real(t, rows); if (f === "lost") throw new Error("answer lost"); return out; }; } });
  if (kind !== "old") newPack(w, 200);
  const cells = shape.map((min, i) => ({ booking: 21 + i, min, n: null, id: null, done: false, on: false }));
  const log = [`씨앗 ${seed} ${kind} ${shape.join("+")}`], stats = { ops: 0, swapped: 0, refused: 0, broken: 0 };
  const rows = () => w.db.lesson_sessions, row = (id) => rows().find((x) => x.id === id);
  const alive = () => { const { voided } = voidState(rows()); return rows().filter((x) => x.games > 0 && !voidRef(x) && !voided.has(x.id)); };
  const metas = () => { const m = new Map(); for (const a of w.db.admin_audit) if (a.action === "group.session") m.set(Number(a.target.split(":")[1]), a.detail); return m; };

  let pairMust = false;
  const check = () => {
    const live = alive(), meta = metas(), on = cells.filter((c) => c.on), why = () => `${log.join(" / ")}\n${JSON.stringify(live.map((x) => [x.id, x.games, meta.get(x.id)]))}`;
    assert.equal(live.length, on.length, `칸마다 줄 하나: ${why()}`);
    for (const c of on) {                                                   // 줄의 표시 = 지금까지 누른 것
      const mine = live.filter((x) => meta.get(x.id)?.booking_ids.includes(c.booking)); assert.equal(mine.length, 1, why());
      const m = meta.get(mine[0].id); c.id = mine[0].id; c.rule = m.rule; c.link = m.pair_with || [];
      assert.deepEqual([m.minutes, m.matches ?? null, m.games, m.from_old + m.from_new], [c.min, c.n, mine[0].games, mine[0].games], why());
    }
    // 한 수업 = 짝이 적힌 두 칸. 둘째 칸을 완료할 때 예약과 기록이 모두 합쳐 4시간까지였으면 언제나 한 수업이다
    const left = new Set(on); let want = 0;
    for (const c of on) {
      if (!left.delete(c)) continue;
      const mate = [...left].find((x) => x.link.includes(c.booking) || c.link.includes(x.booking));
      if (mate) left.delete(mate);
      if (pairMust && on.length === 2) assert.ok(mate, `짝을 잃었다: ${why()}`);
      const all = mate ? [c, mate] : [c]; assert.ok(all.every((x) => x.rule === c.rule), `한 수업에 규칙 둘: ${why()}`);
      want += deduct({ rule: c.rule, minutes: all.reduce((n, x) => n + x.min, 0), matches: all.reduce((n, x) => n + (x.n || 0), 0) || null }).games;
    }
    assert.equal(w.spent(), want, `빠진 합 ≠ 다시 센 값: ${why()}`);
  };
  const press = async (name, path, body) => {
    const f = hit.next = r() < 0.06 ? pick(["down", "lost"]) : null, before = rows().length, sum = w.spent();
    const out = await w.call(T, path, "POST", body), used = f && !hit.next; hit.next = null;
    log.push(`${name}=${out.status}${out.json?.error?.code || ""}${used ? `(${f})` : ""}`); stats.ops++;
    if (out.status !== 200) { stats.refused++; assert.deepEqual([rows().length, w.spent()], [before, sum], `거절인데 줄이 바뀌었다: ${log.join(" / ")}`); }
    if (used) stats.broken++;
    if (out.json?.pairChanged || out.json?.recorded?.pairChanged) stats.swapped++;
    if (out.status === 503) assert.ok(used, log.join(" / "));
    return out;
  };

  for (let k = 0; k < cells.length + 7; k++) {
    const c = pick(cells), i = cells.indexOf(c) + 1;
    if (!c.done) {
      const n = c.min && kind === "new" && r() < 0.2 ? null : pick([1, 2, 3, 5, 9, 12]);
      const out = await press(`완료#${i} ${n}판`, `/bookings/${w.B(c.booking)}/complete`, n == null ? {} : { games: n });
      if (out.status === 200) { c.done = c.on = true; c.n = n; if (cells.length === 2 && cells.every((x) => x.done)) pairMust = shape[0] + shape[1] <= 240 && cells[0].min + cells[1].min <= 240; }
    } else if (!c.on) {
      const out = await press(`되살리기#${i}`, `/lessons/${w.SE(c.id)}/restore`, {});
      if (out.status === 200) c.on = true; else assert.equal(out.status, 503, log.join(" / "));
    } else if (r() < 0.3) {
      const out = await press(`취소#${i}`, `/lessons/${w.SE(c.id)}/cancel`, { reason: "시험" });
      if (out.status === 200) c.on = false; else assert.equal(out.status, 503, log.join(" / "));
    } else {
      const min = r() < 0.25 ? pick([60, 90, 120, 180, 240]) : null, day = r() < 0.15 ? new Date(Date.parse(DAY) - pick([1, 3]) * 86400_000).toISOString().slice(0, 10) : null, to = min || !day ? pick([1, 2, 3, 5, 8, 9]) : null;
      const out = await press(`고치기#${i} ${to ?? "-"}판 ${min ?? "-"}분 ${day ? "날짜" : ""}`, `/lessons/${w.SE(c.id)}/correct`, { ...(to ? { games: to } : {}), ...(min ? { durationMin: min } : {}), ...(day ? { playedAt: day } : {}), reason: "시험" });
      if (out.status === 200) { if (to && !(to === row(c.id).games && to !== c.n && !min)) c.n = to; if (min) c.min = min; }   // 옛 앱은 판수 칸에 빠진 P 를 채워 보낸다 — 그 값은 안 고친 것
    }
    check();
    // 고쳐서 새 줄로 바뀐 옛 줄은 되살아나지 않는다 — 있으면 하나 눌러 본다
    const { voided } = voidState(rows()), dead = rows().filter((x) => voided.has(x.id) && !cells.some((y) => y.id === x.id));
    if (dead.length && r() < 0.3) { const x = pick(dead), sum = w.spent(), out = await w.call(T, `/lessons/${w.SE(x.id)}/restore`, "POST", {}); log.push(`옛 줄 되살리기=${out.status}`);
      assert.deepEqual([out.status, out.json.error.code, w.spent()], [409, "replaced", sum], log.join(" / ")); check(); }
  }
  closeAll();
  return stats;
}
const hit = { next: null };

test(`붙은 칸을 ${RUNS}번 섞기 — 틀린 것 0`, async () => {
  const e = console.error, l = console.log; console.error = console.log = () => {};
  const all = { ops: 0, swapped: 0, refused: 0, broken: 0 };
  try { for (let i = 0; i < RUNS; i++) { const s = await run(SEED + i * 7919); for (const k of Object.keys(all)) all[k] += s[k]; } } finally { console.error = e; console.log = l; }
  assert.ok(all.ops > RUNS * 7 && all.swapped > RUNS / 10 && all.broken > RUNS / 10, JSON.stringify(all));       // 정말로 섞였는지
  console.log(`섞기 ${RUNS}번 · 누른 것 ${all.ops} · 다른 칸도 바뀐 것 ${all.swapped} · 거절 ${all.refused} · 실패나 끊김 ${all.broken}`);
});
