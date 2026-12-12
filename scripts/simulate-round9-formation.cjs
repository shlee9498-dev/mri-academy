"use strict";
// 9회차 실인원(event=10 · 9회 약식 GmI 킬내기 20명) 자동 편성 시연 스크립트
// ① 스팀 회차 자동 편성 (20명 대형전 5팀)
// ② 카카오(카배) 회차 자동 편성 (14명: 4:4:4 3팀 + 대기 식스맨 2명 · 카배 공식 기록 보유자 분리 + 무리 GmI_academyMRI 스팀 티어 임시배치 + 양쪽 미기록 배치전(임시 7T))
// ③ 인원 컷(7명 보류 · 10명 4:4+식스맨2) 검증 요약
// 산출물:
//   C:\Users\User\Desktop\자비스\MRI검수실\q_1797163_unmanned_killrace\round9_formation_simulation.md
//   C:\Users\User\Desktop\자비스\MRI검수실\q_1797163_unmanned_killrace\round9_formation_simulation.html

const fs = require("node:fs");
const path = require("node:path");
const {
  formTeamsForSession,
  selectFormationFormat,
  buildObsRacePayload,
  buildV5SheetSetupPayload,
  DISCORD_CHANNELS,
  UI_BUTTONS,
} = require("../lib/killrace-unmanned.js");

const OUT_DIR = "C:\\Users\\User\\Desktop\\자비스\\MRI검수실\\q_1797163_unmanned_killrace";

// 2026-12-13 공개 읽기 API (/api/killrace/board?event=10 + /api/killrace/tiers) 실측 9회 약식 GmI 킬내기 실인원 20명 정본
const ROUND9_STEAM_ROSTER = [
  { discordId: "r9_01", discordName: "현성", steamNick: "GmI_Hyun", steamTier: 2, personalScore: 6.75, origTeam: "현성팀", registeredAt: 1001 },
  { discordId: "r9_02", discordName: "ㅋㅋ", steamNick: "GmI_Lara", steamTier: 5, personalScore: 3.99, origTeam: "현성팀", registeredAt: 1002 },
  { discordId: "r9_03", discordName: "살구", steamNick: "GmI_salgu22", steamTier: 6, personalScore: 2.15, origTeam: "현성팀", registeredAt: 1003 },
  { discordId: "r9_04", discordName: "민이", steamNick: "GmI_MINE", steamTier: 6, personalScore: 2.18, origTeam: "현성팀", registeredAt: 1004 },
  { discordId: "r9_05", discordName: "파인애플", steamNick: "PineapplePxssy", steamTier: 4, personalScore: 5.67, origTeam: "민준팀", registeredAt: 1005 },
  { discordId: "r9_06", discordName: "성희", steamNick: "GmI_hee2e18", steamTier: 5, personalScore: 4.13, origTeam: "민준팀", registeredAt: 1006 },
  { discordId: "r9_07", discordName: "포리", steamNick: "GmI_Cipher", steamTier: 6, personalScore: 2.17, origTeam: "민준팀", registeredAt: 1007 },
  { discordId: "r9_08", discordName: "우즈그", steamNick: "GmI_Uzzg", steamTier: 7, personalScore: 2.09, origTeam: "민준팀", registeredAt: 1008 },
  { discordId: "r9_09", discordName: "새벽", steamNick: "Gmi_sb7", steamTier: 3, personalScore: 7.00, origTeam: "정민팀", registeredAt: 1009 },
  { discordId: "r9_10", discordName: "장", steamNick: "GMI_JanG", steamTier: 4, personalScore: 6.14, origTeam: "정민팀", registeredAt: 1010 },
  { discordId: "r9_11", discordName: "카마", steamNick: "Gmi_brw", steamTier: 9, personalScore: 1.21, origTeam: "정민팀", registeredAt: 1011 },
  { discordId: "r9_12", discordName: "반이", steamNick: "GmI_Ban2", steamTier: 9, personalScore: 0.91, origTeam: "정민팀", registeredAt: 1012 },
  { discordId: "r9_13", discordName: "피브이티", steamNick: "GmI_PvtPHJ", steamTier: 3, personalScore: 6.44, origTeam: "동주팀", registeredAt: 1013 },
  { discordId: "r9_14", discordName: "씬", steamNick: "GmI_Sshin_-", steamTier: 5, personalScore: 5.29, origTeam: "동주팀", registeredAt: 1014 },
  { discordId: "r9_15", discordName: "하루", steamNick: "GmI_Haru", steamTier: 6, personalScore: 2.92, origTeam: "동주팀", registeredAt: 1015 },
  { discordId: "r9_16", discordName: "심나랭", steamNick: "GmI_crab", steamTier: 5, personalScore: 3.73, origTeam: "동주팀", registeredAt: 1016 },
  { discordId: "r9_17", discordName: "무리", steamNick: "GmI_mri", kakaoNick: "GmI_academyMRI", steamTier: 2, personalScore: 6.44, origTeam: "무리팀", registeredAt: 1017 },
  { discordId: "r9_18", discordName: "선우", steamNick: "GmI_seonw00", steamTier: 4, personalScore: 5.44, origTeam: "무리팀", registeredAt: 1018 },
  { discordId: "r9_19", discordName: "홍쓰", steamNick: "GmI_Hongz", steamTier: 7, personalScore: 1.76, origTeam: "무리팀", registeredAt: 1019 },
  { discordId: "r9_20", discordName: "우디", steamNick: "GmI_W00DY", steamTier: 7, personalScore: 1.41, origTeam: "무리팀", registeredAt: 1020 },
];

