"use strict";

const crypto = require("node:crypto");

const DEFAULT_GEMINI_MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025";
const DEFAULT_GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_API_VERSION = "v1alpha";
const DEFAULT_GEMINI_WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained";

const LISTEN_MODES = new Set(["free", "wake", "tap"]);
const MAX_PENDING_COMMANDS = 50;
const MAX_DIGEST_QUEUE = 50;
const COMMAND_TTL_MS = 60_000;
const DIGEST_TTL_MS = 4 * 60 * 60_000;
const DEFAULT_TOOL_WAIT_MS = 25_000;
const DEFAULT_POLL_WAIT_MS = 20_000;
const MAX_POLL_WAIT_MS = 25_000;
const DEFAULT_BRIDGE_TTL_MS = 45_000;
const SSE_HEARTBEAT_MS = 25_000;

const REDLINE_PATTERNS = [
  /결제|송금|환불|입금|출금|정산|청구|카드\s*취소|계좌\s*이체/i,
  /삭제|제거|폐기|초기화|드랍|\bdrop\s+table\b|\bdelete\b|\btruncate\b/i,
  /운영\s*db|프로덕션\s*db|\bprod(?:uction)?\s*db\b|\bddl\b|마이그레이션|스키마\s*변경|운영\s*데이터\s*쓰기/i,
  /최초\s*대외\s*공지|전체\s*공지|대외\s*공지|공식\s*공지|대외\s*발표|유튜브\s*공개|인스타\s*게시|전체\s*발송/i,
];

const JARVIS_TOOLS = [
  {
    name: "dispatch_to_orca",
    description:
      "오너의 음성 지시를 본컴 Orca 총무(chongmu)에게 실제 작업으로 전달한다. 무거운 작업은 비동기로 넘기고 완료되면 1줄 보고한다.",
    parameters: {
      type: "OBJECT",
      properties: {
        order: {
          type: "STRING",
          description: "총무에게 전달할 구체적인 작업 지시 내용",
        },
      },
      required: ["order"],
    },
  },
  {
    name: "get_needs_you_summary",
    description:
      "오너 확인이 필요한 Orca 항목(Needs you)을 조회해 1~2문장 초간결 반말로 요약한다.",
    parameters: {
      type: "OBJECT",
      properties: {
        stealth: {
          type: "BOOLEAN",
          description: "스텔스 모드일 때 금액·계좌·연락처·실명을 마스킹할지 여부",
        },
      },
    },
  },
  {
    name: "approve_needs_you",
    description:
      "오너 확인 필요 항목에 승인·선택 답변을 반영한다. 결제·삭제·운영 DB 쓰기·최초 대외 공지 등 4대 불가역 레드라인은 반드시 1문장 복창 후 오너 확답을 받아 confirmed=true로만 호출해야 한다.",
    parameters: {
      type: "OBJECT",
      properties: {
        item_number: {
          type: "INTEGER",
          description: "승인 또는 답변할 항목 번호",
        },
        answer: {
          type: "STRING",
          description: "오너의 결정 또는 답변 내용",
        },
        confirmed: {
          type: "BOOLEAN",
          description: "오너가 복창 확인 후 명시적으로 진행을 확답했는지 여부",
        },
      },
      required: ["item_number", "answer", "confirmed"],
    },
  },
  {
    name: "get_active_status",
    description:
      "현재 진행 중인 작업과 밀린 완료 묶음(Digest Queue)을 최대 3줄 10초 브리핑으로 요약한다.",
    parameters: {
      type: "OBJECT",
      properties: {
        stealth: {
          type: "BOOLEAN",
          description: "스텔스 마스킹 적용 여부",
        },
        flush_digest: {
          type: "BOOLEAN",
          description: "밀린 완료 알림 큐를 함께 정리해서 비울지 여부 (기본 true)",
        },
      },
    },
  },
  {
    name: "set_jarvis_mode",
    description:
      "자비스 청취 모드(free/wake/tap), 스텔스 모드(사람 있어/조용히), 방해금지 모드를 즉시 전환한다.",
    parameters: {
      type: "OBJECT",
      properties: {
        listen_mode: {
          type: "STRING",
          description: "청취 모드: free(자유 대화), wake(호출어 자비스야), tap(이어폰/버튼 탭 전용)",
          enum: ["free", "wake", "tap"],
        },
        stealth_mode: {
          type: "BOOLEAN",
          description: "스텔스 모드(금액·계좌·실명 마스킹 + 5초 통화 위장 톤) 활성화 여부",
        },
        dnd_mode: {
          type: "BOOLEAN",
          description: "방해금지(완료 알림을 Digest Queue에 모으기) 활성화 여부",
        },
      },
    },
  },
];

