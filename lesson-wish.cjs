"use strict";
// ═══════════════ 원하는 시간 남기기 (계약 trainer-portal-api §9.91.3) ═══════════════
//   수강생: GET · POST /api/student-portal/lesson-wish — 요일과 시작 시각을 남기면 원장 앱 「희망 시간」 표에 저장한다. 예약이 아니다(칸을 잡지 않는다).
//   저장은 희망 시간 표(student_time_prefs · §9.60)를 그대로 쓴다. 새 표 · 새 칸 없음.
//   구 평문 오너 DM(MRI 유비서)은 gmi-casino-bot 1클릭 확정 버튼 DM과 중복되지 않도록 기본 OFF이며 WISH_PLAIN_DM_ENABLED=1 일 때만 보낸다.
// ⚠️ 고를 수 없는 시간(lesson-intake.cjs BLOCKED · 수·일 18:30~22:00 불가)에 1분이라도 걸치면 안 받는다. P · 결제 · 예약은 읽기만 한다. 로그에 이름 · 글을 남기지 않는다.
const { BLOCKED, toMin, overlapsBlocked, loadTrace, LEAD_NAME, RECEIVED_TEXT } = require("./lesson-intake.cjs");

const DAYS = Object.freeze([["mon", "월"], ["tue", "화"], ["wed", "수"], ["thu", "목"], ["fri", "금"], ["sat", "토"], ["sun", "일"]]
  .map(([key, label]) => Object.freeze({ key, label })));
const TIME_FROM = "09:00", TIME_TO = "24:00", STEP_MIN = 30, MAX_WISHES = 5, NOTE_MAX = 40, MEMO_MAX = 100;
const DURATIONS = Object.freeze([60, 90, 120]);   // 맨 위 칸 — 앱 옛 판이 읽는다. 종류마다의 길이는 KINDS 가 정본
const KINDS = Object.freeze([
  Object.freeze({ key: "personal", label: "개인레슨", durations: Object.freeze([60, 90, 120]) }),
  Object.freeze({ key: "group", label: "그룹 레슨", durations: Object.freeze([120, 180, 240]) }),
]);
const GUIDE = "원하는 요일과 시간을 남겨 주시면 확인하고 알려 드려요";
// 희망 시간 표의 시간 덩어리(time-prefs.cjs BLOCKS 와 같은 경계)
const blockOf = (min) => (min < 12 * 60 ? "morning" : min < 17 * 60 ? "afternoon" : min < 20 * 60 ? "evening" : min < 23 * 60 ? "night" : "late");
const durLabel = (min) => `${Math.floor(min / 60)}시간${min % 60 ? " 30분" : ""}`;
const dayLabel = (key) => DAYS.find((d) => d.key === key).label;

// 본문 → { wishes, durationMin, kind, note, slots, text } 또는 { error }
function readWish(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "invalid_body" };
  const kind = KINDS.find((k) => k.key === b.kind);
  if (!kind || !kind.durations.includes(b.durationMin)) return { error: "invalid_body" };
  if (b.note !== undefined && b.note !== null && typeof b.note !== "string") return { error: "invalid_body" };
  const note = String(b.note || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (note.length > NOTE_MAX) return { error: "note_too_long" };
  if (!Array.isArray(b.wishes) || !b.wishes.length || b.wishes.length > MAX_WISHES) return { error: "invalid_wishes" };
  const seen = new Set(), wishes = [];
  for (const w of b.wishes) {
    const s = w && typeof w === "object" && /^\d{2}:\d{2}$/.test(String(w.start)) ? toMin(w.start) : NaN;
    if (!Number.isInteger(s) || !DAYS.some((d) => d.key === w.day) || s % STEP_MIN || s < toMin(TIME_FROM) || s + b.durationMin > toMin(TIME_TO)) return { error: "invalid_wishes" };
    if (overlapsBlocked(w.day, s, s + b.durationMin)) return { error: "blocked_time" };
    if (!seen.has(`${w.day}${s}`)) { seen.add(`${w.day}${s}`); wishes.push({ day: w.day, start: w.start, min: s }); }
  }
  const order = (w) => DAYS.findIndex((d) => d.key === w.day) * 1440 + w.min;
  wishes.sort((a, c) => order(a) - order(c));
  const text = [wishes.map((w) => `${dayLabel(w.day)} ${w.start}`).join(", "), durLabel(b.durationMin), kind.key === "group" ? "그룹" : "개인", note].filter(Boolean).join(" · ");
  return { wishes: wishes.map(({ day, start }) => ({ day, start })), durationMin: b.durationMin, kind: kind.key, note: note || null,
    slots: [...new Set(wishes.map((w) => `${w.day}:${blockOf(w.min)}`))], text: text.slice(0, MEMO_MAX) };
}
// 이 화면을 보일 분인가 — 원장에게 배우는 분 · 담당이 처음부터 없던 분. 전에 배우던 분이 비어 있으면(원장이 아직 안 골랐으면) 안 보인다
const wishOpen = (trace, leadId) => !!trace && leadId != null && (trace.trainers.has(Number(leadId)) || (trace.trainers.size === 0 && !trace.closed));
// 원장 DM(운영진용 말투) — 기본 OFF, WISH_PLAIN_DM_ENABLED=1 일 때만 발송
const wishDm = (who, text) => `🗓️ 원하는 시간을 남겼어 · ${who || "수강생"}\n${text}\n예약은 아직이야. 원장 앱 「희망 시간」에도 있어`;
const isPlainDmEnabled = (env = process.env) => String((env && env.WISH_PLAIN_DM_ENABLED) || "").trim() === "1";

