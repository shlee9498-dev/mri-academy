"use strict";
// ═══════════════ 토스페이먼츠 결제 승인 (POST /api/payments/confirm) — PG 심사 레드팀 FIX_BEFORE_MERGE(#768 · 12/4) ═══════════════
//   ① 금액 정본 검사 — 화면이 보낸 amount 를 그대로 믿지 않는다. 정본 상품표에 없는 금액은 토스에 승인 요청도 하지 않고 400.
//      승인 뒤 토스가 돌려준 orderName · totalAmount 짝이 정본과 어긋나면 그 결제를 바로 취소하고 400(위변조 차단).
//   ② 테스트 키 분리 — 서버 TOSS_SECRET_KEY 가 test_ 로 시작하면 isTest: true. 운영 알림에 「실제 입금 아님」 라벨,
//      신청(consults) 상태는 건드리지 않는다(돈 0원인 심사 테스트가 실제 슬롯을 오염시키지 않게).
//   ③ 라이브 결제 → 신청 입금 완료 — orderId(MRI-A{신청번호}-…)의 신청을 paid 로 바꿔 48시간 입금 기한 자동 취소를 막는다.
//      바꾸는 것은 paid_status 하나(입금 전 · 취소 아닌 신청만) — 「신청 완료」 전환 · 원장 DM 은 level-test-intake 1분 틱이 그대로 한다.
// ⚠️ 시크릿 키는 Railway 환경변수(TOSS_SECRET_KEY)에만. 프론트 · 깃허브 · 로그에 남기지 않는다.

// 정본 상품표 — apply.html consultFee() 와 이름 · 금액이 같아야 한다(scripts/toss-pg-review.test.cjs 가 대조).
//   30회 · 100회 의 두 번째 금액 = 이무리 유튜브 멤버십 첫 결제 10% 할인(index.html 가격표 · 1회 한정).
//   주말 자유반 · 통합반 4종(2026-12-13 · Item #266 후속 · 오너 승인).
const PRODUCTS = Object.freeze([
  Object.freeze({ name: "1:1 정밀 레벨 테스트 (단품)", amounts: Object.freeze([20000]) }),
  Object.freeze({ name: "레슨 10회 수강권 (첫날 진단 포함)", amounts: Object.freeze([55000]) }),
  Object.freeze({ name: "레슨 20회 수강권 (첫날 진단 포함)", amounts: Object.freeze([105000]) }),
  Object.freeze({ name: "레슨 30회 수강권 (첫날 진단 포함)", amounts: Object.freeze([150000, 135000]) }),
  Object.freeze({ name: "레슨 100회 수강권 (첫날 진단 포함)", amounts: Object.freeze([480000, 432000]) }),
  Object.freeze({ name: "주말 자유반 (월)", amounts: Object.freeze([199000]) }),
  Object.freeze({ name: "주말 자유반 직강생가 (월)", amounts: Object.freeze([149000]) }),
  Object.freeze({ name: "주말 자유반 체험 (1일)", amounts: Object.freeze([39000]) }),
  Object.freeze({ name: "통합반 (지정 8회 + 주말 자유반 4주)", amounts: Object.freeze([429000]) }),
]);
const ALLOWED_AMOUNTS = Object.freeze([...new Set(PRODUCTS.flatMap((p) => p.amounts))]);
const TEST_LABEL = "[PG 심사 테스트 결제 — 실제 입금 아님]";

const isTestKey = (secret) => String(secret || "").startsWith("test_");
const allowedAmount = (n) => Number.isInteger(n) && ALLOWED_AMOUNTS.includes(n);
// 승인 뒤 토스 응답의 상품명 · 금액 짝이 정본과 맞는가
function matchProduct(orderName, amount) {
  const p = PRODUCTS.find((x) => x.name === String(orderName || ""));
  return !!p && p.amounts.includes(Number(amount));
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

  return async function confirm(req, res) {
    try {
      const b = req.body || {};
      const paymentKey = String(b.paymentKey || ""), orderId = String(b.orderId || "");
      const amount = Number(b.amount);
      if (!paymentKey || !orderId || !b.amount) return res.status(400).json({ error: "missing_params" });
      if (!PAYMENT_KEY_RE.test(paymentKey) || !ORDER_ID_RE.test(orderId)) return res.status(400).json({ error: "invalid_params" });
      // ① 정본에 없는 금액 — 토스에 승인 요청 자체를 하지 않는다
      if (!allowedAmount(amount)) return res.status(400).json({ error: "invalid_amount" });
      const E = env();
      const secret = E.TOSS_SECRET_KEY;
      if (!secret) return res.status(503).json({ error: "no_toss_secret_key" });
      const isTest = isTestKey(secret);

      const c = await tossCall("/confirm", secret, { paymentKey, orderId, amount });
      if (!c.ok) return res.status(c.status).json({ error: c.data.message || "confirm_failed", code: c.data.code });
      const data = c.data;
      // ① 승인 뒤 짝 검사 — 상품명과 금액이 정본 짝이 아니면(예: 100P 이름에 20,000원) 바로 취소
      if (!matchProduct(data.orderName, data.totalAmount) || Number(data.totalAmount) !== amount) {
        const cx = await tossCall(`/${encodeURIComponent(paymentKey)}/cancel`, secret, { cancelReason: "결제 금액 · 상품 불일치(자동 취소)" }).catch(() => ({ ok: false }));
        log.warn(`[toss] amount_mismatch ${orderId} cancel=${cx.ok ? "ok" : "fail"}`);
        return res.status(400).json({ error: "amount_mismatch", cancelled: !!cx.ok });
      }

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
      return res.json({ ok: true, isTest, orderId: data.orderId, orderName: data.orderName, amount: data.totalAmount,
        method: data.method, approvedAt: data.approvedAt, consultNo: consultNo || null, ...(isTest ? {} : { consultPaid: slot === "paid" }) });
    } catch (e) {
      log.error("[toss] confirm", e && e.message);
      return res.status(500).json({ error: "confirm_error" });
    }
  };
}

module.exports = { PRODUCTS, ALLOWED_AMOUNTS, TEST_LABEL, isTestKey, allowedAmount, matchProduct, consultNoFromOrderId, alertText, createTossConfirm };
