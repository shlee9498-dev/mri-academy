// ─────────────────────────────────────────────────────────────────────────────
// /pubg-app Phase 5 단위 시험 (Item #61)
//   · 4맵 브리핑 콜아웃 사전 72개 — 초성 · 한글 · 영문 부분일치 · 맵/상황 필터 · 즐겨찾기 · 3초 퀴즈 연결
//   · GmI 5v5 폭파 라이브 응답 정규화 — 화이트리스트 · 길이/범위 자르기 · 방 비밀번호 미노출
//   · 보안 감사 — 사전 검색 ReDoS 타이밍 · 새 화면 코드 innerHTML 0 · 폴링 fetch 옵션
//   · 스토어 프리플라이트 검증기 — 저장소 통과 · 고장 낸 사본에서 FAIL/WARN 검출
// ─────────────────────────────────────────────────────────────────────────────
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const BANK = require("../pubg-app-bank.js");
const VIS = require("../pubg-app-visuals.js");
const verify = require("./verify-pubg-app-store-ready.cjs");
const HTML = fs.readFileSync(path.join(ROOT, "pubg-app.html"), "utf8").replace(/\r\n/g, "\n");

const D = BANK.CALLOUT_DICTIONARY;
const terms = (list) => list.map((c) => c.term);

// ── 콜아웃 사전 ─────────────────────────────────────────────────────────────
test("사전: 60개 이상 · 4맵 각 10개 이상 · 공통 · 폭파 용어 포함 · id 고유", () => {
  assert.ok(D.length >= 60, `용어 ${D.length}개`);
  for (const m of ["erangel", "miramar", "taego", "rondo"]) {
    assert.ok(D.filter((c) => c.mapKey === m).length >= 10, `${m} 10개 이상`);
  }
  assert.ok(D.filter((c) => c.tags.includes("bomb")).length >= 8, "폭파 용어 8개 이상");
  assert.equal(new Set(D.map((c) => c.id)).size, D.length);
  for (const must of ["능선 바위", "포탑", "2층 꺾각", "연막 브리지", "핑 콜", "리로드 캔슬 콜", "스플릿 콜"]) {
    assert.ok(terms(D).includes(must), `필수 용어 ${must}`);
  }
});

test("사전: 모든 항목 형식 — 카테고리는 퀴즈 카테고리 · 태그는 4종 · 해설/콜 문구 있음 · Object.freeze", () => {
  const tagKeys = BANK.CALLOUT_TAGS.map((t) => t.key).filter((k) => k !== "all");
  const mapKeys = BANK.CALLOUT_MAP_FILTERS.map((m) => m.key).filter((k) => k !== "all" && k !== "fav");
  for (const c of D) {
    assert.ok(BANK.CATEGORY_LABELS[c.category], `${c.id} category ${c.category}`);
    assert.ok(mapKeys.includes(c.mapKey), `${c.id} mapKey`);
    assert.ok(c.tags.length >= 1 && c.tags.every((t) => tagKeys.includes(t)), `${c.id} tags`);
    assert.ok(c.term && c.meaning.length >= 10 && c.call.length >= 5 && c.aliases.length >= 1, `${c.id} 문구`);
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.tags));
    assert.ok(!/[<>]/.test(c.term + c.meaning + c.call + c.aliases.join("")), `${c.id} 꺾쇠 없음`);
  }
});

test("검색: 초성 · 한글 부분 · 영문 부분(대소문자 무시) · 공백 무시 · 해설 검색", () => {
  assert.equal(BANK.choseongOf("포친키 A"), "ㅍㅊㅋ a");
  assert.equal(terms(BANK.searchCallouts(D, { query: "ㅍㅊㅋ" }))[0], "포친키");
  assert.equal(terms(BANK.searchCallouts(D, { query: "ㄹㄹㄷㅋㅅ" }))[0], "리로드 캔슬 콜");
  assert.equal(terms(BANK.searchCallouts(D, { query: "꺾각" }))[0], "2층 꺾각");
  assert.equal(terms(BANK.searchCallouts(D, { query: "POCHIN" }))[0], "포친키");
  assert.equal(terms(BANK.searchCallouts(D, { query: "smoke" }))[0], "연막 브리지");
  assert.equal(terms(BANK.searchCallouts(D, { query: "자데나시티" }))[0], "자데나 시티");
  assert.ok(terms(BANK.searchCallouts(D, { query: "소생" })).includes("기절 · 확킬"), "해설 본문도 찾는다");
  assert.equal(BANK.searchCallouts(D, { query: "zzzz없는말" }).length, 0);
  assert.equal(BANK.searchCallouts(D, { query: "   " }).length, D.length, "빈 검색어 = 전체");
});

