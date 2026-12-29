// live-coach-voice.cjs — 유비서 실시간 화면코칭 2-Tier 보이스(설계서 v2.0 §2.0 ② · §2.6)
//   Tier 1 — 사전 녹음 멘트: audio/yubi-coach/<cueId>.mp3 가 서버에 있으면 그 파일을 준다(합성 0회 · 동시성 0).
//            파일이 아직 없으면(귀 검수 전) 자막만 내려간다. 녹음할 문장 표 = docs/yubi-coach-lines.md
//   Tier 2 — 맞춤 수치 멘트: ELEVENLABS_API_KEY 가 있을 때만 세나 정본 설정으로 합성한다.
//            같은 문장은 SHA-256 캐시로 한 번만 합성하고, 동시 합성은 세마포어(max 8 · 대기 500ms)로 막는다.
//            키가 없거나 · 대기가 길거나 · 합성이 실패하면 예외 없이 자막만 내려간다.
//   브라우저 기본 음성은 어디서도 쓰지 않는다 — 유비서 목소리가 아니다.
//   키는 서버 env 전용이다 — 응답 · 로그에 싣지 않는다.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// 유비서 정본 목소리(yubiseo-character 스킬 대조값 · 바꾸려면 오너 확인이 먼저다)
const YUBI_VOICE = Object.freeze({
  voiceId: "vJ170fCwESgE1tjW39So",   // 세나
  modelId: "eleven_v4",
  stability: 0.0,
  similarityBoost: 0.80,
  style: 0.60,
  useSpeakerBoost: true,
  speed: 1.08,                        // 상한 — 이보다 빠르게 보내지 않는다
});
const MAX_SPEED = YUBI_VOICE.speed;
const TTS_MAX_CONCURRENT = 8;
const TTS_MAX_WAIT_MS = 500;
const TTS_TIMEOUT_MS = 7_000;
const TTS_MAX_CHARS = 140;
const CUE_ID_RE = /^[a-z0-9_]{3,64}$/;
const HASH_RE = /^[a-f0-9]{64}$/;

// 의료 비유 · AI 상투어(설계서 방어 ⑥) — 걸리면 그 멘트는 내보내지 않는다
const BANNED_WORDS = ["병명", "임상", "처방", "증상", "치료", "분석 결과", "데이터상", "최적의", "추천드려요", "사용자님"];
function hasBannedWord(text) {
  const t = String(text || "");
  return BANNED_WORDS.some((w) => t.includes(w));
}

// ── 숫자 읽기(한자어 수사) ──
const DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
const UNITS = ["", "십", "백", "천"];
function sinoInt(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return "영";
  if (n >= 100_000_000) return String(n);
  let out = "";
  const man = Math.floor(n / 10_000), rest = n % 10_000;
  const under = (v) => {
    let s = "";
    const str = String(v);
    for (let i = 0; i < str.length; i++) {
      const d = Number(str[i]), u = UNITS[str.length - 1 - i];
      if (!d) continue;
      s += (d === 1 && u ? "" : DIGITS[d]) + u;
    }
    return s;
  };
  if (man) out += (man === 1 ? "" : under(man)) + "만";
  out += under(rest);
  return out;
}
function sinoNumber(raw) {
  const s = String(raw);
  const neg = s.startsWith("-");
  const [i, f] = s.replace("-", "").split(".");
  let out = sinoInt(i);
  if (f) out += " 점 " + [...f].map((c) => (c === "0" ? "영" : DIGITS[Number(c)])).join("");
  return (neg ? "마이너스 " : "") + out;
}

// 단어 경계 발음 변환 — 영문 총기명 · 단위를 유비서가 읽는 소리로 바꾼다(자막은 원문 그대로 둔다)
const WORD_MAP = [
  [/\bAKM\b/g, "에케엠"], [/\bM416\b/g, "엠포"], [/\bBeryl\b/gi, "베릴"], [/\bSCAR-?L\b/gi, "스카"],
  [/\bAUG\b/g, "어그"], [/\bACE32\b/gi, "에이스"], [/\bFPS\b/gi, "에프피에스"], [/\bHUD\b/g, "허드"],
  [/\bAI\b/g, "에이아이"], [/\bMRI\b/g, "엠알아이"],
];
function sanitizeForYubiTts(text) {
  let t = String(text || "").replace(/[\u0000-\u001f]/g, " ");
  for (const [re, to] of WORD_MAP) t = t.replace(re, to);
  t = t.replace(/(-?\d+(?:\.\d+)?)\s*%/g, (_, n) => `${sinoNumber(n)} 퍼센트`);
  t = t.replace(/(-?\d+(?:\.\d+)?)\s*ms\b/gi, (_, n) => `${sinoNumber(n)} 밀리초`);
  t = t.replace(/(-?\d+(?:\.\d+)?)\s*x\b/gi, (_, n) => `${sinoNumber(n)} 배`);
  t = t.replace(/(-?\d+(?:\.\d+)?)\s*px\b/gi, (_, n) => `${sinoNumber(n)} 픽셀`);
  t = t.replace(/-?\d+(?:\.\d+)?/g, (n) => sinoNumber(n));
  t = t.replace(/~~|!!+/g, "!").replace(/\s+/g, " ").trim();
  return t.slice(0, TTS_MAX_CHARS);
}

