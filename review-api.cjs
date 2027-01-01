// ============================================================
// MRI ACADEMY · 수업 복기 API — 수강생 포털 1차(§29 PR-1 텍스트·공개 범위·공유 피드·반응 · PR-2 사진·그리기·초안 사진 정리)
//                                + 트레이너 포털 1차(PR-3 목록·상세·답·공유 피드·반응)
// 경로: `/api/student-portal/{reviews, games, phases, images, feed}` + `/sessions` 항목 확장
//       `/api/trainer-portal/{reviews, feedback, feed}` (PR-3 · mountTrainer)
// server.js 에서 require("./review-api.cjs")(app, deps) — student-portal.cjs **뒤**에 마운트한다
// (그 파일이 건 공유비밀 게이트 · 세션 서명 · 불투명 id · scrub 을 같은 함수로 쓴다 · 복제 금지).
// 트레이너 라우트는 반환값의 mountTrainer(trainerPortal) 로 **trainer-portal.cjs 뒤에** 붙인다 — 그 파일이 건
// 트레이너 게이트 · requireTrainer · 범위(scopedStudents) · scrubTrainer 를 같은 함수로 쓴다.
//
// 정본: 요구사항 = mri-student-app docs/lesson-review-design.md v2.7(§2.4·§8·§10·§15) · 판정·API = docs/lesson-review-server-design.md §3·§4·§5
//       · DDL = supabase_admin_panel.sql §29(2026-09-25 운영 실행 · 기동 점검 [schema] OK 11표) · 계약 = docs/trainer-portal-api.md §8
// PR-1 범위: 복기·판·페이즈 CRUD · 보내기(+공개 범위) · 범위 변경(단건·일괄) · 삭제(draft)/숨김(published) · 받는 사람 후보
//            · 읽음 · 공유 피드 · 반응 · /sessions 확장(hasReview · reviewStatus · unreadFeedback · reviewDue).
// PR-2 범위: 사진 업로드(raw 바이너리 · 파생본 sharp) · 사진 삭제 · 그리기 레이어(수강생) · 초안 사진 정리 일일 작업(§3.7 ·
//            env REVIEW_DRAFT_SWEEP · 기본 드라이런 — server.js cronTick 이 draftSweep 을 부른다).
// PR-3 범위: 트레이너 목록(담당·수신분 · 안 읽음 · 답 대기) · 상세(canReply) · 답(comment·overall · mark·task 는 2차)
//            · 공유 피드(활성 트레이너 전원 · 이름 + pubg_name) · 반응(트레이너).
// §57(디스코드 이관 · 2026-10-01): 목록 · 상세의 source · publicAt · 공개 대기 끝(flipPublicDue · cronTick) · 범위를 고르면 대기 해제
//            · 「답 기다려요」 제외 · 이관 사진 저장(importImage — feedback-import.cjs 가 부른다 · 업로드와 같은 storeImage).
//
// 원칙(어기면 설계 위반)
//  1) 본인 = 세션 sub(students.id). 클라이언트는 studentId 를 보내지 않는다. 응답 id 는 전부 불투명(kind 분리).
//  2) 권한 없음 · 숨김 · 없음은 전부 404 review_not_found — 존재 여부를 흘리지 않는다(403 없음 · 오너 9/25).
//  3) lesson_sessions · students · courses · course_sessions 는 읽기만(정본 4.2).
//  4) 수강생 화면의 작성자 표시 = pubg_name → 디스코드 닉 → 「수강생」. 실명(students.name)은 수강생 포털 응답에 싣지 않는다.
//     남의 복기에는 세션·강의 id · 받는 트레이너 · 원본 이미지 URL · 누가 눌렀는지 목록을 싣지 않는다(v2.7 §15.4).
//     트레이너 포털 응답만 「이름(pubg_name)」 — displayName 계열 키로만 싣고 scrubTrainer 를 탄다(v2.7 36 · trainer-portal 원칙 3).
//  5) 값(본문·닉·이름)은 로그에 남기지 않는다 — 경로 · 코드 · 건수만.
// ============================================================
"use strict";
const crypto = require("crypto");
// 수업 기록 행 판정 한 벌(판수 조정 · 봇 정정 · 0 이하 행은 수업이 아니다) — 원장 화면 · 공개 지표와 같다.
const { lessonRowsOf } = require("./ops-status.cjs");   // 수업 기록 행 한 벌 — 조정 · 정정 · 취소(§9.29) 행 빼기
// 직강 출석 회차 · 회차 번호 한 벌(§61 · 수강생 앱 /sessions · 원장 화면과 같은 함수)
const courseProgress = require("./course-progress.cjs");
const { isClosedId, noticeTo } = require("./closed-trainers.cjs");
// 이어 읽기 표지 한 벌(계약 §9.33.1 · 트레이너 받은 복기 목록) — 피드 커서(signCursor)와 따로 묶는다
const { signPage, readPage, pageLimit } = require("./page-cursor.cjs");

const REVIEW_EMOJIS = ["👍", "🔥", "💡", "🙌", "💪", "🎯"];                       // DDL review_reactions_emoji_check 와 같은 6개
const MAPS = ["에란겔", "미라마", "태이고", "론도", "사녹", "비켄디", "데스턴", "파라모", "카라킨", "기타"];   // review_games.map check
const LINE_KINDS = [null, "key", "caveat", "enemy", "detail"];                     // v2.7 §2.3
const APP_LINE_KINDS = [null, "key", "caveat"];                                    // 앱 작성분은 💡⚠️ 둘뿐 · enemy·detail 은 엑셀 원문 라벨
const ANCHOR_KINDS = ["lesson", "course", "none", "pending"];
const VIS_SETTABLE = ["private", "students"];                                      // group 은 1차 400 visibility_invalid(v2.7 34·40)
const SOURCES_BY_STUDENT = ["app", "xlsx"];                                        // discord · journal_import 는 서버 이관 전용
const FEEDBACK_KINDS = ["comment", "mark", "overall", "task"];                     // DDL review_feedback.kind check
const FEEDBACK_KINDS_ON = ["comment", "overall"];                                  // 1차(설계 §5.2) — mark·task 는 2차(켜기 = 여기에 추가)
const VERDICTS = ["agree", "revise"];                                              // DDL review_feedback.verdict check
const LIMITS = { title: 60, body: 8000, lines: 200, line: 1000, tags: 3, header: 500, seqLabel: 20, mapRaw: 60,
                 srcFileName: 200, games: 20, phases: 30, bulk: 200, list: 200,
                 phaseImages: 4, reviewImages: 60, monthImages: 200, monthBytes: 1024 ** 3,              // §3.6 · v2.7 §8.3
                 shapes: 300, penPoints: 1000, points: 8000, shapeText: 200,
                 feedback: 4000 };                                                                        // DDL review_feedback.body ≤ 4000
// games·phases 상한은 설계 밖 서버 안전 한도(엑셀 4개 실측 최대 3판 · 판당 11페이즈) — 넘치면 review_too_long.
// 그리기 상한(shapes·points)도 서버 안전 한도 — 최대치 레이어가 JSON 256kb(server.js express.json) 안에 든다.
const SHARE_WINDOW_DAYS = 90;        // 「수강생 전체」 C안(v2.7 §15.2) — done 이면 마지막 수업 90일 안
const RECIPIENT_WINDOW_DAYS = 90;    // 받는 사람 후보 = 담당 ∪ 최근 90일 수업 트레이너(§4)
const TRAINER_LIST_DAYS = 30;        // 트레이너 목록 기본 창(설계 §5.2 · 보낸 시각 기준 · days 1~365)
const FEED_PAGE = 20;
const FEED_ID_CAP = 2000;            // 태그·맵 필터 후보 id 상한(1차 규모 · 넘치면 최근 것부터)
const FEED_DAYS = { 30: 30, 90: 90, 365: 365, all: null };   // §8.13 피드 기간 — all = 기간 없음 · 그 밖 값은 종전처럼 30
const BEST_MIN = 3, BEST_MAX = 3;    // §8.13 첫 쪽 best[] — 반응 수 합 3 이상 · 많은 순 최대 3(앱 「반응 많은 복기」와 같은 선)
const EXCERPT_MAX = 80;              // §8.13 피드 excerpt — 글자 단위(이모지 1자) · 넘으면 79자 + 「…」
const PURGE_DAYS = 90;               // §3.7 — 마지막 수정 90일 지난 draft 의 사진 정리(목록 imagePurgeAt 과 같은 기준)
const SWEEP_CAP = 200;               // §3.7 — 1회 상한 200장(넘치면 다음 날)
const PENDING_STALE_MS = 86400_000;  // 업로드 도중 끊긴 자리 행(pending/…) — 하루 지나면 정리 대상
const SIGN_TTL_SEC = 600;            // 서명 URL 10분(§3.4)
const BUCKET = "lesson-reviews";
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;   // 버킷 file_size_limit 8388608 과 같다(§3.1) — 라우트 한정 raw 파서
const IMAGE_MAX_PIXELS = 50_000_000;       // 서버 안전 한도(2560 리사이즈본의 7배 · 4K 캡처의 6배) — 넘으면 image_too_large
const DERIV = { disp: { edge: 1600, quality: 80 }, thumb: { edge: 320, quality: 70 } };   // §3.2 · v2.7 §8.1
const IMAGE_SLOTS = 2;                     // 파생본 동시 생성 상한(봇·API 가 한 프로세스라 CPU·메모리를 나눠 쓴다)

const kstDate = (ms) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();

// ── sharp(파생본 · §3.3) — 선택 로드: 네이티브 모듈이 없거나 깨져도 서버·봇은 뜬다(원본만 저장 · 표시 = 원본) ──
// 판본 0.35.4 고정(Node ≥20.9 · 운영 Node 22). 권고 2건은 판본으로 닫혔다 — GHSA-f88m-g3jw-g9cj(libvips GIF·TIFF·VIPS
// 디코더)는 0.35.0 · GHSA-rgj7-g3m4-5g8c(libheif HEIF·AVIF 디코더)는 0.35.4 에서. 0.35.4 아래로 내리지 않는다.
// 입력 형식 제한은 권고와 별개로 유지한다: 입력 디코더는 png·jpeg·webp 버퍼 셋만 연다(나머지 전부 block · 허용 목록).
// 업로드는 매직 바이트로 한 번 더 거른다(sniffImage).
// 실린 바이너리. 0.35 부터 x64 네이티브는 CPU x86-64-v2 를 요구하고, 못 쓰면 조용히 wasm32 로 내려간다 — wasm32 는 쓰지 않는다
// (승인 범위 = 네이티브 · 결과 버퍼가 SharedArrayBuffer 라 Storage 로 보내는 fetch 가 거부한다(로컬 실측) · 느리다) → 원본만.
const sharpBinding = () => {
  const ids = Object.keys(require.cache).map((k) => /[\\/]@img[\\/]sharp-(?!libvips-)([a-z0-9-]+)[\\/]/.exec(k)?.[1]).filter(Boolean);
  return ids.find((x) => x.endsWith("wasm32")) || ids[0] || "?";   // 네이티브를 거절한 뒤 wasm32 가 실렸으면 그쪽이 쓰인다
};
let sharp = null, sharpError = null, sharpBin = "?";
try {
  sharp = require("sharp");
  sharpBin = sharpBinding();
  if (sharpBin.endsWith("wasm32")) throw new Error(`native binary unusable (${sharpBin} only · CPU x86-64-v2 · glibc ≥2.28)`);
  sharp.cache(false);                      // 디코드 캐시를 요청 사이에 들고 있지 않는다(메모리)
  sharp.concurrency(2);                    // 이미지 1장당 libvips 스레드(호스트 코어 수를 믿지 않는다)
  sharp.block({ operation: ["VipsForeignLoad"] });
  sharp.unblock({ operation: ["VipsForeignLoadJpegBuffer", "VipsForeignLoadPngBuffer", "VipsForeignLoadWebpBuffer"] });
} catch (e) { sharp = null; sharpError = String(e?.message || "load_failed").split("\n")[0].slice(0, 120); }

// ── 순수 함수(테스트: scripts/review-api.test.cjs) ─────────────────────────────

// 수강생 화면 작성자 표시 — pubg_name → 디스코드 닉 → 「수강생」(v2.7 36 · 실명 금지)
function studentDisplay(s) {
  const p = String(s?.pubg_name ?? "").trim();
  if (p) return p;
  const d = String(s?.discord_nick ?? "").trim();
  return d || "수강생";
}

// 페이즈 줄 — 서버가 ord 를 다시 매긴다(배열 순서 = 정본). 키는 text · kind · suggestedKind 만.
function normalizeLines(lines, { importKinds = false } = {}) {
  if (!Array.isArray(lines)) return { error: "invalid_body" };
  if (lines.length > LIMITS.lines) return { error: "review_too_long" };
  const allowed = importKinds ? LINE_KINDS : APP_LINE_KINDS;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l || typeof l !== "object" || Array.isArray(l)) return { error: "invalid_body" };
    for (const k of Object.keys(l)) if (!["text", "kind", "suggestedKind"].includes(k)) return { error: "invalid_body" };
    if (typeof l.text !== "string") return { error: "invalid_body" };
    if (l.text.length > LIMITS.line) return { error: "review_too_long" };
    const kind = l.kind === undefined ? null : l.kind;
    if (!allowed.includes(kind)) return { error: "invalid_body" };
    const sk = l.suggestedKind === undefined ? null : l.suggestedKind;
    if (!LINE_KINDS.includes(sk)) return { error: "invalid_body" };
    out.push({ ord: i + 1, text: l.text, kind, suggested_kind: sk });
  }
  return { value: out };
}
const linesOut = (lines) => (Array.isArray(lines) ? lines : []).map((l) => ({
  ord: l.ord, text: l.text, kind: l.kind ?? null, suggestedKind: l.suggested_kind ?? null,
}));

// §8.13 피드 excerpt — 본문 앞부분 한 줄. 본문이 비면 페이즈 줄 글(부르는 쪽이 판 → 페이즈 → 줄 순서로 넘긴다).
//   줄바꿈 · 탭 · 연속 공백 → 공백 한 칸 · 앞뒤 공백 제거 · 80자(글자 단위) 넘으면 79자 + 「…」 · 글이 없으면 null
const GRAPHEMES = typeof Intl === "object" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("ko", { granularity: "grapheme" }) : null;
const flatText = (s) => (typeof s === "string" ? s : "").replace(/[\u200b\u2060\ufeff]/g, "")   // 폭 없는 공백 · BOM 은 지운다(이모지 잇는 ZWJ 는 둔다)
  .replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
function excerptOf(body, lineTexts = []) {
  const text = flatText(body) || flatText(lineTexts.map(flatText).filter(Boolean).join(" "));
  if (!text) return null;
  const chars = GRAPHEMES ? Array.from(GRAPHEMES.segment(text), (x) => x.segment) : Array.from(text);
  return chars.length <= EXCERPT_MAX ? text : `${chars.slice(0, EXCERPT_MAX - 1).join("").trimEnd()}…`;
}

// 확정 태그 — slug 형식 · 중복 제거 · 페이즈당 3개(존재·활성 여부는 DB 트리거 trg_rp_tags 가 본다 → tag_unknown)
function normalizeTags(tags) {
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== "string" || !/^[a-z_]{1,32}$/.test(t))) return { error: "invalid_body" };
  const uniq = [...new Set(tags)];
  if (uniq.length > LIMITS.tags) return { error: "phase_tags_limit" };
  return { value: uniq };
}

// 페이즈 본문(부분 갱신 허용) → DB 칸. 범위 검사(phase_to ≥ phase_from)는 기존 값과 합친 뒤 checkPhaseRange 로.
function parsePhaseBody(b, { importKinds = false } = {}) {
  const out = {};
  if (b.phaseFrom !== undefined) {
    if (!Number.isInteger(b.phaseFrom) || b.phaseFrom < 0 || b.phaseFrom > 9) return { error: "invalid_body" };
    out.phase_from = b.phaseFrom;
  }
  if (b.phaseTo !== undefined) {
    if (b.phaseTo !== null && (!Number.isInteger(b.phaseTo) || b.phaseTo < 0 || b.phaseTo > 9)) return { error: "invalid_body" };
    out.phase_to = b.phaseTo;
  }
  if (b.phaseToEnd !== undefined) {
    if (typeof b.phaseToEnd !== "boolean") return { error: "invalid_body" };
    out.phase_to_end = b.phaseToEnd;
  }
  if (b.headerRaw !== undefined) {
    if (b.headerRaw !== null && typeof b.headerRaw !== "string") return { error: "invalid_body" };
    if (typeof b.headerRaw === "string" && b.headerRaw.length > LIMITS.header) return { error: "review_too_long" };
    out.header_raw = b.headerRaw;
  }
  if (b.lines !== undefined) {
    const l = normalizeLines(b.lines, { importKinds });
    if (l.error) return l;
    out.lines = l.value;
  }
  if (b.tags !== undefined) {
    const t = normalizeTags(b.tags);
    if (t.error) return t;
    out.tags = t.value;
  }
  return { value: out };
}
const checkPhaseRange = (from, to) => to === null || to === undefined || to >= from;

// 판 본문(부분 갱신 허용)
function parseGameBody(b) {
  const out = {};
  if (b.map !== undefined) {
    if (b.map !== null && !MAPS.includes(b.map)) return { error: "invalid_body" };
    out.map = b.map;
  }
  if (b.seqLabel !== undefined) {
    if (b.seqLabel !== null && (typeof b.seqLabel !== "string" || b.seqLabel.length > LIMITS.seqLabel)) return { error: "invalid_body" };
    out.seq_label = b.seqLabel;
  }
  if (b.mapRaw !== undefined) {
    if (b.mapRaw !== null && (typeof b.mapRaw !== "string" || b.mapRaw.length > LIMITS.mapRaw)) return { error: "invalid_body" };
    out.map_raw = b.mapRaw;
  }
  return { value: out };
}

// 반응 요약 — 이모지별 수 · 내가 누른 것(보는 사람 기준)
function reactionSummary(rows, viewerKind, viewerId) {
  const counts = {};
  const mine = [];
  for (const r of rows || []) {
    counts[r.emoji] = (counts[r.emoji] || 0) + 1;
    if (r.reactor_kind === viewerKind && Number(r.reactor_id) === Number(viewerId)) mine.push(r.emoji);
  }
  const order = (a, b) => REVIEW_EMOJIS.indexOf(a) - REVIEW_EMOJIS.indexOf(b);
  return { counts, mine: [...new Set(mine)].sort(order) };
}

// 피드 태그 칩 — 페이즈 확정 태그를 많이 쓰인 순으로 최대 3개(동률은 사전 순서)
function topTags(tagArrays, dictOrder = []) {
  const n = new Map();
  for (const arr of tagArrays || []) for (const t of arr || []) n.set(t, (n.get(t) || 0) + 1);
  const rank = (t) => { const i = dictOrder.indexOf(t); return i < 0 ? 999 : i; };
  return [...n.entries()].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0])).slice(0, 3).map(([t]) => t);
}

// 초안 사진 정리 예정일(§3.7 · 표시만) — 이미지가 있는 draft 만 · updated_at + 90일
function imagePurgeAt(r, hasImages) {
  if (!r || r.status !== "draft" || !hasImages || !r.updated_at) return null;
  return new Date(new Date(r.updated_at).getTime() + PURGE_DAYS * 86400_000).toISOString();
}

// 안 읽은 답 — 답(created_at) 이 읽은 시각보다 늦거나, 답이 있는데 읽은 기록이 없으면 true(§4)
function unreadFrom(lastFeedbackAt, readAt) {
  if (!lastFeedbackAt) return false;
  if (!readAt) return true;
  return new Date(readAt).getTime() < new Date(lastFeedbackAt).getTime();
}

// 트레이너 안 읽음 — 읽은 기록이 없거나, 읽은 뒤에 수강생이 고쳤으면(보낸 뒤 수정 = 「수정됨」 · 답·반응은 updated_at 을 안 바꾼다)
function trainerUnread(readAt, updatedAt) {
  if (!readAt) return true;
  return new Date(readAt).getTime() < new Date(updatedAt).getTime();
}

// 앵커를 바꿀 수 있는가(PUT /reviews/:id) — draft 는 무엇이든 · 연결이 끊긴 보낸 복기는 다시 잇기 ·
//   보낸 복기는 **내 수업 · 내 직강 회차로**(답 전 자유 · 답 뒤 = 답한 트레이너 알림 + 변경 기록) — 자유 기록으로 떼기는 안 된다.
//   2026-09-30 오너 지시 = 수업 → 수업(§44) · 2026-10-01 어플 전달(오너 검수) = 연결 없음 · 직강 복기도 · 직강 회차로도(§61)
function anchorChangeAllowed(r, kind) {
  if (!r) return false;
  if (r.status === "draft") return true;
  const lost = (r.anchor_kind === "lesson" && !r.lesson_session_id) || (r.anchor_kind === "course" && !r.course_session_id);
  return lost || kind === "lesson" || kind === "course";
}

