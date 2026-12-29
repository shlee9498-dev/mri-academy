"use strict";
// ═══════════════ 그룹 레슨 기록 — 예약 「완료」 · 예약 없이 적기 · 미리보기 (계약 trainer-portal-api §9.91.5 · §9.91.6) ═══════════════
//   그룹 레슨의 P 는 여기서만 뺀다 — 완료 · 예약 없이 적기 · 고치기의 다시 세기. 음성 차감 초안(§9.80.8)은 그룹을 받지 않는다. 규칙 판정은 voucher-rules.cjs · 실제 줄은 §42 함수(record_lesson_from_booking) 또는 lesson-record.cjs.
//   4시간 수업은 붙어 있는 두 칸이어도 **수업 하나**다 — 규칙은 첫 칸을 완료할 때 정하고, 판수와 최대 P 는 두 칸을 합쳐서 센다.
//   같은 날 기록이 이미 있을 때 또 빼는 것은 「서로 다른 칸의 수업」이 확실할 때만이다:
//     · 그날 줄이 모두 다른 예약에 이어져 있다        → 따로 기록한다(붙은 칸이면 나머지만)
//     · 그날 줄이 개인 레슨 것이다(개인으로 적었거나 그날 끝난 개인 예약의 줄) → 다른 수업이다. 따로 기록한다
//     · 이어지지 않은 줄뿐이고 그날 끝난 다른 칸도 없다 → 종전 그대로 예약만 닫는다(바로 적은 수업과 겹친 것)
//     · 그 밖                                         → 아무것도 안 하고 same_day_unclear 로 멈추고 원장에게 알린다
const crypto = require("crypto");
const R = require("./lesson-rules.js");
const { deduct } = require("./voucher-rules.cjs");
const { voidRef, voidState } = require("./ops-status.cjs");

