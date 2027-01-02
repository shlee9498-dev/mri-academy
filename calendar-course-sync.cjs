"use strict";
// ═══════════════ 구글 캘린더 ↔ 원장 직강 10분 실시간 자동 동기화 (Item #139) ═══════════════
//   구글 캘린더의 완료된 원장 직강 일정을 10분마다 읽어 course_sessions · course_attendance 에 멱등 반영한다.
//
//   POST /api/jarvis/calendar-sync[?dryRun=1&lookbackHours=24]
//     — 오너 JWT(reqOwner) 또는 x-admin-key(OWNER_API_KEY) 인증 · 수동/관리자 멱등 동기화 실행
//     — 응답: { ok, dryRun, enabled, scanned, matched, createdSessions, recordedAttendance, skipped, unmatchedEvents, ... }
//
//   안전선(ZERO duplicate deductions · SAFE-BY-DEFAULT):
//     1) 완료된 일정만 반영: event.end <= now - 10분 AND event.end >= now - 24시간(미래 · 진행 중 · 10분 미만 경과 일정 제외)
//     2) 비수업 · 무료 · 상담 · 취소 · 종일 일정 제외(테슬라 · 회의 · 원천세 · 카드값 · 킬내기 · 1:1 상담 · 레벨 테스트 · 개인 레슨 등)
//     3) 3중 중복 차단:
//        - ops_state 'calendar_course_sync:state' 처리 이력(calendar_event_id · 30일 보관)
//        - 같은 KST 날짜의 기존 course_sessions(±90분 이내 또는 memo 의 cal:<eventId> 태그) 재사용
//        - 같은 session_id+course_id 또는 같은 KST 날짜의 기존 course_attendance(status=done) 존재 시 즉시 건너뜀
//     4) 정산 잠긴 달(period_locks)은 건너뜀 · 테스트 계정 제외 · 캘린더/DB 키 없거나 kill-switch 시 안전한 no-op
//     5) 반 수업(초급반 · 중급반 · 심화반)은 앱 정본 RPC(record_course_attendance · p_same_day_ok=false) 호출,
//        개인강의 · 기타 직강은 course_sessions + course_attendance(unique session_id, course_id)로 멱등 기록
//     6) 1시간 칸(정원 2명 이상, 1시간 이하)과 시간이 겹치는 일정은 자동으로 적지 않는다. 일정만 보고는 누가 몇 칸을 들었는지 알 수 없고,
//        칸마다 적어야 「같은 날 세 시간까지 1회」가 맞게 세어진다. 그날 1시간 칸이 모두 끝난 뒤 안 적힌 것이 있으면 원장에게 DM 한 통을 보낸다.
//        일정 하나가 1시간 칸과 긴 칸을 함께 덮으면 긴 칸 출석도 따로 본다. 겹치지 않는 1시간 칸의 기록은 다른 수업으로 본다.
//        3시간 칸 수업과 칸 없는 긴 수업은 전과 똑같이 적는다
//   DDL 없음 · 새 env 없음(기존 GOOGLE_CALENDAR_ID · GOOGLE_CALENDAR_SA · OWNER_API_KEY 재사용 ·
//   선택 kill-switch: CALENDAR_COURSE_SYNC_DISABLED=1 또는 ops_state 'calendar_course_sync:config' { enabled: false })
// ═════════════════════════════════════════════════════════════════════════════════════════════

const crypto = require("node:crypto");
const { isTestStudent } = require("./test-accounts.cjs");
const { pickCourse, CLASS_LEVELS } = require("./course-progress.cjs");
const { coursePass } = require("./course-pass.cjs");

const ENDPOINT = "/api/jarvis/calendar-sync";
const STATE_KEY = "calendar_course_sync:state";
const CONFIG_KEY = "calendar_course_sync:config";
const INTERVAL_MS = 10 * 60_000;          // 10분 주기 자동 동기화
const GRACE_AFTER_END_MS = 10 * 60_000;   // 종료 후 10분 경과한 일정만 완료로 간주
const DEFAULT_LOOKBACK_HOURS = 24;
const MAX_LOOKBACK_HOURS = 168;           // 수동 실행 최대 7일
const DEDUP_TIME_TOLERANCE_MIN = 90;      // 같은 날 ±90분 이내 기존 회차와 동일 회차로 판정
const KEEP_STATE_MS = 30 * 86400_000;     // ops_state 처리 이력 30일 보관
const KST_MS = 9 * 3600_000;
const VALID_RPC_DURATIONS = Object.freeze([30, 60, 90, 120, 150, 180]);
const CLASS_LEVEL_SET = new Set(CLASS_LEVELS);

// 명시적 원장 직강 키워드(공백 제거 소문자 비교)
const DIRECT_COURSE_KEYWORDS = Object.freeze([
  "직강",
  "오더강의",
  "이무리직강",
  "원장직강",
  "개인강의",
  "초급반",
  "중급반",
  "심화반",
  "직강보강",
]);

// 취소/휴강/노쇼 표시
const CANCEL_KEYWORDS = Object.freeze([
  "[취소]",
  "(취소)",
  "취소",
  "휴강",
  "노쇼",
  "캔슬",
  "연기됨",
]);

// 비수업 · 개인일정 · 세무 · 무료 · 상담 · 일반 레슨 제외 키워드(공백 제거 소문자 비교)
const EXCLUDE_KEYWORDS = Object.freeze([
  "테슬라",
  "회의",
  "미팅",
  "원천세",
  "부가세",
  "종합소득세",
  "종소세",
  "세금",
  "카드값",
  "납부",
  "정산",
  "월세",
  "관리비",
  "보험",
  "병원",
  "치과",
  "한의원",
  "약국",
  "운동",
  "헬스",
  "식사",
  "저녁약속",
  "점심약속",
  "술약속",
  "가족",
  "여행",
  "휴가",
  "연차",
  "개인일정",
  "휴방",
  "킬내기",
  "내전",
  "대회",
  "g드컵",
  "gdcup",
  "스크림",
  "합방",
  "촬영",
  "편집",
  "썸네일",
  "업로드",
  "상담",
  "레벨테스트",
  "레테",
  "진단",
  "무료",
  "체험",
  "면접",
  "오티",
  "개인레슨",
  "그룹레슨",
  "관전형",
  "참여형",
  "트레이너레슨",
]);

// 짧은 영문 제외 토큰 — 단어 경계로만 매칭(학생 닉네임 부분 일치 오탐 방지)
const EXCLUDE_ASCII_TOKENS = new Set(["pt", "ot", "meeting", "tax", "tesla"]);

// 2글자 한국어 이름 뒤에 공백 없이 붙을 수 있는 수업 접미사
const KO_NAME_SUFFIXES = ["직강", "강의", "수업", "님", "회차", "보강", "반", "학생"];

