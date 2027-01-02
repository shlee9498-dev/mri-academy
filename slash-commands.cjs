// ============================================================
// 디스코드 봇 슬래시 명령 목록 — 정의 · 어느 서버에 올리는지 · 누구에게 보이는지 · 더 올리지 않는 것
//
// 2026-12-02 오너 확정(12/2 감사 Item #38 1단계 · `1202_디코_봇_및_슬래시커맨드_정리감사.md` §3):
//   A군 일반 노출 4개만 남긴다 — MRI 서버 /전적등록 · /역할군신청 · /연결신청, GmI 서버 /등록계.
//     /연결신청 은 종전 글로벌(길드 + DM)이라 GmI `/` 에도 떴다 → MRI 길드 명령 + 글로벌은 DM 전용으로 나눠 GmI 노출을 없앴다.
//   B군 운영진 · 트레이너 · 오너 명령 31개는 `default_member_permissions` 로 일반 멤버 `/` 자동완성에서 숨긴다.
//     · PERM.STAFF("32" = MANAGE_GUILD) — 운영진 · 트레이너 명령. 트레이너 역할에 그 권한이 없으면
//       **서버 설정 → 연동 → 유비서 → 명령별 역할 허용**(오너 클릭)으로 연다. 코드가 역할을 못 안다.
//     · PERM.OWNER("8" = ADMINISTRATOR) — 오너 단독 명령(GmI 킬내기 10종 · /연결해제).
//     · 봇 DM 전용 3개(/승급 · /등록계현황 · /역할군)는 contexts:[1] 그대로 — 서버 `/` 에 원래 안 뜬다.
//   C군 7개는 **등록 목록에서만 뺀다**(RETIRED) — 처리기 · 표 · 데이터는 그대로다. 기동 때 `commands.set(목록)` 이
//     길드 명령을 통째로 갈아 끼우므로 목록에서 빠진 명령은 다음 부팅에 서버에서 사라진다.
//
// 이 파일은 부작용이 없다(env 를 읽지 않고 봇에 손대지 않는다). server.js 가 목록을 가져다 set/create 하고,
// scripts/slash-commands.test.cjs 가 catalog() 로 A · B · C 를 자동 검증한다.
// 권한 값은 discord.js 가 transformCommand 에서 `default_member_permissions` 문자열을 그대로 받는다(v14.27 실측).
// ============================================================
"use strict";

const { HOURS_TO_GAMES: LESSON_HOURS_TO_GAMES, hoursLabel: LESSON_HOURS_LABEL } = require("./lesson-lengths.cjs");
const { NEW_RULES_FROM } = require("./lesson-rules.js");
const killrace = require("./killrace.cjs");
const killracePoster = require("./killrace-poster.cjs");
const roleEvent = require("./role-event.cjs");

const PERM = Object.freeze({ STAFF: "32", OWNER: "8" });   // MANAGE_GUILD · ADMINISTRATOR (Discord 권한 비트 문자열)
const staffOnly = (cmd) => ({ ...cmd, default_member_permissions: PERM.STAFF });
const ownerOnly = (cmd) => ({ ...cmd, default_member_permissions: PERM.OWNER });
// 일반 멤버 `/` 에 뜨는 명령인가 — 권한 숨김이 없고, 봇 DM 전용(contexts:[1])도 아닌 것
const isPublic = (cmd) => !cmd.default_member_permissions
  && !(Array.isArray(cmd.contexts) && cmd.contexts.length === 1 && cmd.contexts[0] === 1);

// ── 정의(server.js 봇 블록에서 그대로 옮김 · 12/2) ─────────────────────────────────────
// /수업등록 명령 정의 — GmI 서버(LESSON_GUILD_ID)에만 등록 (기존 명령과 길드 분리).
// /판수정정 — 오등록 판수 보정. 대상 수업을 직접 고르게 해서 정정분이 엉뚱한
// 정산 구간(7/20 이월/신규 경계)에 들어가는 걸 막는다.
const CORRECTION_CMD = {
  name: "판수정정",
  description: "[트레이너] 잘못 등록한 진행판수 정정 — 대상 수업을 골라 증감분을 기록",
  options: [
    { name: "학생", description: "학생 이름", type: 3, required: true },
    { name: "정정판수", description: "증감분 (예: -5 = 5판 차감, 3 = 3판 추가)", type: 4, required: true, min_value: -100, max_value: 100 },
    { name: "사유", description: "정정 사유 (예: 중복 등록 / 판수 오기입)", type: 3, required: true },
  ],
};

