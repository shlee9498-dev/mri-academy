"use strict";
// ═══════════════ 직강 시간권 — 원장이 손으로 고치는 길과 원장에게 알리기 (2026-12-30 검토 뒤) ═══════════════
//   GET  /api/owner/course-strikes?studentId=…              경고 · 늦은 취소 · 불참으로 빠진 기록
//   POST /api/owner/course-strikes/:bookingId/void { reason } 하나를 되돌린다. 빠진 시간이 돌아온다
//   GET  /api/owner/course-attendance?studentId=…            직강 출석과 불참 목록(취소한 것도)
//   POST /api/owner/course-attendance/:attendanceId/cancel { reason, noShow? } 출석 하나를 취소한다. 트레이너 앱의 「출석 취소」와 같은 DB 함수다
//   GET  /api/owner/course-passes/any                         새로 산 시간권이 하나라도 있나 — 판매를 꺼도 관리 화면에 환불 · 출석 칸을 남길지 정한다
//   POST /api/owner/course-passes/:courseId/refund-answer { answer: "refunded" | "kept" } 일부 환불에 답하기
// 셈은 전부 DB 함수가 한다. 돈을 돌려주거나 결제 기록을 고치는 길은 없다. 원장만 쓴다. 로그에는 이름과 번호를 남기지 않는다.
const { coursePass, minutesOf, minutesOut } = require("./course-pass.cjs");
const missing = (e) => e?.status === 404 || /PGRST20[25]|42P01|42883/.test(String(e?.body || e?.message || ""));
const idOf = (v) => (/^[1-9]\d{0,14}$/.test(String(v ?? "")) ? Number(v) : null);
const STATUS = { not_found: 404, already_voided: 409, void_third_first: 409, invalid_body: 400, already_cancelled: 409, bulk_row: 409, reason_required: 400 };
const kst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
const readReason = (v) => { const t = typeof v === "string" ? v.trim() : ""; return [...t].length >= 2 && [...t].length <= 200 ? t : null; };

