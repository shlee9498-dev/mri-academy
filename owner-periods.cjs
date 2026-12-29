"use strict";
// ═══════════════ 원장이 보는 이용 기간 — GET · POST /api/owner/lesson-periods (계약 trainer-portal-api §9.91.8) ═══════════════
//   기준일(lesson-rules.js NEW_RULES_FROM)부터 등록된 수강권 + 그 직전 한 달에 등록됐거나 결제일을 고친 것(실제 결제한 날이 다를 수 있다).
//   규칙은 등록한 날이 아니라 **결제한 날**이 정한다 — 등록이 언제든 원장이 고친 결제일을 따른다.
//   고치는 것은 두 가지뿐이고 둘 다 admin_audit 한 줄이다(표의 칸을 바꾸지 않는다 — voucher-rules.cjs 가 마지막 줄을 읽는다).
//     voucher.paid_on  결제한 날을 바로잡는다   voucher.ends_on  끝나는 날을 옮긴다(결제한 날부터 6개월보다 짧게는 안 된다 · 미룬 날은 다시 당길 수 있다)
//   /api/admin/* 밖에 둔다 — 패널 읽기전용 게이트와 무관하게 원장만 쓰는 길.
const R = require("./lesson-rules.js");
const { voucherRules } = require("./voucher-rules.cjs");

const NO_TEST = "레벨 테스트 기록 없음, 배린이반이나 주말 자유반을 들었는지 확인";
const MAX_EXTEND_MONTHS = 24, OLDEST_PAID_DAYS = 400, PAGE = 100, EARLY_DAYS = 31;
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);

function realDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
// 고쳐도 되는 값인가 — 반환 오류 코드 | null
function checkPaidOn(date, today) {
  if (!realDate(date)) return "invalid_date";
  if (date > today) return "future_date";
  return Date.parse(today) - Date.parse(date) > OLDEST_PAID_DAYS * 86400_000 ? "too_old" : null;
}
function checkEndsOn(date, pack) {
  if (!realDate(date)) return "invalid_date";
  const base = R.endsOn(pack.paidOn);
  if (!base) return "no_period";                                  // 1월 8일까지 산 것 · 결제일을 모르는 것
  if (date < base) return "before_period";
  return date > R.addMonths(base, MAX_EXTEND_MONTHS) ? "too_far" : null;
}