const GROUP_TYPES = new Set(["participate", "spectate"]);
const NO_P_TYPES = new Set(["course", "consult"]);        // P 를 안 쓰는 칸 — 같은 날 기록과 헷갈릴 일이 없다
const OPEN = new Set(["booked", "pending_review"]);
const PAIR_MAX_MIN = 240;                               // 두 칸을 한 수업으로 보는 최대 길이
const REQUEST_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const kstDate = (v) => new Date(Date.parse(v) + 9 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

// 같은 수강생 · 트레이너의 기록은 한 줄로 세운다(두 번 누르기 · 두 칸을 거의 같이 누르기 · 바로 적기와 완료가 겹치기).
const chains = new Map();
function lock(keys, fn) {
  const ks = [...new Set(keys)].sort();
  const prev = Promise.all(ks.map((k) => (chains.get(k) || Promise.resolve()).catch(() => {})));
  const run = prev.then(fn);
  for (const k of ks) chains.set(k, run);
  run.catch(() => {}).finally(() => { for (const k of ks) if (chains.get(k) === run) chains.delete(k); });
  return run;
}
const lockKey = (trainerId, studentId) => `${Number(trainerId)}|${Number(studentId)}`;
const bookingsOf = (m) => (Array.isArray(m?.booking_ids) ? m.booking_ids.map(Number) : []);
const pairedWith = (m) => (Array.isArray(m?.pair_with) ? m.pair_with.map(Number) : []);
const APP_ROW = new Set(["portal", "auto:bell"]);        // 앱 「완료」가 남긴 줄
const LENGTH_TEXT = "수업 길이를 골라 주세요";
const stop = (status, code, extra) => Object.assign(new Error(code), { stop: true, status, code, extra: extra || {} });

function groupLessons({ sbSelect, sbInsert, sbPatch, sbRpc, recorder, vouchers, notifyOwner = null }) {
  // 예약 머리 줄 + 칸. 없거나 꼬리 줄이면 null
  async function head(bookingId) {
    const [b] = await sbSelect("slot_bookings", `select=id,slot_id,student_id,status,duration_min,span_head_id,games_held&id=eq.${Number(bookingId)}&limit=1`);
    if (!b || b.span_head_id != null) return null;
    const [s] = await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type&id=eq.${Number(b.slot_id)}&limit=1`);
    return s ? { b, s } : null;
  }
  const startOf = (s) => Date.parse(s.slot_start);
  const endOf = (s) => startOf(s) + Number(s.duration_min || 0) * 60_000;
  const touches = (a, b) => endOf(a) === startOf(b) || endOf(b) === startOf(a);

  // 이 수강생이 이 트레이너와 앞뒤로 잡은 예약(자기 것 · 직강 · 상담 빼고) — [{ id, status, s }]
  async function neighbors(h) {
    const at = startOf(h.s), iso = (ms) => encodeURIComponent(new Date(ms).toISOString());
    const rows = await sbSelect("slot_bookings", `select=id,status,trainer_slots!inner(id,trainer_id,slot_start,duration_min,lesson_type)`
      + `&student_id=eq.${Number(h.b.student_id)}&span_head_id=is.null&status=in.(booked,pending_review,done)`
      + `&trainer_slots.trainer_id=eq.${Number(h.s.trainer_id)}&trainer_slots.slot_start=gte.${iso(at - 86400_000)}&trainer_slots.slot_start=lte.${iso(at + 86400_000)}`);
    return rows.filter((r) => Number(r.id) !== Number(h.b.id) && r.trainer_slots && !NO_P_TYPES.has(r.trainer_slots.lesson_type))
      .map((r) => ({ id: Number(r.id), status: r.status, s: r.trainer_slots }));
  }
  const pairable = (h, n) => GROUP_TYPES.has(n.s.lesson_type) && touches(h.s, n.s) && Number(h.s.duration_min || 0) + Number(n.s.duration_min || 0) <= PAIR_MAX_MIN;

  // 앞뒤 하루의 살아 있는 수업 줄(조정 · 취소 뺀 것)과 그 줄의 표시
  async function liveRows(studentId, trainerId, day) {
    const rows = await sbSelect("lesson_sessions", `select=id,played_at,games,created_by&student_id=eq.${Number(studentId)}&trainer_id=eq.${Number(trainerId)}`
      + `&played_at=gte.${addDays(day, -1)}&played_at=lte.${addDays(day, 1)}`);
    const { voided } = voidState(rows);
    const live = rows.filter((r) => Number(r.games) > 0 && !String(r.created_by || "").startsWith("adjreq:") && !voidRef(r) && !voided.has(Number(r.id)));
    const meta = live.length ? await vouchers.sessionsMeta(live.map((r) => r.id)) : new Map();
    return { live: live.map((r) => ({ ...r, meta: meta.get(Number(r.id)) || null })), voidedOn: (d) => rows.some((r) => r.played_at === d && voided.has(Number(r.id))) };
  }

  // 그날 줄 가운데 개인 레슨의 것 — 「수업 기록하기」에 개인으로 적었거나, 그날 끝난 개인 예약 「완료」의 줄
  async function personalRows(rows, near, day) {
    const plain = rows.filter((r) => !r.meta?.rule);
    if (!plain.length) return new Set();
    const said = new Map();
    for (const a of await sbSelect("admin_audit", `select=id,detail&action=eq.session.app_record&detail->>played_at=eq.${day}&order=id.asc`))
      for (const id of Array.isArray(a.detail?.session_ids) ? a.detail.session_ids : []) said.set(Number(id), a.detail.kind);
    const out = new Set(plain.filter((r) => said.get(Number(r.id)) === "personal").map((r) => Number(r.id)));
    const rest = plain.filter((r) => !said.has(Number(r.id)) && APP_ROW.has(r.created_by));
    const closed = near.filter((n) => n.status === "done" && n.s.lesson_type === "personal" && kstDate(n.s.slot_start) === day).length;
    if (rest.length && rest.length <= closed) for (const r of rest) out.add(Number(r.id));
    return out;
  }

  // 이 완료가 무엇을 하는지 정한다 — 읽기만 한다. 미리보기와 완료가 같은 함수를 쓴다.
  //   kind  new(첫 기록) · separate(같은 날 다른 수업) · second(붙은 두 칸의 둘째) · covered(이미 이 칸 몫까지 기록됨) · legacy(종전대로 닫기만)
  async function decide(h, { matches = null, pair = false, playedAt = null } = {}) {
    const studentId = Number(h.b.student_id), trainerId = Number(h.s.trainer_id), id = Number(h.b.id);
    const near = await neighbors(h);
    const partner = near.find((n) => OPEN.has(n.status) && pairable(h, n)) || null;
    // 두 칸을 한 번에 닫을 때는 어느 칸에서 눌러도 앞 칸의 수업으로 적고 앞 칸부터 닫는다(서버 두 대가 겹쳐도 DB 가 한 줄에서 차례를 세운다)
    const lead = pair && partner && startOf(partner.s) < startOf(h.s) ? partner : { id, s: h.s };
    const day = playedAt || kstDate(lead.s.slot_start);
    const far = (s) => Math.abs(Date.parse(day) - Date.parse(kstDate(s.slot_start))) > 86400_000;
    if (far(h.s) || far(lead.s)) throw stop(400, "invalid_body");
    const { live, voidedOn } = await liveRows(studentId, trainerId, day);
    const own = Number(h.s.duration_min || 0) || null;
    const base = { h, day, lead: id, partner, partners: [], voided: false, seen: live.map((r) => Number(r.id)) };

    if (live.some((r) => bookingsOf(r.meta).includes(id))) return { ...base, kind: "covered", plan: null, day: live.find((r) => bookingsOf(r.meta).includes(id)).played_at };

    // 붙은 앞(뒤) 칸이 먼저 기록돼 있다 — 그때 정한 규칙으로 두 칸을 합쳐 세고 나머지만 뺀다
    const touching = near.filter((n) => n.status === "done" && pairable(h, n)).map((n) => n.id);
    const taken = new Set(live.flatMap((r) => pairedWith(r.meta)));   // 이미 짝을 찾은 앞 칸
    const prior = live.find((r) => r.meta && !r.meta.paired && r.meta.rule && !bookingsOf(r.meta).some((b) => taken.has(b)) && bookingsOf(r.meta).some((b) => touching.includes(b))
      && Number(r.meta.minutes || 0) + Number(own || 0) <= PAIR_MAX_MIN);
    if (prior) {
      const total = Number(prior.meta.matches || 0) + Number(matches || 0);
      const plan = await vouchers.plan({ studentId, trainerId, minutes: Number(prior.meta.minutes) + own, matches: total || null, day: prior.played_at,
        rule: prior.meta.rule, already: Number(prior.games) });
      return { ...base, kind: "second", plan, prior, day: prior.played_at, minutes: own, partner: null };
    }

    const today = live.filter((r) => r.played_at === day);
    const known = today.filter((r) => bookingsOf(r.meta).length);
    let kind = "new";
    if (today.length) {
      const personal = known.length === today.length ? new Set() : await personalRows(today, near, day);
      if (known.length + personal.size === today.length) kind = "separate";
      else if (!known.length && !personal.size && !near.some((n) => n.status === "done" && kstDate(n.s.slot_start) === day)) kind = "legacy";
      else kind = "unclear";
    }
    if (kind === "legacy" || kind === "unclear") return { ...base, kind, plan: null };
    if (pair && !partner) throw stop(409, "pair_not_found");
    const partners = pair ? [partner] : [];
    const minutes = own == null ? null : own + partners.reduce((n, p) => n + Number(p.s.duration_min || 0), 0);
    const plan = await vouchers.plan({ studentId, trainerId, minutes, matches, day });
    return { ...base, kind, plan, partners, lead: partners.length ? Number(lead.id) : id, minutes, voided: voidedOn(day) };
  }

  const keyOf = (d) => crypto.createHash("sha256").update(JSON.stringify([d.kind, Number(d.h.b.id), d.partners.map((p) => p.id), d.day,
    d.plan?.rule, d.minutes ?? null, d.plan?.matches ?? null, d.plan?.games ?? null, d.plan?.fromOld ?? null, d.plan?.fromNew ?? null])).digest("hex").slice(0, 24);
  const remaining = async (studentId, trainerId) => {
    try { const v = await sbRpc("portal_remaining_for_trainer", { p_student_id: Number(studentId), p_trainer_id: Number(trainerId) }); return v == null ? null : Number(v); }
    catch (e) { console.error("group_remaining", e?.status || e?.message); return null; }
  };

  // 원장에게 알린다 — 같은 예약(예약 없이 적은 것은 수강생과 날) · 같은 까닭이면 한 번만. 못 보냈으면 다음에 다시 보낸다
  async function tell(info) {
    if (!notifyOwner) return;
    const kind = info.twice ? "twice" : info.lost ? "lost" : "unclear";
    const target = info.bookingId ? `slot_bookings:${info.bookingId}` : `students:${info.studentId}`;
    try {
      const seen = await sbSelect("admin_audit", `select=id&action=eq.group.notice&target=eq.${encodeURIComponent(target)}&detail->>kind=eq.${kind}&detail->>day=eq.${info.day}&limit=1`)
        .catch((e) => { console.error("group_notice_read", e?.status || e?.message); return []; });
      if (seen.length || (await notifyOwner(info)) === false) return;
      await sbInsert("admin_audit", { actor_id: "system", actor_name: "자동", action: "group.notice", target, detail: { kind, day: info.day } });
    } catch (e) { console.error("group_unclear_notice", e?.status || e?.message); }
  }
  // 판수는 저장됐는데 그 예약의 수업 줄이 끝내 안 이어졌는가 — 닫는 도중에 답이 끊긴 것이다
  async function lost(studentId, bookingId) {
    const of = async (action) => (await sbSelect("admin_audit", `select=id,detail&action=eq.${action}&detail->>student_id=eq.${Number(studentId)}&order=id.desc&limit=200`))
      .some((a) => bookingsOf(a.detail).includes(Number(bookingId)));
    return (await of("group.matches")) && !(await of("group.session"));
  }

  // 받은 적 있는 요청인가(requestKey) — 응답이 끊겨 다시 눌러도 다시 빼지 않고 처음 결과를 돌려준다
  async function answered(requestKey) {
    if (!requestKey) return [];
    return sbSelect("admin_audit", `select=target,detail&action=eq.group.session&detail->>request_key=eq.${requestKey}&order=id.asc`);
  }

  // 예약 「완료」. 부르는 쪽이 권한을 먼저 본다(h.s.trainer_id 의 수업으로 기록된다).
  async function complete({ staff, h, matches = null, playedAt = null, pair = false, previewKey = null, requestKey = null, confirm = null }) {
    const studentId = Number(h.b.student_id), trainerId = Number(h.s.trainer_id), id = Number(h.b.id);
    return lock([lockKey(trainerId, studentId)], async () => {
      const [again] = await answered(requestKey);
      if (again && bookingsOf(again.detail).includes(id)) {
        const d = again.detail;
        const zero = d.request_points === 0;            // 붙은 둘째 칸이라 더 빠진 것이 없던 요청
        return { resolved: true, status: "done", outcome: "recorded", repeated: true, ...numbers(zero ? 0 : d.games, zero ? 0 : d.from_old, zero ? 0 : d.from_new, d), playedAt: d.played_at || null,
                 ...(await after(studentId, trainerId)) };
      }
      const now = await head(id);                       // 잠금 안에서 다시 읽는다 — 앞 요청이 방금 닫았을 수 있다
      if (!now) throw stop(404, "not_found");
      if (!OPEN.has(now.b.status)) {
        const day = kstDate(now.s.slot_start), { live } = await liveRows(studentId, trainerId, day);
        if (await lost(studentId, id).catch((e) => { console.error("group_lost_check", id, e?.status || e?.message); return false; }))
          await tell({ bookingId: id, trainerId, studentId, day, lost: true });
        throw stop(409, live.length ? "already_recorded" : "registration_missing");
      }
      const d = await decide(now, { matches, pair, playedAt });
      if (d.kind === "unclear") {
        await tell({ bookingId: id, trainerId, studentId, day: d.day });
        throw stop(409, "same_day_unclear");
      }
      if (d.plan && !d.plan.ok) throw stop(400, d.plan.code);
      if (previewKey && d.plan && previewKey !== keyOf(d)) throw stop(409, "preview_changed");
      if (confirm) await confirm(d);                    // 원장이 다른 트레이너 것을 닫을 때의 확인 · 기록(부르는 쪽)

      const close = (games) => sbRpc("record_lesson_from_booking", { p_trainer_id: trainerId, p_booking_id: d.lead, p_games: games, p_played_at: d.day });
      if (d.kind === "covered" || d.kind === "legacy") {
        const out = await close(null);
        if (out?.error) throw stop(null, out.error);
        if (d.kind === "covered" && out?.already === "session")
          return { resolved: true, status: "done", outcome: "recorded", ...numbers(0, 0, 0, null), playedAt: d.day, pairDone: true, ...(await after(studentId, trainerId)) };
        throw stop(409, "already_recorded");
      }

      const p = d.plan, all = [id, ...d.partners.map((x) => x.id)];
      const extra = { booking_ids: all, student_id: studentId, trainer_id: trainerId, played_at: d.day, typed: matches,
        ...(requestKey ? { request_key: requestKey } : {}), ...(d.partners.length || d.kind === "second" ? { paired: true } : {}) };
      await vouchers.saveMatches(p, { target: `slot_bookings:${id}`, staff, ...extra });    // 못 남기면 여기서 던진다 — P 는 안 빠졌다
      let sessionId = null;
      if (d.kind === "second" && p.games === 0) {
        // 첫 칸에서 이미 다 빠졌다 — 예약만 닫고, 첫 줄의 표시를 두 칸 몫으로 고쳐 적는다
        const out = await close(null);
        if (out?.error) throw stop(null, out.error);
        await vouchers.linkSession({ ...p, games: Number(d.prior.games), fromOld: d.prior.meta.from_old, fromNew: d.prior.meta.from_new }, d.prior.id,
          { staff, ...extra, request_points: 0, booking_ids: [...bookingsOf(d.prior.meta), id] });
      } else {
        const out = await close(p.games);
        if (out?.error) throw stop(null, out.error);
        if (out?.recorded) sessionId = out.sessionId;
        // 함수는 그날 줄이 있으면 예약만 닫는다. 여기서 쓰는 것은 위에서 「다른 칸의 수업」이거나 「취소한 줄뿐」임을 확인한 때만이다.
        else if (out?.already === "session" && (d.kind !== "new" || d.voided)) sessionId = await writeRow({ studentId, trainerId, bookingId: d.lead, games: p.games, day: d.day });
        else {                                          // 읽은 뒤에 다른 기록이 끼어들었다 — 예약은 닫혔고 P 는 안 빠졌다. 원장이 본다
          await tell({ bookingId: id, trainerId, studentId, day: d.day });
          throw stop(409, "already_recorded");
        }
        const mine = d.kind === "second" ? { ...p, matches, minutes: d.minutes } : p;
        await vouchers.linkSession(mine, sessionId, { staff, ...extra, ...(d.kind === "second" ? { pair_with: bookingsOf(d.prior.meta) } : {}) });
      }
      // 줄 세우기는 서버 한 대 안에서만 된다 — 배포로 두 대가 겹친 사이 다른 쪽에서 같은 날 기록이 들어왔으면 원장이 보게 한다(P 는 여기서 되돌리지 않는다)
      try {
        const now2 = (await liveRows(studentId, trainerId, d.day)).live.map((r) => Number(r.id));
        if (now2.some((x) => x !== Number(sessionId) && !d.seen.includes(x))) await tell({ bookingId: id, trainerId, studentId, day: d.day, twice: true });
      } catch (e) { console.error("group_after_check", id, e?.status || e?.message); }
      let pairClosed;
      if (d.partners.length) {
        pairClosed = true;
        for (const x of all.filter((n) => n !== d.lead)) {   // 그날 줄이 생겼으므로 함수가 P 없이 예약만 닫는다
          try { const o = await sbRpc("record_lesson_from_booking", { p_trainer_id: trainerId, p_booking_id: x, p_games: null, p_played_at: d.day }); if (o?.already !== "session") pairClosed = false; }
          catch (e) { pairClosed = false; console.error("group_pair_close", x, e?.status || e?.message); }
        }
      }
      return { resolved: true, status: "done", outcome: "recorded", sessionId, ...numbers(p.games, p.fromOld, p.fromNew, { ...p, matches }), playedAt: d.day,
        ...(pairClosed === undefined ? {} : { pairClosed }), ...(d.kind === "second" ? { pairDone: true } : {}), ...(await after(studentId, trainerId)) };
    });
  }
  // 응답 숫자 — games 는 종전 뜻(빠진 P) 그대로 · points 는 같은 값 · gamesPlayed 는 적은 판수
  const numbers = (games, fromOld, fromNew, p) => ({ games: Number(games || 0), points: Number(games || 0), pointsEarlier: Number(fromOld || 0), pointsNew: Number(fromNew || 0),
    ...(p ? { gamesPlayed: p.matches ?? null, rule: p.rule, maxGames: p.cap ?? null, durationMin: p.minutes ?? null } : {}) });
  const after = async (studentId, trainerId) => { const r = await remaining(studentId, trainerId); return { remainingAfter: r, remainingWasShort: r != null && r < 0 }; };

  async function writeRow({ studentId, trainerId, bookingId, games, day }) {
    const w = await recorder.writeLessonRows({ trainerId, entries: [{ sid: studentId, games }], playedAt: day, memo: null, createdBy: "portal", closeBookings: false });
    if (!w.error && w.inserted?.length) return w.inserted[0].id;
    // 예약은 닫혔는데 P 가 안 들어갔다 — 다시 열어 둔다
    console.error("group_row_write", bookingId, "기록 실패 — 예약을 다시 연다");
    await sbPatch("slot_bookings", `id=eq.${Number(bookingId)}&status=eq.done`, { status: "booked" }).catch((e) => console.error("group_reopen", bookingId, e?.status || e?.message));
    throw stop(503, "portal_unavailable");
  }

  // 완료 전 미리보기 — 아무것도 쓰지 않는다
  async function preview({ h, matches = null, playedAt = null, pair = false }) {
    const d = await decide(h, { matches, pair, playedAt }), p = d.plan;
    const partner = d.partner ? { bookingId: d.partner.id, startAt: d.partner.s.slot_start, durationMin: Number(d.partner.s.duration_min || 0) || null } : null;
    return { kind: d.kind, day: d.day, partner, ok: d.kind !== "unclear" && (!p || p.ok), code: d.kind === "unclear" ? "same_day_unclear" : p && !p.ok ? p.code : null,
      minutes: d.kind === "second" ? Number(d.prior.meta.minutes) + Number(d.minutes || 0) : d.minutes ?? null, plan: p, previewKey: p?.ok ? keyOf(d) : null };
  }

  // ── 예약 없이 적기(POST /lessons 의 그룹) ── entries 는 부르는 쪽이 범위 · 잠긴 달을 본 뒤
  //   길이가 없이 오면(옛 앱) 1월 9일부터는 그날 아직 안 닫은 그룹 예약의 길이를 쓴다 · 그래도 모르면 받지 않는다(최대를 못 정해 적은 숫자가 그대로 빠졌다)
  async function minutesFrom(studentId, trainerId, day) {
    const rows = (await sbSelect("slot_bookings", `select=id,status,trainer_slots!inner(id,trainer_id,slot_start,duration_min,lesson_type)&student_id=eq.${Number(studentId)}`
      + `&span_head_id=is.null&status=in.(booked,pending_review)&trainer_slots.trainer_id=eq.${Number(trainerId)}`
      + `&trainer_slots.slot_start=gte.${encodeURIComponent(`${day}T00:00:00+09:00`)}&trainer_slots.slot_start=lt.${encodeURIComponent(`${addDays(day, 1)}T00:00:00+09:00`)}`))
      .map((r) => r.trainer_slots).filter((s) => s && GROUP_TYPES.has(s.lesson_type)).sort((a, b) => startOf(a) - startOf(b));
    if (!rows.length || rows.some((s, i) => i && endOf(rows[i - 1]) !== startOf(s))) return null;     // 떨어진 두 칸이면 어느 것인지 모른다
    const sum = rows.reduce((n, s) => n + Number(s.duration_min || 0), 0);
    return sum > 0 && sum <= PAIR_MAX_MIN ? sum : null;
  }
  async function plansFor({ trainerId, studentIds, day, minutes, matches }) {
    const out = [], ask = minutes == null && R.isNewRule(vouchers.today());
    for (const sid of studentIds) {
      const min = ask ? await minutesFrom(sid, trainerId, day) : minutes;
      const plan = await vouchers.plan({ studentId: sid, trainerId, minutes: min, matches, day });
      out.push({ sid, plan: ask && min == null ? { ...plan, ok: false, code: "duration_required" } : plan });
    }
    return out;
  }
  const directKey = ({ trainerId, day, minutes, matches, plans }) => crypto.createHash("sha256").update(JSON.stringify([Number(trainerId), day, minutes, matches,
    plans.map((x) => [x.sid, x.plan.minutes, x.plan.rule, x.plan.games, x.plan.fromOld, x.plan.fromNew])])).digest("hex").slice(0, 24);
  async function previewDirect({ trainerId, studentIds, day, minutes = null, matches = null }) {
    const plans = await plansFor({ trainerId, studentIds, day, minutes, matches });
    const bad = plans.find((x) => !x.plan.ok);
    return { plans, code: bad ? bad.plan.code : null, previewKey: bad ? null : directKey({ trainerId, day, minutes, matches, plans }) };
  }
  // dup(sids) = 그날 이미 기록이 있는 수강생(잠금 안에서 부른다) · 있으면 부르는 쪽이 정한 대로 던진다
  async function direct({ staff, trainerId, studentIds, day, minutes = null, matches = null, memo = null, previewKey = null, requestKey = null, dup = null }) {
    return lock(studentIds.map((s) => lockKey(trainerId, s)), async () => {
      const done = await answered(requestKey);
      if (done.length && done.every((a) => Number(a.detail?.trainer_id) === Number(trainerId)))
        return { repeated: true, rows: done.map((a) => ({ sid: Number(a.detail.student_id), sessionId: Number(String(a.target).split(":")[1]), day: a.detail.played_at,
          plan: { games: a.detail.games, fromOld: a.detail.from_old, fromNew: a.detail.from_new, matches: a.detail.matches, minutes: a.detail.minutes, rule: a.detail.rule, cap: a.detail.cap } })), closed: 0, unattachedSids: [] };
      // 같은 요청이 전에 왔는데 끝난 표시가 없다(중간에 끊겼다) — 하루 두 번이라고 보냈어도 그날 기록이 있으면 멈춘다
      const tried = requestKey ? await sbSelect("admin_audit", `select=id&action=eq.group.matches&detail->>request_key=eq.${requestKey}&limit=1`) : [];
      if (dup) await dup(tried.length > 0);
      const { plans, code, previewKey: key } = await previewDirect({ trainerId, studentIds, day, minutes, matches });
      if (code) throw stop(400, code, code === "duration_required" ? { message: LENGTH_TEXT } : null);
      if (previewKey && previewKey !== key) throw stop(409, "preview_changed");
      const extra = (sid) => ({ student_id: sid, trainer_id: Number(trainerId), played_at: day, direct: true, ...(requestKey ? { request_key: requestKey } : {}) });
      const idsOn = async (sid) => (await liveRows(sid, trainerId, day)).live.filter((r) => r.played_at === day).map((r) => Number(r.id));
      const before = new Map();
      for (const x of plans) before.set(x.sid, await idsOn(x.sid));
      for (const x of plans) await vouchers.saveMatches(x.plan, { target: `students:${x.sid}`, staff, ...extra(x.sid) });
      const w = await recorder.writeLessonRows({ trainerId, entries: plans.map((x) => ({ sid: x.sid, games: x.plan.games })), playedAt: day, memo, createdBy: "portal" });
      if (w.error) {
        if (w.uncertain) for (const x of plans) await tell({ trainerId: Number(trainerId), studentId: x.sid, day, lost: true });
        throw stop(503, "portal_unavailable");
      }
      const bySid = new Map(w.inserted.map((r) => [Number(r.student_id), r]));
      const rows = [];
      for (const x of plans) {
        const r = bySid.get(Number(x.sid));
        if (!r) continue;
        await vouchers.linkSession(x.plan, r.id, { staff, ...extra(x.sid) });
        rows.push({ sid: x.sid, sessionId: r.id, day: r.played_at, plan: x.plan });
        try {                                           // 완료와 같다 — 적는 사이 다른 서버가 같은 날 줄을 넣었으면 원장이 본다
          if ((await idsOn(x.sid)).some((id) => id !== Number(r.id) && !before.get(x.sid).includes(id))) await tell({ trainerId: Number(trainerId), studentId: x.sid, day, twice: true });
        } catch (e) { console.error("group_after_check", e?.status || e?.message); }
      }
      return { rows, closed: w.closed || 0, unattachedSids: w.unattachedSids };
    });
  }

  // 붙은 두 칸으로 나눠 적힌 수업의 다른 쪽 줄 — 살아 있는 것만. 날짜를 고쳐 멀어졌어도 찾는다
  async function mateOf(row, meta) {
    const mine = bookingsOf(meta), want = pairedWith(meta), last = new Map();
    if (!mine.length) return null;
    for (const a of await sbSelect("admin_audit", `select=id,target,detail&action=eq.group.session&detail->>student_id=eq.${Number(row.student_id)}&order=id.asc`))
      last.set(Number(String(a.target).split(":")[1]), a.detail || {});
    last.delete(Number(row.id));
    const ids = [...last].filter(([, m]) => m.rule && Number(m.trainer_id) === Number(row.trainer_id)
      && (bookingsOf(m).some((b) => want.includes(b)) || pairedWith(m).some((b) => mine.includes(b)))).map(([id]) => id);
    if (!ids.length) return null;
    const [rows, marks] = await Promise.all([sbSelect("lesson_sessions", `select=id,played_at,games,created_by&id=in.(${ids.join(",")})`),
      sbSelect("lesson_sessions", `select=id,games,created_by&created_by=in.(${ids.flatMap((id) => [`"void:${id}"`, `"void:${id}:rev"`]).join(",")})`)]);
    const { voided } = voidState([...rows, ...marks]);
    const mate = rows.filter((r) => Number(r.games) > 0 && !voided.has(Number(r.id))).pop();
    return mate ? { id: Number(mate.id), day: mate.played_at, games: Number(mate.games), meta: last.get(Number(mate.id)) } : null;
  }

  // ── 고치기 ── 저장해 둔 규칙 · 길이로 다시 센다. 표시가 없는 줄이면 null(부르는 쪽이 종전대로)
  //   붙은 두 칸이면 두 칸의 판수와 길이를 합쳐 다시 센 뒤 다른 칸에서 이미 빠진 P 를 뺀 나머지만 적는다. 다른 칸의 줄은 건드리지 않는다.
  //   나머지가 0 이면 mergeInto — 이 줄은 취소하고 다른 칸 줄에 두 칸 몫을 적는다(0P 줄은 DB 가 받지 않는다).
  //   옛 앱은 판수 칸에 빠진 P 를 채워 둔다 — 그 값이 그대로 오면 판수는 안 고친 것으로 본다.
  async function recount(row, meta, { games, durationMin }) {
    if (!meta?.rule) return null;
    const matches = games == null || (games === Number(row.games) && games !== meta.matches && durationMin == null) ? meta.matches ?? null : games;
    const minutes = durationMin ?? meta.minutes ?? null;
    const alone = deduct({ rule: meta.rule, minutes, matches });
    if (!alone.ok) return alone;
    const changed = !(minutes === (meta.minutes ?? null) && matches === (meta.matches ?? null));
    const keep = { booking_ids: bookingsOf(meta), student_id: meta.student_id, trainer_id: meta.trainer_id, ...(meta.paired ? { paired: true } : {}), ...(meta.direct ? { direct: true } : {}),
      ...(pairedWith(meta).length ? { pair_with: pairedWith(meta) } : {}) };
    const planOf = (d, P, fromOld) => ({ rule: meta.rule, minutes, matches, cap: d.cap, games: P, unknownLength: d.unknownLength, fromOld, fromNew: P - fromOld });
    if (!changed) { const P = Number(row.games), fromOld = Math.min(P, Number(meta.from_old || 0)); return { ok: true, plan: planOf(alone, P, fromOld), keep }; }   // 날짜만 고쳤다
    const mate = await mateOf(row, meta);
    const both = mate ? { minutes: minutes == null || mate.meta.minutes == null ? null : minutes + Number(mate.meta.minutes), matches: Number(matches || 0) + Number(mate.meta.matches || 0) || null } : null;
    const d = mate ? deduct({ rule: meta.rule, ...both }) : alone;
    if (!d.ok) return d;
    const P = mate ? d.games - mate.games : d.games;
    if (P <= 0) return { ok: true, plan: planOf(d, 0, 0), keep, mergeInto: { id: mate.id, day: mate.day,
      plan: { ...planOf(d, mate.games, Math.min(mate.games, Number(mate.meta.from_old || 0))), ...both },
      keep: { ...keep, booking_ids: [...new Set([...bookingsOf(mate.meta), ...keep.booking_ids])], paired: true, pair_with: undefined } } };
    // 전에 산 P 에서 빠진 몫 — 이 줄이 이미 쓴 것과 아직 남은 것까지
    const fromOld = Math.min(P, Number(meta.from_old || 0) + await vouchers.oldLeft({ studentId: row.student_id, trainerId: row.trainer_id, day: row.played_at }));
    return { ok: true, plan: planOf(d, P, fromOld), keep };
  }

  return { head, decide, liveRows, complete, preview, previewDirect, direct, recount, lock, lockKey, numbers };
}

module.exports = { groupLessons, GROUP_TYPES, REQUEST_KEY, PAIR_MAX_MIN };
