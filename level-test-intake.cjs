"use strict";
// ═══════════════ 레벨 테스트 신청 v2 — 입금 먼저 · 날짜 · 시각 일정 (계약 trainer-portal-api §9.64 · §9.61 개정 · 2026-11-09 · 총무 주문 · 오너 「레벨테스트 신청란 개선안 적용해서 지금 작업시작해」) ═══════════════
//   ① /api/apply 가 v2 칸(availWindows 등)을 받으면 검사해서 consults 에 「입금 대기」로 저장(intake_state · deposit_due_at = +48시간)
//   ② 1분마다: 입금 확인(paid_status='paid')된 「입금 대기」 → 「신청 완료」 + 원장 DM 한 장(한 번) · 48시간 지난 「입금 대기」 → 취소하지 않고 원장에게 한 번 알림(§9.64.9 · 오너 결정 12/30)
// ⚠️ 결제 · 판수 · 정산은 읽지도 바꾸지도 않는다. paid 확정은 지금처럼 회계 대조(사람) — 이 모듈은 그 결과만 본다.
// ⚠️ 로그에는 #번호만. 원장 DM 에 연락처 값 · 실명은 쓰지 않는다.
const { overlapsBlocked, dayOfYmd, BLOCKED_TEXT } = require("./lesson-intake.cjs");
const KST = 9 * 3600_000;
const DUE_MS = 48 * 3600_000;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const DAY_KO = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금", sat: "토", sun: "일" };
const BLOCKS = { morning: "오전", afternoon: "오후", evening: "저녁", night: "밤", late: "심야" };   // §9.60.2 와 같은 덩어리
const TIERS = ["브론즈", "실버", "골드", "플래티넘", "크리스탈", "다이아", "마스터", "서바이버", "없음"];
// 크리스탈은 DB 제약(chk_consults_best_tier · 8값)에 없다 — best_tier 는 비우고 tier_note 에 적는다(반장 12/30 · DB 는 바꾸지 않는다)
const NOTE_TIERS = ["크리스탈"], TIER_NOTE_MAX = 40;
// 이미 적힌 메모는 지우지 않고 뒤에 이어 붙인다. 40자를 넘으면 앞 메모 끝을 줄이고 티어는 남긴다
function joinTierNote(prev, tier) {
  const p = String(prev || "").trim();
  if (!tier || p.split(" · ").includes(tier)) return p || null;
  return p ? `${p.slice(0, TIER_NOTE_MAX - tier.length - 3).trim()} · ${tier}` : tier;
}
// 화면 · 알림에 보일 티어 — 적힌 티어가 먼저, 없으면 메모에 적힌 크리스탈
const tierOf = (r) => (r && r.best_tier) || NOTE_TIERS.find((t) => String((r && r.tier_note) || "").split(" · ").includes(t)) || null;
const WD = ["일", "월", "화", "수", "목", "금", "토"];

const kstYmd = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
const hm = (s) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(s || "")); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const wdOf = (ymd) => WD[new Date(ymd + "T00:00:00Z").getUTCDay()];

