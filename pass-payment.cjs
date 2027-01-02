"use strict";
// ═══════════════ 직강 시간권 — 승인하면 산 시간이 들어가는 길 (2026-12-30 오너 결정 · 1월 9일부터 새로 산 것만) ═══════════════
// 결제 신청을 승인한 다음에 부른다(승인 카드 · 통장 글 버튼이 같은 함수). 넣는 일은 DB 함수 course_pass_apply 가 한 번에 한다.
//   신청 하나에 한 번만 들어간다 — 다시 눌러도 DB 가 먼저 넣은 것을 돌려준다(repeated).
//   시간권인지와 몇 시간인지는 course-hours.cjs passOfRequest, 결제한 날은 payreq-paid-on.cjs dayOf 가 정한다. 여기서 짐작하지 않는다.
//   못 넣어도 승인은 그대로다. 까닭과 「시간 다시 넣기」 버튼을 원장에게 보인다. 로그에는 신청 번호만 남긴다.
const R = require("./lesson-rules.js");
const CH = require("./course-hours.cjs");
const { dayOf, dayUnknown } = require("./payreq-paid-on.cjs");
const { ensureStudentActiveOnPayment } = require("./student-reactivate.cjs");

const RETRY = "payreq_pass:";
const FORCE = "payreq_pass_ok:";            // 원장이 확인했으니 그대로 넣기
const RETRY_RE = /^payreq_pass(?:_ok)?:(\d+)(?::[a-z,]+)?$/;
const OK_KINDS = ["price", "deposit", "order"];
// 버튼에 적힌 「원장이 확인한 것」 — 확인한 것만 넘어간다. 금액을 확인했다고 입금까지 넘어가지 않는다
const okOf = (customId) => { const m = /^payreq_pass_ok:\d+:([a-z,]+)$/.exec(String(customId || "")); return m ? m[1].split(",").filter((k) => OK_KINDS.includes(k)) : []; };
// 다시 누르면 될 수 있는 것(true) · 원장이 확인하고 누르면 되는 것("price" · "deposit" · "order") · 손으로 봐야 하는 것(false)
const WHY = {
  not_ready: ["시간권 표가 아직 DB 에 없음", true],
  failed: ["DB 답을 못 받음", true],
  period_locked: ["정산을 마감한 달이라 막힘", true],
  not_approved: ["승인 상태가 아님", false],
  not_found: ["신청을 못 찾음", false],
  refunded: ["이미 전액 환불한 결제라 넣지 않음", false],       // 확인 버튼을 달지 않는다
  no_student: ["명부에 이어지지 않은 신청", false],
  before_pass: [`${R.md(CH.PASS_FROM)} 전에 결제한 것이라 시간권이 아님`, false],
  day_unknown: ["결제한 날을 모름", false],
  future_date: ["결제한 날이 아직 오지 않은 날", false],
  payment_linked: ["이미 결제 기록에 이어진 신청", false],
  order_used: ["같은 주문번호로 이미 들어간 시간이 있음", false],
  order_needed: ["그로블 주문번호가 없는 신청", "order"],
  price_mismatch: ["낸 금액이 값표와 다름", "price"],
  deposit_used: ["그 입금으로 이미 들어간 시간권이 있을 수 있음", "deposit"],
  deposit_unclear: ["같은 금액의 입금이 여럿이라 어느 것인지 모름", "deposit"],
};
// 일부 환불에 답하는 자리 — 관리 화면에 보이는 말 그대로다. 명부 번호를 모르면 번호 없이
const refundPlace = (studentId) => `관리 화면 도구 탭의 「환불 미리 보기」에 명부 번호${Number(studentId) > 0 ? `(${Number(studentId)})` : ""}를 넣고 「환불 금액 보기」를 누르면`;
const missingFn = (e) => e?.status === 404 || /PGRST202|42883|42P01/.test(String(e?.body || e?.message || ""));

