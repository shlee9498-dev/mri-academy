"use strict";
// ═══════════════ 킬내기 상금 — 내 상금 · 지급 요청 · 오너 지급 완료 (docs/killrace-api.md §1.20 · 원장 §1.19 · DDL §73) ═══════════════
// 소관 GmI(카지노 트랙 휴면 중 MRIacademy 대행 · 지휘 10/9 「앱부터」). 은행 창구처럼: 선수가 번호표(지급 요청)를 뽑으면 오너에게 알림이 가고,
// 오너가 직접 송금한 뒤 「지급 완료」 도장을 찍는다. **이 모듈은 돈을 움직이지 않는다** — 원장 줄과 알림만 쓴다. 계좌는 어디에도 없다.
// 선수 = 킬내기 앱 토큰(aud:"killrace") → 앱 회원(killrace_members · §70)의 연결 계정. 오너 = 사이트 로그인 + MRI_OWNER_ID.
// 원장 줄은 지우지 않는다(§73 방아쇠). 바꾸는 것은 요청 줄의 상태(requested → paid / cancelled) · 알림 시각 · 메모뿐이다.
// ⚠️ 응답 · 로그에 디스코드 번호 · PUBG 계정 번호를 싣지 않는다(사람 = key · 스팀 닉).

const { loadEffectiveMerge, aliasGroupOf, followMergeRoot } = require("./killrace-identity.cjs");

const MIN_REQUEST = 30000;                 // 10/7 오너 「3만원 채우면」 — 잔액이 이 이상일 때만 요청이 열린다
const LEDGER = "killrace_prize_ledger";
const VERIFY = "killrace_prize_verifications";   // §74 — 회원 · 계정 한 쌍을 진행자가 확인했다는 표시
const LEDGER_COLS = "id,kind,platform,account_id,ign,event_id,reason,amount,status,source,requested_at,request_notified_at,paid_at,paid_notified_at,cancelled_at,memo,created_at";
const won = (n) => `${Number(n || 0).toLocaleString("en-US")}원`;
// 상금 1건 상한(§1.34 · 10/12 변호사 검토 · 오너 「상금들은 다 5만원 이하로」) — 1인 · 1회차 · 1사유 적립 한 줄이 이 값을 넘으면 거절.
//   5만 원 넘는 기타소득은 원천징수 · 주민번호 · 신고가 붙는다. DB 제약 killrace_prize_ledger_accrue_cap(§80 · NOT VALID)이 같은 선을 한 번 더 막는다.
//   그 전에 쌓인 넘는 줄(5회 대승배 2줄)은 그대로 두고 「과세최저한 적용」 표시만 한다(10/12 세무사 답 · 오너 「한 번에 전액 + 증빙 보관」 · §1.37) —
//   대회 상금은 80% 필요경비라 10만 원 상금의 소득금액 2만 원 = 건별 5만 원 과세최저한 이하. 금액 그대로 · 나눠 보내지 않는다(1건 = 한 번에 송금).
const ACCRUE_MAX = 50000;
const CAP_MESSAGE = "상금은 1인 1건 5만 원까지예요";
// 적립 한 줄 넣기 전 검사 — 통과 null · 아니면 { status: 400, code, message }. 적립을 넣는 길(지금은 오너 · 세션 SQL 뿐)은 이 함수를 먼저 부른다
function accrueCheck(amount) {
  const a = Number(amount);
  if (!Number.isInteger(a) || a <= 0) return { status: 400, code: "bad_amount", message: "금액을 다시 한 번 볼까요?" };
  if (a > ACCRUE_MAX) return { status: 400, code: "prize_cap", message: CAP_MESSAGE };
  return null;
}
// 상한 전에 쌓인 넘는 적립 줄 — 지우거나 고치지 않고 표시만(§1.37 과세최저한 적용 · 전액 한 번에)
const needsTax = (r) => !!r && r.kind === "accrue" && (Number(r.amount) || 0) > ACCRUE_MAX;
const TAX_NOTE = Object.freeze({ code: "below_threshold", label: "과세최저한 적용(대회 상금 80% 필요경비) · 전액 지급" });