// ═══════════════ 시각 · 문자열 유틸 (순수) ═══════════════
const kstDate = (ms) => new Date(ms + KST_MS).toISOString().slice(0, 10);
const kstHHMM = (ms) => new Date(ms + KST_MS).toISOString().slice(11, 16);
const normNFC = (s) => String(s ?? "").normalize("NFC").trim();
const compactLower = (s) => normNFC(s).toLowerCase().replace(/\s+/g, "");
const isHangulChar = (ch) => !!ch && ch >= "\uAC00" && ch <= "\uD7A3";
const isAsciiAlphaNum = (ch) => !!ch && ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9"));

function hhmmToMin(s) {
  if (typeof s !== "string") return null;
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return h * 60 + mi;
}

function snapDurationMin(rawMin) {
  const n = Number(rawMin);
  if (!Number.isFinite(n) || n <= 0) return 180;
  if (n <= VALID_RPC_DURATIONS[0]) return VALID_RPC_DURATIONS[0];
  const max = VALID_RPC_DURATIONS[VALID_RPC_DURATIONS.length - 1];
  if (n >= max) return max;
  let best = VALID_RPC_DURATIONS[0];
  let bestDiff = Math.abs(n - best);
  for (const cand of VALID_RPC_DURATIONS) {
    const diff = Math.abs(n - cand);
    if (diff < bestDiff) { best = cand; bestDiff = diff; }
  }
  return best;
}

function calTag(eventId) {
  const id = String(eventId || "").trim().replace(/\s+/g, "");
  return id ? `cal:${id}` : "";
}

function hasCalTag(memo, eventId) {
  const tag = calTag(eventId);
  if (!tag || typeof memo !== "string" || !memo) return false;
  const tokens = memo.split(/[\s,;|]+/).filter(Boolean);
  return tokens.includes(tag);
}

function appendCalTag(memo, eventId) {
  const tag = calTag(eventId);
  if (!tag) return memo || null;
  if (hasCalTag(memo, eventId)) return memo;
  const cur = String(memo || "").trim();
  return cur ? `${cur} ${tag}` : tag;
}

