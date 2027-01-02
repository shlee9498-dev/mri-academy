// node --test scripts/calendar-course-sync.test.cjs — 구글 캘린더 ↔ 원장 직강 10분 실시간 자동 동기화(Item #139)
//   외부 의존성 0(Node 내장 테스트 러너 전용 · 가짜 PostgREST + 가짜 Google Calendar + 가짜 라우터).
//   픽스처는 전부 가짜 데이터(실제 이름 · ID · 시크릿 없음). 기준 시각: 2026-12-09 18:00 KST.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const mod = require("../calendar-course-sync.cjs");
const {
  ENDPOINT,
  STATE_KEY,
  CONFIG_KEY,
  createCalendarCourseSync,
  mountCalendarCourseSync,
  classifyCalendarEvent,
  findMatchingSession,
  textMatchesIdentifier,
  snapDurationMin,
  calTag,
  hasCalTag,
  appendCalTag,
  isDisabledByEnv,
} = mod;

const T = (kstIso) => Date.parse(`${kstIso}+09:00`);
const ISO = (kstIso) => new Date(T(kstIso)).toISOString();
const NOW = T("2026-12-09T18:00:00");
const OWNER_KEY = "fake-owner-admin-key-0123456789";

// ── 가짜 PostgREST + RPC 하네스 ──
function matchOp(v, expr) {
  if (expr === "is.null") return v == null;
  if (expr === "not.is.null") return v != null;
  const i = expr.indexOf(".");
  const op = expr.slice(0, i), arg = expr.slice(i + 1);
  const isTime = (x) => /^\d{4}-\d{2}-\d{2}T/.test(String(x));
  const cmp = (a, b) => (isTime(a) || isTime(b)
    ? Date.parse(a) - Date.parse(b)
    : typeof a === "number" ? a - Number(b) : String(a).localeCompare(String(b)));
  if (op === "neq") return v == null || String(v) !== arg;
  if (v == null) return false;
  switch (op) {
    case "eq": return isTime(v) && isTime(arg) ? Date.parse(v) === Date.parse(arg) : String(v) === arg;
    case "in": return arg.slice(1, -1).split(",").includes(String(v));
    case "gte": return cmp(v, arg) >= 0;
    case "gt": return cmp(v, arg) > 0;
    case "lt": return cmp(v, arg) < 0;
    case "lte": return cmp(v, arg) <= 0;
    default: throw new Error(`fake: unsupported op ${expr}`);
  }
}

function parseQuery(q) {
  let cols = null, limit = Infinity;
  const filters = [];
  for (const part of String(q || "").split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = part.slice(0, i), v = decodeURIComponent(part.slice(i + 1));
    if (k === "select") cols = v.split(",");
    else if (k === "limit") limit = Number(v);
    else if (k === "order") continue;
    else filters.push([k, v]);
  }
  return { cols, limit, filters };
}

