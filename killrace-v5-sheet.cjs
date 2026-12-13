"use strict";
// ═══════════════ GmI 킬내기 v5 — 동주 시트 실시간 읽기 · 봇 자동 덮어쓰기(🟡→🟢) · 9회 시연 · 관리자 시트 관리 ═══════════════
// 소관: GmI(카지노 트랙) · q_1797158 + q_1797159 + q_1797160 + q_1797161 + q_1797162 정본.
// 외부 의존성 0 · 기존 KILLRACE_SHEETS_SA / KILLRACE_SHEETS_ID 서비스 계정 공유 · fail-closed admin 게이트 필수.
// 구조:
//   - 손입력 = 🟡 잠정 (선택 · 다음 판 비행기에서 뛰어내리기 전까지)
//   - PUBG API 집계 = 🟢 확정 (봇 킬·딜 제외 순수 인간 기록으로 자동 덮어쓰기 + 회색 작은 차이 표기)
//   - 기여 0 사망만 티어 감점 (ISNUMBER(킬) & ISNUMBER(딜) & 킬=0 & 딜<100) · 이탈/늦부활 -10 고정 · 상금 0(벌칙만)
//   - 컷 초과(started_at KST > 큐 마감) = 시간 초과 · 0점
//   - 미등록자(디코닉↔스팀닉 미연동) = 시트 최상단 빨간 줄 '등록 필요: ○○'

const {
  TIER_DEATH_PENALTY,
  TIER_DEATH_PENALTY_NONE,
  TIER_ALLOT,
  TIER_ALLOT_NONE,
  TIER_GOAL_80,
  TIER_GOAL_80_NONE,
  tierDeathPenaltyOf,
  tierGoal80Of,
  isZeroContrib,
  zeroContribDeathPenaltyOf,
  inHardWindow,
  _test: { startsInWindow, LEAVE_SCORE, CHICKEN_BONUS },
} = require("./killrace.cjs");
const {
  DONGJU_SPREADSHEET_ID,
  TABS,
  sheetRange,
  sanitizeCell,
  sanitizeRows,
} = require("./killrace-sheets-sync.cjs");

const V5_TAB_NAME = TABS.V5_LIVE; // "킬내기 v5"
const V5_CACHE_TTL_MS = 15_000;   // 15초 메모리 캐시 (?obs=1 20초 폴링 대응)
const V5_MAX_LEDGER_ROWS = 80;
const V5_LEDGER_START_ROW = 15;   // 1~14행: 타이틀·미등록배너·안내2줄·팀카드(6팀)·메타·원장헤더
const V5_TEAM_START_ROW = 6;      // 6~11행: 최대 6팀 고정 요약 카드
const V5_MAX_TEAMS = 6;
const V5_META_ROW = 12;
const V5_LEDGER_HEADER_ROW = 14;
const V5_GRACE_MINUTES = 5;

const STATUS_PROVISIONAL = "🟡 잠정";
const STATUS_CONFIRMED = "🟢 확정";
const STATUS_CUTOFF = "시간 초과 · 0점";

// Part B 최종 라벨 정본 (q_1797162)
const V5_GUIDE_LINE_1 =
  "노란 칸(킬 · 딜 · 치킨 O · 비고)은 선택 입력(다음 판 비행기에서 뛰어내리기 전까지) · 안 적어도 판 끝나면 봇이 자동 확정 · 22시 끝난 뒤 5분간 마지막 판 입력 → 최종 결과";
const V5_GUIDE_LINE_2 =
  "1킬 1점 · 팀딜 100당 1점 · 치킨 +8 · 0킬&100딜 미만 티어 감점 · 🟡 잠정(손입력) → 🟢 확정(봇 킬·딜 제외 자동 덮어쓰기) · 상금 없음(벌칙만)";

// Part B GmI 마크 정본 팀별 고정 HEX 팔레트
const GMI_TEAM_PALETTE = Object.freeze([
  Object.freeze({ teamIndex: 1, key: "G", label: "1팀(G 크림슨)", obs: "#FF3352", sheetHeader: "#D92642", sheetHeaderText: "#FFFFFF", sheetTint: "#FFF0F2" }),
  Object.freeze({ teamIndex: 2, key: "m", label: "2팀(m 시안)", obs: "#00D9FF", sheetHeader: "#0284C7", sheetHeaderText: "#FFFFFF", sheetTint: "#ECFAFF" }),
  Object.freeze({ teamIndex: 3, key: "I", label: "3팀(I 에메랄드)", obs: "#1AE66B", sheetHeader: "#15803D", sheetHeaderText: "#FFFFFF", sheetTint: "#ECFDF3" }),
  Object.freeze({ teamIndex: 4, key: "V", label: "4팀(로열 바이올렛)", obs: "#B47CFF", sheetHeader: "#7C3AED", sheetHeaderText: "#FFFFFF", sheetTint: "#F5F0FF" }),
  Object.freeze({ teamIndex: 5, key: "A", label: "5팀(앰버 골드)", obs: "#FFB830", sheetHeader: "#C26B00", sheetHeaderText: "#FFFFFF", sheetTint: "#FFF8EB" }),
  Object.freeze({ teamIndex: 6, key: "R", label: "6팀(소프트 로즈)", obs: "#F0A3CF", sheetHeader: "#BE185D", sheetHeaderText: "#FFFFFF", sheetTint: "#FDF2F8" }),
]);

const V5_COLORS = Object.freeze({
  bannerDark: "#111827",
  bannerText: "#FFFFFF",
  accentGold: "#F59E0B",
  alertRedBg: "#FEE2E2",
  alertRedText: "#B91C1C",
  guideBg: "#F8FAFC",
  guideText: "#1E293B",
  yellowInputBg: "#FFF9C4",
  yellowInputBorder: "#E6C200",
  autoCalcBg: "#F3F4F6",
  surfaceWhite: "#FFFFFF",
  diffNoteText: "#6B7280",
  diffBorderRed: "#DC2626",
  statusProvisionalBg: "#FEF3C7",
  statusConfirmedBg: "#D1FAE5",
  statusCutoffBg: "#FEE2E2",
  obsGlassBg: "rgba(14,17,24,0.88)",
});

// 유비서 한마디 확정 초안 (판 종료 직후만 5~6초 노출 · 교전 중 절대 금지 · 쿨타임 30초+)
const YUBISEO_COMMENTARY_TEMPLATES = Object.freeze({
  displayRule: Object.freeze({
    trigger: "post_match_only",
    durationSec: 5.5,
    cooldownSec: 30,
    duringCombat: false,
    avatarPolicy: "text_or_flower_blouse_only",
  }),
  overtake: Object.freeze([
    "{team} 역전?! 선두 자리 뺏겼는데 어떡해~",
    "오~ {team} 치고 올라왔다! 지금 1등 교체!",
    "{prev} 잠깐 방심한 사이에 {team} 1위 탈환~",
  ]),
  chickenOrSurge: Object.freeze([
    "{team} 치킨! 방금 판 제대로 터졌네~",
    "와 {team} +{pts}점?! 이 기세면 목표 코앞이야!",
  ]),
  penaltyDanger: Object.freeze([
    "{team} 지금 벌칙 1순위야… 다음 판 꼭 살려와!",
    "{team} 슬슬 위험해~ 벌칙 피하려면 지금부터야!",
  ]),
  goalReached: Object.freeze([
    "{team} 목표 100% 돌파! 먼저 도착했네~",
  ]),
  zeroContribPenalty: Object.freeze([
    "어라, 방금 0킬 100딜 미만 감점 떴어… 다음 판엔 쏴보자!",
  ]),
  graceWindow: Object.freeze([
    "경기 끝! 5분 동안 마지막 판 입력하면 최종 결과 나와~",
  ]),
  finalConfirmed: Object.freeze([
    "최종 확정! 우승 {winTeam}, 벌칙 {loseTeam} 당첨~ 수고했어!",
  ]),
});

const V5_TEAM_HEADER = Object.freeze([
  "팀", "팀장", "팀원(디코닉)", "목표점수", "현재점수", "달성률",
  "진행판수", "확정/잠정", "대기판수", "현재순위", "🔥핫한사람", "💤2판연속기여0", "상태",
]);

const V5_LEDGER_HEADER = Object.freeze([
  "판", "팀", "상태", "치킨(O)",
  "1번 닉", "1번 킬", "1번 딜",
  "2번 닉", "2번 킬", "2번 딜",
  "3번 닉", "3번 킬", "3번 딜",
  "4번 닉", "4번 킬", "4번 딜",
  "기여0감점", "판점수", "비고", "봇대조/차이", "시작시각(KST)", "확정시각(ISO)", "매치ID",
]);

const A1_WINDOW_RE = /^[A-Z]{1,3}\d{1,4}:[A-Z]{1,3}\d{1,4}$/;
const MAX_BATCH_UPDATES = 100;
const MAX_BATCH_CELLS = 5000;
const MAX_TEST_TABS = 10;

