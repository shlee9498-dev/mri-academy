// ============================================================
// MRI ACADEMY · 수업 기록 한 벌 (2026-09-30 · 오너 지시 「/수업등록 과 같은 함수」)
//
// 봇 /수업등록(레슨)과 트레이너 앱 「수업 기록하기(예약 없이)」(계약 §9.9)가 **같은 함수**로 판수를 남긴다.
// 두 입구가 따로 쓰면 등록 귀속 · 예약 닫기 · 부족 점검 중 하나가 한쪽에서만 고쳐져 어긋난다.
//
//   writeLessonRows  = 등록 귀속(resolveEnrollmentId) → lesson_sessions 기록 → 같은 날 예약 닫기 → 부족 점검 훅
//   appRecordedOn    = 그날 앱이 남긴 기록(created_by 'portal' · 자동 완료 'auto:bell')이 있는 수강생 — 봇 /수업등록 의 중복 건너뛰기 판정
//   recordedOn       = 그날 이 트레이너의 수업 기록(앱 · 봇 · 판수 조정 행 제외)이 있는 수강생 — 앱 기록하기의 중복 판정
//
// 봇 전용 일(이름 → 명부 해석 · 시트 웹훅 · 디스코드 회신)은 server.js 에 남는다. 이 파일은 DB 만 만진다.
// 값(이름 등)은 로그에 남기지 않는다 — 코드 · 건수 · id 만.
// ============================================================
"use strict";
// 앱이 남긴 수업 기록 표시 — 예약 「완료」 · 수업 기록하기(portal) · 24시간 자동 완료(auto:bell · 계약 §9.39)
const APP_CREATED_BY = new Set(["portal", "auto:bell"]);

const { voidRef, voidState } = require("./ops-status.cjs");   // 수업 기록 취소(§9.29) 판정 한 벌

// 「그런 칸이 없다」는 오류인가 — 이때만 칸을 빼고 다시 넣는다. 그 밖의 오류는 저장됐는지 모르는 것이다
function columnMissing(e) {
  let code = null;
  try { code = JSON.parse(e?.body || "{}").code; } catch { /* 본문 없음 */ }
  return code === "42703" || code === "PGRST204";
}

// 수업 날짜 입력 해석(봇 /수업등록 「날짜」 칸 · 오너 지시 2026-09-30 「밀린 9월 수업은 실제 날짜로」).
//   "9/12" · "9.12" · "9-12" · "9월 12일" · "2026-09-12" → "2026-09-12". 비우면 오늘.
//   연도 없이 쓴 날짜가 오늘보다 뒤면 작년으로 본다(1월에 12/30 을 넣는 경우).
//   범위 = 「이번 달 1일」과 「7일 전」 중 더 이른 날부터 오늘까지 · 미래 불가. 정산이 끝난 지난달로
//   판수가 꽂히지 않게 한다(월초 1주만 지난달 끝자락을 받는다). 더 지난 수업은 오너에게(판수 조정 요청).
function parseLessonDate(input, today) {
  const s = String(input ?? "").trim();
  if (!s) return { ok: true, date: today };
  const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
  const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const real = (v) => { const t = Date.parse(`${v}T00:00:00Z`); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v; };
  let date;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) date = iso(+m[1], +m[2], +m[3]);
  else if ((m = s.match(/^(\d{1,2})\s*(?:[\/.\-]|월)\s*(\d{1,2})\s*일?$/))) {
    date = iso(+today.slice(0, 4), +m[1], +m[2]);
    if (real(date) && date > today) date = iso(+today.slice(0, 4) - 1, +m[1], +m[2]);
  } else return { ok: false };
  const floor = [`${today.slice(0, 8)}01`, addDays(today, -7)].sort()[0];
  if (!real(date) || date > today || date < floor) return { ok: false, floor };
  return { ok: true, date };
}

