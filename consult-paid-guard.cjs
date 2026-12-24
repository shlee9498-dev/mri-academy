"use strict";
// ═══════════════ 결제 끝난 상담이 「대기」로 남는 누수 감시 (Item 687 · 상담 63 · 73 재발 방지) ═══════════════
// 사례: 사이트 상담 신청 → 입금(통장 짝 · 토스 · 그로블)으로 paid_status='paid' 가 됐는데 status='pending' · scheduled_at 없음 ·
//   트레이너 없음 그대로 며칠이 지났다. 입금 확정 경로(bank-match · toss-confirm · go-level-test · groble)는 paid_status 만 바꾸고
//   일정 잡기는 사람 몫이라, 화면에서 「신청」 칸에 다른 대기 신청과 섞여 눈에 띄지 않았다.
// 이 모듈은 판정만 한다(순수 함수 · DB 쓰기 없음). 쓰는 곳:
//   ① consult-board 카드 응답 `attention: "paid_unscheduled"` — 화면이 맨 위로 올리고 빨간 표시(읽기만 · 발송 없음)
//   ② server.js 일일 점검 — env CONSULT_PAID_GUARD_DM=1 일 때만 오너 DM 한 통(기본 꺼짐 · ops_state 멱등 키로 하루 한 번)
// ⚠️ 상담 상태를 자동으로 바꾸지 않는다. 63 · 73 정리는 운영 DB 쓰기라 오너 승인 뒤.

const STALE_HOURS_DEFAULT = 12;

const str = (v) => (v == null ? "" : String(v));

// 한 줄이 「결제는 끝났는데 일정이 없는 상담」인가
function isPaidUnscheduled(row) {
  if (!row) return false;
  if (row.paid_status !== "paid") return false;
  if (row.status !== "pending") return false;           // scheduled · done · confirmed · cancelled · noshow 는 사람이 이미 움직였다
  if (row.scheduled_at) return false;
  if (row.done_at) return false;
  // 봇 /수업등록 진단상담은 수업 뒤에 남기는 기록이라 pending 이어도 끝난 상담이다(consult-board stageOf 와 같은 규칙)
  if (/^\d+$/.test(str(row.registered_by)) && row.source !== "site") return false;
  return true;
}

// 결제 확정 시각 — updated_at(입금 반영 때 찍힌다) · 없으면 created_at
function paidSinceMs(row) {
  const ms = Date.parse(str(row.updated_at || row.created_at));
  return Number.isFinite(ms) ? ms : null;
}

// 오래된 것만 — hours 시간 넘게 일정이 안 잡힌 줄 · 오래된 순
function staleList(rows, nowMs, hours = STALE_HOURS_DEFAULT) {
  const limit = Math.max(1, Number(hours) || STALE_HOURS_DEFAULT) * 3600_000;
  return (rows || [])
    .filter(isPaidUnscheduled)
    .map((r) => ({ id: Number(r.id), source: r.source || null, sinceMs: paidSinceMs(r) }))
    .filter((r) => r.sinceMs != null && nowMs - r.sinceMs >= limit)
    .sort((a, b) => a.sinceMs - b.sinceMs);
}

// 오너 DM 본문 — 번호 · 경과만(이름 · 금액 · 연락처 없음)
function formatOwnerDM(list, nowMs) {
  if (!list || !list.length) return "";
  const lines = list.slice(0, 15).map((r) => `· 상담 #${r.id} · 입금 확인 뒤 ${Math.floor((nowMs - r.sinceMs) / 3600_000)}시간 · 일정 없음`);
  const more = list.length > 15 ? `\n…외 ${list.length - 15}건` : "";
  return `💳 입금은 끝났는데 일정이 안 잡힌 상담 ${list.length}건\n${lines.join("\n")}${more}\n트레이너 앱 상담 보드에서 일정을 잡아 주세요`;
}

// 하루 한 번 멱등 키 — 같은 날 같은 목록이면 다시 보내지 않는다
function idemKey(list, ymd) {
  return `consult_paid_guard:${ymd}:${(list || []).map((r) => r.id).join(",")}`;
}

function enabled(env = process.env) {
  return str(env && env.CONSULT_PAID_GUARD_DM).trim() === "1";
}

// 그로블 상담 결제 → 열린 상담 신청 짝 후보(읽기만 · Item 687) — 이름이 같고 14일 안 · 미결제 · 닫히지 않은 신청.
//   종전에는 그로블 「상담」 결제가 결제 신청(payment_requests)만 만들고 어느 상담인지 안 가리켜, 입금 뒤 상담이 대기로 남았다.
const CANDIDATE_DAYS = 14;
const normName = (s) => str(s).replace(/\s+/g, "").replace(/\d{1,3}$/, "");
function consultCandidates(consults, { name, nowMs }) {
  const want = normName(name);
  if (want.length < 2) return [];
  const from = nowMs - CANDIDATE_DAYS * 86400_000;
  return (consults || [])
    .filter((c) => c && c.paid_status !== "paid" && c.paid_status !== "refunded")
    .filter((c) => !["cancelled", "noshow", "done", "confirmed"].includes(c.status))
    .filter((c) => { const ms = Date.parse(str(c.created_at)); return Number.isFinite(ms) && ms >= from && ms <= nowMs + 60_000; })
    .filter((c) => normName(c.student_name) === want)
    .map((c) => Number(c.id))
    .sort((a, b) => b - a);
}

module.exports = { CANDIDATE_DAYS, consultCandidates, STALE_HOURS_DEFAULT, isPaidUnscheduled, paidSinceMs, staleList, formatOwnerDM, idemKey, enabled };
