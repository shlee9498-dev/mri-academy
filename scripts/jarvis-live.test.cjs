"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const {
  mountJarvisLive,
  maskSensitiveText,
  isRedlineAction,
  buildDigestBriefing,
  JARVIS_TOOLS,
  DEFAULT_GEMINI_MODEL,
} = require("../lib/jarvis-live.cjs");

const ROOT = path.join(__dirname, "..");

/**
 * Zero-dependency Express-compatible mini app for running real HTTP/SSE/long-poll
 * integration tests inside `npm run check` (before `npm ci` installs express).
 */
function createMiniApp() {
  const routes = [];
  const register = (method, routePath, ...handlers) => {
    routes.push({ method, routePath, handlers });
  };

  const app = {
    get: (p, ...h) => register("GET", p, ...h),
    post: (p, ...h) => register("POST", p, ...h),
  };

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url, "http://127.0.0.1");
    req.path = parsed.pathname;
    req.query = Object.fromEntries(parsed.searchParams.entries());

    res.status = (code) => {
      res.statusCode = code;
      return res;
    };
    res.type = (t) => {
      if (t === "html") res.setHeader("Content-Type", "text/html; charset=utf-8");
      else res.setHeader("Content-Type", t);
      return res;
    };
    res.json = (obj) => {
      if (!res.getHeader("Content-Type")) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      res.end(JSON.stringify(obj));
      return res;
    };
    res.send = (payload) => {
      res.end(payload);
      return res;
    };

    const matched = routes.find((r) => r.method === req.method && r.routePath === req.path);
    if (!matched) {
      res.statusCode = 404;
      return res.json({ ok: false, error: "not_found" });
    }

    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (chunks.length) {
        try {
          req.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          req.body = {};
        }
      } else {
        req.body = {};
      }

      let idx = 0;
      const next = () => {
        const fn = matched.handlers[idx++];
        if (!fn) return;
        Promise.resolve(fn(req, res, next)).catch((err) => {
          if (!res.headersSent) {
            res.status(500).json({ ok: false, error: err && err.message ? err.message : "internal_error" });
          }
        });
      };
      next();
    });
  });

  return { app, server };
}

async function startHarness(deps = {}) {
  const { app, server } = createMiniApp();
  const jarvis = mountJarvisLive(app, {
    toolWaitMs: 2500,
    sseHeartbeatMs: 60_000,
    ...deps,
  });

  const jarvisHtml = fs.readFileSync(path.join(ROOT, "jarvis.html"), "utf8");
  const jarvisManifest = fs.readFileSync(path.join(ROOT, "jarvis.webmanifest"), "utf8");
  app.get("/jarvis", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.type("html").send(jarvisHtml);
  });
  app.get("/jarvis.webmanifest", (_req, res) => {
    res.type("application/manifest+json").send(jarvisManifest);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, urlPath, { headers = {}, body } = {}) {
    const res = await fetch(baseUrl + urlPath, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, headers: res.headers, text, json };
  }

  async function close() {
    jarvis.close();
    await new Promise((resolve) => server.close(resolve));
  }

  return { baseUrl, req, jarvis, close };
}

test("status endpoint returns boolean readiness with zero secret leakage", async () => {
  const h = await startHarness({
    ownerToken: "super-secret-owner-tok-123",
    bridgeSecret: "super-secret-bridge-456",
    geminiApiKey: "AIza-fake-never-leak-789",
  });
  try {
    const res = await h.req("GET", "/api/jarvis/status");
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.enabled, true);
    assert.deepEqual(res.json.configured, {
      ownerToken: true,
      bridgeSecret: true,
      geminiApiKey: true,
    });
    assert.equal(res.json.model, DEFAULT_GEMINI_MODEL);
    assert.equal(res.json.bridgeOnline, false);
    assert.equal(res.json.pubgActive, false);
    assert.equal(res.json.listenMode, "free");
    assert.equal(res.json.stealthMode, false);
    assert.equal(res.json.bufferedPushes, 0);
    assert.ok(!res.text.includes("super-secret-owner-tok-123"));
    assert.ok(!res.text.includes("super-secret-bridge-456"));
    assert.ok(!res.text.includes("AIza-fake-never-leak-789"));
  } finally {
    await h.close();
  }
});

