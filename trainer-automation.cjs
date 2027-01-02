// ============================================================
// MRI ACADEMY · 트레이너·수강생 앱 자동화 백엔드 API (§9.80.8 · §9.83 · §9.84 · §9.84.2)
//   마운트: /api/trainer-portal/trainer/*
//     - §9.80.8 음성 차감 초안:
//         GET  /trainer/voice-drafts?date=YYYY-MM-DD
//         POST /trainer/voice-drafts/:draftId/accept
//         POST /trainer/voice-drafts/:draftId/fix
//         POST /trainer/voice-drafts/:draftId/late-choice
//         POST /trainer/voice-drafts/:draftId/waive
//     - §9.83 예약 확인 · 못 하는 시간:
//         GET  /trainer/pending-bookings
//         POST /trainer/bookings/:id/confirm
//         POST /trainer/bookings/:id/decline
//         GET  /trainer/unavailability?from&to(&staffId)
//         POST /trainer/unavailability
//         DELETE /trainer/unavailability/:id
//     - §9.84 그룹 정기 시간표:
//         GET  /trainer/group-schedules
//         POST /trainer/group-schedules
//         DELETE /trainer/group-schedules/:id
//
// ⚠️ 마운트 순서: trainer-portal.cjs **뒤** — 공유비밀 게이트(sharedSecretGate) · requireTrainer ·
//    sendTrainer(scrubTrainer) · opaqueId/readOpaqueId 를 그대로 쓴다(복제 금지).
// ⚠️ DDL §105/§110/§111 미실행 배포에서는 503 schema_missing 으로 우아하게 폴백해 부팅 · 기존 API 를 깨지 않는다.
// ============================================================
"use strict";

const { gamesForMinutes, groupGamesForMinutes } = require("./lesson-lengths.cjs");
const { voucherRules } = require("./voucher-rules.cjs");
const { sameDayOwnerSession } = require("./group-lessons.cjs");

const MIN_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * HOUR_MS;

const GAP_BRIDGE_MS = 5 * MIN_MS;       // §9.80.7 잠깐 끊김 5분 이내는 계속 수업
const GRACE_OVER_MIN = 10;              // §9.80.7 초과 10분까지 무료
const GRACE_READY_MS = 10 * MIN_MS;     // §9.80.3 수업 끝 + 10분 뒤 초안 준비
const MAX_POST_WINDOW_MS = 60 * MIN_MS; // §9.80.1 칸 끝 60분 뒤 이후는 넣지 않는다
const AUTO_CONFIRM_MS = 12 * HOUR_MS;   // §9.65.5 12시간 무응답 자동 확정
const AUTO_CONFIRM_LEAD_MS = 3 * HOUR_MS; // §9.65.9-④ 시작 3시간 전 자동 확정 상한
const AUTO_RECORD_MS = 24 * HOUR_MS;    // §9.80.7 24시간 무응답 초안 확정

