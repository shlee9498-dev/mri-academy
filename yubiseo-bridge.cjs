"use strict";
// yubiseo-bridge.cjs — 수강생 앱 이벤트 → GmI 유비서(gmi-casino-bot /api/mri/student-event) 브리지 (Item 669)
//
// 이벤트 세 가지: review_published(복기 보내기 = 피드백 요청) · booking_created(앱에서 직접 잡은 예약)
//   · payment_confirmed(결제 신청 승인 = 결제 확정 · Item 687 · 따로 YUBISEO_BRIDGE_PAYMENT=1 이어야 켜진다)
// 누구에게 · 어디로 보낼지(무리 · 트레이너 · 수강생 DM · 공용 채널)는 봇이 정한다. 여기는 「사실」만 넘긴다.
//
// 안전선
//   - 스위치 YUBISEO_BRIDGE_ENABLED=1 이 아니면 아무것도 안 한다(네트워크 0 · DB 조회 0). 기본 OFF.
//   - URL · 키(YUBISEO_BRIDGE_URL · YUBISEO_BRIDGE_KEY)가 없으면 꺼진 것과 같다.
//   - 비공개 복기(private · 값 없음)는 visibility 를 "private" 로 보내고 제목을 싣지 않는다 → 봇이 공용 채널로 못 낸다.
//   - eventId 는 「종류:원본 id」 고정값 — 다시 보내도 봇이 대상마다 1회만 보낸다(봇 anon_meta 멱등).
//     이 프로세스 안에서도 같은 eventId 는 한 번만 보낸다(최근 500개).
//   - 실패해도 본 요청(예약 · 복기 보내기)에 영향이 없다 — 호출하는 쪽이 .catch(() => {}) 한다. 로그엔 단계 · 코드만.

const DEFAULT_TIMEOUT_MS = 4000;
const SEEN_MAX = 500;

function config(env = process.env) {
  const enabled = String(env.YUBISEO_BRIDGE_ENABLED || "").trim() === "1";
  const url = String(env.YUBISEO_BRIDGE_URL || "").trim().replace(/\/+$/, "");
  const key = String(env.YUBISEO_BRIDGE_KEY || "").trim();
  return { enabled: enabled && /^https:\/\//.test(url) && key.length > 0, url, key };
}

const cleanName = (v) => String(v || "").replace(/\s+/g, " ").trim().slice(0, 40);
const sid = (v) => (/^\d{15,21}$/.test(String(v || "").trim()) ? String(v).trim() : null);

/** 복기 보내기 이벤트 — 비공개면 제목을 싣지 않는다 */
function reviewEvent({ reviewId, visibility, title, student, trainer }) {
  const vis = visibility === "students" ? "students" : "private";
  return {
    eventId: `review_published:${reviewId}`, type: "review_published", visibility: vis,
    student: { discordId: sid(student?.discord_id), name: cleanName(student?.name) },
    trainer: trainer ? { discordId: sid(trainer.discord_id), name: cleanName(trainer.name) } : null,
    ...(vis === "students" && title ? { reviewTitle: cleanName(title) } : {}),
  };
}

/** 예약 이벤트 — 공개 범위 개념이 없다(봇은 공용 채널로 내지 않는다) */
function bookingEvent({ bookingId, slot, student, trainer }) {
  return {
    eventId: `booking_created:${bookingId}`, type: "booking_created",
    student: { discordId: sid(student?.discord_id), name: cleanName(student?.name) },
    trainer: trainer ? { discordId: sid(trainer.discord_id), name: cleanName(trainer.name) } : null,
    lessonAt: slot?.slot_start || null, lessonType: slot?.lesson_type || null,
  };
}

/** 결제 확인 이벤트(Item 687) — 결제 신청 승인 = 결제 확정. 등록 P 만 싣고 금액 · 이름 외 정보는 싣지 않는다 */
function paymentEvent({ requestId, kind, games, student, trainer }) {
  const n = Number(games);
  return {
    eventId: `payment_confirmed:${requestId}`, type: "payment_confirmed",
    student: { discordId: sid(student?.discord_id), name: cleanName(student?.name) },
    trainer: trainer ? { discordId: sid(trainer.discord_id), name: cleanName(trainer.name) } : null,
    kind: cleanName(kind) || null, ...(Number.isInteger(n) && n > 0 && n <= 500 ? { games: n } : {}),
  };
}

/** 결제 확인 이벤트는 따로 한 번 더 켠다 — YUBISEO_BRIDGE_PAYMENT=1(기본 OFF). 브리지 자체가 꺼져 있으면 당연히 꺼짐 */
function paymentEnabled(env = process.env) {
  return config(env).enabled && String(env.YUBISEO_BRIDGE_PAYMENT || "").trim() === "1";
}

function createYubiseoBridge({ env = process.env, fetchImpl = globalThis.fetch, log = console } = {}) {
  const cfg = config(env);
  const seen = new Set();
  async function emit(event) {
    if (!cfg.enabled || !event?.eventId) return { sent: false, why: "off" };
    if (seen.has(event.eventId)) return { sent: false, why: "dup" };
    seen.add(event.eventId);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${cfg.url}/api/mri/student-event`, {
        method: "POST", signal: ac.signal,
        headers: { "content-type": "application/json", "x-mri-event-key": cfg.key },
        body: JSON.stringify(event),
      });
      if (!res.ok) {
        seen.delete(event.eventId);                                     // 다음 같은 이벤트는 다시 시도할 수 있게
        log.error?.(`[yubiseo-bridge] emit_failed type=${event.type} status=${res.status}`);
        return { sent: false, why: "http", status: res.status };
      }
      return { sent: true };
    } catch (e) {
      seen.delete(event.eventId);
      log.error?.(`[yubiseo-bridge] emit_failed type=${event.type} err=${e?.name || "error"}`);
      return { sent: false, why: "network" };
    } finally { clearTimeout(timer); }
  }
  return { enabled: cfg.enabled, emit };
}

module.exports = { createYubiseoBridge, reviewEvent, bookingEvent, paymentEvent, paymentEnabled, config };
