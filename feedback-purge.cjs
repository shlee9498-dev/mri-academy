// 피드백 글(feedback 표) 지우기 — 글을 적은 날에서 1년이 지나면 지운다(오너 12/31). 시험: scripts/ai-mask.test.cjs
//   env FEEDBACK_PURGE: 없음(기본) = 꺼짐 · 아무것도 읽지 않는다 / dryrun = 지울 건수만 로그에 / delete = 지운다. 그 밖의 값 = 꺼짐.
//   수강생 앱의 수업 복기(lesson_reviews · review_feedback)는 건드리지 않는다 — 수강생이 다시 보는 자기 수업 기록이다.
"use strict";
const MAX_PER_RUN = 200;

const modeOf = (v) => (v === "delete" || v === "dryrun" ? v : "off");
// 한국 날짜로 꼭 1년 전 그날 0시 — 이보다 먼저 적은 글이 대상이다(2/29 는 3/1 로 넘어간다)
function cutoffOf(nowMs) {
  const d = new Date(nowMs + 9 * 3600_000);
  return new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate()) - 9 * 3600_000).toISOString();
}

function createFeedbackPurge({ sbSelect, sbDelete, deleteCard = async () => true, now = () => Date.now(), log = console }) {
  async function run(rawMode) {
    const mode = modeOf(rawMode);
    if (mode === "off") return { mode, due: 0, deleted: 0, failed: 0 };
    const cutoff = cutoffOf(now());
    const due = await sbSelect("feedback", `select=id,review_msg&created_at=lt.${encodeURIComponent(cutoff)}&order=id.asc&limit=${MAX_PER_RUN}`);
    let deleted = 0, failed = 0;
    if (mode === "delete") for (const r of due) {
      // 검수 채널에 봇이 올린 카드에도 같은 글이 있다 — 카드를 먼저 지우고, 못 지우면 행을 남겨 다음 날 다시 한다
      if (r.review_msg && !(await deleteCard(String(r.review_msg)))) { failed++; continue; }
      await sbDelete("feedback", `id=eq.${Number(r.id)}&created_at=lt.${encodeURIComponent(cutoff)}`);
      deleted++;
    }
    log.log(`[feedback-purge] ${mode} · 기준 ${cutoff} 전 · 지울 것 ${due.length}${due.length === MAX_PER_RUN ? "+" : ""} · 지움 ${deleted} · 카드 못 지움 ${failed}`);
    return { mode, due: due.length, deleted, failed };
  }
  return { run };
}

module.exports = { createFeedbackPurge, cutoffOf, modeOf };
