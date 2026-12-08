// node --test scripts/live-coach-cv.test.cjs — 실시간 화면코칭 60fps 로컬 CV 코어(live-coach.html 인라인 워커)
//   워커는 Blob 으로 뜨기 때문에 파일로 못 부른다. live-coach.html 의 /*lc-cv-core:start*/ ~ /*lc-cv-core:end*/ 사이
//   원문을 그대로 읽어 시험한다 — 화면에서 도는 코드와 시험하는 코드가 같은 글자다.
//   합성 장면: 무늬 있는 벽 + 카메라 반동(벽이 아래로 밀림) + 격발 2프레임 뒤에 박히는 탄흔.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "live-coach.html"), "utf8");
const a = html.indexOf("/*lc-cv-core:start*/"), b = html.indexOf("/*lc-cv-core:end*/");
assert.ok(a > 0 && b > a, "CV 코어 표식이 live-coach.html 에 있어야 한다");
const CV = new Function(html.slice(a, b) + "\nreturn lcCvCore();")();

const W = 384, BIG = 900;
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
// 벽 — 8px 블록 무늬 + 잔무늬. 같은 씨앗이면 늘 같은 벽이다
function makeWall(seed) {
  const r = rng(seed), wall = new Uint8Array(BIG * BIG), blocks = new Uint8Array((BIG / 4) * (BIG / 4));
  for (let i = 0; i < blocks.length; i++) blocks[i] = 95 + Math.floor(r() * 70);
  for (let y = 0; y < BIG; y++) for (let x = 0; x < BIG; x++) wall[y * BIG + x] = blocks[(y >> 3) * (BIG / 4) + (x >> 3)] + Math.floor(r() * 10);
  return wall;
}
// 장면 한 벌 — camera(t) = 벽이 화면에서 밀린 양(dx,dy). 탄흔은 격발 순간 화면 가운데(조준점)에 박히고 2프레임 뒤부터 보인다
function scene({ shots, camera, frames, holeDelay = 2, noise = 0, seed = 7 }) {
  const wall = makeWall(seed), r = rng(seed + 1), OFF = 250;
  const holes = shots.map((s) => { const c = camera(s); return { from: s + holeDelay, x: 192 - c.dx, y: 192 - c.dy }; });
  const cache = new Map();
  const get = (i) => {
    if (cache.has(i)) return cache.get(i);
    const c = camera(i), f = new Uint8Array(W * W), dx = Math.round(c.dx), dy = Math.round(c.dy);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) f[y * W + x] = wall[(y - dy + OFF) * BIG + (x - dx + OFF)];
    for (const h of holes) {
      if (i < h.from) continue;
      const hx = Math.round(h.x) + dx, hy = Math.round(h.y) + dy;
      for (let y = hy - 3; y <= hy + 3; y++) for (let x = hx - 3; x <= hx + 3; x++) {
        if (x < 0 || y < 0 || x >= W || y >= W || (x - hx) ** 2 + (y - hy) ** 2 > 10) continue;
        f[y * W + x] = 14;
      }
    }
    if (noise) for (let k = 0; k < f.length; k++) f[k] = Math.max(0, Math.min(255, f[k] + Math.round((r() - 0.5) * noise)));
    cache.set(i, f);
    return f;
  };
  return { get, holes, frames };
}
// 반동 모양 — 1발 뒤 jump 만큼 튀고(pullFrames 째부터 되돌림), 그 뒤로는 발마다 step 씩 오른다
function recoilCamera({ shots, jump, step, pullFrames, drift = 0 }) {
  const s0 = shots[0], gap = shots[1] - shots[0], peak = jump + 2;
  const at = shots.map((_, k) => (k === 0 ? 0 : jump + step * (k - 1)));
  return (t) => {
    if (t <= s0) return { dx: 0, dy: 0 };
    if (t >= shots[shots.length - 1]) return { dx: drift * (shots.length - 1), dy: at[at.length - 1] };
    const k = Math.min(shots.length - 2, Math.floor((t - s0) / gap)), u = (t - shots[k]) / gap;
    let dy = at[k] + (at[k + 1] - at[k]) * u;
    if (k === 0) { const j = t - s0; dy = j < pullFrames ? (peak * j) / (pullFrames - 1) : j === pullFrames - 1 ? peak : peak + ((jump - peak) * (j - pullFrames + 1)) / (gap - pullFrames + 1); }
    return { dx: drift * (k + u), dy };
  };
}
const SHOTS = Array.from({ length: 10 }, (_, k) => 20 + k * 6);

