"use strict";
// ═══════════════ 통장 입출금 알림 받기 — 참고 장부 (docs/bank-alerts.md · 지휘 10/7 주문 · 킬내기 통장 · 소관 GmI · MRIacademy 대행) ═══════════════
// 오너 폰(안드로이드)에 뜨는 은행 입출금 알림을 알림 전달 앱(MacroDroid 등)이 이 주소로 넘긴다. 서버는 받아서 쌓고, toss 통장 입금은 열린 신청과 짝 후보를 찾아 오너에게 DM 한 통(bank-match.cjs · 계약 §9.45).
// ⚠️ 정본은 통장 거래내역이다. 이 표를 보고 돈 · 판수 · 신청 상태(참가비 확인 포함)를 자동으로 바꾸지 않는다.
//    payments · 정산 · 잠금월과 잇지 않는다(외래 키 · 호출 · 공용 함수 없음).
// 저장: bank_alerts(§88) — 뽑은 값(입금 · 출금 · 금액 · 잔액 · 시각) · 입금자 이름(입금 줄만 · 20자) · 계좌 모양을 가린 원문(raw_masked · 10/28 지휘).
//   계좌 번호는 어디에도 남기지 않는다. 다 못 읽은 알림은 글자 모양(숫자 → 9 · 이름 → 가)만 남겨 읽는 규칙을 고칠 때 쓴다.
// 같은 알림이 두 번 와도 한 줄 — 서버가 「통장 이름표 + 알림 글」로 만든 중복 키(sha256)에 유일 색인(앱이 한 번 더 보내도 한 줄).
// 비밀 값: env BANK_ALERT_SECRET(Railway · 값은 오너가 넣는다 · 24자 미만이면 없는 것으로 본다). 없으면 이 주소는 닫혀 있다(503).
const crypto = require("crypto");

// 통장 이름표 — 보증금 통장이 생기면 여기 한 줄 더한다(계좌 번호는 적지 않는다 · 폰 쪽 매크로가 통장마다 이름표를 붙여 보낸다)
//   toss = MRI 아카데미 입금 받는 토스뱅크 통장(계약 §9.45 · 지휘 10/28) — 입금은 열린 신청과 짝을 찾아 오너 DM(bank-match.cjs)
const ACCOUNTS = Object.freeze({ sabi: "사비 방지턱 통장", toss: "토스뱅크 통장", ibk: "개인 IBK 통장" });   // ibk = 주문함 11/27 「입금알림 연동」(쌓기 · 채널 한 줄만)
const MATCH_ACCOUNTS = Object.freeze(["toss"]);   // 짝 찾기 · 오너 DM 을 하는 통장(킬내기 sabi 는 쌓기만)
// 사업자계좌 분리(Item 687) — 폰 매크로가 토스뱅크 알림을 모두 account=toss 로 보내도, 글에 「→ 내 … 통장」 도착 통장이 사업자 통장이 아니면
//   개인 통장(toss_personal)으로 · KB 알림이면 kb 로 이름표를 바꿔 저장한다. 바뀐 줄은 짝 찾기 · 결제 대사에 들어가지 않는다(쌓기 · 채널 한 줄만).
//   사업자 통장 표시 낱말은 env BANK_BUSINESS_HINT(쉼표 구분 · 기본 「개인사업자」) — 계좌 번호는 쓰지 않는다.
const SCOPED_ACCOUNTS = Object.freeze({ toss_personal: "개인 토스뱅크 통장", kb: "KB 통장" });
const KB_WORD = /\[KB\]|KB국민|국민은행|스타뱅킹/;
const DEST_RE = /(?:→|->|=>|➔|➜|▶)\s*(내\s[^\n]{0,40}?통장)/;
const DEST_SRC_RE = /(내\s[^\n]{0,40}?통장)\s*(?:→|->|=>|➔|➜|▶)/;
function businessHints(env) {
  const raw = str(env && env.BANK_BUSINESS_HINT).trim();
  const list = (raw ? raw.split(",") : ["개인사업자"]).map((x) => x.trim()).filter(Boolean);
  return list.length ? list : ["개인사업자"];
}
// 받은 이름표 + 알림 글 → 저장 이름표. toss 가 아니면 그대로 · 판단할 단서가 없으면 그대로(종전 동작)
function scopeAccount(account, rawText, env = process.env) {
  if (account !== "toss") return account;
  const text = normText(rawText);
  if (KB_WORD.test(text)) return "kb";
  const m = DEST_RE.exec(text) || DEST_SRC_RE.exec(text);
  if (!m) return account;
  return businessHints(env).some((h) => m[1].includes(h)) ? "toss" : "toss_personal";
}   // 짝 찾기 · 오너 DM 을 하는 통장(킬내기 sabi 는 쌓기만)
const MIN_SECRET = 24;
const MAX_TEXT = 1000;       // 알림 글을 이 길이까지만 읽는다
const NAME_MAX = 20;
const SHAPE_MAX = 300;
const MAX_AMOUNT = 1_000_000_000;
const RAW_MAX = 500;         // 가린 원문 저장 길이