function hexToRgb01(hex) {
  const clean = String(hex || "#FFFFFF").replace(/^#/, "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return {
    red: Number.isFinite(r) ? r : 1,
    green: Number.isFinite(g) ? g : 1,
    blue: Number.isFinite(b) ? b : 1,
  };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatKstDateTime(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 9 * 3600e3);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function formatKstHms(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 9 * 3600e3);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

function toFiniteNumOrNull(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function statusCodeOfLabel(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.includes("시간 초과") || s.toLowerCase() === "cutoff_exceeded") return "cutoff_exceeded";
  if (s.includes("확정") || s.includes("🟢") || s.toLowerCase() === "confirmed") return "confirmed";
  if (s.includes("잠정") || s.includes("🟡") || s.toLowerCase() === "provisional") return "provisional";
  return null;
}

// ═══════════════ 1. 시트 v5 수식 빌더 (기여 0 사망 경계값 4건 엄수) ═══════════════

// 행 r의 기여 0 사망 감점 수식:
//   - 빈칸(미입력) 오감점 차단: ISNUMBER(킬) & ISNUMBER(딜) 필수
//   - 100딜 경계: 99딜 감점 / 100딜 감점 0 (딜<100 엄수)
//   - 1킬+50딜 또는 0킬+100딜: 감점 0
function buildZeroContribPenaltyFormula(r) {
  const slotTerm = (nickCol, killCol, dmgCol) => {
    const vlk = `VLOOKUP(${nickCol}${r},'GMI티어표'!$A$4:$D$500,4,FALSE)`;
    return `IF(AND(${nickCol}${r}<>"",ISNUMBER(${killCol}${r}),ISNUMBER(${dmgCol}${r}),${killCol}${r}=0,${dmgCol}${r}<100),IFERROR(IF(ISNUMBER(${vlk}),ABS(${vlk}),${TIER_DEATH_PENALTY_NONE}),${TIER_DEATH_PENALTY_NONE}),0)`;
  };
  return `=IF(AND(E${r}="",H${r}="",K${r}="",N${r}=""),"",-(${slotTerm("E", "F", "G")}+${slotTerm("H", "I", "J")}+${slotTerm("K", "L", "M")}+${slotTerm("N", "O", "P")}))`;
}

// 행 r의 판 점수 수식:
//   - 컷 초과("시간 초과 · 0점") -> 0점
//   - 이탈 / 늦부활 -> -10 고정 우선
//   - 그 외: 킬 합 + INT(딜 합 / 100) + 치킨(O -> +8) + 기여0감점(Q열 음수)
function buildGameScoreFormula(r) {
  return `=IF(AND(COUNT(F${r},I${r},L${r},O${r})=0,S${r}="",C${r}=""),"",IF(C${r}="${STATUS_CUTOFF}",0,IF(OR(ISNUMBER(SEARCH("이탈",S${r})),ISNUMBER(SEARCH("늦부활",S${r})),ISNUMBER(SEARCH("늦은부활",S${r}))),-10,SUM(F${r},I${r},L${r},O${r})+INT(SUM(G${r},J${r},M${r},P${r})/100)+IF(UPPER(TRIM(D${r}))="O",${CHICKEN_BONUS},0)+N(Q${r}))))`;
}

// 팀 요약 카드 행 r(6~11)의 수식 행 생성
function buildTeamSummaryRow(teamIdx, teamDef = null) {
  const r = V5_TEAM_START_ROW + teamIdx;
  const endLedger = V5_LEDGER_START_ROW + V5_MAX_LEDGER_ROWS - 1;
  const name = teamDef && teamDef.name ? String(teamDef.name) : `${teamIdx + 1}팀`;
  const captain = teamDef && teamDef.captain ? String(teamDef.captain) : "";
  const memberNames = teamDef && Array.isArray(teamDef.members)
    ? teamDef.members.map((m) => (typeof m === "string" ? m : (m.discordName || m.nick || m.ign || ""))).filter(Boolean).join(", ")
    : "";
  const goalVal = teamDef && Number.isFinite(Number(teamDef.goal)) && Number(teamDef.goal) > 0
    ? Number(teamDef.goal)
    : "";
  return [
    name,
    captain,
    memberNames,
    goalVal,
    `=IF(A${r}="","",SUMIFS($R$${V5_LEDGER_START_ROW}:$R$${endLedger},$B$${V5_LEDGER_START_ROW}:$B$${endLedger},A${r},$C$${V5_LEDGER_START_ROW}:$C$${endLedger},"<>${STATUS_CUTOFF}"))`,
    `=IF(OR(A${r}="",NOT(ISNUMBER(D${r})),D${r}<=0),"",E${r}/D${r})`,
    `=IF(A${r}="","",COUNTIFS($B$${V5_LEDGER_START_ROW}:$B$${endLedger},A${r},$C$${V5_LEDGER_START_ROW}:$C$${endLedger},"<>${STATUS_CUTOFF}",$R$${V5_LEDGER_START_ROW}:$R$${endLedger},"<>"))`,
    `=IF(A${r}="","",COUNTIFS($B$${V5_LEDGER_START_ROW}:$B$${endLedger},A${r},$C$${V5_LEDGER_START_ROW}:$C$${endLedger},"${STATUS_CONFIRMED}")&"확정 / "&COUNTIFS($B$${V5_LEDGER_START_ROW}:$B$${endLedger},A${r},$C$${V5_LEDGER_START_ROW}:$C$${endLedger},"${STATUS_PROVISIONAL}")&"잠정")`,
    `=IF(OR(A${r}="",G${r}=""),"",IF(MAX($G$${V5_TEAM_START_ROW}:$G$${V5_TEAM_START_ROW + V5_MAX_TEAMS - 1})>G${r},"⏳ "&(MAX($G$${V5_TEAM_START_ROW}:$G$${V5_TEAM_START_ROW + V5_MAX_TEAMS - 1})-G${r})&"판 대기","진행중"))`,
    `=IF(OR(A${r}="",NOT(ISNUMBER(F${r}))),"",RANK(F${r},$F$${V5_TEAM_START_ROW}:$F$${V5_TEAM_START_ROW + V5_MAX_TEAMS - 1},0))`,
    "",
    "",
    `=IF(OR(A${r}="",NOT(ISNUMBER(F${r}))),"",IF(F${r}>=1,"🎯 목표 돌파",IF(J${r}=MAX($J$${V5_TEAM_START_ROW}:$J$${V5_TEAM_START_ROW + V5_MAX_TEAMS - 1}),"벌칙 위기","진행중")))`,
  ];
}

// 킬내기 v5 전체 초기 값 그리드 생성 (USER_ENTERED)
function buildV5SheetInitialValues({
  eventId = "",
  eventName = "GmI 킬내기 v5",
  startKst = "20:00",
  endKst = "22:00",
  graceMin = V5_GRACE_MINUTES,
  teams = [],
  unregisteredMembers = [],
  updatedAtMs = Date.now(),
  ledgerRows = V5_MAX_LEDGER_ROWS,
} = {}) {
  const unregList = (Array.isArray(unregisteredMembers) ? unregisteredMembers : []).map((x) => String(x || "").trim()).filter(Boolean);
  const unregBanner = unregList.length ? `등록 필요: ${unregList.join(", ")}` : "등록 완료 (전원 스팀닉 연동)";

  const rows = [];
  // Row 1: Title
  rows.push([
    `GmI 킬내기 v5 — ${eventName}`, "", "", "", "", "", "", "", "", "",
    "마감(KST)", endKst, `유예 +${graceMin}분`, "", "", "", "", "", "", "", "", "", "",
  ]);
  // Row 2: Unregistered Red Alert Banner
  rows.push([
    "미등록 확인", unregBanner, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
  ]);
  // Row 3: Guide Line 1 (q_1797162 정본)
  rows.push([V5_GUIDE_LINE_1]);
  // Row 4: Guide Line 2 (q_1797162 정본)
  rows.push([V5_GUIDE_LINE_2]);
  // Row 5: Team Summary Header
  rows.push([...V5_TEAM_HEADER]);
  // Rows 6~11: 6 Team Summary Cards
  for (let i = 0; i < V5_MAX_TEAMS; i++) {
    rows.push(buildTeamSummaryRow(i, teams[i] || null));
  }
  // Row 12: Event Meta Row (for API parser)
  rows.push([
    "회차ID", eventId, "시작(KST)", startKst, "마감(KST)", endKst, "유예(분)", graceMin,
    "갱신시각(KST)", formatKstDateTime(updatedAtMs), "", "", "",
  ]);
  // Row 13: Ledger Section Title
  rows.push([
    "판별 기록 원장 (노란칸 = 선택 손입력 🟡 잠정 · 봇 집계 완료 시 🟢 확정 자동 덮어쓰기 · 기여 0 사망만 티어 감점)",
  ]);
  // Row 14: Ledger Header
  rows.push([...V5_LEDGER_HEADER]);
  // Rows 15..14+ledgerRows: Blank ledger rows with live zero-contrib penalty & game score formulas
  const count = Math.max(10, Math.min(200, Math.floor(Number(ledgerRows) || V5_MAX_LEDGER_ROWS)));
  for (let i = 0; i < count; i++) {
    const r = V5_LEDGER_START_ROW + i;
    rows.push([
      "", "", "", "",
      "", "", "",
      "", "", "",
      "", "", "",
      "", "", "",
      buildZeroContribPenaltyFormula(r),
      buildGameScoreFormula(r),
      "", "", "", "", "",
    ]);
  }
  return rows;
}

// 킬내기 v5 시트 서식(batchUpdateSpreadsheet requests) 빌더:
//   - GmI HEX 팀 팔레트, 큰 글씨(헤더 12~14pt Bold, 총점/달성률 14~16pt Bold, 입력 12pt), 행높이 32px
//   - 상단 14행 고정 + 좌측 3열 고정
//   - 노란 입력칸(#FFF9C4 / 테두리 #E6C200), 회색 봇대조 노트(#6B7280 9pt)
//   - 조건부 서식: 봇대조 차이("손 ") 발생 시 빨간 테두리/하이라이트 + 상태(🟡/🟢/시간 초과) 색 배지
function buildV5FormatRequests(sheetId, { ledgerRows = V5_MAX_LEDGER_ROWS } = {}) {
  const sid = Number(sheetId);
  const endLedgerRowIdx = V5_LEDGER_START_ROW - 1 + Math.max(10, Math.min(200, Math.floor(Number(ledgerRows) || V5_MAX_LEDGER_ROWS)));
  const yellowBorder = { style: "SOLID", width: 1, color: hexToRgb01(V5_COLORS.yellowInputBorder) };
  const requests = [
    // 1) 상단 14행 · 좌측 3열 고정
    {
      updateSheetProperties: {
        properties: {
          sheetId: sid,
          gridProperties: { frozenRowCount: V5_LEDGER_HEADER_ROW, frozenColumnCount: 3 },
        },
        fields: "gridProperties.frozenRowCount,gridProperties.frozenColumnCount",
      },
    },
    // 2) 행 높이 32px 통일 (30~34px 가독성 기준)
    {
      updateDimensionProperties: {
        range: { sheetId: sid, dimension: "ROWS", startIndex: 0, endIndex: endLedgerRowIdx },
        properties: { pixelSize: 32 },
        fields: "pixelSize",
      },
    },
    // 3) Row 1 타이틀 배너 (다크 네이비 + 흰색 14pt Bold)
    {
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 23 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.bannerDark),
            textFormat: { foregroundColor: hexToRgb01(V5_COLORS.bannerText), fontSize: 14, bold: true },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    },
    // 4) Row 2 미등록자 빨간 줄 (#FEE2E2 / #B91C1C Bold)
    {
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 23 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.alertRedBg),
            textFormat: { foregroundColor: hexToRgb01(V5_COLORS.alertRedText), fontSize: 12, bold: true },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    },
    // 5) Row 3~4 안내 문구 2줄
    {
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 2, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 23 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.guideBg),
            textFormat: { foregroundColor: hexToRgb01(V5_COLORS.guideText), fontSize: 11, bold: true },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    },
    // 6) Row 5 팀 요약 헤더 + Row 14 원장 헤더 (12pt Bold)
    {
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 4, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: 13 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.bannerDark),
            textFormat: { foregroundColor: hexToRgb01(V5_COLORS.bannerText), fontSize: 12, bold: true },
            horizontalAlignment: "CENTER",
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)",
      },
    },
    {
      repeatCell: {
        range: { sheetId: sid, startRowIndex: 13, endRowIndex: 14, startColumnIndex: 0, endColumnIndex: 23 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.bannerDark),
            textFormat: { foregroundColor: hexToRgb01(V5_COLORS.bannerText), fontSize: 12, bold: true },
            horizontalAlignment: "CENTER",
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)",
      },
    },
  ];

  // 7) 6팀 고정 HEX 팔레트 (A열 헤더색+흰글자 · B~M열 연틴트 · 총점 E열 & 달성률 F열 15pt Bold)
  for (let i = 0; i < V5_MAX_TEAMS; i++) {
    const pal = GMI_TEAM_PALETTE[i];
    const rowIdx = V5_TEAM_START_ROW - 1 + i;
    requests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: rowIdx, endRowIndex: rowIdx + 1, startColumnIndex: 0, endColumnIndex: 1 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(pal.sheetHeader),
            textFormat: { foregroundColor: hexToRgb01(pal.sheetHeaderText), fontSize: 13, bold: true },
            horizontalAlignment: "CENTER",
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)",
      },
    });
    requests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: rowIdx, endRowIndex: rowIdx + 1, startColumnIndex: 1, endColumnIndex: 13 },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(pal.sheetTint),
            textFormat: { fontSize: 12, bold: false },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    });
    requests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: rowIdx, endRowIndex: rowIdx + 1, startColumnIndex: 4, endColumnIndex: 6 },
        cell: {
          userEnteredFormat: {
            textFormat: { fontSize: 15, bold: true },
            horizontalAlignment: "CENTER",
            numberFormat: { type: "PERCENT", pattern: "0.0%" },
          },
        },
        fields: "userEnteredFormat(textFormat,horizontalAlignment)",
      },
    });
    requests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: rowIdx, endRowIndex: rowIdx + 1, startColumnIndex: 5, endColumnIndex: 6 },
        cell: {
          userEnteredFormat: {
            numberFormat: { type: "PERCENT", pattern: "0.0%" },
          },
        },
        fields: "userEnteredFormat.numberFormat",
      },
    });
  }

  // 8) 노란 입력칸 (#FFF9C4 + 테두리 #E6C200 · 12pt): D(치킨O), F:G, I:J, L:M, O:P, S(비고)
  const yellowColRanges = [
    [3, 4],   // D: 치킨(O)
    [5, 7],   // F:G 1번 킬/딜
    [8, 10],  // I:J 2번 킬/딜
    [11, 13], // L:M 3번 킬/딜
    [14, 16], // O:P 4번 킬/딜
    [18, 19], // S: 비고
  ];
  for (const [startCol, endCol] of yellowColRanges) {
    requests.push({
      repeatCell: {
        range: { sheetId: sid, startRowIndex: V5_LEDGER_START_ROW - 1, endRowIndex: endLedgerRowIdx, startColumnIndex: startCol, endColumnIndex: endCol },
        cell: {
          userEnteredFormat: {
            backgroundColor: hexToRgb01(V5_COLORS.yellowInputBg),
            textFormat: { fontSize: 12 },
            horizontalAlignment: "CENTER",
            verticalAlignment: "MIDDLE",
            borders: { top: yellowBorder, bottom: yellowBorder, left: yellowBorder, right: yellowBorder },
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,borders)",
      },
    });
  }

  // 9) 자동 계산 칸 Q:R (#F3F4F6 · 14pt Bold)
  requests.push({
    repeatCell: {
      range: { sheetId: sid, startRowIndex: V5_LEDGER_START_ROW - 1, endRowIndex: endLedgerRowIdx, startColumnIndex: 16, endColumnIndex: 18 },
      cell: {
        userEnteredFormat: {
          backgroundColor: hexToRgb01(V5_COLORS.autoCalcBg),
          textFormat: { fontSize: 14, bold: true },
          horizontalAlignment: "CENTER",
          verticalAlignment: "MIDDLE",
        },
      },
      fields: "userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment)",
    },
  });

  // 10) T열 봇대조/차이 노트 (#6B7280 · 9pt 회색 작은 글씨)
  requests.push({
    repeatCell: {
      range: { sheetId: sid, startRowIndex: V5_LEDGER_START_ROW - 1, endRowIndex: endLedgerRowIdx, startColumnIndex: 19, endColumnIndex: 20 },
      cell: {
        userEnteredFormat: {
          backgroundColor: hexToRgb01(V5_COLORS.surfaceWhite),
          textFormat: { foregroundColor: hexToRgb01(V5_COLORS.diffNoteText), fontSize: 9 },
          verticalAlignment: "MIDDLE",
        },
      },
      fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
    },
  });

  // 11) 조건부 서식: 봇 대조 차이 발생("손 ") → 빨간 강조 · 상태 🟡/🟢/시간 초과 배지
  const ledgerRange = { sheetId: sid, startRowIndex: V5_LEDGER_START_ROW - 1, endRowIndex: endLedgerRowIdx, startColumnIndex: 0, endColumnIndex: 20 };
  const statusRange = { sheetId: sid, startRowIndex: V5_LEDGER_START_ROW - 1, endRowIndex: endLedgerRowIdx, startColumnIndex: 2, endColumnIndex: 3 };
  requests.push(
    {
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [ledgerRange],
          booleanRule: {
            condition: { type: "CUSTOM_FORMULA", values: [{ userEnteredValue: `=ISNUMBER(SEARCH("손 ",$T${V5_LEDGER_START_ROW}))` }] },
            format: {
              textFormat: { foregroundColor: hexToRgb01(V5_COLORS.diffBorderRed) },
            },
          },
        },
      },
    },
    {
      addConditionalFormatRule: {
        index: 1,
        rule: {
          ranges: [statusRange],
          booleanRule: {
            condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: "잠정" }] },
            format: { backgroundColor: hexToRgb01(V5_COLORS.statusProvisionalBg), textFormat: { bold: true } },
          },
        },
      },
    },
    {
      addConditionalFormatRule: {
        index: 2,
        rule: {
          ranges: [statusRange],
          booleanRule: {
            condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: "확정" }] },
            format: { backgroundColor: hexToRgb01(V5_COLORS.statusConfirmedBg), textFormat: { bold: true } },
          },
        },
      },
    },
    {
      addConditionalFormatRule: {
        index: 3,
        rule: {
          ranges: [statusRange],
          booleanRule: {
            condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: "시간 초과" }] },
            format: { backgroundColor: hexToRgb01(V5_COLORS.statusCutoffBg), textFormat: { foregroundColor: hexToRgb01(V5_COLORS.alertRedText), bold: true } },
          },
        },
      },
    }
  );

  return requests;
}

