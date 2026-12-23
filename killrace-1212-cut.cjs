"use strict";
// ═══════════════ GmI 12/12 깐부전 — 92점 컷 시각 특정 & 비파괴 「제외」 처리 (q_1797132 §1) ═══════════════
// 소관: GmI(카지노 트랙) · 외부 의존성 0.
// 원칙:
//   1. DB 행(event_matches · event_match_players)을 절대 삭제하지 않는다.
//   2. A 깐부(현태팀 + 동주팀) 누적 점수가 목표 92점을 최초 초과(>= 92)한 판의 종료 시각(endedAt)을 컷 시각(cutAt)으로 특정하고,
//      4팀 전체에서 startedAt > cutAt 인 판을 비파괴로 excluded: true (excludeReason: 'post_92pt_cut', cutAt) 마킹한다.
//   3. 12/12 깐부전 승패 결과(A 깐부 승 · 벌칙 민이 · 카마)는 절대 변경하지 않는다.
//   4. 공개 응답(GET /api/killrace/events/1212-cut)에는 PII(discord_id · 실명 · account_id)를 싣지 않는다.

const CUT_STATE_KEY = "killrace:1212_cut";
const EXCLUDED_MATCHES_KEY = "killrace:excluded_matches";
const CUT_CACHE_TTL_MS = 10 * 60_000;
const KST_OFFSET_MS = 9 * 3600_000;
const DEFAULT_TARGET_SCORE_A = 92;
const DEFAULT_TARGET_SCORE_B = 84;
const DEFAULT_CHICKEN_BONUS = 8;
const DEFAULT_DEATH_PENALTY = -2;
const EVENT_1212_VIRTUAL_ID = 11; // event_defs.id=10 이 9회 약식 · 12/12 깐부전은 미등록 시 가상 ID 11로 병합

const KKANBU_1212_OUTCOME = Object.freeze({
  winnerAlliance: "A 깐부",
  winnerTeams: Object.freeze(["현태팀", "동주팀"]),
  loserAlliance: "B 깐부",
  loserTeams: Object.freeze(["무리팀", "현성팀"]),
  penaltyPlayers: Object.freeze(["민이", "카마"]),
  preserved: true,
  summary: "A 깐부 승 · 벌칙 민이 · 카마",
});

const KKANBU_1212_WINDOW = Object.freeze({
  dateKst: "2026-12-12",
  scheduledStartKst: "2026-12-12T20:35:00+09:00",
  queueCutKst: "2026-12-12T21:15:00+09:00",
  scheduledEndKst: "2026-12-12T21:35:00+09:00",
  // PUBG API 조회 탐색 창 (20:25 ~ 22:15 KST = 11:25 ~ 13:15 UTC) — 종료 직후 끝난 판까지 포착
  searchFromUtc: "2026-12-12T11:25:00.000Z",
  searchToUtc: "2026-12-12T13:15:00.000Z",
  targetScoreA: DEFAULT_TARGET_SCORE_A,
  targetScoreB: DEFAULT_TARGET_SCORE_B,
});

// 12/12 깐부전 4팀 정본 로스터 (동주 시트 '깐부전 (4:4 / 4:4)' + census1207 확정 매핑)
const KKANBU_1212_TEAMS = Object.freeze([
  Object.freeze({
    teamIndex: 1,
    teamName: "현태팀",
    alliance: "A",
    allianceName: "A 깐부",
    goal: 44,
    captainIgns: Object.freeze(["GmI_HYE0N"]),
    members: Object.freeze([
      Object.freeze({ slot: 1, discordName: "현태", ign: "GmI_HYE0N", aliases: Object.freeze(["GmI_HYE0N"]) }),
      Object.freeze({ slot: 2, discordName: "원섭", ign: "goqhejsrk", aliases: Object.freeze(["goqhejsrk"]) }),
      Object.freeze({ slot: 3, discordName: "제라스", ign: "GmI_Xerath", aliases: Object.freeze(["GmI_Xerath"]) }),
      Object.freeze({ slot: 4, discordName: "1n98", ign: "1n98", aliases: Object.freeze(["1n98"]) }),
    ]),
  }),
  Object.freeze({
    teamIndex: 2,
    teamName: "동주팀",
    alliance: "A",
    allianceName: "A 깐부",
    goal: 48,
    captainIgns: Object.freeze(["Munmakgunslinger", "wuslrhdwb"]),
    members: Object.freeze([
      Object.freeze({ slot: 1, discordName: "동주", ign: "wuslrhdwb", aliases: Object.freeze(["wuslrhdwb", "Munmakgunslinger"]) }),
      Object.freeze({ slot: 2, discordName: "성인", ign: "GmI_SIN", aliases: Object.freeze(["GmI_SIN"]) }),
      Object.freeze({ slot: 3, discordName: "뿌뿌", ign: "GmI_bbubbu", aliases: Object.freeze(["GmI_bbubbu", "bbubbu1993"]) }),
      Object.freeze({ slot: 4, discordName: "지녁", ign: "10040825", aliases: Object.freeze(["10040825"]) }),
    ]),
  }),
  Object.freeze({
    teamIndex: 3,
    teamName: "무리팀",
    alliance: "B",
    allianceName: "B 깐부",
    goal: 39,
    captainIgns: Object.freeze(["GmI_mriacademy", "GmI_mri"]),
    members: Object.freeze([
      Object.freeze({ slot: 1, discordName: "무리", ign: "GmI_mri", aliases: Object.freeze(["GmI_mri", "GmI_mriacademy"]) }),
      Object.freeze({ slot: 2, discordName: "준형", ign: "zizonJunhyung", aliases: Object.freeze(["zizonJunhyung"]) }),
      Object.freeze({ slot: 3, discordName: "살구", ign: "GmI_salgu22", aliases: Object.freeze(["GmI_salgu22"]) }),
      Object.freeze({ slot: 4, discordName: "민이", ign: "GmI_MINE", aliases: Object.freeze(["GmI_MINE"]) }),
    ]),
  }),
  Object.freeze({
    teamIndex: 4,
    teamName: "현성팀",
    alliance: "B",
    allianceName: "B 깐부",
    goal: 45,
    captainIgns: Object.freeze(["GmI_Hyun"]),
    members: Object.freeze([
      Object.freeze({ slot: 1, discordName: "현성", ign: "GmI_Hyun", aliases: Object.freeze(["GmI_Hyun"]) }),
      Object.freeze({ slot: 2, discordName: "성희", ign: "GmI_hee2e18", aliases: Object.freeze(["GmI_hee2e18", "hee2e18"]) }),
      Object.freeze({ slot: 3, discordName: "카마", ign: "Gmi_brw", aliases: Object.freeze(["Gmi_brw"]) }),
      Object.freeze({ slot: 4, discordName: "우디", ign: "GmI_W00DY", aliases: Object.freeze(["GmI_W00DY"]) }),
    ]),
  }),
]);

