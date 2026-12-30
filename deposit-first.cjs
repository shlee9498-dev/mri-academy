"use strict";
// ═══════════════ 레벨 테스트 「입금 뒤 신청」 (계약 trainer-portal-api §9.93) ═══════════════
// 사이트 신청서로 들어온 레벨 테스트만 — 입금이 확인되기 전에는 신청으로 치지 않는다.
//   입금 전: 신청 카드 · 원장 바로 DM · 「들어왔어」 글 · 상담 일정 카드 · 30분 전 알림 · 아침 요약 · 캘린더 없음 · 시간도 못 잡음
//   입금 뒤: 신청 카드 한 번 + 원장 DM 한 번 → 「신청 완료」. 자동으로 맞았든 · 단추를 눌렀든 · 카드 결제든 1분마다 도는 tick 하나가 끝낸다
// 켜고 끄기 = ops_state 두 줄(행이 없거나 못 읽으면 꺼짐 = 옛 방식)
//   level_test:deposit_first { on: true }  전체 — 하루 한 번 목록 DM 도 같이 켜진다(오너 12/30)
//   level_test:waiting_list { on: false }  목록 DM 만 끌 때
// 새 방식 신청의 표시 = consults.registered_by 가 HELD_BY(신청을 저장할 때 같이 적힌다). 신청이 끝나면 비운다 → 그 뒤로는 보통 사이트 신청과 똑같다.
//   켜기 전에 들어온 신청에는 표시가 없어서 옛 방식 그대로 끝난다.
// ⚠️ 결제 기록(payments)은 만들지 않는다(회계 대조 그대로). 로그에는 신청 번호만 적는다.
const LT = require("./level-test-intake.cjs");
const { HELD_BY, isHeld, isFree, askState, SENDING_BACK } = LT;

const SWITCH_KEY = "level_test:deposit_first", LIST_KEY = "level_test:waiting_list", LIST_SENT_KEY = "level_test:waiting_list:sent";
const cardKey = (id) => `level_test:card:${Number(id)}`;          // 입금 전에 붙잡아 둔 신청 카드
const APPLY_TYPE = "레벨 테스트";
const PENDING_TEXT = "아직 신청 전이에요. 입금이 확인되면 신청이 끝나요";
const SAVE_FAILED_TEXT = "신청을 저장하지 못했어요. 아직 입금하지 말고 잠시 뒤 다시 눌러 주세요";
const BUTTON_RE = /^ltpaid:(?:no|(ask|yes):(\d{1,12}):(\d{1,15}))$/;
const LIST_HOURS = [13, 18];                                       // KST 13시부터 18시 전까지
const LIST_DAYS = 7;                                               // 신청한 날부터 7일 뒤까지 목록에 넣는다(한국 날짜). 그 뒤에도 신청 기록과 통장 글 단추는 그대로다
const PAGE = 50, ATTACH_MAX = 25, LIST_MAX = 20;                    // 25 = 디스코드 글 하나에 달 수 있는 단추 수
const OPEN = "paid_status=eq.unpaid&status=in.(pending,confirmed,scheduled)&done_at=is.null";
const WAIT_COLS = "id,game_nick,platform,depositor_name,created_at,registered_by,charge_type";
const FULL_COLS = "id,student_name,phone,status,paid_status,intake_state,registered_by,created_at,discord_handle,game_nick,platform,best_tier,tier_note,avg_damage,damage_basis,play_slots,avail_windows,focus,memo";

const enc = encodeURIComponent;
const one = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
const kst = (ms) => new Date(ms + 9 * 3600_000);
const kstDay = (ms) => Math.floor((ms + 9 * 3600_000) / 86400_000);   // 한국 날짜 번호
const kstHm = (iso) => { const t = Date.parse(iso || ""); if (!Number.isFinite(t)) return ""; const d = kst(t); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const nickOf = (r) => one(r.game_nick, 30) || "닉 없음";
const payerOf = (r) => one(r.depositor_name, 30) || "없음";
const agoText = (iso, nowMs) => { const h = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 3600_000)); return h < 48 ? `${h}시간째` : `${Math.floor(h / 24)}일째`; };