test("fail-closed 503 when env unset and 401/403 on missing/wrong tokens", async () => {
  const unset = await startHarness({ ownerToken: "", bridgeSecret: "", geminiApiKey: "" });
  try {
    const rOwner = await unset.req("POST", "/api/jarvis/ephemeral-token");
    assert.equal(rOwner.status, 503);
    assert.equal(rOwner.json.error, "jarvis_not_configured");

    const rBridge = await unset.req("POST", "/api/jarvis/bridge/heartbeat", { body: { pubgActive: false } });
    assert.equal(rBridge.status, 503);
    assert.equal(rBridge.json.error, "jarvis_bridge_not_configured");
  } finally {
    await unset.close();
  }

  const h = await startHarness({
    ownerToken: "owner-valid-token",
    bridgeSecret: "bridge-valid-secret",
    geminiApiKey: "fake-gemini-key",
  });
  try {
    const noOwner = await h.req("POST", "/api/jarvis/tool-call", { body: { tool: "get_active_status" } });
    assert.equal(noOwner.status, 401);

    const badOwner = await h.req("POST", "/api/jarvis/tool-call", {
      headers: { Authorization: "Bearer wrong-token" },
      body: { tool: "get_active_status" },
    });
    assert.equal(badOwner.status, 403);

    const noBridge = await h.req("GET", "/api/jarvis/bridge/poll?waitMs=0");
    assert.equal(noBridge.status, 401);

    const badBridge = await h.req("GET", "/api/jarvis/bridge/poll?waitMs=0", {
      headers: { "x-jarvis-bridge-secret": "nope" },
    });
    assert.equal(badBridge.status, 403);
  } finally {
    await h.close();
  }
});

test("ephemeral token issuance locks model, Korean system prompt, 5 tools, and never exposes GEMINI_API_KEY", async () => {
  const captured = [];
  const fakeFetch = async (url, init) => {
    captured.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ name: "auth_tokens/ephemeral_short_lived_xyz" }),
    };
  };

  const h = await startHarness({
    ownerToken: "owner-tok",
    bridgeSecret: "bridge-sec",
    geminiApiKey: "REAL_KEY_MUST_NEVER_APPEAR_IN_BROWSER",
    fetchImpl: fakeFetch,
  });
  try {
    const res = await h.req("POST", "/api/jarvis/ephemeral-token", {
      headers: { Authorization: "Bearer owner-tok" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.mode, "ephemeral_token");
    assert.equal(res.json.token, "auth_tokens/ephemeral_short_lived_xyz");
    assert.ok(res.json.wsUrl.startsWith("wss://"));
    assert.equal(res.json.tools.length, 5);
    assert.deepEqual(
      res.json.tools.map((t) => t.name),
      ["dispatch_to_orca", "get_needs_you_summary", "approve_needs_you", "get_active_status", "set_jarvis_mode"]
    );
    assert.ok(res.json.systemInstruction.includes("1~2문장"));
    assert.ok(res.json.systemInstruction.includes("LUFS"));
    assert.ok(res.json.systemInstruction.includes("4대 불가역 레드라인"));
    assert.ok(!res.text.includes("REAL_KEY_MUST_NEVER_APPEAR_IN_BROWSER"));

    assert.equal(captured.length, 1);
    assert.ok(captured[0].url.endsWith("/v1alpha/auth_tokens"));
    assert.equal(captured[0].headers["x-goog-api-key"], "REAL_KEY_MUST_NEVER_APPEAR_IN_BROWSER");
    assert.equal(captured[0].body.uses, 1);
    assert.equal(captured[0].body.live_connect_constraints.model, DEFAULT_GEMINI_MODEL);
    assert.equal(captured[0].body.live_connect_constraints.config.tools[0].function_declarations.length, 5);
  } finally {
    await h.close();
  }
});

