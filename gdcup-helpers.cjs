// ============================================================
// G드컵 API 순수 헬퍼 (#120 contact 갱신 · #123 confirmedOnly 필터 · #124 팀 브랜드 시즌 필터)
// server.js 의 /api/gdcup-edit · /api/gdcup-list · /api/gdcup-team-brands 가 같이 쓴다.
// ============================================================
"use strict";

const CONTACT_MAX = 100;

function clip(v, n) {
  return String(v || "").slice(0, n);
}

// #120: POST /api/gdcup-edit 선택적 contact 갱신 + 감사(audit) 패치 구성
//   - contactRaw === undefined: 기존 호출부 동작 불변(patch 에 contact 미포함)
//   - contactRaw 가 문자열이 아니면 error: "invalid_contact"
//   - contact 원문(개인정보)은 audit 에 싣지 않고 변경 여부 플래그만 남긴다
function buildGdcupEditPatch({
  cur = {},
  members = [],
  bpi,
  weight,
  capWarnings = [],
  contactRaw,
  approvedBy,
  reason,
  nowIso = new Date().toISOString(),
}) {
  const patch = { members, bpi, weight };
  let contactUpdated = false;

  if (contactRaw !== undefined) {
    if (typeof contactRaw !== "string") {
      return { error: "invalid_contact" };
    }
    patch.contact = contactRaw.trim().slice(0, CONTACT_MAX);
    contactUpdated = true;
  }

  const prevAudit = Array.isArray(cur?.audit) ? cur.audit : [];
  if (capWarnings.length || contactUpdated) {
    const entry = {
      ...(capWarnings.length ? { capExceeded: true, bpiBefore: cur?.bpi ?? null, bpiAfter: bpi, reasons: capWarnings } : {}),
      ...(contactUpdated ? { contactUpdated: true } : {}),
      approvedBy: clip(approvedBy, 40) || null,
      reason: clip(reason, 200) || null,
      at: nowIso,
    };
    patch.audit = prevAudit.concat([entry]);
  }

  return { patch, contactUpdated };
}

// #123: GET /api/gdcup-list 쿼리 빌더 — confirmedOnly=1|true 일 때만 status=eq.confirmed
function isConfirmedOnly(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return s === "1" || s === "true";
}

function gdcupListQuery(season, confirmedOnlyRaw) {
  const statusFilter = isConfirmedOnly(confirmedOnlyRaw) ? "status=eq.confirmed" : "status=neq.cancelled";
  return `select=team_name,slogan,members,bpi,weight,status,created_at&${statusFilter}&season=eq.${season}&order=created_at.asc`;
}

// #124: GET /api/gdcup-team-brands 시즌 교차 필터 — 해당 시즌 신청(비취소) 팀명만 남긴다
function filterTeamBrandsBySeason(brands, seasonApps) {
  const allowed = new Set(
    (seasonApps || [])
      .map((r) => String(r?.team_name || "").trim())
      .filter(Boolean)
  );
  return (brands || []).filter((b) => allowed.has(String(b?.team_name || "").trim()));
}

module.exports = {
  CONTACT_MAX,
  buildGdcupEditPatch,
  isConfirmedOnly,
  gdcupListQuery,
  filterTeamBrandsBySeason,
};
