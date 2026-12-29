"use strict";
// ═══════════════ 레벨 테스트를 먼저 받을 분인가 — 한 벌 (계약 trainer-portal-api §9.91.8) ═══════════════
//   레슨 · 직강 · 배린이반 · 주말 자유반 · 레벨 테스트 가운데 하나라도 기록이 있으면 아니다.
//   원장 화면의 「확인」 칸(owner-periods.cjs)과 앱 pay-info 의 levelTestFirst 가 같이 쓴다. 알려 주는 데만 쓰고 결제나 회차는 막지 않는다.
//   배린이반 · 주말 자유반은 따로 표가 없어 결제 기록(kind = etc)으로만 안다. 결제 기록이 없는 분은 여기서 알 수 없다.
const NOT_LESSON = ["consult", "course", "set", "etc"];          // 레벨 테스트 · 직강 · 세트 · 배린이반과 주말 자유반

// ids → 레슨 말고 다른 기록이 있는 분(Set). 못 읽으면 던진다.
async function otherRecords(sbSelect, ids) {
  const all = [...new Set(ids.map(Number))], out = new Set();
  for (let i = 0; i < all.length; i += 100) {
    const who = `student_id=in.(${all.slice(i, i + 100).join(",")})`;
    const rows = await Promise.all([
      sbSelect("consults", `select=student_id&${who}&kind=eq.consult&status=eq.done`),
      sbSelect("intake_applications", `select=student_id&${who}&tested_at=not.is.null`),
      sbSelect("courses", `select=student_id&${who}`),
      sbSelect("payments", `select=student_id&${who}&kind=in.(${NOT_LESSON.join(",")})&voided_at=is.null`),
    ]);
    for (const r of rows.flat()) out.add(Number(r.student_id));
  }
  return out;
}

// 어떤 기록도 없는 분인가. 못 읽으면 던진다.
async function neverStudied(sbSelect, studentId) {
  const id = Number(studentId), who = `student_id=eq.${id}`;
  const [stu, enrolled, played, paid, other] = await Promise.all([
    sbSelect("students", `select=id,carry_games&id=eq.${id}&limit=1`),
    sbSelect("lesson_enrollments", `select=id&${who}&limit=1`),
    sbSelect("lesson_sessions", `select=id&${who}&limit=1`),
    sbSelect("payments", `select=id&${who}&kind=eq.lesson&voided_at=is.null&limit=1`),
    otherRecords(sbSelect, [id]),
  ]);
  if (!stu.length) throw new Error("student_not_found");
  return !Number(stu[0].carry_games || 0) && !enrolled.length && !played.length && !paid.length && !other.has(id);
}

module.exports = { otherRecords, neverStudied };
