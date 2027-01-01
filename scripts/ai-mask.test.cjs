// node --test scripts/ai-mask.test.cjs — 바깥 AI 로 보내기 전 이름 가리기 · 거부 목록 · 피드백 1년 지우기. 이름 · 번호는 모두 지어낸 것이다
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const M = require("../ai-mask.cjs");
const { createFeedbackCleaner } = require("../feedback-clean.cjs");
const { createFeedbackPurge, cutoffOf, modeOf } = require("../feedback-purge.cjs");
const { makeAiParse } = require("../trainer-bot.cjs");

const STUDENTS = [
  { id: 901, name: "가나다", discord_nick: "GmI_모래성", pubg_name: "Fake_Ace01" },
  { id: 902, name: "라마바", discord_nick: "종이배", pubg_name: "Zed" },
  { id: 903, name: "솔", discord_nick: null, pubg_name: "PaperBoat" },
];
const ALIASES = [{ id: 1, student_id: 902, alias: "돛단배" }];
const quiet = { log() {}, warn() {}, error() {} };
// 표 흉내 — fail 에 든 표는 읽기에 실패한다
function db({ optout, link = [], fail = [], students = STUDENTS } = {}) {
  return async (table) => {
    if (fail.includes(table)) throw new Error("down");
    if (table === "students") return students;
    if (table === "student_aliases") return ALIASES;
    if (table === "ops_state") return optout === undefined ? [] : [{ value: optout }];
    if (table === "feedback_channel_map") return link;
    throw new Error("table " + table);
  };
}
// AI 흉내 — 받은 글을 남기고 answer 로 답한다
function ai(answer) {
  const sent = [];
  const fetchFn = async (_u, o) => { const b = JSON.parse(o.body); sent.push(b.messages[0].content); return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: answer(b.messages[0].content) }] }) }; };
  return { sent, fetchFn };
}
const guardOf = (optout = []) => ({ roster: M.rosterOf(STUDENTS, ALIASES), optout: new Set(optout) });

test("가리기 — 이름 · 닉 · 별칭 · 태그 뗀 닉 · 연락처가 하나도 안 남고 그대로 되돌아온다", () => {
  const src = "가나다 모래성 fake_ace01 돛단배 ZED 솔님 PaperBoat 010-1234-5678 +82 10-1234-5678 a.b@example.com <@123456789012345678> https://example.com/x 카톡 abcd12 @someone 110-123-456789 새이름님 new_handle9";
  const m = M.mask(src, { roster: guardOf().roster, given: "all" });
  assert.equal(m.ok, true);
  for (const w of ["가나다", "모래성", "ace01", "돛단배", "ZED", "솔님", "Paper", "1234", "example", "abcd12", "someone", "새이름", "new_handle"]) assert.ok(!m.text.toLowerCase().includes(w.toLowerCase()), `${w} 가 남았다: ${m.text}`);
  assert.equal(M.restore(m.text, m.map), src);
  assert.deepEqual([...m.ids].sort(), [901, 902, 903]);
});
test("가리기 — 게임 말 · 날짜 · 부르는 말은 그대로 둔다", () => {
  const src = "2026-12-30 코치님 말씀대로 M416 Mini14 UMP45 들고 1선에서 연막 3개. 날씨 맵은 피하고 Zedd 솔직하게 수강생님";
  const m = M.mask(src, { roster: guardOf().roster, given: "all" });
  assert.equal(m.text, src);
});
test("가리기 — 명단이 없거나 글에 우리 표시가 있으면 못 가린 것으로 본다", () => {
  assert.equal(M.mask("안녕", { roster: [] }).ok, false);
  assert.equal(M.mask("[[이름1]] 안녕", { roster: guardOf().roster }).ok, false);
});
test("되돌리기 — 모르는 표시 · 깨진 표시가 있으면 쓰지 않는다", () => {
  const m = M.mask("종이배 잘했어요", { roster: guardOf().roster });
  assert.equal(M.restore("[[이름1]] 굿", m.map), "종이배 굿");
  for (const bad of ["[[이름2]] 굿", "[이름1] 굿", "[[이름1] 굿", "이름1 굿"]) assert.equal(M.restore(bad, m.map), null, bad);
});
test("명단 읽기 — 표 하나라도 못 읽거나 비었거나 거부 목록 모양이 틀리면 던진다", async () => {
  for (const t of ["students", "student_aliases", "ops_state"]) await assert.rejects(M.loadGuard(db({ fail: [t] })), t);
  await assert.rejects(M.loadGuard(db({ students: [] })));
  for (const bad of [{}, { studentIds: "901" }, { studentIds: ["가나다"] }]) await assert.rejects(M.loadGuard(db({ optout: bad })));
  assert.deepEqual([...(await M.loadGuard(db({ optout: { studentIds: [901, "902"] } }))).optout], [901, 902]);
  assert.equal((await M.loadGuard(db())).optout.size, 0);
});

