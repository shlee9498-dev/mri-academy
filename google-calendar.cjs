"use strict";
// ═══════════════ 구글 캘린더 쓰기(DB → 캘린더 단방향) — 서비스 계정 · 의존성 0 (계약 trainer-portal-api §9.53.3) ═══════════════
// env(오너가 Railway 서버 서비스에 넣는다 · 없으면 꺼짐):
//   GOOGLE_CALENDAR_ID  — 쓸 캘린더 id(오너 캘린더 설정 「캘린더 통합」의 캘린더 ID)
//   GOOGLE_CALENDAR_SA  — 서비스 계정 키 JSON 파일 내용 통째(또는 그 base64 한 줄 · client_email · private_key). 그 client_email 을 캘린더 「특정 사용자와 공유」에
//                         「일정 변경」 권한으로 넣어야 쓸 수 있다.
// 쓰기(insert · patch) + 오너 브리핑용 읽기(list · Item #141). 삭제(delete)는 하지 않는다 — 취소는 제목 앞 「[취소]」로 남긴다.
const crypto = require("crypto");
const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const b64u = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

function signedAssertion(sa, nowSec) {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || "https://oauth2.googleapis.com/token", iat: nowSec, exp: nowSec + 3600 }));
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${body}`).sign(sa.private_key);
  return `${head}.${body}.${b64u(sig)}`;
}

// 키 값 읽기 — ① 키 JSON 파일 내용 통째(「{」로 시작 · 여러 줄 그대로 붙여도 됨) ② 그 내용을 base64 로 바꾼 한 줄. 둘 다 받는다.
//   private_key 의 줄바꿈이 「\\n」 글자로 들어와도 실제 줄바꿈으로 고친다.
function readSa(raw) {
  const v = String(raw || "").trim();
  if (!v) return null;
  const text = v.startsWith("{") ? v : Buffer.from(v, "base64").toString("utf8");
  const sa = JSON.parse(text);
  if (sa && typeof sa.private_key === "string") sa.private_key = sa.private_key.replace(/\\n/g, "\n");
  return sa;
}

// env 가 없거나 키가 깨졌으면 null(꺼짐) — 이유는 한 번만 로그
function createCalendar({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console } = {}) {
  const calId = env.GOOGLE_CALENDAR_ID;
  let sa = null;
  try { sa = readSa(env.GOOGLE_CALENDAR_SA); } catch (_) { log.warn("[calendar] GOOGLE_CALENDAR_SA 를 읽지 못함(JSON 통째 또는 base64) — 꺼짐"); return null; }
  if (!calId || !sa || !sa.client_email || !sa.private_key) return null;
  let tok = null, tokExp = 0;
  async function token() {
    if (tok && now() < tokExp - 60_000) return tok;
    const r = await fetchImpl(sa.token_uri || "https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedAssertion(sa, Math.floor(now() / 1000)) }).toString(),
    });
    if (!r.ok) throw Object.assign(new Error("calendar_token"), { status: r.status });
    const j = await r.json();
    tok = j.access_token; tokExp = now() + (Number(j.expires_in) || 3600) * 1000;
    return tok;
  }
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`;
  async function upsert(eventId, body) {
    const t = await token();
    const r = await fetchImpl(eventId ? `${base}/${encodeURIComponent(eventId)}` : base, {
      method: eventId ? "PATCH" : "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) throw Object.assign(new Error("calendar_write"), { status: r.status });
    return (await r.json()).id;
  }
  async function list(timeMin, timeMax) {
    const t = await token();
    const qs = new URLSearchParams({
      timeMin: String(timeMin),
      timeMax: String(timeMax),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "100",
    });
    const r = await fetchImpl(`${base}?${qs.toString()}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${t}` },
    });
    if (!r.ok) throw Object.assign(new Error("calendar_read"), { status: r.status });
    const data = await r.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const out = [];
    for (const item of items) {
      if (!item || item.status === "cancelled" || item.transparency === "transparent") continue;
      const summary = String(item.summary || "(제목 없음)").trim();
      if (/^\[취소\]/.test(summary)) continue;
      const allDay = Boolean(!item.start?.dateTime && item.start?.date);
      const startAt = item.start?.dateTime || (item.start?.date ? `${item.start.date}T00:00:00+09:00` : null);
      const endAt = item.end?.dateTime || (item.end?.date ? `${item.end.date}T00:00:00+09:00` : null);
      if (!startAt) continue;
      out.push({
        id: item.id || null,
        summary,
        startAt,
        endAt,
        allDay,
        description: String(item.description || "").slice(0, 200),
        status: item.status || "confirmed",
      });
    }
    return out;
  }
  return { upsert, list, clientEmail: sa.client_email };
}

module.exports = { createCalendar, signedAssertion, readSa, SCOPE };
