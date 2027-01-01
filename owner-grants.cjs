"use strict";
// ═══════════════ 원장이 회차를 넣을 때 — 「무료로 드림」 · 「수업 문제로 돌려드림」 (계약 trainer-portal-api §9.91.9) ═══════════════
//   무료로 드린 회차는 드린 날을 결제한 날로 본다. 수업 문제로 돌려드린 회차는 원래 결제한 날을 따른다(약관 제6조의2).
//   무엇인지는 회차를 넣기 **전에** admin_audit voucher.grant 한 줄로 남긴다 — 못 남기면 넣지 않는다. 표의 칸 · 함수는 바꾸지 않는다.
//   회차를 움직이는 것은 종전 그대로 §46 decide_games_adjustment 한 곳이다.
//   표시가 없는 것(트레이너가 바로 넣은 보상 · 옛 앱)은 가장 최근에 쓴 회차로 되돌아간다 — 원장이 나중에 골라 줄 수 있다(mark).
const R = require("./lesson-rules.js");
const { voucherRules } = require("./voucher-rules.cjs");

const TYPES = Object.freeze({ free: "무료로 드림", return: "수업 문제로 돌려드림" });
const CARRY = -1;                                                  // 앱을 쓰기 전부터 이어 온 회차(students.carry_games)
const MAX_GAMES = 50;                                              // §46 표의 한도
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);
const stop = (code, status = 409, extra = {}) => Object.assign(new Error(code), { stop: true, code, status, ...extra });

function ownerGrants({ sbSelect, sbInsert, sbPatch, sbRpc, vouchers }) {
  // 돌려드릴 때 고를 원래 결제 — 최근 것부터
  async function payments(studentId) {
    const sid = Number(studentId);
    const [enr, stu, staff] = await Promise.all([
      sbSelect("lesson_enrollments", `select=id,trainer_id,games_total,bonus_games,paid_amount,created_at&student_id=eq.${sid}&status=in.(active,done,paused)&order=id.desc&limit=50`),
      sbSelect("students", `select=id,name,trainer_id,carry_games&id=eq.${sid}&limit=1`),
      sbSelect("staff", "select=id,name"),
    ]);
    const name = new Map(staff.map((s) => [Number(s.id), s.name])), packs = await vouchers.packsOf(enr);
    const out = enr.map((e, i) => ({ enrollmentId: Number(e.id), games: Number(e.games_total), trainerName: name.get(Number(e.trainer_id)) || null,
      registeredOn: kstDate(e.created_at), paidOn: packs[i].paidOn, newRule: !packs[i].old, endsOn: packs[i].endsOn }));
    const carry = Number(stu[0]?.carry_games || 0);
    if (carry > 0) out.push({ enrollmentId: CARRY, games: carry, trainerName: name.get(Number(stu[0].trainer_id)) || null, registeredOn: null, paidOn: null, newRule: false, endsOn: null });
    return out;
  }
  // 고른 것이 맞는지 — 돌려드림이면 그 수강생의 결제여야 한다
  async function check(studentId, { type, enrollmentId = null }) {
    if (!Object.hasOwn(TYPES, type)) throw stop("pick_type", 400);
    if (type === "free") return { type };
    const p = (await payments(studentId)).find((x) => x.enrollmentId === Number(enrollmentId));
    if (!p) throw stop("pick_payment", 400);
    return { type, enrollmentId: p.enrollmentId, paidOn: p.paidOn };
  }
  const request = async (id) => (await sbSelect("games_adjust_requests", `select=id,student_id,trainer_id,kind,remaining_delta,status,target_session_id,decided_at,created_at&id=eq.${Number(id)}&limit=1`))[0] || null;

  // 대기 중인 요청을 고른 대로 승인한다. 반환 = decide_games_adjustment 의 답
  async function approve(reqId, choice, { staff, decidedBy = "owner" }) {
    const r = await request(reqId);
    if (!r) throw stop("not_found", 404);
    if (r.status !== "pending") throw stop("already_decided", 409, { was: r.status });
    if (!(Number(r.remaining_delta) > 0)) throw stop("not_a_grant", 400);
    const g = await check(r.student_id, choice);
    await vouchers.saveGrant(r.id, { ...g, staff });
    return sbRpc("decide_games_adjustment", { p_request_id: Number(r.id), p_approve: true, p_decided_by: decidedBy });
  }
  // 이미 들어간 회차가 무엇이었는지 나중에 고른다 — 드린 날은 그때 넣은 날이다
  async function mark(reqId, choice, { staff }) {
    const r = await request(reqId);
    if (!r) throw stop("not_found", 404);
    if (r.status !== "approved" || !(Number(r.remaining_delta) > 0)) throw stop("not_a_grant", 409);
    const g = await check(r.student_id, choice);
    await vouchers.saveGrant(r.id, { ...g, date: kstDate(r.decided_at || r.created_at), staff });
  }
  // 원장이 새로 넣는다
  async function give({ studentId, trainerId, games, reason, ...choice }, { staff }) {
    const [[s], [t]] = await Promise.all([
      sbSelect("students", `select=id&id=eq.${Number(studentId)}&merged_into=is.null&limit=1`),
      sbSelect("staff", `select=id,role&id=eq.${Number(trainerId)}&limit=1`),
    ]);
    if (!s) throw stop("student_not_found", 404);
    if (!t || !["trainer", "owner"].includes(t.role)) throw stop("trainer_not_found", 404);
    await check(studentId, choice);
    let row;
    try {
      row = await sbInsert("games_adjust_requests", { student_id: Number(studentId), trainer_id: Number(trainerId), kind: choice.type === "free" ? "other" : "compensation",
        remaining_delta: games, reason, played_at: vouchers.today(), target_session_id: null });
    } catch (e) {
      let code = null; try { code = JSON.parse(e?.body || "{}").code; } catch { /* 본문 없음 */ }
      if (code === "23505") throw stop("request_pending");
      throw e;
    }
    let out = null, err = null;
    try { out = await approve(row.id, choice, { staff }); } catch (e) { err = e; }
    if (out?.ok) return { requestId: Number(row.id), remainingAfter: out.remainingAfter ?? null };
    // 못 넣었거나 답이 끊겼다 — 아직 대기 중이면 닫고, 이미 들어갔으면 들어간 것으로 답한다(다시 눌러 두 번 들어가지 않게)
    console.error("[owner-grants] give", err?.status || err?.message || out?.error);
    await sbPatch("games_adjust_requests", `id=eq.${Number(row.id)}&status=eq.pending`, { status: "cancelled", decided_at: new Date().toISOString() });
    if ((await request(row.id))?.status === "approved") return { requestId: Number(row.id), remainingAfter: null };
    throw err?.stop ? err : stop("unavailable", 503);
  }

  // 기준일부터 넣은 회차 — 고르지 않은 것이 먼저 보이게 화면이 나눈다
  async function list() {
    const rows = (await sbSelect("games_adjust_requests", "select=id,student_id,trainer_id,kind,remaining_delta,reason,status,target_session_id,reverted_at,decided_at,created_at"
      + `&status=eq.approved&remaining_delta=gt.0&target_session_id=is.null&created_at=gte.${encodeURIComponent(R.NEW_RULES_FROM + "T00:00:00+09:00")}&order=id.desc&limit=100`))
      .filter((r) => !r.reverted_at);
    const sids = [...new Set(rows.map((r) => Number(r.student_id)))];
    const [students, staff, marks] = await Promise.all([
      sids.length ? sbSelect("students", `select=id,name&id=in.(${sids.join(",")})`) : [],
      sbSelect("staff", "select=id,name,role,active&order=id.asc"),
      vouchers.grantsOf(rows.map((r) => Number(r.id))),
    ]);
    const sn = new Map(students.map((s) => [Number(s.id), s.name])), tn = new Map(staff.map((s) => [Number(s.id), s.name]));
    return {
      today: vouchers.today(), trainers: staff.filter((s) => s.active !== false && ["trainer", "owner"].includes(s.role)).map((s) => ({ id: Number(s.id), name: s.name })),
      grants: rows.map((r) => { const g = marks.get(Number(r.id)); return { requestId: Number(r.id), studentId: Number(r.student_id), studentName: sn.get(Number(r.student_id)) || null,
        trainerName: tn.get(Number(r.trainer_id)) || null, games: Number(r.remaining_delta), reason: r.reason, givenOn: kstDate(r.decided_at || r.created_at),
        type: g?.type || null, enrollmentId: g?.enrollment_id ?? null, paidOn: g ? (g.type === "free" ? g.date : g.paid_on ?? null) : null }; }),
    };
  }
  return { payments, approve, mark, give, list, request };
}

