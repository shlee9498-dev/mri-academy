"use strict";
// ═══════════════ 통장 알림 → 디코 게시 거르기 (주문함 12/24 q_20261224_0540 · docs/bank-alerts.md §13) ═══════════════
// 「💰│입금알림」에 올릴지만 정한다. bank_alerts 저장 · 짝 찾기 · 결제 반영은 이 모듈을 거치지 않는다.
//   post           금액이 있는 입금 · 출금 · 이체, 또는 금액을 못 읽었어도 「입금」 · 「출금」(「입출금」 제외) 낱말이나 「→ 내 토스뱅크」 모양이 있는 것
//   suppress_noise 투자 · 홍보 알림(환전 · 구매/판매 성공 · 모으기 · 채우기 · 인기글 · 광고)
//   unclassified   나머지(금액도 「입금」 · 「출금」 말도 없는 토스 소식 글 포함 · 항목 1214) — 바로 올리지 않고 건수만 세어 하루 한 번 「분류 못 한 알림 N건」
// 순서가 규칙이다: post 가 항상 먼저. 투자 낱말이 섞여도 진짜 입금은 빠지지 않는다.

const MOVE_DIRECTIONS = Object.freeze(["in", "out", "transfer"]);
const MOVE_WORD = /입금|출금/;
const DEPOSIT_WORD = /입금/;
const TO_MY_TOSS = /(?:→|->|=>|➔|➜|▶)\s*내\s*토스뱅크/;
const NOISE = /환전|(?:구매|판매)\s*성공|모으기|채우기|인기글|광고/;

function classifyBankAlertForDiscord(row) {
  const r = row || {};
  const text = String(r.raw_masked == null ? "" : r.raw_masked);
  const clean = text.replace(/입출금/g, "  ");
  const hasAmount = Number(r.amount) > 0;
  if (MOVE_DIRECTIONS.includes(r.direction) && (hasAmount || MOVE_WORD.test(clean) || TO_MY_TOSS.test(text))) {
    return "post";
  }
  if (DEPOSIT_WORD.test(text) || TO_MY_TOSS.test(text)) return "post";
  return NOISE.test(text) ? "suppress_noise" : "unclassified";
}

// ── 분류 못 한 알림 하루 한 줄 ── ops_state 한 줄 { pending, lastDay } — 건수만 담는다(글 · 금액 · 이름 없음)
const UNCLASSIFIED_KEY = "bank_alerts:unclassified";
const DIGEST_HOUR_KST = 21;   // 이 시각이 지난 첫 틱에 올린다. 그 뒤에 온 것은 다음 날 줄에 들어간다
const digestLine = (n) => `분류 못 한 알림 ${n}건`;

// deps: get(key) · set(key, value) — 실패하면 throw 해야 한다(삼키면 건수가 0으로 덮인다) · post(text) → 올렸으면 true · now() · log
function createUnclassifiedDigest(deps) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  let unsaved = 0;                 // 아직 ops_state 에 못 적은 건수 — 다음 저장 때 합친다
  let tail = Promise.resolve();    // 읽고 쓰는 일을 한 줄로 세운다(알림이 동시에 와도 건수가 안 준다)
  const serial = (fn) => { const p = tail.then(fn); tail = p.catch(() => {}); return p; };
  const read = async () => {
    const s = (await deps.get(UNCLASSIFIED_KEY)) || {};
    return { pending: Math.max(0, Math.floor(Number(s.pending) || 0)), lastDay: s.lastDay || null };
  };

  function add() {
    unsaved++;
    return serial(async () => {
      if (!unsaved) return;
      const s = await read();
      const n = unsaved;
      await deps.set(UNCLASSIFIED_KEY, { ...s, pending: s.pending + n });
      unsaved -= n;
    }).catch(() => { log.warn("[bank-filter] unclassified count not saved — 다음에 합친다"); });
  }

  // 크론 틱마다 부른다. 보내기 전에 오늘 몫을 먼저 적어 하루 두 번 올라가지 않게 한다. 못 올리면 되돌려 다음 틱에 다시 한다
  function digest() {
    return serial(async () => {
      const k = new Date(now() + 9 * 3600_000);
      const day = k.toISOString().slice(0, 10);
      if (k.getUTCHours() < DIGEST_HOUR_KST) return { status: "early" };
      const s = await read();
      if (s.lastDay === day) return { status: "done_today" };
      const extra = unsaved, count = s.pending + extra;
      if (!count) return { status: "none" };
      await deps.set(UNCLASSIFIED_KEY, { pending: 0, lastDay: day });
      unsaved -= extra;
      const ok = await Promise.resolve().then(() => deps.post(digestLine(count))).catch(() => false);
      if (ok) return { status: "posted", count };
      try { await deps.set(UNCLASSIFIED_KEY, { pending: count, lastDay: s.lastDay }); }
      catch (_) { unsaved += count; }
      return { status: "post_failed", count };
    });
  }
  return { add, digest };
}

module.exports = { classifyBankAlertForDiscord, createUnclassifiedDigest, digestLine, UNCLASSIFIED_KEY, DIGEST_HOUR_KST };
