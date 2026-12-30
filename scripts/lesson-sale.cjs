// 시험 도우미 — 앱이 레슨 수강권을 팔던 때의 목록을 끼운다. 운영 목록은 2027-01-02 부터 비어 있다(payreq-intake.cjs PORTAL_PRODUCTS).
//   신청 라우트의 수량 · 카드 · 현금영수증 · 중복 막기는 상품이 있어야 볼 수 있어서 시험에서만 쓴다. student-portal.cjs 를 부르기 전에 require 한다.
"use strict";
const P = require("../payreq-intake.cjs");
const real = P.loadProducts;
let on = true;
P.loadProducts = async () => {
  const list = await real();
  if (!on) return list;
  const { STOPPED_LESSONS } = await import("../config/payments.js");
  return STOPPED_LESSONS.map((p) => ({ ...p, kind: "판수", ...(p.games === 100 ? { quantityMax: 1 } : {}) }));
};
module.exports = { selling: (v) => { on = v; } };