const LESSON_CMD = {
  name: "수업등록",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너] 수업 진행 기록 — 구글시트에 자동 등록·회차 차감",
  options: [
    { name: "학생", description: "학생 이름(쉼표로 여러 명)", type: 3, required: true },
    { name: "구분", description: "기록 구분 (기본 레슨)", type: 3, required: false, choices: [
      { name: "레슨", value: "레슨" },
      { name: "강의(직강)", value: "강의" },
      { name: "진단상담", value: "진단상담" } ] },
    // ⚠️ 순서가 곧 기본값이다 — 디스코드 슬래시 명령에는 choices 기본 선택 기능이 없어서,
    //    목록 맨 위 항목이 사실상 기본으로 눌린다. 종전엔 그룹 2종이 위에 있고 「개인 1:1」(지금 이름 「개인레슨」)이
    //    맨 밑이라 1:1 수업이 참여형으로 찍히는 오등록이 났다(1판 차감 → 과소차감).
    //    미선택 시 서버가 "개인"으로 폴백하는 것과 짝이다(아래 lessonKind).
    { name: "유형", description: "레슨 유형(미선택 시 개인레슨). 그룹은 반드시 직접 고를 것", type: 3, required: false, choices: [
      { name: "개인레슨 (기본)", value: "개인" },
      { name: "그룹 관전형(최대 4명)", value: "관전형" },
      { name: "그룹 참여형(최대 3명)", value: "참여형" } ] },
    { name: "판수", description: "그룹 수업 진행 판수(기본 1, 여러 판 한 번에 등록)", type: 4, required: false, min_value: 1, max_value: 100 },
    // 차감표에 있는 값만 고르게 한다(30분 폐기 · 최대 2시간). 자유 입력이던 시절엔 오타 한 번에 대량 차감이 났다.
    // choices로 클라이언트를 막고, 서버에서도 LESSON_HOURS_TO_GAMES 조회로 한 번 더 막는다.
    { name: "시간", description: "개인레슨 수업 시간(그룹은 판수 칸 사용)", type: 10, required: false,
      min_value: 1, max_value: 3,
      choices: Object.keys(LESSON_HOURS_TO_GAMES).map(Number).sort((a, b) => a - b)
        .map((h) => ({ name: `${LESSON_HOURS_LABEL(h)} (${LESSON_HOURS_TO_GAMES[h]}판)`, value: h })) },
    { name: "메모", description: "메모(선택)", type: 3, required: false },
    // 밀린 수업을 실제 날짜로 넣는 칸(오너 지시 2026-09-30). 비우면 오늘. 이번 달(월초 1주는 지난달 끝 포함)만 받는다.
    { name: "날짜", description: "수업한 날(예: 9/12) — 지난 수업을 늦게 넣을 때만 · 비우면 오늘", type: 3, required: false },
  ],
};
// 1월 9일 수업부터 그룹은 봇으로 적지 않는다 — 봇은 판수만 받고 길이를 몰라서, 새 회차를 쓰는 분은 덜 빠진다(계약 §9.91.5).
//   막는 기준은 적는 날이 아니라 수업한 날이다. 그 앞 날의 밀린 그룹 수업은 종전처럼 적힌다. 반환 = 안내 문구 | null
const LESSON_GROUP_CLOSED = "1월 9일 수업부터 그룹은 앱에서 완료해 주세요. 여기서는 수업 길이를 몰라서 회차가 덜 빠져요. 이번 것은 기록하지 않았어요.";
const lessonGroupClosed = ({ guboon, type, day }) => (guboon === "레슨" && !!type && type !== "개인" && String(day) >= NEW_RULES_FROM ? LESSON_GROUP_CLOSED : null);
// Phase 1.4 — /승급 (오너 DM 전용): graduations 등록 → 지급율 래칫 자동 반영.
//   DM 슬래시커맨드는 integration_types/contexts 필요. (구 dm_permission은 snake_case라
//   discord.js가 무시 → DM에 안 뜸.) contexts=[1](BOT_DM만)이라 서버 채널엔 노출 X.
const SUNG_CMD = {
  name: "승급",
  description: "[오너] 학생 승급 등록 — 지급율 래칫 반영 (DM 전용)",
  integrationTypes: [0],   // 0 = GUILD_INSTALL (봇이 서버에 설치됨)
  contexts: [1],           // 컨텍스트: 0=Guild · 1=BotDM · 2=PrivateChannel → BOT_DM만
  options: [
    { name: "학생", description: "승급시킨 학생 이름", type: 3, required: true },
    { name: "티어", description: "달성 티어", type: 3, required: true, choices: [
      { name: "마스터(가중치1)", value: "마스터" },
      { name: "서바이버(가중치3)", value: "서바이버" } ] },
    { name: "트레이너", description: "담당 트레이너 이름(미지정=본인 매핑)", type: 3, required: false },
    { name: "메모", description: "메모(선택)", type: 3, required: false },
  ],
};
// /등록계 — GmI 클랜원 시즌 등록계(전적관리 ID) 등록·조회·해제(카카오 2 + 스팀 2 = 총 4계정 · 항목 1285). LESSON_GUILD(GmI)에 등록.
const REGISTRY_CMD = {
  name: "등록계",
  description: "[클랜원] 시즌 등록계 등록·조회·해제 (카배 2 + 스배 2, 총 4계정 · PUBG 실존 확인)",
  options: [
    { name: "플랫폼", description: "PUBG 플랫폼 — 카카오·스팀 각 최대 2계정 (등록 시 필수)", type: 3, required: false, choices: [
      { name: "카카오", value: "kakao" },
      { name: "스팀", value: "steam" } ] },
    { name: "인게임닉", description: "PUBG 인게임 닉네임 (등록 또는 해제할 닉네임)", type: 3, required: false },
    { name: "실명", description: "실명(선택, 미입력 시 디스코드 서버닉 사용)", type: 3, required: false },
    { name: "시간대", description: "주 접속 시간대(선택 · 팀 매칭용)", type: 3, required: false, choices: [
      { name: "🌆 저녁(19~21시)", value: "저녁" },
      { name: "🌙 밤(21~24시)", value: "밤" },
      { name: "🌃 새벽(24~03시)", value: "새벽" },
      { name: "☀️ 낮/주간", value: "낮" },
      { name: "🔀 유동적", value: "유동적" } ] },
    { name: "작업", description: "수행할 작업 (미지정: 닉 입력 시 등록 · 미입력 시 내 목록 조회)", type: 3, required: false, choices: [
      { name: "등록 / 갱신 (플랫폼별 최대 2 · 총 4)", value: "register" },
      { name: "내 등록계 조회", value: "list" },
      { name: "등록 해제", value: "unregister" } ] },
  ],
};
// /수강생등록 — [트레이너] 신규 수강생 명단 등록(students + 시트 레슨로그 행 생성).
//   결제는 이 명령에 넣지 않는다 — 오너가 입금 확인 후 별도 처리(명단 등록까지만).
//   존재 이유: 명부(시트) 행이 없으면 /수업등록이 notFound로 막힌다. 그 병목이 오너 1인에게 걸려 있었다.
const STUDENT_CMD = {
  name: "수강생등록",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너] 신규 수강생 명단 등록 — 등록해야 /수업등록이 동작합니다(결제는 오너가 별도)",
  options: [
    { name: "이름", description: "수강생 실명(시트 명부와 동일하게)", type: 3, required: true },
    { name: "신청구분", description: "신청 구분", type: 3, required: true, choices: [
      { name: "레슨", value: "레슨" },
      { name: "직강", value: "직강" },
      { name: "강의", value: "강의" } ] },
    // 인게임닉 필수(오너 2026-09-25 · 닉네임 확보) — 모르면 자동완성의 「나중에 입력」 → 등록 뒤 담당에게 입력 요청 DM → /닉네임등록.
    //   디스코드 규칙상 필수 옵션이 선택 옵션보다 앞에 와야 해서 디코닉을 플랫폼 뒤로 옮겼다.
    { name: "인게임닉", description: "PUBG 인게임 닉 — 모르면 자동완성의 「나중에 입력」을 고르세요", type: 3, required: true, autocomplete: true },
    // 플랫폼 필수 · 기본값 없음(오너 2026-09-25 후속) — 닉을 넣었으면 스팀/카카오 · 「모름」은 닉을 나중에 넣을 때만(명부 null · steam 으로 채우지 않는다).
    { name: "플랫폼", description: "PUBG 플랫폼 — 닉을 「나중에 입력」하면 모름도 고를 수 있어요", type: 3, required: true, choices: [
      { name: "스팀", value: "steam" },
      { name: "카카오", value: "kakao" },
      { name: "모름(닉 나중에 입력일 때만)", value: "unknown" } ] },
    { name: "디코닉", description: "디스코드 닉(선택)", type: 3, required: false },
    { name: "유입경로", description: "유입경로(예: 유튜브 / 지인소개 / 디스코드)", type: 3, required: false },
    // 접수 양식의 나머지(성별·연락처·최고티어·플레이시간·교정희망)는 비고로 받는다. 생년월일은 받지 않는다(오너 §28 판정 2026-09-25).
    { name: "비고", description: "그 외 접수 정보(최고티어·플레이시간·교정희망 등)", type: 3, required: false },
  ],
};
// ── 수강생 계정 연결 3종 (오너 지시 2026-09-05 · 수강생앱 정본 v0.2.3 §7) ──
//   students.discord_id 가 명부 87명 전원 null(실측)이라 앱 /exchange(discord_id 정확일치 1건)가
//   전원에게 403 account_link_pending 을 낸다. 이름·닉네임 자동 매칭과 일괄 백필은 금지
//   (입금자명≠학생명 사례 다수) — 트레이너·오너가 한 명씩 명시적으로 잇는다.
//   수강생 옵션은 자동완성(미연결만 후보)이고 값은 students.id 다. 목록에서 고르지 않고 이름을
//   직접 치면 정확일치 1명일 때만 받는다(동명은 거부 → 목록에서 담당·#번호로 구분).
const LINK_CMD = {
  name: "연결승인",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너(내 담당만)·오너] 디스코드 계정 ↔ 수강생 명부 연결 — 앱 로그인이 열립니다",
  options: [
    { name: "대상", description: "연결할 디스코드 유저(수강생 본인 계정)", type: 6, required: true },
    { name: "수강생", description: "수강생 — 미연결만 자동완성, 목록에서 고르세요", type: 3, required: true, autocomplete: true },
  ],
};
const UNLINK_CMD = {
  name: "연결해제",
  default_member_permissions: PERM.OWNER,   // B군 · 오너 단독(12/2)
  description: "[오너] 수강생 계정 연결 해제 — 오연결 정정용(재연결은 /연결승인)",
  options: [
    { name: "수강생", description: "연결된 수강생 — 자동완성 목록에서 고르세요", type: 3, required: true, autocomplete: true },
  ],
};
const LINK_STATUS_CMD = {
  name: "연결현황",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너·오너] 수강생 계정 연결 현황 — 연결 수 · 미연결 목록(담당별)",
  options: [],
};
// /닉네임등록 — [트레이너·오너] 수강생 배그 닉네임 등록(오너 지시 2026-09-25 · 닉네임 확보).
//   /수강생등록 「나중에 입력」 뒤와 닉네임이 빈 기존 수강생을 채우는 경로. 권한은 연결 명령과 같은 staff 명부 기준이라
//   같은 묶음(LINK_CMDS)으로 같은 길드들에 등록한다. 트레이너 = 담당·최근 90일 수업 수강생의 빈 칸 채우기·플랫폼 정정 · 오너 = 교체까지.
const NICK_CMD = {
  name: "닉네임등록",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너·오너] 수강생 배그 닉네임 등록 — 명부에 비어 있는 닉네임을 채웁니다",
  options: [
    { name: "수강생", description: "수강생 — 자동완성에서 고르세요(닉네임 빈 수강생이 먼저)", type: 3, required: true, autocomplete: true },
    { name: "닉네임", description: "배그 인게임 닉네임(영문·숫자·-·_)", type: 3, required: true },
    { name: "플랫폼", description: "PUBG 플랫폼", type: 3, required: true, choices: [
      { name: "스팀", value: "steam" },
      { name: "카카오", value: "kakao" } ] },
  ],
};
// /연결후보 — [트레이너·오너] 미연결 수강생 ↔ 서버 멤버 닉 유사도 후보표(오너 지시 2026-09-26).
//   ⚠️ **조회 전용이다.** 쓰기도 자동 확정도 없다 — 표만 보여 주고 연결은 사람이 /연결승인 으로 한다.
//   미리 연결해 둘 수 있는 사람을 찾는 용도라, 월요일 오픈처럼 한꺼번에 들어올 때 대기를 줄인다.
const LINK_CAND_CMD = {
  name: "연결후보",
  default_member_permissions: PERM.STAFF,   // B군 · 트레이너 · 운영진(12/2)
  description: "[트레이너·오너] 미연결 수강생 ↔ 서버 멤버 닉 후보표 — 조회만, 연결은 안 함",
  options: [
    { name: "최소점수", description: "이름 일치도 하한(기본 0.45 · 높일수록 후보가 준다)",
      type: 10, required: false, min_value: 0.3, max_value: 0.95 },
  ],
};
const LINK_CMDS = [LINK_CMD, UNLINK_CMD, LINK_STATUS_CMD, NICK_CMD, LINK_CAND_CMD];
// /연결신청 — [수강생] 본인이 먼저 신청하고, 운영진은 승인 카드 버튼만 누른다(§24 · 오너 지시 2026-09-08).
//   ⚠️ 자동 매칭이 아니다 — 이름 유사도는 후보 3명을 카드에 제시할 뿐이고, discord_id 를 쓰는 건
//   사람이 버튼을 누른 순간뿐이다. 신청자가 남의 이름을 대도 승인자가 걸러 낸다.
//
//   12/2 감사 1단계 — **MRI 길드 명령 + 글로벌 DM 전용(contexts:[1])** 두 벌로 나눴다. 종전 글로벌 contexts=[0,1] 은
//   GmI 클랜 서버 `/` 에도 떴는데(수강생이 없는 곳) 거기 노출 1개를 없애려는 것. 처리기는 commandName 하나로 둘 다 받는다.
//   수강생이 있는 그 밖의 서버(LINK_GUILD_IDS)에도 길드 명령으로 같이 올린다. 길드 밖(DM) 실행에서 셋이 각각 이렇게 된다:
//     · staff 권한  — linkActor() 는 itx.user.id 로 staff 테이블만 본다(itx.member·길드역할 미참조).
//                     DM 에서 itx.member 는 null 이지만 itx.user 는 항상 있어 **그대로 동작**한다.
//     · 채널 잠금   — LESSON_CHANNEL_ID 가드는 DM 의 channelId 와 절대 일치하지 않아 **100% 거부**된다.
//                     그래서 여기엔 걸지 않는다. 남용은 §24 pending 부분 유니크(계정당 1건)로 막는다.
//     · 대상 지정   — 신청자 = 본인이라 USER 옵션(type 6)이 필요 없다. /연결승인 이 DM 에서 못 쓰이는
//                     이유가 그 옵션이고, 그래서 **승인이 버튼**이어야 한다(DM 카드에서도 처리 가능).
const LINKREQ_CMD = {   // 길드 명령(MRI ACADEMY · LINK_GUILD_IDS) — 일반 노출 A군
  name: "연결신청",
  description: "[수강생] 앱 로그인 계정 연결 신청 — 운영진이 확인하면 연결돼요",
  options: [
    { name: "이름", description: "수강 등록할 때 쓴 이름 — 닉네임 말고 실명이에요", type: 3, required: true },
  ],
};
const LINKREQ_DM_CMD = {   // 글로벌 · 봇 DM 전용 — 서버 `/` 에는 안 뜬다(create 는 이름 기준 upsert 라 옛 contexts:[0,1] 을 덮어쓴다)
  ...LINKREQ_CMD,
  integrationTypes: [0],
  contexts: [1],       // 1=BotDM 만
};
// /결제신청 — [트레이너] 수강생 결제(입금) 신고 → payment_requests(pending) → 오너 DM 승인.
//   (PR-3a) BOT_PAYREQ=1일 때만 등록. 승인돼도 payments 본표에는 넣지 않는다 —
//   시트가 정본인 병행 단계에서 payout_rate(NOT NULL) 산정은 정산 소관이라 봇이 추정하면
//   그 값이 눌러앉는다. 승인 레코드(§18)가 영구 기록이고 본표 편입은 시드·백필 대사가 한다.
//   ▶ 2026-09-17(관제탑 지시 A): 본표 편입은 DB 트리거 §18d(payreq_apply)가 승인 전이 시 같은 트랜잭션에서
//     한다 — 판수·상담·세트(v1.1 · 정가표 분해) 자동, 강의·기타 수동. 봇은 결과(payment_id)를 카드에 보이고, 명부 미연결이면
//     승인 자체를 막는다. 미반영은 일일 크론(runPayreqUnreflected)이 알린다.
const PAYREQ_CMD = {
  name: "결제신청",
  description: "[트레이너] 수강생 결제(입금) 신고 — 오너 승인 후 원장 반영",
  options: [
    { name: "학생", description: "수강생 이름(명부 표기와 동일하게)", type: 3, required: true },
    { name: "금액", description: "입금액(원)", type: 4, required: true, min_value: 1000, max_value: 5000000 },
    { name: "구분", description: "결제 구분", type: 3, required: true, choices: [
      { name: "판수(레슨)", value: "판수" },
      { name: "강의", value: "강의" },
      { name: "상담", value: "상담" },
      { name: "기타", value: "기타" } ] },
    // §28 신고 닉네임(필수 · 오너 「§28 판정 그대로」 2026-09-25) — 승인 카드가 명부 닉과 대조한다. 명부가 비어 있으면 승인 뒤 오너 버튼으로만 채운다.
    { name: "배그닉네임", description: "수강생 배그 인게임 닉네임(명부에 있으면 자동완성)", type: 3, required: true, autocomplete: true },
    // 플랫폼 필수 · 기본값 없음(오너 2026-09-25 후속) — 이 플랫폼에서 PUBG 실존 조회 1회 · 결과(계정 id)는 §28b 컬럼이 있을 때 신청에 싣는다.
    { name: "플랫폼", description: "배그닉네임의 PUBG 플랫폼", type: 3, required: true, choices: [
      { name: "스팀", value: "steam" },
      { name: "카카오", value: "kakao" } ] },
    { name: "판수", description: "판수 패키지면 총 판수(예: 33 · 99)", type: 4, required: false, min_value: 1, max_value: 200 },
    { name: "입금일", description: "입금일 YYYY-MM-DD(미입력=오늘)", type: 3, required: false },
    // 채널: 미입력이면 transfer(계좌이체) — 기존 신고가 전부 계좌이체였던 관행을 기본값으로 둔다.
    //   값 집합은 config/fees.cjs의 PAY_CHANNELS = payments.pay_channel CHECK와 동일.
    { name: "채널", description: "결제 채널(미입력=계좌이체)", type: 3, required: false, choices: [
      { name: "계좌이체", value: "transfer" },
      { name: "그로블(수수료 4.84%)", value: "groble" },
      { name: "숨고", value: "soomgo" },
      { name: "기타", value: "etc" } ] },
    { name: "메모", description: "메모(선택 · 예: 구가 적용 / 43판=33+10)", type: 3, required: false },
  ],
};
// /등록계현황 — [오너] 시즌 등록 현황·미등록자·중복 감지 (DM 전용, /승급과 동일 방식)
const REGISTRY_STATUS_CMD = {
  name: "등록계현황",
  description: "[오너] 시즌 등록계 현황·미등록자·중복 감지 (DM 전용)",
  integrationTypes: [0],
  contexts: [1],
  options: [
    { name: "시즌", description: "PUBG 시즌 번호(미지정=현재)", type: 4, required: false, min_value: 1, max_value: 99 },
  ],
};
const opt = (n, d) => ({ name: n, description: d, type: 3, required: false });
const OPS_CMDS = [
  {
    name: "전적등록",
    description: "PUBG 인게임 닉 등록 — 등록 시점 전적이 '시작점'으로 기록됩니다",
    options: [opt("스팀", "스팀(스배) 인게임 닉"), opt("카카오", "카카오(카배) 인게임 닉")],
  },
  {
    name: "수료처리",
    default_member_permissions: PERM.STAFF,   // B군(12/2)
    description: "[운영진] 수강생 수료 시점 전적 기록 + 성장폭 계산",
    options: [{ name: "대상", description: "수료한 수강생", type: 6, required: true }],
  },
  {
    name: "전적요청",
    default_member_permissions: PERM.STAFF,   // B군(12/2)
    description: "[운영진] 특정 역할의 미등록 멤버에게 전적등록 안내 DM 발송",
    options: [
      { name: "역할", description: "대상 역할(레슨생/수강생 등)", type: 8, required: true },
      opt("메시지", "추가 안내 문구(선택)"),
    ],
  },
  {
    name: "반배정",
    default_member_permissions: PERM.STAFF,   // B군(12/2)
    description: "[운영진] 수강생 과정/반/담당 배정 (활성화)",
    options: [
      { name: "대상", description: "대상 수강생", type: 6, required: true },
      { name: "과정", description: "과정", type: 3, required: true, choices: [
        { name: "수강생(강의)", value: "수강생" }, { name: "레슨생", value: "레슨생" }, { name: "상담", value: "상담" } ] },
      { name: "반", description: "강의 반 (수강생만)", type: 3, required: false, choices: [
        { name: "초급", value: "초급" }, { name: "중급", value: "중급" }, { name: "심화", value: "심화" } ] },
      { name: "담당", description: "담당 트레이너", type: 3, required: false, choices: [
        { name: "무리", value: "무리" } ] },
    ],
  },
  {
    name: "수강종료",
    default_member_permissions: PERM.STAFF,   // B군(12/2)
    description: "[운영진] 보류/졸업 — 활성 역할 전부 정리 (졸업은 전적 스냅샷까지)",
    options: [
      { name: "대상", description: "대상", type: 6, required: true },
      { name: "사유", description: "보류 또는 졸업", type: 3, required: true, choices: [
        { name: "보류", value: "보류" }, { name: "졸업", value: "졸업" } ] },
    ],
  },
  { name: "정합성점검", default_member_permissions: PERM.STAFF, description: "[운영진] 역할-상태 불일치 자동 점검", options: [] },
  { name: "성장등록버튼", default_member_permissions: PERM.STAFF, description: "[운영진] 수강생 성장(전적) 등록 버튼을 이 채널에 게시", options: [] },
  { name: "성장재계산", default_member_permissions: PERM.STAFF, description: "[운영진] 등록된 모든 수강생 성장 데이터 재계산(TPP/시즌 보정·현재시즌 갱신)", options: [] },
];
// C군 — 메인 길드에서 더 올리지 않는 운영 명령 3개(12/2). 처리기는 server.js 에 그대로 있다.
const RETIRED_OPS_CMDS = [
  { name: "참석취합", description: "[운영진] G드컵 참석 확인 버튼을 이 채널에 게시", options: [opt("안내", "상단에 표시할 안내 문구(선택)")] },
  { name: "참석현황", description: "[운영진] 참석/불참 집계 + 미응답자 명단", options: [{ name: "역할", description: "미응답자를 점검할 역할(선택)", type: 8, required: false }] },
  // 오너 요청 2026-09-24 ③ — 레슨 피드백 서버 채널 실측(읽기만). 결과는 에페메럴 요약 + 서버 로그 [fbscan].
  { name: "피드백채널현황", description: "[오너] 레슨 피드백 서버 채널 실측 — 읽기 가능/전체 · 메시지·첨부 수 · 권한 막힌 채널 (읽기만)", options: [] },
];

