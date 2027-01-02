"use strict";
const { ensureStudentActiveOnPayment, isEligibleKind } = require("./student-reactivate.cjs");
const { loadTrace, settleTrainer } = require("./lesson-intake.cjs");
const { isClosedId, isClosedUtm, isLessonKind, clearedTrainer, UNASSIGNED_NAME } = require("./closed-trainers.cjs");
const { dayUnknown, dayOf, fixPaidOn, ruleText, payDayOf, needDay } = require("./payreq-paid-on.cjs");
const { passOfRequest } = require("./course-hours.cjs");
const { retryRow } = require("./pass-payment.cjs");
const { NEW_RULES_FROM } = require("./lesson-rules.js");
const { HELD_BY, isFree } = require("./level-test-intake.cjs");
const { LESSON_STOP_MS } = require("./course-hours.cjs");
// ═══════════════ 입금 알림 → 열린 신청 짝 찾기 · 오너 DM (계약 §9.45 · docs/bank-alerts.md §9 · 지휘 10/28) ═══════════════
// 통장 알림(bank_alerts 한 줄)이 「입금 · 금액 읽음」이면 열린 신청 셋 중에서 짝 후보를 찾아 오너에게 DM 한 통을 보낸다.
// ⚠️ payments 행 · 결제 신청 승인은 서버가 혼자 만들지 않는다(통장 1줄 = payments 1행은 지금처럼 회계 대조 · 오너가 지킨다).
//    예외 하나(계약 §9.45.6 · 오너 OK 2026-11-14 「자동으로 바꾸기」): 입금자명 끝 신청 번호 + 이름이 상담 신청과 맞고(점수 3)
//    금액이 레벨 테스트비 20,000원이면 그 상담의 paid_status 를 paid · intake_state 를 confirmed 로 바꾸고 DM 에 적는다.
//    그 밖(이름만 맞음 · 다른 금액 · 결제 신청 · 레벨 테스트 신청 표)은 지금처럼 후보만 알린다.
// 짝 규칙: 금액 같음 + 이름 비슷 + 입금 시각 기준 48시간 안에 만든 신청.
//   ① 결제 신청 payment_requests(status pending · amount)
//   ② 레벨 테스트 신청 intake_applications(status booked · tested · 입금 확인 전 · 금액 = 레벨 테스트비)
//   ③ 상담 consults(paid_status unpaid · fee)
//
// ═══ 짝 없는 입금 추론(§9.45.7 · 2026-12-02 · 오너 「추론해서 네가 확인할 순 없어?」) ═══
// 48시간 짝이 없으면 끝내지 않고 순서대로 더 본다. 결과는 DM 에 「후보」 줄 + 원클릭 버튼으로 싣는다(단위: 레슨 = P · 이무리 직강 = 회 · 오너 정정 12/2).
//   2순위  14일 안 신청(48시간을 넘겨 입금) — 이름 + 금액 일치 하나면 그 신청(결제 신청이면 「승인」 버튼)
//   3순위  명부(students.name · student_aliases) 정확 일치 **한 명** + 정가표(config/payments.js DEPOSIT_PRODUCTS) 금액 하나 → 후보
//          · 같은 이름이 둘 이상이면 후보만 적고 버튼 없음(동명이인 오매칭 차단) · 명부에 없으면 이름 같은 최근 신청을 참고로 + 「새 수강생」 버튼
//          · 금액이 두 상품에 걸리면 둘 다 적고 버튼 없음(틀린 상품으로 단정 금지)
//   4순위  입금자명이 푸시에 없으면 — 최근 7일 금액 같은 결제 신청 하나 · 없으면 잔여 ≤ 5P 수강생 후보(버튼 4개까지)
// 버튼(오너만) = 결제 신청 한 줄 만들고 바로 승인(§18d 트리거가 본표에 넣는다) → bank_alerts 줄에 짝 기록. 두 번 눌러도 한 번만.
// 자동 치환(오너 확정 12/2 「29만원 외 레슨 금액은 다 트레이너 P로 · 폭시만 예외」): 3순위가 명부 한 명 + 레슨 P 상품 하나면 버튼 없이 바로 반영(server 기본 켬 ·
//   env AUTO_MATCH_KNOWN_STUDENT=0 으로 끈다 · BANK_AUTO_EXCLUDE_STUDENTS=명부번호,… 는 원장이 직접 맡는 수강생). 직강(회) · 세트 · 새 이름 · 동명이인은 자동 아님.
//
// ═══ 두 번 들어가는 것 막기(§9.45.8 · 2026-12-30) — 입금 기록(bank_alerts) 한 줄 = 신청 하나 ═══
// 이어진 표시는 지금 있는 match_kind · match_ref 칸으로 한다(새 칸 없음). 다른 입금에 이미 이어진 신청은 짝 후보에서 뺀다.
//   판단은 한곳(ledger · settleUp)에서만 한다 — 같은 분의 입금과 신청을 모아, 짝 입금 없이 승인된 신청이 돈을 하나씩 먼저 가져가게 한 뒤 남은 돈만 새 신청에 쓴다.
//   같은 분 = 명부 번호가 같거나, 수강생 이름 · 별칭 · 디코 닉 · 신청에 적은 입금자 이름이 같은 것(명부 번호가 달라도 본다).
//   ① 입금을 넣거나 짝짓기 앞(look · conflictsFor) — 이 입금의 포인트가 이미 들어갔을 수 있거나 대기 포인트 신청이 있으면 원장이 눌러야 들어간다.
//   ② 신청 승인 앞(approvalGuard · 카드는 approveCard) — 이 신청의 돈이 안 보이거나 먼저 승인한 신청이 썼을 수 있으면 한 번 더 확인한다.
//   ③ 반영은 입금 줄을 먼저 잡은 쪽만(approve) — 두 번 눌러도 · 동시에 눌러도 한 번.
//   ④ 글자가 똑같은 입금 알림이 1분 넘어 또 오면(onRepeat) — 아무것도 넣지 않고 「새 입금」 · 「같은 입금」을 묻는다.
//      묻는 동안과 「같은 입금」 뒤에는 match_status 를 비워 둔다 = 돈이 들어온 줄로 세지 않는다(②의 짝 찾기에서도 빠진다).
//      폰이 같은 글을 되풀이해 보내면 줄은 다 남기고 DM 은 RENOTIFY.repeat 차례에만 묶어서 보낸다(몇 번 더 왔는지 적는다).
//   ⑤ 원장이 못 본 입금은 다시 알린다(renotify) — 알리기만 하고 넣지 않는다. 몇 번 · 언제는 시각으로 정해져서 서버가 다시 켜져도 늘지 않는다.
//      notified_at = 마지막으로 알리려고 잡은 때 · notify_failed_at = 아직 원장에게 닿았는지 모르는 때(닿으면 비운다).
const WINDOW_MS = 48 * 3600_000;
const WIDE_MS = 14 * 86400_000;      // 2순위 — 48시간을 넘겨 입금한 신청까지(14일)
const RECENT_MS = 7 * 86400_000;     // 4순위 — 이름 없는 입금 · 최근 7일 금액 같은 결제 신청
const LOW_REMAIN = 5;                // 4순위 — 잔여 P 가 이만큼 이하면 재결제 임박 후보
const MAX_HINTS = 5;
// 다시 알리기(§9.45.8 ⑤) — 기준 시각에서 이만큼 지날 때마다 한 번. 놓친 차례는 몰아서 보내지 않고 한 번으로 친다
const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000;
const RENOTIFY = Object.freeze({
  unsent: Object.freeze([10 * MIN, HOUR, DAY, 2 * DAY, 3 * DAY, 4 * DAY, 5 * DAY, 6 * DAY, 7 * DAY]),   // DM 이 안 간 줄 — 한 번 닿으면 끝
  stuck: Object.freeze([10 * MIN, HOUR, DAY]),        // 통장에서 만든 신청이 승인 전에 멈춘 줄 — 많아야 세 번
  waiting: Object.freeze([DAY]),                      // 짝 신청이 하루 넘게 대기인 줄 — 한 번
  repeat: Object.freeze([10 * MIN, HOUR, 6 * HOUR, ...Array.from({ length: 21 }, (_, i) => (i + 1) * DAY)]),   // 똑같은 알림이 되풀이될 때 — 새로 온 것이 있을 때만
});
const RENOTIFY_MAX_AGE = 21 * DAY;   // 이보다 오래된 줄은 보지 않는다
const RENOTIFY_BATCH = 5;            // 한 번에 많아야 다섯 통
const RENOTIFY_KEY = "bank_alerts:renotify_since";   // ops_state — 이 코드가 처음 켜진 때(그 뒤에 받은 줄만 본다)
const BUSY_MS = 60_000;              // 같은 입금의 버튼을 처리하는 동안 또 누르면 기다리라고 답한다
const LANE_MS = 20_000;              // 판정 · 반영 · 카드 승인은 한 번에 하나씩 — 앞의 것을 이만큼까지 기다린다
const BURST_MS = 12 * HOUR;          // 똑같은 알림이 이 간격 안에 이어지면 한 묶음으로 본다
const MAX_BUTTONS = 4;               // 한 줄 5개 한도 − 「다른 상품 · 직접 처리」 1개
const NAME_MAX = 20;
const KIND_LABEL = Object.freeze({ payment_request: "결제 신청", intake: "레벨 테스트 신청", consult: "상담 신청" });
const AUTO_AMOUNT = 20000;   // 자동 입금 완료는 이 금액(레벨 테스트비)만 — 오너 규칙 2026-11-14
// 사이트 트레이너 페이지 유입 utm_content → 활성 트레이너 표시명(public-metrics.cjs TRAINER_KEYS 와 같은 축 · Item #261)
const TRAINER_UTM_NAME = Object.freeze({ hyuntae: "현태", jungu: "준구" });
function trainerNameFromUtm(utmContent) {
  const slug = String(utmContent || "").trim().toLowerCase();
  return TRAINER_UTM_NAME[slug] || null;
}

// 포인트가 붙는 신청 종류 — 이중 반영 확인은 이 둘끼리만 본다(직강 · 상담은 포인트가 아니다)
const POINT_KINDS = Object.freeze(["판수", "세트"]);
const isPoints = (kind) => POINT_KINDS.includes(kind);
// 통장으로 들어오는 신청인가 — 카드(그로블)는 통장 알림과 짝이 아니다. 종전 앱 신청은 빈칸(= 계좌이체)
const byTransfer = (r) => !r.pay_channel || r.pay_channel === "transfer";

// 자동 입금 완료 대상인가 — 짝 하나 · 상담 신청 · 번호 + 이름 일치(점수 3) · 금액 20,000원
function autoConfirmable(alert, d) {
  return !!(d && d.status === "matched" && d.pick && d.pick.kind === "consult" && d.pick.score === 3
    && Number(alert && alert.amount) === AUTO_AMOUNT);
}

// ═══════════════ 순수 함수 (scripts/bank-alerts.test.cjs) ═══════════════
// 클랜 · 아카데미 꼬리표 접두어(「gmi폭시」 · 「MRI 홍길동」 · 「GmI_길동」 · 11/30 실측 「gmi폭시」) — 떼고도 본다
const TAG_PREFIX = /^(?:gmi|mri)[\s._\-·]*/i;
const stripTag = (s) => { const t = String(s || "").trim(); const r = t.replace(TAG_PREFIX, "").trim(); return r.length >= 2 && r !== t ? r : null; };

// 이름 비교용 — 공백 · 기호 빼고 · 괄호 안은 따로(입금자명 「보호자(자녀)」 모양) · 꼬리표 뗀 것도 한 조각
function nameParts(s) {
  const t = String(s || "").normalize("NFC");
  const inner = [...t.matchAll(/[(（]([^)）]*)[)）]/g)].map((m) => m[1]);
  const outer = t.replace(/[(（][^)）]*[)）]/g, " ");
  const raw = [outer, ...inner];
  for (const x of [...raw]) { const u = stripTag(x); if (u) raw.push(u); }
  return [...new Set(raw.map((x) => x.replace(/[^가-힣A-Za-z0-9]/g, "").toLowerCase()).filter((x) => x.length >= 2))];
}

// 2 = 같은 이름 · 1 = 한쪽이 다른 쪽을 품음(성 빠짐 · 앞 글자 잘림) · 0 = 다름
function nameScore(a, b) {
  const A = nameParts(a), B = nameParts(b);
  let best = 0;
  for (const x of A) for (const y of B) {
    if (x === y) return 2;
    if (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x))) best = 1;
  }
  return best;
}

// 입금자명 끝 신청 번호 두 자리(§9.64.3 · 오너 11/9 「번호 붙이기」) — 「홍길동12」 = 이름이 맞고 끝 두 자리가 그 신청 번호면 3(이름 같음보다 먼저)
//   번호만 맞고 이름이 다르면 0(두 자리는 겹칠 수 있다 · 사람이 확인) · 번호 없이 들어온 입금은 지금처럼 이름으로
function codeScore(counterparty, c) {
  if (!c || !c.code) return 0;
  const m = /^(.*?)(\d{2})\s*$/.exec(String(counterparty || "").normalize("NFC"));
  if (!m || m[2] !== c.code) return 0;
  return nameScore(m[1], c.name) > 0 ? 3 : 0;
}
const consultCode = (id) => String(Number(id) % 100).padStart(2, "0");

// 후보 목록(셋 표를 모은 것) → { status, pick, others }
//   matched = 이름 점수가 가장 높은 후보가 하나 · multiple = 같은 점수가 둘 이상 · none = 이름 맞는 후보 없음
//   amountOnly = 금액만 맞고 이름이 다른 후보(짝 없는 입금 DM 에 「참고」로 번호만)
//   windowMs = 입금 시각 기준으로 거슬러 보는 창(기본 48시간 · 2순위는 14일)
function decide(alert, cands, { now = Date.now(), windowMs = WINDOW_MS } = {}) {
  const at = Date.parse(alert.occurred_at || alert.posted_at || "") || now;
  const inWin = cands.filter((c) => {
    const t = Date.parse(c.created_at || "");
    return Number(c.amount) === Number(alert.amount) && Number.isFinite(t) && t <= at + 3600_000 && at - t <= windowMs;
  });
  const scored = inWin.map((c) => ({ ...c, score: alert.counterparty ? (codeScore(alert.counterparty, c) || nameScore(alert.counterparty, c.name)) : 0 }));
  const named = scored.filter((c) => c.score > 0).sort((x, y) => y.score - x.score || Date.parse(y.created_at) - Date.parse(x.created_at));
  const amountOnly = scored.filter((c) => c.score === 0);
  if (!named.length) return { status: "none", pick: null, others: [], amountOnly };
  const top = named.filter((c) => c.score === named[0].score);
  if (top.length > 1) return { status: "multiple", pick: null, others: top, amountOnly };
  return { status: "matched", pick: top[0], others: named.slice(1), amountOnly };
}

// /go 「입금했어요」(§9.49)는 입금자 이름을 메모에 싣는다 — 「신청자(입금자)」 모양으로 두면 nameParts 가 둘 다 본다
function depositorName(r) {
  const m = /입금자 ([^·\n]{1,20})/.exec(String(r.memo || ""));
  return m ? `${r.student_name || ""}(${m[1].trim()})` : r.student_name;
}

const declaredDepositor = (r) => { const m = /입금자 ([^·\n]{1,20})/.exec(String((r && r.memo) || "")); return m ? m[1].trim() : null; };
const isBankMade = (r) => String((r && r.requested_by) || "").startsWith("bank:");

// ═══ 입금과 신청 맞춰 보기(§9.45.8) — 「이 입금의 포인트가 이미 들어갔나」 · 「이 신청의 돈이 이미 쓰였나」를 여기서만 정한다 ═══
//   돈(money) = 아직 포인트로 안 바뀐 입금 줄 · 먼저 쓴 신청(bare) = 짝 입금 없이 승인된 신청(통장을 보고 카드로 먼저 승인한 경우)
// 먼저 쓴 신청 r 이 입금 a 의 돈일 수 있나 — 승인한 뒤로는 14일(알림이 늦게 올 수 있다) · 신청하기 앞으로는 금액이 같으면 14일, 다르면 48시간. 금액이 다르면 포인트 신청만
function couldBe(r, a) {
  const same = Number(r.amount) === Number(a.amount);
  if (!same && !isPoints(r.kind)) return false;
  const t = Date.parse(a.received_at || a.occurred_at || "");
  return !(t < Date.parse(r.created_at || "") - (same ? WIDE_MS : WINDOW_MS)) && !(t > Date.parse(r.decided_at || r.created_at || "") + WIDE_MS);
}
// 답하지 않은 입금 a 를 두고 14일 안에 금액이 다른 신청 r 을 따로 넣어 승인했나 — 그 돈일 수 있으니 a 를 넣기 앞에 묻는다.
//   couldBe 를 늘리지 않고 따로 둔다 — 돈을 나눠 가질 때(settleUp)까지 14일로 보면, 남겨 둔 옛 입금이 새 신청을 갚은 것이 되어 정작 그 신청의 늦은 알림을 묻지 않는다
function madeAfter(r, a) {
  const late = Date.parse(r.created_at || "") - Date.parse(a.received_at || a.occurred_at || "");
  return isPoints(r.kind) && late > 0 && late <= WIDE_MS;
}
// 먼저 쓴 신청이 돈을 하나씩 가져간다(금액 같은 것부터 · 안 이어진 줄부터 · 신청 rid 에 이어진 줄은 맨 뒤) → { free 남은 돈, taken 가져간 것, left 돈을 못 찾은 신청 }
//   lesson = 레슨 가격들. 직강 · 차액처럼 레슨 가격이 아닌 돈은 다른 금액의 신청을 갚은 것으로 치지 않는다 — 치면 정작 그 신청의 돈이 늦게 왔을 때 묻지 않는다
function settleUp(bare, money, rid = 0, lesson = null) {
  const rank = (a) => (!a.match_kind ? 0 : Number(a.match_ref) === Number(rid) ? 2 : 1);
  const free = [...money].sort((x, y) => rank(x) - rank(y) || x.id - y.id), taken = [];
  let left = [...bare].sort((x, y) => x.id - y.id);
  for (const exact of [true, false]) left = left.filter((r) => {
    const i = free.findIndex((a) => (Number(a.amount) === Number(r.amount)) === exact && couldBe(r, a) && (exact || !lesson || lesson.has(Number(a.amount))));
    if (i >= 0) taken.push({ r, a: free.splice(i, 1)[0] });
    return i < 0;
  });
  return { free, taken, left };
}
const sigOf = (rows) => rows.map((r) => `${r.id}${r.status === "pending" ? "p" : "a"}`).join("").slice(0, 48);