const RAW = "나다가 연막을 잘 썼고 종이배는 뒤에서 봐줬어요 010-1234-5678";
test("피드백 — AI 로 간 글에 이름이 없고, 사이트에 올릴 글에도 이름이 돌아오지 않는다", async () => {
  const a = ai((t) => t);
  const r = await createFeedbackCleaner({ sbSelect: db(), key: "k", fetchFn: a.fetchFn, log: quiet })(RAW, { channelName: "모래성", channelId: "1" });
  assert.equal(a.sent.length, 1);
  assert.ok(!/나다|종이배|1234/.test(a.sent[0]), a.sent[0]);
  assert.deepEqual(r, { body: "수강생이 연막을 잘 썼고 수강생은 뒤에서 봐줬어요 (연락처)", byAi: true });
});
test("피드백 — 명단에 없는 채널 이름도 가린다 · 답의 표시가 깨지면 버린다", async () => {
  const a = ai((t) => t);
  await createFeedbackCleaner({ sbSelect: db(), key: "k", fetchFn: a.fetchFn, log: quiet })("바람개비 자리 잡기가 좋아졌어요", { channelName: "바람개비", channelId: "1" });
  assert.ok(!a.sent[0].includes("바람개비"));
  const b = ai(() => "[[이름9]] 좋아졌어요");
  assert.equal(await createFeedbackCleaner({ sbSelect: db(), key: "k", fetchFn: b.fetchFn, log: quiet })(RAW, { channelName: "모래성" }), null);
});
test("피드백 — 거부한 분 · 누구인지 모르는 채널 · 못 읽은 명단이면 AI 를 부르지 않는다", async () => {
  const go = async (o, ctx, raw = RAW) => { const a = ai((t) => t); const r = await createFeedbackCleaner({ sbSelect: db(o), key: "k", fetchFn: a.fetchFn, log: quiet })(raw, ctx); assert.equal(a.sent.length, 0); return r; };
  const own = await go({ optout: { studentIds: [901] } }, { channelName: "모래성" });
  assert.equal(own.byAi, false); assert.equal(own.reason, "optout"); assert.ok(!/나다|종이배|1234/.test(own.body));
  assert.equal((await go({ optout: { studentIds: [901] }, link: [{ student_id: 901 }] }, { channelName: "바뀐이름", channelId: "7" })).reason, "optout");
  assert.equal((await go({ optout: { studentIds: [902] } }, { channelName: "모래성" })).reason, "optout", "글 속에 거부한 분이 나와도 보내지 않는다");
  assert.equal((await go({ optout: { studentIds: [903] } }, { channelName: "바람개비" }, "자리 잡기가 좋아졌어요")).reason, "owner_unknown");
  assert.equal((await go({}, { channelName: "000" }, "자리 잡기가 좋아졌어요")).reason, "name_unknown");
  for (const t of ["students", "student_aliases", "ops_state", "feedback_channel_map"]) assert.equal(await go({ fail: [t] }, { channelName: "모래성" }), null, t);
});

