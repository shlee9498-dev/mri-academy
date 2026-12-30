// scripts/yubi-coach-lines.cjs — 화면 코칭 고정 문장 표(docs/yubi-coach-lines.md)를 원문에서 뽑는다
//   node scripts/yubi-coach-lines.cjs           표를 다시 쓴다
//   node scripts/yubi-coach-lines.cjs --check   표가 원문과 같은지만 본다(다르면 1)
//   node scripts/yubi-coach-lines.cjs --voice   녹음을 새로 넣은 뒤에만. 지금 문장과 지금 녹음을 짝으로 적고(audio/yubi-coach/lines.json) 화면의 판 번호를 고친다
//   문장 정본은 두 곳이다 — 훈련 멘트 = data/drills/*.json · 로비와 시작 전 점검 = live-coach.html 의 /*lc-lines*/ 표식 사이.
//   이 스크립트는 읽기만 한다(음성 합성 · 네트워크 없음).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { cueVersion } = require("../live-coach-voice.cjs");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "docs", "yubi-coach-lines.md");
const CUE_DIR = path.join(ROOT, "audio", "yubi-coach");
const PAIRS = path.join(CUE_DIR, "lines.json");   // { cue: { v, text } } — 이 녹음은 이 문장을 읽은 것이다

// 최대 길이 — 글자 수는 공백 · 문장부호까지 센다. 초는 1.08배속에서 1초에 8자쯤 읽는다고 본 어림값이다(실측 아님)
const LIMITS = {
  ready: { chars: 20, sec: 3 },
  hello: { chars: 70, sec: 9 },
  coach: { chars: 60, sec: 7.5 },   // 다음 코칭이 빠르면 4.5초 뒤에 온다 — 길수록 뒤가 잘린다
  tip: { chars: 70, sec: 9 },
};
// 언제 나오는지 — 녹음하는 사람이 장면을 떠올릴 수 있게 사람 말로 적는다. 새 문장을 넣으면 여기도 한 줄 넣는다(시험이 지킨다)
const WHEN = {
  lobby_hello_01: "첫 화면 유비서 카드에서 「목소리 듣기」를 눌렀을 때(첫인사)",
  coach_ready_01: "화면 공유를 막 켠 직후, 시작 전 점검에서 소리 확인",
  lobby_high_01: "첫 화면 과녁 결과 · 뒤로 갈수록 탄이 위로 샜을 때",
  lobby_low_01: "첫 화면 과녁 결과 · 너무 세게 내려 탄이 아래로 깔렸을 때",
  lobby_side_01: "첫 화면 과녁 결과 · 좌우로 흔들렸을 때",
  lobby_spread_01: "첫 화면 과녁 결과 · 큰 실수 없이 조금씩 퍼졌을 때",
  recoil_jump_late_pull_01: "두 번째 탄이 크게 튀고 손도 늦었을 때",
  recoil_jump_mid_01: "손은 제때 내렸는데 폭이 모자라 두 번째 탄이 튀었을 때",
  recoil_overpull_01: "너무 세게 당겨 두 번째 탄이 아래로 박혔을 때",
  recoil_late_pull_01: "탄은 모였는데 손이 늦게 따라올 때",
  recoil_horiz_01: "위아래는 잡혔는데 좌우로 샜을 때",
  recoil_perfect_01: "칭찬 · 1발과 2발이 거의 겹쳤을 때",
  recoil_pass_01: "칭찬 · 합격선 안쪽일 때",
  recoil_next_set_01: "짚을 실수가 따로 없을 때, 한 세트 더 권하기",
  recoil_tip_01: "같은 실수가 세 번째일 때 주는 팁",
  recoil_tip_02: "같은 실수가 네 번째일 때 주는 팁(그 뒤로 두 팁을 번갈아)",
  aimlab_accuracy_first_01: "개수는 많은데 명중률이 80% 밑일 때",
  aimlab_accuracy_low_01: "명중률이 80% 밑일 때",
  aimlab_overshoot_01: "표적을 지나쳤다가 돌아올 때",
  aimlab_pace_01: "명중률은 합격인데 개수가 모자랄 때",
  aimlab_pass_01: "칭찬 · 45개를 넘겨 통과했을 때",
  aimlab_goal_01: "칭찬 · 50개를 넘겼을 때",
  aimlab_next_set_01: "짚을 실수가 따로 없을 때, 한 판 더 권하기",
  aimlab_tip_01: "같은 실수가 세 번째일 때 주는 팁",
  aimlab_tip_02: "같은 실수가 네 번째일 때 주는 팁(그 뒤로 두 팁을 번갈아)",
  spray_late_right_01: "뒤쪽 탄이 오른쪽으로 샜을 때",
  spray_late_left_01: "뒤쪽 탄이 왼쪽으로 샜을 때",
  spray_wide_01: "뒤 20발이 좌우로 넓게 퍼졌을 때",
  spray_first_jump_01: "연사 전에 초탄부터 튀었을 때",
  spray_tight_01: "칭찬 · 30발이 한 줄로 내려왔을 때",
  spray_next_set_01: "짚을 실수가 따로 없을 때, 한 탄창 더 권하기",
  spray_tip_01: "같은 실수가 세 번째일 때 주는 팁",
  spray_tip_02: "같은 실수가 네 번째일 때 주는 팁(그 뒤로 두 팁을 번갈아)",
  tracking_stepping_01: "에임이 계단처럼 끊겨 따라갈 때",
  tracking_underlead_01: "조준점이 표적 뒤를 쫓을 때",
  tracking_offtarget_01: "표적 위에 머무는 시간이 짧을 때",
  tracking_smooth_01: "칭찬 · 부드럽게 따라갔을 때",
  tracking_next_set_01: "짚을 실수가 따로 없을 때, 한 번 더 권하기",
  tracking_tip_01: "같은 실수가 세 번째일 때 주는 팁",
  tracking_tip_02: "같은 실수가 네 번째일 때 주는 팁(그 뒤로 두 팁을 번갈아)",
};