// ═══════════════ 순수 함수 (scripts/killrace-prize.test.cjs) ═══════════════
// 한 사람의 원장 줄 → 잔액 · 열린 요청 · 요청 가능 여부. 잔액 = 적립 합 − 지급완료 합(보기 killrace_prize_balance 와 같은 식)
function summarize(rows, min = MIN_REQUEST, verified = true) {
  let accrued = 0, paid = 0, open = null;
  for (const r of rows || []) {
    const a = Number(r.amount) || 0;
    if (r.kind === "accrue") accrued += a;
    else if (r.kind === "payout" && r.status === "paid") paid += a;
    else if (r.kind === "payout" && r.status === "requested") open = { id: r.id, amount: a, at: r.requested_at };
  }
  const balance = accrued - paid;
  // 잠김 이유 하나 — 열린 요청 → 본인 확인 전 → 3만 원 미만 순(화면은 verified · short 로 둘 다 보일 수 있다)
  let reason = null;
  if (open) reason = "open_request";
  else if (!verified) reason = "not_verified";
  else if (balance < min) reason = "below_min";
  return { accrued, paid, balance, open, min, verified: !!verified, canRequest: !reason, reason, short: Math.max(0, min - balance) };
}

// 화면에 보일 줄 — 적립(회차 · 사유 · +금액) · 지급(요청 · 완료 · 취소 · 시각). 최근 것 먼저
function lineView(r, eventNames = {}) {
  const ev = r.event_id == null ? null : Number(r.event_id);
  const base = { kind: r.kind, amount: Number(r.amount) || 0, event: ev, eventName: ev != null ? eventNames[ev] || null : null, at: r.paid_at || r.cancelled_at || r.requested_at || r.created_at };
  if (r.kind === "accrue") return needsTax(r) ? { ...base, reason: r.reason || null, taxNote: TAX_NOTE } : { ...base, reason: r.reason || null };
  return { ...base, status: r.status, requestedAt: r.requested_at || null, paidAt: r.paid_at || null };
}
const byAtDesc = (a, b) => String(b.at).localeCompare(String(a.at));

// 오너 알림 글(운영진 DM · 반말 · 돈 문구라 이모지 · 느낌표 없음) — 닉 · 금액 · 회차별 적립 · 요청한 디스코드 이름
function ownerRequestText({ ign, amount, perEvent, requester }) {
  const lines = (perEvent || []).map((e) => `· ${e.name || `${e.event}회`} ${won(e.amount)}`);
  return [`[킬내기 상금] 지급 요청 · ${ign} · ${won(amount)}`, ...lines,
    `요청한 디스코드: ${requester || "(이름 없음)"}`, "송금한 뒤 상금 지급 대기 목록에서 「지급 완료」를 눌러 줘"].join("\n");
}
// 선수 알림 글(수강생 · 외부 대상 · ~요체 · 돈 문구라 느낌표 · 이모지 없음)
const playerPaidText = ({ amount }) => `킬내기 상금 ${won(amount)} 지급 완료됐어요. 기록은 킬내기 앱 「내 상금」에서 볼 수 있어요`;

// 회차별 적립 합(알림 · 오너 목록용)
function perEventOf(rows, eventNames = {}) {
  const m = new Map();
  for (const r of rows || []) if (r.kind === "accrue") m.set(Number(r.event_id), (m.get(Number(r.event_id)) || 0) + (Number(r.amount) || 0));
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([event, amount]) => ({ event, name: eventNames[event] || null, amount }));
}

