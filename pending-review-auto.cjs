"use strict";
// ═══════════════ 「완료 확인 필요」(pending_review) 자동 정리 — 매일 04:00 KST 한 번 (q_1797593600000 · Draft) ═══════════════
// 원장 화면 「완료 확인 필요 N」 = slot_bookings.status = 'pending_review'(§23g · 칸 시작 + 48시간 지나도 안 닫힌 예약).
// 이 모듈이 하는 일(세 갈래 · 판정은 순수 함수 plan() 하나):
//   A. 칸 시작 + 3시간이 지난 pending_review 예약 → 같은 학생 · 같은 트레이너의 수업 기록(lesson_sessions)이
//      칸 날짜(KST) ±3일 안에 있으면 예약만 'done' 으로 닫는다. **lesson_sessions 는 읽기만** — 판수를 새로 깎지 않는다.
//      (기록이 이미 판수를 뺐고, 예약의 선차감 games_held 는 done 이 되면 합계에서 빠질 뿐 칸 값은 그대로 둔다.)
//      맞춘 기록 번호는 ops_state 줄(done[예약].sessionId)과 원장 「AI가 판단한 것」 줄에 남는다(slot_bookings 에 메모 칸이 없다).
//   B. 맞는 기록이 없으면 그 칸 트레이너에게 유비서(디코 봇) DM 한 번 — 수강생은 디코 닉으로 · 「진행함 / 취소」 버튼.
//      ⚠️ 실발송 스위치 기본 꺼짐: env PENDING_REVIEW_DM_SEND === "1" 일 때만 보낸다. 꺼져 있으면 보낼 글을 dry 로그로만 남긴다.
//      멱등 키 = 예약 id — asked[예약] 줄이 있으면(보냄 · 보내는 중) 다시 보내지 않는다. 보내기 **전에** 줄을 먼저 적는다.
//   C. 실제로 보낸 DM 이 72시간 동안 답이 없으면 → status 'cancelled' · cancel_by 'auto' · cancel_reason '기록 없음 자동 정리'
//      + 원장 「AI가 판단한 것」 줄 하나. 드라이런(안 보낸 줄)은 72시간이 지나도 취소하지 않는다.
//      ⚠️ cancel_by 'auto' 는 chk_slot_bookings_cancel_by(§107: student · trainer · owner · system) 밖이다 →
//         DDL §121(제약 교체 · 오너 OK 대상)이 먼저 실행돼야 한다. 그 전에는 PATCH 가 23514 로 실패하고 줄에 error 로 남는다.
// 건드리지 않는 것: lesson_sessions 쓰기 · games_held · 판수 · 결제 · 정산 · 테스트 계정 · done/no_show/cancelled 로 이미 닫힌 예약.
// 기록 = ops_state 'pending-review-auto' 한 줄(DDL 없음) — { asked, done, cancelled, log }. 30일 지나면 지운다.
const { isTestStudent } = require("./test-accounts.cjs");
const { lessonRowsOf } = require("./ops-status.cjs");   // 수업 기록 행 판정 한 벌 — 판수 조정 · 정정 · 취소한 기록(§9.29)은 수업이 아니다

const STATE_KEY = "pending-review-auto";
const RUN_AT = "04:00";                      // 매일 04:00 KST(maybeRunDaily 와 같은 축)
const HOUR = 3600_000;
const DAY = 86400_000;
const SETTLE_AFTER_MS = 3 * HOUR;            // A · B 대상 = 칸 시작 + 3시간 경과
const MATCH_DAYS = 3;                        // 같은 학생 · 트레이너 기록을 칸 날짜 ±3일 안에서 찾는다
const NO_REPLY_MS = 72 * HOUR;               // C — DM 보낸 뒤 72시간 무응답이면 자동 취소
const MAX_SEND_TRIES = 2;                    // DM 실패(막힘 · 봇 없음)면 다음 날 한 번 더 · 그 뒤로는 사람 몫
const KEEP_MS = 30 * DAY;
const PER_RUN = 50;                          // 한 번에 손대는 예약 상한
const CANCEL_BY = "auto";
const CANCEL_REASON = "기록 없음 자동 정리";
const TRAINER_CANCEL_REASON = "트레이너 확인 · 수업 안 함";
const BUTTON_PREFIX = "prauto";              // customId = prauto:held:<예약> · prauto:cancel:<예약>

