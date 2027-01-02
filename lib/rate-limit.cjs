"use strict";
// ═══════════════ 서버 공용 레이트리밋 · 신뢰 프록시 IP 추출 (항목 #1157) ═══════════════
//   1) 신뢰 프록시 홉 수(TRUST_PROXY_HOPS, 기본 1 = Railway 엣지) 기준으로 X-Forwarded-For 의
//      오른쪽에서 N번째 유효 IP 를 추출한다(클라이언트가 왼쪽에 임의 IP 를 끼워 넣어도 무시).
//      - req.portalClientIp(student-portal / trainer-portal 공유비밀 게이트 검증 후 설정)가 있으면 최우선.
//      - TRUST_PROXY_HOPS=0 이면 전달 헤더(X-Forwarded-For · X-Real-IP)를 전혀 믿지 않고 소켓 IP 만 사용.
//      - 모든 IP 는 ::ffff: 제거 · 포트 제거 후 net.isIP() 로 형식 검증.
//   2) 맵 크기 상한 도달 시 map.clear() 전체 초기화를 금지한다.
//      만료 엔트리를 먼저 제거하고, 그래도 상한을 넘으면 차단 중이 아닌 가장 오래된 엔트리부터
//      필요한 만큼만 퇴출(LRU)해 활성 차단 기록이 한꺼번에 풀리지 않게 유지한다.
//   외부 의존성 0 (Node 내장 node:net 만 사용).

const net = require("node:net");

const DEFAULT_TRUST_PROXY_HOPS = 1;
const MAX_TRUST_PROXY_HOPS = 10;
const DEFAULT_MAX_ENTRIES = 5000;
const SWEEP_BACKOFF_MS = 1000;

function parseTrustProxyHops(raw, fallback = DEFAULT_TRUST_PROXY_HOPS) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 0 && raw <= MAX_TRUST_PROXY_HOPS ? raw : fallback;
  }
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= MAX_TRUST_PROXY_HOPS ? n : fallback;
}

// IP 문자열 정규화 + net.isIP() 엄격 검증 — 유효하지 않으면 "" 반환
function normalizeIp(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  if (!s || s.length > 64) return "";
  // [2001:db8::1]:12345 형태
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    if (end <= 1) return "";
    s = s.slice(1, end);
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(s)) {
    // 203.0.113.5:12345 형태
    s = s.slice(0, s.lastIndexOf(":"));
  }
  // IPv4-mapped IPv6 (::ffff:203.0.113.5) → 203.0.113.5 통일
  if (s.length > 7 && s.slice(0, 7).toLowerCase() === "::ffff:") {
    const v4 = s.slice(7);
    if (net.isIPv4(v4)) s = v4;
  }
  const lower = s.toLowerCase();
  return net.isIP(lower) !== 0 ? lower : "";
}

function parseForwardedFor(headerVal) {
  if (!headerVal) return [];
  const raw = Array.isArray(headerVal) ? headerVal.join(",") : String(headerVal);
  if (!raw) return [];
  return raw.split(",").map((part) => part.trim()).filter(Boolean);
}

