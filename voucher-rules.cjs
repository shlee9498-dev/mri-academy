"use strict";
// ═══════════════ 산 P 묶음 · 그룹 레슨 차감 · 이용 기간 (계약 trainer-portal-api §9.91.5 · 2026-12-30 오너 확정) ═══════════════
//   lesson_sessions.games 는 **빠진 P** 다(남은 P DB 함수 · 정산 · 화면이 모두 읽는다 — 뜻을 바꾸지 않는다).
//   트레이너가 적은 판수는 admin_audit 에 적은 그대로 남긴다. DB 칸 · 함수를 더하지 않는다.
//     group.matches   (slot_bookings:<id> · students:<id>)  적은 판수 — P 를 빼기 **전에** 저장한다. 못 남기면 빼지 않는다
//     group.session   (lesson_sessions:<id>)                그 수업의 판수 · 규칙 · 길이 · 빠진 P · 전에 산 P / 새로 산 P 몫
//     voucher.paid_on (lesson_enrollments:<id>)             원장이 바로잡은 결제일
//     voucher.ends_on (lesson_enrollments:<id>)             원장이 미룬 끝나는 날
//   쓰는 순서: 전에 산 P(기간 없음) → 끝나는 날이 이른 것. 전에 산 P 가 1P 라도 남아 있으면 그 수업은 통째로 전에 산 규칙 —
//   길이별 최대가 새 규칙의 P 와 같아서 이쪽이 언제나 덜 빠지거나 같다.
const R = require("./lesson-rules.js");
const { groupGamesForMinutes } = require("./lesson-lengths.cjs");
const { isClosedId, CLOSED } = require("./closed-trainers.cjs");

const PER_MATCH = "per_match", BY_LENGTH = "by_length";
const LIVE = ["active", "done", "paused"];                       // §41 portal_remaining_for_trainer 와 같은 상태 목록
const HELD = ["booked", "pending_review", "no_show"];
const VOID_RE = /^void:(\d+)(:rev)?$/;
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);
const num = (v) => Number(v || 0);

// 빠질 P. minutes 를 모르면(옛 앱이 바로 적은 수업) 최대를 정할 수 없어 적은 판수 그대로.
//   반환 { ok, games, cap, unknownLength } | { ok:false, code:"games_required" }
function deduct({ rule, minutes, matches }) {
  const cap = groupGamesForMinutes(minutes);
  const has = Number.isInteger(matches) && matches > 0;
  if (rule === BY_LENGTH && cap != null) return { ok: true, games: cap, cap, unknownLength: false };
  if (!has) return { ok: false, code: "games_required" };
  return { ok: true, games: cap == null ? matches : Math.min(matches, cap), cap: cap ?? null, unknownLength: cap == null };
}

// 한 트레이너 쪽 묶음에서 쓴 것을 날짜 순으로 뺀다.
//   packs: [{ id, size, paidOn, endsOn, old }] · uses: [{ on, games }](음수 = 돌려준 P) → { packs:[…left], debt }
//   기간이 끝난 묶음은 그 뒤의 수업이 쓰지 못한다 — 다음 묶음이 빠지고 남은 것은 그대로 남는다(지우지 않는다).
function drain(packs, uses) {
  const list = packs.map((p) => ({ ...p, left: num(p.size) }))
    .sort((a, b) => (a.old === b.old ? 0 : a.old ? -1 : 1) || String(a.endsOn || "9999").localeCompare(String(b.endsOn || "9999")) || num(a.id) - num(b.id));
  let back = -uses.reduce((n, u) => n + Math.min(0, num(u.games)), 0);
  const spend = uses.filter((u) => num(u.games) > 0).map((u) => ({ on: String(u.on || ""), games: num(u.games) }))
    .sort((a, b) => a.on.localeCompare(b.on));
  for (let i = spend.length - 1; i >= 0 && back > 0; i--) {        // 돌려준 P 는 가장 최근에 쓴 것부터 되돌린다
    const n = Math.min(back, spend[i].games); spend[i].games -= n; back -= n;
  }
  let debt = 0;
  for (const u of spend) {
    let need = u.games;
    for (const p of list) {
      if (!need) break;
      if (p.endsOn && p.endsOn < u.on) continue;
      const n = Math.min(need, p.left); p.left -= n; need -= n;
    }
    debt += need;
  }
  if (back > 0) {                                                 // 쓴 것보다 더 돌려줬다(보상) — 빚부터 갚고 남으면 기간 없는 P
    const n = Math.min(back, debt); debt -= n; back -= n;
    if (back > 0) list.unshift({ id: 0, size: back, paidOn: null, endsOn: null, old: false, bonus: true, left: back });
  }
  return { packs: list, debt };
}

