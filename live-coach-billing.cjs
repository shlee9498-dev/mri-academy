// live-coach-billing.cjs — 유비서 실시간 화면코칭 티켓 · AI 전용 포인트 차감 원장(설계서 v2.0 §3.2 · DDL §114)
//
//   ⚠️ 정산 무오염 원칙 — 이 파일이 쓰는 표는 training_tickets · ai_point_usages 둘뿐이다.
//      payments · lesson_sessions 에는 읽기도 쓰기도 하지 않는다(admin-panel.js computeTrainer 가 lesson_sessions 를
//      합산해 트레이너 급여를 계산한다 — AI 훈련이 거기 들어가면 사람 급여가 나간다).
//      scripts/live-coach-routes.test.cjs 가 가짜 DB 의 표 접근 기록으로 이 줄을 지킨다.
//
//   티켓 3종: TRIAL_3M(무료 3분 · 계정당 1회) · STD_15M(1P) · DEEP_30M(2P)
//   포인트 차감(mri_points)은 수강생 지갑 잔여식이 ai_point_usages 를 함께 빼도록 바뀐 뒤에만 연다
//   (student-portal.cjs lessonAggregate · §23 portal_remaining_games — 기존 계산을 바꾸는 일이라 오너 OK 대상).
//   그 전에는 remainingPoints 의존성이 없어 points_not_open 으로 닫혀 있다.
"use strict";
const crypto = require("node:crypto");

const TIERS = Object.freeze({
  TRIAL_3M: Object.freeze({ tier: "TRIAL_3M", durationSec: 180, visionCap: 25, points: 0, wonLater: 0, estCostKrw: 39 }),
  STD_15M: Object.freeze({ tier: "STD_15M", durationSec: 900, visionCap: 120, points: 1, wonLater: 5000, estCostKrw: 185 }),
  DEEP_30M: Object.freeze({ tier: "DEEP_30M", durationSec: 1800, visionCap: 240, points: 2, wonLater: 10000, estCostKrw: 365 }),
});
const TICKET_TABLE = "training_tickets";
const USAGE_TABLE = "ai_point_usages";

function fail(code, status = 400, extra = {}) {
  const e = new Error(code); e.code = code; e.status = status; Object.assign(e, extra); return e;
}
function ticketCode() {
  return "LCT_" + crypto.randomBytes(9).toString("hex").toUpperCase();
}
const isConflict = (e) => e && (e.status === 409 || /23505|duplicate key/.test(String(e.body || e.message || "")));