// 시나리오 ② 카배 회차 실전 시연 명단 (14명 = 4:4:4 3팀 12명 + 대기 식스맨 2명)
// - Case 1 (카배 공식 기록 1회+): 현성(카배 2T), 새벽(카배 3T), 성희(카배 4T), 심나랭(카배 5T), 살구(카배 6T) — 스팀 티어와 독립
// - Case 2 (카배 0회 + 스팀 티어 보유 → 임시·스팀): 무리(GmI_academyMRI · 2T*), 장(4T*), 선우(4T*), ㅋㅋ(5T*), 민이(6T*), 포리(6T*), 홍쓰(7T*), 카마(9T*)
// - Case 3 (양쪽 0회 → 배치전(임시 7T)): 신입클랜원(할당 17 / 목표 14 · 감점 -2)
const ROUND9_KAKAO_ROSTER = [
  { discordId: "r9_17", discordName: "무리", steamNick: "GmI_mri", kakaoNick: "GmI_academyMRI", steamTier: 2, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 6.44, priorDaySignup: true, registeredAt: 2001 },
  { discordId: "r9_01", discordName: "현성", steamNick: "GmI_Hyun", kakaoNick: "GmI_Hyun_KK", steamTier: 2, kakaoTier: 2, kakaoCompletedRounds: 3, kakaoScore: 6.85, priorDaySignup: true, registeredAt: 2002 },
  { discordId: "r9_09", discordName: "새벽", steamNick: "Gmi_sb7", kakaoNick: "Gmi_sb7_KK", steamTier: 3, kakaoTier: 3, kakaoCompletedRounds: 2, kakaoScore: 6.40, registeredAt: 2003 },
  { discordId: "r9_06", discordName: "성희", steamNick: "GmI_hee2e18", kakaoNick: "GmI_hee2e18_KK", steamTier: 5, kakaoTier: 4, kakaoCompletedRounds: 2, kakaoScore: 4.80, registeredAt: 2004 },
  { discordId: "r9_10", discordName: "장", steamNick: "GMI_JanG", kakaoNick: "GMI_JanG_KK", steamTier: 4, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 6.14, registeredAt: 2005 },
  { discordId: "r9_18", discordName: "선우", steamNick: "GmI_seonw00", kakaoNick: "GmI_seonw00_KK", steamTier: 4, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 5.44, registeredAt: 2006 },
  { discordId: "r9_16", discordName: "심나랭", steamNick: "GmI_crab", kakaoNick: "GmI_crab_KK", steamTier: 5, kakaoTier: 5, kakaoCompletedRounds: 1, kakaoScore: 3.95, registeredAt: 2007 },
  { discordId: "r9_02", discordName: "ㅋㅋ", steamNick: "GmI_Lara", kakaoNick: "GmI_Lara_KK", steamTier: 5, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 3.99, registeredAt: 2008 },
  { discordId: "r9_03", discordName: "살구", steamNick: "GmI_salgu22", kakaoNick: "GmI_salgu22_KK", steamTier: 6, kakaoTier: 6, kakaoCompletedRounds: 2, kakaoScore: 2.55, registeredAt: 2009 },
  { discordId: "r9_04", discordName: "민이", steamNick: "GmI_MINE", kakaoNick: "GmI_MINE_KK", steamTier: 6, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 2.18, registeredAt: 2010 },
  { discordId: "r9_19", discordName: "홍쓰", steamNick: "GmI_Hongz", kakaoNick: "GmI_Hongz_KK", steamTier: 7, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 1.76, registeredAt: 2011 },
  { discordId: "r9_new", discordName: "45기신입", steamNick: null, kakaoNick: "GmI_Rookie45", steamTier: null, kakaoTier: null, kakaoCompletedRounds: 0, registeredAt: 2012 },
  // 후순위 신청자 2명 → 대기 식스맨 1·2번
  { discordId: "r9_07", discordName: "포리", steamNick: "GmI_Cipher", kakaoNick: "GmI_Cipher_KK", steamTier: 6, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 2.17, registeredAt: 2050 },
  { discordId: "r9_11", discordName: "카마", steamNick: "Gmi_brw", kakaoNick: "Gmi_brw_KK", steamTier: 9, kakaoTier: null, kakaoCompletedRounds: 0, steamScore: 1.21, registeredAt: 2060 },
];