const FIX_GAMES_MIN = 0;
const FIX_GAMES_MAX = 15;               // §9.80.8 고치기 0~15P
const REASON_MAX = 100;                 // §9.80.8 · §9.83 사유 100자
const MEMO_MAX = 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// KST 날짜 · 시각 유틸(booking-api.cjs · trainer-portal.cjs 와 같은 축)
const kstDate = (msOrIso) => {
  const ms = typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso);
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
};
const kstMinOfDay = (msOrIso) => {
  const ms = typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso);
  const d = new Date(ms + KST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const isRealDate = (s) => typeof s === "string" && DATE_RE.test(s)
  && Number.isFinite(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (ymd, delta) => {
  const ms = Date.parse(`${ymd}T00:00:00Z`) + delta * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
};
const weekdayOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = 일 ~ 6 = 토 (§9.84.2-3)
const kstDayBounds = (ymd) => {
  const startMs = Date.parse(`${ymd}T00:00:00+09:00`);
  return { startMs, endMs: startMs + DAY_MS };
};
const cleanText = (v) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();

// ── schema_missing 판정(DDL §105/§110/§111 미실행 시 503 schema_missing) ──
function isSchemaMissingError(err) {
  const text = String((err && (err.body || err.message)) || "");
  return /42P01|42703|PGRST205|PGRST204|PGRST202|42883/.test(text);
}

// ── DB lesson_type ↔ 계약 kind 매핑 (§9.80.8 · §9.84.2-3) ──
function mapBookingKind(lessonType) {
  if (lessonType === "personal") return "personal";
  if (lessonType === "participate") return "group_join";
  if (lessonType === "spectate") return "group_watch";
  if (lessonType === "course") return "course";
  return null;
}
function mapVoiceKind(lessonType) {
  const k = mapBookingKind(lessonType);
  return k === "personal" || k === "group_join" || k === "group_watch" ? k : null;
}

// ── §9.65.5 가예약 자동 확정 시각: min(신청+12h, 시작-3h) ──
function computeAutoConfirmAt(createdAtIso, slotStartIso) {
  const startMs = Date.parse(slotStartIso);
  if (!Number.isFinite(startMs)) return null;
  const createdMs = Date.parse(createdAtIso);
  const leadMs = startMs - AUTO_CONFIRM_LEAD_MS;
  if (!Number.isFinite(createdMs)) return new Date(leadMs).toISOString();
  const twelveMs = createdMs + AUTO_CONFIRM_MS;
  const target = leadMs >= createdMs ? Math.min(twelveMs, leadMs) : Math.min(twelveMs, startMs);
  return new Date(target).toISOString();
}

// ── §9.80.7 음성 구간 병합(5분 이내 재입장은 끊김으로 보지 않음) 및 교집합 ──
function mergeIntervals(raw, gapMs = 0) {
  const valid = raw
    .filter((iv) => Number.isFinite(iv[0]) && Number.isFinite(iv[1]) && iv[1] > iv[0])
    .sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of valid) {
    if (!out.length || s - out[out.length - 1][1] > gapMs) out.push([s, e]);
    else if (e > out[out.length - 1][1]) out[out.length - 1][1] = e;
  }
  return out;
}

function intersectIntervals(aList, bList) {
  const out = [];
  let i = 0, j = 0;
  while (i < aList.length && j < bList.length) {
    const s = Math.max(aList[i][0], bList[j][0]);
    const e = Math.min(aList[i][1], bList[j][1]);
    if (e > s) out.push([s, e]);
    if (aList[i][1] < bList[j][1]) i++;
    else j++;
  }
  return out;
}

function clipIntervals(list, minMs, maxMs) {
  const out = [];
  for (const [s, e] of list) {
    const cs = Math.max(s, minMs);
    const ce = Math.min(e, maxMs);
    if (ce > cs) out.push([cs, ce]);
  }
  return out;
}

// ── §9.80.7 차감 초안 계산 정본 (순수 함수 — 서버만 계산) ──
function baseGamesFor(kind, bookedMinutes) {
  if (kind === "personal") {
    return gamesForMinutes(bookedMinutes) ?? Math.max(1, Math.round(bookedMinutes / 12));
  }
  return groupGamesForMinutes(bookedMinutes) ?? Math.max(1, Math.round(bookedMinutes / 20));
}

function computeVoiceDraft({
  draftId,
  booking,
  slot,
  student,
  trainerDiscordId,
  spans = [],
  nextBookingStartMs = null,
  nowMs = Date.now(),
}) {
  const kind = mapVoiceKind(slot?.lesson_type);
  if (!kind) return null;
  const isGroup = kind !== "personal";
  const intervalMin = isGroup ? 20 : 12;
  const noShowCap = isGroup ? groupGamesForMinutes(60) : 5;   // 한 시간분

  const startMs = Date.parse(slot.slot_start);
  const bookedMinutes = Number(booking.duration_min || slot.duration_min || 60);
  const endMs = startMs + bookedMinutes * MIN_MS;
  const startAt = new Date(startMs).toISOString();
  const endAt = new Date(endMs).toISOString();
  const studentLabel = `#${student?.id ?? booking.student_id} ${student?.name || "수강생"}`;
  const persistedLateChoice = booking.late_choice === "booked" || booking.late_choice === "extend"
    ? booking.late_choice : null;

  const baseObj = {
    draftId,
    studentLabel,
    startAt,
    endAt,
    joinedAt: null,
    leftAt: null,
    voiceMinutes: null,
    bookedMinutes,
    kind,
    draftGames: null,
    rule: "",
    trainerLateMin: Number(booking.trainer_late_min || 0),
    lateWaiveGames: Number(booking.late_waive_games || 0),
    studentLateMin: null,
    lateChoice: persistedLateChoice,
    lateSuggest: null,
    state: "none",
    autoAt: null,
  };

  // 면제 처리 완료
  if (booking.waived_by) {
    return {
      ...baseObj,
      voiceMinutes: booking.voice_minutes != null ? Number(booking.voice_minutes) : 0,
      draftGames: 0,
      rule: booking.voice_rule || "면제",
      state: "done",
      autoAt: null,
    };
  }

  // 전날 자정(KST) 이전 취소는 차감 대상 아님(초안 제외)
  const dayMidnightMs = kstDayBounds(kstDate(startMs)).startMs;
  const isLateCancel = booking.status === "cancelled"
    && booking.cancelled_at != null
    && Date.parse(booking.cancelled_at) >= dayMidnightMs;
  if (booking.status === "cancelled" && !isLateCancel) return null;

  const sDiscord = student?.discord_id ? String(student.discord_id) : null;
  const tDiscord = trainerDiscordId ? String(trainerDiscordId) : null;
  const isDone = booking.status === "done";
  const isNoShowStatus = booking.status === "no_show" || isLateCancel;

  // 음성 구간 계산(트레이너·수강생 모두 디코 연결 있을 때)
  let joinedAt = null, leftAt = null, voiceMinutes = null, totalOverlapMs = 0;
  let trainerLateMin = Number(booking.trainer_late_min || 0);
  let lateWaiveGames = Number(booking.late_waive_games || 0);
  let studentLateMin = null;
  let overlapLeftMs = null;

  if (sDiscord && tDiscord) {
    const winStart = startMs;
    const winEnd = endMs + MAX_POST_WINDOW_MS;
    const lookStart = startMs - 30 * MIN_MS;
    const byChannel = new Map();
    const trainerAll = [];
    const studentAll = [];

    for (const sp of spans) {
      const uid = String(sp.discord_id || "");
      if (uid !== tDiscord && uid !== sDiscord) continue;
      const js = Date.parse(sp.joined_at);
      const ls = sp.left_at ? Date.parse(sp.left_at) : nowMs;
      if (!Number.isFinite(js) || !Number.isFinite(ls) || ls <= js) continue;
      if (ls <= lookStart || js >= winEnd) continue;
      const ch = String(sp.channel_id || "_");
      if (!byChannel.has(ch)) byChannel.set(ch, { t: [], s: [] });
      if (uid === tDiscord) {
        byChannel.get(ch).t.push([js, ls]);
        trainerAll.push([js, ls]);
      } else {
        byChannel.get(ch).s.push([js, ls]);
        studentAll.push([js, ls]);
      }
    }

    const overlapsAll = [];
    const activeChannels = new Set();
    for (const [ch, pair] of byChannel.entries()) {
      if (!pair.t.length || !pair.s.length) continue;
      const tMerged = mergeIntervals(pair.t, GAP_BRIDGE_MS);
      const sMerged = mergeIntervals(pair.s, GAP_BRIDGE_MS);
      const ov = clipIntervals(intersectIntervals(tMerged, sMerged), winStart, winEnd);
      if (ov.length) {
        activeChannels.add(ch);
        overlapsAll.push(...ov);
      }
    }
    const mergedOv = mergeIntervals(overlapsAll, 0);
    if (mergedOv.length) {
      totalOverlapMs = mergedOv.reduce((sum, [s, e]) => sum + (e - s), 0);
      joinedAt = new Date(mergedOv[0][0]).toISOString();
      overlapLeftMs = mergedOv[mergedOv.length - 1][1];
      leftAt = new Date(overlapLeftMs).toISOString();
      voiceMinutes = Math.round(totalOverlapMs / MIN_MS);
    } else {
      voiceMinutes = 0;
    }

    // 트레이너 지각 판정: 예약 시작 전~수업 중 입장한 첫 구간 기준(§9.80.7)
    const relevantTrainer = activeChannels.size
      ? [...activeChannels].flatMap((ch) => byChannel.get(ch).t)
      : trainerAll;
    const tMergedAll = mergeIntervals(relevantTrainer, GAP_BRIDGE_MS)
      .filter(([, e]) => e > startMs && e <= winEnd + HOUR_MS);
    if (tMergedAll.length) {
      const firstTrainerJoin = tMergedAll[0][0];
      if (firstTrainerJoin > startMs) {
        trainerLateMin = Math.ceil((firstTrainerJoin - startMs) / MIN_MS);
        lateWaiveGames = Math.ceil(trainerLateMin / intervalMin);
      } else {
        trainerLateMin = 0;
        lateWaiveGames = 0;
      }
    }

    // 수강생 지각 판정(수업 시작 기준)
    const relevantStudent = activeChannels.size
      ? [...activeChannels].flatMap((ch) => byChannel.get(ch).s)
      : studentAll;
    const sMergedAll = mergeIntervals(relevantStudent, GAP_BRIDGE_MS)
      .filter(([, e]) => e > startMs);
    if (sMergedAll.length && sMergedAll[0][0] > startMs) {
      const lateM = Math.round((sMergedAll[0][0] - startMs) / MIN_MS);
      studentLateMin = lateM > 0 ? lateM : null;
    }
  }

  // 이미 기록 완료(done)
  if (isDone) {
    const persistedGames = booking.voice_draft_games != null ? Number(booking.voice_draft_games) : null;
    const persistedMin = booking.voice_minutes != null ? Number(booking.voice_minutes) : voiceMinutes;
    return {
      ...baseObj,
      joinedAt,
      leftAt,
      voiceMinutes: persistedMin,
      draftGames: persistedGames != null ? persistedGames : (booking.games_held != null ? Number(booking.games_held) : baseGamesFor(kind, bookedMinutes)),
      rule: booking.voice_rule || "예약 시간 그대로",
      trainerLateMin,
      lateWaiveGames,
      studentLateMin,
      state: "done",
      autoAt: null,
    };
  }

  // 디스코드 미연결(노쇼 · 늦은 취소 아닌 경우 → 음성 기록 없음)
  if ((!sDiscord || !tDiscord) && !isNoShowStatus && booking.voice_draft_games == null) {
    return { ...baseObj, state: "none" };
  }

  // 아직 수업 종료 + 10분 이전(노쇼 · 늦은 취소 제외)
  if (!isNoShowStatus && nowMs < endMs + GRACE_READY_MS) {
    return {
      ...baseObj,
      joinedAt,
      leftAt,
      voiceMinutes,
      trainerLateMin,
      lateWaiveGames,
      studentLateMin,
      state: "pending",
      autoAt: null,
    };
  }

  const baseGames = baseGamesFor(kind, bookedMinutes);
  const autoAt = new Date(endMs + AUTO_RECORD_MS).toISOString();

  // 노쇼 · 늦은 취소 · 음성 겹침 0분
  if (isNoShowStatus || totalOverlapMs === 0) {
    const rawGames = Math.min(baseGames, noShowCap);
    const draftGames = Math.max(0, rawGames - lateWaiveGames);
    const parts = [isLateCancel ? "늦은 취소 · 최대 1시간분" : "노쇼 · 최대 1시간분"];
    if (trainerLateMin > 0 && lateWaiveGames > 0) {
      parts.push(`트레이너 ${trainerLateMin}분 지각 · ${lateWaiveGames}회 감면`);
    }
    return {
      ...baseObj,
      joinedAt: null,
      leftAt: null,
      voiceMinutes: 0,
      draftGames,
      rule: parts.join(" · "),
      trainerLateMin,
      lateWaiveGames,
      studentLateMin: null,
      lateChoice: null,
      lateSuggest: null,
      state: "ready",
      autoAt,
    };
  }

  // 정상 · 수강생 지각 · 초과 계산
  let lateSuggest = null;
  let effectiveEndMs = endMs;
  const parts = [];

  if (studentLateMin != null && studentLateMin > GRACE_OVER_MIN) {
    const extendedEnd = endMs + studentLateMin * MIN_MS;
    const hasConflict = nextBookingStartMs != null && nextBookingStartMs < extendedEnd;
    lateSuggest = hasConflict ? "booked" : "extend";
    const activeChoice = persistedLateChoice || lateSuggest;
    if (activeChoice === "extend") {
      effectiveEndMs = extendedEnd;
      parts.push(`수강생 ${studentLateMin}분 지각 · ${persistedLateChoice ? "연장" : "연장 추천"}`);
    } else {
      parts.push(`수강생 ${studentLateMin}분 지각 · ${persistedLateChoice ? "예약 기준" : "예약 기준 추천"}`);
    }
  }

  const overMin = Math.max(0, Math.round((overlapLeftMs - effectiveEndMs) / MIN_MS));
  const extraGames = overMin <= GRACE_OVER_MIN ? 0 : Math.ceil((overMin - GRACE_OVER_MIN) / intervalMin);
  if (extraGames > 0) parts.push(`초과 ${overMin}분 · +${extraGames}회`);
  else if (overMin > 0) parts.push(`초과 ${overMin}분 (무료)`);

  if (trainerLateMin > 0 && lateWaiveGames > 0) {
    parts.push(`트레이너 ${trainerLateMin}분 지각 · ${lateWaiveGames}회 감면`);
  }

  const draftGames = Math.max(0, baseGames + extraGames - lateWaiveGames);
  const rule = parts.length ? parts.join(" · ") : "예약 시간 그대로";

  return {
    ...baseObj,
    joinedAt,
    leftAt,
    voiceMinutes,
    draftGames,
    rule,
    trainerLateMin,
    lateWaiveGames,
    studentLateMin,
    lateChoice: persistedLateChoice,
    lateSuggest,
    state: "ready",
    autoAt,
  };
}

// ── §9.83 못 하는 시간 겹침 수업 수 계산(자동 취소 없음) ──
function countBookingOverlaps(rule, bookings) {
  let count = 0;
  for (const b of bookings) {
    const bDate = kstDate(b.slot_start);
    const bStart = kstMinOfDay(b.slot_start);
    const bEnd = bStart + Number(b.duration_min || 60);
    if (!(bStart < rule.endMin && rule.startMin < bEnd)) continue;
    if (rule.kind === "once") {
      if (bDate === rule.onDate) count++;
    } else if (rule.kind === "weekly") {
      if (weekdayOf(bDate) !== rule.weekday) continue;
      if (rule.validFrom && bDate < rule.validFrom) continue;
      if (rule.validTo && bDate > rule.validTo) continue;
      count++;
    }
  }
  return count;
}

// ── §9.84 그룹 정기 시간표: 2주 앞까지 열릴 칸 날짜 목록 ──
function nextSlotDates(validFrom, weekday, validTo, todayKst, horizonDays = 14) {
  const out = [];
  const start = validFrom && validFrom > todayKst ? validFrom : todayKst;
  for (let i = 0; i < horizonDays; i++) {
    const d = addDays(start, i);
    if (validTo && d > validTo) break;
    if (weekdayOf(d) === weekday) out.push(d);
  }
  return out;
}

function dateRangesOverlap(fromA, toA, fromB, toB) {
  if (toA && fromB && toA < fromB) return false;
  if (toB && fromA && toB < fromA) return false;
  return true;
}

// ══════════════ Express 마운트 ══════════════
function mountTrainerAutomation(app, deps) {
  const { sbSelect, sbInsert, sbPatch, sbRpc, limit, portal, trainer } = deps;
  const { opaqueId, readOpaqueId, fail } = portal;
  const { requireTrainer, sendTrainer } = trainer;
  const onGamesChanged = typeof deps.onGamesChanged === "function" ? deps.onGamesChanged : null;
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const recorder = deps.recorder || null, onGroupUnclear = typeof deps.onGroupUnclear === "function" ? deps.onGroupUnclear : null;
  const { sessionsMeta } = voucherRules({ sbSelect, sbInsert });
  const log = deps.log || console;

  const BASE = "/api/trainer-portal/trainer";
  const rateLimit = (name, max, ms) => limit(name, max, ms, (res) => fail(res, 429, "rate_limited"));
  const readLimit = rateLimit("trainerAutoRead", 120, 60_000);
  const writeLimit = rateLimit("trainerAutoWrite", 60, 60_000);

  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    const missing = isSchemaMissingError(e);
    log.error("trainer_auto_error", req.method, (req.originalUrl || "").split("?")[0],
      missing ? "schema_missing" : (e?.status || String(e?.message || "").slice(0, 80)));
    if (!res.headersSent) fail(res, 503, missing ? "schema_missing" : "portal_unavailable");
  });

  const bodyOnly = (allowed) => (req, res, next) => {
    const b = req.body;
    if (b === undefined || b === null) return next();
    if (typeof b !== "object" || Array.isArray(b)) return fail(res, 400, "invalid_body");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) return fail(res, 400, "invalid_body");
    next();
  };

  async function audit(staff, action, target, detail) {
    if (!sbInsert) return;
    try {
      await sbInsert("admin_audit", {
        actor_id: `staff:${staff.id}`,
        actor_name: staff.name,
        action,
        target,
        detail,
      });
    } catch (e) {
      log.error("trainer_auto_audit", action, e?.status || "fail");
    }
  }

  async function isLockedMonth(ymd) {
    const period = String(ymd || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) return false;
    const rows = await sbSelect("period_locks", `select=period&period=eq.${encodeURIComponent(period)}&released_at=is.null&limit=1`);
    return rows.length > 0;
  }

  // 예약 1건 + 슬롯 + 수강생 + 트레이너 디코 ID + 음성 구간 로드(음성 초안 액션용)
  async function loadDraftContext(bookingId) {
    const bRows = await sbSelect("slot_bookings",
      "select=id,slot_id,student_id,status,duration_min,games_held,span_head_id,cancelled_at,"
      + "voice_minutes,voice_draft_games,voice_rule,trainer_late_min,late_waive_games,late_choice,waived_by"
      + `&id=eq.${Number(bookingId)}&limit=1`);
    const booking = bRows[0];
    if (!booking || booking.span_head_id != null) return null;
    const sRows = await sbSelect("trainer_slots",
      `select=id,trainer_id,slot_start,duration_min,lesson_type&id=eq.${Number(booking.slot_id)}&limit=1`);
    const slot = sRows[0];
    if (!slot) return null;

    const [stuRows, staffRows] = await Promise.all([
      sbSelect("students", `select=id,name,discord_id&id=eq.${Number(booking.student_id)}&limit=1`),
      sbSelect("staff", `select=id,name,discord_id&id=eq.${Number(slot.trainer_id)}&limit=1`),
    ]);
    const student = stuRows[0] || { id: booking.student_id, name: "수강생", discord_id: null };
    const staff = staffRows[0] || { id: slot.trainer_id, discord_id: null };

    const startMs = Date.parse(slot.slot_start);
    const bookedMin = Number(booking.duration_min || slot.duration_min || 60);
    const endMs = startMs + bookedMin * MIN_MS;
    const spanFrom = new Date(startMs - HOUR_MS).toISOString();
    const spanTo = new Date(endMs + 2 * HOUR_MS).toISOString();

    const discordIds = [staff.discord_id, student.discord_id].filter(Boolean).map(String);
    const [spans, nextSlots] = await Promise.all([
      discordIds.length
        ? sbSelect("lesson_voice_spans",
          `select=channel_id,discord_id,joined_at,left_at&discord_id=in.(${discordIds.map(encodeURIComponent).join(",")})`
          + `&joined_at=lt.${encodeURIComponent(spanTo)}&or=(left_at.is.null,left_at.gt.${encodeURIComponent(spanFrom)})`)
        : Promise.resolve([]),
      sbSelect("trainer_slots",
        `select=id,slot_start&trainer_id=eq.${Number(slot.trainer_id)}&status=neq.cancelled`
        + `&slot_start=gte.${encodeURIComponent(new Date(endMs).toISOString())}`
        + `&slot_start=lt.${encodeURIComponent(new Date(endMs + 3 * HOUR_MS).toISOString())}&order=slot_start.asc&limit=5`),
    ]);

    let nextBookingStartMs = null;
    if (nextSlots.length) {
      const nextIds = nextSlots.map((x) => x.id);
      const nextBooks = await sbSelect("slot_bookings",
        `select=slot_id&slot_id=in.(${nextIds.join(",")})&status=in.(booked,pending_review)&span_head_id=is.null&limit=5`);
      const bookedSet = new Set(nextBooks.map((x) => x.slot_id));
      const firstNext = nextSlots.find((x) => bookedSet.has(x.id));
      if (firstNext) nextBookingStartMs = Date.parse(firstNext.slot_start);
    }

    const draft = computeVoiceDraft({
      draftId: opaqueId("booking", booking.id),
      booking,
      slot,
      student,
      trainerDiscordId: staff.discord_id || null,
      spans,
      nextBookingStartMs,
      nowMs: now(),
    });
    return { booking, slot, student, staff, draft };
  }

  // ════════════════ §9.80.8 음성 차감 초안 ════════════════

  app.get(`${BASE}/voice-drafts`, readLimit, requireTrainer, wrap(async (req, res) => {
    const rawDate = typeof req.query.date === "string" ? req.query.date : "";
    const date = isRealDate(rawDate) ? rawDate : kstDate(now());
    const { startMs, endMs } = kstDayBounds(date);
    const dayStartIso = new Date(startMs).toISOString();
    const dayEndIso = new Date(endMs).toISOString();

    // 스키마 프로브 겸 트레이너의 당일 슬롯 · 음성 구간 조회
    const [slots, staffRows] = await Promise.all([
      sbSelect("trainer_slots",
        `select=id,trainer_id,slot_start,duration_min,lesson_type&trainer_id=eq.${Number(req.staff.id)}`
        + "&lesson_type=eq.personal&status=neq.cancelled"            // 그룹은 「수업 완료」에서 판수를 적는다(§9.91.5)
        + `&slot_start=gte.${encodeURIComponent(dayStartIso)}&slot_start=lt.${encodeURIComponent(dayEndIso)}&order=slot_start.asc`),
      sbSelect("staff", `select=id,discord_id&id=eq.${Number(req.staff.id)}&limit=1`),
    ]);

    // DDL §110 미실행이면 빈 목록 대신 503 schema_missing 을 반환해 앱이 「아직 준비 중」으로 표시되게 한다
    await sbSelect("lesson_voice_spans", "select=id&limit=0");
    if (!slots.length) {
      await sbSelect("slot_bookings", "select=id,voice_draft_games,late_choice,waived_by&limit=0");
      return sendTrainer(res, []);
    }

    const slotById = new Map(slots.map((s) => [s.id, s]));
    const slotIds = slots.map((s) => s.id);
    const bookings = await sbSelect("slot_bookings",
      "select=id,slot_id,student_id,status,duration_min,games_held,span_head_id,cancelled_at,"
      + "voice_minutes,voice_draft_games,voice_rule,trainer_late_min,late_waive_games,late_choice,waived_by"
      + `&slot_id=in.(${slotIds.join(",")})&span_head_id=is.null&status=in.(booked,pending_review,done,no_show,cancelled)`);
    if (!bookings.length) return sendTrainer(res, []);

    const studentIds = [...new Set(bookings.map((b) => b.student_id))];
    const students = await sbSelect("students", `select=id,name,discord_id&id=in.(${studentIds.join(",")})`);
    const stuById = new Map(students.map((s) => [s.id, s]));
    const trainerDiscordId = staffRows[0]?.discord_id || null;

    const discordIds = [trainerDiscordId, ...students.map((s) => s.discord_id)].filter(Boolean).map(String);
    const spanFrom = new Date(startMs - HOUR_MS).toISOString();
    const spanTo = new Date(endMs + 2 * HOUR_MS).toISOString();
    const spans = discordIds.length
      ? await sbSelect("lesson_voice_spans",
        `select=channel_id,discord_id,joined_at,left_at&discord_id=in.(${[...new Set(discordIds)].map(encodeURIComponent).join(",")})`
        + `&joined_at=lt.${encodeURIComponent(spanTo)}&or=(left_at.is.null,left_at.gt.${encodeURIComponent(spanFrom)})`)
      : [];

    // 같은 트레이너의 활성 예약 시작 시각 목록(수강생 지각 연장 추천 판정용)
    const activeStarts = bookings
      .filter((b) => b.status === "booked" || b.status === "pending_review")
      .map((b) => ({ id: b.id, startMs: Date.parse(slotById.get(b.slot_id)?.slot_start || "") }))
      .filter((x) => Number.isFinite(x.startMs))
      .sort((a, b) => a.startMs - b.startMs);

    const out = [];
    for (const b of bookings) {
      const slot = slotById.get(b.slot_id);
      if (!slot) continue;
      const bStart = Date.parse(slot.slot_start);
      const bEnd = bStart + Number(b.duration_min || slot.duration_min || 60) * MIN_MS;
      const next = activeStarts.find((x) => x.id !== b.id && x.startMs >= bEnd);
      const d = computeVoiceDraft({
        draftId: opaqueId("booking", b.id),
        booking: b,
        slot,
        student: stuById.get(b.student_id),
        trainerDiscordId,
        spans,
        nextBookingStartMs: next ? next.startMs : null,
        nowMs: now(),
      });
      if (d) out.push(d);
    }
    out.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    sendTrainer(res, out);
  }));

  async function recordDraftBooking({ booking, slot, draft, games, action, reason, staff }) {
    const playedOn = kstDate(slot.slot_start);
    const metaPatch = {
      voice_minutes: draft.voiceMinutes,
      voice_draft_games: draft.draftGames,
      voice_rule: draft.rule,
      trainer_late_min: draft.trainerLateMin,
      late_waive_games: draft.lateWaiveGames,
    };
    if (games === 0) {
      await sbPatch("slot_bookings", `id=eq.${Number(booking.id)}`, { status: "done", ...metaPatch });
      await sbPatch("slot_bookings", `span_head_id=eq.${Number(booking.id)}`, { status: "done" }).catch(() => {});
      await audit(staff, action, `slot_bookings:${booking.id}`, {
        source: "voice", games: 0, lateWaiveGames: draft.lateWaiveGames, reason: reason || null,
      });
      if (Number(booking.games_held || 0) > 0) onGamesChanged?.([booking.student_id]);
      return { ok: true, games: 0, sessionId: "" };
    }

    // 같은 날 원장 수업 기록이 이미 있으면 트레이너 자리에 남은 예약을 트레이너 명의로 기록하지 않는다(항목 1163)
    const ownerDone = await sameDayOwnerSession(sbSelect, { studentId: booking.student_id, trainerId: slot.trainer_id, day: playedOn });
    if (ownerDone) return { error: "owner_recorded_today" };

    let out = await sbRpc("record_lesson_from_booking", {
      p_trainer_id: slot.trainer_id,
      p_booking_id: Number(booking.id),
      p_games: games,
      p_played_at: playedOn,
    });
    if (out?.error) return { error: out.error };
    if (out?.already) {
      // 그날 기록이 그룹 레슨 것이나 취소한 것뿐이면 개인 회차를 따로 적는다 — 예약 「완료」와 같은 함수(§9.91.5)
      const w = out.already === "session" && recorder
        ? await recorder.recordOverVoided({ bookingId: Number(booking.id), playedAt: playedOn, games, trainerId: slot.trainer_id, sessionsMeta }) : null;
      if (w?.uncertain && onGroupUnclear) await Promise.resolve(onGroupUnclear({ bookingId: Number(booking.id), studentId: w.studentId, day: playedOn, lost: true })).catch(() => {});
      if (w?.error) return { error: "not_saved" };
      if (!w) return { error: "already_recorded" };
      out = { games: w.games, sessionId: w.sessionId };
    }

    await sbPatch("slot_bookings", `id=eq.${Number(booking.id)}`, metaPatch).catch(() => {});
    await audit(staff, action, `slot_bookings:${booking.id}`, {
      source: "voice", games: Number(out?.games ?? games), lateWaiveGames: draft.lateWaiveGames,
      reason: reason || null, sessionId: out?.sessionId ?? null,
    });
    onGamesChanged?.([booking.student_id]);
    const sessionId = out?.sessionId ? opaqueId("session", out.sessionId) : opaqueId("booking", booking.id);
    return { ok: true, games: Number(out?.games ?? games), sessionId };
  }

  // 그룹 레슨은 판수로 P 가 정해진다(§9.91.5) — 음성 시간으로는 못 뺀다. 이미 떠 있던 초안이나 옛 앱에서 눌러도 여기서 막는다
  const groupRefused = (res, ctx) => {
    if (ctx.slot.lesson_type === "personal") return false;
    res.status(409).json({ error: { code: "use_complete", message: "수업 완료에서 판수를 적어 주세요" } });
    return true;
  };

  function mapRecordRpcError(res, code) {
    if (code === "not_saved") return fail(res, 503, "portal_unavailable");
    if (code === "already_recorded" || code === "already_done") return fail(res, 409, "already_recorded");
    if (code === "locked_month") return fail(res, 409, "locked_month");
    if (code === "not_found" || code === "booking_not_found") return fail(res, 404, "not_found");
    if (code === "scope_denied" || code === "not_yours") return fail(res, 403, "not_yours");
    return fail(res, 409, String(code));
  }

  app.post(`${BASE}/voice-drafts/:draftId/accept`, writeLimit, bodyOnly([]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.draftId);
    if (bookingId == null) return fail(res, 400, "invalid_body");
    const ctx = await loadDraftContext(bookingId);
    if (!ctx || !ctx.draft) return fail(res, 404, "not_found");
    if (ctx.slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (groupRefused(res, ctx)) return;
    if (ctx.draft.state === "done") return fail(res, 409, "already_recorded");
    if (ctx.draft.state !== "ready" || ctx.draft.draftGames == null) return fail(res, 409, "not_ready");
    if (await isLockedMonth(kstDate(ctx.slot.slot_start))) return fail(res, 409, "locked_month");

    const rec = await recordDraftBooking({
      ...ctx, games: ctx.draft.draftGames, action: "voice_draft.accept", reason: null, staff: req.staff,
    });
    if (rec.error) return mapRecordRpcError(res, rec.error);
    sendTrainer(res, rec);
  }));

  app.post(`${BASE}/voice-drafts/:draftId/fix`, writeLimit, bodyOnly(["games", "reason"]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.draftId);
    if (bookingId == null) return fail(res, 400, "invalid_body");
    const rawGames = req.body?.games;
    if (typeof rawGames !== "number" || !Number.isInteger(rawGames) || rawGames < FIX_GAMES_MIN || rawGames > FIX_GAMES_MAX) {
      return fail(res, 422, "bad_games");
    }
    let reason = null;
    if (req.body?.reason !== undefined) {
      if (typeof req.body.reason !== "string") return fail(res, 400, "invalid_body");
      reason = cleanText(req.body.reason);
      if (reason.length > REASON_MAX) return fail(res, 400, "invalid_body");
    }

    const ctx = await loadDraftContext(bookingId);
    if (!ctx || !ctx.draft) return fail(res, 404, "not_found");
    if (ctx.slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (groupRefused(res, ctx)) return;
    if (ctx.draft.state === "done") return fail(res, 409, "already_recorded");
    if (ctx.draft.state === "pending") return fail(res, 409, "not_ready");
    if (await isLockedMonth(kstDate(ctx.slot.slot_start))) return fail(res, 409, "locked_month");

    // §9.80.7: 트레이너 지각 감면은 [고치기]로 지울 수 없다 — 서버가 다시 뺀다
    const finalGames = Math.max(0, rawGames - Number(ctx.draft.lateWaiveGames || 0));
    const rec = await recordDraftBooking({
      ...ctx, games: finalGames, action: "voice_draft.fix", reason, staff: req.staff,
    });
    if (rec.error) return mapRecordRpcError(res, rec.error);
    sendTrainer(res, rec);
  }));

  app.post(`${BASE}/voice-drafts/:draftId/late-choice`, writeLimit, bodyOnly(["choice"]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.draftId);
    if (bookingId == null) return fail(res, 400, "invalid_body");
    const choice = req.body?.choice;
    if (choice !== "booked" && choice !== "extend") return fail(res, 400, "invalid_body");

    const ctx = await loadDraftContext(bookingId);
    if (!ctx || !ctx.draft) return fail(res, 404, "not_found");
    if (ctx.slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (ctx.draft.state === "done") return fail(res, 409, "already_recorded");

    await sbPatch("slot_bookings", `id=eq.${Number(bookingId)}`, { late_choice: choice });
    const updated = await loadDraftContext(bookingId);
    sendTrainer(res, updated.draft);
  }));

  app.post(`${BASE}/voice-drafts/:draftId/waive`, writeLimit, bodyOnly([]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.draftId);
    if (bookingId == null) return fail(res, 400, "invalid_body");

    const ctx = await loadDraftContext(bookingId);
    if (!ctx || !ctx.draft) return fail(res, 404, "not_found");
    if (ctx.slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (ctx.draft.state === "done") return fail(res, 409, "already_recorded");
    if (await isLockedMonth(kstDate(ctx.slot.slot_start))) return fail(res, 409, "locked_month");

    const atIso = new Date(now()).toISOString();
    await sbPatch("slot_bookings", `id=eq.${Number(bookingId)}`, {
      status: "cancelled",
      cancelled_at: atIso,
      waived_by: `staff:${req.staff.id}`,
      voice_draft_games: 0,
      voice_rule: "면제",
    });
    await sbPatch("slot_bookings", `span_head_id=eq.${Number(bookingId)}&status=in.(booked,pending_review,no_show)`, {
      status: "cancelled",
      cancelled_at: atIso,
    }).catch(() => {});
    await audit(req.staff, "voice_draft.waive", `slot_bookings:${bookingId}`, {
      waived_by: `staff:${req.staff.id}`, at: atIso, gamesRestored: Number(ctx.booking.games_held || 0),
    });
    if (Number(ctx.booking.games_held || 0) > 0) onGamesChanged?.([ctx.booking.student_id]);
    sendTrainer(res, { ok: true, games: 0 });
  }));

  // ════════════════ §9.83 예약 확인 · 못 하는 시간 ════════════════

  app.get(`${BASE}/pending-bookings`, readLimit, requireTrainer, wrap(async (req, res) => {
    const nowIso = new Date(now()).toISOString();
    const pendingRows = await sbSelect("slot_bookings",
      "select=id,slot_id,student_id,status,duration_min,confirm_state,created_at,span_head_id"
      + "&status=eq.booked&span_head_id=is.null&confirm_state=eq.pending&order=created_at.asc&limit=200");
    if (!pendingRows.length) return sendTrainer(res, []);

    const slotIds = [...new Set(pendingRows.map((b) => b.slot_id))];
    const slots = await sbSelect("trainer_slots",
      `select=id,trainer_id,slot_start,duration_min,lesson_type&id=in.(${slotIds.join(",")})&trainer_id=eq.${Number(req.staff.id)}&status=neq.cancelled`);
    const slotById = new Map(slots.map((s) => [s.id, s]));
    const mine = pendingRows.filter((b) => {
      const s = slotById.get(b.slot_id);
      return s && Date.parse(s.slot_start) >= Date.parse(nowIso) - DAY_MS;
    });
    if (!mine.length) return sendTrainer(res, []);

    const mineSlotIds = [...new Set(mine.map((b) => b.slot_id))];
    const studentIds = [...new Set(mine.map((b) => b.student_id))];
    const [students, allSlotBooks] = await Promise.all([
      sbSelect("students", `select=id,name&id=in.(${studentIds.join(",")})`),
      sbSelect("slot_bookings", `select=id,slot_id&slot_id=in.(${mineSlotIds.join(",")})&status=eq.booked&span_head_id=is.null`),
    ]);
    const stuById = new Map(students.map((s) => [s.id, s]));
    const joinedCount = new Map();
    for (const r of allSlotBooks) joinedCount.set(r.slot_id, (joinedCount.get(r.slot_id) || 0) + 1);

    const out = mine.map((b) => {
      const s = slotById.get(b.slot_id);
      const stu = stuById.get(b.student_id);
      const kind = mapBookingKind(s.lesson_type) || "personal";
      return {
        bookingId: opaqueId("booking", b.id),
        studentLabel: `#${stu?.id ?? b.student_id} ${stu?.name || "수강생"}`,
        startAt: new Date(Date.parse(s.slot_start)).toISOString(),
        durationMin: Number(b.duration_min || s.duration_min || 60),
        kind,
        autoConfirmAt: computeAutoConfirmAt(b.created_at, s.slot_start),
        joined: joinedCount.get(b.slot_id) || 1,
      };
    }).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));

    sendTrainer(res, out);
  }));

  app.post(`${BASE}/bookings/:id/confirm`, writeLimit, bodyOnly([]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.id);
    if (bookingId == null) return fail(res, 400, "invalid_body");

    const bRows = await sbSelect("slot_bookings",
      `select=id,slot_id,student_id,status,confirm_state,span_head_id&id=eq.${Number(bookingId)}&limit=1`);
    const b = bRows[0];
    if (!b || b.span_head_id != null) return fail(res, 404, "not_found");
    const slot = (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start&id=eq.${Number(b.slot_id)}&limit=1`))[0];
    if (!slot) return fail(res, 404, "not_found");
    if (slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (b.status === "cancelled") return fail(res, 409, "already_cancelled");
    if (b.status === "done" || b.confirm_state === "confirmed" || b.confirm_state === "auto") {
      return fail(res, 409, "already_confirmed");
    }

    const atIso = new Date(now()).toISOString();
    await sbPatch("slot_bookings", `id=eq.${Number(bookingId)}`, {
      confirm_state: "confirmed",
      confirmed_at: atIso,
      confirmed_by: `staff:${req.staff.id}`,
    });
    await sbPatch("slot_bookings", `span_head_id=eq.${Number(bookingId)}&status=eq.booked`, {
      confirm_state: "confirmed",
      confirmed_at: atIso,
      confirmed_by: `staff:${req.staff.id}`,
    }).catch(() => {});
    await audit(req.staff, "booking.confirm", `slot_bookings:${bookingId}`, {
      student_id: b.student_id, slot_start: slot.slot_start,
    });
    sendTrainer(res, { ok: true, confirmState: "confirmed" });
  }));

  app.post(`${BASE}/bookings/:id/decline`, writeLimit, bodyOnly(["reason"]), requireTrainer, wrap(async (req, res) => {
    const bookingId = readOpaqueId("booking", req.params.id);
    if (bookingId == null) return fail(res, 400, "invalid_body");
    let reason = null;
    if (req.body?.reason !== undefined) {
      if (typeof req.body.reason !== "string") return fail(res, 400, "invalid_body");
      reason = cleanText(req.body.reason);
      if (reason.length > REASON_MAX) return fail(res, 400, "invalid_body");
    }

    const bRows = await sbSelect("slot_bookings",
      `select=id,slot_id,student_id,status,games_held,span_head_id&id=eq.${Number(bookingId)}&limit=1`);
    const b = bRows[0];
    if (!b || b.span_head_id != null) return fail(res, 404, "not_found");
    const slot = (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,lesson_type&id=eq.${Number(b.slot_id)}&limit=1`))[0];
    if (!slot) return fail(res, 404, "not_found");
    if (slot.trainer_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (b.status === "cancelled") return fail(res, 409, "already_cancelled");
    if (b.status === "done") return fail(res, 409, "already_confirmed");

    const out = await sbRpc("trainer_cancel_booking", {
      p_trainer_id: slot.trainer_id,
      p_booking_id: Number(bookingId),
      p_late: null,
    });
    if (out?.error) {
      if (out.error === "already_cancelled") return fail(res, 409, "already_cancelled");
      if (out.error === "not_found" || out.error === "booking_not_found") return fail(res, 404, "not_found");
      if (out.error === "scope_denied" || out.error === "not_yours") return fail(res, 403, "not_yours");
      return fail(res, 409, String(out.error));
    }

    const refundedGames = Number(out?.gamesRestored ?? b.games_held ?? 0);
    await audit(req.staff, "booking.decline", `slot_bookings:${bookingId}`, {
      student_id: b.student_id, slot_start: slot.slot_start, reason, refundedGames,
    });
    if (refundedGames > 0) onGamesChanged?.([b.student_id]);
    sendTrainer(res, { ok: true, refundedGames });
  }));

  // 활성 예약 목록(트레이너의 특정 KST 날짜 구간 — 못 하는 시간 겹침 계산용)
  async function loadTrainerBookingsInWindow(staffId, fromYmd, toYmd) {
    const startIso = new Date(kstDayBounds(fromYmd).startMs).toISOString();
    const endIso = new Date(kstDayBounds(toYmd).endMs).toISOString();
    const slots = await sbSelect("trainer_slots",
      `select=id,slot_start,duration_min&trainer_id=eq.${Number(staffId)}&status=neq.cancelled`
      + `&slot_start=gte.${encodeURIComponent(startIso)}&slot_start=lt.${encodeURIComponent(endIso)}`);
    if (!slots.length) return [];
    const slotById = new Map(slots.map((s) => [s.id, s]));
    const books = await sbSelect("slot_bookings",
      `select=id,slot_id,duration_min&slot_id=in.(${slots.map((s) => s.id).join(",")})&status=eq.booked&span_head_id=is.null`);
    return books.map((b) => {
      const s = slotById.get(b.slot_id);
      return { slot_start: s.slot_start, duration_min: Number(b.duration_min || s.duration_min || 60) };
    });
  }

  function resolveStaffQuery(raw) {
    if (!raw) return null;
    const s = String(raw);
    return readOpaqueId("trainer", s) ?? readOpaqueId("staff", s);
  }

  app.get(`${BASE}/unavailability`, readLimit, requireTrainer, wrap(async (req, res) => {
    const today = kstDate(now());
    const from = isRealDate(req.query.from) ? req.query.from : today;
    const to = isRealDate(req.query.to) ? req.query.to : addDays(from, 27);
    if (to < from) return fail(res, 422, "bad_range");

    let targetStaffId = req.staff.id;
    if (req.query.staffId !== undefined && String(req.query.staffId).trim() !== "") {
      const resolved = resolveStaffQuery(req.query.staffId);
      if (resolved == null) return fail(res, 400, "invalid_body");
      if (resolved !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
      targetStaffId = resolved;
    }

    const [rows, bookings] = await Promise.all([
      sbSelect("staff_unavailability",
        `select=id,kind,on_date,weekday,start_min,end_min,valid_from,valid_to&staff_id=eq.${Number(targetStaffId)}&cancelled_at=is.null&order=id.asc`),
      loadTrainerBookingsInWindow(targetStaffId, from, to),
    ]);

    const filtered = rows.filter((r) => {
      if (r.kind === "once") return r.on_date >= from && r.on_date <= to;
      return dateRangesOverlap(r.valid_from || null, r.valid_to || null, from, to);
    });

    // §9.84.2-1: memo 는 응답에 싣지 않는다(정확히 9개 키)
    const out = filtered.map((r) => {
      const item = {
        id: opaqueId("unavail", r.id),
        kind: r.kind,
        onDate: r.kind === "once" ? (r.on_date || null) : null,
        weekday: r.kind === "weekly" ? Number(r.weekday) : null,
        startMin: Number(r.start_min),
        endMin: Number(r.end_min),
        validFrom: r.valid_from || null,
        validTo: r.valid_to || null,
      };
      return { ...item, overlaps: countBookingOverlaps(item, bookings) };
    });
    sendTrainer(res, out);
  }));

  const isHalfHourMin = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1440 && v % 30 === 0;

  // §9.84.2-1: POST /trainer/unavailability 는 memo 를 받지 않는다(bodyOnly 화이트리스트 7키)
  app.post(`${BASE}/unavailability`, writeLimit,
    bodyOnly(["kind", "onDate", "weekday", "startMin", "endMin", "validFrom", "validTo"]),
    requireTrainer, wrap(async (req, res) => {
      const b = req.body || {};
      if (b.kind !== "once" && b.kind !== "weekly") return fail(res, 400, "invalid_body");
      if (!isHalfHourMin(b.startMin) || !isHalfHourMin(b.endMin) || b.endMin <= b.startMin) {
        return fail(res, 422, "bad_range");
      }

      let onDate = null, weekday = null;
      if (b.kind === "once") {
        if ("weekday" in b && b.weekday !== undefined) return fail(res, 400, "invalid_body");
        if (!isRealDate(b.onDate)) return fail(res, 400, "invalid_body");
        onDate = b.onDate;
      } else {
        if ("onDate" in b && b.onDate !== undefined) return fail(res, 400, "invalid_body");
        if (typeof b.weekday !== "number" || !Number.isInteger(b.weekday) || b.weekday < 0 || b.weekday > 6) {
          return fail(res, 422, "bad_range");
        }
        weekday = b.weekday;
      }

      let validFrom = null, validTo = null;
      if (b.validFrom !== undefined) {
        if (!isRealDate(b.validFrom)) return fail(res, 400, "invalid_body");
        validFrom = b.validFrom;
      }
      if (b.validTo !== undefined) {
        if (!isRealDate(b.validTo)) return fail(res, 400, "invalid_body");
        validTo = b.validTo;
      }
      if (validFrom && validTo && validTo < validFrom) return fail(res, 422, "bad_range");

      const row = await sbInsert("staff_unavailability", {
        staff_id: req.staff.id,
        kind: b.kind,
        on_date: onDate,
        weekday,
        start_min: b.startMin,
        end_min: b.endMin,
        valid_from: validFrom,
        valid_to: validTo,
        created_by: `staff:${req.staff.id}`,
      });

      const today = kstDate(now());
      const winFrom = b.kind === "once" ? onDate : (validFrom && validFrom > today ? validFrom : today);
      const winTo = b.kind === "once" ? onDate : (validTo && validTo < addDays(winFrom, 27) ? validTo : addDays(winFrom, 27));
      const bookings = winTo >= winFrom ? await loadTrainerBookingsInWindow(req.staff.id, winFrom, winTo) : [];
      const overlaps = countBookingOverlaps({
        kind: b.kind, onDate, weekday, startMin: b.startMin, endMin: b.endMin, validFrom, validTo,
      }, bookings);

      sendTrainer(res, { id: opaqueId("unavail", row.id), overlaps });
    }));

  app.delete(`${BASE}/unavailability/:id`, writeLimit, requireTrainer, wrap(async (req, res) => {
    const id = readOpaqueId("unavail", req.params.id);
    if (id == null) return fail(res, 400, "invalid_body");
    const row = (await sbSelect("staff_unavailability",
      `select=id,staff_id,cancelled_at&id=eq.${Number(id)}&limit=1`))[0];
    if (!row) return fail(res, 404, "not_found");
    if (row.staff_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (row.cancelled_at != null) return fail(res, 409, "already_cancelled");

    await sbPatch("staff_unavailability", `id=eq.${Number(id)}&cancelled_at=is.null`, {
      cancelled_at: new Date(now()).toISOString(),
    });
    sendTrainer(res, { ok: true });
  }));

  // ════════════════ §9.84 그룹 정기 시간표 ════════════════

  app.get(`${BASE}/group-schedules`, readLimit, requireTrainer, wrap(async (req, res) => {
    const rows = await sbSelect("group_schedules",
      "select=id,weekday,start_min,duration_min,kind,capacity,valid_from,valid_to,cancelled_at"
      + `&staff_id=eq.${Number(req.staff.id)}&cancelled_at=is.null&order=weekday.asc,start_min.asc`);
    const today = kstDate(now());

    // §9.84.2-2: 정확히 10개 키(memo 없음 · cancelledAt: null)
    const out = rows.map((r) => ({
      id: opaqueId("schedule", r.id),
      weekday: Number(r.weekday),
      startMin: Number(r.start_min),
      durationMin: Number(r.duration_min),
      kind: r.kind,
      capacity: Number(r.capacity ?? 4),
      validFrom: r.valid_from,
      validTo: r.valid_to || null,
      nextSlots: nextSlotDates(r.valid_from, Number(r.weekday), r.valid_to || null, today),
      cancelledAt: null,
    }));
    sendTrainer(res, out);
  }));

  app.post(`${BASE}/group-schedules`, writeLimit,
    bodyOnly(["weekday", "startMin", "durationMin", "kind", "capacity", "validFrom", "validTo", "memo"]),
    requireTrainer, wrap(async (req, res) => {
      const b = req.body || {};
      if (typeof b.weekday !== "number" || !Number.isInteger(b.weekday) || b.weekday < 0 || b.weekday > 6) {
        return fail(res, 422, "bad_range");
      }
      // 앱이 새로 여는 것은 2 · 3시간(4시간은 두 줄 · §9.91.5 ⑦). 60 은 종전 앱을 위해 그대로 받는다
      if (![60, 120, 180].includes(b.durationMin)) return fail(res, 422, "bad_range");
      if (typeof b.startMin !== "number" || !Number.isInteger(b.startMin) || b.startMin < 0 || b.startMin >= 1440
        || b.startMin % 30 !== 0 || b.startMin + b.durationMin > 1440) {
        return fail(res, 422, "bad_range");
      }
      if (b.kind !== "group_join" && b.kind !== "group_watch") return fail(res, 400, "invalid_body");
      const capacity = b.capacity === undefined ? 4 : b.capacity;
      if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 1 || capacity > 4) {
        return fail(res, 422, "bad_range");
      }
      if (!isRealDate(b.validFrom)) return fail(res, 400, "invalid_body");
      let validTo = null;
      if (b.validTo !== undefined) {
        if (!isRealDate(b.validTo)) return fail(res, 400, "invalid_body");
        validTo = b.validTo;
      }
      if (validTo && validTo < b.validFrom) return fail(res, 422, "bad_range");
      let memo = null;
      if (b.memo !== undefined) {
        if (typeof b.memo !== "string") return fail(res, 400, "invalid_body");
        memo = cleanText(b.memo);
        if (memo.length > MEMO_MAX) return fail(res, 400, "invalid_body");
      }

      const endMin = b.startMin + b.durationMin;
      const today = kstDate(now());
      const nextSlots = nextSlotDates(b.validFrom, b.weekday, validTo, today);

      // 1) 같은 트레이너 다른 활성 정기 시간표와 겹침 검사
      const existing = await sbSelect("group_schedules",
        `select=id,weekday,start_min,duration_min,valid_from,valid_to&staff_id=eq.${Number(req.staff.id)}&cancelled_at=is.null&weekday=eq.${b.weekday}`);
      for (const ex of existing) {
        if (!dateRangesOverlap(b.validFrom, validTo, ex.valid_from, ex.valid_to || null)) continue;
        const exStart = Number(ex.start_min), exEnd = exStart + Number(ex.duration_min);
        if (b.startMin < exEnd && exStart < endMin) return fail(res, 409, "overlap");
      }

      // 2) 못 하는 시간(§9.83)과 겹침 검사(표가 있을 때만)
      try {
        const unavails = await sbSelect("staff_unavailability",
          `select=kind,on_date,weekday,start_min,end_min,valid_from,valid_to&staff_id=eq.${Number(req.staff.id)}&cancelled_at=is.null`);
        for (const u of unavails) {
          const uStart = Number(u.start_min), uEnd = Number(u.end_min);
          if (!(b.startMin < uEnd && uStart < endMin)) continue;
          if (u.kind === "weekly" && Number(u.weekday) === b.weekday
            && dateRangesOverlap(b.validFrom, validTo, u.valid_from || null, u.valid_to || null)) {
            return fail(res, 409, "overlap");
          }
          if (u.kind === "once" && nextSlots.includes(u.on_date)) {
            return fail(res, 409, "overlap");
          }
        }
      } catch (e) {
        if (!isSchemaMissingError(e)) throw e;
      }

      // 3) 앞으로 2주 기존 열린/닫힌 칸(trainer_slots)과 겹침 검사
      if (nextSlots.length) {
        const rangeStartIso = new Date(kstDayBounds(nextSlots[0]).startMs).toISOString();
        const rangeEndIso = new Date(kstDayBounds(nextSlots[nextSlots.length - 1]).endMs).toISOString();
        const slots = await sbSelect("trainer_slots",
          `select=id,slot_start,duration_min&trainer_id=eq.${Number(req.staff.id)}&status=neq.cancelled`
          + `&slot_start=gte.${encodeURIComponent(rangeStartIso)}&slot_start=lt.${encodeURIComponent(rangeEndIso)}`);
        for (const s of slots) {
          const sDate = kstDate(s.slot_start);
          if (!nextSlots.includes(sDate)) continue;
          const sStart = kstMinOfDay(s.slot_start);
          const sEnd = sStart + Number(s.duration_min || 30);
          if (b.startMin < sEnd && sStart < endMin) return fail(res, 409, "overlap");
        }
      }

      const row = await sbInsert("group_schedules", {
        staff_id: req.staff.id,
        weekday: b.weekday,
        start_min: b.startMin,
        duration_min: b.durationMin,
        kind: b.kind,
        capacity,
        valid_from: b.validFrom,
        valid_to: validTo,
        memo: memo || null,
        created_by: `staff:${req.staff.id}`,
      });

      sendTrainer(res, { id: opaqueId("schedule", row.id), nextSlots });
    }));

  app.delete(`${BASE}/group-schedules/:id`, writeLimit, requireTrainer, wrap(async (req, res) => {
    const id = readOpaqueId("schedule", req.params.id);
    if (id == null) return fail(res, 400, "invalid_body");
    const row = (await sbSelect("group_schedules",
      `select=id,staff_id,cancelled_at&id=eq.${Number(id)}&limit=1`))[0];
    if (!row) return fail(res, 404, "not_found");
    if (row.staff_id !== req.staff.id && req.staff.role !== "owner") return fail(res, 403, "not_yours");
    if (row.cancelled_at != null) return fail(res, 409, "already_cancelled");

    const nowIso = new Date(now()).toISOString();
    await sbPatch("group_schedules", `id=eq.${Number(id)}&cancelled_at=is.null`, { cancelled_at: nowIso });

    // 앞으로 생성된 빈 칸은 닫고, 이미 예약이 들어온 칸은 그대로 남긴다(§9.84 · §9.84.2-2)
    let keptSlots = 0;
    try {
      const futureSlots = await sbSelect("trainer_slots",
        `select=id&schedule_id=eq.${Number(id)}&status=neq.cancelled&slot_start=gte.${encodeURIComponent(nowIso)}`);
      if (futureSlots.length) {
        const fIds = futureSlots.map((s) => s.id);
        const books = await sbSelect("slot_bookings",
          `select=slot_id&slot_id=in.(${fIds.join(",")})&status=eq.booked&span_head_id=is.null`);
        const bookedSlotIds = new Set(books.map((b) => b.slot_id));
        const emptySlotIds = fIds.filter((sid) => !bookedSlotIds.has(sid));
        keptSlots = bookedSlotIds.size;
        if (emptySlotIds.length) {
          await sbPatch("trainer_slots", `id=in.(${emptySlotIds.join(",")})&status=neq.cancelled`, { status: "cancelled" });
        }
      }
    } catch (e) {
      if (!isSchemaMissingError(e)) throw e;
    }

    sendTrainer(res, { ok: true, id: opaqueId("schedule", id), keptSlots });
  }));
}

module.exports = {
  mountTrainerAutomation,
  computeVoiceDraft,
  computeAutoConfirmAt,
  countBookingOverlaps,
  nextSlotDates,
  mergeIntervals,
  intersectIntervals,
  isSchemaMissingError,
  mapBookingKind,
  mapVoiceKind,
  kstDate,
  kstMinOfDay,
  weekdayOf,
};