function createBilling(deps = {}) {
  const now = deps.now || Date.now;
  const db = deps.db || null;                         // { select, insert, patch } — 없으면 메모리로만 돈다(로컬 · 시험)
  const remainingPoints = deps.remainingPoints || null; // async (studentRowId) => 남은 P. 없으면 포인트 결제는 닫혀 있다
  const findStudentRow = deps.findStudentRow || null;   // async (userId) => 명부 행 id 또는 null
  const mem = { seq: 0, tickets: new Map(), usages: [] };

  const iso = () => new Date(now()).toISOString();

  async function findTrial(userId) {
    if (db) {
      const rows = await db.select(TICKET_TABLE, `select=id,ticket_code,tier,status,duration_sec,pay_method,points_spent&discord_id=eq.${encodeURIComponent(userId)}&tier=eq.TRIAL_3M&status=neq.void&limit=1`);
      return rows[0] || null;
    }
    for (const t of mem.tickets.values()) if (t.discord_id === userId && t.tier === "TRIAL_3M" && t.status !== "void") return t;
    return null;
  }

  async function insertTicket(row) {
    if (db) return db.insert(TICKET_TABLE, row);
    const t = { id: ++mem.seq, ...row };
    mem.tickets.set(t.id, t);
    return t;
  }
  async function patchTicket(id, patch) {
    if (db) { await db.patch(TICKET_TABLE, `id=eq.${id}`, patch); return; }
    const t = mem.tickets.get(id); if (t) Object.assign(t, patch);
  }

  // 무료 체험 — 계정당 평생 1회. 발급만 받고 시작하지 않은 티켓(available)은 다시 쓴다.
  async function issueTrial(user) {
    const had = await findTrial(user.id);
    if (had) {
      if (had.status === "available") return had;
      throw fail("trial_used", 409);
    }
    try {
      return await insertTicket({
        ticket_code: ticketCode(), discord_id: user.id, student_id: null, tier: "TRIAL_3M",
        duration_sec: TIERS.TRIAL_3M.durationSec, pay_method: "free_trial", points_spent: 0, price_krw: 0,
        status: "available", issued_at: iso(),
      });
    } catch (e) {
      if (isConflict(e)) throw fail("trial_used", 409);   // uq_training_tickets_free_once 가 동시 요청을 막았다
      throw e;
    }
  }

  // 운영진 시험용(owner_grant) — 결제 없이 15분 · 30분을 열어 본다. 포인트 · 돈은 움직이지 않는다.
  async function issueStaffGrant(user, tier) {
    const T = TIERS[tier];
    return insertTicket({
      ticket_code: ticketCode(), discord_id: user.id, student_id: null, tier,
      duration_sec: T.durationSec, pay_method: "owner_grant", points_spent: 0, price_krw: 0,
      status: "available", issued_at: iso(),
    });
  }

  async function committedPoints(studentRowId) {
    if (db) {
      const rows = await db.select(USAGE_TABLE, `select=points_used&student_id=eq.${studentRowId}&status=eq.committed`);
      return rows.reduce((a, r) => a + (Number(r.points_used) || 0), 0);
    }
    return mem.usages.filter((u) => u.student_id === studentRowId && u.status === "committed").reduce((a, u) => a + u.points_used, 0);
  }

  // MRI 포인트 1P(15분) · 2P(30분) — ai_point_usages 에만 적는다. 티켓 → 차감 순서, 차감이 실패하면 티켓을 void 로 돌린다.
  async function issuePoints(user, tier) {
    const T = TIERS[tier];
    if (!T || !T.points) throw fail("bad_tier", 400);
    if (!remainingPoints || !findStudentRow) throw fail("points_not_open", 409);
    const rowId = await findStudentRow(user.id);
    if (!rowId) throw fail("no_wallet", 409);
    const left = (Number(await remainingPoints(rowId)) || 0) - await committedPoints(rowId);
    if (left < T.points) throw fail("points_short", 409, { pointsLeft: Math.max(0, left) });
    const ticket = await insertTicket({
      ticket_code: ticketCode(), discord_id: user.id, student_id: rowId, tier,
      duration_sec: T.durationSec, pay_method: "mri_points", points_spent: T.points, price_krw: 0,
      status: "available", issued_at: iso(),
    });
    try {
      const usage = { student_id: rowId, discord_id: user.id, ticket_id: ticket.id, points_used: T.points, status: "committed" };
      if (db) await db.insert(USAGE_TABLE, usage); else mem.usages.push({ id: mem.usages.length + 1, ...usage });
    } catch (e) {
      await patchTicket(ticket.id, { status: "void" }).catch(() => {});
      throw e;
    }
    return ticket;
  }

  async function issue(user, tier) {
    if (!TIERS[tier]) throw fail("bad_tier", 400);
    if (tier === "TRIAL_3M") return issueTrial(user);
    if (user.isStaff) return issueStaffGrant(user, tier);
    return issuePoints(user, tier);
  }

  const markInUse = (id) => patchTicket(id, { status: "in_use" });
  const markConsumed = (id) => patchTicket(id, { status: "consumed", consumed_at: iso() });
  const markAvailable = (id) => patchTicket(id, { status: "available" });

  return {
    issue, issueTrial, issuePoints, markInUse, markConsumed, markAvailable, committedPoints,
    pointsOpen: () => !!(remainingPoints && findStudentRow),
    _mem: mem,
  };
}

module.exports = { createBilling, TIERS, TICKET_TABLE, USAGE_TABLE };