// ── 세마포어(동시 합성 상한 · 대기 상한) ──
function createSemaphore(max = TTS_MAX_CONCURRENT, maxWaitMs = TTS_MAX_WAIT_MS) {
  let active = 0;
  const waiters = [];
  const release = () => {
    active--;
    while (waiters.length) {
      const w = waiters.shift();
      if (w.done) continue;
      w.done = true; clearTimeout(w.timer); active++; w.resolve(true);
      break;
    }
  };
  // true = 자리를 얻었다(끝나면 release 를 불러야 한다) · false = 대기 상한을 넘겼다
  const acquire = () => {
    if (active < max) { active++; return Promise.resolve(true); }
    return new Promise((resolve) => {
      const w = { resolve, done: false, timer: null };
      w.timer = setTimeout(() => { if (!w.done) { w.done = true; resolve(false); } }, maxWaitMs);
      waiters.push(w);
    });
  };
  return { acquire, release, stats: () => ({ active, waiting: waiters.filter((w) => !w.done).length, max }) };
}

function createLruBytes(maxEntries) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); if (v === undefined) return undefined; m.delete(k); m.set(k, v); return v; },
    set(k, v) { m.delete(k); m.set(k, v); while (m.size > maxEntries) m.delete(m.keys().next().value); },
    has: (k) => m.has(k),
    get size() { return m.size; },
  };
}

// 녹음 파일의 판 번호 — live-coach.html 의 v 와 audio/yubi-coach/lines.json 도 이 값이다(scripts/yubi-coach-lines.cjs --voice 가 적는다)
const cueVersion = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);

