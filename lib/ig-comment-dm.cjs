"use strict";
// ═══════════════ Meta 공식 Instagram 댓글→팔로우 확인→개인 DM + 3분기 트리아지 Webhook (Item #724 v2) ═══════════════
//   GET  /api/webhooks/instagram        — Meta Webhook 구독 검증 (IG_WEBHOOK_VERIFY_TOKEN 상수시간 비교)
//   POST /api/webhooks/instagram        — 원본 바이트 X-Hub-Signature-256 검증 + 6키워드(VIP 우회 포함) + 3분기 처방전
//   GET  /api/webhooks/instagram/status — 오너/관리자 읽기전용 상태·카운터·최근 20건 링버퍼
//
//   안전 원칙:
//     1) 기본 잠금(Dry-Run): IG_DM_AUTOMATION_ENABLED === "true" 일 때만 Meta Graph API 외부 호출 수행.
//        미설정 또는 "false" 일 때는 외부 HTTP 호출 0건, 정제된 시뮬레이션 로그·카운터만 기록.
//     2) Fail-Closed 검증: IG_WEBHOOK_VERIFY_TOKEN / IG_APP_SECRET 미설정 시 503 not_configured,
//        토큰/서명 불일치 시 403 반환(비즈니스 로직 0회 실행).
//     3) 원본 바이트 서명 검증: req.rawBody 또는 Buffer req.body 로 HMAC-SHA256 을 검증한 뒤에만 JSON 파싱.
//     4) 무DDL 중복 차단: comment:<commentId> (30일) + user:<fromId>:<slug> (24시간) 메모리 + ops_state 영속.
//     5) 시크릿·PII 노출 0건: 토큰·시크릿·전화번호·이메일·실명은 응답·로그·링버퍼 어디에도 기록하지 않는다.
//     6) 사용자 문구 규칙: 모든 공개 답글·DM·버튼 제목에 가운뎃점(·) 0건, 단독 leveltest 문구에 "무료" 0건.
// ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const crypto = require("node:crypto");

const ENDPOINT = "/api/webhooks/instagram";
const STATUS_ENDPOINT = "/api/webhooks/instagram/status";
const STATE_KEY = "ig_comment_dm:seen";
const GRAPH_API_ORIGIN = "https://graph.instagram.com";
const GRAPH_API_VERSION = "v21.0";
const POSTBACK_PREFIX = "POSTBACK_VERIFY_FOLLOW:";

const RECENT_MAX = 20;
const COMMENT_DEDUPE_TTL_MS = 30 * 86400_000; // 30일
const USER_SLUG_DEDUPE_TTL_MS = 24 * 3600_000; // 24시간
const MAX_SEEN_MEMORY = 5000;
const MAX_SEEN_DB = 500;
const GRAPH_TIMEOUT_MS = 6000;

const SAFE_IG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_CHALLENGE_RE = /^[A-Za-z0-9._~+-]{0,256}$/;
const SIG_HEADER_RE = /^sha256=[0-9a-f]{64}$/i;
const EMAIL_TOKEN_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}$/;

// ═══════════════ 사용자 노출 문구 정본 (가운뎃점 0건 · 단독 leveltest "무료" 0건) ═══════════════

// 일반 키워드 4종 츤데레 유비서 공개 대댓글 (랜덤 1종 선택 · 가운뎃점 0건)
const PUBLIC_REPLY_VARIANTS = Object.freeze([
  "DM 보냈어! 안 열어보면 오늘도 자기장 밖에서 눕는다 👀",
  "처방전 DM 발송 완료! 팔로우 안 돼 있으면 문 안 열려 😏",
  "DM 확인해 봐, 10초 만에 배그 약점 딱 찍어줄게 🎯",
  "보냈어! 이거 보고도 0킬 광탈하면 진짜 레벨테스트 와야 됨 🔥",
]);

// VIP 파트너 키워드 전용 비즈니스 공개 대댓글 (가운뎃점 0건)
const VIP_PUBLIC_REPLY = "DM으로 공식 파트너 안내 보내드렸습니다! 편하게 확인해 주세요.";

const FOLLOW_CHECK_BUTTON_TITLE = "팔로우 완료, 링크 받기";

const STAGE1_PRIVATE_REPLY_TEXT =
  "댓글 남겨 줘서 고마워!\n"
  + "@emuri_pubg 팔로우한 뒤 아래 버튼을 눌러 주면 요청한 안내 링크를 바로 열어 줄게.";

const FOLLOW_NUDGE_TEXT =
  "먼저 @emuri_pubg 팔로우 눌러 주신 뒤, 아래 버튼을 한 번 더 눌러 주시면 바로 링크 열어 드릴게요!";

const REFERRAL_BENEFIT_LINE =
  "같이 배그하는 친구와 함께 정규 등록하면 레벨테스트(20,000원) 무료 혜택도 받을 수 있어!";

