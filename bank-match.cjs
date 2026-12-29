"use strict";
const { ensureStudentActiveOnPayment, isEligibleKind } = require("./student-reactivate.cjs");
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
//   ① 자동 반영 앞(conflictsFor) — 같은 분의 대기 포인트 신청이 있으면 금액이 달라도 저절로 넣지 않고 원장이 「따로 반영」을 눌러야 들어간다.
//   ② 신청 승인 앞(approvalGuard) — 짝 입금이 없는 신청인데 최근 14일에 통장에서 바로 들어간 포인트가 있으면 한 번 더 확인한다.
//   ③ 반영은 입금 줄을 먼저 잡은 쪽만(approve) — 두 번 눌러도 · 동시에 눌러도 한 번.
//   ④ 글자가 똑같은 입금 알림이 1분 넘어 또 오면(onRepeat) — 아무것도 넣지 않고 「새 입금」 · 「같은 입금」을 묻는다.
//      묻는 동안과 「같은 입금」 뒤에는 match_status 를 비워 둔다 = 돈이 들어온 줄로 세지 않는다(②의 짝 찾기에서도 빠진다).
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
});
const RENOTIFY_MAX_AGE = 21 * DAY;   // 이보다 오래된 줄은 보지 않는다
const RENOTIFY_BATCH = 5;            // 한 번에 많아야 다섯 통
const RENOTIFY_KEY = "bank_alerts:renotify_since";   // ops_state — 이 코드가 처음 켜진 때(그 뒤에 받은 줄만 본다)
const BUSY_MS = 60_000;              // 같은 입금의 버튼을 처리하는 동안 또 누르면 기다리라고 답한다
const LANE_MS = 20_000;              // 같은 금액 입금 둘이 한꺼번에 오면 앞의 것을 이만큼까지 기다린다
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