test("set_jarvis_mode switches listen_mode (free/wake/tap) and stealth_mode with PII/amount masking", async () => {
  const h = await startHarness({
    ownerToken: "owner-tok",
    bridgeSecret: "bridge-sec",
    geminiApiKey: "fake-key",
  });
  try {
    for (const mode of ["wake", "tap", "free"]) {
      const r = await h.req("POST", "/api/jarvis/tool-call", {
        headers: { Authorization: "Bearer owner-tok" },
        body: { tool: "set_jarvis_mode", args: { listen_mode: mode } },
      });
      assert.equal(r.status, 200);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.mode.listenMode, mode);
    }

    const bad = await h.req("POST", "/api/jarvis/tool-call", {
      headers: { Authorization: "Bearer owner-tok" },
      body: { tool: "set_jarvis_mode", args: { listen_mode: "invalid" } },
    });
    assert.equal(bad.status, 400);

    // Enable stealth_mode
    const onStealth = await h.req("POST", "/api/jarvis/tool-call", {
      headers: { Authorization: "Bearer owner-tok" },
      body: { tool: "set_jarvis_mode", args: { stealth_mode: true } },
    });
    assert.equal(onStealth.status, 200);
    assert.equal(onStealth.json.mode.stealthMode, true);

    // Verify masking helper masks amounts, bank accounts, phones, emails, and names
    const masked = maskSensitiveText(
      "이주형님 199,000원 토스 1002-4781-4797 010-5264-9498 shlee9498@gmail.com PR #844 deadbeef 완료"
    );
    assert.ok(!masked.includes("199,000"));
    assert.ok(!masked.includes("1002-4781-4797"));
    assert.ok(!masked.includes("010-5264-9498"));
    assert.ok(!masked.includes("shlee9498@gmail.com"));
    assert.ok(!masked.includes("이주형"));
    assert.ok(!masked.includes("deadbeef"));
  } finally {
    await h.close();
  }
});