// 6대 키워드 트리거 (scan, leveltest, clan, settings, map, partner[VIP])
const KEYWORD_FLOWS = Object.freeze([
  Object.freeze({
    slug: "scan",
    keywords: Object.freeze(["진단", "자가진단", "mri"]),
    vipBypassFollowGate: false,
    ctaTitle: "30초 배그 MRI 자가진단 시작하기",
    url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=scan",
    dmText:
      "안녕하세요! 이무리 배그 MRI 아카데미입니다.\n"
      + "30초 만에 내 배그 약점과 포지션을 진단해 드리는 무료 자가진단기를 준비했어요.\n"
      + "아래 버튼을 눌러 바로 시작해 보시고, 요즘 가장 답답한 고민도 눌러 보세요!",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "30초 배그 MRI 자가진단 시작하기",
        url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=scan",
      }),
    ]),
  }),
  Object.freeze({
    slug: "leveltest",
    keywords: Object.freeze(["레벨테스트", "레벨", "수강", "신청", "강의"]),
    vipBypassFollowGate: false,
    ctaTitle: "1:1 레벨테스트 및 수강 신청하기",
    url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=leveltest",
    dmText:
      "안녕하세요! 이무리 배그 MRI 아카데미입니다.\n"
      + "1:1 정밀 레벨테스트(20,000원)와 정규 레슨 및 직강 수강 신청 안내를 보내드려요.\n"
      + "아래 버튼을 눌러 원하는 과정을 편하게 신청해 보시고, 현재 고민에 맞는 맞춤 처방도 받아 보세요!",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "1:1 레벨테스트 및 수강 신청하기",
        url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=leveltest",
      }),
    ]),
  }),
  Object.freeze({
    slug: "clan",
    keywords: Object.freeze(["클랜", "gmi", "가입"]),
    vipBypassFollowGate: false,
    ctaTitle: "GmI 클랜 디스코드 바로가기",
    url: "https://discord.gg/YfZD8d22wJ",
    dmText:
      "안녕하세요! GmI 클랜 가입 안내를 보내드려요.\n"
      + "현재 110명 이상 함께 뛰고 있고, 만 18세 이상 배그 500시간 이상이라면 회비 0원으로 편하게 참여하실 수 있습니다.\n"
      + "아래 버튼을 눌러 GmI 클랜 디스코드로 바로 들어오세요!",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "GmI 클랜 디스코드 바로가기",
        url: "https://discord.gg/YfZD8d22wJ",
      }),
    ]),
  }),
  Object.freeze({
    slug: "settings",
    keywords: Object.freeze(["키설정", "감도", "설정"]),
    vipBypassFollowGate: false,
    ctaTitle: "2026 최신 배그 설정 영상 보기",
    url: "https://youtu.be/cx12jXleqGw",
    secondaryUrl: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=settings",
    dmText:
      "안녕하세요! 2026 최신 배그 키설정과 감도 최적화 영상을 보내드려요.\n"
      + "내 플레이에 맞는 1:1 정밀 레벨테스트(20,000원)와 수강 신청도 아래 버튼에서 함께 확인해 보세요!",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "2026 최신 배그 설정 영상 보기",
        url: "https://youtu.be/cx12jXleqGw",
      }),
      Object.freeze({
        type: "web_url",
        title: "1:1 진단 및 수강 신청하기",
        url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=settings",
      }),
    ]),
  }),
  Object.freeze({
    slug: "map",
    keywords: Object.freeze(["지도", "지명", "미라마", "에란겔"]),
    vipBypassFollowGate: false,
    ctaTitle: "무료 배그 MRI 자가진단 받기",
    url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=map",
    dmText:
      "안녕하세요! 배그 지명과 전술 해부 풀강의(미라마 v5, 에란겔) 안내를 보내드려요.\n"
      + "먼저 30초 무료 배그 MRI 자가진단기로 내 맵 이해도와 포지션 약점부터 바로 확인해 보세요!",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "무료 배그 MRI 자가진단 받기",
        url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=map",
      }),
    ]),
  }),
  Object.freeze({
    slug: "partner",
    keywords: Object.freeze(["협업", "협찬", "파트너", "문의"]),
    vipBypassFollowGate: true,
    ctaTitle: "공식 파트너 미디어킷 보기",
    url: "https://mriacademy.gg/partner?utm_source=instagram&utm_medium=dm",
    contactEmail: "shlee9498@gmail.com",
    dmText:
      "안녕하세요, 배그 MRI 아카데미 이무리 팀입니다.\n"
      + "협업 및 파트너십 문의 감사드립니다.\n"
      + "아래 버튼에서 공식 파트너 미디어킷을 바로 확인하실 수 있으며, 상세 제안서는 shlee9498@gmail.com 으로 보내주시면 빠르게 회신드리겠습니다.",
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "공식 파트너 미디어킷 보기",
        url: "https://mriacademy.gg/partner?utm_source=instagram&utm_medium=dm",
      }),
    ]),
  }),
]);

const FLOW_BY_SLUG = Object.freeze(
  Object.fromEntries(KEYWORD_FLOWS.map((flow) => [flow.slug, flow])),
);

// 명시적 VIP 키워드는 다른 키워드와 함께 적혀도 우선 매칭 ("MRI 협업" -> partner, "레벨테스트 문의" -> leveltest)
const EXPLICIT_VIP_KEYWORDS = Object.freeze(["협업", "협찬", "파트너"]);

