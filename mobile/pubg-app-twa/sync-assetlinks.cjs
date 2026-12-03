#!/usr/bin/env node
"use strict";
// ─────────────────────────────────────────────────────────────────────────────
// Google Play App Signing SHA-256 지문 → /.well-known/assetlinks.json 1줄 동기화
// 사용 예:
//   node mobile/pubg-app-twa/sync-assetlinks.cjs AA:BB:CC:...:FF [UPLOAD_KEY_SHA256]
// ─────────────────────────────────────────────────────────────────────────────
const fs = require("node:fs");
const path = require("node:path");

const PACKAGE_NAME = "gg.mriacademy.pubgapp";
const SHA256_RE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const DEFAULT_OUT = path.resolve(__dirname, "..", "..", ".well-known", "assetlinks.json");

function normalizeFingerprint(raw) {
  const cleaned = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (/^[0-9A-F]{64}$/.test(cleaned)) {
    return cleaned.match(/.{2}/g).join(":");
  }
  return cleaned;
}

function buildAssetLinks(fingerprints, packageName = PACKAGE_NAME) {
  const normalized = [];
  for (const fp of fingerprints) {
    const n = normalizeFingerprint(fp);
    if (!SHA256_RE.test(n)) {
      throw new Error(`유효하지 않은 SHA-256 지문 형식: ${fp} (콜론 구분 32바이트 16진수 필요)`);
    }
    if (!normalized.includes(n)) normalized.push(n);
  }
  if (!normalized.length) {
    throw new Error("최소 1개 이상의 SHA-256 지문을 입력해 주세요.");
  }
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: normalized,
      },
    },
  ];
}

function syncAssetLinks(fingerprints, outPath = DEFAULT_OUT) {
  const payload = buildAssetLinks(fingerprints);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return { outPath, count: payload[0].target.sha256_cert_fingerprints.length, payload };
}

if (require.main === module) {
  const args = process.argv.slice(2).filter(Boolean);
  if (!args.length || args.includes("--help") || args.includes("-h")) {
    console.log("사용법: node mobile/pubg-app-twa/sync-assetlinks.cjs <PLAY_APP_SIGNING_SHA256> [UPLOAD_SHA256]");
    process.exit(args.length ? 0 : 1);
  }
  try {
    const res = syncAssetLinks(args);
    console.log(`[assetlinks] ${res.count}개 지문 반영 완료 → ${res.outPath}`);
  } catch (err) {
    console.error(`[assetlinks] 실패 — ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  PACKAGE_NAME,
  SHA256_RE,
  normalizeFingerprint,
  buildAssetLinks,
  syncAssetLinks,
};
