"use strict";
// ═══════════════ 승인하기 전에 결제한 날을 보고 고치기 (계약 trainer-portal-api §9.91.8) ═══════════════
//   규칙과 이용 기간은 결제한 날로 정해진다. 신청에 적힌 날은 신청한 날일 수 있어서(카드로 며칠 전에 결제한 경우) 원장이 승인 단계에서 보고 고친다.
//   카드 신청에 결제한 날이 없으면 「모름」이다. 칸이 비어 있을 수 없어(paid_on not null) 신청한 날을 넣고 memo 에 표시를 남긴다 — 그 날은 결제한 날로 쓰지 않는다.
//     그로블 알림이 오면 진짜 날로 채워진다(groble-webhook.cjs). 그 전에 승인하려 하면 원장이 날을 적을 때까지 멈춘다.
//   고친 날은 admin_audit payreq.paid_on 에 누가 언제 바꿨는지 남긴 뒤 신청 줄의 paid_on 에 적는다 — 승인되면 본표도 이 날로 들어간다.
const R = require("./lesson-rules.js");
const { checkPaidOn } = require("./owner-periods.cjs");

const LESSON_KINDS = new Set(["판수", "세트"]);                     // 회차가 들어가는 신청만 규칙 줄을 보인다
const ERR = { invalid_date: "날짜는 2027-01-09 처럼 적어줘", future_date: "아직 오지 않은 날이야", too_old: "너무 오래전 날짜야", not_pending: "이미 처리된 신청이야" };

const DAY_UNKNOWN = "결제일 안 적음";
const dayUnknown = (q) => String(q?.memo || "").includes(DAY_UNKNOWN);
const knownMemo = (memo) => String(memo || "").split(" · ").filter((x) => x !== DAY_UNKNOWN).join(" · ");
// 승인을 멈출 때의 안내 — 날을 알거나 회차가 들어가지 않는 신청이면 null
const needDay = (q) => (LESSON_KINDS.has(q?.kind) && dayUnknown(q)
  ? "**결제한 날을 아직 몰라.** 이 날로 전 규칙인지 새 규칙인지 정해져. 그로블 판매 내역에서 결제한 날을 보고 「결제한 날 고치기」에 적어줘. 그러면 승인할 수 있어." : null);

// 승인 단계에 보일 한 줄
function ruleLine(q) {
  if (!LESSON_KINDS.has(q?.kind) || !q.paid_on) return "";
  if (dayUnknown(q)) return "\n· 결제한 날: **모름**(그로블 판매 내역에서 확인해줘)";
  const day = String(q.paid_on).slice(0, 10);
  return `\n· 결제한 날: **${day}** → ${R.isNewRule(day) ? `새 규칙 · ${R.endsOn(day)}까지` : "전 규칙 · 이용 기간 없음"}`;
}
// 반환 { ok, changed, before, date } | { ok:false, code, text }
async function fixPaidOn({ sbSelect, sbInsert, sbPatch, today }, reqId, date, staff) {
  const bad = (code) => ({ ok: false, code, text: ERR[code] });
  const wrong = checkPaidOn(date, today || R.kstToday());
  if (wrong) return bad(wrong);
  const [q] = await sbSelect("payment_requests", `select=id,status,paid_on,memo&id=eq.${Number(reqId)}&limit=1`);
  if (!q || q.status !== "pending") return bad("not_pending");
  const unknown = dayUnknown(q), before = q.paid_on && !unknown ? String(q.paid_on).slice(0, 10) : null;
  await sbInsert("admin_audit", { actor_id: String(staff.id), actor_name: staff.name || "owner", action: "payreq.paid_on", target: `payment_requests:${Number(reqId)}`, detail: { date, before } });
  if (before !== date) await sbPatch("payment_requests", `id=eq.${Number(reqId)}&status=eq.pending`, { paid_on: date, ...(unknown ? { memo: knownMemo(q.memo) } : {}) });
  return { ok: true, changed: before !== date, before, date };
}

module.exports = { DAY_UNKNOWN, ruleLine, fixPaidOn, dayUnknown, knownMemo, needDay };
