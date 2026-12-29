"use strict";
// 슬래시 명령 A · B · C 자동 검증(12/2 감사 Item #38 1단계 · 1202_디코_봇_및_슬래시커맨드_정리감사.md §3)
//   A — 일반 멤버 `/` 에 뜨는 명령은 MRI 3개(/전적등록 · /역할군신청 · /연결신청) · GmI 1개(/등록계)뿐이다
//   B — 운영진 · 트레이너 · 오너 명령 31개는 전부 default_member_permissions("32" | "8") 이거나 봇 DM 전용(contexts:[1])이다
//   C — 7개는 어느 등록 목록에도 없다(처리기 · 데이터는 보존)
// 이 시험은 env 를 읽지 않는다 — 길드 분리 · BOT_PAYREQ · LINK_GUILD_IDS 조합을 env 인자로 돌려 본다.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const S = require("../slash-commands.cjs");

const A_MAIN = ["전적등록", "역할군신청", "연결신청"];
const A_GMI = ["등록계"];
const B_STAFF = [   // "32" MANAGE_GUILD — MRI 운영진 7 + 트레이너 수업 · 입금 6 + 계정 연결 4
  "수료처리", "전적요청", "반배정", "수강종료", "정합성점검", "성장등록버튼", "성장재계산",
  "수업잡기", "수업변경", "수업취소", "입금받음", "수업등록", "수강생등록",
  "연결승인", "연결현황", "닉네임등록", "연결후보",
];
const B_OWNER = [   // "8" ADMINISTRATOR — GmI 오너 전용 킬내기 · 코인 10 + /연결해제
  "킬내기팀등록", "킬내기집계", "킬내기이탈", "킬내기기록", "킬내기팀교환", "킬내기교체",
  "킬내기포스터", "킬내기스위치", "킬내기코인", "기프티콘넣기", "연결해제",
];
const B_DM = ["승급", "등록계현황", "역할군"];   // 글로벌 · 봇 DM 전용(contexts:[1]) — 종전부터 서버 `/` 미노출
const C_RETIRED = ["참석취합", "참석현황", "피드백채널현황", "판수정정", "결제신청", "사칭신고판", "공식계정안내"];

const ENVS = [
  { GUILD_ID: "1", LESSON_GUILD_ID: "2", BOT_PAYREQ: "1", LINK_GUILD_IDS: "3,4" },   // 운영 모양(길드 분리 · 결제 플래그 켬)
  { GUILD_ID: "1", LESSON_GUILD_ID: "1" },                                            // 같은 길드 폴백
  { GUILD_ID: "1" },                                                                   // LESSON 미설정
  {},                                                                                  // env 없음(스모크)
];
const names = (list) => list.map((c) => c.name);
const registered = (c) => [...c.main, ...c.gmi, ...c.link, ...c.global];
const dmOnly = (c) => Array.isArray(c.contexts) && c.contexts.length === 1 && c.contexts[0] === 1;

test("분류표 합계 — A 4 + B 31 + C 7 = 42(감사 §3 전수)", () => {
  const all = [...A_MAIN, ...A_GMI, ...B_STAFF, ...B_OWNER, ...B_DM, ...C_RETIRED];
  assert.equal(all.length, 42);
  assert.equal(new Set(all).size, 42, "이름이 겹치면 분류표가 틀린 것");
  assert.equal(B_STAFF.length + B_OWNER.length + B_DM.length, 31);
});

test("A군 — 일반 멤버 `/` 노출은 MRI 3개 · GmI 1개뿐 (env 조합 전부)", () => {
  for (const env of ENVS) {
    const c = S.catalog(env);
    assert.deepEqual(names(c.main.filter(S.isPublic)).sort(), [...A_MAIN].sort(), `main ${JSON.stringify(env)}`);
    assert.deepEqual(names(c.gmi.filter(S.isPublic)), A_GMI, `gmi ${JSON.stringify(env)}`);
    assert.deepEqual(names(c.global.filter(S.isPublic)), [], `글로벌은 전부 봇 DM 전용이어야 서버 \`/\` 에 안 뜬다 ${JSON.stringify(env)}`);
    assert.deepEqual(names(c.link.filter(S.isPublic)), ["연결신청"], `LINK_GUILD_IDS 서버도 수강생 /연결신청 하나만 ${JSON.stringify(env)}`);
  }
});

test("A군 — 노출 4개에는 권한 숨김이 없다", () => {
  const c = S.catalog(ENVS[0]);
  for (const n of [...A_MAIN, ...A_GMI]) {
    const hits = registered(c).filter((x) => x.name === n && !dmOnly(x));
    assert.ok(hits.length >= 1, `/${n} 이 길드 목록에 없다`);
    for (const h of hits) assert.equal(h.default_member_permissions, undefined, `/${n} 에 권한 숨김이 붙었다`);
  }
});