function buildSystemInstruction({ listenMode = "free", stealthMode = false } = {}) {
  const modeHint =
    listenMode === "wake"
      ? "현재 청취 모드는 호출어(wake) 모드다. 오너가 '자비스'라고 부른 지시에만 응답해."
      : listenMode === "tap"
        ? "현재 청취 모드는 버튼(tap) 모드다. 버튼 입력으로 전달된 요청에만 짧게 응답해."
        : "현재 청취 모드는 자유 대화(free) 모드다. 자연스럽게 바로 응답하고 오너가 말을 끊으면 즉시 멈춰.";

  const stealthHint = stealthMode
    ? "현재 스텔스 모드가 켜져 있다. 주변에 사람이 있으니 금액, 계좌, 전화번호, 실명, 민감 내부 이슈는 절대 직접 말하지 말고 '1번 건 정상 처리됐어'처럼 5초 이내 일반 통화 톤으로 답해."
    : "오너가 '사람 있어' 또는 '조용히'라고 말하면 즉시 set_jarvis_mode(stealth_mode=true)를 호출해 스텔스 모드로 전환해.";

  return [
    "너는 이무리 오너 전용 실시간 AI 비서 자비스다.",
    "말투 규칙: 무조건 1~2문장 초간결 반말로 답해. 운전, 운동, 게임 중 5초 안에 들을 수 있게 군더더기 없이 핵심만 말해.",
    "금지 규칙: LUFS, SHA, 커밋 해시, PR 번호, 파일 경로, 스택트레이스, 서버 로그 같은 기술 수치와 개발 용어는 절대 말하지 마.",
    "4대 불가역 레드라인(결제, 삭제, 운영 DB 쓰기, 최초 대외 공지): 절대 바로 실행하지 말고 반드시 1문장으로 복창해서 물어봐('결제 건 처리할게, 진행할까?'). 오너가 '진행해' 또는 '응'으로 확답했을 때만 confirmed=true로 approve_needs_you를 호출해.",
    "모드 전환: '자유 대화', '호출어 모드', '버튼 모드', '사람 있어', '조용히', '방해금지' 요청은 즉시 set_jarvis_mode로 반영해.",
    "밀린 알림 정리 요청('밀린 거 정리해', '상태 알려줘')은 get_active_status를 호출해 최대 3줄 10초 이내로 요약해.",
    modeHint,
    stealthHint,
  ].join("\n");
}

const JARVIS_SYSTEM_INSTRUCTION = buildSystemInstruction();

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (!a || !b) return false;
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}

function stripTechJargon(text) {
  let s = String(text || "");
  s = s.replace(/\b(?:PR|pr)\s*#\d+\b/g, "작업 건");
  s = s.replace(/\b[0-9a-f]{7,40}\b/gi, "");
  s = s.replace(/-?\d+(?:\.\d+)?\s*LUFS\b/gi, "");
  s = s.replace(/[A-Za-z]:\\[^\s,)]+/g, "");
  s = s.replace(/(?:\/[A-Za-z0-9._-]+){2,}/g, "");
  s = s.replace(/\s{2,}/g, " ").trim();
  return s;
}

function maskSensitiveText(text) {
  let s = stripTechJargon(text);
  // Email addresses
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "메일 주소");
  // Korean mobile / landline phone numbers
  s = s.replace(/\b01[016789][-\s]?\d{3,4}[-\s]?\d{4}\b/g, "연락처");
  s = s.replace(/\b0\d{1,2}-\d{3,4}-\d{4}\b/g, "연락처");
  // Bank account numbers (hyphenated 3-group or 10~14 consecutive digits)
  s = s.replace(/\b\d{3,4}-\d{2,6}-\d{2,6}(?:-\d{1,3})?\b/g, "지정 계좌");
  s = s.replace(/\b\d{10,14}\b/g, "지정 계좌");
  // KRW / USD currency amounts
  s = s.replace(/(?:₩|￦|\$)\s?\d[\d,]*(?:\.\d+)?/g, "해당 금액");
  s = s.replace(/\d[\d,]*(?:\.\d+)?\s*(?:만\s*원|억\s*원|천\s*원|원|KRW|USD)/gi, "해당 금액");
  // Labeled real names or Korean names with honorifics/roles
  s = s.replace(/(?:실명|성함|입금자|예금주|이름)\s*[:：]?\s*[가-힣]{2,4}/g, "담당 인원");
  s = s.replace(/[가-힣]{2,4}\s?(?:님|씨|수강생|트레이너|대표)/g, "해당 인원");
  s = s.replace(/\s{2,}/g, " ").trim();
  return s;
}

function conciseKoreanSummary(text, { stealth = false, maxChars = 150 } = {}) {
  const cleaned = stealth ? maskSensitiveText(text) : stripTechJargon(text);
  const limit = stealth ? Math.min(maxChars, 110) : maxChars;
  if (!cleaned) return stealth ? "요청한 건 정상 처리됐어." : "확인했어.";
  const sentences = cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const picked = sentences.slice(0, 2).join(" ");
  if (picked.length <= limit) return picked;
  return picked.slice(0, Math.max(10, limit - 1)).trimEnd() + "…";
}

