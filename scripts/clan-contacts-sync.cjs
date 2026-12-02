#!/usr/bin/env node
"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// GmI 정식 클랜원 비상연락망 → Google 주소록 동기화 CLI (Item #57 · 오너 전용)
//
//   사용법:
//     1) Google Contacts CSV 내보내기 (contacts.google.com → 가져오기):
//        CLAN_VERIFY_OWNER_KEY=... node scripts/clan-contacts-sync.cjs --mode csv --out ./gmi-clan-contacts.csv
//        (또는 OWNER_TOKEN=<오너 JWT> 사용 가능 · --only-unsynced · --mark-synced 지원)
//
//     2) Google People API 직접 동기화 (선택):
//        CLAN_VERIFY_OWNER_KEY=... GOOGLE_CONTACTS_ACCESS_TOKEN=... \
//          node scripts/clan-contacts-sync.cjs --mode people-api --only-unsynced --mark-synced
//
//   보안 원칙:
//     · 콘솔 출력에 실명 · 거주지 · 휴대폰번호 · 전체 discord_id 를 절대 출력하지 않는다.
//     · 결과 건수와 파일 경로만 요약 출력한다.
// ═══════════════════════════════════════════════════════════════════════════════
const fs = require("node:fs");
const path = require("node:path");
const { toGoogleContactsCsv, kstDateOf } = require("../clan-verify.cjs");

const DEFAULT_API_BASE = "https://mri-academy-production.up.railway.app";
const PEOPLE_API_BASE = "https://people.googleapis.com/v1";

function parseCliArgs(argv) {
  const args = {
    mode: "csv",
    api: process.env.MRI_API_BASE || DEFAULT_API_BASE,
    out: "",
    onlyUnsynced: false,
    markSynced: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode" && argv[i + 1]) { args.mode = String(argv[++i]).toLowerCase(); }
    else if (a === "--api" && argv[i + 1]) { args.api = String(argv[++i]).replace(/\/+$/, ""); }
    else if (a === "--out" && argv[i + 1]) { args.out = String(argv[++i]); }
    else if (a === "--only-unsynced") { args.onlyUnsynced = true; }
    else if (a === "--mark-synced") { args.markSynced = true; }
    else if (a === "--dry-run") { args.dryRun = true; }
  }
  return args;
}

function buildAuthHeaders(env = process.env) {
  const key = String(env.CLAN_VERIFY_OWNER_KEY || env.OWNER_API_KEY || "").trim();
  const tok = String(env.OWNER_TOKEN || "").trim();
  if (key) return { "x-admin-key": key };
  if (tok) return { Authorization: `Bearer ${tok}` };
  throw new Error("missing_owner_auth: CLAN_VERIFY_OWNER_KEY(또는 OWNER_TOKEN) 환경변수가 필요합니다.");
}

function buildPeoplePayload(contact) {
  return {
    names: [{ givenName: contact.display_name }],
    phoneNumbers: [{ value: contact.phone, type: "mobile" }],
    addresses: [{ formattedValue: contact.region, type: "home" }],
    biographies: [{ value: contact.notes, contentType: "TEXT_PLAIN" }],
  };
}

async function fetchContactsJson({ api, headers, onlyUnsynced, fetchImpl = fetch }) {
  const qs = new URLSearchParams({ format: "json" });
  if (onlyUnsynced) qs.set("only_unsynced", "1");
  const res = await fetchImpl(`${api}/api/clan-verify/export-contacts?${qs.toString()}`, {
    method: "GET",
    headers,
  });
  if (!res.ok) {
    throw new Error(`export_failed_${res.status}`);
  }
  return res.json();
}

async function markContactsSynced({ api, headers, discordIds, fetchImpl = fetch }) {
  if (!discordIds.length) return { ok: true, count: 0 };
  const res = await fetchImpl(`${api}/api/clan-verify/mark-synced`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ discord_ids: discordIds }),
  });
  if (!res.ok) {
    throw new Error(`mark_synced_failed_${res.status}`);
  }
  return res.json();
}

