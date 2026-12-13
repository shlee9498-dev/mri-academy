"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그 성장 · 1분 실전 브리핑 퀴즈 · 개념티어(7단계) · 배그 MBTI(BG-TI 16유형) · 깐부 매칭 · 전자책
// 정본 데이터 및 순수 도메인 로직 모듈 (Item #61 · Phase 1-1)
//
// 안전선(Hard Guardrails):
//   1. portal/guard.ts 금지 필드 어간/정확키 런타임 가드 100% 동일 준수
//   2. 기존 유료 상품명(상담·평가 상품)과 명칭 완전 분리 → 독립 「배그 개념티어」·「배그 MBTI(BG-TI)」 사용
//   3. BattlEye / Zakynthos 안티치트 안전 — 외부 키 주입·매크로 0% (읽기전용 상태 배지만 허용)
// ═══════════════════════════════════════════════════════════════════════════════

// ── 1) portal/guard.ts 동일 금지 필드 가드 ──────────────────────────────────
const FORBIDDEN_EXACT_KEYS = Object.freeze([
  "studentid", "discordid", "name", "realname", "phone", "email",
]);
const FORBIDDEN_STEMS = Object.freeze([
  "payout", "settle", "fee", "commission", "net", "revenue", "amount", "price", "payment", "memo", "created_by",
  "student", "discord", "phone", "email",
]);
const CONTRACT_KEY_EXCEPTIONS = Object.freeze(["feedback", "hasFeedback"]);

function normalizeKey(key) {
  return String(key).toLowerCase().replace(/_/g, "");
}

const EXACT_SET = new Set(FORBIDDEN_EXACT_KEYS);
const NORMALIZED_STEMS = FORBIDDEN_STEMS.map(normalizeKey);
const EXCEPTION_SET = new Set(CONTRACT_KEY_EXCEPTIONS);

class ForbiddenFieldError extends Error {
  constructor(key, path) {
    super(`forbidden field in pubg-app response: ${path}`);
    this.name = "ForbiddenFieldError";
    this.key = key;
    this.path = path;
  }
}

function isForbiddenKey(key) {
  const k = normalizeKey(key);
  if (EXACT_SET.has(k)) return true;
  if (EXCEPTION_SET.has(key)) return false;
  return NORMALIZED_STEMS.some((stem) => k.includes(stem));
}

function assertNoForbiddenKeys(value, path = "$") {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoForbiddenKeys(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (isForbiddenKey(k)) throw new ForbiddenFieldError(k, `${path}.${k}`);
      assertNoForbiddenKeys(v, `${path}.${k}`);
    }
  }
}

function guarded(value) {
  assertNoForbiddenKeys(value);
  return value;
}

// ── 2) 1분 실전 브리핑 퀴즈 문항 — 공유 뱅크(pubg-app-bank.js) 정본 34문항 ─────────
//   브라우저와 서버가 같은 파일을 쓰므로 문항·정답·해설이 갈라지지 않는다.
const BANK = require("./pubg-app-bank.js");
const BRIEFING_SEED_QUESTIONS = BANK.BRIEFING_QUESTIONS;

function gradeBriefingAnswer(questionId, choiceIndex, elapsedMs = 0, limitMs = 3000, enforceTimeout = false) {
  const q = BRIEFING_SEED_QUESTIONS.find((item) => item.id === questionId);
  if (!q) return { ok: false, error: "question_not_found" };
  const timedOut = Boolean(enforceTimeout && Number(elapsedMs) > Number(limitMs));
  const idx = Number(choiceIndex);
  const isCorrect = !timedOut && Number.isInteger(idx) && idx === q.correctIndex;
  return {
    ok: true,
    questionId: q.id,
    isCorrect,
    timedOut,
    correctIndex: q.correctIndex,
    canonicalCall: q.choices[q.correctIndex],
    explain: q.explain,
    formulaPills: [...q.formulaPills],
    principleRef: q.principleRef,
  };
}

function updateStreak(prevState, isCorrect) {
  const prev = prevState && typeof prevState === "object" ? prevState : {};
  const current = Math.max(0, Number(prev.current) || 0);
  const best = Math.max(current, Number(prev.best) || 0);
  const totalSolved = Math.max(0, Number(prev.totalSolved) || 0) + 1;
  const totalCorrect = Math.max(0, Number(prev.totalCorrect) || 0) + (isCorrect ? 1 : 0);
  const nextCurrent = isCorrect ? current + 1 : 0;
  const nextBest = Math.max(best, nextCurrent);
  return {
    current: nextCurrent,
    best: nextBest,
    totalSolved,
    totalCorrect,
    accuracyPct: Math.round((totalCorrect / totalSolved) * 100),
  };
}

// ── 3) 경쟁전 독립 배그 개념티어 7단계 + 16유형 배그 MBTI(BG-TI) ──────────────
// 주의: 기존 유료 상담 상품명과 100% 독립된 명칭(배그 개념티어 7단계)만 사용
const CONCEPT_TIERS = Object.freeze([
  { level: 1, code: "bronze", label: "개념 브론즈", minScore: 0, badge: "브론즈", tagline: "아직 ‘저기 저기!’가 먼저 튀어나오는 단계" },
  { level: 2, code: "silver", label: "개념 실버", minScore: 25, badge: "실버", tagline: "층수랑 연막은 아는데 급하면 까먹는 단계" },
  { level: 3, code: "gold", label: "개념 골드", minScore: 42, badge: "골드", tagline: "콜이 팀원 귀에 꽂히기 시작한 스쿼드 허리" },
  { level: 4, code: "platinum", label: "개념 플래티넘", minScore: 58, badge: "플래티넘", tagline: "같은 각 재피킹을 참을 줄 아는 실전파" },
  { level: 5, code: "crystal", label: "개념 크리스탈", minScore: 72, badge: "크리스탈", tagline: "교전 터져도 연막·위치 콜이 바로 나오는 손" },
  { level: 6, code: "diamond", label: "개념 다이아", minScore: 86, badge: "다이아", tagline: "아닌 각은 바로 버리고 점서클을 읽는 오더감" },
  { level: 7, code: "survivor", label: "개념 서바이버", minScore: 95, badge: "서바이버", tagline: "킬로그로 남은 적 세면서 노힐로 끝내는 괴물" },
]);

