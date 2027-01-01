"use strict";
// ═══════════════ 토스페이먼츠 결제 승인 (POST /api/payments/confirm) — PG 심사 레드팀 FIX_BEFORE_MERGE(#768 · 12/4) ═══════════════
//   ① 금액 정본 검사 — 화면이 보낸 amount 를 그대로 믿지 않는다. 정본 상품표에 없는 금액은 토스에 승인 요청도 하지 않고 400.
//      승인 뒤 상품 키(orderId 에 실림) · totalAmount 짝이 정본과 어긋나면 그 결제를 바로 취소하고 400(위변조 차단).
//   ② 테스트 키 분리 — 서버 TOSS_SECRET_KEY 가 test_ 로 시작하면 isTest: true. 운영 알림에 「실제 입금 아님」 라벨,
//      신청(consults) 상태는 건드리지 않는다(돈 0원인 심사 테스트가 실제 슬롯을 오염시키지 않게).
//   ③ 라이브 결제 → 신청 입금 완료 — orderId(MRI-A{신청번호}-…)의 신청을 paid 로 바꿔 이틀 뒤 원장에게 가는 「입금 확인이 안 됐어」 알림을 막는다.
//      바꾸는 것은 paid_status 하나(입금 전 · 취소 아닌 신청만) — 「신청 완료」 전환 · 원장 DM 은 level-test-intake 1분 틱이 그대로 한다.
// ⚠️ 시크릿 키는 Railway 환경변수(TOSS_SECRET_KEY)에만. 프론트 · 깃허브 · 로그에 남기지 않는다.

const { LESSON_STOP_MS, STOPPED_TEXT } = require("./course-hours.cjs");

// 정본 상품표 — apply.html consultFee() 와 이름 · 금액이 같아야 한다(scripts/toss-pg-review.test.cjs 가 대조).
//   30회 · 100회 의 두 번째 금액 = 이무리 유튜브 멤버십 첫 결제 10% 할인(index.html 가격표 · 1회 한정).
//   until = 1월 8일까지 결제창에 뜨는 이름(「첫날 진단 포함」). 1월 9일 0시(KST)부터 화면이 name 을 쓴다 — 날짜는 lesson-rules.js 한 곳.
//   서버는 둘 다 언제나 받는다: 8일 밤에 창을 열고 9일에 결제를 마쳐도, 이름이 아니라 상품 키와 금액으로 맞춘다.
//   주말 자유반 · 통합반 4종(2026-12-13 · Item #266 후속 · 오너 승인).
const PRODUCTS = Object.freeze([
  Object.freeze({ key: "levelTest", name: "1:1 정밀 레벨 테스트 (단품)", amounts: Object.freeze([20000]) }),
  Object.freeze({ key: "lesson10", name: "레슨 10회 수강권", until: "레슨 10회 수강권 (첫날 진단 포함)", amounts: Object.freeze([55000]) }),
  Object.freeze({ key: "lesson20", name: "레슨 20회 수강권", until: "레슨 20회 수강권 (첫날 진단 포함)", amounts: Object.freeze([105000]) }),
  Object.freeze({ key: "lesson30", name: "레슨 30회 수강권", until: "레슨 30회 수강권 (첫날 진단 포함)", amounts: Object.freeze([150000, 135000]) }),
  Object.freeze({ key: "lesson100", name: "레슨 100회 수강권", until: "레슨 100회 수강권 (첫날 진단 포함)", amounts: Object.freeze([480000, 432000]) }),
  Object.freeze({ key: "weekend", name: "주말 자유반 (월)", amounts: Object.freeze([199000]) }),
  Object.freeze({ key: "weekendDirect", name: "주말 자유반 직강생가 (월)", amounts: Object.freeze([149000]) }),
  Object.freeze({ key: "weekendTrial", name: "주말 자유반 체험 (1일)", amounts: Object.freeze([39000]) }),
  Object.freeze({ key: "combo", name: "통합반 (지정 8회 + 주말 자유반 4주)", amounts: Object.freeze([429000]) }),
]);
const ALLOWED_AMOUNTS = Object.freeze([...new Set(PRODUCTS.flatMap((p) => p.amounts))]);
const TEST_LABEL = "[PG 심사 테스트 결제 — 실제 입금 아님]";

