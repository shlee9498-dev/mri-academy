"use strict";
// ═══════════════ 시간권 결제 전 동의 — POST /api/hour-pass/agree (2026-12-30 오너 · 판매는 1월 9일부터) ═══════════════
// 화면(pass-agree.html)이 결제로 넘기기 전에 부른다. 동의한 때와 그때 본 글 전문은 서버가 적는다.
//   글과 금액은 pass-agree.js 의 build(hours, offAir) 한 곳에서 나온다. 화면이 보낸 금액과 글의 판은 견주기만 하고, 다르면 받지 않는다.
//   판매 스위치(hour-pass.js SALE_OPEN)가 꺼져 있으면 받지 않는다. 표(pass_agreements · §127)가 없거나 글을 못 읽으면 503 이다.
//   로그에는 이름과 아이디를 남기지 않는다. DB 오류 글에는 넣으려던 값이 섞여 있을 수 있어서 상태와 코드만 적는다.
const KEEP_YEARS = 5;                       // 계약 기록 보관(전자상거래법) — 보호자 동의서와 같다
const LIMIT = 10, WINDOW_MS = 60_000;       // 한 곳에서 1분에 열 번

// 디스코드 아이디 견주기 — 빈칸 · 맨 앞 @ · 대소문자는 보지 않는다
const discordKey = (v) => String(v ?? "").trim().replace(/^@+/, "").trim().toLowerCase();

function readBody(b) {
  const text = (v, max) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);
  const name = text(b?.name, 40), discord = text(b?.discord, 60);
  if (!name) return { field: "name" };
  if (!discord || !discordKey(discord)) return { field: "discord" };
  if (!Number.isInteger(b.hours) || b.hours < 1) return { field: "hours" };
  if (typeof b.offAir !== "boolean") return { field: "offAir" };
  if (!Number.isInteger(b.won) || b.won < 1) return { field: "won" };
  if (!text(b.version, 60)) return { field: "version" };
  if (typeof b.adult !== "boolean") return { field: "adult" };
  return { name, discord: discord.replace(/^@+/, "").trim(), hours: b.hours, offAir: b.offAir, won: b.won, version: b.version.trim(), adult: b.adult };
}

function mountPassConsent(app, { sbSelect, sbInsert, now = () => Date.now(), loadText = () => require("./pass-agree.js"), hourPass = require("./hour-pass.js") }) {
  const hits = new Map();
  const tooMany = (ip) => {
    const t = now(), arr = (hits.get(ip) || []).filter((x) => t - x < WINDOW_MS);
    arr.push(t); hits.set(ip, arr);
    if (hits.size > 3000) hits.clear();
    return arr.length > LIMIT;
  };
  const down = (res, where, e) => {
    const code = /"code"\s*:\s*"([0-9A-Z]{5,8})"/.exec(String(e?.body || ""))?.[1];
    console.error("pass_agree", where, e?.status || "", code || "");
    return res.status(503).json({ error: "unavailable" });
  };
  // 같은 디스코드 아이디로 낸 보호자 동의서(거둔 것과 지운 것은 빼고 가장 최근 것)
  async function guardianOf(discord) {
    const rows = await sbSelect("guardian_consents", "select=id,student_discord&student_discord=not.is.null&withdrawn_at=is.null&purged_at=is.null&order=id.desc&limit=1000");
    const key = discordKey(discord);
    return rows.find((r) => discordKey(r.student_discord) === key)?.id ?? null;
  }

  app.post("/api/hour-pass/agree", async (req, res) => {
    const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip;
    if (tooMany(ip)) return res.status(429).json({ error: "too_many_requests" });
    if (hourPass.SALE_OPEN !== true) return res.status(409).json({ error: "not_on_sale" });
    const b = readBody(req.body);
    if (b.field) return res.status(400).json({ error: "invalid", field: b.field });
    let doc;
    try { doc = loadText().build(b.hours, b.offAir); } catch (e) { return down(res, "text"); }
    if (!doc) return res.status(400).json({ error: "invalid", field: "hours" });            // 안 파는 시간
    if (!(doc.won > 0) || typeof doc.text !== "string" || !doc.text || !doc.version) return down(res, "text");
    if (doc.won !== b.won || doc.version !== b.version) return res.status(409).json({ error: "version_mismatch" });
    try {
      const guardian = b.adult ? null : await guardianOf(b.discord);
      if (!b.adult && guardian == null) return res.status(409).json({ error: "guardian_required" });
      const at = new Date(now()), keep = new Date(at.getTime() + 9 * 3600_000);
      keep.setUTCFullYear(keep.getUTCFullYear() + KEEP_YEARS);
      const row = await sbInsert("pass_agreements", {
        agreed_at: at.toISOString(), name: b.name, discord: b.discord, hours: b.hours, off_air: b.offAir,
        won: doc.won, version: doc.version, terms_text: doc.text, adult: b.adult, guardian_consent_id: guardian, retention_until: keep.toISOString().slice(0, 10),
      });
      if (!row?.id) return down(res, "insert");
      res.json({ ok: true, id: String(row.id), agreedAt: at.toISOString() });
    } catch (e) { down(res, "db", e); }
  });
}

module.exports = { mountPassConsent, readBody, discordKey };
