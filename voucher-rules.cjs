"use strict";
// ═══════════════ 산 P 묶음 · 그룹 레슨 차감 · 이용 기간 (계약 trainer-portal-api §9.91.5 · 2026-12-30 오너 확정) ═══════════════
//   lesson_sessions.games 는 **빠진 P** 다(남은 P DB 함수 · 정산 · 화면이 모두 읽는다 — 뜻을 바꾸지 않는다).
//   트레이너가 적은 판수는 admin_audit 에 적은 그대로 남긴다. DB 칸 · 함수를 더하지 않는다.
//     group.matches   (slot_bookings:<id> · students:<id>)  적은 판수 — P 를 빼기 **전에** 저장한다. 못 남기면 빼지 않는다
//     group.session   (lesson_sessions:<id>)                그 수업의 판수 · 규칙 · 길이 · 빠진 P · 전에 산 P / 새로 산 P 몫
//     voucher.paid_on (lesson_enrollments:<id>)             원장이 바로잡은 결제일
//     voucher.ends_on (lesson_enrollments:<id>)             원장이 미룬 끝나는 날
//     payreq.paid_on  (payment_requests:<id>)               승인하기 전에 원장이 고친 결제한 날
//     voucher.grant   (games_adjust_requests:<id>)          넣어 준 회차 — free(무료로 드림 = 드린 날을 결제한 날로) · return(수업 문제로 돌려드림 = 원래 결제한 날)
//   쓰는 순서: 전에 산 P(기간 없음) → 끝나는 날이 이른 것. 전에 산 P 가 1P 라도 남아 있으면 그 수업은 통째로 전에 산 규칙 —
//   길이별 최대가 새 규칙의 P 와 같아서 이쪽이 언제나 덜 빠지거나 같다.
const R = require("./lesson-rules.js");
const { groupGamesForMinutes, gamesForMinutes } = require("./lesson-lengths.cjs");
const { isClosedId, CLOSED } = require("./closed-trainers.cjs");

const PER_MATCH = "per_match", BY_LENGTH = "by_length";
const LIVE = ["active", "done", "paused"];                       // §41 portal_remaining_for_trainer 와 같은 상태 목록
const HELD = ["booked", "pending_review", "no_show"];
const VOID_RE = /^void:(\d+)(:rev)?$/;
const ADJ_RE = /^adjreq:(\d+)$/, ADJ_REV_RE = /^adjreq:(\d+):rev$/;
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);
const num = (v) => Number(v || 0);

