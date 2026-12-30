// node --test scripts/slot-sync-routes.test.cjs — 원장 칸 열기 · 닫기 · 동기화 · 요청 큐 · 명단 · 유비서 조회 라우트(slot-sync.cjs)
//   진짜 라우트(오너 토큰 게이트 · body 화이트리스트 · 멱등 동기화)를 가짜 PostgREST 위에 띄운다.
//   가짜 DB 는 select= 로 고른 칸만 돌려준다 — 코드가 안 고른 칸을 쓰면 시험이 깨진다.
//   open_trainer_slots · cancel_slot 은 §47 · §23 의 겹침 · 상태 규칙만 흉내 낸다(격자 · 길이 검사는 서버 코드가 먼저 한다).
//   픽스처 값은 전부 가짜다(실제 이름 · id · 디스코드 id 금지). 시각은 KST 2026-12-04(금) 10:00 으로 고정한다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

process.env.SUPABASE_URL = "http://fake.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";

const T = (s) => Date.parse(`${s}+09:00`);
const ISO = (s) => new Date(T(s)).toISOString();
const NOW = T("2026-12-04T10:00");
const M = 60_000;

// ── 가짜 PostgREST(trainer-owner-routes.test.cjs 와 같은 축소판) ──
function splitTop(s) {
  const out = []; let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function parseSelect(sel) {
  const cols = [], embeds = {};
  for (const part of splitTop(sel)) {
    const m = part.match(/^(\w+)(!inner)?\((.*)\)$/);
    if (m) embeds[m[1]] = { cols: splitTop(m[3]), inner: !!m[2] }; else cols.push(part);
  }
  return { cols, embeds };
}
function cmp(a, b) {
  if (typeof a === "number") return a - Number(b);
  if (/T/.test(String(a)) || /T/.test(String(b))) return Date.parse(a) - Date.parse(b);
  return String(a).localeCompare(String(b));
}
function match(v, expr) {
  if (expr === "is.null") return v == null;
  if (expr === "not.is.null") return v != null;
  if (expr.startsWith("not.in.")) return !match(v, expr.slice(4));
  const i = expr.indexOf(".");
  const op = expr.slice(0, i), arg = expr.slice(i + 1);
  if (v == null && op !== "neq") return false;
  switch (op) {
    case "eq": return /T/.test(arg) && /T/.test(String(v)) ? Date.parse(v) === Date.parse(arg) : String(v) === arg;
    case "neq": return v == null || String(v) !== arg;
    case "in": return arg.slice(1, -1).split(",").includes(String(v));
    case "gte": return cmp(v, arg) >= 0;
    case "gt": return cmp(v, arg) > 0;
    case "lt": return cmp(v, arg) < 0;
    case "lte": return cmp(v, arg) <= 0;
    default: throw new Error(`fake: 모르는 연산 ${expr}`);
  }
}
const pick = (row, cols) => Object.fromEntries(cols.map((c) => {
  if (!(c in row)) throw new Error(`fake: 없는 칸 ${c}`);
  return [c, row[c]];
}));
const EMBED_FK = { trainer_slots: "slot_id" };
let db = {};
const calls = { select: [], rpc: [], write: [], dm: [] };
const state = {};
function parseQuery(query) {
  let sel = { cols: ["*"], embeds: {} }, limit = Infinity, offset = 0;
  const filters = [];
  for (const p of query.split("&")) {
    if (!p) continue;
    const i = p.indexOf("=");
    const k = p.slice(0, i), v = decodeURIComponent(p.slice(i + 1));
    if (k === "select") sel = parseSelect(v);
    else if (k === "limit") limit = Number(v);
    else if (k === "offset") offset = Number(v);
    else if (k === "order") continue;
    else filters.push([k, v]);
  }
  return { sel, limit, offset, filters };
}
const passes = (r, filters) => filters.every(([k, v]) => {
  const dot = k.indexOf(".");
  return match(dot > 0 ? r[k.slice(0, dot)]?.[k.slice(dot + 1)] : r[k], v);
});
async function sbSelect(table, query) {
  calls.select.push(`${table}?${query}`);
  const rows = db[table];
  if (!rows) { const e = new Error("supabase_select_404 · PGRST205"); e.status = 404; e.body = "PGRST205"; throw e; }
  const { sel, limit, offset, filters } = parseQuery(query);
  let out = rows.map((r) => ({ ...r }));
  for (const [emb, e] of Object.entries(sel.embeds)) {
    const fk = EMBED_FK[emb] || "slot_id";
    out = out.map((r) => ({ ...r, [emb]: (db[emb] || []).find((x) => x.id === r[fk]) || null })).filter((r) => !e.inner || r[emb]);
  }
  out = out.filter((r) => passes(r, filters)).slice(offset, offset + limit);
  return out.map((r) => {
    const base = sel.cols[0] === "*" ? { ...r } : pick(r, sel.cols);
    for (const [emb, e] of Object.entries(sel.embeds)) base[emb] = r[emb] ? pick(r[emb], e.cols) : null;
    return base;
  });
}
let nextId = 5000;
const live = (s) => s.status !== "cancelled";
const slotEnd = (s) => Date.parse(s.slot_start) + (s.duration_min || 30) * M;
const rpc = {
  // §47 — 트레이너 단위 겹침이면 slot_taken · 개인은 30분 칸 N개 · 그 밖은 한 덩어리
  open_trainer_slots: (a) => {
    const s = Date.parse(a.p_start), e = s + a.p_span_min * M;
    const clash = (db.trainer_slots || []).some((x) => x.trainer_id === a.p_trainer_id && live(x) && Date.parse(x.slot_start) < e && s < slotEnd(x));
    if (clash) return { error: "slot_taken" };
    const n = a.p_lesson_type === "personal" ? a.p_span_min / 30 : 1, dur = a.p_lesson_type === "personal" ? 30 : a.p_span_min;
    let first = null;
    for (let i = 0; i < n; i++) {
      const row = { id: nextId++, trainer_id: a.p_trainer_id, slot_start: new Date(s + i * dur * M).toISOString(), duration_min: dur,
                    lesson_type: a.p_lesson_type, capacity: a.p_lesson_type === "personal" ? 1 : a.p_capacity, status: "open" };
      first = first ?? row.id;
      db.trainer_slots.push(row);
    }
    return { created: n, firstId: first, durationMin: dur };
  },
  // §23 — 칸을 cancelled 로. (예약 되돌림은 서버가 **부르기 전에** 막는다 — 여기서는 예약이 있으면 시험이 실패하게 던진다)
  cancel_slot: (a) => {
    const s = (db.trainer_slots || []).find((x) => x.id === a.p_slot_id);
    if (!s) return { error: "not_found" };
    if (s.trainer_id !== a.p_trainer_id) return { error: "scope_denied" };
    if ((db.slot_bookings || []).some((b) => b.slot_id === s.id && ["booked", "pending_review"].includes(b.status))) throw new Error("test: 예약 칸에 cancel_slot 을 불렀다");
    s.status = "cancelled";
    return { cancelled: true, studentIds: [] };
  },
};
let fakeCalendar = null;
const deps = {
  sbSelect,
  sbInsert: async (table, row) => { calls.write.push(["insert", table, row]); const out = { id: nextId++, created_at: new Date(NOW).toISOString(), ...row }; (db[table] = db[table] || []).push(out); return out; },
  sbPatch: async (table, filter, patch) => {
    calls.write.push(["patch", table, filter, patch]);
    const { filters } = parseQuery(filter);
    const hit = (db[table] || []).filter((r) => passes(r, filters));
    for (const r of hit) Object.assign(r, patch);
    return hit.map((r) => ({ ...r }));
  },
  sbRpc: async (fn, args) => { calls.rpc.push([fn, args]); const f = rpc[fn]; if (!f) throw new Error(`fake: 모르는 함수 ${fn}`); return f(args); },
  limit: () => (_req, _res, next) => next(),
  // 오너 토큰 = 기존 사이트 JWT. 가짜: Bearer owner-token → 오너 · staff-token → 스태프(오너 아님) · 그 밖 → 로그인 없음
  getUser: (req) => { const t = (req.headers.authorization || "").replace(/^Bearer /, ""); return t === "owner-token" ? { id: "900000000000000001", name: "owner", isStaff: true } : t === "staff-token" ? { id: "900000000000000002", name: "staffy", isStaff: true } : null; },
  reqOwner: (req) => { const t = (req.headers.authorization || "").replace(/^Bearer /, ""); return t === "owner-token" ? { id: "900000000000000001", name: "owner" } : t === "staff-token" ? false : null; },
  discordDM: async (id, text) => { calls.dm.push([id, text]); return true; },
  stateGet: async (k) => state[k] ?? null,
  stateSet: async (k, v) => { state[k] = v; },
  now: () => NOW,
  calendar: () => fakeCalendar,
};

const app = express();
app.use(express.json());
require("../slot-sync.cjs")(app, deps);
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const OWNER = { authorization: "Bearer owner-token" };
async function call(method, path, { body, headers = OWNER } = {}) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
}

