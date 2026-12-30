// node --test scripts/live-coach-voice.test.cjs — 화면 코칭 유비서 목소리(의존성 없음 → npm run check)
//   ① 브라우저 기본 음성 없음 ② 정본 목소리 값 ③ 녹음 이름과 문장 표 ④ 녹음이 없을 때 · 일부만 · 재생이 막혔을 때
//   재생기는 live-coach.html 의 /*lc-voice*/ 표식 사이를 그대로 읽어 시험한다 — 화면에서 도는 코드와 같은 글자다. 실제 합성은 부르지 않는다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");
const html = read("live-coach.html");
const between = (from, to) => { const a = html.indexOf(from), b = html.indexOf(to, a); assert.ok(a > 0 && b > a, `${from} … ${to}`); return html.slice(a, b); };
const VOICE_SRC = between("/*lc-voice:start*/", "/*lc-voice:end*/");
const { createVoice, cueVersion, YUBI_VOICE, MAX_SPEED } = require("../live-coach-voice.cjs");
const lines = require("./yubi-coach-lines.cjs");

// 가짜 소리 — kind: ok(정상) · missing(404) · blocked(자동재생 차단) · hang(아무 신호 없음) · cut(나오다 끊김)
class FakeAudio {
  constructor(kind, sec = 4) { this.kind = kind; this.duration = sec; this.paused = true; }
  play() {
    this.paused = false;
    if (this.kind === "blocked") return Promise.reject(new Error("NotAllowedError"));
    if (this.kind === "hang") return new Promise(() => {});
    if (this.kind === "missing") { setTimeout(() => this.onerror && this.onerror(), 50); return new Promise((_, no) => setTimeout(() => no(new Error("NotSupportedError")), 50)); }
    setTimeout(() => this.onplaying && this.onplaying(), 100);
    if (this.kind === "ok") setTimeout(() => { if (!this.paused && this.onended) this.onended(); }, 100 + this.duration * 1000);
    return Promise.resolve();
  }
  pause() { this.paused = true; }
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function rig(t, kinds = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const log = [], audios = [];
  const newAudio = (url) => { const a = new FakeAudio(kinds[url] || "missing"); a.url = url; audios.push(a); return a; };
  const voice = new Function(`${VOICE_SRC}\nreturn lcVoice;`)()({ newAudio, onWave: (on) => { rig.wave = on; } });
  const play = (url, text) => voice.play({ url, text, onSound: () => log.push("sound"), onSilent: () => log.push("silent"), onDone: (how) => log.push("done:" + how) });
  const go = async (ms) => { for (let left = ms; left > 0; left -= 50) { t.mock.timers.tick(Math.min(50, left)); await flush(); } };
  return { voice, play, go, log, audios, wave: () => rig.wave };
}
const LINE = "손은 제때 내려갔는데 내리는 폭이 모자라. 두 번째 탄 나갈 때 지금보다 살짝 더 당겨 봐.";

test("브라우저 기본 음성으로 말하는 길이 없다", () => {
  for (const f of ["live-coach.html", "live-coach.cjs", "live-coach-voice.cjs"]) assert.doesNotMatch(read(f), /speechSynthesis|SpeechSynthesis|speakBrowser|speakMode = "browser"/, f);
});

test("정본 목소리 값 — 세나 · eleven_v4 · 0 / 0.8 / 0.6 · 부스트 켬 · 1.08 이 합성 요청까지 그대로 간다", async () => {
  assert.deepEqual({ ...YUBI_VOICE }, { voiceId: "vJ170fCwESgE1tjW39So", modelId: "eleven_v4", stability: 0, similarityBoost: 0.8, style: 0.6, useSpeakerBoost: true, speed: 1.08 });
  assert.equal(MAX_SPEED, 1.08);
  const sent = [];
  const v = createVoice({ elevenLabsApiKey: "test", modelId: YUBI_VOICE.modelId, cueRefreshMs: 0, fetchImpl: async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: false, status: 500 }; } });
  assert.equal(await v.synthesize("손목을 당겨 봐"), null);
  assert.match(sent[0].url, /text-to-speech\/vJ170fCwESgE1tjW39So\?/); assert.equal(sent[0].body.model_id, "eleven_v4");
  assert.deepEqual(sent[0].body.voice_settings, { stability: 0, similarity_boost: 0.8, style: 0.6, use_speaker_boost: true, speed: 1.08 });
});

