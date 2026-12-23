"use strict";
// ═══════════════ 유입 리포트 — 디코 「📊│유입-리포트」 매일 09:05 KST (계약 trainer-portal-api §9.89 · 총무 12/8) ═══════════════
// 오너가 GA4 · DB 를 따로 열지 않고 디코 채널 하나에서 어제 신청 흐름을 보게 한다.
// 1차 = DB(consults · payments)만. 사람은 이름 · #번호 없이 숫자만 쓴다.
// 2차(GA4 방문 · 단계별 이탈)는 GA4 Data API 서비스 계정이 생긴 뒤 같은 글 아래 줄로 붙인다(§9.89.5).
// 순수 함수(분류 · 글 만들기) + run(deps) — 시험: scripts/inflow-report.test.cjs

const CHANNEL_ID = "1579780233341702184";   // MRI 서버 · 주인장전용 · 📊│유입-리포트(비공개 · 총무 12/8 생성)
const POST_AT = "09:05";                    // KST · 주말 포함 매일

// 분류 순서 = 글에 찍히는 순서
const BUCKETS = Object.freeze([
  ["discord", "디코"], ["youtube", "유튜브"], ["soop", "SOOP"], ["soomgo", "숨고"],
  ["instagram", "인스타"], ["tiktok", "틱톡"], ["naver_blog", "네이버 블로그"],   // Item 756(12/23)
  ["site", "사이트"], ["kakao", "카카오"], ["other", "기타"], ["none", "없음"],
]);
const YT_SUB = Object.freeze([["longform", "롱폼"], ["shorts", "쇼츠"], ["qr", "QR"], ["etc", "기타"]]);

// 한 신청의 유입 칸 — utm_source 가 정본. 없으면 접수 채널(consults.source: discord · kakao · soomgo)을 쓴다.
//   source = 'site' 인데 utm 이 없으면 「없음」(바깥 꼬리표 없이 주소를 직접 친 경우).
function bucketOf(row) {
  const u = String((row && row.utm_source) || "").trim().toLowerCase();
  if (u) {
    if (u === "discord" || u === "dc") return "discord";
    if (u === "youtube" || u === "yt") return "youtube";
    if (u === "soop" || u === "afreeca" || u === "afreecatv") return "soop";
    if (u === "soomgo") return "soomgo";
    if (u === "site") return "site";
    if (u === "kakao") return "kakao";
    if (u === "instagram" || u === "ig") return "instagram";
    if (u === "tiktok") return "tiktok";
    if (u === "naver_blog" || u === "naverblog" || u === "blog.naver") return "naver_blog";
    return "other";
  }
  const s = String((row && row.source) || "").trim().toLowerCase();
  if (s === "discord" || s === "soomgo" || s === "kakao") return s;
  return "none";
}
function ytSubOf(row) {
  const m = `${(row && row.utm_medium) || ""} ${(row && row.utm_content) || ""}`.toLowerCase();
  if (/short/.test(m)) return "shorts";
  if (/long/.test(m)) return "longform";
  if (/\bqr\b|qr_|_qr/.test(m) || m.trim() === "qr") return "qr";
  return "etc";
}
const isPaid = (row) => !!row && (row.paid_status === "paid" || row.payment_id != null);