// 디스코드 아이디 모양 — 새 사용자명(소문자 · 숫자 · _ · . · 2~32자) · 옛 「이름#1234」 · 앞 「@」 허용 · 공백 · 전화번호 모양은 안 됨
function validDiscord(s) {
  const t = String(s || "").trim().replace(/^@/, "");
  if (t.length < 2 || t.length > 40 || /\s/.test(t)) return false;
  if (/^[0-9+\-]{8,}$/.test(t)) return false;   // 전화번호를 디코 칸에 적은 경우
  return /^[A-Za-z0-9_.]{2,32}$/.test(t) || /^[^#@:`]{2,32}#\d{4}$/.test(t);
}

// 화면이 아직 모르는 새 오류 코드의 사람 문구(§9.66.2) — 화면은 자기 문구표를 먼저 쓰고, 없으면 이 message 를 쓴다
const ERROR_TEXT = {
  discord_required: "디스코드 아이디를 적어 주세요. 수업과 첫 연락이 디스코드에서 열려요",
  blocked_time: BLOCKED_TEXT,
  invalid_discord: "디스코드 아이디를 다시 확인해 주세요. 디스코드 설정의 「사용자명」을 그대로 적으면 돼요",
};

// 신청 완료 화면에 실을 연락 길(§9.67 · 오너 11/10 「신청접수할때나한테친추 주시는거까지」) — 값의 정본은 여기 하나(초대 = discord.html 이 현재 초대로 넘긴다)
const CONTACT = Object.freeze({ discordInvite: "https://mriacademy.gg/discord", ownerDiscord: "e_muri" });

// 「입금 뒤 신청」 표시(§9.93 · deposit-first.cjs) — 이 값이 registered_by 에 있으면 입금이 확인될 때까지 신청으로 치지 않는다. 신청이 끝나면 비운다
const HELD_BY = "site_deposit_first";
const isHeld = (r) => !!r && r.registered_by === HELD_BY;
const isHeldUnpaid = (r) => isHeld(r) && r.paid_status !== "paid";
// 돈을 안 받기로 한 신청(charge_type free) — 미입금으로 남지만 입금을 기다리는 신청이 아니다(목록 · 단추 · 통장 짝 · 이틀 알림에서 뺀다)
const isFree = (r) => !!r && r.charge_type === "free";

// 30분 안 같은 사람의 「입금 대기」 신청(§9.66.5) — 게임 닉 · 디코 아이디는 대소문자 무시 · 플랫폼 같음 · 사이트 접수 · 미입금
const DUP_MS = 30 * 60_000;
const lowerKey = (s) => String(s || "").trim().toLowerCase().replace(/^@/, "");
async function findRecentDuplicate(sbSelect, { nick, platform, discord, now }) {
  if (!nick || !platform || !discord) return null;
  const since = new Date(now - DUP_MS).toISOString();
  const rows = await sbSelect("consults", `select=id,game_nick,platform,discord_handle,depositor_name,memo,tier_note,created_at,registered_by&source=eq.site&or=(registered_by.is.null,registered_by.eq.${HELD_BY})`
    + `&intake_state=eq.awaiting_deposit&paid_status=eq.unpaid&platform=eq.${encodeURIComponent(platform)}&created_at=gte.${encodeURIComponent(since)}&order=id.desc&limit=20`);
  return (rows || []).find((r) => lowerKey(r.game_nick) === lowerKey(nick) && lowerKey(r.discord_handle) === lowerKey(discord)) || null;
}

// v2 신청인가 — 화면이 availWindows 를 보내면 v2(옛 화면은 그대로 옛 흐름)
const isV2 = (b) => Array.isArray(b && b.availWindows);

// 검사 → { ok: true, fields } | { error }
function parseV2(b, now) {
  const contactDiscord = String(b.discord || "").trim().slice(0, 40);
  const contactPhone = String(b.phone || "").trim().slice(0, 20);
  // 디스코드 아이디 필수(§9.66 · 오너 11/10 「디코닉이랑 연락처를 안적어두니까연락을할수가없어」 — 수업 · 첫 연락이 디코에서 열린다)
  if (!contactDiscord) return { error: "discord_required" };
  if (!validDiscord(contactDiscord)) return { error: "invalid_discord" };
  const tier = b.bestTier == null || b.bestTier === "" ? null : String(b.bestTier).trim();
  if (tier && !TIERS.includes(tier)) return { error: "invalid_tier" };
  let dmg = null;
  if (b.avgDamage != null && b.avgDamage !== "") {
    dmg = Number(b.avgDamage);
    if (!Number.isInteger(dmg) || dmg < 0 || dmg > 3000) return { error: "invalid_damage" };
  }
  const basis = b.damageBasis == null || b.damageBasis === "" ? null : String(b.damageBasis);
  if (basis && !["ranked", "normal"].includes(basis)) return { error: "invalid_damage" };
  if (dmg != null && !basis) return { error: "invalid_damage" };
  const play = Array.isArray(b.playSlots) ? [...new Set(b.playSlots.map(String))] : [];
  if (!play.length || play.length > 35 || !play.every((k) => { const [d, bl] = k.split(":"); return DAYS.includes(d) && BLOCKS[bl]; })) return { error: "invalid_play_slots" };
  const today = kstYmd(now);
  const last = addDays(today, 6);
  const nowMin = Math.floor(((now + KST) % 86400_000) / 60_000);
  const wins = [];
  for (const w of b.availWindows) {
    const date = String(w && w.date || "");
    const from = hm(w && w.from), to = hm(w && w.to);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > last) return { error: "invalid_avail" };
    if (from == null || to == null || to - from < 60) return { error: "invalid_avail" };   // 60분 이상(레벨 테스트 60~90분)
    if (date === today && from <= nowMin) return { error: "invalid_avail" };
    if (overlapsBlocked(dayOfYmd(date), from, to)) return { error: "blocked_time" };       // 원장 직강 시간(§9.91) — 걸치기만 해도 안 된다
    wins.push({ date, from: w.from, to: w.to });
  }
  const uniq = [...new Map(wins.map((w) => [`${w.date} ${w.from}`, w])).values()].sort((a, c) => `${a.date} ${a.from}`.localeCompare(`${c.date} ${c.from}`));
  if (uniq.length < 2 || uniq.length > 14) return { error: "invalid_avail" };
  return { ok: true, fields: {
    discord_handle: contactDiscord || null, phone: contactPhone || null,
    ...(NOTE_TIERS.includes(tier) ? { best_tier: null, tier_note: tier } : { best_tier: tier }), avg_damage: dmg, damage_basis: basis, play_slots: play, avail_windows: uniq,
    intake_state: "awaiting_deposit", deposit_due_at: new Date(now + DUE_MS).toISOString(),
  } };
}

