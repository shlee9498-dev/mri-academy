// 피드백 월 — 트레이너 피드백 글을 사이트용으로 다듬는다(server.js 수집기가 부른다). 시험: scripts/ai-mask.test.cjs
//   보내기 전에 수강생 이름 · 닉네임 · 연락처를 가린다(ai-mask.cjs). 가리지 못했거나 AI 를 원하지 않은 분의 글이면
//   AI 를 부르지 않고 이름만 가린 글을 그대로 돌려준다 — 검수 채널에서 사람이 읽고 정한다.
"use strict";
const aiMask = require("./ai-mask.cjs");

// 사이트 공개 — 수강생에게 공개 동의를 받는 자리가 생기기 전에는 닫아 둔다(2026-12-31). 닫혀 있으면 ✅ 를 눌러도 공개되지 않고,
//   공개 목록(/api/feedback-public)도 빈 목록이다. 동의 자리가 생기면 이 값을 true 로 바꾼다.
const PUBLISH_OPEN = false;

const SYSTEM = `너는 배그 코칭학원의 강의 피드백을 '공개 홍보용'으로 다듬는 편집기다. 규칙:
- 오탈자·띄어쓰기·줄바꿈을 자연스럽게 교정한다.
- [[이름1]], [[연락처1]] 같은 표시는 글자 그대로 둔다. 풀어 쓰거나 바꾸거나 새로 만들지 않는다.
- 그래도 남아 있는 학생의 실명/닉네임/계정/디스코드 등 개인 식별정보는 모두 "수강생"으로 바꾼다.
- 특정인을 깎아내리거나 창피를 줄 수 있는 표현은 중립적·긍정적으로 순화한다(예: "X 못함" → "X를 더 다듬는 중").
- 내용과 의미는 보존한다. 게임 용어(포탑·연막·1선 등)는 그대로 둔다.
- 새로운 정보를 지어내지 않는다.
- 출력은 다듬은 본문 텍스트만. 머리말·설명·따옴표 없이.`;

/** @returns (raw, { channelName, channelId }) → { body, byAi, reason? } | null(저장하지 않는다) */
function createFeedbackCleaner({ sbSelect, key, fetchFn = (...a) => fetch(...a), log = console }) {
  return async function cleanFeedback(raw, { channelName = "", channelId = "" } = {}) {
    if (!key) return null;
    let plan;
    try {
      const [guard, link] = await Promise.all([
        aiMask.loadGuard(sbSelect),
        sbSelect("feedback_channel_map", `select=student_id&src_channel=eq.${encodeURIComponent(channelId)}&kind=eq.student&is_group=is.false&confirmed_at=not.is.null&limit=1`),
      ]);
      plan = aiMask.planFeedback(raw, { guard, channelName, channelStudentId: link?.[0]?.student_id });
    } catch (e) { log.error("fb_mask_unready", e?.message); return null; }      // 명단 · 거부 목록을 못 읽음 — 부르지 않는다
    if (!plan.ai) {
      log.log(`[fb] AI 없이 검수로 넘김 reason=${plan.reason}`);
      return plan.body ? { body: plan.body, byAi: false, reason: plan.reason } : null;
    }
    try {
      const r = await fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001", max_tokens: 800, system: SYSTEM,
          messages: [{ role: "user", content: plan.text }],
        }),
      });
      const data = await r.json();
      if (!r.ok) { log.error("fb_clean_error", r.status, data?.error?.type); return null; }
      const out = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!out) return null;
      const body = aiMask.forPublic(out, plan.map);
      if (!body) log.error("fb_clean_mark_broken");                               // 표시가 깨진 답은 쓰지 않는다
      return body ? { body, byAi: true } : null;
    } catch (e) { log.error("fb_clean_exc", e?.message); return null; }
  };
}

module.exports = { createFeedbackCleaner, SYSTEM, PUBLISH_OPEN };