// ═══════════════ 순수 함수 (scripts/deposit-first.test.cjs) ═══════════════
// 붙잡아 둔 카드 → 내보낼 카드. 「입금 대기」라고 적힌 칸 이름을 고치고 맨 위에 입금 상태를 단다
function readyCard(embed, id, paid) {
  const fields = (Array.isArray(embed.fields) ? embed.fields : []).map((f) => (f.name === "📅 가능 일정(입금 대기)" && paid ? { ...f, name: "📅 가능 일정" } : f));
  return { ...embed, fields: [{ name: "입금 상태", value: `${paid ? "✅ 입금 확인" : "입금 확인 전"} · 신청 #${Number(id)}`, inline: false }, ...fields].slice(0, 25) };
}
// 붙잡아 둔 카드를 못 찾았을 때 — 신청 줄에 있는 값으로 짧게
function cardFromRow(r) {
  const f = (name, value, inline = true) => ({ name, value: one(value, 900) || "—", inline });
  return { title: `📥 새 수강 신청 — ${one(r.student_name, 30)}`, color: 0xf5c518, timestamp: r.created_at, footer: { text: "MRI ACADEMY 온라인 신청" }, fields: [
    f("신청 구분", APPLY_TYPE), f("플랫폼/닉", `${one(r.platform, 10)} / ${one(r.game_nick, 40)}`),
    f("📝 신청자가 적은 최고 티어 · 딜", `${LT.tierOf(r) || "—"}${r.avg_damage != null ? ` · 평균 딜 ${r.avg_damage}` : ""}`),
    f("📅 가능 일정", LT.windowsText(r.avail_windows), false), f("집중 교정", r.focus, false),
    f("💬 디스코드 아이디", r.discord_handle), f("📞 연락처", r.phone), f("메모", r.memo, false)] };
}
// 신청 단추들 — 한 줄에 다섯 개
function waitButtons(rows, alertId, max) {
  const btns = rows.slice(0, max).map((r) => ({ type: 2, style: 2, label: `#${r.id} ${nickOf(r)} · ${payerOf(r)}`.slice(0, 80), custom_id: `ltpaid:ask:${Number(r.id)}:${Number(alertId) || 0}` }));
  const out = [];
  for (let i = 0; i < btns.length; i += 5) out.push({ type: 1, components: btns.slice(i, i + 5) });
  return out;
}
function listText(rows, nowMs) {
  return [`입금을 기다리는 레벨테스트 신청이 ${rows.length}건 있어`,
    ...rows.slice(0, LIST_MAX).map((r) => `· 신청 #${r.id} · 닉 ${nickOf(r)} · 입금자 이름 ${payerOf(r)} · ${agoText(r.created_at, nowMs)}${kstDay(nowMs) - kstDay(Date.parse(r.created_at)) >= LIST_DAYS ? " · 내일부터 목록에서 빠져" : ""}`),
    ...(rows.length > LIST_MAX ? [`외 ${rows.length - LIST_MAX}건`] : []),
    "통장에 들어온 분이 있으면 눌러 줘"].join("\n");
}