// 동주 시트 '깐부전 (4:4 / 4:4)' 실측 원장 (PUBG API 미연결·로컬 시뮬레이션 폴백용 정본 스냅샷)
// 현태팀 5판=35점, 동주팀 3판=72점 (A 깐부 합 107 / 목표 92), 무리팀 3판=-10점, 현성팀 6판=26점 (B 깐부 합 16 / 목표 84)
const DONGJU_SHEET_1212_MATCHES = Object.freeze([
  // 현태팀 (5판, 합계 35)
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현태팀", alliance: "A", seq: 1, matchId: "sheet-1212-ht-1",
    score: 1, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_HYE0N", discordName: "현태", kills: 0, damage: 86, dead: true }),
      Object.freeze({ ign: "goqhejsrk", discordName: "원섭", kills: 4, damage: 396, dead: true }),
      Object.freeze({ ign: "GmI_Xerath", discordName: "제라스", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "1n98", discordName: "1n98", kills: 0, damage: 79, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현태팀", alliance: "A", seq: 2, matchId: "sheet-1212-ht-2",
    score: -5, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_HYE0N", discordName: "현태", kills: 0, damage: 12, dead: true }),
      Object.freeze({ ign: "goqhejsrk", discordName: "원섭", kills: 1, damage: 100, dead: true }),
      Object.freeze({ ign: "GmI_Xerath", discordName: "제라스", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "1n98", discordName: "1n98", kills: 0, damage: 100, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현태팀", alliance: "A", seq: 3, matchId: "sheet-1212-ht-3",
    score: -3, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_HYE0N", discordName: "현태", kills: 0, damage: 202, dead: true }),
      Object.freeze({ ign: "goqhejsrk", discordName: "원섭", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_Xerath", discordName: "제라스", kills: 1, damage: 75, dead: true }),
      Object.freeze({ ign: "1n98", discordName: "1n98", kills: 0, damage: 201, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현태팀", alliance: "A", seq: 4, matchId: "sheet-1212-ht-4",
    score: 39, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_HYE0N", discordName: "현태", kills: 12, damage: 1675, dead: true }),
      Object.freeze({ ign: "goqhejsrk", discordName: "원섭", kills: 6, damage: 702, dead: true }),
      Object.freeze({ ign: "GmI_Xerath", discordName: "제라스", kills: 2, damage: 129, dead: true }),
      Object.freeze({ ign: "1n98", discordName: "1n98", kills: 0, damage: 211, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현태팀", alliance: "A", seq: 5, matchId: "sheet-1212-ht-5",
    score: 3, chicken: false, startedAt: null, endedAt: null, sheetPostCutHint: true,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Xerath", discordName: "제라스", kills: 1, damage: 213, dead: true }),
      Object.freeze({ ign: "1n98", discordName: "1n98", kills: 3, damage: 162, dead: true }),
    ]),
  }),
  // 동주팀 (3판, 합계 72)
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "동주팀", alliance: "A", seq: 1, matchId: "sheet-1212-dj-1",
    score: 33, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "wuslrhdwb", discordName: "동주", kills: 7, damage: 578, dead: true }),
      Object.freeze({ ign: "GmI_SIN", discordName: "성인", kills: 4, damage: 384, dead: true }),
      Object.freeze({ ign: "GmI_bbubbu", discordName: "뿌뿌", kills: 4, damage: 571, dead: true }),
      Object.freeze({ ign: "10040825", discordName: "지녁", kills: 4, damage: 733, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "동주팀", alliance: "A", seq: 2, matchId: "sheet-1212-dj-2",
    score: 19, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "wuslrhdwb", discordName: "동주", kills: 5, damage: 271, dead: true }),
      Object.freeze({ ign: "GmI_SIN", discordName: "성인", kills: 5, damage: 264, dead: true }),
      Object.freeze({ ign: "GmI_bbubbu", discordName: "뿌뿌", kills: 3, damage: 509, dead: true }),
      Object.freeze({ ign: "10040825", discordName: "지녁", kills: 1, damage: 275, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "동주팀", alliance: "A", seq: 3, matchId: "sheet-1212-dj-3",
    score: 20, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "wuslrhdwb", discordName: "동주", kills: 5, damage: 366, dead: true }),
      Object.freeze({ ign: "GmI_SIN", discordName: "성인", kills: 3, damage: 474, dead: true }),
      Object.freeze({ ign: "GmI_bbubbu", discordName: "뿌뿌", kills: 1, damage: 240, dead: true }),
      Object.freeze({ ign: "10040825", discordName: "지녁", kills: 3, damage: 523, dead: true }),
    ]),
  }),
  // 무리팀 (3판, 합계 -10)
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "무리팀", alliance: "B", seq: 1, matchId: "sheet-1212-mr-1",
    score: -6, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_mri", discordName: "무리", kills: 1, damage: 100, dead: true }),
      Object.freeze({ ign: "zizonJunhyung", discordName: "준형", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_salgu22", discordName: "살구", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_MINE", discordName: "민이", kills: 0, damage: 0, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "무리팀", alliance: "B", seq: 2, matchId: "sheet-1212-mr-2",
    score: -8, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_mri", discordName: "무리", kills: 0, damage: 66, dead: true }),
      Object.freeze({ ign: "zizonJunhyung", discordName: "준형", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_salgu22", discordName: "살구", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_MINE", discordName: "민이", kills: 0, damage: 0, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "무리팀", alliance: "B", seq: 3, matchId: "sheet-1212-mr-3",
    score: 4, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_mri", discordName: "무리", kills: 2, damage: 206, dead: true }),
      Object.freeze({ ign: "zizonJunhyung", discordName: "준형", kills: 2, damage: 289, dead: true }),
      Object.freeze({ ign: "GmI_salgu22", discordName: "살구", kills: 0, damage: 200, dead: true }),
      Object.freeze({ ign: "GmI_MINE", discordName: "민이", kills: 0, damage: 182, dead: true }),
    ]),
  }),
  // 현성팀 (6판, 합계 26 — 6판은 실측 recent-match 기준 2026-12-12T12:42:47Z = 21:42:47 KST 시작 확인)
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 1, matchId: "sheet-1212-hs-1",
    score: 4, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 6, damage: 620, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 0, damage: 78, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 0, damage: 0, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 2, matchId: "sheet-1212-hs-2",
    score: 9, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 2, damage: 108, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 4, damage: 585, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 1, damage: 23, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 2, damage: 159, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 3, matchId: "sheet-1212-hs-3",
    score: -4, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 0, damage: 107, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 0, damage: 122, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 1, damage: 100, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 0, damage: 0, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 4, matchId: "sheet-1212-hs-4",
    score: -2, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 0, damage: 53, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 0, damage: 56, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 3, damage: 247, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 5, matchId: "sheet-1212-hs-5",
    score: 16, chicken: false, startedAt: null, endedAt: null,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 7, damage: 1046, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 3, damage: 383, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 0, damage: 0, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 0, damage: 0, dead: true }),
    ]),
  }),
  Object.freeze({
    eventId: EVENT_1212_VIRTUAL_ID, teamName: "현성팀", alliance: "B", seq: 6, matchId: "sheet-1212-hs-6",
    score: 3, chicken: false, startedAt: "2026-12-12T12:42:47.000Z", endedAt: null, sheetPostCutHint: true,
    members: Object.freeze([
      Object.freeze({ ign: "GmI_Hyun", discordName: "현성", kills: 1, damage: 348, dead: true }),
      Object.freeze({ ign: "GmI_hee2e18", discordName: "성희", kills: 2, damage: 58, dead: true }),
      Object.freeze({ ign: "Gmi_brw", discordName: "카마", kills: 0, damage: 122, dead: true }),
      Object.freeze({ ign: "GmI_W00DY", discordName: "우디", kills: 1, damage: 179, dead: true }),
    ]),
  }),
]);

