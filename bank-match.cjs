"use strict";
const { ensureStudentActiveOnPayment, isEligibleKind } = require("./student-reactivate.cjs");
const { loadTrace, settleTrainer } = require("./lesson-intake.cjs");
const { isClosedId, isClosedUtm, isLessonKind, clearedTrainer, UNASSIGNED_NAME } = require("./closed-trainers.cjs");
const { dayUnknown, dayOf, fixPaidOn, ruleText } = require("./payreq-paid-on.cjs");
const { payDay } = require("./voucher-rules.cjs");
const { NEW_RULES_FROM } = require("./lesson-rules.js");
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
const WINDOW_MS = 48 * 3600_000;
const WIDE_MS = 14 * 86400_000;      // 2순위 — 48시간을 넘겨 입금한 신청까지(14일)
const RECENT_MS = 7 * 86400_000;     // 4순위 — 이름 없는 입금 · 최근 7일 금액 같은 결제 신청
const LOW_REMAIN = 5;                // 4순위 — 잔여 P 가 이만큼 이하면 재결제 임박 후보
const MAX_HINTS = 5;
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
// 옛 가격은 2026-12-31 까지 통장에 들어온 돈만(오너 결정 · §9.92). 은행이 적은 입금 시각(occurred_at)으로만 가른다 — 알림이 온 때는 입금한 때가 아니다.
//   그 뒤에 들어왔거나 시각을 못 읽었으면 까닭 한 줄(저절로 넣지 않는다) · 옛 가격이 아니거나 31일까지면 null
const OLD_PRICE_END = Date.parse("2027-01-01T00:00:00+09:00");
function oldPriceNote(alert, products) {
  if (!(products || []).some((p) => p.oldPrice)) return null;
  const at = Date.parse(alert.occurred_at || "");
  if (!Number.isFinite(at)) return "통장에 들어온 시각을 못 읽어서 옛 가격을 저절로 넣지 않았어요 · 12월 31일까지 들어온 돈이면 옛 가격이 맞아요";
  return at < OLD_PRICE_END ? null : "1월 1일부터 들어온 옛 가격이라 저절로 넣지 않았어요 · 옛 가격으로 받을지 정해 주세요";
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
function buttonsFor(alert, inf) {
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
  return `결제 신청 #${r.requestId} 승인 · ${who} · ${what}${r.created ? " · 예비 수강생 새로 등록" : ""}\n${ledger}${paidDayLine(r.paidDay)}`;
}
// 들어간 결제한 날 — 승인 뒤에 다시 읽은 값이다(§9.91.8). 규칙은 회차가 들어가는 결제에만 붙는다. undefined = 볼 날이 없음 · null = 못 읽음
//   은행 시각을 못 읽고 알림이 온 날로 정했는데 그날이 기준일이면, 전날 밤에 들어온 돈일 수 있어 한 번 보라고 적는다
function paidDayLine(d) {
  if (d === undefined) return "";
  if (!d || !d.day) return "\n결제한 날을 다시 읽지 못했어요. 관리 화면의 이용 기간에서 확인해 주세요";
  return `\n결제한 날 ${d.day}${d.lesson ? ` · ${ruleText(d.day)}` : ""}${d.lesson && d.from === "alert_seen" && d.day === NEW_RULES_FROM ? "\n통장에 들어온 시각을 못 읽어서 알림이 온 날로 적었어요. 다르면 관리 화면의 이용 기간에서 고쳐 주세요" : ""}`;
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
    return `💰 입금 확인 · ${head}\n이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요\n${appliedLine(applied)}`;
  }
  const hint = d.amountOnly.length ? `\n참고 · 금액만 같은 신청: ${d.amountOnly.slice(0, 3).map(ref).join(", ")}` : "";
  const lines = inferLines(inf);
  const extra = lines.length ? `\n${lines.join("\n")}` : "";
  const tail = inf && inf.picks.length ? "→ 맞는 버튼을 눌러 주세요 · 다른 상품이거나 따로 합의한 건이면 직접 처리" : "→ 누구 입금인지 확인해 주세요";
  return `💰 짝 없는 입금 · ${head}\n48시간 안 열린 신청 중 금액 · 이름이 맞는 게 없어요${hint}${extra}\n${tail}`;
}

