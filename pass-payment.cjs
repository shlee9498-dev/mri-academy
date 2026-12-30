"use strict";
// ═══════════════ 직강 시간권 — 승인하면 산 시간이 들어가는 길 (2026-12-30 오너 결정 · 1월 9일부터 새로 산 것만) ═══════════════
// 결제 신청을 승인한 다음에 부른다(승인 카드 · 통장 글 버튼이 같은 함수). 넣는 일은 DB 함수 course_pass_apply 가 한 번에 한다.
//   신청 하나에 한 번만 들어간다 — 다시 눌러도 DB 가 먼저 넣은 것을 돌려준다(repeated).
//   시간권인지와 몇 시간인지는 course-hours.cjs passOfRequest, 결제한 날은 payreq-paid-on.cjs dayOf 가 정한다. 여기서 짐작하지 않는다.
//   못 넣어도 승인은 그대로다. 까닭과 「시간 다시 넣기」 버튼을 원장에게 보인다. 로그에는 신청 번호만 남긴다.
const CH = require("./course-hours.cjs");
const { dayOf, dayUnknown } = require("./payreq-paid-on.cjs");
const { ensureStudentActiveOnPayment } = require("./student-reactivate.cjs");

const RETRY = "payreq_pass:";
const RETRY_RE = /^payreq_pass:(\d+)$/;
// 다시 누르면 될 수 있는 것(true)과 손으로 봐야 하는 것(false)
const WHY = {
  not_ready: ["시간권 표가 아직 DB 에 없음", true],
  failed: ["DB 답을 못 받음", true],
  period_locked: ["정산을 마감한 달이라 막힘", true],
  not_approved: ["승인 상태가 아님", false],
  not_found: ["신청을 못 찾음", false],
  no_student: ["명부에 이어지지 않은 신청", false],
  before_pass: ["1월 9일 전에 결제한 것이라 시간권이 아님", false],
  day_unknown: ["결제한 날을 모름", false],
  future_date: ["결제한 날이 아직 오지 않은 날", false],
  payment_linked: ["이미 결제 기록에 이어진 신청", false],
  order_used: ["같은 주문번호로 이미 들어간 시간이 있음", false],
};
const missingFn = (e) => e?.status === 404 || /PGRST202|42883|42P01/.test(String(e?.body || e?.message || ""));

function passPayment({ sbSelect, sbPatch, sbRpc, log = console }) {
  // 반환 null(시간권이 아니거나 1월 9일 전 결제) · { ok:true, hours, paidOn, endsOn, courseId, paymentId, repeated, line } · { ok:false, code, hours, retry, line }
  async function apply(requestId, actor) {
    const id = Number(requestId);
    let pass = null;
    const no = (code) => {
      const [why, retry] = WHY[code] || [`DB 가 막음(${code})`, true];
      log.warn?.(`[pass-payment] payreq#${id} ${code}`);
      return { ok: false, code, hours: pass?.hours ?? null, retry, line: `직강 ${pass ? `${pass.hours}시간` : "시간"}은 아직 안 들어갔음 · ${why}${retry ? "" : " · 손으로 확인 필요"}` };
    };
    let q, day;
    try {
      [q] = await sbSelect("payment_requests", `select=id,status,kind,amount,quantity,memo,paid_on,student_id,trainer_id&id=eq.${id}&limit=1`);
      if (!q) return no("not_found");
      pass = CH.passOfRequest(q);
      if (!pass) return null;
      if (q.status !== "approved") return no("not_approved");
      if (dayUnknown(q)) return no("day_unknown");
      day = (await dayOf({ sbSelect }, q))?.day || null;
    } catch (e) { log.error?.("pass_payment_read", id, e?.status || e?.message); return no("failed"); }
    if (!day) return no("day_unknown");
    if (day < CH.PASS_FROM) return null;                       // 1월 9일 전에 결제한 직강 회차 — 전처럼 손으로 넣는다
    let out;
    try { out = await sbRpc("course_pass_apply", { p_payreq_id: id, p_hours: pass.hours, p_paid_on: day, p_off_air: pass.offAir, p_level: null, p_actor: String(actor || "payreq") }); }
    catch (e) {
      if (missingFn(e)) return no("not_ready");
      log.error?.("pass_payment_apply", id, e?.status || e?.message);
      return no("failed");
    }
    if (!out?.ok) return no(out?.error || "failed");
    if (q.student_id) await ensureStudentActiveOnPayment({ sbSelect, sbPatch, log }, { studentId: Number(q.student_id), enrollmentActive: true, trainerId: q.trainer_id || null });
    const endsOn = out.endsOn || CH.passEndsOn(day);
    log.log?.(`[pass-payment] payreq#${id} course#${out.courseId}${out.repeated ? " repeated" : ""}`);
    return { ok: true, hours: pass.hours, paidOn: day, endsOn, courseId: Number(out.courseId), paymentId: out.paymentId ? Number(out.paymentId) : null, repeated: out.repeated === true,
      line: `직강 ${pass.hours}시간 ${out.repeated ? "이미 들어가 있음" : "들어감"} · 강의 #${out.courseId} · ${endsOn}까지` };
  }
  // 그로블이 환불을 알려 온 신청이 시간권이면 환불한 날을 적는다. 이용 기간 알림 대상에서만 빠지고 강의와 결제 기록은 그대로다. 반환: 시간권이었나
  async function markRefunded(requestId, day) {
    try { const rows = await sbPatch("course_terms", `payreq_id=eq.${Number(requestId)}&origin=eq.pass`, { refunded_on: day }); return Array.isArray(rows) ? rows.length > 0 : !!rows; }
    catch (e) { if (missingFn(e) || /PGRST20[45]/.test(String(e?.body || ""))) return false; throw e; }
  }
  return { apply, markRefunded };
}
// 「시간 다시 넣기」 버튼 — 다시 눌러서 될 수 있을 때만
const retryRow = (requestId, r) => (r && !r.ok && r.retry ? [{ type: 1, components: [{ type: 2, style: 1, label: "시간 다시 넣기", custom_id: `${RETRY}${Number(requestId)}` }] }] : []);
// 앱에서 신청한 수강생에게 가는 글
const studentText = (r) => {
  const [y, m, d] = r.endsOn.split("-").map(Number);
  return `입금을 확인했어요. 직강 ${r.hours}시간이 들어갔어요. ${y}년 ${m}월 ${d}일까지 쓸 수 있어요.`;
};

module.exports = { passPayment, retryRow, studentText, RETRY_RE };
