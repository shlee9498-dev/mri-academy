"use strict";
// ═══════════════ 새 신청은 누구 앞으로 가나 · 언제 못 받나 — 한 곳 (계약 trainer-portal-api §9.91) ═══════════════
// 개인레슨 · 그룹 레슨 새 신청은 원장(이무리)이 직접 받는다. 어느 길로 들어오든(사이트 · 앱 · 입금 · 상담) **마지막에 정해진 트레이너**를 보고 여기서 정한다.
// ⚠️ 이미 있는 담당 · 예약 · 지난 수업 · 정산은 이 파일을 보지 않는다. 바꾸는 것은 새로 들어오는 것뿐이다.
const { isClosedId, isClosedName, isClosedUtm } = require("./closed-trainers.cjs");

// 받는지 — "open" | "closed". index.html <main data-personal> 은 여기 personal 과 같은 값이어야 한다(scripts/site-renewal.test.cjs 가 견준다)
const INTAKE = Object.freeze({ personal: "open", group: "open" });
const LEAD_NAME = "이무리";

// 듣던 분만 이어서 받는 트레이너 — 새 신청은 원장에게, 듣던 분의 구매 · 예약 · 담당은 그대로. 지금은 없다(새로 안 받는 사람은 closed-trainers.cjs)
//   넣는 모양: Object.freeze({ id, utm, name })
const CURRENT_ONLY = Object.freeze([]);
const ONLY_IDS = new Set(CURRENT_ONLY.map((c) => c.id));
const isCurrentOnlyId = (id) => id != null && id !== "" && ONLY_IDS.has(Number(id));
const isCurrentOnlyName = (name) => { const n = String(name ?? "").trim(); return !!n && CURRENT_ONLY.some((c) => n === c.name || n === `${c.name} 트레이너`); };
const isCurrentOnlyUtm = (utm) => { const u = String(utm ?? "").trim().toLowerCase(); return !!u && CURRENT_ONLY.some((c) => u === c.utm); };
// 처음 온 분이 고를 수 있는 사람인가(새로 안 받는 사람 · 듣던 분만 받는 사람은 아니다)
const openForNew = (id) => id != null && !isClosedId(id) && !isCurrentOnlyId(id);

// ── 고를 수 없는 시간(KST · 2027-01-01 오너 확정 · 수·일 18:30~22:00 불가) — 1분이라도 걸치면 안 되고, 맞닿는 것은 괜찮다.
//   신청 · 앱의 시간 남기기 · 예약이 모두 이 한 곳을 본다. apply.html 의 BLOCKED 도 같이 바꾼다.
const BLOCKED = Object.freeze([
  Object.freeze({ day: "wed", from: "18:30", to: "22:00" }),
  Object.freeze({ day: "sun", from: "18:30", to: "22:00" }),
]);
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const toMin = (hm) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || "")); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
const dayOfYmd = (ymd) => DAY_KEYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
const overlapsBlocked = (day, startMin, endMin) => BLOCKED.some((b) => b.day === day && startMin < toMin(b.to) && endMin > toMin(b.from));
const KST = 9 * 3600_000;
function blockedAt(startIso, durationMin) {
  const t = Date.parse(startIso); if (!Number.isFinite(t)) return false;
  const k = new Date(t + KST), s = k.getUTCHours() * 60 + k.getUTCMinutes();
  return overlapsBlocked(DAY_KEYS[k.getUTCDay()], s, s + (Number(durationMin) || 30));
}
const BLOCKED_TEXT = "수요일과 일요일 18:30~22:00은 고를 수 없어요. 다른 시간을 골라 주세요";
// 예약 화면의 원장 칸이 막힌 시간에 걸치나 — 직강 칸은 그 시간의 주인이라 막지 않는다(레슨 · 레벨 테스트는 막는다)
const blockedLeadSlot = (slot, leadId) => !!slot && leadId != null && Number(slot.trainer_id) === Number(leadId)
  && slot.lesson_type !== "course" && blockedAt(slot.slot_start, slot.duration_min);