test("검색: 정확 일치 > 앞부분 > 포함 > 별칭 > 해설 순 · 같은 점수는 원래 순서", () => {
  const r = BANK.searchCallouts(D, { query: "포탑" });
  assert.equal(r[0].term, "포탑");
  const scores = r.map((c) => BANK.calloutMatchScore(c, "포탑"));
  assert.deepEqual(scores, scores.slice().sort((a, b) => b - a));
});

test("필터: 맵 · 상황 태그 · 내 단어장(fav) 조합", () => {
  const rondoFight = BANK.searchCallouts(D, { map: "rondo", tag: "fight" });
  assert.ok(rondoFight.length >= 5 && rondoFight.every((c) => c.mapKey === "rondo" && c.tags.includes("fight")));
  const bomb = BANK.searchCallouts(D, { tag: "bomb" });
  assert.ok(bomb.length >= 8 && bomb.every((c) => c.tags.includes("bomb")));
  assert.deepEqual(terms(BANK.searchCallouts(D, { map: "fav", favorites: ["cd-c01", "cd-e01"] })), ["포친키", "포탑"]);
  assert.deepEqual(BANK.searchCallouts(D, { map: "fav", favorites: [] }), []);
  assert.deepEqual(terms(BANK.searchCallouts(D, { map: "fav", favorites: ["cd-c01", "cd-e01"], query: "ㅍㅌ" })), ["포탑"]);
});

test("즐겨찾기: 토글 · 모르는 id/중복/이상값 제거 · 상한 200", () => {
  let fav = BANK.toggleFavorite([], "cd-e01");
  assert.deepEqual(fav, ["cd-e01"]);
  fav = BANK.toggleFavorite(fav, "cd-c01");
  assert.deepEqual(fav, ["cd-e01", "cd-c01"]);
  fav = BANK.toggleFavorite(fav, "cd-e01");
  assert.deepEqual(fav, ["cd-c01"]);
  assert.deepEqual(BANK.toggleFavorite(fav, "nope"), ["cd-c01"], "모르는 id 는 저장하지 않는다");
  assert.deepEqual(BANK.normalizeFavorites(["cd-c01", "cd-c01", null, { a: 1 }, "<x>", "cd-b01"]), ["cd-c01", "cd-b01"]);
  assert.deepEqual(BANK.normalizeFavorites("cd-c01"), []);
  const many = Array.from({ length: 300 }, (_, i) => ({ id: `x${i}` }));
  assert.equal(BANK.normalizeFavorites(many.map((m) => m.id), many).length, 200);
});

test("3초 퀴즈 연결: 모든 용어가 실제 문항 3~5개로 이어지고 같은 카테고리를 먼저 고른다", () => {
  const ids = new Set(BANK.BRIEFING_QUESTIONS.map((q) => q.id));
  for (const c of D) {
    const picked = BANK.practiceQuizIds(c, BANK.BRIEFING_QUESTIONS, 5);
    assert.ok(picked.length >= 3 && picked.length <= 5, `${c.id} ${picked.length}문항`);
    assert.ok(picked.every((id) => ids.has(id)));
    assert.equal(new Set(picked).size, picked.length);
    const first = BANK.BRIEFING_QUESTIONS.find((q) => q.id === picked[0]);
    assert.equal(first.category, c.category, `${c.id} 첫 문항은 같은 카테고리`);
  }
  assert.deepEqual(BANK.practiceQuizIds(null, BANK.BRIEFING_QUESTIONS), []);
});

test("보안: 사전 검색은 정규식을 만들지 않고 긴/악성 입력도 즉시 끝난다(ReDoS)", () => {
  const src = fs.readFileSync(path.join(ROOT, "pubg-app-bank.js"), "utf8");
  assert.ok(!/new RegExp\(/.test(src), "사용자 입력으로 정규식을 만들지 않는다");
  const evil = ["a".repeat(100000) + "!", "(a+)+$".repeat(5000), "ㄱ".repeat(50000), ".*.*.*".repeat(9000)];
  const t0 = process.hrtime.bigint();
  for (const q of evil) for (let i = 0; i < 20; i++) BANK.searchCallouts(D, { query: q, map: "all", tag: "all" });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1500, `80회 악성 검색 ${ms.toFixed(1)}ms`);
  assert.equal(BANK.calloutMatchScore(D[0], "포친키" + "x".repeat(100)), 0, "40자에서 잘린 뒤 비교");
});