test("고정 문장 — 첫인사까지 전부 녹음 이름이 있고, 같은 녹음은 같은 문장이고, 최대 길이 안쪽이고, 표가 원문과 같다", () => {
  const rows = lines.collect(), { HELLO, READY, CUES } = lines.htmlLines();
  for (const l of [HELLO, READY, ...Object.values(CUES)]) assert.ok(rows.some((r) => r.cue === l.cue), l.sub);
  assert.equal(HELLO.cue, "lobby_hello_01");
  for (const r of rows) {
    assert.match(r.cue, /^[a-z0-9_]{3,64}$/, r.text);
    assert.ok(lines.WHEN[r.cue], `${r.cue} — 언제 나오는지(WHEN)를 적는다`);
    assert.ok(r.text.length <= lines.LIMITS[r.limit].chars, `${r.cue} ${r.text.length}자`);
    for (const other of r.shared) assert.equal(other, r.text, `${r.cue} — 같은 녹음을 쓰는 두 곳의 문장이 다르다`);
  }
  assert.deepEqual(Object.keys(lines.WHEN).sort(), rows.map((r) => r.cue).sort(), "안 쓰는 녹음 이름이 남아 있지 않다");
  for (const f of fs.readdirSync(path.join(ROOT, "data", "drills"))) {
    const d = JSON.parse(read(`data/drills/${f}`));
    assert.equal(d.deepTipCueFiles.length, d.deepTips.length, f);
    for (const c of [d.fallbackCueFile, ...d.deepTipCueFiles]) assert.match(c, /^\/audio\/yubi-coach\/[a-z0-9_]{3,64}\.mp3$/);
  }
  assert.equal(read("docs/yubi-coach-lines.md"), lines.render(), "node scripts/yubi-coach-lines.cjs 로 표를 다시 뽑는다");
  // 넣어 둔 녹음이 있으면 이름이 표에 있어야 한다(오타 난 파일은 영영 안 나온다)
  if (fs.existsSync(lines.CUE_DIR)) for (const f of fs.readdirSync(lines.CUE_DIR).filter((x) => x.endsWith(".mp3"))) assert.ok(lines.WHEN[f.slice(0, -4)], f);
});

test("녹음과 글은 짝이다 — 글만 바꾸거나 녹음만 갈면 멈춘다 · 화면의 판 번호가 지금 녹음과 같다", () => {
  const have = lines.voices(), pairs = JSON.parse(fs.readFileSync(lines.PAIRS, "utf8")), text = Object.fromEntries(lines.collect().map((r) => [r.cue, r.text]));
  assert.deepEqual(Object.keys(pairs).sort(), Object.keys(have).sort(), "녹음을 넣거나 뺐으면 --voice 를 돌린다");
  for (const [cue, p] of Object.entries(pairs)) {
    assert.equal(p.v, have[cue], cue + " — 녹음이 바뀌었다. 듣고 맞으면 --voice");
    assert.equal(p.text, text[cue], cue + " — 글이 바뀌었다. 새로 녹음하고 --voice");
  }
  const { HELLO, READY, CUES } = lines.htmlLines();
  for (const l of [HELLO, READY, ...Object.values(CUES)]) assert.equal(l.v, have[l.cue] || "", l.cue);
});

test("녹음이 하나도 없을 때 — 자막만 남고, 읽을 시간이 지난 뒤에 한 번만 끝난다", async (t) => {
  const r = rig(t);
  r.play("/none.mp3", LINE); await r.go(200);
  assert.deepEqual(r.log, ["silent"]); assert.equal(r.wave(), false, "소리가 없는데 파형이 움직이지 않는다");
  await r.go(r.voice.readMs(LINE) - 300); assert.deepEqual(r.log, ["silent"], "아직 읽는 중");
  await r.go(300); assert.deepEqual(r.log, ["silent", "done:silent"]);
  await r.go(20_000); assert.equal(r.log.length, 2);
  // 서버가 주소를 아예 안 줬을 때도 같다
  r.log.length = 0; r.play(null, "짧은 말"); assert.deepEqual(r.log, ["silent"]); assert.equal(r.audios.length, 1);
  await r.go(2500); assert.equal(r.log.length, 1, "짧은 말도 2.6초는 보여 준다"); await r.go(200); assert.deepEqual(r.log, ["silent", "done:silent"]);
});

test("일부만 있을 때 — 있는 것은 소리로, 없는 것은 자막으로. 앞 소리는 새 말이 시작되면 멈춘다", async (t) => {
  const r = rig(t, { "/a.mp3": "ok" });
  r.play("/a.mp3", LINE); await r.go(150); assert.deepEqual(r.log, ["sound"]); assert.equal(r.wave(), true);
  await r.go(8000); assert.deepEqual(r.log, ["sound", "done:ended"]); assert.equal(r.wave(), false);
  r.log.length = 0; r.play("/b.mp3", LINE); await r.go(8000); assert.deepEqual(r.log, ["silent", "done:silent"]);
  r.log.length = 0; r.play("/a.mp3", LINE); await r.go(1000); r.play("/a.mp3", LINE);
  assert.equal(r.audios.at(-2).paused, true, "두 소리가 겹치지 않는다"); assert.deepEqual(r.log, ["sound", "done:stopped"]);
  await r.go(9000); assert.deepEqual(r.log, ["sound", "done:stopped", "sound", "done:ended"]);
});