function createVoice(deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch;
  const getKey = () => (deps.elevenLabsApiKey !== undefined ? deps.elevenLabsApiKey : process.env.ELEVENLABS_API_KEY || "");
  const cueDir = deps.cueDir || path.join(__dirname, "audio", "yubi-coach");
  const sem = deps.semaphore || createSemaphore(deps.maxConcurrent ?? TTS_MAX_CONCURRENT, deps.maxWaitMs ?? TTS_MAX_WAIT_MS);
  const cache = createLruBytes(deps.cacheEntries ?? 300);     // hash → Buffer(mp3)
  const inflight = new Map();                                  // hash → Promise<Buffer|null>
  const stat = { cueHits: 0, cueMisses: 0, ttsCalls: 0, ttsCacheHits: 0, ttsBusy: 0, ttsFailed: 0 };

  const voice = { ...YUBI_VOICE, modelId: deps.modelId || process.env.LIVE_COACH_TTS_MODEL || YUBI_VOICE.modelId };
  voice.speed = Math.min(MAX_SPEED, Number(deps.speed ?? voice.speed) || MAX_SPEED);

  function cueIdFromFile(prebakedCueFile) {
    const base = path.basename(String(prebakedCueFile || ""), ".mp3");
    return CUE_ID_RE.test(base) ? base : null;
  }
  // 사전 녹음 파일은 기동 때(그리고 1분마다) 폴더를 읽어 메모리에 올려 둔다 — 요청이 준 글자로 파일 경로를 만들지 않는다
  // 주소의 판 번호(v)는 파일 내용에서 뽑는다 — 녹음을 갈면 주소가 바뀌어 브라우저에 남은 옛 소리가 나가지 않는다
  let cues = new Map();   // cueId → { buf: Buffer(mp3), v: 판 번호 }
  function loadCues() {
    const next = new Map();
    let names = [];
    try { names = fs.readdirSync(cueDir); } catch { names = []; }
    for (const name of names.slice(0, 400)) {
      const id = name.endsWith(".mp3") ? name.slice(0, -4) : "";
      if (!CUE_ID_RE.test(id)) continue;
      try { const buf = fs.readFileSync(path.join(cueDir, name)); if (buf.length > 200 && buf.length < 2_000_000) next.set(id, { buf, v: cueVersion(buf) }); } catch { /* 못 읽는 파일은 건너뛴다 */ }
    }
    cues = next;
  }
  loadCues();
  if (deps.cueRefreshMs !== 0) { const t = setInterval(loadCues, deps.cueRefreshMs || 60_000); if (t.unref) t.unref(); }
  const cueOf = (cueId) => cues.get(String(cueId || "")) || null;
  // 사전 녹음 멘트가 서버에 있는지 — 있으면 재생 주소, 없으면 null(자막만)
  function resolveCue(prebakedCueFile) {
    const cueId = cueIdFromFile(prebakedCueFile);
    if (!cueId) return null;
    const cue = cueOf(cueId);
    if (cue) { stat.cueHits++; return { cueId, cueUrl: `/api/live-coach/cue/${cueId}?v=${cue.v}` }; }
    stat.cueMisses++;
    return { cueId, cueUrl: null };
  }

  function hashFor(spoken) {
    return crypto.createHash("sha256")
      .update([voice.voiceId, voice.modelId, voice.stability, voice.similarityBoost, voice.style, voice.speed, spoken].join("|"))
      .digest("hex");
  }

  async function callElevenLabs(spoken) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TTS_TIMEOUT_MS);
    try {
      const r = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${voice.voiceId}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": getKey(), "content-type": "application/json", accept: "audio/mpeg" },
        signal: ctrl.signal,
        body: JSON.stringify({
          text: spoken,
          model_id: voice.modelId,
          voice_settings: {
            stability: voice.stability,
            similarity_boost: voice.similarityBoost,
            style: voice.style,
            use_speaker_boost: voice.useSpeakerBoost,
            speed: voice.speed,
          },
        }),
      });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length > 200 ? buf : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }

  // 맞춤 멘트 합성. 돌려주는 값: { voiceUrl, chars, cached } 또는 null(= 자막만 내보내라)
  async function synthesize(text) {
    if (!getKey()) return null;
    if (hasBannedWord(text)) return null;
    const spoken = sanitizeForYubiTts(text);
    if (!spoken) return null;
    const hash = hashFor(spoken);
    if (cache.has(hash)) { stat.ttsCacheHits++; return { voiceUrl: `/api/live-coach/voice/${hash}`, chars: 0, cached: true }; }
    if (!inflight.has(hash)) {
      inflight.set(hash, (async () => {
        const got = await sem.acquire();
        if (!got) { stat.ttsBusy++; return null; }
        try {
          stat.ttsCalls++;
          const buf = await callElevenLabs(spoken);
          if (buf) cache.set(hash, buf); else stat.ttsFailed++;
          return buf;
        } finally { sem.release(); }
      })().finally(() => inflight.delete(hash)));
    }
    const buf = await inflight.get(hash);
    return buf ? { voiceUrl: `/api/live-coach/voice/${hash}`, chars: spoken.length, cached: false } : null;
  }

  function mount(app, { limit } = {}) {
    const rl = limit ? limit("lc_voice", 240, 60_000) : (_q, _s, n) => n();
    app.get("/api/live-coach/cue/:cueId", rl, (req, res) => {
      const cue = cueOf(req.params.cueId);
      // 판 번호가 다르면 글이 다른 화면이다(열어 둔 옛 화면 · 서버와 화면이 따로 올라간 사이) — 소리를 주지 않고 자막으로 간다
      if (!cue || req.query.v !== cue.v) { res.set("Cache-Control", "no-store"); return res.status(404).json({ error: "cue_not_found" }); }
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      res.type("audio/mpeg").send(cue.buf);
    });
    app.get("/api/live-coach/voice/:hash", rl, (req, res) => {
      const h = String(req.params.hash || "");
      const buf = HASH_RE.test(h) ? cache.get(h) : null;
      if (!buf) return res.status(404).json({ error: "voice_not_found" });
      res.set("Cache-Control", "private, max-age=3600");
      res.type("audio/mpeg").send(buf);
    });
  }

  return { voice, resolveCue, synthesize, mount, hasKey: () => !!getKey(), stats: () => ({ ...stat, ...sem.stats(), cached: cache.size }) };
}

module.exports = { createVoice, cueVersion, createSemaphore, sanitizeForYubiTts, sinoNumber, hasBannedWord, YUBI_VOICE, MAX_SPEED, BANNED_WORDS, TTS_MAX_CONCURRENT, TTS_MAX_WAIT_MS };