// ── GmI 폭파 라이브 ─────────────────────────────────────────────────────────
const LIVE = {
  ok: true, season: 1, room_name: "GmI", room_pw: "gmi-secret", lobby_count: 2,
  active_match: {
    id: 2, status: "playing", a_avg_mmr: 1079.4, b_avg_mmr: 1079.8,
    team_a: Array.from({ length: 7 }, (_, i) => ({ nick: `A${i}`, rp: 1000, tier: "🥇 골드", wins: 1, losses: 1, mmr: 1000 + i })),
    team_b: [{ nick: "<img src=x onerror=alert(1)>", rp: -50, tier: "x".repeat(40), wins: "3", losses: 1e9, mmr: "NaN" }],
  },
  last_match: null,
  season_top: Array.from({ length: 15 }, (_, i) => ({ nick: `P${i}‮\u0007`, rp: 2000 - i, tier: "골드", wins: 4, losses: 1 })),
};

test("폭파 라이브: 화이트리스트 정규화 · 방 비밀번호/방 이름 버림 · 팀 5명 · TOP 10", () => {
  const s = VIS.normalizeBombLive(LIVE);
  assert.equal(s.ok, true);
  assert.equal(s.season, 1);
  assert.equal(s.lobbyCount, 2);
  const flat = JSON.stringify(s);
  assert.ok(!flat.includes("gmi-secret") && !("room_pw" in s) && !("room_name" in s), "방 비밀번호 미노출");
  assert.equal(s.active.teamA.length, 5);
  assert.equal(s.active.statusLabel, "경기 중");
  assert.equal(s.active.avgA, 1079);
  assert.equal(s.active.avgB, 1080);
  assert.equal(s.top.length, 10);
  assert.deepEqual(s.top.slice(0, 2).map((p) => p.rank), [1, 2]);
  assert.equal(s.top[0].nick, "P0", "양방향 덮어쓰기 · 제어문자 제거");
  assert.equal(s.top[0].winRatePct, 80);
  assert.equal(s.last, null);
});

test("폭파 라이브: 문자열 길이 · 숫자 범위를 자르고 HTML 은 글자 그대로 둔다(화면은 textContent)", () => {
  const p = VIS.normalizeBombLive(LIVE).active.teamB[0];
  assert.equal(p.nick, "<img src=x onerr…");
  assert.ok(Array.from(p.tier).length <= 13);
  assert.equal(p.rp, 0);
  assert.equal(p.wins, 3);
  assert.equal(p.losses, 99999);
  assert.equal(p.mmr, 0);
  assert.equal(VIS.bombText("  가​나⁦다  ", 10), "가나다");
  assert.equal(VIS.bombText("😀".repeat(5), 3), "😀😀😀…", "코드포인트 기준으로 자른다");
});

test("폭파 라이브: 이상 응답은 ok:false · 모르는 상태값은 확인 중 · 평균 없으면 팀 평균 계산", () => {
  for (const bad of [null, undefined, "x", [], { ok: false }, { ok: "true" }, 42]) assert.deepEqual(VIS.normalizeBombLive(bad), { ok: false });
  const s = VIS.normalizeBombLive({ ok: true, active_match: { status: "<b>hack</b>", team_a: [{ nick: "a", mmr: 1000 }, { nick: "b", mmr: 1200 }], team_b: "x", winner: "team_b", score_a: 5, score_b: 300 } });
  assert.equal(s.active.status, "unknown");
  assert.equal(s.active.statusLabel, "진행 상황 확인 중");
  assert.equal(s.active.avgA, 1100);
  assert.deepEqual(s.active.teamB, []);
  assert.equal(s.active.winner, "B");
  assert.equal(s.active.scoreB, 99);
  assert.deepEqual(s.top, []);
  assert.equal(VIS.normalizeBombLive({ ok: true, active_match: [] }).active, null);
});

