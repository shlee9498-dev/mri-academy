"use strict";
// ═══════════════ 시간권 환불 미리 보기 — GET /api/owner/refund-preview?studentId=…&on=YYYY-MM-DD (2026-12-30 오너 결정) ═══════════════
// 오늘(또는 on 날) 환불하면 얼마인지 셈해서 보여 주기만 한다. 돈을 돌려주거나 무엇을 적는 길은 만들지 않는다. 원장만 본다.
//   셈은 course-pass.cjs refundPreview 한 곳(7일 · 10% · 6개월 · 우리가 그만둘 때). 1월 9일부터 새로 산 시간권만 금액이 나온다.
//   전에 산 회차를 바꾼 시간은 전 환불 규칙이라 금액 없이 바꾸기 전 회차 수와 낸 돈만 보인다 — 바꾸기 전보다 적게 돌려주면 안 된다.
const { refundPreview, loadTerms, missingObject, kstToday } = require("./course-pass.cjs");
const { loadCourseProgress } = require("./course-progress.cjs");

const isDay = (v) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v; };

// 이 시간권에 돌려드린 돈의 기록과 원장이 답한 것. 새로 산 시간권이 아니면 null · 못 읽으면 던진다. 고르는 범위는 DB course_refund_ 와 같다
//   그로블은 일부 환불마다의 금액을 보낼 때도, 그때까지의 합을 보낼 때도 있어서 여기서 더하지 않고 하나씩 준다
async function refundRecord(sbSelect, cid) {
  const order = (v) => String(v || "").trim().replace(/^groble:/, "") || null, back = (p) => p.kind === "refund" || p.amount < 0;
  const [[t], [c]] = await Promise.all([
    sbSelect("course_terms", `select=hours,paid_on,paid_won,payreq_id,order_no,refunded_on,refund_kept_at&course_id=eq.${cid}&origin=eq.pass`), sbSelect("courses", `select=id,student_id&id=eq.${cid}`)]);
  if (!t || !c) return null;
  const cols = "select=id,kind,amount,paid_at,deposit_ref&voided_at=is.null", marks = "select=id,day,won";
  const [own, loose, byReq, byOrder] = await Promise.all([
    sbSelect("payments", `${cols}&course_id=eq.${cid}`),
    sbSelect("payments", `${cols}&student_id=eq.${Number(c.student_id)}&course_id=is.null&lesson_enrollment_id=is.null`),
    t.payreq_id == null ? [] : sbSelect("course_refund_marks", `${marks}&payreq_id=eq.${Number(t.payreq_id)}`),
    t.order_no ? sbSelect("course_refund_marks", `${marks}&order_no=eq.${encodeURIComponent(t.order_no)}`) : []]);
  const paidRefs = new Set(own.filter((p) => p.amount > 0 && p.kind !== "refund").map((p) => order(p.deposit_ref)).filter(Boolean));
  const row = (p, from) => ({ day: String(p.paid_at).slice(0, 10), won: Math.abs(Number(p.amount)), from });
  const refunds = [...new Map([...byReq, ...byOrder].map((m) => [Number(m.id), m])).values()].map((m) => ({ day: m.day, won: m.won == null ? null : Number(m.won), from: "groble" }))
    .concat(own.filter(back).map((p) => row(p, "payment")));
  for (const p of loose.filter(back)) {
    if (paidRefs.has(order(p.deposit_ref))) refunds.push(row(p, "payment"));
    else if ((p.kind === "refund" || ["course", "adjust"].includes(p.kind)) && String(p.paid_at).slice(0, 10) >= t.paid_on) refunds.push(row(p, "unlinked"));
  }
  return { studentId: Number(c.student_id), hours: Number(t.hours), paidWon: Number(t.paid_won), refundedOn: t.refunded_on || null, keptOn: t.refund_kept_at ? kstToday(Date.parse(t.refund_kept_at)) : null,
    refunds: refunds.sort((a, b) => a.day.localeCompare(b.day)) };
}