test("나쁜 세트 — 1→2발 점프 28px · 이후 12px 씩: 점프 배율 2.3배 · 손목 반응 100ms 를 잰다", () => {
  const camera = recoilCamera({ shots: SHOTS, jump: 28, step: 12, pullFrames: 6, drift: 1 });
  const sc = scene({ shots: SHOTS, camera, frames: 100, noise: 4 });
  const r = CV.analyzeBurst({ get: sc.get, w: W, h: W, shots: SHOTS, end: SHOTS[9] + 18, fps: 60 });
  assert.equal(r.shotsFired, 10);
  assert.ok(r.shotsDetected >= 9, `탄흔 ${r.shotsDetected}/10`);
  assert.ok(Math.abs(r.verticalJump1to2Px - 28) <= 1.5, `점프 ${r.verticalJump1to2Px}`);
  assert.ok(Math.abs(r.avgStep2to10Px - 12) <= 1.5, `평균 간격 ${r.avgStep2to10Px}`);
  assert.ok(Math.abs(r.jumpRatio1to2 - 2.33) <= 0.3, `배율 ${r.jumpRatio1to2}`);
  assert.ok(r.shot2Px[1] < r.shot1Px[1], "2발이 1발보다 위(화면 y 가 작다)");
  assert.equal(r.pullReactionMs, 100);
  assert.ok(r.horizSpreadPx >= 7 && r.horizSpreadPx <= 11, `좌우 ${r.horizSpreadPx}`);
  assert.ok(r.confidence >= 0.8, `확신도 ${r.confidence}`);
  assert.equal(r.trail.length, 10);
});

test("좋은 세트 — 점프 13px · 간격 12px: 배율 1.1배 근처 · 손목 반응 67ms", () => {
  const camera = recoilCamera({ shots: SHOTS, jump: 13, step: 12, pullFrames: 4 });
  const sc = scene({ shots: SHOTS, camera, frames: 100, noise: 4, seed: 21 });
  const r = CV.analyzeBurst({ get: sc.get, w: W, h: W, shots: SHOTS, end: SHOTS[9] + 18, fps: 60 });
  assert.ok(Math.abs(r.jumpRatio1to2 - 1.08) <= 0.2, `배율 ${r.jumpRatio1to2}`);
  assert.equal(r.pullReactionMs, 67);
  assert.ok(r.confidence >= 0.8, `확신도 ${r.confidence}`);
});

test("탄흔이 하나도 안 보이면(하늘 · 먼 벽) 좌표를 지어내지 않는다 — shot1Px 없음 · 확신도 0", () => {
  const camera = recoilCamera({ shots: SHOTS, jump: 20, step: 10, pullFrames: 5 });
  const sc = scene({ shots: SHOTS, camera, frames: 100, holeDelay: 9999 });
  const r = CV.analyzeBurst({ get: sc.get, w: W, h: W, shots: SHOTS, end: SHOTS[9] + 18, fps: 60 });
  assert.equal(r.shotsDetected, 0);
  assert.equal(r.shot1Px, undefined);
  assert.equal(r.jumpRatio1to2, undefined);
  assert.equal(r.confidence, 0);
});

test("정합 — 벽이 (5, 17)px 밀려도 이동량을 1px 안으로 찾고 새 탄흔만 남긴다", () => {
  const sc = scene({ shots: [10], camera: (t) => (t < 10 ? { dx: 0, dy: 0 } : { dx: 5, dy: 17 }), frames: 20, noise: 4 });
  const sh = CV.camShift(sc.get(9), sc.get(15), W, W, [-120, 120], null);
  assert.ok(Math.abs(sh.dx - 5) < 1 && Math.abs(sh.dy - 17) < 1, JSON.stringify(sh));
  const hole = CV.newHole(sc.get(9), sc.get(15), W, W, sh.dx, sh.dy, null);
  assert.ok(hole, "새 탄흔");
  assert.ok(Math.abs(hole.x - 192) <= 1 && Math.abs(hole.y - 192) <= 1, JSON.stringify(hole));
  // 탄흔이 없으면 벽 무늬를 탄흔으로 착각하지 않는다
  assert.equal(CV.newHole(sc.get(9), sc.get(8), W, W, 0, 0, null), null);
});

