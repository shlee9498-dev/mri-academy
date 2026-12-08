"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 9 테스트 (Item #78 · 2026-12-04)
//   · 3초 브리핑 34문항 전원 실사 sceneImg(960×540 WebP · <=75KB) 실파일 존재 검증
//   · 34문항 전원 tactical3d(target/ally/cone/arrows/callouts/elevDiff) 메타데이터 완비 검증
//   · VIS.renderTactical3dSvg(q) SVG 생성 + XML 안전성
//   · mountPubgAppScenes HTTP 200 정적 서빙 · Cache-Control · 경로 조작 404 차단
//   · pubg-app.html 3D 전술 스테이지 · sw-pubg-app.js v9 · site-files.txt 정합성
// ─────────────────────────────────────────────────────────────────────────────
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const express = require("express");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const DATA = require("../pubg-app-data.cjs");
const VIS = require("../pubg-app-visuals.js");
const { mountPubgApp, mountPubgAppScenes, sanitizeQuestionForClient } = require("../pubg-app.cjs");

const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8");
const SW = fs.readFileSync(path.join(ROOT, "sw-pubg-app.js"), "utf8");
const SERVER_JS = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const SITE_FILES = fs.readFileSync(path.join(ROOT, "site-files.txt"), "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

function isWebpBuffer(buf) {
  return buf.length >= 12
    && buf.subarray(0, 4).toString("ascii") === "RIFF"
    && buf.subarray(8, 12).toString("ascii") === "WEBP";
}

function isMp4Buffer(buf) {
  return buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp";
}

function hasMp4AudioTrack(buf) {
  // ISO BMFF 오디오 핸들러('soun') 또는 오디오 샘플 엔트리('mp4a')가 있으면 오디오 트랙 존재
  return buf.includes(Buffer.from("soun", "ascii")) || buf.includes(Buffer.from("mp4a", "ascii"));
}

test("Phase 9: 34문항 전원 sceneImg 실파일 존재 · WebP 헤더 · 75KB 이하 · 4대 맵 실사 장면 14종+", () => {
  assert.equal(BANK.BRIEFING_QUESTIONS.length, 34);
  assert.equal(DATA.BRIEFING_SEED_QUESTIONS.length, 34);
  const uniqueScenes = new Set();
  const mapsCovered = new Set();
  for (const q of BANK.BRIEFING_QUESTIONS) {
    assert.match(q.sceneImg, /^\/pubg-app-scenes\/[a-z0-9_-]+\.webp$/, `${q.id} sceneImg 형식`);
    assert.ok(typeof q.sceneAlt === "string" && q.sceneAlt.length >= 6, `${q.id} sceneAlt`);
    const rel = q.sceneImg.replace(/^\//, "");
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `${q.id} 실파일 없음: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.ok(isWebpBuffer(buf), `${q.id} WebP 시그니처 불일치: ${rel}`);
    assert.ok(buf.length <= 75 * 1024, `${q.id} WebP 크기 75KB 초과(${(buf.length / 1024).toFixed(1)}KB): ${rel}`);
    uniqueScenes.add(rel);
    const prefix = path.basename(rel).split("_")[0];
    if (["erangel", "miramar", "taego", "rondo"].includes(prefix)) mapsCovered.add(prefix);
  }
  assert.ok(uniqueScenes.size >= 14, `실사 장면 ${uniqueScenes.size}종 >= 14종`);
  assert.deepEqual([...mapsCovered].sort(), ["erangel", "miramar", "rondo", "taego"]);
  for (const rel of uniqueScenes) {
    assert.ok(SITE_FILES.includes(rel), `site-files.txt 에 없음: ${rel}`);
  }
});

test("Phase 9: 34문항 전원 tactical3d 메타데이터 완비 · 금지 필드 0건 · API 응답 포함", () => {
  DATA.guarded(BANK.BRIEFING_QUESTIONS);
  for (const q of BANK.BRIEFING_QUESTIONS) {
    const t = q.tactical3d;
    assert.ok(t && typeof t === "object", `${q.id} tactical3d 없음`);
    assert.ok(Number.isFinite(t.tiltX) && t.tiltX >= 10 && t.tiltX <= 30, `${q.id} tiltX`);
    assert.ok(Number.isFinite(t.tiltY) && t.tiltY >= -20 && t.tiltY <= 20, `${q.id} tiltY`);
    assert.ok(typeof t.elevDiff === "string" && t.elevDiff.length >= 4, `${q.id} elevDiff`);
    assert.ok(t.target && t.target.x >= 5 && t.target.x <= 95 && t.target.y >= 5 && t.target.y <= 95 && t.target.tag, `${q.id} target`);
    assert.ok(t.ally && t.ally.x >= 5 && t.ally.x <= 95 && t.ally.y >= 5 && t.ally.y <= 95 && t.ally.tag, `${q.id} ally`);
    assert.ok(t.cone && Number.isFinite(t.cone.angle) && Number.isFinite(t.cone.spread), `${q.id} cone`);
    assert.ok(Array.isArray(t.arrows) && t.arrows.length >= 1, `${q.id} arrows`);
    assert.ok(Array.isArray(t.callouts) && t.callouts.length >= 2 && t.callouts.length <= 3, `${q.id} callouts 2~3개`);
    for (const co of t.callouts) {
      assert.ok(typeof co.text === "string" && co.text.length >= 3, `${q.id} callout text`);
      assert.ok(co.z >= 24 && co.z <= 58, `${q.id} callout z`);
    }
    const clientQ = sanitizeQuestionForClient(q);
    assert.equal(clientQ.sceneImg, q.sceneImg);
    assert.ok(clientQ.tactical3d && clientQ.tactical3d.target);
    assert.equal("correctIndex" in clientQ, false, "정답키 미노출 유지");
  }
});

test("Phase 9: VIS.renderTacticalSceneSvg — 34문항 전부 렌더 · 화살표/콘/링 포함", () => {
  for (const q of BANK.BRIEFING_QUESTIONS) {
    const svg = VIS.renderTacticalSceneSvg(q);
    assert.ok(svg.startsWith("<svg class=\"t3d-svg\""), `${q.id} svg root`);
    assert.ok(svg.includes("t3d-cone"), `${q.id} cone`);
    assert.ok(svg.includes("t3d-arrow"), `${q.id} arrow`);
    assert.ok(svg.includes("t3d-ring-enemy"), `${q.id} enemy ring`);
    assert.ok(svg.includes("t3d-ring-ally"), `${q.id} ally ring`);
    assert.equal(/<script|onerror=/i.test(svg), false);
  }
  const fallback = VIS.renderTacticalSceneSvg({ id: "<script>alert(1)</script>" });
  assert.equal(fallback.includes("<script>"), false);
});

test("Phase 9: 무음 실전 배그 영상 클립 8종 — 12문항+ 매핑 · 실파일 존재 · 오디오 트랙 0개 · 총 용량 5MB 이내", () => {
  const withVideo = BANK.BRIEFING_QUESTIONS.filter((q) => Boolean(q.sceneVideo));
  assert.ok(withVideo.length >= 12, `영상 매핑 문항 ${withVideo.length}개 >= 12개`);
  const uniqueVideos = new Set();
  const videoMaps = new Set();
  for (const q of withVideo) {
    assert.match(q.sceneVideo, /^\/pubg-app-scenes\/[a-z0-9_-]+\.mp4$/, `${q.id} sceneVideo 형식`);
    const rel = q.sceneVideo.replace(/^\//, "");
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `${q.id} 영상 파일 없음: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.ok(isMp4Buffer(buf), `${q.id} MP4 ftyp 헤더 불일치: ${rel}`);
    assert.equal(hasMp4AudioTrack(buf), false, `${q.id} 오디오 트랙(-an 위반) 감지: ${rel}`);
    assert.ok(buf.length <= 500 * 1024, `${q.id} 영상 크기 500KB 초과(${(buf.length / 1024).toFixed(1)}KB): ${rel}`);
    assert.ok(SITE_FILES.includes(rel), `site-files.txt 에 없음: ${rel}`);
    uniqueVideos.add(rel);
    const prefix = path.basename(rel).split("_")[0];
    if (["erangel", "miramar", "taego", "rondo"].includes(prefix)) videoMaps.add(prefix);
  }
  assert.ok(uniqueVideos.size >= 6, `고유 영상 클립 ${uniqueVideos.size}종 >= 6종`);
  assert.deepEqual([...videoMaps].sort(), ["erangel", "miramar", "rondo", "taego"]);

  // pubg-app-scenes/ 전체 합계 용량(WebP + MP4) 5MB 이내
  const scenesDir = path.join(ROOT, "pubg-app-scenes");
  const totalBytes = fs.readdirSync(scenesDir)
    .filter((f) => /\.(webp|mp4)$/.test(f))
    .reduce((sum, f) => sum + fs.statSync(path.join(scenesDir, f)).size, 0);
  assert.ok(totalBytes <= 5 * 1024 * 1024, `pubg-app-scenes 전체 용량 5MB 초과: ${(totalBytes / 1024 / 1024).toFixed(2)}MB`);
});

test("Phase 9: /pubg-app-scenes/*.webp|*.mp4 HTTP 200 · MP4 Range 206 서빙 · 경로 조작 404 차단", async () => {
  const app = express();
  app.use(express.json());
  mountPubgApp(app, {});
  const loaded = mountPubgAppScenes(app, {});
  assert.ok(loaded.size >= 22, `메모리 적재 장면(WebP+MP4) ${loaded.size}종`);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const uniqueImgs = [...new Set(BANK.BRIEFING_QUESTIONS.map((q) => q.sceneImg))];
    for (const imgPath of uniqueImgs) {
      const res = await fetch(`${base}${imgPath}`);
      assert.equal(res.status, 200, `${imgPath} HTTP 200`);
      assert.match(res.headers.get("content-type") || "", /image\/webp/);
      assert.match(res.headers.get("cache-control") || "", /max-age=\d+/);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      const buf = Buffer.from(await res.arrayBuffer());
      assert.ok(isWebpBuffer(buf), `${imgPath} WebP body`);
    }
    const uniqueVideos = [...new Set(BANK.BRIEFING_QUESTIONS.map((q) => q.sceneVideo).filter(Boolean))];
    for (const vidPath of uniqueVideos) {
      const res = await fetch(`${base}${vidPath}`);
      assert.equal(res.status, 200, `${vidPath} HTTP 200`);
      assert.match(res.headers.get("content-type") || "", /video\/mp4/);
      assert.equal(res.headers.get("accept-ranges"), "bytes");
      const fullBuf = Buffer.from(await res.arrayBuffer());
      assert.ok(isMp4Buffer(fullBuf), `${vidPath} MP4 body`);

      const r206 = await fetch(`${base}${vidPath}`, { headers: { Range: "bytes=0-1023" } });
      assert.equal(r206.status, 206, `${vidPath} HTTP 206 Range`);
      assert.equal(r206.headers.get("content-range"), `bytes 0-1023/${fullBuf.length}`);
      const partBuf = Buffer.from(await r206.arrayBuffer());
      assert.equal(partBuf.length, 1024);
    }
    for (const bad of ["/pubg-app-scenes/..%2Fserver.js", "/pubg-app-scenes/missing.webp", "/pubg-app-scenes/missing.mp4", "/pubg-app-scenes/server.js"]) {
      const res = await fetch(`${base}${bad}`);
      assert.equal(res.status, 404, `${bad} 차단`);
    }
    const qRes = await fetch(`${base}/api/pubg-app/questions?mode=all`);
    assert.equal(qRes.status, 200);
    const body = await qRes.json();
    assert.equal(body.items.length, 34);
    assert.ok(body.items.every((q) => /^\/pubg-app-scenes\/.*\.webp$/.test(q.sceneImg) && q.tactical3d));
    assert.ok(body.items.filter((q) => /^\/pubg-app-scenes\/.*\.mp4$/.test(q.sceneVideo)).length >= 12);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Phase 9: pubg-app.html 3D 스테이지·비디오 태그 · SW v9 이상 · server.js 마운트 확인", () => {
  // Item #61 Phase 6(성장 온보딩)에서 v10 으로 올렸다 — 옛 셸이 남지 않게 v9 이상만 확인
  assert.ok(Number((SW.match(/const SHELL_CACHE = "mri-pubg-app-shell-v(\d+)";/) || [])[1]) >= 9);
  assert.match(SERVER_JS, /mountPubgAppScenes\(app,\s*\{\s*limit\s*\}\)/);
  assert.equal(HTML.includes('id="q-svg-box"'), false, "평면 2D 파란 도식 박스 퇴출 완료");
  for (const id of [
    "q-stage-wrap", "q-scene-viewport", "q-scene-board", "q-scene-img", "q-scene-video",
    "q-live-ping", "q-t3d-svg", "q-t3d-pillars", "q-t3d-callouts",
    "q-3d-toggle-btn", "q-video-play-btn", "q-3d-reset-btn", "q-minimap-toggle", "q-minimap-box",
  ]) {
    assert.ok(HTML.includes(`id="${id}"`), `pubg-app.html 에 id="${id}" 누락`);
  }
});
