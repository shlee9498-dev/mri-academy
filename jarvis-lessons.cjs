"use strict";
// ═══════════════ 자비스(유비서) 수업 자동 개폐 — 방송 · 녹화 · 채팅 · DM · 캘린더 근거로 앱 수업을 열고 닫고 복기까지 (Item #105 · Phase 1) ═══════════════
//   (2026-12-05 · 오너 지시 「녹화 파일 확인하면서 다 검토하잖아 · 어플까지 유비서가 닫고 열고 · 방송으로 얻는 정보로 연동」)
//
//   GET  /api/jarvis/lessons/unclosed     — 닫지 않은 수업 목록 + 담당 · 정산 영향 · 자동 닫기 가능 여부(3시간 점검 · 방송 종료 루틴)
//   POST /api/jarvis/lessons/auto-open    — DM · 캘린더 · 방송에서 확정된 원장 수업의 칸 + 예약 카드를 멱등으로 만든다
//   POST /api/jarvis/lessons/auto-close   — 녹화 · 전사 근거(evidence)로 원장 수업을 앱 「완료 · 기록하기」와 같은 함수로 닫고 복기를 남긴다
//   POST /api/jarvis/lessons/reopen       — 자비스가 닫은 예약 하나를 닫기 전으로 되돌린다(「아니야 노쇼였어」)
//
//   인증: 기존 오너 판정 그대로 — 사이트 오너 JWT(reqOwner) 또는 `x-admin-key` = OWNER_API_KEY(clan-verify 와 같은 키 · 새 env 없음).
//         헤더 없음 401 · 틀린 키 / 오너 아님 403.
//
//   지키는 것(새 규칙을 만들지 않는다 — 앱이 쓰는 DB 함수를 그대로 부른다):
//     · 직강 칸 = record_course_attendance(앱 「완료」 직강 분기와 같은 인자) · 끝난 칸은 open → closed(closeEndedCourseSlot 과 같다)
//     · 개인 · 레벨 테스트 = record_lesson_from_booking(앱 「완료」와 같은 함수 · p_source 'app')
//     · 그룹(관전형 · 참여형)은 시간당 차감 규칙(§9.70)이 서버 쪽에 있어 Phase 1 에서는 닫지 않는다 → suggested_review
//     · 💰 금전 안전선: 원장(오너) 본인 칸만 기본 자동. 다른 트레이너 칸은 allowTrainerDeduct:true 없이는 쓰지 않는다(suggested_review)
//     · 근거에 이름이 없는 예약자는 닫지도 노쇼 처리도 하지 않는다(not_in_evidence) — 노쇼는 판수가 걸려 사람 몫이다
//     · 예약 없이 들어온 참석자는 출석을 넣지 않고 보고만 한다(unbookedAttendees) — 회차가 빠지는 일이라 오너 확인
//     · 되돌리기는 자비스가 닫은(admin_audit jarvis.auto_close) 예약만 · 잠긴 달은 못 바꾼다 · 기록은 지우지 않는다(반대 행 · 취소 상태)
//   DDL 없음 — 쓰는 표: trainer_slots · slot_bookings · course_sessions · course_attendance · lesson_sessions · lesson_reviews · admin_audit
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const crypto = require("node:crypto");
const unclosedLessons = require("./unclosed-lessons.cjs");
const { isTestStudent } = require("./test-accounts.cjs");
const { zeroDay, sameDayOwnerSession } = require("./group-lessons.cjs");

const P = "/api/jarvis/lessons";
const KST_MS = 9 * 3600_000;
const SLOT_MIN = 30;
const OPEN = ["booked", "pending_review"];
const LIVE = ["booked", "pending_review", "done"];
const AUTO_TYPES = new Set(["course", "personal", "consult"]);           // Phase 1 자동 닫기 종류
const OPEN_TYPES = new Set(["course", "personal", "consult"]);           // Phase 1 자동 열기 종류
const COURSE_LEVELS = ["초급반", "중급반", "심화반"];
const KIND_KO = { personal: "개인 레슨", spectate: "그룹 관전형", participate: "그룹 참여형", course: "직강", consult: "레벨 테스트" };
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const DEFAULT_DAYS = 60, MAX_DAYS = 120;
const MAX_BULLETS = 20, BULLET_MAX = 400, BODY_MAX = 8000;