function runSimulation() {
  const steamRes = formTeamsForSession(ROUND9_STEAM_ROSTER, { platform: "steam", seed: 1 });
  const kakaoRes = formTeamsForSession(ROUND9_KAKAO_ROSTER, { platform: "kakao", seed: 1 });
  const cut7 = selectFormationFormat(7);
  const cut10 = formTeamsForSession(ROUND9_STEAM_ROSTER.slice(0, 10), { platform: "steam", seed: 1 });

  const steamSession = {
    sessionKey: "2026-12-13:steam",
    slot: "today",
    kstDate: "2026-12-13",
    platform: "steam",
    startAt: Date.parse("2026-12-13T20:30:00+09:00"),
    queueCutoffAt: Date.parse("2026-12-13T22:15:00+09:00"),
    endAt: Date.parse("2026-12-13T22:30:00+09:00"),
    format: steamRes.format,
    teams: steamRes.teams,
    waitlist: steamRes.waitlist,
    finalized: false,
  };
  const kakaoSession = {
    sessionKey: "2026-12-13:kakao",
    slot: "tomorrow",
    kstDate: "2026-12-14",
    platform: "kakao",
    startAt: Date.parse("2026-12-14T20:30:00+09:00"),
    queueCutoffAt: Date.parse("2026-12-14T22:15:00+09:00"),
    endAt: Date.parse("2026-12-14T22:30:00+09:00"),
    format: kakaoRes.format,
    teams: kakaoRes.teams,
    waitlist: kakaoRes.waitlist,
    finalized: false,
  };

  const steamObs = buildObsRacePayload(steamSession);
  const kakaoObs = buildObsRacePayload(kakaoSession);
  const kakaoV5 = buildV5SheetSetupPayload(kakaoSession, { dryRun: true });

  return { steamRes, kakaoRes, cut7, cut10, steamObs, kakaoObs, kakaoV5 };
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildMarkdown(sim) {
  const { steamRes, kakaoRes, cut7, cut10 } = sim;
  const lines = [];
  lines.push("# 9회차 실인원 무인 킬내기 자동 편성 시연 결과표");
  lines.push("");
  lines.push("- **실데이터 기준**: 9회 약식 GmI 킬내기 실인원 20명 + 공식 티어표 정본 (2026-12-13 확인)");
  lines.push("- **적용 정본**: 인원 컷(0~7명 보류 / 8~11명 4:4 / 12~15명 4:4:4 / 16명+ 대형전 최대 6팀) · 팀장=최고티어 · 팀명=`{팀장 디코닉}팀` · 팀 목표=4명 할당 합 · 점수·벌칙만 진행");
  lines.push(`- **채널 규율(2채널 한정)**: ${DISCORD_CHANNELS.NOTICE_CHANNEL_NAME} · ${DISCORD_CHANNELS.RECRUIT_CHANNEL_NAME}`);
  lines.push(`- **통일 버튼 3종**: \`[${UI_BUTTONS.JOIN_TODAY}]\` \`[${UI_BUTTONS.JOIN_TOMORROW}]\` \`[${UI_BUTTONS.CANCEL}]\``);
  lines.push("");

  lines.push("## 1. [스팀] 회차 자동 편성 시연 — 9회 실인원 20명 (대형전 5팀)");
  lines.push("");
  lines.push(`- **편성 방식**: ${steamRes.formatLabel} · 확정 ${steamRes.activeCount}명 · 대기 식스맨 ${steamRes.waitlistCount}명`);
  lines.push(`- **밸런스 지표**: 팀 티어합 범위 **${steamRes.balanceMetrics.minTierSum} ~ ${steamRes.balanceMetrics.maxTierSum}** (편차 **${steamRes.balanceMetrics.tierSpread}**) · 팀 목표점수 범위 **${steamRes.balanceMetrics.minGoalScore} ~ ${steamRes.balanceMetrics.maxGoalScore}점** (편차 **${steamRes.balanceMetrics.goalSpread}점**)`);
  lines.push("");
  lines.push("| 팀 | 팀명 | 팀장 (최고티어) | 팀원 4명 (디코닉 · 스팀 계정 · 티어) | 티어합 | 팀 목표점수 | 자동 음성방 |");
  lines.push("|---|---|---|---|---:|---:|---|");
  for (const t of steamRes.teams) {
    const mems = t.members
      .map((m) => `${m.isCaptain ? "👑 " : ""}${m.displayName} (\`${m.pubgNick}\` · ${m.shortBadge})`)
      .join("<br>");
    lines.push(`| ${t.teamIndex}팀 | **${t.teamName}** | 👑 ${t.captainName} (${t.captainTierBadge}) | ${mems} | ${t.tierSum} | **${t.goalScore}점** | ${t.voiceRoom} |`);
  }
  lines.push("");

  lines.push("## 2. [카카오] 회차 자동 편성 시연 — 14명 (4:4:4 3팀 + 대기 식스맨 2명 · 카배 임시배치 3단계)");
  lines.push("");
  lines.push("- **티어 분리 정책**: 카배 공식 기록 보유자(현성 2T · 새벽 3T · 성희 4T · 심나랭 5T · 살구 6T)는 카배 전용 티어 독립 적용, 미기록자(무리 `GmI_academyMRI` 포함)는 스팀 티어 임시 배치(`*`), 양쪽 미기록자는 `배치전(임시 7T)` 적용");
  lines.push(`- **편성 방식**: ${kakaoRes.formatLabel} · 확정 ${kakaoRes.activeCount}명 · 대기 식스맨 ${kakaoRes.waitlistCount}명`);
  lines.push(`- **밸런스 지표**: 팀 티어합 범위 **${kakaoRes.balanceMetrics.minTierSum} ~ ${kakaoRes.balanceMetrics.maxTierSum}** (편차 **${kakaoRes.balanceMetrics.tierSpread}**) · 팀 목표점수 범위 **${kakaoRes.balanceMetrics.minGoalScore} ~ ${kakaoRes.balanceMetrics.maxGoalScore}점** (편차 **${kakaoRes.balanceMetrics.goalSpread}점**)`);
  lines.push("");
  lines.push("| 팀 | 팀명 | 팀장 (공식티어 우선) | 팀원 4명 (디코닉 · 카카오 계정 · 티어/배치) | 티어합 | 팀 목표점수 | 자동 음성방 |");
  lines.push("|---|---|---|---|---:|---:|---|");
  for (const t of kakaoRes.teams) {
    const mems = t.members
      .map((m) => `${m.isCaptain ? "👑 " : ""}${m.displayName} (\`${m.pubgNick}\` · ${m.tierBadge})`)
      .join("<br>");
    lines.push(`| ${t.teamIndex}팀 | **${t.teamName}** | 👑 ${t.captainName} (${t.captainTierBadge}) | ${mems} | ${t.tierSum} | **${t.goalScore}점** | ${t.voiceRoom} |`);
  }
  lines.push("");
  lines.push("### 대기 식스맨 (불이익 0건 · 결원 시 1번부터 즉시 승격 · 미출전 시 다음 회차 우선권)");
  lines.push("");
  lines.push("| 대기 순번 | 디코닉 | 카카오 계정 | 티어 표기 | 비고 |");
  lines.push("|---|---|---|---|---|");
  for (const w of kakaoRes.waitlist) {
    lines.push(`| 대기 ${w.waitlistPriority}번 | ${w.displayName} | \`${w.pubgNick}\` | ${w.tierBadge} | 다음 회차 우선 배정 |`);
  }
  lines.push("");
  lines.push("> `*스팀 티어 임시 배치`: 카배 1회 🟢 확정 완주 시점부터 카배 전용 티어가 독립 산정되며 다음 회차부터 임시 표시가 자동 해제됩니다.");
  lines.push("");

  lines.push("## 3. 인원 구간별 자동 편성 컷 검증 요약");
  lines.push("");
  lines.push("| 신청 인원 | 자동 판정 | 확정 팀 | 대기 식스맨 | 비고 |");
  lines.push("|---|---|---:|---:|---|");
  lines.push(`| 7명 | ${cut7.label} | 0팀 (0명) | 0명 | 시작 10분 전까지 미충족 시 취소 |`);
  lines.push(`| 10명 | ${cut10.formatLabel} | ${cut10.teamCount}팀 (${cut10.activeCount}명) | ${cut10.waitlistCount}명 | 티어합 편차 ${cut10.balanceMetrics.tierSpread} |`);
  lines.push(`| 14명 ([카카오]) | ${kakaoRes.formatLabel} | ${kakaoRes.teamCount}팀 (${kakaoRes.activeCount}명) | ${kakaoRes.waitlistCount}명 | 티어합 편차 ${kakaoRes.balanceMetrics.tierSpread} · 무리 \`GmI_academyMRI\` 포함 |`);
  lines.push(`| 20명 ([스팀]) | ${steamRes.formatLabel} | ${steamRes.teamCount}팀 (${steamRes.activeCount}명) | ${steamRes.waitlistCount}명 | 티어합 편차 ${steamRes.balanceMetrics.tierSpread} · 9회 실인원 전원 |`);
  lines.push("");
  return lines.join("\n");
}

function buildHtml(sim) {
  const { steamRes, kakaoRes, cut7, cut10 } = sim;

  const renderTeamCards = (res) =>
    res.teams
      .map((t) => {
        const rows = t.members
          .map((m) => {
            const isProv = m.provisional;
            const badgeClass = m.isPlacement ? "badge-rookie" : (isProv ? "badge-prov" : "badge-official");
            return `
              <div class="member-row ${m.isCaptain ? "captain-row" : ""}">
                <div class="m-left">
                  <span class="m-slot">${m.isCaptain ? "👑" : m.slot}</span>
                  <div>
                    <div class="m-name">${escapeHtml(m.displayName)}${m.isCaptain ? ' <span class="cap-tag">팀장</span>' : ""}</div>
                    <div class="m-ign">${escapeHtml(m.pubgNick)}</div>
                  </div>
                </div>
                <div class="m-right">
                  <span class="tier-badge ${badgeClass}">${escapeHtml(m.tierBadge)}</span>
                  <span class="m-allot">목표 ${m.goalAllotment} · 감점 ${m.deathPenaltyZeroContrib}</span>
                </div>
              </div>
            `;
          })
          .join("");
        return `
          <div class="team-card" style="border-top: 4px solid ${t.color}">
            <div class="team-head">
              <div>
                <span class="team-idx" style="background:${t.color}">${t.teamIndex}팀</span>
                <strong class="team-name">${escapeHtml(t.teamName)}</strong>
              </div>
              <div class="team-goal">목표 <strong>${t.goalScore}점</strong></div>
            </div>
            <div class="team-meta">
              <span>티어합 ${t.tierSum}</span>
              <span>🔊 ${escapeHtml(t.voiceRoom)}</span>
            </div>
            <div class="members">${rows}</div>
          </div>
        `;
      })
      .join("");

  const waitlistHtml = kakaoRes.waitlist
    .map(
      (w) => `
      <div class="wait-chip">
        <strong>대기 ${w.waitlistPriority}번</strong>
        <span>${escapeHtml(w.displayName)}</span>
        <span class="wait-ign">${escapeHtml(w.pubgNick)}</span>
        <span class="tier-badge badge-prov">${escapeHtml(w.tierBadge)}</span>
        <span class="wait-note">다음 회차 우선권</span>
      </div>
    `
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>9회차 실인원 무인 킬내기 자동 편성 시연 결과표</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 32px;
    background: #0B1020;
    color: #E8EEF9;
    font-family: "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
    line-height: 1.45;
  }
  .wrap { max-width: 1460px; margin: 0 auto; }
  .hero {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    padding-bottom: 18px;
    margin-bottom: 22px;
    border-bottom: 1px solid #223052;
  }
  .hero h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -0.4px; color: #FFFFFF; }
  .hero .sub { font-size: 13px; color: #9BB0D3; }
  .pills { display: flex; gap: 8px; flex-wrap: wrap; }
  .pill {
    background: #16213D;
    border: 1px solid #2A3C66;
    color: #CFE0FF;
    padding: 6px 11px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 700;
  }
  .pill.accent { background: #1B3B2B; border-color: #2E7D54; color: #86EFAC; }
  .section {
    background: #11182C;
    border: 1px solid #1E2C4D;
    border-radius: 14px;
    padding: 18px 20px;
    margin-bottom: 20px;
  }
  .sec-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 14px;
    gap: 12px;
    flex-wrap: wrap;
  }
  .sec-title { font-size: 17px; font-weight: 800; color: #FFFFFF; display: flex; align-items: center; gap: 8px; }
  .plat-tag { padding: 3px 9px; border-radius: 6px; font-size: 12px; font-weight: 800; }
  .plat-steam { background: #1D4ED8; color: #EFF6FF; }
  .plat-kakao { background: #CA8A04; color: #FEFCE8; }
  .metrics { display: flex; gap: 10px; font-size: 12px; color: #B8CAE6; }
  .metrics span { background: #0C1324; border: 1px solid #233359; padding: 4px 10px; border-radius: 8px; }
  .metrics strong { color: #FFFFFF; }
  .grid-5 { display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
  .team-card {
    background: #0D1426;
    border: 1px solid #223052;
    border-radius: 11px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .team-head { display: flex; justify-content: space-between; align-items: center; }
  .team-idx {
    display: inline-block;
    font-size: 11px;
    font-weight: 800;
    color: #fff;
    padding: 2px 7px;
    border-radius: 5px;
    margin-right: 5px;
  }
  .team-name { font-size: 15px; color: #fff; }
  .team-goal { font-size: 12px; color: #93C5FD; }
  .team-goal strong { font-size: 14px; color: #FFFFFF; }
  .team-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #8EA4CC;
    padding-bottom: 6px;
    border-bottom: 1px dashed #223052;
  }
  .members { display: flex; flex-direction: column; gap: 6px; }
  .member-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 8px;
    border-radius: 8px;
    background: #141E36;
  }
  .captain-row { background: #1B294A; border: 1px solid #35518F; }
  .m-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .m-slot { width: 18px; text-align: center; font-size: 12px; font-weight: 800; color: #9BB0D3; }
  .m-name { font-size: 13px; font-weight: 700; color: #F8FAFC; white-space: nowrap; }
  .cap-tag {
    font-size: 10px;
    background: #F59E0B;
    color: #111827;
    padding: 1px 5px;
    border-radius: 4px;
    font-weight: 800;
    margin-left: 3px;
  }
  .m-ign { font-size: 10.5px; color: #8EA4CC; font-family: Consolas, monospace; }
  .m-right { text-align: right; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
  .tier-badge {
    font-size: 11px;
    font-weight: 800;
    padding: 2px 7px;
    border-radius: 6px;
    white-space: nowrap;
  }
  .badge-official { background: #1E3A5F; color: #93C5FD; border: 1px solid #2F5D99; }
  .badge-prov { background: #422D09; color: #FDE047; border: 1px solid #855D12; }
  .badge-rookie { background: #2D1E4A; color: #D8B4FE; border: 1px solid #6B46C1; }
  .m-allot { font-size: 10px; color: #7C92B8; }
  .waitlist-box {
    margin-top: 12px;
    background: #0D1426;
    border: 1px dashed #3A4D7A;
    border-radius: 10px;
    padding: 10px 14px;
  }
  .wait-title { font-size: 12.5px; font-weight: 800; color: #FCD34D; margin-bottom: 8px; }
  .wait-list { display: flex; gap: 10px; flex-wrap: wrap; }
  .wait-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    background: #16213D;
    border: 1px solid #2A3C66;
    padding: 6px 11px;
    border-radius: 8px;
    font-size: 12px;
  }
  .wait-ign { font-family: Consolas, monospace; font-size: 11px; color: #9BB0D3; }
  .wait-note { font-size: 11px; color: #86EFAC; }
  .foot-grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { padding: 7px 10px; border-bottom: 1px solid #1E2C4D; text-align: left; }
  th { color: #9BB0D3; font-weight: 700; background: #0D1426; }
  .note-box {
    background: #0D1426;
    border: 1px solid #223052;
    border-radius: 10px;
    padding: 12px 14px;
    font-size: 12px;
    color: #C7D7F2;
  }
  .note-box ul { margin: 6px 0 0; padding-left: 18px; }
  .note-box li { margin-bottom: 4px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div>
      <h1>🔫 GmI 무인 킬내기 9회 실인원 자동 편성 시연 결과표</h1>
      <div class="sub">실측 9회 약식 GmI 킬내기 20명 + 공식 티어 정본 · 스팀/카카오 완전 분리 · 팀장=최고티어 · 팀명={팀장 디코닉}팀 · 점수·벌칙만 진행</div>
    </div>
    <div class="pills">
      <span class="pill">버튼 통일: [오늘 참가] [내일 참가] [취소]</span>
      <span class="pill">2채널: 📢│킬내기-공지 · 📣│킬내기-모집</span>
      <span class="pill accent">🟢 봇 자동 확정 · 봇(ai.*) 킬·딜 제외</span>
    </div>
  </div>

  <div class="section">
    <div class="sec-head">
      <div class="sec-title">
        <span class="plat-tag plat-steam">[스팀]</span>
        시나리오 ① 9회 실인원 20명 자동 편성 — ${escapeHtml(steamRes.formatLabel)}
      </div>
      <div class="metrics">
        <span>확정 <strong>${steamRes.activeCount}명</strong> · 식스맨 <strong>${steamRes.waitlistCount}명</strong></span>
        <span>티어합 <strong>${steamRes.balanceMetrics.minTierSum}~${steamRes.balanceMetrics.maxTierSum}</strong> (편차 <strong>${steamRes.balanceMetrics.tierSpread}</strong>)</span>
        <span>팀 목표 <strong>${steamRes.balanceMetrics.minGoalScore}~${steamRes.balanceMetrics.maxGoalScore}점</strong> (편차 <strong>${steamRes.balanceMetrics.goalSpread}점</strong>)</span>
      </div>
    </div>
    <div class="grid-5">
      ${renderTeamCards(steamRes)}
    </div>
  </div>

  <div class="section">
    <div class="sec-head">
      <div class="sec-title">
        <span class="plat-tag plat-kakao">[카카오]</span>
        시나리오 ② 카배 14명 자동 편성 — ${escapeHtml(kakaoRes.formatLabel)} (무리 GmI_academyMRI 포함 · 3단계 임시배치)
      </div>
      <div class="metrics">
        <span>확정 <strong>${kakaoRes.activeCount}명</strong> · 식스맨 <strong>${kakaoRes.waitlistCount}명</strong></span>
        <span>티어합 <strong>${kakaoRes.balanceMetrics.minTierSum}~${kakaoRes.balanceMetrics.maxTierSum}</strong> (편차 <strong>${kakaoRes.balanceMetrics.tierSpread}</strong>)</span>
        <span>팀 목표 <strong>${kakaoRes.balanceMetrics.minGoalScore}~${kakaoRes.balanceMetrics.maxGoalScore}점</strong> (편차 <strong>${kakaoRes.balanceMetrics.goalSpread}점</strong>)</span>
      </div>
    </div>
    <div class="grid-3">
      ${renderTeamCards(kakaoRes)}
    </div>
    <div class="waitlist-box">
      <div class="wait-title">🪑 대기 식스맨 (${kakaoRes.waitlistCount}명) — 불이익 0건 · 결원 시 1번부터 즉시 승격 · 미출전 시 다음 회차 우선 배정</div>
      <div class="wait-list">${waitlistHtml}</div>
    </div>
  </div>

  <div class="section" style="margin-bottom:0">
    <div class="foot-grid">
      <div>
        <div class="sec-title" style="font-size:14px; margin-bottom:8px;">📊 인원 구간별 자동 편성 컷 검증</div>
        <table>
          <thead>
            <tr><th>신청 인원</th><th>자동 판정</th><th>확정 팀</th><th>대기 식스맨</th><th>밸런스 편차</th></tr>
          </thead>
          <tbody>
            <tr><td>7명</td><td>${escapeHtml(cut7.label)}</td><td>0팀 (0명)</td><td>0명</td><td>-</td></tr>
            <tr><td>10명</td><td>${escapeHtml(cut10.formatLabel)}</td><td>${cut10.teamCount}팀 (${cut10.activeCount}명)</td><td>${cut10.waitlistCount}명</td><td>티어합 편차 ${cut10.balanceMetrics.tierSpread}</td></tr>
            <tr><td>14명 ([카카오])</td><td>${escapeHtml(kakaoRes.formatLabel)}</td><td>${kakaoRes.teamCount}팀 (${kakaoRes.activeCount}명)</td><td>${kakaoRes.waitlistCount}명</td><td>티어합 편차 ${kakaoRes.balanceMetrics.tierSpread}</td></tr>
            <tr><td>20명 ([스팀])</td><td>${escapeHtml(steamRes.formatLabel)}</td><td>${steamRes.teamCount}팀 (${steamRes.activeCount}명)</td><td>${steamRes.waitlistCount}명</td><td>티어합 편차 ${steamRes.balanceMetrics.tierSpread}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="note-box">
        <strong>🛡️ 카배 티어 분리 &amp; 임시 배치 3단계 정책 요약</strong>
        <ul>
          <li><strong style="color:#93C5FD">공식 카배 티어</strong>: 카배 1회 이상 🟢 확정 완주 시 카배 전용 티어 독립 운영 (스팀 티어와 절대 혼합 금지)</li>
          <li><strong style="color:#FDE047">임시·스팀 배치</strong>: 카배 미기록 + 스팀 티어 보유자(예: 무리 <code>GmI_academyMRI</code> 2T)는 스팀 티어로 임시 배치 → 카배 1회 완주 후 자동 해제</li>
          <li><strong style="color:#D8B4FE">배치전(임시 7T)</strong>: 양쪽 기록 없음 → 할당 17 / 목표 14 · 기여 0 사망감점 -2 적용</li>
          <li><strong>팀장 동률 규칙</strong>: ① 해당 플랫폼 공식 티어 우선 ② 평균 기여점 ③ 신청 시각순 (현성 공식 2T → 1팀장, 무리 임시 2T → 2팀장)</li>
        </ul>
      </div>
    </div>
  </div>
</div>
</body>
</html>`;
}

function main() {
  const sim = runSimulation();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mdPath = path.join(OUT_DIR, "round9_formation_simulation.md");
  const htmlPath = path.join(OUT_DIR, "round9_formation_simulation.html");
  const jsonPath = path.join(OUT_DIR, "round9_formation_simulation.json");

  const md = buildMarkdown(sim);
  const html = buildHtml(sim);

  // Part B 금지어 자동 검사 (상금/돈/₩/배당/참가비/0원 0건)
  for (const [label, text] of [["md", md], ["html", html]]) {
    const hit = /상금|₩|배당|참가비|0원/.exec(text);
    if (hit) throw new Error(`forbidden_copy_in_${label}: ${hit[0]}`);
  }

  fs.writeFileSync(mdPath, md, "utf8");
  fs.writeFileSync(htmlPath, html, "utf8");
  fs.writeFileSync(jsonPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    steam: {
      format: sim.steamRes.format,
      teamCount: sim.steamRes.teamCount,
      activeCount: sim.steamRes.activeCount,
      waitlistCount: sim.steamRes.waitlistCount,
      balanceMetrics: sim.steamRes.balanceMetrics,
      teams: sim.steamRes.teams.map((t) => ({
        teamIndex: t.teamIndex,
        teamName: t.teamName,
        captainName: t.captainName,
        tierSum: t.tierSum,
        goalScore: t.goalScore,
        voiceRoom: t.voiceRoom,
        members: t.members.map((m) => ({ displayName: m.displayName, pubgNick: m.pubgNick, tierBadge: m.tierBadge })),
      })),
    },
    kakao: {
      format: sim.kakaoRes.format,
      teamCount: sim.kakaoRes.teamCount,
      activeCount: sim.kakaoRes.activeCount,
      waitlistCount: sim.kakaoRes.waitlistCount,
      balanceMetrics: sim.kakaoRes.balanceMetrics,
      teams: sim.kakaoRes.teams.map((t) => ({
        teamIndex: t.teamIndex,
        teamName: t.teamName,
        captainName: t.captainName,
        tierSum: t.tierSum,
        goalScore: t.goalScore,
        voiceRoom: t.voiceRoom,
        members: t.members.map((m) => ({ displayName: m.displayName, pubgNick: m.pubgNick, tierBadge: m.tierBadge, provisional: m.provisional })),
      })),
      waitlist: sim.kakaoRes.waitlist.map((w) => ({
        priority: w.waitlistPriority,
        displayName: w.displayName,
        pubgNick: w.pubgNick,
        tierBadge: w.tierBadge,
      })),
    },
  }, null, 2), "utf8");

  console.log("SIMULATION_OK");
  console.log("MD:", mdPath);
  console.log("HTML:", htmlPath);
  console.log("STEAM_BALANCE:", JSON.stringify(sim.steamRes.balanceMetrics));
  console.log("KAKAO_BALANCE:", JSON.stringify(sim.kakaoRes.balanceMetrics));
}

if (require.main === module) {
  main();
}

module.exports = { ROUND9_STEAM_ROSTER, ROUND9_KAKAO_ROSTER, runSimulation, buildMarkdown, buildHtml };