// loadCourseProgress 는 강의를 못 읽으면 빈 목록, 출석을 못 읽으면 0시간으로 넘어간다(앱 화면용이라 그대로 둔다).
//   여기서는 그 숫자를 보고 돈을 보내므로 하나라도 못 읽었으면 셈하지 않고 던진다. 다음 수업 날(course_sessions)만 셈과 상관없다
async function readForRefund(sbSelect, sid) {
  let failed = null;
  const strict = async (t, q) => {
    try { return await sbSelect(t, q); }
    catch (e) { if (t !== "course_sessions" && !(t === "course_terms" && missingObject(e))) failed ||= e; throw e; }
  };
  const list = (await loadCourseProgress(strict, { studentIds: [sid], hideCancelled: true, withIds: true })).get(sid) || [];
  if (failed) throw failed;
  return list;
}

function mountPassRefund(app, { sbSelect, sbRpc, reqOwner, limit, today = () => kstToday() }) {
  app.get("/api/owner/refund-preview", limit("owner_refund_preview", 60, 60_000), async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    const sid = Number(req.query.studentId), on = req.query.on === undefined ? today() : String(req.query.on);
    if (!Number.isInteger(sid) || sid < 1 || !isDay(on)) return res.status(400).json({ error: "invalid_query" });
    try {
      const list = await readForRefund(sbSelect, sid);
      const terms = await loadTerms(sbSelect, list.map((c) => c.courseId));
      if (!terms) throw new Error("terms");                     // 못 읽었는데 「시간권 없음」이라고 하지 않는다
      const passes = [];
      for (const c of list) {
        const term = terms.get(Number(c.courseId));
        if (!term) continue;
        const usedMinutes = c.minutesTotal - c.minutesLeft, head = { courseId: Number(c.courseId), status: c.status };
        const r = refundPreview({ term, usedMinutes, on });
        // 이미 돌려드린 돈은 refundWon 에서 빼지 않는다 — 합인지 하나씩인지 몰라서 화면이 옆에 그대로 보인다. refundState 는 DB 가 지금 어떻게 보는지다
        let past = {};
        if (term.newRule) {
          const [rec, state] = await Promise.all([refundRecord(sbSelect, head.courseId), sbRpc("course_refund_", { p_course_id: head.courseId })]);
          if (!rec) throw new Error("refund record");
          past = { refunds: rec.refunds, refundState: state ?? null, refundedOn: rec.refundedOn, keptOn: rec.keptOn };
        }
        if (r.rule !== "new") { passes.push({ ...head, rule: r.rule, hours: term.hours, usedHours: usedMinutes / 60, leftHours: c.minutesLeft / 60, fromGames: term.fromGames, paidWon: term.paidWon, ...past }); continue; }
        passes.push({ ...head, rule: "new", paidOn: r.paidOn, endsOn: r.endsOn, days: r.days, paidWon: r.paidWon, hours: r.hours, usedHours: r.usedHours, leftHours: r.leftHours,
          within7Days: !!r.withinDays, ended: r.ended, usedWon: r.usedWon, feeWon: r.feeWon, refundWon: r.refundWon,
          byUsWon: refundPreview({ term, usedMinutes, on, byUs: true }).refundWon, ...past });
      }
      res.json({ studentId: sid, on, passes });
    } catch (e) { console.error("[refund-preview]", e?.status || e?.message); res.status(503).json({ error: "unavailable" }); }
  });

  // 돌려드린 돈의 기록 — 원장이 「환불했어」를 누르기 전에 본다. studentId 는 누구 것인지 확인 창이 맞춰 보는 번호다
  app.get("/api/owner/course-passes/:courseId/refunds", limit("owner_pass_refunds", 60, 60_000), async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    if (!/^[1-9]\d{0,14}$/.test(req.params.courseId)) return res.status(400).json({ error: "invalid_query" });
    const cid = Number(req.params.courseId);
    try {
      const rec = await refundRecord(sbSelect, cid);
      if (!rec) return res.status(404).json({ error: "not_found" });
      res.json({ courseId: cid, studentId: rec.studentId, hours: rec.hours, paidWon: rec.paidWon, refunds: rec.refunds });
    } catch (e) { console.error("[pass-refunds]", e?.status || e?.message); res.status(503).json({ error: "unavailable" }); }
  });
}
module.exports = { mountPassRefund };