// ═══════════════ 2. PUBG API 확정 기입 · 손입력(🟡) → 봇집계(🟢) 자동 덮어쓰기 (q_1797162) ═══════════════

function buildBotAndManualDiffNote({ botKills = 0, botDamage = 0, botPointDiff = 0, manualKills = null, confirmedKills = 0, manualDamage = null, confirmedDamage = 0 } = {}) {
  const parts = [];
  if (botKills > 0 || botDamage > 0) {
    parts.push(`봇 ${botKills}킬 · ${Math.round(botDamage)}딜 제외 → -${botPointDiff}점`);
  }
  const diffParts = [];
  if (manualKills != null && manualKills !== confirmedKills) {
    diffParts.push(`손 ${manualKills}킬 → 확정 ${confirmedKills}킬`);
  }
  if (manualDamage != null && Math.round(manualDamage) !== Math.round(confirmedDamage)) {
    diffParts.push(`손 ${Math.round(manualDamage)}딜 → 확정 ${Math.round(confirmedDamage)}딜`);
  }
  if (diffParts.length) parts.push(diffParts.join(" · "));
  return {
    botNote: (botKills > 0 || botDamage > 0) ? `봇 ${botKills}킬 · ${Math.round(botDamage)}딜 제외 → -${botPointDiff}점` : "",
    manualDiff: diffParts.length ? diffParts.join(" · ") : null,
    combinedNote: parts.join(" | "),
  };
}

// 확정 판 계산 + 23열(A:W) 시트 행 생성 (순수 함수)
function computeV5ConfirmedGame({
  ev = null,
  cfg = null,
  teamName = "",
  seq = 1,
  matchId = "",
  startedAtMs = null,
  endedAtMs = null,
  place = 2,
  leave = false,
  reviveOut = false,
  members = [],
  manualRow = null,
  confirmedAtMs = Date.now(),
} = {}) {
  const rawMembers = Array.isArray(members) ? members.slice(0, 4) : [];
  let rawKillsTotal = 0;
  let rawDamageTotal = 0;
  let humanKillsTotal = 0;
  let humanDamageTotal = 0;
  let botKillsTotal = 0;
  let botDamageTotal = 0;
  let zeroContribPenalty = 0;

  const normalizedMembers = rawMembers.map((m, idx) => {
    const slot = Number.isInteger(Number(m && m.slot)) ? Number(m.slot) : idx + 1;
    // q_1797162 정본: 선수 이름 디코닉 통일 (디코닉 없으면 IGN 폴백)
    const nick = String((m && (m.discordName || m.nick || m.ign)) || "").trim();
    const rawKillsNum = toFiniteNumOrNull(m && m.kills);
    const rawDamageNum = toFiniteNumOrNull(m && m.damage);
    const hasValidStats = rawKillsNum !== null && rawDamageNum !== null;
    const rawKills = rawKillsNum !== null ? Math.max(0, rawKillsNum) : 0;
    const rawDamage = rawDamageNum !== null ? Math.max(0, rawDamageNum) : 0;
    const botKills = rawKillsNum !== null ? Math.max(0, toFiniteNumOrNull(m && (m.botKills ?? m.bot_kills)) ?? 0) : 0;
    const botDmg = rawDamageNum !== null ? Math.max(0, toFiniteNumOrNull(m && (m.botDmg ?? m.bot_dmg)) ?? 0) : 0;
    const kills = rawKillsNum !== null ? Math.max(0, rawKills - botKills) : null;
    const damage = rawDamageNum !== null ? Math.max(0, Math.round(rawDamage - botDmg)) : null;
    const dead = m && typeof m.dead === "boolean"
      ? m.dead
      : (m && typeof m.deathType === "string" && m.deathType !== "" ? m.deathType !== "alive" : Number(place) !== 1);
    const tier = m && m.tier != null && m.tier !== "" && Number.isFinite(Number(m.tier)) ? Number(m.tier) : null;
    // BLOCK 1 수정: kills/damage 둘 다 유효한 유한 숫자일 때만 기여 0 사망 판정 (미입력 null/""/undefined/NaN 오감점 차단)
    const penalty = hasValidStats ? zeroContribDeathPenaltyOf({ tier, dead, kills, damage }) : 0;

    rawKillsTotal += rawKills;
    rawDamageTotal += rawDamage;
    if (kills !== null) humanKillsTotal += kills;
    if (damage !== null) humanDamageTotal += damage;
    botKillsTotal += botKills;
    botDamageTotal += botDmg;
    zeroContribPenalty += penalty;

    return {
      slot,
      nick,
      ign: String((m && m.ign) || nick),
      tier,
      kills,
      damage,
      botKills,
      botDmg: Math.round(botDmg),
      dead,
      zeroContribDeath: penalty > 0,
      penalty,
    };
  });

  // 컷 판정: event_defs 설정 그대로 따름 (started_at KST)
  let cutoffExceeded = false;
  if (ev && Number.isFinite(ev.start) && Number.isFinite(ev.end) && Number.isFinite(startedAtMs)) {
    const timeCutMode = cfg && cfg.timeCutMode === "hard" ? "hard" : "start_only";
    const allowed = timeCutMode === "hard"
      ? inHardWindow(startedAtMs, endedAtMs, ev)
      : startsInWindow(startedAtMs, ev);
    cutoffExceeded = !allowed;
  }

  const rawDmgPts = Math.floor(rawDamageTotal / 100 + 1e-9);
  const humanDmgPts = Math.floor(humanDamageTotal / 100 + 1e-9);
  const botPointDiff = Math.max(0, (rawKillsTotal - humanKillsTotal) + (rawDmgPts - humanDmgPts));

  const chicken = Number(place) === 1;
  const outFlag = !!(leave || reviveOut);
  const score = cutoffExceeded
    ? 0
    : (outFlag
      ? LEAVE_SCORE
      : humanKillsTotal + humanDmgPts + (chicken ? CHICKEN_BONUS : 0) - zeroContribPenalty);

  const status = cutoffExceeded ? "cutoff_exceeded" : "confirmed";
  const statusLabel = cutoffExceeded ? STATUS_CUTOFF : STATUS_CONFIRMED;

  // 기존 손입력(🟡 잠정) 행과 차이 비교
  let manualKills = null;
  let manualDamage = null;
  if (manualRow && typeof manualRow === "object") {
    const mList = Array.isArray(manualRow.members) ? manualRow.members : [];
    const hasAnyManualNum = mList.some((m) => m && (m.kills != null || m.damage != null));
    if (hasAnyManualNum) {
      manualKills = mList.reduce((s, m) => s + (Number(m && m.kills) || 0), 0);
      manualDamage = mList.reduce((s, m) => s + (Number(m && m.damage) || 0), 0);
    }
  }

  const diffInfo = buildBotAndManualDiffNote({
    botKills: botKillsTotal,
    botDamage: botDamageTotal,
    botPointDiff,
    manualKills,
    confirmedKills: humanKillsTotal,
    manualDamage,
    confirmedDamage: humanDamageTotal,
  });

  const remark = leave ? "이탈" : (reviveOut ? "늦부활" : (manualRow && manualRow.note ? String(manualRow.note) : ""));
  const startedAtKst = Number.isFinite(startedAtMs) ? formatKstHms(startedAtMs) : "";
  const confirmedAtIso = new Date(confirmedAtMs).toISOString();

  const slotCell = (idx) => {
    const m = normalizedMembers[idx];
    return m ? [sanitizeCell(m.nick), m.kills !== null ? m.kills : "", m.damage !== null ? m.damage : ""] : ["", "", ""];
  };
  const sheetRow = [
    Number(seq) || "",
    sanitizeCell(String(teamName || "")),
    statusLabel,
    chicken ? "O" : "",
    ...slotCell(0),
    ...slotCell(1),
    ...slotCell(2),
    ...slotCell(3),
    zeroContribPenalty > 0 ? -zeroContribPenalty : 0,
    score,
    sanitizeCell(remark),
    sanitizeCell(diffInfo.combinedNote),
    startedAtKst,
    confirmedAtIso,
    sanitizeCell(String(matchId || "")),
  ];

  return {
    seq: Number(seq) || null,
    team: String(teamName || ""),
    status,
    statusLabel,
    cutoffExceeded,
    chicken,
    leave: !!leave,
    reviveOut: !!reviveOut,
    members: normalizedMembers,
    kills: humanKillsTotal,
    damage: humanDamageTotal,
    zeroContribPenalty,
    score,
    note: remark,
    botExcluded: {
      kills: botKillsTotal,
      damage: Math.round(botDamageTotal),
      pointDiff: botPointDiff,
      note: diffInfo.botNote || null,
    },
    manualDiff: diffInfo.manualDiff,
    diffNote: diffInfo.combinedNote || null,
    startedAtKst,
    confirmedAt: confirmedAtIso,
    matchId: String(matchId || ""),
    sheetRow,
  };
}