const pad2 = (n) => String(n).padStart(2, "0");

function formatKstIso(msOrIso) {
  if (msOrIso == null) return null;
  const ms = typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + KST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}+09:00`;
}

function formatUtcIso(msOrIso) {
  if (msOrIso == null) return null;
  const ms = typeof msOrIso === "number" ? msOrIso : Date.parse(msOrIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

// 깐부전 판 점수 공식 (1킬 1점 · 팀 합산 딜 100당 1점 버림 · 치킨 +8 · 사망 1번당 -2)
function computeKkanbuMatchScore(match) {
  if (match && Number.isFinite(Number(match.score)) && match.score !== null && match.score !== "") {
    return Number(match.score);
  }
  const members = Array.isArray(match && match.members) ? match.members : [];
  const totalKills = members.reduce((s, m) => s + Math.max(0, Number(m && m.kills) || 0), 0);
  const totalDmg = members.reduce((s, m) => s + Math.max(0, Number(m && m.damage) || 0), 0);
  const deaths = members.reduce((s, m) => s + (m && m.dead ? 1 : 0), 0);
  const chicken = (match && (match.chicken === true || Number(match.place) === 1)) ? DEFAULT_CHICKEN_BONUS : 0;
  return totalKills + Math.floor(totalDmg / 100) + chicken + deaths * DEFAULT_DEATH_PENALTY;
}

function resolveEndedAtMs(m) {
  const explicit = m && m.endedAt != null ? Date.parse(m.endedAt) : NaN;
  if (Number.isFinite(explicit)) return explicit;
  const start = m && m.startedAt != null ? Date.parse(m.startedAt) : NaN;
  if (!Number.isFinite(start)) return NaN;
  const members = Array.isArray(m && m.members) ? m.members : [];
  const maxSurv = members.reduce((mx, p) => Math.max(mx, Number(p && (p.timeSurvivedSec ?? p.timeSurvived)) || 0), 0);
  if (maxSurv > 0) return start + Math.round(maxSurv * 1000);
  const dur = Number(m && (m.durationSec ?? m.duration)) || 0;
  if (dur > 0) return start + Math.round(dur * 1000);
  return NaN;
}

// 12/12 깐부전 92점 컷 시각 특정 & 4팀 비파괴 「제외」 마킹 (순수 함수)
// - A 깐부(현태팀 + 동주팀) 판을 종료시각(endedAt) 오름차순으로 누적 합산 → 최초 >= targetScore(92) 달성 판 특정
// - cutAt = 해당 판의 endedAt
// - 4팀 전체에서 startedAt > cutAt 인 모든 판에 excluded: true, excludeReason: 'post_92pt_cut', cutAt 부여 (행 삭제 0)
function compute92PtCut(matches, {
  eventId = null,
  targetScore = DEFAULT_TARGET_SCORE_A,
  source = "live",
  hadError = false,
  complete = null,
  missingTeams = null,
  nowMs = Date.now(),
} = {}) {
  const firstEv = Array.isArray(matches) && matches.length && matches[0] && matches[0].eventId != null
    ? Number(matches[0].eventId)
    : null;
  const resolvedEventId = eventId != null && Number.isFinite(Number(eventId))
    ? Number(eventId)
    : (Number.isFinite(firstEv) ? firstEv : EVENT_1212_VIRTUAL_ID);

  const list = Array.isArray(matches) ? matches.map((m, idx) => {
    const startMs = m && m.startedAt != null ? Date.parse(m.startedAt) : NaN;
    const endMs = resolveEndedAtMs(m);
    const score = computeKkanbuMatchScore(m);
    const members = Array.isArray(m && m.members) ? m.members : [];
    const totalKills = members.reduce((s, p) => s + Math.max(0, Number(p && p.kills) || 0), 0);
    const totalDamage = Math.round(members.reduce((s, p) => s + Math.max(0, Number(p && p.damage) || 0), 0));
    const alliance = m && m.alliance
      ? String(m.alliance).toUpperCase()
      : (m && (m.teamName === "현태팀" || m.teamName === "동주팀") ? "A" : "B");
    return {
      ...m,
      _idx: idx,
      eventId: m && m.eventId != null ? Number(m.eventId) : resolvedEventId,
      alliance,
      score,
      kills: m && m.kills != null ? Number(m.kills) : totalKills,
      damage: m && m.damage != null ? Math.round(Number(m.damage)) : totalDamage,
      startedAtMs: Number.isFinite(startMs) ? startMs : null,
      endedAtMs: Number.isFinite(endMs) ? endMs : null,
      startedAtUtc: Number.isFinite(startMs) ? formatUtcIso(startMs) : null,
      startedAtKst: Number.isFinite(startMs) ? formatKstIso(startMs) : null,
      endedAtUtc: Number.isFinite(endMs) ? formatUtcIso(endMs) : null,
      endedAtKst: Number.isFinite(endMs) ? formatKstIso(endMs) : null,
    };
  }) : [];

  const aMatches = list.filter((m) => m.alliance === "A");
  const allAHaveEnd = aMatches.length > 0 && aMatches.every((m) => Number.isFinite(m.endedAtMs));

  const orderedA = aMatches.slice().sort((a, b) => {
    if (allAHaveEnd) {
      return a.endedAtMs - b.endedAtMs
        || (a.startedAtMs ?? Infinity) - (b.startedAtMs ?? Infinity)
        || (Number(a.seq) || 0) - (Number(b.seq) || 0)
        || a._idx - b._idx;
    }
    // 타임스탬프 미확보(동주 시트 폴백) 시: 현태팀 1~4R + 동주팀 1~3R 먼저, 현태팀 5R(post-cut 확정) 맨 뒤
    const aHint = a.sheetPostCutHint ? 1 : 0;
    const bHint = b.sheetPostCutHint ? 1 : 0;
    if (aHint !== bHint) return aHint - bHint;
    return (Number(a.seq) || 0) - (Number(b.seq) || 0) || String(a.teamName).localeCompare(String(b.teamName)) || a._idx - b._idx;
  });

  let cumA = 0;
  let cutMatch = null;
  const scoreProgression = [];
  for (let i = 0; i < orderedA.length; i++) {
    const m = orderedA[i];
    const prevCum = cumA;
    cumA += m.score;
    const crossedNow = !cutMatch && cumA >= targetScore;
    if (crossedNow) cutMatch = m;
    scoreProgression.push({
      step: i + 1,
      teamName: m.teamName,
      seq: m.seq != null ? Number(m.seq) : null,
      matchId: m.matchId || null,
      map: m.map || null,
      startedAtUtc: m.startedAtUtc,
      startedAtKst: m.startedAtKst,
      endedAtUtc: m.endedAtUtc,
      endedAtKst: m.endedAtKst,
      gameScore: m.score,
      prevCumScoreA: prevCum,
      cumScoreA: cumA,
      crossedTarget: crossedNow,
    });
  }

  const cutAtMs = cutMatch && Number.isFinite(cutMatch.endedAtMs) ? cutMatch.endedAtMs : null;
  const cutAtUtc = cutAtMs != null ? formatUtcIso(cutAtMs) : null;
  const cutAtKst = cutAtMs != null ? formatKstIso(cutAtMs) : null;
  const timestampsResolved = allAHaveEnd && cutAtMs != null;

  const annotated = list.map((m) => {
    let excluded = false;
    let excludeReason = null;
    if (timestampsResolved && m.startedAtMs != null && m.startedAtMs > cutAtMs) {
      excluded = true;
      excludeReason = "post_92pt_cut";
    } else if (!timestampsResolved && m.sheetPostCutHint === true) {
      excluded = true;
      excludeReason = "post_92pt_cut";
    }
    const clean = { ...m };
    delete clean._idx;
    return {
      ...clean,
      excluded,
      excludeReason,
      cutAt: excluded ? (cutAtUtc || KKANBU_1212_WINDOW.scheduledEndKst) : null,
    };
  });

  const excludedMatches = annotated.filter((m) => m.excluded);
  const includedMatches = annotated.filter((m) => !m.excluded);
  const excludedByTeam = {};
  const totalByTeam = {};
  for (const t of KKANBU_1212_TEAMS) {
    excludedByTeam[t.teamName] = 0;
    totalByTeam[t.teamName] = 0;
  }
  for (const m of annotated) {
    totalByTeam[m.teamName] = (totalByTeam[m.teamName] || 0) + 1;
    if (m.excluded) excludedByTeam[m.teamName] = (excludedByTeam[m.teamName] || 0) + 1;
  }

  const computedMissing = Array.isArray(missingTeams)
    ? missingTeams
    : KKANBU_1212_TEAMS.map((t) => t.teamName).filter((name) => !(totalByTeam[name] > 0));
  const isComplete = typeof complete === "boolean" ? complete : (!hadError && computedMissing.length === 0);

  return {
    ok: true,
    eventName: "12/12 깐부 킬내기",
    eventDateKst: KKANBU_1212_WINDOW.dateKst,
    eventId: resolvedEventId,
    source,
    timestampsResolved,
    complete: isComplete,
    hadError: !!hadError,
    missingTeams: computedMissing,
    targetScore,
    cutAtUtc,
    cutAtKst,
    cutMatch: cutMatch ? {
      teamName: cutMatch.teamName,
      seq: cutMatch.seq != null ? Number(cutMatch.seq) : null,
      matchId: cutMatch.matchId || null,
      map: cutMatch.map || null,
      gameScore: cutMatch.score,
      startedAtUtc: cutMatch.startedAtUtc,
      startedAtKst: cutMatch.startedAtKst,
      endedAtUtc: cutMatch.endedAtUtc,
      endedAtKst: cutMatch.endedAtKst,
      cumScoreA: scoreProgression.find((s) => s.crossedTarget)?.cumScoreA ?? null,
    } : null,
    scoreProgression,
    totalMatches: annotated.length,
    includedCount: includedMatches.length,
    excludedCount: excludedMatches.length,
    totalByTeam,
    excludedByTeam,
    excludedMatches: excludedMatches.map((m) => ({
      eventId: m.eventId,
      teamName: m.teamName,
      alliance: m.alliance,
      seq: m.seq,
      matchId: m.matchId,
      map: m.map || null,
      score: m.score,
      startedAtUtc: m.startedAtUtc,
      startedAtKst: m.startedAtKst,
      endedAtUtc: m.endedAtUtc,
      endedAtKst: m.endedAtKst,
      excluded: true,
      excludeReason: m.excludeReason,
      cutAt: m.cutAt,
    })),
    matches: annotated,
    outcome: KKANBU_1212_OUTCOME,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

// 12/12 깐부전(제외 판 반영 후) 인정 판 → killrace-career.cjs buildCareer 입력 포맷(rows, matches)으로 변환
function toCareerInputsFrom1212(cutResult) {
  const res = cutResult && Array.isArray(cutResult.matches)
    ? cutResult
    : compute92PtCut(DONGJU_SHEET_1212_MATCHES, { source: "dongju_sheet_fallback" });

  const playerRows = [];
  const matchRows = [];
  const aliasToCanonical = new Map();
  for (const t of KKANBU_1212_TEAMS) {
    for (const m of t.members) {
      for (const al of m.aliases) {
        aliasToCanonical.set(al.toLowerCase(), { ign: m.ign, discordName: m.discordName });
      }
      aliasToCanonical.set(m.ign.toLowerCase(), { ign: m.ign, discordName: m.discordName });
    }
  }

  for (const m of res.matches) {
    const evId = Number(m.eventId) || EVENT_1212_VIRTUAL_ID;
    const members = Array.isArray(m.members) ? m.members : [];
    const teamDamage = members.reduce((s, p) => s + Math.max(0, Number(p.damage) || 0), 0);
    matchRows.push({
      event_id: evId,
      team_name: m.teamName,
      match_id: m.matchId,
      seq: m.seq,
      leave_flag: false,
      revive: null,
      excluded: !!m.excluded,
      exclude_reason: m.excludeReason || null,
      damage_sum: Math.round(teamDamage),
      win_place: m.chicken === true || Number(m.place) === 1 ? 1 : (Number(m.place) || 10),
      created_at: m.startedAtUtc || `${KKANBU_1212_WINDOW.dateKst}T11:35:00.000Z`,
    });
    for (const p of members) {
      const rawIgn = String(p.ign || "").trim();
      const canon = aliasToCanonical.get(rawIgn.toLowerCase()) || { ign: rawIgn, discordName: p.discordName || null };
      // 이미 인간 스탯으로 차감된 경우(humanAdjusted: true) 이중 차감 방지
      const alreadyAdjusted = p.humanAdjusted === true;
      const humanKills = alreadyAdjusted
        ? Math.max(0, Number(p.kills) || 0)
        : Math.max(0, (Number(p.kills) || 0) - (Number(p.botKills) || 0));
      const humanDmg = alreadyAdjusted
        ? Math.max(0, Number(p.damage) || 0)
        : Math.max(0, (Number(p.damage) || 0) - (Number(p.botDmg) || 0));
      playerRows.push({
        event_id: evId,
        team_name: m.teamName,
        match_id: m.matchId,
        account_id: `ign:${canon.ign.toLowerCase()}`,
        ign: canon.ign,
        discordName: canon.discordName,
        kills: humanKills,
        damage: Math.round(humanDmg),
        bot_kills: Number(p.rawBotKills ?? p.botKills) || 0,
        bot_dmg: Number(p.rawBotDmg ?? p.botDmg) || 0,
        dead: p.dead === true,
        started_at: m.startedAtUtc || `${KKANBU_1212_WINDOW.dateKst}T11:35:00.000Z`,
      });
    }
  }
  return {
    rows: playerRows,
    matches: matchRows,
    excludedMatchKeys: new Set(
      res.excludedMatches.map((m) => `${Number(m.eventId) || EVENT_1212_VIRTUAL_ID}|${m.teamName}|${m.matchId}`)
    ),
  };
}

// PUBG 매치 JSON:API 응답에서 특정 팀 로스터 추출 (봇 계정은 ai.* 로 엄격 제외)
function extractTeamMatchFromPubg(matchJson, teamDef) {
  if (!matchJson || !matchJson.data || !Array.isArray(matchJson.included)) return null;
  const attr = matchJson.data.attributes || {};
  const createdAt = attr.createdAt || null;
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return null;
  const fromMs = Date.parse(KKANBU_1212_WINDOW.searchFromUtc);
  const toMs = Date.parse(KKANBU_1212_WINDOW.searchToUtc);
  if (createdMs < fromMs || createdMs > toMs) return null;

  const gameMode = String(attr.gameMode || "").toLowerCase();
  if (!gameMode.startsWith("squad")) return null;

  const aliasMap = new Map();
  for (const m of teamDef.members) {
    for (const al of m.aliases) aliasMap.set(al.toLowerCase(), m);
    aliasMap.set(m.ign.toLowerCase(), m);
  }

  const partsById = new Map();
  for (const inc of matchJson.included) {
    if (inc && inc.type === "participant" && inc.attributes && inc.attributes.stats) {
      partsById.set(inc.id, inc.attributes.stats);
    }
  }

  let bestRoster = null;
  let bestHits = 0;
  for (const inc of matchJson.included) {
    if (!inc || inc.type !== "roster") continue;
    const refs = (inc.relationships && inc.relationships.participants && inc.relationships.participants.data) || [];
    const statsList = refs.map((r) => partsById.get(r.id)).filter(Boolean);
    const hits = statsList.filter((s) => s.name && aliasMap.has(String(s.name).toLowerCase())).length;
    if (hits >= 2 && hits > bestHits) {
      bestHits = hits;
      bestRoster = { roster: inc, statsList };
    }
  }
  if (!bestRoster) return null;

  const place = Number(bestRoster.roster.attributes && bestRoster.roster.attributes.stats && bestRoster.roster.attributes.stats.rank) || null;
  const maxSurvivedSec = bestRoster.statsList.reduce((mx, s) => Math.max(mx, Number(s.timeSurvived) || 0), 0);
  const durationSec = maxSurvivedSec > 0 ? Math.round(maxSurvivedSec) : (Number(attr.duration) || 0);
  const endedAt = new Date(createdMs + durationSec * 1000).toISOString();

  const members = bestRoster.statsList
    .filter((s) => !String(s.playerId || "").startsWith("ai."))
    .map((s) => {
      const def = aliasMap.get(String(s.name || "").toLowerCase()) || null;
      return {
        ign: def ? def.ign : String(s.name || ""),
        rawIgn: String(s.name || ""),
        discordName: def ? def.discordName : null,
        kills: Math.max(0, Number(s.kills) || 0),
        damage: Math.round(Math.max(0, Number(s.damageDealt) || 0)),
        botKills: 0,
        botDmg: 0,
        dead: s.deathType !== "alive",
        deathType: s.deathType || null,
        timeSurvivedSec: Math.round(Number(s.timeSurvived) || 0),
      };
    });

  return {
    eventId: EVENT_1212_VIRTUAL_ID,
    teamName: teamDef.teamName,
    alliance: teamDef.alliance,
    matchId: String(matchJson.data.id || ""),
    map: attr.mapName || null,
    gameMode: attr.gameMode || null,
    place,
    chicken: place === 1,
    startedAt: new Date(createdMs).toISOString(),
    endedAt,
    durationSec,
    members,
  };
}

// 공개 응답 정제 (PII 0: accountId/discordId/실명 절대 미포함)
function sanitizePublicCutResponse(cut) {
  if (!cut || typeof cut !== "object") return null;
  return {
    ok: true,
    eventName: cut.eventName || "12/12 깐부 킬내기",
    eventDateKst: cut.eventDateKst || KKANBU_1212_WINDOW.dateKst,
    eventId: cut.eventId != null ? Number(cut.eventId) : EVENT_1212_VIRTUAL_ID,
    source: cut.source || "unknown",
    timestampsResolved: !!cut.timestampsResolved,
    targetScore: Number(cut.targetScore) || DEFAULT_TARGET_SCORE_A,
    cutAtUtc: cut.cutAtUtc || null,
    cutAtKst: cut.cutAtKst || null,
    cutMatch: cut.cutMatch || null,
    scoreProgression: Array.isArray(cut.scoreProgression) ? cut.scoreProgression : [],
    totalMatches: Number(cut.totalMatches) || 0,
    includedCount: Number(cut.includedCount) || 0,
    excludedCount: Number(cut.excludedCount) || 0,
    totalByTeam: cut.totalByTeam || {},
    excludedByTeam: cut.excludedByTeam || {},
    excludedMatches: Array.isArray(cut.excludedMatches) ? cut.excludedMatches : [],
    matches: (Array.isArray(cut.matches) ? cut.matches : []).map((m) => ({
      eventId: m.eventId,
      teamName: m.teamName,
      alliance: m.alliance,
      seq: m.seq != null ? Number(m.seq) : null,
      matchId: m.matchId || null,
      map: m.map || null,
      place: m.place != null ? Number(m.place) : null,
      chicken: !!m.chicken,
      score: Number(m.score) || 0,
      kills: Number(m.kills) || 0,
      damage: Math.round(Number(m.damage) || 0),
      startedAtUtc: m.startedAtUtc || null,
      startedAtKst: m.startedAtKst || null,
      endedAtUtc: m.endedAtUtc || null,
      endedAtKst: m.endedAtKst || null,
      excluded: !!m.excluded,
      excludeReason: m.excludeReason || null,
      cutAt: m.cutAt || null,
      members: (Array.isArray(m.members) ? m.members : []).map((p) => ({
        ign: String(p.ign || ""),
        discordName: p.discordName ? String(p.discordName) : null,
        kills: Number(p.kills) || 0,
        damage: Math.round(Number(p.damage) || 0),
        dead: !!p.dead,
      })),
    })),
    outcome: cut.outcome || KKANBU_1212_OUTCOME,
    updatedAt: cut.updatedAt || null,
  };
}

// ═══════════════ 서버 측 12/12 깐부전 92점 컷 리졸버 + 라우트 ═══════════════
function create1212CutResolver({
  sbSelect = null,
  sbUpsert = null,
  findPlayer = null,
  pubgMatch = null,
  isAdmin = null,
  now = () => Date.now(),
  log = console,
} = {}) {
  let memCache = null;

  async function safeSelect(table, query) {
    if (typeof sbSelect !== "function") return [];
    try {
      const r = await sbSelect(table, query);
      return Array.isArray(r) ? r : [];
    } catch (_) {
      return [];
    }
  }

  async function loadPersisted() {
    const rows = await safeSelect("ops_state", `select=value,updated_at&key=eq.${encodeURIComponent(CUT_STATE_KEY)}&limit=1`);
    return rows.length && rows[0].value ? rows[0].value : null;
  }

  async function persistCut(cut) {
    if (typeof sbUpsert !== "function" || !cut) return false;
    const stamp = new Date(now()).toISOString();
    try {
      await sbUpsert("ops_state", { key: CUT_STATE_KEY, value: cut, updated_at: stamp }, "key");
      // 비파괴 제외 매치 목록(killrace:excluded_matches)도 함께 동기화 (기존 다른 회차 제외 항목 보존)
      const prevExRows = await safeSelect("ops_state", `select=value&key=eq.${encodeURIComponent(EXCLUDED_MATCHES_KEY)}&limit=1`);
      const prevList = prevExRows.length && prevExRows[0].value && Array.isArray(prevExRows[0].value.matches)
        ? prevExRows[0].value.matches.filter((x) => x && Number(x.eventId) !== Number(cut.eventId))
        : [];
      const merged = [
        ...prevList,
        ...(cut.excludedMatches || []).map((m) => ({
          eventId: m.eventId,
          teamName: m.teamName,
          matchId: m.matchId,
          startedAt: m.startedAtUtc,
          endedAt: m.endedAtUtc,
          excluded: true,
          excludeReason: m.excludeReason || "post_92pt_cut",
          cutAt: m.cutAt || cut.cutAtUtc,
        })),
      ];
      await sbUpsert(
        "ops_state",
        { key: EXCLUDED_MATCHES_KEY, value: { v: 1, updatedAt: stamp, matches: merged }, updated_at: stamp },
        "key"
      );
      return true;
    } catch (e) {
      log.warn("[killrace-1212-cut] persist failed", String((e && e.message) || e).slice(0, 80));
      return false;
    }
  }

  // 1순위: Supabase event_defs / event_matches / event_match_players 에서 12/12 이벤트 조회
  async function tryResolveFromSupabase() {
    if (typeof sbSelect !== "function") return null;
    const evs = await safeSelect("event_defs", "select=id,name,window_start,window_end&order=id.desc&limit=20");
    const targetEv = evs.find((e) => {
      const name = String(e && e.name || "");
      const start = String(e && e.window_start || "");
      return name.includes("깐부") || name.includes("12/12") || start.startsWith("2026-12-12");
    });
    if (!targetEv) return null;

    const [mRows, pRows, dRows] = await Promise.all([
      safeSelect("event_matches", `select=event_id,team_name,match_id,seq,map,created_at,damage_sum,kills,win_place,score,leave_flag&event_id=eq.${Number(targetEv.id)}&order=created_at.asc`),
      safeSelect("event_match_players", `select=event_id,team_name,match_id,ign,kills,damage,bot_kills,bot_dmg,dead,started_at&event_id=eq.${Number(targetEv.id)}`),
      safeSelect("event_match_player_detail", `select=team_name,match_id,time_survived_s&event_id=eq.${Number(targetEv.id)}`),
    ]);
    if (!mRows.length) return null;

    const playersByMatch = new Map();
    for (const p of pRows) {
      const k = `${p.team_name}|${p.match_id}`;
      if (!playersByMatch.has(k)) playersByMatch.set(k, []);
      playersByMatch.get(k).push({
        ign: p.ign,
        kills: Math.max(0, (Number(p.kills) || 0) - (Number(p.bot_kills) || 0)),
        damage: Math.max(0, (Number(p.damage) || 0) - (Number(p.bot_dmg) || 0)),
        humanAdjusted: true,
        rawBotKills: Number(p.bot_kills) || 0,
        rawBotDmg: Number(p.bot_dmg) || 0,
        botKills: 0,
        botDmg: 0,
        dead: !!p.dead,
      });
    }
    const maxSurvByMatch = new Map();
    for (const d of dRows) {
      const k = `${d.team_name}|${d.match_id}`;
      maxSurvByMatch.set(k, Math.max(maxSurvByMatch.get(k) || 0, Number(d.time_survived_s) || 0));
    }

    // 무효 판(seq == null) 및 이탈 판(leave_flag) 엄격 제외
    const assembled = mRows.filter((m) => m && m.seq != null && !m.leave_flag).map((m) => {
      const k = `${m.team_name}|${m.match_id}`;
      const startMs = Date.parse(m.created_at);
      const surv = maxSurvByMatch.get(k) || 0;
      const endedAt = Number.isFinite(startMs) && surv > 0 ? new Date(startMs + surv * 1000).toISOString() : null;
      return {
        eventId: Number(targetEv.id),
        teamName: m.team_name,
        alliance: (m.team_name === "현태팀" || m.team_name === "동주팀") ? "A" : "B",
        seq: Number(m.seq),
        matchId: m.match_id,
        map: m.map || null,
        place: m.win_place != null ? Number(m.win_place) : null,
        chicken: Number(m.win_place) === 1,
        score: m.score != null ? Number(m.score) : null,
        startedAt: m.created_at || null,
        endedAt,
        durationSec: surv || null,
        members: playersByMatch.get(k) || [],
      };
    });
    if (!assembled.length) return null;
    return compute92PtCut(assembled, { eventId: Number(targetEv.id), source: "supabase", nowMs: now() });
  }

  // 2순위: PUBG API 로 4팀 전체 로스터(팀장 별칭 전부 + 비팀장 팀원 포함, 예: 현태팀 5R 제라스/1n98) 최근 매치 조회
  //        → 2026-12-12 저녁 창 매치 타임스탬프 정확 특정 · 에러/팀 누락 시 complete:false 로 표시해 영구 캐시 오염 차단
  async function tryResolveFromPubgApi() {
    if (typeof findPlayer !== "function" || typeof pubgMatch !== "function") return null;
    const allMatches = [];
    const seenTeamMatch = new Set();
    const matchJsonCache = new Map();
    const teamsWithMatches = new Set();
    let hadError = false;

    for (const teamDef of KKANBU_1212_TEAMS) {
      const candidateIgns = [...new Set([
        ...(Array.isArray(teamDef.captainIgns) ? teamDef.captainIgns : []),
        ...(Array.isArray(teamDef.members) ? teamDef.members.flatMap((m) => [m.ign, ...(Array.isArray(m.aliases) ? m.aliases : [])]) : []),
      ].filter(Boolean).map(String))];

      const matchIds = new Set();
      for (const ign of candidateIgns) {
        try {
          const player = await findPlayer("steam", ign, 600_000);
          const rel = player && player.relationships && player.relationships.matches && player.relationships.matches.data;
          if (Array.isArray(rel)) {
            for (const item of rel.slice(0, 25)) {
              if (item && item.id) matchIds.add(String(item.id));
            }
          }
        } catch (e) {
          if (!e || Number(e.status) !== 404) hadError = true;
        }
      }

      const teamFound = [];
      for (const mid of matchIds) {
        const dedupKey = `${teamDef.teamName}|${mid}`;
        if (seenTeamMatch.has(dedupKey)) continue;
        try {
          let mJson;
          if (matchJsonCache.has(mid)) {
            mJson = matchJsonCache.get(mid);
          } else {
            mJson = await pubgMatch("steam", mid, 3600_000);
            matchJsonCache.set(mid, mJson);
          }
          const parsed = extractTeamMatchFromPubg(mJson, teamDef);
          if (parsed) {
            seenTeamMatch.add(dedupKey);
            teamFound.push(parsed);
          }
        } catch (e) {
          if (!e || Number(e.status) !== 404) hadError = true;
        }
      }
      if (teamFound.length > 0) teamsWithMatches.add(teamDef.teamName);
      teamFound.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
      teamFound.forEach((m, i) => { m.seq = i + 1; });
      allMatches.push(...teamFound);
    }

    if (!allMatches.length) return null;
    const missingTeams = KKANBU_1212_TEAMS.map((t) => t.teamName).filter((name) => !teamsWithMatches.has(name));
    const complete = !hadError && missingTeams.length === 0;
    return compute92PtCut(allMatches, {
      eventId: EVENT_1212_VIRTUAL_ID,
      source: "pubg_api",
      hadError,
      complete,
      missingTeams,
      nowMs: now(),
    });
  }

  async function resolve({ forceRefresh = false } = {}) {
    const t = now();
    if (!forceRefresh && memCache && t - memCache.at < CUT_CACHE_TTL_MS) {
      return memCache.cut;
    }

    if (!forceRefresh) {
      const stored = await loadPersisted();
      if (stored && stored.timestampsResolved === true && stored.cutAtUtc && stored.complete !== false && !stored.hadError) {
        memCache = { at: t, cut: stored };
        return stored;
      }
    }

    let cut = await tryResolveFromSupabase();
    if (!cut || !cut.timestampsResolved || cut.complete === false) {
      const apiCut = await tryResolveFromPubgApi();
      if (apiCut && apiCut.totalMatches > 0) cut = apiCut;
    }
    if (!cut) {
      cut = compute92PtCut(DONGJU_SHEET_1212_MATCHES, { source: "dongju_sheet_fallback", nowMs: t });
    }

    const canPersistAndCache = !!(cut.timestampsResolved && cut.complete !== false && !cut.hadError);
    if (canPersistAndCache) {
      await persistCut(cut);
      memCache = { at: t, cut };
    } else if (cut.source === "dongju_sheet_fallback" && !cut.hadError) {
      // 로컬/PUBG 미설정 폴백은 정상적으로 짧은 캐시
      memCache = { at: t, cut };
    }
    return cut;
  }

  async function getCutRoute(req, res) {
    try {
      const wantRefresh = req.query && (req.query.refresh === "1" || req.query.refresh === "true");
      const forceRefresh = wantRefresh && typeof isAdmin === "function" && isAdmin(req);
      const cut = await resolve({ forceRefresh });
      return res.json(sanitizePublicCutResponse(cut));
    } catch (e) {
      log.warn("[killrace-1212-cut] route failed", String((e && e.message) || e).slice(0, 80));
      return res.status(500).json({ error: { code: "error" } });
    }
  }

  function mount(app) {
    app.get("/api/killrace/events/1212-cut", getCutRoute);
  }

  return {
    resolve,
    mount,
    getCutRoute,
    clearCache: () => { memCache = null; },
  };
}

module.exports = {
  CUT_STATE_KEY,
  EXCLUDED_MATCHES_KEY,
  CUT_CACHE_TTL_MS,
  EVENT_1212_VIRTUAL_ID,
  DEFAULT_TARGET_SCORE_A,
  DEFAULT_TARGET_SCORE_B,
  KKANBU_1212_OUTCOME,
  KKANBU_1212_WINDOW,
  KKANBU_1212_TEAMS,
  DONGJU_SHEET_1212_MATCHES,
  formatKstIso,
  formatUtcIso,
  computeKkanbuMatchScore,
  compute92PtCut,
  toCareerInputsFrom1212,
  extractTeamMatchFromPubg,
  sanitizePublicCutResponse,
  create1212CutResolver,
};