// 탄창 숫자 ROI(96×48) — 숫자마다 흰 막대 배치가 다르다
function ammoSig(count) {
  const l = new Uint8Array(96 * 48);
  const digit = (d, ox) => { for (let seg = 0; seg < 4; seg++) if ((d + 1) & (1 << seg)) for (let y = 8 + seg * 8; y < 14 + seg * 8; y++) for (let x = ox; x < ox + 14 + d; x++) l[y * 96 + x] = 250; };
  digit(Math.floor(count / 10), 20); digit(count % 10, 50);
  return CV.brightSignature(l, 96, 48);
}

test("격발 트리거 — 탄창 숫자가 줄 때마다 1발 · 18프레임 조용하면 연사 끝", () => {
  const tr = CV.createShotTrigger({ maxShots: 10 }), events = [];
  let ammo = 30;
  for (let i = 0; i < 110; i++) {
    if (SHOTS.includes(i)) ammo--;
    const ev = tr.push(ammoSig(ammo), i);
    if (ev) events.push(ev);
  }
  assert.deepEqual(events.filter((e) => e.type === "shot").map((e) => e.idx), SHOTS);
  const end = events.find((e) => e.type === "burst_end");
  assert.deepEqual(end.shots, SHOTS);
  assert.equal(end.end, SHOTS[9] + 18);
});

test("격발 트리거 — 단발 1~2발 · 숫자가 안 보이는 화면은 세트로 치지 않는다", () => {
  const tr = CV.createShotTrigger({}), events = [];
  let ammo = 30;
  for (let i = 0; i < 60; i++) { if (i === 10 || i === 20) ammo--; const ev = tr.push(ammoSig(ammo), i); if (ev) events.push(ev.type); }
  assert.deepEqual(events, ["shot", "shot", "burst_drop"]);
  // 숫자가 없는 화면(흰 픽셀 0)에서는 무엇이 바뀌어도 격발로 안 본다
  const tr2 = CV.createShotTrigger({}), dark = new Uint8Array(96 * 48);
  let fired = 0;
  for (let i = 0; i < 40; i++) { dark[i * 7] = 120 + i; if (tr2.push(CV.brightSignature(dark, 96, 48), i)) fired++; }
  assert.equal(fired, 0);
});

test("화면 건강 — 검은 화면 3회 연속 · 같은 화면 16회 연속을 가른다", () => {
  const h = CV.createScreenHealth(), black = new Uint8Array(32 * 18).fill(2), r = rng(3);
  const live = () => Uint8Array.from({ length: 32 * 18 }, () => Math.floor(r() * 200));
  assert.equal(h(live()), "OK");
  assert.equal(h(black), "OK");
  assert.equal(h(black), "OK");
  assert.equal(h(black), "BLACK_SCREEN");
  assert.equal(h(live()), "OK");
  const h2 = CV.createScreenHealth(), still = live();
  let st = "OK";
  for (let i = 0; i < 17; i++) st = h2(still);
  assert.equal(st, "FROZEN_SCREEN");
  assert.equal(h2(live()), "OK");
});

test("총성 대조 — 공통 지연을 빼고 ±33ms 안이면 일치 · 소리가 없으면 0", () => {
  const shots = SHOTS.map((f) => 1000 + f * 16.667);
  const peaks = shots.map((t, i) => t + 140 + (i % 2 ? 6 : -6));
  const m = CV.audioMatch(shots, peaks, 33);
  assert.equal(m.ratio, 1);
  assert.ok(Math.abs(m.offsetMs - 140) <= 12, `지연 ${m.offsetMs}`);
  assert.equal(CV.audioMatch(shots, [], 33).ratio, 0);
  assert.ok(CV.audioMatch(shots, [shots[0] + 140], 33).ratio < 0.7);
});
