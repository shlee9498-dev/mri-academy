"use strict";
// ═══════════════ 강의 메인 체제 — AI(유비서) 가 원장 칸을 캘린더와 맞춰 여닫는 원장 API + 시간 오픈 요청 큐 + 유비서 조회 3종 ═══════════════
//   (2026-12-02 · 오너 지시 「AI 가 mriacademy.gg 예약 슬롯을 구글 캘린더와 대조해 직접 열고 닫는다 · 이무리한테 묻지 말고 유비서에게」)
//
//   원장(오너 토큰 = 기존 사이트 JWT · reqOwner 와 같은 판정 · 새 env 없음):
//     GET  /api/owner/slots/rules               — 화이트리스트(열 수 있는 시간대) · 버퍼 · 마감(읽기)
//     PUT  /api/owner/slots/rules               — 화이트리스트 · 버퍼 저장(ops_state 'slot_sync:rules')
//     GET  /api/owner/slots?from&to&trainerId   — 기간의 칸 목록(예약 여부 포함 · 동기화 전 눈으로 보기)
//     POST /api/owner/slots/open                — 칸 하나 열기 { startAt, durationMin | endAt, lessonType?, capacity?, trainerId? }
//     POST /api/owner/slots/close               — 칸 하나 닫기 { slotId } 또는 { startAt, trainerId? } — **예약 있는 칸은 409 slot_booked · 절대 안 닫는다**
//     POST /api/owner/slots/sync                — 캘린더 busy 배열 + 화이트리스트로 **멱등 동기화**(겹치는 빈 칸 닫기 · 빈 시간 열기 · dryRun)
//     POST /api/owner/slots/bulk-open           — sync 의 「열기만」(busy 없음 · 닫기 없음)
//   요청 큐(수강생 「이 시간 열어 주세요」 — 유비서가 대신 올린다):
//     POST /api/owner/slot-requests             — 등록 → 판정 { auto_open_eligible | needs_owner_approval }
//     GET  /api/owner/slot-requests?status=     — 목록
//     POST /api/owner/slot-requests/:id/approve — 승인 = 그 시각 칸을 연다(예약은 수강생이 앱에서 잡는다 · 판수 안 건드림)
//     POST /api/owner/slot-requests/:id/reject  — 거절 + 사유
//   명단:
//     GET  /api/owner/students/active           — 잔여 판수 > 0 수강생(이름 · 디코 id · 담당 · 최근 수업일 · 예정 예약)
//   유비서 조회(같은 오너 토큰 · 봇이 서버에서 부른다):
//     GET  /api/yubi-academy/student-status?discord_id=   — 본인 입금 · 판수 · 담당 · 예정 예약(매칭 없으면 404 · 타인 정보 없음)
//     GET  /api/yubi-academy/available-slots?trainer=muri&days=7 — 예약 가능 시각만(캘린더 제목 없음 · 서버는 제목을 받지도 않는다)
//     GET  /api/yubi-academy/owner-briefing     — 오늘 · 내일 확정 수업 · 상담 / 최근 7일 입금 / 잔여 ≤ 3판 / 미처리 요청 수
//
//   지키는 것(기존 정책 그대로 · 이 모듈은 규칙을 새로 만들지 않는다):
//     · 칸은 **§47 open_trainer_slots · §23 cancel_slot 함수로만** 만들고 닫는다 — 겹침 · 격자 · 길이 판정은 DB 가 한다.
//     · 예약(booked · pending_review)이 걸린 칸은 닫지도 덮어쓰지도 않는다(cancel_slot 은 예약을 되돌리므로 **부르기 전에** 여기서 막는다).
//     · 예약 마감 3시간(BOOK_LEAD_MIN 180 · booking-api 와 같은 값) — 마감 안쪽 칸은 열지 않는다(열어도 못 잡는다).
//     · 캘린더 일정 앞뒤 버퍼 30분(기본 · rules.bufferMin) — 일정과 닿은 칸은 열지 않고, 겹치는 빈 칸은 닫는다.
//     · 판수는 건드리지 않는다 — lesson_sessions · lesson_enrollments · students 를 쓰지 않는다(/수업등록 · 「완료」만 판수를 움직인다).
//     · 캘린더는 **읽지 않는다** — 유비서가 MCP 로 읽은 busy 시각 배열만 넘긴다(제목 · 참석자는 서버에 오지 않는다).
//   DDL: §113 slot_open_requests(더하기만). 미실행이면 요청 큐 라우트만 503 schema_missing — 칸 열기 · 닫기 · 동기화 · 명단 · 유비서 조회는 그대로 돈다.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const { isConsultPaymentConfirmed, filterConfirmedConsultBookings } = require("./level-test-intake.cjs");
const KST_MS = 9 * 3600_000;
const SLOT_MIN = 30;                       // 칸 격자 — §23 trainer_slots 와 같다
const BOOK_LEAD_MIN = 180;                 // 예약 마감 = 수업 3시간 전(오너 확정 2026-09-27 · booking-api.cjs BOOK_LEAD_MIN 과 같은 값)
const DEFAULT_BUFFER_MIN = 30;             // 캘린더 일정 앞뒤 버퍼(수업 간 30분)
const MAX_BUFFER_MIN = 180;
const MAX_RANGE_DAYS = 60;                 // 동기화 · 목록 기간 상한(booking-api MAX_DAYS 와 같다)
const MAX_CELLS_PER_OPEN = 48;             // open_trainer_slots 1회 상한(24시간)
const MAX_WINDOWS = 100;
const MAX_BUSY = 1000;
const MAX_NOTE = 200;
const REQUEST_SPAN_MIN = 30, REQUEST_SPAN_MAX = 180;
const LIVE_BOOKING = ["booked", "pending_review"];          // 칸을 지키는 예약 상태(닫기 금지)
const HELD_STATUSES = ["booked", "pending_review", "no_show"]; // 잔여 식의 선차감 상태 — §23 portal_remaining_games 와 글자 그대로 같다
const ENROLL_STATUSES = ["active", "done", "paused"];
const RULES_KEY = "slot_sync:rules";
const OPEN_TYPES = ["personal", "spectate", "participate", "consult"];   // §47 open_trainer_slots 가 받는 종류(직강은 §59 — 여기서 열지 않는다)
const CLOSE_TYPES_DEFAULT = ["personal"];  // 동기화가 자동으로 닫는 종류 — 그룹 · 상담 칸은 원장이 일부러 연 칸이라 보고만 한다
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
const TYPE_LABEL = { personal: "개인 1:1", spectate: "그룹 관전형", participate: "그룹 참여형", consult: "상담", course: "직강" };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-4]):([0-5]\d)$/;
const PAGE_ROWS = 1000;
const LOW_GAMES = 3;                       // 브리핑 「재결제 안내 대상」 — 잔여 ≤ 3판
const { isTestStudent } = require("./test-accounts.cjs");
const gv = require("./games-view.cjs");

// ═══════════════ 시각 · 날짜 (전부 KST) ═══════════════
const kstDate = (ms) => new Date(ms + KST_MS).toISOString().slice(0, 10);
const isRealDate = (s) => typeof s === "string" && DATE_RE.test(s)
  && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const dayStartMs = (ymd) => Date.parse(`${ymd}T00:00:00+09:00`);
const weekdayOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const hhmmToMin = (s) => { const m = TIME_RE.exec(String(s || "")); if (!m) return null; const v = Number(m[1]) * 60 + Number(m[2]); return v > 1440 ? null : v; };
const onGrid = (ms) => ms % (SLOT_MIN * 60_000) === 0;
// 「12월 5일(금) 20시」 · 「20시 30분」 — DM · 브리핑 표기(ui-copy · 콜론 없이)
function kstLabel(ms) {
  const d = new Date(ms + KST_MS);
  const h = d.getUTCHours(), mi = d.getUTCMinutes();
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${DAY_KO[d.getUTCDay()]}) ${h}시${mi ? ` ${mi}분` : ""}`;
}
const iso = (ms) => new Date(ms).toISOString();

// ═══════════════ 구간 산술 ═══════════════
const overlaps = (aS, aE, bS, bE) => aS < bE && bS < aE;
function mergeIntervals(list) {
  const s = [...list].filter((x) => x.e > x.s).sort((a, b) => a.s - b.s);
  const out = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.s <= last.e) last.e = Math.max(last.e, x.e); else out.push({ s: x.s, e: x.e });
  }
  return out;
}
const padIntervals = (list, bufferMin) => mergeIntervals(list.map((x) => ({ s: x.s - bufferMin * 60_000, e: x.e + bufferMin * 60_000 })));
const hits = (list, s, e) => list.some((x) => overlaps(s, e, x.s, x.e));

// 화이트리스트 창 — 매주 { weekday: 0~6 | "mon"…, start: "HH:MM", end: "HH:MM" } 또는 하루짜리 { date: "YYYY-MM-DD", start, end }.
//   30분 격자 · end > start · end 는 24:00 까지. 틀리면 { error }.
function parseWhitelist(raw) {
  if (raw === undefined || raw === null) return { windows: [] };
  if (!Array.isArray(raw) || raw.length > MAX_WINDOWS) return { error: "invalid_whitelist" };
  const windows = [];
  for (const w of raw) {
    if (!w || typeof w !== "object" || Array.isArray(w)) return { error: "invalid_whitelist" };
    const start = hhmmToMin(w.start), end = hhmmToMin(w.end);
    if (start === null || end === null || end <= start || start % SLOT_MIN || end % SLOT_MIN) return { error: "invalid_whitelist" };
    const keys = Object.keys(w).filter((k) => !["start", "end", "weekday", "date", "memo"].includes(k));
    if (keys.length) return { error: "invalid_whitelist" };
    if (w.date !== undefined) {
      if (w.weekday !== undefined || !isRealDate(w.date)) return { error: "invalid_whitelist" };
      windows.push({ date: w.date, start: w.start, end: w.end });
    } else {
      const wd = typeof w.weekday === "string" ? DAY_KEYS.indexOf(w.weekday.toLowerCase()) : w.weekday;
      if (!Number.isInteger(wd) || wd < 0 || wd > 6) return { error: "invalid_whitelist" };
      windows.push({ weekday: wd, start: w.start, end: w.end });
    }
  }
  return { windows };
}
// 창 → 기간(from~to 포함)의 절대 구간(ms) — 겹치는 창은 합친다
function expandWindows(windows, fromYmd, toYmd) {
  const out = [];
  for (let d = fromYmd; d <= toYmd; d = addDays(d, 1)) {
    const base = dayStartMs(d), wd = weekdayOf(d);
    for (const w of windows) {
      if (w.date !== undefined ? w.date !== d : w.weekday !== wd) continue;
      out.push({ s: base + hhmmToMin(w.start) * 60_000, e: base + hhmmToMin(w.end) * 60_000 });
    }
  }
  return mergeIntervals(out);
}
// busy 배열 [{ start, end }](ISO · 어떤 시간대든) → [{ s, e }]. 틀리면 { error }
function parseBusy(raw) {
  if (raw === undefined || raw === null) return { busy: null };          // 안 줬다(= 캘린더를 안 봤다)
  if (!Array.isArray(raw) || raw.length > MAX_BUSY) return { error: "invalid_busy" };
  const busy = [];
  for (const b of raw) {
    if (!b || typeof b !== "object") return { error: "invalid_busy" };
    const s = Date.parse(b.start), e = Date.parse(b.end);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return { error: "invalid_busy" };
    busy.push({ s, e });
  }
  return { busy: mergeIntervals(busy) };
}
// 구간 목록 → 30분 칸 시작 시각 목록(격자 안쪽으로 맞춘다)
function cellsOf(intervals) {
  const step = SLOT_MIN * 60_000, out = [];
  for (const x of intervals) {
    const s = Math.ceil(x.s / step) * step, e = Math.floor(x.e / step) * step;
    for (let t = s; t + step <= e; t += step) out.push(t);
  }
  return out;
}
// 연속 칸 → 열기 호출 단위 { startMs, spanMin }(1회 48칸 상한)
function runsOf(cells) {
  const sorted = [...new Set(cells)].sort((a, b) => a - b), runs = [];
  for (const t of sorted) {
    const last = runs[runs.length - 1];
    if (last && t === last.startMs + last.spanMin * 60_000 && last.spanMin / SLOT_MIN < MAX_CELLS_PER_OPEN) last.spanMin += SLOT_MIN;
    else runs.push({ startMs: t, spanMin: SLOT_MIN });
  }
  return runs;
}

// ═══════════════ 동기화 계획(순수 함수 · scripts/slot-sync.test.cjs) ═══════════════
//   slots: 그 트레이너의 살아 있는 칸(open · closed) [{ id, startMs, endMs, status, lessonType, booked }]
//   busy: 이미 버퍼를 더한 구간. whitelist: 절대 구간. 결과는 **같은 입력이면 두 번째는 빈 계획**(멱등).
function planSync({ nowMs, whitelist, busy, slots, leadMin = BOOK_LEAD_MIN, closeTypes = CLOSE_TYPES_DEFAULT, doClose = true, doOpen = true }) {
  const toClose = [], keptBooked = [], keptOtherType = [];
  if (doClose) {
    for (const s of slots) {
      if (s.startMs < nowMs || !hits(busy, s.startMs, s.endMs)) continue;
      if (s.booked) { keptBooked.push(s.id); continue; }                      // 예약 칸 — 절대 안 닫는다
      if (s.status !== "open") continue;
      if (!closeTypes.includes(s.lessonType)) { keptOtherType.push(s.id); continue; }
      toClose.push(s.id);
    }
  }
  let toOpen = [], alreadyOpen = 0;
  if (doOpen) {
    const closing = new Set(toClose);
    const live = slots.filter((s) => !closing.has(s.id));
    const earliest = nowMs + leadMin * 60_000;
    const want = cellsOf(whitelist).filter((t) => t >= earliest && !hits(busy, t, t + SLOT_MIN * 60_000));
    const free = want.filter((t) => !live.some((s) => overlaps(t, t + SLOT_MIN * 60_000, s.startMs, s.endMs)));
    alreadyOpen = want.length - free.length;
    toOpen = runsOf(free);
  }
  return { toClose, toOpen, keptBooked, keptOtherType, alreadyOpen };
}

// ═══════════════ 요청 판정(순수 함수) ═══════════════
//   auto_open_eligible = 화이트리스트 안 ∧ 캘린더를 봤고 비어 있음(버퍼 포함) ∧ 마감 밖 ∧ 격자 ∧ 그 자리에 예약 칸 없음
//   needs_owner_approval = 그 밖 전부(이유를 reasons 로 돌려준다 — 유비서가 수강생에게 그대로 설명한다)
function verdictFor({ startMs, durationMin, nowMs, whitelist, busy, slots, leadMin = BOOK_LEAD_MIN }) {
  const endMs = startMs + durationMin * 60_000;
  const reasons = [];
  const inWhitelist = whitelist.some((x) => x.s <= startMs && endMs <= x.e);
  if (!inWhitelist) reasons.push("outside_whitelist");
  const calendarChecked = Array.isArray(busy);
  const calendarFree = calendarChecked ? !hits(busy, startMs, endMs) : null;
  if (!calendarChecked) reasons.push("calendar_unchecked");
  else if (!calendarFree) reasons.push("calendar_busy");
  if (!onGrid(startMs)) reasons.push("off_grid");
  if (startMs < nowMs + leadMin * 60_000) reasons.push("booking_closed");
  const over = slots.filter((s) => overlaps(startMs, endMs, s.startMs, s.endMs));
  const bookedOver = over.some((s) => s.booked);
  if (bookedOver) reasons.push("slot_booked");
  // 이미 열려 있는가 — 요청 구간의 칸 전부가 open 개인 칸이면 열 게 없다(수강생이 바로 잡으면 된다)
  const step = SLOT_MIN * 60_000;
  let covered = true;
  for (let t = startMs; t < endMs; t += step)
    if (!over.some((s) => s.status === "open" && !s.booked && s.lessonType === "personal" && s.startMs <= t && t + step <= s.endMs)) { covered = false; break; }
  const alreadyOpen = over.length > 0 && covered;
  const auto = reasons.length === 0;
  return { inWhitelist, calendarChecked, calendarFree, alreadyOpen, slotBooked: bookedOver,
           auto_open_eligible: auto, needs_owner_approval: !auto, reasons };
}

function kstHHMM(ms) {
  const d = new Date(ms + KST_MS);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function normalizeCalendarEventsForDays(rawEvents, targetDays) {
  const byDay = Object.fromEntries(targetDays.map((d) => [d, []]));
  if (!Array.isArray(rawEvents)) return byDay;
  for (const ev of rawEvents) {
    if (!ev || typeof ev !== "object") continue;
    const summary = String(ev.summary || "(제목 없음)").trim();
    if (/^\[취소\]/.test(summary)) continue;
    const allDay = Boolean(ev.allDay);
    const startMs = Date.parse(ev.startAt);
    if (!Number.isFinite(startMs)) continue;
    let endMs = ev.endAt ? Date.parse(ev.endAt) : NaN;
    if (!Number.isFinite(endMs) || endMs <= startMs) {
      endMs = allDay ? startMs + 86400_000 : startMs + 60 * 60_000;
    }
    for (const d of targetDays) {
      const dS = dayStartMs(d), dE = dayStartMs(addDays(d, 1));
      const inDay = allDay ? (startMs < dE && endMs > dS) : (kstDate(startMs) === d);
      if (!inDay) continue;
      const clampedS = Math.max(startMs, dS), clampedE = Math.min(endMs, dE);
      const durationMin = allDay ? 1440 : Math.max(0, Math.round((clampedE - clampedS) / 60_000));
      byDay[d].push({
        kind: "calendar",
        eventId: ev.id || null,
        startAt: allDay ? iso(dS) : iso(startMs),
        endAt: allDay ? iso(dE) : iso(endMs),
        label: allDay ? `${kstLabel(dS).replace(/ \d+시.*$/, "")} 종일` : kstLabel(startMs),
        date: d,
        durationMin,
        summary,
        studentName: summary,
        allDay,
        description: String(ev.description || "").slice(0, 200),
      });
    }
  }
  for (const d of targetDays) {
    byDay[d].sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || Date.parse(a.startAt) - Date.parse(b.startAt));
  }
  return byDay;
}

function isDuplicateCalendarEvent(calEv, existingItems) {
  const descMatch = /^consult #(\d+)/i.exec(String(calEv.description || "").trim());
  if (descMatch) {
    const cid = Number(descMatch[1]);
    if (existingItems.some((x) => x.kind === "consult" && Number(x.consultId) === cid)) return true;
  }
  if (calEv.allDay) return false;
  const calMs = Date.parse(calEv.startAt);
  if (!Number.isFinite(calMs)) return false;
  const summaryLower = String(calEv.summary || "").toLowerCase();
  return existingItems.some((x) => {
    const xMs = Date.parse(x.startAt);
    if (!Number.isFinite(xMs) || Math.abs(xMs - calMs) > 5 * 60_000) return false;
    const nm = String(x.studentName || "").trim().toLowerCase();
    return Boolean(nm && summaryLower.includes(nm));
  });
}

function computeSuggestedOpenWindows(ymd, events, { start = "14:00", end = "22:00", minSpanMin = SLOT_MIN } = {}) {
  const sMin = hhmmToMin(start), eMin = hhmmToMin(end);
  if (sMin === null || eMin === null || eMin <= sMin) return [];
  const d0 = dayStartMs(ymd), d1 = dayStartMs(addDays(ymd, 1));
  const winS = d0 + sMin * 60_000, winE = d0 + eMin * 60_000;
  const busy = [];
  for (const ev of events || []) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.allDay) {
      busy.push({ s: d0, e: d1 });
      continue;
    }
    const s = Date.parse(ev.startAt);
    if (!Number.isFinite(s)) continue;
    let e = ev.endAt ? Date.parse(ev.endAt) : NaN;
    if (!Number.isFinite(e) || e <= s) {
      const dm = Number(ev.durationMin);
      e = s + (Number.isFinite(dm) && dm > 0 ? dm : 60) * 60_000;
    }
    const cs = Math.max(s, winS), ce = Math.min(e, winE);
    if (ce > cs) busy.push({ s: cs, e: ce });
  }
  const merged = mergeIntervals(busy);
  const free = [];
  let cur = winS;
  for (const b of merged) {
    if (b.s > cur) free.push({ s: cur, e: b.s });
    if (b.e > cur) cur = b.e;
  }
  if (cur < winE) free.push({ s: cur, e: winE });
  return free
    .filter((f) => (f.e - f.s) >= minSpanMin * 60_000)
    .map((f) => {
      const st = kstHHMM(f.s), en = f.e === d1 ? "24:00" : kstHHMM(f.e);
      return { start: st, end: en, label: `${st}~${en}` };
    });
}

// ═══════════════ 라우트 ═══════════════
module.exports = function mountSlotSync(app, deps) {
  const { sbSelect, sbInsert, sbPatch, sbRpc, limit, getUser, reqOwner } = deps;
  const discordDM = typeof deps.discordDM === "function" ? deps.discordDM : async () => false;
  const stateGet = typeof deps.stateGet === "function" ? deps.stateGet : async () => null;
  const stateSet = typeof deps.stateSet === "function" ? deps.stateSet : async () => {};
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const getCalendar = () => (typeof deps.calendar === "function" ? deps.calendar() : deps.calendar) || null;
  const enc = encodeURIComponent;

  const fail = (res, status, code, extra) => res.status(status).json({ error: { code, ...(extra || {}) } });
  const rateLimit = (name, max, windowMs) => limit(name, max, windowMs, (res) => fail(res, 429, "rate_limited"));
  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    console.error("slot_sync_error", req.method, (req.originalUrl || "").split("?")[0], e?.status || e?.message);
    if (res.headersSent) return;
    if (/42P01|PGRST205|PGRST204|42703/.test(String(e?.body || e?.message))) return fail(res, 503, "schema_missing");
    fail(res, 503, "unavailable");
  });
  // 쓰기 body 화이트리스트 — 허용 키 밖이 하나라도 오면 400(포털과 같은 규칙)
  const bodyOnly = (allowed) => (req, res, next) => {
    const b = req.body;
    if (b === undefined || b === null) return next();
    if (typeof b !== "object" || Array.isArray(b)) return fail(res, 400, "invalid_body");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) return fail(res, 400, "invalid_body", { key: k });
    next();
  };
  const ready = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

  // ── 오너 토큰(기존 사이트 JWT · reqOwner 판정 그대로): 로그인 없음 401 · 오너 아님 403 ──
  function requireOwner(req, res, next) {
    if (!getUser(req)) return fail(res, 401, "login_required");
    const who = reqOwner(req);
    if (!who) return fail(res, 403, "owner_only");
    if (!ready()) return fail(res, 503, "unavailable");
    req.owner = who;
    next();
  }

  // 쪼개 읽기(PostgREST 기본 1000행 상한) — trainer-portal selectAll 과 같은 방식
  async function selectAll(table, query) {
    const out = [];
    for (let offset = 0; ; offset += PAGE_ROWS) {
      const rows = await sbSelect(table, `${query}&order=id.asc&limit=${PAGE_ROWS}&offset=${offset}`);
      out.push(...rows);
      if (rows.length < PAGE_ROWS) return out;
    }
  }
  const chunk = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

  // ── 규칙(ops_state) ──
  async function loadRules() {
    const v = (await stateGet(RULES_KEY)) || {};
    const wl = parseWhitelist(v.whitelist);
    const bufferMin = Number.isInteger(v.bufferMin) && v.bufferMin >= 0 && v.bufferMin <= MAX_BUFFER_MIN ? v.bufferMin : DEFAULT_BUFFER_MIN;
    return { whitelist: wl.windows || [], bufferMin, leadMin: BOOK_LEAD_MIN, updatedAt: v.updatedAt || null };
  }

  // ── 트레이너 해석: 숫자 id · "muri"/"owner" · 이름 → staff 행. 생략 = 오너 본인 명부 행 ──
  async function staffBook() {
    const rows = await sbSelect("staff", "select=id,name,role,active,discord_id");
    return rows;
  }
  async function resolveTrainer(ref, owner) {
    const book = await staffBook();
    const ownerRow = book.find((r) => String(r.discord_id) === String(owner.id)) || book.find((r) => r.role === "owner" && r.active !== false) || null;
    if (ref === undefined || ref === null || ref === "" || ref === "muri" || ref === "owner" || ref === "me") return { row: ownerRow, book };
    const n = Number(ref);
    const row = Number.isInteger(n) && n > 0 ? book.find((r) => r.id === n)
      : book.find((r) => String(r.name) === String(ref)) || null;
    return { row: row && row.active !== false ? row : null, book };
  }

  // ── 칸 읽기(트레이너 · 기간) + 예약 여부 ──
  async function liveSlots(trainerId, fromMs, toMs, { statuses = ["open", "closed"] } = {}) {
    const rows = await selectAll("trainer_slots",
      `select=id,trainer_id,slot_start,duration_min,lesson_type,capacity,status&trainer_id=eq.${trainerId}`
      + `&status=in.(${statuses.join(",")})&slot_start=gte.${enc(iso(fromMs))}&slot_start=lt.${enc(iso(toMs))}`);
    const ids = rows.map((r) => r.id);
    const bookedCount = new Map();
    for (const part of chunk(ids, 150)) {
      const bs = await sbSelect("slot_bookings", `select=slot_id,status&status=in.(${LIVE_BOOKING.join(",")})&slot_id=in.(${part.join(",")})`);
      for (const b of bs) bookedCount.set(b.slot_id, (bookedCount.get(b.slot_id) || 0) + 1);
    }
    return rows.map((r) => {
      const startMs = Date.parse(r.slot_start), dur = Number(r.duration_min) || SLOT_MIN;
      return { id: r.id, trainerId: r.trainer_id, startMs, endMs: startMs + dur * 60_000, durationMin: dur,
               lessonType: r.lesson_type, capacity: r.capacity, status: r.status, bookedCount: bookedCount.get(r.id) || 0,
               booked: (bookedCount.get(r.id) || 0) > 0 };
    });
  }
  const slotOut = (s) => ({ id: s.id, startAt: iso(s.startMs), endAt: iso(s.endMs), durationMin: s.durationMin, lessonType: s.lessonType,
                            capacity: s.capacity, status: s.status, bookedCount: s.bookedCount, booked: s.booked });

  // ── 기간 인자 from · to(KST 날짜 · 포함) — 기본 오늘 ~ +13일 · 최대 60일 ──
  function readRange(q) {
    const today = kstDate(now());
    const from = q.from === undefined ? today : q.from;
    const to = q.to === undefined ? addDays(from, 13) : q.to;
    if (!isRealDate(from) || !isRealDate(to) || to < from) return null;
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1;
    if (days > MAX_RANGE_DAYS) return null;
    return { from, to, fromMs: dayStartMs(from), toMs: dayStartMs(addDays(to, 1)) };
  }

  // ── 열기 한 번(§47) — slot_taken 이면 그 자리가 전부 열린 개인 칸인지 보고 「이미 열림」으로 답한다(멱등) ──
  async function openRun(trainerId, startMs, spanMin, lessonType = "personal", capacity = 1) {
    const out = await sbRpc("open_trainer_slots", { p_trainer_id: trainerId, p_start: iso(startMs), p_span_min: spanMin,
                                                     p_lesson_type: lessonType, p_capacity: capacity });
    if (out?.error !== "slot_taken") return out;
    const endMs = startMs + spanMin * 60_000;
    const over = await liveSlots(trainerId, startMs - 24 * 3600_000, endMs);
    const covered = (() => {
      const step = SLOT_MIN * 60_000;
      for (let t = startMs; t < endMs; t += step)
        if (!over.some((s) => s.status === "open" && !s.booked && s.lessonType === lessonType && s.startMs <= t && t + step <= s.endMs)) return false;
      return true;
    })();
    if (covered) return { created: 0, alreadyOpen: true, firstId: over.find((s) => s.startMs <= startMs && startMs < s.endMs)?.id ?? null };
    return out;
  }

  // ═══════════════ 원장: 규칙 ═══════════════
  app.get("/api/owner/slots/rules", rateLimit("ownerSlotsRead", 120, 60_000), requireOwner, wrap(async (_req, res) => {
    res.json(await loadRules());
  }));
  app.put("/api/owner/slots/rules", rateLimit("ownerSlotsWrite", 60, 60_000), bodyOnly(["whitelist", "bufferMin"]), requireOwner,
    wrap(async (req, res) => {
      const cur = await loadRules();
      const wl = req.body?.whitelist === undefined ? { windows: cur.whitelist } : parseWhitelist(req.body.whitelist);
      if (wl.error) return fail(res, 400, wl.error);
      let bufferMin = cur.bufferMin;
      if (req.body?.bufferMin !== undefined) {
        bufferMin = req.body.bufferMin;
        if (!Number.isInteger(bufferMin) || bufferMin < 0 || bufferMin > MAX_BUFFER_MIN) return fail(res, 400, "invalid_body", { key: "bufferMin" });
      }
      const saved = { whitelist: wl.windows, bufferMin, updatedAt: iso(now()), updatedBy: `owner:${req.owner.id}` };
      await stateSet(RULES_KEY, saved);
      res.json({ ...saved, leadMin: BOOK_LEAD_MIN });
    }));

  // ═══════════════ 원장: 칸 목록 · 열기 · 닫기 ═══════════════
  app.get("/api/owner/slots", rateLimit("ownerSlotsRead", 120, 60_000), requireOwner, wrap(async (req, res) => {
    const range = readRange(req.query);
    if (!range) return fail(res, 400, "invalid_range");
    const { row: tr } = await resolveTrainer(req.query.trainerId, req.owner);
    if (!tr) return fail(res, 404, "trainer_not_found");
    const slots = await liveSlots(tr.id, range.fromMs, range.toMs, { statuses: ["open", "closed", "cancelled"] });
    res.json({ trainerId: tr.id, trainerName: tr.name, from: range.from, to: range.to, slots: slots.map(slotOut) });
  }));

  app.post("/api/owner/slots/open", rateLimit("ownerSlotsWrite", 60, 60_000),
    bodyOnly(["trainerId", "startAt", "endAt", "durationMin", "lessonType", "capacity"]), requireOwner, wrap(async (req, res) => {
      const b = req.body || {};
      const t0 = Date.parse(b.startAt);
      if (!Number.isFinite(t0) || !onGrid(t0)) return fail(res, 400, "invalid_body", { key: "startAt" });
      const lessonType = b.lessonType ?? "personal";
      if (!OPEN_TYPES.includes(lessonType)) return fail(res, 400, "invalid_body", { key: "lessonType" });
      if (b.endAt !== undefined && b.durationMin !== undefined) return fail(res, 400, "invalid_body", { key: "durationMin" });
      let span;
      if (b.endAt !== undefined) {
        const t1 = Date.parse(b.endAt);
        if (!Number.isFinite(t1) || t1 <= t0) return fail(res, 400, "invalid_body", { key: "endAt" });
        span = (t1 - t0) / 60_000;
      } else span = b.durationMin ?? (lessonType === "personal" ? 60 : null);
      if (!Number.isInteger(span) || span < SLOT_MIN || span % SLOT_MIN || span > MAX_CELLS_PER_OPEN * SLOT_MIN)
        return fail(res, 400, "invalid_body", { key: "durationMin" });
      const capacity = b.capacity ?? 1;
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 8) return fail(res, 400, "invalid_body", { key: "capacity" });
      if (t0 < now()) return fail(res, 409, "slot_in_past");
      const { row: tr } = await resolveTrainer(b.trainerId, req.owner);
      if (!tr) return fail(res, 404, "trainer_not_found");
      const out = await openRun(tr.id, t0, span, lessonType, capacity);
      if (out?.error) return fail(res, out.error === "slot_taken" ? 409 : 400, out.error);
      res.json({ trainerId: tr.id, startAt: iso(t0), durationMin: span, lessonType, created: out.created, alreadyOpen: out.alreadyOpen === true, firstId: out.firstId ?? null });
    }));

  // 닫기 = §23 cancel_slot(status cancelled · 행은 남는다). 예약이 걸린 칸이면 함수를 부르지 않고 409 — 함수는 예약을 되돌리므로 여기서 막는다.
  app.post("/api/owner/slots/close", rateLimit("ownerSlotsWrite", 60, 60_000), bodyOnly(["slotId", "trainerId", "startAt"]), requireOwner,
    wrap(async (req, res) => {
      const b = req.body || {};
      let slot;
      if (b.slotId !== undefined) {
        if (!Number.isInteger(b.slotId) || b.slotId <= 0) return fail(res, 400, "invalid_body", { key: "slotId" });
        slot = (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type,capacity,status&id=eq.${b.slotId}&limit=1`))[0];
      } else {
        const t0 = Date.parse(b.startAt);
        if (!Number.isFinite(t0)) return fail(res, 400, "invalid_body", { key: "startAt" });
        const { row: tr } = await resolveTrainer(b.trainerId, req.owner);
        if (!tr) return fail(res, 404, "trainer_not_found");
        slot = (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type,capacity,status&trainer_id=eq.${tr.id}`
          + `&slot_start=eq.${enc(iso(t0))}&status=in.(open,closed)&limit=1`))[0];
      }
      if (!slot) return fail(res, 404, "slot_not_found");
      if (slot.status === "cancelled") return res.json({ slotId: slot.id, closed: true, already: true });
      const live = await sbSelect("slot_bookings", `select=id,student_id,status&slot_id=eq.${slot.id}&status=in.(${LIVE_BOOKING.join(",")})`);
      if (live.length) return fail(res, 409, "slot_booked", { slotId: slot.id, bookings: live.length });
      const out = await sbRpc("cancel_slot", { p_trainer_id: slot.trainer_id, p_slot_id: slot.id });
      if (out?.error) return fail(res, out.error === "not_found" ? 404 : 409, out.error);
      res.json({ slotId: slot.id, closed: true, already: false, startAt: slot.slot_start });
    }));

  // ═══════════════ 원장: 동기화(멱등) · 일괄 열기 ═══════════════
  //   body { from?, to?, trainerId?, busy?: [{start,end}], whitelist?(이번만 덮어씀), bufferMin?, close?=true, open?=true, dryRun?=false }
  //   같은 입력으로 두 번 부르면 두 번째는 closed · opened 가 비어 있다.
  async function runSync(req, res, { forceNoClose = false } = {}) {
    const b = req.body || {};
    const range = readRange(b);
    if (!range) return fail(res, 400, "invalid_range");
    const rules = await loadRules();
    const wl = b.whitelist === undefined ? { windows: rules.whitelist } : parseWhitelist(b.whitelist);
    if (wl.error) return fail(res, 400, wl.error);
    const bz = parseBusy(b.busy);
    if (bz.error) return fail(res, 400, bz.error);
    let bufferMin = rules.bufferMin;
    if (b.bufferMin !== undefined) {
      if (!Number.isInteger(b.bufferMin) || b.bufferMin < 0 || b.bufferMin > MAX_BUFFER_MIN) return fail(res, 400, "invalid_body", { key: "bufferMin" });
      bufferMin = b.bufferMin;
    }
    for (const k of ["close", "open", "dryRun"]) if (b[k] !== undefined && typeof b[k] !== "boolean") return fail(res, 400, "invalid_body", { key: k });
    const doClose = !forceNoClose && b.close !== false, doOpen = b.open !== false, dryRun = b.dryRun === true;
    const { row: tr } = await resolveTrainer(b.trainerId, req.owner);
    if (!tr) return fail(res, 404, "trainer_not_found");

    const nowMs = now();
    const whitelist = expandWindows(wl.windows, range.from, range.to);
    const busy = padIntervals(bz.busy || [], bufferMin);
    const slots = await liveSlots(tr.id, range.fromMs, range.toMs);
    const plan = planSync({ nowMs, whitelist, busy, slots, doClose, doOpen });
    const byId = new Map(slots.map((s) => [s.id, s]));
    const planOut = {
      toClose: plan.toClose.map((id) => slotOut(byId.get(id))),
      toOpen: plan.toOpen.map((r) => ({ startAt: iso(r.startMs), durationMin: r.spanMin })),
      keptBooked: plan.keptBooked.map((id) => slotOut(byId.get(id))),
      keptOtherType: plan.keptOtherType.map((id) => slotOut(byId.get(id))),
      alreadyOpenCells: plan.alreadyOpen,
    };
    const base = { trainerId: tr.id, trainerName: tr.name, from: range.from, to: range.to, bufferMin, leadMin: BOOK_LEAD_MIN,
                   whitelistWindows: wl.windows.length, busyCount: (bz.busy || []).length, dryRun, plan: planOut };
    if (dryRun) return res.json({ ...base, closed: [], opened: [], skipped: [] });

    const closed = [], opened = [], skipped = [];
    for (const id of plan.toClose) {
      // 계획 뒤 그 사이 예약이 들어왔을 수 있다 — 한 번 더 보고 닫는다
      const live = await sbSelect("slot_bookings", `select=id&slot_id=eq.${id}&status=in.(${LIVE_BOOKING.join(",")})&limit=1`);
      if (live.length) { skipped.push({ slotId: id, code: "slot_booked" }); continue; }
      const out = await sbRpc("cancel_slot", { p_trainer_id: tr.id, p_slot_id: id });
      if (out?.error) skipped.push({ slotId: id, code: out.error }); else closed.push(slotOut(byId.get(id)));
    }
    for (const r of plan.toOpen) {
      const out = await openRun(tr.id, r.startMs, r.spanMin, "personal", 1);
      if (out?.error) { skipped.push({ startAt: iso(r.startMs), durationMin: r.spanMin, code: out.error }); continue; }
      opened.push({ startAt: iso(r.startMs), durationMin: r.spanMin, created: out.created, alreadyOpen: out.alreadyOpen === true, firstId: out.firstId ?? null });
    }
    res.json({ ...base, closed, opened, skipped });
  }
  const SYNC_KEYS = ["from", "to", "trainerId", "busy", "whitelist", "bufferMin", "close", "open", "dryRun"];
  app.post("/api/owner/slots/sync", rateLimit("ownerSlotsSync", 20, 60_000), bodyOnly(SYNC_KEYS), requireOwner, wrap((req, res) => runSync(req, res)));
  app.post("/api/owner/slots/bulk-open", rateLimit("ownerSlotsSync", 20, 60_000), bodyOnly(SYNC_KEYS), requireOwner,
    wrap((req, res) => runSync(req, res, { forceNoClose: true })));

  // ═══════════════ 요청 큐(§113 slot_open_requests) ═══════════════
  async function findStudent({ studentId, discordId }) {
    const cols = "select=id,name,discord_id,trainer_id,status";
    if (studentId !== undefined) {
      if (!Number.isInteger(studentId) || studentId <= 0) return { error: "invalid_body" };
      return { row: (await sbSelect("students", `${cols}&id=eq.${studentId}&merged_into=is.null&limit=1`))[0] || null };
    }
    if (typeof discordId !== "string" || !/^\d{5,25}$/.test(discordId)) return { error: "invalid_body" };
    return { row: (await sbSelect("students", `${cols}&discord_id=eq.${enc(discordId)}&merged_into=is.null&limit=1`))[0] || null };
  }
  const reqOut = (r) => ({ id: r.id, studentId: r.student_id, trainerId: r.trainer_id, requestedStart: r.requested_start, durationMin: r.duration_min,
                           lessonType: r.lesson_type, note: r.note, verdict: r.verdict, verdictDetail: r.verdict_detail, status: r.status, slotId: r.slot_id,
                           rejectReason: r.reject_reason, requestedBy: r.requested_by, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at });

  app.post("/api/owner/slot-requests", rateLimit("ownerSlotReq", 60, 60_000),
    bodyOnly(["studentId", "discordId", "trainerId", "requestedStart", "durationMin", "lessonType", "note", "busy"]), requireOwner, wrap(async (req, res) => {
      const b = req.body || {};
      if ((b.studentId === undefined) === (b.discordId === undefined)) return fail(res, 400, "invalid_body", { key: "studentId" });
      const t0 = Date.parse(b.requestedStart);
      if (!Number.isFinite(t0)) return fail(res, 400, "invalid_body", { key: "requestedStart" });
      const durationMin = b.durationMin ?? 60;
      if (!Number.isInteger(durationMin) || durationMin < REQUEST_SPAN_MIN || durationMin > REQUEST_SPAN_MAX || durationMin % SLOT_MIN)
        return fail(res, 400, "invalid_body", { key: "durationMin" });
      const lessonType = b.lessonType ?? "personal";
      if (!OPEN_TYPES.includes(lessonType)) return fail(res, 400, "invalid_body", { key: "lessonType" });
      const note = b.note === undefined || b.note === null ? null : String(b.note).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, MAX_NOTE) || null;
      const bz = parseBusy(b.busy);
      if (bz.error) return fail(res, 400, bz.error);
      const stu = await findStudent({ studentId: b.studentId, discordId: b.discordId });
      if (stu.error) return fail(res, 400, stu.error);
      if (!stu.row) return fail(res, 404, "student_not_found");
      const { row: tr } = await resolveTrainer(b.trainerId ?? stu.row.trainer_id ?? undefined, req.owner);
      if (!tr) return fail(res, 404, "trainer_not_found");

      const nowMs = now();
      const day = kstDate(t0);
      const rules = await loadRules();
      const whitelist = expandWindows(rules.whitelist, day, day);
      const busy = bz.busy ? padIntervals(bz.busy, rules.bufferMin) : null;
      const slots = await liveSlots(tr.id, dayStartMs(day) - 24 * 3600_000, dayStartMs(addDays(day, 1)) + 24 * 3600_000);
      const v = verdictFor({ startMs: t0, durationMin, nowMs, whitelist, busy, slots });
      const verdict = v.auto_open_eligible ? "auto_open_eligible" : "needs_owner_approval";

      const dup = await sbSelect("slot_open_requests", `select=id&student_id=eq.${stu.row.id}&requested_start=eq.${enc(iso(t0))}&status=eq.pending&limit=1`);
      if (dup.length) return fail(res, 409, "request_pending", { requestId: dup[0].id, ...v, verdict });
      const row = await sbInsert("slot_open_requests", {
        student_id: stu.row.id, trainer_id: tr.id, requested_start: iso(t0), duration_min: durationMin, lesson_type: lessonType, note,
        verdict, verdict_detail: v, status: "pending", requested_by: `owner:${req.owner.id}`,
      });
      res.status(201).json({ request: reqOut(row), ...v, verdict, trainerName: tr.name });
    }));

  app.get("/api/owner/slot-requests", rateLimit("ownerSlotsRead", 120, 60_000), requireOwner, wrap(async (req, res) => {
    const status = req.query.status === undefined ? "pending" : String(req.query.status);
    if (!["pending", "approved", "rejected", "cancelled", "all"].includes(status)) return fail(res, 400, "invalid_body", { key: "status" });
    const rows = await sbSelect("slot_open_requests", `select=*${status === "all" ? "" : `&status=eq.${status}`}&order=created_at.desc&limit=200`);
    const sids = [...new Set(rows.map((r) => r.student_id))];
    const names = sids.length ? Object.fromEntries((await sbSelect("students", `select=id,name,discord_id&id=in.(${sids.join(",")})`)).map((s) => [s.id, s])) : {};
    res.json({ requests: rows.map((r) => ({ ...reqOut(r), studentName: names[r.student_id]?.name || null, studentDiscordId: names[r.student_id]?.discord_id || null })) });
  }));

  async function loadRequest(id) {
    if (!Number.isInteger(id) || id <= 0) return { error: 400 };
    const row = (await sbSelect("slot_open_requests", `select=*&id=eq.${id}&limit=1`))[0];
    return row ? { row } : { error: 404 };
  }
  async function dmStudent(studentId, text) {
    try {
      const s = (await sbSelect("students", `select=discord_id&id=eq.${studentId}&limit=1`))[0];
      return s?.discord_id ? await discordDM(s.discord_id, text) : false;
    } catch { return false; }
  }

  // 승인 = 그 시각 칸을 연다(§47). 예약은 넣지 않는다 — 수강생이 앱에서 잡는다(판수 · 선차감 규칙은 book_slot 그대로).
  app.post("/api/owner/slot-requests/:id/approve", rateLimit("ownerSlotReq", 60, 60_000), bodyOnly(["capacity"]), requireOwner, wrap(async (req, res) => {
    const got = await loadRequest(Number(req.params.id));
    if (got.error) return fail(res, got.error, got.error === 404 ? "not_found" : "invalid_body");
    const r = got.row;
    if (r.status !== "pending") return fail(res, 409, "already_decided", { status: r.status });
    const t0 = Date.parse(r.requested_start);
    if (t0 < now()) return fail(res, 409, "slot_in_past");
    const capacity = req.body?.capacity ?? 1;
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 8) return fail(res, 400, "invalid_body", { key: "capacity" });
    const out = await openRun(r.trainer_id, t0, r.duration_min, r.lesson_type, capacity);
    if (out?.error) return fail(res, out.error === "slot_taken" ? 409 : 400, out.error);
    const at = iso(now());
    const [upd] = await sbPatch("slot_open_requests", `id=eq.${r.id}&status=eq.pending`,
      { status: "approved", slot_id: out.firstId ?? null, decided_by: `owner:${req.owner.id}`, decided_at: at });
    if (!upd) return fail(res, 409, "already_decided");
    const notified = await dmStudent(r.student_id,
      `원하신 시간이 열렸어요 📅 ${kstLabel(t0)} · ${TYPE_LABEL[r.lesson_type] || r.lesson_type} ${r.duration_min}분\n앱에서 예약을 잡아 주세요. 시작 3시간 전까지만 잡을 수 있어요`);
    res.json({ request: reqOut(upd), opened: { created: out.created, alreadyOpen: out.alreadyOpen === true, firstId: out.firstId ?? null }, notified });
  }));

  app.post("/api/owner/slot-requests/:id/reject", rateLimit("ownerSlotReq", 60, 60_000), bodyOnly(["reason"]), requireOwner, wrap(async (req, res) => {
    const reason = typeof req.body?.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
    if (reason.length < 2 || reason.length > MAX_NOTE) return fail(res, 400, "reason_required");
    const got = await loadRequest(Number(req.params.id));
    if (got.error) return fail(res, got.error, got.error === 404 ? "not_found" : "invalid_body");
    const r = got.row;
    if (r.status !== "pending") return fail(res, 409, "already_decided", { status: r.status });
    const at = iso(now());
    const [upd] = await sbPatch("slot_open_requests", `id=eq.${r.id}&status=eq.pending`,
      { status: "rejected", reject_reason: reason, decided_by: `owner:${req.owner.id}`, decided_at: at });
    if (!upd) return fail(res, 409, "already_decided");
    const notified = await dmStudent(r.student_id,
      `${kstLabel(Date.parse(r.requested_start))} 시간은 이번엔 열기 어려워요\n이유: ${reason}\n다른 시간을 알려 주시면 다시 확인할게요`);
    res.json({ request: reqOut(upd), notified });
  }));

  // ═══════════════ 명단 · 판수 집계(읽기 전용 · 식은 §23 portal_remaining_games 와 같다) ═══════════════
  //   한 사람(ids 지정) 또는 활성 · 보류 전원. 쓰기 없음.
  async function rosterRows({ ids } = {}) {
    const nowIso = iso(now());
    const students = ids
      ? await sbSelect("students", `select=id,name,discord_id,trainer_id,status,carry_games&id=in.(${ids.join(",")})&merged_into=is.null`)
      : await selectAll("students", "select=id,name,discord_id,trainer_id,status,carry_games&status=in.(active,paused)&merged_into=is.null");
    if (!students.length) return { students: [], staff: await staffBook() };
    const sidList = students.map((s) => s.id);
    const acc = new Map(sidList.map((id) => [id, { reg: 0, played: 0, held: 0, byT: new Map(), lastLessonOn: null, upcoming: [] }]));
    const T = (a, tid) => { if (!a.byT.has(tid)) a.byT.set(tid, { reg: 0, played: 0, held: 0 }); return a.byT.get(tid); };
    const staff = await staffBook();
    for (const part of chunk(sidList, 100)) {
      const f = `&student_id=in.(${part.join(",")})`;
      const [enrolls, sessions, held, upcoming] = await Promise.all([
        selectAll("lesson_enrollments", `select=id,student_id,games_total,trainer_id&status=in.(${ENROLL_STATUSES.join(",")})${f}`),
        selectAll("lesson_sessions", `select=id,student_id,trainer_id,games,played_at,created_by,memo${f}`),
        selectAll("slot_bookings", `select=id,student_id,games_held,trainer_slots!inner(trainer_id)&status=in.(${HELD_STATUSES.join(",")})${f}`).catch(() => []),
        selectAll("slot_bookings", `select=id,student_id,duration_min,trainer_slots!inner(trainer_id,slot_start,lesson_type,duration_min)`
          + `&status=eq.booked&span_head_id=is.null&trainer_slots.slot_start=gte.${enc(nowIso)}${f}`).catch(() => []),
      ]);
      for (const e of enrolls) { const a = acc.get(e.student_id); if (!a) continue; const g = Number(e.games_total || 0); a.reg += g; if (e.trainer_id != null) T(a, e.trainer_id).reg += g; }
      for (const r of sessions) {
        const a = acc.get(r.student_id); if (!a) continue; const g = Number(r.games || 0);
        a.played += g; if (r.trainer_id != null) T(a, r.trainer_id).played += g;
        if (!gv.isAdjustRow(r) && r.played_at && (!a.lastLessonOn || r.played_at > a.lastLessonOn)) a.lastLessonOn = r.played_at;
      }
      for (const h of held) { const a = acc.get(h.student_id); if (!a) continue; const g = Number(h.games_held || 0); a.held += g; const tid = h.trainer_slots?.trainer_id; if (tid != null) T(a, tid).held += g; }
      for (const u of upcoming) {
        const a = acc.get(u.student_id); if (!a) continue; const s = u.trainer_slots || {};
        a.upcoming.push({ bookingId: u.id, startAt: s.slot_start, trainerId: s.trainer_id, lessonType: s.lesson_type,
                          durationMin: u.duration_min ?? s.duration_min ?? SLOT_MIN });
      }
    }
    const nameOf = Object.fromEntries(staff.map((r) => [r.id, r.name]));
    const rows = students.map((s) => {
      const a = acc.get(s.id);
      const carry = Number(s.carry_games || 0);
      if (carry && s.trainer_id != null) T(a, s.trainer_id).reg += carry;
      const registered = carry + a.reg, remaining = registered - a.played - a.held;
      a.upcoming.sort((x, y) => Date.parse(x.startAt) - Date.parse(y.startAt));
      return {
        studentId: s.id, name: s.name, discordId: s.discord_id || null, status: s.status,
        trainerId: s.trainer_id ?? null, trainerName: nameOf[s.trainer_id] || null,
        registered, played: a.played, held: a.held, remaining,
        byTrainer: [...a.byT].map(([tid, t]) => ({ trainerId: tid, trainerName: nameOf[tid] || null, remaining: t.reg - t.played - t.held }))
          .sort((x, y) => y.remaining - x.remaining),
        lastLessonOn: a.lastLessonOn, nextBookingAt: a.upcoming[0]?.startAt || null, hasUpcoming: a.upcoming.length > 0,
        upcoming: a.upcoming.map((u) => ({ ...u, trainerName: nameOf[u.trainerId] || null })),
        isTest: isTestStudent(s.id),
      };
    });
    return { students: rows, staff };
  }

  app.get("/api/owner/students/active", rateLimit("ownerSlotsRead", 60, 60_000), requireOwner, wrap(async (req, res) => {
    const { students } = await rosterRows();
    const includeTest = req.query.includeTest === "1";
    const list = students.filter((s) => s.remaining > 0 && (includeTest || !s.isTest))
      .sort((a, b) => String(a.trainerName || "").localeCompare(String(b.trainerName || ""), "ko") || String(a.name).localeCompare(String(b.name), "ko"))
      .map(({ upcoming, byTrainer, ...s }) => ({ ...s, byTrainer }));
    res.json({ asOf: iso(now()), count: list.length, students: list });
  }));

  // ═══════════════ 유비서 조회 3종 ═══════════════
  // 본인 것만 — discord_id 로 1명을 찾고 그 사람 행만 읽는다. 없으면 404(존재 여부 외 아무것도 안 알린다).
  app.get("/api/yubi-academy/student-status", rateLimit("yubiAcademy", 120, 60_000), requireOwner, wrap(async (req, res) => {
    const discordId = String(req.query.discord_id || "");
    if (!/^\d{5,25}$/.test(discordId)) return fail(res, 400, "invalid_body", { key: "discord_id" });
    const stu = (await sbSelect("students", `select=id&discord_id=eq.${enc(discordId)}&merged_into=is.null&limit=1`))[0];
    if (!stu) return fail(res, 404, "student_not_found");
    const [{ students }, pays] = await Promise.all([
      rosterRows({ ids: [stu.id] }),
      sbSelect("payments", `select=id,paid_at,amount,games,kind&student_id=eq.${stu.id}&order=paid_at.desc&limit=200`).catch(() => []),
    ]);
    const s = students[0];
    if (!s) return fail(res, 404, "student_not_found");
    const total = pays.reduce((a, p) => a + Number(p.amount || 0), 0);
    res.json({
      asOf: iso(now()),
      student: { studentId: s.studentId, name: s.name, status: s.status, trainerId: s.trainerId, trainerName: s.trainerName },
      games: { registered: s.registered, played: s.played, held: s.held, remaining: s.remaining, byTrainer: s.byTrainer },
      payments: { count: pays.length, totalAmount: total, lastPaidOn: pays[0]?.paid_at || null,
                  recent: pays.slice(0, 5).map((p) => ({ paidOn: p.paid_at, amount: Number(p.amount || 0), games: Number(p.games || 0), kind: p.kind })) },
      upcoming: s.upcoming.map((u) => ({ ...u, label: kstLabel(Date.parse(u.startAt)) })),
      lastLessonOn: s.lastLessonOn,
    });
  }));

  // 예약 가능 시각만 — 열린 칸(open) · 마감 밖 · 정원 남음. 개인 30분 칸은 이어 붙여 구간으로 준다. 캘린더 제목은 서버에 없다.
  app.get("/api/yubi-academy/available-slots", rateLimit("yubiAcademy", 120, 60_000), requireOwner, wrap(async (req, res) => {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), MAX_RANGE_DAYS);
    const { row: tr } = await resolveTrainer(req.query.trainer, req.owner);
    if (!tr) return fail(res, 404, "trainer_not_found");
    const nowMs = now(), earliest = nowMs + BOOK_LEAD_MIN * 60_000;
    const slots = (await liveSlots(tr.id, nowMs, nowMs + days * 86400_000, { statuses: ["open"] }))
      .filter((s) => s.startMs >= earliest && s.bookedCount < s.capacity)
      .sort((a, b) => a.startMs - b.startMs);
    const byDate = new Map();
    const push = (ymd, item) => { if (!byDate.has(ymd)) byDate.set(ymd, []); byDate.get(ymd).push(item); };
    // 개인 칸 이어 붙이기(같은 날 · 끝 = 다음 시작)
    let run = null;
    const flush = () => { if (run) { push(kstDate(run.s), { lessonType: "personal", startAt: iso(run.s), endAt: iso(run.e), minutes: (run.e - run.s) / 60_000,
      label: `${kstLabel(run.s)} ~ ${kstLabel(run.e).replace(/^.*\) /, "")}` }); run = null; } };
    for (const s of slots) {
      if (s.lessonType !== "personal") {
        flush();
        push(kstDate(s.startMs), { lessonType: s.lessonType, startAt: iso(s.startMs), endAt: iso(s.endMs), minutes: s.durationMin,
          seatsLeft: s.capacity - s.bookedCount, label: `${kstLabel(s.startMs)} ${TYPE_LABEL[s.lessonType] || s.lessonType} ${s.durationMin}분` });
        continue;
      }
      if (run && s.startMs === run.e && kstDate(s.startMs) === kstDate(run.s)) run.e = s.endMs;
      else { flush(); run = { s: s.startMs, e: s.endMs }; }
    }
    flush();
    const dates = [...byDate.keys()].sort().map((ymd) => ({ date: ymd, weekday: DAY_KO[weekdayOf(ymd)], items: byDate.get(ymd) }));
    res.json({ asOf: iso(nowMs), trainerId: tr.id, trainerName: tr.name, days, leadMin: BOOK_LEAD_MIN, personalDurations: [60, 90, 120, 150, 180], dates });
  }));

  // 오너 브리핑 — 오늘 · 내일 수업(예약) · 상담 · 구글 캘린더 일정 / 최근 7일 입금 / 잔여 ≤ 3판 / 미처리 요청 수. 읽기만.
  app.get("/api/yubi-academy/owner-briefing", rateLimit("yubiAcademy", 60, 60_000), requireOwner, wrap(async (_req, res) => {
    const nowMs = now(), today = kstDate(nowMs), tomorrow = addDays(today, 1);
    const dayS = dayStartMs(today), dayE = dayStartMs(addDays(today, 2));
    const since7 = addDays(today, -6);
    const cal = getCalendar();
    const [rawBookings, consults, pays, roster, pending, calRaw] = await Promise.all([
      selectAll("slot_bookings", `select=id,slot_id,student_id,status,duration_min,trainer_slots!inner(trainer_id,slot_start,lesson_type,duration_min)`
        + `&status=in.(${LIVE_BOOKING.join(",")})&span_head_id=is.null&trainer_slots.slot_start=gte.${enc(iso(dayS))}&trainer_slots.slot_start=lt.${enc(iso(dayE))}`).catch(() => []),
      sbSelect("consults", `select=id,student_name,student_id,kind,consult_type,status,scheduled_at,duration_min,handler_id,trainer_id,charge_type,paid_status,payment_id,intake_state`
        + `&scheduled_at=gte.${enc(iso(dayS))}&scheduled_at=lt.${enc(iso(dayE))}&status=in.(pending,scheduled,confirmed)&order=scheduled_at.asc`).catch(() => null),
      sbSelect("payments", `select=id,student_id,paid_at,amount,games,kind&paid_at=gte.${since7}&order=paid_at.desc&limit=500`).catch(() => []),
      rosterRows(),
      sbSelect("slot_open_requests", "select=id,student_id,requested_start,created_at&status=eq.pending&order=created_at.asc&limit=100").catch(() => null),
      cal && typeof cal.list === "function" ? cal.list(iso(dayS), iso(dayE)).catch(() => null) : Promise.resolve(null),
    ]);
    const consultSlotIds = new Set(rawBookings.filter((b) => b.trainer_slots?.lesson_type === "consult").map((b) => Number(b.slot_id)));
    const bookings = await filterConfirmedConsultBookings(sbSelect, rawBookings, consultSlotIds);
    const nameOf = Object.fromEntries(roster.staff.map((r) => [r.id, r.name]));
    const sids = [...new Set([...bookings.map((b) => b.student_id), ...pays.map((p) => p.student_id), ...(pending || []).map((p) => p.student_id)])].filter(Boolean);
    const stuName = sids.length ? Object.fromEntries((await sbSelect("students", `select=id,name&id=in.(${sids.join(",")})`)).map((s) => [s.id, s.name])) : {};
    const lessons = bookings.map((b) => { const s = b.trainer_slots || {}; const t = Date.parse(s.slot_start); const dur = b.duration_min ?? s.duration_min ?? SLOT_MIN; return {
      kind: "lesson", bookingId: b.id, startAt: s.slot_start, endAt: iso(t + dur * 60_000), label: kstLabel(t), date: kstDate(t), lessonType: s.lesson_type,
      durationMin: dur, studentId: b.student_id, studentName: stuName[b.student_id] || null,
      trainerId: s.trainer_id, trainerName: nameOf[s.trainer_id] || null, status: b.status }; });
    const talks = (consults || []).filter(isConsultPaymentConfirmed).map((c) => { const t = Date.parse(c.scheduled_at); const tid = c.handler_id ?? c.trainer_id; const dur = c.duration_min ?? 90; return {
      kind: "consult", consultId: c.id, startAt: c.scheduled_at, endAt: iso(t + dur * 60_000), label: kstLabel(t), date: kstDate(t), consultType: c.consult_type || c.kind,
      durationMin: dur, studentName: c.student_name || null, trainerId: tid ?? null, trainerName: nameOf[tid] || null, status: c.status }; });
    const dbEvents = [...lessons, ...talks];
    const calAvailable = Array.isArray(calRaw);
    const calByDay = normalizeCalendarEventsForDays(calAvailable ? calRaw : [], [today, tomorrow]);
    const calUniqueToday = calByDay[today].filter((ev) => !isDuplicateCalendarEvent(ev, dbEvents.filter((x) => x.date === today)));
    const calUniqueTomorrow = calByDay[tomorrow].filter((ev) => !isDuplicateCalendarEvent(ev, dbEvents.filter((x) => x.date === tomorrow)));
    const sortEvents = (arr) => [...arr].sort((a, b) => (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || Date.parse(a.startAt) - Date.parse(b.startAt));
    const schedToday = sortEvents([...dbEvents.filter((x) => x.date === today), ...calUniqueToday]);
    const schedTomorrow = sortEvents([...dbEvents.filter((x) => x.date === tomorrow), ...calUniqueTomorrow]);
    const lowGames = roster.students.filter((s) => !s.isTest && s.remaining <= LOW_GAMES)
      .sort((a, b) => a.remaining - b.remaining)
      .map((s) => ({ studentId: s.studentId, name: s.name, discordId: s.discordId, trainerName: s.trainerName, remaining: s.remaining, lastLessonOn: s.lastLessonOn, hasUpcoming: s.hasUpcoming }));
    res.json({
      asOf: iso(nowMs), today, tomorrow,
      schedule: { today: schedToday, tomorrow: schedTomorrow, consultsAvailable: consults !== null },
      calendar: { today: calByDay[today], tomorrow: calByDay[tomorrow], available: calAvailable },
      suggestedOpenWindows: {
        today: computeSuggestedOpenWindows(today, schedToday),
        tomorrow: computeSuggestedOpenWindows(tomorrow, schedTomorrow),
      },
      payments7d: { from: since7, to: today, count: pays.length, totalAmount: pays.reduce((a, p) => a + Number(p.amount || 0), 0),
                    rows: pays.map((p) => ({ paidOn: p.paid_at, amount: Number(p.amount || 0), games: Number(p.games || 0), kind: p.kind, studentId: p.student_id, studentName: stuName[p.student_id] || null })) },
      lowGames: { threshold: LOW_GAMES, count: lowGames.length, students: lowGames },
      pendingRequests: pending === null ? null : { count: pending.length,
        rows: pending.map((p) => ({ requestId: p.id, studentId: p.student_id, studentName: stuName[p.student_id] || null, requestedStart: p.requested_start, label: kstLabel(Date.parse(p.requested_start)) })) },
    });
  }));

  return { planSync, verdictFor };
};

// 순수 함수 — scripts/slot-sync.test.cjs 가 직접 부른다
Object.assign(module.exports, {
  SLOT_MIN, BOOK_LEAD_MIN, DEFAULT_BUFFER_MIN, MAX_CELLS_PER_OPEN, CLOSE_TYPES_DEFAULT, RULES_KEY,
  kstDate, kstLabel, dayStartMs, weekdayOf, addDays, hhmmToMin, isRealDate,
  mergeIntervals, padIntervals, parseWhitelist, expandWindows, parseBusy, cellsOf, runsOf, planSync, verdictFor,
  normalizeCalendarEventsForDays, isDuplicateCalendarEvent, computeSuggestedOpenWindows,
});