function mountOwnerPeriods(app, deps) {
  const { sbSelect, sbInsert, limit, reqOwner } = deps;
  const vouchers = voucherRules({ sbSelect, sbInsert, ...(deps.now ? { now: deps.now } : {}) });
  const chunks = (a) => Array.from({ length: Math.ceil(a.length / PAGE) }, (_, i) => a.slice(i * PAGE, (i + 1) * PAGE));
  const byIds = async (table, select, col, ids, more = "") =>
    (await Promise.all(chunks([...new Set(ids)]).map((c) => sbSelect(table, `select=${select}&${col}=in.(${c.join(",")})${more}`)))).flat();

  const guard = (req, res) => {
    const who = reqOwner(req);
    if (who === null) res.status(401).json({ error: "login_required" });
    else if (who === false) res.status(403).json({ error: "owner_only" });
    return who || null;
  };
  const view = (p, today) => ({ paidOn: p.paidOn, paidFrom: p.paidFrom, newRule: !p.old, endsOn: p.endsOn, extended: p.extended, ended: !!p.endsOn && p.endsOn < today });

  async function list() {
    const today = vouchers.today();
    const cols = "select=id,student_id,trainer_id,games_total,bonus_games,paid_amount,created_at&status=in.(active,done,paused)";
    const since = new Date(Date.parse(R.NEW_RULES_FROM + "T00:00:00+09:00") - EARLY_DAYS * 86400_000).toISOString();
    const [near, fixed] = await Promise.all([
      sbSelect("lesson_enrollments", `${cols}&created_at=gte.${encodeURIComponent(since)}&order=id.desc&limit=500`),
      sbSelect("admin_audit", "select=id,target&action=eq.voucher.paid_on&order=id.desc&limit=500"),
    ]);
    const seen = new Set(near.map((e) => Number(e.id)));
    const more = [...new Set(fixed.map((a) => Number(String(a.target).split(":")[1])))].filter((id) => id && !seen.has(id));
    const enr = [...near, ...(more.length ? await byIds("lesson_enrollments", cols.slice(7, cols.indexOf("&")), "id", more, "&status=in.(active,done,paused)") : [])];
    const packs = (await Promise.all(chunks(enr).map((c) => vouchers.packsOf(c)))).flat();
    // 길이를 모르고 적은 그룹 수업 — 고친 기록이 있으면 마지막 것이 옳다
    const marked = await sbSelect("admin_audit", "select=id,target&action=eq.group.session&detail->>unknown_length=eq.true&order=id.desc&limit=300");
    const sids = [...new Set(marked.map((a) => Number(String(a.target).split(":")[1])).filter(Boolean))];
    const meta = sids.length ? await vouchers.sessionsMeta(sids) : new Map();
    const open = sids.filter((id) => meta.get(id)?.unknown_length);
    const [ses, voids] = open.length ? await Promise.all([
      byIds("lesson_sessions", "id,student_id,trainer_id,played_at,games", "id", open),
      byIds("lesson_sessions", "created_by,games", "created_by", open.flatMap((id) => [`"void:${id}"`, `"void:${id}:rev"`])),
    ]) : [[], []];
    const undone = new Map();                                      // 취소한 수업(되살린 것까지 합쳐 0 이면 목록에서 뺀다)
    for (const v of voids) { const k = Number(String(v.created_by).split(":")[1]); undone.set(k, (undone.get(k) || 0) + Number(v.games)); }
    const lengthless = ses.filter((s) => Number(s.games) + (undone.get(Number(s.id)) || 0) > 0);

    const stuIds = [...enr, ...lengthless].map((r) => Number(r.student_id));
    const newStu = enr.map((e) => Number(e.student_id));
    const [students, staff, all, consults, intakes] = await Promise.all([
      stuIds.length ? byIds("students", "id,name,carry_games", "id", stuIds) : [],
      sbSelect("staff", "select=id,name"),
      newStu.length ? byIds("lesson_enrollments", "id,student_id", "student_id", newStu) : [],
      newStu.length ? byIds("consults", "student_id", "student_id", newStu, "&kind=eq.consult&status=eq.done") : [],
      newStu.length ? byIds("intake_applications", "student_id", "student_id", newStu, "&tested_at=not.is.null") : [],
    ]);
    const stu = new Map(students.map((s) => [Number(s.id), s])), tr = new Map(staff.map((s) => [Number(s.id), s.name]));
    const tested = new Set([...consults, ...intakes].map((r) => Number(r.student_id)));
    const first = new Map();                                       // 수강생 → 가장 먼저 등록된 수강권
    for (const e of all) { const k = Number(e.student_id); if (!first.has(k) || Number(e.id) < first.get(k)) first.set(k, Number(e.id)); }
    const who = (r) => ({ studentId: Number(r.student_id), studentName: stu.get(Number(r.student_id))?.name || null, trainerName: tr.get(Number(r.trainer_id)) || null });
    return {
      today, newRulesFrom: R.NEW_RULES_FROM, validMonths: R.VALID_MONTHS,
      packs: enr.map((e, i) => {
        const p = packs[i], sid = Number(e.student_id);
        const noTest = !p.old && first.get(sid) === Number(e.id) && !Number(stu.get(sid)?.carry_games || 0) && !tested.has(sid);
        return { enrollmentId: Number(e.id), ...who(e), games: Number(e.games_total), registeredOn: kstDate(e.created_at), ...(kstDate(e.created_at) < R.NEW_RULES_FROM ? { early: true } : {}), ...view(p, today), ...(noTest ? { check: NO_TEST } : {}) };
      }),
      lengthless: lengthless.map((s) => ({ lessonId: Number(s.id), ...who(s), playedAt: s.played_at, points: Number(s.games), gamesPlayed: meta.get(Number(s.id))?.matches ?? null })),
    };
  }

  app.get("/api/owner/lesson-periods", limit("owner_periods", 60, 60_000), async (req, res) => {
    if (!guard(req, res)) return;
    try { res.json(await list()); }
    catch (e) { console.error("[owner-periods] list", e?.status || e?.message); res.status(503).json({ error: "unavailable" }); }
  });

  // { enrollmentId, field: "paidOn" | "endsOn", date }
  app.post("/api/owner/lesson-periods", limit("owner_periods_write", 30, 60_000), async (req, res) => {
    const who = guard(req, res);
    if (!who) return;
    const { enrollmentId, field, date } = req.body || {};
    if (!Number.isInteger(enrollmentId) || enrollmentId <= 0 || !["paidOn", "endsOn"].includes(field)) return res.status(400).json({ error: "invalid_body" });
    try {
      const [e] = await sbSelect("lesson_enrollments", `select=id,trainer_id,games_total,bonus_games,paid_amount,created_at&id=eq.${enrollmentId}&limit=1`);
      if (!e) return res.status(404).json({ error: "enrollment_not_found" });
      const today = vouchers.today(), [before] = await vouchers.packsOf([e]);
      const bad = field === "paidOn" ? checkPaidOn(date, today) : checkEndsOn(date, before);
      if (bad) return res.status(bad === "no_period" ? 409 : 400).json({ error: bad });
      const same = field === "paidOn" ? before.paidFrom === "owner" && before.paidOn === date : before.endsOn === date;
      if (!same) await sbInsert("admin_audit", { actor_id: String(who.id), actor_name: who.name || who.username || "owner",
        action: field === "paidOn" ? "voucher.paid_on" : "voucher.ends_on", target: `lesson_enrollments:${enrollmentId}`,
        detail: { date, before: field === "paidOn" ? before.paidOn : before.endsOn, before_from: before.paidFrom } });
      const [after] = await vouchers.packsOf([e]);
      res.json({ ok: true, changed: !same, enrollmentId, ...view(after, today) });
    } catch (e) { console.error("[owner-periods] write", e?.status || e?.message); res.status(503).json({ error: "unavailable" }); }
  });
}

module.exports = { mountOwnerPeriods, checkPaidOn, checkEndsOn, NO_TEST };