// ═══════════════ 3. 킬내기 v5 시트 파서 (GET /api/killrace/v5-sheet) ═══════════════

function parseDiffNoteCell(rawNote) {
  const s = String(rawNote || "").trim();
  if (!s) return { botExcluded: null, manualDiff: null };
  let botExcluded = null;
  const mBot = /봇\s*(\d+)킬\s*·\s*(\d+)딜\s*제외\s*→\s*-(\d+)점/.exec(s);
  if (mBot) {
    botExcluded = {
      kills: Number(mBot[1]),
      damage: Number(mBot[2]),
      pointDiff: Number(mBot[3]),
      note: mBot[0],
    };
  }
  let manualDiff = null;
  const parts = s.split("|").map((x) => x.trim()).filter(Boolean);
  const mDiffPart = parts.find((p) => p.includes("손 "));
  if (mDiffPart) manualDiff = mDiffPart;
  return { botExcluded, manualDiff };
}

function parseKstTodayHm(hhmm, nowMs) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(hhmm || "").trim());
  if (!m) return null;
  const d = new Date(nowMs + 9 * 3600e3);
  const y = d.getUTCFullYear();
  const mo = pad2(d.getUTCMonth() + 1);
  const da = pad2(d.getUTCDate());
  return Date.parse(`${y}-${mo}-${da}T${pad2(Number(m[1]))}:${pad2(Number(m[2]))}:${pad2(Number(m[3] || 0))}+09:00`);
}

function parseV5SheetRows(rows, { nowMs = Date.now(), spreadsheetId = DONGJU_SPREADSHEET_ID } = {}) {
  const grid = Array.isArray(rows) ? rows : [];
  const rowAt = (rowNumber) => (Array.isArray(grid[rowNumber - 1]) ? grid[rowNumber - 1] : []);

  // Row 2: 미등록자 빨간 줄 파싱
  const r2 = rowAt(2);
  const rawBanner = String(r2[1] || r2[0] || "").trim();
  let unregisteredMembers = [];
  const mUnreg = /등록\s*필요\s*[:：]\s*(.+)/.exec(rawBanner);
  if (mUnreg) {
    const body = mUnreg[1].trim();
    if (body && !/^없음/.test(body)) {
      unregisteredMembers = body.split(/[,·/]+/).map((x) => x.trim()).filter(Boolean);
    }
  }

  // Row 12: Event Meta
  const r12 = rowAt(V5_META_ROW);
  const eventId = r12[1] != null && String(r12[1]).trim() !== "" ? (Number.isFinite(Number(r12[1])) ? Number(r12[1]) : String(r12[1]).trim()) : null;
  const startKst = String(r12[3] || "20:00").trim();
  const endKst = String(r12[5] || "22:00").trim();
  const graceMin = Number.isFinite(Number(r12[7])) && Number(r12[7]) >= 0 ? Number(r12[7]) : V5_GRACE_MINUTES;
  const sheetUpdatedAt = String(r12[9] || "").trim() || null;

  const endMs = parseKstTodayHm(endKst, nowMs);
  const graceEndMs = endMs != null ? endMs + graceMin * 60_000 : null;
  const remainingSec = endMs != null ? Math.max(0, Math.floor((endMs - nowMs) / 1000)) : null;
  const graceRemainingSec = graceEndMs != null ? Math.max(0, Math.floor((graceEndMs - nowMs) / 1000)) : null;
  const inGrace = !!(endMs != null && nowMs >= endMs && nowMs <= graceEndMs);
  const cutoffPassed = !!(graceEndMs != null && nowMs > graceEndMs);

  // Rows 6~11: Team Cards
  const teamMap = new Map();
  const teamOrder = [];
  for (let i = 0; i < V5_MAX_TEAMS; i++) {
    const row = rowAt(V5_TEAM_START_ROW + i);
    const name = String(row[0] || "").trim();
    const captain = String(row[1] || "").trim();
    const membersStr = String(row[2] || "").trim();
    const goalNum = toFiniteNumOrNull(row[3]);
    if (!name || (!captain && !membersStr && goalNum == null)) continue;
    const palette = GMI_TEAM_PALETTE[i] || GMI_TEAM_PALETTE[0];
    const teamObj = {
      teamIndex: i + 1,
      name,
      captain: captain || null,
      members: membersStr ? membersStr.split(/[,·/]+/).map((s) => s.trim()).filter(Boolean) : [],
      goal: goalNum != null && goalNum > 0 ? goalNum : 0,
      score: 0,
      attainmentPct: 0,
      gamesPlayed: 0,
      confirmedGames: 0,
      provisionalGames: 0,
      cutoffGames: 0,
      pendingGames: 0,
      pendingLabel: null,
      rank: null,
      pace: 0,
      palette,
    };
    teamMap.set(name, teamObj);
    teamOrder.push(teamObj);
  }

  // Rows 15+: Match Ledger
  const games = [];
  const memberHistory = new Map(); // nick -> [{ team, seq, zeroContrib }]

  for (let rNum = V5_LEDGER_START_ROW; rNum <= grid.length; rNum++) {
    const r = rowAt(rNum);
    const team = String(r[1] || "").trim();
    const statusRaw = String(r[2] || "").trim();
    const seqNum = toFiniteNumOrNull(r[0]);
    const chicken = String(r[3] || "").trim().toUpperCase() === "O";
    const members = [];
    for (let s = 0; s < 4; s++) {
      const baseCol = 4 + s * 3;
      const nick = String(r[baseCol] || "").trim();
      const kills = toFiniteNumOrNull(r[baseCol + 1]);
      const damage = toFiniteNumOrNull(r[baseCol + 2]);
      if (!nick && kills == null && damage == null) continue;
      const zeroC = isZeroContrib(kills, damage);
      members.push({
        slot: s + 1,
        nick,
        kills,
        damage,
        zeroContrib: zeroC,
        personalScore: (kills != null || damage != null) ? Math.round(((kills || 0) + (damage || 0) / 100) * 100) / 100 : null,
      });
    }
    const hasNumbers = members.some((m) => m.kills != null || m.damage != null);
    const note = String(r[18] || "").trim();
    if (!team || (!hasNumbers && !statusRaw && !note)) continue;

    const status = statusCodeOfLabel(statusRaw) || (hasNumbers ? "provisional" : null);
    if (!status) continue;
    const statusLabel = status === "confirmed" ? STATUS_CONFIRMED : (status === "cutoff_exceeded" ? STATUS_CUTOFF : STATUS_PROVISIONAL);

    const sheetPenalty = toFiniteNumOrNull(r[16]);
    const sheetScore = toFiniteNumOrNull(r[17]);
    const isLeaveOrRevive = /이탈|늦부활|늦은부활/.test(note);
    const totalKills = members.reduce((acc, m) => acc + (m.kills || 0), 0);
    const totalDamage = members.reduce((acc, m) => acc + (m.damage || 0), 0);
    const zeroContribPenalty = sheetPenalty != null ? Math.abs(sheetPenalty) : 0;
    const computedScore = status === "cutoff_exceeded"
      ? 0
      : (sheetScore != null
        ? sheetScore
        : (isLeaveOrRevive
          ? LEAVE_SCORE
          : totalKills + Math.floor(totalDamage / 100 + 1e-9) + (chicken ? CHICKEN_BONUS : 0) - zeroContribPenalty));

    const { botExcluded, manualDiff } = parseDiffNoteCell(r[19]);
    const startedAtKst = String(r[20] || "").trim() || null;
    const confirmedAt = String(r[21] || "").trim() || null;
    const matchId = String(r[22] || "").trim() || null;

    if (!teamMap.has(team)) {
      const idx = teamOrder.length;
      const tNew = {
        teamIndex: idx + 1,
        name: team,
        captain: members[0] ? members[0].nick : null,
        members: members.map((m) => m.nick).filter(Boolean),
        goal: 0,
        score: 0,
        attainmentPct: 0,
        gamesPlayed: 0,
        confirmedGames: 0,
        provisionalGames: 0,
        cutoffGames: 0,
        pendingGames: 0,
        pendingLabel: null,
        rank: null,
        pace: 0,
        palette: GMI_TEAM_PALETTE[idx % GMI_TEAM_PALETTE.length],
      };
      teamMap.set(team, tNew);
      teamOrder.push(tNew);
    }

    const tObj = teamMap.get(team);
    if (status === "cutoff_exceeded") {
      tObj.cutoffGames += 1;
    } else {
      tObj.gamesPlayed += 1;
      tObj.score += computedScore;
      if (status === "confirmed") tObj.confirmedGames += 1;
      else tObj.provisionalGames += 1;
      for (const m of members) {
        if (!m.nick) continue;
        if (!memberHistory.has(m.nick)) memberHistory.set(m.nick, []);
        memberHistory.get(m.nick).push({ team, seq: seqNum || tObj.gamesPlayed, zeroContrib: m.zeroContrib });
      }
    }

    games.push({
      rowNumber: rNum,
      seq: seqNum || tObj.gamesPlayed,
      team,
      status,
      statusLabel,
      chicken,
      kills: totalKills,
      damage: Math.round(totalDamage),
      members,
      zeroContribPenalty,
      score: computedScore,
      note: note || null,
      botExcluded,
      manualDiff,
      diffNote: String(r[19] || "").trim() || null,
      startedAtKst,
      updatedAt: confirmedAt || sheetUpdatedAt,
      confirmedAt,
      matchId,
    });
  }

  // 대기 판 수(⏳ N판 대기) · 달성률 · 페이스 · 순위 (적힌 판까지만 계산!)
  const maxPlayed = teamOrder.reduce((mx, t) => Math.max(mx, t.gamesPlayed), 0);
  for (const t of teamOrder) {
    t.pendingGames = Math.max(0, maxPlayed - t.gamesPlayed);
    t.pendingLabel = t.pendingGames > 0 ? `⏳ ${t.pendingGames}판 대기` : null;
    t.attainmentPct = t.goal > 0 ? Math.round((t.score / t.goal) * 1000) / 10 : 0;
    t.pace = t.gamesPlayed > 0 ? Math.round((t.score / t.gamesPlayed) * 10) / 10 : 0;
  }

  const ranked = teamOrder.slice().sort(
    (a, b) =>
      b.attainmentPct - a.attainmentPct ||
      b.score - a.score ||
      b.gamesPlayed - a.gamesPlayed ||
      a.teamIndex - b.teamIndex
  );
  ranked.forEach((t, idx) => {
    const prev = ranked[idx - 1];
    t.rank = (prev && prev.attainmentPct === t.attainmentPct && prev.score === t.score) ? prev.rank : idx + 1;
  });

  // 🔥 최근 판 핫한 사람 (가장 최근 활성 판에서 개인점수 kills + damage/100 최고)
  const activeGames = games.filter((g) => g.status !== "cutoff_exceeded");
  let hotPlayer = null;
  if (activeGames.length) {
    const latestSeq = Math.max(...activeGames.map((g) => Number(g.seq) || 0));
    const latestGames = activeGames.filter((g) => (Number(g.seq) || 0) === latestSeq);
    for (const g of latestGames) {
      for (const m of g.members) {
        if (!m.nick || m.personalScore == null) continue;
        if (!hotPlayer || m.personalScore > hotPlayer.personalScore || (m.personalScore === hotPlayer.personalScore && (m.kills || 0) > hotPlayer.kills)) {
          hotPlayer = {
            nick: m.nick,
            team: g.team,
            seq: g.seq,
            kills: m.kills || 0,
            damage: Math.round(m.damage || 0),
            personalScore: m.personalScore,
          };
        }
      }
    }
  }

  // 💤 2판 연속 기여 0 (가장 최근 연속된 2판 이상 kills===0 && damage<100)
  const coldStreakPlayers = [];
  for (const [nick, hist] of memberHistory.entries()) {
    let streak = 0;
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].zeroContrib) streak += 1;
      else break;
    }
    if (streak >= 2) {
      coldStreakPlayers.push({
        nick,
        team: hist[hist.length - 1].team,
        consecutiveZeroGames: streak,
      });
    }
  }
  coldStreakPlayers.sort((a, b) => b.consecutiveZeroGames - a.consecutiveZeroGames || a.nick.localeCompare(b.nick));

  const latestConfirmedAt = games
    .map((g) => g.confirmedAt)
    .filter(Boolean)
    .sort()
    .pop() || null;

  return {
    ok: true,
    tab: V5_TAB_NAME,
    spreadsheetId,
    serverNow: new Date(nowMs).toISOString(),
    updatedAt: latestConfirmedAt || sheetUpdatedAt || new Date(nowMs).toISOString(),
    confirmedAt: latestConfirmedAt,
    prizePoolKrw: 0,
    rules: {
      deathPenaltyMode: "zero_contrib_only",
      tierDeathPenalty: TIER_DEATH_PENALTY,
      tierAllot: TIER_ALLOT,
      tierGoal80: TIER_GOAL_80,
      firstParticipation: { deathPenalty: -TIER_DEATH_PENALTY_NONE, allot: TIER_ALLOT_NONE, goal80: TIER_GOAL_80_NONE },
      guideLine1: V5_GUIDE_LINE_1,
      guideLine2: V5_GUIDE_LINE_2,
    },
    event: {
      id: eventId,
      startKst,
      endKst,
      graceMin,
      remainingSec,
      graceRemainingSec,
      inGrace,
      cutoffPassed,
    },
    unregisteredMembers,
    unregisteredBanner: unregisteredMembers.length ? `등록 필요: ${unregisteredMembers.join(", ")}` : null,
    teams: ranked,
    games,
    highlights: {
      hotPlayer,
      coldStreakPlayers,
    },
    palette: GMI_TEAM_PALETTE,
    yubiseo: YUBISEO_COMMENTARY_TEMPLATES,
  };
}

