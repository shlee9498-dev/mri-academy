"use strict";
// ═══════════════ GmI 킬내기 — 구글 시트 4탭 자동 미러링 (Phase 1A 정본) ═══════════════
// 소관: GmI(카지노 트랙).
// 서버가 계산을 100% 끝낸 스냅샷을 Google Sheets API v4 spreadsheets.values.batchUpdate 로 단방향 미러링한다.
// 외부 의존성 0 (RS256 JWT 서비스 계정 인증 · google-calendar.cjs 동일 패턴).
// 환경변수 미설정 시 안전하게 no-op/dry-run 으로 동작하며, 비밀값·토큰·키 경로는 절대 출력하지 않는다.

const crypto = require("crypto");
const { assignTiers, computeOfficialTierTable, FIRST_PARTICIPATION_LABEL } = require("./killrace-tier.cjs");

const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const DEFAULT_VALUE_INPUT_OPTION = "RAW"; // 수식 자동 실행 방지 기본값
const LIVE_BOARD_MIN_ROWS = 12;           // 팀 수 감소 회차의 잔여 행 제거용 최소 고정 팀 슬롯 수
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const DONGJU_SPREADSHEET_ID = "1YZDX1TH7MjMYu0WMM3t_LpyTdzuDiJQ47I97KHmA9JE";

const TABS = Object.freeze({
  LIVE_BOARD: "LIVE_이번회차_전광판",
  MATCH_LEDGER: "회차별_매치상세원장",
  CAREER_TIERS: "커리어_티어표_자동산정",
  HALL_OF_FAME: "명예의전당_시상원장",
  GMI_TIER_TABLE: "GMI티어표",
});

const BLEND_MODE_KO = Object.freeze({
  killrace_only: "킬내기(10판+)",
  blended: "킬내기+경쟁전 보정",
  killrace_low_sample: "킬내기(<10판)",
  ranked_only: "경쟁전 기준",
  first_participation: FIRST_PARTICIPATION_LABEL,
});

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

// 5) GMI티어표 (동주 시트 v4.2 · 정본 개인점수 1~9T + <10판 경쟁전 보정 + 첫참가)
function buildGmiTierTableRows(players, { updatedAt } = {}) {
  const header = [
    "순위", "티어", "티어명", "인게임닉", "디코닉", "판수", "판당킬", "판당딜",
    "개인점수", "경쟁전티어", "경쟁전평딜", "경쟁전점수", "최종점수", "백분위(%)",
    "산정구분", "갱신시각(KST)",
  ];
  const rawList = Array.isArray(players) ? players : [];
  const alreadyComputed = rawList.length > 0 && rawList.every(
    (p) => p && typeof p === "object" && typeof p.blendMode === "string" && "isFirstParticipation" in p && "finalScore" in p
  );
  const table = alreadyComputed ? rawList : computeOfficialTierTable(rawList);
  const stamp = formatKstIso(updatedAt || Date.now());

  const rows = table.map((p) => {
    const isFirst = !!(p.isFirstParticipation || p.tier == null);
    const rk = p.rankedStats && typeof p.rankedStats === "object" ? p.rankedStats : null;
    return [
      !isFirst && p.rank != null ? Number(p.rank) : "",
      isFirst ? FIRST_PARTICIPATION_LABEL : `${Number(p.tier)}T`,
      String(p.tierLabel || FIRST_PARTICIPATION_LABEL),
      String(p.ign || ""),
      String(p.discordName || p.nick || ""),
      Number(p.games) || 0,
      p.killsPerGame != null ? Number(p.killsPerGame) : 0,
      p.avgDmg != null ? Number(p.avgDmg) : 0,
      p.personalScore != null ? Number(p.personalScore) : "",
      rk && rk.tierLabel ? String(rk.tierLabel) : "",
      rk && rk.avgDamage != null ? Number(rk.avgDamage) : "",
      p.rankedScore != null ? Number(p.rankedScore) : "",
      p.finalScore != null ? Number(p.finalScore) : "",
      !isFirst && p.percentile != null ? Number(p.percentile) : "",
      BLEND_MODE_KO[p.blendMode] || (isFirst ? FIRST_PARTICIPATION_LABEL : "킬내기"),
      stamp,
    ];
  });
  return sanitizeRows([header, ...rows]);
}

// 스냅샷 → Google Sheets API v4 spreadsheets.values.batchUpdate 요청 객체 생성
function buildBatchUpdateRequest({
  spreadsheetId = "",
  liveBoard = null,
  matchLedger = null,
  careerTiers = null,
  hallOfFame = null,
  gmiTierTable = null,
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
    data.push({
      range: sheetRange(TABS.GMI_TIER_TABLE),
      majorDimension: "ROWS",
      values: buildGmiTierTableRows(gmiTierTable, { updatedAt }),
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

  async function sync(snapshot = {}, opts = {}) {
    const targetSheetId = String(opts.spreadsheetId || spreadsheetId || "").trim();
    const req = buildBatchUpdateRequest({
      spreadsheetId: targetSheetId,
      liveBoard: snapshot.liveBoard,
      matchLedger: snapshot.matchLedger,
      careerTiers: snapshot.careerTiers,
      hallOfFame: snapshot.hallOfFame,
      gmiTierTable: snapshot.gmiTierTable,
      valueInputOption: opts.valueInputOption || DEFAULT_VALUE_INPUT_OPTION,
      liveBoardMinRows: opts.liveBoardMinRows != null ? opts.liveBoardMinRows : LIVE_BOARD_MIN_ROWS,
      updatedAt: opts.updatedAt || now(),
    });
    const tabs = req.body.data.map((d) => d.range);
    const canSend = !!(targetSheetId && sa && !dryRun && opts.dryRun !== true);
    if (!req.body.data.length) {
      return { ok: true, dryRun: !canSend, skipped: true, reason: "empty_snapshot", tabs: [], request: req };
    }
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

    const tok = await accessToken();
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
    return {
      ok: true,
      dryRun: false,
      tabs,
      tabCount: tabs.length,
      totalUpdatedCells: Number(json && json.totalUpdatedCells) || 0,
      totalUpdatedRows: Number(json && json.totalUpdatedRows) || 0,
      response: json,
    };
  }

  return {
    enabled,
    configured,
    sync,
    syncAll: sync,
    buildBatchUpdateRequest: (snap, opts) => buildBatchUpdateRequest({ spreadsheetId, ...snap, ...opts }),
  };
}

module.exports = {
  SCOPE,
  SHEETS_API_BASE,
  DEFAULT_VALUE_INPUT_OPTION,
  LIVE_BOARD_MIN_ROWS,
  DONGJU_SPREADSHEET_ID,
  TABS,
  BLEND_MODE_KO,
  sanitizeCell,
  sanitizeRows,
  sheetRange,
  signedAssertion,
  readSa,
  buildLiveBoardRows,
  buildMatchLedgerRows,
  buildCareerTierRows,
  buildHallOfFameRows,
  buildGmiTierTableRows,
  buildBatchUpdateRequest,
  createSheetsSync,
  _test: { formatKstIso, FORMULA_PREFIX_RE },
};
