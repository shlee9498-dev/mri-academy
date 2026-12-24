"use strict";
// ═══════════════ 「완료 확인 필요」(pending_review) 자동 정리 — 매일 04:00 KST 한 번 (q_1797593600000 · Draft) ═══════════════
// 원장 화면 「완료 확인 필요 N」 = slot_bookings.status = 'pending_review'(§23g · 칸 시작 + 48시간 지나도 안 닫힌 예약).
// 이 모듈이 하는 일(세 갈래 · 판정은 순수 함수 plan() 하나 · 스위치는 run() 이 건다):
//   A. 칸 시작 + 3시간이 지난 예약에 **아무도 안 쓴** 수업 기록(같은 학생 · 같은 트레이너 · 칸 날짜 KST ±3일)이 하나로 딱 정해지면
//      예약만 'done' 으로 닫는다. lesson_sessions 는 읽기만 — 판수를 새로 깎지 않는다.
//      ⚠️ 스위치 기본 꺼짐: env PENDING_REVIEW_AUTO_DONE === "1" 일 때만 닫는다. 꺼져 있으면 건수 · 칸 번호만 lastRun 에 적는다
//         (그 예약은 DM 으로 묻지도 않고 「완료 확인 필요」에 그대로 남아 다음 실행이 다시 본다).
//      이미 다른 완료 예약이 쓴 기록 · 이 작업이 전에 맞춘 기록은 못 쓴다. 조금이라도 애매하면 B 로 보낸다(matchAll 참고).
//   B. 그 밖에는 그 칸 트레이너에게 유비서(디코 봇) DM 한 번 — 수강생은 디코 닉으로 · 「진행함 / 취소」 버튼.
//      ⚠️ 스위치 기본 꺼짐: env PENDING_REVIEW_DM_SEND === "1" **이고** DDL §121 이 적용된 것을 읽어서 확인했을 때만 보낸다.
//         못 보내는 날은 「물어봄」으로 적지 않는다 — lastRun 에 건수 · 칸 번호 · 까닭만 남고, 조건이 갖춰지면 그때 묻는다.
//      멱등 키 = 예약 id — 보내기 **전에** asked[예약] 줄을 먼저 적는다.
//   C. 실제로 보낸 DM 이 72시간 동안 답이 없으면 → status 'cancelled' · cancel_by 'auto' · cancel_reason '기록 없음 자동 정리'
//      + 원장 「AI가 판단한 것」 줄 하나. B 와 같은 조건(스위치 + DDL)일 때만 돈다. 맞을 수도 있는 기록이 남아 있으면 취소하지 않는다(사람 몫).
// 두 스위치가 다 꺼져 있으면 slot_bookings 쓰기 0 · ops_state 'pending-review-auto' 의 lastRun 만 새로 적는다.
// 순서: DDL §121 → PENDING_REVIEW_DM_SEND. DDL 없이 켜도 DM 은 안 나간다.
// 건드리지 않는 것: lesson_sessions 쓰기 · games_held · 판수 · 결제 · 정산 · 테스트 계정 · done/no_show/cancelled 로 이미 닫힌 예약.
// 기록 = ops_state 'pending-review-auto' 한 줄 — { asked, done, cancelled, log, lastRun }. 30일 지나면 지운다(done 은 남긴다 — 기록 재사용 방지).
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
const PAGE = 1000;
const PER_RUN = 50;                          // 한 번에 손대는 예약 상한
const CANCEL_BY = "auto";
const CANCEL_REASON = "기록 없음 자동 정리";
const TRAINER_CANCEL_REASON = "트레이너 확인 · 수업 안 함";
const BUTTON_PREFIX = "prauto";              // customId = prauto:held:<예약> · prauto:cancel:<예약>

// 자동 완료하지 않고 트레이너에게 먼저 묻는 칸 — 요청(q_1797593600000) 「지금 2건은 B부터」. 맞는 기록이 있어도 A 로 가지 않는다.
//   두 칸의 예약이 모두 닫히면 이 줄은 지워도 된다.
const ASK_FIRST_SLOTS = new Set([437, 442]);
// 수업 기록(lesson_sessions)을 남기지 않는 칸 — 직강은 출석 · 상담은 판수 없이 닫힌다. 기록을 쓰지도 맞추지도 않는다.
const NO_RECORD_TYPES = new Set(["course", "consult"]);
// DDL §121 이 만드는 읽기 전용 함수 — cancel_by 제약이 'auto' 를 받으면 true
const DDL_READY_FN = "slot_bookings_cancel_by_auto_ready";