const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
const ref = (c) => `${KIND_LABEL[c.kind] || c.kind} #${c.id}`;
const kstHm = (iso) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const kstMd = (iso) => { const d = new Date(Date.parse(iso) + 9 * 3600_000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const kstDate = (ms) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
// 옛 가격은 2026-12-31 까지 통장에 들어온 돈만(오너 결정 · §9.92). 은행이 적은 입금 시각(occurred_at)으로만 가른다 — 알림이 온 때는 입금한 때가 아니다.
//   그 뒤에 들어왔거나 시각을 못 읽었으면 까닭 한 줄(저절로 넣지 않는다) · 옛 가격이 아니거나 31일까지면 null
const OLD_PRICE_END = Date.parse("2027-01-01T00:00:00+09:00");
function oldPriceNote(alert, products) {
  if (!(products || []).some((p) => p.oldPrice)) return null;
  const at = Date.parse(alert.occurred_at || "");
  if (!Number.isFinite(at)) return "통장에 들어온 시각을 못 읽어서 옛 가격을 저절로 넣지 않았어요 · 12월 31일까지 들어온 돈이면 옛 가격이 맞아요";
  return at < OLD_PRICE_END ? null : "1월 1일부터 들어온 옛 가격이라 저절로 넣지 않았어요 · 옛 가격으로 받을지 정해 주세요";
}
// 1월 2일부터 새로 팔지 않는 레슨 금액(55,000 · 105,000 · 480,000 …) — 그날부터 들어왔는데 신청이 없으면 저절로 넣지 않고 원장에게 묻는다.
//   그 전에 들어온 돈과 신청해 둔 분의 입금은 종전대로다. 은행 시각을 못 읽었으면 알림이 온 때로 본다(알림이 그 전에 왔으면 돈도 그 전에 들어왔다)
function lessonStopNote(alert, products) {
  if ((products || []).length !== 1 || products[0].kind !== "판수" || products[0].oldPrice) return null;
  const at = [alert.occurred_at, alert.posted_at, alert.received_at].map((t) => Date.parse(t || "")).find(Number.isFinite);
  return at < LESSON_STOP_MS ? null : "1월 2일부터 새로 팔지 않는 레슨 금액이라 저절로 넣지 않았어요 · 그 전에 신청한 분인지 봐 주세요";
}
// 통장 입금으로 승인하면 안 되는 신청이면 까닭과 할 일 한 줄 — 카드 결제 · 멈춘 신청 · 결제한 날을 모르는 신청(§9.92.1). 전에 보낸 버튼도 누를 때 여기서 막힌다
function requestStop(q) {
  if (q.pay_channel === "groble") return `결제 신청 #${q.id} 은 그로블 카드 결제라 통장 입금으로 승인할 수 없어요. 카드 결제 승인 글에서 처리하고 이 입금은 따로 확인해 주세요`;
  if (q.hold_note) return `결제 신청 #${q.id} 은 승인이 멈춰 있어요(${String(q.hold_note).slice(0, 120)}). 내용을 확인하고 그 신청 글에서 처리해 주세요`;
  if (dayUnknown(q)) return `결제 신청 #${q.id} 은 결제한 날을 몰라요. 그 신청 글의 「결제한 날 고치기」에 적고 승인해 주세요`;
  return null;
}
const alertAt = (alert, now) => Date.parse(alert.occurred_at || alert.posted_at || alert.received_at || "") || now;

// ═══════════════ 추론(§9.45.7) — 순수 함수 ═══════════════
// 입금자명에서 명부 이름 · 디코 닉으로 찾아볼 후보 — 그대로 · 끝 번호 뗀 것 · 괄호 밖 · 괄호 안(보호자(자녀)) · 꼬리표(gmi · mri) 뗀 것
function nameVariants(counterparty) {
  const t = String(counterparty || "").normalize("NFC").trim();
  const out = [];
  const add = (s) => { const v = String(s || "").replace(/\s+/g, " ").trim(); if (v.length >= 2 && !out.includes(v)) out.push(v); };
  if (!t) return out;
  add(t);
  add(t.replace(/\s*\d{1,3}$/, ""));
  add(t.replace(/[(（][^)）]*[)）]/g, "").replace(/\s*\d{1,3}$/, ""));
  for (const m of t.matchAll(/[(（]([^)）]*)[)）]/g)) add(m[1]);
  for (const v of [...out]) add(stripTag(v));
  return out;
}

// 정가표에서 금액이 정확히 같은 상품 전부 — 둘 이상이면 「후보」로만 적고 버튼은 달지 않는다(틀린 상품으로 단정 금지 · 오너 정정 12/2)
function productsFor(products, amount) {
  return (products || []).filter((p) => Number(p.amount) === Number(amount));
}
function productFor(products, amount) {
  const hits = productsFor(products, amount);
  return hits.length === 1 ? hits[0] : null;
}
// 상품 한 줄 — 레슨은 P · 직강은 회(라벨에 있음) · 옛 가격 표시
const prodLabel = (p) => `${p.label}${p.kind === "판수" && p.games > 0 && !/P\b/.test(p.label) ? ` ${p.games}P` : ""}`;