function tally(rows) {
  const by = Object.fromEntries(BUCKETS.map(([k]) => [k, 0]));
  const yt = Object.fromEntries(YT_SUB.map(([k]) => [k, 0]));
  let paid = 0;
  for (const r of rows || []) {
    const b = bucketOf(r);
    by[b]++;
    if (b === "youtube") yt[ytSubOf(r)]++;
    if (isPaid(r)) paid++;
  }
  return { total: (rows || []).length, by, yt, paid };
}
// 「디코 1 · 유튜브 2」 — 0 인 칸은 뺀다(한 줄에 다 들어가게)
function bucketText(t) {
  const parts = BUCKETS.filter(([k]) => t.by[k]).map(([k, label]) => `${label} ${t.by[k]}`);
  return parts.length ? parts.join(" · ") : "";
}
const won = (n) => `${Number(n || 0).toLocaleString("ko-KR")}원`;
function md(ymd) { return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`; }
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
function dow(ymd) { return DOW[new Date(`${ymd}T00:00:00Z`).getUTCDay()]; }

// yesterdayRows · weekRows = consults 행(created_at 이 각 구간 안) · payAmounts = { payment_id: amount }(무효 제외)
function buildReport({ day, weekFrom, yesterdayRows, weekRows, payAmounts }) {
  const y = tally(yesterdayRows), w = tally(weekRows);
  const amt = payAmounts || {};
  const linked = (weekRows || []).filter((r) => r.payment_id != null && amt[r.payment_id] != null);
  const weekWon = linked.reduce((s, r) => s + Number(amt[r.payment_id] || 0), 0);
  const lines = [];
  lines.push(`📊 유입 리포트 · ${md(day)}(${dow(day)})`);
  lines.push(`어제 신청 ${y.total}건${y.total ? ` (${bucketText(y)})` : ""}`);
  if (y.by.youtube) lines.push(`· 유튜브 나눠 보기: ${YT_SUB.filter(([k]) => y.yt[k]).map(([k, l]) => `${l} ${y.yt[k]}`).join(" · ")}`);
  lines.push(`· 어제 신청 중 결제 ${y.paid}건`);
  lines.push(`· 최근 7일(${md(weekFrom)}~${md(day)}) 신청 ${w.total}건${w.total ? ` (${bucketText(w)})` : ""}`);
  if (w.by.youtube) lines.push(`· 7일 유튜브: ${YT_SUB.filter(([k]) => w.yt[k]).map(([k, l]) => `${l} ${w.yt[k]}`).join(" · ")}`);
  lines.push(`· 7일 결제 ${w.paid}건${linked.length ? ` · 금액 ${won(weekWon)}(결제 행이 이어진 ${linked.length}건)` : ""}`);
  lines.push("· 방문 · 단계별 이탈은 GA4 연결 뒤에 붙어");
  return lines.slice(0, 10).join("\n");
}

// KST 기준 어제 · 7일 구간(UTC ISO) — nowMs 는 시험용
function windows(nowMs) {
  const kst = new Date(nowMs + 9 * 3600_000);
  const today = kst.toISOString().slice(0, 10);
  const dayStartUtc = (ymd) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 9 * 3600_000).toISOString();
  const shift = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
  const day = shift(today, -1), weekFrom = shift(today, -7);
  return { day, weekFrom, yFrom: dayStartUtc(day), weekStart: dayStartUtc(weekFrom), until: dayStartUtc(today) };
}

// deps: sbSelect(table, query) · post(channelId, text) · now()
async function run(deps) {
  const w = windows(deps.now ? deps.now() : Date.now());
  const cols = "created_at,utm_source,utm_medium,utm_content,source,paid_status,payment_id";
  const weekRows = await deps.sbSelect("consults",
    `select=${cols}&created_at=gte.${encodeURIComponent(w.weekStart)}&created_at=lt.${encodeURIComponent(w.until)}&limit=2000`);
  const yesterdayRows = weekRows.filter((r) => r.created_at >= w.yFrom);
  const ids = [...new Set(weekRows.map((r) => r.payment_id).filter((v) => v != null))];
  let payAmounts = {};
  if (ids.length) {
    const pays = await deps.sbSelect("payments", `select=id,amount&id=in.(${ids.join(",")})&voided_at=is.null`);
    payAmounts = Object.fromEntries(pays.map((p) => [p.id, p.amount]));
  }
  const text = buildReport({ day: w.day, weekFrom: w.weekFrom, yesterdayRows, weekRows, payAmounts });
  await deps.post(CHANNEL_ID, text);
  // 로그는 숫자만(사람 정보 없음)
  return { day: w.day, yesterday: yesterdayRows.length, week: weekRows.length };
}

module.exports = { CHANNEL_ID, POST_AT, BUCKETS, bucketOf, ytSubOf, tally, buildReport, windows, run };