test("end-to-end tool-call -> bridge poll -> bridge result round-trip for all 4 Orca tools + redline guard", async () => {
  const h = await startHarness({
    ownerToken: "owner-tok",
    bridgeSecret: "bridge-sec",
    geminiApiKey: "fake-key",
  });
  const ownerHdr = { Authorization: "Bearer owner-tok" };
  const bridgeHdr = { "x-jarvis-bridge-secret": "bridge-sec" };

  try {
    // Heartbeat so bridge is online
    const hb = await h.req("POST", "/api/jarvis/bridge/heartbeat", {
      headers: bridgeHdr,
      body: { pubgActive: false, host: "main-pc", version: "1.1.0" },
    });
    assert.equal(hb.status, 200);
    assert.equal(hb.json.bridgeOnline, true);

    // Redline guard checks before hitting bridge
    assert.equal(isRedlineAction("결제 환불 진행"), true);
    assert.equal(isRedlineAction("운영 DB 마이그레이션 실행"), true);
    assert.equal(isRedlineAction("전체 공지 발송"), true);
    assert.equal(isRedlineAction("데이터 삭제"), true);
    assert.equal(isRedlineAction("썸네일 시안 A 선택"), false);

    // 1) approve_needs_you with confirmed=false MUST be blocked
    const blocked1 = await h.req("POST", "/api/jarvis/tool-call", {
      headers: ownerHdr,
      body: {
        tool: "approve_needs_you",
        args: { item_number: 701, answer: "결제 환불 승인", confirmed: false },
      },
    });
    assert.equal(blocked1.status, 200);
    assert.equal(blocked1.json.ok, false);
    assert.equal(blocked1.json.needs_confirmation, true);
    assert.equal(blocked1.json.redline, true);

    // 2) approve_needs_you redline via earphone_tap MUST STILL require vocal confirmation
    const blockedEarphone = await h.req("POST", "/api/jarvis/tool-call", {
      headers: ownerHdr,
      body: {
        tool: "approve_needs_you",
        args: { item_number: 701, answer: "운영 DB 쓰기 진행", confirmed: true, source: "earphone_tap" },
      },
    });
    assert.equal(blockedEarphone.status, 200);
    assert.equal(blockedEarphone.json.ok, false);
    assert.equal(blockedEarphone.json.needs_confirmation, true);
    assert.equal(blockedEarphone.json.redline, true);

    // 3) Helper to execute full tool-call <-> bridge poll <-> bridge result round-trip
    async function roundTrip(tool, args, bridgeReply) {
      const toolPromise = h.req("POST", "/api/jarvis/tool-call", {
        headers: ownerHdr,
        body: { tool, args },
      });
      const polled = await h.req("GET", "/api/jarvis/bridge/poll?waitMs=1500", {
        headers: bridgeHdr,
      });
      assert.equal(polled.status, 200);
      assert.equal(polled.json.commands.length, 1);
      const cmd = polled.json.commands[0];
      assert.equal(cmd.tool, tool);

      const posted = await h.req("POST", "/api/jarvis/bridge/result", {
        headers: bridgeHdr,
        body: { commandId: cmd.commandId, ok: true, summary: bridgeReply, data: { tool } },
      });
      assert.equal(posted.status, 200);
      assert.equal(posted.json.resolvedWaiters, 1);

      const finalRes = await toolPromise;
      assert.equal(finalRes.status, 200);
      assert.equal(finalRes.json.ok, true);
      return finalRes.json;
    }

    const rDispatch = await roundTrip(
      "dispatch_to_orca",
      { order: "인스타 예약 확인" },
      "총무에게 넘겼어. 끝나면 바로 알려줄게."
    );
    assert.ok(rDispatch.summary.includes("총무"));

    const rNeeds = await roundTrip(
      "get_needs_you_summary",
      {},
      "확인 필요한 거 1건 있어. 702번 시안 선택이야."
    );
    assert.ok(rNeeds.summary.includes("702번"));

    const rApproveNonRedlineEarphone = await roundTrip(
      "approve_needs_you",
      { item_number: 702, answer: "시안 A 선택", confirmed: true, source: "earphone_tap" },
      "702번 항목 반영했어."
    );
    assert.ok(rApproveNonRedlineEarphone.summary.includes("702번"));

    const rApproveRedlineVoice = await roundTrip(
      "approve_needs_you",
      { item_number: 701, answer: "결제 환불 승인", confirmed: true, source: "voice" },
      "701번 결제 건 승인 반영했어."
    );
    assert.ok(rApproveRedlineVoice.summary.includes("701번"));

    const rStatus = await roundTrip(
      "get_active_status",
      {},
      "진행 중 2건, 확인 필요 0건이야."
    );
    assert.ok(rStatus.summary.includes("진행 중 2건"));
  } finally {
    await h.close();
  }
});

