"use strict";
// node --test scripts/student-reactivate.test.cjs — 유료 결제·등록 시 수강생 자동 활성 전환 가드 + DDL 파일 검증 (Item #680)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  REACTIVATABLE_STATUSES,
  ELIGIBLE_PAYMENT_KINDS,
  isEligibleKind,
  ensureStudentActiveOnPayment,
} = require("../student-reactivate.cjs");

const silent = { log() {}, warn() {}, error() {} };

function makeFakeDb(students) {
  const rows = students.map((s) => ({ ...s }));
  const patches = [];
  const selects = [];
  const sbSelect = async (table, query) => {
    selects.push({ table, query });
    if (table !== "students") return [];
    const m = /id=eq\.(\d+)/.exec(query);
    const id = m ? Number(m[1]) : 0;
    return rows.filter((r) => r.id === id).map((r) => ({ ...r }));
  };
  const sbPatch = async (table, filter, patch) => {
    patches.push({ table, filter, patch });
    if (table !== "students") return [];
    const mId = /id=eq\.(\d+)/.exec(filter);
    const id = mId ? Number(mId[1]) : 0;
    const hit = rows.filter((r) =>
      r.id === id
      && r.merged_into == null
      && REACTIVATABLE_STATUSES.includes(r.status),
    );
    for (const r of hit) Object.assign(r, patch);
    return hit.map((r) => ({ ...r }));
  };
  return { rows, patches, selects, sbSelect, sbPatch };
}

test("isEligibleKind: lesson · set · 판수 · 세트만 대상", () => {
  for (const k of ELIGIBLE_PAYMENT_KINDS) assert.equal(isEligibleKind(k), true, k);
  for (const k of ["consult", "상담", "sales", "강의", "기타", "adjust", "", null]) {
    assert.equal(isEligibleKind(k), false, String(k));
  }
});

test("done · paused · prospect 수강생은 lesson/set 결제 시 active 전환 + trainer_id 빈칸만 채움", async () => {
  const db = makeFakeDb([
    { id: 45, status: "done", trainer_id: 2, merged_into: null },
    { id: 170, status: "prospect", trainer_id: null, merged_into: null },
    { id: 171, status: "paused", trainer_id: null, merged_into: null },
  ]);

  // 1) done + 기존 trainer_id=2 있음 → active 전환, trainer_id 덮어쓰기 금지
  const r1 = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 45, kind: "lesson", trainerId: 5 },
  );
  assert.deepEqual(r1, { ok: true, reactivated: true, trainerFilled: false });
  assert.equal(db.rows[0].status, "active");
  assert.equal(db.rows[0].trainer_id, 2);

  // 2) prospect + trainer_id=null → active 전환 + trainer_id=5 채움
  const r2 = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 170, kind: "판수", trainerId: 5 },
  );
  assert.deepEqual(r2, { ok: true, reactivated: true, trainerFilled: true });
  assert.equal(db.rows[1].status, "active");
  assert.equal(db.rows[1].trainer_id, 5);

  // 3) paused + trainer_id=null + set 결제 → active 전환 + trainer_id=4 채움
  const r3 = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 171, kind: "set", trainerId: 4 },
  );
  assert.deepEqual(r3, { ok: true, reactivated: true, trainerFilled: true });
  assert.equal(db.rows[2].status, "active");
  assert.equal(db.rows[2].trainer_id, 4);

  // 4) 멱등성 — 이미 active 인 행에 재호출 시 PATCH 0회
  const beforePatches = db.patches.length;
  const r4 = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 45, kind: "lesson", trainerId: 5 },
  );
  assert.equal(r4.ok, true);
  assert.equal(r4.reactivated, false);
  assert.equal(db.patches.length, beforePatches);
});

test("무효 결제 · 합친 명부 · 비대상 kind · DB 오류는 안전하게 무시(throw 금지)", async () => {
  const db = makeFakeDb([
    { id: 10, status: "done", trainer_id: null, merged_into: 99 },
    { id: 11, status: "done", trainer_id: null, merged_into: null },
  ]);

  const merged = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 10, kind: "lesson", trainerId: 5 },
  );
  assert.equal(merged.reactivated, false);
  assert.equal(db.rows[0].status, "done");

  const voided = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 11, kind: "lesson", voided: true, trainerId: 5 },
  );
  assert.equal(voided.reactivated, false);

  const consult = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 11, kind: "consult", trainerId: 5 },
  );
  assert.equal(consult.reactivated, false);
  assert.equal(db.patches.length, 0);

  // enrollmentActive=true 면 kind 없이도 동작
  const enr = await ensureStudentActiveOnPayment(
    { sbSelect: db.sbSelect, sbPatch: db.sbPatch, log: silent },
    { studentId: 11, enrollmentActive: true, trainerId: 5 },
  );
  assert.equal(enr.reactivated, true);
  assert.equal(db.rows[1].status, "active");
  assert.equal(db.rows[1].trainer_id, 5);

  // sbPatch 오류 시 throw 금지
  const errRes = await ensureStudentActiveOnPayment(
    {
      sbSelect: async () => [{ id: 12, status: "done", trainer_id: null, merged_into: null }],
      sbPatch: async () => { throw new Error("boom"); },
      log: silent,
    },
    { studentId: 12, kind: "lesson", trainerId: 5 },
  );
  assert.equal(errRes.ok, false);
  assert.equal(errRes.reactivated, false);
});

test("DDL 마이그레이션 SQL 파일 검증 — 멱등 트리거 · COALESCE(trainer_id) · 수동 승인 주석 포함", () => {
  const sqlPath = path.join(__dirname, "..", "supabase", "migrations", "20261223_0120_auto_reactivate_student_on_enrollment.sql");
  assert.ok(fs.existsSync(sqlPath), "마이그레이션 SQL 파일이 존재해야 함");
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.fn_reactivate_student_on_enrollment\(\)/);
  assert.match(sql, /trainer_id\s*=\s*COALESCE\(trainer_id,\s*NEW\.trainer_id\)/);
  assert.match(sql, /merged_into IS NULL/);
  assert.match(sql, /status IN \('done', 'paused', 'prospect'\)/);
  assert.match(sql, /AFTER INSERT ON public\.lesson_enrollments/);
  assert.match(sql, /AFTER INSERT ON public\.payments/);
  assert.match(sql, /NEW\.kind IN \('lesson', 'set'\) AND NEW\.voided_at IS NULL/);
  assert.match(sql, /프로덕션 DB 에 아직 적용되지 않았다|원장님 최종 승인 후/);
});