// Stage 2 통과 후 1-Tap 3분기 트리아지 Quick Replies (가운뎃점 0건 · 각 20자 이내)
const TRIAGE_FLOWS = Object.freeze([
  Object.freeze({
    payload: "TRIAGE_AIM",
    title: "초반 교전, 에임이 답답해",
    dmText:
      "초반 교전에서 계속 진다면 감도랑 초탄 세팅부터 뜯어고쳐야 해!\n"
      + "30초 무료 배그 MRI 자가진단으로 에임 약점 먼저 찍고, 2026 최신 배그 설정 영상으로 감도부터 바로 맞춰 봐.\n"
      + "혼자 안 잡히면 1:1 정밀 레벨테스트(20,000원)에서 바로 교정해 줄게!\n\n"
      + REFERRAL_BENEFIT_LINE,
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "30초 배그 MRI 자가진단",
        url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=triage_aim",
      }),
      Object.freeze({
        type: "web_url",
        title: "2026 최신 배그 설정 영상",
        url: "https://youtu.be/cx12jXleqGw",
      }),
      Object.freeze({
        type: "web_url",
        title: "1:1 레벨테스트 신청(2만원)",
        url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=triage_aim",
      }),
    ]),
  }),
  Object.freeze({
    payload: "TRIAGE_MACRO",
    title: "중후반 자리, 자기장이 꼬여",
    dmText:
      "중후반마다 자기장에 쫓기다 눕는다면 회전각이랑 자리 잡는 타이밍이 늦은 거야!\n"
      + "30초 무료 배그 MRI 자가진단으로 운영 약점부터 확인하고, 2만뷰 돌파한 회전각 핵심 영상 꼭 봐.\n"
      + "실전 리플레이 기준 1:1 정밀 레벨테스트(20,000원)로 자기장 운영 감각을 한 번에 잡아 줄게!\n\n"
      + REFERRAL_BENEFIT_LINE,
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "30초 배그 MRI 자가진단",
        url: "https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=triage_macro",
      }),
      Object.freeze({
        type: "web_url",
        title: "2만뷰 회전각 핵심 영상",
        url: "https://youtu.be/lPeFwhOlN6M",
      }),
      Object.freeze({
        type: "web_url",
        title: "1:1 레벨테스트 신청(2만원)",
        url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=triage_macro",
      }),
    ]),
  }),
  Object.freeze({
    payload: "TRIAGE_SQUAD",
    title: "같이 뛸 클랜, 스쿼드 필요해",
    dmText:
      "솔큐로 스트레스받지 말고 호흡 맞는 스쿼드랑 제대로 뛰어 봐!\n"
      + "110명 이상 활동 중인 GmI 클랜에서 G드컵과 5v5 내전까지 회비 0원으로 함께할 수 있어.\n"
      + "실력까지 빠르게 끌어올리고 싶다면 1:1 정밀 레벨테스트(20,000원)도 같이 확인해 봐!\n\n"
      + REFERRAL_BENEFIT_LINE,
    buttons: Object.freeze([
      Object.freeze({
        type: "web_url",
        title: "GmI 클랜 디스코드 바로가기",
        url: "https://discord.gg/YfZD8d22wJ",
      }),
      Object.freeze({
        type: "web_url",
        title: "1:1 레벨테스트 신청(2만원)",
        url: "https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=triage_squad",
      }),
    ]),
  }),
]);

const TRIAGE_BY_PAYLOAD = Object.freeze(
  Object.fromEntries(TRIAGE_FLOWS.map((t) => [t.payload, t])),
);

const TRIAGE_QUICK_REPLIES = Object.freeze(
  TRIAGE_FLOWS.map((t) => Object.freeze({
    content_type: "text",
    title: t.title,
    payload: t.payload,
  })),
);

// ═══════════════ 순수 유틸 · 보안 검증 · 키워드 매칭 ═══════════════

const str = (v) => (v == null ? "" : String(v));

function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v);
}

// 길이 누출 방지를 위해 동일 길이 패딩 버퍼끼리 상수시간 timingSafeEqual 비교
function timingSafeMatch(given, expected) {
  const a = Buffer.from(str(given), "utf8");
  const b = Buffer.from(str(expected), "utf8");
  if (!a.length || !b.length) return false;
  const len = Math.max(a.length, b.length);
  const padA = Buffer.alloc(len);
  const padB = Buffer.alloc(len);
  a.copy(padA);
  b.copy(padB);
  const bytesEqual = crypto.timingSafeEqual(padA, padB);
  return bytesEqual && a.length === b.length;
}

function computeSignature(rawBuf, appSecret) {
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(str(rawBuf), "utf8");
  return "sha256=" + crypto.createHmac("sha256", str(appSecret)).update(buf).digest("hex");
}

function verifySignature(rawBuf, signatureHeader, appSecret) {
  const secret = str(appSecret).trim();
  const header = str(signatureHeader).trim();
  if (!secret || !header || !SIG_HEADER_RE.test(header)) return false;
  if (!Buffer.isBuffer(rawBuf)) return false;
  const expected = computeSignature(rawBuf, secret);
  return timingSafeMatch(header.toLowerCase(), expected);
}

function extractRawBodyBuffer(req) {
  if (!req) return null;
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.rawBody === "string") return Buffer.from(req.rawBody, "utf8");
  if (typeof req.body === "string") return Buffer.from(req.body, "utf8");
  return null;
}

function sanitizeIgId(value) {
  const s = str(value).trim();
  return SAFE_IG_ID_RE.test(s) ? s : null;
}

function maskPII(input) {
  const s = str(input).slice(0, 1000);
  if (!s) return "";
  return s
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\s/(),;:"'<>]+/g, (tok) => (EMAIL_TOKEN_RE.test(tok) ? "[email]" : tok))
    .replace(/(?<!\d)(?:\+?82[- .]?0?1[016789]|01[016789])[- .]?\d{3,4}[- .]?\d{4}(?!\d)/g, "[phone]")
    .replace(/(?<!\d)(?:02|0[3-7]\d)[- .]\d{3,4}[- .]\d{4}(?!\d)/g, "[phone]")
    .trim();
}

function normalizeCommentText(text) {
  return str(text).slice(0, 1000).toLowerCase().replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
}

function matchKeywordFlow(text) {
  const norm = normalizeCommentText(text);
  if (!norm) return null;
  for (const vipKw of EXPLICIT_VIP_KEYWORDS) {
    if (norm.includes(vipKw)) return FLOW_BY_SLUG.partner;
  }
  for (const flow of KEYWORD_FLOWS) {
    for (const kw of flow.keywords) {
      if (norm.includes(kw)) return flow;
    }
  }
  return null;
}

