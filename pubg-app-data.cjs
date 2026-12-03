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

// ── 2) 실전 3초 브리핑 퀴즈 시드 데이터 (15문항 · 민기님 3초 공식 + PRD 정본) ──
const BRIEFING_SEED_QUESTIONS = Object.freeze([
  {
    id: "bq-01",
    mapTag: "에란겔 · 차량 엄폐 근접전",
    mapKey: "erangel",
    sourceTag: "민기님 브리핑 원칙 · 차량 범퍼",
    category: "bumper",
    svgPreset: "car_bumper",
    badLabel: "당황한 팀원의 9초 콜",
    badQuote: "“야 저기 차 뒤에 한 명 있어! 아니 차 앞인가 뒤인가 아무튼 빨간 차 뒤에 반피야 빨리 쏴!”",
    prompt: "빨간 다치아 뒤쪽(트렁크 방향)에 적이 웅크렸을 때 3초 정본 브리핑은?",
    choices: [
      "“저기 빨간 차 뒤에 적 있어! 나 피 없으니까 누가 빨리 잡아줘”",
      "“북쪽 빨간 다치아 뒷범퍼 1명 반피! 나 좌측 각 벌릴게 우측만 잠가줘”",
      "“차량 엄폐 적 1명 확인, 앞쪽인지 뒤쪽인지는 모르겠는데 헤드 노려”",
      "“빨간 차 쪽으로 수류탄 아무 데나 두 개만 던져줘 제발”",
    ],
    correctIndex: 1,
    explain: "차량 엄폐 적은 ‘차 뒤’라고 하면 시점에 따라 앞/뒤가 헷갈립니다. 앞범퍼(엔진)·뒷범퍼(트렁크)로 고정해 콜해야 팀원 크로스헤어가 0.3초 안에 붙습니다.",
    formulaPills: ["① 어디: 북쪽 빨간 다치아 뒷범퍼", "② 상태: 1명 반피", "③ 행동: 좌측 각 벌림·우측 잠금 요청"],
    principleRef: 1,
  },
  {
    id: "bq-02",
    mapTag: "미라마 · P5 능선 바위 교전",
    mapKey: "miramar",
    sourceTag: "민기님 3초 공식 · 능선 시계방향",
    category: "ridge",
    svgPreset: "ridge_clock",
    badLabel: "오디오를 막는 11초 당황 콜",
    badQuote: "“아 거기 오른쪽 언덕 바위 뒤에 아까 걔네 두 명인데 한 명 피 많이 깠어! 나 피 없는데 어떡해 살려줘!”",
    prompt: "방위 210 능선 첫 바위에 2명(우측 반피 Kar98)이 있을 때 3초 정본 콜은?",
    choices: [
      "“거기 바위 뒤 두 명! 한 명 개피니까 전부 지금 당장 뛰어!”",
      "“210 능선 첫 바위 2명, 우측 반피 카구팔! 내 앞 연막 칠게 포탑만 봐줘”",
      "“아까 우리 쏘던 애들 능선에 있어, 나 구상 감을 때까지 쏘지 마”",
      "“오른쪽 위에 스나이퍼 있어 조심해, 나 뒤로 뺄게 알아서 해”",
    ],
    correctIndex: 1,
    explain: "‘내 기준 오른쪽·거기’와 감정 호소를 버리고 [방위·지형 + 인원·화기·피격 + 내 행동·포탑 요구] 3요소를 3초 안에 압축해 화력을 즉시 연결합니다.",
    formulaPills: ["① 어디: 210 능선 첫 바위", "② 상태: 2명(1반피·Kar98)", "③ 요구: 연막 칠게 포탑 유지"],
    principleRef: 1,
  },
  {
    id: "bq-03",
    mapTag: "에란겔 · 2층 빨간집 시가전",
    mapKey: "erangel",
    sourceTag: "민기님 브리핑 원칙 · 2층 창문",
    category: "window",
    svgPreset: "two_story_window",
    badLabel: "팀원을 헷갈리게 하는 창문 콜",
    badQuote: "“앞에 집 위층 창문에서 나 쏘고 있어! 거기 창문 봐봐 거기!”",
    prompt: "정면 파란 2층집 2층 왼쪽 창문에서 Mini14를 쏘는 적 1명을 알리는 3초 콜은?",
    choices: [
      "“앞집 위에 적 있어! 창문 몇 개 있으니까 하나씩 다 체크해”",
      "“파란집 2층 정면 좌측 창문 1명 미니! 머리 한 발 맞췄어 연막 치고 붙을게”",
      "“2층 건물 옥상인가 창문인가에서 DMR 쏘는데 엄청 아파”",
      "“나 지금 창문에서 맞았어 일단 다들 집 안으로 숨어”",
    ],
    correctIndex: 1,
    explain: "건물 브리핑은 [건물 색/별칭 → 층수 → 바라보는 기준 좌/중/우 창문] 순으로 말해야 포탑이 첫 줌에 바로 머리를 잡습니다.",
    formulaPills: ["① 어디: 파란집 2층 좌측 창문", "② 상태: 1명 Mini14·헤드1", "③ 행동: 연막 후 근접 진입"],
    principleRef: 4,
  },
  {
    id: "bq-04",
    mapTag: "태이고 · P6 개활지 횡단",
    mapKey: "taego",
    sourceTag: "민기님 브리핑 원칙 · 연막 타이밍",
    category: "smoke",
    svgPreset: "smoke_timing",
    badLabel: "연막 안 피었는데 출발하는 실수 콜",
    badQuote: "“야 연막 던졌어 빨리 건너와! 아 왜 아직 안 터졌지 나 맞았어!”",
    prompt: "기절 팀원을 살리거나 개활지를 건널 때, 연막 타이밍을 맞추는 3초 정본 콜은?",
    choices: [
      "“연막 던졌으니까 보이면 알아서 눈치껏 건너와”",
      "“앞 개활지 연막 2개 투척, 3초 뒤 퍼지면 동시 횡단! 우측 능선 견제해줘”",
      "“연막 하나뿐인데 그냥 뛰어가면서 던질게 기도하자”",
      "“일단 다 뛰고 맞으면 그때 연막 깔아줘”",
    ],
    correctIndex: 1,
    explain: "연막은 투척 직후가 아니라 2.5~3초 뒤 시야가 완전히 가려질 때 이동해야 합니다. 개수·대기 초·견제 방향을 함께 불러야 횡단 사고가 0건이 됩니다.",
    formulaPills: ["① 어디: 앞 개활지", "② 상태: 연막 2개·3초 전개", "③ 요구: 동시 횡단·우측 견제"],
    principleRef: 1,
  },
  {
    id: "bq-05",
    mapTag: "에란겔 · P7 점서클 (4:1:3)",
    mapKey: "erangel",
    sourceTag: "11/29 에란겔 1,048딜 복기 정본",
    category: "circle",
    svgPreset: "hard_shift_circle",
    badLabel: "1등 눈앞에서 2등으로 미끄러지는 뇌절 콜",
    badQuote: "“야 저 밑에 창고 한 명 기절시켰어! 차 타고 섬광 던져서 지금 다 밀어버리자!”",
    prompt: "이미 점서클 고지대를 4명이 온전히 쥐고 있을 때, 서바이버 정석 3초 오더는?",
    choices: [
      "“차량 2대로 나눠서 창고 양문으로 지금 바로 박자”",
      "“내려가지 마! 창고 입구 연막·물자만 빼고 서클로 태워 죽이자”",
      "“혼자 내려가서 확킬만 찍고 연막 치고 다시 올라올게”",
      "“총 쏘지 말고 창고 애들 나올 때까지 엎드려 숨어 있자”",
    ],
    correctIndex: 1,
    explain: "서바이버 원칙 #2: 유리한 점서클 고지대에서 킬 욕심으로 선돌진하다 섬광이 빗나가면 연쇄 전멸합니다. 적의 연막·회복을 빼며 서클로 말려 죽이는 게 정석입니다.",
    formulaPills: ["① 상황: 점서클 고지대 4인 독점", "② 금지: 킬 욕심 차량 돌진", "③ 정석: 물자 소모·서클 압박"],
    principleRef: 2,
  },
  {
    id: "bq-06",
    mapTag: "미라마 · P8 엔드게임 2:2",
    mapKey: "miramar",
    sourceTag: "11/27 미라마 10K 치킨 VOD",
    category: "grenade",
    svgPreset: "no_heal_nade",
    badLabel: "1초 망설임으로 찬스를 놓치는 콜",
    badQuote: "“나 반피 깎였으니까 바위 뒤에서 구상부터 감고 천천히 갈게, 기절한 애 기다려줘”",
    prompt: "내가 뛰다 반피가 됐지만 포탑이 날 쏘던 적을 즉시 기절시킨 직후, 3초 정본 콜은?",
    choices: [
      "“나 위험하니까 구상 감고 부스트 다 채우고 15초 뒤에 붙을게”",
      "“노힐로 바로 폭 거리 붙는다! 살리는 바위 뒤에 수류탄 2개 넣을게 포탑만 봐줘”",
      "“총으로 멋있게 헤드 따러 점프샷으로 들어가 볼게”",
      "“기절한 애 확킬 날 때까지 제자리에서 DMR만 계속 쏘자”",
    ],
    correctIndex: 1,
    explain: "서바이버 원칙 #3·#5: 상대는 ‘피 갈았으니 구상 감겠지’라고 판단해 바로 소생을 겁니다. 그 심리를 역이용해 노힐로 폭 거리까지 붙어 투척물로 확정 마감합니다.",
    formulaPills: ["① 심리 역이용: 노힐 전진", "② 대상: 기절 소생 바위", "③ 행동: 수류탄 2방·포탑 엄호"],
    principleRef: 5,
  },
  {
    id: "bq-07",
    mapTag: "론도 · P6 집 돌파 오더",
    mapKey: "rondo",
    sourceTag: "11/28 론도 987딜 치킨 복기",
    category: "killfeed",
    svgPreset: "killfeed_push",
    badLabel: "정보 계산 없이 감으로 외치는 콜",
    badQuote: "“앞집에 몇 명인지 모르겠는데 그냥 가만히 있으면 죽을 것 같아 다 같이 들이박자!”",
    prompt: "북쪽 교전 킬로그와 생존 인원을 역산해 앞집 수비가 최대 2명 이하일 때 3초 정본 콜은?",
    choices: [
      "“몇 명인지 모르겠으니 일단 서클 닿을 때까지 풀숲에 엎드리자”",
      "“생존수 역산 앞집 최대 2명! 북쪽 총소리 맞춰 차 2대 좌우 벽면 붙여 돌파한다”",
      "“앞집에 4명 풀스쿼드 있을 수도 있으니 한 명씩 걸어가서 정찰하자”",
      "“차 버리고 반대편 빈 들판으로 걸어 나가자”",
    ],
    correctIndex: 1,
    explain: "서바이버 원칙 #6: 킬로그와 남은 생존 인원을 빼기 계산하면 앞집 잔여 수비 인원을 좁힐 수 있습니다. 타 팀 총소리에 타이밍을 맞춰 주도권을 뺏습니다.",
    formulaPills: ["① 근거: 킬로그+생존수 역산(≤2명)", "② 타이밍: 북쪽 교전 총소리", "③ 행동: 차 2대 벽면 돌파"],
    principleRef: 6,
  },
  {
    id: "bq-08",
    mapTag: "미라마 · P4 저지대 3:4 교전",
    mapKey: "miramar",
    sourceTag: "서바이버 운영 원칙 #1",
    category: "ridge",
    svgPreset: "low_ground_peek",
    badLabel: "조급한 재피킹으로 헤드 기절하는 콜",
    badQuote: "“방금 쟤가 나 쳤어! 내가 다시 고개 내밀어서 무조건 한 명 눕히고 올게!”",
    prompt: "저지대 인원 불리 상황에서 상대 화기(SR 여부) 확인 전 가장 안전한 3초 콜은?",
    choices: [
      "“같은 바위 우측으로 1초 뒤에 한 번 더 빼꼼 쏴 볼게”",
      "“저지대 불리, 상대 SR 미확인! 재피킹 끊고 앞 연막 깐 뒤 좌측 사각으로 빠진다”",
      "“모두 동시에 고개 들어서 맞딜 이겨 보자”",
      "“아무것도 던지지 말고 탄창 다 비울 때까지 연사할게”",
    ],
    correctIndex: 1,
    explain: "불리한 저지대에서의 조급한 재피킹은 ‘실수’가 아니라 습관적 실력 구멍입니다. 상대 볼트액션 확인 전 피킹을 끊고 투척물로 시야부터 차단해야 합니다.",
    formulaPills: ["① 상태: 저지대·SR 미확인", "② 금지: 같은 각 재피킹", "③ 행동: 선연막·사각 이탈"],
    principleRef: 1,
  },
  {
    id: "bq-09",
    mapTag: "태이고 · 평지 차량 엄폐 주차",
    mapKey: "taego",
    sourceTag: "민기님 브리핑 원칙 · 차량 각도",
    category: "vehicle",
    svgPreset: "car_bumper",
    badLabel: "차량 바퀴를 다 내주는 주차 콜",
    badQuote: "“야 차 그냥 여기 대충 세워! 아 바퀴 다 터졌네 어떡해!”",
    prompt: "개활지 능선 뒤에 다치아를 엄폐용으로 붙일 때 팀원과 맞추는 3초 정본 콜은?",
    choices: [
      "“차 아무렇게나 세우고 바로 내려서 총부터 쏘자”",
      "“능선 사각에 차 옆면 수평 주차! 앞범퍼 서쪽, 뒷바퀴 가리게 바짝 붙여 세운다”",
      "“차 타고 적 정면으로 직진하다가 중간에 내릴게”",
      "“바퀴 하나 터졌으니 차 버리고 400m 뛰어가자”",
    ],
    correctIndex: 1,
    explain: "차량은 후반부 이동식 방패이자 탈출 수단입니다. 주차 방향(앞/뒷범퍼 기준)과 바퀴 보호 각도를 3초 안에 공유해야 엄폐 중 차량 폭파를 막습니다.",
    formulaPills: ["① 위치: 능선 사각 수평 주차", "② 기준: 앞범퍼 서쪽 고정", "③ 목표: 뒷바퀴·차체 보존"],
    principleRef: 4,
  },
  {
    id: "bq-10",
    mapTag: "에란겔 · 창고 양문 교차각",
    mapKey: "erangel",
    sourceTag: "MRI #배그맵정보 · 창고 콜아웃",
    category: "window",
    svgPreset: "warehouse_cross",
    badLabel: "어느 문인지 안 알려주는 창고 콜",
    badQuote: "“창고 안에 상자 뒤에 한 명 있어! 문 쪽으로 들어가 봐!”",
    prompt: "창고 북쪽 입구 왼쪽 파란 상자 뒤에 적 1명이 숨었을 때 3초 정본 콜은?",
    choices: [
      "“창고 안에 적 하나 있으니까 알아서 양쪽에서 들어가”",
      "“창고 북문 좌측 파란상자 1명! 나 화염병 깐다, 남문 탈출각만 잠가줘”",
      "“창고 안쪽 어딘가에 샷건 들고 숨어 있는 것 같아”",
      "“나 혼자 북문으로 뛰어들어갈게 죽으면 복수해 줘”",
    ],
    correctIndex: 1,
    explain: "창고는 북문/남문(또는 동/서문)과 좌/우 상자를 짚어 줘야 화염병 투척 후 반대편 탈출구로 나오는 적을 포탑이 무료 킬로 먹습니다.",
    formulaPills: ["① 어디: 창고 북문 좌측 파란상자", "② 상태: 1명 은신", "③ 요구: 화염병 투척·남문 봉쇄"],
    principleRef: 4,
  },
  {
    id: "bq-11",
    mapTag: "미라마 · 날개 이동 전 포탑 콜",
    mapKey: "miramar",
    sourceTag: "11/27 미라마 10K · 포탑 낚시",
    category: "ridge",
    svgPreset: "ridge_clock",
    badLabel: "이미 뛰어나간 뒤에 부르는 늦은 콜",
    badQuote: "“아 나 건너가다 맞았어! 야 포탑 왜 안 봐줬어!”",
    prompt: "3인칭 날개 적을 압박하러 건너가기 직전, 포탑 팀원에게 주는 3초 사전 콜은?",
    choices: [
      "“일단 내가 뛰어볼게 맞으면 그때 쏴 줘”",
      "“2초 뒤 240 능선으로 건너간다! 출발 전에 앞 바위 포탑 먼저 쏴서 고개 눌러줘”",
      "“포탑님 적 보이면 대충 알아서 견제해 주세요”",
      "“연막도 없는데 그냥 전력질주로 넘어갈게”",
    ],
    correctIndex: 1,
    explain: "포탑이 적을 쏘려면 0.5초의 조준 시간이 필요합니다. 출발 2초 전에 이동 방향과 사격 개시 타이밍을 미리 불러야 적이 고개를 못 들고 반격 기절각이 나옵니다.",
    formulaPills: ["① 타이밍: 2초 뒤 이동", "② 어디: 240 능선·앞 바위", "③ 요구: 출발 전 선제 제압사격"],
    principleRef: 3,
  },
  {
    id: "bq-12",
    mapTag: "에란겔 · 고지대 3인칭 각 손절",
    mapKey: "erangel",
    sourceTag: "서바이버 운영 원칙 · 정보 비대칭",
    category: "ridge",
    svgPreset: "low_ground_peek",
    badLabel: "불리한 각에 계속 매달리는 콜",
    badQuote: "“위에서 3인칭으로 계속 보고 있는데 한 번만 더 각 재서 따볼게!”",
    prompt: "고지대 적이 3인칭으로 내 움직임을 다 보고 있을 때 팀을 살리는 3초 콜은?",
    choices: [
      "“내가 정면에서 계속 대치할 테니 다 같이 위만 쳐다보자”",
      "“고지대 3인칭 잠김, 이 각 손절! 좌측 차 뒤 연막 깔고 150 우회 능선으로 돌린다”",
      "“한 명씩 번갈아 고개 내밀어서 탄을 빼 보자”",
      "“그냥 여기서 자기장 올 때까지 버텨 보자”",
    ],
    correctIndex: 1,
    explain: "3인칭 고지대에게 정면 대치는 정보 비대칭 싸움입니다. 불리한 각을 즉시 손절하고 연막·우회 방위를 3초 안에 선언해야 팀 체력과 투척물을 지킵니다.",
    formulaPills: ["① 판단: 3인칭 불리 각 손절", "② 행동: 좌측 연막 전개", "③ 동선: 150 우회 능선 전환"],
    principleRef: 1,
  },
  {
    id: "bq-13",
    mapTag: "태이고 · 2층 꺾인 계단 공성",
    mapKey: "taego",
    sourceTag: "민기님 브리핑 원칙 · 건물 공성",
    category: "window",
    svgPreset: "two_story_window",
    badLabel: "계단 진입 타이밍이 어긋나는 콜",
    badQuote: "“야 위에 계단에 있는 것 같아! 내가 섬광 던질 테니까 눈 감고 들어가!”",
    prompt: "2층 꺾인 계단 벽면에 대기 중인 적 1명을 섬광으로 뚫을 때 3초 정본 콜은?",
    choices: [
      "“섬광 던졌어 지금 바로 아무나 먼저 올라가”",
      "“2층 꺾인 계단 1명 확인! 벽 튕겨 섬광 깐다, 터지는 소리 듣고 2명 동시 진입”",
      "“계단에 수류탄 있는지 모르겠으니 한 명만 천천히 걸어 올라가 봐”",
      "“1층 창문 밖에서 발소리만 계속 들어보자”",
    ],
    correctIndex: 1,
    explain: "계단 공성은 ‘던진다’가 아니라 ‘터지는 소리 듣고 동시 진입’으로 타이밍을 고정해야 아군 실명(팀섬광) 없이 2:1 트레이드 각을 만듭니다.",
    formulaPills: ["① 어디: 2층 꺾인 계단", "② 상태: 1명 대기", "③ 타이밍: 섬광 폭음 직후 2인 진입"],
    principleRef: 4,
  },
  {
    id: "bq-14",
    mapTag: "비켄디 · P6 평지 연막길 연결",
    mapKey: "vikendi",
    sourceTag: "민기님 브리핑 원칙 · 연막 체인",
    category: "smoke",
    svgPreset: "smoke_timing",
    badLabel: "연막이 한 곳에 겹쳐 낭비되는 콜",
    badQuote: "“야 다들 연막 빨리 던져! 아 왜 다 똑같은 자리에 4개나 던졌어!”",
    prompt: "4명이 60m 평지를 연막길로 뚫고 서클에 붙을 때 3초 정본 콜은?",
    choices: [
      "“각자 갖고 있는 연막 지금 전부 정면에 다 던져!”",
      "“연막길 3단 연결! 내가 20m, 2번이 40m, 3번이 서클 턱에 순차 투척한다”",
      "“연막 아끼고 엎드려서 기어가 보자”",
      "“한 명만 먼저 뛰어가서 맞으면 연막 던져 줄게”",
    ],
    correctIndex: 1,
    explain: "연막을 거리별로 분담(20m·40m·서클 턱)해 3초 안에 오더하면 중복 낭비 없이 안전한 직선 통로가 열립니다.",
    formulaPills: ["① 목표: 60m 평지 연막길", "② 분담: 20m / 40m / 서클 턱", "③ 효과: 중복 낭비 0·안전 진입"],
    principleRef: 4,
  },
  {
    id: "bq-15",
    mapTag: "미라마 · 도로 차량 추격전",
    mapKey: "miramar",
    sourceTag: "MRI #배그맵정보 · 차량 좌석 콜",
    category: "bumper",
    svgPreset: "car_bumper",
    badLabel: "어느 좌석인지 안 보이는 추격 콜",
    badQuote: "“저기 하얀 차 지나간다! 안에 사람 많아 빨리 쏴!”",
    prompt: "서쪽 도로를 달리는 흰 픽업트럭(3명 탑승)을 끊을 때 3초 정본 콜은?",
    choices: [
      "“하얀 차 지나가니까 아무나 총알 다 부어!”",
      "“서쪽 도로 흰 픽업 3명! 조수석 반피, 우측 앞바퀴 먼저 터뜨리고 바로 추격하자”",
      "“차 빠르니까 쏘지 말고 어디로 가는지 구경하자”",
      "“운전자 헤드만 노려서 한 발씩 천천히 쏴 봐”",
    ],
    correctIndex: 1,
    explain: "차량 교전은 [방향·차종·탑승 인원 + 좌석/타이어 우선 타깃]을 3초에 묶어줘야 4명의 탄이 앞바퀴와 운전석에 집중돼 차량을 즉시 멈춥니다.",
    formulaPills: ["① 어디: 서쪽 도로 흰 픽업", "② 상태: 3명·조수석 반피", "③ 목표: 우측 앞바퀴 집중 사격"],
    principleRef: 3,
  },
]);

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
    awayStatus: "online",
    intro: "지금은 듣코(핑+채팅) 위주지만 연막·포탑 백업 성실하게 맞춰요. 매너 게임 지향!",
    voiceRoomLabel: "🎧 깐부-#G215 (2인 전용 임시방)",
    voiceServerLabel: "MRI 깐부 라운지 전용 서버",
    revealedIgnMask: "Steam · Smoke_Sync3",
  },
]);

