"use strict";
// node --test scripts/rate-limit.test.cjs — 신뢰 프록시 IP 추출 · 안전한 맵 크기 상한(clear 금지) 검증 (항목 #1157)
//   외부 의존성 0 (Node 내장 node:test · node:assert 만 사용).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  DEFAULT_TRUST_PROXY_HOPS,
  parseTrustProxyHops,
  normalizeIp,
  extractClientIp,
  createSlidingWindowLimiter,
  createRouteLimiter,
  createCooldownGuard,
} = require("../lib/rate-limit.cjs");

const ROOT = path.join(__dirname, "..");

test("parseTrustProxyHops: 기본값 1 · 0~10 허용 · 잘못된 값은 기본값 폴백", () => {
  assert.equal(parseTrustProxyHops(undefined), DEFAULT_TRUST_PROXY_HOPS);
  assert.equal(parseTrustProxyHops(""), 1);
  assert.equal(parseTrustProxyHops("0"), 0);
  assert.equal(parseTrustProxyHops("1"), 1);
  assert.equal(parseTrustProxyHops("2"), 2);
  assert.equal(parseTrustProxyHops("10"), 10);
  assert.equal(parseTrustProxyHops(3), 3);
  for (const bad of ["-1", "11", "abc", "1.5", "true", " 2x "]) {
    assert.equal(parseTrustProxyHops(bad), 1, `bad=${bad}`);
  }
});

test("normalizeIp: IPv4 · IPv6 · ::ffff: · 포트 정규화 및 잘못된 값 차단", () => {
  assert.equal(normalizeIp(" 203.0.113.5 "), "203.0.113.5");
  assert.equal(normalizeIp("::ffff:203.0.113.5"), "203.0.113.5");
  assert.equal(normalizeIp("::FFFF:198.51.100.7"), "198.51.100.7");
  assert.equal(normalizeIp("203.0.113.5:54321"), "203.0.113.5");
  assert.equal(normalizeIp("[2001:DB8::1]:443"), "2001:db8::1");
  assert.equal(normalizeIp("2001:DB8::ABCD"), "2001:db8::abcd");
  assert.equal(normalizeIp("::1"), "::1");
  for (const bad of ["", "not-an-ip", "999.999.999.999", "1.2.3.4\r\nX: 1", ".....", null, 123]) {
    assert.equal(normalizeIp(bad), "", `bad=${String(bad)}`);
  }
});

test("extractClientIp: 1홉 프록시(Railway)에서 X-Forwarded-For 왼쪽 스푸핑을 무시하고 오른쪽 IP 채택", () => {
  // 프록시가 실제 클라이언트 IP 를 오른쪽에 덧붙인 경우: 스푸핑 값 무시
  const req1 = {
    headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.5" },
    socket: { remoteAddress: "100.64.0.1" },
  };
  assert.equal(extractClientIp(req1, { trustProxyHops: 1 }), "203.0.113.5");

  const req2 = {
    headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3, 203.0.113.5" },
    socket: { remoteAddress: "100.64.0.1" },
  };
  assert.equal(extractClientIp(req2, { trustProxyHops: 1 }), "203.0.113.5");

  // 프록시가 단일 IP 로 덮어쓴 경우에도 정상 동작
  const req3 = {
    headers: { "x-forwarded-for": "203.0.113.5" },
    socket: { remoteAddress: "100.64.0.1" },
  };
  assert.equal(extractClientIp(req3, { trustProxyHops: 1 }), "203.0.113.5");

  // 2홉 프록시(예: Cloudflare → Railway) 설정 시 오른쪽에서 2번째 IP 채택
  const req4 = {
    headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.5, 172.68.1.1" },
    socket: { remoteAddress: "100.64.0.1" },
  };
  assert.equal(extractClientIp(req4, { trustProxyHops: 2 }), "203.0.113.5");
});