// 결제한 날 — 승인 화면(payreq-paid-on.cjs) · 통장 글 버튼(bank-match.cjs) · 이용 기간(packsOf)이 모두 이 함수로 정한다(§9.91.8).
//   own = 신청에 적힌 날 · alert = 짝이 된 입금 알림. 기준은 실제 입금한 날이다.
//   isNew = 그날 결제한 것이 새 규칙인가(레슨 회차는 R.isNewRule · 직강 시간권은 payreq-paid-on.cjs 가 넘긴다)
//   은행이 적은 시각(occurred_at)을 읽었으면 그날. 못 읽었으면 알림이 온 날인데, 신청한 날과 규칙이 갈리면(1월 8일 · 9일) 정하지 않고 split 으로 돌려준다 — 원장이 고른다
function payDay(own, alert, isNew = R.isNewRule) {
  const seen = alert && (alert.occurred_at || alert.posted_at || alert.received_at);
  if (!seen) return { day: own || null, from: "request" };
  const day = kstDate(seen);
  if (!alert.occurred_at && own && isNew(own) !== isNew(day)) return { day: null, from: "split", split: [own, day].sort() };
  return { day, from: alert.occurred_at ? "bank_alert" : "alert_seen" };
}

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
//   packs: [{ id, size, paidOn, endsOn, old, from?, fromAt? }] · uses: [{ on, games, by?, saved? }](음수 = 돌려준 P) → { packs:[…left], debt }
//   from · fromAt = 원장이 넣어 준 날과 시각. 그 뒤의 수업에만 쓴다 — 이미 끝난 수업이 쓴 묶음은 그대로다(같은 날이면 적은 시각 saved 로 가른다).
//   by = 기간을 보는 날. 잡아 둔 예약은 **예약한 날**이 기간 안이면 그 묶음을 쓴다 · 없으면 수업한 날(on).
//   기간이 끝난 묶음은 그 뒤의 수업이 쓰지 못한다 — 다음 묶음이 빠지고 남은 것은 그대로 남는다(지우지 않는다).
//   쓸 묶음이 하나도 없는데 끝난 묶음이 남아 있으면 모자란 것으로 치기 전에 그것을 쓴다(기간 안에 잡아 둔 수업이었다).
function drain(packs, uses) {
  const list = packs.map((p) => ({ ...p, left: num(p.size) }))
    .sort((a, b) => (a.old === b.old ? 0 : a.old ? -1 : 1) || String(a.endsOn || "9999").localeCompare(String(b.endsOn || "9999")) || num(a.id) - num(b.id));
  let back = 0;
  const spend = uses.filter((u) => num(u.games) > 0).map((u) => ({ on: String(u.on || ""), by: String(u.by || u.on || ""), saved: u.saved || null, games: num(u.games) }))
    .sort((a, b) => a.on.localeCompare(b.on));
  // 돌려준 P 는 그날까지 쓴 것 가운데 가장 최근 것부터 되돌린다 — 그 뒤에 쓴 수업(다른 묶음일 수 있다)은 건드리지 않는다
  for (const u of uses.filter((x) => num(x.games) < 0).sort((a, b) => String(a.given || a.on || "").localeCompare(String(b.given || b.on || "")))) {
    let n0 = -num(u.games); const till = String(u.given || u.on || "9999");
    for (let i = spend.length - 1; i >= 0 && n0 > 0; i--) {
      if (spend[i].on > till) continue;
      const n = Math.min(n0, spend[i].games); spend[i].games -= n; n0 -= n;
    }
    back += n0;
  }
  let debt = 0;
  for (const u of spend) {
    let need = u.games;
    for (const pass of ["", "late", "any"]) for (const p of list) {   // any = 쓸 것이 없어 모자란 채로 끝난 수업은 나중에 넣어 준 것으로 메운다
      if (!need) break;
      if (pass !== "any" && !givenBefore(p, u)) continue;
      if (!pass && p.endsOn && p.endsOn < u.by) continue;
      const n = Math.min(need, p.left); p.left -= n; need -= n;
    }
    debt += need;
  }
  if (back > 0) {                                                 // 쓴 것보다 더 넣어 줬다 — 빚부터 갚고 남으면 넣은 날을 결제한 날로 본다
    const n = Math.min(back, debt); debt -= n; back -= n;
    const day = uses.filter((u) => num(u.games) < 0).map((u) => String(u.given || u.on || "")).sort().pop() || null;
    if (back > 0) list.unshift({ id: 0, size: back, paidOn: day, paidFrom: "free", endsOn: R.endsOn(day), old: !R.isNewRule(day), left: back });
  }
  return { packs: list, debt };
}

const givenBefore = (p, u) => !p.from || u.on > p.from || (u.on === p.from && !(u.saved && p.fromAt && u.saved < p.fromAt));

