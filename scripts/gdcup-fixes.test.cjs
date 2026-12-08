// node --test scripts/gdcup-fixes.test.cjs — G드컵 #120 · #123 · #124 순수 헬퍼 단위 테스트
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const gd = require("../gdcup-helpers.cjs");

test("#120 gdcup-edit — contact 미전달 시 기존 패치/감사 동작 불변", () => {
  const out = gd.buildGdcupEditPatch({
    cur: { bpi: 120, audit: [] },
    members: [{ ign: "A", tier: "A" }],
    bpi: 125,
    weight: 1.0,
    capWarnings: [],
    nowIso: "2026-12-08T12:00:00.000Z",
  });
  assert.equal(out.error, undefined);
  assert.equal(out.contactUpdated, false);
  assert.deepEqual(out.patch, { members: [{ ign: "A", tier: "A" }], bpi: 125, weight: 1.0 });
  assert.equal("contact" in out.patch, false);
  assert.equal("audit" in out.patch, false);
});

test("#120 gdcup-edit — contact 문자열 trim · 100자 제한 · 감사 기록 포함(원문 PII 미노출)", () => {
  const longContact = "  010-1234-5678 " + "x".repeat(120) + "  ";
  const out = gd.buildGdcupEditPatch({
    cur: { bpi: 120, audit: [{ prev: true }] },
    members: [{ ign: "A", tier: "A" }],
    bpi: 120,
    weight: 1.0,
    capWarnings: [],
    contactRaw: longContact,
    approvedBy: "운영진A",
    reason: "로스터 교체로 팀장 연락처 변경",
    nowIso: "2026-12-08T12:00:00.000Z",
  });
  assert.equal(out.error, undefined);
  assert.equal(out.contactUpdated, true);
  assert.equal(out.patch.contact.length, 100);
  assert.equal(out.patch.contact.startsWith("010-1234-5678"), true);
  assert.equal(out.patch.audit.length, 2);
  assert.deepEqual(out.patch.audit[1], {
    contactUpdated: true,
    approvedBy: "운영진A",
    reason: "로스터 교체로 팀장 연락처 변경",
    at: "2026-12-08T12:00:00.000Z",
  });
  // 개인정보 원문이 감사 기록에 실리지 않는다
  assert.equal(JSON.stringify(out.patch.audit).includes("010-1234-5678"), false);
});

test("#120 gdcup-edit — contact 비문자열 거절 · 권장 초과와 동시 감사 병합", () => {
  assert.deepEqual(
    gd.buildGdcupEditPatch({ cur: {}, members: [], bpi: 0, weight: 1, contactRaw: 12345 }),
    { error: "invalid_contact" }
  );
  const both = gd.buildGdcupEditPatch({
    cur: { bpi: 100, audit: [] },
    members: [],
    bpi: 200,
    weight: 1.2,
    capWarnings: ["over_cap"],
    contactRaw: "  @leader  ",
    approvedBy: "원장",
    nowIso: "2026-12-08T12:00:00.000Z",
  });
  assert.equal(both.patch.contact, "@leader");
  assert.equal(both.patch.audit.length, 1);
  assert.equal(both.patch.audit[0].capExceeded, true);
  assert.equal(both.patch.audit[0].contactUpdated, true);
  assert.deepEqual(both.patch.audit[0].reasons, ["over_cap"]);
});

test("#123 gdcup-list — confirmedOnly=1|true 만 status=eq.confirmed · 기본은 neq.cancelled 유지", () => {
  assert.equal(gd.isConfirmedOnly("1"), true);
  assert.equal(gd.isConfirmedOnly("true"), true);
  assert.equal(gd.isConfirmedOnly("TRUE"), true);
  assert.equal(gd.isConfirmedOnly("0"), false);
  assert.equal(gd.isConfirmedOnly("false"), false);
  assert.equal(gd.isConfirmedOnly(undefined), false);

  assert.match(gd.gdcupListQuery(4, undefined), /&status=neq\.cancelled&season=eq\.4&/);
  assert.match(gd.gdcupListQuery(4, "0"), /&status=neq\.cancelled&season=eq\.4&/);
  assert.match(gd.gdcupListQuery(4, "1"), /&status=eq\.confirmed&season=eq\.4&/);
  assert.match(gd.gdcupListQuery(4, "true"), /&status=eq\.confirmed&season=eq\.4&/);
});

test("#124 gdcup-team-brands — 시즌 교차 필터로 이전 시즌 미참가 팀 브랜드 유입 차단", () => {
  const brands = [
    { team_name: "시즌2옛팀", color: "#111", emblem: "a" },
    { team_name: "재참가팀", color: "#222", emblem: "b" },
    { team_name: "시즌4신규팀", color: "#333", emblem: "c" },
  ];
  const s4Apps = [
    { team_name: "재참가팀" },
    { team_name: "시즌4신규팀" },
  ];
  const filtered = gd.filterTeamBrandsBySeason(brands, s4Apps);
  assert.deepEqual(filtered.map((b) => b.team_name), ["재참가팀", "시즌4신규팀"]);
  assert.deepEqual(gd.filterTeamBrandsBySeason(brands, []), []);
});
