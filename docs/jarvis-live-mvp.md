# 「아이언맨 자비스」 라이브 음성 1단계 MVP 운영·전환 가이드 (v1.1)

운전·운동·공식 석상·배그 중 화면을 보지 않고 이어폰만으로 Orca와 실시간 쌍방향 음성 대화·작업 지시·무음 결재를 수행하는 Phase 1 MVP 구성 문서입니다.

## 1. 구성 파일
- **백엔드 모듈**: `lib/jarvis-live.cjs` (`server.js`에 `/api/jarvis/*`, `/jarvis`, `/jarvis.webmanifest` 마운트)
- **오너 전용 노룩 PWA**: `jarvis.html`, `jarvis.webmanifest` (390x844 모바일 우선, OLED 포켓 쉴드, Media Session 이어폰 제어, 3단 청취 모드, 스텔스 마스킹)
- **본컴 Orca 브릿지**: `scripts/jarvis_bridge.py` (본컴 동기화 사본: `C:\Users\User\.orca\scripts\jarvis_bridge.py`, Python 3 표준 라이브러리 전용)
- **자동 검증**: `scripts/jarvis-live.test.cjs` (`npm run check` 포함), `scripts/jarvis_bridge.py --self-test`

## 2. Railway 환경변수 (라이브 전환 시 설정 · 이름만 표기)
모든 값은 Railway Variables에만 등록하며, 코드·프론트엔드·커밋에 절대 포함하지 않습니다.

| 환경변수 | 필수 | 설명 |
|---|---|---|
| `JARVIS_OWNER_TOKEN` | 필수 | 오너 모바일 PWA 인증 토큰 (`Authorization: Bearer` / `x-jarvis-owner-token`). 미설정 시 503 fail-closed. |
| `JARVIS_BRIDGE_SECRET` | 필수 | 본컴 `jarvis_bridge.py` 전용 시크릿 (`x-jarvis-bridge-secret`). 미설정 시 503 fail-closed. |
| `GEMINI_API_KEY` | 필수 | Google Gemini API 키 (서버 전용 · 브라우저 절대 미노출 · 기존 `live-coach.cjs` / `yubi-leveltest.cjs`와 동일 변수명). |
| `JARVIS_GEMINI_MODEL` | 선택 | 기본값: `models/gemini-2.5-flash-native-audio-preview-12-2025` (`models/gemini-live-1`, `models/gemini-live-duplex-1` 등으로 교체 가능). |

> **DB 변경 없음**: Phase 1 MVP는 Supabase 스키마·쓰기를 전혀 사용하지 않으며, 브릿지 릴레이 큐와 Digest Queue는 TTL 기반 인메모리 링 버퍼로 동작합니다.

## 3. 지원 API 엔드포인트
- `GET /api/jarvis/status` — 준비 여부·브릿지 온라인·배그 사플 보호·청취/스텔스 모드·밀린 알림 수(비밀값 미노출)
- `GET /api/jarvis/auth-check` — 오너 토큰 검증(경량)
- `POST /api/jarvis/ephemeral-token` — 단기 Gemini Live Ephemeral Token 발급(`uses: 1`, 30분 만료, 5개 툴·말투 프롬프트 고정)
- `POST /api/jarvis/tool-call` — 5개 툴 실행 (`dispatch_to_orca`, `get_needs_you_summary`, `approve_needs_you`, `get_active_status`, `set_jarvis_mode`) + 서버 측 4대 불가역 레드라인 2중 확인 가드
- `POST /api/jarvis/digest/flush` — 밀린 알림 큐(Digest Queue) 최대 3줄 브리핑 즉시 정리
- `GET /api/jarvis/events` — 오너 실시간 SSE 푸시 스트림(`event: status`, `event: briefing`)
- `POST /api/jarvis/bridge/heartbeat` — 본컴 생존 신고 및 `TslGame.exe` 상태 보고(배그 종료 시 밀린 알림 자동 브리핑)
- `GET /api/jarvis/bridge/poll` — 아웃바운드 롱폴링(포트포워딩 불필요)
- `POST /api/jarvis/bridge/result` — 툴 실행 결과 회신
- `POST /api/jarvis/bridge/push` — 완료 알림 선제 푸시(배그/방해금지 중 비긴급 알림은 Digest Queue 자동 적재)

## 4. 본컴 `jarvis_bridge.py` 실행 방법 (수동 실행 · 데몬 미등록)

### 오프라인 자가 검증
```powershell
C:\Users\User\.bot_test_venv\Scripts\python.exe C:\Users\User\.orca\scripts\jarvis_bridge.py --self-test
```

### 드라이런 (Orca 변경 없이 명령어만 확인)
```powershell
$env:JARVIS_BRIDGE_URL = "https://mriacademy.gg"
$env:JARVIS_BRIDGE_SECRET = "<Railway와 동일한 브릿지 시크릿>"
C:\Users\User\.bot_test_venv\Scripts\python.exe C:\Users\User\.orca\scripts\jarvis_bridge.py --dry-run
```

### 실전 연결 실행
```powershell
$env:JARVIS_BRIDGE_URL = "https://mriacademy.gg"
$env:JARVIS_BRIDGE_SECRET = "<Railway와 동일한 브릿지 시크릿>"
C:\Users\User\.bot_test_venv\Scripts\python.exe C:\Users\User\.orca\scripts\jarvis_bridge.py
```

## 5. 노룩 이어폰 UX 요약 (v1.1)
1. **이어폰 버튼 제어 (`Media Session API`)**:
   - 재생/일시정지: 마이크 음소거/활성 토글 + 2톤 비프음
   - 다음곡: 대기 중인 비레드라인 `Needs you` 권장안 무음 승인 (4대 불가역 레드라인은 서버 가드가 차단하고 음성 복창 요청)
   - 이전곡: 현재 대기 건 보류 후 다음 항목으로 이동
2. **OLED 포켓 쉴드**: 상단 `포켓 모드` 1탭 -> 순수 `#000000` 블랙 잠금 화면 (1.2초 길게 누르기 또는 슬라이드로만 해제)
3. **3단 청취 모드 + 스텔스 모드**: `자유(free)` / `호출어(wake)` / `버튼(tap)` + `스텔스(금액·계좌·연락처·실명 마스킹)`
4. **배그 사플 보호 + Digest Queue**: `TslGame.exe` 실행 중 비긴급 알림 자동 보류 -> 종료 시 또는 `상태 듣기` 요청 시 최대 3줄 10초 요약
