"use strict";
// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그 성장 · 3초 브리핑 퀴즈 · 개념티어(7단계) · 배그 MBTI(BG-TI 16유형) · 깐부 매칭 · 전자책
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

// ── 2) 실전 3초 브리핑 퀴즈 문항 — 공유 뱅크(pubg-app-bank.js) 정본 34문항 ─────────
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
  { level: 1, code: "bronze", label: "개념 브론즈", minScore: 0, badge: "브론즈", tagline: "방위각과 기본 엄폐 콜부터 다지는 입문 운영가" },
  { level: 2, code: "silver", label: "개념 실버", minScore: 25, badge: "실버", tagline: "건물 층수·연막 기초를 실전에 옮기는 성장형 플레이어" },
  { level: 3, code: "gold", label: "개념 골드", minScore: 42, badge: "골드", tagline: "민기님 3초 브리핑 공식과 차량 보존을 익힌 스쿼드 핵심" },
  { level: 4, code: "platinum", label: "개념 플래티넘", minScore: 58, badge: "플래티넘", tagline: "화기 식별 후 재피킹 통제와 포탑 분담이 되는 실전파" },
  { level: 5, code: "crystal", label: "개념 크리스탈", minScore: 72, badge: "크리스탈", tagline: "급박한 교전 3초 안에 투척·포탑 요구를 꽂는 상위 뇌지컬" },
  { level: 6, code: "diamond", label: "개념 다이아", minScore: 86, badge: "다이아", tagline: "3인칭 각 손절과 점서클 물자 고갈 운영을 설계하는 오더급" },
  { level: 7, code: "survivor", label: "개념 서바이버", minScore: 95, badge: "서바이버", tagline: "킬로그 역산·노힐 투척 마감까지 완벽히 읽는 상위 1% 뇌지컬" },
]);