function mountPassOwner(app, { sbSelect, sbInsert, sbRpc, reqOwner, limit }) {
  const pass = coursePass({ sbSelect, sbRpc });
  const route = (name, fn) => async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    try { await fn(req, res, who); }
    catch (e) {
      if (!missing(e)) console.error(`[pass-owner] ${name}`, e?.status || e?.message);
      if (!res.headersSent) res.status(503).json({ error: "unavailable" });
    }
  };
  // 이미 바뀐 뒤라 기록을 못 남겨도 실패라고 답하지 않는다
  const audit = async (who, action, target, detail) => {
    try { await sbInsert("admin_audit", { actor_id: String(who.id), actor_name: who.name || who.username || "owner", action, target, detail }); }
    catch (e) { console.error("[pass-owner] audit", action, e?.status || e?.message); }
  };

  app.get("/api/owner/course-strikes", limit("owner_strikes", 60, 60_000), route("strikes", async (req, res) => {
    const sid = idOf(req.query.studentId);
    if (!sid) return res.status(400).json({ error: "invalid_query" });
    const rows = await sbSelect("course_strikes", `select=id,booking_id,course_id,kind,minutes,warning_no,cleared_by,voided_at,void_reason,created_at&student_id=eq.${sid}&order=id.desc&limit=200`);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const bookings = rows.length ? await sbSelect("slot_bookings", `select=id,trainer_slots(slot_start,capacity)&id=in.(${rows.map((r) => Number(r.booking_id)).join(",")})`) : [];
    const slots = new Map(bookings.map((b) => [Number(b.id), b.trainer_slots || {}]));
    const live = (r) => r.kind === "warning" && !r.voided_at && r.cleared_by == null;
    res.json({ studentId: sid, warnings: { count: rows.filter(live).length, max: 3 }, strikes: rows.map((r) => {
      const s = slots.get(Number(r.booking_id)) || {}, third = r.cleared_by != null && Number(r.cleared_by) !== Number(r.id) ? byId.get(Number(r.cleared_by)) : null;
      return { bookingId: Number(r.booking_id), courseId: Number(r.course_id), kind: r.kind, minutes: Number(r.minutes), warningNo: r.warning_no ?? null, slotStart: s.slot_start ?? null, personal: s.capacity === 1,
        createdAt: r.created_at, voidedAt: r.voided_at ?? null, voidReason: r.void_reason ?? null,
        canVoid: !r.voided_at && !(r.cleared_by != null && Number(r.cleared_by) !== Number(r.id)),       // 세 번째에 묶인 앞의 경고는 세 번째부터 되돌린다
        thirdBookingId: third ? Number(third.booking_id) : null };
    }) });
  }));

  app.post("/api/owner/course-strikes/:bookingId/void", limit("owner_strikes_write", 30, 60_000), route("void", async (req, res, who) => {
    const bid = idOf(req.params.bookingId), reason = readReason(req.body?.reason);
    if (!bid) return res.status(400).json({ error: "invalid_body" });
    if (!reason) return res.status(400).json({ error: "reason_required" });
    const out = await sbRpc("course_strike_void", { p_booking_id: bid, p_reason: reason });
    if (!out || out.error) return res.status(STATUS[out?.error] || 503).json({ error: out?.error || "unavailable", ...(out?.thirdBookingId ? { thirdBookingId: Number(out.thirdBookingId) } : {}) });
    await audit(who, "course.strike.void", `slot_bookings:${bid}`, { reason, minutesBack: Number(out.minutesBack || 0) });
    res.json({ ok: true, bookingId: bid, minutesBack: Number(out.minutesBack || 0), unitsLeft: out.unitsLeft == null ? null : Number(out.unitsLeft) });
  }));

  // 출석 줄(취소한 것도)과, 출석 줄 없이 안 온 예약. 출석을 취소해서 불참이 된 예약은 불참으로 시간이 빠졌을 때만 따로 보인다
  app.get("/api/owner/course-attendance", limit("owner_attendance", 60, 60_000), route("attendance", async (req, res) => {
    const sid = idOf(req.query.studentId);
    if (!sid) return res.status(400).json({ error: "invalid_query" });
    const [courses, missed] = await Promise.all([
      sbSelect("courses", `select=id,level&student_id=eq.${sid}`),
      sbSelect("slot_bookings", `select=id,slot_id,course_id,trainer_slots!inner(slot_start,lesson_type,capacity)&student_id=eq.${sid}&status=eq.no_show&span_head_id=is.null&trainer_slots.lesson_type=eq.course`)]);
    const ids = courses.map((c) => Number(c.id)), level = new Map(courses.map((c) => [Number(c.id), c.level]));
    const [att, terms] = await Promise.all([
      ids.length ? sbSelect("course_attendance", `select=id,course_id,units,status,adjust_reason,course_sessions!inner(held_on,start_time,slot_id,status)&course_id=in.(${ids.join(",")})&status=in.(done,cancelled)`) : [], pass.terms(ids)]);
    if (!terms) throw new Error("terms_unavailable");
    const rows = att.filter((a) => a.course_sessions?.status !== "cancelled"), slotIds = [...new Set(rows.map((a) => a.course_sessions.slot_id).filter((v) => v != null).map(Number))];
    const [slots, charged] = await Promise.all([
      slotIds.length ? sbSelect("trainer_slots", `select=id,capacity&id=in.(${slotIds.join(",")})`) : [],
      terms.size && missed.length ? sbSelect("course_strikes", `select=booking_id,minutes,units&student_id=eq.${sid}&kind=eq.no_show&voided_at=is.null`) : []]);
    const cap = new Map(slots.map((s) => [Number(s.id), s.capacity])), strike = new Map(charged.map((k) => [Number(k.booking_id), k]));
    const cancelledSlots = new Set(rows.filter((a) => a.status === "cancelled" && a.course_sessions.slot_id != null).map((a) => Number(a.course_sessions.slot_id)));
    const items = rows.map((a) => {
      const s = a.course_sessions, cid = Number(a.course_id), t = terms.get(cid), units = Number(a.units || 0), cancelled = a.status === "cancelled", personal = s.slot_id != null && cap.get(Number(s.slot_id)) === 1;
      const canCancel = !cancelled && (units <= 1 || !!t);
      return { attendanceId: Number(a.id), bookingId: null, courseId: cid, courseLevel: level.get(cid) ?? null, heldOn: s.held_on, startTime: (s.start_time || "").slice(0, 5) || null, personal, kind: "attended",
        units, minutes: t ? minutesOf(units) : null, cancelled, cancelReason: cancelled ? a.adjust_reason || null : null, canCancel, canNoShow: canCancel && s.slot_id != null && !!t && (t.newRule || personal) };
    });
    for (const b of missed) {
      const k = strike.get(Number(b.id)), cid = b.course_id == null ? null : Number(b.course_id), at = kst(b.trainer_slots.slot_start);
      if (!k && cancelledSlots.has(Number(b.slot_id))) continue;
      items.push({ attendanceId: null, bookingId: Number(b.id), courseId: cid, courseLevel: level.get(cid) ?? null, heldOn: at.slice(0, 10), startTime: at.slice(11, 16), personal: b.trainer_slots.capacity === 1, kind: "no_show",
        units: Number(k?.units || 0), minutes: terms.has(cid) ? Number(k?.minutes || 0) : null, cancelled: false, cancelReason: null, canCancel: false, canNoShow: false });
    }
    items.sort((x, y) => String(y.heldOn).localeCompare(String(x.heldOn)) || String(y.startTime || "").localeCompare(String(x.startTime || "")) || (y.attendanceId || 0) - (x.attendanceId || 0));
    res.json({ studentId: sid, items });
  }));

  app.post("/api/owner/course-attendance/:attendanceId/cancel", limit("owner_attendance_cancel", 30, 60_000), route("attendance-cancel", async (req, res, who) => {
    const aid = idOf(req.params.attendanceId), noShow = req.body?.noShow, reason = readReason(req.body?.reason);
    if (!aid || (noShow !== undefined && typeof noShow !== "boolean")) return res.status(400).json({ error: "invalid_body" });
    if (!reason) return res.status(400).json({ error: "reason_required" });
    const leads = await sbSelect("staff", "select=id,discord_id&role=eq.owner&active=eq.true&order=id.asc");
    const lead = leads.find((s) => String(s.discord_id || "") === String(who.id)) || leads[0];
    if (!lead) return res.status(503).json({ error: "unavailable" });
    const out = await pass.cancelAttendance({ p_trainer_id: Number(lead.id), p_attendance_id: aid, p_reason: reason, p_actor: `staff:${lead.id}` }, noShow);
    if (!out || out.error) return res.status(STATUS[out?.error] || 503).json({ error: out?.error || "unavailable" });
    await audit(who, "course.attendance.cancel", `course_attendance:${aid}`, { studentId: out.studentId, courseId: out.courseId, heldOn: out.heldOn, reason, unitsLeft: out.unitsLeft == null ? null : Number(out.unitsLeft), ...(noShow ? { noShow: true } : {}) });
    const t = (await pass.terms([out.courseId]))?.get(Number(out.courseId));
    res.json({ ok: true, attendanceId: aid, studentId: Number(out.studentId), courseId: Number(out.courseId), heldOn: out.heldOn ?? null, unitsLeft: out.unitsLeft == null ? null : Number(out.unitsLeft),
      ...minutesOut(t, out.unitsLeft), ...(t ? { deductMinutes: Number(out.deductMinutes || 0) } : {}) });
  }));

  app.get("/api/owner/course-passes/any", limit("owner_pass_any", 60, 60_000), route("pass-any", async (_req, res) => {
    let rows;
    try { rows = await sbSelect("course_terms", "select=course_id&origin=eq.pass&limit=1"); }
    catch (e) { if (!missing(e)) throw e; rows = []; }          // 표가 아직 없으면 산 분도 없다
    res.json({ any: rows.length > 0 });
  }));

  app.post("/api/owner/course-passes/:courseId/refund-answer", limit("owner_refund_answer", 30, 60_000), route("refund-answer", async (req, res, who) => {
    const cid = idOf(req.params.courseId), answer = req.body?.answer;
    if (!cid || !["refunded", "kept"].includes(answer)) return res.status(400).json({ error: "invalid_body" });
    const out = await sbRpc("course_refund_answer", { p_course_id: cid, p_answer: answer });
    if (!out || out.error) return res.status(STATUS[out?.error] || 503).json({ error: out?.error || "unavailable" });
    await audit(who, "course.refund.answer", `courses:${cid}`, { answer });
    res.json({ ok: true, courseId: cid, state: out.state ?? null });      // 「계속 쓴다」고 했는데 refunded 면 결제가 모두 무효라서다
  }));
}