function createHarness({ events = [], nowMs = NOW, calendar = undefined, env = {}, seed = {}, dmOk = () => true, stateOk = () => true } = {}) {
  let nextId = 500;
  const db = {
    staff: [{ id: 1, name: "원장가짜", role: "owner", active: true, discord_id: "900000000000000001" }],
    students: [
      { id: 101, name: "김가짜", pubg_name: "pubg_alpha", discord_nick: "alpha_dc", discord_id: "900000000000000101", merged_into: null },
      { id: 102, name: "박테스트", pubg_name: "pubg_beta", discord_nick: "dragon_test", discord_id: "900000000000000102", merged_into: null },
      { id: 103, name: "이개인", pubg_name: "priv_nick", discord_nick: "priv_dc", discord_id: "900000000000000103", merged_into: null },
      { id: 104, name: "최비활", pubg_name: "paused_nick", discord_nick: "paused_dc", discord_id: "900000000000000104", merged_into: null },
    ],
    courses: [
      { id: 201, student_id: 101, level: "초급반", scheme: "new", session_minutes: 180, units_total: 8, confirmed_units: 0, started_on: "2026-11-01", status: "active", trainer_id: 1 },
      { id: 202, student_id: 102, level: "중급반", scheme: "new", session_minutes: 180, units_total: 8, confirmed_units: 0, started_on: "2026-11-05", status: "active", trainer_id: 1 },
      { id: 203, student_id: 103, level: "개인강의", scheme: "new", session_minutes: 120, units_total: 4, confirmed_units: 0, started_on: "2026-11-10", status: "active", trainer_id: 1 },
      { id: 204, student_id: 104, level: "초급반", scheme: "new", session_minutes: 180, units_total: 8, confirmed_units: 0, started_on: "2026-10-01", status: "paused", trainer_id: 1 },
    ],
    course_sessions: [],
    course_attendance: [],
    trainer_slots: [],
    period_locks: [],
    admin_audit: [],
    ops_state: {},
    ...seed,
  };
  if (seed.ops_state) db.ops_state = { ...seed.ops_state };

  const writes = { rpc: [], insert: [], patch: [], stateSet: [] };
  const calCalls = [];

  async function sbSelect(table, query) {
    if (!Array.isArray(db[table])) throw new Error(`fake: missing table ${table}`);
    const { cols, limit, filters } = parseQuery(query);
    const rows = db[table].filter((r) => filters.every(([k, v]) => matchOp(r[k], v))).slice(0, limit);
    return rows.map((r) => {
      if (!cols) return { ...r };
      return Object.fromEntries(cols.map((c) => [c, r[c]]));
    });
  }

  async function sbInsert(table, row) {
    writes.insert.push({ table, row });
    if (table === "course_attendance") {
      const dup = db.course_attendance.some((a) => a.session_id === row.session_id && a.course_id === row.course_id);
      if (dup) throw Object.assign(new Error("23505 duplicate key"), { status: 409, body: "23505" });
    }
    const out = { id: nextId++, ...row };
    (db[table] = db[table] || []).push(out);
    return out;
  }

  async function sbPatch(table, filter, patch) {
    writes.patch.push({ table, filter, patch });
    const { filters } = parseQuery(filter);
    const hit = (db[table] || []).filter((r) => filters.every(([k, v]) => matchOp(r[k], v)));
    for (const r of hit) Object.assign(r, patch);
    return hit.map((r) => ({ ...r }));
  }

  const NEW_FN = new Set(["course_cancel_infos", "record_course_hours", "correct_course_hours"]);   // 직강 시간권 함수(1월 9일)가 아직 없는 DB
  async function sbRpc(fn, args) {
    if (NEW_FN.has(fn)) throw Object.assign(new Error("supabase_rpc_404"), { status: 404, body: '{"code":"PGRST202"}' });
    writes.rpc.push({ fn, args });
    if (fn !== "record_course_attendance") throw new Error(`fake: unknown rpc ${fn}`);
    const classLevels = ["초급반", "중급반", "심화반"];
    let ses = null;
    if (args.p_slot_id != null) {
      ses = db.course_sessions.find((s) => s.slot_id === args.p_slot_id) || null;
    } else {
      ses = db.course_sessions.find(
        (s) => s.slot_id == null
          && s.trainer_id === args.p_trainer_id
          && s.held_on === args.p_held_on
          && (s.label ?? null) === (args.p_level ?? null)
          && (s.start_time ?? null) === (args.p_start_time ?? null)
          && s.source === "panel"
          && s.kind === "group",
      ) || null;
    }

    // 중복·권한 사전 판정(SQL record_course_attendance 동일 동작)
    const rejected = [];
    for (const sid of args.p_present || []) {
      const alreadyInSes = ses && db.course_attendance.some((a) => {
        const c = db.courses.find((x) => x.id === a.course_id);
        return a.session_id === ses.id && c && c.student_id === sid && a.status === "done";
      });
      if (alreadyInSes) continue;
      const c = db.courses.find((x) => x.student_id === sid && x.status === "active"
        && (args.p_level ? x.level === args.p_level : classLevels.includes(x.level)));
      if (!c) { rejected.push({ studentId: sid, code: "no_course" }); continue; }
      if (!args.p_same_day_ok) {
        const sameDay = db.course_attendance.some((a) => {
          if (a.status !== "done") return false;
          const s2 = db.course_sessions.find((x) => x.id === a.session_id);
          const c2 = db.courses.find((x) => x.id === a.course_id);
          return s2 && s2.status !== "cancelled" && s2.held_on === args.p_held_on
            && (!ses || s2.id !== ses.id) && c2 && c2.student_id === sid;
        });
        if (sameDay) rejected.push({ studentId: sid, code: "already_today" });
      }
    }
    if (rejected.length) return { error: "students_rejected", rejected };

    if (!ses) {
      ses = {
        id: nextId++,
        held_on: args.p_held_on,
        start_time: args.p_start_time || "13:00",
        end_time: null,
        duration_min: args.p_duration_min || 180,
        kind: "group",
        label: args.p_level ?? null,
        status: "done",
        source: "panel",
        slot_id: args.p_slot_id ?? null,
        trainer_id: args.p_trainer_id,
        memo: null,
        created_by: args.p_actor,
      };
      db.course_sessions.push(ses);
    }

    const recorded = [];
    const alreadyRecorded = [];
    for (const sid of args.p_present || []) {
      const c = db.courses.find((x) => x.student_id === sid && x.status === "active"
        && (args.p_level ? x.level === args.p_level : classLevels.includes(x.level)));
      const exists = db.course_attendance.some((a) => a.session_id === ses.id && a.course_id === c.id && a.status === "done");
      if (exists) { alreadyRecorded.push(sid); continue; }
      db.course_attendance.push({
        id: nextId++,
        session_id: ses.id,
        course_id: c.id,
        units: 1,
        units_auto: 1,
        status: "done",
        created_by: args.p_actor,
      });
      recorded.push({ studentId: sid, courseId: c.id, unitsLeft: 7, overdrawn: false });
    }
    return { sessionId: ses.id, heldOn: ses.held_on, level: ses.label, recorded, alreadyRecorded, noShow: [] };
  }

  const calObj = calendar === undefined
    ? {
      list: async (timeMin, timeMax) => {
        calCalls.push({ timeMin, timeMax });
        return typeof events === "function" ? events(timeMin, timeMax) : events;
      },
    }
    : calendar;

  const envObj = {
    SUPABASE_URL: "http://fake.local",
    SUPABASE_SERVICE_ROLE_KEY: "fake-service-key",
    ...env,
  };

  const stateGet = async (k) => db.ops_state[k] ?? null;
  const stateSet = async (k, v) => { if (!stateOk()) throw new Error("fake: state down"); writes.stateSet.push({ k, v }); db.ops_state[k] = JSON.parse(JSON.stringify(v)); };

  const dms = [];
  const ownerDM = async (m) => { if (!dmOk()) return false; dms.push(m); return true; };
  const clock = { now: nowMs };

  const engine = createCalendarCourseSync({
    ownerDM,
    sbSelect,
    sbInsert,
    sbPatch,
    sbRpc,
    calendar: calObj,
    stateGet,
    stateSet,
    now: () => clock.now,
    env: () => envObj,
    log: { log() {}, warn() {}, error() {} },
  });

  const deps = {
    sbSelect, sbInsert, sbPatch, sbRpc,
    calendar: calObj,
    stateGet, stateSet,
    now: () => nowMs,
    env: () => envObj,
    ownerKey: () => OWNER_KEY,
    getUser: (req) => {
      const auth = String(req.headers?.authorization || "").replace(/^Bearer /, "");
      if (auth === "owner-jwt") return { id: "900000000000000001", isStaff: true };
      if (auth === "staff-jwt") return { id: "900000000000000002", isStaff: true };
      return null;
    },
    reqOwner: (req) => (String(req.headers?.authorization || "") === "Bearer owner-jwt" ? { id: "900000000000000001" } : null),
    log: { log() {}, warn() {}, error() {} },
    engine,
  };

  return { db, writes, calCalls, engine, deps, dms, clock };
}

// ── 가짜 Express 라우터(외부 의존성 없이 mountCalendarCourseSync 검증) ──
function createFakeApp() {
  const routes = new Map();
  const app = {
    post(path, ...handlers) { routes.set(`POST ${path}`, handlers); },
  };
  async function dispatch(method, path, { headers = {}, query = {}, body = undefined } = {}) {
    const handlers = routes.get(`${method} ${path}`);
    if (!handlers) throw new Error(`Route not found: ${method} ${path}`);
    const req = { method, originalUrl: path, headers, query, body };
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        headersSent: false,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; this.headersSent = true; resolve({ status: this.statusCode, body: payload }); return this; },
      };
      let idx = 0;
      const next = (err) => {
        if (err) return reject(err);
        const fn = handlers[idx++];
        if (!fn) return resolve({ status: res.statusCode, body: res.body });
        try {
          const ret = fn(req, res, next);
          if (ret && typeof ret.then === "function") ret.catch(reject);
        } catch (e) { reject(e); }
      };
      next();
    });
  }
  return { app, dispatch };
}

