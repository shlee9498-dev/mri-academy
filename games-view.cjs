// ============================================================
// MRI ACADEMY · 수강생 목록 · 상세 · 판수 내역의 판정 — 순수 함수 (2026-09-30 · 오너 확정 · 계약 §9.14~9.17 · §7.3 · §7.4)
//
// 트레이너 앱 GET /students · /students/:id · 주간 보류 DM · 수강생 앱 /summary · /games-ledger 가 같이 쓴다.
// DB 를 읽지 않는다 — 라우트가 행을 모아 넘긴다. 테스트: scripts/games-view.test.cjs
//
// ⚠️ 판수 축은 §41 portal_remaining_for_trainer() 와 같다(이월 + 등록 − 수업 · 조정 − 선차감).
//    묶음 계산(currentPack)의 total 은 그 잔여와 한 자리도 달라선 안 된다 — 시험이 고정한다.
// ============================================================
"use strict";

const { voidRef, voidState } = require("./ops-status.cjs");   // 수업 기록 취소 판정 한 벌(§9.29)

const HOLD_DAYS = 14;                                   // 기준일 다음 날부터 14일이 지나면 보류(= 기준일 + 15일째)
const LEVELS = ["advanced", "intermediate", "beginner"];
const COURSE_LEVEL = { "심화반": "advanced", "중급반": "intermediate", "초급반": "beginner" };
const ADJ_LABEL = { correction: "정정", compensation: "보상", late_cancel: "늦은 취소", no_show: "노쇼", other: "기타" };

const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const maxDate = (...ds) => ds.filter(Boolean).reduce((m, d) => (m && m > d ? m : d), null);

// 이월(carry_games) 스냅 기준일 — 판수 내역의 이월 줄 날짜(정산 CUTOVER 와 같다). 두 포털이 이 값 하나를 본다.
const CARRY_ON = "2026-07-20";
// 예약 시각 → KST 날짜 · 「10/2」 · 「20:00」(판수 내역의 예약 줄 라벨)
function kstClock(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 9 * 3600_000).toISOString();
  return { date: d.slice(0, 10), md: `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`, hm: d.slice(11, 16) };
}

// 판수 조정 행 — 요청 승인 · 바로 반영(created_by 'adjreq:<id>') · 그 되돌림('adjreq:<id>:rev') · 봇 /판수정정(memo '정정:')
function isAdjustRow(r) {
  return String(r?.created_by || "").startsWith("adjreq:") || String(r?.memo || "").startsWith("정정:");
}
// 조정 행이 가리키는 요청 id · 되돌림 여부 — 'adjreq:12' → { id: 12, revert: false } · 'adjreq:12:rev' → { id: 12, revert: true }
function adjreqRef(r) {
  const m = String(r?.created_by || "").match(/^adjreq:(\d+)(:rev)?$/);
  return m ? { id: Number(m[1]), revert: !!m[2] } : null;
}

// ── 레벨(§9.16) — 진행 중 직강(active · paused)이 있으면 반 레벨(자동) · 아니면 명부 레벨 · 없으면 미분류 ──
//   courses = course-progress.cjs 가 낸 진행 중 강의 목록({ level: '심화반' … , startedOn })
function effectiveLevel(studentLevel, courses) {
  const live = (courses || []).filter((c) => COURSE_LEVEL[c.level]);
  if (live.length) {
    const c = live.sort((a, b) => String(b.startedOn || "").localeCompare(String(a.startedOn || "")))[0];
    return { level: COURSE_LEVEL[c.level], levelSource: "course" };
  }
  if (LEVELS.includes(studentLevel)) return { level: studentLevel, levelSource: "set" };
  return { level: null, levelSource: null };
}

// ── 목록 탭(§9.14) — done 종료 > hold 보류 > active 진행 중 ──
//   today           오늘(KST 'YYYY-MM-DD')
//   lastLessonOn    마지막 수업일(조정 행 제외)          lastEnrollOn  가장 최근 등록 시작일
//   createdOn       명부 등록일                        hasUpcoming   잡힌 예약(지금 이후)이 있는가
//   inCourse        진행 중 직강 여부(호환 인자 — 직강 출석·예정 회차 없이 14일 넘게 활동이 없으면 보류로 넘어간다)
//   endedOn         종료를 누른 날(없으면 null)         lastActivityOn 종료 뒤 활동 판정용 — 마지막 수업일 · 등록 시작일 중 늦은 것
function listState({ today, lastLessonOn = null, lastEnrollOn = null, createdOn = null, hasUpcoming = false,
                     inCourse = false, endedOn = null }) {
  if (endedOn && !hasUpcoming && !(maxDate(lastLessonOn, lastEnrollOn) > endedOn)) {
    return { listState: "done", holdSince: null, endedOn };
  }
  if (hasUpcoming) return { listState: "active", holdSince: null, endedOn: null };
  const ref = maxDate(lastLessonOn, lastEnrollOn, createdOn);
  if (ref) {
    const holdSince = addDays(ref, HOLD_DAYS + 1);
    if (today >= holdSince) return { listState: "hold", holdSince, endedOn: null };
  }
  void inCourse;
  return { listState: "active", holdSince: null, endedOn: null };
}