const kstDate = (ms) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);
const dayNo = (ymd) => Math.round(Date.parse(`${ymd}T00:00:00Z`) / DAY);
const whenText = (iso) => {
  const d = new Date(Date.parse(iso) + 9 * HOUR).toISOString();
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} ${d.slice(11, 16)}`;
};
// 실발송 스위치 — 정확히 "1" 일 때만 켜진다(빈 값 · "true" · "0" 전부 꺼짐)
const sendEnabled = (env = process.env) => env.PENDING_REVIEW_DM_SEND === "1";

// 칸 날짜 ±3일 안의 같은 학생 · 같은 트레이너 기록(순수) — 날짜가 가까운 것 · 같으면 번호 작은 것. used = 이미 다른 예약에 맞춘 기록
function matchSession(booking, slot, sessions, used = new Set()) {
  const day = dayNo(kstDate(Date.parse(slot.slot_start)));
  let best = null;
  for (const s of sessions || []) {
    if (!s || used.has(s.id)) continue;
    if (Number(s.student_id) !== Number(booking.student_id) || Number(s.trainer_id) !== Number(slot.trainer_id)) continue;
    const ymd = String(s.played_at || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) continue;
    const gap = Math.abs(dayNo(ymd) - day);
    if (gap > MATCH_DAYS) continue;
    if (!best || gap < best.gap || (gap === best.gap && s.id < best.s.id)) best = { s, gap };
  }
  return best ? best.s : null;
}

// 오늘 할 일(순수 · 시험 대상) — books: pending_review 머리 줄 · slots: Map 칸 id → 칸 · sessions: 기간 안 기록
//   돌려줌 { done: [{bookingId, sessionId, ...}], ask: [...], expire: [...] } — 쓰기는 하지 않는다.
function plan(books, slots, sessions, st, nowMs, { send = false } = {}) {
  st = st || {};
  const asked = st.asked || {}, done = st.done || {}, cancelled = st.cancelled || {};
  const used = new Set(Object.values(done).map((d) => d && d.sessionId).filter((x) => x != null));
  const out = { done: [], ask: [], expire: [] };
  const lessons = lessonRowsOf(sessions);                                              // 조정 행 · 취소된 기록에 맞추면 안 한 수업이 완료로 닫힌다
  const rows = (books || []).filter((b) => b && b.status === "pending_review" && b.span_head_id == null
    && !isTestStudent(b.student_id) && !done[b.id] && !cancelled[b.id]);
  rows.sort((a, b) => a.id - b.id);
  for (const b of rows) {
    const s = slots.get(b.slot_id);
    if (!s) continue;
    const start = Date.parse(s.slot_start);
    if (!Number.isFinite(start) || nowMs < start + SETTLE_AFTER_MS) continue;         // A · B 공통 — 시작 + 3시간 전이면 손대지 않는다
    const base = { bookingId: b.id, slotId: b.slot_id, trainerId: s.trainer_id, studentId: b.student_id, startAt: s.slot_start };
    const m = matchSession(b, s, lessons, used);
    if (m) { used.add(m.id); out.done.push({ ...base, sessionId: m.id, playedAt: String(m.played_at).slice(0, 10) }); continue; }
    const a = asked[b.id];
    if (a && a.reply) continue;                                                        // 트레이너가 답함 — 사람 몫
    if (a && a.sentAt) {                                                               // 실제로 보낸 것만 72시간을 센다
      if (nowMs - Date.parse(a.sentAt) >= NO_REPLY_MS) out.expire.push({ ...base, sentAt: a.sentAt });
      continue;
    }
    if (a && a.claimedAt && !a.failedAt) continue;                                     // 보내는 중에 멈춘 줄 — 두 번 보내지 않는다
    if (a && a.failedAt && (a.tries || 0) >= MAX_SEND_TRIES) continue;
    if (a && a.dryRun && !send) continue;                                              // 드라이런은 한 번만 적는다
    out.ask.push(base);
  }
  for (const k of ["done", "ask", "expire"]) out[k] = out[k].slice(0, PER_RUN);
  return out;
}

// 트레이너 DM(순수) — 수강생은 디코 닉(없으면 이름 · 그래도 없으면 「수강생」) · #번호 안 씀
function dmText(row, nick) {
  const who = nick || "수강생";
  return [
    `${who} 님 ${whenText(row.startAt)} 수업 기록이 아직 없어요`,
    "수업했으면 「진행함」을 누르고 트레이너 앱에서 완료로 닫아 주세요",
    "안 했으면 「취소」를 눌러 주세요",
    "72시간 안에 답이 없으면 기록 없음으로 자동 취소돼요",
  ].join("\n");
}
const buttonIds = (bookingId) => ({ held: `${BUTTON_PREFIX}:held:${bookingId}`, cancel: `${BUTTON_PREFIX}:cancel:${bookingId}` });
function parseButton(customId) {
  const m = String(customId || "").match(/^prauto:(held|cancel):(\d+)$/);
  return m ? { action: m[1], bookingId: Number(m[2]) } : null;
}

// 원장 「AI가 판단한 것」 줄(순수) — 최근 7일 · 새것부터 · 최대 20. names: 학생 id → 표시 이름
function decisionsOf(st, nowMs, names = {}, { days = 7, max = 20 } = {}) {
  const since = nowMs - days * DAY;
  return ((st && st.log) || [])
    .filter((l) => l && Date.parse(l.at) >= since)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, max)
    .map((l) => ({ ...l, line: decisionLine(l, names[l.studentId]) }));
}
function decisionLine(l, name) {
  const who = name || "수강생";
  if (l.kind === "done") return `${who} ${whenText(l.startAt)} 예약을 완료로 닫았어요 · 수업 기록 #${l.sessionId} 확인`;
  if (l.kind === "cancelled") return `${who} ${whenText(l.startAt)} 예약을 취소했어요 · 기록 없음 · 트레이너 답 72시간 없음`;
  return `${who} ${whenText(l.startAt)} ${l.kind}`;
}

