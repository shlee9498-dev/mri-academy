// 바깥 AI 로 보내기 전에 수강생 이름 · 닉네임 · 연락처를 가리고, 답이 오면 되돌린다(순수 함수 + 명단 읽기).
//   쓰는 곳: 피드백 글 다듬기(server.js cleanFeedback) · 트레이너 한 줄 예약(trainer-bot.cjs makeAiParse). 시험: scripts/ai-mask.test.cjs
//   원칙 1 — 가리지 못했으면 부르지 않는다(명단을 못 읽음 · 명단이 비었음 · 모르는 낱말이 남음).
//   원칙 2 — AI 로 보내지 말아 달라고 한 분의 글은 부르지 않는다. 목록을 못 읽어도 부르지 않는다.
//   거부 목록 = ops_state 'ai:optout' { "studentIds": [수강생 번호…] } — 번호만 둔다(이름은 두지 않는다).
"use strict";

const OPTOUT_KEY = "ai:optout";
const PAGE = 1000;
const CLAN_TAG = /^(?:gmi|gm)[^0-9A-Za-z가-힣]+/i;      // public-rows.cjs maskNick 과 같은 태그
const TOKEN = /\[\[(이름|연락처)(\d+)\]\]/g;
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nfc = (s) => String(s ?? "").normalize("NFC");

// 명단 → [{ word, id }]. 이름은 성을 뗀 이름(「홍길동」 → 「길동」)도 넣는다 — given 표시가 붙은 것은 쓰는 쪽이 고른다.
function rosterOf(students, aliases) {
  const out = [], seen = new Set();
  const add = (w, id, given = false) => {
    const word = nfc(w).trim();
    const k = `${word.toLowerCase()}|${id}`;
    if (!word || seen.has(k)) return;
    seen.add(k);
    out.push({ word, id: Number(id), ...(given ? { given: true } : {}) });
  };
  const nick = (w, id) => { add(w, id); add(nfc(w).trim().replace(CLAN_TAG, ""), id); };
  for (const s of students || []) { add(s.name, s.id); nick(s.discord_nick, s.id); nick(s.pubg_name, s.id); }
  for (const a of aliases || []) nick(a.alias, a.student_id);
  for (const s of students || []) if (/^[가-힣]{3}$/.test(nfc(s.name).trim())) add(nfc(s.name).trim().slice(1), s.id, true);
  return out;
}

// 명단 + 거부 목록을 함께 읽는다. 하나라도 못 읽으면 던진다(부른 쪽은 AI 를 부르지 않는다).
async function loadGuard(sbSelect) {
  const all = async (table, cols) => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await sbSelect(table, `select=${cols}&order=id.asc&limit=${PAGE}&offset=${offset}`);
      if (!Array.isArray(page)) throw new Error(`ai_mask_${table}_unread`);
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  };
  const [students, aliases, opt] = await Promise.all([
    all("students", "id,name,discord_nick,pubg_name"),
    all("student_aliases", "id,student_id,alias"),
    sbSelect("ops_state", `select=value&key=eq.${encodeURIComponent(OPTOUT_KEY)}&limit=1`),
  ]);
  if (!students.length) throw new Error("ai_mask_roster_empty");
  if (!Array.isArray(opt)) throw new Error("ai_mask_optout_unread");
  let optout = new Set();
  if (opt.length) {
    const ids = opt[0]?.value?.studentIds;
    if (!Array.isArray(ids) || ids.some((x) => !Number.isInteger(Number(x)) || Number(x) <= 0)) throw new Error("ai_mask_optout_bad");
    optout = new Set(ids.map(Number));
  }
  return { roster: rosterOf(students, aliases), optout };
}