function parseVerifyFollowPayload(payload) {
  const s = str(payload).trim();
  if (!s.startsWith(POSTBACK_PREFIX)) return null;
  const slug = s.slice(POSTBACK_PREFIX.length).trim().toLowerCase();
  return FLOW_BY_SLUG[slug] || null;
}

function parseTriagePayload(payload) {
  const s = str(payload).trim().toUpperCase();
  return TRIAGE_BY_PAYLOAD[s] || null;
}

function pickPublicReply(flowOrRandom, maybeRandom) {
  const isFlow = isPlainObject(flowOrRandom);
  const flow = isFlow ? flowOrRandom : null;
  const randomFn = isFlow
    ? (typeof maybeRandom === "function" ? maybeRandom : Math.random)
    : (typeof flowOrRandom === "function" ? flowOrRandom : Math.random);

  if (flow && flow.vipBypassFollowGate) return VIP_PUBLIC_REPLY;

  const r = Number(randomFn());
  const clamped = Number.isFinite(r) ? Math.min(0.999999, Math.max(0, r)) : 0;
  const idx = Math.floor(clamped * PUBLIC_REPLY_VARIANTS.length);
  return PUBLIC_REPLY_VARIANTS[idx] || PUBLIC_REPLY_VARIANTS[0];
}

function buildStage1PrivateReplyBody(commentId, slug) {
  return {
    recipient: { comment_id: commentId },
    message: {
      text: STAGE1_PRIVATE_REPLY_TEXT,
      quick_replies: [
        {
          content_type: "text",
          title: FOLLOW_CHECK_BUTTON_TITLE,
          payload: `${POSTBACK_PREFIX}${slug}`,
        },
      ],
    },
  };
}

function buildVipPrivateReplyBody(commentId, flow) {
  return {
    recipient: { comment_id: commentId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: flow.dmText,
          buttons: flow.buttons.map((b) => ({ type: b.type, url: b.url, title: b.title })),
        },
      },
    },
  };
}

function buildStage2CtaBody(senderId, flow) {
  const message = {
    attachment: {
      type: "template",
      payload: {
        template_type: "button",
        text: flow.dmText,
        buttons: flow.buttons.map((b) => ({ type: b.type, url: b.url, title: b.title })),
      },
    },
  };
  if (!flow.vipBypassFollowGate) {
    message.quick_replies = TRIAGE_QUICK_REPLIES.map((q) => ({
      content_type: q.content_type,
      title: q.title,
      payload: q.payload,
    }));
  }
  return {
    recipient: { id: senderId },
    message,
  };
}

function buildStage2NudgeBody(senderId, slug) {
  return {
    recipient: { id: senderId },
    message: {
      text: FOLLOW_NUDGE_TEXT,
      quick_replies: [
        {
          content_type: "text",
          title: FOLLOW_CHECK_BUTTON_TITLE,
          payload: `${POSTBACK_PREFIX}${slug}`,
        },
      ],
    },
  };
}

function buildStage3TriageBody(senderId, triage) {
  return {
    recipient: { id: senderId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: triage.dmText,
          buttons: triage.buttons.map((b) => ({ type: b.type, url: b.url, title: b.title })),
        },
      },
    },
  };
}

function buildGraphUrl(pathname, searchParams) {
  const url = new URL(`/${GRAPH_API_VERSION}${pathname}`, GRAPH_API_ORIGIN);
  if (url.origin !== GRAPH_API_ORIGIN) throw new Error("invalid_graph_origin");
  if (searchParams) {
    for (const [k, v] of Object.entries(searchParams)) url.searchParams.set(k, v);
  }
  return url.toString();
}

function ttlForSeenKey(key) {
  return str(key).startsWith("user:") ? USER_SLUG_DEDUPE_TTL_MS : COMMENT_DEDUPE_TTL_MS;
}

function isAutomationEnabled(env) {
  return str(env && env.IG_DM_AUTOMATION_ENABLED).trim().toLowerCase() === "true";
}

// ═══════════════ 웹훅 엔진 팩토리 ═══════════════