const kstDate = (ms) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);
const dayNo = (ymd) => Math.round(Date.parse(`${ymd}T00:00:00Z`) / DAY);
const whenText = (iso) => {
  const d = new Date(Date.parse(iso) + 9 * HOUR).toISOString();
  return `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} ${d.slice(11, 16)}`;
};
// 실발송 스위치 — 정확히 "1" 일 때만 켜진다(빈 값 · "true" · "0" 전부 꺼짐)
const sendEnabled = (env = process.env) => env.PENDING_REVIEW_DM_SEND === "1";
const doneEnabled = (env = process.env) => env.PENDING_REVIEW_AUTO_DONE === "1";

// 예약 ↔ 기록 짝짓기(순수 · 입력 순서와 무관) — 돌려줌 Map 예약 id → { match: 기록 | null, why, near }
//   books: pending_review 머리 줄 전부(겨루는 예약도 봐야 한다) · others: 같은 학생들의 done · booked 머리 줄
//   못 쓰는 기록(used)  = 이 작업이 전에 맞춘 기록 · 같은 학생 · 트레이너의 완료 예약이 그 날짜(KST)에 있는 기록
//   애매한 기록(doubt)  = 그 날짜에 아직 안 닫힌 예약(booked)이 있음 · ±3일 안에 제 날짜 기록이 없는 완료 예약이 있음(그 예약의 기록일 수 있다)
//   ① 같은 날짜에 예약 하나 · 기록 하나면 그 둘이 짝 ② 남은 것 중 서로에게 유일한 후보면 짝 ③ 나머지는 안 맞춤
//   why: no_record(기록 없음) · used(다른 예약이 씀) · ambiguous(애매) — near = 맞을 수도 있는 기록이 남아 있음
function matchAll(books, slots, sessions, others, st) {
  const done = (st && st.done) || {};
  const keyOf = (stu, tr) => `${Number(stu)}|${Number(tr)}`;
  const info = (b) => {
    const s = slots.get(b.slot_id);
    const t = s ? Date.parse(s.slot_start) : NaN;
    if (!Number.isFinite(t) || NO_RECORD_TYPES.has(s.lesson_type)) return null;
    return { id: b.id, status: b.status, key: keyOf(b.student_id, s.trainer_id), day: dayNo(kstDate(t)) };
  };
  const pending = (books || []).map(info).filter(Boolean);
  const pendingIds = new Set((books || []).map((b) => Number(b.id)));
  const rest = (others || []).map(info).filter(Boolean);
  // closing = 닫기 직전에 적은 줄. 예약이 아직 열려 있으면 닫히지 않은 것이라 그 기록은 풀어 준다
  const linked = new Set(Object.entries(done).filter(([id, d]) => d && d.sessionId != null && !(d.closing && pendingIds.has(Number(id))))
    .map(([, d]) => Number(d.sessionId)));
  const recs = lessonRowsOf(sessions)                                                  // 조정 행 · 취소된 기록은 수업이 아니다
    .filter((r) => /^\d{4}-\d{2}-\d{2}/.test(String(r.played_at || "")))
    .map((r) => ({ row: r, id: Number(r.id), key: keyOf(r.student_id, r.trainer_id), day: dayNo(String(r.played_at).slice(0, 10)) }));
  const recDays = new Set(recs.map((r) => `${r.key}|${r.day}`));
  const isDone = (o) => o.status === "done";
  const near = (a, b) => a.key === b.key && Math.abs(a.day - b.day) <= MATCH_DAYS;
  const orphans = rest.filter((o) => isDone(o) && !done[o.id] && !recDays.has(`${o.key}|${o.day}`));
  for (const r of recs) {
    r.used = linked.has(r.id) || rest.some((o) => isDone(o) && o.key === r.key && o.day === r.day);
    r.doubt = !r.used && (rest.some((o) => o.status === "booked" && o.key === r.key && o.day === r.day) || orphans.some((o) => near(o, r)));
  }
  const free = recs.filter((r) => !r.used);
  const pair = new Map(), taken = new Set();
  for (const b of pending) {                                                           // ① 같은 날짜
    const rs = free.filter((r) => r.key === b.key && r.day === b.day);
    const bs = pending.filter((x) => x.key === b.key && x.day === b.day);
    if (rs.length === 1 && bs.length === 1 && !rs[0].doubt) { pair.set(b.id, rs[0]); taken.add(rs[0].id); }
  }
  const left = pending.filter((b) => !pair.has(b.id)), leftRecs = free.filter((r) => !taken.has(r.id));
  const out = new Map();
  for (const b of books || []) out.set(b.id, { match: null, why: "no_record", near: false });
  for (const [id, r] of pair) out.set(id, { match: r.row, why: null, near: true });
  for (const b of left) {                                                              // ② 서로에게 유일
    const cand = leftRecs.filter((r) => near(b, r));
    if (!cand.length) { if (recs.some((r) => near(b, r))) out.set(b.id, { match: null, why: "used", near: false }); continue; }
    const only = cand.length === 1 && !cand[0].doubt && left.filter((x) => near(x, cand[0])).length === 1;
    out.set(b.id, only ? { match: cand[0].row, why: null, near: true } : { match: null, why: "ambiguous", near: true });
  }
  return out;
}

