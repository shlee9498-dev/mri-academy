"use strict";
const { openStaff, LESSON_KINDS, isLessonKind } = require("./closed-trainers.cjs");
// ═══════════════ 담당이 빈 입금 → 원장이 버튼으로 고르기 (계약 trainer-portal-api §9.90) ═══════════════
// 포인트는 승인 때 바로 들어가고(§18d), 트레이너만 빈 채로 남는다. 원장 DM 버튼으로 채운다.
//   · 원장만 누른다 · 두 번 눌러도 한 번 · 이미 트레이너가 있는 기록은 바꾸지 않는다(빈 칸일 때만 조건부로 쓴다)
//   · 버튼 id 에 신청 번호와 트레이너 번호가 들어 있어 서버가 다시 켜져도 예전 DM 버튼이 그대로 된다
//   · DM 이 실패하면 다음 점검(10분)에 다시 보낸다. 보냈는데 아직 안 고른 것은 하루 한 번 다시 보낸다 — 새 화면 없이 원장이 놓치지 않는 길
// ⚠️ 새 표 · 새 칸 없음. 보낸 시각은 ops_state 'trainer_pick:sent' { "<신청 번호>": ISO } 하나.
// ⚠️ 로그에는 번호만. 이름 · 금액은 적지 않는다.
const OPS_KEY = "trainer_pick:sent";
const AGAIN_MS = 24 * 3600_000;
const MAX_PER_TICK = 5;
const BUTTON_RE = /^trpick:(\d+):(\d+)$/;

function pickText(q, again) {
  const what = [q.kind === "판수" && q.games ? `${q.games}P` : q.kind, q.paid_on].filter(Boolean).join(" · ");
  return [
    `🙋 담당을 골라 주세요${again ? " (아직 비어 있어요)" : ""}`,
    `결제 신청 #${q.id} · ${q.student_name || "이름 없음"}${q.student_id ? ` #${q.student_id}` : ""} · ${what}`,
    "포인트는 이미 들어갔어요. 담당을 고르면 그 트레이너 수업을 예약할 수 있어요.",
  ].join("\n");
}
function pickButtons(reqId, staff) {
  const btns = staff.map((s) => ({ type: 2, style: s.role === "owner" ? 1 : 2, label: `${s.name}${s.role === "owner" ? " 원장" : ""}`.slice(0, 80), custom_id: `trpick:${reqId}:${s.id}` }));
  const rows = [];
  for (let i = 0; i < btns.length && rows.length < 5; i += 5) rows.push({ type: 1, components: btns.slice(i, i + 5) });
  return rows;
}

