#!/usr/bin/env node
"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI ACADEMY #배그맵정보 읽기 전용 봇 백필 수집기 (Item #61 · Phase 1-1)
//
//   목적:
//     · MRI ACADEMY 길드(1150568122621902900)에 이미 상주 중인 기존 유비서 봇 토큰을 사용해
//       `#배그맵정보` 채널(및 하위 스레드)의 텍스트·첨부 이미지 메타데이터를 구조화된 JSON으로
//       안전하고 멱등하게 추출한다. (신규 봇 초대 불필요 · 100% 읽기 전용)
//
//   안전선:
//     · 채널/메시지 쓰기·수정·삭제 0건 (오직 fetch만 수행)
//     · DISCORD_TOKEN / 개인정보(전화번호·계좌·이메일·원본 멘션 ID) 절대 로그 출력 및 저장 금지
//     · 토큰이 없는 로컬 환경에서도 안내문 출력 후 안전하게 종료(--fixture 로 오프라인 검증 지원)
//
//   사용 예:
//     1) 실제 백필(기존 MRI 봇 토큰 사용):
//        DISCORD_TOKEN=... node scripts/backfill-map-info.cjs --out data/map-info-seed.json
//     2) 채널 ID 지정 · 최대 메시지 수 제한:
//        DISCORD_TOKEN=... node scripts/backfill-map-info.cjs --channel-id 123456 --max 500 --out data/map-info-seed.json
//     3) 로컬 토큰 없이 픽스처 파일로 파서/정규화 동작 검증:
//        node scripts/backfill-map-info.cjs --fixture tests/sample-map-messages.json --dry-run
// ═══════════════════════════════════════════════════════════════════════════════
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_MRI_GUILD_ID = "1150568122621902900";
const DEFAULT_CHANNEL_KEYWORDS = Object.freeze(["배그맵정보", "맵정보"]);
const DEFAULT_MAX_MESSAGES = 1000;

const MAP_KEYWORD_RULES = Object.freeze([
  { key: "erangel", patterns: [/에란겔/i, /erangel/i, /포친키/i, /야스나야/i, /밀베/i, /소스노브카/i, /로족/i, /학교/i, /갓카/i] },
  { key: "miramar", patterns: [/미라마/i, /miramar/i, /페카도/i, /로스레오네스/i, /하시에다/i, /산마르틴/i, /엘포조/i, /임팔라/i, /몬테/i] },
  { key: "taego", patterns: [/태이고/i, /테이고/i, /taego/i, /호산/i, /궁전/i, /터미널/i, /학교/i, /송암/i, /북산사/i] },
  { key: "rondo", patterns: [/론도/i, /rondo/i, /자데나/i, /네옥스/i, /메이랜/i, /스타디움/i, /유린/i] },
  { key: "vikendi", patterns: [/비켄디/i, /vikendi/i, /다이노/i, /코즈모/i, /캐슬/i, /빌라/i, /고로카/i] },
  { key: "sanhok", patterns: [/사녹/i, /sanhok/i, /부트캠프/i, /파라다이스/i, /루인스/i] },
]);

const CALLOUT_TAG_RULES = Object.freeze([
  { tag: "차량·범퍼", pattern: /차량|범퍼|앞범퍼|뒷범퍼|다치아|우아즈|픽업|바퀴|주차/i },
  { tag: "능선·고지대", pattern: /능선|고지대|언덕|바위|시계방향|방위|\b[0-3]\d0\b/i },
  { tag: "건물·창문", pattern: /2층|1층|옥상|창문|계단|빨간집|파란집|창고|문틀|차고/i },
  { tag: "연막·투척", pattern: /연막|수류탄|섬광|화염병|투척|폭|노힐/i },
  { tag: "포탑·교전", pattern: /포탑|날개|재피킹|기절|반피|카구팔|스나|DMR|SR/i },
  { tag: "서클·운영", pattern: /서클|점서클|자기장|외곽|중앙|킬로그|역산|돌파/i },
]);