function computeBgtiCompatibility(myCode, partnerCode) {
  if (!myCode || !partnerCode || myCode.length !== 4 || partnerCode.length !== 4) return 82;
  const profile = BGTI_PROFILES[myCode];
  if (profile && profile.bestPair === partnerCode) return 97;
  let score = 74;
  // A/S 보완(+10), B/I 보완(+10), R/K 일치(+8), C/F 보완 또는 일치(+3)
  if (myCode[1] !== partnerCode[1]) score += 10;
  if (myCode[2] !== partnerCode[2]) score += 10;
  if (myCode[3] === partnerCode[3]) score += 8;
  if (myCode[0] === partnerCode[0]) score += 3;
  return Math.min(96, score);
}

function filterKkanbuList(list, { minTier = 0, axisFilter = "all", micOnly = false, blockedIds = [], myBgti = "CABR" } = {}) {
  const blocked = new Set(blockedIds);
  return list
    .filter((item) => !blocked.has(item.id))
    .filter((item) => item.conceptTierLevel >= Number(minTier || 0))
    .filter((item) => (!micOnly ? true : item.micOn === true))
    .filter((item) => {
      if (!axisFilter || axisFilter === "all") return true;
      if (axisFilter === "best") return computeBgtiCompatibility(myBgti, item.bgtiCode) >= 90;
      return item.bgtiCode.includes(axisFilter);
    })
    .map((item) => ({
      ...item,
      compatibilityPct: computeBgtiCompatibility(myBgti, item.bgtiCode),
    }))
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

const EBOOK_CHAPTERS = Object.freeze([
  {
    id: "ch-01",
    numberLabel: "Ch.01",
    title: "불리한 상황의 조급한 재피킹 끊기",
    principleRef: 1,
    summary: "저지대·인원 불리 상황에서 상대 볼트액션(SR) 여부를 모른 채 같은 각으로 재피킹하면 헤드 기절로 팀이 무너집니다. 피킹을 끊고 연막·사각으로 전환하는 냉정함이 서바이버의 기준입니다.",
    clipTitle: "10초 실전 비교 도해 · 미라마 P5 90m 저지대 교전",
    quizPrompt: "저지대 3:4 인원 불리 교전 중 상대 총기 정보가 없을 때 첫 행동은?",
    quizOptions: [
      { label: "같은 바위에서 빠른 재피킹", correct: false },
      { label: "피킹 끊고 화기 확인·선연막", correct: true },
    ],
  },
  {
    id: "ch-02",
    numberLabel: "Ch.02",
    title: "유리한 점서클(4:1:3) — 서클로 태워 죽이기",
    principleRef: 2,
    summary: "점서클 고지대를 이미 쥐고 있다면 적이 저지대에서 불리하게 기어 올라와야 합니다. 킬 욕심 차량 돌진이 섬광 빗나감 한 번에 연쇄 전멸로 이어지므로 적 물자만 빼며 서클로 말려 죽입니다.",
    clipTitle: "10초 실전 비교 도해 · 에란겔 P7 1,048딜 4:1:3 복기",
    quizPrompt: "점서클 고지대를 4인이 선점했을 때 서클 밖 창고 적을 상대하는 정석은?",
    quizOptions: [
      { label: "차량 2대로 창고 양문 선돌진", correct: false },
      { label: "고지대 유지·적 연막/회복 소모 유도", correct: true },
    ],
  },
  {
    id: "ch-03",
    numberLabel: "Ch.03",
    title: "기절 직후 노힐 폭 사거리 진입 공식",
    principleRef: 5,
    summary: "포탑이 적을 기절시킨 직후 상대는 ‘반피니까 구상 감겠지’라고 방심해 소생을 겁니다. 구상을 과감히 생략하고 수류탄 투척 거리까지 즉시 붙어 리스크 0%로 마감합니다.",
    clipTitle: "10초 실전 비교 도해 · 미라마 P8 74m 노힐 수류탄 2방",
    quizPrompt: "내가 반피지만 포탑이 적을 기절시켜 상대가 소생 중일 때 최상위 판단은?",
    quizOptions: [
      { label: "구상·부스트 다 채운 뒤 천천히 이동", correct: false },
      { label: "노힐로 즉시 폭 거리 붙어 수류탄 마감", correct: true },
    ],
  },
  {
    id: "ch-04",
    numberLabel: "Ch.04",
    title: "킬로그 + 생존수 역산으로 집 돌파하기",
    principleRef: 6,
    summary: "후반부 생존 인원과 타 팀 교전 킬로그를 역산해 앞 건물의 잔여 수비가 2명 이하임을 확신한 순간, 다른 팀 총소리에 맞춰 과감하게 진입해 주도권을 뺏습니다.",
    clipTitle: "10초 실전 비교 도해 · 론도 P6 987딜 집 돌파 치킨",
    quizPrompt: "앞집 수비 인원을 확신하고 돌파 타이밍을 잡는 핵심 근거는?",
    quizOptions: [
      { label: "감으로 찍고 조용할 때 정면 돌진", correct: false },
      { label: "킬로그·생존수 역산 + 타 팀 교전 총소리", correct: true },
    ],
  },
]);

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
        Object.freeze({ tag: "커뮤니티", text: "복기 피드 공감·댓글 커뮤니티 무제한 무료" }),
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
  filterKkanbuList,
  generateQuickReviewCoachLine,
  EBOOK_CHAPTERS,
  PLAN_POLICY,
};
