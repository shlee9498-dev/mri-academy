"use strict";
// ═══════════════ 원장이 카드 결제를 손으로 올리기 (계약 trainer-portal-api §9.92) ═══════════════
//   games = 전에 팔던 이무리 개인레슨(10 · 20 · 30회) — 1월 1일까지 결제한 것만. hours = 직강 시간권(8 · 24 · 48시간) — 1월 9일부터 결제한 것만.
//   둘 가운데 하나만 보낸다. 날이 안 맞으면 400 invalid_date(시간권을 회차로 넣거나 회차를 시간으로 넣지 않게).
//   그로블 알림을 확인하지 못했거나(비밀값이 없음) 읽지 못했을 때 쓴다. 웹훅이 만드는 것과 같은 신청 한 줄을 넣고 같은 승인 카드를 보낸다.
//   여기서는 회차가 들어가지 않는다 — 승인을 눌러야 들어간다. payment_requests 한 표에만 쓴다.
//   주문번호가 같으면 한 번만 들어간다(uq_payreq_groble_order) — 나중에 진짜 알림이 와도 두 번 들어가지 않는다.
const R = require("./lesson-rules.js");
const { checkPaidOn } = require("./owner-periods.cjs");
const { dayUnknown } = require("./payreq-paid-on.cjs");
const { OLD_CARD_LESSONS, LESSON_STOP, PASS_FROM, passOfRequest } = require("./course-hours.cjs");
const { PASSES } = require("./hour-pass.js");

const ORDER_NO = /^[A-Za-z0-9_-]{4,100}$/;
const QUANTITY_MAX = 5;
const stop = (status, code) => Object.assign(new Error(code), { stop: true, status, code });
const KEYS = new Set(["studentId", "games", "hours", "quantity", "amount", "orderNo", "paidOn"]);

function parseCardPayment(body, today) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const isPass = b.hours !== undefined;
  const item = isPass ? (b.games === undefined && PASSES.find((p) => p.hours === b.hours && p.won > 0)) : OLD_CARD_LESSONS.find((l) => l.games === b.games);
  const quantity = b.quantity === undefined ? 1 : b.quantity;
  const orderNo = typeof b.orderNo === "string" ? b.orderNo.trim() : "";
  if (Object.keys(b).some((k) => !KEYS.has(k)) || !item || !Number.isInteger(b.studentId) || b.studentId < 1
    || !Number.isInteger(quantity) || quantity < 1 || quantity > QUANTITY_MAX || !ORDER_NO.test(orderNo)) throw stop(400, "invalid_body");
  const full = item.won * quantity, amount = b.amount === undefined ? full : b.amount;     // 쿠폰을 썼으면 실제로 낸 돈을 적는다
  if (!Number.isInteger(amount) || amount < 1 || amount > full) throw stop(400, "invalid_amount");
  const wrong = checkPaidOn(b.paidOn, today);
  if (wrong) throw stop(400, wrong);
  if (isPass ? b.paidOn < PASS_FROM : b.paidOn >= LESSON_STOP) throw stop(400, "invalid_date");
  const what = isPass ? { kind: "강의", games: null, hours: item.hours * quantity, name: `이무리 직강 ${item.hours}시간` } : { kind: "판수", games: item.games * quantity, name: `이무리 개인레슨 ${item.games}회` };
  return { studentId: b.studentId, ...what, quantity, amount, orderNo, paidOn: b.paidOn };
}

function mountOwnerCardPayment(app, { sbSelect, createPayreq, payreqCard, limit, reqOwner, today = () => R.kstToday() }) {
  app.post("/api/owner/card-payments", limit("owner_card_payment", 20, 60_000), async (req, res) => {
    const who = reqOwner(req);
    if (who === null) return res.status(401).json({ error: "login_required" });
    if (who === false) return res.status(403).json({ error: "owner_only" });
    try {
      const p = parseCardPayment(req.body, today());
      const [stu] = await sbSelect("students", `select=id,name&id=eq.${p.studentId}&merged_into=is.null&limit=1`);
      if (!stu) throw stop(404, "student_not_found");
      const [lead] = await sbSelect("staff", "select=id,name&role=eq.owner&active=eq.true&order=id.asc&limit=1");
      if (!lead) throw stop(503, "unavailable");
      const find = async () => (await sbSelect("payment_requests",
        `select=*&pay_channel=eq.groble&deposit_ref=in.(${encodeURIComponent(p.orderNo)},${encodeURIComponent(`groble:${p.orderNo}`)})&status=in.(pending,approved)&limit=1`))[0] || null;
      const card = (r, note) => Promise.resolve(payreqCard?.(r, { from: "groble", ...(note ? { note } : {}) })).then((v) => v === true).catch(() => false);
      // 대기 중인 신청이 이미 있으면(손 · 웹훅 · 앱) 새로 만들지 않고 그 카드를 다시 보낸다 — 카드가 못 나간 신청도 여기서 살린다.
      //   적은 내용이 다르면 카드는 보내되 409 로 알린다. 원장이 그 카드를 반려하고 다시 올린다.
      const again = async (r) => {
        if (r.status !== "pending") throw stop(409, "order_used");
        const same = r.kind === p.kind && (p.hours ? passOfRequest(r)?.hours === p.hours : Number(r.games) === p.games) && Number(r.amount) === p.amount && (dayUnknown(r) || String(r.paid_on || "").slice(0, 10) === p.paidOn)      // 날을 모르는 신청은 승인할 때 적는다
          && (r.student_id == null || Number(r.student_id) === Number(stu.id));
        const cardSent = await card(r, "다시 보냄");
        if (!same) throw stop(409, cardSent ? "order_diff" : "order_diff_unsent");
        return res.json({ ok: true, requestId: Number(r.id), cardSent, repeated: true });
      };
      const used = await find();
      if (used) return await again(used);
      let row;
      try {
        row = await createPayreq({
          status: "pending", pay_channel: "groble", student_id: stu.id, student_name: stu.name, trainer_id: lead.id, trainer_name: lead.name,
          kind: p.kind, games: p.games, quantity: p.quantity, amount: p.amount, paid_on: p.paidOn, deposit_ref: p.orderNo,
          memo: `원장이 손으로 올림 · ${p.name}${p.quantity > 1 ? ` × ${p.quantity}` : ""}`, requested_by: "groble:owner",
        });
      } catch (e) {
        if (e?.status === 409 || /23505/.test(String(e?.body || e?.message))) {
          const first = await find();                      // 같은 순간에 다른 길로 들어왔다. 없으면 다른 까닭이라 503
          if (first) return await again(first);
        }
        throw e;
      }
      if (Array.isArray(row)) row = row[0];
      res.json({ ok: true, requestId: Number(row.id), cardSent: await card(row) });
    } catch (e) {
      if (e.stop) return res.status(e.status).json({ error: e.code });
      console.error("[owner-card-payment]", e?.status || e?.message);
      res.status(503).json({ error: "unavailable" });
    }
  });
}

module.exports = { parseCardPayment, mountOwnerCardPayment };