function createIgCommentDm(deps = {}) {
  const envOf = typeof deps.env === "function" ? deps.env : () => process.env;
  const nowOf = typeof deps.now === "function" ? deps.now : () => Date.now();
  const randomOf = typeof deps.random === "function" ? deps.random : () => Math.random();
  const log = deps.log || console;
  const fetchFn = typeof deps.fetch === "function"
    ? deps.fetch
    : (...args) => globalThis.fetch(...args);
  const isDbReady = typeof deps.isDbReady === "function" ? deps.isDbReady : () => false;
  const stateGet = typeof deps.stateGet === "function" ? deps.stateGet : null;
  const stateSet = typeof deps.stateSet === "function" ? deps.stateSet : null;
  const getUser = typeof deps.getUser === "function" ? deps.getUser : null;
  const reqOwner = typeof deps.reqOwner === "function" ? deps.reqOwner : null;
  const ownerKeyOf = typeof deps.ownerKey === "function"
    ? deps.ownerKey
    : () => str((envOf() || {}).OWNER_API_KEY || "");

  const seenMemory = new Map(); // key -> epochMs
  const recent = []; // 최근 20건 링버퍼 (최신순, 시크릿·PII 0건)
  let dbHydrated = false;
  let persistChain = Promise.resolve();

  const counters = {
    webhooksReceived: 0,
    invalidSignatures: 0,
    commentsMatched: 0,
    commentsIgnored: 0,
    duplicatesSkipped: 0,
    stage1DryRun: 0,
    stage1Sent: 0,
    vipBypassDryRun: 0,
    vipBypassSent: 0,
    stage2FollowVerified: 0,
    stage2FollowNudged: 0,
    stage2DryRun: 0,
    stage3TriageSent: 0,
    stage3DryRun: 0,
    apiErrors: 0,
  };

  function pushRecent(entry) {
    recent.unshift(entry);
    if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
  }

  function pruneSeenMemory(nowMs) {
    for (const [k, ts] of seenMemory.entries()) {
      if (nowMs - ts > ttlForSeenKey(k)) seenMemory.delete(k);
    }
    while (seenMemory.size > MAX_SEEN_MEMORY) {
      const oldest = seenMemory.keys().next().value;
      if (oldest === undefined) break;
      seenMemory.delete(oldest);
    }
  }

  async function hydrateSeenFromDb(nowMs) {
    if (dbHydrated || !stateGet || !isDbReady()) return;
    dbHydrated = true;
    try {
      const val = await stateGet(STATE_KEY);
      const map = val && isPlainObject(val.seen) ? val.seen : null;
      if (!map) return;
      for (const [k, v] of Object.entries(map)) {
        const ts = typeof v === "number" ? v : Date.parse(str(v));
        if (Number.isFinite(ts) && nowMs - ts <= ttlForSeenKey(k) && !seenMemory.has(k)) {
          seenMemory.set(k, ts);
        }
      }
      pruneSeenMemory(nowMs);
    } catch (e) {
      dbHydrated = false;
      log.warn?.("[ig-comment-dm] seen_state_read_failed", e?.status || e?.message || "error");
    }
  }

  function schedulePersistSeen(nowMs) {
    if (!stateSet || !isDbReady()) return;
    persistChain = persistChain.then(async () => {
      try {
        pruneSeenMemory(nowMs);
        const entries = [...seenMemory.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, MAX_SEEN_DB);
        const seenObj = {};
        for (const [k, ts] of entries) seenObj[k] = ts;
        await stateSet(STATE_KEY, { seen: seenObj, updatedAt: new Date(nowMs).toISOString() });
      } catch (e) {
        log.warn?.("[ig-comment-dm] seen_state_write_failed", e?.status || e?.message || "error");
      }
    });
  }

  function isKeySeen(key, nowMs) {
    if (!key || !seenMemory.has(key)) return false;
    const ts = seenMemory.get(key);
    if (nowMs - ts > ttlForSeenKey(key)) {
      seenMemory.delete(key);
      return false;
    }
    return true;
  }

  async function graphRequest(method, url, accessToken, bodyObj) {
    const opts = {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(bodyObj ? { "Content-Type": "application/json" } : {}),
      },
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {}),
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      opts.signal = AbortSignal.timeout(GRAPH_TIMEOUT_MS);
    }
    const r = await fetchFn(url, opts);
    if (!r || r.ok === false) {
      const err = new Error(`graph_http_${r ? r.status : "unknown"}`);
      err.status = r ? r.status : 0;
      throw err;
    }
    if (typeof r.json === "function") {
      try { return await r.json(); }
      catch (_) { return {}; }
    }
    return {};
  }

  // groble-webhook.cjs 와 동일한 오너 인증 가드 (x-admin-key=OWNER_API_KEY 또는 오너 JWT)
  function requireOwner(req, res, next) {
    const raw = typeof req.headers?.["x-admin-key"] === "string" ? req.headers["x-admin-key"].trim() : "";
    if (raw) {
      const expected = str(ownerKeyOf()).trim();
      if (!expected || !timingSafeMatch(raw, expected)) {
        return res.status(403).json({ ok: false, error: { code: "owner_only" } });
      }
      req.jarvisActor = { via: "key", discordId: null };
    } else {
      if (!getUser || !getUser(req)) {
        return res.status(401).json({ ok: false, error: { code: "login_required" } });
      }
      const who = reqOwner ? reqOwner(req) : null;
      if (!who) {
        return res.status(403).json({ ok: false, error: { code: "owner_only" } });
      }
      req.jarvisActor = { via: "jwt", discordId: String(who.id) };
    }
    next();
  }

  // ── GET /api/webhooks/instagram (Meta Webhook 구독 검증) ──
  function handleVerify(req, res) {
    const env = envOf() || {};
    const expectedToken = str(env.IG_WEBHOOK_VERIFY_TOKEN).trim();
    if (!expectedToken) {
      return res.status(503).json({ ok: false, error: "not_configured" });
    }
    const mode = str(req.query?.["hub.mode"]).trim();
    const token = str(req.query?.["hub.verify_token"]).trim();
    const challenge = str(req.query?.["hub.challenge"]);

    if (mode !== "subscribe" || !timingSafeMatch(token, expectedToken)) {
      return res.status(403).json({ ok: false, error: "forbidden" });
    }
    if (!SAFE_CHALLENGE_RE.test(challenge)) {
      return res.status(400).json({ ok: false, error: "invalid_challenge" });
    }
    if (typeof res.setHeader === "function") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("X-Content-Type-Options", "nosniff");
    } else if (typeof res.type === "function") {
      res.type("text/plain");
    }
    res.status(200);
    if (typeof res.send === "function") return res.send(challenge);
    return res.end(challenge);
  }

  // ── Stage 1: Comment Event 처리 (일반 5종 + VIP partner 팔로우 게이트 우회) ──
  async function processCommentChange(change, entryId, env, nowMs, enabled) {
    const val = isPlainObject(change.value) ? change.value : null;
    if (!val) return null;

    const commentId = sanitizeIgId(val.id || val.comment_id);
    const fromId = sanitizeIgId((val.from && val.from.id) || (val.sender && val.sender.id));
    const mediaId = sanitizeIgId((val.media && val.media.id) || val.media_id);
    const text = typeof val.text === "string" ? val.text : "";
    const igAccountId = sanitizeIgId(env.IG_BUSINESS_ACCOUNT_ID);

    // 자기 자신이 작성한 댓글/대댓글은 무한 루프 방지를 위해 즉시 무시
    if (fromId && ((igAccountId && fromId === igAccountId) || (entryId && fromId === entryId))) {
      counters.commentsIgnored++;
      return { stage: 1, action: "ignored_self", duplicate: false };
    }

    if (!commentId) {
      counters.commentsIgnored++;
      return { stage: 1, action: "ignored_invalid_comment", duplicate: false };
    }

    const flow = matchKeywordFlow(text);
    if (!flow) {
      counters.commentsIgnored++;
      return { stage: 1, action: "ignored_no_keyword", duplicate: false };
    }

    counters.commentsMatched++;

    // 메모리 + ops_state 2중 중복 차단
    const commentKey = `comment:${commentId}`;
    const userSlugKey = fromId ? `user:${fromId}:${flow.slug}` : null;

    pruneSeenMemory(nowMs);
    await hydrateSeenFromDb(nowMs);

    if (isKeySeen(commentKey, nowMs) || (userSlugKey && isKeySeen(userSlugKey, nowMs))) {
      counters.duplicatesSkipped++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 1,
        slug: flow.slug,
        vipBypass: flow.vipBypassFollowGate,
        action: "duplicate_skipped",
        dryRun: !enabled,
        duplicate: true,
        mediaId: mediaId || null,
      };
      pushRecent(entry);
      log.log?.(`[ig-comment-dm] stage1 duplicate slug=${flow.slug}`);
      return entry;
    }

    // 동시 재전송 차단을 위해 외부 호출 전에 선기록
    seenMemory.set(commentKey, nowMs);
    if (userSlugKey) seenMemory.set(userSlugKey, nowMs);
    schedulePersistSeen(nowMs);

    const isVip = flow.vipBypassFollowGate === true;
    const publicReplyText = pickPublicReply(flow, randomOf);
    const privateReplyBody = isVip
      ? buildVipPrivateReplyBody(commentId, flow)
      : buildStage1PrivateReplyBody(commentId, flow.slug);

    if (!enabled) {
      counters.stage1DryRun++;
      if (isVip) counters.vipBypassDryRun++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 1,
        slug: flow.slug,
        vipBypass: isVip,
        action: isVip ? "vip_bypass_dry_run" : "dry_run_simulated",
        dryRun: true,
        duplicate: false,
        mediaId: mediaId || null,
        publicReply: publicReplyText,
      };
      pushRecent(entry);
      log.log?.(`[ig-comment-dm] stage1 dry_run slug=${flow.slug} vip=${isVip}`);
      return entry;
    }

    const accessToken = str(env.IG_ACCESS_TOKEN).trim();
    const accountId = igAccountId || entryId;
    if (!accessToken || !accountId) {
      counters.apiErrors++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 1,
        slug: flow.slug,
        vipBypass: isVip,
        action: "skipped_missing_credentials",
        dryRun: false,
        duplicate: false,
        mediaId: mediaId || null,
      };
      pushRecent(entry);
      log.warn?.("[ig-comment-dm] stage1 missing_credentials");
      return entry;
    }

    let publicReplyOk = false;
    let privateReplyOk = false;
    try {
      const replyUrl = buildGraphUrl(`/${encodeURIComponent(commentId)}/replies`);
      await graphRequest("POST", replyUrl, accessToken, { message: publicReplyText });
      publicReplyOk = true;
    } catch (e) {
      counters.apiErrors++;
      log.warn?.("[ig-comment-dm] stage1 public_reply_failed", e?.status || e?.name || "error");
    }

    try {
      const msgUrl = buildGraphUrl(`/${encodeURIComponent(accountId)}/messages`);
      await graphRequest("POST", msgUrl, accessToken, privateReplyBody);
      privateReplyOk = true;
    } catch (e) {
      counters.apiErrors++;
      log.warn?.("[ig-comment-dm] stage1 private_reply_failed", e?.status || e?.name || "error");
    }

    if (publicReplyOk || privateReplyOk) {
      counters.stage1Sent++;
      if (isVip) counters.vipBypassSent++;
    }
    const entry = {
      at: new Date(nowMs).toISOString(),
      stage: 1,
      slug: flow.slug,
      vipBypass: isVip,
      action: publicReplyOk && privateReplyOk ? (isVip ? "vip_cta_sent" : "sent") : "partial_or_failed",
      dryRun: false,
      duplicate: false,
      mediaId: mediaId || null,
      publicReplyOk,
      privateReplyOk,
    };
    pushRecent(entry);
    log.log?.(`[ig-comment-dm] stage1 sent slug=${flow.slug} vip=${isVip} pub=${publicReplyOk} dm=${privateReplyOk}`);
    return entry;
  }

  // ── Stage 2 & Stage 3: Postback / Quick-Reply 팔로우 검증 · 3분기 트리아지 처방전 ──
  async function processMessagingEvent(ev, entryId, env, nowMs, enabled) {
    if (!isPlainObject(ev)) return null;
    if (ev.message && ev.message.is_echo === true) return null;

    const senderId = sanitizeIgId(ev.sender && ev.sender.id);
    const igAccountId = sanitizeIgId(env.IG_BUSINESS_ACCOUNT_ID);

    // 자기 자신이 보낸 메시지 무시
    if (senderId && ((igAccountId && senderId === igAccountId) || (entryId && senderId === entryId))) {
      return { stage: 2, action: "ignored_self" };
    }

    const rawPayload = (ev.postback && typeof ev.postback.payload === "string" && ev.postback.payload)
      || (ev.message && ev.message.quick_reply && typeof ev.message.quick_reply.payload === "string" && ev.message.quick_reply.payload)
      || "";

    if (!rawPayload) return null;

    // ── Stage 3: 1-Tap 3분기 트리아지 처방전 (TRIAGE_AIM / TRIAGE_MACRO / TRIAGE_SQUAD) ──
    const triage = parseTriagePayload(rawPayload);
    if (triage) {
      if (!senderId) return { stage: 3, action: "ignored_invalid_sender" };

      if (!enabled) {
        counters.stage3DryRun++;
        const entry = {
          at: new Date(nowMs).toISOString(),
          stage: 3,
          triage: triage.payload,
          action: "dry_run_simulated",
          dryRun: true,
        };
        pushRecent(entry);
        log.log?.(`[ig-comment-dm] stage3 dry_run triage=${triage.payload}`);
        return entry;
      }

      const accessToken = str(env.IG_ACCESS_TOKEN).trim();
      const accountId = igAccountId || entryId;
      if (!accessToken || !accountId) {
        counters.apiErrors++;
        const entry = {
          at: new Date(nowMs).toISOString(),
          stage: 3,
          triage: triage.payload,
          action: "skipped_missing_credentials",
          dryRun: false,
        };
        pushRecent(entry);
        log.warn?.("[ig-comment-dm] stage3 missing_credentials");
        return entry;
      }

      try {
        const msgUrl = buildGraphUrl(`/${encodeURIComponent(accountId)}/messages`);
        await graphRequest("POST", msgUrl, accessToken, buildStage3TriageBody(senderId, triage));
        counters.stage3TriageSent++;
        const entry = {
          at: new Date(nowMs).toISOString(),
          stage: 3,
          triage: triage.payload,
          action: "triage_sent",
          dryRun: false,
        };
        pushRecent(entry);
        log.log?.(`[ig-comment-dm] stage3 triage_sent triage=${triage.payload}`);
        return entry;
      } catch (e) {
        counters.apiErrors++;
        const entry = {
          at: new Date(nowMs).toISOString(),
          stage: 3,
          triage: triage.payload,
          action: "triage_send_failed",
          dryRun: false,
        };
        pushRecent(entry);
        log.warn?.("[ig-comment-dm] stage3 triage_send_failed", e?.status || e?.name || "error");
        return entry;
      }
    }

    // ── Stage 2: POSTBACK_VERIFY_FOLLOW:<slug> ──
    const flow = parseVerifyFollowPayload(rawPayload);
    if (!flow || !senderId) {
      return { stage: 2, action: "ignored_unknown_payload" };
    }

    if (!enabled) {
      counters.stage2DryRun++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 2,
        slug: flow.slug,
        vipBypass: flow.vipBypassFollowGate,
        action: "dry_run_simulated",
        dryRun: true,
        followed: null,
      };
      pushRecent(entry);
      log.log?.(`[ig-comment-dm] stage2 dry_run slug=${flow.slug}`);
      return entry;
    }

    const accessToken = str(env.IG_ACCESS_TOKEN).trim();
    const accountId = igAccountId || entryId;
    if (!accessToken || !accountId) {
      counters.apiErrors++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 2,
        slug: flow.slug,
        vipBypass: flow.vipBypassFollowGate,
        action: "skipped_missing_credentials",
        dryRun: false,
        followed: null,
      };
      pushRecent(entry);
      log.warn?.("[ig-comment-dm] stage2 missing_credentials");
      return entry;
    }

    // VIP(partner)는 팔로우 체크 없이 즉시 CTA 발송, 일반 키워드는 Meta 공식 팔로우 여부 조회
    let isFollowing = flow.vipBypassFollowGate === true;
    if (!isFollowing) {
      try {
        const profileUrl = buildGraphUrl(`/${encodeURIComponent(senderId)}`, {
          fields: "username,is_user_follow_business",
        });
        const profile = await graphRequest("GET", profileUrl, accessToken, null);
        isFollowing = profile && profile.is_user_follow_business === true;
      } catch (e) {
        counters.apiErrors++;
        const entry = {
          at: new Date(nowMs).toISOString(),
          stage: 2,
          slug: flow.slug,
          action: "follow_check_failed",
          dryRun: false,
          followed: null,
        };
        pushRecent(entry);
        log.warn?.("[ig-comment-dm] stage2 follow_check_failed", e?.status || e?.name || "error");
        return entry;
      }
    }

    const msgUrl = buildGraphUrl(`/${encodeURIComponent(accountId)}/messages`);
    const body = isFollowing
      ? buildStage2CtaBody(senderId, flow)
      : buildStage2NudgeBody(senderId, flow.slug);

    try {
      await graphRequest("POST", msgUrl, accessToken, body);
      if (isFollowing) counters.stage2FollowVerified++;
      else counters.stage2FollowNudged++;

      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 2,
        slug: flow.slug,
        vipBypass: flow.vipBypassFollowGate,
        action: isFollowing ? "cta_sent" : "follow_nudged",
        dryRun: false,
        followed: isFollowing,
      };
      pushRecent(entry);
      log.log?.(`[ig-comment-dm] stage2 ${entry.action} slug=${flow.slug}`);
      return entry;
    } catch (e) {
      counters.apiErrors++;
      const entry = {
        at: new Date(nowMs).toISOString(),
        stage: 2,
        slug: flow.slug,
        action: "dm_send_failed",
        dryRun: false,
        followed: isFollowing,
      };
      pushRecent(entry);
      log.warn?.("[ig-comment-dm] stage2 dm_send_failed", e?.status || e?.name || "error");
      return entry;
    }
  }

  // ── POST /api/webhooks/instagram (Meta 이벤트 수신) ──
  async function handleWebhook(req, res) {
    try {
      const env = envOf() || {};
      const appSecret = str(env.IG_APP_SECRET).trim();
      if (!appSecret) {
        return res.status(503).json({ ok: false, error: "not_configured" });
      }

      const rawBuf = extractRawBodyBuffer(req);
      const sigHeader = req.headers?.["x-hub-signature-256"];
      if (!rawBuf || !verifySignature(rawBuf, sigHeader, appSecret)) {
        counters.invalidSignatures++;
        log.warn?.("[ig-comment-dm] invalid_signature");
        return res.status(403).json({ ok: false, error: "invalid_signature" });
      }

      let payload;
      try {
        payload = JSON.parse(rawBuf.toString("utf8"));
      } catch (_) {
        return res.status(400).json({ ok: false, error: "invalid_json" });
      }

      if (!isPlainObject(payload)) {
        return res.status(400).json({ ok: false, error: "invalid_json" });
      }

      counters.webhooksReceived++;

      if (payload.object !== "instagram" || !Array.isArray(payload.entry) || payload.entry.length === 0) {
        return res.status(200).json({ ok: true, ignored: true });
      }

      const nowMs = nowOf();
      const enabled = isAutomationEnabled(env);
      const results = [];

      for (const entry of payload.entry) {
        if (!isPlainObject(entry)) continue;
        const entryId = sanitizeIgId(entry.id);

        if (Array.isArray(entry.changes)) {
          for (const change of entry.changes) {
            if (!isPlainObject(change) || change.field !== "comments") continue;
            const r = await processCommentChange(change, entryId, env, nowMs, enabled);
            if (r) results.push(r);
          }
        }

        if (Array.isArray(entry.messaging)) {
          for (const msgEv of entry.messaging) {
            const r = await processMessagingEvent(msgEv, entryId, env, nowMs, enabled);
            if (r) results.push(r);
          }
        }
      }

      return res.status(200).json({
        ok: true,
        dryRun: !enabled,
        processed: results.length,
        results,
      });
    } catch (e) {
      log.error?.("[ig-comment-dm] unexpected_error", e?.name || "error");
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  }

  // ── GET /api/webhooks/instagram/status (오너 전용 읽기전용 상태 조회) ──
  function handleStatus(req, res) {
    const env = envOf() || {};
    const enabled = isAutomationEnabled(env);
    return res.status(200).json({
      ok: true,
      enabled,
      mode: enabled ? "live" : "dry_run",
      configured: {
        appSecret: Boolean(str(env.IG_APP_SECRET).trim()),
        verifyToken: Boolean(str(env.IG_WEBHOOK_VERIFY_TOKEN).trim()),
        accessToken: Boolean(str(env.IG_ACCESS_TOKEN).trim()),
        igAccountId: Boolean(str(env.IG_BUSINESS_ACCOUNT_ID).trim()),
      },
      counters: { ...counters },
      recent: recent.slice(),
    });
  }

  function mount(app, { limit } = {}) {
    const mkLimit = typeof limit === "function" ? limit : () => (_q, _s, next) => next();
    const verifyLimiter = mkLimit("igWebhookVerify", 60, 60_000, (res) => res.status(429).json({ ok: false, error: "rate_limited" }));
    const postLimiter = mkLimit("igWebhookPost", 120, 60_000, (res) => res.status(429).json({ ok: false, error: "rate_limited" }));
    const statusLimiter = mkLimit("igWebhookStatus", 60, 60_000, (res) => res.status(429).json({ ok: false, error: "rate_limited" }));

    app.get(ENDPOINT, verifyLimiter, handleVerify);
    app.post(ENDPOINT, postLimiter, handleWebhook);
    app.get(STATUS_ENDPOINT, statusLimiter, requireOwner, handleStatus);
  }

  return {
    handleVerify,
    handleWebhook,
    handleStatus,
    requireOwner,
    mount,
    getCounters: () => ({ ...counters }),
    getRecent: () => recent.slice(),
    _flushPersist: () => persistChain,
  };
}