module.exports = function createLessonRecorder(deps) {
  const { sbSelect, sbInsertMany, sbRpc, sbPatch } = deps;
  const onGamesChanged = typeof deps.onGamesChanged === "function" ? deps.onGamesChanged : null;
  // 답이 끊겼는데 읽어 보니 들어가 있던 기록 — 같은 회차의 다른 기록을 내 것으로 안 것일 수 있어 원장에게 알린다
  const onFound = typeof deps.onFound === "function" ? deps.onFound : null;
  const found1 = (studentId, day) => { if (onFound) Promise.resolve().then(() => onFound({ studentId: Number(studentId), day })).catch((e) => console.error("lesson_found_notice", e?.message)); };

  // 세션 → 등록 귀속(§19). **산술적으로 유일할 때만** 붙이고 모호하면 null로 남긴다.
  //   조건: 그 학생의 status in (active,paused) 등록이 정확히 1건 **AND** carry_games = 0.
  //
  //   왜 이 조건뿐인가 — 등록이 여러 건이면 FIFO로 갈라야 하는데, FIFO 경계는 과거 세션의
  //   귀속이 끝나야 계산된다. 미귀속 백로그가 남아 있는 동안은 등록별 잔여 자체를 못 구하므로
  //   지금 시점의 자동 분배는 추측이 된다(2026-08-19 실측: 미귀속 실판수 73행 중 44행이 이 구간).
  //   carry_games > 0이면 개시잔액이 먼저 소비되므로 이 판수가 이월 소비인지 등록 소비인지 갈린다.
  //
  //   모호하면 null = 종전 동작 그대로다(회귀 없음). 남은 구간은 백필 SQL로 오너가 처리한다.
  // §7-2 FIFO 승격(관제탑 8/25 · 부분 초과 ⓐ 채택): 트레이너 일치 필수 → started_on 오름차순
  // → 잔여>0 첫 등록에 귀속(잔여 부족해도 통째 — straddle (b) 판례 동형, FK 1개라 쪼개기 불가).
  // 전 등록 소진·트레이너 미해석·carry_games 잔존은 null → 미귀속 + 오너 알림(unattached 경로).
  // 초과 배정(잔여 ≤ 0 등록에 붙이기)은 자동 경로에서 하지 않는다 — 백필 위임 판정 전용.
  // (2026-09-30 server.js 봇 블록에서 이 파일로 옮겼다 — 본문은 그대로다.)
  async function resolveEnrollmentId(studentId, trainerId) {
    try {
      const st = await sbSelect("students", `select=carry_games&id=eq.${studentId}&limit=1`);
      if (Number(st[0]?.carry_games || 0) !== 0) return null;
      if (trainerId == null) return null;              // 트레이너 일치가 규칙 1 — 미해석이면 귀속 금지
      const es = await sbSelect("lesson_enrollments",
        `select=id,games_total,bonus_games&student_id=eq.${studentId}&trainer_id=eq.${trainerId}`
        + `&status=in.(active,paused)&order=started_on.asc,id.asc`);
      for (const e of es) {
        let used = 0;
        try {
          const ss = await sbSelect("lesson_sessions", `select=games&lesson_enrollment_id=eq.${e.id}`);
          used = ss.reduce((a, r) => a + Number(r.games || 0), 0);
        } catch (err) { console.error("dualwrite_enr_used", e.id, err?.message); return null; }
        if (Number(e.games_total || 0) + Number(e.bonus_games || 0) - used > 0) return e.id;
      }
      return null;                                     // 전 등록 소진 — 규칙 4
    } catch (e) { console.error("dualwrite_enr_lookup", studentId, e?.message); return null; }
  }

  // 예약 종료 연동(§23f · 오너 판정 2026-09-04). 수업을 등록하면 그 날 그 수강생의
  // 예약을 done 으로 닫는다 — 트레이너가 포털에서 따로 누르지 않아도 되게.
  //   · 맞는 예약이 없으면 아무것도 안 한다(예약 없이 진행한 수업도 정상).
  //   · 판수는 여기서 건드리지 않는다. 이미 lesson_sessions 에 들어갔고, done 전이는
  //     그 자리를 비켜주는 것뿐이다(선차감을 계속 붙들면 같은 판이 두 번 빠진다).
  //   · 베스트에포트다. 실패해도 판수 기록을 되돌리지 않는다 — 예약 상태가 늦게 닫히면
  //     48시간 뒤 pending_review 로 올라가 트레이너 홈에 보인다(§23g).
  // 반환 = 닫은 예약 수(앱 응답 closedBookings). 봇은 쓰지 않는다.
  //   only = true | "personal" (개인 레슨으로 적은 기록 · 같은 날 그룹 예약은 열어 둔다)
  //        | "group" (그룹 레슨으로 적은 기록 · 같은 날 개인/상담 예약은 열어 둔다)
  //        | false (종전대로 직강 빼고 모두 닫는다).
  async function closeBookingsFor(trainerId, studentIds, playedAt, only = false) {
    if (!trainerId || !studentIds.length) return 0;
    try {
      if (only && sbPatch) {
        const next = new Date(Date.parse(`${playedAt}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
        const open = await sbSelect("slot_bookings", "select=id,trainer_slots!inner(trainer_id,slot_start,lesson_type)"
          + `&student_id=in.(${[...new Set(studentIds)].join(",")})&span_head_id=is.null&status=in.(booked,pending_review)&trainer_slots.trainer_id=eq.${Number(trainerId)}`
          + `&trainer_slots.slot_start=gte.${encodeURIComponent(`${playedAt}T00:00:00+09:00`)}&trainer_slots.slot_start=lt.${encodeURIComponent(`${next}T00:00:00+09:00`)}`);
        const isGroup = (b) => ["participate", "spectate"].includes(b.trainer_slots?.lesson_type);
        const wantPersonal = only === true || only === "personal";
        const keep = open.filter((b) => (wantPersonal ? isGroup(b) : !isGroup(b) && b.trainer_slots?.lesson_type !== "course"));
        if (keep.length) {
          const ids = open.filter((b) => !keep.includes(b) && b.trainer_slots?.lesson_type !== "course").map((b) => Number(b.id));
          for (const id of ids) {
            await sbPatch("slot_bookings", `id=eq.${id}&status=in.(booked,pending_review)`, { status: "done" });
            await sbPatch("slot_bookings", `span_head_id=eq.${id}`, { status: "done" });
          }
          return ids.length;
        }
      }
      const out = await sbRpc("complete_bookings_for_session", {
        p_trainer_id: trainerId, p_student_ids: [...new Set(studentIds)], p_played_at: playedAt,
      });
      if (out?.closed) console.log("[booking] 수업 기록 연동 — 예약", out.closed, "건 done 전이");
      return Number(out?.closed || 0);
    } catch (e) {
      // §23 미실행 배포에서는 함수가 없어 매번 여기로 온다 — 소음이라 코드만 남긴다.
      console.error("close_bookings", e?.message);
      return 0;
    }
  }

  // 그날 앱이 남긴 기록이 있는 수강생(봇 /수업등록 의 중복 건너뛰기 · §37).
  //   ⚠️ created_by = 'portal' 로 좁힌다 — 하루 두 타임을 봇으로 따로 등록하는 정상 운영을 막지 않으려고
  //   (server.js dualWriteSessions 주석 · 실측 2026-09-28 24건 · 55행). 실패는 호출자가 받는다.
  //   취소한 앱 기록(§9.29)은 빼고 본다 — 반대 행(created_by 'void:…')을 같이 읽어 판정한다.
  async function appRecordedOn(trainerId, studentIds, playedAt) {
    const have = await sbSelect("lesson_sessions",
      `select=id,student_id,games,created_by,memo&trainer_id=eq.${trainerId}&played_at=eq.${playedAt}`
      + `&or=(created_by.eq.portal,created_by.eq."auto:bell",created_by.like.void:*)&student_id=in.(${studentIds.join(",")})`);
    const { voided } = voidState(have);
    // 24시간 자동 완료(created_by 'auto:bell' · 계약 §9.39.3 · DDL §86)도 앱 기록이다 — 같은 수업을 봇으로 또 넣으면 판수가 두 번 빠진다
    return new Set(have.filter((r) => APP_CREATED_BY.has(r.created_by) && !voided.has(Number(r.id))).map((r) => Number(r.student_id)));
  }

  // 그날 이 트레이너의 **수업 기록**이 있는 수강생 — 앱 「수업 기록하기」의 중복 판정(계약 §9.9).
  //   앱 · 봇 어느 쪽 기록이든 본다(전환기에 봇과 앱에 같은 수업을 두 번 넣는 것까지 막는다).
  //   판수 조정 행(created_by 'adjreq:…' · §46)과 판수가 0 이하인 정정 행은 수업이 아니라 뺀다.
  //   취소한 기록(§9.29)도 뺀다 — 잘못 넣고 취소한 뒤 다시 넣을 때 묻지 않게. 반대 행이 음수라 판수로 거르지 않고 다 읽는다.
  //   막는 게 아니라 묻는 것이다 — 하루 두 타임이면 앱이 sameDayOk 로 다시 보낸다.
  async function recordedOn(trainerId, studentIds, playedAt) {
    //   판정은 §50 같은 날 판정(DB 함수)과 같은 선 — 조정 행 · 0 이하 행 빼기 — 에 취소(반대 행 · 취소된 옛 행)만 더 뺀다.
    const have = await sbSelect("lesson_sessions",
      `select=id,student_id,games,created_by&trainer_id=eq.${trainerId}&played_at=eq.${playedAt}`
      + `&student_id=in.(${studentIds.join(",")})`);
    const { voided } = voidState(have);
    return new Set(have.filter((r) => Number(r.games) > 0 && !String(r.created_by || "").startsWith("adjreq:")
      && !voidRef(r) && !voided.has(Number(r.id))).map((r) => Number(r.student_id)));
  }

  // 수업 기록 본체 — 봇 /수업등록 과 앱 「수업 기록하기」가 이 함수 하나로 쓴다.
  //   entries = [{ sid, games }] (명부 id 확정분만 · 중복 판정은 호출자가 끝낸 뒤)
  //   반환 = { inserted: [행], unattachedSids, degraded?, closed, error? }
  //   · lesson_enrollment_id 는 SCHEMA_OPTIONAL 이다 — 컬럼이 없는 배포에서는 PGRST204 로 INSERT 전체가 죽고
  //     판수가 통째로 유실된다. 귀속은 부가가치이고 판수 기록이 본체이므로, **칸이 없다는 오류일 때만** 컬럼을 뺀
  //     축소 재요청으로 한 번 흡수한다(admin-panel.js:350 과 같은 처리). 조용히 넘기지 않고 degraded 로 올린다.
  //   · 다른 오류는 저장이 됐는지 모르는 것이다(답만 끊겼을 수 있다) — 다시 넣지 않고 그날 줄을 읽어 본다.
  //     넣기 전에 없던 줄이 사람마다 있으면 저장된 것이고, 하나도 없으면 실패다. 읽지도 못했으면 uncertain 으로 알린다.
  //   · 여러 명(그룹)은 **한 요청**으로 넣는다 — 같이 들어가거나 같이 안 들어간다.
  //   · 예약 닫기 · 부족 점검은 기록이 들어간 뒤에만 한다(축소 재요청으로 들어간 경우도 같다).
  async function writeLessonRows({ trainerId, entries, playedAt, memo, createdBy, closeBookings = true, personalOnly = false, groupOnly = false }) {
    const rows = [], unattachedSids = [];
    for (const e of entries) {
      const enrId = await resolveEnrollmentId(e.sid, trainerId);
      if (enrId == null) unattachedSids.push(e.sid);
      rows.push({ student_id: e.sid, trainer_id: trainerId, played_at: playedAt, games: e.games,
                  memo: memo || null, created_by: createdBy, lesson_enrollment_id: enrId });
    }
    if (!rows.length) return { inserted: [], unattachedSids, closed: 0 };

    const dayRows = () => sbSelect("lesson_sessions", `select=id,student_id,trainer_id,played_at,games,created_by&trainer_id=eq.${Number(trainerId)}`
      + `&played_at=eq.${playedAt}&student_id=in.(${rows.map((r) => Number(r.student_id)).join(",")})`);
    const had = trainerId == null ? null : await dayRows().then((l) => new Set(l.map((r) => Number(r.id))), () => null);
    let inserted, degraded = false;
    try { inserted = await sbInsertMany("lesson_sessions", rows); }
    catch (e) {
      console.error("dualwrite_insert", e?.message);
      if (!columnMissing(e)) {
        const found = had && await dayRows().then((l) => l.filter((r) => !had.has(Number(r.id)) && r.created_by === String(createdBy)), () => null);
        const mine = found && rows.map((r) => found.find((x) => Number(x.student_id) === Number(r.student_id) && Number(x.games) === Number(r.games)));
        if (!mine || (mine.some(Boolean) && !mine.every(Boolean))) return { error: true, uncertain: true, inserted: [], unattachedSids, closed: 0 };
        if (!mine.every(Boolean)) return { error: true, inserted: [], unattachedSids, closed: 0 };
        console.error("dualwrite_insert_found", "답은 끊겼지만 저장돼 있다", rows.length);
        inserted = mine;
        for (const r of rows) found1(r.student_id, playedAt);
      } else
      try {
        inserted = await sbInsertMany("lesson_sessions", rows.map(({ lesson_enrollment_id, ...r }) => r));
        console.error("dualwrite_enr_column_missing", "lesson_enrollment_id 없이 재기록", rows.length);
        degraded = true;
      } catch (e2) {
        console.error("dualwrite_insert_retry", e2?.message);
        return { error: true, inserted: [], unattachedSids, closed: 0 };
      }
    }
    const sids = rows.map((r) => r.student_id);
    const only = personalOnly ? "personal" : groupOnly ? "group" : false;
    const closed = closeBookings ? await closeBookingsFor(trainerId, sids, playedAt, only) : 0;
    // 판수 부족 알림(§45) — 예약이 닫힌 뒤의 잔여로 본다 · 기다리지 않는다
    if (onGamesChanged) { try { onGamesChanged(sids); } catch (e) { console.error("short_hook", e?.message); } }
    return { inserted: Array.isArray(inserted) ? inserted : [], unattachedSids, degraded, closed };
  }

  // 한 수업의 줄을 바꾼다 — 취소 표시(음수)와 새 줄을 **요청 하나**로 넣는다. 같이 들어가거나 같이 안 들어가므로 중간에 끊겨도 반쪽이 남지 않는다.
  //   rows = [{ created_by, played_at, games, memo?, lesson_enrollment_id? }] — 한 수강생 · 한 트레이너의 것
  //   반환 { rows:[넣은 줄(보낸 차례)] } | { error, uncertain? }(uncertain = 들어갔는지 모른다)
  async function writeSwap({ studentId, trainerId, rows }) {
    const full = rows.map((r) => ({ student_id: Number(studentId), trainer_id: Number(trainerId), played_at: r.played_at, games: r.games,
      memo: r.memo ?? null, created_by: r.created_by, lesson_enrollment_id: r.lesson_enrollment_id ?? null }));
    const days = [...new Set(full.map((r) => r.played_at))].join(",");
    const read = () => sbSelect("lesson_sessions", `select=id,played_at,games,created_by,created_at&student_id=eq.${Number(studentId)}&trainer_id=eq.${Number(trainerId)}&played_at=in.(${days})`);
    // 보낸 줄마다 하나씩 짝을 찾는다 — 하나라도 없으면 null
    const pair = (got) => { const pool = got.slice().sort((a, b) => Number(a.id) - Number(b.id)), out = [];
      for (const r of full) { const i = pool.findIndex((g) => g.created_by === r.created_by && Number(g.games) === Number(r.games) && String(g.played_at) === String(r.played_at)); if (i < 0) return null; out.push(pool.splice(i, 1)[0]); }
      return out; };
    const had = await read().then((l) => new Set(l.map((r) => Number(r.id))), () => null);
    let got;
    try { got = await sbInsertMany("lesson_sessions", full); }
    catch (e) {
      console.error("lesson_swap_insert", e?.status || e?.message);
      if (columnMissing(e)) {
        try { got = await sbInsertMany("lesson_sessions", full.map(({ lesson_enrollment_id, ...r }) => r)); }
        catch (e2) { console.error("lesson_swap_retry", e2?.status || e2?.message); return { error: true }; }
      } else {
        const found = had && await read().then((l) => pair(l.filter((r) => !had.has(Number(r.id)))) || [], () => null);
        if (!found) return { error: true, uncertain: true };
        if (!found.length) return { error: true };
        console.error("lesson_swap_found", "답은 끊겼지만 저장돼 있다", found.length);
        got = found;
      }
    }
    if (onGamesChanged) { try { onGamesChanged([Number(studentId)]); } catch (e) { console.error("short_hook", e?.message); } }
    const out = pair(Array.isArray(got) ? got : []);
    return out ? { rows: out } : { error: true, uncertain: true };
  }

  // 예약 「완료」가 already:'session' 으로 닫혔는데(판수는 안 빠졌다) 그날 이 트레이너 · 수강생의 기록이 **취소한 기록뿐**이거나(§9.29)
  //   **그룹 레슨 것뿐**이면(§9.91.5 — 같은 날 개인 레슨은 다른 수업이다) 여기서 판수를 대신 기록한다. 예약 완료 · 음성 초안의 「맞음」이 같이 쓴다.
  //   sessionsMeta = 수업 줄의 그룹 표시(voucher-rules) · games 가 없으면 예약이 잡았던 선차감분.
  //   반환 { games, sessionId, studentId } | null(진짜 기록이 있다 — 종전대로 already_recorded) | { error, uncertain, studentId }
  async function recordOverVoided({ bookingId, playedAt, games, trainerId, sessionsMeta }) {
    if (!playedAt) return null;
    const bk = (await sbSelect("slot_bookings", `select=student_id,games_held&id=eq.${bookingId}&limit=1`))[0];
    if (!bk) return null;
    const rows = await sbSelect("lesson_sessions",
      `select=id,games,created_by&student_id=eq.${bk.student_id}&trainer_id=eq.${trainerId}&played_at=eq.${playedAt}`);
    const { voided } = voidState(rows);
    const live = rows.filter((r) => Number(r.games) > 0 && !String(r.created_by || "").startsWith("adjreq:")
      && !voidRef(r) && !voided.has(Number(r.id)));
    if (live.length) {
      const meta = await sessionsMeta(live.map((r) => r.id));
      if (!live.every((r) => meta.get(Number(r.id))?.rule)) return null;      // 그룹 레슨으로 적힌 줄이라고 확인된 것만
    } else if (!rows.some((r) => voided.has(Number(r.id)))) return null;
    const g = Number.isInteger(games) ? games : Number(bk.games_held || 0);
    if (!(g > 0)) return null;
    const w = await writeLessonRows({ trainerId, entries: [{ sid: bk.student_id, games: g }], playedAt, memo: null, createdBy: "portal", closeBookings: false });
    if (w.error || !w.inserted?.length) {
      // 안 들어간 것이 확실하면 예약을 다시 열어 다시 누를 수 있게 한다 · 모르면 열지 않는다(두 번 빠지지 않게)
      if (!w.uncertain && sbPatch) await sbPatch("slot_bookings", `id=eq.${bookingId}&status=eq.done`, { status: "booked" });
      return { error: true, uncertain: !!w.uncertain, studentId: Number(bk.student_id) };
    }
    console.log("[booking] 완료 — 취소한 기록이나 그룹 레슨 기록만 있던 날이라 판수를 대신 기록", bookingId);
    return { games: g, sessionId: w.inserted[0].id, studentId: Number(bk.student_id) };
  }

  return { recordOverVoided, resolveEnrollmentId, closeBookingsFor, appRecordedOn, recordedOn, writeLessonRows, writeSwap };
};

module.exports.parseLessonDate = parseLessonDate;
module.exports.columnMissing = columnMissing;
module.exports.APP_CREATED_BY = APP_CREATED_BY;