// 오늘 할 일(순수 · 시험 대상 · 스위치를 모른다) — books: pending_review 머리 줄 · slots: Map 칸 id → 칸 · sessions: 기간 안 기록 · others: done · booked 예약
//   돌려줌 { done: [{bookingId, sessionId, ...}], ask: [{..., why, near}], expire: [...] } — 쓰기는 하지 않는다. 예약 id 순.
function plan(books, slots, sessions, others, st, nowMs) {
  st = st || {};
  const asked = st.asked || {}, done = st.done || {}, cancelled = st.cancelled || {};
  const out = { done: [], ask: [], expire: [] };
  const heads = (books || []).filter((b) => b && b.status === "pending_review" && b.span_head_id == null);
  const matched = matchAll(heads, slots, sessions, others, st);
  const rows = heads.filter((b) => !isTestStudent(b.student_id) && !(done[b.id] && !done[b.id].closing) && !cancelled[b.id]);
  rows.sort((a, b) => a.id - b.id);
  for (const b of rows) {
    const s = slots.get(b.slot_id);
    if (!s) continue;
    const start = Date.parse(s.slot_start);
    if (!Number.isFinite(start) || nowMs < start + SETTLE_AFTER_MS) continue;         // A · B 공통 — 시작 + 3시간 전이면 손대지 않는다
    const base = { bookingId: b.id, slotId: b.slot_id, trainerId: s.trainer_id, studentId: b.student_id, startAt: s.slot_start };
    const m = matched.get(b.id);
    const askFirst = ASK_FIRST_SLOTS.has(Number(b.slot_id));
    if (m.match && !askFirst) { out.done.push({ ...base, sessionId: m.match.id, playedAt: String(m.match.played_at).slice(0, 10) }); continue; }
    const why = m.match ? "ask_first" : m.why;
    const a = asked[b.id];
    if (a && a.reply) continue;                                                        // 트레이너가 답함 — 사람 몫
    if (a && a.sentAt) {                                                               // 실제로 보낸 것만 72시간을 센다 · 맞을 수도 있는 기록이 있으면 취소하지 않는다
      if (!m.near && !a.near && nowMs - Date.parse(a.sentAt) >= NO_REPLY_MS) out.expire.push({ ...base, sentAt: a.sentAt });
      continue;
    }
    if (a && a.claimedAt && !a.failedAt) continue;                                     // 보내는 중에 멈춘 줄 — 두 번 보내지 않는다
    if (a && a.failedAt && (a.tries || 0) >= MAX_SEND_TRIES) continue;
    out.ask.push({ ...base, why, near: m.near });
  }
  return out;
}