// 그 수업에 쓰일 규칙. own = 그 트레이너 쪽 · closed = 새로 안 받는 트레이너 쪽들(담당이 바뀌어도 산 때를 따른다)
function ruleOf(own, closed, today) {
  const decide = (s) => {
    if (s.packs.some((p) => p.old && p.left > 0)) return PER_MATCH;
    if (s.packs.some((p) => !p.old && !p.bonus)) return BY_LENGTH;
    return s.packs.some((p) => p.old) ? PER_MATCH : null;         // 전에 산 P 를 다 쓰고 새로 산 것이 없다
  };
  const mine = decide(own);
  if (mine) return mine;
  const from = (closed || []).map(decide).filter(Boolean);
  if (from.length) return from.includes(PER_MATCH) ? PER_MATCH : BY_LENGTH;
  return R.isNewRule(today) ? BY_LENGTH : PER_MATCH;              // 산 적이 없다 — 지금 사면 붙는 규칙
}

const usable = (side, on) => side.packs.reduce((n, p) => n + (p.endsOn && p.endsOn < on ? 0 : p.left), 0) - side.debt;

// 앱에 보일 기간별 목록(GET /summary lesson.periods) — 끝나는 날이 같은 것은 한 줄.
//   모자란 P(빚)는 아직 쓸 수 있는 것에서만 뺀다 — 끝난 P 는 그대로 보이고, 끝나지 않은 줄의 합 = 앱의 남은 P(음수면 0줄)
function periodsOf(sides, today) {
  const by = new Map();
  for (const s of sides) {
    let debt = s.debt;
    for (const p of s.packs) {
      const n = p.endsOn && p.endsOn < today ? 0 : Math.min(debt, p.left); debt -= n;
      if (p.left - n > 0) by.set(p.endsOn || "", (by.get(p.endsOn || "") || 0) + p.left - n);
    }
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, remaining]) => ({ remaining, endsOn: k || null, ended: !!k && k < today }));
}