// ═══════════════ 1. 순수 유틸 · 이벤트 분류 · 매칭 테스트 ═══════════════
test("순수 유틸 — 기간 스냅 · 캘린더 태그 · env kill-switch · 식별자 경계 매칭", () => {
  assert.equal(snapDurationMin(180), 180);
  assert.equal(snapDurationMin(210), 180);
  assert.equal(snapDurationMin(115), 120);
  assert.equal(snapDurationMin(15), 30);

  assert.equal(calTag("ev_abc123"), "cal:ev_abc123");
  assert.equal(hasCalTag("직강 cal:ev_abc123", "ev_abc123"), true);
  assert.equal(hasCalTag("직강 cal:ev_abc1234", "ev_abc123"), false);
  assert.equal(appendCalTag("메모", "ev_1"), "메모 cal:ev_1");
  assert.equal(appendCalTag("메모 cal:ev_1", "ev_1"), "메모 cal:ev_1");

  assert.equal(isDisabledByEnv({}), false);
  assert.equal(isDisabledByEnv({ CALENDAR_COURSE_SYNC_DISABLED: "1" }), true);
  assert.equal(isDisabledByEnv({ CALENDAR_COURSE_SYNC: "0" }), true);

  // ASCII 경계 매칭: kim 은 kimchi 와 매칭되지 않는다
  assert.equal(textMatchesIdentifier("직강 kim", "kim"), true);
  assert.equal(textMatchesIdentifier("직강(kim)", "kim"), true);
  assert.equal(textMatchesIdentifier("kimchi 만들기", "kim"), false);
  // 2글자 한글 경계 매칭: 민수는 국민수업에 매칭되지 않지만 민수직강 · 민수 수업은 매칭된다
  assert.equal(textMatchesIdentifier("국민수업", "민수"), false);
  assert.equal(textMatchesIdentifier("민수직강", "민수"), true);
  assert.equal(textMatchesIdentifier("직강 민수", "민수"), true);
});

test("직강 이벤트 분류 — 실명 · 디코닉 · 배그닉 · 설명 폴백 매칭 및 비수업(GmI 회의 · 테슬라 · 원천세 · 카드값 · 킬내기 · 1:1 상담) 제외", () => {
  const active = [
    { studentId: 101, name: "김가짜", pubgName: "pubg_alpha", discordNick: "alpha_dc", courses: [{ id: 201, level: "초급반", status: "active", started_on: "2026-11-01" }] },
    { studentId: 102, name: "박테스트", pubgName: "captain_kr", discordNick: "dragon_test", courses: [{ id: 202, level: "중급반", status: "active", started_on: "2026-11-05" }] },
  ];

  // 1) 직강 키워드 + 학생 실명
  const r1 = classifyCalendarEvent({ summary: "이무리 직강 - 김가짜" }, active);
  assert.equal(r1.kind, "matched");
  assert.equal(r1.matches.length, 1);
  assert.equal(r1.matches[0].studentId, 101);
  assert.equal(r1.matches[0].matchedBy, "name");

  // 2) 오더강의 + 디코닉
  const r2 = classifyCalendarEvent({ summary: "오더강의 dragon_test" }, active);
  assert.equal(r2.kind, "matched");
  assert.equal(r2.matches[0].studentId, 102);
  assert.equal(r2.matches[0].matchedBy, "discord_nick");

  // 3) 키워드 없이 활성 직강생 실명/닉네임 단독
  const r3 = classifyCalendarEvent({ summary: "김가짜 3회차" }, active);
  assert.equal(r3.kind, "matched");
  assert.equal(r3.matches[0].studentId, 101);

  // 4) 다중 학생 매칭 + 반 감지
  const r4 = classifyCalendarEvent({ summary: "직강 초급반 김가짜, 박테스트" }, active);
  assert.equal(r4.kind, "matched");
  assert.equal(r4.detectedLevel, "초급반");
  assert.deepEqual(r4.matches.map((m) => m.studentId), [101, 102]);

  // 5) 제목은 직강 반만, 설명에 학생명
  const r5 = classifyCalendarEvent({ summary: "원장 직강 중급반", description: "참석: dragon_test" }, active);
  assert.equal(r5.kind, "matched");
  assert.equal(r5.matches[0].studentId, 102);

  // 6) captain_kr 닉네임이 짧은 영문 제외어(pt)에 오탐 제외되지 않아야 한다
  const rCap = classifyCalendarEvent({ summary: "직강 captain_kr" }, active);
  assert.equal(rCap.kind, "matched");
  assert.equal(rCap.matches[0].studentId, 102);

  // 7) 비수업 · 무료 · 상담 · 취소 이벤트 전부 제외(학생 이름이 섞여 있어도 제외 우선!)
  const excludedTitles = [
    "GmI 회의",
    "테슬라 점검",
    "원천세 신고",
    "카드값 자동이체",
    "킬내기 3라운드",
    "1:1 상담",
    "1:1 상담 김가짜",
    "레벨 테스트 박테스트",
    "개인 레슨 김가짜",
    "[취소] 이무리 직강 김가짜",
    "휴강 직강 김가짜",
    "PT 운동",
  ];
  for (const summary of excludedTitles) {
    const r = classifyCalendarEvent({ summary }, active);
    assert.equal(r.kind, "excluded", `should exclude: ${summary}`);
  }

  // 8) 직강 키워드는 있으나 활성 직강생 매칭 없음 → unmatched
  const rUnmatched = classifyCalendarEvent({ summary: "이무리 직강 - 미등록가짜" }, active);
  assert.equal(rUnmatched.kind, "unmatched");
  assert.equal(rUnmatched.reason, "no_active_student_match");

  // 9) 무관한 일정 → ignored
  const rIgnored = classifyCalendarEvent({ summary: "그냥 일정" }, active);
  assert.equal(rIgnored.kind, "ignored");
});