test("B군 — 31개 전원 default_member_permissions 또는 봇 DM 전용", () => {
  const c = S.catalog(ENVS[0]);
  const byName = new Map(); for (const x of registered(c)) if (!byName.has(x.name)) byName.set(x.name, x);
  for (const n of B_STAFF) {
    const x = byName.get(n); assert.ok(x, `/${n} 이 등록 목록에 없다`);
    assert.equal(x.default_member_permissions, "32", `/${n} 은 MANAGE_GUILD("32")`);
  }
  for (const n of B_OWNER) {
    const x = byName.get(n); assert.ok(x, `/${n} 이 등록 목록에 없다`);
    assert.equal(x.default_member_permissions, "8", `/${n} 은 ADMINISTRATOR("8")`);
  }
  for (const n of B_DM) {
    const x = byName.get(n); assert.ok(x, `/${n} 이 등록 목록에 없다`);
    assert.ok(dmOnly(x), `/${n} 은 contexts:[1](봇 DM 전용) 그대로`);
    assert.deepEqual(x.integrationTypes, [0]);
  }
  // 같은 이름이 여러 목록에 있으면(계정 연결 묶음 · LINK_GUILD_IDS) 권한도 같아야 한다
  for (const x of registered(c)) {
    const first = byName.get(x.name);
    assert.equal(x.default_member_permissions, first.default_member_permissions, `/${x.name} 권한이 목록마다 다르다`);
  }
});

test("B군 — 숨긴 명령은 전부 B 분류표 안에 있다(새 명령이 몰래 숨거나 몰래 노출되지 않게)", () => {
  for (const env of ENVS) {
    const c = S.catalog(env);
    const hidden = new Set(registered(c).filter((x) => x.default_member_permissions).map((x) => x.name));
    const expectHidden = new Set([...B_STAFF, ...B_OWNER].filter((n) => !(n === "수강생등록" && !(env.LESSON_GUILD_ID && env.LESSON_GUILD_ID !== env.GUILD_ID))));
    assert.deepEqual([...hidden].sort(), [...expectHidden].sort(), JSON.stringify(env));
    // 봇 DM 전용 = B 의 3개 + /연결신청 의 글로벌 복제(서버 쪽은 길드 명령으로 노출되는 A군)
    const dm = new Set(registered(c).filter(dmOnly).map((x) => x.name));
    assert.deepEqual([...dm].sort(), [...B_DM, "연결신청"].sort());
  }
});

test("권한 값은 discord.js transformCommand 가 그대로 받는 모양 — 숫자 문자열 · 허용값 두 가지뿐", () => {
  for (const x of registered(S.catalog(ENVS[0]))) {
    if (x.default_member_permissions === undefined) continue;
    assert.equal(typeof x.default_member_permissions, "string", `/${x.name}`);
    assert.ok(["8", "32"].includes(x.default_member_permissions), `/${x.name} 허용 밖 권한 ${x.default_member_permissions}`);
    assert.equal(x.defaultMemberPermissions, undefined, `/${x.name} camelCase 가 섞이면 snake_case 를 덮어쓴다`);
  }
  assert.deepEqual(S.PERM, { STAFF: "32", OWNER: "8" });
  assert.equal(S.staffOnly({ name: "x" }).default_member_permissions, "32");
  assert.equal(S.ownerOnly({ name: "x" }).default_member_permissions, "8");
});

test("C군 — 7개는 어느 등록 목록에도 없다 · RETIRED 가 그 7개다", () => {
  assert.deepEqual([...S.RETIRED_NAMES].sort(), [...C_RETIRED].sort());
  for (const env of ENVS) {
    const reg = new Set(names(registered(S.catalog(env))));
    for (const n of C_RETIRED) assert.ok(!reg.has(n), `/${n} 이 다시 등록 목록에 들어왔다 ${JSON.stringify(env)}`);
  }
  // 모듈이 스스로 만드는 명령도 비어 있어야 한다(anti-scam 은 처리기는 두고 등록만 끈다)
  const antiScam = require("../anti-scam.cjs");
  assert.deepEqual(antiScam.REGISTER_COMMANDS, []);
  assert.deepEqual(names(antiScam.COMMANDS), ["사칭신고판", "공식계정안내"], "처리기 이름표는 그대로");
});

test("C군 — 처리기 코드는 남아 있다(등록만 뺐다 · DB · 표 무접촉)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  for (const n of ["참석취합", "참석현황", "피드백채널현황", "판수정정"]) assert.ok(src.includes(`commandName === "${n}"`) || src.includes(`commandName !== "${n}"`), `/${n} 처리기가 server.js 에서 사라졌다`);
  assert.ok(src.includes(`"결제신청"`), "/결제신청 처리기가 server.js 에서 사라졌다");
  const anti = fs.readFileSync(path.join(__dirname, "..", "anti-scam.cjs"), "utf8");
  assert.ok(anti.includes(`itx.commandName === "사칭신고판"`), "/사칭신고판 처리기가 anti-scam.cjs 에서 사라졌다");
  // 정의 자체도 남겨 둔다(되살릴 때 옵션표를 다시 짜지 않게)
  assert.equal(S.CORRECTION_CMD.name, "판수정정");
  assert.equal(S.PAYREQ_CMD.name, "결제신청");
  assert.deepEqual(names(S.RETIRED_OPS_CMDS), ["참석취합", "참석현황", "피드백채널현황"]);
});

