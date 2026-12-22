"use strict";
// ============================================================
// MRI ACADEMY · 결제·수강등록 시 수강생 자동 활성 전환 가드 (Item #680)
//
// lesson / set 결제(또는 payment_requests '판수'/'세트' 승인 · active lesson_enrollment 생성) 직후
// students.status 가 'done' · 'paused' · 'prospect' 인 경우 자동으로 'active' 로 전환하고,
// students.trainer_id 가 비어 있으면(null) 등록·결제의 trainer_id 로 채운다.
//
// 원칙:
//   · 멱등(idempotent) — 이미 'active' 이면 DB 쓰기 0회.
//   · 비파괴(non-destructive) — merged_into IS NULL & status IN ('done','paused','prospect') 조건부 PATCH.
//     기존 trainer_id 가 이미 있으면 절대 덮어쓰지 않는다.
//   · 안전(best-effort) — 실패해도 throw 하지 않고 호출자의 본 흐름(결제 승인·기록)을 깨지 않는다.
//   · 로그에는 id · 상태 전이만 남긴다(실명·연락처 PII 금지).
// ============================================================

const REACTIVATABLE_STATUSES = Object.freeze(["done", "paused", "prospect"]);
const ELIGIBLE_PAYMENT_KINDS = Object.freeze(["lesson", "set", "판수", "세트"]);

function isEligibleKind(kind) {
  return ELIGIBLE_PAYMENT_KINDS.includes(String(kind || "").trim());
}

/**
 * 결제(lesson/set) 또는 active 수강등록(lesson_enrollments) 직후 수강생 상태를 'active' 로 보장한다.
 *
 * @param {object} deps { sbSelect?, sbPatch, log? }
 * @param {object} opts {
 *   studentId: number,
 *   kind?: string,                  // 'lesson' | 'set' | '판수' | '세트' (enrollmentActive=true 면 생략 가능)
 *   enrollmentActive?: boolean,
 *   voided?: boolean,               // voided_at 이 있으면 재활성화 생략
 *   trainerId?: number|null,        // students.trainer_id 가 null 일 때만 채움
 *   currentStatus?: string|null,    // 이미 알고 있으면 전달(추가 sbSelect 생략)
 *   currentTrainerId?: number|null, // 이미 알고 있으면 전달
 * }
 * @returns {Promise<{ ok: boolean, reactivated: boolean, trainerFilled?: boolean, reason?: string }>}
 */
async function ensureStudentActiveOnPayment(deps, opts = {}) {
  const { sbSelect, sbPatch } = deps || {};
  const log = (deps && deps.log) || console;
  const studentId = Number(opts.studentId);
  if (!Number.isInteger(studentId) || studentId <= 0) {
    return { ok: true, reactivated: false, reason: "invalid_student_id" };
  }
  if (opts.voided) {
    return { ok: true, reactivated: false, reason: "voided" };
  }
  if (!opts.enrollmentActive && !isEligibleKind(opts.kind)) {
    return { ok: true, reactivated: false, reason: "ineligible_kind" };
  }
  if (typeof sbPatch !== "function") {
    return { ok: false, reactivated: false, reason: "no_sb_patch" };
  }

  try {
    let status = opts.currentStatus ?? null;
    let curTrainerId = opts.currentTrainerId !== undefined ? opts.currentTrainerId : undefined;
    let mergedInto = null;

    if (status == null || curTrainerId === undefined) {
      if (typeof sbSelect === "function") {
        const rows = await sbSelect(
          "students",
          `select=id,status,trainer_id,merged_into&id=eq.${studentId}&limit=1`,
        );
        const s = Array.isArray(rows) ? rows[0] : null;
        if (!s) return { ok: true, reactivated: false, reason: "not_found" };
        status = s.status;
        curTrainerId = s.trainer_id ?? null;
        mergedInto = s.merged_into ?? null;
      }
    }

    if (mergedInto != null) {
      return { ok: true, reactivated: false, reason: "merged" };
    }
    if (status != null && !REACTIVATABLE_STATUSES.includes(status)) {
      return { ok: true, reactivated: false, reason: "already_active_or_other" };
    }

    const patch = { status: "active" };
    const nextTrainerId = Number(opts.trainerId);
    const shouldFillTrainer = (curTrainerId === null) && Number.isInteger(nextTrainerId) && nextTrainerId > 0;
    if (shouldFillTrainer) patch.trainer_id = nextTrainerId;

    const filter = `id=eq.${studentId}&merged_into=is.null&status=in.(${REACTIVATABLE_STATUSES.join(",")})`;
    const updated = await sbPatch("students", filter, patch);
    const changed = Array.isArray(updated) && updated.length > 0;
    if (changed) {
      log.log?.(
        `[student-reactivate] student #${studentId} ${status || "inactive"} -> active`
        + (shouldFillTrainer ? ` trainer_id=${nextTrainerId}` : ""),
      );
    }
    return { ok: true, reactivated: changed, trainerFilled: changed && shouldFillTrainer };
  } catch (e) {
    log.error?.("[student-reactivate] failed", studentId, e?.status || e?.message || "error");
    return { ok: false, reactivated: false, reason: "error" };
  }
}

module.exports = {
  REACTIVATABLE_STATUSES,
  ELIGIBLE_PAYMENT_KINDS,
  isEligibleKind,
  ensureStudentActiveOnPayment,
};