// ═══════════════ 2. 완료 시각 창 필터(미래 · 진행 중 · 10분 미만 · 24시간 초과 제외) ═══════════════
test("완료된 일정만 반영 — 미래 · 진행 중 · 종료 10분 미만 · 24시간 초과는 건너뛴다", async () => {
  const h = createHarness({
    nowMs: NOW, // 2026-12-09 18:00 KST
    events: [
      // 완료됨(14:00~17:00 → 종료 후 60분 경과) → 반영 대상
      { id: "ev_done", summary: "이무리 직강 김가짜", startAt: ISO("2026-12-09T14:00:00"), endAt: ISO("2026-12-09T17:00:00"), allDay: false, status: "confirmed" },
      // 종료 5분 전(14:55~17:55 → 종료 후 5분, 10분 유예 미충족) → 건너뜀
      { id: "ev_too_recent", summary: "오더강의 dragon_test", startAt: ISO("2026-12-09T14:55:00"), endAt: ISO("2026-12-09T17:55:00"), allDay: false, status: "confirmed" },
      // 진행 중(17:00~20:00) → 건너뜀
      { id: "ev_in_progress", summary: "직강 dragon_test", startAt: ISO("2026-12-09T17:00:00"), endAt: ISO("2026-12-09T20:00:00"), allDay: false, status: "confirmed" },
      // 미래 일정(20:00~23:00) → 건너뜀
      { id: "ev_future", summary: "직강 dragon_test", startAt: ISO("2026-12-09T20:00:00"), endAt: ISO("2026-12-09T23:00:00"), allDay: false, status: "confirmed" },
      // 24시간 초과 과거(어제 14:00~17:00 → 종료 후 25시간) → 건너뜀
      { id: "ev_too_old", summary: "직강 dragon_test", startAt: ISO("2026-12-08T14:00:00"), endAt: ISO("2026-12-08T17:00:00"), allDay: false, status: "confirmed" },
      // 종일 일정 → 건너뜀
      { id: "ev_allday", summary: "직강 김가짜", startAt: ISO("2026-12-09T00:00:00"), endAt: ISO("2026-12-10T00:00:00"), allDay: true, status: "confirmed" },
    ],
  });

  const res = await h.engine.sync();
  assert.equal(res.ok, true);
  assert.equal(res.scanned, 6);
  assert.equal(res.matched, 1);
  assert.equal(res.createdSessions, 1);
  assert.equal(res.recordedAttendance, 1);
  assert.equal(res.skipped, 5);
  assert.equal(h.db.course_sessions.length, 1);
  assert.equal(h.db.course_attendance.length, 1);
  assert.equal(h.db.course_attendance[0].course_id, 201);
  // calendar_event_id 태그가 session.memo 에 저장됨
  assert.equal(hasCalTag(h.db.course_sessions[0].memo, "ev_done"), true);
});

// ═══════════════ 3. 100% 멱등성(2회 실행 · ops_state 초기화 · ±90분 기존 회차 재사용) ═══════════════
test("멱등성 — 동기화 2회 실행 및 ops_state 초기화 후 재실행에도 중복 차감 0건", async () => {
  const h = createHarness({
    events: [
      { id: "ev_idem_1", summary: "이무리 직강 - 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00"), allDay: false, status: "confirmed" },
      { id: "ev_idem_nonlesson", summary: "GmI 회의", startAt: ISO("2026-12-09T10:00:00"), endAt: ISO("2026-12-09T11:00:00"), allDay: false, status: "confirmed" },
    ],
  });

  // 1회차: 1회차 생성 + 1건 출석
  const r1 = await h.engine.sync();
  assert.equal(r1.createdSessions, 1);
  assert.equal(r1.recordedAttendance, 1);
  assert.equal(h.db.course_sessions.length, 1);
  assert.equal(h.db.course_attendance.length, 1);

  // 2회차(ops_state 이력 유지): 중복 0건
  const r2 = await h.engine.sync();
  assert.equal(r2.createdSessions, 0);
  assert.equal(r2.recordedAttendance, 0);
  assert.equal(h.db.course_sessions.length, 1);
  assert.equal(h.db.course_attendance.length, 1);

  // 3회차(ops_state 를 일부러 지워도 course_sessions + course_attendance 검사로 중복 0건!)
  h.db.ops_state = {};
  const r3 = await h.engine.sync();
  assert.equal(r3.createdSessions, 0);
  assert.equal(r3.recordedAttendance, 0);
  assert.equal(h.db.course_sessions.length, 1);
  assert.equal(h.db.course_attendance.length, 1);
});

test("기존 회차 ±90분 재사용 및 부분 출석 — 이미 출석한 학생은 건너뛰고 미기록 학생만 추가", async () => {
  const h = createHarness({
    events: [
      // 13:30 시작(기존 13:00 회차와 30분 차이 → ±90분 이내 동일 회차!)
      { id: "ev_partial", summary: "직강 김가짜, 박테스트", startAt: ISO("2026-12-09T13:30:00"), endAt: ISO("2026-12-09T16:30:00"), allDay: false, status: "confirmed" },
    ],
    seed: {
      course_sessions: [
        { id: 901, held_on: "2026-12-09", start_time: "13:00", end_time: "16:00", duration_min: 180, kind: "group", label: null, status: "done", source: "panel", slot_id: null, trainer_id: 1, memo: null },
      ],
      course_attendance: [
        // 김가짜(201)는 이미 출석 기록됨
        { id: 951, session_id: 901, course_id: 201, units: 1, status: "done" },
      ],
    },
  });

  const r = await h.engine.sync();
  assert.equal(r.ok, true);
  assert.equal(r.createdSessions, 0, "기존 회차 901을 재사용하므로 새 회차 0건");
  assert.equal(r.recordedAttendance, 1, "박테스트(202) 1명만 새로 기록");
  assert.equal(h.db.course_sessions.length, 1);
  assert.equal(h.db.course_attendance.length, 2);
  assert.deepEqual(h.db.course_attendance.map((a) => a.course_id).sort(), [201, 202]);
});

test("개인강의(비반수업) 직강 및 기존 직강 슬롯(open → closed) 처리", async () => {
  const h = createHarness({
    events: [
      // 개인강의(level='개인강의')
      { id: "ev_priv", summary: "개인강의 이개인", startAt: ISO("2026-12-09T10:00:00"), endAt: ISO("2026-12-09T12:00:00"), allDay: false, status: "confirmed" },
      // 기존 open 직강 슬롯과 같은 시간대
      { id: "ev_slot", summary: "직강 초급반 김가짜", startAt: ISO("2026-12-09T14:00:00"), endAt: ISO("2026-12-09T17:00:00"), allDay: false, status: "confirmed" },
    ],
    seed: {
      trainer_slots: [
        { id: 701, trainer_id: 1, slot_start: ISO("2026-12-09T14:00:00"), duration_min: 180, lesson_type: "course", status: "open", course_level: "초급반" },
      ],
    },
  });

  const r1 = await h.engine.sync();
  assert.equal(r1.createdSessions, 2);
  assert.equal(r1.recordedAttendance, 2);
  assert.equal(h.db.trainer_slots[0].status, "closed", "종료된 직강 슬롯은 closed 로 닫힌다");
  // 재실행 시 중복 0건
  const r2 = await h.engine.sync();
  assert.equal(r2.createdSessions, 0);
  assert.equal(r2.recordedAttendance, 0);
});

// ═══════════════ 4. dryRun=1 무쓰기 검증 ═══════════════
test("dryRun=1 은 DB 쓰기(RPC · INSERT · PATCH · ops_state)를 0회 수행한다", async () => {
  const h = createHarness({
    events: [
      { id: "ev_dry_1", summary: "이무리 직강 - 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00"), allDay: false, status: "confirmed" },
      { id: "ev_dry_unmatched", summary: "직강 없는학생", startAt: ISO("2026-12-09T10:00:00"), endAt: ISO("2026-12-09T12:00:00"), allDay: false, status: "confirmed" },
    ],
  });

  const r = await h.engine.sync({ dryRun: true });
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.equal(r.scanned, 2);
  assert.equal(r.matched, 1);
  assert.equal(r.createdSessions, 0);
  assert.equal(r.recordedAttendance, 0);
  assert.equal(r.plannedSessions, 1);
  assert.equal(r.plannedAttendance, 1);
  assert.equal(r.unmatchedEvents.length, 1);
  // 쓰기 호출 0회 단언
  assert.equal(h.writes.rpc.length, 0);
  assert.equal(h.writes.insert.length, 0);
  assert.equal(h.writes.patch.length, 0);
  assert.equal(h.writes.stateSet.length, 0);
  assert.equal(h.db.course_sessions.length, 0);
  assert.equal(h.db.course_attendance.length, 0);
});