// 신뢰 프록시 기준 클라이언트 IP 추출
//   우선순위:
//     1) req.portalClientIp (공유비밀 게이트가 검증한 포털 앱 전달 IP)
//     2) trustProxyHops > 0: X-Forwarded-For 오른쪽에서 trustProxyHops 번째 항목 (Express trust proxy N 과 동일)
//        → XFF 가 없거나 유효 IP 가 없고 hops === 1 이면 X-Real-IP 폴백
//     3) req.ip → req.socket.remoteAddress → "unknown"
//     (trustProxyHops === 0 이면 전달 헤더를 모두 무시하고 소켓 IP → req.ip 만 사용)
function extractClientIp(req, { trustProxyHops = DEFAULT_TRUST_PROXY_HOPS } = {}) {
  if (!req || typeof req !== "object") return "unknown";

  const portalIp = normalizeIp(req.portalClientIp);
  if (portalIp) return portalIp;

  const hops = parseTrustProxyHops(trustProxyHops, DEFAULT_TRUST_PROXY_HOPS);
  const socketIp = normalizeIp(
    (req.socket && req.socket.remoteAddress)
    || (req.connection && req.connection.remoteAddress)
    || "",
  );
  const expressIp = normalizeIp(typeof req.ip === "string" ? req.ip : "");

  if (hops === 0) {
    return socketIp || expressIp || "unknown";
  }

  const headers = req.headers && typeof req.headers === "object" ? req.headers : {};
  const xff = parseForwardedFor(headers["x-forwarded-for"]);
  if (xff.length > 0) {
    const idx = Math.max(0, xff.length - hops);
    const candidate = normalizeIp(xff[idx]);
    if (candidate) return candidate;
  }

  if (hops === 1) {
    const realIp = normalizeIp(typeof headers["x-real-ip"] === "string" ? headers["x-real-ip"] : "");
    if (realIp) return realIp;
  }

  return expressIp || socketIp || "unknown";
}