const BGTI_PROFILES = Object.freeze({
  CABR: { code: "CABR", title: "치킨 설계 야전사령관", tagline: "3초 콜로 판을 짜고 필요할 때 1선 각까지 여는 육각형 리더", bestPair: "FSIR", traits: ["선제 교전 리드", "1선 진입 판단", "명확한 오더", "최종 치킨 집착"] },
  CABK: { code: "CABK", title: "트럭 운전 여포 대장", tagline: "총소리 나는 곳으로 스쿼드를 몰고 들어가 킬로그를 도배하는 선봉장", bestPair: "CSIK", traits: ["공격적 템포", "돌격 엔트리", "과감한 교전 콜", "고딜·다킬 쾌감"] },
  CAIR: { code: "CAIR", title: "침착한 1선 해결사", tagline: "말은 3초 팩트만 남기고 선기절로 치킨 발판을 만드는 실속 엔트리", bestPair: "FSBR", traits: ["교전 개입 감각", "초탄 기절 메이킹", "간결한 팩트 콜", "안정 치킨 지향"] },
  CAIK: { code: "CAIK", title: "무소음 베릴 폭격기", tagline: "오디오 낭비 없이 1선에서 각 벌리고 연쇄 기절을 뽑는 피지컬 에이스", bestPair: "CSBR", traits: ["빠른 교전 합류", "근접 1선 돌파", "짧은 상태 브리핑", "교전 손맛 최우선"] },
  CSBR: { code: "CSBR", title: "전장 조율 포탑 지휘관", tagline: "교전 각을 넓히면서도 뒤에서 DMR·연막 오더로 팀을 살리는 사령탑", bestPair: "FAIR", traits: ["외곽 정리 템포", "포탑·투척 지원", "안정적 메인 오더", "높은 생존률"] },
  CSBK: { code: "CSBK", title: "화력 유도 전술 포병", tagline: "적 숨통을 죄는 포탑 사격과 공격 오더로 킬 포인트를 휩쓰는 전략가", bestPair: "CAIK", traits: ["교전 압박 템포", "DMR 킬 어시스트", "공격적 오더", "고화력 교전 선호"] },
  CSIR: { code: "CSIR", title: "철벽 연막 백업 요원", tagline: "교전 중에도 정확한 3초 정보와 타이밍 연막으로 전멸을 막는 수호자", bestPair: "CABR", traits: ["적극 교전 지원", "완벽한 커버·연막", "정밀 3초 브리핑", "팀 치킨 헌신"] },
  CSIK: { code: "CSIK", title: "카구팔 저격 스나이퍼", tagline: "깔끔한 위치 콜과 장거리 헤드샷 한 방으로 교전 구도를 부수는 저격수", bestPair: "CABK", traits: ["교전 개입 선호", "중장거리 포탑", "핵심 팩트 콜", "시원한 킬 캐치"] },
  FABR: { code: "FABR", title: "서클 선점 돌격 설계사", tagline: "중앙 명당을 먼저 꽂고 들어오는 적을 1선에서 끊어내는 치킨 머신", bestPair: "CSIR", traits: ["빠른 서클 선점", "집 공성 주도", "동선 핀 오더", "치킨 확률 극대화"] },
  FABK: { code: "FABK", title: "명당 습격 기습 대장", tagline: "좋은 자리를 빠르게 선점해 지나가는 팀을 전부 낚아먹는 매복 리더", bestPair: "FSIK", traits: ["서클 예측 이동", "선제 급습 엔트리", "타이밍 돌격 콜", "매복 다킬 지향"] },
  FAIR: { code: "FAIR", title: "정석 운영 행동대장", tagline: "오더의 동선을 100% 신뢰하고 집 돌파 1선에서 임무를 완수하는 정예", bestPair: "CSBR", traits: ["서클 중심 동선", "깔끔한 1선 진입", "3초 정보 보고", "정석 치킨 지향"] },
  FAIK: { code: "FAIK", title: "숨은 명당 암살자", tagline: "조용히 중앙 요충지에 숨어 들어온 적을 근접전으로 정리하는 해결사", bestPair: "FSBK", traits: ["효율적 자리 선점", "근접 1선 마무리", "필요한 콜만 전달", "시원한 교전 선호"] },
  FSBR: { code: "FSBR", title: "서바이버 점서클 마에스트로", tagline: "차량·물자·킬로그 역산으로 엔드게임까지 한 치 오차 없이 설계하는 두뇌", bestPair: "CAIR", traits: ["최우선 서클 선점", "포탑·물자 관리", "정교한 운영 오더", "압도적 치킨율"] },
  FSBK: { code: "FSBK", title: "고지대 포탑 통제관", tagline: "최고의 고지대를 선점해 사방 교전을 포탑 화력으로 쓸어 담는 통제자", bestPair: "FAIK", traits: ["고지대 우선 확보", "DMR 화력 투사", "집중 사격 오더", "고딜 포탑 플레이"] },
  FSIR: { code: "FSIR", title: "든든한 치킨 수호 포탑", tagline: "오더에 맞춰 포탑 각을 잠그고 기절 팀원에게 연막길을 여는 1티어 깐부", bestPair: "CABR", traits: ["안정 서클 동선", "포탑·연막 장인", "정밀 3초 브리핑", "팀 치킨 1순위"] },
  FSIK: { code: "FSIK", title: "원거리 킬 스틸 명사수", tagline: "안전한 고지대 자리에서 침착한 브리핑과 고딜 포탑으로 킬을 쌓는 명사수", bestPair: "FABK", traits: ["안전 자리 선점", "후방 화력 지원", "차분한 정보 전달", "고딜·킬 쾌감"] },
});

