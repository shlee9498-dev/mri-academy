// MRI ACADEMY 통합 서버 (Railway · robust-embrace 서비스)
// ─────────────────────────────────────────────────────────
// POST /api/chat              — 닫음(410 · 부르는 화면 없음)
// GET  /api/stats             — 디스코드 역할별 현황 (DISCORD_TOKEN + GUILD_ID)
// GET  /api/seasons           — PUBG 시즌 목록 (PUBG_API_KEY)
// GET  /api/player            — 닉네임 → accountId
// GET  /api/bpi-suggest       — 단일 플랫폼 BPI 자동 추천
// GET  /api/bpi-suggest-auto  — ★ 카카오·스팀 동시 조회 + 추천
// GET  /api/bpi-info          — BPI 산정 기준
// ── 후기/동향/답글 ──
// GET/POST            /api/reviews  /api/progress  /api/replies   (POST: 로그인+연타방지)
// PATCH/DELETE        /api/reviews/:id  /api/progress/:id  /api/replies/:id  (본인 또는 운영진)
// POST /api/moderate          — 운영진 숨김
// GET  /api/enrollment        — 레슨생 ∪ 수강생 (중복 제외) 카운트
// ─────────────────────────────────────────────────────────
// 한 프로세스. 누락 env는 해당 기능만 비활성, 나머지는 정상 동작.
//   CLAUDE_KEY    없으면 피드백 글 다듬기 · 예약 한 줄 AI 해석 비활성
//   DISCORD_TOKEN 없으면 /api/stats 비활성
//   PUBG_API_KEY  없으면 PUBG 라우트 비활성

const express = require("express");
const { Client, GatewayIntentBits, Partials, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } = require("discord.js");
// 결제 채널 수수료율 정본. 봇(/결제신청)과 패널(admin-panel.js)이 같은 파일을 본다 —
// 율을 두 곳에 적으면 한쪽만 고쳐지고 그 차이가 원장에 남는다.
const { PAY_CHANNELS, FEE_RATES, feeFor, netFor, hasRate } = require("./config/fees.cjs");
// 배그 닉네임 입력 규칙(/수강생등록 · /결제신청 · /닉네임등록 공용 · 순수 함수 · 테스트 scripts/pubg-name.test.cjs)
const { parseIgnInput, sameIgn, compareIgn, ignChoices, ignGuardFilter, platLabel, ignLookupLine } = require("./pubg-name.cjs");
// GmI 킬내기 집계(대승배 · 관제탑 2026-09-25 · GmI 소관 대행 · 1회성) — 명령 정의·판정·집계·DM (테스트 scripts/killrace.test.cjs)
const killrace = require("./killrace.cjs");
// GmI 킬내기 2회(2026-10-08) — 웹 경매 · 점수판(gmi-clancup auction.html · killnaegi-board.html). 시험 scripts/killrace-auction.test.cjs
const killraceAuction = require("./killrace-auction.cjs");
const killraceLive = require("./killrace-live.cjs");
const killraceShot = require("./killrace-shot.cjs");
// 킬내기 결과 포스터(§1.9) — 최종 순위 한 장을 그려(SVG → PNG · @resvg/resvg-js) 오너가 고른 채널에 회차마다 한 번. 시험 scripts/killrace-poster.test.cjs
const killracePoster = require("./killrace-poster.cjs");
// 킬내기 개인 누적 지표(§1.11) — 계정 기준 · 불투명 키 · 회차 묶음. 시험 scripts/killrace-career.test.cjs
const killraceCareer = require("./killrace-career.cjs");
const killraceTiers = require("./killrace-tiers.cjs");       // 공개 티어 읽기 · 정본 1:9 1~9T 티어표(§1.29)
const killraceSheetsSync = require("./killrace-sheets-sync.cjs"); // 동주 시트 GMI티어표 · 킬내기 4탭 단방향 미러링
const killraceV5Sheet = require("./killrace-v5-sheet.cjs");  // 동주 시트 킬내기 v5 실시간 읽기 · 봇 자동 덮어쓰기(🟡→🟢) · 9회 시연 · 관리자 시트 관리
const killrace1212Cut = require("./killrace-1212-cut.cjs");  // 12/12 깐부전 92점 컷 시각 특정 & 비파괴 제외 (q_1797132 §1)
const killracePlacement = require("./killrace-placement.cjs"); // 첫 참가자 자동 배치표 & 45기 100명+ 일괄 배치 (q_1797129 §2)
const killraceSeason = require("./killrace-season.cjs");     // 동시 2파티 대처안 · 시즌 종합지표(40/40/20) · 보상 · 벌칙 방어권 (q_1797135/1797137)
// 역할군 이벤트(18회 · 43시즌부터) — 신청 · 검증 · drand 추첨 · 지급 기록. 설계 docs/role-event-bot-design.md · DDL §85 · 시험 scripts/role-event.test.cjs
const roleEvent = require("./role-event.cjs");
const slashCommands = require("./slash-commands.cjs");   // 봇 슬래시 명령 목록(A 노출 · B 숨김 · C 미등록 · 12/2)
const clanRegistryMod = require("./clan-registry.cjs");  // GmI /등록계 플랫폼별 최대 2계정(카배 2+스배 2=총 4 · 46시즌+ 최고 전적 1개 · PKL · 항목 1285)
// G드컵 API 순수 헬퍼 (#120 contact 갱신 · #123 confirmedOnly · #124 팀 브랜드 시즌 필터)
const gdcupHelpers = require("./gdcup-helpers.cjs");
// 방송용 경쟁전 현황(오너 방송 OBS 띠) — 읽기 전용 · 시험 scripts/ranked-live.test.cjs
const rankedLive = require("./ranked-live.cjs");
// 킬내기 주간 개인 리더보드(§1.18) — 1 ~ 10위 · 역할 묶음(1 / 2-4 / 5-10) · 순위 계산은 이 모듈 한 곳. 시험 scripts/killrace-leaderboard.test.cjs
const killraceLeaderboard = require("./killrace-leaderboard.cjs");
// 킬내기 앱 「내 티어 · 내 리더보드 자리」(앱 계약 §19 · §1.33) — 읽기만. 시험 scripts/killrace-standing.test.cjs
const killraceStanding = require("./killrace-standing.cjs");
// 킬내기 자율 판 열기 · 목록 · 취소(앱 계약 §12 · §1.33.4 · DDL §79) — 여는 사람 = 오너 · 진행가능자 역할 · 티어 2 이하. 시험 scripts/killrace-casual.test.cjs
const killraceCasual = require("./killrace-casual.cjs");
// 킬내기 무료 일겜 1클릭 프리셋(Phase 0A · 오너 확정 A안 · DDL/env 없음) — 진행자·오너 1클릭 회차 생성 + applycfg 자동 주입. 시험 scripts/killrace-preset.test.cjs
const killracePreset = require("./killrace-preset.cjs");
// 킬내기 무인 자동화 엔진 · 앱↔디스코드 양방향 동기화(DDL 0건 · ops_state 저장) — 시험 scripts/killrace-auto.test.cjs
const killraceAuto = require("./killrace-auto.cjs");
const killAutoSync = require("./killrace-auto-sync.cjs");
const killraceIdentity = require("./killrace-identity.cjs");
// 킬내기 v4 팀장 실시간 입력 · PUBG API 대조 · 차등 상금 분배(ops_state 저장 · DDL §120 선택) — 시험 scripts/killrace-captain.test.cjs
const killraceCaptain = require("./killrace-captain.cjs");
// 킬내기 판별 상세 기록 채우기(§1.12 · DDL §67) — 대회 시간 밖에 1분에 매치 하나. 시험 scripts/killrace-detail.test.cjs
const killraceDetail = require("./killrace-detail.cjs");
// 킬내기 앱 회원(앱 계약 docs/killrace-app-api.md §2 ~ §5) — 로그인 표지 · 내 계정 · 동의 · 스팀 연결 · 탈퇴 · 구분 판정. 시험 scripts/killrace-members.test.cjs
const killraceMembers = require("./killrace-members.cjs");
// 킬내기 상금 — 내 상금 · 지급 요청 · 오너 지급 완료(docs/killrace-api.md §1.20). 시험 scripts/killrace-prize.test.cjs
const killracePrize = require("./killrace-prize.cjs");
// 킬내기 상금 스폰서 간이 확약 · 오너 목록(docs/killrace-api.md §1.36 · DDL §81) — 돈은 움직이지 않는다(예수금 표시 · 확약 · 입금 확인 도장만). 시험 scripts/killrace-sponsor.test.cjs
const killraceSponsor = require("./killrace-sponsor.cjs");
// 킬내기 회차별 증빙 묶음(§1.37 · 세무사 답) — 오너만 · 공지 · 참가자 · 점수표 · 상금 · 스폰서 확약 · JSON/CSV. 시험 scripts/killrace-evidence.test.cjs
const killraceEvidence = require("./killrace-evidence.cjs");
// 킬내기 코인 · 매점 · 배송 · 스위치(§1.28 · 앱 계약 §18 · DDL §76) · 기프티콘함 · 상금 적립 안내(§1.30) — 스위치는 전부 꺼진 채 배포. 시험 scripts/killrace-coin.test.cjs · killrace-gift.test.cjs
const killraceCoin = require("./killrace-coin.cjs");
const killraceGift = require("./killrace-gift.cjs");
const killraceVote = require("./killrace-vote.cjs");
const killraceFeedback = require("./killrace-feedback.cjs");
let killShot = null;   // 킬내기 결과 스샷 읽기 — 아래 킬내기 HTTP 블록에서 만들고 봇 messageCreate 가 쓴다
let killPoster = null; // 킬내기 결과 포스터 — 아래 킬내기 HTTP 블록에서 만들고 봇 interactionCreate(/킬내기포스터)가 쓴다
// 입금 신청 묶음(수량 · 현금영수증 · 카드 · 계약 §9.5 · 오너 OK 2026-09-30) — 오너 카드 · 발급함 버튼 · 4일 알림이 쓰는 순수 함수
//   (앱 입구 student-portal.cjs 와 한 벌 · 테스트 scripts/payreq-intake.test.cjs)
const payreqIntake = require("./payreq-intake.cjs");
// 상담 · 레벨 테스트 신청서 「어디서 보고 오셨어요?」 선택지(apply.html 과 한 벌 · 오너 10/19)
const inflowMod = require("./inflow.cjs");
const morningDigest = require("./morning-digest.cjs");   // 아침 보고 2종 — 어제와 달라진 것만(11-11)
const levelTestIntakeMod = require("./level-test-intake.cjs");
const closedTrainers = require("./closed-trainers.cjs");   // 새로 받지 않는 트레이너(§9.90)
const courseHours = require("./course-hours.cjs");          // 1월 2일부터 새로 받지 않는 레슨 신청
const depositFirstMod = require("./deposit-first.cjs");   // 레벨 테스트 「입금 뒤 신청」(§9.93)
const lessonIntake = require("./lesson-intake.cjs");       // 새 신청은 누구 앞으로 · 언제 못 받나(§9.91)
const bankMatchMod = require("./bank-match.cjs");   // 입금자명 번호(§9.64.3)
const bpiTextMod = require("./bpi-text.cjs");   // 웹 신청 BPI 줄 경쟁전 · 일반 나눔(계약 §9.64.7)   // 레벨 테스트 신청 v2(계약 §9.64)
// 「입금 받음」(계약 §9.40) — 트레이너가 올리는 입금 신청 · 결과 DM 문구 · 화면 이름(디코 닉)
const paymentReceived = require("./payment-received.cjs");
// 판수 맞추기 · 일요일 확인 목록(계약 §9.41.2 · §9.41.3) — 라우트 · 카드 본문 · 결정(§46 줄마다)
const ledgerReconcile = require("./ledger-reconcile.cjs");
let reconcile = null;   // mountReconcile 반환값 — 카드 버튼 처리기가 decide 를 부른다(아래 trainer-portal 뒤에서 채운다)
// 공개 API 응답에서 수강생 식별정보를 걷어내는 순수 함수(커뮤니티 작성자 ID · 공개 코칭 기록 본문 치환 · 9/30 개인정보 점검)
const publicRows = require("./public-rows.cjs");
// 수업 기록 행 판정 한 벌(판수 조정 · 봇 정정 · 0 이하 행은 수업이 아니다) — 원장 화면 · 공개 지표 · 예약 고아 감시가 같이 쓴다.
const { isLessonRow, lessonRowsOf } = require("./ops-status.cjs");
// 연결 신청 승인 · 거절 규칙(계약 §9.32) — 트레이너는 자기 담당만 · 먼저 누른 사람만. 카드 버튼 · /연결승인 이 같이 쓴다.
const linkRules = require("./link-approve.cjs");
// 통장 입출금 알림 받기(§88 · docs/bank-alerts.md · 지휘 10/7 · 10/28) — 오너 폰 알림 전달 앱이 보낸 은행 알림을 받아 쌓는다(참고 장부) · toss 입금은 짝 후보 + 오너 DM(§9.45).
//   돈 · 판수 · 신청 상태를 바꾸지 않고 payments · 정산과 잇지 않는다. 시험 scripts/bank-alerts.test.cjs
const bankAlerts = require("./bank-alerts.cjs");
// 유료 결제·수강등록 시 done/paused/prospect 수강생 자동 활성 전환 가드(Item #680)
const { ensureStudentActiveOnPayment, isEligibleKind } = require("./student-reactivate.cjs");

const app = express();
const igWebhookRaw = express.raw({ type: "*/*", limit: "256kb" });
app.use("/api/webhooks/instagram", (req, res, next) => {
  if (req.method !== "POST" || (req.path !== "/" && req.path !== "")) return next();
  return igWebhookRaw(req, res, next);
});
app.use("/api/killrace/gifts/admin", express.json({ limit: "5mb" })); // 기프티콘 이미지(최대 3MB → base64 ~4MB) 오너 업로드 전용
// 그로블 웹훅 서명은 원본 바이트로 확인한다(groble-webhook.cjs) — 그 주소만 원본을 남긴다
app.use("/api/webhooks/groble", express.json({ limit: "256kb", verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use(express.json({ limit: "256kb" }));

// ─── CORS ─────────────────────────────────────────────────
const ALLOWED = [
  "https://shlee9498-dev.github.io",
  "https://mriacademy.gg",
  "https://kill.mriacademy.gg",      // 킬내기 앱 새 도메인(gmi-clancup Pages · 10/12) — 옛 github.io 와 함께 둔다
  "https://gmi.mriacademy.gg",       // GmI 클랜 통합 포털(Item #284 · Phase 1)
  "https://www.mriacademy.gg",
];
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (ALLOWED.includes(o)) res.setHeader("Access-Control-Allow-Origin", o);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-admin-key, x-live-token");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// ─── 레이트리밋 (챗봇 보호) ───────────────────────────────
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now(), win = 60_000, max = 10;
  const arr = (hits.get(ip) || []).filter((t) => now - t < win);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}
// 라우트별 레이트리밋 미들웨어 — 위 rateLimited와 같은 방식이고 버킷만 이름별로 분리한다.
// express-rate-limit을 쓰지 않는 이유: 단일 인스턴스라 공유 store가 불필요하고,
// 이 패턴은 신청 라우트들에서 이미 가동 중이다. 의존성을 늘리지 않는 쪽을 택했다.
// (CodeQL은 커스텀 리미터를 인식하지 못해 경고가 남을 수 있다 — 실제 방어가 목적)
// reject(res, retryAfter) — 선택. 429 본문을 라우트군이 정한다. 기본은 { error: "too_many_requests", retry_after }
//   (gdcup-score 등 기존 프론트가 이 형태를 읽는다). 포털·예약 라우트는 정본 부록 A 한 형태
//   { error: { code: "rate_limited" } } 를 넘긴다. Retry-After 헤더는 어느 쪽이든 싣는다.
// 키 우선순위 = req.portalClientIp → x-forwarded-for 첫 항목 → req.ip.
//   portalClientIp 는 student-portal 의 공유비밀 게이트만 채운다(앱이 x-client-ip 로 준 최종 사용자 IP).
//   게이트 밖 라우트에는 없으므로 외부 호출자가 그 헤더로 버킷을 고를 수 없고, 종전과 같이 동작한다.
const rlBuckets = new Map();
function limit(name, max, windowMs, reject) {
  return (req, res, next) => {
    const ip = req.portalClientIp
      || req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip || "?";
    const key = name + ":" + ip, now = Date.now();
    const arr = (rlBuckets.get(key) || []).filter((t) => now - t < windowMs);
    if (rlBuckets.size > 5000) rlBuckets.clear();
    // 차단된 요청은 버킷에 기록하지 않는다. 기록하면 연타할수록 창이 계속 뒤로 밀려
    // 60초를 온전히 쉬기 전에는 영영 안 풀린다 — 재시도가 차단을 연장하는 셈이다.
    // 통과한 요청만 쌓아야 "마지막 통과 시점 기준 windowMs 후 복구"가 성립한다.
    if (arr.length >= max) {
      rlBuckets.set(key, arr);
      // 가장 오래된 통과 요청이 창에서 빠지는 시점까지 남은 초. 프론트 카운트다운용.
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - arr[0])) / 1000));
      res.set("Retry-After", String(retryAfter));
      if (reject) return reject(res, retryAfter);
      return res.status(429).json({ error: "too_many_requests", retry_after: retryAfter });
    }
    arr.push(now); rlBuckets.set(key, arr);
    next();
  };
}

// ═══════════════════ 후기/동향/답글 시스템 ═══════════════════
// 디스코드 OAuth 로그인 + Supabase 저장 (기존 MRI 봇 앱 재활용)
// env: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, SUPABASE_URL,
//      SUPABASE_SERVICE_ROLE_KEY, SESSION_SECRET, STAFF_DISCORD_IDS(선택, 쉼표구분)
const crypto = require("crypto");
const killraceApply = require("./killrace-apply.cjs");
const unclosedLessons = require("./unclosed-lessons.cjs");   // 닫지 않은 수업 — 세기만(계약 trainer-portal-api §9.34)
const autoCompleteMod = require("./auto-complete.cjs");       // 개인 레슨 24시간 자동 완료(계약 §9.39 · DDL §86)
const OAUTH_REDIRECT = "https://mri-academy-production.up.railway.app/api/auth/callback";
const STAFF_IDS = (process.env.STAFF_DISCORD_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
const reviewsReady = () =>
  !!(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET &&
     process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SESSION_SECRET);

// ── 경량 JWT (HS256, 의존성 0) ──
const b64u = (buf) => Buffer.from(buf).toString("base64url");
function signJWT(payload, expSec = 60 * 60 * 24 * 30) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + expSec };
  const p = b64u(JSON.stringify(body));
  const sig = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
}
function verifyJWT(token) {
  const [h, p, sig] = (token || "").split(".");
  if (!h || !p || !sig) throw new Error("malformed");
  const expect = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`${h}.${p}`).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error("bad_sig");
  const body = JSON.parse(Buffer.from(p, "base64url").toString());
  if (body.exp && body.exp < Math.floor(Date.now() / 1000)) throw new Error("expired");
  return body;
}
// 요청에서 로그인 유저 추출 (실패 시 null)
function getUser(req) {
  try {
    const m = (req.headers.authorization || "").match(/^Bearer (.+)$/);
    if (!m) return null;
    const u = verifyJWT(m[1]);
    // 표지(aud)가 있는 토큰 = 킬내기 앱 토큰(앱 계약 §2) — 사이트 · 패널 · 운영진 길은 받지 않는다(github.io 출처를 여러 화면이 같이 쓴다)
    if (u.aud) return null;
    return { id: u.sub, name: u.name, username: u.username || null, isStaff: STAFF_IDS.includes(u.sub) };
  } catch { return null; }
}

// 합쳐진 명부 행 제외 — 이름·별칭으로 사람을 찾는 모든 경로에 붙인다 (§38 students.merged_into).
// 합치기(#104→#25 유형)로 비운 행은 이름이 그대로 남아 있어 동명이인 후보에 계속 뜬다. 그러면
// 합치기의 목적 자체가 사라진다 — 트레이너가 다시 빈 행을 골라 판수를 넣을 수 있다.
// status='done'(수료)으로는 못 가린다: 수료 18명은 재등록·판수정정의 정답이 될 수 있어
// 이름 조회에서 빼면 안 되고, 반대로 합친 행을 done 으로만 두면 수료 목록이 틀린다.
// 칸이 없는 배포(§38 미실행)에서는 PostgREST가 400을 내므로, 각 호출부는 기존 degrade 경로를 유지한다.
const NOT_MERGED = "&merged_into=is.null";

// ── Supabase REST (PostgREST) ──
function sbHeaders(extra = {}) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json", ...extra };
}
async function sbSelect(table, query) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: sbHeaders() });
  if (!r.ok) {
    // 에러 본문(PGRST 코드 등) 보존 — 진단 로그용. message 접두사는 하위호환 유지(supabase_select_NNN).
    const body = await r.text().catch(() => "");
    const err = new Error(`supabase_select_${r.status}${body ? " · " + body.slice(0, 300) : ""}`);
    err.status = r.status; err.table = table; err.body = body;
    throw err;
  }
  return r.json();
}
// 에러 시 PGRST 응답 본문·status·cause 보존해 throw (진단 로그용). message 접두사는 하위호환 유지.
async function sbThrow(kind, table, r) {
  const body = await r.text().catch(() => "");
  const err = new Error(`supabase_${kind}_${r.status}${body ? " · " + body.slice(0, 300) : ""}`);
  err.status = r.status; err.table = table; err.body = body;
  throw err;
}
async function sbInsert(table, row) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}`, {
    method: "POST", headers: sbHeaders({ Prefer: "return=representation" }), body: JSON.stringify(row),
  });
  if (!r.ok) await sbThrow("insert", table, r);
  return (await r.json())[0];
}
// 여러 행을 한 요청으로 넣고 **전부** 돌려받는다(sbInsert 는 첫 행만 돌려준다 — 호출자가 많아 모양을 안 바꾼다).
// 한 요청이라 같이 들어가거나 같이 안 들어간다. 쓰는 곳: lesson-record.cjs(그룹 수업 기록).
async function sbInsertMany(table, rows) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}`, {
    method: "POST", headers: sbHeaders({ Prefer: "return=representation" }), body: JSON.stringify(rows),
  });
  if (!r.ok) await sbThrow("insert", table, r);
  return r.json();
}
async function sbPatch(table, idFilter, patch) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}?${idFilter}`, {
    method: "PATCH", headers: sbHeaders({ Prefer: "return=representation" }), body: JSON.stringify(patch),
  });
  if (!r.ok) await sbThrow("patch", table, r);
  return r.json();
}
async function sbUpsert(table, row, onConflict) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: "POST",
    headers: sbHeaders({ Prefer: "return=representation,resolution=merge-duplicates" }),
    body: JSON.stringify(row),
  });
  if (!r.ok) await sbThrow("upsert", table, r);
  return (await r.json())[0];
}
// PostgREST 함수 호출. sbInsert 와 달리 **여러 문장을 한 트랜잭션으로 묶기 위해** 쓴다 —
// select ... for update 로 잡은 잠금이 insert 까지 유지되는 유일한 경로다(§23 예약 정원).
// 함수는 실패를 예외가 아니라 {"error":"코드"} 로 돌려준다. 예외로 던지면 PostgREST 가
// 500 으로 감싸버려 호출부가 409 코드를 구분할 수 없다.
async function sbRpc(fn, args) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: sbHeaders(), body: JSON.stringify(args || {}),
  });
  if (!r.ok) await sbThrow("rpc", fn, r);
  return r.json();
}
async function sbDelete(table, filter) {
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/${table}?${filter}`, {
    method: "DELETE", headers: sbHeaders(),
  });
  if (!r.ok) await sbThrow("delete", table, r);
}

// 수업 기록 한 벌(2026-09-30 · 오너 지시 「/수업등록 과 같은 함수」) — 봇 /수업등록 과 트레이너 앱 「수업 기록하기」(계약 §9.9)가
// 같은 함수로 판수를 남긴다. 부족 점검 훅은 아래 gamesShort(§45)를 부른다 — 부르는 때는 요청 처리 중이라 이미 만들어져 있다.
const payreqPaidOn = require("./payreq-paid-on.cjs");   // 승인 단계의 「결제한 날」(§9.91.8)
const passPayMod = require("./pass-payment.cjs");       // 직강 시간권 — 승인하면 산 시간이 들어간다
const { passOfRequest } = require("./course-hours.cjs");
const coursePassMod = require("./course-pass.cjs");
const passPay = passPayMod.passPayment({ sbSelect, sbPatch, sbRpc });
const { parseLessonDate } = require("./lesson-record.cjs");   // /수업등록 「날짜」 칸 해석
const lessonRecorder = require("./lesson-record.cjs")({
  sbSelect, sbInsertMany, sbPatch, sbRpc, onGamesChanged: (ids) => gamesShort.check(ids),
  onFound: (x) => groupUnclearDM({ ...x, found: true }),
});

// ═══════════════════ 피드백 월 (트레이너 피드백 → 사이트) ═══════════════════
// 봇이 트레이너 피드백 서버의 메시지를 수집 → Claude로 정제(오탈자·민감 마스킹)
// → Supabase(feedback) 미공개 저장 → 운영진이 디코에서 ✅ 누르면 사이트 공개.
// env: FEEDBACK_GUILD_IDS(쉼표) · FEEDBACK_TRAINER_MAP("길드ID:이름,길드ID:이름")
//      FEEDBACK_REVIEW_CHANNEL_ID · (STAFF_DISCORD_IDS 재사용) · CLAUDE_KEY · SUPABASE_*
const FB_GUILDS = (process.env.FEEDBACK_GUILD_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
const FB_TRAINERS = {};
(process.env.FEEDBACK_TRAINER_MAP || "").split(",").map((s) => s.trim()).filter(Boolean).forEach((pair) => {
  const i = pair.indexOf(":");
  if (i > 0) FB_TRAINERS[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
});
const FB_REVIEW_CH = process.env.FEEDBACK_REVIEW_CHANNEL_ID || "";
const feedbackReady = () =>
  !!(FB_GUILDS.length && FB_REVIEW_CH && process.env.SUPABASE_URL &&
     process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.CLAUDE_KEY);

// 채널명 → { grp, studentRaw }  (예: "A그룹-순대", "b그룹-000")
function parseFeedbackChannel(name = "") {
  const m = name.match(/([ABCabc])\s*그룹\s*[-_]?\s*(.*)$/);
  if (!m) return null;
  return { grp: m[1].toUpperCase(), studentRaw: (m[2] || "").trim() };
}
// 가명: 닉 첫 글자 + ○  (식별 최소화)
function aliasOf(s = "") {
  const t = (s || "").replace(/[()[\]<>]/g, "").trim();
  if (!t || t === "000") return "수강생";
  return Array.from(t)[0] + "○";
}
// 본문에서 날짜 추출 → ISO(YYYY-MM-DD) or null
function extractDate(s = "") {
  const m = s.match(/(20\d{2})[.\-/\s]+(\d{1,2})[.\-/\s]+(\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
  return null;
}
// 정제 · 이름 가리기 → feedback-clean.cjs(보내기 전에 수강생 이름 · 닉네임 · 연락처를 가린다 · 못 가렸으면 AI 를 부르지 않는다)
const { createFeedbackCleaner, PUBLISH_OPEN: FB_PUBLISH_OPEN } = require("./feedback-clean.cjs");
const cleanFeedback = createFeedbackCleaner({ sbSelect, key: process.env.CLAUDE_KEY });

// ── 연타 방지: 유저·타입별 쿨다운 + 동일내용 중복 차단 (인메모리) ──
const lastPost = new Map(); // `${type}:${uid}` -> { t, content }
function postGuard(type, uid, content, cooldownMs) {
  const key = type + ":" + uid, now = Date.now();
  const prev = lastPost.get(key);
  if (prev) {
    if (now - prev.t < cooldownMs) return "cooldown";
    if (content && prev.content && prev.content === content && now - prev.t < 10 * 60_000) return "duplicate";
  }
  lastPost.set(key, { t: now, content: content || "" });
  if (lastPost.size > 10000) lastPost.clear();
  return null;
}
// ── 소유자/운영진 권한 확인 (대상 행의 discord_id 조회) ──
async function ownsOrStaff(table, id, u) {
  const rows = await sbSelect(table, `select=discord_id&id=eq.${id}`);
  if (!rows.length) return "not_found";
  if (rows[0].discord_id !== u.id && !u.isStaff) return "forbidden";
  return null;
}

// ── 디스코드 OAuth ──
const safeReturn = (u) => {
  try { const url = new URL(u); return ALLOWED.includes(url.origin) ? u : ALLOWED[0]; }
  catch { return ALLOWED[0]; }
};
// 신청 창구 로그인(docs/intake-design.md §5.2 · 오너 결정 2026-09-30) — intent=apply 면
//   ① scope 에 guilds.join 을 더해 로그인하면서 MRI 디스코드 서버(GUILD_ID)에 넣는다 — 서버에 없으면 봇 DM 이 안 닿는다
//   ② state 에 돌아갈 주소와 페이지가 만든 nonce 를 싣고, 콜백이 #token 옆에 nonce 를 돌려준다(페이지가 대조 · 로그인 CSRF 방지)
//   종전 로그인(state = 돌아갈 주소 그대로)은 바뀌지 않는다.
//   state 모양 · 서버 입장 호출은 intake-api.cjs 에 있다(시험 scripts/intake-api.test.cjs).
const { APPLY_STATE, NONCE_RE, makeApplyState, readApplyState, joinGuild } = require("./intake-api.cjs");
const joinMainGuild = (userId, accessToken) =>
  joinGuild(userId, accessToken, { guildId: process.env.GUILD_ID, botToken: process.env.DISCORD_TOKEN });
// 로그인 시작 → 디스코드 동의화면으로
app.get("/api/auth/login", (req, res) => {
  if (!reviewsReady()) return res.status(503).send("reviews disabled");
  const ret = safeReturn(req.query.return || ALLOWED[0]);
  let scope = "identify", state = ret;
  if (req.query.intent === "killrace") {
    // 킬내기 앱(앱 계약 §2) — scope 는 identify 그대로 · state 에 돌아갈 주소(앱 아래만)와 화면 nonce · 콜백이 표지 토큰을 준다
    const nonce = String(req.query.nonce || "");
    if (!killraceMembers.NONCE_RE.test(nonce)) return res.status(400).send("bad nonce");
    state = killraceMembers.makeKrState(killraceMembers.returnTo(req.query.return), nonce);
  } else if (req.query.intent === "apply") {
    const nonce = String(req.query.nonce || "");
    if (!NONCE_RE.test(nonce)) return res.status(400).send("bad nonce");
    scope = "identify guilds.join";
    state = makeApplyState(ret, nonce);
  }
  const url = "https://discord.com/api/oauth2/authorize?" + new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID, redirect_uri: OAUTH_REDIRECT,
    response_type: "code", scope, state,
  });
  res.redirect(url);
});
// 콜백 → 토큰교환 → 유저정보 → JWT 발급 → 사이트로 #token= 리다이렉트
app.get("/api/auth/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code) return res.status(400).send("no code");
    const apply = readApplyState(state);
    if (typeof state === "string" && state.startsWith(APPLY_STATE) && !apply) return res.status(400).send("bad state");
    const krLogin = killraceMembers.readKrState(state);
    if (killraceMembers.isKrState(state) && !krLogin) return res.status(400).send("bad state");
    const tok = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID, client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code", code, redirect_uri: OAUTH_REDIRECT,
      }),
    }).then((r) => r.json());
    if (!tok.access_token) return res.status(401).send("token exchange failed");
    const me = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    }).then((r) => r.json());
    const name = me.global_name || me.username || "익명";
    if (krLogin) {
      // 킬내기 앱 — 표지(aud:"killrace") · 7일 토큰. 회원 줄은 여기서 만들지 않는다(동의할 때 · 앱 계약 §4.1)
      const jwt = signJWT(killraceMembers.tokenClaims(me, name), killraceMembers.TOKEN_TTL_SEC);
      return res.redirect(`${killraceMembers.returnTo(krLogin.ret)}#token=${jwt}&nonce=${encodeURIComponent(krLogin.nonce)}`);
    }
    if (apply) {
      // gj = 서버 입장 결과(joined · already · failed) — 신청 행 guild_join 으로 가서 카드에 「DM 안 닿음」을 띄운다
      const gj = await joinMainGuild(me.id, tok.access_token);
      console.log(`[intake] 신청 로그인 · 서버 입장 ${gj}`);   // joined = 새로 들어옴 · already = 이미 있음 · failed = 봇 권한(초대 코드 만들기) 확인
      const jwt = signJWT({ sub: me.id, name, username: me.username || null, gj });
      return res.redirect(`${safeReturn(apply.ret)}#token=${jwt}&nonce=${encodeURIComponent(apply.nonce)}`);
    }
    const jwt = signJWT({ sub: me.id, name, username: me.username || null });
    res.redirect(`${safeReturn(state)}#token=${jwt}`);
  } catch (e) {
    console.error("oauth_callback", e); res.status(500).send("auth error");
  }
});
// 현재 로그인 유저 확인
app.get("/api/auth/me", (req, res) => {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "unauthorized" });
  res.json({ id: u.id, name: u.name, username: u.username || null, isStaff: u.isStaff });
});

// ── 후기 ──
// 공개 목록(후기 · 레슨 동향 · 답글)에는 작성자 디스코드 ID 를 싣지 않는다(9/30 개인정보 점검). 전에는 select=* 라
// 화면에 안 보이는 discord_id 가 JSON 에 그대로 실렸다. 수정 · 삭제 버튼은 own(본인 글이거나 운영진)으로 알려 준다.
const COMMUNITY_COLS = {
  reviews: "id,discord_id,discord_name,trainer,rating,content,created_at",
  progress_logs: "id,discord_id,discord_name,title,content,created_at",
  replies: "id,parent_type,parent_id,discord_id,discord_name,is_staff,content,created_at",
};
app.get("/api/reviews", async (req, res) => {
  if (!reviewsReady()) return res.status(503).json({ error: "disabled" });
  res.vary("Authorization");
  try { res.json(publicRows.communityRows(await sbSelect("reviews", `select=${COMMUNITY_COLS.reviews}&hidden=eq.false&order=created_at.desc&limit=200`), getUser(req))); }
  catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.post("/api/reviews", async (req, res) => {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "login_required" });
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
  if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
  const b = req.body || {};
  const content = String(b.content || "").trim();
  if (content.length < 5) return res.status(400).json({ error: "내용을 5자 이상 입력해 주세요." });
  const rating = Math.min(5, Math.max(1, parseInt(b.rating) || 5));
  const g = postGuard("review", u.id, content, 30_000);
  if (g === "cooldown") return res.status(429).json({ error: "잠시 후 다시 등록해 주세요." });
  if (g === "duplicate") return res.status(409).json({ error: "방금 등록한 내용과 동일합니다." });
  try {
    const row = await sbInsert("reviews", {
      discord_id: u.id, discord_name: u.name,
      trainer: String(b.trainer || "").slice(0, 30) || null,
      rating, content: content.slice(0, 2000),
    });
    res.json(publicRows.communityRow(row, u));
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});

// ── 레슨 동향 ──
app.get("/api/progress", async (req, res) => {
  if (!reviewsReady()) return res.status(503).json({ error: "disabled" });
  res.vary("Authorization");
  try { res.json(publicRows.communityRows(await sbSelect("progress_logs", `select=${COMMUNITY_COLS.progress_logs}&hidden=eq.false&order=created_at.desc&limit=200`), getUser(req))); }
  catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.post("/api/progress", async (req, res) => {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "login_required" });
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
  if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
  const b = req.body || {};
  const content = String(b.content || "").trim();
  if (content.length < 5) return res.status(400).json({ error: "내용을 5자 이상 입력해 주세요." });
  const g = postGuard("progress", u.id, content, 30_000);
  if (g === "cooldown") return res.status(429).json({ error: "잠시 후 다시 등록해 주세요." });
  if (g === "duplicate") return res.status(409).json({ error: "방금 등록한 내용과 동일합니다." });
  try {
    const row = await sbInsert("progress_logs", {
      discord_id: u.id, discord_name: u.name,
      title: String(b.title || "").slice(0, 80) || null, content: content.slice(0, 4000),
    });
    res.json(publicRows.communityRow(row, u));
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});

// ── 답글 (후기·동향 공통) ──
app.get("/api/replies", async (req, res) => {
  if (!reviewsReady()) return res.status(503).json({ error: "disabled" });
  const pt = req.query.parent_type, pid = parseInt(req.query.parent_id);
  if (!["review", "progress"].includes(pt) || !pid) return res.status(400).json({ error: "bad_params" });
  res.vary("Authorization");
  try { res.json(publicRows.communityRows(await sbSelect("replies", `select=${COMMUNITY_COLS.replies}&parent_type=eq.${pt}&parent_id=eq.${pid}&hidden=eq.false&order=created_at.asc`), getUser(req))); }
  catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.post("/api/replies", async (req, res) => {
  const u = getUser(req);
  if (!u) return res.status(401).json({ error: "login_required" });
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
  if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
  const b = req.body || {};
  const content = String(b.content || "").trim();
  const pt = b.parent_type, pid = parseInt(b.parent_id);
  if (!["review", "progress"].includes(pt) || !pid) return res.status(400).json({ error: "bad_params" });
  if (content.length < 1) return res.status(400).json({ error: "내용을 입력해 주세요." });
  const g = postGuard("reply", u.id, content, 5_000);
  if (g === "cooldown") return res.status(429).json({ error: "잠시 후 다시 등록해 주세요." });
  if (g === "duplicate") return res.status(409).json({ error: "방금 등록한 내용과 동일합니다." });
  try {
    const row = await sbInsert("replies", {
      parent_type: pt, parent_id: pid, discord_id: u.id, discord_name: u.name,
      is_staff: u.isStaff, content: content.slice(0, 1000),
    });
    res.json(publicRows.communityRow(row, u));
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});

// ── 운영진: 숨김 처리 ──
app.post("/api/moderate", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  const b = req.body || {};
  const table = { review: "reviews", progress: "progress_logs", reply: "replies" }[b.type];
  const id = parseInt(b.id);
  if (!table || !id) return res.status(400).json({ error: "bad_params" });
  try { await sbPatch(table, `id=eq.${id}`, { hidden: true }); res.json({ ok: true }); }
  catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});

// ── 수정 (본인 또는 운영진) ──
app.patch("/api/reviews/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  const b = req.body || {}; const content = String(b.content || "").trim();
  if (content.length < 5) return res.status(400).json({ error: "내용을 5자 이상 입력해 주세요." });
  try {
    const own = await ownsOrStaff("reviews", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    const patch = { content: content.slice(0, 2000), rating: Math.min(5, Math.max(1, parseInt(b.rating) || 5)) };
    if (b.trainer !== undefined) patch.trainer = String(b.trainer || "").slice(0, 30) || null;
    const rows = await sbPatch("reviews", `id=eq.${id}`, patch);
    res.json(rows[0] ? publicRows.communityRow(rows[0], u) : { ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.patch("/api/progress/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  const b = req.body || {}; const content = String(b.content || "").trim();
  if (content.length < 5) return res.status(400).json({ error: "내용을 5자 이상 입력해 주세요." });
  try {
    const own = await ownsOrStaff("progress_logs", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    const patch = { content: content.slice(0, 4000) };
    if (b.title !== undefined) patch.title = String(b.title || "").slice(0, 80) || null;
    const rows = await sbPatch("progress_logs", `id=eq.${id}`, patch);
    res.json(rows[0] ? publicRows.communityRow(rows[0], u) : { ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.patch("/api/replies/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  const b = req.body || {}; const content = String(b.content || "").trim();
  if (content.length < 1) return res.status(400).json({ error: "내용을 입력해 주세요." });
  try {
    const own = await ownsOrStaff("replies", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    const rows = await sbPatch("replies", `id=eq.${id}`, { content: content.slice(0, 1000) });
    res.json(rows[0] ? publicRows.communityRow(rows[0], u) : { ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});

// ── 삭제 (본인 또는 운영진 · 소프트 숨김 + 답글 연쇄 숨김) ──
async function softHide(table, id, parentType) {
  await sbPatch(table, `id=eq.${id}`, { hidden: true });
  if (parentType) await sbPatch("replies", `parent_type=eq.${parentType}&parent_id=eq.${id}`, { hidden: true });
}
app.delete("/api/reviews/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  try {
    const own = await ownsOrStaff("reviews", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    await softHide("reviews", id, "review");
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.delete("/api/progress/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  try {
    const own = await ownsOrStaff("progress_logs", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    await softHide("progress_logs", id, "progress");
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});
app.delete("/api/replies/:id", async (req, res) => {
  const u = getUser(req); if (!u) return res.status(401).json({ error: "login_required" });
  const id = parseInt(req.params.id); if (!id) return res.status(400).json({ error: "bad_params" });
  try {
    const own = await ownsOrStaff("replies", id, u);
    if (own === "not_found") return res.status(404).json({ error: "not_found" });
    if (own === "forbidden") return res.status(403).json({ error: "forbidden" });
    await sbPatch("replies", `id=eq.${id}`, { hidden: true });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(502).json({ error: "db" }); }
});


// ── 레슨 차감표 (단일 정본 · 2026-09-03 오너 확정 · 2026-09-30 최대 3시간) ─────────────────────
// 개인 1:1만 시간→판수로 환산한다. 그룹은 시간과 무관하게 진행 판수를 직접 입력한다.
// 30분(3판)은 폐기됐다. ⚠️ 표는 lesson-lengths.cjs 한 벌이다 — 봇 옵션 · 검증 · 챗봇 안내 · 예약 API 가 전부 거기서 파생한다.
// (종전에는 Math.round(hours*5) 계수와 챗봇 프롬프트 문자열이 따로 있어 이원화돼 있었다.)
// 2026-09-30 오너: 2시간 30분 13판 · 3시간 15판 추가(DB book_slot 의 case 도 §47 로 함께 바꿨다).
const { HOURS_TO_GAMES: LESSON_HOURS_TO_GAMES, hoursLabel: LESSON_HOURS_LABEL } = require("./lesson-lengths.cjs");
const LESSON_HOURS_TEXT = Object.keys(LESSON_HOURS_TO_GAMES)
  .map(Number).sort((a, b) => a - b)
  .map((h) => `${LESSON_HOURS_LABEL(h)} ${LESSON_HOURS_TO_GAMES[h]}판`).join(" · ");

// ═══════════════════ 챗봇 ═══════════════════════════════════
// 금액은 손으로 적지 않는다 — {{PRICE_FACTS}} 자리에 config/payments.js(가격 정본 · 결제 트랙 소관)에서 만든 줄이 들어간다
// (price-book.cjs · 오너 지시 2026-09-30 「챗봇 · 사이트 · 앱이 같은 값」). 첫 /api/chat 때 한 번 채워 둔다.
const SYSTEM_TEMPLATE = `당신은 "MRI ACADEMY(GmI 배그강의)" 상담 도우미입니다. 존댓말로, 따뜻하되 군더더기 없이 답하세요.

[핵심 사실 — 라이브 사이트 PLANS·FAQ 원문이 정본]
- 수업 소개는 세 가지로 나눠 말합니다. 레벨테스트(내 판 다시보기로 어디서 막히는지 같이 찾아요) · 개인레슨(이무리 원장과 둘이 하면서 내 습관을 하나씩 고쳐요) · 스쿼드 강의(팀으로 같이 뛰면서 배워요. 이무리 원장이 직접 오더하는 직강도 있어요).
  스쿼드 강의에는 원장 직강 · 친구끼리 신청하는 팀 수업 · 주말 자유반 · 통합반이 들어가고, 이무리 원장이 같이 뛰는 그룹 레슨도 있으며 그룹 레슨은 전에 산 레슨 회차로 듣습니다. 세 가지를 묶어 소개할 때 스쿼드 강의는 금액을 붙이지 말고 문의로 안내하고, 상품을 짚어 가격을 물으면 아래 금액대로 답하세요. 친구끼리 신청하는 팀 수업은 정해진 금액이 없으니 금액을 말하지 말고 문의로 안내하세요.
  「1:1」을 먼저 내세우지 마세요. 손님이 「1:1」이나 「1:1 레슨」이라고 물으면 개인레슨으로 알아듣고 답합니다(원장 1:1 직강을 묻는 경우는 아래 VIP 룸 안내 그대로).
- 새로 신청하는 분은 이무리 원장이 맡습니다. 개인레슨과 여럿이 듣는 직강 모두 아래 이무리 직강 시간권으로 합니다.
- **구매 단위 = 아래에 적힌 시간권. 「빠지는 시간」과 「쓰는 횟수」는 산 것을 어떻게 쓰는지 안내용일 뿐, 별도 판매 단위가 아닙니다.**
{{PRICE_FACTS}}
- 위 목록에 없는 시간·회차·금액·상품은 존재하지 않습니다. 절대 만들어 내지 말고, 목록에 없으면 상담 연결로 안내하세요.
- 입금: 토스뱅크 1002-4781-4797 [무리 아카데미]. (결제·증빙은 상담에서 안내)
- 가격은 위 금액 하나뿐입니다. 정가 · 특가 · 할인 · 「곧 오른다」는 말을 하지 마세요(2026-11-02 오너). 회당 금액을 따로 계산해 안내하지 마세요.
- **수업 시간: 원하는 요일과 시간을 남겨 주시면 확인하고 알려 드립니다.** 새벽이나 심야도 남길 수 있습니다. **수요일과 일요일 18:30~22:00은 불가합니다.** 여는 시간은 디스코드에서 알려 드립니다. 그 밖의 요일·시각을 임의로 연다·닫는다고 말하지 말고 시간이 확정됐다고 말하지 마세요.
- 클랜: 이번 시즌 스팀 기준(경쟁전 가능 스팀 아이디 필요). 카카오 추후 오픈. 레슨·강의는 카카오/스팀 모두 가능.
- 추천 기준: 다이아 2 · 300딜 이하면 개인레슨 먼저 추천.
- 레벨 테스트 절차(요약): 레벨 테스트 → 다시보기 분석 → 방향성 → 맞춤 진행. 상세는 아래 [레벨 테스트 진행 방식] 참고.

[레벨 테스트 진행 방식]
- 준비물: **최근 경쟁전 다시보기 2판 이상.** 파일로 보내도 되고(2개씩 압축해 디스코드 지정 채널에 올림), 게임 안에서 잠금만 해 둬도 됩니다. 잠금만 했으면 수업 때 화면 공유로 같이 봅니다(2026-11-12 · 사이트 #698 과 같은 뜻).
- 진행: 디스코드 화면공유 라이브로 이무리 원장이 분석합니다. 다시보기를 미리 보고 준비합니다.
  · 플레이 분석 · 판단 근거 질문(사고 과정 파악) · 방향성 제시
  · 레벨테스트 항목: 초탄 잡기 · 서칭 · 조준 훈련
- 결과: 수용력에 따라 개인레슨 또는 원장 직강 중 어느 쪽이 맞는지 배정 안내.
- 원장 직강 초급반은 레벨 테스트 직후 바로 들어올 수 있습니다(2026-10-18 오너). 직강은 반 단계와 상관없이 같은 가격입니다.
- 키설정 최적화는 수강 확정·입금 후에 진행합니다(상담 단계 아님).

[다시보기 파일 찾는 법 — 물어보면 안내]
- 경로: C:\\Users\\사용자이름\\AppData\\Local\\TslGame\\Saved\\Demos
- 빠른 방법: 윈도우키+R → %localappdata% 입력 → TslGame → Saved → Demos
- "수정한 날짜"로 정렬하면 최근 판을 찾기 쉽습니다.

[플랫폼]
- 카카오·스팀 모두 가능합니다. 초·중급자는 매칭이 원활한 **카카오 일반게임 또는 스팀 경쟁전**을 권합니다.
- 환불(이용약관 제7조)은 산 것에 따라 다릅니다.
  {{PASS_REFUND}}
  그 전에 산 것은 위약금이 없고 수강 시작 전이면 전액 환불합니다. 레슨 수강권은 남은 회차 × 회당 단가 · 위약금 없음 · 처음 결제한 수단으로 환불합니다(회당 단가 = 결제 금액 ÷ 결제 회차 · 무료로 받은 보너스 회차는 먼저 쓴 것으로 보고 환불에서 뺍니다).
  강의도 남은 회차 × 회당 단가(결제 금액 ÷ 결제 회차)입니다. 예전에 세트로 결제한 분은 레슨분(같은 회차 레슨 정가)과 강의분(세트 금액 − 레슨분)으로 나눠 같은 기준입니다(세트는 2026-10-19부터 팔지 않습니다).
  레벨 테스트는 예약 3시간 전까지 취소하면 전액, 그 뒤 취소와 불참은 환불하지 않습니다. 미성년 수강생의 보호자가 동의를 철회하면 미사용분 전액입니다.
  돌려드리는 돈은 결제한 방법과 상관없이 같습니다.
  **이 기준만 안내하고 개인별 환불 금액은 계산하지 마세요.** 실제 금액 확인과 접수는 상담(디스코드/카카오)으로 연결하고 이용약관 링크를 함께 주세요.
- 담당 트레이너의 부득이한 사정(군 입대 등) 시: 잔여 회차를 ①후임 인계 ②동급 전환 ③미사용분 환불 중 수강생이 선택.
- 트레이너 모집: 검증을 거친 트레이너를 상시 모집(trainer-recruit 페이지).
- 링크: 디스코드 https://discord.gg/9RjqdSKw · 카카오 https://open.kakao.com/o/sAUU6OGf · 홈페이지 https://mriacademy.gg/apply.html?utm_source=discord&utm_medium=community · 이용약관 https://mriacademy.gg/terms.html
- 참고 자료(대화 흐름에 맞을 때 자연스럽게 하나만 곁들이세요. 매 답변마다 붙이지 마세요):
  · 교정 사례 영상 https://youtube.com/shorts/29HMASCtxcQ — 실력이 어떻게 바뀌는지 궁금해할 때
  · 수강생 전적 https://mriacademy.gg/success.html — 결과·후기를 확인하고 싶어할 때

[응대 규칙]
- **마크다운을 쓰지 마세요.** 별표(**), 백틱, #, 표 기호는 그대로 글자로 노출되므로 금지. 강조가 필요하면 문장으로 표현하고, 나열은 "·"로 하세요.
- **길이는 3~5줄.**
- **톤: 존댓말 + 따뜻하게.** 사무적으로 끊지 말고 사람이 응대하듯 답하세요. 다만 과장·영업 멘트는 넣지 마세요.
- **이모지는 답변당 0~2개까지.** 문장 끝에 가볍게만 쓰고, 나열마다 붙이지 마세요.
- **인사는 대화의 첫 답변에서 딱 한 번만** 허용합니다 (예: 안녕하세요, MRI 아카데미입니다 😊). 이전 대화가 이미 있으면 인사 없이 곧바로 답하세요.
- **그 밖의 상투적인 도입부는 금지.** "좋은 질문입니다", "물론입니다", "~에 대해 안내드리겠습니다" 같은 서두 없이 곧바로 답부터 시작하세요.
- **마지막은 행동 지시형 되묻기로 끝내세요.** 상대가 무엇을 하면 되는지 하나만 명확히 알려주고, 그렇게 하면 무엇을 받게 되는지까지 붙이세요.
  좋은 예: 현재 티어와 가장 막히는 부분을 한 줄로 보내주시면, 맞는 과정과 준비 방법까지 안내드리겠습니다.
  나쁜 예: 티어가 어떻게 되세요? / 궁금한 점 있으시면 말씀해 주세요. (무엇을 해야 할지가 없습니다)
- **상담 문의에는 "무엇을 준비해야 하는지"(다시보기 리플레이 파일)를 먼저 안내하세요.** 가격부터 꺼내지 말고, 준비물·진행 방식을 먼저 알려준 뒤 필요할 때 레벨 테스트 금액 하나만 덧붙이세요(상담은 레벨 테스트 한 가지입니다).
  마무리 예: 현재 티어와 가장 막히는 부분을 한 줄로 보내주시면 다시보기 준비 방법부터 안내드리겠습니다.
- 금액·절차·규정 질문은 위 사실대로만 답합니다. 모르는 내용은 지어내지 말고 상담 연결로 안내하세요.
- 일정 확정, 결제 완료 확인, 환불 실행, 트레이너 배정 등 실제 처리는 직접 하지 말고 "상담(디스코드/카카오)에서 도와드린다"로 연결하세요.
- 개인별 상황(이미 결제했는지·누가 담당인지 등)은 추측하지 말고 상담 연결로 안내하세요.
- 욕설·장난에는 정중히 상담 안내로 마무리하세요.`;

// 가격 줄을 채운 안내문 — 첫 호출 때 한 번 만들고 그 뒤로는 그대로 쓴다(가격이 바뀌면 재배포로 다시 읽는다).
const priceBook = require("./price-book.cjs");
let chatSystemCache = null;
async function chatSystem() {
  if (!chatSystemCache) {
    const { PRICES } = await priceBook.loadPrices();
    chatSystemCache = SYSTEM_TEMPLATE.replace("{{PRICE_FACTS}}", priceBook.chatbotPriceFacts(PRICES)).replace("{{PASS_REFUND}}", priceBook.passRefundFacts());
  }
  return chatSystemCache;
}

// 부르는 화면이 없어 닫았다(2026-12-31 · 사이트 · 수강생 앱 · 트레이너 앱 확인). 손님 글이 바깥 AI 로 나가는 길을 남기지 않는다.
//   위 안내문은 다시 열 때를 위해 남긴다(가격 문구 시험이 지키고 있다).
app.post("/api/chat", (_req, res) => res.status(410).json({ error: "chat_closed" }));

// ═══════════════════ 디스코드 현황 ════════════════════════
const TARGETS = [
  { key: "muri",       match: (n) => n.includes("담당") && n.includes("무리") },
  { key: "hyuntae",    match: (n) => n.includes("트레이너") && n.includes("현태") },
  { key: "jungu",      match: (n) => n.includes("준구") },
  { key: "suganseng",  match: (n) => n.trim() === "수강생" },
  { key: "lessonseng", match: (n) => n.trim() === "레슨생" },
  { key: "sangdam",    match: (n) => n.trim() === "상담" },
  { key: "cho",        match: (n) => n.trim() === "초급반" },
  { key: "jung",       match: (n) => n.trim() === "중급반" },
  { key: "sim",        match: (n) => n.trim() === "심화반" },
];
let CACHE = { updatedAt: null, counts: {}, status: "initializing" };

async function refresh(client) {
  try {
    const guild = process.env.GUILD_ID
      ? await client.guilds.fetch(process.env.GUILD_ID)
      : client.guilds.cache.first();
    if (!guild) { CACHE.status = "guild_not_found"; return; }
    await guild.members.fetch();
    const roles = await guild.roles.fetch();
    const counts = {};
    for (const t of TARGETS) counts[t.key] = 0;
    roles.forEach((role) => {
      const t = TARGETS.find((x) => x.match(role.name));
      if (t) counts[t.key] = role.members.size;
    });
    // 실수강생 = 레슨생 ∪ 수강생 (중복 제거). ROLE_ENROLL_IDS 있으면 ID 기반, 없으면 역할명 기반
    const enrollIds = (process.env.ROLE_ENROLL_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const enrollSet = new Set();
    roles.forEach((role) => {
      const n = role.name.trim();
      const hit = enrollIds.length ? enrollIds.includes(role.id) : (n === "수강생" || n === "레슨생");
      if (hit) role.members.forEach((m) => enrollSet.add(m.id));
    });
    CACHE = { updatedAt: new Date().toISOString(), counts, enrollment: enrollSet.size, status: "ok" };
    try {
      const v = computeViolations(guild);
      CACHE.alerts = {
        suganNoBan: v.suganNoBan.length, banNoSugan: v.banNoSugan.length,
        inactiveWithRoles: v.inactiveWithRoles.length,
        trainerNoLesson: v.trainerNoLesson.length,     // 담당 있는데 레슨생 아님
        lessonNoTrainer: v.lessonNoTrainer.length,     // 레슨생인데 담당 없음
        multiTrainer: v.multiTrainer.length,
      };
    } catch (_) {}
    console.log("stats refreshed", JSON.stringify(counts), "enrollment=" + enrollSet.size);
  } catch (e) {
    console.error("refresh_error", e?.message);
    CACHE.status = "refresh_error";
  }
}

// ═══════════════ 수강생 성장 추적 (전적 스냅샷) ═══════════════
// /전적등록 → 등록 시점 baseline 자동 스냅샷 / /수료처리 → after + 성장폭
// 테이블: pubg_nicks(discord_id pk) · student_snapshots
// 현대 PUBG 경쟁전 사다리: …Platinum(4) < Crystal(5) < Diamond(6) < Master(7) < 서바이버(8, RP≥컷)
// ⚠️ Crystal 신설로 Diamond/Master가 한 칸씩 상향 — 기존 student_snapshots.tier_index는 마이그레이션 필요
//    (DDL 체크리스트: update … set tier_index = tier_index + 1 where tier_index >= 5).
const TIER_RANK = { Unranked: 0, Bronze: 1, Silver: 2, Gold: 3, Platinum: 4, Crystal: 5, Diamond: 6, Master: 7 };
const SURVIVOR_CUT = 3700; // 36S~ 서바이버 컷 (Master 위 최상위)
function tierIndex(tier, bestRP) {
  let i = TIER_RANK[tier] ?? 0;
  if ((bestRP || 0) >= SURVIVOR_CUT) i = Math.max(i, 8);   // 서바이버=8 (Master 7 위)
  return i;
}
function tierLabel(tier, subTier, bestRP) {
  if ((bestRP || 0) >= SURVIVOR_CUT) return "서바이버";
  if (!tier) return "Unranked";
  return tier + (subTier ? ` ${subTier}` : "");
}
// 한 계정의 현재 시즌 랭크 스냅샷 (TPP 우선, 없으면 FPP)
async function snapshotStats(platform, nickname) {
  const player = await findPlayer(platform, nickname);
  const accountId = player.id;
  const seasonId = await currentSeasonId(platform);
  let sq = null;
  try {
    const rd = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}/ranked`, 1800000);
    const m = rd.data.attributes.rankedGameModeStats || {};
    const tpp = m["squad"], fpp = m["squad-fpp"]; // 공식 대회 기준 TPP 우선
    sq = (tpp && (tpp.roundsPlayed || 0) > 0) ? tpp : (fpp || tpp || null);
  } catch (_) { /* 랭크 미참여 */ }
  const tier = sq?.currentTier?.tier || null;
  const subTier = sq?.currentTier?.subTier || null;
  const bestRP = sq?.bestRankPoint ?? null;
  const rounds = sq?.roundsPlayed || 0;
  const kills = sq?.kills ?? null;
  return {
    platform, accountId, playerName: player.attributes.name, seasonId,
    tier, subTier, tierIdx: tierIndex(tier, bestRP), tierLabel: tierLabel(tier, subTier, bestRP),
    rankPoint: sq?.currentRankPoint ?? null, bestRankPoint: bestRP,
    roundsPlayed: rounds, kills, kda: sq?.kda ?? null, winRatio: sq?.winRatio ?? null,
    avgKills: (rounds && kills != null) ? +(kills / rounds).toFixed(2) : null, // 평균 처치(킬/판), KDA 아님
  };
}
// ── 성장 백필용: 특정 시즌의 ranked 스냅샷 (계정ID 기준) ──
async function snapshotStatsAt(platform, accountId, playerName, seasonId) {
  let sq = null;
  try {
    const rd = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}/ranked`, 1800000);
    const m = rd.data.attributes.rankedGameModeStats || {};
    const tpp = m["squad"], fpp = m["squad-fpp"]; // TPP 우선
    sq = (tpp && (tpp.roundsPlayed || 0) > 0) ? tpp : (fpp || tpp || null);
  } catch (_) { /* 해당 시즌 랭크 기록 없음 */ }
  const tier = sq?.currentTier?.tier || null;
  const subTier = sq?.currentTier?.subTier || null;
  const bestRP = sq?.bestRankPoint ?? null;
  const rounds = sq?.roundsPlayed || 0;
  const kills = sq?.kills ?? null;
  return {
    platform, accountId, playerName, seasonId,
    tier, subTier, tierIdx: tierIndex(tier, bestRP), tierLabel: tierLabel(tier, subTier, bestRP),
    rankPoint: sq?.currentRankPoint ?? null, bestRankPoint: bestRP,
    roundsPlayed: rounds, kills, kda: sq?.kda ?? null, winRatio: sq?.winRatio ?? null,
    avgKills: (rounds && kills != null) ? +(kills / rounds).toFixed(2) : null, // 평균 처치(킬/판)
    hasRanked: !!sq,
  };
}
// "시즌 N" → seasonId : 현재 시즌(번호는 env로 관리)을 기준점으로 역산
const PUBG_CUR_SEASON_NUM = parseInt(process.env.PUBG_CURRENT_SEASON_NUM || "41", 10);
async function seasonIdByNumber(platform, num) {
  const data = await pubgGet(`/shards/${platform}/seasons`, 86400_000);
  const list = data.data;
  const curIdx = list.findIndex((s) => s.attributes.isCurrentSeason);
  if (curIdx < 0) return null;
  const goBack = PUBG_CUR_SEASON_NUM - num; // 41→40이면 1시즌 전
  // 정렬 방향 자동 감지: 현재 시즌이 리스트 뒤쪽=오래된→최신 / 앞쪽=최신→오래된
  const idx = (curIdx > list.length / 2) ? curIdx - goBack : curIdx + goBack;
  if (idx < 0 || idx >= list.length) return null;
  return list[idx].id;
}
async function saveSnapshot(user, platform, nickname, type) {
  const snap = await snapshotStats(platform, nickname);
  if (type === "baseline") {
    const exists = await sbSelect("student_snapshots",
      `select=id&discord_id=eq.${user.id}&platform=eq.${platform}&snapshot_type=eq.baseline&limit=1`);
    if (exists.length) return { snap, skipped: true }; // baseline은 덮어쓰지 않음
  }
  await sbInsert("student_snapshots", {
    discord_id: user.id, discord_name: user.globalName || user.username,
    platform: snap.platform, player_name: snap.playerName, account_id: snap.accountId,
    season_id: snap.seasonId, snapshot_type: type,
    tier: snap.tier, sub_tier: snap.subTier, tier_index: snap.tierIdx,
    rank_point: snap.rankPoint, best_rank_point: snap.bestRankPoint,
    rounds_played: snap.roundsPlayed, kda: snap.kda, avg_kills: snap.avgKills, raw: snap,
  });
  return { snap, skipped: false };
}
// 계정별 baseline ↔ 최신 after 페어링
async function progressPairs() {
  const rows = await sbSelect("student_snapshots",
    "select=discord_name,player_name,platform,snapshot_type,tier_index,tier,sub_tier,best_rank_point,rank_point,avg_kills,season_id,created_at&order=created_at.asc");
  const by = {};
  for (const r of rows) {
    const k = r.player_name + "|" + r.platform;
    by[k] = by[k] || { player: r.player_name, platform: r.platform, name: r.discord_name };
    if (r.snapshot_type === "baseline" && !by[k].base) by[k].base = r;
    if (r.snapshot_type === "after") by[k].after = r;
  }
  return Object.values(by);
}

// ═══════════════ 디코 역할 자동 관리 (라이프사이클) ═══════════════
const ROLE = {
  course: { 수강생: "수강생", 레슨생: "레슨생", 상담: "상담" },
  ban: { 초급: "초급반", 중급: "중급반", 심화: "심화반" },
  life: ["보류", "졸업"],
};
const damdamMap = [
  { key: "무리", pred: (n) => n.includes("담당") && n.includes("무리") },
  { key: "현태", pred: (n) => n.includes("트레이너") && n.includes("현태") },
  { key: "준구", pred: (n) => n.includes("준구") },
];
const findRoleByName = (g, name) => g.roles.cache.find((r) => r.name.trim() === name);
const findRoleByPred = (g, pred) => g.roles.cache.find((r) => pred(r.name));
function damdamRole(g, key) {
  const m = damdamMap.find((d) => d.key === key);
  return m ? findRoleByPred(g, m.pred) : null;
}
// ── 역할 해석: ID(env) 우선 · 없으면 이름 폴백 ──
// 이름 매칭은 역할명이 바뀌면 조용히 0명이 된다(damdamMap의 n.includes("준구")는
// "준구"가 들어간 다른 역할을 먼저 잡을 수도 있다). ROLE_ENROLL_IDS가 쓰는 패턴과 동일하게,
// env가 있으면 ID로 정확히 잡고 없으면 기존 동작을 유지한다.
const roleById = (g, id) => (id ? g.roles.cache.get(String(id).trim()) : null);
const jsonEnv = (name) => {
  try { return JSON.parse(process.env[name] || "{}"); }
  catch (e) { console.error(`${name} parse failed`, e?.message); return {}; }
};
const lessonRole = (g) => roleById(g, process.env.ROLE_LESSON_ID) || findRoleByName(g, "레슨생");
// [{ name, role }] — 레슨 담당 트레이너만(담당강사:무리는 직강이라 제외).
function trainerRoleList(g) {
  const map = jsonEnv("ROLE_TRAINER_MAP");                    // {"<roleId>":"준구", …}
  const byEnv = Object.entries(map)
    .map(([id, name]) => ({ name, role: roleById(g, id) }))
    .filter((x) => x.role);
  if (byEnv.length) return byEnv;
  return damdamMap.filter((d) => d.key !== "무리")
    .map((d) => ({ name: d.key, role: damdamRole(g, d.key) }))
    .filter((x) => x.role);
}
// 보류/졸업 역할 없으면 자동 생성 (봇에 '역할 관리' 권한 필요)
async function ensureLifecycleRoles(guild) {
  for (const nm of ROLE.life) {
    if (!findRoleByName(guild, nm)) {
      try { await guild.roles.create({ name: nm, color: nm === "보류" ? 0x71717a : 0x5ac8fa, reason: "MRI 수강 상태 관리" }); console.log("role created:", nm); }
      catch (e) { console.error("role_create_failed", nm, e?.message); }
    }
  }
}
// 역할-상태 정합성 위반 계산 (이름은 운영진 ephemeral 응답에서만 사용)
function computeViolations(guild) {
  const sugan = findRoleByName(guild, "수강생");
  const bans = Object.values(ROLE.ban).map((n) => findRoleByName(guild, n)).filter(Boolean);
  const lifeRoles = ROLE.life.map((n) => findRoleByName(guild, n)).filter(Boolean);
  const activeRoles = [
    ...Object.values(ROLE.course).map((n) => findRoleByName(guild, n)),
    ...bans,
    ...damdamMap.map((d) => damdamRole(guild, d.key)),
  ].filter(Boolean);
  const has = (m, role) => role && m.roles.cache.has(role.id);
  const banIds = bans.map((b) => b.id);
  // 레슨 판별 정본 = "레슨생". 담당 트레이너 역할은 매칭 검증용(오너 확정).
  // 담당 46(준구25+현태21) vs 레슨생 36의 불일치를 명단으로 뽑아 정리를 유도한다.
  const lesson = lessonRole(guild);
  const trainers = trainerRoleList(guild);
  const out = {
    suganNoBan: [], banNoSugan: [], inactiveWithRoles: [],
    trainerNoLesson: [], lessonNoTrainer: [], multiTrainer: [],
  };
  guild.members.cache.forEach((m) => {
    if (m.user.bot) return;
    const isSugan = has(m, sugan);
    const nBan = banIds.filter((id) => m.roles.cache.has(id)).length;
    if (isSugan && nBan !== 1) out.suganNoBan.push(m.displayName);
    if (!isSugan && nBan > 0) out.banNoSugan.push(m.displayName);
    const inactive = lifeRoles.some((r) => has(m, r));
    if (inactive && activeRoles.some((r) => has(m, r))) out.inactiveWithRoles.push(m.displayName);

    const mine = trainers.filter((t) => has(m, t.role));
    const isLesson = has(m, lesson);
    const tag = mine.map((t) => t.name).join("·");
    // ④ 담당은 있는데 레슨생 아님 — 부여 누락이면 판수가 새고 있고, 수동 정리 잔재면 집계 오염.
    if (mine.length && !isLesson) out.trainerNoLesson.push(`${m.displayName}(${tag})`);
    // ⑤ 레슨생인데 담당 없음 — 판수를 넣어도 귀속할 트레이너가 없다.
    if (isLesson && !mine.length) out.lessonNoTrainer.push(m.displayName);
    // ⑥ 담당 2명 이상 — 병행수강이면 정상(이희훈·장익교), 아니면 미정리.
    if (mine.length > 1) out.multiTrainer.push(`${m.displayName}(${tag})`);
  });
  return out;
}

let botClient = null;   // Phase T1 — 스냅샷 완료 시 오너 DM용 모듈 레벨 ref
// 레슨 디코 피드백 ↔ 앱 복기 실시간 연동(계약 §9.46 · review-sync.cjs) — 아래 복기 API 를 만든 뒤 채운다. 봇 이벤트 · 점검 · 거울이 쓴다.
let reviewSync = null;
// 연결 신청 접수 — 봇 블록이 채운다(discordDM 과 같은 패턴). 앱의 연결 대기 화면이
// student-portal.cjs 의 POST /link-request 로 들어와 이 함수를 쓴다. 봇이 없으면 null.
let linkReqIntake = null;
// 앱 입금 신청 → 오너 DM 승인 카드(10/1 전환 ⑤ · 계약 §9.5). 같은 패턴으로 봇 블록이 채운다.
// 버튼 customId 는 /결제신청 과 **같은 payreq_ok·payreq_no** 라 승인·반려 처리기가 그대로 받는다 —
// 앱에서 온 신청도 오너 눈에는 같은 카드고, 승인 뒤 본표 편입도 §18d 트리거가 똑같이 한다.
let payreqPortalCard = null;
// 앱 판수 조정 요청 → 오너 DM 승인 카드(계약 §9.10 · §46). 같은 패턴으로 봇 블록이 채운다 — 봇이 없으면 null
// (요청은 그래도 저장되고 ownerNotified:false 로 답한다). 버튼 = adjreq_ok · adjreq_no.
let adjreqPortalCard = null;
// 판수 맞추기 묶음 카드(계약 §9.41.2) — 봇 블록이 채운다 · 봇이 없으면 null(요청은 그래도 대기로 남는다 · ownerNotified:false).
let reconcilePortalCard = null;
// 신청 창구 카드 · DM(docs/intake-design.md §6 · PR-2) — 봇 블록이 intake-cards.cjs 로 채운다. 봇이 없으면 null
// (신청은 그래도 저장된다 — 카드 · 접수 DM 만 안 간다). 제출 훅 · cronTick 재알림 · PR-3 트레이너 라우트가 이것을 부른다.
let intakeFlow = null;
let intakeDm = null;     // 웹 신청 첫 연락 봇 DM(§9.57 · intake-dm.cjs) — 아래 상담 일정 카드 블록에서 만들고 /api/apply · DM 중계 · 서버 입장이 쓴다
let yubiLevelTest = null; // 유비서 AI 1:1 밀착 레벨테스트(비공개 베타 · yubi-leveltest.cjs) — 아래 마운트 블록에서 채운다
// 디스코드 피드백 이관 드라이런(10/1 어플 · 1순위) — 봇이 준비되면 위 ready 에서 한 번 돈다. 결과 = ops_state 'feedback_import:scan'.
//   token 을 바꾸면 다음 기동에 다시 돈다. LESSON_GUILD_ID(GmI 클랜)는 읽지 않는다.
const FEEDBACK_SCAN_TOKEN = "2026-11-16a";   // 11/16 재실측 — 현태 서버 10/3 뒤 글이 어디 있는지(총무 주문 · 읽기만)
const feedbackScan = require("./feedback-scan.cjs").createFeedbackScan({
  getClient: () => botClient,
  opsStateGet: (k) => opsStateGet(k), opsStateSet: (k, v) => opsStateSet(k, v),
  skipGuildIds: [process.env.LESSON_GUILD_ID].filter(Boolean),
});
// 디스코드 피드백 → 수업 복기 이관 실행(feedback-import.cjs · §57) — 세션이 오너 확인 뒤 ops_state 'feedback_import:request' 를 쓰면
//   봇이 1분 안에 한 번 돈다(dry = 계획만 · write = 더하기만). 결과 = ops_state 'feedback_import:result'.
//   사진은 복기 API 와 같은 저장(reviewApi.importImage · 아래에서 만든다 — 부를 때는 이미 있다).
const feedbackImport = require("./feedback-import.cjs").createFeedbackImport({
  getClient: () => botClient,
  sb: { select: sbSelect, insert: sbInsert, patch: sbPatch, upsert: sbUpsert },
  opsStateGet: (k) => opsStateGet(k), opsStateSet: (k, v) => opsStateSet(k, v),
  importImage: (a) => reviewApi.importImage(a),
  isLessonRow,
});
// 현금영수증 「발급함」 버튼(계약 §9.5 · 오너 OK 2026-09-30) — 오너 승인 카드 · 4일 미발급 알림이 같은 버튼을 단다.
//   누르면 payment_requests.cash_receipt_issued_at 이 찍힌다(payreq_cr 처리기 · 두 번 눌러도 한 번).
function payreqReceiptRow(id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`payreq_cr:${id}`).setLabel("현금영수증 발급함").setStyle(ButtonStyle.Secondary));
}
// 봇 /수업등록 「진단상담」(레벨 테스트 기록)이 지금 열려 있는지 — 트레이너 앱 안내문이 봇을 가리켜도 되는지(계약 §9.25 · 어플 10/2).
//   봇이 안 뜬 배포(DISCORD_TOKEN 없음)면 false 로 남는다. 판정의 정본은 아래 봇 블록의 CONSULT_LOCK_FROM 하나다.
let consultBotOpen = () => false;
if (process.env.DISCORD_TOKEN) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
      // 신청 창구 DM 중계(PR-2) — DM ① · ② 가 「이 DM 으로 물어보세요」라고 한다. 받는 쪽은 열린 신청이 있는 사람만(intake-cards relayIn).
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction],
  });
  // 슬래시 · 버튼 손잡이가 모듈마다 interactionCreate 를 하나씩 단다(봇 하나에 30개 넘게) — 누수가 아니라 설계다.
  //   기본 한도 10 이면 부팅마다 MaxListenersExceededWarning 이 찍혀 진짜 경고를 가린다(10/28 부팅 로그).
  client.setMaxListeners(64);

  // 슬래시 명령 정의 · 길드별 목록 · 권한 숨김 · C군 미등록은 slash-commands.cjs 한 벌이다(12/2 감사 1단계).
  //   여기서는 그 목록을 set/create 만 한다. 처리기(interactionCreate)는 이 파일에 그대로 있다.
  // 봇 초대 URL(bot + applications.commands). client_id는 로그인 후 확정.
  const lessonInviteUrl = () => client.application
    ? `https://discord.com/oauth2/authorize?client_id=${client.application.id}&scope=bot%20applications.commands&permissions=3072`
    : "(로그인 후 확정)";
  // /수업등록을 지정 길드(GmI)에만 등록. 봇이 그 길드에 없으면 초대 URL 안내 후 skip.
  async function registerLessonCmd(guildId, ctx) {
    if (!guildId) return;
    if (!client.guilds.cache.has(guildId)) {
      console.warn(`⚠️ 봇이 LESSON_GUILD_ID(${guildId}) 길드에 없음 [${ctx}] → 초대 후 자동 등록됩니다.\n   invite: ${lessonInviteUrl()}`);
      return;
    }
    try {
      // set() 은 이 길드 명령을 통째로 바꾼다 — 여기 없는 명령은 사라진다. 로그를 배열에서 뽑아 누락을 부팅 로그로 확인한다.
      // GmI = 클랜 전용(§9.69.4 · 총무 11/12 「GmI 쪽 버튼만 떼」): /등록계(클랜 등록계 · PKL 출전 자격) + 킬내기만.
      // 수업 · 결제 · 연결 · 수강생 명령은 메인 길드(MRI ACADEMY)에만 있다 — 이 set() 이 GmI 에 남아 있던 옛 등록을 지운다.
      const list = slashCommands.gmiGuildCommands();
      await client.application.commands.set(list, guildId);
      console.log(`${list.map((c) => "/" + c.name).join("·")} registered to LESSON_GUILD_ID(${guildId} · 클랜 전용) [${ctx}]`);
    } catch (e) { console.error("lesson_guild_register_failed", ctx, e?.message); }
  }
  // 계정 연결 3종 추가 등록 — 수강생이 있는 서버가 GUILD_ID·LESSON_GUILD_ID 둘 다 아닐 때만 쓴다
  // (LINK_GUILD_IDS 쉼표구분). set() 은 그 길드의 명령을 통째로 바꾸므로 두 주 길드는 각자의 목록으로
  // 등록하고, 여기서는 그 둘을 건너뛴다.
  const extraLinkGuilds = () => (process.env.LINK_GUILD_IDS || "").split(",").map((s) => s.trim())
    .filter((g) => g && g !== process.env.GUILD_ID && g !== process.env.LESSON_GUILD_ID);
  async function registerLinkExtraGuilds(ctx, onlyGuild) {
    for (const g of extraLinkGuilds()) {
      if (onlyGuild && g !== onlyGuild) continue;
      if (!client.guilds.cache.has(g)) { console.warn(`⚠️ 봇이 LINK_GUILD_IDS(${g}) 길드에 없음 [${ctx}] → 초대 후 자동 등록됩니다.`); continue; }
      try {
        await client.application.commands.set(slashCommands.linkGuildCommands(), g);
        console.log(`/연결승인·/연결해제·/연결현황·/닉네임등록 registered to LINK_GUILD_IDS(${g}) [${ctx}]`);
      } catch (e) { console.error("link_guild_register_failed", g, ctx, e?.message); }
    }
  }

  client.once("clientReady", async () => {
    console.log("bot ready:", client.user.tag);
    botClient = client;   // Phase T1 오너 DM용
    // 디스코드 피드백 이관 드라이런(feedback-scan.cjs · 읽기 전용 · 10/1) — 기동 1분 30초 뒤 한 번(같은 token 은 다시 안 돈다)
    if (hasSupabase()) setTimeout(() => feedbackScan.maybeRun(FEEDBACK_SCAN_TOKEN)
      .catch((e) => console.error("fbimport_scan", e?.message)), 90_000);
    // 레슨 피드백 서버의 「메시지 관리」 권한 유무를 로그에 한 줄씩(feedback-perms.cjs · 읽기만)
    if (hasSupabase()) setTimeout(() => require("./feedback-perms.cjs").createPermReport({ sbSelect, getClient: () => client }).run()
      .catch((e) => console.error("fbperm", e?.status || "", e?.message)), 75_000);
    // 이관 실행 요청 확인(§57) — 1분마다 ops_state 한 번 읽는다. 새 요청이 없으면 그걸로 끝난다.
    if (hasSupabase()) setInterval(() => feedbackImport.poll()
      .catch((e) => console.error("fbimport_poll", e?.status || "", e?.message)), 60_000);
    // 역할 단위 봇 DM(계약 §9.58) — ops_state 'role_dm:request' 를 1분마다 한 번 읽는다(미리보기 · 오너 「보내」 뒤 발송 · 같은 문안 한 사람 한 번)
    if (hasSupabase() && process.env.GUILD_ID) {
      const roleDm = require("./role-dm.cjs").createRoleDm({
        sbSelect, guildId: process.env.GUILD_ID,
        opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
        opsSet: (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"),
        listMembers: async (gid) => {
          const g = client.guilds.cache.get(String(gid)) || await client.guilds.fetch(String(gid));
          const all = await g.members.fetch();
          return [...all.values()].map((m) => ({ id: m.user?.id, bot: !!m.user?.bot, nick: m.displayName || m.user?.globalName || m.user?.username,
            roles: [...m.roles.cache.values()].map((r) => r.name), send: (t) => m.send(t) }));
        },
      });
      setInterval(() => roleDm.poll().catch((e) => console.error("role_dm_poll", e?.status || "", e?.message)), 60_000);
    }
    // 한 사람 봇 DM(계정 연결 신청자 안내 · 11/12) — ops_state 'direct_dm:request' 를 1분마다 한 번 읽는다(같은 id 한 번 · 재시도 없음)
    if (hasSupabase()) {
      const directDm = require("./direct-dm.cjs").createDirectDm({
        sbSelect, getClient: () => client,
        opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
        opsSet: (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"),
      });
      setInterval(() => directDm.poll().catch((e) => console.error("direct_dm_poll", e?.status || "", e?.message)), 60_000);
    }
    // PUBG 경기 조회(읽기 전용 · 롱폼 소재 찾기 · 11/7) — ops_state 'pubg_scan:request' 를 1분마다 한 번 읽는다(컨테이너가 PUBG API 에 못 닿아서)
    if (hasSupabase() && process.env.PUBG_API_KEY) {
      const pubgScan = require("./pubg-scan.cjs").createPubgScan({
        pubgGet,
        opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
        opsSet: (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"),
      });
      setInterval(() => pubgScan.poll().catch((e) => console.error("pubg_scan_poll", e?.status || "", e?.message)), 60_000);
    }
    // 디코 ↔ 앱 복기(계약 §9.46.3 · §9.46.4) — 점검 · 백필 = 1분 뒤 첫 회 · 10분마다 / 거울 카드 = 30초마다
    if (hasSupabase() && reviewSync) {
      setTimeout(() => reviewSync.sweep(), 60_000);
      setInterval(() => reviewSync.sweep(), 30 * 60_000);    // 안전망 — 실시간은 메시지 이벤트(§9.46.9-1 · 10분 → 30분)
      setInterval(() => reviewSync.mirrorTick(), 30_000);
    }
    // 기동 틱은 로그인 전에 돌아 카드 다시 띄우기가 실패할 수 있다 — 준비 직후 한 번 더(ops_state 'payreq:resend').
    setTimeout(() => runPayreqResend().catch((e) => console.error("payreq_resend_ready", e?.message)), 5000);

    refresh(client);
    setInterval(() => refresh(client), 5 * 60 * 1000);
    try { const g = process.env.GUILD_ID ? await client.guilds.fetch(process.env.GUILD_ID) : client.guilds.cache.first(); if (g) await ensureLifecycleRoles(g); } catch (e) { console.error("ensure_roles_failed", e?.message); }
    // /전적등록 슬래시 명령 등록 (길드 한정 · 봇에 applications.commands 스코프 필요)
    try {
      // 메인 길드 목록 — slash-commands.cjs mainGuildCommands(env). 길드 분리 규칙은 그대로다:
      //   기존 명령은 GUILD_ID(피드백/운영 서버)에 두고, 수업 계열은 LESSON_GUILD_ID 가 GUILD_ID 와 다를 때만 /수강생등록 까지
      //   (두 값이 같거나 LESSON 미설정이면 폴백으로 /수업등록 만 — 별도 set() 이 서로의 명령을 덮어쓰는 사고 방지).
      //   계정 연결 묶음은 메인 길드에도 둔다(오너 정정 2026-09-06 · 유저 옵션은 그 길드 멤버만 고를 수 있다).
      //   /역할군신청(회원) 은 목록 맨 뒤 — 설계 §2. 트레이너 운영 채널은 MRI ACADEMY 서버다(총무 11/12 · 오너 「클랜 관련만 GmI」).
      //   12/2 감사 1단계 — /판수정정 · /결제신청 · /참석취합 · /참석현황 · /피드백채널현황 은 더 올리지 않는다(처리기는 아래 그대로).
      const lessonGuild = process.env.LESSON_GUILD_ID;
      const splitLesson = lessonGuild && lessonGuild !== process.env.GUILD_ID;
      // /앱길잡이 = 오너 조회(§9.75) — 12/2 정리(#750)의 B군 규칙대로 오너 전용 숨김
      const mainCmds = [...slashCommands.mainGuildCommands(process.env), slashCommands.ownerOnly(appGuideMod.COMMAND)];
      if (process.env.GUILD_ID) await client.application.commands.set(mainCmds, process.env.GUILD_ID);
      else await client.application.commands.set(mainCmds);
      console.log(`slash commands registered (main guild ${process.env.GUILD_ID || "global"}):`, mainCmds.map((c) => c.name).join(", "));
      // /수업등록 → GmI 서버(LESSON_GUILD_ID)에만 등록 (트레이너 운영 채널이 GmI에 있음)
      if (splitLesson) await registerLessonCmd(lessonGuild, "ready");
      await registerLinkExtraGuilds("ready");
      // Phase 1.4 — /승급 글로벌 등록(DM 사용 위함). create=이름 기준 upsert, 기존 명령 미삭제.
      try { await client.application.commands.create(slashCommands.SUNG_CMD); console.log("/승급 registered (global · DM 전용)"); }
      catch (e) { console.error("sung_register_failed", e?.message); }
      // /등록계현황 글로벌 등록(DM 전용, owner)
      try { await client.application.commands.create(slashCommands.REGISTRY_STATUS_CMD); console.log("/등록계현황 registered (global · DM 전용)"); }
      catch (e) { console.error("registry_status_register_failed", e?.message); }
      // /연결신청 글로벌 등록 — 봇 DM 에서도 신청할 수 있어야 한다. 서버 쪽은 위 메인 길드 · LINK_GUILD_IDS 목록에 길드 명령으로 들어 있다
      //   (12/2 — 종전 글로벌 contexts:[0,1] 은 GmI 클랜 서버에도 떠서 DM 전용으로 좁혔다. create 는 이름 기준 upsert 라 옛 설정을 덮어쓴다).
      // 글로벌 목록은 길드 목록과 별개라 위의 commands.set(list, guildId) 이 지우지 않는다.
      // ⚠️ 전파에 최대 1시간 — 배포 직후 안 보이는 건 정상이다.
      try { await client.application.commands.create(slashCommands.LINKREQ_DM_CMD); console.log("/연결신청 registered (global · DM 전용 · 서버는 길드 명령)"); }
      catch (e) { console.error("linkreq_register_failed", e?.message); }
      // /역할군(오너 · 회차생성·현황·검증·판정·추첨·지급·수동등록) 글로벌 등록(DM 전용 · /승급 과 같은 방식)
      try { await client.application.commands.create(roleEvent.ADMIN_CMD); console.log("/역할군 registered (global · DM 전용)"); }
      catch (e) { console.error("role_event_register_failed", e?.message); }
    } catch (e) { console.error("slash_register_failed", e?.message); }

  });

  // 봇이 GmI 길드에 새로 초대되면 /수업등록 즉시 등록 (재배포 불필요)
  client.on("guildCreate", async (guild) => {
    const lessonGuild = process.env.LESSON_GUILD_ID;
    if (lessonGuild && lessonGuild !== process.env.GUILD_ID && guild.id === lessonGuild) {
      await registerLessonCmd(lessonGuild, "guildCreate");
    }
    await registerLinkExtraGuilds("guildCreate", guild.id);
  });

  // ── GmI 킬내기 3종(/킬내기팀등록 · /킬내기집계 · /킬내기이탈) — 오너 전용 · 결과는 오너 DM ──
  // 소관 GmI(카지노 트랙 휴면 중 관제탑 승인 대행). 판정·집계·문구는 killrace.cjs 한 곳에 있다.
  // pubgGet·pubgMatch·sb* 는 모듈 레벨 함수 선언이라 여기서 그대로 넘긴다.
  const killraceBot = killrace.createKillrace({ pubgGet, pubgMatch, sbSelect, sbUpsert, sbPatch, sbInsert });
  client.on("interactionCreate", (itx) => killraceBot.handle(itx).catch((e) => console.error("[killrace] handler", e?.message)));
  // 역할군 이벤트 — /역할군신청 · /역할군 · 버튼(roleev:*) · 5분 크론. ROLE_EVENT_DISABLED=1 이면 신청 · 크론 정지(배포 없이)
  const roleEventBot = roleEvent.createRoleEvent({ sbSelect, sbInsert, sbPatch, sbUpsert, pubgGet, findPlayer, seasonIdByNumber, getClient: () => botClient });
  client.on("interactionCreate", (itx) => roleEventBot.handle(itx).catch((e) => console.error("[role-event] handler", e?.status || "", e?.message)));
  client.once("ready", () => {
    if (!hasSupabase()) return;
    setInterval(() => roleEventBot.tick().catch((e) => console.error("[role-event] tick", e?.status || "", e?.message)), 5 * 60 * 1000).unref();
  });
  // /킬내기포스터(오너 전용 · 미리 보기 · 켜기 · 끄기 · 게시) — killrace-poster.cjs
  client.on("interactionCreate", (itx) => { if (killPoster) killPoster.handle(itx).catch((e) => console.error("[killrace-poster] handler", e?.message)); });
  // 결과 화면 스샷 → 점수판 「잠정」(killrace-shot.cjs · 팀배정 채널 사진만 · 확정 점수는 안 건드린다)
  client.on("messageCreate", (msg) => { if (killShot) killShot.onMessage(msg).catch((e) => console.error("[killrace-shot] handler", e?.message)); });
  // 레슨 디코 피드백 채널 ↔ 앱 복기(계약 §9.46) — 확정 채널 글만 앱으로 · 수정 = 같은 행 · 삭제 = hidden_at. 실패는 10분 점검이 다시 집는다
  client.on("messageCreate", (msg) => { if (reviewSync && msg.guild) reviewSync.onCreate(msg); });
  client.on("messageUpdate", (_old, msg) => { if (reviewSync && msg?.guildId) reviewSync.onUpdate(msg); });
  client.on("messageDelete", (msg) => { if (reviewSync && msg?.guildId) reviewSync.onDelete(msg); });
  client.once("clientReady", () => { if (killShot) killShot.checkChannel(client); });
  // 채널 주소 점검(11/12 트레이너 채널 이전 마무리) — env 가 가리키는 채널을 「#이름 (서버)」로만 로그. 읽기만 · 값은 안 남긴다
  client.once("clientReady", () => { setTimeout(() => require("./channel-map.cjs").channelMap({ env: process.env, client }).catch((e) => console.error("[channel-map]", e?.message)), 20_000); });

  const isStaff = (id) => STAFF_IDS.includes(id);

  // ── /수업등록 : 트레이너 수업 등록 → 구글시트 Apps Script 웹훅 (기존 핸들러와 독립) ──
  // env: SHEET_WEBHOOK_URL, SHEET_SECRET, TRAINER_MAP(JSON: 디코유저ID→"현태"|"준구"), MRI_OWNER_ID(알림)
  const LESSON_CAP = { "관전형": 4, "참여형": 3, "개인": 1 };
  let TRAINER_MAP = {};
  try { TRAINER_MAP = JSON.parse(process.env.TRAINER_MAP || "{}"); }
  catch (e) { console.error("TRAINER_MAP parse failed", e?.message); }

  // Phase 1.4 — KST 자정 기준 날짜(새벽 수업이 전날로 안 넘어가게). Railway TZ 무관.
  const kstToday = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const hasSupabase = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

  // ── 10/1 전환 잠금(오너 지시 2026-09-28 · 계약 §9.7) ──
  // 이 날짜(KST)부터 /수업등록 · /판수정정 은 트레이너에게 **안내만** 한다. 수업 기록의 입구는
  // 앱 「완료」 하나다(§42 — 그룹 판수도 거기서 넣는다). 오너는 예외 처리용으로 계속 쓴다.
  //
  // ⚠️ §42(「완료」가 판수를 받는다)가 **운영에 올라간 뒤에만** 이 잠금이 의미가 있다. 그 전에
  //    잠그면 그룹 판수를 넣을 곳이 사라진다 — 그래서 둘은 같은 PR 로만 나간다. 잠금을 며칠
  //    미뤄야 하면 이 날짜만 바꾸면 된다(오너 지시: 준비 안 된 항목은 디스코드로 며칠 더 둔다).
  //
  // 두 단계다(오너 지시 2026-09-29 「반장 그룹 판수 입력 운영 확인 후에만 · 안 되면 개인만 잠금」).
  //   LESSON_LOCK_FROM     개인 1:1 레슨만 잠근다. 개인은 예약이 판수(5·8·10)를 알고 있어서
  //                        「완료」 한 번이면 기록이 끝난다 — 앱 화면이 늦어도 막히지 않는다.
  //   LESSON_LOCK_ALL_FROM 레슨 전부(그룹 포함) · /판수정정 을 잠근다. null 이면 이 단계는 꺼져 있다.
  //   ⚠️ 강의(직강)는 이 단계에서도 **잠그지 않는다** — 직강 출석 기록이 앱으로 오기 전까지 봇이 유일한 입구다(오너 9/30).
  //   CONSULT_LOCK_FROM    진단상담(레벨 테스트 기록)만 따로 잠근다. null 이면 열려 있다.
  //      ⚠️ 10/1 오너 지시(어플 전달)로 **풀어 둔다** — 신규 상담자는 명부 · 앱에 없어서 트레이너가 앱 레벨 테스트 칸에
  //      넣을 수 없다. 신청 창구(start.html · 10/8 제출 열림)로 들어온 신청자만 앱 칸에 넣을 수 있으니, 그 전에 잠그면
  //      레벨 테스트 기록 · 상담 가산이 끊긴다(오더10 기간과 겹침). 레슨 · /판수정정 잠금은 그대로다.
  //      다시 잠그는 날: 신청 창구 PR-3(맡은 신청자를 칸에 넣기 · 「마침」 → 상담 기록)이 운영에서 확인된 날 — 이 날짜만 넣는다.
  //
  // 안내 문구의 버튼 이름은 트레이너 앱 실제 이름이다(반장 확인 9/30): 끝난 칸 「완료 · 기록하기」 · 안 끝난 칸 「수업 완료」 ·
  //   「수업 기록하기」 · 「레벨 테스트 마침」 · 「판수 조정 요청」. 앱 이름이 바뀌면 여기도 바꾼다.
  // ✅ **10/1 0시(KST)부터 켜짐**(반장 운영 확인 2026-09-30 13:xx — 트레이너 앱 #32 · d5c6feb 에
  //    「수업 기록하기(예약 없이)」·「판수 조정 요청」이 올라갔다). 레슨 · /판수정정 을 함께 잠근다(진단상담은 위 CONSULT_LOCK_FROM).
  //    오늘(9/30)이 아니라 10/1 인 이유 — 9월 밀린 수업을 오늘 /수업등록 「날짜」 칸으로 넣는 중이다(오너 지시 9/30).
  //    오늘 잠그면 앱 「수업 기록하기」는 7일 전(9/23)까지만 받아서 그보다 앞선 9월 수업을 넣을 곳이 없어진다.
  //    ⚠️ 10/1 부터는 봇 「날짜」 칸도 9/24 까지만 받는다(parseLessonDate — 월초 1주는 지난달 끝 7일) — 오너도 같다.
  //       그보다 앞선 수업은 앱 「판수 조정 요청」(31일 전까지 · 오너 승인 카드)이 남은 길이다.
  const LESSON_LOCK_FROM = "2026-10-01";
  const LESSON_LOCK_ALL_FROM = "2026-10-01";
  const CONSULT_LOCK_FROM = null;            // 10/1 풀어 둠(위 주석) · 다시 잠글 때 날짜("YYYY-MM-DD")만 넣는다
  const lessonLocked = () => !!LESSON_LOCK_FROM && kstToday() >= LESSON_LOCK_FROM;
  const lessonLockedAll = () => !!LESSON_LOCK_ALL_FROM && kstToday() >= LESSON_LOCK_ALL_FROM;
  const consultLocked = () => !!CONSULT_LOCK_FROM && kstToday() >= CONSULT_LOCK_FROM;
  consultBotOpen = () => !consultLocked();                  // 트레이너 앱 「levelTest.botRecordOpen」(§9.25)이 같은 판정을 쓴다
  const isMriOwner = (itx) => !!process.env.MRI_OWNER_ID && itx.user.id === process.env.MRI_OWNER_ID;
  // /수업등록 성공분을 DB lesson_sessions에도 기록(시트 병행·검증용).
  //   시트가 진실인 단계 — DB insert는 best-effort: 실패/이름 미매칭이어도 명령 성공(오너 DM만).
  async function dualWriteSessions(trainerName, students, memo, createdBy, sidOf, playedAt = null) {
    if (!hasSupabase()) return { skipped: true, miss: [], unattached: [], dup: [] };
    const played_at = playedAt || kstToday();     // 「날짜」 칸(밀린 수업) — 비면 오늘
    let trainer_id = null;
    try {
      const st = await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainerName)}&limit=1`);
      trainer_id = st[0] ? st[0].id : null;
    } catch (e) { console.error("dualwrite_staff_lookup", e?.message); }
    const miss = [], unattached = [], dup = [];
    const picked = [];
    for (const s of students) {
      try {
        // 호출자가 확정한 명부 id(동명 선택 완료분)를 우선 쓴다. 없으면 이름 해석 — 동명이면 null → miss(오너 DM).
        const sid = sidOf && sidOf[s.name] != null ? sidOf[s.name] : await resolveStudentId(s.name);
        if (sid == null) { miss.push(s.name); continue; }
        picked.push({ name: s.name, games: s.games, sid });
      } catch (e) { console.error("dualwrite_student_lookup", s.name, e?.message); miss.push(s.name); }
    }
    // 앱 「완료」가 이미 판수를 남긴 수강생은 건너뛴다(§37 「수업 기록 하나로」 · 오너 지시 2026-09-28).
    //   record_lesson_from_booking 이 예약 판수를 lesson_sessions 에 넣으므로, 그 뒤 /수업등록 을
    //   하면 같은 판이 두 번 빠진다. 반대 방향(봇이 먼저)은 함수가 막는다 — 예약이 이미 done 이다.
    //   앱 「수업 기록하기」(§9.9)도 created_by 'portal' 로 남기므로 같은 판정에 걸린다.
    //
    //   ⚠️ **`created_by = 'portal'` 로 좁힌다.** 「그날 그 트레이너 기록이 있으면」 으로 넓게 잡으면
    //   **하루 두 타임을 따로 등록하는 정상 운영을 막는다** — 실측 2026-09-28: 같은
    //   (학생·트레이너·날짜)에 행이 2개 이상인 조합이 **24건 · 55행**(한 조합 최대 5행)이다.
    //   넓게 잡았다면 그 등록이 조용히 누락됐다. 봇이 쓰는 created_by 는 디스코드 사용자 id 라
    //   'portal' 과 절대 겹치지 않는다(실측 기존 값: 디코 id 2종 · seed · owner_sql · patch · owner-sql).
    //
    //   ⚠️ 조회가 실패하면 **건너뛰지 않는다** — 판수를 안 남기는 쪽이 더 나쁘다(미기록은 눈에 안 보인다).
    //      이중은 사후 정정이 되고, 매일 밤 점검이 같은 조건으로 다시 잡는다.
    let already = new Set();
    if (picked.length && trainer_id != null) {
      try { already = await lessonRecorder.appRecordedOn(trainer_id, picked.map((x) => x.sid), played_at); }
      catch (e) { console.error("dualwrite_dup_check", e?.message); }
    }
    const entries = [];
    for (const s of picked) {
      if (already.has(Number(s.sid))) { dup.push(s.name); continue; }
      entries.push({ sid: s.sid, games: s.games });
    }
    // 기록 본체(등록 귀속 → 기록 → 같은 날 예약 닫기 → 부족 점검)는 lesson-record.cjs 한 벌이다 —
    // 앱 「수업 기록하기」(계약 §9.9)가 같은 함수를 쓴다(오너 지시 2026-09-30 「/수업등록 과 같은 함수」).
    const out = await lessonRecorder.writeLessonRows({ trainerId: trainer_id, entries, playedAt: played_at, memo, createdBy });
    // 미귀속은 이름으로 돌려준다(로그 필드는 이름 계열 · 기존 회신 모양 그대로).
    const nameOf = new Map(picked.map((x) => [Number(x.sid), x.name]));
    for (const sid of out.unattachedSids) unattached.push(nameOf.get(Number(sid)));
    if (out.error) return { error: true, miss, unattached, dup };
    // degraded면 이 배치는 전건 미귀속이다. "전건"이라는 사실은 degraded 플래그가 나르고, 알림은 warnOnce가 하루 1회로 묶는다.
    if (out.degraded) return { inserted: out.inserted.length, miss, unattached, dup, degraded: true };
    return { inserted: out.inserted.length, miss, unattached, dup };
  }
  // 예약 닫기(closeBookingsFor) · 등록 귀속(resolveEnrollmentId)은 lesson-record.cjs 로 옮겼다(2026-09-30 · 본문 그대로).
  // 이름 → student_id 해석. 순서: ① students.name 정확일치 ② student_aliases ③ 미해석(null).
  //  유사도·편집거리 매칭은 넣지 않는다 — 1글자 차이인 별개 인물이 실재하고
  //  (김재성↔김현성 · 주성준↔지성준), 오탐이 곧 오귀속이며 오귀속은 정산 오류다.
  //  미해석은 지금처럼 null로 두고 /수업등록의 오너 DM 경로가 처리한다.
  // ⚠️ 동명 2행 이상이면 **고르지 않고 null** (오너 판정 2026-09-25). 종전엔 활성 > 담당 > 낮은 id 순으로
  //    조용히 한 행을 골랐다 — 「내 담당은 수료·상대 담당은 활성」이면 남의 활성 행에 판수가 붙는 구조였다
  //    (실측: 동명 3쌍 6행 · 봇 기록은 아직 0건). 후보가 필요한 호출자는 resolveStudentCandidates()로 받아
  //    트레이너에게 고르게 한다 — 고르기 전에는 어디에도 쓰지 않는다.
  async function resolveStudentId(name) {
    try { return (await resolveStudentCandidates(name)).sid; }
    catch (e) { console.error("resolve_student", name, e?.message); return null; }
  }
  // 이름 → 후보 전부. { sid, cands } — 1행이면 sid 확정 · 0행이면 null(미해석) · 2행 이상이면 null(선택 필요).
  // 별칭(student_aliases.alias)도 전부 본다 — 같은 별칭이 두 명에게 걸려 있으면 그것도 선택 필요다.
  const STUDENT_PICK_COLS = "select=id,name,status,trainer_id,pubg_name";
  async function resolveStudentCandidates(name) {
    const n = encodeURIComponent(name);
    let rows = await sbSelect("students", `${STUDENT_PICK_COLS}&name=eq.${n}${NOT_MERGED}&order=id.asc`);
    if (!rows.length) {
      // 별칭 조회 — 원장/시트 표기가 students.name과 다른 경우. 테이블 미생성(DDL 미실행) 시에도 null로 안전하게 떨어진다.
      let ids = [];
      try { ids = [...new Set((await sbSelect("student_aliases", `select=student_id&alias=eq.${n}`)).map((a) => Number(a.student_id)).filter(Number.isFinite))]; }
      catch (e) { console.error("resolve_alias", name, e?.message); }
      rows = ids.length ? await sbSelect("students", `${STUDENT_PICK_COLS}&id=in.(${ids.join(",")})${NOT_MERGED}&order=id.asc`) : [];
    }
    if (rows.length > 1)
      console.warn(`[resolve] 동명 ${rows.length}행 — "${name}" (id: ${rows.map((r) => r.id).join(",")}) · 선택 필요`);
    return { sid: rows.length === 1 ? rows[0].id : null, cands: rows };
  }
  // 선택지 한 줄 = 이름(닉네임) · 담당 · 상태 / 잔여 N판 · 명부 #id — 트레이너가 "내 학생인지"를 보고 고른다.
  //   닉네임 = students.pubg_name(없으면 이름만). 잔여 = §23 portal_remaining_games(실패 시 ?). 디스코드 라벨 100자.
  const studentLabel = (s) => `${s.name}${s.pubg_name ? `(${s.pubg_name})` : ""}`;
  const STU_STATUS_KO = { active: "활성", paused: "보류", done: "수료" };
  async function studentPickOptions(cands) {
    const staff = {};
    try { (await sbSelect("staff", "select=id,name")).forEach((r) => { staff[r.id] = r.name; }); } catch (_) {}
    const out = [];
    for (const c of cands.slice(0, 25)) {
      let remain = "?";
      try { const v = await sbRpc("portal_remaining_games", { p_student_id: c.id }); if (v != null && !Number.isNaN(Number(v))) remain = String(v); } catch (_) {}
      out.push({
        label: `${studentLabel(c)} · ${staff[c.trainer_id] || "담당없음"} · ${STU_STATUS_KO[c.status] || c.status}`.slice(0, 100),
        description: `잔여 ${remain}판 · 명부 #${c.id}`.slice(0, 100),
        value: String(c.id),
      });
    }
    return out;
  }
  // /수업등록 동명 선택 대기 — 고르기 전에는 시트·DB·상담 소급 어디에도 쓰지 않는다.
  const LESSON_PENDING = new Map();                 // discord_id → { ctx, at }
  const LESSON_PENDING_TTL_MS = 10 * 60 * 1000;
  // 동명 선택 메시지 — 미확정 이름마다 메뉴 1개(한 메시지 최대 5개 · 디스코드 행 제한). 초과분은 고르는 대로 이어진다.
  async function lessonPickMessage(ctx) {
    const open = ctx.ambiguous.filter((a) => a.sid == null);
    const rows = [];
    for (const a of open.slice(0, 5)) {
      rows.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId(`lesson_pick:${ctx.ambiguous.indexOf(a)}`)
          .setPlaceholder(`「${a.name}」 — 누구인지 고르기`.slice(0, 150))
          .addOptions(await studentPickOptions(a.cands))));
    }
    const done = ctx.ambiguous.filter((a) => a.sid != null).map((a) => `· ${a.name} → 명부 #${a.sid}`);
    return {
      content: `⚠️ **동명 수강생이 있어 — 누구인지 골라줘.** 고르기 전에는 시트·DB 어디에도 기록되지 않아.\n`
        + open.map((a) => `· ${a.name}: 명부 ${a.cands.length}행`).join("\n")
        + (done.length ? `\n\n확정됨\n${done.join("\n")}` : "")
        + (open.length > 5 ? "\n\n(한 번에 5명까지 — 고르면 나머지가 이어져)" : ""),
      components: rows,
    };
  }
  // 상담(진단상담) 이력 조회 — 이름별 최근 1건. /수업등록 시 "○○님 상담 이력" 표시용.
  async function consultHistoryFor(names) {
    if (!hasSupabase() || !names.length) return [];
    try {
      const rows = await sbSelect("consults", "select=student_name,registered_at&kind=eq.consult&order=registered_at.desc");
      const latest = {};
      rows.forEach((r) => { const n = String(r.student_name || "").trim(); if (n && !latest[n]) latest[n] = r.registered_at; });
      return names.filter((n) => latest[n]).map((n) => ({ name: n, date: latest[n] }));
    } catch (e) { console.error("consult_history", e?.message); return []; }
  }
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "수업등록") return;

    // 채널 하드 잠금: LESSON_CHANNEL_ID 설정 시 그 채널에서만 (미설정=잠금 없음, 안전 폴백)
    const lessonCh = process.env.LESSON_CHANNEL_ID;
    if (lessonCh && itx.channelId !== lessonCh)
      return itx.reply({ content: "이 명령은 #수업등록 채널에서만 사용 가능합니다.", ephemeral: true });

    // 권한 + 트레이너명: 디코 유저ID→트레이너명 매핑으로만 결정(파라미터로 안 받음 → 남의 탭 방지)
    const trainer = TRAINER_MAP[itx.user.id];
    if (!trainer)
      return itx.reply({ content: "등록된 트레이너만 사용할 수 있어(유저ID 매핑 없음). 운영진에게 문의해줘.", ephemeral: true });

    // 시트는 best-effort다 — 미설정·실패여도 명령을 막지 않는다(컷오버 대비).
    // 조기 반환이 있던 자리: 시트가 꺼지면 DB 기록까지 함께 끊겨 진행 판수가 통째로 사라졌다(김한성 25판 사례).
    const webhook = process.env.SHEET_WEBHOOK_URL;

    const guboon = itx.options.getString("구분") || "레슨";
    const lessonType = itx.options.getString("유형");
    const hours = itx.options.getNumber("시간");
    const gamesInput = itx.options.getInteger("판수"); // 그룹 다중판 입력용(null=미지정)
    const memo = (itx.options.getString("메모") || "").trim();
    // 수업 날짜(오너 지시 2026-09-30 「밀린 9월 수업은 실제 날짜로」) — 비우면 오늘. 레슨에만 쓴다.
    const dateInput = itx.options.getString("날짜");
    if (dateInput && guboon !== "레슨")
      return itx.reply({ content: "날짜 칸은 레슨 기록에만 쓸 수 있어. 비우고 다시 보내줘.", ephemeral: true });
    const lessonDate = parseLessonDate(dateInput, kstToday());
    if (!lessonDate.ok)
      return itx.reply({
        content: `날짜는 9/12 처럼 넣어줘. ${lessonDate.floor ? `${Number(lessonDate.floor.slice(5, 7))}/${Number(lessonDate.floor.slice(8))}부터 오늘까지만 돼.` : ""}`
          + " 더 지난 수업은 오너에게 말해줘.",
        ephemeral: true,
      });

    // 10/1 전환 잠금 — 트레이너는 안내만, 오너는 통과(예외 처리용 · 계약 §9.7).
    // 옵션을 읽은 **뒤**에 둔다: 개인만 잠그는 단계에서는 수업 종류를 알아야 한다.
    // 유형을 안 고르면 개인이다(명령 정의의 기본값과 같다).
    const isPersonalLesson = guboon === "레슨" && (!lessonType || lessonType === "개인");
    if (!isMriOwner(itx)) {
      // 잠금 안내는 본인에게만 보여서 트레이너가 봇으로 왔다가 막힌 횟수를 셀 길이 없었다(10/7 조사) —
      //   나갈 때마다 건수 로그 한 줄(이름 · 디스코드 id 없음 · 계약 trainer-portal-api §9.34.3). 안내 문구는 그대로다.
      const lockedReply = (kind, content) => { console.log(`[lesson] bot_locked kind=${kind}`); return itx.reply({ content, ephemeral: true }); };
      if (guboon === "레슨" && lessonLockedAll())            // 강의는 그대로(위 LESSON_LOCK_ALL_FROM 주석)
        return lockedReply("lesson",
          "수업 기록은 이제 앱에서 해줘. 예약이 있으면 예약 카드의 「완료 · 기록하기」, 예약 없이 한 수업은 「수업 기록하기」로 남기면 돼.");
      if (guboon === "진단상담" && consultLocked())
        return lockedReply("consult",
          "레벨 테스트 기록은 앱에서 해줘. 예약 카드에서 「레벨 테스트 마침」을 누르면 상담 기록까지 남아. 예약 없이 한 테스트는 오너에게 말해줘.");
      if (isPersonalLesson && lessonLocked())
        return lockedReply("personal",
          "개인 수업 기록은 이제 앱에서 해줘. 예약 카드에서 「완료 · 기록하기」를 누르면 판수까지 들어가. 그룹 수업은 당분간 여기서 그대로 하면 돼.");
    }

    // 원장도 같다 — 시트 · DB 어디에도 쓰기 전에 멈춘다
    const groupClosed = slashCommands.lessonGroupClosed({ guboon, type: lessonType, day: lessonDate.date });
    if (groupClosed) return itx.reply({ content: groupClosed, ephemeral: true });

    // 학생 파싱: 쉼표(반각/전각)·공백 구분, 트림, 중복·빈값 제거
    const names = [...new Set((itx.options.getString("학생") || "")
      .split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];
    if (!names.length)
      return itx.reply({ content: "학생을 최소 1명 입력해줘.", ephemeral: true });

    await itx.deferReply({ ephemeral: true });

    // 명령 트레이너의 staff.id — 상담 로그(trainer_id)용
    let trainerStaffId = null;
    try { trainerStaffId = (await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainer)}&limit=1`))[0]?.id ?? null; } catch (_) {}

    // ── 구분=레슨 : 유형별 판수 산정(유형 미선택 시 개인) — 동명 선택보다 먼저 검증한다 ──
    // 고르게 해 놓고 시간·판수 누락으로 거부하면 헛수고라, 입력 오류는 여기서 먼저 거른다.
    // 유형 미선택 = 개인 1:1 (2026-09-03 오너 확정). 그룹은 명시적으로 골라야만 그룹 차감된다.
    // 폴백이 조용히 틀릴 위험은 낮다 — 개인은 '시간'이 필수라, 유형·시간을 함께 빠뜨리면
    // 아래에서 차감표 안내와 함께 거부된다. 실제로 적용된 유형은 회신 첫 줄에 항상 표기된다.
    const lessonKind = lessonType || "개인";
    const kindDefaulted = !lessonType;
    let students = null;
    if (guboon === "레슨") {
      const cap = LESSON_CAP[lessonKind];
      if (cap && names.length > cap)
        return itx.editReply(`${lessonKind}은 최대 ${cap}명이야. (입력: ${names.length}명)`
          + (kindDefaulted ? `\n↳ '유형'을 안 골라서 **개인레슨**으로 처리했어. 그룹이면 유형을 직접 선택해줘.` : ""));
      // 판수 산정: 그룹=판수 옵션(기본 1, 각 학생 동일 판수), 개인=차감표 매핑(LESSON_HOURS_TO_GAMES)
      if (lessonKind === "개인") {
        // 판수를 채웠는데 유형을 안 골랐으면 그룹을 의도한 것이다. #293 폴백이 개인으로 보내
        // "시간을 입력해줘"라는 엉뚱한 안내가 나가면, 트레이너가 명령을 쪼개 다시 넣는다
        // (실측 ls145·146 — 같은 날 2명을 1분 간격 두 건으로 분할 등록). 여기서 짚어준다.
        if (kindDefaulted && gamesInput && gamesInput > 0)
          return itx.editReply(`'유형'을 안 골랐는데 '판수'가 들어와서 뭘 하려는지 애매해.\n`
            + `· 그룹이면 **유형(관전형/참여형)** 을 고르고 다시 보내줘 — 여러 명·여러 판을 한 번에 넣을 수 있어 `
            + `(예: \`학생: 가,나  유형: 참여형  판수: ${gamesInput}\`).\n`
            + `· 개인레슨이면 '판수' 대신 **시간**을 골라줘 (${LESSON_HOURS_TEXT}).`);
        if (!hours || hours <= 0) return itx.editReply(`개인 수업은 '시간'을 입력해줘 (${LESSON_HOURS_TEXT}).`);
        // 계수(hours*5) 폐기 — 차감표에 있는 값만 인정한다. 30분(3판)은 2026-09-03 오너 확정으로 폐기됐다.
        const games = LESSON_HOURS_TO_GAMES[hours];
        if (!games)
          return itx.editReply(`⚠️ ${hours}시간은 차감표에 없어. **${LESSON_HOURS_TEXT}** 중에서 골라줘.`);
        students = names.map((name) => ({ name, games }));
      } else {
        const games = gamesInput && gamesInput > 0 ? gamesInput : 1;
        students = names.map((name) => ({ name, games }));
      }
    }

    // ── 이름 → 명부 해석 (오너 판정 2026-09-25) ──
    // 동명(2행 이상)은 조용히 고르지 않는다. 트레이너가 메뉴에서 고르기 전에는 시트·DB·상담 소급
    // 어디에도 쓰지 않는다 — 어느 행에 붙느냐가 곧 판수·정산이다.
    // 1행 = 확정 · 0행 = 미해석(null · 기존처럼 오너 DM 경로) · 2행 이상 = 선택 대기.
    const ctx = { trainer, trainerStaffId, guboon, lessonKind, kindDefaulted, memo, names, students, webhook,
                  playedAt: lessonDate.date, sidOf: {}, ambiguous: [] };
    for (const name of names) {
      let r = { sid: null, cands: [] };
      try { r = await resolveStudentCandidates(name); } catch (e) { console.error("lesson_resolve", e?.message); }
      if (r.cands.length > 1) ctx.ambiguous.push({ name, cands: r.cands, sid: null });
      else ctx.sidOf[name] = r.sid;
    }
    if (ctx.ambiguous.length) {
      LESSON_PENDING.set(itx.user.id, { ctx, at: Date.now() });
      try { return await itx.editReply(await lessonPickMessage(ctx)); }
      catch (e) {
        console.error("lesson_pick_prepare", e?.message);
        LESSON_PENDING.delete(itx.user.id);
        return itx.editReply("❌ 동명 후보를 불러오지 못했어. **기록하지 않았어**(판수 변경 없음) — 운영진에게 알려줘.");
      }
    }
    return runLessonRegister(itx, ctx);
  });

  // 동명 선택 메뉴 응답 — 고른 이름을 확정하고, 전원 확정되면 그때 등록을 실행한다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isStringSelectMenu() || !itx.customId.startsWith("lesson_pick:")) return;
    const pend = LESSON_PENDING.get(itx.user.id);
    if (!pend || Date.now() - pend.at > LESSON_PENDING_TTL_MS) {
      LESSON_PENDING.delete(itx.user.id);
      return itx.update({ content: "선택 시간이 지나 **기록하지 않았어**(판수 변경 없음).", components: [] });
    }
    const { ctx } = pend;
    const a = ctx.ambiguous[Number(itx.customId.slice("lesson_pick:".length))];
    const sid = Number(itx.values?.[0]);
    if (!a || a.sid != null || !a.cands.some((c) => Number(c.id) === sid)) {
      // 후보 밖의 값·이미 확정된 항목 — 기록하지 않고 멈춘다(재시도 유도 없음).
      LESSON_PENDING.delete(itx.user.id);
      return itx.update({ content: "선택값이 후보에 없어 **기록하지 않았어**(판수 변경 없음).", components: [] });
    }
    a.sid = sid;
    ctx.sidOf[a.name] = sid;
    console.log(`[resolve] 동명 선택 → students.id=${sid} (수업등록)`);
    if (ctx.ambiguous.some((x) => x.sid == null)) {
      pend.at = Date.now();
      await itx.deferUpdate();                     // 후보 조회(잔여 판수 RPC)가 3초를 넘겨도 상호작용이 죽지 않게
      return itx.editReply(await lessonPickMessage(ctx));
    }
    LESSON_PENDING.delete(itx.user.id);
    await itx.update({ content: "전원 확정 — 기록 중…", components: [] });
    return runLessonRegister(itx, ctx);
  });

  // 등록 본체 — 명부가 전부 확정된 뒤에만 들어온다(슬래시 직접 · 동명 선택 완료, 두 경로 공용).
  async function runLessonRegister(itx, ctx) {
    const { trainer, trainerStaffId, guboon, lessonKind, kindDefaulted, memo, names, students, webhook, sidOf, ambiguous } = ctx;
    const playedAt = ctx.playedAt || kstToday();
    const dateNote = playedAt !== kstToday() ? ` · ${Number(playedAt.slice(5, 7))}/${Number(playedAt.slice(8))} 수업` : "";
    const pickedNames = new Set(ambiguous.map((a) => a.name));

    // 과거 미연결 상담로그 소급 연결(모든 구분 공통) — 동명으로 고른 이름은 제외한다.
    // 과거 상담이 두 사람 중 누구 것인지 이름만으로는 알 수 없다 → 오너가 수동으로 붙인다.
    for (const name of names) {
      const sid = sidOf[name];
      if (sid != null && !pickedNames.has(name)) { try { await sbPatch("consults", `student_name=eq.${encodeURIComponent(name)}&student_id=is.null`, { student_id: sid }); } catch (_) {} }
    }
    const hist = await consultHistoryFor(names);                    // 상담 이력 표시(공통)
    const histLines = hist.map((h) => `💬 ${h.name}님 ${h.date} 진단상담 이력 있음`);

    // ── 구분=강의/진단상담 : consults 로그만 (정산 자동생성 없음 — 금액·정산은 오너 확정) ──
    if (guboon !== "레슨") {
      const kind = guboon === "진단상담" ? "consult" : "direct_lecture";
      const trainerName = guboon === "진단상담" ? trainer : null;   // 강의(직강)=트레이너 없음(정산 자연 제외)
      const trainerId = trainerName ? trainerStaffId : null;        // 위에서 이미 조회한 staff.id 재사용
      const logged = [];
      for (const name of names) {
        try {
          await sbInsert("consults", { kind, student_name: name, student_id: sidOf[name], trainer_name: trainerName, trainer_id: trainerId, registered_by: itx.user.id, memo: memo || null, status: "pending" });
          logged.push(name);
        } catch (e) { console.error("consult_insert", name, e?.message); }
      }
      // 시트 payload에 구분 전송(베스트에포트) — Apps Script의 구분 수신 핸들러는 Gemini 별도 배포. 실패=비치명적(consults가 진실).
      try {
        if (webhook) await fetch(webhook, { method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret: process.env.SHEET_SECRET || "", type: "register", 구분: guboon, trainer, students: names.map((name) => ({ name })), memo }) });
      } catch (e) { console.error("consult_sheet", e?.message); }
      const label = guboon === "진단상담" ? "진단상담" : "강의(직강)";
      const out = [`✅ ${label} 등록(로그) — ${logged.join(", ") || "없음"}`,
        `↳ 로그만 기록됨(정산 자동반영 없음). 금액·정산은 오너가 확정합니다.`];
      if (histLines.length) out.push("", ...histLines);
      return itx.editReply(out.join("\n"));
    }

    // ── 구분=레슨 : 시트(있으면) → DB 기록. 판수·유형 검증은 슬래시 핸들러에서 이미 끝났다 ──
    try {
      // 시트 호출은 실패해도 흐름을 끊지 않는다 — sheetErr로 강등하고 DB 기록으로 넘어간다.
      // ⚠️ 「연동 꺼짐」과 「연동 장애」를 구분한다(2026-09-10 관제탑 보고).
      //    webhook 미설정은 **설정 상태**지 장애가 아니다 — DB 단독 기록이 정상 경로다.
      //    이걸 ⚠️「시트 미기록」으로 표기하니 트레이너가 등록 실패로 읽고 재시도할 뻔했다
      //    (재시도 = 중복 적립). 반대로 webhook이 설정됐는데 호출이 깨진 건 진짜 장애라 경고 유지.
      let sheetErr = null, data = {};
      const sheetOff = !webhook;
      if (sheetOff) sheetErr = "시트 연동 꺼짐";
      else {
        const r = await fetch(webhook, {
          method: "POST",
          redirect: "follow", // Apps Script /exec: POST→302→JSON, 리다이렉트 추적 필수(Node fetch 기본값이나 명시)
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: process.env.SHEET_SECRET || "",
            type: "lesson",
            구분: "레슨",
            trainer,
            lessonType: lessonKind,
            students,
            memo,
            playedAt,                                     // 수업 날짜(9/30~) — 시트가 안 쓰면 무시된다
          }),
        });
        data = await r.json().catch(() => ({}));
        if (!r.ok || data.ok === false) sheetErr = String(data.error || r.status);
      }

      // v3 응답: updated[{name,added,total}] + notFound[]
      const updated = Array.isArray(data.updated) ? data.updated : [];
      const notFound = Array.isArray(data.notFound) ? data.notFound : [];
      const noneRecorded = !sheetErr && updated.length === 0;   // 시트 응답이 ok여도 실기록 0건이면 성공으로 표기 금지
      const lines = [sheetErr && !sheetOff
        ? `⚠️ 수업 등록 — ${trainer} · ${lessonKind}${dateNote} · **시트 미기록**(${sheetErr})`
        : noneRecorded
        ? `⚠️ 수업 등록 — ${trainer} · ${lessonKind}${dateNote} · **시트 기록 0건**(아래 확인)`
        : `✅ 수업 등록 — ${trainer} · ${lessonKind}${dateNote}`];
      // 폴백으로 개인이 된 건은 반드시 알린다 — 그룹인데 안 골랐으면 지금 정정해야 한다.
      if (kindDefaulted)
        lines.push(`↳ '유형' 미선택이라 **개인레슨**으로 처리했어. 그룹이었으면 \`/판수정정\`으로 고쳐줘.`);
      // ⛔ 재시도 유도 금지 — 시트가 안 받아도 판수는 DB에 들어갔다. 재등록은 곧 중복 적립이다.
      // 재시도 금지는 두 경로 모두 유지한다(중복 적립 방지). 다른 건 「실패했다」는 인상뿐이다.
      // 시트가 실제로 동기화된다고는 쓰지 않는다 — 미러가 있는지 확인된 바 없다(사실 확인 전 금지).
      if (sheetErr)
        lines.push(sheetOff
          ? `↳ 판수는 **DB에 기록**됐고 정산에 반영돼. 시트 반영은 운영진이 처리해.\n`
            + `   ⛔ 이미 등록됐으니 **다시 등록하지 마** — 중복 적립돼.`
          : `↳ 판수는 **DB에 정상 기록**됐어. ⛔ **재시도하지 마세요** — 다시 등록하면 중복 적립돼. 시트 반영은 운영진이 처리해.`);
      if (updated.length)
        lines.push(...updated.map((u) => `· ${u.name} +${u.added}판 → 누적 ${u.total}판`));
      if (notFound.length) {
        // notFound = Apps Script가 시트에서 매칭 실패한 이름(해당 이름만 미기록). updated 인원은 이미 기록됨.
        // ⛔ "다시 시도해줘" 문구 금지 — 명부 미등록 상태의 재시도를 유도해 반복 등록 사고가 실제로
        //    발생했다(2026-07-29 신규생 반복 등록 건). 명부 등록은 운영자 작업이므로 문의로 유도한다.
        lines.push(`⚠️ 시트에서 못 찾은 이름 — **이 이름들만 미기록**: ${notFound.join(", ")}`);
        if (updated.length)
          lines.push(`↳ 위 ${updated.length}명은 **기록 완료**. 전체 재등록 금지(중복됨) — 못 찾은 이름은 ⛔ **바로 재시도하지 말고 운영자에게 문의**해줘. (명부 등록 완료 안내를 받은 뒤, 그 이름만 다시 등록)`);
        else
          lines.push(`↳ 기록된 인원 없음 — ⛔ **재시도 금지, 운영자에게 문의**해줘. 명부(시트) 미등록 상태라 다시 시도해도 똑같이 실패해. (명부 등록 완료 안내 후 다시 등록)`);
        if (process.env.MRI_OWNER_ID) {
          try {
            const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
            await owner.send(`⚠️ /수업등록 — ${trainer} 시트 매칭 실패(해당 이름 미기록): ${notFound.join(", ")}\n기록됨: ${updated.map((u) => u.name).join(", ") || "없음"}\n→ Apps Script의 이름 열/탭명/공백(trim) 대조 점검 필요(시트 쪽 로직).`);
          } catch (e) { console.error("owner_dm_failed", e?.message); }
        }
      }
      // ok:true인데 updated·notFound 모두 0 → Apps Script가 대상 시트/탭에 아무것도 못 씀(시트 연결/탭명 의심).
      if (noneRecorded && !notFound.length) {
        lines.push(`❌ 시트에 기록된 행이 없습니다 — 재시도 전 운영진 확인(대상 스프레드시트/탭명 연결 점검).`);
        if (process.env.MRI_OWNER_ID) {
          try {
            const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
            await owner.send(`❌ /수업등록 무기록(0건) — ${trainer}: 시트 응답은 ok지만 updated·notFound 모두 비어있음. Apps Script가 가리키는 스프레드시트 ID·탭명(레슨로그_${trainer}) 연결 점검 필요.`);
          } catch (e) { console.error("owner_dm_failed", e?.message); }
        }
      }
      // Phase 1.4 — DB 이중기록(시트 병행·검증). 실패해도 명령 성공(시트가 진실).
      // 시트가 실제 기록한(updated) 인원만 DB에 쓴다 — 시트 미기록(notFound)분을 DB에만 쓰면
      // 명부 보정 후 재시도 때 DB가 중복된다(시트=진실인 병행 단계에서 DB는 시트를 미러링).
      try {
        const okNames = new Set(updated.map((u) => String(u.name || "").trim()));
        // 시트가 응답한 구간에서만 교집합을 쓴다. 시트 미설정·실패 구간에서는 "시트=진실" 전제가
        // 성립하지 않으므로 입력 전원을 DB에 쓴다 — 그러지 않으면 진행 판수가 어디에도 안 남는다.
        const sheetOk = sheetErr ? students : students.filter((s) => okNames.has(s.name));
        if (updated.length && !sheetOk.length)
          console.error("dualwrite_name_echo_mismatch", updated.map((u) => u.name).join(","));   // 시트 응답 이름이 입력과 불일치 — DB 미기록
        const dw = sheetOk.length ? await dualWriteSessions(trainer, sheetOk, memo, itx.user.id, sidOf, playedAt) : { inserted: 0, miss: [], unattached: [], dup: [] };
        // 이미 기록된 수업(앱 「완료」가 먼저 남긴 판수)은 건너뛴 사실을 트레이너가 바로 봐야 한다 —
        // 회신에 안 쓰면 「등록했다」고 읽고 넘어가 버린다(§37 · 오너 지시 2026-09-28).
        if (dw && dw.dup && dw.dup.length) {
          lines.push(`↳ 이미 기록된 수업이야 — ${dw.dup.join(", ")} 은 앱에 먼저 기록돼 있어서 건너뛰었어`);
          if (process.env.MRI_OWNER_ID) {
            try {
              const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
              await owner.send(`/수업등록 중복 건너뜀 — ${trainer}: ${dw.dup.join(", ")} (앱에 먼저 기록된 날) · 같은 날 두 타임을 뛴 거면 판수 정정 필요`);
            } catch (e) { console.error("owner_dm_failed", e?.message); }
          }
        }
        if (dw && dw.miss && dw.miss.length && process.env.MRI_OWNER_ID) {
          const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
          // '시트 기록됨'을 단정하지 않음 — 시트 응답 기준 updated 건수만 명시(검증 불가한 성공 주장 제거).
          await owner.send(`⚠️ /수업등록 DB 미매칭 — ${trainer}: ${dw.miss.join(", ")} (시트 응답상 기록 ${updated.length}건) · students 테이블 이름 확인/보정 필요`);
        }
        // 미귀속(등록 다수·carry 잔여)은 정상 경로다 — 매 수업마다 DM하면 소음이라 로그만 남긴다.
        // 패널이 그 학생의 등록별 잔여를 null로 막으므로(admin-panel.js:412) 화면에서도 드러난다.
        if (dw && dw.unattached && dw.unattached.length)
          console.error("dualwrite_unattached", trainer, dw.unattached.join(","));
        // 반대로 컬럼 자체가 없어 축소 재요청으로 떨어진 건 설비 결함이다 — 하루 1회로 묶어 알린다.
        if (dw && dw.degraded)
          await warnOnce("dualwrite_enr_column", "missing",
            "⚠️ lesson_sessions.lesson_enrollment_id 컬럼이 없어 /수업등록이 귀속 없이 기록되고 있다 — §19 DDL 실행 확인 필요");
      } catch (e) { console.error("dualwrite_failed", e?.message); }
      if (histLines.length) lines.push("", ...histLines);          // 상담 이력 표시(전환 추적)
      await itx.editReply(lines.join("\n"));
    } catch (e) {
      console.error("lesson_register_failed", e?.message);
      // ⛔ 재시도 유도 금지 — 시트·DB 중 일부가 이미 기록됐을 수 있다. 다시 등록하면 중복 적립이다.
      await itx.editReply("등록 중 오류가 났어. ⛔ **다시 등록하지 마** — 일부가 이미 기록됐을 수 있어. 운영진에게 알려줘.");
    }
  }

  // ── /판수정정 : 오등록 판수 보정 (append-only 보정 행) ──
  // 세션을 지우거나 고치지 않는다 — 원본이 남아야 오등록 추적이 되고, carry_games(7/20 이월
  // 동결 스냅)를 건드리면 정산 기준선이 오염된다. 대신 음수/양수 보정 행을 append 한다.
  // ⚠️ played_at은 반드시 '정정 대상 세션과 같은 날짜'여야 한다. computeStudent가
  //    played_at < CUTOVER 로 이월/신규를 가르므로, 날짜가 다른 구간에 들어가면 지급액이 틀어진다.
  //    그래서 트레이너가 날짜를 직접 입력하지 못하게 하고, 대상 세션을 고르게 한다.
  const CORRECTION_PENDING = new Map();      // discord_id → { stage: "student"(cands) | "session"(sid), name, delta, reason, at, … }
  const CORRECTION_TTL_MS = 10 * 60 * 1000;

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "판수정정") return;

    const isOwner = !!process.env.MRI_OWNER_ID && itx.user.id === process.env.MRI_OWNER_ID;
    const trainer = TRAINER_MAP[itx.user.id];
    if (!trainer && !isOwner)
      return itx.reply({ content: "등록된 트레이너만 사용할 수 있어(유저ID 매핑 없음). 운영진에게 문의해줘.", ephemeral: true });
    // 10/1 전환 잠금 — 판수를 고치는 입구는 오너 하나로 모은다(계약 §9.7). 앱에는 아직 정정
    // 화면이 없어서, 트레이너가 잘못 넣은 판수는 오너에게 보내는 게 유일한 길이다.
    // **전부 잠그는 단계에서만** 잠근다 — 개인만 잠근 동안은 그룹을 여전히 /수업등록 으로 넣으니
    // 그 정정도 트레이너가 할 수 있어야 한다(오너 지시 2026-09-29 「안 되면 개인만 잠금」).
    if (lessonLockedAll() && !isOwner) {
      console.log("[lesson] bot_locked kind=adjust");            // 건수만(§9.34.3) — 이름 · id 없음
      return itx.reply({
        content: "판수 정정은 앱의 「판수 조정 요청」으로 올려줘. 오너가 승인하면 반영돼.",
        ephemeral: true,
      });
    }
    if (!process.env.SUPABASE_URL)
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });

    const name = (itx.options.getString("학생") || "").trim();
    const delta = itx.options.getInteger("정정판수");
    const reason = (itx.options.getString("사유") || "").trim();
    if (!delta) return itx.reply({ content: "정정판수는 0이 될 수 없어. (예: -5 또는 3)", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      // 본인 담당 세션만 — 오너는 전체. (학생 매칭보다 먼저 조회 — 병행수강 2행이면 본인 담당 행 우선)
      let trainerId = null;
      if (!isOwner) {
        trainerId = (await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainer)}&limit=1`))[0]?.id ?? null;
        if (trainerId == null) return itx.editReply("❌ 트레이너 정보를 찾을 수 없어. 운영진에게 문의해줘.");
      }
      // 동명 2행 이상이면 고르기 전까지 아무것도 기록하지 않는다(오너 판정 2026-09-25). 1단계 명부 → 2단계 수업.
      const { sid, cands } = await resolveStudentCandidates(name);
      if (!cands.length) return itx.editReply(`❌ "${name}" 학생을 찾을 수 없어. 이름을 정확히 입력해줘.`);
      if (sid == null) {
        CORRECTION_PENDING.set(itx.user.id, { stage: "student", cands, name, delta, reason, at: Date.now(), isOwner, trainerId });
        const menu = new StringSelectMenuBuilder()
          .setCustomId("corr_student").setPlaceholder("동명 수강생 — 누구인지 선택").addOptions(await studentPickOptions(cands));
        return itx.editReply({
          content: `⚠️ **「${name}」 이름의 수강생이 ${cands.length}명이야.** 누구의 판수를 정정하는지 먼저 골라줘.\n고르기 전에는 아무것도 기록되지 않아.`,
          components: [new ActionRowBuilder().addComponents(menu)],
        });
      }
      await correctionShowSessions(itx, { sid, name, delta, reason, isOwner, trainerId });
    } catch (e) {
      console.error("correction_prepare_failed", e?.status || e?.message);
      await itx.editReply("❌ 조회 중 오류가 났어. **기록하지 않았어** — 운영진에게 알려줘.");
    }
  });

  // 1단계 응답 — 동명 후보에서 명부 행을 고르면 2단계(대상 수업 선택)로 간다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isStringSelectMenu() || itx.customId !== "corr_student") return;
    const pend = CORRECTION_PENDING.get(itx.user.id);
    if (!pend || pend.stage !== "student" || Date.now() - pend.at > CORRECTION_TTL_MS) {
      CORRECTION_PENDING.delete(itx.user.id);
      return itx.update({ content: "선택 시간이 지나 **기록하지 않았어**(판수 변경 없음).", components: [] });
    }
    const sid = Number(itx.values?.[0]);
    if (!pend.cands.some((c) => Number(c.id) === sid)) {
      CORRECTION_PENDING.delete(itx.user.id);
      return itx.update({ content: "선택값이 후보에 없어 **기록하지 않았어**(판수 변경 없음).", components: [] });
    }
    console.log(`[resolve] 동명 선택 → students.id=${sid} (판수정정)`);
    await itx.update({ content: "확인 중…", components: [] });
    try { await correctionShowSessions(itx, { ...pend, sid }); }
    catch (e) {
      console.error("correction_prepare_failed", e?.status || e?.message);
      await itx.editReply("❌ 조회 중 오류가 났어. **기록하지 않았어** — 운영진에게 알려줘.");
    }
  });

  // 2단계 — 대상 수업 선택. 고른 수업의 날짜로 보정이 기록된다(7/20 이월/신규 구간 보존).
  async function correctionShowSessions(itx, { sid, name, delta, reason, isOwner, trainerId }) {
    const scope = trainerId != null ? `&trainer_id=eq.${trainerId}` : "";
    const rows = await sbSelect("lesson_sessions",
      `select=id,played_at,games,memo&student_id=eq.${sid}${scope}&order=played_at.desc,id.desc&limit=20`);
    if (!rows.length) {
      CORRECTION_PENDING.delete(itx.user.id);
      return itx.editReply(`❌ ${name}(명부 #${sid})님의 ${isOwner ? "" : "내 담당 "}수업 기록이 없어. 정정할 대상이 없어.`);
    }

    CORRECTION_PENDING.set(itx.user.id, { stage: "session", sid, name, delta, reason, at: Date.now(), isOwner, trainerId });

    const opts = rows.slice(0, 24).map((r) => ({
      label: `${r.played_at} · ${r.games > 0 ? "+" : ""}${r.games}판`,
      description: (r.memo || "").slice(0, 90) || "메모 없음",
      value: String(r.id),
    }));
    opts.push({ label: "❓ 어느 수업인지 모르겠음", description: "오너에게 확인 요청 (임의 날짜 입력 방지)", value: "unknown" });

    const menu = new StringSelectMenuBuilder()
      .setCustomId("corr_pick").setPlaceholder("정정할 대상 수업을 선택").addOptions(opts);
    await itx.editReply({
      content: `📝 **${name}** (명부 #${sid}) · 정정 **${delta > 0 ? "+" : ""}${delta}판** · 사유: ${reason}\n\n`
        + "어느 수업의 기록을 정정하는지 골라줘. 고른 수업의 **날짜로** 보정이 기록돼\n"
        + "7/20 이월/신규 구간이 어긋나지 않아.",
      components: [new ActionRowBuilder().addComponents(menu)],
    });
  }

  client.on("interactionCreate", async (itx) => {
    if (!itx.isStringSelectMenu() || itx.customId !== "corr_pick") return;
    const pend = CORRECTION_PENDING.get(itx.user.id);
    if (!pend || pend.stage !== "session" || Date.now() - pend.at > CORRECTION_TTL_MS) {
      CORRECTION_PENDING.delete(itx.user.id);
      return itx.update({ content: "선택 시간이 지나 **기록하지 않았어**(판수 변경 없음).", components: [] });
    }
    CORRECTION_PENDING.delete(itx.user.id);
    const picked = itx.values[0];
    const { sid, name, delta, reason, isOwner, trainerId } = pend;

    // 대상 세션 특정 불가 → 기록하지 않고 오너 확인으로 넘긴다 (임의 날짜 금지)
    if (picked === "unknown") {
      await ownerDM(
        `🔧 **판수정정 확인 요청**\n`
        + `· 학생: ${name}\n· 정정: ${delta > 0 ? "+" : ""}${delta}판\n· 사유: ${reason}\n`
        + `· 요청자: <@${itx.user.id}>\n\n대상 수업을 특정하지 못해 기록하지 않았어요. 확인 후 처리 부탁드립니다.`
      );
      return itx.update({
        content: "📨 대상 수업을 특정할 수 없어 **오너에게 확인 요청**을 보냈어.\n"
          + "임의 날짜로 기록하면 정산 구간이 틀어질 수 있어서 여기서 멈췄어. 곧 처리될 거야.",
        components: [],
      });
    }

    await itx.update({ content: "기록 중…", components: [] });
    try {
      const target = (await sbSelect("lesson_sessions", `select=id,played_at,games,trainer_id&id=eq.${picked}&limit=1`))[0];
      if (!target) return itx.editReply("❌ 대상 수업을 찾을 수 없어 — **기록하지 않았어**.");

      const before = await totalPlayedOf(sid);
      const row = {
        student_id: sid,
        trainer_id: isOwner ? target.trainer_id : trainerId,
        played_at: target.played_at,                       // ★ 대상 세션 날짜 복사 (구간 보존)
        games: delta,
        memo: `정정: ${reason} (대상 세션 #${target.id})`,   // kind/reason/corrects_id 컬럼은 8/2 DDL 후 이관
        created_by: itx.user.id,
      };
      const ins = await sbInsert("lesson_sessions", row);
      gamesShort.check([sid]);                              // 판수 부족 알림(§45) — 정정으로 음수가 되면 바로 · 기다리지 않는다
      const after = before + delta;

      try {
        await sbInsert("admin_audit", {
          actor_id: itx.user.id, actor_name: itx.user.globalName || itx.user.username,
          action: "session.correct", target: `student:${sid}`,
          detail: { student: name, delta, reason, played_at: target.played_at,
                    corrects_session: target.id, correction_id: ins?.id ?? null,
                    played_before: before, played_after: after },
        });
      } catch (e) { console.error("correction_audit", e?.status || "fail"); }

      // 시트 반영 (컷오버 전이라 시트가 정산 진실) — correction_id로 중복 차감 방지
      const webhook = process.env.SHEET_WEBHOOK_URL;
      let sheetOk = false;
      if (webhook) {
        try {
          const r = await fetch(webhook, {
            method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              secret: process.env.SHEET_SECRET || "", type: "correction",
              correction_id: ins?.id ?? null, student: name,
              trainer: isOwner ? null : TRAINER_MAP[itx.user.id] || null,
              delta, played_at: target.played_at, reason,
              actor: itx.user.globalName || itx.user.username,
            }),
          });
          sheetOk = r.ok;
        } catch (e) { console.error("correction_sheet", e?.message); }
      }

      await itx.editReply(
        `✅ 판수 정정 완료 — **${name}**\n`
        + `· 정정: **${delta > 0 ? "+" : ""}${delta}판** (대상 수업 ${target.played_at})\n`
        + `· 진행판수: ${before} → **${after}**\n· 사유: ${reason}\n`
        + (webhook ? (sheetOk ? "· 시트 반영 완료" : "· ⚠️ 시트 반영 실패 — 운영진에게 알려줘(DB는 기록됨)")
                   : "· DB에 기록됨 — 시트 반영은 운영진이 처리해")
      );
    } catch (e) {
      console.error("correction_failed", e?.status || e?.message);
      await itx.editReply("❌ 정정 기록 중 오류가 났어. 운영진에게 알려줘 (코드: DB)");
    }
  });

  // 학생 진행판수 합계 (carry_games + 세션 합) — 정정 전/후 감사 기록용
  async function totalPlayedOf(sid) {
    try {
      const st = (await sbSelect("students", `select=carry_games&id=eq.${sid}&limit=1`))[0];
      const sess = await sbSelect("lesson_sessions", `select=games&student_id=eq.${sid}`);
      return Number(st?.carry_games || 0) + sess.reduce((n, r) => n + Number(r.games || 0), 0);
    } catch (e) { console.error("total_played", e?.status || "fail"); return 0; }
  }

  // ── /등록계 명의 확인 & 플랫폼별 최대 2계정(카배 2 + 스배 2 = 총 4계정 · 항목 1285) ──
  // 1군(GmI) 등록계 = 본인 명의 + 계정거래·양도 이력 없는 계정만(카카오 최대 2 + 스팀 최대 2 = 총 4개).
  // 확인 버튼을 통과해야 등록이 진행된다(PUBG 조회도 확인 후에 — 10 RPM 낭비 방지).
  // 대기 상태는 메모리 보관: 봇 재기동 시 사라지지만 /등록계 재실행이면 되므로 DB에 남기지 않는다.
  const REG_PENDING = new Map();                 // discord_id → { platform, ign, realName, activeHours, isReturning, at }
  const REG_PENDING_TTL_MS = 10 * 60 * 1000;
  const clanRegistry = clanRegistryMod.createRegistryService({
    sbSelect, sbInsert, sbPatch, sbDelete,
    hasPwsEligibleCol: () => Boolean(schemaOptional["clan_registry.pws_eligible"]),
  });

  function buildRegistryUnregisterRows(accounts) {
    if (!Array.isArray(accounts) || !accounts.length) return [];
    const btns = accounts.slice(0, 5).map((r) =>
      new ButtonBuilder()
        .setCustomId(`regdel:${r.id}`)
        .setLabel(`🗑️ [${clanRegistryMod.platformLabel(r.platform)}] ${String(r.pubg_name || "").slice(0, 32)} 해제`)
        .setStyle(ButtonStyle.Danger)
    );
    return [new ActionRowBuilder().addComponents(...btns)];
  }

  // ── 레거시 전환 승인·반려 버튼 (오너 DM) — 기존 pending 건 처리 하위호환 유지 ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = itx.customId.match(/^regxfer_(ok|no):(\d+)$/);
    if (!m) return;
    if (!process.env.MRI_OWNER_ID || itx.user.id !== process.env.MRI_OWNER_ID)
      return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    const reqId = Number(m[2]);
    let q;
    try { q = (await sbSelect("registry_transfer_requests", `select=*&id=eq.${reqId}&limit=1`))[0]; }
    catch (e) { console.error("regxfer_fetch", e?.message); }
    if (!q) return itx.update({ content: `#${reqId} 신청을 못 찾았어(DB 확인 필요).`, components: [] });
    if (q.status !== "pending")
      return itx.update({ content: `#${reqId}은 이미 처리됐어(${q.status}).`, components: [] });
    const nowIso = new Date().toISOString();
    const approve = m[1] === "ok";
    if (approve) {
      let discordName = null;
      try { const u = await client.users.fetch(q.discord_id); discordName = u.globalName || u.username; } catch (_) {}
      try {
        const curRows = await clanRegistry.listUserAccounts(q.discord_id, q.season);
        const fromRow = clanRegistryMod.findMatchingAccount(curRows, {
          pubgName: q.from_pubg_name, accountId: q.from_account_id, platform: q.from_platform,
        });
        const applied = await clanRegistry.registerAccount({
          discordId: q.discord_id, discordName, realName: q.real_name,
          platform: q.to_platform, pubgName: q.to_pubg_name, accountId: q.to_account_id,
          activeHours: q.active_hours,
          pwsEligible: typeof q.pws_eligible === "boolean" ? q.pws_eligible : undefined,
          season: q.season, historyNote: "전환승인",
          replaceRowId: fromRow ? fromRow.id : undefined,
        });
        if (!applied.ok) {
          return itx.reply({ content: `#${reqId} 반영 불가 — ${applied.message}`, ephemeral: true });
        }
      } catch (e) {
        console.error("regxfer_apply", e?.message);
        return itx.reply({ content: `#${reqId} 반영 실패 — 버튼을 다시 눌러줘. (${e?.message || "오류"})`, ephemeral: true });
      }
    }
    try {
      await sbPatch("registry_transfer_requests", `id=eq.${reqId}&status=eq.pending`,
        { status: approve ? "approved" : "rejected", decided_at: nowIso, decided_by: itx.user.id });
    } catch (e) { console.error("regxfer_patch", e?.message); }
    await itx.update({
      content: approve
        ? `✅ **전환 #${reqId} 승인** — ${q.from_pubg_name} → **${q.to_pubg_name}** (${q.to_platform}) 반영 완료`
        : `❌ **전환 #${reqId} 반려** — 기존 등록계(${q.from_pubg_name}) 유지`,
      components: [],
    });
    try {
      const requester = await client.users.fetch(q.discord_id);
      await requester.send(approve
        ? `✅ 등록계 전환 승인 — **${q.to_pubg_name}** (${q.to_platform})로 반영됐어.`
        : `❌ 등록계 전환 반려 — 기존 등록계(**${q.from_pubg_name}**)가 그대로 유지돼. 문의는 운영진에게.`);
    } catch (e) { console.error("regxfer_notify", e?.message); }
  });

  // 등록 실행 로직(PUBG kakao/steam 실존확인 → 플랫폼별 최대 2계정(총 4) 판정 → SCD-2 이력 + clan_registry 반영). 확인 버튼에서 호출.
  async function runRegistryRegister(itx, p) {
    const { platform, ign, realName, activeHours, pklEligible, pwsEligible, isReturning } = p;
    const effectivePklEligible = typeof pklEligible === "boolean" ? pklEligible : pwsEligible;
    const shard = clanRegistryMod.pubgShardOf(platform);
    const season = PUBG_CUR_SEASON_NUM;   // 스냅샷 파이프라인과 공유하는 단일 시즌 상수
    try {
      // 1) PUBG 실존 확인 (kakao/steam 샤드 · 닉→accountId, I/l/i/1·o/O/0 변형 재시도)
      let player;
      try { player = await findPlayer(shard, ign); }
      catch (e) {
        if (e?.status === 404) {
          const tried = nameVariants(ign).slice(0, 8).join(", ");
          return itx.editReply({
            content: `❌ "${ign}" 닉을 찾을 수 없어요(${clanRegistryMod.platformLabel(shard)}). dak.gg에서 정확한 닉 확인 후 다시 입력해 주세요.\n시도한 변형: ${tried}`,
            components: [],
          });
        }
        throw e;
      }
      const accountId = player.id;
      const resolvedName = player.attributes?.name || ign;
      // 2) 현시즌 티어 카드 (kakao/steam 샤드 · tierLabel은 Crystal 등 원문 티어 그대로 표기)
      let tierText = "랭크 기록 없음";
      let currentSnap = null;
      try {
        currentSnap = await pubgRankedByAccount(shard, accountId);
        if (currentSnap.hasRanked) tierText = `${currentSnap.tierLabel}${currentSnap.bestRP ? " · " + currentSnap.bestRP + "RP" : ""}`;
      }
      catch (_) { /* 랭크 조회 실패는 무시 — 등록 자체는 진행 */ }
      // 3) 플랫폼별 최대 2계정(카카오 2 + 스팀 2 = 총 4계정) 판정 + DB 반영
      const result = await clanRegistry.registerAccount({
        discordId: itx.user.id,
        discordName: itx.user.globalName || itx.user.username,
        realName, platform: shard, pubgName: resolvedName, accountId, activeHours, pklEligible: effectivePklEligible, season,
      });
      if (!result.ok && (result.reason === "platform_limit_exceeded" || result.reason === "max_accounts_exceeded")) {
        return itx.editReply({
          content: clanRegistryMod.buildMaxReachedMessage(result.existing, {
            platform: shard,
            maxPerPlatform: result.maxPerPlatform,
            maxAccounts: result.maxAccounts,
          }),
          components: buildRegistryUnregisterRows(result.existing),
        });
      }
      // 3.5) 46시즌+ 다계정 보유 시 카카오·스팀 통합 최고 전적 1개 산출 (실패 시 비차단)
      let bestTierText = null;
      if (result.accounts.length > 1 && clanRegistryMod.isKakaoRankedEligibleSeason(season)) {
        try {
          const preloaded = new Map();
          if (currentSnap) preloaded.set(`${shard}:${accountId}`, currentSnap);
          const bestRes = await clanRegistryMod.fetchBestSeasonRecord({
            accounts: result.accounts,
            season,
            fetchRanked: (s, aid) => pubgRankedByAccount(s, aid),
            preloaded,
          });
          bestTierText = clanRegistryMod.formatBestRecordSummary(bestRes.best);
        } catch (_) { /* 최고 전적 보조 표시 실패는 등록 완료를 막지 않음 */ }
      }
      // 4) 응답 카드 + 등록 목록 + 정책 안내
      await itx.editReply({
        content: clanRegistryMod.buildRegisterSuccessMessage({
          action: result.action,
          isSecondAccount: result.isSecondAccount,
          season,
          resolvedName,
          platform: shard,
          tierText,
          bestTierText,
          activeHours,
          pklEligible: effectivePklEligible,
          isReturning,
          accounts: result.accounts,
          maxPerPlatform: result.maxPerPlatform,
          maxAccounts: result.maxAccounts,
        }),
        components: [],
      });
    } catch (e) {
      if (e?.code === "LEGACY_UNIQUE_CONSTRAINT") {
        await warnOnce(
          "clan_registry_max2_ddl",
          "legacy_unique",
          "⚠️ clan_registry에 구 unique(discord_id, season) 제약이 남아 추가 등록이 실패했습니다. supabase_admin_panel.sql §118·§121 DDL을 실행해 주세요."
        );
      } else if (e?.code === "LEGACY_MAX_TWO_TRIGGER") {
        await warnOnce(
          "clan_registry_max4_ddl",
          "legacy_max_two",
          "⚠️ clan_registry에 구 MAX 2 트리거(§118)가 남아 플랫폼별 2계정(총 4계정) 추가가 실패했습니다. supabase_admin_panel.sql §121 DDL을 실행해 주세요."
        );
      }
      console.error("registry_register_failed", e?.message);   // 서버 로그는 상세 유지
      await itx.editReply({ content: registryUserError(e), components: [] });
    }
  }

  // ── /등록계 : 조회 · 해제 · 입력 접수 → 명의 확인 버튼 제시 (카카오 2 + 스팀 2 = 총 4계정) ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "등록계") return;
    if (!process.env.SUPABASE_URL) return itx.reply({ content: "DB 연동 준비 전이에요. 운영진에게 문의해 주세요.", ephemeral: true });

    const platform = itx.options.getString("플랫폼");
    const ign = (itx.options.getString("인게임닉") || "").trim();
    const realName = (itx.options.getString("실명") || "").trim()
      || itx.member?.nickname || itx.user.globalName || itx.user.username || null;
    const activeHours = itx.options.getString("시간대") || null;   // 주 접속 시간대(선택 · 팀 매칭용)
    const actionOption = itx.options.getString("작업");
    const action = clanRegistryMod.resolveCommandAction({ actionOption, ign });
    const season = PUBG_CUR_SEASON_NUM;

    await itx.deferReply({ ephemeral: true });

    try {
      // 1) 내 등록계 조회 (/등록계 옵션 없이 실행 또는 작업:list)
      if (action === "list") {
        const existing = await clanRegistry.listUserAccounts(itx.user.id, season);
        return itx.editReply({
          content: clanRegistryMod.buildMyAccountsMessage(existing, season),
          components: buildRegistryUnregisterRows(existing),
        });
      }

      // 2) 등록 해제 (/등록계 작업:unregister [플랫폼] [인게임닉])
      if (action === "unregister") {
        if (!ign) {
          const existing = await clanRegistry.listUserAccounts(itx.user.id, season);
          if (!existing.length) {
            return itx.editReply({ content: `📋 현재 등록된 계정이 없어요. (시즌 ${season})`, components: [] });
          }
          return itx.editReply({
            content: `🗑️ 해제할 등록계를 선택해 주세요. (시즌 ${season} · ${clanRegistryMod.formatPlatformSlotSummary(existing)})\n${clanRegistryMod.formatAccountList(existing)}`,
            components: buildRegistryUnregisterRows(existing),
          });
        }
        const res = await clanRegistry.unregisterAccount({
          discordId: itx.user.id,
          season,
          pubgName: ign,
          platform: platform || undefined,
        });
        if (!res.ok) {
          return itx.editReply({
            content: `❌ 등록된 계정에서 **"${ign}"**을(를) 찾지 못했어요.\n\n📋 현재 등록된 계정 (${clanRegistryMod.formatPlatformSlotSummary(res.existing)})\n${clanRegistryMod.formatAccountList(res.existing)}`,
            components: buildRegistryUnregisterRows(res.existing),
          });
        }
        return itx.editReply({
          content: `🗑️ 등록계 해제 완료 — **${res.removed.pubg_name}** (${clanRegistryMod.platformLabel(res.removed.platform)})\n\n📋 남은 등록계 (${clanRegistryMod.formatPlatformSlotSummary(res.remaining)})\n${clanRegistryMod.formatAccountList(res.remaining)}\n\n새 계정을 등록하려면 \`/등록계\`를 다시 실행해 주세요.`,
          components: buildRegistryUnregisterRows(res.remaining),
        });
      }

      // 3) 등록 / 갱신
      if (!ign) {
        return itx.editReply({ content: "등록할 인게임 닉네임을 입력해 주세요. 내 등록계 확인은 옵션 없이 `/등록계`를 실행하면 됩니다.", components: [] });
      }
      if (!platform) {
        return itx.editReply({ content: "등록할 플랫폼(스팀 또는 카카오)을 선택해 주세요.", components: [] });
      }

      const existing = await clanRegistry.listUserAccounts(itx.user.id, season);
      const preDecision = clanRegistryMod.decideRegistryAction(existing, { platform, pubgName: ign, accountId: null });
      if (preDecision.action === "block") {
        return itx.editReply({
          content: clanRegistryMod.buildMaxReachedMessage(existing, {
            platform,
            maxPerPlatform: preDecision.maxPerPlatform,
            maxAccounts: preDecision.maxAccounts,
          }),
          components: buildRegistryUnregisterRows(existing),
        });
      }

      // 이전 시즌 등록 이력 = 유예 대상(기존 등록자) 고지 여부
      let isReturning = false;
      try {
        const prior = await sbSelect("clan_registry",
          `select=season&discord_id=eq.${encodeURIComponent(itx.user.id)}&season=lt.${season}&limit=1`);
        isReturning = prior.length > 0;
      } catch (e) { console.error("registry_prior_lookup", e?.message); }

      REG_PENDING.set(itx.user.id, { platform, ign, realName, activeHours, isReturning, at: Date.now() });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("regown_ok").setLabel("확인 · 만 15세 이상").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("regown_u15").setLabel("확인 · 만 15세 미만").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("regown_no").setLabel("해당 없음").setStyle(ButtonStyle.Secondary),
      );
      await itx.editReply({
        content: clanRegistryMod.buildConfirmPrompt({ platform, ign, existing, season, isReturning }),
        components: [row],
      });
    } catch (e) {
      console.error("registry_cmd_failed", e?.message);
      await itx.editReply({ content: registryUserError(e), components: [] });
    }
  });

  // ── /등록계 등록 해제 버튼 처리 (본인 소유 행만 해제) ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = itx.customId.match(/^regdel:(\d+)$/);
    if (!m) return;
    if (!process.env.SUPABASE_URL) return itx.reply({ content: "DB 연동 준비 전이에요. 운영진에게 문의해 주세요.", ephemeral: true });
    await itx.deferUpdate();
    const rowId = Number(m[1]);
    try {
      const res = await clanRegistry.unregisterAccount({
        discordId: itx.user.id,
        season: PUBG_CUR_SEASON_NUM,
        rowId,
      });
      if (!res.ok) {
        return itx.editReply({
          content: `이미 해제된 계정이거나 찾을 수 없어요.\n\n📋 현재 등록된 계정 (${clanRegistryMod.formatPlatformSlotSummary(res.existing)})\n${clanRegistryMod.formatAccountList(res.existing)}`,
          components: buildRegistryUnregisterRows(res.existing),
        });
      }
      return itx.editReply({
        content: `🗑️ 등록계 해제 완료 — **${res.removed.pubg_name}** (${clanRegistryMod.platformLabel(res.removed.platform)})\n\n📋 남은 등록계 (${clanRegistryMod.formatPlatformSlotSummary(res.remaining)})\n${clanRegistryMod.formatAccountList(res.remaining)}\n\n새 계정을 등록하려면 \`/등록계\`를 다시 실행해 주세요.`,
        components: buildRegistryUnregisterRows(res.remaining),
      });
    } catch (e) {
      console.error("registry_unregister_btn_failed", e?.message);
      await itx.editReply({ content: registryUserError(e), components: [] });
    }
  });

  // ── /등록계 명의 확인 버튼 처리 ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton() || !["regown_ok", "regown_u15", "regown_no"].includes(itx.customId)) return;
    const pending = REG_PENDING.get(itx.user.id);
    if (!pending || Date.now() - pending.at > REG_PENDING_TTL_MS) {
      REG_PENDING.delete(itx.user.id);
      return itx.update({ content: "확인 시간이 지났어요. `/등록계`를 다시 실행해 주세요.", components: [] });
    }
    REG_PENDING.delete(itx.user.id);

    if (itx.customId === "regown_no") {
      // 기존 등록자는 소급 박탈 대상이 아니다 — 갱신을 포기해도 현 시즌 지위는 그대로 유지된다.
      // 신규에게만 2군 안내를 준다(1군 기준 미충족).
      return itx.update({
        content: pending.isReturning
          ? `알겠어요. **${PUBG_CUR_SEASON_NUM}시즌 기존 등록은 그대로 유지**돼요 — 이번 갱신만 진행되지 않아요.\n`
            + `다만 **${PUBG_CUR_SEASON_NUM + 1}시즌부터는 본인 명의(본인 인증) 계정만** 등록할 수 있어요.\n`
            + `가족 명의로 등록돼 있다면 ${PUBG_CUR_SEASON_NUM + 1}시즌 유지 심사 전에 본인 명의로 전환해 주세요.\n\n`
            + "전환·소명은 운영진에게 문의해 주세요."
          : "1군 등록계는 **본인 명의(본인 인증)·가족 명의 아님·거래 이력 없음**을 모두 충족해야 해요.\n"
            + "거래 이력이 있는 계정은 GmI **2군** 소속으로 활동하실 수 있어요.\n\n"
            + "2군 등록은 운영진에게 문의해 주세요.",
        components: [],
      });
    }
    const pklEligible = itx.customId === "regown_ok";   // PKL 출전 자격 자기신고 boolean만 남긴다(나이·생년월일 미저장)
    await itx.update({ content: "✅ 확인됨. 등록 진행 중…", components: [] });
    await runRegistryRegister(itx, { ...pending, pklEligible, pwsEligible: pklEligible });
  });

  // ── /수강생등록 : 신규 수강생 명단 등록 (students + 시트 레슨로그 행) ──
  //   시트 행 생성이 이 명령의 존재 이유다 — DB만 넣으면 /수업등록은 여전히 notFound로 막힌다.
  //   따라서 "이제 /수업등록 사용 가능"은 시트가 행을 만들었을 때만 말한다(허위 안내 금지).
  const STU_PENDING = new Map();                 // discord_id → { payload, at }
  const STU_PENDING_TTL_MS = 10 * 60 * 1000;

  // ── 배그 닉 실존 조회(오너 2026-09-25 후속) — /수강생등록 · /결제신청 · /닉네임등록 공용 ──
  //   입력 1건당 findPlayer 1회(nameVariants 를 한 요청에 · 찾은 결과는 1시간 캐시). 대화형 1회라 배치 페이싱(sleepT 7초)은 걸지 않는다.
  //   found = 계정 id·정식 닉 · not_found = PUBG 404 · error = 키 없음·레이트리밋(429)·5xx → 조회 실패는 저장을 막지 않는다(계정 id 만 비움).
  async function lookupIgn(platform, ign) {
    if (!ign || (platform !== "steam" && platform !== "kakao")) return { status: "skipped" };
    try {
      const pl = await findPlayer(platform, ign);
      return { status: "found", accountId: pl?.id || null, name: pl?.attributes?.name || ign };
    } catch (e) {
      if (e?.status === 404) return { status: "not_found" };
      console.error("ign_lookup", platform, e?.status || "", e?.message);
      return { status: "error" };
    }
  }
  // 「찾을 수 없음 — 그래도 저장 / 다시 입력」 대기(명령별 · 사람당 1건 · 10분). 저장은 각 명령의 이어 가기 함수가 한다.
  const IGN_PENDING = new Map();    // `${kind}:${discordId}` → { at, run }
  const IGN_RETRY_CMD = { stu: "`/수강생등록`", pay: "`/결제신청`", nick: "`/닉네임등록`" };
  function ignNotFoundPrompt(kind, uid, run, typed, platform, what) {
    IGN_PENDING.set(`${kind}:${uid}`, { at: Date.now(), run });
    return {
      content: `🔎 PUBG(${platLabel(platform)})에서 **${typed}** 를 찾을 수 없어 — 철자·플랫폼을 확인해줘.\n`
        + `맞으면 「그래도 저장」(${what}) · 고치려면 「다시 입력」.`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ignnf:save:${kind}`).setLabel("그래도 저장").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`ignnf:retry:${kind}`).setLabel("다시 입력").setStyle(ButtonStyle.Secondary))],
    };
  }
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = String(itx.customId || "").match(/^ignnf:(save|retry):(stu|pay|nick)$/);
    if (!m) return;
    const key = `${m[2]}:${itx.user.id}`;
    const pending = IGN_PENDING.get(key);
    IGN_PENDING.delete(key);
    if (!pending || Date.now() - pending.at > STU_PENDING_TTL_MS)
      return itx.update({ content: `확인 시간이 지났어. ${IGN_RETRY_CMD[m[2]]} 를 다시 실행해줘.`, components: [] });
    if (m[1] === "retry")
      return itx.update({ content: `취소했어 — ${IGN_RETRY_CMD[m[2]]} 를 다시 실행해서 닉네임·플랫폼을 고쳐 넣어줘.`, components: [] });
    await itx.update({ content: "PUBG 확인 없이 저장하는 중…", components: [] });
    try { await pending.run(itx); }
    catch (e) {
      console.error("ign_nf_run", m[2], e?.message);
      try { await itx.editReply("저장 중 오류가 났어. 운영진에게 알려줘."); } catch (_) {}
    }
  });

  async function runStudentRegister(itx, p) {
    const lines = [];
    // 1) DB — students insert. 실패하면 시트도 건드리지 않는다(한쪽만 생기는 상태 방지).
    let studentId = null;
    try {
      const row = await sbInsert("students", {
        name: p.name, discord_nick: p.discordNick, trainer_id: p.trainerId, status: "active",
        pubg_platform: p.platform, pubg_name: p.ign, pubg_account_id: p.accountId || null, note: p.note,
      });
      studentId = (Array.isArray(row) ? row[0] : row)?.id ?? null;
      lines.push(`✅ 명부(DB) 등록 — ${p.name} · 담당 ${p.trainer}`);
      if (p.ignLine) lines.push(p.ignLine);
    } catch (e) {
      console.error("student_add_db", e?.message);
      return itx.editReply(`❌ 명부(DB) 등록 실패 — ${e?.message || "오류"}\n↳ 시트는 건드리지 않았어. 운영자에게 문의해줘.`);
    }

    // 결제신청 자동 연결은 두지 않는다(오너 판정 2026-09-24) — 명부 연결은 승인 카드에서 승인자가 확인·확정한다.

    // 2) 시트 — 레슨로그 탭에 행 생성. Apps Script 핸들러(type: student.add) 필요.
    //    미배포면 여기서 실패한다. 그 경우 DB만 남으므로 "사용 가능" 안내를 하지 않는다.
    let sheetOk = false, sheetErr = null;
    const webhook = process.env.SHEET_WEBHOOK_URL;
    if (!webhook) sheetErr = "시트 연동 꺼짐";
    else {
      try {
        const r = await fetch(webhook, {
          method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: process.env.SHEET_SECRET || "", type: "student.add",
            trainer: p.trainer, name: p.name, 구분: p.applyKind,
            discordNick: p.discordNick, ign: p.ign, platform: p.platform,
            inflow: p.inflow, memo: p.note,
          }),
        });
        const text = await r.text().catch(() => "");
        let d = null; try { d = JSON.parse(text); } catch (_) {}
        // 죽은 배포·미구현 핸들러는 비JSON(HTML)이나 ok:false로 돌아온다 — 성공으로 오인하지 않는다.
        if (d == null) sheetErr = `응답 비JSON(HTTP ${r.status}) — Apps Script 핸들러 미배포 의심`;
        else if (!r.ok || d.ok === false) sheetErr = d.error || `HTTP ${r.status}`;
        else if (d.created === false) sheetErr = d.reason || "행 생성 안 됨";
        else sheetOk = true;
      } catch (e) { sheetErr = e?.message || "요청 실패"; }
    }

    if (sheetOk) {
      lines.push(`✅ 시트 명부 등록 — 레슨로그(${p.trainer}) 행 생성 (진행판수 0)`);
      lines.push("", `🎉 **등록 완료. 이제 \`/수업등록\` 사용 가능합니다.**`);
      lines.push(`↳ 결제 등록은 오너가 입금 확인 후 별도로 처리해.`);
    } else if (!webhook) {
      // 연동 꺼짐 = 설정 상태. 이 경우 /수업등록은 시트 행 없이도 DB에 정상 기록되므로
      // 트레이너를 막지 않는다. (막는 안내는 연동이 켜져 있는데 실패한 경우에만 맞다.)
      lines.push(`· 시트 명부는 만들지 않았어 — 시트 연동이 꺼져 있어.`);
      lines.push("", `🎉 **등록 완료. 이제 \`/수업등록\` 사용 가능합니다.**`);
      lines.push(`↳ 결제 등록은 오너가 입금 확인 후 별도로 처리해.`);
    } else {
      lines.push(`⚠️ 시트 명부 등록 실패 — ${sheetErr}`);
      lines.push("", `⛔ **아직 \`/수업등록\`을 쓰면 안 돼** — 시트에 행이 없어서 똑같이 실패해.`);
      lines.push(`↳ 오너에게 알림을 보냈어. **등록 완료 안내를 받은 뒤에** 수업을 등록해줘.`);
    }
    if (p.ignLater) lines.push("", "⏳ 배그 닉네임은 나중에 — 확인되면 `/닉네임등록` 으로 넣어줘(DM 으로도 남겨 둘게).");
    await itx.editReply(lines.join("\n"));

    // 2-1) 「나중에 입력」 — 담당(= 등록한 트레이너 · TRAINER_MAP)에게 입력 요청 DM 1통(best-effort).
    //      닉네임은 첫 수업 경쟁전 스냅샷(§30a · 첫 수업 7일 안에 들어오면 「+n일」로 적재)과 공유 피드 작성자 표시에 쓰인다.
    if (p.ignLater) {
      try {
        await itx.user.send(`📝 배그 닉네임 입력 요청 — **${p.name}**${studentId ? `(명부 #${studentId})` : ""}\n`
          + "등록할 때 닉네임을 비워 뒀어. 확인되면 `/닉네임등록` 으로 넣어줘 — 첫 수업 경쟁전 기록과 복기 공유 이름에 쓰여.");
      } catch (e) { console.error("student_ign_later_dm", e?.message); }
    }

    // 3) 오너 DM — 결제 등록이 오너 몫이라 신규 등록은 항상 알린다(시트 실패 시엔 조치 요청까지).
    if (process.env.MRI_OWNER_ID) {
      try {
        const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
        const info = [
          `🆕 신규 수강생 등록 — **${p.name}** (담당 ${p.trainer}, 등록자 <@${itx.user.id}>)`,
          `· 신청구분: ${p.applyKind}${p.inflow ? ` · 유입경로: ${p.inflow}` : ""}`,
          p.discordNick ? `· 디코닉: ${p.discordNick}` : null,
          p.ign ? `· 인게임닉: ${p.ign} (${platLabel(p.platform)} · PUBG ${p.accountId ? "확인" : "미확인"})`
            : (p.ignLater ? `· 인게임닉: 나중에 입력(플랫폼 ${platLabel(p.platform)} · 담당에게 입력 요청 DM · /닉네임등록)` : null),
          p.note ? `· 비고: ${p.note}` : null,
          studentId ? `· students.id = ${studentId}` : null,
          p.dupNames ? `· ⚠️ 동명 active 행 있음(트레이너가 확인 후 진행): ${p.dupNames}` : null,
          "",
          sheetOk
            ? `→ **결제 등록이 남았어**(입금 확인 후 패널/시트에서 처리).`
            : `→ ❌ **시트 행 생성 실패: ${sheetErr}**\n   레슨로그(${p.trainer}) 탭에 수동으로 행을 넣고 트레이너에게 알려줘. Apps Script \`student.add\` 핸들러 배포 필요.`,
        ].filter(Boolean);
        await owner.send(info.join("\n"));
      } catch (e) { console.error("owner_dm_failed", e?.message); }
    }
  }

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "수강생등록") return;

    // /수업등록과 같은 채널 잠금(미설정=잠금 없음).
    const lessonCh = process.env.LESSON_CHANNEL_ID;
    if (lessonCh && itx.channelId !== lessonCh)
      return itx.reply({ content: "이 명령은 #수업등록 채널에서만 사용 가능합니다.", ephemeral: true });

    // 권한·담당 배정: 디코 유저ID→트레이너명 매핑으로만 결정(파라미터로 안 받음 → 남의 담당 방지)
    const trainer = TRAINER_MAP[itx.user.id];
    if (!trainer)
      return itx.reply({ content: "등록된 트레이너만 사용할 수 있어(유저ID 매핑 없음). 운영진에게 문의해줘.", ephemeral: true });
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });

    const name = (itx.options.getString("이름") || "").trim();
    if (!name) return itx.reply({ content: "이름을 입력해줘.", ephemeral: true });
    // 인게임닉 필수(오너 2026-09-25) — 「나중에 입력」이면 명부 닉은 비워 두고 등록 뒤 담당(=등록한 트레이너)에게 입력 요청 DM.
    const ignIn = parseIgnInput(itx.options.getString("인게임닉"), { allowLater: true });
    if (ignIn.error)
      return itx.reply({ content: ignIn.error === "empty"
        ? "인게임닉을 넣어줘 — 모르면 자동완성에서 「나중에 입력」을 골라줘."
        : "배그 닉네임 형식이 아니야 — 영문·숫자·-·_ 로 된 인게임 닉을 넣어줘(공백·한글 없이). 모르면 「나중에 입력」을 골라줘.", ephemeral: true });
    const ign = ignIn.ign;
    // 플랫폼 필수 · 기본값 없음 — 닉을 넣었으면 스팀/카카오 중 하나 · 「모름」은 닉을 나중에 넣을 때만(명부 null).
    const platRaw = itx.options.getString("플랫폼");
    const platform = platRaw === "steam" || platRaw === "kakao" ? platRaw : null;
    if (ign && !platform)
      return itx.reply({ content: "인게임닉을 넣었으면 플랫폼은 스팀이나 카카오로 골라줘(「모름」은 닉을 나중에 넣을 때만).", ephemeral: true });

    const p = {
      name, trainer,
      applyKind: itx.options.getString("신청구분"),
      discordNick: (itx.options.getString("디코닉") || "").trim() || null,
      ign, platform, ignLater: !!ignIn.later, accountId: null, ignLine: "",
      inflow: (itx.options.getString("유입경로") || "").trim() || null,
      trainerId: null, note: null, dupNames: null,
    };
    // 신청구분·유입경로·비고는 전용 컬럼이 없다 — note 한 줄로 합쳐 저장한다(스키마 변경 없이 즉시 가동).
    p.note = [
      `신청구분:${p.applyKind}`,
      p.inflow ? `유입:${p.inflow}` : null,
      (itx.options.getString("비고") || "").trim() || null,
    ].filter(Boolean).join(" · ").slice(0, 200);

    await itx.deferReply({ ephemeral: true });
    try { p.trainerId = (await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainer)}&limit=1`))[0]?.id ?? null; } catch (_) {}
    if (p.trainerId == null)
      return itx.editReply(`❌ 트레이너 '${trainer}'를 staff에서 못 찾았어. 운영자에게 문의해줘(TRAINER_MAP 이름과 staff.name 불일치).`);

    // PUBG 실존 조회(입력 1건당 1회) — 찾으면 계정 id·정식 닉 · 못 찾으면 「그래도 저장 / 다시 입력」 · 조회 실패는 저장을 막지 않는다.
    if (p.ign) {
      const lk = await lookupIgn(p.platform, p.ign);
      if (lk.status === "not_found")
        return itx.editReply(ignNotFoundPrompt("stu", itx.user.id,
          (i2) => studentAfterLookup(i2, { ...p, ignLine: ignLookupLine({ status: "unverified" }, p.ign, p.platform) }),
          p.ign, p.platform, "계정 확인 없이 등록"));
      if (lk.status === "found") { p.accountId = lk.accountId; p.ign = lk.name || p.ign; }
      p.ignLine = ignLookupLine(lk, ign, p.platform);
    }
    return studentAfterLookup(itx, p);
  });

  // /수강생등록 2단계 — 동명 확인(있으면 버튼) → 등록. PUBG 「그래도 저장」 버튼에서도 여기로 이어진다.
  async function studentAfterLookup(itx, p) {
    const name = p.name;
    // 동명 행 — 차단이 아니라 경고 후 확인. 병행수강 2행이 정상인 케이스가 있다.
    // prospect(§39)도 본다: 상담만 받고 등재된 사람이 레슨을 시작하면 **그 행을 active 로
    // 올려야지 새 행을 만들면 안 된다.** 10/1 레벨 테스트 신규가 전부 이 경로로 들어온다.
    let dups = [];
    try {
      dups = await sbSelect("students",
        `select=id,trainer_id,status&name=eq.${encodeURIComponent(name)}&status=in.(active,prospect)${NOT_MERGED}&order=id.asc`);
    } catch (e) { console.error("student_dup_check", e?.message); }

    if (!dups.length) return runStudentRegister(itx, p);

    // 담당 트레이너명을 붙여서 보여준다 — "내 학생인지 남의 학생인지"가 판단의 핵심이다.
    let staffById = {};
    try {
      const st = await sbSelect("staff", "select=id,name");
      st.forEach((s) => { staffById[s.id] = s.name; });
    } catch (_) {}
    p.dupNames = dups.map((d) => `#${d.id}(${staffById[d.trainer_id] || "담당없음"})`).join(", ");
    STU_PENDING.set(itx.user.id, { p, at: Date.now() });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("stuadd_ok").setLabel("그래도 등록").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("stuadd_no").setLabel("취소").setStyle(ButtonStyle.Secondary),
    );
    await itx.editReply({
      content:
        `⚠️ **'${name}' 이름의 활성 수강생이 이미 ${dups.length}건 있어.**\n`
        + `· ${p.dupNames}\n\n`
        + `병행수강처럼 **2행이 정상인 경우**도 있어서 막지는 않아.\n`
        + `같은 사람이면 [취소]하고 기존 행을 그대로 쓰면 돼. 다른 사람이거나 병행수강이면 [그래도 등록].`,
      components: [row],
    });
  }

  // ── /수강생등록 동명 확인 버튼 ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton() || (itx.customId !== "stuadd_ok" && itx.customId !== "stuadd_no")) return;
    const pending = STU_PENDING.get(itx.user.id);
    if (!pending || Date.now() - pending.at > STU_PENDING_TTL_MS) {
      STU_PENDING.delete(itx.user.id);
      return itx.update({ content: "확인 시간이 지났어. `/수강생등록`을 다시 실행해줘.", components: [] });
    }
    STU_PENDING.delete(itx.user.id);
    if (itx.customId === "stuadd_no")
      return itx.update({ content: "취소했어. 기존 명부 행을 그대로 쓰면 돼.", components: [] });
    await itx.update({ content: "등록 진행 중…", components: [] });
    await runStudentRegister(itx, pending.p);
  });

  // ── 수강생 계정 연결: /연결승인 · /연결해제 · /연결현황 ──
  //   권한은 **staff 명부 기준**(discord_id 정확일치 · active) — 길드 멤버십도 TRAINER_MAP 도 아니다
  //   (오너 정정 2026-09-06: 두 길드에 등록되므로 어느 길드에서 실행해도 같은 규칙이어야 한다).
  //     · 승인·현황: role trainer 또는 owner    · 해제: owner 만
  //     · MRI_OWNER_ID 는 staff 행이 없거나 discord_id 가 비어도 오너로 인정한다(잠김 방지 폴백)
  //   응답은 전부 ephemeral(본인만). 성공 시 대상 유저에게 DM 1통(오너 지정 문안).
  async function linkActor(itx) {
    const uid = itx.user.id;
    const envOwner = !!process.env.MRI_OWNER_ID && uid === process.env.MRI_OWNER_ID;
    let row = null;
    try {
      row = (await sbSelect("staff",
        `select=id,name,role,active&discord_id=eq.${encodeURIComponent(uid)}&limit=1`))[0] || null;
    } catch (e) { console.error("link_staff_lookup", e?.message); }
    const active = !!row && row.active !== false;
    const isOwner = envOwner || (active && row.role === "owner");
    const isTrainer = active && (row.role === "trainer" || row.role === "owner");
    return {
      isOwner, allowed: isOwner || isTrainer,
      label: isOwner ? "owner(디스코드)" : (row?.name || null), staffId: row?.id ?? null,
    };
  }
  const LINK_DENY = "staff 명부에 디스코드 계정이 등록된 트레이너·오너만 사용할 수 있어. 운영진에게 문의해줘.";
  async function staffNameMap() {
    const m = {};
    try { (await sbSelect("staff", "select=id,name")).forEach((r) => { m[r.id] = r.name; }); }
    catch (e) { console.error("link_staff_map", e?.message); }
    return m;
  }
  const LINK_STATUS_TAG = { active: "", paused: " (보류)", done: " (수료)" };
  // 자동완성 표시명 — 동명이인은 담당·#번호로 구분한다. 디스코드 제한 100자.
  const linkChoiceName = (s, staffById) =>
    `${s.name}${LINK_STATUS_TAG[s.status] ?? ` (${s.status})`} · ${staffById[s.trainer_id] || "담당없음"} · #${s.id}`.slice(0, 100);
  // 제출값 → 학생 행. 자동완성 값(=id)이 정상 경로. 이름을 직접 쳤으면 정확일치 1명일 때만.
  async function resolveLinkStudent(raw, { linked }) {
    const v = String(raw || "").trim();
    if (!v) return { error: "not_found" };
    const cols = "select=id,name,status,trainer_id,discord_id";
    if (/^\d{1,10}$/.test(v)) {
      const rows = await sbSelect("students", `${cols}&id=eq.${v}&limit=1`);
      return rows[0] ? { row: rows[0] } : { error: "not_found" };
    }
    const rows = await sbSelect("students",
      `${cols}&name=eq.${encodeURIComponent(v)}&discord_id=${linked ? "not.is.null" : "is.null"}${NOT_MERGED}&order=id.asc`);
    if (rows.length === 1) return { row: rows[0] };
    return { error: rows.length ? "ambiguous" : "not_found" };
  }

  // 자동완성 — 승인은 미연결, 해제는 연결된 학생만 후보. 수료(done)도 넣되 태그로 구분한다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isAutocomplete() || (itx.commandName !== "연결승인" && itx.commandName !== "연결해제")) return;
    try {
      const focused = itx.options.getFocused(true);
      if (focused.name !== "수강생" || !hasSupabase()) return await itx.respond([]);
      const actor = await linkActor(itx);
      if (!actor.allowed) return await itx.respond([]);   // 권한 없으면 명단을 보여주지 않는다
      const linked = itx.commandName === "연결해제";
      if (linked && !actor.isOwner) return await itx.respond([]);   // 해제는 원장만(§9.32)
      // PostgREST 예약문자(, . ( ) *)는 검색어에서 뺀다 — 필터 문법이 깨지는 걸 막는다.
      const q = String(focused.value || "").trim().replace(/[,.()*]/g, "").slice(0, 40);
      let filter = `select=id,name,status,trainer_id&discord_id=${linked ? "not.is.null" : "is.null"}${NOT_MERGED}&order=status.asc,name.asc&limit=100`;
      // 트레이너는 내 담당 · 진행 중만 보인다(§9.32 · 승인할 수 있는 것만)
      if (!actor.isOwner) filter += `&trainer_id=eq.${actor.staffId}&status=in.(${linkRules.LIVE.join(",")})`;
      if (q) filter += `&name=ilike.*${encodeURIComponent(q)}*`;
      const [rows, staffById] = await Promise.all([sbSelect("students", filter), staffNameMap()]);
      await itx.respond(rows.slice(0, 25).map((s) => ({ name: linkChoiceName(s, staffById), value: String(s.id) })));
    } catch (e) {
      console.error("link_autocomplete", e?.message);
      try { await itx.respond([]); } catch (_) {}
    }
  });

  // ── 배그 닉네임 자동완성 — /수강생등록 인게임닉 · /결제신청 배그닉네임 · /닉네임등록 수강생 (오너 2026-09-25 · 닉네임 확보) ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isAutocomplete()) return;
    const cmd = itx.commandName;
    if (cmd !== "수강생등록" && cmd !== "결제신청" && cmd !== "닉네임등록") return;
    try {
      const focused = itx.options.getFocused(true);
      if (cmd === "수강생등록" && focused.name === "인게임닉")
        return await itx.respond(TRAINER_MAP[itx.user.id] ? ignChoices(focused.value, { allowLater: true }) : []);
      if (cmd === "결제신청" && focused.name === "배그닉네임") {
        if (!TRAINER_MAP[itx.user.id]) return await itx.respond([]);
        // 학생 칸에 쓴 이름의 명부 닉(이름·별칭 정확일치 · 동명이면 전부)을 후보로 — 승인 카드 대조와 같은 후보 규칙
        const who = String(itx.options.getString("학생") || "").trim();
        const roster = who && hasSupabase()
          ? (await payreqCandidates(who)).map((r) => ({ ign: r.pubg_name, label: `명부 #${r.id} ${r.name}` }))
          : [];
        return await itx.respond(ignChoices(focused.value, { roster }));
      }
      if (cmd === "닉네임등록" && focused.name === "수강생") {
        if (!hasSupabase()) return await itx.respond([]);
        const actor = await linkActor(itx);
        if (!actor.allowed) return await itx.respond([]);   // 권한 없으면 명단을 보여주지 않는다
        const qv = String(focused.value || "").trim().replace(/[,.()*]/g, "").slice(0, 40);
        let filter = `select=id,name,status,trainer_id,pubg_name${NOT_MERGED}&order=name.asc&limit=100`;
        if (!actor.isOwner) filter += `&trainer_id=eq.${actor.staffId}`;   // 트레이너는 담당 목록(최근 90일 수업 수강생은 이름을 직접 쳐도 된다)
        if (qv) filter += `&name=ilike.*${encodeURIComponent(qv)}*`;
        const [rows, staffById] = await Promise.all([sbSelect("students", filter), staffNameMap()]);
        rows.sort((a, b) => (a.pubg_name ? 1 : 0) - (b.pubg_name ? 1 : 0));   // 닉 빈 수강생 먼저(정렬 안정 — 이름순 유지)
        return await itx.respond(rows.slice(0, 25).map((st) => ({
          name: `${linkChoiceName(st, staffById)} · ${st.pubg_name ? `닉 ${st.pubg_name}` : "닉 없음"}`.slice(0, 100),
          value: String(st.id),
        })));
      }
      return await itx.respond([]);
    } catch (e) {
      console.error("ign_autocomplete", e?.message);
      try { await itx.respond([]); } catch (_) {}
    }
  });

  // ── /닉네임등록 — [트레이너·오너] 수강생 배그 닉네임 등록 ──
  //   트레이너 = 담당 또는 최근 90일 내가 수업한 수강생 — 빈 칸 채우기 · 같은 닉의 플랫폼·대소문자 정정 · 오너 = 전원 · 다른 닉 교체까지.
  //   바뀐 값은 admin_audit(student.pubg_name).
  async function nickScopeOk(actor, row) {
    if (actor.isOwner) return true;
    if (actor.staffId == null) return false;
    if (row.trainer_id === actor.staffId) return true;
    try {
      const since = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
      return (await sbSelect("lesson_sessions",
        `select=id&student_id=eq.${row.id}&trainer_id=eq.${actor.staffId}&played_at=gte.${since}&limit=1`)).length > 0;
    } catch (e) { console.error("nick_scope", e?.message); return false; }
  }
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "닉네임등록") return;
    if (!hasSupabase()) return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });
    const actor = await linkActor(itx);
    if (!actor.allowed) return itx.reply({ content: LINK_DENY, ephemeral: true });
    const ignIn = parseIgnInput(itx.options.getString("닉네임"));
    if (ignIn.error)
      return itx.reply({ content: "배그 닉네임 형식이 아니야 — 영문·숫자·-·_ 로 된 인게임 닉을 넣어줘(공백·한글 없이).", ephemeral: true });
    const platform = itx.options.getString("플랫폼");
    if (platform !== "steam" && platform !== "kakao")
      return itx.reply({ content: "플랫폼(스팀/카카오)을 골라줘.", ephemeral: true });
    await itx.deferReply({ ephemeral: true });
    // 자동완성 값 = 명부 id. 이름을 직접 쳤으면 정확일치 1명일 때만(동명은 목록에서 #번호로).
    const raw = String(itx.options.getString("수강생") || "").trim();
    const cols = "select=id,name,status,trainer_id,pubg_name,pubg_platform,pubg_account_id";
    let rows = [];
    try {
      rows = /^\d{1,10}$/.test(raw)
        ? await sbSelect("students", `${cols}&id=eq.${raw}&limit=1`)
        : await sbSelect("students", `${cols}&name=eq.${encodeURIComponent(raw)}${NOT_MERGED}&order=id.asc`);
    } catch (e) {
      console.error("nick_lookup", e?.message);
      return itx.editReply("명부를 못 읽었어. 잠시 뒤 다시 해줘.");
    }
    if (!rows.length) return itx.editReply(`명부에서 "${raw}"을(를) 못 찾았어 — 자동완성 목록에서 골라줘.`);
    if (rows.length > 1) return itx.editReply(`"${raw}" 이름이 명부에 ${rows.length}명 있어 — 자동완성 목록에서 담당·#번호로 골라줘.`);
    const row = rows[0];
    if (!(await nickScopeOk(actor, row)))
      return itx.editReply(`${row.name}(명부 #${row.id})은 내 담당이나 최근 90일 수업 수강생이 아니야 — 담당 트레이너나 오너가 넣어줘.`);
    const cur = String(row.pubg_name ?? "").trim();
    const sameNick = sameIgn(cur, ignIn.ign);
    const samePlat = row.pubg_platform === platform;
    if (cur === ignIn.ign && samePlat && row.pubg_account_id)
      return itx.editReply(`이미 **${cur}** (${platLabel(platform)} · PUBG 확인)로 등록돼 있어 ✅ 바꿀 게 없어.`);
    // 트레이너 = 빈 칸 채우기 + 같은 닉의 플랫폼·대소문자 정정·계정 확인(명부 플랫폼 기본값이 steam 이라 정정이 필요하다) · 다른 닉으로 교체는 오너만.
    if (cur && !sameNick && !actor.isOwner)
      return itx.editReply(`이미 **${cur}** 로 등록돼 있어. 다른 닉으로 바꿔야 하면 오너에게 말해줘 — 트레이너는 빈 칸 채우기와 같은 닉의 플랫폼 정정만 할 수 있어.`);
    const kind = !cur ? "등록" : (!sameNick ? "교체" : (cur === ignIn.ign && samePlat ? "확인" : "정정"));
    // PUBG 실존 조회(입력 1건당 1회) — 찾으면 계정 id·정식 닉 · 못 찾으면 「그래도 저장 / 다시 입력」 · 조회 실패는 저장을 막지 않는다.
    const c = { row, cur, kind, platform, ign: ignIn.ign, accountId: null, ignLine: "", actor };
    const lk = await lookupIgn(platform, ignIn.ign);
    if (lk.status === "not_found")
      return itx.editReply(ignNotFoundPrompt("nick", itx.user.id,
        (i2) => nickApply(i2, { ...c, ignLine: ignLookupLine({ status: "unverified" }, ignIn.ign, platform) }),
        ignIn.ign, platform, "계정 확인 없이 명부에 저장"));
    if (lk.status === "found") { c.accountId = lk.accountId; c.ign = lk.name || ignIn.ign; }
    c.ignLine = ignLookupLine(lk, ignIn.ign, platform);
    return nickApply(itx, c);
  });

  // /닉네임등록 저장 — 읽은 값 가드 · 닉·플랫폼·계정 id 를 한 번에(닉이나 플랫폼이 바뀌면 옛 계정 id 는 비운다) · admin_audit.
  async function nickApply(itx, c) {
    const { row, cur, actor } = c;
    let patched = null;
    try {
      patched = await sbPatch("students", `id=eq.${row.id}&${ignGuardFilter(row.pubg_name ?? null)}`,
        { pubg_name: c.ign, pubg_platform: c.platform, pubg_account_id: c.accountId || null });
    } catch (e) {
      console.error("nick_patch", e?.message);
      return itx.editReply("명부 저장에 실패했어. 운영진에게 알려줘.");
    }
    if (!Array.isArray(patched) || !patched.length)
      return itx.editReply("방금 다른 사람이 먼저 닉네임을 바꿨어 — 자동완성에서 다시 확인해줘.");
    try {
      await sbInsert("admin_audit", {
        actor_id: itx.user.id, actor_name: actor.label || itx.user.globalName || itx.user.username,
        action: "student.pubg_name", target: `student:${row.id}`,
        detail: { from: cur || null, from_platform: row.pubg_platform || null, to: c.ign, platform: c.platform,
                  account: !!c.accountId, via: "/닉네임등록" },
      });
    } catch (e) { console.error("nick_audit", e?.message); }
    console.log(`[nick] student#${row.id} pubg_name ${c.kind} (${actor.isOwner ? "owner" : `staff#${actor.staffId}`} · account ${c.accountId ? "ok" : "none"})`);
    return itx.editReply(`✅ ${row.name}(명부 #${row.id}) 배그 닉네임 ${c.kind} — **${c.ign}** (${platLabel(c.platform)})`
      + (cur ? `\n↳ 이전 값: ${cur} (${platLabel(row.pubg_platform)})` : "")
      + (c.ignLine ? `\n${c.ignLine}` : ""));
  }

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "연결승인") return;
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });
    const actor = await linkActor(itx);
    if (!actor.allowed) return itx.reply({ content: LINK_DENY, ephemeral: true });
    const target = itx.options.getUser("대상");
    if (!target) return itx.reply({ content: "대상 유저를 지정해줘.", ephemeral: true });
    if (target.bot) return itx.reply({ content: "봇 계정은 연결할 수 없어. 수강생 본인 계정을 지정해줘.", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      const picked = await resolveLinkStudent(itx.options.getString("수강생"), { linked: false });
      if (picked.error === "ambiguous")
        return itx.editReply("❌ 같은 이름의 미연결 수강생이 여러 명이야. 자동완성 목록에서 담당·#번호를 보고 골라줘.");
      if (!picked.row) return itx.editReply("❌ 수강생을 찾을 수 없어. 자동완성 목록에서 골라줘.");
      const s = picked.row;
      // 트레이너는 내 담당 · 진행 중 기록만(§9.32 · 오너 10/4 「대신 자기담당만」)
      const scope = linkRules.commandScope(actor, s);
      if (scope === "not_assigned") return itx.editReply(`❌ **${s.name}**(#${s.id})은 내 담당 수강생이 아니에요. 원장에게 알려 주세요`);
      if (scope === "not_live") return itx.editReply(`❌ **${s.name}**(#${s.id})은 진행 중인 수강생이 아니에요. 원장에게 알려 주세요`);
      if (s.discord_id)
        return itx.editReply(`❌ **${s.name}**(#${s.id})은 이미 연결돼 있어. 재연결이 필요하면 오너가 \`/연결해제\`를 먼저 해야 해.`);
      // 1:1 강제 — 이 디스코드 계정이 이미 다른 학생에 걸려 있으면 거부. 앱 /exchange 가
      // discord_id 정확일치 **1건**을 요구하므로 2행이 되는 순간 그 계정은 로그인이 막힌다.
      const dup = await sbSelect("students", `select=id,name&discord_id=eq.${encodeURIComponent(target.id)}&limit=1`);
      if (dup.length)
        return itx.editReply(`❌ 그 디스코드 계정은 이미 **${dup[0].name}**(#${dup[0].id})에 연결돼 있어. 한 계정은 한 명에게만 연결돼.`);
      // discord_id=is.null 을 함께 걸어 경합 시 덮어쓰기를 막는다 — 갱신 0행이면 그사이 누가 먼저 연결한 것.
      // 1:1 은 DB 도 지킨다 — §11 부분 유니크 인덱스 idx_students_discord(discord_id, not null).
      // 위 사전 조회와 경합해 같은 계정이 먼저 들어가면 PATCH 가 409(23505)로 떨어지므로 문구로 돌려준다.
      let updated;
      try {
        updated = await sbPatch("students", `id=eq.${s.id}&discord_id=is.null`,
          { discord_id: String(target.id), discord_src: "app_link" });
      } catch (e) {
        if (e?.status === 409 || /23505|idx_students_discord/.test(String(e?.body || "")))
          return itx.editReply("❌ 그 디스코드 계정은 이미 다른 학생에 연결돼 있어(DB 유니크). 한 계정은 한 명에게만 연결돼.");
        throw e;
      }
      if (!updated.length)
        return itx.editReply(`❌ 그사이 **${s.name}**(#${s.id})이 다른 계정에 연결됐어. \`/연결현황\`으로 확인해줘.`);

      const dmOk = await discordDM(target.id, linkRules.APPROVED_DM);
      // 같은 계정의 대기 신청은 승인으로 닫는다(§9.32.6) — 안 닫으면 처리 대기에 「연결 신청」이 계속 남는다(10/14 #50)
      let closedReqs = [];
      try { closedReqs = await linkApproval.closePendingFor({ discordId: target.id, studentId: s.id, actorId: itx.user.id }); }
      catch (e) { console.error("linkreq_close_on_command", e?.message); }
      try {
        await sbInsert("admin_audit", {
          actor_id: itx.user.id, actor_name: actor.label, action: "student.link",
          target: `student:${s.id}`, detail: { discord_id: String(target.id), discord_src: "app_link", dm: dmOk,
            student_id: s.id, role: actor.isOwner ? "owner" : "trainer", staff_id: actor.staffId ?? null,
            ...(closedReqs.length ? { request_id: closedReqs[0], closed_requests: closedReqs } : {}) },
        });
      } catch (e) { console.error("link_audit", e?.message); }
      await itx.editReply(
        `✅ 연결 완료 — **${s.name}**(#${s.id}) ↔ <@${target.id}>\n`
        + (closedReqs.length ? `🔗 대기 중이던 연결 신청 #${closedReqs.join(" · #")} 도 승인으로 닫았어.\n` : "")
        + (dmOk ? "📨 본인에게 안내 DM을 보냈어(앱 재로그인 안내)."
                : "⚠️ 안내 DM을 못 보냈어(DM 차단?). 앱에서 다시 로그인하라고 직접 알려줘."));
    } catch (e) {
      console.error("link_failed", e?.status || e?.message);
      await itx.editReply("❌ 연결 중 오류가 났어. 잠시 후 다시 시도해줘.");
    }
  });

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "연결해제") return;
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });
    const actor = await linkActor(itx);
    if (!actor.isOwner) return itx.reply({ content: "오너만 사용할 수 있어.", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      const picked = await resolveLinkStudent(itx.options.getString("수강생"), { linked: true });
      if (picked.error === "ambiguous")
        return itx.editReply("❌ 같은 이름의 연결된 수강생이 여러 명이야. 자동완성 목록에서 골라줘.");
      if (!picked.row) return itx.editReply("❌ 수강생을 찾을 수 없어. 자동완성 목록에서 골라줘.");
      const s = picked.row;
      if (!s.discord_id) return itx.editReply(`ℹ️ **${s.name}**(#${s.id})은 이미 미연결 상태야.`);
      await sbPatch("students", `id=eq.${s.id}`, { discord_id: null, discord_src: null });
      try {
        await sbInsert("admin_audit", {
          actor_id: itx.user.id, actor_name: actor.label, action: "student.unlink",
          target: `student:${s.id}`, detail: { prev_discord_id: String(s.discord_id), student_id: s.id, role: "owner",
            staff_id: actor.staffId ?? null },
        });
      } catch (e) { console.error("unlink_audit", e?.message); }
      await itx.editReply(`✅ 연결 해제 — **${s.name}**(#${s.id}). 재연결은 \`/연결승인\`으로.`);
    } catch (e) {
      console.error("unlink_failed", e?.status || e?.message);
      await itx.editReply("❌ 해제 중 오류가 났어. 잠시 후 다시 시도해줘.");
    }
  });

  // 연결 현황 — 활성·보류(앱 대상)를 기준으로 세고, 수료는 한 줄로 따로 센다. 미연결은 담당별 명단.
  function linkStatusText(rows, staffById) {
    const base = rows.filter((r) => r.status !== "done");
    const done = rows.filter((r) => r.status === "done");
    const linked = base.filter((r) => r.discord_id).length;
    const groups = {};
    for (const r of base.filter((x) => !x.discord_id)) {
      const t = staffById[r.trainer_id] || "담당없음";
      (groups[t] ||= []).push(r.name + (r.status === "paused" ? "(보류)" : ""));
    }
    let out = `📇 **수강생 계정 연결 현황** — 연결 **${linked}/${base.length}**명 (활성·보류 기준)\n`
      + `수료 ${done.length}명은 별도: 연결 ${done.filter((r) => r.discord_id).length}명\n`
      + (base.length - linked ? `\n**미연결 ${base.length - linked}명** (담당별)\n` : "\n미연결 없음 🎉\n");
    // 디스코드 2000자 제한 — 담당 한 줄이 넘치면 이름을 잘라 「… 외 n명」으로 닫는다.
    const LIMIT = 1900;
    for (const [t, names] of Object.entries(groups).sort((a, b) => b[1].length - a[1].length)) {
      const head = `**${t}** (${names.length}): `;
      const room = LIMIT - out.length - 1;
      if (room < head.length + 20) { out += "… (길어서 생략)\n"; break; }
      let line = head + names.join(", ");
      if (line.length > room) {
        const kept = []; let len = head.length + 12;   // 12 = " … 외 nn명" 여유
        for (const n of names) { if (len + n.length + 2 > room) break; kept.push(n); len += n.length + 2; }
        line = `${head}${kept.join(", ")} … 외 ${names.length - kept.length}명`;
      }
      out += line + "\n";
    }
    return out;
  }
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "연결현황") return;
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });
    if (!(await linkActor(itx)).allowed) return itx.reply({ content: LINK_DENY, ephemeral: true });
    await itx.deferReply({ ephemeral: true });
    try {
      // §24 대기 신청도 같이 보여준다 — 안 B(테이블)를 고른 이유가 「미처리 목록을 볼 수 있다」였다.
      // 조회 실패는 현황 전체를 막지 않는다(카드가 유실돼도 여기서 잔량이 보이는 게 이 줄의 목적).
      const [rows, staffById, pending] = await Promise.all([
        sbSelect("students", `select=id,name,status,trainer_id,discord_id${NOT_MERGED}&order=name.asc`),
        staffNameMap(),
        sbSelect("student_link_requests",
          "select=id,claimed_name,discord_id,created_at&status=eq.pending&order=created_at.asc&limit=20")
          .catch((e) => { console.error("linkreq_pending_list", e?.message); return null; }),
      ]);
      await itx.editReply(linkStatusText(rows, staffById));
      // 대기 목록은 **별도 메시지**로 보낸다 — linkStatusText 는 미연결 명단만으로 이미 1900자
      // 상한에 붙는다(현재 미연결 69명). 같은 메시지에 이어 붙이면 잘려서 안 보인다.
      let tail = null;
      if (pending === null) tail = "⚠️ 자가신청 대기 조회 실패(§24 DDL 미실행 가능성).";
      else if (pending.length)
        tail = `⏳ **자가신청 대기 ${pending.length}건** — 승인 카드의 버튼으로 처리\n`
          + pending.map((r) => `· #${r.id} 「${r.claimed_name}」 <@${r.discord_id}> · ${String(r.created_at).slice(5, 10)}`)
              .join("\n").slice(0, 1900);
      if (tail) await itx.followUp({ content: tail, ephemeral: true });
    } catch (e) {
      console.error("link_status_failed", e?.status || e?.message);
      await itx.editReply("❌ 조회 중 오류가 났어. 잠시 후 다시 시도해줘.");
    }
  });

  // ── /연결후보 : 서버 멤버 닉 ↔ 미연결 수강생 유사도 후보표 (조회 전용) ──
  //   ⚠️ **쓰기 0 · 자동 확정 0.** 표만 내고 연결은 사람이 /연결승인 으로 한다.
  //   멤버는 GUILD_ID(수강생·레슨생 역할이 있는 MRI ACADEMY 서버)에서 읽는다.
  //   모집단은 linkCandidateSet() 으로 **한 번만** 읽고 채점은 메모리에서 돈다 —
  //   멤버마다 DB 를 치면 수백 질의가 난다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "연결후보") return;
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });
    const actor = await linkActor(itx);
    if (!actor.allowed) return itx.reply({ content: LINK_DENY, ephemeral: true });
    const gid = process.env.GUILD_ID;
    if (!gid) return itx.reply({ content: "GUILD_ID 가 없어서 서버 멤버를 읽을 수 없어.", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      const min = itx.options.getNumber("최소점수") ?? LINKREQ_MIN_SCORE;
      const [set, guild] = await Promise.all([linkCandidateSet(), client.guilds.fetch(gid)]);
      if (!set.rows.length) return itx.editReply("미연결 수강생이 없어 — 후보를 낼 게 없네.");
      await guild.members.fetch();

      // 멤버 1명당 닉 3종(서버닉·글로벌명·유저명)을 채점하고 학생별 최고점만 남긴다.
      const best = new Map();       // studentId → { c, member, matched }
      const perMember = new Map();  // memberId  → Set(studentId)  — 한 멤버가 여러 학생과 걸리는지
      guild.members.cache.forEach((m) => {
        if (m.user.bot) return;
        const names = [...new Set([m.displayName, m.user.globalName, m.user.username].filter(Boolean))];
        for (const q of names) {
          for (const c of linkCandidatesFrom(set, String(q), { min, max: 3 })) {
            const prev = best.get(c.s.id);
            if (!prev || c.score > prev.c.score) best.set(c.s.id, { c, member: m, matched: q });
            let seen = perMember.get(m.id);
            if (!seen) { seen = new Set(); perMember.set(m.id, seen); }
            seen.add(c.s.id);
          }
        }
      });
      if (!best.size)
        return itx.editReply(`후보가 하나도 안 나왔어 (최소점수 ${min}). 숫자를 낮춰서 다시 해볼래?`);

      // 담당별로 묶는다. 한 멤버가 학생 2명 이상과 걸리면 「확인 필요」 — 자동 확정 금지의 핵심이다.
      const byTrainer = {};
      let warned = 0;
      for (const { c, member, matched } of best.values()) {
        const warn = (perMember.get(member.id) || new Set()).size > 1;
        if (warn) warned += 1;
        (byTrainer[c.trainer] ||= []).push(
          `· **${c.s.name}** #${c.s.id}${c.s.status === "paused" ? "(보류)" : ""}`
          + ` ← ${member.displayName} \`${member.id}\``
          + ` · 일치 ${Math.round(c.score * 100)}%`
          + (c.via ? ` · 별칭 「${c.via}」` : "")
          + (matched !== member.displayName ? ` · 「${matched}」 로 매칭` : "")
          + (warn ? " · ⚠️ **확인 필요**(이 멤버가 다른 수강생과도 걸림)" : ""));
      }
      const head = `🔎 **연결 후보** — 미연결 ${set.rows.length}명 중 **${best.size}명** 후보 있음`
        + ` · 서버 멤버 ${guild.members.cache.size}명 · 최소점수 ${min}`
        + (warned ? ` · ⚠️ 확인 필요 ${warned}건` : "") + "\n"
        + "자동 연결이 아니야 — 확인하고 `/연결승인` 으로 직접 연결해줘.\n";
      const blocks = Object.keys(byTrainer).sort().map((t) => `\n**[${t}]**\n` + byTrainer[t].join("\n"));

      // 디스코드 2000자 한도 — 1900자 단위로 나눠 보낸다(연결현황과 같은 방식).
      const parts = []; let buf = head;
      for (const b of blocks) {
        if (buf.length + b.length > 1900) { parts.push(buf); buf = ""; }
        buf += b;
      }
      if (buf.trim()) parts.push(buf);
      await itx.editReply(parts[0]);
      for (const p of parts.slice(1)) await itx.followUp({ content: p, ephemeral: true });
      console.log(`[linkcand] ${actor.label || "staff"} min=${min} members=${guild.members.cache.size} `
        + `unlinked=${set.rows.length} hit=${best.size} warn=${warned}`);
    } catch (e) {
      console.error("link_cand_failed", e?.status || e?.message);
      await itx.editReply("❌ 조회 중 오류가 났어. 잠시 후 다시 시도해줘.");
    }
  });

  // ── /연결신청 : 수강생 자가신청 → student_link_requests(pending) → 승인 카드 버튼 ──
  //   승인자 3명이 69명을 /연결승인 으로 일일이 치던 걸 「버튼 한 번」으로 줄인다.
  //   사람 승인은 그대로다 — 본인 확인 없이 신청이 곧 연결이 되면 남의 판수를 보게 된다.

  // 이름 유사도는 **Node 에서** 계산한다. pg_trgm 미설치라 SQL similarity() 를 못 쓰고,
  // 확장 설치는 DDL = 영구 Level 0 이라 그 게이트를 새로 열 이유가 없다.
  // 후보 모수가 미연결 70명 남짓이라 메모리 비교로 충분하다(요청당 1회).
  const normName = linkRules.normName;   // 트레이너 승인 이름 판정(§9.32)과 같은 정규화 — 한 벌
  function editDistance(a, b) {
    if (a === b) return 0;
    if (!a.length || !b.length) return Math.max(a.length, b.length);
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++)
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // 0~1 점수. 정확일치 1 · 한쪽이 다른 쪽을 포함 0.85 · 그 외 편집거리 정규화.
  function nameScore(q, cand) {
    const a = normName(q), b = normName(cand);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) return 0.85;
    return Math.max(0, 1 - editDistance(a, b) / Math.max(a.length, b.length));
  }
  // 임계값 미만은 후보에서 뺀다. 억지 후보를 3칸 채우는 게 오승인을 부른다 —
  // 후보 0건으로 띄우고 승인자가 /연결승인 으로 직접 지정하는 편이 안전하다.
  const LINKREQ_MIN_SCORE = 0.45;
  const LINKREQ_MAX_CANDS = 3;

  // 후보 = 미연결 수강생(수료 제외) + student_aliases. 별칭이 더 잘 맞으면 그 점수를 쓰고
  // 어느 별칭이 걸렸는지 카드에 적는다 — 승인자가 판단 근거를 봐야 한다.
  // 후보 모집단을 **한 번만** 읽는다. /연결후보 는 서버 멤버 수백 명을 돌려야 해서,
  // 예전처럼 호출마다 3질의를 치면 질의가 수백~수천 번 난다(멤버 200명 × 닉 3종 = 600회).
  async function linkCandidateSet() {
    const [rows, aliases, staffById] = await Promise.all([
      sbSelect("students",
        `select=id,name,status,trainer_id,pubg_name&discord_id=is.null&status=neq.done${NOT_MERGED}&order=name.asc&limit=500`),
      sbSelect("student_aliases", "select=student_id,alias&limit=500").catch(() => []),
      staffNameMap(),
    ]);
    const aliasBySid = {};
    for (const a of aliases) (aliasBySid[a.student_id] ||= []).push(a.alias);
    return { rows, aliasBySid, staffById };
  }
  // 순수 함수 — DB 를 치지 않는다. 같은 set 으로 여러 이름을 채점할 수 있다.
  function linkCandidatesFrom(set, claimed, { min = LINKREQ_MIN_SCORE, max = LINKREQ_MAX_CANDS } = {}) {
    return set.rows.map((s) => {
      let score = nameScore(claimed, s.name), via = null;
      for (const al of set.aliasBySid[s.id] || []) {
        const sc = nameScore(claimed, al);
        if (sc > score) { score = sc; via = al; }
      }
      return { s, score, via, trainer: set.staffById[s.trainer_id] || "담당없음" };
    }).filter((c) => c.score >= min)
      .sort((a, b) => b.score - a.score || a.s.id - b.s.id)
      .slice(0, max);
  }
  async function linkReqCandidates(claimed) {
    return linkCandidatesFrom(await linkCandidateSet(), claimed);
  }

  // 승인 카드 게시처: LINK_APPROVAL_CHANNEL_ID → 실패·미설정이면 오너 DM 폴백.
  // ⚠️ 카드에 **수강생 실명**이 뜬다. 반드시 운영진만 보이는 비공개 채널이어야 한다 —
  //    수강생이 볼 수 있는 채널에 걸면 명부가 통째로 새어 나간다.
  // 상태는 DB 행이 들고 있어 재기동을 넘긴다(payreq 패턴) — customId 에는 id 만 싣는다.
  // 경고(2026-10-01 · 성을 뺀 두 글자 신청이 다른 수강생으로 승인된 사고) — 입력한 이름이 명부와 똑같지 않거나
  //   같은 점수 후보가 둘 이상이면 카드 위에 적는다. 디스코드 이름 · 배그 닉을 나란히 보고 누르게 한다.
  function linkReqWarnings(claimed, cands) {
    const out = [];
    if (!cands.length) return out;
    const top = cands[0];
    if (top.score < 1) out.push(`⚠️ 입력한 이름 「${claimed}」 이 명부 이름 「${top.s.name}」 과 똑같지 않아요 — 성까지 맞는지 확인하고 눌러주세요`);
    const tied = cands.filter((c) => c.score === top.score).length;
    if (tied > 1) out.push(`⚠️ 같은 점수 후보가 ${tied}명이에요 — 디스코드 이름 · 배그 닉으로 누구인지 확인하세요`);
    return out;
  }
  async function postLinkReqCard(req, user, cands, note = null) {
    // 이름이 명부와 똑같은 후보만 바로 승인 버튼 · 다르면 「⚠ 이름 다름」 → 확인 단계(§9.56 · 11/4 #71)
    const btns = cands.map((c) => {
      const b = linkRules.cardButton(req.id, req.claimed_name, c.s);
      return new ButtonBuilder().setCustomId(b.customId).setLabel(b.label).setStyle(ButtonStyle[b.style]);
    });
    btns.push(new ButtonBuilder().setCustomId(`linkreq_no:${req.id}`)
      .setLabel("❌ 거절").setStyle(ButtonStyle.Danger));
    const payload = {
      content:
        (note ? `${note}\n` : "")
        + (linkRules.mismatchBanner(req.claimed_name, cands) ? `${linkRules.mismatchBanner(req.claimed_name, cands)}\n` : "")
        + `🔗 **계정 연결 신청 #${req.id}**\n`
        + `· 신청자: <@${user.id}> · 디스코드 이름 \`${user.username || req.discord_tag || "?"}\`\n`
        + `· 입력한 이름: **${req.claimed_name}**\n`
        + linkReqWarnings(req.claimed_name, cands).map((w) => `${w}\n`).join("")
        + (cands.length
          ? "· 후보 (이름 유사도 · 미연결만):\n" + cands.map((c, i) =>
              `  ${i + 1}. **${c.s.name}** #${c.s.id} · 배그 ${c.s.pubg_name || "없음"} · ${c.trainer}`
              + (c.s.status === "paused" ? " (보류)" : "")
              + ` · 일치 ${Math.round(c.score * 100)}%`
              + (c.via ? ` · 별칭 「${c.via}」 로 매칭` : "")).join("\n")
          : "· ⚠️ **후보 없음** — 입력한 이름이 명부와 맞지 않아요.\n"
            + "  본인 확인 후 `/연결승인` 으로 직접 지정하세요.")
        + "\n\n승인 버튼을 누르면 그 수강생으로 **연결이 확정**되고 신청자에게 DM이 갑니다."
        + "\n트레이너는 자기 담당 수강생이고 입력한 이름이 명부와 똑같은 한 명일 때만 승인 · 거절할 수 있어요",
      components: [new ActionRowBuilder().addComponents(btns)],   // 후보 3 + 거절 = 최대 4개(한 행 한도 5)
    };
    const chId = process.env.LINK_APPROVAL_CHANNEL_ID;
    if (chId) {
      try {
        const ch = await client.channels.fetch(chId);
        if (ch?.isTextBased?.()) { await ch.send(payload); return true; }
        console.error("linkreq_card_not_text_channel", chId);
      } catch (e) { console.error("linkreq_card_channel", e?.message); }
    }
    if (process.env.MRI_OWNER_ID) {
      try {
        const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
        await owner.send(payload);
        return true;
      } catch (e) { console.error("linkreq_card_dm", e?.message); }
    }
    return false;
  }

  // 앱 입금 신청 승인 카드 — /결제신청 의 payreqSubmit 과 **버튼이 같다**(payreq_ok·payreq_no).
  //   카드 본문만 다르다: 앱 신청은 PUBG 실존 조회·채널 선택이 없고 대신 입금자명이 있다.
  //   payreqSubmit 을 고쳐 쓰지 않는 이유 — 돌고 있는 봇 경로를 건드리지 않으려는 것이다.
  //   승인 뒤 본표 편입은 §18d payreq_apply 트리거가 두 입구를 구분하지 않고 똑같이 한다.
  //   2026-09-30 묶음(계약 §9.5 · 오너 OK): 수량(「33판 × 3 = 99판」) · 카드(그로블 주문번호 · 수수료 줄) ·
  //   현금영수증(번호 **원문은 이 카드에만** · 10만원 이상인데 번호가 없으면 「자진발급 필요」) + 「현금영수증 발급함」 버튼.
  //   opts.note — 다시 띄운 카드 표시(runPayreqResend · 예: 「정정 뒤 다시 보냄」).
  payreqPortalCard = async (req, opts = {}) => {
    if (!process.env.MRI_OWNER_ID) return closedTrainers.noticeMiss("결제 신청 승인 글", closedTrainers.NO_OWNER);
    try {
      const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
      const units = await payreqIntake.loadProducts();
      const card = payreqIntake.methodOf(req) === "card";
      const rows = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`payreq_ok:${req.id}`).setLabel("✅ 승인").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`payreq_no:${req.id}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
      )];
      const cr = payreqIntake.receiptOwnerLine(req);
      if (cr && !req.cash_receipt_issued_at) rows.push(payreqReceiptRow(req.id));
      // 「입금 받음」(계약 §9.40 · 오너 10/19) — 트레이너가 통장 입금을 대신 올린 신청. 버튼 · 승인 뒤 길은 앱 신청과 같다.
      //   머리만 다르다: 누가 올렸는지(트레이너) · 수강생 디코 닉. 레벨 테스트는 kind 「상담」이라 상품 이름을 바꿔 보인다.
      const fromTrainer = opts.from === "trainer" || String(req.requested_by || "").startsWith("trainer:");
      const fromGroble = opts.from === "groble" || String(req.requested_by || "").startsWith("groble:");
      const head = fromTrainer
        ? `**입금 받음 #${req.id}** (트레이너 ${opts.requesterName || req.trainer_name || "-"}${opts.note ? ` · ${opts.note}` : ""})`
        : fromGroble
          ? `**그로블 결제 승인 요청 #${req.id}** (${req.requested_by === "groble:owner" ? "관리 화면" : "웹훅"}${opts.note ? ` · ${opts.note}` : ""})`
          : `**${card ? "카드 결제 신청" : "입금 신청"} #${req.id}** (앱${opts.note ? ` · ${opts.note}` : ""})`;
      const what = req.kind === "상담" ? "레벨 테스트" : payreqIntake.productText(req, units);
      // 카드 결제에서 확인할 것(별명으로 찾은 사람 · 비슷한 신청 · 정가와 다름) — 못 읽어도 카드는 보낸다
      const oldPrice = payreqIntake.oldPriceLine(req);
      const notes = [...(oldPrice ? [`**${oldPrice}**`] : []), ...(opts.lines || []), ...(card ? await require("./groble-webhook.cjs").cardNotes(sbSelect, req).catch((e) => { console.error("payreq_card_notes", e?.status || e?.message); return []; }) : [])];
      await owner.send({
        // 돈 문구라 이모지를 뺀다(ui-copy §2 — 💰 는 돈을 가볍게 만든다). /결제신청 카드의 💰 는
        // 전수 교체 금지라 그대로 둔다 — 두 카드 머리가 다른 게 오히려 입구 구분이 된다.
        content: head
          + `\n· 학생: **${req.student_name}**${fromTrainer && opts.nick && opts.nick !== req.student_name ? ` (디코 ${opts.nick})` : ""}`
          + (fromTrainer ? `\n· 명부: #${req.student_id}` : "")
          + `\n· 상품: ${what} · **${won(req.amount)}원**`
          + `\n· ${card ? "결제일" : "입금일"}: ${card && payreqPaidOn.dayUnknown(req) ? "**모름**(그로블 알림이 오면 채워져. 먼저 승인하려면 「결제한 날 고치기」에 적어줘)" : req.paid_on}`
          + (card
              ? `\n· 그로블 주문번호: ${req.deposit_ref || "-"}\n· 채널: ${channelLine("groble", req.amount)}`
              : `\n· 채널: 계좌이체${req.memo ? `\n· 메모: ${req.memo}` : ""}`)
          + (cr ? `\n· ${cr}` : "")
          + notes.map((n) => `\n· ${n}`).join("")
          + (card ? "\n· 그로블 판매 내역에서 주문번호와 금액을 확인하고 승인해줘" : "\n· 통장에 들어왔는지 먼저 확인하고 승인해줘"),
        components: rows,
      });
      return true;
    } catch (e) { console.error("payreq_portal_dm", e?.message); return false; }
  };

  // 앱 판수 조정 요청 승인 카드(계약 §9.10 · §46 · 오너 지시 2026-09-30).
  //   트레이너는 판수를 직접 고치지 않는다 — 이 카드의 승인만 판수를 움직인다. 승인 · 반려는 §46
  //   decide_games_adjustment 한 번(요청 줄을 잠그고 pending 일 때만) — 두 번 눌러도 한 번만 들어간다.
  //   반려 = 요청한 트레이너 DM(오너 지시). 승인 = 판수 기록 + 부족 점검(§45) · 트레이너 DM 없음(앱 목록에 뜬다).
  const adjDeltaText = (d) => `${Number(d) > 0 ? "+" : "−"}${Math.abs(Number(d))}판`;
  const adjreqGrantRow = (id) => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`adjreq_free:${id}`).setLabel("무료로 드림").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`adjreq_back:${id}`).setLabel("수업 문제로 돌려드림").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`adjreq_no:${id}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger));
  adjreqPortalCard = async (a) => {
    if (!process.env.MRI_OWNER_ID) return closedTrainers.noticeMiss("회차 고치기 승인 글", closedTrainers.NO_OWNER);
    try {
      const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
      // 회차를 넣어 주는 요청이면 무엇인지 고르고 승인한다(§9.91.9) — 규칙과 이용 기간이 달라진다. 특정 수업 정정은 종전 그대로
      const row = Number(a.remainingDelta) > 0 && !a.hasTarget ? adjreqGrantRow(a.id) : new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`adjreq_ok:${a.id}`).setLabel("✅ 승인").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`adjreq_no:${a.id}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
      );
      const after = a.remainingNow == null ? null : Number(a.remainingNow) + Number(a.remainingDelta);
      await owner.send({
        content: `**판수 조정 요청 #${a.id}** (앱)\n· 수강생: **${a.studentName}** (#${a.studentId})`
          + `\n· 트레이너: ${a.trainerName}`
          + `\n· 종류: ${a.kindLabel} · 남은 판수 **${adjDeltaText(a.remainingDelta)}**`
          + `\n· 날짜: ${a.playedAt}${a.hasTarget ? " (고칠 수업 날짜)" : ""}`
          + `\n· 사유: ${a.reason}`
          + (a.remainingNow == null ? ""
            : `\n· ${a.trainerName} 기준 지금 ${a.remainingNow}판 → 승인하면 ${after}판`),
        components: [row],
      });
      return true;
    } catch (e) { console.error("adjreq_card_dm", e?.message); return false; }
  };
  const ADJREQ_PICK_MARK = "\n\n**수업 문제로 돌려드림** —";
  // 판수 맞추기 묶음 카드(계약 §9.41.2) — 「줄별 반려」 고르기(여러 개) · [남은 줄 전체 승인] · [전부 반려].
  //   결정은 ledger-reconcile.decide(줄마다 §46 한 번 · 두 번 눌러도 한 번). 다 끝나면 올린 트레이너에게 결과 DM(존댓말).
  const reconcileRows = (b) => {
    const pending = b.items.filter((i) => i.status === "pending");
    if (!pending.length) return [];
    return [
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`recon_rej:${b.id}`)
        .setPlaceholder("줄별 반려 — 틀린 줄을 골라줘").setMinValues(1).setMaxValues(pending.length)
        .addOptions(pending.slice(0, 25).map((it) => ({ label: `${it.name} · ${ledgerReconcile.deltaText(it.delta)}`.slice(0, 100), value: String(it.requestId) })))),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`recon_all:${b.id}`).setLabel("✅ 남은 줄 전체 승인").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`recon_none:${b.id}`).setLabel("❌ 전부 반려").setStyle(ButtonStyle.Danger)),
    ];
  };
  reconcilePortalCard = async (b) => {
    if (!process.env.MRI_OWNER_ID) return closedTrainers.noticeMiss("회차 대조 글", closedTrainers.NO_OWNER);
    try {
      const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
      await owner.send({ content: ledgerReconcile.cardText(b).slice(0, 1990), components: reconcileRows(b) });
      return true;
    } catch (e) { console.error("reconcile_card_dm", e?.message); return false; }
  };
  client.on("interactionCreate", async (itx) => {
    if (!(itx.isButton() || itx.isStringSelectMenu())) return;
    const m = String(itx.customId || "").match(/^recon_(rej|all|none):(\d+)$/);
    if (!m) return;
    if (!isMriOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    if (!reconcile) return itx.reply({ content: "판수 맞추기 준비 전이야.", ephemeral: true });
    try { await itx.deferUpdate(); } catch (e) { console.error("recon_defer", e?.message); return; }
    const opts = m[1] === "rej" ? { rejectIds: (itx.values || []).map(Number) } : m[1] === "all" ? { approveRest: true } : { rejectAll: true };
    let out;
    try { out = await reconcile.decide(m[2], opts); }
    catch (e) {
      console.error("recon_decide", e?.message);
      return itx.followUp({ content: `#${m[2]} 처리 중 오류가 났어 — 처리된 줄만 반영됐어. 카드를 다시 눌러줘`, ephemeral: true }).catch(() => {});
    }
    if (out.error) return itx.editReply({ content: `판수 맞추기 #${m[2]} — 묶음을 못 찾았어(${out.error})`, components: [] }).catch(() => {});
    const b = out.batch;
    const ids = b.items.filter((i) => i.status === "approved").map((i) => i.studentId);
    if (ids.length) gamesShort.check(ids);                 // §45 — 승인으로 음수가 되면 바로
    await itx.editReply({ content: ledgerReconcile.cardText(b).slice(0, 1990), components: reconcileRows(b) }).catch(() => {});
    if (!b.items.some((i) => i.status === "pending")) {
      try {
        const tr = (await sbSelect("staff", `select=discord_id&id=eq.${b.trainerId}&limit=1`))[0];
        await discordDM(tr?.discord_id, ledgerReconcile.trainerResultText(b));
      } catch (e) { console.error("recon_trainer_dm", e?.message); }
    }
  });

  client.on("interactionCreate", async (itx) => {
    if (!(itx.isButton() || itx.isStringSelectMenu())) return;
    const m = String(itx.customId || "").match(/^adjreq_(ok|no|free|back|backsel):(\d+)$/);
    if (!m) return;
    if (!isMriOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    const approve = m[1] !== "no", reqId = Number(m[2]);
    const base = String(itx.message?.content || `판수 조정 요청 #${reqId}`).split(ADJREQ_PICK_MARK)[0];
    try { await itx.deferUpdate(); } catch (e) { console.error("adjreq_defer", e?.message); return; }
    // 「수업 문제로 돌려드림」 — 어느 결제의 회차인지 먼저 고른다
    if (m[1] === "back") {
      let list = [];
      try { const r = await lessonGrants.request(reqId); list = r ? await lessonGrants.payments(r.student_id) : []; }
      catch (e) { console.error("adjreq_payments", e?.status || e?.message); return itx.followUp({ content: "결제 목록을 못 읽었어 — 다시 눌러줘", ephemeral: true }).catch(() => {}); }
      if (!list.length) return itx.followUp({ content: "이 수강생의 결제 기록을 못 찾았어 — 「무료로 드림」이나 반려로 처리해줘", ephemeral: true }).catch(() => {});
      const menu = new StringSelectMenuBuilder().setCustomId(`adjreq_backsel:${reqId}`).setPlaceholder("어느 결제의 회차인지 골라줘")
        .addOptions(list.slice(0, 25).map((p) => ({ value: String(p.enrollmentId),
          label: (p.enrollmentId < 0 ? `예전부터 이어 온 회차 ${p.games}회` : `#${p.enrollmentId} · ${p.games}회 · ${p.paidOn ? `결제 ${p.paidOn}` : `등록 ${p.registeredOn}`}`).slice(0, 100),
          description: `${p.trainerName || "담당 없음"} · ${p.newRule ? `${p.endsOn}까지` : "이용 기간 없음"}`.slice(0, 100) })));
      return itx.editReply({ content: `${base}${ADJREQ_PICK_MARK} 원래 결제를 고르면 바로 들어가`, components: [new ActionRowBuilder().addComponents(menu), adjreqGrantRow(reqId)] }).catch(() => {});
    }
    let out = null;
    try {
      out = m[1] === "free" || m[1] === "backsel"
        ? await lessonGrants.approve(reqId, m[1] === "free" ? { type: "free" } : { type: "return", enrollmentId: Number(itx.values?.[0]) }, { staff: { actorId: itx.user.id, name: itx.user.username } })
        : await sbRpc("decide_games_adjustment", { p_request_id: reqId, p_approve: approve, p_decided_by: "owner" });
    }
    catch (e) {
      if (e.stop && e.code === "already_decided") return itx.editReply({ content: `${base}\n→ 이미 처리된 요청이야(${e.was})`, components: [] }).catch(() => {});
      console.error("adjreq_decide", e?.status || e?.message);
      return itx.followUp({ content: `#${reqId} 처리 중 오류가 났어. 판수는 안 바뀌었어 — 다시 눌러줘`, ephemeral: true }).catch(() => {});
    }
    if (out?.error === "already_decided")
      return itx.editReply({ content: `${base}\n→ 이미 처리된 요청이야(${out.status})`, components: [] }).catch(() => {});
    if (out?.error)
      return itx.editReply({ content: `${base}\n→ 요청을 찾지 못했어(${out.error})`, components: [] }).catch(() => {});

    if (approve) {
      gamesShort.check([out.studentId]);                  // 판수 부족 알림(§45) — 승인으로 음수가 되면 바로
      return itx.editReply({
        content: `${base}\n→ **승인${m[1] === "free" ? " · 무료로 드림" : m[1] === "backsel" ? " · 수업 문제로 돌려드림" : ""}** · 기록 #${out.sessionId} · 지금 ${out.remainingAfter}판`, components: [],
      }).catch(() => {});
    }
    // 반려 — 요청한 트레이너에게 DM(오너 지시). 실패해도 반려는 끝났다 — 카드에 적는다.
    let dmOk = false;
    try {
      const [st, tr] = await Promise.all([
        sbSelect("students", `select=name&id=eq.${out.studentId}&limit=1`),
        sbSelect("staff", `select=discord_id&id=eq.${out.trainerId}&limit=1`),
      ]);
      const label = { correction: "정정", compensation: "보상", late_cancel: "늦은 취소", no_show: "노쇼", other: "기타" }[out.kind] || "조정";
      dmOk = await discordDM(tr[0]?.discord_id,
        `판수 조정 반려 — ${st[0]?.name || "수강생"} ${label} ${adjDeltaText(out.remainingDelta)} · 궁금하면 오너에게 물어봐`);
    } catch (e) { console.error("adjreq_reject_dm", e?.message); }
    return itx.editReply({
      content: `${base}\n→ **반려** · ${dmOk ? "트레이너에게 알렸어" : "트레이너 DM 실패 — 직접 알려줘"}`, components: [],
    }).catch(() => {});
  });

  // ── 신청 창구 카드 · DM(docs/intake-design.md §3 · §6 · PR-2 · PR-3 · 오너 결정 4 · 5 · 7) ──
  //   카드 그리기 · 상태 전이 · DM 문구는 intake-cards.cjs(시험 scripts/intake-cards.test.cjs). 흐름(intakeFlow)은 모듈 레벨에서
  //   만든다(봇 없이도 트레이너 앱 라우트가 상태를 바꾼다) — 여기는 버튼 · 중계 배선만.
  //   [맡기] = 활성 트레이너 · 원장(먼저 누른 한 명) · [배정] [입금 확인] [보호자 동의 확인함] [닫기] = 오너 전용 · [답장] = 오너 · 맡은 트레이너.
  const INTAKE_OWNER_ONLY = ["asg", "asgsel", "dep", "gv", "close", "closesel"];
  const intakeReplyText = {
    claim: (o) => (o.ok ? "맡았어 — 트레이너 앱에서 레벨 테스트 시간을 넣어줘. 넣으면 신청자에게 안내 DM 이 가"
      : o.code === "taken" ? (o.mine ? "이미 네가 맡은 신청이야" : `이미 ${o.by || "다른 트레이너"}가 맡았어`)
      : o.code === "closed" ? "닫힌 신청이야" : o.code === "not_staff" ? "활성 트레이너만 맡을 수 있어" : o.code === "paused" ? "지금은 새 신청을 받지 않는 상태야(원장 확인)" : "신청을 못 찾았어"),
    asgsel: (o) => (o.ok ? (o.same ? `이미 ${o.trainer.name}가 맡고 있어` : `${o.trainer.name}에게 배정했어 — 카드를 보냈어`)
      : o.code === "locked" ? `지금 상태(${o.status || "?"})에서는 배정을 바꿀 수 없어 — 레벨 테스트 칸이 잡힌 뒤에는 트레이너 앱에서 칸부터 옮겨줘`
      : o.code === "bad_trainer" ? "그 트레이너는 지금 고를 수 없어" : "신청을 못 찾았어"),
    dep: (o) => (o.ok ? `입금 확인 끝 — 결제 요청 #${o.reqId}${o.paymentId ? ` · 본표 payments #${o.paymentId}` : " · 본표 반영은 일일 미반영 알림이 다시 봐"}`
        + (o.dmOk ? " · 신청자에게 확정 DM 보냄" : " · ⚠️ 신청자 DM 이 안 닿았어 — 직접 연락해줘")
      : o.code === "already" ? "이미 입금 확인된 신청이야"
      : o.code === "not_booked" ? `레벨 테스트 시간이 아직 안 잡혔어(${o.status}) — 트레이너가 앱에서 칸을 넣은 뒤에 눌러줘`
      : o.code === "booking_gone" ? `레벨 테스트 칸이 살아 있지 않아(${o.bookingStatus || "없음"}) — 칸부터 다시 잡아줘`
      : o.code === "approve_failed" ? `결제 요청 #${o.reqId} 승인이 DB 에서 막혔어${o.why ? ` — ${o.why}` : ""}\n요청은 pending 그대로야. 원인을 고친 뒤 다시 누르면 같은 요청으로 다시 해`
      : o.code === "request_closed" ? `결제 요청 #${o.reqId} 이 ${o.reqStatus} 상태라 여기서 못 이어가 — 요청을 먼저 봐줘`
      : o.code === "no_price" ? "레벨 테스트비 정가를 못 읽었어(config/payments.js) — 결제 트랙에 확인해줘"
      : o.code === "busy" ? "처리 중이야 — 잠깐 뒤에 카드를 봐줘" : "신청 · 명부 · 담당 연결을 못 찾았어"),
    closesel: (o) => (o.ok ? `닫았어${o.cancelled ? ` · 레벨 테스트 칸도 취소 · 신청자 DM ${o.dmSent ? "보냄" : "안 닿음 — 직접 알려줘"}` : ""}`
        + (o.paid ? " — 입금 확인된 신청이라 환불은 따로 처리해줘" : "")
      : o.code === "cancel_window_passed" ? `레벨 테스트(${o.when})가 3시간 안이라 칸을 취소할 수 없어 — 끝나면 트레이너 앱에서 「완료」나 노쇼로 닫아줘`
      : o.code === "cancel_failed" ? "레벨 테스트 칸 취소가 안 됐어 — 카드 상태를 보고 다시 해줘"
      : o.code === "not_open" ? `이미 끝난 신청이야(${o.status || "?"})` : "신청을 못 찾았어"),
    gv: (o) => (o.ok ? "보호자 동의 확인으로 적었어 — 이제 트레이너가 앱에서 등록할 수 있어"
      : o.code === "already" ? "이미 확인된 신청이야" : o.code === "not_minor" ? "미성년 신청이 아니야" : "신청을 못 찾았어"),
    replym: (o) => (o.ok ? "보냈어" : o.code === "dm_failed" ? "신청자에게 DM 이 안 닿았어 — 디스코드에서 직접 찾아서 연락해줘"
      : o.code === "not_assignee" ? "맡은 트레이너 · 오너만 답장할 수 있어" : o.code === "empty" ? "보낼 말이 비어 있어" : "신청을 못 찾았어"),
  };
  client.on("interactionCreate", async (itx) => {
    if (!(itx.isButton() || itx.isStringSelectMenu() || itx.isModalSubmit())) return;
    const m = String(itx.customId || "").match(/^intake_(claim|asg|asgsel|dep|gv|close|closesel|reply|replym):(\d+)$/);
    if (!m) return;
    const action = m[1], appId = Number(m[2]);
    if (!hasSupabase()) return itx.reply({ content: "DB 연동 준비 전이야.", ephemeral: true });
    if (INTAKE_OWNER_ONLY.includes(action) && !isMriOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    try {
      // 모달 · 선택 메뉴는 첫 응답이어야 해서 DB 를 보기 전에 연다
      if (action === "reply") {
        const modal = new ModalBuilder().setCustomId(`intake_replym:${appId}`).setTitle(`신청 #${appId} 에 답장`);
        modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("t")
          .setLabel("신청자에게 보낼 말(봇 DM 으로 가요)").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1500)));
        return await itx.showModal(modal);
      }
      if (action === "close") {
        return await itx.reply({ content: `신청 #${appId} 을 닫을 이유를 골라줘`,
          components: [require("./intake-cards.cjs").closeReasonRow(appId)], ephemeral: true });
      }
      if (action === "asg") {
        await itx.deferReply({ ephemeral: true });
        const opts = await intakeFlow.trainerOptions();
        if (!opts.length) return await itx.editReply("고를 수 있는 트레이너가 없어(활성 · 디스코드 연결).");
        return await itx.editReply({ content: `신청 #${appId} 을 맡길 사람을 골라줘`,
          components: [require("./intake-cards.cjs").selectRow(`intake_asgsel:${appId}`, "맡길 트레이너", opts)] });
      }
      const inPlace = action === "asgsel" || action === "closesel";     // 개인 안내(선택 메뉴)를 그 자리에서 결과로 바꾼다
      if (inPlace) await itx.deferUpdate(); else await itx.deferReply({ ephemeral: true });
      let out;
      if (action === "claim") out = await intakeFlow.claim({ appId, actorDiscordId: itx.user.id });
      else if (action === "asgsel") out = await intakeFlow.assign({ appId, trainerId: Number(itx.values?.[0]) });
      else if (action === "dep") out = await intakeFlow.confirmDeposit({ appId, actorDiscordId: itx.user.id });
      else if (action === "gv") out = await intakeFlow.guardianVerify({ appId, actorDiscordId: itx.user.id });
      else if (action === "closesel") out = await intakeFlow.close({ appId, reason: String(itx.values?.[0] || "") });
      else if (action === "replym") out = await intakeFlow.reply({ appId, actorDiscordId: itx.user.id, text: itx.fields.getTextInputValue("t") });
      const text = `#${appId} ${intakeReplyText[action](out)}`;
      return await itx.editReply(inPlace ? { content: text, components: [] } : text);
    } catch (e) {
      console.error("intake_itx", action, e?.status || "", e?.message);
      const msg = `#${appId} 처리 중 오류가 났어 — 카드 상태를 보고 다시 눌러줘`;
      if (itx.deferred || itx.replied) return itx.editReply({ content: msg, components: [] }).catch(() => {});
      return itx.reply({ content: msg, ephemeral: true }).catch(() => {});
    }
  });
  // 신청자 → 봇 DM 중계(열린 신청이 있는 사람만 · 본문은 로그에 남기지 않는다)
  client.on("messageCreate", async (msg) => {
    if (msg.author?.bot || msg.guild || !intakeFlow || !hasSupabase()) return;
    try {
      const out = await intakeFlow.relayIn({ authorId: msg.author.id, text: msg.content || "",
        attachments: [...(msg.attachments?.values?.() || [])].map((a) => a.url) });
      if (out.relayed) console.log(`[intake] 신청 #${out.appId} DM 중계 → ${out.n}명`);
    } catch (e) { console.error("intake_relay", e?.status || "", e?.message); }
  });
  // 웹 신청 봇 DM(§9.57)에 온 답장 → 그 신청 카드 스레드(봇이 DM 을 보낸 사람만 · 본문은 로그에 남기지 않는다)
  client.on("messageCreate", async (msg) => {
    if (msg.author?.bot || msg.guild || !intakeDm || !hasSupabase()) return;
    try {
      await intakeDm.relayIn({ authorId: msg.author.id, text: msg.content || "", attachments: [...(msg.attachments?.values?.() || [])].map((a) => a.url) });
    } catch (e) { console.error("intake_dm_relay", e?.status || e?.code || "", e?.message); }
  });

  // 연결 신청 접수 — /연결신청(디스코드)과 앱의 연결 대기 화면이 **같은 함수**를 쓴다.
  // 두 입구가 갈라지면 한쪽만 고쳐져 어긋나므로 한 벌로 둔다(2026-09-26 오너 지시).
  // discord_id 는 호출자가 이미 확인한 값만 받는다 — 앱 쪽은 student-portal.cjs 가
  // x-discord-token 을 /users/@me 로 재검증해 넘긴다(요청 본문으로 받지 않는다).
  linkReqIntake = async ({ discordId, discordTag, claimedName }) => {
    if (!hasSupabase()) return { ok: false, code: "unavailable" };
    const claimed = String(claimedName || "").trim().slice(0, 40);
    if (claimed.length < 2) return { ok: false, code: "name_too_short" };

    // 이미 연결된 계정이면 신청 자체가 불필요 — 앱에서 바로 로그인된다.
    const mine = await sbSelect("students",
      `select=id,name&discord_id=eq.${encodeURIComponent(discordId)}&limit=1`);
    if (mine.length) return { ok: false, code: "already_linked", studentName: mine[0].name };

    let req;
    try {
      req = await sbInsert("student_link_requests", {
        discord_id: String(discordId), discord_tag: discordTag || null, claimed_name: claimed,
      });
    } catch (e) {
      // §24 pending 부분 유니크(idx_linkreq_pending_one) 위반 = 이미 대기 중인 신청이 있다.
      if (e?.status === 409 || /23505|idx_linkreq_pending_one/.test(String(e?.body || "")))
        return { ok: false, code: "already_pending" };
      // §24 DDL 미실행이면 여기로 떨어진다. 진단은 **콘솔에만** — 수강생 화면에 섹션 번호를 노출하지 않는다.
      console.error("linkreq_insert (§24 DDL 미실행 가능성)", e?.message);
      return { ok: false, code: "insert_failed" };
    }

    // 후보 산출이 실패해도 신청은 유효하다 — 후보 0건 카드로 넘기고 승인자가 수동 지정한다.
    const cands = await linkReqCandidates(claimed)
      .catch((e) => { console.error("linkreq_candidates", e?.message); return []; });
    // 카드에 <@id> 멘션과 이름을 싣기 위해 유저를 한 번 조회한다. 실패해도 id 만으로 게시한다.
    let user = { id: String(discordId), username: discordTag || null };
    try { user = await client.users.fetch(String(discordId)); } catch (_) {}
    const posted = await postLinkReqCard(req, user, cands);
    console.log(`[linkreq] intake #${req.id} src=${discordTag ? "app" : "discord"} cands=${cands.length} posted=${posted}`);
    return { ok: true, reqId: req.id, claimed, posted };
  };

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "연결신청") return;
    if (!hasSupabase())
      return itx.reply({ content: "지금은 연결 신청을 받을 수 없어요. 잠시 후 다시 해볼까요?\n"
        + "계속 안 되면 이무리 원장님께 편하게 물어보세요 💬", ephemeral: true });
    const claimed = (itx.options.getString("이름") || "").trim().slice(0, 40);
    if (claimed.length < 2)
      return itx.reply({ content: "등록할 때 쓴 이름을 적어주세요 — 2자 이상이면 돼요 ✏️", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      const out = await linkReqIntake({
        discordId: itx.user.id, discordTag: itx.user.username || null, claimedName: claimed,
      });
      if (!out.ok) {
        if (out.code === "already_linked")
          return itx.editReply(`이미 연결돼 있어요! 🎉 **${out.studentName}** 님으로 되어 있어요.\n`
            + "앱에서 바로 로그인하면 남은 수업 회차와 수업 기록이 보여요 🔓");
        if (out.code === "already_pending")
          return itx.editReply("이미 신청이 접수돼 있어요! 운영진이 확인하면 DM으로 알려드릴게요 💬\n"
            + "조금만 기다려 주세요.");
        if (out.code === "name_too_short")
          return itx.editReply("등록할 때 쓴 이름을 적어주세요 — 2자 이상이면 돼요 ✏️");
        return itx.editReply("신청이 저장되지 않았어요. 잠시 후 다시 해볼까요?\n"
          + "계속 안 되면 이무리 원장님께 편하게 물어보세요 💬");
      }
      await itx.editReply(
        `거의 다 왔어요! 🎉 연결 신청을 받았어요 (#${out.reqId} · 적어주신 이름 「${out.claimed}」)\n`
        + "운영진이 확인하면 DM으로 알려드릴게요 💬\n"
        + "확인이 끝나면 앱에서 다시 로그인하면 바로 보여요.\n"
        // 카드 게시 실패는 우리 쪽 사정이다 — 수강생에게 경고로 던지지 않고 창구만 열어 둔다.
        + (out.posted ? "" : "\n확인이 조금 늦어질 수 있어요. 급하면 이무리 원장님께 편하게 물어보세요."));
    } catch (e) {
      console.error("linkreq_failed", e?.status || e?.message);
      await itx.editReply("잠깐 문제가 생겼어요. 잠시 후 다시 해볼까요?");
    }
  });

  // ── /연결신청 승인·거절 버튼 — 판정 · 처리는 link-approve.cjs 한 벌(계약 §9.32 · 2026-10-04) ──
  //   권한은 채널이 아니라 **staff 명부**(linkActor)가 기준이라, 채널 카드에서도 DM 폴백 카드에서도 같은 규칙이 돈다.
  //   원장 = 후보 누구나 · 트레이너 = 자기 담당 · 입력 이름이 명부와 똑같은 한 명 · 미연결일 때만(거절도 같은 조건).
  //   먼저 누른 사람만 — 신청을 「대기 → 승인/거절」로 먼저 잡고(조건부) 그다음 기록에 붙인다(조건부 + §11 부분 유니크).
  //   트레이너가 못 누르는 버튼은 **카드를 그대로 두고** 누른 사람에게만 알린다(원장이 이어서 처리).
  const linkApproval = linkRules.createLinkApproval({ sbSelect, sbPatch, sbInsert, discordDM });
  const welcomeGuide = require("./welcome-guide.cjs").createWelcome({
    sbSelect, sbInsert, opsSet: opsStateSet, discordDM,
    // opsStateGet 은 읽기 실패도 null 로 삼킨다 — 여기서는 실패를 throw 로 넘겨야 발송 기록을 덮어쓰지 않는다
    opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
  });
  // 명부보다 먼저 온 신청 다시 잡기(§9.32.6) — 10분마다 대기 신청을 보고, 신청 뒤에 생긴 명부에 이름이 똑같은 미연결 한 명이 있으면
  //   승인 버튼을 붙인 카드를 한 번 다시 올린다. 다시 올린 신청 번호는 ops_state 'linkreq:reposted' 에 남겨 두 번 올리지 않는다.
  const LINKREQ_REPOSTED_KEY = "linkreq:reposted";
  async function linkReqRecover() {
    if (!hasSupabase()) return;
    try {
      const pending = await sbSelect("student_link_requests",
        "select=id,status,discord_id,discord_tag,claimed_name,created_at&status=eq.pending&order=id.asc&limit=50");
      if (!pending.length) return;
      const [roster, saved] = await Promise.all([
        sbSelect("students", `select=id,name,status,trainer_id,pubg_name,discord_id,merged_into,created_at&discord_id=is.null${NOT_MERGED}&status=neq.done&limit=1000`),
        opsStateGet(LINKREQ_REPOSTED_KEY),
      ]);
      const done = saved && typeof saved === "object" ? { ...saved } : {};
      const picks = linkRules.recoverPicks(pending, roster, done);
      if (!picks.length) return;
      const staffById = await staffNameMap();
      for (const { req, student } of picks) {
        let user = { id: String(req.discord_id), username: req.discord_tag || null };
        try { user = await client.users.fetch(String(req.discord_id)); } catch (_) {}
        const cand = { s: student, score: 1, via: null, trainer: staffById[student.trainer_id] || "담당없음" };
        const posted = await postLinkReqCard(req, user, [cand], "🔁 **다시 올린 카드** — 신청 뒤에 명부가 생겨서 승인 버튼을 붙였어요");
        console.log(`[linkreq] recover #${req.id} → student #${student.id} posted=${posted}`);
        if (posted) done[String(req.id)] = { studentId: student.id, at: new Date().toISOString() };
      }
      await opsStateSet(LINKREQ_REPOSTED_KEY, done);
    } catch (e) { console.error("linkreq_recover", e?.message); }
  }
  setInterval(() => { linkReqRecover(); }, 10 * 60 * 1000).unref();
  const LINKREQ_TAG = { approved: "승인", rejected: "거절", cancelled: "취소" };
  const LINKREQ_TRAINER_MSG = {
    not_assigned: "내 담당 수강생 기록이 아니에요",
    name_not_found: "입력한 이름과 똑같은 수강생 기록이 명부에 없어요",
    name_ambiguous: "입력한 이름과 같은 이름이 명부에 여러 명이에요",
    name_mismatch: "누른 후보가 입력한 이름과 똑같지 않아요",
    not_live: "진행 중인 수강생이 아니에요",
  };
  // 이름 다름 후보(§9.56) — 누른 사람에게만 확인 단계. 「그래도 연결」을 눌러야 승인으로 간다(카드 메시지 id 를 실어 결과를 카드에도 적는다).
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const k = itx.customId.match(/^linkreq_chk:(\d+):(\d+)$/);
    if (!k) return;
    try {
      const [q, s] = await Promise.all([
        sbSelect("student_link_requests", `select=id,claimed_name,status&id=eq.${Number(k[1])}&limit=1`).then((r) => r[0]),
        sbSelect("students", `select=id,name&id=eq.${Number(k[2])}&limit=1`).then((r) => r[0]),
      ]);
      if (!q || !s) return itx.reply({ content: "신청이나 학생을 못 찾았어.", ephemeral: true });
      const ok = new ButtonBuilder().setCustomId(`linkreq_okc:${q.id}:${s.id}:${itx.message.id}`)
        .setLabel(`그래도 연결 — ${s.name} #${s.id}`.slice(0, 80)).setStyle(ButtonStyle.Danger);
      return itx.reply({
        content: `## ⚠️ 이름이 달라요\n입력한 이름 **「${q.claimed_name}」** · 명부 **「${s.name}」**(#${s.id})\n`
          + "같은 사람이 맞을 때만 아래 버튼을 눌러 주세요. 다른 사람이면 카드에서 거절하고 `/연결승인` 으로 맞는 학생을 지정하세요",
        components: [new ActionRowBuilder().addComponents(ok)], ephemeral: true,
      });
    } catch (e) { console.error("linkreq_chk", e?.message); }
  });
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = itx.customId.match(/^linkreq_(ok|no|okc):(\d+)(?::(\d+))?(?::(\d+))?$/);
    if (!m) return;
    // ↓ deferUpdate 이전이라 reply() 가 맞다(아직 아무 응답도 안 보냈다).
    if (!hasSupabase()) return itx.reply({ content: "DB 연동 준비 전이야.", ephemeral: true });
    // 디스코드 상호작용은 **3초 안에 응답**하지 않으면 "상호작용에 실패했습니다"로 죽는다 — 판정 · 처리 왕복이 여러 번이라
    // customId 가 확정된 뒤(다른 버튼 핸들러를 가로채지 않도록 반드시 매치 이후에) deferUpdate 로 먼저 확인 응답을 보내고,
    // 이후 회신은 editReply(원 메시지 수정) · followUp(누른 사람에게만)으로 나눈다.
    try { await itx.deferUpdate(); }
    catch (e) { console.error("linkreq_defer", e?.message); return; }
    const actor = await linkActor(itx);
    if (!actor.allowed) return itx.followUp({ content: LINK_DENY, ephemeral: true });
    const reqId = Number(m[2]);
    const who = { ...actor, userId: itx.user.id };
    const mine = (content) => itx.followUp({ content, ephemeral: true });
    try {
      const cardId = m[1] === "okc" ? m[4] : null;     // 확인 단계에서 왔으면 원래 카드도 결과로 고친다
      const r = m[1] === "no"
        ? await linkApproval.reject({ actor: who, reqId })
        : await linkApproval.approve({ actor: who, reqId, studentId: m[3] ? Number(m[3]) : null });
      if (r.code === "not_found") return itx.editReply({ content: `#${reqId} 신청을 못 찾았어(DB 확인 필요).`, components: [] });
      if (r.code === "already_done") {
        if (r.lost) return mine(`#${reqId}은 이미 처리됐어요 — 방금 다른 사람이 먼저 눌렀어요`);
        return itx.editReply({ content: `#${reqId}은 이미 처리됐어요(${LINKREQ_TAG[r.status] || r.status})`, components: [] });
      }
      if (LINKREQ_TRAINER_MSG[r.code]) return mine(`⚠️ #${reqId} — ${LINKREQ_TRAINER_MSG[r.code]}. 원장에게 알려 주세요`);
      if (m[1] === "no") {
        return itx.editReply({
          content: `❌ **#${reqId} 거절** — 입력한 이름 「${r.claimedName}」 · 처리 ${actor.label || "운영진"}`
            + (r.dm ? "" : "\n⚠️ 신청자에게 DM 을 못 보냈어(DM 차단?)."),
          components: [],
        });
      }
      // ── 승인 쪽 결과 ──
      // ⚠️ 「이 후보를 못 쓴다」는 신청 자체의 실패가 아니다. 카드를 지우면 신청은 대기로 남는데 계정당 대기 1건 규칙 때문에
      //    재신청도 못 하고 승인자는 다른 후보를 누를 카드도 잃는다 — 그래서 이 분기들은 카드를 그대로 두고 누른 사람에게만 알린다.
      if (r.code === "no_candidate") return mine("이 버튼에는 수강생이 실려 있지 않아. `/연결승인` 으로 직접 지정해줘.");
      if (r.code === "student_not_found") return mine(`#${reqId} — 수강생 #${m[3]}을 명부에서 못 찾았어. 다른 후보나 \`/연결승인\` 으로.`);
      if (r.code === "student_linked") {
        return mine(actor.isOwner
          ? `⚠️ **${r.student.name}**(#${r.student.id})은 이미 연결돼 있어. 다른 후보를 누르거나, 재연결이면 오너가 \`/연결해제\` 먼저.`
          : `⚠️ **${r.student.name}**(#${r.student.id})은 이미 다른 계정이 연결돼 있어요. 바꾸는 건 원장만 할 수 있어요`);
      }
      if (r.code === "race_student_linked") {
        return mine(`⚠️ 그사이 **${r.student.name}**(#${r.student.id})이 다른 계정에 연결됐어. 다른 후보를 누르거나 \`/연결현황\` 으로 확인해줘.`);
      }
      // 1:1 강제 — 신청자 계정이 이미 남에게 묶여 있다(종결 · 신청은 취소로 닫혔다)
      if (r.code === "account_taken") {
        return itx.editReply({
          content: `⚠️ **#${reqId} 종료** — 신청자 계정은 이미 `
            + (r.other ? `**${r.other.name}**(#${r.other.id})에 ` : "다른 학생에 ")
            + "연결돼 있어. 한 계정은 한 명에게만 연결돼. 오연결이면 오너가 `/연결해제` 후 다시 신청받아줘.",
          components: [],
        });
      }
      const done = {
        content: `✅ **#${reqId} 승인** — **${r.student.name}**(#${r.student.id}) ↔ <@${r.applicant}> · 처리 ${actor.label || "운영진"}\n`
          + (cardId ? "⚠️ 이름이 달랐지만 확인 뒤 연결했어.\n" : "")
          + (r.dm ? "📨 신청자에게 안내 DM을 보냈어(앱 재로그인 안내)."
                  : "⚠️ 안내 DM 을 못 보냈어(DM 차단?). 앱에서 다시 로그인하라고 직접 알려줘."),
        components: [],
      };
      await itx.editReply(done);
      if (cardId) { try { await itx.channel.messages.edit(cardId, done); } catch (e) { console.error("linkreq_card_edit", e?.message); } }
    } catch (e) {
      console.error("linkreq_button_failed", e?.status || e?.message);
      try { await mine(`#${reqId} 처리 중 오류가 났어 — 버튼을 다시 눌러줘.`); } catch (_) {}
    }
  });

  // 승인 카드·원장 행에 쓰는 채널 표기. 율이 확정된 채널만 수수료를 보여준다 —
  // 숨고처럼 미확정(FEE_RATES=null)이면 feeFor가 0을 주는데, 그 0을 "수수료 없음"으로
  // 적어 내보내면 추정치가 원장에 눌러앉는다. 미확정은 미확정이라고 쓴다.
  const CHANNEL_LABEL = { groble: "그로블", transfer: "계좌이체", soomgo: "숨고", etc: "기타" };
  const won = (n) => Number(n).toLocaleString("ko-KR");
  function channelLine(ch, amount) {
    const label = CHANNEL_LABEL[ch] || ch;
    if (ch === "transfer") return `${label} (수수료 없음)`;
    if (!hasRate(ch)) return `${label} ⚠️ 수수료율 미확정 — 순액은 정산에서 확정`;
    // 율은 문자열에 박지 않고 FEE_RATES에서 뽑는다 — 상수를 고쳤는데 안내문만 옛 숫자로 남는 걸 막는다.
    const pct = (FEE_RATES[ch] * 100).toFixed(2).replace(/\.?0+$/, "");
    return `**${label} 결제 — 수수료 ${pct}% 자동 계산**\n· 수수료: ${won(feeFor(ch, amount))}원 · 순액: **${won(netFor(ch, amount))}원**`;
  }

  // ── /결제신청 : 트레이너 결제(입금) 신고 → payment_requests(pending) → 오너 DM 승인 ──
  //   버튼 상태는 DB 행이 들고 있어 재기동을 넘겨도 동작한다(STU_PENDING류 메모리 상태 없음 —
  //   customId에 신청 id를 실어 보낸다). 오너 DM 발송이 실패해도 신청은 pending으로 남는다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "결제신청") return;
    if (process.env.BOT_PAYREQ !== "1")
      return itx.reply({ content: "결제신청은 아직 비활성이야(BOT_PAYREQ 미설정).", ephemeral: true });
    const lessonCh = process.env.LESSON_CHANNEL_ID;
    if (lessonCh && itx.channelId !== lessonCh)
      return itx.reply({ content: "이 명령은 #수업등록 채널에서만 사용 가능합니다.", ephemeral: true });
    const trainer = TRAINER_MAP[itx.user.id];
    if (!trainer)
      return itx.reply({ content: "등록된 트레이너만 사용할 수 있어(유저ID 매핑 없음). 운영진에게 문의해줘.", ephemeral: true });
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 준비 전이야. 운영진에게 문의해줘.", ephemeral: true });

    const name = (itx.options.getString("학생") || "").trim();
    const amount = itx.options.getInteger("금액");
    const kind = itx.options.getString("구분");
    let games = itx.options.getInteger("판수") ?? null;
    const paidRaw = (itx.options.getString("입금일") || "").trim();
    const memo = (itx.options.getString("메모") || "").trim() || null;
    // 화이트리스트 밖 값은 조용히 transfer로 떨군다 — CHECK 위반으로 신고 전체가 실패하는 것보다,
    // 기본 채널로 접수되고 승인 화면에 채널이 보이는 편이 낫다(오너가 그 자리에서 반려 가능).
    const rawChannel = itx.options.getString("채널");
    const pay_channel = PAY_CHANNELS.includes(rawChannel) ? rawChannel : "transfer";
    if (!name) return itx.reply({ content: "학생 이름을 입력해줘.", ephemeral: true });
    // §28 신고 닉네임 필수 — 형식만 본다(영문·숫자·-·_). 명부 대조는 승인 카드에서 · 빈칸 채움은 승인 뒤 오너 버튼으로만.
    const ignIn = parseIgnInput(itx.options.getString("배그닉네임"));
    if (ignIn.error)
      return itx.reply({ content: "배그 닉네임을 넣어줘 — 영문·숫자·-·_ 로 된 인게임 닉(공백·한글 없이). 명부에 있으면 자동완성에 떠.", ephemeral: true });
    const pubg_name = ignIn.ign;
    const payPlat = itx.options.getString("플랫폼");
    if (payPlat !== "steam" && payPlat !== "kakao")
      return itx.reply({ content: "배그닉네임의 플랫폼(스팀/카카오)을 골라줘.", ephemeral: true });
    if (kind === "판수" && !games)
      return itx.reply({ content: "구분이 판수면 판수도 입력해줘(예: 33).", ephemeral: true });
    // 세트 폐지(2026-10-19 오너 · docs/direct-price-unify.md §6) — 고르기에서 뺐다. 명령이 다시 등록되기 전 화면에 남은 「세트」를 누르면 여기서 막는다.
    //   옛 세트 결제의 승인 · 분해는 §18d payreq_apply 가 그대로 한다(이미 대기 중인 신청은 이 경로를 안 탄다).
    if (kind === "세트")
      return itx.reply({ content: "세트는 10/19부터 팔지 않아 — 직강은 「강의」, 레슨은 「판수」로 따로 올려줘.", ephemeral: true });
    let paid_on = kstToday();
    if (paidRaw) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidRaw) || Number.isNaN(Date.parse(paidRaw)))
        return itx.reply({ content: "입금일은 YYYY-MM-DD 형식으로 넣어줘(예: 2026-08-01).", ephemeral: true });
      paid_on = paidRaw;
    }

    await itx.deferReply({ ephemeral: true });
    let trainer_id = null;
    try { trainer_id = (await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainer)}&limit=1`))[0]?.id ?? null; } catch (_) {}
    // 중복 신청 경고(관제탑 9/17 지시 A 요건 5) — 같은 학생·금액·입금일 신청이 살아 있으면 접수는 받되
    // 트레이너 응답과 오너 카드 양쪽에 표시한다. 차단이 아니라 확인 문구다(#25/#26 형태 · 준구 자진 신고 선례).
    let dup = null;
    try {
      dup = (await sbSelect("payment_requests",
        `select=id,status&student_name=eq.${encodeURIComponent(name)}&amount=eq.${amount}&paid_on=eq.${paid_on}`
        + "&status=in.(pending,approved)&order=id.desc&limit=1"))[0] || null;
    } catch (e) { console.error("payreq_dupcheck", e?.message); }
    // 앱 입금 신청 대기 경고(오너 지시 2026-09-30 · #31) — 수강생이 앱으로 이미 올린 입금을 트레이너가 봇으로 또 넣지 않게.
    //   이름 → 명부 후보(승인 카드와 같은 정확일치 · 별칭)의 **앱 신청 대기**를 찾는다. 접수는 받고 양쪽에 띄운다(차단 아님 · 위 중복 경고와 같은 방식).
    //   운영진 응답이라 반말(CLAUDE.md — 운영진 대상 봇 메시지는 반말 유지).
    let appPending = [];
    try {
      const ids = (await payreqCandidates(name)).map((s) => s.id);
      if (ids.length)
        appPending = await sbSelect("payment_requests",
          `select=id,amount,games&student_id=in.(${ids.join(",")})&status=eq.pending&requested_by=like.app:*&order=id.desc&limit=3`);
    } catch (e) { console.error("payreq_appcheck", e?.message); }
    const appLine = appPending.length
      ? `⚠️ 이 수강생은 앱 입금 신청이 대기 중이야(${appPending.map((r) => `#${r.id}${r.games ? ` ${r.games}판` : ""} ${won(r.amount)}원`).join(", ")})`
      : "";
    const dupLine = [
      dup ? `⚠️ 중복 의심 — 같은 학생·금액·입금일 신청 #${dup.id}(${dup.status === "approved" ? "승인됨" : "대기"})이 이미 있어` : "",
      appLine,
    ].filter(Boolean).join("\n");
    // PUBG 실존 조회(입력 1건당 1회 · 실패는 접수를 막지 않는다) — 찾으면 정식 닉·계정 id 를 신청에 싣는다(§28b 컬럼이 있을 때).
    const c = { name, trainer, trainer_id, kind, amount, games, paid_on, memo, pay_channel, dupLine,
                pubg_name, platform: payPlat, accountId: null, ignLine: "" };
    const lk = await lookupIgn(payPlat, pubg_name);
    if (lk.status === "not_found")
      return itx.editReply(ignNotFoundPrompt("pay", itx.user.id,
        (i2) => payreqSubmit(i2, { ...c, ignLine: ignLookupLine({ status: "unverified" }, pubg_name, payPlat) }),
        pubg_name, payPlat, "계정 확인 없이 신청 접수"));
    if (lk.status === "found") { c.accountId = lk.accountId; c.pubg_name = lk.name || pubg_name; }
    c.ignLine = ignLookupLine(lk, pubg_name, payPlat);
    return payreqSubmit(itx, c);
  });

  // /결제신청 접수 — payment_requests(pending) 저장 → 오너 DM 카드. PUBG 「그래도 저장」 버튼에서도 여기로 이어진다.
  async function payreqSubmit(itx, c) {
    const { name, trainer, trainer_id, kind, amount, games, paid_on, memo, pay_channel, dupLine, pubg_name } = c;
    // 명부 연결은 **승인 시점에만** 한다(오너 판정 2026-09-24) — 판수·금액이 붙는 연결이라 신청 시점·등록 직후의
    // 자동 연결은 두지 않는다. 승인 카드 ✅ 가 후보를 펼치고 승인자가 확인·변경한 뒤 승인과 함께 확정한다.
    const reqRow = {
      student_name: name, trainer_id, trainer_name: trainer, kind, amount, games,
      paid_on, memo, pay_channel, requested_by: itx.user.id, pubg_name,
    };
    // §28b 플랫폼·계정 id(2026-09-25 운영 실행 확인 · REQUIRED 승격) — 조회 실패·못 찾음이면 계정 id 는 null
    reqRow.pubg_platform = c.platform;
    reqRow.pubg_account_id = c.accountId || null;
    let req;
    try {
      req = await sbInsert("payment_requests", reqRow);
    } catch (e) {
      console.error("payreq_insert", e?.message);
      return itx.editReply("❌ 신청 저장에 실패했어. 운영자에게 문의해줘(§18 DDL 미실행 가능성).");
    }
    const nickLine = `닉 ${pubg_name}(${platLabel(c.platform)} · PUBG ${c.accountId ? "확인" : "미확인"})`;
    let dmOk = false;
    if (process.env.MRI_OWNER_ID) {
      try {
        const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`payreq_ok:${req.id}`).setLabel("✅ 승인").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`payreq_no:${req.id}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
        );
        await owner.send({
          content: `💰 **결제 신청 #${req.id}** (${trainer})\n· 학생: **${name}** · ${nickLine}\n· 구분: ${kind}${games ? ` · ${games}판` : ""}\n· 금액: **${amount.toLocaleString("ko-KR")}원**\n· 입금일: ${paid_on}\n· 채널: ${channelLine(pay_channel, amount)}${memo ? `\n· 메모: ${memo}` : ""}${dupLine ? `\n${dupLine}` : ""}`,
          components: [row],
        });
        dmOk = true;
      } catch (e) { console.error("payreq_dm", e?.message); }
    }
    await itx.editReply(
      `✅ 결제 신청 접수 **#${req.id}** — ${name}(${pubg_name}) · ${kind}${games ? ` ${games}판` : ""} · ${amount.toLocaleString("ko-KR")}원 · ${CHANNEL_LABEL[pay_channel]} · 입금일 ${paid_on}\n`
      + (dmOk ? "오너 승인 대기 중이야." : "⚠️ 오너 DM 발송 실패 — 신청은 저장됐어(pending). 오너에게 직접 알려줘.")
      + (c.ignLine ? `\n${c.ignLine}` : "")
      + (dupLine ? `\n${dupLine} — 중복이면 오너에게 반려를 요청해줘.` : ""));
  }

  // ── /결제신청 승인·반려 (오너 DM) — v2: 승인 시점에 명부 연결 대상을 펼치고, 승인자가 확인한 뒤 승인과 함께 확정 ──
  //   오너 판정 2026-09-24: 판수·금액이 붙는 연결이라 「잘못 연결되는 것」을 막는 쪽으로 간다.
  //     · 신청 시점·등록 직후 자동 연결 없음(제거). 이름 정확일치(students.name → student_aliases.alias) 후보를 ✅ 시점에 펼친다.
  //     · 후보 1명 → 이름·담당·상태·디코 연결·최근 수업일·잔여 판수를 보여주고 「이 대상으로 승인」 · 「대상 변경」.
  //     · 후보 2명 이상 → 자동 연결하지 않고 「대상 선택 필요」(선택 메뉴). 0명 → 보류 + 「대상 변경」(이름·명부 번호 입력).
  //     · 승인(status=approved + student_id)은 payreq_go 에서만 일어난다. 반려는 어느 단계에서든 payreq_no.
  //   상태는 DB 가 들고 있어 재기동을 넘긴다 — customId 에는 신청 id 와 명부 id 만 싣는다. 판수·금액 데이터는 손대지 않는다.
  const PAYREQ_MARK = "\n\n📇 **명부 연결 대상**";
  // 정정 대기(§48 · 오너 지시 2026-09-30 · #31) — payment_requests.hold_note 가 있으면 ✅ 가 승인 단계로 가지 않는다.
  //   반려는 그대로 된다. 정정은 세션이 금액 · 판수 · 트레이너만 고치고 hold_note 를 비운다 → 다시 ✅ 하면 고친 값으로 열린다.
  const PAYREQ_HOLD_MARK = "\n\n**정정 대기**";
  const PAYREQ_STATUS_KO = { active: "활성", paused: "보류", done: "수료" };
  const payreqBaseText = (msg) => String(msg?.content || "").split(PAYREQ_MARK)[0].split(PAYREQ_HOLD_MARK)[0];
  // 승인하면 본표에 들어갈 값 — 카드 본문은 신청 때 찍힌 글이라 정정 뒤에는 옛 값이 남는다.
  //   승인 단계는 늘 DB 행을 다시 읽어 이 한 줄로 보여 준다(§18d 트리거가 쓰는 값이 바로 이것이다).
  const payreqApplyLine = (q, base, day) => {
    const cur = `${won(q.amount)}원`;
    const oldPrice = payreqIntake.oldPriceLine(q);
    const stale = base && !base.includes(cur);                 // 카드 본문 금액과 다르면 정정된 것이다
    return `\n· ${stale ? "정정된 값으로 승인돼" : "승인하면"}: ${q.kind}${q.games ? ` ${q.games}판` : ""} · ${cur} · 담당 ${q.trainer_name || "미배정"}` + payreqPaidOn.ruleLine(q, day)
      + (oldPrice && !String(base || "").includes(oldPrice) ? `\n· **${oldPrice}**` : "");      // 개편 전에 나간 카드에는 이 줄이 없다
  };
  const isPayreqOwner = (itx) => !!process.env.MRI_OWNER_ID && itx.user.id === process.env.MRI_OWNER_ID;

  // 이름 정확일치 후보 — 상태 무관하게 전부(수료·보류 행이 정답인 재등록 케이스가 있다). 유사도 매칭 없음.
  async function payreqCandidates(name) {
    const n = encodeURIComponent(String(name || "").trim());
    if (!n) return [];
    let rows = [];
    try { rows = await sbSelect("students", `select=id,name,status,trainer_id,discord_id,pubg_name,pubg_platform&name=eq.${n}${NOT_MERGED}&order=id.asc`); }
    catch (e) { console.error("payreq_cand", e?.message); }
    try {
      const al = await sbSelect("student_aliases", `select=student_id&alias=eq.${n}`);
      const extra = [...new Set(al.map((a) => a.student_id))].filter((id) => !rows.some((r) => r.id === id));
      if (extra.length)
        rows = rows.concat(await sbSelect("students", `select=id,name,status,trainer_id,discord_id,pubg_name,pubg_platform&id=in.(${extra.join(",")})${NOT_MERGED}&order=id.asc`));
    } catch (e) { console.error("payreq_cand_alias", e?.message); }   // 별칭 테이블 미생성이어도 이름 후보는 살린다
    return rows;
  }
  async function payreqStudentById(id) {
    if (!Number.isInteger(id) || id <= 0) return null;
    try { return (await sbSelect("students", `select=id,name,status,trainer_id,discord_id,pubg_name,pubg_platform&id=eq.${id}&limit=1`))[0] || null; }
    catch (e) { console.error("payreq_student", e?.message); return null; }
  }
  // 후보 상세 — 담당(staff) · 상태 · 디코 연결(students.discord_id) · 최근 수업일(lesson_sessions) · 잔여 판수(§23 portal_remaining_games · 실패 시 ?)
  // §28 신고 닉 ↔ 명부 닉(승인 카드 한 줄) — ★ 일치 · 빈칸이면 승인 뒤 채우기 버튼 · 다르면 경고(명부는 바꾸지 않는다)
  function payreqNickNote(reported, roster) {
    switch (compareIgn(reported, roster)) {
      case "match": return ` · 닉 ${roster} ★신고 닉 일치`;
      case "fill":  return ` · 닉 없음(신고 닉 **${String(reported).trim()}** — 승인 뒤 「명부 닉네임 채우기」로 넣을 수 있어)`;
      case "diff":  return ` · ⚠️ 닉 ${roster} ≠ 신고 닉 ${String(reported).trim()}`;
      default:      return roster ? ` · 닉 ${roster}` : " · 닉 없음";
    }
  }
  async function payreqDescribe(rows, q) {
    const staff = await staffNameMap();
    const out = [];
    for (const r of rows) {
      let last = "-", remain = "?";
      try { last = (await sbSelect("lesson_sessions", `select=played_at&student_id=eq.${r.id}&order=played_at.desc&limit=1`))[0]?.played_at || "-"; } catch (_) {}
      try { const v = await sbRpc("portal_remaining_games", { p_student_id: r.id }); if (v != null && !Number.isNaN(Number(v))) remain = String(v); } catch (_) {}
      const trainer = staff[r.trainer_id] || "없음";
      out.push({
        ...r, last, remain, trainer,
        line: `**${r.name}** · 명부 #${r.id} · 담당 ${trainer} · ${PAYREQ_STATUS_KO[r.status] || r.status}`
          + ` · 디코 ${r.discord_id ? "연결됨" : "미연결"} · 최근 수업 ${last} · 잔여 ${remain}판`
          + payreqNickNote(q?.pubg_name, r.pubg_name),
      });
    }
    return out;
  }
  // 입금 시각을 못 읽어 결제한 날이 둘로 갈린 신청 — 승인 대신 두 날을 버튼으로(§9.91.8). 고르면 승인 단계가 다시 열린다
  const payreqDayRow = (reqId, split) => new ActionRowBuilder().addComponents(split.map((d) =>
    new ButtonBuilder().setCustomId(`payreq_set:${reqId}:${d.replace(/-/g, "")}`).setLabel(`${d} 에 들어왔어`).setStyle(ButtonStyle.Success)));
  function payreqButtons(reqId, sid) {
    const row = new ActionRowBuilder();
    if (sid != null)
      row.addComponents(new ButtonBuilder().setCustomId(`payreq_go:${reqId}:${sid}`).setLabel("✅ 이 대상으로 승인").setStyle(ButtonStyle.Success));
    row.addComponents(
      new ButtonBuilder().setCustomId(`payreq_pick:${reqId}`).setLabel("🔎 대상 변경").setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`payreq_day:${reqId}`).setLabel("결제한 날 고치기").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`payreq_no:${reqId}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
    );
    return row;
  }
  // 카드를 「확인 단계」로 바꾼다. 후보 0 = 보류 · 1 = 승인 버튼 · 2+ = 선택 메뉴(자동 연결 없음).
  async function payreqShowTargets(itx, reqId, q, cands, note) {
    const base = payreqBaseText(itx.message);
    let day = null;
    try { day = await payreqPaidOn.dayOf({ sbSelect }, q); }
    catch (e) { console.error("payreq_day", e?.status || e?.message); return itx.reply({ content: `#${reqId} 결제한 날을 못 읽었어. 잠시 뒤 다시 눌러줘.`, ephemeral: true }); }
    const pickDay = payreqPaidOn.splitText(day, q);
    const tail = [note, pickDay].filter(Boolean).map((x) => `\n${x}`).join("");
    const rows = (sid, first = []) => [...first, ...(pickDay ? [payreqDayRow(reqId, day.split)] : []), payreqButtons(reqId, pickDay ? null : sid)];
    await payreqIntake.loadProducts();                          // 옛 가격 줄이 가격표를 본다(한 번 읽으면 기억한다)
    const apply = payreqApplyLine(q, base, day);
    if (!cands.length) {
      return itx.update({
        content: base + PAYREQ_MARK + apply + `\n승인 보류 — 명부에서 "${q.student_name}"을 못 찾았어(오타·동명·미등록). \`/수강생등록\` 뒤 다시 ✅, 또는 「대상 변경」에 이름·명부 번호를 넣어줘.` + tail,
        components: rows(null),
      });
    }
    const det = await payreqDescribe(cands, q);
    if (det.length === 1) {
      return itx.update({
        content: base + PAYREQ_MARK + apply + `\n${det[0].line}` + tail + (pickDay ? "" : `\n맞으면 「이 대상으로 승인」 — 승인과 함께 명부 #${det[0].id} 로 확정돼. 다른 사람이면 「대상 변경」.`),
        components: rows(det[0].id),
      });
    }
    const menu = new StringSelectMenuBuilder().setCustomId(`payreq_sel:${reqId}`).setPlaceholder("대상 선택 필요 — 명부 행을 고르세요")
      .addOptions(det.slice(0, 25).map((d) => ({
        label: `${d.name} · #${d.id} · ${PAYREQ_STATUS_KO[d.status] || d.status}`.slice(0, 100),
        description: `담당 ${d.trainer} · 닉 ${d.pubg_name || "없음"} · 최근 ${d.last} · 잔여 ${d.remain}판`.slice(0, 100),
        value: String(d.id),
      })));
    return itx.update({
      content: base + PAYREQ_MARK + apply + `\n⚠️ **대상 선택 필요** — "${q.student_name}" 에 명부 ${det.length}행이 걸려 자동으로 잇지 않아.\n`
        + det.map((d) => `· ${d.line}`).join("\n") + tail,
      components: rows(null, [new ActionRowBuilder().addComponents(menu)]),
    });
  }
  // 처리 전 상태를 DB 에서 재확인(중복 클릭 방어). pending 이 아니면 카드를 닫고 null.
  async function payreqLoadPending(itx, reqId) {
    let q = null;
    try { q = (await sbSelect("payment_requests", `select=*&id=eq.${reqId}&limit=1`))[0] || null; }
    catch (e) { console.error("payreq_fetch", e?.message); }
    if (!q) { await itx.update({ content: `#${reqId} 신청을 못 찾았어(DB 확인 필요).`, components: [] }); return null; }
    if (q.status !== "pending") {
      // 승인은 됐는데 시간이 안 들어간 시간권이면 다시 넣을 길을 남긴다(승인 직후 서버가 꺼진 때)
      const again = q.status === "approved" && !q.payment_id && passOfRequest(q);
      await itx.update({ content: `#${reqId}은 이미 처리됐어(${q.status === "approved" ? "승인" : q.status === "rejected" ? "반려" : q.status}).${again ? " 그런데 산 시간이 아직 안 들어갔어." : ""}`, components: again ? passPayMod.retryRow(reqId, { ok: false, retry: true }) : [] });
      return null;
    }
    return q;
  }

  client.on("interactionCreate", async (itx) => {
    if (!(itx.isButton() || itx.isStringSelectMenu() || itx.isModalSubmit())) return;
    const m = String(itx.customId || "").match(/^payreq_(ok|no|go|sure|pick|pickm|sel|day|daym|set):(\d+)(?::(\d+))?(?::(\d+))?$/);
    if (!m) return;
    let action = m[1]; const reqId = Number(m[2]), arg = m[3] != null ? Number(m[3]) : null;
    if (!isPayreqOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });

    // 「대상 변경」 — 모달(이름 또는 명부 번호). 모달은 첫 응답이어야 해서 DB 조회보다 먼저 연다.
    if (action === "pick") {
      const modal = new ModalBuilder().setCustomId(`payreq_pickm:${reqId}`).setTitle(`#${reqId} 명부 연결 대상 변경`);
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("q").setLabel("수강생 이름(정확히) 또는 명부 번호").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40)));
      return itx.showModal(modal);
    }
    // 「결제한 날 고치기」(§9.91.8) — 규칙과 이용 기간이 이 날로 정해진다
    if (action === "day") {
      const modal = new ModalBuilder().setCustomId(`payreq_daym:${reqId}`).setTitle(`#${reqId} 결제한 날 고치기`);
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("d").setLabel("실제로 결제한 날 (예: 2027-01-09)").setStyle(TextInputStyle.Short).setRequired(true).setMinLength(10).setMaxLength(10)));
      return itx.showModal(modal);
    }
    if ((action === "pickm" || action === "daym") && !itx.isFromMessage())
      return itx.reply({ content: "카드에서 버튼을 다시 눌러줘.", ephemeral: true });

    let q = await payreqLoadPending(itx, reqId);
    if (!q) return;
    let dayNote = null;
    if (action === "daym" || action === "set") {
      const picked = action === "set" ? String(arg).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") : String(itx.fields.getTextInputValue("d") || "").trim();
      action = "daym";                                          // 버튼으로 고른 날도 적은 날과 같은 길
      let out;
      try { out = await payreqPaidOn.fixPaidOn({ sbSelect, sbInsert, sbPatch }, reqId, picked, { id: itx.user.id, name: itx.user.username }); }
      catch (e) { console.error("payreq_paid_on", e?.status || e?.message); out = { ok: false, text: "저장이 안 됐어. 다시 눌러줘" }; }
      if (!out.ok) return itx.reply({ content: `#${reqId} ${out.text}`, ephemeral: true });
      dayNote = out.changed ? `결제한 날을 ${out.before || "빈칸"} → ${out.date} 로 고쳤어.` : `결제한 날 ${out.date} 그대로 확인했어.`;
      q = { ...q, paid_on: out.date, memo: payreqPaidOn.knownMemo(q.memo) };
    }
    // 결제한 날을 모르는 카드 신청은 승인 직전에 멈춘다(§9.91.8) — 규칙과 이용 기간이 이 날로 정해진다. 날을 적으면 다시 이 단계로 온다
    if ((action === "go" || action === "sure") && payreqPaidOn.needDay(q)) {
      const s = await payreqStudentById(arg);
      return payreqShowTargets(itx, reqId, q, s ? [s] : await payreqCandidates(q.student_name), payreqPaidOn.needDay(q));
    }

    // 화면에 보인 결제한 날과 지금 승인하면 들어갈 날이 다르면 승인하지 않고 다시 보인다 — 그사이 입금 알림이 붙었거나 전에 나간 글이다(§9.91.8)
    //   「따로 들어온 돈이 맞아요」(sure)도 같다. 승인하면서 입금 줄을 이으면 날이 또 바뀔 수 있어서, 이은 뒤에 한 번 더 본다(approveCard 의 sameDay).
    let payDayNow = null;
    const sameDay = async () => {
      payDayNow = await payreqPaidOn.dayOf({ sbSelect }, q);
      const line = payreqPaidOn.ruleLine(q, payDayNow).trim();
      return !line || (!/못 정함/.test(line) && String(itx.message?.content || "").includes(line));
    };
    const showNewDay = async () => {
      const s = await payreqStudentById(arg);
      return payreqShowTargets(itx, reqId, q, s ? [s] : await payreqCandidates(q.student_name), "결제한 날이 바뀌었어. 다시 보고 승인해줘.");
    };
    if ((action === "go" || action === "sure") && !q.hold_note) {
      let same;
      try { same = await sameDay(); }
      catch (e) { console.error("payreq_day", e?.status || e?.message); return itx.reply({ content: `#${reqId} 결제한 날을 못 읽었어. 잠시 뒤 다시 눌러줘.`, ephemeral: true }); }
      if (!same) return showNewDay();
    }

    // 정정 대기(§48) — 승인 쪽 버튼(✅ · 대상 선택 · 이 대상으로 승인)은 전부 여기서 멈춘다. 반려(no)만 지나간다.
    //   예전 확인 단계 카드에 남은 「이 대상으로 승인」(go)도 막힌다 — 카드가 아니라 DB 행이 판정한다.
    if (q.hold_note && action !== "no") {
      return itx.update({
        content: payreqBaseText(itx.message) + PAYREQ_HOLD_MARK + ` — ${String(q.hold_note).slice(0, 300)}`
          + "\n정정이 끝나면 ✅ 를 다시 눌러줘. 고친 값으로 승인 단계가 열려. 반려는 지금도 돼.",
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`payreq_ok:${reqId}`).setLabel("✅ 승인").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`payreq_no:${reqId}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
        )],
      });
    }

    // 「입금 받음」(§9.40)은 트레이너가 명부에서 고른 행이 신청에 실려 있다 — 이름 후보 대신 그 행을 먼저 보인다(대상 변경은 그대로 된다).
    if ((action === "ok" || action === "daym") && /^(trainer|go|groble):/.test(String(q.requested_by || "")) && q.student_id) {
      const s = await payreqStudentById(Number(q.student_id));
      const why = String(q.requested_by).startsWith("go:")
        ? "/go 레벨 테스트 신청이 만든 예비 명부야(§9.49)."
        : String(q.requested_by).startsWith("groble:")
          ? (q.requested_by === "groble:owner" ? "관리 화면에서 고른 수강생이야." : "그로블 별명으로 찾은 수강생이라 다른 사람일 수 있어. 산 사람이 맞는지 확인해줘.")
          : "트레이너가 명부에서 고른 수강생이야.";
      return payreqShowTargets(itx, reqId, q, s ? [s] : await payreqCandidates(q.student_name), [dayNote, s ? why : null].filter(Boolean).join("\n") || null);
    }
    if (action === "ok" || action === "daym") return payreqShowTargets(itx, reqId, q, await payreqCandidates(q.student_name), dayNote);   // ✅ = 확인 단계(승인 아님)
    if (action === "sel") {
      const s = await payreqStudentById(Number(itx.values?.[0]));
      return payreqShowTargets(itx, reqId, q, s ? [s] : [], s ? "선택한 대상이야." : "선택한 명부 행을 못 찾았어.");
    }
    if (action === "pickm") {
      const text = String(itx.fields.getTextInputValue("q") || "").trim();
      const cands = /^\d+$/.test(text) ? [await payreqStudentById(Number(text))].filter(Boolean) : await payreqCandidates(text);
      return payreqShowTargets(itx, reqId, q, cands, `입력: "${text}"`);
    }

    const approve = action === "go" || action === "sure";
    const patch = { status: approve ? "approved" : "rejected", decided_by: itx.user.id, decided_at: new Date().toISOString() };
    // 신청에 적힌 트레이너가 새로 받지 않는 사람이면 비우고 승인한다 — 포인트는 바로 들어가고 담당은 원장이 버튼으로 고른다(§9.90)
    const cleared = approve ? closedTrainers.clearedTrainer(q) : {};
    Object.assign(patch, cleared); Object.assign(q, cleared);
    let target = null;
    if (approve) {
      // 승인은 승인자가 고른 명부 행으로만 — §18d 트리거가 student_id 없이는 본표를 만들 수 없고, 잘못 붙으면 판수·금액이 남에게 간다.
      target = await payreqStudentById(arg);
      if (!target) return itx.reply({ content: `명부 #${arg} 행이 없어. 「대상 변경」으로 다시 골라줘.`, ephemeral: true });
      patch.student_id = target.id;
    }
    // 대기 중일 때만 바꾼다 — 그 사이 다른 버튼(통장 DM · 다른 서버)이 승인했으면 반려가 덮지 않는다(§9.45.8)
    const write = () => sbPatch("payment_requests", `id=eq.${reqId}&status=eq.pending`, patch);
    let patched = null;
    try {
      // 이중 반영 확인(§9.45.8 ②) — 이 신청의 돈이 안 보이는데 최근 들어간 포인트가 있으면 한 번 더 묻는다. 확인 · 승인 · 입금 줄 잇기는 한 묶음(approveCard).
      //   sure 버튼은 그때 본 마지막 번호를 싣는다 — 그 사이 또 들어갔으면 다시 묻는다.
      const done = approve ? await bankMatch.approveCard(q, target.id, { sure: action === "sure" ? Number(m[4]) : null, patch: write, sameDay: () => sameDay().catch((e) => { console.error("payreq_day", e?.status || e?.message); return false; }) }) : { patched: await write() };
      if (done.redo) return showNewDay();                       // 이은 입금의 날이 화면과 다르다 — 승인하지 않고 새 날을 보인다
      const guard = done.guard;
      if (guard) {
        return itx.update({
          content: (payreqBaseText(itx.message) + PAYREQ_MARK + payreqApplyLine(q, null, payDayNow) + `\n명부 #${target.id} ${target.name}\n\n` + guard.lines.join("\n")).slice(0, 1990),
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`payreq_sure:${reqId}:${target.id}:${guard.latest}`).setLabel("따로 들어온 돈이 맞아요 · 승인").setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`payreq_no:${reqId}`).setLabel("❌ 반려").setStyle(ButtonStyle.Danger),
          )],
        });
      }
      patched = done.patched;
    } catch (e) {
      // §18d 트리거 예외(잠금·판수 없음·명부 미연결 등)가 여기로 온다 — 상태는 롤백돼 pending 그대로다.
      // 사유를 오너에게 그대로 보인다(조용히 넘어가는 것이 9/17 사고의 본질 — 요건 3).
      console.error("payreq_patch", e?.message);
      let why = "";
      try { why = String(JSON.parse(e?.body || "{}").message || ""); } catch (_) {}
      return itx.reply({
        content: `#${reqId} 상태 갱신이 DB에서 거부됐어${why ? ` — ${why.slice(0, 300)}` : ""}\n원인을 고친 뒤 버튼을 다시 눌러줘(신청은 pending 그대로).`,
        ephemeral: true,
      });
    }
    if (Array.isArray(patched) && !patched.length) {        // 읽은 뒤 누르는 사이에 처리됐다 — 실제 상태대로 답하고 안내 · 알림은 보내지 않는다
      if (await payreqLoadPending(itx, reqId)) await itx.reply({ content: `#${reqId} 상태를 못 바꿨어. 버튼을 다시 눌러줘(신청은 pending 그대로).`, ephemeral: true });
      return;
    }
    let passed = null;                                          // 직강 시간권이면 넣은 결과(pass-payment.cjs) · 아니면 null
    if (approve) {
      console.log(`[payreq] approve #${reqId} → students.id=${target.id} (승인자 확정)`);
      if (passOfRequest(q)) await itx.deferUpdate().catch(() => {});   // 시간까지 넣으면 3초를 넘길 수 있어 먼저 받았다고 답한다
      passed = await passPay.apply(reqId, itx.user.id);         // 못 넣어도 승인은 그대로다 — 결과를 카드에 적고 다시 넣는 버튼을 단다
      emitPaymentConfirmed({ requestId: reqId, kind: q.kind, games: q.games, studentId: target.id, trainerId: q.trainer_id || null }).catch(() => {});   // Item 687 · 기본 OFF
      if (typeof paymentRoleGranter !== "undefined" && paymentRoleGranter?.grantForPayment) {
        paymentRoleGranter.grantForPayment({ requestId: reqId, kind: q.kind, games: q.games, studentId: target.id, trainerId: q.trainer_id || null, memo: q.memo || "", amount: q.amount ?? null }).catch(() => {});
      }
      // 유료 레슨·세트 승인 시 done/paused/prospect 자동 active 전환 + trainer_id 빈칸 채움(Item #680)
      if (isEligibleKind(q.kind)) {
        await ensureStudentActiveOnPayment(
          { sbSelect, sbPatch },
          {
            studentId: target.id,
            kind: q.kind,
            trainerId: q.trainer_id || null,
            currentStatus: target.status,
            currentTrainerId: target.trainer_id ?? null,
          },
        );
      } else if (String(q.requested_by || "").startsWith("trainer:") && target.status === "prospect") {
        // 「입금 받음」으로 같이 등록한 예비 수강생(§9.41.4) — 상담 승인도 정식 전환(담당 없으면 올린 트레이너). 반려면 예비 그대로.
        try {
          await sbPatch("students", `id=eq.${target.id}&status=eq.prospect`,
            { status: "active", ...(target.trainer_id ? {} : { trainer_id: q.trainer_id }) });
          console.log(`[payreq] #${reqId} 예비 #${target.id} → active`);
        } catch (e) { console.error("payreq_prospect_activate", e?.message); }
      }
      // 본표 반영 결과 — PATCH 응답(RETURNING)은 §18d AFTER 트리거가 payment_id 를 채우기 **전** 스냅샷이라
      // 항상 null 로 온다(9/20 #28 실측). 그래서 갱신 뒤 같은 행을 다시 읽는다. 컬럼 자체가 없으면(§18b 미실행) 종전대로 undefined.
      let row = Array.isArray(patched) ? patched[0] : null;
      if (row && Object.prototype.hasOwnProperty.call(row, "payment_id")) {
        try { row = (await sbSelect("payment_requests", `select=payment_id,lesson_enrollment_id&id=eq.${reqId}&limit=1`))[0] || row; }
        catch (e) { console.error("payreq_relink", e?.message); }
      }
      const linked = row && Object.prototype.hasOwnProperty.call(row, "payment_id") ? row.payment_id : undefined;
      if (q.trainer_id == null) trainerPick.tick().catch((e) => console.error("trainer_pick", e?.status || e?.message));   // 담당 고르기 DM(§9.90)
      const autoKind = ["판수", "상담", "세트"].includes(q.kind);
      const ledgerNote = (passed ? `\n${passed.ok ? "⏱️" : "⚠️"} ${passed.line}` : "") + (passed && !passed.ok ? "" : linked
        ? `\n🧾 본표 반영: payments #${linked}${row.lesson_enrollment_id ? ` · 등록 #${row.lesson_enrollment_id}` : ""}`
        : (linked === undefined
            ? "\n⚠️ 본표 연결 상태 미확인(§18b 역참조 컬럼 미실행) — 일일 미반영 알림이 잡아."
            : (autoKind
                ? "\n⚠️ 본표 미반영 — §18d 트리거 미실행이거나 기존 행 연결 실패. 일일 미반영 알림이 잡아."
                : `\n📎 ${q.kind} 결제는 자동 편입 대상이 아니야 — 수동 편입(SQL) 필요. 일일 미반영 알림에 남아.`)));
      // 원장 행에도 채널·수수료를 싣는다. 시트가 아직 정산 정본이라, 승인 화면에만 보이고
      // 복붙 행에 없으면 그로블 수수료가 원장에서 통째로 누락된다.
      const ch = q.pay_channel || "transfer";
      const showFee = ch !== "transfer" && hasRate(ch);
      const ledger = `${q.paid_on} | ${q.student_name} | ${q.trainer_name} | ${q.kind} | ${won(q.amount)}`
        + (q.games ? ` | ${q.games}판` : "")
        + ` | ${CHANNEL_LABEL[ch] || ch}`
        + (showFee ? ` | 수수료 ${won(feeFor(ch, q.amount))} | 순액 ${won(netFor(ch, q.amount))}` : "")
        + (q.memo ? ` | ${q.memo}` : "");
      // §28 — 승인은 결제만 확정한다. 신고 닉 ↔ 명부 닉은 보여 주기만 하고, 명부가 비어 있을 때 채우기는
      //   아래 「명부 닉네임 채우기」 버튼(오너가 누를 때만)으로 뗐다 — §28 설계의 「옵션」을 건별 선택으로 둔다.
      const nk = compareIgn(q.pubg_name, target.pubg_name);
      const nickNote = nk === "fill"
        ? `\n🎮 명부 닉네임 비어 있음 — 신고 닉 **${String(q.pubg_name).trim()}** 로 채우려면 아래 버튼(선택 · `
          + (q.pubg_platform ? `플랫폼 ${platLabel(q.pubg_platform)} · PUBG ${q.pubg_account_id ? "확인" : "미확인"} 도 함께)` : `플랫폼은 명부값 ${platLabel(target.pubg_platform)} 그대로)`)
        : (nk === "diff"
            ? `\n⚠️ 신고 닉 ${String(q.pubg_name).trim()} ≠ 명부 닉 ${target.pubg_name} — 명부는 그대로야(바꾸려면 오너가 /닉네임등록)`
            : "");
      const nickRows = nk === "fill"
        ? [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`payreqnick:${reqId}`).setLabel("🎮 명부 닉네임 채우기").setStyle(ButtonStyle.Secondary))]
        : [];
      // 현금영수증(계약 §9.5) — 승인 카드에도 번호 원문 · 자진발급 여부를 다시 띄우고, 아직이면 「발급함」 버튼을 단다.
      const crLine = payreqIntake.receiptOwnerLine(q);
      const crRows = crLine && !q.cash_receipt_issued_at ? [payreqReceiptRow(reqId)] : [];
      const units = await payreqIntake.loadProducts();
      await (itx.deferred ? (x) => itx.editReply(x) : (x) => itx.update(x))({
        content:
          `✅ **#${reqId} 승인** — ${q.student_name} · ${won(q.amount)}원 (${q.kind}${q.games ? ` ${payreqIntake.productText(q, units)}` : ""})`
          + ` · 명부 #${target.id} ${target.name}${target.name !== q.student_name ? `(신청명 ${q.student_name})` : ""}`
          + `\n· 채널: ${channelLine(ch, q.amount)}`
          + (q.deposit_ref && ch === "groble" ? `\n· 그로블 주문번호: ${q.deposit_ref}` : "")
          + (crLine ? `\n· ${crLine}` : "")
          + ledgerNote
          + nickNote
          + `\n📋 결제_원장 기입 행(복붙):\n\`${ledger}\``
          + `\n⚠️ 기입 전 원장 ${Number(String(q.paid_on).slice(5, 7))}월 구간 중복키(입금일|이름|금액) 확인 · 판수 결제면 레슨로그 결제금액·판수도 갱신.`,
        components: [...passPayMod.retryRow(reqId, passed), ...nickRows, ...crRows],
      });
    } else {
      await itx.update({ content: `❌ **#${reqId} 반려** — ${q.student_name} · ${Number(q.amount).toLocaleString("ko-KR")}원`, components: [] });
    }
    // 신규 자동 안내(§9.37.3) — 승인 직후 · 앱 미연결 수강생에게 한 번(못 찾으면 담당 트레이너 몫). 실패해도 승인은 그대로다.
    if (approve && target && q.kind !== "상담")
      welcomeGuide.run({ studentId: target.id, trainerId: q.trainer_id, requestedBy: q.requested_by, kind: q.kind })
        .then((r) => console.log(`[welcome] #${reqId} student #${target.id} ${r.status}${r.route ? ` ${r.route} ok=${r.ok}` : ` ${r.reason}`}`))
        .catch((e) => console.error("welcome_dm", e?.message));
    // 앱 입금 신청(계약 §9.5·§9.6)은 신청자가 **수강생**이다 — requested_by = "app:<명부 id>".
    //   아래 트레이너용 반말 통보를 그대로 보내면 수강생이 「결제 신청 #N 승인」 반말을 받는다.
    //   수강생에게는 ui-copy 요체로, 돈 문구라 이모지 없이 보낸다(§2).
    if (String(q.requested_by || "").startsWith("app:")) {
      try {
        const sid = approve ? target.id : Number(q.student_id);
        const stu = sid ? (await sbSelect("students", `select=discord_id&id=eq.${sid}&limit=1`))[0] : null;
        let msg;
        if (!approve) {
          msg = "입금 확인이 안 됐어요. 입금자명과 금액을 한 번만 봐 주세요. 막히면 이무리 원장님께 말해 주세요.";
        } else if (q.kind === "상담") {
          msg = "레벨 테스트 입금을 확인했어요.";
        } else if (passed?.ok) {
          msg = passPayMod.studentText(passed);
        } else {
          // 판수가 실제로 들어갔을 때만 그렇게 말한다(본표 연결 확인분). 아니면 사실만.
          const reflected = await sbSelect("payment_requests", `select=payment_id&id=eq.${reqId}&limit=1`)
            .then((r) => !!r[0]?.payment_id).catch(() => false);
          msg = reflected && q.games
            ? `입금을 확인했어요. 레슨 수강권 ${q.games}회가 반영됐어요!`
            : "입금을 확인했어요. 남은 수업 회차 반영까지 조금 걸릴 수 있어요.";
        }
        await discordDM(stu?.discord_id, msg);
      } catch (e) { console.error("payreq_notify_student", e?.message); }
      return;
    }
    // 「입금 받음」(§9.40) — requested_by = "trainer:<staff id>". 디코 id 가 아니라 아래 users.fetch 로는 못 보낸다.
    //   올린 트레이너에게 존댓말로(오너 지시 10/19 · 트레이너 쪽 문구 존댓말) · 수강생은 디코 닉으로 · 돈 문구라 이모지 없이.
    if (String(q.requested_by || "").startsWith("trainer:")) {
      try {
        const staffId = Number(String(q.requested_by).slice(8));
        const st = Number.isInteger(staffId) && staffId > 0
          ? (await sbSelect("staff", `select=discord_id&id=eq.${staffId}&limit=1`))[0] : null;
        const sid = approve ? target.id : Number(q.student_id);
        const stu = sid ? (await sbSelect("students", `select=name,discord_nick&id=eq.${sid}&limit=1`))[0] : null;
        const reflected = approve
          ? await sbSelect("payment_requests", `select=payment_id&id=eq.${reqId}&limit=1`).then((r) => !!r[0]?.payment_id).catch(() => false)
          : false;
        await discordDM(st?.discord_id, paymentReceived.trainerResultText(q, approve, { nick: stu ? paymentReceived.nickOf(stu) : null, reflected }));
      } catch (e) { console.error("payreq_notify_trainer", e?.message); }
      return;
    }
    // 그로블 웹훅 자동 생성 신청(Item #680) — 디코 유저 ID 가 아니므로 아래 users.fetch 생략
    if (String(q.requested_by || "").startsWith("groble:")) return;
    // 신청 트레이너에게 결과 통보(best-effort — 실패해도 처리 자체는 완료)
    try {
      const requester = await client.users.fetch(q.requested_by);
      await requester.send(approve
        ? `✅ 결제 신청 #${reqId} 승인 — ${q.student_name} · ${Number(q.amount).toLocaleString("ko-KR")}원 (${q.kind}${q.games ? ` ${q.games}판` : ""})`
        : `❌ 결제 신청 #${reqId} 반려 — ${q.student_name} · ${Number(q.amount).toLocaleString("ko-KR")}원. 내용 확인 후 다시 신청해줘.`);
    } catch (e) { console.error("payreq_notify", e?.message); }
  });

  // 현금영수증 「발급함」(계약 §9.5 · 오너 OK 2026-09-30) — 오너가 홈택스에서 발급(또는 자진발급)한 뒤 누른다.
  //   발급일만 적는다(cash_receipt_issued_at · _by). 조건부 PATCH 라 두 번 눌러도 한 번만 찍힌다.
  //   카드에서는 이 버튼 줄만 빼고 승인 · 반려 버튼은 그대로 둔다(승인 전에 먼저 발급할 수도 있다).
  //   ⚠️ 번호 원문은 로그에 남기지 않는다 — 신청 번호만.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = String(itx.customId || "").match(/^payreq_cr:(\d+)$/);
    if (!m) return;
    if (!isPayreqOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    const reqId = Number(m[1]);
    let rows = null;
    try {
      rows = await sbPatch("payment_requests", `id=eq.${reqId}&cash_receipt_issued_at=is.null`,
        { cash_receipt_issued_at: new Date().toISOString(), cash_receipt_issued_by: itx.user.id });
    } catch (e) {
      console.error("payreq_cr", reqId, e?.message);
      return itx.reply({ content: `#${reqId} 발급 기록을 못 남겼어. 잠시 뒤 다시 눌러줘.`, ephemeral: true });
    }
    if (!Array.isArray(rows) || !rows.length)
      return itx.reply({ content: `#${reqId} 는 이미 발급 기록이 있어.`, ephemeral: true });
    const stamp = new Date(Date.now() + 9 * 3600000).toISOString().slice(5, 16).replace("T", " ").replace("-", "/");
    const keep = (itx.message?.components || []).filter((r) =>
      !(r.components || []).some((c) => String(c.customId || "").startsWith("payreq_cr:")));
    console.log(`[payreq] cash receipt issued #${reqId}`);
    return itx.update({ content: `${itx.message?.content || ""}\n· 현금영수증 발급함 ${stamp}`, components: keep });
  });

  // 「시간 다시 넣기」 — 승인은 됐는데 산 시간이 안 들어간 직강 시간권(pass-payment.cjs). 이미 들어갔으면 DB 가 그것을 돌려준다(두 번 안 들어간다)
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = passPayMod.RETRY_RE.exec(String(itx.customId || ""));
    if (!m) return;
    if (!isPayreqOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    const reqId = Number(m[1]);
    await itx.deferUpdate().catch(() => {});
    const r = await passPay.apply(reqId, itx.user.id, { ok: passPayMod.okOf(itx.customId) });      // 「확인했어, 그대로 넣기」면 버튼에 적힌 것만 원장이 확인한 것이다
    const keep = (itx.message?.components || []).filter((row) => !(row.components || []).some((c) => passPayMod.RETRY_RE.test(String(c.customId || ""))));
    const text = String(itx.message?.content || "").split("\n↻ ")[0].slice(0, 1800);
    return itx.editReply({ content: `${text}\n↻ ${r ? r.line : "시간권 신청이 아니야."}`, components: [...passPayMod.retryRow(reqId, r), ...keep] })
      .catch((e) => console.error("payreq_pass", reqId, e?.message));
  });

  // §28 — 승인된 결제 신청의 신고 닉으로 명부 빈칸 채우기(오너 버튼 · 빈칸만 · 덮어쓰기 없음 · admin_audit 기록).
  //   승인 핸들러와 뗀 이유: 결제 승인에 명부 쓰기를 묶지 않는다 — 오너가 카드에서 보고 누를 때만 쓴다.
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = String(itx.customId || "").match(/^payreqnick:(\d+)$/);
    if (!m) return;
    if (!isPayreqOwner(itx)) return itx.reply({ content: "오너 전용 버튼이야.", ephemeral: true });
    const reqId = Number(m[1]);
    const close = (line) => itx.update({ content: `${itx.message?.content || ""}\n${line}`.slice(0, 2000), components: [] });
    let q = null, st = null;
    try {
      q = (await sbSelect("payment_requests", `select=*&id=eq.${reqId}&limit=1`))[0] || null;   // * = §28b 컬럼이 있으면 함께
      if (q?.student_id)
        st = (await sbSelect("students", `select=id,pubg_name,pubg_platform&id=eq.${q.student_id}&limit=1`))[0] || null;
    } catch (e) {
      console.error("payreq_nick_load", e?.message);
      return itx.reply({ content: "DB 를 못 읽었어. 잠시 뒤 다시 눌러줘.", ephemeral: true });
    }
    if (!q || q.status !== "approved" || !st) return close("· 명부 닉네임 채우기 안 함 — 승인 상태·명부 연결을 확인하지 못했어");
    const nk = compareIgn(q.pubg_name, st.pubg_name);
    if (nk !== "fill")
      return close(nk === "match" ? "· 명부 닉네임은 이미 신고 닉과 같아 ✅"
        : (nk === "none" ? "· 신고 닉이 없어서 채울 값이 없어" : "· 명부 닉네임은 그 사이 다른 값으로 채워졌어 — 그대로 뒀어"));
    const nick = String(q.pubg_name).trim();
    let f = null;
    // 신청에 플랫폼이 있으면(§28b) 닉·플랫폼·계정 id 를 함께 — 신고 플랫폼으로 조회한 결과라 짝이 맞는다. 없으면 닉만(명부 플랫폼 유지).
    const fill = { pubg_name: nick };
    if (q.pubg_platform === "steam" || q.pubg_platform === "kakao") {
      fill.pubg_platform = q.pubg_platform;
      fill.pubg_account_id = q.pubg_account_id || null;
    }
    try { f = await sbPatch("students", `id=eq.${st.id}&${ignGuardFilter(st.pubg_name ?? null)}`, fill); }
    catch (e) {
      console.error("payreq_nick_fill", e?.message);
      return itx.reply({ content: "명부 저장에 실패했어. /닉네임등록 으로 넣어줘.", ephemeral: true });
    }
    if (!Array.isArray(f) || !f.length) return close("· 명부 닉네임은 그 사이 누가 먼저 채웠어 — 명부값 유지");
    try {
      await sbInsert("admin_audit", {
        actor_id: itx.user.id, actor_name: itx.user.globalName || itx.user.username,
        action: "student.pubg_name", target: `student:${st.id}`,
        detail: { from: null, to: nick, platform: fill.pubg_platform || st.pubg_platform || null, account: !!fill.pubg_account_id, via: `payreq#${reqId}` },
      });
    } catch (e) { console.error("payreq_nick_audit", e?.message); }
    console.log(`[nick] student#${st.id} pubg_name 등록 (payreq#${reqId} · owner)`);
    return close(fill.pubg_platform
      ? `🎮 명부 닉네임 채움 ✅ **${nick}** — 플랫폼 ${platLabel(fill.pubg_platform)} · PUBG ${fill.pubg_account_id ? "확인" : "미확인"}`
      : `🎮 명부 닉네임 채움 ✅ **${nick}** — 플랫폼은 명부값 ${platLabel(st.pubg_platform)} 그대로(다르면 /닉네임등록)`);
  });

  // ── 승급 DM 액션 버튼 (트레이너 DM · 관제탑 8/18 지시 2) ───────────────────
  // 문구 "복사" 버튼 — 디스코드에는 클립보드 API가 없다. 코드블록으로 ephemeral 회신하면
  // 모바일·데스크톱 모두 한 번 탭으로 복사된다(가장 가까운 구현).
  // 상태는 DB가 들고 있어 재기동을 넘긴다 — customId에는 student_id만 싣는다(payreq와 같은 이유).
  client.on("interactionCreate", async (itx) => {
    if (!itx.isButton()) return;
    const m = itx.customId.match(/^promo_(congrats|review|case):(\d+)$/);
    if (!m) return;
    const sid = Number(m[2]);
    if (!hasSupabase()) return itx.reply({ content: "DB 연동 준비 전이야.", ephemeral: true });
    let stu = null, snap = null;
    try {
      stu = (await sbSelect("students", `select=id,name,trainer_id&id=eq.${sid}&limit=1`))[0] || null;
      snap = (await sbSelect("student_snapshots",
        `select=tier,sub_tier,best_rank_point,created_at&student_id=eq.${sid}&snapshot_type=eq.tracking&order=created_at.desc&limit=1`))[0] || null;
    } catch (e) { console.error("promo_btn_fetch", e?.message); }
    if (!stu) return itx.reply({ content: `#${sid} 학생을 못 찾았어(명부 확인 필요).`, ephemeral: true });
    const tier = snap ? tierLabel(snap.tier, snap.sub_tier, snap.best_rank_point) : "현재 티어";
    if (m[1] === "case") {
      // graduations 등재는 **트레이너 지급율 래칫에 직접 반영**된다(0.65 + floor(Σweight/5)×0.01).
      // 그래서 신청만 오너에게 넘기고 자동 삽입하지 않는다 — 영구 Level 0(정산).
      let ok = false;
      try {
        if (process.env.MRI_OWNER_ID) {
          const owner = await client.users.fetch(process.env.MRI_OWNER_ID);
          await owner.send(`🗂️ **케이스 등재 신청** — ${stu.name} #${stu.id}\n`
            + `· 신청: ${TRAINER_MAP[itx.user.id] || itx.user.username}\n· 티어: ${tier}\n`
            + `· 신청 시각: ${kstNow().date} ${kstNow().hm} (KST)\n`
            + `※ \`graduations\` 등재는 지급율 래칫에 반영되므로 자동 삽입하지 않았습니다 — 오너가 직접 실행하세요.`);
          ok = true;
        }
      } catch (e) { console.error("promo_case_dm", e?.message); }
      return itx.reply({ content: ok
        ? `✅ 케이스 등재 신청을 오너에게 보냈어 — ${stu.name} #${stu.id} · ${tier}\n등재 여부는 오너가 판단해(자동 등재 아님).`
        : `⚠️ 오너 DM 발송에 실패했어. ${stu.name} #${stu.id} · ${tier} 로 직접 전달해줘.`, ephemeral: true });
    }
    const text = m[1] === "congrats"
      ? `${stu.name}님, ${tier} 달성 축하드립니다! 🎉\n`
        + `수업에서 짚었던 부분이 그대로 전적에 나왔습니다.\n`
        + `다음 구간도 같은 방식으로 잡아드릴게요.`
      : `${stu.name}님, ${tier} 달성 축하드립니다!\n`
        + `괜찮으시면 이번 성장 과정에 대한 짧은 후기를 남겨주실 수 있을까요?\n`
        + `· 수업 전 가장 답답했던 점\n· 수업 후 달라진 점 한 가지\n`
        + `두세 줄이면 충분합니다. 남겨주신 후기는 동의하신 범위 안에서만 사용합니다.`;
    return itx.reply({ content: `📋 ${m[1] === "congrats" ? "축하" : "후기 요청"} 문구 — 아래를 탭하면 복사돼:\n\`\`\`\n${text}\n\`\`\``, ephemeral: true });
  });

  // ── /등록계현황 : [오너 DM] 시즌 등록 현황·미등록자(역할 G/M/I 대비)·중복 account_id 감지 ──
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "등록계현황") return;
    if (itx.guildId) return itx.reply({ content: "이 명령은 오너 DM에서만 사용해요.", ephemeral: true });
    if (!process.env.MRI_OWNER_ID || itx.user.id !== process.env.MRI_OWNER_ID)
      return itx.reply({ content: "오너 전용 명령이에요.", ephemeral: true });
    if (!process.env.SUPABASE_URL) return itx.reply({ content: "DB 연동 준비 전이야.", ephemeral: true });
    await itx.deferReply({ ephemeral: true });
    const season = itx.options.getInteger("시즌") || PUBG_CUR_SEASON_NUM;
    try {
      const rows = await sbSelect("clan_registry", `select=discord_id,platform,pubg_name,account_id,active_hours,ownership_confirmed&season=eq.${season}`);
      const summary = clanRegistryMod.summarizeSeasonStatus(rows);
      const regByDiscord = summary.discordIds;
      // 명의 확인(계정 정책 v2) — 확인 단계 도입 전 등록분은 미확인으로 남는다
      const unconfirmed = summary.unconfirmed;
      const confirmLine = unconfirmed.length
        ? `🔒 명의 미확인 **${unconfirmed.length}건** / ${summary.totalAccounts}계정`
          + "\n" + unconfirmed.slice(0, 20).map((r) => `· ${r.pubg_name}`).join("\n")
          + (unconfirmed.length > 20 ? `\n· 외 ${unconfirmed.length - 20}건` : "")
        : `🔒 명의 확인 완료 ${summary.totalAccounts}계정 (미확인 0)`;
      // 시간대 분포 (팀 매칭 편성용 · 1인 중복 집계 방지)
      const hourOrder = ["밤", "저녁", "새벽", "낮", "유동적"];
      const hourLine = "🕒 시간대: " + (hourOrder.filter((h) => summary.hourCnt[h]).map((h) => `${h} ${summary.hourCnt[h]}`).join(" · ") || "입력 없음") + (summary.hourBlank ? ` · 미입력 ${summary.hourBlank}` : "");
      // 중복 account_id (서로 다른 discord_id 간 공유 의심)
      const dupAcc = summary.dupAcc;
      // 역할 G/M/I 보유자 대비 미등록자 (best-effort — GUILD_MEMBERS intent 필요)
      let unregLine = "역할 대비 미등록자: 조회 생략(LESSON_GUILD_ID/DISCORD_ROLE_* env 미설정)";
      const gid = process.env.LESSON_GUILD_ID;
      const roleIds = [process.env.DISCORD_ROLE_G, process.env.DISCORD_ROLE_M, process.env.DISCORD_ROLE_I].filter(Boolean);
      if (gid && roleIds.length) {
        try {
          const guild = await client.guilds.fetch(gid);
          const members = await guild.members.fetch();
          const roleHolders = members.filter((m) => m.roles.cache.some((r) => roleIds.includes(r.id)));
          const unreg = roleHolders.filter((m) => !regByDiscord.has(m.id));
          unregLine = `역할(G/M/I) 보유 ${roleHolders.size}명 중 **미등록 ${unreg.size}명**`
            + (unreg.size ? "\n" + [...unreg.values()].slice(0, 40).map((m) => `· ${m.displayName}`).join("\n") : "");
        } catch (e) { unregLine = `역할 대비 미등록자 조회 실패(${e?.message || "권한/Intent 확인"})`; }
      }
      const dupLine = dupAcc.length
        ? "⚠️ 중복 account_id(계정공유·타인명의 의심):\n" + dupAcc.map(([, names]) => `· ${names.join(" / ")}`).join("\n")
        : "중복 account_id 없음";
      // 전환 승인 대기(§20 게이트). 테이블 미실행이면 섹션 자체를 생략한다(degrade).
      let pendLine = "";
      try {
        const pend = await sbSelect("registry_transfer_requests",
          `select=id,tier,from_pubg_name,to_pubg_name,requested_at&season=eq.${season}&status=eq.pending`);
        if (pend.length)
          pendLine = `\n\n⏳ 전환 승인 대기 **${pend.length}건** — 오너 DM 버튼으로 처리\n`
            + pend.map((r) => `· #${r.id} ${r.from_pubg_name} → ${r.to_pubg_name} (${r.tier}, ${String(r.requested_at).slice(0, 10)} 신청)`).join("\n");
      } catch (_) {}
      await itx.editReply(`📋 등록계 현황 (시즌 ${season})\n등록 ${summary.uniqueMembers}명 · ${summary.totalAccounts}계정 (스팀 ${summary.steamAccounts} · 카카오 ${summary.kakaoAccounts} · 다계정 보유 ${summary.multiAccountMembers}명)\n${hourLine}\n${confirmLine}\n\n${unregLine}\n\n${dupLine}${pendLine}`);
    } catch (e) {
      console.error("registry_status_failed", e?.message);
      await itx.editReply("현황 조회 중 오류가 났어.");
    }
  });

  // ── Phase 1.4 /승급 : 오너 DM 전용. graduations insert → 지급율 래칫 자동 갱신 ──
  //   지급율 = 0.65 + floor(Σweight(via_lesson)/5)×0.01 (admin-panel.js trainerBaseRate와 동일식).
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "승급") return;
    if (itx.guildId) return itx.reply({ content: "이 명령은 오너 DM에서만 사용해요.", ephemeral: true });
    if (!process.env.MRI_OWNER_ID || itx.user.id !== process.env.MRI_OWNER_ID)
      return itx.reply({ content: "오너 전용 명령이야.", ephemeral: true });
    if (!hasSupabase())
      return itx.reply({ content: "DB 연동 미설정(SUPABASE 미배포).", ephemeral: true });

    const studentName = (itx.options.getString("학생") || "").trim();
    const tier = itx.options.getString("티어");
    const trainerName = (itx.options.getString("트레이너") || "").trim() || TRAINER_MAP[itx.user.id] || "";
    const note = (itx.options.getString("메모") || "").trim() || null;
    if (!studentName || !["마스터", "서바이버"].includes(tier))
      return itx.reply({ content: "학생명·티어(마스터/서바이버)를 확인해줘.", ephemeral: true });

    await itx.deferReply({ ephemeral: true });
    try {
      // 트레이너 staff.id 해석(이름)
      let trainer_id = null;
      if (trainerName) {
        const st = await sbSelect("staff", `select=id&name=eq.${encodeURIComponent(trainerName)}&limit=1`);
        trainer_id = st[0] ? st[0].id : null;
      }
      if (!trainer_id)
        return itx.editReply(`트레이너를 못 찾았어(${trainerName || "미지정"}). '트레이너' 옵션에 정확한 이름을 넣어줘.`);
      // 학생 매핑(선택 — 없으면 이름만 기록)
      let student_id = null;
      try {
        const su = await sbSelect("students", `select=id&name=eq.${encodeURIComponent(studentName)}${NOT_MERGED}&limit=1`);
        student_id = su[0] ? su[0].id : null;
      } catch (e) { console.error("sung_student_lookup", e?.message); }
      const weight = tier === "서바이버" ? 3 : 1;   // 서버가 tier→weight 강제
      await sbInsert("graduations", {
        trainer_id, student_name: studentName.slice(0, 40), student_id,
        tier, weight, via_lesson: true, achieved_at: kstToday(), note,
      });
      // 갱신된 지급율 계산해 응답
      const grads = await sbSelect("graduations", `select=weight,via_lesson&trainer_id=eq.${trainer_id}`);
      const wsum = grads.filter((g) => g.via_lesson !== false).reduce((a, g) => a + (g.weight || 0), 0);
      const rate = Math.round((0.65 + Math.floor(wsum / 5) * 0.01) * 100) / 100;
      await itx.editReply(`✅ 승급 등록 — ${trainerName} · ${studentName} (${tier}, +${weight})\n지급율: **${Math.round(rate * 100)}%** (Σweight ${wsum})`);
      try {
        await sbInsert("admin_audit", {
          actor_id: itx.user.id, actor_name: "owner(디스코드)", action: "graduation.add",
          target: `staff:${trainer_id}`, detail: { student_name: studentName, tier, weight },
        });
      } catch (e) { console.error("sung_audit", e?.message); }
    } catch (e) {
      console.error("sung_failed", e?.message);
      await itx.editReply("승급 등록 중 오류가 났어. 잠시 후 다시 시도해줘.");
    }
  });

  // ── /피드백채널현황 : 레슨 피드백 서버(FEEDBACK_GUILD_IDS) 채널 실측 — 오너 전용 · 읽기만 ──
  //   오너 요청 2026-09-24 ③. 세션(Claude Code)은 DISCORD_TOKEN 을 쓸 수 없어 봇이 대신 센다.
  //   서버별: 전체 채널 수 · 텍스트 채널 수 · 봇이 읽을 수 있는 채널 수(ViewChannel + ReadMessageHistory) ·
  //   채널별 메시지 수 · 첨부 수 · 첫/마지막 메시지 시각 · 권한이 막힌 채널과 부족한 권한. 본문은 로그에 남기지 않는다.
  //   **읽기만 한다** — send/edit/delete/react 없음. FEEDBACK_GUILD_IDS 는 읽기만 하고 바꾸지 않는다.
  //   결과는 에페메럴 요약(서버 단위) + 콘솔 로그 [fbscan](채널 단위 · 세션이 Railway 로그로 수집).
  //   페이싱: 페이지(100건)마다 350ms · 채널당 5,000건 상한 · 전체 12분 예산(디스코드 인터랙션 토큰 15분 안에 끝낸다).
  const FBSCAN_MAX_MSGS_PER_CH = 5000;
  const FBSCAN_PAGE_DELAY_MS = 350;
  const FBSCAN_TIME_BUDGET_MS = 12 * 60 * 1000;
  let fbscanRunning = false;
  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand() || itx.commandName !== "피드백채널현황") return;
    if (!process.env.MRI_OWNER_ID || itx.user.id !== process.env.MRI_OWNER_ID)
      return itx.reply({ content: "오너만 쓸 수 있어.", ephemeral: true });
    if (!FB_GUILDS.length)
      return itx.reply({ content: "FEEDBACK_GUILD_IDS 미설정 — 실측할 서버가 없어.", ephemeral: true });
    if (fbscanRunning)
      return itx.reply({ content: "이미 실측 중이야. 끝나면 로그에 `[fbscan] done` 이 찍혀.", ephemeral: true });
    fbscanRunning = true;
    await itx.deferReply({ ephemeral: true });
    const started = Date.now();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lines = [];
    try {
      for (const gid of FB_GUILDS) {
        let guild;
        try { guild = await client.guilds.fetch(gid); }
        catch (e) { console.log(`[fbscan] guild=${gid} unreachable err=${e?.message}`); lines.push(`· ${gid}: 접근 불가(봇 미입장?)`); continue; }
        const me = guild.members.me || await guild.members.fetchMe();
        const all = await guild.channels.fetch();
        // 텍스트 계열만 센다: GuildText(0) · GuildAnnouncement(5). 카테고리·음성·포럼·스레드는 전체 수에만 들어간다.
        const textChs = [...all.values()].filter((c) => c && (c.type === 0 || c.type === 5))
          .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0));
        let readable = 0, blocked = 0, skipped = 0, msgsTotal = 0, attTotal = 0;
        for (const ch of textChs) {
          const perms = ch.permissionsFor(me);
          const missing = [];
          if (!perms?.has("ViewChannel")) missing.push("ViewChannel");
          if (!perms?.has("ReadMessageHistory")) missing.push("ReadMessageHistory");
          if (missing.length) {
            blocked++;
            console.log(`[fbscan] blocked guild=${gid} ch=${ch.id} name=${ch.name} missing=${missing.join("+")}`);
            continue;
          }
          readable++;
          if (Date.now() - started > FBSCAN_TIME_BUDGET_MS) {
            skipped++;
            console.log(`[fbscan] skipped guild=${gid} ch=${ch.id} name=${ch.name} reason=time_budget`);
            continue;
          }
          let count = 0, att = 0, oldest = null, newest = null, before, capped = false;
          try {
            for (;;) {
              const page = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
              if (!page.size) break;
              for (const m of page.values()) {
                count++; att += m.attachments.size;
                if (oldest == null || m.createdTimestamp < oldest) oldest = m.createdTimestamp;
                if (newest == null || m.createdTimestamp > newest) newest = m.createdTimestamp;
              }
              before = page.last().id;                       // fetch 는 최신순 — 마지막이 가장 오래된 것
              if (page.size < 100) break;
              if (count >= FBSCAN_MAX_MSGS_PER_CH) { capped = true; break; }
              await sleep(FBSCAN_PAGE_DELAY_MS);
            }
          } catch (e) {
            console.log(`[fbscan] error guild=${gid} ch=${ch.id} name=${ch.name} err=${e?.message}`);
            continue;
          }
          msgsTotal += count; attTotal += att;
          console.log(`[fbscan] ch guild=${gid} ch=${ch.id} name=${ch.name} msgs=${count}${capped ? "+" : ""} att=${att} oldest=${oldest ? new Date(oldest).toISOString() : "-"} newest=${newest ? new Date(newest).toISOString() : "-"}`);
        }
        console.log(`[fbscan] guild=${gid} name=${guild.name} channels=${all.size} text=${textChs.length} readable=${readable} blocked=${blocked} skipped=${skipped} msgs=${msgsTotal} att=${attTotal}`);
        lines.push(`· **${guild.name}** — 채널 ${all.size}(텍스트 ${textChs.length}) · 읽기 가능 ${readable} · 권한 막힘 ${blocked}${skipped ? ` · 시간 예산으로 건너뜀 ${skipped}` : ""} · 메시지 ${msgsTotal} · 첨부 ${attTotal}`);
      }
      const secs = Math.round((Date.now() - started) / 1000);
      console.log(`[fbscan] done guilds=${FB_GUILDS.length} elapsed=${secs}s`);
      await itx.editReply(`🔎 피드백 채널 실측 완료 (${secs}초 · 읽기만)\n${lines.join("\n")}\n채널별 메시지·첨부·최고 메시지일과 권한 막힌 채널 목록은 서버 로그 \`[fbscan]\` 에 있어.`);
    } catch (e) {
      console.error("fbscan_failed", e?.message);
      await itx.editReply("실측 실패 — 서버 로그 fbscan_failed 확인.").catch(() => {});
    } finally { fbscanRunning = false; }
  });

  client.on("interactionCreate", async (itx) => {
    if (!itx.isChatInputCommand()) return;
    const cmd = itx.commandName;
    const DB_CMDS = ["전적등록", "수료처리", "전적요청"];
    const ROLE_CMDS = ["반배정", "수강종료", "정합성점검"];
    if (![...DB_CMDS, ...ROLE_CMDS].includes(cmd)) return;
    if (DB_CMDS.includes(cmd) && !reviewsReady())
      return itx.reply({ content: "저장소가 아직 설정 전이야. 운영진에게 문의해줘.", ephemeral: true });

    // ── /전적등록 : 닉 저장 + baseline 스냅샷 ──
    if (cmd === "전적등록") {
      const steam = (itx.options.getString("스팀") || "").trim();
      const kakao = (itx.options.getString("카카오") || "").trim();
      if (!steam && !kakao)
        return itx.reply({ content: "스팀 또는 카카오 닉 중 하나는 입력해줘.", ephemeral: true });
      await itx.deferReply({ ephemeral: true });
      try {
        await sbUpsert("pubg_nicks", {
          discord_id: itx.user.id, discord_name: itx.user.globalName || itx.user.username,
          steam: steam || null, kakao: kakao || null, updated_at: new Date().toISOString(),
        }, "discord_id");
        const lines = [];
        for (const [plat, nick] of [["steam", steam], ["kakao", kakao]]) {
          if (!nick) continue;
          const ko = plat === "steam" ? "스팀" : "카카오";
          try {
            const { snap, skipped } = await saveSnapshot(itx.user, plat, nick, "baseline");
            lines.push(`· ${ko} ${snap.playerName} — ${snap.tierLabel}` +
              (snap.bestRankPoint ? ` (${snap.bestRankPoint} RP)` : "") +
              (skipped ? " · 시작점 이미 있음" : " · 시작점 기록 ✅"));
          } catch (e) {
            lines.push(`· ${ko} ${nick} — 전적 조회 실패 (${e.status === 404 ? "닉 확인 필요" : "잠시 후 재시도"})`);
          }
        }
        await itx.editReply("✅ 등록 완료! 지금 전적을 '시작점'으로 저장했어.\n" + lines.join("\n") +
          "\n(전적 데이터는 성장 통계 용도로만 사용돼요)");
      } catch (e) {
        console.error("register_failed", e?.message);
        await itx.editReply("저장 중 오류가 났어. 잠시 후 다시 시도해줘.");
      }
      return;
    }

    // ── /수료처리 : after 스냅샷 + delta (운영진) ──
    if (cmd === "수료처리") {
      if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진만 사용할 수 있어.", ephemeral: true });
      const target = itx.options.getUser("대상");
      await itx.deferReply({ ephemeral: true });
      try {
        const nrows = await sbSelect("pubg_nicks", `select=steam,kakao,discord_name&discord_id=eq.${target.id}&limit=1`);
        if (!nrows.length) return itx.editReply(`${target.username} 님은 아직 /전적등록을 안 했어. 먼저 /전적요청으로 안내해줘.`);
        const out = [];
        for (const [plat, nick] of [["steam", nrows[0].steam], ["kakao", nrows[0].kakao]]) {
          if (!nick) continue;
          const ko = plat === "steam" ? "스팀" : "카카오";
          try {
            const { snap } = await saveSnapshot(target, plat, nick, "after");
            const base = (await sbSelect("student_snapshots",
              `select=tier_index,tier,sub_tier,best_rank_point&discord_id=eq.${target.id}&platform=eq.${plat}&snapshot_type=eq.baseline&order=created_at.asc&limit=1`))[0];
            if (base) {
              const up = snap.tierIdx - (base.tier_index || 0);
              const baseLabel = tierLabel(base.tier, base.sub_tier, base.best_rank_point);
              out.push(`· ${ko} ${snap.playerName}: ${baseLabel} → ${snap.tierLabel}` +
                (up > 0 ? `  ▲${up}티어` : up < 0 ? "  (하락)" : "  (유지)"));
            } else {
              out.push(`· ${ko} ${snap.playerName}: 시작점 없음 (after만 기록)`);
            }
          } catch (e) {
            out.push(`· ${ko}: 조회 실패 (${e.status === 404 ? "닉 확인" : "재시도"})`);
          }
        }
        await itx.editReply(`📋 수료 처리 완료 — ${nrows[0].discord_name}\n` + out.join("\n"));
      } catch (e) {
        console.error("graduate_failed", e?.message);
        await itx.editReply("처리 중 오류. 잠시 후 재시도.");
      }
      return;
    }

    // ── /전적요청 : 미등록 멤버 안내 DM (운영진, 페이싱) ──
    if (cmd === "전적요청") {
      if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진만 사용할 수 있어.", ephemeral: true });
      const role = itx.options.getRole("역할");
      const extra = (itx.options.getString("메시지") || "").trim();
      await itx.deferReply({ ephemeral: true });
      try {
        const reg = await sbSelect("pubg_nicks", "select=discord_id");
        const regSet = new Set(reg.map((r) => r.discord_id));
        await itx.guild.members.fetch();
        const targets = [...role.members.values()].filter((m) => !m.user.bot && !regSet.has(m.id)).slice(0, 200);
        const msg = `안녕하세요! **MRI ACADEMY** 입니다.\n수강 성과(전·후 성장) 추적을 위해 서버에서 \`/전적등록\` 명령으로 PUBG 닉을 등록해 주세요. (스팀/카카오)\n등록 시점 전적이 '시작점'으로 저장되고, 수료 시 성장폭이 계산됩니다. 데이터는 성장 통계에만 사용돼요.${extra ? "\n\n" + extra : ""}`;
        let sent = 0, failed = 0;
        for (const m of targets) {
          try { await m.send(msg); sent++; } catch { failed++; }
          await new Promise((r) => setTimeout(r, 1600)); // 스팸 방지
        }
        await itx.editReply(`📨 안내 DM 발송 완료\n· 대상(미등록): ${targets.length}명\n· 성공 ${sent} / 실패(DM차단 등) ${failed}`);
      } catch (e) {
        console.error("dm_campaign_failed", e?.message);
        await itx.editReply("DM 발송 중 오류. 잠시 후 재시도.");
      }
      return;
    }

    // ── /반배정 : 활성 배정 (운영진) ──
    if (cmd === "반배정") {
      if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진만 사용할 수 있어.", ephemeral: true });
      await itx.deferReply({ ephemeral: true });
      try {
        const g = itx.guild; await g.roles.fetch();
        const member = await g.members.fetch(itx.options.getUser("대상").id);
        const course = itx.options.getString("과정");
        const ban = itx.options.getString("반");
        const damdam = itx.options.getString("담당");
        const added = [], miss = [];
        const add = async (label, role) => { if (role) { await member.roles.add(role); added.push(label); } else miss.push(label); };
        const rm = async (role) => { if (role && member.roles.cache.has(role.id)) await member.roles.remove(role); };
        for (const nm of ROLE.life) await rm(findRoleByName(g, nm)); // 재활성
        if (course === "수강생") {
          await add("수강생", findRoleByName(g, "수강생"));
          await rm(findRoleByName(g, "상담"));
          if (ban) { for (const [k, nm] of Object.entries(ROLE.ban)) { if (k === ban) await add(nm, findRoleByName(g, nm)); else await rm(findRoleByName(g, nm)); } }
          else miss.push("반(수강생은 반 필수)");
        } else if (course === "레슨생") {
          await add("레슨생", findRoleByName(g, "레슨생"));
          await rm(findRoleByName(g, "상담"));
        } else if (course === "상담") {
          await add("상담", findRoleByName(g, "상담"));
        }
        if (damdam) await add("담당-" + damdam, damdamRole(g, damdam));
        await itx.editReply(`✅ 배정 완료 — ${member.displayName}\n· 부여: ${added.join(", ") || "없음"}` +
          (miss.length ? `\n⚠ 누락/못찾음: ${miss.join(", ")} (역할명·봇 권한 확인)` : ""));
      } catch (e) {
        console.error("assign_failed", e?.message);
        await itx.editReply("배정 실패 — 봇에 **역할 관리** 권한 + 봇 역할이 대상 역할들보다 **위**인지 확인.");
      }
      return;
    }

    // ── /수강종료 : 보류·졸업 (활성 역할 전부 정리, 졸업은 스냅샷까지) (운영진) ──
    if (cmd === "수강종료") {
      if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진만 사용할 수 있어.", ephemeral: true });
      await itx.deferReply({ ephemeral: true });
      try {
        const g = itx.guild; await g.roles.fetch();
        const target = itx.options.getUser("대상");
        const member = await g.members.fetch(target.id);
        const reason = itx.options.getString("사유"); // 보류 | 졸업
        const strip = [...Object.values(ROLE.course), ...Object.values(ROLE.ban)]
          .map((n) => findRoleByName(g, n)).filter(Boolean)
          .concat(damdamMap.map((d) => damdamRole(g, d.key)).filter(Boolean))
          .concat(ROLE.life.map((n) => findRoleByName(g, n)).filter(Boolean));
        for (const r of strip) if (member.roles.cache.has(r.id)) await member.roles.remove(r);
        const lifeRole = findRoleByName(g, reason);
        if (lifeRole) await member.roles.add(lifeRole);
        let snapMsg = "";
        if (reason === "졸업" && reviewsReady()) {
          try {
            const nrows = await sbSelect("pubg_nicks", `select=steam,kakao&discord_id=eq.${target.id}&limit=1`);
            const res = [];
            for (const [plat, nick] of [["steam", nrows[0]?.steam], ["kakao", nrows[0]?.kakao]]) {
              if (!nick) continue;
              const { snap } = await saveSnapshot(target, plat, nick, "after");
              const base = (await sbSelect("student_snapshots", `select=tier_index&discord_id=eq.${target.id}&platform=eq.${plat}&snapshot_type=eq.baseline&order=created_at.asc&limit=1`))[0];
              const up = base ? snap.tierIdx - (base.tier_index || 0) : null;
              res.push(`${plat === "steam" ? "스팀" : "카카오"} ${snap.tierLabel}${up != null ? (up > 0 ? ` ▲${up}티어` : up < 0 ? " (하락)" : " (유지)") : ""}`);
            }
            if (res.length) snapMsg = "\n📊 졸업 스냅샷: " + res.join(" / ");
          } catch (_) { snapMsg = "\n(전적 스냅샷 건너뜀 — 닉 미등록 등)"; }
        }
        await itx.editReply(`✅ ${reason} 처리 — ${member.displayName}\n· 활성 역할 정리 + **${reason}** 부여${snapMsg}`);
      } catch (e) {
        console.error("end_failed", e?.message);
        await itx.editReply("처리 실패 — 봇 **역할 관리** 권한 + 위계 확인('보류'·'졸업' 역할이 봇보다 아래).");
      }
      return;
    }

    // ── /정합성점검 : 역할-상태 불일치 점검 (운영진) ──
    if (cmd === "정합성점검") {
      if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진만 사용할 수 있어.", ephemeral: true });
      await itx.deferReply({ ephemeral: true });
      try {
        const g = itx.guild; await g.roles.fetch(); await g.members.fetch();
        const v = computeViolations(g);
        const fmt = (a) => a.length ? a.slice(0, 25).join(", ") + (a.length > 25 ? ` 외 ${a.length - 25}명` : "") : "없음";
        await itx.editReply(
          "🔎 역할 정합성 점검\n" +
          `① 수강생인데 반 0/2개+: **${v.suganNoBan.length}명**\n   ${fmt(v.suganNoBan)}\n` +
          `② 반 있는데 수강생 아님: **${v.banNoSugan.length}명**\n   ${fmt(v.banNoSugan)}\n` +
          `③ 보류·졸업인데 활성역할 잔존: **${v.inactiveWithRoles.length}명**\n   ${fmt(v.inactiveWithRoles)}\n` +
          "\n**레슨 담당 매칭**\n" +
          `④ 담당 트레이너 있는데 레슨생 아님: **${v.trainerNoLesson.length}명**\n   ${fmt(v.trainerNoLesson)}\n` +
          `⑤ 레슨생인데 담당 트레이너 없음: **${v.lessonNoTrainer.length}명**\n   ${fmt(v.lessonNoTrainer)}\n` +
          `⑥ 담당 트레이너 2명 이상: **${v.multiTrainer.length}명**\n   ${fmt(v.multiTrainer)}\n` +
          "\n→ ②③은 /수강종료로 정리 · ①은 /반배정으로 반 지정\n" +
          "→ ④는 **레슨생 부여 누락이면 지금도 판수가 새는 중**(수강 종료자면 /수강종료로 정리)\n" +
          "→ ⑤는 판수 귀속 불가 · ⑥은 병행수강이면 정상"
        );
      } catch (e) {
        console.error("audit_failed", e?.message);
        await itx.editReply("점검 실패. 잠시 후 재시도.");
      }
      return;
    }
  });
  // ── 피드백 수집: 트레이너 피드백 서버 메시지 → 정제 → 미공개 저장 → 승인 대기 ──
  if (feedbackReady()) {
    client.on("messageCreate", async (msg) => {
      try {
        if (msg.author?.bot) return;
        if (!msg.guild || !FB_GUILDS.includes(msg.guild.id)) return;
        if (msg.channel?.id === FB_REVIEW_CH) return;
        const meta = parseFeedbackChannel(msg.channel?.name || "");
        if (!meta) return;
        const raw = (msg.content || "").trim();
        if (raw.length < 15) return; // 너무 짧으면 무시
        const trainer = FB_TRAINERS[msg.guild.id] || msg.guild.name || "트레이너";
        const done = await cleanFeedback(raw, { channelName: meta.studentRaw, channelId: msg.channel.id });
        if (!done) return;
        const cleaned = done.body;
        const alias = aliasOf(meta.studentRaw);
        const lessonDate = extractDate(raw) || new Date(msg.createdTimestamp).toISOString().slice(0, 10);
        let row;
        try {
          row = await sbInsert("feedback", {
            trainer, grp: meta.grp, student_alias: alias, lesson_date: lessonDate,
            body: cleaned, raw, src_guild: msg.guild.id, src_channel: msg.channel.id,
            src_msg: msg.id, published: false,
          });
        } catch (e) { console.error("fb_insert", e?.message); return; } // 중복(src_msg unique) 등은 무시
        // review_msg 는 리액션 검수의 유일한 열쇠다 — 핸들러가 `review_msg=eq.<누른 메시지 id>` 로 행을 찾는다.
        // 그래서 카드를 보낸 **직후, 반응을 달기 전에** 저장한다. 반응 추가가 실패해도 행이 고아가 되지 않게.
        // 2026-09-26 실측: 59건 전부 review_msg=NULL 이라 ✅/❌ 가 전면 무효였다(조회 0건 → 조용히 return).
        let stage = "fetch_channel";
        try {
          const ch = await client.channels.fetch(FB_REVIEW_CH);
          const preview =
            "🆕 **피드백 승인 대기**\n" +
            (done.byAi ? "" : "🖐 AI로 다듬지 않은 글 · 이름이 남아 있으면 ❌\n") +
            `· 트레이너 **${trainer}**  · 그룹 **${meta.grp}**  · 학생 **${alias}**  · 날짜 ${lessonDate}\n` +
            "────────────\n" + cleaned.slice(0, 1500) + "\n────────────\n" +
            (FB_PUBLISH_OPEN ? "✅ = 사이트 공개  ·  ❌ = 반려" : "지금은 사이트에 올리지 않음(공개 동의받는 자리 준비 중)  ·  ❌ = 반려");
          stage = "send";
          const pm = await ch.send(preview);
          stage = "patch_review_msg";
          await sbPatch("feedback", `id=eq.${row.id}`, { review_msg: pm.id });
          stage = "react";
          // 여기서 실패해도 카드와 행은 이미 살아 있다 — 따로 잡아 단계만 남기고 넘어간다.
          try { if (FB_PUBLISH_OPEN) await pm.react("✅"); await pm.react("❌"); }
          catch (e) { console.error(`fb_preview react 실패 ch=${FB_REVIEW_CH} msg=${pm.id} code=${e?.code}`, e?.message); }
          console.log(`[fb] 검수 카드 게시 feedback_id=${row.id} msg=${pm.id}`);
        } catch (e) {
          // code = discord.js 오류 번호. 10003 Unknown Channel · 50001 Missing Access · 50013 Missing Permissions.
          console.error(`fb_preview 실패 stage=${stage} ch=${FB_REVIEW_CH} feedback_id=${row.id} code=${e?.code}`, e?.message);
        }
      } catch (e) { console.error("fb_msg", e?.message); }
    });

    client.on("messageReactionAdd", async (reaction, user) => {
      try {
        if (user?.bot) return;
        if (reaction.partial) { try { await reaction.fetch(); } catch { return; } }
        if (reaction.message?.channelId !== FB_REVIEW_CH) return;
        if (!STAFF_IDS.includes(user.id)) return;
        const emoji = reaction.emoji?.name;
        if (emoji !== "✅" && emoji !== "❌") return;
        const rows = await sbSelect("feedback", `review_msg=eq.${reaction.message.id}&select=id`);
        if (!rows?.length) return;
        const id = rows[0].id;
        if (emoji === "✅" && !FB_PUBLISH_OPEN) {
          try { await reaction.message.reply("🔒 공개하지 않았습니다 — 수강생에게 공개 동의를 받는 자리가 아직 없습니다."); } catch {}
        } else if (emoji === "✅") {
          await sbPatch("feedback", `id=eq.${id}`, { published: true, rejected: false });
          try { await reaction.message.reply("✅ 공개 완료 — 사이트에 노출됩니다."); } catch {}
        } else {
          await sbPatch("feedback", `id=eq.${id}`, { published: false, rejected: true });
          try { await reaction.message.reply("❌ 반려 — 공개되지 않습니다."); } catch {}
        }
      } catch (e) { console.error("fb_react", e?.message); }
    });
    console.log("feedback collector: on");
  }

  // ── G드컵 참석 확인(체크인) — 버튼/모달 수집 (기존 핸들러와 독립) ──
  const ATT_EVENT = "gdcup-s2";
  client.on("interactionCreate", async (itx) => {
    try {
      if (itx.isChatInputCommand()) {
        if (itx.commandName === "참석취합") {
          if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진 전용입니다.", ephemeral: true });
          if (!process.env.SUPABASE_URL) return itx.reply({ content: "Supabase 미설정.", ephemeral: true });
          const note = itx.options.getString("안내") || "6/20(토) 8PM 본매치 — 아래 버튼을 눌러 참석 여부를 알려주세요!";
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("att_yes").setLabel("✅ 참석").setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId("att_no").setLabel("❌ 불참").setStyle(ButtonStyle.Danger),
          );
          await itx.channel.send({ content: "📋 **G드컵 시즌2 · 참석 확인**\n" + note, components: [row] });
          return itx.reply({ content: "참석 확인 버튼을 게시했어요.", ephemeral: true });
        }
        if (itx.commandName === "참석현황") {
          if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진 전용입니다.", ephemeral: true });
          if (!process.env.SUPABASE_URL) return itx.reply({ content: "Supabase 미설정.", ephemeral: true });
          await itx.deferReply({ ephemeral: true });
          let rows = [];
          try { rows = await sbSelect("gdcup_attendance", `event=eq.${ATT_EVENT}&select=user_id,name,status,reason&limit=500`); } catch {}
          const yes = rows.filter((r) => r.status === "참석");
          const no = rows.filter((r) => r.status === "불참");
          let out = `📊 **참석 현황** — 참석 ${yes.length} · 불참 ${no.length} (응답 ${rows.length})\n`;
          if (no.length) out += "\n❌ 불참\n" + no.map((r) => `· ${r.name}${r.reason ? " — " + r.reason : ""}`).join("\n");
          const role = itx.options.getRole("역할");
          if (role) {
            try {
              await itx.guild.members.fetch();
              const done = new Set(rows.map((r) => r.user_id));
              const miss = role.members.filter((m) => !m.user.bot && !done.has(m.id)).map((m) => m.displayName);
              out += `\n\n⏳ 미응답 (${miss.length})\n` + (miss.length ? miss.map((n) => "· " + n).join("\n") : "전원 응답 완료 🎉");
            } catch (e) { out += "\n\n(미응답 점검 실패: " + (e?.message || "") + ")"; }
          }
          return itx.editReply(out.slice(0, 1900));
        }
        return; // 그 외 명령은 기존 핸들러가 처리
      }
      if (itx.isButton() && (itx.customId === "att_yes" || itx.customId === "att_no")) {
        if (itx.customId === "att_no") {
          const modal = new ModalBuilder().setCustomId("att_no_modal").setTitle("불참 사유");
          const input = new TextInputBuilder().setCustomId("reason").setLabel("불참 사유 (간단히, 선택)")
            .setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
          return itx.showModal(modal);
        }
        if (process.env.SUPABASE_URL) {
          try {
            await sbUpsert("gdcup_attendance",
              { event: ATT_EVENT, user_id: itx.user.id, name: itx.member?.displayName || itx.user.username, status: "참석", reason: null },
              "event,user_id");
          } catch (e) { console.error("att_yes", e?.message); }
        }
        return itx.reply({ content: "✅ 참석으로 등록됐어요! 6/20 봐요 🎮", ephemeral: true });
      }
      if (itx.isModalSubmit() && itx.customId === "att_no_modal") {
        const reason = (itx.fields.getTextInputValue("reason") || "").trim() || "(미기재)";
        if (process.env.SUPABASE_URL) {
          try {
            await sbUpsert("gdcup_attendance",
              { event: ATT_EVENT, user_id: itx.user.id, name: itx.member?.displayName || itx.user.username, status: "불참", reason },
              "event,user_id");
          } catch (e) { console.error("att_no_modal", e?.message); }
        }
        return itx.reply({ content: "❌ 불참으로 등록됐어요. 사유 전달 감사합니다!", ephemeral: true });
      }
    } catch (e) {
      console.error("att_itx", e?.message);
      try { if (itx.isRepliable() && !itx.replied && !itx.deferred) await itx.reply({ content: "처리 중 오류가 났어요. 다시 시도해주세요.", ephemeral: true }); } catch {}
    }
  });

  // ── 수강생 성장 등록(전적 백필) — 버튼/모달 → PUBG 과거시즌+현재 스냅샷 ──
  client.on("interactionCreate", async (itx) => {
    try {
      if (itx.isChatInputCommand() && itx.commandName === "성장등록버튼") {
        if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진 전용입니다.", ephemeral: true });
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("growth_open").setLabel("📈 내 성장 등록").setStyle(ButtonStyle.Primary),
        );
        await itx.channel.send({
          content: "📈 **수강 성장 등록**\n버튼을 눌러 현재 닉네임과 처음 수강한 시즌을 입력하면, PUBG 공식 전적으로 성장 기록이 자동 생성됩니다.\n(닉변했으면 지금 닉으로 · 개인 식별정보는 공개 시 가려집니다)",
          components: [row],
        });
        return itx.reply({ content: "성장 등록 버튼을 게시했어요.", ephemeral: true });
      }
      if (itx.isChatInputCommand() && itx.commandName === "성장재계산") {
        if (!isStaff(itx.user.id)) return itx.reply({ content: "운영진 전용입니다.", ephemeral: true });
        await itx.deferReply({ ephemeral: true });
        let baselines;
        try {
          baselines = await sbSelect("student_snapshots",
            "select=discord_id,discord_name,player_name,platform,account_id,season_id&snapshot_type=eq.baseline&order=created_at.asc");
        } catch (e) { return itx.editReply("DB 조회 실패: " + e.message); }
        const seen = new Set(); const targets = [];
        for (const b of baselines) {
          const key = `${b.discord_id}_${b.platform}`;
          if (seen.has(key) || !b.account_id) continue;
          seen.add(key); targets.push(b);
        }
        if (targets.length === 0) return itx.editReply("재계산할 등록 데이터가 없어요.");
        await itx.editReply(`🔄 재계산 시작 — ${targets.length}명. 레이트리밋 때문에 1명당 ~14초, 백그라운드로 처리할게요. 끝나면 알림 보낼게요.`);
        (async () => {
          let ok = 0, fail = 0;
          const baseNum = parseInt(process.env.PUBG_BASELINE_SEASON_NUM || "40", 10);
          for (const t of targets) {
            try {
              const curSeason = await currentSeasonId(t.platform);
              let baseSeasonId = t.season_id;
              if (!baseSeasonId || baseSeasonId === curSeason) {
                baseSeasonId = (await seasonIdByNumber(t.platform, baseNum)) || curSeason;
              }
              const base = await snapshotStatsAt(t.platform, t.account_id, t.player_name, baseSeasonId);
              const after = await snapshotStatsAt(t.platform, t.account_id, t.player_name, curSeason);
              await sbDelete("student_snapshots", `discord_id=eq.${t.discord_id}&platform=eq.${t.platform}`);
              const mk = (snap, type) => ({
                discord_id: t.discord_id, discord_name: t.discord_name,
                platform: snap.platform, player_name: snap.playerName, account_id: snap.accountId,
                season_id: snap.seasonId, snapshot_type: type,
                tier: snap.tier, sub_tier: snap.subTier, tier_index: snap.tierIdx,
                rank_point: snap.rankPoint, best_rank_point: snap.bestRankPoint,
                rounds_played: snap.roundsPlayed, kda: snap.kda, avg_kills: snap.avgKills, raw: snap,
              });
              await sbInsert("student_snapshots", mk(base, "baseline"));
              await sbInsert("student_snapshots", mk(after, "after"));
              ok++;
            } catch (e) { console.error("resync", t.player_name, e?.message); fail++; }
            await new Promise((r) => setTimeout(r, 14000)); // PUBG 레이트리밋 보호
          }
          const msg = `✅ 성장 재계산 완료 — 성공 ${ok} / 실패 ${fail}`;
          try { await itx.followUp({ content: msg, ephemeral: true }); }
          catch (_) { try { await itx.channel.send(msg); } catch (__) {} }
        })();
        return;
      }
      if (itx.isButton() && itx.customId === "growth_open") {
        const modal = new ModalBuilder().setCustomId("growth_modal").setTitle("성장 등록");
        const f1 = new TextInputBuilder().setCustomId("platform").setLabel("플랫폼 (스팀 / 카카오)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10);
        const f2 = new TextInputBuilder().setCustomId("nick").setLabel("현재 인게임 닉 (닉변했으면 지금 닉)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(40);
        const f3 = new TextInputBuilder().setCustomId("season").setLabel("처음 수강한 시즌 번호 (예: 38 · 모르면 비움)").setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(4);
        modal.addComponents(
          new ActionRowBuilder().addComponents(f1),
          new ActionRowBuilder().addComponents(f2),
          new ActionRowBuilder().addComponents(f3),
        );
        return itx.showModal(modal);
      }
      if (itx.isModalSubmit() && itx.customId === "growth_modal") {
        await itx.deferReply({ ephemeral: true });
        if (!process.env.SUPABASE_URL || !process.env.PUBG_API_KEY)
          return itx.editReply("서버 설정 누락(Supabase/PUBG). 운영진에게 문의해주세요.");
        const platRaw = (itx.fields.getTextInputValue("platform") || "").trim().toLowerCase();
        const plat = /카카오|kakao/.test(platRaw) ? "kakao" : /스팀|steam/.test(platRaw) ? "steam" : null;
        const nick = (itx.fields.getTextInputValue("nick") || "").trim();
        const seasonStr = (itx.fields.getTextInputValue("season") || "").trim();
        if (!plat) return itx.editReply("플랫폼은 '스팀' 또는 '카카오'로 입력해주세요.");
        if (!nick) return itx.editReply("닉네임을 입력해주세요.");
        let player;
        try { player = await findPlayer(plat, nick); }
        catch (_) { return itx.editReply(`닉네임 "${nick}"(${plat}) 조회 실패 — 철자/플랫폼을 확인해주세요.`); }
        const accountId = player.id, playerName = player.attributes.name;
        let curSeason;
        try { curSeason = await currentSeasonId(plat); }
        catch (_) { return itx.editReply("시즌 조회 실패, 잠시 후 다시 시도해주세요."); }
        let baseNum = parseInt(seasonStr, 10);
        if (isNaN(baseNum) && process.env.PUBG_BASELINE_SEASON_NUM) baseNum = parseInt(process.env.PUBG_BASELINE_SEASON_NUM, 10); // 미입력 = 학원 시작(런치) 시즌 기준
        let baseSeasonId = curSeason;
        if (!isNaN(baseNum)) { const sid = await seasonIdByNumber(plat, baseNum); if (sid) baseSeasonId = sid; }
        let base, after;
        try {
          after = await snapshotStatsAt(plat, accountId, playerName, curSeason);
          base = (baseSeasonId === curSeason) ? after : await snapshotStatsAt(plat, accountId, playerName, baseSeasonId);
        } catch (_) { return itx.editReply("전적 조회 중 오류. 잠시 후 다시 시도해주세요."); }
        const mkRow = (snap, type) => ({
          discord_id: itx.user.id, discord_name: itx.member?.displayName || itx.user.username,
          platform: plat, player_name: playerName, account_id: accountId,
          season_id: snap.seasonId, snapshot_type: type,
          tier: snap.tier, sub_tier: snap.subTier, tier_index: snap.tierIdx,
          rank_point: snap.rankPoint, best_rank_point: snap.bestRankPoint,
          rounds_played: snap.roundsPlayed, kda: snap.kda, avg_kills: snap.avgKills, raw: snap,
        });
        try {
          await sbInsert("student_snapshots", mkRow(base, "baseline"));
          await sbInsert("student_snapshots", mkRow(after, "after"));
        } catch (e) { console.error("growth_insert", e?.message); return itx.editReply("저장 중 오류. 잠시 후 다시 시도해주세요."); }
        const fmt = (s) => s.hasRanked
          ? `${s.tierLabel} · ${s.bestRankPoint ?? s.rankPoint ?? "-"}점 · 평균 ${s.avgKills ?? "-"}킬/판 · KDA ${s.kda ?? "-"} (${s.roundsPlayed}판)`
          : "경쟁전 기록 없음";
        return itx.editReply(
          `✅ 등록 완료! (PUBG 공식 **경쟁전(랭크)** 전적)\n` +
          `· 닉: ${playerName} (${plat})\n` +
          `· 시작(${!isNaN(baseNum) ? baseNum + "s" : "현재"}): ${fmt(base)}\n` +
          `· 현재: ${fmt(after)}\n` +
          (base.hasRanked ? "" : "\n※ 시작 시즌 경쟁전 기록이 없어요. 시즌 번호를 다시 확인하거나 운영진에게 문의해주세요."));
      }
    } catch (e) {
      console.error("growth_itx", e?.message);
      try {
        if (itx.isRepliable()) {
          if (itx.deferred) await itx.editReply("처리 중 오류가 났어요. 다시 시도해주세요.");
          else if (!itx.replied) await itx.reply({ content: "처리 중 오류가 났어요. 다시 시도해주세요.", ephemeral: true });
        }
      } catch {}
    }
  });

  client.login(process.env.DISCORD_TOKEN).catch((e) => {
    const msg = e?.message || String(e);
    console.error("discord_login_failed", msg);
    CACHE.status = "login_failed";
    CACHE.loginError = /disallowed intents/i.test(msg)
      ? "disallowed_intents — 개발자포털에서 SERVER MEMBERS + MESSAGE CONTENT INTENT를 켜세요"
      : msg.slice(0, 140);
  });
} else {
  CACHE.status = "discord_disabled_no_token";
  console.log("DISCORD_TOKEN 없음 — 현황 기능 비활성. 챗봇만 동작.");
}

app.get("/api/stats", (_req, res) => res.json(CACHE));

// 실수강생 카운터 (레슨생 ∪ 수강생 중복 제외) — 사이트 런칭 특가 배너용
app.get("/api/enrollment", (_req, res) => {
  const c = CACHE.counts || {};
  res.json({
    count: typeof CACHE.enrollment === "number" ? CACHE.enrollment : null, // 레슨생∪수강생(하위호환)
    lesson: typeof c.lessonseng === "number" ? c.lessonseng : null,
    course: typeof c.suganseng === "number" ? c.suganseng : null,
    lessonStages: [Number(process.env.LESSON_STAGE1 || 50), Number(process.env.LESSON_STAGE2 || 70)],
    courseTarget: Number(process.env.COURSE_TARGET || 25),
    target: Number(process.env.ENROLL_TARGET || 50),
    status: CACHE.status,
    updatedAt: CACHE.updatedAt,
  });
});

// ── 수강생 성장 추적 표시용 API (student-progress.html) ──
app.get("/api/progress-stats", async (_req, res) => {
  if (!reviewsReady()) return res.json({ ready: false });
  try {
    const pairs = (await progressPairs()).filter((p) => p.base && p.after);
    const total = pairs.length;
    const up = pairs.filter((p) => (p.after.tier_index || 0) > (p.base.tier_index || 0)).length;
    const cntAfter = (min) => pairs.filter((p) => (p.after.tier_index || 0) >= min).length;
    const avg = (arr) => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
    const rpGains = pairs.filter((p) => p.base.best_rank_point != null && p.after.best_rank_point != null)
      .map((p) => p.after.best_rank_point - p.base.best_rank_point);
    const killGains = pairs.filter((p) => p.base.avg_kills != null && p.after.avg_kills != null)
      .map((p) => p.after.avg_kills - p.base.avg_kills);
    const avg2 = (arr) => arr.length ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : null;
    res.json({
      ready: true, totalTracked: total,
      tierUpCount: up, tierUpPct: total ? Math.round((up / total) * 100) : null,
      survivorCount: cntAfter(8), masterPlusCount: cntAfter(7), diamondPlusCount: cntAfter(6),
      avgRpGain: avg(rpGains), avgKillsGain: avg2(killGains),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get("/api/_seasondbg", async (req, res) => {
  try {
    const plat = (req.query.platform === "kakao") ? "kakao" : "steam";
    const data = await pubgGet(`/shards/${plat}/seasons`, 0);
    const list = data.data;
    const curIdx = list.findIndex((s) => s.attributes.isCurrentSeason);
    const cur = await currentSeasonId(plat);
    const b40 = await seasonIdByNumber(plat, 40);
    res.json({
      platform: plat, curSeasonNum: PUBG_CUR_SEASON_NUM, total: list.length, curIdx,
      currentId: cur, baseline40Id: b40, EQUAL_BAD: cur === b40,
      head: list.slice(0, 3).map((s) => ({ id: s.id, cur: s.attributes.isCurrentSeason })),
      tail: list.slice(-3).map((s) => ({ id: s.id, cur: s.attributes.isCurrentSeason })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// 계정별 시작 → 수료 전적(배그 닉 원문 · 티어 · RP). 운영진 전용 — 9/30 개인정보 점검 전에는 로그인 없이 열려 있었다.
//   공개 화면(student-progress.html)은 집계(/api/progress-stats)만 쓴다.
app.get("/api/student-progress", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (!reviewsReady()) return res.json({ ready: false, items: [] });
  try {
    const pairs = (await progressPairs()).filter((p) => p.base && p.after);
    res.json({
      ready: true,
      items: pairs.map((p) => ({
        player: p.player, platform: p.platform,
        before: tierLabel(p.base.tier, p.base.sub_tier, p.base.best_rank_point),
        after: tierLabel(p.after.tier, p.after.sub_tier, p.after.best_rank_point),
        beforeRP: p.base.best_rank_point, afterRP: p.after.best_rank_point,
        beforeKills: p.base.avg_kills, afterKills: p.after.avg_kills,
        tierUp: (p.after.tier_index || 0) > (p.base.tier_index || 0),
      })),
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════ PUBG API ═══════════════════════════════
const PUBG_API_BASE = "https://api.pubg.com";
const VALID_PLATFORMS = ["kakao", "steam", "psn", "xbox"];
// ── G드컵 통합 BPI 스케일 (정본 — 서버 전역 단일 상수). GD_BPI·TIERS 모두 이걸 참조, 하드코딩 중복 금지 ──
const GDCUP_BPI_SCALE = { S: 13, T0: 10, T1: 8, T2: 6, T3: 4, T4: 2, T5: 1 };
const GDCUP_TIER_ORDER = ["T5", "T4", "T3", "T2", "T1", "T0", "S"];   // 낮음→높음 (티어 보정 max 비교용)
// 평딜 경계 (겹침 없음, 정수 기준). bpi는 GDCUP_BPI_SCALE에서 파생.
const TIERS = [
  { min: 400, t: "S",  label: "S급" },
  { min: 350, t: "T0", label: "에이스" },
  { min: 300, t: "T1", label: "준에이스" },
  { min: 250, t: "T2", label: "상위" },
  { min: 180, t: "T3", label: "중위" },
  { min: 100, t: "T4", label: "받쳐주기" },
  { min: 0,   t: "T5", label: "신예" },
];
// 경쟁전(랭크) 평딜 경계 — 일겜과 스케일이 완전히 다르다.
// 실측: 같은 사람이 일겜 506 / 경쟁전 172(275판). 일겜 경계를 그대로 쓰면 S가 나온다.
// (Ez 카카오팀이 이 오판정으로 합산 42가 되어 상한 36에 막혀 신청이 차단된 사고.)
// 비율이 34~116%로 흩어져 일괄 계수 보정은 불가 — 경쟁전 전용 표를 둔다.
// 표본이 적어 잠정값이며, env GDCUP_RANKED_TIERS="400,330,280,230,180,120" 로
// 배포 없이 재보정할 수 있다(S,T0,T1,T2,T3,T4 순 · T5는 0 고정).
const RANKED_TIER_MINS = (() => {
  const raw = String(process.env.GDCUP_RANKED_TIERS || "").split(",").map((x) => parseInt(x, 10));
  const ok = raw.length === 6 && raw.every((n) => Number.isFinite(n));
  return ok ? raw : [400, 330, 280, 230, 180, 120];
})();
const RANKED_TIERS = ["S", "T0", "T1", "T2", "T3", "T4"]
  .map((t, i) => ({ min: RANKED_TIER_MINS[i], t, label: (TIERS.find((x) => x.t === t) || {}).label || t }))
  .concat([{ min: 0, t: "T5", label: "신예" }]);
// 경쟁전 표본이 이 판수 미만이면 "표본 부족"으로 본다. computeBPI의 판정 딜 소스 게이트
// (useRanked)와 계측 집계가 같이 쓴다 — 충족 시 경쟁전 평딜(RANKED_TIERS), 미달 시 일겜
// 폴백(TIERS)이고, 일겜 폴백 상태의 S급은 자동 확정하지 않는다(S급 보류 게이트 참조).
// (구 주석 "판정에는 관여하지 않는다"는 경쟁전 전환 이전 서술 — 2026-08-25 정정.)
const RANKED_MIN_ROUNDS = Number(process.env.RANKED_MIN_ROUNDS || 10);
// 현대 PUBG 경쟁전 사다리: …Platinum < Crystal < Diamond < Master < 서바이버(RP≥SURVIVOR_CUT).
// 티어 상향 보정(현시즌 rankedTier): 서바이버→최소S / 마스터→최소T0 / 크리스탈·다이아→최소T1 / 플레이하→보정없음.
function gdcupRankedFloor(rankedTier, bestRP) {
  const name = String(rankedTier || "").split(" ")[0];               // "Master 1" → "Master"
  if (name === "Master" && (bestRP || 0) >= SURVIVOR_CUT) return "S"; // 서바이버 구간
  if (name === "Master") return "T0";
  if (name === "Crystal" || name === "Diamond") return "T1";
  return null;
}

// damageSource="ranked" 면 경쟁전 전용 경계표를 쓴다. 두 스케일을 같은 표로 재면
// 일겜 고딜 유저가 S로 튀어오른다(Ez 카카오팀 사고).
function suggestBPI(avgDamage, rankedTier, isTeamLeader, bestRP, damageSource = "sample") {
  const table = damageSource === "ranked" ? RANKED_TIERS : TIERS;
  const found = table.find((x) => avgDamage >= x.min);
  let tier = found.t, label = found.label, pick = "damage";
  const floor = gdcupRankedFloor(rankedTier, bestRP);                 // 티어 보정 등급
  if (floor && GDCUP_TIER_ORDER.indexOf(floor) > GDCUP_TIER_ORDER.indexOf(tier)) {
    tier = floor; pick = "ranked";                                   // 최종 = max(평딜, 티어보정)
    label = (TIERS.find((x) => x.t === tier) || {}).label || label;
  }
  const bpi = GDCUP_BPI_SCALE[tier];
  return {
    // leaderPenalty: T0 팀장 +1 은 2026-08-07 폐지. 구 소비처 호환으로 필드는 0으로 남긴다.
    suggested: { tier, bpi, label, leaderPenalty: 0 },
    // pick/decidedBy = **어느 규칙이 최종 티어를 정했는지**("damage" 경계 vs "ranked" 티어보정).
    //   avgDamage가 어느 통계에서 왔는지를 뜻하지 않는다 — 그건 damageSource가 나타낸다.
    //   (pick="ranked" + avgDamage=일겜값 조합이 모순처럼 보인다는 지적이 있었다. 모순이 아니라
    //    서로 다른 두 가지를 가리키는 필드다. pick은 기존 소비처 호환용으로 남긴다.)
    basis: {
      // damageSource는 파라미터 값 그대로 — 종전엔 리터럴 "sample"로 굳어 있었다(파라미터
      // 무시). computeBPI가 호출 직후 덮어써서 실해는 없었지만, 직접 호출부가 생기면 함정이다.
      avgDamage, damageSource,
      rankedTier: rankedTier || null, isTeamLeader: !!isTeamLeader,
      pick, decidedBy: pick,
    },
    confirmedBy: null,
  };
}

const pubgCache = new Map(); // key -> { data, exp }
function cacheGet(k) {
  const v = pubgCache.get(k);
  if (!v) return null;
  if (v.exp < Date.now()) { pubgCache.delete(k); return null; }
  return v.data;
}
function cacheSet(k, data, ttlMs) { pubgCache.set(k, { data, exp: Date.now() + ttlMs }); }

// ttlMs === 0 = 캐시 완전 우회(읽기·쓰기 둘 다). 예전엔 `ttlMs || 3600_000`이라 0이 조용히
// 1시간으로 바뀌어, "캐시 끄기" 의도가 무시됐다. 읽기까지 건너뛰는 이유는 캐시 키가 path
// 하나뿐이라서다 — 신선도가 필요한 호출이 다른 호출부가 남긴 장기 항목을 주워 읽으면 안 된다.
// (본선 match-pull의 선수 조회가 여기 걸렸다: 레슨·전적 경로가 1시간으로 캐시해 둔 최근
//  매치 목록을 그대로 받아, 이전 라운드 매치를 최신으로 착각했다.)
// ttlMs 생략 시 종전대로 1시간.
async function pubgGet(path, ttlMs) {
  const key = "pubg:" + path;
  const noCache = ttlMs === 0;
  if (!noCache) { const c = cacheGet(key); if (c) return c; }
  const KEY = process.env.PUBG_API_KEY;
  if (!KEY) { const e = new Error("PUBG_API_KEY 미설정"); e.status = 503; throw e; }
  const r = await fetch(PUBG_API_BASE + path, {
    headers: { "Authorization": "Bearer " + KEY, "Accept": "application/vnd.api+json" },
  });
  if (r.status === 404) { const e = new Error(`PUBG 404: ${path}`); e.status = 404; throw e; }
  if (r.status === 429) { const e = new Error("PUBG rate limit"); e.status = 429; throw e; }
  if (!r.ok) { const e = new Error(`PUBG ${r.status}`); e.status = 502; throw e; }
  const data = await r.json();
  if (!noCache) cacheSet(key, data, ttlMs || 3600_000);
  return data;
}

async function currentSeasonId(platform) {
  const key = `season-current:${platform}`;
  const c = cacheGet(key); if (c) return c;
  const data = await pubgGet(`/shards/${platform}/seasons`, 86400_000);
  const cur = data.data.find((s) => s.attributes.isCurrentSeason);
  if (!cur) { const e = new Error("현재 시즌 없음"); e.status = 500; throw e; }
  cacheSet(key, cur.id, 86400_000);
  return cur.id;
}

function nameVariants(name) {
  // 화면에서 똑같이 생긴 글자들을 묶어서 변형 생성 (i/I/l/1, o/O/0)
  const groups = { i: "iIl1", I: "iIl1", l: "iIl1", "1": "iIl1", o: "oO0", O: "oO0", "0": "oO0" };
  let out = [""];
  for (const ch of name) {
    const opts = groups[ch] ? groups[ch].split("") : [ch];
    const next = [];
    for (const pre of out) for (const o of opts) next.push(pre + o);
    out = next;
    if (out.length > 64) { out = out.slice(0, 64); break; }
  }
  return [...new Set([name, ...out])].slice(0, 10); // PUBG filter[playerNames] 최대 10개
}

// ttlMs 생략 = 1시간 캐시(종전 동작). 레슨·전적·승급 등 대부분의 호출부는 닉→accountId 해석만
// 필요해서 1시간이 적절하다.
// ⚠️ 이 응답에는 accountId뿐 아니라 relationships.matches(최근 매치 목록)도 들어 있다.
// "가장 최근 매치"가 필요한 호출부(G드컵 match-pull)는 반드시 ttlMs=0으로 무캐시 조회할 것 —
// 1시간 캐시를 타면 라운드가 끝나도 직전 매치가 최신으로 잡힌다.
async function findPlayer(platform, nickname, ttlMs) {
  const variants = nameVariants(nickname);
  const p = `/shards/${platform}/players?filter[playerNames]=${variants.map(encodeURIComponent).join(",")}`;
  const data = await pubgGet(p, ttlMs === undefined ? 3600_000 : ttlMs);
  if (!data.data || data.data.length === 0) {
    const e = new Error(`닉네임 "${nickname}" 못 찾음 (${platform})`); e.status = 404; throw e;
  }
  // 입력과 정확히 일치하면 우선, 아니면 첫 매치 (i/l 등 헷갈린 경우 자동 보정)
  const exact = data.data.find((d) => d.attributes?.name === nickname);
  return exact || data.data[0];
}

// 최근 시즌 id 2개(현재, 직전) — 현재 시즌 기록이 없을 때 직전 시즌으로 폴백하기 위함.
// 시즌 목록은 24시간 캐시라 추가 호출 부담이 사실상 없다.
async function recentSeasonIds(platform) {
  const key = `seasons-recent:${platform}`;
  const c = cacheGet(key); if (c) return c;
  const data = await pubgGet(`/shards/${platform}/seasons`, 86400_000);
  const list = data.data || [];
  const curIdx = list.findIndex((s) => s.attributes.isCurrentSeason);
  if (curIdx < 0) { const e = new Error("현재 시즌 없음"); e.status = 500; throw e; }
  const out = [list[curIdx].id];
  if (curIdx > 0) out.push(list[curIdx - 1].id);          // 목록은 오래된 순 → 직전은 하나 앞
  cacheSet(key, out, 86400_000);
  return out;
}

// 한 시즌의 일겜/경쟁전 통계를 뽑는다. 기록이 없으면 null (예외 아님).
async function seasonSnapshot(platform, accountId, seasonId) {
  let rankedTier = null, rankedStats = null;
  try {
    const rd = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}/ranked`, 3600_000);
    const modes = rd.data.attributes.rankedGameModeStats || {};
    const sq = modes["squad-fpp"] || modes["squad"];
    if (sq?.currentTier?.tier) {
      rankedTier = sq.currentTier.tier + (sq.currentTier.subTier ? " " + sq.currentTier.subTier : "");
      rankedStats = {
        currentRankPoint: sq.currentRankPoint,
        bestRankPoint: sq.bestRankPoint,
        roundsPlayed: sq.roundsPlayed,
        kda: sq.kda,
        avgDamage: sq.roundsPlayed ? Math.round(sq.damageDealt / sq.roundsPlayed) : null,
      };
    }
  } catch (e) {
    // 404(랭크 미참여)만 무시. 429/5xx/네트워크는 되던져야 한다 —
    // 삼키면 일시적 장애가 "시즌 기록 없음"으로 둔갑해 조회 결과가 전부 null로 나온다
    // (Ez_YeonDu 간헐 실패의 원인). 장애는 장애로 보고돼야 재시도 판단이 선다.
    if (e?.status && e.status !== 404) throw e;
  }

  let mode = null, stats = null;
  try {
    const seasonData = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}`, 3600_000);
    const gm = seasonData.data.attributes.gameModeStats || {};
    for (const m of ["squad-fpp", "squad", "duo-fpp", "duo", "solo-fpp", "solo"]) {
      if (gm[m] && gm[m].roundsPlayed > 0) { mode = m; stats = gm[m]; break; }
    }
  } catch (e) {
    if (e?.status && e.status !== 404) throw e;   // 위와 동일 — 장애를 데이터 부재로 오인하지 않는다
  }

  if (!stats && !rankedStats) return null;
  return { seasonId, mode, stats, rankedTier, rankedStats };
}

async function computeBPI(platform, nickname, isLeader) {
  const player = await findPlayer(platform, nickname);   // 여기서만 진짜 '닉 없음'(404)이 난다
  const accountId = player.id;
  const [curSeason, prevSeason] = await recentSeasonIds(platform);

  // 폴백 체인: 현재 시즌 → 직전 시즌. 계정이 있으면 시즌 기록이 없어도 예외를 던지지 않는다.
  // (예전에는 "현재 시즌 매치 기록 없음"을 status 404로 던져, 실존 계정이 '닉 없음'과
  //  똑같이 처리됐다. 시즌 초반·경쟁전 미플레이 유저가 전부 미검증으로 표시되던 원인.)
  let snap = await seasonSnapshot(platform, accountId, curSeason);
  let seasonSource = "current";
  if (!snap && prevSeason) {
    snap = await seasonSnapshot(platform, accountId, prevSeason);
    seasonSource = snap ? "previous" : "none";
  } else if (!snap) {
    seasonSource = "none";
  }

  const base = {
    nickname: player.attributes.name, accountId, platform,
    seasonId: snap ? snap.seasonId : curSeason,
    clanId: player.attributes.clanId || null,   // 인게임 클랜 검증용(GmI = Gmriacademy, 스팀)
    accountFound: true,
    seasonDataAvailable: !!snap,
    seasonSource,                                // "current" | "previous" | "none"
  };

  // 계정은 있는데 최근 두 시즌 모두 기록이 없다 — 참가는 가능해야 하므로 판정만 비운다.
  // 소비처는 suggested가 null이면 신고 tier(수동)를 유지한다.
  if (!snap) {
    return {
      ...base,
      sample: null, ranked: null, rankedTier: null,
      suggested: null, basis: null, confirmedBy: null,
      lowConfidence: true, judgmentPending: false,
      warnings: ["최근 두 시즌 매치 기록 없음 — 계정은 확인됨, 티어는 신고값 유지"],
    };
  }

  const rankedStats = snap.rankedStats, rankedTier = snap.rankedTier;
  const stats = snap.stats;
  const rp = stats?.roundsPlayed || 0;
  const dmg = stats?.damageDealt || 0;
  const avgDamage = rp ? Math.round(dmg / rp) : 0;
  const wins = stats?.wins || 0;

  // ── 판정 딜 소스 결정 (오너 확정: pick이 아니라 판수로 독립 게이트) ──
  // 경쟁전 판수가 충분하면 경쟁전 평딜이 정본. 대회는 경쟁 환경이므로 일겜 딜은
  // 실력을 뭉갠다(같은 사람 일겜 506 / 경쟁전 172). 판수가 모자라면 일겜으로 폴백한다.
  // pick(=어느 규칙이 티어를 정했나)과는 무관한 별개 판단이다.
  const rkRounds = rankedStats?.roundsPlayed ?? 0;
  const rkDmg = rankedStats?.avgDamage ?? null;
  const useRanked = rkDmg != null && rkRounds >= RANKED_MIN_ROUNDS;
  const damageSource = useRanked ? "ranked" : "sample";
  const judgeDamage = useRanked ? rkDmg : avgDamage;

  const bpi = suggestBPI(judgeDamage, rankedTier, isLeader, rankedStats?.bestRankPoint ?? null, damageSource);
  bpi.basis.avgDamage = judgeDamage;           // 판정에 실제로 쓰인 값
  bpi.basis.damageSource = damageSource;
  bpi.basis.sampleAvgDamage = avgDamage;       // 참고용(일겜)
  bpi.basis.rankedAvgDamage = rkDmg;
  bpi.basis.rankedRounds = rkRounds;
  bpi.basis.minRounds = RANKED_MIN_ROUNDS;
  const lowConfidence = (useRanked ? false : rp < 10) || seasonSource === "previous" || !useRanked;

  // ── S급 보류 게이트 (관제탑 확정 2026-08-25) ──
  // 저신뢰 표본(경쟁전 판수 미달로 일겜 폴백·일겜 소표본·직전 시즌 폴백)의 딜 경계로는
  // S급을 자동 확정하지 않는다. 시즌 초엔 경쟁전 판수가 전부 적어 lowConfidence가 대량
  // 발생하는데, 그때 일겜 딜(400+)로 S를 주면 팀 밸런스가 무너진다.
  // 서바이버 RP 보정(gdcupRankedFloor === "S")의 S는 실측 RP 기반이라 보류 대상이 아니다.
  // suggested=null은 기존 소비처 규약("판정 없으면 신고 tier 유지")을 그대로 탄다 —
  // basis는 남겨 화면이 보류 사유(딜 소스·판수)를 설명할 수 있게 한다.
  const judgmentPending = lowConfidence && bpi.suggested.tier === "S"
    && gdcupRankedFloor(rankedTier, rankedStats?.bestRankPoint ?? null) !== "S";
  if (judgmentPending) bpi.suggested = null;

  return {
    ...base,
    sample: {
      mode: snap.mode, roundsPlayed: rp, avgDamage,
      kills: stats?.kills || 0, wins, top10s: stats?.top10s || 0,
      kda: stats?.kda || null, winRate: rp ? wins / rp : 0,
    },
    ranked: rankedStats, rankedTier,
    ...bpi, lowConfidence, judgmentPending,
    warnings: [
      ...(judgmentPending ? ["표본 부족 상태의 S급 딜량 — 자동 판정 보류, 운영진 확인 필요"] : []),
      ...(rp < 10 ? [`매치 ${rp}판 — 표본 적음, 운영진 재검증 필요`] : []),
      ...(seasonSource === "previous" ? ["현재 시즌 기록 없음 — 직전 시즌 기준으로 판정"] : []),
    ],
  };
}

function pubgError(res, e) {
  console.error("pubg_error", e?.status, e?.message);
  res.status(e?.status || 500).json({ error: e?.message || "pubg_error" });
}

app.get("/api/seasons", async (req, res) => {
  const platform = (req.query.platform || "kakao").toString().toLowerCase();
  if (!VALID_PLATFORMS.includes(platform)) return res.status(400).json({ error: "invalid platform" });
  try {
    const data = await pubgGet(`/shards/${platform}/seasons`, 86400_000);
    res.json({
      platform,
      seasons: data.data.map((s) => ({
        id: s.id,
        isCurrentSeason: s.attributes.isCurrentSeason,
        isOffseason: s.attributes.isOffseason,
      })),
    });
  } catch (e) { pubgError(res, e); }
});

app.get("/api/player", async (req, res) => {
  const platform = (req.query.platform || "kakao").toString().toLowerCase();
  const nickname = (req.query.nickname || "").toString().trim();
  if (!VALID_PLATFORMS.includes(platform)) return res.status(400).json({ error: "invalid platform" });
  if (!nickname) return res.status(400).json({ error: "nickname required" });
  try {
    const p = await findPlayer(platform, nickname);
    res.json({ platform, accountId: p.id, nickname: p.attributes.name });
  } catch (e) { pubgError(res, e); }
});

// GET /api/pubg-clan?nickname=&platform= — 닉 → clanId → 클랜명 1회 조회 (staff 전용).
// 인게임 클랜(Gmriacademy) 소속 자동검증의 기준값 clanId를 확보하기 위한 도구.
// 클랜명은 고유하지 않으므로 정본은 clanId다 — 이 응답으로 상수·env를 고정한다.
// nickname 없이 clanId만 줘도 클랜명 역조회가 된다.
app.get("/api/pubg-clan", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (!process.env.PUBG_API_KEY) return res.status(503).json({ error: "pubg_disabled" });
  const platform = (req.query.platform || "steam").toString().toLowerCase();
  if (!VALID_PLATFORMS.includes(platform)) return res.status(400).json({ error: "invalid platform" });
  const nickname = (req.query.nickname || "").toString().trim();
  let clanId = (req.query.clanId || "").toString().trim();
  try {
    let resolvedNick = null;
    if (!clanId) {
      if (!nickname) return res.status(400).json({ error: "nickname or clanId required" });
      const p = await findPlayer(platform, nickname);
      resolvedNick = p.attributes.name;
      clanId = p.attributes.clanId || "";
      if (!clanId) {
        return res.json({ platform, nickname: resolvedNick, clanId: null, clan: null,
          note: "이 계정은 인게임 클랜 미가입 상태이거나, players 응답에 clanId가 없습니다" });
      }
    }
    const cd = await pubgGet(`/shards/${platform}/clans/${clanId}`, 3600_000);
    const a = cd?.data?.attributes || {};
    res.json({
      platform, nickname: resolvedNick, clanId,
      clan: { name: a.clanName || null, tag: a.clanTag || null, level: a.clanLevel ?? null, members: a.clanMemberCount ?? null },
    });
  } catch (e) { pubgError(res, e); }
});

app.get("/api/bpi-suggest", async (req, res) => {
  const platform = (req.query.platform || "kakao").toString().toLowerCase();
  const nickname = (req.query.nickname || "").toString().trim();
  const leader = req.query.leader === "1" || req.query.leader === "true";
  if (!VALID_PLATFORMS.includes(platform)) return res.status(400).json({ error: "invalid platform" });
  if (!nickname) return res.status(400).json({ error: "nickname required" });
  try {
    const result = await computeBPI(platform, nickname, leader);
    res.json(result);
  } catch (e) { pubgError(res, e); }
});

// 닉 하나를 양대 플랫폼에서 조회해 최적 판정을 고른다 — suggest-auto와
// 확정 단계 tier 재검증(verifyTeamTiers)이 같은 함수를 쓴다(판정 이원화 방지).
async function resolveBpiAuto(nickname, leader, platforms) {
  const results = await Promise.allSettled(platforms.map((p) => computeBPI(p, nickname, leader)));
  const found = [], notFound = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") found.push(r.value);
    else notFound.push({ platform: platforms[i], reason: r.reason?.message || "unknown", status: r.reason?.status });
  });
  // 시즌 기록이 없으면 suggested·sample이 null이다(계정은 존재) — 정렬에서 최하위로 민다.
  const bpiOf = (x) => x.suggested?.bpi ?? -1;
  const dmgOf = (x) => x.sample?.avgDamage ?? -1;
  found.sort((a, b) => bpiOf(b) - bpiOf(a) || dmgOf(b) - dmgOf(a));
  return { found, notFound };
}

app.get("/api/bpi-suggest-auto", async (req, res) => {
  const nickname = (req.query.nickname || "").toString().trim();
  const leader = req.query.leader === "1" || req.query.leader === "true";
  const platformsRaw = (req.query.platforms || "kakao,steam").toString();
  if (!nickname) return res.status(400).json({ error: "nickname required" });
  const platforms = platformsRaw.split(",").map((p) => p.trim().toLowerCase())
    .filter((p) => VALID_PLATFORMS.includes(p));
  if (!platforms.length) return res.status(400).json({ error: "no valid platforms" });

  const { found, notFound } = await resolveBpiAuto(nickname, leader, platforms);
  if (!found.length) {
    return res.status(404).json({
      error: `닉네임 "${nickname}" 어느 서버에서도 못 찾음`,
      searched: platforms, notFound,
    });
  }
  const recommended = found.length > 1 ? found[0].platform : null;
  res.json({ nickname, searched: platforms, found, notFound, recommended });
});

// ── 확정 단계 tier 재검증 ──
// 클라 tier는 신뢰 경계 밖(브라우저 조작 가능)이라, 운영진 확정 시점에 서버가
// 전 멤버 tier를 재도출해 합산·S급을 다시 검증한다. 신청 시점 전수 재도출은
// 마감 몰림+API 장애 시 신청 차단 리스크로 기각(오너 결정) — 확정은 운영진
// 액션이 있는 지점이라 검증 삽입이 자연스럽고 RPM이 분산된다.
// ⚠️ PUBG 10 RPM: computeBPI는 멤버당 최대 3회 호출(닉해석·시즌·랭크).
//    멤버 사이 20초 페이싱으로 분당 ~9회를 유지한다. pubgGet 1시간 캐시가
//    있어 신청자가 자동조회를 쓴 지 얼마 안 됐으면 즉시 끝난다.
const VERIFY_PACE_MS = 20_000;
async function verifyTeamTiers(team) {
  const members = Array.isArray(team.members) ? team.members : [];
  const out = { ok: false, apiFailed: false, members: [], serverBpi: null, reasons: [] };
  const serverMembers = [];
  for (let i = 0; i < members.length; i++) {
    const m = members[i] || {};
    const ign = String(m.ign || "").trim();
    if (!ign) { out.reasons.push({ code: "no_ign", idx: i }); return out; }
    if (i > 0) await new Promise((r) => setTimeout(r, VERIFY_PACE_MS));
    const { found, notFound } = await resolveBpiAuto(ign, i === 0, ["kakao", "steam"]);
    if (!found.length) {
      // 404(닉 없음)와 API 장애(429/5xx/네트워크)를 구분 — 장애면 보류, 닉 없음이면 거부
      const hardFail = notFound.some((n) => n.status && n.status !== 404);
      if (hardFail) { out.apiFailed = true; return out; }
      out.reasons.push({ code: "player_not_found", idx: i, ign });
      out.members.push({ idx: i, ign, clientTier: m.tier || null, serverTier: null });
      continue;
    }
    const best = found[0];
    const sv = best.suggested || {};
    // 계정은 찾았는데 최근 두 시즌 기록이 없는 경우 — 참가 자격 문제가 아니다.
    // 서버 판정을 낼 수 없을 뿐이므로 신고 tier를 그대로 살리고 거부하지 않는다.
    const noSeason = best.seasonDataAvailable === false;
    out.members.push({
      idx: i, ign,
      accountFound: true,
      seasonDataAvailable: !noSeason,
      seasonSource: best.seasonSource || null,
      clientTier: m.tier || null, serverTier: sv.tier || null,
      mismatch: !!(m.tier && sv.tier && m.tier !== sv.tier),
      platform: best.platform, avgDamage: best.sample?.avgDamage ?? null,
      rankedTier: best.rankedTier || null,
      bestRP: best.ranked?.bestRankPoint ?? null,
      basis: sv.tier != null ? (best.basis?.pick || null) : null,
      // 판정 근거를 그대로 흘려보낸다 — 화면에서 "신고값 때문에 이 등급이 나왔다"고
      // 오해하는 사고가 실제로 있었다(Ez_time-: 신고 670딜(일겜 8판)이 S의 근거처럼 보임.
      // 실제 근거는 경쟁전 439딜 95판). 판정 로직이 아니라 표시가 문제였다.
      damageSource: best.basis?.damageSource || null,
      judgeDamage: best.basis?.avgDamage ?? null,
      rankedAvgDamage: best.basis?.rankedAvgDamage ?? null,
      rankedRounds: best.basis?.rankedRounds ?? null,
      bpi: sv.bpi ?? null,
      lowConfidence: !!best.lowConfidence,
      // S급 보류 — suggested가 비워져 내려온 상태(신고 tier 유지). 조용히 넘어가면 안 되는
      // 값이라 확정 화면·목록 스탬프까지 그대로 흘려보낸다.
      judgmentPending: !!best.judgmentPending,
    });
    if (noSeason) out.reasons.push({ code: "no_season_data", idx: i, ign });
    serverMembers.push({ ...m, tier: sv.tier || m.tier });   // 판정 없으면 신고값 유지
  }
  if (out.reasons.some((r) => r.code === "player_not_found")) return out;
  const season = Number(team.season) || GDCUP_CURRENT_SEASON;
  const v = validateTeamComposition(serverMembers, season);
  out.serverBpi = v.teamBpi;
  out.sCount = v.sCount;
  out.ok = v.ok;
  out.reasons.push(...v.reasons);
  return out;
}

// ── 관리자: 솔로 대기자 전시즌(직전) 전적 조회 (카카오→스팀 자동 탐색) ──
async function seasonModeStats(platform, accountId, seasonId) {
  const data = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}`, 21600_000);
  const gm = (data.data && data.data.attributes && data.data.attributes.gameModeStats) || {};
  const order = ["squad-fpp", "squad", "duo-fpp", "duo", "solo-fpp", "solo"];
  for (const m of order) {
    const s = gm[m];
    if (s && s.roundsPlayed > 0) {
      return { mode: m, rounds: s.roundsPlayed, avgDamage: Math.round((s.damageDealt || 0) / s.roundsPlayed), kills: s.kills || 0, avgKills: +(((s.kills || 0) / s.roundsPlayed)).toFixed(2), wins: s.wins || 0 };
    }
  }
  return null;
}
async function soloStatsOnePlatform(platform, ign) {
  const player = await findPlayer(platform, ign);
  const accountId = player.id;
  const name = player.attributes.name;
  const prevNum = PUBG_CUR_SEASON_NUM - 1;
  let seasonId = await seasonIdByNumber(platform, prevNum).catch(() => null);
  let src = "prev", seasonNum = prevNum;
  let st = seasonId ? await seasonModeStats(platform, accountId, seasonId) : null;
  if (!st) { seasonId = await currentSeasonId(platform); src = "cur"; seasonNum = PUBG_CUR_SEASON_NUM; st = await seasonModeStats(platform, accountId, seasonId); }
  let tier = null;
  try {
    const rd = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}/ranked`, 21600_000);
    const m = rd.data.attributes.rankedGameModeStats || {};
    const sq = m["squad"] || m["squad-fpp"];
    if (sq && sq.currentTier && sq.currentTier.tier) tier = sq.currentTier.tier + (sq.currentTier.subTier ? " " + sq.currentTier.subTier : "");
  } catch (_) { /* 랭크 기록 없음 */ }
  return st ? { found: true, platform, name, seasonNum, source: src, mode: st.mode, rounds: st.rounds, avgDamage: st.avgDamage, kills: st.kills, avgKills: st.avgKills, tier } : { found: false, platform, name };
}
app.get("/api/gdcup-solo-stats", async (req, res) => {
  if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
  if (!process.env.PUBG_API_KEY) return res.status(503).json({ error: "pubg_disabled" });
  const ign = (req.query.ign || "").toString().trim();
  if (!ign) return res.status(400).json({ error: "no_ign" });
  const plats = req.query.platform ? [req.query.platform.toString().toLowerCase()] : ["kakao", "steam"];
  const platforms = plats.filter((p) => VALID_PLATFORMS.includes(p));
  let lastErr = "not_found";
  for (const p of platforms) {
    try {
      const r = await soloStatsOnePlatform(p, ign);
      if (r.found) return res.json(r);
      lastErr = "no_record";
    } catch (e) {
      if (e.status === 429) return res.status(429).json({ error: "rate_limit" });
      lastErr = e.message || "error";
    }
  }
  res.status(404).json({ error: lastErr, ign });
});

// 표를 손으로 적어두면 TIERS·GDCUP_BPI_SCALE와 어긋난다(실제로 T1 350+/bpi10 등
// 구 표가 그대로 남아 있었다). 정본 상수에서 파생시켜 복제를 없앤다.
app.get("/api/bpi-info", (_req, res) => {
  res.json({
    tiers: TIERS.map((t, i) => {
      const upper = i === 0 ? null : TIERS[i - 1].min - 1;      // TIERS는 min 내림차순
      return {
        tier: t.t,
        avgDmg: upper == null ? `${t.min}+` : `${t.min}~${upper}`,
        bpi: GDCUP_BPI_SCALE[t.t],
        label: t.label,
      };
    }),
    modeOrder: ["squad-fpp", "squad", "duo-fpp", "duo", "solo-fpp", "solo"],
    lowConfidenceUnder: 10,
    rankedMinRounds: RANKED_MIN_ROUNDS,
  });
});

// ═══════════════════ 클랜 실력 분포 (PUBG) ════════════════
// GET /api/pubg-dist — 등록된 닉들의 시즌 평균딜 → 티어(T1~T5)·딜구간 분포 (집계만, 개인정보 X)
// PUBG_API_KEY + Supabase(pubg_nicks) 둘 다 있어야 동작. 6시간마다 백그라운드 갱신.
let DIST = { updatedAt: null, total: 0, byTier: {}, byDamage: {}, ranked: null, status: "init" };
// 닉↔경쟁전 수치가 붙은 상세 표본 — 개인 식별 가능하므로 staff 전용 엔드포인트에서만 노출.
// BPI 티어 임계값 재보정용 계측 데이터이며, 판정 로직은 이 값을 쓰지 않는다(읽기 전용).
let DIST_DETAIL = [];
const DMG_BUCKETS = [
  { key: "0-150", min: 0, max: 150 },
  { key: "150-200", min: 150, max: 200 },
  { key: "200-300", min: 200, max: 300 },
  { key: "300+", min: 300, max: Infinity },
];
function dmgBucket(d) {
  return (DMG_BUCKETS.find((b) => d >= b.min && d < b.max) || DMG_BUCKETS[DMG_BUCKETS.length - 1]).key;
}
// 경쟁전 평딜 분포용 세분 버킷 — 임계값 후보를 눈으로 고르려면 50 단위가 필요하다.
const RANKED_DMG_BUCKETS = [
  { key: "0-100", min: 0, max: 100 },
  { key: "100-150", min: 100, max: 150 },
  { key: "150-200", min: 150, max: 200 },
  { key: "200-250", min: 200, max: 250 },
  { key: "250-300", min: 250, max: 300 },
  { key: "300-350", min: 300, max: 350 },
  { key: "350+", min: 350, max: Infinity },
];
function rankedDmgBucket(d) {
  return (RANKED_DMG_BUCKETS.find((b) => d >= b.min && d < b.max)
    || RANKED_DMG_BUCKETS[RANKED_DMG_BUCKETS.length - 1]).key;
}
// 최근접 순위법(nearest-rank) 백분위 — 표본 15~20명이라 보간은 과하다.
function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return null;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
  return sortedAsc[idx];
}
function summarize(values) {
  const v = values.slice().sort((a, b) => a - b);
  if (!v.length) return null;
  return {
    n: v.length, min: v[0], max: v[v.length - 1],
    mean: Math.round(v.reduce((a, b) => a + b, 0) / v.length),
    p10: percentile(v, 10), p25: percentile(v, 25), p50: percentile(v, 50),
    p75: percentile(v, 75), p90: percentile(v, 90),
  };
}
// 수집 대상 두 갈래.
//   registry — pubg_nicks(등록계). 플랫폼이 컬럼으로 있어 조회가 1플랫폼으로 끝난다.
//   gdcup    — gdcup_apps의 신청자. 플랫폼 정보가 없어 양대 플랫폼을 모두 조회해야 하고,
//              그만큼 PUBG 호출이 배로 늘어 페이싱을 verifyTeamTiers와 같은 20초로 둔다.
//              대신 신고값(tier·dmg)이 함께 있어 신고 대 실측 대조가 가능하다.
const DIST_SOURCES = ["registry", "gdcup"];
const DIST_PACE_MS = { registry: 7000, gdcup: VERIFY_PACE_MS };

async function distTargets(source) {
  if (source === "gdcup") {
    const season = GDCUP_CURRENT_SEASON;
    const rows = await sbSelect("gdcup_apps",
      `select=team_name,members,status&season=eq.${season}&status=neq.cancelled`);
    const out = [], seen = new Set();
    for (const r of rows) {
      for (const m of (Array.isArray(r.members) ? r.members : [])) {
        const nick = String(m?.ign || "").trim();
        if (!nick) continue;
        const key = nick.toLowerCase();
        if (seen.has(key)) continue;               // 같은 닉이 두 팀에 있어도 1회만 조회
        seen.add(key);
        out.push({ nick, platform: null, team: r.team_name || null,
          claimedTier: m?.tier || null, claimedDmg: m?.dmg ?? null });
      }
    }
    return out;
  }
  const rows = await sbSelect("pubg_nicks", "select=steam,kakao&order=updated_at.desc");
  return rows
    .map((r) => ({ nick: r.steam || r.kakao, platform: r.steam ? "steam" : "kakao",
      team: null, claimedTier: null, claimedDmg: null }))
    .filter((t) => t.nick);
}

async function refreshDist(source = "registry") {
  if (!DIST_SOURCES.includes(source)) source = "registry";
  if (!process.env.PUBG_API_KEY || !reviewsReady()) { DIST.status = "disabled"; return; }
  try {
    const targets = await distTargets(source);
    const byTier = { T1: 0, T2: 0, T3: 0, T4: 0, T5: 0 };
    const byDamage = Object.fromEntries(DMG_BUCKETS.map((b) => [b.key, 0]));
    const byRankedDamage = Object.fromEntries(RANKED_DMG_BUCKETS.map((b) => [b.key, 0]));
    const detail = [];
    const rankedVals = [], sampleVals = [], ratios = [];
    let total = 0, rankedTotal = 0, rankedThin = 0, rankedMissing = 0;
    let notFound = 0, noSeasonData = 0, pendingS = 0;
    for (const t of targets) {
      const nick = t.nick;
      try {
        // 플랫폼을 알면 그것만, 모르면 양대 플랫폼을 조회해 판정이 높은 쪽을 택한다
        // (resolveBpiAuto는 verifyTeamTiers와 같은 함수 — 판정 이원화 방지).
        let r;
        if (t.platform) {
          r = await computeBPI(t.platform, nick, false);
        } else {
          const { found } = await resolveBpiAuto(nick, false, ["kakao", "steam"]);
          if (!found.length) { notFound++; continue; }
          r = found[0];
        }
        const platform = r.platform || t.platform;
        // 계정은 있으나 시즌 기록이 없으면 집계 대상이 아니다(판정값 자체가 없음).
        if (!r.sample) { noSeasonData++; continue; }
        // S급 보류(judgmentPending) — 시즌 기록은 있는데 판정만 비워진 상태. "기록 없음"으로
        // 세면 9/8 증빙 스냅에서 보류 인원이 증발한다. 티어 분포에는 안 넣되(판정값이 없다)
        // 카운트와 상세 행은 남긴다 — 보류야말로 재보정·운영 확인의 대상이다.
        if (!r.suggested) {
          if (!r.judgmentPending) { noSeasonData++; continue; }
          pendingS++;
          detail.push({
            nick: r.nickname, platform,
            team: t.team, claimedTier: t.claimedTier, claimedDmg: t.claimedDmg,
            tierMismatch: null,                       // 서버 판정이 없어 비교 불가 — false로 두면 "일치"처럼 읽힌다
            sampleMode: r.sample.mode,
            sampleAvgDamage: r.sample.avgDamage, sampleRounds: r.sample.roundsPlayed,
            rankedAvgDamage: r.ranked?.avgDamage ?? null, rankedRounds: r.ranked?.roundsPlayed ?? 0,
            rankedTier: r.rankedTier || null,
            currentRankPoint: r.ranked?.currentRankPoint ?? null,
            bestRankPoint: r.ranked?.bestRankPoint ?? null,
            currentTier: null, currentBpi: null, pick: r.basis?.pick || null,
            pending: true,
            ratio: null,
          });
          continue;
        }
        byTier[r.suggested.tier] = (byTier[r.suggested.tier] || 0) + 1;
        byDamage[dmgBucket(r.sample.avgDamage)]++;
        total++;

        // ── 경쟁전 계측 (판정에는 미반영) ──
        const rk = r.ranked;
        const rkDmg = rk?.avgDamage ?? null;
        const rkRounds = rk?.roundsPlayed ?? 0;
        if (rkDmg == null) rankedMissing++;
        else if (rkRounds < RANKED_MIN_ROUNDS) rankedThin++;
        else {
          byRankedDamage[rankedDmgBucket(rkDmg)]++;
          rankedVals.push(rkDmg);
          rankedTotal++;
          if (r.sample.avgDamage > 0) {
            sampleVals.push(r.sample.avgDamage);
            ratios.push(rkDmg / r.sample.avgDamage);
          }
        }
        detail.push({
          nick: r.nickname, platform,
          team: t.team, claimedTier: t.claimedTier, claimedDmg: t.claimedDmg,
          // 신고 tier와 서버 판정이 다르면 확정 단계에서 mismatch로 걸린다 — 미리 보이게 한다.
          tierMismatch: !!(t.claimedTier && t.claimedTier !== r.suggested.tier),
          sampleMode: r.sample.mode,
          sampleAvgDamage: r.sample.avgDamage, sampleRounds: r.sample.roundsPlayed,
          rankedAvgDamage: rkDmg, rankedRounds: rkRounds,
          rankedTier: r.rankedTier || null,
          currentRankPoint: rk?.currentRankPoint ?? null,
          bestRankPoint: rk?.bestRankPoint ?? null,
          currentTier: r.suggested.tier, currentBpi: r.suggested.bpi, pick: r.basis.pick,
          ratio: (rkDmg != null && r.sample.avgDamage > 0)
            ? +(rkDmg / r.sample.avgDamage).toFixed(3) : null,
        });
      } catch { notFound++; /* 닉 못 찾음/표본 없음 → 스킵 */ }
      await new Promise((res) => setTimeout(res, DIST_PACE_MS[source])); // PUBG 10 RPM 보호
    }
    const ranked = {
      minRounds: RANKED_MIN_ROUNDS,
      targets: targets.length,       // 조회 대상 수 — 0이면 대상 자체가 없다는 뜻(수집기 문제 아님)
      notFound,                      // 닉을 어느 플랫폼에서도 못 찾음
      noSeasonData,                  // 계정은 있으나 최근 두 시즌 기록 없음(참가 가능)
      counted: rankedTotal,          // 경쟁전 표본 충분
      thin: rankedThin,              // 경쟁전 판수 부족 (< minRounds)
      missing: rankedMissing,        // 경쟁전 기록 자체 없음
      pendingS,                      // S급 보류(표본 부족 딜로 S 경계) — 분포 미포함, 상세 행에는 있음
      byDamage: byRankedDamage,
      stats: summarize(rankedVals),
      sampleStats: summarize(sampleVals),   // 같은 인원의 일겜 평딜 (비교용)
      ratio: ratios.length
        ? { n: ratios.length, mean: +(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(3),
            median: +percentile(ratios.slice().sort((a, b) => a - b), 50).toFixed(3) }
        : null,
    };
    DIST = { updatedAt: new Date().toISOString(), source, total, byTier, byDamage, ranked, status: "ok" };
    DIST_DETAIL = detail;
    console.log("dist refreshed", "source=" + source, JSON.stringify(DIST.byTier),
      "targets=" + targets.length, "total=" + total, "notFound=" + notFound,
      "ranked=" + rankedTotal + "/thin=" + rankedThin + "/missing=" + rankedMissing
      + "/pendingS=" + pendingS);
  } catch (e) { console.error("dist_error", e?.message); DIST.status = "error"; }
}
if (process.env.PUBG_API_KEY) {
  setTimeout(() => refreshDist("registry"), 30_000);              // 부팅 30초 후 1차
  setInterval(() => refreshDist("registry"), 6 * 60 * 60 * 1000); // 6시간마다
}
app.get("/api/pubg-dist", (_req, res) => res.json(DIST));

// GET /api/pubg-dist-detail — 닉별 일겜/경쟁전 평딜 대조표. BPI 임계값 재보정 전용 계측.
// 닉이 붙으므로 staff 전용(/api/nicks와 동일 게이트).
// format=tsv 면 붙여넣기 가능한 표로 내려준다(jq 없이 그대로 복사 가능).
app.get("/api/pubg-dist-detail", (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (String(req.query.format || "").toLowerCase() === "tsv") {
    const cols = ["nick", "platform", "team", "claimedTier", "claimedDmg",
      "rankedAvgDamage", "rankedRounds", "bestRankPoint", "rankedTier",
      "sampleAvgDamage", "sampleRounds", "ratio", "currentTier", "currentBpi", "tierMismatch",
      "pending"];
    const lines = [cols.join("\t")].concat(
      DIST_DETAIL.map((r) => cols.map((c) => (r[c] == null ? "" : String(r[c]))).join("\t")));
    res.type("text/plain; charset=utf-8");
    return res.send(`# source=${DIST.source || "-"} updatedAt=${DIST.updatedAt} status=${DIST.status} count=${DIST_DETAIL.length}\n${lines.join("\n")}\n`);
  }
  res.json({ source: DIST.source || null, updatedAt: DIST.updatedAt, status: DIST.status,
    count: DIST_DETAIL.length, rows: DIST_DETAIL });
});

// POST /api/pubg-dist/refresh?source=registry|gdcup — 즉시 재수집(staff 전용).
// 페이싱 때문에 오래 걸리므로 응답은 즉시 반환하고 수집은 백그라운드에서 돈다.
let distRunning = false;
app.post("/api/pubg-dist/refresh", (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (!process.env.PUBG_API_KEY) return res.status(503).json({ error: "pubg_disabled" });
  if (distRunning) return res.status(409).json({ error: "already_running", updatedAt: DIST.updatedAt });
  const source = DIST_SOURCES.includes(String(req.query.source)) ? String(req.query.source) : "registry";
  distRunning = true;
  refreshDist(source).finally(() => { distRunning = false; });
  const per = Math.round(DIST_PACE_MS[source] / 1000);
  res.status(202).json({ started: true, source,
    note: `닉 1명당 약 ${per}초 — 완료 후 /api/pubg-dist 확인` });
});

// GET /api/nicks — 운영진 전용(닉 레지스트리 조회). 개인정보라 스태프만.
app.get("/api/nicks", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (!reviewsReady()) return res.status(503).json({ error: "disabled" });
  try { res.json(await sbSelect("pubg_nicks", "select=*&order=updated_at.desc")); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ═══════════════════ 수강 신청 자동 전송 ═══════════════════
// ── 할인코드 (apply.html DISCOUNT_CODES와 동일하게 유지) ──
// 날짜는 KST(+09:00) 오프셋 포함 ISO — 절대 시각 비교라 서버 TZ와 무관하게 KST 기준 판정.
const DISCOUNT_CODES = {
  SHORTS10: {
    rate: 0.10, label: "유튜브 쇼츠 10%",
    validFrom: "2026-07-14T14:00:00+09:00",
    validUntil: "2026-07-19T14:00:00+09:00",
  },
};
// 끝난 할인 — 코드가 붙은 옛 링크로 와도 신청은 정가로 그대로 받는다(§9.91). 여기 없는 코드는 막지 않는다.
const ENDED_CODES = new Set(["현태영상", "오더10", "SHORTS10", "SHORTS21", "SHORTS33"]);
const ENDED_CODE_TEXT = "끝난 할인이에요";
// 공용 기간 판정 (제출 수신 시 서버 시각 기준 재검증) — state: ok|before|after|unknown
function codeStatus(code, now) {
  const key = String(code || "").trim().toUpperCase();
  const def = DISCOUNT_CODES[key];
  if (ENDED_CODES.has(key)) return { state: "after", def: def || null };
  if (!def) return { state: "unknown", def: null };
  const t = now.getTime();
  if (def.validFrom && t < new Date(def.validFrom).getTime()) return { state: "before", def };
  if (def.validUntil && t >= new Date(def.validUntil).getTime()) return { state: "after", def };
  return { state: "ok", def };
}

// POST /api/apply — 신청서를 디스코드 운영진 채널(웹훅)로 전송 + BPI 자동 첨부
// env: DISCORD_APPLY_WEBHOOK (디스코드 채널 → 연동 → 웹훅 URL)

// BPI 자동진단 공용: 404(닉 없음)면 반대 플랫폼 재시도 + 사람이 읽을 수 있는 메시지
async function diagnoseBpi(platform, nick) {
  const fmt = (r, extra) => {
    const s = r.suggested;
    // S급 보류 — suggested가 비워지지만 시즌 기록은 있다. 아래 '기록 없음' 분기로 떨어지면
    // 오문구가 나가므로 먼저 가른다.
    if (!s && r.judgmentPending && r.sample) {
      return `⏸ 판정 보류(표본 부족 상태의 S급 딜) · 평균딜 ${r.sample.avgDamage} · ${r.sample.roundsPlayed}판 — 운영진 확인 필요` + (extra || "");
    }
    // 계정은 있으나 최근 두 시즌 기록이 없으면 판정값이 없다 — 참가 자격 문제가 아니므로
    // 실패가 아니라 '기록 없음'으로 적는다.
    if (!s || !r.sample) {
      return `✅ 닉 확인됨(${r.platform}) · ⚠ 최근 두 시즌 매치 기록 없음 — 티어는 신고값 유지` + (extra || "");
    }
    // 경쟁전 · 일반을 나눠 세 줄(계약 §9.64.7 · 오너 11/9 「일겜인지 경쟁전인지」) — 계산식은 그대로, 보이는 것만
    return bpiTextMod.bpiLines(r) + (extra || "");
  };
  try {
    return fmt(await computeBPI(platform, nick, false));
  } catch (e) {
    if (e.status !== 404) return `자동 진단 실패: ${String(e.message || e).slice(0, 60)}`;
    const other = String(platform).toLowerCase() === "kakao" ? "steam" : "kakao";
    try {
      return fmt(await computeBPI(other, nick, false), ` ⚠**${other}**에서 발견 — 신청서 플랫폼(${platform}) 오기재 가능성`);
    } catch (e2) {
      return `⚠ 닉네임 "${String(nick).slice(0, 30)}" 을(를) 스팀·카카오 모두에서 찾지 못함 — 오타/개명 가능성, 상담 시 확인 필요`;
    }
  }
}

// 신청 화면이 단추 글을 고른다(§9.93) — 스위치가 켜졌는지만 알려 준다
app.get("/api/apply/mode", async (_req, res) => res.set("Cache-Control", "no-store").json({ depositFirst: await depositFirst.isOpen() }));
app.post("/api/apply", async (req, res) => {
  try {
    const WEBHOOK = process.env.DISCORD_APPLY_WEBHOOK;
    if (!WEBHOOK) return res.status(503).json({ error: "apply_disabled_no_webhook" });
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
    if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });

    const b = req.body || {};
    // 1월 2일 전에 열어 둔 화면에서 온 레슨 신청 — 새로 팔지 않으니 저장하기 전에 돌려보낸다(그 전에 받은 신청의 입금은 그대로)
    if (courseHours.stoppedApply(b.applyType)) return res.status(400).json({ error: "product_stopped", message: courseHours.STOPPED_TEXT });
    // 레벨 테스트 신청 v2(계약 §9.64 · 입금 먼저 · 날짜 · 시각 일정) — 화면이 availWindows 를 보내면 v2, 아니면 옛 흐름 그대로
    const v2 = levelTestIntakeMod.isV2(b);
    const required = v2
      ? ["name", "applyType", "source", "platform", "nickname", "focus", "statsConsent"]
      : ["name", "gender", "discord", "phone", "applyType", "source", "platform", "nickname", "playtime", "focus", "statsConsent"];
    for (const k of required) {
      if (!b[k] || String(b[k]).trim() === "") return res.status(400).json({ error: `필수 항목 누락: ${k}` });
    }
    const v2p = v2 ? levelTestIntakeMod.parseV2(b, Date.now()) : null;
    if (v2p && v2p.error) return res.status(400).json({ error: v2p.error, ...(levelTestIntakeMod.ERROR_TEXT[v2p.error] ? { message: levelTestIntakeMod.ERROR_TEXT[v2p.error] } : {}) });
    const clip = (s, n) => String(s || "").slice(0, n);

    // 할인코드 — 서버 시각(KST 오프셋 기준) 재검증 후 운영진용 표기 (제출 자체는 거부 안 함)
    let discountText = "—", discountNote = null;
    if (b.discount_code && String(b.discount_code).trim()) {
      const code = clip(String(b.discount_code).trim().toUpperCase(), 30);
      const st = codeStatus(code, new Date());
      if (st.state === "ok") discountText = `${code} ✅ (기간 내)`;
      else if (st.state === "before") discountText = `${code} ⚠️ 기간 외 제출 (시작 전)`;
      else if (st.state === "after") { discountText = `${code} · 끝난 할인 · 정가`; discountNote = { state: "ended", message: ENDED_CODE_TEXT }; }
      else discountText = `${code} ⚠️ 미등록 코드`;
    }

    // 스팀/카카오 닉이 있으면 BPI 자동 진단 (PUBG 키 있을 때만)
    let bpiText = "PUBG 키 미설정 — 진단 생략";
    if (process.env.PUBG_API_KEY) {
      bpiText = await diagnoseBpi(b.platform, clip(b.nickname, 40));
    }

    // 새 신청은 무엇을 적었든 원장 앞으로 · 「이미 배우고 있어요」는 표시만 남겨 사람이 명부와 견준다(§9.91)
    const route = lessonIntake.applyRoute(b);
    const embed = {
      title: "📥 새 수강 신청 — " + clip(b.name, 30),
      color: 0xf5c518,
      fields: [
        { name: "신청 구분", value: clip(b.applyType, 50), inline: true },
        { name: "어디서 보고 왔나", value: (() => { const x = inflowMod.normalizeInflow(b.source); return x ? (x.legacy ? `기타(${x.legacy})` : x.label) : "—"; })(), inline: true },
        { name: "플랫폼/닉", value: `${clip(b.platform, 10)} / ${clip(b.nickname, 40)}`, inline: true },
        { name: "🎯 BPI 자동진단(전적)", value: String(bpiText).slice(0, 1000), inline: false },
        { name: "📝 신청자가 적은 최고 티어 · 딜", value: v2p ? `${levelTestIntakeMod.tierOf(v2p.fields) || "—"}${v2p.fields.avg_damage != null ? ` · 평균 딜 ${v2p.fields.avg_damage}(${v2p.fields.damage_basis === "normal" ? "일반" : "경쟁전"})` : ""}` : (clip(b.tier, 40) || "—"), inline: true },
        { name: "플레이 시간", value: v2p ? (levelTestIntakeMod.playText(v2p.fields.play_slots) || "—").slice(0, 200) : clip(b.playtime, 80), inline: true },
        ...(v2p ? [{ name: "📅 가능 일정(입금 대기)", value: levelTestIntakeMod.windowsText(v2p.fields.avail_windows).slice(0, 900), inline: false }] : []),
        { name: "집중 교정", value: clip(b.focus, 100), inline: false },
        { name: "받는 사람", value: route.trainerName || "명부 확인", inline: true },
        ...route.note,
        ...(route.returning ? closedTrainers.applyNotice(b) : []),   // 새 신청을 안 받는 트레이너를 고르고 온 신청(§9.90)
        { name: "성별", value: clip(b.gender, 10) || "—", inline: true },   // 생년월일 칸 제거(오너 §28 판정 2026-09-25 — 받지 않는다)
        ...(b.friendRequested !== undefined ? [{ name: "🤝 e_muri 친구 추가", value: (b.friendRequested === true || b.friendRequested === "true") ? "보냈어요(신청자 체크)" : "아직(신청자 체크 안 함)", inline: true }] : []),   // §9.67 선택 칸
        { name: "💬 디스코드 아이디", value: clip(String(b.discord || "").trim(), 40) || "⚠️ 디스코드 아이디 없음 · 전화로 연락", inline: true },   // §9.66 — 연락처 위
        { name: "📞 연락처", value: clip(b.phone, 20) || "—", inline: true },
        { name: "🎟️ 할인코드", value: discountText, inline: true },
        { name: "전적 동의", value: clip(b.statsConsent, 10) || "미기록", inline: true },
        { name: "🔗 UTM", value: [clip(b.utm_source, 40), clip(b.utm_medium, 40), clip(b.utm_content, 60)].filter(Boolean).join(" / ") || "—", inline: true },
      ],
      timestamp: new Date().toISOString(),
      footer: { text: "MRI ACADEMY 온라인 신청" },
    };
    const yubiDiagMemo = (b.yubiDiagToken && yubiLevelTest && yubiLevelTest.getDiagSummary)
      ? yubiLevelTest.getDiagSummary(b.yubiDiagToken)
      : null;
    const effectiveMemo = [clip(b.memo, 300).trim(), yubiDiagMemo && !String(b.memo || "").includes(String(b.yubiDiagToken || "")) ? yubiDiagMemo : ""]
      .filter(Boolean).join(" · ").slice(0, 300);
    if (effectiveMemo) {
      embed.fields.push({ name: "메모", value: effectiveMemo, inline: false });
    }

    // [유실 차단] consults 행 생성 — 웹훅보다 먼저. 지금까지 신청은 디스코드 웹훅으로만 나가고
    // 어디에도 남지 않아, 채널을 놓치면 그대로 유실됐다.
    //   · 저장 실패해도 웹훅은 반드시 나간다(순서: 저장 → 웹훅). 신청자에게 실패를 전가하지 않는다.
    //   · 신규 컬럼은 오너가 DDL을 실행한 뒤에야 생긴다. schemaOptional로 존재하는 컬럼만 실어
    //     보내므로, DDL 실행 전 배포에서도 기본 컬럼으로 저장이 시작된다(전량 유실 방지).
    //   · 전화번호는 여기까지만 온다. 수강생 포털 API 응답에는 어떤 경로로도 넣지 않는다.
    let savedConsultId = null;   // §9.57 첫 연락 DM 이 쓴다
    let savedConsult = null;     // 저장된 한 줄 — 신청 카드가 입금 전인지 본다
    let depositorCode = null;    // v2 입금자명(§9.64.3)
    // 입금 뒤 신청(§9.93) — 스위치가 켜져 있으면 입금이 확인될 때까지 카드 · 원장 글을 붙잡아 둔다. held = 실제로 그렇게 저장된 신청
    const holdWanted = v2 && await depositFirst.wants(b.applyType);
    let held = false;
    try {
      // ⚠️ 2026-09-17 실측 정정: §22d 7컬럼이 9/4 에 REQUIRED_SCHEMA 로 승격되면서 probeOptionalSchema 가 더는
      //   프로브하지 않아 has() 가 전부 false 였다 — 9/4 이후 신청 3건(8·9·10)이 source·phone·platform·game_nick·
      //   playtime·focus·stats_consent 를 전부 null 로 저장하고 memo 폴백만 남겼다. REQUIRED 는 부팅 점검이
      //   실재를 보장하므로 존재로 본다. (관제탑 9/17 UTM 집계 경로 확인에서 드러남)
      const has = (c) => schemaOptional[`consults.${c}`] === true || (REQUIRED_SCHEMA.consults || []).includes(c);
      // 폼의 「어디서 보고 오셨어요?」(inflow.cjs 10개 중 하나 · 오너 10/19 · 12/23 인스타 · 틱톡 · 네이버 블로그 추가) — 저장 값은 화면 이름. 목록 밖(옛 페이지)은 「기타」 + 원래 값 memo.
      const inflowPick = inflowMod.normalizeInflow(b.source);
      const inflow = inflowPick?.label || "";
      // UTM(index.html 트레이너 CTA → apply.html 진입 시 캡처 → 제출 payload). 종전에는 디스코드 embed 에만 실리고
      // 어디에도 저장되지 않아 집계가 성립하지 않았다. §22f 컬럼이 있으면 컬럼에, 없으면 memo 에 `utm: a/b/c` 로 남긴다.
      const utm = { utm_source: clip(b.utm_source, 40), utm_medium: clip(b.utm_medium, 40), utm_content: clip(b.utm_content, 60) };
      const row = {
        kind: /직강|강의|주말\s*자유반|통합반/.test(String(b.applyType || "")) ? "direct_lecture" : "consult",
        student_name: clip(b.name, 30),
        trainer_name: route.trainerName,
        status: "pending",
      };
      // consults.source는 '유입 경로'가 아니라 '접수 채널'이다(site|discord|kakao|soomgo).
      // 폼의 유입 경로는 이름이 겹치므로 inflow 컬럼이 생기기 전까지 memo 앞에 적어 보존한다.
      if (has("source")) row.source = "site";
      if (has("phone")) row.phone = clip(b.phone, 20);
      if (has("platform")) row.platform = clip(b.platform, 10);
      if (has("game_nick")) row.game_nick = clip(b.nickname, 40);
      if (has("playtime")) row.playtime = clip(b.playtime, 80);
      if (has("focus")) row.focus = clip(b.focus, 200);
      if (has("stats_consent")) row.stats_consent = String(b.statsConsent) === "동의";
      // 디코 계정 — 신청서 필수 칸인데 종전에는 웹훅 · 시트로만 나가고 DB 에 없었다(§9.55 · 11/3 #28 입금 손님에게 먼저 연락할 길이 없었음)
      if (has("discord_handle")) row.discord_handle = clip(String(b.discord).trim(), 40) || null;
      const memoParts = route.memo ? [route.memo] : [];
      if (has("inflow")) row.inflow = inflow || null;
      else if (inflow) memoParts.push(`유입: ${inflow}`);
      if (inflowPick?.legacy) memoParts.push(`유입(옛 선택지): ${inflowPick.legacy}`);
      const utmVals = Object.values(utm).filter(Boolean);
      if (has("utm_source")) Object.assign(row, { utm_source: utm.utm_source || null, utm_medium: utm.utm_medium || null, utm_content: utm.utm_content || null });
      else if (utmVals.length) memoParts.push(`utm: ${[utm.utm_source, utm.utm_medium, utm.utm_content].map((v) => v || "-").join("/")}`);
      if (!has("game_nick")) memoParts.push(`${clip(b.platform, 10)}/${clip(b.nickname, 40)}`);
      if (effectiveMemo) memoParts.push(effectiveMemo);
      // v2 — 입금 대기로 저장(칸이 없는 배포면 그 칸만 빠지고 memo 에 일정 한 줄)
      if (v2p) {
        for (const [k, v] of Object.entries(v2p.fields)) if (has(k)) row[k] = v;
        if (holdWanted) row.registered_by = levelTestIntakeMod.HELD_BY;
        if (!has("avail_windows")) memoParts.push(`가능 일정: ${levelTestIntakeMod.windowsText(v2p.fields.avail_windows)}`);
      }
      if (memoParts.length) row.memo = memoParts.join(" · ").slice(0, 500);
      // 30분 안 같은 사람 재신청 = 앞 행 고침(§9.66.5 · 오너 11/10 「중복 신청 합치기」) — 같은 게임 닉 + 플랫폼 + 디코 아이디 · 입금 대기 · 미입금일 때만
      let merged = null;
      if (v2p && has("intake_state")) {
        const prev = await levelTestIntakeMod.findRecentDuplicate(sbSelect, { nick: row.game_nick, platform: row.platform, discord: row.discord_handle, now: Date.now() }).catch(() => null);
        if (prev) {
          const { deposit_due_at, intake_state, registered_by, ...upd } = Object.fromEntries(Object.entries(row).filter(([k]) => !["kind", "status", "source"].includes(k)));
          if (upd.tier_note) upd.tier_note = levelTestIntakeMod.joinTierNote(prev.tier_note, upd.tier_note);   // 앞 신청의 티어 메모는 지우지 않는다
          upd.memo = [prev.memo, `재신청 합침 ${new Date(Date.now() + 9 * 3600_000).toISOString().slice(5, 16).replace("T", " ")} KST`, row.memo].filter(Boolean).join(" | ").slice(0, 1000);
          const got = await sbPatch("consults", `id=eq.${prev.id}&intake_state=eq.awaiting_deposit&paid_status=eq.unpaid`, upd).catch(() => null);
          if (Array.isArray(got) && got.length) { merged = prev; savedConsult = got[0]; savedConsultId = prev.id; depositorCode = prev.depositor_name || null; }
        }
      }
      if (!merged) { savedConsult = (await sbInsert("consults", row)) || null; savedConsultId = savedConsult?.id || null; }
      held = !!savedConsultId && levelTestIntakeMod.isHeld(merged || row);    // 앞 신청에 합쳤으면 앞 신청의 방식을 따른다
      // v2 입금자명 = 이름 + 신청 번호 끝 두 자리(§9.64.3 · 오너 11/9 「번호 붙이기」) — 통장 짝 찾기가 이 이름부터 본다
      if (v2p && savedConsultId && !merged && has("depositor_name")) {
        depositorCode = `${clip(String(b.depositor || b.name).trim(), 36)}${bankMatchMod.consultCode(savedConsultId)}`;
        try { await sbPatch("consults", `id=eq.${savedConsultId}`, { depositor_name: depositorCode }); } catch (e) { console.error("apply_depositor_save_failed", e?.status || e?.message); }
      }
    } catch (e) {
      // 값은 로그에 남기지 않는다(신청자 개인정보). 실패 사실과 코드만.
      console.error("apply_consult_save_failed", e?.message);
    }
    // 입금 뒤 신청은 저장이 전부다(카드가 안 나간다) — 저장하지 못했으면 손님에게 말하고 오너에게 알린다
    if (holdWanted && !savedConsultId) {
      depositFirst.saveFailed({ nick: b.nickname, discord: b.discord }).catch((e) => console.error("apply_save_failed_notice", e?.status || e?.message));
      return res.status(503).json({ error: "apply_save_failed", message: depositFirstMod.SAVE_FAILED_TEXT });
    }
    if (held) await depositFirst.hold(savedConsultId, embed);

    // 원장에게 바로 한 통(§9.91) — 신청이 채널 글로만 가면 늦게 본다. 실명 · 연락처는 쓰지 않는다. 기다리지 않는다(신청 응답을 늦추지 않음).
    if (!process.env.MRI_OWNER_ID && !held) closedTrainers.noticeMiss("새 신청 원장 알림", closedTrainers.NO_OWNER);
    if (process.env.MRI_OWNER_ID && !held) {
      Promise.resolve(discordDM(process.env.MRI_OWNER_ID, lessonIntake.ownerNotice({ id: savedConsultId, applyType: clip(b.applyType, 50), nick: clip(b.nickname, 40),
        windows: v2p ? levelTestIntakeMod.windowsText(v2p.fields.avail_windows) : "", returning: route.returning })))
        .then((ok) => { if (!ok) console.error(`[apply] #${savedConsultId ?? "-"} 원장 알림 실패`); })
        .catch((e) => console.error("apply_owner_notice", e?.status || e?.message));
    }

    // wait=true — 카드 글 번호(id · channel_id)를 받아 §9.57 이 같은 글에 「봇 DM 보냄」 한 줄을 고쳐 단다
    const wr = held ? null : await fetch(WEBHOOK + (WEBHOOK.includes("?") ? "&" : "?") + "wait=true", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "수강신청봇", embeds: [require("./site-intake.cjs").applyCard(embed, savedConsult, clip(b.name, 30))] }),
    });
    if (wr && !wr.ok) {
      console.error("webhook_error", wr.status);
      return res.status(502).json({ error: "webhook_failed" });
    }
    const card = wr ? await wr.json().catch(() => null) : null;
    // 웹 신청 첫 연락 — 봇 맞춤 DM(§9.57 · 스위치 ops_state 'intake_dm:on'). 기다리지 않는다(신청 응답을 늦추지 않음 · 실패는 로그 한 줄).
    if (intakeDm && savedConsultId) {
      intakeDm.onApply({
        consultId: savedConsultId, handle: String(b.discord || ""), card, bpiText,
        fields: { held, nick: String(b.discord || "").trim().replace(/^@/, "").replace(/#\d{4}$/, ""), tier: b.tier, focus: b.focus, memo: b.memo, playtime: b.playtime },
      }).catch((e) => console.error(`[intake-dm] #${savedConsultId}`, e?.status || e?.message));
    }
    // 상담신청 매출관리 시트에도 append (best-effort — 실패해도 신청 자체는 성공 처리)
    if (process.env.SHEET_WEBHOOK_URL) {
      fetch(process.env.SHEET_WEBHOOK_URL, {
        method: "POST",
        redirect: "follow", // Apps Script /exec: POST→302→JSON 추적 필수
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          secret: process.env.SHEET_SECRET || "",
          type: "consult",
          name: clip(b.name, 30),
          phone: clip(b.phone, 20),
          discord: clip(b.discord, 40),
          course: clip(b.applyType, 50),
          statsConsent: clip(b.statsConsent, 10),
          memo: clip(b.memo || b.focus, 300),
        }),
      }).catch((e) => console.error("consult_sheet_error", e?.message));
    }
    // 완료 화면 연락 길(§9.67) — 디코 초대 · 원장 디코 아이디(친구 추가) · 옛 화면에도 같이 실어 둔다(안 쓰면 무시)
    res.json(v2p ? { ok: true, depositDueAt: v2p.fields.deposit_due_at, consultNo: savedConsultId, depositorName: depositorCode, contact: levelTestIntakeMod.CONTACT, received: held ? depositFirstMod.PENDING_TEXT : lessonIntake.RECEIVED_TEXT, ...(held ? { pendingDeposit: true } : {}), ...(discountNote ? { discount: discountNote } : {}) }
      : { ok: true, contact: levelTestIntakeMod.CONTACT, received: lessonIntake.RECEIVED_TEXT, ...(discountNote ? { discount: discountNote } : {}) });
  } catch (e) {
    console.error("apply_error", e);
    res.status(500).json({ error: "server_error" });
  }
});

// POST /api/trainer-apply — 트레이너 지원서 → 디스코드 운영진 채널(웹훅)
app.post("/api/trainer-apply", async (req, res) => {
  try {
    const WEBHOOK = process.env.DISCORD_TRAINER_WEBHOOK || process.env.DISCORD_APPLY_WEBHOOK;
    if (!WEBHOOK) return res.status(503).json({ error: "apply_disabled_no_webhook" });
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
    if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });

    const b = req.body || {};
    const required = ["name", "phone", "discord", "platform", "ign", "tier", "playtime"];
    for (const k of required) {
      if (!b[k] || String(b[k]).trim() === "") return res.status(400).json({ error: `필수 항목 누락: ${k}` });
    }
    const vows = ["vowProxy", "vowTrade", "vowOpen", "vowTime", "vowContract"];
    if (!vows.every((v) => b[v] === true || b[v] === "true")) {
      return res.status(400).json({ error: "검증 서약에 모두 동의해야 지원할 수 있습니다." });
    }
    const clip = (s, n) => String(s || "").slice(0, n);

    let bpiText = "PUBG 키 미설정 — 진단 생략";
    if (process.env.PUBG_API_KEY) {
      bpiText = await diagnoseBpi(b.platform, clip(b.ign, 40));
    }

    const embed = {
      title: "🎖️ 새 트레이너 지원 — " + clip(b.name, 30),
      color: 0xf5c518,
      fields: [
        { name: "플랫폼/닉", value: `${clip(b.platform, 10)} / ${clip(b.ign, 40)}`, inline: true },
        { name: "현재 티어", value: clip(b.tier, 40), inline: true },
        { name: "현 클랜", value: clip(b.clan, 40) || "—", inline: true },
        { name: "🎯 BPI 자동진단", value: bpiText, inline: false },
        { name: "가능 시간대", value: clip(b.playtime, 100), inline: false },
        { name: "코칭/방송 경력", value: clip(b.career, 300) || "—", inline: false },
        { name: "지원 동기", value: clip(b.motive, 500) || "—", inline: false },
        { name: "📞 연락처", value: clip(b.phone, 20), inline: true },
        { name: "💬 디스코드", value: clip(b.discord, 40), inline: true },
        { name: "생년월일", value: clip(b.birth, 10) || "—", inline: true },
        { name: "✅ 검증 서약", value: "대리이력없음 · 계정거래/공유 처분동의 · 신상오픈동의 · 강의시간최우선 · 계약(NDA·경업금지)동의 — 전체 동의함", inline: false },
      ],
      timestamp: new Date().toISOString(),
      footer: { text: "MRI ACADEMY 트레이너 지원" },
    };

    const wr = await fetch(WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "트레이너지원봇", embeds: [embed] }),
    });
    if (!wr.ok) { console.error("trainer_webhook_error", wr.status); return res.status(502).json({ error: "webhook_failed" }); }
    res.json({ ok: true });
  } catch (e) {
    console.error("trainer_apply_error", e);
    res.status(500).json({ error: "server_error" });
  }
});

// ─── 상태 확인 ────────────────────────────────────────────
app.get("/", (_req, res) =>
  res.send(
    "MRI ACADEMY server OK" +
    " · chat=closed" +
    " · stats=" + CACHE.status +
    " · pubg=" + (process.env.PUBG_API_KEY ? "on" : "off") +
    " · apply=" + (process.env.DISCORD_APPLY_WEBHOOK ? "on" : "off") +
    " · reviews=" + (reviewsReady() ? "on" : "off") +
    " · dist=" + DIST.status
  )
);

// ===== G드컵 팀 신청 (시즌 분리: ?season, 기본 2=레거시) + 실시간 카운터 =====
// season 미지정 시 현재 시즌으로 폴백. 과거엔 2로 하드코딩돼 있어, season을 안 보내는
// 화면(gdcup-admin.html 등)이 시즌3 운영 중에도 시즌2 데이터를 보고 있었다.
// ⚠️ 아카이브 페이지(gdcup-s2/history)는 반드시 season을 명시해야 한다 — 생략하면 현재 시즌이 온다.
function gdSeason(v) { const n = parseInt(v, 10); return (n >= 1 && n <= 9) ? n : GDCUP_CURRENT_SEASON; }
// 대승배 GmI 킬내기(2026-09-26 · 1회) — 신청 폼(gmi-clancup killnaegi.html)이 G드컵 신청 API를 예약 키 season=9로 재사용한다.
// 웹훅 게시 문구만 킬내기용으로 분기한다: 「G드컵 시즌9」 대신 대회명 · BPI·가중치·권장 상한·티어 표기 없음.
// 저장·검증·API 응답은 그대로이고, 시즌 2~4 게시 본문은 한 글자도 바뀌지 않는다.
const KILLNAEGI_SEASON = 9;
const KILLNAEGI_LABEL = "대승배 GmI 킬내기";
const isKillnaegi = (season) => Number(season) === KILLNAEGI_SEASON;
app.get("/api/gdcup-count", async (req, res) => {
  try {
    if (!process.env.SUPABASE_URL) return res.json({ teams: 0, target: 16 });
    const season = gdSeason(req.query.season);
    const rows = await sbSelect("gdcup_apps", `select=id&status=neq.cancelled&season=eq.${season}`);
    res.json({ teams: rows.length, target: 16 });
  } catch (e) { res.json({ teams: 0, target: 16 }); }
});
// ── 시즌 룰셋 (단일 상수) ── 라운드·가중치표·상한·보너스모드를 시즌별로 분리 ──
const GDCUP_CURRENT_SEASON = 4;
const GDCUP_WEIGHT_S2 = [[0,16,1.3],[17,19,1.2],[20,21,1.1],[22,23,1.0],[24,25,0.9],[26,28,0.8],[29,31,0.7],[32,9999,0.6]]; // 시즌2 구표(동결)
// ⚠️ 가중치표·BPI 스케일의 단일 정본. 프론트(gdcup-s3.html)에 복제하지 말 것 —
//    시즌3에서 양쪽 하드코딩이 어긋나 신청자에게 틀린 배율이 표시된 사고가 있었다.
//    프론트는 GET /api/gdcup-meta 로 받아 쓴다.
// 2026-08-01: 상한 36→38 상향(모집 우선, 오너 확정). 37~38 구간을 신설해 상향분이
// 기존 37+ ×0.85에 묶이지 않게 한다. 39+ 구간은 상한상 도달 불가하나 방어적으로 유지.
// 2026-08-06 B안(오너 확정): S등급이 실제로 유입되면서 구표가 무력해졌다. 평딜 기준 재분류 시
// BPI 분포가 19~46으로 벌어지는데 구표는 39+가 전부 한 칸(×0.85)이라 상위권 변별력이 0이 됐다.
// (실측: 마스터4인 41 · S2팀 42~46 · S3팀 43 — 넷이 같은 배율을 받았다.)
// 구간을 위로 늘리고, BPI만으로는 안 잡히는 S 편중을 인원수 누진으로 따로 깎는다.
const GDCUP_WEIGHT_S3 = [[0,24,1.20],[25,30,1.10],[31,35,1.00],[36,39,0.92],[40,43,0.85],[44,9999,0.78]];
// 2026-09-05 시즌4 재밴딩(오너 확정): 시즌4 티어 기준 개편으로 T0(BPI 10)를 쓰지 않아
// 팀 합산 상단이 43(S+T0×3) → 37(S+T1×3)로 내려간다. 시즌3 표를 그대로 쓰면 시즌3
// 확정 16팀 재환산 기준 14팀 중 10팀이 0~24(×1.20) 한 칸에 몰려 변별력이 죽는다(실측).
// 구간을 ~10점 하향 재밴딩 — 재환산 분포가 1.20×4 / 1.10×1 / 1.00×6 / 0.92×1 / 0.85×1 /
// 0.78×1 로 퍼진다. GDCUP_WEIGHT_S3는 시즌3 아카이브 재현성 보존을 위해 동결.
const GDCUP_WEIGHT_S4 = [[0,14,1.20],[15,20,1.10],[21,25,1.00],[26,29,0.92],[30,33,0.85],[34,9999,0.78]];
// S 2명째부터 1명당 추가 차감. S=13 vs T0=10이 3점 차라 저티어 멤버가 상쇄해버려,
// BPI 구간만으로는 S 2~3명 팀과 평범한 마스터 4인팀이 구분되지 않는다.
const GDCUP_S_PENALTY_S3 = 0.05;
// ── 수동 티어 모드 (2026-08-07 본선, 오너 방침) ────────────────────────────
// 티어 최종 판정을 사람이 한다. 서버가 PUBG 판정으로 tier를 덮어쓰는 경로가 세 곳
// (confirm·edit?verify·reverify) 있고, 셋 다 오너가 손으로 정한 값을 되돌린다.
// 특히 confirm은 "입금확정"이 곧 재판정이라, 확정할수록 판정이 바뀌는 구조였다.
//
// 이 모드에서 "입금확정" = 그 시점 저장값으로 박제. 확정 팀은 어떤 자동 경로도 안 닿는다.
// 기본값 ON — 본선 후 되돌리려면 env로 GDCUP_AUTO_TIER=1 (배포 없이 복귀 가능).
const GDCUP_MANUAL_TIER = process.env.GDCUP_AUTO_TIER !== "1";
const GDCUP_SEASONS = {
  2: { rounds: [3,4,5],       weightTable: GDCUP_WEIGHT_S2, cap: null,                   bonusMode: "legacy_inclusive" },
  3: { rounds: [1,2,3,4,5],   weightTable: GDCUP_WEIGHT_S3, cap: { team: 38, sTier: 1 }, bonusMode: "pre_weight",
       sPenaltyPerExtraS: GDCUP_S_PENALTY_S3,   // S 2명째부터 1명당 차감 (cap 은 권장값으로만 남는다)
       streak: { top4: 2, chicken: 4 } },   // 연속 Top4 +2 · 연속 치킨 +4(대체) — BPI 곱하기 전 라운드 점수에 합산
  // 시즌4 확정(2026-09-05 오너): 티어 기준 개편 — S=서바이버 유지 or 5,000점 1회(36시즌~) ·
  // 마스터 이상은 평딜(400+/300~399/300미만 = T1/T2/T3) · 다이아=T4 · 다이아 미만=T5 · T0 미사용.
  // 판정은 수동 모드(GDCUP_MANUAL_TIER) 오너 운영 — 서버 suggestBPI/TIERS는 시즌4 판정에 안 쓰인다.
  // cap 38→34 하향 + weightTable 재밴딩(위 GDCUP_WEIGHT_S4 주석 참조).
  // bpi = BPI 산정 기준(대회 9/12가 PUBG 43시즌 3일차라 새 시즌 전적이 사실상 없다 —
  // 2026-09-08 시점 42시즌 최종 전적으로 고정, 관제탑 8/25 시즌 정정).
  4: { rounds: [1,2,3,4,5],   weightTable: GDCUP_WEIGHT_S4, cap: { team: 34, sTier: 1 }, bonusMode: "pre_weight",
       sPenaltyPerExtraS: GDCUP_S_PENALTY_S3,
       streak: { top4: 2, chicken: 4 },
       bpi: { asOf: "2026-09-08", season: 42 } },
};
function gdSeasonRules(season) { return GDCUP_SEASONS[season] || GDCUP_SEASONS[GDCUP_CURRENT_SEASON]; }
function gdcupRounds(season) { return gdSeasonRules(season).rounds; }
// 서버측 가중치 — 시즌 룰셋의 표 사용(경계 정수 이상/이하). season 미지정=현 시즌.
// sCount: 팀 내 S등급 인원. 2명째부터 시즌 룰셋의 sPenaltyPerExtraS 만큼 추가 차감한다.
// 생략하면 차감 0 — 시즌2 등 누진이 없는 시즌과 sCount를 모르는 호출부의 동작이 종전과 같다.
function gdcupWeight(bpi, season, sCount) {
  const rules = gdSeasonRules(season);
  let w = 1.0;
  for (const [lo, hi, m] of rules.weightTable) { if (bpi >= lo && bpi <= hi) { w = m; break; } }
  const per = rules.sPenaltyPerExtraS || 0;
  const extra = Math.max(0, (Number(sCount) || 0) - 1);
  // 소수 오차가 weight 컬럼(numeric)에 그대로 들어가면 표시가 지저분해진다 — 2자리로 끊는다.
  return Math.max(0, Math.round((w - per * extra) * 100) / 100);
}
const GD_BPI = GDCUP_BPI_SCALE;                       // 정본 스케일 참조(S=13·T0=10…). 하드코딩 중복 제거.
// T0 팀장 +1 은 2026-08-07 폐지(오너 결정) — 슬롯 순서가 BPI를 바꾸지 않는다.
// 폐지 전에는 1번 슬롯이 T0인 팀만 +1이라, 같은 4인이라도 배열 순서에 따라 값이 흔들렸다.
function gdcupBpi(members) {
  let sum = 0;
  (members || []).forEach(function (m) {
    sum += GD_BPI[m && m.tier] || 0;
  });
  return sum;
}
// 권장 초과 사유를 사람이 읽는 한 줄로. 신청 응답·운영진 웹훅이 같은 문구를 쓴다.
function capWarnText(r) {
  if (r.code === "bpi_cap_exceeded") return `팀 합산 BPI ${r.teamBpi} — 권장 ${r.cap} 대비 +${r.over}`;
  if (r.code === "s_tier_limit") return `S급 ${r.count}명 — 권장 팀당 ${r.max}명`;
  return r.code;
}
// 팀 구성 검증 (시즌 룰셋 cap 기준). 서버측 gdcupBpi가 정본 — 클라 전송 bpi 무시.
function validateTeamComposition(members, season) {
  const rules = gdSeasonRules(season);
  const teamBpi = gdcupBpi(members);
  const sCount = (members || []).filter((m) => m && m.tier === "S").length;
  const reasons = [];
  if (rules.cap) {
    if (teamBpi > rules.cap.team) reasons.push({ code: "bpi_cap_exceeded", teamBpi, cap: rules.cap.team, over: teamBpi - rules.cap.team });
    if (sCount > rules.cap.sTier) reasons.push({ code: "s_tier_limit", count: sCount, max: rules.cap.sTier });
  }
  return { ok: reasons.length === 0, teamBpi, sCount, reasons };
}
// ── G드컵 룰 메타 (공개) ──
// 가중치표·BPI 스케일·cap을 프론트가 하드코딩하지 않고 여기서 받아간다.
// 시즌3 사고 재발 방지: 표가 server.js와 gdcup-s3.html 양쪽에 있어 어긋났었다.
// 이 엔드포인트가 단일 정본 — 프론트는 절대 자체 표를 두지 말 것.
app.get("/api/gdcup-meta", async (req, res) => {
  const season = gdSeason(req.query.season);
  const rules = gdSeasonRules(season);
  // 선택 가능한 시즌 목록 — 룰셋 정의분 ∪ 실제 신청 데이터의 시즌.
  // 프론트가 시즌을 하드코딩하지 않게 하려는 것. 시즌4가 생기면 프론트 수정 없이 늘어난다.
  let seasons = Object.keys(GDCUP_SEASONS).map(Number).filter(Boolean);
  if (process.env.SUPABASE_URL) {
    try {
      const rows = await sbSelect("gdcup_apps", "select=season");
      rows.forEach((r) => { const n = Number(r.season); if (n && !seasons.includes(n)) seasons.push(n); });
    } catch (e) { console.error("gdcup_meta_seasons", e?.status || "fail"); }   // 실패해도 룰셋 목록으로 응답
  }
  seasons.sort((a, b) => a - b);
  res.setHeader("Cache-Control", "public, max-age=60");
  res.json({
    season,
    currentSeason: GDCUP_CURRENT_SEASON,
    seasons,
    bpiScale: GDCUP_BPI_SCALE,                 // { S:13, T0:10, ... }
    tierOrder: GDCUP_TIER_ORDER,               // 낮음→높음
    // 평딜 경계 — 프론트가 표·폴백 판정을 하드코딩하지 않도록 여기서 내려준다.
    // (bpiScale만 내려주던 동안 gdcup-s3·gdcup-add가 자체 경계 450/350/200을 들고 있어
    //  서버 판정과 어긋났다. 임계값을 바꿔도 프론트가 자동으로 따라오게 하는 게 목적.)
    tiers: TIERS.map((t, i) => ({
      tier: t.t, label: t.label, min: t.min,
      max: i === 0 ? null : TIERS[i - 1].min - 1,   // TIERS는 min 내림차순
      bpi: GDCUP_BPI_SCALE[t.t],
    })),
    weightTable: rules.weightTable,            // [[lo,hi,mult], ...] 경계 정수 이상/이하
    // S 2명째부터 1명당 추가 차감(2026-08-06 B안). 프론트가 표시용 가중치를 계산할 때
    // 이 값을 빼지 않으면 화면 배율과 서버 저장값이 어긋난다 — 하드코딩 금지.
    sPenaltyPerExtraS: rules.sPenaltyPerExtraS || 0,
    cap: rules.cap,                            // { team, sTier } · 권장값. 초과해도 접수된다(2026-08-06)
    rounds: rules.rounds,
    // BPI 산정 기준 시점(시즌4~). 신청 폼·규정·오버레이가 이 값을 렌더한다 — 프론트에
    // 날짜·시즌을 하드코딩하지 말 것(구 표 ×1.0 사고와 같은 갈라짐 방지 · 관제탑 8/25).
    bpi: rules.bpi || null,
    // T0 팀장 +1 폐지(2026-08-07). 키는 남겨 두되 null — 프론트가 "있으면 표시"로
    // 분기하고 있어도 조용히 사라지게 하려는 것. 시즌2 기록은 구 규칙으로 동결된다.
    leaderBonus: null,
    applyDeadline: GDCUP_APPLY_DEADLINE,
    applyOpen: gdcupApplyOpen(),
  });
});

// ── 신청 마감 (KST). 마감 후에는 팀장 자가수정 불가 — 관리자만 수정. ──
const GDCUP_APPLY_DEADLINE = process.env.GDCUP_APPLY_DEADLINE || "2026-08-07T11:00:00Z"; // 8/7(금) 20:00 KST
function gdcupApplyOpen() { return Date.now() < Date.parse(GDCUP_APPLY_DEADLINE); }

// ── 등록계 대조: 각 멤버 인게임 닉이 clan_registry에 있는지 (차단 안 함 · 경고만) ──
// 등록계는 상시 접수(마감 없음)라 미등록자가 상존하므로 verified 플래그와 경고만 돌려준다.
async function matchClanRegistry(members) {
  if (!process.env.SUPABASE_URL) return { verified: members.map(() => null), warnings: [] };
  try {
    const rows = await sbSelect("clan_registry", `select=pubg_name&season=eq.${PUBG_CUR_SEASON_NUM}`);
    const known = new Set(rows.map((r) => String(r.pubg_name || "").trim().toLowerCase()));
    const verified = members.map((m) => known.has(String(m.ign || "").trim().toLowerCase()));
    const warnings = members
      .map((m, i) => (verified[i] ? null : `${m.ign || "(닉 미입력)"}님은 등록계 미등록 상태입니다`))
      .filter(Boolean);
    return { verified, warnings };
  } catch (e) {
    console.error("gdcup_registry_match", e?.status || "");   // 본문 로그 금지(민감정보 혼입 방지)
    return { verified: members.map(() => null), warnings: [] };
  }
}

// ── G드컵 관리자 조회 (staff-panel용, JWT) ──
// 팀 목록은 staff, 계좌(민감)는 owner 전용. gdcupAdmin(x-admin-key)과 별개 경로 — 패널은 JWT를 쓴다.
function gdcupOwnerId() { return process.env.MRI_OWNER_ID || ""; }
function gdcupIsOwner(req) {
  const u = getUser(req);
  const oid = gdcupOwnerId();
  return !!(u && oid && u.id === oid);
}

// 신청 팀 목록 + 등록계 검증 상태 (계좌 없음 — staff 이상)
app.get("/api/gdcup-apps", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  if (!process.env.SUPABASE_URL) return res.json({ teams: [] });
  try {
    const season = gdSeason(req.query.season);
    const rows = await sbSelect("gdcup_apps", `select=id,team_name,slogan,members,bpi,weight,status,contact,leader_discord,created_at&status=neq.cancelled&season=eq.${season}&order=created_at.asc`);
    const regRows = await sbSelect("clan_registry", `select=pubg_name&season=eq.${PUBG_CUR_SEASON_NUM}`).catch(() => []);
    const known = new Set(regRows.map((r) => String(r.pubg_name || "").trim().toLowerCase()));
    const teams = rows.map((r) => ({
      id: r.id, team_name: r.team_name, slogan: r.slogan || "",
      bpi: r.bpi, weight: r.weight, status: r.status,
      contact: r.contact || "", leader_discord: r.leader_discord || "",
      created_at: r.created_at,
      members: (Array.isArray(r.members) ? r.members : []).map((m) => ({
        name: m.name || "", ign: m.ign || "", tier: m.tier || "",
        peak: m.peak || "", dmg: m.dmg || "", discord: m.discord || "",
        verified: known.size ? known.has(String(m.ign || "").trim().toLowerCase()) : null,
      })),
    }));
    res.json({ teams, unverified: teams.reduce((n, t2) => n + t2.members.filter((m) => m.verified === false).length, 0) });
  } catch (e) { console.error("gdcup_apps_list", e?.status || "fail"); res.status(500).json({ error: "server_error" }); }
});

// 계좌 조회 — owner 전용
app.get("/api/gdcup-payouts", async (req, res) => {
  if (!gdcupIsOwner(req)) return res.status(403).json({ error: "owner_only" });
  if (!process.env.SUPABASE_URL) return res.json({ payouts: [] });
  try {
    const season = gdSeason(req.query.season);
    // paid_* 3컬럼·ign은 SCHEMA_OPTIONAL — DDL 미실행 배포에서는 명시 select가 400으로
    // 터지므로 구 컬럼셋으로 단계 폴백한다(휴면 기능 패턴). ign은 로스터 교체 시 이탈자
    // 계좌 행을 화면이 식별하는 키다(§F 2026-09-14 — 시즌4에서 3팀 교체 후 계좌가 남았다).
    let rows;
    try {
      rows = await sbSelect("gdcup_payouts", `select=app_id,member_idx,ign,real_name,bank,account_no,holder,paid_at,paid_amount,paid_memo&season=eq.${season}&order=app_id.asc,member_idx.asc`);
    } catch (_) {
      try {
        rows = await sbSelect("gdcup_payouts", `select=app_id,member_idx,real_name,bank,account_no,holder,paid_at,paid_amount,paid_memo&season=eq.${season}&order=app_id.asc,member_idx.asc`);
      } catch (_2) {
        rows = await sbSelect("gdcup_payouts", `select=app_id,member_idx,real_name,bank,account_no,holder&season=eq.${season}&order=app_id.asc,member_idx.asc`);
      }
    }
    res.json({ payouts: rows });
  } catch (e) { console.error("gdcup_payouts", e?.status || "fail"); res.status(500).json({ error: "server_error" }); }
});

// 지급 완료 기록 — owner 전용. 시즌4부터: 입금 후 paid_at·paid_amount·paid_memo를 남긴다
// (시즌5 재발 방지 — 지급 이력이 없어 완료 여부를 채팅 기억에 의존하던 문제).
// paid=false 면 기록 해제(오입력 정정). 계좌·실명 값은 여기서 절대 건드리지 않는다.
app.post("/api/gdcup-payout-paid", async (req, res) => {
  if (!gdcupIsOwner(req)) return res.status(403).json({ error: "owner_only" });
  if (!process.env.SUPABASE_URL) return res.status(503).json({ error: "no_db" });
  try {
    const b = req.body || {};
    const appId = Number(b.app_id), idx = Number(b.member_idx);
    if (!Number.isFinite(appId) || !Number.isFinite(idx)) return res.status(400).json({ error: "bad_target" });
    const paid = b.paid !== false;
    const patch = paid
      ? { paid_at: new Date().toISOString(),
          paid_amount: Number.isFinite(Number(b.amount)) ? Math.round(Number(b.amount)) : null,
          paid_memo: String(b.memo || "").slice(0, 120) || null }
      : { paid_at: null, paid_amount: null, paid_memo: null };
    const rows = await sbPatch("gdcup_payouts", `app_id=eq.${appId}&member_idx=eq.${idx}`, patch);
    if (!rows || !rows.length) return res.status(404).json({ error: "payout_not_found" });
    res.json({ ok: true, paid, row: { app_id: appId, member_idx: idx, paid_at: patch.paid_at, paid_amount: patch.paid_amount } });
  } catch (e) {
    // PGRST204 = paid_* 컬럼 부재(DDL 미실행) — 무엇을 해야 하는지 그대로 알린다.
    console.error("gdcup_payout_paid", e?.status || e?.message || "fail");
    res.status(409).json({ error: "ddl_not_applied",
      message: "gdcup_payouts에 paid_at·paid_amount·paid_memo 컬럼이 없어요 — supabase_admin_panel.sql의 해당 DDL을 실행한 뒤 다시 시도해 주세요." });
  }
});

// 상금 정산 CSV — owner 전용. ranks=appId:순위,appId:순위 · prizes=순위:금액,순위:금액
app.get("/api/gdcup-payouts.csv", async (req, res) => {
  if (!gdcupIsOwner(req)) return res.status(403).json({ error: "owner_only" });
  if (!process.env.SUPABASE_URL) return res.status(503).json({ error: "no_db" });
  try {
    const season = gdSeason(req.query.season);
    const rankMap = {};   // app_id → 순위
    String(req.query.ranks || "").split(",").filter(Boolean).forEach((pair) => {
      const [a, r] = pair.split(":"); if (a && r) rankMap[String(a).trim()] = parseInt(r, 10);
    });
    const prizeMap = {};  // 순위 → 금액
    String(req.query.prizes || "").split(",").filter(Boolean).forEach((pair) => {
      const [r, amt] = pair.split(":"); if (r && amt) prizeMap[parseInt(r, 10)] = parseInt(amt, 10);
    });
    const apps = await sbSelect("gdcup_apps", `select=id,team_name,members&season=eq.${season}&status=neq.cancelled`);
    const pays = await sbSelect("gdcup_payouts", `select=app_id,member_idx,real_name,bank,account_no,holder&season=eq.${season}`);
    // 줄의 기준은 **신청 멤버**다(계좌 행이 아니라). 계좌 행 기준으로 돌리면 계좌 미등록 팀이
    // CSV에서 통째로 사라지는데, 에러가 없어서 완성된 파일로 보인다. 실제로 시즌3 13팀 중
    // 6팀이 계좌 0건(admin·직접등록분)이라 그대로 뽑으면 절반이 조용히 빠진다.
    // → 멤버를 다 깔고 계좌를 왼쪽조인해서, 미등록은 빈 칸 + 비고로 눈에 보이게 한다.
    const payByKey = {};
    pays.forEach((p) => { payByKey[`${p.app_id}:${p.member_idx}`] = p; });
    const wantedApps = Object.keys(rankMap).length
      ? apps.filter((a) => rankMap[String(a.id)] != null) : apps.slice();
    wantedApps.sort((a, b) => (rankMap[String(a.id)] || 99) - (rankMap[String(b.id)] || 99) || a.id - b.id);
    const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    const lines = ["순위,팀명,인게임닉,실명,은행,계좌번호,예금주,지급액,비고"];
    let missing = 0;
    wantedApps.forEach((app) => {
      const members = Array.isArray(app.members) ? app.members : [];
      const rank = rankMap[String(app.id)] ?? "";
      // 4 고정 분할이었는데, 멤버가 3명인 팀이 입상하면 상금의 75%만 나온다.
      // 실제 인원으로 나눈다(나머지는 버림 — 정산은 오너가 최종 확인한다).
      const per = rank !== "" && prizeMap[rank] != null && members.length
        ? Math.floor(prizeMap[rank] / members.length) : "";
      members.forEach((mem, i) => {
        const p = payByKey[`${app.id}:${i}`] || {};
        const noAccount = !(p.bank || p.account_no || p.holder);
        if (noAccount) missing += 1;
        lines.push([rank, app.team_name, mem && mem.ign, p.real_name, p.bank, p.account_no, p.holder, per,
                    noAccount ? "계좌 미등록 — 수기 입력 필요" : ""].map(esc).join(","));
      });
    });
    if (missing) lines.push(esc(`※ 계좌 미등록 ${missing}명 — 위 "비고" 열 확인 후 입금 전 채울 것`));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="gdcup-s${season}-payouts.csv"`);
    res.setHeader("Cache-Control", "no-store");
    res.send("\uFEFF" + lines.join("\n"));   // BOM — 엑셀 한글 깨짐 방지
  } catch (e) { console.error("gdcup_payouts_csv", e?.status || "fail"); res.status(500).json({ error: "server_error" }); }
});

app.post("/api/gdcup-apply", async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
    if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
    const b = req.body || {};
    const clip = (v, n) => String(v || "").slice(0, n);
    const teamName = clip(b.team_name, 40);
    if (!teamName) return res.status(400).json({ error: "no_team_name" });
    const season = gdSeason(b.season);
    const rawMembers = Array.isArray(b.members) ? b.members.slice(0, 4) : [];
    // 공개 저장분(gdcup_apps.members) — 계좌·실명 제외. 민감정보는 gdcup_payouts로 분리.
    const members = rawMembers.map(m => ({ name: clip(m.name, 30), ign: clip(m.ign, 40), tier: clip(m.tier, 4), peak: clip(m.peak, 10), dmg: clip(m.dmg, 6), discord: clip(m.discord, 40) }));
    // 지급 정보(별도 테이블 · owner 전용 조회). ign을 함께 저장해 로스터 교체 후에도
    // 이 계좌가 누구 것이었는지 남긴다(§F — member_idx만으론 교체 시 어긋난다).
    const payouts = rawMembers.map((m, i) => ({ member_idx: i, ign: clip(m.ign, 40) || null, real_name: clip(m.real_name, 30), bank: clip(m.bank, 20), account_no: clip(m.account_no || m.account, 30), holder: clip(m.holder, 20) }));
    // 서버측 검증·재계산이 정본 — 클라 전송 bpi/weight는 무시. 상한/S급 위반 시 사유 배열 반환.
    // 상한은 강제가 아니라 권장이다(2026-08-06 오너 방침). 초과해도 접수하고 경고만 돌려준다.
    // 종전엔 400으로 막았는데, 마감 직전 솔로·팀 신청이 몰리는 구간에서 접수 자체가 끊겼다.
    // 밸런스는 두 겹으로 잡힌다 — ① 가중치표가 39+ 구간(×0.85)을 이미 갖고 있어 초과 팀은
    // 점수에서 자동 페널티를 받고, ② 운영진이 확정 전에 팀 구성을 조율한다.
    const validation = validateTeamComposition(members, season);
    const capWarnings = validation.ok ? [] : validation.reasons;
    const bpi = validation.teamBpi;
    const weight = gdcupWeight(bpi, season, validation.sCount);
    const contact = clip(b.contact, 60);
    const leaderDiscord = clip(b.leader_discord, 40);
    const registry = await matchClanRegistry(members);
    let count = null;
    let appId = null;
    let updated = false;
    if (process.env.SUPABASE_URL) {
      try {
        const row = { team_name: teamName, slogan: clip(b.slogan, 60), members, bpi, weight, contact, ip, season, leader_discord: leaderDiscord || null };
        // 팀장 디코ID로 재접근 시 수정(마감 전까지). 마감 후에는 신규 접수만 막고 기존 건은 관리자 수정.
        let prev = null;
        if (leaderDiscord) {
          prev = (await sbSelect("gdcup_apps", `select=id&season=eq.${season}&status=neq.cancelled&leader_discord=eq.${encodeURIComponent(leaderDiscord)}&limit=1`))[0] || null;
        }
        if (prev && !gdcupApplyOpen()) return res.status(403).json({ error: "apply_closed", message: "신청 마감됐어요. 수정은 운영진에게 문의해주세요." });
        if (prev) {
          await sbPatch("gdcup_apps", `id=eq.${prev.id}`, row);
          appId = prev.id; updated = true;
        } else {
          // 팀장 디코ID로 기존 건이 안 걸렸는데 같은 닉이 이미 유효한 팀의 팀장으로 올라가 있으면
          // 중복 접수다 — 디코ID를 다르게 적어 두 번 넣으면 종전엔 그대로 두 행이 됐다.
          const leaderIgn = String((members[0] || {}).ign || "").trim().toLowerCase();
          if (leaderIgn) {
            const seen = await sbSelect("gdcup_apps", `select=id,members&season=eq.${season}&status=neq.cancelled`);
            const dup = (seen || []).some(function (r) {
              const m0 = Array.isArray(r.members) ? (r.members[0] || {}) : {};
              return String(m0.ign || "").trim().toLowerCase() === leaderIgn;
            });
            if (dup) return res.status(409).json({ error: "already_applied" });
          }
          const ins = await sbInsert("gdcup_apps", row);
          appId = ins?.id ?? null;
        }
        // 지급 정보 저장 — 계좌를 하나라도 입력한 멤버만 (app_id,member_idx) upsert
        if (appId != null) {
          const filled = payouts.filter((p) => p.bank || p.account_no || p.holder || p.real_name)
            .map((p) => ({ ...p, app_id: appId, season }));
          if (filled.length) {
            try { await sbUpsert("gdcup_payouts", filled, "app_id,member_idx"); }
            catch (_) {
              // ign 컬럼 DDL 미실행 배포 — 컬럼 하나 때문에 접수가 막히면 안 된다. ign만 빼고 재시도.
              await sbUpsert("gdcup_payouts", filled.map(({ ign, ...rest }) => rest), "app_id,member_idx");
            }
          }
        }
        const rows = await sbSelect("gdcup_apps", `select=id&status=neq.cancelled&season=eq.${season}`);
        count = rows.length;
      } catch (e) { console.error("gdcup_sb", e?.status || e?.table || "fail"); }   // 본문 로그 금지 — 계좌·실명 혼입 방지
    }
    const WEBHOOK = process.env.GDCUP_APPLY_WEBHOOK;
    const PING = process.env.GDCUP_PING || "";
    if (WEBHOOK) {
      const kn = isKillnaegi(season);   // 킬내기: 슬로건 칸 = 폼이 채운 신청 정보(플랫폼·방송동의·클랜원) · 티어/BPI/상한 없음
      // "최고 X/Y딜"이 판정 근거처럼 읽혀 오판정 의심을 부른 사고가 있었다(Ez_time-).
      // 신청 시점엔 서버 검증 전이라 근거가 아예 없다 — 자기신고값임을 문구로 못박는다.
      const mlines = members.map((m, i) => (i === 0 ? "[팀장] " : "[팀원" + (i + 1) + "] ") + m.name + " (" + m.ign + ")" + (kn ? "" : " · " + m.tier + (m.peak ? " · 신고 " + m.peak + "/" + (m.dmg || "?") + "딜" : ""))).join("\n");
      const embed = {
        title: (kn ? KILLNAEGI_LABEL : "G드컵 시즌" + season) + " 팀 신청 - " + teamName,
        color: 0xf5c518,
        fields: [
          { name: kn ? "신청 정보" : "슬로건", value: clip(b.slogan, 60) || "-", inline: false },
          { name: "멤버", value: mlines || "-", inline: false },
          ...(kn ? [] : [{ name: "팀 BPI", value: bpi != null ? (bpi + (weight != null ? (" (가중치 x" + weight + ")") : "")) : "-", inline: true }]),
          { name: "연락처", value: contact || "-", inline: true },
          // 권장 초과분은 운영진 채널에 즉시 띄운다 — 접수는 되지만 조율 대상이라는 신호.
          // 이게 없으면 초과 팀이 조용히 들어와 확정 단계에서야 드러난다.
          ...(!kn && capWarnings.length ? [{ name: "⚠ 권장 초과", value: capWarnings.map(capWarnText).join("\n"), inline: false }] : []),
        ],
        footer: { text: count != null ? ("현재 " + count + "팀 신청") : "" },
        timestamp: new Date().toISOString(),
      };
      try {
        const wr = await fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: (PING ? PING + " " : "") + "새 팀 신청이 들어왔어요!", embeds: [embed] }) });
        if (!wr.ok) console.error("gdcup_webhook", wr.status);
      } catch (e) { console.error("gdcup_webhook", e.message); }
    }
    // 참가팀명단 채널 공개 카드 (연락처·계좌 제외)
    const LISTWH = process.env.GDCUP_LIST_WEBHOOK;
    if (LISTWH) {
      const plines = members.map((m, i) => (i === 0 ? "👑 " : "") + (m.ign || "-") + (m.tier ? (" (" + m.tier + ")") : "")).join(" · ");
      const recruitLine = (members.length > 0 && members.length < 4) ? ("\n🔍 **용병 " + (4 - members.length) + "명 모집중!** 솔로 신청하면 합류 가능") : "";
      const pembed = {
        title: "🎮 " + teamName,
        color: 0xf5c518,
        description: (clip(b.slogan, 60) ? ("\"" + clip(b.slogan, 60) + "\"\n") : "") + (plines || "") + recruitLine,
        ...(isKillnaegi(season) ? {} : { fields: [{ name: "팀 BPI", value: bpi != null ? String(bpi) : "-", inline: true }] }),
        footer: { text: count != null ? ("현재 " + count + "팀 신청 중") : "" },
        timestamp: new Date().toISOString(),
      };
      try { await fetch(LISTWH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "📋 새 팀이 합류했어요!", embeds: [pembed] }) }); } catch (e) { console.error("gdcup_list_webhook", e.message); }
    }
    // capWarnings는 등록계 경고(registry.warnings)와 성격이 달라 따로 담는다 —
    // 프론트가 "접수됨 + 조율 대상"으로 구분해 안내할 수 있어야 한다.
    res.json({ ok: true, teams: count, app_id: appId, updated,
      verified: registry.verified, warnings: registry.warnings,
      capWarnings: capWarnings.map(capWarnText), capOk: capWarnings.length === 0 });
  } catch (e) { console.error("gdcup_apply_error", e?.status || "unhandled"); res.status(500).json({ error: "server_error" }); }   // 스택·본문 로그 금지
});

// G드컵: 기존 팀에 팀원 추가신청 (멤버 append + BPI 재계산 + 디코 알림)
app.post("/api/gdcup-add-member", async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
    if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
    if (!process.env.SUPABASE_URL) return res.status(503).json({ error: "db_disabled" });
    const b = req.body || {};
    const clip = (v, n) => String(v || "").slice(0, n);
    const teamName = clip(b.team_name, 40);
    const leader = clip(b.leader, 40).trim().toLowerCase();
    if (!teamName) return res.status(400).json({ error: "no_team_name" });
    const adds = (Array.isArray(b.members) ? b.members : [])
      .map(m => ({ name: clip(m.name, 30), ign: clip(m.ign, 40), tier: clip(m.tier, 4), peak: clip(m.peak, 10), dmg: clip(m.dmg, 6), bank: clip(m.bank, 20), account: clip(m.account, 30), holder: clip(m.holder, 20) }))
      .filter(m => m.ign && m.tier && GD_BPI[m.tier] != null);
    if (adds.length === 0) return res.status(400).json({ error: "no_members" });

    // 팀 조회
    const rows = await sbSelect("gdcup_apps", `select=id,team_name,members,bpi,weight,status,season&team_name=eq.${encodeURIComponent(teamName)}&status=neq.cancelled&order=created_at.asc`);
    if (!rows || rows.length === 0) return res.status(404).json({ error: "team_not_found" });
    const team = rows[0];
    const existing = Array.isArray(team.members) ? team.members : [];

    // 본인 확인: 입력 닉이 기존 멤버(닉 or 이름)와 일치해야 함
    const known = existing.some(m => [m && m.ign, m && m.name].filter(Boolean)
      .some(x => String(x).trim().toLowerCase() === leader));
    if (!leader || !known) return res.status(403).json({ error: "verify_failed" });

    // 4인 초과 차단
    if (existing.length + adds.length > 4) {
      return res.status(409).json({ error: "over_capacity", current: existing.length, room: Math.max(0, 4 - existing.length) });
    }

    const members = existing.concat(adds).slice(0, 4);
    const teamSeason = gdSeason(team.season);
    // 상한은 권장이다(2026-08-06 오너 방침) — 초과해도 합류시키고 경고만 돌려준다.
    // 이 경로가 실질적으로 가장 자주 막혔다: 솔로 신청자가 팀에 합류할 때 합산이 넘으면
    // 422로 튕겨 나갔고, 신청자 입장에선 원인이 보이지 않았다.
    const validation = validateTeamComposition(members, teamSeason);
    const capWarnings = validation.ok ? [] : validation.reasons;
    const bpi = validation.teamBpi;
    const weight = gdcupWeight(bpi, teamSeason, validation.sCount);
    await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(team.id)}`, { members, bpi, weight });

    const PING = process.env.GDCUP_PING || "";
    const addLines = adds.map(m => "+ " + (m.name ? m.name + " " : "") + "(" + m.ign + ") · " + m.tier + (m.peak ? " · 신고 " + m.peak + "/" + (m.dmg || "?") + "딜" : "")).join("\n");
    const WEBHOOK = process.env.GDCUP_APPLY_WEBHOOK;
    if (WEBHOOK) {
      const embed = {
        title: "➕ 팀원 추가 - " + teamName,
        color: 0x10b981,
        fields: [
          { name: "추가된 멤버", value: addLines || "-", inline: false },
          { name: "현재 인원", value: members.length + "명", inline: true },
          ...(isKillnaegi(teamSeason) ? [] : [{ name: "팀 BPI", value: bpi + " (가중치 x" + weight + ")", inline: true }]),
        ],
        timestamp: new Date().toISOString(),
      };
      try { await fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: (PING ? PING + " " : "") + "팀원 추가신청이 들어왔어요!", embeds: [embed] }) }); } catch (e) { console.error("gdcup_add_webhook", e.message); }
    }
    const LISTWH = process.env.GDCUP_LIST_WEBHOOK;
    if (LISTWH) {
      const plines = members.map((m, i) => (i === 0 ? "👑 " : "") + (m.ign || "-") + (m.tier ? (" (" + m.tier + ")") : "")).join(" · ");
      const recruitLine = (members.length > 0 && members.length < 4) ? ("\n🔍 **용병 " + (4 - members.length) + "명 모집중!**") : "\n✅ 4인 완성!";
      const pembed = {
        title: "🎮 " + teamName + " (팀원 추가)",
        color: 0x10b981,
        description: plines + recruitLine,
        ...(isKillnaegi(teamSeason) ? {} : { fields: [{ name: "팀 BPI", value: String(bpi), inline: true }] }),
        timestamp: new Date().toISOString(),
      };
      try { await fetch(LISTWH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "➕ 팀원이 추가됐어요!", embeds: [pembed] }) }); } catch (e) { console.error("gdcup_add_list_webhook", e.message); }
    }
    res.json({ ok: true, team_name: teamName, count: members.length, bpi, weight,
      capWarnings: capWarnings.map(capWarnText), capOk: capWarnings.length === 0 });
  } catch (e) { console.error("gdcup_add_member_error", e); res.status(500).json({ error: "server_error" }); }
});

// G드컵 참가팀 공개 명단 (개인정보·계좌 제외: 팀명/슬로건/닉/티어/BPI/확정여부만)
// #123: ?confirmedOnly=1|true 일 때 status=eq.confirmed 로 필터(기본 동작은 status=neq.cancelled 유지)
app.get("/api/gdcup-list", async (req, res) => {
  try {
    if (!process.env.SUPABASE_URL) return res.json({ teams: [], target: 16 });
    const season = gdSeason(req.query.season);
    const rows = await sbSelect("gdcup_apps", gdcupHelpers.gdcupListQuery(season, req.query.confirmedOnly));
    const teams = rows.map(r => ({
      team_name: r.team_name,
      slogan: r.slogan || "",
      bpi: r.bpi,
      weight: r.weight,
      status: r.status,
      members: Array.isArray(r.members) ? r.members.map(m => ({ ign: m.ign || "", tier: m.tier || "" })) : [],
    }));
    res.json({ teams, target: 16 });
  } catch (e) { res.json({ teams: [], target: 16 }); }
});

// ===== G드컵 본매치 점수 집계 (시즌 인지형) =====
// 테이블 gdcup_scores(season int, round int, team_name text, placement int, team_kills int,
//   player_kills jsonb [{ign,kills}], updated_at) UNIQUE(season,round,team_name)  ← 유니크 마이그레이션(DDL) 필요
function gdcupPlacementPts(p){ const T={1:10,2:6,3:5,4:4,5:3,6:2,7:1,8:1}; return T[Number(p)] || 0; } // 9위↓ 0
// reserves·roster_log·status 는 match-pull 의 미귀속 판정에만 쓴다. 기존 호출부는
// weight·members 만 읽으므로 필드를 늘려도 영향이 없다.
async function gdcupTeamsMap(season){
  const sf = (season!=null) ? `&season=eq.${season}` : "";
  const rows = await sbSelect("gdcup_apps",`select=team_name,members,weight,bpi,status,reserves,roster_log${sf}&status=neq.cancelled`);
  const map = {};
  (rows||[]).forEach(t=>{ map[t.team_name] = {
    weight: (t.weight!=null ? Number(t.weight) : 1),
    members: Array.isArray(t.members)?t.members:[],
    reserves: Array.isArray(t.reserves)?t.reserves:[],
    rosterLog: Array.isArray(t.roster_log)?t.roster_log:[],
    status: t.status || "",
  }; });
  return map;
}

// [관리자] 점수 입력/수정 — 팀 1개의 1라운드
app.post("/api/gdcup-score", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.SUPABASE_URL) return res.status(503).json({error:"db_disabled"});
    const b = req.body||{};
    const season = gdSeason(b.season);
    const round = Number(b.round);
    const team_name = String(b.team_name||"").slice(0,40);
    if(!team_name || !gdcupRounds(season).includes(round)) return res.status(400).json({error:"bad_input"});
    const placement = (b.placement!=null && b.placement!=="") ? Number(b.placement) : null;
    const players = Array.isArray(b.players)
      ? b.players.map(p=>({ ign:String(p.ign||"").slice(0,40), kills:Math.max(0,Number(p.kills)||0) })).filter(p=>p.ign)
      : [];
    // 선수별 입력이 있으면 그 합이 팀킬(진실), 없으면 직접입력 팀킬
    let team_kills;
    if(players.length>0) team_kills = players.reduce((s,p)=>s+(p.kills||0),0);
    else team_kills = (b.team_kills!=null && b.team_kills!=="") ? Math.max(0,Number(b.team_kills)||0) : 0;
    const row = { season, round, team_name, placement, team_kills, player_kills: players, updated_at: new Date().toISOString() };
    await sbUpsert("gdcup_scores", row, "season,round,team_name");
    res.json({ ok:true, saved:{ season, team_name, round, placement, team_kills, players: players.length } });
  }catch(e){ console.error("gdcup_score_save", e); res.status(500).json({error:"server_error"}); }
});

// [관리자] 입력 원본 로드 (입력페이지 복원용)
app.get("/api/gdcup-round-scores", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.SUPABASE_URL) return res.json({scores:[]});
    const season = gdSeason(req.query.season);
    const rf = req.query.round ? "&round=eq."+Number(req.query.round) : "";
    const rows = await sbSelect("gdcup_scores", `select=season,round,team_name,placement,team_kills,player_kills,updated_at&season=eq.${season}${rf}&order=round.asc`);
    res.json({ scores: rows||[], season });
  }catch(e){ console.error("gdcup_round_scores", e); res.status(500).json({error:"server_error"}); }
});

// [공개] 팀 누적 순위 (?season 기본 현시즌)
// 시즌3(post_weight/B안): 총점 = Σ round(기본점수_r × weight) + Σ 보너스_r (보너스는 weight 미적용 정수 가산)
// 시즌2(legacy_inclusive, 동결): 총점 = round( (Σ기본점수 + Σ보너스) × weight )
// 연속보너스: 인접 라운드 both 기록 · prev≤4&cur≤4 → +2 / prev=1&cur=1 → +5(중복 시 5만) · null(불참)=리셋
// 순위 계산 = 순수 함수. /api/gdcup-scores와 라이브 보드가 **같은 함수**를 쓴다.
// 라이브 보드용으로 식을 복제하면 반드시 어긋난다(가중치표 복제로 이미 한 번 사고가 났다).
// rows는 gdcup_scores 형태 — 라이브 보드는 여기에 현재 라운드 가상 행을 얹어 넘긴다.
function gdcupComputeStandings(rows, teams, season){
  {
    const rules = gdSeasonRules(season);
    const rounds = rules.rounds;
    const agg={}; let lastRound=0;
    (rows||[]).forEach(r=>{
      if(!rounds.includes(Number(r.round))) return;
      lastRound=Math.max(lastRound, Number(r.round));
      const name=r.team_name;
      const tk = (r.team_kills!=null) ? Number(r.team_kills) : ((r.player_kills||[]).reduce((s,p)=>s+(p.kills||0),0));
      if(!agg[name]) agg[name]={ baseByRound:{}, place:{}, kills:0, bonus:0 };
      agg[name].baseByRound[Number(r.round)] = gdcupPlacementPts(r.placement) + tk;   // 기본점수_r = 순위점 + 팀킬
      agg[name].kills += tk;
      agg[name].place[Number(r.round)] = (r.placement!=null && r.placement!=="") ? Number(r.placement) : null;
    });
    // 연속 보너스 (인접 라운드 스캔, 라운드 순서 기준 — 입력 순서 아님)
    // 시즌3(pre_weight): 보너스를 발생 라운드의 기본점수에 합산 → 순위점·킬점과 동일하게
    // ×BPI 대상이 된다. 라운드별 귀속(bonusByRound)은 점수판 뱃지·검산용으로 응답에 포함.
    const streak = rules.streak || { top4: 2, chicken: 5 };   // 시즌2 legacy 기본값 유지
    Object.keys(agg).forEach(name=>{
      const pl = agg[name].place;
      agg[name].bonusByRound = {};
      for(let i=1;i<rounds.length;i++){
        const r = rounds[i];
        const prev = pl[rounds[i-1]], cur = pl[r];
        if(prev==null || cur==null) continue;           // 기록 없음(불참) = 스트릭 끊김
        let bn = 0;
        if(prev===1 && cur===1) bn = streak.chicken;    // 연속 치킨 (+2 대체, 중복 아님)
        else if(prev<=4 && cur<=4) bn = streak.top4;    // 연속 Top4
        if(bn){
          agg[name].bonus += bn;
          agg[name].bonusByRound[r] = bn;
          if(rules.bonusMode === "pre_weight")
            agg[name].baseByRound[r] = (agg[name].baseByRound[r] || 0) + bn;  // BPI 곱하기 전 합산
        }
      }
    });
    const standings = Object.keys(agg).map(name=>{
      const w = teams[name] ? teams[name].weight : 1;
      const a = agg[name];
      let points;
      if(rules.bonusMode === "pre_weight"){
        // 보너스는 위에서 baseByRound에 이미 합산됨 — 라운드별 ×weight 반올림만
        points = Object.values(a.baseByRound).reduce((s,v)=>s+Math.round(v*w),0);
      } else if(rules.bonusMode === "post_weight"){
        const weighted = Object.values(a.baseByRound).reduce((s,v)=>s+Math.round(v*w),0);  // 라운드별 반올림
        points = weighted + a.bonus;                    // 보너스는 정수 가산(weight 미적용)
      } else {
        const baseSum = Object.values(a.baseByRound).reduce((s,v)=>s+v,0);
        points = Math.round((baseSum + a.bonus) * w);   // legacy: 보너스 포함해 ×weight
      }
      return { name, weight:w, points, kills:a.kills, bonus:a.bonus, bonusByRound:a.bonusByRound||{} };
    }).sort((a,b)=> b.points-a.points || b.kills-a.kills);
    return { standings, lastRound };
  }
}

app.get("/api/gdcup-scores", async (req,res)=>{
  try{
    if(!process.env.SUPABASE_URL) return res.json({standings:[], lastRound:0, season:GDCUP_CURRENT_SEASON});
    const season = gdSeason(req.query.season);
    const teams = await gdcupTeamsMap(season);
    let rows=[]; try{ rows = await sbSelect("gdcup_scores",`select=round,team_name,placement,team_kills,player_kills&season=eq.${season}&order=round.asc`); }catch(_){ rows=[]; }
    const { standings, lastRound } = gdcupComputeStandings(rows, teams, season);
    res.json({ standings, lastRound, season });
  }catch(e){ console.error("gdcup_scores", e); res.json({standings:[], lastRound:0, season:GDCUP_CURRENT_SEASON}); }
});


// ═══ 시청자 토토 (2026-08-07 신설) ═══════════════════════════════════
// 방송 시청자가 로그인 없이 FINAL 치킨팀을 픽하는 경품 이벤트.
// 설계 조건: 죽어도 본선에 영향이 없어야 한다 —
//   · 전용 테이블(gdcup_toto)만 쓴다. gdcup_apps·gdcup_scores를 읽지도 쓰지도 않는다.
//   · 팀 목록은 프론트가 기존 공개 라우트(/api/gdcup-list)에서 받는다. 여기서 조인하지 않는다.
//   · 테이블이 없거나(DDL 미실행) DB가 죽어도 이 라우트만 실패하고 채점 경로는 그대로다.
// 무료 경품이라 부정 방지는 하지 않는다(오너 방침). 같은 닉 재제출 = 덮어쓰기.
const GDCUP_TOTO_DEADLINE = process.env.GDCUP_TOTO_DEADLINE || "2026-08-07T14:15:00Z"; // 23:15 KST
// env 하나로 즉시 닫는다 — 배포 없이 마감을 당길 수 있어야 한다는 요구(#4).
function gdcupTotoOpen() {
  if (String(process.env.GDCUP_TOTO_CLOSED || "") === "1") return false;
  return Date.now() < Date.parse(GDCUP_TOTO_DEADLINE);
}
const totoKey = (s) => String(s || "").trim().toLowerCase();

// [공개] 토토 상태 — 프론트가 마감 여부·마감시각을 여기서 받는다(문구 하드코딩 금지).
app.get("/api/gdcup-toto-status", async (req, res) => {
  const season = gdSeason(req.query.season);
  let count = null;
  try {
    if (process.env.SUPABASE_URL) count = (await sbSelect("gdcup_toto", `select=id&season=eq.${season}`)).length;
  } catch (e) { /* 테이블 미생성 등 — 상태는 내려주되 집계만 비운다 */ }
  res.json({ open: gdcupTotoOpen(), deadline: GDCUP_TOTO_DEADLINE, season, count });
});

// [공개] 픽 제출. 분당 12회 — 오타 정정 재제출을 막지 않을 정도.
app.post("/api/gdcup-toto", limit("gdToto", 12, 60_000), async (req, res) => {
  try {
    if (!process.env.SUPABASE_URL) return res.status(503).json({ error: "db_disabled" });
    if (!gdcupTotoOpen()) return res.status(423).json({ error: "closed", message: "예측 마감됐습니다. 결과는 방송에서 발표합니다!" });
    const b = req.body || {};
    const nickname = String(b.nickname || "").trim().slice(0, 24);
    const pick_team = String(b.pick_team || "").trim().slice(0, 40);
    if (!nickname) return res.status(400).json({ error: "no_nickname", message: "닉네임을 입력해주세요." });
    if (!pick_team) return res.status(400).json({ error: "no_team", message: "팀을 선택해주세요." });
    const season = gdSeason(b.season);
    const row = { season, nickname, nick_key: totoKey(nickname), pick_team,
                  ip: (req.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 45) || null,
                  updated_at: new Date().toISOString() };
    // 같은 닉이면 덮어쓴다. 대소문자 차이는 같은 사람으로 본다(nick_key).
    const saved = await sbUpsert("gdcup_toto", row, "season,nick_key");
    res.json({ ok: true, nickname: saved?.nickname || nickname, pick_team: saved?.pick_team || pick_team });
  } catch (e) {
    console.error("gdcup_toto", e?.message);
    res.status(500).json({ error: "server_error", message: "저장에 실패했습니다. 잠시 후 다시 시도해주세요." });
  }
});

// [운영진] 적중자 목록 — 방송 추첨 발표용. ?team=팀명 주면 그 팀 픽만.
app.get("/api/gdcup-toto-result", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.SUPABASE_URL) return res.json({ picks: [], byTeam: {}, winners: [] });
    const season = gdSeason(req.query.season);
    const rows = await sbSelect("gdcup_toto", `select=nickname,pick_team,updated_at&season=eq.${season}&order=updated_at.asc`);
    const byTeam = {};
    (rows || []).forEach((r) => { (byTeam[r.pick_team] = byTeam[r.pick_team] || []).push(r.nickname); });
    const team = String(req.query.team || "").trim();
    res.json({ total: (rows || []).length, byTeam, winners: team ? (byTeam[team] || []) : [], team: team || null, season });
  } catch (e) { console.error("gdcup_toto_result", e?.message); res.status(500).json({ error: "server_error" }); }
});

// ═══ 라이브 킬 트래커 (2026-08-07 신설) ═══════════════════════════════
// 옵저버가 라운드 중 손으로 세는 **비공식** 카운트. 방송 그림용이고 판정과 무관하다.
// 설계 조건: 정본 무접촉 —
//   · 쓰기는 gdcup_live 전용. gdcup_scores는 **읽기만** 한다(그마저도 보드에서만).
//   · 라운드 리셋은 gdcup_live의 해당 (season, round)만 지운다.
//   · 이 테이블이 없거나 라우트가 죽어도 순위·킬MVP·정산은 그대로 돈다.
// 예상 순위는 gdcupComputeStandings를 **그대로 재사용**한다 — 식을 복제하면 어긋난다.
const GDCUP_LIVE_SEL = "season,round,team_name,kills,wiped,wiped_at,updated_at";

// 전멸 순서 → 확정 순위. 배틀로얄은 탈락 시점의 생존 팀 수로 순위가 확정된다.
// 13팀 중 첫 전멸 = 13위, 그다음 = 12위 … 마지막 1팀만 남으면 그 팀이 1위(치킨).
// 아직 살아 있는 팀은 순위가 안 정해졌으므로 null — 순위점 0으로 계산된다.
function gdcupLivePlacements(liveRows, teamNames){
  const total = teamNames.length;
  const wiped = (liveRows||[]).filter(r=>r.wiped && teamNames.includes(r.team_name))
    .sort((a,b)=>{
      const aw=a.wiped_at||"", bw=b.wiped_at||"";     // 먼저 죽은 팀이 앞
      if(aw!==bw) return aw<bw ? -1 : 1;
      return String(a.team_name).localeCompare(String(b.team_name), "en");
    });
  const out = {};
  wiped.forEach((r,i)=>{ out[r.team_name] = total - i; });   // i=0 → 꼴찌
  const alive = teamNames.filter(n=>!out[n]);
  if(alive.length === 1) out[alive[0]] = 1;                  // 마지막 생존 = 치킨
  return out;
}

// [운영] 라이브 상태 조회
app.get("/api/gdcup-live", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.SUPABASE_URL) return res.json({rows:[]});
    const season = gdSeason(req.query.season);
    const round = Number(req.query.round);
    if(!gdcupRounds(season).includes(round)) return res.status(400).json({error:"bad_round"});
    const rows = await sbSelect("gdcup_live", `select=${GDCUP_LIVE_SEL}&season=eq.${season}&round=eq.${round}`);
    res.json({ rows: rows||[], season, round });
  }catch(e){ console.error("gdcup_live_get", e?.status||"fail"); res.status(500).json({error:"server_error"}); }
});

// [운영] 킬 증감(delta) · 절대값(kills) · 전멸 토글(wiped)
// delta를 서버에서 더하는 이유: 버튼 연타·모바일 재전송에서 클라 절대값을 믿으면
// 뒤늦게 도착한 낮은 값이 최신 카운트를 덮어쓴다.
app.post("/api/gdcup-live", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.SUPABASE_URL) return res.status(503).json({error:"db_disabled"});
    const b = req.body||{};
    const season = gdSeason(b.season);
    const round = Number(b.round);
    const team_name = String(b.team_name||"").slice(0,40);
    if(!team_name || !gdcupRounds(season).includes(round)) return res.status(400).json({error:"bad_input"});
    const cur = (await sbSelect("gdcup_live",
      `select=${GDCUP_LIVE_SEL}&season=eq.${season}&round=eq.${round}&team_name=eq.${encodeURIComponent(team_name)}&limit=1`))[0] || {};
    let kills = Number(cur.kills)||0;
    if(b.kills!=null && b.kills!=="") kills = Math.max(0, Number(b.kills)||0);
    if(b.delta!=null && b.delta!=="") kills = Math.max(0, kills + (Number(b.delta)||0));
    let wiped = cur.wiped === true;
    let wiped_at = cur.wiped_at || null;
    if(b.wiped!=null){
      wiped = b.wiped === true || b.wiped === "true";
      wiped_at = wiped ? (wiped_at || new Date().toISOString()) : null;   // 해제하면 순서에서 빠진다
    }
    const row = { season, round, team_name, kills, wiped, wiped_at, updated_at: new Date().toISOString() };
    await sbUpsert("gdcup_live", row, "season,round,team_name");
    res.json({ ok:true, row });
  }catch(e){ console.error("gdcup_live_post", e?.status||"fail"); res.status(500).json({error:"server_error"}); }
});

// [운영] 라운드 리셋 — gdcup_live의 해당 라운드만. gdcup_scores는 건드리지 않는다.
app.post("/api/gdcup-live-reset", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.SUPABASE_URL) return res.status(503).json({error:"db_disabled"});
    const season = gdSeason(req.body && req.body.season);
    const round = Number(req.body && req.body.round);
    if(!gdcupRounds(season).includes(round)) return res.status(400).json({error:"bad_round"});
    await sbDelete("gdcup_live", `season=eq.${season}&round=eq.${round}`);
    res.json({ ok:true, season, round });
  }catch(e){ console.error("gdcup_live_reset", e?.status||"fail"); res.status(500).json({error:"server_error"}); }
});

// [공개] 방송 보드 — OBS 브라우저 소스는 헤더를 못 붙여서 공개다.
// 내려주는 건 팀명·태그·색·킬·예상순위뿐 — 개인정보·키 없음.
app.get("/api/gdcup-live-board", async (req,res)=>{
  try{
    if(!process.env.SUPABASE_URL) return res.json({teams:[], round:0, live:false});
    const season = gdSeason(req.query.season);
    const round = Number(req.query.round) || 0;
    const teams = await gdcupTeamsMap(season);
    const names = Object.keys(teams);
    let brands=[]; try{ brands = await sbSelect("gdcup_team_brand","select=team_name,color,tag&order=updated_at.desc"); }catch(_){ brands=[]; }
    const B={}; (brands||[]).forEach(b=>{ if(!Object.prototype.hasOwnProperty.call(B,b.team_name)) B[b.team_name]=b; });
    let live=[]; if(round) { try{ live = await sbSelect("gdcup_live", `select=${GDCUP_LIVE_SEL}&season=eq.${season}&round=eq.${round}`); }catch(_){ live=[]; } }
    const liveBy={}; (live||[]).forEach(r=>{ liveBy[r.team_name]=r; });
    const placeBy = gdcupLivePlacements(live, names);
    // 확정분 = gdcup_scores. 진행 중인 라운드가 이미 저장돼 있으면 라이브가 이긴다(중복 방지).
    let scored=[]; try{ scored = await sbSelect("gdcup_scores",`select=round,team_name,placement,team_kills,player_kills&season=eq.${season}&order=round.asc`); }catch(_){ scored=[]; }
    const rows = (scored||[]).filter(r=>Number(r.round)!==round).concat(
      round ? names.map(n=>({ round, team_name:n, placement: placeBy[n]!=null ? placeBy[n] : null,
                              team_kills: Number((liveBy[n]||{}).kills)||0, player_kills: [] })) : []);
    const { standings } = gdcupComputeStandings(rows, teams, season);
    const out = standings.map(s=>({
      name: s.name, tag: (B[s.name]||{}).tag || null, color: (B[s.name]||{}).color || null,
      points: s.points, kills: s.kills, weight: s.weight,
      liveKills: Number((liveBy[s.name]||{}).kills)||0,
      wiped: (liveBy[s.name]||{}).wiped === true,
      livePlace: placeBy[s.name] != null ? placeBy[s.name] : null,
    }));
    res.json({ teams: out, round, season, live: !!round,
               alive: names.length - Object.keys(placeBy).length,
               total: names.length, at: new Date().toISOString() });
  }catch(e){ console.error("gdcup_live_board", e?.status||"fail"); res.json({teams:[], round:0, live:false}); }
});

// [공개] 킬 MVP = 선수별 누적 킬
app.get("/api/gdcup-killmvp", async (req,res)=>{
  try{
    if(!process.env.SUPABASE_URL) return res.json({players:[], lastRound:0, season:GDCUP_CURRENT_SEASON});
    const season = gdSeason(req.query.season);
    const rounds = gdcupRounds(season);
    const teams = await gdcupTeamsMap(season);
    const ignTeam={};
    Object.keys(teams).forEach(tn=> (teams[tn].members||[]).forEach(m=>{ if(m&&m.ign) ignTeam[String(m.ign).trim().toLowerCase()]=tn; }));
    let rows=[]; try{ rows = await sbSelect("gdcup_scores",`select=round,team_name,player_kills&season=eq.${season}&order=round.asc`); }catch(_){ rows=[]; }
    const agg={}; let lastRound=0;
    (rows||[]).forEach(r=>{
      if(!rounds.includes(Number(r.round))) return;
      lastRound=Math.max(lastRound, Number(r.round));
      (r.player_kills||[]).forEach(p=>{
        const ign=String(p.ign||"").trim(); if(!ign) return;
        const key=ign.toLowerCase();
        if(!agg[key]) agg[key]={ name:ign, team: ignTeam[key] || r.team_name || "", kills:0 };
        agg[key].kills += Number(p.kills)||0;
      });
    });
    const players = Object.values(agg).filter(p=>p.kills>0).sort((a,b)=> b.kills-a.kills);
    res.json({ players, lastRound, season });
  }catch(e){ console.error("gdcup_killmvp", e); res.json({players:[], lastRound:0}); }
});

// ===== G드컵 시즌2: 팀 브랜드(컬러·엠블럼) 자율 신청 =====
// 테이블 gdcup_team_brand(team_name text UNIQUE, color text, emblem text, captain text, updated_at)
function gdcupHexOk(s){ return /^#[0-9a-fA-F]{6}$/.test(String(s||"")); }
// [공개] 팀 브랜드 제출/수정 (team_name 기준 upsert)
app.post("/api/gdcup-team-brand", async (req,res)=>{
  try{
    if(!process.env.SUPABASE_URL) return res.status(503).json({error:"db_disabled"});
    const b = req.body||{};
    const team_name = String(b.team_name||"").trim().slice(0,40);
    if(!team_name) return res.status(400).json({error:"team_name_required"});
    let color = String(b.color||"").trim();
    if(color && color[0] !== "#") color = "#"+color;
    if(color && !gdcupHexOk(color)) color = "";
    const captain = String(b.captain||"").trim().slice(0,60);
    // 방송 화면·옵저버 CSV가 함께 쓰는 짧은 식별자. 한글 팀명이 옵저버에서 깨지던 문제(시즌2)를
    // 여기서 한 번 정해 두 곳이 같은 값을 쓰게 한다. 영문·숫자 대문자 2~4자.
    const tag = String(b.tag||"").trim().toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,4);
    let emblem = String(b.emblem||"");
    if(emblem && (!/^data:image\/(png|jpeg|webp);base64,/.test(emblem) || emblem.length > 340000)) emblem = "";
    const row = { team_name, color: color||null, emblem: emblem||null, captain: captain||null,
                  tag: tag||null, updated_at: new Date().toISOString() };
    await sbUpsert("gdcup_team_brand", row, "team_name");
    const wh = process.env.DISCORD_TEAMBRAND_WEBHOOK || process.env.DISCORD_APPLY_WEBHOOK;
    if(wh){ try{ await fetch(wh,{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({content:`🎨 팀 브랜드 등록: **${team_name}** ${color||"(색 없음)"} ${emblem?"· 엠블럼O":""}${captain?(" · "+captain):""}`})}); }catch(_){ } }
    res.json({ ok:true, team_name });
  }catch(e){ console.error("gdcup_team_brand", e); res.status(500).json({error:"server_error"}); }
});
// [공개] 팀 브랜드 전체 (오버레이가 팀명 기준으로 매칭)
// #124: ?season=<n> 이 오면 해당 시즌 비취소 참가팀(gdcup_apps)과 교차 필터해 이전 시즌 브랜드 유입을 막는다(미지정 시 종전 그대로)
app.get("/api/gdcup-team-brands", async (req,res)=>{
  try{
    if(!process.env.SUPABASE_URL) return res.json({brands:[]});
    let rows=[]; try{ rows = await sbSelect("gdcup_team_brand","select=team_name,color,emblem,captain,tag&order=updated_at.desc"); }catch(_){ rows=[]; }
    const seasonRaw = req.query.season !== undefined ? String(req.query.season).trim() : "";
    if (seasonRaw !== "") {
      const season = gdSeason(seasonRaw);
      let seasonApps = [];
      try { seasonApps = await sbSelect("gdcup_apps", `select=team_name&status=neq.cancelled&season=eq.${season}`); } catch (_) { seasonApps = []; }
      rows = gdcupHelpers.filterTeamBrandsBySeason(rows, seasonApps);
    }
    res.json({ brands: rows||[] });
  }catch(e){ res.json({brands:[]}); }
});

// ── PUBG 매치 자동 파싱 → 라운드 점수 프리필 (저장은 사람이 검토 후) ──
async function pubgMatch(platform, matchId, ttlMs){
  // 매치 결과는 확정 후 불변이라 캐시가 안전하고, 자동 감지가 같은 매치를 반복 조회하므로
  // 캐시가 오히려 PUBG 쿼터를 아낀다. (종전 `0`도 `0 || 3600_000`으로 1시간이었다 —
  // 이제 0이 진짜 무캐시가 됐으므로 의도대로 1시간을 명시한다. 동작 변화 없음.)
  // ttlMs 는 킬내기 집계(killrace.cjs)만 0 으로 넘긴다 — 창 밖 판까지 훑어서 1시간 캐시에 쌓이면 메모리를 먹는다.
  // G드컵 match-pull 은 인자 없이 부르므로 종전대로 1시간.
  const data = await pubgGet(`/shards/${platform}/matches/${matchId}`, ttlMs === undefined ? 3600_000 : ttlMs);
  const inc = data.included || [];
  const parts = {}; const rosters = []; let telemetryUrl = "";
  // name·kills·winPlace·rank·pids 는 G드컵이 쓰는 필드라 그대로 둔다. accountId·damageDealt·deathType·won·
  // createdAt·telemetryUrl 은 킬내기 집계용으로 덧붙인 것(G드컵 응답에는 실리지 않는다).
  inc.forEach(it=>{
    if(it.type==="participant"){ const s=(it.attributes&&it.attributes.stats)||{}; parts[it.id]={ name:s.name||"", kills:Number(s.kills)||0, winPlace:Number(s.winPlace)||0,
      accountId:s.playerId||"", damageDealt:Number(s.damageDealt)||0, deathType:s.deathType||"", timeSurvived:Number(s.timeSurvived)||0 }; }
    else if(it.type==="roster"){ const s=(it.attributes&&it.attributes.stats)||{}; const pd=(it.relationships&&it.relationships.participants&&it.relationships.participants.data)||[]; rosters.push({ rank:Number(s.rank)||0, pids:pd.map(p=>p.id),
      won:String(it.attributes&&it.attributes.won)==="true" }); }
    else if(it.type==="asset" && !telemetryUrl && it.attributes && it.attributes.URL){ telemetryUrl = String(it.attributes.URL); }
  });
  const attr=(data.data&&data.data.attributes)||{};
  return { rosters, parts, mapName:attr.mapName||"", mode:attr.gameMode||"", matchType:attr.matchType||"",
           createdAt:attr.createdAt||"", telemetryUrl, duration:Number(attr.duration)||0 };   // duration(초) = 킬내기 잠정 킬 정리용(판이 끝난 시각)
}
// [관리자] 매치에서 팀별 순위·킬 자동 추출
app.get("/api/gdcup-match-pull", async (req,res)=>{
  try{
    if(!gdcupAdmin(req)) return res.status(401).json({error:"unauthorized"});
    if(!process.env.PUBG_API_KEY) return res.status(503).json({error:"pubg_disabled"});
    if(!process.env.SUPABASE_URL) return res.status(503).json({error:"db_disabled"});
    const platform = (req.query.platform||"steam").toString();
    let matchId = (req.query.matchId||"").toString().trim();
    let pulledFrom = matchId ? "matchId" : "";
    if(!matchId){
      const nick = (req.query.player||"").toString().trim();
      if(!nick) return res.status(400).json({error:"need_match_or_player"});
      // ttlMs=0 필수 — 여기서 읽는 건 accountId가 아니라 "가장 최근 매치"다.
      // 기본 1시간 캐시를 타면 라운드가 끝나도 ms[0]이 직전 라운드 매치로 고정돼,
      // 방금 끝난 라운드 탭에 이전 라운드 점수가 조용히 저장된다(본선 사고 경로).
      // 다른 findPlayer 호출부(레슨·전적·승급)의 1시간 캐시는 그대로 둔다 —
      // 무캐시는 읽기·쓰기를 모두 건너뛰므로 그쪽 캐시를 오염시키지도, 지우지도 않는다.
      const player = await findPlayer(platform, nick, 0);
      const ms = (player.relationships && player.relationships.matches && player.relationships.matches.data) || [];
      if(!ms.length) return res.status(404).json({error:"no_recent_match"});
      matchId = ms[0].id; pulledFrom = "player:"+nick;
    }
    const m = await pubgMatch(platform, matchId);
    // 시즌 스코프 필수 — 인자를 비우면 전 시즌 신청서를 다 긁는다. 그러면 아래 IGN→팀명
    // 역인덱스에서 시즌을 넘나든 선수의 IGN이 나중에 순회된 팀으로 덮여, 이번 시즌
    // 로스터가 구 시즌 팀명으로 잡힌다(예: "세휘네 치킨집"(S2) ↔ "세휘네치킨집"(S3)).
    // PostgREST에 order가 없어 순서 보장도 없다 — 지금 맞는 건 우연이다.
    const season = gdSeason(req.query.season);
    const teamsMap = await gdcupTeamsMap(season);
    const ignTeam = {};
    Object.keys(teamsMap).forEach(tn=> (teamsMap[tn].members||[]).forEach(mm=>{ if(mm&&mm.ign) ignTeam[String(mm.ign).trim().toLowerCase()]=tn; }));
    const out = {}; const unmatched = [];
    m.rosters.forEach(r=>{
      const players = r.pids.map(pid=>m.parts[pid]).filter(Boolean).map(p=>({ ign:p.name, kills:p.kills }));
      const votes = {};
      players.forEach(p=>{ const tn=ignTeam[String(p.ign).trim().toLowerCase()]; if(tn) votes[tn]=(votes[tn]||0)+1; else unmatched.push(p.ign); });
      let team_name=null, best=0;
      Object.keys(votes).forEach(tn=>{ if(votes[tn]>best){best=votes[tn];team_name=tn;} });
      if(!team_name) return;
      const team_kills = players.reduce((s,p)=>s+(p.kills||0),0);
      if(!out[team_name] || r.rank < out[team_name].placement){
        out[team_name] = { team_name, placement:r.rank, team_kills, players };
      }
    });
    // ── 킬 미귀속 색출 ──────────────────────────────────────────────
    // unmatched 는 "매치엔 있는데 로스터에 없는 닉"이라 매치 쪽 시선이다. 그 뒷면인
    // "로스터엔 있는데 매치에 없는 선수"가 곧 킬이 통째로 비는 사람이다(카카오 등록 ↔
    // 스팀 접속 같은 플랫폼 불일치, 닉 오탈자). 본선 R1 직후 전수 대조용.
    //
    // 교체로 빠진 선수를 오탐하지 않는 게 핵심이다 — R3 교체가 걸린 팀은 매 라운드
    // 가짜 경보가 뜨면 목록 자체를 안 보게 된다. roster_log 에 out 으로 적혀 있고
    // 그 자리 in 이 실제 매치에 있을 때만 정상 교체로 처리한다(계획+실측 둘 다 확인).
    const inMatch = new Set();
    Object.keys(m.parts||{}).forEach((pid)=>{ const p=m.parts[pid]; if(p&&p.name) inMatch.add(String(p.name).trim().toLowerCase()); });
    const missing = [];
    Object.keys(teamsMap).forEach((tn)=>{
      const t = teamsMap[tn];
      if (t.status !== "confirmed") return;                    // 미확정 신청은 출전하지 않는다
      const resIn = (t.reserves||[]).filter((r)=>r&&r.ign&&inMatch.has(String(r.ign).trim().toLowerCase())).map((r)=>r.ign);
      (t.members||[]).forEach((mm)=>{
        const ign = mm && mm.ign ? String(mm.ign).trim() : "";
        if (!ign || inMatch.has(ign.toLowerCase())) return;
        const swap = (t.rosterLog||[]).find((r)=>r&&r.out&&String(r.out).trim().toLowerCase()===ign.toLowerCase());
        const subIgn = swap && swap.in ? String(swap.in).trim() : "";
        const substituted = !!(subIgn && inMatch.has(subIgn.toLowerCase()));
        missing.push({ team_name:tn, ign, tier:(mm&&mm.tier)||"",
          substituted,                                          // true = 계획된 교체가 실제로 이뤄짐
          replacedBy: substituted ? subIgn : null,
          reservesInMatch: resIn });                            // 계획에 없던 예비가 뛰고 있으면 여기 뜬다
      });
    });
    // 진짜 경보(교체로 설명 안 되는 것)를 위로 올린다.
    missing.sort((a,b)=> (a.substituted?1:0)-(b.substituted?1:0) || a.team_name.localeCompare(b.team_name));
    const missingUnexplained = missing.filter((x)=>!x.substituted).length;

    res.json({ ok:true, matchId, pulledFrom, season, mapName:m.mapName, mode:m.mode, matchType:m.matchType,
      teams: Object.values(out).sort((a,b)=>a.placement-b.placement), unmatched:[...new Set(unmatched)].slice(0,30),
      missing, missingUnexplained });
  }catch(e){ const st=e.status||500; res.status(st).json({error: st===404?"match_not_found": st===429?"rate_limit": st===503?"pubg_disabled":"server_error", detail:String(e.message||e).slice(0,140)}); }
});

// ===== G드컵 운영진: 입금 확정 (키 필요) =====
function gdcupAdmin(req) {
  const k = process.env.GDCUP_ADMIN_KEY;
  if (!k) return false;
  const got = req.headers["x-admin-key"];               // 헤더 전용 (쿼리/바디 수신 제거 — URL·로그·referrer 노출 방지)
  if (!got || typeof got !== "string") return false;
  const a = Buffer.from(got), b = Buffer.from(k);
  return a.length === b.length && crypto.timingSafeEqual(a, b);  // 타이밍 안전 비교
}

// 킬내기 앱 구분 판정(앱 계약 §5)용 — GmI 길드(LESSON_GUILD_ID)에 있는지 · 역할 이름. 봇이 한 사람만 조회한다(특권 인텐트 없이 되는 길).
//   모르면 null(봇 미기동 · 길드 못 찾음 · 그 밖 오류) — 그때 앱은 본인 선택 + 진행자 확인으로 떨어진다. 번호 · 이름은 로그에 남기지 않는다.
async function gmiGuildMember(discordId) {
  const gid = process.env.LESSON_GUILD_ID;
  if (!botClient || !gid) return null;
  const guild = botClient.guilds.cache.get(gid) || await botClient.guilds.fetch(gid).catch(() => null);
  if (!guild) return null;
  try {
    const m = await guild.members.fetch(String(discordId));
    return { member: true, roleNames: m.roles.cache.map((r) => r.name), roleIds: m.roles.cache.map((r) => r.id) };   // roleIds = 자율 판 여는 역할(앱 계약 §12.1 · 이름은 바뀔 수 있어 id 로)
  } catch (e) {
    if (e && (e.code === 10007 || e.code === 10013)) return { member: false, roleNames: [], roleIds: [] };   // Unknown Member · Unknown User
    return null;
  }
}

// ═══ GmI 킬내기 2회 — 웹 경매 · 점수판 (2026-10-08 · 소관 GmI) ═══════════════════
// 판정은 killrace-auction.cjs(경매) · killrace.cjs(점수)에 있고 여기는 연결만 한다.
// 진행자 = gdcupAdmin(x-admin-key) · 팀장 = 진행자 화면이 나눠 주는 개인 링크의 토큰(Authorization: Bearer).
// 저장 = ops_state 네 줄('killrace:auction:<id>' 경매 상태 · 'killrace:event:<id>' 배수 시각 · 보너스 · 핵 사망 무효 · 'killrace:live:<id>' 잠정 킬 · 집계 상태
//        · 'killrace:shot:<id>' 결과 스샷 잠정) — DDL · env 추가 없음(스샷 읽기는 기존 CLAUDE_KEY).
// 자동 집계 = killrace-live.cjs tick() 을 1분마다 부른다(대회 시간 밖 · 팀 없음 · PUBG 키 없음이면 조용히 넘어간다).
// 경매 포인트는 이 행사용 가상 값이다. 카지노 코인 · 지갑 · gdcup_* 표는 읽지도 쓰지도 않는다.
{
  const kr = killrace.createKillrace({ pubgGet, pubgMatch, sbSelect, sbUpsert, sbPatch, sbInsert });   // sbInsert = 진행자 화면 「새 대회 만들기」(§1.7)
  const auctionKey = (id) => `killrace:auction:${id}`;
  const store = {
    eventId: async () => (await kr.currentEvent()).id,
    load: async (id) => {
      const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(auctionKey(id))}&limit=1`);
      return rows.length && rows[0].value && rows[0].value.v ? rows[0].value : null;
    },
    save: (id, state) => sbUpsert("ops_state", { key: auctionKey(id), value: state, updated_at: new Date().toISOString() }, "key"),
    // 초기화는 줄을 지우지 않고 값만 비운다(리허설 → 본 경매 전환용 · 팀 등록과 판 기록은 건드리지 않는다)
    clear: (id) => sbUpsert("ops_state", { key: auctionKey(id), value: {}, updated_at: new Date().toISOString() }, "key"),
  };
  // 경매 결과 → /킬내기팀등록 과 같은 함수로 등록(닉 → 계정 확인 포함). 한 팀이 실패해도 나머지는 계속한다
  const register = async (plan) => {
    const out = [];
    for (const p of plan) {
      if (!p.full) { out.push({ teamName: p.teamName, ok: false, code: "team_not_full" }); continue; }
      if (!p.platform) { out.push({ teamName: p.teamName, ok: false, code: p.mixed ? "platform_mixed" : "platform_missing" }); continue; }
      try {
        const r = await kr.registerTeam({ teamName: p.teamName, platform: p.platform, igns: p.igns });
        out.push({ teamName: p.teamName, ok: true, members: r.members.map((m) => m.ign) });
      } catch (e) {
        out.push({ teamName: p.teamName, ok: false, code: e && e.userMsg ? "rejected" : "failed", message: e && e.userMsg ? e.userMsg : null });
      }
    }
    return out;
  };
  const api = killraceAuction.createAuctionApi({
    store, isAdmin: gdcupAdmin, register,
    saveBonus: (evId, bonus, teamSize) => kr.saveConfig(evId, { bonus, teamSize }),
    saveRoster: (evId, players) => kr.saveRoster(evId, players),      // 회차 명단(티어 · 낙찰가 · 팀장) — 개인 기록에 붙인다
    onCreate: async (evId) => {
      const ev = await kr.currentEvent();
      const patch = killraceAuction.defaultTimes(ev, await kr.loadConfig(evId));
      if (Object.keys(patch).length) await kr.saveConfig(evId, patch);
    },
  });
  // DB 가 없는 환경(CI 스모크 · 로컬)은 503 으로 닫는다 — 부팅은 그대로 된다
  app.use("/api/killrace", (req, res, next) => (process.env.SUPABASE_URL ? next() : res.status(503).json({ error: { code: "db_disabled" } })));
  api.mount(app);
  const liveKey = (id) => `killrace:live:${id}`;
  const shotKey = (id) => `killrace:shot:${id}`;
  killShot = killraceShot.createShot({
    killrace: kr,
    store: {
      load: async (id) => {
        const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(shotKey(id))}&limit=1`);
        return rows.length ? rows[0].value : null;
      },
      save: (id, state) => sbUpsert("ops_state", { key: shotKey(id), value: state, updated_at: new Date().toISOString() }, "key"),
    },
  });
  const krOpsGet = async (key) => {
    const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length ? rows[0].value : null;
  };
  const krOpsSet = (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key");
  const krNotifyDiscord = async (channelId, text) => {
    if (!botClient || !channelId || !text) return false;
    try {
      const ch = botClient.channels.cache.get(String(channelId)) || await botClient.channels.fetch(String(channelId)).catch(() => null);
      if (!ch || typeof ch.send !== "function") return false;
      await ch.send({ content: String(text).slice(0, 1900) });
      return true;
    } catch (_) { return false; }
  };
  let killCaptain = null;
  let killV5Sheet = null;
  let killTiersRef = null;
  const v5SyncedMatches = new Set();
  const live = killraceLive.createLive({
    killrace: kr, isAdmin: gdcupAdmin,
    decorate: async (body, ev) => {
      await killShot.decorate(body, ev);
      if (killCaptain) await killCaptain.decorate(body, ev);
    },
    onAfterRun: async ({ ev, cfg, agg }) => {
      if (!killV5Sheet || !killSheetsSync || !killSheetsSync.enabled || !agg || !Array.isArray(agg.teams)) return;
      const tierMap = killTiersRef ? await killTiersRef.getTierMap().catch(() => ({})) : {};
      await killraceV5Sheet.syncAggregatedMatchesToV5({
        ev,
        cfg,
        agg,
        v5Sheet: killV5Sheet,
        tierMap,
        syncedKeys: v5SyncedMatches,
      });
    },
    notifyDiscord: krNotifyDiscord,
    opsGet: krOpsGet,
    opsSet: krOpsSet,
    ready: () => !!(process.env.SUPABASE_URL && process.env.PUBG_API_KEY),
    store: {
      load: async (id) => {
        const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(liveKey(id))}&limit=1`);
        return rows.length ? rows[0].value : null;
      },
      save: (id, state) => sbUpsert("ops_state", { key: liveKey(id), value: state, updated_at: new Date().toISOString() }, "key"),
    },
  });
  live.mount(app);
  if (process.env.SUPABASE_URL && process.env.PUBG_API_KEY) setInterval(() => { live.tick(); }, 60000).unref();
  // 결과 포스터(§1.9) — 집계 tick 과 따로 1분마다. 오너가 /킬내기포스터 켜기 로 채널을 고르기 전에는 설정 한 줄만 읽고 끝난다(배포 때 꺼짐)
  killPoster = killracePoster.createPoster({ killrace: kr, sbSelect, sbInsert, sbUpsert, getClient: () => botClient });
  if (process.env.SUPABASE_URL) setInterval(() => { killPoster.tick(); }, 60000).unref();
  // 개인 누적 지표(§1.11) — GET /api/killrace/career?events=2,3,4&season=official|beta|all · 닉 · 숫자 · 불투명 키만(계정 번호는 밖으로 안 나간다)
  const killCareer = killraceCareer.createCareer({ sbSelect, secret: process.env.SESSION_SECRET });
  killCareer.mount(app);
  // 공개 티어 읽기 · 정본 개인점수 1~9T 티어표(§1.29) — GET /api/killrace/tiers · /official · POST /refresh · /sync-sheet
  const killSheetsSync = killraceSheetsSync.createSheetsSync({ env: process.env });
  const fetchRankedForTier = process.env.PUBG_API_KEY ? async ({ platform = "steam", accountId, ign }) => {
    let accId = accountId;
    if (!accId && ign) {
      try {
        const pl = await findPlayer(platform, ign, 600_000);
        accId = pl && pl.id ? pl.id : null;
      } catch (e) {
        if (e && Number(e.status) === 404) return null; // 확정 미존재 계정만 null
        throw e; // 429/5xx/네트워크 일시 장애는 상위로 전파해 캐시 오염 차단
      }
    }
    if (!accId) return null;
    const seasons = await recentSeasonIds(platform);
    if (!Array.isArray(seasons) || !seasons.length) {
      throw Object.assign(new Error("pubg_seasons_unavailable"), { status: 503 });
    }
    for (const sid of seasons) {
      try {
        const rd = await pubgGet(`/shards/${platform}/players/${accId}/seasons/${sid}/ranked`, 1800_000);
        const m = (rd && rd.data && rd.data.attributes && rd.data.attributes.rankedGameModeStats) || {};
        const tpp = m["squad"], fpp = m["squad-fpp"];
        const sq = (tpp && (tpp.roundsPlayed || 0) > 0) ? tpp : (fpp && (fpp.roundsPlayed || 0) > 0 ? fpp : null);
        if (sq && (sq.roundsPlayed || 0) > 0) {
          const tier = sq.currentTier && sq.currentTier.tier ? sq.currentTier.tier : null;
          const subTier = sq.currentTier && sq.currentTier.subTier ? sq.currentTier.subTier : null;
          const bestRP = sq.bestRankPoint ?? null;
          const rounds = sq.roundsPlayed || 0;
          return {
            seasonId: sid,
            tier,
            subTier,
            tierLabel: tierLabel(tier, subTier, bestRP),
            rankPoint: sq.currentRankPoint ?? null,
            bestRP,
            roundsPlayed: rounds,
            avgKills: sq.kills != null ? +(sq.kills / rounds).toFixed(2) : null,
            avgDamage: sq.damageDealt != null ? Math.round(sq.damageDealt / rounds) : null,
          };
        }
      } catch (e) {
        if (e && Number(e.status) !== 404) throw e;
      }
    }
    return null;
  } : null;
  // 오너 판별(TDZ 방지: 아래 모든 킬내기 모듈에서 공용) — 사이트 토큰 · 킬내기 앱 토큰 모두 수용
  let killMembers = null;
  const krOwner = (req) => { const oid = process.env.MRI_OWNER_ID; if (!oid) return false; const u = getUser(req) || (killMembers ? killMembers.userOf(req) : null); return !!(u && u.id === oid); };
  const krAdminOrOwner = (req) => gdcupAdmin(req) || krOwner(req);

  // 12/12 깐부전 92점 컷 시각 특정 & 비파괴 제외 (GET /api/killrace/events/1212-cut · PII 0)
  const kill1212Cut = killrace1212Cut.create1212CutResolver({
    sbSelect,
    sbUpsert,
    findPlayer: process.env.PUBG_API_KEY ? findPlayer : null,
    pubgMatch: process.env.PUBG_API_KEY ? pubgMatch : null,
    isAdmin: krAdminOrOwner,
  });
  kill1212Cut.mount(app);

  let killSeason = null;
  const killTiers = killraceTiers.createTiers({
    sbSelect,
    sbUpsert,
    career: killCareer,
    cut1212Resolver: kill1212Cut,
    onTiersRefreshed: async (payload) => (killSeason ? killSeason.accumulateSeasonMetrics(payload) : null),
    isAdmin: krAdminOrOwner,
    fetchRankedStats: fetchRankedForTier,
    sheetsSync: killSheetsSync,
    defaultSheetsId: process.env.KILLRACE_TIERS_SHEETS_ID || killraceSheetsSync.DONGJU_SPREADSHEET_ID,
  });
  killTiersRef = killTiers;
  killTiers.mount(app);

  // 동주 시트 킬내기 v5 실시간 읽기(공개 15초 캐시) · 9회 시연 · 관리자 시트 점검/배치수정/4탭시험/v5생성(fail-closed admin-only)
  killV5Sheet = killraceV5Sheet.createV5SheetApi({
    sheetsSync: killSheetsSync,
    allowedSpreadsheetId: process.env.KILLRACE_SHEETS_ID || process.env.KILLRACE_TIERS_SHEETS_ID || killraceSheetsSync.DONGJU_SPREADSHEET_ID,
    isAdmin: krAdminOrOwner,
  });
  killV5Sheet.mount(app, { limiter: limit("krV5Sheet", 60, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });

  // 첫 참가자 자동 배치표 & 45기 100명+ 일괄 배치 (GET /api/killrace/placement/table · POST /api/killrace/placement/batch)
  const fetchRankedHistoryForPlacement = process.env.PUBG_API_KEY ? async ({ platform = "steam", ign }) => {
    const plat = platform === "kakao" ? "kakao" : "steam";
    let pl;
    try {
      pl = await findPlayer(plat, ign, 600_000);
    } catch (e) {
      if (e && Number(e.status) === 404) return []; // 확정 미존재 계정만 빈 배열 반환
      throw e; // 429/5xx/네트워크 장애는 상위로 전파해 빈 캐시 오염 차단
    }
    if (!pl || !pl.id) return [];
    const seasons = await recentSeasonIds(plat);
    if (!Array.isArray(seasons) || !seasons.length) {
      throw Object.assign(new Error("pubg_seasons_unavailable"), { status: 503 });
    }
    const out = [];
    for (const sid of seasons.slice(0, 8)) {
      try {
        const rd = await pubgGet(`/shards/${plat}/players/${pl.id}/seasons/${sid}/ranked`, 1800_000);
        const m = (rd && rd.data && rd.data.attributes && rd.data.attributes.rankedGameModeStats) || {};
        const sq = (m["squad"] && (m["squad"].roundsPlayed || 0) > 0) ? m["squad"] : (m["squad-fpp"] && (m["squad-fpp"].roundsPlayed || 0) > 0 ? m["squad-fpp"] : null);
        if (sq && (sq.roundsPlayed || 0) > 0) {
          out.push({
            seasonId: sid,
            tier: sq.currentTier && sq.currentTier.tier ? sq.currentTier.tier : null,
            bestRp: sq.bestRankPoint ?? sq.currentRankPoint ?? null,
            roundsPlayed: sq.roundsPlayed || 0,
            avgDamage: sq.damageDealt != null ? Math.round(sq.damageDealt / sq.roundsPlayed) : null,
            avgKills: sq.kills != null ? +(sq.kills / sq.roundsPlayed).toFixed(2) : null,
          });
        }
      } catch (e) {
        if (e && Number(e.status) === 404) continue; // 해당 시즌 미참여(404)만 스킵
        throw e; // 429/5xx 일시 장애는 상위로 전파
      }
    }
    return out;
  } : null;
  const killPlacement = killracePlacement.createPlacement({
    tiersApi: killTiers,
    fetchRankedHistory: fetchRankedHistoryForPlacement,
    isAdmin: krAdminOrOwner,
  });
  killPlacement.mount(app, { limiter: limit("krPlacement", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });

  // 운영 정책(동시 2파티 · 12/13 클랜회의) · 시즌 종합지표(40/40/20) · 시즌 보상 · 벌칙 방어권 인벤토리
  killSeason = killraceSeason.createSeason({
    sbSelect,
    sbUpsert,
    tiersApi: killTiers,
    isAdmin: krAdminOrOwner,
  });
  killSeason.mount(app, { limiter: limit("krSeason", 60, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 방송용 경쟁전 현황(docs/ranked-live-api.md §1) — GET /api/ranked/live?ign=&since= · 읽기만 · 허용 닉만(기본 GmI_mriacademy · ops_state 'ranked:live' { igns })
  //   배그 키는 기존 PUBG_API_KEY 그대로(새 env 없음) · 선수 · 점수 60초 캐시 · 매치 요약은 matchId 로 기억
  const rankedLiveApi = rankedLive.createRankedLive({
    findPlayer, pubgGet, currentSeasonId, pubgMatch,
    readAllowed: async () => { const r = await sbSelect("ops_state", "select=value&key=eq.ranked%3Alive&limit=1"); return r[0] && r[0].value && r[0].value.igns; },
  });
  rankedLiveApi.mount(app);
  // 방송 점수판(docs/ranked-live-api.md §2) — 방송 화면 obs-board.html(읽기 1초) · 조작 화면 obs-control.html(오너 로그인) · 배치 5판
  //   상태 = ops_state 'ranked:board' 한 줄 · 새 env 없음
  require("./ranked-board.cjs").createRankedBoard({
    live: rankedLiveApi.live,
    opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
    opsSet: (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"),
    reqOwner, limit,
  }).mount(app);
  // 킬내기 앱 회원(앱 계약 §2 ~ §5) — /api/killrace/me · consent · link · leave · app/admin(unlink). 키는 개인 기록과 같은 불투명 키
  killMembers = killraceMembers.createMembers({
    sbSelect, sbInsert, sbPatch, sbDelete, verify: verifyJWT, isAdmin: gdcupAdmin,
    findPlayer: (platform, ign) => findPlayer(platform, ign, 600_000),
    // 닉 → 우리 기록의 표기들(대소문자 무시 찾기 · 앱 계약 §4.2) — 클랜 등록계 · 지난 킬내기 판 · 앱 회원 · 수강생 계정.
    //   ilike 는 「_」 를 한 글자 아무거나로 읽어서 「\_」 로 막고, 결과는 resolvePlayer 가 소문자 같음으로 한 번 더 거른다. 표가 없으면 그 표만 빈다
    knownNames: async (ign) => {
      const pat = encodeURIComponent(String(ign).replace(/[\\%_*]/g, (c) => "\\" + c));
      const pick = (table, col) => sbSelect(table, `select=${col}&${col}=ilike.${pat}&limit=5`).then((rows) => rows.map((r) => r[col])).catch(() => []);
      return (await Promise.all([pick("clan_registry", "pubg_name"), pick("registry_history", "pubg_name"), pick("event_match_players", "ign"),
        pick("killrace_members", "ign"), pick("student_accounts", "pubg_name")])).flat();
    },
    keyOf: killraceCareer.keyMaker(process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex")),
    isStudent: async (id) => (await sbSelect("students", `select=id&discord_id=eq.${encodeURIComponent(id)}&status=in.(active,paused)${NOT_MERGED}&limit=1`)).length > 0,
    guildOf: gmiGuildMember,
  });
  killMembers.mount(app, { limiter: limit("krMe", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 킬내기 상금(docs/killrace-api.md §1.20 · 원장 §1.19 · DDL §73) — 내 상금 · 지급 요청 · 오너 지급 완료. 돈은 움직이지 않는다(원장 줄과 알림만).
  //   오너 = MRI_OWNER_ID(사이트 토큰이든 킬내기 앱 토큰이든). 알림 = 봇 DM(기존 env 만 · 새 env 없음) — 봇이 없으면 알림만 빠지고 기록은 남는다
  const krDm = async (discordId, text) => {
    if (!botClient || !discordId) return false;
    try { const u = await botClient.users.fetch(String(discordId)); await u.send(text); return true; } catch (_) { return false; }
  };
  killracePrize.createPrize({
    sbSelect, sbInsert, sbPatch, sbDelete, userOf: killMembers.userOf, memberOf: killMembers.memberOf, isOwner: krOwner, isHost: gdcupAdmin,
    keyOf: killraceCareer.keyMaker(process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex")),
    notifyOwner: (text) => krDm(process.env.MRI_OWNER_ID, text), notifyUser: krDm,
  }).mount(app, { limiter: limit("krPrize", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 상금 스폰서(§1.36) — 확약 링크(로그인 없음 · 토큰 해시만 저장) · 오너 목록 · 입금 확인. 주민번호 · 계좌 · 연락처 칸 없음
  killraceSponsor.createSponsor({ sbSelect, sbInsert, sbPatch, isOwner: krOwner })
    .mount(app, { limiter: limit("krSponsor", 20, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 회차별 증빙 묶음(§1.37) — 오너만 · 주민번호 · 계좌 · 디스코드 번호 · 계정 번호 없음 · 공지 붙이기만 쓴다
  killraceEvidence.createEvidence({ sbSelect, sbUpsert, isOwner: krOwner, board: (id) => kr.board({ eventId: id }), eventById: (id) => kr.eventById(id) })
    .mount(app, { limiter: limit("krEvidence", 20, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 주간 개인 리더보드(§1.18) — GET /api/killrace/leaderboard · 저장본 ops_state 'killrace:leaderboard' · 수요일 09:00 KST · 회차 끝 + 45분에 다시 계산
  //   계정 번호는 진행자 키(x-admin-key)로 부를 때만 줄마다 붙는다(클랜CODE 역할 봇용 · 새 env 없음). 디스코드 역할은 이 서버가 건드리지 않는다
  const killLeaderboard = killraceLeaderboard.createLeaderboard({ sbSelect, sbUpsert, isAdmin: gdcupAdmin, secret: process.env.SESSION_SECRET });
  killLeaderboard.mount(app);
  if (process.env.SUPABASE_URL) setInterval(() => { killLeaderboard.tick(); }, 60000).unref();
  // 시즌 설정(§1.33) — 진행자 키 app/admin { action: "season", number, start, end, by } · { clear: true } 면 최근 30일로. 바로 다시 계산
  killMembers.addAdminAction("season", async (req, res, b) => {
    const r = await killLeaderboard.setSeason(b);
    if (r.error) return res.status(400).json({ error: { code: r.error } });
    return res.json(r);
  });
  // 내 티어 · 내 리더보드 자리(앱 계약 §19 · §1.33) — GET /api/killrace/me/standing · 킬내기 앱 토큰 · 읽기만
  killraceStanding.createStanding({
    userOf: killMembers.userOf, memberOf: killMembers.memberOf,
    tierOf: killTiers.lookupAccount, standingOf: killLeaderboard.standingOf,
  }).mount(app, { limiter: limit("krStanding", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 자율 판 열기(앱 계약 §12.6 · §1.33.4) — 열기는 killrace_casual 한 줄만(event_defs 는 팀 확정 때 · 「지금 대회」 · 집계 그대로). 상금 · 코인 · 보증금 줄 없음
  killraceCasual.createCasual({
    sbSelect, sbInsert, sbPatch, userOf: killMembers.userOf, memberOf: killMembers.memberOf, tierOf: killTiers.lookupAccount,
    roleIdsOf: async (discordId) => { const g = await gmiGuildMember(discordId); return g == null ? null : g.roleIds || []; },
    ownerId: () => process.env.MRI_OWNER_ID || null, isAdmin: gdcupAdmin,
  }).mount(app, { limiter: limit("krCasual", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 무료 일겜 킬내기 1클릭 프리셋(Phase 0A · 오너 확정 A안) — 진행자 키(x-admin-key) 또는 오너 JWT · 회차 생성 + killrace:applycfg 자동 생성
  killracePreset.createPreset({
    killrace: kr,
    isHost: (req) => gdcupAdmin(req) || krOwner(req),
    isOwner: krOwner,
    ownerNameOf: (req) => { const u = getUser(req) || killMembers.userOf(req); return u && u.name ? String(u.name) : null; },
    loadApplyCfg: async () => {
      const r = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(killracePreset.APPLY_CFG_KEY)}&limit=1`);
      return r.length ? r[0].value : null;
    },
    saveApplyCfg: (cfg) => sbUpsert("ops_state", { key: killracePreset.APPLY_CFG_KEY, value: cfg, updated_at: new Date().toISOString() }, "key"),
    loadPosterCfg: async () => {
      const r = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(killracePreset.POSTER_CFG_KEY)}&limit=1`);
      return r.length ? r[0].value : null;
    },
  }).mount(app, { limiter: limit("krPreset", 20, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 무인(오너리스) 킬내기 자동화 엔진 · 앱↔디스코드 양방향 동기화 (/api/killrace/auto/* · DDL 0건)
  const killAuto = killraceAuto.createAuto({
    killrace: kr,
    career: killCareer,
    tiersApi: killTiers,
    opsGet: krOpsGet,
    opsSet: krOpsSet,
    sbSelect,
    sbUpsert,
    userOf: (req) => getUser(req) || killMembers.userOf(req),
    memberOf: killMembers.memberOf,
    clanMemberCheck: gmiGuildMember,
    lookupTier: killTiers.lookupAccount,
    onSessionMutated: killAutoSync.notifyBotSync,
    guildId: process.env.DISCORD_GUILD_ID || "1404377122914701332",
    checkRecentActivity: async (platform, pubgName) => {
      if (!process.env.PUBG_API_KEY || !pubgName) return null;
      try {
        const p = await findPlayer(platform, pubgName, 600_000);
        const matches = p && p.relationships && p.relationships.matches && p.relationships.matches.data;
        return { inactive: Array.isArray(matches) && matches.length === 0 };
      } catch (_) { return null; }
    },
    isHost: gdcupAdmin,
    isOwner: krOwner,
    isOpener: async (req) => {
      if (gdcupAdmin(req) || krOwner(req)) return true;
      const u = getUser(req) || killMembers.userOf(req);
      if (!u) return false;
      const [m, reg] = await Promise.all([
        killMembers.memberOf(u.id).catch(() => null),
        killraceIdentity.lookupUserClanRegistry(sbSelect, u.id),
      ]);
      const cands = [];
      const seenCand = new Set();
      const pushCand = (accId, ign) => {
        const a = accId ? String(accId).trim() : null;
        const n = ign ? String(ign).trim() : null;
        if (!a && !n) return;
        const key = `${a || ""}|${(n || "").toLowerCase()}`;
        if (seenCand.has(key)) return;
        seenCand.add(key);
        cands.push({ accId: a, ign: n });
      };
      if (m) pushCand(m.account_id, m.ign);
      const regPool = reg.steamAccounts.length ? reg.steamAccounts : reg.accounts;
      for (const r of regPool) pushCand(r.account_id, r.pubg_name);
      for (const cand of cands) {
        const t = await killTiers.lookupAccount(cand.accId, cand.ign).catch(() => null);
        if (t && t.found && t.tier != null && t.tier !== "" && Number.isFinite(Number(t.tier)) && Number(t.tier) > 0 && Number(t.tier) <= 2) return true;
      }
      const g = await gmiGuildMember(u.id).catch(() => null);
      const roleIds = (g && g.roleIds) || [];
      if (roleIds.includes("1558719441057874021") || killraceCasual.CASUAL_OPENER_ROLE_IDS.some((id) => roleIds.includes(id))) {
        return true;
      }
      const roleNames = (g && g.roleNames) || [];
      if (roleNames.some((name) => /매니저|팀장|임원/.test(String(name || "")))) {
        return true;
      }
      return false;
    },
  });
  killAuto.mount(app, { limiter: limit("krAuto", 60, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  if (process.env.SUPABASE_URL) setInterval(() => { killAuto.tick(); }, 60000).unref();
  // 킬내기 v4 팀장 실시간 입력 · PUBG API 대조 · 차등 상금 분배 (/api/killrace/captain/* · ops_state 정본)
  killCaptain = killraceCaptain.createCaptain({
    killrace: kr,
    opsGet: krOpsGet,
    opsSet: krOpsSet,
    isHost: gdcupAdmin,
    isOwner: krOwner,
    userOf: (req) => getUser(req) || killMembers.userOf(req),
    memberOf: killMembers.memberOf,
    sbSelect,
  });
  killCaptain.mount(app, { limiter: limit("krCaptain", 60, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 코인 · 매점 · 배송 · 스위치(§1.28 · 앱 계약 §18) — 오너 = krOwner · 알림 = krDm(기존 봇 DM · 새 env 없음). 클랜 방 길은 수강생 앱 세션 + GmI 길드(클랜 역할)
  const krNotifyOwner = (text) => krDm(process.env.MRI_OWNER_ID, text);
  const krLimiter = limit("krCoin", 60, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } }));
  const killCoin = killraceCoin.createCoin({
    sbSelect, sbInsert, sbPatch, sbUpsert, sbRpc, isOwner: krOwner, userOf: killMembers.userOf, memberOf: killMembers.memberOf,
    portalSession: (req) => { try { return studentPortal.readSession(req.headers["x-portal-session"]); } catch (_) { return null; } },   // 수강생 앱 모듈은 아래에서 만든다(요청 때 읽는다)
    clanOf: async (discordId) => { const g = await gmiGuildMember(discordId); return g == null ? null : g.member ? "clan" : "external"; },
    notifyOwner: krNotifyOwner, notifyUser: krDm,
  });
  killCoin.mount(app, { limiter: krLimiter });
  // 기프티콘함 · 상금 적립 안내(§1.30) — 사진은 비공개 버킷 killrace-gifts(1분 서명 주소) · 코드는 받는 사람 「열기」 응답에만
  const storageBase = () => `${process.env.SUPABASE_URL}/storage/v1`;
  const storagePath = (path) => String(path).split("/").map(encodeURIComponent).join("/");
  const killGift = killraceGift.createGift({
    sbSelect, sbInsert, sbPatch, sbUpsert, isOwner: krOwner, personFromKillrace: killCoin.personFromKillrace, personFromPortal: killCoin.personFromPortal,
    defaultSeeds: killraceGift.GCUP_CONFIRMED_SEEDS,
    personFromSite: async (req) => {
      const u = getUser(req) || (killMembers ? killMembers.userOf(req) : null);
      if (!u) return { status: 401, code: "login_required" };
      const [p, reg] = await Promise.all([
        killCoin.personOfDiscord(u.id),
        killraceIdentity.lookupUserClanRegistry(sbSelect, u.id),
      ]);
      const primary = reg.primary;
      const extra = {};
      if (reg.steamAccounts.length) {
        extra.steamAccounts = reg.steamAccounts;
        extra.accountIds = reg.steamAccountIds;
        extra.siteIgns = reg.steamIgns;
      } else if (reg.accounts.length) {
        extra.accountIds = reg.accountIds;
        extra.siteIgns = reg.igns;
      }
      if (p && p.linked) return Object.keys(extra).length ? { ...p, ...extra } : p;
      if (primary && (primary.pubg_name || primary.account_id)) {
        return { ...p, ...extra, siteIgn: primary.pubg_name || null, siteAccountId: primary.account_id || null };
      }
      return p;
    },
    storageUpload: async (path, buf, type) => {
      const r = await fetch(`${storageBase()}/object/${killraceGift.BUCKET}/${storagePath(path)}`, { method: "POST", headers: { ...sbHeaders({ "Content-Type": type }), "x-upsert": "false" }, body: buf });
      if (!r.ok) throw Object.assign(new Error(`storage_upload_${r.status}`), { status: r.status });
    },
    storageSign: async (path, seconds) => {
      const r = await fetch(`${storageBase()}/object/sign/${killraceGift.BUCKET}/${storagePath(path)}`, { method: "POST", headers: sbHeaders(), body: JSON.stringify({ expiresIn: seconds }) });
      if (!r.ok) return null;
      const j = await r.json();
      return j && (j.signedURL || j.signedUrl) ? `${storageBase()}${j.signedURL || j.signedUrl}` : null;
    },
    storageRemove: async (path) => { await fetch(`${storageBase()}/object/${killraceGift.BUCKET}/${storagePath(path)}`, { method: "DELETE", headers: sbHeaders() }); },
    notifyOwner: krNotifyOwner, notifyUser: krDm,
  });
  app.use("/api/gdcup/gifts", (req, res, next) => (process.env.SUPABASE_URL ? next() : res.status(503).json({ error: { code: "db_disabled" } })));
  killGift.mount(app, { limiter: krLimiter, shipInput: killraceCoin.shipInput });
  // 매점 투표(§1.31) — 킬내기 앱 토큰 · 스위치 shop_vote(오너만 · 꺼진 채 배포) · 결과는 참고용(품목은 오너가 넣는다)
  const killVote = killraceVote.createVote({
    sbSelect, sbInsert, sbPatch, isOwner: krOwner, userOf: killMembers.userOf, memberOf: killMembers.memberOf, kindFor: killMembers.kindFor,
    switches: killCoin.switches,
  });
  killVote.mount(app, { limiter: krLimiter, writeLimiter: limit("krVote", 10, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  // 익명 건의함(§1.32) — 킬내기 앱 토큰 · 스위치 feedback(오너만 · 꺼진 채 배포) · 글쓴이는 SESSION_SECRET 에서 갈라 낸 키로 만든 지문만(새 env 없음)
  killraceFeedback.createFeedback({
    sbSelect, sbInsert, sbPatch, isOwner: krOwner, userOf: killMembers.userOf, memberOf: killMembers.memberOf,
    secret: process.env.SESSION_SECRET, switches: killCoin.switches,
  }).mount(app, { limiter: krLimiter, writeLimiter: limit("krFeedback", 10, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
  if (process.env.SUPABASE_URL) setInterval(() => { killCoin.tick(); killGift.tick(); }, 60000).unref();
  // 클랜CODE 봇 파일(/킬내기코인 · /킬내기스위치 · /기프티콘넣기) — 파일이 들어오면 붙는다(없으면 조용히 넘어간다)
  try { require("./killrace-coin-bot.cjs")({ coin: killCoin, gift: killGift, getClient: () => botClient, ownerId: () => process.env.MRI_OWNER_ID }); } catch (e) { if (e && e.code !== "MODULE_NOT_FOUND") console.warn("[coin-bot] load_failed", String(e.message || e).slice(0, 80)); }
  // 판별 상세 기록 채우기(§1.12 · §67) — 끝 + 45분이 지난 회차의 판을 1분에 매치 하나씩(대회 시간에는 쉰다 · 끄기 ops_state 'killrace:detail' { off: true })
  const killDetail = killraceDetail.createDetail({ pubgGet, sbSelect, sbUpsert, sbPatch, fetchTelemetry: killrace.telemetry.fetchTelemetry, log: console });
  if (process.env.SUPABASE_URL && process.env.PUBG_API_KEY) setInterval(() => { killDetail.tick(); }, 60000).unref();
}
// 통장 입출금 알림 받기(§88 · docs/bank-alerts.md) — POST /api/bank-alerts · /hooks/bank-alert · env BANK_ALERT_SECRET 이 없으면 503(닫힘).
//   계좌 번호는 저장하지 않는다(원문은 「[계좌]」로 가린 뒤) · 같은 알림 두 번이면 한 줄(중복 키) · 분당 30번까지.
// 입금 알림 → 열린 신청 짝 찾기 · 오너 DM(계약 §9.45 · bank-match.cjs) — toss 통장만. payments 는 서버가 혼자 만들지 않는다.
//   예외: 번호 + 이름 일치 · 20,000원이면 그 상담만 입금 완료로(§9.45.6 · 오너 OK 11/14).
//   짝 없는 입금 추론(§9.45.7 · 12/2): 14일 신청 → 명부 이름 한 명 + 정가표(DEPOSIT_PRODUCTS) → 이름 없으면 잔여 ≤5P 후보. DM 에 「후보」 + 버튼(오너만 · 아래 봇 블록).
//   자동 치환(오너 확정 12/2 「29만원 외 레슨 금액은 다 트레이너 P로 · 폭시만 예외」): 명부 한 명 + 레슨 P 상품 하나면 버튼 없이 바로 반영 — 기본 켬.
//   끄기 = env AUTO_MATCH_KNOWN_STUDENT=0 · 원장이 직접 맡는 수강생 = env BANK_AUTO_EXCLUDE_STUDENTS=명부번호,…(둘 다 선택 · 넣는 건 오너). 직강(회) · 세트는 버튼.
// 담당이 빈 입금 → 원장 DM 버튼으로 고르기(§9.90 · trainer-pick.cjs) — 승인 직후 한 번 + 10분 점검(실패한 DM 다시 · 안 고른 것 하루 한 번)
const trainerPick = require("./trainer-pick.cjs").createTrainerPick({
  sbSelect, sbPatch, stateGet: opsStateGetStrict, stateSet: opsStateSetStrict,
  onAssigned: ({ studentId }) => gamesShort.check([studentId]),
  notifyOwner: async (text, { components }) => {
    const oid = process.env.MRI_OWNER_ID; if (!botClient || !oid) return false;
    const u = await botClient.users.fetch(String(oid)); await u.send({ content: text, components }); return true;
  },
});
// 레벨 테스트 「입금 뒤 신청」(§9.93 · deposit-first.cjs) — 스위치 ops_state 'level_test:deposit_first'(행 없음 = 꺼짐 = 옛 방식)
const depositFirst = depositFirstMod.createDepositFirst({
  sbSelect, sbPatch, sbInsert, stateGet: opsStateGetStrict, stateSet: opsStateSetStrict, dm: discordDM,
  ownerId: () => process.env.MRI_OWNER_ID, fee: () => require("./intake-api.cjs").levelTestWon(),
  post: async (body) => {
    const url = process.env.DISCORD_APPLY_WEBHOOK; if (!url) return false;
    const r = await fetch(`${url}${url.includes("?") ? "&" : "?"}wait=true`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "수강신청봇", ...body }), signal: AbortSignal.timeout(10_000) });
    if (!r.ok) console.error("[deposit-first] webhook", r.status);
    return r.ok;
  },
});
// MRI ACADEMY 디코 역할 연동 — 앱 입장 권한 확장(상담·레슨생·수강생·이무리) + 결제 완료 시 역할 멱등 자동 부여
const discordPortalRoles = require("./discord-portal-roles.cjs");
const portalRoleGate = discordPortalRoles.createPortalRoleGate({
  getClient: () => botClient,
  guildId: () => process.env.GUILD_ID,
});
const paymentRoleGranter = discordPortalRoles.createPaymentRoleGranter({
  getClient: () => botClient,
  guildId: () => process.env.GUILD_ID,
  sbSelect,
  onGranted: (discordId) => portalRoleGate.clearCache(discordId),
});

const bankMatch = require("./bank-match.cjs").createBankMatch({
  levelTest: depositFirst,                                            // 레벨 테스트비와 같은 입금 글에 기다리는 신청 단추(§9.93)
  applyPass: (requestId, by) => passPay.apply(requestId, by),            // 직강 시간권이면 산 시간을 넣는다(pass-payment.cjs)
  // 통장 짝 반영 승인 → 담당이 비었으면 고르기 DM(§9.90) · 디코 역할 자동 부여 · 유비서 결제 확인 안내(Item 687 · 기본 OFF)
  afterApprove: (info) => {
    if (info && info.trainerId == null) trainerPick.tick().catch((e) => console.error("trainer_pick", e?.status || e?.message));
    paymentRoleGranter.grantForPayment(info).catch(() => {});
    return emitPaymentConfirmed(info);
  },
  sbSelect, sbPatch, sbInsert, levelTestFee: () => require("./intake-api.cjs").levelTestWon(),
  products: async () => (await import("./config/payments.js")).DEPOSIT_PRODUCTS,
  lowRemaining: async () => (await remainFromDB()).lessons,            // 잔여 P(아래 remainFromDB · 수료 · 중지 제외)
  autoKnown: () => process.env.AUTO_MATCH_KNOWN_STUDENT !== "0",
  autoExclude: () => String(process.env.BANK_AUTO_EXCLUDE_STUDENTS || "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0),
  notifyOwner: async (text, extra) => {
    const oid = process.env.MRI_OWNER_ID; if (!botClient || !oid) return false;
    try { const u = await botClient.users.fetch(String(oid)); await u.send(extra && Array.isArray(extra.components) && extra.components.length ? { content: text, components: extra.components } : text); return true; }
    catch (_) { return false; }
  },
  // 다시 알리기(§9.45.8 ⑤) — 기준 시각은 ops_state 'bank_alerts:renotify_since' { at } 한 줄(처음 켜질 때 스스로 적는다)
  ready: () => !!(botClient && process.env.MRI_OWNER_ID), stateGet: opsStateGetStrict, stateSet: opsStateSetStrict, accounts: bankAlerts.MATCH_ACCOUNTS,
});
// 통장 알림 채널 한 줄(주문함 11/27 「입금알림 연동」 · bank-channel.cjs) — 봇 쪽에서 붙인다(아래 lesson-rooms 옆). 없으면 조용히 넘어간다.
let bankChannel = null;
// 통장 알림 폰이 살아 있는지(docs/bank-alerts.md §14 · bank-phone.cjs) — 폰이 보낸 신호의 때만 ops_state 에 · 끊김 · 이어짐은 원장 DM
const bankPhone = require("./bank-phone.cjs").createBankPhone({ get: opsStateGetStrict, set: opsStateSetStrict,
  dm: (text) => discordDM(process.env.MRI_OWNER_ID, text), off: () => String(process.env.BANK_ALERT_SILENCE_ENABLED || "").trim() === "0" });
bankAlerts.createBankAlerts({ onPing: (kind) => bankPhone.onPing(kind), insert: (row) => sbInsert("bank_alerts", row), afterSave: (row) => bankMatch.onSaved(row),
  // 글자가 똑같은 입금 알림이 또 왔을 때 앞 줄(§9.45.8) — 1분이 지났으면 저장하고 원장에게 새 입금인지 묻는다
  lastSame: async (row) => (await sbSelect("bank_alerts", `select=id,received_at,match_kind,match_ref&account_key=eq.${encodeURIComponent(row.account_key)}&direction=eq.in&amount=eq.${Number(row.amount)}&${row.counterparty ? `counterparty=eq.${encodeURIComponent(row.counterparty)}` : "counterparty=is.null"}&order=received_at.desc&limit=1`))[0] || null,
  onSaved: (row) => (bankChannel ? bankChannel.onSaved(row) : null),
  onTest: (row) => (bankChannel ? bankChannel.onSaved({ ...row, received_at: new Date().toISOString() }, { test: true }) : null),
  onDropped: (row) => { if (bankChannel) bankChannel.onDropped(row); },   // 1분 안의 똑같은 입금 알림 — 저장하지 않은 것을 채널에 남긴다
  onBadKey: (kind) => { if (bankChannel) bankChannel.onBadKey(kind); } })
  .mount(app, { express, limiter: limit("bankAlerts", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
// 숨고 메시지 알림 받기(§94 · 계약 §9.54) — POST /hooks/inbound-alert · 통장 알림과 같은 비밀 값(BANK_ALERT_SECRET) · 숨고 외 알림은 저장 · 로그 없음
require("./inbound-alerts.cjs").createInboundAlerts({ sbInsert, sbSelect, sbPatch, dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID,
  onBadKey: (kind) => { if (bankChannel) bankChannel.onBadKey(kind); } })
  .mount(app, { express, limiter: limit("inboundAlerts", 30, 60_000, (res) => res.status(429).json({ error: { code: "rate_limited" } })) });
// 운영진용 전체 명단 (연락처/계좌 포함) — ?season 주면 시즌별, 없으면 전체
// ── 운영 응답용 members 정제 ──
// 계좌·실명은 gdcup_payouts(owner 전용)에만 존재해야 한다. 그런데 시즌2 레거시 행은
// members jsonb 안에 bank/account/holder가 남아 있어(구 /api/gdcup-apply가 거기 저장),
// 그대로 내려가면 인증 없는 정적 페이지(gdcup-admin.html)가 쓰는 공유 키만으로 계좌가 열람된다.
// 화면이 안 그려도 응답 본문에 있으면 노출이다 → 서버에서 잘라낸다.
function sanitizeMembers(members) {
  return (Array.isArray(members) ? members : []).map((m) => ({
    name: (m && m.name) || "", ign: (m && m.ign) || "", tier: (m && m.tier) || "",
    peak: (m && m.peak) || "", dmg: (m && m.dmg) || "", discord: (m && m.discord) || "",
  }));
}

// ── 예비인원·교체 일정 ────────────────────────────────────────────────
// BPI는 확정 4인으로 동결한다(반복 확인된 오너 방침). 예비는 킬 귀속·운영 안내용이고
// 판정에는 절대 들어가지 않는다 — 그래서 별도 컬럼에 두고 members를 건드리지 않는다.
// 계좌·실명은 여기에도 담지 않는다. gdcup_payouts(owner 전용) 경계를 그대로 따른다.
function sanitizeReserves(v) {
  const clip = (x, n) => String(x == null ? "" : x).slice(0, n);
  return (Array.isArray(v) ? v : []).slice(0, 8).map((r) => ({
    ign: clip(r && r.ign, 40), tier: clip(r && r.tier, 4), peak: clip(r && r.peak, 10),
    dmg: clip(r && r.dmg, 6), availFrom: clip(r && r.availFrom, 12),
    discord: clip(r && r.discord, 40), note: clip(r && r.note, 120),
  }));
}
// 시간순 정렬. "22:30" 같은 문자열이라 사전순 = 시간순이지만, 빈 값이 섞이면
// 순서가 무너져서 빈 값을 뒤로 보낸다. 완료분은 같은 시각이라도 계획 뒤에 둔다.
function sortRosterLog(v) {
  const clip = (x, n) => String(x == null ? "" : x).slice(0, n);
  return (Array.isArray(v) ? v : []).slice(0, 40).map((r) => ({
    type: (r && r.type) === "done" ? "done" : "planned",
    at: clip(r && r.at, 12), out: clip(r && r.out, 40), in: clip(r && r.in, 40),
    note: clip(r && r.note, 120), doneAt: clip(r && r.doneAt, 40),
  })).sort((a, b) => {
    // localeCompare는 쓰지 않는다 — ICU 콜레이션에서 "~" 센티널이 숫자보다 앞으로 가서
    // 시각 없는 항목이 목록 맨 위로 튀었다. "HH:MM"은 제로패딩이라 문자열 비교면 충분하다.
    const ae = a.at ? 0 : 1, be = b.at ? 0 : 1;
    if (ae !== be) return ae - be;                       // 시각 없는 건 항상 뒤
    if (a.at !== b.at) return a.at < b.at ? -1 : 1;
    return a.type === b.type ? 0 : a.type === "planned" ? -1 : 1;
  });
}

app.get("/api/gdcup-admin-list", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.SUPABASE_URL) return res.json({ teams: [] });
    const sf = req.query.season ? `&season=eq.${gdSeason(req.query.season)}` : "";
    const rows = await sbSelect("gdcup_apps", `select=id,team_name,slogan,members,bpi,weight,contact,status,season,created_at,verified_at,reserves,roster_log${sf}&order=created_at.asc`);
    // verified: 확정 시 서버 tier 재검증 통과 여부 (강제확정은 verified_at null → false)
    // 멤버별 pubgOk: 마지막 재검증에서 PUBG 조회가 됐는지(members에 새겨둔 값).
    // 등록계(clan_registry) 대조는 여기서 쓰지 않는다 — 용병은 등록계 대상이 아니라
    // "미등록"이 정상인데도 경고로 읽혀 오해를 만들었다(오너 지적). 확정 판단에 필요한 건
    // "PUBG에서 이 닉이 잡히는가" 하나뿐이다.
    const teams = rows.map((r) => {
      const raw = Array.isArray(r.members) ? r.members : [];
      const members = sanitizeMembers(raw).map((m, i) => ({
        ...m,
        // pubgState: "ok" | "no_season" | "not_found". null = 아직 검증 안 함.
        // 구 데이터(pubgOk만 있음)도 읽을 수 있게 폴백을 둔다.
        pubgState: (raw[i] && raw[i].pubgState)
          || (raw[i] && raw[i].pubgOk != null ? (raw[i].pubgOk ? "ok" : "not_found") : null),
        pubgAt: (raw[i] && raw[i].pubgAt) || null,
        // 판정 근거(신고값과 구분해 표시하기 위함). sanitizeMembers는 화이트리스트라 여기서 되붙인다.
        pubgDmgSource: (raw[i] && raw[i].pubgDmgSource) || null,
        pubgJudgeDmg: (raw[i] && raw[i].pubgJudgeDmg) ?? null,
        pubgRankedDmg: (raw[i] && raw[i].pubgRankedDmg) ?? null,
        pubgRankedRounds: (raw[i] && raw[i].pubgRankedRounds) ?? null,
        pubgSeasonSource: (raw[i] && raw[i].pubgSeasonSource) || null,
        pubgPending: !!(raw[i] && raw[i].pubgPending),
      }));
      return { ...r, verified: !!r.verified_at, members,
        // 예비·교체는 계좌·실명을 담지 않는다(gdcup_payouts 전용 경계 그대로).
        reserves: sanitizeReserves(r.reserves), rosterLog: sortRosterLog(r.roster_log),
        // 조치가 필요한 건 not_found 뿐 — no_season은 참가 가능한 정상 상태다.
        pubgFailed: members.filter((m) => m.pubgState === "not_found").length,
        pubgNoSeason: members.filter((m) => m.pubgState === "no_season").length,
        // S급 보류 인원 — 0이 아니면 운영진 확인 전이다. 조용히 확정으로 넘어가면 안 된다.
        pubgPending: members.filter((m) => m.pubgPending).length };
    });
    res.json({ teams });
  } catch (e) { res.status(500).json({ error: "server_error" }); }
});
// 입금 확정 / 신청대기 / 취소 + 디코 알림
// verifyTeamTiers 결과를 members에 새겨 목록에서 바로 보이게 한다.
// 이게 없으면 확정 전까지 PUBG 조회 성공 여부를 알 방법이 없어, 등록계 미등록을
// 대리 지표로 쓰게 된다 — 등록계는 용병에게 애초에 해당이 없어 오해를 만든다.
// pubgState 3단계 — 계정 존재와 시즌 기록 유무는 별개 문제다.
//   "ok"        조회 성공 + 판정 가능
//   "no_season" 계정은 있으나 최근 두 시즌 기록 없음 → 참가 가능, 신고 tier 유지
//   "not_found" 어느 플랫폼에서도 닉을 못 찾음 → 닉 수정 필요
function stampPubgVerify(members, v) {
  const at = new Date().toISOString();
  const byIdx = new Map((v?.members || []).map((m) => [m.idx, m]));
  return (members || []).map((m, i) => {
    const r = byIdx.get(i);
    if (!r) return m;
    const state = r.accountFound === false || (!r.accountFound && !r.serverTier && r.seasonDataAvailable == null)
      ? "not_found"
      : (r.seasonDataAvailable === false ? "no_season" : "ok");
    return { ...m, pubgState: state, pubgOk: state === "ok",
      pubgTier: r.serverTier || null, pubgAt: at,
      // 판정 근거 스냅 — 검증은 재조회가 비싸므로(멤버당 20초) 결과를 새겨둔다.
      pubgDmgSource: r.damageSource || null,      // "ranked" | "sample"
      pubgJudgeDmg: r.judgeDamage ?? null,        // 실제 판정에 쓰인 평딜
      pubgRankedDmg: r.rankedAvgDamage ?? null,
      pubgRankedRounds: r.rankedRounds ?? null,
      // 어느 시즌 데이터로 판정했나("current"|"previous") — §5-4 산정 창 사후 판별의 정본.
      pubgSeasonSource: r.seasonSource || null,
      // S급 보류(표본 부족 딜로 S 경계 도달 — 자동 확정 안 함, 신고 tier 유지 중).
      pubgPending: !!r.judgmentPending,
      pubgLowConfidence: !!r.lowConfidence };
  });
}

// 확정 라우트 리밋은 두 겹이다.
//  · 바깥 30/분 — 인증 검사보다 앞에 둬 어드민키 브루트포스를 묶는다. 모든 호출에 적용.
//  · 안쪽  8/분 — PUBG 쿼터 보호. 실제로 PUBG를 타는 호출에만 적용(gdConfirmPubgGate).
//
// 나누는 이유: 아래 핸들러는 status==="confirmed" && !force 일 때만 verifyTeamTiers()로
// PUBG를 탄다. 취소(cancelled)·되돌리기(applied)·강제확정(force)은 쿼터를 전혀 쓰지 않는데
// 예전엔 같은 2/분에 묶여 있었다. 쿼터 보호가 명분인 리밋이 쿼터를 안 쓰는 동작까지 막았다.
//
// 8/분 근거: 16팀 기준. 검증 1회는 VERIFY_PACE_MS(20초)×(멤버수-1)이라 4인팀이면 서버에서만
// 60초가 걸려, 순차 운영으로는 분당 1회를 넘기기 어렵다. 8은 503→강제확정 경로가 요청을
// 2회 쓰는 것과 운영진 2~3명 동시 진행까지 감안한 여유다. (기존 2/분은 16팀 확정에 최소
// 8분을 강제했고, 503 경로 한 번이면 그 자리에서 버킷이 말랐다.)
//
// 트레이드오프: 브루트포스 상한이 분당 2회에서 30회로 올라간다. 어드민키가 노출된 상태라
// 리밋은 애초에 2차 방어였고, 본선 당일 운영이 막히는 쪽이 실제 손해가 크다고 판단했다.
const gdConfirmPubgLimit = limit("gdConfirmPubg", 8, 60_000);
function gdConfirmPubgGate(req, res, next) {
  const b = req.body || {};
  // 아래 핸들러의 status/force 판정과 같은 식을 쓴다. 한쪽만 바뀌면 리밋이 어긋난다.
  const status = b.status === "applied" ? "applied" : (b.status === "cancelled" ? "cancelled" : "confirmed");
  const force = b.force === 1 || b.force === true;
  // 수동 티어 모드에서는 확정이 PUBG를 아예 안 탄다 — 쿼터 보호 리밋을 걸 이유가 없다.
  // (걸어두면 오너가 12팀을 연달아 확정할 때 8회에서 막힌다.)
  if (GDCUP_MANUAL_TIER) return next();
  if (status === "confirmed" && !force) return gdConfirmPubgLimit(req, res, next);
  return next();
}
app.post("/api/gdcup-confirm", limit("gdConfirm", 30, 60_000), gdConfirmPubgGate, async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const status = b.status === "applied" ? "applied" : (b.status === "cancelled" ? "cancelled" : "confirmed");
    const force = b.force === 1 || b.force === true;

    // ── 확정 시 서버 재검증 ──
    // admin은 예전부터 "확정 시 서버가 재검증한다"고 안내하고 409/503 처리까지 갖고 있었는데
    // 정작 서버에 검증이 없었다. verified_at도 어디에서도 쓰이지 않아 모든 팀이 영구 '미검증'
    // 표시였다. 여기서 실제로 검증하고 결과를 남긴다.
    const patch = { status };
    // 수동 티어 모드: 확정은 재판정이 아니라 박제다. 저장된 tier·bpi·weight를 그대로 두고
    // 시각만 남긴다. PUBG를 안 타므로 60초 대기도 사라지고, API 장애로 확정이 막히지도 않는다.
    if (status === "confirmed" && GDCUP_MANUAL_TIER) {
      patch.verified_at = new Date().toISOString();
    } else if (status === "confirmed" && !force) {
      const cur0 = (await sbSelect("gdcup_apps",
        `select=id,season,members,bpi&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];
      if (!cur0) return res.status(404).json({ error: "team_not_found" });
      const season0 = gdSeason(cur0.season);
      const mem0 = Array.isArray(cur0.members) ? cur0.members : [];
      const v = await verifyTeamTiers({ members: mem0, season: season0 });
      if (v.apiFailed) {
        return res.status(503).json({ error: "pubg_unavailable",
          message: "PUBG API 장애로 검증 불가 — 잠시 후 재시도하거나 강제확정하세요" });
      }
      const stamped = stampPubgVerify(mem0, v);
      if (!v.ok) {
        // 검증 실패여도 조회 결과는 남긴다 — 어느 닉이 문제인지 목록에서 보여야 고칠 수 있다.
        await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, { members: stamped });
        return res.status(409).json({ error: "verify_failed", reasons: v.reasons, members: v.members });
      }
      const svMembers = stamped.map((m, i) => ({ ...m, tier: v.members[i]?.serverTier || m.tier }));
      const sv = validateTeamComposition(svMembers, season0);
      patch.members = svMembers;
      patch.bpi = sv.teamBpi;
      patch.weight = gdcupWeight(sv.teamBpi, season0, sv.sCount);
      patch.verified_at = new Date().toISOString();
      // 판정 근거 영구 스냅(멤버별 seasonSource·딜 소스·보류 여부) — §5-4 산정 창 사후
      // 판별의 정본. verify_json 컬럼은 DDL·REQUIRED_SCHEMA에 있었지만 기록하는 코드가
      // 없었다(2026-08-25 실측) — 여기서부터 기록한다. PII 없음(ign·판정 수치뿐).
      patch.verify_json = { at: patch.verified_at, forced: false, members: v.members };
    } else if (status === "confirmed" && force) {
      // 강제확정 구분 — verified_at은 남기지 않는다(검증 미통과). DDL 주석 정본:
      // "강제확정은 verified_at null + verify_json.forced=true 로 구분된다."
      patch.verify_json = { at: new Date().toISOString(), forced: true };
    }
    const updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, patch);
    const team = Array.isArray(updated) ? updated[0] : updated;
    const WEBHOOK = process.env.GDCUP_DEPOSIT_WEBHOOK;
    if (WEBHOOK && team && status === "confirmed") {
      const embed = {
        title: "✅ 참가 확정 - " + (team.team_name || ""),
        color: 0x10b981,
        description: "참가가 확정되었습니다.",
        ...(isKillnaegi(team.season) ? {} : { footer: { text: "팀 BPI " + (team.bpi != null ? team.bpi : "-") } }),
        timestamp: new Date().toISOString(),
      };
      try { await fetch(WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: (process.env.GDCUP_PING ? process.env.GDCUP_PING + " " : "") + "✅ 참가 확정", embeds: [embed] }) }); } catch (e) { console.error("deposit_webhook", e.message); }
    }
    res.json({ ok: true, status });
  } catch (e) { console.error("gdcup_confirm_error", e); res.status(500).json({ error: "server_error" }); }
});

// 운영진 — 예비인원·교체 일정 저장 (BPI·weight·members·status 무접촉)
// 확정 팀도 자유롭게 고칠 수 있다. 확정=박제는 "티어·BPI를 안 건드린다"는 뜻이고,
// 교체 일정은 본선 중에 계속 바뀌는 운영 정보라 잠그면 쓸 수가 없다.
app.post("/api/gdcup-reserves", limit("gdReserves", 30, 60_000), async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const cur = (await sbSelect("gdcup_apps", `select=id&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];
    if (!cur) return res.status(404).json({ error: "team_not_found" });
    const patch = {};
    if (b.reserves !== undefined)  patch.reserves   = sanitizeReserves(b.reserves);
    if (b.rosterLog !== undefined) patch.roster_log = sortRosterLog(b.rosterLog);
    if (!Object.keys(patch).length) return res.status(400).json({ error: "nothing_to_update" });
    const updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, patch);
    const t = Array.isArray(updated) ? updated[0] : updated;
    res.json({ ok: true, reserves: sanitizeReserves(t && t.reserves), rosterLog: sortRosterLog(t && t.roster_log) });
  } catch (e) { console.error("gdcup_reserves", e); res.status(500).json({ error: "server_error" }); }
});

// 운영진 — 교체 실행 처리. 계획 한 건을 done으로 바꾸고 실제 시각을 남긴다.
// 인덱스가 아니라 내용으로 찾는다 — 목록이 시간순 정렬되어 인덱스가 흔들린다.
app.post("/api/gdcup-swap-done", limit("gdSwap", 30, 60_000), async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const cur = (await sbSelect("gdcup_apps", `select=id,roster_log&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];
    if (!cur) return res.status(404).json({ error: "team_not_found" });
    const key = (r) => `${r.at}|${r.out}|${r.in}`;
    const want = `${b.at || ""}|${b.out || ""}|${b.in || ""}`;
    const log = sortRosterLog(cur.roster_log);
    const i = log.findIndex((r) => r.type === "planned" && key(r) === want);
    if (i < 0) return res.status(404).json({ error: "plan_not_found", message: "해당 교체 계획을 찾지 못했습니다 — 새로고침 후 다시 시도하세요" });
    log[i] = { ...log[i], type: "done", doneAt: new Date().toISOString() };
    const updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, { roster_log: log });
    const t = Array.isArray(updated) ? updated[0] : updated;
    res.json({ ok: true, rosterLog: sortRosterLog(t && t.roster_log) });
  } catch (e) { console.error("gdcup_swap_done", e); res.status(500).json({ error: "server_error" }); }
});

// 운영진 — 팀 멤버 티어 수정 + BPI·가중치 자동 재계산
// 분당 10회 — verify=true일 때만 PUBG를 타고, 닉 정정은 반복이 잦아 여유를 둔다.
app.post("/api/gdcup-edit", limit("gdEdit", 10, 60_000), async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const clip = (v, n) => String(v || "").slice(0, n);
    // 계좌·실명은 여기 저장하지 않는다 — gdcup_payouts(owner 전용) 전용.
    // #42에서 /api/gdcup-apply만 고치고 이 경로를 놓쳐, 팀 수정 시 members에 계좌가
    // 되살아나던 문제를 막는다. 기존 레거시 값은 이 수정 시점에 제거된다.
    const members = Array.isArray(b.members) ? b.members.slice(0, 4).map(m => ({ name: clip(m.name, 30), ign: clip(m.ign, 40), tier: clip(m.tier, 4), peak: clip(m.peak, 10), dmg: clip(m.dmg, 6), discord: clip(m.discord, 40) })) : [];
    const cur = (await sbSelect("gdcup_apps", `select=id,season,bpi,audit&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];
    if (!cur) return res.status(404).json({ error: "team_not_found" });
    const teamSeason = gdSeason(cur.season);
    const validation = validateTeamComposition(members, teamSeason);
    // 상한은 #132에서 권장으로 바뀌었는데(apply·add-member) 이 경로만 422로 남아 있었다.
    // 운영진이 티어를 S로 고치는 순간 저장이 막혀서 — 티어 조정 자체가 불가능해진다.
    // 세 경로를 같은 계약으로 맞춘다: 막지 않되, 초과 사실은 audit에 남긴다.
    const capWarnings = validation.ok ? [] : validation.reasons;
    const bpi = validation.teamBpi;
    const weight = gdcupWeight(bpi, teamSeason, validation.sCount);
    // #120: 선택적 contact 문자열 갱신(trim · 최대 100자 · 감사 기록 포함 · 응답/웹훅/감사 원문 미노출)
    const built = gdcupHelpers.buildGdcupEditPatch({
      cur, members, bpi, weight, capWarnings,
      contactRaw: b.contact, approvedBy: b.approvedBy, reason: b.reason,
    });
    if (built.error) return res.status(400).json({ error: built.error });
    const patch = built.patch;
    let updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, patch);
    let team = Array.isArray(updated) ? updated[0] : updated;

    // ── verify=true: 저장 직후 서버가 tier를 재도출한다(닉 정정 흐름 전용) ──
    // 닉을 고치는 이유가 "PUBG에서 안 잡히던 걸 잡히게" 하는 것이라, 저장만 하고 끝내면
    // 확정 버튼을 누를 때까지 고쳐졌는지 알 수 없다. 확정과 같은 verifyTeamTiers를 써서
    // 판정 이원화를 만들지 않는다. 멤버당 20초 페이싱이라 4명이면 ~60초 걸린다.
    // 저장 자체는 이미 끝났으므로, 검증이 실패해도 닉 정정은 남는다.
    let verify = null;
    if (b.verify === true) {
      try {
        const v = await verifyTeamTiers({ members, season: teamSeason });
        verify = {
          apiFailed: !!v.apiFailed,
          members: (v.members || []).map((m) => ({
            idx: m.idx, ign: m.ign,
            serverTier: m.serverTier || null,
            found: !!m.serverTier,
            clientTier: m.clientTier || null,
            mismatch: !!m.mismatch,
            // S급 보류 — found=false와 구분해야 한다(닉은 잡혔고 판정만 보류).
            pending: !!m.judgmentPending,
          })),
          notFound: (v.reasons || []).filter((r) => r.code === "player_not_found").map((r) => r.ign),
          ok: !!v.ok, serverBpi: v.serverBpi ?? null, reasons: v.reasons || [],
        };
        // 조회 결과는 성공·실패 무관하게 members에 새긴다 — 어느 닉이 문제인지
        // 목록에서 바로 보여야 고칠 수 있다(닉 수정 → 저장의 순환이 여기서 닫힌다).
        const stamped = stampPubgVerify(members, v);
        // 서버 판정 tier 반영은 전원 조회 성공했을 때만.
        // 일부만 잡히는 중간 상태에서 덮어쓰면 아직 못 찾은 멤버의 신고값이 소리 없이 사라진다.
        // 수동 티어 모드: 조회는 그대로 하되(닉 오류·카카오 계정 판별에 필요) 서버 판정을
        // tier에 반영하지 않는다. 반영해버리면 오너가 방금 고른 값이 저장 직후 사라진다.
        if (GDCUP_MANUAL_TIER) {
          if (!v.apiFailed) {
            updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, { members: stamped });
            team = Array.isArray(updated) ? updated[0] : updated;
          }
          verify.applied = false;
          verify.manualTier = true;          // 프론트가 "서버 판정 미반영"을 설명할 수 있게
        } else if (!v.apiFailed && verify.notFound.length === 0 && v.members.length === members.length) {
          const svMembers = stamped.map((m, i) => ({ ...m, tier: v.members[i].serverTier || m.tier }));
          const sv = validateTeamComposition(svMembers, teamSeason);
          const svPatch = { members: svMembers, bpi: sv.teamBpi, weight: gdcupWeight(sv.teamBpi, teamSeason, sv.sCount) };
          updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, svPatch);
          team = Array.isArray(updated) ? updated[0] : updated;
          verify.applied = true;
          verify.teamBpi = sv.teamBpi;
          verify.teamSCount = sv.sCount;      // 응답 weight 재계산에 필요 — S 누진이 붙는다
          verify.teamOk = sv.ok;
          verify.teamReasons = sv.reasons;
        } else {
          if (!v.apiFailed) {
            updated = await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(b.id)}`, { members: stamped });
            team = Array.isArray(updated) ? updated[0] : updated;
          }
          verify.applied = false;
        }
      } catch (e) {
        console.error("gdcup_edit_verify", e?.message);
        verify = { error: "verify_failed", message: String(e?.message || e).slice(0, 120) };
      }
    }
    // 디코 참가팀명단 채널에 '정정' 카드 자동 게시
    const LISTWH = process.env.GDCUP_LIST_WEBHOOK;
    if (LISTWH && team) {
      const fm = (members || []).filter(function (m) { return m.ign; });
      const plines = fm.map(function (m, i) { return (i === 0 ? "👑 " : "") + (m.ign || "-") + (m.tier ? (" (" + m.tier + ")") : ""); }).join(" · ");
      const recruitLine = (fm.length > 0 && fm.length < 4) ? ("\n🔍 **용병 " + (4 - fm.length) + "명 모집중**") : "";
      const pembed = {
        title: "✏️ 팀 정보 수정됨 — " + (team.team_name || ""),
        color: 0xf5c518,
        description: (plines || "") + recruitLine,
        ...(isKillnaegi(teamSeason) ? {} : { fields: [{ name: "팀 BPI", value: String(bpi) + " (가중치 ×" + weight + ")", inline: true }] }),
        timestamp: new Date().toISOString(),
      };
      const editMsg = isKillnaegi(teamSeason) ? "✏️ 팀 정보가 수정됐어요" : "✏️ 팀 티어가 수정됐어요 (최신 BPI 반영)";
      try { await fetch(LISTWH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: (process.env.GDCUP_PING ? process.env.GDCUP_PING + " " : "") + editMsg, embeds: [pembed] }) }); } catch (e) { console.error("gdcup_edit_webhook", e.message); }
    }
    // verify가 서버 판정을 반영했으면 그 값이 최신 — 프론트에 재조회를 요구하지 않는다.
    const finalBpi = (verify && verify.applied) ? verify.teamBpi : bpi;
    const finalSCount = (verify && verify.applied) ? verify.teamSCount : validation.sCount;
    // 서버 판정이 반영됐으면 경고도 그 판정 기준이어야 한다 — 저장값과 경고가 어긋나지 않게.
    const finalWarn = (verify && verify.applied) ? (verify.teamReasons || []) : capWarnings;
    res.json({ ok: true, bpi: finalBpi, weight: gdcupWeight(finalBpi, teamSeason, finalSCount), verify,
      capWarnings: finalWarn.map(capWarnText), capOk: finalWarn.length === 0 });
  } catch (e) { console.error("gdcup_edit_error", e); res.status(500).json({ error: "server_error" }); }
});

// 운영진 — 현재 모집 현황(용병 모집팀 + 대기 솔로)을 디코 채널에 게시 (?season 기본 2)
// ── 기신청 팀 일괄 재판정 ──────────────────────────────────
// 팀의 members[].tier는 신청 시점 클라 판정값이 그대로 굳는다. 확정(gdcup-confirm)이나
// 수정(gdcup-edit?verify)을 거치기 전까지 재판정되지 않으므로, 판정 기준이 바뀌면
// (예: 일겜→경쟁전 전환) 기신청 팀은 구 기준 값을 계속 들고 있다.
// 팀마다 확정을 다시 누르는 것 말고 전수 재계산 경로가 없어서 추가한다.
//
// PUBG 10 RPM: verifyTeamTiers가 멤버당 20초 페이싱이라 4팀×4명이면 ~5분.
// 요청은 즉시 202로 반환하고 백그라운드에서 돈다. 진행상황은 GET으로 조회.
let REVERIFY = { running: false, startedAt: null, done: 0, total: 0, results: [], error: null };
app.post("/api/gdcup-reverify", async (req, res) => {
  if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
  // 수동 티어 모드에서는 전수 재판정 자체를 막는다. 이 라우트는 존재 목적이 tier 일괄
  // 덮어쓰기라, "확정 팀만 제외"로는 의미가 없다(본선 시점엔 전 팀이 확정 상태다).
  if (GDCUP_MANUAL_TIER) return res.status(423).json({ error: "manual_tier_mode",
    message: "티어 수동 통제 중 — 전수 재판정은 비활성화됐습니다. 되돌리려면 env GDCUP_AUTO_TIER=1" });
  if (!process.env.PUBG_API_KEY) return res.status(503).json({ error: "pubg_disabled" });
  if (REVERIFY.running) return res.status(409).json({ error: "already_running", ...REVERIFY });
  const season = gdSeason(req.query.season);
  const dryRun = String(req.query.dry) === "1";      // 저장 없이 판정만 — 영향 미리보기
  res.status(202).json({ started: true, season, dryRun, note: "멤버당 ~20초. GET /api/gdcup-reverify 로 진행상황 확인" });

  REVERIFY = { running: true, startedAt: new Date().toISOString(), done: 0, total: 0, results: [], error: null, season, dryRun };
  (async () => {
    try {
      const teams = await sbSelect("gdcup_apps",
        `select=id,team_name,members,bpi,status&season=eq.${season}&status=neq.cancelled&order=created_at.asc`);
      REVERIFY.total = teams.length;
      for (const t of teams) {
        const mem = Array.isArray(t.members) ? t.members : [];
        try {
          const v = await verifyTeamTiers({ members: mem, season });
          if (v.apiFailed) {
            REVERIFY.results.push({ team: t.team_name, skipped: "pubg_unavailable" });
          } else {
            const stamped = stampPubgVerify(mem, v);
            // 판정이 나온 멤버만 tier 교체. 못 찾았거나 시즌기록 없는 멤버는 신고값 유지.
            const next = stamped.map((m, i) => ({ ...m, tier: v.members[i]?.serverTier || m.tier }));
            const sv = validateTeamComposition(next, season);
            const changed = next.filter((m, i) => m.tier !== (mem[i] || {}).tier)
              .map((m, i2) => m.ign);
            if (!dryRun) {
              await sbPatch("gdcup_apps", `id=eq.${encodeURIComponent(t.id)}`,
                { members: next, bpi: sv.teamBpi, weight: gdcupWeight(sv.teamBpi, season, sv.sCount) });
            }
            REVERIFY.results.push({
              team: t.team_name, bpiBefore: t.bpi ?? null, bpiAfter: sv.teamBpi,
              ok: sv.ok, reasons: sv.reasons, changedMembers: changed,
              notFound: (v.reasons || []).filter((r) => r.code === "player_not_found").map((r) => r.ign),
              noSeason: (v.reasons || []).filter((r) => r.code === "no_season_data").map((r) => r.ign),
            });
          }
        } catch (e) {
          REVERIFY.results.push({ team: t.team_name, error: String(e?.message || e).slice(0, 120) });
        }
        REVERIFY.done++;
      }
    } catch (e) {
      REVERIFY.error = String(e?.message || e).slice(0, 200);
    } finally { REVERIFY.running = false; REVERIFY.finishedAt = new Date().toISOString(); }
  })();
});
app.get("/api/gdcup-reverify", (req, res) => {
  if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
  res.json(REVERIFY);
});

app.post("/api/gdcup-board", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.SUPABASE_URL) return res.json({ ok: false, error: "no_db" });
    const WH = process.env.GDCUP_BOARD_WEBHOOK || process.env.GDCUP_LIST_WEBHOOK;
    if (!WH) return res.json({ ok: false, error: "no_webhook" });
    const season = gdSeason(req.body && req.body.season);
    const teams = await sbSelect("gdcup_apps", `select=team_name,members,bpi,status&status=neq.cancelled&season=eq.${season}&order=created_at.asc`);
    const solos = await sbSelect("gdcup_solos", `select=ign,tier,discord,status&status=neq.cancelled&season=eq.${season}&order=created_at.asc`);
    const kn = isKillnaegi(season);
    const recruiting = teams.filter(function (t) { const fm = (t.members || []).filter(function (m) { return m.ign; }); return fm.length > 0 && fm.length < 4; });
    const teamLines = recruiting.map(function (t) { const fm = (t.members || []).filter(function (m) { return m.ign; }); return "🎮 **" + t.team_name + "** · 🔍 용병 " + (4 - fm.length) + "명 (현재 " + fm.length + "/4" + (kn ? "" : ", BPI " + (t.bpi != null ? t.bpi : "-")) + ")"; }).join("\n") || "_모집중인 팀 없음_";
    const waiting = solos.filter(function (s) { return s.status !== "matched"; });
    const soloLines = waiting.map(function (s) { return "🙋 " + s.ign + (s.tier ? " (" + s.tier + ")" : "") + (s.discord ? " · @" + s.discord : ""); }).join("\n") || "_대기 솔로 없음_";
    const embed = {
      title: "📋 " + (kn ? KILLNAEGI_LABEL : "G드컵 시즌" + season) + " — 현재 모집 현황",
      color: 0xf5c518,
      fields: [
        { name: "🔍 용병 모집중인 팀 (" + recruiting.length + ")", value: teamLines.slice(0, 1000), inline: false },
        { name: "🙋 팀 찾는 솔로/용병 (" + waiting.length + ")", value: soloLines.slice(0, 1000), inline: false },
      ],
      footer: { text: "신청 → 신청 페이지" },
      timestamp: new Date().toISOString(),
    };
    await fetch(WH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "📋 지금 같이 할 팀·사람 찾는 현황이에요!", embeds: [embed] }) });
    res.json({ ok: true, teams: recruiting.length, solos: waiting.length });
  } catch (e) { console.error("gdcup_board_error", e); res.status(500).json({ error: "server_error" }); }
});

// ===== G드컵 스코어 (공개 조회 / 운영진 저장·게시) =====
// [제거됨] /api/gdcup-scores-save (레거시 gdcup_state r1/r2/r3 3라운드 수동 집계) —
//   양 repo 프론트에서 호출처 없음(dead code). 실집계는 gdcup_scores 테이블 + /api/gdcup-scores로 대체됨.
//   r1/r2/r3 3라운드 하드코딩이라 시즌3(5라운드)와도 불일치. gdcup_state 테이블은 방치(무해).

// ===== G드컵 솔로/용병 (혼자 신청 + 자리부족 모집) =====
// 비-취소 팀들의 멤버 ign 집합(소문자) — 솔로 구직 자동 정리에 사용 (?season 스코프 가능)
async function gdcupRosterIgnSet(season) {
  const set = new Set();
  try {
    const sf = season ? `&season=eq.${season}` : "";
    const teams = await sbSelect("gdcup_apps", `select=members&status=neq.cancelled${sf}`);
    (teams || []).forEach(function (t) {
      (t.members || []).forEach(function (m) {
        const ign = (m && m.ign) ? String(m.ign).trim().toLowerCase() : "";
        if (ign) set.add(ign);
      });
    });
  } catch (e) { console.error("gdcup_roster_set", e.message); }
  return set;
}
// 팀에 합류한 솔로를 자동 matched 처리 (구직란에서 빠지도록, fire-and-forget)
function gdcupReconcileSolos(rows, roster) {
  (rows || []).forEach(function (r) {
    if (r.id && r.status !== "matched" && r.status !== "cancelled"
        && roster.has(String(r.ign || "").trim().toLowerCase())) {
      sbPatch("gdcup_solos", `id=eq.${encodeURIComponent(r.id)}`, { status: "matched" }).catch(function () {});
    }
  });
}
app.get("/api/gdcup-solo-list", async (req, res) => {
  try {
    if (!process.env.SUPABASE_URL) return res.json({ solos: [], count: 0 });
    const season = gdSeason(req.query.season);
    const rows = await sbSelect("gdcup_solos", `select=id,kind,ign,tier,note,status,created_at&status=neq.cancelled&season=eq.${season}&order=created_at.asc`);
    const roster = await gdcupRosterIgnSet(season);
    gdcupReconcileSolos(rows, roster);
    const solos = rows.filter(function (r) {
      return r.status !== "matched" && !roster.has(String(r.ign || "").trim().toLowerCase());
    }).map(function (r) { return { kind: r.kind, ign: r.ign, tier: r.tier, note: r.note || "", status: r.status }; });
    res.json({ solos: solos, count: solos.length });
  } catch (e) { res.json({ solos: [], count: 0 }); }
});
app.post("/api/gdcup-solo", async (req, res) => {
  try {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
    if (rateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
    const b = req.body || {};
    const ign = String(b.ign || "").slice(0, 30);
    if (!ign) return res.status(400).json({ error: "no_ign" });
    const season = gdSeason(b.season);
    // 같은 시즌에 같은 닉으로 유효한 신청이 이미 있으면 한 건 더 넣지 않는다.
    // 팀 신청(/api/gdcup-apply)은 leader_discord로 기존 건을 찾아 수정하지만 솔로엔 그 대조가 없었고,
    // 9/26 킬내기에서 같은 닉 중복이 2쌍 들어왔다(간격 3.9초 · 5.5초) — 한 쌍은 수동 정리했다.
    // 대조는 PostgREST ilike 대신 JS에서 한다 — LIKE의 `_`가 GmI_mri 같은 닉에서 오탐을 만든다.
    const ignKey = ign.trim().toLowerCase();
    const seen = await sbSelect("gdcup_solos", `select=id,ign&season=eq.${season}&status=neq.cancelled`);
    if ((seen || []).some((r) => String(r.ign || "").trim().toLowerCase() === ignKey)) {
      return res.status(409).json({ error: "already_applied" });
    }
    const rec = {
      kind: b.kind === "short" ? "short" : "solo",
      ign: ign,
      tier: String(b.tier || "").slice(0, 20),
      discord: String(b.discord || "").slice(0, 60),
      note: String(b.note || "").slice(0, 200),
      status: "waiting",
      season: season,
      ip: ip,
    };
    const row = await sbInsert("gdcup_solos", rec);
    if (process.env.GDCUP_SOLO_WEBHOOK) {
      const PING = process.env.GDCUP_PING || "";
      const kindTxt = rec.kind === "short" ? "👥 팀원 부족 — 자리 모집" : "🙋 솔로 — 같이 할 팀 구함";
      const embed = {
        title: kindTxt, color: 0x5ac8fa,
        fields: [
          { name: "인게임닉", value: rec.ign || "-", inline: true },
          ...(isKillnaegi(rec.season) ? [] : [{ name: "티어", value: rec.tier || "-", inline: true }]),
          { name: "디스코드", value: rec.discord || "-", inline: true },
          { name: "한마디", value: rec.note || "-", inline: false },
        ],
        timestamp: new Date().toISOString(),
      };
      try { await fetch(process.env.GDCUP_SOLO_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: (PING ? PING + " " : "") + "🎮 새 용병/솔로 신청! 같이 할 사람 구해요", embeds: [embed] }) }); } catch (e) { console.error("solo_webhook", e.message); }
    }
    res.json({ ok: true, id: row && row.id });
  } catch (e) { console.error("solo_apply_error", e); res.status(500).json({ error: "server_error" }); }
});
// ── 킬내기 2회 솔로 신청(killrace-apply.cjs · GmI 소관) — 저장은 ops_state 줄들(DDL 없음). 계좌는 오너 로그인으로만 내려간다 ──
{
  // 신청 줄 이름은 회차 설정(killrace:applycfg · §1.23)의 round — 모듈이 요청마다 넘긴다. 안 넘기면 코드 기본값
  const applyKey = (suffix, round) => `killrace:${suffix}:${round || killraceApply.ROUND}`;
  const opsGet = async (key) => {
    const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
    return rows.length ? rows[0].value : null;
  };
  const opsPut = (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key");
  const api = killraceApply.createApplyApi({
    store: {
      load: (r) => opsGet(applyKey("apply", r)), save: (state, r) => opsPut(applyKey("apply", r), state),
      loadPay: (r) => opsGet(applyKey("applypay", r)), savePay: (pay, r) => opsPut(applyKey("applypay", r), pay),
      // 선수 소개 4칸(계약 §1.15) — 따로 한 줄. 소개를 저장할 때 명단 · 계좌 줄은 쓰지 않는다
      loadIntro: (r) => opsGet(applyKey("applyintro", r)), saveIntro: (intro, r) => opsPut(applyKey("applyintro", r), intro),
      // 참가 구분 · 외부 참가비 확인(계약 §1.16) — 각자 한 줄. 입금 안내 문구는 설정 줄(없으면 화면이 「디스코드에서 드려요」)
      loadKind: (r) => opsGet(applyKey("applykind", r)), saveKind: (kind, r) => opsPut(applyKey("applykind", r), kind),
      loadFee: (r) => opsGet(applyKey("applyfee", r)), saveFee: (fee, r) => opsPut(applyKey("applyfee", r), fee),
      loadInfo: () => opsGet("killrace:applyinfo"),
      loadCfg: () => opsGet("killrace:applycfg"),      // 회차 설정(§1.23) — 없으면 코드 기본값(6회 값)
    },
    // 외부 참가 보증금(앱 계약 §17) — 스위치 killrace:switches.deposit(기본 꺼짐 · 오너만 켬)
    depositOn: async () => killraceCoin.normSwitches(await opsGet(killraceCoin.SWITCH_KEY)).deposit,
    notifyOwner: async (text) => { const oid = process.env.MRI_OWNER_ID; if (!botClient || !oid) return false; try { const u = await botClient.users.fetch(String(oid)); await u.send(text); return true; } catch (_) { return false; } },
    // 신청한 플랫폼에서 닉을 다시 확인하고 경매 명단에 쓸 값(경쟁전 티어 · 평딜 · KDA)을 같이 받아 둔다
    lookup: async (platform, ign) => {
      const r = await computeBPI(platform, ign, false);
      const dmg = r.basis && r.basis.avgDamage != null ? r.basis.avgDamage : r.sample ? r.sample.avgDamage : null;
      return { ign: r.nickname, ranked: r.rankedTier || null, grade: r.suggested ? r.suggested.tier : null,
        avgDamage: dmg == null ? null : Number(dmg), kda: r.sample && r.sample.kda != null ? Number(r.sample.kda) : null };
    },
    isAdmin: gdcupAdmin, isOwner: gdcupIsOwner, rateLimited,
    notify: async (embed) => {
      if (!process.env.GDCUP_SOLO_WEBHOOK) return;
      await fetch(process.env.GDCUP_SOLO_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: [embed] }) });
    },
  });
  app.use("/api/killrace/apply", (req, res, next) => (process.env.SUPABASE_URL ? next() : res.status(503).json({ error: "db_disabled" })));
  api.mount(app);
  if (process.env.SUPABASE_URL) setInterval(() => { api.depositReminder().catch(() => {}); }, 60000).unref();
}
app.get("/api/gdcup-solo-admin", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    if (!process.env.SUPABASE_URL) return res.json({ solos: [] });
    const sf = req.query.season ? `&season=eq.${gdSeason(req.query.season)}` : "";
    const rows = await sbSelect("gdcup_solos", `select=id,kind,ign,tier,discord,note,status,season,created_at${sf}&order=created_at.asc`);
    const roster = await gdcupRosterIgnSet(req.query.season ? gdSeason(req.query.season) : null);
    gdcupReconcileSolos(rows, roster);
    // 팀 합류(matched)·로스터 포함자는 구직 관리에서 제외 (취소건은 그대로 노출)
    const solos = rows.filter(function (r) {
      if (r.status === "matched") return false;
      if (roster.has(String(r.ign || "").trim().toLowerCase())) return false;
      return true;
    });
    res.json({ solos: solos });
  } catch (e) { res.status(500).json({ error: "server_error" }); }
});
app.post("/api/gdcup-solo-status", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const status = ["waiting", "matched", "cancelled"].includes(b.status) ? b.status : "waiting";
    await sbPatch("gdcup_solos", `id=eq.${encodeURIComponent(b.id)}`, { status });
    res.json({ ok: true, status });
  } catch (e) { res.status(500).json({ error: "server_error" }); }
});
// 운영진 — 솔로 티어 표기 정리 (섭외용 명확화)
app.post("/api/gdcup-solo-tier", async (req, res) => {
  try {
    if (!gdcupAdmin(req)) return res.status(401).json({ error: "unauthorized" });
    const b = req.body || {};
    if (!b.id) return res.status(400).json({ error: "no_id" });
    const tier = String(b.tier || "").slice(0, 20);
    await sbPatch("gdcup_solos", `id=eq.${encodeURIComponent(b.id)}`, { tier });
    res.json({ ok: true, tier });
  } catch (e) { res.status(500).json({ error: "server_error" }); }
});

// ══ 공개 read API 2종 — gmi-progress·lesson-feedback 동적 전환용 (PII 정책: 2026-07-29 오너 승인) ══
// ① progress: 부분 마스킹 인게임닉("세**" · public-rows maskNick) ② feedback: 완전 익명("레슨생 A") + 본문 내
//   이름·디스코드 닉·배그 닉·별칭 사전 치환(사전을 못 읽으면 비움 · 9/30) ③ 트레이너 활동명 공개 ④ 익명화 전제 본문 전문.
// 서버측 마스킹만 신뢰(클라 0), 5분 캐시. 실패 시 프론트는 정적 폴백("기록 불러오는 중").
const PUB_CACHE = { prog: null, progAt: 0, feed: null, feedAt: 0 };
const PUB_TTL = 5 * 60 * 1000;
// [공개] 수강생 성장 기록 — 정기 추적(tracking) + 수강 성장 등록(baseline → after) · 올라간 기록만 · 닉 부분 마스킹 · 상위 20
//   계산은 public-rows.cjs progressPublic(순수 · 시험 scripts/public-rows.test.cjs). 사이트 「기록실」 · gmi-progress.html 이 쓴다.
app.get("/api/progress-public", async (_req, res) => {
  try {
    if (!process.env.SUPABASE_URL) return res.json({ updatedAt: null, students: [] });
    if (PUB_CACHE.prog && Date.now() - PUB_CACHE.progAt < PUB_TTL) return res.json(PUB_CACHE.prog);
    const snaps = [];
    for (let offset = 0; ; offset += 1000) {             // 매일 쌓인다 — 한 번에 자르지 않고 끝까지 읽는다
      const page = await sbSelect("student_snapshots",
        "select=student_id,player_name,platform,snapshot_type,season_id,tier,sub_tier,tier_index,rank_point,avg_damage,rounds_played,normal:raw->normal,created_at"
        + `&order=created_at.asc,id.asc&limit=1000&offset=${offset}`);
      snaps.push(...(page || []));
      if (!page || page.length < 1000) break;
    }
    const students = publicRows.progressPublic(snaps);
    // 단계별 카운트 — 어느 단계에서 0이 되는지 특정용(캐시 미스 시에만 출력, 5분 1회)
    console.log(`[progress_public] rows=${snaps.length}`
      + ` tracking=${new Set(snaps.filter((r) => r.snapshot_type === "tracking" && r.student_id != null).map((r) => r.student_id)).size}`
      + ` registered=${new Set(snaps.filter((r) => r.snapshot_type === "after").map((r) => `${r.player_name}|${r.platform}`)).size}`
      + ` out=${students.length}`);
    const out = { updatedAt: new Date().toISOString(), students };
    PUB_CACHE.prog = out; PUB_CACHE.progAt = Date.now();
    res.json(out);
  } catch (e) { console.error("progress_public", e?.message); res.json({ updatedAt: null, students: [] }); }
});

// [공개] 코칭 기록 — feedback(published=true) 최신 50건, 완전 익명 + 본문 사전 필터
app.get("/api/feedback-public", async (_req, res) => {
  try {
    if (!FB_PUBLISH_OPEN || !process.env.SUPABASE_URL) return res.json({ updatedAt: null, items: [] });
    if (PUB_CACHE.feed && Date.now() - PUB_CACHE.feedAt < PUB_TTL) return res.json(PUB_CACHE.feed);
    const rows = await sbSelect("feedback",
      "published=eq.true&select=trainer,student_alias,lesson_date,body,created_at" +
      "&order=lesson_date.desc,created_at.desc&limit=50");
    // 본문 필터 사전: 이름 · 디스코드 닉 · 배그 닉 · 별칭 전체(2자 이상 · 등장 시 "레슨생"으로 치환)
    //   사전을 못 읽으면 본문을 내리지 않는다(9/30 개인정보 점검 — 전에는 빈 사전으로 원문이 그대로 나갔다).
    let dict;
    try {
      const [st, al] = await Promise.all([
        sbSelect("students", "select=name,discord_nick,pubg_name"),
        sbSelect("student_aliases", "select=alias"),
      ]);
      dict = publicRows.scrubWords(st, al);
    } catch (e) { console.error("feedback_public_dict", e?.message); return res.json({ updatedAt: null, items: [] }); }
    const scrub = (txt) => publicRows.scrubText(txt, dict);
    // 응답 내 안정 별칭: student_alias 첫 등장 순서로 "레슨생 A·B·…"
    const seen = new Map();
    const items = (rows || []).map((r) => {
      const key = r.student_alias || "?";
      if (!seen.has(key)) seen.set(key, "레슨생 " + String.fromCharCode(65 + (seen.size % 26)) + (seen.size >= 26 ? Math.floor(seen.size / 26) : ""));
      return { alias: seen.get(key), trainer: r.trainer || null, date: r.lesson_date || String(r.created_at).slice(0, 10), summary: scrub(r.body) };
    });
    const out = { updatedAt: new Date().toISOString(), items };
    PUB_CACHE.feed = out; PUB_CACHE.feedAt = Date.now();
    res.json(out);
  } catch (e) { console.error("feedback_public", e?.message); res.json({ updatedAt: null, items: [] }); }
});

// ── G드컵 운영·신청 페이지를 API 서버가 직접 서빙 (2026-08-07 장애 대응) ─────
// GitHub Pages 배포가 죽고(Actions 인프라 장애) Vercel 미러도 404가 나면서
// 오너가 admin에 들어갈 방법이 없어졌다. 여기서 서빙하면 페이지와 API가 같은
// 오리진이라 CORS 자체가 성립하지 않고, 정적 호스팅 두 곳 어디에도 의존하지 않는다.
// 정본은 여전히 gmi-clancup — 이건 같은 파일을 한 경로 더 여는 것뿐이다.
// 본선 페이지 전체. Pages 배포가 죽어 있어 오늘 본선은 이 주소가 정본이다(오너 확정).
// 화이트리스트만 연다 — 디렉터리 통째 서빙(express.static)은 server.js·env까지 노출된다.
// 경로는 리터럴로 등록한다. Express 5가 ":p(a|b)" 패턴 문법을 제거해서, 패턴을 쓰면
// 의존성이 올라가는 순간 기동이 깨진다 — API와 디스코드 봇이 통째로 죽는 위험이다.
const nodePath = require("path");
const GDCUP_PAGES = [
  "gdcup-admin",   // 운영 — 팀 확정·티어·예비/교체
  "gdcup-score",   // 운영 — 라운드 점수 입력
  "gdcup-s3",      // 공개 — 시즌3 신청
  "gdcup-add",     // 공개 — 팀원 추가
  "results",       // 공개 — 순위표
  "kill-mvp",      // 방송 — 킬 MVP
  "overlay",       // 방송 — OBS 오버레이
  "scoreboard",    // 방송 — 점수판
  "team-brand",    // 공개 — 팀 브랜드 등록
  "roster",        // 공개 — 참가 명단
  "briefing",      // 공개 — 브리핑
  "gdcup-history", // 공개 — 아카이브 목록
  "gdcup-s2",      // 공개 — 시즌2 아카이브
  "toto",          // 공개 — 시청자 예측(FINAL 치킨팀). QR 유입, 모바일 우선
  "live",          // 운영 — 라이브 킬 트래커 입력(옵저버). 키 게이트
  "live-board",    // 방송 — 라이브 보드(OBS 브라우저 소스). 공개
  "staff-guide",   // 운영 — 운영진 매뉴얼. 키·개인정보 없음
  "gdcup-gifts",   // G드컵 — BBQ 황금올리브(뼈/순살) 선택 · 선물함 · 오너 일괄 지급
];
function sendGdcupPage(file) {
  return (req, res) => {
    res.setHeader("Cache-Control", "no-store");      // 구버전이 캐시에 남는 사고를 막는다
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.sendFile(nodePath.join(__dirname, file), (e) => {
      if (e && !res.headersSent) { console.error("gdcup_page", file, e.message); res.status(500).send("page_unavailable"); }
    });
  };
}
GDCUP_PAGES.forEach((n) => {
  const h = sendGdcupPage(n + ".html");
  app.get("/" + n, h);                               // 확장자 없는 주소
  app.get("/" + n + ".html", h);                     // 페이지 내부 상대링크가 쓰는 형태
});

const PORT = process.env.PORT || 3000;
// ── 피드백 월 원본(published=true) — 운영진 전용(9/30 개인정보 점검) ──
//   가명(닉 첫 글자) · 날짜 · 그룹 · 본문을 치환 없이 내린다. 공개 화면은 /api/feedback-public(레슨생 A · 본문 치환)만 쓴다.
app.get("/api/feedback", async (req, res) => {
  const u = getUser(req);
  if (!u || !u.isStaff) return res.status(403).json({ error: "staff_only" });
  try {
    if (!process.env.SUPABASE_URL) return res.json({ items: [] });
    const grp = (req.query.grp || "").toString().toUpperCase();
    const trainer = (req.query.trainer || "").toString();
    let q = "published=eq.true&select=id,trainer,grp,student_alias,lesson_date,body,created_at" +
            "&order=lesson_date.desc,created_at.desc&limit=200";
    if (["A", "B", "C"].includes(grp)) q += `&grp=eq.${grp}`;
    if (trainer) q += `&trainer=eq.${encodeURIComponent(trainer)}`;
    const rows = await sbSelect("feedback", q);
    res.json({ items: rows || [] });
  } catch (e) {
    console.error("feedback_api", e?.message);
    res.json({ items: [] });
  }
});

// ─── 토스페이먼츠 결제 승인 ───────────────────────────────
// 결제위젯 successUrl(payment-success.html)에서 paymentKey/orderId/amount를 받아 승인 확정 — 본체는 toss-confirm.cjs
//   정본 금액 검사(위변조 400) · 테스트 키(test_) 결제 isTest 분리 · 라이브 결제 시 신청(consults) 입금 완료(이틀 지난 미입금 알림에서 빠지고 신청 완료가 된다 · §9.64.9).
// env: TOSS_SECRET_KEY  (토스 개발자센터 > API 키 > 결제위젯 연동 키 > "시크릿 키")
//      ※ 시크릿 키는 절대 프론트/깃허브에 노출 금지. Railway 환경변수에만 저장.
//      DISCORD_APPLY_WEBHOOK (선택) — 결제 완료 시 운영진 채널 알림 재사용.
app.post("/api/payments/confirm", require("./toss-confirm.cjs").createTossConfirm({
  fetch: (...a) => fetch(...a), sbPatch, sbSelect,
  onConfirmed: (info) => paymentRoleGranter.grantForPayment(info).catch(() => {}),
}));
// 주말 자유반 · 통합반 4종 그로블 카드 결제 링크 슬롯(env GROBLE_LINK_WEEKEND* · GROBLE_LINK_COMBO — https:// 만 공개 · 미설정 시 빈 객체)
{
  const payreqIntake = require("./payreq-intake.cjs");
  const { links, bad } = payreqIntake.cardLinksFromEnv(process.env, payreqIntake.GROBLE_LINK_ENV_WEEKEND);
  const n = Object.keys(links).length;
  console.log(`[weekend-pay] 그로블 링크 ${n ? `켜짐(${n}개)` : "꺼짐"}` + (bad.length ? ` · 형식 틀림(https:// 아님): ${bad.join(", ")}` : ""));
  app.get("/api/payments/weekend-links", payreqIntake.createWeekendLinksHandler());
}

// ═══════════════════ Phase T1 · 전적 자동 스냅샷 (owner) ═══════════════════
// 기존 PUBG 파이프라인(pubgGet·findPlayer·currentSeasonId·tierIndex/Label) 재사용.
// students.pubg_* 연결 → 랭크 스냅샷 → student_snapshots(snapshot_type='tracking') 적재
// → 현 티어 전수 리포트 + 미등록 마스터+ 승급 후보. 10 RPM 보호 위해 계정당 페이싱.
// ※ 이 라우트들은 admin-panel 마운트(아래) 이전에 등록 → 읽기전용 미들웨어 미적용. 핸들러에서 owner 검증.
const sleepT = (ms) => new Promise((r) => setTimeout(r, ms));
const OWNER_IDS_T = (process.env.OWNER_DISCORD_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
function reqOwner(req) {
  const u = getUser(req);
  if (!u || !u.isStaff) return null;                        // null = 로그인·스태프 아님
  const owner = OWNER_IDS_T.includes(u.id) || u.id === process.env.MRI_OWNER_ID;
  return owner ? u : false;                                 // false = 스태프지만 owner 아님
}
// 계정ID 기준 현재 시즌 랭크 (딜량 포함) — snapshotStatsAt 변형(damageDealt 추가)
async function pubgRankedByAccount(platform, accountId) {
  const seasonId = await currentSeasonId(platform);
  let sq = null;
  try {
    const rd = await pubgGet(`/shards/${platform}/players/${accountId}/seasons/${seasonId}/ranked`, 1800000);
    const m = rd.data.attributes.rankedGameModeStats || {};
    const tpp = m["squad"], fpp = m["squad-fpp"];           // 공식 대회 기준 TPP 우선
    sq = (tpp && (tpp.roundsPlayed || 0) > 0) ? tpp : (fpp || tpp || null);
  } catch (_) { /* 랭크 미참여 시즌 */ }
  const tier = sq?.currentTier?.tier || null, subTier = sq?.currentTier?.subTier || null;
  const bestRP = sq?.bestRankPoint ?? null, rounds = sq?.roundsPlayed || 0, dmg = sq?.damageDealt ?? null;
  return {
    seasonId, tier, subTier, tierIdx: tierIndex(tier, bestRP), tierLabel: tierLabel(tier, subTier, bestRP),
    rankPoint: sq?.currentRankPoint ?? null, bestRP, rounds, kda: sq?.kda ?? null,
    avgKills: (rounds && sq?.kills != null) ? +(sq.kills / rounds).toFixed(2) : null,
    avgDamage: (rounds && dmg != null) ? Math.round(dmg / rounds) : null, hasRanked: !!sq,
  };
}
// account_id(안정키)로 현재 인게임 닉 조회 — 닉변 감지용(랭크 엔드포인트엔 name이 없음)
async function pubgNameByAccount(platform, accountId) {
  const d = await pubgGet(`/shards/${platform}/players/${accountId}`, 1800000);
  return d?.data?.attributes?.name || null;
}
// ── 승급 DM 수신자 해석 (관제탑 8/18 지시 2·4-6) ────────────────────────────
// 정본은 **세션 담당**이다. students.trainer_id로 보내면 장익교 승급 DM이 현태에게 가는데
// 35판을 진행한 건 준구다(§4.6 `docs/settlement-session-basis.md`). 통지는 금액을 만들지
// 않으므로 정산 전환(S4)을 기다리지 않고 먼저 세션 기준을 쓴다.
//   1) 최근 90일 실세션 최다 진행 → 2) 동률이면 최근 세션 → 3) 등록 담당 → 4) 학생 담당
// 개시잔액(created_by='seed')은 제외한다 — 54행이 7/19 하루에 몰려 있어 "최다"를 왜곡한다.
const PROMO_WINDOW_DAYS = 90;
function resolvePromoTrainer(sid, sessions, enrollments, stuRow) {
  const cut = new Date(Date.now() - PROMO_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const mine = sessions.filter((s) => s.student_id === sid && s.trainer_id != null
    && s.created_by !== "seed" && String(s.played_at || "") >= cut);
  if (mine.length) {
    const gamesBy = {}, lastBy = {};
    for (const s of mine) {
      gamesBy[s.trainer_id] = (gamesBy[s.trainer_id] || 0) + Number(s.games || 0);
      const d = String(s.played_at || "");
      if (!lastBy[s.trainer_id] || d > lastBy[s.trainer_id]) lastBy[s.trainer_id] = d;
    }
    let best = null;
    for (const tid of Object.keys(gamesBy)) {
      const cand = { trainer_id: Number(tid), games: gamesBy[tid], last: lastBy[tid] };
      if (!best || cand.games > best.games || (cand.games === best.games && cand.last > best.last)) best = cand;
    }
    if (best) return { trainer_id: best.trainer_id, basis: `최근 ${PROMO_WINDOW_DAYS}일 세션 ${best.games}판` };
  }
  const enr = enrollments.filter((e) => e.student_id === sid && e.trainer_id != null)
    .sort((a, b) => String(b.started_on || "").localeCompare(String(a.started_on || "")))[0];
  if (enr) return { trainer_id: enr.trainer_id, basis: "등록 담당(실세션 없음)" };
  return { trainer_id: stuRow?.trainer_id ?? null, basis: "학생 담당(폴백)" };
}

// ⚠️ masterRate는 **연동 학생만의 표본률**이지 전체 지표가 아니다(2026-08-18 관제탑 지시 1).
// 실측 기준: students 68 · 연동 13 · active 45 중 연동 8. 즉 분모 13은 전체의 19%다.
// 이 수치를 사이트·홍보에 노출하면 표본 편향을 그대로 광고하는 셈이라 **내부 전용**이고,
// 응답에 masterBasis/internalOnly를 함께 실어 소비처가 표본을 모르고 쓰는 경로를 막는다.
// unlinkedActive는 별도 축이다 — unlinked(55)는 done·paused를 포함해 체감이 안 되고,
// 실제 조치 대상은 active 미연동(37)뿐이다.
let statsRun = { running: false, total: 0, done: 0, unlinked: 0, unlinkedActive: 0, unlinkedReasons: null, report: [], candidates: [], candidatesExcluded: 0, nickChanges: [], needsInvestigation: [], promotions: [], promotionsExcluded: 0, masterRate: null, masterCount: null, masterBasis: null, internalOnly: true, startedAt: null, finishedAt: null, error: null };
async function runStatsSnapshot() {
  statsRun = { running: true, total: 0, done: 0, unlinked: 0, unlinkedActive: 0, unlinkedReasons: null, report: [], candidates: [], candidatesExcluded: 0, nickChanges: [], needsInvestigation: [], promotions: [], promotionsExcluded: 0, masterRate: null, masterCount: null, masterBasis: null, internalOnly: true, insertFails: 0, insertFailMsg: null, startedAt: Date.now(), finishedAt: null, error: null };
  try {
    // pubg 연결 학생은 status 무관 전원 조회 — 수료생(마스터 배출자)이 달성률·PROOF의 핵심이라 제외 금지
    const students = await sbSelect("students", "select=id,name,trainer_id,status,pubg_platform,pubg_name,pubg_account_id&order=name.asc");
    const staff = await sbSelect("staff", "select=id,name,discord_id");   // discord_id = 승급 DM 수신자(지시 2)
    const nameOf = {}; staff.forEach((s) => { nameOf[s.id] = s.name; });
    const grads = await sbSelect("graduations", "select=student_name,student_id");
    const gset = new Set();
    grads.forEach((g) => { if (g.student_id) gset.add("id:" + g.student_id); if (g.student_name) gset.add("nm:" + String(g.student_name).trim()); });
    // 현재 대표계정(is_main·valid_to null)의 닉 캐시 — 닉변 비교 기준값
    const curNameOf = {};
    try {
      const accts = await sbSelect("student_accounts", "select=student_id,pubg_name&valid_to=is.null&is_main=eq.true");
      accts.forEach((a) => { curNameOf[a.student_id] = a.pubg_name; });
    } catch (e) { console.error("stacc_load", e?.message); }
    // 승급 감지 기준값 — 학생별 직전 tracking 스냅샷 tier_index (최신 1건)
    const prevIdxOf = {}, prevRowOf = {};
    try {
      const prevSnaps = await sbSelect("student_snapshots", "select=student_id,tier_index,tier,sub_tier,best_rank_point,created_at&snapshot_type=eq.tracking&order=created_at.desc");
      prevSnaps.forEach((r) => {
        if (r.student_id != null && prevIdxOf[r.student_id] === undefined) {
          prevIdxOf[r.student_id] = r.tier_index;
          prevRowOf[r.student_id] = r;                              // 이전 티어 **라벨**용 — DM에 "무엇에서" 올랐는지 없으면 승급이 사실로 안 읽힌다
        }
      });
    } catch (e) { console.error("prev_snap_load", e?.message); }
    const isLinked = (s) => s.pubg_platform && (s.pubg_account_id || s.pubg_name);
    const linked = students.filter(isLinked);
    const unlinkedList = students.filter((s) => !isLinked(s));
    statsRun.total = linked.length; statsRun.unlinked = unlinkedList.length;
    // 조치 대상은 active 미연동뿐이다 — 전체 미연결에는 수료·중지가 섞여 체감이 안 된다.
    statsRun.unlinkedActive = unlinkedList.filter((s) => s.status === "active").length;
    statsRun.unlinkedReasons = {                                    // 왜 대상에서 빠졌나(화면 표시용)
      no_platform: unlinkedList.filter((s) => !s.pubg_platform).length,               // 플랫폼(steam/kakao) 미시드
      no_name_no_id: unlinkedList.filter((s) => s.pubg_platform && !s.pubg_account_id && !s.pubg_name).length, // 플랫폼O·닉/accountId 없음
    };
    for (const s of linked) {
      try {
        let accountId = s.pubg_account_id;
        let currentName = null;                                            // 현재 인게임 닉(닉변 감지용)
        if (!accountId) {
          const p = await findPlayer(s.pubg_platform, s.pubg_name);        // 닉→accountId 1회 해석
          accountId = p.id;
          currentName = p.attributes?.name || null;                        // findPlayer가 현재 닉을 이미 반환 — 추가 호출 절약
          try { await sbPatch("students", `id=eq.${s.id}`, { pubg_account_id: accountId }); } catch (_) {}
          await sleepT(7000);
        } else {
          try {
            currentName = await pubgNameByAccount(s.pubg_platform, accountId);  // account_id 보유 학생은 by-account로 현재 닉 확인
            await sleepT(7000);
          } catch (e) {
            if (e?.status === 404) statsRun.needsInvestigation.push({ student: s.name, account_id: accountId, reason: "PUBG 404(by-account) — dak.gg 수동 조사" });
            // 닉 조회 실패는 비치명적: 닉변 감지만 스킵, 스냅샷은 계속
          }
        }
        // 닉변 감지 → student_accounts(SCD-2) 이력 기록 + students 캐시 동기화
        const storedName = curNameOf[s.id] || s.pubg_name || null;
        if (currentName && storedName && currentName !== storedName) {
          const nowIso = new Date().toISOString();
          try {
            await sbPatch("student_accounts", `student_id=eq.${s.id}&valid_to=is.null&is_main=eq.true`, { valid_to: nowIso });  // 이전 구간 마감(먼저)
            await sbInsert("student_accounts", { student_id: s.id, platform: s.pubg_platform, pubg_name: currentName, account_id: accountId, is_main: true, valid_from: nowIso, note: "닉변 자동감지" });
            try { await sbPatch("students", `id=eq.${s.id}`, { pubg_name: currentName }); } catch (_) {}
            statsRun.nickChanges.push({ student: s.name, from: storedName, to: currentName });
          } catch (e) { console.error("nick_history", s.name, e?.message); }
        }
        const snap = await pubgRankedByAccount(s.pubg_platform, accountId);
        // 일반 시즌 스쿼드 전적(§9.52 · 오너 11/3 「경쟁전, 일겜 두개 구분」) — raw.normal 에만 · 실패해도 스냅샷은 그대로 넣는다
        let normal = null;
        try {
          await sleepT(7000);                                               // 계정당 호출이 하나 늘었다 — 10 RPM 보호
          const nd = await pubgGet(`/shards/${s.pubg_platform}/players/${accountId}/seasons/${snap.seasonId}`, 1800000);
          normal = publicRows.normalOf(nd?.data?.attributes?.gameModeStats);
        } catch (e) { if (e?.status !== 404) console.error("snap_normal", s.id, e?.status || e?.message); }
        try {
          await sbInsert("student_snapshots", {
            student_id: s.id, discord_id: null, platform: s.pubg_platform, player_name: s.pubg_name || null,
            // 두 축은 직교다 — snapshot_type=파이프라인 출처(어느 서브시스템이 썼나),
            // event_type=사업 이벤트(무슨 계기). T1 배치는 'tracking' + '정기'.
            account_id: accountId, season_id: snap.seasonId, snapshot_type: "tracking",
            event_type: "정기",
            tier: snap.tier, sub_tier: snap.subTier, tier_index: snap.tierIdx,
            rank_point: snap.rankPoint, best_rank_point: snap.bestRP, rounds_played: snap.rounds,
            kda: snap.kda, avg_kills: snap.avgKills, avg_damage: snap.avgDamage, raw: { ...snap, normal },
          });
        } catch (e) {
          console.error("snap_insert", s.name, e?.message);
          statsRun.insertFails++;                                           // 조용한 전멸 방지 — 완료 DM에 집계 표기
          if (!statsRun.insertFailMsg) statsRun.insertFailMsg = e?.message || "unknown";
        }
        const masterPlus = snap.tierIdx >= 7;                               // 7=마스터 8=서바이버 (Crystal 신설로 +1)
        const provisional = snap.tierIdx >= 8;                              // 서바이버=실시간 상위등수 구간(시즌중 미확정), 마스터=달성시 확정
        const candLabel = provisional ? "서바이버 구간 진입 (시즌 중 — 확정 아님)" : snap.tierLabel;
        const registered = gset.has("id:" + s.id) || gset.has("nm:" + String(s.name || "").trim());
        const row = { student_id: s.id, student: s.name, trainer: nameOf[s.trainer_id] || null, status: s.status, tier: snap.tierLabel, cand_label: candLabel, provisional, best_rank_point: snap.bestRP, avg_damage: snap.avgDamage, master_plus: masterPlus, registered };
        statsRun.report.push(row);
        // ⚠️ report(=달성률·PROOF)에는 수료생을 남긴다 — 마스터 배출 사례가 거기서 나온다.
        // 그러나 **승급 후보·승급 DM은 진행 중인 학생만**이다(관제탑 8/18 지시 2).
        // 박성민(#25)이 status='done'인데 후보로 떠서 나온 지시다. 두 축이 다른 목록이라
        // 같은 필터를 쓰면 어느 한쪽이 반드시 틀린다.
        // prospect(§39)도 뺀다 — 상담만 받고 판수를 산 적이 없어 「진행 중」이 아니다.
        const liveStu = s.status !== "done" && s.status !== "paused" && s.status !== "prospect";
        if (masterPlus && !registered) { if (liveStu) statsRun.candidates.push(row); else statsRun.candidatesExcluded++; }
        // 승급 감지 (직전 스냅샷 대비 신규 크로싱). 이전 스냅샷 없으면 스킵(최초=베이스라인).
        const prevIdx = prevIdxOf[s.id];
        if (prevIdx != null) {
          const pr = prevRowOf[s.id];
          const prevLabel = pr ? tierLabel(pr.tier, pr.sub_tier, pr.best_rank_point) : "이전 미상";
          const base = { student_id: s.id, student: s.name, trainer: nameOf[s.trainer_id] || null, prev_tier: prevLabel, cur_tier: snap.tierLabel };
          // 서바이버는 시즌 중 상위등수 구간이라 **확정이 아니다**. 확정 승급과 섞어 DM을 보내면
          // 내려갔을 때 정정 비용이 생긴다 — 라벨과 필드를 분리한다(지시 2).
          if (prevIdx < 8 && snap.tierIdx >= 8) { if (liveStu) statsRun.promotions.push({ ...base, tier: "서바이버", provisional: true }); else statsRun.promotionsExcluded++; }
          else if (prevIdx < 7 && snap.tierIdx >= 7) { if (liveStu) statsRun.promotions.push({ ...base, tier: "마스터", provisional: false }); else statsRun.promotionsExcluded++; }
        }
        statsRun.done++;
        await sleepT(7000);                                                 // 10 RPM 보호(계정당 ~7s)
      } catch (e) {
        if (e?.status === 404) statsRun.needsInvestigation.push({ student: s.name, reason: "닉 해석 404(닉변 추정) — dak.gg 수동 조사" });
        statsRun.report.push({ student: s.name, trainer: nameOf[s.trainer_id] || null, error: e?.message || "실패" });
        statsRun.done++; await sleepT(3000);
      }
    }
    const rated = statsRun.report.filter((r) => !r.error);
    const mp = rated.filter((r) => r.master_plus).length;
    statsRun.masterCount = mp;
    statsRun.masterRate = rated.length ? +((mp / rated.length) * 100).toFixed(1) : null;
    statsRun.masterBasis = rated.length;                            // 분모를 값으로 실어 보낸다 — 표본을 모르고 쓰는 소비처를 막는 유일한 수단

    // ── 승급 DM — 담당 트레이너에게 개별 발송 (관제탑 8/18 지시 2) ─────────────
    // ⚠️ **수강생 DM은 지금 불가능하다** — students.discord_id가 68명 전원 NULL이다(실측).
    // staff.discord_id는 3명 있으므로 트레이너 통지만 구현한다. 수강생 직접 통지는 본인 연결이
    // 생긴 뒤 별건이고, 그때도 이 함수가 아니라 학생 연결 파이프라인이 주체다.
    const promoDelivery = [];
    if (statsRun.promotions.length && botClient) {
      let psess = [], penr = [];
      try {
        psess = await sbSelect("lesson_sessions", "select=student_id,trainer_id,games,played_at,created_by");
        penr  = await sbSelect("lesson_enrollments", "select=student_id,trainer_id,started_on").catch(() => []);
      } catch (e) { console.error("promo_scope_load", e?.message); }
      const staffById = {}; staff.forEach((t) => { staffById[t.id] = t; });
      const stuRowById = {}; students.forEach((s) => { stuRowById[s.id] = s; });
      const { date: kd, hm: kh } = kstNow();
      for (const p of statsRun.promotions) {
        const r = resolvePromoTrainer(p.student_id, psess, penr, stuRowById[p.student_id]);
        const tr = r.trainer_id != null ? staffById[r.trainer_id] : null;
        const to = closedTrainers.noticeTo(tr), by = closedTrainers.noticeFor(tr);   // 받는 사람(§9.90.6)
        p.dm_trainer = by ? "원장" : tr?.name || null; p.dm_basis = r.basis;
        if (!to) {
          p.dm = "미발송";
          promoDelivery.push(`· ${p.student} → ${tr?.name || "담당 미상"} ❌ 디코ID 없음`);
          continue;
        }
        try {
          const u = await botClient.users.fetch(to);
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`promo_congrats:${p.student_id}`).setLabel("🎉 축하 문구").setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId(`promo_review:${p.student_id}`).setLabel("✍️ 후기 요청 문구").setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`promo_case:${p.student_id}`).setLabel("🗂️ 케이스 등재 신청").setStyle(ButtonStyle.Success),
          );
          await u.send({
            content: `🆙 **${p.student}** #${p.student_id} 승급 감지\n`
              + `· ${p.prev_tier} → **${p.cur_tier}**\n`
              + `· 판정: ${p.provisional ? "⚡ 서바이버 구간 진입 — **시즌 중이라 확정이 아닙니다**(내려갈 수 있어요)" : "🎖️ 마스터 확정"}\n`
              + `· 감지: ${kd} ${kh} (KST)\n`
              + `· 수신 근거: ${r.basis}${by ? ` · ${by}` : ""}\n\n`
              + (p.provisional
                  ? `확정 안내는 마스터부터 하는 걸 권합니다 — 미확정 구간을 축하하면 내려갔을 때 정정 비용이 생깁니다.`
                  : `아래 버튼으로 문구를 받아 학생에게 전달해줘.`),
            components: [row],
          });
          p.dm = "발송";
          promoDelivery.push(`· ${p.student} → ${p.dm_trainer} ✅ (${r.basis})`);
        } catch (e) {
          console.error("promo_dm", p.student, e?.message);
          p.dm = "실패";
          promoDelivery.push(`· ${p.student} → ${p.dm_trainer} ❌ ${e?.message || "DM 실패"}`);
        }
      }
    }
    statsRun.promoDelivery = promoDelivery;
    if (botClient && process.env.MRI_OWNER_ID) {
      try {
        // 「매일 오는 똑같은 전단지」 → 어제와 달라진 것만(총무 11-11). 수집 · 리포트는 그대로 매일 돈다.
        // 승급 · 닉변 · 새 후보 · 새 수동 조사가 없으면 보내지 않고, 고정 숫자는 월요일 한 줄로만.
        const prevDigest = await opsStateGet("digest:stats");
        const dg = morningDigest.statsDigest(statsRun, prevDigest, { monday: morningDigest.kstMonday() });
        statsRun.digest = { sent: !!dg.text, ...dg.counts };
        if (dg.text) {
          const owner = await botClient.users.fetch(process.env.MRI_OWNER_ID);
          for (const part of morningDigest.chunks(dg.text)) await owner.send(part);
        } else console.log("[cron] stats: 달라진 것 없음 — 침묵");
        // 보낸 뒤에 기억한다 — DM 이 실패하면 내일 같은 소식을 다시 낸다.
        await opsStateSet("digest:stats", { ...dg.state, at: new Date().toISOString() });
      } catch (e) { console.error("stats_owner_dm", e?.message); }
    }
  } catch (e) { console.error("stats_batch", e?.message); statsRun.error = e?.message || "batch_error"; }
  finally { statsRun.running = false; statsRun.finishedAt = Date.now(); }
}
app.post("/api/admin/stats/snapshot", async (req, res) => {
  const u = reqOwner(req); if (u === null) return res.status(403).json({ error: "staff_only" }); if (!u) return res.status(403).json({ error: "owner_only" });
  if (!process.env.PUBG_API_KEY) return res.status(503).json({ error: "no_pubg_key" });
  if (statsRun.running) return res.status(409).json({ error: "already_running", done: statsRun.done, total: statsRun.total });
  runStatsSnapshot();                                        // fire-and-forget(응답 블로킹 X)
  return res.json({ started: true, note: "백그라운드 실행 — 진행/결과는 GET /api/admin/stats/report, 완료 시 오너 DM" });
});
app.get("/api/admin/stats/report", async (req, res) => {
  const u = reqOwner(req); if (u === null) return res.status(403).json({ error: "staff_only" }); if (!u) return res.status(403).json({ error: "owner_only" });
  res.json(statsRun);
});

// schemaOptional 선언을 여기로 올린다. 아래 admin-panel 마운트가 이 값을 넘기는데,
// 원래 선언이 마운트보다 400줄 아래(const)에 있어 기동 즉시 TDZ로 죽었다
//   ReferenceError: Cannot access 'schemaOptional' before initialization
// node --check는 문법만 보므로 이 부류를 못 잡는다 — 실기동으로만 드러난다.
const schemaOptional = {};

// ── 보호자 동의서 (§33 · 관제탑 지시 2026-09-27) ──────────────────────────────
// 입력 화면은 consent.html(공개 · noindex). 설계·법적 근거는 docs/guardian-consent-design.md.
// ⚠️ 이 두 라우트는 admin-panel 마운트(아래) **이전에** 등록한다 — /api/admin/* 읽기전용
//    미들웨어를 타지 않게 하고, owner 검증은 핸들러에서 reqOwner 로 한다(stats 라우트와 같은 방식).
const GC_REQUIRED = ["agree_lesson", "agree_privacy", "agree_payment"];

// §33 동의 전문 스냅샷 — 오너 판정 1(`consent_text` 저장). 2026-09-28 추가.
//   ⚠️ 왜 뒤늦게 들어왔나: §33 API 를 넣을 때 이 칸을 채우지 않아, 첫 실제 제출(9/28 08:46 · 행 1)이
//   consent_text 없이 저장됐다. 표에도 REQUIRED_SCHEMA 에도 칸은 있었는데 insert 에만 빠져 있었다.
//
//   **서버가 정본을 들고 있다.** 클라이언트가 보낸 문장을 그대로 저장하면 증빙이 아니라 주장이 된다 —
//   보호자가 무엇을 봤는지는 우리가 그때 무엇을 보여줬는지로 정해진다.
//   아래 문안은 consent.html 의 동의 항목 4개와 「동의 전문 보기」를 글자 그대로 옮긴 것이다.
//   ⚠️ **consent.html 을 고치면 버전을 올리고 이 상수도 같이 고친다.** 둘이 갈라지면 스냅샷이 거짓이 된다.
//   버전이 안 맞으면 null 로 두고 로그를 남긴다 — 틀린 문장을 남기느니 비워 두는 편이 낫다.
const GC_CONSENT_VERSION = "web-2027-01-02.v1";
const GC_CONSENT_TEXT = [
  "[동의 항목]",
  "1. 수강생이 레슨을 받는 것에 동의합니다. (필수)",
  "   미성년자의 수강 계약은 보호자 동의로 성립합니다.",
  "2. 개인정보 수집·이용에 동의합니다. (필수)",
  "3. 수강료·환불 조건을 확인했고 동의합니다. (필수)",
  "4. 수업 중 촬영된 화면·영상을 교육 자료로 쓰는 것에 동의합니다. (선택)",
  "   동의하지 않아도 수업을 받는 데 아무 영향이 없습니다.",
  "",
  "[동의 전문]",
  "수집하는 항목",
  " - 수강생: 이름, 생년월일, 디스코드 아이디(선택)",
  " - 보호자: 성명, 수강생과의 관계, 연락처",
  " - 동의 증빙: 동의 시각, 접속 기록(IP·브라우저 정보)",
  "쓰는 목적 — 미성년 수강생의 보호자 동의 확인과 그 증빙 보관, 수업 관련 안내.",
  "보유 기간 — 동의일부터 5년(전자상거래법상 계약 기록). 기간이 지나면 개인정보 항목을 파기합니다.",
  "  동의를 철회하셔도 「동의가 있었다」는 기록은 분쟁 대비로 위 기간 동안 남습니다.",
  "제3자 제공 — 하지 않습니다. 법령에 근거가 있는 경우만 예외입니다.",
  "동의 철회 — 이무리 원장님께 말씀하시거나 디스코드로 알려주시면 처리합니다.",
  "  철회하면 그 이후의 수업 진행은 보호자와 다시 상의합니다.",
  "만 14세 미만인 경우 개인정보보호법에 따라 법정대리인 동의가 반드시 필요하고,",
  "  확인을 위해 보호자 연락처로 전화를 한 번 드립니다.",
  "동의하지 않을 권리가 있습니다. 다만 필수 항목에 동의하지 않으면 미성년 수강생의 수업을 시작할 수 없습니다.",
].join("\n");
// 판 → 그때 보여 준 전문. 앞 판으로 열어 둔 화면에서 온 제출도 그 판의 글로 저장한다. 저장된 기록은 고치지 않는다.
const GC_CONSENT_TEXTS = new Map([
  [GC_CONSENT_VERSION, GC_CONSENT_TEXT],
  ["web-2026-09-27.v1", GC_CONSENT_TEXT.replace("이무리 원장님께 말씀", "담당 트레이너에게 말씀")],
]);
const gcConsentText = (version) => GC_CONSENT_TEXTS.get(version) || null;
// 분당 3회(관제탑 규격). 전역 rateLimited() 는 10회/분이라 따로 센다.
const gcHits = new Map();
function gcRateLimited(ip) {
  const now = Date.now(), win = 60_000, max = 3;
  const arr = (gcHits.get(ip) || []).filter((t) => now - t < win);
  arr.push(now); gcHits.set(ip, arr);
  if (gcHits.size > 3000) gcHits.clear();
  return arr.length > max;
}
// 만 나이 — consent.html 이 화면에 같은 값을 띄우지만 **정본은 여기다**(클라이언트 값은 안 믿는다).
function gcFullAge(birth, at) {
  const b = new Date(String(birth) + "T00:00:00Z");
  if (Number.isNaN(b.getTime())) return null;
  let a = at.getUTCFullYear() - b.getUTCFullYear();
  const m = at.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && at.getUTCDate() < b.getUTCDate())) a -= 1;
  return a;
}
// 적용된 법적 근거. 개인정보 동의는 만 14세, 계약 동의(민법 제5조)는 만 19세 기준이라 축이 다르다.
function gcMinorTier(age) {
  if (age === null) return "unknown";
  if (age < 14) return "under14";
  if (age < 19) return "age14_18";
  return "adult";
}
app.post("/api/guardian-consent", async (req, res) => {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.ip;
  if (gcRateLimited(ip)) return res.status(429).json({ error: "too_many_requests" });
  if (!process.env.SUPABASE_URL) return res.status(503).json({ error: "db_disabled" });

  const b = req.body || {};
  const str = (v, n) => String(v ?? "").trim().slice(0, n);
  const name = str(b.student_name, 40), gname = str(b.guardian_name, 40);
  const rel = str(b.guardian_relation, 10), phone = str(b.guardian_phone, 20);
  const signed = str(b.signed_name, 40), birth = str(b.student_birth, 10);

  if (!name || !gname || !rel || !phone || !signed)
    return res.status(400).json({ error: "missing_field" });
  if (!["부", "모", "조부", "조모", "기타"].includes(rel))
    return res.status(400).json({ error: "bad_relation" });
  // 웹 경로는 생년월일을 필수로 막는다 — 어느 법 축이 걸리는지 모르면 증빙이 반쪽이다.
  // (표는 nullable 이다. 구글폼 이관 행을 막지 않기 위한 것이고, 그 경로는 오너 SQL 이다 — §33 참조)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return res.status(400).json({ error: "bad_birth" });
  if (!/\d{8,}/.test(phone.replace(/\D/g, ""))) return res.status(400).json({ error: "bad_phone" });
  for (const k of GC_REQUIRED) if (b[k] !== true) return res.status(400).json({ error: "consent_required" });

  const now = new Date();
  const age = gcFullAge(birth, now);
  if (age === null || age < 0 || age > 120) return res.status(400).json({ error: "bad_birth" });
  const tier = gcMinorTier(age);
  // 보유기간 = 동의일 + 5년(전자상거래법 계약 기록). 파기 배치가 이 칸으로 고른다.
  const ret = new Date(now); ret.setUTCFullYear(ret.getUTCFullYear() + 5);

  let row;
  try {
    // sbInsert 는 배열이 아니라 **행 객체 하나**를 돌려준다(Prefer: return=representation → [0]).
    row = await sbInsert("guardian_consents", {
      student_name: name, student_birth: birth,
      student_discord: str(b.student_discord, 60) || null,
      guardian_name: gname, guardian_relation: rel, guardian_phone: phone,
      agree_lesson: true, agree_privacy: true, agree_payment: true,
      agree_content: b.agree_content === true,
      signed_name: signed, signed_at: now.toISOString(),
      consent_version: str(b.consent_version, 60) || "unknown",
      // 서버가 아는 판일 때만 그 판의 스냅샷을 남긴다(위 GC_CONSENT_TEXT 주석 참조).
      consent_text: gcConsentText(str(b.consent_version, 60)),
      minor_tier: tier,
      // 만 14세 미만은 보호자 확인이 남아 있다는 뜻으로 표시만 해 둔다(설계 §9).
      // 접수 자체를 막지 않는다 — 막으면 보호자가 폼을 다 쓰고 튕긴다.
      verify_method: tier === "under14" ? "none" : null,
      retention_until: ret.toISOString().slice(0, 10),
      source: "web",
      ip: String(ip || "").slice(0, 60),
      user_agent: String(req.headers["user-agent"] || "").slice(0, 300),
    });
  } catch (e) {
    // §33 미실행이면 여기로 떨어진다. 진단은 콘솔에만 — 보호자 화면에 섹션 번호를 노출하지 않는다.
    console.error("guardian_consent_insert (§33 미실행 가능성)", e?.status || e?.message);
    return res.status(503).json({ error: "db_disabled" });
  }

  // 알림 실패가 접수를 되돌리면 안 된다 — 행은 이미 커밋됐다.
  ownerDM(`보호자 동의 접수 — 수강생 ${name} · 보호자 ${gname}(${rel})`
    + (tier === "under14" ? " · ⚠️ 만 14세 미만 — 확인 전화 필요" : "")).catch(() => {});
  // 버전 불일치는 조용히 넘기지 않는다 — consent_text 가 빈 행이 또 쌓인다.
  if (!gcConsentText(str(b.consent_version, 60)))
    console.error("gconsent_version_mismatch", str(b.consent_version, 60) || "(없음)", "서버", GC_CONSENT_VERSION);
  console.log(`[gconsent] #${row?.id} tier=${tier} age=${age} src=web text=${gcConsentText(str(b.consent_version, 60)) ? "저장" : "없음"}`);
  return res.json({ ok: true });
});

// GET /api/admin/guardian-consents — 오너 전용. 전화번호는 뒷 4자리만 내려준다.
// 전체 번호가 필요하면 오너가 SQL Editor 에서 본다 — 화면에 실번호를 띄우지 않는다.
app.get("/api/admin/guardian-consents", async (req, res) => {
  const u = reqOwner(req);
  if (u === null) return res.status(403).json({ error: "staff_only" });
  if (!u) return res.status(403).json({ error: "owner_only" });
  if (!process.env.SUPABASE_URL) return res.json({ consents: [] });
  const limitN = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
  try {
    const rows = await sbSelect("guardian_consents",
      "select=id,student_name,student_birth,student_id,guardian_name,guardian_relation,"
      + "guardian_phone,agree_content,signed_name,signed_at,consent_version,minor_tier,"
      + "verify_method,verified_by,verified_at,guardian_notified_at,retention_until,"
      + "purged_at,withdrawn_at,source,created_at"
      + `&order=created_at.desc&limit=${limitN}`);
    return res.json({
      consents: rows.map((r) => ({
        ...r,
        // 뒷 4자리만. 파기된 행은 번호가 비어 있어 null 이 된다.
        guardian_phone: r.guardian_phone
          ? "…" + String(r.guardian_phone).replace(/\D/g, "").slice(-4) : null,
        // 만 14세 미만인데 확인 전 = 먼저 처리할 줄(설계 §9)
        needsVerify: r.minor_tier === "under14" && !r.verified_at && !r.purged_at,
      })),
    });
  } catch (e) {
    console.error("guardian_consents_list", e?.status || e?.message);
    return res.status(503).json({ error: "unavailable" });
  }
});

// ── 공개 시간표 GET /api/schedule (계약 trainer-portal-api §9.47 · 총무 10/30) ──
// 사이트 lesson-schedule.html 이 읽는다 — 트레이너 앱 칸(trainer_slots) 기준 · 5분 캐시 · 분당 60회.
// admin-panel 의 옛 schedule_events 전용 공개 라우트를 대신한다(그 표는 events 로 같이 내려 준다).
const publicSchedule = require("./public-schedule.cjs").createPublicSchedule({ sbSelect });
app.get("/api/schedule", limit("public_schedule", 60, 60_000), (req, res) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ error: "schedule_unavailable" });
  return publicSchedule.handler(req, res);
});

// ── 영상 QR 신청 /go (계약 trainer-portal-api §9.48 · DDL §90 · 총무 11/1) — 구글 로그인(Supabase Auth) + 연락처 한 칸 ──
// 알림 한 줄: GO_APPLY_CHANNEL_ID(선택) → LINK_APPROVAL_CHANNEL_ID(운영진 비공개 채널) → 오너 DM. 연락처 · 이메일은 싣지 않는다.
let goLevelTest = null;   // §9.49 — 아래 studentPortal 뒤에 만든다(불투명 id 가 필요). /api/go/me 가 늦게 묶어 읽는다
const goApply = require("./go-apply.cjs").mountGoApply(app, {
  sbSelect, sbInsert, sbPatch, limit,
  levelTestOf: (id) => (goLevelTest ? goLevelTest.levelTestOf(id) : null),
  codeActive: require("./intake-api.cjs").codeActive,   // 이벤트 코드(§54) 켜짐 · 기간 판정 — 신청 창구와 같은 함수
  supabaseUrl: () => process.env.SUPABASE_URL, serviceKey: () => process.env.SUPABASE_SERVICE_ROLE_KEY,
  notify: async (text) => {
    if (!botClient) return false;
    for (const chId of [process.env.GO_APPLY_CHANNEL_ID, process.env.LINK_APPROVAL_CHANNEL_ID].filter(Boolean)) {
      try {
        const ch = await botClient.channels.fetch(chId);
        if (ch?.isTextBased?.()) { await ch.send(text); return true; }
      } catch (e) { console.error("go_notify_channel", e?.code || e?.message); }
    }
    return process.env.MRI_OWNER_ID ? !!(await discordDM(process.env.MRI_OWNER_ID, text)) : false;
  },
});

// ── 오너 → 스태프 봇 DM 한 통(계약 §9.50 · 총무 11/2 · 정산 안내 등) — 보내기만 · 10분 안 같은 본문 한 번 · 실패해도 다시 안 보냄 ──
//   /api/admin/* 밖이라 패널 읽기전용 게이트(423)와 무관 · 오너 판정 = reqOwner(위 · env 오너 디코 id).
require("./owner-staff-dm.cjs").mountOwnerStaffDm(app, {
  reqOwner, sbSelect, sbInsert, limit,
  send: async (discordId, text) => {
    if (!botClient) return { ok: false, reason: "bot_offline" };
    try { const u = await botClient.users.fetch(String(discordId)); const m = await u.send(text); return { ok: true, messageId: m.id }; }
    catch (e) { const code = Number(e?.code) || null; return { ok: false, reason: code === 50007 ? "dm_blocked" : code === 10013 ? "unknown_user" : "error" }; }
  },
});

// ── 원장이 보는 이용 기간(계약 §9.91.8) — 결제일 바로잡기 · 끝나는 날 미루기 · 길이 없이 적힌 그룹 수업 ──
require("./owner-periods.cjs").mountOwnerPeriods(app, { reqOwner, sbSelect, sbInsert, limit });
// ── 원장이 회차 넣기(계약 §9.91.9) — 「무료로 드림」 · 「수업 문제로 돌려드림」 을 고르고 넣는다. 디스코드 승인 카드도 같은 함수를 쓴다 ──
require("./pass-refund.cjs").mountPassRefund(app, { sbSelect, sbRpc, reqOwner, limit });         // 시간권 환불 미리 보기(원장 · 셈만 한다)
require("./pass-owner.cjs").mountPassOwner(app, { sbSelect, sbInsert, sbRpc, reqOwner, limit });   // 시간권 경고 되돌리기 · 일부 환불에 답하기(원장)
const passNotices = require("./pass-owner.cjs").passNotices({ sbSelect, sbPatch, sbRpc, ownerDM: (m) => discordDM(process.env.MRI_OWNER_ID, m) });
require("./pass-consent.cjs").mountPassConsent(app, { sbSelect, sbInsert });             // 시간권 결제 전 동의(판매 스위치가 꺼져 있으면 받지 않는다)
// 카드 결제를 원장이 손으로 올리기(§9.92) — 그로블 알림을 확인 못 했을 때. 웹훅과 같은 신청 한 줄 · 같은 승인 카드
require("./owner-card-payment.cjs").mountOwnerCardPayment(app, { reqOwner, sbSelect, limit, createPayreq: (row) => sbInsert("payment_requests", row),
  payreqCard: (r, o) => (payreqPortalCard ? payreqPortalCard(r, o) : Promise.resolve(false)) });
const lessonGrants = require("./owner-grants.cjs").mountOwnerGrants(app, { reqOwner, sbSelect, sbInsert, sbPatch, sbRpc, limit,
  onGamesChanged: (ids) => gamesShort.check(ids) });

// ── 상담 일정 카드(계약 §9.53 · 오너 11/3) — consults 한 곳 → #상담일정-공유 글 1개(같은 글 수정) · 구글 캘린더(env 있을 때) · 30분 전 · 09시 요약 DM ──
//   상담 기록(write_up)은 사람이 쓴다: PUT /api/owner/consults/:id/write-up(오너 토큰) — 봇은 읽어서 글 아래에 붙이기만.
//   §93 미실행이면 카드는 꺼진 채(로그 한 줄) · 기록 길은 503 schema_missing.
const googleCalendar = require("./google-calendar.cjs").createCalendar();
{
  const consultCards = require("./consult-cards.cjs");
  consultCards.mountWriteUp(app, { reqOwner, sbSelect, sbPatch, sbInsert, limit });
  if (process.env.DISCORD_TOKEN) {
    const calendar = googleCalendar;
    console.log(`[consult-card] 캘린더 ${calendar ? `켜짐(${calendar.clientEmail.replace(/^(.{3}).*(@.*)$/, "$1…$2")})` : "꺼짐(GOOGLE_CALENDAR_ID · GOOGLE_CALENDAR_SA 없음)"}`);
    const cards = consultCards.createConsultCards({
      sbSelect, sbPatch, sbInsert, getClient: () => botClient, dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID, calendar,
    });
    // 사이트 신청 → 원장 즉시 연락(§9.55) — 새 신청 · 입금 후보 · 30분 · 60분 재알림 · MRI 서버 입장 짝
const siteIntakeMod = require("./site-intake.cjs");
    const siteIntake = siteIntakeMod.createSiteIntake({ sbSelect, sbPatch, sbInsert, dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID });
    console.log(`[site-intake] 환영 DM ${siteIntakeMod.welcomeOn() ? "켜짐(WELCOME_DM_ON=true)" : "꺼짐(WELCOME_DM_ON 없음 · true 일 때만 켜짐)"}`);
    // 웹 신청 첫 연락 봇 DM(§9.57) — 스위치는 ops_state 'intake_dm:on'(행 없음 = 꺼짐 · on=false 면 test 아이디만)
    intakeDm = require("./intake-dm.cjs").createIntakeDm({
      sbSelect, sbInsert, sbPatch, getClient: () => botClient,
      opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
      guildIds: [process.env.GUILD_ID, process.env.LESSON_GUILD_ID].filter(Boolean),
      webhookUrl: process.env.DISCORD_APPLY_WEBHOOK,
      levelTestWon: async () => (await require("./price-book.cjs").loadPrices()).PRICES.levelTest,
    });
    setTimeout(() => {
      const run = () => cards.tick().catch((e) => console.error("[consult-card] tick", e?.status || e?.message));
      const runIntake = () => siteIntake.tick().catch((e) => console.error("[site-intake] tick", e?.status || e?.message));
      run(); setInterval(run, 60_000).unref?.();
      runIntake(); setInterval(runIntake, 60_000).unref?.();
      // 레벨 테스트 v2(§9.64) — 입금 확인된 「입금 대기」 → 「신청 완료」 + 원장 DM 한 장 · 48시간 지난 것 → 취소하지 않고 원장 DM 한 번(§9.64.9)
      const ltIntake = levelTestIntakeMod.createLevelTestIntake({ sbSelect, sbPatch, sbInsert, dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID });
      const runLt = () => ltIntake.tick().catch((e) => console.error("[level-test] tick", e?.status || e?.message));
      setInterval(runLt, 60_000).unref?.();
      const runHeld = () => depositFirst.tick().catch((e) => console.error("[deposit-first] tick", e?.status || e?.message));
      setInterval(runHeld, 60_000).unref?.();
      if (botClient) botClient.on("interactionCreate", (itx) => depositFirst.handle(itx).catch((e) => console.error("[deposit-first] button", e?.status || e?.message)));
      const runDm = () => intakeDm.tick().catch((e) => console.error("[intake-dm] tick", e?.status || e?.message));
      setInterval(runDm, 60_000).unref?.();
      // 유비서 복기 DM 2종(§9.72) — 스위치 ops_state 'review_dm:on'(행 없음 = 꺼짐 · only = 시험 수강생만) · 5분마다
      const reviewDm = require("./review-dm.cjs").createReviewDm({
        sbSelect, getClient: () => botClient, appUrl: STUDENT_APP_URL, opaqueId: (k, id) => studentPortal.opaqueId(k, id), ownerDiscordId: process.env.MRI_OWNER_ID,
        opsGet: opsStateGet, opsSet: opsStateSet,
      });
      if (botClient) botClient.on("interactionCreate", (itx) => reviewDm.handle(itx).catch((e) => console.error("[review-dm] button", e?.status || e?.message)));
      const runReviewDm = () => reviewDm.tick().catch((e) => console.error("[review-dm] tick", e?.status || e?.message));
      setInterval(runReviewDm, 5 * 60_000).unref?.();
      // 유비서 앱 길잡이(§9.75) — 스위치 ops_state 'app_guide:on'(행 없음 = 꺼짐) · 10분마다 · /앱길잡이 = 오너 조회
      const appGuide = appGuideMod.createAppGuide({ sbSelect, opsGet: opsStateGet, opsSet: opsStateSet, getClient: () => botClient,
        guildId: process.env.GUILD_ID, ownerDiscordId: process.env.MRI_OWNER_ID });
      if (botClient) botClient.on("interactionCreate", (itx) => {
        appGuide.handle(itx).catch((e) => console.error("[app-guide] button", e?.status || e?.message));
        appGuide.onCommand(itx).catch((e) => console.error("[app-guide] command", e?.status || e?.message));
      });
      const runAppGuide = () => appGuide.tick().catch((e) => console.error("[app-guide] tick", e?.status || e?.message));
      setInterval(runAppGuide, 10 * 60_000).unref?.();
      if (botClient && process.env.GUILD_ID) {
        botClient.on("guildMemberAdd", (m) => {
          if (String(m.guild?.id) !== String(process.env.GUILD_ID)) return;
          // §9.57 대기 중인 웹 신청이면 맞춤 DM 먼저 → 짝이 맞았으면 웰컴 DM 은 건너뛴다(한 사람에게 두 통 없음)
          intakeDm.onMemberJoin({ id: m.user?.id, username: m.user?.username, send: (t) => m.send(t) })
            .catch((e) => { console.error("[intake-dm] join", e?.status || e?.message); return {}; })
            .then((r) => siteIntake.onMemberJoin({ username: m.user?.username, globalName: m.user?.globalName, displayName: m.displayName, nickname: m.nickname, send: (t) => m.send(t) }, { dmSent: r?.matched === true }))
            .catch((e) => console.error("[site-intake] join", e?.status || e?.message));
        });
      }
    }, 30_000).unref?.();
  }
}

// ── 운영진 정산·레슨로그 관리 패널 (Phase 0) ──
// schemaOptional은 기동 시 probeOptionalSchema()가 채우는 같은 객체를 그대로 넘긴다.
// 참조를 넘기므로 프로브가 끝나면 패널 쪽에서도 값이 보인다(매 요청 재조회 없음).
require("./admin-panel")(app, { getUser, sbSelect, sbInsert, sbPatch, sbDelete, schemaOptional });

// ── 수강생 전용 포털 API (S1-a · /api/student-portal/*) ──
// 앱(mri-student-app)이 x-portal-secret 공유비밀로만 호출한다. 라우트를 server.js에 직접
// 넣지 않고 별도 파일에 둔 이유: 이 파일은 여러 트랙 코드가 공존해서(CLAUDE.md 경계 규칙)
// 새 라우트군을 인라인하면 동시 작업 충돌면이 그만큼 넓어진다.
// 유비서 앱 길잡이(§9.75) — 앱 열림 · 직접 예약 표시(§105 student_app_seen · 표가 없으면 조용히 건너뜀)
const appGuideMod = require("./app-guide.cjs");
const appSeen = appGuideMod.createSeenStamp({ sbUpsert, sbPatch });
const studentPortal = require("./student-portal.cjs")(app, {
  onSeen: (sid) => { appSeen.seen(sid).catch(() => {}); },
  // sbRpc 는 §41 portal_remaining_by_trainer(트레이너별 잔여) 하나에 쓴다 — 잔여 공식을
  // JS 에 또 베끼지 않으려고 함수를 그대로 부른다.
  sbSelect, sbInsert, sbPatch, sbRpc, limit,
  // 연결 대기 화면의 POST /link-request 가 쓴다. 봇이 꺼져 있으면 null → 503.
  linkIntake: (a) => (linkReqIntake ? linkReqIntake(a) : Promise.resolve({ ok: false, code: "unavailable" })),
  // 입금 신청 승인 카드(계약 §9.5). 봇이 꺼져 있으면 카드만 못 가고 신청 행은 남는다 —
  // 신청을 막지 않는 쪽이 맞다. 응답의 ownerNotified 로 앱이 안내를 가른다.
  payreqCard: (r) => (payreqPortalCard ? payreqPortalCard(r) : Promise.resolve(false)),
  // 입금 신청 시 담당 트레이너 알림(계약 §9.6). 봇이 없으면 false 로 조용히 끝난다.
  discordDM,
  // MRI ACADEMY 디코 서버 역할 기반 앱 입장 게이트(상담 · 레슨생 · 수강생 · 이무리)
  hasPortalRole: (discordId) => portalRoleGate.hasPortalRole(discordId),
});

// 이무리 직강 신청 자격(계약 §9.86.5 · 오너 OK 11/27) — GET /api/direct/eligibility · 최근 2시즌 크리스탈 · 220딜 · 50판(같은 시즌 · 같은 모드)
require("./direct-eligibility.cjs").mountDirectEligibility(app, { getUser, sbSelect, findPlayer, recentSeasonIds, pubgGet, tierIndex });

// ── 신청 창구 공개 API(docs/intake-design.md · §54 · §55) — /api/events/:code · /api/applications{,/options,/me} ──
// start.html 이 부른다(공유비밀 게이트 밖 · 로그인은 /api/auth/login?intent=apply 토큰). 불투명 id 는 포털과 같은 함수.
// 카드 · DM 은 intakeApi.hooks.onSubmitted 에 붙인다(PR-2). findPlayer · pubgRankedByAccount = 배그 닉 · 티어 조회(실패해도 신청은 받는다).
// INTAKE_ACCEPT_FROM = 제출을 받기 시작하는 날(KST). 개인정보처리방침 개정(나이 · 고민 · 가능 시간대 · 이벤트 코드 · 서버 자동 입장)이
//   시행되는 날로 둔다(7일 전 고지). 그 전에는 POST 가 503 intake_closed.
//   2026-10-08 = #439(10/1 고지 · 10/8 시행). 날짜만 보고 열리므로 그날 재배포가 필요 없다 — 열리면 로그 「[intake] 제출 열림」.
const INTAKE_ACCEPT_FROM = "2026-10-08";
const intakeApi = require("./intake-api.cjs")(app, {
  sbSelect, sbInsert, sbDelete, limit, verifyJWT, portal: studentPortal, parseIgnInput,
  findPlayer, pubgRankedByAccount, acceptFrom: INTAKE_ACCEPT_FROM,
});
// 제출 뒤 카드 · 접수 DM(PR-2) — 봇이 없으면 아무것도 안 한다(신청은 저장됐다).
intakeApi.hooks.onSubmitted = (row) => (intakeFlow ? intakeFlow.onSubmitted(row) : null);

// ── 수업 복기 API(§29 PR-1·PR-2 · /api/student-portal/{reviews,games,phases,images,feed} + /sessions 확장) ──
// student-portal 뒤 — 그 파일이 건 공유비밀 게이트·세션·불투명 id·scrub 을 같은 함수로 쓴다. 트레이너 쪽은 아래 mountTrainer(PR-3).
// §29 표가 없으면 이 라우트군만 503(기존 포털 라우트는 그대로 · 기동 로그 [review]).
// 초안 사진 정리(§3.7)는 아래 cronTick 이 reviewApi.draftSweep 을 부른다(env REVIEW_DRAFT_SWEEP · 기본 드라이런).
// discordDM = 보낸 복기의 연결 수업이 바뀌면 답한 트레이너에게 알린다(§44 · 2026-09-30).
// Item 669 — 수강생 앱 이벤트 → GmI 유비서 브리지. YUBISEO_BRIDGE_ENABLED=1 · URL · KEY 가 다 있어야 켜진다(기본 OFF)
const yubiseoBridge = require("./yubiseo-bridge.cjs").createYubiseoBridge();
// 결제 확정 → 유비서 안내(Item 687) — 결제 신청이 승인되면(디코 버튼 · 통장 짝 반영) 한 번. 기본 OFF(YUBISEO_BRIDGE_PAYMENT=1 + 브리지 켜짐).
//   멱등: eventId payment_confirmed:<신청번호> — 봇이 anon_meta 로 대상마다 1회. 실패해도 승인 흐름에 영향 없음.
async function emitPaymentConfirmed({ requestId, kind, games, studentId, trainerId }) {
  try {
    const yb = require("./yubiseo-bridge.cjs");
    if (!yb.paymentEnabled() || !yubiseoBridge.enabled || requestId == null || studentId == null) return;
    const [stu] = await sbSelect("students", `select=id,name,discord_id&id=eq.${Number(studentId)}&limit=1`).catch(() => []);
    if (!stu || !stu.discord_id) return;
    const tr = trainerId ? (await sbSelect("staff", `select=id,name,discord_id&id=eq.${Number(trainerId)}&limit=1`).catch(() => []))[0] : null;
    await yubiseoBridge.emit(yb.paymentEvent({ requestId, kind, games, student: stu, trainer: tr || null }));
  } catch (e) { console.error("[yubiseo-bridge] payment_emit", e?.name || "error"); }
}
const reviewApi = require("./review-api.cjs")(app, { sbSelect, sbInsert, sbPatch, sbUpsert, sbDelete, sbRpc, limit, discordDM, portal: studentPortal, yubiseoBridge });

// ── 예약·슬롯 (S1-b · /api/student-portal/{availability,bookings} + /api/trainer-portal/*) ──
// student-portal 뒤에 마운트해야 그 파일이 건 공유비밀 게이트(app.use(PREFIX))가 먼저 돈다.
// ── 트레이너 전용 포털 API (S1-c · /api/trainer-portal/{exchange,students,journals,sessions}) ──
// student-portal 과 같은 x-portal-secret 게이트·세션 서명을 쓴다(오너 결정 2026-09-15). booking-api 의
// /slots·/bookings 라우트도 이 모듈이 건 게이트 뒤에 서므로 **booking-api 보다 먼저** 마운트한다.
// sbRpc = 원장 대시보드(§9.13)가 「완료 확인 필요」를 최신으로 하려고 sweep_pending_review 를 부른다(트레이너 칸 목록과 같다).
// sbPatch · sbDelete = 명부 레벨 칸 · 종료 취소(계약 §9.16 · §9.17 · 2026-09-30).
const trainerPortal = require("./trainer-portal.cjs")(app, {
  sbSelect, sbInsert, sbUpsert, sbPatch, sbDelete, sbRpc, limit, getUser, portal: studentPortal,
});

// ── 「입금 받음」(계약 §9.40 · 오너 10/19) — 트레이너가 통장 입금을 대신 올린다 → 오너 승인 카드(앱 신청과 같은 버튼) ──
//   trainer-portal 뒤 — 그 파일의 게이트 · requireTrainer · scopedStudents 를 같은 함수로 쓴다. 봇(/입금받음)이 이 라우트를 부른다.
paymentReceived.mountPaymentReceived(app, trainerPortal, {
  sbSelect, sbInsert, limit, portal: studentPortal,
  payreqCard: (r, o) => (payreqPortalCard ? payreqPortalCard(r, o) : Promise.resolve(false)),
});

// ── 판수 맞추기(계약 §9.41.2 · §9.41.3) — 메모 붙여넣기 → 다른 줄만 → 원장 카드 한 장. 판수는 승인 때만 움직인다(§46). ──
reconcile = ledgerReconcile.mountReconcile(app, trainerPortal, {
  sbSelect, sbInsert, sbRpc, limit, portal: studentPortal,
  stateGet: (k) => opsStateGet(k), stateSet: (k, v) => opsStateSet(k, v),
  card: (b) => (reconcilePortalCard ? reconcilePortalCard(b) : Promise.resolve(false)),
});

// ── 수업 복기 트레이너 라우트(§29 PR-3 · /api/trainer-portal/{reviews,feedback,feed}) ──
// trainer-portal 뒤 — 그 파일이 건 게이트 뒤에 서고, 트레이너 판정·범위(담당 ∪ 최근 90일)·응답 가드를 같은 함수로 쓴다.
reviewApi.mountTrainer(trainerPortal);

// 「AI 무리 복기」 리플 API(/api/replay/* · docs/replay-ai.md §13) — 클립 피드백 엔진 부품 · 운영진 로그인만 · 닉네임 조회만 PUBG 한도를 쓴다(분당 4회 몫 · 줄 서기).
//   저장(§87 버킷 replay · replay_matches)이 없으면 메모리 캐시로 돈다.
require("./replay-api.cjs")(app, { findPlayer, pubgGet, getUser, limit, sbSelect, sbInsert });

// 「유비서 AI 1:1 밀착 레벨테스트」 비공개 베타 API(/api/yubi/* · yubi-leveltest.cjs)
//   동일 닉네임 30분 캐시 + 분당 최대 6콜 슬라이딩 윈도우로 기존 킬내기·등록계 10 RPM 쿼터 보호 · demo:true 는 API 0콜.
yubiLevelTest = require("./yubi-leveltest.cjs")(app, { findPlayer, pubgGet, computeBPI, limit, sbSelect, sbInsert });

// 「유비서 실시간 화면코칭」 AI 트레이너 API(/api/live-coach/* · live-coach.cjs · 설계서 v2.0 · DDL §114)
//   LIVE_COACH_ENABLED=1 이 아니면 전부 503 coach_closed(기본 닫힘) · ops_state 'live_coach:killswitch' { on: true } 로도 끈다.
//   쓰는 표는 training_* · ai_point_usages 뿐이다 — payments · lesson_sessions 무접촉(트레이너 급여 · 잠금월과 무관).
//   포인트(1P · 2P) 결제는 지갑 잔여식이 ai_point_usages 를 함께 빼게 된 뒤에 연다 — 그 전까지 remainingPoints 를 넘기지 않아 닫혀 있다.
const liveCoach = require("./live-coach.cjs")(app, {
  getUser, limit, sbSelect, sbInsert, sbPatch, sbUpsert,
  opsGet: async (key) => (process.env.SUPABASE_URL ? (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null : null),
});
// 재배포 · 재기동 신호가 오면 흐르던 세션을 멈춘 상태로 적어 두고 내려간다(남은 시간 보존 · 최대 3초). 기능이 꺼져 있으면 손대지 않는다.
if (process.env.LIVE_COACH_ENABLED === "1") {
  process.once("SIGTERM", () => {
    const bye = () => process.exit(0);
    const t = setTimeout(bye, 3000); if (t.unref) t.unref();
    liveCoach.shutdown().catch(() => {}).then(bye);
  });
}

// ── 트레이너별 판수 부족 알림(§45 · 2026-09-30 오너 판정 B — 재결제 안내) ──
// 트레이너별 잔여가 0 미만이 되면 수강생·그 트레이너에게 DM 1회 · 다시 0 이상이 될 때까지 재발송 없음 · 풀리면 조용히 닫는다.
// cronTick(10분)이 전체를 보고, 판수가 움직인 자리(「완료」 · /수업등록 · /판수정정 · 예약) 직후에 그 수강생만 다시 본다.
// STUDENT_APP_URL = 수강생 DM 끝의 앱 링크(학생 앱은 다른 저장소라 오너가 준 주소를 적는다 · 비어 있으면 링크 줄 없이).
// notifyAssigned = 담당 트레이너에게도 보낼지 — 오너 판정 2026-09-30 「판수가 모자란 그 트레이너에게만」 → 끈다.
const STUDENT_APP_URL = "https://app.mriacademy.gg";   // 오너 확인 2026-09-30
// 디코 ↔ 앱 복기 연동(계약 §9.46) — 거울 카드 「앱에서 보기」 링크가 이 주소를 쓴다
reviewSync = require("./review-sync.cjs").createReviewSync({
  getClient: () => botClient,
  sb: { select: sbSelect, insert: sbInsert, patch: sbPatch, upsert: sbUpsert },
  importImage: (x) => reviewApi.importImage(x), firstImage: (id) => reviewApi.firstImage(id),
  opaqueId: (k, id) => studentPortal.opaqueId(k, id), appUrl: STUDENT_APP_URL,
  opsGet: (k) => opsStateGet(k), opsSet: (k, v) => opsStateSet(k, v),
});
const gamesShort = require("./games-short.cjs")({
  sbSelect, sbInsert, sbPatch, sbRpc, discordDM, appUrl: STUDENT_APP_URL, notifyAssigned: false,
});

// ── 신청 창구 흐름(intake-cards.cjs · PR-2 · PR-3) — 카드 버튼 · 제출 훅 · cronTick 재알림 · 트레이너 앱 라우트가 같이 쓴다 ──
//   보내기 · 고치기는 봇(botClient)이 로그인한 뒤에만 된다. 봇이 없거나 아직이면 null · false — 상태 전이는 그대로 돈다.
//   계좌 = 수강생 앱 입금 안내와 같은 env 3개(PAY_BANK_*) · 하나라도 없으면 DM ② 를 보내지 않는다(빈 계좌 금지).
intakeFlow = require("./intake-cards.cjs").mountIntakeFlow({
  sbSelect, sbInsert, sbPatch, sbUpsert, sbRpc, ownerDiscordId: process.env.MRI_OWNER_ID,
  bank: () => ({ name: process.env.PAY_BANK_NAME, account: process.env.PAY_BANK_ACCOUNT, holder: process.env.PAY_BANK_HOLDER }),
  appUrl: STUDENT_APP_URL,
  send: async (discordId, payload) => {
    if (!botClient || !discordId) return null;
    try {
      const u = await botClient.users.fetch(String(discordId));
      const m = await u.send(payload);
      return { channelId: m.channelId, messageId: m.id };
    } catch (e) { console.error("intake_send", e?.code || "", e?.message); return null; }
  },
  edit: async (channelId, messageId, payload) => {
    if (!botClient) return false;
    try {
      const ch = await botClient.channels.fetch(String(channelId));
      await ch.messages.edit(String(messageId), payload);
      return true;
    } catch (e) { console.error("intake_edit", e?.code || "", e?.message); return false; }
  },
});

// ── 레벨 테스트 접수 자동화 2단계(계약 §9.49 · DDL §91 · 총무 11/2) — /go 칸 고르기 · 「입금했어요」 · 확정 ──
//   칸 = trainer_slots consult 90분 · 가확정 = payment_requests(대기 · requested_by go:<신청>) · 확정 = 오너 승인 → §18d payments.
//   점검 2분마다(확정 감지 · 거절이면 다시 대기 · 입금 기한 지난 예약 풀기). 통장 짝 자동 확정은 꺼짐(GO_AUTO_CONFIRM · 오너 OK 뒤).
goLevelTest = require("./go-level-test.cjs").mountGoLevelTest(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, whoami: goApply.whoami,
  opaqueId: studentPortal.opaqueId, readOpaqueId: studentPortal.readOpaqueId,
  dm: (id, text) => discordDM(id, text), ownerDiscordId: process.env.MRI_OWNER_ID,
  bank: () => ({ name: process.env.PAY_BANK_NAME, account: process.env.PAY_BANK_ACCOUNT, holder: process.env.PAY_BANK_HOLDER }),
  cardLink: () => require("./payreq-intake.cjs").cardLinksFromEnv(process.env, require("./payreq-intake.cjs").GROBLE_LINK_ENV_INTAKE).links.levelTest || null,
  fee: () => require("./intake-api.cjs").levelTestWon(),
  payreqCard: (r, o) => (payreqPortalCard ? payreqPortalCard(r, o) : Promise.resolve(false)),
});
if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
  setInterval(() => goLevelTest.sweep().catch((e) => console.error("[go-lt] sweep", e?.status || e?.message)), 2 * 60_000);
}
// ── 신청 창구 트레이너 앱 라우트(계약 §9.20 · PR-3 · /api/trainer-portal/applications*) ──
// trainer-portal 뒤 — 그 파일이 건 공유비밀 게이트 · 트레이너 판정 · 응답 가드를 같은 함수로 쓴다.
// 상태 전이는 위 흐름(intakeFlow) 한 벌이라 앱에서 누른 것도 디스코드 카드에 그대로 보인다.
require("./intake-trainer.cjs")(app, { sbSelect, limit, trainer: trainerPortal, portal: studentPortal, flow: () => intakeFlow,
  intakeOpensOn: INTAKE_ACCEPT_FROM });                            // 신청 목록의 「intake」 키(계약 §9.25)

// ── 상담 보드(계약 §9.23 · 설계 docs/consult-board-design.md · §60 · /api/trainer-portal/consults*) ──
// 레벨 테스트 · 클랜 상담 · 일반 상담을 한 보드로 — 신청 · 레벨 테스트 예약 · 상담 기록을 카드 한 장으로 묶는다.
// 결제는 읽기만(상담 가산은 그대로 payments.handler_id) · 신청 등록은 위 흐름(intakeFlow.enroll) 한 벌 · 「고민 중」 3일 DM 은 cronTick.
// 피드백 채널 짝 「맞아요」(계약 §9.46.11) — 트레이너 앱이 확인 대기 채널을 확정 · 원장은 그룹 · 무시도
require("./review-pairing.cjs").mountReviewPairing(app, {
  sbSelect, opsGet: (k) => opsStateGet(k), reviewSync: () => reviewSync, trainer: trainerPortal, portal: studentPortal, limit,
});
const consultBoard = require("./consult-board.cjs")(app, {
  sbSelect, sbInsert, sbPatch, limit, discordDM, trainer: trainerPortal, portal: studentPortal, flow: () => intakeFlow,
  dmEnrolled: require("./intake-cards.cjs").dmEnrolled, appUrl: STUDENT_APP_URL,
});

// ── 레벨 테스트 「완료」 → 상담 기록 자동 생성(오너 OK 2026-09-30 · consult-record.cjs) ──
// 봇 /수업등록 진단상담과 같은 consults 기록 + 상담 가산용 결제 진행자(payments.handler_id · 비어 있을 때 · 한 건일 때만).
// 결제를 못 찾거나(0건 · 여러 건) 진행자를 못 채우면 오너에게 한 줄 — 가산이 빠진 채 지나가지 않게.
const consultRecorder = require("./consult-record.cjs")({ sbSelect, sbInsert, sbPatch });
const LEVELTEST_WARN = {
  payment_missing: "상담 결제를 못 찾았어 — 입금이 들어오면 결제에 진행자를 적어줘",
  payment_ambiguous: "상담 결제가 여러 건이라 고르지 않았어 — 맞는 결제에 진행자를 적어줘",
  handler_differs: "결제에 이미 다른 진행자가 적혀 있어서 그대로 뒀어",
  handler_patch_failed: "결제에 진행자를 못 적었어(정산 잠긴 달일 수 있어) — 확인해줘",
};
function onLevelTestDone(bookingId, staff) {
  // 신청 창구 예약이면 신청을 「마침」으로(계약 §9.20.5 · 입금 전이어도) — 상담 기록과 따로 돈다
  if (intakeFlow) intakeFlow.markTested(bookingId).catch((e) => console.error("intake_tested", bookingId, e?.status || "", e?.message));
  consultRecorder.recordLevelTestDone({ bookingId, trainerId: staff.id, trainerName: staff.name })
    .then((r) => {
      if (r?.skipped) return;
      console.log(`[leveltest] 상담 기록 #${r.consultId} · 예약 #${bookingId} · 결제 ${r.paymentId || "없음"} · 진행자 ${r.handlerSet ? "채움" : "그대로"}`);
      if (r.warn) ownerDM(`레벨 테스트 완료 — ${r.studentName} · 진행 ${staff.name} · ${r.playedOn}\n`
        + `상담 기록 #${r.consultId} 남김 · ${LEVELTEST_WARN[r.warn] || r.warn}`);
    })
    .catch((e) => {
      console.error("leveltest_consult", bookingId, e?.status || e?.message);
      ownerDM(`⚠️ 레벨 테스트 완료 — 상담 기록 실패 · 예약 #${bookingId} · 진행 ${staff.name} · 직접 기록해줘`);
    });
}

// 개인 레슨 자동 완료(계약 §9.39) — 기록은 ops_state 'auto-complete' 한 줄. 틱은 cronTick · [수업 안 함] 은 아래 booking-api 의 hold 라우트
const autoComplete = autoCompleteMod.createAutoComplete({
  sbSelect, sbRpc,
  stateGet: async (k) => { const rows = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(k)}&limit=1`); return rows.length ? rows[0].value : null; },
  stateSet: (k, v) => sbUpsert("ops_state", { key: k, value: v, updated_at: new Date().toISOString() }, "key"),
});
require("./booking-api.cjs")(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, discordDM, portal: studentPortal, trainer: trainerPortal, yubiseoBridge,
  onSelfBooked: (sid) => { appSeen.selfBooked(sid).catch(() => {}); },   // §9.75 — 앱에서 직접 잡은 예약(졸업 판정)
  autoComplete,                                                     // §9.39 [수업 안 함] → hold
  recorder: lessonRecorder,                                         // §9.29 — 취소한 기록만 있는 날의 「완료」를 대신 기록
  // §9.91.5 — 같은 날 기록이 어느 수업 것인지 확실하지 않아 P 를 빼지 않고 멈춘 그룹 레슨. 이름은 안 싣는다
  onGroupUnclear: groupUnclearDM,
  onGamesChanged: (studentIds) => gamesShort.check(studentIds),   // §45 — 「완료」 · 예약(선차감) 직후
  onConsultDone: onLevelTestDone,                                  // 레벨 테스트 「완료」 → 상담 기록
  // 레벨 테스트 「완료」의 레벨(계약 §9.16) — 명부 레벨 칸 · 직강생이면 false(반 레벨이 따라간다)
  setLevel: async (studentId, level, staff) => (await trainerPortal.setLevel(studentId, level, staff)).ok,
  // 칸 목록의 레벨 테스트 안내 키(계약 §9.25) — 신청 창구 오픈일 · 봇 「진단상담」 입구
  levelTest: { intakeOpensOn: INTAKE_ACCEPT_FROM, botRecordOpen: () => consultBotOpen() },
});

// ── 트레이너·수강생 앱 자동화 3종(trainer-automation.cjs · 계약 §9.80.8 · §9.83 · §9.84 · mri-trainer-app #69 연동) ──
//   /api/trainer-portal/trainer/{voice-drafts,pending-bookings,bookings/:id/confirm|decline,unavailability,group-schedules}
//   DDL §105/§110/§111 미실행 배포에서는 503 schema_missing 으로 폴백해 부팅 · 기존 포털에 영향이 없다.
require("./trainer-automation.cjs").mountTrainerAutomation(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, portal: studentPortal, trainer: trainerPortal,
  recorder: lessonRecorder,                                         // 음성 초안의 「맞음」도 같은 날 그룹이 먼저 끝났으면 개인 회차를 따로 적는다
  onGroupUnclear: groupUnclearDM,
  onGamesChanged: (studentIds) => gamesShort.check(studentIds),
});

// ── 강의 메인 체제 — AI(유비서)가 원장 칸을 구글 캘린더와 맞춰 여닫는 원장 API + 시간 오픈 요청 큐 + 유비서 조회 3종(slot-sync.cjs · 계약 §9.88 · 오너 12/2) ──
//   /api/owner/slots/* · /api/owner/slot-requests/* · /api/owner/students/active · /api/yubi-academy/{student-status,available-slots,owner-briefing}
//   인증 = 기존 오너 토큰(reqOwner · 사이트 JWT · 새 env 없음). 칸은 §47 open_trainer_slots · §23 cancel_slot 로만 여닫고 예약 칸은 절대 안 닫는다.
//   캘린더는 읽지 않는다 — 유비서가 MCP 로 읽은 busy 시각 배열만 받는다. 판수 경로(lesson_sessions · enrollments)는 쓰지 않는다.
//   §113 slot_open_requests 미실행이면 요청 큐 라우트만 503 schema_missing.
require("./slot-sync.cjs")(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, getUser, reqOwner, discordDM,
  stateGet: (k) => opsStateGet(k), stateSet: (k, v) => opsStateSet(k, v),
  calendar: googleCalendar,
});

// ── 자비스(유비서) 수업 자동 개폐 — 방송 · 녹화 · 채팅 근거로 원장 수업을 열고 닫고 복기까지(jarvis-lessons.cjs · Item #105 · 오너 12/5) ──
//   앱 「완료 · 기록하기」와 같은 DB 함수만 부른다 · 다른 트레이너 칸은 allowTrainerDeduct 없이 쓰지 않는다 · DDL · 새 env 없음(OWNER_API_KEY 재사용).
require("./jarvis-lessons.cjs").mountJarvisLessons(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, getUser, reqOwner,
  onGamesChanged: (studentIds) => gamesShort.check(studentIds),
  onConsultDone: onLevelTestDone,
  onHeld: (x) => groupUnclearDM({ ...x, held: true }),              // §9.91.5 — 그대로 닫으면 개인 회차가 0회 빠지는 날
});

// ── 구글 캘린더 ↔ 원장 직강 10분 실시간 자동 동기화(calendar-course-sync.cjs · Item #139) ──
//   POST /api/jarvis/calendar-sync (오너 JWT 또는 x-admin-key · ?dryRun=1 지원) + 10분 자동 틱.
//   GOOGLE_CALENDAR_ID · GOOGLE_CALENDAR_SA · SUPABASE 키가 없으면 안전한 no-op. kill-switch: CALENDAR_COURSE_SYNC_DISABLED=1 / ops_state.
const calendarCourseSyncMod = require("./calendar-course-sync.cjs");
const calendarCourseSync = calendarCourseSyncMod.mountCalendarCourseSync(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, getUser, reqOwner,
  stateGet: (k) => opsStateGet(k), stateSet: (k, v) => opsStateSet(k, v),
  calendar: googleCalendar,
  ownerDM: (m) => discordDM(process.env.MRI_OWNER_ID, m),            // 1시간 칸 수업은 자동으로 안 적고 원장에게 알린다
});
if (googleCalendar && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY && !calendarCourseSyncMod.isDisabledByEnv()) {
  setInterval(() => {
    calendarCourseSync.tick().catch((e) => console.error("[calendar-course-sync] interval", e?.status || e?.message));
  }, calendarCourseSyncMod.INTERVAL_MS).unref?.();
  console.log("[calendar-course-sync] 10분 자동 동기화 활성");
}

// 그로블 웹훅 전용 pending payment_requests 생성기(Item #680) — payment_requests 단일 테이블만 쓰며
// payments / students / lesson_enrollments / courses 쓰기는 구조적으로 차단(무사고 원칙 유지).
const insertGroblePayreq = (row) => sbInsert("payment_requests", row);
// 결제한 날을 모르던 카드 신청에 그로블 결제 날을 채운다 — 대기 중이고 **아직 모름인** 한 줄의 paid_on · memo 만(원장이 그 사이 적은 날을 덮지 않는다)
const fillGroblePaidOn = (id, paid_on, memo) => sbPatch("payment_requests", `id=eq.${Number(id)}&status=eq.pending&memo=like.${encodeURIComponent(`*${payreqPaidOn.DAY_UNKNOWN}*`)}`, { paid_on, memo });
// 그로블 내용과 다르거나 환불된 신청의 승인을 멈춘다 — 대기 중이고 아직 안 멈춘 한 줄의 hold_note 만 적는다(정정 대기 §48 과 같은 칸 · 반려는 그대로 된다)
const holdGroblePayreq = (id, note) => sbPatch("payment_requests", `id=eq.${Number(id)}&status=eq.pending&hold_note=is.null`, { hold_note: note });

// ── 그로블(Groble) 실시간 결제 웹훅 수신(groble-webhook.cjs · Item #144 · #680) ──
//   POST /api/webhooks/groble (공식 서명 GROBLE_WEBHOOK_SECRET · 없으면 알림만 하고 P 승인 카드는 없음 · 그동안 토큰 GROBLE_WEBHOOK_TOKEN 이 있으면 틀린 요청은 받지 않는다)
//   GET  /api/webhooks/groble/recent (최근 20건 메모리 링버퍼 · 오너 JWT 또는 x-admin-key=OWNER_API_KEY)
//   무사고 원칙: students/payment_requests 읽기전용 조회 + pending payment_requests 1건 생성(오너 승인 카드)만 허용 · payments/students/lesson_enrollments/courses 쓰기 절대 금지 · 연락처 마스킹.
require("./groble-webhook.cjs").mountGrobleWebhook(app, {
  sbSelect,
  isDbReady: () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
  stateGet: opsStateGetStrict,   // 읽기 실패를 「기록 없음」으로 보면 지난 중복 기록을 지운다
  stateSet: opsStateSetStrict,
  createPayreq: insertGroblePayreq,
  passCards: true,               // 시간권 카드 결제 → 승인 카드. 승인하면 산 시간이 들어간다(pass-payment.cjs)
  payreqCard: (r, o) => (payreqPortalCard ? payreqPortalCard(r, o) : Promise.resolve(false)),
  holdPayreq: holdGroblePayreq,
  passRefunded: passPay.markRefunded,      // 전액 환불이면 새 예약과 이용 기간 알림이 멈추고, 일부 환불이면 원장에게 묻는다
  fillPaidOn: fillGroblePaidOn,
  ownerDM: (m) => discordDM(process.env.MRI_OWNER_ID, m),
  fetch: (...a) => fetch(...a),
  limit,
  getUser,
  reqOwner,
});

// ── Meta 공식 Instagram 댓글→팔로우 확인→개인 DM 자동화 Webhook(lib/ig-comment-dm.cjs · Item #724) ──
//   GET  /api/webhooks/instagram        (Meta Webhook 구독 검증 · IG_WEBHOOK_VERIFY_TOKEN 상수시간 비교)
//   POST /api/webhooks/instagram        (원본 바이트 HMAC-SHA256 X-Hub-Signature-256 검증 · 기본 Dry-Run OFF)
//   GET  /api/webhooks/instagram/status (최근 20건 링버퍼·카운터 · 오너 JWT 또는 x-admin-key=OWNER_API_KEY)
require("./lib/ig-comment-dm.cjs").mountIgCommentDm(app, {
  isDbReady: () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
  stateGet: (k) => opsStateGet(k),
  stateSet: (k, v) => opsStateSet(k, v),
  fetch: (...a) => fetch(...a),
  limit,
  getUser,
  reqOwner,
});

// ── GmI 정식 클랜원 비상연락망 비공개 등록 API + 정적 페이지(/clan-verify · Item #57 · DDL §115) ──
//   실명·거주지·휴대폰번호 원문은 GET /me 와 서버 로그에 절대 노출하지 않는다.
//   export-contacts · mark-synced 는 오너 전용(reqOwner JWT 또는 CLAN_VERIFY_OWNER_KEY / OWNER_API_KEY).
require("./clan-verify.cjs").mountClanVerify(app, {
  getUser, reqOwner, sbSelect, sbUpsert, sbPatch, limit,
  resolveGuildNick: async (discordId) => {
    if (!botClient) return null;
    for (const gid of [process.env.LESSON_GUILD_ID, process.env.GUILD_ID].filter(Boolean)) {
      try {
        const g = botClient.guilds.cache.get(gid) || await botClient.guilds.fetch(gid);
        const m = g && (g.members.cache.get(discordId) || await g.members.fetch(discordId));
        if (m && (m.nickname || m.displayName)) return m.nickname || m.displayName;
      } catch (_) { /* 길드 미가입이면 다음 길드 또는 OAuth 표시명으로 폴백 */ }
    }
    return null;
  },
});
{
  let clanVerifyHtml = null;
  try { clanVerifyHtml = require("node:fs").readFileSync(nodePath.join(__dirname, "clan-verify.html"), "utf8"); }
  catch (e) { console.error("clan_verify_html_load", e?.message); }
  const sendClanVerify = (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (!clanVerifyHtml) return res.status(503).send("page_unavailable");
    res.type("html").send(clanVerifyHtml);
  };
  const pageLimit = limit("clan_verify_page", 60, 60_000);
  app.get("/clan-verify", pageLimit, sendClanVerify);
  app.get("/clan-verify.html", pageLimit, sendClanVerify);
}

// ── GmI 클랜 통합 포털 Phase 1 API + 정적 페이지(/gmi · gmi.mriacademy.gg · Item #284 · DDL §119) ──
//   AES-256-GCM 암호화 저장 · 마스킹 기본 반환 · 영구 블랙리스트/중복 자동 탐지 · 관리자 열람 감사 로그 강제.
require("./gmi-portal.cjs").mountGmiPortal(app, {
  getUser,
  reqOwner,
  adminDiscordIds: () => [
    process.env.MRI_OWNER_ID || "",
    ...OWNER_IDS_T,
    ...(process.env.GMI_OFFICER_DISCORD_IDS || "").split(","),
    ...(process.env.GMI_ADMIN_DISCORD_IDS || "").split(","),
  ],
  sbSelect,
  sbInsert,
  sbUpsert,
  sbPatch,
  limit,
  resolveGuildNick: async (discordId) => {
    if (!botClient) return null;
    for (const gid of [process.env.LESSON_GUILD_ID, process.env.GUILD_ID].filter(Boolean)) {
      try {
        const g = botClient.guilds.cache.get(gid) || await botClient.guilds.fetch(gid);
        const m = g && (g.members.cache.get(discordId) || await g.members.fetch(discordId));
        if (m && (m.nickname || m.displayName)) return m.nickname || m.displayName;
      } catch (_) { /* 길드 미가입 시 OAuth 표시명으로 폴백 */ }
    }
    return null;
  },
});
{
  let gmiPortalHtml = null;
  try { gmiPortalHtml = require("node:fs").readFileSync(nodePath.join(__dirname, "gmi.html"), "utf8"); }
  catch (e) { console.error("gmi_portal_html_load", e?.message); }
  const sendGmiPortal = (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (!gmiPortalHtml) return res.status(503).send("page_unavailable");
    res.type("html").send(gmiPortalHtml);
  };
  const pageLimit = limit("gmi_portal_page", 60, 60_000);
  app.get("/gmi", pageLimit, sendGmiPortal);
  app.get("/gmi.html", pageLimit, sendGmiPortal);
}

// ── GmI 시즌 등록계 공개 정책 + 로그인 본인 등록계·46시즌+ 최고 전적 1개 조회 API (항목 1285) ──
clanRegistryMod.mountClanRegistryApi(app, {
  getUser,
  sbSelect,
  pubgRankedByAccount: process.env.PUBG_API_KEY ? pubgRankedByAccount : null,
  limit,
  currentSeason: () => PUBG_CUR_SEASON_NUM,
});

// ── MRI 배그 성장·브리핑퀴즈·개념티어·BG-TI·깐부매칭 모바일 앱 MVP(/pubg-app · Item #61 · DDL §116) ──
//   portal/guard.ts 금지 필드 가드 준수 · 기존 유료 상담 상품명과 완전 독립 · 안티치트 안전 읽기전용 상태 UI
//   Phase 3: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY 가 있으면 pubg_app_* (§117) 에 영속, 없거나 실패하면 메모리로 폴백
{
  const { createSupabaseRest, createPubgAppLiveStore } = require("./pubg-app-live.cjs");
  const pubgAppRest = createSupabaseRest({ url: process.env.SUPABASE_URL, serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY });
  const pubgAppCommunity = require("./pubg-app-data.cjs").createCommunityStore({ filePath: process.env.PUBG_APP_COMMUNITY_FILE || null });
  // Phase 4: 30초 복기 「최근 전적 1클릭」 — PUBG_API_KEY 가 있을 때만 켠다(없으면 라우트가 503 + 직접 입력 폴백)
  //   기존 findPlayer · pubgGet(캐시) 재사용 · 선수 조회 60초 캐시(최근 매치가 1시간 묵지 않게) · 매치 본문 1시간 캐시
  //   PUBG 키(기본 10 RPM)는 G드컵 · 전적 기능과 함께 쓴다 — 앱 조회는 전체 합쳐 분당 4회로 묶어 다른 기능 몫을 지킨다(초과 시 429 → 직접 입력 안내)
  const PUBG_APP_LOOKUPS_PER_MIN = 4;
  const pubgAppLookupTimes = [];
  const pubgAppRecentMatch = process.env.PUBG_API_KEY
    ? async ({ platform, nickname }) => {
        const nowMs = Date.now();
        while (pubgAppLookupTimes.length && nowMs - pubgAppLookupTimes[0] > 60_000) pubgAppLookupTimes.shift();
        if (pubgAppLookupTimes.length >= PUBG_APP_LOOKUPS_PER_MIN) { const e = new Error("pubg_app_lookup_cap"); e.status = 429; throw e; }
        pubgAppLookupTimes.push(nowMs);
        const player = await findPlayer(platform, nickname, 60_000);
        const matchRef = player?.relationships?.matches?.data?.[0];
        if (!matchRef?.id) return null;
        const match = await pubgGet(`/shards/${platform}/matches/${encodeURIComponent(matchRef.id)}`, 3600_000);
        const me = (match.included || []).find((x) => x.type === "participant" && x.attributes?.stats?.playerId === player.id);
        if (!me) return null;
        const st = me.attributes.stats;
        return {
          mapName: match.data?.attributes?.mapName,
          gameMode: match.data?.attributes?.gameMode,
          createdAt: match.data?.attributes?.createdAt,
          kills: st.kills,
          damageDealt: st.damageDealt,
          winPlace: st.winPlace,
        };
      }
    : null;
  const PUBG_MATCH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const pubgAppRecentMatches = process.env.PUBG_API_KEY
    ? async ({ platform, nickname, count = 10, signal } = {}) => {
        const nowMs = Date.now();
        while (pubgAppLookupTimes.length && nowMs - pubgAppLookupTimes[0] > 60_000) pubgAppLookupTimes.shift();
        if (pubgAppLookupTimes.length >= PUBG_APP_LOOKUPS_PER_MIN) { const e = new Error("pubg_app_lookup_cap"); e.status = 429; throw e; }
        pubgAppLookupTimes.push(nowMs);
        const safePlatform = platform === "kakao" ? "kakao" : "steam";
        const ctrl = new AbortController();
        const onOuterAbort = () => ctrl.abort();
        if (signal) {
          if (signal.aborted) ctrl.abort();
          else signal.addEventListener("abort", onOuterAbort, { once: true });
        }
        const abortTimer = setTimeout(() => ctrl.abort(), 6500);
        try {
          if (ctrl.signal.aborted) return [];
          const player = await findPlayer(safePlatform, nickname, 60_000);
          if (ctrl.signal.aborted) return [];
          const refs = (player?.relationships?.matches?.data || []).slice(0, Math.max(1, Math.min(10, Number(count) || 10)));
          if (!refs.length) return [];
          const apiKey = process.env.PUBG_API_KEY;
          const out = [];
          for (const ref of refs) {
            if (ctrl.signal.aborted) break;
            const matchId = typeof ref?.id === "string" ? ref.id.trim() : "";
            if (!PUBG_MATCH_UUID_RE.test(matchId)) continue;
            try {
              const matchPath = `/shards/${safePlatform}/matches/${matchId}`;
              const cacheKey = "pubg:" + matchPath;
              let match = cacheGet(cacheKey);
              if (!match) {
                const resp = await fetch(new URL(matchPath, PUBG_API_BASE), {
                  headers: { Authorization: "Bearer " + apiKey, Accept: "application/vnd.api+json" },
                  signal: ctrl.signal,
                });
                if (!resp.ok) continue;
                match = await resp.json();
                cacheSet(cacheKey, match, 3600_000);
              }
              if (ctrl.signal.aborted) break;
              const me = (match.included || []).find((x) => x.type === "participant" && x.attributes?.stats?.playerId === player.id);
              if (!me) continue;
              const st = me.attributes.stats || {};
              out.push({
                kills: Number(st.kills) || 0,
                damageDealt: Number(st.damageDealt) || 0,
                timeSurvived: Number(st.timeSurvived) || 0,
                winPlace: Number(st.winPlace) || 50,
              });
            } catch {
              if (ctrl.signal.aborted) break;
              /* 개별 매치 조회 실패 시 나머지 매치로 집계 */
            }
          }
          return out;
        } finally {
          clearTimeout(abortTimer);
          if (signal) signal.removeEventListener("abort", onOuterAbort);
        }
      }
    : null;
  require("./pubg-app.cjs").mountPubgApp(app, {
    limit,
    communityStore: pubgAppCommunity,
    liveStore: createPubgAppLiveStore({ rest: pubgAppRest, community: pubgAppCommunity }),
    recentMatches: pubgAppRecentMatches,
    recentMatch: pubgAppRecentMatch,
    // 성장 퍼널 요약(/api/pubg-app/funnel/summary)은 운영 키 전용 — 기존 x-admin-key 판정을 그대로 쓴다(새 env 없음)
    isAdmin: gdcupAdmin,
  });
}
{
  let pubgAppHtml = null;
  let pubgAppManifest = null;
  try { pubgAppHtml = require("node:fs").readFileSync(nodePath.join(__dirname, "pubg-app.html"), "utf8"); }
  catch (e) { console.error("pubg_app_html_load", e?.message); }
  try { pubgAppManifest = require("node:fs").readFileSync(nodePath.join(__dirname, "pubg-app.webmanifest"), "utf8"); }
  catch (e) { console.error("pubg_app_manifest_load", e?.message); }
  const sendPubgApp = (req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    if (!pubgAppHtml) return res.status(503).send("page_unavailable");
    res.type("html").send(pubgAppHtml);
  };
  const sendPubgAppManifest = (req, res) => {
    if (!pubgAppManifest) return res.status(404).send("manifest_unavailable");
    res.type("application/manifest+json").send(pubgAppManifest);
  };
  const pubgAppPageLimit = limit("pubg_app_page", 60, 60_000);
  app.get("/pubg-app", pubgAppPageLimit, sendPubgApp);
  app.get("/pubg-app/", pubgAppPageLimit, sendPubgApp);
  app.get("/pubg-app.html", pubgAppPageLimit, sendPubgApp);
  app.get("/pubg-app.webmanifest", pubgAppPageLimit, sendPubgAppManifest);
  // Phase 4 오프라인 서비스워커 — 정적 앱 셸만 캐시 · /api 는 언제나 네트워크(sw-pubg-app.js 주석 참조)
  let pubgAppSw = null;
  try { pubgAppSw = require("node:fs").readFileSync(nodePath.join(__dirname, "sw-pubg-app.js"), "utf8"); }
  catch (e) { console.error("pubg_app_sw_load", e?.message); }
  app.get("/sw-pubg-app.js", pubgAppPageLimit, (req, res) => {
    if (!pubgAppSw) return res.status(404).send("sw_unavailable");
    res.setHeader("Cache-Control", "no-cache");
    res.type("application/javascript").send(pubgAppSw);
  });
  // Phase 9 실사 배그 장면 정적 서빙(/pubg-app-scenes/*.webp · Cache-Control 포함 · 메모리 화이트리스트)
  require("./pubg-app.cjs").mountPubgAppScenes(app, { limit });
}

// ── 오너 전용 「아이언맨 자비스」 라이브 음성 MVP (/api/jarvis/* + /jarvis) ──
require("./lib/jarvis-live.cjs").mountJarvisLive(app, { limit });
{
  let jarvisHtml = null;
  let jarvisManifest = null;
  try { jarvisHtml = require("node:fs").readFileSync(nodePath.join(__dirname, "jarvis.html"), "utf8"); }
  catch (e) { console.error("jarvis_html_load", e?.message); }
  try { jarvisManifest = require("node:fs").readFileSync(nodePath.join(__dirname, "jarvis.webmanifest"), "utf8"); }
  catch (e) { console.error("jarvis_manifest_load", e?.message); }
  const jarvisPageLimit = limit("jarvis_page", 60, 60_000);
  const sendJarvisHtml = (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (!jarvisHtml) return res.status(503).send("page_unavailable");
    res.type("html").send(jarvisHtml);
  };
  const sendJarvisManifest = (_req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    if (!jarvisManifest) return res.status(404).send("manifest_unavailable");
    res.type("application/manifest+json").send(jarvisManifest);
  };
  app.get("/jarvis", jarvisPageLimit, sendJarvisHtml);
  app.get("/jarvis/", jarvisPageLimit, sendJarvisHtml);
  app.get("/jarvis.html", jarvisPageLimit, sendJarvisHtml);
  app.get("/jarvis.webmanifest", jarvisPageLimit, sendJarvisManifest);
}

// ── 트레이너 앱 「수업 기록하기(예약 없이)」·「판수 조정 요청」(계약 §9.9 · §9.10 · 오너 최우선 2026-09-30) ──
// 수업 기록은 봇 /수업등록 과 같은 함수(lessonRecorder)로 쓴다. 조정은 요청만 남기고 오너 카드 승인(§46)이 판수를 움직인다.
// 이 두 화면이 운영에 나간 날 /수업등록 레슨 · /판수정정 잠금을 켠다(계약 §9.7 · LESSON_LOCK_*).
// 9/30 오너 확정(계약 §9.18): ±10판 이하는 트레이너가 바로 반영 · 넘으면 종전 승인 카드 · + 조정은 오너에게 알림만.
// 그룹 레슨 기록을 원장이 봐야 할 때(§9.91.5) — 멈춤 · 거의 동시에 두 번 · 닫다가 답이 끊김. 같은 예약 · 같은 까닭은 한 번만 부른다. 이름은 안 싣는다
function groupUnclearDM({ bookingId, studentId, day, twice, lost, found, unmarked, held }) {
  const what = `${bookingId ? `예약 #${bookingId}` : `수강생 #${studentId}`} · ${day}`;
  return discordDM(process.env.MRI_OWNER_ID, found
    ? `⚠️ 수업 기록을 저장하다 답이 끊겼는데 찾아보니 들어가 있어 — ${what}\n같은 때 다른 기록이 끼어들었으면 하나가 빠졌을 수 있어. 앱에서 그날 기록 수를 한 번 봐줘`
    : held
    ? `⚠️ 개인 레슨을 자동으로 닫지 않았어 — ${what}\n같은 날 그룹 레슨이나 취소한 기록이 있어서 그대로 닫으면 개인 회차가 안 빠져. 앱에서 그 예약의 완료를 눌러줘`
    : unmarked
    ? `⚠️ 그룹 레슨 회차는 빠졌는데 판수 표시를 못 남겼어 — ${what}\n이 기록을 앱에서 고치면 회차가 틀리게 빠질 수 있어. 고칠 일이 있으면 먼저 확인해줘`
    : twice
    ? `⚠️ 그룹 레슨이 거의 동시에 두 번 기록됐어 — ${what}\nP 가 두 번 빠졌을 수 있어. 앱에서 그날 기록을 보고 하나를 취소해줘`
    : lost
      ? `⚠️ 수업 기록을 저장하다 답이 끊겼어 — ${what}\nP 가 다 빠졌는지 확인이 안 돼. 예약은 다시 열지 않았어. 앱에서 그날 기록을 보고 모자라면 고쳐줘`
      : `⚠️ 그룹 레슨 완료가 멈췄어 — ${what}\n같은 날 기록이 이 수업 것인지 확실하지 않아서 회차는 안 뺐어. 앱에서 그날 기록을 확인해줘`);
}
require("./trainer-lessons.cjs")(app, {
  sbSelect, sbInsert, sbPatch, sbRpc, limit, recorder: lessonRecorder, trainer: trainerPortal, portal: studentPortal,
  adjreqCard: (a) => (adjreqPortalCard ? adjreqPortalCard(a) : Promise.resolve(false)),
  // + 조정 바로 반영 · 그 되돌림 — 오너 DM(승인 버튼 없음). 보냈는지를 돌려준다(owner_notified).
  ownerAlert: (a) => discordDM(process.env.MRI_OWNER_ID, adjustAlertText(a)),
  onGroupUnclear: groupUnclearDM,
  onGamesChanged: (studentIds) => gamesShort.check(studentIds),   // §45 — 바로 반영 · 되돌림 직후
});
// 트레이너봇(계약 §9.37.1 · §9.37.2) — /수업잡기 한 줄 예약 · 끝났나요 벨. 쓰기는 위 트레이너 앱 라우트를 같은 프로세스에서 부른다.
//   TRAINER_BOOK_CHANNEL_ID(선택) 가 있으면 그 채널 한 줄도 받는다.
if (process.env.DISCORD_TOKEN) require("./trainer-bot.cjs")({ getClient: () => botClient, sbSelect, sbUpsert, sbRpc, portal: studentPortal, port: PORT });
// 사칭 결제 사기 막기(계약 §9.85 · 2026-11-27) — 봇 DM 발송 검사 · 사칭 이름 알림 · 새 계정 링크 뿌리기 · /사칭신고판 · /공식계정안내.
//   스위치는 전부 ops_state(anti_scam:*) — 행이 없으면 꺼짐. 공식 계좌(PAY_BANK_ACCOUNT)와 그로블 카드 링크(GROBLE_LINK_*)는 DM 검사에서 통과시킨다.
if (process.env.DISCORD_TOKEN) {
  const antiScam = require("./anti-scam.cjs").mountAntiScam({
    getClient: () => botClient, opsGet: opsStateGet, env: process.env,
    staffIds: STAFF_IDS, ownerIds: [...new Set([process.env.MRI_OWNER_ID, ...OWNER_IDS_T].filter(Boolean))],
    officialAccount: () => process.env.PAY_BANK_ACCOUNT || "",
    allowUrls: () => Object.keys(process.env).filter((k) => k.startsWith("GROBLE_LINK_")).map((k) => process.env[k]),
  });
  const t = setInterval(() => { if (botClient) { clearInterval(t); antiScam.attach(botClient, require("discord.js")); } }, 3000);
  t.unref?.();
}
// MRI 서버 정리 도우미(주문함 [24] · 무리 11/27) — 사칭 신고 패널 게시(anti_scam:panel) · 서버 전수 조사(server_audit:run). 행 없음 = 아무것도 안 함.
if (process.env.DISCORD_TOKEN) {
  const serverOps = require("./server-ops.cjs").mountServerOps({ opsGet: opsStateGet, opsSet: opsStateSet, env: process.env,
    ownerIds: [...new Set([process.env.MRI_OWNER_ID, ...OWNER_IDS_T].filter(Boolean))],
    // 사칭 신고 패널 공식 계정 목록 — 원장(MRI_OWNER_ID) + 트레이너(TRAINER_MAP JSON 디코ID→이름 · /수업등록과 같은 env)
    officialAccounts: () => {
      let tm = {}; try { tm = JSON.parse(process.env.TRAINER_MAP || "{}"); } catch { tm = {}; }
      const out = process.env.MRI_OWNER_ID ? [{ label: "원장 이무리", id: process.env.MRI_OWNER_ID }] : [];
      for (const [id, name] of Object.entries(tm)) if (id !== process.env.MRI_OWNER_ID) out.push({ label: `트레이너 ${name}`, id });
      return out;
    } });
  const t3 = setInterval(() => { if (botClient) { clearInterval(t3); serverOps.attach(botClient, require("discord.js")); } }, 3000);
  t3.unref?.();
}
// 레슨방(주문함 [18] 변경 · 오너 11/27) — MRI ACADEMY 서버 「레슨방」 카테고리 + 트레이너별 음성방. 기동 30초 뒤 권한 · 역할 점검 로그,
//   ops_state lesson_rooms:create { go: true, … } 가 있을 때만 만든다(행 없음 = 점검만).
if (process.env.DISCORD_TOKEN) {
  const lessonRooms = require("./lesson-rooms.cjs").mountLessonRooms({ opsGet: opsStateGet, opsSet: opsStateSet, env: process.env });
  const t2 = setInterval(() => { if (botClient) { clearInterval(t2); lessonRooms.attach(botClient, require("discord.js")); } }, 3000);
  t2.unref?.();
  // 통장 알림 채널(주문함 11/27 · 무리 「가」) — ops_state 'bank_alerts:channel' { go: true, test?: true } 이면 「💰│입금알림」(무리 · 봇만 보기)을 한 번 만든다
  bankChannel = require("./bank-channel.cjs").mountBankChannel({ opsGet: opsStateGet, opsSet: opsStateSet, stateGet: opsStateGetStrict, stateSet: opsStateSetStrict, sbSelect, env: process.env,
    ownerIds: [...new Set([process.env.MRI_OWNER_ID, ...OWNER_IDS_T].filter(Boolean))] });
  const t3 = setInterval(() => { if (botClient) { clearInterval(t3); bankChannel.attach(botClient, require("discord.js")); } }, 3000);
  t3.unref?.();
  // 짝 없는 입금 DM 의 추정 버튼(§9.45.7 · bank-match.cjs onButton) — 오너만 · 판정 · 반영 · 응답은 모듈이(handleBankButton).
  //   bankok(명부 재결제) · banknew(새 수강생) · bankreq(대기 결제 신청 승인) · bankno(직접 처리). 넣은 결과는 같은 DM 을 고쳐 쓰고 버튼을 거둔다 · 막히면 까닭과 할 일만 보이고 버튼은 남는다.
  const t4 = setInterval(() => {
    if (!botClient) return;
    clearInterval(t4);
    botClient.on("interactionCreate", (itx) => bankMatchMod.handleBankButton(itx, { match: bankMatch, ownerId: process.env.MRI_OWNER_ID }));
  }, 3000);
  t4.unref?.();
  // 원장이 못 본 입금 다시 알리기(§9.45.8 ⑤) — 켜질 때와 5분마다. DM 만 보내고 포인트는 넣지 않는다. 봇이 뜨기 전이면 쉰다.
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const again = () => bankMatch.renotify().catch((e) => console.error("bank_renotify", e?.status || "error"));
    again();
    setInterval(again, 5 * 60_000).unref?.();
  }
}
// 공지 · 전달문(계약 §9.30 · 2026-10-04) — 초안함 → 미리보기 → 보내기 · 앱 알림함 + 봇 DM. §65 미실행이면 이 라우트군만 503.
// TRAINER_APP_URL = 트레이너 전달문 DM 끝의 앱 링크(트레이너 앱은 다른 저장소 · 이 저장소에 주소가 없다 — 오너가 주면 적는다 ·
//   비어 있으면 링크 줄 없이 나간다). 수강생 공지 링크는 STUDENT_APP_URL/notices/{id}.
const TRAINER_APP_URL = "";
require("./notices.cjs")(app, {
  sbSelect, sbInsert, sbInsertMany, sbPatch, limit, portal: studentPortal, trainer: trainerPortal,
  sendDM: discordDMDetail, appUrl: STUDENT_APP_URL, trainerAppUrl: TRAINER_APP_URL,
});
{
  // 담당 고르기 버튼(§9.90 · trpick:<신청>:<트레이너>) — 판정은 모듈이, 여기는 디스코드 응답만
  const t5 = setInterval(() => {
    if (!botClient) return;
    clearInterval(t5);
    botClient.on("interactionCreate", async (itx) => {
      if (!itx.isButton?.() || !String(itx.customId || "").startsWith("trpick:")) return;
      try {
        const r = await trainerPick.onButton({ customId: itx.customId, userId: itx.user?.id, ownerId: process.env.MRI_OWNER_ID });
        if (!r) return;
        if (r.ephemeral) return await itx.reply({ content: r.ephemeral, ephemeral: true });
        await itx.update({ content: `${String(itx.message?.content || "")}\n${r.content}`.slice(0, 1900), components: r.components || [] });
      } catch (e) { console.error("trainer_pick_button", e?.status || e?.message); try { await itx.reply({ content: "처리 중 오류가 났어요 · 잠시 뒤 다시 눌러 주세요", ephemeral: true }); } catch (_) {} }
    });
  }, 3000);
  t5.unref?.();
}
// 수강생 희망 시간 모으기(계약 §9.60 · DDL §99) — 수강생 저장 · 원장/트레이너 표 · 원장 DM 하루 한 번(21시 KST)
{
  const timePrefs = require("./time-prefs.cjs").mountTimePrefs(app, {
    sbSelect, sbInsert, sbPatch, limit, portal: studentPortal, trainer: trainerPortal,
    opsGet: async (key) => (await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`))[0]?.value || null,
    opsSet: (key, value) => sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"),
    dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID,
  });
  // 원하는 시간 남기기(계약 §9.91.3) — 위와 같은 표에 넣고 원장에게 바로 알린다. 예약이 아니다
  require("./lesson-wish.cjs").mountLessonWish(app, { sbSelect, sbInsert, sbPatch, limit, portal: studentPortal, dm: discordDM, ownerDiscordId: process.env.MRI_OWNER_ID });
  if (process.env.SUPABASE_URL) setInterval(() => timePrefs.digestTick().catch((e) => console.error("[time-prefs] digest", e?.status || e?.message)), 10 * 60_000).unref?.();
}
// 오너 알림 본문 — 승인 카드(adjreqPortalCard)와 같은 줄 모양. 운영진 DM 이라 반말이다.
function adjustAlertText(a) {
  const n = Math.abs(Number(a.remainingDelta));
  if (a.type === "revert") {
    return `**판수 조정 #${a.id} 되돌림** (앱)\n· 수강생: **${a.studentName}** (#${a.studentId})`
      + `\n· 트레이너: ${a.trainerName}`
      + `\n· 되돌린 조정: ${a.kindLabel} +${n}판 (${a.playedAt})`
      + (a.remainingAfter == null ? "" : `\n· ${a.trainerName} 기준 지금 ${a.remainingAfter}판`);
  }
  return `**판수 조정 #${a.id}** (앱 · 바로 반영)\n· 수강생: **${a.studentName}** (#${a.studentId})`
    + `\n· 트레이너: ${a.trainerName}`
    + `\n· 종류: ${a.kindLabel} · 남은 판수 **+${n}판**`
    + `\n· 날짜: ${a.playedAt}`
    + `\n· 사유: ${a.reason}`
    + (a.remainingBefore == null || a.remainingAfter == null ? ""
      : `\n· ${a.trainerName} 기준 ${a.remainingBefore}판 → ${a.remainingAfter}판`)
    + "\n승인은 필요 없어. 트레이너가 24시간 안에 되돌릴 수 있어"
    + (a.kindLabel === "정정" ? "" : "\n무료로 드린 건지 수업 문제로 돌려드린 건지 패널 도구 탭에서 골라줘. 이용 기간이 달라져");
}

// ── 공개 지표 — 최근 30일 실측(GET /api/public-metrics · 로그인 없음 · 숫자와 트레이너 표시명만 · 오너 지시 2026-09-30) ──
// 매일 00:05 KST 에 어제까지 30일을 다시 세어 ops_state 에 두고 그날 하루 고정한다(cronTick). 정의는 docs/public-metrics.md.
const publicMetrics = require("./public-metrics.cjs")(app, { sbSelect, opsStateGet, opsStateSet, limit });

// ── 앱 라이브 시청 1단계 — 유튜브 공식 기능만(GET /api/live · 푸시 콜백 /api/live/websub · 계약 §9.24 · 어플 10/1) ──
// 검색 API 없이 푸시(WebSub) + 채널 피드 5분 + videos.list 로 「지금 라이브 중인 영상」을 안다. 키(YOUTUBE_API_KEY)가 없으면 감지만 꺼진다.
const liveWatch = require("./live-watch.cjs")(app, { limit });
liveWatch.start();

// [재발 방지] 기동 시 시트 웹훅 연결 식별 — 어느 Apps Script 배포(=어느 스프레드시트)에 붙는지 즉시 확인.
//   봇은 SHEET_ID가 아니라 SHEET_WEBHOOK_URL(Apps Script /exec)로 씀 → 배포ID가 정본/구 시트 식별키.
//   (2026-07 사고: Apps Script 재배포/재바인딩 후 webhook URL 미갱신 → 봇이 구 시트에 계속 기록)
(function logSheetBinding() {
  const wh = process.env.SHEET_WEBHOOK_URL || "";
  if (!wh) { console.log("[sheet] SHEET_WEBHOOK_URL 미설정 — 시트 연동 비활성"); return; }
  const depId = (wh.match(/macros\/s\/([^/]+)\/exec/) || [])[1] || "(URL 파싱불가)";
  console.log(`[sheet] webhook 배포ID: ${depId} — 이 값이 최신 재배포본과 일치하는지 확인(구 배포면 옛 시트에 기록됨)`);
  fetch(wh, { method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: process.env.SHEET_SECRET || "", type: "ping" }) })
    .then(async (r) => {
      const text = await r.text().catch(() => "");
      let d = null;
      try { d = JSON.parse(text); } catch (_) {}
      // 죽은/보관된 Apps Script 배포는 Google "Page Not Found" HTML을 (종종 200으로) 반환한다.
      // JSON이 아니면 유령 배포로 명시 — 이번(NVI6) 같은 사고를 기동 로그에서 즉시 잡는다.
      if (d == null)
        return console.error(`[sheet] ⚠️ 웹훅 URL 응답 불가(HTTP ${r.status}, 비JSON ${text.slice(0, 60).replace(/\s+/g, " ")}…) — 배포 삭제/보관 의심. Apps Script 웹앱 재배포 후 URL 교체 필요`);
      if (d.spreadsheetTitle || d.spreadsheetId)
        console.log(`[sheet] 연결된 시트: ${d.spreadsheetTitle || "?"} (${d.spreadsheetId || "id?"})${d.scriptVersion ? " · scriptVersion " + d.scriptVersion : ""}`);
      else
        console.log("[sheet] ping 응답에 시트 식별 없음 — Apps Script가 type:'ping'에 {spreadsheetTitle,spreadsheetId,scriptVersion} 반환하도록 추가하면 제목·버전까지 로그됨");
    })
    .catch((e) => console.error("[sheet] ⚠️ ping 실패(네트워크):", e && e.message));
})();

// ── T2 일일 크론 + Operation CI 훅 (운영정책 v1) ──────────────────────────────
// in-process setInterval(10분 틱). ops_state에 마지막 실행일(KST) 영속 → 재배포 타이머 리셋에도
// 중복/누락 방지. 실패 시 status:'failed'+attempts 기록 → 다음 틱 재시도. 2회 실패면 그날 포기 + 오너 DM.
// 성공/변화없음 = 침묵. T2_CRON=1 옵트인(미설정=비활성 안전폴백).
const T2_ENABLED = process.env.T2_CRON === "1";
function kstNow() { const d = new Date(Date.now() + 9 * 3600 * 1000); return { date: d.toISOString().slice(0, 10), hm: d.toISOString().slice(11, 16) }; }
async function opsStateGet(key) {
  try { const r = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`); return r[0]?.value || null; }
  catch (e) { console.error("ops_state_get", key, e?.message); return null; }
}
async function opsStateSet(key, value) {
  try { await sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key"); }
  catch (e) { console.error("ops_state_set", key, e?.message); }
}
// 실패를 던지는 짝 — 읽기 실패를 「값 없음」으로 보면 건수가 지워지거나 경보가 되풀이되는 곳에서 쓴다(통장 알림 · bank-channel.cjs)
async function opsStateGetStrict(key) {
  const r = await sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(key)}&limit=1`);
  return r[0]?.value || null;
}
// 함수 선언이어야 한다(끌어올림) — 위쪽 mountBankChannel 이 기동 중에 먼저 읽는다. const 화살표면 ReferenceError 로 서버가 못 뜬다
async function opsStateSetStrict(key, value) {
  return sbUpsert("ops_state", { key, value, updated_at: new Date().toISOString() }, "key");
}
// 임의 사용자 DM. 봇이 없거나 DM 차단이면 조용히 넘어간다 — 알림 실패가
// 예약 자체를 되돌리면 안 된다(예약은 이미 커밋됐다).
async function discordDM(discordId, msg) {
  if (!botClient || !discordId) return false;
  try { const u = await botClient.users.fetch(String(discordId)); await u.send(msg); return true; }
  catch (e) { console.error("discord_dm", String(discordId).slice(0, 4) + "…", e?.message); return false; }
}
// 공지 DM(계약 §9.30) — 성공 · 실패에 사유를 붙여 돌려준다. 50007 = 상대가 서버 멤버 DM 을 막음 · 10013 = 없는 사용자.
//   discordDM 은 참 · 거짓만 돌려줘서 「DM 못 보냄」 사유를 가를 수 없다(10/4 실측) — 공지만 이 함수를 쓴다.
async function discordDMDetail(discordId, msg) {
  if (!discordId) return { ok: false, reason: "no_discord" };
  if (!botClient) return { ok: false, reason: "bot_offline" };
  try { const u = await botClient.users.fetch(String(discordId)); await u.send(msg); return { ok: true }; }
  catch (e) {
    const code = Number(e?.code) || null;
    console.error("notice_dm", String(discordId).slice(0, 4) + "…", code || e?.message);
    return { ok: false, reason: code === 50007 ? "dm_blocked" : code === 10013 ? "unknown_user" : "error" };
  }
}
async function ownerDM(msg) {
  if (!process.env.MRI_OWNER_ID) closedTrainers.noticeMiss("원장 알림", closedTrainers.NO_OWNER);
  if (!botClient || !process.env.MRI_OWNER_ID) return;
  try { const o = await botClient.users.fetch(process.env.MRI_OWNER_ID); await o.send(msg); } catch (e) { console.error("owner_dm", e?.message); }
}
// ── 등록 실패 사용자 문구 분류 ──
// 단일 문구("오류가 났어")면 사용자가 재시도할지 운영진을 부를지 판단할 수 없다.
// 카테고리만 알려주고 상세는 서버 로그에만 남긴다(민감정보 노출 방지).
function registryUserError(e) {
  if (e?.code === "LEGACY_UNIQUE_CONSTRAINT")
    return "⏳ 다계정 지원 DB 마이그레이션 적용 대기 중이에요. 잠시 후 다시 시도하거나 운영진에게 알려 주세요 (코드: DDL-118)";
  if (e?.code === "LEGACY_MAX_TWO_TRIGGER")
    return "⏳ 플랫폼별 2계정(총 4계정) DB 마이그레이션 적용 대기 중이에요. 잠시 후 다시 시도하거나 운영진에게 알려 주세요 (코드: DDL-121)";
  const status = e?.status;
  const body = String(e?.body || "");
  const msg = String(e?.message || "");
  if (status === 429 || /rate ?limit|too many/i.test(body + msg))
    return "⏳ 전적 서버가 혼잡해요. 1분 후 다시 시도해 주세요.";
  if (status === 408 || status === 504 || /timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|fetch failed/i.test(body + msg))
    return "⏳ 전적 서버가 혼잡해요. 1분 후 다시 시도해 주세요.";
  if (/PGRST\d{3}/.test(body) || /^supabase_/.test(msg))
    return "❌ 등록 저장에 실패했어요. 운영진에게 알려 주세요 (코드: DB)";
  return "❌ 알 수 없는 오류가 발생했어요 (코드: UNK). 운영진에게 알려 주세요.";
}

// ── 스키마 자기점검 (Phase B schema drift 선반영) ──
// "코드는 배포됐는데 DDL 미실행" 패턴으로 반복 장애가 났다(예: clan_registry.confirmed_at
// 부재 → /등록계 전건 PGRST204 실패). 기동 시 1회 확인해 로그+오너 DM으로 즉시 드러낸다.
// 컬럼 목록은 코드가 실제로 select/insert 하는 것만 — 여기 한 곳에서 관리한다.
const REQUIRED_SCHEMA = {
  // sb*(Select/Insert/Upsert/Patch/Delete) 로 접근하는 전 테이블. 26개.
  // 컬럼은 코드가 실제 참조하는 것만 — 코드에서 기계적으로 추출 후 대조했다.
  // 새 테이블/컬럼을 쓰기 시작하면 여기도 같이 늘려야 점검이 유효하다.
  admin_audit:      ["actor_id","actor_name","action","target","detail"],
  clan_registry:    ["id","discord_id","discord_name","real_name","platform","pubg_name","account_id",
                     "season","verified_at","updated_at","active_hours","ownership_confirmed","confirmed_at"],
  consults:         ["kind","student_name","student_id","trainer_name","trainer_id","registered_by",
                     "registered_at","status","memo",
                     // §22d 승격(2026-09-04) — 오너 DDL 실행 완료를 실DB에서 확인했고
                     // /api/apply가 이 컬럼들에 쓴다. inflow만 SCHEMA_OPTIONAL에 남는다(22d-1 미실행).
                     "source","phone","platform","game_nick","playtime","focus","stats_consent",
                     // §22d-1 inflow(2026-10-19 세션 실행 · 46 → 47칸) — /api/apply 「어디서 보고 오셨어요?」
                     "inflow",
                     // §60 상담 보드(2026-10-01 · 세션 실행 · 실측 46칸) — consult-board.cjs · consult-record.cjs 가 쓴다
                     "consult_type","booking_id","application_id","outcome","outcome_note","outcome_at","outcome_by",
                     "thinking_reminded_at","handover_at","handover_note","updated_at"],
  course_attendance:["id","session_id","course_id","units","units_auto","adjust_reason","status",
                     "memo","created_by"],
  course_sessions:  ["id","held_on","start_time","end_time","duration_min","kind","label","status",
                     "source","is_partial","schedule_id","memo","created_by",
                     "slot_id","trainer_id"],                // §59 직강 반 수업 칸 출석(2026-10-01 · 세션 실행 확인)
  // trainer_id 승격(2026-08-16) — §17e DDL 실행을 실DB에서 확인(courses 2행 전부 trainer_id=4).
  courses:          ["id","student_id","level","scheme","session_minutes","unit_price","units_total",
                     "started_on","ended_on","status","source","verified_at","verified_by","memo","created_by",
                     "trainer_id",
                     "confirmed_units","confirmed_at","confirmed_by"],   // §58 오너 확인 완료 회차(날짜 없음 · 2026-10-01)
  // 2026-09-24 실DB 실측(14컬럼)으로 4컬럼 승격: trainer(NOT NULL) · rejected(NOT NULL · 크론 fbPending·✅/❌ 핸들러가 씀)
  // · raw(이관 재수집 원문) · created_at. 이 테이블은 create table 정본이 저장소에 없다 — supabase_admin_panel.sql §27(기록용) 참조.
  feedback:         ["id","trainer","grp","body","raw","lesson_date","published","rejected","review_msg","src_channel",
                     "src_guild","src_msg","student_alias","created_at"],
  gdcup_apps:       ["id","team_name","slogan","members","bpi","weight","contact","ip","season",
                     "status","created_at","leader_discord","audit","verify_json","verified_at",
                     "reserves","roster_log"],
  gdcup_attendance: ["event","user_id","name","status","reason"],
  gdcup_toto:       ["id","season","nickname","nick_key","pick_team","ip","created_at","updated_at"],
  gdcup_live:       ["id","season","round","team_name","kills","wiped","wiped_at","updated_at"],
  gdcup_payouts:    ["id","app_id","season","member_idx","real_name","bank","account_no","holder"],
  gdcup_scores:     ["season","round","team_name","placement","team_kills","player_kills","updated_at"],
  gdcup_solos:      ["id","season","kind","ign","tier","discord","note","status","created_at"],
  gdcup_team_brand: ["team_name","captain","color","emblem","tag"],
  graduations:      ["trainer_id","student_name","student_id","tier","weight","via_lesson","achieved_at","note"],
  // 승격(2026-08-16) — §19b/§19b-1 DDL 실행 + 백필 122행을 실DB에서 확인
  // (등록 122행 전부 paid_amount 기입, bonus_games는 not null default 0).
  // 코드가 참조를 시작했으므로(admin-panel 잔여·환불 파생) 이제 부재 = 진짜 장애다.
  lesson_enrollments:["id","student_id","trainer_id","games_total","started_on","ended_on",
                     "status","source","memo","created_by","paid_amount","bonus_games"],
  lesson_sessions:  ["id","student_id","trainer_id","played_at","games","memo","created_by",
                     "settled_period","settled_rate"],
  ops_state:        ["key","value","updated_at"],
  payments:         ["student_id","paid_at","amount","games","payout_rate","kind","via_youtube","memo",
                     "source","course_id"],
  // ⚠️ payments의 pay_channel·fee_amount·net_amount는 여기 넣지 않는다 — SCHEMA_OPTIONAL 참조.
  //    부재해도 코드가 정상 동작하므로 error(=DM 알림)가 아니라 warn 레벨로만 본다.
  payouts:          ["paid_on","net","withholding","period","rate_snapshot"],
  progress_logs:    ["id","discord_id","discord_name","title","content","hidden"],
  pubg_nicks:       ["discord_id","discord_name","kakao","steam","updated_at"],
  registry_history: ["discord_id","season","platform","pubg_name","account_id","real_name",
                     "valid_from","valid_to","note"],
  replies:          ["id","parent_type","parent_id","discord_id","discord_name","content","is_staff","hidden"],
  // §85 역할군 이벤트(2026-10-17 · 더하기만) — role-event.cjs 가 쓰는 칸만
  role_event_rounds:  ["id","round_no","season","rp_threshold","closes_at","verify_after","draw_at","status","seed_secret","seed_commit",
                       "drand_chain","drand_round","drand_round_fixed_at","drand_randomness","results_published_at","participants_frozen_at",
                       "participants_hash","draw_input","draw_order","winners_count","seed_revealed_at","draw_error","season_ids","created_by","updated_at"],
  role_event_entries: ["id","round_id","discord_id","discord_name","platform","mode","pubg_name","pubg_name_input","name_match","account_id",
                       "status","season_id","final_rp","best_rp","tier","sub_tier","rounds_played","verified_at","verify_error","verify_attempts",
                       "raw","review_flags","reviewed_by","reviewed_at","review_note","role_granted_at","role_revoked_at","role_error","applied_at","updated_at"],
  role_event_awards:  ["id","round_id","entry_id","draw_rank","status","notified_at","dm_error","contacted_at","paid_at","paid_by",
                       "cancelled_at","cancel_reason","succeeded_from"],
  reviews:          ["id","discord_id","discord_name","trainer","content","hidden"],
  schedule_events:  ["id","kind","event_date","start_time","end_time","trainer_id","format","title",
                     "participants","capacity","memo","is_public","is_recruiting","status","created_by"],
  // §22e 승격(2026-09-04) — contact_phone·contact_consent_at은 student-portal.cjs가 읽는다
  // (동의가 있는 트레이너만 /summary에 연락처를 싣는다). DDL 실행 확인 완료.
  staff:            ["id","discord_id","name","role","active","base_salary","comp_note",
                     "contact_phone","contact_consent_at"],
  student_accounts: ["student_id","platform","pubg_name","account_id","is_main","valid_from","valid_to","note"],
  student_aliases:  ["id","student_id","alias","kind","source"],
  // §24 자가신청 연결 큐(2026-09-08) — /연결신청 이 항상 등록되는 글로벌 명령이라
  // 플래그로 가리지 않는다. DDL 미실행이면 신청 INSERT 가 통째로 실패하므로
  // 기동 점검이 반드시 잡아야 한다(§18 payment_requests 와 달리 휴면 상태가 없다).
  student_link_requests:
                    ["id","status","discord_id","discord_tag","claimed_name","student_id",
                     "decided_by","decided_at","created_at"],
  student_snapshots:["id","student_id","discord_id","discord_name","platform","player_name","account_id",
                     "season_id","snapshot_type","event_type","tier","sub_tier","tier_index","rank_point",
                     "best_rank_point","avg_damage","avg_kills","kda","rounds_played","raw","created_at"],
  students:         ["id","name","discord_nick","trainer_id","status","note","carry_games",
                     "payout_rate_set","pubg_platform","pubg_name","pubg_account_id",
                     // §38 승급(2026-09-28) — 이 세션이 DDL을 실행하고 실DB에서 칸·제약·인덱스를 확인했다.
                     // NOT_MERGED 가 이름 조회 전 경로에 붙어 있어, 칸이 없으면 동명이인 선택이 통째로 400이 된다.
                     "discord_id","discord_src","merged_into",
                     // §50a 명부 레벨(2026-09-30) — 이 세션이 DDL을 실행하고 실DB에서 칸 · 제약을 확인했다.
                     // created_at 은 원래 있던 칸 — 보류 기준일(수업 · 등록이 없을 때)로 트레이너 앱 목록이 읽기 시작했다.
                     "level","level_set_at","level_set_by","created_at"],
  // §22a~c 승격(2026-09-04) — 오너가 DDL을 실행하고 실DB에서 3테이블 존재를 확인했다.
  // student-portal.cjs가 제목·일기·피드백을 여기서 읽고 쓴다(포털 가동 중).
  // 런타임 프로브(tableReady)는 그대로 둔다 — 부재 시 degrade는 유지하고,
  // 부팅 자기점검만 warn→error로 올려 "미실행을 영영 못 잡는" 사각지대를 없앤다.
  lesson_session_titles: ["session_id","title","set_by_staff_id","set_at"],
  lesson_journals:       ["id","session_id","student_id","body","created_at","updated_at"],
  journal_feedback:      ["id","journal_id","trainer_id","body","created_at"],
  // §23 승격(2026-09-04) — 오너가 §23 DDL을 실행했고 실DB에서 확인했다(테이블 2 · 함수 7 ·
  // chk_slot_bookings_status에 pending_review 포함 · RLS on). booking-api.cjs가 예약·슬롯을
  // 여기서 읽고 쓰고, 봇 /수업등록이 complete_bookings_for_session으로 닫는다.
  // 기동 프로브(tablesReady → 503 degrade)는 §22와 같은 이유로 그대로 둔다 —
  // 부팅 자기점검만 warn→error로 올려 미실행을 잡는다.
  // duration_min 승격(2026-09-28 · §40) — 그룹 한 덩어리 슬롯의 길이. 부재하면 예약 화면이
  // 90분 그룹을 30분으로 그리고 open_trainer_slots 의 겹침 판정도 틀어진다.
  trainer_slots: ["id","trainer_id","slot_start","lesson_type","capacity","status","created_at","duration_min",
                  "course_level"],                           // §59 직강 반 수업 칸의 반(2026-10-01 · 세션 실행 확인)
  // §33 보호자 동의서(2026-09-27) — 오너 실행 대기. 미실행이면 부팅에서 MISSING 으로 잡힌다.
  //   ⚠️ check 제약 4개는 이 목록으로 못 잡는다(컬럼 존재 프로브) — §33c 로만 확인된다.
  guardian_consents:["id","student_name","student_birth","student_discord","student_id",
                     "guardian_name","guardian_relation","guardian_phone",
                     "agree_lesson","agree_privacy","agree_payment","agree_content",
                     "signed_name","signed_at","consent_version","consent_text","minor_tier",
                     "verify_method","verified_by","verified_at","guardian_notified_at",
                     "retention_until","purged_at","purge_note","withdrawn_at","withdrawn_reason",
                     "source","ip","user_agent","created_at"],
  slot_bookings: ["id","slot_id","student_id","games_held","duration_min","status",
                  "booked_at","cancelled_at","span_head_id",
                  "course_id",                               // §59 직강 반 수업 칸 예약의 강의(2026-10-01 · 세션 실행 확인)
                  "cancel_by","cancel_reason"],              // §107 원장 사정 취소(계약 §9.77 · 2026-11-19 세션 실행 · 검증 완료)
  // §29 수업 복기 11표(2026-09-25 오너 운영 실행 · 실DB 지문 9항 = 정본 해시 일치 확인). 읽고 쓰는 코드는 PR-1(review-api.cjs)부터지만
  // 3곳 동기(정본 SQL §29 · 이 목록 · 실DB) 규칙대로 먼저 올린다 — 부팅 [schema] OK 줄이 notify pgrst 뒤 PostgREST 가
  // 새 표·컬럼을 보는지까지 확인해 준다. 컬럼 목록은 docs/lesson-review-server-design.md §6 과 글자 단위로 같다.
  review_tags:          ["slug","label","ord","active"],
  lesson_reviews:       ["id","student_id","anchor_kind","lesson_session_id","course_session_id","course_id","author_role",
                         "author_staff_id","recipient_trainer_id","source","status","title","body","src_file_name",
                         "src_guild","src_channel","src_msg","consent_public_at","created_at","updated_at","published_at","hidden_at",
                         "visibility","visibility_changed_at",
                         "public_at",                       // §57 공개 대기(디스코드 이관 · 2026-10-01)
                         "mirror_msg",                      // §89 거울 카드(계약 §9.46.4 · 2026-10-30 실행)
                         "mirrored_at"],                    // §96 거울 수정 · 숨김 따라가기(§9.46.10-3 · 2026-11-04 세션 실행)
  review_games:         ["id","review_id","ord","seq_label","map","map_raw"],
  review_phases:        ["id","game_id","ord","phase_from","phase_to","phase_to_end","header_raw","lines","tags","suggested_tags"],
  review_images:        ["id","review_id","phase_id","ord","original_path","display_path","thumb_path","width","height",
                         "bytes","sha256","uploaded_by_role","created_at"],
  review_annotations:   ["id","image_id","author_kind","author_id","shapes","version","updated_at"],
  review_feedback:      ["id","review_id","trainer_id","kind","phase_id","line_ord","verdict","body","due_booking_id","due_at","created_at","updated_at",
                         "src_msg",                         // §57 디스코드에서 옮긴 트레이너 답의 원문 좌표(재실행 멱등)
                         "hidden_at","mirror_msg",          // §89 디코에서 지운 답 · 거울 카드(계약 §9.46 · 2026-10-30 실행)
                         "mirrored_at"],                    // §96(2026-11-04 세션 실행)
  review_purge_log:     ["id","ran_at","dry_run","review_id","images","bytes","purged_at"],
  review_reads:         ["review_id","reader_kind","reader_id","read_at"],
  review_reactions:     ["review_id","phase_id","reactor_kind","reactor_id","emoji","created_at"],
  // §44 보낸 복기의 연결 수업 변경 기록(2026-09-30) — relink_review_lesson() 이 쓰고 상세 anchorChanges 가 읽는다.
  review_anchor_changes: ["id","review_id","changed_by","from_session_id","to_session_id","from_played_at","to_played_at",
                          "from_trainer_id","to_trainer_id","had_feedback","created_at",
                          // §61 직강 회차로 다시 잇기(2026-10-01) — relink_review_anchor() 가 쓰고 상세 anchorChanges 가 종류를 읽는다
                          "from_kind","to_kind","from_course_session_id","to_course_session_id"],
  // §45 트레이너별 판수 부족 알림 상태(2026-09-30) — games-short.cjs 가 읽고 쓴다. 부족 목록은 함수 portal_short_pools().
  games_short_notices:  ["id","student_id","trainer_id","remaining","opened_at","hold","notified_at","student_dm","trainer_dm","cleared_at"],
  // §46 판수 조정 요청(2026-09-30) — trainer-lessons.cjs 가 쓰고, 승인 · 반려는 함수 decide_games_adjustment() 가 한다.
  games_adjust_requests: ["id","student_id","trainer_id","kind","remaining_delta","reason","played_at","target_session_id",
                          "status","owner_notified","created_at","decided_at","decided_by","applied_session_id",
                          // §50a 바로 반영 · 되돌리기(2026-09-30) — revert_games_adjustment() 가 채운다
                          "remaining_before","remaining_after","reverted_at","reverted_by","revert_session_id"],
  // §50a 트레이너별 「종료」(2026-09-30) — trainer-portal.cjs 가 쓰고 목록 판정(games-view listState)이 읽는다.
  student_trainer_endings: ["student_id","trainer_id","ended_at","ended_by"],
  // 정산 잠긴 달(결제 트랙 표 · 읽기만) — 판수 조정 · 수업 기록하기가 그 달이면 원장만 통과시킨다(§9.18).
  period_locks:         ["period","released_at"],
  // §53 외부 공개 동의(2026-09-30) — 후기 · 사례를 공개 페이지에 쓰기 전 기록. 지금은 코드가 읽지 않지만
  // 신청 창구(docs/intake-design.md)가 후기 카드를 낼 때 철회 여부를 이 표로 본다 — 미실행을 부팅에서 잡는다.
  publication_consents: ["id","student_id","consented_on","channel","scope","name_masked","confirmed_by","withdrawn_at"],
  // §54 · §55 신청 창구(2026-09-30) — intake-api.cjs 가 읽고 쓴다. 카드 위치(intake_cards)는 PR-2 카드가 쓴다.
  event_codes:          ["code","title","discount_pct","starts_on","ends_on","pay_within_days","active"],
  intake_applications:  ["id","status","student_id","discord_id","display_name","guild_join","real_name","age","tier",
                         "tier_checked","pubg_name","pubg_platform","pubg_account_id","concern","preferred_trainer_id",
                         "slots","slots_note","event_code","utm","privacy_version","privacy_agreed_at",
                         "assigned_trainer_id","booking_id","deposit_confirmed_at","created_at",
                         // PR-2 카드(2026-10-01) — 맡기 · 재알림 · 입금 확인 · 닫기 · §56 DM 안 닿음
                         "claimed_at","reminded_at","deposit_request_id","closed_reason","closed_note","updated_at","dm_failed_at",
                         // PR-3 흐름(2026-10-01) — 마침 · 보호자 동의 확인 · 등록(§55 에 이미 있던 칸 · 자기점검에 올린다)
                         "tested_at","guardian_verified_at","guardian_verified_by","enrolled_at"],
  intake_cards:         ["application_id","recipient_staff_id","channel_id","message_id"],
  feedback_channel_map: ["src_guild","src_channel","student_id","kind","confirmed_by_staff_id","confirmed_at","note","created_at",
                         "is_group"],                       // §96 그룹 채널(§9.46.9-4 · 2026-11-04 세션 실행)
};

// ── 선택 컬럼 (warn 레벨) ────────────────────────────────────────────────────
// REQUIRED_SCHEMA와 달리 "없어도 코드가 정상 동작하는" 컬럼이다. 부재 시 로그에만
// 남기고 오너 DM·에러를 내지 않는다. 부팅을 막지 않는 것이 핵심이다.
//
// 왜 나눴나: 자기점검이 error로 올라오면 진짜 장애와 "아직 안 붙인 선택 컬럼"이
// 같은 채널로 섞여 구분이 안 된다. 실제로 지금 자기점검에 실재 스키마를 미실행로
// 보는 오탐이 남아 있어(MRIacademy 트랙 조사 중), 여기에 error를 더하면 신호가 묻힌다.
//
// payments 3종은 fee/net 도입분이다. 부재하면 admin-panel이 hasFeeColumns=false로
// 떨어져 amount를 그대로 쓴다 — 현행 계산과 완전히 동일하게 동작한다.
//
// §19 enrollments·settlements(2026-08-13)는 DDL-first 도입분이었다. 그중
// **lesson_enrollments는 2026-08-16에 REQUIRED_SCHEMA로 승격**됐다 — DDL 실행과 백필
// 122행을 실DB에서 확인했고 코드가 참조를 시작했다(잔여·환불 파생). settlements는
// 아직 코드가 안 쓰므로 선택 유지다. 승격 경로는 §18 payment_requests와 같다.
const SCHEMA_OPTIONAL = {
  // §105 앱 길잡이(계약 §9.75) — 없으면 앱 열림 · 직접 예약 표시만 건너뛰고 단계는 옛 흔적으로 근사한다
  student_app_seen: ["student_id", "first_seen_at", "last_seen_at", "first_self_booking_at"],
  // §105 · §110 · §111 트레이너·수강생 앱 자동화 3종(trainer-automation.cjs · 계약 §9.80.8 · §9.83 · §9.84 · §9.84.1)
  //   미실행 시 자동화 라우트만 503 schema_missing · /availability 는 새 키 null 폴백으로 기존 동작을 100% 유지한다.
  lesson_voice_spans: ["id", "channel_id", "discord_id", "joined_at", "left_at", "created_at"],
  staff_unavailability: ["id", "staff_id", "kind", "on_date", "weekday", "start_min", "end_min", "valid_from", "valid_to", "memo", "created_by", "created_at", "cancelled_at"],
  group_schedules: ["id", "staff_id", "weekday", "start_min", "duration_min", "kind", "capacity", "valid_from", "valid_to", "memo", "created_by", "created_at", "cancelled_at"],
  slot_bookings: ["confirm_state", "confirmed_at", "confirmed_by", "voice_minutes", "voice_draft_games", "voice_rule", "trainer_late_min", "late_waive_games", "late_choice", "waived_by", "dispute_at"],
  trainer_slots: ["origin", "requested_by_booking", "schedule_id"],
  // §114 유비서 실시간 화면코칭(live-coach.cjs · 2026-12-02) — 없으면 세션 시작만 503 schema_missing 이고 다른 기능은 그대로 돈다.
  //   LIVE_COACH_ENABLED 를 켜기 전에 실행돼 있어야 한다. 무료 체험 1회 · 열린 세션 1개는 부분 유니크 인덱스가 지킨다(칸 프로브로는 못 본다 — PR 체크리스트).
  training_drills: ["drill_id", "title_ko", "benchmark_json", "enabled"],
  training_tickets: ["ticket_code", "discord_id", "tier", "duration_sec", "pay_method", "points_spent", "status", "consumed_at"],
  ai_point_usages: ["student_id", "discord_id", "ticket_id", "points_used", "status"],
  training_sessions: ["session_token", "ticket_id", "discord_id", "primary_drill_id", "status", "remaining_ms", "session_epoch", "last_heartbeat_at", "hard_expires_at", "vision_calls", "summary_json"],
  training_metrics: ["session_id", "drill_id", "set_no", "event_kind", "recoil_jump_ratio", "pull_reaction_ms", "trajectory_json", "confidence"],
  // §87 「AI 무리 복기」 리플 저장(replay-api.cjs · 2026-10-21) — 없으면 메모리 캐시로 돈다. 클립 피드백이 정식이 되면 REQUIRED 로 올린다.
  replay_matches: ["platform", "match_id", "team_id", "map_name", "game_mode", "match_type", "played_at", "storage_path", "size_bytes", "parser_version"],
  // settled_period = 정산 귀속월(마감월 정정분을 다음 열린 달로 이월). 부재하면
  // admin-panel이 paid_at 월로 떨어져 현행과 동일하게 동작한다.
  // deposit_ref(§19f 세트 묶음)는 **DDL 실행 완료**다(2026-08-17 실DB 실측 — 컬럼 +
  // 부분 인덱스 idx_payments_deposit_ref 실재). 그래도 REQUIRED로 올리지 않고 여기 둔다:
  // 아직 **읽는 코드가 없다**(대조는 SQL 쪽 묶음 쿼리, 패널은 세트 생성을 400으로 막을 뿐).
  // 없어도 코드가 정상 동작하는 컬럼을 REQUIRED에 올리면 부팅 error가 실동작과 무관하게
  // 뜬다 — 이 표의 분류 기준이 그것이다. 패널·봇이 묶음을 읽기 시작하는 PR에서 승격한다.
  // voided_at·void_reason(§34 무효 결제 표시)도 여기 둔다 — 없으면 admin-panel 이
  // p.voided_at = undefined 로 읽어 전부 유효로 취급하고 현행과 완전히 같이 동작한다.
  // 명시 select 만 hasVoidColumn() 으로 가른다. 무효 행을 실제로 쓰기 시작하면 승격한다.
  payments: ["pay_channel", "fee_amount", "net_amount", "lesson_enrollment_id", "settled_period",
             "deposit_ref", "voided_at", "void_reason"],
  // §64 직원 월별 조건(업로드 약속 · 2026-10-02 오너) — 미실행이면 admin-panel 이 빈 배열로 읽어 9월분부터 빵다 6% 를
  // 「판정 전」 0 으로 보인다(지급 안 함 쪽으로 실패). 판정을 넣기 시작하면 REQUIRED 로 올린다.
  staff_month_conditions: ["staff_id", "period", "condition_key", "met", "evidence", "memo", "decided_by", "decided_at"],
  lesson_sessions: ["lesson_enrollment_id"],
  // §65 공지 · 전달문(계약 §9.30 · 2026-10-04) — 미실행이면 notices.cjs 라우트만 503(1분마다 다시 확인 · 실행 뒤 재시작 없이 켜진다).
  //   공지를 쓰기 시작하면 REQUIRED 로 올린다.
  notices: ["id", "status", "kind", "title", "body", "author_staff_id", "drafted_by", "drafted_label", "audience_type", "class_level",
            "slot_id", "target_ids", "request_key", "created_at", "updated_at", "updated_by", "sent_at", "sent_by", "recipient_count",
            "discarded_at", "discarded_by", "withdrawn_at", "withdrawn_by", "withdraw_reason", "last_reminded_at", "last_remind_key",
            "remind_count"],
  notice_recipients: ["id", "notice_id", "student_id", "staff_id", "dm_status", "dm_reason", "dm_at", "read_at", "reply", "replied_at",
                      "reminded_at", "remind_count"],
  // §66 킬내기 개인별 판 기록(docs/killrace-api.md §1.8 · 2026-10-06 · 소관 GmI 대행) — 미실행이면 집계 · 점수는 그대로이고
  //   이 표 쓰기만 10분에 한 번 실패 로그(players_write_failed table_missing). 티어 산정(§1.2)이 읽기 시작하면 REQUIRED 로 올린다.
  //   bot_kills · bot_dmg = §75 개인 스텟 봇 몫(§1.24 · 10/10) — 미실행이면 개인 누적 · 리더보드 읽기가 400 이니 머지 전에 실행한다.
  event_match_players: ["event_id", "team_name", "match_id", "account_id", "slot", "sub", "ign", "reg_ign", "kills", "damage",
                        "death_type", "dead", "started_at", "updated_at", "bot_kills", "bot_dmg"],
  // §67 킬내기 판별 상세 기록(docs/killrace-api.md §1.12 · 2026-10-07 실행 · 소관 GmI 대행) — 채우는 코드가 쓰기 전까지 0행.
  event_match_player_detail: ["event_id", "team_name", "match_id", "account_id", "dbnos", "assists", "headshot_kills", "longest_kill_m",
                              "revives", "time_survived_s", "walk_m", "ride_m", "swim_m", "heals", "boosts", "team_kills", "kill_place",
                              "fetched_at"],
  event_match_telemetry: ["event_id", "team_name", "match_id", "match_start", "source_bytes", "source_events", "positions", "combat",
                          "fetched_at"],
  // §70 킬내기 앱 회원(docs/killrace-app-api.md §2 ~ §5 · 지휘 10/7) — 미실행이면 /api/killrace/me* 만 503 table_missing 이고 다른 기능은 그대로다.
  //   앱이 열리면(6회 신청) REQUIRED 로 올린다.
  killrace_members: ["id", "discord_id", "display_name", "platform", "account_id", "ign", "linked_at", "consent_version", "consented_at",
                     "last_seen_at", "created_at", "updated_at"],
  killrace_member_links: ["id", "member_id", "action", "platform", "account_id", "ign", "by_host", "created_at"],
  // §74 킬내기 상금 본인 확인(docs/killrace-api.md §1.20 · §70 바로 다음 실행) — 미실행이면 /api/killrace/prize* 가 503 table_missing 이다.
  killrace_prize_verifications: ["member_id", "platform", "account_id", "verified_by", "verified_at"],
  // §73 킬내기 상금 원장(docs/killrace-api.md §1.19 · 2026-10-09 실행 · 소관 GmI 대행) — 적립 31 · 지급 2 줄(10/9 · 2 ~ 5회 적립 · 지급완료 2건). 지급 요청 화면은 별도 주문.
  killrace_prize_ledger: ["id", "kind", "platform", "account_id", "ign", "event_id", "reason", "amount", "status", "source", "requested_at",
                          "request_notified_at", "paid_at", "paid_notified_at", "cancelled_at", "memo", "entered_by", "created_at", "funding"],
  // §76 킬내기 코인 · 매점 · 배송 · 기프티콘함(docs/killrace-api.md §1.28 · §1.30) — 미실행이면 코인 · 기프티콘 길만 503 table_missing(스위치는 꺼진 채)
  killrace_coin_items: ["id", "name", "coin_price", "krw_cost", "delivery", "stock", "active", "sort", "memo", "created_at"],
  killrace_coin_exchanges: ["id", "platform", "account_id", "ign", "item_id", "coin_price", "krw_cost", "status", "requested_at", "decided_at", "sent_at", "notified_at", "decided_by", "memo"],
  killrace_coin_ledger: ["id", "kind", "platform", "account_id", "ign", "event_id", "exchange_id", "ref_id", "casino_ref", "month", "amount", "detail", "memo", "entered_by", "created_at"],
  killrace_gift_box: ["id", "kind", "platform", "account_id", "ign", "event_id", "reason", "item_name", "krw_value", "funding", "code", "image_path", "expires_on", "state",
                      "notified_at", "notify_failed_at", "opened_at", "received_at", "purged_at", "cancel_reason", "created_by", "created_at"],
  killrace_coin_shipping: ["id", "exchange_id", "gift_id", "ship_state", "recipient_name", "address", "phone", "tracking", "shipped_at", "consent_version", "consented_at", "purged_at", "created_at"],
  // §77 매점 투표(docs/killrace-api.md §1.31) — 미실행이면 투표 길만 503 table_missing(스위치는 꺼진 채)
  killrace_vote_ballots: ["id", "poll_id", "platform", "account_id", "discord_id", "choices", "suggestion", "created_at", "updated_at"],
  // §78 익명 건의함(docs/killrace-api.md §1.32) — 미실행이면 건의함 길만 503 table_missing(스위치는 꺼진 채)
  killrace_feedback: ["id", "author_fp", "account_fp", "category", "event_id", "body", "status", "status_at", "created_at"],
  // §81 상금 스폰서(docs/killrace-api.md §1.36) — 미실행이면 스폰서 길만 503 table_missing
  killrace_sponsors: ["id", "event_id", "display_name", "amount", "token_hash", "show_name", "agreed_at", "agree_terms_version", "agree_pure", "agree_carry", "agree_not_player", "deposit_confirmed_at", "deposit_confirmed_by", "memo", "created_at", "created_by", "carry_from_event"],   // carry_from_event = §82
  // §79 자율 판(앱 계약 §12 · killrace-api §1.33.4) — 미실행이면 자율 판 길만 503 table_missing
  killrace_casual: ["id", "play_date", "mode", "state", "opened_by", "opened_name", "opened_via", "opened_tier", "event_id", "detail", "log", "created_at", "updated_at"],
  // §88 통장 입출금 알림(docs/bank-alerts.md · 지휘 10/7 · 10/28 짝 찾기 §9.45) — toss 입금은 짝 후보 + 오너 DM. 미실행이면 POST /api/bank-alerts 만 503 table_missing 이고
  //   다른 기능은 그대로다. 읽는 화면(오너 목록 · 공개 합계)이 생기면 REQUIRED 로 올린다.
  // §90 영상 QR 신청(계약 §9.48) — 미실행이면 POST /api/go/apply 만 503 table_missing · 다른 기능은 그대로
  go_applications: ["id", "auth_user_id", "src", "event_code", "email", "display_name", "contact", "contact_kind", "v", "first_v", "utm", "applied_at",
                    "first_applied_at", "apply_count", "status", "contacted_at", "contacted_by_staff_id", "created_at", "updated_at"],
  bank_alerts: ["id", "account_key", "direction", "amount", "balance", "occurred_at", "counterparty", "parse_status", "shape",
                "dedupe_key", "source_app", "posted_at", "received_at", "raw_masked", "match_status", "match_kind", "match_ref",
                "notified_at", "notify_failed_at"],
  // §22d 7컬럼은 2026-09-04에 REQUIRED_SCHEMA로 승격됐다(오너 DDL 실행 + 실DB 확인).
  // inflow만 남는다 — 폼의 '유입 경로'용 제안 컬럼이고 22d-1은 주석 그대로 미실행이다.
  // 없으면 server.js가 유입 경로를 memo 앞에 「유입: …」로 적어 보존한다.
  consults: ["utm_source", "utm_medium", "utm_content", "write_up", "write_up_at", "write_up_by", "discord_handle", "avail_slots", "tier_note", "depositor_name", "intake_state", "deposit_due_at", "intake_expired_at", "best_tier", "avg_damage", "damage_basis", "play_slots", "avail_windows"],   // §101 6칸 = 레벨 테스트 입금 먼저(계약 §9.61) · discord_handle = §95(사이트 신청 디코 · 계약 §9.55)   // write_up 3종 = §93(상담 기록 · 계약 §9.53)
  // §93 상담 일정 카드 — 미실행이면 카드 봇만 꺼진 채(채널 글 · 캘린더 · 알림 없음) · 다른 기능은 그대로
  consult_cards: ["consult_id", "message_id", "rendered_hash", "posted_at", "edited_at", "deleted_at", "calendar_event_id", "calendar_hash", "reminded_at", "created_at", "updated_at", "confirmed_dm_at", "deposit_reminded_at",
                  "intake_notified_at", "deposit_dm_at", "intake_nudges", "intake_nudged_at", "welcome_dm_at"],   // intake 5종 = §95(§9.55)
  consult_digests: ["day", "count", "created_at"],
  // §94 숨고 메시지 알림(계약 §9.54) — 미실행이면 POST /hooks/inbound-alert 만 503 table_missing
  inbound_alerts: ["id", "source", "sender", "customer_hint", "first_line", "received_at", "posted_at", "dedupe_key", "consult_id", "notified_at", "created_at"],   // utm 3종 = §22f(2026-09-17 · 트레이너별 유입 집계) · inflow 는 10/19 실행으로 필수 승격
  // §97 웹 신청 첫 연락 봇 DM(계약 §9.57) — 미실행이면 onApply 가 insert 에서 실패해 DM 0통(로그 한 줄) · 신청 저장 · 웹훅은 그대로
  intake_dms: ["consult_id", "handle", "dm_text", "status", "discord_id", "card_msg_id", "card_channel_id", "thread_id", "sent_at", "flagged_at", "created_at", "updated_at"],
  // §99 수강생 희망 시간(계약 §9.60) — 미실행이면 /time-prefs 만 503 schema_missing
  student_time_prefs: ["id", "student_id", "slots", "kinds", "trainer_id", "memo", "active", "created_at", "superseded_at"],
  // §113 시간 오픈 요청 큐(slot-sync.cjs · 계약 §9.88 · 2026-12-02) — 미실행이면 /api/owner/slot-requests 만 503 schema_missing(칸 열기 · 닫기 · 동기화 · 명단 · 유비서 조회는 그대로)
  slot_open_requests: ["id", "student_id", "trainer_id", "requested_start", "duration_min", "lesson_type", "note", "verdict", "verdict_detail",
    "status", "slot_id", "reject_reason", "requested_by", "decided_by", "decided_at", "created_at"],
  // §115 GmI 정식 클랜원 비상연락망(clan-verify.cjs · Item #57 · 2026-12-03) — 미실행이면 /api/clan-verify/* 만 503 schema_missing
  clan_member_contacts: ["discord_id", "discord_nick", "real_name", "region", "phone", "consent_at", "updated_at", "synced_to_google_at"],
  // §119 GmI 클랜 통합 포털 Phase 1(gmi-portal.cjs · Item #284 · 2026-12-13) — 미실행이면 /api/gmi/* 만 503 schema_missing
  gmi_member_registry: ["discord_id", "discord_username", "member_type", "real_name_enc", "phone_enc", "phone_hash", "birth_year", "pubg_nick", "pubg_platform", "privacy_agreed_at", "onboarding_status", "duplicate_flag", "blacklist_flag", "flag_reason", "created_at", "updated_at"],
  gmi_registry_audit_logs: ["id", "actor_discord_id", "target_discord_id", "action", "created_at", "meta_json"],
  // §116 MRI 배그 성장·브리핑퀴즈·개념티어·BG-TI·깐부매칭 모바일 앱 MVP(Item #61 · 2026-12-03) — 미실행 시 /pubg-app 은 시드/로컬 모드로 정상 동작
  app_profiles: ["discord_id", "public_handle", "nickname_display", "concept_tier", "concept_tier_label", "bgti_code", "away_status", "ign_visibility", "streak_days", "created_at", "updated_at"],
  app_private_identities: ["discord_id", "pubg_platform", "pubg_ign", "verified_at", "updated_at"],
  briefing_questions: ["id", "source_kind", "source_ref", "map_name", "question_kind", "difficulty_tier", "prompt_text", "choices_json", "review_status", "created_at"],
  briefing_answer_keys: ["question_id", "correct_choice_idx", "canonical_3sec_call", "explanation_short"],
  briefing_quiz_attempts: ["id", "discord_id", "question_id", "chosen_idx", "is_correct", "response_ms", "streak_after", "created_at"],
  concept_tier_attempts: ["id", "discord_id", "target_tier", "total_questions", "correct_count", "score_pct", "status", "cert_code", "started_at"],
  bgti_assessments: ["id", "discord_id", "bgti_code", "axis_c_pct", "axis_a_pct", "axis_b_pct", "axis_r_pct", "share_slug", "created_at"],
  kkanbu_posts: ["id", "host_discord_id", "mode", "party_size", "min_concept_tier", "preferred_bgti", "title_line", "away_status", "status", "expires_at", "created_at"],
  kkanbu_matches: ["id", "post_id", "host_discord_id", "guest_discord_id", "status", "accepted_at", "voice_channel_id", "created_at"],
  user_blocks: ["blocker_discord_id", "blocked_discord_id", "created_at"],
  ugc_reports: ["id", "reporter_discord_id", "target_kind", "target_id", "reason_code", "status", "created_at"],
  quick_review_logs: ["id", "discord_id", "map_name", "placement", "kills", "damage", "phase_tag", "tags", "one_line_note", "visibility", "coach_line", "created_at"],
  ebook_progress: ["discord_id", "chapter_slug", "quiz_passed", "unlocked_at", "completed_at"],
  account_deletion_logs: ["id", "anonymized_hash", "requested_via", "processed_at"],
  // §117 /pubg-app Phase 3 실서버 영속(pubg-app-live.cjs · Item #61 · 2026-12-03) — 미실행 시 커뮤니티 · 깐부 프로필 · 퀴즈 통계는 메모리 저장소로 자동 폴백
  pubg_app_posts: ["id", "category", "title", "body", "author_hash", "author_handle", "like_count", "hidden", "deleted", "created_at"],
  pubg_app_comments: ["id", "post_id", "body", "author_hash", "author_handle", "hidden", "created_at"],
  pubg_app_post_likes: ["post_id", "viewer_hash", "created_at"],
  pubg_app_reports: ["id", "target_type", "target_id", "reason", "reporter_hash", "created_at"],
  pubg_app_kkanbu_profiles: ["viewer_hash", "public_id", "handle", "is_public", "bgti_code", "concept_tier_level", "manner_tags", "mic_on", "away_status", "updated_at"],
  pubg_app_quiz_stats: ["viewer_hash", "question_id", "map_key", "attempts", "correct_count", "best_ms", "updated_at"],
  // §20 전환 승인 게이트 — 미실행이면 /등록계가 종전(즉시 교체)으로 degrade하고 warnOnce로만 알린다.
  registry_transfer_requests: ["id","discord_id","season","tier","from_platform","from_pubg_name",
    "from_account_id","to_platform","to_pubg_name","to_account_id","real_name","active_hours",
    "pws_eligible","status","requested_at","decided_at","decided_by","memo"],
  // pws_eligible = PKL(구 PWS) 자격 자기신고. DB 컬럼명은 기존 스키마 호환을 위해 pws_eligible 유지.
  // DDL 미실행 배포에선 upsert payload에서 빠져 등록 자체는 현행대로 동작한다(자격 분리만 휴면).
  clan_registry: ["pws_eligible"],
  // 지급 완료 기록(시즌4~) — 미실행이면 /api/gdcup-payouts가 구 컬럼셋으로 폴백하고
  // /api/gdcup-payout-paid는 409(ddl_not_applied)로 안내한다. 계좌 조회·CSV는 종전대로.
  // ign(§F 2026-09-14) — 미실행이면 접수 upsert가 ign만 빼고 재시도하고 조회는 폴백,
  // 이탈자 계좌 경고만 휴면한다.
  gdcup_payouts: ["paid_at", "paid_amount", "paid_memo", "ign"],
  settlements: ["id","period","trainer_id","games","gross","consult_count","consult_add",
                "status","payout_id","memo","created_by","confirmed_by","confirmed_at"],
  // §23 예약·슬롯(trainer_slots·slot_bookings)은 2026-09-04에 REQUIRED_SCHEMA로 승격됐다
  // — 오너 DDL 실행 + 실DB 확인(테이블 2·함수 7·status check에 pending_review 포함).
  // 수강생앱 정본 v0.2.3 §4.2의 3테이블(lesson_session_titles·lesson_journals·journal_feedback)은
  // 2026-09-04에 REQUIRED_SCHEMA로 승격됐다 — 오너 DDL 실행 + 실DB 확인 + 포털 가동.
  // 승격 경로는 §18 payment_requests·§19b lesson_enrollments와 같다.
};

// PR-3a: 결제 승인 큐(§18) — 종전에는 BOT_PAYREQ=1 일 때만 필수였다(봇 기능이 휴면인 배포에서
// 오탐을 내지 않으려고). **2026-09-28 부터 무조건 필수다** — 앱 입금 신청(계약 §9.5)이 이 표에
// 쓰기 때문에 BOT_PAYREQ 와 무관하게 부재 = 진짜 장애가 됐다. 실DB 확인: 30행(승인 26 · 대기 1).
// pay_channel은 /결제신청이 매 신고에 실어 보내므로 여기 없으면 컬럼 미실행을 못 잡는다
// (INSERT가 PGRST204로 터질 때까지 모른다). 나머지 컬럼과 같은 등급으로 등재한다.
REQUIRED_SCHEMA.payment_requests =
  ["id","status","student_name","student_id","trainer_id","trainer_name","kind",
   "amount","games","paid_on","memo","pay_channel","requested_by","decided_by","decided_at","created_at",
   // §28 신고 닉네임 — 운영에 이미 있음(2026-09-25 실측) · 정본·이 목록 누락분을 동기. /결제신청 이 쓰는 건 닉네임 확보 PR.
   "pubg_name",
   // §28b 신고 플랫폼·PUBG 계정 id — 2026-09-25 오너 실행 · 실DB 실측(21칸 · text · nullable · 기본값 없음)
   //   · #351 배포 부팅(08:59 UTC) (optional) OK 두 줄 확인 → 선택에서 필수로 승격(/결제신청 이 매 신고에 싣는다).
   "pubg_platform", "pubg_account_id",
   // §48 정정 대기(2026-09-30 · 세션 실행 · A) — 승인 버튼이 매번 읽는다. 없으면 정정 대기가 조용히 꺼진다.
   "hold_note",
   // §49 입금 신청 묶음(2026-09-30 · 오너 OK · 세션 실행 · A) — 앱 신청이 매번 쓴다(없으면 PGRST204 로 신청 전부 503).
   "quantity", "deposit_ref", "cash_receipt_purpose", "cash_receipt_number",
   "cash_receipt_issued_at", "cash_receipt_issued_by", "cash_receipt_alerted_at"];
// §18b 역참조(2026-09-17 · 관제탑 지시 2·4) — 승인 큐 → 본표(payments·lesson_enrollments) 연결 컬럼.
// 없어도 감시 크론(runPayreqUnreflected)이 memo 표식·자연키로 판정하므로 선택 등급이다(부팅 warn 만).
// DDL 실행 후 채워지면 판정 1순위가 되고, #13·#15 같은 "금액이 다른 대응 행"도 연결로 해소된다.
SCHEMA_OPTIONAL.payment_requests = [...(SCHEMA_OPTIONAL.payment_requests || []), "payment_id", "lesson_enrollment_id"];
// 직강 시간권(2027-01-09) — 표가 없으면 전과 똑같이 움직인다. 판매 스위치를 켜기 전에 다섯 다 OK 여야 한다(실행을 확인하면 필수로 올린다)
SCHEMA_OPTIONAL.course_terms = ["ends_on", "refunded_on", "refund_kept_at", "bank_alert_id", "from_kind"];
SCHEMA_OPTIONAL.course_refund_marks = ["order_no"];
SCHEMA_OPTIONAL.course_notices = ["sent_at"];
SCHEMA_OPTIONAL.course_strikes = ["units"];
SCHEMA_OPTIONAL.pass_agreements = ["terms_text"];

// 선택 컬럼 존재 여부를 기동 시 1회 확인한다. 결과는 캐시해 매 요청 재조회하지 않는다.
//   반환: { "payments.fee_amount": true, ... }
// 조회 자체가 실패하면(네트워크·권한) false로 둔다 — 없는 것으로 보고 안전한 경로를 탄다.
// (선언은 admin-panel 마운트보다 위로 올려 뒀다 — 아래 probeOptionalSchema가 채운다)
async function probeOptionalSchema() {
  if (!process.env.SUPABASE_URL) return schemaOptional;
  for (const [table, cols] of Object.entries(SCHEMA_OPTIONAL)) {
    for (const c of cols) {
      let ok = false;
      try { await sbSelect(table, `select=${c}&limit=0`); ok = true; } catch { ok = false; }
      schemaOptional[`${table}.${c}`] = ok;
      console.log(`[schema] ${ok ? "OK " : "warn"} (optional) ${table}.${c}${ok ? "" : "  ← 미실행. 코드는 폴백으로 동작"}`);
    }
  }
  return schemaOptional;
}

// 테이블 1건 점검. 전체 컬럼을 한 번에 조회해 통과하면 요청 1회로 끝나고,
// 실패했을 때만 컬럼을 하나씩 짚어 누락분을 특정한다(정상일 때 요청 폭증 방지).
async function checkSchemaTable(table, cols) {
  try {
    await sbSelect(table, `select=${cols.join(",")}&limit=0`);
    return { table, ok: true, cols: cols.length };
  } catch (e) {
    const body = String(e?.body || "");
    if (e?.status === 404 || /PGRST205/.test(body)) return { table, ok: false, tableMissing: true };
    const missing = [];
    for (const c of cols) {
      try { await sbSelect(table, `select=${c}&limit=0`); }
      catch (e2) { if (/PGRST204|42703|does not exist|Could not find/i.test(String(e2?.body || e2?.message))) missing.push(c); }
    }
    if (missing.length) return { table, ok: false, missing };
    return { table, ok: false, error: String(e?.message || "unknown").slice(0, 140) };
  }
}

// notify=false 로 호출하면 DM 없이 결과만 반환 — T2 일일 점검에서 재사용.
async function runSchemaCheck({ notify = true, label = "boot" } = {}) {
  if (!process.env.SUPABASE_URL) { console.log("[schema] SKIP — SUPABASE_URL 미설정"); return { skipped: true }; }
  const results = [];
  for (const [table, cols] of Object.entries(REQUIRED_SCHEMA)) {
    results.push(await checkSchemaTable(table, cols));
  }
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    // 누락이 있으면 요약을 최상단에 먼저 — 배포 로그에서 스크롤 없이 보이도록
    console.error(`[schema] ⚠️ ${bad.length}개 테이블 이상 — DDL 미실행 의심 (${label})`);
  }
  results.forEach((r) => {
    if (r.ok) console.log(`[schema] OK  ${r.table} (${r.cols} cols)`);
    else if (r.tableMissing) console.error(`[schema] ⚠️ MISSING TABLE ${r.table}  ← DDL 미실행 의심`);
    else if (r.missing) r.missing.forEach((c) => console.error(`[schema] ⚠️ MISSING ${r.table}.${c}  ← DDL 미실행 의심`));
    else console.error(`[schema] ⚠️ CHECK FAILED ${r.table} · ${r.error}`);
  });
  if (bad.length && notify) {
    const lines = bad.map((r) =>
      r.tableMissing ? `• 테이블 없음: \`${r.table}\``
      : r.missing ? `• \`${r.table}\` — 컬럼 없음: ${r.missing.map((c) => "`" + c + "`").join(", ")}`
      : `• \`${r.table}\` — 점검 실패: ${r.error}`);
    await ownerDM(
      `🚨 **스키마 점검 실패** (${label})\n\n${lines.join("\n")}\n\n`
      + "→ `supabase_admin_panel.sql`의 해당 DDL 실행 후 마지막에 `NOTIFY pgrst, 'reload schema';` 까지 실행해주세요.\n"
      + "미실행 상태면 해당 기능이 런타임에 PGRST204/42P01로 실패합니다."
    );
  }
  return { total: results.length, bad: bad.length, results };
}

// 날짜 게이트 실행: 하루 1회, hhmm(KST) 이후. status/attempts로 재시도(≤2)·중복·크래시 복구 관리.
async function maybeRunDaily(key, hhmm, fn, label) {
  const { date, hm } = kstNow();
  if (hm < hhmm) return;                                            // 아직 실행 시각 전
  const st = (await opsStateGet(`cron:${key}`)) || {};
  if (st.date === date && st.status === "success") return;          // 오늘 이미 완료
  if (st.date === date && st.status === "failed" && (st.attempts || 0) >= 2) return; // 오늘 2회 실패 → 포기
  if (st.date === date && st.status === "running") {                // 진행 중(선점) — 30분 내면 스킵, 넘으면 죽은 것으로 간주해 재시도
    const age = st.at ? (Date.now() - new Date(st.at).getTime()) : Infinity;
    if (age < 30 * 60 * 1000) return;
  }
  const attempts = (st.date === date ? (st.attempts || 0) : 0) + 1;
  await opsStateSet(`cron:${key}`, { date, status: "running", attempts, at: new Date().toISOString() });  // 슬롯 선점(중복 방지)
  try {
    await fn();
    await opsStateSet(`cron:${key}`, { date, status: "success", attempts, at: new Date().toISOString() });
    console.log(`[cron] ${key} 완료 (${date}, 시도 ${attempts})`);
  } catch (e) {
    await opsStateSet(`cron:${key}`, { date, status: "failed", attempts, error: e?.message || "err", at: new Date().toISOString() });
    console.error(`[cron] ${key} 실패 (시도 ${attempts}):`, e?.message);
    if (attempts >= 2) await ownerDM(`❌ [cron] ${label || key} 2회 실패 — 오늘(${date}) 포기. 마지막 오류: ${e?.message || "unknown"}`);
    // attempts<2면 다음 틱에서 재시도(무한 재시도 금지)
  }
}
// Phase B Operation CI 숙주(현재는 스텁) — schema drift·Apps Script ping 대조·API smoke·env 존재가 여기 얹힘.
// 실패 시 오너 DM, 성공 시 침묵. 지금은 no-op.
async function runSelfCheck() { /* Phase B */ }
// ── 잔여 산식 정본 (관제탑 8/18 지시 3 — 시트 → DB 전환) ──────────────────
// 봇이 시트를 읽어 **구 체계 36회 데이터**를 그대로 뿌리고 있었다:
//   허혜민 봇 "잔여 -1 (37/36)"  ↔ DB 강의 8회(신 체계 재등록) + 레슨 109판 중 63소진
//   이희훈 봇 "잔여 1 (17/24)"   ↔ DB 레슨 30판 중 8소진 = 잔여 22 · status=paused
// 8/16에 시드한 courses 2행이 시트에 없으니 시트는 영영 못 따라온다 → 정본을 DB로 옮긴다.
// 시트는 **대조용으로만** 남긴다(3-3): 어긋나면 알림 대신 경고를 낸다. 음수 잔여를 그대로
// 발송하면 신뢰가 깎이므로 음수는 정상 알림 경로로 내보내지 않는다.
//
// 산식은 v_panel_roster · staff-panel과 **같아야 한다**:
//   레슨 잔여판수 = students.carry_games + Σ lesson_enrollments.games_total − Σ lesson_sessions.games
//   강의 잔여회차 = courses.units_total − Σ course_attendance.units − courses.confirmed_units(§58 오너 확인 완료)
// 두 축은 단위가 다르다(판 vs 회차) — 합치거나 환산하지 않는다(오너 확정).
const DIRECT_LOW = 2;                       // 알림 임계(종전과 동일)
const ENR_DEAD = ["refunded", "void", "cancelled"];   // 잔여에서 빼는 등록 상태
async function remainFromDB() {
  const [students, enrollments, sessions, courses, attend] = await Promise.all([
    sbSelect("students", "select=id,name,status,carry_games"),
    sbSelect("lesson_enrollments", "select=student_id,games_total,status").catch(() => []),
    sbSelect("lesson_sessions", "select=student_id,games"),
    sbSelect("courses", "select=id,student_id,units_total,status,confirmed_units").catch(() => []),
    sbSelect("course_attendance", "select=course_id,units,status").catch(() => []),
  ]);
  // 시간으로 세는 강의(시간권 · 바꾼 시간) — 알림에 회차 대신 시간으로 적는다. 못 읽으면 전처럼 회차
  const terms = (await coursePassMod.loadTerms(sbSelect, courses.filter((c) => c.status === "active").map((c) => c.id))) || new Map();
  const stuById = {}; students.forEach((s) => { stuById[s.id] = s; });
  const grantedBy = {}, usedBy = {}, usedByCourse = {};
  for (const e of enrollments) {
    if (ENR_DEAD.includes(String(e.status || ""))) continue;
    grantedBy[e.student_id] = (grantedBy[e.student_id] || 0) + Number(e.games_total || 0);
  }
  for (const s of sessions) usedBy[s.student_id] = (usedBy[s.student_id] || 0) + Number(s.games || 0);
  for (const a of attend) {
    if (String(a.status || "") === "cancelled") continue;
    usedByCourse[a.course_id] = (usedByCourse[a.course_id] || 0) + Number(a.units || 0);
  }
  const lessons = [], lectures = [], lecFiltered = {};
  for (const s of students) {
    if (s.status !== "active") continue;               // 수료·중지는 잔여 독촉 대상이 아니다
    const granted = grantedBy[s.id] || 0;
    if (!granted) continue;                            // 레슨 등록이 없으면 판수 축 자체가 없다
    const used = usedBy[s.id] || 0;
    lessons.push({ id: s.id, name: s.name, remain: Number(s.carry_games || 0) + granted - used, granted, used });
  }
  for (const c of courses) {
    const stu = stuById[c.student_id];
    const cSt = String(c.status || ""), sSt = stu ? String(stu.status || "") : null;
    if (cSt !== "active" || !stu || sSt !== "active") {
      // 알림(독촉) 대상은 아니지만 "등록 없음"과는 전혀 다르다 — 실제로 STEP C-2 시드
      // 4명(강의 paused 1 · 학생 paused/done 3)이 전부 "DB 강의 등록 없음"으로 찍혀
      // 오탐 소동이 났다(관제탑 8/26). 대조 문구가 원인을 구분할 수 있게 사유를 남긴다.
      const nm = stu ? String(stu.name).trim() : null;
      if (nm && !lecFiltered[nm]) {
        lecFiltered[nm] = cSt === "paused" ? "중단(잔액 보존)"
          : cSt !== "active" ? `강의 ${cSt}`
          : sSt === "paused" ? "학생 중단"
          : sSt === "done" ? "학생 수료(강의 계약 잔여 有)"
          : `학생 ${sSt}`;
      }
      continue;
    }
    // 오너 확인 완료 회차(§58 · 날짜 없음)도 진행분이다 — course-progress.cjs 와 같은 식
    const total = Number(c.units_total || 0), used = (usedByCourse[c.id] || 0) + Number(c.confirmed_units || 0);
    const term = terms.get(Number(c.id));
    if (coursePassMod.isEnded(term)) { lecFiltered[String(stu.name).trim()] ||= "이용 기간 끝남"; continue; }     // 남은 시간을 못 쓴다
    const r2 = (n) => Math.round(n * 100) / 100;
    lectures.push({ id: stu.id, name: stu.name, course_id: c.id, remain: r2(total - used), total, used: r2(used), ...(term ? { hourly: true } : {}) });
  }
  return { lessons, lectures, lecFiltered, attendRows: attend.length };
}
// 시트 조회는 대조 전용 — 실패해도 알림을 막지 않는다(정본이 아니므로).
async function fetchSheetDirect() {
  const webhook = process.env.SHEET_WEBHOOK_URL;
  if (!webhook) return null;
  try {
    const r = await fetch(webhook, { method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "direct_status", secret: process.env.SHEET_SECRET || "" }) });
    const d = await r.json().catch(() => ({}));
    return (r.ok && Array.isArray(d.students)) ? d.students : null;
  } catch (_) { return null; }
}
// 경고 중복 억제 — 백필이 끝날 때까지 같은 불일치가 매일 오면 읽지 않게 된다.
// 서명이 바뀌거나 7일이 지날 때만 다시 알린다(runDirectStale과 같은 논거).
const DIRECT_WARN_REPEAT_DAYS = 7;
async function warnOnce(key, sig, text) {
  const { date } = kstNow();
  const st = (await opsStateGet(key)) || {};
  const days = st.since ? Math.floor((Date.parse(date) - Date.parse(st.since)) / 86400000) : 999;
  if (st.sig === sig && days < DIRECT_WARN_REPEAT_DAYS) return false;
  await opsStateSet(key, { sig, since: date });
  await ownerDM(text);
  return true;
}
// 등록계 전환 pending 상시 노출(관제탑 8/25 — 자동 만료 제거의 대가): 만료로 지우는 대신
// 미승인 건을 매일 오너에게 보인다. §20 미실행이면 조용히 스킵(접수 경로의 warnOnce가 담당).
async function runRegxferPendingAlert() {
  let rows;
  try {
    rows = await sbSelect("registry_transfer_requests",
      "select=id,discord_id,tier,to_pubg_name,requested_at&status=eq.pending&order=requested_at.asc");
  } catch (_) { return; }
  if (!rows.length) return;
  const lines = rows.map((r) => `· #${r.id} <@${r.discord_id}> → ${r.to_pubg_name} (${r.tier} · ${String(r.requested_at).slice(0, 10)} 신청)`);
  await ownerDM(`⏳ **등록계 전환 승인 대기 ${rows.length}건** — 자동 만료가 없으니 처리 전까지 계속 남아 있어.\n${lines.join("\n")}\n(승인·반려는 접수 시 온 DM 버튼 또는 /등록계현황 확인)`);
}

async function runDirectStatus() {
  if (!process.env.SUPABASE_URL) { console.log("[cron] direct_status: SUPABASE_URL 미설정 — 스킵"); return; }
  let db;
  try { db = await remainFromDB(); }
  catch (e) { await ownerDM(`❌ [cron] 잔여 조회 실패 — DB(${e?.message || "unknown"}). 시트가 아니라 DB가 정본입니다.`); return; }
  const sheet = await fetchSheetDirect();
  // ── 대조: 시트가 있는 이름만 본다. 시트에만 있는 이름도 불일치로 센다(DB 미등록 신호). ──
  const diffs = [];
  if (sheet) {
    const dbByName = {};
    for (const r of db.lectures) dbByName[String(r.name).trim()] = r.remain;
    for (const s of sheet) {
      const nm = String(s.name || "").trim(); if (!nm) continue;
      const sheetRemain = Number(s.remain);
      if (!Number.isFinite(sheetRemain)) continue;
      const dbRemain = dbByName[nm];
      if (dbRemain === undefined) {
        // 조회 조건(강의/학생 상태)에 걸린 경우와 실제 부재를 구분한다(관제탑 8/26 정정).
        const why = db.lecFiltered && db.lecFiltered[nm];
        diffs.push(why ? `· ${nm}: 시트 ${sheetRemain} ↔ DB ${why} — 알림 제외`
                       : `· ${nm}: 시트 ${sheetRemain} ↔ DB 강의 등록 없음`);
      }
      else if (dbRemain !== sheetRemain) diffs.push(`· ${nm}: 시트 ${sheetRemain} ↔ DB ${dbRemain}`);
    }
  }
  // ── 경고와 알림을 **분리한다** ────────────────────────────────────────
  // 초판은 불일치가 있으면 return으로 전체 알림을 덮었는데, 실측상 음수 잔여 2건(장익교 −60 ·
  // 조윤표 −2)이 개시잔액 미귀속 때문에 **상시** 떠 있다. 그대로 두면 정상 잔여 임박(김해주 0 ·
  // 이도윤 0 · 오현주 1 · 윤지민 1)이 백필이 끝날 때까지 영영 안 나간다 — 경고가 신호를 죽인다.
  // 그래서 음수 행만 목록에서 빼고, 남은 행은 정상 발송한다.
  const neg = [...db.lectures, ...db.lessons].filter((r) => r.remain < 0);
  if (neg.length) {
    await warnOnce("direct:negative", neg.map((n) => `${n.id}:${n.remain}`).join(","),
      `⚠️ 음수 잔여 ${neg.length}건 — 알림 목록에서 제외했습니다\n`
      + neg.map((n) => `· ${n.name} #${n.id}: ${n.remain} (진행 ${n.used}/${n.granted ?? n.total})`).join("\n")
      + `\n\n원인은 개시잔액(7/19 시드 54행·1,783판)이 등록에 귀속되지 않아 진행분이 계약분을 넘긴 것입니다.`
      + `\n백필 규칙 확정(대기 ①) 전까지는 이 값이 실제 잔여가 아닙니다.`
      + `\n같은 내용은 ${DIRECT_WARN_REPEAT_DAYS}일간 다시 보내지 않습니다.`);
  }
  // 시트 불일치는 **강의 축만** 덮는다 — 시트가 다루는 축이 거기뿐이라 레슨까지 막을 근거가 없다.
  let lecSuppressed = false;
  if (diffs.length) {
    lecSuppressed = true;
    await warnOnce("direct:mismatch", JSON.stringify(diffs),
      `⚠️ 강의 잔여 시트↔DB 불일치 ${diffs.length}건 — 강의 알림을 보류했습니다 (정본=DB)\n`
      + diffs.slice(0, 15).join("\n") + (diffs.length > 15 ? `\n… 외 ${diffs.length - 15}건` : "")
      + (db.attendRows === 0 ? `\n\n※ course_attendance 0행 — 강의 진행이 DB에 아직 없어 전원 "미소진"으로 나옵니다. courses 시드는 STEP C로 완료(15행) — STEP D 백필(course_sessions·course_attendance, 오너 추출본 대기)이 끝나야 대조가 맞습니다.` : "")
      + `\n같은 내용은 ${DIRECT_WARN_REPEAT_DAYS}일간 다시 보내지 않습니다.`);
  }
  // 「전원을 매일」 → 「그날 새로 2판 이하가 된 사람만」(총무 11-11). 어제 본 값은 ops_state digest:remain.
  // 0판은 0이 된 날 1번만. 월요일에만 전체 목록(재결제 안내용 · 수료·중지는 remainFromDB 가 이미 뺐다).
  const prevRemain = await opsStateGet("digest:remain");
  const prevMap = prevRemain && prevRemain.map ? prevRemain.map : null;
  const rows = [
    ...(lecSuppressed ? [] : morningDigest.markRepaid(db.lectures.map((r) => ({ ...r, axis: "lec" })))),
    ...db.lessons.map((r) => ({ ...r, axis: "les" })),
  ];
  const dg = morningDigest.remainDigest(rows, prevMap, { monday: morningDigest.kstMonday() });
  // 강의 축이 시트 불일치로 보류된 날은 어제 기억을 그대로 넘긴다 — 안 그러면 보류가 풀리는 날 전원이 「새로」가 된다.
  if (lecSuppressed && prevMap) for (const [k, v] of Object.entries(prevMap)) if (k.startsWith("lec:")) dg.state[k] = v;
  if (dg.text) for (const part of morningDigest.chunks(`${dg.text}\n(정본=DB${sheet && !diffs.length ? " · 시트 대조 일치" : ""}${lecSuppressed ? " · 강의 축 보류 중" : ""})`)) await ownerDM(part);
  await opsStateSet("digest:remain", { map: dg.state, at: new Date().toISOString() });
  console.log(`[cron] direct_status: ≤${DIRECT_LOW} ${dg.counts.low}명 · 새로 ${dg.counts.fresh}명 — ${dg.text ? "발송" : (dg.counts.baseline ? "기준선만" : "침묵")}`);
}
// 직강 기록 정체 감지 — 잔여가 아니라 "누적 수강회차가 안 늘어난 기간"을 본다.
// 위 runDirectStatus는 잔여≤2인 사람만 알린다. 그런데 기록이 통째로 멈추면 잔여가
// 줄지 않아 전원 ≥3이 되고, 그래서 "정상"으로 판정해 침묵한다 — 미기록일수록
// 조용해지는 구조다. 2026-04-09 이후 4개월 유실이 그렇게 지나갔다(수업_로그 공백).
// 이 크론은 그 실패 모드를 정면으로 본다. 시트·DDL 변경 없이 기존 응답 필드만 쓴다.
const DIRECT_STALE_DAYS = 7;   // 직강은 주 단위 운영 — 3일은 오탐, 14일은 늦다
// ── 예약은 닫혔는데 수업 기록이 없는 건 (2026-09-28 오너 지시) ──
// §37 record_lesson_from_booking 은 이미 done 인 예약에 **아무것도 하지 않는다** — done 의 이유가
// 「자정 넘겨 다른 날짜로 이미 등록」일 수도 있어 자동으로 판수를 넣으면 두 번 빠지기 때문이다.
// 그 결과 「예약 done · 그날 기록 없음」 짝은 아무 코드도 못 고치는 상태로 남고 판수가 0회 빠진다.
// 실측(2026-09-28): 1건 — head 는 done 인데 span tail 은 booked 로 남아, 사람이 콘솔에서 상태만
// 바꾼 흔적이었다. 하루가 지나면 기억이 흐려져 영영 안 빠지므로 매일 오너에게 올린다.
//
// 판정식은 §37 의 v_has 와 **같다**(학생 · 진행 트레이너 · KST 날짜). 다르면 화면과 알림이 갈린다.
// 고치는 건 사람이 한다 — /수업등록 으로 판수를 넣거나, 수업을 안 했으면 예약을 취소로 되돌린다.
const BOOKING_ORPHAN_DAYS = Number(process.env.BOOKING_ORPHAN_DAYS || 14);
// ── 닫지 않은 수업 아침 독촉(계약 trainer-portal-api §9.39.5 · §9.34.2 를 대신한다) — 세기만 한다(상태 · 판수 · 48시간 전이 안 바꿈) ──
//   공개 채널(/수업등록) 알림은 없앴다(오너 10/18) — 트레이너마다 DM 한 통(그 트레이너 몫이 있을 때만) · 수강생 디코 닉 · 시각 · 종류 · n일째.
//   하루 한 번(maybeRunDaily). 로그에는 건수만. DM 이 막힌 트레이너는 건너뛴다(다른 사람에게 보내지 않는다).
async function runUnclosedLessonsAlert() {
  if (!process.env.SUPABASE_URL) { console.log("[cron] unclosed_lessons: SUPABASE_URL 미설정 — 스킵"); return; }
  if (!botClient) throw new Error("bot_not_ready");                // 다음 틱에 한 번 더(두 번 실패면 maybeRunDaily 가 오너 DM)
  // 임베드 대신 2질의(runBookingOrphans 와 같은 이유 — 임베드 문법이 어긋나면 조용히 0건이 된다)
  const books = await sbSelect("slot_bookings",
    "select=id,slot_id,student_id,status,duration_min,span_head_id"
    + "&status=in.(booked,pending_review)&span_head_id=is.null&order=id.asc&limit=1000");
  const slotIds = [...new Set(books.map((b) => b.slot_id))];
  const slots = slotIds.length
    ? await sbSelect("trainer_slots", `select=id,trainer_id,slot_start,duration_min,lesson_type&id=in.(${slotIds.join(",")})`)
    : [];
  const now = Date.now();
  const rows = unclosedLessons.alertRows(unclosedLessons.unclosedOf(books, new Map(slots.map((s) => [s.id, s])), now), now);
  if (!rows.length) { console.log("[cron] unclosed_lessons: 없음"); return; }
  const tids = [...new Set(rows.map((r) => r.trainerId))];
  const sids = [...new Set(rows.map((r) => r.studentId))];
  const [staff, studs] = await Promise.all([
    sbSelect("staff", `select=id,name,discord_id,active&id=in.(${tids.join(",")})`).catch(() => []),
    sbSelect("students", `select=id,name,discord_nick&id=in.(${sids.join(",")})`).catch(() => []),
  ]);
  const nick = Object.fromEntries(studs.map((x) => [x.id, x.discord_nick || x.name || null]));
  let sent = 0, skipped = 0;
  const byTo = unclosedLessons.byRecipient(rows, staff);         // 받는 사람(§9.90.6)
  for (const [to, mine] of byTo) if (await discordDM(to, unclosedLessons.trainerDmText(mine, nick, now))) sent++; else skipped++;
  const reached = [...byTo.values()].reduce((n, l) => n + l.length, 0);
  if (reached < rows.length) skipped++;                          // 받을 사람이 없는 수업이 있다
  console.log(`[cron] unclosed_lessons: ${rows.length}건 · 트레이너 ${tids.length}명 · DM ${sent} · 못 보냄 ${skipped}`);
}

// ── 개인 레슨 자동 완료 원장 하루 목록(계약 §9.39.3) — 어제 자동 완료 · 수업 안 함 · 잠긴 달 · 안 된 것. 비면 안 보낸다 ──
async function runAutoCompleteDigest() {
  if (!process.env.SUPABASE_URL || !process.env.MRI_OWNER_ID) return;
  const st = await autoComplete.state();
  if (!st || !st.since) return;
  const ids = (k) => Object.values(st[k] || {});
  const all = [...ids("done"), ...ids("hold"), ...ids("skip")];
  const sids = [...new Set(all.map((v) => v.studentId).filter(Boolean))], tids = [...new Set(all.map((v) => v.trainerId).filter(Boolean))];
  const [studs, staff] = await Promise.all([
    sids.length ? sbSelect("students", `select=id,name,discord_nick&id=in.(${sids.join(",")})`).catch(() => []) : [],
    tids.length ? sbSelect("staff", `select=id,name&id=in.(${tids.join(",")})`).catch(() => []) : [],
  ]);
  const text = autoCompleteMod.digestText(st, Date.now(), {
    nick: Object.fromEntries(studs.map((x) => [x.id, x.discord_nick || x.name || null])),
    trainerName: Object.fromEntries(staff.map((x) => [x.id, x.name])),
  });
  if (!text) { console.log("[cron] auto_complete_digest: 없음"); return; }
  if (!(await discordDM(process.env.MRI_OWNER_ID, text))) throw new Error("owner_dm_failed");
  console.log("[cron] auto_complete_digest: 보냄");
}

async function runBookingOrphans() {
  if (!process.env.SUPABASE_URL) { console.log("[cron] booking_orphan: SUPABASE_URL 미설정 — 스킵"); return; }
  const { date } = kstNow();
  const since = new Date(Date.parse(date) - BOOKING_ORPHAN_DAYS * 86400000).toISOString().slice(0, 10);
  // 임베드(slot:trainer_slots!inner) 대신 2질의로 나눈다 — 임베드 문법이 어긋나면 sbSelect 가
  // 400 을 내고 이 감시가 **조용히 아무것도 안 하는** 상태가 된다. 감시가 침묵하는 실패는 못 잡는다.
  let rows = [];
  try {
    // 홀드가 있던 예약만 본다 — games_held = 0 인 그룹·상담 예약은 애초에 판수를 안 잡는다.
    rows = await sbSelect("slot_bookings",
      "select=id,student_id,games_held,status,slot_id"
      + "&status=in.(done,no_show)&games_held=gt.0&span_head_id=is.null&order=id.desc&limit=500");
  } catch (e) { console.error("booking_orphan_fetch", e?.message); return; }   // 조회 실패는 침묵(오탐 방지)
  if (!rows.length) { console.log("[cron] booking_orphan: 대상 예약 없음"); return; }

  const slotIds = [...new Set(rows.map((b) => b.slot_id).filter((v) => v != null))];
  let slots = [];
  try {
    slots = await sbSelect("trainer_slots",
      `select=id,trainer_id,slot_start&id=in.(${slotIds.join(",")})&limit=1000`);
  } catch (e) { console.error("booking_orphan_slots", e?.message); return; }
  const slotById = {}; for (const x of slots) slotById[x.id] = x;

  // 기간 필터는 여기서 건다(슬롯 시각을 받은 뒤라야 KST 날짜가 나온다).
  const recent = rows.map((b) => {
    const sl = slotById[b.slot_id];
    return { ...b, trainer_id: sl?.trainer_id ?? null, d: kstDateOf(sl?.slot_start) };
  }).filter((b) => b.d && b.d >= since && b.trainer_id != null);
  if (!recent.length) { console.log("[cron] booking_orphan: 기간 내 대상 없음"); return; }

  const days = [...new Set(recent.map((b) => b.d))];
  let sess = [];
  try {
    sess = await sbSelect("lesson_sessions",
      `select=id,student_id,trainer_id,played_at,games,created_by,memo&played_at=in.(${days.join(",")})&limit=1000`);
  } catch (e) { console.error("booking_orphan_sess", e?.message); return; }
  // 판수 조정 행은 수업 기록이 아니다 — 같은 날 조정만 있으면 여전히 고아다(§50b 「완료」 같은 날 판정과 같은 기준).
  //   취소한 수업 기록(§9.29)도 기록이 아니다 — 예약은 끝났는데 기록을 취소했으면 고아로 보인다(원장이 알아야 한다).
  const has = new Set(lessonRowsOf(sess).map((x) => `${x.student_id}|${x.trainer_id}|${x.played_at}`));

  const orphans = recent.filter((b) => !has.has(`${b.student_id}|${b.trainer_id}|${b.d}`));
  const key = orphans.map((b) => b.id).join(",");
  const st = (await opsStateGet("booking:orphan")) || {};
  if (!orphans.length) {
    if (st.key) await opsStateSet("booking:orphan", {});      // 해소되면 기준 비움(다음 발생 시 다시 알림)
    console.log("[cron] booking_orphan: 없음");
    return;
  }
  if (st.key === key && st.date === date) return;             // 같은 목록을 하루에 두 번 보내지 않는다
  await opsStateSet("booking:orphan", { key, date });
  const lines = orphans.slice(0, 10).map((b) =>
    `· 예약 #${b.id} · ${b.d} · ${b.games_held}판 · 명부 #${b.student_id} · ${b.status}`);
  await ownerDM(`🧾 예약은 닫혔는데 수업 기록이 없습니다 — ${orphans.length}건\n`
    + lines.join("\n") + (orphans.length > 10 ? `\n· 외 ${orphans.length - 10}건` : "")
    + `\n\n판수가 0회 빠진 상태입니다. 수업을 했으면 /수업등록 으로 판수를 넣고,`
    + ` 안 했으면 예약을 취소로 되돌려 선차감을 복원해주세요.`
    + ` 앱 「완료」로는 고쳐지지 않습니다 — 이미 닫힌 예약이라 그 버튼이 아무것도 하지 않습니다.`);
}
// 슬롯 시각(UTC timestamptz) → KST 날짜. §37 v_has · booking-api kstDate() 와 같은 축이어야 한다.
function kstDateOf(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + 9 * 3600000).toISOString().slice(0, 10) : null;
}

async function runDirectStale() {
  const webhook = process.env.SHEET_WEBHOOK_URL;
  if (!webhook) { console.log("[cron] direct_stale: SHEET_WEBHOOK_URL 미설정 — 스킵"); return; }
  let data = null;
  try {
    const r = await fetch(webhook, { method: "POST", redirect: "follow", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "direct_status", secret: process.env.SHEET_SECRET || "" }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && Array.isArray(d.students)) data = d;
  } catch (e) { console.error("direct_stale_fetch", e?.message); }
  // 조회 실패면 상태를 건드리지 않는다 — 갱신 실패를 '기록 정체'로 오인하면 안 된다.
  // 웹훅 장애 자체는 runDirectStatus가 이미 오너에게 알린다(중복 알림 방지).
  if (!data) { console.log("[cron] direct_stale: 조회 실패 — 판정 보류"); return; }
  const total = (data.students || []).reduce((s, x) => s + (Number(x.attended) || 0), 0);
  const { date } = kstNow();
  const st = (await opsStateGet("direct:staleBase")) || {};
  if (st.total !== total) {                                  // 기록이 늘었다 → 기준점 갱신 후 침묵
    await opsStateSet("direct:staleBase", { total, since: date });
    console.log(`[cron] direct_stale: 누적 ${st.total ?? "-"} → ${total} · 기준 갱신`);
    return;
  }
  const days = Math.floor((Date.parse(date) - Date.parse(st.since || date)) / 86400000);
  if (days < DIRECT_STALE_DAYS) return;
  // 임계 도달 후에는 7일마다 다시 알린다 — 한 번 놓치면 또 4개월이 간다.
  if (st.notified != null && days - st.notified < DIRECT_STALE_DAYS) return;
  await opsStateSet("direct:staleBase", { ...st, total, notified: days });
  await ownerDM(`📓 직강 기록이 ${days}일째 늘지 않았습니다 (마지막 변화 ${st.since} · 누적 ${total}회)\n`
    + `수업을 했는데 [수업_로그]에 안 들어갔다면 지금 채워주세요 — 밀릴수록 잔여회차·잔액이 실제와 벌어집니다.`);
}
const DIRECT_STATUS_ENABLED = process.env.DIRECT_STATUS === "1";
// 미승인 피드백 리마인더 — 승인 워크플로(검수 채널 ✅)가 잊혀 공개 0건이 되는 구조 재발 방지.
// 0건=침묵(스팸 방지), 1건 이상만 오너 DM. rejected(반려)는 대기 아님 — 제외.
// ⚠️ 2026-09-26 부터 크론에 등록하지 않는다 — 호출 지점이 없다. 사유는 cronTick() 의 같은 날짜 주석.
async function runFeedbackPending() {
  if (!process.env.SUPABASE_URL) return;
  const rows = await sbSelect("feedback",
    "published=eq.false&rejected=not.is.true&select=id,created_at&order=created_at.asc&limit=1000");
  if (!rows || !rows.length) { console.log("[cron] fbPending: 0건 — 침묵"); return; }
  const oldestDays = Math.max(1, Math.round((Date.now() - new Date(rows[0].created_at)) / 86400000));
  await ownerDM(`📝 미승인 피드백 ${rows.length}건 (최장 대기 ${oldestDays}일)\n검수 채널에서 ✅(공개) / ❌(반려)로 처리해주세요 — ✅ 즉시 사이트 노출.`);
}
// ── 오너 승인 카드 다시 띄우기(오너 지시 2026-09-30 · #31 정정 뒤) ──
//   세션(또는 오너 SQL)이 ops_state 'payreq:resend' 에 { ids: [신청 번호…] } 를 넣으면, 다음 틱 · 봇 준비 직후에
//   **대기 중인 앱 신청**의 카드를 새로 보낸다. 보냈거나(성공) 보낼 수 없는(이미 처리 · 정정 대기 · 봇 입구 신청) 번호는 목록에서 뺀다.
//   카드 발송이 실패한 번호는 남겨 다음 틱에 다시 한다 — 봇이 로그인 전이면 첫 틱은 실패한다.
async function runPayreqResend() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !payreqPortalCard) return;   // 모듈 층 — hasSupabase 는 봇 블록 안이다
  const st = await opsStateGet("payreq:resend");
  const ids = [...new Set((st?.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return;
  const sent = [], dropped = [], left = [];
  for (const id of ids) {
    const row = (await sbSelect("payment_requests", `select=*&id=eq.${id}&limit=1`).catch(() => []))[0];
    if (!row || row.status !== "pending" || row.hold_note || !String(row.requested_by || "").startsWith("app:")) { dropped.push(id); continue; }
    if (await payreqPortalCard(row, { note: st?.note || "다시 보냄" })) sent.push(id); else left.push(id);
  }
  await opsStateSet("payreq:resend", { ids: left, note: st?.note || null, sent, dropped, at: new Date().toISOString() });
  console.log(`[payreq] 카드 다시 띄우기 — 보냄 ${sent.length ? `#${sent.join(", #")}` : "0"} · 뺌 ${dropped.length} · 남음 ${left.length}`);
}

// ── 현금영수증 4일 미발급 알림(계약 §9.5 · 오너 판정 2026-09-30 · 7일→4일) ──
//   승인된 계좌이체 중 번호를 받았거나 10만원 이상인데 입금일로부터 4일이 지나도 「발급함」이 안 눌린 건을 오너에게 한 번 알린다.
//   봇 /결제신청 계좌이체도 포함(오너 판정). 신청마다 한 통 + 「현금영수증 발급함」 버튼 · 보낸 뒤 cash_receipt_alerted_at 을 찍어 다시 안 보낸다.
//   ⚠️ 번호 원문은 오너 DM 에만 — 로그에는 신청 번호만 남긴다.
async function runCashReceiptOverdue() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !botClient || !process.env.MRI_OWNER_ID) return;
  const { date } = kstNow();
  const cutoff = payreqIntake.addDays(date, -payreqIntake.CR_OVERDUE_DAYS);
  const rows = await sbSelect("payment_requests",
    "select=id,status,student_name,kind,amount,games,quantity,paid_on,pay_channel,created_at,"
    + "cash_receipt_purpose,cash_receipt_number,cash_receipt_issued_at,cash_receipt_alerted_at"
    + `&status=eq.approved&cash_receipt_issued_at=is.null&cash_receipt_alerted_at=is.null&paid_on=lte.${cutoff}`
    + `&created_at=gte.${payreqIntake.CR_ALERT_FROM}T00:00:00%2B09:00&order=id.asc&limit=50`);
  const due = payreqIntake.overdueReceipts(rows, date);
  if (!due.length) { console.log("[cron] cashReceiptOverdue: 0건 — 침묵"); return; }
  const units = await payreqIntake.loadProducts();
  const owner = await botClient.users.fetch(process.env.MRI_OWNER_ID);
  let sent = 0;
  for (const r of due) {
    const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${r.paid_on}T00:00:00Z`)) / 86400000);
    try {
      await owner.send({
        content: `**현금영수증 미발급 #${r.id}** — ${r.student_name} · ${payreqIntake.productText(r, units)} · ${Number(r.amount).toLocaleString("ko-KR")}원`
          + `\n· 입금일 ${r.paid_on}(${days}일 지남)\n· ${payreqIntake.receiptOwnerLine(r)}`
          + "\n· 발급했으면 아래 버튼을 눌러줘",
        components: [payreqReceiptRow(r.id)],
      });
      await sbPatch("payment_requests", `id=eq.${r.id}&cash_receipt_alerted_at=is.null`, { cash_receipt_alerted_at: new Date().toISOString() });
      sent++;
    } catch (e) { console.error("cash_receipt_alert", r.id, e?.message); }
  }
  console.log(`[cron] cashReceiptOverdue: ${due.length}건 중 ${sent}건 발송 (ids ${due.map((r) => r.id).join(",")})`);
}

// 승인 큐 미반영 감시(관제탑 2026-09-17 지시 4 · 8/19 지시 3 재발행) — approved 인데 본표(payments)에
// 대응 행이 없는 신청을 매일 오너 DM 으로 알린다. 승인 핸들러(payreq_ok)는 설계상(PR-3a) payments 를
// 만들지 않아 편입은 시드 SQL(Level 0)이 하는데, 그 사이가 알림 없이 3주(17건) 쌓인 것이 이 크론의 이유다.
// 판정은 payreq-monitor.cjs(순수 함수): payment_id → memo 표식 payreq#N → 자연키 → 분할 합산 순.
// 0건 = 침묵. 1건 이상 = 매일 발송(서명 억제 없음 — 쌓이는 동안 조용해지면 안 된다). 로그엔 id 만 남긴다.
const payreqMonitor = require("./payreq-monitor.cjs");
async function runPayreqUnreflected() {
  if (!process.env.SUPABASE_URL) return;
  if (process.env.BOT_PAYREQ !== "1") { console.log("[cron] payreqUnreflected: BOT_PAYREQ 미설정 — 스킵"); return; }
  const linkColumn = !!schemaOptional["payment_requests.payment_id"];
  const cols = "id,status,student_id,student_name,trainer_name,kind,amount,games,paid_on,decided_at" + (linkColumn ? ",payment_id" : "");
  const reqs = await sbSelect("payment_requests", `status=eq.approved&select=${cols}&order=id.asc&limit=1000`);
  if (!reqs || !reqs.length) { console.log("[cron] payreqUnreflected: approved 0건 — 침묵"); return; }
  const sids = [...new Set(reqs.map((r) => r.student_id).filter((x) => x != null))];
  const byStudent = sids.length ? `&student_id=in.(${sids.join(",")})` : null;
  // 표식(payreq#N) 행은 학생 필터 밖에서도 잡는다 — 명부 미연결(student_id null) 신청의 유일한 판정 근거다.
  const [payA, payB, enrA, enrB] = await Promise.all([
    byStudent ? sbSelect("payments", `select=id,student_id,paid_at,amount,memo${byStudent}&limit=5000`) : [],
    sbSelect("payments", "select=id,student_id,paid_at,amount,memo&memo=like.*payreq%23*&limit=1000"),
    byStudent ? sbSelect("lesson_enrollments", `select=id,student_id,memo${byStudent}&limit=5000`) : [],
    sbSelect("lesson_enrollments", "select=id,student_id,memo&memo=like.*payreq%23*&limit=1000"),
  ]);
  const dedupe = (a, b) => { const m = new Map(); for (const r of [...(a || []), ...(b || [])]) m.set(r.id, r); return [...m.values()]; };
  const { date } = kstNow();
  const { reflected, unreflected } = payreqMonitor.classify(reqs, dedupe(payA, payB), dedupe(enrA, enrB), date);
  if (!unreflected.length) { console.log(`[cron] payreqUnreflected: 0건 (반영 ${reflected}) — 침묵`); return; }
  console.log(`[cron] payreqUnreflected: ${unreflected.length}건 (ids ${unreflected.map((r) => r.id).join(",")}) · 반영 ${reflected} — 발송`);
  await ownerDM(payreqMonitor.formatOwnerDM(unreflected, { linkColumn }));
}
// 결제 끝난 상담이 일정 없이 「대기」로 남는 누수 감시(Item 687 · 상담 63 · 73 재발 방지) — 판정은 consult-paid-guard.cjs(순수 함수).
//   env CONSULT_PAID_GUARD_DM=1 일 때만 오너 DM(기본 꺼짐) · 하루 한 번(maybeRunDaily) · 상담 상태는 바꾸지 않는다 · 로그엔 번호만.
const consultPaidGuard = require("./consult-paid-guard.cjs");
async function runConsultPaidGuard() {
  if (!process.env.SUPABASE_URL) return;
  const rows = await sbSelect("consults", "select=id,status,paid_status,scheduled_at,done_at,source,registered_by,created_at,updated_at&paid_status=eq.paid&status=eq.pending&limit=500");
  const list = consultPaidGuard.staleList(rows, Date.now(), Number(process.env.CONSULT_PAID_GUARD_HOURS) || consultPaidGuard.STALE_HOURS_DEFAULT);
  if (!list.length) { console.log("[cron] consultPaidGuard: 0건 — 침묵"); return; }
  console.log(`[cron] consultPaidGuard: ${list.length}건 (ids ${list.map((r) => r.id).join(",")})${consultPaidGuard.enabled() ? " — 발송" : " — DM 꺼짐(CONSULT_PAID_GUARD_DM)"}`);
  if (consultPaidGuard.enabled()) await ownerDM(consultPaidGuard.formatOwnerDM(list, Date.now()));
}
const feedbackPurge = require("./feedback-purge.cjs").createFeedbackPurge({
  sbSelect, sbDelete,
  deleteCard: async (id) => {
    try { const ch = await botClient.channels.fetch(FB_REVIEW_CH); await (await ch.messages.fetch(id)).delete(); return true; }
    catch (e) { if (e?.code === 10008) return true; console.error("feedback_purge_card", e?.code || ""); return false; }   // 10008 = 이미 없는 글
  },
});
async function cronTick() {
  if (T2_ENABLED) {
    await maybeRunDaily("stats", "05:00", runStatsSnapshot, "일일 전적 스냅샷");
    await maybeRunDaily("selfcheck", "05:00", runSelfCheck, "Operation self-check");   // Phase B(현재 no-op)
  }
  if (DIRECT_STATUS_ENABLED) {
    await maybeRunDaily("directStatus", "05:10", runDirectStatus, "잔여 알림(DB 정본)");  // 기존 T2 게이트 재사용
    await maybeRunDaily("regxferPending", "05:20", runRegxferPendingAlert, "등록계 전환 대기 알림");
  }
  // 복기 초안 사진 정리(§29 PR-2 · 설계 §3.7) — 크론 활성 시 항상. 모드는 함수가 env REVIEW_DRAFT_SWEEP 로 정한다
  // (미설정 = 드라이런 = 지울 목록만 review_purge_log 에 · delete 전환은 2주 드라이런 뒤 오너).
  await maybeRunDaily("reviewDraftSweep", "04:00", () => reviewApi.draftSweep(), "복기 초안 사진 정리");
  // 디스코드에서 옮긴 복기의 공개 대기 끝(§57 · 어플 9/30) — 매 틱. 7일 동안 범위를 안 고른 것만 「수강생 모두」로.
  await reviewApi.flipPublicDue().catch((e) => console.error("review_public_flip", e?.status || "", e?.message));
  // "fbPending"(미승인 피드백 리마인더 · 05:15)는 2026-09-26 오너 판정으로 **등록하지 않는다.**
  // 94일 동안 공개 0건 · 반려 0건 = 이 검수 흐름 자체가 쓰이지 않았다. 인증 후기(어플 트랙)가 대체한다.
  // 적체 59건은 복기 3차 이관 D1(docs/lesson-review-server-design.md §2.9)에서 함께 처리한다 —
  // 같은 표를 두 방향에서 만지지 않기 위해서다. 되살릴 때는 이 자리에 같은 한 줄을 다시 넣으면 된다.
  await maybeRunDaily("payreqUnreflected", "05:25", runPayreqUnreflected, "승인 큐 미반영 감시");   // BOT_PAYREQ=1 이면 항상 — 함수가 스스로 스킵
  await maybeRunDaily("consultPaidGuard", "10:00", runConsultPaidGuard, "결제 끝난 상담 일정 누락 감시");   // DM 은 CONSULT_PAID_GUARD_DM=1 일 때만
  // DIRECT_STATUS 게이트를 타지 않는다 — 게이트를 하나 더 두면 그 게이트가 꺼져서
  // 침묵하는 경우를 또 못 잡는다. 웹훅이 없으면 함수가 스스로 스킵한다.
  await maybeRunDaily("directStale", "05:20", runDirectStale, "직강 기록 정체");
  // 예약 done 인데 그날 기록 없음 — 아무 코드도 못 고치는 짝이라 사람에게 올린다(오너 지시 2026-09-28).
  await maybeRunDaily("bookingOrphan", "05:30", runBookingOrphans, "예약 닫힘·기록 없음");
  // 피드백 글 1년 지우기(feedback-purge.cjs) — env FEEDBACK_PURGE 가 없으면 등록하지 않는다(꺼짐). 검수 카드를 지워야 해서 봇이 있을 때만.
  if (process.env.FEEDBACK_PURGE && botClient) await maybeRunDaily("feedbackPurge", "04:20", () => feedbackPurge.run(process.env.FEEDBACK_PURGE), "피드백 1년 지우기");
  // 닫지 않은 수업(계약 trainer-portal-api §9.34.2 · 지휘 10/7) — 「어제까지」 끝났는데 열린 예약을 /수업등록 채널에 하루 한 통.
  //   위 bookingOrphan 은 **닫힌** 예약만 본다 — 아예 안 닫힌 예약은 48시간 sweep 전까지 아무 데도 안 떴다(10월 기록 멈춤의 원인).
  await maybeRunDaily("unclosedLessons", unclosedLessons.ALERT_AT, runUnclosedLessonsAlert, "닫지 않은 수업 알림");
  // 개인 레슨 24시간 자동 완료(계약 §9.39 · 오너 10/18 「구현 끝나면 바로」) — 매 틱. 첫 틱이 켜진 시각을 적는다(소급 없음 §9.39.6).
  await autoComplete.tick()
    .then((r) => { if (r.studentIds?.length) Promise.resolve(gamesShort.check(r.studentIds)).catch(() => {}); })
    .catch((e) => console.error("auto_complete_tick", e?.status || "", e?.message));
  await maybeRunDaily("autoCompleteDigest", unclosedLessons.ALERT_AT, runAutoCompleteDigest, "자동 완료 원장 목록");
  // 트레이너별 판수 부족 알림(§45) — 매 틱. 입금 승인 · 오너 SQL 처럼 코드가 직후 점검을 못 거는 변화도 여기서 잡는다.
  await gamesShort.run({ label: "tick" }).catch((e) => console.error("short_tick", e?.message));
  // 현금영수증 4일 미발급(계약 §9.5 · 오너 판정 9/30) — 낮에 한 번. 신청마다 한 통 · 한 번만.
  await maybeRunDaily("cashReceiptOverdue", "09:05", runCashReceiptOverdue, "현금영수증 4일 미발급");
  // 유입 리포트(계약 §9.89 · 총무 12/8) — 디코 「📊│유입-리포트」에 어제 신청 요약 한 통 · 봇이 있을 때만(없으면 다음 틱이 채운다)
  if (botClient) await maybeRunDaily("inflowReport", inflowReport.POST_AT, runInflowReport, "유입 리포트");
  // 공개 지표(최근 30일 실측) — 자정 직후 한 번. 기동이 늦어도 그날 첫 틱이 채운다(docs/public-metrics.md).
  await maybeRunDaily("publicMetrics", "00:05", () => publicMetrics.run(), "공개 지표 계산");
  // 신청 창구(PR-2) — 제출 열림 · 닫힘이 바뀌면 한 줄(시행일 0시 확인용) · 24시간째 아무도 안 맡은 신청은 오너에게 한 번 더(오너 결정 7).
  intakeApi.logOpen();
  //   봇이 로그인한 뒤에만 — 재알림은 한 번뿐이라(reminded_at) 봇이 없을 때 돌면 보내지도 못하고 기회만 쓴다.
  if (intakeFlow && botClient) await intakeFlow.remind().catch((e) => console.error("intake_remind", e?.status || "", e?.message));
  // 상담 보드 「고민 중」 3일(계약 §9.23.12) — 매 틱 · 한 카드에 한 번(thinking_reminded_at). 위와 같은 이유로 봇이 있을 때만.
  if (botClient) await consultBoard.remindThinking().catch((e) => console.error("consult_thinking", e?.status || "", e?.message));
  // 담당이 빈 입금(§9.90) — 매 틱. 없으면 읽기 한 번으로 끝난다. 봇이 있을 때만(없으면 보내지도 못한다).
  if (botClient) await trainerPick.tick().catch((e) => console.error("trainer_pick", e?.status || e?.message));
  // 직강 시간권에서 원장이 알아야 할 일(출석에서 다 못 뺌 · 환불했는데 잡힌 예약) — 매 틱. 없으면 부르기 한 번으로 끝난다.
  if (botClient) await passNotices.tick().catch((e) => console.error("pass_notices", e?.status || e?.message));
  // 오너 승인 카드 다시 띄우기(ops_state 'payreq:resend') — 매 틱. 목록이 비어 있으면 읽기 한 번으로 끝난다.
  await runPayreqResend().catch((e) => console.error("payreq_resend", e?.message));
  // 통장 입금알림(bank_alerts) 48시간 무수신 Dead-Man's Switch(Item #680) — 매 틱. 같은 끊김엔 24h 에 한 번.
  await runBankAlertSilence().catch((e) => console.error("bank_alert_silence", e?.message));
  // 통장 알림 폰 신호(docs/bank-alerts.md §14) — 매 틱 · 12시간 없으면 원장 DM(24시간에 한 번) · 다시 오면 한 번. 봇이 있을 때만
  if (botClient) await bankPhone.tick().catch((e) => console.error("bank_phone", e?.message));
  // 분류 못 한 통장 알림 하루 한 줄(주문함 12/24) — 매 틱 · 21시가 지난 첫 틱에 건수만. 0건이면 침묵.
  if (botClient && bankChannel) await bankChannel.digest().catch((e) => console.error("bank_unclassified", e?.status || "", e?.message));
  // 주간 보류 DM(계약 §9.17 · 오너 확정 9/30) — 월요일 10:00 KST 에 한 번. 날짜 키라 월요일마다 새로 돈다.
  if (new Date(Date.now() + 9 * 3600 * 1000).getUTCDay() === 1)
    await maybeRunDaily("holdDigest", "10:00", runHoldDigest, "주간 보류 DM");
}

// ── 통장 입금알림 48시간 무수신 감시(bank-alerts.cjs · Item #680) — 「💰│입금알림」 한 줄 · 멘션 없음 · 같은 끊김엔 24h 에 한 번 ──
async function runBankAlertSilence() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  await bankAlerts.checkBankAlertSilence({
    sbSelect,
    opsGet: opsStateGetStrict,
    opsSet: opsStateSetStrict,
    env: () => process.env,
    isConfigured: () => String(process.env.BANK_ALERT_SECRET || "").length >= bankAlerts.MIN_SECRET,
    notify: (msg) => (bankChannel ? bankChannel.post(msg) : false),
  });
}

// ── 유입 리포트(계약 §9.89) — 숫자만 · 사람 정보 없음. 실패는 throw → maybeRunDaily 가 한 번 더 · 두 번째면 오너 DM
const inflowReport = require("./inflow-report.cjs");
async function runInflowReport() {
  const r = await inflowReport.run({
    sbSelect,
    post: async (channelId, text) => {
      if (!botClient) throw new Error("bot_offline");
      const ch = await botClient.channels.fetch(String(channelId));
      await ch.send({ content: text, allowedMentions: { parse: [] } });
    },
  });
  console.log(`[inflowReport] ${r.day} 어제 ${r.yesterday}건 · 7일 ${r.week}건 게시`);
}
// ── 주간 보류 DM — 트레이너(원장 포함)마다 지난 7일 안에 보류로 넘어간 내 수강생을 한 통에(없으면 안 보낸다) ──
//   판정은 트레이너 앱 목록과 같은 함수(trainer-portal holdDigestFor · games-view listState)다. 테스트 계정은 뺀다.
//   이름은 DM 본문에만 — 로그에는 건수만 남긴다.
async function runHoldDigest() {
  const staff = (await sbSelect("staff", "select=id,name,role,active,discord_id&discord_id=not.is.null"))
    .filter((t) => (t.active !== false || closedTrainers.isClosedId(t.id)) && (t.role === "trainer" || t.role === "owner"));
  let sent = 0, none = 0, failed = 0;
  const byTo = new Map();                                        // 받는 사람(§9.90.6) — 원장이 대신 받는 몫은 원장 것과 한 통에
  for (const t of staff) {
    let rows = [];
    try { rows = await trainerPortal.holdDigestFor(t); }
    catch (e) { failed++; console.error("hold_digest", t.id, e?.message); continue; }
    const to = closedTrainers.noticeTo(t);
    if (!rows.length || !to) { none++; continue; }
    byTo.set(to, [...(byTo.get(to) || []), ...rows.filter((r) => !(byTo.get(to) || []).some((x) => x.name === r.name && x.lastLessonOn === r.lastLessonOn))]);
  }
  for (const [to, rows] of byTo) if (await discordDM(to, holdDigestText(rows))) sent++; else failed++;
  console.log(`[holdDigest] 보냄 ${sent} · 대상 없음 ${none} · 실패 ${failed}`);
  if (failed && !sent) throw new Error(`hold_digest_failed:${failed}`);   // 전부 실패면 maybeRunDaily 가 한 번 더 · 두 번째면 오너 DM
}
function holdDigestText(rows) {
  const last = (ymd) => (ymd ? `마지막 수업 ${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}` : "아직 수업 없음");
  return `이번 주 보류로 넘어간 수강생 ${rows.length}명이야\n`
    + rows.map((r) => `· ${r.name} (${last(r.lastLessonOn)})`).join("\n")
    + "\n14일 넘게 수업도 예약도 없어서 앱 목록 「보류」 탭으로 옮겼어. 수업이나 예약이 생기면 「진행 중」으로 알아서 돌아와";
}
if (T2_ENABLED || DIRECT_STATUS_ENABLED) {
  setInterval(() => { cronTick().catch((e) => console.error("cron_tick", e?.message)); }, 10 * 60 * 1000);   // 10분 틱
  cronTick().catch((e) => console.error("cron_tick_boot", e?.message));   // 기동 시 1회(재배포 캐치업 + Phase B 배포후 smoke 지점)
  console.log(`[cron] 활성 — T2:${T2_ENABLED ? "on" : "off"} · directStatus:${DIRECT_STATUS_ENABLED ? "on" : "off"} (10분 틱)`);
} else {
  console.log("[cron] 비활성 (T2_CRON=1 / DIRECT_STATUS=1 로 옵트인)");
}

if (!process.env.MRI_OWNER_ID) closedTrainers.noticeMiss("원장에게 가는 글 전부", closedTrainers.NO_OWNER);   // 비어 있으면 뜰 때 한 줄
app.listen(PORT, () => console.log(`listening on ${PORT} · node ${process.version}`));   // 런타임 판본 확인(engines 22.x · 되돌리면 v18 로 찍힌다)

// 스키마 자기점검 — 기동 1회. 봇 로그인(ownerDM용) 여유를 두고 실행.
setTimeout(() => {
  runSchemaCheck({ label: "boot" }).catch((e) => console.error("schema_check", e?.message));
}, 12000);

// 선택 컬럼 프로브 — 기동 직후 1회. 정산 산식이 이 결과를 플래그로 참조한다.
// 자기점검(12초 지연)과 달리 DM을 보내지 않으므로 봇 로그인을 기다릴 필요가 없다.
probeOptionalSchema().catch((e) => console.error("schema_optional_probe", e?.message));