function prune(st, nowMs) {
  for (const k of ["asked", "done", "cancelled"]) {
    for (const [id, v] of Object.entries(st[k] || {})) if (!(nowMs - Date.parse(v.at) <= KEEP_MS)) delete st[k][id];
  }
  st.log = (st.log || []).filter((l) => nowMs - Date.parse(l.at) <= KEEP_MS);
  return st;
}

// deps: sbSelect · sbPatch · stateGet · stateSet · sendDM(discordId, { content, buttons }) → bool · now · log · env
function createPendingReviewAuto(deps) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const env = deps.env || process.env;
  let q = Promise.resolve();
  const serial = (fn) => { const p = q.then(fn, fn); q = p.catch(() => {}); return p; };
  const load = async () => {
    const v = await deps.stateGet(STATE_KEY);
    const st = v && typeof v === "object" ? v : {};
    return { asked: {}, done: {}, cancelled: {}, log: [], ...st };
  };
  const save = (st) => deps.stateSet(STATE_KEY, st);

  // 하루 한 번(maybeRunDaily "pendingReviewAuto" 04:00) — 실패는 throw(maybeRunDaily 가 한 번 더 · 두 번째면 오너 DM)
  const run = () => serial(async () => {
    const t0 = now();
    const send = sendEnabled(env);
    const st = prune(await load(), t0);
    const books = await deps.sbSelect("slot_bookings",
      "select=id,slot_id,student_id,status,span_head_id&status=eq.pending_review&span_head_id=is.null&order=id.asc&limit=1000");
    const slotIds = [...new Set(books.map((b) => b.slot_id))];
    const slotRows = slotIds.length
      ? await deps.sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type&id=in.(${slotIds.join(",")})`)
      : [];
    const slots = new Map(slotRows.map((s) => [s.id, s]));
    // 기록은 읽기만 — 대상 학생 · 칸 날짜 범위 ±3일
    const live = books.filter((b) => slots.has(b.slot_id));
    let sessions = [];
    if (live.length) {
      const days = live.map((b) => kstDate(Date.parse(slots.get(b.slot_id).slot_start))).sort();
      const shift = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
      const sids = [...new Set(live.map((b) => b.student_id))];
      sessions = await deps.sbSelect("lesson_sessions",
        `select=id,student_id,trainer_id,played_at,games,created_by,memo,created_at&student_id=in.(${sids.join(",")})`
        + `&played_at=gte.${shift(days[0], -MATCH_DAYS)}&played_at=lte.${shift(days[days.length - 1], MATCH_DAYS)}&order=id.asc&limit=5000`);
    }
    const p = plan(books, slots, sessions, st, t0, { send });
    const at = () => new Date(now()).toISOString();
    const res = { done: 0, asked: 0, dry: 0, sendFailed: 0, cancelled: 0, errors: 0, send };

    // A — 예약만 닫는다(머리 · 꼬리 줄 · 아직 pending_review 인 것만). games_held · lesson_sessions 안 건드림
    for (const d of p.done) {
      try {
        const hit = await deps.sbPatch("slot_bookings", `id=eq.${d.bookingId}&status=eq.pending_review`, { status: "done" });
        await deps.sbPatch("slot_bookings", `span_head_id=eq.${d.bookingId}&status=eq.pending_review`, { status: "done" });
        if (Array.isArray(hit) && !hit.length) continue;                                 // 그새 사람이 닫음 — 기록 안 함
        st.done[d.bookingId] = { at: at(), sessionId: d.sessionId, trainerId: d.trainerId, studentId: d.studentId, startAt: d.startAt };
        st.log.push({ at: at(), kind: "done", bookingId: d.bookingId, sessionId: d.sessionId, trainerId: d.trainerId, studentId: d.studentId, startAt: d.startAt });
        res.done++;
      } catch (e) { res.errors++; log.error("[pending-review-auto] done_failed", d.bookingId, e?.status || e?.message); }
    }

    // B — 트레이너 DM(스위치 꺼짐 = 드라이런 로그만). 받는 사람 · 수강생 닉은 한 번에 읽는다
    if (p.ask.length) {
      const tids = [...new Set(p.ask.map((r) => r.trainerId))], sids = [...new Set(p.ask.map((r) => r.studentId))];
      const [staff, studs] = await Promise.all([
        deps.sbSelect("staff", `select=id,discord_id,active&id=in.(${tids.join(",")})`).catch(() => []),
        deps.sbSelect("students", `select=id,name,discord_nick&id=in.(${sids.join(",")})`).catch(() => []),
      ]);
      const did = Object.fromEntries(staff.filter((t) => t.active !== false).map((t) => [t.id, t.discord_id || null]));
      const nick = Object.fromEntries(studs.map((x) => [x.id, x.discord_nick || x.name || null]));
      for (const r of p.ask) {
        const text = dmText(r, nick[r.studentId]);
        const prev = st.asked[r.bookingId] || {};
        const row = { at: prev.at || at(), trainerId: r.trainerId, studentId: r.studentId, startAt: r.startAt, tries: prev.tries || 0 };
        if (!send) {                                                                     // 드라이런 — 보내지 않고 적기만(로그엔 건수만)
          st.asked[r.bookingId] = { ...row, dryRun: true, dryAt: at() };
          res.dry++;
          continue;
        }
        const to = did[r.trainerId];
        if (!to) { st.asked[r.bookingId] = { ...row, failedAt: at(), tries: row.tries + 1, why: "no_discord" }; res.sendFailed++; continue; }
        // 멱등 — 보내기 전에 줄을 먼저 저장한다(보내고 멈춰도 다음 날 다시 보내지 않는다)
        st.asked[r.bookingId] = { ...row, claimedAt: at(), trainerDiscordId: String(to), tries: row.tries + 1 };
        await save(st);
        let ok = false;
        try { ok = await deps.sendDM(to, { content: text, buttons: buttonIds(r.bookingId) }); }
        catch (e) { log.error("[pending-review-auto] dm_failed", r.bookingId, e?.message); }
        if (ok) { st.asked[r.bookingId].sentAt = at(); res.asked++; }
        else { st.asked[r.bookingId].failedAt = at(); res.sendFailed++; }
      }
    }

    // C — 보낸 DM 72시간 무응답 → 자동 취소(아직 pending_review 인 것만 · games_held 칸은 그대로)
    for (const x of p.expire) {
      try {
        const patch = { status: "cancelled", cancelled_at: at(), cancel_by: CANCEL_BY, cancel_reason: CANCEL_REASON };
        const hit = await deps.sbPatch("slot_bookings", `id=eq.${x.bookingId}&status=eq.pending_review`, patch);
        await deps.sbPatch("slot_bookings", `span_head_id=eq.${x.bookingId}&status=eq.pending_review`, patch);
        if (Array.isArray(hit) && !hit.length) continue;
        st.cancelled[x.bookingId] = { at: at(), by: CANCEL_BY, trainerId: x.trainerId, studentId: x.studentId, startAt: x.startAt };
        st.log.push({ at: at(), kind: "cancelled", bookingId: x.bookingId, trainerId: x.trainerId, studentId: x.studentId, startAt: x.startAt });
        res.cancelled++;
      } catch (e) {                                                                      // §121 미실행이면 23514 — 줄에 남기고 다음 날 다시 본다
        res.errors++;
        st.asked[x.bookingId] = { ...(st.asked[x.bookingId] || {}), cancelError: String(e?.status || e?.message || "error").slice(0, 60), cancelErrorAt: at() };
        log.error("[pending-review-auto] cancel_failed", x.bookingId, e?.status || e?.message);
      }
    }
    await save(st);
    log.log(`[pending-review-auto] 완료 닫음 ${res.done} · DM ${res.asked} · 드라이런 ${res.dry} · DM 실패 ${res.sendFailed} · 자동 취소 ${res.cancelled} · 오류 ${res.errors} · 실발송 ${send ? "켜짐" : "꺼짐"}`);
    return res;
  });

  // DM 버튼(진행함 · 취소) — 누른 사람이 DM 받은 트레이너여야 한다. 돌려줌 { ok, reply } (reply = 누른 사람에게 보일 한 줄)
  //   진행함: 예약은 그대로(기록은 트레이너가 앱에서) · 자동 취소에서 빠진다. 취소: 아직 pending_review 면 cancel_by 'trainer' 로 닫는다.
  const onButton = (customId, discordUserId) => serial(async () => {
    const b = parseButton(customId);
    if (!b) return { ok: false, reply: null };
    const st = await load();
    const a = st.asked[b.bookingId];
    if (!a || !a.sentAt) return { ok: false, reply: "이 요청을 찾지 못했어요" };
    if (String(a.trainerDiscordId) !== String(discordUserId)) return { ok: false, reply: "DM 을 받은 트레이너만 누를 수 있어요" };
    if (a.reply) return { ok: false, reply: "이미 답했어요" };
    if (st.cancelled[b.bookingId]) return { ok: false, reply: "이미 자동 취소된 예약이에요" };
    const at = new Date(now()).toISOString();
    if (b.action === "held") {
      a.reply = { kind: "held", at };
      await save(st);
      return { ok: true, reply: "확인했어요\n트레이너 앱에서 완료로 닫아 주세요" };
    }
    const patch = { status: "cancelled", cancelled_at: at, cancel_by: "trainer", cancel_reason: TRAINER_CANCEL_REASON };
    const hit = await deps.sbPatch("slot_bookings", `id=eq.${b.bookingId}&status=eq.pending_review`, patch);
    await deps.sbPatch("slot_bookings", `span_head_id=eq.${b.bookingId}&status=eq.pending_review`, patch);
    a.reply = { kind: "cancel", at, applied: !(Array.isArray(hit) && !hit.length) };
    await save(st);
    return { ok: true, reply: a.reply.applied ? "예약을 취소로 닫았어요" : "이미 닫힌 예약이라 그대로 뒀어요" };
  });

  return { run, onButton, state: load };
}

module.exports = {
  STATE_KEY, RUN_AT, SETTLE_AFTER_MS, MATCH_DAYS, NO_REPLY_MS, CANCEL_BY, CANCEL_REASON, BUTTON_PREFIX,
  sendEnabled, matchSession, plan, dmText, buttonIds, parseButton, decisionsOf, decisionLine, prune,
  createPendingReviewAuto,
};