const iso = (ms) => new Date(ms).toISOString();
const kstDate = (ms) => new Date(ms + KST_MS).toISOString().slice(0, 10);
function mdw(ms) {
  const d = new Date(ms + KST_MS);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WD[d.getUTCDay()]})`;
}
const norm = (s) => String(s ?? "").normalize("NFC").replace(/\s+/g, "").toLowerCase();

function timingSafeKeyMatch(provided, expected) {
  const a = Buffer.from(String(provided || "")), b = Buffer.from(String(expected || ""));
  if (!a.length || !b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── 근거 읽기(evidence) — 형식이 틀리면 null ──
//   { recording_file?, duration_min?, summary_bullets?[], homework?, attended_students?[], games? }
function readEvidence(e) {
  if (e === undefined || e === null) return { attended: [], bullets: [], homework: null, recordingFile: null, durationMin: null, games: null };
  if (typeof e !== "object" || Array.isArray(e)) return null;
  const allowed = ["recording_file", "duration_min", "summary_bullets", "homework", "attended_students", "games"];
  for (const k of Object.keys(e)) if (!allowed.includes(k)) return null;
  const rf = e.recording_file;
  if (rf !== undefined && rf !== null && (typeof rf !== "string" || rf.length > 500)) return null;
  const dm = e.duration_min;
  if (dm !== undefined && dm !== null && !(Number.isInteger(dm) && dm >= 0 && dm <= 1440)) return null;
  const sb = e.summary_bullets ?? [];
  if (!Array.isArray(sb) || sb.length > MAX_BULLETS || sb.some((x) => typeof x !== "string" || !x.trim() || x.length > BULLET_MAX)) return null;
  const hw = e.homework;
  if (hw !== undefined && hw !== null && (typeof hw !== "string" || hw.length > 1000)) return null;
  const at = e.attended_students ?? [];
  if (!Array.isArray(at) || at.length > 20) return null;
  for (const a of at) {
    if (typeof a === "number" && Number.isInteger(a) && a > 0) continue;
    if (typeof a === "string" && a.trim() && a.length <= 60) continue;
    if (a && typeof a === "object" && !Array.isArray(a)
      && Object.keys(a).every((k) => ["studentId", "discordId", "name"].includes(k))
      && Object.keys(a).length > 0) continue;
    return null;
  }
  const g = e.games;
  if (g !== undefined && g !== null && !(Number.isInteger(g) && g >= 1 && g <= 50)) return null;
  return { attended: at, bullets: sb.map((x) => x.trim()), homework: hw ? hw.trim() : null,
           recordingFile: rf || null, durationMin: dm ?? null, games: g ?? null };
}

// 근거 참석자 한 명이 수강생 행과 같은 사람인가 — id · 디코 id 는 정확히 · 이름은 실명 · 배그 닉 · 디코 닉(공백 · 대소문자 무시)
function attendeeMatches(a, st) {
  if (!st) return false;
  if (typeof a === "number") return Number(st.id) === a;
  const byName = (n) => { const k = norm(n); return !!k && [st.name, st.pubg_name, st.discord_nick].some((v) => v && norm(v) === k); };
  if (typeof a === "string") return /^\d{15,20}$/.test(a.trim()) ? String(st.discord_id || "") === a.trim() : byName(a);
  if (a.studentId != null && Number(a.studentId) === Number(st.id)) return true;
  if (a.discordId != null && String(st.discord_id || "") === String(a.discordId)) return true;
  if (a.name != null && byName(a.name)) return true;
  return false;
}

// 복기 카드 제목 · 본문(수강생 앱에 그대로 보인다 — 근거 문장을 고치지 않는다)
function reviewText(lessonType, startMs, ev) {
  if (!ev.bullets.length && !ev.homework) return null;
  const kind = KIND_KO[lessonType] || "수업";
  const title = `${mdw(startMs)} ${kind} 복기`.slice(0, 60);
  const parts = [`${mdw(startMs)} ${kind} 복기예요`, ...ev.bullets];
  if (ev.homework) parts.push(`숙제: ${ev.homework}`);
  return { title, body: parts.join("\n\n").slice(0, BODY_MAX) };
}

// 닫기 계획(순수 함수 · 쓰기 전 판정 한 벌) — bookings 는 그 칸의 머리 줄 · students 는 id → 행
//   반환 [{ bookingId, studentId, action, reason? }] · action: close | suggested_review | not_in_evidence | skip
function planClose({ slot, bookings, students, ev, ownerId, allowTrainerDeduct, nowMs }) {
  const ended = Date.parse(slot.slot_start) + Number(slot.duration_min || SLOT_MIN) * 60_000 <= nowMs;
  return bookings.map((b) => {
    const base = { bookingId: b.id, studentId: b.student_id };
    if (!OPEN.includes(b.status)) return { ...base, action: "skip", reason: `status_${b.status}` };
    if (isTestStudent(b.student_id)) return { ...base, action: "skip", reason: "test_account" };
    if (Number(slot.trainer_id) !== Number(ownerId) && allowTrainerDeduct !== true)
      return { ...base, action: "suggested_review", reason: "trainer_payout_guard" };
    if (!AUTO_TYPES.has(slot.lesson_type)) return { ...base, action: "suggested_review", reason: "group_manual" };
    if (!ended && slot.lesson_type !== "course") return { ...base, action: "suggested_review", reason: "not_ended" };
    if (!ev.attended.length) return { ...base, action: "suggested_review", reason: "evidence_missing" };
    const st = students.get(Number(b.student_id));
    if (!ev.attended.some((a) => attendeeMatches(a, st))) return { ...base, action: "not_in_evidence" };
    return { ...base, action: "close" };
  });
}

// ═══════════════ 라우트 ═══════════════
function mountJarvisLessons(app, deps) {
  const { sbSelect, sbInsert, sbPatch, sbRpc, getUser, reqOwner } = deps;
  const limit = typeof deps.limit === "function" ? deps.limit : () => (_q, _s, next) => next();
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const ownerKey = typeof deps.ownerKey === "function" ? deps.ownerKey : () => process.env.OWNER_API_KEY || "";
  const onGamesChanged = typeof deps.onGamesChanged === "function" ? deps.onGamesChanged : null;
  const onConsultDone = typeof deps.onConsultDone === "function" ? deps.onConsultDone : null;
  const onHeld = typeof deps.onHeld === "function" ? deps.onHeld : null;
  // 자동으로 닫지 않은 개인 레슨을 원장에게 알린다 — 자비스가 여러 번 불러도 예약마다 한 번. 못 보냈으면 다음에 다시
  async function tellHeld(info) {
    if (!onHeld) return;
    const target = `slot_bookings:${info.bookingId}`;
    try {
      const seen = await sbSelect("admin_audit", `select=id&action=eq.jarvis.held&target=eq.${encodeURIComponent(target)}&limit=1`);
      if (seen.length || (await onHeld(info)) === false) return;
      await sbInsert("admin_audit", { actor_id: "system", actor_name: "자동", action: "jarvis.held", target, detail: { day: info.day } });
    } catch (e) { console.error("jarvis_held_notice", info.bookingId, e?.status || e?.message); }
  }
  const enc = encodeURIComponent;

  const fail = (res, status, code, extra) => res.status(status).json({ error: { code, ...(extra || {}) } });
  const rateLimit = (name, max, ms) => limit(name, max, ms, (res) => fail(res, 429, "rate_limited"));
  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    console.error("jarvis_lessons_error", req.method, (req.originalUrl || "").split("?")[0], e?.status || e?.message);
    if (res.headersSent) return;
    if (/42P01|PGRST205|PGRST202|42883/.test(String(e?.body || e?.message))) return fail(res, 503, "schema_missing");
    fail(res, 503, "unavailable");
  });
  const bodyOnly = (allowed) => (req, res, next) => {
    const b = req.body;
    if (b === undefined || b === null) return next();
    if (typeof b !== "object" || Array.isArray(b)) return fail(res, 400, "invalid_body");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) return fail(res, 400, "invalid_body", { key: k });
    next();
  };
  const ready = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

  // ── 오너 게이트: x-admin-key(OWNER_API_KEY) 또는 오너 JWT ──
  function requireOwner(req, res, next) {
    const raw = typeof req.headers["x-admin-key"] === "string" ? req.headers["x-admin-key"].trim() : "";
    if (raw) {
      const expected = String(ownerKey() || "").trim();
      if (!expected || !timingSafeKeyMatch(raw, expected)) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "key", discordId: null };
    } else {
      if (!getUser(req)) return fail(res, 401, "login_required");
      const who = reqOwner(req);
      if (!who) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "jwt", discordId: String(who.id) };
    }
    if (!ready()) return fail(res, 503, "unavailable");
    next();
  }

  async function ownerStaff(actor) {
    const rows = await sbSelect("staff", "select=id,name,role,active,discord_id&role=eq.owner");
    const live = rows.filter((r) => r.active !== false);
    return (actor?.discordId && live.find((r) => String(r.discord_id) === actor.discordId)) || live[0] || null;
  }
  async function studentsById(ids) {
    const l = [...new Set(ids.filter((x) => x != null).map(Number))];
    if (!l.length) return new Map();
    const rows = await sbSelect("students", `select=id,name,pubg_name,discord_nick,discord_id&id=in.(${l.join(",")})`);
    return new Map(rows.map((r) => [Number(r.id), r]));
  }
  async function staffNames(ids) {
    const l = [...new Set(ids.filter((x) => x != null).map(Number))];
    if (!l.length) return new Map();
    const rows = await sbSelect("staff", `select=id,name,role&id=in.(${l.join(",")})`);
    return new Map(rows.map((r) => [Number(r.id), r]));
  }
  async function audit(owner, action, bookingId, detail, target = `slot_bookings:${bookingId}`) {
    try {
      return await sbInsert("admin_audit", { actor_id: `staff:${owner.id}`, actor_name: `${owner.name}(유비서 대행)`, action,
                                             target, detail });
    } catch (e) { console.error("jarvis_audit", action, e?.status || e?.message); return null; }
  }

  // ═══════════ GET /unclosed ═══════════
  app.get(`${P}/unclosed`, rateLimit("jarvisRead", 120, 60_000), requireOwner, wrap(async (req, res) => {
    const days = req.query.days === undefined ? DEFAULT_DAYS : Number(req.query.days);
    if (!(Number.isInteger(days) && days >= 1 && days <= MAX_DAYS)) return fail(res, 400, "invalid_query");
    const nowMs = now();
    const owner = await ownerStaff(req.jarvisActor);
    const slots = await sbSelect("trainer_slots", "select=id,trainer_id,slot_start,duration_min,lesson_type,status"
      + `&status=neq.cancelled&slot_start=gte.${enc(iso(nowMs - days * 86400_000))}&slot_start=lt.${enc(iso(nowMs))}`);
    const slotMap = new Map(slots.map((s) => [s.id, s]));
    let books = [];
    const ids = slots.map((s) => s.id);
    for (let i = 0; i < ids.length; i += 150) {
      books = books.concat(await sbSelect("slot_bookings", "select=id,slot_id,student_id,status,duration_min,span_head_id"
        + `&status=in.(${OPEN.join(",")})&slot_id=in.(${ids.slice(i, i + 150).join(",")})`));
    }
    const list = unclosedLessons.unclosedOf(books, slotMap, nowMs);
    const [names, studs] = await Promise.all([staffNames(list.map((x) => x.trainerId)), studentsById(list.map((x) => x.studentId))]);
    const items = list.map((x) => {
      const isOwner = owner != null && Number(x.trainerId) === Number(owner.id);
      const auto = isOwner && AUTO_TYPES.has(x.lessonType);
      return {
        bookingId: x.bookingId, slotId: x.slotId, startAt: x.startAt, endAt: x.endAt, lessonType: x.lessonType, status: x.status,
        trainerId: x.trainerId, trainerName: names.get(Number(x.trainerId))?.name || null, isOwnerLesson: isOwner,
        studentId: x.studentId, studentName: studs.get(Number(x.studentId))?.name || null,
        daysOpen: Math.max(1, Math.floor((Date.parse(kstDate(nowMs)) - Date.parse(kstDate(Date.parse(x.startAt)))) / 86400_000)),
        // 정산 영향: 원장 본인 수업은 트레이너 지급이 없다 · 다른 트레이너 수업은 닫히는 판수가 그 트레이너 지급에 들어간다
        settlementImpact: isOwner ? "owner_self" : "trainer_payout",
        autoClose: auto ? "allowed" : isOwner ? "manual_group" : "blocked_trainer_payout",
      };
    });
    res.json({ count: items.length, autoClosable: items.filter((i) => i.autoClose === "allowed").length, items });
  }));

  // ═══════════ POST /auto-open ═══════════
  app.post(`${P}/auto-open`, rateLimit("jarvisWrite", 30, 60_000),
    bodyOnly(["startAt", "durationMin", "lessonType", "courseLevel", "capacity", "studentId", "discordId", "studentName", "source", "dryRun"]),
    requireOwner, wrap(async (req, res) => {
      const b = req.body || {};
      const startMs = typeof b.startAt === "string" ? Date.parse(b.startAt) : NaN;
      const type = b.lessonType;
      if (!Number.isFinite(startMs) || startMs % (SLOT_MIN * 60_000) !== 0 || !OPEN_TYPES.has(type)) return fail(res, 400, "invalid_body");
      const span = b.durationMin ?? (type === "course" ? 180 : 60);
      if (![30, 60, 90, 120, 150, 180].includes(span)) return fail(res, 400, "invalid_body");
      if (type === "consult" && ![60, 90].includes(span)) return fail(res, 400, "invalid_body");
      if (b.courseLevel !== undefined && (type !== "course" || (b.courseLevel !== null && !COURSE_LEVELS.includes(b.courseLevel))))
        return fail(res, 400, "invalid_body");
      const capacity = b.capacity ?? (type === "course" ? 3 : 1);
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 8 || (type !== "course" && capacity !== 1)) return fail(res, 400, "invalid_body");
      if (b.source !== undefined && !["dm", "calendar", "broadcast", "chat", "manual"].includes(b.source)) return fail(res, 400, "invalid_body");
      if (b.dryRun !== undefined && typeof b.dryRun !== "boolean") return fail(res, 400, "invalid_body");
      const nowMs = now();
      if (startMs + span * 60_000 <= nowMs) return fail(res, 409, "already_ended");

      const owner = await ownerStaff(req.jarvisActor);
      if (!owner) return fail(res, 503, "owner_missing");

      // 수강생(선택) — id · 디코 id · 이름 하나. 이름이 둘 이상 맞으면 고르지 않는다.
      let student = null;
      if (b.studentId !== undefined || b.discordId !== undefined || b.studentName !== undefined) {
        let rows = [];
        if (Number.isInteger(b.studentId)) rows = await sbSelect("students", `select=id,name,status&id=eq.${b.studentId}`);
        else if (typeof b.discordId === "string" && /^\d{15,20}$/.test(b.discordId)) rows = await sbSelect("students", `select=id,name,status&discord_id=eq.${b.discordId}`);
        else if (typeof b.studentName === "string" && b.studentName.trim()) rows = await sbSelect("students", `select=id,name,status&name=eq.${enc(b.studentName.trim())}`);
        else return fail(res, 400, "invalid_body");
        if (rows.length > 1) return fail(res, 409, "student_ambiguous", { count: rows.length });
        student = rows[0] || null;
        if (!student) return fail(res, 404, "student_not_found");
      }

      // 같은 시각 · 같은 종류의 원장 칸이 있으면 그 칸을 쓴다(멱등) · 시간이 겹치는 다른 칸이 있으면 멈춘다
      const dayFrom = startMs - 24 * 3600_000, endMs = startMs + span * 60_000;
      const near = await sbSelect("trainer_slots", "select=id,trainer_id,slot_start,duration_min,lesson_type,status,capacity"
        + `&trainer_id=eq.${owner.id}&status=neq.cancelled&slot_start=gte.${enc(iso(dayFrom))}&slot_start=lt.${enc(iso(endMs))}`);
      const overlapping = near.filter((s) => Date.parse(s.slot_start) < endMs && startMs < Date.parse(s.slot_start) + Number(s.duration_min || SLOT_MIN) * 60_000);
      let slot = overlapping.find((s) => Date.parse(s.slot_start) === startMs && s.lesson_type === type) || null;
      if (!slot && overlapping.length) return fail(res, 409, "slot_conflict", { slots: overlapping.map((s) => ({ id: s.id, startAt: s.slot_start, lessonType: s.lesson_type })) });

      let existingBooking = null;
      if (slot && student) {
        const bs = await sbSelect("slot_bookings", `select=id,status&slot_id=eq.${slot.id}&student_id=eq.${student.id}&status=in.(${LIVE.join(",")})&span_head_id=is.null`);
        existingBooking = bs[0] || null;
      }
      const plan = { slot: slot ? "reuse" : "open", booking: !student ? "none" : existingBooking ? "reuse" : "create" };
      if (b.dryRun) return res.json({ dryRun: true, plan, slotId: slot?.id ?? null, bookingId: existingBooking?.id ?? null, studentId: student?.id ?? null });

      let slotCreated = false;
      if (!slot) {
        const out = type === "course"
          ? await sbRpc("open_course_slot", { p_trainer_id: owner.id, p_start: iso(startMs), p_span_min: span, p_capacity: capacity, p_level: b.courseLevel ?? null })
          : await sbRpc("open_trainer_slots", { p_trainer_id: owner.id, p_start: iso(startMs), p_span_min: span, p_lesson_type: type, p_capacity: 1 });
        if (out?.error) return fail(res, 409, out.error);
        slot = { id: out.firstId };
        slotCreated = true;
      }
      let bookingId = existingBooking?.id ?? null, bookingCreated = false;
      if (student && !existingBooking) {
        const out = type === "course"
          ? await sbRpc("book_course_slot", { p_student_id: student.id, p_slot_id: slot.id, p_by_staff: owner.id, p_course_id: null })
          : type === "personal"
            ? await sbRpc("book_slot_trainer", { p_student_id: student.id, p_slot_id: slot.id, p_duration_min: span })
            : await sbRpc("book_slot", { p_student_id: student.id, p_slot_id: slot.id, p_duration_min: null });
        if (out?.error) return fail(res, 409, out.error, { slotId: slot.id, slotCreated });
        bookingId = out.bookingId; bookingCreated = true;
        if (Number(out.gamesHeld) > 0 && onGamesChanged) onGamesChanged([student.id]);
      }
      if (slotCreated || bookingCreated)
        await audit(owner, "jarvis.auto_open", bookingId,
          { slotId: slot.id, slotCreated, bookingCreated, studentId: student?.id ?? null, lessonType: type, startAt: iso(startMs), durationMin: span, source: b.source || null },
          bookingId != null ? `slot_bookings:${bookingId}` : `trainer_slots:${slot.id}`);
      res.json({ slotId: slot.id, slotCreated, bookingId, bookingCreated, studentId: student?.id ?? null, lessonType: type, startAt: iso(startMs) });
    }));

  // ═══════════ POST /auto-close ═══════════
  async function findSlot(b, owner) {
    if (Number.isInteger(b.bookingId)) {
      const bk = (await sbSelect("slot_bookings", `select=id,slot_id,span_head_id&id=eq.${b.bookingId}&limit=1`))[0];
      if (!bk) return null;
      const id = bk.span_head_id == null ? bk.slot_id : null;
      if (id == null) return null;
      return (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type,status&id=eq.${id}&limit=1`))[0] || null;
    }
    if (Number.isInteger(b.slotId))
      return (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type,status&id=eq.${b.slotId}&limit=1`))[0] || null;
    // startAt — 원장 칸 중 [시작 − 30분, 끝) 안에 드는 것 · 여럿이면 시작이 가장 가까운 칸
    const t = Date.parse(b.startAt);
    const rows = await sbSelect("trainer_slots", "select=id,trainer_id,slot_start,duration_min,lesson_type,status"
      + `&trainer_id=eq.${owner.id}&status=neq.cancelled&slot_start=gte.${enc(iso(t - 24 * 3600_000))}&slot_start=lte.${enc(iso(t + 30 * 60_000))}`);
    const hit = rows.filter((s) => {
      const s0 = Date.parse(s.slot_start);
      return s0 - 30 * 60_000 <= t && t < s0 + Number(s.duration_min || SLOT_MIN) * 60_000;
    }).sort((a, c) => Math.abs(Date.parse(a.slot_start) - t) - Math.abs(Date.parse(c.slot_start) - t));
    return hit[0] || null;
  }

  async function saveReview(slot, studentId, anchor, ev) {
    const text = reviewText(slot.lesson_type, Date.parse(slot.slot_start), ev);
    if (!text) return null;
    const key = anchor.courseSessionId != null
      ? `jarvis:course_session:${anchor.courseSessionId}:student:${studentId}`
      : anchor.lessonSessionId != null ? `jarvis:lesson_session:${anchor.lessonSessionId}:student:${studentId}`
        : `jarvis:booking:${anchor.bookingId}`;
    const had = (await sbSelect("lesson_reviews", `select=id&src_msg=eq.${enc(key)}&limit=1`))[0];
    if (had) return { id: had.id, created: false };
    const row = await sbInsert("lesson_reviews", {
      student_id: studentId,
      anchor_kind: anchor.courseSessionId != null ? "course" : anchor.lessonSessionId != null ? "lesson" : "none",
      lesson_session_id: anchor.lessonSessionId ?? null, course_session_id: anchor.courseSessionId ?? null, course_id: anchor.courseId ?? null,
      author_role: "trainer", author_staff_id: slot.trainer_id, source: "app", status: "published",
      title: text.title, body: text.body, src_msg: key, published_at: new Date(now()).toISOString(), visibility: "private",
    });
    return { id: row?.id ?? null, created: true };
  }

  async function closeEndedCourseSlot(slot, nowMs) {
    if (slot.status !== "open") return false;
    if (!(Date.parse(slot.slot_start) + Number(slot.duration_min || 0) * 60_000 <= nowMs)) return false;
    try { return (await sbPatch("trainer_slots", `id=eq.${slot.id}&status=eq.open`, { status: "closed" })).length > 0; }
    catch (e) { console.error("jarvis_slot_close", slot.id, e?.status || e?.message); return false; }
  }

  app.post(`${P}/auto-close`, rateLimit("jarvisWrite", 30, 60_000),
    bodyOnly(["bookingId", "slotId", "startAt", "evidence", "dryRun", "allowTrainerDeduct"]), requireOwner, wrap(async (req, res) => {
      const b = req.body || {};
      const targets = [Number.isInteger(b.bookingId), Number.isInteger(b.slotId), typeof b.startAt === "string" && Number.isFinite(Date.parse(b.startAt))].filter(Boolean).length;
      if (targets !== 1) return fail(res, 400, "invalid_body");
      if (b.dryRun !== undefined && typeof b.dryRun !== "boolean") return fail(res, 400, "invalid_body");
      if (b.allowTrainerDeduct !== undefined && typeof b.allowTrainerDeduct !== "boolean") return fail(res, 400, "invalid_body");
      const ev = readEvidence(b.evidence);
      if (!ev) return fail(res, 400, "invalid_evidence");
      const nowMs = now();
      const owner = await ownerStaff(req.jarvisActor);
      if (!owner) return fail(res, 503, "owner_missing");
      const slot = await findSlot(b, owner);
      if (!slot) return fail(res, 404, "slot_not_found");
      if (Date.parse(slot.slot_start) > nowMs) return fail(res, 409, "not_started");

      let bookings = await sbSelect("slot_bookings", `select=id,slot_id,student_id,status,games_held,span_head_id&slot_id=eq.${slot.id}&span_head_id=is.null`);
      if (Number.isInteger(b.bookingId)) bookings = bookings.filter((x) => x.id === b.bookingId);
      const students = await studentsById(bookings.map((x) => x.student_id).concat(ev.attended.filter((a) => typeof a === "number")));
      const plan = planClose({ slot, bookings, students, ev, ownerId: owner.id, allowTrainerDeduct: b.allowTrainerDeduct, nowMs });

      // 예약 없이 근거에만 있는 참석자 — 쓰지 않고 보고만
      const bookedStudents = bookings.map((x) => students.get(Number(x.student_id))).filter(Boolean);
      const unbookedAttendees = ev.attended.filter((a) => !bookedStudents.some((st) => attendeeMatches(a, st)));
      const settlementImpact = Number(slot.trainer_id) === Number(owner.id) ? "owner_self" : "trainer_payout";
      const head = { slotId: slot.id, lessonType: slot.lesson_type, startAt: slot.slot_start, trainerId: slot.trainer_id, settlementImpact, unbookedAttendees };
      if (b.dryRun) return res.json({ dryRun: true, ...head, plan });

      const toClose = plan.filter((p) => p.action === "close");
      const results = plan.filter((p) => p.action !== "close").map((p) => ({ ...p }));
      if (!toClose.length) return res.json({ ...head, closed: 0, results });

      if (slot.lesson_type === "course") {
        const present = toClose.map((p) => p.studentId);
        const out = await sbRpc("record_course_attendance", {
          p_trainer_id: slot.trainer_id, p_slot_id: slot.id, p_present: present, p_held_on: null,
          p_level: null, p_start_time: null, p_duration_min: null,
          p_actor: `staff:${slot.trainer_id}`, p_same_day_ok: false, p_mark_absent: false,
        });
        if (out?.error) {
          for (const p of toClose) results.push({ ...p, action: "error", reason: out.error === "students_rejected"
            ? (out.rejected || []).find((r) => Number(r.studentId) === Number(p.studentId))?.code || "rejected" : out.error });
        } else {
          const slotClosed = await closeEndedCourseSlot(slot, nowMs);
          for (const p of toClose) {
            const rec = (out.recorded || []).find((r) => Number(r.studentId) === Number(p.studentId));
            if (!rec) { results.push({ ...p, action: "already_recorded" }); continue; }
            const att = (await sbSelect("course_attendance", `select=id&session_id=eq.${out.sessionId}&course_id=eq.${rec.courseId}&status=eq.done&limit=1`))[0];
            const review = await saveReview(slot, p.studentId, { courseSessionId: out.sessionId, courseId: rec.courseId, bookingId: p.bookingId }, ev);
            await audit(owner, "jarvis.auto_close", p.bookingId, {
              kind: "course", slotId: slot.id, studentId: p.studentId, courseSessionId: out.sessionId, courseId: rec.courseId,
              attendanceId: att?.id ?? null, reviewId: review?.id ?? null, slotClosed,
              evidence: { recording_file: ev.recordingFile, duration_min: ev.durationMin } });
            results.push({ ...p, action: "closed", outcome: "attended", courseSessionId: out.sessionId, unitsLeft: Number(rec.unitsLeft),
                           overdrawn: rec.overdrawn === true, reviewId: review?.id ?? null });
          }
        }
      } else {
        for (const p of toClose) {
          // 같은 날 기록이 그룹 레슨 것이나 취소한 것뿐이면 함수가 예약만 닫아 회차가 0회 빠진다(§9.91.5) — 닫지 않고 원장에게 알린다
          const day = kstDate(Date.parse(slot.slot_start));
          const zero = slot.lesson_type === "personal" ? await zeroDay(sbSelect, { studentId: p.studentId, trainerId: slot.trainer_id, day }) : null;
          if (zero) {
            results.push({ ...p, action: "suggested_review", reason: `same_day_${zero}` });
            await tellHeld({ bookingId: p.bookingId, studentId: p.studentId, day });
            continue;
          }
          const ownerDone = slot.lesson_type === "personal" && Number(slot.trainer_id) !== Number(owner.id)
            ? await sameDayOwnerSession(sbSelect, { studentId: p.studentId, trainerId: slot.trainer_id, day }) : null;
          if (ownerDone) {
            results.push({ ...p, action: "suggested_review", reason: "same_day_owner" });
            await tellHeld({ bookingId: p.bookingId, studentId: p.studentId, day });
            continue;
          }
          const out = await sbRpc("record_lesson_from_booking", {
            p_trainer_id: slot.trainer_id, p_booking_id: p.bookingId,
            p_games: slot.lesson_type === "consult" ? null : ev.games, p_played_at: null, p_source: "app",
          });
          if (out?.error) { results.push({ ...p, action: "error", reason: out.error }); continue; }
          if (out?.already) { results.push({ ...p, action: "already_recorded", reason: out.already }); continue; }
          if (out?.closed && out?.reason === "no_hold" && onConsultDone)
            onConsultDone(p.bookingId, { id: owner.id, name: owner.name, role: "owner" });
          if (out?.recorded && onGamesChanged) onGamesChanged([p.studentId]);
          const review = await saveReview(slot, p.studentId, { lessonSessionId: out.sessionId ?? null, bookingId: p.bookingId }, ev);
          await audit(owner, "jarvis.auto_close", p.bookingId, {
            kind: out?.recorded ? "lesson" : "consult", slotId: slot.id, studentId: p.studentId,
            lessonSessionId: out.sessionId ?? null, games: Number(out.games || 0), reviewId: review?.id ?? null,
            evidence: { recording_file: ev.recordingFile, duration_min: ev.durationMin } });
          results.push({ ...p, action: "closed", outcome: out?.recorded ? "recorded" : "closed_no_games", games: Number(out.games || 0),
                         remainingAfter: out.remainingAfter ?? null, remainingWasShort: out.remainingWasShort === true, reviewId: review?.id ?? null });
        }
      }
      res.json({ ...head, closed: results.filter((r) => r.action === "closed").length, results });
    }));

  // ═══════════ POST /reopen ═══════════
  app.post(`${P}/reopen`, rateLimit("jarvisWrite", 30, 60_000), bodyOnly(["bookingId", "reason"]), requireOwner, wrap(async (req, res) => {
    const bookingId = req.body?.bookingId;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!Number.isInteger(bookingId) || reason.length < 2 || reason.length > 200) return fail(res, 400, "invalid_body");
    const owner = await ownerStaff(req.jarvisActor);
    if (!owner) return fail(res, 503, "owner_missing");
    const bk = (await sbSelect("slot_bookings", `select=id,slot_id,student_id,status,span_head_id&id=eq.${bookingId}&limit=1`))[0];
    if (!bk || bk.span_head_id != null) return fail(res, 404, "not_found");
    const marks = await sbSelect("admin_audit", `select=id,action,detail&target=eq.${enc(`slot_bookings:${bookingId}`)}&action=in.(jarvis.auto_close,jarvis.reopen)&order=id.desc&limit=1`);
    const last = marks[0];
    if (!last) return fail(res, 409, "not_jarvis_closed");                // 자비스가 닫은 예약만 되돌린다
    if (last.action === "jarvis.reopen") return res.json({ bookingId, reopened: true, already: true });
    if (bk.status === "booked" || bk.status === "pending_review") return res.json({ bookingId, reopened: true, already: true });
    const d = last.detail || {};
    const [slot] = await sbSelect("trainer_slots", `select=id,trainer_id,status,lesson_type&id=eq.${bk.slot_id}&limit=1`);
    if (!slot) return fail(res, 404, "not_found");
    const undone = {};

    if (slot.lesson_type === "course") {
      let attId = d.attendanceId ?? null;
      if (attId == null) {
        const ses = (await sbSelect("course_sessions", `select=id&slot_id=eq.${slot.id}&limit=1`))[0];
        if (ses) {
          const crs = await sbSelect("courses", `select=id&student_id=eq.${bk.student_id}`);
          if (crs.length) {
            const a = (await sbSelect("course_attendance", `select=id&session_id=eq.${ses.id}&course_id=in.(${crs.map((c) => c.id).join(",")})&status=eq.done&limit=1`))[0];
            attId = a?.id ?? null;
          }
        }
      }
      if (attId != null) {
        const out = await sbRpc("cancel_course_attendance", { p_trainer_id: owner.id, p_attendance_id: attId, p_reason: reason, p_actor: `staff:${owner.id}` });
        if (out?.error && out.error !== "already_cancelled") return fail(res, 409, out.error);
        undone.attendanceId = attId; undone.unitsLeft = out?.unitsLeft ?? null;
      }
    } else if (d.lessonSessionId != null) {
      const row = (await sbSelect("lesson_sessions", `select=id,student_id,trainer_id,played_at,games,settled_period,lesson_enrollment_id&id=eq.${d.lessonSessionId}&limit=1`))[0];
      if (row) {
        if (row.settled_period) return fail(res, 409, "period_locked", { period: row.settled_period });
        const locks = await sbSelect("period_locks", "select=period&released_at=is.null");
        const period = String(row.played_at).slice(0, 7);
        if (locks.some((l) => l.period === period)) return fail(res, 409, "period_locked", { period });
        const vm = await sbSelect("lesson_sessions", `select=id,created_by&created_by=in.(void:${row.id},void:${row.id}:rev)`);
        const voided = vm.filter((m) => m.created_by === `void:${row.id}`).length > vm.filter((m) => m.created_by === `void:${row.id}:rev`).length;
        if (!voided) {
          const mark = await sbInsert("lesson_sessions", { student_id: row.student_id, trainer_id: row.trainer_id, played_at: row.played_at,
            games: -Number(row.games), memo: null, created_by: `void:${row.id}`, lesson_enrollment_id: row.lesson_enrollment_id ?? null });
          undone.voidMarkId = mark?.id ?? null; undone.games = Number(row.games);
        }
      }
    }
    // 예약을 다시 연다(닫지 않은 수업으로 돌아간다 · 선차감은 상태를 따라 다시 잡힌다)
    await sbPatch("slot_bookings", `id=eq.${bookingId}&status=in.(done,no_show)`, { status: "booked" });
    await sbPatch("slot_bookings", `span_head_id=eq.${bookingId}&status=in.(done,no_show)`, { status: "booked" });
    if (d.slotClosed && slot.status === "closed") await sbPatch("trainer_slots", `id=eq.${slot.id}&status=eq.closed`, { status: "open" });
    if (d.reviewId != null) await sbPatch("lesson_reviews", `id=eq.${d.reviewId}&hidden_at=is.null`, { hidden_at: new Date(now()).toISOString() });
    if (onGamesChanged) onGamesChanged([bk.student_id]);
    await audit(owner, "jarvis.reopen", bookingId, { reason, ...undone, reviewHidden: d.reviewId ?? null });
    res.json({ bookingId, reopened: true, already: false, ...undone });
  }));
}

module.exports = { mountJarvisLessons, readEvidence, attendeeMatches, reviewText, planClose, timingSafeKeyMatch };