function mountOwnerGrants(app, deps) {
  const { sbSelect, sbInsert, limit, reqOwner, onGamesChanged = null } = deps;
  const grants = ownerGrants({ ...deps, vouchers: voucherRules({ sbSelect, sbInsert, ...(deps.now ? { now: deps.now } : {}) }) });
  const route = (fn) => async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    try { res.json(await fn(req, { actorId: String(who.id), name: who.name || who.username || "owner" })); }
    catch (e) {
      if (e.stop) return res.status(e.status).json({ error: e.code });
      console.error("[owner-grants]", e?.status || e?.message); res.status(503).json({ error: "unavailable" });
    }
  };
  const idOf = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  const choiceOf = (b) => ({ type: b.type, enrollmentId: Number.isInteger(b.enrollmentId) ? b.enrollmentId : null });

  app.get("/api/owner/lesson-grants", limit("owner_grants", 60, 60_000), route(() => grants.list()));
  app.get("/api/owner/lesson-grants/payments", limit("owner_grants", 60, 60_000), route(async (req) => {
    const sid = idOf(Number(req.query.studentId));
    if (!sid) throw stop("invalid_body", 400);
    return { payments: await grants.payments(sid) };
  }));
  // { studentId, trainerId, games, reason, type, enrollmentId? } — 새로 넣기 · { requestId, type, enrollmentId? } — 넣은 것이 무엇인지 고르기
  app.post("/api/owner/lesson-grants", limit("owner_grants_write", 30, 60_000), route(async (req, staff) => {
    const b = req.body || {};
    if (b.requestId !== undefined) {
      if (!idOf(b.requestId)) throw stop("invalid_body", 400);
      await grants.mark(b.requestId, choiceOf(b), { staff });
      return { ok: true };
    }
    const reason = typeof b.reason === "string" ? b.reason.trim() : "";
    if (!idOf(b.studentId) || !idOf(b.trainerId) || !idOf(b.games) || b.games > MAX_GAMES || reason.length < 2 || reason.length > 200) throw stop("invalid_body", 400);
    const out = await grants.give({ studentId: b.studentId, trainerId: b.trainerId, games: b.games, reason, ...choiceOf(b) }, { staff });
    onGamesChanged?.([b.studentId]);
    return { ok: true, ...out };
  }));
  return grants;
}

module.exports = { ownerGrants, mountOwnerGrants, TYPES, CARRY };