function mountIgCommentDm(app, deps = {}) {
  const instance = createIgCommentDm(deps);
  instance.mount(app, { limit: deps.limit });
  return instance;
}

module.exports = {
  ENDPOINT,
  STATUS_ENDPOINT,
  STATE_KEY,
  GRAPH_API_ORIGIN,
  GRAPH_API_VERSION,
  POSTBACK_PREFIX,
  RECENT_MAX,
  COMMENT_DEDUPE_TTL_MS,
  USER_SLUG_DEDUPE_TTL_MS,
  PUBLIC_REPLY_VARIANTS,
  VIP_PUBLIC_REPLY,
  FOLLOW_CHECK_BUTTON_TITLE,
  STAGE1_PRIVATE_REPLY_TEXT,
  FOLLOW_NUDGE_TEXT,
  REFERRAL_BENEFIT_LINE,
  KEYWORD_FLOWS,
  FLOW_BY_SLUG,
  TRIAGE_FLOWS,
  TRIAGE_BY_PAYLOAD,
  TRIAGE_QUICK_REPLIES,
  timingSafeMatch,
  computeSignature,
  verifySignature,
  extractRawBodyBuffer,
  sanitizeIgId,
  maskPII,
  normalizeCommentText,
  matchKeywordFlow,
  parseVerifyFollowPayload,
  parseTriagePayload,
  pickPublicReply,
  buildStage1PrivateReplyBody,
  buildVipPrivateReplyBody,
  buildStage2CtaBody,
  buildStage2NudgeBody,
  buildStage3TriageBody,
  buildGraphUrl,
  isAutomationEnabled,
  createIgCommentDm,
  mountIgCommentDm,
};