// ═══════════════ 5. 자격증명 부재 · kill-switch · 정산 잠금 안전성 ═══════════════
test("구글 캘린더 자격증명 없음 · kill-switch · 정산 잠긴 달은 안전하게 no-op 처리", async () => {
  // 1) Google Calendar creds 없음 (calendar: null)
  const hNoCal = createHarness({ calendar: null });
  const rNoCal = await hNoCal.engine.sync();
  assert.equal(rNoCal.ok, true);
  assert.equal(rNoCal.enabled, false);
  assert.equal(rNoCal.reason, "calendar_unavailable");
  assert.equal(rNoCal.scanned, 0);
  assert.equal(hNoCal.writes.rpc.length, 0);

  // 2) env kill-switch
  const hEnvOff = createHarness({
    env: { CALENDAR_COURSE_SYNC_DISABLED: "1" },
    events: [{ id: "ev1", summary: "이무리 직강 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00") }],
  });
  const rEnvOff = await hEnvOff.engine.sync();
  assert.equal(rEnvOff.ok, true);
  assert.equal(rEnvOff.enabled, false);
  assert.equal(rEnvOff.reason, "env_disabled");
  assert.equal(hEnvOff.calCalls.length, 0);

  // 3) ops_state kill-switch
  const hOpsOff = createHarness({
    seed: { ops_state: { [CONFIG_KEY]: { enabled: false } } },
    events: [{ id: "ev1", summary: "이무리 직강 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00") }],
  });
  const rOpsOff = await hOpsOff.engine.sync();
  assert.equal(rOpsOff.ok, true);
  assert.equal(rOpsOff.enabled, false);
  assert.equal(rOpsOff.reason, "ops_state_disabled");
  assert.equal(hOpsOff.calCalls.length, 0);

  // 4) 정산 잠긴 달(period_locks) 차단
  const hLocked = createHarness({
    seed: { period_locks: [{ period: "2026-12", released_at: null }] },
    events: [{ id: "ev_lock", summary: "이무리 직강 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00") }],
  });
  const rLocked = await hLocked.engine.sync();
  assert.equal(rLocked.ok, true);
  assert.equal(rLocked.recordedAttendance, 0);
  assert.equal(rLocked.skipped, 1);
  assert.equal(hLocked.writes.rpc.length, 0);

  // 5) tick() 중 예외 발생해도 throw 하지 않고 안전하게 실패 객체 반환
  const hErr = createHarness({
    calendar: { list: async () => { throw new Error("google_network_down"); } },
  });
  const rErr = await hErr.engine.tick();
  assert.equal(rErr.ok, false);
  assert.equal(rErr.error, "sync_failed");
});

// ═══════════════ 6. POST /api/jarvis/calendar-sync 라우트 인증 · 응답 검증 ═══════════════
test("POST /api/jarvis/calendar-sync — 인증(401/403/200) · ?dryRun=1 · 멱등 실행 · 잘못된 쿼리(400)", async () => {
  const h = createHarness({
    events: [
      { id: "ev_http_1", summary: "이무리 직강 김가짜", startAt: ISO("2026-12-09T13:00:00"), endAt: ISO("2026-12-09T16:00:00"), allDay: false, status: "confirmed" },
      { id: "ev_http_skip", summary: "원천세", startAt: ISO("2026-12-09T10:00:00"), endAt: ISO("2026-12-09T11:00:00"), allDay: false, status: "confirmed" },
    ],
  });
  const { app, dispatch } = createFakeApp();
  mountCalendarCourseSync(app, h.deps);

  // 1) 인증 없음 → 401
  const r401 = await dispatch("POST", ENDPOINT);
  assert.equal(r401.status, 401);
  assert.equal(r401.body.error.code, "login_required");

  // 2) 틀린 키 → 403
  const r403Key = await dispatch("POST", ENDPOINT, { headers: { "x-admin-key": "wrong-key" } });
  assert.equal(r403Key.status, 403);
  assert.equal(r403Key.body.error.code, "owner_only");

  // 3) 오너 아닌 JWT → 403
  const r403Jwt = await dispatch("POST", ENDPOINT, { headers: { authorization: "Bearer staff-jwt" } });
  assert.equal(r403Jwt.status, 403);
  assert.equal(r403Jwt.body.error.code, "owner_only");

  // 4) 잘못된 lookbackHours → 400
  const r400 = await dispatch("POST", ENDPOINT, { headers: { "x-admin-key": OWNER_KEY }, query: { lookbackHours: "999" } });
  assert.equal(r400.status, 400);
  assert.equal(r400.body.error.code, "invalid_query");

  // 5) x-admin-key + ?dryRun=1 → 200 · 쓰기 0회
  const rDry = await dispatch("POST", ENDPOINT, { headers: { "x-admin-key": OWNER_KEY }, query: { dryRun: "1" } });
  assert.equal(rDry.status, 200);
  assert.equal(rDry.body.ok, true);
  assert.equal(rDry.body.dryRun, true);
  assert.equal(rDry.body.scanned, 2);
  assert.equal(rDry.body.matched, 1);
  assert.equal(rDry.body.createdSessions, 0);
  assert.equal(rDry.body.recordedAttendance, 0);
  assert.equal(rDry.body.plannedSessions, 1);
  assert.equal(rDry.body.plannedAttendance, 1);
  assert.equal(h.writes.rpc.length, 0);

  // 6) 오너 JWT 실실행 → 200 · 1세션 + 1출석
  const rLive = await dispatch("POST", ENDPOINT, { headers: { authorization: "Bearer owner-jwt" } });
  assert.equal(rLive.status, 200);
  assert.equal(rLive.body.ok, true);
  assert.equal(rLive.body.scanned, 2);
  assert.equal(rLive.body.matched, 1);
  assert.equal(rLive.body.createdSessions, 1);
  assert.equal(rLive.body.recordedAttendance, 1);
  assert.equal(rLive.body.skipped, 1);
  assert.deepEqual(rLive.body.unmatchedEvents, []);

  // 7) 즉시 재호출 → 0 중복
  const rAgain = await dispatch("POST", ENDPOINT, { headers: { "x-admin-key": OWNER_KEY } });
  assert.equal(rAgain.status, 200);
  assert.equal(rAgain.body.createdSessions, 0);
  assert.equal(rAgain.body.recordedAttendance, 0);
  assert.equal(h.db.ops_state[STATE_KEY].processedEvents.ev_http_1.recorded, 1);
});