// 짝(48시간)이 없을 때의 추론 — ctx: { wide, students, sameName, recent, low, products, now }
//   → null(짝이 있어 추론 불필요) | { tier, picks: [{ kind: "request"|"student"|"new", … }], multi, ambiguous, hints, product, products }
//   picks 가 하나면 그 하나로 버튼 · multi(4순위 잔여 후보)면 후보마다 버튼 · ambiguous(동명이인 · 같은 점수 신청 · 금액 겹침)는 버튼 없음
//   ⚠️ 어느 줄도 「이 상품이다」로 단정하지 않는다 — 금액이 맞는 상품을 「상품 후보」로 적고, 합의된 예외(예: 레슨 금액을 직강 회차로)는 「직접 처리」로 남긴다
function infer(alert, d, ctx = {}) {
  if (!d || d.status !== "none") return null;
  const amount = Number(alert.amount);
  const products = productsFor(ctx.products, amount);
  const product = products.length === 1 ? products[0] : null;
  const out = { tier: 0, picks: [], multi: false, ambiguous: [], hints: [], product, products };
  const stuLabel = (s) => `${s.name} #${s.id}`;
  const priceHint = () => {
    if (products.length > 1) out.hints.push(`금액이 맞는 상품이 ${products.length}개라 버튼은 안 달았어요: ${products.map(prodLabel).join(" / ")}`);
    else if (!products.length) out.hints.push("금액이 정가표에 없어요");
  };
  if (alert.counterparty) {
    // 2순위 — 14일 안 신청(48시간은 이미 봤다 · 같은 후보 모음을 더 넓게)
    const d14 = decide(alert, ctx.wide || [], { now: ctx.now, windowMs: WIDE_MS });
    if (d14.status === "matched") {
      out.tier = 2;
      out.picks.push({ kind: "request", ref: d14.pick, reason: "48시간이 지난 신청" });
      return out;
    }
    if (d14.status === "multiple") {
      out.tier = 2;
      out.ambiguous = d14.others.map((c) => ({ kind: "request", ref: c }));
      out.hints.push(`이름 · 금액이 같은 신청이 ${d14.others.length}개라 못 골랐어요: ${d14.others.slice(0, 3).map(ref).join(", ")}`);
      return out;
    }
    // 3순위 — 명부 이름 · 별칭 정확 일치 한 명 + 정가표 금액 하나
    out.tier = 3;
    out.sameAmount = d14.amountOnly;                       // 이름은 다르고 금액이 같은 열린 신청 — 저절로 넣은 DM 에 번호만 적는다
    const studs = ctx.students || [];
    if (studs.length > 1) {
      out.ambiguous = studs.map((s) => ({ kind: "student", student: s }));
      out.hints.push(studs[0].via ? `이 입금자 이름을 적은 신청이 ${studs.length}명에게 있어요: ${studs.map((s) => `${stuLabel(s)}(신청 #${s.via.join(", #")})`).join(", ")}`
        : `같은 이름이 명부에 ${studs.length}명이라 자동 반영 안 해요: ${studs.map(stuLabel).join(", ")}`);
      priceHint();
      return out;
    }
    if (studs.length === 1) {
      const via = studs[0].via ? `신청 #${studs[0].via.join(", #")} 에 적은 입금자 이름` : null;
      if (product) out.picks.push({ kind: "student", student: studs[0], product, reason: via || (product.kind === "판수" ? "재결제 후보" : "후보") });
      else { if (via) out.hints.push(via); out.hints.push(`명부 ${stuLabel(studs[0])}${studs[0].trainerName ? ` · 담당 ${studs[0].trainerName}` : ""}`); priceHint(); if (products.length > 1) out.ambiguous = products.map((p) => ({ kind: "product", product: p })); }
      return out;
    }
    // 3-b — 명부에 없는 이름 · 금액은 정가표에 있음 → 새 수강생으로 올릴 수 있게 · 이름 같은 최근 신청은 참고로
    const names = nameVariants(alert.counterparty);
    const same = ctx.sameName || [];
    if (product) out.picks.push({ kind: "new", name: (names[1] || names[0] || String(alert.counterparty)).slice(0, NAME_MAX), product, reason: "명부에 없는 이름" });
    if (same.length) out.hints.push(`이름 같은 최근 신청: ${same.slice(0, 3).map((c) => `${ref(c)}(${kstMd(c.created_at)} · ${c.product || KIND_LABEL[c.kind]})`).join(", ")}`);
    const wrote = ctx.declared || [];
    if (wrote.length) out.hints.push(`이 입금자 이름을 적은 신청: ${wrote.slice(0, 3).map((r) => `결제 신청 #${r.id}(${won(r.amount)} · ${r.status === "pending" ? "대기 중" : "승인됨"})`).join(", ")}`);
    if (!same.length && !wrote.length) out.hints.push(`${names[0] || "이 이름"} 은 명부 · 최근 14일 신청에 없어요`);
    priceHint();
    return out;
  }
  // 4순위 — 입금자명이 푸시 자체에 없다
  out.tier = 4;
  const recent = (ctx.recent || []).filter((c) => Number(c.amount) === amount);
  if (recent.length === 1) {
    out.picks.push({ kind: "request", ref: recent[0], reason: "최근 7일 금액 같은 결제 신청 하나" });
    return out;
  }
  if (recent.length > 1) out.hints.push(`금액 같은 최근 신청 ${recent.length}개: ${recent.slice(0, 3).map(ref).join(", ")}`);
  if (product) {
    const low = (ctx.low || []).filter((s) => Number.isFinite(s.remain) && s.remain <= LOW_REMAIN)
      .sort((a, b) => a.remain - b.remain || a.id - b.id).slice(0, MAX_HINTS);
    if (low.length) { out.picks = low.map((s) => ({ kind: "student", student: s, product, reason: `잔여 ${s.remain}P` })); out.multi = true; }
    else out.hints.push(`잔여 ${LOW_REMAIN}P 이하 수강생이 없어요`);
  } else priceHint();
  return out;
}

// 추론 결과 → DM 줄들 — 「후보」로만 적는다(단정 없음) · 레슨 P · 직강 회
function inferLines(inf) {
  if (!inf) return [];
  const L = [];
  const stu = (s) => `${s.name} #${s.id}${s.trainerName ? ` · 담당 ${s.trainerName}` : ""}${Number.isFinite(s.remain) ? ` · 잔여 ${s.remain}P` : ""}`;
  const picks = inf.multi ? inf.picks.slice(0, MAX_HINTS) : inf.picks;
  if (inf.multi && picks.length) L.push(`후보(재결제 임박 · 상품 후보 ${prodLabel(inf.product)}): ${picks.map((p) => stu(p.student)).join(" / ")}`);
  else for (const p of picks) {
    if (p.kind === "request") L.push(`후보: ${ref(p.ref)} · ${p.ref.product || KIND_LABEL[p.ref.kind]} (${p.reason})`);
    else if (p.kind === "student") L.push(`후보: 명부 ${stu(p.student)} · 상품 후보 ${prodLabel(p.product)} (${p.reason})`);
    else if (p.kind === "new") L.push(`후보: 상품 후보 ${prodLabel(p.product)} · ${p.name} 이름이 명부에 없어요`);
  }
  for (const h of inf.hints) L.push(`참고 · ${h}`);
  return L;
}

// 버튼(디스코드 API 모양 그대로 · 빌더 없이) — 오너 DM 에만 · 번호 · 상품 키만 싣는다(이름 · 금액 없음) · 라벨에 상품을 적어 「누른 것 = 고른 상품」이 되게
//   bankok:<알림>:<명부>:<상품키> = 그 수강생 결제 · banknew:<알림>:<상품키> = 새 수강생 · bankreq:<알림>:<신청> = 대기 결제 신청 승인 · bankno:<알림> = 직접 처리
//   bankrep:<알림> = 새 입금(그때부터 보통 입금처럼 짝을 찾는다) · banksame:<알림> = 같은 입금(넣지 않음)
//   bankgo:<알림>:<명부 · 새 이름은 0>:<상품키>:<본 신청들> = 「신청이 따로 있는 걸 알고도 반영」 — 본 신청이 그 사이 바뀌면 다시 묻는다
//   bankreq:<알림>:<신청>:go:<본 신청들> = 「먼저 승인한 신청이 있는 걸 알고도 이 신청 승인」
function conflictButtons(alertId, c) {
  const no = { type: 2, style: 2, label: "다른 상품 · 직접 처리", custom_id: `bankno:${alertId}` };
  if (c.pend) return c.pend.length !== 1 ? [] : [{ type: 1, components: [
    { type: 2, style: 1, label: `따로 들어온 돈이에요 · 신청 #${c.pend[0].id} 승인`, custom_id: `bankreq:${alertId}:${c.pend[0].id}:go:${c.sig}` }, no] }];
  const what = String(c.product.label).replace(/\(.*?\)/g, "").trim(), alts = c.alts || [];
  const go = (id, sig, label) => ({ type: 2, style: 3, label: label.slice(0, 80), custom_id: `bankgo:${alertId}:${id || 0}:${c.product.key}:${sig}` });
  const mine = !alts.length ? `이 입금 ${what} 반영` : c.studentId ? `${c.studentName} #${c.studentId} 에게 ${what} 반영` : `새 수강생 ${c.studentName}에게 ${what} 반영`;
  return [{ type: 1, components: [go(c.studentId, c.sig, mine), ...alts.map((a) => go(a.id, a.sig, `${a.name} #${a.id} 에게 ${what} 반영`)), no] }];
}
const reqLine = (r, studentId) => `${byTransfer(r) ? "" : "카드 "}결제 신청 #${r.id} · ${won(r.amount)}${r.games ? ` · ${r.games}P` : ""} · ${r.status === "pending" ? "대기 중" : "승인됨"}${studentId != null && r.student_name && Number(r.student_id || 0) !== Number(studentId) ? ` · ${r.student_name}` : ""}`;
const idList = (rows) => rows.slice(0, 3).map((r) => `#${r.id}`).join(", ");
// 신청과 금액 · 이름은 맞는데, 짝 입금 없이 먼저 승인한 신청이 있다 — 그 신청의 돈이 늦게 알려진 것일 수 있다
function spentLines(c) {
  const L = ["먼저 승인한 신청의 돈일 수 있어서 아무것도 넣지 않았어요"];
  for (const r of c.conflicts.slice(0, MAX_HINTS)) L.push(`먼저 승인한 신청: ${reqLine(r)}`);
  for (const r of c.pend.slice(0, MAX_HINTS)) L.push(`남은 신청: ${reqLine({ ...r, status: "pending" })}`);
  L.push(`→ 통장에 한 번만 찍혀 있으면 넣을 것이 없어요 · 신청 ${idList(c.pend)} 은 반려`);
  L.push(c.pend.length === 1 ? "→ 통장에 따로 찍혀 있으면 아래 승인" : "→ 통장에 따로 찍혀 있으면 신청 카드에서 맞는 것을 승인");
  return L;
}
function conflictLines(amount, c) {
  if (c.pend) return spentLines(c);
  const pend = c.conflicts.filter((r) => r.status === "pending"), paid = c.conflicts.filter((r) => r.status !== "pending");
  const who = c.conflicts.some((r) => !r.stranger && (!r.student_id || Number(r.student_id) === Number(c.studentId))) ? "이 수강생에게"
    : c.conflicts.some((r) => !r.stranger) ? "이 입금자 이름으로" : "금액이 같은 다른 분의";
  const L = [`${who} ${pend.length ? "대기 중인" : "최근 승인한"} 신청이 있어서 저절로 넣지 않았어요`,
    `받은 금액: ${won(amount)} · ${prodLabel(c.product)}`];
  for (const r of c.conflicts.slice(0, MAX_HINTS)) L.push(`있는 신청: ${reqLine(r, c.studentId)}`);
  if (pend.length) {
    const ids = idList(pend);
    const cards = pend.filter((r) => !byTransfer(r));
    if (cards.length) L.push(`→ 카드로 결제하지 않고 통장으로 보낸 거면: 아래 반영을 누르고 신청 ${idList(cards)} 은 신청 카드에서 반려`);
    if (cards.length < pend.length) L.push(`→ 신청한 돈을 다른 금액으로 보낸 거면: 아래 반영을 누르고 이어서 나오는 버튼으로 신청 ${ids} 반려`);
    L.push(`→ 신청과 따로 산 거면: 아래 반영을 누르고 신청 ${ids} 은 그대로 두기`);
    L.push(`→ 신청대로 넣을 거면: 신청 카드에서 승인하고 아래는 누르지 않기`);
    if (paid.length) L.push(`→ 이미 승인한 신청 ${idList(paid)} 의 돈이면: 누르지 않기`);
  } else L.push("→ 따로 들어온 입금이 맞으면 아래 반영을 눌러 주세요 · 이미 넣은 돈이면 누르지 않기");
  return L;
}

// 글자가 똑같은 입금 알림이 또 왔을 때(§9.45.8 ④)
//   more = 이 질문 뒤로 더 온 똑같은 알림들(묶어서 알린다)
function repeatText(alert, last, more = []) {
  const when = alert.occurred_at || alert.posted_at || alert.received_at;
  const before = last && Date.parse(last.received_at || "") ? kstHm(last.received_at) : "못 읽었어요";
  const did = last && last.match_kind && last.match_ref ? ` · ${KIND_LABEL[last.match_kind] || last.match_kind} #${last.match_ref}` : "";
  return `💰 새 입금인지 확인 필요 · ${won(alert.amount)}${alert.counterparty ? ` · ${alert.counterparty}` : ""}${when ? ` · ${kstHm(when)}` : ""}\n`
    + `글자가 똑같은 알림이 또 와서 아직 아무것도 넣지 않았어요\n앞에 같은 이름과 금액으로 들어온 때: ${before}${did}\n`
    + (more.length ? `그 뒤로 똑같은 알림이 ${more.length}번 더 왔어요 · 마지막 ${kstHm(more[more.length - 1].received_at)}\n` : "")
    + "→ 통장에 두 번 찍혀 있으면 「새 입금」 · 한 번이면 「같은 입금」"
    + (more.length ? "\n→ 세 번 넘게 찍혀 있으면 「새 입금」을 누르고 이어서 나오는 질문에 답하기" : "");
}
const repeatButtons = (alertId) => [{ type: 1, components: [
  { type: 2, style: 3, label: "새 입금", custom_id: `bankrep:${alertId}` },
  { type: 2, style: 2, label: "같은 입금", custom_id: `banksame:${alertId}` },
] }];

const headOf = (alert) => {
  const when = alert.occurred_at || alert.posted_at || alert.received_at;
  return `${won(alert.amount)}${alert.counterparty ? ` · ${alert.counterparty}` : ""}${when ? ` · ${kstHm(when)}` : ""}`;
};
// 반영한 뒤에도 남아 있는 대기 신청 — 신청 하나에 한 통 · 버튼은 결제 신청 카드의 반려(payreq_no)를 그대로 쓴다
const openMessage = (r) => ({
  content: `결제 신청 #${r.id} · ${won(r.amount)}${r.games ? ` · ${r.games}P` : ""} 은 아직 대기 중이에요\n방금 넣은 입금으로 대신한 신청이면 반려 · 따로 산 거면 그대로 두세요`
    + (String(r.requested_by || "").startsWith("app:") ? "\n반려하면 신청한 분께 「입금 확인이 안 됐어요」 안내가 가요" : ""),
  components: [{ type: 1, components: [{ type: 2, style: 4, label: `신청 #${r.id} 반려`, custom_id: `payreq_no:${r.id}` }] }],
});
// 다시 알릴 차례인가 — 지난 차례 가운데 가장 늦은 것 뒤로 아직 안 알렸으면 참
function renotifyDue(base, steps, last, at) {
  const past = steps.filter((s) => base + s <= at);
  return past.length > 0 && !(last >= base + past[past.length - 1]);
}

function buttonsFor(alert, inf) {
  if (inf && inf.conflict) return conflictButtons(alert.id, inf.conflict);
  if (!inf || !inf.picks.length) return [];
  const btns = [];
  const short = (p) => String(p.label).replace(/\(.*?\)/g, "").trim();   // 라벨 80자 한도 — 괄호 설명은 뺀다
  for (const p of inf.picks.slice(0, MAX_BUTTONS)) {
    if (p.kind === "request" && p.ref.kind === "payment_request") btns.push({ type: 2, style: 3, label: `결제 신청 #${p.ref.id} 승인`, custom_id: `bankreq:${alert.id}:${p.ref.id}` });
    else if (p.kind === "student") btns.push({ type: 2, style: 3, label: inf.multi ? `${p.student.name} #${p.student.id} · ${short(p.product)}` : `${short(p.product)} 로 반영`, custom_id: `bankok:${alert.id}:${p.student.id}:${p.product.key}` });
    else if (p.kind === "new") btns.push({ type: 2, style: 3, label: `새 수강생 · ${short(p.product)} 로 반영`, custom_id: `banknew:${alert.id}:${p.product.key}` });
  }
  if (!btns.length) return [];
  btns.push({ type: 2, style: 2, label: "다른 상품 · 직접 처리", custom_id: `bankno:${alert.id}` });
  return [{ type: 1, components: btns.slice(0, 5).map((b) => ({ ...b, label: String(b.label).slice(0, 80) })) }];
}

// 반영 결과 한 줄(버튼 뒤 · 자동 반영 DM 공용)
function appliedLine(r) {
  if (!r || !r.ok) return "";
  const who = `${r.student.name} #${r.student.id}`;
  const what = prodLabel(r.product);
  const ledger = r.pass ? r.pass.line : r.paymentId ? `payments #${r.paymentId}${r.enrollmentId ? ` · 등록 #${r.enrollmentId}` : ""}`
    : (r.product.kind === "판수" || r.product.kind === "세트" ? "본표 연결은 일일 미반영 알림이 확인해요" : `${r.product.kind} 결제라 본표는 수동 편입이에요`);
  return `결제 신청 #${r.requestId} 승인 · ${who} · ${what}${r.created ? " · 예비 수강생 새로 등록" : ""}\n${ledger}${paidDayLine(r.paidDay)}`;
}
// 들어간 결제한 날 — 승인 뒤에 다시 읽은 값이다(§9.91.8). 규칙은 회차가 들어가는 결제에만 붙는다. undefined = 볼 날이 없음 · null = 못 읽음
//   은행 시각을 못 읽고 알림이 온 날로 정했는데 그날이 기준일이면, 전날 밤에 들어온 돈일 수 있어 한 번 보라고 적는다
function paidDayLine(d) {
  if (d === undefined) return "";
  if (!d || !d.day) return "\n결제한 날을 다시 읽지 못했어요. 관리 화면의 이용 기간에서 확인해 주세요";
  return `\n결제한 날 ${d.day}${d.lesson ? ` · ${ruleText(d.day, d.pass)}` : ""}${d.lesson && d.from === "alert_seen" && d.day === NEW_RULES_FROM ? "\n통장에 들어온 시각을 못 읽어서 알림이 온 날로 적었어요. 다르면 관리 화면의 이용 기간에서 고쳐 주세요" : ""}`;
}

// 저절로 넣었는데 이름이 다른 같은 금액의 대기 신청이 있다 — 그 신청의 돈이었을 수 있다(두 번째 승인은 이름이 달라 묻지 않는다)
function sameAmountLine(inf) {
  const open = ((inf && inf.sameAmount) || []).filter((c) => c.kind === "payment_request");
  return open.length ? `\n참고 · 같은 금액의 대기 신청이 있어요: ${open.slice(0, 3).map(ref).join(", ")} · 그 신청의 돈인지 봐 주세요` : "";
}

// 오너 DM 한 통(운영진용) — 계좌 번호 없음 · 입금자 이름은 오너 DM 에만
// auto: "paid"(자동 입금 완료함) · "skipped"(대상이었으나 이미 입금 완료 · 취소된 신청) · "failed"(바꾸기 실패) · "known"(3순위 자동 반영 · applied) · null
// inf: infer() 결과(짝 없을 때만) · applied: applyInferred() 결과(auto === "known")
function dmText(alert, d, auto = null, inf = null, applied = null) {
  const when = alert.occurred_at || alert.posted_at || alert.received_at;
  const head = `${won(alert.amount)}${alert.counterparty ? ` · ${alert.counterparty}` : ""}${when ? ` · ${kstHm(when)}` : ""}`;
  if (d.status === "matched" && auto === "paid") {
    return `💰 입금 확인 · ${head}\n${ref(d.pick)} 입금 완료로 바꿨어요(번호 · 이름 · 20,000원 일치)\n→ 상담 진행해 주세요\n(결제 기록은 지금처럼 회계 대조로 확정)`;
  }
  if (d.status === "matched" && (auto === "skipped" || auto === "failed")) {
    const why = auto === "skipped" ? "이미 입금 완료이거나 취소된 신청이라 그대로 뒀어요" : "입금 완료로 바꾸지 못했어요";
    return `💰 입금 확인 · ${head}\n짝: ${ref(d.pick)} · ${d.pick.product || KIND_LABEL[d.pick.kind]}\n${why} — 신청 상태를 직접 확인해 주세요\n(결제 기록은 지금처럼 회계 대조 · 승인으로 확정)`;
  }
  if (d.status === "matched") {
    const p = d.pick;
    return `💰 입금 확인 · ${head}\n짝: ${ref(p)} · ${p.product || KIND_LABEL[p.kind]}${d.note ? `\n참고 · ${d.note}` : ""}\n→ 상담 진행해 주세요\n(결제 기록은 지금처럼 회계 대조 · 승인으로 확정)`;
  }
  if (d.status === "multiple") {
    return `💰 입금 확인 · ${head}\n짝 후보가 ${d.others.length}개라 못 골랐어요: ${d.others.map(ref).join(", ")}${d.note ? `\n참고 · ${d.note}` : ""}\n→ 통장 보고 맞는 신청을 골라 진행해 주세요`;
  }
  if (auto === "known" && applied && applied.ok) {
    return `💰 입금 확인 · ${head}\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n${appliedLine(applied)}${sameAmountLine(inf)}`;
  }
  if (d.spent) return `💰 입금 확인 필요 · ${head}\n${spentLines(d.spent).join("\n")}`;
  if (inf && inf.conflict) return `💰 입금 확인 필요 · ${head}\n${conflictLines(alert.amount, inf.conflict).join("\n")}${d.note ? `\n참고 · ${d.note}` : ""}`;
  const hint = d.amountOnly.length ? `\n참고 · 금액만 같은 신청: ${d.amountOnly.slice(0, 3).map(ref).join(", ")}` : "";
  const lines = inferLines(inf);
  const extra = lines.length ? `\n${lines.join("\n")}` : "";
  const tail = inf && inf.picks.length ? "→ 맞는 버튼을 눌러 주세요 · 다른 상품이거나 따로 합의한 건이면 직접 처리" : "→ 누구 입금인지 확인해 주세요";
  return `💰 짝 없는 입금 · ${head}\n48시간 안 열린 신청 중 금액 · 이름이 맞는 게 없어요${hint}${extra}\n${tail}`;
}

// ═══════════════ DB 읽기 · 기록 · DM ═══════════════
// deps: sbSelect, sbPatch, sbInsert, notifyOwner(text, { components }) → true/false, levelTestFee, products() → DEPOSIT_PRODUCTS,
//       lowRemaining() → [{ id, name, remain }], autoKnown() → bool(env AUTO_MATCH_KNOWN_STUDENT ≠ "0"), autoExclude() → [명부 번호](원장 직접 담당),
//       afterApprove(info), now, log,
//       다시 알리기용: ready() → 봇이 DM 을 보낼 수 있나 · stateGet(key) · stateSet(key, value)(실패하면 던지는 짝) · accounts(짝을 찾는 통장)
function createBankMatch(deps) {
  const { sbSelect, sbPatch, sbInsert, notifyOwner } = deps;
  const now = deps.now || (() => Date.now());
  const log = deps.log || console;
  const fee = async () => { try { return Number(await (typeof deps.levelTestFee === "function" ? deps.levelTestFee() : deps.levelTestFee)) || 0; } catch (_) { return 0; } };
  const products = async () => { try { const p = await (typeof deps.products === "function" ? deps.products() : deps.products); return Array.isArray(p) ? p : []; } catch (_) { return []; } };
  const lessonPrices = async () => new Set((await products()).filter((p) => isPoints(p.kind)).map((p) => Number(p.amount)));
  const lowRemaining = async () => { try { const r = deps.lowRemaining ? await deps.lowRemaining() : []; return Array.isArray(r) ? r : []; } catch (_) { return []; } };
  const autoKnown = () => { try { return !!(typeof deps.autoKnown === "function" ? deps.autoKnown() : deps.autoKnown); } catch (_) { return false; } };
  const autoExcluded = (id) => { try { const l = typeof deps.autoExclude === "function" ? deps.autoExclude() : deps.autoExclude; return Array.isArray(l) && l.map(Number).includes(Number(id)); } catch (_) { return false; } };
  const safe = (p, what) => p.catch((e) => { log.warn(`[bank-match] read ${what}`, e && e.status ? e.status : "error"); return []; });
  const strict = (p) => p;
  const enc = (s) => encodeURIComponent(String(s));
  const NOT_CARD = "or=(pay_channel.is.null,pay_channel.neq.groble)";   // 카드 결제 신청은 통장 입금의 짝이 아니다
  const isoNow = () => new Date(now()).toISOString();
  const bootAt = now();
  const busy = new Map();    // 지금 버튼을 처리하는 입금 번호 → 시작 시각
  // 판정 · 반영 · 카드 승인을 한 번에 하나씩 — 앞의 것이 쓴 돈을 뒤의 것이 보고 정하게(같은 순간에 온 입금 둘 · 카드와 DM 버튼을 함께 누름)
  let tail = null;
  async function oneByOne(fn) {
    const prev = tail;
    const run = (async () => {
      if (prev) { let timer; await Promise.race([prev.catch(() => {}), new Promise((r) => { timer = setTimeout(r, LANE_MS); })]); clearTimeout(timer); }
      return fn();
    })();
    tail = run;
    try { return await run; } finally { if (tail === run) tail = null; }
  }
  const ALERT_COLS = "id,account_key,amount,counterparty,direction,occurred_at,posted_at,received_at,match_status,match_kind,match_ref,notified_at,notify_failed_at";
  const readAlert = async (id) => (await sbSelect("bank_alerts", `select=${ALERT_COLS}&id=eq.${Number(id)}&limit=1`))[0] || null;
  // 신청의 지금 상태 — 못 읽으면 null
  const requestStatus = async (id) => { try { return ((await sbSelect("payment_requests", `select=id,status&id=eq.${Number(id)}&limit=1`))[0] || {}).status || null; } catch (_) { return null; } };

  // 이미 다른 입금에 이어진 신청 번호들 — 입금 한 건은 신청 하나에만 잇는다
  async function linkedTo(ids, exceptAlertId = 0) {
    const want = [...new Set(ids.map(Number).filter((n) => n > 0))];
    if (!want.length) return new Set();
    const rows = await sbSelect("bank_alerts", `select=id,match_ref&match_kind=eq.payment_request&match_ref=in.(${want.join(",")})&limit=200`);
    return new Set(rows.filter((r) => Number(r.id) !== Number(exceptAlertId)).map((r) => Number(r.match_ref)));
  }
  async function freeRequests(rows, alert) {
    const used = await linkedTo(rows.map((r) => r.id), alert && alert.id).catch((e) => { log.warn("[bank-match] read linked", e && e.status ? e.status : "error"); return new Set(); });
    return rows.filter((r) => !used.has(Number(r.id)) && !isBankMade(r));       // 통장이 만든 신청은 그 입금의 것이다 — 짝 후보가 아니다
  }

  // 한 사람의 입금과 신청 모으기(§9.45.8) — 읽기에 실패하면 던진다(모르는 채로 넣지 않는다)
  //   names = 이 사람을 가리키는 이름들(명부 이름 · 별칭 · 디코 닉은 sid 로 더 읽는다) · 신청은 명부 번호가 달라도 이름이나 적은 입금자 이름이 같으면 본다
  //   strangerAmount > 0 이면 이름이 달라도 금액이 같은 포인트 신청까지(명부에 없는 이름의 입금 — 가족이 보냈을 수 있다)
  const REQ_COLS = "select=id,status,kind,amount,games,created_at,decided_at,pay_channel,student_id,student_name,memo,requested_by";
  async function ledger({ sid = 0, names = [], since, exceptAlert = 0, strangerAmount = 0 }) {
    const from = new Date(since).toISOString(), decided = new Date(since - WIDE_MS).toISOString();
    const [mine, pending, recent, alerts, self, aliases] = await Promise.all([
      sid ? sbSelect("payment_requests", `${REQ_COLS}&student_id=eq.${sid}&status=in.(pending,approved)&order=id.desc&limit=50`) : [],
      sbSelect("payment_requests", `${REQ_COLS}&status=eq.pending&order=id.desc&limit=500`),
      sbSelect("payment_requests", `${REQ_COLS}&status=eq.approved&decided_at=gte.${decided}&order=id.desc&limit=500`),
      sbSelect("bank_alerts", `select=${ALERT_COLS}&direction=eq.in&received_at=gte.${from}&order=id.desc&limit=500`),
      sid ? sbSelect("students", `select=id,name,discord_nick&id=eq.${sid}&limit=1`) : [],
      sid ? sbSelect("student_aliases", `select=alias&student_id=eq.${sid}&limit=50`) : [],
    ]);
    const all = [...names, ...self.flatMap((s) => [s.name, String(s.discord_nick || "").replace(/#\d+$/, "")]), ...aliases.map((a) => a.alias)].filter(Boolean);
    const rows = new Map(mine.map((r) => [Number(r.id), r]));
    for (const r of [...pending, ...recent]) {
      if (rows.has(Number(r.id))) continue;
      if (all.some((n) => nameScore(n, depositorName(r)) === 2)) rows.set(Number(r.id), r);
      else if (strangerAmount > 0 && Number(r.amount) === strangerAmount && isPoints(r.kind) && byTransfer(r) && !isBankMade(r)) rows.set(Number(r.id), { ...r, stranger: true });
    }
    const linked = await linkedTo([...rows.keys()], exceptAlert);
    const named = (a) => !!a.counterparty && nameVariants(a.counterparty).some((v) => all.some((n) => nameScore(v, n) === 2));
    const counted = alerts.filter((a) => a.match_status && Number(a.id) !== Number(exceptAlert));       // 묻는 중 · 「같은 입금」은 돈으로 세지 않는다
    // 반려 · 무효가 된 신청에 이어진 입금은 다시 쓸 수 있는 돈이다
    const lost = [...new Set(counted.filter((a) => a.match_kind === "payment_request" && !rows.has(Number(a.match_ref)) && named(a)).map((a) => Number(a.match_ref)))];
    const dead = new Set((lost.length ? await sbSelect("payment_requests", `select=id,status&id=in.(${lost.join(",")})&status=in.(rejected,void)`) : []).map((q) => Number(q.id)));
    const spent = new Set([...mine, ...recent].filter((r) => r.status === "approved" && isBankMade(r)).map((r) => Number(String(r.requested_by).slice(5))));
    const money = counted.filter((a) => {
      if (spent.has(Number(a.id))) return false;
      if (!a.match_kind) return named(a);
      if (a.match_kind !== "payment_request") return false;
      const q = rows.get(Number(a.match_ref));
      return q ? q.status === "pending" : dead.has(Number(a.match_ref));
    });
    const list = [...rows.values()].sort((a, b) => a.id - b.id);
    const bare = list.filter((r) => r.status === "approved" && byTransfer(r) && !isBankMade(r) && !linked.has(Number(r.id)));
    return { rows: list, linked, money, bare, loose: counted.filter((a) => !a.match_kind && !named(a)) };
  }
  // 이 입금의 포인트가 이미 들어갔을 수 있는 신청들 — 다른 입금이 갚지 못한 「먼저 쓴 신청」 가운데 이 입금의 돈일 수 있는 것
  async function look(person, alert, { except = 0, points = true } = {}) {
    const at = Date.parse(alert.received_at || "") || now();
    const L = await ledger({ ...person, since: Math.min(at, now()) - WIDE_MS - WINDOW_MS, exceptAlert: alert.id });
    const left = settleUp(L.bare.filter((r) => Number(r.id) !== Number(except)), L.money, 0, await lessonPrices()).left
      .filter((r) => (couldBe(r, alert) || madeAfter(r, alert)) && (points || Number(r.amount) === Number(alert.amount)));
    return { ...L, left };
  }

  // 이 입금을 새로 넣기 전에 볼 신청들(§9.45.8 ①)
  //   · 이 입금의 포인트가 이미 들어갔을 수 있는 신청(look)
  //   · 대기 중 포인트 신청(금액 무관 · 다른 입금에 이어진 것은 뺌) · 같은 금액 신청(대기 · 14일 안 승인) — 이 입금이 만들다 만 신청은 뺀다
  //   · confirmedNew(원장이 「새 입금」을 누른 줄)이면 다른 입금으로 갚은 승인 신청은 다시 묻지 않는다
  async function conflictsFor(student, alert, product, confirmedNew = false) {
    const sid = Number(student.id) > 0 ? Number(student.id) : 0, points = !!product && isPoints(product.kind);
    const L = await look({ sid, names: [student.name, ...nameVariants(alert.counterparty)], strangerAmount: sid || !points ? 0 : Number(alert.amount) }, alert, { points });
    const used = new Set(L.left.map((r) => Number(r.id)));
    const hit = L.rows.filter((r) => {
      if (r.requested_by === `bank:${alert.id}`) return false;
      const same = Number(r.amount) === Number(alert.amount), free = !L.linked.has(Number(r.id));
      if (r.stranger) return r.status === "pending" ? free && now() - Date.parse(r.created_at || "") <= WIDE_MS : used.has(Number(r.id));
      if (r.status === "pending") return same || (points && isPoints(r.kind) && byTransfer(r) && free);
      return used.has(Number(r.id)) || (same && !confirmedNew && now() - Date.parse(r.decided_at || r.created_at || "") <= WIDE_MS);
    });
    return { conflicts: hit, sig: sigOf(hit), studentId: sid, studentName: student.name, product };
  }
  // 위 + 신청에 이 입금자 이름을 적은 다른 수강생에게도 넣을 수 있게(각자 본 신청 목록을 버튼에 싣는다)
  async function askFor(student, alert, product, confirmedNew = false) {
    const c = await conflictsFor(student, alert, product, confirmedNew), alts = new Map();
    for (const r of c.conflicts) if (!r.stranger && Number(r.student_id) > 0 && Number(r.student_id) !== c.studentId) alts.set(Number(r.student_id), r.student_name);
    c.alts = [];
    for (const [id, name] of [...alts].slice(0, 2)) c.alts.push({ id, name, sig: (await conflictsFor({ id, name }, alert, product, confirmedNew)).sig });
    return c;
  }

  // 신청을 승인하기 앞(§9.45.8 ②) — { warn:false, link } | { warn:true, latest, lines, link }
  //   link = 이 신청의 입금으로 보이는 줄 → 승인 뒤 잇는다. 신청 둘 · 입금 둘이면 하나씩 이어진다.
  async function approvalGuard(q, studentId) {
    if (!q || !isPoints(q.kind) || !byTransfer(q)) return { warn: false, link: null };
    try {
      const made = Date.parse(q.created_at || "") || now(), rid = Number(q.id), at = now();
      const L = await ledger({ sid: Number(studentId) || 0, names: [depositorName(q), declaredDepositor(q)], since: Math.min(made, at - WIDE_MS) - WINDOW_MS });
      const { free, taken, left } = settleUp(L.bare.filter((r) => Number(r.id) !== rid), L.money, rid, await lessonPrices());
      const mine = (a) => Number(a.match_ref) === rid || (Number(a.amount) === Number(q.amount) && Date.parse(a.received_at || "") >= made - WINDOW_MS);
      const got = free.find((a) => Number(a.match_ref) === rid) || free.find(mine);
      const later = got && left.find((r) => madeAfter(r, got));                 // 이 돈을 두고 나중에 따로 승인한 신청 — 이 돈으로 이미 들어갔을 수 있다
      if (got && !later) return { warn: false, link: Number(got.match_ref) === rid ? null : Number(got.id) };
      if (later) taken.push({ r: later, a: got });
      // 이 신청의 돈이 안 보인다 — 최근 들어간 포인트가 있으면 묻는다
      //   14일 안에 승인한 것(입금으로 넣은 것 · 입금이 안 보이는 계좌이체 승인 — 알림이 늦게 올 수 있어 금액이 달라도) · 이 신청의 돈을 먼저 썼을 수 있는 것
      const took = taken.filter((x) => mine(x.a)), tookIds = new Set(took.map((x) => Number(x.r.id))), seenMoney = new Set(taken.map((x) => Number(x.r.id)));
      const done = L.rows.filter((r) => {
        if (r.status !== "approved" || !isPoints(r.kind) || Number(r.id) === rid) return false;
        const age = at - Date.parse(r.decided_at || r.created_at || ""), paid = isBankMade(r) || L.linked.has(Number(r.id)) || seenMoney.has(Number(r.id));
        return tookIds.has(Number(r.id)) || (age <= WIDE_MS && (paid || byTransfer(r)));
      });
      if (!done.length) return { warn: false, link: null };
      const lines = ["**승인 전에 확인해 주세요** — 최근에 이미 들어간 포인트가 있어요"];
      for (const r of done.slice(-MAX_HINTS)) lines.push(`· 들어간 포인트: 결제 신청 #${r.id} · ${won(r.amount)}${r.games ? ` · ${r.games}P` : ""} · ${kstHm(r.decided_at || r.created_at)}`
        + (Number(r.student_id) && Number(r.student_id) !== Number(studentId) ? ` · ${r.student_name}` : "") + (isBankMade(r) || L.linked.has(Number(r.id)) ? "" : " · 입금 알림 없이 승인"));
      lines.push(`· 지금 신청: #${q.id} · ${won(q.amount)}${q.games ? ` · ${q.games}P` : ""} · ${took.length ? `입금 알림 #${took[0].a.id} 은 먼저 승인한 신청 #${took[0].r.id} 의 돈일 수 있어요` : "짝이 되는 입금 알림 없음"}`);
      const loose = L.loose.filter((a) => Number(a.amount) === Number(q.amount) && Date.parse(a.received_at || "") >= made - WINDOW_MS);
      if (loose.length) lines.push(`· 이름이 다른 같은 금액 입금: ${loose.slice(0, 3).map((a) => `알림 #${a.id}`).join(", ")}`);
      lines.push("같은 돈이면 반려 · 따로 들어온 돈이면 「따로 들어온 돈이 맞아요」를 눌러 주세요");
      const own = took.find((x) => Number(x.a.match_ref) !== rid && Number(x.a.amount) === Number(q.amount));
      return { warn: true, latest: Math.max(...done.map((r) => Number(r.id))), lines, link: own ? Number(own.a.id) : null };
    } catch (e) {
      log.warn("[bank-match] guard", e && e.status ? e.status : "error");
      return { warn: true, latest: 0, link: null, lines: ["**승인 전에 확인해 주세요** — 최근 입금 기록을 못 읽어서 이미 들어간 포인트가 있는지 모르겠어요", "통장과 결제 기록을 보고 눌러 주세요"] };
    }
  }
  // 신청 카드의 승인(server.js) — 확인 → 승인(patch) → 입금 줄 잇기를 한 묶음으로. sure = 원장이 「따로 들어온 돈이 맞아요」를 누를 때 본 번호
  //   → { guard } 물어봐야 함 · { patched } 승인 시도한 결과(빈 배열 = 그 사이 처리됨). patch 가 던지면 그대로 던진다
  //   sameDay = 입금 줄을 이은 뒤에도 화면에 보인 결제한 날 그대로인가(§9.91.8). 아니면 승인하지 않고 { redo } — 이은 채로 두고 새 날을 다시 보인다
  async function approveCard(q, studentId, { sure = null, patch, sameDay = null }) {
    return oneByOne(async () => {
      const guard = await approvalGuard(q, studentId);
      // 같은 버튼을 거의 같은 때 두 번 — 앞의 누름이 이미 승인했으면 여기서 끝난다(다른 입금까지 이 신청에 이으면 그 돈이 못 들어간다).
      //   입금 기록을 읽은 뒤에 본다: 지금도 대기 중이면 위에서 읽은 기록도 승인 전 것이다. 못 읽었으면 넣지 않고 다시 누르게 한다
      if ((await requestStatus(q.id)) !== "pending") return { patched: [] };
      if (guard.warn && !(sure != null && Number(sure) === guard.latest)) return { guard };
      const linked = !!(guard.link && sameDay) && await linkAlert(guard.link, q.id);
      const same = !sameDay || await sameDay();                 // 이을 것이 없어도 본다 — 앞의 누름이 방금 이어서 날이 바뀌었을 수 있다
      const patched = same ? await patch() : [];
      if (Array.isArray(patched) && patched.length) { if (guard.link && !sameDay) await linkAlert(guard.link, q.id); return { patched }; }
      // 못 넣었는데 그 사이 다른 서버가 다른 입금으로 승인했으면, 방금 이은 입금은 따로 들어온 돈이다 — 풀고 다시 알린다
      if ((await requestStatus(q.id)) === "approved") {
        if (linked && (await linkedTo([q.id], guard.link).catch(() => new Set())).has(Number(q.id))) await unlink(guard.link, q.id, "none", { notify_failed_at: isoNow() });
        return { patched: [] };
      }
      return same ? { patched } : { redo: true };
    });
  }
  // 입금 줄을 승인한 신청에 잇는다 — 비어 있거나 아직 승인 안 된 다른 신청에 이어져 있을 때만
  async function linkAlert(alertId, requestId) {
    const id = Number(alertId), rid = Number(requestId);
    if (!(id > 0)) return false;
    const to = { match_status: "matched", match_kind: "payment_request", match_ref: rid };
    try {
      let ok = ((await sbPatch("bank_alerts", `id=eq.${id}&match_kind=is.null`, to)) || []).length > 0;
      if (!ok) {
        const a = await readAlert(id), was = Number(a && a.match_ref);
        if (!a || a.match_kind !== "payment_request" || was === rid) return was === rid;
        if (!["pending", "rejected", "void"].includes(await requestStatus(was))) return false;
        ok = ((await sbPatch("bank_alerts", `id=eq.${id}&match_kind=eq.payment_request&match_ref=eq.${was}`, to)) || []).length > 0;
      }
      if (ok) await dropOwn(id, rid);
      return ok;
    } catch (e) { log.warn("[bank-match] link", e && e.status ? e.status : "error"); return false; }
  }

  // 이 입금이 만든 신청(requested_by = bank:<알림>) — 만든 직후 서버가 꺼지면 입금 줄에 안 이어진 채 남는다(카드도 없다)
  const ownRequests = (alertId) => sbSelect("payment_requests", `select=id,status,student_id,kind,amount,games&requested_by=eq.bank:${Number(alertId)}&status=in.(pending,approved)&order=id.asc&limit=10`);
  const dropOwn = (alertId, keep = 0) => sbPatch("payment_requests", `requested_by=eq.bank:${Number(alertId)}&status=eq.pending&id=neq.${Number(keep)}`, { status: "void", decided_by: `bank:${Number(alertId)}`, decided_at: isoNow() });
  // 안 이어진 입금 줄에 그런 신청이 있으면 잇는다 — 잇기만 하고 승인하지 않는다. 읽기 · 쓰기에 실패하면 던진다
  async function adopt(row) {
    if (row.match_kind) return row;
    const own = await ownRequests(row.id), q = own.find((x) => x.status === "approved") || own[0];
    if (!q) return row;
    const to = { match_status: "matched", match_kind: "payment_request", match_ref: Number(q.id) };
    const got = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&match_kind=is.null`, to);
    if (!got || !got.length) return (await readAlert(row.id)) || row;
    if (own.length > 1) await dropOwn(row.id, q.id);
    log.log(`[bank-match] id=${row.id} adopt payreq#${q.id}`);
    return { ...row, ...to };
  }

  async function candidates(alert, { windowMs = WINDOW_MS } = {}) {
    const at = Date.parse(alert.occurred_at || alert.posted_at || "") || now();
    const since = new Date(at - windowMs).toISOString();
    const amt = Number(alert.amount);
    const levelFee = await fee();
    const [pr, ia, co] = await Promise.all([
      safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,games,created_at,memo,student_id,requested_by&status=eq.pending&amount=eq.${amt}&created_at=gte.${since}&${NOT_CARD}&limit=20`), "payment_requests"),
      levelFee === amt
        ? safe(sbSelect("intake_applications", `select=id,real_name,display_name,created_at&status=in.(booked,tested)&deposit_confirmed_at=is.null&created_at=gte.${since}&limit=20`), "intake")
        : Promise.resolve([]),
      // /go 상담(registered_by go)은 결제 요청(대기)이 같은 손님 짝으로 이미 있다 — 같은 사람이 두 후보로 잡히면 「multiple」이 된다(§9.49)
      safe(sbSelect("consults", `select=id,student_name,kind,fee,created_at,depositor_name,charge_type&paid_status=eq.unpaid&fee=eq.${amt}&created_at=gte.${since}&or=(registered_by.is.null,registered_by.neq.go)&limit=20`), "consults"),
    ]);
    // 사이트 신청서(/api/apply)로 들어온 레벨 테스트는 금액 칸이 비어 있다(fee 0) — 레벨 테스트비와 같은 입금이면 후보에 넣는다(§9.55 · 오너 11/3 「입금주셨으니 가장 우선」)
    const site = levelFee === amt && amt > 0
      ? await safe(sbSelect("consults", `select=id,student_name,kind,fee,created_at,depositor_name,charge_type&paid_status=eq.unpaid&fee=eq.0&source=eq.site&or=(registered_by.is.null,registered_by.eq.${HELD_BY})&kind=eq.consult&created_at=gte.${since}&limit=20`), "consults(site)")
      : [];
    for (const r of site) if (!co.some((x) => x.id === r.id)) co.push(r);
    return [
      ...(await freeRequests(pr, alert)).map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, games: r.games, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null })),
      ...ia.map((r) => ({ kind: "intake", id: r.id, name: r.display_name ? `${r.real_name || ""}(${r.display_name})` : r.real_name, amount: amt, created_at: r.created_at, product: "레벨 테스트" })),
      ...co.filter((r) => !isFree(r)).map((r) => ({ kind: "consult", id: r.id, name: r.student_name, amount: Number(r.fee) || amt, created_at: r.created_at, product: Number(r.fee) ? (r.kind || "상담") : "사이트 레벨 테스트 신청",
        ...(r.depositor_name ? { code: consultCode(r.id) } : {}) })),
    ];
  }

  // 담당 이름표 — staff id → 이름(없으면 빈 Map)
  async function staffNames(ids) {
    const want = [...new Set(ids.filter((x) => Number.isInteger(Number(x)) && Number(x) > 0).map(Number))];
    if (!want.length) return new Map();
    const rows = await safe(sbSelect("staff", `select=id,name&id=in.(${want.join(",")})`), "staff");
    return new Map(rows.map((s) => [Number(s.id), s.name]));
  }

  // 명부 이름 · 디코 닉 · 별칭 정확 일치(합친 행 제외 · 상태 무관 — 수료 · 보류가 정답인 재등록이 있다) → [{ id, name, status, trainer_id, trainerName, remain }]
  //   디코 닉은 「닉」 또는 「닉#1234」 모양 둘 다(꼬리표 뗀 「gmi폭시」 → 「폭시」 가 닉으로 잡히는 길 · 11/30 실측)
  async function studentsByName(counterparty, read = safe) {      // read = safe 면 못 읽은 것을 없는 것으로 본다 · strict 면 던진다
    const names = nameVariants(counterparty);
    if (!names.length) return [];
    const byId = new Map();
    for (const n of names) {
      for (const s of await read(sbSelect("students", `select=id,name,status,trainer_id&name=eq.${enc(n)}&merged_into=is.null&limit=10`), "students")) byId.set(Number(s.id), s);
      for (const s of await read(sbSelect("students", `select=id,name,status,trainer_id&or=(discord_nick.eq.${enc(n)},discord_nick.ilike.${enc(n + "#*")})&merged_into=is.null&limit=10`), "students(nick)")) byId.set(Number(s.id), s);
      const al = await read(sbSelect("student_aliases", `select=student_id&alias=eq.${enc(n)}&limit=10`), "aliases");
      const extra = [...new Set(al.map((a) => Number(a.student_id)))].filter((id) => id > 0 && !byId.has(id));
      if (extra.length) for (const s of await read(sbSelect("students", `select=id,name,status,trainer_id&id=in.(${extra.join(",")})&merged_into=is.null`), "students(alias)")) byId.set(Number(s.id), s);
    }
    const list = [...byId.values()].sort((a, b) => a.id - b.id);
    const tn = await staffNames(list.map((s) => s.trainer_id));
    const remain = new Map((await lowRemaining()).map((r) => [Number(r.id), Number(r.remain)]));
    return list.map((s) => ({ id: Number(s.id), name: s.name, status: s.status, trainer_id: s.trainer_id || null, trainerName: tn.get(Number(s.trainer_id)) || null,
      remain: remain.has(Number(s.id)) ? remain.get(Number(s.id)) : null }));
  }

  // 이 입금자 이름을 적은 결제 신청(대기 · 14일 안 승인) → 그 신청의 수강생(via = 신청 번호들). 명부에 이름이 없을 때만 본다 — 자동 반영은 하지 않는다
  async function declaredRequests(alert, at) {
    const names = nameVariants(alert.counterparty);
    const L = await ledger({ names, since: at - WIDE_MS });
    return L.rows.filter((r) => !isBankMade(r) && names.some((n) => nameScore(n, declaredDepositor(r)) === 2)
      && (r.status === "pending" || now() - Date.parse(r.decided_at || r.created_at || "") <= WIDE_MS));
  }
  async function studentsById(reqs) {
    const via = new Map();
    for (const r of reqs) if (Number(r.student_id) > 0) via.set(Number(r.student_id), [...(via.get(Number(r.student_id)) || []), r.id]);
    if (!via.size) return [];
    const list = await safe(sbSelect("students", `select=id,name,status,trainer_id&id=in.(${[...via.keys()].join(",")})&merged_into=is.null&order=id.asc`), "students(declared)");
    const tn = await staffNames(list.map((s) => s.trainer_id));
    return list.map((s) => ({ id: Number(s.id), name: s.name, status: s.status, trainer_id: s.trainer_id || null, trainerName: tn.get(Number(s.trainer_id)) || null, remain: null, via: via.get(Number(s.id)) }));
  }

  // 이름 같은 최근 14일 신청(금액 무관 · 참고용) — 상담 · 레벨 테스트 신청
  async function sameNameApplications(counterparty, at) {
    const names = nameVariants(counterparty).slice(0, 2);
    if (!names.length) return [];
    const since = new Date(at - WIDE_MS).toISOString();
    const out = [];
    for (const n of names) {
      for (const r of await safe(sbSelect("consults", `select=id,student_name,kind,fee,created_at&student_name=eq.${enc(n)}&created_at=gte.${since}&order=created_at.desc&limit=3`), "consults(name)"))
        if (!out.some((x) => x.kind === "consult" && x.id === r.id)) out.push({ kind: "consult", id: r.id, name: r.student_name, created_at: r.created_at, product: Number(r.fee) ? (r.kind || "상담") : "사이트 레벨 테스트 신청" });
      for (const r of await safe(sbSelect("intake_applications", `select=id,real_name,created_at&real_name=eq.${enc(n)}&created_at=gte.${since}&order=created_at.desc&limit=3`), "intake(name)"))
        if (!out.some((x) => x.kind === "intake" && x.id === r.id)) out.push({ kind: "intake", id: r.id, name: r.real_name, created_at: r.created_at, product: "레벨 테스트" });
    }
    return out.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  // 4순위 — 최근 7일 대기 결제 신청(금액 같음)
  async function recentRequests(alert, at) {
    const since = new Date(at - RECENT_MS).toISOString();
    const rows = await safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,games,created_at,memo,student_id,requested_by&status=eq.pending&amount=eq.${Number(alert.amount)}&created_at=gte.${since}&${NOT_CARD}&order=created_at.desc&limit=10`), "payment_requests(recent)");
    return (await freeRequests(rows, alert)).map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null }));
  }

  // 새로 팔지 않는 레슨 금액(1월 2일부터 · 신청 없이 온 것)도 같은 길로 묻는다.
  // 옛 가격 입금(§9.92) — 12월 31일까지 들어온 돈은 종전대로(명부 한 명이면 저절로) · 그 뒤거나 시각을 못 읽었으면 저절로 넣지 않고 원장에게 묻는다(버튼은 그대로).
  function askOldPrice(inf, alert) {
    const note = inf && (oldPriceNote(alert, inf.products) || (inf.picks.some((p) => p.kind === "request") ? null : lessonStopNote(alert, inf.products)));
    if (!note) return inf;
    inf.ambiguous.push({ kind: "old_price" });
    inf.hints.push(note);
    return inf;
  }

  // 짝 없는 입금의 추론 재료 모으기 → infer()
  async function buildInference(alert, d) {
    const at = alertAt(alert, now());
    const prods = await products();
    const ctx = { products: prods, now: now() };
    if (alert.counterparty) {
      [ctx.wide, ctx.students, ctx.sameName] = await Promise.all([
        candidates(alert, { windowMs: WIDE_MS }), studentsByName(alert.counterparty), sameNameApplications(alert.counterparty, at),
      ]);
      if (!ctx.students.length) {
        try { ctx.declared = await declaredRequests(alert, at); } catch (e) { log.warn("[bank-match] read declared", e && e.status ? e.status : "error"); ctx.declared = []; }
        ctx.students = await studentsById(ctx.declared);
      }
    } else {
      ctx.recent = await recentRequests(alert, at);
      if (productFor(prods, alert.amount)) {
        const low = (await lowRemaining()).filter((r) => Number.isFinite(Number(r.remain)) && Number(r.remain) <= LOW_REMAIN)
          .sort((a, b) => Number(a.remain) - Number(b.remain) || Number(a.id) - Number(b.id)).slice(0, MAX_HINTS);
        // 잔여 목록에는 담당이 없다 — 후보 몇 명만 명부에서 담당을 읽어 「담당 ○○」를 붙인다
        const tr = low.length ? new Map((await safe(sbSelect("students", `select=id,trainer_id&id=in.(${low.map((r) => Number(r.id)).join(",")})`), "students(low)")).map((s) => [Number(s.id), s.trainer_id])) : new Map();
        const tn = await staffNames([...tr.values()]);
        ctx.low = low.map((r) => ({ id: Number(r.id), name: r.name, remain: Number(r.remain), trainer_id: tr.get(Number(r.id)) || null, trainerName: tn.get(Number(tr.get(Number(r.id)))) || null }));
      }
    }
    return askOldPrice(infer(alert, d, ctx), alert);
  }

  // 판수가 들어갈 트레이너 — ① 수강생 담당(살아 있는 staff) ② 판수 상품이고 담당 미지정이면 최근 14일 상담(trainer_id · utm_content) ·
  //   레벨 테스트 신청(preferred_trainer_id)의 활성 트레이너 ③ 없으면 원장(직강은 늘 ③ · Item #261 재발 방지)
  //   ①②에서 나온 사람이 새로 받지 않는 트레이너면(closed-trainers · §9.90) 다음 순서로 넘기지 않고 **비운다** — 원장이 버튼으로 고른다(레슨 결제만).
  async function activeStaffById(id) {
    if (!Number(id)) return null;
    const t = (await safe(sbSelect("staff", `select=id,name,active&id=eq.${Number(id)}&limit=1`), "staff(trainer)"))[0];
    return t && t.active !== false ? { id: Number(t.id), name: t.name } : null;
  }
  async function trainerFromApplication(student, alert) {
    const names = [...new Set([...nameVariants(alert && alert.counterparty), ...nameVariants(student && student.name)])].slice(0, 3);
    if (!names.length) return null;
    const since = new Date(alertAt(alert || {}, now()) - WIDE_MS).toISOString();
    for (const n of names) {
      const rows = await safe(sbSelect("consults", `select=id,trainer_id,utm_content,created_at&student_name=eq.${enc(n)}&created_at=gte.${since}&order=created_at.desc&limit=3`), "consults(trainer)");
      for (const r of rows) {
        const direct = await activeStaffById(r.trainer_id);
        if (direct) return direct;
        if (isClosedUtm(r.utm_content)) return NO_TRAINER;
        const uname = trainerNameFromUtm(r.utm_content);
        if (uname) {
          const hit = (await safe(sbSelect("staff", `select=id,name,active&role=eq.trainer&active=eq.true&name=eq.${enc(uname)}&limit=1`), "staff(utm)"))[0];
          if (hit && hit.active !== false) return { id: Number(hit.id), name: hit.name };
        }
      }
    }
    for (const n of names) {
      const rows = await safe(sbSelect("intake_applications", `select=id,preferred_trainer_id,created_at&real_name=eq.${enc(n)}&created_at=gte.${since}&order=created_at.desc&limit=3`), "intake(trainer)");
      for (const r of rows) {
        const pref = await activeStaffById(r.preferred_trainer_id);
        if (pref) return pref;
      }
    }
    return null;
  }
  const NO_TRAINER = Object.freeze({ id: null, name: UNASSIGNED_NAME });
  async function trainerFor(student, { product = null, alert = null } = {}) {
    const lesson = isLessonKind(product && product.kind);
    const assigned = await activeStaffById(student && student.trainer_id);
    if (assigned && !isClosedId(assigned.id)) return assigned;
    if (assigned && lesson) return NO_TRAINER;
    const o = (await safe(sbSelect("staff", `select=id,name&role=eq.owner&active=eq.true&order=id.asc&limit=1`), "staff(owner)"))[0];
    const lead = o ? { id: Number(o.id), name: o.name } : { id: null, name: "원장" };
    if (!lesson) return lead;
    // 담당이 없는 분 — 신청서에 적힌 사람을 보되, 새로 안 받거나 듣던 분만 받는 사람이면 그 자리에서 정한다(§9.91). 새 분은 원장.
    const hinted = product.kind === "판수" ? await trainerFromApplication(student, alert) : null;
    // 명부에 없는 새 분은 자취도 없다. 명부에 있는데 못 읽었으면(null) 비우고 원장이 고른다.
    const trace = student && Number(student.id) ? await loadTrace(sbSelect, student.id, { now: now() }).catch((e) => { log.error?.("bank_trace", e?.status || e?.message); return null; })
      : { assigned: null, trainers: new Set(), closed: false };
    const id = settleTrainer({ target: hinted && hinted.id, trace, leadId: lead.id });
    if (id == null) return NO_TRAINER;
    return hinted && id === hinted.id ? hinted : lead;
  }

  // 추정대로 반영 — 결제 신청 한 줄 만들고 바로 승인(§18d 트리거가 본표에 넣는다) · bank_alerts 줄에 짝 기록.
  //   { alertId, studentId?, newName?, requestId?, productKey?, decidedBy } → { ok, requestId, paymentId, enrollmentId, student, product, created } | { ok:false, code, why }
  //   두 번 눌러도 한 번만: 알림 줄의 match_kind 가 비어 있을 때만 진행하고, 승인 뒤 조건부로 채운다.
  async function applyInferred({ alertId, studentId = 0, newName = null, requestId = 0, productKey = null, decidedBy = "owner", seen = null, confirmedNew = false, pickedDay = null }) {
    const alert = (await safe(sbSelect("bank_alerts", `select=id,amount,counterparty,direction,occurred_at,posted_at,received_at,match_status,match_kind,match_ref&id=eq.${Number(alertId)}&limit=1`), "bank_alerts"))[0];
    if (!alert) return { ok: false, code: "no_alert", why: "알림 줄을 못 찾았어요" };
    const already = { ok: false, code: "already", why: `이미 ${KIND_LABEL[alert.match_kind] || alert.match_kind} #${alert.match_ref} 로 처리됐어요` };
    // 이 입금이 만든 신청이 승인 전에 멈춰 있으면(서버가 그때 꺼짐) 같은 신청으로만 이어서 할 수 있다
    const held = alert.match_kind === "payment_request" && Number(requestId) > 0 && Number(alert.match_ref) === Number(requestId);
    if (alert.match_kind && !held) return already;
    if (alert.direction !== "in") return { ok: false, code: "not_incoming", why: "입금 줄이 아니에요" };
    const prods = await products();
    const nowIso = new Date(now()).toISOString();
    const paidOn = kstDate(alertAt(alert, now()));

    // ① 대기 결제 신청 승인(2 · 4순위) — 명부 번호가 없으면 이름 정확 일치 한 명으로 잇는다
    if (Number(requestId) > 0) {
      const q = (await safe(sbSelect("payment_requests", `select=id,status,student_id,student_name,kind,amount,games,trainer_id,requested_by,pay_channel,hold_note,memo,paid_on,quantity&id=eq.${Number(requestId)}&limit=1`), "payment_requests(one)"))[0];
      if (!q) return { ok: false, code: "no_request", why: "결제 신청을 못 찾았어요" };
      const own = q.requested_by === `bank:${alert.id}`;
      if (held && !(own && q.status === "pending")) return already;
      if (q.status !== "pending") return { ok: false, code: "not_pending", why: `결제 신청 #${q.id} 은 이미 ${q.status === "approved" ? "승인했어요. 이 입금이 그 신청의 돈이면 더 할 일이 없어요" : "반려했어요. 이 입금은 직접 처리해 주세요"}` };
      if (Number(q.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "신청 금액과 입금 금액이 달라요. 직접 처리해 주세요" };
      const stop = requestStop(q);
      if (stop) return { ok: false, code: "stopped", why: stop };
      const pass = passOfRequest(q);
      if (pass && needDay(q)) return { ok: false, code: "stopped", why: "결제한 날을 아직 몰라요. 결제 신청 카드에서 결제한 날을 적고 승인해 주세요" };
      try { if ((await linkedTo([q.id], alert.id)).size) return { ok: false, code: "linked", why: `결제 신청 #${q.id} 에는 다른 입금이 이미 이어져 있어요` }; }
      catch (_) { return { ok: false, code: "read_failed", why: "입금 기록을 못 읽었어요" }; }
      let sid = Number(q.student_id) || 0;
      if (!sid) {
        const studs = await studentsByName(q.student_name);
        if (studs.length !== 1) return { ok: false, code: "unlinked", why: studs.length ? "같은 이름이 명부에 여럿이라 결제 신청 카드에서 대상을 골라 승인해 주세요" : "명부에 없는 이름이라 결제 신청 카드에서 승인해 주세요" };
        sid = studs[0].id;
      }
      let spent;                                               // 먼저 승인한 신청의 돈이 늦게 알려진 것일 수 있나
      try { spent = (await look({ sid, names: [depositorName(q), ...nameVariants(alert.counterparty)] }, alert, { except: q.id, points: isPoints(q.kind) })).left; }
      catch (e) { log.warn("[bank-match] look", e && e.status ? e.status : "error"); return { ok: false, code: "read_failed", why: "지난 결제 신청을 못 읽어서 넣지 않았어요" }; }
      if (spent.length && sigOf(spent) !== seen) return { ok: false, code: "conflict", why: "먼저 승인한 결제 신청이 있어요", conflicts: spent, pend: [q], sig: sigOf(spent) };
      const student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${sid}&limit=1`), "students(one)"))[0];
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
      let setDay = null;                                       // 고른 날 적기 — 입금 줄을 잡은 쪽만 한다(approve). 거의 같은 때 다른 날을 누른 쪽이 승인 뒤에 날을 바꾸지 못하게
      // 입금 시각을 못 읽었고 신청한 날과 알림이 온 날의 규칙이 갈리면 원장이 고를 때까지 승인하지 않는다(§9.91.8) — 고른 날은 승인 화면과 같은 기록으로 남는다
      try {
        const d = await dayOf({ sbSelect }, q);
        const split = d && d.from !== "owner" ? payDayOf(q, d.day, alert).split : null;
        // 고른 뒤 승인이 막혀 다른 날을 다시 고르면 마지막에 고른 날로 적는다 — 은행이 적은 시각이 있으면 고르는 버튼이 없었으니 그대로 둔다
        const again = d && d.from === "owner" && pickedDay && pickedDay !== d.day && !alert.occurred_at;
        if (split && !split.includes(pickedDay)) return { ok: false, code: "pick_day", split, pass, requestId: Number(q.id), why: "통장에 들어온 시각을 못 읽어서 결제한 날을 정하지 못했어요" };
        if (split || again) setDay = async () => {
          try {
            const set = await fixPaidOn({ sbSelect, sbInsert, sbPatch, today: kstDate(now()) }, q.id, pickedDay, { id: decidedBy, name: "owner" });
            return set.ok ? null : { ok: false, code: "day_failed", why: `결제한 날을 적지 못했어요(${set.text})` };
          } catch (e) { log.warn("[bank-match] day", e && e.status ? e.status : "error"); return { ok: false, code: "day_failed", why: "결제한 날을 읽거나 적지 못했어요" }; }
        };
      } catch (e) { log.warn("[bank-match] day", e && e.status ? e.status : "error"); return { ok: false, code: "day_failed", why: "결제한 날을 읽거나 적지 못했어요" }; }
      // 신청에 새로 받지 않는 트레이너가 적혀 있으면 승인 전에 비운다(§9.90) — 대기 중일 때만. 못 비우면 승인도 안 한다.
      const cleared = clearedTrainer(q);
      if ("trainer_id" in cleared) {
        const rows = await sbPatch("payment_requests", `id=eq.${Number(q.id)}&status=eq.pending`, cleared).catch(() => null);
        if (!rows || !rows.length) return { ok: false, code: "clear_failed", why: "담당 칸을 비우지 못했어요" };
        Object.assign(q, cleared);
      }
      // 금액이 같은 상품이 둘일 수 있다(150,000 = 레슨 30회 · 직강 8시간 방송 안 나감) — 신청에 적힌 종류가 먼저다
      const same = prods.filter((p) => Number(p.amount) === Number(q.amount));
      const product = (pass && { key: null, label: `이무리 직강 ${pass.hours}시간${pass.offAir ? "(방송 안 나감)" : ""}`, kind: q.kind, games: 0 }) || same.find((p) => p.kind === q.kind) || same[0] || { key: null, label: q.kind, kind: q.kind, games: q.games || 0 };
      return approve(alert, q.id, student, product, { decidedBy, nowIso, created: false, trainerId: q.trainer_id || null, fresh: own, setDay });
    }

    // ② 명부 수강생 · 새 수강생 + 정가표 상품(3 · 4순위)
    const product = prods.find((p) => p.key === productKey);
    if (!product) return { ok: false, code: "no_product", why: "정가표에 없는 상품이에요. 직접 처리해 주세요" };
    if (Number(product.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "상품 금액과 입금 금액이 달라요. 직접 처리해 주세요" };
    let student = null, created = false, open = [];      // open = 원장이 보고도 반영을 누른 대기 신청
    const confirmFirst = async (who) => {
      let c;
      try { c = await askFor(who, alert, product, confirmedNew); }
      catch (e) { log.warn("[bank-match] conflicts", e && e.status ? e.status : "error"); return { ok: false, code: "read_failed", why: "지난 결제 신청을 못 읽어서 넣지 않았어요" }; }
      if (!c.conflicts.length || c.sig === seen) { open = c.conflicts.filter((r) => r.status === "pending"); return null; }
      return { ok: false, code: "conflict", why: "확인할 결제 신청이 있어요", ...c };
    };
    if (Number(studentId) > 0) {
      student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${Number(studentId)}&merged_into=is.null&limit=1`), "students(one)"))[0] || null;
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
      const stop = await confirmFirst(student);
      if (stop) return stop;
    } else {
      const name = String(newName || "").trim().slice(0, NAME_MAX);
      if (name.length < 2) return { ok: false, code: "no_name", why: "새 수강생 이름이 없어요" };
      let same;                                              // 명부를 못 읽었는데 새로 만들면 같은 사람이 두 줄이 된다
      try { same = await studentsByName(name, strict); }
      catch (e) { log.warn("[bank-match] read students", e && e.status ? e.status : "error"); return { ok: false, code: "read_failed", why: "명부를 못 읽어서 넣지 않았어요" }; }
      if (same.length) return { ok: false, code: "name_exists", why: `같은 이름이 명부에 있어요: ${same.map((s) => `#${s.id}`).join(", ")}` };
      const stop = await confirmFirst({ id: 0, name });      // 명부 행을 만들기 전에 본다
      if (stop) return stop;
      try {
        student = await sbInsert("students", { name, status: "prospect", note: `통장 알림 #${alert.id} 추론 · 새 수강생` });
        created = true;
        log.log(`[bank-match] alert=${alert.id} prospect #${student && student.id}`);
      } catch (e) { log.warn("[bank-match] prospect", e && e.status ? e.status : "error"); return { ok: false, code: "insert_failed", why: "예비 수강생 등록이 안 됐어요" }; }
    }
    const games = product.kind === "판수" && product.games > 0 ? product.games : null;
    let req = null;                                          // 앞에 만들다 만 신청이 이것과 같으면 이어서 쓰고, 다르면 거둔다
    try {
      const own = await ownRequests(alert.id);
      req = own.find((x) => x.status === "approved") || own.find((x) => Number(x.student_id) === Number(student.id) && x.kind === product.kind && Number(x.games || 0) === Number(games || 0)) || null;
      if (own.length > (req ? 1 : 0)) await dropOwn(alert.id, req ? req.id : 0);
    } catch (e) { log.warn("[bank-match] own", e && e.status ? e.status : "error"); return { ok: false, code: "read_failed", why: "지난 결제 신청을 못 읽어서 넣지 않았어요" }; }
    if (req && req.status === "approved") { await adopt(alert).catch(() => {}); return { ok: false, code: "already", why: `이미 결제 신청 #${req.id} 로 처리됐어요` }; }
    const tr = await trainerFor(student, { product, alert });
    if (!req) try {
      req = await sbInsert("payment_requests", {
        status: "pending", student_id: student.id, student_name: student.name, trainer_id: tr.id, trainer_name: tr.name,
        kind: product.kind, amount: Number(alert.amount), games, quantity: 1,
        paid_on: paidOn, pay_channel: "transfer",
        memo: `통장 알림 #${alert.id} 추론${alert.counterparty ? ` · 입금자 ${alert.counterparty}` : ""}${product.legacyUntil ? " · 옛 가격" : ""}`,
        requested_by: `bank:${alert.id}`,
      });
    } catch (e) { log.warn("[bank-match] request", e && e.status ? e.status : "error"); return { ok: false, code: "insert_failed", why: "결제 신청 줄을 못 만들었어요" }; }
    if (created && tr.id) { try { await sbPatch("students", `id=eq.${student.id}&status=eq.prospect`, { trainer_id: tr.id }); } catch (_) {} }
    const done = await approve(alert, req.id, student, product, { decidedBy, nowIso, created, trainerId: tr.id || null, fresh: true });
    return done.ok && open.length ? { ...done, open } : done;
  }

  // bank_alerts 줄을 먼저 잡고(짝 기록) → 승인(status → approved · §18d) → 본표 번호 다시 읽기
  //   잡기를 앞에 두는 까닭: 버튼 두 번이 겹쳐도 입금 한 줄은 한 신청만 승인한다. 승인이 안 되면 잡은 줄을 놓는다.
  //   답을 못 받았을 때(통신 끊김)는 짐작하지 않고 DB 를 다시 읽는다. 신청을 거둔 것이 확인될 때만 줄을 놓는다 — 늦게 승인되면 두 번 들어간다.
  //   fresh = 이 입금 때문에 만든 신청(카드가 따로 없다) — 못 넣으면 대기로 남기지 않고 거둔다
  //   setDay = 잡은 뒤 승인 앞에 고른 결제한 날을 적는다. 못 적으면 { ok:false } — 승인하지 않고 방금 잡은 줄을 놓는다
  async function approve(alert, requestId, student, product, { decidedBy, nowIso, created, trainerId = null, fresh = false, setDay = null }) {
    const rid = Number(requestId);
    const held = alert.match_kind === "payment_request" && Number(alert.match_ref) === rid;
    const dropFresh = async () => {
      if (!fresh) return false;
      try { return ((await sbPatch("payment_requests", `id=eq.${rid}&status=eq.pending`, { status: "void", decided_by: `bank:${alert.id}`, decided_at: nowIso })) || []).length > 0; }
      catch (e) { log.warn("[bank-match] drop", e && e.status ? e.status : "error"); return false; }
    };
    const release = () => unlink(alert.id, rid, held ? "none" : alert.match_status || "none");
    if (!held) {
      let claimed = false;
      try {
        claimed = ((await sbPatch("bank_alerts", `id=eq.${Number(alert.id)}&match_kind=is.null`, { match_status: "matched", match_kind: "payment_request", match_ref: rid })) || []).length > 0;
        if (!claimed) {
          const a = await readAlert(alert.id).catch(() => null);
          // 방금 만든 신청에 다른 서버가 이어 두기만 했다(adopt) — 승인은 대기 중일 때만 되니 이어서 넣어도 한 번이다
          const mine = !!a && a.match_kind === "payment_request" && Number(a.match_ref) === rid;
          if (a && !mine) await dropFresh();
          if (!mine || !fresh) return { ok: false, code: "already", why: "이 입금은 이미 처리됐어요" };
        }
      } catch (e) {
        log.warn("[bank-match] claim-apply", e && e.status ? e.status : "error");
        const a = await readAlert(alert.id).catch(() => null);        // 답만 끊기고 DB 에는 적혔을 수 있다
        claimed = !!a && a.match_kind === "payment_request" && Number(a.match_ref) === rid;
        if (!claimed) { await dropFresh(); return { ok: false, code: "claim_failed", why: "입금 기록에 표시를 못 남겨서 넣지 않았어요" }; }
      }
    }
    const bad = setDay && await setDay();
    if (bad) { if (!held) await release(); return bad; }
    let patched;
    try { patched = await sbPatch("payment_requests", `id=eq.${rid}&status=eq.pending&hold_note=is.null`, { status: "approved", decided_by: String(decidedBy), decided_at: nowIso, student_id: student.id }); }
    catch (e) {
      const code = Number(e && e.status) || 0;
      log.warn("[bank-match] approve", code || "error");
      if (code >= 400 && code < 500 && code !== 408 && code !== 429) {     // DB 가 거부 = 승인 안 됨이 확실하다
        let why = ""; try { why = String(JSON.parse(e && e.body || "{}").message || ""); } catch (_) {}
        const dropped = await dropFresh();
        if (!fresh || dropped) await release();
        return { ok: false, code: "db_rejected", why: `DB 가 승인을 거부했어요${why ? ` — ${why.slice(0, 200)}` : ""} · ${dropped ? "만들던 신청은 거뒀어요" : `결제 신청 #${rid} 은 대기 그대로`}`, requestId: rid };
      }
      if (await dropFresh()) { await release(); return { ok: false, code: "approve_failed", why: "승인 답을 못 받아서 만들던 신청을 거뒀어요 · 넣은 포인트 없음", requestId: rid }; }
      if (await requestStatus(rid) !== "approved") return { ok: false, code: "unsure", why: `결제 신청 #${rid} 이 승인됐는지 확인을 못 했어요`, requestId: rid };
      patched = [{ id: rid }];
    }
    if (!Array.isArray(patched) || !patched.length) {
      const st = await requestStatus(rid);
      if (st && st !== "approved") await release();                  // 그 사이 승인됐으면(또는 못 읽었으면) 이은 채로 둔다
      return { ok: false, code: "not_pending", why: `결제 신청 #${rid} 은 방금 처리됐거나 승인이 멈췄어요. 그 신청 글을 확인해 주세요`, requestId: rid };
    }
    // 유료 레슨·세트 승인 시 done · paused · prospect 자동 active 전환 + trainer_id 빈칸 채움(Item #680)
    if (isEligibleKind(product.kind)) {
      await ensureStudentActiveOnPayment(
        { sbSelect, sbPatch, log },
        {
          studentId: student.id,
          kind: product.kind,
          trainerId: trainerId || null,
          currentStatus: student.status,
          currentTrainerId: student.trainer_id ?? null,
        },
      );
    } else if (student.status === "prospect") {
      // 예비 수강생은 강의·상담 승인도 정식(§9.41.4 와 같다)
      try { await sbPatch("students", `id=eq.${student.id}&status=eq.prospect`, { status: "active" }); } catch (_) {}
    }
    let paymentId = null, enrollmentId = null, paidDay = null, pass = null;
    if (product.kind === "강의" && deps.applyPass) {          // 직강 시간권이면 산 시간을 넣는다 — 못 넣어도 승인은 그대로다
      try { pass = await deps.applyPass(rid, decidedBy); } catch (e) { log.warn("[bank-match] pass", e && e.status ? e.status : "error"); }
    }
    try {
      const row = (await sbSelect("payment_requests", `select=id,kind,amount,quantity,paid_on,memo,payment_id,lesson_enrollment_id&id=eq.${Number(requestId)}&limit=1`))[0] || {};
      paymentId = row.payment_id || null; enrollmentId = row.lesson_enrollment_id || null;
      const d = await dayOf({ sbSelect }, row);
      paidDay = d ? { ...d, lesson: true, pass: passOfRequest(row) } : row.paid_on && !dayUnknown(row) ? { day: String(row.paid_on).slice(0, 10), from: "request", lesson: false } : undefined;
    } catch (_) {}
    log.log(`[bank-match] alert=${alert.id} apply payreq#${requestId} student#${student.id} pay=${paymentId || "-"} by=${decidedBy === "auto" ? "auto" : "owner"}`);
    if (deps.afterApprove) { try { await deps.afterApprove({ requestId: Number(requestId), studentId: student.id, trainerId: trainerId || null, requestedBy: `bank:${alert.id}`, kind: product.kind, games: product.games ?? null, productKey: product.key || null, productLabel: product.label || null, amount: product.amount ?? null, created }); } catch (_) {} }
    return { ok: true, requestId: Number(requestId), paymentId, enrollmentId, student: { id: student.id, name: student.name }, product, created, paidDay, ...(pass ? { pass } : {}) };
  }

  // 이어 둔 입금 줄을 놓는다 — 그 신청에 이어져 있을 때만
  async function unlink(alertId, requestId, status = "none", more = {}) {
    try { return ((await sbPatch("bank_alerts", `id=eq.${Number(alertId)}&match_kind=eq.payment_request&match_ref=eq.${Number(requestId)}`, { match_status: status, match_kind: null, match_ref: null, ...more })) || []).length > 0; }
    catch (_) { log.warn(`[bank-match] alert=${alertId} release failed`); return false; }
  }

  // 레벨 테스트비와 같은 입금 글에 입금을 기다리는 신청 단추를 단다(§9.93 · deposit-first.cjs) — pick = 이어 둔 상담 번호 · 0 짝 없음 · -1 달지 않음
  const waitingFor = async (alert, msg, pick) => (deps.levelTest && pick >= 0 ? deps.levelTest.attach({ alert, pick, ...msg }) : msg);

  // 이미 이어진 입금 줄의 실제 상태(§9.45.8) — 신청을 읽어서 말한다(읽기에 실패하면 던진다)
  //   done 들어감 · stuck 이 입금이 만든 신청이 승인 전에 멈춤 · waiting 짝 신청이 승인 전 · dropped 우리가 거둔 신청에 이어진 채 남음 · closed 반려 · paired 상담 등
  async function linkedState(row) {
    const n = Number(row.match_ref), what = `${KIND_LABEL[row.match_kind] || row.match_kind} #${n}`;
    if (row.match_kind !== "payment_request") return { state: "paired", ...(await waitingFor(row, { text: `${what} 와 짝이에요\n→ 신청 상태를 확인하고 진행해 주세요`, components: [] }, row.match_kind === "consult" ? n : -1)) };
    const q = (await sbSelect("payment_requests", `select=id,status,requested_by,decided_by&id=eq.${n}&limit=1`))[0];
    if (!q) return { state: "closed", text: `이어진 ${what} 을 못 찾았어요\n→ 통장과 결제 기록을 보고 직접 처리해 주세요`, components: [] };
    if (q.status === "approved") return { state: "done", text: `이미 ${what} 로 처리됐어요`, components: [] };
    const own = q.requested_by === `bank:${row.id}`;
    if (q.status === "pending" && own) return { state: "stuck", text: `${what} 이 승인 전에 멈췄어요 · 포인트는 아직 안 들어갔어요\n→ 맞는 입금이면 아래 승인을 눌러 주세요`, components: [{ type: 1, components: [
      { type: 2, style: 3, label: `결제 신청 #${n} 승인`, custom_id: `bankreq:${row.id}:${n}` },
      { type: 2, style: 4, label: `신청 #${n} 반려`, custom_id: `payreq_no:${n}` },
    ] }] };
    if (q.status === "pending") return { state: "waiting", text: `${what} 과 짝이에요 · 아직 승인 전이라 포인트는 안 들어갔어요\n→ 신청 카드에서 승인해 주세요`, components: [] };
    if (own && q.status === "void" && q.decided_by === `bank:${row.id}`) return { state: "dropped", text: "", components: [] };
    return { state: "closed", text: `이어진 ${what} 이 ${q.status === "rejected" ? "반려" : "무효"}된 상태예요 · 포인트는 안 들어갔어요\n→ 통장과 결제 기록을 보고 직접 처리해 주세요`, components: [] };
  }

  // 입금 줄의 지금 모습 — 이어졌으면 그 상태, 아니면 고를 버튼을 다시. 넣지 않는다(읽기에 실패하면 던진다)
  async function present(row) {
    row = await adopt(row);                                   // 만들다 만 신청이 있으면 그것부터 — 승인 버튼이 달린 모습으로
    if (row.match_kind) {
      const st = await linkedState(row);
      if (st.state !== "dropped") return { ...st, full: `💰 입금 확인 · ${headOf(row)}\n${st.text}` };
      if (!(await unlink(row.id, row.match_ref, "none", { notify_failed_at: isoNow() }))) throw new Error("release_failed");
      row = { ...row, match_status: "none", match_kind: null, match_ref: null };
    }
    const v = await judge(row, await weigh(row), { act: false });
    return { state: "open", text: v.text, full: v.text, components: v.components };
  }
  async function showAgain(alertId, why = "") {
    try {
      const row = await readAlert(alertId);
      if (!row) return { content: "입금 기록을 못 찾았어요", components: [] };
      const p = await present(row);
      return { content: `${why ? `${why}${p.state === "open" ? "\n" : " · "}` : ""}${p.text}`, components: p.components };
    } catch (e) { log.warn("[bank-match] show", e && e.status ? e.status : "error"); return { ephemeral: "입금 기록을 못 읽었어요 · 잠시 뒤 다시 눌러 주세요" }; }
  }

  // 버튼 눌림(디스코드 어댑터는 아래 handleBankButton) — { customId, userId, ownerId } → { content, components, confirm, follow? } | { ephemeral }
  //   confirm = 이 답이 화면에 닿으면 delivered(번호)로 알려 달라는 뜻 · follow = 이어서 따로 보낼 말(남은 대기 신청)
  async function onButton({ customId, userId, ownerId }) {
    const id = String(customId || "");
    const m = /^bank(ok|new|req|no|go|rep|same):(\d+)(?::(\d+))?(?::([a-z0-9]+))?(?::([0-9ap]+))?$/i.exec(id);
    if (!m) return null;
    if (!ownerId || String(userId) !== String(ownerId)) return { ephemeral: "원장만 누를 수 있어요" };
    const alertId = Number(m[2]);
    if (m[1] === "no") return { content: "직접 처리로 두었어요 · 상품 · 회차는 통장 보고 지금처럼 정하고 결제 기록은 회계 대조로", components: [], confirm: alertId };
    const mark = now();
    if (busy.has(alertId) && mark - busy.get(alertId) < BUSY_MS) return { ephemeral: "이 입금을 처리하고 있어요 · 잠시만 기다려 주세요" };
    busy.set(alertId, mark);
    try {
      const r = await press(m, alertId, String(userId));
      return r.ephemeral ? r : { ...r, confirm: alertId };
    } finally { if (busy.get(alertId) === mark) busy.delete(alertId); }
  }
  async function press(m, alertId, userId) {
    const kind = m[1], num = m[3] != null ? Number(m[3]) : 0, key = String(m[4] || "");
    if (kind === "rep" || kind === "same") return onRepeatAnswer(alertId, kind === "rep");
    const apply = (o) => oneByOne(() => applyInferred({ alertId, decidedBy: userId, ...o }));
    let r;
    if (kind === "go" && num > 0) r = await apply({ studentId: num, productKey: key, seen: m[5] || "" });
    else if (kind === "req") r = await apply({ requestId: num, seen: m[5] || null, pickedDay: /^\d{8}$/.test(key) ? key.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") : null });
    else if (kind === "ok") r = await apply({ studentId: num, productKey: key });
    else {
      const alert = (await safe(sbSelect("bank_alerts", `select=counterparty&id=eq.${alertId}&limit=1`), "bank_alerts(name)"))[0];
      const names = nameVariants(alert && alert.counterparty);
      r = await apply({ newName: names[1] || names[0] || null, productKey: key, seen: kind === "go" ? m[5] || "" : null });
    }
    if (r && r.code === "conflict") {
      const a = (await safe(sbSelect("bank_alerts", `select=amount&id=eq.${alertId}&limit=1`), "bank_alerts(amount)"))[0] || {};
      return { content: `${m[5] ? "그 사이 신청이 바뀌었어요 · 다시 확인해 주세요" : "아직 넣지 않았어요 · 한 번 더 확인해 주세요"}\n${conflictLines(a.amount, r).join("\n")}`, components: conflictButtons(alertId, r), result: r };
    }
    if (r && r.ok) return { content: `✅ 반영했어요\n${appliedLine(r)}`, components: retryRow(r.requestId, r.pass), result: r, ...(r.open ? { follow: r.open.slice(0, 3).map(openMessage) } : {}) };
    const why = (r && r.why) || "반영하지 못했어요";
    // 날을 골라야 하면 그 글에서 바로 고르게 한다 — 누르면 그날로 적고 승인까지 이어진다. 「따로 들어온 돈」을 이미 확인했으면 그때 본 신청 목록(m[5])도 버튼에 싣는다
    if (r && r.code === "pick_day") return { content: `→ ${why}. 통장에서 실제로 들어온 날을 골라 주세요\n${r.split.map((d) => `→ ${d} · ${ruleText(d, r.pass)}`).join("\n")}`, result: r,
      components: [{ type: 1, components: [...r.split.map((d) => ({ type: 2, style: 3, label: `${d} 에 들어왔어요`, custom_id: `bankreq:${alertId}:${r.requestId}:${d.replace(/-/g, "")}${m[5] ? `:${m[5]}` : ""}` })),
        { type: 2, style: 2, label: "다른 상품 · 직접 처리", custom_id: `bankno:${alertId}` }] }] };
    // 이 버튼으로는 더 할 수 없는데 입금은 남아 있을 수 있다 — 실제 상태를 읽어 보여 주고, 아직이면 고를 버튼을 다시 단다
    if (r && ["already", "not_pending", "linked", "name_exists", "unsure"].includes(r.code)) return { ...(await showAgain(alertId, r.code === "already" ? "반영 안 함" : `반영 안 함 · ${why}`)), result: r };
    // 막힌 것은 까닭과 다음에 할 일만 원장에게 보이고 버튼은 그대로 둔다 — 풀고 나서 다시 누를 수 있게
    const blocked = r && ["stopped", "amount_mismatch", "no_product", "unlinked"].includes(r.code);
    return { ephemeral: blocked ? why : `${why} · 잠시 뒤 다시 눌러 주세요`, result: r };
  }

  // 저장된 새 줄 하나에 대해 한 번만 부른다(중복 알림은 저장이 안 되므로 여기까지 안 온다 = DM 1회)
  async function onSaved(row) {
    if (!row || !row.id) return { skipped: "no_row" };
    if (row.direction !== "in" || !(Number(row.amount) > 0)) return { skipped: "not_incoming" };   // 출금 · 못 읽은 줄은 저장만
    if (row.repeat) return onRepeat(row);
    const s = await settle(row, "notified_at=is.null");
    if (!s.claimed) return s.result;
    const sent = await tell(s.text, s.components);
    if (sent) await delivered(row.id);
    log.log(`${s.line} dm=${sent ? "sent" : "failed"}`);  // 금액 · 이름 없음
    return { ...s.result, sent };
  }
  const tell = async (text, components) => { try { return !!(await notifyOwner(text, { components: components || [] })); } catch (_) { return false; } };
  // 원장에게 닿았다 — 줄을 잡을 때 적어 둔 「아직 모름」 표시를 지운다. 못 지우면 한 번 더 알릴 뿐이다
  async function delivered(id) {
    const ids = [].concat(id).map(Number);
    try { await sbPatch("bank_alerts", `${ids.length > 1 ? `id=in.(${ids.join(",")})` : `id=eq.${ids[0]}`}&notify_failed_at=not.is.null`, { notify_failed_at: null }); } catch (e) { log.warn("[bank-match] delivered", e && e.status ? e.status : "error"); }
  }

  // 똑같은 알림(통장 · 금액 · 이름)인 줄의 조건
  const sameAs = (row) => `account_key=eq.${enc(row.account_key)}&direction=eq.in&amount=eq.${Number(row.amount)}&${row.counterparty ? `counterparty=eq.${enc(row.counterparty)}` : "counterparty=is.null"}`;
  const previous = async (row) => (await sbSelect("bank_alerts", `select=id,received_at,match_kind,match_ref&${sameAs(row)}&id=lt.${Number(row.id)}&order=id.desc&limit=1`))[0] || null;
  // 이 줄과 한 묶음인 「새 입금인가」 줄들 — 앞뒤 간격이 12시간 안으로 이어지는 것(번호 순 · 이 줄 포함)
  async function burstOf(row) {
    const rows = await sbSelect("bank_alerts", `select=${ALERT_COLS}&${sameAs(row)}&match_kind=is.null&match_status=is.null&received_at=gte.${new Date(now() - RENOTIFY_MAX_AGE).toISOString()}&order=id.desc&limit=500`);
    const list = [...rows.filter((r) => Number(r.id) !== Number(row.id)), rows.find((r) => Number(r.id) === Number(row.id)) || row].sort((a, b) => a.id - b.id);
    const t = (r) => Date.parse(r.received_at || ""), at = list.findIndex((r) => Number(r.id) === Number(row.id));
    let i = at, j = at;
    while (i > 0 && t(list[i]) - t(list[i - 1]) <= BURST_MS) i -= 1;
    while (j < list.length - 1 && t(list[j + 1]) - t(list[j]) <= BURST_MS) j += 1;
    return list.slice(i, j + 1);
  }
  // 묶음을 지금 알릴 차례인가 — 아직 한 번도 안 물었으면 바로 · 물었으면 첫 질문에서 10분 · 1시간 · 6시간 · 그 뒤 하루에 한 번
  function burstDue(list) {
    const told = list.filter((r) => r.notified_at);
    return !told.length || renotifyDue(Date.parse(told[0].received_at || ""), RENOTIFY.repeat, Math.max(...told.map((r) => Date.parse(r.notified_at))), now());
  }
  // 묶음 하나를 DM 한 통으로 묻는다 → true 보냄 · false 못 보냄 · null 다른 서버가 먼저 잡음. 버튼은 맨 앞 질문에 단다
  async function askBurst(row, list, head = "") {
    const first = list.find((r) => r.notified_at) || row, rest = list.filter((r) => r.id > first.id);
    const at = isoNow(), ids = (f) => rest.filter((r) => Number(r.id) !== Number(row.id) && f(r)).map((r) => Number(r.id));
    const open = "match_kind=is.null&match_status=is.null";
    const got = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&${open}&${row.notified_at ? `notified_at=eq.${enc(row.notified_at)}` : "notified_at=is.null"}`, { notified_at: at, ...(row.notify_failed_at ? {} : { notify_failed_at: at }) });
    if (!got || !got.length) return null;
    const fresh = ids((r) => !r.notified_at), again = ids((r) => r.notified_at && r.notify_failed_at);
    if (fresh.length) await sbPatch("bank_alerts", `id=in.(${fresh.join(",")})&${open}&notified_at=is.null`, { notified_at: at, notify_failed_at: at });
    if (again.length) await sbPatch("bank_alerts", `id=in.(${again.join(",")})&${open}`, { notified_at: at });
    const before = Number(first.id) === Number(row.id) && row.repeat ? row.repeat : await previous(first);
    const sent = await tell(`${head}${repeatText(first, before, rest)}`, repeatButtons(first.id));
    if (sent) await delivered([row.id, first.id, ...fresh, ...again]);
    return sent;
  }

  // 글자가 똑같은 알림이 1분 넘어 또 왔다 — 짝도 포인트도 건드리지 않고 원장에게 묻는다
  //   앞 질문이 얼마 안 됐으면 DM 을 새로 보내지 않는다(held). 줄은 남아 있고 다음 차례에 renotify 가 묶어서 알린다
  async function onRepeat(row) {
    let list = null, sent = null;
    try { list = await burstOf(row); } catch (e) { log.warn("[bank-match] burst", e && e.status ? e.status : "error"); }
    if (list && !burstDue(list)) { log.log(`[bank-match] id=${row.id} repeat held n=${list.length}`); return { sent: false, repeat: true, held: true }; }
    try { sent = await askBurst(row, list ? list.map((r) => (Number(r.id) === Number(row.id) ? row : r)) : [row]); }
    catch (e) {                                                              // 표시를 못 남겨도 묻기는 한다(넣는 것이 없다)
      log.warn("[bank-match] claim", e && e.status ? e.status : "error");
      sent = await tell(repeatText(row, row.repeat), repeatButtons(row.id));
    }
    if (sent === null) return { sent: false, already: true, repeat: true };
    log.log(`[bank-match] id=${row.id} repeat dm=${sent ? "sent" : "failed"}`);
    return { sent, repeat: true };
  }
  async function onRepeatAnswer(alertId, isNew) {
    if (!isNew) {
      let got;
      try { got = await sbPatch("bank_alerts", `id=eq.${alertId}&match_kind=is.null`, { match_status: null, notified_at: isoNow(), notify_failed_at: null }); }
      catch (e) { log.warn("[bank-match] same", e && e.status ? e.status : "error"); return { ephemeral: "입금 기록에 표시를 못 남겼어요 · 잠시 뒤 다시 눌러 주세요" }; }
      if (!got || !got.length) return showAgain(alertId, "같은 입금으로 두지 못했어요");       // 이미 이어진 입금이면 실제 상태를 말한다
      log.log(`[bank-match] id=${alertId} repeat=same`);
      return { content: "같은 입금으로 두었어요 · 넣은 포인트 없음", components: [] };
    }
    let row;
    try { row = await readAlert(alertId); } catch (_) { return { ephemeral: "입금 기록을 못 읽었어요 · 잠시 뒤 다시 눌러 주세요" }; }
    if (!row) return { content: "입금 기록을 못 찾았어요", components: [] };
    if (row.match_status || row.match_kind) return showAgain(alertId);        // 앞에 누른 답이 화면에 안 닿았을 수 있다 — 넣지 않고 지금 모습만
    const s = await settle(row, "match_status=is.null&match_kind=is.null", true);
    if (!s.claimed) return s.result.already ? showAgain(alertId) : { ephemeral: "입금 기록에 표시를 못 남겼어요 · 잠시 뒤 다시 눌러 주세요" };
    log.log(`${s.line} repeat=new`);
    // 함께 알린 똑같은 알림이 더 있으면 이어서 묻는다 — 정말 여러 번 보낸 돈이 묻히지 않게
    let follow = [];
    try {
      const rest = (await burstOf(row)).filter((r) => r.id > row.id && r.notified_at);
      if (rest.length) follow = [{ content: repeatText(rest[0], row.match_kind ? row : { ...row, ...s.linked }, rest.slice(1)), components: repeatButtons(rest[0].id) }];
    } catch (e) { log.warn("[bank-match] burst", e && e.status ? e.status : "error"); }
    return { content: s.text, components: s.components, result: s.result, follow };
  }

  // 입금 줄 하나 판정 — 줄을 조건부로 잡은 쪽만 자동 처리한다. claimWhere = 아직 아무도 안 잡았다는 조건 · act=false 면 넣지 않고 보여 주기만
  const settle = (row, claimWhere, confirmedNew = false, act = true) => oneByOne(() => settleOne(row, claimWhere, confirmedNew, act));
  async function settleOne(row, claimWhere, confirmedNew, act) {
    let d;
    try { d = await weigh(row); }
    catch (e) { log.error("[bank-match] decide", e && e.message); d = { status: "none", pick: null, others: [], amountOnly: [] }; }
    d.note = oldPriceNote(row, productsFor(await products(), row.amount));
    const patch = {
      match_status: d.status,
      match_kind: d.pick ? d.pick.kind : null,
      match_ref: d.pick ? Number(d.pick.id) : null,
    };
    // 먼저 「알림 보냄 표시」를 조건부로 잡고(notified_at is null) 잡은 경우에만 보낸다 — 같은 줄로 DM 두 번 없음
    //   notify_failed_at 도 같이 적어 둔다 = 아직 닿았는지 모름. 보내기 전에 서버가 꺼져도 남아서 다시 알릴 수 있다(닿으면 delivered 가 지운다)
    let claimed = [];
    try { claimed = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&${claimWhere}`, { ...patch, notified_at: isoNow(), notify_failed_at: isoNow() }); }
    catch (e) { log.warn("[bank-match] claim", e && e.status ? e.status : "error"); return { claimed: false, result: { ...patch, sent: false } }; }
    if (!claimed || !claimed.length) return { claimed: false, result: { ...patch, sent: false, already: true } };
    return { claimed: true, ...(await judge(row, d, { act, confirmedNew, patch })) };
  }
  // 짝 고르기 — 맞는 결제 신청이 있어도, 먼저 승인한 신청의 돈일 수 있으면 잇지 않고 묻는다(d.spent)
  async function weigh(row) {
    const d = decide(row, await candidates(row), { now: now() });
    const pend = (d.pick ? [d.pick] : d.others).filter((c) => c.kind === "payment_request");
    if (!["matched", "multiple"].includes(d.status) || !pend.length) return d;
    try {
      const { left, rows } = await look({ sid: Number(pend[0].student_id) || 0, names: [...pend.map((c) => c.name), ...nameVariants(row.counterparty)] }, row, { points: pend.some((c) => isPoints(c.product)) });
      const card = new Set(rows.filter((r) => !byTransfer(r)).map((r) => Number(r.id))), mine = pend.filter((c) => !card.has(Number(c.id)));      // 카드(그로블) 신청은 통장 돈으로 승인하는 버튼을 달지 않는다
      if (left.length && mine.length) return { status: "none", pick: null, others: [], amountOnly: [], spent: { conflicts: left, pend: mine, sig: sigOf(left) } };
    } catch (e) { log.warn("[bank-match] look", e && e.status ? e.status : "error"); }      // 못 읽으면 짝만 알린다 — 승인할 때 다시 본다
    return d;
  }
  // 판정 → DM 글 · 버튼. act=true 면 자동 입금 완료 · 자동 치환까지, false 면 같은 화면을 넣지 않고 만든다
  async function judge(row, d, { act = true, confirmedNew = false, patch = {} } = {}) {
    // 자동 입금 완료(§9.45.6) — 줄을 잡은 쪽만(같은 알림으로 두 번 바꾸지 않는다) · 입금 전 · 취소 아닌 상담만 조건부로 바꾼다
    let auto = null;
    if (autoConfirmable(row, d)) {
      if (!act) auto = "failed";
      else try {
        const got = await sbPatch("consults", `id=eq.${Number(d.pick.id)}&paid_status=eq.unpaid&status=neq.cancelled`,
          { paid_status: "paid", intake_state: "confirmed", updated_at: isoNow() });
        auto = Array.isArray(got) && got.length ? "paid" : "skipped";
      } catch (e) { auto = "failed"; log.warn("[bank-match] auto", e && e.status ? e.status : "error"); }
    }
    // 짝 없는 입금 추론(§9.45.7) — 2 · 3 · 4순위. env 로 켜 두면 3순위(한 명 · 판수 상품)는 바로 반영한다.
    let inf = null, applied = null;
    if (d.status === "none" && !d.spent) {
      try { inf = await buildInference(row, d); } catch (e) { log.warn("[bank-match] infer", e && e.message ? "error" : e); inf = null; }
      // 자동 치환(오너 확정 12/2 「29만원 외 레슨 금액은 다 트레이너 P로」) — 명부 한 명 · 금액이 맞는 상품이 **레슨 P 상품 하나**(현행 · 옛 가격 다)일 때만.
      //   직강(회) · 세트 · 기타 · 동명이인 · 새 이름 · 금액 겹침은 자동 아님(버튼 · 참고). 원장이 직접 맡는 수강생(autoExclude · 예: 폭시)은 뺀다.
      //   옛 가격이라 묻는 입금(§9.92)도 이미 있는 신청은 같이 보여 준다 — 저절로 넣지는 않는다
      const oldAsk = !!inf && inf.ambiguous.length > 0 && inf.ambiguous.every((x) => x.kind === "old_price");
      const one = inf && inf.tier === 3 && !inf.multi && inf.picks.length === 1 && inf.picks[0].kind === "student"
        && inf.picks[0].product.kind === "판수" && inf.products.length === 1 && (!inf.ambiguous.length || oldAsk) ? inf.picks[0] : null;
      if (one && (!act || one.student.via || oldAsk)) {
        try { const c = await askFor(one.student, row, one.product, confirmedNew); if (c.conflicts.length) inf.conflict = c; }
        catch (_) { inf.hints.push("지난 결제 신청을 못 읽었어요 · 누르면 다시 확인해요"); }
      } else if (one && autoKnown() && autoExcluded(one.student.id)) inf.hints.push(`${one.student.name} #${one.student.id} 은 원장이 직접 맡는 수강생이라 자동 반영 안 해요`);
      else if (one && autoKnown()) {
        try { applied = await applyInferred({ alertId: row.id, studentId: one.student.id, productKey: one.product.key, decidedBy: "auto", confirmedNew }); }
        catch (e) { applied = { ok: false, code: "error", why: "반영 중 오류" }; }
        if (applied && applied.ok) auto = "known";
        else if (applied && applied.code === "conflict") inf.conflict = applied;
        else inf.hints.push(`자동 반영을 못 했어요 · ${(applied && applied.why) || "오류"}`);
      }
    }
    const components = d.spent ? conflictButtons(row.id, d.spent) : applied && applied.ok ? [] : buttonsFor(row, inf);
    const line = `[bank-match] id=${row.id} match=${d.status}${d.spent ? " spent" : ""}${d.pick ? ` ${d.pick.kind}#${d.pick.id}` : ""}${inf ? ` infer=t${inf.tier}/${inf.picks.length}${inf.ambiguous.length ? "/amb" : ""}` : ""}${auto ? ` auto=${auto}` : ""}`;
    // 이미 입금 확인됐거나(paid) 회차로 들어갔거나(known) 결제 신청 · 앱 신청의 돈이면 단추를 달지 않는다
    const pick = auto === "paid" || auto === "known" || d.spent || (d.pick && d.pick.kind !== "consult") ? -1 : d.pick ? Number(d.pick.id) : 0;
    const msg = await waitingFor(row, { text: dmText(row, d, auto, inf, applied), components }, pick);
    return { line, ...msg, result: { ...patch, auto, infer: inf ? { tier: inf.tier, picks: inf.picks.length, ambiguous: inf.ambiguous.length } : null, applied } };
  }

  // ═══ 다시 알리기(§9.45.8 ⑤) — 원장이 못 본 입금을 찾아 DM 만 보낸다. 포인트 · 승인은 건드리지 않는다 ═══
  //   켜질 때와 5분마다(server.js). 이 코드가 처음 켜진 뒤에 받은 줄만 본다(ops_state RENOTIFY_KEY · 한 번 적으면 그대로).
  //   보낸 횟수를 따로 세지 않는다 — 차례가 시각으로 정해져 있고 notified_at 이 그 차례 뒤면 이미 보낸 것이다. 서버가 다시 켜져도 · 두 대여도 같다.
  let sinceMs = null, running = false;
  async function renotifySince() {
    if (sinceMs != null) return sinceMs;
    const saved = Date.parse(((await deps.stateGet(RENOTIFY_KEY)) || {}).at || "");
    if (!Number.isFinite(saved)) await deps.stateSet(RENOTIFY_KEY, { at: new Date(bootAt).toISOString() });
    sinceMs = Number.isFinite(saved) ? saved : bootAt;
    return sinceMs;
  }
  async function renotify() {
    if (running || !deps.stateGet || !deps.stateSet) return { skipped: "off" };
    running = true;
    try {
      const since = await renotifySince();                               // 못 읽거나 못 적으면 던진다 — 옛 줄을 알리느니 이번엔 쉰다
      if (deps.ready && !deps.ready()) return { skipped: "not_ready" };  // 봇이 아직이면 차례를 쓰지 않는다
      const at = now(), from = new Date(Math.max(since, at - RENOTIFY_MAX_AGE)).toISOString();
      const rows = await sbSelect("bank_alerts", `select=${ALERT_COLS}&account_key=in.(${(deps.accounts || ["toss"]).join(",")})&direction=eq.in&amount=gt.0&received_at=gte.${from}`
        + "&or=(notified_at.is.null,notify_failed_at.not.is.null,match_kind.eq.payment_request)&order=id.desc&limit=500");
      const refs = [...new Set(rows.filter((r) => r.match_kind === "payment_request").map((r) => Number(r.match_ref)))];
      // 통장이 만든 신청이 입금 줄에 안 이어진 채 멈춘 것 — 앞 DM 이 닿았던 줄이면 위 조회에 안 걸린다
      const made = new Map((await sbSelect("payment_requests", `select=id,requested_by,created_at&status=eq.pending&requested_by=like.bank:*&created_at=gte.${from}&order=id.asc&limit=100`)).map((q) => [Number(String(q.requested_by).slice(5)), q]));
      const miss = [...made.keys()].filter((id) => id > 0 && !rows.some((r) => Number(r.id) === id));
      if (miss.length) rows.push(...await sbSelect("bank_alerts", `select=${ALERT_COLS}&id=in.(${miss.join(",")})&match_kind=is.null&received_at=gte.${from}`));
      const open = new Map((refs.length ? await sbSelect("payment_requests", `select=id,status,requested_by,decided_by,created_at&id=in.(${refs.join(",")})&status=in.(pending,void)`) : []).map((q) => [Number(q.id), q]));
      const maybe = rows.map((r) => ({ r, why: renotifyWhy(r, open.get(Number(r.match_ref)), at, made.get(Number(r.id))) })).filter((x) => x.why).sort((a, b) => a.r.id - b.r.id);
      const due = [], seen = new Set();                                  // 똑같은 알림 묶음은 한 통으로 · 차례가 아니면 뺀다
      for (const x of maybe) {
        const { r, why } = x;
        if (r.match_kind || r.match_status) { due.push(x); continue; }
        if (seen.has(Number(r.id))) continue;
        try {
          if (why === "new" && !(await previous(r))) { due.push({ r, why, first: true }); continue; }      // 저장만 되고 판정을 못 한 줄
          const list = await burstOf(r);
          for (const y of list) seen.add(Number(y.id));
          if (why === "unsent" || burstDue(list)) due.push({ r: list.find((y) => Number(y.id) === Number(r.id)), why: why === "new" && list.some((y) => y.notified_at) ? "again" : why, list });
        } catch (e) { log.warn(`[bank-match] id=${r.id} renotify`, e && e.status ? e.status : "error"); }
      }
      let sent = 0, failed = 0;
      for (const x of due.slice(0, RENOTIFY_BATCH)) {
        const { r } = x;
        let ok = null;
        try { ok = await renotifyOne(x); } catch (e) { log.warn(`[bank-match] id=${r.id} renotify`, e && e.status ? e.status : "error"); }   // 못 읽으면 차례를 쓰지 않고 다음 번에
        if (ok === true) sent += 1; else if (ok === false) failed += 1;
      }
      return { due: due.length, sent, failed };
    } finally { running = false; }
  }
  function renotifyWhy(r, q, at, made = null) {
    const got = Date.parse(r.received_at || ""), last = Date.parse(r.notified_at || "");
    if (!r.notified_at) return got + RENOTIFY.unsent[0] <= at ? "new" : null;                       // 저장만 되고 판정을 못 한 줄
    if (r.notify_failed_at && renotifyDue(Date.parse(r.notify_failed_at), RENOTIFY.unsent, last, at)) return "unsent";
    if (!r.match_kind && made && !r.notify_failed_at) return renotifyDue(Date.parse(made.created_at || ""), RENOTIFY.stuck, last, at) ? "stuck" : null;
    if (r.notify_failed_at || r.match_kind !== "payment_request" || !q) return null;
    const own = q.requested_by === `bank:${r.id}`;
    if (q.status === "pending" && own) return renotifyDue(Date.parse(q.created_at || ""), RENOTIFY.stuck, last, at) ? "stuck" : null;
    if (q.status === "void") return own && q.decided_by === `bank:${r.id}` && renotifyDue(got, RENOTIFY.stuck, last, at) ? "stuck" : null;
    return renotifyDue(got, RENOTIFY.waiting, last, at) ? "waiting" : null;
  }
  const RENOTIFY_HEAD = { new: "늦게 알려요 · 앞 알림이 안 갔을 수 있는 입금이에요", unsent: "다시 알려요 · 앞 알림이 안 갔을 수 있는 입금이에요",
    again: "묶어서 알려요 · 똑같은 입금 알림이 더 왔어요", stuck: "다시 알려요 · 포인트가 아직 안 들어간 입금이에요", waiting: "다시 알려요 · 하루 넘게 승인 전인 신청의 입금이에요" };
  // → true 보냄 · false 못 보냄 · null 다른 서버가 먼저 잡음
  async function renotifyOne({ r: row, why, first = false, list = null }) {
    if (list) {
      const ok = await askBurst(row, list, `${RENOTIFY_HEAD[why]}\n`);
      if (ok !== null) log.log(`[bank-match] id=${row.id} renotify=${why} dm=${ok ? "sent" : "failed"}`);
      return ok;
    }
    let text, components;
    if (first) {
      const s = await settle(row, "notified_at=is.null", false, false);
      if (!s.claimed) return null;
      ({ text, components } = s);
    } else {
      const p = await present(row); text = p.full; components = p.components;
      const same = row.notified_at ? `notified_at=eq.${enc(row.notified_at)}` : "notified_at=is.null";
      const got = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&${same}`, { notified_at: isoNow(), ...(row.notify_failed_at ? {} : { notify_failed_at: isoNow() }) });
      if (!got || !got.length) return null;
    }
    const sent = await tell(`${RENOTIFY_HEAD[why]}\n${text}`, components);
    if (sent) await delivered(row.id);
    log.log(`[bank-match] id=${row.id} renotify=${why} dm=${sent ? "sent" : "failed"}`);
    return sent;
  }
  return { candidates, onSaved, buildInference, applyInferred, onButton, studentsByName, approvalGuard, approveCard, linkAlert, delivered, renotify };
}

// 디스코드 버튼 어댑터(server.js 가 interactionCreate 에서 부른다) — 판정 · 반영은 onButton, 여기는 응답만
//   누른 것을 먼저 잡고(deferUpdate) 처리한다: 3초 제한에 답을 놓치지 않고, 배포로 서버가 겹쳐도 잡은 쪽만 처리한다(못 잡으면 아무것도 안 한다)
const BUTTON_RE = /^bank(ok|new|req|no|go|rep|same):/;
async function handleBankButton(itx, { match, ownerId, log = console }) {
  if (!itx.isButton?.() || !BUTTON_RE.test(String(itx.customId || ""))) return;
  try { await itx.deferUpdate(); } catch (e) { log.error("bank_defer", e?.message); return; }
  try {
    const r = await match.onButton({ customId: itx.customId, userId: itx.user?.id, ownerId });
    if (!r) return;
    if (r.ephemeral) { await itx.followUp({ content: r.ephemeral, ephemeral: true }); return; }
    const base = String(itx.message?.content || "").split("\n").filter((l) => !/^→ /.test(l)).join("\n");
    const body = String(r.content).slice(0, 1900);              // 길면 앞 글을 줄인다 — 방금 답이 잘리지 않게
    await itx.editReply({ content: `${base.slice(0, Math.max(0, 1899 - body.length))}\n${body}`, components: r.components || [] });
    if (r.confirm) await match.delivered(r.confirm);             // 답이 화면에 닿았다 — 못 닿았으면 다시 알리기가 찾아낸다
    for (const f of r.follow || []) await itx.followUp(f);
  } catch (e) {
    log.error("bank_button", e?.message);
    try { await itx.followUp({ content: "처리 중 오류가 났어요 · 잠시 뒤 다시 눌러 주세요", ephemeral: true }); } catch (_) {}
  }
}

module.exports = { OLD_PRICE_END, oldPriceNote, lessonStopNote, requestStop, handleBankButton, BUTTON_RE, RENOTIFY, RENOTIFY_KEY, renotifyDue, couldBe, settleUp, codeScore, consultCode, depositorName, WINDOW_MS, WIDE_MS, RECENT_MS, LOW_REMAIN, KIND_LABEL, AUTO_AMOUNT, autoConfirmable, nameParts, nameScore, nameVariants,
  TRAINER_UTM_NAME, trainerNameFromUtm, productsFor, productFor, prodLabel, decide, infer, inferLines, buttonsFor, appliedLine, dmText, kstDate, createBankMatch };
