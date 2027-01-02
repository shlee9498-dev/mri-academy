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

const SWAPPED = "고친 기록으로 바뀜";                      // 새 줄로 바뀐 옛 줄의 취소 표시에 적는 글 — 이 줄은 되살리지 못한다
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

// 그날 기록 때문에 개인 「완료」가 회차를 0회로 닫는 날인가 — §42 함수는 그날 줄이 있으면 무슨 수업인지 안 보고 예약만 닫는다.
//   반환 "group"(살아 있는 줄이 그룹 레슨 것뿐) | "unmarked"(표시가 빠진 그룹 레슨 기록이 남아 있음) | "voided"(취소한 줄뿐) | null(그 밖).
//   사람이 누르는 「완료」는 recordOverVoided 가 대신 적고, 아무도 안 보는 자동 닫기(auto-complete · jarvis-lessons)는 닫지 않고 멈춘다.
async function zeroDay(sbSelect, { studentId, trainerId, day }) {
  const rows = await sbSelect("lesson_sessions", `select=id,games,created_by&student_id=eq.${Number(studentId)}&trainer_id=eq.${Number(trainerId)}&played_at=eq.${day}`);
  const { voided } = voidState(rows);
  const live = rows.filter((r) => Number(r.games) > 0 && !String(r.created_by || "").startsWith("adjreq:") && !voidRef(r) && !voided.has(Number(r.id)));
  if (!live.length) return rows.some((r) => voided.has(Number(r.id))) ? "voided" : null;
  const marked = new Set();
  for (const a of await sbSelect("admin_audit", `select=id,target,detail&action=eq.group.session&target=in.(${live.map((r) => `"lesson_sessions:${r.id}"`).join(",")})`))
    if (a.detail?.rule) marked.add(Number(String(a.target).split(":")[1]));
  if (live.every((r) => marked.has(Number(r.id)))) return "group";
  // group.session 표시가 빠진 날 — session.app_record(그룹 직접 적기)나 짝 없는 group.matches 가 남아 있으면 그룹 기록으로 보고 자동 닫기를 멈춘다
  const [matches, apps, allSess] = await Promise.all([
    sbSelect("admin_audit", `select=id,target,detail&action=eq.group.matches&detail->>student_id=eq.${Number(studentId)}&detail->>played_at=eq.${day}`),
    sbSelect("admin_audit", `select=id,detail&action=eq.session.app_record&detail->>played_at=eq.${day}`),
    sbSelect("admin_audit", `select=id,target,detail&action=eq.group.session&detail->>student_id=eq.${Number(studentId)}&detail->>played_at=eq.${day}`),
  ]);
  for (const a of apps) {
    if (a.action && a.action !== "session.app_record") continue;
    if (a.detail?.kind === "group" && Array.isArray(a.detail.session_ids))
      for (const id of a.detail.session_ids) marked.add(Number(id));
  }
  if (live.every((r) => marked.has(Number(r.id)))) return "group";
  const matchRows = matches.filter((a) => (!a.action || a.action === "group.matches")
    && Number(a.detail?.student_id) === Number(studentId)
    && Number(a.detail?.trainer_id) === Number(trainerId)
    && a.detail?.played_at === day);
  if (matchRows.length) {
    const sessRows = allSess.filter((a) => (!a.action || a.action === "group.session")
      && a.detail?.rule
      && Number(a.detail?.student_id) === Number(studentId)
      && Number(a.detail?.trainer_id) === Number(trainerId)
      && a.detail?.played_at === day);
    const sessByBooking = new Set(sessRows.flatMap((a) => bookingsOf(a.detail)));
    const sessByCorrected = new Set(sessRows.map((a) => Number(a.detail?.corrected_from)).filter(Boolean));
    const directMatches = matchRows.filter((m) => m.detail?.direct && !m.detail?.corrected_from).length;
    const directSess = sessRows.filter((s) => s.detail?.direct && !s.detail?.corrected_from).length;
    const uncovered = directMatches > directSess || matchRows.some((m) => {
      if (m.detail?.corrected_from) return !sessByCorrected.has(Number(m.detail.corrected_from));
      const bids = bookingsOf(m.detail);
      return bids.length > 0 && !bids.some((b) => sessByBooking.has(b));
    });
    if (uncovered) return "unmarked";
  }
  return null;
}