// 「9/25」 — YYYY-MM-DD 를 월/일로(DM 용) · 형식이 아니면 null
function monthDay(d) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(d ?? ""));
  return m ? `${Number(m[1])}/${Number(m[2])}` : null;
}

// 연결 수업이 바뀐 복기 — 답한 트레이너에게 가는 DM(문구 = 오너 지시 「연결 수업이 바뀌었어요」)
//   받는 트레이너가 바뀌었고 이 DM 을 받는 사람이 새 받는 사람이 아니면 한 줄 더(누가 이어 받는지)
//   종류(§61): 연결 없음 = 「연결 없음」 · 직강 회차 = 「9/29 직강」 · 수업 = 「9/29」(종류를 안 주면 수업 — §44 와 같은 문구)
function relinkDmText({ studentName, fromKind, fromPlayedAt, toKind, toPlayedAt, newRecipientName }) {
  const label = (kind, d, gone) => {
    if (kind === "none") return "연결 없음";
    const md = monthDay(d);
    return md ? (kind === "course" ? `${md} 직강` : md) : gone;
  };
  const from = label(fromKind, fromPlayedAt, "연결 끊긴 수업"), to = label(toKind, toPlayedAt, "새 수업");
  return `📝 연결 수업이 바뀌었어요 — ${studentName || "수강생"} 복기 ${from} → ${to}`
    + (newRecipientName ? `\n이제 ${newRecipientName} 트레이너가 받아요` : "");
}

// 트레이너 답 본문(설계 §5.2 · DDL chk_rf_shape · chk_rf_due 와 같은 모양을 저장 전에 본다) — 켠 종류만 받는다(1차 comment·overall)
//   comment = phaseId + body · overall = body(페이즈 없음) · mark = phaseId + lineOrd + verdict(body 선택) · task = body + dueBookingId
//   id 는 불투명 문자열 그대로 돌려준다(풀이·소속 검사는 라우트) · body 는 앞뒤 공백을 걷고 빈 값은 없는 것으로 본다
function parseFeedbackBody(b, kindsOn = FEEDBACK_KINDS_ON) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: "invalid_body" };
  const kind = b.kind;
  if (!FEEDBACK_KINDS.includes(kind) || !kindsOn.includes(kind)) return { error: "invalid_body" };
  const has = (v) => v !== undefined && v !== null;
  const phaseKey = has(b.phaseId) ? b.phaseId : null;
  const dueKey = has(b.dueBookingId) ? b.dueBookingId : null;
  const lineOrd = has(b.lineOrd) ? b.lineOrd : null;
  const verdict = has(b.verdict) ? b.verdict : null;
  if ((phaseKey !== null && typeof phaseKey !== "string") || (dueKey !== null && typeof dueKey !== "string")) return { error: "invalid_body" };
  let body = null;
  if (has(b.body)) {
    if (typeof b.body !== "string") return { error: "invalid_body" };
    body = b.body.trim() || null;
    if (body && body.length > LIMITS.feedback) return { error: "review_too_long" };
  }
  const bad =
    kind === "comment" ? !phaseKey || !body || lineOrd !== null || verdict !== null || dueKey !== null
    : kind === "overall" ? phaseKey !== null || !body || lineOrd !== null || verdict !== null || dueKey !== null
    : kind === "mark" ? !phaseKey || !Number.isInteger(lineOrd) || lineOrd < 1 || !VERDICTS.includes(verdict) || dueKey !== null
    : phaseKey !== null || !body || lineOrd !== null || verdict !== null || !dueKey;             // task
  if (bad) return { error: "invalid_body" };
  return { value: { kind, phaseKey, body, lineOrd, verdict, dueKey } };
}

// 과제 기한 검사(설계 §4 feedbackDueValid · task 를 켜는 2차에 쓴다) — ① 그 복기 수강생의 예약 ② 슬롯 주인이 나
// ③ booked ④ 슬롯 시작이 미래. 통과하면 due_at = 그 슬롯 시작 스냅샷(요청값은 받지 않는다) · 아니면 null → 400 due_invalid
function dueCheck({ booking, slot, studentId, staffId, nowMs }) {
  if (!booking || !slot) return null;
  if (Number(booking.slot_id) !== Number(slot.id)) return null;
  if (Number(booking.student_id) !== Number(studentId) || Number(slot.trainer_id) !== Number(staffId)) return null;
  if (booking.status !== "booked") return null;
  const t = Date.parse(slot.slot_start);
  return Number.isFinite(t) && t > nowMs ? slot.slot_start : null;
}

// 피드 글쓴이 키(§8.13 · 2026-10-03 반장 요청) — 같은 사람이면 늘 같은 값 · 이름이 같아도 사람이 다르면 다른 값.
//   번호 · 디스코드 id 를 담지 않는다: opaqueId 는 「종류:번호」를 base64 로 싣고 서명만 붙여서 풀면 번호가 보인다 —
//   사람을 가리키는 이 키는 서버 비밀값 HMAC 만 쓴다(되돌릴 수 없다 · 서버도 키 → 사람은 공개 글 글쓴이를 다시 계산해 찾는다).
const AUTHOR_KEY_RE = /^a_[A-Za-z0-9_-]{22}$/;
function authorKeyOf(secret, r) {
  const trainer = r?.author_role === "trainer";
  const id = trainer ? r.author_staff_id : r?.student_id;
  if (id == null) return null;
  return "a_" + crypto.createHmac("sha256", secret).update(`review-author:${trainer ? "trainer" : "student"}:${id}`)
    .digest("base64url").slice(0, 22);
}

// 피드 커서 — (published_at, id) 를 서명한다(위조 방지 · opaqueId 와 같은 HMAC 방식)
function signCursor(secret, publishedAt, id) {
  const raw = `${publishedAt}|${id}`;
  const sig = crypto.createHmac("sha256", secret).update(`feed:${raw}`).digest("base64url").slice(0, 16);
  return `${Buffer.from(raw).toString("base64url")}.${sig}`;
}
function readCursor(secret, s) {
  try {
    const [body, sig] = String(s || "").split(".");
    if (!body || !sig) return null;
    const raw = Buffer.from(body, "base64url").toString();
    const expect = crypto.createHmac("sha256", secret).update(`feed:${raw}`).digest("base64url").slice(0, 16);
    const a = crypto.createHash("sha256").update(sig).digest();
    const b = crypto.createHash("sha256").update(expect).digest();
    if (!crypto.timingSafeEqual(a, b)) return null;
    const i = raw.lastIndexOf("|");
    const ts = raw.slice(0, i), id = Number(raw.slice(i + 1));
    if (!ts || Number.isNaN(Date.parse(ts)) || !Number.isInteger(id) || id <= 0) return null;
    return { publishedAt: ts, id };
  } catch { return null; }
}

// ── 사진 · 그리기 · 정리(PR-2) 순수 함수 ──

// 실제 형식 = 매직 바이트(§3.2 「확장자 = 실제 MIME」) — Content-Type 머리는 믿지 않는다. png · jpeg · webp 밖은 null
function sniffImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: "png", mime: "image/png" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
  return null;
}
// 화면에 보이는 가로·세로 — EXIF 방향 5~8(90° 회전)이면 바꾼다(파생본은 rotate() 로 방향을 반영해 만든다)
const orientedSize = (m) => (m && m.orientation >= 5
  ? { width: m.height ?? null, height: m.width ?? null }
  : { width: m?.width ?? null, height: m?.height ?? null });
// §3.2 경로 — id 만(이름·닉네임 없음). 파생본 경로는 원본 경로에서 만든다(다시 만들기 · 이관분 대비)
const imagePath = (sid, rid, iid, kind, ext) => `students/${sid}/reviews/${rid}/${iid}.${kind}.${ext}`;
const derivPath = (orig, kind) => (/\.orig\.[a-z]+$/.test(orig || "") ? orig.replace(/\.orig\.[a-z]+$/, `.${kind}.webp`) : null);
const isPendingPath = (p) => String(p || "").startsWith("pending/");      // 업로드 도중(자리만 잡은 행)
// Storage URL 에 들어가는 경로는 이 모양만(숫자 id · 정해진 종류·확장자) — `..`·`/` 끼워 넣기로 다른 Storage·REST 경로를
// service_role 로 부르는 일이 구조적으로 없게 한다(업로드·내려받기 URL 을 만들기 전에 검사).
const STORAGE_PATH_RE = /^students\/\d{1,18}\/reviews\/\d{1,18}\/\d{1,18}\.(?:orig|disp|thumb)\.(?:png|jpg|webp)$/;
const isStoragePath = (p) => typeof p === "string" && STORAGE_PATH_RE.test(p);

// 그리기 레이어(v2.7 §2.4 · 앱 src/lib/review/types.ts Shape) — 도형 종류별 키가 정확히 이 목록이어야 한다.
// 허용 키 밖은 400: 응답 가드(scrub)가 모르는 키로 상세 전체를 503 내지 않게, 저장 전에 막는다.
const SHAPE_KEYS = {
  pen: ["pts", "color", "width"],
  arrow: ["from", "to", "color", "width"],
  ellipse: ["cx", "cy", "rx", "ry", "color", "width"],
  rect: ["x", "y", "w", "h", "color", "width"],
  text: ["x", "y", "text", "size", "color"],
  number: ["x", "y", "n", "color"],
};
function normalizeShapes(shapes) {
  if (!Array.isArray(shapes)) return { error: "invalid_body" };
  if (shapes.length > LIMITS.shapes) return { error: "review_too_long" };
  const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const pt = (v) => Array.isArray(v) && v.length === 2 && num(v[0], -1, 2) && num(v[1], -1, 2);   // 0~1 정규화(앱은 0~1 로 자른다 · 여유 둔다)
  const ids = new Set();
  let points = 0;
  const out = [];
  for (const s of shapes) {
    if (!s || typeof s !== "object" || Array.isArray(s)) return { error: "invalid_body" };
    const keys = SHAPE_KEYS[s.t];
    if (!keys) return { error: "invalid_body" };
    const allowed = ["id", "t", ...keys];
    if (Object.keys(s).length !== allowed.length || !allowed.every((k) => k in s)) return { error: "invalid_body" };
    if (typeof s.id !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(s.id) || ids.has(s.id)) return { error: "invalid_body" };
    ids.add(s.id);
    if (typeof s.color !== "string" || !/^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(s.color)) return { error: "invalid_body" };
    if ("width" in s && !(num(s.width, 0, 32) && s.width > 0)) return { error: "invalid_body" };
    const o = { id: s.id, t: s.t };
    if (s.t === "pen") {
      if (!Array.isArray(s.pts) || !s.pts.length) return { error: "invalid_body" };
      if (s.pts.length > LIMITS.penPoints) return { error: "review_too_long" };
      if (!s.pts.every(pt)) return { error: "invalid_body" };
      points += s.pts.length;
      o.pts = s.pts.map(([x, y]) => [x, y]);
    } else if (s.t === "arrow") {
      if (!pt(s.from) || !pt(s.to)) return { error: "invalid_body" };
      o.from = [s.from[0], s.from[1]]; o.to = [s.to[0], s.to[1]];
    } else if (s.t === "ellipse") {
      if (!num(s.cx, -1, 2) || !num(s.cy, -1, 2) || !num(s.rx, 0, 2) || !num(s.ry, 0, 2)) return { error: "invalid_body" };
      Object.assign(o, { cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry });
    } else if (s.t === "rect") {
      if (!num(s.x, -1, 2) || !num(s.y, -1, 2) || !num(s.w, -2, 2) || !num(s.h, -2, 2)) return { error: "invalid_body" };
      Object.assign(o, { x: s.x, y: s.y, w: s.w, h: s.h });
    } else if (s.t === "text") {
      if (!num(s.x, -1, 2) || !num(s.y, -1, 2) || !(num(s.size, 0, 0.5) && s.size > 0) || typeof s.text !== "string" || !s.text.length)
        return { error: "invalid_body" };
      if (s.text.length > LIMITS.shapeText) return { error: "review_too_long" };
      Object.assign(o, { x: s.x, y: s.y, text: s.text, size: s.size });
    } else {
      if (!num(s.x, -1, 2) || !num(s.y, -1, 2) || !Number.isInteger(s.n) || s.n < 1 || s.n > 999) return { error: "invalid_body" };
      Object.assign(o, { x: s.x, y: s.y, n: s.n });
    }
    o.color = s.color;
    if ("width" in s) o.width = s.width;
    out.push(o);
  }
  if (points > LIMITS.points) return { error: "review_too_long" };
  return { value: out };
}

// §3.7 모드 — 「delete」 한 글자도 다르지 않을 때만 실제 삭제. 미설정 · dryrun · 그 밖의 값 = 드라이런(안전 쪽)
const sweepMode = (v) => (String(v ?? "").trim() === "delete" ? "delete" : "dryrun");
// §3.7 한 회분 — (review_id, id) 순 행을 복기별로 묶는다. 상한+1 행을 받아 넘치면 마지막 복기(잘렸을 수 있다)는 다음 날로.
function planSweep(rows, cap) {
  const groups = [];
  for (const r of rows || []) {
    let g = groups[groups.length - 1];
    if (!g || g.reviewId !== r.review_id) { g = { reviewId: r.review_id, images: [], bytes: 0 }; groups.push(g); }
    g.images.push(r);
    g.bytes += Number(r.bytes) || 0;
  }
  let capped = false;
  if ((rows || []).length > cap) {
    capped = true;
    if (groups.length > 1) groups.pop();
    else {                                                           // 한 복기가 상한보다 많다(복기당 60장 상한이라 이관분에서만)
      groups[0].images = groups[0].images.slice(0, cap);
      groups[0].bytes = groups[0].images.reduce((s, i) => s + (Number(i.bytes) || 0), 0);
    }
  }
  return { groups, capped };
}

// ── 디스코드 이관(§57 · 어플 9/30) 순수 함수 ──

// 범위 바꾸기 patch(단건 · 일괄 공통). 공개 대기(public_at)가 걸린 이관 복기는 지금과 같은 값을 골라도 「고른 것」으로 친다 —
// 대기를 비워 7일 뒤 자동 공개가 그 선택을 덮지 않게 한다(「나와 트레이너만」을 누르면 그대로 남는다). 바꿀 게 없으면 null.
function visibilityPatch(r, v, at) {
  if (!r) return null;
  if (r.visibility === v && !r.public_at) return null;
  return { visibility: v, visibility_changed_at: at, public_at: null };
}
// 트레이너 목록 「답 기다려요」 = 내가 받는 트레이너 ∧ 내 답 없음. 디스코드에서 옮겨온 복기는 넣지 않는다(어플 9/30).
const awaitingReplyOf = (r, isRecipient, answered) => !!isRecipient && !answered && r?.source !== "discord";

// PostgREST 오류 본문 → { code, message }
function pgErr(e) {
  try { const j = JSON.parse(e?.body || "{}"); return { code: j.code || null, message: String(j.message || "") }; }
  catch { return { code: null, message: "" }; }
}