// deps: sbSelect · sbInsert · sbPatch · userOf(req) → { id, name } | null(킬내기 토큰) · memberOf(discordId) · isOwner(req)
//       keyOf(accountId) · notifyOwner(text) · notifyUser(discordId, text) → Promise(true/false) · now · log
function createPrize(deps) {
  const { sbSelect, sbInsert, sbPatch, userOf, memberOf, isOwner, keyOf } = deps;
  const sbDelete = deps.sbDelete || (async () => []);
  // 본인 확인을 누를 수 있는 사람 = 오너 · 진행자 키(지휘가 정한 관리자) — 진행자 키는 이름(by)을 같이 받는다
  const isHost = deps.isHost || (() => false);
  const notifyOwner = deps.notifyOwner || (async () => false);
  const notifyUser = deps.notifyUser || (async () => false);
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const enc = encodeURIComponent;
  const fail = (res, status, code) => res.status(status).json({ error: { code } });
  const isDup = (e) => !!e && (e.status === 409 || /23505/.test(String(e.body || e.message || "")));
  const isMissing = (e) => !!e && (e.status === 404 || /PGRST205|42P01/.test(String(e.body || e.message || "")));
  const failErr = (res, e, where) => {
    if (isMissing(e)) return fail(res, 503, "table_missing");
    log.warn(`[killrace-prize] ${where} failed`, String((e && e.message) || e).slice(0, 80));
    return fail(res, 500, "error");
  };

  async function eventNames() {
    const rows = await sbSelect("event_defs", "select=id,name&order=id.asc&limit=500").catch(() => []);
    return Object.fromEntries(rows.map((r) => [Number(r.id), r.name]));
  }
  const rowsOf = async (platform, accountId) => {
    if (platform === "steam" && accountId) {
      const { merge } = await loadEffectiveMerge(sbSelect);
      const group = aliasGroupOf(accountId, merge);
      if (group.length > 1) {
        return sbSelect(LEDGER, `select=${LEDGER_COLS}&platform=eq.${enc(platform)}&account_id=in.(${group.map(enc).join(",")})&order=created_at.asc,id.asc&limit=500`);
      }
    }
    return sbSelect(LEDGER, `select=${LEDGER_COLS}&platform=eq.${enc(platform)}&account_id=eq.${enc(accountId)}&order=created_at.asc,id.asc&limit=500`);
  };

  // 회원 줄의 지금 연결 계정이 확인됐나 — 확인 줄의 계정까지 같아야 한다(다른 계정으로 다시 연결하면 다시 잠긴다)
  async function verifiedOf(member) {
    if (!member || !member.account_id) return false;
    const v = await sbSelect(VERIFY, `select=member_id,platform,account_id&member_id=eq.${member.id}&limit=1`);
    return !!(v[0] && v[0].platform === member.platform && v[0].account_id === member.account_id);
  }

  // 로그인 선수 → 회원 줄(연결 계정). 없으면 { error }
  async function playerOf(req) {
    const u = userOf(req);
    if (!u) return { status: 401, code: "login_required" };
    const m = await memberOf(u.id);
    if (!m) return { status: 403, code: "not_member" };
    if (!m.account_id) return { status: 409, code: "not_linked" };
    return { user: u, member: m };
  }

  // GET /api/killrace/me/prize — 내 상금(줄 · 잔액 · 요청 가능 여부)
  async function getMine(req, res) {
    try {
      const p = await playerOf(req);
      if (p.code === "not_linked") return res.json({ linked: false, ign: null, ...summarize([], MIN_REQUEST, false), canRequest: false, reason: "not_linked", lines: [] });
      if (p.code) return fail(res, p.status, p.code);
      const [rows, names, verified] = await Promise.all([rowsOf(p.member.platform, p.member.account_id), eventNames(), verifiedOf(p.member)]);
      return res.json({ linked: true, ign: p.member.ign, key: keyOf(p.member.account_id), ...summarize(rows, MIN_REQUEST, verified), taxNote: rows.some(needsTax) ? TAX_NOTE : null, cap: ACCRUE_MAX,
        lines: rows.map((r) => lineView(r, names)).sort(byAtDesc) });
    } catch (e) { return failErr(res, e, "mine"); }
  }

  // POST /api/killrace/me/prize/request — 잔액 전액 한 건. 열린 요청이 있으면 409(DB 유일 색인이 한 번 더 막는다)
  async function postRequest(req, res) {
    try {
      const p = await playerOf(req);
      if (p.code) return fail(res, p.status, p.code);
      const { member } = p;
      const [rows, names, verified] = await Promise.all([rowsOf(member.platform, member.account_id), eventNames(), verifiedOf(member)]);
      const s = summarize(rows, MIN_REQUEST, verified);
      if (!s.canRequest) return fail(res, 409, s.reason);
      const at = new Date(now()).toISOString();
      let row;
      try {
        row = await sbInsert(LEDGER, { kind: "payout", platform: member.platform, account_id: member.account_id, ign: member.ign, amount: s.balance,
          status: "requested", source: "app", requested_at: at, entered_by: "앱(선수)" });
      } catch (e) { if (isDup(e)) return fail(res, 409, "open_request"); throw e; }
      log.log(`[killrace-prize] requested id=${row.id} amount=${s.balance}`);
      // 오너 알림 — 실패해도 요청은 남는다(오너 지급 대기 목록에 「알림 안 감」으로 보인다)
      const sent = await notifyOwner(ownerRequestText({ ign: member.ign, amount: s.balance, perEvent: perEventOf(rows, names), requester: p.user.name })).catch(() => false);
      if (sent) await sbPatch(LEDGER, `id=eq.${row.id}&request_notified_at=is.null`, { request_notified_at: new Date(now()).toISOString() }).catch(() => {});
      else log.warn(`[killrace-prize] owner_notify_failed id=${row.id}`);
      return res.json({ ok: true, request: { id: row.id, amount: s.balance, at }, notified: !!sent });
    } catch (e) { return failErr(res, e, "request"); }
  }

  // GET /api/killrace/prize/admin — 오너: 지급 대기 · 최근 지급 · 선수별 잔액(요청 가능 여부까지 = 선수 화면과 같은 판정)
  async function getAdmin(req, res) {
    if (!isOwner(req)) return fail(res, 403, "owner_only");
    try {
      const [rows, names, members, verifs, eff] = await Promise.all([sbSelect(LEDGER, `select=${LEDGER_COLS}&order=created_at.asc,id.asc&limit=5000`), eventNames(),
        sbSelect("killrace_members", "select=id,display_name,platform,account_id,ign,linked_at&account_id=not.is.null&limit=5000").catch(() => []),
        sbSelect(VERIFY, "select=member_id,platform,account_id,verified_by,verified_at&limit=5000").catch(() => []),
        loadEffectiveMerge(sbSelect)]);
      const merge = (eff && eff.merge) || {};
      const rootOf = (plat, acc) => (plat === "steam" && acc ? followMergeRoot(merge, acc) : acc);
      const memberByAcc = new Map();
      for (const m of members) {
        memberByAcc.set(`${m.platform}|${m.account_id}`, m);
        const canonical = rootOf(m.platform, m.account_id);
        if (canonical && !memberByAcc.has(`${m.platform}|${canonical}`)) {
          memberByAcc.set(`${m.platform}|${canonical}`, m);
        }
      }
      const verifByMember = new Map(verifs.map((v) => [Number(v.member_id), v]));
      const verifyOf = (m) => { const v = m && verifByMember.get(Number(m.id)); return v && v.platform === m.platform && v.account_id === m.account_id ? v : null; };
      const people = new Map();
      for (const r of rows) {
        const canonicalAcc = rootOf(r.platform, r.account_id);
        const k = `${r.platform}|${canonicalAcc}`;
        if (!people.has(k)) people.set(k, { rows: [], ign: r.ign, ownIgn: null, account_id: canonicalAcc });
        const p = people.get(k);
        p.rows.push(r);
        if (r.ign) p.ign = r.ign;
        if (r.account_id === canonicalAcc && r.ign) p.ownIgn = r.ign;
      }
      for (const p of people.values()) if (p.ownIgn) p.ign = p.ownIgn;
      const pending = rows.filter((r) => r.kind === "payout" && r.status === "requested").map((r) => {
        const p = people.get(`${r.platform}|${rootOf(r.platform, r.account_id)}`);
        return { id: r.id, ign: r.ign, key: keyOf(r.account_id), amount: Number(r.amount), requestedAt: r.requested_at, notified: !!r.request_notified_at,
          perEvent: perEventOf(p.rows, names), taxNote: p.rows.some(needsTax) ? TAX_NOTE : null };
      });
      const recent = rows.filter((r) => r.kind === "payout" && r.status === "paid").sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at))).slice(0, 20)
        .map((r) => ({ id: r.id, ign: r.ign, key: keyOf(r.account_id), amount: Number(r.amount), paidAt: r.paid_at, source: r.source, notified: !!r.paid_notified_at, memo: r.memo || null }));
      const players = [...people.values()].map((p) => {
        const m = memberByAcc.get(`${p.rows[0].platform}|${p.account_id}`) || null, v = verifyOf(m);
        // member = 앱 회원 연결(디스코드 이름 · 연결 시각 — 오너가 본인인지 대조하는 재료) · 확인한 사람 · 시각
        return { ign: p.ign, key: keyOf(p.account_id), member: m ? { name: m.display_name || null, linkedAt: m.linked_at, verifiedBy: v ? v.verified_by : null, verifiedAt: v ? v.verified_at : null } : null,
          ...summarize(p.rows, MIN_REQUEST, !!v), taxNote: p.rows.some(needsTax) ? TAX_NOTE : null };
      })
        .map(({ open, ...x }) => ({ ...x, open: open ? { id: open.id, amount: open.amount } : null }))
        .sort((a, b) => b.balance - a.balance || String(a.ign).localeCompare(String(b.ign)));
      const sum = (f) => rows.filter(f).reduce((s, r) => s + (Number(r.amount) || 0), 0);
      // 상한(5만 원) 넘는 옛 적립 줄 — 「과세최저한 적용 · 전액 지급」 목록(금액은 그대로 · §1.37)
      const taxNotes = rows.filter(needsTax).map((r) => ({ id: r.id, ign: r.ign, key: keyOf(r.account_id), event: Number(r.event_id), eventName: names[Number(r.event_id)] || null, reason: r.reason || null, amount: Number(r.amount), ...TAX_NOTE }));
      return res.json({ min: MIN_REQUEST, cap: ACCRUE_MAX, taxNotes, pending, recent, players,
        totals: { accrued: sum((r) => r.kind === "accrue"), paid: sum((r) => r.kind === "payout" && r.status === "paid"), requested: sum((r) => r.kind === "payout" && r.status === "requested") } });
    } catch (e) { return failErr(res, e, "admin"); }
  }

  // POST /api/killrace/prize/admin { action: "paid" | "cancel", id, memo? } — 오너만 · 되돌리기 없음(잘못 눌렀으면 메모 정정 · 원장 §1.19)
  async function postAdmin(req, res) {
    const b = (req && req.body) || {};
    if (b.action === "verify" || b.action === "unverify") return postVerify(req, res, b);
    if (!isOwner(req)) return fail(res, 403, "owner_only");
    const id = Number(b.id);
    if (!Number.isInteger(id) || id <= 0) return fail(res, 400, "bad_id");
    const memo = b.memo == null ? null : String(b.memo).trim().slice(0, 200) || null;
    try {
      const at = new Date(now()).toISOString();
      let patch;
      if (b.action === "paid") patch = { status: "paid", paid_at: at };
      else if (b.action === "cancel") patch = { status: "cancelled", cancelled_at: at };
      else return fail(res, 400, "bad_action");
      if (memo) patch.memo = memo;
      // 요청됨인 줄만 바꾼다(두 번 눌러도 한 번 · 지급 줄이 아닌 것 · 이미 끝난 것은 0줄 → 409)
      const done = await sbPatch(LEDGER, `id=eq.${id}&kind=eq.payout&status=eq.requested`, patch);
      if (!Array.isArray(done) || !done.length) {
        const cur = await sbSelect(LEDGER, `select=id,kind,status&id=eq.${id}&limit=1`);
        return fail(res, cur.length ? 409 : 404, cur.length ? "not_requested" : "not_found");
      }
      const row = done[0];
      log.log(`[killrace-prize] ${b.action} id=${id} amount=${row.amount}`);
      let notified = false;
      if (b.action === "paid") {
        const m = await sbSelect("killrace_members", `select=discord_id&platform=eq.${enc(row.platform)}&account_id=eq.${enc(row.account_id)}&limit=1`).catch(() => []);
        if (m.length) notified = await notifyUser(m[0].discord_id, playerPaidText({ amount: row.amount })).catch(() => false);
        if (notified) await sbPatch(LEDGER, `id=eq.${id}&paid_notified_at=is.null`, { paid_notified_at: new Date(now()).toISOString() }).catch(() => {});
        else log.warn(`[killrace-prize] player_notify_failed id=${id}`);
      }
      return res.json({ ok: true, id, status: row.status, at, notified });
    } catch (e) { return failErr(res, e, "admin_post"); }
  }

  // POST /api/killrace/prize/admin { action: "verify" | "unverify", key, by? } — 오너 또는 진행자 키(+ by 이름)
  //   key = 원장 선수의 불투명 키(오너 목록 players[].key). 그 계정을 지금 연결한 회원이 없으면 409 not_linked
  async function postVerify(req, res, b) {
    const owner = isOwner(req), host = !owner && isHost(req);
    if (!owner && !host) return fail(res, 403, "host_only");
    const by = owner ? "오너" : String(b.by || "").trim().slice(0, 20);
    if (!by) return fail(res, 400, "need_by");
    const key = String(b.key || "");
    if (!/^[A-Za-z0-9_-]{16}$/.test(key)) return fail(res, 400, "bad_key");
    try {
      const members = await sbSelect("killrace_members", "select=id,platform,account_id,ign&account_id=not.is.null&limit=5000");
      const m = members.find((x) => keyOf(x.account_id) === key);
      if (!m) return fail(res, 409, "not_linked");
      if (b.action === "unverify") {
        await sbDelete(VERIFY, `member_id=eq.${m.id}`);
        log.log(`[killrace-prize] unverify member=${m.id}`);
        return res.json({ ok: true, key, verified: false });
      }
      const row = { member_id: m.id, platform: m.platform, account_id: m.account_id, verified_by: by, verified_at: new Date(now()).toISOString() };
      // 같은 회원의 옛 확인(다른 계정)은 지우고 새로 적는다 — 한 회원 한 줄
      await sbDelete(VERIFY, `member_id=eq.${m.id}`);
      await sbInsert(VERIFY, row);
      log.log(`[killrace-prize] verify member=${m.id}`);
      return res.json({ ok: true, key, ign: m.ign, verified: true, by, at: row.verified_at });
    } catch (e) { return failErr(res, e, "verify"); }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/me/prize", ...mw, getMine);
    app.post("/api/killrace/me/prize/request", ...mw, postRequest);
    app.get("/api/killrace/prize/admin", ...mw, getAdmin);
    app.post("/api/killrace/prize/admin", ...mw, postAdmin);
  }
  return { mount, getMine, postRequest, getAdmin, postAdmin, postVerify };
}

module.exports = { createPrize, summarize, lineView, ownerRequestText, playerPaidText, perEventOf, accrueCheck, needsTax, TAX_NOTE, MIN_REQUEST, ACCRUE_MAX, CAP_MESSAGE };