function voucherRules({ sbSelect, sbInsert, now = Date.now }) {
  const today = () => R.kstToday(now());

  // 등록 줄마다 결제한 날 — 원장이 바로잡은 날 → 입금 알림의 날 → 결제 기록의 날 → 신청에 적힌 날 → 모름(전에 산 것으로 치고 표시만)
  async function packsOf(enrolls) {
    const later = enrolls.filter((e) => kstDate(e.created_at) >= R.NEW_RULES_FROM);   // 기준일 전에 등록된 것은 볼 것도 없이 전에 산 것
    const ids = later.map((e) => Number(e.id));
    const pay = new Map(), req = new Map(), alert = new Map(), fixed = new Map(), ends = new Map();
    if (ids.length) {
      const inIds = ids.join(",");
      const targets = ids.map((id) => `"lesson_enrollments:${id}"`).join(",");
      const [ps, rs, au] = await Promise.all([
        sbSelect("payments", `select=lesson_enrollment_id,paid_at,voided_at&lesson_enrollment_id=in.(${inIds})`),
        sbSelect("payment_requests", `select=id,lesson_enrollment_id,paid_on&lesson_enrollment_id=in.(${inIds})`),
        sbSelect("admin_audit", `select=id,action,target,detail&action=in.(voucher.paid_on,voucher.ends_on)&target=in.(${targets})&order=id.asc`),
      ]);
      for (const p of ps) if (!p.voided_at && p.paid_at) { const k = Number(p.lesson_enrollment_id); if (!pay.has(k) || p.paid_at < pay.get(k)) pay.set(k, String(p.paid_at).slice(0, 10)); }
      for (const r of rs) req.set(Number(r.lesson_enrollment_id), r);
      for (const a of au) { const k = Number(String(a.target).split(":")[1]); (a.action === "voucher.paid_on" ? fixed : ends).set(k, a.detail?.date ?? null); }
      const rids = rs.map((r) => Number(r.id));
      if (rids.length) for (const b of await sbSelect("bank_alerts",
        `select=match_ref,occurred_at,posted_at,received_at&match_kind=eq.payment_request&direction=eq.in&match_ref=in.(${rids.join(",")})`)) {
        const at = b.occurred_at || b.posted_at || b.received_at;
        if (at) alert.set(Number(b.match_ref), kstDate(at));
      }
    }
    return enrolls.map((e) => {
      const id = Number(e.id), r = req.get(id);
      const isLater = ids.includes(id);
      const [paidOn, from] = !isLater ? [null, "before"]
        : fixed.get(id) ? [fixed.get(id), "owner"]
        : r && alert.has(Number(r.id)) ? [alert.get(Number(r.id)), "bank_alert"]
        : pay.has(id) ? [pay.get(id), "payment"]
        : r?.paid_on ? [String(r.paid_on).slice(0, 10), "request"] : [null, "unknown"];
      const old = !R.isNewRule(paidOn), base = R.endsOn(paidOn), moved = ends.get(id);
      return { id, trainerId: e.trainer_id == null ? null : Number(e.trainer_id), size: num(e.games_total), paidOn, paidFrom: from,
               old, endsOn: old ? null : moved > base ? moved : base, extended: !old && moved > base };   // 결제일을 뒤로 고쳐 6개월이 미룬 날을 넘으면 6개월
    });
  }

  // 한 수강생의 트레이너별 묶음 — §41 과 같은 줄을 읽는다(합이 §41 과 같다)
  async function load(studentId) {
    const sid = Number(studentId);
    const [stu, enr, ses, held] = await Promise.all([
      sbSelect("students", `select=trainer_id,carry_games&id=eq.${sid}`),
      sbSelect("lesson_enrollments", `select=id,trainer_id,games_total,created_at&student_id=eq.${sid}&status=in.(${LIVE.join(",")})`),
      sbSelect("lesson_sessions", `select=id,trainer_id,played_at,games,created_by&student_id=eq.${sid}`),
      sbSelect("slot_bookings", `select=games_held,trainer_slots(trainer_id,slot_start)&student_id=eq.${sid}&status=in.(${HELD.join(",")})`),
    ]);
    const packs = await packsOf(enr);
    const carry = num(stu[0]?.carry_games), home = stu[0]?.trainer_id == null ? null : Number(stu[0].trainer_id);
    if (carry) packs.push({ id: -1, trainerId: home, size: carry, paidOn: null, paidFrom: "carry", old: true, endsOn: null });
    // 취소 표시(void:<id>)와 그 짝은 서로 지운다 — 날짜 순으로 뺄 때 돌려준 P 로 세지 않게
    const net = new Map(ses.map((s) => [Number(s.id), { on: s.played_at, games: num(s.games), t: s.trainer_id }]));
    for (const s of ses) {
      const m = VOID_RE.exec(String(s.created_by || "")); const base = m && net.get(Number(m[1]));
      if (base) { base.games += num(s.games); net.delete(Number(s.id)); }
    }
    const uses = [...net.values(), ...held.filter((h) => num(h.games_held)).map((h) => ({
      on: h.trainer_slots?.slot_start ? kstDate(h.trainer_slots.slot_start) : today(), games: num(h.games_held), t: h.trainer_slots?.trainer_id }))];
    const key = (t) => (t == null ? null : Number(t));
    const sides = new Map();
    for (const t of new Set([...packs.map((p) => p.trainerId), ...uses.map((u) => key(u.t))]))
      sides.set(t, drain(packs.filter((p) => p.trainerId === t), uses.filter((u) => key(u.t) === t)));
    return sides;
  }

  const EMPTY = () => ({ packs: [], debt: 0 });
  const ruleIn = (sides, trainerId) => ruleOf(sides.get(Number(trainerId)) || EMPTY(),
    isClosedId(trainerId) ? [] : CLOSED.map((c) => sides.get(c.id)).filter(Boolean), today());

  // 그룹 레슨 한 건 — 아무것도 쓰지 않는다(미리보기와 실제가 같은 함수). 읽기 실패는 던진다(P 를 어림해서 빼지 않는다).
  //   rule · already = 붙은 두 칸의 둘째 — 첫 칸 때 정한 규칙으로 합쳐 세고, 이미 빠진 P 를 뺀 나머지만
  async function plan({ studentId, trainerId, minutes = null, matches = null, rule: fixed = null, already = 0 }) {
    const sides = await load(studentId);
    const own = sides.get(Number(trainerId)) || EMPTY();
    const rule = fixed || ruleIn(sides, trainerId);
    const d = deduct({ rule, minutes, matches });
    if (d.ok && already) d.games = Math.max(0, d.games - already);
    const oldLeft = own.packs.filter((p) => p.old).reduce((n, p) => n + p.left, 0);
    const remaining = own.packs.reduce((n, p) => n + p.left, 0) - own.debt;
    const base = { rule, minutes, matches, cap: groupGamesForMinutes(minutes) ?? null, remaining };
    if (!d.ok) return { ...base, ok: false, code: d.code };
    const fromOld = Math.min(d.games, oldLeft);
    return { ...base, ok: true, games: d.games, unknownLength: d.unknownLength, fromOld, fromNew: d.games - fromOld };
  }
  const detailOf = (p, extra) => ({ matches: p.matches, games: p.games, rule: p.rule, minutes: p.minutes, cap: p.cap,
    from_old: p.fromOld, from_new: p.fromNew, rules_from: R.NEW_RULES_FROM, ...(p.unknownLength ? { unknown_length: true } : {}), ...extra });
  const actor = (staff) => ({ actor_id: staff?.id == null ? "system" : `staff:${staff.id}`, actor_name: staff?.name || "자동" });
  // P 를 빼기 전에 부른다 — 실패하면 던지고, 부른 쪽은 빼지 않는다
  const saveMatches = (p, { target, staff, ...extra }) => sbInsert("admin_audit", { ...actor(staff), action: "group.matches", target, detail: detailOf(p, extra) });
  // P 를 뺀 뒤 그 수업 줄에 붙인다 — 한 번 더 해 보고, 그래도 안 되면 기록만(판수는 위에 이미 남아 있다)
  async function linkSession(p, sessionId, { staff, ...extra }) {
    if (!sessionId) return false;
    const row = { ...actor(staff), action: "group.session", target: `lesson_sessions:${Number(sessionId)}`, detail: detailOf(p, extra) };
    for (let i = 0; i < 2; i++) {
      try { await sbInsert("admin_audit", row); return true; }
      catch (e) { console.error("group_session_link", sessionId, e?.status || e?.message); }
    }
    return false;
  }
  // 수업 줄 id → 그 수업의 판수 · 규칙(고친 기록이 있으면 마지막 것)
  async function sessionsMeta(ids) {
    const out = new Map(), list = [...new Set(ids.map(Number))];
    for (let i = 0; i < list.length; i += 100) {
      const t = list.slice(i, i + 100).map((id) => `"lesson_sessions:${id}"`).join(",");
      for (const a of await sbSelect("admin_audit", `select=id,target,detail&action=eq.group.session&target=in.(${t})&order=id.asc`))
        out.set(Number(String(a.target).split(":")[1]), a.detail || {});
    }
    return out;
  }
  // 새로 잡는 수업이 이용 기간 안인가 — 모자란 까닭이 기간일 때만 true. 이미 잡힌 수업에는 부르지 않는다.
  async function endedFor({ studentId, trainerId, on, need = 1 }) {
    const own = (await load(studentId)).get(Number(trainerId));
    if (!own) return false;
    const all = own.packs.reduce((n, p) => n + p.left, 0) - own.debt;
    return all >= need && usable(own, on) < need;
  }

  return { load, plan, ruleIn, saveMatches, linkSession, sessionsMeta, endedFor, periodsOf: (sides) => periodsOf([...sides.values()], today()),
    endedLeft: (side) => side.packs.reduce((n, p) => n + (p.endsOn && p.endsOn < today() ? p.left : 0), 0), packsOf, today };
}

module.exports = { voucherRules, deduct, drain, ruleOf, periodsOf, usable, PER_MATCH, BY_LENGTH };