const cueOf = (file) => path.basename(String(file || ""), ".mp3");
function htmlLines() {
  const html = fs.readFileSync(path.join(ROOT, "live-coach.html"), "utf8");
  const a = html.indexOf("/*lc-lines:start*/"), b = html.indexOf("/*lc-lines:end*/");
  if (a < 0 || b < a) throw new Error("live-coach.html 에 lc-lines 표식이 없다");
  return new Function(`${html.slice(a, b)}\nreturn { HELLO, READY, CUES };`)();
}
function drillFiles() {
  const dir = path.join(ROOT, "data", "drills");
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
}
// 고정 문장 전부 — [{ cue, text, limit, group, live, shared }]. 같은 녹음을 두 화면이 쓰면 한 줄이고 shared 에 다른 쪽 글자를 담는다
function collect() {
  const { HELLO, READY, CUES } = htmlLines();
  const rows = new Map();
  const add = (cue, text, limit, group, live) => {
    const had = rows.get(cue);
    if (had) had.shared.push(text); else rows.set(cue, { cue, text, limit, group, live, shared: [] });
  };
  add(HELLO.cue, HELLO.sub, "hello", "첫 화면 · 시작 전 점검", true);
  add(READY.cue, READY.sub, "ready", "첫 화면 · 시작 전 점검", true);
  const drills = drillFiles(), inDrills = new Set(drills.flatMap((d) => d.faultCatalog.map((f) => cueOf(f.prebakedCueFile))));
  for (const c of Object.values(CUES)) if (!inDrills.has(c.cue)) add(c.cue, c.sub, "coach", "첫 화면 · 시작 전 점검", true);
  for (const d of drills) {
    const live = d.clientReady === true && d.enabled !== false;
    const group = `훈련 ${d.order} · ${d.titleKo}`;
    for (const f of d.faultCatalog) add(cueOf(f.prebakedCueFile), f.prebakedSubtitle, "coach", group, live);
    add(cueOf(d.fallbackCueFile), d.fallbackSubtitle, "coach", group, live);
    (d.deepTips || []).forEach((t, i) => add(cueOf((d.deepTipCueFiles || [])[i]), t, "tip", group, live));
  }
  for (const c of Object.values(CUES)) if (inDrills.has(c.cue)) rows.get(c.cue).shared.push(c.sub);
  return [...rows.values()];
}
function dynamicLines() {
  return drillFiles().flatMap((d) => d.faultCatalog.filter((f) => f.dynamicTemplate).map((f) => ({ drill: d.order, text: f.dynamicTemplate })));
}

// 넣어 둔 녹음의 판 번호 — { cue: v }
function voices() {
  const files = fs.existsSync(CUE_DIR) ? fs.readdirSync(CUE_DIR).filter((f) => f.endsWith(".mp3")).sort() : [];
  return Object.fromEntries(files.map((f) => [f.slice(0, -4), cueVersion(fs.readFileSync(path.join(CUE_DIR, f)))]));
}
function stampVoices() {
  const have = voices(), text = Object.fromEntries(collect().map((r) => [r.cue, r.text]));
  fs.writeFileSync(PAIRS, JSON.stringify(Object.fromEntries(Object.keys(have).map((c) => [c, { v: have[c], text: text[c] }])), null, 2) + "\n");
  const file = path.join(ROOT, "live-coach.html"), html = fs.readFileSync(file, "utf8");
  const a = html.indexOf("/*lc-lines:start*/"), b = html.indexOf("/*lc-lines:end*/");
  const body = html.slice(a, b).replace(/cue: "([a-z0-9_]+)",(?: v: "[a-f0-9]*",)?/g, (_, c) => `cue: "${c}", v: "${have[c] || ""}",`);
  fs.writeFileSync(file, html.slice(0, a) + body + html.slice(b));
  return Object.keys(have).length;
}

