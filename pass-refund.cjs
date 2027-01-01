"use strict";
// ═══════════════ 시간권 환불 미리 보기 — GET /api/owner/refund-preview?studentId=…&on=YYYY-MM-DD (2026-12-30 오너 결정) ═══════════════
// 오늘(또는 on 날) 환불하면 얼마인지 셈해서 보여 주기만 한다. 돈을 돌려주거나 무엇을 적는 길은 만들지 않는다. 원장만 본다.
//   셈은 course-pass.cjs refundPreview 한 곳(7일 · 10% · 6개월 · 우리가 그만둘 때). 1월 9일부터 새로 산 시간권만 금액이 나온다.
//   전에 산 회차를 바꾼 시간은 전 환불 규칙이라 금액 없이 바꾸기 전 회차 수와 낸 돈만 보인다 — 바꾸기 전보다 적게 돌려주면 안 된다.
const { refundPreview, loadTerms, kstToday } = require("./course-pass.cjs");
const { loadCourseProgress } = require("./course-progress.cjs");

const isDay = (v) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === v; };

function mountPassRefund(app, { sbSelect, reqOwner, limit, today = () => kstToday() }) {
  app.get("/api/owner/refund-preview", limit("owner_refund_preview", 60, 60_000), async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    const sid = Number(req.query.studentId), on = req.query.on === undefined ? today() : String(req.query.on);
    if (!Number.isInteger(sid) || sid < 1 || !isDay(on)) return res.status(400).json({ error: "invalid_query" });
    try {
      const list = (await loadCourseProgress(sbSelect, { studentIds: [sid], hideCancelled: true, withIds: true })).get(sid) || [];
      const terms = await loadTerms(sbSelect, list.map((c) => c.courseId));
      if (!terms) throw new Error("terms");                     // 못 읽었는데 「시간권 없음」이라고 하지 않는다
      const passes = [];
      for (const c of list) {
        const term = terms.get(Number(c.courseId));
        if (!term) continue;
        const usedMinutes = c.minutesTotal - c.minutesLeft, head = { courseId: Number(c.courseId), status: c.status };
        const r = refundPreview({ term, usedMinutes, on });
        if (r.rule !== "new") { passes.push({ ...head, rule: r.rule, hours: term.hours, usedHours: usedMinutes / 60, leftHours: c.minutesLeft / 60, fromGames: term.fromGames, paidWon: term.paidWon }); continue; }
        passes.push({ ...head, rule: "new", paidOn: r.paidOn, endsOn: r.endsOn, days: r.days, paidWon: r.paidWon, hours: r.hours, usedHours: r.usedHours, leftHours: r.leftHours,
          within7Days: !!r.withinDays, ended: r.ended, usedWon: r.usedWon, feeWon: r.feeWon, refundWon: r.refundWon,
          byUsWon: refundPreview({ term, usedMinutes, on, byUs: true }).refundWon });
      }
      res.json({ studentId: sid, on, passes });
    } catch (e) { console.error("[refund-preview]", e?.status || e?.message); res.status(503).json({ error: "unavailable" }); }
  });
}
module.exports = { mountPassRefund };