// 트레이너 DM(순수) — 수강생은 디코 닉(없으면 이름 · 그래도 없으면 「수강생」) · #번호 안 씀
function dmText(row, nick) {
  const who = nick || "수강생";
  // near = 맞을 수도 있는 기록이 있다 — 자동 취소 대상이 아니라 그 줄을 빼고 묻는다
  return [
    row.near ? `${who} 님 ${whenText(row.startAt)} 수업을 했는지 확인이 필요해요` : `${who} 님 ${whenText(row.startAt)} 수업 기록이 아직 없어요`,
    "수업했으면 「진행함」을 누르고 트레이너 앱에서 완료로 닫아 주세요",
    "안 했거나 다른 날로 옮겨 이미 기록했으면 「취소」를 눌러 주세요",
    ...(row.near ? [] : ["72시간 안에 답이 없으면 기록 없음으로 자동 취소돼요"]),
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
  for (const k of ["asked", "cancelled"]) {
    for (const [id, v] of Object.entries(st[k] || {})) if (!(nowMs - Date.parse(v.at) <= KEEP_MS)) delete st[k][id];
  }
  st.log = (st.log || []).filter((l) => nowMs - Date.parse(l.at) <= KEEP_MS);
  return st;
}

// deps: sbSelect · sbPatch · sbRpc(DDL 확인 하나만) · stateGet · stateSet · sendDM(discordId, { content, buttons }) → bool · now · log · env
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
  // 끝까지 읽는다 — 중간에 잘리면 「이미 쓴 기록」을 놓친다. 실패는 그대로 던진다(그날 실행이 멈추고 아무것도 안 닫는다)
  const selectAll = async (table, query) => {
    const out = [];
    for (let offset = 0; ; offset += PAGE) {
      const rows = await deps.sbSelect(table, `${query}&order=id.asc&limit=${PAGE}&offset=${offset}`);
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  };
  const byIds = async (table, query, ids) => {
    const out = [];
    for (let i = 0; i < ids.length; i += 200) out.push(...await selectAll(table, query(ids.slice(i, i + 200).join(","))));
    return out;
  };
  // DDL §121 적용 확인 — 읽기 전용 함수 하나. 정확히 true 일 때만 "ok" · 함수 없음 · 오류 · 다른 답은 전부 미적용으로 본다
  const ddlState = async () => {
    try { return (await deps.sbRpc(DDL_READY_FN, {})) === true ? "ok" : "missing"; }
    catch (e) { return e?.status === 404 ? "missing" : "check_error"; }
  };
  const tally = (rows) => ({ count: rows.length, slots: [...new Set(rows.map((r) => Number(r.slotId)))].sort((a, b) => a - b) });

  // 하루 한 번(maybeRunDaily "pendingReviewAuto" 04:00) — 실패는 throw(maybeRunDaily 가 한 번 더 · 두 번째면 오너 DM)
  const run = () => serial(async () => {
    const t0 = now();
    const send = sendEnabled(env), autoDone = doneEnabled(env);
    const st = prune(await load(), t0);
    const cols = "select=id,slot_id,student_id,status,span_head_id";
    const books = await selectAll("slot_bookings", `${cols}&status=eq.pending_review&span_head_id=is.null`);
    const sids = [...new Set(books.map((b) => b.student_id))];
    // 같은 학생들의 완료 · 예정 예약 — 기록을 이미 쓴 예약을 가린다(읽기만)
    const others = await byIds("slot_bookings", (ids) => `${cols}&student_id=in.(${ids})&status=in.(done,booked)&span_head_id=is.null`, sids);
    const slotRows = await byIds("trainer_slots", (ids) => `select=id,trainer_id,slot_start,duration_min,lesson_type&id=in.(${ids})`,
      [...new Set([...books, ...others].map((b) => b.slot_id))]);
    const slots = new Map(slotRows.map((s) => [s.id, s]));
    // 기록은 읽기만 — 칸 날짜 ±3일의 후보와, 그 후보 ±3일의 완료 예약이 제 기록을 가졌는지까지 본다(±6일)
    const live = books.filter((b) => slots.has(b.slot_id));
    let sessions = [];
    if (live.length) {
      const days = live.map((b) => kstDate(Date.parse(slots.get(b.slot_id).slot_start))).sort();
      const shift = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
      sessions = await byIds("lesson_sessions", (ids) => `select=id,student_id,trainer_id,played_at,games,created_by,memo,created_at&student_id=in.(${ids})`
        + `&played_at=gte.${shift(days[0], -2 * MATCH_DAYS)}&played_at=lte.${shift(days[days.length - 1], 2 * MATCH_DAYS)}`, sids);
    }
    const p = plan(books, slots, sessions, others, st, t0);
    const ddl = send ? await ddlState() : "unchecked";
    const dmOk = send && ddl === "ok";                                                   // B · C 공통 문
    const why = dmOk ? null : !send ? "switch_off" : `ddl_${ddl}`;
    const at = () => new Date(now()).toISOString();
    const res = { done: 0, wouldDone: p.done.length, asked: 0, dry: dmOk ? 0 : p.ask.length, sendFailed: 0, cancelled: 0, errors: 0, send, autoDone, ddl };
    // 이번 실행 한 줄 — 건수 · 칸 번호만(예약 · 수강생 번호 없음). 다음 실행이 덮어쓴다
    st.lastRun = { at: at(), autoDone, dmSend: send, ddl, done: tally(p.done), ask: { ...tally(p.ask), notSent: why } };

    // A — 예약만 닫는다(머리 · 꼬리 줄 · 아직 pending_review 인 것만). games_held · lesson_sessions 안 건드림
    for (const d of autoDone ? p.done.slice(0, PER_RUN) : []) {
      try {
        // 맞춘 기록을 닫기 전에 적어 둔다 — 닫은 직후 멈춰도 다음 날 그 기록을 다른 예약에 또 쓰지 않는다
        st.done[d.bookingId] = { at: at(), sessionId: d.sessionId, trainerId: d.trainerId, studentId: d.studentId, startAt: d.startAt, closing: true };
        await save(st);
        const hit = await deps.sbPatch("slot_bookings", `id=eq.${d.bookingId}&status=eq.pending_review`, { status: "done" });
        await deps.sbPatch("slot_bookings", `span_head_id=eq.${d.bookingId}&status=eq.pending_review`, { status: "done" });
        if (Array.isArray(hit) && !hit.length) { delete st.done[d.bookingId]; continue; }  // 그새 사람이 닫음 — 기록 안 함
        delete st.done[d.bookingId].closing;
        st.log.push({ at: at(), kind: "done", bookingId: d.bookingId, sessionId: d.sessionId, trainerId: d.trainerId, studentId: d.studentId, startAt: d.startAt });
        res.done++;
      } catch (e) { res.errors++; log.error("[pending-review-auto] done_failed", d.bookingId, e?.status || e?.message); }
    }

    // B — 트레이너 DM(스위치 + DDL 둘 다 갖춰졌을 때만 · 아니면 lastRun 뿐이고 asked 에 적지 않는다). 받는 사람 · 수강생 닉은 한 번에 읽는다
    const ask = dmOk ? p.ask.slice(0, PER_RUN) : [];
    if (ask.length) {
      const tids = [...new Set(ask.map((r) => r.trainerId))], studIds = [...new Set(ask.map((r) => r.studentId))];
      const [staff, studs] = await Promise.all([
        deps.sbSelect("staff", `select=id,discord_id,active&id=in.(${tids.join(",")})`).catch(() => []),
        deps.sbSelect("students", `select=id,name,discord_nick&id=in.(${studIds.join(",")})`).catch(() => []),
      ]);
      const did = Object.fromEntries(staff.filter((t) => t.active !== false).map((t) => [t.id, t.discord_id || null]));
      const nick = Object.fromEntries(studs.map((x) => [x.id, x.discord_nick || x.name || null]));
      for (const r of ask) {
        const text = dmText(r, nick[r.studentId]);
        const prev = st.asked[r.bookingId] || {};
        const row = { at: prev.at || at(), trainerId: r.trainerId, studentId: r.studentId, startAt: r.startAt, tries: prev.tries || 0, near: !!r.near };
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
    for (const x of dmOk ? p.expire.slice(0, PER_RUN) : []) {
      try {
        const patch = { status: "cancelled", cancelled_at: at(), cancel_by: CANCEL_BY, cancel_reason: CANCEL_REASON };
        const hit = await deps.sbPatch("slot_bookings", `id=eq.${x.bookingId}&status=eq.pending_review`, patch);
        await deps.sbPatch("slot_bookings", `span_head_id=eq.${x.bookingId}&status=eq.pending_review`, patch);
        if (Array.isArray(hit) && !hit.length) continue;
        st.cancelled[x.bookingId] = { at: at(), by: CANCEL_BY, trainerId: x.trainerId, studentId: x.studentId, startAt: x.startAt };
        st.log.push({ at: at(), kind: "cancelled", bookingId: x.bookingId, trainerId: x.trainerId, studentId: x.studentId, startAt: x.startAt });
        res.cancelled++;
      } catch (e) {                                                                      // 줄에 남기고 다음 날 다시 본다
        res.errors++;
        st.asked[x.bookingId] = { ...(st.asked[x.bookingId] || {}), cancelError: String(e?.status || e?.message || "error").slice(0, 60), cancelErrorAt: at() };
        log.error("[pending-review-auto] cancel_failed", x.bookingId, e?.status || e?.message);
      }
    }
    await save(st);
    log.log(`[pending-review-auto] 완료 닫음 ${res.done} (대상 ${res.wouldDone} · 자동 완료 ${autoDone ? "켜짐" : "꺼짐"}) · DM ${res.asked} · 안 보냄 ${res.dry}${why ? `(${why})` : ""} · DM 실패 ${res.sendFailed} · 자동 취소 ${res.cancelled} · 오류 ${res.errors} · 실발송 ${send ? "켜짐" : "꺼짐"}`);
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
  ASK_FIRST_SLOTS, DDL_READY_FN, sendEnabled, doneEnabled, matchAll, plan, dmText, buttonIds, parseButton, decisionsOf, decisionLine, prune,
  createPendingReviewAuto,
};