test("PUBG pubgActive=true buffers non-urgent pushes into Digest Queue and flushes max 3 lines when pubgActive=false", async () => {
  const h = await startHarness({
    ownerToken: "owner-tok",
    bridgeSecret: "bridge-sec",
    geminiApiKey: "fake-key",
  });
  const bridgeHdr = { "x-jarvis-bridge-secret": "bridge-sec" };

  try {
    // Turn PUBG ON
    await h.req("POST", "/api/jarvis/bridge/heartbeat", {
      headers: bridgeHdr,
      body: { pubgActive: true, host: "main-pc" },
    });

    // Push 4 non-urgent completion notices while PUBG active
    for (let i = 1; i <= 4; i++) {
      const p = await h.req("POST", "/api/jarvis/bridge/push", {
        headers: bridgeHdr,
        body: { summary: `작업 ${i}번 정상 완료됐어.`, urgent: false },
      });
      assert.equal(p.status, 200);
      assert.equal(p.json.buffered, true);
      assert.equal(p.json.reason, "pubg_active");
      assert.equal(p.json.bufferedPushes, i);
    }

    const st = await h.req("GET", "/api/jarvis/status");
    assert.equal(st.json.pubgActive, true);
    assert.equal(st.json.bufferedPushes, 4);
    assert.equal(st.json.digestQueueCount, 4);

    // Connect SSE stream before PUBG exits to verify live briefing broadcast
    const sseEvents = [];
    const sseAbort = new AbortController();
    const sseReady = new Promise((resolve) => {
      fetch(`${h.baseUrl}/api/jarvis/events?token=owner-tok`, { signal: sseAbort.signal })
        .then(async (res) => {
          assert.equal(res.status, 200);
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const blocks = buf.split("\n\n");
            buf = blocks.pop();
            for (const blk of blocks) {
              if (blk.includes("event: status")) resolve();
              if (blk.includes("event: briefing")) sseEvents.push(blk);
            }
          }
        })
        .catch(() => {});
    });
    await sseReady;

    // Exit PUBG -> automatic max 3-line digest flush
    const hbExit = await h.req("POST", "/api/jarvis/bridge/heartbeat", {
      headers: bridgeHdr,
      body: { pubgActive: false, host: "main-pc" },
    });
    assert.equal(hbExit.status, 200);
    assert.equal(hbExit.json.pubgActive, false);
    assert.equal(hbExit.json.bufferedPushes, 0);
    assert.equal(hbExit.json.flushedDigest.count, 4);
    assert.ok(hbExit.json.flushedDigest.summary.includes("밀린 알림 4건"));
    assert.ok(hbExit.json.flushedDigest.summary.includes("외 1건"));

    await new Promise((r) => setTimeout(r, 80));
    sseAbort.abort();
    assert.ok(sseEvents.length >= 1, "SSE received auto-flushed digest briefing");
    assert.ok(sseEvents[0].includes("밀린 알림 4건"));

    // Verify digest formatter directly
    const digestStealth = buildDigestBriefing(["홍길동님 500,000원 정산 완료"], { stealth: true });
    assert.ok(!digestStealth.includes("500,000"));
    assert.ok(!digestStealth.includes("홍길동"));
  } finally {
    await h.close();
  }
});

test("/jarvis serves jarvis.html HTTP 200 with Media Session, OLED Pocket Shield, 3-stage listen, stealth, and zero hardcoded secrets", async () => {
  const h = await startHarness({
    ownerToken: "owner-tok",
    bridgeSecret: "bridge-sec",
    geminiApiKey: "fake-key",
  });
  try {
    const res = await h.req("GET", "/jarvis");
    assert.equal(res.status, 200);
    assert.ok(res.text.includes("<!DOCTYPE html>"));
    assert.ok(res.text.includes("navigator.mediaSession.setActionHandler"));
    assert.ok(res.text.includes('"nexttrack"') && res.text.includes('"previoustrack"'));
    assert.ok(res.text.includes('id="pocketShield"'));
    assert.ok(res.text.includes("background: #000000"));
    assert.ok(res.text.includes('data-listen="free"') && res.text.includes('data-listen="wake"') && res.text.includes('data-listen="tap"'));
    assert.ok(res.text.includes('id="stealthBtn"'));
    assert.ok(res.text.includes("navigator.wakeLock.request"));
    assert.ok(res.text.includes("echoCancellation: true"));
    assert.ok(!res.text.includes("AIza"));
    assert.ok(!res.text.includes("GEMINI_API_KEY"));

    const manifestRes = await h.req("GET", "/jarvis.webmanifest");
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.json.start_url, "/jarvis");
    assert.equal(JARVIS_TOOLS.length, 5);
  } finally {
    await h.close();
  }
});