// 12문항 인터랙티브 진단:
//   - Q1~Q4: 배그 개념 판단력(0~100점 → 경쟁전 독립 7단계 배그 개념티어 산출)
//   - Q5~Q12: 배그 MBTI 4축(C/F, A/S, B/I, R/K 각 2문항 · 가중치 58/42로 동점 없이 16유형 확정)
const DIAGNOSTIC_QUESTIONS = Object.freeze([
  {
    id: "diag-01",
    section: "concept",
    title: "저지대 3:4 교전, 상대 총기 미확인 상태",
    prompt: "팀원 1명이 먼저 깎였고 상대가 고지대 바위 뒤에 있습니다. 가장 먼저 선택할 판단은?",
    options: [
      { id: "a", label: "같은 바위 옆으로 바로 재피킹해 맞딜로 1명 눕힌다", conceptPoints: 4 },
      { id: "b", label: "잠깐 숨어 체력만 채우고 다시 같은 각을 본다", conceptPoints: 12 },
      { id: "c", label: "재피킹을 끊고 연막·사각 동선으로 정보부터 확보한다", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-02",
    section: "concept",
    title: "P7 점서클 고지대 4인 완전체 선점",
    prompt: "아래 창고에 적 3명이 서클 밖으로 몰렸고 1명을 기절시켰습니다. 당신의 오더는?",
    options: [
      { id: "a", label: "차량에 전부 타서 섬광 던지고 지금 바로 창고를 민다", conceptPoints: 4 },
      { id: "b", label: "1~2명만 내려가 확킬을 찍고 돌아오게 한다", conceptPoints: 12 },
      { id: "c", label: "고지대를 지키며 연막·회복 물자를 빼고 서클로 태워 죽인다", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-03",
    section: "concept",
    title: "교전 중 적 위치 3초 브리핑",
    prompt: "다치아 뒤쪽(트렁크)에 반피 적 1명을 봤을 때 가장 먼저 입에서 나오는 콜은?",
    options: [
      { id: "a", label: "“거기 차 뒤에 한 명 개피야 빨리 와서 잡아줘!”", conceptPoints: 5 },
      { id: "b", label: "“북쪽 빨간 차 뒤에 한 명 있어, 조심해”", conceptPoints: 14 },
      { id: "c", label: "“북쪽 빨간 다치아 뒷범퍼 1명 반피, 내 앞 연막 칠게 우측 봐줘”", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-04",
    section: "concept",
    title: "P8 2:2 엔드게임, 내가 반피지만 포탑이 적 1명 기절",
    prompt: "적이 바위 뒤로 기어가고 상대가 살리려는 기색이 보입니다. 최적 행동은?",
    options: [
      { id: "a", label: "안전하게 바위 뒤에서 구상과 부스트를 끝까지 감는다", conceptPoints: 6 },
      { id: "b", label: "제자리에서 DMR만 쏘며 확킬이 나길 기다린다", conceptPoints: 14 },
      { id: "c", label: "구상을 생략하고 폭 사거리까지 즉시 붙어 수류탄으로 끝낸다", conceptPoints: 25 },
    ],
  },
  {
    id: "diag-05",
    section: "bgti",
    axis: "CF",
    weight: 58,
    title: "3페이즈 외곽, 앞 두 팀이 교전 중일 때",
    prompt: "차가 있고 물자도 충분합니다. 본능적으로 끌리는 선택은?",
    options: [
      { id: "C", label: "총소리 난 쪽 고지대를 잡아 킬 로그를 줍고 외곽을 넓힌다", letter: "C" },
      { id: "F", label: "교전을 피해 지금 비어 있는 서클 중앙 명당 집부터 선점한다", letter: "F" },
    ],
  },
  {
    id: "diag-06",
    section: "bgti",
    axis: "CF",
    weight: 42,
    title: "1페이즈 파밍을 막 끝낸 시점",
    prompt: "다음 움직임으로 더 편하게 느껴지는 템포는?",
    options: [
      { id: "C", label: "근처 낙하 팀 동선을 끊고 싸워가며 장비를 업그레이드한다", letter: "C" },
      { id: "F", label: "차량 2대와 투척물을 먼저 챙겨 다음 자기장을 예측 이동한다", letter: "F" },
    ],
  },
  {
    id: "diag-07",
    section: "bgti",
    axis: "AS",
    weight: 58,
    title: "집 공성 직전, 내 손에 먼저 드는 무기",
    prompt: "4인 스쿼드가 2층 집을 밀어야 합니다. 가장 자신 있는 역할은?",
    options: [
      { id: "A", label: "베릴·샷건 들고 1선으로 붙어 계단 각을 열고 선기절을 만든다", letter: "A" },
      { id: "S", label: "뒤에서 창문 포탑 각을 잠그고 수류탄·연막길로 진입을 연다", letter: "S" },
    ],
  },
  {
    id: "diag-08",
    section: "bgti",
    axis: "AS",
    weight: 42,
    title: "능선 대치 중 팀원 1명이 기절했을 때",
    prompt: "순간적으로 내가 맡고 싶은 포지션은?",
    options: [
      { id: "A", label: "상대가 밀고 못 오게 앞으로 각을 벌려 선제 압박을 건다", letter: "A" },
      { id: "S", label: "즉시 연막을 뿌리고 안전한 각에서 소생·후방 커버를 책임진다", letter: "S" },
    ],
  },
  {
    id: "diag-09",
    section: "bgti",
    axis: "BI",
    weight: 58,
    title: "자기장이 크게 튀어 이동해야 할 때",
    prompt: "스쿼드 음성방에서 내가 주로 맡는 말의 형태는?",
    options: [
      { id: "B", label: "“차 타, 3번 핀 능선으로 10초 안에 붙자” 동선과 타이밍을 정한다", letter: "B" },
      { id: "I", label: "“오케이, 오른쪽 차 1대 이동 체크” 정밀 팩트 브리핑으로 돕는다", letter: "I" },
    ],
  },
  {
    id: "diag-10",
    section: "bgti",
    axis: "BI",
    weight: 42,
    title: "교전 개시와 후퇴를 결정하는 순간",
    prompt: "팀 호흡이 가장 잘 맞는 소통 방식은?",
    options: [
      { id: "B", label: "내가 진입·손절 시그널을 명확하게 찍어 팀 템포를 통일한다", letter: "B" },
      { id: "I", label: "오더 방향에 맞춰 적 인원·체력·화기 정보를 3초 콜로 채워준다", letter: "I" },
    ],
  },
  {
    id: "diag-11",
    section: "bgti",
    axis: "RK",
    weight: 58,
    title: "오늘 마지막 판, 가장 기분 좋은 엔딩은?",
    prompt: "한 판을 마치고 로비로 나올 때 더 짜릿한 결과는?",
    options: [
      { id: "R", label: "팀 합계 5킬이어도 빈틈없는 운영으로 깔끔하게 먹은 치킨", letter: "R" },
      { id: "K", label: "아쉽게 2등이어도 스쿼드 합계 18킬 넘게 쓸어 담은 교전 트럭 판", letter: "K" },
    ],
  },
  {
    id: "diag-12",
    section: "bgti",
    axis: "RK",
    weight: 42,
    title: "깐부를 고를 때 더 중요하게 보는 기준",
    prompt: "함께 듀오·스쿼드를 돌릴 파트너에게 바라는 우선순위는?",
    options: [
      { id: "R", label: "무리한 킬 욕심 없이 끝까지 치킨 각을 지키는 침착한 운영", letter: "R" },
      { id: "K", label: "싸움 각이 보이면 화끈하게 같이 붙어주는 시원한 교전 합", letter: "K" },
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
      `👉 나도 3초 브리핑 & 배그 MBTI 측정하기: https://mriacademy.gg/pubg-app`,
    ].join("\n"),
  };
}

// ── 4) 프라이버시 깐부 매칭 시드 (금지 필드 0개 · 수락 전 인게임 ID 마스킹) ──
const KKANBU_SEEDS = Object.freeze([
  {
    id: "kk-01",
    handle: "익명 #포탑장인_4K",
    conceptTierLevel: 6,
    conceptTierLabel: "개념 다이아",
    rankedBand: "다이아 구간",
    bgtiCode: "FSIR",
    styleTag: "포탑·연막 서폿",
    playTime: "평일 밤 21~01시",
    micOn: true,
    mannerTags: ["brief3s","mic_required","backup_smoke"],
    awayStatus: "online",
    intro: "오더 주시면 뒤에서 DMR 백업이랑 연막길 3단으로 깔아드려요. 3초 콜 지향합니다.",
    voiceRoomLabel: "🎧 깐부-#A8F2 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Kkanbu_Turret04",
  },
  {
    id: "kk-02",
    handle: "익명 #능선오더_9R",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "크리스탈 구간",
    bgtiCode: "CABR",
    styleTag: "메인 오더·1선",
    playTime: "매일 밤 22~02시",
    micOn: true,
    mannerTags: ["order_pref","brief3s","mental_clean"],
    awayStatus: "online",
    intro: "차량 보존하면서 점서클 먼저 먹는 운영 좋아합니다. 화 안 내고 깔끔하게 브리핑해요.",
    voiceRoomLabel: "🎧 깐부-#C41B (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Ridge_Order99",
  },
  {
    id: "kk-03",
    handle: "익명 #노힐수류탄_2M",
    conceptTierLevel: 7,
    conceptTierLabel: "개념 서바이버",
    rankedBand: "마스터 구간",
    bgtiCode: "CAIR",
    styleTag: "1선 엔트리·투척",
    playTime: "주말 오후·밤",
    micOn: true,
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
    conceptTierLevel: 4,
    conceptTierLabel: "개념 플래티넘",
    rankedBand: "플래티넘 구간",
    bgtiCode: "FSBR",
    styleTag: "서클 선점 오더",
    playTime: "평일 저녁 20~23시",
    micOn: true,
    mannerTags: ["order_pref","mental_clean"],
    awayStatus: "online",
    intro: "킬 욕심보다 치킨 운영 위주! 민기님 3초 브리핑 연습하면서 같이 티어 올릴 깐부 구해요.",
    voiceRoomLabel: "🎧 깐부-#P310 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Circle_Safe7",
  },
  {
    id: "kk-05",
    handle: "익명 #베릴트럭_5K",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "다이아 구간",
    bgtiCode: "CABK",
    styleTag: "교전 주도·여포",
    playTime: "심야 23~03시",
    micOn: true,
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
    conceptTierLevel: 3,
    conceptTierLabel: "개념 골드",
    rankedBand: "골드 구간",
    bgtiCode: "CSIR",
    styleTag: "백업·브리핑 집중",
    playTime: "평일 밤 21~24시",
    micOn: false,
    mannerTags: ["backup_smoke","mental_clean"],
    awayStatus: "online",
    intro: "지금은 듣코(핑+채팅) 위주지만 연막·포탑 백업 성실하게 맞춰요. 매너 게임 지향!",
    voiceRoomLabel: "🎧 깐부-#G215 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Smoke_Sync3",
  },
  {
    id: "kk-07",
    handle: "익명 #정석진입_1F",
    conceptTierLevel: 4,
    conceptTierLabel: "개념 플래티넘",
    rankedBand: "플래티넘 구간",
    bgtiCode: "FAIR",
    styleTag: "1선 진입·오더 수행",
    playTime: "평일 밤 22~01시",
    micOn: true,
    mannerTags: ["brief3s", "mental_clean"],
    awayStatus: "online",
    intro: "오더 콜 들으면 바로 1선 들어가요. 방위 숫자로 말해 주시면 제일 편합니다.",
    voiceRoomLabel: "🎧 깐부-#F118 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Entry_Fair1",
  },
  {
    id: "kk-08",
    handle: "익명 #연막벽_6B",
    conceptTierLevel: 5,
    conceptTierLabel: "개념 크리스탈",
    rankedBand: "다이아 구간",
    bgtiCode: "CSBR",
    styleTag: "백업 오더·연막벽",
    playTime: "주말 낮·밤",
    micOn: true,
    mannerTags: ["backup_smoke", "brief3s", "mic_required"],
    awayStatus: "afk_smoke",
    intro: "잠깐 자리비움 중이에요. 연막벽·소생 커버 담당으로 같이 치킨 노리실 분 구해요.",
    voiceRoomLabel: "🎧 깐부-#B604 (4인 스쿼드 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Smoke_Wall6",
  },
]);

const BGTI_BEST_PAIR = Object.freeze(
  Object.fromEntries(Object.values(BGTI_PROFILES).map((p) => [p.code, p.bestPair]))
);

// A/S 보완(+10), B/I 보완(+10), R/K 일치(+8), C/F 일치(+3) · 찰떡 페어 97 — 정본은 pubg-app-bank.js
function computeBgtiCompatibility(myCode, partnerCode) {
  return BANK.bgtiCompatibility(myCode, partnerCode, BGTI_BEST_PAIR);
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
} = {}) {
  const blocked = new Set(blockedIds);
  const mine = normalizeMannerTags(myTags);
  const required = normalizeMannerTags(requireTags);
  return list
    .filter((item) => !blocked.has(item.id))
    .filter((item) => item.conceptTierLevel >= Number(minTier || 0))
    .filter((item) => (!micOnly ? true : item.micOn === true))
    .filter((item) => (!hideAway ? true : item.awayStatus !== "afk_smoke"))
    .filter((item) => required.every((t) => (item.mannerTags || []).includes(t)))
    .map((item) => {
      const match = computeKkanbuMatch({ bgti: myBgti, tags: mine, micOn: myMicOn }, item);
      return { ...item, compatibilityPct: match.pct, matchReasons: match.reasons };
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
    return `${mapLabel} ${phase || "중반"} 교전에서 상대 SR 확인 전 같은 각 재피킹은 기절 확률이 가장 높아요. 원칙 #1대로 투척물로 시야부터 끊고 각을 바꿔 보세요.`;
  }
  if (tagSet.has("서클운영")) {
    return `유리한 서클에서는 킬 욕심 돌진보다 적의 연막·회복 물자를 빼는 게 핵심이에요. 원칙 #2에 따라 고지대 주도권을 끝까지 유지해 보세요.`;
  }
  if (tagSet.has("연막·투척")) {
    return `연막은 던진 뒤 2.5~3초 완전히 퍼진 타이밍에 이동해야 안전해요. 기절 직후에는 노힐 폭 거리 진입 각도 함께 체크해 보세요.`;
  }
  if (tagSet.has("콜·소통")) {
    return `민기님 3초 공식(어디 → 인원·피격 → 내 행동·요구)으로 감정어를 빼고 3초 안에 끊어 말하면 팀 포탑 합류 속도가 2배 빨라져요.`;
  }
  if (tagSet.has("차량보존")) {
    return `후반부 차량은 이동식 방패예요. 능선 사각에 앞/뒷범퍼 방향을 맞춰 바짝 붙여 세우면 바퀴 손실 없이 다음 서클을 탈 수 있어요.`;
  }
  return `${mapLabel} ${phase || "교전"} 복기가 저장됐어요. 다음 판에서는 교전 전 3초 브리핑과 투척물 선투입 한 가지만 의식해 보세요.`;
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
        Object.freeze({ tag: "3초 브리핑", text: "데일리 3초 브리핑 퀴즈 일일 1세트 (5문항)" }),
        Object.freeze({ tag: "진단", text: "경쟁전 독립 배그 개념티어 · 16유형 배그 MBTI 1회 진단" }),
        Object.freeze({ tag: "깐부 매칭", text: "하루 1~3회 프라이버시 깐부 매칭 신청 & 임시 음성방 연결" }),
      ]),
    }),
    Object.freeze({
      code: "pro",
      title: "MRI Pro 구독",
      badge: "💎 얼리액세스 무료 개방",
      monthlyBandLabel: "월 4,900~7,900원 예정",
      statusLabel: "Phase 1 무료 체험 · 정식 도입 시 Google Play 인앱 구독",
      highlights: Object.freeze([
        Object.freeze({ tag: "무제한 훈련", text: "무제한 3초 브리핑 훈련 & 개인 오답노트 자동 복습", phaseLabel: "Phase 1 무료 개방" }),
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
};