// ── 원장에게 알리기 — DB 가 쌓아 둔 일(course_notices)을 한 건에 한 번 보낸다. 표나 함수가 아직 없으면 10분 쉰다
const hourText = (m) => { const h = Math.floor(m / 60), r = m % 60; return [h ? `${h}시간` : "", r ? `${r}분` : ""].filter(Boolean).join(" ") || "0시간"; };
const dayText = (iso) => { const [, m, d] = String(iso || "").slice(0, 10).split("-").map(Number); return m && d ? `${m}월 ${d}일` : "날짜 모름"; };
function noticeText(n, name) {
  const who = name || `수강생 #${n.studentId}`, d = n.detail || {};
  if (n.kind === "short") {
    const held = Number(d.heldMinutes) > 0 ? `뒤에 잡아 둔 예약 몫 ${hourText(Number(d.heldMinutes))}을 남겨 두느라` : "남은 시간이 모자라서";
    return `**직강 시간이 모자랐어: ${who}**\n· ${dayText(d.heldOn)} 출석에서 ${hourText(Number(d.askedMinutes))} 가운데 ${hourText(Number(d.minutes))}만 뺐어\n· ${held} 그래. 출석은 그대로 적혔어`;
  }
  const starts = (Array.isArray(d.starts) ? d.starts : []).map((s) => `${dayText(s)} ${String(s).slice(11, 16)}`);
  return `**환불한 직강 시간권에 잡힌 예약이 있어: ${who}**\n· ${starts.join(", ")}\n· 저절로 지우지 않았어. 안 하는 수업이면 예약을 취소해줘`;
}
function passNotices({ sbSelect, sbPatch, sbRpc, ownerDM, now = () => Date.now(), log = console }) {
  let restUntil = 0, busy = false;
  async function tick() {
    if (busy || now() < restUntil) return 0;
    busy = true;
    try {
      let list;
      try { list = await sbRpc("course_notices_due", {}); }
      catch (e) { if (missing(e)) { restUntil = now() + 600_000; return 0; } throw e; }
      if (!Array.isArray(list) || !list.length) return 0;
      const names = new Map((await sbSelect("students", `select=id,name&id=in.(${[...new Set(list.map((n) => Number(n.studentId)))].join(",")})`)).map((s) => [Number(s.id), s.name]));
      let sent = 0;
      for (const n of list) {
        if (!(await ownerDM(noticeText(n, names.get(Number(n.studentId)))))) break;      // 못 보냈으면 다음 차례에 다시
        await sbPatch("course_notices", `id=eq.${Number(n.id)}&sent_at=is.null`, { sent_at: new Date(now()).toISOString() });
        sent++;
      }
      if (sent) log.log?.(`[pass-owner] notices ${sent}`);
      return sent;
    } finally { busy = false; }
  }
  return { tick };
}
module.exports = { mountPassOwner, passNotices, noticeText };