// ── 픽스처 — 오너(staff 1) · 트레이너(staff 22) · 수강생 3명(+ 테스트 계정 106) ──
function seed() {
  fakeCalendar = null;
  nextId = 5000;
  calls.select.length = calls.rpc.length = calls.write.length = calls.dm.length = 0;
  for (const k of Object.keys(state)) delete state[k];
  state["slot_sync:rules"] = { whitelist: [{ weekday: "fri", start: "19:00", end: "23:00" }, { weekday: "sat", start: "13:00", end: "18:00" }], bufferMin: 30 };
  db = {
    staff: [
      { id: 1, name: "원장", role: "owner", active: true, discord_id: "900000000000000001" },
      { id: 22, name: "코치", role: "trainer", active: true, discord_id: "900000000000000002" },
      { id: 3, name: "옛코치", role: "trainer", active: false, discord_id: "900000000000000003" },
    ],
    students: [
      { id: 11, name: "가수강", discord_id: "700000000000000011", trainer_id: 1, status: "active", carry_games: 0, merged_into: null },
      { id: 12, name: "나수강", discord_id: "700000000000000012", trainer_id: 22, status: "active", carry_games: 2, merged_into: null },
      { id: 13, name: "다수강", discord_id: "700000000000000013", trainer_id: 1, status: "paused", carry_games: 0, merged_into: null },
      { id: 106, name: "앱 테스트용", discord_id: null, trainer_id: 1, status: "active", carry_games: 0, merged_into: null },
      { id: 99, name: "수료생", discord_id: "700000000000000099", trainer_id: 1, status: "done", carry_games: 0, merged_into: null },
    ],
    lesson_enrollments: [
      { id: 1, student_id: 11, games_total: 20, trainer_id: 1, status: "active" },
      { id: 2, student_id: 12, games_total: 10, trainer_id: 22, status: "active" },
      { id: 3, student_id: 13, games_total: 10, trainer_id: 1, status: "done" },
      { id: 4, student_id: 106, games_total: 5, trainer_id: 1, status: "active" },
    ],
    lesson_sessions: [
      { id: 1, student_id: 11, trainer_id: 1, games: 5, played_at: "2026-11-20", created_by: "bot", memo: null },
      { id: 2, student_id: 11, trainer_id: 1, games: 3, played_at: "2026-11-28", created_by: "bot", memo: null },
      { id: 3, student_id: 11, trainer_id: 1, games: 1, played_at: "2026-12-01", created_by: "adjreq:7", memo: null },   // 조정 행 — 최근 수업일에서 뺀다
      { id: 4, student_id: 12, trainer_id: 22, games: 4, played_at: "2026-11-30", created_by: "bot", memo: null },
      { id: 5, student_id: 13, trainer_id: 1, games: 10, played_at: "2026-10-01", created_by: "bot", memo: null },
    ],
    trainer_slots: [
      { id: 101, trainer_id: 1, slot_start: ISO("2026-12-04T19:30"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "closed" },  // 가수강 예약(머리)
      { id: 102, trainer_id: 1, slot_start: ISO("2026-12-04T20:00"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "closed" },  // 가수강 예약(꼬리)
      { id: 103, trainer_id: 1, slot_start: ISO("2026-12-04T20:30"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "open" },    // 빈 칸 · 일정과 겹침
      { id: 104, trainer_id: 1, slot_start: ISO("2026-12-04T22:00"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "open" },    // 빈 칸 · 겹침 없음
      { id: 105, trainer_id: 1, slot_start: ISO("2026-12-05T15:00"), duration_min: 60, lesson_type: "participate", capacity: 4, status: "open" }, // 그룹(1명 참여)
      { id: 106, trainer_id: 1, slot_start: ISO("2026-12-04T11:00"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "open" },    // 마감 안쪽(지금 10:00)
      { id: 107, trainer_id: 22, slot_start: ISO("2026-12-04T21:00"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "open" },    // 다른 트레이너
      { id: 108, trainer_id: 1, slot_start: ISO("2026-12-05T20:00"), duration_min: 30, lesson_type: "personal", capacity: 1, status: "cancelled" },
    ],
    slot_bookings: [
      { id: 501, slot_id: 101, student_id: 11, games_held: 5, duration_min: 60, status: "booked", span_head_id: null },
      { id: 502, slot_id: 102, student_id: 11, games_held: 0, duration_min: null, status: "booked", span_head_id: 501 },
      { id: 503, slot_id: 105, student_id: 12, games_held: 0, duration_min: null, status: "booked", span_head_id: null },
    ],
    payments: [
      { id: 1, student_id: 11, paid_at: "2026-11-01", amount: 200000, games: 20, kind: "lesson" },
      { id: 2, student_id: 12, paid_at: "2026-12-01", amount: 100000, games: 10, kind: "lesson" },
    ],
    consults: [
      { id: 1, student_name: "상담생", student_id: null, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: ISO("2026-12-05T11:00"), duration_min: 90, handler_id: 1, trainer_id: null, registered_by: null, paid_status: "paid" },
      { id: 3, student_name: "입금전", student_id: null, kind: "consult", consult_type: "level_test", status: "scheduled", scheduled_at: ISO("2026-12-05T13:00"), duration_min: 90, handler_id: 1, trainer_id: null, registered_by: "site_deposit_first", paid_status: "unpaid" },   // 입금 뒤 신청(§9.93) — 브리핑에 안 나온다
      { id: 2, student_name: "취소생", student_id: null, kind: "consult", consult_type: "level_test", status: "cancelled", scheduled_at: ISO("2026-12-04T14:00"), duration_min: 90, handler_id: 1, trainer_id: null, registered_by: null, paid_status: "paid" },
    ],
    slot_open_requests: [],
  };
}

// ═══════════════ 인증 ═══════════════
test("오너 토큰 게이트 — 토큰 없음 401 · 스태프(오너 아님) 403 · 오너 200 · 유비서 라우트도 같은 게이트", async () => {
  seed();
  for (const p of ["/api/owner/slots/rules", "/api/owner/slot-requests", "/api/owner/students/active", "/api/yubi-academy/owner-briefing", "/api/yubi-academy/available-slots"]) {
    const none = await call("GET", p, { headers: {} });
    assert.equal(none.status, 401, p); assert.equal(none.body.error.code, "login_required");
    const staff = await call("GET", p, { headers: { authorization: "Bearer staff-token" } });
    assert.equal(staff.status, 403, p); assert.equal(staff.body.error.code, "owner_only");
  }
  const sync = await call("POST", "/api/owner/slots/sync", { headers: { authorization: "Bearer staff-token" }, body: { busy: [] } });
  assert.equal(sync.status, 403);
  assert.equal(calls.rpc.length, 0);                              // 거절된 요청은 DB 함수에 닿지 않는다
  const ok = await call("GET", "/api/owner/slots/rules");
  assert.equal(ok.status, 200); assert.equal(ok.body.leadMin, 180); assert.equal(ok.body.bufferMin, 30); assert.equal(ok.body.whitelist.length, 2);
});

// ═══════════════ 규칙 ═══════════════
test("PUT /slots/rules — 화이트리스트 · 버퍼 저장 · 격자 밖은 400 · 모르는 키 400", async () => {
  seed();
  const bad = await call("PUT", "/api/owner/slots/rules", { body: { whitelist: [{ weekday: 1, start: "10:10", end: "12:00" }] } });
  assert.equal(bad.status, 400); assert.equal(bad.body.error.code, "invalid_whitelist");
  const badKey = await call("PUT", "/api/owner/slots/rules", { body: { foo: 1 } });
  assert.equal(badKey.status, 400); assert.equal(badKey.body.error.key, "foo");
  const ok = await call("PUT", "/api/owner/slots/rules", { body: { whitelist: [{ weekday: "mon", start: "20:00", end: "23:00" }], bufferMin: 0 } });
  assert.equal(ok.status, 200);
  assert.deepEqual(state["slot_sync:rules"].whitelist, [{ weekday: 1, start: "20:00", end: "23:00" }]);
  assert.equal(state["slot_sync:rules"].bufferMin, 0);
  assert.equal(state["slot_sync:rules"].updatedBy, "owner:900000000000000001");
});

// ═══════════════ 열기 · 닫기 ═══════════════
test("POST /slots/open — §47 을 부르고 · 격자 밖 400 · 과거 409 · 이미 열린 자리는 alreadyOpen(멱등)", async () => {
  seed();
  const off = await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-06T13:10"), durationMin: 60 } });
  assert.equal(off.status, 400);
  const past = await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-03T13:00"), durationMin: 60 } });
  assert.equal(past.status, 409); assert.equal(past.body.error.code, "slot_in_past");
  const ok = await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-06T13:00"), durationMin: 60 } });
  assert.equal(ok.status, 200); assert.equal(ok.body.created, 2); assert.equal(ok.body.trainerId, 1);
  assert.deepEqual(calls.rpc.at(-1), ["open_trainer_slots", { p_trainer_id: 1, p_start: ISO("2026-12-06T13:00"), p_span_min: 60, p_lesson_type: "personal", p_capacity: 1 }]);
  const again = await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-06T13:00"), durationMin: 60 } });
  assert.equal(again.status, 200); assert.equal(again.body.created, 0); assert.equal(again.body.alreadyOpen, true);
  // 예약 칸 위에 열기 → slot_taken 409(덮어쓰기 없음)
  const taken = await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-04T19:30"), durationMin: 60 } });
  assert.equal(taken.status, 409); assert.equal(taken.body.error.code, "slot_taken");
  // 다른 트레이너 지정 · 비활성 트레이너 404
  const other = await call("POST", "/api/owner/slots/open", { body: { trainerId: 22, startAt: ISO("2026-12-06T15:00"), durationMin: 30 } });
  assert.equal(other.status, 200); assert.equal(other.body.trainerId, 22);
  const gone = await call("POST", "/api/owner/slots/open", { body: { trainerId: 3, startAt: ISO("2026-12-06T15:00"), durationMin: 30 } });
  assert.equal(gone.status, 404);
});

test("POST /slots/close — 예약 칸은 409 slot_booked(함수 호출 0) · 빈 칸은 cancel_slot · 취소 칸은 already", async () => {
  seed();
  const booked = await call("POST", "/api/owner/slots/close", { body: { slotId: 101 } });
  assert.equal(booked.status, 409); assert.equal(booked.body.error.code, "slot_booked"); assert.equal(booked.body.error.bookings, 1);
  const tail = await call("POST", "/api/owner/slots/close", { body: { startAt: ISO("2026-12-04T20:00") } });   // 꼬리 칸도 예약 칸
  assert.equal(tail.status, 409);
  assert.equal(calls.rpc.filter(([f]) => f === "cancel_slot").length, 0);
  const ok = await call("POST", "/api/owner/slots/close", { body: { slotId: 103 } });
  assert.equal(ok.status, 200); assert.equal(ok.body.closed, true); assert.equal(ok.body.already, false);
  assert.equal(db.trainer_slots.find((s) => s.id === 103).status, "cancelled");
  const again = await call("POST", "/api/owner/slots/close", { body: { slotId: 103 } });
  assert.equal(again.status, 200); assert.equal(again.body.already, true);
  const none = await call("POST", "/api/owner/slots/close", { body: { slotId: 9999 } });
  assert.equal(none.status, 404);
  // 예약은 한 건도 안 바뀌었다(판수 · 선차감 불변)
  assert.deepEqual(db.slot_bookings.map((b) => b.status), ["booked", "booked", "booked"]);
});

// ═══════════════ 동기화 ═══════════════
test("POST /slots/sync — busy 와 겹치는 빈 칸만 닫고 · 예약 칸은 지키고 · 화이트리스트 빈 시간을 열고 · 두 번째는 아무것도 안 한다", async () => {
  seed();
  const busy = [{ start: ISO("2026-12-04T19:00"), end: ISO("2026-12-04T20:30") }];   // 버퍼 30 → 18:30~21:00
  const dry = await call("POST", "/api/owner/slots/sync", { body: { from: "2026-12-04", to: "2026-12-05", busy, dryRun: true } });
  assert.equal(dry.status, 200);
  assert.deepEqual(dry.body.plan.toClose.map((s) => s.id), [103]);
  assert.deepEqual(dry.body.plan.keptBooked.map((s) => s.id), [101, 102]);
  assert.equal(calls.rpc.length, 0);                                  // dryRun 은 DB 함수를 안 부른다
  // 열 것: 금 21:00~22:00(60) · 22:30~23:00(30) — 22:00 칸은 이미 열림 / 토 13:00~15:00(120) · 16:00~18:00(120) — 15:00 그룹 1시간
  assert.deepEqual(dry.body.plan.toOpen.map((r) => [r.startAt, r.durationMin]),
    [[ISO("2026-12-04T21:00"), 60], [ISO("2026-12-04T22:30"), 30], [ISO("2026-12-05T13:00"), 120], [ISO("2026-12-05T16:00"), 120]]);

  const run = await call("POST", "/api/owner/slots/sync", { body: { from: "2026-12-04", to: "2026-12-05", busy } });
  assert.equal(run.status, 200);
  assert.deepEqual(run.body.closed.map((s) => s.id), [103]);
  assert.equal(run.body.opened.length, 4); assert.equal(run.body.opened.reduce((a, o) => a + o.created, 0), 2 + 1 + 4 + 4);
  assert.deepEqual(run.body.skipped, []);
  assert.equal(db.trainer_slots.find((s) => s.id === 103).status, "cancelled");
  assert.equal(db.trainer_slots.find((s) => s.id === 101).status, "closed");   // 예약 칸 그대로
  assert.deepEqual(db.slot_bookings.map((b) => b.status), ["booked", "booked", "booked"]);

  // 멱등 — 같은 입력 한 번 더
  const n = calls.rpc.length;
  const again = await call("POST", "/api/owner/slots/sync", { body: { from: "2026-12-04", to: "2026-12-05", busy } });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.closed, []); assert.deepEqual(again.body.opened, []); assert.deepEqual(again.body.skipped, []);
  assert.equal(calls.rpc.length, n);
  // 일정이 사라지면 그 자리가 다시 열린다(취소 칸은 새 칸을 막지 않는다 · §36)
  const freed = await call("POST", "/api/owner/slots/sync", { body: { from: "2026-12-04", to: "2026-12-04", busy: [] } });
  // 19:00(일정 때문에 안 열었던 칸) · 20:30(닫았던 칸 자리) — 19:30~20:30 예약 칸은 그대로
  assert.deepEqual(freed.body.opened.map((o) => [o.startAt, o.durationMin]), [[ISO("2026-12-04T19:00"), 30], [ISO("2026-12-04T20:30"), 30]]);
  // 기간 오류 · busy 형식 오류
  assert.equal((await call("POST", "/api/owner/slots/sync", { body: { from: "2026-12-04", to: "2027-06-01", busy: [] } })).status, 400);
  assert.equal((await call("POST", "/api/owner/slots/sync", { body: { busy: [{ start: "x" }] } })).body.error.code, "invalid_busy");
});

test("POST /slots/bulk-open — 열기만(닫기 없음) · whitelist 를 이번만 덮어쓸 수 있다", async () => {
  seed();
  const r = await call("POST", "/api/owner/slots/bulk-open", { body: { from: "2026-12-04", to: "2026-12-04", close: true,
    busy: [{ start: ISO("2026-12-04T20:00"), end: ISO("2026-12-04T21:00") }], whitelist: [{ date: "2026-12-04", start: "21:00", end: "22:00" }], bufferMin: 0 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.closed, []);                                 // 103(20:30) 은 겹치지만 닫지 않는다
  assert.deepEqual(r.body.plan.toClose, []);
  assert.deepEqual(r.body.opened.map((o) => [o.startAt, o.durationMin]), [[ISO("2026-12-04T21:00"), 60]]);
});

// ═══════════════ 요청 큐 ═══════════════
test("POST /slot-requests — 화이트리스트 안 · 캘린더 빈 시간이면 auto_open_eligible · 밖이면 needs_owner_approval · 중복 409 · 모르는 수강생 404", async () => {
  seed();
  const auto = await call("POST", "/api/owner/slot-requests", { body: { discordId: "700000000000000011", requestedStart: ISO("2026-12-05T13:00"), durationMin: 60, note: "토요일 낮 부탁", busy: [] } });
  assert.equal(auto.status, 201);
  assert.equal(auto.body.auto_open_eligible, true); assert.equal(auto.body.needs_owner_approval, false); assert.equal(auto.body.verdict, "auto_open_eligible");
  assert.equal(auto.body.request.studentId, 11); assert.equal(auto.body.request.trainerId, 1); assert.equal(auto.body.request.status, "pending");
  assert.equal(calls.rpc.length, 0);                                   // 등록은 칸을 열지 않는다
  const outside = await call("POST", "/api/owner/slot-requests", { body: { studentId: 12, requestedStart: ISO("2026-12-05T10:00"), busy: [] } });
  assert.equal(outside.status, 201); assert.equal(outside.body.needs_owner_approval, true); assert.deepEqual(outside.body.reasons, ["outside_whitelist"]);
  assert.equal(outside.body.request.trainerId, 22);                     // trainerId 생략 = 담당 트레이너
  const unchecked = await call("POST", "/api/owner/slot-requests", { body: { studentId: 13, requestedStart: ISO("2026-12-05T14:00") } });
  assert.equal(unchecked.status, 201); assert.deepEqual(unchecked.body.reasons, ["calendar_unchecked"]);
  const dup = await call("POST", "/api/owner/slot-requests", { body: { discordId: "700000000000000011", requestedStart: ISO("2026-12-05T13:00"), busy: [] } });
  assert.equal(dup.status, 409); assert.equal(dup.body.error.code, "request_pending"); assert.equal(dup.body.error.requestId, auto.body.request.id);
  assert.equal((await call("POST", "/api/owner/slot-requests", { body: { discordId: "700000000000000777", requestedStart: ISO("2026-12-05T13:00"), busy: [] } })).status, 404);
  assert.equal((await call("POST", "/api/owner/slot-requests", { body: { studentId: 11, discordId: "700000000000000011", requestedStart: ISO("2026-12-05T13:00") } })).status, 400);
  assert.equal((await call("POST", "/api/owner/slot-requests", { body: { studentId: 11, requestedStart: ISO("2026-12-05T13:00"), durationMin: 45 } })).status, 400);
  const list = await call("GET", "/api/owner/slot-requests");
  assert.equal(list.body.requests.length, 3); assert.equal(list.body.requests[0].studentName.length > 0, true);
});

test("approve → 그 시각 칸을 열고(§47) · 상태 approved · 수강생 DM / reject → 사유 필수 · DM / 결정된 건은 409", async () => {
  seed();
  const made = await call("POST", "/api/owner/slot-requests", { body: { studentId: 11, requestedStart: ISO("2026-12-05T13:00"), durationMin: 90, busy: [] } });
  const id = made.body.request.id;
  const ok = await call("POST", `/api/owner/slot-requests/${id}/approve`);
  assert.equal(ok.status, 200); assert.equal(ok.body.request.status, "approved"); assert.equal(ok.body.opened.created, 3);
  assert.equal(ok.body.request.decidedBy, "owner:900000000000000001");
  assert.ok(db.trainer_slots.some((s) => s.slot_start === ISO("2026-12-05T13:00") && s.status === "open"));
  assert.equal(calls.dm.length, 1); assert.equal(calls.dm[0][0], "700000000000000011");
  assert.match(calls.dm[0][1], /12월 5일\(토\) 13시/); assert.match(calls.dm[0][1], /90분/);
  assert.equal((await call("POST", `/api/owner/slot-requests/${id}/approve`)).status, 409);
  assert.equal(db.slot_bookings.length, 3);                            // 예약은 넣지 않는다 — 수강생이 앱에서 잡는다
  const made2 = await call("POST", "/api/owner/slot-requests", { body: { studentId: 12, requestedStart: ISO("2026-12-05T10:00"), busy: [] } });
  const noReason = await call("POST", `/api/owner/slot-requests/${made2.body.request.id}/reject`, { body: {} });
  assert.equal(noReason.status, 400); assert.equal(noReason.body.error.code, "reason_required");
  const rej = await call("POST", `/api/owner/slot-requests/${made2.body.request.id}/reject`, { body: { reason: "그 시간은 방송이에요" } });
  assert.equal(rej.status, 200); assert.equal(rej.body.request.status, "rejected"); assert.equal(rej.body.request.rejectReason, "그 시간은 방송이에요");
  assert.match(calls.dm[1][1], /방송이에요/);
  assert.equal((await call("POST", "/api/owner/slot-requests/4242/approve")).status, 404);
  // 요청 큐 표가 없는 배포 → 503 schema_missing(칸 열기 · 닫기는 그대로)
  delete db.slot_open_requests;
  const missing = await call("POST", "/api/owner/slot-requests", { body: { studentId: 11, requestedStart: ISO("2026-12-05T16:00"), busy: [] } });
  assert.equal(missing.status, 503); assert.equal(missing.body.error.code, "schema_missing");
  assert.equal((await call("POST", "/api/owner/slots/close", { body: { slotId: 104 } })).status, 200);
});

// ═══════════════ 명단 ═══════════════
test("GET /students/active — 잔여 > 0 · 테스트 계정 제외 · 담당 · 최근 수업일(조정 행 제외) · 예정 예약", async () => {
  seed();
  const r = await call("GET", "/api/owner/students/active");
  assert.equal(r.status, 200);
  const ids = r.body.students.map((s) => s.studentId).sort();
  assert.deepEqual(ids, [11, 12]);                                     // 13 은 잔여 0 · 106 테스트 · 99 수료
  const a = r.body.students.find((s) => s.studentId === 11);
  // 가수강: 등록 20 − 진행 9 − 선차감 5 = 6
  assert.equal(a.remaining, 6); assert.equal(a.registered, 20); assert.equal(a.played, 9); assert.equal(a.held, 5);
  assert.equal(a.trainerName, "원장"); assert.equal(a.discordId, "700000000000000011");
  assert.equal(a.lastLessonOn, "2026-11-28");                          // 12/1 조정 행은 수업일이 아니다
  assert.equal(a.nextBookingAt, ISO("2026-12-04T19:30")); assert.equal(a.hasUpcoming, true);
  const b = r.body.students.find((s) => s.studentId === 12);
  assert.equal(b.remaining, 2 + 10 - 4);                               // 이월 2 + 등록 10 − 진행 4(그룹 선차감 0)
  assert.equal(b.nextBookingAt, ISO("2026-12-05T15:00"));
  assert.equal(r.body.students.some((s) => "upcoming" in s), false);  // 목록은 요약만
});

// ═══════════════ 유비서 조회 ═══════════════
test("GET /yubi-academy/student-status — discord_id 본인만 · 입금 · 판수 · 담당 · 예정 예약 · 없으면 404", async () => {
  seed();
  assert.equal((await call("GET", "/api/yubi-academy/student-status?discord_id=700000000000000777")).status, 404);
  assert.equal((await call("GET", "/api/yubi-academy/student-status?discord_id=abc")).status, 400);
  const r = await call("GET", "/api/yubi-academy/student-status?discord_id=700000000000000011");
  assert.equal(r.status, 200);
  assert.equal(r.body.student.name, "가수강"); assert.equal(r.body.student.trainerName, "원장");
  assert.deepEqual({ ...r.body.games, byTrainer: undefined }, { registered: 20, played: 9, held: 5, remaining: 6, byTrainer: undefined });
  assert.equal(r.body.payments.totalAmount, 200000); assert.equal(r.body.payments.recent[0].paidOn, "2026-11-01");
  assert.equal(r.body.upcoming.length, 1); assert.equal(r.body.upcoming[0].label, "12월 4일(금) 19시 30분");
  assert.equal(JSON.stringify(r.body).includes("나수강"), false);     // 타인 정보 없음
  assert.equal(JSON.stringify(r.body).includes("700000000000000012"), false);
});

test("GET /yubi-academy/available-slots — 마감 밖 열린 칸만 · 개인 칸은 이어 붙여 구간 · 그룹은 남은 자리 · 제목류 키 없음", async () => {
  seed();
  const r = await call("GET", "/api/yubi-academy/available-slots?trainer=muri&days=7");
  assert.equal(r.status, 200); assert.equal(r.body.trainerId, 1);
  const fri = r.body.dates.find((d) => d.date === "2026-12-04");
  // 11:00(마감 안) · 19:30 · 20:00(예약) 제외 → 20:30(30분) · 22:00(30분)
  assert.deepEqual(fri.items.map((i) => [i.startAt, i.minutes]), [[ISO("2026-12-04T20:30"), 30], [ISO("2026-12-04T22:00"), 30]]);
  const sat = r.body.dates.find((d) => d.date === "2026-12-05");
  assert.deepEqual(sat.items, [{ lessonType: "participate", startAt: ISO("2026-12-05T15:00"), endAt: ISO("2026-12-05T16:00"), minutes: 60, seatsLeft: 3, label: "12월 5일(토) 15시 그룹 참여형 60분" }]);
  // 연속 개인 칸은 한 구간으로
  await call("POST", "/api/owner/slots/open", { body: { startAt: ISO("2026-12-06T13:00"), durationMin: 120 } });
  const r2 = await call("GET", "/api/yubi-academy/available-slots?trainer=1&days=7");
  const sun = r2.body.dates.find((d) => d.date === "2026-12-06");
  assert.deepEqual(sun.items, [{ lessonType: "personal", startAt: ISO("2026-12-06T13:00"), endAt: ISO("2026-12-06T15:00"), minutes: 120, label: "12월 6일(일) 13시 ~ 15시" }]);
  assert.equal(/summary|title|description|attendee/i.test(JSON.stringify(r2.body)), false);
  assert.equal((await call("GET", "/api/yubi-academy/available-slots?trainer=없는사람")).status, 404);
});

test("GET /yubi-academy/owner-briefing — 오늘 · 내일 수업 + 상담(취소 제외) · 최근 7일 입금 · 잔여 ≤ 3판 · 미처리 요청 수", async () => {
  seed();
  await call("POST", "/api/owner/slot-requests", { body: { studentId: 12, requestedStart: ISO("2026-12-05T10:00"), busy: [] } });
  const r = await call("GET", "/api/yubi-academy/owner-briefing");
  assert.equal(r.status, 200); assert.equal(r.body.today, "2026-12-04"); assert.equal(r.body.tomorrow, "2026-12-05");
  assert.deepEqual(r.body.schedule.today.map((x) => [x.kind, x.label, x.studentName]), [["lesson", "12월 4일(금) 19시 30분", "가수강"]]);
  assert.deepEqual(r.body.schedule.tomorrow.map((x) => [x.kind, x.label]), [["consult", "12월 5일(토) 11시"], ["lesson", "12월 5일(토) 15시"]]);
  assert.equal(r.body.schedule.today[0].durationMin, 60);
  assert.equal(r.body.payments7d.count, 1); assert.equal(r.body.payments7d.totalAmount, 100000); assert.equal(r.body.payments7d.rows[0].studentName, "나수강");
  assert.deepEqual(r.body.lowGames.students.map((s) => s.studentId), [13]);   // 잔여 0 · 테스트 계정은 뺀다
  assert.equal(r.body.pendingRequests.count, 1); assert.equal(r.body.pendingRequests.rows[0].studentName, "나수강");
  assert.equal(JSON.stringify(r.body).includes("취소생"), false);
  // 요청 큐 표가 없어도 브리핑은 나온다(pendingRequests null)
  delete db.slot_open_requests;
  const r2 = await call("GET", "/api/yubi-academy/owner-briefing");
  assert.equal(r2.status, 200); assert.equal(r2.body.pendingRequests, null);
  assert.deepEqual(r2.body.calendar, { today: [], tomorrow: [], available: false });
});

test("GET /yubi-academy/owner-briefing — 구글 캘린더 일정 포함 · consult 중복 제거 · suggestedOpenWindows 계산 · 실패 폴백 (Item #141)", async () => {
  seed();
  // 1) 캘린더 켜짐: 오늘 개인 일정 + 내일 임원진 회의(21:00~22:00) + 최지석 상담(23:30~24:00) + DB consult #1 중복 일정
  fakeCalendar = {
    list: async (timeMin, timeMax) => {
      assert.equal(timeMin, ISO("2026-12-04T00:00"));
      assert.equal(timeMax, ISO("2026-12-06T00:00"));
      return [
        { id: "ev-today", summary: "오너 치과", startAt: ISO("2026-12-04T15:00"), endAt: ISO("2026-12-04T16:00"), allDay: false, description: "" },
        { id: "ev-dup-consult", summary: "레벨테스트 · 상담생", startAt: ISO("2026-12-05T11:00"), endAt: ISO("2026-12-05T12:30"), allDay: false, description: "consult #1\n자동 생성" },
        { id: "ev-meeting", summary: "GmI 임원진 회의", startAt: ISO("2026-12-05T21:00"), endAt: ISO("2026-12-05T22:00"), allDay: false, description: "" },
        { id: "ev-choi", summary: "1:1 레슨/상담 · 최지석", startAt: ISO("2026-12-05T23:30"), endAt: ISO("2026-12-06T00:00"), allDay: false, description: "" },
        { id: "ev-cancelled", summary: "[취소] 취소된 회의", startAt: ISO("2026-12-05T18:00"), endAt: ISO("2026-12-05T19:00"), allDay: false, description: "" },
      ];
    },
  };
  const r = await call("GET", "/api/yubi-academy/owner-briefing");
  assert.equal(r.status, 200);
  assert.equal(r.body.calendar.available, true);
  assert.deepEqual(r.body.calendar.today.map((e) => e.summary), ["오너 치과"]);
  assert.deepEqual(r.body.calendar.tomorrow.map((e) => e.summary), ["레벨테스트 · 상담생", "GmI 임원진 회의", "1:1 레슨/상담 · 최지석"]);
  // schedule.tomorrow: consult #1 중복은 빼고, 회의 · 최지석 상담은 kind:"calendar" 로 포함!
  assert.deepEqual(
    r.body.schedule.tomorrow.map((x) => [x.kind, x.studentName]),
    [["consult", "상담생"], ["lesson", "나수강"], ["calendar", "GmI 임원진 회의"], ["calendar", "1:1 레슨/상담 · 최지석"]],
  );
  // 내일 15:00~16:00(나수강 수업) · 21:00~22:00(임원진 회의) 제외 → [14:00~15:00, 16:00~21:00]
  assert.deepEqual(r.body.suggestedOpenWindows.tomorrow.map((w) => w.label), ["14:00~15:00", "16:00~21:00"]);

  // 2) DB 수업/상담 0건이어도 캘린더 일정이 있으면 schedule.tomorrow 에 잡히고, 21:00~22:00 제외 → [14:00~21:00]
  db.slot_bookings = [];
  db.consults = [];
  const rOnlyCal = await call("GET", "/api/yubi-academy/owner-briefing");
  assert.equal(rOnlyCal.status, 200);
  assert.equal(rOnlyCal.body.schedule.tomorrow.length, 3);
  assert.deepEqual(rOnlyCal.body.suggestedOpenWindows.tomorrow.map((w) => w.label), ["14:00~21:00"]);

  // 3) 캘린더 API 실패 → 안전 폴백(200 · calendar.available=false · 빈 배열)
  fakeCalendar = { list: async () => { throw new Error("google_down"); } };
  const rFail = await call("GET", "/api/yubi-academy/owner-briefing");
  assert.equal(rFail.status, 200);
  assert.deepEqual(rFail.body.calendar, { today: [], tomorrow: [], available: false });
  assert.deepEqual(rFail.body.suggestedOpenWindows.tomorrow.map((w) => w.label), ["14:00~22:00"]);
});

test("google-calendar.cjs list() — RS256 토큰 발급 · 취소/투명/[취소] 필터링 · 종일 일정 처리", async () => {
  const crypto = require("crypto");
  const { createCalendar } = require("../google-calendar.cjs");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = { client_email: "cal@example.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };
  const seen = [];
  const cal = createCalendar({
    env: { GOOGLE_CALENDAR_ID: "owner@example.com", GOOGLE_CALENDAR_SA: JSON.stringify(sa) },
    fetchImpl: async (url, opts) => {
      seen.push({ url, method: opts.method });
      if (new URL(url).hostname === "oauth2.googleapis.com") {
        return { ok: true, json: async () => ({ access_token: "tok-1", expires_in: 3600 }) };
      }
      return {
        ok: true,
        json: async () => ({
          items: [
            { id: "1", status: "confirmed", summary: "GmI 임원진 회의", start: { dateTime: ISO("2026-12-05T21:00") }, end: { dateTime: ISO("2026-12-05T22:00") } },
            { id: "2", status: "cancelled", summary: "취소됨", start: { dateTime: ISO("2026-12-05T19:00") }, end: { dateTime: ISO("2026-12-05T20:00") } },
            { id: "3", status: "confirmed", transparency: "transparent", summary: "여유표시", start: { dateTime: ISO("2026-12-05T18:00") }, end: { dateTime: ISO("2026-12-05T19:00") } },
            { id: "4", status: "confirmed", summary: "[취소] 상담", start: { dateTime: ISO("2026-12-05T17:00") }, end: { dateTime: ISO("2026-12-05T18:00") } },
            { id: "5", status: "confirmed", summary: "휴가", start: { date: "2026-12-05" }, end: { date: "2026-12-06" } },
          ],
        }),
      };
    },
  });
  const list = await cal.list(ISO("2026-12-04T00:00"), ISO("2026-12-06T00:00"));
  assert.equal(seen.length, 2);
  assert.match(seen[1].url, /singleEvents=true/);
  assert.deepEqual(list.map((x) => [x.id, x.summary, x.allDay]), [["1", "GmI 임원진 회의", false], ["5", "휴가", true]]);
});