test("/연결신청 — 길드 명령 + 글로벌 DM 전용 두 벌 · 같은 이름 · 같은 칸", () => {
  assert.equal(S.LINKREQ_CMD.name, "연결신청");
  assert.equal(S.LINKREQ_CMD.contexts, undefined, "길드 명령에는 contexts 를 두지 않는다");
  assert.deepEqual(S.LINKREQ_DM_CMD.contexts, [1]);
  assert.deepEqual(S.LINKREQ_DM_CMD.integrationTypes, [0]);
  assert.deepEqual(S.LINKREQ_DM_CMD.options, S.LINKREQ_CMD.options);
  assert.ok(S.mainGuildCommands({ GUILD_ID: "1" }).some((c) => c === S.LINKREQ_CMD));
  assert.ok(S.linkGuildCommands().some((c) => c === S.LINKREQ_CMD));
  assert.ok(S.globalCommands().some((c) => c === S.LINKREQ_DM_CMD));
  assert.ok(!S.gmiGuildCommands().some((c) => c.name === "연결신청"), "GmI 클랜 서버에는 안 올린다");
});

test("길드별 목록 모양 — 종전 등록 규칙 유지(순서 · 분리 폴백)", () => {
  // 메인: 운영 7+1 → 수업 계열 → 연결 묶음 → /연결신청 → /역할군신청 맨 뒤(설계 §2)
  const split = names(S.mainGuildCommands({ GUILD_ID: "1", LESSON_GUILD_ID: "2" }));
  assert.equal(split[0], "전적등록");
  assert.equal(split[split.length - 1], "역할군신청");
  assert.ok(split.includes("수업등록") && split.includes("수강생등록"));
  const same = names(S.mainGuildCommands({ GUILD_ID: "1", LESSON_GUILD_ID: "1" }));
  assert.ok(same.includes("수업등록") && !same.includes("수강생등록"), "같은 길드면 종전 폴백대로 /수업등록 만");
  assert.deepEqual(names(S.gmiGuildCommands()).slice(0, 2), ["등록계", "킬내기팀등록"]);
  assert.equal(names(S.gmiGuildCommands()).length, 8, "/등록계 + 킬내기 6 + 포스터 1 (코인 3종은 killrace-coin-bot 이 따로 만든다)");
  assert.deepEqual(names(S.globalCommands()), ["승급", "등록계현황", "연결신청", "역할군"]);
  // 전 · 후 수치(감사 §3 · PR 본문 근거) — 등록 고유 이름 35 = A 4 + B 31
  const uniq = new Set(names(registered(S.catalog(ENVS[0]))));
  assert.equal(uniq.size, 35);
  assert.equal(uniq.size + C_RETIRED.length, 42);
});

test("/수업등록 — 1월 9일 수업부터 그룹은 앱으로 보낸다 · 개인레슨 · 그 앞 날의 그룹 · 강의 · 진단상담은 그대로 · 쓰기 전에 멈춘다", () => {
  const go = (guboon, type, day) => S.lessonGroupClosed({ guboon, type, day });
  for (const type of ["관전형", "참여형"]) {
    assert.match(go("레슨", type, "2027-01-09"), /앱에서 완료해 주세요/);
    assert.equal(go("레슨", type, "2027-01-08"), null);
  }
  for (const [g, t] of [["레슨", null], ["레슨", "개인"], ["강의", null], ["진단상담", null]]) assert.equal(go(g, t, "2027-01-20"), null);
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const from = src.indexOf('itx.commandName !== "수업등록"'), stop = src.indexOf("lessonGroupClosed({", from);
  assert.ok(from > 0 && stop > from && stop < src.indexOf("runLessonRegister(itx, ctx)", from) && stop < src.indexOf("await itx.deferReply", from));
});

test("모듈은 부작용이 없다 — env 를 읽지 않고 같은 env 면 같은 목록", () => {
  const a = names(S.mainGuildCommands({ GUILD_ID: "1", LESSON_GUILD_ID: "2" }));
  const b = names(S.mainGuildCommands({ GUILD_ID: "1", LESSON_GUILD_ID: "2" }));
  assert.deepEqual(a, b);
  const src = fs.readFileSync(path.join(__dirname, "..", "slash-commands.cjs"), "utf8");
  assert.ok(!/process\.env/.test(src), "slash-commands.cjs 는 process.env 를 직접 읽지 않는다(목록 조립은 인자 env)");
});
