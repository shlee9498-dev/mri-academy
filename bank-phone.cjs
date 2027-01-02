"use strict";
// ═══════════════ 통장 알림 폰이 살아 있는지 — 폰이 보내는 신호로 본다(docs/bank-alerts.md §14) ═══════════════
// 입금 수나 알림 수로는 못 가른다(입금이 없는 날도 있다). 폰 앱이 정해진 시간마다 통장 알림과 같은 주소 · 같은 비밀 값으로 신호를 보낸다.
//   ping=1    폰과 앱이 살아 있다
//   ping=read 앱이 폰에 띄운 알림을 앱이 다시 읽었다 = 알림 읽기 권한도 살아 있다(이 신호를 한 번이라도 받은 뒤에만 따진다)
// 신호는 bank_alerts 에 넣지 않는다. ops_state 세 칸(새 표 · 새 칸 없음)에 때만 적는다 — 서버가 다시 켜져도 이어진다.
// 원장 DM: 끊김은 24시간에 한 번까지 · 다시 이어지면 한 번. 밤(22~9시)에는 보내지 않고 아침에 보낸다. 신호가 온 적이 없으면 아무 말도 안 한다.
//   먼저 적고 보낸다. 못 읽거나 못 적으면 보내지 않고(10분마다 되풀이 방지), 못 보냈으면 적은 것을 되돌려 다음 틱에 다시 해 본다.
const PING_KEY = "bank_alerts:phone_ping";
const READ_KEY = "bank_alerts:phone_read";
const WATCH_KEY = "bank_alerts:phone_watch";
const HOUR = 3600_000;
const LIMIT_MS = 12 * HOUR;      // 폰은 3시간마다 보낸다 — 네 번 빠지면 끊긴 것으로 본다(절전으로 한두 번 늦는 것은 넘긴다)
const REPEAT_MS = 24 * HOUR;
const DAY_FROM = 9, DAY_TO = 22;

const msOf = (v) => { const n = Date.parse(String((v && v.at) || "")); return Number.isFinite(n) ? n : null; };
const kst = (ms) => new Date(ms + 9 * HOUR).toISOString();
const when = (ms) => { const t = kst(ms); return `${Number(t.slice(5, 7))}월 ${Number(t.slice(8, 10))}일 ${t.slice(11, 16)}`; };

const downText = (kind, lastMs, nowMs) => kind === "read"
  ? `⚠️ 폰은 켜져 있는데 알림을 못 읽고 있어요\n마지막으로 읽은 때: ${when(lastMs)}\n폰 설정에서 MacroDroid 알림 접근을 껐다가 다시 켜 주세요. 그사이 들어온 입금은 토스 앱에서 봐 주세요.`
  : `⚠️ 통장 알림 폰에서 ${Math.floor((nowMs - lastMs) / HOUR)}시간째 신호가 없어요\n마지막 신호: ${when(lastMs)}\n폰이 켜져 있는지, MacroDroid가 돌고 있는지 봐 주세요. 그사이 들어온 입금은 토스 앱에서 봐 주세요.`;
const upText = (sinceMs, nowMs) =>
  `✅ 통장 알림 폰 신호가 다시 와요\n${sinceMs ? `${when(sinceMs)}부터 ` : ""}${when(nowMs)}까지는 입금 알림이 빠졌을 수 있어요. 토스 앱 거래내역과 한 번 견줘 주세요.`;

// deps: get(key) · set(key, value) — 실패를 던지는 짝 · dm(text) → 보냈으면 true · now() · off() → 끔 · log
function createBankPhone(deps = {}) {
  const { get, set, dm } = deps;
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const off = deps.off || (() => false);

  // 받은 신호 적기 — "1" | "read". 알림을 읽었다는 신호는 폰이 살아 있다는 뜻이기도 하다
  //   from = 끊기지 않고 신호가 이어진 처음 때. 폰이 막 돌아온 직후를 「알림을 못 읽는다」로 잘못 보지 않으려고 적는다
  async function onPing(kind) {
    const t = now(), at = new Date(t).toISOString();
    if (kind === "read") await set(READ_KEY, { at });
    const last = await get(PING_KEY).catch(() => null);
    const on = msOf(last) != null && t - msOf(last) < LIMIT_MS && last.from;
    await set(PING_KEY, { at, from: on || at });
  }

  async function tick() {
    if (off()) return "off";
    let sig, read, prev;
    try { [sig, read, prev] = [await get(PING_KEY), msOf(await get(READ_KEY)), (await get(WATCH_KEY)) || {}]; }
    catch (e) { log.warn("[bank-phone] read failed", (e && e.status) || "error"); return "error"; }
    const ping = msOf(sig);
    if (ping == null) return "never";
    const t = now();
    // 이미 알림 읽기 끊김(down=read) 상태라면 ping=1 만 돌아와도 유예를 주지 않는다 — 실제 ping=read 가 와야 복구
    const grace = prev.down === "read" ? 0 : (msOf({ at: sig.from }) || 0);
    const unread = read != null && t - Math.max(read, grace) >= LIMIT_MS;
    const kind = t - ping >= LIMIT_MS ? "ping" : unread ? "read" : null;
    if (!kind && !prev.down) return "ok";
    const h = Number(kst(t).slice(11, 13));
    const night = h < DAY_FROM || h >= DAY_TO;
    const waiting = Boolean(kind) && t - Date.parse(prev.alertedAt || "") < REPEAT_MS;
    if (night || waiting) {
      // 야간·24시간 쿨다운으로 끊김 DM 을 보류할 때도 새 끊김은 조용히 적어 두어, 재복구 시 누락 구간 안내가 빠지지 않게 한다
      if (kind && !prev.down) {
        const last = kind === "read" ? read : ping;
        await set(WATCH_KEY, { down: kind, since: new Date(last).toISOString(), alertedAt: prev.alertedAt })
          .catch((e) => log.warn("[bank-phone] write failed", (e && e.status) || "error"));
      }
      return night ? "night" : "waiting";
    }
    let next, text;
    if (kind) {
      const last = kind === "read" ? read : ping;
      next = {
        down: prev.down === "read" ? "read" : kind,
        since: prev.down ? prev.since : new Date(last).toISOString(),
        alertedAt: new Date(t).toISOString(),
      };
      text = downText(kind, last, t);
    } else {
      next = { down: null, alertedAt: prev.alertedAt };            // 때는 남긴다 — 이어졌다 끊겼다 해도 끊김 DM 은 24시간에 한 번
      const backAt = prev.down === "read" ? (read ?? ping) : (msOf({ at: sig.from }) || ping);
      text = upText(Date.parse(prev.since || "") || null, backAt);
    }
    try { await set(WATCH_KEY, next); }
    catch (e) { log.warn("[bank-phone] write failed", (e && e.status) || "error"); return "error"; }
    if (await Promise.resolve().then(() => dm(text)).catch(() => false)) { log.log(`[bank-phone] ${kind ? `down=${kind}` : "back"}`); return kind ? "down" : "back"; }
    await set(WATCH_KEY, prev).catch((e) => log.warn("[bank-phone] restore failed", (e && e.status) || "error"));
    return "not_sent";
  }
  return { onPing, tick };
}

module.exports = { createBankPhone, PING_KEY, READ_KEY, WATCH_KEY, LIMIT_MS, REPEAT_MS };