// 그 수업에 쓰일 규칙. own = 그 트레이너 쪽 · closed = 새로 안 받는 트레이너 쪽들(담당이 바뀌어도 산 때를 따른다)
function ruleOf(own, closed, today) {
  const decide = (s) => {
    if (s.packs.some((p) => p.old && p.left > 0)) return PER_MATCH;
    if (s.packs.some((p) => !p.old)) return BY_LENGTH;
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

  // 등록 줄마다 결제한 날 — 원장이 바로잡은 날(등록한 날과 상관없이) → 입금 알림의 날 → 결제 기록의 날 → 신청에 적힌 날
  //   → 돈을 안 받고 넣은 줄이면 넣은 날(무료) → 모름(전에 산 것으로 치고 표시만)
  async function packsOf(enrolls) {
    const later = enrolls.filter((e) => kstDate(e.created_at) >= R.NEW_RULES_FROM);   // 기준일 전에 등록된 것은 원장이 고치지 않았으면 전에 산 것
    const ids = later.map((e) => Number(e.id)), inIds = ids.join(",");
    const pay = new Map(), req = new Map(), alert = new Map(), fixed = new Map(), ends = new Map(), paidRow = new Set();
    const targets = enrolls.map((e) => `"lesson_enrollments:${Number(e.id)}"`).join(",");
    const [ps, rs, au] = await Promise.all([
      ids.length ? sbSelect("payments", `select=lesson_enrollment_id,paid_at,voided_at&lesson_enrollment_id=in.(${inIds})`) : [],
      ids.length ? sbSelect("payment_requests", `select=id,lesson_enrollment_id,paid_on&lesson_enrollment_id=in.(${inIds})`) : [],
      enrolls.length ? sbSelect("admin_audit", `select=id,action,target,detail&action=in.(voucher.paid_on,voucher.ends_on)&target=in.(${targets})&order=id.asc`) : [],
    ]);
    for (const p of ps) { const k = Number(p.lesson_enrollment_id); paidRow.add(k); if (!p.voided_at && p.paid_at && (!pay.has(k) || p.paid_at < pay.get(k))) pay.set(k, String(p.paid_at).slice(0, 10)); }
    for (const r of rs) { req.set(Number(r.lesson_enrollment_id), r); paidRow.add(Number(r.lesson_enrollment_id)); }
    const rids = rs.map((r) => Number(r.id));
    if (rids.length) {
      const [alerts, atApprove] = await Promise.all([
        sbSelect("bank_alerts", `select=match_ref,occurred_at,posted_at,received_at&match_kind=eq.payment_request&direction=eq.in&match_ref=in.(${rids.join(",")})`),
        sbSelect("admin_audit", `select=id,target,detail&action=eq.payreq.paid_on&target=in.(${rids.map((id) => `"payment_requests:${id}"`).join(",")})&order=id.asc`),
      ]);
      const own = new Map(rs.map((r) => [Number(r.id), r.paid_on ? String(r.paid_on).slice(0, 10) : null]));
      for (const b of alerts) { const d = payDay(own.get(Number(b.match_ref)), b); if (d.from !== "request" && d.day) alert.set(Number(b.match_ref), d.day); }   // 갈렸는데 고른 날이 없으면 승인 화면에 보인 신청의 날
      const byReq = new Map(rs.map((r) => [Number(r.id), Number(r.lesson_enrollment_id)]));
      for (const a of atApprove) fixed.set(byReq.get(Number(String(a.target).split(":")[1])), a.detail?.date ?? null);
    }
    // 등록에 직접 고친 것이 승인 때 고친 것보다 나중이다
    for (const a of au) { const k = Number(String(a.target).split(":")[1]); (a.action === "voucher.paid_on" ? fixed : ends).set(k, a.detail?.date ?? null); }
    const free = (e) => !paidRow.has(Number(e.id)) && num(e.games_total) > 0 && ((e.paid_amount != null && num(e.paid_amount) === 0) || num(e.bonus_games) >= num(e.games_total));
    return enrolls.map((e) => {
      const id = Number(e.id), r = req.get(id);
      const [paidOn, from] = fixed.get(id) ? [fixed.get(id), "owner"]
        : !ids.includes(id) ? [null, "before"]
        : r && alert.has(Number(r.id)) ? [alert.get(Number(r.id)), "bank_alert"]
        : pay.has(id) ? [pay.get(id), "payment"]
        : r?.paid_on ? [String(r.paid_on).slice(0, 10), "request"]
        : free(e) ? [kstDate(e.created_at), "free"] : [null, "unknown"];
      const old = !R.isNewRule(paidOn), base = R.endsOn(paidOn), moved = ends.get(id);
      return { id, trainerId: e.trainer_id == null ? null : Number(e.trainer_id), size: num(e.games_total), paidOn, paidFrom: from,
               old, endsOn: old ? null : moved > base ? moved : base, extended: !old && moved > base };   // 결제일을 뒤로 고쳐 6개월이 미룬 날을 넘으면 6개월
    });
  }

  // 한 수강생의 묶음과 쓴 것 — §41 과 같은 줄을 읽는다(합이 §41 과 같다)
  async function read(studentId) {
    const sid = Number(studentId);
    const [stu, enr, ses, held] = await Promise.all([
      sbSelect("students", `select=trainer_id,carry_games&id=eq.${sid}`),
      sbSelect("lesson_enrollments", `select=id,trainer_id,games_total,bonus_games,paid_amount,created_at&student_id=eq.${sid}&status=in.(${LIVE.join(",")})`),
      sbSelect("lesson_sessions", `select=id,trainer_id,played_at,games,created_by,created_at&student_id=eq.${sid}`),
      sbSelect("slot_bookings", `select=games_held,booked_at,trainer_slots(trainer_id,slot_start)&student_id=eq.${sid}&status=in.(${HELD.join(",")})`),
    ]);
    const packs = await packsOf(enr);
    const carry = num(stu[0]?.carry_games), home = stu[0]?.trainer_id == null ? null : Number(stu[0].trainer_id);
    if (carry) packs.push({ id: -1, trainerId: home, size: carry, paidOn: null, paidFrom: "carry", old: true, endsOn: null });
    const key = (t) => (t == null ? null : Number(t));
    // 취소 표시(void:<id>) · 조정 되돌림(adjreq:<n>:rev)은 그 짝과 서로 지운다 — 날짜 순으로 뺄 때 돌려준 P 로 세지 않게
    const net = new Map(ses.map((s) => [Number(s.id), { id: Number(s.id), on: s.played_at, given: s.created_at ? kstDate(s.created_at) : s.played_at, saved: s.created_at ? new Date(s.created_at).toISOString() : null, games: num(s.games), t: s.trainer_id }]));
    const adj = new Map();                                        // 조정 요청 번호 → 그 줄 id
    for (const s of ses) { const a = ADJ_RE.exec(String(s.created_by || "")); if (a) adj.set(Number(a[1]), Number(s.id)); }
    for (const s of ses) {
      const by = String(s.created_by || ""), m = VOID_RE.exec(by), rev = ADJ_REV_RE.exec(by);
      const base = m ? net.get(Number(m[1])) : rev ? net.get(adj.get(Number(rev[1]))) : null;
      if (base) { base.games += num(s.games); net.delete(Number(s.id)); }
    }
    // 원장이 넣어 준 회차 — 「무료로 드림」은 드린 날에 산 묶음처럼 · 「수업 문제로 돌려드림」은 원래 결제한 묶음과 같은 날로 센다.
    //   표시가 없는 조정은 종전대로 가장 최근에 쓴 것부터 되돌린다
    const given = [...adj].filter(([, id]) => net.has(id) && net.get(id).games < 0);
    if (given.length) for (const [reqId, g] of await grantsOf(given.map(([r]) => r))) {
      const u = net.get(adj.get(reqId)), back = g.type === "return";
      const src = !back ? { paidOn: g.date, old: !R.isNewRule(g.date), endsOn: R.endsOn(g.date) }
        : packs.find((p) => p.id === Number(g.enrollment_id)) || { paidOn: g.paid_on ?? null, old: !R.isNewRule(g.paid_on), endsOn: R.endsOn(g.paid_on) };
      net.delete(adj.get(reqId));
      packs.push({ id: src.id ?? 1e9 + reqId, trainerId: key(u.t), size: -u.games, paidOn: src.paidOn, paidFrom: back ? "return" : "free", old: src.old, endsOn: src.endsOn, grant: reqId, from: u.given, fromAt: u.saved });
    }
    const uses = [...net.values(), ...held.filter((h) => num(h.games_held)).map((h) => ({
      on: h.trainer_slots?.slot_start ? kstDate(h.trainer_slots.slot_start) : today(), ...(h.booked_at ? { by: kstDate(h.booked_at) } : {}),
      ...(h.trainer_slots?.slot_start ? { start: new Date(h.trainer_slots.slot_start).toISOString() } : {}), games: num(h.games_held), t: h.trainer_slots?.trainer_id, held: true }))].map((u) => ({ ...u, t: key(u.t) }));
    return { packs, uses };
  }
  // 조정 요청 번호 → { type, date, enrollment_id, paid_on } — 고친 것이 있으면 마지막 것
  async function grantsOf(reqIds) {
    const out = new Map();
    if (reqIds.length) for (const a of await sbSelect("admin_audit",
      `select=id,target,detail&action=eq.voucher.grant&target=in.(${reqIds.map((id) => `"games_adjust_requests:${Number(id)}"`).join(",")})&order=id.asc`))
      out.set(Number(String(a.target).split(":")[1]), a.detail || {});
    return out;
  }
  // 넣어 준 회차가 무엇인지 적는다 — 회차를 넣기 **전에** 부른다. 못 남기면 던지고, 부른 쪽은 넣지 않는다
  const saveGrant = (reqId, { type, enrollmentId = null, paidOn = null, date = null, staff, ...extra }) => sbInsert("admin_audit", { ...actor(staff), action: "voucher.grant",
    target: `games_adjust_requests:${Number(reqId)}`, detail: { type, date: date || today(), ...(type === "return" ? { enrollment_id: Number(enrollmentId), paid_on: paidOn } : {}), ...extra } });

  // 그날 끝난 수업마다 시작한 시각을 찾는다(수업 줄에는 날짜만 있다) — 그룹은 표시의 예약 번호로, 개인은 길이의 회차가 같은 예약으로. 못 찾으면 비워 둔다
  async function startsOn(studentId, uses, day) {
    const rows = uses.filter((u) => !u.held && u.id && u.on === day && u.games > 0);
    if (!rows.length) return;
    const from = new Date(Date.parse(`${day}T00:00:00+09:00`)), to = new Date(from.getTime() + 86400_000);
    const [done, meta] = await Promise.all([
      sbSelect("slot_bookings", `select=id,duration_min,trainer_slots!inner(trainer_id,slot_start,duration_min,lesson_type)&student_id=eq.${Number(studentId)}&status=eq.done&span_head_id=is.null`
        + `&trainer_slots.slot_start=gte.${encodeURIComponent(from.toISOString())}&trainer_slots.slot_start=lt.${encodeURIComponent(to.toISOString())}`),
      sessionsMeta(rows.map((u) => u.id))]);
    const at = new Map(done.map((b) => [Number(b.id), b])), startOf = (b) => new Date(b.trainer_slots.slot_start).toISOString();
    for (const u of rows) { const hit = (meta.get(u.id)?.booking_ids || []).map((x) => at.get(Number(x))).filter(Boolean).map(startOf).sort()[0]; if (hit) u.start = hit; }
    const own = done.filter((b) => b.trainer_slots.lesson_type === "personal").sort((a, b) => startOf(a).localeCompare(startOf(b)));
    const plain = rows.filter((u) => !u.start && !meta.get(u.id)?.rule);
    const take = (b, same) => { const i = plain.findIndex((u) => u.t === Number(b.trainer_slots.trainer_id) && (!same || u.games === gamesForMinutes(Number(b.duration_min || b.trainer_slots.duration_min)))); if (i < 0) return false; plain.splice(i, 1)[0].start = startOf(b); return true; };
    const rest = own.filter((b) => !take(b, true));
    if (rest.length === 1 && plain.length === 1) take(rest[0], false);
  }
  const readFor = async (studentId, when) => { const parts = await read(studentId); if (when?.at) await startsOn(studentId, parts.uses, when.day); return parts; };

  // 트레이너별로 나눠 뺀다. when = { day, at } 이면 그 수업이 **시작한 때**에 남아 있던 것만 본다(규칙을 정할 때만) —
  //   그 뒤의 수업과 예약은 아직 안 쓴 것 · 그 뒤에 넣어 준 회차는 아직 없는 것이다. at 을 모르면 날짜로만 가른다.
  //   counted = 뒤에 있어도 쓴 것으로 셀 줄(지금 고치는 수업 자신의 줄)
  function sidesOf({ packs: all, uses }, when = null, counted = []) {
    const after = (u) => (u.on !== when.day ? u.on > when.day : !!(when.at && u.start && (u.held ? u.start >= when.at : u.start > when.at)));
    const use = when ? uses.filter((u) => counted.includes(u.id) || u.games < 0 || !after(u)) : uses;
    const packs = when ? all.filter((p) => !(p.from > when.day)) : all;
    const sides = new Map();
    for (const t of new Set([...packs.map((p) => p.trainerId), ...use.map((u) => u.t)]))
      sides.set(t, drain(packs.filter((p) => p.trainerId === t), use.filter((u) => u.t === t)));
    return sides;
  }
  const load = async (studentId) => sidesOf(await read(studentId));   // 앱에 보이는 남은 회차 — 잡아 둔 예약을 모두 뺀다

  const EMPTY = () => ({ packs: [], debt: 0 });
  const ruleIn = (sides, trainerId) => ruleOf(sides.get(Number(trainerId)) || EMPTY(),
    isClosedId(trainerId) ? [] : CLOSED.map((c) => sides.get(c.id)).filter(Boolean), today());

  // 앱에 보일 규칙 — 오늘 완료하면 쓰일 규칙. 뒤에 잡아 둔 예약은 빼고 본다(완료할 때와 같은 셈)
  async function rulesFor(studentId, trainerIds) {
    const at = new Date(now()).toISOString(), when = { day: today(), at };
    const sides = sidesOf(await readFor(studentId, when), when);
    return new Map(trainerIds.map((id) => [id, ruleIn(sides, id)]));
  }
  const oldLeftIn = (sides, trainerId) => (sides.get(Number(trainerId)) || EMPTY()).packs.filter((p) => p.old).reduce((n, p) => n + p.left, 0);
  // 그날 기준으로 아직 남은 「전에 산 P」 — 고치기가 나눠 보이는 숫자를 다시 셀 때
  const oldLeft = async ({ studentId, trainerId, day = null, at = null, counted = [] }) => { const when = whenOf(day, at); return oldLeftIn(sidesOf(await readFor(studentId, when), when, counted), trainerId); };
  // 시작한 시각이 그 수업 날의 것일 때만 쓴다(날짜를 고쳐 적었으면 날짜로만 가른다)
  const whenOf = (day, at) => ({ day: day || today(), at: at && kstDate(at) === (day || today()) ? new Date(at).toISOString() : null });

  // 그룹 레슨 한 건 — 아무것도 쓰지 않는다(미리보기와 실제가 같은 함수). 읽기 실패는 던진다(P 를 어림해서 빼지 않는다).
  //   day · at = 그 수업 날과 시작한 시각 — 규칙은 그 뒤의 수업과 예약을 빼고 정한다. remaining 은 앱에 보이는 값 그대로다
  //   rule · already = 붙은 두 칸의 둘째 — 첫 칸 때 정한 규칙으로 합쳐 세고, 이미 빠진 P 를 뺀 나머지만
  async function plan({ studentId, trainerId, minutes = null, matches = null, day = null, at = null, rule: fixed = null, already = 0 }) {
    const when = whenOf(day, at), parts = await readFor(studentId, when), then = sidesOf(parts, when);
    const own = sidesOf(parts).get(Number(trainerId)) || EMPTY();
    const rule = fixed || ruleIn(then, trainerId);
    const d = deduct({ rule, minutes, matches });
    if (d.ok && already) d.games = Math.max(0, d.games - already);
    const remaining = own.packs.reduce((n, p) => n + p.left, 0) - own.debt;
    const base = { rule, minutes, matches, cap: groupGamesForMinutes(minutes) ?? null, remaining };
    if (!d.ok) return { ...base, ok: false, code: d.code };
    const fromOld = Math.min(d.games, oldLeftIn(then, trainerId));
    return { ...base, ok: true, games: d.games, unknownLength: d.unknownLength, fromOld, fromNew: d.games - fromOld };
  }
  const detailOf = (p, extra) => ({ matches: p.matches, games: p.games, rule: p.rule, minutes: p.minutes, cap: p.cap,
    from_old: p.fromOld, from_new: p.fromNew, rules_from: R.NEW_RULES_FROM, ...(p.unknownLength ? { unknown_length: true } : {}), ...extra });
  const actor = (staff) => ({ actor_id: staff?.actorId || (staff?.id == null ? "system" : `staff:${staff.id}`), actor_name: staff?.name || "자동" });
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
  // 지금 예약할 P 가 기간 때문에 모자란가 — on = **예약하는 날**(수업하는 날이 아니다). 모자란 까닭이 기간일 때만 true. 이미 잡힌 수업에는 부르지 않는다.
  async function endedFor({ studentId, trainerId, on, need = 1 }) {
    const own = (await load(studentId)).get(Number(trainerId));
    if (!own) return false;
    const all = own.packs.reduce((n, p) => n + p.left, 0) - own.debt;
    return all >= need && usable(own, on) < need;
  }

  return { load, plan, rulesFor, oldLeft, grantsOf, saveGrant, saveMatches, linkSession, sessionsMeta, endedFor, periodsOf: (sides) => periodsOf([...sides.values()], today()),
    endedLeft: (side) => side.packs.reduce((n, p) => n + (p.endsOn && p.endsOn < today() ? p.left : 0), 0), packsOf, today, nowIso: () => new Date(now()).toISOString() };
}

module.exports = { voucherRules, payDay, deduct, drain, ruleOf, periodsOf, usable, PER_MATCH, BY_LENGTH };