// 레슨 수강권은 2027-01-02 부터 새로 팔지 않는다(오너 2026-12-30). 그 전에 연 결제창에서 늦게 결제한 것만 받는다.
//   주문번호의 상품 키와 창을 연 시각으로 가른다 — 토스에 승인 요청을 하기 전에 막아서 돈이 빠져나가지 않는다.
//   키가 없는 주문은 옛 신청 화면에서 연 창이다 — 레슨 금액은 다른 상품과 겹치지 않아 금액으로 알아본다.
//   그 전에 신청해 두고 결제만 늦은 분은 받는다(신청이 들어온 날로 본다 · appliedBefore).
const STOPPED = Object.freeze(["lesson10", "lesson20", "lesson30", "lesson100"]);
const STOPPED_AMOUNTS = Object.freeze(PRODUCTS.filter((p) => STOPPED.includes(p.key)).flatMap((p) => p.amounts));
const CHECK_FAILED_TEXT = "신청 내용을 확인하지 못했어요. 돈은 나가지 않았으니 잠시 뒤 새로 고침해 주세요";
function stoppedOrder(orderId, amount) {
  const key = productKeyFromOrderId(orderId);
  if (key ? !STOPPED.includes(key) : !STOPPED_AMOUNTS.includes(Number(amount))) return false;
  const m = /^MRI-(?:A\d{1,12}-)?(?:P[A-Za-z]+\d*-)?(\d{13})-/.exec(String(orderId));
  return !(m && Number(m[1]) < LESSON_STOP_MS);
}

const isTestKey = (secret) => String(secret || "").startsWith("test_");
const allowedAmount = (n) => Number.isInteger(n) && ALLOWED_AMOUNTS.includes(n);
const named = (p, n) => p.name === n || p.until === n;
// orderId 「MRI-(A{신청번호}-)P{상품 키}-…」 → 상품 키(없으면 null — 이 표시가 없던 때 열린 결제창)
function productKeyFromOrderId(orderId) {
  const m = /^MRI-(?:A\d{1,12}-)?P([A-Za-z]+\d*)-/.exec(String(orderId || ""));
  return m ? m[1] : null;
}
// 승인 뒤 어떤 상품인가 — 상품 키 + 금액. 키가 없는 주문만 이름으로 찾는다. 안 맞으면 null.
//   이름이 **다른 상품의 것**이면 키가 맞아도 null — 100회 이름을 붙여 20,000원을 내는 꼴을 막는다.
function matchProduct({ orderId, orderName, amount }) {
  const n = String(orderName || ""), key = productKeyFromOrderId(orderId);
  const byName = PRODUCTS.find((x) => named(x, n)) || null;
  const p = key ? PRODUCTS.find((x) => x.key === key) || null : byName;
  if (!p || !p.amounts.includes(Number(amount)) || (byName && byName !== p)) return null;
  return p;
}
// orderId 「MRI-A{신청번호}-…」 → 신청 번호(없으면 null) — apply.html payBtn 이 만드는 모양
function consultNoFromOrderId(orderId) {
  const m = /^MRI-A(\d{1,12})-/.exec(String(orderId || ""));
  return m ? Number(m[1]) : null;
}
const ORDER_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;          // 토스 orderId 규칙
const PAYMENT_KEY_RE = /^[A-Za-z0-9_-]{1,200}$/;

function alertText({ isTest, data, orderId, consultNo, slot }) {
  const head = isTest ? `🧪 ${TEST_LABEL} 카드 결제창 승인 확인` : "💳 **카드·간편결제 결제 완료 (실제 결제)**";
  const lines = [head,
    `· 항목: ${data.orderName || "-"}`,
    `· 금액: ${Number(data.totalAmount).toLocaleString("ko-KR")}원${isTest ? " (테스트 · 청구 없음)" : ""}`,
    `· 결제수단: ${data.method || "-"}`,
    `· 주문번호: \`${orderId}\``,
    `· 승인시각: ${data.approvedAt || "-"}`];
  if (consultNo) {
    const s = isTest ? "테스트 결제라 신청 상태는 그대로(입금 대기)"
      : slot === "paid" ? "입금 완료로 바꿈(48시간 자동 취소 막음)"
      : slot === "skipped" ? "이미 입금 완료이거나 취소된 신청 — 확인 필요"
      : "입금 완료로 못 바꿈 — 직접 확인 필요";
    lines.push(`· 신청 #${consultNo}: ${s}`);
  }
  return lines.join("\n");
}