// ═══════════════ DB 읽기 · 기록 · DM ═══════════════
// deps: sbSelect, sbPatch, sbInsert, notifyOwner(text, { components }) → true/false, levelTestFee, products() → DEPOSIT_PRODUCTS,
//       lowRemaining() → [{ id, name, remain }], autoKnown() → bool(env AUTO_MATCH_KNOWN_STUDENT ≠ "0"), autoExclude() → [명부 번호](원장 직접 담당),
//       afterApprove(info), now, log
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
  const NOT_CARD = "or=(pay_channel.is.null,pay_channel.neq.groble)";   // 카드 결제 신청은 통장 입금의 짝이 아니다

  async function candidates(alert, { windowMs = WINDOW_MS } = {}) {
    const at = Date.parse(alert.occurred_at || alert.posted_at || "") || now();
    const since = new Date(at - windowMs).toISOString();
    const amt = Number(alert.amount);
    const levelFee = await fee();
    const [pr, ia, co] = await Promise.all([
      safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,created_at,memo,student_id&status=eq.pending&amount=eq.${amt}&created_at=gte.${since}&${NOT_CARD}&limit=20`), "payment_requests"),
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
      ...pr.map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null })),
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
    const rows = await safe(sbSelect("payment_requests", `select=id,student_name,kind,amount,created_at,memo,student_id&status=eq.pending&amount=eq.${Number(alert.amount)}&created_at=gte.${since}&${NOT_CARD}&order=created_at.desc&limit=10`), "payment_requests(recent)");
    return rows.map((r) => ({ kind: "payment_request", id: r.id, name: depositorName(r), amount: r.amount, created_at: r.created_at, product: r.kind || null, student_id: r.student_id || null }));
  }

  // 옛 가격 입금(§9.92) — 12월 31일까지 들어온 돈은 종전대로(명부 한 명이면 저절로) · 그 뒤거나 시각을 못 읽었으면 저절로 넣지 않고 원장에게 묻는다(버튼은 그대로).
  function askOldPrice(inf, alert) {
    const note = inf && oldPriceNote(alert, inf.products);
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
  async function applyInferred({ alertId, studentId = 0, newName = null, requestId = 0, productKey = null, decidedBy = "owner", pickedDay = null }) {
    const alert = (await safe(sbSelect("bank_alerts", `select=id,amount,counterparty,direction,occurred_at,posted_at,received_at,match_status,match_kind,match_ref&id=eq.${Number(alertId)}&limit=1`), "bank_alerts"))[0];
    if (!alert) return { ok: false, code: "no_alert", why: "알림 줄을 못 찾았어요" };
    if (alert.match_kind) return { ok: false, code: "already", why: `이미 ${KIND_LABEL[alert.match_kind] || alert.match_kind} #${alert.match_ref} 로 처리됐어요` };
    if (alert.direction !== "in") return { ok: false, code: "not_incoming", why: "입금 줄이 아니에요" };
    const prods = await products();
    const nowIso = new Date(now()).toISOString();
    const paidOn = kstDate(alertAt(alert, now()));

    // ① 대기 결제 신청 승인(2 · 4순위) — 명부 번호가 없으면 이름 정확 일치 한 명으로 잇는다
    if (Number(requestId) > 0) {
      const q = (await safe(sbSelect("payment_requests", `select=id,status,student_id,student_name,kind,amount,games,trainer_id,requested_by,pay_channel,hold_note,memo,paid_on&id=eq.${Number(requestId)}&limit=1`), "payment_requests(one)"))[0];
      if (!q) return { ok: false, code: "no_request", why: "결제 신청을 못 찾았어요" };
      if (q.status !== "pending") return { ok: false, code: "not_pending", why: `결제 신청 #${q.id} 은 이미 ${q.status === "approved" ? "승인했어요. 이 입금이 그 신청의 돈이면 더 할 일이 없어요" : "반려했어요. 이 입금은 직접 처리해 주세요"}` };
      if (Number(q.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "신청 금액과 입금 금액이 달라요. 직접 처리해 주세요" };
      const stop = requestStop(q);
      if (stop) return { ok: false, code: "stopped", why: stop };
      let sid = Number(q.student_id) || 0;
      if (!sid) {
        const studs = await studentsByName(q.student_name);
        if (studs.length !== 1) return { ok: false, code: "unlinked", why: studs.length ? "같은 이름이 명부에 여럿이라 결제 신청 카드에서 대상을 골라 승인해 주세요" : "명부에 없는 이름이라 결제 신청 카드에서 승인해 주세요" };
        sid = studs[0].id;
      }
      const student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${sid}&limit=1`), "students(one)"))[0];
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
      // 입금 시각을 못 읽었고 신청한 날과 알림이 온 날의 규칙이 갈리면 원장이 고를 때까지 승인하지 않는다(§9.91.8) — 고른 날은 승인 화면과 같은 기록으로 남는다
      try {
        const d = await dayOf({ sbSelect }, q);
        const split = d && d.from !== "owner" ? payDay(d.day, alert).split : null;
        // 고른 뒤 승인이 막혀 다른 날을 다시 고르면 마지막에 고른 날로 적는다 — 은행이 적은 시각이 있으면 고르는 버튼이 없었으니 그대로 둔다
        const again = d && d.from === "owner" && pickedDay && pickedDay !== d.day && !alert.occurred_at;
        if (split && !split.includes(pickedDay)) return { ok: false, code: "pick_day", split, requestId: Number(q.id), why: "통장에 들어온 시각을 못 읽어서 결제한 날을 정하지 못했어요" };
        if (split || again) {
          const set = await fixPaidOn({ sbSelect, sbInsert, sbPatch, today: kstDate(now()) }, q.id, pickedDay, { id: decidedBy, name: "owner" });
          if (!set.ok) return { ok: false, code: "day_failed", why: `결제한 날을 적지 못했어요(${set.text})` };
        }
      } catch (e) { log.warn("[bank-match] day", e && e.status ? e.status : "error"); return { ok: false, code: "day_failed", why: "결제한 날을 읽거나 적지 못했어요" }; }
      // 신청에 새로 받지 않는 트레이너가 적혀 있으면 승인 전에 비운다(§9.90) — 대기 중일 때만. 못 비우면 승인도 안 한다.
      const cleared = clearedTrainer(q);
      if ("trainer_id" in cleared) {
        const rows = await sbPatch("payment_requests", `id=eq.${Number(q.id)}&status=eq.pending`, cleared).catch(() => null);
        if (!rows || !rows.length) return { ok: false, code: "clear_failed", why: "담당 칸을 비우지 못했어요" };
        Object.assign(q, cleared);
      }
      const product = prods.find((p) => Number(p.amount) === Number(q.amount)) || { key: null, label: q.kind, kind: q.kind, games: q.games || 0 };
      return approve(alert, q.id, student, product, { decidedBy, nowIso, created: false, trainerId: q.trainer_id || null });
    }

    // ② 명부 수강생 · 새 수강생 + 정가표 상품(3 · 4순위)
    const product = prods.find((p) => p.key === productKey);
    if (!product) return { ok: false, code: "no_product", why: "정가표에 없는 상품이에요. 직접 처리해 주세요" };
    if (Number(product.amount) !== Number(alert.amount)) return { ok: false, code: "amount_mismatch", why: "상품 금액과 입금 금액이 달라요. 직접 처리해 주세요" };
    let student = null, created = false;
    if (Number(studentId) > 0) {
      student = (await safe(sbSelect("students", `select=id,name,status,trainer_id&id=eq.${Number(studentId)}&merged_into=is.null&limit=1`), "students(one)"))[0] || null;
      if (!student) return { ok: false, code: "no_student", why: "명부 행이 없어요" };
    } else {
      const name = String(newName || "").trim().slice(0, NAME_MAX);
      if (name.length < 2) return { ok: false, code: "no_name", why: "새 수강생 이름이 없어요" };
      const same = await studentsByName(name);
      if (same.length) return { ok: false, code: "name_exists", why: `같은 이름이 명부에 있어요: ${same.map((s) => `#${s.id}`).join(", ")}. 그분이 맞는지 보고 직접 처리해 주세요` };
      try {
        student = await sbInsert("students", { name, status: "prospect", note: `통장 알림 #${alert.id} 추론 · 새 수강생` });
        created = true;
        log.log(`[bank-match] alert=${alert.id} prospect #${student && student.id}`);
      } catch (e) { log.warn("[bank-match] prospect", e && e.status ? e.status : "error"); return { ok: false, code: "insert_failed", why: "예비 수강생 등록이 안 됐어요" }; }
    }
    // 같은 수강생 · 같은 금액 신청이 살아 있으면(대기 · 14일 안 승인) 두 번 넣지 않는다(§9.40 과 같은 규칙)
    const dupRows = await safe(sbSelect("payment_requests", `select=id,status,amount,created_at,pay_channel&student_id=eq.${student.id}&status=in.(pending,approved)&amount=eq.${Number(alert.amount)}&order=id.desc&limit=5`), "payment_requests(dup)");
    const dup = dupRows.find((r) => r.status === "pending" || now() - Date.parse(r.created_at) <= WIDE_MS);
    if (dup) {
      const next = dup.status !== "pending" ? "같은 돈이면 그대로 두고, 따로 한 번 더 산 것이면 직접 처리해 주세요"
        : dup.pay_channel === "groble" ? `카드로 결제하지 않았으면 #${dup.id} 을 반려하고 이 글의 버튼을 다시 눌러 주세요`
        : `#${dup.id} 신청 글에서 승인하거나, 반려하고 이 글의 버튼을 다시 눌러 주세요`;
      return { ok: false, code: "duplicate", why: `같은 금액 ${dup.pay_channel === "groble" ? "카드 " : ""}결제 신청 #${dup.id}(${dup.status === "pending" ? "대기" : "14일 안 승인"})이 이미 있어요. ${next}`, requestId: dup.id };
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
    return approve(alert, req.id, student, product, { decidedBy, nowIso, created, trainerId: tr.id || null });
  }

  // 승인(status → approved · §18d) → bank_alerts 짝 기록 → 본표 번호 다시 읽기
  async function approve(alert, requestId, student, product, { decidedBy, nowIso, created, trainerId = null }) {
    let patched;
    try { patched = await sbPatch("payment_requests", `id=eq.${Number(requestId)}&status=eq.pending&hold_note=is.null`, { status: "approved", decided_by: String(decidedBy), decided_at: nowIso, student_id: student.id }); }
    catch (e) {
      let why = ""; try { why = String(JSON.parse(e && e.body || "{}").message || ""); } catch (_) {}
      log.warn("[bank-match] approve", e && e.status ? e.status : "error");
      return { ok: false, code: "db_rejected", why: `DB 가 승인을 거부했어요${why ? ` — ${why.slice(0, 200)}` : ""} · 결제 신청 #${requestId} 은 대기 그대로`, requestId };
    }
    if (!Array.isArray(patched) || !patched.length) return { ok: false, code: "not_pending", why: `결제 신청 #${requestId} 은 방금 처리됐거나 승인이 멈췄어요. 그 신청 글을 확인해 주세요`, requestId };
    let claimed = [];
    try { claimed = await sbPatch("bank_alerts", `id=eq.${Number(alert.id)}&match_kind=is.null`, { match_status: "matched", match_kind: "payment_request", match_ref: Number(requestId) }); }
    catch (e) { log.warn("[bank-match] claim-apply", e && e.status ? e.status : "error"); }
    if (!claimed || !claimed.length) log.warn(`[bank-match] alert=${alert.id} already claimed after approve #${requestId}`);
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
    let paymentId = null, enrollmentId = null, paidDay = null;
    try {
      const row = (await sbSelect("payment_requests", `select=id,kind,paid_on,memo,payment_id,lesson_enrollment_id&id=eq.${Number(requestId)}&limit=1`))[0] || {};
      paymentId = row.payment_id || null; enrollmentId = row.lesson_enrollment_id || null;
      const d = await dayOf({ sbSelect }, row);
      paidDay = d ? { ...d, lesson: true } : row.paid_on && !dayUnknown(row) ? { day: String(row.paid_on).slice(0, 10), from: "request", lesson: false } : undefined;
    } catch (_) {}
    log.log(`[bank-match] alert=${alert.id} apply payreq#${requestId} student#${student.id} pay=${paymentId || "-"} by=${decidedBy === "auto" ? "auto" : "owner"}`);
    if (deps.afterApprove) { try { await deps.afterApprove({ requestId: Number(requestId), studentId: student.id, trainerId: trainerId || null, requestedBy: `bank:${alert.id}`, kind: product.kind, games: product.games ?? null, created }); } catch (_) {} }
    return { ok: true, requestId: Number(requestId), paymentId, enrollmentId, student: { id: student.id, name: student.name }, product, created, paidDay };
  }

  // 버튼 눌림(디스코드 어댑터는 server.js) — { customId, userId, ownerId } → { content, components: [] } | { ephemeral }
  async function onButton({ customId, userId, ownerId }) {
    const id = String(customId || "");
    const m = /^bank(ok|new|req|no):(\d+)(?::(\d+))?(?::([a-z0-9]+))?$/i.exec(id);
    if (!m) return null;
    if (!ownerId || String(userId) !== String(ownerId)) return { ephemeral: "원장만 누를 수 있어요" };
    const kind = m[1], alertId = Number(m[2]), num = m[3] != null ? Number(m[3]) : 0, key = String(m[4] || "");
    if (kind === "no") return { content: "직접 처리로 두었어요 · 상품 · 회차는 통장 보고 지금처럼 정하고 결제 기록은 회계 대조로", components: [] };
    let r;
    if (kind === "req") r = await applyInferred({ alertId, requestId: num, decidedBy: String(userId), pickedDay: /^\d{8}$/.test(key) ? key.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") : null });
    else if (kind === "ok") r = await applyInferred({ alertId, studentId: num, productKey: key, decidedBy: String(userId) });
    else {
      const alert = (await safe(sbSelect("bank_alerts", `select=counterparty&id=eq.${alertId}&limit=1`), "bank_alerts(name)"))[0];
      const names = nameVariants(alert && alert.counterparty);
      r = await applyInferred({ alertId, newName: names[1] || names[0] || null, productKey: key, decidedBy: String(userId) });
    }
    if (r && r.ok) return { content: `✅ 반영했어요\n${appliedLine(r)}`, components: [], result: r };
    const why = (r && r.why) || "반영하지 못했어요";
    // 날을 골라야 하면 그 글에서 바로 고르게 한다 — 누르면 그날로 적고 승인까지 이어진다
    if (r && r.code === "pick_day") return { content: `→ ${why}. 통장에서 실제로 들어온 날을 골라 주세요\n${r.split.map((d) => `→ ${d} · ${ruleText(d)}`).join("\n")}`, result: r,
      components: [{ type: 1, components: [...r.split.map((d) => ({ type: 2, style: 3, label: `${d} 에 들어왔어요`, custom_id: `bankreq:${alertId}:${r.requestId}:${d.replace(/-/g, "")}` })),
        { type: 2, style: 2, label: "다른 상품 · 직접 처리", custom_id: `bankno:${alertId}` }] }] };
    // 이 입금이 이미 처리된 것만 버튼을 거둔다. 막힌 것은 까닭과 다음에 할 일만 원장에게 보이고 버튼은 그대로 둔다 — 풀고 나서 다시 누를 수 있게
    if (r && r.code === "already") return { content: `반영 안 함 · ${why}`, components: [], result: r };
    const blocked = r && ["stopped", "not_pending", "duplicate", "amount_mismatch", "no_product", "unlinked", "name_exists"].includes(r.code);
    return { ephemeral: blocked ? why : `${why} · 잠시 뒤 다시 눌러 주세요`, result: r };
  }

  // 저장된 새 줄 하나에 대해 한 번만 부른다(중복 알림은 저장이 안 되므로 여기까지 안 온다 = DM 1회)
  async function onSaved(row) {
    if (!row || !row.id) return { skipped: "no_row" };
    if (row.direction !== "in" || !(Number(row.amount) > 0)) return { skipped: "not_incoming" };   // 출금 · 못 읽은 줄은 저장만
    let d;
    try { d = decide(row, await candidates(row), { now: now() }); }
    catch (e) { log.error("[bank-match] decide", e && e.message); d = { status: "none", pick: null, others: [], amountOnly: [] }; }
    if (d.status !== "none") d.note = oldPriceNote(row, productsFor(await products(), row.amount));
    const patch = {
      match_status: d.status,
      match_kind: d.pick ? d.pick.kind : null,
      match_ref: d.pick ? Number(d.pick.id) : null,
    };
    // 먼저 「알림 보냄 표시」를 조건부로 잡고(notified_at is null) 잡은 경우에만 보낸다 — 같은 줄로 DM 두 번 없음
    let claimed = [];
    try { claimed = await sbPatch("bank_alerts", `id=eq.${Number(row.id)}&notified_at=is.null`, { ...patch, notified_at: new Date(now()).toISOString() }); }
    catch (e) { log.warn("[bank-match] claim", e && e.status ? e.status : "error"); return { ...patch, sent: false }; }
    if (!claimed || !claimed.length) return { ...patch, sent: false, already: true };
    // 자동 입금 완료(§9.45.6) — 줄을 잡은 쪽만(같은 알림으로 두 번 바꾸지 않는다) · 입금 전 · 취소 아닌 상담만 조건부로 바꾼다
    let auto = null;
    if (autoConfirmable(row, d)) {
      try {
        const got = await sbPatch("consults", `id=eq.${Number(d.pick.id)}&paid_status=eq.unpaid&status=neq.cancelled`,
          { paid_status: "paid", intake_state: "confirmed", updated_at: new Date(now()).toISOString() });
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
      if (one && autoKnown() && autoExcluded(one.student.id)) inf.hints.push(`${one.student.name} #${one.student.id} 은 원장이 직접 맡는 수강생이라 자동 반영 안 해요`);
      else if (one && autoKnown()) {
        try { applied = await applyInferred({ alertId: row.id, studentId: one.student.id, productKey: one.product.key, decidedBy: "auto" }); }
        catch (e) { applied = { ok: false, code: "error", why: "반영 중 오류" }; }
        if (applied && applied.ok) auto = "known";
        else inf.hints.push(`자동 반영을 못 했어요 · ${(applied && applied.why) || "오류"}`);
      }
    }
    const components = applied && applied.ok ? [] : buttonsFor(row, inf);
    let sent = false;
    try { sent = !!(await notifyOwner(dmText(row, d, auto, inf, applied), { components })); } catch (_) { sent = false; }
    if (!sent) {
      try { await sbPatch("bank_alerts", `id=eq.${Number(row.id)}`, { notify_failed_at: new Date(now()).toISOString() }); } catch (_) {}
    }
    log.log(`[bank-match] id=${row.id} match=${d.status}${d.pick ? ` ${d.pick.kind}#${d.pick.id}` : ""}${inf ? ` infer=t${inf.tier}/${inf.picks.length}${inf.ambiguous.length ? "/amb" : ""}` : ""}${auto ? ` auto=${auto}` : ""} dm=${sent ? "sent" : "failed"}`);  // 금액 · 이름 없음
    return { ...patch, sent, auto, infer: inf ? { tier: inf.tier, picks: inf.picks.length, ambiguous: inf.ambiguous.length } : null, applied };
  }
  return { candidates, onSaved, buildInference, applyInferred, onButton, studentsByName };
}

module.exports = { OLD_PRICE_END, oldPriceNote, requestStop, codeScore, consultCode, depositorName, WINDOW_MS, WIDE_MS, RECENT_MS, LOW_REMAIN, KIND_LABEL, AUTO_AMOUNT, autoConfirmable, nameParts, nameScore, nameVariants,
  TRAINER_UTM_NAME, trainerNameFromUtm, productsFor, productFor, prodLabel, decide, infer, inferLines, buttonsFor, appliedLine, dmText, kstDate, createBankMatch };