const windowsText = (ws) => (ws || []).map((w) => `${Number(w.date.slice(5, 7))}/${Number(w.date.slice(8))}(${wdOf(w.date)}) ${w.from}~${w.to}`).join(" · ");
const playText = (ps) => {
  const by = {};
  for (const k of ps || []) { const [d, bl] = k.split(":"); (by[bl] = by[bl] || []).push(DAY_KO[d]); }
  return Object.keys(BLOCKS).filter((bl) => by[bl]).map((bl) => `${by[bl].join("")} ${BLOCKS[bl]}`).join(" · ");
};
// 원장 DM 한 장(입금 확인 뒤)
function confirmedLine(r) {
  const best = tierOf(r);
  const tier = best ? `${best}${r.avg_damage != null ? ` · 평균 딜 ${r.avg_damage}(${r.damage_basis === "normal" ? "일반" : "경쟁전"})` : ""}` : (r.avg_damage != null ? `평균 딜 ${r.avg_damage}(${r.damage_basis === "normal" ? "일반" : "경쟁전"})` : "티어 · 딜 비움");
  return [`✅ 레벨 테스트 신청 완료 · #${r.id} · 입금 확인됨`,
    `닉 ${r.game_nick || "—"}${r.platform ? ` (${r.platform})` : ""}${r.discord_handle ? ` · 디코 ${r.discord_handle}` : " · 연락처 휴대폰"}`,
    `티어 ${tier}`,
    `가능 일정 ${windowsText(r.avail_windows)}`,
    r.play_slots && r.play_slots.length ? `주로 하는 시간 ${playText(r.play_slots)}` : null,
    r.focus ? `고칠 것 ${String(r.focus).replace(/\s+/g, " ").slice(0, 80)}` : null,
    "일정 정해지면 캘린더 등록은 다음 단계예요"].filter(Boolean).join("\n");
}

// 이틀이 지나도 입금 확인이 안 된 신청 — 원장 DM(§9.64.9). 실명은 쓰지 않는다. 입금자 이름 끝에 붙은 번호로 통장에서 찾는다
const unpaidText = (rows) => [rows.length === 1 ? "이틀이 지났는데 입금 확인이 안 됐어. 통장을 확인해 줘" : `이틀이 지났는데 입금 확인이 안 된 신청이 ${rows.length}건 있어. 통장을 확인해 줘`,
  ...rows.map((r) => `· 신청 #${r.id} · 닉 ${r.game_nick || "—"}${r.platform ? ` (${r.platform})` : ""} · 입금자 이름 끝 번호 ${String(r.id % 100).padStart(2, "0")}`),
  "신청은 취소하지 않고 입금 대기로 두었어"].join("\n");