function passPayment({ sbSelect, sbPatch, sbRpc, log = console }) {
  // 반환 null(시간권이 아니거나 1월 9일 전 결제) · { ok:true, hours, paidOn, endsOn, courseId, paymentId, repeated, line } · { ok:false, code, hours, retry, line }
  //   ok = 원장이 눈으로 확인한 것(「확인했어, 그대로 넣기」 · okOf). 같은 신청과 같은 주문번호는 그래도 한 번만 들어간다
  async function apply(requestId, actor, { ok = [] } = {}) {
    const id = Number(requestId);
    let pass = null;
    const no = (code) => {
      const [why, retry] = WHY[code] || [`DB 가 막음(${code})`, true];
      log.warn?.(`[pass-payment] payreq#${id} ${code}`);
      return { ok: false, code, hours: pass?.hours ?? null, retry: retry === true, ...(typeof retry === "string" ? { force: [...new Set([...ok, retry])] } : {}),
        line: `직강 ${pass ? `${pass.hours}시간` : "시간"}은 아직 안 들어갔음 · ${why}${typeof retry === "string" ? " · 돈이 맞게 들어왔는지 보고 아래 버튼을 눌러줘" : retry ? "" : " · 손으로 확인 필요"}` };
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
    try { out = await sbRpc("course_pass_apply", { p_payreq_id: id, p_hours: pass.hours, p_paid_on: day, p_off_air: pass.offAir, p_level: null, p_actor: String(actor || "payreq"), ...(ok.length ? { p_owner_ok: ok.join(",") } : {}) }); }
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
      line: `직강 ${pass.hours}시간 ${out.repeated ? "이미 들어가 있음" : "들어감"} · 강의 #${out.courseId} · ${endsOn}까지${out.deposit === "none" ? " · 이어진 입금 기록이 없으니 통장을 한 번 봐줘" : ""}${out.nameDiffers === true ? "\n이름이 다름 · 입금한 분이 맞는지 통장을 한 번 봐줘" : ""}${out.refundCheck === true ? `\n일부 환불된 결제야 · ${refundPlace(q.student_id)} 「환불했어」와 「계속 쓰셔」 단추가 나와` : ""}` };
  }
  // 그로블이 환불을 알려 온 신청이 시간권이면 적어 둔다. 강의와 결제 기록은 그대로다
  //   반환: "in" 들어가 있는 시간권 · "wait" 시간이 아직 안 들어간 신청(전액이면 이제 안 들어간다) · null 시간권이 아니거나 함수가 아직 없음
  //   전액 = 새 예약과 이용 기간 알림이 멈춘다 · 일부(partial) = 그대로 쓰고 원장에게 묻기만 한다(DB course_refund_mark). key 가 같은 알림은 한 번만 적힌다
  async function markRefunded(requestId, day, partial = false, { won = null, key = null } = {}) {
    try { return (await sbRpc("course_refund_mark", { p_payreq_id: Number(requestId), p_day: day, p_partial: partial === true, p_won: Number(won) > 0 ? Math.round(Number(won)) : null, p_key: key || null })) || null; }
    catch (e) { if (missingFn(e)) return null; throw e; }
  }
  return { apply, markRefunded };
}
// 「시간 다시 넣기」 버튼 — 다시 눌러서 될 수 있을 때만. 금액이나 입금을 원장이 확인해야 하는 때는 「확인했어, 그대로 넣기」
const retryRow = (requestId, r) => (r && !r.ok && (r.retry || r.force)
  ? [{ type: 1, components: [{ type: 2, style: 1, label: r.force ? "확인했어, 그대로 넣기" : "시간 다시 넣기", custom_id: r.force ? `${FORCE}${Number(requestId)}:${r.force.join(",")}` : `${RETRY}${Number(requestId)}` }] }] : []);
// 앱에서 신청한 수강생에게 가는 글
const studentText = (r) => {
  const [y, m, d] = r.endsOn.split("-").map(Number);
  return `입금을 확인했어요. 직강 ${r.hours}시간이 들어갔어요. ${y}년 ${m}월 ${d}일까지 쓸 수 있어요.`;
};

module.exports = { passPayment, refundPlace, retryRow, studentText, RETRY_RE, okOf };
