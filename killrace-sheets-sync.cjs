"use strict";
// ═══════════════ GmI 킬내기 — 구글 시트 4탭 자동 미러링 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙).
// 서버가 계산을 100% 끝낸 스냅샷을 Google Sheets API v4 spreadsheets.values.batchUpdate 로 단방향 미러링한다.
// 외부 의존성 0 (RS256 JWT 서비스 계정 인증 · google-calendar.cjs 동일 패턴).
// 환경변수 미설정 시 안전하게 no-op/dry-run 으로 동작하며, 비밀값·토큰·키 경로는 절대 출력하지 않는다.

const crypto = require("crypto");
const { assignTiers, computeOfficialTierTable, FIRST_PARTICIPATION_LABEL, PLACEMENT_PROVISIONAL_LABEL } = require("./killrace-tier.cjs");

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const DEFAULT_VALUE_INPUT_OPTION = "RAW"; // 수식 자동 실행 방지 기본값
const LIVE_BOARD_MIN_ROWS = 12;           // 팀 수 감소 회차의 잔여 행 제거용 최소 고정 팀 슬롯 수
const GMI_TIER_DEFAULT_HEADER_ROW = 3;    // 동주 시트 v4.2 GMI티어표 기본 헤더 행(실시트 A1:C10 조회 시 자동 감지)
const GMI_TIER_MIN_ROWS = 100;            // 실시트 사전 조회 미수행 시 잔여 행 클리어용 최소 행 수
const GMI_TIER_EVIDENCE_HEADER = Object.freeze([
  "티어라벨", "판수", "판당킬", "판당딜", "개인점수", "경쟁전보정", "산정근거", "갱신시각",
]);
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const DONGJU_SPREADSHEET_ID = "1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE";

const TABS = Object.freeze({
  LIVE_BOARD: "LIVE_이번회차_전광판",
  MATCH_LEDGER: "회차별_매치상세원장",
  CAREER_TIERS: "커리어_티어표_자동산정",
  HALL_OF_FAME: "명예의전당_시상원장",
  GMI_TIER_TABLE: "GMI티어표",
  V5_LIVE: "킬내기 v5",
});

// 동주 시트 sync-sheet 덮어쓰기 절대 금지 탭 (룰북 · 매치 4탭의 수식/할당/감점/상금0 보호)
const PROTECTED_DONGJU_TABS = Object.freeze([
  "설정_룰북",
  "4대4",
  "4대4대4",
  "대형전",
  "깐부전",
  "4대4 (2팀)",
  "4대4대4 (3팀)",
  "대형전 (4팀)",
  "깐부전 (4:4 / 4:4)",
]);

const BLEND_MODE_KO = Object.freeze({
  killrace_only: "킬내기(10판+)",
  blended: "킬내기+경쟁전 보정",
  killrace_low_sample: "킬내기(<10판)",
  ranked_only: "경쟁전 기준",
  placement_provisional: PLACEMENT_PROVISIONAL_LABEL,
  first_participation: FIRST_PARTICIPATION_LABEL,
});

function colLettersToNum(letters) {
  let n = 0;
  for (const ch of String(letters || "").toUpperCase()) {
    const code = ch.charCodeAt(0);
    if (code < 65 || code > 90) return null;
    n = n * 26 + (code - 64);
  }
  return n > 0 ? n : null;
}

// A1 셀 범위 파서 — 직사각형(A4:AA100), 단일셀(D4), 전체열(D:E), 행범위(1:3) 모두 숫자로 정규화
function parseA1Bounds(cellRef) {
  const s = String(cellRef || "").trim().replace(/\$/g, "").toUpperCase();
  if (!s) return null;
  const parts = s.split(":");
  if (parts.length > 2) return null;
  const parseEnd = (tok) => {
    const m = /^([A-Z]*)(\d*)$/.exec(tok);
    if (!m || (!m[1] && !m[2])) return null;
    return {
      col: m[1] ? colLettersToNum(m[1]) : null,
      row: m[2] ? Number(m[2]) : null,
    };
  };
  const p1 = parseEnd(parts[0]);
  const p2 = parts.length === 2 ? parseEnd(parts[1]) : p1;
  if (!p1 || !p2) return null;
  const c1 = p1.col ?? 1;
  const c2 = p2.col ?? (p1.col != null ? p1.col : Infinity);
  const r1 = p1.row ?? 1;
  const r2 = p2.row ?? (p1.row != null ? p1.row : Infinity);
  return {
    c1: Math.min(c1, c2),
    c2: Math.max(c1, c2),
    r1: Math.min(r1, r2),
    r2: Math.max(r1, r2),
  };
}

// 자동 sync() 쓰기 범위 안전 검증 — 동주 시트 룰북·매치탭·GMI티어표 D/E 기존수식·헤더 보호
function validateSyncWriteRanges(data, { gmiHeaderRow = GMI_TIER_DEFAULT_HEADER_ROW } = {}) {
  for (const item of Array.isArray(data) ? data : []) {
    const range = String((item && item.range) || "");
    const bang = range.indexOf("!");
    const rawTab = bang >= 0 ? range.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'") : range;
    const cellRef = bang >= 0 ? range.slice(bang + 1) : "";
    for (const prot of PROTECTED_DONGJU_TABS) {
      if (rawTab === prot || rawTab.startsWith(`${prot} (`)) {
        throw Object.assign(new Error(`protected_sheet_tab_blocked:${rawTab}`), { code: "protected_sheet_tab_blocked", tab: rawTab });
      }
    }
    if (rawTab === TABS.GMI_TIER_TABLE) {
      const b = parseA1Bounds(cellRef);
      if (!b) {
        throw Object.assign(new Error(`protected_gmi_tier_range_blocked:${range}`), { code: "protected_gmi_tier_range_blocked", range });
      }
      // D(4)~E(5) 열과 조금이라도 겹치면 차단 (A4:AA100, D4, D:E 포함)
      const overlapsDE = b.c1 <= 5 && b.c2 >= 4;
      if (overlapsDE) {
        throw Object.assign(new Error(`protected_gmi_formula_cols_blocked:${range}`), { code: "protected_gmi_formula_cols_blocked", range });
      }
      // A(1)~C(3) 열의 헤더(1..gmiHeaderRow) 침범 차단
      const overlapsACHeader = b.c1 <= 3 && b.r1 <= Math.max(gmiHeaderRow, 1);
      if (overlapsACHeader) {
        throw Object.assign(new Error(`protected_gmi_header_blocked:${range}`), { code: "protected_gmi_header_blocked", range });
      }
    }
  }
}

