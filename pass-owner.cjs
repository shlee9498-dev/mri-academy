"use strict";
// ═══════════════ 직강 시간권 — 원장이 손으로 고치는 길과 원장에게 알리기 (2026-12-30 검토 뒤) ═══════════════
//   GET  /api/owner/course-strikes?studentId=…              경고 · 늦은 취소 · 불참으로 빠진 기록
//   POST /api/owner/course-strikes/:bookingId/void { reason } 하나를 되돌린다. 빠진 시간이 돌아온다
//   POST /api/owner/course-passes/:courseId/refund-answer { answer: "refunded" | "kept" } 일부 환불에 답하기
// 셈은 전부 DB 함수가 한다. 돈을 돌려주거나 결제 기록을 고치는 길은 없다. 원장만 쓴다. 로그에는 이름과 번호를 남기지 않는다.
const missing = (e) => e?.status === 404 || /PGRST20[25]|42P01|42883/.test(String(e?.body || e?.message || ""));
const idOf = (v) => (/^[1-9]\d{0,14}$/.test(String(v ?? "")) ? Number(v) : null);
const STATUS = { not_found: 404, already_voided: 409, void_third_first: 409, invalid_body: 400 };

function mountPassOwner(app, { sbSelect, sbInsert, sbRpc, reqOwner, limit }) {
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
    const bid = idOf(req.params.bookingId), reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!bid) return res.status(400).json({ error: "invalid_body" });
    if (reason.length < 2 || reason.length > 200) return res.status(400).json({ error: "reason_required" });
    const out = await sbRpc("course_strike_void", { p_booking_id: bid, p_reason: reason });
    if (!out || out.error) return res.status(STATUS[out?.error] || 503).json({ error: out?.error || "unavailable", ...(out?.thirdBookingId ? { thirdBookingId: Number(out.thirdBookingId) } : {}) });
    await audit(who, "course.strike.void", `slot_bookings:${bid}`, { reason, minutesBack: Number(out.minutesBack || 0) });
    res.json({ ok: true, bookingId: bid, minutesBack: Number(out.minutesBack || 0), unitsLeft: out.unitsLeft == null ? null : Number(out.unitsLeft) });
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