const NOW = Date.parse("2026-10-14T06:00:00Z");
const parse = (o, a) => makeAiParse({ key: "k", fetchFn: a.fetchFn, loadGuard: () => M.loadGuard(db(o)) });
test("예약 한 줄 — 이름을 가려 보내고 답에서 되돌린다", async () => {
  const a = ai(() => "10/16 21:00 [[이름1]] 120분");
  assert.equal(await parse({}, a)("담주 금욜 밤 9시쯤 나다이 두시간", NOW), "10/16 21:00 나다 120분");
  assert.ok(!a.sent[0].includes("나다"), a.sent[0]);
});
test("예약 한 줄 — 명단에 없는 이름 · 거부한 분 · 못 읽은 명단이면 부르지 않는다", async () => {
  const none = async (o, line) => { const a = ai(() => "10/16 21:00 x 120분"); assert.equal(await parse(o, a)(line, NOW), null); assert.equal(a.sent.length, 0, line); };
  await none({}, "금욜 9시쯤 바람개비 두시간");
  await none({}, "금욜 9시쯤 종이배랑 바람 두시간");
  await none({ optout: { studentIds: [902] } }, "금욜 9시쯤 종이배 두시간");
  await none({ fail: ["ops_state"] }, "금욜 9시쯤 종이배 두시간");
  assert.equal(makeAiParse({ key: "k" }), null, "명단을 읽을 길이 없으면 AI 를 켜지 않는다");
});

// ── 1년 지우기 ──
function purgeDb(rows) {
  const deleted = [], reads = [];
  return { deleted, reads, sbSelect: async (t, q) => { reads.push(t); const cut = decodeURIComponent(/created_at=lt\.([^&]+)/.exec(q)[1]); return rows.filter((r) => r.created_at < cut); },
    sbDelete: async (t, f) => { deleted.push(`${t}?${f.split("&")[0]}`); } };
}
const ROWS = [
  { id: 1, created_at: "2025-12-29T14:59:00.000Z", review_msg: "501" },      // 한국 12/29 23:59
  { id: 2, created_at: "2025-12-29T15:01:00.000Z", review_msg: null },       // 한국 12/30 00:01
  { id: 3, created_at: "2026-06-23T00:00:00.000Z", review_msg: null },
];
const at = (d) => () => Date.parse(`${d}T03:00:00Z`);
test("1년 지우기 — 켜지 않으면 읽지도 지우지도 않는다 · dryrun 은 세기만", async () => {
  assert.deepEqual([undefined, "", "1", "DELETE", "dryrun", "delete"].map(modeOf), ["off", "off", "off", "off", "dryrun", "delete"]);
  const d = purgeDb(ROWS), run = createFeedbackPurge({ ...d, now: at("2027-06-01"), log: quiet }).run;
  await run(undefined); assert.deepEqual(d.reads, []);
  assert.equal((await run("dryrun")).due, 2); assert.deepEqual(d.deleted, []);
});
test("1년 지우기 — 적은 날(한국)에서 1년이 지난 글만 지운다", async () => {
  assert.equal(cutoffOf(Date.parse("2026-12-30T15:30:00Z")), "2025-12-30T15:00:00.000Z", "한국 날짜로 센다");
  const go = async (day, card) => { const d = purgeDb(ROWS); await createFeedbackPurge({ ...d, now: at(day), log: quiet, ...(card ? { deleteCard: card } : {}) }).run("delete"); return d.deleted; };
  assert.deepEqual(await go("2026-12-29"), [], "꼭 1년 되는 날은 아직");
  assert.deepEqual(await go("2026-12-30"), ["feedback?id=eq.1"]);
  assert.deepEqual(await go("2026-12-31"), ["feedback?id=eq.1", "feedback?id=eq.2"]);
  assert.deepEqual(await go("2026-12-31", async () => false), ["feedback?id=eq.2"], "카드를 못 지우면 그 글은 남겨 다음 날 다시");
});