// deps: sbSelect · sbPatch · notifyOwner(text, { components }) → bool · stateGet · stateSet(실패하면 던지는 짝) · onAssigned?({ studentId, trainerId }) · now · log
function createTrainerPick(deps) {
  const { sbSelect, sbPatch, notifyOwner, stateGet, stateSet } = deps;
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const COLS = "id,status,student_id,student_name,kind,games,paid_on,trainer_id,lesson_enrollment_id";

  // 고를 수 있는 사람 — 지금 일하는 트레이너와 원장. 새로 받지 않는 사람은 뺀다.
  async function choices() {
    const rows = await sbSelect("staff", "select=id,name,role,active&role=in.(owner,trainer)&active=eq.true&order=id.asc");
    return openStaff(rows.filter((s) => s.active !== false && s.name));
  }
  const requestOf = async (id) => (await sbSelect("payment_requests", `select=${COLS}&id=eq.${Number(id)}&limit=1`))[0] || null;
  const enrollOf = async (id) => (id ? (await sbSelect("lesson_enrollments", `select=id,trainer_id,student_id,status&id=eq.${Number(id)}&limit=1`))[0] || null : null);
  const staffName = async (id) => (await sbSelect("staff", `select=name&id=eq.${Number(id)}&limit=1`))[0]?.name || `#${id}`;
  const waiting = () => sbSelect("payment_requests",
    `select=${COLS}&status=eq.approved&trainer_id=is.null&lesson_enrollment_id=not.is.null&kind=in.(${LESSON_KINDS.map(encodeURIComponent).join(",")})&order=id.asc&limit=50`);

  let running = null;
  // 담당이 빈 승인 건을 모두 훑는다 — 안 보낸 것(실패 포함)은 지금 · 보낸 것은 하루 뒤 다시
  function tick() {
    if (!running) running = sweep().finally(() => { running = null; });
    return running;
  }
  async function sweep() {
    const rows = await waiting();
    if (!rows.length) return { waiting: 0, sent: 0 };
    const state = (await stateGet(OPS_KEY)) || {};
    // 다 고른 신청의 자국은 지운다(계속 쌓이지 않게)
    let sent = Object.fromEntries(Object.entries(state).filter(([id]) => rows.some((r) => String(r.id) === id)));
    let staff = null, n = 0, failed = 0;
    for (const q of rows) {
      if (n + failed >= MAX_PER_TICK) break;
      const last = Date.parse(sent[q.id] || "");
      if (Number.isFinite(last) && now() - last < AGAIN_MS) continue;
      const en = await enrollOf(q.lesson_enrollment_id);
      if (!en || en.status === "cancelled" || en.trainer_id != null) continue;   // 이미 정해졌거나 없어진 등록은 묻지 않는다
      staff = staff || await choices();
      if (!staff.length) { log.warn("[trainer-pick] 고를 트레이너가 없음"); break; }
      // 먼저 적고 보낸다 — 적기가 안 되면 보내지 않는다(10분마다 같은 DM 이 가는 것을 막는다). 보내기가 안 되면 자국을 되돌려 다음 점검에 다시 보낸다.
      const before = sent;
      sent = { ...sent, [q.id]: new Date(now()).toISOString() };
      await stateSet(OPS_KEY, sent);
      let ok = false;
      try { ok = !!(await notifyOwner(pickText(q, Number.isFinite(last)), { components: pickButtons(q.id, staff) })); } catch (_) { ok = false; }
      if (ok) n++; else { failed++; sent = before; await stateSet(OPS_KEY, sent); }
      log.log(`[trainer-pick] payreq#${q.id} dm=${ok ? "sent" : "failed"}`);
    }
    return { waiting: rows.length, sent: n, failed };
  }

  // 버튼 — { customId, userId, ownerId } → { content, components: [] } | { ephemeral } | null(내 버튼 아님)
  async function onButton({ customId, userId, ownerId }) {
    const m = BUTTON_RE.exec(String(customId || ""));
    if (!m) return null;
    if (!ownerId || String(userId) !== String(ownerId)) return { ephemeral: "원장만 누를 수 있어요" };
    const reqId = Number(m[1]), staffId = Number(m[2]);
    const [q, staff] = [await requestOf(reqId), await choices()];
    if (!q || q.status !== "approved" || !isLessonKind(q.kind)) return { content: `결제 신청 #${reqId} 은 지금 승인 상태가 아니라 담당을 넣지 않았어요`, components: [] };
    const en = await enrollOf(q.lesson_enrollment_id);
    if (!en || en.status === "cancelled") return { content: `결제 신청 #${reqId} 의 등록 줄이 없어서 담당을 넣지 않았어요`, components: [] };
    // 등록 줄이 기준이다 — 앞서 반쯤 끝난 누름(등록만 채워짐)도 여기서 이어서 맞춘다
    let tid = en.trainer_id;
    if (tid == null) {
      const pick = staff.find((s) => Number(s.id) === staffId);
      if (!pick) return { ephemeral: "지금은 고를 수 없는 트레이너예요" };
      const got = await sbPatch("lesson_enrollments", `id=eq.${en.id}&trainer_id=is.null`, { trainer_id: staffId });
      tid = Array.isArray(got) && got.length ? staffId : (await enrollOf(en.id))?.trainer_id;   // 동시에 눌렀으면 먼저 들어간 쪽
      if (tid == null) return { ephemeral: "담당을 넣지 못했어요 · 잠시 뒤 다시 눌러 주세요" };
    }
    const name = await staffName(tid);
    if (q.trainer_id == null) await sbPatch("payment_requests", `id=eq.${reqId}&trainer_id=is.null`, { trainer_id: tid, trainer_name: name });
    // 명부 담당은 비어 있을 때만 채운다 — 이미 있으면 그대로 둔다
    await sbPatch("students", `id=eq.${Number(en.student_id)}&trainer_id=is.null`, { trainer_id: tid });
    const mine = en.trainer_id == null && Number(tid) === staffId;
    if (mine) {
      log.log(`[trainer-pick] payreq#${reqId} enroll#${en.id} staff#${tid}`);
      if (deps.onAssigned) { try { await deps.onAssigned({ studentId: Number(en.student_id), trainerId: Number(tid) }); } catch (_) {} }
    }
    return { content: mine ? `✅ 담당을 ${name}(으)로 넣었어요` : `이미 ${name}(으)로 정해져 있어요`, components: [], applied: mine, trainerId: Number(tid) };
  }

  return { tick, onButton, choices, waiting };
}

module.exports = { OPS_KEY, AGAIN_MS, MAX_PER_TICK, BUTTON_RE, pickText, pickButtons, createTrainerPick };
