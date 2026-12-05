# 자비스(유비서) 수업 자동 개폐 — 방송 · 녹화 · 채팅 ↔ 앱 연동 (Item #105 · Phase 1)

> 오너 지시(2026-12-05): 「녹화 파일 확인하면서 다 검토하잖아 · 어플까지 유비서가 닫고 열고 · 실시간 채팅으로 취합되는 것 ·
> 방송으로 얻어지는 정보로 연동돼야 함」
> 코드: `jarvis-lessons.cjs` · 시험: `scripts/jarvis-lessons.test.cjs` · **DDL 없음 · 새 env 없음**

## 1. 폐루프

```
[DM · 구글 캘린더 · 방송 중 「수업 시작」]  ──►  POST /api/jarvis/lessons/auto-open   ──► 칸 + 예약 카드(멱등)
                                                                                      │
                                                         수업 진행(OBS 녹화 · 방송 채팅)
                                                                                      ▼
[OBS 녹화 종료 → 전사 · 소스 검토 → 요약]      ──►  POST /api/jarvis/lessons/auto-close  ──► 앱 「완료 · 기록하기」와 같은 함수
                                                                                          + 출석 · 판수 + 수강생 앱 복기 카드
[3시간 정기 점검 · 방송 종료 루틴]               ──►  GET  /api/jarvis/lessons/unclosed    ──► 남은 것 · 누구 것 · 자동 가능 여부
[「아니야 노쇼였어 · 취소해」]                  ──►  POST /api/jarvis/lessons/reopen      ──► 닫기 전으로(기록은 지우지 않는다)
```

## 2. 인증

기존 오너 판정 그대로 쓴다(새 비밀값 없음).

| 방식 | 헤더 | 판정 |
|---|---|---|
| 서버 간(유비서 · 봇 · 스크립트) | `x-admin-key: <OWNER_API_KEY>` | clan-verify 와 같은 키 · 시간 일정 비교 |
| 사이트 로그인 | `Authorization: Bearer <JWT>` | `reqOwner` (오너 디코 id) |

헤더 없음 `401 login_required` · 틀린 키 또는 오너 아님 `403 owner_only`.
⚠️ `OWNER_API_KEY` 가 Railway 에 없으면 키 방식은 항상 403 이다(JWT 는 된다) — env 추가는 오너가 한다.

## 3. 금전 안전선

| 상황 | 동작 |
|---|---|
| 원장(오너) 본인 직강 · 개인 · 레벨 테스트 | 자동 닫기 |
| **다른 트레이너 칸**(정산율 > 0 · 트레이너 지급) | `allowTrainerDeduct: true` 없이는 쓰지 않는다 → `suggested_review` · `trainer_payout_guard` |
| 그룹(관전형 · 참여형) | 시간당 차감 규칙(§9.70)이 사람 판정이라 Phase 1 은 `suggested_review` · `group_manual` |
| 근거(`attended_students`)가 비었다 | `suggested_review` · `evidence_missing` |
| 예약자가 근거에 없다 | 닫지도 노쇼 처리도 안 함 → `not_in_evidence` (노쇼는 판수가 걸려 사람 몫) |
| 예약 없이 근거에만 있는 참석자 | 쓰지 않고 `unbookedAttendees` 로 보고(직강 회차가 빠지는 일이라 오너 확인) |
| 잠긴 달(period_locks · settled_period) 되돌리기 | `409 period_locked` |

모든 쓰기는 `admin_audit` 에 `jarvis.auto_open` · `jarvis.auto_close` · `jarvis.reopen` 으로 남는다(actor 「원장(유비서 대행)」).

## 4. 엔드포인트

### GET `/api/jarvis/lessons/unclosed?days=60`
닫지 않은 수업(§9.34 정의 그대로 · `unclosed-lessons.cjs unclosedOf`).
```json
{ "count": 2, "autoClosable": 1,
  "items": [{ "bookingId": 169, "slotId": 375, "startAt": "…", "endAt": "…", "lessonType": "course", "status": "booked",
              "trainerId": 4, "trainerName": "무리", "isOwnerLesson": true, "studentId": 175, "studentName": "…",
              "daysOpen": 1, "settlementImpact": "owner_self", "autoClose": "allowed" }] }
```
`autoClose`: `allowed` · `manual_group`(원장 그룹 칸) · `blocked_trainer_payout`(다른 트레이너).