function isRedlineAction(text) {
  const s = String(text || "");
  if (!s.trim()) return false;
  return REDLINE_PATTERNS.some((re) => re.test(s));
}

function buildDigestBriefing(items, { stealth = false, maxLines = 3 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) {
    return "밀린 알림 없어. 지금은 조용해.";
  }
  const capped = list.slice(-maxLines);
  const lines = capped.map((item, idx) => {
    const raw = typeof item === "string" ? item : item.summary || item.rawSummary || "완료 항목";
    const text = conciseKoreanSummary(raw, { stealth, maxChars: stealth ? 44 : 58 });
    return `${idx + 1}번 ${text}`;
  });
  const extra = list.length > maxLines ? ` 외 ${list.length - maxLines}건` : "";
  return `밀린 알림 ${list.length}건 정리할게. ${lines.join(" / ")}${extra}`;
}

function extractOwnerToken(req, { allowQuery = false } = {}) {
  const authHeader = String(req.headers && req.headers.authorization || "");
  if (authHeader.startsWith("Bearer ")) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const hdrToken = String((req.headers && req.headers["x-jarvis-owner-token"]) || "").trim();
  if (hdrToken) return hdrToken;
  if (allowQuery && req.query && typeof req.query.token === "string") {
    const qt = req.query.token.trim();
    if (qt) return qt;
  }
  return "";
}