// 연락처 · 계정 — 디스코드 멘션 · 주소(URL) · 메일 · 전화 · 계좌 · @아이디 · 「카톡 abc」 · 긴 숫자
const CONTACT = [
  /<(?:@[!&]?|#|a?:[^:>\s]{1,40}:)\d{5,25}>/g,
  /https?:\/\/[^\s<>]+/gi,
  /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,120}\.[A-Za-z]{2,20}/g,
  /(?<!\d)(?:0\d{1,2}|\+?82[- .]?0?\d{1,2})[- .]?\d{3,4}[- .]?\d{4}(?!\d)/g,
  /(?<![\d-])(?!20\d\d-\d{1,2}-)\d{2,6}-\d{2,6}-\d{4,8}(?!\d)/g,
  /(?<!\d)\d{9,25}(?!\d)/g,
  /@[^\s@,.()[\]]{2,40}/g,
  /(?<=(?:카톡|카카오톡|디스코드|디코|아이디|(?<![A-Za-z])ID)\s{0,2}[:：]?\s{0,2})[A-Za-z][A-Za-z0-9._#-]{2,40}/gi,
];
// 명단에 없는 계정 이름처럼 보이는 것 — 밑줄이 있거나, 글자로 시작해 숫자가 섞인 일곱 자 이상(총 이름 M416 · Mini14 는 짧아 남는다)
const HANDLE = /(?<![A-Za-z0-9_])(?:[A-Za-z0-9]*_[A-Za-z0-9_]*[A-Za-z0-9][A-Za-z0-9_]*|(?=[A-Za-z]+\d)[A-Za-z][A-Za-z0-9]{6,})(?![A-Za-z0-9_])/g;
// 「○○님」 「○○씨」 — 부르는 말(코치님 · 날씨)은 뺀다
const HONORIFIC = /(?<![가-힣A-Za-z0-9])([가-힣A-Za-z0-9]{1,12}?)(?=(?:님|씨)(?:$|[^가-힣]|들|이|은|는|의|께|도|을|를|과|와|한테|에게|이랑|하고))/g;
const ROLE = new Set(["수강생", "레슨생", "학생", "선생", "트레이너", "코치", "원장", "팀장", "팀원", "손", "고객", "형", "누", "스", "강사", "사장", "대표", "매니저", "운영자", "운영진",
  "날", "글", "솜", "말", "맵", "불", "아저", "아가", "마음", "맘"]);

/**
 * @param {string} text
 * @param {object} o  roster(rosterOf) · given: Set<수강생 번호> | "all"(성을 뗀 이름까지 가릴 사람) · extra: 더 가릴 낱말(채널 이름 속 닉네임)
 * @returns {{ ok:true, text, map:Map<표시, 원문>, ids:Set<number> } | { ok:false, reason }}
 */
function mask(text, { roster, given = new Set(), extra = [] } = {}) {
  const src = nfc(text);
  if (!Array.isArray(roster) || !roster.length) return { ok: false, reason: "roster" };
  if (/\[\[|\]\]/.test(src)) return { ok: false, reason: "mark_in_text" };      // 우리 표시와 섞이면 되돌릴 수 없다
  const map = new Map(), back = new Map(), ids = new Set();
  const seq = { 이름: 0, 연락처: 0 };
  const put = (kind, raw) => {
    const k = `${kind}|${raw}`;
    if (!back.has(k)) { const t = `[[${kind}${++seq[kind]}]]`; back.set(k, t); map.set(t, raw); }
    return back.get(k);
  };
  // 이미 가린 자리는 건드리지 않고 그 사이만 바꾼다
  const outside = (s, fn) => s.split(/(\[\[(?:이름|연락처)\d+\]\])/).map((p, i) => (i % 2 ? p : fn(p))).join("");
  let s = src;
  for (const re of CONTACT) s = outside(s, (p) => p.replace(re, (m) => put("연락처", m)));

  const words = new Map();                                   // 소문자 낱말 → 번호들
  const add = (w, id) => { const k = nfc(w).trim().toLowerCase(); if (!k) return; if (!words.has(k)) words.set(k, new Set()); if (id) words.get(k).add(id); };
  for (const r of roster) if (!r.given || given === "all" || given.has(r.id)) add(r.word, r.id);
  for (const w of extra) add(w, null);
  // 긴 것부터 · 영문 숫자 닉은 다른 낱말 속에서 잡지 않는다 · 한 글자는 뒤에 님 · 씨가 있을 때만
  const pat = [...words.keys()].sort((a, b) => b.length - a.length).map((w) => {
    const head = /^[A-Za-z0-9]/.test(w) ? "(?<![A-Za-z0-9])" : "", tail = /[A-Za-z0-9]$/.test(w) ? "(?![A-Za-z0-9])" : "";
    return Array.from(w).length === 1 ? `(?<![가-힣A-Za-z0-9])${esc(w)}(?=님|씨)` : head + esc(w) + tail;
  }).join("|");
  if (pat) {
    const re = new RegExp(pat, "gi");
    s = outside(s, (p) => p.replace(re, (m) => { for (const id of words.get(m.toLowerCase()) || []) ids.add(id); return put("이름", m); }));
  }
  s = outside(s, (p) => p.replace(HANDLE, (m) => put("이름", m)));
  s = outside(s, (p) => p.replace(HONORIFIC, (m, w) => (ROLE.has(w) || /^\d+$/.test(w) ? m : put("이름", m))));
  return { ok: true, text: s, map, ids };
}

// 되돌리기 — as 를 주면 원문 대신 그 말로 바꾼다(사이트에 올릴 글은 이름을 되살리지 않는다).
//   모르는 표시 · 깨진 표시가 있으면 null(답을 쓰지 않는다).
function restore(text, map, as = null) {
  let bad = false;
  const s = nfc(text).replace(TOKEN, (t, kind) => {
    if (!map.has(t)) { bad = true; return t; }
    return as ? as[kind] : map.get(t);
  });
  return bad || /\[\[|\]\]|(?:이름|연락처)\d/.test(s) ? null : s;
}

// ── 피드백 글 ────────────────────────────────────────────────
const PUBLIC_AS = { 이름: "수강생", 연락처: "(연락처)" };
const JOSA = { 가: "이", 는: "은", 를: "을", 와: "과", 야: "아", 랑: "이랑", 로: "으로" };
// 「지수가」 → 「수강생이」 — 받침이 생겨 조사가 달라진다
const fixJosa = (s) => s.replace(/수강생(가|는|를|와|야|랑|로)(?![가-힣])/g, (_, j) => `수강생${JOSA[j]}`);
const forPublic = (text, map) => { const r = restore(text, map, PUBLIC_AS); return r == null ? null : fixJosa(r).trim() || null; };

/**
 * 피드백 글을 어떻게 다룰지 정한다. 채널 주인 = 채널 짝 표의 번호, 없으면 채널 이름이 명단의 한 사람과 똑같을 때만.
 * @returns {{ ai:true, text, map } | { ai:false, reason, body:string|null }}  body = AI 없이 이름만 가린 글(사람이 읽고 정한다)
 */
function planFeedback(raw, { guard, channelName = "", channelStudentId = null } = {}) {
  const nick = nfc(channelName).trim();
  const same = new Set(guard.roster.filter((r) => !r.given && r.word.toLowerCase() === nick.toLowerCase()).map((r) => r.id));
  const owner = Number(channelStudentId) || (same.size === 1 ? [...same][0] : null);
  const named = Array.from(nick).length >= 2 && !/^0+$/.test(nick);
  const m = mask(raw, { roster: guard.roster, given: new Set(owner ? [owner] : []), extra: named ? [nick] : [] });
  if (!m.ok) return { ai: false, reason: m.reason, body: null };
  const human = (reason) => ({ ai: false, reason, body: forPublic(m.text, m.map) });
  if ([owner, ...same, ...m.ids].some((id) => id && guard.optout.has(id))) return human("optout");
  if (!owner && guard.optout.size) return human("owner_unknown");          // 거부한 분의 채널인지 알 수 없다
  if (!owner && !named) return human("name_unknown");                      // 채널 주인의 이름을 몰라 가렸는지 알 수 없다
  return { ai: true, text: m.text, map: m.map };
}

// ── 예약 한 줄 ───────────────────────────────────────────────
// 날짜 · 시각 · 길이 · 부탁하는 말만 남았는가 — 명단에 없는 이름 · 오타 이름이 섞이면 모르는 낱말로 걸린다
const NUM = "(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)";
const BIG = ["0(?:시간|시|분|월|일)?반?", `${NUM}(?:시간|시)반?`, "(?:이번|다음|담|다다음)주?", "[월화수목금토일](?:요일|욜)", "오늘", "내일", "낼", "낼모레", "모레", "글피", "주말", "평일",
  "오전", "오후", "아침", "점심", "저녁", "새벽", "정오", "자정", "수업", "레슨", "강의", "예약", "개인", "일정", "시간", "쯤", "정도", "부터", "까지", "동안",
  "잡아(?:줘요?|주세요)?", "넣어(?:줘요?|주세요)?", "해(?:줘요?|주세요)", "부탁(?:해요?|드려요|드립니다)?", "am", "pm"].join("|");
const SMALL = "에|에서|로|으로|이|가|은|는|을|를|요|이랑|랑|하고|과|와|님|씨|한테|반|낮|밤";
const KNOWN = new RegExp(`^(?:(?:${BIG})+(?:${SMALL})?|(?:${SMALL})|[월화수목금토일])$`, "i");
function onlyKnownWords(masked) {
  return masked.replace(TOKEN, " ").replace(/\d+/g, "0").split(/[^0-9A-Za-z가-힣ㄱ-ㅎㅏ-ㅣ]+/).filter(Boolean).every((w) => KNOWN.test(w));
}
function planLine(text, guard) {
  const m = mask(text, { roster: guard.roster, given: "all" });
  if (!m.ok) return { ai: false, reason: m.reason };
  if ([...m.ids].some((id) => guard.optout.has(id))) return { ai: false, reason: "optout" };
  if (!onlyKnownWords(m.text)) return { ai: false, reason: "unknown_word" };
  return { ai: true, text: m.text, map: m.map };
}

module.exports = { OPTOUT_KEY, rosterOf, loadGuard, mask, restore, forPublic, planFeedback, planLine, onlyKnownWords };