const BGTI_PROFILES = Object.freeze({
  CABR: { code: "CABR", title: "판 짜는 야전 오더", tagline: "콜로 판 짜다가 필요하면 본인이 먼저 문 따는 리더", bestPair: "FSIR", traits: ["먼저 싸움 검", "1선 진입", "메인 오더", "치킨이 목표"] },
  CABK: { code: "CABK", title: "트럭 운전 여포", tagline: "총소리 나면 핸들부터 꺾는 킬로그 도배 대장", bestPair: "CSIK", traits: ["총소리가 출발 신호", "돌격 엔트리", "들어가! 콜", "킬 맛에 삼"] },
  CAIR: { code: "CAIR", title: "말 없는 1선 해결사", tagline: "말은 짧게, 기절은 제일 먼저 띄우는 엔트리", bestPair: "FSBR", traits: ["싸움 감 좋음", "선기절 메이커", "팩트만 콜", "치킨 우선"] },
  CAIK: { code: "CAIK", title: "무소음 베릴 폭격기", tagline: "디코에선 조용한데 킬로그엔 이름 도배", bestPair: "CSBR", traits: ["합류 빠름", "근접 1선 돌파", "상태 콜만 짧게", "손맛 최우선"] },
  CSBR: { code: "CSBR", title: "뒷선 포탑 오더", tagline: "뒤에서 DMR 쏘면서 ‘연막 쳐, 지금 밀어’ 다 불러줌", bestPair: "FAIR", traits: ["외곽부터 정리", "포탑 지원", "메인 오더", "끝까지 생존"] },
  CSBK: { code: "CSBK", title: "화력 지원 포병", tagline: "포탑으로 고개 눌러놓고 ‘지금 밀어!’ 외치는 타입", bestPair: "CAIK", traits: ["압박 템포", "DMR 어시 장인", "공격 오더", "화력전 좋아함"] },
  CSIR: { code: "CSIR", title: "연막 자판기", tagline: "누가 기절하면 연막부터 깔리는 팀의 보험", bestPair: "CABR", traits: ["교전 백업", "연막 커버 담당", "실전 브리핑", "팀 치킨 우선"] },
  CSIK: { code: "CSIK", title: "카구팔 저격수", tagline: "위치 콜 하나 던지고 헤드 한 방으로 판 뒤집음", bestPair: "CABK", traits: ["교전 개입 좋아함", "중장거리 포탑", "핵심만 콜", "원샷 손맛"] },
  FABR: { code: "FABR", title: "서클 명당 선점러", tagline: "자기장 뜨자마자 명당 집 박고 들어오는 애 끊음", bestPair: "CSIR", traits: ["서클 선점 빠름", "집 공성 주도", "이동 핑 오더", "치킨 각 계산"] },
  FABK: { code: "FABK", title: "명당 매복 대장", tagline: "좋은 자리 먼저 잡고 지나가는 차 다 낚아먹음", bestPair: "FSIK", traits: ["다음 서클 예측", "기습 엔트리", "타이밍 돌격 콜", "매복 다킬"] },
  FAIR: { code: "FAIR", title: "오더 믿고 가는 행동대장", tagline: "가라면 가고 문 따라면 따는 스쿼드 1선", bestPair: "CSBR", traits: ["서클 따라 이동", "깔끔한 1선 진입", "정보 보고 성실", "정석 치킨"] },
  FAIK: { code: "FAIK", title: "명당 숨은 칼잡이", tagline: "중앙 집 구석에 숨었다가 들어오는 애 샷건으로 정리", bestPair: "FSBK", traits: ["자리 선점", "근접 마무리", "필요한 콜만", "교전 손맛"] },
  FSBR: { code: "FSBR", title: "점서클 운영 장인", tagline: "차 두 대 살리고 연막 아껴서 마지막 원까지 끌고 감", bestPair: "CAIR", traits: ["서클 먼저", "물자 관리", "운영 오더", "치킨율 높음"] },
  FSBK: { code: "FSBK", title: "고지대 포탑 사장님", tagline: "제일 높은 데 먼저 올라가서 밑에 싸움 다 주워 먹음", bestPair: "FAIK", traits: ["고지대 먼저", "DMR 화력", "집중 사격 오더", "포탑 딜러"] },
  FSIR: { code: "FSIR", title: "든든한 연막 포탑", tagline: "오더한 데 포탑 잠가두고 기절하면 연막길 까는 국밥 깐부", bestPair: "CABR", traits: ["안전 동선", "포탑 연막 장인", "실전 브리핑", "팀 치킨 1순위"] },
  FSIK: { code: "FSIK", title: "고지대 킬 줍는 명사수", tagline: "안전한 고지대에서 차분하게 콜하고 딸피 다 주워 먹음", bestPair: "FABK", traits: ["안전 자리", "후방 화력", "차분한 콜", "킬 손맛"] },
});