const won = (n) => `${Number(n).toLocaleString("ko-KR")}원`;
const ref = (c) => `${KIND_LABEL[c.kind] || c.kind} #${c.id}`;
const kstHm = (iso) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const kstMd = (iso) => { const d = new Date(Date.parse(iso) + 9 * 3600_000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const kstDate = (ms) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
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
    const studs = ctx.students || [];
    if (studs.length > 1) {
      out.ambiguous = studs.map((s) => ({ kind: "student", student: s }));
      out.hints.push(`같은 이름이 명부에 ${studs.length}명이라 자동 반영 안 해요: ${studs.map(stuLabel).join(", ")}`);
      priceHint();
      return out;
    }
    if (studs.length === 1) {
      if (product) out.picks.push({ kind: "student", student: studs[0], product, reason: product.kind === "판수" ? "재결제 후보" : "후보" });
      else { out.hints.push(`명부 ${stuLabel(studs[0])}${studs[0].trainerName ? ` · 담당 ${studs[0].trainerName}` : ""}`); priceHint(); if (products.length > 1) out.ambiguous = products.map((p) => ({ kind: "product", product: p })); }
      return out;
    }
    // 3-b — 명부에 없는 이름 · 금액은 정가표에 있음 → 새 수강생으로 올릴 수 있게 · 이름 같은 최근 신청은 참고로
    const names = nameVariants(alert.counterparty);
    const same = ctx.sameName || [];
    if (product) out.picks.push({ kind: "new", name: (names[1] || names[0] || String(alert.counterparty)).slice(0, NAME_MAX), product, reason: "명부에 없는 이름" });
    if (same.length) out.hints.push(`이름 같은 최근 신청: ${same.slice(0, 3).map((c) => `${ref(c)}(${kstMd(c.created_at)} · ${c.product || KIND_LABEL[c.kind]})`).join(", ")}`);
    else out.hints.push(`${names[0] || "이 이름"} 은 명부 · 최근 14일 신청에 없어요`);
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
function conflictButtons(alertId, c) {
  const what = String(c.product.label).replace(/\(.*?\)/g, "").trim();
  return [{ type: 1, components: [
    { type: 2, style: 3, label: `이 입금 ${what} 반영`.slice(0, 80), custom_id: `bankgo:${alertId}:${c.studentId || 0}:${c.product.key}:${c.sig}` },
    { type: 2, style: 2, label: "다른 상품 · 직접 처리", custom_id: `bankno:${alertId}` },
  ] }];
}
const reqLine = (r) => `결제 신청 #${r.id} · ${won(r.amount)}${r.games ? ` · ${r.games}P` : ""} · ${r.status === "pending" ? "대기 중" : "승인됨"}`;
function conflictLines(amount, c) {
  const pend = c.conflicts.filter((r) => r.status === "pending");
  const L = [pend.length ? "이 수강생에게 대기 중인 신청이 있어서 저절로 넣지 않았어요" : "이 수강생에게 최근 승인한 신청이 있어서 저절로 넣지 않았어요",
    `받은 금액: ${won(amount)} · ${prodLabel(c.product)}`];
  for (const r of c.conflicts.slice(0, MAX_HINTS)) L.push(`있는 신청: ${reqLine(r)}`);
  if (pend.length) {
    const ids = pend.slice(0, 3).map((r) => `#${r.id}`).join(", ");
    L.push(`→ 신청한 돈을 다른 금액으로 보낸 거면: 아래 반영을 누르고 이어서 나오는 버튼으로 신청 ${ids} 반려`);
    L.push(`→ 신청과 따로 산 거면: 아래 반영을 누르고 신청 ${ids} 은 그대로 두기`);
    L.push(`→ 신청대로 넣을 거면: 신청 카드에서 승인하고 아래는 누르지 않기`);
  } else L.push("→ 따로 들어온 입금이 맞으면 아래 반영을 눌러 주세요 · 이미 넣은 돈이면 누르지 않기");
  return L;
}

// 글자가 똑같은 입금 알림이 또 왔을 때(§9.45.8 ④)
function repeatText(alert, last) {
  const when = alert.occurred_at || alert.posted_at || alert.received_at;
  const before = last && Date.parse(last.received_at || "") ? kstHm(last.received_at) : "못 읽었어요";
  const did = last && last.match_kind && last.match_ref ? ` · ${KIND_LABEL[last.match_kind] || last.match_kind} #${last.match_ref}` : "";
  return `💰 새 입금인지 확인 필요 · ${won(alert.amount)}${alert.counterparty ? ` · ${alert.counterparty}` : ""}${when ? ` · ${kstHm(when)}` : ""}\n`
    + `글자가 똑같은 알림이 또 와서 아직 아무것도 넣지 않았어요\n앞에 같은 이름과 금액으로 들어온 때: ${before}${did}\n`
    + "→ 통장에 두 번 찍혀 있으면 「새 입금」 · 한 번이면 「같은 입금」";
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
  const ledger = r.paymentId ? `payments #${r.paymentId}${r.enrollmentId ? ` · 등록 #${r.enrollmentId}` : ""}`
    : (r.product.kind === "판수" || r.product.kind === "세트" ? "본표 연결은 일일 미반영 알림이 확인해요" : `${r.product.kind} 결제라 본표는 수동 편입이에요`);
  return `결제 신청 #${r.requestId} 승인 · ${who} · ${what}${r.created ? " · 예비 수강생 새로 등록" : ""}\n${ledger}`;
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
    return `💰 입금 확인 · ${head}\n짝: ${ref(p)} · ${p.product || KIND_LABEL[p.kind]}\n→ 상담 진행해 주세요\n(결제 기록은 지금처럼 회계 대조 · 승인으로 확정)`;
  }
  if (d.status === "multiple") {
    return `💰 입금 확인 · ${head}\n짝 후보가 ${d.others.length}개라 못 골랐어요: ${d.others.map(ref).join(", ")}\n→ 통장 보고 맞는 신청을 골라 진행해 주세요`;
  }
  if (auto === "known" && applied && applied.ok) {
    return `💰 입금 확인 · ${head}\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n${appliedLine(applied)}`;
  }
  if (inf && inf.conflict) return `💰 입금 확인 필요 · ${head}\n${conflictLines(alert.amount, inf.conflict).join("\n")}`;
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
  const lowRemaining = async () => { try { const r = deps.lowRemaining ? await deps.lowRemaining() : []; return Array.isArray(r) ? r : []; } catch (_) { return []; } };
  const autoKnown = () => { try { return !!(typeof deps.autoKnown === "function" ? deps.autoKnown() : deps.autoKnown); } catch (_) { return false; } };
  const autoExcluded = (id) => { try { const l = typeof deps.autoExclude === "function" ? deps.autoExclude() : deps.autoExclude; return Array.isArray(l) && l.map(Number).includes(Number(id)); } catch (_) { return false; } };
  const safe = (p, what) => p.catch((e) => { log.warn(`[bank-match] read ${what}`, e && e.status ? e.status : "error"); return []; });
  const enc = (s) => encodeURIComponent(String(s));
  const isoNow = () => new Date(now()).toISOString();
  const bootAt = now();
  const busy = new Map();    // 지금 버튼을 처리하는 입금 번호 → 시작 시각
  const lanes = new Map();   // 금액 → 앞 입금의 판정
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
    return rows.filter((r) => !used.has(Number(r.id)));
  }

  // 이 입금을 새로 넣기 전에 볼 신청들(§9.45.8 ①) — 읽기에 실패하면 던진다(모르는 채로 넣지 않는다)
  //   · 대기 중 포인트 신청(금액 무관 · 다른 입금에 이어진 것은 뺌) · 명부 번호가 빈 신청은 이름 · 별칭 · 디코 닉 · 입금자명으로 본다
  //   · 같은 금액 신청(대기 · 14일 안 승인) — 종전 규칙 그대로
  //   · 짝 입금 없이 48시간 안에 승인한 포인트 신청 — 신청 카드로 먼저 넣은 뒤 알림이 온 경우
  //   · 승인한 신청은 만든 때가 아니라 승인한 때로 잰다(사흘 전 신청을 방금 승인했으면 방금 들어간 포인트다)
  //   · confirmedNew(원장이 「새 입금」을 누른 줄)이면 앞 입금에 이미 이어진 승인 신청은 다시 묻지 않는다
  async function conflictsFor(student, alert, product, confirmedNew = false) {
    const sel = "select=id,status,kind,amount,games,created_at,decided_at,pay_channel,student_id,student_name,memo,requested_by";
    const sid = Number(student.id) > 0 ? Number(student.id) : 0;
    const [mine, loose, self, aliases] = await Promise.all([
      sid ? sbSelect("payment_requests", `${sel}&student_id=eq.${sid}&status=in.(pending,approved)&order=id.desc&limit=50`) : [],
      sbSelect("payment_requests", `${sel}&student_id=is.null&status=eq.pending&order=id.desc&limit=500`),
      sid ? sbSelect("students", `select=id,discord_nick&id=eq.${sid}&limit=1`) : [],
      sid ? sbSelect("student_aliases", `select=alias&student_id=eq.${sid}&limit=50`) : [],
    ]);
    const names = [student.name, alert.counterparty, String((self[0] && self[0].discord_nick) || "").replace(/#\d+$/, ""), ...aliases.map((a) => a.alias)].filter(Boolean);
    const rows = [...mine, ...loose.filter((r) => names.some((n) => nameScore(n, depositorName(r)) === 2))];
    const used = await linkedTo(rows.map((r) => r.id), alert.id);
    const age = (r) => now() - Date.parse(r.decided_at || r.created_at || "");
    const points = product && isPoints(product.kind);
    const hit = rows.filter((r) => {
      const same = Number(r.amount) === Number(alert.amount);
      const open = points && isPoints(r.kind) && byTransfer(r) && !used.has(Number(r.id));
      if (r.status === "pending") return same || open;
      if (confirmedNew && used.has(Number(r.id))) return false;
      return (same && age(r) <= WIDE_MS) || (open && age(r) <= WINDOW_MS);
    }).sort((a, b) => a.id - b.id);
    return { conflicts: hit, sig: hit.map((r) => `${r.id}${r.status === "pending" ? "p" : "a"}`).join("").slice(0, 48) };
  }

  // 신청을 승인하기 앞(§9.45.8 ②) — { warn:false, link } | { warn:true, latest, lines }
  //   link = 이 신청의 입금으로 보이는 아직 안 이어진 알림(이름 · 금액 같음) → 승인 뒤 잇는다. 신청 둘 · 입금 둘이면 하나씩 이어진다.
  async function approvalGuard(q, studentId) {
    if (!q || !isPoints(q.kind) || !byTransfer(q)) return { warn: false, link: null };
    try {
      if ((await linkedTo([q.id])).has(Number(q.id))) return { warn: false, link: null };
      const from = new Date((Date.parse(q.created_at || "") || now()) - WINDOW_MS).toISOString();
      const loose = (await sbSelect("bank_alerts", `select=id,amount,counterparty,match_status,received_at&direction=eq.in&match_kind=is.null&amount=eq.${Number(q.amount)}&received_at=gte.${from}&order=id.asc&limit=50`))
        .filter((a) => a.match_status).sort((a, b) => a.id - b.id);
      const mine = loose.find((a) => a.counterparty && nameScore(a.counterparty, depositorName(q)) === 2);
      if (mine) return { warn: false, link: Number(mine.id) };
      const since = new Date(now() - WIDE_MS).toISOString();
      // 통장에서 바로 넣은 것 + 입금과 짝지어 승인한 신청 — 둘 다 「입금으로 이미 들어간 포인트」다. 14일은 승인한 때로 잰다
      const done = (await sbSelect("payment_requests", `select=id,kind,amount,games,created_at,decided_at,requested_by&student_id=eq.${Number(studentId)}&status=eq.approved&order=id.desc&limit=100`))
        .filter((r) => isPoints(r.kind) && Number(r.id) !== Number(q.id) && Date.parse(r.decided_at || r.created_at || "") >= Date.parse(since));
      const paid = await linkedTo(done.map((r) => r.id));
      const autos = done.filter((r) => String(r.requested_by || "").startsWith("bank:") || paid.has(Number(r.id))).sort((a, b) => a.id - b.id);
      if (!autos.length) return { warn: false, link: null };
      const lines = ["**승인 전에 확인해 주세요** — 이 수강생에게 최근 입금으로 이미 들어간 포인트가 있어요"];
      for (const r of autos.slice(-MAX_HINTS)) lines.push(`· 들어간 포인트: 결제 신청 #${r.id} · ${won(r.amount)}${r.games ? ` · ${r.games}P` : ""} · ${kstHm(r.decided_at || r.created_at)}`);
      lines.push(`· 지금 신청: #${q.id} · ${won(q.amount)}${q.games ? ` · ${q.games}P` : ""} · 짝이 되는 입금 알림 없음`);
      if (loose.length) lines.push(`· 이름이 다른 같은 금액 입금: ${loose.slice(0, 3).map((a) => `알림 #${a.id}`).join(", ")}`);
      lines.push("같은 돈이면 반려 · 따로 들어온 돈이면 「따로 들어온 돈이 맞아요」를 눌러 주세요");
      return { warn: true, latest: Math.max(...autos.map((r) => Number(r.id))), lines };
    } catch (e) {
      log.warn("[bank-match] guard", e && e.status ? e.status : "error");
      return { warn: true, latest: 0, lines: ["**승인 전에 확인해 주세요** — 최근 입금 기록을 못 읽어서 이미 들어간 포인트가 있는지 모르겠어요", "통장과 결제 기록을 보고 눌러 주세요"] };
    }
  }
  async function linkAlert(alertId, requestId) {
    if (!(Number(alertId) > 0)) return false;
    try { return !!(await sbPatch("bank_alerts", `id=eq.${Number(alertId)}&match_kind=is.null`, { match_status: "matched", match_kind: "payment_request", match_ref: Number(requestId) }) || []).length; }
    catch (e) { log.warn("[bank-match] link", e && e.status ? e.status : "error"); return false; }
  }

  async function candidates(alert, { windowMs = WINDOW_MS } = {}) {
    const at = Date.parse(alert.occurred_at || alert.posted_at || "") || now();
    const since = new Date(at - windowMs).toISOString();
    const amt = Number(alert.amount);
    const levelFee = await fee();
    const [pr, ia, co] = await Promise.all([
      safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,created_at,memo,student_id&status=eq.pending&amount=eq.${amt}&created_at=gte.${since}&limit=20`), "payment_requests"),
      levelFee === amt
        ? safe(sbSelect("intake_applications", `select=id,real_name,display_name,created_at&status=in.(booked,tested)&deposit_confirmed_at=is.null&created_at=gte.${since}&limit=20`), "intake")
        : Promise.resolve([]),
      // /go 상담(registered_by go)은 결제 요청(대기)이 같은 손님 짝으로 이미 있다 — 같은 사람이 두 후보로 잡히면 「multiple」이 된다(§9.49)
      safe(sbSelect("consults", `select=id,student_name,kind,fee,created_at,depositor_name&paid_status=eq.unpaid&fee=eq.${amt}&created_at=gte.${since}&or=(registered_by.is.null,registered_by.neq.go)&limit=20`), "consults"),
    ]);
    // 사이트 신청서(/api/apply)로 들어온 레벨 테스트는 금액 칸이 비어 있다(fee 0) — 레벨 테스트비와 같은 입금이면 후보에 넣는다(§9.55 · 오너 11/3 「입금주셨으니 가장 우선」)
    const site = levelFee === amt && amt > 0
      ? await safe(sbSelect("consults", `select=id,student_name,kind,fee,created_at,depositor_name&paid_status=eq.unpaid&fee=eq.0&source=eq.site&registered_by=is.null&kind=eq.consult&created_at=gte.${since}&limit=20`), "consults(site)")
      : [];
    for (const r of site) if (!co.some((x) => x.id === r.id)) co.push(r);
    return [
      ...(await freeRequests(pr, alert)).map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null })),
      ...ia.map((r) => ({ kind: "intake", id: r.id, name: r.display_name ? `${r.real_name || ""}(${r.display_name})` : r.real_name, amount: amt, created_at: r.created_at, product: "레벨 테스트" })),
      ...co.map((r) => ({ kind: "consult", id: r.id, name: r.student_name, amount: Number(r.fee) || amt, created_at: r.created_at, product: Number(r.fee) ? (r.kind || "상담") : "사이트 레벨 테스트 신청",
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
  async function studentsByName(counterparty) {
    const names = nameVariants(counterparty);
    if (!names.length) return [];
    const byId = new Map();
    for (const n of names) {
      for (const s of await safe(sbSelect("students", `select=id,name,status,trainer_id&name=eq.${enc(n)}&merged_into=is.null&limit=10`), "students")) byId.set(Number(s.id), s);
      for (const s of await safe(sbSelect("students", `select=id,name,status,trainer_id&or=(discord_nick.eq.${enc(n)},discord_nick.ilike.${enc(n + "#*")})&merged_into=is.null&limit=10`), "students(nick)")) byId.set(Number(s.id), s);
      const al = await safe(sbSelect("student_aliases", `select=student_id&alias=eq.${enc(n)}&limit=10`), "aliases");
      const extra = [...new Set(al.map((a) => Number(a.student_id)))].filter((id) => id > 0 && !byId.has(id));
      if (extra.length) for (const s of await safe(sbSelect("students", `select=id,name,status,trainer_id&id=in.(${extra.join(",")})&merged_into=is.null`), "students(alias)")) byId.set(Number(s.id), s);
    }
    const list = [...byId.values()].sort((a, b) => a.id - b.id);
    const tn = await staffNames(list.map((s) => s.trainer_id));
    const remain = new Map((await lowRemaining()).map((r) => [Number(r.id), Number(r.remain)]));
    return list.map((s) => ({ id: Number(s.id), name: s.name, status: s.status, trainer_id: s.trainer_id || null, trainerName: tn.get(Number(s.trainer_id)) || null,
      remain: remain.has(Number(s.id)) ? remain.get(Number(s.id)) : null }));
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
    const rows = await safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,created_at,memo,student_id&status=eq.pending&amount=eq.${Number(alert.amount)}&created_at=gte.${since}&order=created_at.desc&limit=10`), "payment_requests(recent)");
    return (await freeRequests(rows, alert)).map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null }));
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
    return infer(alert, d, ctx);
  }

  // 판수가 들어갈 트레이너 — ① 수강생 담당(살아 있는 staff) ② 판수 상품이고 담당 미지정이면 최근 14일 상담(trainer_id · utm_content) ·
  //   레벨 테스트 신청(preferred_trainer_id)의 활성 트레이너 ③ 없으면 원장(직강은 늘 ③ · Item #261 재발 방지)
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
  async function trainerFor(student, { product = null, alert = null } = {}) {
    const assigned = await activeStaffById(student && student.trainer_id);
    if (assigned) return assigned;
    if (product && product.kind === "판수") {
      const hinted = await trainerFromApplication(student, alert);
      if (hinted) return hinted;
    }
    const o = (await safe(sbSelect("staff", `select=id,name&role=eq.owner&active=eq.true&order=id.asc&limit=1`), "staff(owner)"))[0];
    return o ? { id: Number(o.id), name: o.name } : { id: null, name: "원장" };
  }

  // 추정대로 반영 — 결제 신청 한 줄 만들고 바로 승인(§18d 트리거가 본표에 넣는다) · bank_alerts 줄에 짝 기록.
  //   { alertId, studentId?, newName?, requestId?, productKey?, decidedBy } → { ok, requestId, paymentId, enrollmentId, student, product, created } | { ok:false, code, why }
  //   두 번 눌러도 한 번만: 알림 줄의 match_kind 가 비어 있을 때만 진행하고, 승인 뒤 조건부로 채운다.
  async function applyInferred({ alertId, studentId = 0, newName = null, requestId = 0, productKey = null, decidedBy = "owner", seen = null, confirmedNew = false }) {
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
      const q = (await safe(sbSelect("payment_requests", `select=id,status,student_id,student_name,kind,amount,games,trainer_id,requested_by&id=eq.${Number(requestId)}&limit=1`), "payment_requests(one)"))[0];
      if (!q) return { ok: false, code: "no_request", why: "결제 신청을 못 찾았어요" };
      const own = q.requested_by === `bank:${alert.id}`;
      if (held && !(own && q.status === "pending")) return already;
      if (q.status !== "pending") return { ok: false, code: "not_pending", why: `결제 신청 #${q.id} 은 이미 ${q.status} 이에요` };
      if (Number(q.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "신청 금액과 입금 금액이 달라요" };
      try { if ((await linkedTo([q.id], alert.id)).size) return { ok: false, code: "linked", why: `결제 신청 #${q.id} 에는 다른 입금이 이미 이어져 있어요` }; }
      catch (_) { return { ok: false, code: "read_failed", why: "입금 기록을 못 읽었어요" }; }
      let sid = Number(q.student_id) || 0;
      if (!sid) {
        const studs = await studentsByName(q.student_name);
        if (studs.length !== 1) return { ok: false, code: "unlinked", why: studs.length ? "같은 이름이 명부에 여럿이라 결제 신청 카드에서 대상을 골라 승인해 주세요" : "명부에 없는 이름이라 결제 신청 카드에서 승인해 주세요" };
        sid = studs[0].id;
      }
      const student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${sid}&limit=1`), "students(one)"))[0];
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
      const product = prods.find((p) => Number(p.amount) === Number(q.amount)) || { key: null, label: q.kind, kind: q.kind, games: q.games || 0 };
      return approve(alert, q.id, student, product, { decidedBy, nowIso, created: false, trainerId: q.trainer_id || null, fresh: own });
    }

    // ② 명부 수강생 · 새 수강생 + 정가표 상품(3 · 4순위)
    const product = prods.find((p) => p.key === productKey);
    if (!product) return { ok: false, code: "no_product", why: "정가표에 없는 상품이에요" };
    if (Number(product.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "상품 금액과 입금 금액이 달라요" };
    let student = null, created = false, open = [];      // open = 원장이 보고도 반영을 누른 대기 신청
    const confirmFirst = async (who) => {
      let c;
      try { c = await conflictsFor(who, alert, product, confirmedNew); }
      catch (e) { log.warn("[bank-match] conflicts", e && e.status ? e.status : "error"); return { ok: false, code: "read_failed", why: "지난 결제 신청을 못 읽어서 넣지 않았어요" }; }
      if (!c.conflicts.length || c.sig === seen) { open = c.conflicts.filter((r) => r.status === "pending"); return null; }
      return { ok: false, code: "conflict", why: "이 수강생에게 확인할 결제 신청이 있어요", studentId: who.id, product, ...c };
    };
    if (Number(studentId) > 0) {
      student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${Number(studentId)}&merged_into=is.null&limit=1`), "students(one)"))[0] || null;
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
      const stop = await confirmFirst(student);
      if (stop) return stop;
    } else {
      const name = String(newName || "").trim().slice(0, NAME_MAX);
      if (name.length < 2) return { ok: false, code: "no_name", why: "새 수강생 이름이 없어요" };
      const same = await studentsByName(name);
      if (same.length) return { ok: false, code: "name_exists", why: `같은 이름이 명부에 있어요: ${same.map((s) => `#${s.id}`).join(", ")}` };
      const stop = await confirmFirst({ id: 0, name });      // 명부 행을 만들기 전에 본다
      if (stop) return stop;
      try {
        student = await sbInsert("students", { name, status: "prospect", note: `통장 알림 #${alert.id} 추론 · 새 수강생` });
        created = true;
        log.log(`[bank-match] alert=${alert.id} prospect #${student && student.id}`);
      } catch (e) { log.warn("[bank-match] prospect", e && e.status ? e.status : "error"); return { ok: false, code: "insert_failed", why: "예비 수강생 등록이 안 됐어요" }; }
    }
    const tr = await trainerFor(student, { product, alert });
    let req;
    try {
      req = await sbInsert("payment_requests", {
        status: "pending", student_id: student.id, student_name: student.name, trainer_id: tr.id, trainer_name: tr.name,
        kind: product.kind, amount: Number(alert.amount), games: product.kind === "판수" && product.games > 0 ? product.games : null, quantity: 1,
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
  async function approve(alert, requestId, student, product, { decidedBy, nowIso, created, trainerId = null, fresh = false }) {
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
        if (!claimed) { await dropFresh(); return { ok: false, code: "already", why: "이 입금은 이미 처리됐어요" }; }
      } catch (e) {
        log.warn("[bank-match] claim-apply", e && e.status ? e.status : "error");
        const a = await readAlert(alert.id).catch(() => null);        // 답만 끊기고 DB 에는 적혔을 수 있다
        claimed = !!a && a.match_kind === "payment_request" && Number(a.match_ref) === rid;
        if (!claimed) { await dropFresh(); return { ok: false, code: "claim_failed", why: "입금 기록에 표시를 못 남겨서 넣지 않았어요" }; }
      }
    }
    let patched;
    try { patched = await sbPatch("payment_requests", `id=eq.${rid}&status=eq.pending`, { status: "approved", decided_by: String(decidedBy), decided_at: nowIso, student_id: student.id }); }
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
      return { ok: false, code: "not_pending", why: `결제 신청 #${rid} 은 이미 처리됐어요`, requestId: rid };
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
    let paymentId = null, enrollmentId = null;
    try {
      const row = (await sbSelect("payment_requests", `select=payment_id,lesson_enrollment_id&id=eq.${Number(requestId)}&limit=1`))[0] || {};
      paymentId = row.payment_id || null; enrollmentId = row.lesson_enrollment_id || null;
    } catch (_) {}
    log.log(`[bank-match] alert=${alert.id} apply payreq#${requestId} student#${student.id} pay=${paymentId || "-"} by=${decidedBy === "auto" ? "auto" : "owner"}`);
    if (deps.afterApprove) { try { await deps.afterApprove({ requestId: Number(requestId), studentId: student.id, trainerId: trainerId || null, requestedBy: `bank:${alert.id}`, kind: product.kind, games: product.games ?? null, created }); } catch (_) {} }
    return { ok: true, requestId: Number(requestId), paymentId, enrollmentId, student: { id: student.id, name: student.name }, product, created };
  }

  // 이어 둔 입금 줄을 놓는다 — 그 신청에 이어져 있을 때만
  async function unlink(alertId, requestId, status = "none", more = {}) {
    try { return ((await sbPatch("bank_alerts", `id=eq.${Number(alertId)}&match_kind=eq.payment_request&match_ref=eq.${Number(requestId)}`, { match_status: status, match_kind: null, match_ref: null, ...more })) || []).length > 0; }
    catch (_) { log.warn(`[bank-match] alert=${alertId} release failed`); return false; }
  }

  // 이미 이어진 입금 줄의 실제 상태(§9.45.8) — 신청을 읽어서 말한다(읽기에 실패하면 던진다)
  //   done 들어감 · stuck 이 입금이 만든 신청이 승인 전에 멈춤 · waiting 짝 신청이 승인 전 · dropped 우리가 거둔 신청에 이어진 채 남음 · closed 반려 · paired 상담 등
  async function linkedState(row) {
    const n = Number(row.match_ref), what = `${KIND_LABEL[row.match_kind] || row.match_kind} #${n}`;
    if (row.match_kind !== "payment_request") return { state: "paired", text: `${what} 와 짝이에요\n→ 신청 상태를 확인하고 진행해 주세요`, components: [] };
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
    if (row.match_kind) {
      const st = await linkedState(row);
      if (st.state !== "dropped") return { ...st, full: `💰 입금 확인 · ${headOf(row)}\n${st.text}` };
      if (!(await unlink(row.id, row.match_ref, "none", { notify_failed_at: isoNow() }))) throw new Error("release_failed");
      row = { ...row, match_status: "none", match_kind: null, match_ref: null };
    }
    const d = decide(row, await candidates(row), { now: now() });
    const v = await judge(row, d, { act: false });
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
    let r;
    if (kind === "go" && num > 0) r = await applyInferred({ alertId, studentId: num, productKey: key, decidedBy: userId, seen: m[5] || "" });
    else if (kind === "req") r = await applyInferred({ alertId, requestId: num, decidedBy: userId });
    else if (kind === "ok") r = await applyInferred({ alertId, studentId: num, productKey: key, decidedBy: userId });
    else {
      const alert = (await safe(sbSelect("bank_alerts", `select=counterparty&id=eq.${alertId}&limit=1`), "bank_alerts(name)"))[0];
      const names = nameVariants(alert && alert.counterparty);
      r = await applyInferred({ alertId, newName: names[1] || names[0] || null, productKey: key, decidedBy: userId, seen: kind === "go" ? m[5] || "" : null });
    }
    if (r && r.code === "conflict") {
      const a = (await safe(sbSelect("bank_alerts", `select=amount&id=eq.${alertId}&limit=1`), "bank_alerts(amount)"))[0] || {};
      return { content: `${kind === "go" ? "그 사이 신청이 바뀌었어요 · 다시 확인해 주세요" : "아직 넣지 않았어요 · 한 번 더 확인해 주세요"}\n${conflictLines(a.amount, r).join("\n")}`, components: conflictButtons(alertId, r), result: r };
    }
    if (r && r.ok) return { content: `✅ 반영했어요\n${appliedLine(r)}`, components: [], result: r, ...(r.open ? { follow: r.open.slice(0, 3).map(openMessage) } : {}) };
    const why = (r && r.why) || "반영하지 못했어요";
    // 이 버튼으로는 더 할 수 없는데 입금은 남아 있을 수 있다 — 실제 상태를 읽어 보여 주고, 아직이면 고를 버튼을 다시 단다
    if (r && ["already", "not_pending", "linked", "name_exists", "unsure"].includes(r.code)) return { ...(await showAgain(alertId, r.code === "already" ? "반영 안 함" : `반영 안 함 · ${why}`)), result: r };
    // 일시 오류면 버튼을 그대로 둔다(다시 누를 수 있게)
    const final = r && ["amount_mismatch", "no_product", "unlinked"].includes(r.code);
    return final ? { content: `반영 안 함 · ${why}`, components: [], result: r } : { ephemeral: `${why} · 잠시 뒤 다시 눌러 주세요`, result: r };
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
    try { await sbPatch("bank_alerts", `id=eq.${Number(id)}&notify_failed_at=not.is.null`, { notify_failed_at: null }); } catch (e) { log.warn("[bank-match] delivered", e && e.status ? e.status : "error"); }
  }

  // 글자가 똑같은 알림이 1분 넘어 또 왔다 — 짝도 포인트도 건드리지 않고 원장에게 묻는다
  async function onRepeat(row) {
    let claimed = null;
    try { claimed = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&notified_at=is.null`, { notified_at: isoNow(), notify_failed_at: isoNow() }); }
    catch (e) { log.warn("[bank-match] claim", e && e.status ? e.status : "error"); }   // 표시를 못 남겨도 묻기는 한다(넣는 것이 없다)
    if (claimed && !claimed.length) return { sent: false, already: true, repeat: true };
    const sent = await tell(repeatText(row, row.repeat), repeatButtons(row.id));
    if (sent) await delivered(row.id);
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
    return { content: s.text, components: s.components, result: s.result };
  }

  // 입금 줄 하나 판정 — 줄을 조건부로 잡은 쪽만 자동 처리한다. claimWhere = 아직 아무도 안 잡았다는 조건 · act=false 면 넣지 않고 보여 주기만
  //   금액이 같은 입금 둘이 한꺼번에 오면 차례로 본다 — 뒤의 것이 앞에서 넣은 신청을 보고 묻게(은행이 한 입금을 글 모양 둘로 보낼 때)
  async function settle(row, claimWhere, confirmedNew = false, act = true) {
    const key = Number(row.amount), prev = lanes.get(key);
    const run = (async () => {
      if (prev) { let timer; await Promise.race([prev.catch(() => {}), new Promise((r) => { timer = setTimeout(r, LANE_MS); })]); clearTimeout(timer); }
      return settleOne(row, claimWhere, confirmedNew, act);
    })();
    lanes.set(key, run);
    try { return await run; } finally { if (lanes.get(key) === run) lanes.delete(key); }
  }
  async function settleOne(row, claimWhere, confirmedNew, act) {
    let d;
    try { d = decide(row, await candidates(row), { now: now() }); }
    catch (e) { log.error("[bank-match] decide", e && e.message); d = { status: "none", pick: null, others: [], amountOnly: [] }; }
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
    if (d.status === "none") {
      try { inf = await buildInference(row, d); } catch (e) { log.warn("[bank-match] infer", e && e.message ? "error" : e); inf = null; }
      // 자동 치환(오너 확정 12/2 「29만원 외 레슨 금액은 다 트레이너 P로」) — 명부 한 명 · 금액이 맞는 상품이 **레슨 P 상품 하나**(현행 · 옛 가격 다)일 때만.
      //   직강(회) · 세트 · 기타 · 동명이인 · 새 이름 · 금액 겹침은 자동 아님(버튼 · 참고). 원장이 직접 맡는 수강생(autoExclude · 예: 폭시)은 뺀다.
      const one = inf && inf.tier === 3 && !inf.multi && inf.picks.length === 1 && inf.picks[0].kind === "student"
        && inf.picks[0].product.kind === "판수" && inf.products.length === 1 && !inf.ambiguous.length ? inf.picks[0] : null;
      if (one && !act) {
        try { const c = await conflictsFor(one.student, row, one.product); if (c.conflicts.length) inf.conflict = { studentId: one.student.id, product: one.product, ...c }; }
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
    const components = applied && applied.ok ? [] : buttonsFor(row, inf);
    const line = `[bank-match] id=${row.id} match=${d.status}${d.pick ? ` ${d.pick.kind}#${d.pick.id}` : ""}${inf ? ` infer=t${inf.tier}/${inf.picks.length}${inf.ambiguous.length ? "/amb" : ""}` : ""}${auto ? ` auto=${auto}` : ""}`;
    return { line, text: dmText(row, d, auto, inf, applied), components, result: { ...patch, auto, infer: inf ? { tier: inf.tier, picks: inf.picks.length, ambiguous: inf.ambiguous.length } : null, applied } };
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
      const open = new Map((refs.length ? await sbSelect("payment_requests", `select=id,status,requested_by,decided_by,created_at&id=in.(${refs.join(",")})&status=in.(pending,void)`) : []).map((q) => [Number(q.id), q]));
      const due = rows.map((r) => ({ r, why: renotifyWhy(r, open.get(Number(r.match_ref)), at) })).filter((x) => x.why).sort((a, b) => a.r.id - b.r.id);
      let sent = 0, failed = 0;
      for (const { r, why } of due.slice(0, RENOTIFY_BATCH)) {
        let ok = null;
        try { ok = await renotifyOne(r, why); } catch (e) { log.warn(`[bank-match] id=${r.id} renotify`, e && e.status ? e.status : "error"); }   // 못 읽으면 차례를 쓰지 않고 다음 번에
        if (ok === true) sent += 1; else if (ok === false) failed += 1;
      }
      return { due: due.length, sent, failed };
    } finally { running = false; }
  }
  function renotifyWhy(r, q, at) {
    const got = Date.parse(r.received_at || ""), last = Date.parse(r.notified_at || "");
    if (!r.notified_at) return got + RENOTIFY.unsent[0] <= at ? "new" : null;                       // 저장만 되고 판정을 못 한 줄
    if (r.notify_failed_at && renotifyDue(Date.parse(r.notify_failed_at), RENOTIFY.unsent, last, at)) return "unsent";
    if (r.notify_failed_at || r.match_kind !== "payment_request" || !q) return null;
    const own = q.requested_by === `bank:${r.id}`;
    if (q.status === "pending" && own) return renotifyDue(Date.parse(q.created_at || ""), RENOTIFY.stuck, last, at) ? "stuck" : null;
    if (q.status === "void") return own && q.decided_by === `bank:${r.id}` && renotifyDue(got, RENOTIFY.stuck, last, at) ? "stuck" : null;
    return renotifyDue(got, RENOTIFY.waiting, last, at) ? "waiting" : null;
  }
  const RENOTIFY_HEAD = { new: "늦게 알려요 · 앞 알림이 안 갔을 수 있는 입금이에요", unsent: "다시 알려요 · 앞 알림이 안 갔을 수 있는 입금이에요",
    stuck: "다시 알려요 · 포인트가 아직 안 들어간 입금이에요", waiting: "다시 알려요 · 하루 넘게 승인 전인 신청의 입금이에요" };
  // → true 보냄 · false 못 보냄 · null 다른 서버가 먼저 잡음
  async function renotifyOne(row, why) {
    let text, components;
    const asks = !row.match_kind && !row.match_status;       // 아직 판정 안 한 줄 = 「새 입금인가」를 묻던 줄이거나 저장만 된 줄
    const before = asks ? (await sbSelect("bank_alerts", `select=id,received_at,match_kind,match_ref&account_key=eq.${enc(row.account_key)}&direction=eq.in&amount=eq.${Number(row.amount)}&${row.counterparty ? `counterparty=eq.${enc(row.counterparty)}` : "counterparty=is.null"}&id=lt.${Number(row.id)}&order=id.desc&limit=1`))[0] || null : null;
    if (why === "new" && asks && !before) {
      const s = await settle(row, "notified_at=is.null", false, false);
      if (!s.claimed) return null;
      ({ text, components } = s);
    } else {
      if (asks) { text = repeatText(row, before); components = repeatButtons(row.id); }
      else { const p = await present(row); text = p.full; components = p.components; }
      const same = row.notified_at ? `notified_at=eq.${enc(row.notified_at)}` : "notified_at=is.null";
      const got = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&${same}`, { notified_at: isoNow(), ...(row.notify_failed_at ? {} : { notify_failed_at: isoNow() }) });
      if (!got || !got.length) return null;
    }
    const sent = await tell(`${RENOTIFY_HEAD[why]}\n${text}`, components);
    if (sent) await delivered(row.id);
    log.log(`[bank-match] id=${row.id} renotify=${why} dm=${sent ? "sent" : "failed"}`);
    return sent;
  }
  return { candidates, onSaved, buildInference, applyInferred, onButton, studentsByName, approvalGuard, linkAlert, delivered, renotify };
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

module.exports = { handleBankButton, BUTTON_RE, RENOTIFY, RENOTIFY_KEY, renotifyDue, codeScore, consultCode, depositorName, WINDOW_MS, WIDE_MS, RECENT_MS, LOW_REMAIN, KIND_LABEL, AUTO_AMOUNT, autoConfirmable, nameParts, nameScore, nameVariants,
  TRAINER_UTM_NAME, trainerNameFromUtm, productsFor, productFor, prodLabel, decide, infer, inferLines, buttonsFor, appliedLine, dmText, kstDate, createBankMatch };