test("extractClientIp: X-Real-IP 폴백 · hops=0 헤더 무시 · portalClientIp 최우선 · 비정상 XFF 차단", () => {
  // XFF 없음 + hops=1 → X-Real-IP 사용
  assert.equal(
    extractClientIp({ headers: { "x-real-ip": "198.51.100.9" }, socket: { remoteAddress: "100.64.0.1" } }, { trustProxyHops: 1 }),
    "198.51.100.9",
  );

  // hops=0 → XFF · X-Real-IP 모두 무시하고 소켓 IP 만 사용
  assert.equal(
    extractClientIp(
      { headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "5.6.7.8" }, socket: { remoteAddress: "::ffff:192.0.2.10" } },
      { trustProxyHops: 0 },
    ),
    "192.0.2.10",
  );

  // 공유비밀 게이트를 통과한 req.portalClientIp 는 최우선(유효한 IP 만)
  assert.equal(
    extractClientIp(
      { portalClientIp: "198.51.100.77", headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } },
      { trustProxyHops: 1 },
    ),
    "198.51.100.77",
  );
  assert.equal(
    extractClientIp(
      { portalClientIp: ".....", headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } },
      { trustProxyHops: 1 },
    ),
    "203.0.113.5",
  );

  // 오른쪽 XFF 값이 비정상 문자열이면 그대로 키로 쓰지 않고 폴백
  assert.equal(
    extractClientIp(
      { headers: { "x-forwarded-for": "203.0.113.5, not-an-ip", "x-real-ip": "198.51.100.4" }, socket: { remoteAddress: "100.64.0.1" } },
      { trustProxyHops: 1 },
    ),
    "198.51.100.4",
  );
});

test("createSlidingWindowLimiter: 상한 초과 시 전체 clear 금지 · 만료 우선 제거 · 활성 차단 보호", () => {
  let now = 1_700_000_000_000;
  const lim = createSlidingWindowLimiter({ max: 3, windowMs: 60_000, maxEntries: 20, now: () => now });

  // 공격자 IP 차단 도달 (3회 통과, 4회째 차단)
  assert.equal(lim.isLimited("203.0.113.99"), false);
  assert.equal(lim.isLimited("203.0.113.99"), false);
  assert.equal(lim.isLimited("203.0.113.99"), false);
  assert.equal(lim.isLimited("203.0.113.99"), true);

  // 같은 창 안에서 200개의 다른 IP 유입(상한 20의 10배) → 맵 크기는 20 이하 유지, 공격자 IP 는 절대 풀리지 않음
  for (let i = 0; i < 200; i++) {
    assert.equal(lim.isLimited(`198.51.100.${i % 250}-${i}`), false);
    assert.ok(lim.size() <= 20, `map size exceeded cap: ${lim.size()}`);
  }
  assert.equal(lim.isLimited("203.0.113.99"), true, "상한 초과 트래픽으로 기존 차단 IP 가 초기화되면 안 된다");

  // 차단 중 연타해도 차단 창이 무한 연장되지 않음: 60초 경과 시 정상 복구
  now += 59_000;
  assert.equal(lim.isLimited("203.0.113.99"), true);
  now += 1_000;
  assert.equal(lim.isLimited("203.0.113.99"), false);
});

test("createSlidingWindowLimiter: 만료된 엔트리가 있으면 활성 엔트리 대신 만료 엔트리만 먼저 정리한다", () => {
  let now = 1_700_000_000_000;
  const lim = createSlidingWindowLimiter({ max: 2, windowMs: 10_000, maxEntries: 5, now: () => now });

  // t=0 에 3개 채움
  lim.isLimited("old-1");
  lim.isLimited("old-2");
  lim.isLimited("old-3");

  // t=6000 에 2개 활성 채움
  now += 6_000;
  lim.isLimited("active-1");
  lim.isLimited("active-2");
  assert.equal(lim.size(), 5);

  // t=11000 → old-1..3 만료, active-1..2 유효(남은 5초)
  now += 5_000;
  lim.isLimited("new-1");
  assert.equal(lim.size(), 3, "만료된 3건만 정리되고 활성 2건 + 신규 1건 = 3건이 남아야 한다");
  assert.equal(lim.isLimited("active-1"), false);
  assert.equal(lim.isLimited("active-1"), true, "active-1 의 기존 카운트가 보존돼야 한다");
});