// deps: sbSelect · sbInsert · sbPatch · limit · portal(fail · scrub · requireStudent) · dm(discordId, text) · ownerDiscordId · env · now · log
function mountLessonWish(app, deps) {
  const { sbSelect, sbInsert, sbPatch, limit, portal } = deps;
  const { fail, scrub, requireStudent } = portal;
  const env = deps.env || process.env;
  const now = deps.now || (() => Date.now()), log = deps.log || console;
  const P = "/api/student-portal/lesson-wish";
  const rate = (key, max) => limit(key, max, 60_000, (res) => fail(res, 429, "rate_limited"));
  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    log.error("lesson_wish_error", req.method, (e && e.status) || "", String((e && e.message) || "").slice(0, 80));
    if (!res.headersSent) fail(res, 503, "portal_unavailable");
  });
  const leadOf = async () => (await sbSelect("staff", "select=id,name,active&role=eq.owner&order=id.asc&limit=1"))[0] || null;
  async function mineOf(sid, leadId) {
    const r = (await sbSelect("student_time_prefs", `select=memo,trainer_id,created_at&student_id=eq.${sid}&active=is.true&order=created_at.desc&limit=1`))[0];
    return r && r.memo && leadId != null && Number(r.trainer_id) === Number(leadId) ? { text: r.memo, updatedAt: r.created_at } : null;
  }
  app.get(P, rate("lessonWishRead", 60), requireStudent, wrap(async (req, res) => {
    if (!req.portal.sub) {
      return res.json(scrub({ show: false, to: LEAD_NAME, guide: GUIDE, days: DAYS, timeFrom: TIME_FROM, timeTo: TIME_TO, stepMin: STEP_MIN, durations: DURATIONS, kinds: KINDS,
        blocked: BLOCKED, maxWishes: MAX_WISHES, noteMax: NOTE_MAX, mine: null }));
    }
    const sid = Number(req.portal.sub);
    const [lead, trace] = await Promise.all([leadOf(), loadTrace(sbSelect, sid, { now: now() })]);
    const show = wishOpen(trace, lead?.id);
    res.json(scrub({ show, to: LEAD_NAME, guide: GUIDE, days: DAYS, timeFrom: TIME_FROM, timeTo: TIME_TO, stepMin: STEP_MIN, durations: DURATIONS, kinds: KINDS,
      blocked: BLOCKED, maxWishes: MAX_WISHES, noteMax: NOTE_MAX, mine: show ? await mineOf(sid, lead.id) : null }));
  }));
  app.post(P, rate("lessonWishWrite", 10), requireStudent, wrap(async (req, res) => {
    if (!req.portal.sub) return fail(res, 409, "wish_not_open");
    const v = readWish(req.body);
    if (v.error) return fail(res, 400, v.error);
    const sid = Number(req.portal.sub);
    const [lead, trace] = await Promise.all([leadOf(), loadTrace(sbSelect, sid, { now: now() })]);
    if (!wishOpen(trace, lead?.id)) return fail(res, 409, "wish_not_open");
    const at = new Date(now()).toISOString();
    // 동일 학생 · 동일 memo 의 미확정(open · active=true) 행이 이미 있으면 중복 insert 없이 기존 행을 멱등 반환한다
    const existing = await mineOf(sid, lead.id);
    if (existing && String(existing.text || "").trim() === v.text) {
      log.log("[lesson-wish] 중복 요청 멱등 반환 1건");
      return res.json(scrub({ ok: true, deduplicated: true, message: RECEIVED_TEXT, mine: { text: existing.text, updatedAt: existing.updatedAt || at } }));
    }
    await sbPatch("student_time_prefs", `student_id=eq.${sid}&active=is.true`, { active: false, superseded_at: at });   // 지난 것은 기록으로 남는다
    let row;
    try { row = await sbInsert("student_time_prefs", { student_id: sid, slots: v.slots, kinds: ["lesson"], trainer_id: Number(lead.id), memo: v.text }); }
    catch (e) {   // 새 글을 못 남겼으면 방금 내린 지난 글을 되살린다(둘 다 없는 상태를 남기지 않는다)
      await sbPatch("student_time_prefs", `student_id=eq.${sid}&superseded_at=eq.${encodeURIComponent(at)}`, { active: true, superseded_at: null }).catch(() => {});
      throw e;
    }
    const saved = Array.isArray(row) ? row[0] : row;
    // 저장은 끝났다 — 구 평문 오너 DM 은 WISH_PLAIN_DM_ENABLED=1 일 때만 보낸다(기본 OFF · 1클릭 확정 버튼 DM 은 gmi-casino-bot 전담)
    const dmOn = isPlainDmEnabled(env);
    let sent = false;
    if (dmOn && deps.ownerDiscordId) {
      const who = await sbSelect("students", `select=name&id=eq.${sid}&limit=1`).then((r) => r[0]?.name, () => null);
      sent = await Promise.resolve(deps.dm(String(deps.ownerDiscordId), wishDm(who, v.text))).catch(() => false);
    }
    log.log(`[lesson-wish] 저장 1건 · 원장 평문 DM ${!dmOn ? "억제(기본 OFF)" : sent ? "보냄" : "못 보냄"}`);
    res.json(scrub({ ok: true, message: RECEIVED_TEXT, mine: { text: v.text, updatedAt: saved?.created_at || at } }));
  }));
}

module.exports = { DAYS, DURATIONS, KINDS, GUIDE, MAX_WISHES, NOTE_MAX, readWish, wishOpen, wishDm, isPlainDmEnabled, mountLessonWish };