// ── 목록 조립 ──────────────────────────────────────────────────────────────────────────
// 메인 길드(GUILD_ID = MRI ACADEMY). 수강생 · 트레이너 · 트레이너 운영 채널이 있는 곳.
//   수업 계열은 GmI 분리(LESSON_GUILD_ID ≠ GUILD_ID)일 때 /수강생등록 까지, 아니면 /수업등록 만(종전 폴백 그대로).
//   /판수정정 · /결제신청 은 C군 — 더 올리지 않는다(처리기는 server.js 에 그대로).
function mainGuildCommands(env = {}) {
  const lessonGuild = env.LESSON_GUILD_ID;
  const splitLesson = !!(lessonGuild && lessonGuild !== env.GUILD_ID);
  const lessonMain = splitLesson ? [LESSON_CMD, STUDENT_CMD] : [LESSON_CMD];
  return [...OPS_CMDS, ...lessonMain, ...LINK_CMDS, LINKREQ_CMD, roleEvent.APPLY_CMD];
}
// GmI 길드(LESSON_GUILD_ID) = 클랜 전용(§9.69.4): /등록계 + 킬내기(오너 전용 · 숨김).
function gmiGuildCommands() {
  return [REGISTRY_CMD, ...killrace.COMMANDS, ...killracePoster.COMMANDS];
}
// LINK_GUILD_IDS(수강생이 있는 그 밖의 서버) — 계정 연결 묶음(운영진) + 수강생 /연결신청.
function linkGuildCommands() { return [...LINK_CMDS, LINKREQ_CMD]; }
// 글로벌(create · 이름 기준 upsert) — 봇 DM 전용 4개. 서버 `/` 에는 하나도 안 뜬다.
function globalCommands() { return [SUNG_CMD, REGISTRY_STATUS_CMD, LINKREQ_DM_CMD, roleEvent.ADMIN_CMD]; }