test("createRouteLimiter: X-Forwarded-For 왼쪽 스푸핑 차단 · Retry-After · 상한 초과 시 차단 유지", () => {
  let now = 1_700_000_000_000;
  const rl = createRouteLimiter({ maxEntries: 15, trustProxyHops: 1, now: () => now });
  const mw = rl.limit("testBucket", 2, 60_000);
  const otherMw = rl.limit("otherBucket", 5, 60_000);

  const invoke = (middleware, req) => {
    let passed = false;
    let status = 200;
    let body = null;
    const headers = {};
    const res = {
      set(k, v) { headers[k.toLowerCase()] = v; },
      status(code) { status = code; return this; },
      json(data) { body = data; return this; },
    };
    middleware(req, res, () => { passed = true; });
    return { passed, status, body, headers };
  };

  // 매 요청마다 왼쪽 XFF 를 바꿔 보내도 오른쪽 프록시 IP(203.0.113.5)가 같으면 한 버킷으로 잡힌다
  const r1 = invoke(mw, { headers: { "x-forwarded-for": "10.0.0.1, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } });
  const r2 = invoke(mw, { headers: { "x-forwarded-for": "10.0.0.2, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } });
  const r3 = invoke(mw, { headers: { "x-forwarded-for": "10.0.0.3, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } });
  assert.equal(r1.passed, true);
  assert.equal(r2.passed, true);
  assert.equal(r3.passed, false);
  assert.equal(r3.status, 429);
  assert.equal(r3.body.error, "too_many_requests");
  assert.equal(r3.headers["retry-after"], "60");

  // 다른 버킷으로 상한(15)을 크게 넘는 50개 IP 요청을 쏟아부어도 203.0.113.5 차단은 유지된다
  for (let i = 1; i <= 50; i++) {
    const o = invoke(otherMw, { headers: { "x-forwarded-for": `198.51.100.${i}` }, socket: { remoteAddress: "100.64.0.1" } });
    assert.equal(o.passed, true);
    assert.ok(rl.size() <= 15);
  }
  const r4 = invoke(mw, { headers: { "x-forwarded-for": "10.0.0.99, 203.0.113.5" }, socket: { remoteAddress: "100.64.0.1" } });
  assert.equal(r4.passed, false);
  assert.equal(r4.status, 429);

  // 공유비밀 게이트 통과 요청(req.portalClientIp)은 같은 프록시 IP 뒤에서도 사용자별로 분리된다
  const p1 = invoke(mw, { portalClientIp: "198.51.100.201", headers: { "x-forwarded-for": "203.0.113.5" } });
  const p2 = invoke(mw, { portalClientIp: "198.51.100.202", headers: { "x-forwarded-for": "203.0.113.5" } });
  assert.equal(p1.passed, true);
  assert.equal(p2.passed, true);
});

test("createCooldownGuard: 상한 초과 시 전체 초기화 없이 쿨다운 · 중복 차단 유지", () => {
  let now = 1_700_000_000_000;
  const guard = createCooldownGuard({ maxEntries: 10, dupWindowMs: 600_000, now: () => now });

  assert.equal(guard.check("review", "u-victim", "hello world", 30_000), null);
  for (let i = 0; i < 9; i++) {
    assert.equal(guard.check("review", `u-${i}`, `msg-${i}`, 30_000), null);
  }
  assert.equal(guard.size(), 10);
  // 직전 기록(u-victim)이 쿨다운 중이고, 1건 더 들어와 상한 초과 시에도 최근 쿨다운은 유지됨
  assert.equal(guard.check("review", "u-victim", "another", 30_000), "cooldown");
  now += 35_000;
  assert.equal(guard.check("review", "u-victim", "hello world", 30_000), "duplicate");
});

test("정적 회귀 가드: server.js · killrace-apply.cjs · killrace-members.cjs · intake-api.cjs 에 XFF[0] 신뢰 및 전체 clear 없음", () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
  const srv = read("server.js");
  assert.match(srv, /app\.set\("trust proxy", TRUST_PROXY_HOPS\);/, "server.js 에 trust proxy 설정 필수");
  assert.doesNotMatch(srv, /x-forwarded-for["']\]\?\.split\(","\)\[0\]/, "server.js 에 x-forwarded-for[0] 직접 추출 잔존 금지");
  assert.doesNotMatch(srv, /\(req\.headers\["x-forwarded-for"\] \|\| ""\)\.split\(","\)\[0\]/, "server.js 에 x-forwarded-for[0] 직접 추출 잔존 금지");
  assert.doesNotMatch(srv, /\b(?:hits|rlBuckets|gcHits|lastPost)\.clear\(\)/, "server.js 레이트리밋 맵에 전체 clear() 잔존 금지");

  const ka = read("killrace-apply.cjs");
  assert.doesNotMatch(ka, /x-forwarded-for"\)\s*\|\|\s*""\)\.split\(","\)\[0\]/, "killrace-apply.cjs 에 x-forwarded-for[0] 직접 추출 잔존 금지");

  const km = read("killrace-members.cjs");
  assert.doesNotMatch(km, /if\s*\(hits\.size\s*>\s*5000\)\s*hits\.clear\(\)/, "killrace-members.cjs 에 hits.clear() 잔존 금지");

  const ia = read("intake-api.cjs");
  assert.doesNotMatch(ia, /if\s*\(daily\.size\s*>\s*5000\)\s*daily\.clear\(\)/, "intake-api.cjs 에 daily.clear() 잔존 금지");
});