// ═══════════════ 4. 9회 기록 시간순 시뮬레이션/시연 데이터 (🟡 잠정 → 🟢 확정 덮어쓰기 포함) ═══════════════

function buildV5DemoRound9() {
  const baseTeams = [
    { name: "동주팀", captain: "동주", members: ["동주", "성인", "뿌뿌", "지녁"], goal: 120 },
    { name: "현태팀", captain: "현태", members: ["현태", "원섭", "제라스", "1n98"], goal: 112 },
    { name: "무리팀", captain: "무리", members: ["무리", "준형", "살구", "민이"], goal: 108 },
    { name: "현성팀", captain: "현성", members: ["현성", "성희", "카마", "우디"], goal: 110 },
  ];

  const makeGrid = ({ unreg = [], ledger = [], nowIso = "2026-12-13T11:30:00.000Z" }) => {
    const grid = buildV5SheetInitialValues({
      eventId: 10,
      eventName: "9회 약식 GmI 킬내기 (v5 시연)",
      startKst: "20:00",
      endKst: "22:00",
      graceMin: 5,
      teams: baseTeams,
      unregisteredMembers: unreg,
      updatedAtMs: Date.parse(nowIso),
      ledgerRows: Math.max(12, ledger.length + 2),
    });
    for (let i = 0; i < ledger.length; i++) {
      grid[V5_LEDGER_START_ROW - 1 + i] = ledger[i];
    }
    return parseV5SheetRows(grid, { nowMs: Date.parse(nowIso) });
  };

  // 공통 1판 행들 (🟡 잠정 손입력 → 2분 뒤 🟢 확정 봇제외 자동 덮어쓰기)
  const djGame1Manual = [
    1, "동주팀", STATUS_PROVISIONAL, "",
    "동주", 6, 720, "성인", 3, 350, "뿌뿌", 2, 260, "지녁", 1, 140,
    0, 26, "", "", "20:04:10", "", "",
  ];
  const djGame1Confirmed = [
    1, "동주팀", STATUS_CONFIRMED, "",
    "동주", 4, 510, "성인", 3, 350, "뿌뿌", 2, 260, "지녁", 1, 140,
    0, 22, "", "봇 2킬 · 210딜 제외 → -4점 | 손 12킬 → 확정 10킬 · 손 1470딜 → 확정 1260딜",
    "20:04:10", "2026-12-13T11:32:00.000Z", "demo-r9-dj-1",
  ];
  const htGame1Confirmed = [
    1, "현태팀", STATUS_CONFIRMED, "O",
    "현태", 7, 860, "원섭", 4, 480, "제라스", 2, 240, "1n98", 1, 190,
    0, 39, "", "", "20:05:00", "2026-12-13T11:34:00.000Z", "demo-r9-ht-1",
  ];
  const mrGame1Confirmed = [
    1, "무리팀", STATUS_CONFIRMED, "",
    "무리", 4, 490, "준형", 2, 230, "살구", 0, 85, "민이", 0, 60,
    -5, 8, "", "", "20:06:20", "2026-12-13T11:35:00.000Z", "demo-r9-mr-1",
  ];
  const hsGame1Confirmed = [
    1, "현성팀", STATUS_CONFIRMED, "",
    "현성", 5, 580, "성희", 1, 160, "카마", 0, 45, "우디", 0, 99,
    -3, 11, "", "", "20:07:05", "2026-12-13T11:36:00.000Z", "demo-r9-hs-1",
  ];
  const djGame2Confirmed = [
    2, "동주팀", STATUS_CONFIRMED, "O",
    "동주", 9, 1120, "성인", 5, 610, "뿌뿌", 4, 520, "지녁", 2, 310,
    0, 53, "", "봇 1킬 · 100딜 제외 → -2점", "20:36:15", "2026-12-13T12:04:00.000Z", "demo-r9-dj-2",
  ];
  const hsGame2Confirmed = [
    2, "현성팀", STATUS_CONFIRMED, "",
    "현성", 3, 390, "성희", 1, 150, "카마", 0, 70, "우디", 1, 120,
    -1, 11, "", "", "20:38:00", "2026-12-13T12:06:00.000Z", "demo-r9-hs-2",
  ];
  const djGame3Confirmed = [
    3, "동주팀", STATUS_CONFIRMED, "O",
    "동주", 11, 1340, "성인", 6, 700, "뿌뿌", 5, 620, "지녁", 3, 410,
    0, 63, "", "", "21:18:00", "2026-12-13T12:48:00.000Z", "demo-r9-dj-3",
  ];
  const htGame2Cutoff = [
    2, "현태팀", STATUS_CUTOFF, "",
    "현태", 8, 950, "원섭", 4, 420, "제라스", 2, 280, "1n98", 1, 180,
    0, 0, "큐 마감 초과", "", "22:02:10", "2026-12-13T13:03:00.000Z", "demo-r9-ht-cut",
  ];

  const frames = [
    {
      frame: 0,
      label: "시작 직후 · 미등록자 빨간 줄 경고",
      caption: "시트 맨 위 빨간 줄 '등록 필요: 우디' 자동 감지",
      yubiseoCue: null,
      data: makeGrid({ unreg: ["우디"], ledger: [], nowIso: "2026-12-13T11:05:00.000Z" }),
    },
    {
      frame: 1,
      label: "1판 손입력 🟡 잠정 (동주팀 먼저 입력 · 타팀 ⏳ 1판 대기)",
      caption: "동주팀 1판 손입력 26점(🟡 잠정) · 현태/무리/현성팀 '⏳ 1판 대기'",
      yubiseoCue: null,
      data: makeGrid({ unreg: [], ledger: [djGame1Manual], nowIso: "2026-12-13T11:30:00.000Z" }),
    },
    {
      frame: 2,
      label: "2분 뒤 봇 집계 🟢 확정 자동 덮어쓰기 (봇 2킬·210딜 제외)",
      caption: "동주팀 1판 🟡 잠정(26점) → 🟢 확정(22점) 자동 덮어쓰기 · 회색 차이 노트 · 깜빡임 트리거",
      yubiseoCue: { type: "confirmed_overwrite", text: "동주팀 1판 봇 2킬 제외로 22점 확정!" },
      data: makeGrid({ unreg: [], ledger: [djGame1Confirmed], nowIso: "2026-12-13T11:32:00.000Z" }),
    },
    {
      frame: 3,
      label: "전 팀 1판 확정 · 현태팀 치킨 역전 + 기여 0 사망 감점",
      caption: "현태팀 치킨 39점 선두 · 무리팀/현성팀 0킬 & 100딜 미만 기여 0 사망 감점 적용",
      yubiseoCue: { type: "chickenOrSurge", text: "현태팀 치킨! 방금 판 제대로 터졌네~" },
      data: makeGrid({
        unreg: [],
        ledger: [djGame1Confirmed, htGame1Confirmed, mrGame1Confirmed, hsGame1Confirmed],
        nowIso: "2026-12-13T11:36:30.000Z",
      }),
    },
    {
      frame: 4,
      label: "2판 진행 · 동주팀 역전 1위 + 🔥 핫한사람 + 💤 카마 2판 연속 기여 0",
      caption: "동주팀 2판 치킨 +53점 역전 · 현성팀 카마 2판 연속 기여 0(💤) 감지",
      yubiseoCue: { type: "overtake", text: "현태팀 잠깐 방심한 사이에 동주팀 1위 탈환~" },
      data: makeGrid({
        unreg: [],
        ledger: [djGame1Confirmed, htGame1Confirmed, mrGame1Confirmed, hsGame1Confirmed, djGame2Confirmed, hsGame2Confirmed],
        nowIso: "2026-12-13T12:06:30.000Z",
      }),
    },
    {
      frame: 5,
      label: "22:00 종료 + 5분 유예 · 동주팀 목표 100% 돌파 · 마감 초과 판 0점",
      caption: "동주팀 138/120(115%) 우승 확정 · 현태팀 22:02:10 시작 판 '시간 초과 · 0점' · 벌칙 무리팀",
      yubiseoCue: { type: "finalConfirmed", text: "최종 확정! 우승 동주팀, 벌칙 무리팀 당첨~ 수고했어!" },
      data: makeGrid({
        unreg: [],
        ledger: [djGame1Confirmed, htGame1Confirmed, mrGame1Confirmed, hsGame1Confirmed, djGame2Confirmed, hsGame2Confirmed, djGame3Confirmed, htGame2Cutoff],
        nowIso: "2026-12-13T13:03:00.000Z",
      }),
    },
  ];

  return {
    ok: true,
    demo: "round9_v5_chronological",
    totalFrames: frames.length,
    frames,
  };
}

// ═══════════════ 5. 스냅샷 정규화 & 전/후 100% 일치 검증 (4탭 시험 원복용) ═══════════════

function normalizeRangeMatrix(values, targetRows, targetCols) {
  const src = Array.isArray(values) ? values : [];
  const rows = Math.max(src.length, Number(targetRows) || 0);
  const out = [];
  for (let r = 0; r < rows; r++) {
    const srcRow = Array.isArray(src[r]) ? src[r] : [];
    const cols = Math.max(srcRow.length, Number(targetCols) || 0);
    const line = [];
    for (let c = 0; c < cols; c++) {
      const cell = srcRow[c];
      line.push(cell == null ? "" : cell);
    }
    out.push(line);
  }
  return out;
}

