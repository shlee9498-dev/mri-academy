"use strict";
// ═══════════════ 직강 시간권 — 서버가 DB 에 묻는 곳 (2026-12-30 오너 결정 · 1월 9일부터) ═══════════════
// 어느 규칙인지, 취소하면 무엇이 빠지는지는 DB 함수(course_cancel_info) 한 곳이 정한다. 여기는 묻고 옮기기만 한다(docs/course-cancel-info.md).
//   DB 에 새 표와 함수(§127)가 아직 없으면 전과 똑같이 움직인다: 새 값은 아무 데도 안 보내고, 출석은 전 함수로 적는다.
//   읽기에 실패해도 짐작해서 규칙을 정하지 않는다. 그 값만 빼고 보낸다.
const HP = require("./hour-pass.js");

const RETRY_MS = 60_000;                       // 표나 함수가 없으면 이만큼 뒤에 다시 본다(서버를 다시 켜지 않아도 된다)
const INFO_KEYS = ["newRule", "until", "warnUntil", "ifNow", "warningNo", "deductMinutes", "noShowMinutes", "nextChangeAt"];
const WARN_MAX = 3;
const kstToday = (ms = Date.now()) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

// 회차 → 분. DB course_minutes_ 와 같은 12분 눈금(0.33회 = 60분 · 0.6회 = 108분 · 2.67회 = 480분)
function minutesOf(units) {
  if (units === null || units === undefined || units === "" || !Number.isFinite(Number(units))) return null;
  const n = Number((Number(units) * 15).toFixed(6));
  return Math.sign(n) * Math.round(Math.abs(n)) * 12 + 0;
}
const missingObject = (e) => e?.status === 404 || /PGRST20[25]|42P01|42883/.test(String(e?.body || e?.message || ""));

// 표가 없는 것을 잠깐 기억한다 — 읽는 함수마다 따로
const absent = new WeakMap();
const isAbsent = (fn, name) => (absent.get(fn)?.get(name) || 0) > Date.now();
const markAbsent = (fn, name) => { if (!absent.has(fn)) absent.set(fn, new Map()); absent.get(fn).set(name, Date.now() + RETRY_MS); };