async function syncViaPeopleApi(contacts, { accessToken, dryRun = false, fetchImpl = fetch }) {
  if (!accessToken) {
    throw new Error("missing_google_token: GOOGLE_CONTACTS_ACCESS_TOKEN 환경변수가 필요합니다.");
  }
  const gHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  let created = 0;
  let updated = 0;
  const syncedIds = [];

  for (const c of contacts) {
    const payload = buildPeoplePayload(c);
    if (dryRun) {
      created++;
      syncedIds.push(c.discord_id);
      continue;
    }
    const searchUrl = `${PEOPLE_API_BASE}/people:searchContacts?query=${encodeURIComponent(c.phone)}&readMask=names,phoneNumbers,metadata`;
    const sr = await fetchImpl(searchUrl, { headers: gHeaders });
    const sdata = sr.ok ? await sr.json().catch(() => ({})) : {};
    const existing = Array.isArray(sdata.results) && sdata.results[0]?.person ? sdata.results[0].person : null;

    if (existing && existing.resourceName && existing.etag) {
      const ur = await fetchImpl(
        `${PEOPLE_API_BASE}/${existing.resourceName}:updateContact?updatePersonFields=names,phoneNumbers,addresses,biographies`,
        {
          method: "PATCH",
          headers: gHeaders,
          body: JSON.stringify({ ...payload, etag: existing.etag }),
        }
      );
      if (!ur.ok) throw new Error(`people_update_failed_${ur.status}`);
      updated++;
    } else {
      const cr = await fetchImpl(`${PEOPLE_API_BASE}/people:createContact`, {
        method: "POST",
        headers: gHeaders,
        body: JSON.stringify(payload),
      });
      if (!cr.ok) throw new Error(`people_create_failed_${cr.status}`);
      created++;
    }
    syncedIds.push(c.discord_id);
  }
  return { created, updated, syncedIds };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseCliArgs(argv);
  const headers = buildAuthHeaders(env);
  const data = await fetchContactsJson({
    api: args.api,
    headers,
    onlyUnsynced: args.onlyUnsynced,
  });
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];

  if (args.mode === "csv") {
    const ymd = kstDateOf(new Date().toISOString()) || "export";
    const outPath = path.resolve(args.out || `gmi-clan-contacts-${ymd}.csv`);
    const csv = toGoogleContactsCsv(contacts);
    if (!args.dryRun) {
      fs.writeFileSync(outPath, csv, "utf8");
    }
    let marked = 0;
    if (args.markSynced && contacts.length && !args.dryRun) {
      const r = await markContactsSynced({
        api: args.api,
        headers,
        discordIds: contacts.map((c) => c.discord_id),
      });
      marked = Number(r.count) || 0;
    }
    console.log(`[clan-contacts-sync] mode=csv count=${contacts.length} marked=${marked} dryRun=${args.dryRun} out=${outPath}`);
    return;
  }

  if (args.mode === "people-api") {
    const res = await syncViaPeopleApi(contacts, {
      accessToken: String(env.GOOGLE_CONTACTS_ACCESS_TOKEN || "").trim(),
      dryRun: args.dryRun,
    });
    let marked = 0;
    if (args.markSynced && res.syncedIds.length && !args.dryRun) {
      const r = await markContactsSynced({
        api: args.api,
        headers,
        discordIds: res.syncedIds,
      });
      marked = Number(r.count) || 0;
    }
    console.log(`[clan-contacts-sync] mode=people-api total=${contacts.length} created=${res.created} updated=${res.updated} marked=${marked} dryRun=${args.dryRun}`);
    return;
  }

  throw new Error(`unsupported_mode: ${args.mode} (csv 또는 people-api 를 지정하세요)`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[clan-contacts-sync] failed: ${e?.message || "unknown_error"}`);
    process.exit(1);
  });
}

module.exports = {
  parseCliArgs,
  buildAuthHeaders,
  buildPeoplePayload,
  fetchContactsJson,
  markContactsSynced,
  syncViaPeopleApi,
  main,
};