// C군 — 등록하지 않는 7개(코드 · 데이터 보존). 이름이 목록에 다시 들어오면 시험이 막는다.
const RETIRED = Object.freeze([
  ...RETIRED_OPS_CMDS,      // /참석취합 · /참석현황(종료 대회 gdcup-s2) · /피드백채널현황(2026-09-24 1회성 진단)
  CORRECTION_CMD,           // /판수정정 — 10/01 트레이너 경로 잠금 · 트레이너 앱 이관
  PAYREQ_CMD,               // /결제신청 — 클릭 카드 /입금받음 으로 대체
  { name: "사칭신고판", description: "(anti-scam.cjs · server-ops 자동화로 대체)" },
  { name: "공식계정안내", description: "(anti-scam.cjs · server-ops 자동화로 대체)" },
]);
const RETIRED_NAMES = Object.freeze(RETIRED.map((c) => c.name));

// 전체 목록 — 스스로 등록하는 모듈(trainer-bot · killrace-coin-bot · anti-scam)까지 한 표로. 시험 · 점검용.
//   여기서만 그 모듈들을 읽는다(server.js 쪽 기동 순서에 끼어들지 않게 지연 require).
function catalog(env = {}) {
  const trainerBot = require("./trainer-bot.cjs");
  const coinBot = require("./killrace-coin-bot.cjs");
  const antiScam = require("./anti-scam.cjs");
  return {
    main: [...mainGuildCommands(env), ...trainerBot.COMMANDS, ...antiScam.REGISTER_COMMANDS],
    gmi: [...gmiGuildCommands(), ...coinBot.COMMANDS],
    link: linkGuildCommands(),
    global: globalCommands(),
    retired: [...RETIRED],
  };
}

module.exports = {
  PERM, staffOnly, ownerOnly, isPublic,
  mainGuildCommands, gmiGuildCommands, linkGuildCommands, globalCommands, catalog,
  RETIRED, RETIRED_NAMES,
  // 개별 정의(점검 · 시험용)
  OPS_CMDS, RETIRED_OPS_CMDS, LESSON_CMD, lessonGroupClosed, CORRECTION_CMD, STUDENT_CMD, PAYREQ_CMD, REGISTRY_CMD,
  LINK_CMD, UNLINK_CMD, LINK_STATUS_CMD, NICK_CMD, LINK_CAND_CMD, LINK_CMDS,
  LINKREQ_CMD, LINKREQ_DM_CMD, SUNG_CMD, REGISTRY_STATUS_CMD,
};
