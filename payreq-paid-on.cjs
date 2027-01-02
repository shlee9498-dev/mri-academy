"use strict";
// ═══════════════ 승인하기 전에 결제한 날을 보고 고치기 (계약 trainer-portal-api §9.91.8) ═══════════════
//   규칙과 이용 기간은 결제한 날로 정해진다. 신청에 적힌 날은 신청한 날일 수 있어서(카드로 며칠 전에 결제한 경우) 원장이 승인 단계에서 보고 고친다.
//   카드 신청에 결제한 날이 없으면 「모름」이다. 칸이 비어 있을 수 없어(paid_on not null) 신청한 날을 넣고 memo 에 표시를 남긴다 — 그 날은 결제한 날로 쓰지 않는다.
//     그로블 알림이 오면 진짜 날로 채워진다(groble-webhook.cjs). 그 전에 승인하려 하면 원장이 날을 적을 때까지 멈춘다.
//   계좌이체는 짝이 된 입금 알림의 날이 먼저다 — 화면에 보인 날과 승인 뒤의 규칙이 같은 함수(voucher-rules.cjs payDay)에서 나온다.
//     은행 입금 시각을 못 읽었고 신청한 날과 알림이 온 날이 전 규칙 · 새 규칙으로 갈리면 원장이 두 날 가운데 하나를 고를 때까지 승인을 멈춘다.
//   고친 날은 admin_audit payreq.paid_on 에 누가 언제 바꿨는지 남긴 뒤 신청 줄의 paid_on 에 적는다 — 승인되면 본표도 이 날로 들어간다.
const R = require("./lesson-rules.js");
const { checkPaidOn } = require("./owner-periods.cjs");
const { payDay } = require("./voucher-rules.cjs");
const { passOfRequest, passEndsOn, PASS_FROM } = require("./course-hours.cjs");

const LESSON_KINDS = new Set(["판수", "세트"]);                     // 회차가 들어가는 신청만 규칙 줄을 보인다
//   직강 시간권(강의 신청 가운데 course-hours.cjs passOfRequest 가 알아본 것)도 같은 줄을 보인다 — 1월 9일부터 결제한 것만 시간이 들어간다
const hasRule = (q) => LESSON_KINDS.has(q?.kind) || !!passOfRequest(q);
const isPassDay = (day) => day >= PASS_FROM;
const ERR = { invalid_date: "날짜는 2027-01-09 처럼 적어줘", future_date: "아직 오지 않은 날이야", too_old: "너무 오래전 날짜야", not_pending: "이미 처리된 신청이야" };

const DAY_UNKNOWN = "결제일 안 적음";
const dayUnknown = (q) => String(q?.memo || "").includes(DAY_UNKNOWN);
const knownMemo = (memo) => String(memo || "").split(" · ").filter((x) => x !== DAY_UNKNOWN).join(" · ");
// 승인을 멈출 때의 안내 — 날을 알거나 회차가 들어가지 않는 신청이면 null
const needDay = (q) => (hasRule(q) && dayUnknown(q)
  ? "**결제한 날을 아직 몰라.** 이 날로 전 규칙인지 새 규칙인지 정해져. 그로블 판매 내역에서 결제한 날을 보고 「결제한 날 고치기」에 적어줘. 그러면 승인할 수 있어." : null);

// pass = 그 신청이 시간권이면 passOfRequest 의 결과
const passText = (day, pass) => (isPassDay(day) ? `직강 시간권 ${pass.hours}시간${pass.offAir ? "(방송 안 나감)" : ""} · 새 규칙 · ${passEndsOn(day)}까지` : `${R.md(PASS_FROM)} 전에 결제한 것이라 시간권으로 안 들어감`);
const ruleText = (day, pass = null) => (pass ? passText(day, pass) : R.isNewRule(day) ? `새 규칙 · ${R.endsOn(day)}까지` : "전 규칙 · 이용 기간 없음");
// 그 신청의 결제한 날 { day, from, split? } — 원장이 고친 날 → 짝이 된 입금 알림 → 신청에 적힌 날. 읽지 못하면 던진다(어림해서 승인하지 않는다)
async function dayOf({ sbSelect }, q) {
  if (!hasRule(q) || dayUnknown(q)) return null;
  const own = q.paid_on ? String(q.paid_on).slice(0, 10) : null;
  const [fixed] = await sbSelect("admin_audit", `select=id,detail&action=eq.payreq.paid_on&target=eq.${encodeURIComponent(`payment_requests:${Number(q.id)}`)}&order=id.desc&limit=1`);
  if (fixed?.detail?.date) return { day: fixed.detail.date, from: "owner" };
  const alerts = await sbSelect("bank_alerts", `select=id,occurred_at,posted_at,received_at&match_kind=eq.payment_request&direction=eq.in&match_ref=eq.${Number(q.id)}&order=id.desc&limit=1`);
  return payDayOf(q, own, alerts[0]);
}
// 그 신청의 규칙이 갈리는 날로 가르는 payDay — 통장 글 버튼(bank-match.cjs)도 이 함수를 쓴다
const payDayOf = (q, own, alert) => (passOfRequest(q) ? payDay(own, alert, isPassDay) : payDay(own, alert));
// 두 날 가운데 하나를 고르게 하는 글 — 갈리지 않았으면 null
const splitText = (d, q = null) => (d?.split ? `**통장에 들어온 시각을 못 읽었어.** 신청한 날과 알림이 온 날이 달라서 규칙이 갈려. 통장에서 실제로 들어온 날을 보고 골라줘.\n${d.split.map((x) => `· ${x} → ${ruleText(x, passOfRequest(q))}`).join("\n")}` : null);

// 승인 단계에 보일 한 줄. d = dayOf 결과 — 없으면 신청에 적힌 날
function ruleLine(q, d = null) {
  if (!hasRule(q) || !q.paid_on) return "";
  if (dayUnknown(q)) return "\n· 결제한 날: **모름**(그로블 판매 내역에서 확인해줘)";
  if (d?.split) return "\n· 결제한 날: **아직 못 정함**";
  const day = d?.day || String(q.paid_on).slice(0, 10);
  return `\n· 결제한 날: **${day}** → ${ruleText(day, passOfRequest(q))}` + (d?.from === "alert_seen" ? "\n· 통장에 들어온 시각을 못 읽어서 알림이 온 날로 적었어. 다르면 「결제한 날 고치기」로 고쳐줘" : "");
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

module.exports = { DAY_UNKNOWN, payDayOf, ruleLine, ruleText, dayOf, splitText, fixPaidOn, dayUnknown, knownMemo, needDay };