// 상한 초과 시 안전한 점진 퇴출 (map.clear() 금지)
//   1단계: 만료된 엔트리 전부 제거(단, 직전 전체 스캔에서 만료 0건이면 1초 백오프로 O(1) 유지)
//   2단계: 여전히 상한 초과면 보호 대상(활성 차단 등)이 아닌 가장 오래된 엔트리부터 필요량만 제거
//   3단계: 모든 엔트리가 보호 대상인데도 상한 초과면 가장 오래된 엔트리부터 필요량만 제거
function createBoundedEvictor({ maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const cap = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : DEFAULT_MAX_ENTRIES;
  let nextSweepAt = 0;
  let lastSweepAt = 0;

  return function evict(map, { now, isExpired, isProtected, keepKey } = {}) {
    if (map.size <= cap) return 0;
    let removed = 0;

    if (typeof isExpired === "function") {
      if (now < lastSweepAt) nextSweepAt = 0;
      if (now >= nextSweepAt) {
        lastSweepAt = now;
        let expiredRemoved = 0;
        for (const [k, v] of map) {
          if (k === keepKey) continue;
          if (isExpired(v, now)) {
            map.delete(k);
            expiredRemoved++;
            removed++;
          }
        }
        nextSweepAt = expiredRemoved === 0 && map.size > cap ? now + SWEEP_BACKOFF_MS : 0;
      }
    }

    if (map.size > cap && typeof isProtected === "function") {
      for (const [k, v] of map) {
        if (map.size <= cap) break;
        if (k === keepKey) continue;
        if (!isProtected(v, now)) {
          map.delete(k);
          removed++;
        }
      }
    }

    if (map.size > cap) {
      for (const k of map.keys()) {
        if (map.size <= cap) break;
        if (k === keepKey) continue;
        map.delete(k);
        removed++;
      }
    }

    return removed;
  };
}

// 단일 슬라이딩 윈도우 리미터 (rateLimited · gcRateLimited · killrace-members makeLimiter 등 공용)
function createSlidingWindowLimiter({
  max,
  windowMs,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = () => Date.now(),
} = {}) {
  const map = new Map();
  const evict = createBoundedEvictor({ maxEntries });

  function check(key, at) {
    const t = typeof at === "number" ? at : now();
    const k = String(key || "unknown");
    const prev = map.get(k);
    const hits = prev ? prev.hits.filter((ts) => t - ts < windowMs) : [];

    // 차단된 요청은 버킷에 적지 않는다(연타로 차단 창이 무한 연장되지 않게).
    // 대신 LRU 끝으로 올려 활성 차단 기록이 단순 단발성 트래픽에 밀려 퇴출되지 않게 보호한다.
    if (hits.length >= max) {
      const expiresAt = hits[hits.length - 1] + windowMs;
      map.delete(k);
      map.set(k, { hits, expiresAt, blocked: true });
      evict(map, {
        now: t,
        keepKey: k,
        isExpired: (v, cur) => v.expiresAt <= cur,
        isProtected: (v) => v.blocked,
      });
      const retryAfter = Math.max(1, Math.ceil((windowMs - (t - hits[0])) / 1000));
      return { limited: true, retryAfter };
    }

    hits.push(t);
    map.delete(k);
    map.set(k, { hits, expiresAt: t + windowMs, blocked: hits.length >= max });
    evict(map, {
      now: t,
      keepKey: k,
      isExpired: (v, cur) => v.expiresAt <= cur,
      isProtected: (v) => v.blocked,
    });
    return { limited: false, retryAfter: 0 };
  }

  return {
    check,
    isLimited: (key, at) => check(key, at).limited,
    size: () => map.size,
    _map: map,
  };
}

// 라우트별 이름 버킷 Express 미들웨어 팩토리 (server.js limit(name, max, windowMs, reject) 대체)
function createRouteLimiter({
  maxEntries = DEFAULT_MAX_ENTRIES,
  trustProxyHops = DEFAULT_TRUST_PROXY_HOPS,
  now = () => Date.now(),
} = {}) {
  const buckets = new Map();
  const evict = createBoundedEvictor({ maxEntries });
  const hops = parseTrustProxyHops(trustProxyHops, DEFAULT_TRUST_PROXY_HOPS);

  function limit(name, max, windowMs, reject) {
    return (req, res, next) => {
      const ip = extractClientIp(req, { trustProxyHops: hops });
      const key = `${name}:${ip}`;
      const t = now();
      const prev = buckets.get(key);
      const hits = prev ? prev.hits.filter((ts) => t - ts < windowMs) : [];

      if (hits.length >= max) {
        const expiresAt = hits[hits.length - 1] + windowMs;
        buckets.delete(key);
        buckets.set(key, { hits, expiresAt, blocked: true });
        evict(buckets, {
          now: t,
          keepKey: key,
          isExpired: (v, cur) => v.expiresAt <= cur,
          isProtected: (v) => v.blocked,
        });
        const retryAfter = Math.max(1, Math.ceil((windowMs - (t - hits[0])) / 1000));
        res.set("Retry-After", String(retryAfter));
        if (reject) return reject(res, retryAfter);
        return res.status(429).json({ error: "too_many_requests", retry_after: retryAfter });
      }

      hits.push(t);
      buckets.delete(key);
      buckets.set(key, { hits, expiresAt: t + windowMs, blocked: hits.length >= max });
      evict(buckets, {
        now: t,
        keepKey: key,
        isExpired: (v, cur) => v.expiresAt <= cur,
        isProtected: (v) => v.blocked,
      });
      next();
    };
  }

  return {
    limit,
    size: () => buckets.size,
    _buckets: buckets,
  };
}

// 연타·동일내용 중복 방지 가드 (server.js postGuard 용 · clear() 없는 안전 퇴출)
function createCooldownGuard({
  maxEntries = 10_000,
  dupWindowMs = 10 * 60_000,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  const evict = createBoundedEvictor({ maxEntries });

  function check(type, uid, content, cooldownMs) {
    const key = `${type}:${uid}`;
    const t = now();
    const prev = entries.get(key);
    if (prev) {
      if (t - prev.t < cooldownMs) return "cooldown";
      if (content && prev.content && prev.content === content && t - prev.t < dupWindowMs) return "duplicate";
    }
    const ttl = Math.max(cooldownMs || 0, dupWindowMs);
    entries.delete(key);
    entries.set(key, { t, content: content || "", expiresAt: t + ttl });
    evict(entries, {
      now: t,
      keepKey: key,
      isExpired: (v, cur) => v.expiresAt <= cur,
    });
    return null;
  }

  return { check, size: () => entries.size, _entries: entries };
}

module.exports = {
  DEFAULT_TRUST_PROXY_HOPS,
  MAX_TRUST_PROXY_HOPS,
  DEFAULT_MAX_ENTRIES,
  parseTrustProxyHops,
  normalizeIp,
  parseForwardedFor,
  extractClientIp,
  createBoundedEvictor,
  createSlidingWindowLimiter,
  createRouteLimiter,
  createCooldownGuard,
};
