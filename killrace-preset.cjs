"use strict";
// ═══════════════ GmI 킬내기 — 무료 일겜 1클릭 프리셋 (Phase 0A · 오너 확정 A안) ═══════════════
// 소관: GmI(카지노 트랙) · 코드 소재만 mri-academy(killrace.cjs · killrace-apply.cjs 와 같은 형태).
//
// 오너 확정 스펙 (전원 A안):
//   - 참가비: 0원 (entryFee: 0 · fee: { external: 0 } · needAccount: false · 계좌/입금 입력 불필요)
//   - teamSize: 4
//   - boostMode: "seq" · boostSeqs: [5, 7] (5 · 7번째 인정 판 1.5배 버닝) · boostMul: 1.5
//   - lateRevive: "penalty" (4페이즈 부활 감점 · revivePhase: 4)
//   - applycfg 자동 생성: ops_state 'killrace:applycfg' 를 무료 일겜 규격으로 1클릭 생성·주입
//     (기존 killrace-apply.cjs · killrace.cjs · server.js 스키마와 100% 호환 · DDL/env 추가 없음)

const killraceApply = require("./killrace-apply.cjs");

const PRESET_ID_FREE_NORMAL = "free_normal";
const APPLY_CFG_KEY = "killrace:applycfg";
const POSTER_CFG_KEY = "killrace:poster";
const KST_MS = 9 * 3600 * 1000;
const GRACE_MS = 45 * 60 * 1000;          // 진행 중 회차 보호 유예(끝 + 45분 · killrace-live.cjs 와 동일)
const MAX_WINDOW_MS = 6 * 3600 * 1000;    // 대회 창 최대 6시간(killrace-live.cjs 와 동일)
const DEFAULT_DURATION_MS = 2 * 3600 * 1000;
const APPLY_CLOSE_OFFSET_MS = 30 * 60 * 1000; // 시작 30분 전 신청 마감 (예: 21:00 시작 → 20:30 마감)

const FREE_NORMAL_PRESET = Object.freeze({
  id: PRESET_ID_FREE_NORMAL,
  title: "무료 일겜 킬내기",
  entryFee: 0,
  fee: Object.freeze({ external: 0 }),
  needAccount: false,
  teamSize: 4,
  boostMode: "seq",
  boostSeqs: Object.freeze([5, 7]),
  boostMul: 1.5,
  lateRevive: "penalty",
  revivePhase: 4,
  defaultStartHHMM: "21:00",
  defaultEndHHMM: "23:00",
  applyCloseOffsetMin: 30,
});

// ═══════════════ 순수 함수 (scripts/killrace-preset.test.cjs) ═══════════════
const pad2 = (n) => String(n).padStart(2, "0");

function parseMs(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v === "string" && v.trim()) return Date.parse(v.trim());
  return NaN;
}

function hostBy(v) {
  const t = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return t && t.length <= 20 ? t : null;
}

function normMode(v) {
  if (v == null || v === "") return { ok: true, mode: null };
  if (v === "low" || v === "high") return { ok: true, mode: v };
  return { ok: false, code: "bad_mode" };
}