// D/E열 수식 행 시프트 (101행 이후 확장 시 기존 마지막 수식 행을 복사하되 절대참조 $는 유지)
function shiftFormulaRow(formula, fromRow, toRow) {
  if (typeof formula !== "string" || !formula.startsWith("=")) return "";
  const re = new RegExp(`(\\$?[A-Z]{1,3})(?<!\\$)${fromRow}(?!\\d)`, "g");
  return formula.replace(re, (_, col) => `${col}${toRow}`);
}

function buildGmiFormulaExtension(existingDEFormulas, { dataStartRow, endRow }) {
  const rows = Array.isArray(existingDEFormulas) ? existingDEFormulas : [];
  let lastFormulaRow = 0;
  let templateD = "";
  let templateE = "";
  for (let i = Math.max(0, dataStartRow - 1); i < rows.length; i++) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const d = typeof r[0] === "string" ? r[0].trim() : "";
    const e = typeof r[1] === "string" ? r[1].trim() : "";
    if (d.startsWith("=") || e.startsWith("=")) {
      lastFormulaRow = i + 1;
      if (d.startsWith("=")) templateD = d;
      if (e.startsWith("=")) templateE = e;
    }
  }
  if (!lastFormulaRow || lastFormulaRow < dataStartRow || endRow <= lastFormulaRow || (!templateD && !templateE)) {
    return null;
  }
  const values = [];
  const startFill = lastFormulaRow + 1;
  for (let rNum = startFill; rNum <= endRow; rNum++) {
    const cur = Array.isArray(rows[rNum - 1]) ? rows[rNum - 1] : [];
    const curD = cur[0] != null ? String(cur[0]).trim() : "";
    const curE = cur[1] != null ? String(cur[1]).trim() : "";
    values.push([
      curD || (templateD ? shiftFormulaRow(templateD, lastFormulaRow, rNum) : ""),
      curE || (templateE ? shiftFormulaRow(templateE, lastFormulaRow, rNum) : ""),
    ]);
  }
  return {
    range: sheetRange(TABS.GMI_TIER_TABLE, `D${startFill}:E${endRow}`),
    majorDimension: "ROWS",
    values,
    fromRow: lastFormulaRow,
    startFill,
    endRow,
  };
}

// 스프레드시트 수식 주입(Formula Injection) 방지 — 선두 =, +, -, @, \t, \r 문자열에 ' 프리픽스 부착
function sanitizeCell(value) {
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean") return value;
  const s = String(value);
  return FORMULA_PREFIX_RE.test(s) ? `'${s}` : s;
}
const sanitizeRows = (rows) => rows.map((row) => row.map(sanitizeCell));

const b64u = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const pad2 = (n) => String(n).padStart(2, "0");