// ═══════════════ 돌리기 ═══════════════
// deps: sbSelect, sbPatch, sbInsert, stateGet · stateSet(실패하면 던지는 짝), dm(id, 글 | { content, components }) → bool,
//       post(웹훅 본문) → bool, ownerId() → 오너 디스코드 id, fee() → 레벨 테스트비, now, log
function createDepositFirst(deps) {
  const { sbSelect, sbPatch, sbInsert } = deps;
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const iso = (ms = now()) => new Date(ms).toISOString();
  const why = (e) => e?.status || e?.message;
  const owner = () => String((deps.ownerId && deps.ownerId()) || "");
  const unsaved = new Map();                                       // 보냈는데 「보냄」을 못 적은 것 — 다시 보내지 않고 적기만 다시 한다
  const pressing = new Set();                                      // 지금 입금 확인을 처리하는 신청
  let running = false;

  // 켜짐 true · 꺼짐 false · 못 읽음 null
  async function sw() {
    try { return (await deps.stateGet(SWITCH_KEY))?.on === true; } catch (e) { log.error("[deposit-first] 스위치 읽기", why(e)); return null; }
  }

  // 신청 화면이 단추 글을 고를 때 묻는다 — 누구나 부를 수 있어 30초 동안은 읽은 값을 다시 쓴다
  let seen = null;
  async function isOpen() {
    if (!seen || now() - seen.at >= 30_000) seen = { at: now(), on: (await sw()) === true };
    return seen.on;
  }

  // ── 신청이 들어올 때(server.js /api/apply) ──
  const wants = async (applyType) => String(applyType || "").trim() === APPLY_TYPE && (await sw()) === true;
  // 카드를 붙잡아 둔다. 못 적어도 신청은 그대로 받는다(카드는 신청 줄로 짧게 만든다)
  async function hold(id, embed) {
    try { await deps.stateSet(cardKey(id), { embed }); } catch (e) { log.error(`[deposit-first] #${id} 카드 보관`, why(e)); }
  }
  // 신청을 저장하지 못했다 — 오너에게. 실명 · 전화번호는 쓰지 않는다
  async function saveFailed({ nick, discord }) {
    const text = `⚠️ 레벨테스트 신청을 저장하지 못했어 · 닉 ${one(nick, 40) || "없음"} · 디코 ${one(discord, 40) || "없음"}\n손님 화면에는 입금하지 말고 다시 눌러 달라고 나갔어`;
    try { if (owner() && (await deps.dm(owner(), text)) === true) return true; } catch (e) { log.error("[deposit-first] 저장 실패 알림", why(e)); }
    try { return (await deps.post({ content: "⚠️ 레벨테스트 신청을 저장하지 못했어. 서버 기록을 확인해 줘" })) === true; } catch (e) { log.error("[deposit-first] 저장 실패 알림", why(e)); return false; }
  }

  // ── 한 번만 보내기 — 먼저 잡고(보내는 중 = 50년 앞당긴 시각) 보낸 뒤 「보냄」으로. 실패하면 풀어서 다음 번에 다시 ──
  //   보내다가 서버가 꺼지면 5분 뒤 다시 보낸다. 보낸 바로 뒤에 꺼지면 드물게 두 번 갈 수 있다(안 가는 것보다 낫다 · §9.64.9 와 같은 방식)
  //   → "now" 방금 보냄 · "sent" 이미 보냄 · "busy" 다른 서버가 보내는 중 · "failed"
  async function once(id, col, cur, send) {
    const key = `${id}:${col}`;
    const mark = (from, to) => sbPatch("consult_cards", `consult_id=eq.${id}&${from ? `${col}=eq.${enc(from)}` : `${col}=is.null`}`, { [col]: to });
    if (unsaved.has(key)) { const [from, at] = unsaved.get(key); await mark(from, at); unsaved.delete(key); return "sent"; }
    const s = askState(cur, now());
    if (s === "sent") return "sent";
    if (s === "sending") return "busy";
    const held = iso(now() - SENDING_BACK);
    const got = await mark(cur || null, held);
    if (!(Array.isArray(got) && got.length)) return "busy";
    let ok = false;
    try { ok = (await send()) === true; } catch (e) { log.error(`[deposit-first] #${id} 보내기`, why(e)); }
    if (!ok) { await mark(held, null).catch((e) => log.error(`[deposit-first] #${id} 표시 되돌리기`, why(e))); return "failed"; }
    const at = iso();
    try { await mark(held, at); } catch (e) { unsaved.set(key, [held, at]); log.error(`[deposit-first] #${id} 보냄 표시`, why(e)); }
    return "now";
  }
  async function postCard(r, paid) {
    let saved = null;
    try { saved = await deps.stateGet(cardKey(r.id)); } catch (e) { log.error(`[deposit-first] #${r.id} 카드 읽기`, why(e)); }
    return deps.post({ embeds: [readyCard(saved && saved.embed ? saved.embed : cardFromRow(r), r.id, paid)] });
  }
  // 표시를 비우고 붙잡아 둔 카드(연락처가 들어 있다)를 지운다
  async function release(r, where) {
    const got = await sbPatch("consults", `id=eq.${r.id}&registered_by=eq.${enc(HELD_BY)}&${where}`, { registered_by: null, updated_at: iso() });
    if (Array.isArray(got) && got.length) await deps.stateSet(cardKey(r.id), { sent: iso() }).catch((e) => log.error(`[deposit-first] #${r.id} 카드 비우기`, why(e)));
  }

  async function heldRows(where) {
    const out = [];
    for (let last = 0; ;) {
      const rows = await sbSelect("consults", `select=${FULL_COLS}&registered_by=eq.${enc(HELD_BY)}&status=neq.cancelled&${where}&id=gt.${last}&order=id.asc&limit=${PAGE}`);
      out.push(...rows);
      if (rows.length < PAGE) return out;
      last = Number(rows[rows.length - 1].id);
    }
  }
  async function cardRow(id) {
    const read = async () => (await sbSelect("consult_cards", `select=consult_id,intake_notified_at,confirmed_dm_at,welcome_dm_at&consult_id=eq.${id}&limit=1`))[0];
    const c = await read();
    if (c) return c;
    try { await sbInsert("consult_cards", { consult_id: id }); } catch (e) { if (!(e && (e.status === 409 || /23505/.test(String(e.body || e.message))))) throw e; }
    return (await read()) || { consult_id: id };
  }

  // 입금이 확인된 신청 끝내기 — 카드와 원장 DM 은 따로 보낸다(하나가 막혀도 다른 하나는 간다). 둘 다 갔을 때만 표시를 비운다
  async function finish(r) {
    const c = await cardRow(r.id);
    const card = await once(r.id, "intake_notified_at", c.intake_notified_at, () => postCard(r, true));
    const line = LT.confirmedLine(r) + (c.welcome_dm_at ? "\n이미 MRI 서버에 들어와 있어요" : "");
    const dm = owner() ? await once(r.id, "confirmed_dm_at", c.confirmed_dm_at, () => deps.dm(owner(), line)) : "sent";
    const done = (x) => x === "now" || x === "sent";
    if (done(card) && r.intake_state === "awaiting_deposit") await sbPatch("consults", `id=eq.${r.id}&intake_state=eq.awaiting_deposit`, { intake_state: "confirmed", updated_at: iso() });
    if (!done(card) || !done(dm)) return false;
    await release(r, "paid_status=eq.paid");
    log.log(`[deposit-first] #${r.id} 신청 완료`);
    return true;
  }
  // 스위치를 끈 뒤 — 붙잡아 둔 입금 전 신청을 옛 방식으로 돌려보낸다(카드와 원장 글을 늦게라도 한 번)
  async function backToOld(r) {
    const c = await cardRow(r.id);
    const card = await once(r.id, "intake_notified_at", c.intake_notified_at, () => postCard(r, false));
    if (card !== "now" && card !== "sent") return false;
    if (card === "now" && owner()) await deps.dm(owner(), `📥 레벨테스트 신청 #${r.id} · 닉 ${nickOf(r)} · 입금 확인 전\n입금 뒤 신청을 꺼서 늦게 알려`);
    await release(r, "paid_status=neq.paid");
    log.log(`[deposit-first] #${r.id} 옛 방식으로`);
    return true;
  }

  // ── 기다리는 신청 ── 켜기 전에 들어온 입금 전 신청도 같이 보여 준다(누르면 옛 방식대로 끝난다). 주말반 · 통합반은 kind 가 달라 안 들어온다
  const waiting = (order, where = "") => sbSelect("consults", `select=${WAIT_COLS}&source=eq.site&kind=eq.consult&intake_state=eq.awaiting_deposit&${OPEN}${where}&order=id.${order}&limit=200`).then((l) => l.filter((r) => !isFree(r)));

  // 통장 글(bank-match.cjs)에 기다리는 신청 단추를 단다 — 저절로 짝을 짓지 않는다. 꺼져 있거나 해당 없으면 받은 그대로
  //   pick = 이름만 맞아 이어 둔 상담 번호(맨 앞에 보인다) · 없으면 null
  async function attach({ alert, pick = null, text, components = [] }) {
    const same = { text, components };
    try {
      const max = Math.min(ATTACH_MAX, (5 - components.length) * 5);
      if (max <= 0 || Number(alert.amount) !== Number(await deps.fee()) || (await sw()) !== true) return same;
      const rows = await waiting("desc"), first = rows.find((r) => Number(r.id) === Number(pick));
      if (!rows.length || (pick && !first)) return same;           // 이어 둔 상담이 이미 끝났으면 다른 신청에 쓰라고 하지 않는다
      const list = first ? [first, ...rows.filter((r) => r !== first)] : rows;
      const base = first ? text.replace("→ 상담 진행해 주세요", "→ 아직 입금 확인 전이에요. 맞으면 아래 단추를 눌러 주세요") : text;
      return { text: `${base}\n→ 입금을 기다리는 레벨테스트 신청 ${rows.length}건${rows.length > max ? ` 가운데 ${max}건` : ""}이에요. 이 입금이 맞는 분을 눌러 주세요`,
        components: [...components, ...waitButtons(list, alert.id, max)] };
    } catch (e) { log.error("[deposit-first] 단추 달기", why(e)); return same; }
  }

  // ── 「입금 확인」 단추 — 오너만 · 한 번 더 확인받는다 ──
  const readConsult = async (id) => (await sbSelect("consults", `select=${WAIT_COLS},status,done_at,paid_status,intake_state,source,kind&id=eq.${Number(id)}&limit=1`))[0] || null;
  const readAlert = async (id) => (await sbSelect("bank_alerts", `select=id,amount,direction,counterparty,occurred_at,posted_at,received_at,match_status,match_kind,match_ref&id=eq.${Number(id)}&limit=1`))[0] || null;
  // 바꿔도 되는 신청인가 — 안 되면 까닭
  const blocked = (r) => (!r || r.source !== "site" || r.kind !== "consult" ? "그 신청을 찾지 못했어요"
    : isFree(r) ? `돈을 안 받기로 한 신청이라 바꾸지 않았어요 · #${r.id}`
    : r.paid_status === "paid" ? `이미 입금 확인된 신청이에요 · #${r.id}`
      : r.paid_status !== "unpaid" || r.intake_state !== "awaiting_deposit" || r.done_at || !["pending", "confirmed", "scheduled"].includes(r.status) ? `취소됐거나 끝난 신청이라 바꾸지 않았어요 · #${r.id}` : null);
  // 이 입금을 이 신청에 써도 되는가 — 다른 신청에 이미 쓴 돈이면 까닭
  async function alertBlocked(a, id) {
    if (!a || a.direction !== "in") return "그 입금 기록을 찾지 못했어요";
    if (Number(a.amount) !== Number(await deps.fee())) return `레벨테스트 금액과 다른 입금이에요 · ${won(a.amount)}`;
    if (!a.match_kind || (a.match_kind === "consult" && Number(a.match_ref) === Number(id))) return null;
    const other = a.match_kind === "consult" ? await readConsult(a.match_ref) : null;
    return other && other.paid_status === "unpaid" ? null : "이 입금은 이미 다른 신청에 쓰였어요";
  }
  async function ask(id, alertId) {
    const r = await readConsult(id), stop = blocked(r);
    if (stop) return { content: stop, components: [] };
    const a = alertId ? await readAlert(alertId) : null;
    const no = alertId ? await alertBlocked(a, id) : null;
    if (no) return { content: no, components: [] };
    const when = a ? kstHm(a.occurred_at || a.posted_at || a.received_at) : "";
    return { content: [`신청 #${r.id} · 닉 ${nickOf(r)}${r.platform ? ` (${one(r.platform, 10)})` : ""} · 입금자 이름 ${payerOf(r)}`,
      a ? `통장 입금 ${won(a.amount)} · ${one(a.counterparty, 20) || "보낸 분 이름 없음"}${when ? ` · ${when}` : ""}` : `받을 금액 ${won(await deps.fee())} · 통장에 들어왔는지 먼저 봐 주세요`,
      "이 신청을 입금 확인으로 바꿀까요?"].join("\n"),
    components: [{ type: 1, components: [
      { type: 2, style: 3, label: "맞아요, 입금 확인", custom_id: `ltpaid:yes:${r.id}:${Number(alertId) || 0}` },
      { type: 2, style: 2, label: "아니에요", custom_id: "ltpaid:no" }] }] };
  }
  async function confirm(id, alertId) {
    const r = await readConsult(id), stop = blocked(r);
    if (stop) return { content: stop, components: [] };
    let undo = null;
    if (alertId) {                                                 // 입금 한 건은 신청 하나에만 — 먼저 입금 줄을 이 신청에 잇는다
      const a = await readAlert(alertId), no = await alertBlocked(a, id);
      if (no) return { content: no, components: [] };
      const from = a.match_kind ? `match_kind=eq.${enc(a.match_kind)}&match_ref=eq.${Number(a.match_ref)}` : "match_kind=is.null";
      const got = await sbPatch("bank_alerts", `id=eq.${Number(alertId)}&${from}`, { match_status: "matched", match_kind: "consult", match_ref: Number(id) });
      if (!(Array.isArray(got) && got.length)) return { content: "그 사이 이 입금의 짝이 바뀌었어요. 통장 글에서 다시 눌러 주세요", components: [] };
      undo = () => sbPatch("bank_alerts", `id=eq.${Number(alertId)}&match_kind=eq.consult&match_ref=eq.${Number(id)}`, { match_status: a.match_status, match_kind: a.match_kind, match_ref: a.match_ref })
        .catch((e) => log.error(`[deposit-first] #${id} 입금 짝 되돌리기`, why(e)));
    }
    let got;
    try { got = await sbPatch("consults", `id=eq.${Number(id)}&intake_state=eq.awaiting_deposit&${OPEN}`, { paid_status: "paid", updated_at: iso() }); }
    catch (e) { if (undo) await undo(); throw e; }
    if (!(Array.isArray(got) && got.length)) {
      const cur = await readConsult(id);
      if (undo && !(cur && cur.paid_status === "paid")) await undo();
      return { content: blocked(cur) || "바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요", components: [] };
    }
    log.log(`[deposit-first] #${id} 입금 확인(단추)${alertId ? ` alert=${alertId}` : ""}`);
    return { content: `✅ 신청 #${id} 입금을 확인했어요. ${isHeld(r) ? "신청 카드와 완료 글이 곧 올라가요" : "완료 글이 곧 와요"}`, components: [], done: true };
  }
  // → { ephemeral } | { asked: { content, components } } | { content, components }
  async function onButton({ customId, userId }) {
    const m = BUTTON_RE.exec(String(customId || ""));
    if (!m) return null;
    if (!owner() || String(userId) !== owner()) return { ephemeral: "원장만 누를 수 있어요" };
    if (!m[1]) return { content: "바꾸지 않았어요", components: [] };
    const id = Number(m[2]), alertId = Number(m[3]);
    if (m[1] === "ask") return { asked: await ask(id, alertId) };
    if (pressing.has(id)) return { ephemeral: "이 신청을 처리하고 있어요. 잠시만 기다려 주세요" };
    pressing.add(id);
    try { return await confirm(id, alertId); } finally { pressing.delete(id); }
  }
  async function handle(itx) {
    if (!itx.isButton?.() || !BUTTON_RE.test(String(itx.customId || ""))) return;
    try { await itx.deferUpdate(); } catch (e) { log.error("[deposit-first] defer", why(e)); return; }
    try {
      const r = await onButton({ customId: itx.customId, userId: itx.user?.id });
      if (!r) return;
      if (r.ephemeral) { await itx.followUp({ content: r.ephemeral, ephemeral: true }); return; }
      if (r.asked) { await itx.followUp(r.asked); return; }         // 통장 글은 그대로 두고 확인 글을 따로 보낸다
      if (r.done) tick().catch((e) => log.error("[deposit-first] tick", why(e)));
      await itx.editReply({ content: r.content, components: r.components });
    } catch (e) {
      log.error("[deposit-first] 단추", why(e));
      try { await itx.followUp({ content: "처리하지 못했어요. 잠시 뒤 다시 눌러 주세요", ephemeral: true }); } catch (_) {}
    }
  }

  // ── 하루 한 번 목록 DM ── 새 방식이 켜져 있을 때 tick 이 부른다 · 기다리는 분이 있을 때만 · 낮에 한 번. 서버가 둘이어도 한 통
  async function dailyList() {
    const t = kst(now()), h = t.getUTCHours(), day = t.toISOString().slice(0, 10);
    if (h < LIST_HOURS[0] || h >= LIST_HOURS[1] || !owner() || (await deps.stateGet(LIST_KEY))?.on === false) return 0;
    const prev = await deps.stateGet(LIST_SENT_KEY);
    if (prev && prev.day === day) return 0;
    const rows = await waiting("asc", `&created_at=gte.${enc(iso((kstDay(now()) - LIST_DAYS) * 86400_000 - 9 * 3600_000))}`);
    if (!rows.length) return 0;
    const put = (from, to) => sbPatch("ops_state", `key=eq.${enc(LIST_SENT_KEY)}&value->>day=eq.${enc(from)}`, { value: { day: to }, updated_at: iso() });
    if (prev) { const got = await put(prev.day, day); if (!(Array.isArray(got) && got.length)) return 0; }
    else try { await sbInsert("ops_state", { key: LIST_SENT_KEY, value: { day }, updated_at: iso() }); } catch (e) { if (e && e.status === 409) return 0; throw e; }
    let ok = false;
    try { ok = (await deps.dm(owner(), { content: listText(rows, now()), components: waitButtons(rows, 0, LIST_MAX) })) === true; } catch (e) { log.error("[deposit-first] 목록", why(e)); }
    if (!ok) { await put(day, (prev && prev.day) || "none"); return 0; }
    return rows.length;
  }

  async function tick() {
    if (running) return { skipped: "running" };
    running = true;
    const out = { done: 0, back: 0, listed: 0 };
    const each = async (rows, fn, key) => { for (const r of rows) { try { if (await fn(r)) out[key]++; } catch (e) { log.error(`[deposit-first] #${r.id}`, why(e)); } } };
    try {
      await each(await heldRows("paid_status=eq.paid"), finish, "done");
      const on = await sw();
      if (on === false) await each(await heldRows("paid_status=eq.unpaid"), backToOld, "back");
      else if (on === true) { try { out.listed = await dailyList(); } catch (e) { log.error("[deposit-first] 목록", why(e)); } }
      return out;
    } finally { running = false; }
  }
  return { isOpen, wants, hold, saveFailed, attach, onButton, handle, dailyList, tick };
}

module.exports = { SWITCH_KEY, LIST_KEY, LIST_SENT_KEY, cardKey, PENDING_TEXT, SAVE_FAILED_TEXT, BUTTON_RE, readyCard, cardFromRow, waitButtons, listText, createDepositFirst };
