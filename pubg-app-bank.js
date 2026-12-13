// ═══════════════════════════════════════════════════════════════════════════════
// MRI 배그코치 /pubg-app 공유 콘텐츠 뱅크 (Item #61 · Phase 2 · 2026-12-03)
//   서버는 require 로, 브라우저는 pubg-app.html 인라인 사본(window.MRI_PUBG_BANK)으로 같은 내용을 쓴다.
//   이 파일을 고치면 node scripts/sync-pubg-app-bank.cjs 로 HTML 사본을 갱신한다(테스트가 일치 여부를 검사).
//   · 1분 실전 브리핑 34문항(에란겔·미라마·태이고·론도 각 7 + 공통 전술 6) · 맵/카테고리 필터 · 오답노트
//   · 깐부 매너/브리핑 스타일 태그 + 궁합 % · 서바이버 교과서 3개 챕터(체크리스트·중간 퀴즈 해금)
//   · 커뮤니티 말머리/신고 사유/UGC 마스킹
//   · Phase 5: 4맵 브리핑 콜아웃 사전 72개(초성·한글·영문 부분일치 검색 · 맵/상황 태그 필터 · 즐겨찾기 · 실전 브리핑 퀴즈 연결)
//   리서치 근거와 출처 URL: docs/pubg_app_market_research_phase2.md
//   안전선: 개인 식별 키 0개(portal/guard 금지 필드) · 유료 상담 상품명 미사용 · 외부 키 입력/매크로 0%
// ═══════════════════════════════════════════════════════════════════════════════
(function (root) {
"use strict";

// ── 1) 1분 실전 브리핑 문항 (bq-01~15 Phase 1 원본 · bq-16~34 Phase 2 리서치 · Phase 9 실사 장면+3D 전술 해설) ──
const BRIEFING_QUESTIONS_RAW = Object.freeze([
  {
    id: "bq-01",
    mapTag: "에란겔 · 차량 엄폐 근접전",
    mapKey: "erangel",
    sourceTag: "민기님 브리핑 원칙 · 차량 범퍼",
    category: "bumper",
    svgPreset: "car_bumper",
    badLabel: "당황한 팀원의 9초 콜",
    badQuote: "“야 저기 차 뒤에 한 명 있어! 아니 차 앞인가 뒤인가 아무튼 빨간 차 뒤에 반피야 빨리 쏴!”",
    prompt: "빨간 다치아 뒤쪽(트렁크 방향)에 적이 웅크렸을 때 실전 브리핑은?",
    choices: [
      "“저기 빨간 차 뒤에 적 있어! 나 피 없으니까 누가 빨리 잡아줘”",
      "“북쪽 빨간 다치아 뒷범퍼 1명 반피! 나 좌측 각 벌릴게 우측만 잠가줘”",
      "“차량 엄폐 적 1명 확인, 앞쪽인지 뒤쪽인지는 모르겠는데 헤드 노려”",
      "“빨간 차 쪽으로 수류탄 아무 데나 두 개만 던져줘 제발”",
    ],
    correctIndex: 1,
    explain: "‘차 뒤’는 보는 사람마다 앞뒤가 바뀌어요. 앞범퍼(엔진)·뒷범퍼(트렁크)로 찍어 주면 팀원 에임이 바로 붙어요.",
    formulaPills: ["① 어디: 북쪽 빨간 다치아 뒷범퍼", "② 상태: 1명 반피", "③ 행동: 좌측 각 벌림·우측 잠금 요청"],
    principleRef: 1,
  },
  {
    id: "bq-02",
    mapTag: "미라마 · P5 능선 바위 교전",
    mapKey: "miramar",
    sourceTag: "민기님 실전 공식 · 능선 시계방향",
    category: "ridge",
    svgPreset: "ridge_clock",
    badLabel: "오디오를 막는 11초 당황 콜",
    badQuote: "“아 거기 오른쪽 언덕 바위 뒤에 아까 걔네 두 명인데 한 명 피 많이 깠어! 나 피 없는데 어떡해 살려줘!”",
    prompt: "방위 210 능선 첫 바위에 2명(우측 반피 Kar98)이 있을 때 실전 콜은?",
    choices: [
      "“거기 바위 뒤 두 명! 한 명 개피니까 전부 지금 당장 뛰어!”",
      "“210 능선 첫 바위 2명, 우측 반피 카구팔! 내 앞 연막 칠게 포탑만 봐줘”",
      "“아까 우리 쏘던 애들 능선에 있어, 나 구상 감을 때까지 쏘지 마”",
      "“오른쪽 위에 스나이퍼 있어 조심해, 나 뒤로 뺄게 알아서 해”",
    ],
    correctIndex: 1,
    explain: "‘거기’, ‘내 오른쪽’, ‘살려줘’는 다 버려요. 방위랑 지형, 몇 명에 피 얼마, 내가 뭐 할지. 이 세 개만 딱 끊어 말하면 끝이에요.",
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
    prompt: "정면 파란 2층집 2층 왼쪽 창문에서 Mini14를 쏘는 적 1명을 알리는 실전 콜은?",
    choices: [
      "“앞집 위에 적 있어! 창문 몇 개 있으니까 하나씩 다 체크해”",
      "“파란집 2층 정면 좌측 창문 1명 미니! 머리 한 발 맞췄어 연막 치고 붙을게”",
      "“2층 건물 옥상인가 창문인가에서 DMR 쏘는데 엄청 아파”",
      "“나 지금 창문에서 맞았어 일단 다들 집 안으로 숨어”",
    ],
    correctIndex: 1,
    explain: "건물은 색 → 층 → 창문 순서로 불러요. 그래야 포탑이 첫 줌에 바로 머리를 잡아요.",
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
    prompt: "기절 팀원을 살리거나 개활지를 건널 때, 연막 타이밍을 맞추는 실전 콜은?",
    choices: [
      "“연막 던졌으니까 보이면 알아서 눈치껏 건너와”",
      "“앞 개활지 연막 2개 투척, 3초 뒤 퍼지면 동시 횡단! 우측 능선 견제해줘”",
      "“연막 하나뿐인데 그냥 뛰어가면서 던질게 기도하자”",
      "“일단 다 뛰고 맞으면 그때 연막 깔아줘”",
    ],
    correctIndex: 1,
    explain: "연막은 던지자마자가 아니라 2~3초 뒤 꽉 찼을 때 뛰는 거예요. 몇 개 깔지, 몇 초 기다릴지, 누가 어디 볼지 같이 불러요.",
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
    prompt: "이미 점서클 고지대를 4명이 온전히 쥐고 있을 때, 서바이버 정석 실전 오더는?",
    choices: [
      "“차량 2대로 나눠서 창고 양문으로 지금 바로 박자”",
      "“내려가지 마! 창고 입구 연막·물자만 빼고 서클로 태워 죽이자”",
      "“혼자 내려가서 확킬만 찍고 연막 치고 다시 올라올게”",
      "“총 쏘지 말고 창고 애들 나올 때까지 엎드려 숨어 있자”",
    ],
    correctIndex: 1,
    explain: "고지대 다 먹었는데 킬 욕심에 내려가면 섬광 하나 빗나가서 전멸각이에요. 쟤네 연막이랑 힐템 빼먹게 하고 자기장이 태우게 두면 이겨요.",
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
    prompt: "내가 뛰다 반피가 됐지만 포탑이 날 쏘던 적을 즉시 기절시킨 직후, 실전 콜은?",
    choices: [
      "“나 위험하니까 구상 감고 부스트 다 채우고 15초 뒤에 붙을게”",
      "“노힐로 바로 폭 거리 붙는다! 살리는 바위 뒤에 수류탄 2개 넣을게 포탑만 봐줘”",
      "“총으로 멋있게 헤드 따러 점프샷으로 들어가 볼게”",
      "“기절한 애 확킬 날 때까지 제자리에서 DMR만 계속 쏘자”",
    ],
    correctIndex: 1,
    explain: "하나 기절하면 쟤네는 ‘저쪽도 피 없으니까 힐하겠지’ 하고 바로 살리러 와요. 그때 노힐로 붙어서 수류탄 넣으면 둘 다 정리돼요.",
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
    badLabel: "몇 명인지 안 세고 감으로 외치는 콜",
    badQuote: "“앞집에 몇 명인지 모르겠는데 그냥 가만히 있으면 죽을 것 같아 다 같이 들이박자!”",
    prompt: "북쪽 교전 킬로그와 생존 인원을 역산해 앞집 수비가 최대 2명 이하일 때 실전 콜은?",
    choices: [
      "“몇 명인지 모르겠으니 일단 서클 닿을 때까지 풀숲에 엎드리자”",
      "“생존수 역산 앞집 최대 2명! 북쪽 총소리 맞춰 차 2대 좌우 벽면 붙여 돌파한다”",
      "“앞집에 4명 풀스쿼드 있을 수도 있으니 한 명씩 걸어가서 정찰하자”",
      "“차 버리고 반대편 빈 들판으로 걸어 나가자”",
    ],
    correctIndex: 1,
    explain: "킬로그랑 남은 인원으로 빼기만 해도 앞집에 몇 명 있는지 감이 와요. 옆에서 총소리 날 때 같이 밀면 쟤네는 어디 볼지 몰라요.",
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
    prompt: "저지대 인원 불리 상황에서 상대 화기(SR 여부) 확인 전 가장 안전한 실전 콜은?",
    choices: [
      "“같은 바위 우측으로 1초 뒤에 한 번 더 빼꼼 쏴 볼게”",
      "“저지대 불리, 상대 SR 미확인! 재피킹 끊고 앞 연막 깐 뒤 좌측 사각으로 빠진다”",
      "“모두 동시에 고개 들어서 맞딜 이겨 보자”",
      "“아무것도 던지지 말고 탄창 다 비울 때까지 연사할게”",
    ],
    correctIndex: 1,
    explain: "저지대에서 같은 각으로 또 고개 내미는 건 실수가 아니라 습관이에요. 상대가 볼트 들었는지 모를 땐 연막부터 깔고 각을 바꿔요.",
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
    prompt: "개활지 능선 뒤에 다치아를 엄폐용으로 붙일 때 팀원과 맞추는 실전 콜은?",
    choices: [
      "“차 아무렇게나 세우고 바로 내려서 총부터 쏘자”",
      "“능선 사각에 차 옆면 수평 주차! 앞범퍼 서쪽, 뒷바퀴 가리게 바짝 붙여 세운다”",
      "“차 타고 적 정면으로 직진하다가 중간에 내릴게”",
      "“바퀴 하나 터졌으니 차 버리고 400m 뛰어가자”",
    ],
    correctIndex: 1,
    explain: "후반 차는 움직이는 벽이자 탈출용이에요. 어느 쪽으로 세울지, 바퀴 가리게 붙일지 미리 맞춰야 차가 안 터져요.",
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
    prompt: "창고 북쪽 입구 왼쪽 파란 상자 뒤에 적 1명이 숨었을 때 실전 콜은?",
    choices: [
      "“창고 안에 적 하나 있으니까 알아서 양쪽에서 들어가”",
      "“창고 북문 좌측 파란상자 1명! 나 화염병 깐다, 남문 탈출각만 잠가줘”",
      "“창고 안쪽 어딘가에 샷건 들고 숨어 있는 것 같아”",
      "“나 혼자 북문으로 뛰어들어갈게 죽으면 복수해 줘”",
    ],
    correctIndex: 1,
    explain: "창고는 북문 남문에 좌우 상자까지 찍어 줘야 해요. 화염병에 튀어나오는 애를 반대 문 포탑이 그냥 주워 먹어요.",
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
    prompt: "3인칭 날개 적을 압박하러 건너가기 직전, 포탑 팀원에게 주는 실전 사전 콜은?",
    choices: [
      "“일단 내가 뛰어볼게 맞으면 그때 쏴 줘”",
      "“2초 뒤 240 능선으로 건너간다! 출발 전에 앞 바위 포탑 먼저 쏴서 고개 눌러줘”",
      "“포탑님 적 보이면 대충 알아서 견제해 주세요”",
      "“연막도 없는데 그냥 전력질주로 넘어갈게”",
    ],
    correctIndex: 1,
    explain: "포탑도 조준할 시간이 필요해요. 뛰기 2초 전에 어디로 언제 갈지 먼저 불러야 쟤네 고개를 눌러 줄 수 있어요.",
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
    prompt: "고지대 적이 3인칭으로 내 움직임을 다 보고 있을 때 팀을 살리는 실전 콜은?",
    choices: [
      "“내가 정면에서 계속 대치할 테니 다 같이 위만 쳐다보자”",
      "“고지대 3인칭 잠김, 이 각 손절! 좌측 차 뒤 연막 깔고 150 우회 능선으로 돌린다”",
      "“한 명씩 번갈아 고개 내밀어서 탄을 빼 보자”",
      "“그냥 여기서 자기장 올 때까지 버텨 보자”",
    ],
    correctIndex: 1,
    explain: "3인칭 고지대랑 정면으로 버티면 쟤네만 나를 보는 싸움이에요. 이 각은 바로 버리고 연막이랑 돌아갈 길을 같이 불러요.",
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
    prompt: "2층 꺾인 계단 벽면에 대기 중인 적 1명을 섬광으로 뚫을 때 실전 콜은?",
    choices: [
      "“섬광 던졌어 지금 바로 아무나 먼저 올라가”",
      "“2층 꺾인 계단 1명 확인! 벽 튕겨 섬광 깐다, 터지는 소리 듣고 2명 동시 진입”",
      "“계단에 수류탄 있는지 모르겠으니 한 명만 천천히 걸어 올라가 봐”",
      "“1층 창문 밖에서 발소리만 계속 들어보자”",
    ],
    correctIndex: 1,
    explain: "섬광은 ‘던졌어’가 아니라 ‘터지는 소리 듣고 같이 들어가’로 맞춰요. 그래야 팀섬광 없이 2대1을 만들어요.",
    formulaPills: ["① 어디: 2층 꺾인 계단", "② 상태: 1명 대기", "③ 타이밍: 섬광 폭음 직후 2인 진입"],
    principleRef: 4,
  },
  {
    id: "bq-14",
    mapTag: "공통 전술 · 평지 연막길 연결 (비켄디 예시)",
    mapKey: "common",
    sourceTag: "민기님 브리핑 원칙 · 연막 체인",
    category: "smoke",
    svgPreset: "smoke_timing",
    badLabel: "연막이 한 곳에 겹쳐 낭비되는 콜",
    badQuote: "“야 다들 연막 빨리 던져! 아 왜 다 똑같은 자리에 4개나 던졌어!”",
    prompt: "4명이 60m 평지를 연막길로 뚫고 서클에 붙을 때 실전 콜은?",
    choices: [
      "“각자 갖고 있는 연막 지금 전부 정면에 다 던져!”",
      "“연막길 3단 연결! 내가 20m, 2번이 40m, 3번이 서클 턱에 순차 투척한다”",
      "“연막 아끼고 엎드려서 기어가 보자”",
      "“한 명만 먼저 뛰어가서 맞으면 연막 던져 줄게”",
    ],
    correctIndex: 1,
    explain: "연막을 다 한 자리에 던지면 네 개가 한 개 된 거예요. 20m, 40m, 서클 턱처럼 거리 나눠서 던지면 길이 쭉 열려요.",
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
    prompt: "서쪽 도로를 달리는 흰 픽업트럭(3명 탑승)을 끊을 때 실전 콜은?",
    choices: [
      "“하얀 차 지나가니까 아무나 총알 다 부어!”",
      "“서쪽 도로 흰 픽업 3명! 조수석 반피, 우측 앞바퀴 먼저 터뜨리고 바로 추격하자”",
      "“차 빠르니까 쏘지 말고 어디로 가는지 구경하자”",
      "“운전자 헤드만 노려서 한 발씩 천천히 쏴 봐”",
    ],
    correctIndex: 1,
    explain: "차 끊을 땐 방향, 차종, 몇 명 탔는지에 어디 쏠지까지 한 번에 불러요. 넷이 같은 바퀴를 쏴야 차가 바로 서요.",
    formulaPills: ["① 어디: 서쪽 도로 흰 픽업", "② 상태: 3명·조수석 반피", "③ 목표: 우측 앞바퀴 집중 사격"],
    principleRef: 3,
  },

  // ── Phase 2 (2026-12-03) 리서치 반영 신규 19문항 ──────────────────────────
  // 출처 근거: docs/pubg_app_market_research_phase2.md (레딧·PC Gamer 방위각 우선 원칙, 인벤 초보 스쿼드 팁,
  //            에픽 론도 가이드, pubg.com 태이고 맵 소개). 지명은 공식·가이드로 확인된 이름만 사용한다.
  {
    id: "bq-16",
    mapTag: "에란겔 · 학교 옥상 포탑",
    mapKey: "erangel",
    sourceTag: "레딧·PC Gamer 콜아웃 원칙 · 방위각 우선",
    category: "bearing",
    svgPreset: "compass_bearing",
    badLabel: "말하는 사람 기준 시계 방향 콜",
    badQuote: "“내 2시 방향! 2시! 아니 너 기준 말고 내 기준 2시라고!”",
    prompt: "학교 옥상에서 넷이 서로 다른 방향을 보고 있을 때, 로족 쪽 능선 적 2명을 알리는 실전 콜은?",
    choices: [
      "“내 2시 방향 능선 2명! 내 기준으로 봐!”",
      "“능선에 두 명 있어, 거기 거기!”",
      "“방위 045 능선 2명, 둘 다 풀피! 내가 포탑 잡을게 연막 보험 하나만”",
      "“오른쪽 언덕 위에 적! 다들 오른쪽 봐!”",
    ],
    correctIndex: 2,
    explain: "‘내 2시’는 말하는 나만 아는 방향이에요. 화면 위 나침반 방위(0 북, 90 동)는 넷 다 똑같이 보니까 고개가 한 번에 돌아가요.",
    formulaPills: ["① 어디: 방위 045 능선", "② 상태: 2명 풀피", "③ 행동: 포탑 + 연막 보험"],
    principleRef: 1,
  },
  {
    id: "bq-17",
    mapTag: "에란겔 · 포친키 → 다음 서클 이동",
    mapKey: "erangel",
    sourceTag: "인벤 초보 스쿼드 팁 · 이동 핑 1인 원칙",
    category: "rotation",
    svgPreset: "grid_ping",
    badLabel: "핑이 세 개 찍힌 이동 콜",
    badQuote: "“핑 찍었어! 어? 핑이 왜 세 개야? 누구 핑 따라가?”",
    prompt: "포친키에서 다음 서클로 이동하려는데 네 명이 각자 핑을 찍어 동선이 꼬였다. 오더의 실전 콜은?",
    choices: [
      "“이동 핑은 내가 하나만 찍는다, 다들 핑 지워! 차량 2대로 남동쪽 능선 따라 이동”",
      "“각자 좋아 보이는 곳에 핑 찍고 제일 가까운 데로 가자”",
      "“아무 핑이나 따라와, 가다가 정하자”",
      "“핑 말고 그냥 저기 저 집으로 가자 저기!”",
    ],
    correctIndex: 0,
    explain: "제일 흔한 사고가 ‘핑 세 개’예요. 이동 핑은 오더 한 명만 찍고, 적 위치는 핑 말고 방위랑 지형으로 말해요.",
    formulaPills: ["① 어디: 남동쪽 능선 경로", "② 상태: 차량 2대 탑승", "③ 행동: 오더 핑 1개만 유지"],
    principleRef: 1,
  },
  {
    id: "bq-18",
    mapTag: "미라마 · 페카도 2층 건물",
    mapKey: "miramar",
    sourceTag: "MRI 브리핑 원칙 · 창문 좌/우는 건물 면 기준",
    category: "window",
    svgPreset: "window_lr",
    badLabel: "반대편 팀원에게 뒤집혀 들리는 창문 콜",
    badQuote: "“2층 왼쪽 창문! 아 너 반대편이구나, 그럼 오른쪽인가?”",
    prompt: "페카도 건물을 아군 둘이 남쪽과 북쪽에서 각각 보고 있다. 2층 창문 적을 헷갈림 없이 찍는 실전 콜은?",
    choices: [
      "“2층 왼쪽 창문 1명! 왼쪽!”",
      "“2층 창문에 누구 있어, 아무 창문이나 쏴”",
      "“1층 문 쪽 같아, 일단 수류탄 던져봐”",
      "“남쪽 면 2층, 동쪽 끝 창문 1명 SR! 나 남쪽에서 잠글게 북쪽은 계단 봐줘”",
    ],
    correctIndex: 3,
    explain: "같은 창문도 반대편에서 보면 좌우가 뒤집혀요. ‘남쪽 면, 동쪽 끝 창문’처럼 건물 기준으로 찍어야 둘이 같은 데를 봐요.",
    formulaPills: ["① 어디: 남쪽 면 2층 동쪽 끝 창문", "② 상태: 1명 SR", "③ 행동: 남쪽 잠금 · 북쪽 계단"],
    principleRef: 1,
  },
  {
    id: "bq-19",
    mapTag: "미라마 · 로스 레오네스 외곽 능선",
    mapKey: "miramar",
    sourceTag: "MRI 브리핑 원칙 · 능선 꺾임은 방위로",
    category: "ridge",
    svgPreset: "ridge_turn",
    badLabel: "어느 꺾임인지 모르는 능선 콜",
    badQuote: "“능선 오른쪽으로 꺾인 데! 아니 그 꺾인 데 말고 더 꺾인 데!”",
    prompt: "로스 레오네스 외곽 능선이 서쪽으로 꺾이는 지점, 큰 바위 뒤에 적 1명이 숨었다. 실전 콜은?",
    choices: [
      "“방위 300 능선, 서쪽으로 꺾이는 큰 바위 바로 뒤 1명! 내가 앞각 잡을 테니 꺾인 쪽 사각 막아줘”",
      "“능선 꺾인 데 오른쪽에 있어!”",
      "“바위 뒤! 바위! 그 큰 바위!”",
      "“우리 오른쪽 능선에 하나, 아니 왼쪽인가”",
    ],
    correctIndex: 0,
    explain: "능선 ‘왼쪽 꺾인 데’는 서 있는 데 따라 반대로 들려요. 방위, 꺾이는 방향, 큰 바위 하나를 묶으면 다 같은 바위를 봐요.",
    formulaPills: ["① 어디: 방위 300 · 서쪽 꺾임 큰 바위", "② 상태: 1명 은신", "③ 행동: 앞각 · 꺾임 사각 분담"],
    principleRef: 1,
  },
  {
    id: "bq-20",
    mapTag: "태이고 · 호산 교도소 담장",
    mapKey: "taego",
    sourceTag: "인벤 팁 · 기절/즉사로 잔여 인원 역산",
    category: "killfeed",
    svgPreset: "knock_count",
    badLabel: "몇 명 남았는지 모르는 진입 콜",
    badQuote: "“한 명 잡았어! 몇 명 남았지? 몰라 그냥 들어가!”",
    prompt: "호산 교도소 담장 교전에서 적 1명이 기절 없이 바로 사망했다. 킬로그상 그 팀은 이미 2명이 죽어 있었다. 실전 콜은?",
    choices: [
      "“한 명 잡았으니 나머지 셋 조심하자, 천천히 가자”",
      "“기절 없이 즉사 = 그 팀 전멸! 담장 안 잔여 0, 바로 다음 팀 방향 체크”",
      "“기절했으니까 확킬하러 들어가자”",
      "“킬로그 볼 시간 없어 일단 다 쏴”",
    ],
    correctIndex: 1,
    explain: "스쿼드에서 기절 없이 바로 죽으면 그 팀에 서 있는 애가 없다는 뜻이에요. 킬로그에 먼저 죽은 수랑 합치면 남은 인원이 바로 나와요.",
    formulaPills: ["① 어디: 호산 교도소 담장", "② 상태: 즉사 = 팀 전멸", "③ 행동: 다음 팀 방향 체크"],
    principleRef: 6,
  },
  {
    id: "bq-21",
    mapTag: "태이고 · 갈대밭 기절",
    mapKey: "taego",
    sourceTag: "인벤 팁 · 적 위치 불명 시 연막 소생",
    category: "knock",
    svgPreset: "smoke_revive",
    badLabel: "정보 없이 구조만 외치는 기절 콜",
    badQuote: "“나 기절! 빨리 살려줘! 아무나 와! 어디서 맞았는지 몰라!”",
    prompt: "갈대밭에서 기절했는데 팀원들은 쏜 적 위치를 모른다. 기절한 본인의 실전 콜은?",
    choices: [
      "“나 기절, 대충 북쪽에서 맞은 것 같아 빨리 와!”",
      "“살려줘 살려줘 살려줘!”",
      "“기절, 방위 170 총성 · 단발 SR 추정! 내 남쪽에 연막 2개 깔고 살려줘”",
      "“나 버리고 가, 어차피 못 살아”",
    ],
    correctIndex: 2,
    explain: "기절한 사람이 어디서 맞았는지 제일 잘 알아요. 총소리 방위랑 총 종류 먼저 넘기고 연막 깔고 살려 달라고 해야 살리러 온 애까지 안 누워요.",
    formulaPills: ["① 어디: 방위 170 총성", "② 상태: 기절 · 단발 SR 추정", "③ 행동: 연막 2개 → 소생"],
    principleRef: 5,
  },
  {
    id: "bq-22",
    mapTag: "태이고 · 도로 위 차량 엄폐",
    mapKey: "taego",
    sourceTag: "MRI 브리핑 원칙 · 범퍼 고정 좌표",
    category: "bumper",
    svgPreset: "car_bumper",
    badLabel: "보는 사람마다 앞뒤가 바뀌는 차량 콜",
    badQuote: "“차 앞에! 아니 내가 보는 쪽 말고 반대쪽 앞!”",
    prompt: "아군 둘이 도로 위 파란 세단을 서로 반대편에서 보고 있고, 적은 엔진 쪽에 붙어 있다. 실전 콜은?",
    choices: [
      "“차 앞쪽 1명! 앞!”",
      "“동쪽 도로 파란 세단 앞범퍼(엔진) 1명 반피! 내가 앞범퍼 각, 너는 차 밑 바퀴 사이 봐줘”",
      "“차 근처에 있어, 아무 데나 쏴”",
      "“차 터뜨리자, 다들 차에 쏴!”",
    ],
    correctIndex: 1,
    explain: "‘차 앞’은 보는 사람 기준이고 ‘앞범퍼(엔진)’는 차 기준이에요. 차 밑 바퀴 사이까지 나눠 보면 숨은 애가 못 빠져요.",
    formulaPills: ["① 어디: 동쪽 도로 파란 세단 앞범퍼", "② 상태: 1명 반피", "③ 행동: 범퍼 각 · 바퀴 사이 분담"],
    principleRef: 1,
  },
  {
    id: "bq-23",
    mapTag: "태이고 · P6 평원 교전",
    mapKey: "taego",
    sourceTag: "MRI 원칙 #5 · 기절 직후 노힐 투척",
    category: "grenade",
    svgPreset: "no_heal_nade",
    badLabel: "기회를 회복 시간으로 날리는 콜",
    badQuote: "“잠깐만 나 구상 먼저 감을게, 부스트도 먹고 갈게”",
    prompt: "포탑 팀원이 55m 앞 적을 기절시켰고 적 팀원이 소생을 시작했다. 나는 피 40%. 실전 콜은?",
    choices: [
      "“구상 감고 부스트 채운 다음 천천히 가자”",
      "“기절 났네, 일단 거리 두고 지켜보자”",
      "“소생 끝날 때까지 기다렸다가 다시 싸우자”",
      "“노힐 전진! 기절 1 소생 중, 폭 거리 붙어 수류탄 던질게 포탑은 소생 각만 잠가줘”",
    ],
    correctIndex: 3,
    explain: "살리는 동안엔 살리는 애도 기절한 애도 못 움직여요. 힐할 시간에 수류탄 거리까지 붙으면 둘 다 한 번에 정리돼요.",
    formulaPills: ["① 어디: 55m 앞 소생 지점", "② 상태: 1기절 · 1소생 중", "③ 행동: 노힐 전진 · 수류탄"],
    principleRef: 5,
  },
  {
    id: "bq-24",
    mapTag: "론도 · 자데나 시티 고층 빌딩",
    mapKey: "rondo",
    sourceTag: "에픽 론도 가이드 · 고층 저격 포인트",
    category: "window",
    svgPreset: "highrise_floor",
    badLabel: "층수를 세다 늦는 고층 콜",
    badQuote: "“저기 빌딩 위에! 위층! 엄청 위에!”",
    prompt: "자데나 시티 유리 빌딩 위층에서 적 저격수가 쏘고 있다. 실전 콜은?",
    choices: [
      "“방위 020 유리 빌딩, 옥상 바로 아래층 1명 SR! 연막으로 시야 끊고 빌딩 정문 쪽으로 붙자”",
      "“위에서 쏴! 위에!”",
      "“빌딩 어딘가에 있어, 다들 숨어”",
      "“제일 높은 데 있는 것 같은데 몇 층인지 몰라, 대충 쏴”",
    ],
    correctIndex: 0,
    explain: "고층은 층수 세다가 늦어요. 옥상, 옥상 바로 아래, 중간, 1층으로 끊고 방위 붙이면 바로 조준돼요.",
    formulaPills: ["① 어디: 방위 020 유리 빌딩 옥상 아래층", "② 상태: 1명 SR", "③ 행동: 연막 · 정문 접근"],
    principleRef: 1,
  },
  {
    id: "bq-25",
    mapTag: "론도 · 자데나 시티 에스컬레이터",
    mapKey: "rondo",
    sourceTag: "에픽 론도 가이드 · 에스컬레이터 추격",
    category: "rotation",
    svgPreset: "escalator_chase",
    badLabel: "그대로 따라 올라가 잡히는 추격 콜",
    badQuote: "“따라가! 다 따라 올라가!”",
    prompt: "적 1명(반피)이 에스컬레이터를 타고 위층으로 도망쳤다. 실전 콜은?",
    choices: [
      "“따라가! 다 같이 에스컬레이터로 올라가!”",
      "“에스컬레이터로 1명 위층 이동, 반피! 나 에스컬레이터 입구 잠글게 너는 반대편 계단으로 협공”",
      "“도망갔으니까 놔두자”",
      "“어디로 갔지? 위로 간 것 같은데”",
    ],
    correctIndex: 1,
    explain: "에스컬레이터는 출구가 하나라 그대로 따라가면 위에서 기다리던 애한테 잡혀요. 출구 잠그는 사람이랑 계단으로 도는 사람을 나눠요.",
    formulaPills: ["① 어디: 에스컬레이터 위층", "② 상태: 1명 반피 도주", "③ 행동: 입구 잠금 · 계단 협공"],
    principleRef: 3,
  },
  {
    id: "bq-26",
    mapTag: "론도 · NEOX 팩토리 (맵 중앙)",
    mapKey: "rondo",
    sourceTag: "에픽 론도 가이드 · 중앙 로테이션",
    category: "circle",
    svgPreset: "hard_shift_circle",
    badLabel: "서클 정보 없이 미루는 이동 콜",
    badQuote: "“서클 어디야? 아 몰라 그냥 가까운 데 가자”",
    prompt: "NEOX 팩토리에서 파밍을 끝냈고 다음 서클이 북동쪽으로 치우쳤다. 오더의 실전 콜은?",
    choices: [
      "“서클 줄어들 때까지 공장에서 더 파밍하자”",
      "“서클 반대쪽으로 크게 돌아서 안전하게 가자”",
      "“각자 알아서 서클 들어와”",
      "“북동 서클, 지금 차량 1대로 출발! 서클 가장자리 능선 먼저 잡고 안쪽은 다음 페이즈에 판단”",
    ],
    correctIndex: 3,
    explain: "NEOX 팩토리는 맵 한가운데라 어디로든 빨리 가요. 근데 일찍 출발할 때 얘기예요. 어디로, 언제 출발할지 한 번에 불러요.",
    formulaPills: ["① 어디: 북동 서클 가장자리 능선", "② 상태: 파밍 완료 · 차량 1대", "③ 행동: 지금 출발"],
    principleRef: 2,
  },
  {
    id: "bq-27",
    mapTag: "론도 · Yu Lin 숲 지대",
    mapKey: "rondo",
    sourceTag: "에픽 론도 가이드 · 숲 시야 제한",
    category: "bearing",
    svgPreset: "compass_bearing",
    badLabel: "어느 나무인지 모르는 숲 콜",
    badQuote: "“나무 뒤! 저 나무! 나무 많잖아 그 나무!”",
    prompt: "Yu Lin 숲 지대에서 나무 사이로 적이 보였다. 랜드마크가 없는 숲에서 실전 콜은?",
    choices: [
      "“저 나무 뒤!”",
      "“숲에 누구 있어 조심해”",
      "“방위 135, 30m, 쓰러진 나무 바로 뒤 1명! 내가 견제할게 좌우로 벌려서 들어가”",
      "“나무 사이 어딘가 소리 났어”",
    ],
    correctIndex: 2,
    explain: "숲에선 ‘저 나무’가 아무 의미 없어요. 방위랑 거리(m) 숫자 두 개가 제일 빠르고, 쓰러진 나무 같은 눈에 띄는 거 하나만 붙여요.",
    formulaPills: ["① 어디: 방위 135 · 30m 쓰러진 나무", "② 상태: 1명", "③ 행동: 견제 · 좌우 벌려 진입"],
    principleRef: 1,
  },
  {
    id: "bq-28",
    mapTag: "론도 · 최종 서클 3팀 대치",
    mapKey: "rondo",
    sourceTag: "MRI 원칙 #6 · 생존 인원 역산",
    category: "killfeed",
    svgPreset: "knock_count",
    badLabel: "적 수를 세지 않고 숨는 콜",
    badQuote: "“몇 명 남았는지 모르겠어, 그냥 끝까지 숨어 있자”",
    prompt: "생존 8명 중 우리 팀 4명 전원 생존. 방금 킬로그에 서쪽 팀이 다른 팀 1명을 처치해 생존이 7명이 됐다. 실전 콜은?",
    choices: [
      "“적 4명 남았어, 조심하자”",
      "“생존 7 중 우리 4, 적 3명! 서쪽 팀 방금 교전했으니 지금 측면 치자”",
      "“킬로그 신경 쓰지 말고 숨어 있자”",
      "“다른 팀끼리 싸우니까 끝날 때까지 무조건 기다리자”",
    ],
    correctIndex: 1,
    explain: "화면 생존 수에서 우리 팀 빼면 남은 적이에요. 방금 싸운 팀은 힐하고 장전하는 중이라 지금 옆을 치기 딱 좋아요.",
    formulaPills: ["① 어디: 서쪽 팀 측면", "② 상태: 적 3명 · 교전 직후", "③ 행동: 지금 측면 진입"],
    principleRef: 6,
  },
  {
    id: "bq-29",
    mapTag: "론도 · 대나무 숲 밖 평지 횡단",
    mapKey: "rondo",
    sourceTag: "에픽 론도 가이드 · 대나무 숲 지형",
    category: "smoke",
    svgPreset: "smoke_timing",
    badLabel: "적 쪽을 막지 못하는 연막 콜",
    badQuote: "“연막 아무 데나 던져! 아 내 발밑에 떨어졌어!”",
    prompt: "대나무 숲 밖 40m 평지를 건너야 하고 북쪽 언덕에 적이 있다. 실전 콜은?",
    choices: [
      "“연막 아끼고 그냥 빨리 뛰자”",
      "“각자 자기 발밑에 연막 하나씩 던지고 뛰어”",
      "“북쪽 언덕 적! 내가 북쪽 방향으로 연막 2개 벽 세우고, 다 퍼지면 동시에 건너”",
      "“한 명씩 차례로 건너자”",
    ],
    correctIndex: 2,
    explain: "연막은 적이랑 내가 갈 길 사이에 벽처럼 세워요. 다 퍼지고 나서 같이 건너야 한 명씩 안 잘려요.",
    formulaPills: ["① 어디: 북쪽 언덕 방향 연막 벽", "② 상태: 40m 평지", "③ 행동: 다 퍼지면 동시 횡단"],
    principleRef: 3,
  },
  {
    id: "bq-30",
    mapTag: "공통 전술 · 차량 이동 중 피격",
    mapKey: "common",
    sourceTag: "공통 전술 · 차량 엄폐 하차",
    category: "vehicle",
    svgPreset: "car_bumper",
    badLabel: "총 맞는 쪽으로 내리게 하는 콜",
    badQuote: "“총 맞아! 다 내려! 아무 데나 내려!”",
    prompt: "차량 이동 중 방위 090(동쪽)에서 총을 맞았다. 운전자의 실전 콜은?",
    choices: [
      "“동쪽에서 쏴! 다 내려!”",
      "“계속 달려, 무시해”",
      "“090 피격! 차 옆면을 동쪽으로 세울게, 내리면 전원 차체 서쪽 뒤로 붙어”",
      "“차에서 내려서 동쪽으로 바로 달려가”",
    ],
    correctIndex: 2,
    explain: "차에서 내리는 순간이 제일 위험해요. 차 옆면을 총 쏘는 쪽으로 세우면 차가 벽이 되고, 내리면 다 반대편에 붙어요.",
    formulaPills: ["① 어디: 방위 090 사격", "② 상태: 차량 피격", "③ 행동: 옆면 세우기 · 서쪽 하차"],
    principleRef: 3,
  },
  {
    id: "bq-31",
    mapTag: "공통 전술 · 팀원 기절 대처",
    mapKey: "common",
    sourceTag: "인벤 팁 · 연막 후 소생",
    category: "knock",
    svgPreset: "smoke_revive",
    badLabel: "같이 기절하러 뛰어가는 콜",
    badQuote: "“어 너 기절했어? 내가 바로 갈게!” (그리고 같이 기절)",
    prompt: "팀원이 개활지에서 기절했고 적 방향은 방위 250으로 확인됐다. 가장 가까운 팀원의 실전 콜은?",
    choices: [
      "“바로 갈게 기다려!”",
      "“250 적! 내가 250 쪽에 연막 2개 깔게, 한 명은 250 견제. 연막 다 퍼지면 소생”",
      "“기절했으면 어쩔 수 없지, 버리고 가자”",
      "“다 같이 기절한 데로 뛰어가자”",
    ],
    correctIndex: 1,
    explain: "기절한 팀원은 쟤네한테 미끼예요. 연막 → 견제 → 소생 순서 안 지키면 살리러 간 사람까지 같이 누워요.",
    formulaPills: ["① 어디: 방위 250 적", "② 상태: 팀원 1기절 · 개활지", "③ 행동: 연막 → 견제 → 소생"],
    principleRef: 5,
  },
  {
    id: "bq-32",
    mapTag: "공통 전술 · 교전 중 오디오 규율",
    mapKey: "common",
    sourceTag: "PC Gamer·가이드 공통 · 교전 중 정보 콜만",
    category: "comms",
    svgPreset: "grid_ping",
    badLabel: "한숨이 콜을 덮어 버리는 마이크",
    badQuote: "“아 아까 그 판도 그렇고 진짜 왜 이래… 어? 지금 누가 쏘는 거야?”",
    prompt: "교전 중 한 팀원이 지난 판 얘기와 감정 섞인 말을 계속해 적 위치 콜이 묻힌다. 오더의 실전 콜은?",
    choices: [
      "“다들 조용히 좀 해!”",
      "“그냥 다 마이크 끄자”",
      "“교전 중엔 콜만! 방위·인원·행동만 말하고 나머진 판 끝나고 하자”",
      "“아 진짜 짜증나 그만해”",
    ],
    correctIndex: 2,
    explain: "교전 중 마이크는 넷이 같이 쓰는 거예요. 한숨이랑 잡담이 섞이면 적 위치 콜이 묻혀요. 싸울 땐 콜만, 얘기는 판 끝나고 해요.",
    formulaPills: ["① 규칙: 교전 중 정보 콜만", "② 형식: 방위 · 인원 · 행동", "③ 복기: 판 끝난 뒤"],
    principleRef: 1,
  },
  {
    id: "bq-33",
    mapTag: "공통 전술 · 기절과 확킬 구분",
    mapKey: "common",
    sourceTag: "MRI 원칙 #6 · 기절/확킬 구분 콜",
    category: "killfeed",
    svgPreset: "knock_count",
    badLabel: "기절인지 킬인지 모르는 콜",
    badQuote: "“한 명 잡았어! 들어가!”",
    prompt: "팀원이 적을 기절시키고 “한 명 잡았어!”라고만 말했다. 팀이 오판하지 않게 하는 실전 콜은?",
    choices: [
      "“한 명 잡았어!”",
      "“맞춘 것 같아”",
      "“다 죽였어 들어가자”",
      "“1명 기절(킬 아님)! 방위 200 바위 뒤, 소생 들어오는지 봐줘”",
    ],
    correctIndex: 3,
    explain: "‘잡았다’만 하면 기절인지 확킬인지 몰라요. 기절이면 소생 막으러 가고 확킬이면 들어가면 되니까 꼭 나눠서 말해요.",
    formulaPills: ["① 어디: 방위 200 바위 뒤", "② 상태: 1명 기절(킬 아님)", "③ 행동: 소생 저지"],
    principleRef: 6,
  },
  {
    id: "bq-34",
    mapTag: "공통 전술 · 연막 후 출발 타이밍",
    mapKey: "common",
    sourceTag: "공통 전술 · 연막 완전 전개 후 동시 이동",
    category: "smoke",
    svgPreset: "smoke_timing",
    badLabel: "연막 터지자마자 뛰어나가는 콜",
    badQuote: "“연막 던졌어 가! 가! 가!” (연막이 아직 얇다)",
    prompt: "지난번 횡단에서 연막이 터지자마자 한 명이 뛰어나가 기절했다. 이번 횡단 때 오더의 실전 콜은?",
    choices: [
      "“연막 투척, 완전히 퍼질 때까지 대기! 내가 ‘고’ 하면 동시에 횡단”",
      "“연막 던지면 각자 알아서 뛰어”",
      "“연막 없이 빨리 뛰는 게 낫겠다”",
      "“한 명 먼저 뛰어서 안전한지 보고 와”",
    ],
    correctIndex: 0,
    explain: "연막은 터진 직후엔 얇아서 실루엣이 다 보여요. 꽉 찰 때까지 기다렸다가 ‘고’ 소리에 같이 건너요.",
    formulaPills: ["① 어디: 횡단 경로", "② 상태: 연막 전개 대기", "③ 행동: ‘고’ 신호에 동시 횡단"],
    principleRef: 3,
  },
]);

// Phase 9 (2026-12-04): 실제 배그 리플레이·인게임 실사 장면(20종 WebP · 960×540) + 34문항 인터랙티브 3D 전술 오버레이 정본
const BRIEFING_SCENES_3D = Object.freeze({
  "bq-01": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_vehicle_cover.webp",
    sceneAlt: "에란겔 언덕길 차량 엄폐 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -7, elevDiff: "차량 근접전 · 앞/뒷범퍼 구분",
      target: Object.freeze({ x: 52, y: 74, z: 36, tag: "적 · 뒷범퍼 반피" }),
      ally: Object.freeze({ x: 24, y: 80, z: 24, tag: "나 · 좌측 각 벌림" }),
      cone: Object.freeze({ fromX: 52, fromY: 74, angle: 215, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 24, y1: 80, cx: 20, cy: 52, x2: 40, y2: 44, tone: "ally" }),
        Object.freeze({ x1: 78, y1: 76, cx: 70, cy: 64, x2: 60, y2: 66, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 54, y: 42, z: 54, text: "뒷범퍼(트렁크) 1명 반피", tone: "danger" }),
        Object.freeze({ x: 22, y: 54, z: 40, text: "좌측 각 벌림", tone: "ally" }),
        Object.freeze({ x: 78, y: 58, z: 38, text: "우측 사선 잠금", tone: "warn" }),
      ]),
    }),
  }),
  "bq-02": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_ridge_rock.webp",
    sceneAlt: "미라마 사막 능선 바위·연기 교전 화면",
    tactical3d: Object.freeze({
      tiltX: 21, tiltY: 6, elevDiff: "능선 고저차 +8m",
      target: Object.freeze({ x: 26, y: 34, z: 42, tag: "적 2명 · 우측 반피" }),
      ally: Object.freeze({ x: 46, y: 80, z: 24, tag: "나 · 앞 연막 전개" }),
      cone: Object.freeze({ fromX: 26, fromY: 34, angle: 64, spread: 42, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 46, y1: 80, cx: 38, cy: 62, x2: 34, y2: 52, tone: "smoke" }),
        Object.freeze({ x1: 74, y1: 72, cx: 56, cy: 48, x2: 32, y2: 36, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 28, y: 18, z: 56, text: "210 능선 첫 바위 2명", tone: "danger" }),
        Object.freeze({ x: 52, y: 54, z: 42, text: "앞 연막 투척", tone: "smoke" }),
        Object.freeze({ x: 76, y: 54, z: 40, text: "포탑 고개 견제", tone: "ally" }),
      ]),
    }),
  }),
  "bq-03": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_house_window.webp",
    sceneAlt: "에란겔 2층 건물 창문 시가전 화면",
    tactical3d: Object.freeze({
      tiltX: 18, tiltY: -6, elevDiff: "2층 창문 +5m",
      target: Object.freeze({ x: 34, y: 52, z: 40, tag: "적 1명 · Mini14" }),
      ally: Object.freeze({ x: 64, y: 80, z: 24, tag: "우리 진입각" }),
      cone: Object.freeze({ fromX: 34, fromY: 52, angle: 34, spread: 46, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 64, y1: 80, cx: 52, cy: 70, x2: 42, y2: 60, tone: "smoke" }),
        Object.freeze({ x1: 78, y1: 62, cx: 60, cy: 52, x2: 40, y2: 52, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 34, y: 28, z: 54, text: "2층 정면 좌측 창문", tone: "danger" }),
        Object.freeze({ x: 68, y: 36, z: 40, text: "포탑 1차 헤드 잠금", tone: "ally" }),
        Object.freeze({ x: 54, y: 74, z: 36, text: "연막 치고 근접 붙기", tone: "smoke" }),
      ]),
    }),
  }),
  "bq-04": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_smoke_revive.webp",
    sceneAlt: "태이고 개활지 연막 횡단 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -6, elevDiff: "개활지 평지 횡단",
      target: Object.freeze({ x: 80, y: 26, z: 38, tag: "우측 능선 적 시야" }),
      ally: Object.freeze({ x: 24, y: 74, z: 24, tag: "연막 2개 대기" }),
      cone: Object.freeze({ fromX: 80, fromY: 26, angle: 148, spread: 48, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 24, y1: 74, cx: 46, cy: 52, x2: 68, y2: 54, tone: "ally" }),
        Object.freeze({ x1: 30, y1: 42, cx: 46, cy: 36, x2: 64, y2: 34, tone: "smoke" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 42, y: 22, z: 52, text: "연막 2개 · 3초 꽉 찬 뒤 출발", tone: "smoke" }),
        Object.freeze({ x: 78, y: 42, z: 44, text: "우측 능선 견제", tone: "danger" }),
        Object.freeze({ x: 30, y: 66, z: 38, text: "동시 횡단 라인", tone: "ally" }),
      ]),
    }),
  }),
  "bq-05": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_highground_circle.webp",
    sceneAlt: "에란겔 3D 고지대 서클과 아래쪽 집 전경",
    tactical3d: Object.freeze({
      tiltX: 22, tiltY: -8, elevDiff: "우리 고지대 +14m 독점",
      target: Object.freeze({ x: 74, y: 58, z: 34, tag: "아래 창고 적 3명" }),
      ally: Object.freeze({ x: 32, y: 34, z: 48, tag: "고지대 4인 포탑" }),
      cone: Object.freeze({ fromX: 32, fromY: 34, angle: 28, spread: 50, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 32, y1: 34, cx: 52, cy: 40, x2: 70, y2: 54, tone: "ally" }),
        Object.freeze({ x1: 74, y1: 58, cx: 78, cy: 42, x2: 86, y2: 34, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 30, y: 18, z: 56, text: "내려가지 마 · 고지대 유지", tone: "ally" }),
        Object.freeze({ x: 74, y: 40, z: 44, text: "창고 연막·힐템만 소모", tone: "danger" }),
        Object.freeze({ x: 64, y: 76, z: 36, text: "자기장으로 태워 정리", tone: "warn" }),
      ]),
    }),
  }),
  "bq-06": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_endgame_nade.webp",
    sceneAlt: "미라마 사막 능선 엔드게임 근접전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: 7, elevDiff: "능선 너머 35m 폭 거리",
      target: Object.freeze({ x: 38, y: 34, z: 40, tag: "적 기절·소생 바위" }),
      ally: Object.freeze({ x: 68, y: 78, z: 24, tag: "반피 노힐 전진" }),
      cone: Object.freeze({ fromX: 38, fromY: 34, angle: 46, spread: 38, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 68, y1: 78, cx: 58, cy: 36, x2: 40, y2: 34, tone: "warn" }),
        Object.freeze({ x1: 68, y1: 78, cx: 56, cy: 62, x2: 48, y2: 50, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 36, y: 18, z: 56, text: "소생 바위 뒤 수류탄 2방", tone: "warn" }),
        Object.freeze({ x: 68, y: 56, z: 44, text: "구상 생략 · 노힐 전진", tone: "ally" }),
        Object.freeze({ x: 22, y: 66, z: 36, text: "포탑 엄호 유지", tone: "ally" }),
      ]),
    }),
  }),
  "bq-07": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_car_push.webp",
    sceneAlt: "론도 차량 2대 언덕·집 돌파 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -7, elevDiff: "차 2대 동시 벽면 돌파",
      target: Object.freeze({ x: 74, y: 24, z: 40, tag: "앞집 잔여 ≤2명" }),
      ally: Object.freeze({ x: 42, y: 66, z: 28, tag: "차 2대 돌파대" }),
      cone: Object.freeze({ fromX: 74, fromY: 24, angle: 138, spread: 42, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 38, y1: 66, cx: 46, cy: 42, x2: 64, y2: 26, tone: "ally" }),
        Object.freeze({ x1: 70, y1: 58, cx: 80, cy: 42, x2: 78, y2: 28, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 70, y: 14, z: 54, text: "킬로그 역산 앞집 최대 2명", tone: "danger" }),
        Object.freeze({ x: 28, y: 36, z: 42, text: "북쪽 총소리 타이밍 진입", tone: "warn" }),
        Object.freeze({ x: 48, y: 78, z: 38, text: "차 2대 좌우 벽면 붙이기", tone: "ally" }),
      ]),
    }),
  }),
  "bq-08": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_lowground_peek.webp",
    sceneAlt: "미라마 저지대 엎드림 vs 고지대 적 차량 화면",
    tactical3d: Object.freeze({
      tiltX: 21, tiltY: 7, elevDiff: "저지대 불리 -10m",
      target: Object.freeze({ x: 76, y: 22, z: 48, tag: "고지대 적 · SR 미확인" }),
      ally: Object.freeze({ x: 52, y: 76, z: 22, tag: "저지대 · 재피킹 금지" }),
      cone: Object.freeze({ fromX: 76, fromY: 22, angle: 124, spread: 50, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 52, y1: 76, cx: 34, cy: 64, x2: 20, y2: 52, tone: "ally" }),
        Object.freeze({ x1: 44, y1: 56, cx: 36, cy: 46, x2: 26, y2: 38, tone: "smoke" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 14, z: 56, text: "고지대 시야 잠김 · 맞딜 금지", tone: "danger" }),
        Object.freeze({ x: 26, y: 36, z: 44, text: "선연막으로 시선 끊기", tone: "smoke" }),
        Object.freeze({ x: 24, y: 68, z: 40, text: "좌측 사각으로 이탈", tone: "ally" }),
      ]),
    }),
  }),
  "bq-09": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_vehicle_park.webp",
    sceneAlt: "태이고 평지 차량 엄폐 수평 주차 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -6, elevDiff: "능선 사각 차량 벽 생성",
      target: Object.freeze({ x: 64, y: 24, z: 38, tag: "전방 능선 적 사선" }),
      ally: Object.freeze({ x: 52, y: 72, z: 28, tag: "옆면 수평 주차" }),
      cone: Object.freeze({ fromX: 64, fromY: 24, angle: 108, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 30, y1: 74, cx: 52, cy: 76, x2: 74, y2: 70, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 52, y: 46, z: 54, text: "앞범퍼 서쪽 · 옆면 수평 주차", tone: "ally" }),
        Object.freeze({ x: 76, y: 66, z: 42, text: "뒷바퀴 사각으로 가리기", tone: "warn" }),
        Object.freeze({ x: 64, y: 16, z: 40, text: "적 정면 사선 차단", tone: "danger" }),
      ]),
    }),
  }),
  "bq-10": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_compound_wall.webp",
    sceneAlt: "에란겔 창고·담장 마당 근접 교차각 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -7, elevDiff: "창고 양문 교차각",
      target: Object.freeze({ x: 26, y: 44, z: 38, tag: "북문 좌측 상자 1명" }),
      ally: Object.freeze({ x: 54, y: 78, z: 24, tag: "화염병 투척각" }),
      cone: Object.freeze({ fromX: 26, fromY: 44, angle: 44, spread: 40, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 54, y1: 78, cx: 40, cy: 40, x2: 28, y2: 46, tone: "warn" }),
        Object.freeze({ x1: 78, y1: 60, cx: 66, cy: 52, x2: 52, y2: 46, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 28, y: 22, z: 54, text: "북문 좌측 파란상자 1명", tone: "danger" }),
        Object.freeze({ x: 52, y: 46, z: 44, text: "화염병으로 몰아내기", tone: "warn" }),
        Object.freeze({ x: 78, y: 44, z: 40, text: "남문 탈출각 포탑 봉쇄", tone: "ally" }),
      ]),
    }),
  }),
  "bq-11": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_ridge_horizon.webp",
    sceneAlt: "미라마 능선 지평선 원거리 교전·포탑 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: 6, elevDiff: "240 능선 횡단 전 제압",
      target: Object.freeze({ x: 60, y: 32, z: 42, tag: "앞 바위 적 포탑" }),
      ally: Object.freeze({ x: 32, y: 72, z: 24, tag: "2초 뒤 날개 이동" }),
      cone: Object.freeze({ fromX: 60, fromY: 32, angle: 142, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 32, y1: 72, cx: 24, cy: 50, x2: 36, y2: 36, tone: "ally" }),
        Object.freeze({ x1: 72, y1: 74, cx: 66, cy: 54, x2: 60, y2: 36, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 60, y: 18, z: 54, text: "출발 전 앞 바위 고개 누르기", tone: "warn" }),
        Object.freeze({ x: 26, y: 46, z: 42, text: "2초 뒤 240 능선 횡단", tone: "ally" }),
        Object.freeze({ x: 78, y: 66, z: 38, text: "포탑 선제 제압사격", tone: "ally" }),
      ]),
    }),
  }),
  "bq-12": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_ridge_flank.webp",
    sceneAlt: "에란겔 차량 엄폐에서 고지대 능선을 올려다보는 화면",
    tactical3d: Object.freeze({
      tiltX: 21, tiltY: -7, elevDiff: "고지대 3인칭 불리 -9m",
      target: Object.freeze({ x: 76, y: 30, z: 48, tag: "고지대 3인칭 잠금" }),
      ally: Object.freeze({ x: 34, y: 70, z: 24, tag: "정면 각 손절" }),
      cone: Object.freeze({ fromX: 76, fromY: 30, angle: 144, spread: 48, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 34, y1: 70, cx: 24, cy: 58, x2: 16, y2: 46, tone: "smoke" }),
        Object.freeze({ x1: 34, y1: 70, cx: 22, cy: 76, x2: 14, y2: 60, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 74, y: 16, z: 56, text: "3인칭 고지대 · 정면 대치 손절", tone: "danger" }),
        Object.freeze({ x: 24, y: 40, z: 44, text: "좌측 차 뒤 연막 전개", tone: "smoke" }),
        Object.freeze({ x: 28, y: 78, z: 40, text: "150 우회 능선 전환", tone: "ally" }),
      ]),
    }),
  }),
  "bq-13": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_house_breach.webp",
    sceneAlt: "태이고 2층 집 외벽·창문·입구 공성 화면",
    tactical3d: Object.freeze({
      tiltX: 18, tiltY: -6, elevDiff: "2층 꺾인 계단 공성",
      target: Object.freeze({ x: 72, y: 46, z: 40, tag: "계단 대기 적 1명" }),
      ally: Object.freeze({ x: 46, y: 78, z: 24, tag: "2인 동시 진입조" }),
      cone: Object.freeze({ fromX: 72, fromY: 46, angle: 144, spread: 36, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 46, y1: 78, cx: 60, cy: 52, x2: 70, y2: 46, tone: "warn" }),
        Object.freeze({ x1: 38, y1: 80, cx: 56, cy: 70, x2: 68, y2: 56, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 24, z: 54, text: "벽 튕겨 섬광 · 폭음 직후 진입", tone: "warn" }),
        Object.freeze({ x: 34, y: 44, z: 40, text: "1층 창문 백업 사선", tone: "ally" }),
        Object.freeze({ x: 52, y: 78, z: 38, text: "팀섬광 없이 2:1 진입", tone: "ally" }),
      ]),
    }),
  }),
  "bq-14": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_smoke_revive.webp",
    sceneAlt: "평지 개활지 60m 연막길 3단 연결 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -7, elevDiff: "60m 평지 연막 체인",
      target: Object.freeze({ x: 78, y: 24, z: 38, tag: "서클 안 수비 사선" }),
      ally: Object.freeze({ x: 20, y: 76, z: 24, tag: "1번 20m → 2번 40m → 3번 턱" }),
      cone: Object.freeze({ fromX: 78, fromY: 24, angle: 146, spread: 48, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 20, y1: 76, cx: 44, cy: 56, x2: 72, y2: 40, tone: "smoke" }),
        Object.freeze({ x1: 22, y1: 80, cx: 48, cy: 62, x2: 74, y2: 48, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 28, y: 58, z: 48, text: "① 20m 첫 연막", tone: "smoke" }),
        Object.freeze({ x: 50, y: 42, z: 52, text: "② 40m 중간 연결", tone: "smoke" }),
        Object.freeze({ x: 74, y: 34, z: 54, text: "③ 서클 턱 마감", tone: "ally" }),
      ]),
    }),
  }),
  "bq-15": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_road_vehicle.webp",
    sceneAlt: "미라마 도로 차량 추격 및 바퀴 사격 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: 7, elevDiff: "도로 이동 차량 제압",
      target: Object.freeze({ x: 46, y: 66, z: 38, tag: "우측 앞바퀴 집중" }),
      ally: Object.freeze({ x: 22, y: 34, z: 28, tag: "4인 동시 타이어 사격" }),
      cone: Object.freeze({ fromX: 22, fromY: 34, angle: 44, spread: 34, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 22, y1: 34, cx: 34, cy: 48, x2: 45, y2: 64, tone: "warn" }),
        Object.freeze({ x1: 58, y1: 58, cx: 70, cy: 52, x2: 82, y2: 46, tone: "danger" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 44, y: 42, z: 54, text: "조수석 반피 · 우측 앞바퀴 1순위", tone: "warn" }),
        Object.freeze({ x: 78, y: 34, z: 42, text: "서쪽 도로 3명 이동 중", tone: "danger" }),
        Object.freeze({ x: 24, y: 22, z: 40, text: "바퀴 터뜨리고 바로 추격", tone: "ally" }),
      ]),
    }),
  }),
  "bq-16": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_highground_circle.webp",
    sceneAlt: "에란겔 고지대 포탑 시야 · 방위 045 능선 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -6, elevDiff: "나침반 방위 045° 기준",
      target: Object.freeze({ x: 70, y: 28, z: 42, tag: "방위 045 능선 2명" }),
      ally: Object.freeze({ x: 30, y: 70, z: 28, tag: "옥상 포탑 · 방위 기준" }),
      cone: Object.freeze({ fromX: 30, fromY: 70, angle: 318, spread: 36, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 30, y1: 70, cx: 50, cy: 48, x2: 68, y2: 30, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 70, y: 16, z: 56, text: "방위 045 능선 2명 풀피", tone: "danger" }),
        Object.freeze({ x: 30, y: 52, z: 44, text: "‘내 2시’ 금지 → 숫자 방위", tone: "warn" }),
        Object.freeze({ x: 56, y: 72, z: 38, text: "포탑 유지 + 연막 보험", tone: "ally" }),
      ]),
    }),
  }),
  "bq-17": Object.freeze({
    sceneImg: "/pubg-app-scenes/erangel_vehicle_cover.webp",
    sceneAlt: "에란겔 차량 이동 로테이션 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -5, elevDiff: "오더 이동 핑 1개 원칙",
      target: Object.freeze({ x: 56, y: 24, z: 42, tag: "오더 단일 이동 핑" }),
      ally: Object.freeze({ x: 52, y: 72, z: 26, tag: "차량 2대 남동 이동" }),
      cone: Object.freeze({ fromX: 52, fromY: 72, angle: 274, spread: 40, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 52, y1: 72, cx: 48, cy: 48, x2: 56, y2: 26, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 56, y: 14, z: 54, text: "오더 핑 1개만 유지 · 나머지 삭제", tone: "ally" }),
        Object.freeze({ x: 24, y: 48, z: 42, text: "적 위치는 핑 말고 방위+지형", tone: "warn" }),
        Object.freeze({ x: 78, y: 66, z: 38, text: "차 2대 남동 능선 따라 이동", tone: "ally" }),
      ]),
    }),
  }),
  "bq-18": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_town_building.webp",
    sceneAlt: "미라마 도심 건물 외벽·입구 시가전 화면",
    tactical3d: Object.freeze({
      tiltX: 18, tiltY: 6, elevDiff: "건물 면(남/동) 고정 좌표",
      target: Object.freeze({ x: 70, y: 30, z: 44, tag: "남쪽 면 2층 동쪽 끝" }),
      ally: Object.freeze({ x: 46, y: 78, z: 24, tag: "남쪽 잠금 · 북쪽 계단" }),
      cone: Object.freeze({ fromX: 70, fromY: 30, angle: 122, spread: 40, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 46, y1: 78, cx: 56, cy: 56, x2: 68, y2: 34, tone: "ally" }),
        Object.freeze({ x1: 26, y1: 56, cx: 42, cy: 48, x2: 62, y2: 52, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 68, y: 16, z: 56, text: "남쪽 면 2층 동쪽 끝 창문 SR", tone: "danger" }),
        Object.freeze({ x: 28, y: 40, z: 42, text: "좌/우 뒤집힘 방지 → 방위 면", tone: "warn" }),
        Object.freeze({ x: 50, y: 76, z: 38, text: "남쪽 잠금 · 북쪽 계단 체크", tone: "ally" }),
      ]),
    }),
  }),
  "bq-19": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_ridge_horizon.webp",
    sceneAlt: "미라마 로스 레오네스 외곽 꺾이는 능선 화면",
    tactical3d: Object.freeze({
      tiltX: 21, tiltY: 7, elevDiff: "방위 300 서쪽 꺾임 바위",
      target: Object.freeze({ x: 74, y: 36, z: 42, tag: "서쪽 꺾임 큰 바위 1명" }),
      ally: Object.freeze({ x: 34, y: 74, z: 24, tag: "앞각 고정 · 꺾임 사각 분담" }),
      cone: Object.freeze({ fromX: 74, fromY: 36, angle: 150, spread: 42, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 34, y1: 74, cx: 52, cy: 56, x2: 70, y2: 38, tone: "ally" }),
        Object.freeze({ x1: 76, y1: 72, cx: 82, cy: 54, x2: 78, y2: 40, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 20, z: 56, text: "방위 300 · 서쪽 꺾임 큰 바위", tone: "danger" }),
        Object.freeze({ x: 32, y: 48, z: 42, text: "앞각 내가 잠금", tone: "ally" }),
        Object.freeze({ x: 78, y: 68, z: 40, text: "꺾인 쪽 사각 막기", tone: "warn" }),
      ]),
    }),
  }),
  "bq-20": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_house_breach.webp",
    sceneAlt: "태이고 호산 교도소 담장·건물 근접 교전 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -6, elevDiff: "킬로그 즉사 = 전멸 판정",
      target: Object.freeze({ x: 72, y: 46, z: 38, tag: "기절 없이 즉사 → 0명" }),
      ally: Object.freeze({ x: 46, y: 78, z: 24, tag: "즉시 다음 팀 경계" }),
      cone: Object.freeze({ fromX: 46, fromY: 78, angle: 310, spread: 54, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 46, y1: 78, cx: 34, cy: 52, x2: 24, y2: 34, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 26, z: 54, text: "즉사 확인 = 그 팀 전멸(잔여 0)", tone: "ally" }),
        Object.freeze({ x: 28, y: 34, z: 46, text: "바로 다음 팀 방향 전환", tone: "warn" }),
        Object.freeze({ x: 48, y: 76, z: 38, text: "불필요한 대기 시간 제거", tone: "ally" }),
      ]),
    }),
  }),
  "bq-21": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_smoke_revive.webp",
    sceneAlt: "태이고 개활지 기절 · 연막 소생 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -6, elevDiff: "기절 본인 → 총성 방위 전달",
      target: Object.freeze({ x: 78, y: 22, z: 42, tag: "방위 170 단발 SR 추정" }),
      ally: Object.freeze({ x: 48, y: 48, z: 28, tag: "나 기절 · 남쪽 연막 2개 요청" }),
      cone: Object.freeze({ fromX: 78, fromY: 22, angle: 142, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 24, y1: 72, cx: 38, cy: 60, x2: 46, y2: 50, tone: "ally" }),
        Object.freeze({ x1: 56, y1: 38, cx: 64, cy: 34, x2: 70, y2: 30, tone: "smoke" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 76, y: 14, z: 56, text: "방위 170 총성 · 단발 SR", tone: "danger" }),
        Object.freeze({ x: 48, y: 32, z: 46, text: "내 남쪽 연막 2개 먼저", tone: "smoke" }),
        Object.freeze({ x: 26, y: 72, z: 38, text: "연막 퍼진 뒤 안전 소생", tone: "ally" }),
      ]),
    }),
  }),
  "bq-22": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_vehicle_park.webp",
    sceneAlt: "태이고 도로 위 차량 앞범퍼(엔진) 엄폐 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -6, elevDiff: "차량 고정 좌표 · 앞범퍼(엔진)",
      target: Object.freeze({ x: 52, y: 58, z: 38, tag: "앞범퍼(엔진) 1명 반피" }),
      ally: Object.freeze({ x: 26, y: 78, z: 24, tag: "앞범퍼 각 · 바퀴 밑 분담" }),
      cone: Object.freeze({ fromX: 52, fromY: 58, angle: 152, spread: 40, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 26, y1: 78, cx: 36, cy: 68, x2: 48, y2: 60, tone: "ally" }),
        Object.freeze({ x1: 76, y1: 78, cx: 66, cy: 76, x2: 54, y2: 74, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 52, y: 36, z: 54, text: "파란 세단 앞범퍼(엔진) 1명 반피", tone: "danger" }),
        Object.freeze({ x: 24, y: 60, z: 42, text: "내가 앞범퍼 상단 각", tone: "ally" }),
        Object.freeze({ x: 76, y: 72, z: 40, text: "너는 차 밑 바퀴 사이 감시", tone: "warn" }),
      ]),
    }),
  }),
  "bq-23": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_rock_plain.webp",
    sceneAlt: "태이고 평원 통나무 엄폐와 앞집 55m 교전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -7, elevDiff: "55m 소생각 · 노힐 수류탄",
      target: Object.freeze({ x: 72, y: 38, z: 40, tag: "1기절 · 1소생 고정" }),
      ally: Object.freeze({ x: 50, y: 78, z: 24, tag: "피 40% 노힐 전진" }),
      cone: Object.freeze({ fromX: 72, fromY: 38, angle: 132, spread: 36, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 50, y1: 78, cx: 64, cy: 40, x2: 72, y2: 38, tone: "warn" }),
        Object.freeze({ x1: 24, y1: 60, cx: 48, cy: 46, x2: 68, y2: 40, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 20, z: 56, text: "소생 중 이동 불가 → 수류탄", tone: "warn" }),
        Object.freeze({ x: 50, y: 62, z: 44, text: "구상 생략 · 폭 거리 바로 붙기", tone: "ally" }),
        Object.freeze({ x: 24, y: 44, z: 38, text: "포탑은 소생 각만 잠금", tone: "ally" }),
      ]),
    }),
  }),
  "bq-24": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_skyline_ridge.webp",
    sceneAlt: "론도 자데나 시티 고층 빌딩 스카이라인 전경",
    tactical3d: Object.freeze({
      tiltX: 21, tiltY: -7, elevDiff: "고층 빌딩 +22m 저격각",
      target: Object.freeze({ x: 36, y: 24, z: 50, tag: "방위 020 옥상 바로 아래층 SR" }),
      ally: Object.freeze({ x: 54, y: 74, z: 24, tag: "연막 차단 → 정문 접근" }),
      cone: Object.freeze({ fromX: 36, fromY: 24, angle: 72, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 54, y1: 74, cx: 46, cy: 54, x2: 38, y2: 38, tone: "smoke" }),
        Object.freeze({ x1: 54, y1: 74, cx: 36, cy: 62, x2: 32, y2: 42, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 36, y: 12, z: 56, text: "층수 세지 말고 ‘옥상 바로 아래층’", tone: "danger" }),
        Object.freeze({ x: 64, y: 48, z: 44, text: "연막으로 저격 시야 끊기", tone: "smoke" }),
        Object.freeze({ x: 26, y: 64, z: 38, text: "빌딩 정문 사각으로 붙기", tone: "ally" }),
      ]),
    }),
  }),
  "bq-25": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_car_push.webp",
    sceneAlt: "론도 도심 진입 및 양각 협공 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -6, elevDiff: "단일 출구 잠금 + 우회 협공",
      target: Object.freeze({ x: 76, y: 28, z: 42, tag: "위층 도주 적 1명 반피" }),
      ally: Object.freeze({ x: 42, y: 66, z: 26, tag: "입구 잠금 · 반대편 계단 우회" }),
      cone: Object.freeze({ fromX: 76, fromY: 28, angle: 146, spread: 38, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 42, y1: 66, cx: 56, cy: 48, x2: 72, y2: 32, tone: "warn" }),
        Object.freeze({ x1: 24, y1: 74, cx: 18, cy: 44, x2: 64, y2: 24, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 74, y: 16, z: 56, text: "그대로 따라가기 금지 · 대기각 위험", tone: "danger" }),
        Object.freeze({ x: 54, y: 54, z: 44, text: "1명 에스컬레이터 입구 잠금", tone: "warn" }),
        Object.freeze({ x: 24, y: 36, z: 42, text: "1명 반대편 계단으로 협공", tone: "ally" }),
      ]),
    }),
  }),
  "bq-26": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_skyline_ridge.webp",
    sceneAlt: "론도 중앙 지역에서 북동 서클 능선으로 이동하는 3D 뷰",
    tactical3d: Object.freeze({
      tiltX: 22, tiltY: 7, elevDiff: "중앙 출발 → 북동 서클 턱",
      target: Object.freeze({ x: 74, y: 30, z: 42, tag: "북동 서클 가장자리 능선" }),
      ally: Object.freeze({ x: 38, y: 72, z: 26, tag: "NEOX 파밍 완료 · 지금 출발" }),
      cone: Object.freeze({ fromX: 38, fromY: 72, angle: 312, spread: 40, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 38, y1: 72, cx: 58, cy: 54, x2: 72, y2: 34, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 72, y: 18, z: 56, text: "북동 서클 능선 선점", tone: "ally" }),
        Object.freeze({ x: 34, y: 54, z: 44, text: "차 1대 · 지금 즉시 출발", tone: "warn" }),
        Object.freeze({ x: 68, y: 66, z: 38, text: "안쪽 진입은 다음 페이즈 판단", tone: "ally" }),
      ]),
    }),
  }),
  "bq-27": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_forest_karst.webp",
    sceneAlt: "론도 Yu Lin 숲 나무 지대와 기암 능선 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -6, elevDiff: "숲 시야 제한 · 방위+거리(m)",
      target: Object.freeze({ x: 32, y: 46, z: 38, tag: "방위 135 · 30m 쓰러진 나무" }),
      ally: Object.freeze({ x: 52, y: 80, z: 24, tag: "정면 견제 · 좌우 벌려 진입" }),
      cone: Object.freeze({ fromX: 32, fromY: 46, angle: 64, spread: 42, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 52, y1: 80, cx: 30, cy: 70, x2: 26, y2: 52, tone: "ally" }),
        Object.freeze({ x1: 52, y1: 80, cx: 66, cy: 62, x2: 42, y2: 48, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 34, y: 24, z: 54, text: "방위 135 · 30m 쓰러진 나무 1명", tone: "danger" }),
        Object.freeze({ x: 72, y: 46, z: 42, text: "‘저 나무’ 금지 → 숫자 2개 필수", tone: "warn" }),
        Object.freeze({ x: 52, y: 74, z: 38, text: "견제 + 좌우 벌려 협공", tone: "ally" }),
      ]),
    }),
  }),
  "bq-28": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_aerial_3d.webp",
    sceneAlt: "론도 최종 서클 3D 항공 전경 · 도로와 능선 구도",
    tactical3d: Object.freeze({
      tiltX: 23, tiltY: -8, elevDiff: "3D 항공 전술 · 생존 7(적 3)",
      target: Object.freeze({ x: 30, y: 44, z: 42, tag: "서쪽 팀 · 방금 교전 직후" }),
      ally: Object.freeze({ x: 64, y: 68, z: 30, tag: "우리 4명 전원 생존" }),
      cone: Object.freeze({ fromX: 30, fromY: 44, angle: 315, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 64, y1: 68, cx: 48, cy: 60, x2: 34, y2: 48, tone: "ally" }),
        Object.freeze({ x1: 64, y1: 68, cx: 52, cy: 40, x2: 36, y2: 40, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 30, y: 24, z: 56, text: "생존 7 − 우리 4 = 적 3명", tone: "danger" }),
        Object.freeze({ x: 70, y: 44, z: 46, text: "힐·장전 타이밍 측면 타격", tone: "warn" }),
        Object.freeze({ x: 62, y: 78, z: 40, text: "4인 풀스쿼드 수적 우세", tone: "ally" }),
      ]),
    }),
  }),
  "bq-29": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_smoke_field.webp",
    sceneAlt: "론도 평지 40m 횡단과 북쪽 언덕 연막 벽 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: 6, elevDiff: "북쪽 언덕 사선 차단 연막 벽",
      target: Object.freeze({ x: 64, y: 22, z: 44, tag: "북쪽 언덕 적 시야" }),
      ally: Object.freeze({ x: 36, y: 74, z: 24, tag: "40m 평지 동시 횡단" }),
      cone: Object.freeze({ fromX: 64, fromY: 22, angle: 122, spread: 50, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 36, y1: 74, cx: 56, cy: 66, x2: 78, y2: 60, tone: "ally" }),
        Object.freeze({ x1: 36, y1: 48, cx: 54, cy: 44, x2: 72, y2: 40, tone: "smoke" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 64, y: 12, z: 56, text: "북쪽 언덕 적 사선", tone: "danger" }),
        Object.freeze({ x: 54, y: 38, z: 48, text: "적과 길 사이에 연막 2개 벽", tone: "smoke" }),
        Object.freeze({ x: 68, y: 72, z: 38, text: "다 퍼진 뒤 동시 횡단", tone: "ally" }),
      ]),
    }),
  }),
  "bq-30": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_vehicle_park.webp",
    sceneAlt: "차량 이동 중 동쪽 피격 시 차체 엄폐 하차 화면",
    tactical3d: Object.freeze({
      tiltX: 19, tiltY: -7, elevDiff: "090(동) 피격 → 서쪽 하차",
      target: Object.freeze({ x: 84, y: 36, z: 40, tag: "방위 090(동) 사격" }),
      ally: Object.freeze({ x: 46, y: 72, z: 28, tag: "차체 서쪽 엄폐 하차" }),
      cone: Object.freeze({ fromX: 84, fromY: 36, angle: 150, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 52, y1: 68, cx: 38, cy: 70, x2: 26, y2: 72, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 80, y: 22, z: 54, text: "090(동) 피격 방향", tone: "danger" }),
        Object.freeze({ x: 52, y: 48, z: 46, text: "차 옆면을 동쪽으로 세워 방패화", tone: "warn" }),
        Object.freeze({ x: 24, y: 76, z: 40, text: "전원 반대편(서쪽) 하차", tone: "ally" }),
      ]),
    }),
  }),
  "bq-31": Object.freeze({
    sceneImg: "/pubg-app-scenes/taego_smoke_revive.webp",
    sceneAlt: "개활지 팀원 기절 · 연막→견제→소생 순서 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: 6, elevDiff: "연막 → 견제 → 소생 3단계",
      target: Object.freeze({ x: 24, y: 22, z: 42, tag: "방위 250 적 · 미끼 감시" }),
      ally: Object.freeze({ x: 48, y: 48, z: 28, tag: "기절 팀원 · 연막 2개 후 소생" }),
      cone: Object.freeze({ fromX: 24, fromY: 22, angle: 44, spread: 44, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 74, y1: 72, cx: 56, cy: 52, x2: 34, y2: 34, tone: "smoke" }),
        Object.freeze({ x1: 76, y1: 52, cx: 54, cy: 36, x2: 28, y2: 24, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 26, y: 12, z: 56, text: "250 적 · 기절한 팀원은 미끼", tone: "danger" }),
        Object.freeze({ x: 48, y: 34, z: 48, text: "① 250 방향 연막 2개", tone: "smoke" }),
        Object.freeze({ x: 74, y: 64, z: 40, text: "② 1명 견제 → ③ 퍼지면 소생", tone: "ally" }),
      ]),
    }),
  }),
  "bq-32": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_aerial_3d.webp",
    sceneAlt: "스쿼드 교전 3D 구도 · 오디오 규율 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 22, tiltY: -6, elevDiff: "교전 중 마이크 3요소만",
      target: Object.freeze({ x: 44, y: 36, z: 40, tag: "교전 대상 · 방위+인원" }),
      ally: Object.freeze({ x: 54, y: 74, z: 28, tag: "스쿼드 공용 오디오 채널" }),
      cone: Object.freeze({ fromX: 54, fromY: 74, angle: 256, spread: 44, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 54, y1: 74, cx: 48, cy: 56, x2: 44, y2: 40, tone: "ally" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 46, y: 20, z: 56, text: "① 방위 · ② 인원 · ③ 행동만", tone: "ally" }),
        Object.freeze({ x: 76, y: 50, z: 44, text: "한숨·지난 판 얘기 금지", tone: "danger" }),
        Object.freeze({ x: 26, y: 66, z: 38, text: "복기는 판 끝난 뒤", tone: "warn" }),
      ]),
    }),
  }),
  "bq-33": Object.freeze({
    sceneImg: "/pubg-app-scenes/miramar_ridge_rock.webp",
    sceneAlt: "미라마 바위 뒤 적 기절 · 소생 저지 구도 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: 6, elevDiff: "기절(킬 아님) · 소생 저지",
      target: Object.freeze({ x: 28, y: 36, z: 42, tag: "200 바위 뒤 1명 기절" }),
      ally: Object.freeze({ x: 54, y: 78, z: 24, tag: "소생 진입 여부 감시" }),
      cone: Object.freeze({ fromX: 54, fromY: 78, angle: 238, spread: 36, tone: "ally" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 54, y1: 78, cx: 42, cy: 56, x2: 30, y2: 38, tone: "warn" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 30, y: 18, z: 56, text: "1명 기절(킬 아님) 명확히 구분", tone: "warn" }),
        Object.freeze({ x: 72, y: 42, z: 44, text: "확킬 착각 → 무리한 돌진 방지", tone: "danger" }),
        Object.freeze({ x: 56, y: 74, z: 38, text: "소생 붙는 적까지 각 잠금", tone: "ally" }),
      ]),
    }),
  }),
  "bq-34": Object.freeze({
    sceneImg: "/pubg-app-scenes/rondo_smoke_field.webp",
    sceneAlt: "개활지 연막 완전 전개 후 동시 횡단 실전 화면",
    tactical3d: Object.freeze({
      tiltX: 20, tiltY: -6, elevDiff: "연막 전개 3초 대기 → 동시 출발",
      target: Object.freeze({ x: 70, y: 26, z: 40, tag: "적 시야 · 얇은 연막 투시 위험" }),
      ally: Object.freeze({ x: 36, y: 74, z: 24, tag: "오더 ‘고’ 신호 대기" }),
      cone: Object.freeze({ fromX: 70, fromY: 26, angle: 130, spread: 46, tone: "danger" }),
      arrows: Object.freeze([
        Object.freeze({ x1: 36, y1: 74, cx: 56, cy: 62, x2: 76, y2: 52, tone: "ally" }),
        Object.freeze({ x1: 42, y1: 48, cx: 56, cy: 44, x2: 72, y2: 38, tone: "smoke" }),
      ]),
      callouts: Object.freeze([
        Object.freeze({ x: 54, y: 36, z: 54, text: "연막 꽉 찰 때까지 대기", tone: "smoke" }),
        Object.freeze({ x: 72, y: 16, z: 46, text: "터진 직후엔 실루엣 다 보임", tone: "danger" }),
        Object.freeze({ x: 34, y: 70, z: 40, text: "‘고’ 신호에 전원 동시 횡단", tone: "ally" }),
      ]),
    }),
  }),
});

const BRIEFING_SCENE_VIDEOS = Object.freeze({
  "/pubg-app-scenes/erangel_vehicle_cover.webp": "/pubg-app-scenes/erangel_vehicle_cover.mp4",
  "/pubg-app-scenes/erangel_highground_circle.webp": "/pubg-app-scenes/erangel_highground_circle.mp4",
  "/pubg-app-scenes/miramar_ridge_rock.webp": "/pubg-app-scenes/miramar_ridge_rock.mp4",
  "/pubg-app-scenes/miramar_lowground_peek.webp": "/pubg-app-scenes/miramar_lowground_peek.mp4",
  "/pubg-app-scenes/taego_smoke_revive.webp": "/pubg-app-scenes/taego_smoke_revive.mp4",
  "/pubg-app-scenes/taego_house_breach.webp": "/pubg-app-scenes/taego_house_breach.mp4",
  "/pubg-app-scenes/rondo_aerial_3d.webp": "/pubg-app-scenes/rondo_aerial_3d.mp4",
  "/pubg-app-scenes/rondo_car_push.webp": "/pubg-app-scenes/rondo_car_push.mp4",
});

const BRIEFING_QUESTIONS = Object.freeze(
  BRIEFING_QUESTIONS_RAW.map(function (q) {
    const s = BRIEFING_SCENES_3D[q.id];
    const video = s ? (BRIEFING_SCENE_VIDEOS[s.sceneImg] || "") : "";
    return Object.freeze(Object.assign({}, q, s ? {
      sceneImg: s.sceneImg,
      sceneVideo: video,
      sceneAlt: s.sceneAlt,
      tactical3d: s.tactical3d,
    } : {}));
  })
);

// ── 2) 4대 맵 + 공통 전술 필터 탭 & 카테고리 라벨 ─────────────────────────
const MAP_FILTERS = Object.freeze([
  Object.freeze({ key: "all", label: "전체" }),
  Object.freeze({ key: "erangel", label: "에란겔" }),
  Object.freeze({ key: "miramar", label: "미라마" }),
  Object.freeze({ key: "taego", label: "태이고" }),
  Object.freeze({ key: "rondo", label: "론도" }),
  Object.freeze({ key: "common", label: "공통 전술" }),
]);

const CATEGORY_LABELS = Object.freeze({
  bumper: "차량 범퍼",
  ridge: "능선",
  window: "건물·창문",
  smoke: "연막",
  circle: "서클 운영",
  grenade: "노힐 투척",
  killfeed: "킬로그 역산",
  vehicle: "차량",
  bearing: "방위각",
  rotation: "이동·핑",
  knock: "기절 대처",
  comms: "콜 규율",
});

function filterQuestions(list, opts) {
  const o = opts || {};
  const map = String(o.map || "all").toLowerCase();
  const category = String(o.category || "all").toLowerCase();
  return list.filter(function (q) {
    if (map !== "all" && q.mapKey !== map) return false;
    if (category !== "all" && q.category !== category) return false;
    return true;
  });
}

// ── 3) 오답노트 (틀린 문항 다시 풀기) — 순수 상태 전이 ─────────────────────
// state: { items: { [questionId]: { wrongCount, lastWrongAt } }, cleared: number }
// 오답 → 노트에 추가(횟수 누적) · 노트 문항을 다시 맞히면 노트에서 제거(cleared +1)
function applyWrongNote(prevState, questionId, isCorrect, nowMs) {
  const prev = prevState && typeof prevState === "object" ? prevState : {};
  const items = Object.assign({}, prev.items || {});
  let cleared = Math.max(0, Number(prev.cleared) || 0);
  const id = String(questionId || "");
  if (!id) return { items: items, cleared: cleared };
  if (isCorrect) {
    if (items[id]) {
      delete items[id];
      cleared += 1;
    }
  } else {
    const cur = items[id] || { wrongCount: 0 };
    items[id] = { wrongCount: (Number(cur.wrongCount) || 0) + 1, lastWrongAt: Number(nowMs) || 0 };
  }
  return { items: items, cleared: cleared };
}

// 많이 틀린 문항 → 최근에 틀린 문항 순으로 다시 풀기 목록을 만든다(없는 id 는 건너뜀)
function buildRetryList(state, questions) {
  const items = (state && state.items) || {};
  const byId = {};
  questions.forEach(function (q) { byId[q.id] = q; });
  return Object.keys(items)
    .filter(function (id) { return Boolean(byId[id]); })
    .sort(function (a, b) {
      const d = (items[b].wrongCount || 0) - (items[a].wrongCount || 0);
      return d !== 0 ? d : (items[b].lastWrongAt || 0) - (items[a].lastWrongAt || 0);
    })
    .map(function (id) { return byId[id]; });
}

// ── 4) 깐부 매너/브리핑 스타일 태그 & 궁합 % (BG-TI + 매너 태그 + 마이크) ────
const MANNER_TAGS = Object.freeze([
  Object.freeze({ key: "brief3s", label: "실전 브리핑 지향" }),
  Object.freeze({ key: "mic_required", label: "마이크 필수" }),
  Object.freeze({ key: "mental_clean", label: "멘탈 클린" }),
  Object.freeze({ key: "order_pref", label: "오더 선호" }),
  Object.freeze({ key: "backup_smoke", label: "백업/연막" }),
]);
const MANNER_TAG_KEYS = MANNER_TAGS.map(function (t) { return t.key; });

function bgtiCompatibility(myCode, partnerCode, bestPairOf) {
  if (!myCode || !partnerCode || myCode.length !== 4 || partnerCode.length !== 4) return 82;
  if (bestPairOf && bestPairOf[myCode] === partnerCode) return 97;
  let score = 74;
  if (myCode[1] !== partnerCode[1]) score += 10;
  if (myCode[2] !== partnerCode[2]) score += 10;
  if (myCode[3] === partnerCode[3]) score += 8;
  if (myCode[0] === partnerCode[0]) score += 3;
  return Math.min(96, score);
}

// me: { bgti, tags[], micOn } · partner: { bgtiCode, mannerTags[], micOn }
// 반환: { pct(40~99), reasons[] } — 내 태그가 비어 있으면 BG-TI 궁합과 동일(하위 호환)
function computeKkanbuMatch(me, partner, bestPairOf) {
  const m = me || {};
  const p = partner || {};
  const myTags = (m.tags || []).filter(function (t) { return MANNER_TAG_KEYS.indexOf(t) >= 0; });
  const pTags = (p.mannerTags || []).filter(function (t) { return MANNER_TAG_KEYS.indexOf(t) >= 0; });
  const base = bgtiCompatibility(m.bgti || "CABR", p.bgtiCode || "", bestPairOf);
  const reasons = [];
  if (base >= 97) reasons.push("BG-TI 찰떡 페어");
  let adj = 0;
  if (myTags.length) {
    const shared = myTags.filter(function (t) { return pTags.indexOf(t) >= 0; });
    if (shared.length) {
      adj += Math.min(3, shared.length) * 2;
      reasons.push("매너 태그 " + shared.length + "개 일치");
    }
    const iOrder = myTags.indexOf("order_pref") >= 0;
    const iBackup = myTags.indexOf("backup_smoke") >= 0;
    const pOrder = pTags.indexOf("order_pref") >= 0;
    const pBackup = pTags.indexOf("backup_smoke") >= 0;
    if ((iOrder && pBackup && !pOrder) || (iBackup && pOrder && !iOrder)) {
      adj += 6;
      reasons.push("오더 ↔ 백업 역할 보완");
    } else if (iOrder && pOrder) {
      adj -= 6;
      reasons.push("오더 두 명 · 콜 충돌 주의");
    }
    if (myTags.indexOf("mic_required") >= 0 && p.micOn !== true) {
      adj -= 15;
      reasons.push("마이크 필수 조건 불일치");
    }
    if (myTags.indexOf("mental_clean") >= 0 && pTags.indexOf("mental_clean") >= 0) {
      adj += 2;
    }
  }
  const pct = Math.max(40, Math.min(99, Math.round(base + adj)));
  return { pct: pct, reasons: reasons };
}

// ── 5) 인터랙티브 서바이버 교과서 3개 챕터 (읽기 → 체크리스트 → 중간 퀴즈 → 해금) ──
const SURVIVOR_BOOK = Object.freeze([
  {
    id: "ch-1",
    numberLabel: "Ch.1",
    title: "불리한 각에서의 조급한 피킹 끊기",
    principleRef: 1,
    readMinutes: 4,
    svgPreset: "low_ground_peek",
    sections: [
      {
        heading: "왜 같은 각으로 다시 고개를 내미는가",
        body: "인원이 불리하거나 저지대에 있을 때 가장 흔한 실수는 ‘빨리 한 명 눕혀야 한다’는 조급함으로 방금 쏜 자리에서 다시 피킹하는 것입니다. 상대는 이미 그 자리에 조준을 고정해 두었기 때문에, 같은 각 재피킹은 상대가 기다리는 곳에 머리를 내미는 행동이 됩니다.",
      },
      {
        heading: "끊는 3단계: 멈춤 → 정보 → 각 변경",
        body: "① 맞았거나 한 번 쏜 직후에는 같은 각을 금지합니다. ② 상대 총소리가 단발(볼트액션 SR)인지 연사인지, 몇 명이 쏘는지부터 확인하고 팀에 넘깁니다. ③ 연막을 깔거나 다른 엄폐물로 옮겨 ‘상대가 예상하지 못한 각’에서 다시 시작합니다.",
      },
      {
        heading: "3인칭 시야가 만드는 불리한 각",
        body: "3인칭(TPP)에서는 상대가 벽 뒤에 몸을 숨긴 채 화면으로 나를 볼 수 있습니다. 내가 상대를 못 보는데 상대는 나를 볼 수 있는 각이라면, 그 각에서 버티거나 피킹하는 것 자체가 손해입니다. 각을 버리는 것도 실력입니다.",
      },
    ],
    checklist: [
      { id: "c1-1", label: "같은 엄폐물·같은 각으로 두 번 연속 피킹하지 않는다" },
      { id: "c1-2", label: "맞은 직후엔 상대 화기(단발/연사)와 인원부터 확인해 콜한다" },
      { id: "c1-3", label: "각을 바꿀 땐 연막을 깔거나 다른 엄폐물로 옮긴다" },
    ],
    quiz: [
      {
        id: "q1-1",
        prompt: "저지대 바위 뒤에서 한 번 피킹하다 단발 SR에 머리를 맞았다(생존). 다음 행동은?",
        options: ["같은 자리에서 바로 다시 피킹한다", "회복하면서 연막을 깔고 옆 바위로 각을 바꾼다", "점프하면서 같은 자리로 피킹한다"],
        correctIndex: 1,
        explain: "상대는 이미 그 바위에 조준을 고정했습니다. 연막으로 시야를 끊고 각을 바꿔야 다시 싸울 수 있습니다.",
      },
      {
        id: "q1-2",
        prompt: "3인칭에서 상대는 벽 뒤에 숨어 있고 나는 상대가 전혀 안 보인다. 판단은?",
        options: ["상대도 나를 못 본다고 보고 그대로 있는다", "상대는 3인칭 시야로 나를 보고 있을 수 있으니 그 각을 버린다", "먼저 뛰어 들어가 근접전을 건다"],
        correctIndex: 1,
        explain: "3인칭은 숨은 쪽이 정보를 가집니다. 내가 못 보는 각이면 상대가 보고 있다고 가정하고 자리를 옮깁니다.",
      },
    ],
  },
  {
    id: "ch-2",
    numberLabel: "Ch.2",
    title: "실전 브리핑 공식 Where → State → Action",
    principleRef: 1,
    readMinutes: 5,
    svgPreset: "compass_bearing",
    sections: [
      {
        heading: "Where — 모두에게 같은 좌표",
        body: "‘저기, 거기, 내 왼쪽, 내 2시’는 말하는 사람 기준이라 팀원마다 다르게 들립니다. 화면 상단 나침반 방위(0=북, 90=동, 180=남, 270=서)나 지도 격자, 움직이지 않는 지형지물(큰 바위·빨간 2층집·차량 범퍼)처럼 모두에게 같은 좌표로 말합니다.",
      },
      {
        heading: "State — 인원 · 피 · 화기",
        body: "‘몇 명, 얼마나 맞았는지, 무엇을 들었는지’를 한 문장에 넣습니다. 예: ‘2명, 1명 반피, 단발 SR’. 특히 ‘잡았다’ 대신 기절인지 확킬인지 나눠 말해야 팀이 소생 저지와 진입 중 무엇을 할지 정합니다.",
      },
      {
        heading: "Action — 내가 할 일 + 팀에게 원하는 일",
        body: "마지막에 ‘내가 연막 칠게, 너는 포탑 잠가줘’처럼 내 행동과 요청을 붙입니다. 행동이 빠진 콜은 정보만 주고 팀을 멈춰 세웁니다.",
      },
      {
        heading: "브리핑이 길어지고 엇갈리는 습관",
        body: "감정어(‘아 진짜’), 지난 상황 설명, 이동 핑 여러 개가 대표적입니다. 이동 핑은 오더 한 명만 찍고, 교전 중엔 정보 콜만 하고 복기는 판이 끝난 뒤에 합니다.",
      },
    ],
    checklist: [
      { id: "c2-1", label: "적 위치는 방위 숫자 또는 고정 지형지물로 말한다" },
      { id: "c2-2", label: "인원 · 피 상태 · 화기를 한 문장에 넣는다" },
      { id: "c2-3", label: "내 행동과 팀원에게 원하는 행동을 마지막에 붙인다" },
      { id: "c2-4", label: "이동 핑은 오더 한 명만 찍는다" },
    ],
    quiz: [
      {
        id: "q2-1",
        prompt: "다음 중 Where → State → Action 순서가 맞는 콜은?",
        options: ["“빨리 쏴! 거기 두 명 있어!”", "“방위 210 첫 바위 2명 1반피, 내가 연막 칠게 포탑 봐줘”", "“나 피 없어, 두 명인데 바위 쪽”"],
        correctIndex: 1,
        explain: "방위 210 첫 바위(Where) → 2명 1반피(State) → 연막·포탑 요청(Action) 순서입니다.",
      },
      {
        id: "q2-2",
        prompt: "팀원들이 각자 다른 방향을 보고 있을 때 가장 정확한 Where 표현은?",
        options: ["내 2시 방향", "오른쪽 언덕", "방위 045 능선"],
        correctIndex: 2,
        explain: "방위 숫자는 누가 어디를 보든 같은 방향을 가리킵니다.",
      },
    ],
  },
  {
    id: "ch-3",
    numberLabel: "Ch.3",
    title: "기절 직후 노힐 즉시 투척 & 킬로그 인원 역산",
    principleRef: 5,
    readMinutes: 5,
    svgPreset: "no_heal_nade",
    sections: [
      {
        heading: "기절 직후가 가장 큰 기회",
        body: "포탑이 적을 기절시키면 상대 팀원은 소생을 시도합니다. 소생하는 동안 소생자와 기절자는 둘 다 움직이지 못합니다. 내 피가 조금 부족해도 회복을 미루고 수류탄 거리까지 즉시 붙으면 두 명을 한 번에 정리할 수 있습니다.",
      },
      {
        heading: "투척은 쿠킹 후, 포탑은 소생 각 잠금",
        body: "수류탄은 안전핀을 뽑고 잠깐 쥐었다 던지면(쿠킹) 상대가 피할 시간이 줄어듭니다. 투척하는 동안 포탑 팀원은 소생 각만 잠가 도망치는 적을 막습니다. 역할을 실전 콜로 나눠 둡니다.",
      },
      {
        heading: "킬로그로 잔여 인원 역산하기",
        body: "스쿼드에서 적이 기절 없이 바로 사망 처리되면 그 팀에 서 있는 팀원이 없다는 뜻입니다. 후반에는 ‘화면 생존 수 − 우리 팀 생존 수 = 적 잔여 인원’으로 계산하고, 다른 팀이 교전한 직후(회복·장전 중)를 진입 타이밍으로 잡습니다.",
      },
    ],
    checklist: [
      { id: "c3-1", label: "포탑이 기절을 내면 회복보다 거리 좁히기를 먼저 판단한다" },
      { id: "c3-2", label: "수류탄은 쿠킹 후 던지고, 포탑은 소생 각을 잠근다" },
      { id: "c3-3", label: "기절 없는 즉사 로그를 보면 그 팀 잔여 인원을 다시 계산한다" },
      { id: "c3-4", label: "‘생존 수 − 우리 팀 = 적 잔여’를 콜한다" },
    ],
    quiz: [
      {
        id: "q3-1",
        prompt: "내 피는 40%, 포탑이 적 1명을 기절시켰고 적 팀원이 소생을 시작했다. 가장 좋은 판단은?",
        options: ["회복을 다 채우고 천천히 이동한다", "노힐로 즉시 수류탄 거리까지 붙어 투척한다", "소생이 끝날 때까지 기다린다"],
        correctIndex: 1,
        explain: "소생 중인 두 명은 무방비입니다. 회복 시간을 아껴 투척 거리로 붙는 것이 가장 높은 확률입니다.",
      },
      {
        id: "q3-2",
        prompt: "화면 생존 9명, 우리 팀은 3명 생존(1명 사망). 적 잔여 인원은?",
        options: ["9명", "6명", "5명"],
        correctIndex: 1,
        explain: "생존 9 − 우리 3 = 적 6명입니다.",
      },
    ],
  },
]);

// 챕터 진행 평가: 체크리스트 전부 체크 + 퀴즈 전부 정답이면 완료(다음 챕터 해금)
function evaluateChapterProgress(chapter, progress) {
  const pr = progress || {};
  const checked = new Set((pr.checked || []).map(String));
  const answers = pr.answers || {};
  const checklistDone = chapter.checklist.every(function (c) { return checked.has(c.id); });
  const quizResults = chapter.quiz.map(function (q) {
    const pick = answers[q.id];
    return { id: q.id, answered: pick !== undefined && pick !== null, correct: Number(pick) === q.correctIndex };
  });
  const quizPassed = quizResults.every(function (r) { return r.correct; });
  return {
    chapterId: chapter.id,
    checklistDone: checklistDone,
    checkedCount: chapter.checklist.filter(function (c) { return checked.has(c.id); }).length,
    quizPassed: quizPassed,
    quizResults: quizResults,
    complete: checklistDone && quizPassed,
  };
}

// 완료된 챕터 수 기준으로 해금된 챕터 수(최소 1 · 최대 전체)
function unlockedChapterCount(book, progressById) {
  let unlocked = 1;
  for (let i = 0; i < book.length - 1; i++) {
    const res = evaluateChapterProgress(book[i], (progressById || {})[book[i].id]);
    if (res.complete) unlocked = i + 2; else break;
  }
  return Math.min(book.length, unlocked);
}

// ── 6) 커뮤니티 말머리 (공감 · 글쓰기 · 댓글 100% 무료) ──────────────────────
const COMMUNITY_CATEGORIES = Object.freeze([
  Object.freeze({ key: "brief_report", label: "브리핑 제보", hint: "실전에서 헷갈렸던 콜이나 좋은 실전 콜을 제보해 주세요" }),
  Object.freeze({ key: "review_q", label: "복기 질문", hint: "어디서 왜 죽었는지 상황을 적고 의견을 물어보세요" }),
  Object.freeze({ key: "kkanbu_review", label: "깐부 후기", hint: "함께한 깐부의 매너·브리핑 후기를 남겨 주세요 (상대 아이디 노출 금지)" }),
]);
const COMMUNITY_REPORT_REASONS = Object.freeze([
  Object.freeze({ key: "abuse", label: "욕설 · 비매너" }),
  Object.freeze({ key: "scam", label: "사칭 · 피싱 링크" }),
  Object.freeze({ key: "privacy", label: "개인정보 · 아이디 노출" }),
  Object.freeze({ key: "spam", label: "도배 · 광고" }),
]);
const COMMUNITY_LIMITS = Object.freeze({ titleMax: 60, bodyMax: 600, commentMax: 300, autoHideReports: 3 });

// 개인정보·피싱 마스킹: 연락처 · 이메일 · 계좌형 숫자 · 외부 링크(스팀 피싱 방지) · 디스코드 멘션
// Phase 3: 마스킹 정규식이 긴 입력에서 제곱 시간이 되지 않게(ReDoS) 반복 횟수에 상한을 두고, 입력 길이도 먼저 자른다.
//   결과는 어차피 maxLen 으로 잘리므로, 가림 문구로 줄어드는 몫을 감안해 4배 + 여유분만 검사한다.
function sanitizeUgcText(raw, maxLen) {
  const limit = Math.max(1, Number(maxLen) || 600);
  let text = String(raw == null ? "" : raw);
  if (text.length > limit * 4 + 64) text = text.slice(0, limit * 4 + 64);
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  text = text.replace(/<@[!&]?\d+>/g, "[멘션]");
  text = text.replace(/\b01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}\b/g, "[연락처 가림]");
  text = text.replace(/[A-Z0-9._%+-]{1,64}@[A-Z0-9-]{1,63}(?:\.[A-Z0-9-]{1,63}){0,8}\.[A-Z]{2,24}/gi, "[이메일 가림]");
  text = text.replace(/\b\d{2,6}-\d{2,6}-\d{2,7}\b/g, "[번호 가림]");
  text = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[링크 차단]");
  text = text.replace(/\b[a-z0-9-]{1,63}\.(?:com|net|gg|io|ru|xyz|top|me|co|kr)(?:\/\S*)?/gi, "[링크 차단]");
  text = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text.length > limit ? text.slice(0, limit) : text;
}

// ── 7) Phase 5: 4맵 브리핑 콜아웃 실시간 사전 & 즐겨찾기 ───────────────────────
//   72개 용어 = 에란겔 12 · 미라마 12 · 태이고 12 · 론도 12 · 공통 교전·운영 14 · GmI 5v5 폭파 10
//   상황 태그: position(포지션) · fight(교전) · ops(운영) · bomb(폭파)
//   category 는 CATEGORY_LABELS 키 → "바로 실전 퀴즈로 연습하기"가 같은 카테고리 문항으로 이어진다.
//   검색은 정규식을 만들지 않는다(사용자 입력은 indexOf 로만 비교 · 길이 상한) → ReDoS 불가.
//   지명은 공식 맵 지명 + 한국 스쿼드에서 실제로 부르는 줄임말 위주이며, 해설은 콜 습관에 대한 코칭 문구다.
const CALLOUT_TAGS = Object.freeze([
  Object.freeze({ key: "all", label: "전체 상황" }),
  Object.freeze({ key: "position", label: "포지션" }),
  Object.freeze({ key: "fight", label: "교전" }),
  Object.freeze({ key: "ops", label: "운영" }),
  Object.freeze({ key: "bomb", label: "폭파" }),
]);
const CALLOUT_MAP_FILTERS = Object.freeze([
  Object.freeze({ key: "all", label: "전체" }),
  Object.freeze({ key: "erangel", label: "에란겔" }),
  Object.freeze({ key: "miramar", label: "미라마" }),
  Object.freeze({ key: "taego", label: "태이고" }),
  Object.freeze({ key: "rondo", label: "론도" }),
  Object.freeze({ key: "common", label: "공통 용어" }),
  Object.freeze({ key: "fav", label: "★ 내 단어장" }),
]);

function callout(id, term, aliases, mapKey, tags, category, meaning, call) {
  return Object.freeze({
    id: id, term: term, aliases: Object.freeze(aliases.slice()), mapKey: mapKey,
    tags: Object.freeze(tags.slice()), category: category, meaning: meaning, call: call,
  });
}

const CALLOUT_DICTIONARY = Object.freeze([
  // ── 에란겔 12 ──
  callout("cd-e01", "포친키", ["Pochinki", "포칭키"], "erangel", ["position", "fight"], "window", "섬 한가운데 2층 주택 밀집 시가전 지역. 집 색 + 층 + 창문 방향으로 콜해야 포탑이 바로 붙는다.", "포친키 성당 옆 노란집 2층 동쪽 창 1명!"),
  callout("cd-e02", "학교", ["School", "스쿨", "학교 아파트"], "erangel", ["position", "fight"], "window", "학교 본관과 남쪽 아파트 단지. 옥상·복도·계단 위치를 층수로 끊어서 콜한다.", "학교 2층 북쪽 복도 2명, 계단 내가 잠근다!"),
  callout("cd-e03", "야스나", ["Yasnaya Polyana", "야스나야"], "erangel", ["position", "ops"], "window", "북동쪽 대도시. 건물이 많아 위치 콜은 큰 건물 기준 동서남북 상대 위치로 한다.", "야스나 남쪽 큰 아파트 옥상 1명 DMR!"),
  callout("cd-e04", "밀타 파워", ["Mylta Power", "밀파", "발전소"], "erangel", ["position", "ops"], "rotation", "동쪽 해안 발전소. 굴뚝·고압선 철탑이 랜드마크라 방위 콜 기준점으로 좋다.", "밀파 굴뚝 기준 서쪽 철탑 아래 차량 2대!"),
  callout("cd-e05", "군사기지", ["Military Base", "밀베", "솔노"], "erangel", ["position", "ops"], "rotation", "남쪽 섬. 들어가고 나오는 길이 다리 두 개뿐이라 자기장 운영을 미리 정해야 한다.", "자기장 북쪽이면 밀베 3분 안에 다리 건넌다!"),
  callout("cd-e06", "다리 막기", ["Bridge camp", "다리 캠핑", "브릿지"], "erangel", ["ops", "fight"], "vehicle", "섬 다리 양 끝에서 건너오는 차량을 막는 운영. 막는 쪽은 바리케이드 차량을, 건너는 쪽은 연막을 먼저 콜한다.", "동쪽 다리 끝 차 2대 바리케이드! 연막 3개 깔고 건넌다!"),
  callout("cd-e07", "조지폴", ["Georgopol", "조지", "컨테이너"], "erangel", ["position", "fight"], "window", "북서쪽 항구 도시. 컨테이너 단지 위·사이 콜은 크레인을 기준으로 한다.", "조지 크레인 아래 파란 컨테이너 위 1명!"),
  callout("cd-e08", "로족", ["Rozhok", "로족 언덕"], "erangel", ["position", "ops"], "ridge", "중앙 작은 마을과 학교 사이 언덕. 학교 쪽 능선을 먼저 잡으면 사방 견제가 된다.", "로족 북쪽 능선 먼저 잡는다! 학교 쪽 포탑!"),
  callout("cd-e09", "감옥", ["Prison", "프리즌"], "erangel", ["position"], "window", "북동쪽 감옥 건물. 감방 복도가 길어 복도 방향(동·서)을 꼭 붙인다.", "감옥 서쪽 복도 끝 1명 샷건!"),
  callout("cd-e10", "빨간집", ["Red house", "2층 빨간집", "빨집"], "erangel", ["position", "fight"], "window", "에란겔 시골에 흔한 빨간 지붕 2층 집. 창문 기준 좌/중/우로 콜한다.", "빨간집 2층 정면 좌측 창 1명 미니!"),
  callout("cd-e11", "노보", ["Novorepnoye", "노보렙", "노보 항구"], "erangel", ["position", "fight"], "bumper", "남동쪽 컨테이너 항구. 컨테이너 사이로 차량 엄폐 교전이 잦다.", "노보 컨테이너 사이 하얀 차 뒷범퍼 1명!"),
  callout("cd-e12", "페리 피어", ["Ferry Pier", "페리"], "erangel", ["position", "ops"], "rotation", "남쪽 해안 부두. 보트 이동 루트로 쓰여 바다 쪽 시야 콜이 필요하다.", "페리 부두 보트 1대 동쪽으로 빠진다!"),
  // ── 미라마 12 ──
  callout("cd-m01", "페카도", ["Pecado", "투기장", "카지노"], "miramar", ["position", "fight"], "window", "중앙 도시. 투기장(아레나)과 카지노 고층 건물이 랜드마크.", "페카도 투기장 2층 남쪽 출구 2명!"),
  callout("cd-m02", "로스 레오네스", ["Los Leones", "로스", "레오네스"], "miramar", ["position", "fight"], "window", "남동쪽 큰 도시. 고층 빌딩 옥상 저격이 많아 몇 층인지 꼭 콜한다.", "로스 시청 옥상 1명 SR! 길 건너지 마!"),
  callout("cd-m03", "하시엔다", ["Hacienda del Patron", "하시", "저택"], "miramar", ["position", "fight"], "window", "북쪽 담장 저택. 담장 문 방향(정문·뒷문)으로 진입 콜을 맞춘다.", "하시엔다 정문 담장 뒤 2명! 뒷문으로 돈다!"),
  callout("cd-m04", "엘 포조", ["El Pozo", "포조", "엘포조"], "miramar", ["position", "fight"], "window", "서쪽 도시. 경기장(투기장) 건물이 있어 실내 교전이 많다.", "엘포조 경기장 북문 1명 근접!"),
  callout("cd-m05", "산 마르틴", ["San Martin", "산마르틴"], "miramar", ["position", "ops"], "window", "중앙 북쪽 마을. 낮은 건물이 많아 옥상 콜보다 담장·건물 색 콜이 정확하다.", "산마르틴 흰 담장 남쪽 2명!"),
  callout("cd-m06", "몬테 누에보", ["Monte Nuevo", "몬테"], "miramar", ["position"], "ridge", "서쪽 산악 마을. 마을을 둘러싼 능선이 높아 능선 바위 콜이 핵심.", "몬테 동쪽 능선 큰 바위 1명!"),
  callout("cd-m07", "능선 바위", ["Ridge rock", "능선", "바위"], "miramar", ["position", "fight"], "ridge", "미라마 교전의 기본 엄폐. 방위 + 능선 몇 번째 바위로 콜한다.", "210 능선 첫 바위 2명, 우측 반피!"),
  callout("cd-m08", "캄포 밀리타르", ["Campo Militar", "캄포", "미라마 군기지"], "miramar", ["position", "ops"], "rotation", "동쪽 끝 군사 시설. 활주로가 길게 뚫려 있어 개활지 이동 콜을 먼저 한다.", "캄포 활주로 건너기 전에 연막 2개!"),
  callout("cd-m09", "임팔라", ["Impala"], "miramar", ["position"], "window", "서남쪽 해안 도시. 해안 도로와 언덕 위 건물 높이 차이를 콜에 넣는다.", "임팔라 언덕 위 파란 건물 옥상 1명!"),
  callout("cd-m10", "크루즈 델 바예", ["Cruz del Valle", "크루즈"], "miramar", ["position", "ops"], "rotation", "북쪽 계곡 마을. 계곡 안은 저지대라 들어가기 전에 능선 위 확인 콜.", "크루즈 들어가기 전 양쪽 능선부터 본다!"),
  callout("cd-m11", "급수탑", ["Water tower", "물탱크"], "miramar", ["position", "fight"], "bearing", "미라마 평지에 흔한 높은 탱크. 랜드마크 겸 저격 포인트라 방위각과 같이 부른다.", "방위 135 급수탑 위 1명 SR!"),
  callout("cd-m12", "사막 개활지", ["Open desert", "개활지", "평지 횡단"], "miramar", ["ops", "fight"], "smoke", "엄폐가 없는 긴 평지. 차량이 없으면 연막 개수·횡단 타이밍을 먼저 맞춘다.", "개활지 연막 3개! 퍼지면 동시에 뛴다!"),
  // ── 태이고 12 ──
  callout("cd-t01", "호산", ["Ho San", "호산시"], "taego", ["position", "fight"], "window", "태이고 남쪽 큰 도시. 아파트·상가 층수와 간판 색으로 콜한다.", "호산 상가 3층 동쪽 창 1명!"),
  callout("cd-t02", "터미널", ["Terminal", "버스터미널"], "taego", ["position", "fight"], "window", "넓은 정류장 건물. 승강장 번호·건물 출구 방향을 붙인다.", "터미널 남쪽 출구 버스 뒤 2명!"),
  callout("cd-t03", "월송", ["Wol Song", "월송리"], "taego", ["position"], "window", "태이고 마을 지역. 기와집·한옥 담장이 많아 담 너머 위치를 콜한다.", "월송 한옥 담장 북쪽 1명!"),
  callout("cd-t04", "북산사", ["Buk San Sa", "절", "산사"], "taego", ["position", "ops"], "ridge", "산 위 절. 높은 곳이라 아래 논·길을 내려다보는 견제 포인트.", "북산사 위에서 논두렁 견제! 아래 차량 1대!"),
  callout("cd-t05", "조선소", ["Shipyard", "배 공장"], "taego", ["position", "fight"], "window", "해안 대형 공장. 크레인·배 선체 위 아래로 층이 나뉜다.", "조선소 배 위 갑판 2명! 아래 창고 비었어!"),
  callout("cd-t06", "논두렁", ["Rice paddy", "논", "논길"], "taego", ["ops", "fight"], "smoke", "태이고 평지 논. 엄폐가 낮아 엎드려도 보인다 → 연막·차량 콜을 먼저.", "논두렁 횡단 연막 2개, 3초 뒤 같이 간다!"),
  callout("cd-t07", "컴백 BR", ["Comeback BR", "컴백", "부활 전장"], "taego", ["ops"], "knock", "태이고 고유 규칙. 조건이 맞으면 죽은 팀원이 컴백 전장에서 싸워 돌아올 수 있다. 콜은 남은 시간·합류 위치.", "컴백 BR 이기면 북쪽 비행기 경로로 합류!"),
  callout("cd-t08", "셀프 AED", ["Self AED", "셀프 부활"], "taego", ["fight", "ops"], "knock", "기절 상태에서 혼자 일어나는 태이고 아이템. 가진 사람을 미리 콜해 둔다.", "나 셀프 AED 있어, 나 기절하면 엄호만!"),
  callout("cd-t09", "비밀의 방", ["Secret room", "비밀방", "열쇠방"], "taego", ["ops"], "rotation", "열쇠로 여는 숨은 방. 열쇠 루팅 여부와 방 위치를 팀에 공유한다.", "열쇠 먹었어, 호산 쪽 비밀방 들렀다 간다!"),
  callout("cd-t10", "성곽", ["Palace", "궁", "고려 궁"], "taego", ["position", "fight"], "ridge", "궁궐 담장과 성벽 지역. 성벽 위 vs 아래를 반드시 구분한다.", "성곽 위 남쪽 망루 1명! 아래 문은 비었어!"),
  callout("cd-t11", "태이고 공항", ["Airport", "공항"], "taego", ["position", "ops"], "rotation", "넓은 활주로와 격납고. 격납고 번호·활주로 방향으로 콜한다.", "공항 2번 격납고 안 2명! 활주로 건너지 마!"),
  callout("cd-t12", "고덕", ["Go Dok", "고덕리"], "taego", ["position"], "bumper", "태이고 마을. 골목에 차량 엄폐가 많아 앞·뒷범퍼로 콜한다.", "고덕 골목 트럭 앞범퍼 1명!"),
  // ── 론도 12 ──
  callout("cd-r01", "자데나 시티", ["Jadena City", "자데나", "시티"], "rondo", ["position", "fight"], "window", "론도 대도시 고층 빌딩 지역. 층수 + 빌딩 색 + 방향이 필수.", "자데나 회색 빌딩 7층 동쪽 1명 DMR!"),
  callout("cd-r02", "경기장", ["Stadium", "스타디움"], "rondo", ["position", "fight"], "window", "론도 대형 경기장. 관중석 구역·출입구 번호로 나눠 콜한다.", "경기장 남쪽 관중석 위 2명! 3번 출입구로 붙는다!"),
  callout("cd-r03", "네오엑스 공장", ["NEOX Factory", "네오엑스", "공장"], "rondo", ["position", "fight"], "window", "대형 공장 단지. 실내 2층 철제 통로가 있어 층 구분 콜이 중요.", "공장 2층 철제 통로 1명! 1층 기계 뒤 1명!"),
  callout("cd-r04", "린장", ["Rin Jiang", "린지앙"], "rondo", ["position"], "window", "강을 끼고 있는 마을. 강 건너편/이쪽편을 꼭 붙인다.", "린장 강 건너편 2층 1명!"),
  callout("cd-r05", "틴롱 가든", ["Tin Long Garden", "틴롱", "정원"], "rondo", ["position"], "smoke", "정원·연못 지역. 낮은 엄폐가 많아 이동할 때 연막 콜이 잦다.", "틴롱 연못 건너면서 연막 1개만!"),
  callout("cd-r06", "메이란", ["Mey Ran", "메이랑"], "rondo", ["position"], "window", "론도 마을. 좁은 골목이 많아 골목 입구 방향으로 콜한다.", "메이란 북쪽 골목 입구 1명 근접!"),
  callout("cd-r07", "고층 옥상", ["Rooftop", "옥상", "루프"], "rondo", ["position", "fight"], "window", "론도는 높이 차가 큰 맵. 옥상 위 적은 몇 층 건물인지부터 콜.", "앞 12층 건물 옥상 2명! 길 건너지 마!"),
  callout("cd-r08", "고가도로", ["Overpass", "고가", "육교"], "rondo", ["position", "ops"], "vehicle", "도로 위 다리. 위/아래 구분이 핵심이고 차량 이동 매복 포인트.", "고가 위 차 1대 서쪽으로! 아래 기둥 뒤 숨는다!"),
  callout("cd-r09", "대나무 숲", ["Bamboo", "대숲"], "rondo", ["position", "fight"], "ridge", "시야가 짧은 숲 지대. 총구 섬광·발소리 방향으로 콜한다.", "대숲 남쪽 50m 발소리 2명!"),
  callout("cd-r10", "강변 다리", ["River bridge", "강다리"], "rondo", ["ops", "fight"], "vehicle", "강을 건너는 다리. 자기장 반대편이면 다리 끝 매복을 먼저 확인.", "다리 끝 차 매복 있어, 수영으로 돈다!"),
  callout("cd-r11", "돌파 집", ["Push house", "앞집", "돌파"], "rondo", ["fight", "ops"], "killfeed", "후반에 집 한 채를 뺏어야 할 때. 킬로그 역산으로 잔여 인원을 먼저 콜한다.", "생존수 역산 앞집 최대 2명! 총소리 맞춰 돌파!"),
  callout("cd-r12", "론도 언덕길", ["Hill road", "언덕길"], "rondo", ["position", "ops"], "ridge", "도시 외곽 경사 도로. 위쪽을 먼저 잡는 팀이 유리하다.", "언덕길 위쪽 먼저 잡아! 아래는 차로 막는다!"),
  // ── 공통 교전 · 운영 14 ──
  callout("cd-c01", "포탑", ["Turret", "고정 사수", "견제 담당"], "common", ["fight", "position"], "comms", "한 자리에서 각을 잡고 견제·엄호만 맡는 역할. 움직이는 사람이 포탑에게 볼 곳을 콜해 준다.", "포탑은 북쪽 능선만 봐, 나 좌측으로 돈다!"),
  callout("cd-c02", "2층 꺾각", ["Corner angle", "꺾각", "꺾인 각"], "common", ["fight", "position"], "window", "2층 계단·문틀처럼 꺾인 곳에서 한쪽만 보이게 잡는 각. 들어오는 쪽이 불리하다.", "2층 계단 꺾각 1명 대기! 섬광 먼저 넣는다!"),
  callout("cd-c03", "빼꼼", ["Peek", "피킹", "빼꼼샷"], "common", ["fight"], "ridge", "엄폐물 옆으로 잠깐 나와 쏘고 들어가는 것. 같은 각 재피킹은 금지.", "같은 각 빼꼼 금지! 반대쪽으로 바꿔서 본다!"),
  callout("cd-c04", "연막 브리지", ["Smoke bridge", "연막 다리", "연막 길"], "common", ["fight", "ops"], "smoke", "연막을 여러 개 이어 던져 개활지에 길을 만드는 것. 개수·방향·출발 신호를 같이 콜.", "연막 브리지 3개 남쪽으로! 다 퍼지면 ‘고’!"),
  callout("cd-c05", "핑 콜", ["Ping", "방향 콜", "방위 콜"], "common", ["fight", "position"], "bearing", "‘저기’ 대신 나침반 숫자로 말하는 콜. 숫자 + 지형 + 인원 순서.", "방위 245 큰 나무 2명!"),
  callout("cd-c06", "리로드 캔슬 콜", ["Reload cancel", "장전 캔슬", "리캔"], "common", ["fight"], "comms", "장전 중에 적이 나오면 장전을 끊고 보조무기로 바꿨다고 알리는 콜. 팀이 화력 공백을 메운다.", "리캔! 권총 들었어, 앞에 한 명 같이 쏴줘!"),
  callout("cd-c07", "스플릿 콜", ["Split", "갈라 치기", "양각"], "common", ["fight", "ops"], "rotation", "팀을 둘로 나눠 두 방향에서 동시에 압박하는 오더. 누가 어느 쪽인지 이름으로 나눈다.", "스플릿! 나랑 민기 좌측, 둘은 우측 3초 뒤 동시에!"),
  callout("cd-c08", "기절 · 확킬", ["Knock", "기절", "확킬", "컨펌"], "common", ["fight"], "knock", "적을 쓰러뜨림(기절)과 완전히 처치(확킬)를 구분해서 콜해야 소생 타이밍을 노릴 수 있다.", "1명 기절! 확킬 아직, 소생 각 잠가!"),
  callout("cd-c09", "노힐 푸시", ["No-heal push", "노힐"], "common", ["fight"], "grenade", "회복을 미루고 바로 거리 좁히기. 기절 직후 소생하는 적에게 가장 강하다.", "노힐로 붙는다! 수류탄 2개 소생 바위에!"),
  callout("cd-c10", "쿠킹", ["Cooking", "쿠킹 수류탄"], "common", ["fight"], "grenade", "수류탄 안전핀을 뽑고 잠깐 쥐었다 던져 피할 시간을 줄이는 것.", "쿠킹 2초 넣고 창문으로 던진다!"),
  callout("cd-c11", "반피 · 딸피", ["Half HP", "반피", "딸피", "개피"], "common", ["fight"], "comms", "적 체력 상태 콜. ‘많이 깠어’ 대신 반피·딸피처럼 짧게.", "앞 바위 1명 딸피! 마무리 간다!"),
  callout("cd-c12", "자기장 끝각", ["Edge play", "엣지", "끝각"], "common", ["ops"], "circle", "자기장 끝선을 따라 들어오는 운영. 뒤가 비어 있어 안쪽 팀만 보면 된다.", "자기장 끝각 타고 북쪽으로! 뒤 신경 쓰지 마!"),
  callout("cd-c13", "점서클", ["Hard shift", "하드시프트", "점자기장"], "common", ["ops"], "circle", "다음 자기장이 크게 한쪽으로 쏠리는 상황. 고지대를 쥐었으면 킬 욕심보다 버티기.", "점서클 우리 쪽! 내려가지 말고 연막만 빼!"),
  callout("cd-c14", "서드파티", ["Third party", "3자 개입", "어부지리"], "common", ["ops", "fight"], "killfeed", "두 팀이 싸울 때 제3의 팀이 끼어드는 것. 교전 직후(회복·장전 중)가 진입 타이밍.", "북쪽 두 팀 교전 중! 끝나면 바로 서드파티!"),
  // ── GmI 5v5 폭파 랭크전 10 ──
  callout("cd-b01", "A 사이트", ["A site", "에이", "A 설치"], "common", ["bomb", "position"], "comms", "폭탄을 설치할 수 있는 첫 번째 구역. 사이트 안 위치(박스·입구)까지 붙인다.", "A 사이트 박스 뒤 2명!"),
  callout("cd-b02", "B 사이트", ["B site", "비", "B 설치"], "common", ["bomb", "position"], "comms", "두 번째 설치 구역. 공격팀 몰림을 보면 즉시 로테이션 콜.", "B 메인 3명 몰렸어! A 둘 남고 B로 로테!"),
  callout("cd-b03", "설치 · 플랜트", ["Plant", "설치", "폭탄 설치"], "common", ["bomb", "fight"], "smoke", "공격팀이 폭탄을 놓는 순간. 연막으로 설치 각을 가리고 남은 시간을 콜한다.", "A 연막 2개 깔고 설치 간다! 커버해!"),
  callout("cd-b04", "해체 · 디퓨즈", ["Defuse", "해체", "디퓨즈"], "common", ["bomb", "fight"], "smoke", "수비팀이 폭탄을 해체하는 것. 해체 중엔 움직일 수 없으니 연막·견제 담당을 나눈다.", "해체 들어간다! 연막 하나, 둘은 입구 봐!"),
  callout("cd-b05", "리테이크", ["Retake", "재탈환"], "common", ["bomb", "ops"], "rotation", "설치된 사이트를 수비팀이 다시 뺏는 것. 인원을 모아 동시에 들어간다.", "3명 모이면 B 리테이크, 셋 셀게!"),
  callout("cd-b06", "미드 장악", ["Mid control", "미드", "중앙"], "common", ["bomb", "position"], "rotation", "두 사이트 사이 중앙 통로를 쥐는 것. 미드를 잡으면 로테이션이 빨라진다.", "미드 먼저 먹는다! 연막 하나 미드 입구!"),
  callout("cd-b07", "세이브 라운드", ["Save", "세이브", "에코"], "common", ["bomb", "ops"], "comms", "이길 확률이 낮은 라운드에서 총·장비를 아끼는 선택. 전원 동의를 짧게 받는다.", "이번 판 세이브! 무리하지 말고 장비 살려!"),
  callout("cd-b08", "페이크", ["Fake", "페이크 설치", "속임수"], "common", ["bomb", "ops"], "smoke", "한 사이트에 소리·연막만 내고 실제로는 반대 사이트로 가는 작전.", "A 연막 페이크 2개 던지고 전원 B로!"),
  callout("cd-b09", "클러치", ["Clutch", "1대다"], "common", ["bomb", "fight"], "comms", "혼자 남아 여러 명을 상대하는 상황. 나머지는 조용히 정보만 짧게 준다.", "클러치 상황! 다들 조용, 정보만 한 줄씩!"),
  callout("cd-b10", "엔트리", ["Entry", "진입", "선진입"], "common", ["bomb", "fight"], "grenade", "사이트에 가장 먼저 들어가는 역할. 섬광·수류탄 신호와 진입 순서를 같이 콜.", "섬광 터지면 내가 엔트리, 2번 바로 따라와!"),
]);

const CALLOUT_QUERY_MAX = 40;
const FAVORITES_MAX = 200;
const CHOSEONG = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

// 한글 음절 → 초성 문자열(그 밖의 글자는 그대로 · 소문자)
function choseongOf(raw) {
  const s = String(raw == null ? "" : raw);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xAC00 && code <= 0xD7A3) out += CHOSEONG.charAt(Math.floor((code - 0xAC00) / 588));
    else out += s.charAt(i).toLowerCase();
  }
  return out;
}

function compactText(raw) {
  return String(raw == null ? "" : raw).toLowerCase().replace(/\s+/g, "");
}

function isChoseongOnly(q) {
  if (!q) return false;
  for (let i = 0; i < q.length; i++) if (CHOSEONG.indexOf(q.charAt(i)) < 0) return false;
  return true;
}

function normalizeCalloutQuery(raw) {
  return compactText(String(raw == null ? "" : raw).slice(0, CALLOUT_QUERY_MAX));
}

// 한 용어가 검색어와 얼마나 맞는지(0 = 안 맞음 · 클수록 위) — 정규식 미사용
function calloutMatchScore(entry, rawQuery) {
  const q = normalizeCalloutQuery(rawQuery);
  if (!q) return 1;
  const term = compactText(entry.term);
  const names = [term].concat(entry.aliases.map(compactText));
  if (isChoseongOnly(q)) {
    const cs = names.map(choseongOf);
    if (cs[0].indexOf(q) === 0) return 90;
    if (cs[0].indexOf(q) >= 0) return 80;
    if (cs.some(function (c) { return c.indexOf(q) >= 0; })) return 60;
    return 0;
  }
  if (term === q) return 100;
  if (term.indexOf(q) === 0) return 95;
  if (term.indexOf(q) >= 0) return 85;
  if (names.some(function (n) { return n.indexOf(q) >= 0; })) return 70;
  if (compactText(entry.meaning).indexOf(q) >= 0 || compactText(entry.call).indexOf(q) >= 0) return 40;
  return 0;
}

// opts: { query, map: all|erangel|…|common|fav, tag: all|position|fight|ops|bomb, favorites: [id] }
function searchCallouts(list, opts) {
  const o = opts || {};
  const map = String(o.map || "all").toLowerCase();
  const tag = String(o.tag || "all").toLowerCase();
  const fav = new Set((Array.isArray(o.favorites) ? o.favorites : []).map(String));
  const scored = [];
  list.forEach(function (entry, idx) {
    if (map === "fav") { if (!fav.has(entry.id)) return; }
    else if (map !== "all" && entry.mapKey !== map) return;
    if (tag !== "all" && entry.tags.indexOf(tag) < 0) return;
    const score = calloutMatchScore(entry, o.query);
    if (score > 0) scored.push({ entry: entry, score: score, idx: idx });
  });
  scored.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
  return scored.map(function (s) { return s.entry; });
}

// 즐겨찾기(내 단어장): 아는 id 만 · 중복 없이 · 상한 200
function normalizeFavorites(raw, list) {
  const known = new Set((list || CALLOUT_DICTIONARY).map(function (c) { return c.id; }));
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach(function (id) {
    const k = String(id);
    if (known.has(k) && out.indexOf(k) < 0 && out.length < FAVORITES_MAX) out.push(k);
  });
  return out;
}

function toggleFavorite(favorites, id, list) {
  const cur = normalizeFavorites(favorites, list);
  const k = String(id || "");
  const at = cur.indexOf(k);
  if (at >= 0) { cur.splice(at, 1); return cur; }
  return normalizeFavorites(cur.concat([k]), list);
}

// "바로 실전 퀴즈로 연습하기": 같은 카테고리+같은 맵 → 같은 카테고리 → (모자라면) 같은 맵 → 전체 순으로 최대 n문항(결정적)
function practiceQuizIds(entry, questions, n) {
  const max = Math.max(1, Math.min(10, Number(n) || 5));
  const out = [];
  const add = function (pred) {
    questions.forEach(function (q) { if (out.length < max && out.indexOf(q.id) < 0 && pred(q)) out.push(q.id); });
  };
  if (!entry) return out;
  add(function (q) { return q.category === entry.category && q.mapKey === entry.mapKey; });
  add(function (q) { return q.category === entry.category; });
  if (out.length < 3) add(function (q) { return q.mapKey === entry.mapKey; });
  if (out.length < 3) add(function () { return true; });
  return out;
}

// ── 8) Phase 6: 스쿼드(4인) 중심 깐부 매칭 · BG-TI 케미 · 오늘의 3문제(KST) · 실전 카운트다운/콤보 ──
const DEFAULT_KKANBU_PARTY_MODE = "squad";
const SQUAD_MODES = Object.freeze([
  Object.freeze({ key: "squad", label: "스쿼드 (4인)", size: 4 }),
  Object.freeze({ key: "duo", label: "듀오 (2인)", size: 2 }),
  Object.freeze({ key: "all", label: "전체", size: 0 }),
]);
const SQUAD_MODE_KEYS = Object.freeze(SQUAD_MODES.map(function (m) { return m.key; }));

const SQUAD_ROLES = Object.freeze([
  Object.freeze({ key: "igl", label: "메인오더" }),
  Object.freeze({ key: "entry", label: "돌격" }),
  Object.freeze({ key: "turret", label: "포탑" }),
  Object.freeze({ key: "support", label: "서폿" }),
]);
const SQUAD_ROLE_KEYS = Object.freeze(SQUAD_ROLES.map(function (r) { return r.key; }));
const SQUAD_ROLE_LABELS = Object.freeze({
  igl: "메인오더",
  entry: "돌격",
  turret: "포탑",
  support: "서폿",
});

function normalizePartyMode(raw, fallback) {
  const k = String(raw == null ? "" : raw).trim().toLowerCase();
  if (k === "squad" || k === "duo" || k === "all") return k;
  return fallback || DEFAULT_KKANBU_PARTY_MODE;
}

function normalizeSquadRoles(raw) {
  const list = Array.isArray(raw) ? raw : String(raw == null ? "" : raw).split(",");
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const k = String(list[i] == null ? "" : list[i]).trim().toLowerCase();
    if (SQUAD_ROLE_KEYS.indexOf(k) >= 0 && out.indexOf(k) < 0) out.push(k);
  }
  return out;
}

// 찰떡 조합별 실전 배그 케미 한 줄 (순서 무관 키: 정렬된 두 코드 연결)
const BGTI_PAIR_LINES = Object.freeze({
  "CABR_FSIR": "앞에서 판 짜고 들어가면 뒤에서 포탑이랑 연막이 딱 받쳐줌",
  "CABK_CSIK": "앞에서 트럭 몰아붙이면 뒤에서 헤드 한 방으로 정리해 줌",
  "CAIR_FSBR": "서클 명당 먼저 찍어두면 말없이 1선 정리해 주는 치킨 조합",
  "CAIK_CSBR": "오더 콜 따라 움직이면서 근접 교전 킬로그 쓸어 담는 조합",
  "CSBR_FAIR": "뒤에서 오더 불러주면 앞에서 바로 뚫어줌",
  "CAIK_CSBK": "포탑으로 고개 눌러놓으면 1선이 바로 들어가 마무리함",
  "CABR_CSIR": "먼저 싸움 걸어도 연막이랑 백업이 바로 붙는 안정 조합",
  "CSIR_FABR": "명당 집 먼저 박고 누가 눕기 전에 연막부터 깔리는 수비 조합",
  "FABK_FSIK": "고지대 명당 잡고 지나가는 차마다 같이 낚아먹는 매복 조합",
  "FAIK_FSBK": "위에서 딜 깎아두면 집 안 근접전으로 깔끔하게 끝내는 조합",
});

function isBgtiCode(raw) {
  return /^[CF][AS][BI][RK]$/.test(String(raw || ""));
}

// 내 BG-TI × 상대 BG-TI 궁합도(%) + 한 줄 케미 설명
function describeBgtiChemistry(myCode, partnerCode, bestPairOf) {
  const a = String(myCode || "CABR").toUpperCase();
  const b = String(partnerCode || "FSIR").toUpperCase();
  const validA = isBgtiCode(a) ? a : "CABR";
  const validB = isBgtiCode(b) ? b : "FSIR";
  const pct = bgtiCompatibility(validA, validB, bestPairOf);
  const tier = pct >= 95 ? "찰떡" : pct >= 88 ? "호흡 좋음" : pct >= 80 ? "무난함" : "역할 조율 필요";
  const pairKey = validA < validB ? validA + "_" + validB : validB + "_" + validA;
  let line = BGTI_PAIR_LINES[pairKey] || "";
  if (!line) {
    const asComp = validA[1] !== validB[1];
    const biComp = validA[2] !== validB[2];
    const rkSame = validA[3] === validB[3];
    if (asComp && biComp) {
      line = rkSame
        ? "앞뒤 포지션이랑 오더·정보 역할이 딱 갈려서 콜이 안 겹침"
        : "앞뒤 역할은 딱 맞으니 싸울 타이밍만 한 번 맞춰두면 편함";
    } else if (asComp) {
      line = validA[2] === "B" && validB[2] === "B"
        ? "돌격·포탑 호흡은 좋은데 메인오더 한 명만 정하면 깔끔함"
        : "1선 돌파랑 뒤선 포탑이 자연스럽게 나뉘는 편한 조합";
    } else if (biComp) {
      line = rkSame
        ? "오더 주고 정보 채워주는 호흡이 좋아서 운영 템포가 빠름"
        : "콜 주고받기는 편해서 교전각만 맞추면 바로 손발 맞음";
    } else if (rkSame) {
      line = validA[3] === "R"
        ? "둘 다 치킨 운영파라 무리한 교전 없이 후반까지 잘 버팀"
        : "둘 다 화끈한 교전파라 총소리 나면 같이 붙기 좋음";
    } else {
      line = "스타일이 달라서 첫 판에 오더랑 포지션부터 나누면 좋음";
    }
  }
  const pairLabel = validA + " × " + validB;
  return {
    myCode: validA,
    partnerCode: validB,
    pct: pct,
    tier: tier,
    pairLabel: pairLabel,
    line: line,
    summary: pairLabel + " · " + pct + "% " + tier + "! " + line,
  };
}

// 디코방 초대 / 스쿼드 구인 한 줄 복사 문구 (수락 전 인게임 ID · PII 미포함)
function buildSquadRecruitCopy(item, opts) {
  const it = item && typeof item === "object" ? item : {};
  const o = opts && typeof opts === "object" ? opts : {};
  const mode = normalizePartyMode(it.partyMode, "squad");
  const modeLabel = mode === "duo" ? "듀오(2인)" : "스쿼드(4인)";
  const fill = String(it.squadFill || (mode === "duo" ? "1/2" : "2/4")).trim();
  const roles = normalizeSquadRoles(it.needRoles || []).map(function (k) { return SQUAD_ROLE_LABELS[k]; });
  const rolePart = roles.length ? "빈 자리: " + roles.join("·") : "전 포지션 환영";
  const myBgti = isBgtiCode(o.myBgti) ? String(o.myBgti) : "CABR";
  const partnerBgti = isBgtiCode(it.bgtiCode || it.bgti) ? String(it.bgtiCode || it.bgti) : "FSIR";
  const pct = Number.isFinite(Number(o.compatPct)) ? Math.round(Number(o.compatPct)) : bgtiCompatibility(myBgti, partnerBgti);
  const timeText = String(it.playTime || it.time || "시간 협의").replace(/\s+/g, " ").trim().slice(0, 24);
  return "[MRI 배그 " + modeLabel + " 구인 " + fill + "] " + rolePart + " · " + myBgti + "×" + partnerBgti + " 궁합 " + pct + "% · " + timeText + " 👉 https://mriacademy.gg/pubg-app#kkanbu";
}

// KST(UTC+9) 기준 YYYY-MM-DD 날짜 키
function kstDateKey(tsOrKey) {
  if (typeof tsOrKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tsOrKey.trim())) {
    return tsOrKey.trim();
  }
  const ms = Number.isFinite(Number(tsOrKey)) ? Number(tsOrKey) : Date.now();
  return new Date(ms + 540 * 60000).toISOString().slice(0, 10);
}

// FNV-1a 32-bit 결정론적 해시 + mulberry32 PRNG (같은 KST 날짜면 항상 같은 3문제)
function dailyThreeSeed(dateKey) {
  const s = "mri-pubg-daily3:" + kstDateKey(dateKey);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function pickDailyThreeQuestions(questions, dateKeyOrTs) {
  const list = Array.isArray(questions) ? questions.slice() : [];
  if (list.length <= 3) return list;
  let state = dailyThreeSeed(dateKeyOrTs) || 1;
  const nextRand = function () {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const indices = list.map(function (_, i) { return i; });
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  return [list[indices[0]], list[indices[1]], list[indices[2]]];
}

function normalizeDailyThreeState(raw, todayKey) {
  const key = kstDateKey(todayKey);
  const r = raw && typeof raw === "object" ? raw : {};
  const hist = {};
  if (r.history && typeof r.history === "object") {
    Object.keys(r.history)
      .filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); })
      .sort()
      .slice(-30)
      .forEach(function (k) {
        const n = Math.trunc(Number(r.history[k]));
        if (Number.isFinite(n) && n >= 0 && n <= 3) hist[k] = n;
      });
  }
  const sameDay = r.dateKey === key;
  const results = sameDay && Array.isArray(r.results)
    ? r.results.slice(0, 3).map(function (v) { return v === true; })
    : [];
  const todayDone = sameDay && r.todayDone === true && results.length === 3;
  const score = results.filter(Boolean).length;
  return {
    dateKey: key,
    todayDone: todayDone,
    results: results,
    score: score,
    completedAt: todayDone && Number.isFinite(Number(r.completedAt)) ? Number(r.completedAt) : null,
    history: hist,
  };
}

// Wordle 스타일 원클릭 공유 포맷
// 예: MRI 배그코치 12/04 오늘의 3문제 🟩🟩🟥 (2/3) · 내 유형 CSBR 👉 https://mriacademy.gg/pubg-app
function formatDailyThreeShare(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const key = kstDateKey(o.dateKey);
  const mmdd = key.slice(5, 7) + "/" + key.slice(8, 10);
  const res = Array.isArray(o.results) ? o.results.slice(0, 3).map(function (v) { return v === true; }) : [];
  while (res.length < 3) res.push(false);
  const squares = res.map(function (ok) { return ok ? "🟩" : "🟥"; }).join("");
  const score = res.filter(Boolean).length;
  const bgti = isBgtiCode(String(o.bgtiCode || "").toUpperCase()) ? String(o.bgtiCode).toUpperCase() : "";
  const bgtiPart = bgti ? " · 내 유형 " + bgti : "";
  return "MRI 배그코치 " + mmdd + " 오늘의 3문제 " + squares + " (" + score + "/3)" + bgtiPart + " 👉 https://mriacademy.gg/pubg-app";
}

// 1분(60초) 실전 브리핑 카운트다운 실시간 게이지 상태 계산 (limitMs=3000 등 기존 호출 하위 호환 유지)
function computeCountdownState(remainingMs, limitMs) {
  const limit = Math.max(1000, Math.min(60000, Number(limitMs) || 60000));
  const rem = Math.max(0, Math.min(limit, Number.isFinite(Number(remainingMs)) ? Number(remainingMs) : limit));
  const ratio = rem / limit;
  const phase = rem <= 0 ? "expired" : ratio <= 0.34 ? "danger" : ratio <= 0.55 ? "warn" : "safe";
  return {
    remainingMs: Math.round(rem),
    limitMs: limit,
    ratio: Math.round(ratio * 1000) / 1000,
    secondsText: (rem / 1000).toFixed(1) + "s",
    phase: phase,
    urgent: phase === "danger" || phase === "expired",
  };
}

// 연속 정답 콤보 배지 상태 계산
function comboBadgeMeta(streakCount) {
  const count = Math.max(0, Math.trunc(Number(streakCount) || 0));
  if (count < 2) return { active: false, count: count, label: "", tier: "none" };
  if (count >= 5) return { active: true, count: count, label: "🔥 " + count + "연속 콤보!", tier: "blaze" };
  if (count >= 3) return { active: true, count: count, label: "🔥 " + count + "연속!", tier: "hot" };
  return { active: true, count: count, label: "🔥 2연속!", tier: "warm" };
}

// ── 9) Phase 7: 실전 배그 미니툴 2종 (수류탄 4초 쿠킹 타이머 · eDPI/스코프 감도 계산기) ──
const COOK_CONFIG = Object.freeze({
  fuseSec: 4.0,
  fuseMs: 4000,
  targetSec: 3.3,
  targetMs: 3300,
  blindHideSec: 1.0,
  blindHideMs: 1000,
  visualGoldenMinSec: 2.8,
  visualGoldenMaxSec: 3.6,
  historyMax: 10,
});

const COOK_MODES = Object.freeze([
  Object.freeze({ key: "blind", label: "눈감고 실전", desc: "1.0초 뒤 숫자 숨김 · 머릿속 카운트" }),
  Object.freeze({ key: "visual", label: "시각 연습", desc: "0.00~4.00s 실시간 게이지 · 골든존 체감" }),
]);

const COOK_GRADES = Object.freeze([
  Object.freeze({ key: "early", badge: "조기 투척", tone: "bad", maxSec: 1.99, comment: "너무 일찍 던짐! 적이 피하고 역투척 각" }),
  Object.freeze({ key: "short", badge: "조금 빠름", tone: "indigo", minSec: 2.0, maxSec: 2.99, comment: "바닥에 한 번 튀고 터짐! 0.4초만 더 품고 던져요" }),
  Object.freeze({ key: "golden", badge: "공중폭발 골든존", tone: "ok", minSec: 3.0, maxSec: 3.65, comment: "공중폭발 각! 엄폐물 뒤 적 반응도 못 함" }),
  Object.freeze({ key: "extreme", badge: "극한 쿠킹", tone: "warn", minSec: 3.66, maxSec: 3.99, comment: "간발의 차 극한 쿠킹! 손에 땀남" }),
  Object.freeze({ key: "boom", badge: "손에서 폭발", tone: "bad", minSec: 4.0, comment: "내 손에서 터짐… 팀원 살려줘" }),
]);

function evaluateGrenadeCook(elapsedMs) {
  const raw = Number(elapsedMs);
  const ms = Number.isFinite(raw) ? Math.max(0, raw) : 0;
  const boom = ms >= COOK_CONFIG.fuseMs;
  const elapsedSec = boom ? COOK_CONFIG.fuseSec : Math.min(3.99, Math.round(ms / 10) / 100);
  let g = COOK_GRADES[0];
  if (boom) g = COOK_GRADES[4];
  else if (elapsedSec >= 3.66) g = COOK_GRADES[3];
  else if (elapsedSec >= 3.0) g = COOK_GRADES[2];
  else if (elapsedSec >= 2.0) g = COOK_GRADES[1];
  const deltaSec = Math.round((elapsedSec - COOK_CONFIG.targetSec) * 100) / 100;
  const errorSec = Math.round(Math.abs(deltaSec) * 100) / 100;
  const inVisualGolden = !boom && elapsedSec >= COOK_CONFIG.visualGoldenMinSec && elapsedSec <= COOK_CONFIG.visualGoldenMaxSec;
  return {
    elapsedMs: Math.round(ms),
    elapsedSec: elapsedSec,
    elapsedText: elapsedSec.toFixed(2) + "s",
    targetSec: COOK_CONFIG.targetSec,
    deltaSec: deltaSec,
    deltaText: (deltaSec >= 0 ? "+" : "") + deltaSec.toFixed(2) + "s",
    errorSec: errorSec,
    errorText: "±" + errorSec.toFixed(2) + "s",
    grade: g.key,
    badge: g.badge,
    tone: g.tone,
    comment: g.comment,
    boom: boom,
    isGolden: g.key === "golden",
    inVisualGolden: inVisualGolden,
  };
}

function normalizeCookStats(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const validGrades = COOK_GRADES.map(function (g) { return g.key; });
  const hist = (Array.isArray(r.history) ? r.history : [])
    .filter(function (it) { return it && typeof it === "object" && Number.isFinite(Number(it.elapsedSec)); })
    .slice(-COOK_CONFIG.historyMax)
    .map(function (it) {
      const sec = Math.max(0, Math.min(COOK_CONFIG.fuseSec, Math.round(Number(it.elapsedSec) * 100) / 100));
      const boom = it.boom === true || sec >= COOK_CONFIG.fuseSec;
      const err = Number.isFinite(Number(it.errorSec))
        ? Math.max(0, Math.min(COOK_CONFIG.fuseSec, Math.round(Number(it.errorSec) * 100) / 100))
        : Math.round(Math.abs(sec - COOK_CONFIG.targetSec) * 100) / 100;
      const grade = validGrades.indexOf(it.grade) >= 0 ? it.grade : evaluateGrenadeCook(sec * 1000).grade;
      return {
        elapsedSec: sec,
        errorSec: err,
        grade: grade,
        boom: boom,
        mode: it.mode === "visual" ? "visual" : "blind",
      };
    });
  const rawBest = r.bestErrorSec == null ? null : Number(r.bestErrorSec);
  const bestErrorSec = rawBest != null && Number.isFinite(rawBest) && rawBest >= 0 && rawBest <= COOK_CONFIG.fuseSec
    ? Math.round(rawBest * 100) / 100
    : null;
  const avgErrorSec = hist.length
    ? Math.round((hist.reduce(function (acc, it) { return acc + it.errorSec; }, 0) / hist.length) * 100) / 100
    : null;
  const totalThrows = Math.max(hist.length, Math.trunc(Number(r.totalThrows) || 0));
  const goldenCount = Math.max(0, Math.min(totalThrows, Math.trunc(Number(r.goldenCount) || 0)));
  return {
    bestErrorSec: bestErrorSec,
    avgErrorSec: avgErrorSec,
    history: hist,
    totalThrows: totalThrows,
    goldenCount: goldenCount,
  };
}

function recordCookAttempt(prevStats, result, mode) {
  const prev = normalizeCookStats(prevStats);
  const res = result && typeof result === "object" && Number.isFinite(Number(result.elapsedSec))
    ? result
    : evaluateGrenadeCook(0);
  const entry = {
    elapsedSec: res.elapsedSec,
    errorSec: res.errorSec,
    grade: res.grade,
    boom: res.boom === true,
    mode: mode === "visual" ? "visual" : "blind",
  };
  const nextHist = prev.history.concat([entry]).slice(-COOK_CONFIG.historyMax);
  const nextBest = res.boom
    ? prev.bestErrorSec
    : (prev.bestErrorSec == null || res.errorSec < prev.bestErrorSec ? res.errorSec : prev.bestErrorSec);
  return normalizeCookStats({
    bestErrorSec: nextBest,
    history: nextHist,
    totalThrows: prev.totalThrows + 1,
    goldenCount: prev.goldenCount + (res.isGolden ? 1 : 0),
  });
}

function formatCookShare(stats, lastResult) {
  const st = normalizeCookStats(stats);
  const bestPart = st.bestErrorSec != null ? " · 최고 ±" + st.bestErrorSec.toFixed(2) + "s" : "";
  const avgPart = st.avgErrorSec != null ? " · " + st.history.length + "판 평균 ±" + st.avgErrorSec.toFixed(2) + "s" : "";
  if (lastResult && Number.isFinite(Number(lastResult.elapsedSec))) {
    const errPart = lastResult.boom ? "" : " · 오차 ±" + Number(lastResult.errorSec).toFixed(2) + "s";
    return "MRI 배그 수류탄 4초 쿠킹 · " + Number(lastResult.elapsedSec).toFixed(2) + "s (" + lastResult.badge + errPart + ")" + bestPart + avgPart + " 👉 https://mriacademy.gg/pubg-app#cook";
  }
  return "MRI 배그 수류탄 4초 쿠킹 트레이너 · 목표 3.30s 공중폭발 감각 도전" + bestPart + avgPart + " 👉 https://mriacademy.gg/pubg-app#cook";
}

// eDPI · 스코프 배율 감도 계산기 (PUBG 공식 지수 곡선: converted = 0.002 × 10^(S/50), 50 = 0.02)
const SENS_DPI_PRESETS = Object.freeze([400, 800, 1600]);
const SENS_SCOPES = Object.freeze([
  Object.freeze({ key: "ads", label: "ADS (조준)", shortLabel: "ADS", zoomFactor: 1.0 }),
  Object.freeze({ key: "x2", label: "2배율", shortLabel: "2x", zoomFactor: 1.8 }),
  Object.freeze({ key: "x3", label: "3배율", shortLabel: "3x", zoomFactor: 2.67 }),
  Object.freeze({ key: "x4", label: "4배율", shortLabel: "4x", zoomFactor: 3.6 }),
  Object.freeze({ key: "x6", label: "6배율", shortLabel: "6x", zoomFactor: 5.5 }),
  Object.freeze({ key: "x8", label: "8배율", shortLabel: "8x", zoomFactor: 7.25 }),
]);

const SENS_BANDS = Object.freeze([
  Object.freeze({
    key: "ultra_low",
    label: "초저감도",
    tone: "indigo",
    maxEdpi: 279,
    rangeText: "eDPI 279 이하 · 360° 52cm+",
    tip: "팔 전체로 크게 긋는 저격 특화 구간! 넓은 패드가 필수고 근접 180도 전환 연습이 중요해요",
  }),
  Object.freeze({
    key: "pro_low",
    label: "프로 표준 저감도",
    tone: "ok",
    minEdpi: 280,
    maxEdpi: 480,
    rangeText: "eDPI 280~480 · 360° 30~52cm",
    tip: "장거리 DMR·연사 반동 잡기 딱 좋은 프로 표준 구간! 팔로 큰 각, 손목으로 미세 보정해요",
  }),
  Object.freeze({
    key: "balanced",
    label: "밸런스 중감도",
    tone: "warn",
    minEdpi: 481,
    maxEdpi: 760,
    rangeText: "eDPI 481~760 · 360° 19~30cm",
    tip: "시가전·근접전 전환이 빠른 올라운더 구간! 장거리 배율만 살짝 낮추면 반동이 편해져요",
  }),
  Object.freeze({
    key: "high",
    label: "고감도",
    tone: "bad",
    minEdpi: 761,
    rangeText: "eDPI 761 이상 · 360° 19cm 미만",
    tip: "손목 위주 빠른 에임 전환 구간! 중장거리 연사 때 에임이 흔들리면 일반·ADS를 5씩 낮춰 보세요",
  }),
]);

const SENS_PRESETS = Object.freeze([
  Object.freeze({ id: "muri_starter", label: "이무리 스타터", desc: "DPI 800 · 일반 35 · 수직 1.2", dpi: 800, general: 35, vertical: 1.2, ads: 35, x2: 35, x3: 35, x4: 35, x6: 35, x8: 35 }),
  Object.freeze({ id: "pro_400", label: "프로 정석 400", desc: "DPI 400 · 일반 50 · 수직 1.15", dpi: 400, general: 50, vertical: 1.15, ads: 45, x2: 45, x3: 45, x4: 42, x6: 40, x8: 38 }),
  Object.freeze({ id: "entry_balance", label: "돌격 밸런스", desc: "DPI 800 · 일반 42 · 수직 1.25", dpi: 800, general: 42, vertical: 1.25, ads: 40, x2: 38, x3: 38, x4: 36, x6: 35, x8: 34 }),
  Object.freeze({ id: "high_dpi_low", label: "1600 저감도", desc: "DPI 1600 · 일반 20 · 수직 1.2", dpi: 1600, general: 20, vertical: 1.2, ads: 20, x2: 20, x3: 20, x4: 18, x6: 18, x8: 18 }),
]);

const SENS_DEFAULT = SENS_PRESETS[0];

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function pubgConvertedSensitivity(slider) {
  const s = clampNum(slider, 1, 100, SENS_DEFAULT.general);
  return 0.002 * Math.pow(10, s / 50);
}

function normalizeSensInput(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const general = Math.round(clampNum(r.general, 1, 100, SENS_DEFAULT.general));
  return {
    dpi: Math.round(clampNum(r.dpi, 100, 6400, SENS_DEFAULT.dpi)),
    general: general,
    vertical: Math.round(clampNum(r.vertical, 0.5, 2.0, SENS_DEFAULT.vertical) * 100) / 100,
    ads: Math.round(clampNum(r.ads, 1, 100, general)),
    x2: Math.round(clampNum(r.x2, 1, 100, general)),
    x3: Math.round(clampNum(r.x3, 1, 100, general)),
    x4: Math.round(clampNum(r.x4, 1, 100, general)),
    x6: Math.round(clampNum(r.x6, 1, 100, general)),
    x8: Math.round(clampNum(r.x8, 1, 100, general)),
  };
}

function classifySensitivityBand(edpi) {
  const v = Number(edpi) || 0;
  if (v <= 279) return SENS_BANDS[0];
  if (v <= 480) return SENS_BANDS[1];
  if (v <= 760) return SENS_BANDS[2];
  return SENS_BANDS[3];
}

function computePubgSensitivity(rawInput) {
  const inp = normalizeSensInput(rawInput);
  const conv = pubgConvertedSensitivity(inp.general);
  const edpiExact = inp.dpi * (conv / 0.02);
  const edpi = Math.round(edpiExact);
  const verticalEdpi = Math.round(edpiExact * inp.vertical);
  const cm360 = Math.round(((360 / (inp.dpi * conv * Math.PI)) * 2.54) * 10) / 10;
  const band = classifySensitivityBand(edpi);
  const scopes = SENS_SCOPES.map(function (s) {
    const sensVal = inp[s.key];
    const sConv = pubgConvertedSensitivity(sensVal);
    const sEdpi = Math.round(inp.dpi * (sConv / 0.02));
    const sCm360 = Math.round(((360 / (inp.dpi * sConv * Math.PI)) * 2.54 * s.zoomFactor) * 10) / 10;
    return {
      key: s.key,
      label: s.label,
      shortLabel: s.shortLabel,
      zoomFactor: s.zoomFactor,
      sens: sensVal,
      edpi: sEdpi,
      cm360: sCm360,
    };
  });
  const starterConv = pubgConvertedSensitivity(SENS_DEFAULT.general);
  const starterEdpiExact = SENS_DEFAULT.dpi * (starterConv / 0.02);
  const starterDiffPct = Math.round(((edpiExact - starterEdpiExact) / starterEdpiExact) * 100);
  const starterCompareText = Math.abs(starterDiffPct) <= 3
    ? "이무리 스타터(eDPI " + Math.round(starterEdpiExact) + ")와 거의 같은 속도"
    : starterDiffPct > 0
      ? "이무리 스타터 대비 +" + starterDiffPct + "% 빠름"
      : "이무리 스타터 대비 " + Math.abs(starterDiffPct) + "% 느림";
  return {
    input: inp,
    converted: Math.round(conv * 1000000) / 1000000,
    edpi: edpi,
    verticalEdpi: verticalEdpi,
    cm360: cm360,
    band: band,
    scopes: scopes,
    starterDiffPct: starterDiffPct,
    starterCompareText: starterCompareText,
  };
}

function formatSensitivityShare(calcOrInput) {
  const res = calcOrInput && calcOrInput.band && calcOrInput.input
    ? calcOrInput
    : computePubgSensitivity(calcOrInput);
  const i = res.input;
  return "[배그 감도] DPI " + i.dpi + " · 일반 " + i.general + " · 수직 " + i.vertical.toFixed(2) + " · ADS " + i.ads
    + " (2x " + i.x2 + " · 3x " + i.x3 + " · 4x " + i.x4 + " · 6x " + i.x6 + " · 8x " + i.x8 + ")"
    + " → eDPI " + res.edpi + " · 360° " + res.cm360.toFixed(1) + "cm (" + res.band.label + ") 👉 https://mriacademy.gg/pubg-app#sens";
}

// ── 10) Item #61 Phase 7: 실전 5~15초 스쿼드 브리핑 연습 & 60초 전술 상황 판단 모드 ──
//   · 오너 12/07 기준 반영: 비현실적 3초 제한 폐기 → 실전 5~15초 스쿼드 브리핑 + 60초 전술 상황 판단 2트랙
//   · 72종 콜아웃 사전(CALLOUT_DICTIONARY) 매칭 (정규식 동적 생성 없음 · indexOf 기반 O(N) ReDoS-free)
//   · 5~15초 브리핑 4축(총 100점): 실전 호흡 5~15초(20) · 스쿼드 4요소(48) · 72종 콜아웃 매칭(20) · 명확성(12)
//   · 스쿼드 4요소: ① 위치 ② 인원/기절 ③ 무기/투척 ④ 다음 액션
//   · 1:1 코칭 딥링크: 허용된 상대 경로(/apply.html?...)와 화이트리스트 파라미터만 생성
const VOICE_DRILL_CONFIG = Object.freeze({
  optimalMinMs: 5000,
  optimalMaxMs: 15000,
  tooShortMs: 3000,
  tooLongMs: 20000,
  maxMs: 45000,
  transcriptMax: 320,
  conciseMinChars: 12,
  conciseMaxChars: 96,
  historyMax: 12,
});

const VOICE_AXIS_LABELS = Object.freeze({
  pace: "실전 호흡(5~15초)",
  elements: "스쿼드 4요소",
  callout: "72종 콜아웃 매칭",
  clarity: "전달 명확성",
  balanced: "전반 균형",
});

const VOICE_ELEMENT_LABELS = Object.freeze({
  location: "위치",
  countStatus: "인원/기절",
  weaponUtil: "무기/투척",
  nextAction: "다음 액션",
});

const VOICE_DRILL_SCENARIOS = Object.freeze([
  Object.freeze({
    id: "vd-e01",
    mapKey: "erangel",
    mapLabel: "에란겔",
    title: "포친키 빨간집 2층 교전",
    situation: "포친키 빨간집 2층 좌측 창에서 적 1명이 DMR을 쏘다 반피가 됐어요. 연막을 깔고 붙겠다고 스쿼드에 5~15초로 브리핑할 타이밍이에요.",
    hints: Object.freeze(["위치: 포친키 빨간집 2층", "인원/기절: 1명 반피", "무기/투척: DMR · 연막 1개", "다음 액션: 연막 전개 후 진입 · 포탑 커버"]),
    modelCallout: "포친키 빨간집 2층 좌측 창 1명 반피, DMR 들고 있고 내가 연막 깔고 붙을게 포탑만 잡아줘",
    targetCalloutIds: Object.freeze(["cd-e01", "cd-e10", "cd-c01", "cd-c11"]),
    focus: "callout_terms",
  }),
  Object.freeze({
    id: "vd-e02",
    mapKey: "erangel",
    mapLabel: "에란겔",
    title: "학교 2층 복도 스플릿",
    situation: "방위 045 학교 2층 복도에 적 2명이 AR과 섬광으로 버티고 있어요. 포탑이 시야를 잠그고 좌우 스플릿으로 뚫을 상황이에요.",
    hints: Object.freeze(["위치: 방위 045 학교 2층 복도", "인원/기절: 적 2명 생존", "무기/투척: AR · 섬광탄", "다음 액션: 좌우 스플릿 · 포탑 잠금"]),
    modelCallout: "방위 045 학교 2층 복도 2명 생존, AR 대기 중이라 섬광 넣고 좌우 스플릿으로 밀게 포탑 잡아줘",
    targetCalloutIds: Object.freeze(["cd-e02", "cd-e08", "cd-c07", "cd-c01"]),
    focus: "tactical_order",
  }),
  Object.freeze({
    id: "vd-m01",
    mapKey: "miramar",
    mapLabel: "미라마",
    title: "방위 210 능선 바위 2명",
    situation: "방위 210 능선 바위 뒤에 적 2명, 우측 1명이 반피에 볼트액션 SR을 들고 있어요. 같은 각 빼꼼을 끊고 연막을 쳐 우회해야 해요.",
    hints: Object.freeze(["위치: 방위 210 능선 바위", "인원/기절: 2명 · 우측 반피", "무기/투척: SR · 연막", "다음 액션: 빼꼼 중단 · 연막 우회"]),
    modelCallout: "방위 210 능선 바위 2명 우측 반피, SR 견제 중이라 같은 각 빼꼼 끊고 연막 깔고 왼쪽으로 돌게",
    targetCalloutIds: Object.freeze(["cd-m07", "cd-c03", "cd-c11", "cd-c05"]),
    focus: "tactical_order",
  }),
  Object.freeze({
    id: "vd-m02",
    mapKey: "miramar",
    mapLabel: "미라마",
    title: "점서클 바위 노힐 푸시",
    situation: "점서클 앞 바위에서 포탑이 적 1명을 기절시켰고 상대 팀원이 소생 중이에요. 쿠킹 수류탄을 들고 노힐 푸시할 상황이에요.",
    hints: Object.freeze(["위치: 점서클 앞 바위", "인원/기절: 1명 기절 · 1명 소생", "무기/투척: 쿠킹 수류탄", "다음 액션: 노힐 푸시 · 소생 각 차단"]),
    modelCallout: "점서클 앞 바위 1명 기절에 1명 소생 중, 쿠킹 수류탄 들고 노힐 푸시로 바로 붙을게 각만 봐줘",
    targetCalloutIds: Object.freeze(["cd-c13", "cd-c08", "cd-c09", "cd-c10"]),
    focus: "callout_pace",
  }),
  Object.freeze({
    id: "vd-t01",
    mapKey: "taego",
    mapLabel: "태이고",
    title: "호산 논두렁 연막 브리지",
    situation: "호산 논두렁 개활지를 건너야 하는데 성곽 위에서 적 2명이 DMR로 견제하고 있어요. 연막 브리지 2개를 깔고 동시 횡단해야 해요.",
    hints: Object.freeze(["위치: 호산 논두렁 · 성곽 위", "인원/기절: 적 2명 생존", "무기/투척: DMR · 연막 브리지 2개", "다음 액션: 연막 전개 후 동시 횡단"]),
    modelCallout: "호산 논두렁 성곽 위 2명 생존, DMR 견제라 연막 브리지 2개 깔고 퍼지면 전원 같이 건너자",
    targetCalloutIds: Object.freeze(["cd-t01", "cd-t06", "cd-t10", "cd-c04"]),
    focus: "callout_terms",
  }),
  Object.freeze({
    id: "vd-t02",
    mapKey: "taego",
    mapLabel: "태이고",
    title: "터미널 2층 꺾각 진입",
    situation: "터미널 2층 꺾각에 적 1명이 샷건을 들고 딸피로 숨어 있어요. 섬광탄을 벽에 튕긴 뒤 내가 엔트리로 진입할 상황이에요.",
    hints: Object.freeze(["위치: 터미널 2층 꺾각", "인원/기절: 1명 딸피", "무기/투척: 샷건 · 섬광탄", "다음 액션: 섬광 후 엔트리 진입"]),
    modelCallout: "터미널 2층 꺾각 1명 딸피, 샷건 대기 중이라 섬광 튕기고 터지면 내가 엔트리로 바로 들어갈게",
    targetCalloutIds: Object.freeze(["cd-t02", "cd-c02", "cd-c11", "cd-b10"]),
    focus: "clarity_comms",
  }),
  Object.freeze({
    id: "vd-r01",
    mapKey: "rondo",
    mapLabel: "론도",
    title: "자데나 고층 옥상 저격",
    situation: "방위 020 자데나 시티 고층 옥상에 적 1명 SR 저격수가 있어요. 개활지 길 건너지 말고 연막 브리지로 시야를 끊고 정문에 붙어야 해요.",
    hints: Object.freeze(["위치: 방위 020 자데나 옥상", "인원/기절: 적 1명 생존", "무기/투척: SR 저격 · 연막 브리지", "다음 액션: 시야 차단 후 정문 로테이션"]),
    modelCallout: "방위 020 자데나 옥상 1명 생존, SR 저격 보고 있으니 연막 브리지 치고 정문 사각으로 붙자",
    targetCalloutIds: Object.freeze(["cd-r01", "cd-r07", "cd-c04", "cd-c05"]),
    focus: "callout_pace",
  }),
  Object.freeze({
    id: "vd-r02",
    mapKey: "rondo",
    mapLabel: "론도",
    title: "공장 북쪽 앞집 서드파티",
    situation: "네오엑스 공장 북쪽 두 팀 교전 직후예요. 킬로그 역산상 앞집에 최대 2명 생존이고 수류탄과 화염병을 챙겨 서드파티 돌파할 찬스예요.",
    hints: Object.freeze(["위치: 공장 북쪽 앞집", "인원/기절: 최대 2명 · 교전 직후", "무기/투척: 수류탄 · 화염병", "다음 액션: 서드파티 동시 돌파"]),
    modelCallout: "공장 북쪽 앞집 최대 2명 생존, 교전 직후라 수류탄 화염병 먼저 넣고 지금 바로 서드파티 돌파하자",
    targetCalloutIds: Object.freeze(["cd-r03", "cd-r11", "cd-c14"]),
    focus: "tactical_order",
  }),
]);

// 60초 전술 상황 판단 모드 (Phase 3~5 실전 스쿼드 시나리오 6종)
const TACTICAL_60S_CONFIG = Object.freeze({
  limitMs: 60000,
  reasoningMaxChars: 240,
  historyMax: 12,
});

const TACTICAL_60S_SCENARIOS = Object.freeze([
  Object.freeze({
    id: "t60-01",
    mapKey: "erangel",
    mapLabel: "에란겔",
    phaseLabel: "Phase 3 서클 로테이션",
    title: "북동쪽 점서클 · 다리 정면 vs 북쪽 외곽 우회",
    situation: "3페이즈 서클이 북동쪽으로 크게 튀었어요. 우리 스쿼드 4명 전원 생존, 차량 2대와 연막 6개를 보유 중이며 남쪽 다리 끝에서는 이미 총소리가 나고 있어요.",
    options: Object.freeze([
      "다리 끝 교전에 차량 2대로 바로 들이받아 뚫고 들어간다",
      "차량 2대를 유지한 채 북쪽 외곽 능선으로 선회해 서클 턱 자리를 먼저 먹는다",
      "차를 버리고 강변에서 도보로 자기장 끝각을 따라 천천히 걸어간다",
    ]),
    correctIndex: 1,
    principle: "교전이 열린 병목 다리는 차량 손실 위험이 큽니다. 차량 2대를 살려 북쪽 외곽 서클 턱을 선점하는 로테이션이 후반 치킨 확률을 지킵니다.",
    modelCallout: "3페이즈 북동 서클 튐, 남쪽 다리 2팀 교전 중이라 차 2대 살려서 북쪽 외곽 능선 턱으로 10초 안에 로테이션하자",
    reasoningKeywords: Object.freeze(["북쪽", "외곽", "능선", "차", "차량", "로테", "우회", "다리", "선점", "연막", "보존"]),
    focus: "circle",
  }),
  Object.freeze({
    id: "t60-02",
    mapKey: "miramar",
    mapLabel: "미라마",
    phaseLabel: "Phase 4 거점 수성 vs 푸시",
    title: "고지대 창고 점유 중 · 아래 바위 적 1명 기절",
    situation: "4페이즈 서클이 우리 고지대 창고에 걸렸어요. 아래 저지대 바위 팀 3명 중 1명을 DMR로 기절시켰고 상대가 연막을 2개 던지며 소생하려 해요.",
    options: Object.freeze([
      "전원 차 타고 내려가서 기절한 적을 확킬 내고 창고를 비운다",
      "2명만 내려가서 확킬을 찍고 다시 고지대로 올라온다",
      "고지대를 지킨 채 포탑 각으로 상대 연막·힐템만 소모시키고 자기장으로 압박한다",
    ]),
    correctIndex: 2,
    principle: "서클이 걸린 고지대 거점을 스스로 버리고 내려가면 제3팀에 자리를 뺏깁니다. 수성 우위에서는 연막과 힐을 빼먹으며 자기장 이동을 강제하세요.",
    modelCallout: "4페이즈 고지대 우리 서클, 아래 바위 3명 중 1명 기절 DMR 견제 중이니 내려가지 말고 홀드하면서 연막만 빼먹자",
    reasoningKeywords: Object.freeze(["고지대", "유지", "홀드", "내려가", "포탑", "연막", "자기장", "수성", "서클", "dmr"]),
    focus: "position",
  }),
  Object.freeze({
    id: "t60-03",
    mapKey: "taego",
    mapLabel: "태이고",
    phaseLabel: "Phase 4 3v4 기절 트레이드",
    title: "개활지 1명 기절 · 적도 1명 기절 동시 발생",
    situation: "방위 170 능선 교전에서 우리 엔트리 1명이 기절했고 적도 바위 뒤에서 1명 기절했어요. 연막 3개와 수류탄 2개가 남아 있어요.",
    options: Object.freeze([
      "연막 없이 바로 달려가 우리 팀원부터 일으켜 세운다",
      "방위 170 사선에 연막 2개를 먼저 깔아 소생 안전을 확보하고 1명은 수류탄·견제로 적 소생을 방해한다",
      "기절한 팀원은 포기하고 남은 3명이 반대쪽 외곽으로 전부 이탈한다",
    ]),
    correctIndex: 1,
    principle: "동시 기절 트레이드에서는 사선 차단 연막과 적 소생 견제를 동시에 돌려야 인원 균형이 무너지지 않습니다.",
    modelCallout: "방위 170 바위 적 1명 기절, 우리 1명 기절이라 170 방향 연막 2개 깔고 소생 들어갈게 1명은 수류탄으로 적 소생 견제해줘",
    reasoningKeywords: Object.freeze(["연막", "소생", "견제", "수류탄", "사선", "차단", "170", "기절", "커버", "포탑"]),
    focus: "fight",
  }),
  Object.freeze({
    id: "t60-04",
    mapKey: "rondo",
    mapLabel: "론도",
    phaseLabel: "Phase 5 지형 스플릿 대응",
    title: "2-2 스플릿 중 서쪽 2명에게 적 4인 차량 러시",
    situation: "5페이즈 건물과 능선으로 2-2 스플릿 중이에요. 서쪽 능선 2명 쪽으로 적 풀스쿼드 차량 2대가 들이받는 소리가 들려요.",
    options: Object.freeze([
      "서쪽 2명이 끝까지 맞딜하고 동쪽 2명은 자리에서 파밍과 관전만 한다",
      "서쪽 2명은 즉시 연막·화염병으로 진입을 지연하고 동쪽 2명은 각을 열어 차량 하차 인원을 즉시 포탑 지원·합류한다",
      "서쪽 2명이 차를 타고 서클 밖으로 도망친다",
    ]),
    correctIndex: 1,
    principle: "스플릿 대형의 핵심은 4:2 각개격파 차단입니다. 받는 쪽은 투척으로 시간을 벌고, 반대쪽 2명은 즉시 사선 지원과 합류로 4:4 구도를 되찾아야 합니다.",
    modelCallout: "서쪽 능선 적 4명 차량 2대 러시, 연막 화염병으로 시간 끌게 동쪽 2명은 하차 각 포탑 열어주고 바로 합류해줘",
    reasoningKeywords: Object.freeze(["연막", "화염병", "지연", "합류", "포탑", "지원", "하차", "스플릿", "각개격파", "시간"]),
    focus: "ops",
  }),
  Object.freeze({
    id: "t60-05",
    mapKey: "taego",
    mapLabel: "태이고",
    phaseLabel: "Phase 5 연막 브리지 횡단",
    title: "논두렁 50m 평지 횡단 · 성곽 적 2명 견제",
    situation: "5페이즈 자기장이 논두렁 건너편 턱으로 좁혀졌어요. 우측 성곽 위에 적 2명 DMR이 시선을 잡고 있고 우리 스쿼드는 연막 5개를 보유 중이에요.",
    options: Object.freeze([
      "연막 1개만 발밑에 던지고 각자 달리기 속도로 따로 뛰어간다",
      "성곽 사선과 이동 경로 사이에 연막 3개로 브리지를 잇고 3초 완전 전개 신호에 맞춰 포탑 1명 견제와 함께 동시 횡단한다",
      "자기장 블루존 데미지를 버티며 논두렁 끝에 엎드려 기다린다",
    ]),
    correctIndex: 1,
    principle: "연막은 1개로는 50m 시야를 못 가립니다. 적 사선 방향으로 3개를 이어 브리지를 만들고, 꽉 찬 뒤 동시 횡단해야 손실 없이 붙습니다.",
    modelCallout: "성곽 위 적 2명 DMR 견제 중, 사선 쪽 연막 브리지 3개 깔고 꽉 차면 포탑 견제 맞춰 전원 동시 횡단하자",
    reasoningKeywords: Object.freeze(["연막", "브리지", "3개", "전개", "동시", "횡단", "성곽", "포탑", "사선", "견제"]),
    focus: "tactical_order",
  }),
  Object.freeze({
    id: "t60-06",
    mapKey: "miramar",
    mapLabel: "미라마",
    phaseLabel: "Phase 5 막판 2:2 노힐 판단",
    title: "2:2 최종 교전 · 적 1명 기절 · 내 체력 45%",
    situation: "생존 4명(2:2) 상황, 우리 포탑이 방위 260 바위 뒤 적 1명을 기절시켰어요. 남은 적 1명이 소생하러 붙었고 내 체력은 45%, 수류탄 2개를 들고 있어요.",
    options: Object.freeze([
      "안전하게 바위 뒤에서 구급상자와 드링크까지 풀힐을 마친 뒤 움직인다",
      "회복을 미루고 포탑 엄호 아래 폭 거리까지 노힐로 전진해 쿠킹 수류탄으로 소생 각을 끝낸다",
      "그 자리에서 스코프를 들고 확킬만 노리며 15초 이상 대기한다",
    ]),
    correctIndex: 1,
    principle: "풀힐하는 6~10초는 상대가 소생을 끝내고 2:2를 복구하는 시간입니다. 기절 직후에는 노힐 전진과 쿠킹 수류탄으로 2:1 타이밍을 잠가야 합니다.",
    modelCallout: "방위 260 바위 1명 기절에 1명 소생 붙음, 내 피 45지만 노힐로 붙어서 쿠킹 수류탄 2개 넣을게 포탑만 잡아줘",
    reasoningKeywords: Object.freeze(["노힐", "수류탄", "쿠킹", "소생", "전진", "포탑", "260", "기절", "바위", "푸시"]),
    focus: "fight",
  }),
]);

const COACHING_SOURCE_MEDIUM = Object.freeze({
  voice_drill: "phase7_briefing_5_15",
  voice: "phase7_briefing_5_15",
  tactical60: "phase7_tactical60",
  stats_diagnosis: "phase7_stats_diag",
  review: "phase6_review",
  rewind: "phase6_review",
  briefing: "phase6_briefing",
});

const COACHING_FOCUS_ALLOW = Object.freeze([
  "callout_pace", "callout_speed", "callout_terms", "tactical_order", "clarity_comms", "concise_comms",
  "position", "fight", "ops", "intel", "circle", "order_check", "general",
  "early_drop_loss", "mid_rotation_delay", "finish_damage_low", "squad_comms_sync",
]);

const WEAK_TO_FOCUS = Object.freeze({
  pace: "callout_pace",
  speed: "callout_pace",
  elements: "tactical_order",
  tactical: "tactical_order",
  callout: "callout_terms",
  clarity: "clarity_comms",
  concise: "clarity_comms",
  balanced: "order_check",
  position: "position",
  fight: "fight",
  ops: "ops",
  intel: "intel",
  circle: "circle",
  early_drop_loss: "early_drop_loss",
  mid_rotation_delay: "mid_rotation_delay",
  finish_damage_low: "finish_damage_low",
  squad_comms_sync: "squad_comms_sync",
});

function buildCoachingDeepLink(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const srcKey = String(o.source || "").trim().toLowerCase();
  const medium = COACHING_SOURCE_MEDIUM[srcKey] || "phase7_app";
  const rawWeak = String(o.weakAxis || "").trim().toLowerCase();
  const safeWeak = Object.prototype.hasOwnProperty.call(WEAK_TO_FOCUS, rawWeak) ? rawWeak : "";
  const rawFocus = String(o.focus || "").trim().toLowerCase();
  let focus = COACHING_FOCUS_ALLOW.indexOf(rawFocus) >= 0 ? rawFocus : "";
  if (!focus && safeWeak) focus = WEAK_TO_FOCUS[safeWeak];
  if (!focus) focus = "general";
  let qs = "utm_source=pubg_app&utm_medium=" + encodeURIComponent(medium) + "&utm_campaign=item61&focus=" + encodeURIComponent(focus);
  if (o.score !== undefined && o.score !== null && o.score !== "" && Number.isFinite(Number(o.score))) {
    const s = Math.max(0, Math.min(100, Math.round(Number(o.score))));
    qs += "&score=" + s;
  }
  if (safeWeak) {
    qs += "&weak=" + encodeURIComponent(safeWeak);
  }
  return "/apply.html?" + qs;
}

function coachingBridgeCopy(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const srcKey = String(o.source || "voice_drill").trim().toLowerCase();
  if (srcKey === "review" || srcKey === "rewind") {
    const cause = String(o.cause || "").trim().toLowerCase();
    const byCause = {
      position: { title: "포지션 패인이 반복된다면 1:1 실전 코칭으로 각 점검", desc: "내 리플레이에서 엄폐 두 개 이어지는 자리 잡기 습관을 같이 짚어볼 수 있어요." },
      fight: { title: "교전 순서가 자주 꼬인다면 1:1 실전 코칭으로 점검", desc: "기절 확인 뒤 투척 · 진입 타이밍을 실제 판 리플레이로 맞춰볼 수 있어요." },
      ops: { title: "운영 · 이동 타이밍이 헷갈린다면 1:1 실전 코칭으로 점검", desc: "서클 발표 뒤 30초 이동 동선과 차량 보존 습관을 같이 점검해 볼 수 있어요." },
      intel: { title: "정보 부족 패인이 잦다면 1:1 실전 코칭으로 콜 습관 점검", desc: "킬로그 역산과 방위 콜 흐름을 내 플레이 기준으로 정리해 볼 수 있어요." },
      circle: { title: "서클 바깥에서 밀리는 판이 많다면 1:1 실전 코칭으로 점검", desc: "다음 페이즈 안쪽 자리 선점 타이밍을 리플레이와 함께 점검해 볼 수 있어요." },
    };
    const picked = byCause[cause] || {
      title: "방금 복기한 패턴, 1:1 실전 코칭으로 점검해 볼까요",
      desc: "혼자 복기해도 같은 장면이 반복될 때 1:1 코칭 신청 페이지에서 상담 일정을 볼 수 있어요.",
    };
    return {
      eyebrow: "복기에서 1:1 코칭으로",
      title: picked.title,
      desc: picked.desc,
      cta: "1:1 코칭 신청 보기",
      url: buildCoachingDeepLink({ source: "review", focus: cause || "general", score: o.score, weakAxis: cause }),
    };
  }
  if (srcKey === "tactical60") {
    const focus = String(o.focus || "tactical_order").trim().toLowerCase();
    return {
      eyebrow: "60초 전술 판단에서 1:1 코칭으로",
      title: "실전 서클 · 교전 판단 기준을 내 리플레이로 점검해 볼까요",
      desc: "스쿼드 로테이션, 수성 vs 푸시, 투척 타이밍을 실제 판 기준으로 같이 정리해 볼 수 있어요.",
      cta: "1:1 코칭 신청 보기",
      url: buildCoachingDeepLink({ source: "tactical60", focus: focus, score: o.score, weakAxis: o.weakAxis }),
    };
  }
  if (srcKey === "stats_diagnosis") {
    const focus = String(o.focus || "general").trim().toLowerCase();
    return {
      eyebrow: "전적 진단에서 1:1 코칭으로",
      title: "최근 10판 약점 패턴을 리플레이 1:1 피드백으로 확인해 보세요",
      desc: "수치로 드러난 생존 · 딜량 · 합류 구간을 실제 리플레이와 함께 짚어볼 수 있어요.",
      cta: "1:1 코칭 신청 보기",
      url: buildCoachingDeepLink({ source: "stats_diagnosis", focus: focus, score: o.score, weakAxis: focus }),
    };
  }
  const weak = String(o.weakAxis || "elements").trim().toLowerCase();
  const byWeak = {
    pace: { title: "5~15초 브리핑 호흡을 안정화하려면 1:1 실전 오더 점검", desc: "너무 짧거나 길어지는 교전 브리핑 리듬을 실제 스쿼드 상황 기준으로 다듬어 볼 수 있어요." },
    speed: { title: "5~15초 브리핑 호흡을 안정화하려면 1:1 실전 오더 점검", desc: "너무 짧거나 길어지는 교전 브리핑 리듬을 실제 스쿼드 상황 기준으로 다듬어 볼 수 있어요." },
    callout: { title: "콜아웃 용어를 실전에 붙이고 싶다면 1:1 오더 점검", desc: "맵별 지형 이름과 팀원 귀에 바로 꽂히는 콜 습관을 1:1 코칭으로 점검해 보세요." },
    elements: { title: "위치 · 인원/기절 · 무기/투척 · 액션 4요소를 고정하려면", desc: "급한 교전에서 빠지는 정보 축을 실제 리플레이와 보이스 기준으로 짚어드려요." },
    tactical: { title: "위치 · 인원/기절 · 무기/투척 · 액션 4요소를 고정하려면", desc: "급한 교전에서 빠지는 정보 축을 실제 리플레이와 보이스 기준으로 짚어드려요." },
    clarity: { title: "교전 오디오를 또렷하게 정리하고 싶다면 1:1 오더 점검", desc: "군더더기 줄이고 포탑 · 진입 호흡을 맞추는 실전 보이스 피드백을 받아볼 수 있어요." },
    concise: { title: "교전 오디오를 또렷하게 정리하고 싶다면 1:1 오더 점검", desc: "군더더기 줄이고 포탑 · 진입 호흡을 맞추는 실전 보이스 피드백을 받아볼 수 있어요." },
    balanced: { title: "브리핑 기본기가 탄탄해요 · 다음 단계가 궁금하다면", desc: "오더 전달력에 서클 운영 · 교전 판단까지 1:1 실전 코칭으로 이어서 점검해 보세요." },
  };
  const chosen = byWeak[weak] || byWeak.elements;
  return {
    eyebrow: "1:1 실전 코칭 연결",
    title: chosen.title,
    desc: chosen.desc,
    cta: "1:1 코칭 신청 보기",
    url: buildCoachingDeepLink({ source: "voice_drill", weakAxis: weak, score: o.score }),
  };
}

function cleanVoiceTranscript(raw) {
  return String(raw == null ? "" : raw)
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u2028\u2029\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, VOICE_DRILL_CONFIG.transcriptMax);
}

// 72종 콜아웃 사전 매칭 (정규식 동적 생성 0 · 1글자 별칭은 단독 어절만 허용해 오탐 방지)
function matchCalloutsInTranscript(transcript, dictionary) {
  const clean = cleanVoiceTranscript(transcript);
  if (!clean) return [];
  const dict = Array.isArray(dictionary) && dictionary.length ? dictionary : CALLOUT_DICTIONARY;
  const compact = compactText(clean);
  const words = clean.toLowerCase().split(/[\s,./!?'"“”‘’·\-()]+/).filter(Boolean);
  const matched = [];
  const seen = {};
  for (let i = 0; i < dict.length; i++) {
    const entry = dict[i];
    if (!entry || !entry.id || seen[entry.id]) continue;
    const termParts = String(entry.term || "").split("·").map(function (p) { return p.trim(); }).filter(Boolean);
    const candidates = [entry.term].concat(termParts).concat(Array.isArray(entry.aliases) ? entry.aliases : []);
    let hitToken = "";
    for (let j = 0; j < candidates.length; j++) {
      const token = compactText(candidates[j]);
      if (!token) continue;
      if (token.length >= 2) {
        if (compact.indexOf(token) >= 0) { hitToken = String(candidates[j]); break; }
      } else {
        if (words.indexOf(token) >= 0) { hitToken = String(candidates[j]); break; }
      }
    }
    if (hitToken) {
      seen[entry.id] = true;
      matched.push({
        id: entry.id,
        term: entry.term,
        meaning: entry.meaning,
        mapKey: entry.mapKey,
      });
    }
  }
  return matched;
}

const VOICE_LOCATION_WORDS = Object.freeze([
  "방위", "북쪽", "남쪽", "동쪽", "서쪽", "북동", "북서", "남동", "남서",
  "좌측", "우측", "왼쪽", "오른쪽", "정면", "옥상", "창문", "2층", "1층", "3층",
  "능선", "바위", "담장", "범퍼", "앞범퍼", "뒷범퍼", "창고", "다리", "도로",
  "골목", "복도", "계단", "사이트", "미드", "논두렁", "성곽", "공장", "터미널",
  "빨간집", "파란집", "노란집", "앞집", "뒷집", "고지대", "저지대", "개활지", "언덕",
  "포친키", "학교", "로족", "페카도", "호산", "자데나", "하시엔다", "야스나", "밀파", "밀베", "조지", "노보",
  "점서클", "꺾각", "정문", "서클",
]);
const VOICE_COUNT_STATUS_WORDS = Object.freeze([
  "1명", "2명", "3명", "4명", "한명", "두명", "세명", "네명", "둘", "셋", "넷", "전멸", "잔여", "최대", "생존",
  "반피", "딸피", "개피", "풀피", "기절", "확킬", "즉사", "소생", "살리", "대기", "은신", "도주", "교전", "스쿼드", "풀스쿼드",
]);
const VOICE_WEAPON_UTIL_WORDS = Object.freeze([
  "저격", "sr", "dmr", "ar", "smg", "미니", "카구팔", "m24", "awm", "샷건", "베릴", "엠포", "m4", "aug", "어그", "단발", "연사",
  "연막", "연막탄", "섬광", "섬광탄", "수류탄", "화염병", "쿠킹", "투척", "투척물", "aed", "셀프aed", "박격포", "판처", "블루존수류탄",
]);
const VOICE_ACTION_WORDS = Object.freeze([
  "포탑", "봐줘", "잡아", "잠가", "잠근", "견제", "커버", "엄호", "홀드",
  "붙을", "붙자", "돌아", "돌게", "돌파", "진입", "밀어", "밀자", "들어가", "빼꼼", "손절", "끊고",
  "스플릿", "노힐", "서드파티", "건너", "이동", "출발", "로테", "로테이션", "설치", "해체", "리테이크", "세이브", "페이크",
  "엔트리", "막아", "치자", "던질", "깔고", "깔게", "쏠게", "쏴줘", "벌리", "뛰어", "가자", "내려", "올라", "푸시", "살려", "소생",
]);
const VOICE_FILLER_WORDS = Object.freeze([
  "저기저기", "거기거기", "어떡해", "살려줘", "제발", "아무튼", "진짜왜", "모르겠",
]);

function hasAnyKeyword(compact, list) {
  for (let i = 0; i < list.length; i++) {
    if (compact.indexOf(list[i]) >= 0) return true;
  }
  return false;
}

function classifyBriefingPace(elapsedMs) {
  if (elapsedMs < VOICE_DRILL_CONFIG.tooShortMs) {
    return { status: "too_short", label: "너무 짧음 (<3초)", score: 6, optimal: false };
  }
  if (elapsedMs < VOICE_DRILL_CONFIG.optimalMinMs) {
    return { status: "slightly_fast", label: "조금 빠름 (3~5초)", score: 15, optimal: false };
  }
  if (elapsedMs <= VOICE_DRILL_CONFIG.optimalMaxMs) {
    return { status: "optimal", label: "적정 호흡 (5~15초)", score: 20, optimal: true };
  }
  if (elapsedMs <= VOICE_DRILL_CONFIG.tooLongMs) {
    return { status: "slightly_slow", label: "조금 김 (15~20초)", score: 13, optimal: false };
  }
  return { status: "too_long", label: "너무 김 (>20초)", score: 4, optimal: false };
}

function gradeVoiceBriefing(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const transcript = cleanVoiceTranscript(o.transcript);
  const rawMs = Number(o.elapsedMs);
  const elapsedMs = Number.isFinite(rawMs) ? Math.max(0, Math.min(VOICE_DRILL_CONFIG.maxMs, Math.round(rawMs))) : 0;
  const paceMeta = classifyBriefingPace(elapsedMs);
  const dict = Array.isArray(o.dictionary) && o.dictionary.length ? o.dictionary : CALLOUT_DICTIONARY;
  const scenario = o.scenario && typeof o.scenario === "object" ? o.scenario : null;
  const modelCallout = scenario && typeof scenario.modelCallout === "string" && scenario.modelCallout
    ? scenario.modelCallout
    : VOICE_DRILL_SCENARIOS[0].modelCallout;

  const compact = compactText(transcript);
  const charCount = compact.length;

  if (!transcript) {
    return {
      score: 0,
      grade: "D",
      elapsedMs: elapsedMs,
      paceStatus: paceMeta.status,
      paceLabel: paceMeta.label,
      withinOptimalPace: false,
      charCount: 0,
      axisScores: { pace: 0, elements: 0, callout: 0, clarity: 0 },
      matchedCallouts: [],
      coveredAxes: { location: false, countStatus: false, weaponUtil: false, nextAction: false },
      weakAxis: "elements",
      feedback: "먼저 말하거나 입력해 보세요. 5~15초 동안 위치 · 인원/기절 · 무기/투척 · 다음 액션 순서로 채우면 됩니다.",
      modelCallout: modelCallout,
      coachingUrl: buildCoachingDeepLink({ source: "voice_drill", weakAxis: "elements", score: 0 }),
    };
  }

  // 1) 실전 호흡 5~15초 (0~20점 · <3초 너무 짧음, >20초 너무 김)
  const paceScore = paceMeta.score;

  // 2) 72종 콜아웃 사전 매칭 (0~20점)
  const matchedCallouts = matchCalloutsInTranscript(transcript, dict);
  let calloutScore = matchedCallouts.length >= 3 ? 20 : matchedCallouts.length === 2 ? 16 : matchedCallouts.length === 1 ? 10 : 0;
  if (scenario && Array.isArray(scenario.targetCalloutIds) && matchedCallouts.length > 0 && calloutScore < 20) {
    const targetHit = matchedCallouts.some(function (m) { return scenario.targetCalloutIds.indexOf(m.id) >= 0; });
    if (targetHit) calloutScore = Math.min(20, calloutScore + 2);
  }

  // 3) 실전 스쿼드 브리핑 4요소 커버리지 (0~48점, 각 12점)
  //    ① 위치 ② 인원/기절 ③ 무기/투척 ④ 다음 액션
  const hasBearingNum = /\b(?:0\d{2}|[12]\d{2}|3[0-5]\d|360)\b/.test(transcript);
  const hasPositionTag = matchedCallouts.some(function (m) {
    const found = dict.find(function (d) { return d.id === m.id; });
    return Boolean(found && Array.isArray(found.tags) && found.tags.indexOf("position") >= 0);
  });
  const locationOk = hasBearingNum || hasPositionTag || hasAnyKeyword(compact, VOICE_LOCATION_WORDS);
  const countStatusOk = hasAnyKeyword(compact, VOICE_COUNT_STATUS_WORDS) || /\d+\s*(명|대)/.test(transcript);
  const weaponUtilOk = hasAnyKeyword(compact, VOICE_WEAPON_UTIL_WORDS);
  const nextActionOk = hasAnyKeyword(compact, VOICE_ACTION_WORDS);
  const elementsScore = (locationOk ? 12 : 0) + (countStatusOk ? 12 : 0) + (weaponUtilOk ? 12 : 0) + (nextActionOk ? 12 : 0);
  const coveredAxes = {
    location: locationOk,
    countStatus: countStatusOk,
    weaponUtil: weaponUtilOk,
    nextAction: nextActionOk,
  };

  // 4) 전달 명확성 (군더더기 및 과도한 단문/장문 감점, 0~12점)
  let clarityScore = 12;
  if (charCount < VOICE_DRILL_CONFIG.conciseMinChars) {
    clarityScore = 3;
  } else if (charCount > VOICE_DRILL_CONFIG.conciseMaxChars) {
    const over = charCount - VOICE_DRILL_CONFIG.conciseMaxChars;
    clarityScore = Math.max(0, 12 - Math.ceil(over / 5));
  }
  let fillerHits = 0;
  for (let i = 0; i < VOICE_FILLER_WORDS.length; i++) {
    if (compact.indexOf(VOICE_FILLER_WORDS[i]) >= 0) fillerHits += 1;
  }
  if (fillerHits > 0) clarityScore = Math.max(0, clarityScore - fillerHits * 4);

  const score = Math.max(0, Math.min(100, paceScore + elementsScore + calloutScore + clarityScore));
  const grade = score >= 90 ? "S" : score >= 75 ? "A" : score >= 60 ? "B" : score >= 40 ? "C" : "D";

  // 약점 축 판별 (우선순위: elements → pace → callout → clarity)
  const ratios = [
    { key: "elements", r: elementsScore / 48 },
    { key: "pace", r: paceScore / 20 },
    { key: "callout", r: calloutScore / 20 },
    { key: "clarity", r: clarityScore / 12 },
  ];
  let weakAxis = "balanced";
  if (score < 95) {
    let minItem = ratios[0];
    for (let i = 1; i < ratios.length; i++) {
      if (ratios[i].r < minItem.r - 0.001) minItem = ratios[i];
    }
    weakAxis = minItem.r >= 0.99 ? "balanced" : minItem.key;
  }

  let feedback;
  if (score >= 90 && paceMeta.optimal && locationOk && countStatusOk && weaponUtilOk && nextActionOk) {
    feedback = "5~15초 실전 호흡에 위치 · 인원/기절 · 무기/투척 · 다음 액션 4요소가 모두 들어갔어요.";
  } else if (weakAxis === "elements") {
    if (!locationOk) feedback = "위치 정보가 빠졌어요. 방위 숫자나 건물 · 능선 이름부터 먼저 말해 보세요.";
    else if (!countStatusOk) feedback = "인원 수나 기절 · 반피 상태가 빠졌어요. 위치 바로 뒤에 붙여 보세요.";
    else if (!weaponUtilOk) feedback = "무기(SR/DMR/샷건)나 투척(연막/수류탄/섬광) 정보가 빠졌어요. 교전 판단에 꼭 필요해요.";
    else feedback = "다음 액션(푸시 · 홀드 · 로테이션 · 소생 · 포탑 요청)을 마지막에 분명히 붙여 보세요.";
  } else if (weakAxis === "pace") {
    if (paceMeta.status === "too_short") {
      feedback = "3초 미만으로 너무 짧아요. 5~15초 호흡으로 위치 · 인원/기절 · 무기/투척 · 다음 액션을 채워 보세요.";
    } else if (paceMeta.status === "too_long") {
      feedback = "20초를 넘어 너무 길어요. 핵심 4요소 중심으로 5~15초 안에 정리해 보세요.";
    } else {
      feedback = "적정 구간(5~15초)에서 조금 벗어났어요. 4요소 순서대로 차분히 끊어 말해 보세요.";
    }
  } else if (weakAxis === "callout") {
    feedback = "72종 콜아웃 용어를 섞으면 팀원 반응이 빨라져요. 포탑 · 능선 · 연막 브리지를 써 보세요.";
  } else if (weakAxis === "clarity") {
    feedback = charCount < VOICE_DRILL_CONFIG.conciseMinChars
      ? "문장이 너무 짧아 정보가 비어요. 4요소를 한 흐름으로 묶어 전달해 보세요."
      : "군더더기 표현을 줄이고 핵심 4요소 위주로 깔끔하게 정리해 보세요.";
  } else {
    feedback = "핵심이 잘 담겼어요. 다음 시나리오로 넘어가 다른 맵 스쿼드 콜도 이어서 연습해 보세요.";
  }

  return {
    score: score,
    grade: grade,
    elapsedMs: elapsedMs,
    paceStatus: paceMeta.status,
    paceLabel: paceMeta.label,
    withinOptimalPace: paceMeta.optimal,
    charCount: charCount,
    axisScores: {
      pace: paceScore,
      elements: elementsScore,
      callout: calloutScore,
      clarity: clarityScore,
    },
    matchedCallouts: matchedCallouts,
    coveredAxes: coveredAxes,
    weakAxis: weakAxis,
    feedback: feedback,
    modelCallout: modelCallout,
    coachingUrl: buildCoachingDeepLink({
      source: "voice_drill",
      focus: scenario && scenario.focus && weakAxis === "balanced" ? scenario.focus : "",
      score: score,
      weakAxis: weakAxis,
    }),
  };
}

function normalizeVoiceStats(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const bestScore = Number.isFinite(Number(r.bestScore)) ? Math.max(0, Math.min(100, Math.trunc(Number(r.bestScore)))) : 0;
  const totalRuns = Number.isFinite(Number(r.totalRuns)) ? Math.max(0, Math.min(100000, Math.trunc(Number(r.totalRuns)))) : 0;
  const rawOpt = r.optimalPaceRuns !== undefined ? r.optimalPaceRuns : r.within3sRuns;
  const optimalPaceRuns = Number.isFinite(Number(rawOpt)) ? Math.max(0, Math.min(totalRuns, Math.trunc(Number(rawOpt)))) : 0;
  const bestByScenario = {};
  if (r.bestByScenario && typeof r.bestByScenario === "object") {
    const known = new Set(VOICE_DRILL_SCENARIOS.map(function (s) { return s.id; }));
    Object.keys(r.bestByScenario).forEach(function (id) {
      if (!known.has(id)) return;
      const v = Number(r.bestByScenario[id]);
      if (Number.isFinite(v)) bestByScenario[id] = Math.max(0, Math.min(100, Math.trunc(v)));
    });
  }
  return {
    bestScore: bestScore,
    totalRuns: totalRuns,
    optimalPaceRuns: optimalPaceRuns,
    bestByScenario: bestByScenario,
  };
}

function recordVoiceAttempt(prev, result, scenarioId) {
  const cur = normalizeVoiceStats(prev);
  const res = result && typeof result === "object" ? result : {};
  const s = Number.isFinite(Number(res.score)) ? Math.max(0, Math.min(100, Math.trunc(Number(res.score)))) : 0;
  const nextByScenario = Object.assign({}, cur.bestByScenario);
  if (typeof scenarioId === "string" && VOICE_DRILL_SCENARIOS.some(function (sc) { return sc.id === scenarioId; })) {
    nextByScenario[scenarioId] = Math.max(nextByScenario[scenarioId] || 0, s);
  }
  return normalizeVoiceStats({
    bestScore: Math.max(cur.bestScore, s),
    totalRuns: cur.totalRuns + 1,
    optimalPaceRuns: cur.optimalPaceRuns + (res.withinOptimalPace ? 1 : 0),
    bestByScenario: nextByScenario,
  });
}

// 60초 전술 상황 판단 채점기
function gradeTactical60sDecision(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const sc = TACTICAL_60S_SCENARIOS.find(function (s) { return s.id === String(o.scenarioId || ""); }) || TACTICAL_60S_SCENARIOS[0];
  const idx = Number(o.choiceIndex);
  const rawMs = Number(o.elapsedMs);
  const elapsedMs = Number.isFinite(rawMs) ? Math.max(0, Math.min(120000, Math.round(rawMs))) : 0;
  const timedOut = elapsedMs > TACTICAL_60S_CONFIG.limitMs;
  const isChoiceCorrect = !timedOut && Number.isInteger(idx) && idx === sc.correctIndex;
  const reasoning = cleanVoiceTranscript(o.reasoning || "").slice(0, TACTICAL_60S_CONFIG.reasoningMaxChars);
  const compact = compactText(reasoning);

  const matchedKeywords = [];
  if (compact) {
    for (let i = 0; i < sc.reasoningKeywords.length; i++) {
      const kw = sc.reasoningKeywords[i];
      if (compact.indexOf(compactText(kw)) >= 0) matchedKeywords.push(kw);
    }
  }
  const choiceScore = isChoiceCorrect ? 65 : (!timedOut && Number.isInteger(idx) && idx >= 0 && idx < sc.options.length ? 15 : 0);
  const reasoningScore = matchedKeywords.length >= 3 ? 25 : matchedKeywords.length === 2 ? 19 : matchedKeywords.length === 1 ? 12 : (compact.length >= 8 ? 6 : 0);
  const timeScore = timedOut ? 0 : (elapsedMs <= 45000 ? 10 : 7);
  const score = Math.max(0, Math.min(100, choiceScore + reasoningScore + timeScore));
  const grade = score >= 90 ? "S" : score >= 75 ? "A" : score >= 60 ? "B" : score >= 40 ? "C" : "D";

  let feedback;
  if (timedOut) {
    feedback = "60초 제한 시간을 넘겼어요. 실전 서클 발표 뒤에는 1분 안에 이동 · 수성 방향을 정해야 합니다.";
  } else if (isChoiceCorrect && matchedKeywords.length >= 2) {
    feedback = "전술 선택과 팀원 콜아웃 근거가 모두 실전 기준에 맞아요. 그대로 스쿼드 오더에 써 보세요.";
  } else if (isChoiceCorrect) {
    feedback = "전술 선택은 맞았어요. 아래 모범 브리핑처럼 투척 · 이동 기준 근거를 한 줄 더 붙여 보세요.";
  } else {
    feedback = "다른 선택지가 더 안전해요. " + sc.principle;
  }

  return {
    scenarioId: sc.id,
    score: score,
    grade: grade,
    isChoiceCorrect: isChoiceCorrect,
    correctIndex: sc.correctIndex,
    correctOption: sc.options[sc.correctIndex],
    timedOut: timedOut,
    elapsedMs: elapsedMs,
    axisScores: {
      choice: choiceScore,
      reasoning: reasoningScore,
      time: timeScore,
    },
    matchedKeywords: matchedKeywords,
    principle: sc.principle,
    modelCallout: sc.modelCallout,
    feedback: feedback,
    coachingUrl: buildCoachingDeepLink({
      source: "tactical60",
      focus: sc.focus,
      score: score,
      weakAxis: isChoiceCorrect ? "balanced" : sc.focus,
    }),
  };
}

function normalizeTactical60sStats(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const totalRuns = Number.isFinite(Number(r.totalRuns)) ? Math.max(0, Math.min(100000, Math.trunc(Number(r.totalRuns)))) : 0;
  const correctRuns = Number.isFinite(Number(r.correctRuns)) ? Math.max(0, Math.min(totalRuns, Math.trunc(Number(r.correctRuns)))) : 0;
  const bestScore = Number.isFinite(Number(r.bestScore)) ? Math.max(0, Math.min(100, Math.trunc(Number(r.bestScore)))) : 0;
  return { totalRuns: totalRuns, correctRuns: correctRuns, bestScore: bestScore };
}

function recordTactical60sAttempt(prev, result) {
  const cur = normalizeTactical60sStats(prev);
  const res = result && typeof result === "object" ? result : {};
  const s = Number.isFinite(Number(res.score)) ? Math.max(0, Math.min(100, Math.trunc(Number(res.score)))) : 0;
  return normalizeTactical60sStats({
    totalRuns: cur.totalRuns + 1,
    correctRuns: cur.correctRuns + (res.isChoiceCorrect ? 1 : 0),
    bestScore: Math.max(cur.bestScore, s),
  });
}

// ── 11) Item #61 Phase 7: PUBG 최근 10판 자동 약점 진단 & 오늘의 3분 맞춤 루틴 ──
const STATS_WEAKNESS_PATTERNS = Object.freeze({
  early_drop_loss: Object.freeze({
    code: "early_drop_loss",
    label: "초반 교전 손실",
    badge: "초반 생존 보강",
    summary: "최근 10판 중 5분 이내 조기 탈락 비율이 높아요. 낙하 직후 위치 · 무기 콜과 무리한 맞딜 차단이 우선입니다.",
    routineTitle: "초반 생존 · 빠른 위치 콜 3분 루틴",
    steps: Object.freeze([
      Object.freeze({ order: 1, title: "5~15초 스쿼드 브리핑 2회", durationLabel: "1분", detail: "건물 층수 · 무기 · 진입 여부 4요소 콜 연습", jumpTarget: "voice", jumpLabel: "5~15초 브리핑 이동" }),
      Object.freeze({ order: 2, title: "60초 전술 상황 판단 1회", durationLabel: "1분", detail: "초중반 교전 회피와 스플릿 합류 판단 점검", jumpTarget: "tactical60", jumpLabel: "60초 상황 판단 이동" }),
      Object.freeze({ order: 3, title: "시가전 핵심 콜아웃 5개 체크", durationLabel: "1분", detail: "포친키 · 학교 · 2층 꺾각 용어 빠르게 복습", jumpTarget: "callout", jumpLabel: "콜아웃 사전 이동" }),
    ]),
  }),
  mid_rotation_delay: Object.freeze({
    code: "mid_rotation_delay",
    label: "중반 자기장·운영 지체",
    badge: "서클 로테이션 보강",
    summary: "초반 생존은 안정적이지만 TOP10 진입률이 낮아요. 3~4페이즈 이동 타이밍과 연막 브리지 판단을 당겨야 합니다.",
    routineTitle: "서클 로테이션 · 운영 판단 3분 루틴",
    steps: Object.freeze([
      Object.freeze({ order: 1, title: "60초 전술 상황 판단 1회", durationLabel: "1분", detail: "Phase 3~5 서클 로테이션과 수성/푸시 선택", jumpTarget: "tactical60", jumpLabel: "60초 상황 판단 이동" }),
      Object.freeze({ order: 2, title: "5~15초 스쿼드 브리핑 1회", durationLabel: "1분", detail: "연막 개수와 동시 횡단 오더를 10초 안에 전달", jumpTarget: "voice", jumpLabel: "5~15초 브리핑 이동" }),
      Object.freeze({ order: 3, title: "운영 · 연막 콜아웃 사전 복습", durationLabel: "1분", detail: "점서클 · 자기장 끝각 · 연막 브리지 체크", jumpTarget: "callout", jumpLabel: "콜아웃 사전 이동" }),
    ]),
  }),
  finish_damage_low: Object.freeze({
    code: "finish_damage_low",
    label: "교전 마무리 딜 부족",
    badge: "마무리·투척 보강",
    summary: "생존 시간에 비해 평균 딜량과 킬 전환이 낮아요. 기절 직후 노힐 푸시와 수류탄 쿠킹 마무리가 필요합니다.",
    routineTitle: "기절 마무리 · 투척 연계 3분 루틴",
    steps: Object.freeze([
      Object.freeze({ order: 1, title: "5~15초 스쿼드 브리핑 2회", durationLabel: "1분", detail: "반피/기절 상태 + 수류탄/연막 투척 액션 콜", jumpTarget: "voice", jumpLabel: "5~15초 브리핑 이동" }),
      Object.freeze({ order: 2, title: "60초 전술 상황 판단 1회", durationLabel: "1분", detail: "2:2 막판 노힐 수류탄과 3v4 기절 트레이드", jumpTarget: "tactical60", jumpLabel: "60초 상황 판단 이동" }),
      Object.freeze({ order: 3, title: "교전 마무리 용어 사전 확인", durationLabel: "1분", detail: "노힐 푸시 · 쿠킹 · 반피/딸피 용어 점검", jumpTarget: "callout", jumpLabel: "콜아웃 사전 이동" }),
    ]),
  }),
  squad_comms_sync: Object.freeze({
    code: "squad_comms_sync",
    label: "스쿼드 브리핑·합류 지연",
    badge: "스쿼드 호흡 보강",
    summary: "기본 교전력과 생존은 균형적이지만 막판 합류와 역할 분담을 다듬으면 치킨 전환율이 크게 올라갑니다.",
    routineTitle: "스쿼드 합류 · 오더 완성 3분 루틴",
    steps: Object.freeze([
      Object.freeze({ order: 1, title: "5~15초 스쿼드 브리핑 1회", durationLabel: "1분", detail: "위치 · 인원/기절 · 무기/투척 · 액션 4요소 완성", jumpTarget: "voice", jumpLabel: "5~15초 브리핑 이동" }),
      Object.freeze({ order: 2, title: "60초 전술 상황 판단 1회", durationLabel: "1분", detail: "2-2 스플릿 합류와 서드파티 타이밍 연습", jumpTarget: "tactical60", jumpLabel: "60초 상황 판단 이동" }),
      Object.freeze({ order: 3, title: "스쿼드 공유 단어장 점검", durationLabel: "1분", detail: "팀원과 맞출 핵심 콜아웃 팩 저장 및 공유", jumpTarget: "callout", jumpLabel: "콜아웃 사전 이동" }),
    ]),
  }),
});

function buildDemoStatsMatches(platform, seedText) {
  const s = String(platform || "kakao") + ":" + String(seedText || "demo");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const profileIdx = h % 4;
  // 4가지 대표 실전 패턴의 데모 최근 10판 샘플(실제 PUBG API 미연동/오프라인 폴백 전용)
  const presets = [
    // 0: 초반 교전 손실형
    [
      { kills: 0, damageDealt: 112, timeSurvived: 195, winPlace: 68 },
      { kills: 1, damageDealt: 184, timeSurvived: 245, winPlace: 58 },
      { kills: 2, damageDealt: 290, timeSurvived: 810, winPlace: 14 },
      { kills: 0, damageDealt: 78, timeSurvived: 160, winPlace: 79 },
      { kills: 1, damageDealt: 215, timeSurvived: 520, winPlace: 31 },
      { kills: 0, damageDealt: 95, timeSurvived: 210, winPlace: 64 },
      { kills: 3, damageDealt: 360, timeSurvived: 1120, winPlace: 7 },
      { kills: 1, damageDealt: 148, timeSurvived: 270, winPlace: 55 },
      { kills: 0, damageDealt: 120, timeSurvived: 230, winPlace: 61 },
      { kills: 2, damageDealt: 268, timeSurvived: 760, winPlace: 18 },
    ],
    // 1: 중반 자기장·운영 지체형
    [
      { kills: 2, damageDealt: 280, timeSurvived: 840, winPlace: 19 },
      { kills: 1, damageDealt: 240, timeSurvived: 780, winPlace: 22 },
      { kills: 3, damageDealt: 345, timeSurvived: 920, winPlace: 12 },
      { kills: 2, damageDealt: 260, timeSurvived: 750, winPlace: 24 },
      { kills: 1, damageDealt: 210, timeSurvived: 690, winPlace: 27 },
      { kills: 2, damageDealt: 310, timeSurvived: 1080, winPlace: 8 },
      { kills: 1, damageDealt: 235, timeSurvived: 810, winPlace: 17 },
      { kills: 3, damageDealt: 350, timeSurvived: 880, winPlace: 14 },
      { kills: 2, damageDealt: 275, timeSurvived: 990, winPlace: 10 },
      { kills: 1, damageDealt: 225, timeSurvived: 740, winPlace: 25 },
    ],
    // 2: 교전 마무리 딜 부족형
    [
      { kills: 1, damageDealt: 165, timeSurvived: 980, winPlace: 9 },
      { kills: 0, damageDealt: 140, timeSurvived: 890, winPlace: 13 },
      { kills: 1, damageDealt: 195, timeSurvived: 1140, winPlace: 6 },
      { kills: 2, damageDealt: 210, timeSurvived: 1050, winPlace: 8 },
      { kills: 1, damageDealt: 155, timeSurvived: 910, winPlace: 12 },
      { kills: 0, damageDealt: 130, timeSurvived: 760, winPlace: 21 },
      { kills: 2, damageDealt: 220, timeSurvived: 1200, winPlace: 5 },
      { kills: 1, damageDealt: 175, timeSurvived: 1020, winPlace: 10 },
      { kills: 1, damageDealt: 188, timeSurvived: 860, winPlace: 16 },
      { kills: 1, damageDealt: 162, timeSurvived: 940, winPlace: 11 },
    ],
    // 3: 스쿼드 브리핑·합류 지연형
    [
      { kills: 3, damageDealt: 340, timeSurvived: 1120, winPlace: 7 },
      { kills: 2, damageDealt: 285, timeSurvived: 960, winPlace: 12 },
      { kills: 4, damageDealt: 420, timeSurvived: 1310, winPlace: 4 },
      { kills: 1, damageDealt: 245, timeSurvived: 820, winPlace: 16 },
      { kills: 2, damageDealt: 310, timeSurvived: 1040, winPlace: 9 },
      { kills: 3, damageDealt: 365, timeSurvived: 1240, winPlace: 6 },
      { kills: 2, damageDealt: 270, timeSurvived: 880, winPlace: 15 },
      { kills: 1, damageDealt: 230, timeSurvived: 790, winPlace: 19 },
      { kills: 3, damageDealt: 390, timeSurvived: 1180, winPlace: 8 },
      { kills: 2, damageDealt: 295, timeSurvived: 1010, winPlace: 11 },
    ],
  ];
  return presets[profileIdx].map(function (m, idx) {
    return {
      kills: m.kills,
      damageDealt: m.damageDealt,
      timeSurvived: m.timeSurvived,
      winPlace: m.winPlace,
      matchIndex: idx + 1,
    };
  });
}

function analyzePubgStatsDiagnosis(rawMatches, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const list = (Array.isArray(rawMatches) ? rawMatches : [])
    .filter(function (m) { return m && typeof m === "object"; })
    .slice(0, 10);
  if (!list.length) {
    const demo = buildDemoStatsMatches(o.platform || "kakao", o.seedKey || "default");
    return analyzePubgStatsDiagnosis(demo, Object.assign({}, o, { mode: "demo_fallback", fallbackReason: o.fallbackReason || "no_recent_matches" }));
  }

  let totalKills = 0;
  let totalDamage = 0;
  let totalSurvSec = 0;
  let top10Count = 0;
  let earlyDeathCount = 0;

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const kills = Math.max(0, Math.min(60, Number(m.kills) || 0));
    const dmg = Math.max(0, Math.min(10000, Number(m.damageDealt !== undefined ? m.damageDealt : m.damage) || 0));
    const surv = Math.max(0, Math.min(3600, Number(m.timeSurvived !== undefined ? m.timeSurvived : m.survivedS) || 0));
    const place = Math.max(1, Math.min(100, Math.round(Number(m.winPlace !== undefined ? m.winPlace : m.rank) || 50)));
    totalKills += kills;
    totalDamage += dmg;
    totalSurvSec += surv;
    if (place <= 10) top10Count += 1;
    if (surv < 300 || place > 55) earlyDeathCount += 1;
  }

  const n = list.length;
  const avgKills = Math.round((totalKills / n) * 10) / 10;
  const avgDamage = Math.round(totalDamage / n);
  const avgSurvivalMin = Math.round(((totalSurvSec / n) / 60) * 10) / 10;
  const top10RatePct = Math.round((top10Count / n) * 100);
  const earlyDeathRatePct = Math.round((earlyDeathCount / n) * 100);

  let primaryKey = "squad_comms_sync";
  if (earlyDeathRatePct >= 40 || avgSurvivalMin < 9.5) {
    primaryKey = "early_drop_loss";
  } else if (avgSurvivalMin >= 9.5 && top10RatePct < 35) {
    primaryKey = "mid_rotation_delay";
  } else if (avgDamage < 220 || avgKills < 1.5) {
    primaryKey = "finish_damage_low";
  }

  const pattern = STATS_WEAKNESS_PATTERNS[primaryKey];
  const secondaryNotes = [];
  if (earlyDeathRatePct >= 30 && primaryKey !== "early_drop_loss") {
    secondaryNotes.push("초반 5분 이내 탈락 비율이 " + earlyDeathRatePct + "%로 낙하 동선 점검이 도움돼요.");
  }
  if (avgDamage < 250 && primaryKey !== "finish_damage_low") {
    secondaryNotes.push("평균 딜량 " + avgDamage + " 구간이라 기절 뒤 수류탄 마무리 비중을 높여 보세요.");
  }
  if (top10RatePct < 45 && primaryKey !== "mid_rotation_delay") {
    secondaryNotes.push("TOP10 비율 " + top10RatePct + "% · 3~4페이즈 차량 선점 이동을 한 박자 빠르게 잡아 보세요.");
  }
  if (!secondaryNotes.length) {
    secondaryNotes.push("지표 균형이 좋아요. 스쿼드 4요소 브리핑과 60초 전술 판단으로 치킨 전환을 높여 보세요.");
  }

  const mode = o.mode === "live_api" ? "live_api" : "demo_fallback";
  const platform = String(o.platform || "kakao").toLowerCase() === "steam" ? "steam" : "kakao";
  const healthScore = Math.max(25, Math.min(98, Math.round(
    Math.min(30, avgKills * 8) +
    Math.min(30, (avgDamage / 400) * 30) +
    Math.min(25, (top10RatePct / 100) * 25) +
    Math.max(0, 15 - (earlyDeathRatePct / 100) * 15)
  )));

  return {
    mode: mode,
    modeLabel: mode === "live_api" ? "실시간 PUBG API" : "데모 폴백 모드",
    fallbackReason: mode === "live_api" ? null : String(o.fallbackReason || "pubg_api_unavailable"),
    platform: platform,
    platformLabel: platform === "steam" ? "스팀" : "카카오",
    matchCount: n,
    metrics: {
      avgKills: avgKills,
      avgDamage: avgDamage,
      avgSurvivalMin: avgSurvivalMin,
      top10RatePct: top10RatePct,
      earlyDeathRatePct: earlyDeathRatePct,
    },
    healthScore: healthScore,
    weakness: {
      code: pattern.code,
      label: pattern.label,
      badge: pattern.badge,
      summary: pattern.summary,
      secondaryNotes: secondaryNotes,
    },
    routine: {
      title: pattern.routineTitle,
      totalMinutes: 3,
      steps: pattern.steps.map(function (st) { return Object.assign({}, st); }),
    },
    coachingUrl: buildCoachingDeepLink({
      source: "stats_diagnosis",
      focus: pattern.code,
      score: healthScore,
      weakAxis: pattern.code,
    }),
  };
}

// ── 12) Item #61 Phase 7: 브리핑 단어장 공유 커뮤니티 & 커스텀 덱 ──────────────
const GLOSSARY_SITUATIONS = Object.freeze([
  Object.freeze({ key: "all", label: "상황 전체" }),
  Object.freeze({ key: "fight", label: "교전" }),
  Object.freeze({ key: "ops", label: "운영" }),
  Object.freeze({ key: "smoke", label: "연막·소생" }),
  Object.freeze({ key: "order", label: "오더" }),
  Object.freeze({ key: "bomb", label: "폭파 5v5" }),
]);

const GLOSSARY_COMMUNITY_PACKS = Object.freeze([
  Object.freeze({
    id: "gp-erangel-city",
    title: "에란겔 시가전 · 포친키 건물 팩",
    authorLabel: "스쿼드 공유 #에란겔",
    mapKey: "erangel",
    situation: "fight",
    tags: Object.freeze(["position", "fight"]),
    summary: "빨간집·학교·창문 기준 콜을 층수와 방위로 통일한 시가전 핵심 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpe-1", term: "성당 옆 노란집 2층", mapKey: "erangel", situation: "fight", meaning: "포친키 중앙 기준 랜드마크 건물 층수 콜", call: "포친키 성당 옆 노란집 2층 동쪽 창 1명 DMR, 연막 치고 1층 붙을게" }),
      Object.freeze({ id: "gpe-2", term: "학교 꺾인 계단", mapKey: "erangel", situation: "fight", meaning: "본관 2층 진입 전 대기각이 가장 센 구간", call: "학교 2층 꺾인 계단 1명 샷건 대기, 섬광 넣고 둘이 같이 밀자" }),
      Object.freeze({ id: "gpe-3", term: "로족 북쪽 능선", mapKey: "erangel", situation: "ops", meaning: "학교와 마을을 동시에 내려다보는 선점 고지", call: "로족 북쪽 능선 비었어, 차 2대 올려서 학교 쪽 포탑 잠그자" }),
      Object.freeze({ id: "gpe-4", term: "동쪽 다리 바리케이드", mapKey: "erangel", situation: "ops", meaning: "군사기지 탈출 차량 검문 포인트", call: "동쪽 다리 끝 차 2대 검문 중, 연막 3개 깔고 한 번에 뚫자" }),
    ]),
  }),
  Object.freeze({
    id: "gp-miramar-ridge",
    title: "미라마 능선 바위 · 점서클 운영 팩",
    authorLabel: "스쿼드 공유 #미라마",
    mapKey: "miramar",
    situation: "ops",
    tags: Object.freeze(["position", "ops"]),
    summary: "고저차 큰 사막 능선에서 방위각과 노힐 투척 콜을 맞추는 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpm-1", term: "방위 210 첫 바위", mapKey: "miramar", situation: "fight", meaning: "능선 위 바위가 여러 개일 때 시야 기준 첫 바위 지정", call: "방위 210 능선 첫 바위 2명, 우측 반피 SR이라 같은 각 빼꼼 끊어" }),
      Object.freeze({ id: "gpm-2", term: "점서클 고지대 홀드", mapKey: "miramar", situation: "ops", meaning: "유리한 서클에서 내려가지 않고 연막만 소모시키는 오더", call: "점서클 우리 고지대야, 내려가지 말고 포탑으로 연막만 빼먹자" }),
      Object.freeze({ id: "gpm-3", term: "소생 바위 쿠킹", mapKey: "miramar", situation: "fight", meaning: "적 기절 후 소생 지점에 쿠킹 수류탄을 넣는 마무리 콜", call: "앞 바위 1명 기절 소생 붙었어, 노힐로 붙어 쿠킹 수류탄 넣을게" }),
      Object.freeze({ id: "gpm-4", term: "능선 뒤 수평 주차", mapKey: "miramar", situation: "ops", meaning: "바퀴를 가려 후반 엄폐물로 보존하는 차량 주차 콜", call: "차 옆면 수평 주차하고 뒷바퀴 능선 사각으로 가려놔" }),
    ]),
  }),
  Object.freeze({
    id: "gp-taego-smoke",
    title: "태이고 논두렁 · 연막 브리지 소생 팩",
    authorLabel: "스쿼드 공유 #태이고",
    mapKey: "taego",
    situation: "smoke",
    tags: Object.freeze(["fight", "ops"]),
    summary: "엄폐 적은 논두렁 개활지에서 연막 브리지와 셀프 AED를 맞추는 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpt-1", term: "연막 브리지 3단", mapKey: "taego", situation: "smoke", meaning: "20m·40m·턱 순서로 이어 깔아 횡단 길을 만드는 콜", call: "논두렁 사선 쪽 연막 3단 깔고 꽉 차면 동시 횡단하자" }),
      Object.freeze({ id: "gpt-2", term: "셀프 AED 보유 콜", mapKey: "taego", situation: "smoke", meaning: "기절 시 자가 부활 가능 여부를 미리 공유해 무리한 소생을 방지", call: "나 셀프 AED 있어, 내 남쪽 연막 1개만 깔아주고 앞각 봐줘" }),
      Object.freeze({ id: "gpt-3", term: "성곽 위 vs 아래", mapKey: "taego", situation: "fight", meaning: "궁궐 담장 상단과 하단을 구분해 시야 혼선을 없애는 콜", call: "성곽 위 망루 1명 DMR, 아래 문은 비었으니 벽 붙어 진입하자" }),
      Object.freeze({ id: "gpt-4", term: "기절 본인 총성 방위", mapKey: "taego", situation: "smoke", meaning: "기절한 팀원이 맞은 방향과 화기를 바로 넘겨주는 콜", call: "나 방위 170 단발 SR에 기절, 남쪽 연막 2개 먼저 깔아줘" }),
    ]),
  }),
  Object.freeze({
    id: "gp-rondo-highrise",
    title: "론도 자데나 고층 · 서드파티 돌파 팩",
    authorLabel: "스쿼드 공유 #론도",
    mapKey: "rondo",
    situation: "fight",
    tags: Object.freeze(["position", "fight"]),
    summary: "고층 빌딩 층수 기준과 킬로그 역산 서드파티 콜을 묶은 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpr-1", term: "옥상 바로 아래층", mapKey: "rondo", situation: "fight", meaning: "고층 건물에서 층수 세는 시간을 줄이는 직관 좌표", call: "방위 020 자데나 회색 빌딩 옥상 바로 아래층 1명 SR, 연막 깔고 붙자" }),
      Object.freeze({ id: "gpr-2", term: "공장 2층 철제 통로", mapKey: "rondo", situation: "fight", meaning: "네오엑스 공장 실내 상하층 구분 콜", call: "공장 2층 철제 통로 1명 반피, 1층 기계 뒤 1명이라 수류탄 먼저 넣자" }),
      Object.freeze({ id: "gpr-3", term: "킬로그 역산 서드파티", mapKey: "rondo", situation: "ops", meaning: "교전 직후 잔여 인원을 계산해 회복 타이밍을 치는 콜", call: "생존 역산 앞집 최대 2명, 교전 끝났으니 차 2대로 바로 서드파티 박자" }),
      Object.freeze({ id: "gpr-4", term: "고가 위 · 아래 구분", mapKey: "rondo", situation: "ops", meaning: "고가도로 상판 차량과 하부 기둥 엄폐를 구분하는 콜", call: "고가 위 차 1대 서쪽 통과, 우리는 아래 기둥 뒤에서 연막 챙기고 대기" }),
    ]),
  }),
  Object.freeze({
    id: "gp-common-order",
    title: "스쿼드 메인오더 4요소 필수 콜 팩",
    authorLabel: "MRI 스쿼드 공통",
    mapKey: "common",
    situation: "order",
    tags: Object.freeze(["fight", "ops"]),
    summary: "위치 · 인원/기절 · 무기/투척 · 다음 액션 4요소를 바로 익히는 기본 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpc-1", term: "포탑 잠금 요청", mapKey: "common", situation: "order", meaning: "돌격조가 이동하기 2초 전 포탑에게 시선 고정을 맡기는 콜", call: "포탑 북쪽 능선 바위 2명만 잠가줘, 나 연막 깔고 좌측 날개 돌게" }),
      Object.freeze({ id: "gpc-2", term: "기절 vs 확킬 구분", mapKey: "common", situation: "order", meaning: "기절을 킬로 착각해 무리하게 돌진하는 실수를 막는 콜", call: "방위 200 바위 1명 기절 아직 확킬 아님, 소생 붙는 적만 같이 보자" }),
      Object.freeze({ id: "gpc-3", term: "단일 이동 핑 원칙", mapKey: "common", situation: "order", meaning: "이동 핑은 메인오더 1개만 유지해 동선 혼선을 없애는 콜", call: "내 1번 핑 남동 능선으로 차 2대 지금 출발, 나머지 핑 지워줘" }),
      Object.freeze({ id: "gpc-4", term: "재피킹 손절 콜", mapKey: "common", situation: "order", meaning: "불리한 각에서 맞은 뒤 같은 각 재피킹을 끊는 콜", call: "고지대 단발 SR 잠겼어, 정면 각 버리고 연막 깔고 우측으로 돌자" }),
    ]),
  }),
  Object.freeze({
    id: "gp-bomb-5v5",
    title: "5v5 폭파 랭크전 사이트 · 리테이크 팩",
    authorLabel: "GmI 5v5 폭파",
    mapKey: "common",
    situation: "bomb",
    tags: Object.freeze(["bomb", "position"]),
    summary: "A/B 사이트 설치 · 해체 · 리테이크 타이밍을 맞추는 5v5 전용 팩",
    entries: Object.freeze([
      Object.freeze({ id: "gpb-1", term: "B 메인 몰림 로테", mapKey: "common", situation: "bomb", meaning: "공격팀 다수 확인 시 반대편 수비 빠른 합류 콜", call: "B 메인 3명 연막 전개 확인, A 1명만 남고 미드 거쳐 B로 로테해줘" }),
      Object.freeze({ id: "gpb-2", term: "리테이크 동시 카운트", mapKey: "common", situation: "bomb", meaning: "한 명씩 들어가 잘리지 않도록 3인 합류 뒤 동시 진입", call: "B 리테이크 3명 모이면 섬광 넣고 셋에 동시에 들어가자" }),
      Object.freeze({ id: "gpb-3", term: "해체 연막 · 입구 커버", mapKey: "common", situation: "bomb", meaning: "해체 담당과 사선 커버 역할을 명확히 나누는 콜", call: "연막 깔고 내가 해체 들어갈게, 둘은 메인 입구만 끝까지 잠가줘" }),
      Object.freeze({ id: "gpb-4", term: "클러치 오디오 정리", mapKey: "common", situation: "bomb", meaning: "1대다 상황에서 발소리를 가리지 않게 핵심 정보만 전달", call: "클러치 상황, 마지막 확인 위치 A 박스 뒤 1명 반피만 남기고 조용" }),
    ]),
  }),
]);

function filterGlossaryPacks(packs, opts) {
  const list = Array.isArray(packs) ? packs : GLOSSARY_COMMUNITY_PACKS;
  const o = opts && typeof opts === "object" ? opts : {};
  const map = String(o.map || "all").toLowerCase();
  const situation = String(o.situation || "all").toLowerCase();
  const tag = String(o.tag || "all").toLowerCase();
  const q = normalizeCalloutQuery(o.query || "");
  return list.filter(function (pack) {
    if (!pack) return false;
    if (map !== "all" && pack.mapKey !== map) return false;
    if (situation !== "all" && pack.situation !== situation) return false;
    if (tag !== "all" && (!Array.isArray(pack.tags) || pack.tags.indexOf(tag) < 0)) return false;
    if (!q) return true;
    const hay = [pack.title, pack.summary, pack.authorLabel].concat(
      (pack.entries || []).map(function (e) { return e.term + " " + e.meaning + " " + e.call; })
    ).join(" ");
    const comp = compactText(hay);
    if (isChoseongOnly(q)) return choseongOf(comp).indexOf(q) >= 0;
    return comp.indexOf(q) >= 0;
  });
}

function sanitizeGlossaryEntry(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const cleanField = function (v, max) {
    return sanitizeUgcText(v, max).replace(/[<>]/g, "").replace(/\n+/g, " ").trim();
  };
  const term = cleanField(r.term, 28);
  const meaning = cleanField(r.meaning, 80);
  const call = cleanField(r.call, 110);
  if (term.length < 2 || call.length < 4) return null;
  const validMaps = ["erangel", "miramar", "taego", "rondo", "common"];
  const validSits = ["fight", "ops", "smoke", "order", "bomb"];
  const mapKey = validMaps.indexOf(String(r.mapKey || "").toLowerCase()) >= 0 ? String(r.mapKey).toLowerCase() : "common";
  const situation = validSits.indexOf(String(r.situation || "").toLowerCase()) >= 0 ? String(r.situation).toLowerCase() : "fight";
  const id = typeof r.id === "string" && /^[a-z0-9_-]{3,40}$/i.test(r.id) ? r.id : ("cust-" + Date.now().toString(36));
  return {
    id: id,
    term: term,
    mapKey: mapKey,
    situation: situation,
    meaning: meaning || "내 스쿼드 맞춤 브리핑 용어",
    call: call,
    packId: typeof r.packId === "string" && /^[a-z0-9_-]{3,40}$/i.test(r.packId) ? r.packId : "custom",
  };
}

function normalizeGlossaryDeck(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const seen = {};
  for (let i = 0; i < list.length && out.length < 80; i++) {
    const clean = sanitizeGlossaryEntry(list[i]);
    if (!clean) continue;
    const key = clean.term.toLowerCase() + "|" + clean.mapKey;
    if (seen[key]) continue;
    seen[key] = true;
    out.push(clean);
  }
  return out;
}

function formatGlossaryPackShare(pack) {
  if (!pack || !Array.isArray(pack.entries)) return "";
  const lines = ["[MRI 스쿼드 브리핑 단어장] " + pack.title];
  pack.entries.forEach(function (e, i) {
    lines.push((i + 1) + ". " + e.term + " — " + e.call);
  });
  lines.push("공유 링크: https://mriacademy.gg/pubg-app#glossary");
  return lines.join("\n");
}

function formatCustomDeckShare(entries) {
  const list = normalizeGlossaryDeck(entries);
  if (!list.length) return "";
  const lines = ["[내 배그 스쿼드 브리핑 단어장 (" + list.length + "개)]"];
  list.slice(0, 12).forEach(function (e, i) {
    lines.push((i + 1) + ". " + e.term + " — " + e.call);
  });
  lines.push("공유 링크: https://mriacademy.gg/pubg-app#glossary");
  return lines.join("\n");
}

// ── 13) Item #61 Phase 7: 깐부 매칭 4중 필터(서버·티어·마이크·플레이 성향) & 원클릭 디코 초대 ──
const KKANBU_VOICE_INVITE_URL = "https://discord.gg/YfZD8d22wJ";

const KKANBU_SERVERS = Object.freeze([
  Object.freeze({ key: "all", label: "서버 전체" }),
  Object.freeze({ key: "steam", label: "스팀" }),
  Object.freeze({ key: "kakao", label: "카카오" }),
]);
const KKANBU_SERVER_LABELS = Object.freeze({ steam: "스팀", kakao: "카카오" });

const KKANBU_MIC_MODES = Object.freeze([
  Object.freeze({ key: "all", label: "마이크 전체" }),
  Object.freeze({ key: "required", label: "필수" }),
  Object.freeze({ key: "optional", label: "가능" }),
  Object.freeze({ key: "listen_only", label: "듣기만" }),
]);
const KKANBU_MIC_LABELS = Object.freeze({ required: "마이크 필수", optional: "마이크 가능", listen_only: "듣기만" });

const KKANBU_PLAY_STYLES = Object.freeze([
  Object.freeze({ key: "all", label: "성향 전체" }),
  Object.freeze({ key: "combat", label: "교전" }),
  Object.freeze({ key: "macro", label: "운영" }),
  Object.freeze({ key: "balanced", label: "밸런스" }),
]);
const KKANBU_PLAY_STYLE_LABELS = Object.freeze({ combat: "교전", macro: "운영", balanced: "밸런스" });

function normalizeKkanbuServer(raw, fallback) {
  const k = String(raw == null ? "" : raw).trim().toLowerCase();
  if (k === "steam" || k === "kakao" || k === "all") return k;
  return fallback || "all";
}

function normalizeKkanbuMicMode(raw, fallback) {
  const k = String(raw == null ? "" : raw).trim().toLowerCase();
  if (k === "required" || k === "optional" || k === "listen_only" || k === "all") return k;
  return fallback || "all";
}

function normalizeKkanbuPlayStyle(raw, fallback) {
  const k = String(raw == null ? "" : raw).trim().toLowerCase();
  if (k === "combat" || k === "macro" || k === "balanced" || k === "all") return k;
  return fallback || "all";
}

function buildSquadInviteCard(item, opts) {
  const it = item && typeof item === "object" ? item : {};
  const o = opts && typeof opts === "object" ? opts : {};
  const srv = normalizeKkanbuServer(it.server, "steam");
  const srvLabel = KKANBU_SERVER_LABELS[srv] || "스팀";
  const mic = normalizeKkanbuMicMode(it.micMode, it.micOn === false || it.mic === false ? "listen_only" : "required");
  const micLabel = KKANBU_MIC_LABELS[mic] || "마이크 필수";
  const ps = normalizeKkanbuPlayStyle(it.playStyle, "balanced");
  const psLabel = KKANBU_PLAY_STYLE_LABELS[ps] || "밸런스";
  const tierLabel = String(it.conceptTierLabel || it.tierLabel || "개념티어 미측정").trim();
  const mode = normalizePartyMode(it.partyMode, "squad");
  const modeLabel = mode === "duo" ? "듀오(2인)" : "스쿼드(4인)";
  const fill = String(it.squadFill || (mode === "duo" ? "1/2" : "2/4")).trim();
  const roles = normalizeSquadRoles(it.needRoles || []).map(function (k) { return SQUAD_ROLE_LABELS[k]; });
  const rolePart = roles.length ? roles.join("·") : "전 포지션";
  const myBgti = isBgtiCode(o.myBgti) ? String(o.myBgti) : "CABR";
  const partnerBgti = isBgtiCode(it.bgtiCode || it.bgti) ? String(it.bgtiCode || it.bgti) : "FSIR";
  const pct = Number.isFinite(Number(o.compatPct)) ? Math.round(Number(o.compatPct)) : bgtiCompatibility(myBgti, partnerBgti);
  const timeText = String(it.playTime || it.time || "시간 협의").replace(/\s+/g, " ").trim().slice(0, 24);
  return [
    "[MRI 배그 " + srvLabel + " " + modeLabel + " 구인 " + fill + "]",
    "조건: " + tierLabel + " · " + micLabel + " · " + psLabel + " 지향 · 빈 자리(" + rolePart + ")",
    "궁합: " + myBgti + "×" + partnerBgti + " " + pct + "% · 시간: " + timeText,
    "디코 라운지: " + KKANBU_VOICE_INVITE_URL + " · 매칭: https://mriacademy.gg/pubg-app#kkanbu",
  ].join("\n");
}

// ── 14) Item #61 Phase 8: 4대 경쟁전 맵 1분 전술 포지션 훈련 보드 (12개 실전 상황 · 맵당 3개) ──
const TACTICAL_4MAP_CONFIG = Object.freeze({
  limitSec: 60,
  limitMs: 60000,
  maps: Object.freeze(["erangel", "miramar", "taego", "rondo"]),
  mapLabels: Object.freeze({
    all: "전체 12",
    erangel: "에란겔",
    miramar: "미라마",
    taego: "태이고",
    rondo: "론도",
    wrong: "오답 복습",
  }),
  perMap: 3,
  total: 12,
});

const TACTICAL_4MAP_SCENARIOS = Object.freeze([
  // ── 에란겔 3개 ──
  Object.freeze({
    id: "tm-erangel-1",
    mapKey: "erangel",
    mapLabel: "에란겔",
    phaseTag: "Phase 4 · 외곽 능선 vs 중앙 집",
    title: "밀타 북쪽 서클 — 중앙 2층집 선점 vs 북동 외곽 능선",
    situation: "4인 풀스쿼드 차량 2대 보유. 중앙 2층집은 비어 보이지만 남·서쪽 능선에서 시선이 겹치고, 북동 외곽 능선은 뒤가 자기장 벽입니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "북동 외곽 능선 턱을 먼저 잡고 등 뒤를 자기장으로 닫아 앞 각만 막는다" }),
      Object.freeze({ key: "B", label: "중앙 2층집 마당으로 바로 박아 4면 창문을 나눠 본다" }),
      Object.freeze({ key: "C", label: "차를 버리고 남쪽 풀숲에 엎드려 다음 서클을 기다린다" }),
    ]),
    correctIndex: 0,
    analogyTitle: "야구 외야 수비 비유",
    explain: "중앙 집은 사방에서 타구가 날아오는 자리라 창문 하나 열릴 때마다 양쪽에서 동시에 맞아요. 외곽 능선은 등 뒤가 담장이라 앞쪽 부채꼴만 막으면 훨씬 안정적으로 다음 원까지 갈 수 있어요.",
    takeaway: "뒤가 닫히는 외곽 고지대가 사방이 뚫린 중앙 집보다 손실이 적다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 182, cy: 112, r: 84 }),
      nextCircle: Object.freeze({ cx: 196, cy: 102, r: 46 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M204 42 Q256 64 268 118", label: "북동 능선" }),
        Object.freeze({ d: "M96 138 Q138 164 188 158", label: "남서 언덕" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 176, y: 98, w: 26, h: 20, kind: "center", label: "중앙 2층집" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 236, y: 76, r: 16, label: "외곽 고지대" }),
      ]),
      squad: Object.freeze({ x: 122, y: 74, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 130, y: 146, angle: -42, spread: 42, range: 64, label: "남서 스쿼드" }),
        Object.freeze({ x: 208, y: 152, angle: -118, spread: 40, range: 58, label: "남쪽 견제" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 122, y1: 74, cx: 184, cy: 48, x2: 232, y2: 74 }),
        Object.freeze({ optionKey: "B", x1: 122, y1: 74, cx: 152, cy: 88, x2: 184, y2: 104 }),
        Object.freeze({ optionKey: "C", x1: 122, y1: 74, cx: 114, cy: 114, x2: 146, y2: 132 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-erangel-2",
    mapKey: "erangel",
    mapLabel: "에란겔",
    phaseTag: "Phase 3 · 다리 검문 vs 외곽 우회",
    title: "소스노브카 섬 서클 — 서쪽 다리 돌파 vs 동쪽 해안 우회",
    situation: "서쪽 다리 중간에 차량 2대가 세워져 검문 기척이 보이고, 동쪽 해안에는 보트와 얕은 능선 상륙 지점이 열려 있습니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "연막 없이 차 2대로 다리 중앙을 고속 돌파한다" }),
      Object.freeze({ key: "B", label: "한 템포 빨리 동쪽 해안으로 돌아 시선이 덜한 외곽 절벽 아래로 상륙한다" }),
      Object.freeze({ key: "C", label: "다리 입구에서 적과 끝까지 장거리 대치를 이어간다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "고속도로 톨게이트 비유",
    explain: "이미 막힌 요금소에 정면으로 밀고 들어가면 통행료 대신 팀원 두 명을 먼저 잃어요. 교전 소리가 적은 외곽 우회로로 한 박자 먼저 넘어가야 후반에 싸울 인원이 그대로 남아요.",
    takeaway: "검문이 뻔한 병목은 정면 승부보다 조기 우회로 인원 보존이 우선이다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 128, r: 80 }),
      nextCircle: Object.freeze({ cx: 192, cy: 142, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M96 154 Q166 132 252 146", label: "섬 북안 능선" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 136, y: 112, w: 30, h: 14, kind: "center", label: "다리 검문" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 238, y: 138, r: 16, label: "동쪽 상륙 턱" }),
      ]),
      squad: Object.freeze({ x: 142, y: 52, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 148, y: 118, angle: -90, spread: 44, range: 62, label: "검문 스쿼드" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 142, y1: 52, cx: 144, cy: 86, x2: 148, y2: 138 }),
        Object.freeze({ optionKey: "B", x1: 142, y1: 52, cx: 224, cy: 66, x2: 236, y2: 134 }),
        Object.freeze({ optionKey: "C", x1: 142, y1: 52, cx: 118, cy: 74, x2: 124, y2: 96 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-erangel-3",
    mapKey: "erangel",
    mapLabel: "에란겔",
    phaseTag: "Phase 5 · 고지대 홀드 vs 창고 돌진",
    title: "포친키 남쪽 점서클 — 고지대 능선 유지 vs 아래 창고 밀기",
    situation: "우리 스쿼드가 다음 원 안쪽 고지대 능선을 이미 4명 온전히 잡았고, 아래 창고 팀은 자기장에 밀려 40초 뒤 반드시 나와야 합니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "고지대 각을 넓혀 창고 출구만 잠그고 상대 연막과 회복을 소모시킨다" }),
      Object.freeze({ key: "B", label: "차 2대로 창고 양문에 동시에 박아 킬을 먼저 챙긴다" }),
      Object.freeze({ key: "C", label: "1명이 혼자 내려가 창고 창문을 찔러 보고 나머지는 대기한다" }),
    ]),
    correctIndex: 0,
    analogyTitle: "축구 수비라인 비유",
    explain: "이미 유리한 수비라인을 짜고 있는데 공을 뺏겠다고 앞으로 뛰쳐나가면 빈 뒷공간이 그대로 열려요. 아래 팀이 자기장에 쫓겨 나올 수밖에 없을 땐 위에서 출구만 틀어막아도 승부가 기울어요.",
    takeaway: "상대가 먼저 움직여야 하는 점서클에서는 고지대 유지가 가장 안전하다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 184, cy: 110, r: 78 }),
      nextCircle: Object.freeze({ cx: 180, cy: 96, r: 42 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M124 72 Q180 48 238 74", label: "고지대 능선" }),
        Object.freeze({ d: "M138 88 Q180 70 224 88", label: "2단 턱" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 170, y: 142, w: 28, h: 18, kind: "center", label: "아래 창고" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 180, y: 74, r: 16, label: "점서클 고지대" }),
      ]),
      squad: Object.freeze({ x: 174, y: 76, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 184, y: 150, angle: -90, spread: 50, range: 52, label: "창고 수비" }),
        Object.freeze({ x: 242, y: 126, angle: -150, spread: 36, range: 56, label: "동쪽 제3팀" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 174, y1: 76, cx: 196, cy: 70, x2: 212, y2: 84 }),
        Object.freeze({ optionKey: "B", x1: 174, y1: 76, cx: 176, cy: 112, x2: 182, y2: 142 }),
        Object.freeze({ optionKey: "C", x1: 174, y1: 76, cx: 148, cy: 116, x2: 166, y2: 144 }),
      ]),
    }),
  }),

  // ── 미라마 3개 ──
  Object.freeze({
    id: "tm-miramar-1",
    mapKey: "miramar",
    mapLabel: "미라마",
    phaseTag: "Phase 4 · 딥 굴곡 능선 vs 평지 창고",
    title: "페카도 남동 사막 — 차 숨기는 굴곡 능선 vs 중앙 1층 창고",
    situation: "사막 중앙 1층 창고는 지붕만 있고 주변이 평지입니다. 서쪽 외곽에는 차량 2대를 통째로 숨길 수 있는 깊은 능선 주름이 보입니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "중앙 1층 창고 안에 차를 붙이고 창문 틈으로 버틴다" }),
      Object.freeze({ key: "B", label: "서쪽 딥 굴곡 능선에 차를 숨기고 위 턱에서 사막 평지를 내려다본다" }),
      Object.freeze({ key: "C", label: "차량을 능선 꼭대기에 세워 두고 도로변 바위에서 대기한다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "복싱 링 중앙 비유",
    explain: "벽 없는 링 한가운데에 서 있으면 양옆에서 펀치를 다 맞아요. 미라마는 집보다 깊은 능선 주름이 진짜 방패라서 차를 사각에 숨기고 고개만 빼는 자리가 훨씬 오래 버텨요.",
    takeaway: "미라마에서는 평지 창고보다 차량을 숨길 수 있는 딥 능선이 우선이다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 84 }),
      nextCircle: Object.freeze({ cx: 172, cy: 104, r: 46 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M108 62 Q132 108 112 154", label: "서쪽 딥 능선" }),
        Object.freeze({ d: "M124 72 Q146 110 126 146", label: "차량 사각" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 176, y: 102, w: 26, h: 18, kind: "center", label: "평지 창고" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 132, y: 102, r: 16, label: "딥 능선 턱" }),
      ]),
      squad: Object.freeze({ x: 96, y: 150, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 238, y: 84, angle: 162, spread: 42, range: 66, label: "북동 능선팀" }),
        Object.freeze({ x: 224, y: 146, angle: -145, spread: 38, range: 58, label: "남동 견제" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 96, y1: 150, cx: 146, cy: 134, x2: 184, y2: 112 }),
        Object.freeze({ optionKey: "B", x1: 96, y1: 150, cx: 114, cy: 128, x2: 132, y2: 104 }),
        Object.freeze({ optionKey: "C", x1: 96, y1: 150, cx: 148, cy: 156, x2: 192, y2: 142 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-miramar-2",
    mapKey: "miramar",
    mapLabel: "미라마",
    phaseTag: "Phase 5 · 스플릿 각 벌리기 vs 한 바위 뭉치기",
    title: "로스 레오네스 외곽 능선 — 2:2 각 벌리기 vs 정면 집중",
    situation: "북쪽 바위 뒤에 적 3명이 웅크려 우리 정면만 보고 있습니다. 우측 40m 옆에 작은 턱이 비어 있고 연막 3개가 남아 있습니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "포탑 2명이 정면 시선을 묶고 돌격 2명이 우측 턱으로 각을 벌려 가른다" }),
      Object.freeze({ key: "B", label: "4명이 같은 바위 뒤에 붙어 동시에 고개를 내밀어 맞딜한다" }),
      Object.freeze({ key: "C", label: "전원 뒤로 빠져 자기장이 줄어들 때까지 총을 아예 쏘지 않는다" }),
    ]),
    correctIndex: 0,
    analogyTitle: "농구 2대2 스크린 비유",
    explain: "한 코너에 네 명이 뭉쳐 있으면 상대 수비 한 명과 수류탄 한 개에 다 같이 묶여요. 포탑이 정면 시선을 잡아 주는 동안 옆 각을 열면 상대는 한쪽 등을 내줄 수밖에 없어요.",
    takeaway: "정면이 잠겼을 때는 2인 포탑 고정과 2인 측면 전개로 상대 시선을 가른다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 112, r: 80 }),
      nextCircle: Object.freeze({ cx: 184, cy: 98, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M108 134 Q180 118 252 132", label: "아군 능선" }),
        Object.freeze({ d: "M130 62 Q184 48 236 66", label: "적 바위 턱" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 170, y: 58, w: 22, h: 14, kind: "outer", label: "적 바위" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 236, y: 102, r: 15, label: "우측 턱" }),
      ]),
      squad: Object.freeze({ x: 162, y: 136, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 180, y: 66, angle: 95, spread: 44, range: 64, label: "북쪽 3명" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 162, y1: 136, cx: 210, cy: 132, x2: 234, y2: 104 }),
        Object.freeze({ optionKey: "B", x1: 162, y1: 136, cx: 168, cy: 108, x2: 176, y2: 80 }),
        Object.freeze({ optionKey: "C", x1: 162, y1: 136, cx: 146, cy: 158, x2: 134, y2: 172 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-miramar-3",
    mapKey: "miramar",
    mapLabel: "미라마",
    phaseTag: "Phase 6 · 차량 보존 진입 vs 도보 강행",
    title: "엘 포조 남쪽 역변 서클 — 차 살린 외곽 진입 vs 도보 직선 횡단",
    situation: "다음 원이 반대편 능선으로 크게 꺾였고 사이에는 200m 평지가 놓여 있습니다. 픽업트럭 2대는 체력이 넉넉합니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "차 소리가 시끄러우니 차를 버리고 연막 없이 걸어 들어간다" }),
      Object.freeze({ key: "B", label: "차 2대를 세로로 간격 두고 외곽 턱에 수평 주차해 엄폐벽을 만든다" }),
      Object.freeze({ key: "C", label: "차 1대에 4명이 모두 타서 원 정중앙 빈 들판에 멈춘다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "마라톤 페이스 배분 비유",
    explain: "신발을 벗어 던지고 맨발로 200m 모래밭을 뛰면 결승선 전에 다리가 풀려요. 사막 후반에 차량은 단순한 탈것이 아니라 움직이는 엄폐물이라 차 2대를 살려 외곽 턱에 붙여야 다음 교전이 열려요.",
    takeaway: "개활지 역변에서는 4인 합승이나 도보보다 차량 2대 분산 수평 주차가 안전하다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 82 }),
      nextCircle: Object.freeze({ cx: 214, cy: 100, r: 42 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M212 64 Q248 96 236 144", label: "동쪽 외곽 턱" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 196, y: 94, w: 22, h: 16, kind: "center", label: "중앙 빈집" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 234, y: 120, r: 15, label: "수평 주차 지점" }),
      ]),
      squad: Object.freeze({ x: 108, y: 118, label: "우리 차량 2대" }),
      enemies: Object.freeze([
        Object.freeze({ x: 198, y: 66, angle: 120, spread: 42, range: 64, label: "북쪽 고지대" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 108, y1: 118, cx: 150, cy: 108, x2: 182, y2: 104 }),
        Object.freeze({ optionKey: "B", x1: 108, y1: 118, cx: 172, cy: 146, x2: 230, y2: 122 }),
        Object.freeze({ optionKey: "C", x1: 108, y1: 118, cx: 160, cy: 106, x2: 204, y2: 102 }),
      ]),
    }),
  }),

  // ── 태이고 3개 ──
  Object.freeze({
    id: "tm-taego-1",
    mapKey: "taego",
    mapLabel: "태이고",
    phaseTag: "Phase 4 · 논두렁 선연막 브리지 vs 각개 돌진",
    title: "태이고 논두렁 개활지 — 3단 연막길 횡단 vs 분산 전력 질주",
    situation: "원 안쪽 농가 담장까지 70m 논두렁을 건너야 합니다. 북쪽 언덕에 DMR 2명이 시선을 두고 있고 우리 스쿼드는 연막 6개를 보유 중입니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "연막을 아끼고 1명씩 3초 간격으로 달려 북쪽 탄을 빼본다" }),
      Object.freeze({ key: "B", label: "사선 쪽에 연막 3단을 이어 깔고 3초 뒤 꽉 차면 4명 동시 횡단한다" }),
      Object.freeze({ key: "C", label: "논두렁 한가운데 엎드려 북쪽과 DMR 맞사격을 벌인다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "횡단보도 신호등 비유",
    explain: "신호도 안 켜고 한 명씩 도로에 뛰어들면 지나가는 차에 차례대로 걸려요. 연막 3개로 시야 차단막을 먼저 세우고 꽉 찬 순간에 스쿼드가 한 박자로 건너야 인원 손실이 멈춰요.",
    takeaway: "논두렁 개활지는 연막을 아끼는 순간 패배한다 — 3단 연막 전개 후 동시 횡단.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 112, r: 82 }),
      nextCircle: Object.freeze({ cx: 196, cy: 114, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M128 52 Q186 38 242 56", label: "북쪽 언덕" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 202, y: 108, w: 28, h: 20, kind: "center", label: "농가 담장" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 162, y: 120, r: 15, label: "3단 연막길" }),
      ]),
      squad: Object.freeze({ x: 114, y: 126, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 184, y: 50, angle: 96, spread: 48, range: 74, label: "북쪽 DMR 2명" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 114, y1: 126, cx: 156, cy: 102, x2: 200, y2: 112 }),
        Object.freeze({ optionKey: "B", x1: 114, y1: 126, cx: 158, cy: 134, x2: 202, y2: 120 }),
        Object.freeze({ optionKey: "C", x1: 114, y1: 126, cx: 146, cy: 104, x2: 162, y2: 96 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-taego-2",
    mapKey: "taego",
    mapLabel: "태이고",
    phaseTag: "Phase 5 · 궁궐 성곽 외곽 고지대 vs 성안 저지대",
    title: "궁궐 서쪽 서클 — 성곽 외곽 높은 턱 vs 성안 마당 건물",
    situation: "성곽 안쪽 건물에 한 팀이 들어갔고 다음 원은 성곽 서쪽 경계에 걸쳐 있습니다. 성곽 밖 서쪽 능선 턱은 아직 비어 있습니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "성곽 밖 서쪽 고지대 턱을 선점해 성문 출구를 위에서 내려다본다" }),
      Object.freeze({ key: "B", label: "성문을 통해 마당으로 들어가 건물 1층과 근접 난전을 건다" }),
      Object.freeze({ key: "C", label: "성벽 바로 밑 사각에 4명이 붙어 수류탄만 계속 던진다" }),
    ]),
    correctIndex: 0,
    analogyTitle: "배구 블로킹 비유",
    explain: "네트보다 낮게 뛰면 상대 스파이크를 올려다보기만 하게 돼요. 성곽 밖 높은 턱을 먼저 잡으면 성안 팀이 다음 원으로 나오는 좁은 출구만 골라 막을 수 있어요.",
    takeaway: "성곽이나 담장 안쪽 난전보다 출구를 내려다보는 외곽 고지대가 유리하다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 80 }),
      nextCircle: Object.freeze({ cx: 158, cy: 108, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M108 72 Q128 110 112 150", label: "성곽 외곽 턱" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 186, y: 94, w: 34, h: 28, kind: "center", label: "성안 건물" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 128, y: 108, r: 16, label: "서쪽 고지대" }),
      ]),
      squad: Object.freeze({ x: 138, y: 160, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 196, y: 108, angle: 180, spread: 42, range: 54, label: "성안 스쿼드" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 138, y1: 160, cx: 122, cy: 136, x2: 128, y2: 110 }),
        Object.freeze({ optionKey: "B", x1: 138, y1: 160, cx: 168, cy: 136, x2: 186, y2: 116 }),
        Object.freeze({ optionKey: "C", x1: 138, y1: 160, cx: 162, cy: 146, x2: 174, y2: 124 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-taego-3",
    mapKey: "taego",
    mapLabel: "태이고",
    phaseTag: "Phase 5 · 셀프 AED 유지 vs 무리한 2인 소생",
    title: "교전 중 1선 기절(셀프 AED 보유) — 앞각 잠금 vs 동시 소생",
    situation: "1선 팀원이 바위 뒤에서 기절했지만 셀프 AED를 들고 있습니다. 상대 3명이 기절 로그를 보고 정면으로 밀어붙이는 중입니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "나머지 2명이 같이 바위로 붙어 소생 속도를 올려 보려 한다" }),
      Object.freeze({ key: "B", label: "기절 바위에 연막만 던져 자가 부활을 맡기고 남은 3명이 정면 푸시를 막는다" }),
      Object.freeze({ key: "C", label: "기절 팀원을 포기하고 전원 반대편 개활지로 뛴다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "릴레이 바통 터치 비유",
    explain: "앞 주자가 스스로 일어설 수 있는데 뒷 주자 두 명까지 멈춰 서면 상대에게 추월 길을 그대로 내줘요. 연막 한 개로 시야만 가려 주고 남은 세 명이 총구를 유지해야 밀어붙이는 상대를 받아칠 수 있어요.",
    takeaway: "셀프 AED가 있으면 연막 지원 뒤 화력 유지가 소생 합류보다 먼저다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 78 }),
      nextCircle: Object.freeze({ cx: 180, cy: 110, r: 46 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M122 128 Q180 112 240 130", label: "아군 방어선" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 166, y: 108, w: 22, h: 14, kind: "outer", label: "AED 바위" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 214, y: 126, r: 15, label: "교차 사격각" }),
      ]),
      squad: Object.freeze({ x: 148, y: 136, label: "우리 3명" }),
      enemies: Object.freeze([
        Object.freeze({ x: 186, y: 66, angle: 96, spread: 48, range: 64, label: "푸시 3명" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 148, y1: 136, cx: 158, cy: 124, x2: 172, y2: 116 }),
        Object.freeze({ optionKey: "B", x1: 148, y1: 136, cx: 182, cy: 138, x2: 212, y2: 126 }),
        Object.freeze({ optionKey: "C", x1: 148, y1: 136, cx: 120, cy: 156, x2: 104, y2: 168 }),
      ]),
    }),
  }),

  // ── 론도 3개 ──
  Object.freeze({
    id: "tm-rondo-1",
    mapKey: "rondo",
    mapLabel: "론도",
    phaseTag: "Phase 4 · 고층 시선 차단 외곽 우회 vs 중앙 대로",
    title: "자데나 시티 외곽 — 건물 벽면 외곽 우회 vs 넓은 중앙 대로",
    situation: "북쪽 고층 빌딩 상층부에서 중앙 대로 전체를 내려다보고 있습니다. 서쪽 저층 상가 벽면을 따라가면 고층 시야가 끊기는 길목이 있습니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "서쪽 저층 상가 벽면에 바짝 붙어 고층 시야를 끊으며 외곽으로 돌아 진입한다" }),
      Object.freeze({ key: "B", label: "대로 한가운데서 고층 창문을 향해 4명이 동시에 맞저격을 건다" }),
      Object.freeze({ key: "C", label: "연막 1개만 치고 중앙 횡단보도를 직선으로 달린다" }),
    ]),
    correctIndex: 0,
    analogyTitle: "골목길 운전 비유",
    explain: "큰 사거리 한가운데서 신호 대기하면 사방 건물 위에서 내려다보는 시선에 그대로 노출돼요. 낮은 건물 벽면을 지붕 삼아 외곽 골목으로 붙어야 고층 장점을 지우고 다음 원에 닿아요.",
    takeaway: "론도 도심전은 고층 시야가 닿지 않는 건물 벽면 사각 동선이 핵심이다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 112, r: 82 }),
      nextCircle: Object.freeze({ cx: 168, cy: 102, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M118 68 L118 148", label: "서쪽 상가 벽" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 178, y: 54, w: 32, h: 20, kind: "center", label: "고층 빌딩" }),
        Object.freeze({ x: 120, y: 88, w: 22, h: 36, kind: "outer", label: "저층 상가" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 134, y: 78, r: 14, label: "시야 사각" }),
      ]),
      squad: Object.freeze({ x: 158, y: 156, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 194, y: 66, angle: 96, spread: 54, range: 78, label: "고층 저격" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 158, y1: 156, cx: 118, cy: 126, x2: 134, y2: 78 }),
        Object.freeze({ optionKey: "B", x1: 158, y1: 156, cx: 174, cy: 124, x2: 188, y2: 96 }),
        Object.freeze({ optionKey: "C", x1: 158, y1: 156, cx: 196, cy: 132, x2: 214, y2: 106 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-rondo-2",
    mapKey: "rondo",
    mapLabel: "론도",
    phaseTag: "Phase 5 · 킬로그 역산 서드파티 타이밍",
    title: "네오엑스 공장 지대 — 교전 직후 빈 벽면 돌파 vs 선진입",
    situation: "북쪽 공장 마당에서 두 스쿼드가 교전 중이며 킬로그에 기절 2줄이 떴습니다. 우리 차량 2대는 남쪽 사각에 대기 중입니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "총소리가 끝나고 두 팀이 다 회복할 때까지 1분 넘게 기다린다" }),
      Object.freeze({ key: "B", label: "기절이 뜬 직후 교전 소리에 맞춰 차 2대로 빈 외벽에 붙여 자리를 뺏는다" }),
      Object.freeze({ key: "C", label: "교전 한가운데 마당 정중앙으로 차를 몰아 양팀 사이에 멈춘다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "유도 되치기 비유",
    explain: "두 선수가 팽팽하게 버틸 때 한가운데로 뛰어들면 양쪽 힘을 다 받아요. 킬로그로 한쪽 중심이 무너진 바로 그 5초에 빈 외벽에 붙어야 가장 적은 힘으로 거점을 넘겨받을 수 있어요.",
    takeaway: "서드파티는 기절 로그가 뜬 직후, 한가운데가 아니라 빈 외벽으로 붙는다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 80 }),
      nextCircle: Object.freeze({ cx: 186, cy: 96, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M126 154 Q182 142 238 152", label: "남쪽 사각" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 164, y: 74, w: 38, h: 24, kind: "center", label: "네오엑스 공장" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 216, y: 88, r: 15, label: "빈 동쪽 외벽" }),
      ]),
      squad: Object.freeze({ x: 184, y: 152, label: "우리 차량 2대" }),
      enemies: Object.freeze([
        Object.freeze({ x: 162, y: 84, angle: 10, spread: 42, range: 48, label: "교전 팀 A" }),
        Object.freeze({ x: 196, y: 76, angle: 170, spread: 42, range: 48, label: "교전 팀 B" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 184, y1: 152, cx: 166, cy: 162, x2: 150, y2: 162 }),
        Object.freeze({ optionKey: "B", x1: 184, y1: 152, cx: 222, cy: 126, x2: 216, y2: 90 }),
        Object.freeze({ optionKey: "C", x1: 184, y1: 152, cx: 182, cy: 120, x2: 180, y2: 88 }),
      ]),
    }),
  }),
  Object.freeze({
    id: "tm-rondo-3",
    mapKey: "rondo",
    mapLabel: "론도",
    phaseTag: "Phase 6 · 외곽 수로 턱 vs 중앙 정자 거점",
    title: "론도 남쪽 평지 — 외곽 수로 턱 점령 vs 중앙 개방 정자",
    situation: "다음 원 중앙에는 사방이 뚫린 작은 정자가 있고, 북서 외곽에는 머리와 하체를 함께 가릴 수 있는 수로 턱이 길게 뻗어 있습니다.",
    options: Object.freeze([
      Object.freeze({ key: "A", label: "중앙 정자 기둥 뒤에 4명이 모여 원 정가운데를 지킨다" }),
      Object.freeze({ key: "B", label: "북서 수로 턱을 길게 차지해 사선을 넓히고 중앙 팀을 가둔다" }),
      Object.freeze({ key: "C", label: "수로 밖 평지 나무 한 그루씩 나눠 서서 버틴다" }),
    ]),
    correctIndex: 1,
    analogyTitle: "테니스 베이스라인 비유",
    explain: "코트 한가운데 어정쩡하게 서 있으면 발밑으로 공이 쏟아져 대응이 안 돼요. 수로 턱처럼 하체를 숨기고 좌우로 움직일 수 있는 외곽 지형을 잡아야 후반 교전에서 숨 쉴 틈이 생겨요.",
    takeaway: "사방이 뚫린 중앙 정자보다 좌우 이동이 가능한 외곽 수로 턱이 유리하다.",
    board: Object.freeze({
      outerCircle: Object.freeze({ cx: 180, cy: 110, r: 78 }),
      nextCircle: Object.freeze({ cx: 176, cy: 106, r: 44 }),
      ridges: Object.freeze([
        Object.freeze({ d: "M124 78 Q154 60 198 66", label: "북서 수로 턱" }),
      ]),
      compounds: Object.freeze([
        Object.freeze({ x: 170, y: 100, w: 20, h: 18, kind: "center", label: "개방 정자" }),
      ]),
      highGrounds: Object.freeze([
        Object.freeze({ x: 150, y: 74, r: 16, label: "수로 턱 라인" }),
      ]),
      squad: Object.freeze({ x: 112, y: 116, label: "우리 스쿼드" }),
      enemies: Object.freeze([
        Object.freeze({ x: 226, y: 126, angle: -152, spread: 42, range: 62, label: "남동 스쿼드" }),
        Object.freeze({ x: 194, y: 148, angle: -102, spread: 38, range: 54, label: "남쪽 팀" }),
      ]),
      routes: Object.freeze([
        Object.freeze({ optionKey: "A", x1: 112, y1: 116, cx: 146, cy: 112, x2: 178, y2: 108 }),
        Object.freeze({ optionKey: "B", x1: 112, y1: 116, cx: 126, cy: 90, x2: 150, y2: 74 }),
        Object.freeze({ optionKey: "C", x1: 112, y1: 116, cx: 132, cy: 138, x2: 154, y2: 146 }),
      ]),
    }),
  }),
]);

function filterTactical4MapScenarios(filterKey, wrongQueue) {
  const key = String(filterKey || "all").toLowerCase();
  if (key === "wrong") {
    const set = {};
    (Array.isArray(wrongQueue) ? wrongQueue : []).forEach(function (id) { set[String(id)] = true; });
    return TACTICAL_4MAP_SCENARIOS.filter(function (s) { return Boolean(set[s.id]); });
  }
  if (TACTICAL_4MAP_CONFIG.maps.indexOf(key) >= 0) {
    return TACTICAL_4MAP_SCENARIOS.filter(function (s) { return s.mapKey === key; });
  }
  return TACTICAL_4MAP_SCENARIOS.slice();
}

function gradeTactical4MapAnswer(input) {
  const inp = input && typeof input === "object" ? input : {};
  const sc = TACTICAL_4MAP_SCENARIOS.find(function (s) { return s.id === inp.scenarioId; }) || TACTICAL_4MAP_SCENARIOS[0];
  const idx = Math.trunc(Number(inp.choiceIndex));
  const validIdx = idx >= 0 && idx < sc.options.length ? idx : -1;
  const rawElapsed = Number(inp.elapsedMs);
  const elapsedMs = Number.isFinite(rawElapsed) && rawElapsed >= 0 ? Math.min(180000, Math.round(rawElapsed)) : 18000;
  const timedOut = elapsedMs > TACTICAL_4MAP_CONFIG.limitMs;
  const isCorrect = !timedOut && validIdx === sc.correctIndex;
  const speedBonus = isCorrect ? Math.max(0, Math.min(20, Math.round(((TACTICAL_4MAP_CONFIG.limitMs - elapsedMs) / TACTICAL_4MAP_CONFIG.limitMs) * 20))) : 0;
  const score = isCorrect ? Math.min(100, 80 + speedBonus) : (timedOut ? 0 : 30);
  return {
    ok: true,
    scenarioId: sc.id,
    mapKey: sc.mapKey,
    mapLabel: sc.mapLabel,
    isCorrect: isCorrect,
    timedOut: timedOut,
    selectedIndex: validIdx,
    selectedKey: validIdx >= 0 ? sc.options[validIdx].key : "-",
    correctIndex: sc.correctIndex,
    correctKey: sc.options[sc.correctIndex].key,
    correctLabel: sc.options[sc.correctIndex].label,
    elapsedMs: elapsedMs,
    elapsedSec: Math.round(elapsedMs / 100) / 10,
    score: score,
    analogyTitle: sc.analogyTitle,
    explain: sc.explain,
    takeaway: sc.takeaway,
  };
}

function normalizeTactical4MapState(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const validIds = {};
  TACTICAL_4MAP_SCENARIOS.forEach(function (s) { validIds[s.id] = true; });
  const cleanIds = function (arr) {
    const out = [];
    const seen = {};
    (Array.isArray(arr) ? arr : []).forEach(function (id) {
      const k = String(id || "");
      if (validIds[k] && !seen[k]) { seen[k] = true; out.push(k); }
    });
    return out;
  };
  const totalRuns = Math.max(0, Math.trunc(Number(r.totalRuns) || 0));
  const correctRuns = Math.max(0, Math.min(totalRuns, Math.trunc(Number(r.correctRuns) || 0)));
  const lastScore = Math.max(0, Math.min(100, Math.trunc(Number(r.lastScore) || 0)));
  const bestScore = Math.max(0, Math.min(100, Math.trunc(Number(r.bestScore) || 0)));
  return {
    solvedIds: cleanIds(r.solvedIds),
    correctIds: cleanIds(r.correctIds),
    wrongQueue: cleanIds(r.wrongQueue),
    totalRuns: totalRuns,
    correctRuns: correctRuns,
    lastScore: lastScore,
    bestScore: bestScore,
    accuracyPct: totalRuns > 0 ? Math.round((correctRuns / totalRuns) * 100) : 0,
  };
}

function recordTactical4MapAttempt(prevState, result) {
  const st = normalizeTactical4MapState(prevState);
  if (!result || !result.scenarioId) return st;
  const id = String(result.scenarioId);
  const solved = st.solvedIds.indexOf(id) >= 0 ? st.solvedIds.slice() : st.solvedIds.concat([id]);
  let correct = st.correctIds.slice();
  let wrong = st.wrongQueue.slice();
  if (result.isCorrect) {
    if (correct.indexOf(id) < 0) correct.push(id);
    wrong = wrong.filter(function (x) { return x !== id; });
  } else {
    if (wrong.indexOf(id) < 0) wrong.push(id);
  }
  const totalRuns = st.totalRuns + 1;
  const correctRuns = st.correctRuns + (result.isCorrect ? 1 : 0);
  const score = Math.max(0, Math.min(100, Math.trunc(Number(result.score) || 0)));
  return {
    solvedIds: solved,
    correctIds: correct,
    wrongQueue: wrong,
    totalRuns: totalRuns,
    correctRuns: correctRuns,
    lastScore: score,
    bestScore: Math.max(st.bestScore, score),
    accuracyPct: Math.round((correctRuns / totalRuns) * 100),
  };
}

function toggleTactical4MapBookmark(prevState, scenarioId) {
  const st = normalizeTactical4MapState(prevState);
  const valid = TACTICAL_4MAP_SCENARIOS.some(function (s) { return s.id === scenarioId; });
  if (!valid) return { state: st, saved: false };
  const exists = st.wrongQueue.indexOf(scenarioId) >= 0;
  const nextQueue = exists
    ? st.wrongQueue.filter(function (id) { return id !== scenarioId; })
    : [scenarioId].concat(st.wrongQueue);
  return {
    state: Object.assign({}, st, { wrongQueue: nextQueue }),
    saved: !exists,
  };
}

// ── 15) Item #61 Phase 8: 스쿼드 챌린지 (URL 해시/코드 1클릭 공유 · 서버 DB 쓰기 0) ──
const SQUAD_CHALLENGE_CONFIG = Object.freeze({
  version: 1,
  codePrefix: "MRI8-",
  questionCount: 5,
  maxInputLen: 512,
  shareOrigin: "https://mriacademy.gg",
  sharePath: "/pubg-app",
});

function utf8ToBase64Url(str) {
  const text = String(str == null ? "" : str);
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < text.length) {
      const lo = text.charCodeAt(++i);
      cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
    }
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
    else if (cp < 0x10000) bytes.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    else bytes.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(n >>> 18) & 63];
    out += alphabet[(n >>> 12) & 63];
    if (has1) out += alphabet[(n >>> 6) & 63];
    if (has2) out += alphabet[n & 63];
  }
  return out;
}

function base64UrlToUtf8(b64) {
  const s = String(b64 || "");
  if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) return null;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = [];
  for (let i = 0; i < s.length; i += 4) {
    const c0 = alphabet.indexOf(s[i]);
    const c1 = alphabet.indexOf(s[i + 1]);
    const has2 = i + 2 < s.length;
    const has3 = i + 3 < s.length;
    const c2 = has2 ? alphabet.indexOf(s[i + 2]) : 0;
    const c3 = has3 ? alphabet.indexOf(s[i + 3]) : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null;
    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes.push((n >>> 16) & 255);
    if (has2) bytes.push((n >>> 8) & 255);
    if (has3) bytes.push(n & 255);
  }
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xE0) === 0xC0) {
      if (i >= bytes.length) return null;
      const b1 = bytes[i++];
      if ((b1 & 0xC0) !== 0x80) return null;
      out += String.fromCharCode(((b0 & 0x1F) << 6) | (b1 & 0x3F));
    } else if ((b0 & 0xF0) === 0xE0) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      if ((b1 & 0xC0) !== 0x80 || (b2 & 0xC0) !== 0x80) return null;
      out += String.fromCharCode(((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F));
    } else if ((b0 & 0xF8) === 0xF0) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if ((b1 & 0xC0) !== 0x80 || (b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80) return null;
      const cp = (((b0 & 0x07) << 18) | ((b1 & 0x3F) << 12) | ((b2 & 0x3F) << 6) | (b3 & 0x3F)) - 0x10000;
      if (cp < 0 || cp > 0xFFFFF) return null;
      out += String.fromCharCode(0xD800 | (cp >> 10), 0xDC00 | (cp & 0x3FF));
    } else {
      return null;
    }
  }
  return out;
}

function sanitizeChallengeNickname(raw) {
  const cleaned = String(raw == null ? "" : raw)
    .replace(/[\u0000-\u001F\u007F-\u009F<>'"`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(cleaned).slice(0, 16).join("");
  return chars.length >= 1 ? chars : "스쿼드 도전자";
}

function challengeQuestionPool() {
  const out = [];
  TACTICAL_4MAP_SCENARIOS.forEach(function (sc) {
    out.push({
      id: sc.id,
      kind: "tactical4map",
      mapKey: sc.mapKey,
      mapLabel: sc.mapLabel,
      title: sc.title,
      prompt: sc.situation,
      choices: sc.options.map(function (o) { return o.key + ". " + o.label; }),
      correctIndex: sc.correctIndex,
      explain: sc.explain,
      analogyTitle: sc.analogyTitle,
      board: sc.board,
    });
  });
  BRIEFING_QUESTIONS.forEach(function (q) {
    out.push({
      id: q.id,
      kind: "briefing",
      mapKey: q.mapKey,
      mapLabel: q.mapTag,
      title: q.mapTag,
      prompt: q.prompt,
      choices: q.choices.slice(0, 3).length >= 3 && q.correctIndex < 3 ? q.choices.slice(0, 3) : q.choices.slice(),
      correctIndex: q.correctIndex,
      explain: q.explain,
      analogyTitle: "실전 브리핑 원칙",
      board: null,
    });
  });
  return out;
}

function challengeQuestionById(id) {
  const list = challengeQuestionPool();
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return null;
}

function pickSquadChallengeQuestions(seedInput) {
  const seedStr = String(seedInput || kstDateKey()).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "mri-p8";
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const nextInt = function (mod) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return mod > 0 ? (h % mod) : 0;
  };
  const chosen = [];
  // 4대 맵(에란겔·미라마·태이고·론도) 각 1문항 + 1분 실전 브리핑 1문항 = 5문항
  TACTICAL_4MAP_CONFIG.maps.forEach(function (mapKey) {
    const mapPool = TACTICAL_4MAP_SCENARIOS.filter(function (s) { return s.mapKey === mapKey; });
    if (mapPool.length) chosen.push(mapPool[nextInt(mapPool.length)].id);
  });
  const bq = BRIEFING_QUESTIONS[nextInt(BRIEFING_QUESTIONS.length)];
  if (bq) chosen.push(bq.id);
  return chosen.map(challengeQuestionById).filter(Boolean);
}

function encodeSquadChallenge(input) {
  const inp = input && typeof input === "object" ? input : {};
  const nickname = sanitizeChallengeNickname(inp.nickname);
  const score = Math.max(0, Math.min(SQUAD_CHALLENGE_CONFIG.questionCount, Math.trunc(Number(inp.score) || 0)));
  const points = Math.max(0, Math.min(100, Math.trunc(Number(inp.points != null ? inp.points : Math.round((score / SQUAD_CHALLENGE_CONFIG.questionCount) * 100)) || 0)));
  const elapsedSec = Math.max(1, Math.min(300, Math.trunc(Number(inp.elapsedSec) || 60)));
  const rawIds = Array.isArray(inp.questionIds) ? inp.questionIds : pickSquadChallengeQuestions(inp.seed).map(function (q) { return q.id; });
  const ids = [];
  const seen = {};
  for (let i = 0; i < rawIds.length && ids.length < SQUAD_CHALLENGE_CONFIG.questionCount; i++) {
    const id = String(rawIds[i] || "");
    if (!seen[id] && challengeQuestionById(id)) {
      seen[id] = true;
      ids.push(id);
    }
  }
  if (ids.length < SQUAD_CHALLENGE_CONFIG.questionCount) {
    const fill = pickSquadChallengeQuestions(inp.seed || "default");
    for (let i = 0; i < fill.length && ids.length < SQUAD_CHALLENGE_CONFIG.questionCount; i++) {
      if (!seen[fill[i].id]) {
        seen[fill[i].id] = true;
        ids.push(fill[i].id);
      }
    }
  }
  const payload = {
    v: SQUAD_CHALLENGE_CONFIG.version,
    n: nickname,
    s: score,
    p: points,
    t: elapsedSec,
    q: ids,
  };
  const token = utf8ToBase64Url(JSON.stringify(payload));
  const code = SQUAD_CHALLENGE_CONFIG.codePrefix + token;
  return {
    ok: true,
    code: code,
    token: token,
    hash: "#challenge=" + token,
    shareUrl: SQUAD_CHALLENGE_CONFIG.shareOrigin + SQUAD_CHALLENGE_CONFIG.sharePath + "#challenge=" + token,
    payload: {
      version: payload.v,
      nickname: payload.n,
      score: payload.s,
      points: payload.p,
      elapsedSec: payload.t,
      questionIds: payload.q,
    },
  };
}

function decodeSquadChallenge(rawInput) {
  if (typeof rawInput !== "string") return { ok: false, error: "invalid_type" };
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > SQUAD_CHALLENGE_CONFIG.maxInputLen) {
    return { ok: false, error: "invalid_length" };
  }
  let token = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { ok: false, error: "invalid_url" };
      const h = parsed.hash.replace(/^#/, "");
      if (!h.startsWith("challenge=")) return { ok: false, error: "missing_challenge_hash" };
      token = h.slice("challenge=".length);
    } catch {
      return { ok: false, error: "invalid_url" };
    }
  } else if (trimmed.startsWith("#challenge=")) {
    token = trimmed.slice("#challenge=".length);
  } else if (trimmed.startsWith("challenge=")) {
    token = trimmed.slice("challenge=".length);
  } else if (trimmed.startsWith(SQUAD_CHALLENGE_CONFIG.codePrefix)) {
    token = trimmed.slice(SQUAD_CHALLENGE_CONFIG.codePrefix.length);
  }
  token = token.trim();
  if (!token || !/^[A-Za-z0-9_-]{12,420}$/.test(token)) {
    return { ok: false, error: "invalid_token_charset" };
  }
  const decodedStr = base64UrlToUtf8(token);
  if (!decodedStr) return { ok: false, error: "invalid_base64url" };
  let obj;
  try {
    obj = JSON.parse(decodedStr);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, error: "invalid_object" };
  if (obj.v !== SQUAD_CHALLENGE_CONFIG.version) return { ok: false, error: "unsupported_version" };
  if (!Array.isArray(obj.q) || obj.q.length !== SQUAD_CHALLENGE_CONFIG.questionCount) {
    return { ok: false, error: "invalid_question_count" };
  }
  const seen = {};
  const questions = [];
  for (let i = 0; i < obj.q.length; i++) {
    const id = String(obj.q[i] || "");
    if (seen[id]) return { ok: false, error: "duplicate_question" };
    const q = challengeQuestionById(id);
    if (!q) return { ok: false, error: "unknown_question" };
    seen[id] = true;
    questions.push(q);
  }
  const score = Math.trunc(Number(obj.s));
  const points = Math.trunc(Number(obj.p));
  const elapsedSec = Math.trunc(Number(obj.t));
  if (!Number.isFinite(score) || score < 0 || score > SQUAD_CHALLENGE_CONFIG.questionCount) {
    return { ok: false, error: "invalid_score" };
  }
  if (!Number.isFinite(points) || points < 0 || points > 100) {
    return { ok: false, error: "invalid_points" };
  }
  if (!Number.isFinite(elapsedSec) || elapsedSec < 1 || elapsedSec > 300) {
    return { ok: false, error: "invalid_time" };
  }
  const nickname = sanitizeChallengeNickname(obj.n);
  return {
    ok: true,
    code: SQUAD_CHALLENGE_CONFIG.codePrefix + token,
    token: token,
    challenger: {
      version: obj.v,
      nickname: nickname,
      score: score,
      points: points,
      elapsedSec: elapsedSec,
      questionIds: obj.q.slice(),
    },
    questions: questions,
  };
}

function buildSquadChallengeShareUrl(input) {
  const encoded = encodeSquadChallenge(input);
  return encoded.shareUrl;
}

function compareSquadChallenge(challenger, myResult) {
  const ch = challenger && typeof challenger === "object" ? challenger : { nickname: "도전자", score: 0, points: 0, elapsedSec: 60 };
  const my = myResult && typeof myResult === "object" ? myResult : { score: 0, points: 0, elapsedSec: 60 };
  const chScore = Math.max(0, Math.min(SQUAD_CHALLENGE_CONFIG.questionCount, Math.trunc(Number(ch.score) || 0)));
  const myScore = Math.max(0, Math.min(SQUAD_CHALLENGE_CONFIG.questionCount, Math.trunc(Number(my.score) || 0)));
  const chPts = Math.max(0, Math.min(100, Math.trunc(Number(ch.points) || 0)));
  const myPts = Math.max(0, Math.min(100, Math.trunc(Number(my.points) || 0)));
  const chSec = Math.max(1, Math.min(300, Math.trunc(Number(ch.elapsedSec) || 60)));
  const mySec = Math.max(1, Math.min(300, Math.trunc(Number(my.elapsedSec) || 60)));
  let outcome = "draw";
  if (myScore > chScore) outcome = "win";
  else if (myScore < chScore) outcome = "lose";
  else if (myPts > chPts) outcome = "win";
  else if (myPts < chPts) outcome = "lose";
  else if (mySec < chSec) outcome = "win";
  else if (mySec > chSec) outcome = "lose";
  const name = sanitizeChallengeNickname(ch.nickname);
  const headline = outcome === "win"
    ? (name + "님 기록을 넘겼어요")
    : outcome === "draw"
      ? (name + "님과 동점이에요")
      : (name + "님 기록에 조금 모자랐어요");
  const summary = "나 " + myScore + "/5 (" + myPts + "점 · " + mySec + "초) vs " + name + " " + chScore + "/5 (" + chPts + "점 · " + chSec + "초)";
  return {
    outcome: outcome,
    headline: headline,
    summary: summary,
    challengerNickname: name,
    challengerScore: chScore,
    myScore: myScore,
    scoreDiff: myScore - chScore,
    challengerPoints: chPts,
    myPoints: myPts,
    challengerTimeSec: chSec,
    myTimeSec: mySec,
  };
}

// ── 16) Item #61 Phase 8: 내 배그 세팅·감도 기록장 (localStorage + JSON 내보내기/불러오기) ──
const SETTINGS_DIARY_SCHEMA = "mri-pubg-settings-diary-v1";
const SETTINGS_DIARY_MAX_JSON_BYTES = 65536;
const SETTINGS_DIARY_MAX_HISTORY = 40;

const SETTINGS_DIARY_DEFAULTS = Object.freeze({
  dpi: 800,
  general: 35,
  vertical: 1.2,
  ads: 35,
  x1: 35,
  x2: 35,
  x3: 35,
  x4: 35,
  x6: 35,
  x8: 35,
  mouse: "",
  pad: "",
  monitor: "",
  resolutionFov: "1920x1080 · FOV 95",
});

const SETTINGS_DIARY_FIELD_LABELS = Object.freeze({
  dpi: "마우스 DPI",
  general: "일반 감도",
  vertical: "수직 감도 배율",
  ads: "ADS 조준 감도",
  x1: "1배율 감도",
  x2: "2배율 감도",
  x3: "3배율 감도",
  x4: "4배율 감도",
  x6: "6배율 감도",
  x8: "8배율 감도",
  mouse: "마우스",
  pad: "마우스 패드",
  monitor: "모니터",
  resolutionFov: "해상도 · FOV",
});

function formatKstDateTime(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  const ms = Number.isFinite(d.getTime()) ? d.getTime() : Date.now();
  const kst = new Date(ms + 9 * 3600 * 1000);
  const pad2 = function (n) { return String(n).padStart(2, "0"); };
  return kst.getUTCFullYear() + "-" + pad2(kst.getUTCMonth() + 1) + "-" + pad2(kst.getUTCDate())
    + " " + pad2(kst.getUTCHours()) + ":" + pad2(kst.getUTCMinutes()) + " KST";
}

function cleanDiaryText(raw, maxLen) {
  return String(raw == null ? "" : raw)
    .replace(/->/g, "→")
    .replace(/[\u0000-\u001F\u007F-\u009F<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen || 40);
}

function clampDiaryInt(raw, min, max, fallback) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampDiaryVert(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0.5, Math.min(2.0, n)) * 100) / 100;
}

function normalizeSettingsDiaryProfile(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    dpi: clampDiaryInt(r.dpi, 100, 6400, SETTINGS_DIARY_DEFAULTS.dpi),
    general: clampDiaryInt(r.general, 1, 100, SETTINGS_DIARY_DEFAULTS.general),
    vertical: clampDiaryVert(r.vertical, SETTINGS_DIARY_DEFAULTS.vertical),
    ads: clampDiaryInt(r.ads, 1, 100, SETTINGS_DIARY_DEFAULTS.ads),
    x1: clampDiaryInt(r.x1, 1, 100, SETTINGS_DIARY_DEFAULTS.x1),
    x2: clampDiaryInt(r.x2, 1, 100, SETTINGS_DIARY_DEFAULTS.x2),
    x3: clampDiaryInt(r.x3, 1, 100, SETTINGS_DIARY_DEFAULTS.x3),
    x4: clampDiaryInt(r.x4, 1, 100, SETTINGS_DIARY_DEFAULTS.x4),
    x6: clampDiaryInt(r.x6, 1, 100, SETTINGS_DIARY_DEFAULTS.x6),
    x8: clampDiaryInt(r.x8, 1, 100, SETTINGS_DIARY_DEFAULTS.x8),
    mouse: cleanDiaryText(r.mouse, 40),
    pad: cleanDiaryText(r.pad, 40),
    monitor: cleanDiaryText(r.monitor, 40),
    resolutionFov: cleanDiaryText(r.resolutionFov != null ? r.resolutionFov : SETTINGS_DIARY_DEFAULTS.resolutionFov, 40),
  };
}

function computeSettingsDiff(prevProfile, nextProfile) {
  const prev = normalizeSettingsDiaryProfile(prevProfile);
  const next = normalizeSettingsDiaryProfile(nextProfile);
  const diffs = [];
  const keys = Object.keys(SETTINGS_DIARY_FIELD_LABELS);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (prev[k] !== next[k]) {
      const label = SETTINGS_DIARY_FIELD_LABELS[k];
      if (k === "vertical") {
        diffs.push(label + " " + prev[k].toFixed(2) + " → " + next[k].toFixed(2));
      } else if (typeof next[k] === "number") {
        diffs.push(label + " " + prev[k] + " → " + next[k]);
      } else {
        const before = prev[k] || "미입력";
        const after = next[k] || "미입력";
        diffs.push(label + " " + before + " → " + after);
      }
    }
  }
  return diffs;
}

function normalizeSettingsDiaryHistory(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < SETTINGS_DIARY_MAX_HISTORY; i++) {
    const it = rawList[i];
    if (!it || typeof it !== "object") continue;
    const changes = Array.isArray(it.changes)
      ? it.changes.slice(0, 14).map(function (c) { return cleanDiaryText(c, 80); }).filter(Boolean)
      : [];
    const note = cleanDiaryText(it.note, 80);
    if (!changes.length && !note) continue;
    out.push({
      id: typeof it.id === "string" && /^[a-z0-9_-]{3,40}$/i.test(it.id) ? it.id : ("sd-" + (i + 1)),
      atKst: cleanDiaryText(it.atKst, 28) || formatKstDateTime(),
      changes: changes,
      note: note,
    });
  }
  return out;
}

function normalizeSettingsDiaryState(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  return {
    schema: SETTINGS_DIARY_SCHEMA,
    current: normalizeSettingsDiaryProfile(r.current),
    history: normalizeSettingsDiaryHistory(r.history),
  };
}

function saveSettingsDiarySnapshot(prevState, nextInput, note, nowDate) {
  const prev = normalizeSettingsDiaryState(prevState);
  const nextProfile = normalizeSettingsDiaryProfile(nextInput);
  const cleanNote = cleanDiaryText(note, 80);
  const diffs = prev.history.length === 0 && JSON.stringify(prev.current) === JSON.stringify(SETTINGS_DIARY_DEFAULTS)
    ? computeSettingsDiff(prev.current, nextProfile)
    : computeSettingsDiff(prev.current, nextProfile);
  const effectiveChanges = diffs.length ? diffs : ["초기 세팅 저장 (DPI " + nextProfile.dpi + " · 일반 " + nextProfile.general + " · 수직 " + nextProfile.vertical.toFixed(2) + ")"];
  const entry = {
    id: "sd-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1000),
    atKst: formatKstDateTime(nowDate),
    changes: effectiveChanges,
    note: cleanNote,
  };
  return {
    state: {
      schema: SETTINGS_DIARY_SCHEMA,
      current: nextProfile,
      history: [entry].concat(prev.history).slice(0, SETTINGS_DIARY_MAX_HISTORY),
    },
    entry: entry,
    diffCount: diffs.length,
  };
}

function exportSettingsDiaryJson(state, nowDate) {
  const clean = normalizeSettingsDiaryState(state);
  return JSON.stringify({
    schema: SETTINGS_DIARY_SCHEMA,
    exportedAtKst: formatKstDateTime(nowDate),
    current: clean.current,
    history: clean.history,
  }, null, 2);
}

function importSettingsDiaryJson(rawText) {
  if (typeof rawText !== "string") return { ok: false, error: "invalid_type" };
  const text = rawText.trim();
  if (!text || text.length > SETTINGS_DIARY_MAX_JSON_BYTES) {
    return { ok: false, error: "invalid_size" };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "malformed_json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "invalid_root" };
  }
  if (parsed.schema !== SETTINGS_DIARY_SCHEMA) {
    return { ok: false, error: "unsupported_schema" };
  }
  if (!parsed.current || typeof parsed.current !== "object" || Array.isArray(parsed.current)) {
    return { ok: false, error: "missing_current_profile" };
  }
  const normalized = normalizeSettingsDiaryState(parsed);
  return {
    ok: true,
    state: normalized,
    historyCount: normalized.history.length,
  };
}

// ── 17) Item #61 Phase 9-0: 실사 현장 사진 + 공식 HD 위성 지형 매니페스트 정본 ──
const TACTICAL_MEDIA_VIEW_MODES = Object.freeze(["real_photo", "real_map"]);

const TACTICAL_MEDIA_MANIFEST_FALLBACK = Object.freeze({
  version: 2,
  defaultView: "real_photo",
  scenarios: Object.freeze({
    "tm-erangel-1": Object.freeze({
      mapKey: "erangel",
      landmark: "에란겔 무HUD 리플 — 차량 + 2층집·능선 수목선 현장",
      view_note: "에란겔 무HUD 리플 — 차량 + 2층집·능선 수목선 현장",
      real_photo: "/assets/pubg-app/tactical/view_01.webp",
      real_map: "/assets/pubg-app/tactical/map_01.webp",
      photoAlt: "에란겔 실제 현장 시점 — 차량과 2층집 능선 수목선",
      mapAlt: "에란겔 밀타 북쪽 실제 HD 위성 지형",
    }),
    "tm-erangel-2": Object.freeze({
      mapKey: "erangel",
      landmark: "에란겔 무HUD 리플 — 차량 외곽 능선 우회 돌파 뷰",
      view_note: "에란겔 무HUD 리플 — 차량 외곽 능선 우회 돌파 뷰",
      real_photo: "/assets/pubg-app/tactical/view_02.webp",
      real_map: "/assets/pubg-app/tactical/map_02.webp",
      photoAlt: "에란겔 실제 현장 시점 — 차량 외곽 능선 우회 돌파",
      mapAlt: "에란겔 소스노브카 섬 실제 HD 위성 지형",
    }),
    "tm-erangel-3": Object.freeze({
      mapKey: "erangel",
      landmark: "에란겔 포친키 남쪽(포능) 실제 무HUD 항공 프리캠 — 고지대→창고",
      view_note: "에란겔 포친키 남쪽(포능) 실제 무HUD 항공 프리캠 — 고지대→창고",
      real_photo: "/assets/pubg-app/tactical/view_03.webp",
      real_map: "/assets/pubg-app/tactical/map_03.webp",
      photoAlt: "에란겔 포친키 남쪽 실제 무HUD 항공 프리캠",
      mapAlt: "에란겔 포친키 남쪽 실제 HD 위성 지형",
    }),
    "tm-miramar-1": Object.freeze({
      mapKey: "miramar",
      landmark: "미라마 실전 — 사막 굴곡 능선 뒤 차량 은폐 & 개활지 시야",
      view_note: "미라마 실전 — 사막 굴곡 능선 뒤 차량 은폐 & 개활지 시야",
      real_photo: "/assets/pubg-app/tactical/view_04.webp",
      real_map: "/assets/pubg-app/tactical/map_04.webp",
      photoAlt: "미라마 페카도 남동 사막 굴곡 능선 실제 인게임 시점",
      mapAlt: "미라마 페카도 남동 사막 실제 HD 위성 지형",
    }),
    "tm-miramar-2": Object.freeze({
      mapKey: "miramar",
      landmark: "미라마 리플 라인전 — 바위 능선 연막 전개 & 2:2 각 벌리기",
      view_note: "미라마 리플 라인전 — 바위 능선 연막 전개 & 2:2 각 벌리기",
      real_photo: "/assets/pubg-app/tactical/view_05.webp",
      real_map: "/assets/pubg-app/tactical/map_05.webp",
      photoAlt: "미라마 로스 레오네스 외곽 바위 능선 연막 교전 시점",
      mapAlt: "미라마 로스 레오네스 외곽 실제 HD 위성 지형",
    }),
    "tm-miramar-3": Object.freeze({
      mapKey: "miramar",
      landmark: "미라마 실전 — 픽업트럭 살린 사막 능선·평지 외곽 진입",
      view_note: "미라마 실전 — 픽업트럭 살린 사막 능선·평지 외곽 진입",
      real_photo: "/assets/pubg-app/tactical/view_06.webp",
      real_map: "/assets/pubg-app/tactical/map_06.webp",
      photoAlt: "미라마 엘 포조 남쪽 픽업트럭 외곽 진입 시점",
      mapAlt: "미라마 엘 포조 남쪽 실제 HD 위성 지형",
    }),
    "tm-taego-1": Object.freeze({
      mapKey: "taego",
      landmark: "태이고 무HUD 항공 프리캠 — 개활지·도로·북쪽 언덕·농가",
      view_note: "태이고 무HUD 항공 프리캠 — 개활지·도로·북쪽 언덕·농가",
      real_photo: "/assets/pubg-app/tactical/view_07.webp",
      real_map: "/assets/pubg-app/tactical/map_07.webp",
      photoAlt: "태이고 논두렁 개활지 무HUD 항공 프리캠",
      mapAlt: "태이고 논두렁 개활지 실제 HD 위성 지형",
    }),
    "tm-taego-2": Object.freeze({
      mapKey: "taego",
      landmark: "태이고 리플 — 외곽 바위 턱에서 담장·마당 건물 내려다보는 각",
      view_note: "태이고 리플 — 외곽 바위 턱에서 담장·마당 건물 내려다보는 각",
      real_photo: "/assets/pubg-app/tactical/view_08.webp",
      real_map: "/assets/pubg-app/tactical/map_08.webp",
      photoAlt: "태이고 궁궐 외곽 바위 턱 시점",
      mapAlt: "태이고 궁궐 서쪽 실제 HD 위성 지형",
    }),
    "tm-taego-3": Object.freeze({
      mapKey: "taego",
      landmark: "태이고 리플 — 능선 바위 엄폐·전면 푸시 교전 현장",
      view_note: "태이고 리플 — 능선 바위 엄폐·전면 푸시 교전 현장",
      real_photo: "/assets/pubg-app/tactical/view_09.webp",
      real_map: "/assets/pubg-app/tactical/map_09.webp",
      photoAlt: "태이고 능선 바위 엄폐 교전 실제 시점",
      mapAlt: "태이고 능선 바위 교전지 실제 HD 위성 지형",
    }),
    "tm-rondo-1": Object.freeze({
      mapKey: "rondo",
      landmark: "론도 리플 — 외곽 도로·저층 상가 벽면 우회 시야",
      view_note: "론도 리플 — 외곽 도로·저층 상가 벽면 우회 시야",
      real_photo: "/assets/pubg-app/tactical/view_10.webp",
      real_map: "/assets/pubg-app/tactical/map_10.webp",
      photoAlt: "론도 자데나 시티 외곽 도로·상가 벽면 시야",
      mapAlt: "론도 자데나 시티 외곽 실제 HD 위성 지형",
    }),
    "tm-rondo-2": Object.freeze({
      mapKey: "rondo",
      landmark: "론도 리플 — 전면 연막·폭파 교전 직후 사각 차량 대기 현장",
      view_note: "론도 리플 — 전면 연막·폭파 교전 직후 사각 차량 대기 현장",
      real_photo: "/assets/pubg-app/tactical/view_11.webp",
      real_map: "/assets/pubg-app/tactical/map_11.webp",
      photoAlt: "론도 네오엑스 공장 교전 직후 사각 대기 시점",
      mapAlt: "론도 네오엑스 공장 실제 HD 위성 지형",
    }),
    "tm-rondo-3": Object.freeze({
      mapKey: "rondo",
      landmark: "론도 리플 — 남쪽 평지 개활지 & 외곽 턱 엄폐 시점",
      view_note: "론도 리플 — 남쪽 평지 개활지 & 외곽 턱 엄폐 시점",
      real_photo: "/assets/pubg-app/tactical/view_12.webp",
      real_map: "/assets/pubg-app/tactical/map_12.webp",
      photoAlt: "론도 남쪽 평지 개활지 외곽 턱 시점",
      mapAlt: "론도 남쪽 평지 실제 HD 위성 지형",
    }),
  }),
});

const SAFE_LOCAL_MEDIA_PATH_RE = /^\/(?:assets\/pubg-app\/(?:tactical|maps|photos)|pubg-app-scenes)\/[a-z0-9_-]{1,64}\.(?:webp|png|jpg)$/;

function isSafeLocalMediaPath(rawPath) {
  return typeof rawPath === "string" && SAFE_LOCAL_MEDIA_PATH_RE.test(rawPath.trim());
}

function resolveTacticalScenarioMedia(scenarioId, runtimeManifest) {
  const id = String(scenarioId || "tm-erangel-1");
  const fb = TACTICAL_MEDIA_MANIFEST_FALLBACK.scenarios[id] || TACTICAL_MEDIA_MANIFEST_FALLBACK.scenarios["tm-erangel-1"];
  const rtScenarios = runtimeManifest && runtimeManifest.scenarios && typeof runtimeManifest.scenarios === "object"
    ? runtimeManifest.scenarios
    : null;
  const rt = rtScenarios && rtScenarios[id] && typeof rtScenarios[id] === "object" ? rtScenarios[id] : null;
  const photo = rt && isSafeLocalMediaPath(rt.real_photo) ? rt.real_photo.trim() : fb.real_photo;
  const map = rt && isSafeLocalMediaPath(rt.real_map) ? rt.real_map.trim() : fb.real_map;
  const note = cleanDiaryText((rt && (rt.view_note || rt.landmark)) || fb.view_note || fb.landmark, 64) || fb.landmark;
  return {
    id: id,
    mapKey: (rt && rt.mapKey) || fb.mapKey,
    landmark: note,
    view_note: note,
    real_photo: photo,
    real_map: map,
    photoAlt: cleanDiaryText((rt && rt.photoAlt) || fb.photoAlt, 80) || fb.photoAlt,
    mapAlt: cleanDiaryText((rt && rt.mapAlt) || fb.mapAlt, 80) || fb.mapAlt,
  };
}

// ── 18) Item #61 Phase 9-1: 실전 전장 사운드·방향/거리 판단 훈련 (순수 WebAudio API · 외부 음원 0건) ──
const SOUND_DRILL_CONFIG = Object.freeze({
  total: 8,
  categories: Object.freeze(["footstep", "gunshot"]),
  directions: Object.freeze(["left", "front", "right"]),
  distances: Object.freeze(["close", "mid", "far"]),
});

const SOUND_DRILL_SCENARIOS = Object.freeze([
  Object.freeze({
    id: "snd-01",
    category: "footstep",
    categoryLabel: "발소리",
    title: "실내 나무 바닥 근접 발소리",
    cueHint: "또렷하고 높은 톤의 4연속 발자국 · 왼쪽 치우침",
    direction: "left",
    distance: "close",
    synth: Object.freeze({ pan: -0.84, lowpassHz: 3200, gain: 0.92, pulseCount: 4, intervalMs: 250, burstType: "footstep_wood" }),
    visualWave: Object.freeze({ leftPct: 92, centerPct: 24, rightPct: 14, intensityPct: 90, cueTag: "왼쪽 10m 이내 근접 발소리" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "왼쪽 바로 옆 10m 실내 진입 발소리 — 왼벽 문각 먼저 잡기" }),
      Object.freeze({ key: "B", label: "오른쪽 30m 바깥 풀숲 이동 소리 — 창문 밖 정찰하기" }),
      Object.freeze({ key: "C", label: "정면 멀리 지나가는 발소리 — 천천히 파밍 이어가기" }),
    ]),
    correctIndex: 0,
    explain: "고음이 또렷하게 살아 있고 왼쪽 귀에 강하게 꽂히면 벽 너머 바로 옆까지 붙었다는 뜻이에요. 이때 창문 밖을 보면 문 열리는 소리에 바로 눕기 때문에 왼벽 문틀에 에임을 먼저 대고 받아쳐야 해요.",
    tip: "고음이 선명한 근접 발소리는 문 열기 전 조준선 선점이 먼저예요.",
  }),
  Object.freeze({
    id: "snd-02",
    category: "footstep",
    categoryLabel: "발소리",
    title: "오른쪽 바깥 담장 중거리 이동음",
    cueHint: "중저음이 살짝 둥글어진 4연속 발자국 · 오른쪽 치우침",
    direction: "right",
    distance: "mid",
    synth: Object.freeze({ pan: 0.78, lowpassHz: 1450, gain: 0.50, pulseCount: 4, intervalMs: 290, burstType: "footstep_grass" }),
    visualWave: Object.freeze({ leftPct: 16, centerPct: 28, rightPct: 72, intensityPct: 54, cueTag: "오른쪽 25m 중거리 이동 발소리" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "바로 등 뒤 5m 계단 돌파 — 즉시 뒤돌아 샷건 대기" }),
      Object.freeze({ key: "B", label: "오른쪽 25m 담장 바깥 우회 발소리 — 우측 창문 각과 콜 공유" }),
      Object.freeze({ key: "C", label: "왼쪽 원거리 총소리 잔향 — 왼쪽으로 고개 돌리기" }),
    ]),
    correctIndex: 1,
    explain: "날카로운 높은 음이 줄고 둥글게 울리면 바로 옆이 아니라 20~30m 바깥에서 돌아 들어오는 중이에요. 무작정 문 앞에서 기다리지 말고 오른쪽 외곽 각을 확인하면서 팀원에게 우측 우회 콜을 던져 주세요.",
    tip: "고음이 빠진 둥근 발소리는 20~30m 우회 이동 신호예요.",
  }),
  Object.freeze({
    id: "snd-03",
    category: "footstep",
    categoryLabel: "발소리",
    title: "정면 계단 아래 근접 발소리",
    cueHint: "양쪽 귀 균형 잡힌 5연속 빠른 발소리 · 강한 울림",
    direction: "front",
    distance: "close",
    synth: Object.freeze({ pan: 0.0, lowpassHz: 2700, gain: 0.88, pulseCount: 5, intervalMs: 215, burstType: "footstep_stairs" }),
    visualWave: Object.freeze({ leftPct: 68, centerPct: 94, rightPct: 68, intensityPct: 88, cueTag: "정면 8m 계단 빠른 진입" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "정면 8m 계단 바로 아래 빠른 진입 — 계단 꺾임각 프리파이어 준비" }),
      Object.freeze({ key: "B", label: "오른쪽 150m 원거리 이동음 — 회복 아이템 천천히 감기" }),
      Object.freeze({ key: "C", label: "왼쪽 뒤편 외곽 통과음 — 등 뒤 창문으로 뛰어내리기" }),
    ]),
    correctIndex: 0,
    explain: "양쪽 귀 크기가 똑같고 발걸음 간격이 짧아지면 정면 계단으로 바로 뛰어올라오는 상황이에요. 이 타이밍에 회복을 감으면 그대로 당하니 꺾이는 모서리에 조준선을 맞추고 먼저 쏴야 이겨요.",
    tip: "양귀 균형에 빠른 발걸음은 정면 러시 — 힐 멈추고 모서리 조준.",
  }),
  Object.freeze({
    id: "snd-04",
    category: "gunshot",
    categoryLabel: "총소리",
    title: "오른쪽 근접 AR 5발 연사",
    cueHint: "날카로운 타격음과 탄피 찢는 소리 · 오른쪽 강한 볼륨",
    direction: "right",
    distance: "close",
    synth: Object.freeze({ pan: 0.86, lowpassHz: 4800, gain: 0.94, pulseCount: 5, intervalMs: 110, burstType: "gunshot_ar" }),
    visualWave: Object.freeze({ leftPct: 18, centerPct: 36, rightPct: 96, intensityPct: 95, cueTag: "오른쪽 35m 근접 AR 연사" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "왼쪽 200m 저격 견제 — 왼쪽 바위 뒤로 숨기" }),
      Object.freeze({ key: "B", label: "정면 멀리 다른 팀 싸움 — 신경 끄고 직진하기" }),
      Object.freeze({ key: "C", label: "오른쪽 35m 근접 AR 연사 — 즉시 오른쪽 엄폐 후 팀원 합류 콜" }),
    ]),
    correctIndex: 2,
    explain: "고음이 찢어지듯 붙고 연사 간격이 또렷하면 바로 옆 능선이나 담장 너머에서 쏜 거예요. 총구 방향을 찾겠다고 서서 두리번거리지 말고 오른쪽을 가리는 엄폐물부터 붙은 뒤 고개를 빼야 살아요.",
    tip: "날카로운 근접 연사는 탐색보다 해당 방향 엄폐가 1순위예요.",
  }),
  Object.freeze({
    id: "snd-05",
    category: "gunshot",
    categoryLabel: "총소리",
    title: "왼쪽 원거리 SR 단발 저격",
    cueHint: "낮고 먹먹한 단발 울림과 긴 잔향 · 왼쪽 중간 볼륨",
    direction: "left",
    distance: "far",
    synth: Object.freeze({ pan: -0.76, lowpassHz: 1120, gain: 0.46, pulseCount: 1, intervalMs: 420, burstType: "gunshot_sr" }),
    visualWave: Object.freeze({ leftPct: 64, centerPct: 24, rightPct: 14, intensityPct: 48, cueTag: "왼쪽 180m 원거리 저격 단발" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "왼쪽 180m 원거리 저격 단발 — 정지 피킹 금지하고 각 바꿔 이동" }),
      Object.freeze({ key: "B", label: "바로 앞 10m 샷건 교전 — 근접 수류탄 바로 까기" }),
      Object.freeze({ key: "C", label: "오른쪽 20m 발소리 — 오른쪽 문 닫고 대기하기" }),
    ]),
    correctIndex: 0,
    explain: "높은 찢어짐 없이 낮고 묵직하게 한 번 울리고 꼬리가 길게 빠지면 먼 능선에서 노리는 저격 단발이에요. 같은 자리에서 멈춰 서서 찾으면 두 번째 탄에 머리를 맞으니 왼편 능선 시선을 끊으며 움직이세요.",
    tip: "묵직하고 긴 잔향의 단발은 원거리 저격 — 제자리 탐색 금지.",
  }),
  Object.freeze({
    id: "snd-06",
    category: "gunshot",
    categoryLabel: "총소리",
    title: "정면 중거리 DMR 2연발 견제",
    cueHint: "단단한 중역대 2연발 · 양쪽 귀 균일한 정면 포지션",
    direction: "front",
    distance: "mid",
    synth: Object.freeze({ pan: 0.04, lowpassHz: 2150, gain: 0.68, pulseCount: 2, intervalMs: 220, burstType: "gunshot_dmr" }),
    visualWave: Object.freeze({ leftPct: 58, centerPct: 82, rightPct: 60, intensityPct: 70, cueTag: "정면 90m 중거리 DMR 2점사" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "왼쪽 뒤편 근접 돌파 — 뒤돌아 연막 없이 뛰기" }),
      Object.freeze({ key: "B", label: "정면 90m 중거리 DMR 2점사 — 정면 능선 엄폐 후 좌우 스플릿" }),
      Object.freeze({ key: "C", label: "오른쪽 250m 원거리 교전 — 정면 개활지로 바로 달리기" }),
    ]),
    correctIndex: 1,
    explain: "양쪽 볼륨이 같고 단단한 중역대가 두 번 끊어지면 정면 80~110m 능선에서 DMR로 각을 잡고 있다는 신호예요. 정면으로 직진하면 연속으로 깎이니 바위나 능선 턱에 숨고 옆 각으로 넓혀야 해요.",
    tip: "정면 중거리 DMR 견제는 직선 돌파 대신 측면 각 벌리기가 해답이에요.",
  }),
  Object.freeze({
    id: "snd-07",
    category: "footstep",
    categoryLabel: "발소리",
    title: "왼쪽 외벽 빠른 러시 발소리",
    cueHint: "짧은 간격 6연속 강한 발자국 · 왼쪽 바짝 붙은 패닝",
    direction: "left",
    distance: "close",
    synth: Object.freeze({ pan: -0.88, lowpassHz: 3500, gain: 0.94, pulseCount: 6, intervalMs: 185, burstType: "footstep_rush" }),
    visualWave: Object.freeze({ leftPct: 95, centerPct: 26, rightPct: 12, intensityPct: 92, cueTag: "왼쪽 12m 빠른 러시 접근" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "오른쪽 멀리 차량 통과 — 신경 끄고 앞만 보기" }),
      Object.freeze({ key: "B", label: "정면 150m 원거리 교전 — 4배율 스코프 켠 채 대기" }),
      Object.freeze({ key: "C", label: "왼쪽 12m 빠른 러시 접근 — 배율 끄고 왼쪽 진입각에 연사 대비" }),
    ]),
    correctIndex: 2,
    explain: "한쪽 귀에 바짝 붙은 빠른 템포의 발소리는 전력 질주로 들이박는 타이밍이에요. 높은 배율을 켠 채로 돌리면 화면이 느려 먼저 눕기 때문에 즉시 1배율로 바꾸고 왼편 코너에 조준선을 대세요.",
    tip: "빠른 템포의 근접 발소리가 들리면 즉시 1배율 전환 후 코너 선점.",
  }),
  Object.freeze({
    id: "snd-08",
    category: "gunshot",
    categoryLabel: "총소리",
    title: "오른쪽 원거리 능선 교전 점사",
    cueHint: "먹먹한 3발 점사와 멀리 퍼지는 메아리 · 오른쪽 편향",
    direction: "right",
    distance: "far",
    synth: Object.freeze({ pan: 0.72, lowpassHz: 1250, gain: 0.44, pulseCount: 3, intervalMs: 145, burstType: "gunshot_far" }),
    visualWave: Object.freeze({ leftPct: 14, centerPct: 26, rightPct: 62, intensityPct: 45, cueTag: "오른쪽 160m 원거리 능선 교전" }),
    choices: Object.freeze([
      Object.freeze({ key: "A", label: "오른쪽 160m 원거리 교전 — 킬로그 확인하며 서드파티·우회 동선 계산" }),
      Object.freeze({ key: "B", label: "바로 앞 5m 문 앞 교전 — 즉시 섬광탄 발밑에 던지기" }),
      Object.freeze({ key: "C", label: "왼쪽 15m 실내 발소리 — 왼쪽 계단으로 뛰어 내려가기" }),
    ]),
    correctIndex: 0,
    explain: "소리가 멀고 둥글게 퍼지면 우리를 노리는 게 아니라 오른쪽 원거리에서 다른 두 팀이 싸우는 중이에요. 킬로그에 기절이 뜨는지 체크하면서 차량이나 외곽 자리 선점 기회로 활용하는 게 좋아요.",
    tip: "원거리 교전음은 위협보다 킬로그 확인과 자리 선점 기회로 읽어요.",
  }),
]);

function gradeSoundDrillAnswer(input) {
  const inp = input && typeof input === "object" ? input : {};
  const sc = SOUND_DRILL_SCENARIOS.find(function (s) { return s.id === inp.scenarioId; }) || SOUND_DRILL_SCENARIOS[0];
  const idx = Math.trunc(Number(inp.choiceIndex));
  const validIdx = idx >= 0 && idx < sc.choices.length ? idx : -1;
  const isCorrect = validIdx === sc.correctIndex;
  const score = isCorrect ? 100 : 35;
  return {
    ok: true,
    scenarioId: sc.id,
    category: sc.category,
    categoryLabel: sc.categoryLabel,
    direction: sc.direction,
    distance: sc.distance,
    isCorrect: isCorrect,
    selectedIndex: validIdx,
    selectedKey: validIdx >= 0 ? sc.choices[validIdx].key : "-",
    correctIndex: sc.correctIndex,
    correctKey: sc.choices[sc.correctIndex].key,
    correctLabel: sc.choices[sc.correctIndex].label,
    score: score,
    explain: sc.explain,
    tip: sc.tip,
  };
}

function normalizeSoundDrillState(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const validIds = {};
  SOUND_DRILL_SCENARIOS.forEach(function (s) { validIds[s.id] = true; });
  const cleanIds = function (arr) {
    const out = [];
    const seen = {};
    (Array.isArray(arr) ? arr : []).forEach(function (id) {
      const k = String(id || "");
      if (validIds[k] && !seen[k]) { seen[k] = true; out.push(k); }
    });
    return out;
  };
  const totalRuns = Math.max(0, Math.trunc(Number(r.totalRuns) || 0));
  const correctRuns = Math.max(0, Math.min(totalRuns, Math.trunc(Number(r.correctRuns) || 0)));
  return {
    solvedIds: cleanIds(r.solvedIds),
    correctIds: cleanIds(r.correctIds),
    totalRuns: totalRuns,
    correctRuns: correctRuns,
    accuracyPct: totalRuns > 0 ? Math.round((correctRuns / totalRuns) * 100) : 0,
  };
}

function recordSoundDrillAttempt(prevState, result) {
  const st = normalizeSoundDrillState(prevState);
  if (!result || !result.scenarioId) return st;
  const id = String(result.scenarioId);
  const solved = st.solvedIds.indexOf(id) >= 0 ? st.solvedIds.slice() : st.solvedIds.concat([id]);
  const correct = result.isCorrect && st.correctIds.indexOf(id) < 0 ? st.correctIds.concat([id]) : st.correctIds.slice();
  const totalRuns = st.totalRuns + 1;
  const correctRuns = st.correctRuns + (result.isCorrect ? 1 : 0);
  return {
    solvedIds: solved,
    correctIds: correct,
    totalRuns: totalRuns,
    correctRuns: correctRuns,
    accuracyPct: Math.round((correctRuns / totalRuns) * 100),
  };
}

// ── 19) Item #61 Phase 9-2: 주간 성장 리포트 & 3분 루틴 출석 트래커 (localStorage 전용 · DB 쓰기 0) ──
const WEEKLY_DAY_LABELS = Object.freeze(["월", "화", "수", "목", "금", "토", "일"]);

const WEEKLY_GOAL_PRESETS = Object.freeze([
  Object.freeze({ id: "steady_5_85", label: "주 5일 출석 · 평균 85점", targetDays: 5, targetScore: 85 }),
  Object.freeze({ id: "starter_3_75", label: "주 3일 출석 · 평균 75점", targetDays: 3, targetScore: 75 }),
  Object.freeze({ id: "ranked_7_90", label: "주 7일 출석 · 평균 90점", targetDays: 7, targetScore: 90 }),
]);

const WEEKLY_REPORT_DEFAULTS = Object.freeze({
  targetDays: 5,
  targetScore: 85,
});

function getKstWeekDates(nowDate) {
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate || Date.now());
  const ms = Number.isFinite(d.getTime()) ? d.getTime() : Date.now();
  const kst = new Date(ms + 9 * 3600 * 1000);
  const pad2 = function (n) { return String(n).padStart(2, "0"); };
  const fmt = function (dt) {
    return dt.getUTCFullYear() + "-" + pad2(dt.getUTCMonth() + 1) + "-" + pad2(dt.getUTCDate());
  };
  const todayKey = fmt(kst);
  const dow = kst.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMon = dow === 0 ? -6 : 1 - dow;
  const monMs = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() + offsetToMon);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monMs + i * 86400 * 1000);
    const key = fmt(cur);
    days.push({
      dateKey: key,
      shortDate: pad2(cur.getUTCMonth() + 1) + "/" + pad2(cur.getUTCDate()),
      dayLabel: WEEKLY_DAY_LABELS[i],
      isToday: key === todayKey,
      isFuture: key > todayKey,
    });
  }
  return {
    todayKey: todayKey,
    weekStartKey: days[0].dateKey,
    weekEndKey: days[6].dateKey,
    weekRangeLabel: days[0].shortDate + " ~ " + days[6].shortDate,
    days: days,
  };
}

function normalizeWeeklyReportState(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const rawGoal = r.goal && typeof r.goal === "object" ? r.goal : {};
  const targetDays = clampDiaryInt(rawGoal.targetDays, 1, 7, WEEKLY_REPORT_DEFAULTS.targetDays);
  const targetScore = clampDiaryInt(rawGoal.targetScore, 50, 100, WEEKLY_REPORT_DEFAULTS.targetScore);
  const stamps = {};
  if (r.stamps && typeof r.stamps === "object" && !Array.isArray(r.stamps)) {
    const keys = Object.keys(r.stamps).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort().slice(-28);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const item = r.stamps[k];
      if (!item || typeof item !== "object" || !item.checked) continue;
      const allowedSources = ["manual", "briefing", "tactical", "sound"];
      const sources = Array.isArray(item.sources)
        ? item.sources.filter(function (s) { return allowedSources.indexOf(s) >= 0; }).slice(0, 6)
        : ["manual"];
      stamps[k] = {
        checked: true,
        sources: sources.length ? sources : ["manual"],
        atKst: cleanDiaryText(item.atKst, 28) || (k + " 12:00 KST"),
      };
    }
  }
  return {
    goal: { targetDays: targetDays, targetScore: targetScore },
    stamps: stamps,
  };
}

function markWeeklyAttendance(prevState, opts) {
  const st = normalizeWeeklyReportState(prevState);
  const o = opts && typeof opts === "object" ? opts : {};
  const week = getKstWeekDates(o.nowDate);
  const dateKey = typeof o.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.dateKey) ? o.dateKey : week.todayKey;
  const allowedSources = ["manual", "briefing", "tactical", "sound"];
  const source = allowedSources.indexOf(o.source) >= 0 ? o.source : "manual";
  const prevEntry = st.stamps[dateKey];
  const nextSources = prevEntry && Array.isArray(prevEntry.sources) ? prevEntry.sources.slice() : [];
  if (nextSources.indexOf(source) < 0) nextSources.push(source);
  const nextStamps = Object.assign({}, st.stamps);
  nextStamps[dateKey] = {
    checked: true,
    sources: nextSources,
    atKst: formatKstDateTime(o.nowDate),
  };
  return {
    state: normalizeWeeklyReportState({ goal: st.goal, stamps: nextStamps }),
    newlyStamped: !prevEntry,
    dateKey: dateKey,
    source: source,
  };
}

function updateWeeklyGoal(prevState, goalInput) {
  const st = normalizeWeeklyReportState(prevState);
  const g = goalInput && typeof goalInput === "object" ? goalInput : {};
  return normalizeWeeklyReportState({
    goal: {
      targetDays: clampDiaryInt(g.targetDays, 1, 7, st.goal.targetDays),
      targetScore: clampDiaryInt(g.targetScore, 50, 100, st.goal.targetScore),
    },
    stamps: st.stamps,
  });
}

function summarizeWeeklyReport(state, scores, nowDate) {
  const st = normalizeWeeklyReportState(state);
  const sc = scores && typeof scores === "object" ? scores : {};
  const week = getKstWeekDates(nowDate);
  const briefingScore = Math.max(0, Math.min(100, Math.round(Number(sc.briefingPct) || 0)));
  const tacticalScore = Math.max(0, Math.min(100, Math.round(Number(sc.tacticalPct) || 0)));
  const soundScore = Math.max(0, Math.min(100, Math.round(Number(sc.soundPct) || 0)));
  const activeScores = [briefingScore, tacticalScore, soundScore].filter(function (v) { return v > 0; });
  const overallAvg = activeScores.length
    ? Math.round(activeScores.reduce(function (a, b) { return a + b; }, 0) / activeScores.length)
    : 0;

  let attendedDays = 0;
  const days = week.days.map(function (d) {
    const entry = st.stamps[d.dateKey];
    const stamped = Boolean(entry && entry.checked);
    if (stamped) attendedDays += 1;
    return {
      dateKey: d.dateKey,
      shortDate: d.shortDate,
      dayLabel: d.dayLabel,
      isToday: d.isToday,
      isFuture: d.isFuture,
      stamped: stamped,
      sources: stamped ? entry.sources.slice() : [],
    };
  });

  const targetDays = st.goal.targetDays;
  const targetScore = st.goal.targetScore;
  const attendancePct = Math.min(100, Math.round((attendedDays / targetDays) * 100));
  const scorePct = Math.min(100, Math.round((overallAvg / targetScore) * 100));
  const goalCompletionPct = Math.round(attendancePct * 0.6 + scorePct * 0.4);
  const todayStamped = Boolean(st.stamps[week.todayKey] && st.stamps[week.todayKey].checked);
  const goalMet = attendedDays >= targetDays && overallAvg >= targetScore;
  const goalText = "주 " + targetDays + "일 출석 · 평균 " + targetScore + "점";

  return {
    todayKey: week.todayKey,
    weekStartKey: week.weekStartKey,
    weekRangeLabel: week.weekRangeLabel,
    days: days,
    attendedDays: attendedDays,
    targetDays: targetDays,
    attendancePct: attendancePct,
    todayStamped: todayStamped,
    briefingScore: briefingScore,
    tacticalScore: tacticalScore,
    soundScore: soundScore,
    overallAvg: overallAvg,
    targetScore: targetScore,
    scorePct: scorePct,
    goalCompletionPct: goalCompletionPct,
    goalMet: goalMet,
    goalText: goalText,
    statusSummary: goalMet
      ? "이번 주 목표 달성 완료 — 이 흐름 그대로 유지하세요"
      : "이번 주 " + attendedDays + "/" + targetDays + "일 출석 · 평균 " + overallAvg + "점 (목표 " + targetScore + "점)",
  };
}

// ── 20) Item #61 Phase 9-3: 내 감도 eDPI 계산기 & 이무리 추천 범위 자동 진단 (기록장 양방향 연동) ──
const EDPI_MURI_RECOMMENDED = Object.freeze({
  minEdpi: 280,
  maxEdpi: 480,
  minCm360: 30,
  maxCm360: 52,
  sweetSpotEdpi: 400,
  rangeLabel: "eDPI 280 ~ 480 (360도 30 ~ 52cm)",
});

const EDPI_DIAG_TIERS = Object.freeze({
  low: Object.freeze({
    key: "low",
    badgeLabel: "저감도 구간",
    tone: "indigo",
    headline: "팔 전체를 넓게 쓰는 초저감도 — 원거리 에임은 안정적이지만 근접 전환이 무거울 수 있어요",
    recoilTip: "연사 수직 반동은 편하지만 넓은 마우스 패드(45cm 이상)가 꼭 필요해요.",
    trackingTip: "실내 근접 180도 전환이 버겁다면 일반 감도를 3~5 올려 이무리 추천 범위(280~480)에 맞춰 보세요.",
    recommendedAction: "일반 감도 +4 또는 수직 배율 1.15~1.20 조정 권장",
  }),
  recommended: Object.freeze({
    key: "recommended",
    badgeLabel: "이무리 추천 범위",
    tone: "ok",
    headline: "반동 제어와 근접 전환 균형이 좋은 이무리 추천 핵심 구간이에요",
    recoilTip: "팔로 큰 각을 돌리고 손목으로 연사 탄착군을 모으기 가장 편한 속도예요.",
    trackingTip: "지금 감도를 2주 이상 고정하고 3·4배율만 체감에 맞게 1~2씩 미세 조정해 보세요.",
    recommendedAction: "현재 감도 유지 · 감도 기록장에 기준 스냅샷 저장 권장",
  }),
  high: Object.freeze({
    key: "high",
    badgeLabel: "고감도 구간",
    tone: "warn",
    headline: "손목 반응은 빠르지만 중장거리 연사와 DMR 헤드 고정이 흔들리기 쉬운 구간이에요",
    recoilTip: "3~4배율 연사 때 에임이 좌우로 튀기 쉬워 일반·ADS 감도를 단계적으로 낮추는 게 좋아요.",
    trackingTip: "한 번에 확 내리지 말고 일반·ADS를 4~5씩 줄이며 360도 30cm 이상으로 적응해 보세요.",
    recommendedAction: "일반 · ADS 감도 -5씩 단계 하향 후 기록장 비교 권장",
  }),
});

function diagnosePubgEdpi(rawInput) {
  const calc = computePubgSensitivity(rawInput);
  const inp = calc.input;
  const edpi = calc.edpi;
  const linearIndex = Math.round((inp.dpi * inp.general) / 100);
  const adsScope = calc.scopes.find(function (s) { return s.key === "ads"; }) || { edpi: edpi, cm360: calc.cm360 };
  const x4Scope = calc.scopes.find(function (s) { return s.key === "x4"; }) || { edpi: edpi, cm360: calc.cm360 };
  const tier = edpi < EDPI_MURI_RECOMMENDED.minEdpi
    ? EDPI_DIAG_TIERS.low
    : edpi <= EDPI_MURI_RECOMMENDED.maxEdpi
      ? EDPI_DIAG_TIERS.recommended
      : EDPI_DIAG_TIERS.high;

  // 스코프 밸런스 지수 (0~100): 추천 구간 근접도 + ADS/배율 일관성
  const distFromRange = edpi < EDPI_MURI_RECOMMENDED.minEdpi
    ? EDPI_MURI_RECOMMENDED.minEdpi - edpi
    : edpi > EDPI_MURI_RECOMMENDED.maxEdpi
      ? edpi - EDPI_MURI_RECOMMENDED.maxEdpi
      : Math.abs(edpi - EDPI_MURI_RECOMMENDED.sweetSpotEdpi) * 0.15;
  const adsGap = Math.abs(inp.ads - inp.general);
  const scopeGap = Math.abs(inp.x4 - inp.ads);
  const rawBalance = 100 - Math.min(55, distFromRange * 0.12) - Math.min(20, adsGap * 0.9) - Math.min(15, scopeGap * 0.6);
  const balanceIndex = Math.max(25, Math.min(100, Math.round(rawBalance)));

  // 0~1000 eDPI 시각 바 위치 (0~100%)
  const meterPct = Math.max(4, Math.min(96, Math.round((edpi / 1000) * 100)));
  const scopeBalanceTip = adsGap > 10
    ? "일반(" + inp.general + ")과 ADS(" + inp.ads + ") 차이가 커서 조준 순간 에임 감각이 달라질 수 있어요."
    : "일반(" + inp.general + ")과 ADS(" + inp.ads + ") 간격이 안정적이라 조준 전환이 매끄러워요.";

  return {
    input: inp,
    edpi: edpi,
    linearIndex: linearIndex,
    verticalEdpi: calc.verticalEdpi,
    adsEdpi: adsScope.edpi,
    x4Edpi: x4Scope.edpi,
    cm360: calc.cm360,
    balanceIndex: balanceIndex,
    meterPct: meterPct,
    tierKey: tier.key,
    badgeLabel: tier.badgeLabel,
    tone: tier.tone,
    inMuriRange: tier.key === "recommended",
    recommendedRangeLabel: EDPI_MURI_RECOMMENDED.rangeLabel,
    headline: tier.headline,
    recoilTip: tier.recoilTip,
    trackingTip: tier.trackingTip,
    scopeBalanceTip: scopeBalanceTip,
    recommendedAction: tier.recommendedAction,
    scopes: calc.scopes,
    starterCompareText: calc.starterCompareText,
  };
}

function buildEdpiDiaryNote(diagOrInput) {
  const d = diagOrInput && diagOrInput.tierKey ? diagOrInput : diagnosePubgEdpi(diagOrInput);
  return "eDPI " + d.edpi + " (" + d.badgeLabel + " · 360도 " + d.cm360.toFixed(1) + "cm · 밸런스 " + d.balanceIndex + "점)";
}

const BANK = {
  BRIEFING_SCENES_3D: BRIEFING_SCENES_3D,
  BRIEFING_SCENE_VIDEOS: BRIEFING_SCENE_VIDEOS,
  BRIEFING_QUESTIONS: BRIEFING_QUESTIONS,
  MAP_FILTERS: MAP_FILTERS,
  CATEGORY_LABELS: CATEGORY_LABELS,
  filterQuestions: filterQuestions,
  applyWrongNote: applyWrongNote,
  buildRetryList: buildRetryList,
  MANNER_TAGS: MANNER_TAGS,
  MANNER_TAG_KEYS: MANNER_TAG_KEYS,
  bgtiCompatibility: bgtiCompatibility,
  computeKkanbuMatch: computeKkanbuMatch,
  SURVIVOR_BOOK: SURVIVOR_BOOK,
  evaluateChapterProgress: evaluateChapterProgress,
  unlockedChapterCount: unlockedChapterCount,
  COMMUNITY_CATEGORIES: COMMUNITY_CATEGORIES,
  COMMUNITY_REPORT_REASONS: COMMUNITY_REPORT_REASONS,
  COMMUNITY_LIMITS: COMMUNITY_LIMITS,
  sanitizeUgcText: sanitizeUgcText,
  CALLOUT_TAGS: CALLOUT_TAGS,
  CALLOUT_MAP_FILTERS: CALLOUT_MAP_FILTERS,
  CALLOUT_DICTIONARY: CALLOUT_DICTIONARY,
  CALLOUT_QUERY_MAX: CALLOUT_QUERY_MAX,
  choseongOf: choseongOf,
  calloutMatchScore: calloutMatchScore,
  searchCallouts: searchCallouts,
  normalizeFavorites: normalizeFavorites,
  toggleFavorite: toggleFavorite,
  practiceQuizIds: practiceQuizIds,
  DEFAULT_KKANBU_PARTY_MODE: DEFAULT_KKANBU_PARTY_MODE,
  SQUAD_MODES: SQUAD_MODES,
  SQUAD_MODE_KEYS: SQUAD_MODE_KEYS,
  SQUAD_ROLES: SQUAD_ROLES,
  SQUAD_ROLE_KEYS: SQUAD_ROLE_KEYS,
  SQUAD_ROLE_LABELS: SQUAD_ROLE_LABELS,
  normalizePartyMode: normalizePartyMode,
  normalizeSquadRoles: normalizeSquadRoles,
  BGTI_PAIR_LINES: BGTI_PAIR_LINES,
  describeBgtiChemistry: describeBgtiChemistry,
  buildSquadRecruitCopy: buildSquadRecruitCopy,
  kstDateKey: kstDateKey,
  dailyThreeSeed: dailyThreeSeed,
  pickDailyThreeQuestions: pickDailyThreeQuestions,
  normalizeDailyThreeState: normalizeDailyThreeState,
  formatDailyThreeShare: formatDailyThreeShare,
  computeCountdownState: computeCountdownState,
  comboBadgeMeta: comboBadgeMeta,
  COOK_CONFIG: COOK_CONFIG,
  COOK_MODES: COOK_MODES,
  COOK_GRADES: COOK_GRADES,
  evaluateGrenadeCook: evaluateGrenadeCook,
  normalizeCookStats: normalizeCookStats,
  recordCookAttempt: recordCookAttempt,
  formatCookShare: formatCookShare,
  SENS_DPI_PRESETS: SENS_DPI_PRESETS,
  SENS_SCOPES: SENS_SCOPES,
  SENS_BANDS: SENS_BANDS,
  SENS_PRESETS: SENS_PRESETS,
  SENS_DEFAULT: SENS_DEFAULT,
  pubgConvertedSensitivity: pubgConvertedSensitivity,
  normalizeSensInput: normalizeSensInput,
  classifySensitivityBand: classifySensitivityBand,
  computePubgSensitivity: computePubgSensitivity,
  formatSensitivityShare: formatSensitivityShare,
  VOICE_DRILL_CONFIG: VOICE_DRILL_CONFIG,
  VOICE_AXIS_LABELS: VOICE_AXIS_LABELS,
  VOICE_ELEMENT_LABELS: VOICE_ELEMENT_LABELS,
  VOICE_DRILL_SCENARIOS: VOICE_DRILL_SCENARIOS,
  classifyBriefingPace: classifyBriefingPace,
  TACTICAL_60S_CONFIG: TACTICAL_60S_CONFIG,
  TACTICAL_60S_SCENARIOS: TACTICAL_60S_SCENARIOS,
  gradeTactical60sDecision: gradeTactical60sDecision,
  normalizeTactical60sStats: normalizeTactical60sStats,
  recordTactical60sAttempt: recordTactical60sAttempt,
  buildCoachingDeepLink: buildCoachingDeepLink,
  coachingBridgeCopy: coachingBridgeCopy,
  matchCalloutsInTranscript: matchCalloutsInTranscript,
  gradeVoiceBriefing: gradeVoiceBriefing,
  normalizeVoiceStats: normalizeVoiceStats,
  recordVoiceAttempt: recordVoiceAttempt,
  STATS_WEAKNESS_PATTERNS: STATS_WEAKNESS_PATTERNS,
  buildDemoStatsMatches: buildDemoStatsMatches,
  analyzePubgStatsDiagnosis: analyzePubgStatsDiagnosis,
  GLOSSARY_SITUATIONS: GLOSSARY_SITUATIONS,
  GLOSSARY_COMMUNITY_PACKS: GLOSSARY_COMMUNITY_PACKS,
  filterGlossaryPacks: filterGlossaryPacks,
  sanitizeGlossaryEntry: sanitizeGlossaryEntry,
  normalizeGlossaryDeck: normalizeGlossaryDeck,
  formatGlossaryPackShare: formatGlossaryPackShare,
  formatCustomDeckShare: formatCustomDeckShare,
  KKANBU_VOICE_INVITE_URL: KKANBU_VOICE_INVITE_URL,
  KKANBU_SERVERS: KKANBU_SERVERS,
  KKANBU_SERVER_LABELS: KKANBU_SERVER_LABELS,
  KKANBU_MIC_MODES: KKANBU_MIC_MODES,
  KKANBU_MIC_LABELS: KKANBU_MIC_LABELS,
  KKANBU_PLAY_STYLES: KKANBU_PLAY_STYLES,
  KKANBU_PLAY_STYLE_LABELS: KKANBU_PLAY_STYLE_LABELS,
  normalizeKkanbuServer: normalizeKkanbuServer,
  normalizeKkanbuMicMode: normalizeKkanbuMicMode,
  normalizeKkanbuPlayStyle: normalizeKkanbuPlayStyle,
  buildSquadInviteCard: buildSquadInviteCard,
  TACTICAL_4MAP_CONFIG: TACTICAL_4MAP_CONFIG,
  TACTICAL_4MAP_SCENARIOS: TACTICAL_4MAP_SCENARIOS,
  filterTactical4MapScenarios: filterTactical4MapScenarios,
  gradeTactical4MapAnswer: gradeTactical4MapAnswer,
  normalizeTactical4MapState: normalizeTactical4MapState,
  recordTactical4MapAttempt: recordTactical4MapAttempt,
  toggleTactical4MapBookmark: toggleTactical4MapBookmark,
  SQUAD_CHALLENGE_CONFIG: SQUAD_CHALLENGE_CONFIG,
  pickSquadChallengeQuestions: pickSquadChallengeQuestions,
  challengeQuestionById: challengeQuestionById,
  encodeSquadChallenge: encodeSquadChallenge,
  decodeSquadChallenge: decodeSquadChallenge,
  buildSquadChallengeShareUrl: buildSquadChallengeShareUrl,
  compareSquadChallenge: compareSquadChallenge,
  SETTINGS_DIARY_SCHEMA: SETTINGS_DIARY_SCHEMA,
  SETTINGS_DIARY_DEFAULTS: SETTINGS_DIARY_DEFAULTS,
  SETTINGS_DIARY_FIELD_LABELS: SETTINGS_DIARY_FIELD_LABELS,
  formatKstDateTime: formatKstDateTime,
  normalizeSettingsDiaryProfile: normalizeSettingsDiaryProfile,
  computeSettingsDiff: computeSettingsDiff,
  normalizeSettingsDiaryState: normalizeSettingsDiaryState,
  saveSettingsDiarySnapshot: saveSettingsDiarySnapshot,
  exportSettingsDiaryJson: exportSettingsDiaryJson,
  importSettingsDiaryJson: importSettingsDiaryJson,
  TACTICAL_MEDIA_VIEW_MODES: TACTICAL_MEDIA_VIEW_MODES,
  TACTICAL_MEDIA_MANIFEST_FALLBACK: TACTICAL_MEDIA_MANIFEST_FALLBACK,
  isSafeLocalMediaPath: isSafeLocalMediaPath,
  resolveTacticalScenarioMedia: resolveTacticalScenarioMedia,
  SOUND_DRILL_CONFIG: SOUND_DRILL_CONFIG,
  SOUND_DRILL_SCENARIOS: SOUND_DRILL_SCENARIOS,
  gradeSoundDrillAnswer: gradeSoundDrillAnswer,
  normalizeSoundDrillState: normalizeSoundDrillState,
  recordSoundDrillAttempt: recordSoundDrillAttempt,
  WEEKLY_DAY_LABELS: WEEKLY_DAY_LABELS,
  WEEKLY_GOAL_PRESETS: WEEKLY_GOAL_PRESETS,
  WEEKLY_REPORT_DEFAULTS: WEEKLY_REPORT_DEFAULTS,
  getKstWeekDates: getKstWeekDates,
  normalizeWeeklyReportState: normalizeWeeklyReportState,
  markWeeklyAttendance: markWeeklyAttendance,
  updateWeeklyGoal: updateWeeklyGoal,
  summarizeWeeklyReport: summarizeWeeklyReport,
  EDPI_MURI_RECOMMENDED: EDPI_MURI_RECOMMENDED,
  EDPI_DIAG_TIERS: EDPI_DIAG_TIERS,
  diagnosePubgEdpi: diagnosePubgEdpi,
  buildEdpiDiaryNote: buildEdpiDiaryNote,
};

if (typeof module === "object" && module.exports) module.exports = BANK;
else root.MRI_PUBG_BANK = BANK;
})(typeof self !== "undefined" ? self : this);