// 시간으로 세는 강의의 조건 — Map<강의 번호, { origin, newRule, hours, paidOn, paidWon, offAir, endsOn, fromGames, deductedUnits }>
//   줄이 없는 강의(전에 산 회차)는 들어 있지 않다. 표가 없으면 빈 Map. 다른 이유로 못 읽으면 null(부르는 쪽이 새 값을 안 보낸다)
async function loadTerms(sbSelect, courseIds) {
  const ids = [...new Set((courseIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length || isAbsent(sbSelect, "course_terms")) return new Map();
  try {
    const rows = await sbSelect("course_terms", `select=course_id,origin,hours,paid_on,paid_won,off_air,ends_on,from_games&course_id=in.(${ids.join(",")})`);
    const out = new Map((Array.isArray(rows) ? rows : []).filter((r) => r && r.course_id != null && (r.origin === "pass" || r.origin === "converted")).map((r) => [Number(r.course_id), {
      origin: r.origin, newRule: r.origin === "pass", hours: Number(r.hours), paidOn: r.paid_on || null, paidWon: r.paid_won == null ? null : Number(r.paid_won),
      offAir: r.off_air === true, endsOn: r.ends_on || null, fromGames: r.from_games ?? null, deductedUnits: 0,
    }]));
    if (!out.size) return out;
    const strikes = await sbSelect("course_strikes", `select=course_id,units&course_id=in.(${[...out.keys()].join(",")})&voided_at=is.null&units=neq.0`);
    for (const s of strikes || []) { const t = out.get(Number(s.course_id)); if (t) t.deductedUnits = Math.round((t.deductedUnits + Number(s.units || 0)) * 100) / 100; }
    return out;
  } catch (e) {
    if (missingObject(e)) { markAbsent(sbSelect, "course_terms"); return new Map(); }
    console.error("course_terms_read", e?.status || e?.message);
    return null;
  }
}
// 이용 기간이 끝난 시간권인가 — 끝나는 날까지는 쓴다
const isEnded = (term, day = kstToday()) => !!(term && term.endsOn && term.endsOn < day);

// 출석 때 고를 수 있는 시간 — 여럿이 듣는 직강에서 시간으로 산 분만. 아니면 null
//   최대 = 그날 연 길이와 남은 시간 가운데 작은 쪽(1시간이 안 되는 자투리는 버리고 적어도 1시간) · 처음 값 = 3시간과 최대 가운데 작은 쪽
function hourlyOf(term, unitsLeft, { durationMin, capacity } = {}) {
  if (!term || capacity === 1 || !(Number(durationMin) > 0)) return null;
  const left = minutesOf(unitsLeft);
  const max = Math.max(60, Math.floor(Math.min(Number(durationMin), left == null ? Infinity : left) / 60) * 60);
  return { defaultMinutes: Math.min(180, max), maxMinutes: max };
}
const minutesOut = (term, unitsLeft) => (term ? { minutesLeft: minutesOf(unitsLeft), minutesTotal: term.hours * 60 } : {});
// 본문의 분 — 60 의 배수 · 8시간까지. 최대를 넘는지는 DB 가 본다
const minutesOk = (m) => Number.isInteger(m) && m >= 60 && m <= 480 && m % 60 === 0;

// 돌려드리는 돈 미리 보기 — 셈만 한다. 돈을 보내거나 적는 길은 만들지 않는다(2026-12-30 오너)
//   new 규칙(1월 9일부터 새로 산 시간권)만. 전에 산 회차와 바꾼 시간은 전 환불 규칙이라 { rule: "old" } 로만 답한다.
//   쓴 시간에는 늦은 취소와 불참으로 빠진 시간도 든다. 지난 날 수는 결제한 다음 날이 1일째다(1월 9일 결제면 16일까지 7일 안).
//   byUs = 우리가 수업을 그만두는 때 — 기간 안에 남은 시간 값을 10% 빼지 않고 전부
function refundPreview({ term, usedMinutes, on = kstToday(), byUs = false }) {
  if (!term) return null;
  if (!term.newRule) return { rule: "old" };
  if (!(term.paidWon > 0) || !(term.hours > 0) || !term.paidOn || !Number.isFinite(usedMinutes)) return { rule: "unknown" };
  const days = Math.round((Date.parse(`${on}T00:00:00Z`) - Date.parse(`${term.paidOn}T00:00:00Z`)) / 86400_000);
  const used = Math.max(0, usedMinutes) / 60, left = Math.max(0, term.hours - used);
  const base = { rule: "new", paidOn: term.paidOn, endsOn: term.endsOn, on, days, paidWon: term.paidWon, hours: term.hours, usedHours: used, leftHours: left, byUs: !!byUs };
  if (days < 0) return { ...base, rule: "unknown" };
  if (isEnded(term, on)) return { ...base, ended: true, usedWon: null, feeWon: 0, refundWon: 0 };
  const late = !byUs && days > HP.REFUND_DAYS;
  return { ...base, ended: false, withinDays: days <= HP.REFUND_DAYS, usedWon: Math.round(term.paidWon / term.hours * used),
    feeWon: late ? Math.round(term.paidWon * HP.REFUND_FEE / 100) : 0, refundWon: left > 0 ? HP.refundWon(term.paidWon, term.hours, used, late ? days : 0) : 0 };
}

// DB 함수 부르기 — { cancelInfo, cancelInfos, originKeys, studentCancelInfo, recordAttendance, correctAttendance, cancelAttendance }
function coursePass({ sbSelect, sbRpc }) {
  // 새 함수가 있으면 새 것, 없으면(404) 전 함수. 다른 실패는 그대로 던진다
  async function rpcOr(name, args, fallback) {
    if (!isAbsent(sbRpc, name)) {
      try { return await sbRpc(name, args); }
      catch (e) { if (!missingObject(e)) throw e; markAbsent(sbRpc, name); }
    }
    return fallback();
  }
  const pick = (r) => (r && typeof r === "object" && !r.error && typeof r.newRule === "boolean" ? Object.fromEntries(INFO_KEYS.map((k) => [k, r[k] ?? null])) : null);

  // 취소 값 여럿 — items = [{ studentId, bookingId?, slotId?, courseId? }] · 같은 순서로 { info, courseId } 또는 null
  async function cancelInfos(items) {
    if (!items.length || !sbRpc) return [];
    try {
      const out = await rpcOr("course_cancel_infos", { p_items: items }, () => null);
      return items.map((_, i) => { const info = pick(out?.[i]); return info ? { info, courseId: out[i].courseId == null ? null : Number(out[i].courseId) } : null; });
    } catch (e) { console.error("course_cancel_infos", e?.status || e?.message); return items.map(() => null); }
  }
  // 하나 — 응답에 그대로 펼친다: { cancelInfo } 또는 {}
  async function cancelInfo(item) {
    const [r] = await cancelInfos([item]);
    return r ? { cancelInfo: r.info } : {};
  }
  // 산 방식 — cancelInfos 의 결과를 받아 같은 순서로 { courseOrigin } 또는 {}. 수강생 앱의 예약 응답에만 쓴다
  //   units = 전에 산 회차(표에 줄이 없음) · converted = 그 회차를 바꾼 시간 · pass = 새 시간권
  //   표를 못 읽었거나, 강의를 모르거나, 취소 규칙(newRule)과 안 맞으면 짐작하지 않고 키를 뺀다
  async function originKeys(results) {
    const ids = [...new Set(results.map((r) => r?.courseId).filter((id) => id != null))];
    if (!ids.length || isAbsent(sbSelect, "course_terms")) return results.map(() => ({}));
    try {
      const rows = await sbSelect("course_terms", `select=course_id,origin&course_id=in.(${ids.join(",")})`);
      if (!Array.isArray(rows)) throw new Error("not_rows");
      const byId = new Map(rows.map((r) => [Number(r.course_id), r.origin]));
      return results.map((r) => {
        if (r?.courseId == null) return {};
        const o = byId.has(r.courseId) ? byId.get(r.courseId) : "units";
        return (o === "pass" ? r.info.newRule : (o === "units" || o === "converted") && !r.info.newRule) ? { courseOrigin: o } : {};
      });
    } catch (e) {
      if (missingObject(e)) markAbsent(sbSelect, "course_terms"); else console.error("course_origin_read", e?.status || e?.message);
      return results.map(() => ({}));
    }
  }
  // 수강생 앱의 예약 하나 — { cancelInfo, courseOrigin } 가운데 아는 것만
  async function studentCancelInfo(item) {
    const out = await cancelInfos([item]), [origin] = await originKeys(out);
    return out[0] ? { cancelInfo: out[0].info, ...origin } : {};
  }
  // 출석 — minutes(= [{ studentId, minutes }])를 보냈는데 새 함수가 없으면 아무것도 쓰지 않는다
  const recordAttendance = (args, minutes) => rpcOr("record_course_hours", { ...args, p_minutes: minutes ?? null },
    () => (minutes ? { error: "invalid_minutes" } : sbRpc("record_course_attendance", args)));
  const correctAttendance = (args, minutes) => rpcOr("correct_course_hours", { ...args, p_minutes: minutes ?? null },
    () => (minutes != null ? { error: "invalid_minutes" } : sbRpc("correct_course_attendance", args)));
  // 출석 취소 — 기본은 우리 사정이라 아무것도 안 빠진다. noShow 를 주면 불참 규칙대로 빠진다(시간으로 산 분만)
  const cancelAttendance = (args, noShow) => rpcOr("cancel_course_hours", { ...args, p_no_show: noShow === true }, () => sbRpc("cancel_course_attendance", args));
  return { cancelInfos, cancelInfo, originKeys, studentCancelInfo, recordAttendance, correctAttendance, cancelAttendance, terms: (ids) => loadTerms(sbSelect, ids) };
}

module.exports = { coursePass, loadTerms, missingObject, minutesOf, minutesOut, minutesOk, hourlyOf, isEnded, refundPreview, INFO_KEYS, WARN_MAX, kstToday };