function mountJarvisLive(app, deps = {}) {
  const now = deps.now || Date.now;
  const fetchImpl = deps.fetchImpl || fetch;
  const limit = deps.limit || (() => (_req, _res, next) => next());
  const getEnv = (key, depKey) => {
    if (depKey && deps[depKey] !== undefined) return String(deps[depKey] || "");
    return String(process.env[key] || "");
  };

  const getOwnerToken = () => getEnv("JARVIS_OWNER_TOKEN", "ownerToken").trim();
  const getBridgeSecret = () => getEnv("JARVIS_BRIDGE_SECRET", "bridgeSecret").trim();
  const getGeminiApiKey = () => getEnv("GEMINI_API_KEY", "geminiApiKey").trim();
  const getGeminiModel = () =>
    (getEnv("JARVIS_GEMINI_MODEL", "geminiModel").trim() || DEFAULT_GEMINI_MODEL);
  const getGeminiApiBase = () =>
    (getEnv("JARVIS_GEMINI_API_BASE", "geminiApiBase").trim() || DEFAULT_GEMINI_API_BASE).replace(/\/+$/, "");
  const getGeminiApiVersion = () =>
    (getEnv("JARVIS_GEMINI_API_VERSION", "geminiApiVersion").trim() || DEFAULT_GEMINI_API_VERSION).replace(/^\/+|\/+$/g, "");
  const getGeminiWsUrl = () =>
    (getEnv("JARVIS_GEMINI_WS_URL", "geminiWsUrl").trim() || DEFAULT_GEMINI_WS_URL);

  const toolWaitMsDefault = Math.max(50, Number(deps.toolWaitMs ?? DEFAULT_TOOL_WAIT_MS) || DEFAULT_TOOL_WAIT_MS);
  const bridgeTtlMs = Math.max(1000, Number(deps.bridgeTtlMs ?? DEFAULT_BRIDGE_TTL_MS) || DEFAULT_BRIDGE_TTL_MS);
  const sseHeartbeatMs = Math.max(1000, Number(deps.sseHeartbeatMs ?? SSE_HEARTBEAT_MS) || SSE_HEARTBEAT_MS);

  const bridgeState = {
    lastHeartbeatAt: null,
    host: null,
    version: null,
    pubgActive: false,
  };

  const modeState = {
    listenMode: "free",
    stealthMode: false,
    dndMode: false,
    updatedAt: null,
  };

  /** @type {Map<string, any>} */
  const pendingCommands = new Map();
  /** @type {Array<{ resolve: Function, timer: any }>} */
  const pollWaiters = [];
  /** @type {Array<{ id: string, rawSummary: string, category: string, urgent: boolean, source: string, createdAt: number }>} */
  const digestQueue = [];
  /** @type {Set<{ res: any, timer: any }>} */
  const sseClients = new Set();

  function isBridgeOnline() {
    if (!bridgeState.lastHeartbeatAt) return false;
    return now() - bridgeState.lastHeartbeatAt <= bridgeTtlMs;
  }

  function pruneExpired() {
    const t = now();
    for (const [id, cmd] of pendingCommands.entries()) {
      if (cmd.expiresAt <= t) {
        for (const w of cmd.waiters) {
          clearTimeout(w.timer);
          w.resolve(null);
        }
        pendingCommands.delete(id);
      }
    }
    while (digestQueue.length > 0 && t - digestQueue[0].createdAt > DIGEST_TTL_MS) {
      digestQueue.shift();
    }
  }

  function buildStatusSnapshot() {
    pruneExpired();
    const configured = {
      ownerToken: Boolean(getOwnerToken()),
      bridgeSecret: Boolean(getBridgeSecret()),
      geminiApiKey: Boolean(getGeminiApiKey()),
    };
    return {
      ok: true,
      enabled: configured.ownerToken && configured.bridgeSecret && configured.geminiApiKey,
      configured,
      model: getGeminiModel(),
      bridgeOnline: isBridgeOnline(),
      pubgActive: bridgeState.pubgActive,
      dndActive: modeState.dndMode,
      listenMode: modeState.listenMode,
      stealthMode: modeState.stealthMode,
      lastBridgeHeartbeatAt: bridgeState.lastHeartbeatAt
        ? new Date(bridgeState.lastHeartbeatAt).toISOString()
        : null,
      pendingCommands: pendingCommands.size,
      bufferedPushes: digestQueue.length,
      digestQueueCount: digestQueue.length,
    };
  }

  function writeSse(res, eventName, payload) {
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // ignore disconnected stream errors
    }
  }

  function broadcastSse(eventName, payload) {
    let delivered = 0;
    for (const client of sseClients) {
      writeSse(client.res, eventName, payload);
      delivered += 1;
    }
    return delivered;
  }

  function enqueueDigest(rawSummary, { category = "general", urgent = false, source = "bridge" } = {}) {
    pruneExpired();
    const item = {
      id: "dig_" + crypto.randomBytes(6).toString("hex"),
      rawSummary: String(rawSummary || "").trim(),
      category: String(category || "general"),
      urgent: Boolean(urgent),
      source: String(source || "bridge"),
      createdAt: now(),
    };
    if (digestQueue.length >= MAX_DIGEST_QUEUE) {
      digestQueue.shift();
    }
    digestQueue.push(item);
    return item;
  }

  function flushDigestQueue({ stealth = modeState.stealthMode, broadcast = false } = {}) {
    pruneExpired();
    if (digestQueue.length === 0) {
      return { count: 0, items: [], summary: "밀린 알림 없어. 지금은 조용해." };
    }
    const popped = digestQueue.splice(0, digestQueue.length);
    const summary = buildDigestBriefing(popped, { stealth, maxLines: 3 });
    const items = popped.map((item) => ({
      id: item.id,
      category: item.category,
      summary: conciseKoreanSummary(item.rawSummary, { stealth }),
      createdAt: new Date(item.createdAt).toISOString(),
    }));
    if (broadcast) {
      broadcastSse("briefing", {
        type: "digest_flush",
        count: popped.length,
        summary,
        stealth,
        at: new Date(now()).toISOString(),
      });
      broadcastSse("status", buildStatusSnapshot());
    }
    return { count: popped.length, items, summary };
  }

  function deliverOrBufferPush(rawSummary, { urgent = false, category = "general", source = "bridge" } = {}) {
    const stealth = modeState.stealthMode;
    const summary = conciseKoreanSummary(rawSummary, { stealth });
    if ((bridgeState.pubgActive || modeState.dndMode) && !urgent) {
      enqueueDigest(rawSummary, { category, urgent: false, source });
      broadcastSse("status", buildStatusSnapshot());
      return {
        buffered: true,
        reason: bridgeState.pubgActive ? "pubg_active" : "dnd_active",
        bufferedPushes: digestQueue.length,
        summary,
      };
    }
    const deliveredClients = broadcastSse("briefing", {
      type: "push",
      category,
      urgent: Boolean(urgent),
      summary,
      stealth,
      at: new Date(now()).toISOString(),
    });
    return {
      buffered: false,
      deliveredClients,
      bufferedPushes: digestQueue.length,
      summary,
    };
  }

  function popPendingForPoll() {
    pruneExpired();
    const out = [];
    for (const cmd of pendingCommands.values()) {
      if (!cmd.dispatchedAt && !cmd.resolved) {
        cmd.dispatchedAt = now();
        out.push({
          commandId: cmd.id,
          tool: cmd.tool,
          args: cmd.args,
          createdAt: new Date(cmd.createdAt).toISOString(),
        });
      }
    }
    return out;
  }

  function wakePollWaiters() {
    if (pollWaiters.length === 0) return;
    const cmds = popPendingForPoll();
    if (cmds.length === 0) return;
    const waiter = pollWaiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(cmds);
    }
  }

  function enqueueBridgeCommand(tool, args) {
    pruneExpired();
    if (pendingCommands.size >= MAX_PENDING_COMMANDS) {
      const oldestKey = pendingCommands.keys().next().value;
      if (oldestKey) {
        const oldest = pendingCommands.get(oldestKey);
        if (oldest) {
          for (const w of oldest.waiters) {
            clearTimeout(w.timer);
            w.resolve(null);
          }
        }
        pendingCommands.delete(oldestKey);
      }
    }
    const id = "cmd_" + crypto.randomBytes(8).toString("hex");
    const createdAt = now();
    const cmd = {
      id,
      tool,
      args,
      createdAt,
      expiresAt: createdAt + COMMAND_TTL_MS,
      dispatchedAt: null,
      resolved: false,
      result: null,
      waiters: [],
    };
    pendingCommands.set(id, cmd);
    wakePollWaiters();
    return cmd;
  }

  function awaitCommandResult(cmd, waitMs) {
    if (cmd.resolved) return Promise.resolve(cmd.result);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        cmd.waiters = cmd.waiters.filter((w) => w.resolve !== resolve);
        resolve(null);
      }, waitMs);
      if (typeof timer.unref === "function") timer.unref();
      cmd.waiters.push({ resolve, timer });
    });
  }

  function requireOwnerAuth({ allowQuery = false } = {}) {
    return (req, res, next) => {
      const configuredToken = getOwnerToken();
      if (!configuredToken) {
        return res.status(503).json({ ok: false, error: "jarvis_not_configured" });
      }
      const provided = extractOwnerToken(req, { allowQuery });
      if (!provided) {
        return res.status(401).json({ ok: false, error: "owner_auth_required" });
      }
      if (!safeEqual(provided, configuredToken)) {
        return res.status(403).json({ ok: false, error: "owner_auth_invalid" });
      }
      return next();
    };
  }

  function requireBridgeAuth(req, res, next) {
    const configuredSecret = getBridgeSecret();
    if (!configuredSecret) {
      return res.status(503).json({ ok: false, error: "jarvis_bridge_not_configured" });
    }
    const provided = String((req.headers && req.headers["x-jarvis-bridge-secret"]) || "").trim();
    if (!provided) {
      return res.status(401).json({ ok: false, error: "bridge_auth_required" });
    }
    if (!safeEqual(provided, configuredSecret)) {
      return res.status(403).json({ ok: false, error: "bridge_auth_invalid" });
    }
    return next();
  }

  const statusLimit = limit("jarvis_status", 120, 60_000);
  const ownerLimit = limit("jarvis_owner", 90, 60_000);
  const bridgeLimit = limit("jarvis_bridge", 240, 60_000);

  // 1. Minimal readiness status (no secrets!)
  app.get("/api/jarvis/status", statusLimit, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(buildStatusSnapshot());
  });

  // 1b. Lightweight owner token verification (avoids burning Gemini token during login check)
  app.get("/api/jarvis/auth-check", ownerLimit, requireOwnerAuth(), (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      authenticated: true,
      listenMode: modeState.listenMode,
      stealthMode: modeState.stealthMode,
      dndActive: modeState.dndMode,
    });
  });

  // 2. Gemini Live Ephemeral Token issuance (Owner auth required, NEVER exposes GEMINI_API_KEY)
  app.post("/api/jarvis/ephemeral-token", ownerLimit, requireOwnerAuth(), async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const geminiKey = getGeminiApiKey();
    if (!geminiKey) {
      return res.status(503).json({ ok: false, error: "gemini_not_configured" });
    }

    const model = getGeminiModel();
    const systemInstruction = buildSystemInstruction({
      listenMode: modeState.listenMode,
      stealthMode: modeState.stealthMode,
    });
    const issuedAt = now();
    const expiresAt = new Date(issuedAt + 30 * 60_000).toISOString();
    const newSessionExpiresAt = new Date(issuedAt + 2 * 60_000).toISOString();

    const payload = {
      uses: 1,
      expire_time: expiresAt,
      new_session_expire_time: newSessionExpiresAt,
      live_connect_constraints: {
        model,
        config: {
          response_modalities: ["AUDIO"],
          system_instruction: {
            parts: [{ text: systemInstruction }],
          },
          tools: [{ function_declarations: JARVIS_TOOLS }],
        },
      },
    };

    const endpoint = `${getGeminiApiBase()}/${getGeminiApiVersion()}/auth_tokens`;
    try {
      const upstream = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: JSON.stringify(payload),
      });
      if (!upstream || !upstream.ok) {
        const status = upstream ? upstream.status : 502;
        return res.status(502).json({
          ok: false,
          error: "ephemeral_token_upstream_failed",
          upstreamStatus: status,
        });
      }
      const data = await upstream.json();
      const token = String((data && (data.name || data.token || data.auth_token || data.authToken)) || "").trim();
      if (!token) {
        return res.status(502).json({ ok: false, error: "ephemeral_token_empty" });
      }
      return res.json({
        ok: true,
        mode: "ephemeral_token",
        token,
        wsUrl: getGeminiWsUrl(),
        model,
        expiresAt,
        newSessionExpiresAt,
        listenMode: modeState.listenMode,
        stealthMode: modeState.stealthMode,
        tools: JARVIS_TOOLS,
        systemInstruction,
      });
    } catch {
      return res.status(502).json({ ok: false, error: "ephemeral_token_request_error" });
    }
  });

  // 3. Tool Call execution (Owner auth required)
  app.post("/api/jarvis/tool-call", ownerLimit, requireOwnerAuth(), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const tool = String(body.tool || body.name || "").trim();
    const rawArgs = (body.args && typeof body.args === "object") ? body.args : {};

    const allowedTools = new Set(JARVIS_TOOLS.map((t) => t.name));
    if (!allowedTools.has(tool)) {
      return res.status(400).json({ ok: false, error: "unsupported_tool" });
    }

    // Tool 5: set_jarvis_mode (instant server-side state update, no bridge round-trip needed)
    if (tool === "set_jarvis_mode") {
      const prevDnd = modeState.dndMode;
      if (rawArgs.listen_mode !== undefined) {
        const lm = String(rawArgs.listen_mode).trim().toLowerCase();
        if (!LISTEN_MODES.has(lm)) {
          return res.status(400).json({ ok: false, error: "invalid_listen_mode" });
        }
        modeState.listenMode = lm;
      }
      if (rawArgs.stealth_mode !== undefined) {
        modeState.stealthMode = Boolean(rawArgs.stealth_mode);
      }
      if (rawArgs.dnd_mode !== undefined) {
        modeState.dndMode = Boolean(rawArgs.dnd_mode);
      }
      modeState.updatedAt = now();
      broadcastSse("status", buildStatusSnapshot());

      const modeLabel =
        modeState.listenMode === "wake"
          ? "호출어 모드"
          : modeState.listenMode === "tap"
            ? "버튼 모드"
            : "자유 대화 모드";
      const parts = [`${modeLabel}로 바꿨어.`];
      if (modeState.stealthMode) parts.push("스텔스 마스킹 켰어.");
      if (modeState.dndMode) parts.push("방해금지 켰어.");
      else if (prevDnd && !modeState.dndMode && digestQueue.length > 0) {
        parts.push(`밀린 알림 ${digestQueue.length}건 쌓여 있어.`);
      }
      return res.json({
        ok: true,
        tool,
        mode: {
          listenMode: modeState.listenMode,
          stealthMode: modeState.stealthMode,
          dndMode: modeState.dndMode,
        },
        summary: parts.join(" "),
      });
    }

    const effectiveStealth =
      rawArgs.stealth !== undefined ? Boolean(rawArgs.stealth) : modeState.stealthMode;

    // Validate tool-specific inputs & enforce server-side redline guard
    let cleanArgs = {};
    if (tool === "dispatch_to_orca") {
      const order = String(rawArgs.order || "").trim().slice(0, 1200);
      if (!order) {
        return res.status(400).json({ ok: false, error: "order_required" });
      }
      cleanArgs = { order, stealth: effectiveStealth };
    } else if (tool === "get_needs_you_summary") {
      cleanArgs = { stealth: effectiveStealth };
    } else if (tool === "approve_needs_you") {
      const itemNumber = Number(rawArgs.item_number);
      if (!Number.isInteger(itemNumber) || itemNumber <= 0) {
        return res.status(400).json({ ok: false, error: "invalid_item_number" });
      }
      const source = String(rawArgs.source || "voice").trim().toLowerCase();
      const answer = String(rawArgs.answer || (source === "earphone_tap" ? "권장안 승인" : "")).trim().slice(0, 800);
      if (!answer) {
        return res.status(400).json({ ok: false, error: "answer_required" });
      }
      const summaryHint = String(rawArgs.summary_hint || "").trim();
      const confirmed = rawArgs.confirmed === true;
      const redline = isRedlineAction(`${answer} ${summaryHint}`);

      // SERVER-SIDE REDLINE GUARD:
      // 1) Any 4-redline action requires explicit vocal confirmed=true (cannot be silent-approved by single earphone tap)
      // 2) Any normal voice approval without confirmed=true also requires confirmation
      if (redline && (!confirmed || source === "earphone_tap")) {
        const label = effectiveStealth ? `${itemNumber}번 중요 건` : `${itemNumber}번 건(${conciseKoreanSummary(answer, { maxChars: 40 })})`;
        return res.json({
          ok: false,
          needs_confirmation: true,
          redline: true,
          item_number: itemNumber,
          confirm_prompt: `${label}은 중요 작업이라 말로 확답 필요해. 진행할까?`,
        });
      }
      if (!confirmed) {
        const label = effectiveStealth ? `${itemNumber}번 건` : `${itemNumber}번 건(${conciseKoreanSummary(answer, { maxChars: 40 })})`;
        return res.json({
          ok: false,
          needs_confirmation: true,
          redline: false,
          item_number: itemNumber,
          confirm_prompt: `${label} 반영할게. 진행할까?`,
        });
      }
      cleanArgs = {
        item_number: itemNumber,
        answer,
        confirmed: true,
        source,
        stealth: effectiveStealth,
      };
    } else if (tool === "get_active_status") {
      const flushDigest = rawArgs.flush_digest !== false;
      const flushed = flushDigest ? flushDigestQueue({ stealth: effectiveStealth, broadcast: false }) : null;
      if (flushed && flushed.count > 0) {
        broadcastSse("status", buildStatusSnapshot());
      }
      // If bridge is offline, immediately return the flushed digest (or clean offline status) without hanging 25s
      if (!isBridgeOnline()) {
        const summary =
          flushed && flushed.count > 0
            ? flushed.summary
            : "본컴 브릿지가 아직 대기 중이야. 밀린 알림은 없어.";
        return res.json({
          ok: true,
          tool,
          bridgeOnline: false,
          stealth: effectiveStealth,
          flushedDigest: flushed,
          summary,
        });
      }
      cleanArgs = {
        stealth: effectiveStealth,
        flush_digest: flushDigest,
        flushed_count: flushed ? flushed.count : 0,
      };
      // Attach flushed digest onto the response after bridge answers
      const cmd = enqueueBridgeCommand(tool, cleanArgs);
      const waitMs = Math.min(toolWaitMsDefault, Math.max(50, Number(body.waitMs ?? toolWaitMsDefault) || toolWaitMsDefault));
      const result = await awaitCommandResult(cmd, waitMs);
      if (!result) {
        const fallbackSummary =
          flushed && flushed.count > 0
            ? flushed.summary
            : "상태 확인 요청 넘겨뒀어. 응답 오면 바로 말해줄게.";
        return res.status(202).json({
          ok: true,
          queued: true,
          commandId: cmd.id,
          tool,
          flushedDigest: flushed,
          summary: fallbackSummary,
        });
      }
      const bridgeText = conciseKoreanSummary(result.summary || "", { stealth: effectiveStealth });
      const combined =
        flushed && flushed.count > 0
          ? `${bridgeText} ${flushed.summary}`
          : bridgeText;
      return res.json({
        ok: Boolean(result.ok),
        commandId: cmd.id,
        tool,
        stealth: effectiveStealth,
        flushedDigest: flushed,
        summary: combined,
        data: result.data || null,
      });
    }

    const cmd = enqueueBridgeCommand(tool, cleanArgs);
    const waitMs = Math.min(toolWaitMsDefault, Math.max(50, Number(body.waitMs ?? toolWaitMsDefault) || toolWaitMsDefault));
    const result = await awaitCommandResult(cmd, waitMs);
    if (!result) {
      return res.status(202).json({
        ok: true,
        queued: true,
        commandId: cmd.id,
        tool,
        summary: "작업 넘겨뒀어. 끝나면 바로 알려줄게.",
      });
    }

    return res.json({
      ok: Boolean(result.ok),
      commandId: cmd.id,
      tool,
      stealth: effectiveStealth,
      summary: conciseKoreanSummary(result.summary || "", { stealth: effectiveStealth }),
      data: result.data || null,
    });
  });

  // 3b. Explicit Digest Queue flush (Owner auth required)
  app.post("/api/jarvis/digest/flush", ownerLimit, requireOwnerAuth(), (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const stealth = body.stealth !== undefined ? Boolean(body.stealth) : modeState.stealthMode;
    const flushed = flushDigestQueue({ stealth, broadcast: false });
    broadcastSse("status", buildStatusSnapshot());
    res.json({
      ok: true,
      stealth,
      ...flushed,
    });
  });

  // 4a. Bridge Heartbeat (Bridge auth required)
  app.post("/api/jarvis/bridge/heartbeat", bridgeLimit, requireBridgeAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const wasOnline = isBridgeOnline();
    const wasPubg = bridgeState.pubgActive;

    bridgeState.lastHeartbeatAt = now();
    bridgeState.pubgActive = Boolean(body.pubgActive);
    if (typeof body.host === "string" && body.host.trim()) {
      bridgeState.host = body.host.trim().slice(0, 80);
    }
    if (typeof body.version === "string" && body.version.trim()) {
      bridgeState.version = body.version.trim().slice(0, 40);
    }

    let flushedDigest = null;
    if (wasPubg && !bridgeState.pubgActive && !modeState.dndMode && digestQueue.length > 0) {
      flushedDigest = flushDigestQueue({ stealth: modeState.stealthMode, broadcast: true });
    } else if (wasOnline !== true || wasPubg !== bridgeState.pubgActive) {
      broadcastSse("status", buildStatusSnapshot());
    }

    res.json({
      ok: true,
      bridgeOnline: true,
      pubgActive: bridgeState.pubgActive,
      dndActive: modeState.dndMode,
      stealthMode: modeState.stealthMode,
      listenMode: modeState.listenMode,
      bufferedPushes: digestQueue.length,
      flushedDigest,
    });
  });

  // 4b. Bridge Outbound Long-Poll (Bridge auth required)
  app.get("/api/jarvis/bridge/poll", bridgeLimit, requireBridgeAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    bridgeState.lastHeartbeatAt = now();

    const immediate = popPendingForPoll();
    if (immediate.length > 0) {
      return res.json({ ok: true, commands: immediate });
    }

    const requestedWait = Number(req.query && req.query.waitMs);
    const waitMs = Number.isFinite(requestedWait)
      ? Math.max(0, Math.min(MAX_POLL_WAIT_MS, Math.floor(requestedWait)))
      : DEFAULT_POLL_WAIT_MS;

    if (waitMs === 0) {
      return res.json({ ok: true, commands: [] });
    }

    const commands = await new Promise((resolve) => {
      const waiter = { resolve, timer: null };
      const cleanup = (result) => {
        const idx = pollWaiters.indexOf(waiter);
        if (idx >= 0) pollWaiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        resolve(result);
      };
      waiter.resolve = cleanup;
      waiter.timer = setTimeout(() => cleanup([]), waitMs);
      if (typeof waiter.timer.unref === "function") waiter.timer.unref();
      pollWaiters.push(waiter);
      res.on("close", () => {
        if (!res.writableEnded) cleanup([]);
      });
    });

    if (!res.headersSent) {
      return res.json({ ok: true, commands });
    }
  });

  // 4c. Bridge Result submission (Bridge auth required)
  app.post("/api/jarvis/bridge/result", bridgeLimit, requireBridgeAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const commandId = String(body.commandId || "").trim();
    if (!commandId) {
      return res.status(400).json({ ok: false, error: "command_id_required" });
    }

    const stealth = modeState.stealthMode;
    const rawSummary = String(body.summary || "").trim();
    const resultObj = {
      ok: body.ok !== false,
      summary: conciseKoreanSummary(rawSummary, { stealth }),
      rawSummary,
      data: body.data !== undefined ? body.data : null,
    };

    const cmd = pendingCommands.get(commandId);
    let resolvedWaiters = 0;
    if (cmd) {
      cmd.resolved = true;
      cmd.result = resultObj;
      const waiters = cmd.waiters.splice(0, cmd.waiters.length);
      for (const w of waiters) {
        clearTimeout(w.timer);
        w.resolve(resultObj);
        resolvedWaiters += 1;
      }
      pendingCommands.delete(commandId);
    }

    // Broadcast concise completion briefing to owner SSE (or buffer if PUBG/DND active)
    let pushOutcome = null;
    if (rawSummary && (resolvedWaiters === 0 || body.push !== false)) {
      pushOutcome = deliverOrBufferPush(rawSummary, {
        urgent: Boolean(body.urgent),
        category: "tool_result",
        source: "bridge_result",
      });
    }

    res.json({
      ok: true,
      commandId,
      resolvedWaiters,
      push: pushOutcome,
    });
  });

  // 4d. Bridge Proactive Push (Bridge auth required, PUBG/DND buffered into Digest Queue)
  app.post("/api/jarvis/bridge/push", bridgeLimit, requireBridgeAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = (req.body && typeof req.body === "object") ? req.body : {};
    const rawSummary = String(body.summary || "").trim();
    if (!rawSummary) {
      return res.status(400).json({ ok: false, error: "summary_required" });
    }

    const outcome = deliverOrBufferPush(rawSummary, {
      urgent: Boolean(body.urgent),
      category: String(body.category || "completion").slice(0, 40),
      source: "bridge_push",
    });

    res.json({
      ok: true,
      ...outcome,
    });
  });

  // 5. Owner Live SSE Stream (Owner auth required; accepts ?token= ONLY here for EventSource)
  app.get("/api/jarvis/events", ownerLimit, requireOwnerAuth({ allowQuery: true }), (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const timer = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        // ignore
      }
    }, sseHeartbeatMs);
    if (typeof timer.unref === "function") timer.unref();

    const client = { res, timer };
    sseClients.add(client);
    writeSse(res, "status", buildStatusSnapshot());

    res.on("close", () => {
      clearInterval(timer);
      sseClients.delete(client);
    });
  });

  function close() {
    for (const waiter of pollWaiters.splice(0, pollWaiters.length)) {
      clearTimeout(waiter.timer);
      waiter.resolve([]);
    }
    for (const cmd of pendingCommands.values()) {
      for (const w of cmd.waiters) {
        clearTimeout(w.timer);
        w.resolve(null);
      }
    }
    pendingCommands.clear();
    for (const client of sseClients) {
      clearInterval(client.timer);
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
  }

  return {
    close,
    getStatus: buildStatusSnapshot,
    flushDigestQueue,
    modeState,
    bridgeState,
  };
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_API_BASE,
  DEFAULT_GEMINI_API_VERSION,
  DEFAULT_GEMINI_WS_URL,
  JARVIS_TOOLS,
  JARVIS_SYSTEM_INSTRUCTION,
  buildSystemInstruction,
  safeEqual,
  stripTechJargon,
  maskSensitiveText,
  conciseKoreanSummary,
  isRedlineAction,
  buildDigestBriefing,
  mountJarvisLive,
};