function formatKstIso(msOrIso) {
  const ms = typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 9 * 3600e3);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function sheetRange(tabName, startCell = "A1") {
  const escaped = String(tabName).replace(/'/g, "''");
  return `'${escaped}'!${startCell}`;
}

// RS256 서비스 계정 JWT 서명 (의존성 0)
function signedAssertion(sa, nowSec) {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({
    iss: sa.client_email,
    scope: SCOPE,
    aud: sa.token_uri || "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${body}`).sign(sa.private_key);
  return `${head}.${body}.${b64u(sig)}`;
}

// 서비스 계정 JSON 원문 또는 base64 문자열 파싱 (실패 시 원문 미노출)
function readSa(raw) {
  const v = String(raw || "").trim();
  if (!v) return null;
  const text = v.startsWith("{") ? v : Buffer.from(v, "base64").toString("utf8");
  const sa = JSON.parse(text);
  if (sa && typeof sa.private_key === "string") sa.private_key = sa.private_key.replace(/\\n/g, "\n");
  if (!sa || !sa.client_email || !sa.private_key) return null;
  return sa;
}

// ═══════════════ 4개 탭 스냅샷 빌더 ═══════════════

// 1) LIVE_이번회차_전광판
// 팀 수가 줄어든 회차에도 이전 회차 잔여 행이 남지 않도록 minRows(기본 12팀 슬롯)까지 빈 셀로 패딩한다.
function buildLiveBoardRows(board, { updatedAt, minRows = LIVE_BOARD_MIN_ROWS } = {}) {
  const header = [
    "순위", "팀명", "총점", "판점수", "보너스", "인정판수", "총킬", "총딜",
    "치킨", "사망감점합", "버닝상태", "다음판버닝", "잠정킬", "회차명", "갱신시각(KST)",
  ];
  const teams = (board && Array.isArray(board.teams) ? board.teams : []).slice().sort((a, b) => (a.rank || 999) - (b.rank || 999));
  const evName = (board && board.event && board.event.name) || "";
  const stamp = formatKstIso(updatedAt || (board && (board.updatedAt || board.serverNow)) || Date.now());

  const rows = teams.map((t) => {
    const games = Array.isArray(t.rows) ? t.rows.filter((r) => r && !r.void) : [];
    const totalPenalty = Number.isFinite(Number(t.penalty))
      ? Number(t.penalty)
      : games.reduce((s, g) => s + (Number(g.penalty) || 0), 0);
    const boostSummary = Array.isArray(t.boosts)
      ? t.boosts.map((b) => `${b.seq}판:${b.state}`).join(" / ")
      : t.boostUsed ? "사용" : "미사용";
    return [
      Number(t.rank) || 0,
      String(t.name || ""),
      Number(t.total) || 0,
      Number(t.gameScore != null ? t.gameScore : t.total) || 0,
      Number(t.bonus) || 0,
      Number(t.games) || games.length || 0,
      Number(t.kills) || 0,
      Math.floor(Number(t.damage) || 0),
      Number(t.chickens) || 0,
      totalPenalty,
      boostSummary,
      t.nextBoost ? "Y" : "N",
      Number(t.provisional) || 0,
      evName,
      stamp,
    ];
  });
  const padTarget = Number.isInteger(minRows) && minRows > 0 ? minRows : 0;
  while (rows.length < padTarget) rows.push(Array(header.length).fill(""));
  return sanitizeRows([header, ...rows]);
}

// 2) 회차별_매치상세원장
function buildMatchLedgerRows(matches) {
  const header = [
    "회차ID", "회차명", "팀명", "판순번", "매치ID", "맵", "시작시각(KST)",
    "순위", "치킨", "팀킬", "팀딜", "사망감점", "버닝배수", "판점수", "특이사항",
    "1번선수", "2번선수", "3번선수", "4번선수",
  ];
  const list = Array.isArray(matches) ? matches : [];
  const rows = list.map((m) => {
    const mems = Array.isArray(m.members) ? m.members : [];
    const slotText = (slotNum) => {
      const p = mems.find((x) => Number(x && x.slot) === slotNum) || mems[slotNum - 1];
      if (!p) return "";
      const alive = p.dead === true || (p.deathType && p.deathType !== "alive") ? "사망" : "생존";
      return `${p.ign || "?"}(${Number(p.kills) || 0}K/${Math.floor(Number(p.damage) || 0)}D/${alive})`;
    };
    const notes = [];
    if (m.leave) notes.push("이탈(-10)");
    if (m.reviveOut) notes.push("늦은부활(-10)");
    if (m.void) notes.push("무효");
    return [
      m.eventId != null ? Number(m.eventId) : "",
      String(m.eventName || ""),
      String(m.teamName || m.team || ""),
      m.seq != null ? Number(m.seq) : "",
      String(m.matchId || ""),
      String(m.map || ""),
      formatKstIso(m.startedAt || m.createdAt),
      m.place != null ? Number(m.place) : "",
      Number(m.place) === 1 ? 1 : 0,
      Number(m.kills) || 0,
      Math.floor(Number(m.damage) || 0),
      Number(m.penalty) || 0,
      Number(m.boost) > 1 ? Number(m.boost) : 1,
      Number(m.score) || 0,
      notes.join(", "),
      slotText(1),
      slotText(2),
      slotText(3),
      slotText(4),
    ];
  });
  return sanitizeRows([header, ...rows]);
}

// 3) 커리어_티어표_자동산정
function buildCareerTierRows(players, { updatedAt } = {}) {
  const header = [
    "순위", "키", "닉네임", "누적판수", "총킬", "총딜", "KPG", "DPG",
    "팀내킬1등률(%)", "AR", "티어코드", "티어레벨", "배치상태", "BPI", "CPS", "표본", "갱신시각(KST)",
  ];
  const rawList = Array.isArray(players) ? players : [];
  const withTiers = rawList.every((p) => p && p.tier && typeof p.tier === "object" && Number.isFinite(Number(p.ar)))
    ? rawList
    : assignTiers(rawList);
  const sorted = withTiers.slice().sort(
    (a, b) =>
      ((b.tier && b.tier.level) || 0) - ((a.tier && a.tier.level) || 0) ||
      (Number(b.ar) || 0) - (Number(a.ar) || 0) ||
      (Number(b.games) || 0) - (Number(a.games) || 0) ||
      String(a.ign || "").localeCompare(String(b.ign || ""))
  );
  const stamp = formatKstIso(updatedAt || Date.now());

  const rows = sorted.map((p, idx) => {
    const games = Number(p.games) || 0;
    const kpg = Number.isFinite(Number(p.killsPerGame)) ? Number(p.killsPerGame) : games > 0 ? Math.round(((Number(p.kills) || 0) / games) * 100) / 100 : 0;
    const dpg = Number.isFinite(Number(p.damagePerGame)) ? Number(p.damagePerGame) : games > 0 ? Math.round((Number(p.damage) || 0) / games) : 0;
    const topRatePct = Number.isFinite(Number(p.teamTopKillRate))
      ? Math.round(Number(p.teamTopKillRate) * 1000) / 10
      : games > 0 && Number.isFinite(Number(p.teamTopKills))
        ? Math.round((Number(p.teamTopKills) / games) * 1000) / 10
        : 0;
    const t = p.tier || {};
    return [
      idx + 1,
      String(p.key || ""),
      String(p.ign || ""),
      games,
      Number(p.kills) || 0,
      Math.floor(Number(p.damage) || 0),
      kpg,
      dpg,
      topRatePct,
      Number(p.ar) || 0,
      String(t.code || "UNRANKED"),
      Number(t.level) || 0,
      t.isPlacement ? "배치중" : "정식배치",
      p.bpi != null ? Number(p.bpi) : "",
      p.cps != null ? Number(p.cps) : "",
      String(p.sample || (games >= 10 ? "ok" : "low")),
      stamp,
    ];
  });
  return sanitizeRows([header, ...rows]);
}

// 4) 명예의전당_시상원장
function buildHallOfFameRows(awards, { updatedAt } = {}) {
  const header = [
    "회차ID", "회차명", "개최일", "우승팀", "우승점수",
    "Track1_MVP", "Track1_기록", "Track2_루키MVP", "Track2_기록",
    "승급자요약", "보상/역할지급상태", "기록시각(KST)",
  ];
  const list = Array.isArray(awards) ? awards : [];
  const defaultStamp = formatKstIso(updatedAt || Date.now());
  const rows = list.map((a) => {
    const promos = Array.isArray(a.promotions)
      ? a.promotions.map((pr) => `${pr.ign}(${pr.toTier && pr.toTier.code ? pr.toTier.code : pr.toTier || ""})`).join(", ")
      : String(a.promotionSummary || "");
    return [
      a.eventId != null ? Number(a.eventId) : "",
      String(a.eventName || ""),
      String(a.eventDate || formatKstIso(a.endedAt).slice(0, 10)),
      String(a.winnerTeam || ""),
      a.winnerScore != null ? Number(a.winnerScore) : "",
      String((a.overallMvp && a.overallMvp.ign) || a.track1Mvp || ""),
      a.overallMvp ? `${a.overallMvp.kills || 0}킬 / ${Math.floor(a.overallMvp.damage || 0)}딜` : String(a.track1Stat || ""),
      String((a.rookieMvp && a.rookieMvp.ign) || a.track2Mvp || ""),
      a.rookieMvp ? `${a.rookieMvp.kills || 0}킬 / ${Math.floor(a.rookieMvp.damage || 0)}딜` : String(a.track2Stat || ""),
      promos,
      String(a.rewardStatus || "대기"),
      formatKstIso(a.recordedAt) || defaultStamp,
    ];
  });
  return sanitizeRows([header, ...rows]);
}

// 동주 시트 v4.2 GMI티어표 A1:C500 스캔 → 헤더 행(B열 '티어') · 데이터 시작 행 · 기존 데이터 행수 · '신규추가' 템플릿 행 추출
function detectGmiTierLayout(existingRows, { defaultHeaderRow = GMI_TIER_DEFAULT_HEADER_ROW } = {}) {
  const rows = Array.isArray(existingRows) ? existingRows : [];
  let headerRow = Number.isInteger(defaultHeaderRow) && defaultHeaderRow >= 1 ? defaultHeaderRow : GMI_TIER_DEFAULT_HEADER_ROW;
  let detected = false;
  const scanLimit = Math.min(10, rows.length);
  for (let i = 0; i < scanLimit; i++) {
    const colB = String((rows[i] && rows[i][1]) || "").trim();
    if (colB.includes("티어")) {
      headerRow = i + 1;
      detected = true;
      break;
    }
  }
  const dataStartRow = headerRow + 1;
  const templateRows = [];
  let lastNonEmptyDataIdx = -1;
  for (let i = dataStartRow - 1; i < rows.length; i++) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const a = r[0] != null ? String(r[0]).trim() : "";
    const b = r[1] != null ? String(r[1]).trim() : "";
    const c = r[2] != null ? String(r[2]).trim() : "";
    if (a || b || c) lastNonEmptyDataIdx = i;
    if (c === "신규추가") {
      templateRows.push([a, b === "" ? "" : (Number.isFinite(Number(b)) ? Number(b) : b), "신규추가"]);
    }
  }
  const prevDataRowCount = lastNonEmptyDataIdx >= dataStartRow - 1 ? (lastNonEmptyDataIdx - (dataStartRow - 1) + 1) : 0;
  return { headerRow, dataStartRow, detected, prevDataRowCount, templateRows };
}

function formatRankedBlendSummary(p) {
  const isPlacementProv = !!(p && (p.isPlacementProvisional === true || p.blendMode === "placement_provisional" || p.tierSource === "placement_provisional"));
  const rk = p && p.rankedStats && typeof p.rankedStats === "object" ? p.rankedStats : null;
  if (isPlacementProv) {
    const parts = [];
    const arc = p.archiveRef || p.placementRef || null;
    if (arc && arc.tier != null && (Number(arc.games) || 0) > 0) {
      parts.push(`지난시즌 ${arc.tier}T(${arc.games}판)`);
    }
    if (rk && (rk.tierLabel || rk.avgDamage != null)) {
      const rkParts = [];
      if (rk.tierLabel) rkParts.push(String(rk.tierLabel));
      if (rk.avgDamage != null) rkParts.push(`${Number(rk.avgDamage)}딜`);
      parts.push(rkParts.join(" "));
    }
    if (!parts.length && p.placementBasis === "dongju_baseline" && p.tier != null) {
      parts.push(`기존 티어 기준선(${p.tier}T)`);
    }
    return parts.join(" + ");
  }
  if (!rk) return "";
  const isUsed = p.rankedBlended === true || p.blendMode === "blended" || p.blendMode === "ranked_only";
  if (!isUsed) return "";
  const parts = [];
  if (rk.tierLabel) parts.push(String(rk.tierLabel));
  if (rk.avgDamage != null) parts.push(`${Number(rk.avgDamage)}딜`);
  if (p.rankedScore != null) parts.push(`(${Number(p.rankedScore)})`);
  return parts.join(" ");
}

// 5) GMI티어표 (동주 시트 v4.2 VLOOKUP 호환 · D/E열 수식 100% 보존 · 양방향 배그닉/디코닉 · F:M 산정근거 · 잔여행 클리어)
//   - A:C (데이터 시작행~끝행): [닉네임, 숫자티어(1~9 또는 ""), "배그닉"|"디코닉"] + 보존된 "신규추가" 행 + 빈 행 패딩
//   - D:E: 절대 건드리지 않음 (사망감점 · 목표할당 기존 시트 수식 보존)
//   - F:M (헤더행~끝행): [티어라벨, 판수, 판당킬, 판당딜, 개인점수, 경쟁전보정, 산정근거, 갱신시각]
function buildGmiTierTableRows(players, {
  updatedAt,
  existingGmiRows = null,
  gmiHeaderRow = null,
  gmiDataStartRow = null,
  gmiTierMinRows = null,
} = {}) {
  const hasExisting = Array.isArray(existingGmiRows);
  const layout = detectGmiTierLayout(existingGmiRows, {
    defaultHeaderRow: gmiHeaderRow != null ? gmiHeaderRow : GMI_TIER_DEFAULT_HEADER_ROW,
  });
  const headerRow = Number.isInteger(gmiHeaderRow) && gmiHeaderRow >= 1 ? gmiHeaderRow : layout.headerRow;
  const dataStartRow = Number.isInteger(gmiDataStartRow) && gmiDataStartRow > headerRow ? gmiDataStartRow : headerRow + 1;

  const rawList = Array.isArray(players) ? players : [];
  const alreadyComputed = rawList.length > 0 && rawList.every(
    (p) => p && typeof p === "object" && typeof p.blendMode === "string" && "isFirstParticipation" in p && "finalScore" in p
  );
  const table = alreadyComputed ? rawList : computeOfficialTierTable(rawList);
  const stamp = formatKstIso(updatedAt || Date.now());

  const acRaw = [];
  const fmDataRaw = [];
  const seenColA = new Set();

  for (const p of table) {
    const isFirst = !!(p.isFirstParticipation || p.tier == null);
    const isPlacementProv = !isFirst && (p.isPlacementProvisional === true || p.blendMode === "placement_provisional" || p.tierSource === "placement_provisional");
    const ign = String(p.ign || "").trim();
    const discordName = String(p.discordName || p.nick || "").trim();
    const tierCell = isFirst ? "" : Number(p.tier);
    const reasonKo = isPlacementProv
      ? PLACEMENT_PROVISIONAL_LABEL
      : (BLEND_MODE_KO[p.blendMode] || (isFirst ? FIRST_PARTICIPATION_LABEL : "킬내기"));
    const tierLabelCell = isFirst
      ? FIRST_PARTICIPATION_LABEL
      : (isPlacementProv
        ? `${String(p.tierLabel || `${tierCell}T`)} · ${PLACEMENT_PROVISIONAL_LABEL}`
        : String(p.tierLabel || FIRST_PARTICIPATION_LABEL));
    const evidence = [
      tierLabelCell,
      Number(p.games) || 0,
      p.killsPerGame != null ? Number(p.killsPerGame) : 0,
      p.avgDmg != null ? Number(p.avgDmg) : 0,
      p.personalScore != null ? Number(p.personalScore) : "",
      formatRankedBlendSummary(p),
      reasonKo,
      stamp,
    ];

    if (ign && !seenColA.has(ign.toLowerCase())) {
      seenColA.add(ign.toLowerCase());
      acRaw.push([ign, tierCell, "배그닉"]);
      fmDataRaw.push(evidence);
    }
    if (discordName && discordName.toLowerCase() !== ign.toLowerCase() && !seenColA.has(discordName.toLowerCase())) {
      seenColA.add(discordName.toLowerCase());
      acRaw.push([discordName, tierCell, "디코닉"]);
      fmDataRaw.push(evidence);
    }
  }

  const playerRowCount = acRaw.length;
  let templateRowCount = 0;
  for (const tpl of layout.templateRows) {
    const key = String(tpl[0] || "").trim().toLowerCase();
    if (key && seenColA.has(key)) continue;
    acRaw.push([tpl[0] || "", tpl[1] === "" ? "" : tpl[1], "신규추가"]);
    fmDataRaw.push(Array(GMI_TIER_EVIDENCE_HEADER.length).fill(""));
    templateRowCount += 1;
  }

  // 선수 수 감소 시 이전 행 잔존 방지: 기존 행수 또는 최소 행수까지 빈 셀 패딩 (D:E 열은 건드리지 않음)
  const fallbackMin = hasExisting ? 0 : GMI_TIER_MIN_ROWS;
  const minTarget = Number.isInteger(gmiTierMinRows) && gmiTierMinRows >= 0 ? gmiTierMinRows : fallbackMin;
  const padTarget = Math.max(acRaw.length, layout.prevDataRowCount, minTarget);
  while (acRaw.length < padTarget) {
    acRaw.push(["", "", ""]);
    fmDataRaw.push(Array(GMI_TIER_EVIDENCE_HEADER.length).fill(""));
  }

  const totalDataRows = Math.max(1, acRaw.length);
  if (acRaw.length === 0) {
    acRaw.push(["", "", ""]);
    fmDataRaw.push(Array(GMI_TIER_EVIDENCE_HEADER.length).fill(""));
  }
  const endRow = dataStartRow + totalDataRows - 1;
  const acRange = sheetRange(TABS.GMI_TIER_TABLE, `A${dataStartRow}:C${endRow}`);
  const fmRange = sheetRange(TABS.GMI_TIER_TABLE, `F${headerRow}:M${endRow}`);

  return {
    headerRow,
    dataStartRow,
    endRow,
    playerRowCount,
    templateRowCount,
    clearedRowCount: Math.max(0, totalDataRows - playerRowCount - templateRowCount),
    acRange,
    fmRange,
    acValues: sanitizeRows(acRaw),
    fmValues: sanitizeRows([[...GMI_TIER_EVIDENCE_HEADER], ...fmDataRaw]),
  };
}

// 동주 시트 'GMI티어표' 수동 복붙용 TSV 빌더 (Railway SA 미설정 시 운영자 1클릭 복붙용 · D:E 수식 절대 침범 금지)
function buildGmiTierTsv(players, { updatedAt = null } = {}) {
  const gmi = buildGmiTierTableRows(players, { updatedAt, gmiTierMinRows: 0 });
  const escTsv = (v) => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ");
  const toTsv = (rows) => rows.map((r) => r.map(escTsv).join("\t")).join("\n");

  const acNonEmpty = gmi.acValues.filter((r) => r[0] !== "" || r[1] !== "" || r[2] !== "");
  const fmTrimmed = gmi.fmValues.slice(0, acNonEmpty.length + 1);

  const rawList = Array.isArray(players) ? players : [];
  const summaryHeader = [
    "배그닉", "디코닉", "이전티어", "새티어", "원시티어", "한칸제한", "티어라벨",
    "판수", "판당킬", "판당딜", "개인점수", "팀점수", "종합점수(1:9)", "잠정여부", "지난시즌(1~8회)참고", "산정근거",
  ];
  const summaryRows = rawList.map((p) => {
    const isFirst = !!(p.isFirstParticipation || p.tier == null);
    const ref = p.archiveRef || p.placementRef || null;
    const refText = ref && ref.tier != null
      ? `${ref.tier}T(${ref.games || 0}판/${ref.avgDmg || 0}딜)`
      : "-";
    return [
      sanitizeCell(p.ign || ""),
      sanitizeCell(p.discordName || p.nick || ""),
      p.prevTier != null ? Number(p.prevTier) : "-",
      isFirst ? "첫참가" : Number(p.tier),
      p.rawTier != null ? Number(p.rawTier) : (isFirst ? "첫참가" : Number(p.tier)),
      p.stepCapped ? "제한적용" : "-",
      sanitizeCell(p.tierLabel || FIRST_PARTICIPATION_LABEL),
      Number(p.games) || 0,
      p.killsPerGame != null ? Number(p.killsPerGame) : 0,
      p.avgDmg != null ? Number(p.avgDmg) : 0,
      p.personalScore != null ? Number(p.personalScore) : "-",
      p.teamScore != null ? Number(p.teamScore) : "-",
      p.finalScore != null ? Number(p.finalScore) : "-",
      p.isPlacementProvisional ? PLACEMENT_PROVISIONAL_LABEL : (p.provisional ? "잠정" : "확정"),
      sanitizeCell(refText),
      sanitizeCell(p.isPlacementProvisional ? PLACEMENT_PROVISIONAL_LABEL : (BLEND_MODE_KO[p.blendMode] || (isFirst ? FIRST_PARTICIPATION_LABEL : "킬내기"))),
    ];
  });

  return {
    tabName: TABS.GMI_TIER_TABLE,
    spreadsheetId: DONGJU_SPREADSHEET_ID,
    acRange: `A${gmi.dataStartRow}:C${gmi.dataStartRow + Math.max(1, acNonEmpty.length) - 1}`,
    fmRange: `F${gmi.headerRow}:M${gmi.dataStartRow + Math.max(1, acNonEmpty.length) - 1}`,
    formulaProtectedCols: ["D", "E"],
    rowCount: acNonEmpty.length,
    playerCount: rawList.length,
    acTsv: toTsv(acNonEmpty),
    fmTsv: toTsv(fmTrimmed),
    tsv: toTsv([summaryHeader, ...summaryRows]),
    rows: [summaryHeader, ...summaryRows],
  };
}

// 스냅샷 → Google Sheets API v4 spreadsheets.values.batchUpdate 요청 객체 생성
function buildBatchUpdateRequest({
  spreadsheetId = "",
  liveBoard = null,
  matchLedger = null,
  careerTiers = null,
  hallOfFame = null,
  gmiTierTable = null,
  existingGmiRows = null,
  gmiHeaderRow = null,
  gmiDataStartRow = null,
  gmiTierMinRows = null,
  valueInputOption = DEFAULT_VALUE_INPUT_OPTION,
  liveBoardMinRows = LIVE_BOARD_MIN_ROWS,
  updatedAt = null,
} = {}) {
  const data = [];
  if (liveBoard != null) {
    data.push({
      range: sheetRange(TABS.LIVE_BOARD),
      majorDimension: "ROWS",
      values: buildLiveBoardRows(liveBoard, { updatedAt, minRows: liveBoardMinRows }),
    });
  }
  if (matchLedger != null) {
    data.push({
      range: sheetRange(TABS.MATCH_LEDGER),
      majorDimension: "ROWS",
      values: buildMatchLedgerRows(matchLedger),
    });
  }
  if (careerTiers != null) {
    data.push({
      range: sheetRange(TABS.CAREER_TIERS),
      majorDimension: "ROWS",
      values: buildCareerTierRows(careerTiers, { updatedAt }),
    });
  }
  if (hallOfFame != null) {
    data.push({
      range: sheetRange(TABS.HALL_OF_FAME),
      majorDimension: "ROWS",
      values: buildHallOfFameRows(hallOfFame, { updatedAt }),
    });
  }
  if (gmiTierTable != null) {
    const gmi = buildGmiTierTableRows(gmiTierTable, {
      updatedAt,
      existingGmiRows,
      gmiHeaderRow,
      gmiDataStartRow,
      gmiTierMinRows,
    });
    // D열(사망감점) · E열(목표할당) 수식 및 헤더 1~headerRow(A:E) 절대 덮어쓰기 금지
    data.push({
      range: gmi.acRange,
      majorDimension: "ROWS",
      values: gmi.acValues,
    });
    data.push({
      range: gmi.fmRange,
      majorDimension: "ROWS",
      values: gmi.fmValues,
    });
  }
  const id = String(spreadsheetId || "").trim();
  return {
    spreadsheetId: id || null,
    url: id ? `${SHEETS_API_BASE}/${encodeURIComponent(id)}/values:batchUpdate` : null,
    method: "POST",
    body: {
      valueInputOption,
      data,
    },
  };
}

// 경량 구글 시트 동기화 어댑터
// env 미설정 또는 dryRun=true 시 네트워크 호출 없이 안전하게 dry-run 결과를 반환한다.
function createSheetsSync({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, dryRun = false } = {}) {
  const spreadsheetId = String(env.KILLRACE_SHEETS_ID || env.GOOGLE_SHEETS_ID || "").trim();
  let sa = null;
  const rawSa = env.KILLRACE_SHEETS_SA || env.GOOGLE_SHEETS_SA || "";
  if (rawSa) {
    try {
      sa = readSa(rawSa);
    } catch (_) {
      log.warn("[killrace-sheets] 서비스 계정 JSON 해석 실패 — dry-run 모드로 유지");
      sa = null;
    }
  }
  const configured = !!(spreadsheetId && sa);
  const enabled = configured && !dryRun;

  let cachedToken = null;
  let tokenExp = 0;

  async function accessToken() {
    if (cachedToken && now() < tokenExp - 60000) return cachedToken;
    const r = await fetchImpl(sa.token_uri || "https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: signedAssertion(sa, Math.floor(now() / 1000)),
      }).toString(),
    });
    if (!r.ok) throw Object.assign(new Error("sheets_token_failed"), { status: r.status });
    const j = await r.json();
    cachedToken = j.access_token;
    tokenExp = now() + (Number(j.expires_in) || 3600) * 1000;
    return cachedToken;
  }

  async function readExistingGmiRows(targetSheetId, tok) {
    try {
      const range = encodeURIComponent(sheetRange(TABS.GMI_TIER_TABLE, "A1:C500"));
      const r = await fetchImpl(`${SHEETS_API_BASE}/${encodeURIComponent(targetSheetId)}/values/${range}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (!r.ok) return null;
      const j = await r.json();
      return Array.isArray(j && j.values) ? j.values : [];
    } catch (_) {
      return null;
    }
  }

  async function readExistingGmiDEFormulas(targetSheetId, tok) {
    try {
      const range = encodeURIComponent(sheetRange(TABS.GMI_TIER_TABLE, "D1:E500"));
      const r = await fetchImpl(`${SHEETS_API_BASE}/${encodeURIComponent(targetSheetId)}/values/${range}?valueRenderOption=FORMULA`, {
        method: "GET",
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (!r.ok) return null;
      const j = await r.json();
      return Array.isArray(j && j.values) ? j.values : [];
    } catch (_) {
      return null;
    }
  }

  async function getMetadata(targetSheetId = spreadsheetId) {
    const id = String(targetSheetId || spreadsheetId || "").trim();
    if (!id || !sa) throw Object.assign(new Error("sheets_not_configured"), { status: 503 });
    const tok = await accessToken();
    const fields = encodeURIComponent("spreadsheetId,properties.title,sheets.properties(sheetId,title,index,gridProperties)");
    const r = await fetchImpl(`${SHEETS_API_BASE}/${encodeURIComponent(id)}?fields=${fields}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tok}` },
    });
    if (!r.ok) throw Object.assign(new Error(`sheets_meta_http_${r.status}`), { status: r.status });
    return r.json();
  }

  async function batchGetValues(targetSheetId = spreadsheetId, ranges = [], { valueRenderOption = "FORMATTED_VALUE" } = {}) {
    const id = String(targetSheetId || spreadsheetId || "").trim();
    if (!id || !sa) throw Object.assign(new Error("sheets_not_configured"), { status: 503 });
    const tok = await accessToken();
    const qs = (Array.isArray(ranges) ? ranges : []).map((rg) => `ranges=${encodeURIComponent(String(rg))}`).join("&");
    const url = `${SHEETS_API_BASE}/${encodeURIComponent(id)}/values:batchGet?${qs}&valueRenderOption=${encodeURIComponent(valueRenderOption)}`;
    const r = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${tok}` },
    });
    if (!r.ok) throw Object.assign(new Error(`sheets_batch_get_http_${r.status}`), { status: r.status });
    return r.json();
  }

  async function batchUpdateValues(targetSheetId = spreadsheetId, data = [], { valueInputOption = DEFAULT_VALUE_INPUT_OPTION } = {}) {
    const id = String(targetSheetId || spreadsheetId || "").trim();
    if (!id || !sa) throw Object.assign(new Error("sheets_not_configured"), { status: 503 });
    const tok = await accessToken();
    const r = await fetchImpl(`${SHEETS_API_BASE}/${encodeURIComponent(id)}/values:batchUpdate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ valueInputOption, data }),
    });
    if (!r.ok) throw Object.assign(new Error(`sheets_batch_update_http_${r.status}`), { status: r.status });
    return r.json();
  }

  async function batchUpdateSpreadsheet(targetSheetId = spreadsheetId, requests = []) {
    const id = String(targetSheetId || spreadsheetId || "").trim();
    if (!id || !sa) throw Object.assign(new Error("sheets_not_configured"), { status: 503 });
    const tok = await accessToken();
    const r = await fetchImpl(`${SHEETS_API_BASE}/${encodeURIComponent(id)}:batchUpdate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests }),
    });
    if (!r.ok) throw Object.assign(new Error(`sheets_struct_update_http_${r.status}`), { status: r.status });
    return r.json();
  }

  async function sync(snapshot = {}, opts = {}) {
    const targetSheetId = String(opts.spreadsheetId || spreadsheetId || "").trim();
    const canSend = !!(targetSheetId && sa && !dryRun && opts.dryRun !== true);
    const hasAnyData = snapshot.liveBoard != null || snapshot.matchLedger != null || snapshot.careerTiers != null || snapshot.hallOfFame != null || snapshot.gmiTierTable != null;
    if (!hasAnyData) {
      const emptyReq = buildBatchUpdateRequest({ spreadsheetId: targetSheetId, valueInputOption: opts.valueInputOption || DEFAULT_VALUE_INPUT_OPTION });
      return { ok: true, dryRun: !canSend, skipped: true, reason: "empty_snapshot", tabs: [], request: emptyReq };
    }

    let tok = null;
    let existingGmiRows = opts.existingGmiRows !== undefined ? opts.existingGmiRows : null;
    if (canSend) {
      tok = await accessToken();
      if (snapshot.gmiTierTable != null && existingGmiRows == null) {
        existingGmiRows = await readExistingGmiRows(targetSheetId, tok);
      }
    }

    const req = buildBatchUpdateRequest({
      spreadsheetId: targetSheetId,
      liveBoard: snapshot.liveBoard,
      matchLedger: snapshot.matchLedger,
      careerTiers: snapshot.careerTiers,
      hallOfFame: snapshot.hallOfFame,
      gmiTierTable: snapshot.gmiTierTable,
      existingGmiRows,
      gmiHeaderRow: opts.gmiHeaderRow != null ? opts.gmiHeaderRow : null,
      gmiDataStartRow: opts.gmiDataStartRow != null ? opts.gmiDataStartRow : null,
      gmiTierMinRows: opts.gmiTierMinRows != null ? opts.gmiTierMinRows : null,
      valueInputOption: opts.valueInputOption || DEFAULT_VALUE_INPUT_OPTION,
      liveBoardMinRows: opts.liveBoardMinRows != null ? opts.liveBoardMinRows : LIVE_BOARD_MIN_ROWS,
      updatedAt: opts.updatedAt || now(),
    });
    const layoutInfo = snapshot.gmiTierTable != null
      ? detectGmiTierLayout(existingGmiRows, { defaultHeaderRow: opts.gmiHeaderRow != null ? opts.gmiHeaderRow : GMI_TIER_DEFAULT_HEADER_ROW })
      : null;
    validateSyncWriteRanges(req.body.data, { gmiHeaderRow: layoutInfo ? layoutInfo.headerRow : GMI_TIER_DEFAULT_HEADER_ROW });

    const tabs = req.body.data.map((d) => d.range);
    if (!canSend) {
      return {
        ok: true,
        dryRun: true,
        reason: opts.dryRun === true || dryRun ? "dry_run" : "env_not_configured",
        tabs,
        tabCount: tabs.length,
        request: req,
      };
    }

    const res = await fetchImpl(req.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(req.body),
    });
    if (!res.ok) {
      throw Object.assign(new Error(`sheets_batch_update_http_${res.status}`), { status: res.status });
    }
    const json = await res.json();

    // 101행 이후 확장 시 기존 D/E 수식은 절대 덮어쓰지 않고 빈 확장 행에만 수식 복사 (옵션: extendGmiFormulas)
    let formulaExtension = null;
    if (snapshot.gmiTierTable != null && opts.extendGmiFormulas === true) {
      const acEntry = req.body.data.find((d) => String(d.range).includes(`'${TABS.GMI_TIER_TABLE}'!A`));
      const mEnd = acEntry && /:C(\d+)$/.exec(String(acEntry.range));
      const endRow = mEnd ? Number(mEnd[1]) : 0;
      const dataStartRow = layoutInfo ? layoutInfo.dataStartRow : (GMI_TIER_DEFAULT_HEADER_ROW + 1);
      if (endRow > 0) {
        const deFormulas = opts.existingGmiDEFormulas !== undefined
          ? opts.existingGmiDEFormulas
          : await readExistingGmiDEFormulas(targetSheetId, tok);
        const ext = buildGmiFormulaExtension(deFormulas, { dataStartRow, endRow });
        if (ext) {
          await batchUpdateValues(targetSheetId, [{ range: ext.range, majorDimension: "ROWS", values: ext.values }], { valueInputOption: "USER_ENTERED" });
          formulaExtension = { range: ext.range, rowsFilled: ext.values.length, clonedFromRow: ext.fromRow };
        }
      }
    }

    return {
      ok: true,
      dryRun: false,
      tabs,
      tabCount: tabs.length,
      totalUpdatedCells: Number(json && json.totalUpdatedCells) || 0,
      totalUpdatedRows: Number(json && json.totalUpdatedRows) || 0,
      ...(formulaExtension ? { formulaExtension } : {}),
      response: json,
    };
  }

  return {
    enabled,
    configured,
    spreadsheetId,
    sync,
    syncAll: sync,
    getMetadata,
    batchGetValues,
    batchUpdateValues,
    batchUpdateSpreadsheet,
    buildBatchUpdateRequest: (snap, opts) => buildBatchUpdateRequest({ spreadsheetId, ...snap, ...opts }),
  };
}

module.exports = {
  SCOPE,
  SHEETS_API_BASE,
  DEFAULT_VALUE_INPUT_OPTION,
  LIVE_BOARD_MIN_ROWS,
  GMI_TIER_DEFAULT_HEADER_ROW,
  GMI_TIER_MIN_ROWS,
  GMI_TIER_EVIDENCE_HEADER,
  DONGJU_SPREADSHEET_ID,
  TABS,
  PROTECTED_DONGJU_TABS,
  BLEND_MODE_KO,
  validateSyncWriteRanges,
  shiftFormulaRow,
  buildGmiFormulaExtension,
  sanitizeCell,
  sanitizeRows,
  sheetRange,
  signedAssertion,
  readSa,
  detectGmiTierLayout,
  buildLiveBoardRows,
  buildMatchLedgerRows,
  buildCareerTierRows,
  buildHallOfFameRows,
  buildGmiTierTableRows,
  buildGmiTierTsv,
  buildBatchUpdateRequest,
  createSheetsSync,
  _test: { formatKstIso, FORMULA_PREFIX_RE },
};