test("공개 — 동의받는 자리가 생기기 전에는 ✅ 를 눌러도 공개하지 않고 공개 목록도 비어 있다", () => {
  assert.equal(require("../feedback-clean.cjs").PUBLISH_OPEN, false);
  const s = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(s.split("published: true").length, 2, "공개로 바꾸는 곳은 한 군데");
  const lock = s.indexOf('emoji === "✅" && !FB_PUBLISH_OPEN');
  assert.ok(lock > 0 && lock < s.indexOf("published: true"));
  assert.match(s, /app\.get\("\/api\/feedback-public"[^\n]*\n  try \{\n    if \(!FB_PUBLISH_OPEN \|\|/);
});

test("서버 — /api/chat 은 닫혔고 피드백 글은 가리는 길로만 나간다 · 지우기는 env 가 있을 때만", () => {
  const s = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(s, /app\.post\("\/api\/chat", \(_req, res\) => res\.status\(410\)/);
  const anthropicHost = ["api", "anthropic", "com"].join(".");
  assert.ok(!s.includes(anthropicHost), "server.js 가 직접 AI 를 부르지 않는다");
  assert.match(s, /if \(process\.env\.FEEDBACK_PURGE && botClient\) await maybeRunDaily\("feedbackPurge"/);
});

test("권한 기록 — 서버마다 「메시지 관리」 유무와 막아 둔 채널 수만 적고, 이름은 적지 않으며 쓰거나 지우지 않는다", async () => {
  const { createPermReport } = require("../feedback-perms.cjs");
  const perm = (...on) => ({ has: (k) => on.includes(k) });
  const ch = (...on) => ({ name: "가짜 채널", permissionsFor: () => perm(...on) });
  const guild = (mine, chans, fail) => ({
    name: "가짜 서버",
    members: { fetchMe: async () => { if (fail) throw Object.assign(new Error("x"), { code: 50001 }); return { permissions: perm(...mine) }; } },
    channels: { fetch: async () => new Map(Object.entries(chans)) },
  });
  const guilds = new Map([
    ["100001", guild(["ManageMessages"], { 1: ch("ViewChannel", "ManageMessages"), 2: ch("ViewChannel"), 3: ch("ManageMessages"), 9: ch() })],
    ["100002", guild(["ViewChannel"], {})],
    ["100003", guild(["ManageMessages"], { 5: ch("ViewChannel", "ManageMessages") })],
    ["100005", guild([], {}, true)],
  ]);
  const rows = [["100001", 1], ["100001", 2], ["100001", 3], ["100001", 4], ["100002", 6], ["100003", 5], ["100004", 7], ["100005", 8]]
    .map(([src_guild, src_channel]) => ({ src_guild, src_channel: String(src_channel) }));
  const out = [];
  await createPermReport({ sbSelect: async () => rows, getClient: () => ({ guilds: { cache: guilds } }), log: { log: (s) => out.push(s) } }).run();
  assert.deepEqual(out, [
    "[fbperm] 서버 …0001 메시지 관리 있음 · 막아 둔 채널 2",   // 9 는 짝 표 밖 · 4 는 지워진 채널
    "[fbperm] 서버 …0002 메시지 관리 없음",
    "[fbperm] 서버 …0003 메시지 관리 있음",
    "[fbperm] 서버 …0004 봇이 들어가 있지 않음",
    "[fbperm] 서버 …0005 메시지 관리 확인 못 함(50001)",
  ]);
  assert.doesNotMatch(out.join(), /가짜/);
  const src = fs.readFileSync(path.join(__dirname, "..", "feedback-perms.cjs"), "utf8");
  assert.doesNotMatch(src, /\.delete\(|\.send\(|sbInsert|sbPatch|sbDelete/);
});