### POST `/api/jarvis/lessons/auto-open`
```json
{ "startAt": "2026-12-06T08:30:00Z", "lessonType": "course", "durationMin": 180, "courseLevel": "심화반",
  "studentName": "…", "source": "dm", "dryRun": false }
```
- `lessonType`: `course` · `personal` · `consult` · 30분 격자 · 원장 칸만.
- 수강생: `studentId` · `discordId` · `studentName` 중 하나(이름이 둘 이상 맞으면 `409 student_ambiguous`).
- 같은 시각 · 같은 종류 원장 칸이 있으면 그 칸을 쓰고, 같은 수강생 예약이 있으면 새로 만들지 않는다(멱등).
  시간이 겹치는 다른 칸이 있으면 `409 slot_conflict`.
- 칸 = `open_course_slot` / `open_trainer_slots` · 예약 = `book_course_slot`(원장 대행) / `book_slot_trainer`(개인 · 시작 시각까지) / `book_slot`(상담).

### POST `/api/jarvis/lessons/auto-close`
```json
{ "startAt": "2026-12-04T08:05:00Z",
  "evidence": { "recording_file": "D:\\twitc\\2026-12-04 17-00-52.mkv", "duration_min": 193,
                "summary_bullets": ["1판: …", "3판: …", "6판: …"], "homework": "…",
                "attended_students": ["권용민", "Ga_PUBG", 175, { "discordId": "…" }], "games": 6 },
  "dryRun": false, "allowTrainerDeduct": false }
```
- 대상은 `bookingId` · `slotId` · `startAt` 중 **하나**. `startAt` 은 원장 칸 중 [시작 − 30분, 끝) 에 드는 칸(녹화 시작 시각을 그대로 넣으면 된다).
- 직강 = `record_course_attendance`(앱 직강 「완료」와 같은 인자 · 끝난 칸은 closed) · 개인 · 상담 = `record_lesson_from_booking`(`p_source 'app'`).
- `summary_bullets` · `homework` 가 있으면 수강생 앱 복기 카드(`lesson_reviews` · 트레이너 작성 · published · private)를 남긴다.
  같은 회차 · 수강생은 `src_msg = jarvis:course_session:<id>:student:<id>` 로 한 번만.
- `games`: 개인 레슨 실제 판수(생략 = 선차감분) · 상담은 무시.
- 결과 `results[].action`: `closed` · `already_recorded` · `not_in_evidence` · `suggested_review` · `skip` · `error`.

### POST `/api/jarvis/lessons/reopen`
```json
{ "bookingId": 169, "reason": "노쇼였어" }
```
- 자비스가 닫은 예약만(`admin_audit` 마지막 줄이 `jarvis.auto_close`) · 아니면 `409 not_jarvis_closed`.
- 직강 = `cancel_course_attendance`(회차 복원) · 개인 = 반대 행 `void:<세션 id>`(−N · §9.29 와 같은 방식) · 상담 = 상태만.
- 예약 → `booked`(다시 닫지 않은 수업) · 자비스가 닫은 칸 → `open` · 복기 카드 → `hidden_at`.
- 두 번 불러도 한 번(`already: true`).

## 5. 첫 적용 — 12/4(금) 17:30 직강(2026-12-05)
- 예약 #169 · 원장 직강 칸 #375(17:30~20:30 · 반 없음) · 권용민(심화반 강의 #23) — 녹화 `2026-12-04 17-00-52.mkv` 전사로 참석 확인.
- `record_course_attendance` → 회차 #41 · 출석 #55 · 남은 회차 7 · 칸 closed · 복기 카드 #351 · 감사 #192.
- 닫지 않은 수업 재조회: 원장 몫 0건(남은 1건 #165 는 다른 트레이너 12/1 그룹 — 손대지 않음).
- ⚠️ 유정현(초급반 강의 #21)은 같은 방송에 참석했지만 이 칸에 **예약이 없다** — 출석을 넣으면 회차 1회가 빠지므로 오너 확인 뒤 넣는다.

## 6. 다음 단계(Phase 2 — 방송 중 실시간)
1. 방송 채팅 · 음성 키워드 「수업 시작」 → 그 시각 원장 칸 `auto-open`(dryRun 먼저 · 참석자는 음성 채널 명단).
2. 「숙제 ○○」 → 메모 버퍼에 쌓아 두고 종료 때 `evidence.homework` 로.
3. 「수업 종료」 / OBS 녹화 종료 훅 → 전사 요약 → `auto-close`(dryRun 결과를 오너 DM 으로 1줄 확인 → 본실행).
4. 3시간 점검 루틴이 `unclosed` 를 읽고 `autoClose: allowed` 만 근거 수집 대상으로 넘긴다.
5. 그룹 칸 · 다른 트레이너 칸은 `suggested_review` 를 트레이너 DM(§9.39.5)으로 넘기는 데서 멈춘다.