function parseCliArgs(argv) {
  const args = {
    guildId: String(process.env.MRI_GUILD_ID || process.env.GUILD_ID || DEFAULT_MRI_GUILD_ID).trim(),
    channelName: String(process.env.MAP_INFO_CHANNEL_NAME || "배그맵정보").trim(),
    channelId: String(process.env.MAP_INFO_CHANNEL_ID || "").trim(),
    out: "",
    fixture: "",
    max: DEFAULT_MAX_MESSAGES,
    dryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--guild-id" && argv[i + 1]) args.guildId = String(argv[++i]).trim();
    else if (a === "--channel-name" && argv[i + 1]) args.channelName = String(argv[++i]).trim();
    else if (a === "--channel-id" && argv[i + 1]) args.channelId = String(argv[++i]).trim();
    else if (a === "--out" && argv[i + 1]) args.out = String(argv[++i]).trim();
    else if (a === "--fixture" && argv[i + 1]) args.fixture = String(argv[++i]).trim();
    else if (a === "--max" && argv[i + 1]) args.max = Math.max(1, Math.min(5000, Number(argv[++i]) || DEFAULT_MAX_MESSAGES));
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

function stripMentionsAndPii(raw) {
  let text = String(raw || "");
  // 디스코드 유저/역할/채널 멘션 원문 ID 제거
  text = text.replace(/<@!?\d+>/g, "[멘션]");
  text = text.replace(/<@&\d+>/g, "[역할]");
  text = text.replace(/<#\d+>/g, "[채널]");
  // 휴대폰번호 · 이메일 · 계좌번호 패턴 마스킹
  text = text.replace(/\b01[016789][-\s]?\d{3,4}[-\s]?\d{4}\b/g, "[연락처_마스킹]");
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[이메일_마스킹]");
  text = text.replace(/\b\d{3,4}[-\s]\d{2,6}[-\s]\d{4,6}\b/g, "[번호_마스킹]");
  return text.replace(/\r\n/g, "\n").trim();
}

function detectMapName(text, threadTitle = "") {
  const combined = `${threadTitle || ""} ${text || ""}`;
  for (const rule of MAP_KEYWORD_RULES) {
    if (rule.patterns.some((re) => re.test(combined))) return rule.key;
  }
  return "common";
}

function extractCalloutTags(text, threadTitle = "") {
  const combined = `${threadTitle || ""} ${text || ""}`;
  const tags = [];
  for (const rule of CALLOUT_TAG_RULES) {
    if (rule.pattern.test(combined)) tags.push(rule.tag);
  }
  return tags.length ? tags : ["일반콜"];
}

function safeUrlHost(urlStr) {
  if (!urlStr) return null;
  try {
    return new URL(String(urlStr)).hostname;
  } catch {
    return null;
  }
}

function normalizeAttachments(attachmentsLike) {
  if (!attachmentsLike) return [];
  const items = typeof attachmentsLike.values === "function"
    ? [...attachmentsLike.values()]
    : Array.isArray(attachmentsLike) ? attachmentsLike : [];

  return items
    .filter(Boolean)
    .map((att) => {
      const contentType = String(att.contentType || att.content_type || "").toLowerCase();
      const filename = String(att.name || att.filename || "attachment").replace(/[^a-zA-Z0-9가-힣._-]/g, "_").slice(0, 120);
      const isImage = contentType.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(filename);
      return {
        attachment_id: String(att.id || ""),
        filename,
        content_type: contentType || (isImage ? "image/unknown" : "application/octet-stream"),
        is_image: isImage,
        width: Number.isFinite(Number(att.width)) ? Number(att.width) : null,
        height: Number.isFinite(Number(att.height)) ? Number(att.height) : null,
        size_bytes: Number.isFinite(Number(att.size)) ? Number(att.size) : null,
        url_host: safeUrlHost(att.url || att.proxyURL),
      };
    });
}

function normalizeMapMessage(msg, { channelId = "", channelName = "배그맵정보", threadTitle = null } = {}) {
  if (!msg || !msg.id) return null;
  const cleanText = stripMentionsAndPii(msg.content || "");
  const attachments = normalizeAttachments(msg.attachments);
  const lines = cleanText.split("\n").map((l) => l.trim()).filter(Boolean);

  // 본문도 없고 이미지 첨부도 없으면 시드 가치 없음
  if (!lines.length && !attachments.length) return null;

  const chId = String(msg.channelId || channelId || "unknown");
  const msgId = String(msg.id);
  const createdMs = typeof msg.createdTimestamp === "number"
    ? msg.createdTimestamp
    : (msg.createdAt ? Date.parse(msg.createdAt) : Date.now());
  const postedAt = Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : new Date().toISOString();

  const mapName = detectMapName(cleanText, threadTitle);
  const tags = extractCalloutTags(cleanText, threadTitle);
  const titleSource = lines[0] || threadTitle || (attachments[0] ? `이미지 콜아웃 (${attachments[0].filename})` : "맵 정보");
  const calloutTitle = titleSource.replace(/^#+\s*/, "").slice(0, 80);

  return {
    source_kind: "mri_map_channel",
    source_ref: `mri_map:${chId}:${msgId}`,
    channel_label: String(channelName || "배그맵정보").slice(0, 80),
    thread_title: threadTitle ? String(threadTitle).slice(0, 80) : null,
    map_name: mapName,
    callout_title: calloutTitle,
    raw_text: cleanText.slice(0, 1800),
    normalized_lines: lines.slice(0, 20),
    tags,
    attachments,
    image_count: attachments.filter((a) => a.is_image).length,
    pinned: Boolean(msg.pinned),
    posted_at: postedAt,
  };
}

function mergeMapSeedRecords(existingRecords, incomingRecords) {
  const byRef = new Map();
  for (const r of Array.isArray(existingRecords) ? existingRecords : []) {
    if (r && r.source_ref) byRef.set(r.source_ref, r);
  }
  for (const r of Array.isArray(incomingRecords) ? incomingRecords : []) {
    if (r && r.source_ref) byRef.set(r.source_ref, r);
  }
  return [...byRef.values()].sort((a, b) => String(b.posted_at || "").localeCompare(String(a.posted_at || "")));
}

function matchesMapInfoChannel(channel, { channelId, channelName }) {
  if (!channel) return false;
  if (channelId && String(channel.id) === String(channelId)) return true;
  const cname = String(channel.name || "").replace(/\s+/g, "");
  if (channelName && cname.includes(String(channelName).replace(/^#/, "").replace(/\s+/g, ""))) return true;
  return DEFAULT_CHANNEL_KEYWORDS.some((kw) => cname.includes(kw));
}

async function fetchChannelMessagesReadOnly(channel, maxMessages = DEFAULT_MAX_MESSAGES) {
  const collected = [];
  let before;
  while (collected.length < maxMessages) {
    const batchSize = Math.min(100, maxMessages - collected.length);
    const page = await channel.messages.fetch({ limit: batchSize, ...(before ? { before } : {}) });
    if (!page || !page.size) break;
    for (const m of page.values()) collected.push(m);
    before = page.last().id;
    if (page.size < batchSize) break;
  }
  return collected;
}

async function collectFromGuild(client, discord, opts) {
  const { ChannelType, PermissionFlagsBits: F } = discord;
  const guild = client.guilds.cache.get(opts.guildId) || await client.guilds.fetch(opts.guildId);
  if (!guild) throw new Error(`guild_not_found:${opts.guildId}`);

  const channels = [...(await guild.channels.fetch()).values()].filter(Boolean);
  const target = channels.find((c) =>
    [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(c.type)
    && matchesMapInfoChannel(c, opts)
  );
  if (!target) {
    throw new Error(`channel_not_found:#${opts.channelName}`);
  }

  const me = guild.members.me;
  if (me && typeof target.permissionsFor === "function") {
    const perms = target.permissionsFor(me);
    if (!perms || !perms.has([F.ViewChannel, F.ReadMessageHistory])) {
      throw new Error(`missing_read_permissions:${target.name}`);
    }
  }

  const records = [];
  if (typeof target.messages?.fetch === "function" && target.type !== ChannelType.GuildForum) {
    const msgs = await fetchChannelMessagesReadOnly(target, opts.max);
    for (const m of msgs) {
      const rec = normalizeMapMessage(m, { channelId: target.id, channelName: target.name });
      if (rec) records.push(rec);
    }
  }

  // 하위 활성/보관 스레드도 읽기 전용 수집
  if (target.threads) {
    const threadSets = [];
    try { threadSets.push(...(await target.threads.fetchActive()).threads.values()); } catch {}
    try { threadSets.push(...(await target.threads.fetchArchived({ limit: 50 })).threads.values()); } catch {}
    const seenThreads = new Set();
    for (const th of threadSets) {
      if (!th || seenThreads.has(th.id)) continue;
      seenThreads.add(th.id);
      const tMsgs = await fetchChannelMessagesReadOnly(th, Math.min(200, opts.max));
      for (const m of tMsgs) {
        const rec = normalizeMapMessage(m, { channelId: th.id, channelName: target.name, threadTitle: th.name });
        if (rec) records.push(rec);
      }
    }
  }

  return {
    guild_id: String(guild.id),
    channel_id: String(target.id),
    channel_name: String(target.name),
    records: mergeMapSeedRecords([], records),
  };
}

function printUsage(reason) {
  if (reason) console.log(`[backfill-map-info] ${reason}`);
  console.log([
    "",
    "MRI ACADEMY #배그맵정보 읽기 전용 백필 스크립트 (신규 봇 초대 불필요)",
    "──────────────────────────────────────────────────────────────────────",
    "• 기존 상주 MRI 유비서 봇 토큰(MessageContent 인텐트 포함)으로 읽기 전용 수집:",
    `  DISCORD_TOKEN=<봇토큰> node scripts/backfill-map-info.cjs --guild-id ${DEFAULT_MRI_GUILD_ID} --out data/map-info-seed.json`,
    "",
    "• 토큰 없이 로컬 JSON 픽스처로 파서·정규화 로직 테스트:",
    "  node scripts/backfill-map-info.cjs --fixture <sample.json> --dry-run",
    "",
    "• 옵션: --guild-id <id> | --channel-name <이름> | --channel-id <id> | --max <건수> | --out <파일> | --dry-run",
  ].join("\n"));
}

async function runCli(argv = process.argv.slice(2), env = process.env) {
  const args = parseCliArgs(argv);
  if (args.help) {
    printUsage();
    return { ok: true, mode: "help" };
  }

  // 오프라인 픽스처 파싱 모드
  if (args.fixture) {
    const raw = JSON.parse(fs.readFileSync(args.fixture, "utf8"));
    const items = Array.isArray(raw) ? raw : (Array.isArray(raw.messages) ? raw.messages : []);
    const incoming = items
      .map((m) => normalizeMapMessage(m, { channelId: m.channelId || "fixture", channelName: args.channelName, threadTitle: m.threadTitle || null }))
      .filter(Boolean);
    const existing = args.out && fs.existsSync(args.out)
      ? (JSON.parse(fs.readFileSync(args.out, "utf8")).records || [])
      : [];
    const merged = mergeMapSeedRecords(existing, incoming);
    const payload = {
      schema_version: 1,
      collected_at: new Date().toISOString(),
      source_mode: "fixture",
      guild_id: args.guildId,
      record_count: merged.length,
      records: merged,
    };
    if (args.out && !args.dryRun) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(payload, null, 2) + "\n", "utf8");
    }
    console.log(`[backfill-map-info] fixture 파싱 완료: ${merged.length}건 (dryRun=${args.dryRun})`);
    return { ok: true, mode: "fixture", count: merged.length, payload };
  }

  // 라이브 Discord API 읽기 전용 수집 모드
  const token = String(env.DISCORD_TOKEN || "").trim();
  if (!token) {
    printUsage("DISCORD_TOKEN 환경변수가 없어 안전하게 종료합니다 (토큰은 로그/커밋에 절대 저장하지 마세요).");
    return { ok: false, reason: "missing_discord_token" };
  }

  const discord = require("discord.js");
  const { Client, GatewayIntentBits } = discord;
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  try {
    await new Promise((resolve, reject) => {
      client.once("clientReady", resolve);
      client.once("error", reject);
      client.login(token).catch(reject);
    });

    const result = await collectFromGuild(client, discord, args);
    const existing = args.out && fs.existsSync(args.out)
      ? (JSON.parse(fs.readFileSync(args.out, "utf8")).records || [])
      : [];
    const merged = mergeMapSeedRecords(existing, result.records);
    const payload = {
      schema_version: 1,
      collected_at: new Date().toISOString(),
      source_mode: "discord_readonly",
      guild_id: result.guild_id,
      channel_id: result.channel_id,
      channel_name: result.channel_name,
      record_count: merged.length,
      records: merged,
    };

    if (args.out && !args.dryRun) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(payload, null, 2) + "\n", "utf8");
      console.log(`[backfill-map-info] 저장 완료: ${args.out} (총 ${merged.length}건 · 신규/갱신 ${result.records.length}건)`);
    } else {
      console.log(`[backfill-map-info] 수집 확인(dryRun=${args.dryRun}): 총 ${merged.length}건`);
    }
    return { ok: true, mode: "discord_readonly", count: merged.length, payload };
  } finally {
    try { client.destroy(); } catch {}
  }
}

if (require.main === module) {
  runCli().then((r) => {
    if (!r.ok && r.reason !== "missing_discord_token") process.exit(1);
  }).catch((e) => {
    console.error("[backfill-map-info] 실패:", e && e.message ? e.message : String(e));
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_MRI_GUILD_ID,
  DEFAULT_CHANNEL_KEYWORDS,
  parseCliArgs,
  stripMentionsAndPii,
  detectMapName,
  extractCalloutTags,
  normalizeAttachments,
  normalizeMapMessage,
  mergeMapSeedRecords,
  matchesMapInfoChannel,
  fetchChannelMessagesReadOnly,
  collectFromGuild,
  runCli,
};