function trimMatrixForCompare(values) {
  const rows = (Array.isArray(values) ? values : []).map((r) => {
    const arr = (Array.isArray(r) ? r : []).map((c) => (c == null ? "" : String(c)));
    while (arr.length && arr[arr.length - 1] === "") arr.pop();
    return arr;
  });
  while (rows.length && rows[rows.length - 1].length === 0) rows.pop();
  return rows;
}

function compareSnapshots(beforeList, afterList) {
  const diffs = [];
  const len = Math.max(beforeList.length, afterList.length);
  for (let i = 0; i < len; i++) {
    const b = beforeList[i] || { range: "", values: [] };
    const a = afterList[i] || { range: b.range || "", values: [] };
    const tb = trimMatrixForCompare(b.values);
    const ta = trimMatrixForCompare(a.values);
    const maxR = Math.max(tb.length, ta.length);
    for (let r = 0; r < maxR; r++) {
      const rb = tb[r] || [];
      const ra = ta[r] || [];
      const maxC = Math.max(rb.length, ra.length);
      for (let c = 0; c < maxC; c++) {
        const vb = rb[c] ?? "";
        const va = ra[c] ?? "";
        if (vb !== va) {
          diffs.push({ range: b.range, row: r, col: c, before: vb, after: va });
          if (diffs.length >= 50) return { matched: false, diffs };
        }
      }
    }
  }
  return { matched: diffs.length === 0, diffs };
}

// ═══════════════ 6. HTTP 라우트 & 자동 기입 어댑터 팩토리 ═══════════════