test("findMatchingSession — 같은 날 ±90분 밖 회차는 별도 회차로 구분하고, 태그 매칭은 최우선 재사용", () => {
  const sessions = [
    { id: 1, held_on: "2026-12-09", start_time: "10:00", status: "done", memo: null },
    { id: 2, held_on: "2026-12-09", start_time: "15:00", status: "done", memo: "cal:ev_special" },
  ];
  // 10:00 기준 11:20 (80분 차이) → id 1 매칭
  assert.equal(findMatchingSession(sessions, 11 * 60 + 20, "ev_other")?.id, 1);
  // 13:00 기준(10:00과 180분, 15:00과 120분) → 매칭 없음
  assert.equal(findMatchingSession(sessions, 13 * 60, "ev_other"), null);
  // 시간이 멀어도 cal:ev_special 태그가 일치하면 id 2 재사용
  assert.equal(findMatchingSession(sessions, 20 * 60, "ev_special")?.id, 2);
});

// ═══════════════ 1시간 칸(정원 2명 이상) — 자동으로 적지 않고 원장에게 남긴다 ═══════════════
const EV = (id, who, from, to) => ({ id, summary: `이무리 직강 ${who}`, startAt: ISO(`2026-12-09T${from}:00`), endAt: ISO(`2026-12-09T${to}:00`), allDay: false, status: "confirmed" });
const SLOT = (id, at, min, capacity = 3, status = "open") => ({ id, trainer_id: 1, slot_start: ISO(`2026-12-09T${at}:00`), duration_min: min, capacity, lesson_type: "course", status, course_level: null });
const HOURS = [SLOT(711, "11:00", 60), SLOT(712, "12:00", 60), SLOT(713, "13:00", 60), SLOT(714, "14:00", 60)];
const wrote = (h) => [h.writes.rpc.length, h.writes.insert.length, h.writes.patch.length];
// 원장이 앱에서 그 칸에 적은 출석(같은 날 1시간 칸 세 개까지 1회라 뒤 칸은 0회)
const byOwner = (h, slotId, courseId, units) => {
  const id = 9000 + h.db.course_sessions.length, slot = h.db.trainer_slots.find((s) => s.id === slotId), at = Date.parse(slot.slot_start);
  h.db.course_sessions.push({ id, held_on: mod.kstDate(at), start_time: mod.kstHHMM(at), duration_min: slot.duration_min, kind: "group", label: null, status: "done", source: "panel", slot_id: slotId, trainer_id: 1, memo: null });
  h.db.course_attendance.push({ id: id + 500, session_id: id, course_id: courseId, units, units_auto: units, status: "done" });
};