test("폭파 라이브: 헤드라인 문구 — 진행 중 · 대기 · 경기 없음 · 실패", () => {
  assert.equal(VIS.bombLiveHeadline(VIS.normalizeBombLive(LIVE)), "LIVE · 시즌 1 5v5 경기 중 · 평균 MMR 1079 vs 1080");
  assert.equal(VIS.bombLiveHeadline(VIS.normalizeBombLive({ ok: true, season: 2, lobby_count: 4, active_match: { status: "waiting" } })), "시즌 2 · 대기 중 · 대기실 4명");
  assert.equal(VIS.bombLiveHeadline(VIS.normalizeBombLive({ ok: true, season: 2, lobby_count: 0, active_match: null })), "시즌 2 · 지금 진행 중인 경기 없음 · 대기실 0명");
  assert.equal(VIS.bombLiveHeadline(null), "지금은 라이브 정보를 불러올 수 없어요");
});

test("폭파 라이브 설정: 공개 엔드포인트 · 30초 · 8초 타임아웃 · 응답 64KB 상한 · GmI 디코", () => {
  assert.equal(VIS.BOMB_LIVE.url, "https://worker-production-06b8.up.railway.app/bomb/live");
  assert.equal(VIS.BOMB_LIVE.pollMs, 30000);
  assert.equal(VIS.BOMB_LIVE.timeoutMs, 8000);
  assert.equal(VIS.BOMB_LIVE.maxBytes, 65536);
  assert.match(VIS.BOMB_LIVE.discordUrl, /^https:\/\/discord\.gg\/[A-Za-z0-9]+$/);
});

// ── 화면 코드 감사 ──────────────────────────────────────────────────────────
function phase5Client() {
  const a = HTML.indexOf("// ── Phase 5: 4맵 브리핑 콜아웃 사전 & 즐겨찾기");
  const b = HTML.indexOf("// ── 초기 렌더", a);
  assert.ok(a > 0 && b > a, "Phase 5 클라이언트 블록");
  return HTML.slice(a, b);
}

test("XSS 감사: Phase 5 화면 코드는 innerHTML · insertAdjacentHTML · eval 을 쓰지 않는다", () => {
  const code = phase5Client();
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(code));
  assert.ok((code.match(/\.textContent = /g) || []).length >= 20, "글자는 textContent 로만 넣는다");
});

test("폴링 감사: 쿠키 미전송 · 캐시 없음 · 리다이렉트 거부 · 크기 확인 후 파싱 · 숨은 탭/오프라인 건너뜀", () => {
  const code = phase5Client();
  for (const must of ['credentials: "omit"', 'cache: "no-store"', 'redirect: "error"', 'referrerPolicy: "no-referrer"',
    "text.length > VIS.BOMB_LIVE.maxBytes", 'document.visibilityState === "hidden"', "navigator.onLine === false",
    "VIS.normalizeBombLive(JSON.parse(text))", "setInterval(pollBombLive, VIS.BOMB_LIVE.pollMs)"]) {
    assert.ok(code.includes(must), must);
  }
  assert.ok(!/console\.(error|warn|log)/.test(code), "실패는 조용히 — 콘솔 출력 없음");
  assert.ok(HTML.includes('setBombLiveActive(tabKey === "community")'), "커뮤니티 탭에서만 폴링");
  assert.match(HTML, /id="bomb-discord-btn" href="https:\/\/discord\.gg\/YfZD8d22wJ" target="_blank" rel="noopener noreferrer"/);
});

test("화면: 사전 카드 · 라이브 카드 · 즐겨찾기 저장 키 · 인라인 정본 동기화", () => {
  for (const id of ["callout-dict-card", "dict-q", "dict-map-row", "dict-tag-row", "dict-list", "bomb-live-card", "bomb-team-a", "bomb-team-b", "bomb-top-list"]) {
    assert.ok(HTML.includes(`id="${id}"`), id);
  }
  assert.ok(HTML.includes('dictFav: "mri_pubg_app_dict_fav_v1"'), "데이터 초기화 대상(mri_pubg_app_ 접두사)");
  assert.match(HTML, /id="dict-q" type="search" maxlength="40"/);
  const sync = require("./sync-pubg-app-bank.cjs");
  for (const t of sync.TARGETS) assert.ok(sync.isInSync(HTML, fs.readFileSync(path.join(ROOT, t.file), "utf8"), t.open), t.file);
});

// ── 스토어 프리플라이트 검증기 ─────────────────────────────────────────────
test("검증기: 현재 저장소는 FAIL 0 (지문 자리표시자는 WARN)", () => {
  const res = verify.runAll(ROOT);
  const fails = res.items.filter((i) => i.level === "FAIL");
  assert.deepEqual(fails, []);
  assert.ok(res.pass >= 50, `PASS ${res.pass}`);
  for (const g of ["manifest", "service-worker", "assetlinks", "twa", "policy", "safe-area", "console", "deploy"]) {
    assert.ok(res.items.some((i) => i.group === g && i.level === "PASS"), `${g} 점검 수행`);
  }
});

function copyFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pubg-preflight-"));
  const files = ["pubg-app.html", "pubg-app.webmanifest", "sw-pubg-app.js", ".well-known/assetlinks.json", "privacy.html", "terms.html",
    "pubg-app.cjs", "_headers", "site-files.txt", "favicon-32.png", "pubg-app-bank.js", "pubg-app-visuals.js", "pubg-app-retention.js", "pubg-app-growth.js",
    "scripts/sync-pubg-app-bank.cjs", "scripts/pubg-app-e2e.mjs"];
  const dirs = ["img/pubg-app", "mobile/pubg-app-twa"];
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(dir, f)); }
  for (const d of dirs) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true, filter: (src) => !/node_modules|\.keystore$/.test(src) });
  return dir;
}
const failsOf = (res) => res.items.filter((i) => i.level === "FAIL").map((i) => `[${i.group}] ${i.msg}`);

test("검증기: 복사본은 통과하고, 매니페스트 · safe-area · 정책 · 인라인 문법을 깨면 각각 FAIL", () => {
  const dir = copyFixture();
  try {
    assert.deepEqual(failsOf(verify.runAll(dir)), [], "그대로 복사한 사본은 통과");
    const edit = (rel, fn) => fs.writeFileSync(path.join(dir, rel), fn(fs.readFileSync(path.join(dir, rel), "utf8")));
    edit("pubg-app.webmanifest", (t) => t.replace('"display": "standalone"', '"display": "browser"').replace(/"purpose": "maskable"/g, '"purpose": "any"'));
    edit("pubg-app.html", (t) => t.replace(/env\(safe-area-inset-left/g, "env(x").replaceAll('href="/privacy.html#account-delete"', 'href="#"')
      .replace("const DICT_PAGE = 6;", "const DICT_PAGE = ;"));
    fs.rmSync(path.join(dir, "terms.html"));
    edit("pubg-app-bank.js", (t) => t + "\n// 정본만 고치고 sync 를 잊은 경우\n");
    const f = failsOf(verify.runAll(dir)).join("\n");
    for (const must of ["display 가 standalone", "maskable", "safe-area-inset-left", "삭제 안내 링크", "terms.html", "문법 오류", "인라인 사본 불일치"]) {
      assert.ok(f.includes(must), `${must} 검출\n${f}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("검증기: assetlinks 패키지 불일치는 FAIL · 진짜 지문은 PASS · SW 의 /api 규칙 삭제는 FAIL", () => {
  const dir = copyFixture();
  try {
    const al = path.join(dir, ".well-known/assetlinks.json");
    const j = JSON.parse(fs.readFileSync(al, "utf8"));
    j[0].target.sha256_cert_fingerprints = [Array.from({ length: 32 }, () => "AB").join(":")];
    fs.writeFileSync(al, JSON.stringify(j));
    let res = verify.runAll(dir);
    assert.ok(res.items.some((i) => i.group === "assetlinks" && i.level === "PASS" && /지문 1개/.test(i.msg)));
    assert.equal(res.items.filter((i) => i.group === "assetlinks" && i.level === "WARN").length, 0);
    j[0].target.package_name = "com.evil.app";
    fs.writeFileSync(al, JSON.stringify(j));
    fs.writeFileSync(path.join(dir, "sw-pubg-app.js"), 'self.addEventListener("install",()=>{});self.addEventListener("activate",()=>{});self.addEventListener("fetch",()=>{});');
    res = verify.runAll(dir);
    const f = failsOf(res).join("\n");
    assert.ok(f.includes("패키지명 불일치"), f);
    assert.ok(f.includes("/api 또는 다른 출처"), f);
    assert.ok(f.includes("SHELL_ASSETS"), f);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("검증기: inlineScripts 는 src · JSON 스크립트를 건너뛰고 pngSize 는 PNG 헤더를 읽는다", () => {
  const list = verify.inlineScripts('<script src="/a.js"></script><script type="application/ld+json">{}</script><script id="x">1+1</script><script>2</script>');
  assert.deepEqual(list.map((s) => s.id), ["x", "#2"]);
  assert.deepEqual(verify.pngSize(ROOT, "img/pubg-app/icon-512.png"), { w: 512, h: 512 });
  assert.equal(verify.pngSize(ROOT, "pubg-app.html"), null);
});