function render() {
  const have = voices(), rows = collect(), groups = [...new Set(rows.map((r) => r.group))], liveN = rows.filter((r) => r.live).length;
  const cell = (s) => String(s).replace(/[\\|]/g, "\\$&");
  const out = [
    "# 유비서 화면 코칭 고정 문장 표", "",
    "> 이 표는 `node scripts/yubi-coach-lines.cjs` 가 원문에서 뽑는다. 표를 직접 고치지 말고 문장 정본을 고친 뒤 다시 뽑는다.", "",
    `녹음할 문장은 모두 **${rows.length}개**다. 지금 화면에서 나오는 것이 ${liveN}개, 아직 준비 중인 훈련의 것이 ${rows.length - liveN}개다. 녹음이 들어 있는 것은 ${rows.filter((r) => have[r.cue]).length}개다.`, "",
    "## 녹음을 넣는 법", "",
    "1. 문장을 바꾼다. 훈련 멘트는 `data/drills/*.json`, 첫 화면과 시작 전 점검은 `live-coach.html` 의 `/*lc-lines:start*/` 아래에 있다.",
    "2. 표의 파일 이름 그대로 `audio/yubi-coach/` 에 mp3 를 넣는다. 파일은 200바이트보다 크고 2MB 보다 작아야 한다.",
    "3. `node scripts/yubi-coach-lines.cjs --voice` 로 짝과 판 번호와 표를 다시 적고 `npm run check` 를 돌린다. 코드는 고칠 것이 없다.", "",
    "- 녹음이 없는 문장은 자막만 나온다. 일부만 먼저 넣어도 된다.",
    "- 문장과 녹음은 같이 바꾼다. 한쪽만 바꾸면 시험이 막는다(`audio/yubi-coach/lines.json` 이 어느 녹음이 어느 문장을 읽었는지 적어 둔 짝이다). 소리가 정말 그 문장인지는 사람이 들어야 한다.",
    "- 화면은 판 번호가 붙은 주소로 녹음을 부른다. 녹음을 갈면 주소가 바뀌어 옛 소리가 새 글과 함께 나오지 않는다. 판 번호가 다른 화면에는 소리를 주지 않고 자막만 나온다.",
    "- 목소리 값: sena · eleven_v4 · stability 0 · similarity 0.8 · style 0.6 · speaker boost 켬 · 속도 1.08 (정본 `live-coach-voice.cjs` 의 `YUBI_VOICE`).",
    "- 최대 길이의 글자 수는 공백과 문장부호까지 센 값이다. 초는 1초에 8자쯤 읽는다고 본 어림값이라 첫 녹음 때 재서 고친다.",
    "- 훈련 중 코칭은 빠르면 4.5초 뒤에 다음 말이 온다. 길면 뒤가 잘리니 중요한 말을 앞에 둔다.", "",
  ];
  for (const g of groups) {
    const rs = rows.filter((r) => r.group === g);
    out.push(`## ${g}${rs[0].live ? "" : " (준비 중)"}`, "", "| 파일 이름 | 언제 나오나 | 지금 문장 | 지금 글자 수 | 최대 길이 | 녹음 |", "|---|---|---|---|---|---|");
    for (const r of rs) {
      const l = LIMITS[r.limit];
      out.push(`| \`${r.cue}.mp3\` | ${cell(WHEN[r.cue] || "")}${r.shared.length ? ". 첫 화면 과녁 결과에서도 쓴다" : ""} | ${cell(r.text)} | ${r.text.length}자 | ${l.chars}자 · ${l.sec}초 | ${have[r.cue] ? "있음" : ""} |`);
    }
    out.push("");
  }
  out.push("## 녹음하지 않는 문장", "", "잰 숫자가 들어가는 문장은 그때그때 맞춤 합성한다. 합성이 안 되면 자막만 나온다. 말투를 바꿀 때 같이 볼 수 있게 적어 둔다.", "", "| 훈련 | 문장 틀 |", "|---|---|");
  for (const d of dynamicLines()) out.push(`| ${d.drill} | ${cell(d.text)} |`);
  return out.join("\n") + "\n";
}

module.exports = { collect, render, htmlLines, voices, LIMITS, WHEN, OUT, CUE_DIR, PAIRS };

if (require.main === module) {
  if (process.argv.includes("--voice")) console.log(`녹음 ${stampVoices()}개를 지금 문장과 짝으로 적었다`);
  const want = render();
  if (process.argv.includes("--check")) {
    const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
    if (have !== want) { console.error("docs/yubi-coach-lines.md 가 원문과 다르다 — node scripts/yubi-coach-lines.cjs 로 다시 뽑는다"); process.exit(1); }
    console.log("표가 원문과 같다");
  } else { fs.writeFileSync(OUT, want); console.log(`${path.relative(ROOT, OUT)} · ${collect().length}문장`); }
}