// ── 지금 쓰는 묶음(§9.14 currentPack · §7.3 currentPacks) — 먼저 산 묶음부터 쓴다 ──
//   carry     이월(이 트레이너 몫일 때만 · 음수면 빚이라 먼저 쓴 것으로 친다)
//   packs     [{ size, startedOn, id }] 이 트레이너 등록(잔여 식과 같은 상태 목록)
//   used      수업 + 조정 순합(이 트레이너) · held 선차감(이 트레이너)
//   반환 { size, remaining, total } | null(묶음이 하나도 없음). total = carry + Σsize − used − held = §41 잔여.
function currentPack({ carry = 0, packs = [], used = 0, held = 0 }) {
  const list = [];
  let consumed = Number(used || 0) + Number(held || 0);
  if (carry > 0) list.push({ size: Number(carry) });
  else if (carry < 0) consumed += -Number(carry);
  const sorted = [...packs].sort((a, b) =>
    String(a.startedOn || "").localeCompare(String(b.startedOn || "")) || Number(a.id || 0) - Number(b.id || 0));
  for (const p of sorted) if (Number(p.size) > 0) list.push({ size: Number(p.size) });
  if (!list.length) return null;
  const total = list.reduce((a, p) => a + p.size, 0) - consumed;
  let left = consumed;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (i === list.length - 1 || left < p.size) return { size: p.size, remaining: p.size - left, total };
    left -= p.size;
  }
  return null;   // 도달하지 않는다
}

// ── 홈 막대(§7.3 lesson.byTrainer[].currentPack · 어플 요청 9/30) — { games, used, remaining } ──
//   remaining = games − used = 그 트레이너 잔여(2026-10-02 · 검수 보고 · 지휘 주문 — 앱이 빼기를 하지 않게 서버가 싣는다).
//   먼저 산 묶음부터 쓴다고 보고 **다 쓴 묶음은 뺀** 묶음 합(games)과 그 안에서 쓴 판수(used). games − used = 잔여.
//   다 써서 잔여 ≤ 0 이면 games = 마지막 묶음 크기 · used = games − 잔여(막대가 꽉 차거나 넘친다). 묶음이 없으면 null.
//   묶음 목록 · 쓴 판수의 축은 currentPack 과 같다(이월 > 0 은 맨 앞 묶음 · 이월 < 0 은 먼저 쓴 것).
function packBar({ carry = 0, packs = [], used = 0, held = 0 }) {
  const list = [];
  let consumed = Number(used || 0) + Number(held || 0);
  if (carry > 0) list.push(Number(carry));
  else if (carry < 0) consumed += -Number(carry);
  const sorted = [...packs].sort((a, b) =>
    String(a.startedOn || "").localeCompare(String(b.startedOn || "")) || Number(a.id || 0) - Number(b.id || 0));
  for (const p of sorted) if (Number(p.size) > 0) list.push(Number(p.size));
  if (!list.length) return null;
  const remaining = list.reduce((a, n) => a + n, 0) - consumed;
  if (remaining <= 0) { const last = list[list.length - 1]; return { games: last, used: last - remaining, remaining }; }
  let left = consumed, games = 0;
  for (const n of list) {
    if (left >= n) { left -= n; continue; }       // 다 쓴 묶음 — 뺀다
    games += n;
    left = 0;                                       // 쓴 판수는 지금 묶음에서 끝난다 — 뒤 묶음은 통째로 남아 있다
  }
  return { games, used: games - remaining, remaining };
}