// deps: fetch, env(), sbPatch(table, filter, patch) | null, log, now()
function createTossConfirm(deps) {
  const log = deps.log || console;
  const now = deps.now || (() => Date.now());
  const env = deps.env || (() => process.env);

  async function tossCall(path, secret, body) {
    const auth = Buffer.from(secret + ":").toString("base64");
    const r = await deps.fetch("https://api.tosspayments.com/v1/payments" + path, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  // 주문번호에 실린 신청이 레슨을 멈추기 전에 들어왔나
  async function appliedBefore(orderId) {
    const no = consultNoFromOrderId(orderId);
    if (!no || !deps.sbSelect) return false;
    const [c] = await deps.sbSelect("consults", `select=id,created_at&id=eq.${no}&limit=1`);
    return !!c && Date.parse(c.created_at) < LESSON_STOP_MS;
  }

  return async function confirm(req, res) {
    try {
      const b = req.body || {};
      const paymentKey = String(b.paymentKey || ""), orderId = String(b.orderId || "");
      const amount = Number(b.amount);
      if (!paymentKey || !orderId || !b.amount) return res.status(400).json({ error: "missing_params" });
      if (!PAYMENT_KEY_RE.test(paymentKey) || !ORDER_ID_RE.test(orderId)) return res.status(400).json({ error: "invalid_params" });
      // ① 정본에 없는 금액 — 토스에 승인 요청 자체를 하지 않는다
      if (!allowedAmount(amount)) return res.status(400).json({ error: "invalid_amount" });
      if (stoppedOrder(orderId, amount)) {
        let before;
        try { before = await appliedBefore(orderId); }
        catch (e) { log.warn(`[toss] stop_check ${e?.status || "error"}`); return res.status(503).json({ error: "check_failed", message: CHECK_FAILED_TEXT }); }
        if (!before) return res.status(400).json({ error: "product_stopped", message: STOPPED_TEXT });
      }
      const E = env();
      const secret = E.TOSS_SECRET_KEY;
      if (!secret) return res.status(503).json({ error: "no_toss_secret_key" });
      const isTest = isTestKey(secret);

      const c = await tossCall("/confirm", secret, { paymentKey, orderId, amount });
      if (!c.ok) return res.status(c.status).json({ error: c.data.message || "confirm_failed", code: c.data.code });
      const data = c.data;
      // ① 승인 뒤 짝 검사 — 상품 키와 금액이 정본 짝이 아니면(예: 100회에 20,000원) 바로 취소
      const product = matchProduct({ orderId, orderName: data.orderName, amount: data.totalAmount });
      if (!product || Number(data.totalAmount) !== amount) {
        const cx = await tossCall(`/${encodeURIComponent(paymentKey)}/cancel`, secret, { cancelReason: "결제 금액 · 상품 불일치(자동 취소)" }).catch(() => ({ ok: false }));
        log.warn(`[toss] amount_mismatch ${orderId} cancel=${cx.ok ? "ok" : "fail"}`);
        return res.status(400).json({ error: "amount_mismatch", cancelled: !!cx.ok });
      }

      // 알림 · 결과 화면의 이름 — 결제할 때 뜬 이름 그대로. 정본에 없는 이름이면 정본 이름으로 바꿔 적는다
      if (!named(product, data.orderName)) data.orderName = product.name;

      // ③ 라이브 결제만 신청을 입금 완료로(테스트 결제는 실제 슬롯을 건드리지 않는다)
      const consultNo = consultNoFromOrderId(data.orderId || orderId);
      let slot = null;
      if (consultNo && !isTest) {
        if (deps.sbPatch && E.SUPABASE_URL) {
          try {
            const got = await deps.sbPatch("consults", `id=eq.${consultNo}&paid_status=eq.unpaid&status=neq.cancelled`,
              { paid_status: "paid", updated_at: new Date(now()).toISOString() });
            slot = Array.isArray(got) && got.length ? "paid" : "skipped";
          } catch (e) { slot = "failed"; log.warn(`[toss] consult #${consultNo}`, e && e.status ? e.status : "error"); }
        } else slot = "failed";
      }

      // ② 운영 알림 — 테스트 결제는 라벨로 실제 입금 알림과 갈라 놓는다
      const WEBHOOK = E.DISCORD_APPLY_WEBHOOK;
      if (WEBHOOK) {
        Promise.resolve(deps.fetch(WEBHOOK, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: alertText({ isTest, data, orderId, consultNo, slot }), allowed_mentions: { parse: [] } }),
        })).catch(() => {});
      }
      // ④ 라이브 결제 확정 후속 연동(디코 역할 자동 부여 등) — 비동기 · 격리 처리(실패해도 결제 확정 응답에 영향 없음)
      if (!isTest && typeof deps.onConfirmed === "function") {
        Promise.resolve().then(() => deps.onConfirmed({
          productKey: product.key, productLabel: product.name, amount: data.totalAmount,
          consultNo: consultNo || null, orderId: data.orderId || orderId,
        })).catch((e) => log.warn("[toss] onConfirmed", e && e.message ? e.message : "error"));
      }
      return res.json({ ok: true, isTest, orderId: data.orderId, orderName: data.orderName, amount: data.totalAmount,
        method: data.method, approvedAt: data.approvedAt, consultNo: consultNo || null, ...(isTest ? {} : { consultPaid: slot === "paid" }) });
    } catch (e) {
      log.error("[toss] confirm", e && e.message);
      return res.status(500).json({ error: "confirm_error" });
    }
  };
}

module.exports = { PRODUCTS, stoppedOrder, ALLOWED_AMOUNTS, TEST_LABEL, isTestKey, allowedAmount, matchProduct, productKeyFromOrderId, consultNoFromOrderId, alertText, createTossConfirm };
