// 피드백 글(feedback 표) 지우기 — 그 수강생의 마지막 수업에서 1년이 지나면 지운다. 시험: scripts/ai-mask.test.cjs
//   env FEEDBACK_PURGE: 없음(기본) = 꺼짐 · 아무것도 읽지 않는다 / dryrun = 지울 건수만 로그에 / delete = 지운다. 그 밖의 값 = 꺼짐.
//   마지막 수업 = 개인 기록(lesson_sessions) · 반 출석(course_attendance) · 그 채널의 마지막 피드백 날짜 가운데 가장 늦은 날.
//   누구 채널인지 짝(feedback_channel_map · 확인됨)이 없는 글은 마지막 수업을 알 수 없어 지우지 않고 건수만 남긴다.
"use strict";
const PAGE = 1000, MAX_PER_RUN = 200;

const modeOf = (v) => (v === "delete" || v === "dryrun" ? v : "off");
const ymdOf = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || "")) ? String(v).slice(0, 10) : null);
// 한국 날짜로 꼭 1년 전(2/29 는 3/1 로 넘어간다 — 하루 늦게 지우는 쪽)
function cutoffOf(nowMs) {
  const d = new Date(nowMs + 9 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10);
}

// 지울 글 고르기(순수) — lastBy: Map<수강생 번호, 마지막 수업 날짜>
function pickPurge({ rows, channelStudent, lastBy, cutoff }) {
  const chLast = new Map();
  for (const r of rows) {
    const d = ymdOf(r.lesson_date) || ymdOf(r.created_at), k = String(r.src_channel);
    if (d && d > (chLast.get(k) || "")) chLast.set(k, d);
  }
  const due = [];
  let unknown = 0;
  for (const r of rows) {
    const k = String(r.src_channel), sid = channelStudent.get(k);
    if (!sid) { unknown++; continue; }
    const last = [chLast.get(k), lastBy.get(sid)].filter(Boolean).sort().pop();
    if (last && last < cutoff) due.push(r);
  }
  return { due, unknown };
}

function createFeedbackPurge({ sbSelect, sbDelete, deleteCard = async () => true, now = () => Date.now(), log = console }) {
  const all = async (table, q) => {
    const out = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await sbSelect(table, `${q}&order=id.asc&limit=${PAGE}&offset=${offset}`);
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  };
  async function run(rawMode) {
    const mode = modeOf(rawMode);
    if (mode === "off") return { mode, due: 0, deleted: 0, unknown: 0 };
    const cutoff = cutoffOf(now());
    const rows = await all("feedback", "select=id,src_channel,lesson_date,created_at,review_msg");
    const links = await sbSelect("feedback_channel_map", "select=src_channel,student_id&kind=eq.student&is_group=is.false&confirmed_at=not.is.null&student_id=not.is.null&limit=1000");
    const used = new Set(rows.map((r) => String(r.src_channel)));
    const channelStudent = new Map(links.filter((l) => used.has(String(l.src_channel))).map((l) => [String(l.src_channel), Number(l.student_id)]));
    const lastBy = new Map();
    const seen = (sid, d) => { const y = ymdOf(d); if (y && y > (lastBy.get(sid) || "")) lastBy.set(sid, y); };
    for (const sid of new Set(channelStudent.values())) {
      // 합쳐진 명부(merged_into)의 수업도 같은 사람의 수업이다
      const me = (await sbSelect("students", `select=id,merged_into&id=eq.${sid}&limit=1`))[0];
      const root = Number(me?.merged_into) || sid;
      const ids = [...new Set([sid, root, ...(await sbSelect("students", `select=id&merged_into=eq.${root}&limit=1000`)).map((s) => Number(s.id))])];
      for (const r of await sbSelect("lesson_sessions", `select=played_at&student_id=in.(${ids.join(",")})&order=played_at.desc&limit=1`)) seen(sid, r.played_at);
      const courses = await sbSelect("courses", `select=id&student_id=in.(${ids.join(",")})&limit=1000`);
      if (!courses.length) continue;
      for (const a of await all("course_attendance", `select=id,course_sessions(held_on)&course_id=in.(${courses.map((c) => c.id).join(",")})&status=neq.cancelled`)) seen(sid, a.course_sessions?.held_on);
    }
    const { due, unknown } = pickPurge({ rows, channelStudent, lastBy, cutoff });
    let deleted = 0, failed = 0;
    if (mode === "delete") for (const r of due.slice(0, MAX_PER_RUN)) {
      // 검수 채널에 봇이 올린 카드에도 같은 글이 있다 — 카드를 먼저 지우고, 못 지우면 행을 남겨 다음 날 다시 한다
      if (r.review_msg && !(await deleteCard(String(r.review_msg)))) { failed++; continue; }
      await sbDelete("feedback", `id=eq.${Number(r.id)}`);
      deleted++;
    }
    log.log(`[feedback-purge] ${mode} · 기준 ${cutoff} 전 · 전체 ${rows.length} · 지울 것 ${due.length} · 지움 ${deleted} · 카드 못 지움 ${failed} · 누구 채널인지 몰라 남김 ${unknown}`);
    return { mode, due: due.length, deleted, failed, unknown };
  }
  return { run };
}

module.exports = { createFeedbackPurge, pickPurge, cutoffOf, modeOf };