test("소리 재생이 막혔을 때 — 차단 · 무응답 · 도중 끊김 모두 멈추지 않고 끝난다", async (t) => {
  const r = rig(t, { "/blocked.mp3": "blocked", "/hang.mp3": "hang", "/cut.mp3": "cut" });
  r.play("/blocked.mp3", LINE); await r.go(50); assert.deepEqual(r.log, ["silent"]); await r.go(8000); assert.deepEqual(r.log, ["silent", "done:silent"]);
  r.log.length = 0; r.play("/hang.mp3", LINE); await r.go(3900); assert.deepEqual(r.log, []); await r.go(200); assert.deepEqual(r.log, ["silent"]);
  assert.equal(r.audios.at(-1).paused, true, "늦게 온 소리가 뒤늦게 튀어나오지 않는다"); await r.go(4000); assert.deepEqual(r.log, ["silent", "done:silent"]);
  r.log.length = 0; r.play("/cut.mp3", LINE); await r.go(200); assert.equal(r.wave(), true); await r.go(8000);
  assert.deepEqual(r.log, ["sound", "done:ended"]); assert.equal(r.wave(), false);
  // Audio 를 만들다가 터지는 브라우저
  const done = [];
  const v = new Function(`${VOICE_SRC}\nreturn lcVoice;`)()({ newAudio: () => { throw new Error("no audio"); }, onWave: () => {} });
  v.play({ url: "/x.mp3", text: LINE, onDone: (h) => done.push(h) }); await r.go(8000); assert.deepEqual(done, ["silent"]);
});

test("HUD 자막 — 소리가 없어도 코칭 한 줄이 읽기 전에 「쏘는 중」 같은 안내로 덮이지 않는다", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const el = { dataset: {}, textContent: "" };
  const src = `${between("let sayHold = false", "function tone(")}\n${VOICE_SRC}\nconst hudVoice = lcVoice({ newAudio: () => { throw new Error("blocked"); }, onWave: () => {} });\n${between("function speak(text, r)", "/* ── ① 1발")}\nreturn { quiet, speak, hudVoice };`;
  const { quiet, speak, hudVoice } = new Function("$", src)(() => el);
  quiet("쏘는 중이야. 끝까지 쏴"); assert.equal(el.textContent, "쏘는 중이야. 끝까지 쏴");
  speak(LINE, {}); quiet("쏘는 중이야. 끝까지 쏴"); quiet("기록했어. 이어서 쏴");
  assert.equal(el.textContent, LINE); assert.equal(el.dataset.quiet, "0");
  t.mock.timers.tick(hudVoice.readMs(LINE) - 100); assert.equal(el.textContent, LINE);
  t.mock.timers.tick(200); assert.equal(el.textContent, "기록했어. 이어서 쏴", "기다리던 마지막 안내가 나온다"); assert.equal(el.dataset.quiet, "1");
  // 새 코칭은 바로 바뀌고, 그만두면 묶인 자막이 풀린다
  speak(LINE, {}); speak("두 번째 말이야", {}); assert.equal(el.textContent, "두 번째 말이야");
  hudVoice.stop(); quiet("다시 쏴 봐"); assert.equal(el.textContent, "다시 쏴 봐");
});

test("서버 — 녹음 파일을 넣기만 하면 첫인사도 나가고, 없는 이름은 자막으로 간다", () => {
  const cueDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-voice-"));
  try {
    const none = createVoice({ cueDir, elevenLabsApiKey: "", cueRefreshMs: 0 });
    for (const r of lines.collect()) assert.equal(none.resolveCue(`/audio/yubi-coach/${r.cue}.mp3`).cueUrl, null, r.cue);
    fs.writeFileSync(path.join(cueDir, "lobby_hello_01.mp3"), Buffer.alloc(400, 1));
    const some = createVoice({ cueDir, elevenLabsApiKey: "", cueRefreshMs: 0 });
    assert.equal(some.resolveCue("/audio/yubi-coach/lobby_hello_01.mp3").cueUrl, `/api/live-coach/cue/lobby_hello_01?v=${cueVersion(Buffer.alloc(400, 1))}`);
    // 녹음을 갈면 주소도 바뀐다 — 브라우저에 남은 옛 소리가 나가지 않는다
    fs.writeFileSync(path.join(cueDir, "lobby_hello_01.mp3"), Buffer.alloc(400, 2));
    assert.notEqual(createVoice({ cueDir, elevenLabsApiKey: "", cueRefreshMs: 0 }).resolveCue("lobby_hello_01.mp3").cueUrl, some.resolveCue("lobby_hello_01.mp3").cueUrl);
    assert.equal(some.resolveCue("/audio/yubi-coach/coach_ready_01.mp3").cueUrl, null);
  } finally { fs.rmSync(cueDir, { recursive: true, force: true }); }
});