// ── 판수 내역(§7.4 · §9.15) ──
//   carry { games, on, trainerId }|null · enrolls [{ id, games_total, started_on, trainer_id, status }]
//   sessions [{ id, played_at, games, trainer_id, created_by, memo }] · holds [{ id, games_held, slot_start, trainer_id, status }]
//   adjKinds Map<requestId, kind> · names { [trainerId]: name } · hideReverted 수강생 화면이면 true(되돌린 조정 두 줄을 뺀다)
//   반환 { rows, remaining } — rows 는 trainerRef 를 부른 결과를 싣는다(키 이름은 포털마다 다르다)
const KIND_ORDER = { carry: 0, enroll: 1, lesson: 2, adjust: 3, hold: 4 };
const ENROLL_LIVE = new Set(["active", "done", "paused"]);
const P_SWITCH_ON = "2026-12-01";
// 수강권 내역 등록 줄 라벨 — 토스 비환금성 수강권 통일(충전·P 표기 제거, 회차 수는 그대로)
function enrollLabel(size) {
  return `${size}회 수강권`;
}
// 수업 기록의 출처(계약 §9.29.3 source) — 앱(예약 「완료」 · 수업 기록하기) · 자동 완료(24시간 · §9.39) · 봇(/수업등록) · 조정(요청 승인 · /판수정정)
//   trainer-lessons.cjs GET /students/:id/lessons 와 트레이너 판수 내역(games-ledger)이 같은 함수를 쓴다.
function entrySource(row) {
  const by = String(row?.created_by || "");
  if (by.startsWith("adjreq:") || String(row?.memo || "").startsWith("정정:")) return "adjustment";
  if (by === "portal") return "app";
  if (by === "auto:bell") return "auto";                  // 앱 문구 「자동 완료」 — 「봇 기록」으로 보이지 않게(#605 검수)
  return "bot";
}
//   withSource = true 면 수업 · 조정 줄에 source(entrySource)를 싣는다 — 트레이너 내역만(수강생 응답 모양은 종전 그대로).
function ledgerRows({ carry = null, enrolls = [], sessions = [], holds = [], adjKinds = new Map(), hideReverted = false,
                      trainerRef = (tid) => ({ trainerId: tid }), kstClock = null, withSource = false }) {
  const rows = [];
  if (carry && Number(carry.games) !== 0) {
    rows.push({ at: carry.on || null, kind: "carry", games: Number(carry.games), tid: carry.trainerId, label: "이월", voided: false, ord: 0 });
  }
  for (const e of enrolls) {
    const live = ENROLL_LIVE.has(e.status);
    rows.push({ at: e.started_on, kind: "enroll", games: live ? Number(e.games_total || 0) : 0, tid: e.trainer_id,
                label: enrollLabel(Number(e.games_total || 0), e.started_on), voided: !live, ord: e.id });
  }
  const reverted = new Set();
  if (hideReverted) for (const s of sessions) { const ref = adjreqRef(s); if (ref?.revert) reverted.add(ref.id); }
  // 취소한 수업 기록(§9.29) — 반대 행(void:…)은 줄로 안 싣고, 옛 줄은 0판 · voided 로 남긴다(등록 취소 줄과 같은 모양).
  //   옛 행 +N 과 반대 행 −N 이 서로 지워지므로 잔액(balance)은 §41 잔여와 그대로 같다.
  const { voided } = voidState(sessions);
  for (const s of sessions) {
    if (voidRef(s)) continue;
    const ref = adjreqRef(s);
    if (ref && reverted.has(ref.id)) continue;
    const adjust = isAdjustRow(s);
    const off = !adjust && voided.has(Number(s.id));
    let label = "수업";
    if (adjust) {
      label = ref?.revert ? "되돌림" : ref ? (ADJ_LABEL[adjKinds.get(ref.id)] || "조정") : "정정";
    }
    rows.push({ at: s.played_at, kind: adjust ? "adjust" : "lesson", games: off ? 0 : -Number(s.games || 0), tid: s.trainer_id,
                label, voided: off, ord: s.id, source: withSource ? entrySource(s) : undefined });
  }
  for (const h of holds) {
    if (!(Number(h.games_held) > 0)) continue;
    const clock = kstClock ? kstClock(h.slot_start) : null;         // { date:'2026-10-02', md:'10/2', hm:'20:00' }
    rows.push({ at: clock?.date || String(h.slot_start || "").slice(0, 10), kind: "hold", games: -Number(h.games_held), tid: h.trainer_id,
                label: h.status === "no_show" ? `노쇼(예약${clock ? ` ${clock.md}` : ""})` : `예약${clock ? ` ${clock.md} ${clock.hm}` : ""}`,
                voided: false, ord: h.id });
  }
  rows.sort((a, b) => String(a.at || "").localeCompare(String(b.at || ""))
    || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || Number(a.ord || 0) - Number(b.ord || 0));
  let balance = 0;
  const out = rows.map((r) => {
    balance += r.games;
    return { at: r.at, kind: r.kind, games: r.games, balance, ...trainerRef(r.tid), label: r.label, voided: r.voided,
             ...(r.source !== undefined ? { source: r.source } : {}) };
  });
  return { rows: out, remaining: balance };
}