function kstDateStr(ms) {
  const d = new Date(ms + KST_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function addDaysKst(dayStr, days) {
  return new Date(Date.parse(`${dayStr}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
}

function atKstMs(dayStr, hhmm) {
  return Date.parse(`${dayStr}T${hhmm}:00+09:00`);
}

function nextRoundKey(currentRound, eventId) {
  const m = typeof currentRound === "string" ? /^r(\d{1,3})$/.exec(currentRound) : null;
  const curNum = m ? Number(m[1]) : null;
  if (Number.isInteger(eventId) && eventId >= 1 && eventId <= 999) {
    if (curNum !== null && curNum >= eventId) return `r${Math.min(999, curNum + 1)}`;
    return `r${eventId}`;
  }
  if (curNum !== null) return `r${Math.min(999, curNum + 1)}`;
  return "r10";
}

function deriveLabel(name, explicitLabel) {
  const cleanLabel = String(explicitLabel == null ? "" : explicitLabel).replace(/\s+/g, " ").trim();
  if (cleanLabel) return cleanLabel.slice(0, 20);
  const cleanName = String(name == null ? "" : name).replace(/\s+/g, " ").trim();
  const m = /(\d+)\s*회/.exec(cleanName);
  if (m) return `${m[1]}회`;
  if (cleanName) return cleanName.slice(0, 20);
  return "무료 일겜";
}

// ops_state 'killrace:event:<id>' 에 저장할 이벤트 설정 (killrace.cjs normEventConfig 와 100% 호환)
function buildFreeNormalEventConfig(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const mode = o.mode === "low" || o.mode === "high" ? o.mode : null;
  return {
    preset: PRESET_ID_FREE_NORMAL,
    entryFee: FREE_NORMAL_PRESET.entryFee,
    fee: { external: FREE_NORMAL_PRESET.fee.external },
    teamSize: FREE_NORMAL_PRESET.teamSize,
    boostMode: FREE_NORMAL_PRESET.boostMode,
    boostSeqs: [...FREE_NORMAL_PRESET.boostSeqs],
    boostMul: FREE_NORMAL_PRESET.boostMul,
    lateRevive: FREE_NORMAL_PRESET.lateRevive,
    revivePhase: FREE_NORMAL_PRESET.revivePhase,
    auto: o.auto !== false,
    ...(mode ? { mode } : {}),
  };
}

// ops_state 'killrace:applycfg' 에 저장할 신청 설정 (killrace-apply.cjs normApplyCfg 와 100% 호환)
function buildFreeNormalApplyCfg(opts = {}) {
  const o = opts && typeof opts === "object" ? opts : {};
  const startMs = parseMs(o.start);
  const rawEndMs = parseMs(o.end);
  const endMs = Number.isFinite(rawEndMs) ? rawEndMs : (Number.isFinite(startMs) ? startMs + DEFAULT_DURATION_MS : NaN);
  const rawCloseMs = parseMs(o.closeAt);
  const closeMs = Number.isFinite(rawCloseMs) ? rawCloseMs : (Number.isFinite(startMs) ? startMs - APPLY_CLOSE_OFFSET_MS : NaN);
  const explicitRound = typeof o.round === "string" && /^r\d{1,3}$/.test(o.round.trim()) ? o.round.trim() : null;
  const eventId = Number.isInteger(Number(o.eventId)) && Number(o.eventId) > 0 ? Number(o.eventId) : null;
  const round = explicitRound || nextRoundKey(o.currentCfg && o.currentCfg.round, eventId);
  const label = deriveLabel(o.name, o.label);
  const mode = o.mode === "low" || o.mode === "high" ? o.mode : null;
  return {
    preset: PRESET_ID_FREE_NORMAL,
    round,
    label,
    closeAt: Number.isFinite(closeMs) ? new Date(closeMs).toISOString() : new Date(killraceApply.CLOSE_AT).toISOString(),
    endAt: Number.isFinite(endMs) ? new Date(endMs).toISOString() : new Date(killraceApply.CLOSE_AT + 4 * 3600e3).toISOString(),
    needAccount: false,
    entryFee: 0,
    fee: { external: 0 },
    deposit: { external: 0 },
    mode,
    ...(eventId ? { eventId } : {}),
  };
}

// 1클릭 기본값 제안 — 오늘 20:30 KST 전이면 오늘 21:00~23:00, 지났으면 내일 21:00~23:00
function suggestFreeNormalDefaults(nowMs, { currentEvent = null, currentApplyCfg = null } = {}) {
  const today = kstDateStr(nowMs);
  const todayClose = atKstMs(today, "20:30");
  const day = nowMs < todayClose ? today : addDaysKst(today, 1);
  const start = atKstMs(day, FREE_NORMAL_PRESET.defaultStartHHMM);
  const end = atKstMs(day, FREE_NORMAL_PRESET.defaultEndHHMM);
  const closeAt = start - APPLY_CLOSE_OFFSET_MS;

  let name;
  const mRound = currentEvent && typeof currentEvent.name === "string" ? /(\d+)\s*회/.exec(currentEvent.name) : null;
  if (mRound) {
    name = `${Number(mRound[1]) + 1}회 무료 일겜 킬내기`;
  } else {
    const [, mm, dd] = day.split("-");
    name = `${Number(mm)}/${Number(dd)} 무료 일겜 킬내기`;
  }

  const nextEventId = currentEvent && Number.isInteger(currentEvent.id) ? currentEvent.id + 1 : null;
  const eventConfig = buildFreeNormalEventConfig();
  const applyCfg = buildFreeNormalApplyCfg({
    eventId: nextEventId,
    name,
    start,
    end,
    closeAt,
    currentCfg: currentApplyCfg,
  });

  return {
    name,
    start,
    end,
    closeAt,
    startIso: new Date(start).toISOString(),
    endIso: new Date(end).toISOString(),
    closeAtIso: new Date(closeAt).toISOString(),
    round: applyCfg.round,
    label: applyCfg.label,
    mode: null,
    eventConfig,
    applyCfg,
  };
}

function validatePresetInput(body, defaults, { byFallback = null } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const by = hostBy(b.by) || (byFallback ? hostBy(byFallback) : null);
  if (!by) return { ok: false, status: 400, code: "need_by" };
  if (b.boostAt != null && b.boostAt !== "") return { ok: false, status: 409, code: "boost_by_seq" };

  const rawName = b.name == null || String(b.name).trim() === "" ? defaults.name : String(b.name);
  const name = rawName.replace(/\s+/g, " ").trim();
  if (!name || name.length > 40) return { ok: false, status: 400, code: "bad_name" };

  const start = b.start == null || b.start === "" ? defaults.start : parseMs(b.start);
  const end = b.end == null || b.end === "" ? (b.start == null || b.start === "" ? defaults.end : start + DEFAULT_DURATION_MS) : parseMs(b.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { ok: false, status: 400, code: "bad_time" };
  if (end <= start || end - start > MAX_WINDOW_MS) return { ok: false, status: 400, code: "bad_window" };

  let closeAt;
  if (b.closeAt == null || b.closeAt === "") {
    closeAt = start - APPLY_CLOSE_OFFSET_MS;
  } else {
    closeAt = parseMs(b.closeAt);
    if (!Number.isFinite(closeAt) || closeAt > end) return { ok: false, status: 400, code: "bad_close_at" };
  }

  let round = null;
  if (b.round != null && String(b.round).trim() !== "") {
    const r = String(b.round).trim();
    if (!/^r\d{1,3}$/.test(r)) return { ok: false, status: 400, code: "bad_round" };
    round = r;
  }

  let label = null;
  if (b.label != null && String(b.label).trim() !== "") {
    const l = String(b.label).replace(/\s+/g, " ").trim();
    if (l.length > 20) return { ok: false, status: 400, code: "bad_label" };
    label = l;
  }

  const md = normMode(b.mode);
  if (!md.ok) return { ok: false, status: 400, code: md.code };

  return {
    ok: true,
    value: {
      by,
      name,
      start,
      end,
      closeAt,
      round,
      label,
      mode: md.mode,
      confirm: b.confirm === true,
      applyOnly: b.applyOnly === true,
      updateApplyCfg: b.updateApplyCfg !== false,
    },
  };
}

// ═══════════════ HTTP ═══════════════
// deps: killrace · isHost(req) · isOwner?(req) · ownerNameOf?(req) · loadApplyCfg() · saveApplyCfg(cfg) · loadPosterCfg?() · now?() · log?
function createPreset(deps) {
  const { killrace, isHost, loadApplyCfg, saveApplyCfg } = deps;
  const isOwner = deps.isOwner || (() => false);
  const ownerNameOf = deps.ownerNameOf || (() => null);
  const loadPosterCfg = deps.loadPosterCfg || (async () => null);
  const now = deps.now || Date.now;
  const log = deps.log || console;

  const fail = (res, status, code, extra) => res.status(status).json({ error: { code }, ...(extra || {}) });

  async function hostLog(evId, entry) {
    if (!killrace || typeof killrace.appendHostLog !== "function") return;
    try { await killrace.appendHostLog(evId, entry); } catch (e) { log.warn("[killrace-preset] hostlog_write_failed"); }
  }

  async function readCurrentState() {
    const [curEvent, rawApplyCfg, rawPoster] = await Promise.all([
      killrace.currentEvent().catch(() => null),
      loadApplyCfg ? loadApplyCfg().catch(() => null) : Promise.resolve(null),
      loadPosterCfg ? loadPosterCfg().catch(() => null) : Promise.resolve(null),
    ]);
    const curEventCfg = curEvent ? await killrace.loadConfig(curEvent.id).catch(() => null) : null;
    const poster = rawPoster && typeof rawPoster === "object"
      ? { on: rawPoster.on === true, channelId: rawPoster.channelId ? String(rawPoster.channelId) : null }
      : { on: false, channelId: null };
    return { curEvent, curEventCfg, rawApplyCfg, poster };
  }

  // GET /api/killrace/preset/free — 진행자·오너용 프리셋 기본값 미리보기 + 현재 회차/applycfg/포스터 상태
  async function getFreePreset(req, res) {
    try {
      if (res.setHeader) res.setHeader("Cache-Control", "no-store");
      if (!isHost(req)) return fail(res, 401, "unauthorized");
      const at = now();
      const { curEvent, curEventCfg, rawApplyCfg, poster } = await readCurrentState();
      const applyCfgNorm = killraceApply.normApplyCfg(rawApplyCfg);
      const defaults = suggestFreeNormalDefaults(at, { currentEvent: curEvent, currentApplyCfg: rawApplyCfg });
      return res.json({
        ok: true,
        preset: FREE_NORMAL_PRESET,
        defaults,
        current: {
          event: curEvent ? { id: curEvent.id, name: curEvent.name, start: curEvent.start, end: curEvent.end, open: at <= curEvent.end + GRACE_MS } : null,
          eventConfig: curEventCfg,
          applyCfg: applyCfgNorm,
          applyCfgExists: !!(rawApplyCfg && typeof rawApplyCfg === "object"),
          poster,
        },
      });
    } catch (e) {
      log.warn("[killrace-preset] get_failed", e && e.status ? e.status : "error");
      return fail(res, 500, "server_error");
    }
  }

  // POST /api/killrace/preset/free — 1클릭 무료 일겜 킬내기 생성 (event_defs + killrace:event:<id> + killrace:applycfg)
  async function postFreePreset(req, res) {
    try {
      if (res.setHeader) res.setHeader("Cache-Control", "no-store");
      if (!isHost(req)) return fail(res, 401, "unauthorized");
      const at = now();
      const { curEvent, rawApplyCfg } = await readCurrentState();
      const defaults = suggestFreeNormalDefaults(at, { currentEvent: curEvent, currentApplyCfg: rawApplyCfg });
      const byFallback = isOwner(req) ? (ownerNameOf(req) || "오너") : null;
      const v = validatePresetInput(req.body, defaults, { byFallback });
      if (!v.ok) return fail(res, v.status, v.code);
      const inp = v.value;

      if (inp.applyOnly) {
        const applyCfg = buildFreeNormalApplyCfg({
          eventId: curEvent ? curEvent.id : null,
          name: req.body && req.body.name ? inp.name : (curEvent ? curEvent.name : inp.name),
          start: req.body && req.body.start ? inp.start : (curEvent ? curEvent.start : inp.start),
          end: req.body && req.body.end ? inp.end : (curEvent ? curEvent.end : inp.end),
          closeAt: req.body && req.body.closeAt ? inp.closeAt : (req.body && req.body.start ? inp.closeAt : (curEvent ? curEvent.start - APPLY_CLOSE_OFFSET_MS : inp.closeAt)),
          round: inp.round,
          label: inp.label,
          mode: inp.mode,
          currentCfg: rawApplyCfg,
        });
        await saveApplyCfg(applyCfg);
        if (curEvent) {
          await hostLog(curEvent.id, { by: inp.by, action: "presetFreeApplyCfg", before: rawApplyCfg || null, after: applyCfg });
        }
        log.log(`[killrace-preset] applycfg_updated round=${applyCfg.round}`);
        return res.json({
          ok: true,
          preset: PRESET_ID_FREE_NORMAL,
          applyOnly: true,
          applyCfg,
          applyCfgNormalized: killraceApply.normApplyCfg(applyCfg),
        });
      }

      // 진행 중인 회차(끝 + 45분 전)가 열려 있으면 확인(confirm: true)을 먼저 받는다 — killrace-live eventCreate 와 동일
      if (curEvent && at <= curEvent.end + GRACE_MS && !inp.confirm) {
        return fail(res, 409, "event_open", { current: { id: curEvent.id, name: curEvent.name, end: curEvent.end } });
      }

      const ev = await killrace.createEvent({ name: inp.name, start: inp.start, end: inp.end });
      const eventConfigPatch = buildFreeNormalEventConfig({ mode: inp.mode });
      const eventConfig = await killrace.saveConfig(ev.id, eventConfigPatch);

      let applyCfg = null;
      let applyCfgNormalized = null;
      if (inp.updateApplyCfg) {
        applyCfg = buildFreeNormalApplyCfg({
          eventId: ev.id,
          name: ev.name,
          start: ev.start,
          end: ev.end,
          closeAt: inp.closeAt,
          round: inp.round,
          label: inp.label,
          mode: inp.mode,
          currentCfg: rawApplyCfg,
        });
        await saveApplyCfg(applyCfg);
        applyCfgNormalized = killraceApply.normApplyCfg(applyCfg);
      }

      await hostLog(ev.id, {
        by: inp.by,
        action: "presetFreeNormal",
        before: null,
        after: { name: ev.name, start: ev.start, end: ev.end, eventConfig: eventConfigPatch, applyCfg },
      });

      log.log(`[killrace-preset] created event=${ev.id} round=${applyCfg ? applyCfg.round : "-"}`);
      return res.json({
        ok: true,
        preset: PRESET_ID_FREE_NORMAL,
        event: { id: ev.id, name: ev.name, start: ev.start, end: ev.end, boostAt: null },
        eventConfig: { ...eventConfig, entryFee: FREE_NORMAL_PRESET.entryFee, fee: { external: FREE_NORMAL_PRESET.fee.external }, preset: PRESET_ID_FREE_NORMAL },
        applyCfg,
        applyCfgNormalized,
      });
    } catch (e) {
      log.warn("[killrace-preset] post_failed", e && e.status ? e.status : "error");
      return fail(res, 500, "server_error");
    }
  }

  function mount(app, { limiter } = {}) {
    const mw = limiter ? [limiter] : [];
    app.get("/api/killrace/preset/free", ...mw, getFreePreset);
    app.post("/api/killrace/preset/free", ...mw, postFreePreset);
  }

  return { mount, getFreePreset, postFreePreset };
}

module.exports = {
  createPreset,
  PRESET_ID_FREE_NORMAL,
  APPLY_CFG_KEY,
  POSTER_CFG_KEY,
  FREE_NORMAL_PRESET,
  GRACE_MS,
  MAX_WINDOW_MS,
  APPLY_CLOSE_OFFSET_MS,
  buildFreeNormalEventConfig,
  buildFreeNormalApplyCfg,
  suggestFreeNormalDefaults,
  nextRoundKey,
  deriveLabel,
  validatePresetInput,
  _test: { parseMs, hostBy, normMode, kstDateStr, addDaysKst, atKstMs },
};
