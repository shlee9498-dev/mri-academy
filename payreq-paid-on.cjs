"use strict";
// ═══════════════ 승인하기 전에 결제한 날을 보고 고치기 (계약 trainer-portal-api §9.91.8) ═══════════════
//   규칙과 이용 기간은 결제한 날로 정해진다. 신청에 적힌 날은 신청한 날일 수 있어서(카드로 며칠 전에 결제한 경우) 원장이 승인 단계에서 보고 고친다.
//   고친 날은 admin_audit payreq.paid_on 에 누가 언제 바꿨는지 남긴 뒤 신청 줄의 paid_on 에 적는다 — 승인되면 본표도 이 날로 들어간다.
const R = require("./lesson-rules.js");
const { checkPaidOn } = require("./owner-periods.cjs");

const LESSON_KINDS = new Set(["판수", "세트"]);                     // 회차가 들어가는 신청만 규칙 줄을 보인다
const ERR = { invalid_date: "날짜는 2027-01-09 처럼 적어줘", future_date: "아직 오지 않은 날이야", too_old: "너무 오래전 날짜야", not_pending: "이미 처리된 신청이야" };

// 승인 단계에 보일 한 줄
function ruleLine(q) {
  if (!LESSON_KINDS.has(q?.kind) || !q.paid_on) return "";
  const day = String(q.paid_on).slice(0, 10), noted = /결제일 안 적음/.test(String(q.memo || "")) ? "(신청한 날이야. 실제로 결제한 날인지 확인해줘)" : "";
  return `\n· 결제한 날: **${day}**${noted} → ${R.isNewRule(day) ? `새 규칙 · ${R.endsOn(day)}까지` : "전 규칙 · 이용 기간 없음"}`;
}
// 반환 { ok, changed, before, date } | { ok:false, code, text }
async function fixPaidOn({ sbSelect, sbInsert, sbPatch, today }, reqId, date, staff) {
  const bad = (code) => ({ ok: false, code, text: ERR[code] });
  const wrong = checkPaidOn(date, today || R.kstToday());
  if (wrong) return bad(wrong);
  const [q] = await sbSelect("payment_requests", `select=id,status,paid_on&id=eq.${Number(reqId)}&limit=1`);
  if (!q || q.status !== "pending") return bad("not_pending");
  const before = q.paid_on ? String(q.paid_on).slice(0, 10) : null;
  await sbInsert("admin_audit", { actor_id: String(staff.id), actor_name: staff.name || "owner", action: "payreq.paid_on", target: `payment_requests:${Number(reqId)}`, detail: { date, before } });
  if (before !== date) await sbPatch("payment_requests", `id=eq.${Number(reqId)}&status=eq.pending`, { paid_on: date });
  return { ok: true, changed: before !== date, before, date };
}

module.exports = { ruleLine, fixPaidOn };