// ── 같은 날 수업 차감 두 건 이상(Item #102 · 12/4 「차감 잘 됐는지 확인」 문의) — 트레이너 내역 검산 표시만 ──
//   rows = ledgerRows().rows. 취소하지 않은 수업 줄(kind lesson · games < 0)을 날짜로 묶어 2건 이상이면 그 줄마다 sameDay = 건수.
//   트레이너가 달라도 센다(두 사람이 같은 날 각각 차감한 경우도 짚는다). 하루 두 타임은 정상일 수 있어 막지 않고 보여 주기만 한다.
function markSameDay(rows) {
  const live = (r) => r.kind === "lesson" && !r.voided && r.games < 0 && r.at;
  const count = new Map();
  for (const r of rows) if (live(r)) count.set(r.at, (count.get(r.at) || 0) + 1);
  return rows.map((r) => (live(r) && count.get(r.at) > 1 ? { ...r, sameDay: count.get(r.at) } : r));
}
// 내역 합계 한 줄(Item #102) — 등록(이월 + 등록) · 차감(수업 + 조정 순합) · 예약 대기 · 남은 것. registered − used − held = remaining.
function ledgerTotals(rows) {
  let registered = 0, used = 0, held = 0, remaining = 0;
  for (const r of rows) {
    remaining = r.balance;
    if (r.kind === "carry" || r.kind === "enroll") registered += r.games;
    else if (r.kind === "hold") held -= r.games;
    else used -= r.games;
  }
  return { registered, used, held, remaining };
}
// 이번 달 내 수업(Item #102 · 트레이너 홈 「이번 달」 카드) — sessions 는 lesson_sessions 행, liveIds 는 수업 기록 행 id(조정 · 취소 제외).
//   month = 'YYYY-MM'(KST · played_at 은 KST 날짜다). 반환 { month, lessons(건), games(차감 P), students(명) }.
function monthOfTrainer(sessions, liveIds, trainerId, month) {
  let lessons = 0, games = 0;
  const who = new Set();
  for (const r of sessions) {
    if (Number(r.trainer_id) !== Number(trainerId) || !liveIds.has(Number(r.id))) continue;
    if (String(r.played_at || "").slice(0, 7) !== month) continue;
    lessons++; games += Number(r.games || 0); who.add(Number(r.student_id));
  }
  return { month, lessons, games, students: who.size };
}

// ── 주간 보류 DM(§9.17) — 지난 7일(오늘 포함) 안에 보류로 넘어간 행 ──
function newlyHeld(rows, today) {
  const from = addDays(today, -6);
  return rows.filter((r) => r.listState === "hold" && r.holdSince && r.holdSince >= from && r.holdSince <= today);
}

// ── 포인트 부족 · 재충전 임박 표시 조건(Item #693 · 계약 §9.88.4 lowGames.threshold · mri-trainer-app LOW_POINTS 와 같은 3) ──
//   판수/잔여 계산식은 건드리지 않고, 이미 계산된 잔여값의 표시 여부만 판정한다.
//   - 직강만 듣는 수강생(레슨 등록 · 진행 0 + 직강 있음) → null(경고 없음)
//   - remainingMine 이 명시된 경우 그 값, 없으면(원장 전체 목록에서 본인 몫 0인 타 트레이너 수강생 등) remainingGames(합계)
//   - n < 0 → { kind: "short", remaining: n } (빚 · 「포인트 모자라요 · 결제 안내」)
//   - n === 0 → 레슨 등록 이력이 있으면 { kind: "empty", remaining: 0 } (다 씀), 등록 0이면 null(예비 · 상담만)
//   - 1 <= n <= LOW_POINTS(3) → { kind: "low", remaining: n } (「재충전 임박」)
//   - n > LOW_POINTS → null(정상 · 경고 없음)
const LOW_POINTS = 3;
function isCourseOnly({ registeredGames = 0, playedGames = 0, courses = [] } = {}) {
  return Array.isArray(courses) && courses.length > 0 && Number(registeredGames || 0) === 0 && Number(playedGames || 0) === 0;
}
function pointsAlert({ registeredGames = 0, playedGames = 0, courses = [], remainingGames = 0, remainingMine = null } = {}) {
  if (isCourseOnly({ registeredGames, playedGames, courses })) return null;
  const n = remainingMine != null ? Number(remainingMine) : Number(remainingGames);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return { kind: "short", remaining: n };
  if (n === 0) return Number(registeredGames || 0) > 0 ? { kind: "empty", remaining: 0 } : null;
  return n <= LOW_POINTS ? { kind: "low", remaining: n } : null;
}

module.exports = {
  HOLD_DAYS, LEVELS, COURSE_LEVEL, ADJ_LABEL, CARRY_ON, LOW_POINTS,
  addDays, maxDate, kstClock, isAdjustRow, adjreqRef, effectiveLevel, listState, currentPack, packBar, ledgerRows, newlyHeld,
  isCourseOnly, pointsAlert,
  P_SWITCH_ON, enrollLabel, entrySource, markSameDay, ledgerTotals, monthOfTrainer,
};