module.exports = function mountReviewApi(app, deps) {
  // express 는 마운트 때만 읽는다 — CI 문법 단계(npm run check)는 node_modules 없이 이 파일의 _test 만 불러온다
  const express = require("express");
  const { sbSelect, sbInsert, sbPatch, sbUpsert, sbDelete, sbRpc, limit, portal } = deps;
  const discordDM = typeof deps.discordDM === "function" ? deps.discordDM : null;
  // Item 669 — 유비서 브리지(yubiseo-bridge.cjs · 기본 OFF). 꺼져 있으면 조회 · 호출 0
  const yubiseo = deps.yubiseoBridge && deps.yubiseoBridge.enabled ? deps.yubiseoBridge : null;
  const { reviewEvent } = require("./yubiseo-bridge.cjs");
  async function emitPublished(r, sub, recipient, vis) {
    if (!yubiseo) return;
    const [stu] = await sbSelect("students", `select=name,discord_id&id=eq.${Number(sub)}&limit=1`);
    const [tr] = await sbSelect("staff", `select=id,name,discord_id&id=eq.${Number(recipient)}&limit=1`);
    await yubiseo.emit(reviewEvent({ reviewId: r.id, visibility: vis, title: r.title, student: stu, trainer: tr ? { name: tr.name, discord_id: noticeTo(tr) } : null }));
  }   // 연결 수업 변경 알림(§44) · 없으면 DM 만 건너뛴다
  const { opaqueId, readOpaqueId, fail, scrub, requireStudent, hooks } = portal;
  const P = "/api/student-portal";
  const send = (res, obj) => res.json(scrub(obj));
  const rateLimit = (name, max, windowMs) => limit(name, max, windowMs, (res) => fail(res, 429, "rate_limited"));
  const readLimit = rateLimit("reviewRead", 120, 60_000);
  const writeLimit = rateLimit("reviewWrite", 120, 60_000);
  const publishLimit = rateLimit("reviewPublish", 20, 60_000);
  const reactLimit = rateLimit("reviewReact", 60, 60_000);
  const uploadLimit = rateLimit("reviewUpload", 30, 60_000);
  const annotLimit = rateLimit("reviewAnnot", 60, 60_000);
  const NOT_FOUND = (res) => fail(res, 404, "review_not_found");

  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    const pe = pgErr(e);
    console.error("review_api_error", req.method, (req.originalUrl || "").split("?")[0], pe.code || e?.status || "", pe.message.slice(0, 80));
    if (!res.headersSent) fail(res, 503, "portal_unavailable");
  });
  // 쓰기 body 화이트리스트 — student-portal 과 같은 규칙(허용 키 밖 = 400 · 세션 검사보다 먼저)
  const bodyOnly = (allowed) => (req, res, next) => {
    const b = req.body;
    if (b === undefined || b === null) return next();
    if (typeof b !== "object" || Array.isArray(b)) return fail(res, 400, "invalid_body");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) return fail(res, 400, "invalid_body");
    next();
  };

  // ── 기동 프로브: §29 가 없으면 이 라우트군만 503(기존 포털 라우트는 산다 · §6) ──
  let ready = false;
  let tagOrder = [];
  const needReady = (req, res, next) => (!ready ? fail(res, 503, "portal_unavailable") : (req.portal && !req.portal.sub && req.method !== "GET" ? fail(res, 403, "account_link_pending") : next()));
  const storageHeaders = (extra = {}) => ({
    apikey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY || ""}`,
    ...extra,
  });
  async function probe() {
    if (!process.env.SUPABASE_URL) return;
    try { await sbSelect("lesson_reviews", "select=id&limit=0"); ready = true; } catch { ready = false; }
    try {
      const t = await sbSelect("review_tags", "select=slug,ord&active=eq.true&order=ord.asc");
      tagOrder = t.map((r) => r.slug);
    } catch { tagOrder = []; }
    console.log(`[review] 수강생 복기 API ${ready ? "활성" : "비활성 — §29 lesson_reviews 없음(503 portal_unavailable)"} · 태그 ${tagOrder.length}/12`);
    if (ready) console.log(`[review] 트레이너 복기 API ${trainerMounted ? "활성" : "미장착 — server.js 에서 mountTrainer 를 부르지 않았다"}`);
    if (ready && tagOrder.length < 12) console.warn(`⚠️ review_tags seed ${tagOrder.length}/12`);
    if (ready) {
      // PR-2 — 파생본 도구 · 월 한도 RPC · 초안 사진 정리 모드(값 그대로가 아니라 해석한 모드만 찍는다)
      if (sharp) console.log(`[review] 사진 파생본 sharp ${sharp.versions?.sharp} (libvips ${sharp.versions?.vips} · ${sharpBin}) · 입력 png/jpeg/webp 만`);
      else console.warn(`⚠️ [review] sharp 없음 — 파생본 없이 원본만 저장(표시 = 원본 · §3.3) · ${sharpError}`);
      try { await sbRpc("review_month_usage", { p_student_id: 0 }); }
      catch { console.warn("⚠️ [review] review_month_usage RPC 없음 — 사진 업로드가 503(§29 블록 7)"); }
      const raw = process.env.REVIEW_DRAFT_SWEEP;
      const known = raw === undefined || ["", "dryrun", "delete"].includes(String(raw).trim());
      console.log(`[review] 초안 사진 정리 mode=${sweepMode(raw)} (매일 KST 04:00 · 마지막 수정 ${PURGE_DAYS}일 · 1회 ${SWEEP_CAP}장)`
        + (known ? "" : " ⚠️ REVIEW_DRAFT_SWEEP 값이 dryrun/delete 가 아니라 dryrun 으로 본다"));
    }
    try {
      const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/bucket/${BUCKET}`, { headers: storageHeaders() });
      if (!r.ok) console.warn(`⚠️ MISSING bucket ${BUCKET} (HTTP ${r.status})`);
      else {
        const b = await r.json();
        if (b?.public) console.warn(`⚠️ bucket ${BUCKET} public=true — 비공개여야 한다(§3.1)`);
        else console.log(`[storage] OK ${BUCKET} (private)`);
      }
    } catch (e) { console.warn(`⚠️ bucket ${BUCKET} 확인 실패`, e?.message); }
  }

  // ── Storage 헬퍼(§3.4 · service_role · 버킷 비공개) — 서명은 배치 1회 · 삭제는 3파일 묶음 ──
  async function signPaths(paths) {
    const uniq = [...new Set(paths.filter(Boolean))];
    const out = new Map();
    if (!uniq.length) return out;
    try {
      const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/sign/${BUCKET}`, {
        method: "POST", headers: storageHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ expiresIn: SIGN_TTL_SEC, paths: uniq }),
      });
      if (!r.ok) { console.error("review_sign_failed", r.status, uniq.length); return out; }
      for (const it of await r.json()) {
        if (it?.signedURL && !it.error) out.set(it.path, `${process.env.SUPABASE_URL}/storage/v1${it.signedURL}`);
      }
    } catch (e) { console.error("review_sign_error", e?.message); }
    return out;
  }
  // Storage 삭제(3파일 묶음 · 없는 경로는 조용히 건너뛴다) → 성공 여부. 로그는 부르는 쪽이 남긴다.
  const pathsOf = (i) => [i.original_path, i.display_path, i.thumb_path].filter((p) => p && !isPendingPath(p));
  async function removePaths(paths) {
    const list = [...new Set((paths || []).filter(Boolean))];
    if (!list.length) return { ok: true, count: 0 };
    try {
      const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
        method: "DELETE", headers: storageHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: list }),
      });
      return { ok: r.ok, count: list.length, http: r.status };
    } catch (e) { return { ok: false, count: list.length, http: e?.message || "fetch_failed" }; }
  }
  // 행을 지우기 전에 파일부터(§3.5) — 실패는 막지 않고 고아로 남긴다(월 1회 점검 SQL 이 잡는다).
  async function removeImageFiles(images) {
    const r = await removePaths((images || []).flatMap(pathsOf));
    if (!r.ok) console.error(`[review] storage_orphan count=${r.count} http=${r.http}`);
    return r.ok;
  }
  // 업로드(§3.4 · x-upsert false = 같은 경로 덮어쓰기 금지 · 다시 만들기만 upsert) · 내려받기(파생본 다시 만들기용)
  async function putObject(p, buf, mime, { upsert = false } = {}) {
    if (!isStoragePath(p)) throw new Error("storage_path_invalid");
    const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${p}`, {
      method: "POST", headers: storageHeaders({ "Content-Type": mime, "x-upsert": upsert ? "true" : "false" }), body: buf,
    });
    if (!r.ok) { const err = new Error(`storage_put_${r.status}`); err.status = r.status; throw err; }
  }
  async function getObject(p) {
    if (!isStoragePath(p)) throw new Error("storage_path_invalid");
    const r = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${BUCKET}/${p}`, { headers: storageHeaders() });
    if (!r.ok) { const err = new Error(`storage_get_${r.status}`); err.status = r.status; throw err; }
    return Buffer.from(await r.arrayBuffer());
  }

  // ── 파생본(§3.3) — 표시본 WebP q80 긴 변 1600 · 썸네일 WebP q70 긴 변 320(작으면 키우지 않는다) ──
  //   동시 IMAGE_SLOTS 개까지만(나머지는 줄 선다). 실패 = null(원본만 저장 · 다음 상세 조회 때 1회 다시 만든다).
  let freeSlots = IMAGE_SLOTS;
  const slotWaiters = [];
  async function withImageSlot(fn) {
    if (freeSlots > 0) freeSlots--;
    else await new Promise((resolve) => slotWaiters.push(resolve));
    try { return await fn(); }
    finally { const next = slotWaiters.shift(); if (next) next(); else freeSlots++; }
  }
  async function makeDerivatives(buf) {
    if (!sharp) return null;
    return withImageSlot(async () => {
      try {
        const fit = (edge) => ({ width: edge, height: edge, fit: "inside", withoutEnlargement: true });
        const disp = await sharp(buf, { failOn: "error", limitInputPixels: IMAGE_MAX_PIXELS }).rotate()
          .resize(fit(DERIV.disp.edge)).webp({ quality: DERIV.disp.quality }).toBuffer();
        const thumb = await sharp(disp, { failOn: "error" })
          .resize(fit(DERIV.thumb.edge)).webp({ quality: DERIV.thumb.quality }).toBuffer();
        return { disp, thumb };
      } catch (e) { console.error("review_derive_failed", String(e?.message || "").split("\n")[0].slice(0, 80)); return null; }
    });
  }
  // 파생본이 빠진 사진 — 상세 조회 때 뒤에서 1회 다시 만든다(프로세스당 사진 1회 · 응답은 기다리지 않는다 · §3.3)
  const deriveRetried = new Set();
  function retryDerivatives(images) {
    if (!sharp) return;
    for (const i of images) {
      if ((i.display_path && i.thumb_path) || deriveRetried.has(i.id) || !isStoragePath(i.original_path)) continue;
      deriveRetried.add(i.id);
      (async () => {
        const d = await makeDerivatives(await getObject(i.original_path));
        if (!d) return;
        const disp = derivPath(i.original_path, "disp"), thumb = derivPath(i.original_path, "thumb");
        await putObject(disp, d.disp, "image/webp", { upsert: true });
        await putObject(thumb, d.thumb, "image/webp", { upsert: true });
        await sbPatch("review_images", `id=eq.${i.id}`, { display_path: disp, thumb_path: thumb });
        console.log(`[review] derive_retry #${i.id} ok`);
      })().catch((e) => console.error("review_derive_retry", i.id, e?.status || String(e?.message || "").slice(0, 60)));
    }
  }

  // ── 읽기 헬퍼 ─────────────────────────────────────────────
  const REVIEW_COLS = "id,student_id,anchor_kind,lesson_session_id,course_session_id,course_id,author_role,author_staff_id,"
    + "recipient_trainer_id,source,status,title,body,src_file_name,created_at,updated_at,published_at,hidden_at,visibility,visibility_changed_at,"
    + "public_at,mirror_msg";                                        // §57 공개 대기(디스코드 이관분 · 그 밖은 null) · mirror_msg = 디코 거울 글(§9.46.10 · 「디코에 올라감」)
  const inList = (ids) => [...new Set(ids.filter((x) => x != null))].join(",");
  async function loadReview(id) {
    if (!id) return null;
    return (await sbSelect("lesson_reviews", `select=${REVIEW_COLS}&id=eq.${id}&limit=1`))[0] || null;
  }
  const IMAGE_COLS = "id,review_id,phase_id,ord,original_path,display_path,thumb_path,width,height";
  const LIVE_IMAGE = "original_path=not.like.pending%2F*";           // 업로드 도중인 자리 행은 목록·상세·한도에서 뺀다
  async function staffNameMap(ids) {
    const l = inList(ids);
    if (!l) return {};
    const rows = await sbSelect("staff", `select=id,name&id=in.(${l})`);
    return Object.fromEntries(rows.map((r) => [r.id, r.name]));
  }
  async function studentDisplayMap(ids) {
    const l = inList(ids);
    if (!l) return {};
    const rows = await sbSelect("students", `select=id,pubg_name,discord_nick&id=in.(${l})`);
    return Object.fromEntries(rows.map((r) => [r.id, studentDisplay(r)]));
  }
  // 트레이너 화면 전용 — 이름 + pubg_name(「이름(pubg_name)」 · v2.7 36). 수강생 포털 응답에는 절대 쓰지 않는다(원칙 4).
  async function studentNameMap(ids) {
    const l = inList(ids);
    if (!l) return {};
    const rows = await sbSelect("students", `select=id,name,pubg_name&id=in.(${l})`);
    return Object.fromEntries(rows.map((r) => [r.id, { name: r.name || null, pubg_name: r.pubg_name || null }]));
  }
  // 수업일 — lesson → lesson_sessions.played_at · course → course_sessions.held_on · 그 외 null
  async function playedAtMap(rows) {
    const lids = rows.map((r) => r.lesson_session_id), cids = rows.map((r) => r.course_session_id);
    const [ls, cs] = await Promise.all([
      inList(lids) ? sbSelect("lesson_sessions", `select=id,played_at&id=in.(${inList(lids)})`) : [],
      inList(cids) ? sbSelect("course_sessions", `select=id,held_on&id=in.(${inList(cids)})`) : [],
    ]);
    const lm = new Map(ls.map((r) => [r.id, r.played_at])), cm = new Map(cs.map((r) => [r.id, r.held_on]));
    return (r) => (r.lesson_session_id ? lm.get(r.lesson_session_id) ?? null : r.course_session_id ? cm.get(r.course_session_id) ?? null : null);
  }
  // 연결 수업 변경 기록(§44 · 최근 20건 · 오래된 순) — 날짜 · 종류만(세션 id · 트레이너 id 는 싣지 않는다).
  //   종류(§61) = lesson · course · none — §61 전 기록은 lesson. 표가 없으면(§44 미실행) 빈 배열 — 상세 전체를 503 으로 만들지 않는다.
  async function anchorChangesOf(rid) {
    try {
      const rows = await sbSelect("review_anchor_changes",
        `select=from_kind,to_kind,from_played_at,to_played_at,created_at&review_id=eq.${rid}&order=created_at.desc,id.desc&limit=20`);
      return rows.reverse().map((c) => ({
        fromKind: c.from_kind || "lesson", toKind: c.to_kind || "lesson",
        fromPlayedAt: c.from_played_at ?? null, toPlayedAt: c.to_played_at ?? null, changedAt: c.created_at,
      }));
    } catch (e) { console.error("review_anchor_changes_read", pgErr(e).code || e?.status || ""); return []; }
  }
  // 연결 대상 한 줄(목록 「0판」 자리 · 계약 §8.3 anchorDetail · 2026-10-01 어플 전달) — 수업 = 그 수업 판수 { games } ·
  //   직강 회차 = 반 · 몇 회차 { level, courseLevel, unitNo } · 연결 없음 · 고르기 전 · 연결 끊김 = null(화면 「수업 연결 전」).
  //   gameCount 는 복기에 적은 판 기록 수라 그 수업 판수가 아니다(복기 #4 「0판」 = 판 기록 0 · 그 수업은 5판).
  async function anchorDetailMap(rows) {
    const lids = rows.filter((r) => r.anchor_kind === "lesson").map((r) => r.lesson_session_id);
    const cids = rows.filter((r) => r.anchor_kind === "course" && r.course_session_id).map((r) => r.course_id);
    const [ls, units] = await Promise.all([
      inList(lids) ? sbSelect("lesson_sessions", `select=id,games&id=in.(${inList(lids)})`) : [],
      courseProgress.loadUnitNumbers(sbSelect, cids),
    ]);
    const games = new Map(ls.map((x) => [Number(x.id), x.games]));
    return (r) => {
      if (r.anchor_kind === "lesson" && r.lesson_session_id && games.has(Number(r.lesson_session_id)))
        return { games: Number(games.get(Number(r.lesson_session_id))) };
      if (r.anchor_kind === "course" && r.course_session_id && r.course_id) {
        const u = units.get(Number(r.course_id));
        if (!u) return null;
        return { level: u.level, courseLevel: courseProgress.COURSE_KEY_BY_LEVEL[u.level] || null,
                 unitNo: u.nums.get(Number(r.course_session_id)) ?? null };
      }
      return null;
    };
  }
  // 안 읽은 답 — 수강생 본인 기준(reader_kind student)
  async function feedbackState(sub, reviewIds) {
    const l = inList(reviewIds);
    const out = new Map();
    if (!l) return out;
    const [fb, reads] = await Promise.all([
      sbSelect("review_feedback", `select=review_id,kind,created_at&review_id=in.(${l})&hidden_at=is.null`),
      sbSelect("review_reads", `select=review_id,read_at&reader_kind=eq.student&reader_id=eq.${sub}&review_id=in.(${l})`),
    ]);
    const readAt = new Map(reads.map((r) => [r.review_id, r.read_at]));
    for (const f of fb) {
      const cur = out.get(f.review_id) || { count: 0, last: null, comment: false };
      cur.count += 1;
      if (!cur.last || new Date(f.created_at) > new Date(cur.last)) cur.last = f.created_at;
      if (f.kind === "comment" || f.kind === "overall") cur.comment = true;
      out.set(f.review_id, cur);
    }
    for (const id of reviewIds) {
      const cur = out.get(id) || { count: 0, last: null, comment: false };
      cur.unread = unreadFrom(cur.last, readAt.get(id));
      out.set(id, cur);
    }
    return out;
  }
  // 「수강생 전체」 범위(v2.7 §15.2 C안) — active·paused ∪ (done ∧ 마지막 수업 90일 안)
  async function inShareScope(sub) {
    const s = (await sbSelect("students", `select=status&id=eq.${sub}&limit=1`))[0];
    if (!s) return false;
    if (s.status === "active" || s.status === "paused") return true;
    if (s.status !== "done") return false;
    const since = kstDate(Date.now() - SHARE_WINDOW_DAYS * 86400_000);
    return (await sbSelect("lesson_sessions", `select=id&student_id=eq.${sub}&played_at=gte.${since}&limit=1`)).length > 0;
  }

  // ── 권한(§4 · 수강생) ─────────────────────────────────────
  const isOwn = (sub, r) => !!r && Number(r.student_id) === Number(sub);
  // 내용 편집·삭제·보내기 = 내가 쓴 복기만(트레이너가 쓴 이관분은 범위만 바꿀 수 있다 · v2.7 §15.1)
  const canEdit = (sub, r) => isOwn(sub, r) && r.author_role === "student" && !r.hidden_at;
  async function canRead(sub, r) {
    if (!r || r.hidden_at) return false;                        // 숨김은 범위보다 우선(누구에게도 404)
    if (isOwn(sub, r)) return true;
    return r.status === "published" && r.visibility === "students" && await inShareScope(sub);
  }
  async function editableReview(sub, rid) {
    const r = await loadReview(rid);
    return canEdit(sub, r) ? r : null;
  }
  async function editableGame(sub, gid) {
    if (!gid) return null;
    const g = (await sbSelect("review_games", `select=id,review_id,ord,seq_label,map,map_raw&id=eq.${gid}&limit=1`))[0];
    if (!g) return null;
    const r = await editableReview(sub, g.review_id);
    return r ? { g, r } : null;
  }
  async function editablePhase(sub, pid) {
    if (!pid) return null;
    const p = (await sbSelect("review_phases",
      `select=id,game_id,ord,phase_from,phase_to,phase_to_end,header_raw,lines,tags,suggested_tags&id=eq.${pid}&limit=1`))[0];
    if (!p) return null;
    const gr = await editableGame(sub, p.game_id);
    return gr ? { p, ...gr } : null;
  }
  // 사진 — 내가 쓴(편집 가능한) 복기의 사진만. 업로드 도중인 자리 행은 없는 것으로 본다.
  async function editableImage(sub, iid) {
    if (!iid) return null;
    const i = (await sbSelect("review_images", `select=${IMAGE_COLS}&id=eq.${iid}&${LIVE_IMAGE}&limit=1`))[0];
    if (!i) return null;
    const r = await editableReview(sub, i.review_id);
    return r ? { i, r } : null;
  }
  const touch = (rid) => sbPatch("lesson_reviews", `id=eq.${rid}`, { updated_at: nowIso() });   // 판·페이즈 변경도 「마지막 수정」(§3.7)

  // ── 응답 모양 ─────────────────────────────────────────────
  const anchorIds = (r, own) => ({
    anchorKind: r.anchor_kind,
    sessionId: own && r.lesson_session_id ? opaqueId("session", r.lesson_session_id) : null,
    courseId: own && r.course_id ? opaqueId("course", r.course_id) : null,
    courseSessionId: own && r.course_session_id ? opaqueId("csession", r.course_session_id) : null,
  });
  const gameOut = (g, phases) => ({
    id: opaqueId("rgame", g.id), ord: g.ord, seqLabel: g.seq_label ?? null, map: g.map ?? null, mapRaw: g.map_raw ?? null,
    ...(phases ? { phases } : {}),
  });
  const phaseOut = (p, images) => ({
    id: opaqueId("rphase", p.id), ord: p.ord, phaseFrom: p.phase_from, phaseTo: p.phase_to ?? null, phaseToEnd: !!p.phase_to_end,
    headerRaw: p.header_raw ?? null, lines: linesOut(p.lines), tags: p.tags || [], suggestedTags: p.suggested_tags || [],
    ...(images ? { images } : {}),
  });

  // 목록 한 줄(본인 복기) — v2.7 §10.1 + visibility · reactionCounts · imagePurgeAt
  async function summaries(sub, rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const l = inList(ids);
    const [games, images, fb, reacts, playedAt, names, anchorDetail] = await Promise.all([
      sbSelect("review_games", `select=review_id&review_id=in.(${l})`),
      sbSelect("review_images", `select=review_id,thumb_path,created_at&review_id=in.(${l})&${LIVE_IMAGE}&order=created_at.asc`),
      feedbackState(sub, ids),
      sbSelect("review_reactions", `select=review_id,emoji,reactor_kind,reactor_id&review_id=in.(${l})`),
      playedAtMap(rows),
      staffNameMap(rows.map((r) => r.recipient_trainer_id)),
      anchorDetailMap(rows),
    ]);
    const cnt = (arr) => arr.reduce((m, x) => m.set(x.review_id, (m.get(x.review_id) || 0) + 1), new Map());
    const gc = cnt(games), ic = cnt(images);
    const rx = new Map();
    for (const x of reacts) { if (!rx.has(x.review_id)) rx.set(x.review_id, []); rx.get(x.review_id).push(x); }
    // 첫 사진 썸네일(§8.13 · 피드 §8.5 와 같은 규칙 — 서명 10분 · 썸네일이 없으면 null)
    const thumbOf = new Map();
    for (const i of images) if (i.thumb_path && !thumbOf.has(i.review_id)) thumbOf.set(i.review_id, i.thumb_path);
    const urls = await signPaths([...thumbOf.values()]);
    return rows.map((r) => {
      const f = fb.get(r.id) || {};
      return {
        id: opaqueId("review", r.id),
        ...anchorIds(r, true),
        playedAt: playedAt(r),
        anchorDetail: anchorDetail(r),                            // 수업 판수 · 직강 반 · 회차(§8.3 · 「0판」 자리)
        title: r.title ?? null,
        status: r.status,
        authorRole: r.author_role,
        recipientDisplayName: r.recipient_trainer_id ? names[r.recipient_trainer_id] || null : null,
        gameCount: gc.get(r.id) || 0,                             // 복기에 적은 판 기록 수(수업 판수가 아니다 — anchorDetail.games)
        imageCount: ic.get(r.id) || 0,
        thumbUrl: thumbOf.has(r.id) ? urls.get(thumbOf.get(r.id)) || null : null,
        hasFeedback: (f.count || 0) > 0,
        unreadFeedback: !!f.unread,
        updatedAt: r.updated_at,
        publishedAt: r.published_at ?? null,
        imagePurgeAt: imagePurgeAt(r, (ic.get(r.id) || 0) > 0),
        visibility: r.visibility,
        source: r.source,                                         // §57 discord = 「디스코드에서 옮겨온 기록」 표시
        mirrored: !!r.mirror_msg,                                  // §9.46.13 「디코에 올라감」(봇이 디코 채널에 대신 올린 복기)
        publicAt: r.public_at ?? null,                            // §57 이 시각에 「수강생 모두」로 바뀐다(그 전에 고르면 null)
        reactionCounts: reactionSummary(rx.get(r.id), "student", sub).counts,
      };
    });
  }

  // 사진 응답 모양(상세 · 업로드 응답 공통) — URL 은 서명 10분 · 원본 URL 은 내 복기에만(v2.7 §15.4).
  //   표시본이 없으면(파생본 실패) 내 복기는 원본 URL 로 대신한다 · 공유 열람자는 null(원본을 주지 않는다).
  //   그리기 레이어 = 작성자별 1개 { authorRole, authorDisplayName, v, shapes:[도형], version, mine }.
  //   viewer = { kind: student|trainer, id } — 트레이너 화면이면 수강생 작성자 표시가 이름(v2.7 36) · mine 은 보는 사람 기준.
  async function imageViews(viewer, own, images) {
    const out = new Map();
    if (!images.length) return out;
    const annots = await sbSelect("review_annotations",
      `select=image_id,author_kind,author_id,shapes,version&image_id=in.(${inList(images.map((i) => i.id))})&order=id.asc`);
    const trainerView = viewer.kind === "trainer";
    const annotStudents = annots.filter((a) => a.author_kind === "student").map((a) => a.author_id);
    const [tnames, snames, urls] = await Promise.all([
      staffNameMap(annots.filter((a) => a.author_kind === "trainer").map((a) => a.author_id)),
      trainerView ? studentNameMap(annotStudents) : studentDisplayMap(annotStudents),
      signPaths(images.flatMap((i) => (own ? [i.original_path, i.display_path, i.thumb_path] : [i.display_path, i.thumb_path]))),
    ]);
    const sLabel = (id) => (trainerView ? snames[id]?.name : snames[id]) || "수강생";
    const annotBy = new Map();
    for (const a of annots) {
      const s = a.shapes && typeof a.shapes === "object" && !Array.isArray(a.shapes) ? a.shapes : {};
      if (!annotBy.has(a.image_id)) annotBy.set(a.image_id, []);
      annotBy.get(a.image_id).push({
        authorRole: a.author_kind,
        authorDisplayName: a.author_kind === "trainer" ? tnames[a.author_id] || "트레이너" : sLabel(a.author_id),
        v: s.v ?? 1, shapes: Array.isArray(s.shapes) ? s.shapes : [], version: a.version,
        mine: a.author_kind === viewer.kind && Number(a.author_id) === Number(viewer.id),
      });
    }
    for (const i of images) out.set(i.id, {
      id: opaqueId("rimage", i.id), ord: i.ord,
      displayUrl: urls.get(i.display_path) || (own ? urls.get(i.original_path) || null : null),
      thumbUrl: urls.get(i.thumb_path) || null,
      ...(own ? { originalUrl: urls.get(i.original_path) || null } : {}),
      width: i.width ?? null, height: i.height ?? null,
      annotations: annotBy.get(i.id) || [],
    });
    return out;
  }

  // 답 한 줄(상세 · 답 쓰기 응답 공통) — mine 은 트레이너 화면에만(내 답이면 고치기·지우기 · 수강생 응답에는 키 없음)
  const feedbackOut = (f, trainerName, viewerStaffId) => ({
    id: opaqueId("rfeedback", f.id), kind: f.kind,
    phaseId: f.phase_id ? opaqueId("rphase", f.phase_id) : null, lineOrd: f.line_ord ?? null,
    verdict: f.verdict ?? null, body: f.body ?? null, trainerDisplayName: trainerName || "트레이너",
    dueAt: f.due_at ?? null, createdAt: f.created_at, updatedAt: f.updated_at,
    imported: !!f.src_msg, mirrored: !!f.mirror_msg,            // §9.46.13 디코에서 온 트레이너 답 · 디코에 올라간 답
    ...(viewerStaffId !== undefined ? { mine: Number(f.trainer_id) === Number(viewerStaffId) } : {}),
  });

  // 상세 — 수강생: 본인(편집 가능 여부 포함) · 공유 열람자(읽기 전용 · 원본 URL·반응자·세션 id·받는 트레이너 없음)
  //        트레이너(PR-3): acc = trainerAccess 판정 · full(담당·수신·오너·작성자)이면 본인과 같은 범위의 필드 · 아니면 공유 열람자와 같다
  //        + 누가 눌렀는지 · 이름(pubg_name) · canReply · isRecipient · replyDueAt(자리만 · null)
  const detail = (sub, r) => detailFor({ kind: "student", id: sub }, r);
  async function detailFor(viewer, r, acc) {
    const trainerView = viewer.kind === "trainer";
    const own = trainerView ? !!acc?.full : isOwn(viewer.id, r);
    const games = await sbSelect("review_games", `select=id,ord,seq_label,map,map_raw&review_id=eq.${r.id}&order=ord.asc`);
    const gl = inList(games.map((g) => g.id));
    const [phases, images, feedback, reacts, playedAt, anchorChanges, anchorDetail] = await Promise.all([
      gl ? sbSelect("review_phases",
        `select=id,game_id,ord,phase_from,phase_to,phase_to_end,header_raw,lines,tags,suggested_tags&game_id=in.(${gl})&order=ord.asc`) : [],
      sbSelect("review_images", `select=${IMAGE_COLS}&review_id=eq.${r.id}&${LIVE_IMAGE}&order=ord.asc,id.asc`),
      sbSelect("review_feedback", `select=id,trainer_id,kind,phase_id,line_ord,verdict,body,due_at,created_at,updated_at,src_msg,mirror_msg&review_id=eq.${r.id}&hidden_at=is.null&order=created_at.asc`),
      sbSelect("review_reactions", `select=reactor_kind,reactor_id,emoji,created_at&review_id=eq.${r.id}&order=created_at.asc`),
      playedAtMap([r]),
      own && r.status === "published" ? anchorChangesOf(r.id) : [],   // 공유 열람자에게는 빈 배열(세션 id 를 안 싣는 것과 같은 선)
      own ? anchorDetailMap([r]) : () => null,                         // 수업 판수 · 직강 회차도 세션 id 와 같은 선(본인 · 전체 필드 트레이너)
    ]);
    const trainerIds = [r.recipient_trainer_id, r.author_staff_id, ...feedback.map((f) => f.trainer_id),
      ...reacts.filter((x) => x.reactor_kind === "trainer").map((x) => x.reactor_id)];
    const studentIds = [r.student_id, ...reacts.filter((x) => x.reactor_kind === "student").map((x) => x.reactor_id)];
    const [tnames, people, views] = await Promise.all([
      staffNameMap(trainerIds), trainerView ? studentNameMap(studentIds) : studentDisplayMap(studentIds), imageViews(viewer, own, images)]);
    retryDerivatives(images);
    const sLabel = (id) => (trainerView ? people[id]?.name : people[id]) || "수강생";
    const whoOf = (kind, id) => (kind === "trainer" ? tnames[id] || "트레이너" : sLabel(id));
    const byPhase = new Map(), attachments = [];
    for (const i of images) {
      if (i.phase_id == null) { attachments.push(views.get(i.id)); continue; }
      if (!byPhase.has(i.phase_id)) byPhase.set(i.phase_id, []);
      byPhase.get(i.phase_id).push(views.get(i.id));
    }
    const phasesByGame = new Map();
    for (const p of phases) {
      if (!phasesByGame.has(p.game_id)) phasesByGame.set(p.game_id, []);
      phasesByGame.get(p.game_id).push(phaseOut(p, byPhase.get(p.id) || []));
    }
    const rs = reactionSummary(reacts, viewer.kind, viewer.id);
    const authorDisplayName = r.author_role === "trainer" ? tnames[r.author_staff_id] || "트레이너" : sLabel(r.student_id);
    return {
      id: opaqueId("review", r.id),
      ...anchorIds(r, own),
      playedAt: playedAt(r),
      anchorDetail: anchorDetail(r),
      title: r.title ?? null,
      body: r.body ?? null,
      status: r.status,
      source: r.source,
      mirrored: !!r.mirror_msg,                                    // §9.46.13 「디코에 올라감」
      authorRole: r.author_role,
      authorDisplayName,
      recipientDisplayName: own && r.recipient_trainer_id ? tnames[r.recipient_trainer_id] || null : null,
      visibility: r.visibility,
      visibilityChangedAt: own ? r.visibility_changed_at ?? null : null,
      publicAt: own ? r.public_at ?? null : null,                     // §57 공개 대기(이관분) — 본인 · 범위 트레이너에게만
      srcFileName: own ? r.src_file_name ?? null : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      publishedAt: r.published_at ?? null,
      imagePurgeAt: own ? imagePurgeAt(r, images.length > 0) : null,
      readOnly: trainerView ? true : !canEdit(viewer.id, r),
      anchorChanges,
      games: games.map((g) => gameOut(g, phasesByGame.get(g.id) || [])),
      attachments,
      feedback: feedback.map((f) => feedbackOut(f, tnames[f.trainer_id], trainerView ? viewer.id : undefined)),
      reactions: {
        counts: rs.counts, mine: rs.mine,
        // 누가 눌렀는지는 작성자 본인과 트레이너에게만(v2.7 §15.5)
        ...(own || trainerView ? { reactors: reacts.map((x) => ({ emoji: x.emoji, role: x.reactor_kind, displayName: whoOf(x.reactor_kind, x.reactor_id) })) } : {}),
      },
      ...(trainerView ? {
        authorPubgName: r.author_role === "trainer" ? null : people[r.student_id]?.pubg_name || null,
        studentDisplayName: people[r.student_id]?.name || "수강생",       // 그 복기의 수강생 — 예약(bookings[].studentDisplayName)과 맞춰 볼 때 쓴다
        studentPubgName: people[r.student_id]?.pubg_name || null,
        canReply: !!acc?.reply, isRecipient: !!acc?.recipient, replyDueAt: null,
      } : {}),
    };
  }

  // ── 앵커(v2.7 §3.1 · 트리거 trg_lr_anchor 와 같은 판정을 앞에서 한다) ──
  async function resolveAnchor(sub, b) {
    const kind = b.anchorKind;
    if (!ANCHOR_KINDS.includes(kind)) return { error: [400, "invalid_body"] };
    const has = (v) => v !== undefined && v !== null;
    if (kind === "lesson") {
      if (has(b.courseId) || has(b.courseSessionId)) return { error: [400, "invalid_body"] };
      const sid = readOpaqueId("session", b.sessionId);
      if (!sid) return { error: [400, "invalid_body"] };
      const row = (await sbSelect("lesson_sessions", `select=id,student_id&id=eq.${sid}&limit=1`))[0];
      if (!row) return { error: [400, "invalid_body"] };
      if (Number(row.student_id) !== Number(sub)) return { error: [400, "anchor_student_mismatch"] };
      return { value: { anchor_kind: "lesson", lesson_session_id: sid, course_session_id: null, course_id: null } };
    }
    if (kind === "course") {
      if (has(b.sessionId)) return { error: [400, "invalid_body"] };
      const cid = readOpaqueId("course", b.courseId), csid = readOpaqueId("csession", b.courseSessionId);
      if (!cid || !csid) return { error: [400, "invalid_body"] };
      const c = (await sbSelect("courses", `select=id,student_id&id=eq.${cid}&limit=1`))[0];
      if (!c) return { error: [400, "invalid_body"] };
      if (Number(c.student_id) !== Number(sub)) return { error: [400, "anchor_student_mismatch"] };
      // 취소된 출석(§59d 회차 정정)은 그 수업에 없던 것이다 — 복기를 걸 수 없다
      const att = await sbSelect("course_attendance", `select=course_id&course_id=eq.${cid}&session_id=eq.${csid}&status=neq.cancelled&limit=1`);
      if (!att.length) return { error: [400, "anchor_student_mismatch"] };
      return { value: { anchor_kind: "course", lesson_session_id: null, course_session_id: csid, course_id: cid } };
    }
    if (has(b.sessionId) || has(b.courseId) || has(b.courseSessionId)) return { error: [400, "invalid_body"] };
    return { value: { anchor_kind: kind, lesson_session_id: null, course_session_id: null, course_id: null } };
  }
  // 수업 연결이 있으면 수강생 1명 × 수업 1회 = 1건(uq_lr_student_lesson · uq_lr_student_course)
  async function existingFor(sub, a) {
    if (a.anchor_kind === "lesson")
      return (await sbSelect("lesson_reviews",
        `select=${REVIEW_COLS}&student_id=eq.${sub}&author_role=eq.student&lesson_session_id=eq.${a.lesson_session_id}&limit=1`))[0] || null;
    if (a.anchor_kind === "course")
      return (await sbSelect("lesson_reviews",
        `select=${REVIEW_COLS}&student_id=eq.${sub}&author_role=eq.student&course_session_id=eq.${a.course_session_id}&course_id=eq.${a.course_id}&limit=1`))[0] || null;
    return null;
  }

  // 원장(직강 복기를 받는 사람) = staff role owner · active · 가장 작은 id — 보내기 · DB 함수(§61 relink_review_anchor)와 같은 규칙
  async function ownerStaffId() {
    return (await sbSelect("staff", "select=id&role=eq.owner&active=eq.true&order=id.asc&limit=1"))[0]?.id ?? null;
  }

  // 복기를 받는 사람 — 새로 받지 않는 트레이너(closed-trainers · §9.90.6) 몫은 원장이 받는다. 원장을 못 찾으면 null
  const reviewTo = async (staffId) => (isClosedId(staffId) ? ownerStaffId() : staffId);

  // 받는 사람 후보(§4) = 담당(active) ∪ 최근 90일 수업 트레이너(active) ∪ 원장(최근 90일 직강 출석 · 또는 수업 없이 진행 중인 강의만)
  //   기본 = 가장 최근 수업(레슨 · 직강 회차)의 트레이너 → 수업이 없고 진행 중인 강의만 있으면 원장 → 담당.
  //   직강 회차는 원장이 받으니 원장의 「마지막 수업」으로 센다. 판수 조정 · 봇 정정 행은 수업이 아니다(isLessonRow).
  //   (2026-10-01 어플 전달 「연결 없음이면 최근 수업한 트레이너 · 직강만 들으면 원장」 — 복기 #19 가 레슨 트레이너에게 간 일)
  async function recipientCandidates(sub) {
    const since = kstDate(Date.now() - RECIPIENT_WINDOW_DAYS * 86400_000);
    const [stu, sess, attended, activeCourse, owner] = await Promise.all([
      sbSelect("students", `select=trainer_id&id=eq.${sub}&limit=1`),
      sbSelect("lesson_sessions", `select=id,trainer_id,played_at,games,created_by,memo&student_id=eq.${sub}&played_at=gte.${since}&trainer_id=not.is.null&order=played_at.desc`),
      courseProgress.loadAttendedSessions(sbSelect, sub),
      sbSelect("courses", `select=id&student_id=eq.${sub}&status=eq.active&limit=1`).catch(() => []),
      ownerStaffId().catch(() => null),
    ]);
    const assigned = stu[0]?.trainer_id ?? null;
    const last = new Map();
    for (const s of lessonRowsOf(sess)) if (!last.has(s.trainer_id)) last.set(s.trainer_id, String(s.played_at).slice(0, 10));
    const lastCourse = attended.find((c) => String(c.heldOn) >= since)?.heldOn ?? null;           // 최근부터 정렬돼 있다
    if (owner && lastCourse && !(String(last.get(owner) || "") >= String(lastCourse))) last.set(owner, String(lastCourse).slice(0, 10));
    const courseOnly = !!owner && last.size === 0 && activeCourse.length > 0;                      // 직강만 듣는다(수업 기록 없음)
    const known = [...new Set([...(assigned ? [assigned] : []), ...last.keys(), ...(courseOnly ? [owner] : [])])];
    if (!known.length) return { list: [], defaultId: null };
    // 새로 받지 않는 트레이너(§9.90.6)는 목록에서 빼고 그 자리에 원장을 넣는다 — 그 사람이 기본이었으면 원장이 기본이다
    const closed = known.some(isClosedId);
    const ids = closed && owner ? [...new Set([...known, owner])] : known;
    const staff = await sbSelect("staff", `select=id,name,active&id=in.(${ids.join(",")})`);
    const active = new Map(staff.filter((s) => s.active !== false).map((s) => [s.id, s.name]));
    const all = ids.filter((id) => active.has(id))
      .map((id) => ({ id, name: active.get(id), lastLessonOn: last.get(id) || null }))
      .sort((a, b) => String(b.lastLessonOn || "").localeCompare(String(a.lastLessonOn || "")));
    const list = all.filter((c) => !isClosedId(c.id));
    const first = all.find((c) => c.lastLessonOn)?.id
      ?? (courseOnly && active.has(owner) ? owner : active.has(assigned) ? assigned : null);
    const defaultId = isClosedId(first) || (first == null && closed) ? (active.has(owner) ? owner : null) : first;
    return { list, defaultId };
  }

  // 마지막으로 보낸 내 복기의 공개 범위(v2.7 34 · 계약 보강 B 2026-09-26) — 보내기에서 범위를 생략했을 때 서버가 쓰는 값과
  // GET /reviews/recipients 의 defaultVisibility 가 늘 같도록 한 곳에 둔다(두 곳이 따로 세면 확인창 기본값과 실제 저장값이 어긋난다).
  //   = 내가 쓴(author_role student) 보낸 복기 중 published_at 최신 1건 · 숨긴 복기도 센다(보낸 사실은 남는다) ·
  //     엑셀 출처(보낼 때 private 강제)도 센다 · 트레이너가 쓴 이관 복기는 세지 않는다 · 설정할 수 없는 값(group)은 private ·
  //     보낸 적이 없으면 null(= 첫 보내기는 범위를 꼭 골라야 한다 · 생략하면 400 visibility_required)
  async function lastPublishedVisibility(sub, excludeId = null) {
    const rows = await sbSelect("lesson_reviews",
      `select=visibility&student_id=eq.${sub}&author_role=eq.student&status=eq.published`
      + (excludeId ? `&id=neq.${excludeId}` : "") + "&order=published_at.desc&limit=1");
    if (!rows.length) return null;
    return VIS_SETTABLE.includes(rows[0].visibility) ? rows[0].visibility : "private";
  }

  // 트리거·RPC·유니크 오류 → 계약 코드(없으면 null = 503)
  function mapDbError(e) {
    const { code, message } = pgErr(e);
    if (code === "23505") return [409, "anchor_taken"];
    if (message.includes("anchor_student_mismatch")) return [400, "anchor_student_mismatch"];
    if (message.includes("anchor_not_found")) return [400, "invalid_body"];
    if (message.includes("tag_unknown") || message.includes("tag_duplicate")) return [400, "tag_unknown"];
    if (message.includes("order_ids_mismatch")) return [400, "order_ids_mismatch"];
    if (code === "23514") return [400, "invalid_body"];
    return null;
  }
  const failDb = (res, e) => { const m = mapDbError(e); if (!m) throw e; return fail(res, m[0], m[1]); };

  // ════════════════ 라우트 ════════════════
  // ⚠️ 등록 순서: 고정 경로(/reviews/recipients · /reviews/visibility)를 /reviews/:id 보다 먼저.

  // GET /reviews?days=90 — 내 복기(숨김 제외 · 최근 갱신순 · 최대 200)
  app.get(`${P}/reviews`, readLimit, requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    if (!sub) return send(res, { reviews: [] });
    const d = Number(req.query.days);
    const days = Number.isInteger(d) && d >= 1 && d <= 365 ? d : 90;
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    // 디스코드에서 옮겨온 복기(§57)는 창과 상관없이 늘 싣는다 — 예전 기록이 앱에 다 있어야 한다(어플 9/30).
    //   수정 시각 = 원래 글 시각이라 90일 창으로는 4~6월 글이 빠진다.
    const rows = await sbSelect("lesson_reviews",
      `select=${REVIEW_COLS}&student_id=eq.${sub}&hidden_at=is.null`
      + `&or=${encodeURIComponent(`(updated_at.gte."${since}",source.eq.discord)`)}`
      + `&order=updated_at.desc&limit=${LIMITS.list}`);
    send(res, { reviews: await summaries(sub, rows) });
  }));

  // GET /reviews/recipients — 자유 기록 보내기용 후보 + 보내기 확인창의 기본 범위
  app.get(`${P}/reviews/recipients`, readLimit, requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    if (!sub) return send(res, { recipients: [], defaultStaffId: null, defaultVisibility: null });
    const [c, defaultVisibility] = await Promise.all([recipientCandidates(sub), lastPublishedVisibility(sub)]);
    send(res, {
      recipients: c.list.map((x) => ({
        staffId: opaqueId("staff", x.id), displayName: x.name, isPrimary: x.id === c.defaultId, lastLessonOn: x.lastLessonOn,
      })),
      defaultStaffId: c.defaultId ? opaqueId("staff", c.defaultId) : null,
      defaultVisibility,                  // private · students · null(보낸 적 없음) — 보내기에서 범위를 생략하면 이 값이 쓰인다
    });
  }));

  // PUT /reviews/visibility — 일괄 범위 변경(본인 복기만 · 남의 것·숨김·잘못된 id 는 skipped)
  app.put(`${P}/reviews/visibility`, writeLimit, bodyOnly(["ids", "visibility"]), requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const { ids, visibility } = req.body || {};
    if (!VIS_SETTABLE.includes(visibility)) return fail(res, 400, "visibility_invalid");
    if (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.bulk || ids.some((x) => typeof x !== "string"))
      return fail(res, 400, "invalid_body");
    const decoded = ids.map((s) => ({ s, id: readOpaqueId("review", s) }));
    const valid = decoded.filter((x) => x.id);
    const rows = valid.length
      ? await sbSelect("lesson_reviews", `select=id,student_id,hidden_at,visibility,public_at&id=in.(${inList(valid.map((x) => x.id))})`)
      : [];
    const mine = new Map(rows.filter((r) => isOwn(sub, r) && !r.hidden_at).map((r) => [r.id, r]));
    const at = nowIso();
    // 같은 값이어도 공개 대기(§57)가 걸린 복기는 고른 것으로 남긴다(visibilityPatch) — patch 모양은 전부 같다
    const change = [...mine.values()].filter((r) => visibilityPatch(r, visibility, at)).map((r) => r.id);
    if (change.length)
      await sbPatch("lesson_reviews", `id=in.(${change.join(",")})&student_id=eq.${sub}&hidden_at=is.null`,
        { visibility, visibility_changed_at: at, public_at: null });
    send(res, { updated: change.length, skipped: decoded.filter((x) => !x.id || !mine.has(x.id)).map((x) => x.s) });
  }));

  // POST /reviews — 초안 만들기(수업 연결이 있고 이미 1건이면 그 복기 + existing:true)
  app.post(`${P}/reviews`, writeLimit, bodyOnly(["anchorKind", "sessionId", "courseId", "courseSessionId", "source"]),
    requireStudent, needReady, wrap(async (req, res) => {
      const sub = req.portal.sub;
      const b = req.body || {};
      const source = b.source === undefined ? "app" : b.source;
      if (!SOURCES_BY_STUDENT.includes(source)) return fail(res, 400, "invalid_body");
      const a = await resolveAnchor(sub, b);
      if (a.error) return fail(res, a.error[0], a.error[1]);
      const ex = await existingFor(sub, a.value);
      if (ex) {
        if (ex.hidden_at) return fail(res, 409, "anchor_taken");              // 숨긴 복기가 그 수업을 잡고 있다(되살리기는 오너 SQL)
        return send(res, { review: await detail(sub, ex), existing: true });
      }
      let row;
      try {
        row = await sbInsert("lesson_reviews", { student_id: sub, ...a.value, author_role: "student", source, status: "draft" });
      } catch (e) {
        if (pgErr(e).code === "23505") {                                         // 동시 생성 — 먼저 생긴 행을 돌려준다
          const ex2 = await existingFor(sub, a.value);
          if (ex2 && !ex2.hidden_at) return send(res, { review: await detail(sub, ex2), existing: true });
          return fail(res, 409, "anchor_taken");
        }
        return failDb(res, e);
      }
      console.log(`[review] create #${row.id} anchor=${row.anchor_kind} source=${row.source}`);
      send(res, { review: await detail(sub, row), existing: false });
    }));

  // GET /reviews/:id — 상세(본인 · 공유 열람자) · 본인이면 읽음 기록
  // ── 변경 커서(계약 §9.46.5 · 디코 ↔ 앱 실시간) — since 뒤에 바뀐 복기 id 만(본문 없음) ─────────────
  //   바뀜 = 복기 updated_at · 그 복기의 답 updated_at · 사진 created_at. 응답 now 를 다음 since 로 쓴다(서버가 2초 겹쳐 읽는다).
  const CHANGES_MAX = 100, CHANGES_OVERLAP_MS = 2000, CHANGES_WINDOW_MS = 7 * 86400_000;
  const CHANGE_COLS = "id,student_id,author_role,author_staff_id,recipient_trainer_id,status,visibility,hidden_at,updated_at";
  function parseSince(q) {
    const raw = q && q.since;
    if (typeof raw !== "string" || raw.length > 40) return null;
    const t = Date.parse(raw);
    if (!Number.isFinite(t) || Date.now() - t > CHANGES_WINDOW_MS || t > Date.now() + 60_000) return null;
    return new Date(t - CHANGES_OVERLAP_MS).toISOString();
  }
  // scopeOr = PostgREST or 조각들(빈 배열 = 전부) · view(r) → null(안 보임) | { gone }
  async function changesFor(since, scopeOr, view) {
    const nowAt = nowIso();
    const s = encodeURIComponent(since);
    const or = scopeOr.length ? `&or=${encodeURIComponent(`(${scopeOr.join(",")})`)}` : "";
    const [a, fb, im] = await Promise.all([
      sbSelect("lesson_reviews", `select=${CHANGE_COLS}&updated_at=gt.${s}${or}&order=updated_at.asc&limit=${CHANGES_MAX + 1}`),
      sbSelect("review_feedback", `select=review_id,updated_at&updated_at=gt.${s}&order=updated_at.asc&limit=${CHANGES_MAX + 1}`),
      sbSelect("review_images", `select=review_id,created_at&created_at=gt.${s}&${LIVE_IMAGE}&order=created_at.asc&limit=${CHANGES_MAX + 1}`),
    ]);
    const touched = new Map();
    const touch = (id, at) => { const k = Number(id); if (!touched.has(k) || at > touched.get(k)) touched.set(k, at); };
    for (const f of fb) touch(f.review_id, f.updated_at);
    for (const i of im) touch(i.review_id, i.created_at);
    const have = new Set(a.map((r) => Number(r.id)));
    const extra = [...touched.keys()].filter((id) => !have.has(id)).slice(0, CHANGES_MAX + 1);
    const b = extra.length ? await sbSelect("lesson_reviews", `select=${CHANGE_COLS}&id=in.(${extra.join(",")})`) : [];
    const out = [];
    for (const r of [...a, ...b]) {
      const v = await view(r);
      if (!v) continue;
      const t = touched.get(Number(r.id));
      out.push({ id: opaqueId("review", r.id), updatedAt: t && t > r.updated_at ? t : r.updated_at, gone: !!v.gone });
    }
    out.sort((x, y) => (x.updatedAt < y.updatedAt ? -1 : 1));
    const more = a.length > CHANGES_MAX || fb.length > CHANGES_MAX || im.length > CHANGES_MAX || out.length > CHANGES_MAX;
    return { now: nowAt, changes: out.slice(0, CHANGES_MAX), more };
  }
  app.get(`${P}/reviews/changes`, readLimit, requireStudent, needReady, wrap(async (req, res) => {
    const since = parseSince(req.query);
    if (!since) return fail(res, 400, "invalid_since");
    if (!req.portal.sub) return send(res, { now: new Date().toISOString(), changes: [], more: false });
    const sub = Number(req.portal.sub);
    const share = await inShareScope(sub);
    const scope = [`student_id.eq.${sub}`, ...(share ? ["and(status.eq.published,visibility.eq.students)"] : [])];
    send(res, await changesFor(since, scope, (r) => {
      if (isOwn(sub, r)) return { gone: !!r.hidden_at };
      if (!share || r.status !== "published") return null;
      if (r.visibility !== "students") return null;
      return { gone: !!r.hidden_at };
    }));
  }));


  app.get(`${P}/reviews/:id`, readLimit, requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    if (!sub) return NOT_FOUND(res);
    const r = await loadReview(readOpaqueId("review", req.params.id));
    if (!(await canRead(sub, r))) return NOT_FOUND(res);
    const out = await detail(sub, r);
    if (isOwn(sub, r)) {
      try { await sbUpsert("review_reads", { review_id: r.id, reader_kind: "student", reader_id: sub, read_at: nowIso() }, "review_id,reader_kind,reader_id"); }
      catch (e) { console.error("review_read_upsert", pgErr(e).code || e?.status); }
    }
    send(res, { review: out });
  }));

  // 연결 바꾸기 함수(§61 relink_review_anchor · §44 와 같은 코드 + forbidden)의 오류 → 계약 코드.
  //   없는 코드는 503(함수가 계약 밖 값을 돌려줬다) · forbidden 은 서버 키로 부르는 한 생기지 않는다(생기면 503).
  const RELINK_ERR = {
    review_not_found: [404, "review_not_found"], not_published: [409, "review_not_draft"], not_lesson: [409, "review_not_draft"],
    anchor_not_found: [400, "invalid_body"], anchor_student_mismatch: [400, "anchor_student_mismatch"],
    anchor_taken: [409, "anchor_taken"], invalid_body: [400, "invalid_body"],
  };
  // 답이 달린 복기의 연결 수업이 바뀜 → 답한 트레이너마다 DM 한 통(베스트에포트 · 실패해도 변경은 그대로 · 로그는 건수만)
  async function notifyRelink(studentId, out) {
    const ids = [...new Set((out.feedback_trainer_ids || []).map(Number).filter(Boolean))];
    if (!discordDM || !ids.length) return;
    const newRid = Number(out.to_trainer_id) || null;
    const changed = newRid !== null && Number(out.from_trainer_id) !== newRid;
    const [staff, stu] = await Promise.all([
      sbSelect("staff", `select=id,name,discord_id&id=in.(${inList([...ids, newRid])})`),
      sbSelect("students", `select=name&id=eq.${studentId}&limit=1`),
    ]);
    const byId = new Map(staff.map((s) => [Number(s.id), s]));
    let sent = 0;
    const told = new Set(), newTo = noticeTo(byId.get(newRid));
    for (const id of ids) {
      const to = noticeTo(byId.get(id));                                         // 받는 사람(§9.90.6) · 같은 사람에게 모이면 한 통만
      if (!to || told.has(to)) continue;
      told.add(to);
      const msg = relinkDmText({
        studentName: stu[0]?.name, fromKind: out.from_kind, fromPlayedAt: out.from_played_at,
        toKind: out.to_kind, toPlayedAt: out.to_played_at,
        newRecipientName: changed && id !== newRid && to !== newTo ? byId.get(newRid)?.name || null : null,
      });
      if (await discordDM(to, msg)) sent++;
    }
    console.log(`[review] relink_dm sent=${sent}/${ids.length}`);
  }

  // PUT /reviews/:id — 제목 · 본문 · 파일명 · 앵커(draft · 연결 끊김 · 보낸 복기는 내 수업 · 내 직강 회차로)
  app.put(`${P}/reviews/:id`, writeLimit,
    bodyOnly(["title", "body", "srcFileName", "anchorKind", "sessionId", "courseId", "courseSessionId"]),
    requireStudent, needReady, wrap(async (req, res) => {
      const sub = req.portal.sub;
      const r = await editableReview(sub, readOpaqueId("review", req.params.id));
      if (!r) return NOT_FOUND(res);
      const b = req.body || {};
      const patch = {};
      for (const [key, col, max] of [["title", "title", LIMITS.title], ["body", "body", LIMITS.body], ["srcFileName", "src_file_name", LIMITS.srcFileName]]) {
        if (b[key] === undefined) continue;
        if (b[key] !== null && typeof b[key] !== "string") return fail(res, 400, "invalid_body");
        if (typeof b[key] === "string" && b[key].length > max) return fail(res, 400, "review_too_long");
        patch[col] = b[key];
      }
      let relink = null;                                                         // 보낸 복기 → 내 수업 · 내 직강 회차(§44 · §61)
      if (b.anchorKind !== undefined) {
        if (!anchorChangeAllowed(r, b.anchorKind)) return fail(res, 409, "review_not_draft");
        const a = await resolveAnchor(sub, b);
        if (a.error) return fail(res, a.error[0], a.error[1]);
        if (r.status === "published" && a.value.anchor_kind === "pending") return fail(res, 400, "anchor_required");
        const ex = await existingFor(sub, a.value);
        if (ex && ex.id !== r.id) return fail(res, 409, "anchor_taken");
        if (r.status === "published" && (a.value.anchor_kind === "lesson" || a.value.anchor_kind === "course")) relink = a.value;
        else Object.assign(patch, a.value);
      } else if (b.sessionId !== undefined || b.courseId !== undefined || b.courseSessionId !== undefined) {
        return fail(res, 400, "invalid_body");                                  // 앵커 id 는 anchorKind 와 같이만
      }
      // 보낸 복기의 연결은 DB 함수 한 번으로 바꾼다 — 연결 · 받는 사람(수업 = 그 수업 트레이너 · 직강 회차 = 원장) · 변경 기록이
      // 같이 되거나 같이 안 된다(§61 · §44 와 같은 규칙에 연결 없음 · 직강을 더했다). 같은 대상이면 아무것도 안 한다(unchanged).
      // 제목·본문 같은 나머지 칸은 그 뒤에 따로 고친다.
      let moved = null;
      if (relink) {
        const out = await sbRpc("relink_review_anchor", {
          p_review_id: r.id, p_student_id: sub, p_kind: relink.anchor_kind, p_session_id: relink.lesson_session_id,
          p_course_id: relink.course_id, p_course_session_id: relink.course_session_id, p_changed_by: "student" });
        if (out?.error) { const m = RELINK_ERR[out.error] || [503, "portal_unavailable"]; return fail(res, m[0], m[1]); }
        if (out?.relinked) moved = out;
        // 함수는 그 수업의 트레이너를 받는 사람으로 적는다 — 새로 받지 않는 트레이너면 원장으로 바꾼다(§9.90.6). 못 바꿔도 연결은 바뀐 대로 둔다
        if (moved && isClosedId(moved.to_trainer_id)) {
          try {
            const owner = await ownerStaffId();
            if (owner && (await sbPatch("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}`, { recipient_trainer_id: owner })).length) moved = { ...moved, to_trainer_id: owner };
          } catch (e) { console.error("review_relink_recipient", pgErr(e).code || e?.status); }
        }
      }
      let row = r;
      if (Object.keys(patch).length) {
        patch.updated_at = nowIso();
        try { row = (await sbPatch("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}`, patch))[0] || r; }
        catch (e) { return failDb(res, e); }
      } else if (moved) row = (await loadReview(r.id)) || r;
      if (moved) {
        const n = (moved.feedback_trainer_ids || []).length;
        console.log(`[review] relink #${r.id} ${moved.from_kind}>${moved.to_kind} feedback_trainers=${n} recipient_changed=${Number(moved.from_trainer_id) !== Number(moved.to_trainer_id)}`);
        if (n) notifyRelink(sub, moved).catch((e) => console.error("review_relink_dm", e?.message));
      }
      send(res, { review: (await summaries(sub, [row]))[0] });
    }));

  // DELETE /reviews/:id — draft = 실제 삭제(Storage 먼저) · published = 숨김(되살리기·완전 삭제는 오너 SQL)
  app.delete(`${P}/reviews/:id`, writeLimit, requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const r = await editableReview(sub, readOpaqueId("review", req.params.id));
    if (!r) return NOT_FOUND(res);
    if (r.status === "draft") {
      const imgs = await sbSelect("review_images", `select=original_path,display_path,thumb_path&review_id=eq.${r.id}`);
      await removeImageFiles(imgs);
      await sbDelete("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}&status=eq.draft`);
      console.log(`[review] delete #${r.id} (draft · images ${imgs.length})`);
    } else {
      await sbPatch("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}&hidden_at=is.null`, { hidden_at: nowIso() });
      console.log(`[review] hide #${r.id}`);
    }
    res.status(204).end();
  }));

  // POST /reviews/:id/publish — 보내기(+공개 범위) · 이미 보냈으면 현재 상태(멱등)
  app.post(`${P}/reviews/:id/publish`, publishLimit, bodyOnly(["recipientTrainerId", "visibility"]),
    requireStudent, needReady, wrap(async (req, res) => {
      const sub = req.portal.sub;
      const r = await editableReview(sub, readOpaqueId("review", req.params.id));
      if (!r) return NOT_FOUND(res);
      const b = req.body || {};
      if (r.status === "published") {
        const n = await staffNameMap([r.recipient_trainer_id]);
        return send(res, { published: true, recipientDisplayName: n[r.recipient_trainer_id] || null, visibility: r.visibility });
      }
      if (r.anchor_kind === "pending") return fail(res, 400, "anchor_required");
      // 공개 범위 — 요청값 → 없으면 그 수강생의 마지막 보낸 복기 값 → 그것도 없으면(첫 보내기) 400 visibility_required
      let vis;
      if (b.visibility !== undefined) {
        if (!VIS_SETTABLE.includes(b.visibility)) return fail(res, 400, "visibility_invalid");
        vis = b.visibility;
      }
      if (r.source !== "app") vis = "private";                                   // 이관분(엑셀 등)은 private 로 시작(요청값 무시 · §8)
      if (!vis) {
        vis = await lastPublishedVisibility(sub, r.id);                        // = GET /reviews/recipients 의 defaultVisibility
        if (!vis) return fail(res, 400, "visibility_required");
      }
      // 받는 트레이너 — 수업 = 그 수업 트레이너 · 강의 = 오너 · 자유 기록(또는 연결 끊김) = 요청값(후보 안)
      let recipient = null;
      if (r.anchor_kind === "lesson" && r.lesson_session_id) {
        recipient = await reviewTo((await sbSelect("lesson_sessions", `select=trainer_id&id=eq.${r.lesson_session_id}&limit=1`))[0]?.trainer_id ?? null);
      } else if (r.anchor_kind === "course" && r.course_id) {
        recipient = await ownerStaffId();
      } else {
        if (b.recipientTrainerId === undefined || b.recipientTrainerId === null) return fail(res, 400, "recipient_required");
        const tid = await reviewTo(readOpaqueId("staff", b.recipientTrainerId));   // 미리 받아 둔 옛 목록에서 고른 값도 원장으로
        const c = await recipientCandidates(sub);
        if (!c.list.length) return fail(res, 400, "recipient_required");
        if (!tid || !c.list.some((x) => x.id === tid)) return fail(res, 400, "recipient_invalid");
        recipient = tid;
      }
      if (!recipient) return fail(res, 400, "recipient_required");
      const now = nowIso();
      const patch = { status: "published", published_at: now, updated_at: now, recipient_trainer_id: recipient, visibility: vis };
      if (vis !== r.visibility) patch.visibility_changed_at = now;
      let rows;
      try { rows = await sbPatch("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}&status=eq.draft`, patch); }
      catch (e) { return failDb(res, e); }
      if (!rows.length) return NOT_FOUND(res);                                   // 그 사이 삭제·숨김
      const n = await staffNameMap([recipient]);
      console.log(`[review] publish #${r.id} anchor=${r.anchor_kind} visibility=${vis}`);
      emitPublished(r, sub, recipient, vis).catch((e) => console.error("yubiseo_bridge_review", e?.message));
      send(res, { published: true, recipientDisplayName: n[recipient] || null, visibility: vis });
    }));

  // PUT /reviews/:id/visibility — 단건 범위 변경(보낸 뒤에도 · 트레이너가 쓴 이관 복기도 본인이 바꾼다)
  app.put(`${P}/reviews/:id/visibility`, writeLimit, bodyOnly(["visibility"]), requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const v = req.body?.visibility;
    if (!VIS_SETTABLE.includes(v)) return fail(res, 400, "visibility_invalid");
    const r = await loadReview(readOpaqueId("review", req.params.id));
    if (!r || !isOwn(sub, r) || r.hidden_at) return NOT_FOUND(res);
    const now = nowIso();
    const patch = visibilityPatch(r, v, now);                  // 공개 대기(§57) 중이면 같은 값이어도 고른 것으로 남긴다
    if (!patch) return send(res, { visibility: v, visibilityChangedAt: r.visibility_changed_at ?? null, publicAt: null });
    const rows = await sbPatch("lesson_reviews", `id=eq.${r.id}&student_id=eq.${sub}&hidden_at=is.null`, patch);
    if (!rows.length) return NOT_FOUND(res);
    send(res, { visibility: v, visibilityChangedAt: now, publicAt: null });
  }));

  // POST /reviews/:id/read — 읽음(본인 복기만 기록 · 공유 열람은 기록하지 않는다)
  app.post(`${P}/reviews/:id/read`, writeLimit, bodyOnly([]), requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const r = await loadReview(readOpaqueId("review", req.params.id));
    if (!(await canRead(sub, r))) return NOT_FOUND(res);
    if (isOwn(sub, r))
      await sbUpsert("review_reads", { review_id: r.id, reader_kind: "student", reader_id: sub, read_at: nowIso() }, "review_id,reader_kind,reader_id");
    res.status(204).end();
  }));

  // 반응 토글(복기 단위 · 사람당 이모지별 1개 · 멱등) — 수강생·트레이너 공통 · 요약은 누른 사람 기준
  async function toggleReaction(r, viewer, emoji, on) {
    if (on)
      await sbUpsert("review_reactions", { review_id: r.id, phase_id: null, reactor_kind: viewer.kind, reactor_id: viewer.id, emoji },
        "review_id,reactor_kind,reactor_id,emoji");
    else
      await sbDelete("review_reactions",
        `review_id=eq.${r.id}&reactor_kind=eq.${viewer.kind}&reactor_id=eq.${viewer.id}&emoji=eq.${encodeURIComponent(emoji)}`);
    const rows = await sbSelect("review_reactions", `select=reactor_kind,reactor_id,emoji&review_id=eq.${r.id}`);
    const s = reactionSummary(rows, viewer.kind, viewer.id);
    return { reactionCounts: s.counts, myReactions: s.mine };
  }
  // 볼 수 있는 published 복기에만(내 복기에도 가능)
  const react = (on) => wrap(async (req, res) => {
    const sub = req.portal.sub;
    const emoji = String(req.params.emoji || "");
    if (!REVIEW_EMOJIS.includes(emoji)) return fail(res, 400, "emoji_invalid");
    const r = await loadReview(readOpaqueId("review", req.params.id));
    if (!(await canRead(sub, r)) || r.status !== "published") return NOT_FOUND(res);
    send(res, await toggleReaction(r, { kind: "student", id: sub }, emoji, on));
  });
  app.post(`${P}/reviews/:id/reactions/:emoji`, reactLimit, bodyOnly([]), requireStudent, needReady, react(true));
  app.delete(`${P}/reviews/:id/reactions/:emoji`, reactLimit, requireStudent, needReady, react(false));

  // ── 판 ──
  async function nextOrd(table, parentCol, parentId) {
    const top = (await sbSelect(table, `select=ord&${parentCol}=eq.${parentId}&order=ord.desc&limit=1`))[0];
    return (top?.ord || 0) + 1;
  }
  // ord 는 형제 중 최대+1 · 동시 추가로 유니크(deferred)가 겹치면 한 번 더 잡는다
  async function insertWithOrd(table, parentCol, parentId, row) {
    for (let attempt = 0; ; attempt++) {
      const ord = await nextOrd(table, parentCol, parentId);
      try { return await sbInsert(table, { ...row, [parentCol]: parentId, ord }); }
      catch (e) { if (attempt === 0 && pgErr(e).code === "23505") continue; throw e; }
    }
  }
  const decodeOrder = (kind, arr) => {
    if (!Array.isArray(arr) || !arr.length || arr.length > 200 || arr.some((x) => typeof x !== "string")) return null;
    const ids = arr.map((s) => readOpaqueId(kind, s));
    if (ids.some((x) => !x) || new Set(ids).size !== ids.length) return null;
    return ids;
  };

  app.post(`${P}/reviews/:id/games`, writeLimit, bodyOnly(["map", "seqLabel", "mapRaw"]), requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const r = await editableReview(sub, readOpaqueId("review", req.params.id));
    if (!r) return NOT_FOUND(res);
    const g = parseGameBody(req.body || {});
    if (g.error) return fail(res, 400, g.error);
    const n = await sbSelect("review_games", `select=id&review_id=eq.${r.id}`);
    if (n.length >= LIMITS.games) return fail(res, 400, "review_too_long");
    let row;
    try { row = await insertWithOrd("review_games", "review_id", r.id, g.value); }
    catch (e) { return failDb(res, e); }
    await touch(r.id);
    send(res, { game: gameOut(row, []) });
  }));

  app.put(`${P}/games/:id`, writeLimit, bodyOnly(["map", "seqLabel", "mapRaw"]), requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editableGame(req.portal.sub, readOpaqueId("rgame", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const g = parseGameBody(req.body || {});
    if (g.error) return fail(res, 400, g.error);
    let row = ctx.g;
    if (Object.keys(g.value).length) {
      try { row = (await sbPatch("review_games", `id=eq.${ctx.g.id}`, g.value))[0] || ctx.g; }
      catch (e) { return failDb(res, e); }
      await touch(ctx.r.id);
    }
    send(res, { game: gameOut(row) });
  }));

  app.delete(`${P}/games/:id`, writeLimit, requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editableGame(req.portal.sub, readOpaqueId("rgame", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const ph = await sbSelect("review_phases", `select=id&game_id=eq.${ctx.g.id}`);
    if (ph.length) {
      const imgs = await sbSelect("review_images", `select=original_path,display_path,thumb_path&phase_id=in.(${inList(ph.map((p) => p.id))})`);
      await removeImageFiles(imgs);
    }
    await sbDelete("review_games", `id=eq.${ctx.g.id}`);
    await touch(ctx.r.id);
    res.status(204).end();
  }));

  app.put(`${P}/reviews/:id/games/order`, writeLimit, bodyOnly(["ord"]), requireStudent, needReady, wrap(async (req, res) => {
    const r = await editableReview(req.portal.sub, readOpaqueId("review", req.params.id));
    if (!r) return NOT_FOUND(res);
    const ids = decodeOrder("rgame", req.body?.ord);
    if (!ids) return fail(res, 400, "order_ids_mismatch");
    try { await sbRpc("review_set_order", { p_kind: "game", p_parent_id: r.id, p_ids: ids }); }
    catch (e) { return failDb(res, e); }
    await touch(r.id);
    res.status(204).end();
  }));

  // ── 페이즈(통째 · 부분 갱신 허용) ──
  const PHASE_KEYS = ["phaseFrom", "phaseTo", "phaseToEnd", "headerRaw", "lines", "tags"];
  app.post(`${P}/games/:id/phases`, writeLimit, bodyOnly(PHASE_KEYS), requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editableGame(req.portal.sub, readOpaqueId("rgame", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const pb = parsePhaseBody(req.body || {}, { importKinds: ctx.r.source !== "app" });
    if (pb.error) return fail(res, 400, pb.error);
    const v = { phase_from: 1, phase_to: null, phase_to_end: false, header_raw: null, lines: [], tags: [], ...pb.value };
    if (!checkPhaseRange(v.phase_from, v.phase_to)) return fail(res, 400, "invalid_body");
    const n = await sbSelect("review_phases", `select=id&game_id=eq.${ctx.g.id}`);
    if (n.length >= LIMITS.phases) return fail(res, 400, "review_too_long");
    let row;
    try { row = await insertWithOrd("review_phases", "game_id", ctx.g.id, v); }
    catch (e) { return failDb(res, e); }
    await touch(ctx.r.id);
    send(res, { phase: phaseOut(row, []) });
  }));

  app.put(`${P}/phases/:id`, writeLimit, bodyOnly(PHASE_KEYS), requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editablePhase(req.portal.sub, readOpaqueId("rphase", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const pb = parsePhaseBody(req.body || {}, { importKinds: ctx.r.source !== "app" });
    if (pb.error) return fail(res, 400, pb.error);
    const merged = { ...ctx.p, ...pb.value };
    if (!checkPhaseRange(merged.phase_from, merged.phase_to)) return fail(res, 400, "invalid_body");
    let row = ctx.p;
    if (Object.keys(pb.value).length) {
      try { row = (await sbPatch("review_phases", `id=eq.${ctx.p.id}`, pb.value))[0] || ctx.p; }
      catch (e) { return failDb(res, e); }
      await touch(ctx.r.id);
    }
    send(res, { phase: phaseOut(row) });
  }));

  app.delete(`${P}/phases/:id`, writeLimit, requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editablePhase(req.portal.sub, readOpaqueId("rphase", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const imgs = await sbSelect("review_images", `select=original_path,display_path,thumb_path&phase_id=eq.${ctx.p.id}`);
    await removeImageFiles(imgs);
    await sbDelete("review_phases", `id=eq.${ctx.p.id}`);
    await touch(ctx.r.id);
    res.status(204).end();
  }));

  app.put(`${P}/games/:id/phases/order`, writeLimit, bodyOnly(["ord"]), requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editableGame(req.portal.sub, readOpaqueId("rgame", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const ids = decodeOrder("rphase", req.body?.ord);
    if (!ids) return fail(res, 400, "order_ids_mismatch");
    try { await sbRpc("review_set_order", { p_kind: "phase", p_parent_id: ctx.g.id, p_ids: ids }); }
    catch (e) { return failDb(res, e); }
    await touch(ctx.r.id);
    res.status(204).end();
  }));

  // ── 사진(PR-2 · §3.2~3.6) ──
  // POST /reviews/:id/images?phaseId=&ord= — raw 바이너리 1장/요청(multipart 아님 · §5.4 ①) · 라우트 한정 8MB 파서.
  //   Content-Type 은 image/* 면 받고, 실제 형식은 매직 바이트로 정한다(png·jpeg·webp 밖 = image_type).
  //   phaseId 없으면 첨부(페이즈 밖) · ord 는 비었으면 그 자리, 차 있으면 맨 뒤.
  //   같은 자리에 같은 파일(sha256)이 이미 있으면 새로 만들지 않고 그 사진 + existing:true(응답을 못 받은 재시도).
  const rawImage = express.raw({ type: (req) => /^image\//i.test(String(req.headers["content-type"] || "")), limit: IMAGE_MAX_BYTES });
  const readImageBody = (req, res, next) => rawImage(req, res, (err) => {
    if (!err) return next();
    if (err.type === "entity.too.large") return fail(res, 413, "image_too_large");
    return fail(res, 400, "invalid_body");
  });
  async function nextImageOrd(place) {
    const top = (await sbSelect("review_images", `select=ord&${place}&order=ord.desc&limit=1`))[0];
    return (top?.ord || 0) + 1;
  }
  app.post(`${P}/reviews/:id/images`, uploadLimit, requireStudent, needReady, readImageBody, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const r = await editableReview(sub, readOpaqueId("review", req.params.id));
    if (!r) return NOT_FOUND(res);
    const q = req.query || {};
    let phaseId = null;
    if (q.phaseId !== undefined) {
      phaseId = readOpaqueId("rphase", String(q.phaseId));
      if (!phaseId) return fail(res, 400, "invalid_body");
      const ph = (await sbSelect("review_phases", `select=id,review_games!inner(review_id)&id=eq.${phaseId}&limit=1`))[0];
      if (!ph || Number(ph.review_games?.review_id) !== Number(r.id)) return NOT_FOUND(res);   // 다른 복기의 페이즈 = 없음
    }
    let wantOrd = null;
    if (q.ord !== undefined) {
      if (!/^[1-9]\d{0,2}$/.test(String(q.ord))) return fail(res, 400, "invalid_body");
      wantOrd = Number(q.ord);
    }
    // 본문 = raw 파서가 읽은 Buffer(Content-Type 이 image/* 가 아니면 파서가 건너뛰어 {} 등). 배열·문자열 모양을
    // 여기서 먼저 가른다(요청 값의 타입 혼동 방지) — 아래는 전부 Buffer 로만 쓴다.
    const body = req.body;
    if (Array.isArray(body) || typeof body !== "object" || !Buffer.isBuffer(body)) return fail(res, 400, "image_type");
    const buf = body;
    const kind = sniffImage(buf);
    if (!kind) return fail(res, 400, "image_type");
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const claimed = req.headers["x-image-sha256"];
    if (claimed !== undefined && String(claimed).trim().toLowerCase() !== sha) return fail(res, 400, "invalid_body");
    const place = `review_id=eq.${r.id}&phase_id=${phaseId ? `eq.${phaseId}` : "is.null"}`;
    const dup = (await sbSelect("review_images", `select=${IMAGE_COLS}&${place}&sha256=eq.${sha}&${LIVE_IMAGE}&order=id.asc&limit=1`))[0];
    if (dup) return send(res, { image: (await imageViews({ kind: "student", id: sub }, true, [dup])).get(dup.id), existing: true });
    // 한도(§3.6) — 페이즈 4장 · 복기 60장 · 수강생 월 200장/1GB(KST 월 · RPC review_month_usage)
    if (phaseId && (await sbSelect("review_images", `select=id&${place}&${LIVE_IMAGE}`)).length >= LIMITS.phaseImages)
      return fail(res, 400, "review_limit_images");
    if ((await sbSelect("review_images", `select=id&review_id=eq.${r.id}&${LIVE_IMAGE}`)).length >= LIMITS.reviewImages)
      return fail(res, 400, "review_limit_images");
    const use = (await sbRpc("review_month_usage", { p_student_id: sub }))[0] || {};
    if (Number(use.images || 0) + 1 > LIMITS.monthImages || Number(use.bytes || 0) + buf.length > LIMITS.monthBytes)
      return fail(res, 400, "review_limit_month");
    // 화소 — 머리만 읽는다(디코드 폭탄 차단 · 방향 반영 가로·세로). sharp 가 없으면 건너뛴다(8MB 한도만).
    let size = { width: null, height: null };
    if (sharp) {
      let meta;
      try { meta = await sharp(buf).metadata(); } catch { return fail(res, 400, "image_type"); }
      if (!meta.width || !meta.height) return fail(res, 400, "image_type");
      if (meta.width * meta.height > IMAGE_MAX_PIXELS) return fail(res, 413, "image_too_large");
      size = orientedSize(meta);
    }
    const row = await storeImage({ r, phaseId, buf, kind, sha, size, role: "student", wantOrd });
    await touch(r.id);
    console.log(`[review] image #${row.id} review #${r.id} ${kind.ext} bytes=${buf.length} deriv=${row.display_path && row.thumb_path ? "ok" : "none"}`);
    send(res, { image: (await imageViews({ kind: "student", id: sub }, true, [row])).get(Number(row.id)), existing: false });
  }));

  // 사진 한 장 저장(§3.2 2단계) — 자리 행 insert(임시 경로 pending/…) → 원본 · 파생본 올리기 → 경로 patch.
  //   실패하면 올린 파일 · 행을 지우고 던진다(라우트는 503). 업로드 라우트와 디스코드 이관(importImage · §57)이 같이 쓴다.
  async function storeImage({ r, phaseId = null, buf, kind, sha, size, role, wantOrd = null }) {
    const place = `review_id=eq.${r.id}&phase_id=${phaseId ? `eq.${phaseId}` : "is.null"}`;
    let row = null;
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      const ord = attempt === 0 && wantOrd ? wantOrd : await nextImageOrd(place);
      try {
        row = await sbInsert("review_images", {
          review_id: r.id, phase_id: phaseId, ord, original_path: `pending/${crypto.randomUUID()}`,
          uploaded_by_role: role, bytes: buf.length, width: size.width, height: size.height,
        });
      } catch (e) { if (pgErr(e).code !== "23505") throw e; }                 // 자리(ord)가 겹쳤다 → 맨 뒤로 다시
    }
    if (!row) throw new Error("image_ord_retry_exhausted");
    const imageId = Number(row.id);
    const sid = Number(r.student_id), rid = Number(r.id);                  // 경로 = DB 숫자 id 만(세션·요청 값을 직접 넣지 않는다)
    const paths = {
      orig: imagePath(sid, rid, imageId, "orig", kind.ext),
      disp: imagePath(sid, rid, imageId, "disp", "webp"),
      thumb: imagePath(sid, rid, imageId, "thumb", "webp"),
    };
    const stored = [];
    try {
      const d = await makeDerivatives(buf);
      await putObject(paths.orig, buf, kind.mime);
      stored.push(paths.orig);
      let disp = null, thumb = null;
      if (d) {
        const [a, b] = await Promise.allSettled([putObject(paths.disp, d.disp, "image/webp"), putObject(paths.thumb, d.thumb, "image/webp")]);
        if (a.status === "fulfilled") { disp = paths.disp; stored.push(disp); }
        if (b.status === "fulfilled") { thumb = paths.thumb; stored.push(thumb); }
      }
      row = (await sbPatch("review_images", `id=eq.${imageId}`, { original_path: paths.orig, display_path: disp, thumb_path: thumb, sha256: sha }))[0];
      if (!row) throw new Error("image_row_gone");
    } catch (e) {
      const rm = await removePaths(stored);
      if (!rm.ok) console.error(`[review] storage_orphan count=${rm.count} http=${rm.http}`);
      await sbDelete("review_images", `id=eq.${imageId}`).catch(() => {});
      throw e;
    }
    return row;
  }

  // 디스코드 이관(§57 · feedback-import.cjs) — 사진 한 장을 그 복기의 첨부로(페이즈 없음). 같은 파일(sha256)이 이미 있으면
  //   새로 올리지 않는다(재실행 멱등). 형식(png · jpeg · webp) · 8MB · 화소 한도는 업로드와 같다. 월 · 복기 장수 한도는 보지 않는다
  //   (원문을 그대로 옮긴다). 수정 시각(updated_at)을 바꾸지 않는다 — 옮긴 복기는 원래 글 시각을 지킨다.
  //   → { id, existing } 또는 { skipped: "type" | "size" | "pixels" }
  async function importImage({ reviewId, buf, role }) {
    await probed;
    if (!ready) throw new Error("review_not_ready");
    if (role !== "student" && role !== "trainer") throw new Error("import_role_invalid");
    const r = await loadReview(reviewId);
    if (!r) throw new Error("review_missing");
    if (!Buffer.isBuffer(buf) || !buf.length || buf.length > IMAGE_MAX_BYTES) return { skipped: "size" };
    const kind = sniffImage(buf);
    if (!kind) return { skipped: "type" };
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const dup = (await sbSelect("review_images", `select=id&review_id=eq.${r.id}&sha256=eq.${sha}&${LIVE_IMAGE}&order=id.asc&limit=1`))[0];
    if (dup) return { id: Number(dup.id), existing: true };
    let size = { width: null, height: null };
    if (sharp) {
      let meta;
      try { meta = await sharp(buf).metadata(); } catch { return { skipped: "type" }; }
      if (!meta.width || !meta.height) return { skipped: "type" };
      if (meta.width * meta.height > IMAGE_MAX_PIXELS) return { skipped: "pixels" };
      size = orientedSize(meta);
    }
    const row = await storeImage({ r, buf, kind, sha, size, role });
    return { id: Number(row.id), existing: false };
  }

  // DELETE /images/:id — 파일 먼저(3파일 · §3.5) → 행(그림 레이어는 cascade)
  app.delete(`${P}/images/:id`, writeLimit, requireStudent, needReady, wrap(async (req, res) => {
    const ctx = await editableImage(req.portal.sub, readOpaqueId("rimage", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    await removeImageFiles([ctx.i]);
    await sbDelete("review_images", `id=eq.${ctx.i.id}`);
    await touch(ctx.r.id);
    console.log(`[review] image delete #${ctx.i.id} review #${ctx.r.id}`);
    res.status(204).end();
  }));

  // PUT /images/:id/annotation { version, shapes, v? } — 내 그리기 레이어(사진 1장 × 나 = 1행)를 통째로 바꾼다(v2.7 §2.4)
  //   version = 내가 마지막으로 받은 내 레이어 버전(레이어가 아직 없으면 0) · 다르면 409 annotation_conflict · 성공 = { version: 새 버전 }
  //   그릴 수 있는 곳 = 내가 쓴 복기의 사진만 — 공유 열람 · 트레이너가 쓴 이관 복기 = 404(§4 annotationCanWrite 의 수강생 쪽)
  app.put(`${P}/images/:id/annotation`, annotLimit, bodyOnly(["version", "shapes", "v"]), requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const ctx = await editableImage(sub, readOpaqueId("rimage", req.params.id));
    if (!ctx) return NOT_FOUND(res);
    const b = req.body || {};
    if (!Number.isInteger(b.version) || b.version < 0 || (b.v !== undefined && b.v !== 1)) return fail(res, 400, "invalid_body");
    const sh = normalizeShapes(b.shapes);
    if (sh.error) return fail(res, 400, sh.error);
    const layer = { v: 1, shapes: sh.value };
    const cur = (await sbSelect("review_annotations",
      `select=id,version&image_id=eq.${ctx.i.id}&author_kind=eq.student&author_id=eq.${sub}&limit=1`))[0];
    let version;
    if (!cur) {
      if (b.version !== 0) return fail(res, 409, "annotation_conflict");
      try {
        await sbInsert("review_annotations", { image_id: ctx.i.id, author_kind: "student", author_id: sub, shapes: layer, version: 1, updated_at: nowIso() });
      } catch (e) { if (pgErr(e).code === "23505") return fail(res, 409, "annotation_conflict"); throw e; }   // 다른 기기가 먼저 만들었다
      version = 1;
    } else {
      if (b.version !== cur.version) return fail(res, 409, "annotation_conflict");
      const rows = await sbPatch("review_annotations", `id=eq.${cur.id}&version=eq.${cur.version}`,
        { shapes: layer, version: cur.version + 1, updated_at: nowIso() });
      if (!rows.length) return fail(res, 409, "annotation_conflict");        // 그 사이 다른 기기가 저장했다
      version = cur.version + 1;
    }
    await touch(ctx.r.id);
    send(res, { version });
  }));

  // ── 공유 피드 GET /feed?tag=&tag=&map=&days=30|90|365|all&author=&cursor= (v2.7 §15.4 · §8.13) — 수강생 · 트레이너(PR-3) 공통 ──
  //   범위 = visibility students ∧ published ∧ 숨김 아님 · 수강생은 보는 사람이 「수강생 전체」 범위 안(아니면 빈 목록) ·
  //   트레이너는 활성 트레이너 전원(requireTrainer 가 비활성을 막는다 · v2.7 35)
  //   태그 여러 개 = 하나라도 있는 복기(OR) · 맵과 같이 주면 둘 다 만족 · 정렬 = 보낸 시각 최신순 · 20건 커서
  //   작성자 표시: 수강생 화면 = pubg_name → 디코닉 → 「수강생」 · 트레이너 화면 = 이름 + authorPubgName(v2.7 36)
  //   §8.13(2026-10-03 반장 요청): days 365 · all · author=<authorKey> 그 사람 글만 · 커서 없는 첫 쪽에 best[](반응 많은 복기)
  //     — 위 범위(공개 글만)는 어느 것도 넓히지 않는다. 기간 · 글쓴이 · 태그 · 맵은 그 안에서만 좁힌다
  function parseFeedQuery(q) {
    const tags = [].concat(q.tag ?? []).map(String);
    if (tags.some((t) => !/^[a-z_]{1,32}$/.test(t)) || tags.length > 12) return { error: "invalid_body" };
    const map = q.map === undefined ? null : String(q.map);
    if (map !== null && !MAPS.includes(map)) return { error: "invalid_body" };
    const dk = String(q.days ?? 30);
    const days = Object.prototype.hasOwnProperty.call(FEED_DAYS, dk) ? FEED_DAYS[dk] : 30;
    const author = q.author === undefined ? null : String(q.author);
    if (author !== null && !AUTHOR_KEY_RE.test(author)) return { error: "invalid_body" };
    const cur = q.cursor === undefined ? null : readCursor(process.env.SESSION_SECRET, q.cursor);
    if (q.cursor !== undefined && !cur) return { error: "invalid_body" };
    return { tags, map, days, author, cur };
  }

  app.get(`${P}/feed`, readLimit, requireStudent, needReady, wrap(async (req, res) => {
    const sub = req.portal.sub;
    const fq = parseFeedQuery(req.query || {});
    if (fq.error) return fail(res, 400, fq.error);
    if (!sub) return send(res, { items: [], nextCursor: null, ...(fq.cur ? {} : { best: [] }) });
    if (!(await inShareScope(sub))) return send(res, { items: [], nextCursor: null, ...(fq.cur ? {} : { best: [] }) });
    send(res, await feedPage(fq, { kind: "student", id: sub }, (r) => Number(r.student_id) === Number(sub)));
  }));
  // canSeeAnchor(r) — 수업 판수 · 직강 반 · 회차(anchorDetail)를 실을 줄인가. 상세(§8.4)와 같은 선 — 세션 id 를 볼 수 있는 사람만
  //   (수강생 = 내 복기 · 트레이너 = 오너 · 받는 트레이너 · 작성자 · 범위 안 수강생). 남의 복기는 null(2026-10-02 반장 요청 · §8.5).
  const FEED_COLS = "id,student_id,author_role,author_staff_id,lesson_session_id,course_session_id,status,published_at,"
    + "anchor_kind,course_id,recipient_trainer_id,body";                // body = excerpt 재료(§8.13 · 응답에는 발췌만 · 본문은 안 싣는다)
  async function feedPage({ tags, map, days, author = null, cur }, viewer, canSeeAnchor = () => false) {
    const first = !cur;                                             // best[] 는 커서 없이 부른 첫 쪽에만(§8.13)
    const empty = () => ({ items: [], nextCursor: null, ...(first ? { best: [] } : {}) });
    let idSet = null;
    if (tags.length) {
      const ph = await sbSelect("review_phases",
        `select=review_games!inner(review_id)&tags=ov.${encodeURIComponent(`{${[...new Set(tags)].join(",")}}`)}&limit=${FEED_ID_CAP}`);
      idSet = new Set(ph.map((x) => x.review_games?.review_id).filter(Boolean));
    }
    if (map) {
      const gs = await sbSelect("review_games", `select=review_id&map=eq.${encodeURIComponent(map)}&limit=${FEED_ID_CAP}`);
      const ms = new Set(gs.map((x) => x.review_id));
      idSet = idSet ? new Set([...idSet].filter((x) => ms.has(x))) : ms;
    }
    if (idSet && !idSet.size) return empty();
    // 공개 범위가 바닥이다 — 기간 · 글쓴이 · 태그 · 맵은 이 안에서만 좁힌다(비공개 글은 어느 조합으로도 안 나온다)
    let scope = "&status=eq.published&hidden_at=is.null&visibility=eq.students";
    if (days != null) scope += `&published_at=gte.${encodeURIComponent(new Date(Date.now() - days * 86400_000).toISOString())}`;
    if (author) {
      const who = await authorByKey(author);
      if (!who) return empty();                                     // 공개 글이 없는 글쓴이 · 지난 키 — 빈 목록
      scope += who.role === "trainer" ? `&author_role=eq.trainer&author_staff_id=eq.${who.id}`
        : `&author_role=eq.student&student_id=eq.${who.id}`;
    }
    if (idSet) scope += `&id=in.(${[...idSet].slice(0, FEED_ID_CAP).join(",")})`;
    let qs = `select=${FEED_COLS}${scope}&order=published_at.desc,id.desc&limit=${FEED_PAGE + 1}`;
    if (cur) qs += `&or=${encodeURIComponent(`(published_at.lt."${cur.publishedAt}",and(published_at.eq."${cur.publishedAt}",id.lt.${cur.id}))`)}`;
    const rows = await sbSelect("lesson_reviews", qs);
    const page = rows.slice(0, FEED_PAGE);
    const best = first ? await bestRows(scope) : [];
    if (!page.length && !best.length) return empty();
    const onPage = new Set(page.map((r) => r.id));
    const built = await feedItems([...page, ...best.filter((r) => !onPage.has(r.id))], viewer, canSeeAnchor);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => built.get(r.id)),
      nextCursor: rows.length > FEED_PAGE ? signCursor(process.env.SESSION_SECRET, last.published_at, last.id) : null,
      ...(first ? { best: best.map((r) => built.get(r.id)) } : {}),
    };
  }
  // author=<authorKey> → 그 글쓴이. 공개 글(피드 범위)의 글쓴이 안에서만 키를 다시 계산해 찾는다 — 없으면 null
  async function authorByKey(key) {
    const rows = await sbSelect("lesson_reviews",
      `select=student_id,author_role,author_staff_id&status=eq.published&hidden_at=is.null&visibility=eq.students&limit=${FEED_ID_CAP}`);
    const hit = rows.find((r) => authorKeyOf(process.env.SESSION_SECRET, r) === key);
    if (!hit) return null;
    return hit.author_role === "trainer" ? { role: "trainer", id: Number(hit.author_staff_id) } : { role: "student", id: Number(hit.student_id) };
  }
  // 첫 쪽 best[] — 같은 범위(scope) **전체**에서 반응 수 합 BEST_MIN 이상 · 많은 순(같으면 최근) 최대 BEST_MAX(§8.13)
  //   반응 수 순서로 이어 받는 커서(sort=reactions)는 DB 집계가 있어야 해서 다음에 — 지금은 위 몇 개만 서버가 골라 준다
  async function bestRows(scope) {
    const cand = await sbSelect("lesson_reviews", `select=id,published_at${scope}&order=published_at.desc,id.desc&limit=${FEED_ID_CAP}`);
    if (!cand.length) return [];
    const n = new Map();
    for (let i = 0; i < cand.length; i += 200) {
      const l = inList(cand.slice(i, i + 200).map((r) => r.id));
      for (const x of await sbSelect("review_reactions", `select=review_id&review_id=in.(${l})`)) n.set(x.review_id, (n.get(x.review_id) || 0) + 1);
    }
    const top = cand.filter((r) => (n.get(r.id) || 0) >= BEST_MIN)
      .sort((a, b) => n.get(b.id) - n.get(a.id) || String(b.published_at).localeCompare(String(a.published_at)) || b.id - a.id)
      .slice(0, BEST_MAX);
    if (!top.length) return [];
    const byId = new Map((await sbSelect("lesson_reviews", `select=${FEED_COLS}&id=in.(${inList(top.map((r) => r.id))})`)).map((r) => [r.id, r]));
    return top.map((r) => byId.get(r.id)).filter(Boolean);
  }
  // 피드 한 줄(§8.5) — id → 항목. 쪽 · best[] 가 같이 쓴다(한 번에 모아 읽는다)
  async function feedItems(page, viewer, canSeeAnchor) {
    const trainerView = viewer.kind === "trainer";
    const l = inList(page.map((r) => r.id));
    const [games, reacts, fb, imgs, playedAt, sdisp, tnames, anchorDetail] = await Promise.all([
      sbSelect("review_games", `select=id,review_id,ord,map&review_id=in.(${l})&order=ord.asc`),
      sbSelect("review_reactions", `select=review_id,reactor_kind,reactor_id,emoji&review_id=in.(${l})`),
      sbSelect("review_feedback", `select=review_id&review_id=in.(${l})&kind=in.(comment,overall)&hidden_at=is.null`),
      sbSelect("review_images", `select=review_id,thumb_path,created_at&review_id=in.(${l})&thumb_path=not.is.null&order=created_at.asc`),
      playedAtMap(page),
      (trainerView ? studentNameMap : studentDisplayMap)(page.filter((r) => r.author_role === "student").map((r) => r.student_id)),
      staffNameMap(page.filter((r) => r.author_role === "trainer").map((r) => r.author_staff_id)),
      anchorDetailMap(page.filter(canSeeAnchor)),
    ]);
    const gl = inList(games.map((g) => g.id));
    const phases = gl ? await sbSelect("review_phases", `select=game_id,ord,tags,lines&game_id=in.(${gl})`) : [];
    const gameReview = new Map(games.map((g) => [g.id, g.review_id]));
    const group = (arr, key) => arr.reduce((m, x) => { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); return m; }, new Map());
    const gBy = group(games, (g) => g.review_id), pBy = group(phases, (p) => gameReview.get(p.game_id));
    const pByGame = group(phases, (p) => p.game_id);
    const byOrd = (a, b) => (a?.ord ?? 0) - (b?.ord ?? 0);
    // 본문이 빈 복기의 excerpt 재료 — 줄 글을 판 → 페이즈 → 줄 순서로(§8.13)
    const lineTexts = (gs) => [...gs].sort(byOrd).flatMap((g) => [...(pByGame.get(g.id) || [])].sort(byOrd))
      .flatMap((p) => (Array.isArray(p.lines) ? [...p.lines].sort(byOrd) : []).map((l) => l?.text));
    const rBy = group(reacts, (x) => x.review_id), commented = new Set(fb.map((f) => f.review_id));
    const thumbOf = new Map();
    for (const i of imgs) if (!thumbOf.has(i.review_id)) thumbOf.set(i.review_id, i.thumb_path);
    const urls = await signPaths([...thumbOf.values()]);
    return new Map(page.map((r) => {
      const gs = gBy.get(r.id) || [];
      const rs = reactionSummary(rBy.get(r.id), viewer.kind, viewer.id);
      const byTrainer = r.author_role === "trainer";
      return [r.id, {
        id: opaqueId("review", r.id),
        authorKey: authorKeyOf(process.env.SESSION_SECRET, r),        // §8.13 같은 사람 = 같은 값 · 번호 · 디스코드 id 없음
        authorDisplayName: byTrainer ? tnames[r.author_staff_id] || "트레이너"
          : (trainerView ? sdisp[r.student_id]?.name : sdisp[r.student_id]) || "수강생",
        ...(trainerView ? { authorPubgName: byTrainer ? null : sdisp[r.student_id]?.pubg_name || null } : {}),
        authorRole: r.author_role,
        playedAt: playedAt(r),
        anchorDetail: canSeeAnchor(r) ? anchorDetail(r) : null,      // 수업 판수 · 직강 반 · 회차 — 볼 수 있는 줄만(위 canSeeAnchor)
        publishedAt: r.published_at,
        gameCount: gs.length,
        maps: [...new Set(gs.map((g) => g.map).filter(Boolean))],
        tags: topTags((pBy.get(r.id) || []).map((p) => p.tags), tagOrder),
        reactionCounts: rs.counts,
        myReactions: rs.mine,
        hasTrainerComment: commented.has(r.id),
        thumbUrl: thumbOf.has(r.id) ? urls.get(thumbOf.get(r.id)) || null : null,
        excerpt: excerptOf(r.body, flatText(r.body) ? [] : lineTexts(gs)),   // §8.13 글 앞부분 한 줄 · 80자 · 없으면 null
      }];
    }));
  }

  // ── /summary 확장(계약 보강 D · 2026-09-26 오너 판정) — 홈 「오늘 수업 복기」 카드 한 개 ──
  //   reviewDueToday = ① 오늘(KST) 수업(lesson_sessions.played_at) 중 내 복기가 없는 게 있다
  //                  ∨ ② 오늘 예약이 끝났는데 아직 /수업등록 전이고(호출부가 판정해서 넘긴다),
  //                       오늘 내가 쓴 복기가 하나도 없다
  //   ②가 sessions[] 가 아니라 여기 있는 이유: 등록 전 예약은 lesson_sessions 행이 없어 실을 칸이 없다.
  //   ①·② 모두 숨긴 복기도 「있음」으로 센다 — 이미 쓴 사람을 다시 재촉하지 않는다(sessions[].reviewDue 와 같은 기준).
  hooks.summaryExtras = async (sub, ctx) => {
    if (!ready) return {};
    const today = kstDate(Date.now());
    // 판수 조정 행(노쇼 · 늦은 취소 · 보상 …)은 수업이 아니다 — 9/30 부터 트레이너가 바로 넣어서 같은 날 행이 흔해진다.
    const sess = lessonRowsOf(await sbSelect("lesson_sessions",
      `select=id,games,created_by,memo&student_id=eq.${sub}&played_at=eq.${today}`));
    let due = false;
    if (sess.length) {
      const revs = await sbSelect("lesson_reviews",
        `select=lesson_session_id&student_id=eq.${sub}&author_role=eq.student&lesson_session_id=in.(${inList(sess.map((x) => x.id))})`);
      const has = new Set(revs.map((r) => r.lesson_session_id));
      due = sess.some((x) => !has.has(x.id));
    }
    if (!due && ctx && ctx.endedBookingToday) {
      const dayStart = new Date(`${today}T00:00:00+09:00`).toISOString();
      const mine = await sbSelect("lesson_reviews",
        `select=id&student_id=eq.${sub}&author_role=eq.student&created_at=gte.${encodeURIComponent(dayStart)}&limit=1`);
      due = mine.length === 0;
    }
    return { reviewDueToday: due };
  };

  // ── /sessions 확장(student-portal.cjs 가 부른다) — 수업마다 내 복기 유무·상태·안 읽은 답·오늘 복기 카드 ──
  //   reviewDue = 수업일(KST) = 오늘 ∧ 그 수업에 내가 쓴 복기 없음(숨긴 것도 「있음」 — 유니크라 새로 못 만든다)
  hooks.sessionExtras = async (sub, sessionRows) => {
    const out = new Map();
    if (!ready || !sessionRows.length) return out;
    const l = inList(sessionRows.map((s) => s.id));
    const revs = await sbSelect("lesson_reviews",
      `select=id,lesson_session_id,status,hidden_at&student_id=eq.${sub}&author_role=eq.student&lesson_session_id=in.(${l})`);
    const shown = revs.filter((r) => !r.hidden_at);
    const fb = await feedbackState(sub, shown.map((r) => r.id));
    const bySession = new Map(revs.map((r) => [r.lesson_session_id, r]));
    const today = kstDate(Date.now());
    for (const s of sessionRows) {
      const rv = bySession.get(s.id);
      const vis = rv && !rv.hidden_at ? rv : null;
      out.set(s.id, {
        hasReview: !!vis,
        reviewStatus: vis ? vis.status : null,
        unreadFeedback: vis ? !!fb.get(vis.id)?.unread : false,
        reviewDue: String(s.played_at).slice(0, 10) === today && !rv,
      });
    }
    return out;
  };

  // ── /sessions 직강 회차 확장(§61 · student-portal.cjs 가 부른다) — 회차마다 위와 같은 넷 ──
  //   rows = course-progress attendedSessions 결과({ sessionId, courseId, heldOn }) · 키 = `${courseId}:${sessionId}`
  //   (수강생 1명 × 직강 회차 1회 = 복기 1건 · uq_lr_student_course · 숨긴 것도 「있음」 — 위와 같은 기준)
  hooks.courseSessionExtras = async (sub, rows) => {
    const out = new Map();
    if (!ready || !rows.length) return out;
    const revs = await sbSelect("lesson_reviews",
      `select=id,course_id,course_session_id,status,hidden_at&student_id=eq.${sub}&author_role=eq.student`
      + `&course_session_id=in.(${inList(rows.map((s) => s.sessionId))})`);
    const shown = revs.filter((r) => !r.hidden_at);
    const fb = await feedbackState(sub, shown.map((r) => r.id));
    const key = (courseId, sessionId) => `${Number(courseId)}:${Number(sessionId)}`;
    const byKey = new Map(revs.map((r) => [key(r.course_id, r.course_session_id), r]));
    const today = kstDate(Date.now());
    for (const s of rows) {
      const rv = byKey.get(key(s.courseId, s.sessionId));
      const vis = rv && !rv.hidden_at ? rv : null;
      out.set(key(s.courseId, s.sessionId), {
        hasReview: !!vis,
        reviewStatus: vis ? vis.status : null,
        unreadFeedback: vis ? !!fb.get(vis.id)?.unread : false,
        reviewDue: String(s.heldOn).slice(0, 10) === today && !rv,
      });
    }
    return out;
  };

  // 본문 파서 오류(server.js 의 express.json 256kb · JSON 깨짐) — 복기 라우트군은 기본 HTML 대신 계약 오류 코드로 답한다
  app.use([`${P}/reviews`, `${P}/games`, `${P}/phases`, `${P}/images`], (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === "entity.too.large") return fail(res, 413, "review_too_long");
    if (err?.type === "entity.parse.failed") return fail(res, 400, "invalid_body");
    return next(err);
  });

  // ── §3.7 초안 사진 정리 — server.js cronTick(maybeRunDaily · 매일 KST 04:00)이 부른다 ──
  //   대상 = status draft ∧ updated_at < 지금−90일 인 복기의 사진 전부. published 는 대상 아님 · 글(제목·본문·판·페이즈·줄·태그)은 남긴다.
  //   dryrun(기본 · REVIEW_DRAFT_SWEEP 미설정/dryrun/그 밖의 값) = 지울 목록만 review_purge_log 에(복기 1건 = 1행 · purged_at null) · 아무것도 안 지운다
  //   delete = 복기마다 다시 확인 → Storage 3파일 → 사진 행(그림 레이어 cascade) → review_purge_log(purged_at).
  //            파일 삭제가 실패한 복기는 행을 남긴다(failed · 다음 날 다시). 1회 상한 200장(capped=1 → 나머지는 다음 날).
  //   업로드 도중 끊긴 자리 행(pending/… · 하루 지난 것 · 파일 없음)도 같은 모드로 센다(pending=N) / 지운다.
  //   로그 = 건수·용량만(id·경로·이름 없음) — 오너 미리보기 SQL(설계 §3.7)과 같은 수.
  async function draftSweep({ mode = sweepMode(process.env.REVIEW_DRAFT_SWEEP), nowMs = Date.now() } = {}) {
    await probed;                                                               // 기동 직후 크론 캐치업이 프로브보다 먼저 오지 않게
    if (!ready) { console.log("[review] draft_sweep 건너뜀 — 복기 모듈 비활성"); return null; }
    const cutoffIso = new Date(nowMs - PURGE_DAYS * 86400_000).toISOString();
    const rows = await sbSelect("review_images",
      "select=id,review_id,bytes,original_path,display_path,thumb_path,lesson_reviews!inner(status,updated_at)"
      + `&lesson_reviews.status=eq.draft&lesson_reviews.updated_at=lt.${encodeURIComponent(cutoffIso)}`
      + `&order=review_id.asc,id.asc&limit=${SWEEP_CAP + 1}`);
    const { groups, capped } = planSweep(rows, SWEEP_CAP);
    const pending = await sbSelect("review_images",
      `select=id&original_path=like.pending%2F*&created_at=lt.${encodeURIComponent(new Date(nowMs - PENDING_STALE_MS).toISOString())}`
      + `&limit=${SWEEP_CAP}`);
    const sum = {
      mode, cutoff: kstDate(nowMs - PURGE_DAYS * 86400_000), reviews: groups.length,
      images: groups.reduce((s, g) => s + g.images.length, 0), bytes: groups.reduce((s, g) => s + g.bytes, 0),
      deleted: 0, failed: 0, capped, pending: pending.length,
    };
    const logRows = [];
    if (mode === "delete") {
      for (const g of groups) {
        const still = await sbSelect("lesson_reviews",
          `select=id&id=eq.${g.reviewId}&status=eq.draft&updated_at=lt.${encodeURIComponent(cutoffIso)}&limit=1`);
        if (!still.length) continue;                                            // 그 사이 고치거나 보냈다 → 대상 아님
        const rm = await removePaths(g.images.flatMap(pathsOf));
        if (!rm.ok) { sum.failed += g.images.length; continue; }
        await sbDelete("review_images", `id=in.(${g.images.map((i) => i.id).join(",")})`);
        sum.deleted += g.images.length;
        logRows.push({ dry_run: false, review_id: g.reviewId, images: g.images.length, bytes: g.bytes, purged_at: nowIso() });
      }
      if (pending.length) await sbDelete("review_images", `id=in.(${pending.map((x) => x.id).join(",")})`);
    } else {
      for (const g of groups) logRows.push({ dry_run: true, review_id: g.reviewId, images: g.images.length, bytes: g.bytes, purged_at: null });
    }
    if (logRows.length) await sbInsert("review_purge_log", logRows);
    console.log(`[review] draft_sweep mode=${mode} cutoff=${sum.cutoff} reviews=${sum.reviews} images=${sum.images} bytes=${sum.bytes}`
      + (mode === "delete" ? ` deleted=${sum.deleted} failed=${sum.failed}` : "")
      + (capped ? " capped=1" : "") + (pending.length ? ` pending=${pending.length}` : ""));
    return sum;
  }

  // ════════════════ 트레이너 포털(PR-3 · 설계 §4·§5.2) ════════════════
  // trainer-portal.cjs 뒤에 server.js 가 부른다 — 그 파일이 건 게이트(app.use(/api/trainer-portal)) 뒤에 서야 하고,
  // 트레이너 판정(requireTrainer) · 범위(scopedStudents = 담당 ∪ 최근 90일 진행) · 응답 가드(scrubTrainer)는 그 파일이 정본이다.
  let trainerMounted = false;
  function mountTrainer(trainer) {
    const { requireTrainer, sendTrainer, scopedStudents } = trainer || {};
    if (!requireTrainer || !sendTrainer || !scopedStudents) throw new Error("mountTrainer: trainer-portal deps missing");
    const T = "/api/trainer-portal";
    trainerMounted = true;

    // 설계 §4 트레이너 판정 — 숨김은 누구에게나 404 · 수강생 초안은 트레이너에게 없다(작성자 트레이너만 · 2차)
    //   full  = 오너 ∨ 받는 트레이너 ∨ 작성자 ∨ 범위 안 수강생(담당 ∪ 최근 90일) — 본인과 같은 범위의 필드(세션 id · 원본 URL · 받는 사람)
    //   read  = full ∨ 공개 범위 「수강생 전체」(활성 트레이너 전원 · v2.7 35) · reply = read ∧ (오너 ∨ 받는 트레이너)(§2.6 B)
    async function trainerAccess(staff, r) {
      const none = { read: false, full: false, reply: false, recipient: false };
      if (!r || r.hidden_at) return none;
      const me = Number(staff.id);
      const owner = staff.role === "owner";
      const author = r.author_role === "trainer" && Number(r.author_staff_id) === me;
      const recipient = r.recipient_trainer_id != null && Number(r.recipient_trainer_id) === me;
      if (r.status !== "published") return author ? { read: true, full: true, reply: false, recipient } : none;
      let full = owner || recipient || author;
      if (!full) full = (await scopedStudents(me)).has(Number(r.student_id));
      const read = full || r.visibility === "students";
      return { read, full, reply: read && (owner || recipient), recipient };
    }

    // 목록 한 줄(트레이너) — 담당·수신분 · 안 읽음 · 답 대기(내가 받는 트레이너 ∧ 내 답(comment·overall) 0건 · 반응은 답이 아니다)
    async function trainerSummaries(staff, rows) {
      if (!rows.length) return [];
      const me = Number(staff.id);
      const l = inList(rows.map((r) => r.id));
      const [games, images, fb, reads, reacts, playedAt, tnames, people, anchorDetail] = await Promise.all([
        sbSelect("review_games", `select=review_id&review_id=in.(${l})`),
        sbSelect("review_images", `select=review_id&review_id=in.(${l})&${LIVE_IMAGE}`),
        sbSelect("review_feedback", `select=review_id,trainer_id,kind&review_id=in.(${l})&hidden_at=is.null`),
        sbSelect("review_reads", `select=review_id,read_at&reader_kind=eq.trainer&reader_id=eq.${me}&review_id=in.(${l})`),
        sbSelect("review_reactions", `select=review_id,emoji,reactor_kind,reactor_id&review_id=in.(${l})`),
        playedAtMap(rows),
        staffNameMap(rows.flatMap((r) => [r.recipient_trainer_id, r.author_staff_id])),
        studentNameMap(rows.map((r) => r.student_id)),
        anchorDetailMap(rows),
      ]);
      const cnt = (arr) => arr.reduce((m, x) => m.set(x.review_id, (m.get(x.review_id) || 0) + 1), new Map());
      const gc = cnt(games), ic = cnt(images), fc = cnt(fb);
      const answered = new Set(fb.filter((f) => Number(f.trainer_id) === me && (f.kind === "comment" || f.kind === "overall")).map((f) => f.review_id));
      const readAt = new Map(reads.map((x) => [x.review_id, x.read_at]));
      const rx = new Map();
      for (const x of reacts) { if (!rx.has(x.review_id)) rx.set(x.review_id, []); rx.get(x.review_id).push(x); }
      return rows.map((r) => {
        const isRecipient = r.recipient_trainer_id != null && Number(r.recipient_trainer_id) === me;
        const byTrainer = r.author_role === "trainer";
        const st = people[r.student_id] || {};
        const rs = reactionSummary(rx.get(r.id), "trainer", me);
        return {
          id: opaqueId("review", r.id),
          ...anchorIds(r, true),
          playedAt: playedAt(r),
          anchorDetail: anchorDetail(r),                          // 수업 판수 · 직강 반 · 회차(수강생 목록과 같은 값)
          title: r.title ?? null,
          status: r.status,
          authorRole: r.author_role,
          authorDisplayName: byTrainer ? tnames[r.author_staff_id] || "트레이너" : st.name || "수강생",
          authorPubgName: byTrainer ? null : st.pubg_name || null,
          studentDisplayName: st.name || "수강생",
          studentPubgName: st.pubg_name || null,
          recipientDisplayName: r.recipient_trainer_id ? tnames[r.recipient_trainer_id] || null : null,
          isRecipient,
          gameCount: gc.get(r.id) || 0,
          imageCount: ic.get(r.id) || 0,
          hasFeedback: (fc.get(r.id) || 0) > 0,
          unread: trainerUnread(readAt.get(r.id), r.updated_at),
          awaitingReply: awaitingReplyOf(r, isRecipient, answered.has(r.id)),   // 디스코드에서 옮겨온 복기는 넣지 않는다(§57)
          replyDueAt: null,                                       // 답 기한 — 오너 결정 대기 · 값 없이 자리만(설계 §5.2)
          updatedAt: r.updated_at,
          publishedAt: r.published_at ?? null,
          visibility: r.visibility,
          source: r.source,                                       // §57 discord = 「디스코드에서 옮겨온 기록」
          mirrored: !!r.mirror_msg,                                // §9.46.13 「디코에 올라감」
          publicAt: r.public_at ?? null,                          // §57 공개 대기(이 시각에 「수강생 모두」)
          reactionCounts: rs.counts,
          myReactions: rs.mine,
        };
      });
    }

    // GET /reviews?days=30&status=published — 담당·수신분(공유분은 /feed) · 보낸 복기만 · 숨김 제외 · 보낸 시각 최신순 · 최대 200
    //   §9.33.4 — cursor · limit(1~200 · 기본 200 = 종전 한 번 크기) → nextCursor. 표지는 이 트레이너 · 이 기간(days)에 묶는다.
    app.get(`${T}/reviews`, readLimit, requireTrainer, needReady, wrap(async (req, res) => {
      const q = req.query || {};
      if (q.status !== undefined && q.status !== "published") return fail(res, 400, "invalid_body");   // 1차는 published 뿐
      const d = Number(q.days);
      const days = Number.isInteger(d) && d >= 1 && d <= 365 ? d : TRAINER_LIST_DAYS;
      const me = Number(req.staff.id);
      const lim = pageLimit(q.limit, LIMITS.list, LIMITS.list);
      if (lim == null) return fail(res, 400, "invalid_body");
      let cur = null;
      if (q.cursor !== undefined) {
        cur = readPage(process.env.SESSION_SECRET, "t-reviews", q.cursor);
        if (!cur || cur.v !== me || cur.d !== days || typeof cur.at !== "string" || Number.isNaN(Date.parse(cur.at))
          || !Number.isInteger(cur.id)) return fail(res, 400, "invalid_body");
      }
      const scope = [...(await scopedStudents(me)).keys()];
      const or = [`recipient_trainer_id.eq.${me}`, ...(scope.length ? [`student_id.in.(${scope.join(",")})`] : [])];
      const since = new Date(Date.now() - days * 86400_000).toISOString();
      // 범위(받는 사람 · 범위 안 수강생)는 쪽마다 다시 건다 — 이어 읽기 조건은 그 안에서만 좁힌다
      const logic = cur
        ? `&and=${encodeURIComponent(`(or(${or.join(",")}),or(published_at.lt."${cur.at}",and(published_at.eq."${cur.at}",id.lt.${cur.id})))`)}`
        : `&or=${encodeURIComponent(`(${or.join(",")})`)}`;
      const rows = await sbSelect("lesson_reviews",
        `select=${REVIEW_COLS}&status=eq.published&hidden_at=is.null&published_at=gte.${encodeURIComponent(since)}`
        + `${logic}&order=published_at.desc,id.desc&limit=${lim + 1}`);
      const page = rows.slice(0, lim);
      const tail = page[page.length - 1];
      sendTrainer(res, { reviews: await trainerSummaries(req.staff, page),
        nextCursor: rows.length > lim ? signPage(process.env.SESSION_SECRET, "t-reviews", { v: me, d: days, at: tail.published_at, id: Number(tail.id) }) : null });
    }));

    // GET /reviews/changes?since= — 변경 커서(계약 §9.46.5) · 오너 = 전부 · 그 밖 = 받는 사람 · 작성자 · 담당 범위 + 공개 피드
    app.get(`${T}/reviews/changes`, readLimit, requireTrainer, needReady, wrap(async (req, res) => {
      const since = parseSince(req.query);
      if (!since) return fail(res, 400, "invalid_since");
      const me = Number(req.staff.id), owner = req.staff.role === "owner";
      const scope = owner ? null : await scopedStudents(me);
      const ids = scope ? [...scope.keys()] : [];
      const or = owner ? [] : [`recipient_trainer_id.eq.${me}`, `author_staff_id.eq.${me}`,
        ...(ids.length ? [`student_id.in.(${ids.join(",")})`] : []), "and(status.eq.published,visibility.eq.students)"];
      sendTrainer(res, await changesFor(since, or, (r) => {
        const author = r.author_role === "trainer" && Number(r.author_staff_id) === me;
        if (r.status !== "published") return author ? { gone: !!r.hidden_at } : null;   // 초안은 쓴 트레이너만(trainerAccess 와 같은 선)
        const mine = owner || author || Number(r.recipient_trainer_id) === me || !!scope?.has(Number(r.student_id));
        if (!mine && r.visibility !== "students") return null;
        return { gone: !!r.hidden_at };
      }));
    }));

    // GET /feed — 수강생과 같은 필터·커서 · 활성 트레이너 전원 · 작성자 = 이름 + authorPubgName
    //   anchorDetail 은 trainerAccess 의 full 과 같은 판정(오너 · 받는 트레이너 · 작성자 · 범위 안 수강생)일 때만
    app.get(`${T}/feed`, readLimit, requireTrainer, needReady, wrap(async (req, res) => {
      const fq = parseFeedQuery(req.query || {});
      if (fq.error) return fail(res, 400, fq.error);
      const me = Number(req.staff.id), owner = req.staff.role === "owner";
      const scope = owner ? null : await scopedStudents(me);
      const full = (r) => owner || Number(r.recipient_trainer_id) === me
        || (r.author_role === "trainer" && Number(r.author_staff_id) === me) || !!scope?.has(Number(r.student_id));
      sendTrainer(res, await feedPage(fq, { kind: "trainer", id: me }, full));
    }));

    // GET /reviews/:id — 상세 + canReply(열람자에겐 「답은 받는 트레이너가 해요」) · 읽음 기록(트레이너)
    app.get(`${T}/reviews/:id`, readLimit, requireTrainer, needReady, wrap(async (req, res) => {
      const r = await loadReview(readOpaqueId("review", req.params.id));
      const acc = await trainerAccess(req.staff, r);
      if (!acc.read) return NOT_FOUND(res);
      const out = await detailFor({ kind: "trainer", id: Number(req.staff.id) }, r, acc);
      try { await sbUpsert("review_reads", { review_id: r.id, reader_kind: "trainer", reader_id: req.staff.id, read_at: nowIso() }, "review_id,reader_kind,reader_id"); }
      catch (e) { console.error("review_read_upsert", pgErr(e).code || e?.status); }
      sendTrainer(res, { review: out });
    }));

    // 반응(트레이너) — 볼 수 있는 보낸 복기에만 · 반응만으로는 「답 기다려요」가 풀리지 않는다(§15.6)
    const reactTrainer = (on) => wrap(async (req, res) => {
      const emoji = String(req.params.emoji || "");
      if (!REVIEW_EMOJIS.includes(emoji)) return fail(res, 400, "emoji_invalid");
      const r = await loadReview(readOpaqueId("review", req.params.id));
      const acc = await trainerAccess(req.staff, r);
      if (!acc.read || r.status !== "published") return NOT_FOUND(res);
      sendTrainer(res, await toggleReaction(r, { kind: "trainer", id: Number(req.staff.id) }, emoji, on));
    });
    app.post(`${T}/reviews/:id/reactions/:emoji`, reactLimit, bodyOnly([]), requireTrainer, needReady, reactTrainer(true));
    app.delete(`${T}/reviews/:id/reactions/:emoji`, reactLimit, requireTrainer, needReady, reactTrainer(false));

    // POST /reviews/:id/feedback — 답(받는 트레이너 · 오너) · 1차 kind = comment(페이즈 콕) · overall(총평)
    //   phaseId 는 그 복기의 페이즈여야 한다 · task(2차)의 기한은 dueCheck(내 슬롯의 그 수강생 booked 미래 예약 · due_at 스냅샷)
    app.post(`${T}/reviews/:id/feedback`, writeLimit, bodyOnly(["kind", "phaseId", "lineOrd", "verdict", "body", "dueBookingId"]),
      requireTrainer, needReady, wrap(async (req, res) => {
        const me = Number(req.staff.id);
        const r = await loadReview(readOpaqueId("review", req.params.id));
        const acc = await trainerAccess(req.staff, r);
        if (!acc.reply) return NOT_FOUND(res);                  // 권한 없음 = 404(403 없음 · 원칙 2) — 앱은 canReply 로 입력을 숨긴다
        const pb = parseFeedbackBody(req.body);
        if (pb.error) return fail(res, 400, pb.error);
        const v = pb.value;
        let phaseId = null;
        if (v.phaseKey) {
          phaseId = readOpaqueId("rphase", v.phaseKey);
          const ph = phaseId
            ? (await sbSelect("review_phases", `select=id,lines,review_games!inner(review_id)&id=eq.${phaseId}&limit=1`))[0] : null;
          if (!ph || Number(ph.review_games?.review_id) !== Number(r.id)) return fail(res, 400, "invalid_body");
          if (v.kind === "mark" && !(Array.isArray(ph.lines) ? ph.lines : []).some((x) => x.ord === v.lineOrd)) return fail(res, 400, "invalid_body");
        }
        let due = { due_booking_id: null, due_at: null };
        if (v.kind === "task") {
          const bid = readOpaqueId("booking", v.dueKey);
          const booking = bid ? (await sbSelect("slot_bookings", `select=id,slot_id,student_id,status&id=eq.${bid}&limit=1`))[0] : null;
          const slot = booking ? (await sbSelect("trainer_slots", `select=id,trainer_id,slot_start&id=eq.${booking.slot_id}&limit=1`))[0] : null;
          const at = dueCheck({ booking, slot, studentId: r.student_id, staffId: me, nowMs: Date.now() });
          if (!at) return fail(res, 400, "due_invalid");
          due = { due_booking_id: booking.id, due_at: at };
        }
        let row;
        try {
          row = await sbInsert("review_feedback", {
            review_id: r.id, trainer_id: me, kind: v.kind, phase_id: phaseId, line_ord: v.lineOrd, verdict: v.verdict, body: v.body, ...due,
          });
        } catch (e) { return failDb(res, e); }
        console.log(`[review] feedback #${row.id} review #${r.id} kind=${row.kind} staff#${me}`);
        sendTrainer(res, { feedback: feedbackOut(row, req.staff.name, me) });
      }));

    // PUT /feedback/:id — 내 답의 본문만 고친다(1차 · 종류·페이즈는 그대로) · 복기를 여전히 볼 수 있어야 한다
    app.put(`${T}/feedback/:id`, writeLimit, bodyOnly(["body"]), requireTrainer, needReady, wrap(async (req, res) => {
      const me = Number(req.staff.id);
      const fid = readOpaqueId("rfeedback", req.params.id);
      const f = fid ? (await sbSelect("review_feedback", `select=id,review_id,trainer_id,kind&id=eq.${fid}&limit=1`))[0] : null;
      if (!f || Number(f.trainer_id) !== me) return NOT_FOUND(res);
      if (!(await trainerAccess(req.staff, await loadReview(f.review_id))).read) return NOT_FOUND(res);
      const b = req.body || {};
      if (typeof b.body !== "string" || !b.body.trim() || f.kind === "mark") return fail(res, 400, "invalid_body");
      const body = b.body.trim();
      if (body.length > LIMITS.feedback) return fail(res, 400, "review_too_long");
      const rows = await sbPatch("review_feedback", `id=eq.${f.id}&trainer_id=eq.${me}`, { body, updated_at: nowIso() });
      if (!rows.length) return NOT_FOUND(res);
      sendTrainer(res, { feedback: feedbackOut(rows[0], req.staff.name, me) });
    }));

    // DELETE /feedback/:id — 내 답(오너는 누구 답이든) · 204
    app.delete(`${T}/feedback/:id`, writeLimit, requireTrainer, needReady, wrap(async (req, res) => {
      const me = Number(req.staff.id);
      const fid = readOpaqueId("rfeedback", req.params.id);
      const f = fid ? (await sbSelect("review_feedback", `select=id,review_id,trainer_id&id=eq.${fid}&limit=1`))[0] : null;
      if (!f || (Number(f.trainer_id) !== me && req.staff.role !== "owner")) return NOT_FOUND(res);
      if (!(await trainerAccess(req.staff, await loadReview(f.review_id))).read) return NOT_FOUND(res);
      await sbDelete("review_feedback", `id=eq.${f.id}`);
      console.log(`[review] feedback #${f.id} delete staff#${me}`);
      res.status(204).end();
    }));

    // 본문 파서 오류 — 트레이너 복기 라우트군도 계약 오류 코드로(수강생 쪽과 같은 규칙)
    app.use([`${T}/reviews`, `${T}/feedback`, `${T}/feed`], (err, req, res, next) => {
      if (res.headersSent) return next(err);
      if (err?.type === "entity.too.large") return fail(res, 413, "review_too_long");
      if (err?.type === "entity.parse.failed") return fail(res, 400, "invalid_body");
      next(err);
    });
  }

  // 공개 대기 끝(§57 · 어플 9/30) — 디스코드에서 옮긴 복기는 7일 동안 「나와 트레이너만」으로 두었다가, 그 사이 수강생이 범위를
  //   고르지 않았으면(public_at 이 남아 있으면) 「수강생 모두」로 바꾼다. 고르면 범위 라우트가 public_at 을 비운다(visibilityPatch).
  //   수정 시각은 건드리지 않는다(목록 순서 = 원래 글 시각). cronTick(10분)이 부른다. → 바꾼 건수
  async function flipPublicDue({ nowMs = Date.now() } = {}) {
    await probed;
    if (!ready) return null;
    const at = new Date(nowMs).toISOString();
    const rows = await sbPatch("lesson_reviews",
      `public_at=lte.${encodeURIComponent(at)}&status=eq.published&hidden_at=is.null&visibility=eq.private&select=id`,
      { visibility: "students", visibility_changed_at: at, public_at: null });
    if (rows.length) console.log(`[review] public_flip ${rows.length}`);
    return rows.length;
  }

  // 거울 카드(§9.46.4 · review-sync.cjs) — 그 복기의 첫 사진(표시본 · 없으면 원본) 바이트. 없으면 null
  async function firstImage(reviewId) {
    const i = (await sbSelect("review_images", `select=original_path,display_path&review_id=eq.${Number(reviewId)}&${LIVE_IMAGE}&order=ord.asc,id.asc&limit=1`))[0];
    if (!i) return null;
    const p = i.display_path || i.original_path;
    return { buf: await getObject(p), ext: (/\.(png|jpg|webp)$/.exec(p) || [])[1] || "webp" };
  }

  const probed = probe().catch((e) => console.error("review_probe", e?.message));
  return { ready: () => ready, draftSweep, mountTrainer, flipPublicDue, importImage, firstImage };
};

module.exports._test = {
  studentDisplay, normalizeLines, linesOut, normalizeTags, parsePhaseBody, checkPhaseRange, parseGameBody,
  reactionSummary, topTags, imagePurgeAt, unreadFrom, signCursor, readCursor, pgErr,
  trainerUnread, parseFeedbackBody, dueCheck, anchorChangeAllowed, monthDay, relinkDmText,
  sniffImage, orientedSize, imagePath, derivPath, isPendingPath, isStoragePath, normalizeShapes, sweepMode, planSweep,
  visibilityPatch, awaitingReplyOf, excerptOf, EXCERPT_MAX,
  REVIEW_EMOJIS, MAPS, LIMITS,
};