function createV5SheetApi({
  sheetsSync = null,
  allowedSpreadsheetId = null,
  isAdmin = null,
  now = () => Date.now(),
  cacheTtlMs = V5_CACHE_TTL_MS,
  log = console,
} = {}) {
  const lockedSheetId = String(
    allowedSpreadsheetId || (sheetsSync && sheetsSync.spreadsheetId) || DONGJU_SPREADSHEET_ID
  ).trim();

  let v5Cache = null;
  let cacheGen = 0;
  let inFlightRead = null;
  let syncChain = Promise.resolve();

  function clearV5Cache() {
    cacheGen += 1;
    v5Cache = null;
    inFlightRead = null;
  }

  function serializeSync(fn) {
    const next = syncChain.then(fn, fn);
    syncChain = next.catch(() => {});
    return next;
  }

  function requireAdmin(req, res) {
    if (typeof isAdmin !== "function") {
      res.status(403).json({ error: { code: "forbidden" } });
      return false;
    }
    if (!isAdmin(req)) {
      res.status(401).json({ error: { code: "unauthorized" } });
      return false;
    }
    return true;
  }

  function checkTargetLock(req, res) {
    const reqId = (req.body && req.body.spreadsheetId) || (req.query && req.query.spreadsheetId) || null;
    if (reqId && String(reqId).trim() !== lockedSheetId) {
      res.status(403).json({ error: { code: "spreadsheet_id_mismatch" } });
      return false;
    }
    return true;
  }

  function ensureSheetsReady(res) {
    if (!sheetsSync || !sheetsSync.configured || typeof sheetsSync.batchGetValues !== "function") {
      res.status(503).json({ error: { code: "sheets_not_configured" } });
      return false;
    }
    return true;
  }

  // 1) 공개 실시간 읽기: GET /api/killrace/v5-sheet (15초 캐시 · in-flight 합치기 · 세대 번호로 구 스냅샷 오염 차단 · CORS 허용)
  async function getV5Sheet(req, res) {
    if (typeof res.setHeader === "function") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", `public, max-age=${Math.max(1, Math.floor(cacheTtlMs / 1000))}`);
    }
    const wantFresh = req.query && (req.query.fresh === "1" || req.query.fresh === "true")
      && typeof isAdmin === "function" && isAdmin(req);
    if (!wantFresh && v5Cache && now() - v5Cache.at < cacheTtlMs) {
      return res.json({ ...v5Cache.body, cached: true });
    }
    if (!ensureSheetsReady(res)) return;
    try {
      const startGen = cacheGen;
      if (!wantFresh && inFlightRead && inFlightRead.gen === startGen) {
        const parsed = await inFlightRead.promise;
        return res.json({ ...parsed, cached: true });
      }
      const range = sheetRange(V5_TAB_NAME, `A1:W${V5_LEDGER_START_ROW + V5_MAX_LEDGER_ROWS}`);
      const readPromise = (async () => {
        const got = await sheetsSync.batchGetValues(lockedSheetId, [range], { valueRenderOption: "FORMATTED_VALUE" });
        const vr = got && Array.isArray(got.valueRanges) ? got.valueRanges[0] : null;
        return parseV5SheetRows((vr && vr.values) || [], { nowMs: now(), spreadsheetId: lockedSheetId });
      })();
      if (!wantFresh) inFlightRead = { gen: startGen, promise: readPromise };
      let parsed;
      try {
        parsed = await readPromise;
      } finally {
        if (inFlightRead && inFlightRead.promise === readPromise) inFlightRead = null;
      }
      // 읽기 도중 쓰기(clearV5Cache)로 세대가 증가했으면 구 스냅샷을 캐시에 저장하지 않는다
      if (cacheGen === startGen) {
        v5Cache = { at: now(), body: parsed };
      }
      return res.json({ ...parsed, cached: false });
    } catch (e) {
      log.warn("[killrace-v5-sheet] read failed", String((e && e.message) || e).slice(0, 80));
      return res.status(Number(e && e.status) === 503 ? 503 : 502).json({ error: { code: "sheets_read_failed" } });
    }
  }

  // 2) 공개 9회 시간순 시연 데이터: GET /api/killrace/v5-demo-round9
  function getDemoRound9(req, res) {
    if (typeof res.setHeader === "function") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "public, max-age=60");
    }
    const demo = buildV5DemoRound9();
    const rawFrame = req.query && req.query.frame != null && String(req.query.frame).trim() !== "" ? Number(req.query.frame) : null;
    if (rawFrame !== null) {
      if (!Number.isInteger(rawFrame) || rawFrame < 0 || rawFrame >= demo.frames.length) {
        return res.status(400).json({ error: { code: "bad_frame", maxFrame: demo.frames.length - 1 } });
      }
      return res.json({
        ok: true,
        demo: demo.demo,
        totalFrames: demo.totalFrames,
        ...demo.frames[rawFrame],
      });
    }
    return res.json(demo);
  }

  // 3) PUBG API 확정 판 → 킬내기 v5 시트 자동 기입 / 덮어쓰기 (🟡 잠정 → 🟢 확정 · 직렬화 큐로 동시 호출 경합 방지)
  function syncMatchToV5Sheet(opts = {}) {
    return serializeSync(() => syncMatchToV5SheetOnce(opts));
  }

  async function syncMatchToV5SheetOnce({
    ev = null,
    cfg = null,
    teamName = "",
    seq = 1,
    matchId = "",
    startedAtMs = null,
    endedAtMs = null,
    place = 2,
    leave = false,
    reviveOut = false,
    members = [],
    unregisteredMembers = null,
    dryRun = false,
  } = {}) {
    if (!teamName) return { ok: false, reason: "missing_team_name" };
    const canWrite = !!(sheetsSync && sheetsSync.configured && typeof sheetsSync.batchGetValues === "function" && !dryRun);

    let existingRows = [];
    if (canWrite) {
      const range = sheetRange(V5_TAB_NAME, `A1:W${V5_LEDGER_START_ROW + V5_MAX_LEDGER_ROWS}`);
      const got = await sheetsSync.batchGetValues(lockedSheetId, [range], { valueRenderOption: "FORMATTED_VALUE" });
      existingRows = (got && got.valueRanges && got.valueRanges[0] && got.valueRanges[0].values) || [];
    }

    // 기존 행 매칭 우선순위: 1) 동일 matchId(W열) 2) 동일 팀+판번호(B열+A열) 3) 빈 행에 신규 추가
    let targetRowNum = null;
    let manualRow = null;
    let firstEmptyRowNum = null;
    const endRowNum = V5_LEDGER_START_ROW + V5_MAX_LEDGER_ROWS - 1;

    for (let rNum = V5_LEDGER_START_ROW; rNum <= endRowNum; rNum++) {
      const r = Array.isArray(existingRows[rNum - 1]) ? existingRows[rNum - 1] : [];
      const rSeq = toFiniteNumOrNull(r[0]);
      const rTeam = String(r[1] || "").trim();
      const rMatchId = String(r[22] || "").trim();
      const hasAnyInput = !!(rTeam || rSeq != null || String(r[2] || "").trim());

      if (!hasAnyInput && firstEmptyRowNum == null) {
        firstEmptyRowNum = rNum;
      }
      if (matchId && rMatchId && rMatchId === String(matchId)) {
        targetRowNum = rNum;
        break;
      }
      if (targetRowNum == null && rTeam === String(teamName) && rSeq === Number(seq)) {
        targetRowNum = rNum;
        const st = statusCodeOfLabel(r[2]);
        if (st === "provisional" || !rMatchId) {
          manualRow = {
            note: String(r[18] || "").trim(),
            members: [0, 1, 2, 3].map((s) => ({
              slot: s + 1,
              nick: String(r[4 + s * 3] || "").trim(),
              kills: toFiniteNumOrNull(r[5 + s * 3]),
              damage: toFiniteNumOrNull(r[6 + s * 3]),
            })),
          };
        }
      }
    }

    if (targetRowNum == null) targetRowNum = firstEmptyRowNum || V5_LEDGER_START_ROW;
    const confirmed = computeV5ConfirmedGame({
      ev,
      cfg,
      teamName,
      seq,
      matchId,
      startedAtMs,
      endedAtMs,
      place,
      leave,
      reviveOut,
      members,
      manualRow,
      confirmedAtMs: now(),
    });

    const updates = [
      {
        range: sheetRange(V5_TAB_NAME, `A${targetRowNum}:W${targetRowNum}`),
        majorDimension: "ROWS",
        values: [confirmed.sheetRow],
      },
      {
        range: sheetRange(V5_TAB_NAME, `J${V5_META_ROW}`),
        majorDimension: "ROWS",
        values: [[formatKstDateTime(now())]],
      },
    ];
    if (Array.isArray(unregisteredMembers)) {
      const cleanUnreg = unregisteredMembers.map((x) => String(x || "").trim()).filter(Boolean);
      const banner = cleanUnreg.length ? `등록 필요: ${cleanUnreg.join(", ")}` : "등록 완료 (전원 스팀닉 연동)";
      updates.push({
        range: sheetRange(V5_TAB_NAME, "B2"),
        majorDimension: "ROWS",
        values: [[sanitizeCell(banner)]],
      });
    }

    if (!canWrite) {
      return {
        ok: true,
        dryRun: true,
        overwroteManual: !!manualRow,
        targetRow: targetRowNum,
        confirmed,
        updates,
      };
    }

    await sheetsSync.batchUpdateValues(lockedSheetId, updates, { valueInputOption: "RAW" });
    clearV5Cache();
    return {
      ok: true,
      dryRun: false,
      overwroteManual: !!manualRow,
      targetRow: targetRowNum,
      confirmed,
    };
  }

  async function postSyncMatch(req, res) {
    if (!requireAdmin(req, res)) return;
    if (!checkTargetLock(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      if (!b.teamName || !Array.isArray(b.members)) {
        return res.status(400).json({ error: { code: "bad_match_payload" } });
      }
      const out = await syncMatchToV5Sheet({
        ev: b.ev || null,
        cfg: b.cfg || null,
        teamName: String(b.teamName),
        seq: Number(b.seq) || 1,
        matchId: String(b.matchId || ""),
        startedAtMs: b.startedAtMs != null ? Number(b.startedAtMs) : (b.startedAt ? Date.parse(b.startedAt) : null),
        endedAtMs: b.endedAtMs != null ? Number(b.endedAtMs) : (b.endedAt ? Date.parse(b.endedAt) : null),
        place: b.place != null ? Number(b.place) : 2,
        leave: b.leave === true,
        reviveOut: b.reviveOut === true,
        members: b.members,
        unregisteredMembers: Array.isArray(b.unregisteredMembers) ? b.unregisteredMembers : null,
        dryRun: b.dryRun === true,
      });
      return res.json(out);
    } catch (e) {
      log.warn("[killrace-v5-sheet] sync-match failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  // 4) Admin-Only: GET /api/killrace/sheets/inspect (기존 7개 탭 + 킬내기 v5 메타/수식/계산값 읽기)
  async function getInspect(req, res) {
    if (!requireAdmin(req, res)) return;
    if (!checkTargetLock(req, res)) return;
    if (!ensureSheetsReady(res)) return;
    try {
      const meta = await sheetsSync.getMetadata(lockedSheetId);
      const tabs = (Array.isArray(meta && meta.sheets) ? meta.sheets : []).map((s) => ({
        sheetId: s.properties && s.properties.sheetId,
        title: s.properties && s.properties.title,
        index: s.properties && s.properties.index,
        rowCount: s.properties && s.properties.gridProperties && s.properties.gridProperties.rowCount,
        columnCount: s.properties && s.properties.gridProperties && s.properties.gridProperties.columnCount,
      }));
      const metaOnly = req.query && (req.query.metaOnly === "1" || req.query.metaOnly === "true");
      if (metaOnly) {
        return res.json({
          ok: true,
          spreadsheetId: lockedSheetId,
          title: meta && meta.properties ? meta.properties.title : null,
          tabs,
        });
      }

      const rawWindow = req.query && req.query.range ? String(req.query.range).trim().toUpperCase() : "A1:Z120";
      if (!A1_WINDOW_RE.test(rawWindow)) {
        return res.status(400).json({ error: { code: "bad_range" } });
      }

      let ranges = [];
      if (req.query && req.query.ranges) {
        ranges = String(req.query.ranges).split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);
      } else {
        const wantTabs = req.query && req.query.tabs
          ? new Set(String(req.query.tabs).split(",").map((x) => x.trim()).filter(Boolean))
          : null;
        const picked = wantTabs ? tabs.filter((t) => wantTabs.has(t.title)) : tabs;
        ranges = picked.map((t) => sheetRange(t.title, rawWindow));
      }

      if (!ranges.length) {
        return res.json({
          ok: true,
          spreadsheetId: lockedSheetId,
          title: meta && meta.properties ? meta.properties.title : null,
          tabs,
          inspected: [],
        });
      }

      const [fRes, vRes] = await Promise.all([
        sheetsSync.batchGetValues(lockedSheetId, ranges, { valueRenderOption: "FORMULA" }),
        sheetsSync.batchGetValues(lockedSheetId, ranges, { valueRenderOption: "FORMATTED_VALUE" }),
      ]);
      const fList = (fRes && Array.isArray(fRes.valueRanges)) ? fRes.valueRanges : [];
      const vList = (vRes && Array.isArray(vRes.valueRanges)) ? vRes.valueRanges : [];
      const inspected = ranges.map((rg, i) => ({
        range: (fList[i] && fList[i].range) || rg,
        formulas: (fList[i] && fList[i].values) || [],
        values: (vList[i] && vList[i].values) || [],
      }));

      return res.json({
        ok: true,
        spreadsheetId: lockedSheetId,
        title: meta && meta.properties ? meta.properties.title : null,
        tabs,
        inspected,
      });
    } catch (e) {
      log.warn("[killrace-sheets-admin] inspect failed", String((e && e.message) || e).slice(0, 80));
      return res.status(Number(e && e.status) === 503 ? 503 : 502).json({ error: { code: "sheets_inspect_failed" } });
    }
  }

  // 5) Admin-Only: POST /api/killrace/sheets/batch-update (dryRun 지원 · 대상 시트 고정 · 변경 전 스냅샷 포함)
  async function postBatchUpdate(req, res) {
    if (!requireAdmin(req, res)) return;
    if (!checkTargetLock(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const rawUpdates = Array.isArray(b.updates) ? b.updates : (Array.isArray(b.data) ? b.data : null);
      if (!rawUpdates || !rawUpdates.length || rawUpdates.length > MAX_BATCH_UPDATES) {
        return res.status(400).json({ error: { code: "bad_updates" } });
      }
      const valueInputOption = b.valueInputOption === "USER_ENTERED" ? "USER_ENTERED" : "RAW";
      const dryRun = b.dryRun === true;
      let totalCells = 0;
      const data = [];
      for (const item of rawUpdates) {
        const rg = String((item && item.range) || "").trim();
        if (!rg || !rg.includes("!") || !Array.isArray(item.values) || !item.values.every(Array.isArray)) {
          return res.status(400).json({ error: { code: "bad_update_entry" } });
        }
        const cells = item.values.reduce((s, r) => s + r.length, 0);
        totalCells += cells;
        if (totalCells > MAX_BATCH_CELLS) {
          return res.status(400).json({ error: { code: "too_many_cells" } });
        }
        data.push({
          range: rg,
          majorDimension: "ROWS",
          values: valueInputOption === "RAW" ? sanitizeRows(item.values) : item.values,
        });
      }

      if (dryRun) {
        return res.json({
          ok: true,
          dryRun: true,
          spreadsheetId: lockedSheetId,
          valueInputOption,
          updatesCount: data.length,
          totalCells,
          ranges: data.map((d) => d.range),
          request: { valueInputOption, data },
        });
      }

      if (!ensureSheetsReady(res)) return;
      const targetRanges = data.map((d) => d.range);
      const beforeRes = await sheetsSync.batchGetValues(lockedSheetId, targetRanges, { valueRenderOption: "FORMULA" });
      const before = ((beforeRes && beforeRes.valueRanges) || []).map((vr, i) => ({
        range: (vr && vr.range) || targetRanges[i],
        values: (vr && vr.values) || [],
      }));
      const out = await sheetsSync.batchUpdateValues(lockedSheetId, data, { valueInputOption });
      clearV5Cache();
      return res.json({
        ok: true,
        dryRun: false,
        spreadsheetId: lockedSheetId,
        valueInputOption,
        updatesCount: data.length,
        totalUpdatedCells: Number(out && out.totalUpdatedCells) || 0,
        totalUpdatedRows: Number(out && out.totalUpdatedRows) || 0,
        before,
      });
    } catch (e) {
      log.warn("[killrace-sheets-admin] batch-update failed", String((e && e.message) || e).slice(0, 80));
      return res.status(Number(e && e.status) === 503 ? 503 : 502).json({ error: { code: "sheets_update_failed" } });
    }
  }

  // 6) Admin-Only: POST /api/killrace/sheets/test-4tabs (스냅샷 저장 → 가짜 입력 → 결과 계산값 읽기 → 100% 원복 + 일치 검증)
  async function runAtomicTabsTest({ tests, valueInputOption = "USER_ENTERED", dryRun = false }) {
    const allWrites = [];
    const allReads = [];
    const tabSummaries = [];
    for (const t of tests) {
      const tab = String((t && t.tab) || "").trim();
      const writes = Array.isArray(t && t.writeRanges) ? t.writeRanges : [];
      const reads = Array.isArray(t && t.readRanges) && t.readRanges.length
        ? t.readRanges.map(String)
        : writes.map((w) => String(w.range));
      if (!tab || !writes.length) {
        throw Object.assign(new Error("bad_test_entry"), { status: 400, code: "bad_test_entry" });
      }
      for (const w of writes) {
        const rg = String((w && w.range) || "").trim();
        if (!rg || !rg.includes("!") || !Array.isArray(w.values) || !w.values.every(Array.isArray)) {
          throw Object.assign(new Error("bad_write_range"), { status: 400, code: "bad_write_range" });
        }
        allWrites.push({ tab, range: rg, values: w.values });
      }
      for (const rr of reads) allReads.push({ tab, range: rr });
      tabSummaries.push({ tab, writeCount: writes.length, readCount: reads.length });
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        spreadsheetId: lockedSheetId,
        valueInputOption,
        tabs: tabSummaries,
        writeRanges: allWrites.map((w) => w.range),
        readRanges: allReads.map((r) => r.range),
      };
    }

    // 1) BEFORE 스냅샷 (FORMULA 원본 보존 + 덮어쓸 영역 크기만큼 빈셀 패딩)
    const writeRanges = allWrites.map((w) => w.range);
    const beforeGet = await sheetsSync.batchGetValues(lockedSheetId, writeRanges, { valueRenderOption: "FORMULA" });
    const beforeRanges = (beforeGet && Array.isArray(beforeGet.valueRanges)) ? beforeGet.valueRanges : [];
    const beforeSnapshot = allWrites.map((w, i) => {
      const rawVals = (beforeRanges[i] && beforeRanges[i].values) || [];
      const maxCols = Math.max(0, ...w.values.map((r) => r.length), ...rawVals.map((r) => (Array.isArray(r) ? r.length : 0)));
      return {
        range: w.range,
        values: normalizeRangeMatrix(rawVals, w.values.length, maxCols),
      };
    });

    let results = [];
    let testError = null;
    let restored = false;
    let restoreMatched = false;
    let restoreDiffs = [];

    try {
      // 2) 가짜 입력 기입
      await sheetsSync.batchUpdateValues(
        lockedSheetId,
        allWrites.map((w) => ({ range: w.range, majorDimension: "ROWS", values: w.values })),
        { valueInputOption }
      );
      // 3) 계산된 결과값 + 수식 읽기
      const readRangeList = allReads.map((r) => r.range);
      const [valGet, formGet] = await Promise.all([
        sheetsSync.batchGetValues(lockedSheetId, readRangeList, { valueRenderOption: "FORMATTED_VALUE" }),
        sheetsSync.batchGetValues(lockedSheetId, readRangeList, { valueRenderOption: "FORMULA" }),
      ]);
      const vrs = (valGet && valGet.valueRanges) || [];
      const frs = (formGet && formGet.valueRanges) || [];
      results = allReads.map((r, i) => ({
        tab: r.tab,
        range: (vrs[i] && vrs[i].range) || r.range,
        values: (vrs[i] && vrs[i].values) || [],
        formulas: (frs[i] && frs[i].values) || [],
      }));
    } catch (err) {
      testError = String((err && err.message) || err).slice(0, 120);
    } finally {
      // 4) 무조건 100% 원복 (USER_ENTERED로 수식 원본 그대로 복구)
      await sheetsSync.batchUpdateValues(
        lockedSheetId,
        beforeSnapshot.map((s) => ({ range: s.range, majorDimension: "ROWS", values: s.values })),
        { valueInputOption: "USER_ENTERED" }
      );
      restored = true;
      // 5) 원복 후 FORMULA 재조회하여 전/후 100% 일치 검증
      const afterGet = await sheetsSync.batchGetValues(lockedSheetId, writeRanges, { valueRenderOption: "FORMULA" });
      const afterRanges = (afterGet && Array.isArray(afterGet.valueRanges)) ? afterGet.valueRanges : [];
      const afterSnapshot = allWrites.map((w, i) => ({
        range: w.range,
        values: (afterRanges[i] && afterRanges[i].values) || [],
      }));
      const cmp = compareSnapshots(beforeSnapshot, afterSnapshot);
      restoreMatched = cmp.matched;
      restoreDiffs = cmp.diffs;
      clearV5Cache();
    }

    return {
      ok: !testError && restored && restoreMatched,
      dryRun: false,
      spreadsheetId: lockedSheetId,
      restored,
      restoreMatched,
      restoreDiffs,
      ...(testError ? { testError } : {}),
      tabs: tabSummaries,
      results,
    };
  }

  async function postTest4Tabs(req, res) {
    if (!requireAdmin(req, res)) return;
    if (!checkTargetLock(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const tests = Array.isArray(b.tests) ? b.tests : null;
      if (!tests || !tests.length || tests.length > MAX_TEST_TABS) {
        return res.status(400).json({ error: { code: "bad_tests" } });
      }
      const dryRun = b.dryRun === true;
      const valueInputOption = b.valueInputOption === "RAW" ? "RAW" : "USER_ENTERED";
      if (!dryRun && !ensureSheetsReady(res)) return;
      const out = await runAtomicTabsTest({ tests, valueInputOption, dryRun });
      return res.json(out);
    } catch (e) {
      if (e && e.status === 400) return res.status(400).json({ error: { code: e.code || "bad_request" } });
      log.warn("[killrace-sheets-admin] test-4tabs failed", String((e && e.message) || e).slice(0, 80));
      return res.status(502).json({ error: { code: "sheets_test_failed" } });
    }
  }

  // 7) Admin-Only: POST /api/killrace/sheets/setup-v5
  //    기존 7개 탭 100% 보존 + 맨 앞(index 0) '킬내기 v5' 생성/서식 + 선택적 레거시 7탭 패치 + 4탭 시험/원복
  async function postSetupV5(req, res) {
    if (!requireAdmin(req, res)) return;
    if (!checkTargetLock(req, res)) return;
    try {
      const b = req.body && typeof req.body === "object" ? req.body : {};
      const dryRun = b.dryRun === true;
      const ledgerRows = Math.max(10, Math.min(200, Math.floor(Number(b.ledgerRows) || V5_MAX_LEDGER_ROWS)));
      const initialValues = buildV5SheetInitialValues({
        eventId: b.eventId != null ? b.eventId : "",
        eventName: b.eventName || "GmI 킬내기 v5",
        startKst: b.startKst || "20:00",
        endKst: b.endKst || "22:00",
        graceMin: b.graceMin != null ? Number(b.graceMin) : V5_GRACE_MINUTES,
        teams: Array.isArray(b.teams) ? b.teams : [],
        unregisteredMembers: Array.isArray(b.unregisteredMembers) ? b.unregisteredMembers : [],
        updatedAtMs: now(),
        ledgerRows,
      });
      const rawLegacyPatches = Array.isArray(b.legacyPatches) ? b.legacyPatches : [];
      if (rawLegacyPatches.length > MAX_BATCH_UPDATES) {
        return res.status(400).json({ error: { code: "bad_legacy_patches" } });
      }
      const legacyPatches = [];
      let legacyCells = 0;
      for (const item of rawLegacyPatches) {
        const rg = String((item && item.range) || "").trim();
        if (!rg || !rg.includes("!") || !Array.isArray(item.values) || !item.values.every(Array.isArray)) {
          return res.status(400).json({ error: { code: "bad_legacy_patches" } });
        }
        legacyCells += item.values.reduce((s, r) => s + r.length, 0);
        if (legacyCells > MAX_BATCH_CELLS) {
          return res.status(400).json({ error: { code: "too_many_cells" } });
        }
        legacyPatches.push({ range: rg, values: item.values });
      }
      const tabTests = Array.isArray(b.tests) ? b.tests : null;

      if (dryRun) {
        return res.json({
          ok: true,
          dryRun: true,
          spreadsheetId: lockedSheetId,
          tabName: V5_TAB_NAME,
          targetIndex: 0,
          preservesExistingTabs: true,
          rowCount: initialValues.length,
          formatRequestsCount: buildV5FormatRequests(0, { ledgerRows }).length,
          legacyPatchCount: legacyPatches.length,
          testTabsCount: tabTests ? tabTests.length : 0,
        });
      }

      if (!ensureSheetsReady(res)) return;
      const meta = await sheetsSync.getMetadata(lockedSheetId);
      const existingTabs = (Array.isArray(meta && meta.sheets) ? meta.sheets : []).map((s) => s.properties || {});
      const existingV5 = existingTabs.find((s) => s.title === V5_TAB_NAME) || null;
      let v5SheetId = existingV5 ? existingV5.sheetId : null;
      let created = false;

      if (v5SheetId == null) {
        const addRes = await sheetsSync.batchUpdateSpreadsheet(lockedSheetId, [
          {
            addSheet: {
              properties: {
                title: V5_TAB_NAME,
                index: 0,
                gridProperties: {
                  rowCount: Math.max(120, V5_LEDGER_START_ROW + ledgerRows + 10),
                  columnCount: 25,
                },
              },
            },
          },
        ]);
        const addedProps = addRes && addRes.replies && addRes.replies[0] && addRes.replies[0].addSheet && addRes.replies[0].addSheet.properties;
        v5SheetId = addedProps && addedProps.sheetId != null ? addedProps.sheetId : 0;
        created = true;
      }

      // 값 + 수식 기입 (USER_ENTERED)
      await sheetsSync.batchUpdateValues(
        lockedSheetId,
        [{ range: sheetRange(V5_TAB_NAME, `A1:W${initialValues.length}`), majorDimension: "ROWS", values: initialValues }],
        { valueInputOption: "USER_ENTERED" }
      );

      // GmI HEX 서식 · 노란 입력칸 · 행고정 · 조건부서식 적용
      const fmtReqs = buildV5FormatRequests(v5SheetId, { ledgerRows });
      await sheetsSync.batchUpdateSpreadsheet(lockedSheetId, fmtReqs);

      // 선택: 기존 7개 탭 결함 패치 적용 (명시적 legacyPatches 전달 시에만)
      let legacyPatchResult = null;
      if (legacyPatches.length) {
        const patchData = legacyPatches.map((p) => ({
          range: String(p.range),
          majorDimension: "ROWS",
          values: p.values,
        }));
        const patchOut = await sheetsSync.batchUpdateValues(lockedSheetId, patchData, { valueInputOption: "USER_ENTERED" });
        legacyPatchResult = {
          applied: patchData.length,
          totalUpdatedCells: Number(patchOut && patchOut.totalUpdatedCells) || 0,
        };
      }

      // 선택: 4탭 1판 시험 + 100% 원복 동시 수행
      let testResult = null;
      if (tabTests && tabTests.length) {
        testResult = await runAtomicTabsTest({ tests: tabTests, valueInputOption: "USER_ENTERED", dryRun: false });
      }

      clearV5Cache();
      return res.json({
        ok: true,
        dryRun: false,
        spreadsheetId: lockedSheetId,
        tabName: V5_TAB_NAME,
        sheetId: v5SheetId,
        created,
        preservesExistingTabs: true,
        existingTabsCount: existingTabs.length,
        rowsInitialized: initialValues.length,
        formatRequestsApplied: fmtReqs.length,
        ...(legacyPatchResult ? { legacyPatches: legacyPatchResult } : {}),
        ...(testResult ? { test4Tabs: testResult } : {}),
      });
    } catch (e) {
      log.warn("[killrace-sheets-admin] setup-v5 failed", String((e && e.message) || e).slice(0, 80));
      return res.status(Number(e && e.status) === 503 ? 503 : 502).json({ error: { code: "sheets_setup_v5_failed" } });
    }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/v5-sheet", ...mw, getV5Sheet);
    app.get("/api/killrace/v5-demo-round9", ...mw, getDemoRound9);
    app.post("/api/killrace/v5-sheet/sync-match", ...mw, postSyncMatch);
    app.get("/api/killrace/sheets/inspect", ...mw, getInspect);
    app.post("/api/killrace/sheets/batch-update", ...mw, postBatchUpdate);
    app.post("/api/killrace/sheets/test-4tabs", ...mw, postTest4Tabs);
    app.post("/api/killrace/sheets/setup-v5", ...mw, postSetupV5);
  }

  return {
    mount,
    lockedSheetId,
    getV5Sheet,
    getDemoRound9,
    postSyncMatch,
    syncMatchToV5Sheet,
    getInspect,
    postBatchUpdate,
    postTest4Tabs,
    postSetupV5,
    clearV5Cache,
  };
}

// BLOCK 3 수정: onAfterRun 자동 v5 동기화 헬퍼 (botPending === true 이면 🟢 확정 기입 및 syncedKeys 영구 잠금 보류!)
async function syncAggregatedMatchesToV5({
  ev,
  cfg = null,
  agg = null,
  v5Sheet = null,
  tierMap = {},
  syncedKeys = null,
} = {}) {
  if (!v5Sheet || typeof v5Sheet.syncMatchToV5Sheet !== "function" || !agg || !Array.isArray(agg.teams)) {
    return { synced: 0, skippedPending: 0, skippedAlready: 0 };
  }
  const labelOf = (n) => (cfg && cfg.teamLabels && cfg.teamLabels[n]) || n;
  let synced = 0;
  let skippedPending = 0;
  let skippedAlready = 0;
  for (const t of agg.teams) {
    const teamName = labelOf(t && t.team && t.team.name);
    for (const g of Array.isArray(t && t.games) ? t.games : []) {
      if (!g || !g.matchId) continue;
      // 텔레메트리(봇 킬/딜) 미확정 판은 절대 🟢 확정으로 덮어쓰지 않고 syncedKeys에도 잠그지 않는다!
      if (g.botPending === true) {
        skippedPending += 1;
        continue;
      }
      const syncKey = `${ev && ev.id}|${teamName}|${g.matchId}`;
      if (syncedKeys && syncedKeys.has(syncKey)) {
        skippedAlready += 1;
        continue;
      }
      const deadSet = new Set(Array.isArray(g.deadSlots) ? g.deadSlots : []);
      const telPlayers = (g.telemetry && g.telemetry.players) || {};
      const members = (Array.isArray(g.members) ? g.members : []).map((m) => {
        const hit = (tierMap && tierMap[String(m.ign || "").toLowerCase()]) || null;
        const tp = telPlayers[m.accountId] || null;
        const killsVal = toFiniteNumOrNull(m.kills);
        const damageVal = toFiniteNumOrNull(m.damage);
        return {
          slot: m.slot,
          ign: m.ign,
          discordName: (hit && (hit.discordName || hit.nick)) || m.ign,
          tier: hit && hit.tier != null ? hit.tier : null,
          kills: killsVal,
          damage: damageVal,
          botKills: tp ? (toFiniteNumOrNull(tp.botKills) ?? 0) : 0,
          botDmg: tp ? (toFiniteNumOrNull(tp.botDmg) ?? 0) : 0,
          dead: deadSet.has(m.slot),
        };
      });
      const resSync = await v5Sheet.syncMatchToV5Sheet({
        ev,
        cfg,
        teamName,
        seq: g.seq,
        matchId: g.matchId,
        startedAtMs: g.createdAtMs,
        endedAtMs: g.teamEndMs || g.endMs || null,
        place: g.place,
        leave: !!g.leave,
        reviveOut: !!g.reviveOut,
        members,
      });
      if (resSync && resSync.ok && !resSync.dryRun) {
        if (syncedKeys) {
          if (syncedKeys.size > 2000) syncedKeys.clear();
          syncedKeys.add(syncKey);
        }
        synced += 1;
      }
    }
  }
  return { synced, skippedPending, skippedAlready };
}

module.exports = {
  V5_TAB_NAME,
  V5_CACHE_TTL_MS,
  V5_MAX_LEDGER_ROWS,
  V5_LEDGER_START_ROW,
  V5_TEAM_START_ROW,
  V5_MAX_TEAMS,
  V5_META_ROW,
  V5_LEDGER_HEADER_ROW,
  V5_GRACE_MINUTES,
  STATUS_PROVISIONAL,
  STATUS_CONFIRMED,
  STATUS_CUTOFF,
  V5_GUIDE_LINE_1,
  V5_GUIDE_LINE_2,
  GMI_TEAM_PALETTE,
  V5_COLORS,
  YUBISEO_COMMENTARY_TEMPLATES,
  V5_TEAM_HEADER,
  V5_LEDGER_HEADER,
  buildZeroContribPenaltyFormula,
  buildGameScoreFormula,
  buildTeamSummaryRow,
  buildV5SheetInitialValues,
  buildV5FormatRequests,
  buildBotAndManualDiffNote,
  computeV5ConfirmedGame,
  parseDiffNoteCell,
  parseV5SheetRows,
  buildV5DemoRound9,
  normalizeRangeMatrix,
  compareSnapshots,
  syncAggregatedMatchesToV5,
  createV5SheetApi,
};