// ── 수강생이 지금까지 누구에게 배웠나(명부 담당 · 살아 있는 등록 · 최근 90일 수업)
const RECENT_DAYS = 90;
async function loadTrace(sbSelect, studentId, { now = Date.now() } = {}) {
  const sid = Number(studentId);
  const since = new Date(now + KST - RECENT_DAYS * 86400_000).toISOString().slice(0, 10);
  const [stu, enr, sess] = await Promise.all([
    sbSelect("students", `select=trainer_id&id=eq.${sid}&limit=1`),
    sbSelect("lesson_enrollments", `select=trainer_id,status&student_id=eq.${sid}`),
    sbSelect("lesson_sessions", `select=trainer_id,played_at&student_id=eq.${sid}&trainer_id=not.is.null&order=played_at.desc&limit=1000`),
  ]);
  const assigned = stu[0]?.trainer_id ?? null;
  const live = enr.filter((e) => ["active", "paused"].includes(e.status) && e.trainer_id != null).map((e) => Number(e.trainer_id));
  const recent = sess.filter((s) => s.trainer_id != null && String(s.played_at || "") >= since).map((s) => Number(s.trainer_id));
  return {
    assigned: assigned == null ? null : Number(assigned),
    trainers: new Set([...(assigned == null ? [] : [Number(assigned)]), ...live, ...recent]),
    closed: isClosedId(assigned) || enr.some((e) => isClosedId(e.trainer_id)) || sess.some((s) => isClosedId(s.trainer_id)),
  };
}
const isCurrentStudentOf = (trace, id) => !!trace && trace.trainers.has(Number(id));

// 새 결제 · 새 신청의 담당 — 마지막에 정해진 사람(target)을 보고 한 번에 정한다. null = 비워 두고 원장이 버튼으로 고른다(§9.90)
//   ① 새 신청을 받는 사람 → 그대로  ② 듣던 분만 받는 사람 → 듣던 분이면 그대로  ③ 그 밖(새로 안 받는 사람 · 아무도 없음) → 원장
//   ③에서 전에 새로 안 받는 사람에게 배운 자취가 있으면 비운다(원장이 정하기 전에 이름을 먼저 보이지 않는다). 자취를 못 읽었으면(trace=null) 비운다.
function settleTrainer({ target, trace, leadId }) {
  const t = target == null || target === "" ? null : Number(target);
  if (openForNew(t)) return t;
  if (!trace) return null;
  if (isCurrentOnlyId(t) && isCurrentStudentOf(trace, t)) return t;
  return trace.closed ? null : (leadId ?? null);
}

// ── 사이트 신청(/api/apply)의 담당 칸 — 처음 온 분은 무엇을 적었든 원장. 「이미 배우고 있어요」는 적은 대로 두고 사람이 명부와 견준다.
//   화면에 돌려주는 답은 두 경우가 똑같다(명부에 있는지 없는지를 말하지 않는다).
const RETURNING_MARK = "이미 배우는 분이라고 적음";
function applyRoute(b) {
  const typed = String((b && b.trainer) || "").trim().slice(0, 30);
  const returning = !!b && (b.returning === true || b.returning === "true");
  if (returning) return { returning, trainerName: typed || null, typed, memo: RETURNING_MARK,
    note: [{ name: "↩️ 이미 배우고 있어요", value: `${typed ? `지금 배우는 트레이너로 「${typed}」 이라고 적었어요. ` : ""}명부에서 담당을 확인해 주세요`, inline: false }] };
  const other = typed && typed !== LEAD_NAME ? typed : null;
  const utm = b && b.utm_content;
  const only = isCurrentOnlyName(typed) || isCurrentOnlyUtm(utm) || isClosedName(typed) || isClosedUtm(utm);
  return { returning, trainerName: LEAD_NAME, typed, memo: other ? `신청서에 적은 트레이너: ${other}` : null,
    note: only ? [{ name: "↪️ 새 신청", value: "고르고 온 트레이너는 새 신청을 안 받아요. 원장이 받는 신청으로 넣었어요", inline: false }] : [] };
}

// 원장 DM(운영진용 말투) · 수강생 완료 화면 한 줄 — 시간이 정해졌다고 말하지 않는다
const ownerNotice = ({ id, applyType, nick, windows, returning }) => [
  `📥 새 신청${id ? ` #${id}` : ""} · ${applyType || "구분 없음"}${returning ? " · 이미 배우는 분이라고 적음(명부 확인)" : ""}`,
  nick ? `닉 ${nick}` : null, windows ? `원하는 시간 ${windows}`.slice(0, 900) : null, "시간은 아직 안 정해졌어"].filter(Boolean).join("\n");
const RECEIVED_TEXT = "받았어요. 확인하고 알려 드릴게요";

module.exports = { ownerNotice, RECEIVED_TEXT, INTAKE, LEAD_NAME, CURRENT_ONLY, isCurrentOnlyId, isCurrentOnlyName, isCurrentOnlyUtm, openForNew,
  BLOCKED, BLOCKED_TEXT, toMin, dayOfYmd, overlapsBlocked, blockedAt, blockedLeadSlot,
  loadTrace, isCurrentStudentOf, settleTrainer, applyRoute, RETURNING_MARK };