function timingSafeKeyMatch(provided, expected) {
  const a = Buffer.from(String(provided || ""));
  const b = Buffer.from(String(expected || ""));
  if (!a.length || !b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isDisabledByEnv(env = process.env) {
  const d = String(env?.CALENDAR_COURSE_SYNC_DISABLED || "").trim().toLowerCase();
  if (d === "1" || d === "true" || d === "yes") return true;
  const e = String(env?.CALENDAR_COURSE_SYNC || "").trim().toLowerCase();
  if (e === "0" || e === "false" || e === "off") return true;
  return false;
}

// ═══════════════ 일정 분류 · 수강생 매칭 (순수) ═══════════════
function hasAsciiToken(lowerText, tokenSet) {
  const tokens = lowerText.split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.some((t) => tokenSet.has(t));
}

function textMatchesIdentifier(text, rawIdent) {
  const ident = normNFC(rawIdent).toLowerCase();
  if (!ident || ident.length < 2) return false;
  const lower = normNFC(text).toLowerCase();
  if (!lower) return false;

  // 순수 ASCII 식별자(디코 닉 · 배그 닉) — 영숫자 경계 확인으로 부분 오탐 차단
  if (/^[a-z0-9._-]+$/.test(ident)) {
    let idx = lower.indexOf(ident);
    while (idx !== -1) {
      const before = idx > 0 ? lower[idx - 1] : "";
      const after = idx + ident.length < lower.length ? lower[idx + ident.length] : "";
      if (!isAsciiAlphaNum(before) && !isAsciiAlphaNum(after)) return true;
      idx = lower.indexOf(ident, idx + 1);
    }
    return false;
  }

  // 공백 없는 한글/혼합 식별자
  const identCompact = ident.replace(/\s+/g, "");
  if (identCompact.length < 2) return false;

  // 3글자 이상 한글/혼합 이름은 공백 제거 포함 허용("김철수직강", "이무리 직강 - 김철수" 등)
  if (identCompact.length >= 3) {
    return lower.replace(/\s+/g, "").includes(identCompact);
  }

  // 2글자 한글 이름 — 앞뒤가 다른 한글로 이어지면 오탐(예: "민수" in "국민수업")
  // 단, 뒤에 수업 관련 접미사("철수직강", "철수님", "철수수업")가 붙은 경우는 허용
  let idx = lower.indexOf(identCompact);
  while (idx !== -1) {
    const before = idx > 0 ? lower[idx - 1] : "";
    const afterPos = idx + identCompact.length;
    const after = afterPos < lower.length ? lower[afterPos] : "";
    const beforeOk = !isHangulChar(before);
    const afterOk = !isHangulChar(after) || KO_NAME_SUFFIXES.some((suf) => lower.startsWith(suf, afterPos));
    if (beforeOk && afterOk) return true;
    idx = lower.indexOf(identCompact, idx + 1);
  }
  return false;
}

function detectCourseLevel(compactSummary) {
  if (compactSummary.includes("초급반")) return "초급반";
  if (compactSummary.includes("중급반")) return "중급반";
  if (compactSummary.includes("심화반")) return "심화반";
  return null;
}

function pickBestCourseForStudent(courses, detectedLevel) {
  const active = (courses || []).filter((c) => c && c.status === "active");
  if (!active.length) return null;
  // 1) 반 수업(초급반·중급반·심화반)은 course-progress.cjs 의 pickCourse 규칙 그대로 사용
  const asProgress = active.map((c) => ({
    id: c.id,
    level: c.level,
    status: c.status,
    startedOn: c.started_on || c.startedOn || "",
    remainingUnits: c.remainingUnits ?? null,
    sessionMinutes: c.session_minutes ?? c.sessionMinutes ?? null,
  }));
  const classPick = pickCourse(asProgress, detectedLevel || null);
  if (classPick) return classPick;
  // 2) 명시 반이 잡혔는데 그 반이 없으면 다른 반/개인강의로 폴백(반 지정이 없는 경우만)
  if (detectedLevel) {
    const fallbackClass = pickCourse(asProgress, null);
    if (fallbackClass) return fallbackClass;
  }
  // 3) 개인강의 · 기타 직강
  const sorted = [...asProgress].sort((a, b) => String(a.startedOn).localeCompare(String(b.startedOn)));
  const withRem = sorted.filter((c) => c.remainingUnits == null || Number(c.remainingUnits) > 0);
  return withRem[0] || sorted[sorted.length - 1] || null;
}

function matchStudentsInText(text, activeStudentCourses, detectedLevel) {
  const matches = [];
  const seen = new Set();
  for (const entry of activeStudentCourses || []) {
    if (!entry || isTestStudent(entry.studentId) || seen.has(entry.studentId)) continue;
    const candidates = [
      ["name", entry.name],
      ["discord_nick", entry.discordNick],
      ["pubg_name", entry.pubgName],
    ];
    let matchedBy = null;
    for (const [field, val] of candidates) {
      if (val && textMatchesIdentifier(text, val)) {
        matchedBy = field;
        break;
      }
    }
    if (!matchedBy) continue;
    const course = pickBestCourseForStudent(entry.courses, detectedLevel);
    if (!course) continue;
    seen.add(entry.studentId);
    matches.push({
      studentId: Number(entry.studentId),
      courseId: Number(course.id),
      courseLevel: course.level,
      matchedBy,
    });
  }
  return matches;
}

function classifyCalendarEvent(ev, activeStudentCourses) {
  if (!ev || typeof ev !== "object") return { kind: "excluded", reason: "invalid_event" };
  if (ev.status === "cancelled") return { kind: "excluded", reason: "cancelled" };

  const summary = normNFC(ev.summary);
  const compact = compactLower(summary);
  const lower = summary.toLowerCase();

  if (!compact || compact === "(제목없음)") return { kind: "ignored", reason: "empty_summary" };
  if (CANCEL_KEYWORDS.some((kw) => compact.includes(kw))) {
    return { kind: "excluded", reason: "cancelled" };
  }
  if (EXCLUDE_KEYWORDS.some((kw) => compact.includes(kw)) || hasAsciiToken(lower, EXCLUDE_ASCII_TOKENS)) {
    return { kind: "excluded", reason: "non_lesson" };
  }

  const hasDirectKeyword = DIRECT_COURSE_KEYWORDS.some((kw) => compact.includes(kw));
  const detectedLevel = detectCourseLevel(compact);

  let matches = matchStudentsInText(summary, activeStudentCourses, detectedLevel);
  if (!matches.length && hasDirectKeyword && ev.description) {
    matches = matchStudentsInText(String(ev.description), activeStudentCourses, detectedLevel);
  }

  if (matches.length > 0) {
    return { kind: "matched", hasDirectKeyword, detectedLevel, matches };
  }
  if (hasDirectKeyword) {
    return { kind: "unmatched", hasDirectKeyword: true, detectedLevel, reason: "no_active_student_match" };
  }
  return { kind: "ignored", reason: "not_direct_course" };
}

// ═══════════════ 중복 판정 (순수) ═══════════════
function findMatchingSession(sessionsOnDate, eventStartMin, eventId) {
  const live = (sessionsOnDate || []).filter((s) => s && s.status !== "cancelled");
  if (!live.length) return null;

  // 1) memo 에 같은 calendar_event_id 태그가 있으면 최우선 재사용
  if (eventId) {
    const byTag = live.find((s) => hasCalTag(s.memo, eventId));
    if (byTag) return byTag;
  }

  // 2) 같은 KST 날짜에서 시작 시각이 ±90분 이내인 기존 회차(가장 가까운 것)
  let best = null;
  let bestDiff = Infinity;
  for (const s of live) {
    const sMin = hhmmToMin(s.start_time);
    if (sMin === null) {
      // 시각이 비어 있는 같은 날 회차도 중복 후보로 인정(시각 있는 근접 회차보다 후순위)
      if (best === null) { best = s; bestDiff = DEDUP_TIME_TOLERANCE_MIN + 1; }
      continue;
    }
    const diff = Math.abs(sMin - eventStartMin);
    if (diff <= DEDUP_TIME_TOLERANCE_MIN && diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}

function isAlreadyAttended({ studentId, courseId, heldOn, matchedSessionId, doneAttendance, sessionById, courseStudentMap }) {
  for (const a of doneAttendance || []) {
    if (!a || a.status !== "done") continue;
    // 같은 session_id + 같은 course_id
    if (matchedSessionId != null && Number(a.session_id) === Number(matchedSessionId) && Number(a.course_id) === Number(courseId)) {
      return true;
    }
    // 같은 KST 날짜의 취소되지 않은 회차에 이미 출석(같은 강의 또는 같은 학생의 다른 직강)
    const ses = sessionById.get(Number(a.session_id));
    if (!ses || ses.status === "cancelled" || ses.held_on !== heldOn) continue;
    if (Number(a.course_id) === Number(courseId)) return true;
    const ownerStudentId = courseStudentMap.get(Number(a.course_id));
    if (ownerStudentId != null && Number(ownerStudentId) === Number(studentId)) return true;
  }
  return false;
}

// ── 1시간 칸 ── DB 가 「같은 날 세 시간까지 1회」로 묶는 칸과 같은 조건이다(course_day_bundle_: 정원 2명 이상 · 1시간 이하)
const isHourSlot = (s) => Boolean(s) && Number(s.capacity) > 1 && Number(s.duration_min) > 0 && Number(s.duration_min) <= 60;
const slotEndOf = (s) => Date.parse(s.slot_start) + Number(s.duration_min || 0) * 60_000;

// 같은 날 시작 시각이 ±90분 이내인 가장 가까운 직강 칸
function nearestSlot(slots, heldOn, startMs) {
  let slot = null;
  let bestDiff = Infinity;
  for (const s of slots || []) {
    const sMs = Date.parse(s.slot_start);
    if (!Number.isFinite(sMs) || kstDate(sMs) !== heldOn) continue;
    const diffMin = Math.abs(sMs - startMs) / 60_000;
    if (diffMin <= DEDUP_TIME_TOLERANCE_MIN && diffMin < bestDiff) {
      slot = s;
      bestDiff = diffMin;
    }
  }
  return slot;
}

// 이 일정과 시간이 겹치는 칸들. 일정이나 칸의 절반 넘게 겹치는 것이 있으면 그것만 본다
// (긴 수업 일정을 10분 일찍 적어 두어 앞 칸에 살짝 걸친 것은 그 칸 수업이 아니다)
function coverOf(slots, startMs, endMs) {
  const over = (slots || [])
    .map((s) => {
      const from = Date.parse(s.slot_start), to = slotEndOf(s);
      return { s, len: to - from, both: Math.min(endMs, to) - Math.max(startMs, from) };
    })
    .filter((x) => x.both > 0);
  const main = over.filter((x) => x.both * 2 >= Math.min(endMs - startMs, x.len));
  return (main.length ? main : over).map((x) => x.s);
}

// 일정 안에서 어느 칸에도 안 걸리는 1시간 이상의 틈이 시작하는 시각들
function gapsOf(slots, startMs, endMs) {
  const gaps = [];
  let from = startMs;
  for (const s of [...(slots || []), { slot_start: new Date(endMs).toISOString() }].sort((a, b) => Date.parse(a.slot_start) - Date.parse(b.slot_start))) {
    const at = Math.min(Date.parse(s.slot_start), endMs);
    if (at - from >= 60 * 60_000) gaps.push(from);
    from = Math.max(from, slotEndOf(s));
  }
  return gaps;
}

// 칸마다 제 날짜로 적는다 — 밤 12시를 넘는 수업은 뒤 칸이 다음 날이다
function whenText(startsMs) {
  const byDay = new Map();
  for (const ms of [...new Set(startsMs)].sort((a, b) => a - b)) {
    const day = kstDate(ms);
    byDay.set(day, [...(byDay.get(day) || []), kstHHMM(ms)]);
  }
  return [...byDay].map(([day, times]) => {
    const [, m, d] = day.split("-").map(Number);
    return `${m}월 ${d}일 ${times.join(", ")}`;
  }).join(", ");
}

function hourSlotText(startsMs, gapsMs = []) {
  return `**직강 출석을 적어줘: ${whenText([...startsMs, ...gapsMs])}**\n`
    + "· 1시간 칸이 있는 날이라 자동으로 적지 않았어\n"
    + "· 트레이너 앱에서 칸마다 온 사람을 골라 적어줘. 전에 산 회차는 같은 날 1시간 칸 세 개까지 1회야"
    + (gapsMs.length ? `\n· ${whenText(gapsMs)}에는 열린 칸이 없어. 수업을 했으면 그 시간도 적어줘` : "");
}

function pruneProcessedEvents(map, nowMs) {
  const out = {};
  if (!map || typeof map !== "object") return out;
  for (const [k, v] of Object.entries(map)) {
    const at = Date.parse(v?.at || "");
    if (Number.isFinite(at) && nowMs - at <= KEEP_STATE_MS) out[k] = v;
  }
  return out;
}

// ═══════════════ 동기화 엔진 ═══════════════
function createCalendarCourseSync(deps) {
  const { sbSelect, sbInsert, sbPatch, sbRpc } = deps;
  const pass = coursePass({ sbSelect, sbRpc });
  const getCalendar = () => (typeof deps.calendar === "function" ? deps.calendar() : deps.calendar) || null;
  const stateGet = typeof deps.stateGet === "function" ? deps.stateGet : async () => null;
  const stateSet = typeof deps.stateSet === "function" ? deps.stateSet : async () => {};
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const env = typeof deps.env === "function" ? deps.env : () => process.env;
  const log = deps.log || console;
  const ownerDM = typeof deps.ownerDM === "function" ? deps.ownerDM : async () => false;      // 보냈으면 true
  const supabaseReady = typeof deps.supabaseReady === "function"
    ? deps.supabaseReady
    : () => Boolean(env().SUPABASE_URL && env().SUPABASE_SERVICE_ROLE_KEY);

  // 원장에게 이미 알린 일정. 처리 이력을 저장하지 못해도 10분마다 또 알리지 않게 서버가 켜져 있는 동안 기억한다
  let told = {};

  // 동시 실행 방지 직렬화 큐(자동 틱 + 수동 호출 겹침 차단)
  let queue = Promise.resolve();
  const serial = (fn) => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => {});
    return p;
  };

  async function runSync({ dryRun = false, lookbackHours = DEFAULT_LOOKBACK_HOURS, source = "tick", ignoreOpsKillSwitch = false } = {}) {
    const baseResult = {
      ok: true,
      dryRun: Boolean(dryRun),
      enabled: true,
      scanned: 0,
      matched: 0,
      createdSessions: 0,
      recordedAttendance: 0,
      skipped: 0,
      unmatchedEvents: [],
    };

    const currentEnv = env();
    if (isDisabledByEnv(currentEnv)) {
      return { ...baseResult, enabled: false, reason: "env_disabled" };
    }
    const cal = getCalendar();
    if (!cal || typeof cal.list !== "function") {
      return { ...baseResult, enabled: false, reason: "calendar_unavailable" };
    }
    if (!supabaseReady()) {
      return { ...baseResult, enabled: false, reason: "supabase_unavailable" };
    }

    if (!ignoreOpsKillSwitch) {
      let cfg = null;
      try { cfg = await stateGet(CONFIG_KEY); } catch (_) { cfg = null; }
      if (cfg && typeof cfg === "object" && cfg.enabled === false) {
        return { ...baseResult, enabled: false, reason: "ops_state_disabled" };
      }
    }

    const nowMs = now();
    const hours = Number.isFinite(Number(lookbackHours))
      ? Math.max(1, Math.min(MAX_LOOKBACK_HOURS, Math.floor(Number(lookbackHours))))
      : DEFAULT_LOOKBACK_HOURS;
    const lookbackMs = hours * 3600_000;
    const windowStartMs = nowMs - lookbackMs;
    const cutoffEndMs = nowMs - GRACE_AFTER_END_MS;

    // 1) 구글 캘린더 일정 조회(시작이 windowStart 이전이어도 종료가 windowStart 이후일 수 있어 4시간 여유)
    const timeMin = new Date(windowStartMs - 4 * 3600_000).toISOString();
    const timeMax = new Date(nowMs + 2 * 3600_000).toISOString();
    const rawEvents = await cal.list(timeMin, timeMax);
    const events = Array.isArray(rawEvents) ? rawEvents : [];

    // 2) 오너 · 활성 직강 · 수강생 · 정산 잠금 · 처리 이력 읽기
    const [staffRows, activeCourses, rawState, lockRows] = await Promise.all([
      sbSelect("staff", "select=id,name,role,active,discord_id&role=eq.owner"),
      sbSelect("courses", "select=id,student_id,level,scheme,session_minutes,units_total,confirmed_units,started_on,status,trainer_id&status=eq.active"),
      stateGet(STATE_KEY).catch(() => null),
      sbSelect("period_locks", "select=period&released_at=is.null").catch(() => []),
    ]);
    const owner = (staffRows || []).find((r) => r.active !== false) || null;
    if (!owner) {
      return { ...baseResult, ok: false, reason: "owner_missing" };
    }

    const lockedPeriods = new Set((lockRows || []).map((r) => r.period));
    const prevProcessed = pruneProcessedEvents(rawState?.processedEvents, nowMs);
    told = pruneProcessedEvents(told, nowMs);
    for (const [id, v] of Object.entries(told)) if (!prevProcessed[id]) prevProcessed[id] = v;
    const nextProcessed = { ...prevProcessed };
    let stateDirty = JSON.stringify(prevProcessed) !== JSON.stringify(rawState?.processedEvents || {});

    const courseList = Array.isArray(activeCourses) ? activeCourses : [];
    const activeStudentIds = [...new Set(courseList.map((c) => Number(c.student_id)).filter((id) => Number.isInteger(id) && id > 0 && !isTestStudent(id)))];

    let studentRows = [];
    for (let i = 0; i < activeStudentIds.length; i += 150) {
      const chunk = activeStudentIds.slice(i, i + 150);
      studentRows = studentRows.concat(await sbSelect(
        "students",
        `select=id,name,pubg_name,discord_nick,discord_id,merged_into&id=in.(${chunk.join(",")})`,
      ));
    }

    const coursesByStudent = new Map();
    const courseStudentMap = new Map();
    for (const c of courseList) {
      const sid = Number(c.student_id);
      if (isTestStudent(sid)) continue;
      courseStudentMap.set(Number(c.id), sid);
      if (!coursesByStudent.has(sid)) coursesByStudent.set(sid, []);
      coursesByStudent.get(sid).push(c);
    }

    const activeStudentCourses = (studentRows || [])
      .filter((s) => s && s.merged_into == null && !isTestStudent(s.id))
      .map((s) => ({
        studentId: Number(s.id),
        name: s.name || null,
        pubgName: s.pubg_name || null,
        discordNick: s.discord_nick || null,
        discordId: s.discord_id || null,
        courses: coursesByStudent.get(Number(s.id)) || [],
      }))
      .filter((entry) => entry.courses.length > 0);

    // 3) 1차 스캔: 시간 창 · 완료 판정 · 이벤트 분류
    const candidates = [];
    const neededDates = new Set();
    const unmatchedEvents = [];
    const details = [];
    let scanned = 0;
    let matched = 0;
    let skipped = 0;

    for (const ev of events) {
      scanned++;
      if (!ev || ev.allDay) {
        skipped++;
        continue;
      }
      const startMs = Date.parse(ev.startAt);
      const endMs = Date.parse(ev.endAt);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        skipped++;
        continue;
      }
      // 완료된 일정만 반영: end <= now - 10분 AND end >= now - lookbackHours
      if (endMs > cutoffEndMs) {
        skipped++;
        continue;
      }
      if (endMs < windowStartMs) {
        skipped++;
        continue;
      }

      const cls = classifyCalendarEvent(ev, activeStudentCourses);
      if (cls.kind === "excluded" || cls.kind === "ignored") {
        skipped++;
        continue;
      }
      if (cls.kind === "unmatched") {
        unmatchedEvents.push({
          eventId: ev.id || null,
          summary: String(ev.summary || "").slice(0, 80),
          startAt: ev.startAt,
          endAt: ev.endAt,
          detectedLevel: cls.detectedLevel,
          reason: cls.reason,
        });
        skipped++;
        continue;
      }

      matched++;
      const heldOn = kstDate(startMs);
      neededDates.add(heldOn);
      candidates.push({
        ev,
        startMs,
        endMs,
        heldOn,
        startTime: kstHHMM(startMs),
        endTime: kstHHMM(endMs),
        startMin: hhmmToMin(kstHHMM(startMs)),
        durationMin: snapDurationMin(Math.round((endMs - startMs) / 60_000)),
        detectedLevel: cls.detectedLevel,
        matches: cls.matches,
      });
    }

    if (!candidates.length) {
      if (!dryRun && stateDirty) {
        await stateSet(STATE_KEY, { processedEvents: nextProcessed, lastRunAt: new Date(nowMs).toISOString(), source }).catch(() => {});
      }
      return {
        ...baseResult,
        scanned,
        matched,
        skipped,
        unmatchedEvents,
        ...(dryRun ? { plannedSessions: 0, plannedAttendance: 0 } : {}),
        details,
      };
    }

    // 4) 대상 KST 날짜들의 기존 course_sessions · course_attendance · trainer_slots 한 번에 로드
    const sortedDates = [...neededDates].sort();
    const minDate = sortedDates[0];
    const maxDate = sortedDates[sortedDates.length - 1];
    const slotRangeFrom = new Date(Date.parse(`${minDate}T00:00:00+09:00`) - 2 * 3600_000).toISOString();
    const slotRangeTo = new Date(Date.parse(`${maxDate}T23:59:59+09:00`) + 2 * 3600_000).toISOString();
    // 회차는 하루씩 더 읽는다 — 밤 12시를 넘는 수업의 뒤 칸은 다음 날 회차로 적힌다. 같은 날 판정은 아래에서 held_on 으로 따로 한다
    const sesFrom = kstDate(Date.parse(`${minDate}T12:00:00+09:00`) - 86400_000);
    const sesTo = kstDate(Date.parse(`${maxDate}T12:00:00+09:00`) + 86400_000);

    const [existingSessions, ownerCourseSlots] = await Promise.all([
      sbSelect(
        "course_sessions",
        `select=id,held_on,start_time,end_time,duration_min,kind,label,status,source,memo,slot_id,trainer_id`
        + `&held_on=gte.${encodeURIComponent(sesFrom)}&held_on=lte.${encodeURIComponent(sesTo)}&status=neq.cancelled`,
      ),
      sbSelect(
        "trainer_slots",
        `select=id,trainer_id,slot_start,duration_min,capacity,lesson_type,status,course_level`
        + `&trainer_id=eq.${owner.id}&lesson_type=eq.course&status=neq.cancelled`
        + `&slot_start=gte.${encodeURIComponent(slotRangeFrom)}&slot_start=lte.${encodeURIComponent(slotRangeTo)}`,
      ).catch((e) => { log.error?.("calendar_sync_slots", e?.status || e?.message); return null; }),
    ]);

    const sessionsById = new Map();
    const sessionsByDate = new Map();
    for (const s of existingSessions || []) {
      sessionsById.set(Number(s.id), s);
      if (!sessionsByDate.has(s.held_on)) sessionsByDate.set(s.held_on, []);
      sessionsByDate.get(s.held_on).push(s);
    }

    const sessionIds = [...sessionsById.keys()].filter((id) => Number.isInteger(id) && id > 0);
    let doneAttendance = [];
    for (let i = 0; i < sessionIds.length; i += 150) {
      const chunk = sessionIds.slice(i, i + 150);
      doneAttendance = doneAttendance.concat(await sbSelect(
        "course_attendance",
        `select=id,session_id,course_id,units,status&status=eq.done&session_id=in.(${chunk.join(",")})`,
      ));
    }

    // 5) 이벤트별 멱등 중복 검사 및 반영
    let createdSessions = 0;
    let recordedAttendance = 0;
    let plannedSessions = 0;
    let plannedAttendance = 0;
    const leftForOwner = [];                 // 1시간 칸 때문에 안 적은 일정 — { eventId, heldOn, starts(칸 시작 ms), gaps(칸 없는 시간의 시작 ms), sessionId }
    const longSlots = (ownerCourseSlots || []).filter((s) => !isHourSlot(s));
    const slotById = new Map((ownerCourseSlots || []).map((s) => [Number(s.id), s]));

    for (const item of candidates) {
      const { ev, startMs, endMs, heldOn, startTime, endTime, startMin, durationMin, detectedLevel, matches } = item;
      const eventId = ev.id ? String(ev.id).trim() : null;

      // 5a) 정산 잠긴 달 차단
      const period = heldOn.slice(0, 7);
      if (lockedPeriods.has(period)) {
        skipped++;
        details.push({ eventId, heldOn, action: "skipped", reason: "period_locked" });
        continue;
      }

      // 5b) ops_state 처리 이력 확인
      if (eventId && prevProcessed[eventId]) {
        skipped++;
        details.push({ eventId, heldOn, action: "skipped", reason: "already_synced_event" });
        continue;
      }

      // 5c-1) 칸을 못 읽었으면 1시간 칸 수업인지 알 수 없다 — 아무것도 안 적고 다음 차례(10분 뒤)에 다시 본다
      if (ownerCourseSlots === null) {
        skipped++;
        details.push({ eventId, heldOn, action: "skipped", reason: "slots_unavailable" });
        continue;
      }

      // 5c) 이 일정과 겹치는 칸을 먼저 고르고, 겹치지 않는 칸에 적힌 회차는 시작이 90분 안이어도 같은 수업으로 잡지 않는다.
      //     1시간 칸은 늘 그렇고, 다른 칸은 이 일정이 덮는 칸이 따로 있을 때만 그렇다
      const cover = coverOf(ownerCourseSlots, startMs, endMs);
      const coverIds = new Set(cover.map((s) => Number(s.id)));
      const elsewhere = (ses) => {
        const s = ses.slot_id == null ? null : slotById.get(Number(ses.slot_id));
        return Boolean(s) && !coverIds.has(Number(s.id)) && (cover.length > 0 || isHourSlot(s));
      };
      const existingSession = findMatchingSession((sessionsByDate.get(heldOn) || []).filter((ses) => !elsewhere(ses)), startMin, eventId);
      const own = nearestSlot(cover, heldOn, startMs);                      // 원장에게는 일정에 적힌 시각보다 칸의 시각으로 알린다
      const leave = { eventId, heldOn, starts: [own ? Date.parse(own.slot_start) : startMs], sessionId: existingSession?.id ?? null };
      const attended = (m, sessionFilter) => doneAttendance.some((a) => {
        const ses = sessionsById.get(Number(a.session_id));
        return a.status === "done" && ses && ses.status !== "cancelled"
          && (Number(a.course_id) === Number(m.courseId) || Number(courseStudentMap.get(Number(a.course_id))) === Number(m.studentId))
          && sessionFilter(ses);
      });

      // 5c-2) 1시간 칸을 덮는 일정 — 적지 않는다. 아무도 안 적힌 1시간 칸이 있거나, 일정에 있는 사람이 덮은 칸 어디에도 안 적혔으면 원장에게 남긴다.
      //       한 칸만 듣고 간 사람이 있어도 1시간 칸이 다 적혀 있으면 원장이 본 것이라 더 묻지 않는다.
      //       함께 덮은 긴 칸은 따로 1회라, 일정에 있는 사람이 그 칸에 안 적혔으면 그 칸도 남긴다.
      //       일정에 칸 없는 시간이 1시간 이상 있으면 그 시각도 남긴다(그날 다른 회차에 모두 적혀 있으면 원장이 본 것이다)
      const inHour = (ses) => ses.slot_id != null && isHourSlot(slotById.get(Number(ses.slot_id)));
      const hourCover = cover.filter(isHourSlot);
      if (hourCover.length) {
        const at = (s) => (ses) => Number(ses.slot_id) === Number(s.id);
        const slotDone = (s) => doneAttendance.some((a) => a.status === "done" && Number(sessionsById.get(Number(a.session_id))?.slot_id) === Number(s.id));
        const missing = matches.some((m) => !cover.some((s) => attended(m, at(s))));
        const blank = cover.filter((s) => (isHourSlot(s) ? missing || !slotDone(s) : matches.some((m) => !attended(m, at(s)))));
        const apart = (ses) => ses.held_on === heldOn && !inHour(ses) && !coverIds.has(Number(ses.slot_id));
        const gaps = matches.every((m) => attended(m, apart)) ? [] : gapsOf(ownerCourseSlots, startMs, endMs);
        skipped++;
        if (blank.length || gaps.length) {
          leftForOwner.push({ ...leave, starts: blank.map((s) => Date.parse(s.slot_start)), gaps });
          details.push({ eventId, heldOn, action: "left_for_owner", reason: "hour_slots", sessionId: leave.sessionId });
          continue;
        }
        if (eventId) {
          nextProcessed[eventId] = { at: new Date(nowMs).toISOString(), heldOn, sessionId: leave.sessionId, status: "already_attended" };
          stateDirty = true;
        }
        details.push({ eventId, heldOn, action: "skipped", reason: "already_recorded", sessionId: leave.sessionId });
        continue;
      }

      // 5c-3) 1시간 칸을 덮지 않는 일정
      const onDay = (m, hour) => attended(m, (ses) => ses.held_on === heldOn && inHour(ses) === hour);
      //   덮는 칸도 이어질 회차도 없는 짧은 일정이 1시간 칸 가까이에 있으면 어느 수업인지 알 수 없다 — 적지 않고 원장에게 남긴다
      const unclear = !cover.length && !existingSession && endMs - startMs <= DEDUP_TIME_TOLERANCE_MIN * 60_000
        && isHourSlot(nearestSlot(ownerCourseSlots, heldOn, startMs));
      if (unclear && matches.some((m) => !onDay(m, false))) {
        skipped++;
        leftForOwner.push(leave);
        details.push({ eventId, heldOn, action: "left_for_owner", reason: "near_hour_slot", sessionId: null });
        continue;
      }
      //   같은 날 1시간 칸에만 적힌 사람 — 이 수업은 안 적힌 것이라 조용히 넘기지 않고 원장에게 남긴다
      const leftHere = matches.some((m) => onDay(m, true) && !onDay(m, false));
      if (leftHere) leftForOwner.push(leave);

      const pending = [];
      for (const m of matches) {
        const dup = isAlreadyAttended({
          studentId: m.studentId,
          courseId: m.courseId,
          heldOn,
          matchedSessionId: existingSession ? existingSession.id : null,
          doneAttendance,
          sessionById: sessionsById,
          courseStudentMap,
        });
        if (!dup) pending.push(m);
      }

      if (!pending.length) {
        skipped++;
        if (eventId && !nextProcessed[eventId] && !leftHere) {
          nextProcessed[eventId] = { at: new Date(nowMs).toISOString(), heldOn, sessionId: existingSession?.id ?? null, status: "already_attended" };
          stateDirty = true;
        }
        details.push({ eventId, heldOn, action: "skipped", reason: "already_recorded", sessionId: existingSession?.id ?? null });
        continue;
      }

      if (dryRun) {
        if (!existingSession) plannedSessions++;
        plannedAttendance += pending.length;
        details.push({
          eventId,
          heldOn,
          startTime,
          action: "would_record",
          wouldCreateSession: !existingSession,
          existingSessionId: existingSession?.id ?? null,
          studentIds: pending.map((m) => m.studentId),
          courseIds: pending.map((m) => m.courseId),
        });
        continue;
      }

      // 5d) 실제 기록(반 수업은 record_course_attendance RPC · 개인강의/기타는 직접 멱등 기록)
      const classMatches = pending.filter((m) => CLASS_LEVEL_SET.has(m.courseLevel));
      const otherMatches = pending.filter((m) => !CLASS_LEVEL_SET.has(m.courseLevel));
      let eventSessionId = existingSession ? Number(existingSession.id) : null;
      let eventRecordedCount = 0;
      const recordedCourseIds = [];

      if (classMatches.length) {
        // 이어질 칸: 기존 회차의 칸, 없으면 이 일정이 덮는 칸, 그것도 없으면 ±90분 이내의 칸(1시간 칸은 고르지 않는다)
        const slot = existingSession?.slot_id != null
          ? ownerCourseSlots.find((s) => Number(s.id) === Number(existingSession.slot_id)) || { id: existingSession.slot_id, status: "closed" }
          : own || nearestSlot(longSlots, heldOn, startMs);

        const reusePanelGroup = !slot && existingSession && existingSession.slot_id == null
          && existingSession.source === "panel" && existingSession.kind === "group";
        const rpcArgs = slot
          ? {
            p_trainer_id: owner.id,
            p_slot_id: slot.id,
            p_present: classMatches.map((m) => m.studentId),
            p_held_on: heldOn,
            p_level: null,
            p_start_time: null,
            p_duration_min: null,
            p_actor: "jarvis:calendar-sync",
            p_same_day_ok: false,
            p_mark_absent: false,
          }
          : {
            p_trainer_id: owner.id,
            p_slot_id: null,
            p_present: classMatches.map((m) => m.studentId),
            p_held_on: heldOn,
            p_level: reusePanelGroup ? (existingSession.label ?? null) : (detectedLevel || null),
            p_start_time: reusePanelGroup ? (existingSession.start_time ?? null) : startTime,
            p_duration_min: reusePanelGroup ? (Number(existingSession.duration_min) || durationMin) : durationMin,
            p_actor: "jarvis:calendar-sync",
            p_same_day_ok: false,
            p_mark_absent: false,
          };

        const out = await pass.recordAttendance(rpcArgs);
        if (out?.error) {
          details.push({ eventId, heldOn, action: "error", reason: out.error, rejected: out.rejected || null });
          skipped++;
          continue;
        }

        const sid = Number(out.sessionId);
        if (Number.isInteger(sid) && sid > 0) {
          eventSessionId = sid;
          if (!sessionsById.has(sid)) {
            createdSessions++;
            const newSes = {
              id: sid,
              held_on: heldOn,
              start_time: rpcArgs.p_start_time || startTime,
              duration_min: rpcArgs.p_duration_min || durationMin,
              kind: "group",
              label: rpcArgs.p_level ?? null,
              status: "done",
              source: "panel",
              slot_id: slot ? slot.id : null,
              trainer_id: owner.id,
              memo: null,
            };
            sessionsById.set(sid, newSes);
            if (!sessionsByDate.has(heldOn)) sessionsByDate.set(heldOn, []);
            sessionsByDate.get(heldOn).push(newSes);
          }
          if (eventId && typeof sbPatch === "function") {
            const curSes = sessionsById.get(sid);
            if (!hasCalTag(curSes?.memo, eventId)) {
              const nextMemo = appendCalTag(curSes?.memo, eventId);
              await sbPatch("course_sessions", `id=eq.${sid}`, { memo: nextMemo }).catch(() => {});
              if (curSes) curSes.memo = nextMemo;
            }
          }
        }

        // 끝난 직강 칸이 아직 open 이면 닫아 준다(jarvis-lessons.cjs 와 동일)
        if (slot && slot.status === "open" && typeof sbPatch === "function") {
          const slotEndMs = Date.parse(slot.slot_start) + Number(slot.duration_min || 0) * 60_000;
          if (Number.isFinite(slotEndMs) && slotEndMs <= nowMs) {
            await sbPatch("trainer_slots", `id=eq.${slot.id}&status=eq.open`, { status: "closed" }).catch(() => {});
            slot.status = "closed";
          }
        }

        for (const rec of out.recorded || []) {
          recordedAttendance++;
          eventRecordedCount++;
          recordedCourseIds.push(Number(rec.courseId));
          doneAttendance.push({
            id: null,
            session_id: eventSessionId,
            course_id: Number(rec.courseId),
            units: 1,
            status: "done",
          });
        }
      }

      if (otherMatches.length) {
        if (eventSessionId == null) {
          const inserted = await sbInsert("course_sessions", {
            held_on: heldOn,
            start_time: startTime,
            end_time: endTime,
            duration_min: durationMin,
            kind: "private",
            label: otherMatches[0].courseLevel,
            status: "done",
            source: "bot",
            memo: eventId ? calTag(eventId) : null,
            created_by: "jarvis:calendar-sync",
            trainer_id: owner.id,
          });
          eventSessionId = Number(inserted?.id);
          createdSessions++;
          const newSes = {
            id: eventSessionId,
            held_on: heldOn,
            start_time: startTime,
            end_time: endTime,
            duration_min: durationMin,
            kind: "private",
            label: otherMatches[0].courseLevel,
            status: "done",
            source: "bot",
            memo: eventId ? calTag(eventId) : null,
            slot_id: null,
            trainer_id: owner.id,
          };
          sessionsById.set(eventSessionId, newSes);
          if (!sessionsByDate.has(heldOn)) sessionsByDate.set(heldOn, []);
          sessionsByDate.get(heldOn).push(newSes);
        }

        for (const m of otherMatches) {
          try {
            await sbInsert("course_attendance", {
              session_id: eventSessionId,
              course_id: m.courseId,
              units: 1,
              units_auto: 1,
              status: "done",
              created_by: "jarvis:calendar-sync",
            });
            recordedAttendance++;
            eventRecordedCount++;
            recordedCourseIds.push(m.courseId);
            doneAttendance.push({
              id: null,
              session_id: eventSessionId,
              course_id: m.courseId,
              units: 1,
              status: "done",
            });
          } catch (e) {
            // unique(session_id, course_id) 충돌은 멱등 중복으로 안전하게 건너뜀
            if (!/23505|duplicate/i.test(String(e?.body || e?.message || ""))) throw e;
          }
        }
      }

      if (eventRecordedCount > 0 && typeof sbInsert === "function") {
        await sbInsert("admin_audit", {
          actor_id: `staff:${owner.id}`,
          actor_name: `${owner.name}(유비서 캘린더 동기화)`,
          action: "jarvis.calendar_sync",
          target: eventSessionId != null ? `course_sessions:${eventSessionId}` : `calendar:${eventId || heldOn}`,
          detail: {
            source,
            calendarEventId: eventId,
            heldOn,
            sessionId: eventSessionId,
            recordedCourseIds,
            recordedCount: eventRecordedCount,
          },
        }).catch((e) => log.error?.("calendar_sync_audit", e?.status || e?.message));
      }

      if (eventId && !leftHere) {
        nextProcessed[eventId] = {
          at: new Date(nowMs).toISOString(),
          heldOn,
          sessionId: eventSessionId,
          recorded: eventRecordedCount,
        };
        stateDirty = true;
      }

      details.push({
        eventId,
        heldOn,
        startTime,
        sessionId: eventSessionId,
        action: eventRecordedCount > 0 ? "recorded" : "skipped",
        recordedCount: eventRecordedCount,
      });
    }

    // 6) 1시간 칸 — 그날 1시간 칸이 모두 끝난 뒤에 하루치를 한 통으로 알린다. 못 보냈으면 이력을 안 남겨 다음 차례에 다시 보낸다
    let ownerNotices = 0;
    for (const heldOn of dryRun ? [] : [...new Set(leftForOwner.map((x) => x.heldOn))]) {
      const lastEnd = Math.max(0, ...ownerCourseSlots.filter((s) => isHourSlot(s) && kstDate(Date.parse(s.slot_start)) === heldOn).map(slotEndOf));
      if (lastEnd > cutoffEndMs) continue;
      const mine = leftForOwner.filter((x) => x.heldOn === heldOn);
      const ok = await Promise.resolve(ownerDM(hourSlotText(mine.flatMap((x) => x.starts), mine.flatMap((x) => x.gaps || [])))).catch(() => false);
      if (!ok) continue;
      ownerNotices++;
      for (const x of mine) {
        if (!x.eventId) continue;
        nextProcessed[x.eventId] = told[x.eventId] = { at: new Date(nowMs).toISOString(), heldOn, sessionId: x.sessionId, status: "left_for_owner" };
        stateDirty = true;
      }
    }

    if (!dryRun && stateDirty) {
      await stateSet(STATE_KEY, {
        processedEvents: nextProcessed,
        lastRunAt: new Date(nowMs).toISOString(),
        source,
      }).catch((e) => log.error?.("calendar_sync_state", e?.status || e?.message));
    }

    return {
      ...baseResult,
      scanned,
      matched,
      createdSessions,
      recordedAttendance,
      skipped,
      unmatchedEvents,
      ...(leftForOwner.length ? { leftForOwner: leftForOwner.length, ownerNotices } : {}),
      ...(dryRun ? { plannedSessions, plannedAttendance } : {}),
      details,
    };
  }

  const sync = (opts) => serial(() => runSync(opts));

  async function tick() {
    try {
      const r = await sync({ dryRun: false, source: "tick" });
      if (r.createdSessions > 0 || r.recordedAttendance > 0 || r.unmatchedEvents.length > 0 || r.ownerNotices > 0) {
        log.log?.(
          `[calendar-course-sync] scanned=${r.scanned} matched=${r.matched}`
          + ` created=${r.createdSessions} recorded=${r.recordedAttendance}`
          + ` skipped=${r.skipped} unmatched=${r.unmatchedEvents.length} left=${r.leftForOwner || 0}`,
        );
      }
      return r;
    } catch (e) {
      log.error?.("[calendar-course-sync] tick_error", e?.status || "", e?.message || String(e));
      return {
        ok: false,
        enabled: true,
        error: "sync_failed",
        scanned: 0,
        matched: 0,
        createdSessions: 0,
        recordedAttendance: 0,
        skipped: 0,
        unmatchedEvents: [],
      };
    }
  }

  return { sync, tick };
}

// ═══════════════ HTTP 라우트 마운트 ═══════════════
function mountCalendarCourseSync(app, deps) {
  const { getUser, reqOwner } = deps;
  const limit = typeof deps.limit === "function" ? deps.limit : () => (_q, _s, next) => next();
  const ownerKey = typeof deps.ownerKey === "function" ? deps.ownerKey : () => process.env.OWNER_API_KEY || "";
  const engine = deps.engine || createCalendarCourseSync(deps);

  const fail = (res, status, code, extra) => res.status(status).json({ error: { code, ...(extra || {}) } });
  const rateLimit = (name, max, ms) => limit(name, max, ms, (res) => fail(res, 429, "rate_limited"));

  // jarvis-lessons.cjs 와 동일한 오너 게이트(x-admin-key 또는 오너 JWT)
  function requireOwner(req, res, next) {
    const raw = typeof req.headers?.["x-admin-key"] === "string" ? req.headers["x-admin-key"].trim() : "";
    if (raw) {
      const expected = String(ownerKey() || "").trim();
      if (!expected || !timingSafeKeyMatch(raw, expected)) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "key", discordId: null };
    } else {
      if (typeof getUser !== "function" || !getUser(req)) return fail(res, 401, "login_required");
      const who = typeof reqOwner === "function" ? reqOwner(req) : null;
      if (!who) return fail(res, 403, "owner_only");
      req.jarvisActor = { via: "jwt", discordId: String(who.id) };
    }
    next();
  }

  app.post(ENDPOINT, rateLimit("jarvisCalSync", 20, 60_000), requireOwner, (req, res) => {
    const q = req.query || {};
    const b = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const dryRunRaw = q.dryRun !== undefined ? q.dryRun : b.dryRun;
    const dryRun = dryRunRaw === "1" || dryRunRaw === "true" || dryRunRaw === true;
    const lookbackRaw = q.lookbackHours !== undefined ? q.lookbackHours : b.lookbackHours;
    let lookbackHours = DEFAULT_LOOKBACK_HOURS;
    if (lookbackRaw !== undefined && lookbackRaw !== "") {
      const n = Number(lookbackRaw);
      if (!Number.isInteger(n) || n < 1 || n > MAX_LOOKBACK_HOURS) {
        return fail(res, 400, "invalid_query");
      }
      lookbackHours = n;
    }

    engine.sync({
      dryRun,
      lookbackHours,
      source: "manual",
      ignoreOpsKillSwitch: false,
    }).then((result) => {
      if (!result.ok && result.reason === "owner_missing") return fail(res, 503, "owner_missing");
      res.json(result);
    }).catch((e) => {
      console.error("jarvis_calendar_sync_error", e?.status || e?.message);
      if (res.headersSent) return;
      if (/42P01|PGRST205|PGRST202|42883/.test(String(e?.body || e?.message))) return fail(res, 503, "schema_missing");
      fail(res, 503, "unavailable");
    });
  });

  return engine;
}

module.exports = {
  ENDPOINT,
  STATE_KEY,
  CONFIG_KEY,
  INTERVAL_MS,
  GRACE_AFTER_END_MS,
  DEDUP_TIME_TOLERANCE_MIN,
  createCalendarCourseSync,
  mountCalendarCourseSync,
  classifyCalendarEvent,
  findMatchingSession,
  isAlreadyAttended,
  textMatchesIdentifier,
  snapDurationMin,
  calTag,
  hasCalTag,
  appendCalTag,
  isDisabledByEnv,
  kstDate,
  kstHHMM,
  hhmmToMin,
};