// 12문항 인터랙티브 진단:
//   - Q1~Q4: 배그 개념 판단력(0~100점 → 경쟁전 독립 7단계 배그 개념티어 산출)
//   - Q5~Q12: 배그 MBTI 4축(C/F, A/S, B/I, R/K 각 2문항 · 가중치 58/42로 동점 없이 16유형 확정)
const DIAGNOSTIC_QUESTIONS = Object.freeze([
  {
    id: "diag-01",
    section: "concept",
    title: "고지대 바위 뒤에서 한 대 맞았다",
    prompt: "팀원 하나 벌써 깎였고 적은 위쪽 바위 뒤, 무슨 총인지는 아직 몰라요. 제일 먼저 뭐 해요?",
    options: [
      { id: "a", label: "방금 그 바위에서 바로 다시 고개 내밀어 맞딜", conceptPoints: 4 },
      { id: "b", label: "숨어서 피만 채우고 아까 그 각 다시 보기", conceptPoints: 12 },
      { id: "c", label: "그 각은 버리고 연막 깔고 옆으로 돌면서 정보부터", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-02",
    section: "concept",
    title: "점서클이 우리 쪽, 고지대도 우리 거",
    prompt: "밑에 창고로 적 셋이 몰렸고 하나 기절시켰어요. 오더로 뭐라고 불러요?",
    options: [
      { id: "a", label: "“차 타! 섬광 들고 지금 창고 박자”", conceptPoints: 4 },
      { id: "b", label: "“둘만 내려가서 확킬 찍고 올라와”", conceptPoints: 12 },
      { id: "c", label: "“내려가지 마, 연막만 빼먹고 자기장이 태우게 두자”", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-03",
    section: "concept",
    title: "빨간 차 뒤에 반피 하나",
    prompt: "다치아 트렁크 쪽에 반피 하나가 숨었어요. 입에서 바로 나오는 콜은?",
    options: [
      { id: "a", label: "“차 뒤! 차 뒤에 개피! 빨리 와서 잡아!”", conceptPoints: 5 },
      { id: "b", label: "“북쪽 빨간 차 뒤에 하나 있어, 조심”", conceptPoints: 14 },
      { id: "c", label: "“북쪽 빨간 다치아 뒷범퍼 1명 반피, 연막 칠게 우측 봐줘”", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-04",
    section: "concept",
    title: "2:2 막판, 포탑이 하나 눕혔다",
    prompt: "나는 반피예요. 기절한 애는 바위 뒤로 기어가고 쟤네 팀원이 살리러 붙었어요. 어떻게 해요?",
    options: [
      { id: "a", label: "일단 바위 뒤에서 구상 감고 부스트까지 채우기", conceptPoints: 6 },
      { id: "b", label: "제자리에서 DMR로 확킬 날 때까지 쏘기", conceptPoints: 14 },
      { id: "c", label: "힐 안 하고 바로 붙어서 살리는 자리에 수류탄", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-05",
    section: "bgti",
    axis: "CF",
    weight: 58,
    title: "외곽에서 두 팀이 싸우는 중",
    prompt: "차도 있고 템도 넉넉해요. 솔직히 더 끌리는 쪽은?",
    options: [
      { id: "C", label: "총소리 나는 쪽 고지대 잡고 싸움 주워 먹기", letter: "C" },
      { id: "F", label: "싸움은 냅두고 비어 있는 서클 안 명당 집부터 먹기", letter: "F" },
    ],
  },
  {
    id: "diag-06",
    section: "bgti",
    axis: "CF",
    weight: 42,
    title: "파밍 막 끝낸 타이밍",
    prompt: "다음 움직임, 뭐가 더 내 스타일이에요?",
    options: [
      { id: "C", label: "옆에 떨어진 팀 털러 가면서 템 업그레이드", letter: "C" },
      { id: "F", label: "차 두 대랑 연막 챙겨서 다음 자기장 쪽으로 미리 이동", letter: "F" },
    ],
  },
  {
    id: "diag-07",
    section: "bgti",
    axis: "AS",
    weight: 58,
    title: "2층 집 밀기 직전",
    prompt: "스쿼드 넷이서 집 하나 밀어요. 내 자리는?",
    options: [
      { id: "A", label: "베릴이나 샷건 들고 계단 제일 먼저 올라가기", letter: "A" },
      { id: "S", label: "밖에서 창문 포탑 잡고 수류탄이랑 연막으로 길 열기", letter: "S" },
    ],
  },
  {
    id: "diag-08",
    section: "bgti",
    axis: "AS",
    weight: 42,
    title: "능선 대치 중 팀원이 기절",
    prompt: "그 순간 몸이 먼저 가는 쪽은?",
    options: [
      { id: "A", label: "쟤네 못 밀고 오게 앞으로 나가서 먼저 압박", letter: "A" },
      { id: "S", label: "바로 연막 깔고 뒤에서 커버 보면서 살리기", letter: "S" },
    ],
  },
  {
    id: "diag-09",
    section: "bgti",
    axis: "BI",
    weight: 58,
    title: "자기장이 멀리 튀었다",
    prompt: "디코에서 내 입에서 나오는 말은?",
    options: [
      { id: "B", label: "“차 타, 3번 핑 능선으로 10초 안에 붙자”", letter: "B" },
      { id: "I", label: "“오케이, 오른쪽에 차 한 대 지나감”", letter: "I" },
    ],
  },
  {
    id: "diag-10",
    section: "bgti",
    axis: "BI",
    weight: 42,
    title: "싸울지 뺄지 정하는 순간",
    prompt: "나랑 제일 잘 맞는 디코 분위기는?",
    options: [
      { id: "B", label: "내가 ‘들어가’ ‘빼’ 딱 찍어주는 게 편함", letter: "B" },
      { id: "I", label: "오더가 정하면 나는 몇 명, 피 얼마, 무슨 총인지 채워줌", letter: "I" },
    ],
  },
  {
    id: "diag-11",
    section: "bgti",
    axis: "RK",
    weight: 58,
    title: "오늘 막판, 제일 짜릿한 엔딩은?",
    prompt: "로비로 나올 때 더 기분 좋은 쪽은?",
    options: [
      { id: "R", label: "팀 5킬이어도 운영으로 깔끔하게 먹은 치킨", letter: "R" },
      { id: "K", label: "2등이어도 스쿼드 18킬 쓸어 담은 트럭 판", letter: "K" },
    ],
  },
  {
    id: "diag-12",
    section: "bgti",
    axis: "RK",
    weight: 42,
    title: "깐부 고를 때 제일 중요한 거",
    prompt: "같이 스쿼드 돌릴 사람한테 바라는 건?",
    options: [
      { id: "R", label: "킬 욕심 안 부리고 끝까지 치킨 각 보는 침착함", letter: "R" },
      { id: "K", label: "싸움 각 보이면 같이 화끈하게 붙어주는 깡", letter: "K" },
    ],
  },
]);

function conceptTierForScore(score) {
  const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  let picked = CONCEPT_TIERS[0];
  for (const tier of CONCEPT_TIERS) {
    if (s >= tier.minScore) picked = tier;
  }
  return picked;
}

function evaluateConceptAndBgti(answers) {
  const map = answers && typeof answers === "object" ? answers : {};
  let conceptScore = 0;
  let conceptAnswered = 0;

  const axisTotals = {
    CF: { primary: "C", secondary: "F", primaryScore: 0, totalWeight: 0 },
    AS: { primary: "A", secondary: "S", primaryScore: 0, totalWeight: 0 },
    BI: { primary: "B", secondary: "I", primaryScore: 0, totalWeight: 0 },
    RK: { primary: "R", secondary: "K", primaryScore: 0, totalWeight: 0 },
  };

  for (const q of DIAGNOSTIC_QUESTIONS) {
    const pickedId = map[q.id];
    const opt = q.options.find((o) => o.id === pickedId);
    if (q.section === "concept") {
      if (opt) {
        conceptScore += opt.conceptPoints;
        conceptAnswered++;
      }
    } else if (q.section === "bgti") {
      const bucket = axisTotals[q.axis];
      const w = q.weight || 50;
      bucket.totalWeight += w;
      if (opt && opt.letter === bucket.primary) {
        bucket.primaryScore += w;
      } else if (!opt) {
        bucket.primaryScore += Math.round(w / 2);
      }
    }
  }

  const axisPcts = {};
  const letters = [];
  for (const key of ["CF", "AS", "BI", "RK"]) {
    const b = axisTotals[key];
    const pct = b.totalWeight > 0 ? Math.round((b.primaryScore / b.totalWeight) * 100) : 50;
    const isPrimary = pct >= 50;
    letters.push(isPrimary ? b.primary : b.secondary);
    axisPcts[key] = {
      primaryLetter: b.primary,
      secondaryLetter: b.secondary,
      primaryPct: pct,
      dominantLetter: isPrimary ? b.primary : b.secondary,
      dominantPct: isPrimary ? pct : 100 - pct,
    };
  }

  const bgtiCode = letters.join("");
  const bgtiProfile = BGTI_PROFILES[bgtiCode] || BGTI_PROFILES.CABR;
  const conceptTier = conceptTierForScore(conceptScore);
  const certSuffix = `${bgtiCode}${String(conceptScore).padStart(2, "0")}`;

  return {
    conceptScore,
    conceptAnswered,
    conceptTier,
    certCode: `MRI-CT-2026-${certSuffix}`,
    bgtiCode,
    bgtiProfile,
    axes: axisPcts,
    shareText: [
      `[MRI 배그 개념티어 · BG-TI 진단 결과]`,
      `🏅 배그 개념티어: ${conceptTier.label} (${conceptScore}점 · 경쟁전 독립)`,
      `🧠 배그 MBTI: ${bgtiCode} — ${bgtiProfile.title}`,
      `💬 ${bgtiProfile.tagline}`,
      `🤝 찰떡 깐부 추천: ${bgtiProfile.bestPair} (${(BGTI_PROFILES[bgtiProfile.bestPair] || {}).title || ""})`,
      `👉 나도 1분 실전 브리핑 & 배그 MBTI 측정하기: https://mriacademy.gg/pubg-app`,
    ].join("\n"),
  };
}

// ── 4) 프라이버시 깐부 매칭 시드 (금지 필드 0개 · 수락 전 인게임 ID 마스킹 · Phase 6 스쿼드 중심) ──
const KKANBU_SEEDS = Object.freeze([
  {
    id: "kk-01",
    handle: "익명 #포탑장인_4K",
    server: "steam",
    conceptTierLevel: 6,
    conceptTierLabel: "개념 다이아",
    rankedBand: "다이아 구간",
    bgtiCode: "FSIR",
    styleTag: "포탑·연막 서폿",
    playStyle: "macro",
    playTime: "평일 밤 21~01시",
    micOn: true,
    micMode: "required",
    partyMode: "squad",
    squadFill: "2/4",
    needRoles: ["igl", "entry"],
    mannerTags: ["brief3s","mic_required","backup_smoke"],
    awayStatus: "online",
    intro: "오더 주시면 뒤에서 DMR 백업이랑 연막길 3단으로 깔아드려요. 실전 콜 지향합니다.",
    voiceRoomLabel: "🎧 깐부-#A8F2 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Kkanbu_Turret04",
  },
  {
    id: "kk-02",
    handle: "익명 #능선오더_9R",
    server: "kakao",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "크리스탈 구간",
    bgtiCode: "CABR",
    styleTag: "메인 오더·1선",
    playStyle: "balanced",
    playTime: "매일 밤 22~02시",
    micOn: true,
    micMode: "required",
    partyMode: "squad",
    squadFill: "2/4",
    needRoles: ["turret", "support"],
    mannerTags: ["order_pref","brief3s","mental_clean"],
    awayStatus: "online",
    intro: "차량 보존하면서 점서클 먼저 먹는 운영 좋아합니다. 화 안 내고 깔끔하게 브리핑해요.",
    voiceRoomLabel: "🎧 깐부-#C41B (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Kakao · Ridge_Order99",
  },
  {
    id: "kk-03",
    handle: "익명 #노힐수류탄_2M",
    server: "steam",
    conceptTierLevel: 7,
    conceptTierLabel: "개념 서바이버",
    rankedBand: "마스터 구간",
    bgtiCode: "CAIR",
    styleTag: "1선 엔트리·투척",
    playStyle: "combat",
    playTime: "주말 오후·밤",
    micOn: true,
    micMode: "required",
    partyMode: "duo",
    squadFill: "1/2",
    needRoles: ["igl"],
    mannerTags: ["brief3s","mic_required"],
    awayStatus: "afk_smoke",
    intro: "잠깐 담배 타임 중(🚬 자리비움) — 10분 뒤 복귀! 복귀 후 경쟁전 듀오/스쿼드 바로 돌려요.",
    voiceRoomLabel: "🎧 깐부-#S709 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Nade_Entry07",
  },
  {
    id: "kk-04",
    handle: "익명 #차량보존_7P",
    server: "kakao",
    conceptTierLevel: 4,
    conceptTierLabel: "개념 플래티넘",
    rankedBand: "플래티넘 구간",
    bgtiCode: "FSBR",
    styleTag: "서클 선점 오더",
    playStyle: "macro",
    playTime: "평일 저녁 20~23시",
    micOn: true,
    micMode: "optional",
    partyMode: "squad",
    squadFill: "3/4",
    needRoles: ["entry"],
    mannerTags: ["order_pref","mental_clean"],
    awayStatus: "online",
    intro: "킬 욕심보다 치킨 운영 위주! 1분 실전 브리핑 연습하면서 같이 티어 올릴 깐부 구해요.",
    voiceRoomLabel: "🎧 깐부-#P310 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Kakao · Circle_Safe7",
  },
  {
    id: "kk-05",
    handle: "익명 #베릴트럭_5K",
    server: "steam",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "다이아 구간",
    bgtiCode: "CABK",
    styleTag: "교전 주도·여포",
    playStyle: "combat",
    playTime: "심야 23~03시",
    micOn: true,
    micMode: "required",
    partyMode: "duo",
    squadFill: "1/2",
    needRoles: ["turret"],
    mannerTags: ["mic_required"],
    awayStatus: "in_game",
    intro: "총소리 나면 같이 붙어서 시원하게 교전할 깐부! 존버보다 합 맞춘 트럭 판 선호해요.",
    voiceRoomLabel: "🎧 깐부-#K902 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Beryl_Truck5",
  },
  {
    id: "kk-06",
    handle: "익명 #연막타이밍_3S",
    server: "kakao",
    conceptTierLevel: 3,
    conceptTierLabel: "개념 골드",
    rankedBand: "골드 구간",
    bgtiCode: "CSIR",
    styleTag: "백업·브리핑 집중",
    playStyle: "balanced",
    playTime: "평일 밤 21~24시",
    micOn: false,
    micMode: "listen_only",
    partyMode: "duo",
    squadFill: "1/2",
    needRoles: ["igl", "entry"],
    mannerTags: ["backup_smoke","mental_clean"],
    awayStatus: "online",
    intro: "지금은 듣코(핑+채팅) 위주지만 연막·포탑 백업 성실하게 맞춰요. 매너 게임 지향!",
    voiceRoomLabel: "🎧 깐부-#G215 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Kakao · Smoke_Sync3",
  },
  {
    id: "kk-07",
    handle: "익명 #정석진입_1F",
    server: "steam",
    conceptTierLevel: 4,
    conceptTierLabel: "개념 플래티넘",
    rankedBand: "플래티넘 구간",
    bgtiCode: "FAIR",
    styleTag: "1선 진입·오더 수행",
    playStyle: "combat",
    playTime: "평일 밤 22~01시",
    micOn: true,
    micMode: "optional",
    partyMode: "squad",
    squadFill: "2/4",
    needRoles: ["igl", "turret"],
    mannerTags: ["brief3s", "mental_clean"],
    awayStatus: "online",
    intro: "오더 콜 들으면 바로 1선 들어가요. 방위 숫자로 말해 주시면 제일 편합니다.",
    voiceRoomLabel: "🎧 깐부-#F118 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Entry_Fair1",
  },
  {
    id: "kk-08",
    handle: "익명 #연막벽_6B",
    server: "kakao",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "다이아 구간",
    bgtiCode: "CSBR",
    styleTag: "백업 오더·연막벽",
    playStyle: "balanced",
    playTime: "주말 낮·밤",
    micOn: true,
    micMode: "required",
    partyMode: "squad",
    squadFill: "3/4",
    needRoles: ["entry", "support"],
    mannerTags: ["backup_smoke", "brief3s", "mic_required"],
    awayStatus: "afk_smoke",
    intro: "잠깐 자리비움 중이에요. 연막벽·소생 커버 담당으로 같이 치킨 노리실 분 구해요.",
    voiceRoomLabel: "🎧 깐부-#B604 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Kakao · Smoke_Wall6",
  },
]);

const BGTI_BEST_PAIR = Object.freeze(
  Object.fromEntries(Object.values(BGTI_PROFILES).map((p) => [p.code, p.bestPair]))
);

// A/S 보완(+10), B/I 보완(+10), R/K 일치(+8), C/F 일치(+3) · 찰떡 페어 97 — 정본은 pubg-app-bank.js
function computeBgtiCompatibility(myCode, partnerCode) {
  return BANK.bgtiCompatibility(myCode, partnerCode, BGTI_BEST_PAIR);
}

// Phase 6: BG-TI 궁합도(%) + 한 줄 케미 설명
function describeBgtiChemistry(myCode, partnerCode) {
  return BANK.describeBgtiChemistry(myCode, partnerCode, BGTI_BEST_PAIR);
}

// Phase 2 궁합: BG-TI + 매너/브리핑 스타일 태그(오더↔백업 보완 · 오더 충돌 · 마이크 필수 조건)
function computeKkanbuMatch(me, partner) {
  return BANK.computeKkanbuMatch(me, partner, BGTI_BEST_PAIR);
}

function normalizeMannerTags(raw) {
  const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
  const out = [];
  for (const t of list) {
    const k = String(t || "").trim();
    if (BANK.MANNER_TAG_KEYS.includes(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

function filterKkanbuList(list, {
  minTier = 0, axisFilter = "all", micOnly = false, blockedIds = [], myBgti = "CABR",
  myTags = [], myMicOn = true, requireTags = [], hideAway = false,
  partyMode = "all", needRole = "all",
  server = "all", micMode = "all", playStyle = "all",
} = {}) {
  const blocked = new Set(blockedIds);
  const mine = normalizeMannerTags(myTags);
  const required = normalizeMannerTags(requireTags);
  const mode = BANK.normalizePartyMode(partyMode, "all");
  const roleKey = BANK.SQUAD_ROLE_KEYS.includes(String(needRole || "").toLowerCase())
    ? String(needRole).toLowerCase()
    : "all";
  const srvFilter = BANK.normalizeKkanbuServer(server, "all");
  const micFilter = BANK.normalizeKkanbuMicMode(micMode, "all");
  const styleFilter = BANK.normalizeKkanbuPlayStyle(playStyle, "all");
  return list
    .filter((item) => !blocked.has(item.id))
    .filter((item) => item.conceptTierLevel >= Number(minTier || 0))
    .filter((item) => {
      const itemServer = BANK.normalizeKkanbuServer(item.server, "steam");
      return srvFilter === "all" ? true : itemServer === srvFilter;
    })
    .filter((item) => {
      const itemMicMode = BANK.normalizeKkanbuMicMode(item.micMode, item.micOn === false ? "listen_only" : "required");
      if (micFilter !== "all" && itemMicMode !== micFilter) return false;
      if (micOnly && item.micOn !== true) return false;
      return true;
    })
    .filter((item) => {
      const itemStyle = BANK.normalizeKkanbuPlayStyle(item.playStyle, "balanced");
      return styleFilter === "all" ? true : itemStyle === styleFilter;
    })
    .filter((item) => (!hideAway ? true : item.awayStatus !== "afk_smoke"))
    .filter((item) => (mode === "all" ? true : (item.partyMode || "squad") === mode))
    .filter((item) => (roleKey === "all" ? true : (item.needRoles || []).includes(roleKey)))
    .filter((item) => required.every((t) => (item.mannerTags || []).includes(t)))
    .map((item) => {
      const itemServer = BANK.normalizeKkanbuServer(item.server, "steam");
      const itemMicMode = BANK.normalizeKkanbuMicMode(item.micMode, item.micOn === false ? "listen_only" : "required");
      const itemStyle = BANK.normalizeKkanbuPlayStyle(item.playStyle, "balanced");
      const match = computeKkanbuMatch({ bgti: myBgti, tags: mine, micOn: myMicOn }, item);
      const chem = describeBgtiChemistry(myBgti, item.bgtiCode);
      const recruitCopy = BANK.buildSquadRecruitCopy(item, { myBgti, compatPct: match.pct });
      const inviteCardCopy = BANK.buildSquadInviteCard({
        ...item,
        server: itemServer,
        micMode: itemMicMode,
        playStyle: itemStyle,
      }, { myBgti, compatPct: match.pct });
      return {
        ...item,
        server: itemServer,
        serverLabel: BANK.KKANBU_SERVER_LABELS[itemServer] || "스팀",
        micMode: itemMicMode,
        micModeLabel: BANK.KKANBU_MIC_LABELS[itemMicMode] || "마이크 필수",
        playStyle: itemStyle,
        playStyleLabel: BANK.KKANBU_PLAY_STYLE_LABELS[itemStyle] || "밸런스",
        partyMode: item.partyMode || "squad",
        squadFill: item.squadFill || ((item.partyMode || "squad") === "duo" ? "1/2" : "2/4"),
        needRoles: [...(item.needRoles || [])],
        compatibilityPct: match.pct,
        matchReasons: match.reasons,
        chemistryLine: chem.line,
        chemistrySummary: chem.summary,
        chemistryTier: chem.tier,
        recruitCopy,
        inviteCardCopy,
      };
    })
    .filter((item) => {
      if (!axisFilter || axisFilter === "all") return true;
      if (axisFilter === "best") return item.compatibilityPct >= 90;
      return item.bgtiCode.includes(axisFilter);
    })
    .sort((a, b) => b.compatibilityPct - a.compatibilityPct);
}

// ── 5) 30초 퀵 복기 코칭 피드백 생성 & 인터랙티브 전자책 챕터 ───────────────
function generateQuickReviewCoachLine({ phase, tags = [], mapLabel = "에란겔" } = {}) {
  const tagSet = new Set(tags);
  if (tagSet.has("재피킹주의")) {
    return `${mapLabel} ${phase || "중반"} 교전, 상대 총 확인도 안 하고 같은 각 재피킹하면 그대로 헤드 맞아요. 연막 깔고 각부터 바꿔 봐요.`;
  }
  if (tagSet.has("서클운영")) {
    return "유리한 서클에선 내려가서 킬 먹는 것보다 쟤네 연막이랑 힐템 빼먹는 게 이겨요. 고지대는 끝까지 쥐고 있어요.";
  }
  if (tagSet.has("연막·투척")) {
    return "연막은 던지고 2~3초 꽉 찼을 때 뛰어요. 기절 띄웠으면 노힐로 수류탄 거리까지 붙는 것도 같이 생각해 봐요.";
  }
  if (tagSet.has("콜·소통")) {
    return "어디 → 몇 명, 피 얼마 → 내가 뭐 할지. 한숨 빼고 핵심만 끊어 말하면 포탑이 훨씬 빨리 붙어요.";
  }
  if (tagSet.has("차량보존")) {
    return "후반 차는 움직이는 벽이에요. 능선 뒤에 바퀴 가리게 바짝 붙여 세우면 다음 서클까지 타고 가요.";
  }
  return `${mapLabel} ${phase || "교전"} 복기 저장 완료. 다음 판은 싸우기 전 실전 콜이랑 연막 먼저 던지기, 이 두 개만 신경 써 봐요.`;
}

// 인터랙티브 서바이버 교과서 — Phase 2 정본 3개 챕터(읽기 → 체크리스트 → 중간 퀴즈 → 다음 장 해금)
//   본문·체크리스트·퀴즈 정답은 pubg-app-bank.js SURVIVOR_BOOK 이 정본이다.
const EBOOK_CHAPTERS = BANK.SURVIVOR_BOOK;

function gradeEbookChapter(chapterId, progress) {
  const ch = EBOOK_CHAPTERS.find((c) => c.id === String(chapterId || ""));
  if (!ch) return { ok: false, error: "chapter_not_found" };
  const res = BANK.evaluateChapterProgress(ch, progress);
  return {
    ok: true,
    ...res,
    explains: ch.quiz.map((q) => ({ id: q.id, correctIndex: q.correctIndex, explain: q.explain })),
  };
}

// ── 7) 무료 vs Pro 수익화 · 프라이버시 정책 정본 (Phase 1 얼리액세스 무료 개방) ──
const PLAN_POLICY = Object.freeze({
  phase: "phase1_early_access",
  earlyAccessOpen: true,
  billingSdkConnected: false,
  externalCheckoutLinks: false,
  bannerBadge: "🎉 Phase 1 얼리액세스 무료 개방 중",
  bannerCopy: "현재 앱 내 결제(IAP) 미연동 얼리액세스 기간으로 Pro 예정 기능을 무료로 먼저 체험할 수 있어요.",
  privacyGuarantee: "아이디 기본 비공개 보호(쌍방 수락 시 공개)는 무료·Pro 구분 없이 영구 무료 기본 보호로 유지됩니다.",
  limits: Object.freeze({
    dailyFreeBriefingSets: 1,
    dailyFreeBriefingCount: 5,
    freeDiagnosticRuns: 1,
    dailyFreeKkanbuRequestsMin: 1,
    dailyFreeKkanbuRequestsMax: 3,
    communityUnlimitedFree: true,
    communityWriteFree: true,
    communityCommentFree: true,
    communityLikeFree: true,
    ignPrivateByDefaultFree: true,
  }),
  tiers: Object.freeze([
    Object.freeze({
      code: "free",
      title: "무료 기본",
      badge: "🆓 영구 무료",
      monthlyBandLabel: "월 0원 · 영구 무료",
      statusLabel: "가입 즉시 기본 제공",
      highlights: Object.freeze([
        Object.freeze({ tag: "커뮤니티", text: "커뮤니티 글쓰기·공감·댓글 100% 무료 (브리핑 제보 · 복기 질문 · 깐부 후기)" }),
        Object.freeze({ tag: "프라이버시", text: "인게임 아이디 기본 비공개 (무료 보호 · 쌍방 수락 시 공개)" }),
        Object.freeze({ tag: "1분 브리핑", text: "데일리 1분 실전 브리핑 퀴즈 일일 1세트 (5문항)" }),
        Object.freeze({ tag: "진단", text: "경쟁전 독립 배그 개념티어 · 16유형 배그 MBTI 1회 진단" }),
        Object.freeze({ tag: "깐부 매칭", text: "하루 1~3회 프라이버시 깐부 매칭 신청 & 임시 음성방 연결" }),
      ]),
    }),
    Object.freeze({
      code: "pro",
      title: "MRI Pro 구독",
      badge: "💎 얼리액세스 무료 개방",
      monthlyBandLabel: "월 3,900원 · 연 29,900원 예정",
      statusLabel: "Phase 1 무료 체험 · 정식 도입 시 Google Play 인앱 구독",
      highlights: Object.freeze([
        Object.freeze({ tag: "무제한 훈련", text: "무제한 1분 실전 브리핑 훈련 & 개인 오답노트 자동 복습", phaseLabel: "Phase 1 무료 개방" }),
        Object.freeze({ tag: "전 맵 분석", text: "에란겔·미라마·태이고·론도 전 맵 약점 분석 리포트", phaseLabel: "Phase 1 무료 개방" }),
        Object.freeze({ tag: "전자책", text: "MRI 서바이버 인터랙티브 전자책 풀버전 무제한 열람", phaseLabel: "Phase 1 무료 개방" }),
        Object.freeze({ tag: "정밀 매칭", text: "나한테 매칭 신청한 유저 미리 보기 · 정밀 티어/MBTI 필터 · 직접 연락 무제한", phaseLabel: "Phase 2 예정" }),
      ]),
    }),
  ]),
  urls: Object.freeze({
    privacyPath: "/privacy.html",
    accountDeletePath: "/privacy.html#account-delete",
    termsPath: "/terms.html",
  }),
});

// ── 8) 커뮤니티 피드 — 공감 · 글쓰기 · 댓글 100% 무료 (Phase 2) ──────────────
//   말머리: 브리핑 제보 / 복기 질문 / 깐부 후기 · 신고(사유 4종) · 작성자 차단(UGC 스토어 심사 필수)
//   신원: 로그인 없이 기기별 임의 열쇠(viewerKey)만 받는다. 응답에는 열쇠 원문을 절대 싣지 않고
//         열쇠 해시 앞 4자리로 만든 익명 표시명(authorHandle)과 mine/likedByMe 불리언만 내려보낸다.
//   영속화: filePath 를 주면 JSON 파일에 원자적으로 저장(tmp → rename), 없으면 메모리 모드.
//   서로 다른 3명이 신고하면 운영 검토 전까지 자동 숨김.
const nodeFs = require("node:fs");
const nodePath = require("node:path");
const nodeCrypto = require("node:crypto");

const COMMUNITY_CATEGORY_KEYS = BANK.COMMUNITY_CATEGORIES.map((c) => c.key);
const COMMUNITY_REASON_KEYS = BANK.COMMUNITY_REPORT_REASONS.map((r) => r.key);
const COMMUNITY_MAX_POSTS = 500;
const COMMUNITY_MAX_COMMENTS_PER_POST = 200;
const COMMUNITY_MIN_INTERVAL_MS = 15_000;

const COMMUNITY_SAMPLE_POSTS = Object.freeze([
  {
    id: "cp-sample-1",
    category: "brief_report",
    title: "“내 2시”라고 했다가 팀원이 반대쪽 봄",
    body: "시계 방향은 말하는 사람 기준이라 팀원마다 다르게 들린다는 걸 이번에 체감했어요. 상단 나침반 숫자로 바꾸니까 바로 고개가 같이 돌아가네요. 방위 045 능선 2명 이런 식으로요.",
    createdAt: "2026-12-02T09:00:00.000Z",
  },
  {
    id: "cp-sample-2",
    category: "review_q",
    title: "저지대 바위에서 재피킹하다 기절, 뭐가 문제였을까요",
    body: "미라마 5페이즈, 바위 뒤에서 한 번 쏘고 같은 자리로 다시 나갔다가 단발에 머리 맞았습니다. 연막이 1개 있었는데 먼저 깔았어야 했는지 궁금해요.",
    createdAt: "2026-12-02T09:10:00.000Z",
  },
  {
    id: "cp-sample-3",
    category: "kkanbu_review",
    title: "오더 ↔ 백업 조합으로 처음 치킨",
    body: "저는 오더 선호, 깐부는 백업/연막 태그였는데 역할이 안 겹쳐서 콜 충돌이 없었어요. 연막벽 타이밍을 ‘고’ 신호로 맞춘 게 컸습니다.",
    createdAt: "2026-12-02T09:20:00.000Z",
  },
]);

function isValidViewerKey(key) {
  return typeof key === "string" && /^[A-Za-z0-9_-]{12,64}$/.test(key);
}

function viewerHandle(viewerKey) {
  const h = nodeCrypto.createHash("sha256").update(`mri-pubg-community:${viewerKey}`).digest("hex");
  return `익명 #${h.slice(0, 4).toUpperCase()}`;
}

function emptyCommunityState(seed) {
  const posts = seed
    ? COMMUNITY_SAMPLE_POSTS.map((p) => ({
        ...p,
        authorKey: "",
        authorHandle: "MRI 운영팀 예시",
        isSample: true,
        likes: [],
        comments: [],
        reports: [],
        deleted: false,
      }))
    : [];
  return { version: 1, seq: 0, posts, blocks: {} };
}

function createCommunityStore({ filePath = null, now = () => Date.now(), seed = true } = {}) {
  let state = null;

  function load() {
    if (filePath && nodeFs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(nodeFs.readFileSync(filePath, "utf8"));
        if (parsed && Array.isArray(parsed.posts)) {
          return { version: 1, seq: Number(parsed.seq) || 0, posts: parsed.posts, blocks: parsed.blocks || {} };
        }
      } catch {
        // 손상된 파일은 덮어쓰지 않고 메모리 시드로 시작한다(운영자가 파일을 확인할 수 있게)
        return emptyCommunityState(seed);
      }
    }
    return emptyCommunityState(seed);
  }

  function persist() {
    if (!filePath) return;
    nodeFs.mkdirSync(nodePath.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    nodeFs.writeFileSync(tmp, JSON.stringify(state), "utf8");
    nodeFs.renameSync(tmp, filePath);
  }

  state = load();

  function nextId(prefix) {
    state.seq += 1;
    return `${prefix}-${now().toString(36)}-${state.seq.toString(36)}`;
  }

  function isHidden(item) {
    return item.deleted === true || new Set((item.reports || []).map((r) => r.viewerKey)).size >= BANK.COMMUNITY_LIMITS.autoHideReports;
  }

  function blockedFor(viewerKey) {
    return new Set((viewerKey && state.blocks[viewerKey]) || []);
  }

  function viewComment(c, viewerKey) {
    return {
      id: c.id,
      authorHandle: c.authorHandle,
      body: c.body,
      createdAt: c.createdAt,
      mine: Boolean(viewerKey) && c.authorKey === viewerKey,
    };
  }

  function viewPost(p, viewerKey) {
    const blocked = blockedFor(viewerKey);
    const comments = (p.comments || []).filter((c) => !isHidden(c) && !blocked.has(c.authorHandle));
    const cat = BANK.COMMUNITY_CATEGORIES.find((c) => c.key === p.category);
    return {
      id: p.id,
      category: p.category,
      categoryLabel: cat ? cat.label : p.category,
      title: p.title,
      body: p.body,
      authorHandle: p.authorHandle,
      isSample: p.isSample === true,
      createdAt: p.createdAt,
      likeCount: (p.likes || []).length,
      likedByMe: Boolean(viewerKey) && (p.likes || []).includes(viewerKey),
      mine: Boolean(viewerKey) && p.authorKey === viewerKey,
      commentCount: comments.length,
      comments: comments.map((c) => viewComment(c, viewerKey)),
    };
  }

  function findPost(postId) {
    return state.posts.find((p) => p.id === String(postId || "") && !isHidden(p)) || null;
  }

  function list({ viewerKey = "", category = "all", limit = 50 } = {}) {
    const blocked = blockedFor(viewerKey);
    const cat = COMMUNITY_CATEGORY_KEYS.includes(category) ? category : "all";
    const max = Math.max(1, Math.min(100, Number(limit) || 50));
    return state.posts
      .filter((p) => !isHidden(p))
      .filter((p) => !blocked.has(p.authorHandle))
      .filter((p) => cat === "all" || p.category === cat)
      // 운영팀 예시 글은 항상 실제 글 아래에 둔다
      .sort((a, b) => (a.isSample === true) - (b.isSample === true) || String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, max)
      .map((p) => viewPost(p, viewerKey));
  }

  function createPost({ viewerKey, category, title, body } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    if (!COMMUNITY_CATEGORY_KEYS.includes(category)) return { ok: false, error: "invalid_category" };
    const cleanTitle = BANK.sanitizeUgcText(title, BANK.COMMUNITY_LIMITS.titleMax).replace(/\n+/g, " ");
    const cleanBody = BANK.sanitizeUgcText(body, BANK.COMMUNITY_LIMITS.bodyMax);
    if (cleanTitle.length < 2) return { ok: false, error: "title_too_short" };
    if (cleanBody.length < 5) return { ok: false, error: "body_too_short" };
    const last = state.posts.filter((p) => p.authorKey === viewerKey).map((p) => Date.parse(p.createdAt) || 0);
    if (last.length && now() - Math.max(...last) < COMMUNITY_MIN_INTERVAL_MS) return { ok: false, error: "too_fast" };
    const post = {
      id: nextId("cp"),
      category,
      title: cleanTitle,
      body: cleanBody,
      authorKey: viewerKey,
      authorHandle: viewerHandle(viewerKey),
      isSample: false,
      createdAt: new Date(now()).toISOString(),
      likes: [],
      comments: [],
      reports: [],
      deleted: false,
    };
    state.posts.push(post);
    const live = state.posts.filter((p) => !p.isSample);
    if (live.length > COMMUNITY_MAX_POSTS) {
      const drop = new Set(live.slice(0, live.length - COMMUNITY_MAX_POSTS).map((p) => p.id));
      state.posts = state.posts.filter((p) => !drop.has(p.id));
    }
    persist();
    return { ok: true, post: viewPost(post, viewerKey) };
  }

  function toggleLike({ viewerKey, postId } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const post = findPost(postId);
    if (!post) return { ok: false, error: "post_not_found" };
    post.likes = post.likes || [];
    const idx = post.likes.indexOf(viewerKey);
    if (idx >= 0) post.likes.splice(idx, 1); else post.likes.push(viewerKey);
    persist();
    return { ok: true, likedByMe: idx < 0, likeCount: post.likes.length };
  }

  function addComment({ viewerKey, postId, body } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const post = findPost(postId);
    if (!post) return { ok: false, error: "post_not_found" };
    const cleanBody = BANK.sanitizeUgcText(body, BANK.COMMUNITY_LIMITS.commentMax);
    if (cleanBody.length < 1) return { ok: false, error: "body_too_short" };
    post.comments = post.comments || [];
    if (post.comments.length >= COMMUNITY_MAX_COMMENTS_PER_POST) return { ok: false, error: "comments_full" };
    const comment = {
      id: nextId("cc"),
      authorKey: viewerKey,
      authorHandle: viewerHandle(viewerKey),
      body: cleanBody,
      createdAt: new Date(now()).toISOString(),
      reports: [],
      deleted: false,
    };
    post.comments.push(comment);
    persist();
    return { ok: true, comment: viewComment(comment, viewerKey), commentCount: post.comments.filter((c) => !isHidden(c)).length };
  }

  function report({ viewerKey, targetType, targetId, reason } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    if (!COMMUNITY_REASON_KEYS.includes(reason)) return { ok: false, error: "invalid_reason" };
    let target = null;
    if (targetType === "post") {
      target = state.posts.find((p) => p.id === String(targetId || "")) || null;
    } else if (targetType === "comment") {
      for (const p of state.posts) {
        const c = (p.comments || []).find((x) => x.id === String(targetId || ""));
        if (c) { target = c; break; }
      }
    } else {
      return { ok: false, error: "invalid_target_type" };
    }
    if (!target) return { ok: false, error: "target_not_found" };
    target.reports = target.reports || [];
    if (!target.reports.some((r) => r.viewerKey === viewerKey)) {
      target.reports.push({ viewerKey, reason, at: new Date(now()).toISOString() });
    }
    persist();
    return { ok: true, hiddenNow: isHidden(target) };
  }

  function block({ viewerKey, targetHandle } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const handle = String(targetHandle || "").slice(0, 40);
    if (!/^익명 #[0-9A-F]{4}$/.test(handle)) return { ok: false, error: "invalid_target" };
    if (handle === viewerHandle(viewerKey)) return { ok: false, error: "cannot_block_self" };
    const cur = new Set(state.blocks[viewerKey] || []);
    cur.add(handle);
    state.blocks[viewerKey] = [...cur].slice(-200);
    persist();
    return { ok: true, blockedCount: state.blocks[viewerKey].length };
  }

  function unblockAll({ viewerKey } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    delete state.blocks[viewerKey];
    persist();
    return { ok: true, blockedCount: 0 };
  }

  // 내 글 내리기 — 숨김 처리(소프트 삭제)만 한다. 신고 이력 보존을 위해 파일에서 지우지 않는다.
  function removeOwnPost({ viewerKey, postId } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const post = state.posts.find((p) => p.id === String(postId || ""));
    if (!post || post.authorKey !== viewerKey) return { ok: false, error: "post_not_found" };
    post.deleted = true;
    persist();
    return { ok: true };
  }

  function getPost({ viewerKey = "", postId } = {}) {
    const post = findPost(postId);
    if (!post || blockedFor(viewerKey).has(post.authorHandle)) return null;
    return viewPost(post, viewerKey);
  }

  function blockedHandles(viewerKey) {
    return isValidViewerKey(viewerKey) ? [...blockedFor(viewerKey)] : [];
  }

  // 계정·데이터 삭제(Apple 5.1.1(v) · Google Play 데이터 삭제) — 이 기기 열쇠가 남긴 글 · 댓글 · 공감 · 신고 · 차단 목록을 완전히 지운다.
  //   신고로 숨겨진 남의 글은 숨김 상태를 그대로 두고(신고 기록만 지움 → 숨김이 풀리지 않도록 hidden 고정) 내 흔적만 걷어 낸다.
  function eraseViewer({ viewerKey } = {}) {
    if (!isValidViewerKey(viewerKey)) return { ok: false, error: "invalid_viewer" };
    const erased = { posts: 0, comments: 0, likes: 0, reports: 0, blocks: 0 };
    const keep = [];
    for (const p of state.posts) {
      if (p.authorKey === viewerKey && p.isSample !== true) { erased.posts += 1; continue; }
      const before = (p.likes || []).length;
      p.likes = (p.likes || []).filter((k) => k !== viewerKey);
      erased.likes += before - p.likes.length;
      const wasHidden = isHidden(p);
      const rBefore = (p.reports || []).length;
      p.reports = (p.reports || []).filter((r) => r.viewerKey !== viewerKey);
      erased.reports += rBefore - p.reports.length;
      if (wasHidden && !isHidden(p)) p.deleted = true;
      const cBefore = (p.comments || []).length;
      p.comments = (p.comments || []).filter((c) => c.authorKey !== viewerKey);
      erased.comments += cBefore - p.comments.length;
      for (const c of p.comments) {
        const hid = isHidden(c);
        const n = (c.reports || []).length;
        c.reports = (c.reports || []).filter((r) => r.viewerKey !== viewerKey);
        erased.reports += n - c.reports.length;
        if (hid && !isHidden(c)) c.deleted = true;
      }
      keep.push(p);
    }
    state.posts = keep;
    if (state.blocks[viewerKey]) { erased.blocks = state.blocks[viewerKey].length; delete state.blocks[viewerKey]; }
    persist();
    return { ok: true, erased };
  }

  return { list, createPost, toggleLike, addComment, report, block, unblockAll, removeOwnPost, viewerHandle, blockedHandles, getPost, eraseViewer };
}

module.exports = {
  FORBIDDEN_EXACT_KEYS,
  FORBIDDEN_STEMS,
  CONTRACT_KEY_EXCEPTIONS,
  ForbiddenFieldError,
  normalizeKey,
  isForbiddenKey,
  assertNoForbiddenKeys,
  guarded,
  BRIEFING_SEED_QUESTIONS,
  gradeBriefingAnswer,
  updateStreak,
  CONCEPT_TIERS,
  BGTI_PROFILES,
  DIAGNOSTIC_QUESTIONS,
  conceptTierForScore,
  evaluateConceptAndBgti,
  KKANBU_SEEDS,
  computeBgtiCompatibility,
  describeBgtiChemistry,
  computeKkanbuMatch,
  normalizeMannerTags,
  filterKkanbuList,
  generateQuickReviewCoachLine,
  EBOOK_CHAPTERS,
  gradeEbookChapter,
  PLAN_POLICY,
  BANK,
  COMMUNITY_SAMPLE_POSTS,
  isValidViewerKey,
  viewerHandle,
  createCommunityStore,
  COOK_CONFIG: BANK.COOK_CONFIG,
  COOK_MODES: BANK.COOK_MODES,
  COOK_GRADES: BANK.COOK_GRADES,
  evaluateGrenadeCook: BANK.evaluateGrenadeCook,
  normalizeCookStats: BANK.normalizeCookStats,
  recordCookAttempt: BANK.recordCookAttempt,
  formatCookShare: BANK.formatCookShare,
  SENS_DPI_PRESETS: BANK.SENS_DPI_PRESETS,
  SENS_SCOPES: BANK.SENS_SCOPES,
  SENS_BANDS: BANK.SENS_BANDS,
  SENS_PRESETS: BANK.SENS_PRESETS,
  SENS_DEFAULT: BANK.SENS_DEFAULT,
  pubgConvertedSensitivity: BANK.pubgConvertedSensitivity,
  normalizeSensInput: BANK.normalizeSensInput,
  classifySensitivityBand: BANK.classifySensitivityBand,
  computePubgSensitivity: BANK.computePubgSensitivity,
  formatSensitivityShare: BANK.formatSensitivityShare,
  VOICE_DRILL_CONFIG: BANK.VOICE_DRILL_CONFIG,
  VOICE_AXIS_LABELS: BANK.VOICE_AXIS_LABELS,
  VOICE_ELEMENT_LABELS: BANK.VOICE_ELEMENT_LABELS,
  VOICE_DRILL_SCENARIOS: BANK.VOICE_DRILL_SCENARIOS,
  classifyBriefingPace: BANK.classifyBriefingPace,
  TACTICAL_60S_CONFIG: BANK.TACTICAL_60S_CONFIG,
  TACTICAL_60S_SCENARIOS: BANK.TACTICAL_60S_SCENARIOS,
  gradeTactical60sDecision: BANK.gradeTactical60sDecision,
  normalizeTactical60sStats: BANK.normalizeTactical60sStats,
  recordTactical60sAttempt: BANK.recordTactical60sAttempt,
  buildCoachingDeepLink: BANK.buildCoachingDeepLink,
  coachingBridgeCopy: BANK.coachingBridgeCopy,
  matchCalloutsInTranscript: BANK.matchCalloutsInTranscript,
  gradeVoiceBriefing: BANK.gradeVoiceBriefing,
  normalizeVoiceStats: BANK.normalizeVoiceStats,
  recordVoiceAttempt: BANK.recordVoiceAttempt,
  STATS_WEAKNESS_PATTERNS: BANK.STATS_WEAKNESS_PATTERNS,
  buildDemoStatsMatches: BANK.buildDemoStatsMatches,
  analyzePubgStatsDiagnosis: BANK.analyzePubgStatsDiagnosis,
  GLOSSARY_SITUATIONS: BANK.GLOSSARY_SITUATIONS,
  GLOSSARY_COMMUNITY_PACKS: BANK.GLOSSARY_COMMUNITY_PACKS,
  filterGlossaryPacks: BANK.filterGlossaryPacks,
  sanitizeGlossaryEntry: BANK.sanitizeGlossaryEntry,
  normalizeGlossaryDeck: BANK.normalizeGlossaryDeck,
  formatGlossaryPackShare: BANK.formatGlossaryPackShare,
  formatCustomDeckShare: BANK.formatCustomDeckShare,
  KKANBU_VOICE_INVITE_URL: BANK.KKANBU_VOICE_INVITE_URL,
  KKANBU_SERVERS: BANK.KKANBU_SERVERS,
  KKANBU_SERVER_LABELS: BANK.KKANBU_SERVER_LABELS,
  KKANBU_MIC_MODES: BANK.KKANBU_MIC_MODES,
  KKANBU_MIC_LABELS: BANK.KKANBU_MIC_LABELS,
  KKANBU_PLAY_STYLES: BANK.KKANBU_PLAY_STYLES,
  KKANBU_PLAY_STYLE_LABELS: BANK.KKANBU_PLAY_STYLE_LABELS,
  normalizeKkanbuServer: BANK.normalizeKkanbuServer,
  normalizeKkanbuMicMode: BANK.normalizeKkanbuMicMode,
  normalizeKkanbuPlayStyle: BANK.normalizeKkanbuPlayStyle,
  buildSquadInviteCard: BANK.buildSquadInviteCard,
  TACTICAL_4MAP_CONFIG: BANK.TACTICAL_4MAP_CONFIG,
  TACTICAL_4MAP_SCENARIOS: BANK.TACTICAL_4MAP_SCENARIOS,
  filterTactical4MapScenarios: BANK.filterTactical4MapScenarios,
  gradeTactical4MapAnswer: BANK.gradeTactical4MapAnswer,
  normalizeTactical4MapState: BANK.normalizeTactical4MapState,
  recordTactical4MapAttempt: BANK.recordTactical4MapAttempt,
  toggleTactical4MapBookmark: BANK.toggleTactical4MapBookmark,
  SQUAD_CHALLENGE_CONFIG: BANK.SQUAD_CHALLENGE_CONFIG,
  pickSquadChallengeQuestions: BANK.pickSquadChallengeQuestions,
  challengeQuestionById: BANK.challengeQuestionById,
  encodeSquadChallenge: BANK.encodeSquadChallenge,
  decodeSquadChallenge: BANK.decodeSquadChallenge,
  buildSquadChallengeShareUrl: BANK.buildSquadChallengeShareUrl,
  compareSquadChallenge: BANK.compareSquadChallenge,
  SETTINGS_DIARY_SCHEMA: BANK.SETTINGS_DIARY_SCHEMA,
  SETTINGS_DIARY_DEFAULTS: BANK.SETTINGS_DIARY_DEFAULTS,
  SETTINGS_DIARY_FIELD_LABELS: BANK.SETTINGS_DIARY_FIELD_LABELS,
  formatKstDateTime: BANK.formatKstDateTime,
  normalizeSettingsDiaryProfile: BANK.normalizeSettingsDiaryProfile,
  computeSettingsDiff: BANK.computeSettingsDiff,
  normalizeSettingsDiaryState: BANK.normalizeSettingsDiaryState,
  saveSettingsDiarySnapshot: BANK.saveSettingsDiarySnapshot,
  exportSettingsDiaryJson: BANK.exportSettingsDiaryJson,
  importSettingsDiaryJson: BANK.importSettingsDiaryJson,
  TACTICAL_MEDIA_VIEW_MODES: BANK.TACTICAL_MEDIA_VIEW_MODES,
  TACTICAL_MEDIA_MANIFEST_FALLBACK: BANK.TACTICAL_MEDIA_MANIFEST_FALLBACK,
  isSafeLocalMediaPath: BANK.isSafeLocalMediaPath,
  resolveTacticalScenarioMedia: BANK.resolveTacticalScenarioMedia,
  SOUND_DRILL_CONFIG: BANK.SOUND_DRILL_CONFIG,
  SOUND_DRILL_SCENARIOS: BANK.SOUND_DRILL_SCENARIOS,
  gradeSoundDrillAnswer: BANK.gradeSoundDrillAnswer,
  normalizeSoundDrillState: BANK.normalizeSoundDrillState,
  recordSoundDrillAttempt: BANK.recordSoundDrillAttempt,
  WEEKLY_DAY_LABELS: BANK.WEEKLY_DAY_LABELS,
  WEEKLY_GOAL_PRESETS: BANK.WEEKLY_GOAL_PRESETS,
  WEEKLY_REPORT_DEFAULTS: BANK.WEEKLY_REPORT_DEFAULTS,
  getKstWeekDates: BANK.getKstWeekDates,
  normalizeWeeklyReportState: BANK.normalizeWeeklyReportState,
  markWeeklyAttendance: BANK.markWeeklyAttendance,
  updateWeeklyGoal: BANK.updateWeeklyGoal,
  summarizeWeeklyReport: BANK.summarizeWeeklyReport,
  EDPI_MURI_RECOMMENDED: BANK.EDPI_MURI_RECOMMENDED,
  EDPI_DIAG_TIERS: BANK.EDPI_DIAG_TIERS,
  diagnosePubgEdpi: BANK.diagnosePubgEdpi,
  buildEdpiDiaryNote: BANK.buildEdpiDiaryNote,
};
