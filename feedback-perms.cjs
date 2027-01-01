"use strict";
// 레슨 피드백 서버에서 봇이 다른 사람 글을 지울 수 있는지(「메시지 관리」)를 켜질 때 로그에 한 줄씩 적는다.
//   읽기만 한다 — 글을 지우거나 쓰지 않고, DB 에도 남기지 않는다. 서버 이름 · 채널 이름 · 사람은 적지 않는다(서버는 번호 끝 네 자리).
//   대상 서버와 채널 = 짝 표(feedback_channel_map). 채널 수는 서버 전체가 아니라 짝 표에 있는 채널만 센다(복기 원래 글이 있는 곳).
function createPermReport({ sbSelect, getClient, log = console }) {
  async function lineOf(client, gid, channelIds) {
    const head = `[fbperm] 서버 …${gid.slice(-4)}`;
    if (!client.guilds.cache.has(gid)) return `${head} 봇이 들어가 있지 않음`;
    try {
      const guild = client.guilds.cache.get(gid);
      const me = await guild.members.fetchMe();
      if (!me.permissions.has("ManageMessages")) return `${head} 메시지 관리 없음`;
      const all = await guild.channels.fetch();
      let blocked = 0;
      for (const id of channelIds) {
        const ch = all.get(id);
        if (!ch) continue;                                   // 지워진 채널
        const p = ch.permissionsFor(me);
        if (!p?.has("ViewChannel") || !p.has("ManageMessages")) blocked++;
      }
      return `${head} 메시지 관리 있음${blocked ? ` · 막아 둔 채널 ${blocked}` : ""}`;
    } catch (e) { return `${head} 메시지 관리 확인 못 함(${e?.code || e?.status || "err"})`; }
  }
  async function run() {
    const client = getClient();
    if (!client) return [];
    const byGuild = new Map();
    for (const r of await sbSelect("feedback_channel_map", "select=src_guild,src_channel")) {
      const g = String(r.src_guild);
      if (!byGuild.has(g)) byGuild.set(g, new Set());
      byGuild.get(g).add(String(r.src_channel));
    }
    const lines = [];
    for (const [g, chs] of byGuild) { const line = await lineOf(client, g, chs); lines.push(line); log.log(line); }
    return lines;
  }
  return { run };
}
module.exports = { createPermReport };