test("1시간 칸 네 개를 이어 들은 날 — 일정이 칸마다 있든 하나로 있든 아무것도 안 적고, 마지막 칸이 끝난 뒤 하루치를 한 통으로 알린다", async () => {
  for (const events of [
    [EV("h1", "김가짜", "11:00", "12:00"), EV("h2", "김가짜", "12:00", "13:00"), EV("h3", "김가짜", "13:00", "14:00"), EV("h4", "김가짜", "14:00", "15:00")],
    [EV("h_all", "김가짜", "11:00", "15:00")],
  ]) {
    const h = createHarness({ events, seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
    h.clock.now = T("2026-12-09T13:30:00");                                            // 아직 뒤 칸이 남았다
    await h.engine.sync();
    assert.deepEqual([wrote(h), h.dms.length], [[0, 0, 0], 0], "뒤 칸이 끝나기 전에는 알리지도 않는다");
    h.clock.now = T("2026-12-09T15:11:00");
    const r = await h.engine.sync();
    assert.deepEqual([r.recordedAttendance, r.createdSessions, r.leftForOwner, r.ownerNotices, wrote(h)], [0, 0, events.length, 1, [0, 0, 0]]);
    assert.match(h.dms[0], /12월 9일 11:00, 12:00, 13:00, 14:00/);
    assert.ok(!h.dms[0].includes("김가짜"), "이름은 적지 않는다");
    await h.engine.sync();
    await h.engine.sync();
    assert.equal(h.dms.length, 1, "같은 날을 두 번 알리지 않는다");
  }
});

test("원장이 1시간 칸마다 이미 적은 날 — 두 번 적지 않고 알리지도 않는다(이력을 지우고 다시 돌려도)", async () => {
  const h = createHarness({ events: [EV("h_all", "김가짜", "11:00", "15:00"), EV("h2", "박테스트", "12:00", "13:00")], seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
  [[711, 1], [712, 0], [713, 0], [714, 1]].forEach(([s, u]) => byOwner(h, s, 201, u));
  byOwner(h, 712, 202, 1);                                                              // 한 칸만 듣고 간 사람
  const before = JSON.stringify(h.db.course_attendance);
  await h.engine.sync();
  h.db.ops_state = {};
  await h.engine.sync();
  assert.deepEqual([JSON.stringify(h.db.course_attendance) === before, wrote(h), h.dms], [true, [0, 0, 0], []]);
});

test("1시간 칸 가운데 일부만 적힌 날 — 적힌 것은 그대로 두고 빈 칸만 알린다 · 일정에 있는데 한 칸도 안 적힌 사람이 있으면 그 칸들을 알린다", async () => {
  const some = createHarness({ events: [EV("h_all", "김가짜", "11:00", "15:00")], seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
  [711, 712, 713].forEach((s, i) => byOwner(some, s, 201, i ? 0 : 1));
  await some.engine.sync();
  assert.deepEqual([wrote(some), some.db.course_attendance.length, some.dms.length], [[0, 0, 0], 3, 1]);
  assert.match(some.dms[0], /12월 9일 14:00\*\*/);
  const other = createHarness({ events: [EV("h1", "박테스트", "11:00", "12:00")], seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
  byOwner(other, 711, 201, 1);
  await other.engine.sync();
  assert.deepEqual([wrote(other), other.dms.length], [[0, 0, 0], 1]);
});

test("알림을 못 보냈으면 다음 차례에 다시 · 미리 보기(dryRun)는 알리지 않는다", async () => {
  let up = false;
  const h = createHarness({ dmOk: () => up, events: [EV("h1", "김가짜", "11:00", "12:00")], seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
  const dry = await h.engine.sync({ dryRun: true });
  assert.deepEqual([dry.leftForOwner, dry.plannedAttendance, h.dms.length, h.writes.stateSet.length], [1, 0, 0, 0]);
  await h.engine.sync();
  assert.equal(h.dms.length, 0);
  up = true;
  await h.engine.sync();
  await h.engine.sync();
  assert.deepEqual([h.dms.length, wrote(h)], [1, [0, 0, 0]]);
});

test("3시간 칸 날은 전과 똑같다 — 그 칸으로 한 번 적고 칸을 닫는다 · 같은 날 저녁에 1시간 칸이 열려 있어도 같다", async () => {
  const run = async (more) => {
    const h = createHarness({ events: [EV("m3", "김가짜", "07:00", "10:00")], seed: { trainer_slots: [SLOT(700, "07:00", 180), ...more] } });
    const r = await h.engine.sync();
    await h.engine.sync();
    h.db.ops_state = {};
    await h.engine.sync();                                                              // 이력이 없어도 두 번 안 적는다
    return { r, h };
  };
  for (const more of [[], [SLOT(721, "17:00", 60), SLOT(722, "18:00", 60)]]) {
    const { r, h } = await run(more);
    assert.deepEqual([r.createdSessions, r.recordedAttendance, r.skipped, "leftForOwner" in r], [1, 1, 0, false]);
    assert.deepEqual(h.writes.rpc.map((x) => x.args), [{ p_trainer_id: 1, p_slot_id: 700, p_present: [101], p_held_on: "2026-12-09", p_level: null, p_start_time: null,
      p_duration_min: null, p_actor: "jarvis:calendar-sync", p_same_day_ok: false, p_mark_absent: false }]);
    assert.deepEqual([h.db.course_attendance.map((a) => a.units), h.db.trainer_slots[0].status, h.dms], [[1], "closed", []]);
  }
});

test("정원 1명인 1시간 칸(개인레슨)은 묶이는 칸이 아니라 전처럼 적는다", async () => {
  const h = createHarness({ events: [EV("solo", "김가짜", "11:00", "12:00")], seed: { trainer_slots: [SLOT(730, "11:00", 60, 1)] } });
  const r = await h.engine.sync();
  assert.deepEqual([r.recordedAttendance, h.writes.rpc[0].args.p_slot_id, h.dms.length], [1, 730, 0]);
});

test("3시간 수업인데 같은 날 1시간 칸에만 적힌 사람 — 이미 적은 것으로 넘기지 않고 원장에게 남긴다 · 같이 들은 다른 사람은 그대로 적힌다", async () => {
  const h = createHarness({ events: [EV("m3", "김가짜, 박테스트", "07:00", "10:00")], seed: { trainer_slots: [SLOT(700, "07:00", 180), ...HOURS.map((s) => ({ ...s }))] } });
  byOwner(h, 711, 201, 1);
  const r = await h.engine.sync();
  assert.deepEqual([r.recordedAttendance, h.writes.rpc.map((x) => x.args.p_present), h.dms.length], [1, [[102]], 1]);
  assert.match(h.dms[0], /12월 9일 07:00/);
  await h.engine.sync();
  assert.deepEqual([h.writes.rpc.length, h.dms.length], [1, 1]);
});

// ── 같은 날 1시간 칸과 긴 칸이 가까이 있을 때 ── [1시간 칸 시작, 끝, 긴 칸 시작, 끝, 긴 칸 분]
const NEAR = [
  ["13:00", "14:00", "14:00", "17:00", 180],                                            // 바로 붙은 칸
  ["13:00", "14:00", "14:30", "17:30", 180], ["12:30", "13:30", "14:00", "17:00", 180],  // 30분 떨어진 칸
  ["17:00", "18:00", "14:00", "17:00", 180], ["17:30", "18:30", "14:00", "17:00", 180],  // 긴 수업 뒤에 1시간 칸
  ["17:00", "18:00", "15:30", "17:00", 90],                                             // 시작이 꼭 90분 차이 나는 짧은 앞 수업
];
const nearDay = ([a, b, c, d, min], events) => {
  const h = createHarness({ events, seed: { trainer_slots: [SLOT(740, a, 60), SLOT(750, c, min)] } });
  h.clock.now = T("2026-12-09T19:00:00");
  return h;
};
const sent = (h) => h.writes.rpc.map((x) => [x.args.p_slot_id, x.args.p_present]);

test("1시간 칸 출석을 원장이 먼저 적어도 가까운 긴 수업은 따로 본다 — 긴 수업에만 온 분은 긴 칸에 적히고, 둘 다 들은 분은 긴 칸 시각으로 원장에게 남긴다", async () => {
  for (const day of NEAR) {
    const [a, b, c, d] = day, name = day.join(" ");
    const h = nearDay(day, [EV("hour", "김가짜", a, b), EV("long", "김가짜, 박테스트", c, d)]);
    byOwner(h, 740, 201, 1);
    const r = await h.engine.sync();
    assert.deepEqual([r.recordedAttendance, sent(h), h.dms.length], [1, [[750, [102]]], 1], name);
    assert.ok(h.dms[0].includes(`12월 9일 ${c}**`), name);
    await h.engine.sync();
    assert.deepEqual([h.writes.rpc.length, h.dms.length], [1, 1], name);
  }
});

test("아무도 안 적은 날 — 긴 수업은 긴 칸에 한 번 저절로 적히고, 1시간 칸은 원장에게 남긴다", async () => {
  for (const day of NEAR) {
    const [a, b, c, d] = day, name = day.join(" ");
    const h = nearDay(day, [EV("hour", "김가짜", a, b), EV("long", "김가짜", c, d)]);
    await h.engine.sync();
    await h.engine.sync();
    assert.deepEqual([sent(h), h.db.course_attendance.length, h.dms.length], [[[750, [101]]], 1, 1], name);
    assert.ok(h.dms[0].includes(`12월 9일 ${a}**`), name);
  }
});

test("일정 하나가 1시간 칸과 긴 칸을 함께 덮으면 긴 칸 출석도 따로 본다", async () => {
  for (const [day, from, to] of [[NEAR[0], "13:00", "17:00"], [NEAR[3], "14:00", "18:00"]]) {
    const [hour, , long] = day, both = [hour, long].sort().join(", ");
    for (const [done, want] of [[[], both], [[740], long], [[750], hour], [[740, 750], null]]) {
      const h = nearDay(day, [EV("one", "김가짜", from, to)]), name = `${from} ${done}`;
      done.forEach((s) => byOwner(h, s, 201, 1));
      await h.engine.sync();
      await h.engine.sync();
      assert.deepEqual([wrote(h), h.dms.length], [[0, 0, 0], want ? 1 : 0], name);
      if (want) assert.ok(h.dms[0].includes(`12월 9일 ${want}**`), name);
    }
  }
});

test("일정이 1시간 칸보다 1시간 이상 길면 칸 없는 시간도 원장에게 한 줄로 알린다 — 조금 길거나 그 시간이 따로 적혀 있으면 조용하다", async () => {
  // [1시간 칸, 일정 시작, 끝, 1시간 칸에 적혔나, 그 시간이 칸 없이 적혔나, 알릴 시각, 칸 없는 시각]
  for (const [slot, from, to, done, apart, want, gap] of [
    ["16:00", "14:00", "17:00", true, false, "14:00", "14:00"], ["14:00", "14:00", "17:00", true, false, "15:00", "15:00"],
    ["16:00", "14:00", "17:00", false, false, "14:00, 16:00", "14:00"], ["16:00", "14:00", "17:00", true, true, null],
    ["16:00", "16:00", "17:30", true, false, null], ["16:00", "15:30", "17:00", false, false, "16:00", null],
  ]) {
    const h = createHarness({ events: [EV("one", "김가짜", from, to)], seed: { trainer_slots: [SLOT(740, slot, 60)] } }), name = [slot, from, to, done, apart].join(" ");
    if (done) byOwner(h, 740, 201, 1);
    if (apart) {
      h.db.course_sessions.push({ id: 9100, held_on: "2026-12-09", start_time: "14:00", duration_min: 120, kind: "group", label: "초급반", status: "done", source: "panel", slot_id: null, trainer_id: 1, memo: null });
      h.db.course_attendance.push({ id: 9600, session_id: 9100, course_id: 201, units: 1, units_auto: 1, status: "done" });
    }
    await h.engine.sync();
    await h.engine.sync();
    assert.deepEqual([wrote(h), h.dms.length], [[0, 0, 0], want ? 1 : 0], name);
    if (!want) continue;
    assert.ok(h.dms[0].includes(`12월 9일 ${want}**`), name);
    if (gap) assert.ok(h.dms[0].includes(`· 12월 9일 ${gap}에는 열린 칸이 없어`), name); else assert.doesNotMatch(h.dms[0], /열린 칸이 없어/, name);
  }
});

test("1시간 칸이 없는 날도 일정이 덮는 칸에 적는다 — 90분 차이로 붙은 앞 칸의 회차에도, 시작이 더 가까운 뒤 칸에도 적지 않는다", async () => {
  const next = createHarness({ events: [EV("b", "박테스트", "15:30", "17:00")], seed: { trainer_slots: [SLOT(751, "14:00", 90), SLOT(752, "15:30", 90)] } });
  byOwner(next, 751, 201, 1);
  await next.engine.sync();
  assert.deepEqual([sent(next), next.dms.length], [[[752, [102]]], 0]);
  const late = createHarness({ events: [EV("a", "김가짜", "15:20", "16:50")], seed: { trainer_slots: [SLOT(753, "14:00", 150), SLOT(754, "16:30", 90)] } });
  await late.engine.sync();
  assert.deepEqual([sent(late), late.dms.length], [[[753, [101]]], 0]);
});

test("긴 수업 일정을 10분 일찍 적어 앞 1시간 칸에 살짝 걸쳐도 긴 칸 수업으로 본다", async () => {
  const h = nearDay(NEAR[0], [EV("long", "김가짜, 박테스트", "13:50", "17:00")]);
  byOwner(h, 740, 201, 1);
  await h.engine.sync();
  assert.deepEqual([sent(h), h.dms.length], [[[750, [102]]], 1]);
  assert.match(h.dms[0], /12월 9일 14:00\*\*/);
});

test("칸이 없는 일정이 1시간 칸 바로 뒤에 있을 때 — 짧으면 적지 않고 원장에게 남기고, 긴 수업이면 칸 없이 전처럼 적는다", async () => {
  for (const [to, rpc, dms] of [["15:00", [], 1], ["17:00", [[null, [102]]], 0]]) {
    const h = createHarness({ events: [EV("free", "박테스트", "14:00", to)], seed: { trainer_slots: [SLOT(740, "13:00", 60)] } });
    byOwner(h, 740, 201, 1);
    await h.engine.sync();
    await h.engine.sync();
    assert.deepEqual([sent(h), h.dms.length], [rpc, dms], to);
    if (dms) assert.match(h.dms[0], /12월 9일 14:00\*\*/);
  }
});

test("밤 12시를 넘는 1시간 칸 — 다음 날 칸에 적은 출석도 보고, 안 적힌 칸은 제 날짜로 알린다", async () => {
  const ev = { ...EV("night", "김가짜", "23:00", "23:30"), endAt: ISO("2026-12-10T01:00:00") };
  for (const [done, want] of [[[761, 762], null], [[761], "12월 10일 00:00"], [[], "12월 9일 23:00, 12월 10일 00:00"]]) {
    const h = createHarness({ events: [ev], seed: { trainer_slots: [SLOT(761, "23:00", 60), { ...SLOT(762, "23:00", 60), slot_start: ISO("2026-12-10T00:00:00") }] } });
    h.clock.now = T("2026-12-10T01:11:00");
    done.forEach((s, i) => byOwner(h, s, 201, i ? 0 : 1));
    await h.engine.sync();
    assert.deepEqual([wrote(h), h.dms.length], [[0, 0, 0], want ? 1 : 0], String(done));
    if (want) assert.ok(h.dms[0].includes(`적어줘: ${want}**`), String(done));
  }
});

test("알린 뒤 처리 이력을 저장하지 못해도 10분마다 또 알리지 않고, 저장이 되면 그때 남긴다", async () => {
  let up = false;
  const h = createHarness({ stateOk: () => up, events: [EV("h1", "김가짜", "11:00", "12:00")], seed: { trainer_slots: HOURS.map((s) => ({ ...s })) } });
  await h.engine.sync();
  await h.engine.sync();
  assert.deepEqual([h.dms.length, h.db.ops_state[STATE_KEY]], [1, undefined]);
  up = true;
  await h.engine.sync();
  assert.deepEqual([h.dms.length, h.db.ops_state[STATE_KEY].processedEvents.h1.status], [1, "left_for_owner"]);
  const n = h.writes.stateSet.length;
  await h.engine.sync();
  assert.deepEqual([h.dms.length, h.writes.stateSet.length], [1, n], "저장된 뒤에는 다시 쓰지 않는다");
});

test("직강 칸을 못 읽으면 아무것도 안 적고 다음 차례에 다시 본다", async () => {
  const h = createHarness({ events: [EV("m3", "김가짜", "07:00", "10:00")], seed: { trainer_slots: null } });
  const r = await h.engine.sync();
  assert.deepEqual([r.recordedAttendance, r.details[0].reason, wrote(h)], [0, "slots_unavailable", [0, 0, 0]]);
  h.db.trainer_slots = [SLOT(700, "07:00", 180)];
  assert.equal((await h.engine.sync()).recordedAttendance, 1);
});
