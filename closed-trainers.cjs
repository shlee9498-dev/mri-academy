"use strict";
// ═══════════════ 새로 받지 않는 트레이너 — 한 곳 (계약 trainer-portal-api §9.90) ═══════════════
// 여기 적힌 사람은 새 신청 · 새 결제 · 새로 여는 칸의 트레이너가 되지 않는다.
// ⚠️ 지난 수업 · 남은 포인트 · 후기 · 정산은 이 목록을 보지 않는다. 명부의 담당 · 지난 등록도 바꾸지 않는다.
// 판정은 **마지막에 정해진 트레이너**로 한다 — 담당 칸만 보면 신청서 · 부족한 포인트 · 앱에서 고른 값으로 들어오는 길을 놓친다.
const CLOSED = Object.freeze([
  Object.freeze({ id: 5, utm: "hyuntae", name: "현태" }),
  Object.freeze({ id: 2, utm: "jungu", name: "준구" }),
]);
const IDS = new Set(CLOSED.map((c) => c.id));
const isClosedId = (id) => id != null && id !== "" && IDS.has(Number(id));
const isClosedName = (name) => { const n = String(name ?? "").trim(); return !!n && CLOSED.some((c) => n === c.name || n === `${c.name} 트레이너`); };
const isClosedUtm = (utm) => { const u = String(utm ?? "").trim().toLowerCase(); return !!u && CLOSED.some((c) => u === c.utm); };
const openStaff = (rows) => (rows || []).filter((s) => !isClosedId(s && s.id));

// 포인트가 들어가는 결제(승인되면 lesson_enrollments 한 줄이 생긴다 · §18d payreq_apply)
const LESSON_KINDS = Object.freeze(["판수", "세트"]);
const isLessonKind = (kind) => LESSON_KINDS.includes(String(kind || ""));
const UNASSIGNED_NAME = "미배정";      // 앱 결제 신청이 담당 없을 때 이미 쓰는 말

// 승인 직전 — 신청에 적힌 트레이너가 닫힌 사람이면 비우는 칸 값. 바꿀 것이 없으면 {}.
//   레슨 결제만 본다: 상담 · 직강은 등록 트레이너를 만들지 않는다(지난 상담비 기록의 이름을 지우지 않는다).
const clearedTrainer = ({ kind, trainer_id } = {}) => (isLessonKind(kind) && isClosedId(trainer_id)
  ? { trainer_id: null, trainer_name: UNASSIGNED_NAME } : {});

// 사이트 신청 알림(웹훅)에 붙는 칸 — 새 신청을 안 받는 트레이너를 고르고 온 신청(옛 링크 · 직접 적음). 신청은 그대로 받고 담당만 사람이 정한다.
const applyNotice = (b) => (isClosedName(b && b.trainer) || isClosedUtm(b && b.utm_content)
  ? [{ name: "⚠️ 담당 정하기", value: "신청자가 고른 트레이너는 새 신청을 안 받아요. 담당을 정해 주세요", inline: false }] : []);

// ── 트레이너에게 저절로 가는 알림의 받는 사람 — 모두 여기를 지난다(§9.90.6) ──
//   위 목록에 있는 사람 몫은 원장(MRI_OWNER_ID)이 받는다. 원장 번호를 모르면 null = 아무에게도 안 보낸다.
//   바뀌는 것은 받는 사람뿐이다. 담당 · 진행 · 역할 · 지난 기록은 그대로다.
//   staff 줄에는 id 와 discord_id 가 있어야 한다. 같은 일을 둘에게 알릴 때는 두 번호가 같은지 보고 한 번만 보낸다.
//   보낼 번호가 비어 있으면 조용히 넘기지 않고 서버 기록에 까닭을 한 줄 남긴다(noticeMiss).
const noticeTo = (staff, ownerId = process.env.MRI_OWNER_ID) => {
  if (!staff) return null;
  const closed = isClosedId(staff.id), to = closed ? ownerId : staff.discord_id;
  if (!to) noticeMiss(`직원 #${staff.id ?? "?"} 몫 알림`, closed ? NO_OWNER : "디스코드 번호가 비어 있음");
  return to ? String(to) : null;
};
// 아무에게도 못 간 알림 — 까닭 한 줄. 이름과 디스코드 번호는 안 적는다. 1분마다 도는 알림도 있어 같은 까닭은 한 시간에 한 번만. 늘 false
const NO_OWNER = "원장 번호(MRI_OWNER_ID)가 비어 있음";
const MISS_EVERY = 3600_000, missed = new Map();
function noticeMiss(what, why, { log = console, now = Date.now() } = {}) {
  const key = `${what}|${why}`;
  if (!(now - missed.get(key) < MISS_EVERY)) { missed.set(key, now); log.warn(`[notice] 못 보냄 · ${what} · ${why}`); }
  return false;
}
// 원장이 대신 받는 글에 붙일 이름 — 누구 수업인지 알아보게. 본인이 받으면 null
const noticeFor = (staff) => (staff && isClosedId(staff.id) ? staff.name || null : null);

module.exports = { applyNotice, noticeMiss, NO_OWNER, noticeTo, noticeFor, CLOSED, isClosedId, isClosedName, isClosedUtm, openStaff, LESSON_KINDS, isLessonKind, UNASSIGNED_NAME, clearedTrainer };