// ═══════════════ 순수 함수 (scripts/bank-alerts.test.cjs) ═══════════════
const str = (v) => (v == null ? "" : String(v));

// 알림 글 정리 — 보이지 않는 글자 · 줄바꿈 모양 · 겹친 공백 · 빈 줄
function normText(s) {
  return str(s)
    .replace(/[​-‏⁠﻿]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n")
    .slice(0, MAX_TEXT);
}

// 같은 알림 = 같은 키(공백 · 빈 줄 차이는 무시) · 통장 이름표가 다르면 다른 키
function dedupeKey(account, text) {
  return crypto.createHash("sha256").update(`bank-alert:v1\n${account}\n${normText(text).replace(/\s+/g, " ")}`).digest("hex");
}

// 글자가 똑같은 입금이 한참 뒤에 또 왔을 때의 키(§9.45.8) — 토스 입금 푸시에는 시각 · 잔액이 없어서, 같은 분이 같은 금액을 다시 보내면 글이 똑같다.
//   앞 알림에서 1분 안이면 폰이 두 번 보낸 것으로 보고 버린다(12/23 실측 3초). 1분이 지났으면 저장하고 원장에게 묻는다(포인트는 넣지 않는다 · bank-match.cjs onRepeat).
const REPEAT_MS = 60_000;
const repeatKey = (key, nowMs) => crypto.createHash("sha256").update(`${key}\nrepeat:${Math.floor(nowMs / REPEAT_MS)}`).digest("hex");

// 비밀 값 대조 — 길이가 드러나지 않게 해시끼리 견준다
function keyOk(given, secret) {
  if (!given || !secret) return false;
  const a = crypto.createHash("sha256").update(str(given)).digest();
  const b = crypto.createHash("sha256").update(str(secret)).digest();
  return crypto.timingSafeEqual(a, b);
}

// 요청 본문 두 모양 — ① text/plain 줄 모양(권장 · 알림 글에 따옴표 · 줄바꿈이 있어도 안 깨진다) ② JSON
//   ① key=비밀 값 / account=sabi / (app=… · posted=… · test=1) / --- / 알림 제목 / 알림 내용…
//   ② { key, account, title, text, app, posted, test }
function readBody(body) {
  if (body && typeof body === "object" && !Array.isArray(body) && !Buffer.isBuffer(body)) {
    const content = [body.title, body.text].filter((x) => typeof x === "string" && x.trim()).join("\n");
    return { key: str(body.key), account: str(body.account).trim(), content, app: str(body.app).trim(), posted: body.posted,
      test: body.test === true || body.test === 1 || body.test === "1", ping: str(body.ping).trim() };
  }
  if (typeof body !== "string" || !body.trim()) return null;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const cut = lines.findIndex((l) => l.trim() === "---");
  if (cut < 0) return null;
  const head = {};
  for (const l of lines.slice(0, cut)) {
    const m = /^\s*([a-z]+)\s*[=:]\s*(.*?)\s*$/i.exec(l);
    if (m) head[m[1].toLowerCase()] = m[2];
  }
  return { key: str(head.key), account: str(head.account).trim(), content: lines.slice(cut + 1).join("\n"), app: str(head.app).trim(),
    posted: head.posted, test: head.test === "1" || head.test === "true", ping: str(head.ping).trim() };
}

// 알림 시각 — 「10/07 21:15」(KST) · 연도가 없으면 받은 해(받은 때보다 이틀 넘게 앞이면 지난해 · 12월 → 1월)
const DATE_RE = /(?:(\d{4})[./-])?(\d{1,2})[./-](\d{1,2})\.?\s+(\d{1,2}):(\d{2})(?::\d{2})?/;
function timeOf(text, receivedMs) {
  const m = DATE_RE.exec(text);
  if (!m) return null;
  const [mo, d, h, mi] = [m[2], m[3], m[4], m[5]].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const p2 = (n) => String(n).padStart(2, "0");
  const at = (y) => Date.parse(`${y}-${p2(mo)}-${p2(d)}T${p2(h)}:${p2(mi)}:00+09:00`);
  let y = m[1] ? Number(m[1]) : new Date(receivedMs + 9 * 3600_000).getUTCFullYear();
  let ms = at(y);
  if (!m[1] && ms > receivedMs + 2 * 86400_000) ms = at(--y);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const NUM = (s) => Number(String(s).replace(/,/g, ""));
// 계좌처럼 생긴 것은 금액 후보에서 먼저 지운다 — 값은 어디에도 남기지 않는다
//   숫자 · 별표 · 하이픈 덩어리에 별표가 끼면 통째로 · 하이픈으로 이은 숫자 묶음(금액에는 하이픈이 없다)도 통째로
const stripAccounts = (t) => t.replace(/[\d*-]*\*[\d*-]*/g, " ").replace(/\d+(?:-\d+)+/g, " ");
const MONEY_RE = /(^|[^\d,.:/*-])([+-]?)(\d{1,3}(?:,\d{3})+|\d{1,7})(?![\d,.:/*])(\s*원)?/g;
// 토스뱅크 푸시 말투(「○○님이 n원을 보냈어요」 = 입금 · 「○○님에게 n원을 보냈어요」 = 출금)도 낱말로 본다
//   단, 금액을 못 읽은 글에서는 「입금」 · 「출금」 낱말만 방향으로 본다(금액 없는 토스 소식 글의 「받았」 · 「보냈」 · 「결제」 오인 차단 · 항목 1214)
const EXPLICIT_IN = /입금/;
const EXPLICIT_OUT = /출금/;
const IN_WORD = /입금|님이\s*\S*\s*(?:보냈|보내)|받았/;
const OUT_WORD = /출금|님(?:에게|께)\s*\S*\s*(?:보냈|보내)|결제/;
// 입금자명 끝 신청 번호(§9.64.3 · 「홍길동48」)도 이름의 일부로 읽는다 — 숫자 1~3자리만(계좌 모양 긴 숫자는 이름이 아니다)
const NAME_LINE = /^[가-힣A-Za-z][가-힣A-Za-z ()]{0,19}(?:\s?\d{1,3})?$/;
const NOT_NAME = /입금|출금|잔액|이체|전자금융|체크카드|자동|타행|국민|스타뱅킹|KB|알림|거래|계좌|은행|고객|취소|송금|급여|ATM|FBS|CMS|토스|통장|보냈|받았|사업자/i;
// 토스뱅크 푸시 ②(2026-12-02 실측 · 「290,000원 입금 ⏎ ○○○ → 내 토스뱅크 개인사업자 통장」) — 화살표 앞이 입금자.
//   종전에는 이 줄이 「이름만 있는 줄」도 「○○님」도 아니라 이름을 버렸고, 그래서 짝 없는 입금 DM 에 이름이 안 실렸다(§9.45.7).
const NAME_TOKEN = "[가-힣A-Za-z][가-힣A-Za-z ()]{0,19}?(?:\\s?\\d{1,3})?";
const ARROW_NAME = new RegExp(`(?:^|\\n)\\s*(${NAME_TOKEN})\\s*(?:→|->|=>|➔|➜|▶)`);
// 한 줄 모양 — 「홍길동 290,000원 입금」(이름 뒤 금액) · 「[토스뱅크] 입금 290,000원 홍길동」(금액 뒤 이름)
const BEFORE_AMOUNT = new RegExp(`(?:^|\\n)\\s*(${NAME_TOKEN})\\s+\\+?(?:\\d{1,3}(?:,\\d{3})+|\\d{4,7})\\s*원`, "g");
const AFTER_AMOUNT = new RegExp(`원\\s+(${NAME_TOKEN})\\s*(?:\\n|$)`, "g");

// 알림 한 통 → { direction: "in"|"out"|null, amount, balance, occurredAt, counterparty, status: "ok"|"partial"|"unparsed" }
//   status ok = 입금 · 출금과 금액을 다 읽음 · partial = 하나만(또는 「취소」 알림 — 사람이 통장에서 본다) · unparsed = 둘 다 못 읽음
function parseAlert(rawText, receivedMs) {
  const text = normText(rawText);
  const out = { direction: null, amount: null, balance: null, occurredAt: timeOf(text, receivedMs), counterparty: null, status: "unparsed" };
  if (!text) return out;
  const bal = /잔액\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d+)/.exec(text);
  if (bal && bal[1].replace(/,/g, "").length <= 15) out.balance = NUM(bal[1]);       // 15자리 넘는 숫자는 잔액으로 보지 않는다(표 칸 범위)
  // 금액 후보 — 날짜 · 시각 · 잔액 · 계좌 모양을 지운 뒤 줄마다 찾는다
  const lines = stripAccounts(text.replace(DATE_RE, " ").replace(/잔액\s*[:：]?\s*[\d,]+\s*원?/g, " ").replace(/입출금/g, "  ")).split("\n");
  const cands = [];
  lines.forEach((line, i) => {
    for (const m of line.matchAll(MONEY_RE)) {
      const n = NUM(m[3]);
      if (n > 0 && n <= MAX_AMOUNT) cands.push({ n, line: i, won: !!m[4], sign: m[2] });
    }
  });
  const dirLine = (i) => {
    const l = lines[i] || "";
    return IN_WORD.test(l) && !OUT_WORD.test(l) ? "in" : OUT_WORD.test(l) && !IN_WORD.test(l) ? "out" : null;
  };
  const near = (c) => dirLine(c.line) || dirLine(c.line - 1);
  const pick = cands.find((c) => c.won) || cands.find((c) => near(c)) || (cands.length === 1 ? cands[0] : null);
  if (pick) out.amount = pick.n;
  // 입금 · 출금 — 「입출금」은 빼고 본다. 둘 다 나오면 금액 줄(또는 그 앞 줄)의 낱말로 · 부호(+/−)는 낱말이 없을 때만
  // 금액이 없는 글에서는 「입금」 · 「출금」 낱말만 방향으로 본다(금액 없는 토스 소식 글이 입금 · 출금으로 잘못 읽혀 울리지 않게 · 항목 1214)
  const all = lines.join("\n");
  const hasIn = (out.amount ? IN_WORD : EXPLICIT_IN).test(all), hasOut = (out.amount ? OUT_WORD : EXPLICIT_OUT).test(all);
  if (hasIn !== hasOut) out.direction = hasIn ? "in" : "out";
  else if (hasIn && pick) out.direction = near(pick);
  else if (!hasIn && pick && pick.sign) out.direction = pick.sign === "-" ? "out" : "in";
  if (/취소/.test(all)) out.direction = null;                       // 입금 취소 · 출금 취소 — 방향을 단정하지 않는다
  // 입금자 이름(입금만) — 이름만 있는 줄(「[KB] …」 다음 줄 모양) · 「○○님」 · 「○○○ → 내 통장」 · 한 줄 모양(이름 뒤/앞 금액) 순서
  if (out.direction === "in") {
    const okName = (v) => { const t = String(v == null ? "" : v).trim(); return t.length >= 2 && !NOT_NAME.test(t) ? t : null; };
    const firstOk = (re) => { for (const m of text.matchAll(re)) { const n = okName(m[1]); if (n) return n; } return null; };
    const plain = text.split("\n").find((l) => NAME_LINE.test(l) && !NOT_NAME.test(l));
    const nim = /([가-힣A-Za-z]{2,20}(?:\([가-힣A-Za-z ]{1,10}\))?(?:\s?\d{1,3})?)님/.exec(text);
    const arrow = ARROW_NAME.exec(text);
    const name = plain || (nim && okName(nim[1])) || (arrow && okName(arrow[1])) || firstOk(BEFORE_AMOUNT) || firstOk(AFTER_AMOUNT);
    if (name) out.counterparty = name.trim().slice(0, NAME_MAX);
  }
  out.status = out.direction && out.amount ? "ok" : out.direction || out.amount ? "partial" : "unparsed";
  return out;
}

// 글자 모양 — 숫자 → 9 · 낱말표에 없는 한글 덩어리 → 가 · 로마자 → a (계좌 번호 · 이름이 남지 않는다)
const KEEP_KO = ["전자금융", "체크카드", "스타뱅킹", "자동이체", "입출금", "입금", "출금", "잔액", "이체", "타행", "송금", "취소", "국민", "은행", "알림", "거래", "계좌", "급여", "원"];
const KEEP_EN = ["KB", "ATM", "FBS", "CMS"];
function keepRun(run, words) {
  let i = 0;
  while (i < run.length) {
    const w = words.find((k) => run.startsWith(k, i));
    if (!w) return false;
    i += w.length;
  }
  return true;
}
function shapeOf(rawText) {
  return normText(rawText)
    .replace(/[가-힣]+/g, (r) => (keepRun(r, KEEP_KO) ? r : "가".repeat(r.length)))
    .replace(/[A-Za-z]+/g, (r) => (keepRun(r.toUpperCase(), KEEP_EN) && r === r.toUpperCase() ? r : "a".repeat(r.length)))
    .replace(/\d/g, "9")
    .slice(0, SHAPE_MAX);
}

const postedOf = (v) => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" || /^\d{10,13}$/.test(String(v)) ? Number(v) : Date.parse(String(v));
  const ms = n > 0 && n < 1e11 ? n * 1000 : n;                       // 초로 오면 ms 로
  return Number.isFinite(ms) && ms > Date.parse("2020-01-01") ? new Date(ms).toISOString() : null;
};

// 원문 가리기 — 계좌처럼 생긴 것(별표 낀 숫자 · 하이픈 숫자 묶음 · 쉼표 없는 8자리 넘는 숫자)을 「[계좌]」로 바꾼 뒤 저장한다(계약 §9.45.2)
//   읽는 규칙을 고칠 때 · 짝을 사람이 다시 볼 때 쓴다. 금액(쉼표 · 7자리 이하) · 시각 · 이름은 남는다(오너 전용 표 · RLS · 정책 0).
function maskRaw(rawText) {
  return normText(rawText)
    .replace(/[\d*-]*\*[\d*-]*/g, "[계좌]")
    .replace(/\d+(?:[- ]\d+){2,}/g, "[계좌]")
    .replace(/\d+(?:-\d+)+/g, "[계좌]")
    .replace(/(?<![\d,])\d{8,}(?![\d,])/g, "[계좌]")
    .slice(0, RAW_MAX);
}

// 표 한 줄 — 원문 · 계좌 번호 없음 · 이름은 입금 줄만 · 모양은 다 못 읽은 줄만
function rowOf(account, content, parsed, { app, posted } = {}) {
  return {
    account_key: account,
    direction: parsed.direction,
    amount: parsed.amount,
    balance: parsed.balance,
    occurred_at: parsed.occurredAt,
    counterparty: parsed.direction === "in" ? parsed.counterparty : null,
    parse_status: parsed.status,
    shape: parsed.status === "ok" ? null : shapeOf(content) || null,
    raw_masked: maskRaw(content) || null,
    dedupe_key: dedupeKey(account, content),
    source_app: str(app).slice(0, 60) || null,
    posted_at: postedOf(posted),
  };
}

// ═══════════════ HTTP ═══════════════
// deps: insert(row) → 저장(같은 키가 있으면 409 · 23505 로 throw) · secret() · now() · log
function createBankAlerts(deps = {}) {
  const insert = deps.insert;
  const secretOf = deps.secret || (() => process.env.BANK_ALERT_SECRET);
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const envOf = deps.env ? (typeof deps.env === "function" ? deps.env : () => deps.env) : () => process.env;
  const afterSave = deps.afterSave || null;   // (저장된 줄) → 짝 찾기 결과 — bank-match.cjs onSaved
  const lastSame = deps.lastSame || null;     // (줄) → 이름 · 금액이 같은 마지막 입금 줄 { id, received_at, match_kind, match_ref } — 없으면 종전처럼 같은 글은 늘 한 줄
  let dropped = 0;                            // 서버가 켜진 뒤 같은 글이라 버린 횟수(시각은 로그 줄의 시각)
  const onSaved = deps.onSaved || null;       // (저장된 줄) → 통장 알림 채널 한 줄 — 모든 통장 · 기다리지 않는다(bank-channel.cjs)
  const onTest = deps.onTest || null;         // (저장 안 한 시험 줄) → 채널에 [시험] 한 줄 — test=1 에 글이 있을 때만
  const onDropped = deps.onDropped || null;   // (줄, 앞 줄과의 초) → 1분 안의 똑같은 입금 알림이라 저장하지 않은 것 — 채널에 한 줄 남긴다(진짜 두 번 보낸 돈일 수도 있다)
  const onBadKey = deps.onBadKey || null;     // 키가 틀린 요청 → 채널 「⚠ 키 불일치」 묶음 줄(본문 · 키는 넘기지 않는다)
  const onPing = deps.onPing || null;         // ("1" | "read") → 폰이 살아 있다는 신호 때를 적는다(bank-phone.cjs) · 알림 표에는 넣지 않는다
  const fail = (res, status, code) => res.status(status).json({ error: { code } });
  const isDup = (e) => e && (e.status === 409 || /23505/.test(str(e.body || e.message)));
  const isMissing = (e) => e && (e.status === 404 || /PGRST205|42P01/.test(str(e.body || e.message)));

  async function handle(req, res) {
    try {
      const secret = str(secretOf());
      if (secret.length < MIN_SECRET) return fail(res, 503, "not_configured");
      const b = readBody(req.body);
      if (!b) return fail(res, 400, "bad_body");
      const given = (req.headers && req.headers["x-bank-alert-key"]) || b.key;
      if (!keyOk(given, secret)) { log.warn("[bank-alert] bad_key"); if (onBadKey) { try { onBadKey("bank-alert"); } catch (_) {} } return fail(res, 401, "bad_key"); }
      if (b.ping) {                                    // 폰 신호 — 통장 이름표 · 글을 보지 않고 여기서 끝난다
        if (!onPing || (b.ping !== "1" && b.ping !== "read")) return fail(res, 400, "bad_ping");
        await onPing(b.ping);
        return res.json({ ok: true, ping: b.ping });
      }
      if (!Object.prototype.hasOwnProperty.call(ACCOUNTS, b.account)) return fail(res, 400, "bad_account");
      if (b.test) {
        log.log(`[bank-alert] test ok account=${b.account}`);
        const tc = normText(b.content);
        if (onTest && tc) Promise.resolve().then(() => onTest(rowOf(b.account, tc, parseAlert(tc, now()), b))).catch(() => {});
        return res.json({ ok: true, test: true });
      }
      const content = normText(b.content);
      if (!content) return fail(res, 400, "empty_text");
      const parsed = parseAlert(content, now());
      const account = scopeAccount(b.account, content, envOf());   // 사업자 통장이 아닌 토스 · KB 알림은 이름표를 바꿔 대사에서 뺀다(Item 687)
      const row = rowOf(account, content, parsed, b);
      let saved, repeat = null;
      try { saved = await insert(row); }
      catch (e) {
        let gap = "-", near = null;
        // 글에 시각이나 잔액이 있으면 글이 같은 것 = 같은 거래다(종전처럼 버린다) — 둘 다 없는 글(토스 푸시)만 새 입금일 수 있다
        if (isDup(e) && lastSame && row.direction === "in" && row.amount > 0 && row.occurred_at == null && row.balance == null) {
          const last = await lastSame(row).catch(() => null);          // 앞 줄을 못 읽으면 버리지 않고 저장한다
          const ms = now() - Date.parse((last && last.received_at) || "");
          if (Number.isFinite(ms)) gap = `${Math.round(ms / 1000)}s`;
          if (!(ms <= REPEAT_MS)) {
            try { saved = await insert({ ...row, dedupe_key: repeatKey(row.dedupe_key, now()) }); repeat = last || {}; }
            catch (e2) { if (!isDup(e2)) throw e2; }
          } else near = Math.round(ms / 1000);
        }
        if (repeat) log.log(`[bank-alert] repeat account=${account} gap=${gap}`);
        else if (isDup(e)) { dropped += 1; log.log(`[bank-alert] duplicate account=${account} dir=${row.direction || "-"} gap=${gap} dropped=${dropped}`); if (near != null && onDropped) { try { onDropped(row, near); } catch (_) {} } return res.json({ ok: true, saved: false, duplicate: true }); }
        else if (isMissing(e)) { log.warn("[bank-alert] table_missing — §88 실행 전"); return fail(res, 503, "table_missing"); }
        else throw e;
      }
      log.log(`[bank-alert] saved account=${account}${account !== b.account ? ` (from=${b.account})` : ""} parse=${parsed.status} dir=${parsed.direction || "-"}`);   // 금액 · 이름은 로그에 없다
      // 짝 찾기 · 오너 DM(§9.45) — 새로 저장된 줄에서만 한 번(중복 알림은 위에서 끝난다) · 실패해도 받기 응답은 그대로
      let match = null;
      if (afterSave && MATCH_ACCOUNTS.includes(account)) {
        const one = Array.isArray(saved) ? saved[0] : saved;
        try { match = await afterSave({ ...row, ...(one || {}), ...(repeat ? { repeat } : {}) }); }
        catch (e) { log.error("[bank-alert] match failed", e && e.message ? "error" : e); }
      }
      if (onSaved) { const one = Array.isArray(saved) ? saved[0] : saved; Promise.resolve().then(() => onSaved({ ...row, ...(one || {}) })).catch(() => {}); }
      return res.json({ ok: true, saved: true, parse: parsed.status, ...(match && match.match_status ? { match: match.match_status } : {}) });
    } catch (e) {
      log.error("[bank-alert] failed", e && e.status ? e.status : "error");
      return fail(res, 500, "server_error");
    }
  }

  // text/plain 본문은 이 길에서만 읽는다(8KB). JSON 은 서버 공용 express.json 이 이미 읽었다.
  function mount(app, { express, limiter } = {}) {
    const ex = express || require("express");
    const mws = [ex.text({ type: ["text/*"], limit: "8kb" })];
    if (limiter) mws.unshift(limiter);
    app.post("/api/bank-alerts", ...mws, handle);
    app.post("/hooks/bank-alert", ...mws, handle);   // 같은 처리 · 폰 매크로 주소용 별칭(계약 §9.45.1)
  }
  return { handle, mount };
}

// ═══════════════ 48시간 무수신 감시 — Dead-Man's Switch (Item #680 · 48시간 = 주문함 12/24) ═══════════════
// 폰 MacroDroid 알림 접근 권한 해제 · 배터리 최적화 등으로 bank_alerts 수신이 멈춘 상태를 조기에 잡는다.
//   · 최신 bank_alerts.received_at 과 현재 시각 차가 임계시간(기본 48h · env BANK_ALERT_SILENCE_HOURS) 이상이면
//     통장 알림 채널에 비-PII 경고 한 줄(멘션 없음). ops_state('bank_alerts:silence_alert_at') 에 적어 같은 끊김엔 24h 에 한 번.
//   · 새 bank_alerts 행이 들어오면 자동으로 정상 복귀 — 쿨다운은 「마지막 수신」이 같은 끊김에만 건다.
//   · 기록을 먼저 적고 보낸다. 기록을 못 읽거나 못 적으면 보내지 않는다(10분마다 되풀이되는 도배 방지) · 못 보내면 기록을 되돌린다.
//   · env BANK_ALERT_SILENCE_ENABLED=0 이거나 bank_alerts 미설정 · 빈 표 · 표 미존재 시 안전 no-op(절대 throw 안 함).
const SILENCE_STATE_KEY = "bank_alerts:silence_alert_at";
const DEFAULT_SILENCE_HOURS = 48;
const SILENCE_COOLDOWN_MS = 24 * 3600_000;

function silenceHoursFromEnv(env = {}) {
  const raw = env && env.BANK_ALERT_SILENCE_HOURS;
  if (raw === undefined || raw === null || String(raw).trim() === "") return DEFAULT_SILENCE_HOURS;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SILENCE_HOURS;
}

function formatSilenceAlert(hoursSilent) {
  const h = Math.max(1, Math.floor(Number(hoursSilent) || DEFAULT_SILENCE_HOURS));
  return `⚠️ 통장 입금알림(bank_alerts)이 ${h}시간째 수신되지 않았습니다. 폰 MacroDroid 알림 접근·배터리 설정을 확인해 주세요.`;
}

async function checkBankAlertSilence(deps = {}) {
  const env = typeof deps.env === "function" ? (deps.env() || {}) : (deps.env || process.env);
  const log = deps.log || console;
  const nowMs = typeof deps.now === "function" ? deps.now() : Date.now();
  const cooldownMs = Number.isFinite(deps.cooldownMs) && deps.cooldownMs > 0 ? deps.cooldownMs : SILENCE_COOLDOWN_MS;

  if (str(env.BANK_ALERT_SILENCE_ENABLED).trim() === "0") {
    return { status: "disabled", alerted: false };
  }
  const configured = typeof deps.isConfigured === "function"
    ? !!deps.isConfigured()
    : str(env.BANK_ALERT_SECRET).length >= MIN_SECRET;
  if (!configured || typeof deps.sbSelect !== "function") {
    return { status: "unconfigured", alerted: false };
  }

  let rows;
  try {
    rows = await deps.sbSelect("bank_alerts", "select=id,received_at&order=received_at.desc&limit=1");
  } catch (e) {
    log.warn?.("[bank-alert-silence] read failed", e && e.status ? e.status : "error");
    return { status: "error", alerted: false };
  }
  if (!Array.isArray(rows) || !rows.length) {
    return { status: "empty", alerted: false };
  }

  const lastReceivedAt = rows[0].received_at;
  const lastMs = Date.parse(str(lastReceivedAt));
  if (!Number.isFinite(lastMs)) {
    return { status: "invalid_timestamp", alerted: false };
  }

  const thresholdHours = silenceHoursFromEnv(env);
  const elapsedMs = nowMs - lastMs;
  const hoursSilent = Math.max(0, Math.floor(elapsedMs / 3600_000));
  if (elapsedMs < thresholdHours * 3600_000) {
    return { status: "ok", alerted: false, hoursSilent };
  }

  let prev = null;
  if (typeof deps.opsGet === "function") {
    try {
      const st = prev = await deps.opsGet(SILENCE_STATE_KEY);
      const prevRaw = st && typeof st === "object" ? (st.alertedAt || st.alertedAtMs) : st;
      const prevMs = typeof prevRaw === "number" ? prevRaw : Date.parse(str(prevRaw));
      const sameOutage = !(st && st.lastReceivedAt) || Date.parse(str(st.lastReceivedAt)) === lastMs;
      if (sameOutage && Number.isFinite(prevMs) && nowMs - prevMs < cooldownMs) {
        return { status: "cooldown", alerted: false, hoursSilent };
      }
    } catch (e) {
      log.warn?.("[bank-alert-silence] state_get failed", e && e.status ? e.status : "error");
      return { status: "error", alerted: false, hoursSilent };
    }
  }
  if (typeof deps.opsSet === "function") {
    try {
      await deps.opsSet(SILENCE_STATE_KEY, { alertedAt: new Date(nowMs).toISOString(), lastReceivedAt, hoursSilent });
    } catch (e) {
      log.warn?.("[bank-alert-silence] state_set failed", e && e.status ? e.status : "error");
      return { status: "error", alerted: false, hoursSilent };
    }
  }

  const message = formatSilenceAlert(hoursSilent);
  let delivered = false;
  if (typeof deps.notify === "function") {
    try { delivered = !!(await deps.notify(message)); }
    catch (e) { log.warn?.("[bank-alert-silence] notify failed", e && e.message ? "error" : e); }
  }
  if (!delivered) {
    if (typeof deps.opsSet === "function") {
      try { await deps.opsSet(SILENCE_STATE_KEY, prev || {}); }
      catch (e) { log.warn?.("[bank-alert-silence] state_restore failed", e && e.status ? e.status : "error"); }
    }
    return { status: "notify_skipped", alerted: false, hoursSilent };
  }
  log.warn?.(`[bank-alert-silence] alerted hoursSilent=${hoursSilent}`);
  return { status: "alerted", alerted: true, hoursSilent, message };
}

module.exports = {
  ACCOUNTS, MATCH_ACCOUNTS, SCOPED_ACCOUNTS, scopeAccount, MIN_SECRET, SILENCE_STATE_KEY, DEFAULT_SILENCE_HOURS, SILENCE_COOLDOWN_MS,
  maskRaw, normText, dedupeKey, keyOk, readBody, timeOf, parseAlert, shapeOf, rowOf, createBankAlerts,
  silenceHoursFromEnv, formatSilenceAlert, checkBankAlertSilence,
};