const PAIR_REMAINING_BOOKABLE_TEXT = "4시간 그룹 레슨 중 한 칸만 예약했어요. 이어지는 칸도 함께 예약해 주세요";
const PAIR_REMAINING_CLOSED_TEXT = "4시간 그룹 레슨 중 한 칸만 예약했어요. 이어지는 칸은 지금 예약할 수 없어서 이무리 원장님께 문의해 주세요";

// 4시간(240분) 그룹 레슨은 붙은 두 칸(예: 120+120분)으로 연다. 한 칸만 예약한 분에게 남은 짝 칸을 찾아 돌려준다.
//   반환 null(4시간 짝이 없거나 두 칸 다 예약함) | { slot, totalDurationMin, seatsLeft, bookable, message }
function findPairRemaining(slot, slots, bookedSlotIds, { takenOf = () => 0, bookCutoff = null, canSee = () => true } = {}) {
  if (!slot || !GROUP_TYPES.has(slot.lesson_type)) return null;
  const dur = Number(slot.duration_min || 0), start = Date.parse(slot.slot_start);
  if (!(dur > 0) || dur >= PAIR_MAX_MIN || !Number.isFinite(start)) return null;
  const end = start + dur * 60_000;
  const partners = (slots || []).filter((other) => {
    if (!other || Number(other.id) === Number(slot.id)) return false;
    if (Number(other.trainer_id) !== Number(slot.trainer_id)) return false;
    if (!GROUP_TYPES.has(other.lesson_type) || other.status === "cancelled") return false;
    const oDur = Number(other.duration_min || 0), oStart = Date.parse(other.slot_start);
    if (!(oDur > 0) || dur + oDur !== PAIR_MAX_MIN || !Number.isFinite(oStart)) return false;
    return end === oStart || oStart + oDur * 60_000 === start;
  });
  if (!partners.length) return null;
  if (partners.some((p) => bookedSlotIds.has(Number(p.id)))) return null;
  const scored = partners.map((p) => {
    const seatsLeft = Math.max(0, Number(p.capacity || 0) - Number(takenOf(p.id) || 0));
    const bookable = p.status === "open" && seatsLeft > 0
      && (bookCutoff == null || Date.parse(p.slot_start) >= bookCutoff)
      && canSee(p) !== false;
    const isAfter = Date.parse(p.slot_start) === end;
    return { slot: p, seatsLeft, bookable, isAfter };
  }).sort((a, b) => Number(b.bookable) - Number(a.bookable) || Number(b.isAfter) - Number(a.isAfter));
  const pick = scored[0];
  return {
    slot: pick.slot,
    totalDurationMin: dur + Number(pick.slot.duration_min),
    seatsLeft: pick.seatsLeft,
    bookable: pick.bookable,
    message: pick.bookable ? PAIR_REMAINING_BOOKABLE_TEXT : PAIR_REMAINING_CLOSED_TEXT,
  };
}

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

  // 이 수강생 · 트레이너의 그룹 레슨 표시 전부 — 줄 id → 마지막 표시(최근 것부터)
  async function marksOf(studentId, trainerId) {
    const last = new Map();
    for (const a of await sbSelect("admin_audit", `select=id,target,detail&action=eq.group.session&detail->>student_id=eq.${Number(studentId)}&order=id.desc&limit=1000`)
      .then((l) => l.sort((x, y) => Number(y.id) - Number(x.id)))) {
      const k = Number(String(a.target).split(":")[1]); if (!last.has(k)) last.set(k, a.detail || {});
    }
    return new Map([...last].filter(([, m]) => m.rule && Number(m.trainer_id) === Number(trainerId)));
  }
  // 그 줄들 가운데 살아 있는 것
  async function aliveOf(ids) {
    if (!ids.length) return [];
    const [rows, marks] = await Promise.all([sbSelect("lesson_sessions", `select=id,student_id,trainer_id,played_at,games,created_by,memo,settled_period,lesson_enrollment_id&id=in.(${ids.join(",")})`),
      sbSelect("lesson_sessions", `select=id,games,created_by&created_by=in.(${ids.flatMap((id) => [`"void:${id}"`, `"void:${id}:rev"`]).join(",")})`)]);
    const { voided } = voidState(marks);
    return rows.filter((r) => Number(r.games) > 0 && !voided.has(Number(r.id)));
  }

  // 그날 줄 가운데 개인 레슨의 것 — 「수업 기록하기」에 개인으로 적었거나, 그날 끝난 개인 예약 「완료」의 줄
  //   고쳐서 새로 적은 줄은 옛 줄의 표시를 이어받는다(길이만 · 날짜만 고친 것 모두) — 처음 줄까지 거슬러 올라간다.
  //   다른 날에서 날짜만 고쳐 넘어왔는데 끝내 종류를 모르는 줄(unknownMoved)은 이 날 그룹 수업 것이라 단정할 수 없어 unclear 로 멈춘다.
  async function personalRows(rows, near, day) {
    const plain = rows.filter((r) => !r.meta?.rule);
    if (!plain.length) return { personal: new Set(), unknownMoved: new Set() };
    const said = new Map(), first = new Map(plain.map((r) => [Number(r.id), { row: Number(r.id), day, moved: false }]));   // first = 처음 줄 → 지금 줄
    let front = [...first.keys()];
    for (let i = 0; i < 20 && front.length; i++) {
      const up = [];
      for (const a of await sbSelect("admin_audit", `select=id,target,detail&action=eq.session.correct&detail->>new_session_id=in.(${front.join(",")})&order=id.asc`)) {
        const d = a.detail || {}, at = first.get(Number(d.new_session_id)), old = Number(String(a.target).split(":")[1]);
        if (!at || !old || first.has(old)) continue;
        const kind = d.kind || (d.duration_min != null ? "personal" : null);          // 길이로 고친 것은 개인 레슨뿐이다
        if (kind && !said.has(at.row)) said.set(at.row, kind);
        const origDay = d.played_at || at.day;
        first.delete(Number(d.new_session_id)); first.set(old, { row: at.row, day: origDay, moved: at.moved || origDay !== day }); up.push(old);
      }
      front = up;
    }
    const direct = new Set();
    for (const a of await sbSelect("admin_audit", `select=id,detail&action=eq.session.app_record&detail->>played_at=in.(${[...new Set([day, ...[...first.values()].map((x) => x.day)])].join(",")})&order=id.asc`))
      for (const id of Array.isArray(a.detail?.session_ids) ? a.detail.session_ids : []) {
        const at = first.get(Number(id));
        if (at) { direct.add(at.row); if (!said.has(at.row) || at.row === Number(id)) said.set(at.row, a.detail.kind); }
      }
    // 예약 「완료」로 생긴 줄을 고친 것은 그 예약을 이미 쓴 것이다 — 아래에서 다른 줄을 그 예약의 것으로 세지 않는다
    const used = [...first.values()].filter((x) => x.day === day && said.has(x.row) && !direct.has(x.row)).length;
    const out = new Set(plain.filter((r) => said.get(Number(r.id)) === "personal").map((r) => Number(r.id)));
    const rest = plain.filter((r) => !said.has(Number(r.id)) && APP_ROW.has(r.created_by));
    const closed = near.filter((n) => n.status === "done" && n.s.lesson_type === "personal" && kstDate(n.s.slot_start) === day).length - used;
    if (rest.length && rest.length <= closed) for (const r of rest) out.add(Number(r.id));
    const unknownMoved = new Set([...first.values()].filter((x) => x.moved && !said.has(x.row) && !out.has(x.row)).map((x) => x.row));
    return { personal: out, unknownMoved };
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
    //   칸 하나는 짝을 하나만 갖는다 — 취소된 줄의 짝도 짝이다(되살리면 다시 한 수업이 된다). 날짜를 고쳐 멀어진 줄도 찾는다
    let prior = null, cancelled = [];
    if (touching.length && own) {
      const marks = await marksOf(studentId, trainerId), taken = new Set([...marks.values()].flatMap((m) => (pairedWith(m).length ? [...pairedWith(m), ...bookingsOf(m)] : [])));
      const newest = new Set();                                              // 칸마다 마지막 줄만 — 고쳐서 바뀐 옛 줄은 보지 않는다
      const free = [...marks].filter(([, m]) => { const k = bookingsOf(m).join(); return !newest.has(k) && newest.add(k); }).filter(([, m]) => !m.paired && !bookingsOf(m).some((b) => taken.has(b)) && bookingsOf(m).some((b) => touching.includes(b))
        && Number(m.minutes || 0) + own <= PAIR_MAX_MIN);
      const [row] = (await aliveOf(free.map(([k]) => k))).sort((x, y) => Number(x.id) - Number(y.id));
      if (row) prior = { ...row, meta: marks.get(Number(row.id)) };
      else if (free.length) cancelled = bookingsOf(free[0][1]);           // 붙은 칸의 기록이 취소돼 있다 — 나중에 되살리면 합쳐 세도록 짝만 적어 둔다
    }
    if (prior) {
      const total = Number(prior.meta.matches || 0) + Number(matches || 0);
      const alone = deduct({ rule: prior.meta.rule, minutes: own, matches });      // 이 칸만 남아도 셀 수 있어야 한다
      const both = await vouchers.plan({ studentId, trainerId, minutes: Number(prior.meta.minutes) + own, matches: total || null, day: prior.played_at, at: prior.meta.at,
        rule: prior.meta.rule, already: Number(prior.games) });
      //   둘째 칸 판수를 비웠으면(옛 앱) 첫 칸에 적은 것이 두 칸 전부다 — 줄을 나누지 않고 첫 줄을 두 칸 몫으로 고쳐 적는다
      return { ...base, kind: "second", merge: !alone.ok, plan: both, prior, day: Math.abs(Date.parse(prior.played_at) - Date.parse(day)) > 86400_000 ? day : prior.played_at, minutes: own, partner: null };
    }

    const today = live.filter((r) => r.played_at === day);
    const known = today.filter((r) => bookingsOf(r.meta).length);
    let kind = "new";
    if (today.length) {
      const { personal, unknownMoved } = known.length === today.length ? { personal: new Set(), unknownMoved: new Set() } : await personalRows(today, near, day);
      if (known.length + personal.size === today.length) kind = "separate";
      else if (!known.length && !personal.size && !unknownMoved.size && !near.some((n) => n.status === "done" && kstDate(n.s.slot_start) === day)) kind = "legacy";
      else kind = "unclear";
    }
    if (kind === "legacy" || kind === "unclear") return { ...base, kind, plan: null };
    if (pair && !partner) throw stop(409, "pair_not_found");
    const partners = pair ? [partner] : [];
    const minutes = own == null ? null : own + partners.reduce((n, p) => n + Number(p.s.duration_min || 0), 0);
    const at = kstDate(lead.s.slot_start) === day ? lead.s.slot_start : null;
    const plan = await vouchers.plan({ studentId, trainerId, minutes, matches, day, at });
    return { ...base, kind, plan, partners, at, cancelled: partners.length ? [] : cancelled, lead: partners.length ? Number(lead.id) : id, minutes, voided: voidedOn(day) };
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
    const kind = info.twice ? "twice" : info.unmarked ? "unmarked" : info.lost ? "lost" : "unclear";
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
        const zero = d.request_points === 0, part = zero ? null : d.request_points;            // 붙은 둘째 칸이라 이 요청에서 빠진 것이 줄의 회차와 다르다
        return { resolved: true, status: "done", outcome: "recorded", repeated: true, ...numbers(zero ? 0 : part ?? d.games, zero ? 0 : d.from_old, zero ? 0 : d.from_new, d), playedAt: d.played_at || null,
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
      const d = await decide(now, { matches, pair, playedAt }).catch(async (e) => {
        // 짝 칸이 안 열려 있는데 그 칸까지 한 번에 닫던 자취가 있다 — 앞 요청이 짝만 닫고 답이 끊긴 것이다
        if (e.code === "pair_not_found" && await lost(studentId, id).catch((x) => { console.error("group_lost_check", id, x?.status || x?.message); return false; }))
          await tell({ bookingId: id, trainerId, studentId, day: playedAt || kstDate(now.s.slot_start), lost: true });
        throw e;
      });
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
      const extra = { booking_ids: all, student_id: studentId, trainer_id: trainerId, played_at: d.day, typed: matches, at: d.kind === "second" ? d.prior.meta.at ?? null : d.at,
        ...(d.cancelled?.length ? { pair_with: d.cancelled } : {}),
        ...(requestKey ? { request_key: requestKey } : {}), ...(d.partners.length || d.kind === "second" ? { paired: true } : {}) };
      await vouchers.saveMatches(p, { target: `slot_bookings:${id}`, staff, ...extra });    // 못 남기면 여기서 던진다 — P 는 안 빠졌다
      let sessionId = null;
      if (d.kind === "second" && (d.merge || p.games === 0)) {
        // 첫 칸에서 이미 다 빠졌으면(30분 칸) 예약만 닫고, 같은 합을 두 칸에 나눠 다시 적는다(0P 줄은 없다). merge 면 첫 줄 하나가 두 칸을 맡는다
        const whole = { ...d.prior.meta, minutes: Number(d.prior.meta.minutes) + d.minutes, booking_ids: [...bookingsOf(d.prior.meta), id], paired: true };
        const part = { meta: { rule: p.rule, minutes: d.minutes, matches, booking_ids: [id], pair_with: bookingsOf(d.prior.meta), student_id: studentId, trainer_id: trainerId }, day: d.day, self: true };
        const ch = await settle({ studentId, trainerId, rule: p.rule, parts: d.merge ? [partOf(d.prior, { meta: whole, self: true, edited: true })] : [partOf(d.prior), part] });
        if (!ch.ok) throw stop(400, ch.code);
        const out = await close(null);
        if (out?.error) throw stop(null, out.error);
        const w = await commit(ch, { staff, studentId, trainerId, self: d.merge ? { typed: matches, request_points: p.games, ...(requestKey ? { request_key: requestKey } : {}) } : { ...extra, request_points: 0 } });
        if (w.error) await reopen(id, w.uncertain, { trainerId, studentId, day: d.day });
        sessionId = w.self.id;
        d.seen.push(Number(sessionId), ...w.others.map((o) => Number(o.to.id)));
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
        const linked = await vouchers.linkSession(mine, sessionId, { staff, ...extra, ...(d.kind === "second" ? { pair_with: bookingsOf(d.prior.meta) } : {}) });
        if (!linked) await tell({ bookingId: id, trainerId, studentId, day: d.day, unmarked: true });       // 표시가 없으면 다음에 고칠 때 판수를 회차로 센다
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
    return reopen(bookingId, w.uncertain, { trainerId, studentId, day });
  }
  // 예약은 닫혔는데 P 가 안 들어갔다 — 안 들어간 것이 확실할 때만 다시 열어 둔다. 모르면 열지 않고 원장에게 알린다(다시 눌러 두 번 빠지지 않게)
  async function reopen(bookingId, uncertain, { trainerId, studentId, day }) {
    if (uncertain) await tell({ bookingId, trainerId, studentId, day, lost: true });
    else {
      console.error("group_row_write", bookingId, "기록 실패 — 예약을 다시 연다");
      await sbPatch("slot_bookings", `id=eq.${Number(bookingId)}&status=eq.done`, { status: "booked" }).catch((e) => console.error("group_reopen", bookingId, e?.status || e?.message));
    }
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
  async function lengthFrom(studentId, trainerId, day) {
    const rows = (await sbSelect("slot_bookings", `select=id,status,trainer_slots!inner(id,trainer_id,slot_start,duration_min,lesson_type)&student_id=eq.${Number(studentId)}`
      + `&span_head_id=is.null&status=in.(booked,pending_review)&trainer_slots.trainer_id=eq.${Number(trainerId)}`
      + `&trainer_slots.slot_start=gte.${encodeURIComponent(`${day}T00:00:00+09:00`)}&trainer_slots.slot_start=lt.${encodeURIComponent(`${addDays(day, 1)}T00:00:00+09:00`)}`))
      .map((r) => r.trainer_slots).filter((s) => s && GROUP_TYPES.has(s.lesson_type)).sort((a, b) => startOf(a) - startOf(b));
    if (!rows.length || rows.some((s, i) => i && endOf(rows[i - 1]) !== startOf(s))) return null;     // 떨어진 두 칸이면 어느 것인지 모른다
    const sum = rows.reduce((n, s) => n + Number(s.duration_min || 0), 0);
    return sum > 0 && sum <= PAIR_MAX_MIN ? { minutes: sum, at: rows[0].slot_start } : null;
  }
  async function plansFor({ trainerId, studentIds, day, minutes, matches }) {
    const out = [], ask = minutes == null && R.isNewRule(vouchers.today()), now = day === vouchers.today() ? vouchers.nowIso() : null;   // 오늘 것이면 지금까지 시작한 수업만 먼저 쓴 것이다
    for (const sid of studentIds) {
      const slot = ask ? await lengthFrom(sid, trainerId, day) : null, min = ask ? slot?.minutes ?? null : minutes;
      const plan = await vouchers.plan({ studentId: sid, trainerId, minutes: min, matches, day, at: slot?.at || now });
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
      const w = await recorder.writeLessonRows({ trainerId, entries: plans.map((x) => ({ sid: x.sid, games: x.plan.games })), playedAt: day, memo, createdBy: "portal", groupOnly: true });
      if (w.error) {
        if (w.uncertain) for (const x of plans) await tell({ trainerId: Number(trainerId), studentId: x.sid, day, lost: true });
        throw stop(503, "portal_unavailable");
      }
      const bySid = new Map(w.inserted.map((r) => [Number(r.student_id), r]));
      const rows = [];
      for (const x of plans) {
        const r = bySid.get(Number(x.sid));
        if (!r) continue;
        if (!(await vouchers.linkSession(x.plan, r.id, { staff, ...extra(x.sid) }))) await tell({ trainerId: Number(trainerId), studentId: x.sid, day, unmarked: true });
        rows.push({ sid: x.sid, sessionId: r.id, day: r.played_at, plan: x.plan });
        try {                                           // 완료와 같다 — 적는 사이 다른 서버가 같은 날 줄을 넣었으면 원장이 본다
          if ((await idsOn(x.sid)).some((id) => id !== Number(r.id) && !before.get(x.sid).includes(id))) await tell({ trainerId: Number(trainerId), studentId: x.sid, day, twice: true });
        } catch (e) { console.error("group_after_check", e?.status || e?.message); }
      }
      return { rows, closed: w.closed || 0, unattachedSids: w.unattachedSids };
    });
  }

  // ════ 한 수업의 셈 — 완료(둘째 칸) · 고치기 · 취소 · 되살리기가 모두 여기를 지난다 ════
  //   칸마다 줄 하나 · 줄마다 그 칸의 판수와 길이(group.session). 무엇을 누르든 끝나면
  //     살아 있는 칸들의 빠진 P 합 = 살아 있는 칸들의 판수와 길이를 합쳐 다시 센 값
  //   이 되게 줄을 바꾼다. 줄은 고쳐 쓰지 않고 취소 표시 + 새 줄로 바꾸며, 한 번에 넣는다(writeSwap).
  const partOf = (row, extra = {}) => ({ row, meta: row.meta, day: row.played_at, games: Number(row.games), ...extra });

  // 붙은 두 칸으로 나눠 적힌 수업의 다른 쪽 줄 — 살아 있는 것만. 날짜를 고쳐 멀어졌어도 찾는다
  async function mateOf(row, meta) {
    const mine = bookingsOf(meta), want = pairedWith(meta);
    if (!mine.length) return null;
    const marks = await marksOf(row.student_id, row.trainer_id);
    marks.delete(Number(row.id));
    const [mate] = await aliveOf([...marks].filter(([, m]) => !bookingsOf(m).some((b) => mine.includes(b))
      && (bookingsOf(m).some((b) => want.includes(b)) || pairedWith(m).some((b) => mine.includes(b)))).map(([k]) => k));
    return mate ? { ...mate, meta: marks.get(Number(mate.id)) } : null;
  }

  // 칸마다 빠질 P 를 정하고 어떤 줄을 바꿀지 만든다. 쓰지 않는다.
  //   parts = [{ row?, meta, day, games?(지금 빠져 있는 P · 없으면 새로 넣을 칸), self?(지금 누른 칸), old?(되살릴 옛 줄) }] — 끝난 뒤 살아 있을 칸 전부(한 칸 또는 두 칸)
  //   drop = 이번에 취소할 줄. 지금 누른 칸만 바꿔서 합이 맞으면 다른 칸은 건드리지 않는다. 안 맞으면 앞 칸부터 다시 나눈다.
  async function settle({ studentId, trainerId, parts, rule, drop = null }) {
    const sum = (k) => parts.reduce((n, p) => n + Number(p.meta[k] || 0), 0);
    const minutes = parts.some((p) => p.meta.minutes == null) ? null : sum("minutes"), matches = sum("matches") || null;
    const d = parts.length ? deduct({ rule, minutes, matches }) : { ok: true, games: 0, cap: null };
    if (!d.ok) return d;
    // 날짜만 고치는 것은 새로 세지 않는다 — 회차 숫자가 바뀌어도 이미 빠진 만큼 그대로다
    const asWas = parts.some((p) => p.dateOnly) && parts.every((p) => p.games != null);
    const want = parts.map((p) => p.games ?? null), P = asWas ? want.reduce((n, g) => n + g, 0) : d.games;
    if (parts.length && want.reduce((n, g) => n + (g ?? NaN), 0) !== P) {
      const i = Math.max(0, parts.findIndex((p) => p.self)), rest = want.reduce((n, g, k) => n + (k === i ? 0 : Number(g || 0)), 0);
      if (P - rest >= 1) want[i] = P - rest;
      else {                                              // 다른 칸이 이미 더 빠져 있다 — 앞 칸부터 다시 나눈다
        const first = parts.findIndex((p) => !pairedWith(p.meta).length), a = first < 0 ? 0 : first, alone = deduct({ rule, minutes: parts[a].meta.minutes, matches: parts[a].meta.matches });
        if (P < parts.length) return { ok: false, code: "games_required" };
        want[a] = Math.max(1, Math.min(alone.ok ? alone.games : P, P - 1)); want[1 - a] = P - want[a];
      }
    }
    // 전에 산 P 에서 빠진 몫 — 바꾸는 줄들이 이미 쓴 것과 아직 남은 것까지
    const moved = parts.map((p, i) => ({ ...p, want: want[i], change: !p.row || p.edited || want[i] !== p.games || p.meta.rule !== rule }));
    const day = parts[0]?.day;
    let pool = moved.some((p) => p.change || p.old) ? moved.filter((p) => p.row && !p.old && p.change).reduce((n, p) => n + Number(p.meta.from_old || 0), Number(drop?.meta?.from_old || 0))
      + await vouchers.oldLeft({ studentId, trainerId, day, at: parts.map((p) => p.meta.at).filter(Boolean).sort()[0] || null, counted: [drop, ...parts.map((p) => p.row)].filter(Boolean).map((r) => Number(r.id)) }) : 0;
    const rows = [], next = [];
    const mark = (r, sign, memo = null) => ({ created_by: `void:${r.id}${sign > 0 ? ":rev" : ""}`, played_at: r.played_at, games: sign * Number(r.games), memo, lesson_enrollment_id: r.lesson_enrollment_id ?? null });
    if (drop) rows.push(mark(drop, -1));
    for (const p of moved) {
      if (p.old) rows.push(mark(p.row, 1));                // 되살리기 — 값이 달라졌으면 아래에서 새 줄로 바꾼다
      if (!p.change) continue;
      if (p.row) rows.push(mark(p.row, -1, SWAPPED));
      const fromOld = p.dateOnly ? Math.min(p.want, Number(p.meta.from_old || 0)) : Math.min(p.want, pool); pool -= fromOld;
      next.push({ part: p, at: rows.length, plan: { rule, minutes: p.meta.minutes ?? null, matches: p.meta.matches ?? null, cap: d.cap ?? null, games: p.want, unknownLength: d.unknownLength, fromOld, fromNew: p.want - fromOld } });
      rows.push({ created_by: "portal", played_at: p.day, games: p.want, memo: p.row?.memo ?? null, lesson_enrollment_id: p.row?.lesson_enrollment_id ?? null });
    }
    return { ok: true, total: P, rows, next, parts: moved, locks: moved.filter((p) => p.change && p.row && !p.self).map((p) => ({ day: p.row.played_at, period: p.row.settled_period || null })) };
  }

  // settle 이 정한 것을 쓴다 — 판수를 먼저 남기고(못 남기면 던진다) · 줄을 한 번에 넣고 · 새 줄에 표시를 붙인다.
  //   반환 { self: 누른 칸의 줄, others: [{ from, to, plan }] } | { error, uncertain }
  async function commit(ch, { staff, studentId, trainerId, self = {} }) {
    const keep = (p) => { const { rule: _r, matches: _m, games: _g, minutes: _l, cap: _c, from_old: _o, from_new: _n, rules_from: _f, unknown_length: _u, request_key: _k, request_points: _q, ...rest } = p.meta;
      return { ...rest, played_at: p.day, ...(p.row ? { corrected_from: Number(p.row.id) } : {}), ...(p.self ? self : {}) }; };
    for (const n of ch.next) if (n.part.row) await vouchers.saveMatches(n.plan, { target: `lesson_sessions:${Number(n.part.row.id)}`, staff, ...keep(n.part) });
    for (const n of ch.next) if (ch.rows[n.at].lesson_enrollment_id == null) ch.rows[n.at].lesson_enrollment_id = await recorder.resolveEnrollmentId(studentId, trainerId);
    const w = ch.rows.length ? await recorder.writeSwap({ studentId, trainerId, rows: ch.rows }) : { rows: [] };
    if (w.error) return w;
    let me = ch.parts.find((p) => p.self)?.row || null; const others = [];
    for (const n of ch.next) {
      const row = { ...w.rows[n.at], played_at: n.part.day, games: n.plan.games };
      const linked = await vouchers.linkSession(n.plan, row.id, { staff, ...keep(n.part) });
      if (!linked) await tell({ studentId, trainerId, day: n.part.day, unmarked: true });       // 표시가 없으면 다음에 고칠 때 못 센다
      if (n.part.self) me = { ...row, plan: n.plan }; else others.push({ from: n.part.row, to: row, plan: n.plan, meta: n.part.meta });
    }
    return { self: me, others, marks: w.rows };
  }

  // 기록 화면의 세 단추 — op: correct(고치기) · cancel(취소) · restore(되살리기). 그룹 레슨 표시가 있는 줄에만 부른다.
  //   옛 앱은 판수 칸에 빠진 P 를 채워 둔다 — 그 값이 그대로 오면 판수는 안 고친 것으로 본다.
  //   반환 settle 과 같다 · 바뀌는 것이 없으면 { ok:false, code:"invalid_body" }
  async function change(op, row, meta, { games = null, durationMin = null, playedAt = null } = {}) {
    const mate = await mateOf(row, meta), studentId = Number(row.student_id), trainerId = Number(row.trainer_id);
    const other = mate ? [partOf(mate)] : [];
    if (op === "cancel") return settle({ studentId, trainerId, parts: other, rule: mate?.meta.rule, drop: { ...row, meta } });
    const now = { ...row, meta };
    if (op === "restore") return settle({ studentId, trainerId, parts: [partOf(now, { self: true, old: true }), ...other], rule: mate?.meta.rule || meta.rule });
    const matches = games == null || (games === Number(row.games) && games !== meta.matches && durationMin == null) ? meta.matches ?? null : games;
    const minutes = durationMin ?? meta.minutes ?? null, day = playedAt || row.played_at;
    const alone = deduct({ rule: meta.rule, minutes, matches });
    if (!alone.ok) return alone;
    if (mate && Number(minutes || 0) + Number(mate.meta.minutes || 0) > PAIR_MAX_MIN) return { ok: false, code: "invalid_body" };   // 두 칸을 합쳐 4시간까지
    const same = minutes === (meta.minutes ?? null) && matches === (meta.matches ?? null);
    if (same && day === row.played_at) return { ok: false, code: "invalid_body" };
    return settle({ studentId, trainerId, rule: meta.rule, parts: [partOf(now, { meta: { ...meta, minutes, matches }, day, self: true, edited: true, dateOnly: same,
      ...(same || other.length ? {} : { games: alone.games }) }), ...other] });
  }

  // 새 줄로 바뀐 옛 줄들 — 되살리면 같은 수업이 두 번 빠진다. marks = 그 줄들의 취소 표시(memo 포함)
  async function replacedOf(ids, marks) {
    const last = new Map(), out = new Set();
    for (const m of [...marks].sort((a, b) => Number(a.id) - Number(b.id))) { const v = voidRef(m); if (v && !v.restore) last.set(v.id, m.memo); }
    const rest = [];
    for (const id of ids.map(Number)) if (last.get(id) === SWAPPED) out.add(id); else rest.push(id);
    if (rest.length) for (const a of await sbSelect("admin_audit", `select=target&action=eq.session.correct&target=in.(${rest.map((id) => `"lesson_sessions:${id}"`).join(",")})`))
      out.add(Number(String(a.target).split(":")[1]));                                                                   // 표시를 적기 전에 고친 것
    return out;
  }

  return { head, decide, liveRows, complete, preview, previewDirect, direct, change, commit, replacedOf, tell, lock, lockKey, numbers };
}

module.exports = { groupLessons, zeroDay, findPairRemaining, SWAPPED, GROUP_TYPES, REQUEST_KEY, PAIR_MAX_MIN };