const PAGE = 50;            // 한 번에 읽는 줄 — 끝까지 이어서 읽는다
const ASK_MAX = 20;         // DM 한 통에 담는 신청 수 — 넘으면 다음 번에
// 이틀 알림의 「보내는 중」과 「보냄」을 한 칸(deposit_reminded_at)으로 가른다(§9.64.9) — 보내는 중 = 잡은 시각을 50년 앞당긴 값(1976년쯤) · 보냄 = 보낸 시각
//   보내다가 서버가 꺼져 보내는 중인 채 5분이 지나면 다시 보낸다. 보낸 바로 뒤에 꺼지면 드물게 두 번 갈 수 있다(안 가는 것보다 낫다)
const SENDING_BACK = 50 * 365 * 86400_000, SENDING_RETRY_MS = 5 * 60_000;
const askState = (v, nowMs) => { const t = v ? Date.parse(v) : NaN; return !v ? "none" : t > Date.parse("2000-01-01T00:00:00Z") ? "sent" : nowMs - (t + SENDING_BACK) > SENDING_RETRY_MS ? "stuck" : "sending"; };

// deps: sbSelect, sbPatch, sbInsert, dm(보냈으면 true), ownerDiscordId, now, log
function createLevelTestIntake(deps) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const iso = () => new Date(now()).toISOString();
  let running = false;
  const unsaved = new Map();                                       // 보냈는데 「보냄」을 못 적은 것 — 같은 서버는 다시 보내지 않고 적기만 다시 한다
  // 조건에 맞는 신청을 번호 순으로 끝까지 — 오래 쌓인 신청이 새 신청을 밀어내지 않는다
  async function all(cols, where) {
    const out = [];
    for (let last = 0; ;) {
      const rows = await deps.sbSelect("consults", `select=${cols}&intake_state=eq.awaiting_deposit&${where}&id=gt.${last}&order=id.asc&limit=${PAGE}`);
      out.push(...rows);
      if (rows.length < PAGE) return out;
      last = Number(rows[rows.length - 1].id);
    }
  }
  async function ensureCard(id) {
    try { await deps.sbInsert("consult_cards", { consult_id: id }); } catch (e) { if (!(e && (e.status === 409 || /23505/.test(String(e.body || e.message))))) throw e; }
  }
  // 아직 안 낸 신청인가 — 상담을 마쳤거나(§9.64.8) 사람이 취소했거나 환불한 것은 묻지 않는다
  const UNPAID = "paid_status=eq.unpaid&status=in.(pending,confirmed,scheduled)&done_at=is.null";
  // 기한이 지난 신청을 원장에게 한 번만 알린다(오너 결정 12/30 · 취소하지 않는다). 밀린 것이 여럿이면 한 통으로 묶는다
  async function askOwner() {
    if (!deps.ownerDiscordId) return 0;
    const due = (await all("id,game_nick,platform,charge_type", `${UNPAID}&deposit_due_at=lte.${encodeURIComponent(iso())}`)).filter((r) => !isFree(r));
    const marks = new Map();
    for (let i = 0; i < due.length; i += PAGE)
      for (const c of await deps.sbSelect("consult_cards", `select=consult_id,deposit_reminded_at&consult_id=in.(${due.slice(i, i + PAGE).map((r) => r.id).join(",")})&deposit_reminded_at=not.is.null&limit=${PAGE}`)) marks.set(Number(c.consult_id), c.deposit_reminded_at);
    const mine = [], at = new Date(now() - SENDING_BACK).toISOString();
    // 내가 잡은 표시만 바꾼다 — 다른 서버가 다시 잡은 것은 건드리지 않는다
    const mark = (id, from, to) => deps.sbPatch("consult_cards", `consult_id=eq.${id}&deposit_reminded_at=eq.${encodeURIComponent(from)}`, { deposit_reminded_at: to });
    const undo = async () => { for (const r of mine) await mark(r.id, at, null).catch((e) => log.error(`[level-test] #${r.id} 알림 표시 되돌리기`, e?.status || e?.message)); };
    const save = async (id, from, sentAt) => {
      try { await mark(id, from, sentAt); unsaved.delete(id); } catch (e) { unsaved.set(id, [from, sentAt]); log.error(`[level-test] #${id} 보냄 표시`, e?.status || e?.message); }
    };
    for (const [id, [from, sentAt]] of [...unsaved]) await save(id, from, sentAt);
    const open = (r) => !unsaved.has(Number(r.id)) && ["none", "stuck"].includes(askState(marks.get(Number(r.id)), now()));
    for (const r of due.filter(open).slice(0, ASK_MAX)) {
      try {
        await ensureCard(r.id);                                   // 먼저 잡고 보낸다 — 서버가 둘 떠 있어도 한 번
        const old = marks.get(Number(r.id));
        const got = old ? await mark(r.id, old, at) : await deps.sbPatch("consult_cards", `consult_id=eq.${r.id}&deposit_reminded_at=is.null`, { deposit_reminded_at: at });
        if (Array.isArray(got) && got.length) mine.push(r);
      } catch (e) { log.error(`[level-test] #${r.id}`, e?.status || e?.message); }
    }
    if (!mine.length) return 0;
    let send = [], ok = false;
    try {
      // 읽는 사이에 입금이 확인됐거나 취소된 신청은 뺀다
      const still = new Set((await deps.sbSelect("consults", `select=id&intake_state=eq.awaiting_deposit&${UNPAID}&id=in.(${mine.map((r) => r.id).join(",")})&limit=${PAGE}`)).map((r) => Number(r.id)));
      send = mine.filter((r) => still.has(Number(r.id)));
      ok = !send.length || (await deps.dm(String(deps.ownerDiscordId), unpaidText(send))) === true;
    } catch (e) { log.error("[level-test] 미입금 알림", e?.status || e?.message); }
    if (!ok) { await undo(); return 0; }                           // 못 보냈으면 다음 번에 다시(되돌리기까지 실패하면 5분 뒤 다시)
    for (const r of mine) await save(Number(r.id), at, iso());
    for (const r of send) log.log(`[level-test] #${r.id} 이틀 지남 · 원장에게 알림`);
    return send.length;
  }
  async function tick() {
    if (running) return { skipped: "running" };
    running = true;
    try {
      const rows = await all("id,registered_by,status,done_at,paid_status,intake_state,deposit_due_at,discord_handle,game_nick,platform,best_tier,tier_note,avg_damage,damage_basis,play_slots,avail_windows,focus", "paid_status=eq.paid");
      let confirmed = 0, asked = 0;
      for (const r of rows) {
        if (isHeld(r)) continue;                                   // 「입금 뒤 신청」은 deposit-first.cjs 가 카드까지 보내고 끝낸다
        try {
          const got = await deps.sbPatch("consults", `id=eq.${r.id}&intake_state=eq.awaiting_deposit`, { intake_state: "confirmed", updated_at: iso() });
          if (!(Array.isArray(got) && got.length)) continue;
          await ensureCard(r.id);
          const claim = await deps.sbPatch("consult_cards", `consult_id=eq.${r.id}&confirmed_dm_at=is.null`, { confirmed_dm_at: iso() });
          if (Array.isArray(claim) && claim.length && deps.ownerDiscordId) await deps.dm(String(deps.ownerDiscordId), confirmedLine(r));
          confirmed++; log.log(`[level-test] #${r.id} 신청 완료`);
        } catch (e) { log.error(`[level-test] #${r.id}`, e?.status || e?.message); }
      }
      try { asked = await askOwner(); } catch (e) { log.error("[level-test] 미입금 조회", e?.status || e?.message); }
      return { confirmed, asked };
    } finally { running = false; }
  }
  return { tick };
}

module.exports = { HELD_BY, isHeld, isHeldUnpaid, isFree, askState, SENDING_BACK, DUP_MS, findRecentDuplicate, CONTACT, ERROR_TEXT, validDiscord, DUE_MS, TIERS, tierOf, joinTierNote, BLOCKS, isV2, parseV2, windowsText, playText, confirmedLine, unpaidText, createLevelTestIntake };
