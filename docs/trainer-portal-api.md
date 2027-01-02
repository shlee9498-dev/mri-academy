# 트레이너 포털 API 계약 (S1-c · `/api/trainer-portal/*`)

> 정본 코드: `trainer-portal.cjs`(세션·범위·가드·5라우트) + `booking-api.cjs`(슬롯·예약 처리).
> 앱(mri-trainer-app)은 이 문서를 계약으로 삼고, 서버 응답을 **여기 적힌 키 이름 그대로** 받는다.
> 오너 결정 2026-09-15: ① 게이트 = 수강생 앱과 같은 `x-portal-secret`(`RAILWAY_PORTAL_SHARED_SECRET` 동일값, 새 시크릿 없음)
> ② `POST /exchange` 신설 · `requireTrainer` 는 포털 세션과 기존 사이트 JWT 둘 다 수용 ③ 실명은 `displayName` 키로만.
> 오너 요청 2026-09-18(앱 mock 단계): ④ `POST /logout` 신설 ⑤ 게이트 실패 코드 분리(`scope_denied` / `not_staff`)
> ⑥ 응답 필드마다 nullable·값 집합 명시(§7).
> 오너 요청 2026-09-24(앱 후속): ⑦ 취소한 슬롯 재오픈 `POST /slots/:id/reopen`(행 삭제 없음 · 예약 미복원 · 빈 칸으로만)
> ⑧ `GET /slots` 의 예약마다 `bookedAt`(ISO) — 앱 「새 예약」 카드 기준. 정원 상한 8 은 변경 없음.
> 오너 요청 2026-09-25(반장 · 명부 표시 「이름(pubg_name)」): ⑨ `GET /students[].pubgName` · `GET /journals[].studentPubgName` ·
> `GET /slots` `bookings[].studentPubgName` = `students.pubg_name`(배그 닉네임). **비어 있으면 null** — 앱은 null 이면 이름만 표시한다.
> 수강생 포털 `GET /summary` 도 본인 값을 `pubgName` 으로 내린다(같은 키 · 수강생 scrub 통과 확인).
> 오너 지시 2026-09-25(§29 복기 PR-1): ⑩ **수업 복기 계약은 이 문서 §8** — PR-1 = 수강생 앱이 부르는 `/api/student-portal/*` 복기 라우트 + `GET /sessions` 확장 · 트레이너 포털 복기 라우트는 PR-3 에서 같은 절에 붙인다.

## 1. 호출 규약
| 항목 | 값 |
|---|---|
| 베이스 | `https://mri-academy-production.up.railway.app/api/trainer-portal` |
| 게이트 헤더 | `x-portal-secret: <RAILWAY_PORTAL_SHARED_SECRET>` — 모든 요청 필수. 없거나 틀리면 403 `scope_denied`. 앞뒤 공백은 서버가 무시한다 |
| 세션 헤더 | `x-portal-session: <sid>` (exchange 가 발급 · 절대수명 24h). 대안: `Authorization: Bearer <사이트 JWT>` (staff-panel 과 같은 경로). 둘 다 `staff` 명부의 active 행이어야 한다 — 아니면 403 `not_staff` |
| 사용자 IP | `x-client-ip` 로 최종 사용자 IP 를 실어 보내면 레이트리밋 버킷이 사용자별로 잡힌다(수강생 앱과 동일) |
| 오류 형태 | 항상 `{ "error": { "code": "…" } }` · 메시지·상세 없음 |
| id | 전부 서명된 불투명 문자열. DB id 를 보내면 400 |

오류 코드: 400 `invalid_body` · 401 `session_expired` · 403 `scope_denied` / `not_staff` · 404 `not_found` / `slot_not_found` · 409 `slot_taken` / `slot_full` / `insufficient_games` / `cancel_window_passed` / `booking_closed` / `slot_not_cancelled` / `slot_in_past` · 422 `feedback_too_long` / `title_too_long` · 429 `rate_limited`(Retry-After 헤더) · 503 `portal_unavailable`.

### 1.1 403 두 코드의 경계 (2026-09-18 확정)
| 코드 | 원인 | 나오는 곳 | 앱 처리 |
|---|---|---|---|
| `scope_denied` | ① `x-portal-secret` 없음·불일치(게이트 · 수강생 포털과 같은 함수) ② 수강생 scope 세션으로 트레이너 라우트 호출 ③ 범위 밖 수강생의 일기 피드백 ④ 남의 슬롯·예약 처리(DB 함수 판정) | 게이트 · `requireTrainer` · 피드백 · booking RPC | `/login?error=scope_denied` |
| `not_staff` | Discord 계정(또는 사이트 JWT 의 계정)이 `staff` 명부에 없거나 `active=false`. `discord_id` 가 2행 이상(명부 오류)도 같은 코드 | `POST /exchange` · `requireTrainer` | `/pending` — 오너가 `staff` 에 넣어야 풀린다(자가신청 경로 없음) |

세션 자체가 안 풀리면(서명 불일치·만료·헤더 없음) 401 `session_expired` 다. 게이트를 통과한 뒤에만 `not_staff` 가 나올 수 있다 — 두 코드가 한 응답에서 겹치는 일은 없다.

## 2. 세션
### POST /exchange
헤더 `x-discord-token: <Discord user access token>` · body 없음 · 20회/분.
서버가 `/users/@me` 로 재검증 → `staff.discord_id` 정확일치 1건·active → 세션 발급. 토큰은 저장·로그하지 않는다.

```json
{ "sid": "…", "displayName": "현태", "role": "trainer" }
```
`sid`·`displayName`·`role` 전부 non-null. `role` ∈ `trainer` · `staff` · `owner`(staff CHECK). 명부에 없거나 비활성 → 403 `not_staff`(§1.1).

### POST /logout (2026-09-18 신설)
body 없음(다른 키 있으면 400) · 세션 헤더 **불요**(있어도 검사하지 않는다) · 60회/분.
응답 **204 No Content**(본문 없음). 실패는 400 `invalid_body` · 429 `rate_limited` · 503 `portal_unavailable`(env 미설정) 뿐이다.

서버는 세션 상태를 들고 있지 않다(HMAC 서명 · 절대수명 24h) — 이 호출은 수강생 포털 `/logout` 과 같은 **무상태 no-op** 이고, 실제 폐기는 앱의 쿠키 삭제다. 그래서 앱이 「서버 폐기 → 쿠키 삭제, 서버가 실패해도 쿠키는 지운다」 순서로 두는 것이 맞다(공용 PC 이탈 경로). 유출된 `sid` 는 만료까지 유효하다 — 즉시 회수가 필요해지면 서버 측 거부 목록이 필요하고 그건 v2 항목이다.

## 3. 범위 규칙 (모든 수강생 관련 응답 공통)
범위 = `students.trainer_id = 나`(active·paused) **∪** 최근 90일 안에 내가 진행한 `lesson_sessions` 가 있는 수강생(상태 무관).
범위 밖 수강생은 목록에도 없고, 불투명 id 로 직접 찔러도 403 `scope_denied`(일기 피드백) 또는 404(세션 제목).
병행수강·담당 정정 이력이 있어 담당 단일값으로 막지 않는다 — `isPrimary` 로 구분한다.

## 4. 응답 가드 (scrubTrainer)
직렬화 직전에 키 이름을 검사해 걸리면 응답 자체가 실패한다(503). 앱 쪽 가드도 같은 규칙으로 두는 것을 권한다.
- 금지(정확일치): `name` `realName` `studentId` `discordId` `trainerId` `staffId`
- 금지(어간 포함): `phone` `email` `account` `bank` `address` `contact` `discord` `memo` `payout` `settle` `fee` `commission` `amount` `price` `payment` `revenue`
- 예외: `feedback` `hasFeedback` `hasMyFeedback` `feedbackId`(어간 fee)
- 표시명은 `displayName` 계열 키로만 나간다 — `displayName` · `studentDisplayName` · (복기 §8.9) `authorDisplayName` · `recipientDisplayName` · `trainerDisplayName`, 배그 닉은 `pubgName` · `studentPubgName` · `authorPubgName`. 판수(games)는 허용, 금액은 어디에도 없다.
- 값은 서버 로그에 남기지 않는다(키 경로만).

## 5. 라우트
### GET /students — 범위 내 수강생 (120회/분)
```json
{ "students": [ {
  "id": "…", "displayName": "학생A", "pubgName": "nick_A", "status": "active",
  "isPrimary": true,
  "registeredGames": 33, "playedGames": 13, "playedWithMe": 5,
  "heldGames": 5, "remainingGames": 15,
  "lastLessonOn": "2026-09-12"
} ] }
```
- `registeredGames` = carry_games + Σ lesson_enrollments.games_total(active·done·paused)
- `playedGames` = Σ lesson_sessions.games(트레이너 무관) · `playedWithMe` = 그중 내가 진행한 판수
- `heldGames` = 예약 선차감 Σ slot_bookings.games_held(booked·pending_review·no_show)
- `remainingGames` = registered − played − held. **음수 그대로**(0 클램프 금지). §23 `portal_remaining_games()` · 수강생 앱 `/summary` 와 같은 식.
- 정렬: 담당(isPrimary) 먼저, 이름순. `status` ∈ active · paused · done(done 은 90일 진행분에만 나타난다).
- `lastLessonOn` 은 **`lesson_sessions` 행이 하나도 없을 때만 null**(신규 수강생 · 아직 수업 전). 예약만 있고 수업이 없어도 null.
  **2026-10-01(§61 · 오너 검수)부터 직강 출석도 「마지막 수업」이다** — 출석 `done` · 회차 취소 아님 · 이관 묶음 아님(날짜가 실제 수업일이 아닐 수 있다) 중 가장 늦은 날과 레슨 중 늦은 쪽. 레슨 · 직강 출석이 둘 다 없을 때만 null.
- `pubgName` = `students.pubg_name`(배그 닉네임 · 2026-09-25 추가). 비어 있으면 **null** — 앱은 「이름」만 표시하고, 있으면 「이름(pubgName)」.

### GET /journals?days=30 — 범위 내 수강생의 수업 일기 (120회/분 · days 1~180 · 최근 갱신순 최대 200건)
```json
{ "journals": [ {
  "id": "…", "sessionId": "…",
  "studentDisplayName": "학생A", "studentPubgName": "nick_A", "playedOn": "2026-09-10", "sessionByMe": true,
  "title": "교전 기본", "body": "…", "updatedAt": "2026-09-11T00:00:00Z",
  "hasFeedback": false, "hasMyFeedback": false
} ] }
```
`title` null = 미정. 정본 4.2 테이블 미실행 배포에서는 `journals: []`.
`studentDisplayName`·`playedOn` 은 null 이 나오지 않는다 — 일기는 범위 안 수강생 id 로만 조회하고(표시명은 그 범위 맵에서), 세션은 FK(`lesson_journals.session_id → lesson_sessions` · `played_at` NOT NULL)라 항상 있다. 코드의 `"?"`·`null` 폴백은 방어용이며 계약상 발생 조건이 없다.

### POST /journals/:id/feedback — 피드백 1건 추가 (60회/분)
body `{ "body": "…" }` (1~4000자 · trim · 다른 키 있으면 400). append 전용 — 수정·삭제는 v1 범위 밖.
```json
{ "feedback": { "id": "…", "journalId": "…", "body": "…", "createdAt": "…" } }
```
범위 밖 수강생의 일기 → 403 `scope_denied` · 없는 일기 → 404. 수강생 앱은 `GET /sessions/:id/feedback` 으로 같은 행을 본다.

### PUT /sessions/:id/title — 내가 진행한 세션 제목 (60회/분)
body `{ "title": "…" }` (1~60자 · trim). `lesson_sessions.trainer_id = 나` 인 세션만 — 남의 세션은 404.
```json
{ "session": { "id": "…", "title": "포지션", "setAt": "…" } }
```
upsert(`lesson_session_titles.session_id`). 수강생 앱 `/sessions` 의 `title` 이 곧바로 바뀐다.

### 슬롯·예약 (booking-api.cjs) — 게이트·세션 판정·scrubTrainer 를 위와 공유
§23 예약 테이블 미실행 배포에서는 전부 503 `portal_unavailable`.

**POST /slots** (20회/분) body `{ startAt, endAt, lessonType, capacity }` → `{ "created": 4, "firstId": "…" }`. `lessonType` ∈ `personal` · `spectate` · `participate` · `consult`.

**GET /slots?days=14** — 내 슬롯 + 예약 현황. 조회 창 = 지금 −14일 ~ +days(1~60). 호출 직전에 48시간 미확인 예약을 `pending_review` 로 넘기는 정리가 돈다(멱등).
```json
{ "slots": [ {
  "id": "…", "startAt": "2026-09-20T10:00:00+00:00", "slotMinutes": 30,
  "lessonType": "personal", "capacity": 1, "status": "open",
  "bookings": [ {
    "id": "…", "studentDisplayName": "학생A", "studentPubgName": "nick_A", "durationMin": 60,
    "bookedAt": "2026-09-18T03:12:45+00:00",
    "status": "booked", "needsReview": false, "registrationMissing": false
  } ]
} ] }
```
- 슬롯 `status` ∈ `open` · `closed` · `cancelled` — **셋 다 온다.** `closed` = 개인 예약으로 찬 칸, `cancelled` = 내가 `DELETE /slots/:id` 로 취소한 칸(행을 지우지 않고 상태만 바꾸며, 조회 창 안이면 목록에 남는다). 앱은 `cancelled` 를 취소선 등으로 구분해 그리고 예약 버튼을 막으면 된다.
- `bookings` 에는 **`booked` · `pending_review` · `done` 만** 들어간다. `no_show` · `cancelled` 예약은 목록에 없다(선차감은 `no_show` 가 유지되지만 이 목록의 대상은 아니다). 개인 예약의 꼬리 칸(span 후속)도 빠지고 머리 칸 1건만 온다.
- `needsReview` = `status === "pending_review"`(트레이너 홈 「확인 필요」 배지) · `registrationMissing` = `done` 인데 같은 날 `lesson_sessions` 행이 없음(「등록 누락?」 배지 · 감지만, 차단·자동정정 없음). 2026-09-28 이후 「완료」가 판수까지 남기므로 이 배지가 켜지는 경우는 **그룹·상담(예약에 판수가 없다)** 과 **봇으로도 앱으로도 기록하지 않은 수업** 둘뿐이다.
- `durationMin` 은 개인 예약이면 60·90·120, 그룹 예약이면 **null**.
- `bookedAt` = 예약이 들어온 시각(ISO · `slot_bookings.booked_at` · 항상 값 있음 · 2026-09-24 추가). 「새 예약」 카드의 최근순 정렬·N시간 이내 강조는 앱이 이 값으로 한다 — 서버는 슬롯만 `startAt` 오름차순으로 주고 슬롯 안의 예약 순서는 보장하지 않는다.

**POST /bookings/:id/no-show** (60회/분 · body 없음) → `{ "resolved": true, "status": "no_show" }`. 대상은 `booked`·`pending_review` 머리 행만 — 이미 끝난 예약·꼬리 칸·없는 id 는 404, 남의 슬롯은 403 `scope_denied`. **노쇼는 판수를 기록하지 않는다** — 선차감을 그대로 붙들어 판수 소진으로 남긴다(오너 판정 2026-09-04).

🆕 **POST /bookings/:id/complete** (60회/분 · body 없음 · **2026-09-28 계약 변경**) → `{ "resolved": true, "status": "done", "outcome": "…", "games": 5, "playedAt": "2026-09-28" }`

종전에는 상태만 바꿨고 판수는 봇 `/수업등록` 하나뿐이었다. **그 설계에 구멍이 있었다** — 잔여 판수 식은 `done` 예약의 선차감을 놓으므로, 「완료」만 누르고 `/수업등록` 을 하지 않으면 그 수업은 판수가 **0회** 빠졌다(선차감이 풀리고 `lesson_sessions` 행은 없다). 이제 「완료」가 수업 기록의 정식 입구다(오너 지시 2026-09-28 「수업 기록 하나로」 · §37 `record_lesson_from_booking`). 판수 소스는 여전히 `lesson_sessions` 한 곳이고, 그 행을 만드는 경로가 봇·앱 둘로 늘어났다. 두 번 빠지는 것은 서버가 막는다 — 예약이 이미 닫혀 있거나 그날 같은 트레이너 기록이 있으면 넣지 않고, 반대로 봇이 먼저 등록한 날은 `/수업등록` 이 그 수강생을 건너뛴다.

**200 은 실제로 뭔가 한 경우만**이다. 아무것도 하지 않았으면 **409** 로 온다 — `resolved: true` 로 답하면 판수가 안 들어갔는데 「완료됐다」로 보이고, 그게 이 변경이 막으려는 바로 그 사고다. 종전에도 이미 닫힌 예약은 404 였으니 오류로 오는 쪽이 앱에 안전하다.

| 응답 | `outcome` / 코드 | 무슨 일이 일어났나 | 앱 문구 |
|---|---|---|---|
| 200 | `recorded` | 예약을 닫고 **판수 `games` 판을 기록했다** | 「수업을 기록했어요 · {games}판」 |
| 200 | `closed_no_games` | 상담(레벨 테스트)이라 판수가 없다 — §42 부터 **상담만** 여기로 온다 | 「레벨 테스트를 마쳤어요」 |
| 400 | `games_required` | **그룹인데 판수가 없다.** 예약은 **닫히지 않았다** (§42) | 판수 입력칸을 띄우고 다시 보낸다 |
| 409 | `already_recorded` | 그날 기록이 이미 있다(두 번 빠지지 않게 막았다) | 「이미 기록된 수업이에요」 |
| 409 | `registration_missing` | 예약은 닫혀 있는데 **판수 기록이 없다** | 「이 예약은 닫혀 있는데 판수 기록이 없어요 · 오너에게 알려 주세요」 |

⚠️ **10/1 부터 이 표의 문구가 바뀐다**(계약 §9.7 잠금). 종전 문구는 「`/수업등록` 으로 남겨주세요」였는데,
그 명령은 10/1 부터 트레이너에게 잠긴다 — 그대로 두면 막다른 안내가 된다. 판수 기록이 빈 예약은
이제 **오너**가 넣는다.

⚠️ **`registration_missing` 을 「이미 기록된 수업이에요」로 묶지 마세요.** 판수가 실제로 비어 있는 상태라, 그렇게 보이면 트레이너가 `/수업등록` 을 건너뛰어 판수가 영영 안 빠진다(실측 2026-09-28: 그런 예약 1건이 있었다 — 사람이 콘솔에서 상태만 바꾼 흔적으로, 머리 행은 `done` 인데 꼬리 칸은 `booked` 로 남아 어느 코드 경로도 만들 수 없는 짝이었다). 이름은 `GET /slots` 의 「등록 누락?」 배지(`registrationMissing`)와 **같은 조건**이라 맞췄다.

**앱을 고치기 전까지는** 두 409 가 앱의 기존 오류 문구로 보인다 — 「완료됐다」로 오해되지 않으니 안전하지만, 트레이너는 왜 안 되는지 모른다. 위 표대로 문구를 갈라 주세요.

`games` 는 `recorded` 일 때만 1 이상이고 `closed_no_games` 면 0 이다. 개인 60·90·120분 = 5·8·10판이며 **예약이 잡은 판수 그대로** 기록한다. 그 밖의 오류는 no-show 와 같다(404 `not_found` · 403 `scope_denied`).

**DELETE /slots/:id** → `{ "cancelled": true, "notified": 2 }`. `booked` 예약자 전원 복원(선차감 0 · 예약 `cancelled`)·DM, 슬롯은 `cancelled`. 남의 슬롯은 403.

**POST /slots/:id/reopen** (60회/분 · body 없음 · 2026-09-24 신설) → `{ "reopened": true }`. 내가 `DELETE /slots/:id` 로 취소한 칸을 **빈 칸**으로 되살린다 — 행을 지우지 않고 `status` 만 `cancelled → open`. 취소 때 풀린 예약은 되살리지 않는다(예약자에게는 이미 취소 DM 이 나갔다) · 수강생이 다시 잡아야 하고 DM 은 없다. `cancelled` 가 아닌 칸(open·closed)은 409 `slot_not_cancelled`, 시작 시각이 지난 칸은 409 `slot_in_past`, 남의 칸은 403 `scope_denied`, 없는 id 는 404 `not_found`. 취소당했던 수강생 **본인**이 같은 칸을 다시 잡는 것도 정상이다 — 유니크가 취소되지 않은 예약 행에만 걸린다(§26 부분 유니크 인덱스 `uq_slot_bookings_active` · 2026-09-25 실행 확인). 같은 이유로 수강생이 스스로 취소한 뒤 같은 칸을 다시 잡는 것도 정상이다.

🆕 **§36(2026-09-27) 이후** — 취소한 칸은 **새 칸 열기를 더 이상 막지 않는다**(`uq_trainer_slots_live` = `unique (trainer_id, slot_start) where status <> 'cancelled'`). 따라서 **종류·길이를 바꿔 열고 싶으면 「다시 열기」가 아니라 그냥 `POST /slots` 로 새로 열면 된다** — 「다시 열기」는 원래 종류·범위로만 살아나므로 참여형 취소 → 개인으로 열기 같은 변경에는 쓸 수 없다. 그래서 **「취소했던 시간과 겹쳐요 · 다시 열 수 있어요」 안내는 더 필요 없다**(그 상황 자체가 사라졌다) — 앱에서 빼 주세요. `POST /slots` 의 409 `slot_taken` 은 이제 **살아 있는 칸(open·closed)과 겹칠 때만** 온다. 되살리려는 시각에 이미 산 칸이 새로 열려 있으면 `POST /slots/:id/reopen` 도 409 `slot_taken` 을 돌려준다(신규 상황 · 기존 `slot_not_cancelled` 와 다르다).

### 5.x 예약·취소 시간 규칙 (§32 · 2026-09-27 오너 확정 · 최소 반영판)

| 규칙 | 값 | 집행 위치 |
|---|---|---|
| 수강생 취소 → 전부 복원 | 수업 **3시간 전**까지 (종전 12시간) | §32 `cancel_booking` |
| 3시간 이내 수강생 취소 | **거부** — 409 `cancel_window_passed` | §32 `cancel_booking` |
| 예약 마감 | 수업 **3시간 전**까지 (종전 없음) | §32 `book_slot` |
| 트레이너 슬롯 취소 | 전부 복원 (**무변경**) | §23d `cancel_slot` |

**앱 문구 (`ui-copy` 톤)**

| 코드 | 언제 | 문구 |
|---|---|---|
| `cancel_window_passed` | 3시간 이내 취소 시도 | 「수업 3시간 이내에는 앱에서 취소할 수 없어요. 담당 트레이너에게 말해 주세요」 |
| `booking_closed` | 마감된 칸·지난 칸 예약 시도 | 「이 시간은 예약이 마감됐어요. 수업 3시간 전까지 예약할 수 있어요」 |

⚠️ **`booking_closed` 는 신규 코드다.** `slot_taken`(누가 먼저 잡음)과 **문구를 갈라야 한다.**
종전에 **지난 칸**이 `slot_taken` 을 돌려주던 것도 이제 `booking_closed` 로 온다.

**`GET /availability` 동작 변화** — 앱 수정 불필요

- 시작까지 **3시간 미만인 `open` 칸은 내려가지 않는다**(누르면 409 날 칸을 아예 뺀다).
- **내가 예약한 칸은 3시간 이내여도 그대로 내려간다** — `bookingId` 도 함께 온다.
  마감은 「새로 잡을 수 있나」에만 걸리는 조건이라 내 예약 표시·취소 경로와는 무관하다.
- 응답 필드 추가·삭제 **없음**.

**아직 자동이 아닌 것**: 지각 취소 3판 · 노쇼 5판 정액 차감은 이번 범위 밖이다
(`docs/booking-policy-design.md` 설계대로 다음 순서). 그때 계약을 다시 낸다.
현재 노쇼는 **선차감이 그대로 소진**된다 — 개인 60/90/120분 = 5·8·10판, 그룹·상담 = 0판.

## 6. 하지 않는 것
- 판수 기록·정정: 봇 `/수업등록` `/판수정정` 만. 이 포털은 lesson_sessions·lesson_enrollments·students 를 UPDATE 하지 않는다.
- 금액·정산·연락처·memo 노출: 없음(가드가 막는다). 정산은 staff-panel(오너).
- 푸시·DM: 피드백 작성 시 수강생 DM 은 v1 에 없다(후속 후보).
- 서버 측 세션 회수: `/logout` 은 무상태 no-op(§2). 거부 목록은 v2.

## 7. 응답 필드 nullable · 값 집합 (2026-09-18 · 2026-09-24 `bookedAt`·`reopen` 추가 · 2026-09-25 `pubgName`·`studentPubgName` 추가 · 코드·DB 제약 실측)
「null」 열이 **아니오**면 그 필드는 항상 값이 있다 — 앱의 null 방어는 두어도 되지만 계약상 필요 없다.

| 라우트 | 필드 | 타입 | null | 값 집합 · 조건 |
|---|---|---|---|---|
| POST /exchange | `sid` | string | 아니오 | 서명 토큰 · 24h |
| | `displayName` | string | 아니오 | `staff.name`(NOT NULL) |
| | `role` | string | 아니오 | `trainer` · `staff` · `owner` |
| GET /students | `id` | string | 아니오 | 불투명 id |
| | `displayName` | string | 아니오 | `students.name`(NOT NULL) |
| | `pubgName` | string | **가능** | `students.pubg_name`(배그 닉네임) · 비어 있으면 null → 앱은 이름만 표시 |
| | `status` | string | 아니오 | `active` · `paused` · `done` |
| | `isPrimary` | boolean | 아니오 | true = 담당, false = 최근 90일 진행만 |
| | `registeredGames` `playedGames` `playedWithMe` `heldGames` | integer | 아니오 | ≥ 0 |
| | `remainingGames` | integer | 아니오 | **음수 가능** |
| | `lastLessonOn` | string(YYYY-MM-DD) | **가능** | 레슨(`lesson_sessions`) · 직강 출석(§61 · 2026-10-01) 둘 다 0건이면 null(아직 수업 전) |
| GET /journals | `id` `sessionId` | string | 아니오 | 불투명 id |
| | `studentDisplayName` | string | 아니오 | 범위 맵에서 채움 · `"?"` 발생 조건 없음 |
| | `studentPubgName` | string | **가능** | 범위 맵의 `students.pubg_name` · 비어 있으면 null |
| | `playedOn` | string(YYYY-MM-DD) | 아니오 | FK + NOT NULL |
| | `sessionByMe` | boolean | 아니오 | 세션 `trainer_id` 가 나면 true(세션에 트레이너가 없으면 false) |
| | `title` | string | **가능** | null = 미정(제목 미설정) |
| | `body` | string | 아니오 | 1자 이상(NOT NULL) |
| | `updatedAt` | string(ISO) | 아니오 | |
| | `hasFeedback` `hasMyFeedback` | boolean | 아니오 | |
| POST /journals/:id/feedback | `feedback.id` `journalId` `body` `createdAt` | string | 아니오 | |
| PUT /sessions/:id/title | `session.id` `title` `setAt` | string | 아니오 | |
| POST /slots | `created` | integer | 아니오 | 만든 칸 수 |
| | `firstId` | string | 아니오 | 첫 칸 불투명 id |
| GET /slots | `id` `startAt` | string | 아니오 | |
| | `slotMinutes` | integer | 아니오 | 30 고정 |
| | `lessonType` | string | 아니오 | `personal` · `spectate` · `participate` · `consult` |
| | `capacity` | integer | 아니오 | ≥ 1 |
| | `status` | string | 아니오 | `open` · `closed` · `cancelled` |
| | `bookings[]` | array | 아니오 | 빈 배열 가능 |
| | `bookings[].id` `studentDisplayName` | string | 아니오 | FK + NOT NULL |
| | `bookings[].studentPubgName` | string | **가능** | `students.pubg_name` · 비어 있으면 null |
| | `bookings[].bookedAt` | string(ISO) | 아니오 | `slot_bookings.booked_at`(NOT NULL · 예약 생성 시각 · 서버 now()) |
| | `bookings[].durationMin` | integer | **가능** | 개인 60·90·120 / 그룹 null |
| | `bookings[].status` | string | 아니오 | `booked` · `pending_review` · `done` (`no_show`·`cancelled` 는 목록 밖) |
| | `bookings[].needsReview` `registrationMissing` | boolean | 아니오 | |
| POST /bookings/:id/complete · no-show | `resolved` | boolean | 아니오 | true |
| | `status` | string | 아니오 | `done` · `no_show` |
| POST /bookings/:id/complete | `outcome` | string | 아니오 | 200 일 때 `recorded` · `closed_no_games` (409 는 `already_recorded` · `registration_missing`) |
| | `games` | integer | 아니오 | `recorded` 면 5·8·10 · `closed_no_games` 면 0 |
| | `playedAt` | string(YYYY-MM-DD) | **가능** | 판수를 기록한 날(KST) · 함수가 못 판정하면 null |
| DELETE /slots/:id | `cancelled` | boolean | 아니오 | true |
| | `notified` | integer | 아니오 | DM 대상 수 |
| POST /slots/:id/reopen | `reopened` | boolean | 아니오 | true(그 외는 오류 응답) |
| POST /logout | (본문 없음) | — | — | 204 |

### 7.1 수강생 포털 직강 카드 — `GET /api/student-portal/summary` → `courses[]` (2026-09-27 추가)

| 키 | 타입 | null 가능 | 값 |
|---|---|---|---|
| `scheme` | string | **예** | `"new"` · `"old"` — `courses.scheme` 그대로. 구 체계 강의를 구분해 안내 문구를 가르는 용도 |
| `attendanceKnown` | boolean | 아니오 | **`false` 면 진행 회차가 미상이다** — 아래 |
| `ownerConfirmedUnits` | number | 아니오 | **2026-10-01 추가(§58)** — `completedUnits` 중 **출석 기록 없이 오너가 「다 들음」으로 확인한 회차**(날짜 없음). 없으면 `0`. 이 값이 있으면 출석 행이 없어도 `attendanceKnown=true` 다(오너가 확인한 숫자). 표시 권장: 「24/24 · 7회 오너 확인」처럼 따로 한 줄 |
| `sessionMinutes` | number | **예** | **2026-10-02 추가(§9.28)** — 직강 **1회 길이(분)** · `courses.session_minutes` 그대로(지금 18개 강의 전부 `180`). 없으면 `null` — 앱이 3시간을 지어내지 않는다 |

- **취소된 강의는 내리지 않는다**(2026-10-01 오너 판정 · 환불 강의 카드 숨김). `status` 가 `cancelled`(환불 · 결제 무효)인 강의는
  `courses[]` 에 없다. 종료(`done`) · 멈춤(`paused`)은 그대로 온다 — 앱은 `status` 로 「종료」 표시만 하면 된다.

⚠️ **`attendanceKnown === false` 면 `completedUnits`·`remainingUnits` 를 표시하지 마세요.**
구 체계 강의는 진행 이력이 `courses.memo` 에만 있고 `course_attendance` 는 비어 있습니다
(2026-09-27 실측: 강의 18행 **전부 출석 0행**). 그 상태에서 `completedUnits: 0` 을 그대로 그리면
「0/12 진행」으로 단정해 보여 실제와 어긋납니다. `attendanceKnown` 이 `false` 인 동안은
**`unitsTotal` 만** 보여 주고(예: 「심화반 12회」), 진행·잔여 자리는 「진행 회차 확인 중」처럼 비워
주세요. 이월 작업이 끝난 강의부터 `true` 로 바뀌며 그때 숫자가 실제값이 됩니다.

기존 키(`level`·`startedOn`·`status`·`unitsTotal`·`completedUnits`·`remainingUnits`·`nextSession`)는
변경·삭제 없습니다. 두 키 모두 수강생 `scrub` 통과 확인(정규화 `scheme`·`attendanceknown` — 금지
어간 `net` 등에 걸리지 않음).

**2026-10-01 추가(§9.22.6 · 직강 카드 「출석 이력 · 다음 강의」)** — 강의마다 `attendance`(출석 이력 배열)와 `nextClass`(다음 직강 칸 예약 · 없으면 `null`).
형태 · 규칙은 §9.22.6 이 정본이다.

### 7.2 「내 성장」 — `GET /api/student-portal/summary` → `growth` ✅ **서버 구현 (2026-09-30 · 개편 2단계 명세 §3 · §8)**

홈 KpiTrio 세 번째 칸. 최상위 키 `growth` 하나(기존 키 변경 없음).

```json
"growth": { "rpDelta30": 110, "tierNow": "Diamond 1", "games30": 22, "asOf": "2026-09-29T20:00:08Z" }
```

| 키 | 타입 | null | 뜻 |
|---|---|---|---|
| `growth` | object | **가능** | 못 내면 **null** — 앱은 세 칸 대신 **두 칸만**(빈 칸 · 「연결 준비 중」 금지 · 명세 §3) |
| `rpDelta30` | integer | 아니오 | 최근 30일 RP 변화(끝 − 첫 · 음수 그대로) |
| `tierNow` | string | 아니오 | 가장 최근 티어 — `"Diamond 1"` · `"Master 1"` · `"서바이버"`(best RP 3,700 이상) · `"Unranked"` |
| `games30` | integer | 아니오 | 같은 기간 경쟁전 판수(끝 − 첫 · 0 이상). 명세 기준 3판 미만이면 「아직 몰라요」 |
| `asOf` | ISO | 아니오 | 가장 최근 스냅샷 시각(매일 05:00 KST 전적 스냅샷) |

- 원천 = `student_snapshots`(수강생과 연결된 전적 스냅샷). **같은 시즌 · 같은 계정끼리만** 뺀다 — 시즌이 바뀌면 RP 가
  초기화된다(9/30 실측: 42 → 43 전환이 창 안에 있다). 그 시즌 스냅샷이 두 장이 안 되거나 경쟁전 기록이 없으면 null.
- 9/30 실측: 값이 나오는 수강생 13명(RP 변화 −17 ~ +628) — 나머지는 null(두 칸)이 정상이다.
- 수강생 `scrub` 통과(정규화 `growth` · `rpdelta30` · `tiernow` · `games30` · `asof`).

### 7.3 판수 요약 보강 — `GET /api/student-portal/summary` → `lesson` (2026-09-30 · 오너 확정 · 반장 요청 11 · 12)

기존 키는 뜻 그대로다. 아래 셋이 더 붙는다.

```json
"lesson": { "registeredGames": 54, "playedGames": 50, "remainingGames": 4, "status": "ok",
            "lessonGames": 45, "adjustedGames": 5,
            "currentPacks": [ { "trainerId": "…", "trainerName": "현태", "size": 33, "remaining": 1, "total": 4 } ] }
```

| 키 | 타입 | null | 뜻 |
|---|---|---|---|
| `registeredGames` | integer | 아니오 | **누적 등록**(이월 포함 · 등록 상태 active · done · paused) — 「누적 등록」에 그대로 쓴다 |
| `playedGames` | integer | 아니오 | 수업 + 판수 조정 순합(종전 뜻 그대로 · 노쇼 · 늦은 취소 포함) |
| `lessonGames` | integer | 아니오 | **누적 수업** — 수업 행만(판수 조정 · 되돌림 행 제외). 「누적 수업」은 이걸 쓴다 |
| `adjustedGames` | integer | 아니오 | 조정 순합(`+` = 더 뺌: 노쇼 · 늦은 취소 · 정정 · `−` = 돌려줌: 보상 · 정정). `lessonGames + adjustedGames = playedGames` |
| `currentPacks` | array | 아니오 | 트레이너별 **지금 쓰는 묶음**. 빈 배열 가능 |

`currentPacks[]` — 「지금 쓰는 33판 묶음 중 1판 남았어요」 + 막대에 쓴다.

| 키 | 뜻 |
|---|---|
| `size` | 지금 쓰는 묶음 크기(산 판수 · 10 · 21 · 33 …). 이월은 맨 앞 묶음 하나로 친다 |
| `remaining` | 그 묶음에 남은 판수. 다 쓰고 넘친 경우 0 이하 |
| `total` | 그 트레이너 기준 전체 잔여(= `remainingByTrainer[].remaining`) — 뒤에 안 쓴 묶음이 있으면 `remaining` 보다 크다 |

- 먼저 산 묶음부터 쓴다. 쓴 판수 = 수업 + 조정 + 예약 선차감(잔여와 같은 축).
- 순서 = `remainingByTrainer` 와 같다(잔여 내림차순). 트레이너가 한 명이면 한 줄뿐이다 — 막대는 `[0]` 을 쓴다.
- 등록 · 이월이 없는 트레이너는 빠진다.

#### `lesson.byTrainer` — 트레이너별 누적 · 묶음 막대 (2026-09-30 · 어플 요청 · 수강생 앱 개편)

```json
"byTrainer": [
  { "trainerId": "…", "trainerName": "트레이너A",
    "registeredGames": 64, "lessonGames": 26, "adjustedGames": 5, "heldGames": 0, "remainingGames": 33,
    "currentPack": { "games": 43, "used": 10, "remaining": 33 } } ]
```

| 키 | 뜻 |
|---|---|
| `registeredGames` | 그 트레이너 **누적 등록**(이월은 담당 트레이너 몫 · 등록 상태 active · done · paused) |
| `lessonGames` | 그 트레이너 **누적 수업**(판수 조정 · 되돌림 행 제외) |
| `adjustedGames` | 그 트레이너 조정 순합(`+` 더 뺌 · `−` 돌려줌) |
| `heldGames` | 그 트레이너 예약 선차감 |
| `remainingGames` | 그 트레이너 잔여 = 등록 − 수업 − 조정 − 선차감 = `remainingByTrainer[].remaining`(0 이어도 여기에는 온다) |
| `currentPack` | **홈 막대** `{ games, used, remaining }` — 먼저 산 묶음부터 쓴다고 보고 **다 쓴 묶음은 뺀** 묶음 합(`games`)과 그 안에서 쓴 판수(`used`). `remaining` = `games − used` = `remainingGames`(🆕 2026-10-02 §9.27 · 앱은 빼기를 하지 않고 이 값을 쓴다). 등록 · 이월이 없으면 `null` |

- 한 줄 = 이 수강생과 등록 · 이월 · 수업 · 조정 · 선차감 중 하나라도 있는 트레이너. 순서는 잔여 내림차순(같으면 서버 순서 그대로).
- `trainerId` 는 `remainingByTrainer` · `currentPacks` · 판수 내역 필터와 **같은 값**이다.
- 막대 예: 21판(다 씀) + 33판(10판 씀) + 10판(안 씀) → `games` 43 · `used` 10 · 잔여 33.
  다 써서 잔여가 0 이하면 `games` = 마지막 묶음 크기 · `used` = `games` − 잔여(= `games` 이상 · 막대가 꽉 차거나 넘친다).
- 합계는 종전 키 그대로다 — `registeredGames`(누적 등록) · `lessonGames`(누적 수업) · `adjustedGames` · `remainingGames`.
- 판수 계산식은 바뀌지 않는다(같은 행을 트레이너별로 나눠 보여 줄 뿐).

### 7.4 판수 내역 — `GET /api/student-portal/games-ledger` (2026-09-30 · 반장 요청 13 · 설계 `docs/games-ledger-api-design.md`)

잔여 판수의 **모든 증감을 한 줄씩**. 수강생이 스스로 검산하는 화면이다.

```jsonc
{
  "remaining": 4,            // = /summary lesson.remainingGames
  "mismatch": false,         // 마지막 balance ≠ remaining 이면 true(서버 로그 · 화면은 그대로 그린다)
  "rows": [
    { "at": "2026-07-20", "kind": "carry",  "games": 12, "balance": 12, "trainerId": "…", "trainerName": "현태", "label": "이월",      "voided": false },
    { "at": "2026-08-02", "kind": "enroll", "games": 21, "balance": 33, "trainerId": "…", "trainerName": "현태", "label": "21판 등록", "voided": false },
    { "at": "2026-08-05", "kind": "lesson", "games": -5, "balance": 28, "trainerId": "…", "trainerName": "현태", "label": "수업",      "voided": false },
    { "at": "2026-09-30", "kind": "adjust", "games": -5, "balance": 23, "trainerId": "…", "trainerName": "현태", "label": "노쇼",      "voided": false },
    { "at": "2026-10-02", "kind": "hold",   "games": -5, "balance": 18, "trainerId": "…", "trainerName": "현태", "label": "예약 10/2 20:00", "voided": false }
  ]
}
```

- `kind` ∈ `carry`(이월) · `enroll`(등록) · `lesson`(수업) · `adjust`(판수 조정) · `hold`(예약 선차감)
- `games` 부호 — `+` 늘어남(등록 · 이월 · 보상 · 돌려받은 정정) · `−` 줄어듦(수업 · 노쇼 · 늦은 취소 · 선차감).
- 날짜순 · 같은 날은 이월 → 등록 → 수업 → 조정 → 예약. `balance` = 누계.
- `adjust` 의 `label` ∈ `정정` · `늦은 취소` · `노쇼` · `보상` · `기타`. 24시간 안에 되돌린 조정은 **두 줄 다 빠진다**(합 0).
- 취소된 등록은 지우지 않는다 — `games: 0` · `voided: true`.
- `/sessions`(수업 목록)에서는 **판수 조정 행이 빠진다**(9/30 부터) — 수업이 아니라서다. 조정은 이 내역에서만 보인다.
  미작성 일기 수(`pendingJournalCount`) · 홈 「오늘 수업 복기」(`reviewDueToday`)도 조정 행을 수업으로 세지 않는다.
  봇 `/판수정정` 으로 들어간 옛 정정 행은 종전대로 그날 수업에 접혀 보인다(2026-09-04 판정 그대로 · 내역에는 `정정` 줄로 따로 나온다).
- 트레이너 앱은 같은 모양을 `GET /api/trainer-portal/students/:id/games-ledger` 로 받는다(§9.15 · 키만 `trainerKey`).

**트레이너 필터 · 칩 (2026-09-30 · 어플 요청)**

```
GET /api/student-portal/games-ledger?trainerId=…
```
- `trainerId` = `/summary` 의 `trainerId`(같은 불투명 값). 주면 **그 트레이너 줄만** 오고 `balance` · `remaining` 도 그 트레이너 기준이다
  (= `lesson.byTrainer[].remainingGames`). 서명이 틀린 값은 400 `invalid_body`.
- 이월 줄은 담당 트레이너 몫이라 필터를 걸면 그 트레이너가 담당일 때만 나온다. 트레이너가 비어 있는 줄은 필터에서 빠진다.
- 응답에 `trainers[]` `{ trainerId, trainerName }` 이 늘 온다 — 필터 칩용 · 필터와 상관없이 이 수강생 내역에 나오는 트레이너 전부 ·
  순서는 `lesson.byTrainer` 와 같다.
- 조정 줄의 사유는 `label` 칩 이름이다(정정 · 늦은 취소 · 노쇼 · 보상 · 기타). **트레이너가 쓴 한 줄 사유 원문은 싣지 않는다** —
  트레이너는 수강생이 본다고 생각하지 않고 쓴 글이라서다(보여 줄지는 오너 판단).
- 금액 · 결제 정보는 없다(종전 그대로). 경로는 `/games-ledger` 다 — `/games/:id` 는 수업 복기 경로라 쓰지 않는다.

## 8. 수업 복기 API (§29 · PR-1·PR-2 = 수강생 포털 · PR-3 = 트레이너 포털 · 2026-09-25)

> 오너 지시(9/25): 복기 계약은 이 문서에 둔다. **PR-1·PR-2 는 수강생 앱이 부르는 `/api/student-portal/*` 라우트**다. **트레이너 포털 복기 라우트는 PR-3 = §8.9**(`/api/trainer-portal/*`).
> 정본: 요구사항 = mri-student-app `docs/lesson-review-design.md` v2.7(§10·§15) · 판정 = `docs/lesson-review-server-design.md` §4·§5 · DDL = `supabase_admin_panel.sql` §29(2026-09-25 운영 실행).
> 코드 = `review-api.cjs`(+ `student-portal.cjs` 의 `/sessions` 확장). 로컬 PostgreSQL 16 + PostgREST 12 통합 시험 126항목 통과(§8.7).
> **계약 보강(반장 1차 착수 · 2026-09-26)**: A `unreadFeedback` scrub 예외 = PR-1 에 이미 있음(§8.6) · B `defaultVisibility` = §8.2 `GET /reviews/recipients` 행(이번 추가) · D `reviewDue` = §8.3 끝 — **예약 조건은 `GET /summary` 의 최상위 `reviewDueToday` 로 들어갔다**(2026-09-26 오너 판정 · 아래 §8.3 끝).
> **PR-2(사진 · 그리기 · 초안 사진 정리)** = §8.2 표 끝 3줄 + §8.8 — 통합 시험 87항목 추가(합 213 · 운영 판본 = Node 22 + `sharp` 0.35.4 에서 213/213).

### 8.1 호출 규약 (수강생 포털과 같다)
| 항목 | 값 |
|---|---|
| 베이스 | `https://mri-academy-production.up.railway.app/api/student-portal` |
| 게이트 · 세션 | `x-portal-secret` + `x-portal-session`(수강생 scope) — 수강생 포털 그대로. 세션 없음 401 `session_expired` · 연결 대기 403 `account_link_pending` |
| id | 전부 서명된 불투명 문자열 · 종류별로 다르다: 복기 `review` · 판 `rgame` · 페이즈 `rphase` · 이미지 `rimage` · 답 `rfeedback` · 트레이너 `staff` · 수업 `session`(= `GET /sessions` 의 `id` 와 같은 값) · 강의 `course` · 강의 회차 `csession` |
| 권한 없음 · 숨김 · 없음 | 전부 **404 `review_not_found`**(존재 여부를 흘리지 않는다 · 403 없음) |
| §29 표 없음 | 이 라우트군만 503 `portal_unavailable`(기동 로그 `[review]`) — 나머지 포털 라우트는 그대로 |
| 레이트리밋(분당 · 사용자 IP 별) | 읽기 `reviewRead` 120 · 쓰기 `reviewWrite` 120 · 보내기 `reviewPublish` 20 · 반응 `reviewReact` 60 · 사진 올리기 `reviewUpload` 30 · 그리기 저장 `reviewAnnot` 60 → 429 `rate_limited` + `Retry-After` |
| 쓰기 본문 | 허용 키 밖이 하나라도 오면 400 `invalid_body`(수강생 포털 규칙) · JSON 이 깨졌으면 400 `invalid_body` · 256kb 넘으면 413 `review_too_long`(PR-2 — 복기 라우트군은 HTML 대신 이 코드) |

오류 코드(추가분): 400 `anchor_student_mismatch` · `anchor_required` · `visibility_required` · `visibility_invalid` · `recipient_required` · `recipient_invalid` · `phase_tags_limit` · `tag_unknown` · `review_too_long` · `order_ids_mismatch` · `emoji_invalid` · 404 `review_not_found` · 409 `anchor_taken` · `review_not_draft`.
PR-2 추가: 400 `image_type` · `review_limit_images` · `review_limit_month` · 409 `annotation_conflict` · 413 `image_too_large` · `review_too_long`(본문 256kb).

### 8.2 라우트 (PR-1 확정)
| 라우트 | 본문 | 응답 · 규칙 |
|---|---|---|
| `GET /reviews?days=90` | | `{ reviews: [요약 §8.3] }` — 내 복기(숨김 제외) · 최근 수정순 · 최대 200 · `days` 1~365(기본 90 · 수정 시각 기준) |
| `GET /reviews/recipients` | | `{ recipients:[{ staffId, displayName, isPrimary, lastLessonOn }], defaultStaffId, defaultVisibility }` — 담당 ∪ 최근 90일 수업 트레이너(비활성 제외) · 최근 수업순 · 기본 = 최근 수업 트레이너 → 없으면 담당 · 둘 다 없으면 빈 배열 + null. **직강(§8.12 · 2026-10-01)**: 최근 90일 직강 출석은 원장의 「마지막 수업」으로 센다(직강 복기는 원장이 받는다) · 수업 기록 없이 진행 중 강의만 있으면 원장이 후보 · 기본 · 판수 조정 행은 수업이 아니다. **`defaultVisibility`**(2026-09-26 계약 보강 B) = 내가 마지막으로 보낸 복기의 범위 `private` · `students` · 보낸 적 없으면 **null**. 보내기에서 범위를 생략했을 때 서버가 쓰는 값과 **같은 함수**로 센다 — 숨긴 복기 · 엑셀 출처(보낼 때 private 강제)도 센다 · 트레이너가 쓴 이관 복기는 세지 않는다 · `group` 은 `private`. 확인창은 이 값을 미리 골라 두고, null 이면 범위를 꼭 고르게 한다(생략하면 400 `visibility_required`) |
| `POST /reviews` | `{ anchorKind, sessionId?, courseId?, courseSessionId?, source? }` | `{ review: 상세 §8.4, existing }` — `anchorKind` = `lesson`(sessionId) · `course`(courseId+courseSessionId) · `none` · `pending`. 수업·강의 연결이 있고 내 복기가 이미 있으면 새로 만들지 않고 그 복기 + `existing:true` · 그 복기를 숨겼으면 409 `anchor_taken` · 남의 수업·강의 400 `anchor_student_mismatch` · `source` = `app`(기본) · `xlsx`(앱이 엑셀을 파싱해 만들 때) |
| `GET /reviews/:id` | | `{ review: 상세 §8.4 }` — 내 복기 · 또는 공유 복기(`visibility=students` · 보냄 · 숨김 아님 · 내가 「수강생 전체」 범위 안). 내 복기면 읽음 기록 |
| `PUT /reviews/:id` | `{ title?, body?, srcFileName?, anchorKind?, sessionId?, courseId?, courseSessionId? }` | `{ review: 요약 §8.3 }` — 내가 쓴 복기만(보낸 뒤에도 수정 가능 → `updatedAt > publishedAt` = 「수정됨」). 제목 60 · 본문 8000 · 파일명 200자 넘으면 400 `review_too_long`. 앵커는 `anchorKind` 와 같이만 · draft 또는 연결 끊김일 때 · **보낸 복기는 내 수업(`lesson`) · 내 직강 회차(`course`)로**(§8.10 · §8.12 · 2026-10-01 연결 없음 · 직강 복기도) — 자유 기록(`none`)으로 떼기는 409 `review_not_draft` · 보낸 복기를 `pending` 으로는 400 `anchor_required` · 이미 복기가 있는 수업 · 회차면 409 `anchor_taken` |
| `DELETE /reviews/:id` | | 204 — draft = 삭제(사진 파일 먼저) · 보낸 복기 = **숨김**(목록·상세·피드·트레이너 어디에도 안 나옴 · 되살리기·완전 삭제는 오너 SQL) |
| `POST /reviews/:id/publish` | `{ recipientTrainerId?, visibility? }` | `{ published:true, recipientDisplayName, visibility }` — `pending` 400 `anchor_required`. **범위**: 요청값(`private`·`students` · `group` 은 400 `visibility_invalid`) → 없으면 내가 마지막으로 보낸 복기의 값(= `GET /reviews/recipients` 의 `defaultVisibility`) → 그것도 없으면(첫 보내기) 400 `visibility_required` · 엑셀 출처(`source ≠ app`)는 요청값과 무관하게 `private`. **받는 트레이너**: 수업 = 그 수업 트레이너 · 강의 = 오너 · 자유 기록(또는 연결 끊김) = `recipientTrainerId` 필수(없으면 400 `recipient_required` · 후보 밖 400 `recipient_invalid`). 이미 보낸 복기면 현재 상태를 돌려준다(멱등) |
| `PUT /reviews/:id/visibility` | `{ visibility }` | `{ visibility, visibilityChangedAt }` — 내 복기(트레이너가 쓴 이관 복기 포함) · 숨김 아님 · 보낸 뒤에도 · 좁히면 즉시 남에게 404 |
| `PUT /reviews/visibility` | `{ ids:[…≤200], visibility }` | `{ updated, skipped }` — 내 복기만 바꾼다 · 남의 것 · 숨김 · 잘못된 id 는 `skipped` 에 보낸 값 그대로 |
| `POST /reviews/:id/read` | | 204 — 내 복기만 읽음 기록(공유 열람은 기록하지 않음) |
| `POST /reviews/:id/reactions/:emoji` · `DELETE …` | | `{ reactionCounts, myReactions }` — 👍 🔥 💡 🙌 💪 🎯 만(그 외 400 `emoji_invalid` · URL 인코딩해서 보낸다) · 볼 수 있는 **보낸** 복기에만(내 복기에도 가능) · 멱등 토글 |
| `POST /reviews/:id/games` | `{ map?, seqLabel?, mapRaw? }` | `{ game }` — 맵 10개(에란겔 · 미라마 · 태이고 · 론도 · 사녹 · 비켄디 · 데스턴 · 파라모 · 카라킨 · 기타) 또는 null · 판 20개까지(넘으면 400 `review_too_long`) · 순서는 맨 뒤 |
| `PUT /games/:id` · `DELETE /games/:id` | 같은 본문 | `{ game }`(phases 키 없음) · 204(페이즈·사진 함께) |
| `PUT /reviews/:id/games/order` | `{ ord:[gameId…] }` | 204 — 빠진 형제는 뒤에 붙는다 · 남의 id · 잘못된 id 400 `order_ids_mismatch` |
| `POST /games/:id/phases` | `{ phaseFrom?, phaseTo?, phaseToEnd?, headerRaw?, lines?, tags? }` | `{ phase }` — `phaseFrom` 0~9(기본 1 · 0 = 시작 전) · `phaseTo` null 또는 ≥ phaseFrom · 줄 200개 · 줄 1000자 · 머리말 500자 · 태그 3개(slug · 중복 제거 · 넘으면 400 `phase_tags_limit` · 사전에 없으면 400 `tag_unknown`) · 판당 30개 |
| `PUT /phases/:id` · `DELETE /phases/:id` | 같은 본문(**부분 갱신** — 보낸 키만 바뀐다 · `lines` 는 배열 통째) | `{ phase }`(images 키 없음) · 204 |
| `PUT /games/:id/phases/order` | `{ ord:[phaseId…] }` | 204 · 규칙은 판 순서와 같다 |
| `GET /feed?tag=&tag=&map=&days=30\|90\|365\|all&author=&cursor=` | | `{ items:[피드 §8.5], nextCursor, best? }` — `visibility=students` · 보냄 · 숨김 아님 · 20건 · 보낸 시각 최신순. **내가 「수강생 전체」 범위 밖이면 빈 목록**(active·paused 또는 done 이면서 마지막 수업 90일 안). 태그 여러 개 = **하나라도** 있는 복기 · 맵과 같이 주면 둘 다 · 잘못된 태그·맵·커서·글쓴이 400 `invalid_body` · `days` 기본 30 · `365` · `all` · `author` · `best` 는 §8.13 |
| `POST /reviews/:id/images?phaseId=&ord=` (PR-2) | **raw 바이너리 1장**(multipart 아님) · `Content-Type: image/*` · 헤더 `X-Image-Sha256?` | `{ image: 이미지 §8.4, existing }` — 내가 쓴 복기만 · png·jpeg·webp · 8MB · 페이즈 4 · 복기 60 · 월 200장/1GB · 같은 자리 같은 파일은 `existing:true`(§8.8) |
| `DELETE /images/:id` (PR-2) | | 204 — 파일 3개 먼저 · 사진 행 · 그 사진의 그리기 레이어도 함께 · 내 복기의 사진만 |
| `PUT /images/:id/annotation` (PR-2) | `{ version, shapes, v? }` | `{ version }` — **내 레이어만 통째로** · `version` = 마지막으로 받은 내 레이어 버전(없으면 0) · 다르면 409 `annotation_conflict` · 도형 형식 §8.8 |

줄(`lines[]`) 요청 키는 `text` · `kind` · `suggestedKind` 뿐이다(순서 = 배열 순서 · 서버가 `ord` 를 다시 매긴다). `kind` = null · `key`(💡) · `caveat`(⚠️) — **엑셀 출처 복기만** `enemy` · `detail` 도 받는다(앱 작성 복기에 보내면 400 `invalid_body`).
`GET /sessions` 항목에 넷이 붙는다(§8.3 끝 표).

### 8.3 요약(목록 한 줄 · `PUT /reviews/:id` 응답) — nullable · 값 집합
| 필드 | 타입 | null | 값 · 조건 |
|---|---|---|---|
| `id` | string | 아니오 | 불투명 `review` |
| `anchorKind` | string | 아니오 | `lesson` · `course` · `none` · `pending` |
| `sessionId` · `courseId` · `courseSessionId` | string | **가능** | 앵커 종류에 맞는 것만 값. **연결 끊김 = `anchorKind` 는 lesson/course 인데 id 가 null**(추가 키 없음 · 서버 설계 §5.5) |
| `playedAt` | string(YYYY-MM-DD) | **가능** | 수업일(강의 = 회차 날짜) · none·pending · 연결 끊김은 null |
| `anchorDetail` | object | **가능** | 연결 대상 한 줄(§8.12 · 2026-10-01) — 수업 `{ games }`(그 수업 판수) · 직강 회차 `{ level, courseLevel, unitNo }`(「중급반 14회차」) · 연결 없음 · 고르기 전 · 연결 끊김 = **null**(화면 「수업 연결 전」) |
| `title` | string | **가능** | |
| `status` | string | 아니오 | `draft` · `published` |
| `authorRole` | string | 아니오 | `student` · `trainer`(트레이너가 쓴 이관 복기 — 내용 수정·삭제 불가 · 범위만) |
| `recipientDisplayName` | string | **가능** | 보낸 복기의 받는 트레이너 · draft 는 null |
| `gameCount` · `imageCount` | integer | 아니오 | ≥ 0 — `gameCount` = **복기에 적은 판 기록 수**(판 · 맵 줄)다. 그 수업 판수가 아니다 → 수업 판수는 `anchorDetail.games`(목록 「0판」 = 판 기록 0) |
| `thumbUrl` | string | **가능** | 첫 사진 썸네일(서명 10분) · 사진이 없으면 null — 피드 §8.5 와 같은 규칙(2026-10-03 · §8.13) |
| `hasFeedback` · `unreadFeedback` | boolean | 아니오 | 답 있음 · 내가 마지막으로 연 뒤에 새 답이 있음 |
| `updatedAt` | string(ISO) | 아니오 | 판·페이즈 변경도 반영 |
| `publishedAt` | string(ISO) | **가능** | draft 는 null |
| `imagePurgeAt` | string(ISO) | **가능** | **사진이 있는 draft 만** = 마지막 수정 + 90일(그 날 사진 정리 · 정리 작업은 PR-2) |
| `visibility` | string | 아니오 | `private` · `students`(`group` 은 1차에 생기지 않는다) · draft 는 `private` 로 시작 |
| `reactionCounts` | object | 아니오 | `{ "👍": 2, … }` · 없으면 `{}` |

`GET /sessions` 의 `sessions[]` 추가 필드: `hasReview`(boolean · 그 수업에 내가 쓴 복기 · 숨긴 것은 false) · `reviewStatus`(`draft` · `published` · 복기 없으면 null) · `unreadFeedback`(boolean) · `reviewDue`(boolean · **수업일(KST) = 오늘 ∧ 그 수업에 내 복기 없음** → 홈 「오늘 수업 복기」 카드 · 숨긴 복기가 있으면 false). 복기 모듈이 꺼져 있으면 네 키가 없다(앱은 없음 = false).
> **예약 조건 = `GET /summary` 의 최상위 `reviewDueToday`(boolean · 계약 보강 D · 2026-09-26 오너 판정).** `sessions[]` 는 등록된 수업(`lesson_sessions`)만 한 줄씩 내려주는데, 아직 `booked` 인 예약은 트레이너가 `/수업등록` 하기 전이라 행 자체가 없어 키를 붙일 자리가 없다. 그래서 홈 카드용 한 개짜리 판정만 `/summary` 로 뺐다(홈이 이미 부르는 응답 · 같은 자리에 `nextBooking` 이 있다).
>
> `reviewDueToday` = ① **오늘(KST) 수업 중 내 복기가 없는 게 있다** ∨ ② **오늘 예약이 끝났는데 아직 등록 전이고, 오늘 내가 쓴 복기가 하나도 없다**.
> · ②의 「끝났다」 = `trainer_slots.slot_start` + `coalesce(slot_bookings.duration_min, 30)분` ≤ 지금 — §23 에 끝 시각 컬럼이 없어 계산한다(개인 레슨은 `duration_min`(머리 행) · 그 외는 슬롯 1칸 30분).
> · 트레이너가 `/수업등록` 을 하면 그 예약은 `done` 이 되므로 ②에 남는 건 「끝났는데 아직 등록 전」뿐이다(①과 겹쳐서 두 번 세지 않는다).
> · ①·② 모두 **숨긴 복기도 「있음」으로 센다** — 이미 쓴 사람을 다시 재촉하지 않는다(`sessions[].reviewDue` 와 같은 기준).
> · 복기 모듈이 꺼져 있으면 **키 자체가 없다**(앱은 없음 = false) · 예약 표(§23) 미실행 배포에서는 ②가 늘 false 다.
> · `sessions[].reviewDue` 는 **바뀌지 않는다**(등록된 수업 축 · 목록 배지용).
>
> **모양(앱 구현용 · 2026-09-26 오너 요청)**
>
> | 항목 | 값 |
> |---|---|
> | 키 이름 | `reviewDueToday` — `GET /api/student-portal/summary` 응답의 **최상위**(`sessions[]` 안이 아니다) |
> | 타입 | `boolean` — `true` 또는 `false` 뿐이다 |
> | null | **없다.** 이 키가 내려오면 값은 반드시 boolean 이다 |
> | 키가 없을 때 | 복기 모듈이 꺼진 배포에서는 **키 자체가 응답에 없다.** 앱은 `없음 = false` 로 읽는다(`sessions[]` 의 복기 네 키와 같은 규칙) |
> | 기준 시각 | **KST(UTC+9)**. ①의 「오늘」 = `lesson_sessions.played_at`(date) 가 KST 오늘 · ②의 「오늘 예약」 = `trainer_slots.slot_start` 가 KST 오늘 0시~24시 · ②의 「끝났다」·①②의 「오늘 쓴 복기」 판정은 **서버가 응답을 만드는 시각** 기준 |
> | 계산 시점 | 요청마다 새로 센다(캐시 없음) — 수업을 등록하거나 복기를 쓰면 다음 `/summary` 부터 바로 바뀐다 |

### 8.4 상세(`GET /reviews/:id` · `POST /reviews`)
요약의 `id` · 앵커 3 id · `playedAt` · `title` · `status` · `authorRole` · `visibility` · `publishedAt` · `updatedAt` · `imagePurgeAt` 에 더해:

| 필드 | 타입 | null | 값 · 조건 |
|---|---|---|---|
| `body` | string | **가능** | 3칸 양식은 제목줄(🎯 · 🔥 · 📝)로 나눈 본문 그대로(서버는 나누지 않는다) |
| `source` | string | 아니오 | `app` · `xlsx` · `discord` · `journal_import` |
| `authorDisplayName` | string | 아니오 | 수강생이 쓴 복기 = `pubg_name` → 디스코드 닉 → 「수강생」 · 트레이너가 쓴 복기 = 트레이너 표시명 · **실명 없음** |
| `recipientDisplayName` · `visibilityChangedAt` · `srcFileName` | string | **가능** | **내 복기에만** 값(공유 열람은 늘 null) |
| `createdAt` | string(ISO) | 아니오 | |
| `readOnly` | boolean | 아니오 | true = 공유 열람 · 트레이너가 쓴 복기 → 편집 라우트는 404 |
| `anchorChanges[]` | array | 아니오 | 보낸 뒤 연결 수업을 바꾼 기록(§8.10) `{ fromKind, toKind, fromPlayedAt, toPlayedAt, changedAt }` · 오래된 순 · 최근 20건 · `fromPlayedAt` 은 null 가능(연결 끊긴 · 연결 없던 복기를 이은 경우 — `fromKind=none` 이면 「연결 없음」) · **내 복기에만**(공유 열람 · draft 는 빈 배열) |
| `anchorDetail` | object | **가능** | 요약(§8.3)과 같다 — 공유 열람자는 null(세션 id 를 안 싣는 것과 같은 선) |
| `games[]` | array | 아니오 | `{ id, ord, seqLabel, map, mapRaw, phases:[{ id, ord, phaseFrom, phaseTo, phaseToEnd, headerRaw, lines:[{ ord, text, kind, suggestedKind }], tags, suggestedTags, images:[이미지] }] }` · ord 순 |
| `attachments[]` | array | 아니오 | 페이즈에 붙지 않은 사진(이미지 모양 같음) |
| 이미지 | object | — | `{ id, ord, displayUrl, thumbUrl, originalUrl?, width, height, annotations:[{ authorRole, authorDisplayName, v, shapes, version, mine }] }` · URL 은 **서명 10분**(캐시하지 말고 상세를 다시 부를 때 새 URL) · `originalUrl` 은 **내 복기에만** · **null 가능(PR-2 확정)**: `displayUrl` — 공유 열람인데 표시본이 아직 없을 때(내 복기면 원본 URL 로 대신) · `thumbUrl` — 썸네일이 아직 없을 때(앱은 `displayUrl` 을 쓴다) · `width`·`height` — 서버가 크기를 못 읽었을 때 · `shapes` = **도형 배열**(§8.8) · `v` = 형식 버전(1) · `mine` = 내 레이어 |
| `feedback[]` | array | 아니오 | `{ id, kind, phaseId, lineOrd, verdict, body, trainerDisplayName, dueAt, createdAt, updatedAt }` · `kind` = `comment` · `overall`(1차) · `mark` · `task`(2차) · 공유 열람에도 보인다(복기의 범위를 따른다) |
| `reactions` | object | 아니오 | `{ counts, mine, reactors? }` — `reactors`(`[{ emoji, role, displayName }]`)는 **작성자 본인에게만** |

### 8.5 피드 한 줄(`GET /feed`)
`{ id, authorKey(§8.13), authorDisplayName, authorRole, playedAt(null 가능 · 없으면 publishedAt 을 보인다), publishedAt, gameCount, maps(판 순서 · 중복 제거), tags(확정 태그 많이 쓰인 순 최대 3), reactionCounts, myReactions, hasTrainerComment(총평·코멘트 있음), thumbUrl(첫 사진 썸네일 · 서명 10분 · 없으면 null), excerpt(§8.13 · 글 앞부분 한 줄 · 최대 80자 · 없으면 null) }` — 잔여·결제·담당·세션 id·메모·원본 URL 없음. `nextCursor` = 다음 쪽이 있으면 서명된 문자열(그대로 다시 보낸다) · 끝이면 null.
**`anchorDetail`(2026-10-02 · 반장 요청 · §8.12 와 같은 모양)** — 수업 `{ games }` · 직강 회차 `{ level, courseLevel, unitNo }` · 그 밖 null.
**볼 수 있는 줄에만 값**이다(상세 §8.4 와 같은 선 — 세션 id 를 볼 수 있는 사람): 수강생 피드 = **내 복기만** · 트레이너 피드 = 원장은 전부 · 트레이너는 받는 사람 · 작성자 · 범위 안 수강생(담당 ∪ 최근 90일)의 복기만. **남의 복기는 null** — 화면은 「N판」 · 「n회차」를 빼고 그린다(`gameCount` 를 판수로 쓰지 않는다).

### 8.6 앱 쪽에 필요한 것(반장 인계) · PR-1 에 없는 것
- **앱 응답 가드(`src/lib/portal/guard.ts`) `CONTRACT_KEY_EXCEPTIONS` 에 `unreadFeedback` 추가 필요** — 어간 `fee` 에 걸린다(v2.7 §12 9 의 키 검토에서 빠진 키). 서버 scrub 에는 이 PR 에서 같은 예외를 넣었다. 앱에 없으면 `GET /reviews` · `GET /sessions` 응답에서 가드가 throw 한다.
- 강의 앵커(`course`)는 서버가 받지만 **강의·회차 불투명 id 를 내려 주는 API 는 아직 없다**(강의생 화면 = 3차) — 1차 앱은 `lesson` · `none` · `pending` 만 쓴다.
- **PR-2(§8.8) 앱 쪽**: ① 업로드는 `fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file })` — FormData 금지 ② 그리기 저장의 `version` 은 **마지막으로 받은 값 그대로**(mock 의 `version + 1` 은 로컬 흉내 — 올리는 건 서버) · 새 레이어는 0 · 저장 응답의 `version` 으로 ref 갱신(v2.7 §2.4 구현 지침) ③ 레이어 작성자 키는 계약상 `authorRole`(mock 타입 `authorKind` 와 이름이 다르다) ④ 새 응답 키(`existing` · `v` · `shapes` · `mine`)는 앱 가드 어간에 안 걸린다(확인) ⑤ **앱은 Vercel 함수(`src/app/api/portal/*`)를 거쳐 서버를 부르므로 업로드 본문은 Vercel 함수 요청 한도(4.5MB · Vercel 문서 기준 — 이 세션 환경은 vercel.com 이 막혀 원문 재확인 못 함)에 먼저 걸린다** — 서버 한도 8MB 보다 작다. 2560 리사이즈본(보통 1MB 안팎)은 해당 없음 · 엑셀에서 꺼낸 원본처럼 큰 파일은 앱이 줄여 올리거나(긴 변 2560 · q90) 올리기 전에 안내한다.
- PR-3: 트레이너 포털 복기 라우트(목록 · 상세 · 코멘트·총평 · 읽음 · 피드 · 반응) — 이 절 §8.8 뒤에 붙인다.

### 8.7 시험 (PR-1)
로컬 PostgreSQL 16(정본 SQL 로드 = 운영 §29 와 지문 9/9 같은 판) + PostgREST 12 + `student-portal.cjs` + `review-api.cjs`(서버의 `sb*` 헬퍼·`limit()` 원문 그대로) · 가짜 픽스처 · PR-1 126항목: 게이트·세션 · 후보(비활성 제외·기본값) · 만들기(existing · 남의 수업 · 강의 출석 대조 · 원시 id 거부 · 추가 키 거부) · 수정·길이·앵커 잠금 · 판·페이즈 CRUD·순서·한도·트리거 태그 검사 · 보내기(범위 필수·group 거부·마지막 값·엑셀 private·받는 사람 규칙·멱등) · `/sessions` 넷 · 피드(범위 C안 · 태그 OR · 맵 · 커서 27건 · 위조 커서) · 공유 상세 가림 · 반응(멱등 · 작성자만 반응자) · 안 읽음 → 열람 → 읽음 · 범위 변경(단건·일괄 skipped) · draft 삭제(파일 먼저) · 숨김(404 · 목록·피드 제외 · 수업 재작성 409) · 트레이너 작성 이관 복기(범위만) · **모든 응답 본문에 실명 0** · scrub 걸림 0.
**계약 보강 D 7항목 추가(2026-09-26 · 합 310/310)** — `reviewDueToday`: 오늘 수업에 복기 없음 = true · 있음 = false · 끝난 예약만 있어도(등록 전) true · 안 끝난 예약은 false · 오늘 복기를 쓰면 사라짐 · 기존 `/summary` 키 유지.

**계약 보강 B 8항목 추가(2026-09-26 · 합 303/303 · 로컬 PostgreSQL 16 + PostgREST 12.2.3 · Node 22 · `sharp` 0.35.4)** — `defaultVisibility` null(보낸 적 없음 · 후보 없음 응답 모양) · 마지막 보낸 범위 = 뒤이은 범위 생략 보내기 값 · 엑셀 출처 private 도 셈 · `group` → private · 숨긴 복기도 셈 · 트레이너가 쓴 이관 복기 제외(두 번) · 지우면 다시 null.
**PR-2 87항목 추가(합 213 · 운영 판본 Node 22 + `sharp` 0.35.4 에서 213/213 · 첫 배포 판본 Node 18.20.8 + 0.34.5 에서도 213/213)** — 가짜 Storage(메모리) · 합성 사진: 올리기(경로 §3.2 · bytes · sha256 · 표시본 1600 · 썸네일 320 WebP · EXIF 방향 6 → 600×800 · 거짓 Content-Type 은 실제 형식으로 · 작은 사진 안 키움 · ord 지정·충돌 시 맨 뒤) · 재시도 existing · sha 머리 불일치 · gif·가짜 png·image/* 아님·빈 본문 거부 · 8MB 초과·머리만 큰 png 413 · 다른 복기 페이즈·남의 복기·트레이너 이관 복기·숨긴 복기 404 · 보낸 복기 추가 · 페이즈 4 · 복기 60 · 월 200장·1GB · 원본 올리기 실패 = 503(행·파일 안 남음) · 표시본 실패 = 원본 대신 → 다음 조회 때 다시 만들기 · 그리기(0→1→2 · 옛 버전·없는데 3 = 409 · 키·v·본문 키·version 형식 400 · 도형 301 · 본문 256kb JSON 413 · 깨진 JSON 400 · 상세·DB 모양) · 공유 열람(원본 URL 없음 · mine false · 그리기·삭제 404 · 피드 썸네일) · 자리 행 404·상세 제외 · 사진 삭제(파일 3 · 행 · 레이어) · 초안 사진 정리(드라이런 = 기록만 · 알 수 없는 env = 드라이런 · 파일 실패 복기는 남김 · 삭제 · 글·판·페이즈 남음 · 보낸 복기 제외 · 하루 지난 자리 행 · 상한 200장 → 180장 capped · 로그 형식·경로/이름 없음).

### 8.8 사진 · 그리기 · 초안 사진 정리 (PR-2 · 2026-09-25)
**올리기** `POST /reviews/:id/images?phaseId=&ord=`

| 항목 | 규칙 |
|---|---|
| 본문 | 사진 1장 **raw 바이너리**(multipart 아님). `Content-Type` 은 `image/*` 여야 받는다(아니면 400 `image_type`) · 실제 형식은 서버가 파일 앞 바이트로 정한다 — **png · jpeg · webp 만**(gif · heic · avif · svg 등 400 `image_type`) |
| 크기 | 8MB(8,388,608바이트) 초과 413 `image_too_large` · 가로×세로 5천만 화소 초과 413 `image_too_large`(서버 안전 한도) · 앱은 새 사진을 긴 변 2560 으로 줄여 올린다(v2.7 §8.1) |
| 자리 | `phaseId` = 그 복기의 페이즈(다른 복기의 페이즈 404 · 깨진 값 400 `invalid_body`) · 없으면 첨부(`attachments[]`). `ord` 1~999 = 그 자리가 비었으면 그 순서, 차 있으면 맨 뒤 · 없으면 맨 뒤 |
| 재시도 | 같은 자리(같은 페이즈 또는 첨부)에 **같은 파일(sha256)** 이 이미 있으면 새로 만들지 않고 그 사진 + `existing:true` — 응답을 못 받고 다시 보내도 두 장이 되지 않는다. 헤더 `X-Image-Sha256`(hex 64)은 선택 · 보내면 서버 계산값과 달라 400 `invalid_body` |
| 한도 | 페이즈당 4장 · 복기당 60장(첨부 포함) → 400 `review_limit_images` · 수강생 월 200장 · 1GB(KST 달 · 올린 원본 크기) → 400 `review_limit_month` |
| 권한 | 내가 쓴 복기만(보낸 뒤에도 추가 가능) — 남의 복기 · 트레이너가 쓴 이관 복기 · 숨긴 복기 404 `review_not_found` |
| 응답 | `{ image: 이미지(§8.4), existing }` — 표시본(WebP 긴 변 1600)·썸네일(WebP 긴 변 320)은 서버가 만든다(작은 사진은 키우지 않는다 · EXIF 방향 반영 · `width`·`height` 는 보이는 방향 기준). 만들기에 실패하면 `displayUrl` = 원본 URL · `thumbUrl` null → 다음 상세 조회 때 서버가 한 번 다시 만든다. 복기 `updatedAt` 이 바뀐다 |

**삭제** `DELETE /images/:id` → 204 — 파일 3개(원본·표시본·썸네일)를 먼저 지우고 사진 행 · 그 사진의 그리기 레이어도 함께. 내 복기의 사진만(아니면 404) · 복기 `updatedAt` 이 바뀐다.

**그리기** `PUT /images/:id/annotation` `{ version, shapes, v? }` → `{ version }`
- 레이어 = 사진 1장 × 작성자 1명. 이 라우트는 **내 레이어만 통째로** 바꾼다(부분 수정 없음 · 남의 레이어는 못 건드린다). 그릴 수 있는 사진 = **내가 쓴 복기의 사진**(공유 열람 · 트레이너가 쓴 이관 복기 404).
- `version` = 내가 마지막으로 받은 **내 레이어 버전**(상세 `annotations[]` 의 `mine:true` 항목 · 레이어가 아직 없으면 **0**). 서버 값과 다르면 409 `annotation_conflict` → 앱은 「다른 기기에서 그린 내용이 있어요」 안내 뒤 상세를 다시 불러온다(v2.7 §2.4). 성공하면 새 버전(새 레이어 = 1 · 있던 레이어 = +1) — 다음 저장에 그 값을 싣는다.
- `shapes` = **도형 배열**(좌표 = 이미지 기준 0~1) · `v` 는 생략 또는 1. 종류별 키가 정확히 아래 목록이어야 한다(빠지거나 더 있으면 400 `invalid_body` — 모르는 키가 상세 응답 가드를 깨지 않게 저장 전에 막는다) · `id` 영문·숫자·`_`·`-` 1~32자(레이어 안 중복 400) · 도형 300개 · 펜 1개 점 1000개 · 레이어 점 합계 8000개 · 글 200자를 넘으면 400 `review_too_long` · 요청 본문 256kb 초과 413 `review_too_long`.
- 레이트리밋 `reviewAnnot` 60/분(앱 저장 디바운스 2초) · 복기 `updatedAt` 이 바뀐다.

| `t` | 키(`id`·`t` 외) | 값 |
|---|---|---|
| `pen` | `pts` `color` `width` | `pts` = `[[x,y], …]` 1~1000점 |
| `arrow` | `from` `to` `color` `width` | `from`·`to` = `[x,y]` |
| `ellipse` | `cx` `cy` `rx` `ry` `color` `width` | `rx`·`ry` 0~2 |
| `rect` | `x` `y` `w` `h` `color` `width` | `w`·`h` 음수 가능(-2~2 · 거꾸로 끈 사각형) |
| `text` | `x` `y` `text` `size` `color` | `text` 1~200자 · `size` 0 초과 0.5 이하(이미지 대비 비율) |
| `number` | `x` `y` `n` `color` | `n` 정수 1~999 |

공통: 좌표 -1~2(앱은 0~1 로 자른다 · 여유) · `color` = `#rgb` 또는 `#rrggbb` · `width` 0 초과 32 이하. 저장 형식은 `{ v:1, shapes:[…] }` 이고 상세는 `v`·`shapes` 로 풀어서 내린다(PR-1 표기의 `shapes` 를 **도형 배열**로 확정).

**초안 사진 정리(서버 일일 작업 · 설계 §3.7)** — 보내지 않은 복기(draft)를 **마지막 수정 뒤 90일** 두면 그 복기의 사진(+그리기 레이어)을 지운다. 글·판·페이즈·줄·태그는 남는다 · 보낸 복기는 대상이 아니다 · 목록의 `imagePurgeAt` 이 그 날이다(사진·그리기·판·페이즈 수정이 날짜를 미룬다). **배포 뒤 처음 2주는 드라이런**(지울 목록만 기록 · 아무것도 안 지운다) → 오너가 기록을 본 뒤 실제 삭제를 켠다(env `REVIEW_DRAFT_SWEEP=delete`). 앱은 정리 14일 전(76일째)부터 「n일 뒤 사진 정리」 배지(v2.7 §8.5) — 알림(DM)은 2차.

### 8.9 트레이너 포털 복기 (PR-3 · 2026-09-25)
베이스 `/api/trainer-portal` — 게이트·세션·오류 형태는 §1·§2 그대로(`requireTrainer` · 응답은 §4 scrubTrainer). 레이트리밋은 수강생 복기와 같은 키(`reviewRead` 120/분 · `reviewWrite` 120/분 · `reviewReact` 60/분). **권한 없음 · 숨김 · 초안 · 없음은 전부 404 `review_not_found`**(403 없음 — 게이트·세션 오류만 §1.1 그대로). 본문 파서 오류도 계약 코드(413 `review_too_long` · 400 `invalid_body`).

**볼 수 있는 복기**(설계 §4 · 보낸 복기만)
| 누가 | 무엇 |
|---|---|
| 받는 트레이너 · 범위(§3) 안 수강생의 트레이너 · 오너 | 보낸 복기 전체 필드(세션·강의 id · 원본 사진 URL · 받는 사람 · 파일명) |
| 활성 트레이너 전원 | 공개 범위 「수강생 전체」(`visibility=students`) 복기 — 공개 열람 필드(세션·강의 id null · 원본 URL 없음 · 받는 사람·파일명 null) |
| 아무도 | 수강생 초안(draft) · 숨긴 복기(오너 확인은 SQL) |

답(`canReply`) = **받는 트레이너 · 오너**. 나머지는 읽기·반응만(앱 안내 「답은 받는 트레이너가 해요」).

| 라우트 | 본문 | 응답 · 규칙 |
|---|---|---|
| `GET /reviews?days=30&status=published` | | `{ reviews:[요약] }` — 받는 트레이너가 나 ∪ 범위 안 수강생의 **보낸** 복기(공개분은 `/feed`) · 숨김 제외 · 보낸 시각 최신순 · 최대 200 · `days` 1~365(기본 30 · **보낸 시각** 기준 · 범위 밖 값은 기본값) · `status` 는 `published` 만(다른 값 400 `invalid_body` · 트레이너 초안은 2차) |
| `GET /reviews/:id` | | `{ review: 상세 }` — 수강생 상세(§8.4) 구조 + 아래 트레이너 필드 · 열면 읽음 기록 |
| `POST /reviews/:id/feedback` | `{ kind, phaseId?, body }` | `{ feedback }` — 받는 트레이너·오너만(아니면 404) · **1차 `kind` = `comment`**(`phaseId` = 그 복기의 페이즈 · 필수) · **`overall`**(총평 · `phaseId` 없음) · `body` 1~4000자(앞뒤 공백 제거 · 공백뿐 400 `invalid_body` · 초과 400 `review_too_long`) · `mark`·`task`·`lineOrd`·`verdict`·`dueBookingId` 는 **2차**(지금 보내면 400 `invalid_body`) |
| `PUT /feedback/:id` | `{ body }` | `{ feedback }` — **내 답만**(오너도 남의 답은 404) · 본문만 바뀐다(종류·페이즈 그대로) · `updatedAt` 갱신 |
| `DELETE /feedback/:id` | | 204 — 내 답(오너는 누구 답이든) |
| `GET /feed?tag=&map=&days=&author=&cursor=` | | 수강생 `/feed`(§8.2 · §8.5)와 같은 필터·커서 · **활성 트레이너 전원** · 항목의 작성자 = `authorDisplayName`(이름) + `authorPubgName` · `days` 365 · all · `author` · `authorKey` · `best` · `excerpt` 도 같다(§8.13) |
| `POST /reviews/:id/reactions/:emoji` · `DELETE …` | | `{ reactionCounts, myReactions }` — 볼 수 있는 보낸 복기에만 · 이모지 6개(§8.2) · **반응만으로는 `awaitingReply` 가 풀리지 않는다**(답 = comment·overall) |

**요약(목록 한 줄)** — 수강생 요약(§8.3)의 `id` · `anchorKind` · `sessionId` · `courseId` · `courseSessionId` · `playedAt` · `title` · `status`(늘 `published`) · `authorRole` · `gameCount` · `imageCount` · `hasFeedback` · `updatedAt` · `publishedAt` · `visibility` · `reactionCounts` 에 더해:
| 필드 | 타입 | null | 값 |
|---|---|---|---|
| `authorDisplayName` | string | 아니오 | 쓴 사람 — 수강생 = 이름 · 트레이너 작성분 = 트레이너 이름 |
| `authorPubgName` | string | 가능 | 쓴 수강생의 배그 닉 · 트레이너 작성분 null |
| `studentDisplayName` · `studentPubgName` | string | 이름 아니오 · 닉 가능 | 그 복기의 수강생 — 과제 기한 후보(`GET /slots` 의 `bookings[].studentDisplayName`)와 맞춰 볼 때 쓴다 |
| `recipientDisplayName` | string | 가능 | 받는 트레이너 이름 |
| `isRecipient` | boolean | 아니오 | 내가 받는 트레이너 |
| `unread` | boolean | 아니오 | 내가 연 적 없음 ∨ 연 뒤에 수강생이 고침(`updatedAt` > 읽은 시각 · 답·반응은 `updatedAt` 을 바꾸지 않는다) |
| `awaitingReply` | boolean | 아니오 | 내가 받는 트레이너 ∧ 내 답(comment·overall) 0건 — 「답 기다려요」 묶음(오래된 순 정렬은 앱) |
| `replyDueAt` | null | 늘 null | 답 기한 자리 — 오너 결정 대기(컬럼 없음) |
| `myReactions` | string[] | 아니오 | 내가 누른 이모지 — 「👍 한 번 탭」 토글 판단 |

**상세**(수강생 상세 §8.4 에 더하거나 달라지는 것)
| 필드 | 값 |
|---|---|
| `authorDisplayName` · `authorPubgName` · `studentDisplayName` · `studentPubgName` · `isRecipient` · `replyDueAt` | 요약과 같다 |
| `canReply` | 답 입력을 보여 줄지(받는 트레이너 · 오너) |
| `readOnly` | 늘 true(내용 편집은 수강생 · 트레이너 작성 복기는 2차) |
| `feedback[]` | `{ id, kind, phaseId, lineOrd, verdict, body, trainerDisplayName, dueAt, createdAt, updatedAt, mine }` — `mine` = 내 답(고치기·지우기) · 수강생 응답에는 `mine` 키가 없다 |
| `reactions.reactors[]` | 누가 눌렀는지 `{ emoji, role, displayName }` — 모든 트레이너에게 · 수강생 반응자 = 이름 |
| 사진 | 받는 사람·범위·오너면 `originalUrl` 포함 · 공개 열람자는 표시본·썸네일만 · `annotations[].authorDisplayName` 수강생 레이어 = 이름 · `mine` = 내 레이어(트레이너 그리기는 2차) |

**시험** — 통합 82항목 추가(합 295 · 로컬 PostgreSQL 16 + PostgREST 12 + trainer-portal · 트레이너 3명: 담당·받는 사람 / 오너 / 담당 없는 활성 트레이너 + 비활성 1명): 게이트·세션(`not_staff` · 수강생 세션 `scope_denied`) · 목록 범위(수신 ∪ 범위 · 초안·숨김 제외 · 오너 · 빈 목록) · 안 읽음 → 상세 열람 = 읽음 · 답 대기(반응으로는 안 풀림 · 답 → 풀림 · 답을 지우면 다시) · 공개 열람자(원본 URL·받는 사람·세션 id 없음 · 반응자 보임 · 답 404) · 숨김은 오너도 404 · 답 검증(comment phaseId 필수 · 다른 복기 페이즈 · 원시 id · overall 에 phaseId · mark·task = 2차 · 4000자 · 빈 본문 · 추가 키 · 깨진 JSON) · 고치기·지우기 권한 · 수강생 쪽(새 답 = 안 읽음 · 상세에 `mine` 없음) · 트레이너 피드(이름 + pubg_name · 커서) · 수강생 피드는 그대로(pubg 만 · `authorPubgName` 없음) · scrubTrainer 503 없음 · **수강생 응답 실명 0**(트레이너 응답은 따로 모은다). 단위 3개 추가(합 44): 트레이너 안 읽음 · 답 본문 모양 · 과제 기한 검사(2차용).

상세의 `anchorChanges[]`(§8.10)는 전체 필드를 보는 트레이너(받는 트레이너 · 범위 · 오너)에게만 값이 있다 — 공개 열람자는 빈 배열.

**트레이너 앱 인계(1차)**: 목록 「답 기다려요」 묶음 = `awaitingReply` · 줄마다 👍 한 번 탭 = `POST …/reactions/👍`(`myReactions` 에 있으면 `DELETE`) · 상세 답 입력은 `canReply` 일 때만(아니면 「답은 받는 트레이너가 해요」) · 페이즈 코멘트 = `comment` + `phaseId` · 총평 = `overall` · 「공개」 탭 = `GET /feed` · 이름 옆 배그 닉 = `*PubgName`(null 이면 이름만).

### 8.10 보낸 복기의 연결 수업 바꾸기 (2026-09-30 · 오너 지시 · §44)

**반장 계약 한 줄**: `PUT /api/student-portal/reviews/:id { anchorKind:"lesson", sessionId }` — 보낸 복기도 된다 · 내 수업만(남의 수업 400 `anchor_student_mismatch` · 이미 복기가 있는 수업 409 `anchor_taken`) · 받는 트레이너는 새 수업 트레이너로 자동 변경 · 답이 달린 뒤면 서버가 답한 트레이너에게 DM · 상세에 `anchorChanges[]` · 응답 = 요약(§8.3 · 새 `playedAt`).

| 항목 | 규칙 |
|---|---|
| 누가 | 복기를 쓴 수강생 본인(내가 쓴 · 숨기지 않은 복기 — 아니면 404 `review_not_found`) |
| 무엇을 | 보낸 복기(수업 · 직강 · 연결 없음)를 **내 수업 · 내 직강 회차**로(§8.12 · 2026-10-01 넓힘 — 종전은 수업 → 수업만). 자유 기록으로 떼기는 안 된다(409 `review_not_draft`) |
| 트레이너 답 전 | 자유롭게 바꾼다 · 알림 없음 |
| 트레이너 답 뒤 | 바꿀 수 있다 · 서버가 **답한 트레이너마다** 디스코드 DM 「📝 연결 수업이 바뀌었어요 — {이름} 복기 {전 날짜} → {후 날짜}」 · 받는 트레이너가 바뀌었으면 「이제 {트레이너} 트레이너가 받아요」 한 줄 더 · DM 실패는 변경을 되돌리지 않는다 |
| 받는 트레이너 | 새 수업의 트레이너로 바뀐다 · 직강 회차면 원장(보내기 규칙과 같다) — 새 트레이너 목록에 「답 기다려요」로 뜨고, 전 트레이너는 범위(§3) 안이면 계속 읽을 수 있다(답은 못 한다) |
| 그대로인 것 | 트레이너 답 · 판 · 페이즈 · 사진 · 그리기 · 반응 · 공개 범위 · 보낸 시각 |
| 바뀌는 것 | 연결 수업(`sessionId` · `playedAt`) · 받는 트레이너 · `updatedAt`(트레이너 목록에 「안 읽음」으로 다시 뜬다) |
| 변경 기록 | 한 번 바꿀 때마다 `review_anchor_changes` 에 한 줄(전·후 종류 · 수업 · 직강 회차 · 날짜 · 받는 트레이너 · 답 유무 · 시각). 바꾸기와 기록은 DB 함수 하나(`relink_review_anchor` · §61 — 종전 `relink_review_lesson` 의 일을 넓힌 것)라 **같이 되거나 같이 안 된다**. 오너가 SQL 로 고친 것도 같은 표에 남는다(`changed_by = owner`) |
| 상세 표시 | `anchorChanges[]` = `{ fromKind, toKind, fromPlayedAt, toPlayedAt, changedAt }`(§8.4) — 종류 = `lesson` · `course` · `none`(§61 전 기록은 `lesson`) · 작성자 본인 · 전체 필드를 보는 트레이너에게만 |
| 같은 수업을 다시 보내면 | 아무것도 안 바뀐다(기록 · DM 없음 · 응답은 현재 요약) |
| draft | 종전 그대로(무엇으로든 바꾼다 · 기록 · DM 없음) |

**앱 쪽(반장)**: 보낸 복기 상세에 「연결 수업 바꾸기」 → 수업 고르기(`GET /sessions` 의 `sessions[]` · `courseSessions[]` 중 `hasReview=false` · §8.12) → 위 `PUT`. 답이 있는 복기(`hasFeedback`)면 확인창에서 「트레이너에게 알림이 가요」를 먼저 보여 준다. 409 `anchor_taken` = 그 수업엔 이미 복기가 있다.

### 8.11 디스코드에서 옮겨온 복기 (2026-10-01 · 어플 9/30 「1순위」 · §57 · 서버 반영)

**반장 계약 한 줄**: 목록 · 상세에 `source`(`discord` = 「디스코드에서 옮겨온 기록」) · `publicAt`(공개 대기 끝 시각 · 없으면 null) — 옮긴 복기는 7일 동안 「나와 트레이너만」이다가 그 시각에 서버가 「수강생 모두」로 바꾼다 · 그 사이 수강생이 범위를 고르면(「나와 트레이너만」 그대로여도) `publicAt` 이 null 이 되고 그 선택이 남는다 · 트레이너 「답 기다려요」에는 안 뜬다 · 수강생 목록은 기간(`days`)과 상관없이 옮긴 복기를 늘 싣는다 · 트레이너 메모(「수강생 메모」)는 아래 모양으로 다음 PR.

| 항목 | 규칙 |
|---|---|
| 무엇이 옮겨지나 | 트레이너 서버(현태 · 준구 · 무리 강의)의 수강생 피드백 채널 글. 수강생 글 = 수강생 복기 · 트레이너 글 = 그 복기의 답(`feedback[]` · `kind=overall`) · 앞선 수강생 글이 없는 트레이너 글 = 트레이너가 쓴 복기(`authorRole=trainer`) · 사진 = `attachments[]`(트레이너 답 사진은 `uploadedByRole=trainer`) · 영상 · 파일은 옮기지 않는다 |
| 시각 | `createdAt` · `publishedAt` · `updatedAt` · 답의 `createdAt` = **디스코드에 쓴 원래 시각**(목록이 원래 순서대로 섞인다) |
| 제목 · 연결 | `title` = 「9/14 수업」(강의 채널은 「9/14 강의」) · 그 날짜에 그 트레이너 수업 기록이 정확히 1건이면 `anchorKind=lesson`(`playedAt` 있음) · 아니면 `none`(자유 기록 모양 · 수강생이 내 수업 · 내 직강 회차로 이을 수 있다 — §8.10 · §8.12) |
| 목록 추가 키(§8.3 · 수강생 · 트레이너 둘 다) | `source` string · 아니오 · `app` · `xlsx` · `discord` · `journal_import` / `publicAt` string(ISO) · **가능** · 공개 대기 중이면 그 끝 시각 · 아니면 null |
| 상세 추가 키(§8.4) | `publicAt` — 본인 · 전체 필드를 보는 트레이너에게만(공유 열람자는 null) · `source` 는 종전부터 있다 |
| 공개 대기 | `visibility=private` + `publicAt` 있음 = 「나와 트레이너만 · {publicAt} 에 수강생 모두에게 보여요」. 그 시각이 지나면 서버(10분 틱)가 `visibility=students` · `publicAt=null` 로 바꾼다 |
| 옮길 때 고른 공개 시점(2026-10-03 · 새 키 없음) | 옮기는 요청마다 오너가 고른다 — 7일 대기(위) · **대기 없이 「나와 트레이너만」**(`private` · `publicAt=null` — 일반 비공개 복기와 같다) · **처음부터 「수강생 모두」**(`students` · `publicAt=null` — 앱에서 「수강생 모두」로 보낸 복기와 같다 · 오너 10/3 「그냥 바로 공개로 넣어」). 앱은 종전 키(`visibility` · `publicAt` · `source`)만 보면 된다 |
| 수강생이 고르면 | `PUT /reviews/:id/visibility`(단건) · `PUT /reviews/visibility`(일괄)에 **지금과 같은 `private` 을 보내도** 대기가 풀린다(`publicAt=null` · 「나와 트레이너만」 고정). 단건 응답에 `publicAt: null` 이 붙는다 · 일괄은 대기가 풀린 것도 `updated` 로 센다 |
| 트레이너 목록 | 옮긴 복기는 `awaitingReply=false`(답 기다려요 아님) · 옮길 때 수강생 · 받는 트레이너가 **읽은 것으로** 넣는다(안 읽음 · 새 답 표시가 한꺼번에 뜨지 않게) — 옮긴 뒤에 새로 단 답은 종전처럼 안 읽음이 된다 |
| 수강생 목록 창 | `GET /reviews?days=` 는 종전대로 수정 시각 기준이지만 **`source=discord` 는 창과 상관없이 늘 싣는다**(4~6월 글도 앱에 있어야 한다 · 어플 9/30) |
| 앱 표시(제안 · 문구는 앱 몫) | `source=discord` 카드에 작은 표시 「디스코드에서 옮겨온 기록」 · 대기 중이면 상세 상단에 「{M/D}에 수강생 모두에게 보여요」 + 칩 「나와 트레이너만」(누르면 위 `PUT` · private) |

**트레이너 메모(「수강생 메모」 · 다음 PR · 모양 먼저)** — 트레이너 개인 노트 채널(현태)의 글은 수강생 복기로 옮기지 않고 트레이너 앱 메모로 옮긴다(트레이너 · 원장만 · 수강생 앱에는 없다). 채널 읽기 권한을 오너가 봇에 준 뒤 옮긴다.

`GET /api/trainer-portal/students/:id/notes` → `{ "notes": [{ "id", "body", "writtenAt", "source", "authorDisplayName" }] }` — `id` 불투명 · `source` = `discord` · `app` · 최신순 · 그 수강생을 볼 수 있는 트레이너(§9.14 범위) · 원장만(아니면 404) · 키 이름에 `memo` 를 쓰지 않는다(응답 가드 어간) · 쓰기(`POST`)는 그다음.


### 8.12 직강 회차 연결 · 「0판」 자리 (2026-10-01 · 어플 전달 「직강 · 원장 데이터 구멍」 · 오너 10/1 전수 검사 · §61)

**반장 계약 한 줄**: `GET /sessions` 에 `courseSessions[]`(직강 출석 회차) · 수업 고르기에 레슨과 같이 보이고 고르면 `{ anchorKind:"course", courseId, courseSessionId }` → 받는 사람 = 원장 · 보낸 「연결 없음」 · 직강 복기도 `PUT /reviews/:id` 로 내 수업 · 내 직강 회차에 다시 잇는다 · 요약 · 상세에 `anchorDetail`(수업 = 판수 · 직강 = 반 · 회차 · 연결 없음 = null → 「수업 연결 전」) · `gameCount` 는 판 기록 수라 「N판」 표시에 쓰지 않는다.

`GET /api/student-portal/sessions` — 최상위에 `courseSessions[]` 가 붙는다(`sessions[]` 는 그대로 · 레슨이 하나도 없어도 `{ sessions: [], courseSessions: [...] }`):

```json
"courseSessions": [
  { "courseSessionId": "…", "courseId": "…", "heldOn": "2026-09-29", "startTime": "19:00", "level": "중급반", "courseLevel": "intermediate",
    "unitNo": 2, "trainerDisplayName": "원장", "hasReview": false, "reviewStatus": null, "unreadFeedback": false, "reviewDue": false } ]
```

| 키 | 타입 | null | 뜻 |
|---|---|---|---|
| `courseSessionId` · `courseId` | string | 아니오 | 불투명 `csession` · `course` — `POST /reviews` · `PUT /reviews/:id` 의 `courseSessionId` · `courseId` 에 그대로 보낸다 |
| `heldOn` · `startTime` | date · `HH:MM` | 시작 시각 **가능** | 회차 날짜 · 시작 시각(없으면 null) |
| `level` · `courseLevel` | string | `courseLevel` **가능** | 강의 반(`중급반` …) · 반 키(`beginner` · `intermediate` · `advanced` · 개인강의 · 기타는 null) |
| `unitNo` | number | **가능** | 그 강의의 몇 회차(날짜 없이 확인한 몫 · 이관 묶음을 먼저 센 뒤 날짜 순으로 더한 값 · 0.5 회차면 소수) |
| `trainerDisplayName` | string | 아니오 | 진행 트레이너(회차 → 강의 담당 · 없으면 「원장」) |
| `hasReview` · `reviewStatus` · `unreadFeedback` · `reviewDue` | | | `sessions[]` 의 같은 이름 넷과 같은 뜻(§8.3 끝) — 복기 모듈이 꺼져 있으면 키가 없다 |

- 들어가는 회차: 내 강의(취소 · 환불 강의 제외)의 출석 중 `done` · 회차 취소 아님 · **이관 묶음 아님**(시트 이관 · 사진 재집계는 날짜가 실제 수업일이 아닐 수 있다) · 최근부터.
- 수업 고르기(새 복기 · 보낸 복기 다시 잇기)는 `sessions[]` 와 `courseSessions[]` 를 날짜로 섞어 보여 주면 된다. 직강 줄 표시 예: 「9/29 중급반 2회차 · 원장」.
- 홈 「오늘 수업 복기」 카드(`/summary` `reviewDueToday`)는 **이번에 바꾸지 않았다** — 직강 회차는 넣지 않는다(필요하면 따로 요청).

**보낸 복기 다시 잇기**(§8.10 넓힘) — `PUT /reviews/:id { anchorKind, sessionId | courseId+courseSessionId }`

| 지금 연결 | → 내 수업(`lesson`) | → 내 직강 회차(`course`) | → 자유 기록(`none`) |
|---|---|---|---|
| 수업 | ✅(§44 종전) | ✅ | 409 `review_not_draft` |
| 직강 회차 | ✅ | ✅ | 409 |
| 연결 없음(자유 기록 · 디스코드 이관 `none`) | ✅ | ✅ (복기 #19 사례) | 409(같은 값도) |

- 받는 사람: 수업 = 그 수업 트레이너 · 직강 회차 = 원장(`staff.role=owner` · 보내기 규칙과 같다). 답이 달린 뒤면 답한 트레이너마다 DM —
  「📝 연결 수업이 바뀌었어요 — {이름} 복기 연결 없음 → 9/29 직강」(수업 = 「9/29」 · 직강 = 「9/29 직강」 · 연결 없음 = 「연결 없음」).
- 남의 회차 · 출석하지 않은 회차 · 취소된 출석 · 취소된 회차 = 400 `anchor_student_mismatch` · 이미 복기가 있는 회차 = 409 `anchor_taken` · 같은 대상이면 아무것도 안 바뀐다.
- 변경 기록 · 상세 `anchorChanges[]` 에 `fromKind` · `toKind`(§8.4).

**받는 사람 기본값**(`GET /reviews/recipients` · 연결 없음으로 보낼 때) — 가장 최근 수업(레슨 · 직강 회차)의 트레이너 → 수업 기록 없이 진행 중 강의만 있으면 원장 → 담당.
직강 회차의 「마지막 수업」은 원장 줄의 `lastLessonOn` 으로 보인다 · 판수 조정 행은 수업이 아니다.

**「0판」 자리 — `anchorDetail`**(요약 §8.3 · 상세 §8.4 · 트레이너 목록 §8.9 도 같은 값)

| 연결 | `anchorDetail` | 화면 예 |
|---|---|---|
| 수업 | `{ "games": 5 }` — 그 수업 판수(`lesson_sessions.games`) | 「5판」 |
| 직강 회차 | `{ "level": "중급반", "courseLevel": "intermediate", "unitNo": 2 }` | 「중급반 2회차」 |
| 연결 없음 · 고르기 전 · 연결 끊김 | `null` | 「수업 연결 전」 |

- 점검(10/1): 복기 #4 가 잇는 수업 #237 은 **5판**이다 — 목록 「0판」은 복기에 적은 판 기록(`gameCount`)이 0 이라서였다.
  판수 없이 닫힌 그룹 수업 0건 · 판수 0 인 수업 행 0건(0 이하 4행은 전부 오너 SQL 정정 행 — 수업 아님).

**시험** — `scripts/review-course.test.cjs`(CI `test:deps` · 가짜 PostgREST 위 진짜 라우트 5묶음) · `scripts/ops-status.test.cjs`(회차 번호 · 출석 회차 목록 · 직강 상태) ·
DB 함수 = 운영 DB 되돌림 시험 28항목(`supabase_admin_panel.sql` §61).

### 8.13 피드 기간 넓히기 · 글쓴이로 거르기 · 반응 많은 복기 · 내 목록 사진 · 글 발췌 (2026-10-03 · 반장 요청 · 수강생 앱 #98 뒤 · 발췌 10/4)

**반장 계약 한 줄**: `GET /feed?days=` 에 `365` · `all` · 항목마다 `authorKey` · `author=<authorKey>` 면 기간 전체에서 그 사람 글만 · 커서 없이 부른 첫 쪽에 `best[]`(같은 조건 전체에서 반응 3개 이상 · 많은 순 최대 3) · `GET /reviews` 요약에 `thumbUrl`.
**공개 범위는 그대로다** — 피드 · `best` 는 늘 `visibility=students` · 보냄 · 숨김 아님만 싣는다. 기간 · 글쓴이 · 베스트 어느 것도 이 선을 넓히지 않는다(「나와 트레이너만」 글은 어떤 `days` · `author` 로도 남에게 안 나간다 · 내 비공개 글은 `GET /reviews` 에서만).

| 요청 | 이번에 | 모양 · 이유 |
|---|---|---|
| ① 90일 밖 옛 복기 | **함** | `days` = `30`(기본) · `90` · `365` · `all`(기간 없음) · 그 밖 값은 종전처럼 30. 커서 · 태그 · 맵과 같이 쓴다. 옮겨 온 4~6월 복기를 앱에서 볼 길이 이것뿐이다 |
| ② 글쓴이로 거르기 | **함** | 항목 `authorKey`(string) — 같은 사람이면 늘 같은 값 · 사람이 다르면 다른 값(이름이 같아도) · 트레이너가 쓴 복기는 그 트레이너 값. `author=<authorKey>` = 그 사람 글만 · 기간 전체에서 서버가 거른다(커서 · 태그 · 맵 · 기간과 같이). 모양이 틀리면 400 `invalid_body` · 공개 글이 없는 사람이면 빈 목록 |
| ③ 반응 많은 복기 | **함(첫 쪽 `best[]`)** | 커서 없이 부른 첫 쪽에만 `best: [피드 한 줄]` — 같은 조건(기간 · 태그 · 맵 · 글쓴이)의 **전체**에서 반응 수 합 3 이상 · 많은 순(같으면 최근) 최대 3 · 없으면 `[]`. 다음 쪽(커서)에는 키가 없다. 정렬 자체를 바꾸는 `sort=reactions` 는 **다음에** — 반응 수 순서로 이어 받는 커서는 DB 집계(뷰 · 함수 = DDL)가 있어야 한다 |
| ④ 내 복기 목록 사진 | **함** | `GET /reviews` 요약(§8.3)에 `thumbUrl` — 첫 사진 썸네일 · 서명 10분 · 없으면 null(피드와 같은 규칙). 트레이너 목록은 요청 밖이라 그대로 |
| ⑤ 글 발췌(10/4 추가) | **함** | 피드 항목 · `best[]` 항목마다 `excerpt`(string · null) — 복기 글 앞부분 한 줄 · 최대 80자. 그림 없는 카드가 이름 · 날짜만 보이던 자리(트레이너 앱 #52 · 수강생 앱). 규칙은 아래 「`excerpt` 규칙」 |

- **`authorKey` 는 번호 · 디스코드 id 를 담지 않는다** — 서버 비밀값으로 만든 HMAC 이라 되돌릴 수 없다. ⚠️ 종전 불투명 id(`id` · `courseId` 등)는 「종류:번호」를 base64 로 싣고 서명만 붙인 모양이라 풀면 번호가 보인다 — 그래서 사람을 가리키는 이 키에는 그 방식을 쓰지 않았다.
- `best[]` 항목은 `items` 와 같은 모양이고 같은 복기가 `items` 에도 나올 수 있다(앱은 `id` 로 겹침 처리). 「수강생 전체」 범위 밖이면 `items` · `best` 둘 다 빈 배열.
- 트레이너 피드(`GET /api/trainer-portal/feed`)도 같은 쿼리 · 같은 키다.
- 종전 키 · 순서 · 커서 모양은 그대로다(더하기만). 앱 가드 어간에 걸리는 새 키 없음(`authorKey` · `best` · `thumbUrl` · `excerpt` — 수강생 가드 · 트레이너 가드 둘 다).
- **`excerpt` 규칙**(10/4 · 반장 요청)
  - **출처**: 복기 본문(`body`). 본문이 비어 있으면 페이즈 줄 글(`games[].phases[].lines[].text`)을 판 순서 → 페이즈 순서 → 줄 순서로 이어 붙인 것. 제목(`title`)은 넣지 않는다 — 디코 이관분 제목은 「9/12 수업」 같은 자동 이름이라 카드의 날짜와 겹친다.
  - **줄바꿈**: 줄바꿈 · 탭 · 연속 공백은 공백 한 칸으로 · 앞뒤 공백은 지운다 → 늘 한 줄짜리 문자열. 화면에서 몇 줄로 보일지는 앱이 자른다(2줄 줄임 권장).
  - **길이 상한**: 80자(글자 단위 — 한글 · 영문 · 숫자 · 이모지 모두 1자). 넘으면 앞 79자 + 「…」(U+2026) = 80자. 80자 이하면 그대로(「…」 없음).
  - **비어 있을 때**: `null`(본문도 줄 글도 없을 때). 빈 문자열은 보내지 않는다.
  - 마크다운 기호 · 링크는 고치지 않는다(상세 §8.4 `body` 와 같은 글자).
  - **공개 범위**: 피드 · `best` 는 원래 「수강생 모두」 공개 글만 싣는다 — 발췌도 그 글에서만 나온다. 「나와 트레이너만」 · 숨긴 글 · 보내기 전 글의 내용은 어떤 `days` · `author` · `best` 로도 발췌에 안 나간다. 같은 사람이 상세에서 본문 전체를 이미 볼 수 있는 글이라 새로 드러나는 범위는 없다.
  - **10/4 운영 실측**(읽기만): 공개 글 87건 전부 발췌가 생긴다(디코 이관 82 = 본문 · 앱 5 = 본문 2 · 줄 글 3). 발췌 · 본문 전체 둘 다 수강생 실명(명부 이름 92개 대조) · 전화번호 · 이메일 · 디스코드 id **0건**.
- **규모 한계**(검수 18차 · 10/3 운영 실측) — 글쓴이 찾기(`author=`)와 `best` 후보는 공개 글을 한 번에 2,000건(`FEED_ID_CAP`)까지 달라고 하지만 PostgREST 는 한 번에 주는 행 수(max-rows)에서 **조용히** 자른다. 이 값은 SQL 로 안 보이는 Supabase 플랫폼 설정이고 기본은 1,000 이다(`trainer-portal.cjs` `selectAll` · `public-metrics.cjs` 도 1,000 전제). 10/3 공개 글은 **87건**이고 가장 큰 표도 931행이라 아직 잘린 적이 없다. **공개 글이 1,000건을 넘는 날부터** ① 글쓴이 찾기는 정렬이 없어 어느 1,000건을 볼지 DB 가 정한다 — 그 밖에만 글이 있는 사람은 키를 줘도 빈 목록 ② `best` 는 최근 1,000건 안에서만 고른다(「전체에서」가 깨진다). 태그 · 맵 거르기의 후보 id(`review_phases` · `review_games`)도 같은 상한이다(#496 이전부터). 고칠 때는 글쓴이 찾기 = 쪽 넘김(`selectAll` 모양) · `best` = DB 집계(뷰 · 함수 = DDL · `sort=reactions` 와 같이).

```json
GET /api/student-portal/feed?days=all&author=a_Xk3…
{
  "items": [
    { "id": "…", "authorKey": "a_Xk3…", "authorDisplayName": "에임장인", "authorRole": "student",
      "playedAt": null, "anchorDetail": null, "publishedAt": "2026-05-12T11:02:00Z", "gameCount": 0, "maps": [], "tags": [],
      "reactionCounts": { "👍": 4 }, "myReactions": [], "hasTrainerComment": false, "thumbUrl": null,
      "excerpt": "2판 다 3페이즈에서 자기장 끝에 걸려 급하게 차로 들어가다 측면을 맞았어요. 다음엔 능선 따라 미리 걸어서 들어가 보기로 했고 교전은 엄폐물…" }
  ],
  "nextCursor": "…",
  "best": [ /* 같은 모양 최대 3 — 커서 없이 부른 첫 쪽에만 */ ]
}
GET /api/student-portal/reviews → { "reviews": [ { …요약 §8.3…, "thumbUrl": "https://…(10분)" | null } ] }
```

**시험** — `scripts/review-course.test.cjs`(진짜 라우트 · 가짜 PostgREST): 90일 밖 공개 글이 `365` · `all` 에서 보이고 `30` · `90` 에선 안 보임 / 비공개 글은 어떤 `days` · `author` 로도 남의 피드 · `best` 에 안 나옴 / 이름이 같은 두 수강생의 `authorKey` 가 다르고 `author` 로 한 사람 글만 / 트레이너 피드도 같은 거르기 / `best` 가 첫 쪽 밖의 복기까지 보고 3개 이상만 / `best` 는 최대 3 · 반응 수가 같으면 최근 것 먼저(3개 이상 5건 중 3) / 글쓴이가 지운(숨긴) 공개 글은 피드 · 기간 · 글쓴이 · `best` · 트레이너 피드 어디에도 없고 상세 404 / 내 목록 `thumbUrl` / `excerpt` — 줄바꿈 한 칸 · 80자 넘으면 79자 + 「…」(이모지 1자) · 본문 없으면 줄 글(판 → 페이즈 → 줄 순) · 글이 없으면 null · `best` 항목에도 / 「나와 트레이너만」 · 숨긴 글 · 보내기 전 글에 넣은 표식 글자가 남의 피드 · 내 피드 · 글쓴이 · `best` · 트레이너 피드 응답 어디에도 안 나옴. 「최대 3」 · 동점 순서 · 숨김 조건은 하나씩 지워 보면 해당 시험이 깨지는 것까지 확인했다(검수 18차 구멍 2곳).

---

# 9. 10/1 전환 계약 (2026-09-28 · 반장 선행 인계)

오너 지시 2026-09-28: **계약을 구현보다 먼저 넘긴다.** 아래는 서버가 만들기 전에 확정한 모양이라
반장이 화면을 동시에 만들 수 있다. 서버 구현이 이 모양과 달라지면 **이 문서를 먼저 고치고** 알린다.

각 절 머리의 **[OK 대기]** 는 판수·결제 계산이 바뀌어 오너 「OK」를 받아야 실행되는 부분이다.
계약 자체는 확정이고, OK 가 늦어도 앱 작업은 이 모양으로 진행하면 된다.

> **2026-09-30 오너 OK · 운영 배포(#409 · 머지 6f08dba · 10:14 KST)** — 켜진 순서 §9.1 → §9.2(잔여 표시까지) → §9.4 → §9.5.
> **2026-09-30 11:0x KST §9.2 예약 판정도 트레이너별로 켰다**(§42b · 반장 수강생 앱 트레이너별 잔여 운영 확인 뒤).
> **§9.7 잠금은 보류**(오너 9/30) — 트레이너 앱 「수업 기록하기(예약 없이)」·「판수 조정 요청」이 운영에 나간 날
> 레슨 · `/판수정정` 을 함께 켠다. 그때까지 `/수업등록` · `/판수정정` 은 지금처럼 쓴다.

## 9.1 「완료」 확장 — 그룹 판수 입력 · 시간 달라짐 ✅ **운영 (2026-09-30 · #409)**

10/1 에 `/수업등록` 을 잠그면 **그룹 판수를 넣을 곳이 사라진다.** 그래서 이게 맨 앞이다.

**POST /bookings/:id/complete** — body 가 생긴다(종전 body 없음).

```json
{ "games": 7, "playedAt": "2026-09-28" }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `games` | 그룹 **필수** · 개인 선택 · 상담 **보내지 않음** | 실제 진행 판수. 1~50 정수 |
| `playedAt` | 선택 | 실제 수업 날짜(`YYYY-MM-DD`). 생략하면 슬롯 날짜(KST) |

- **개인**에서 `games` 를 생략하면 **예약이 잡은 판수 그대로**(60·90·120분 = 5·8·10판) — 종전과 같다.
- **개인**에서 `games` 를 보내면 그 값으로 기록한다. 「1시간 잡았는데 40분만 했다」 같은 경우다.
- **그룹**은 `games` 가 **필수**다. 이게 10/1 이후 그룹 판수의 **유일한 입구**다.
  없으면 400 `games_required` 이고 **예약은 닫히지 않는다** — 판수 입력칸을 띄우고 다시 보내면 된다.
  ⚠️ 판수 없이 닫아 버리면 다시 들어올 길이 없어서 이렇게 막았다(다시 누르면 `registration_missing` ·
  `/수업등록` 은 잠김). **앱은 그룹 「완료」를 누를 때 판수를 먼저 묻는 게 좋다.**
- **상담(레벨 테스트)**은 `games` 를 **보내지 않는다** — 보내면 400 `invalid_body`.
  판수를 쓰는 수업이 아니다. 판수가 없는 신규가 레벨 테스트를 받는데 여기서 기록이 생기면
  잔여가 음수로 꽂힌다. `games` 없이 보내면 상태만 닫고 `closed_no_games` 로 답한다.
  **닫힌 뒤 서버가 상담 기록을 남긴다**(2026-09-30 오너 OK · 앱 할 일 없음) — 봇 `/수업등록` 진단상담과 같은 `consults` 한 줄
  (진행 트레이너 · 신청일 · 끝난 시각 · 금액 = 붙은 결제 금액 · 없으면 10/1 신청분부터 레벨 테스트 가격)과,
  그 수강생의 상담 결제가 딱 한 건이면 그 결제에 진행자를 적는다(상담 가산은 정산 엔진이 결제의 진행자로 센다).
  못 찾으면 오너에게 한 줄 간다.
- `playedAt` 은 슬롯 날짜 **±1일**만 받는다. 자정을 넘겨 진행한 경우를 위한 것이고,
  그보다 먼 날짜는 400 `invalid_body` — 엉뚱한 날에 판수가 꽂히는 사고를 막는다.

**응답** (200)

```json
{ "resolved": true, "status": "done", "outcome": "recorded",
  "games": 7, "playedAt": "2026-09-28",
  "remainingAfter": 11, "remainingWasShort": false }
```

| 필드 | 뜻 |
|---|---|
| `remainingAfter` | 기록 후 **그 트레이너 기준** 남은 판수(9.2). 음수일 수 있다 |
| `remainingWasShort` | `remainingAfter < 0` 과 같다 — 이 수업을 덮을 판수가 없었다는 뜻 |

⚠️ **잔여가 모자라도 막지 않는다.** 수업은 이미 끝났고 기록이 먼저다 — 막으면 판수가 영영 안 빠진다.
실제로 잔여 음수인 수강생이 지금도 있다(실측 3명). 대신 `remainingWasShort` 로 알리니
앱은 「판수가 모자라요 · 결제를 안내해 주세요」를 **기록 성공 뒤에** 보여주면 된다.

`outcome`·409 코드는 §5 표 그대로다(`recorded` · `closed_no_games` · `already_recorded` · `registration_missing`).

## 9.2 트레이너별 판수 ✅ **운영 (2026-09-30)** · 예약 판정도 트레이너별(§42b · 11:0x KST)

지금 잔여는 **학생 한 덩어리**다. 두 트레이너를 함께 쓰는 수강생(실측 9명)은 누구 판수인지 구분되지 않는다.

**GET /api/student-portal/summary** — `lesson.remainingGames` 는 **그대로 두고**(합계)
최상위에 배열을 **추가**한다.

```json
{ "lesson": { "registeredGames": 60, "playedGames": 28, "remainingGames": 32, "status": "ok" },
  "remainingByTrainer": [
    { "trainerId": "dHJhaW5lcjo1.xxxxxxxxxxxxxxxx", "trainerName": "현태", "remaining": 21 },
    { "trainerId": "dHJhaW5lcjoy.yyyyyyyyyyyyyyyy", "trainerName": "준구", "remaining": 11 }
  ] }
```

- `lesson.remainingGames` = 배열의 합. **기존 화면은 고치지 않아도 된다.**
- 배열은 잔여가 **0이 아닌** 트레이너만. 전부 0이면 빈 배열.
- 정렬: 잔여 내림차순 → `trainerId` 오름차순.
- 음수도 그대로 내려간다(초과 사용).
- `trainerId` 는 **불투명 id** 다(다른 id 들과 같은 방식). **`/availability` 슬롯의
  `trainerId` 와 글자까지 같은 값**이라 앱이 그대로 맞춰 쓰면 된다 —
  ⚠️ **이름으로 맞추지 말 것.** 동명이인에서 섞인다.
- §41 미실행 배포에서는 **빈 배열**이 온다(앱은 합계만 쓰면 된다).

**GET /availability** — 슬롯에 `trainerId` 가 추가된다(위와 같은 값). 종전
`trainerDisplayName`·`isMyTrainer` 는 그대로다.

**예약 판정이 바뀐다** — `POST /bookings` 의 잔여 검사가 **그 슬롯 트레이너의 잔여**를 본다.
합계가 충분해도 그 트레이너 판수가 모자라면 409 `insufficient_games` 다.

| 코드 | 문구 |
|---|---|
| `insufficient_games` | 「{트레이너} 판수가 모자라요 · 남은 판수 {N}판」 |

응답 본문은 부록 A 그대로 `{"error":{"code":"insufficient_games"}}` 뿐이다 — 숫자는 안 실린다.
앱은 **`remainingByTrainer` 에서 그 칸의 `trainerId` 를 찾아** 문구를 만든다.

⚠️ **앱은 예약 화면에서 트레이너별 잔여를 보여줘야 한다.** 합계만 보여주면
「32판 남았는데 왜 안 돼요」가 된다.

**트레이너 포털** — `GET /students` 의 각 수강생에 `remainingMine` 을 더한다(내 판수만).
기존 `remainingGames`(합계)은 그대로 둔다.

**운영 상태(2026-09-30)**: `/summary` 의 `remainingByTrainer` · `/availability` 의 `trainerId` · 「완료」 응답의 `remainingAfter` · 트레이너 `remainingMine` 이 10:14 에, **예약 판정(트레이너별)이 11:0x 에** 켜졌다(반장 수강생 앱 #68·#69 운영 확인 뒤 · `book_slot` 교체 한 번 · 트레이너 대신 넣기도 같은 판정).

⚠️ **켜는 순간 4명이 그 트레이너 칸을 못 잡게 된다**(실측 2026-09-28 · 2026-09-30 재측정 같은 4명 · 잔여가 양수인 다른 트레이너 칸은 그대로 잡힌다). 총합은 양수인데 한 트레이너에서
음수인 수강생이다 — 판수는 A 에게 샀는데 수업은 B 와 한 이력이 쌓인 결과다.
**이관·정정 없이 켜면 그 4명이 10/1 아침에 막힌다.** 오너 판정 대상이고,
막을지 통과시킬지는 §9.2 를 켜는 것과 별개로 결정한다.

## 9.3 그룹 한 덩어리 · 레벨 테스트 칸 ✅ **구현 완료 (2026-09-28)**

지금 슬롯은 **30분 한 칸**이 단위고, 90분 개인은 칸 3개를 span 으로 묶는다.
그룹·레벨 테스트는 **한 덩어리 1행**이어야 한다 — 참여자가 칸마다 들어오면 정원을 셀 수 없다.

**POST /slots** — `durationMin` 이 생긴다.

```json
{ "startAt": "2026-10-02T11:00:00+09:00", "durationMin": 90,
  "lessonType": "participate", "capacity": 3 }
```

- `durationMin` ∈ 30 · 60 · 90 · 120. 생략하면 30(종전 동작).
- `endAt` 과 함께 보내면 400 `invalid_body` — 둘 중 하나만.
- **그룹(`participate`·`spectate`)·레벨 테스트(`consult`)는 한 덩어리 1행**으로 만든다.
  `personal` 은 종전대로 30분 칸 여러 개.
- 레벨 테스트 = `lessonType: "consult"` · `durationMin` **60 또는 90** · `capacity: 1`. 그 밖의 길이는 400 `level_test_length`(§9.25 · 2026-10-02).

**응답**: `{ "created": 1, "firstId": "…", "durationMin": 90 }`
개인은 종전대로 `created` 가 칸 수이고 `durationMin` 은 30 이다(칸 하나의 길이).
`firstId` 는 만들어진 칸 중 **가장 빠른 칸**의 id 다.

**겹치면 409 `slot_taken`.** 길이가 생기면서 판정이 코드에서 DB 함수(`open_trainer_slots`)로
옮겨졌다 — 11:00 90분 그룹과 11:30 30분 개인은 `slot_start` 가 달라 유니크 인덱스를 둘 다
통과한다. 이제 트레이너 단위 잠금 안에서 **범위 겹침**을 본다.

**GET /slots · GET /availability** — 슬롯에 `durationMin` · `capacity` · `takenCount` 가 온다.

```json
{ "id": "…", "startAt": "…", "durationMin": 90, "lessonType": "participate",
  "capacity": 3, "takenCount": 2, "seatsLeft": 1, "status": "open" }
```

- `seatsLeft` = `capacity - takenCount`. 0이면 앱이 예약 버튼을 막는다.
- `takenCount` 는 **산 예약(`booked`)만** 센다 — 취소는 물론 끝난 수업(`done`·`pending_review`)도
  빼지 않으면 지난 그룹 칸의 자리가 영영 안 열린다.
- 개인 칸은 `capacity: 1` · `seatsLeft` 0 또는 1.
- ⚠️ `/availability` 에는 **`bookedCount` 가 같은 값으로 남아 있다.** 이미 배포된 앱이 쓰고
  있어 지우지 않았다 — 새 화면은 `takenCount` 를 쓴다.
- `durationMin` 은 칸이 실제로 차지하는 길이고, 기존 `slotMinutes`(항상 30)는 **격자 단위**라
  뜻이 다르다. **화면 높이는 `durationMin` 으로 그린다** — `slotMinutes` 로 그리면 90분 그룹이
  30분처럼 보인다.

**예약** — 그룹은 `durationMin` 을 보내지 않는다(슬롯이 길이를 안다).
정원이 찼으면 409 `slot_full`.

| 코드 | 문구 |
|---|---|
| `slot_full` | 「자리가 찼어요 · 다른 시간을 골라 주세요」 |

**그룹은 선차감이 없다** — 예약 때 0판, 「완료」에서 트레이너가 판수를 넣을 때 빠진다(9.1).
그래서 그룹은 잔여가 모자라도 예약된다. 이게 개인과 다른 점이고, 앱 안내도 달라야 한다.

## 9.4 트레이너 대신 넣기 · 매주 반복 ✅ **운영 (2026-09-30 · #409)**

**POST /slots/:id/bookings** (트레이너 포털 · 20회/분) body `{ "studentId": "…", "durationMin": 60 }`
→ `{ "bookingId": "…", "gamesHeld": 5, "remainingAfter": 16 }`

- `studentId` 는 `GET /students` 의 `id` 그대로(불투명 id).
- `durationMin` 은 **개인 칸만 필수**(60 · 90 · 120) — 선차감 판수가 길이로 정해진다(5 · 8 · 10판).
  그룹·상담에 보내면 400 `invalid_body`. *(계약 초안에 없던 칸이다 — 구현하며 추가했다.)*
- **내 칸 + 내 수강생만**(범위 규칙 §3 · 로스터와 같은 범위). 남의 칸·남의 수강생은 403 `scope_denied`.
  ⚠️ 레벨 테스트 신규(prospect)는 로스터 밖이라 여기로 못 넣는다 — 본인이 앱에서 잡는다.
- 수강생 본인 예약과 **같은 함수**(`book_slot`)를 탄다 — 선차감 · 3시간 마감 · 정원 · 잔여 게이트가 전부 같다.
- `remainingAfter` 는 **내 판수 기준**(§41). §41 미실행 배포면 `null`.
- 개인 칸은 **선차감**(수강생 본인 예약과 같다) · 그룹은 0판.
- 잔여 부족이면 409 `insufficient_games` — **여기서는 막는다**(9.1 과 다르다.
  아직 하지 않은 수업이라 막아도 기록이 사라지지 않는다).
- 3시간 마감 규칙 동일 — 지난 칸·마감 칸은 409 `booking_closed`.
  *(2026-10-14 · 트레이너 한 줄 예약(§9.37.1)은 합의 기록이라 예외 — 시작 시각까지 받는다. 취소 규칙은 동일.)*
  *(2026-10-17 · 그룹(관전형 · 참여형)도 같은 예외 — `untilStart: true` 는 개인 · 그룹 칸에 받는다. 상담 칸 · 플래그 없는 요청(앱)은 3시간 마감 그대로.)*
- 이미 그 칸에 예약이 있으면 409 `slot_taken`(개인) · `slot_full`(그룹).
- 수강생에게 **DM 이 간다**(9.6 「배정됨」).

**POST /slots** 반복 — `repeat` 가 생긴다.

```json
{ "startAt": "2026-10-02T20:00:00+09:00", "durationMin": 60,
  "lessonType": "personal", "capacity": 1,
  "repeat": { "weeks": 8 } }
```

- `repeat.weeks` ∈ 2~12, 또는 `repeat.until` (`YYYY-MM-DD`). **어느 쪽이든 2~12회**다.
  `until` 은 그 날짜까지 포함이라 시작일 **+7일 ~ +77일**(11주 뒤)만 받는다 — +84일이면 13회가 돼
  `weeks` 상한과 갈리므로 막았다. 둘 다 보내면 400 `invalid_body`.
- 한 주씩 따로 만든다. **겹친 주만 건너뛰고** 나머지는 만든다. 전부 겹치면 409 `slot_taken`.
- **같은 요일·같은 시각**으로 복제한다. 겹치는 주는 **건너뛰고** 응답에 알린다.
- **예약은 복제하지 않는다** — 칸만 만든다. 고정 수강생 반복 배정은 10/1 이후다.

**응답**: `{ "created": 7, "skipped": [ "2026-10-16" ], "firstId": "…" }`

⚠️ `skipped` 는 그 날짜에 **살아 있는 칸이 이미 있어서** 건너뛴 것이다(§36 유니크).
앱은 「3주차는 이미 칸이 있어 건너뛰었어요」로 알려 주면 된다.

## 9.5 입금 신청 ✅ **운영 (2026-09-30 · #409)** · 수량 · 현금영수증 · 카드(그로블) 묶음 **2026-09-30 오너 OK · §49**

수강생이 계좌로 보내고(또는 그로블 카드로 결제하고) 「입금했어요」·「카드로 결제했어요」를 누르면 `payment_requests` 에
`pending` 한 행이 생기고 오너에게 **승인 카드**가 간다(버튼이 `/결제신청` 과 같다). 승인 뒤 본표 편입도
§18d 트리거가 두 입구를 구분하지 않고 똑같이 한다. 판정 코드는 `payreq-intake.cjs` 한 벌이다.

### ⚠️ 키 이름이 이런 이유

수강생 응답은 `scrub()` 를 지나는데 **`amount` · `price` · `payment` · `fee` · `net` · `phone` 어간과 `name` 은 던진다**
(정산 금액 · 연락처가 수강생 앱에 새지 않게 두는 방벽). 예외를 늘리면 앱 가드도 같이 고쳐야 하고 방벽이 얇아지므로
**안 걸리는 이름을 쓴다** — 금액 `won`, 은행명 `bank.label`, 현금영수증 `cashReceipt.purpose` · `last4` · `issued`.
`amount` 로 되돌리면 그 응답 전체가 500 이 된다. 현금영수증 번호 키에 `phone` 을 쓰지 않는 것도 같은 이유다(반장 요청).

**GET /api/student-portal/pay-info** → 계좌 · 상품 · 수량 한도 · 현금영수증 권함 금액 · 카드 링크

```json
{ "bank": { "label": "국민은행", "account": "…", "holder": "…" },
  "products": [
    { "key": "lesson10", "label": "10판 패키지", "won": 45000,  "games": 10, "quantityMax": 5 },
    { "key": "lesson21", "label": "21판 패키지", "won": 90000,  "games": 21, "quantityMax": 5 },
    { "key": "lesson33", "label": "33판 패키지", "won": 140000, "games": 33, "quantityMax": 5 },
    { "key": "lesson99", "label": "99판 패키지", "won": 420000, "games": 99, "quantityMax": 1 }
  ],
  "quantityMax": 5,
  "groupLengths": [{ "min": 120, "games": 5 }, { "min": 180, "games": 7 }, { "min": 240, "games": 9 }],
  "cashReceipt": { "recommendFromWon": 100000 },
  "card": { "links": { "lesson33": "https://…" } },
  "depositorHint": "홍길동",
  "assignedTrainer": { "trainerId": "…", "trainerName": "준구" } }
```

- `products[].won` · `games` 는 **1개(단가)** 값이다. 합계는 서버가 신청 때 단가 × 수량으로 정한다.
  값은 `config/payments.js`(결제 트랙 소관)에서 읽는다. **앱에 금액을 박지 말 것.** 목록은 **판수 4종**뿐이다
  (승인 시 본표 편입이 자동인 상품만 · 레벨 테스트는 뺐다 — 오너 2026-09-30, 신규는 사이트 · 디스코드).
  🆕 **2026-10-02 99판(`lesson99` · 420,000 · 99판)이 정식 상품이 됐다**(오너 「정식상품처리해도돼」 · 사이트 개편과 같은 이름).
  값은 33판 × 3 그대로라 종전처럼 `lesson33` 수량 3 으로 보내도 합계 · 판수가 같다. 앱은 목록을 그대로 그리면 99판이 한 줄 더 보인다.
- `quantityMax` — 수량 선택 상한(지금 5 · 공통). 🆕 **2026-10-02 상품마다 `products[].quantityMax` 가 온다** —
  99판은 **1**(오너 결정 · 한 번에 1개까지 · 더 필요하면 신청을 한 번 더), 나머지는 5. 앱은 수량 선택을 **그 상품의 `quantityMax`** 로 막는다.
  넘겨 보내면 400 `invalid_body`(수량 칸 규칙과 같다). 맨 위 `quantityMax` 는 종전 키라 그대로 둔다.
- `groupLengths` — 🆕 2027-01-02. 그룹 레슨 길이별 회차. `GET /availability` 의 `groupLengths` 와 같은 값 · 같은 모양이다(§9.91.5). 앱에 숫자를 박지 말 것.
- `cashReceipt.recommendFromWon` — **계좌이체 합계**가 이 금액 이상이면 현금영수증 번호 입력을 권한다(필수 아님).
- `card` — 그로블 결제 링크. **링크가 있는 상품만** 실린다. 하나도 없으면 **`card` 키 자체가 없다** → 앱은 카드 선택지를 숨긴다.
  링크는 env `GROBLE_LINK_LESSON10` · `21` · `33` · `99`(오너가 그로블 상품을 만들어 넣는다 · 99판은 2026-10-02 추가 · 없으면 99판만 카드가 숨는다). 가격은 계좌이체와 같다(카드 할증 없음).
  🆕 99판 카드(오너 결정 2026-10-02 「연다」) — 서버 코드는 다 들어 있다. Railway 서비스 변수 `GROBLE_LINK_LESSON99` 에
  그로블 99판(420,000) 결제 페이지 주소 **전체**(`https://` 로 시작 · 띄어쓰기 · 따옴표 없이)를 넣으면 재배포 뒤 `card.links.lesson99` 가 실린다.
  카드도 수량 1 이다(위 한도) · 수수료는 승인 때 그로블 4.84%(420,000 → 20,328)로 본표에 들어간다(§18d).
- `bank` — env `PAY_BANK_NAME` · `PAY_BANK_ACCOUNT` · `PAY_BANK_HOLDER`. 셋 중 하나라도 없으면 **`bank` 키 자체가 없다**
  — 앱은 계좌 영역을 숨기고 「계좌는 트레이너에게 물어봐 주세요」. 기동 로그 `[pay-info] 계좌 안내` · `[pay-info] 카드 링크` 로 켜짐을 본다(값은 로그에 안 남는다).
- `assignedTrainer` = 담당 트레이너(없거나 비활성이면 `null`). 「담당 트레이너」를 고르면 이 `trainerId` 를 싣는다.
- `depositorHint` = 명부 이름. 다른 이름으로 보냈으면 화면에서 고쳐 보낸다.

**POST /api/student-portal/payment-requests** (10회/분)

```jsonc
// 계좌이체
{ "productKey": "lesson33", "quantity": 3, "method": "transfer", "depositorName": "홍길동",
  "cashReceipt": { "purpose": "deduction", "number": "010-1234-5678" },   // 선택
  "trainerId": "…(선택)" }
// 카드(그로블)
{ "productKey": "lesson33", "quantity": 1, "method": "card", "orderNo": "G20261001-0001", "trainerId": "…(선택)" }
```

→ `{ "requestId": "…", "status": "pending", "quantity": 3, "games": 99, "unitGames": 33, "won": 420000, "method": "transfer", "ownerNotified": true }`
(`games` · `won` 은 **합계** · `unitGames` 는 1개 판수 — 🆕 2026-10-02 §9.27)

| 키 | 필수 | 규칙 |
|---|---|---|
| `productKey` | ✅ | `/pay-info` `products[].key`. 목록 밖이면 400 `invalid_body` |
| `quantity` | — | 1~5 정수. 없으면 1. 밖이면 400 `invalid_body` |
| `method` | — | `"transfer"`(기본) \| `"card"` |
| `depositorName` | 계좌이체 ✅ | 2~20자(넘치면 자른다). 카드는 안 쓴다 |
| `orderNo` | 카드 ✅ | 그로블 주문번호 그대로 · 4~40자 · 영문 · 숫자 · `-` · `_`. 그 상품 카드 링크가 꺼져 있으면 400 `invalid_body` |
| `cashReceipt` | — | **계좌이체만.** `{ purpose, number }` — `deduction`(소득공제) = 휴대폰 010 11자리 · `proof`(지출증빙) = 사업자번호 10자리. 하이픈 · 띄어쓰기는 서버가 지운다. 형식이 틀리면 400 `cash_receipt_format` · 카드에 실으면 400 `invalid_body` |
| `trainerId` | — | 이 입금이 **어느 트레이너 판수로** 들어갈지(§9.8). 안 보내면 서버가 정한다 — ① 판수가 모자란 트레이너(여럿이면 가장 많이 모자란 쪽) ② 없으면 담당 |
| `confirmDuplicate` | — | `true` = 아래 409 `recent_duplicate` 를 확인한 뒤 「그래도 보내기」 |

- **금액 · 판수는 앱이 보내지 않는다** — 보내면 400 `invalid_body`(`bodyOnly`). 서버가 단가 × 수량으로 정한다.
- 입금일은 **오늘(KST) 고정**이다. 지난 날짜 입금은 트레이너 `/결제신청` 으로 간다.
- **대기 중 신청이 있어도 새 신청을 받는다**(오너 2026-09-30 — 종전 409 `request_pending` 폐지).
- 409 `recent_duplicate` `{ requestId, requestedAt }` — **같은 상품 · 같은 금액(= 같은 수량)**이 10분 안에 또 왔다(대기 · 승인).
  「방금 같은 신청이 있어요」로 확인받고 `confirmDuplicate: true` 로 다시 보낸다. 수량이 다르면 같은 신청이 아니다.
- 409 `order_used` — 같은 그로블 주문번호가 이미 신청돼 있다(대기 · 승인 · 그로블 웹훅이 먼저 만든 신청도 같다). 반려된 번호는 다시 쓸 수 있다(§49 부분 유니크).
- `ownerNotified: false` 면 **신청은 저장됐고 카드만 못 갔다**(봇이 꺼졌거나 DM 실패). 앱은 「접수됐어요 · 확인이 늦으면 트레이너에게 알려 주세요」.

**GET /api/student-portal/payment-requests** → 내 신청 목록(최근 20건 · 최신순)

```json
{ "requests": [ { "requestId": "…", "status": "pending", "label": "33판 패키지", "quantity": 3,
                  "won": 420000, "games": 99, "unitGames": 33, "method": "transfer",
                  "cashReceipt": { "purpose": "deduction", "last4": "5678", "issued": false },
                  "paidOn": "2026-10-02", "requestedAt": "2026-10-02T01:10:00Z" } ] }
```

- `status` ∈ `pending` · `approved` · `rejected` · `void`. `won` · `games` 는 합계 · `label` 은 단가 상품 이름 · 수량은 `quantity` · 1개 판수는 `unitGames`(§9.27).
- `method` ∈ `transfer` · `card` · `other`(옛 봇 신청의 숨고 · 기타).
- `cashReceipt` — 번호를 넣은 계좌이체만. `issued: true` 면 「발급됨」. 번호를 안 넣었거나 카드면 `null`.

### 현금영수증 번호 — 저장 · 보는 사람 (오너 지시 2026-09-30 · 반장 질문)

| | |
|---|---|
| 저장 | 서버 DB `payment_requests.cash_receipt_number` **한 곳뿐**(RLS on · 정책 0 = service_role 만). 앱 · 브라우저에 원문을 두지 않는다 |
| 원문을 보는 사람 | **오너만** — 디스코드 승인 카드 · 미발급 알림 |
| 수강생 앱 | 뒤 4자리(`last4`) · 용도 · 발급 여부만 |
| 트레이너 | 싣지 않는다(입금 신청 DM 에 번호 없음) |
| 서버 로그 | 싣지 않는다(신청 번호만) |
| 고치기 | 신청 뒤에는 앱에서 못 고친다 — 틀렸으면 트레이너 · 오너에게 |
| 보관 | 거래일로부터 5년(개인정보처리방침 2026-09-30 개정) |

**오너 쪽**: 카드에 「현금영수증: 소득공제 010-…」 또는(10만원 이상 · 번호 없음) 「번호 없음 · 자진발급 필요」와
「현금영수증 발급함」 버튼이 붙는다. 누르면 발급일이 찍힌다. 승인된 계좌이체가 **입금일로부터 4일** 지나도 미발급이면
오너에게 한 번 알린다(오너 판정 — 7일에서 당김 · 봇 `/결제신청` 계좌이체 10만원 이상도 포함). 카드 결제는 대상이 아니다.

### 카드 결제(그로블)

- 앱: 「카드로 결제」 → `card.links[productKey]` 로 이동 → 결제 → 「카드로 결제했어요」 + 주문번호 → `method: "card"`.
- 승인 때 §18d 가 `pay_channel='groble'` 로 본표에 넣고 수수료 4.84% 를 기록한다(기존). **수수료는 아카데미가 부담**하고
  트레이너 지급은 계좌이체와 같은 금액(총액 기준)으로 한다(오너 판정 2026-09-30 — 정산 엔진 반영은 결제 트랙 요청).
- 할부는 기록하지 않는다(판수는 승인 때 전부). 그로블 웹훅 · 주문 조회 · 부분 취소는 그로블 상담 답이 오면 필요한 부분만 고친다.

## 9.6 최소 알림 DM

서버가 보낸다. 앱은 할 일이 없고, **무엇이 언제 가는지**만 알아 두면 된다.

| 받는 사람 | 언제 | 상태 |
|---|---|---|
| 트레이너 | 새 예약 | ✅ 종전부터 |
| 트레이너 | 수강생 취소 | ✅ 종전부터 |
| 트레이너 | 입금 신청 | ✅ 2026-09-29 (#409) |
| 수강생 | 트레이너가 취소함 | ✅ 종전부터 |
| 수강생 | 입금 승인됨 · 반려됨 | ✅ 2026-09-29 (#409) |
| 수강생 | 트레이너가 배정함 | ✅ 2026-09-30 운영 (#409 · §9.4 와 함께) |
| 트레이너 | 답한 복기의 연결 수업이 바뀜 | ✅ 2026-09-30 (§8.10 · 답한 트레이너마다 한 통) |
| 수강생 · 트레이너 | 트레이너별 판수가 0 미만이 됨 | ✅ 2026-09-30 (§9.8 · 짝마다 1회 · 0 이상이 될 때까지 재발송 없음 · 모자란 그 트레이너에게만) |

디스코드 연결이 없는 수강생은 DM 이 가지 않는다 — 앱 안 표시로 대체한다(10/1 이후).

**앱 입금 신청의 결과 통보는 수강생에게 간다.** 앱 신청은 `payment_requests.requested_by` 가
`app:<명부 id>` 이고, 승인 처리가 이걸 보고 트레이너용 반말 통보 대신 **수강생 요체 DM** 을 보낸다.
판수가 실제로 들어갔을 때(본표 연결 확인)만 「{N}판이 추가됐어요!」라고 하고, 아니면 사실만 말한다.

## 9.7 10/1 잠금 ✅ **10/1 0시(KST)부터 켜짐** · 레슨 · 진단상담 · `/판수정정` 함께 (반장 트레이너 앱 #32 운영 확인 2026-09-30)

- **두 단계로 잠근다**(오너 지시 2026-09-29 「반장 그룹 판수 입력 운영 확인 후에만 · 안 되면 개인만 잠금」).
  날짜로 켜진다 — 배포 시각과 무관하다. **오너는 어느 단계에서든 계속 쓴다**(예외 처리용 · `MRI_OWNER_ID`).

  | 단계 | 날짜 상수(`server.js`) | 잠기는 것 | 그대로 쓰는 것 |
  |---|---|---|---|
  | ① 개인만 | `LESSON_LOCK_FROM = "2026-10-01"` | `/수업등록` 개인 1:1 레슨 | 그룹 · 강의 · 진단상담 · `/판수정정` |
  | ② 전부 | `LESSON_LOCK_ALL_FROM = "2026-10-01"` | `/수업등록` 레슨 · 진단상담 · `/판수정정` | 강의(직강) |

  ②는 **반장 앱의 그룹 「완료」 판수 입력칸이 운영에 뜬 걸 확인한 뒤** 날짜를 넣는다(코드 한 줄).
  ✅ **켜짐 — 두 상수 모두 `"2026-10-01"`**(2026-09-30). 반장이 트레이너 앱 #32(운영 d5c6feb · 11:53 KST 머지)에
  「수업 기록하기」·「판수 조정 요청」이 올라간 것을 확인했다(경로 확인까지 — 로그인해서 실제로 보낸 건 아직 없다).
  오늘(9/30)이 아니라 **10/1** 인 이유 — 9월 밀린 수업을 오늘 `/수업등록` 「날짜」 칸으로 넣는 중이다(오너 지시 9/30).
  ⚠️ **10/1 부터 넣을 수 있는 가장 이른 날짜는 9/24 다** — 앱 「수업 기록하기」는 7일 전까지, 봇 「날짜」 칸도 월초 1주는
  지난달 끝 7일까지(오너 포함). 그보다 앞선 9월 수업은 앱 「판수 조정 요청」(31일 전까지 · 오너 승인)으로 남긴다.
  ⚠️ 켤 때 **강의(직강)는 잠그지 않는다** — 출석 기록이 앱으로 오기 전까지 봇이 유일한 입구다.
  **진단상담은 잠근다**(오너 9/30) — 앱 「완료」(레벨 테스트)가 `consults` 를 남기게 됐다(§9.1). 예약 없이 한 테스트는 오너에게.
  잠긴 `/판수정정` 은 앱 「판수 조정 요청」(§9.10)으로 안내한다.
  그 전까지 그룹 판수는 `/수업등록` 으로 들어온다. 개인은 예약이 판수(5·8·10)를 알아서
  「완료」 한 번이면 끝나므로 앱 화면이 늦어도 막히지 않는다.

  - `/수업등록` 레슨 → 「수업 기록은 이제 앱에서 해줘. 예약이 있으면 예약 카드의 「완료 · 기록하기」, 예약 없이 한 수업은 「수업 기록하기」로 남기면 돼.」
  - `/수업등록` 진단상담 → 「레벨 테스트 기록은 앱에서 해줘. 예약 카드에서 「레벨 테스트 마침」을 누르면 상담 기록까지 남아. 예약 없이 한 테스트는 오너에게 말해줘.」
  - `/판수정정` → 「판수 정정은 앱의 「판수 조정 요청」으로 올려줘. 오너가 승인하면 반영돼.」
  - ⚠️ **§42 없이 잠금만 나가면 안 된다** — 그래서 같은 PR 이다. 미루려면 날짜만 바꾼다.
- 피드백 채널 — 이관 완료 후 쓰기 잠금(권한 변경은 오너).
- `/연결신청` — **유지**한다(앱과 같은 흐름).

## 9.8 트레이너별 판수 부족 — 표시 · 알림 (2026-09-30 · 오너 판정 B 재결제 안내)

**반장 계약 한 줄**: 서버 추가 필드 없음 — `GET /summary` 의 `remainingByTrainer` 에서 `remaining < 0` 인 항목이 부족이다 → 「{trainerName} 판수가 {−remaining}판 모자라요」 + 입금 신청(§9.5) 버튼.

- `remainingByTrainer` 는 원래 음수를 그대로 내려준다(§9.2 · 0 인 트레이너만 빠진다). 합계(`lesson.remainingGames`)가 양수여도 한 트레이너에서 음수일 수 있다.
- 서버가 DM 을 보낸다(앱은 할 일 없음): 트레이너별 잔여가 **0 미만이 되는 순간** 수강생에게 「{트레이너} 판수가 {N}판 모자라요 · 앱에서 입금 신청을 해 주세요」 + 앱 링크, 그 트레이너에게 「{수강생} 님 판수가 {N}판 모자라요 · 결제 안내해 주세요」. 같은 짝은 **다시 0 이상이 될 때까지 한 번뿐**이고, 입금 승인 등으로 풀리면 알림 없이 닫힌다. 점검 = 10분마다 + 「완료」 · 예약 · `/수업등록` · `/판수정정` 직후.
- 앱 링크 = `https://app.mriacademy.gg`(오너 확인 9/30). 트레이너 DM 은 **판수가 모자란 그 트레이너에게만** 간다(담당이 달라도 담당에겐 안 간다).
- 도입 때(9/30) 이미 음수였던 짝은 **보류**로 넣어 두었고 오너 OK(9/30)로 푼다 — 푼 다음 점검에 한 번 간다. 디스코드 연결이 없는 수강생은 트레이너 DM 만 간다.
- **부족 안내에서 누르는 입금 신청은 그 트레이너 앞으로** — `POST /payment-requests` 에 그 항목의 `trainerId` 를 싣는다(§9.5).
  안 실어도 서버가 가장 많이 모자란 트레이너로 넣는다. 종전(담당 고정)엔 담당과 모자란 트레이너가 다르면 승인돼도 부족이 안 풀렸다.

## 9.9 수업 기록하기(예약 없이) ✅ **운영 (2026-09-30 · 서버 #414 · 트레이너 앱 #32 d5c6feb)** · §9.7 잠금 10/1 0시부터

디스코드로 약속해 **예약 없이 한 수업**을 앱에서 남긴다. 봇 `/수업등록`(레슨)과 **같은 기록 함수**를 쓴다 —
등록 귀속(트레이너 일치 · 먼저 산 등록부터), 같은 날 예약 닫기, 판수 부족 점검(§9.8)까지 같다.
예약이 있는 수업은 지금처럼 예약 카드의 「완료」(§9.1)가 먼저다. 이 화면은 **예약이 없는 수업용**이다.

**POST /api/trainer-portal/lessons** (30회/분)

```json
{ "kind": "personal", "studentIds": ["…"], "playedAt": "2026-10-01", "games": 5,
  "memo": "…", "sameDayOk": false }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `kind` | 필수 | `personal`(개인 1:1) · `group`(그룹) |
| `studentIds` | 필수 | `GET /students` 의 `id`(불투명). `personal` = 1명 · `group` = 1~4명 · 중복 불가 |
| `playedAt` | 필수 | 수업한 날(KST `YYYY-MM-DD`). **오늘부터 7일 전까지** · 미래 불가 |
| `games` | 필수 | 진행 판수 1~50 정수. 그룹이면 한 사람당 판수(모두 같은 값) |
| `memo` | 선택 | 200자까지. 응답에는 다시 오지 않는다(트레이너 응답 가드가 memo 를 막는다) |
| `sameDayOk` | 선택 | `true` = 같은 날 앱 기록이 이미 있어도 한 번 더 남긴다(하루 두 타임) |

- 범위 = **내 수강생만**(`GET /students` 와 같은 범위 — 담당 ∪ 최근 90일 내가 수업한 수강생). 밖이면 403 `scope_denied`.
- 개인은 보통 5·8·10판(1시간 · 1.5시간 · 2시간)이다. 앱은 셋을 버튼으로 두고 직접 입력도 받으면 된다.
- 같은 날 **이 트레이너의 열린 예약**(booked · pending_review)이 있으면 서버가 그 예약을 닫는다(done).
  판수는 이 요청의 `games` 로 **한 번만** 빠진다 — 예약이 잡고 있던 선차감은 풀린다. `/수업등록` 과 같다.
- 그 날짜에 **내 수업 기록**(예약 「완료」 · 이 화면 · 봇 `/수업등록` 어느 쪽이든 · 판수 조정은 빼고)이 이미 있는 수강생이
  하나라도 섞이면 **아무것도 기록하지 않고** 409 — `{ "error": { "code": "already_recorded_today", "students": ["…"] } }`(그 수강생들의 id).
  앱은 「오늘 이미 기록된 수업이 있어요 · 한 번 더 기록할까요」를 띄우고, 확인하면 `sameDayOk: true` 로 다시 보낸다.
  두 번 누름 · 「완료」 뒤 또 기록 · 봇과 앱에 같은 수업을 두 번 넣는 이중 차감을 여기서 막는다.
- 잔여가 모자라도 **막지 않는다**(§9.1 과 같다 — 수업은 이미 끝났다). 기록 뒤 `remainingWasShort` 로 알리고, 부족 DM 은 서버가 보낸다(§9.8).

**응답** (200)

```json
{ "recorded": [ { "student": { "id": "…", "displayName": "홍길동" }, "sessionId": "…",
                  "games": 5, "playedAt": "2026-10-01",
                  "remainingAfter": 3, "remainingWasShort": false } ],
  "closedBookings": 1 }
```

| 필드 | 뜻 |
|---|---|
| `sessionId` | 새 수업 기록의 id(불투명) — §9.10 정정에서 이 수업을 고를 때 쓴다 |
| `remainingAfter` | 기록 뒤 **이 트레이너 기준** 잔여(§9.2). 음수일 수 있다 |
| `closedBookings` | 이 기록으로 닫힌 같은 날 예약 수 |

오류: 400 `invalid_body` · 403 `scope_denied` · 409 `already_recorded_today` · 503 `portal_unavailable`

**GET /api/trainer-portal/students/:id/lessons** — 그 수강생의 **내 수업 기록** 최근 20건(최신순)

```json
{ "lessons": [ { "sessionId": "…", "playedAt": "2026-10-01", "games": 5, "source": "app" } ] }
```

`source` ∈ `app`(예약 「완료」 · 이 화면) · `bot`(`/수업등록`) · `adjustment`(판수 조정 · `/판수정정` — `games` 가 음수일 수 있다).
범위 밖 수강생은 403 `scope_denied`. §9.10 의 「어느 수업을 고치는지」 고르는 목록으로 쓴다.

## 9.10 판수 조정 요청 ✅ **운영 (2026-09-30 · 서버 #414 · 트레이너 앱 #32 d5c6feb)** · 오너 디스코드 승인 카드 → 승인 때만 반영

> ⚠️ **2026-09-30 오너 확정으로 흐름이 바뀐다 → §9.18**(±10판 이하 바로 반영 · 기타 칩 · 24시간 되돌리기 · 잠긴 달). 아래는 승인 요청(11판 이상) 경로로 그대로 남는다.

트레이너는 판수를 **직접 고치지 않는다.** 요청을 올리면 오너에게 승인 카드가 가고, **오너가 승인한 때만** 판수가 움직인다.
반려되면 요청한 트레이너에게 DM 이 간다. 10/1 잠금 뒤 봇 `/판수정정` 을 대신한다.

**POST /api/trainer-portal/adjustments** (20회/분)

```json
{ "studentId": "…", "kind": "no_show", "reason": "연락 없이 안 옴", "playedAt": "2026-10-01" }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `studentId` | 필수 | `GET /students` 의 `id` |
| `kind` | 필수 | `correction`(정정) · `compensation`(보상) · `late_cancel`(늦은 취소) · `no_show`(노쇼) |
| `remainingDelta` | 종류별(아래) | **남은 판수 기준** 증감. `+` = 돌려준다 · `−` = 뺀다 |
| `reason` | 필수 | 2~200자 |
| `playedAt` | 선택 | 어느 날짜 판수로 넣을지(KST). 기본 오늘 · **31일 전까지** · 미래 불가 |
| `sessionId` | 선택 · `correction` 만 | 고칠 수업(§9.9 `lessons` 의 `sessionId`). 주면 **그 수업 날짜로** 들어간다(`/판수정정` 과 같다) · 이때 `playedAt` 은 보내지 않는다 |

| `kind` | `remainingDelta` | 쓰는 때 |
|---|---|---|
| `correction` | ±1~50 (0 불가) | 잘못 넣은 판수 바로잡기. 덜 뺐으면 `−`, 더 뺐으면 `+` |
| `compensation` | +1~50 | 판수를 돌려줄 때 |
| `late_cancel` | **보내지 않음** → 서버가 −3 | 늦은 취소(약관 3판) |
| `no_show` | **보내지 않음** → 서버가 −5 | 노쇼(약관 5판) |

- `late_cancel` · `no_show` 에 `remainingDelta` 를 보내면 −3 · −5 와 같을 때만 받는다(다르면 400 `invalid_body`).
- ⚠️ **예약이 있는 수업은 예약 카드에서 처리한다.** 그 날짜에 이 수강생의 **이 트레이너 예약**이 열려 있거나(booked · pending_review)
  이미 노쇼로 닫혔으면 `late_cancel` · `no_show` 는 409 — `{ "error": { "code": "booking_exists", "bookingStatus": "booked" } }` — 두 번 빠지는 걸 막는다.
  노쇼는 예약 카드의 「노쇼」, 늦은 취소는 예약을 먼저 취소한 뒤 이 요청을 올린다.
- 같은 내용(수강생 · 종류 · 판수 · 날짜)의 **대기 요청**이 이미 있으면 409 `request_pending`(두 번 누름 방지).
- 범위 밖 수강생 · 내 것이 아닌 `sessionId` 는 403 `scope_denied`.

**응답** (200)

```json
{ "requestId": "…", "status": "pending", "kind": "no_show", "remainingDelta": -5,
  "playedAt": "2026-10-01", "ownerNotified": true }
```

- `ownerNotified: false` = 요청은 저장됐고 **카드만 못 갔다**(봇 꺼짐 등). 「접수됐어요 · 확인이 늦으면 오너에게 알려 주세요」.

**GET /api/trainer-portal/adjustments** → 내 요청 최근 30건(최신순)

```json
{ "requests": [ { "requestId": "…", "student": { "id": "…", "displayName": "홍길동" },
                  "kind": "no_show", "remainingDelta": -5, "reason": "연락 없이 안 옴",
                  "playedAt": "2026-10-01", "status": "pending",
                  "createdAt": "2026-10-01T03:10:00Z", "decidedAt": null } ] }
```

`status` ∈ `pending` · `approved` · `rejected` · `cancelled`

**DELETE /api/trainer-portal/adjustments/:id** → 대기 중인 **내 요청** 취소 → `{ "status": "cancelled" }`.
이미 승인·반려됐으면 409 `already_decided`.

**승인 · 반려**(서버 · 오너 디스코드 — 앱은 할 일 없음)
- 오너 카드: 수강생 · 트레이너 · 종류 · 남은 판수 ±N · 날짜 · 사유 · 그 트레이너 기준 지금 잔여 → [승인] [반려].
- 승인 = 판수 기록 한 줄(요청한 트레이너 · 그 날짜 · 진행 판수 = −`remainingDelta`) + 요청 `approved`. **한 트랜잭션**이라 두 번 눌러도 한 번만 들어간다.
  승인 뒤 판수 부족 점검(§9.8)이 그대로 돈다.
- 반려 = 요청 `rejected` + 요청한 트레이너 DM 「판수 조정 반려 — {수강생} {종류} {±N}판 · 궁금하면 오너에게 물어봐」.

## 9.11 개인 레슨 최대 3시간 ✅ **운영 (2026-09-30 · 오너 OK · §47)**

오너 지시(9/30): 개인 레슨 길이 60 · 90 · 120 에 **150 · 180분**을 더한다. 판수 = **2시간 30분 13판 · 3시간 15판**
(1시간 5판 · 1시간 30분 8판 · 2시간 10판 그대로). 그룹 · 레벨 테스트 한 덩어리 칸도 최대 180분.
예약 마감(수업 3시간 전) · 취소 규칙 · 오류 코드는 전부 그대로다.

**반장 계약 한 줄**: 길이별 판수는 서버가 준다 — `personalLengths: [{ min, games }]` 를 그대로 쓰고 앱에 5 · 8 · 10 표를 두지 않는다.

| 어디 | 무엇 |
|---|---|
| `GET /availability`(수강생) | `personalDurations: [60, 90, 120, 150, 180]`(숫자 배열 · 구버전 호환) + **새 `personalLengths`** |
| `GET /slots`(트레이너) | **새 `personalLengths`** · **새 `groupLengths: [30, 60, 90, 120, 150, 180]`**(그룹 칸 길이) · 레벨 테스트 칸은 `levelTest.lengths: [60, 90]`(§9.25) |
| `POST /bookings`(수강생) · `POST /slots/:id/bookings`(대신 넣기) | `durationMin` 에 150 · 180 을 받는다 → `gamesHeld` 13 · 15 |
| `POST /slots`(칸 열기 · 매주 반복) | 그룹 `durationMin` 최대 180 · 레벨 테스트는 60 · 90만(§9.25) · 개인은 종전대로 30분 칸(최대 24시간) |
| 「완료 · 기록하기」의 「시간 달라짐」 · 수업 기록하기(§9.9) | `games` 1~50 그대로 — 길이로 고르게 하면 `personalLengths` 로 판수를 채워 보낸다 |

```json
"personalLengths": [ { "min": 60, "games": 5 }, { "min": 90, "games": 8 }, { "min": 120, "games": 10 },
                     { "min": 150, "games": 13 }, { "min": 180, "games": 15 } ]
```

- 판수는 DB 가 정한다(§47 `book_slot`). JS 표(`lesson-lengths.cjs`)와 DB 식이 같은지는 단위 시험이 매 커밋 대조한다.
- 봇 `/수업등록` 「시간」 칸도 2시간 30분 · 3시간을 고를 수 있다. 사이트 차감 안내에도 두 길이를 더했다.

## 9.12 오너 범위 · 직강 회차 — `GET /api/trainer-portal/students` ✅ **서버 구현 (2026-09-30 · 오너 지시 · 결제 묶음 다음 1순위)**

오너(staff `role='owner'`)가 트레이너 앱에 로그인하면 지금은 담당 7명(직강생)만 보인다.
**오너 계정이면 전체 수강생**을 내리고, 모든 계정에 **직강 회차**를 붙인다(직강생에게 「0판」 대신 회차).

### 모든 계정 — `students[].courses` 추가

```json
"courses": [ { "level": "심화반", "scheme": "new", "status": "active",
               "unitsTotal": 12, "completedUnits": 3, "remainingUnits": 9, "attendanceKnown": true,
               "nextSession": { "date": "2026-10-04", "startTime": "14:00", "endTime": "17:00", "type": "direct" } } ]
```

- 강의(`courses`)가 `active` · `paused` 인 것만. 없으면 **빈 배열**. 끝난 강의(`done`)는 트레이너 앱 목록에서 빠진다.
- `ownerConfirmedUnits`(number · 2026-10-01 §58) — 수강생 앱 §7.1 과 같은 키 · 같은 뜻(출석 기록 없이 오너가 확인한 회차 · 없으면 0).
- 뜻은 수강생 앱 §7.1 과 같다. **`attendanceKnown === false` 면 `completedUnits` · `remainingUnits` 를 그리지 말 것** —
  구 체계 강의는 출석 행이 없어(실측 강의 18개 · 출석 행 전체 5개) 0 이 「0회 진행」이 아니라 「미상」이다.
  그때는 `unitsTotal` 만(예: 「심화반 12회」).
- 표시 권장: `courses` 가 있고 `registeredGames` 가 0 이면 판수 대신 회차를 보인다. 둘 다 있으면 둘 다.
- `nextSession` 은 예정 회차가 없으면 `null`. 계산은 수강생 앱 §7.1 과 **같은 함수**(`course-progress.cjs`)다.
- `isTest`(boolean · **모든 계정** · 2026-09-30 반장 요청) — 테스트 계정(`test-accounts.cjs` 표 · 공개 지표도 이 표로 뺀다).
  앱은 표시명(「테스트」로 시작) 대신 이 값으로 가린다.
- `inMyScope`(boolean · **모든 계정**) — 기록 · 예약 · 일기 · 복기를 할 수 있는 범위(담당 ∪ 최근 90일)에 드는가.
  트레이너 계정은 늘 `true`. 오너 계정의 `false` 행은 **보기만** — 쓰기 버튼을 감출 것(눌러도 403 `scope_denied`).
  오너 범위를 넓힌 것은 **이 목록뿐**이다. 쓰기 범위는 그대로다(남의 수강생을 보는 것과 대신 기록하는 것은 다른 권한).

### 오너 계정만 — 범위 · 추가 키

- 최상위 `scope`: 오너 `"all"` · 트레이너 `"mine"`(지금과 같은 범위).
- 최상위 `trainers`: `[{ "trainerKey": "…", "trainerName": "준구", "colorKey": "ink" }]` — 활성 트레이너 + 오너. **필터 칩**용.
  `colorKey` 는 아래 §9.14 「색 점」 참조(2026-10-01 추가).
- 범위(오너): 상태 `active` · `paused` 전원(합친 명부 · `prospect` 제외) ∪ 최근 90일 수업이 있는 수강생 ∪ 진행 중 강의 수강생.
  실측 약 80명 — 페이지 없이 한 번에 내린다. 정렬은 이름순. 트레이너 필터는 **앱이** `assignedTrainer.trainerKey` 로 거른다
  (`null` = 「담당 없음」 칩).
- 테스트 계정은 **원장 목록에서 기본으로 빠진다**(2026-10-01 · §9.21.8) — `?includeTest=1` 이면 들어온다.
- 행마다 추가(오너만):

| 키 | 타입 | null | 뜻 |
|---|---|---|---|
| `assignedTrainer` | `{ trainerKey, trainerName }` | **가능** | 담당(`students.trainer_id`). 없으면 null |
| `remainingByTrainer` | `[{ trainerKey, trainerName, remaining }]` | 아니오 | 트레이너별 잔여 — 수강생 앱 `/summary` 의 같은 이름 배열과 **같은 식 · 같은 순서**(§41b). 잔여 0 인 트레이너 · 트레이너 없는 등록은 빠지고, 음수는 그대로, 잔여 내림차순. 빈 배열 가능 |
| `appLinked` | boolean | 아니오 | 수강생 앱에 연결됐는가(디스코드 연결 · 실측 활성 75명 중 18명) |

- 기존 키는 뜻이 같다. `isPrimary` = 오너 담당 여부 · `remainingMine` = 오너 몫. `registeredGames` 등 합계는 트레이너 없는 등록도 센다(종전 그대로).
- ⚠️ 키 이름 `trainerKey` — 트레이너 응답 가드가 `trainerId` 를 **정확 일치로** 막는다(내부 id 누출 방벽). 값은 수강생 앱
  `remainingByTrainer[].trainerId` 와 **같은 불투명 id** 다(같은 트레이너면 같은 문자열).

## 9.13 원장 대시보드 최소판 — `GET /api/trainer-portal/owner/dashboard` ✅ **서버 구현 (2026-09-30 · 오너 전용)**

#385 설계(`docs/owner-dashboard-alerts-design.md`)의 **최소판**이다 — 오늘 · 이번 주 전체 수업 · 처리 대기 · 트레이너별 표 · 색.
금액 · 정산 카드는 없다(그래서 트레이너 포털에 둔다 · 금액이 붙는 전체판은 #385 대로 별도 게이트).

- 인증: 트레이너 앱 세션 그대로. **`role='owner'` 가 아니면 403 `owner_only`**.
- 질의: `?date=YYYY-MM-DD`(선택 · 기본 오늘 KST) — 그 날이 든 **월~일**이 「이번 주」다.

```jsonc
{
  "asOf": "2026-10-01T02:00:00Z",
  "today": "2026-10-01",
  "week": { "from": "2026-09-28", "to": "2026-10-04" },
  "cards": [
    { "key": "pending",      "label": "처리 대기",     "value": 2,  "color": "red" },
    { "key": "lessonsToday", "label": "오늘 수업",      "value": 5,  "color": null },
    { "key": "lessonsWeek",  "label": "이번 주 수업",   "value": 18, "color": null },
    { "key": "openSlots72h", "label": "72시간 열린 칸", "value": 40, "color": "green" }
  ],
  "lessons": [                                   // 이번 주 전체 · 날짜 · 시각순(오늘 것은 앱이 date 로 거른다)
    { "key": "…", "kind": "booking", "date": "2026-10-01", "startAt": "2026-10-01T02:00:00Z", "durationMin": 60,
      "lessonType": "personal", "trainerKey": "…", "trainerName": "현태",
      "students": [ { "id": "…", "displayName": "…", "pubgName": null } ], "status": "booked" },
    { "key": "…", "kind": "record", "date": "2026-09-30", "startAt": null, "durationMin": null,
      "lessonType": null, "trainerKey": "…", "trainerName": "준구",
      "students": [ … ], "games": 5, "source": "bot" },
    { "key": "…", "kind": "course", "date": "2026-10-04", "startAt": "2026-10-04T05:00:00Z", "durationMin": 180,
      "label": "…", "trainerKey": "…", "trainerName": "무리", "students": [ … ], "status": "scheduled" }
  ],
  "pending": [
    { "kind": "payment_request",    "label": "입금 신청",     "count": 2, "oldestAt": "…", "color": "red" },
    { "kind": "adjustment_request", "label": "판수 조정 요청", "count": 0, "oldestAt": null, "color": "green" },
    { "kind": "link_request",       "label": "연결 신청",     "count": 0, "oldestAt": null, "color": "green" },
    { "kind": "booking_review",     "label": "완료 확인 필요", "count": 0, "oldestAt": null, "color": "green" }
  ],
  "trainers": [
    { "trainerKey": "…", "trainerName": "현태", "colorKey": "gold", "lessonsToday": 3, "lessonsWeek": 12, "gamesWeek": 55,
      "openSlots72h": 20, "openSlots7d": 36, "assignedActive": 39, "needsReview": 0, "color": "yellow" }
  ],
  "thresholds": { "pendingRedHours": 6, "slotsRedWindowHours": 72, "slotsYellowWindowDays": 7 }
}
```

- `lessons[].kind`
  - `booking` = 예약(개인은 머리 예약 1건 = 수업 1개 · 그룹은 칸 1개 = 수업 1개 · 취소 제외).
    `status` ∈ `booked` · `pending_review` · `done` · `no_show`(그룹은 가장 앞선 단계).
  - `record` = **예약 없이 기록한 수업**(봇 `/수업등록` · 앱 「수업 기록하기」). 같은 날 · 같은 트레이너 · 같은 수강생의
    `done` 예약이 있으면 그 예약과 같은 수업이라 빼고 센다. 그룹은 한 번에 넣은 행을 한 수업으로 묶는다. `games` = 1인 판수.
    `source` ∈ `app` · `bot` · `manual`(오너 SQL · 이관). 판수 조정(`adjreq`) · 봇 `/판수정정` 행(양수 포함) · 0 이하 행은 수업이 아니라 뺀다.
  - 레벨 테스트 예약도 `booking` 이다(`lessonType: "consult"`). 취소된 예약 · 칸 · 회차는 없다.
  - `key` 는 목록 안에서 유일한 불투명 문자열(React key 용). `booking` 의 `key` 는 트레이너 칸 목록의 예약 id 와 같은 값이다(머리 예약).
  - `course` = 직강 회차(`course_sessions`). `status` ∈ `scheduled` · `done` · `cancelled`.
  - `slot` = **예약도 출석도 없는 원장 직강 칸**(§61 · 2026-10-01 오너 검수 「오늘 · 이번 주 수업에 직강 포함」) —
    `{ key, kind:"slot", date, startAt, durationMin, lessonType:"course", courseLevel, trainerKey, trainerName, students:[], status }`
    · `key` = 트레이너 칸 목록의 칸 id(불투명 `slot`) · `status` = 칸 상태(`open` · `closed`) · `courseLevel` = 반 키(반 없는 칸이면 null).
    직강 칸은 예약이 생기면 `booking`(명단) → 출석을 받으면 `course`(회차) 줄로 **한 번만** 나온다. `cards` 의 오늘 · 이번 주 수업과 트레이너 표 `lessonsToday` · `lessonsWeek` 가 이 줄까지 센다.
- `pending[].color` — 🔴 `red` = 가장 오래된 건이 **6시간 초과** · 🟡 `yellow` = 있음 · 🟢 `green` = 없음(#385 §1.2).
  `booking_review` 는 수업 단위로 센다(그룹은 칸 하나 = 1건) · `oldestAt` = 수업이 끝난 시각. 부를 때마다 48시간 경과 예약을 먼저 옮긴다(트레이너 칸 목록과 같다).
- 열린 칸 = 지금부터 창 안 · `open` · 자리가 남은 칸(그룹은 예약 수 < 정원) · **레벨 테스트 칸 제외**. `?date` 와 무관하게 지금 기준이다(처리 대기도 같다).
  **원장 직강 칸도 든다**(§61 · 2026-10-01 오너 검수 「트레이너별 표 열린 칸에 직강 칸 포함」 — 원장 행 `openSlots72h` · `openSlots7d` 와 `openSlots72h` 카드 합).
  원장 행 색은 종전대로 열린 칸으로 판정하지 않는다.
- `?date` 형식이 틀리면 400 `invalid_body`. `trainers[]` 순서 = 트레이너 이름순 · 오너 마지막(`/students` 의 `trainers` 와 같다).
  `booking_review` = 끝났는데 「완료」를 안 누른 예약(`pending_review`).
- `trainers[]` — 활성 트레이너 + 오너. `gamesWeek` = 이번 주 기록 판수 합(조정 제외). `assignedActive` = 담당 활성 수강생 수.
  `colorKey` = 트레이너 고정 색 키(§9.14 「색 점」 · `/students` 의 `trainers[]` 와 같은 값). 상태색 `color` 와 다른 칸이다.
  `color`: 🔴 72시간 열린 칸 0 · 🟡 7일 열린 칸 < 담당 활성 수 또는 `needsReview` > 0 · 🟢 나머지.
  **오너 행은 열린 칸 기준을 쓰지 않는다**(직강만 해서 칸을 열지 않는다 — 늘 🔴 이 되면 소음이다).
- `color` 값은 `red` · `yellow` · `green` · `null`(색 없는 카드). 기준값은 `thresholds` 로 같이 내린다
  (#385 전체판에서 `ops_settings` 표로 옮긴다 — 앱 배포 없이 바꾸려고).
- 수강생 색(#385 §1.1 · 잔여 · 활동 기준)은 **이번 최소판에 없다** — 오너 판정 1건(「첫 구매 판수」 정의) 뒤 전체판에서.

## 9.14 수강생 목록 개편 — `GET /students` 추가 키 (2026-09-30 · 오너 확정 · 반장 요청 1~6)

**모든 계정**(트레이너 · 오너) 행에 아래가 붙는다. 기존 키는 뜻 그대로다.

| 키 | 타입 | null | 뜻 |
|---|---|---|---|
| `listState` | `"active"` · `"hold"` · `"done"` | 아니오 | 목록 탭 — 진행 중 · 보류 · 종료. **서버가 매번 판정**(저장하지 않는다) |
| `holdSince` | date | **가능** | 보류가 시작된 날. `hold` 일 때만 |
| `endedOn` | date | **가능** | 「종료」를 누른 날(§9.17). `done` 일 때만 |
| `level` | `"advanced"` · `"intermediate"` · `"beginner"` | **가능** | 심화 · 중급 · 초급. `null` = 미분류 |
| `levelSource` | `"course"` · `"set"` | **가능** | `course` = 직강 반 레벨(자동 · 못 바꾼다) · `set` = 트레이너 · 원장 · 레벨 테스트가 정함 · `null` = 미분류 |
| `nextBooking` | `{ startAt }` | **가능** | 다음 예약(잡힌 예약 · 지금 이후 · 가장 빠른 것). 트레이너 = 나와의 예약 · 오너 = 누구와든 |
| `currentPack` | `{ size, remaining, total }` | **가능** | 지금 쓰는 묶음 — **내 판수 기준**(§9.2 `remainingMine` 과 같은 축). 줄에 「`remaining`/`size`」(예 「1/33」) |
| `appLinked` | boolean | 아니오 | 수강생 앱 연결 여부(종전 오너만 → **모든 계정**) |
| `assignedTrainer` | `{ trainerKey, trainerName }` | **가능** | 담당 트레이너(종전 오너만 → **모든 계정**) |
| `courseState` | `"active"` · `"paused"` | **가능** | 직강 상태 한 낱말(§61 · 2026-10-01 오너 검수 「직강 멈춤 상태를 응답에」) — 진행 중 강의가 하나라도 있으면 `active` · 멈춘 강의만 있으면 `paused`(「직강 멈춤」 표시) · 없으면 null. `courses[].status` 를 줄인 값이다 |

- 최상위 `trainers`(`[{ trainerKey, trainerName, colorKey }]` · 활성 트레이너 + 원장)도 **모든 계정**에 내린다.
- **색 점** = 트레이너 색이다. 서버는 **색 키**만 준다 — `colorKey` ∈ `"gold"` · `"ink"` · `"grey"` · `null`
  (2026-10-01 · 오너 지시 「트레이너 번호에 고정」 · 현태 `gold` · 준구 `ink` · 원장 `grey`). 실제 색값은 앱이 정한다.
  행은 `assignedTrainer.trainerKey` 로 `trainers[]` 에서 키를 찾아 칠한다(`null` = 담당 없음 색). 수강생 개별 색은 없다.
  **목록 순서로 칠하지 않는다** — 트레이너가 늘면 색이 한 칸씩 밀린다. `colorKey: null` = 아직 키가 없는 트레이너(앱 기본색).
  `/owner/dashboard` 의 `trainers[]` 도 같은 키를 싣는다.
  트레이너가 10명까지 늘어도 가를 수 있게 **`colorSlot`(1~10)** 을 같이 싣는다(2026-10-04 · §9.33.6 · `colorKey` 는 그대로).
- 레벨 묶음 순서는 앱이 정렬한다: `advanced` → `intermediate` → `beginner` → `null`(미분류).
- 오너 행만 `packsByTrainer: [{ trainerKey, trainerName, size, remaining, total }]` — 트레이너별 지금 묶음.
  집합 · 순서는 `remainingByTrainer` 와 같다. 트레이너 칩을 고르면 그 트레이너 줄을, 「전체」면 `[0]` 을 쓴다.
  오너 행의 `currentPack` 은 **원장 본인 몫**이다(`remainingMine` 과 같은 뜻).

### `listState` 판정 (오너 확정 9/30)

| 값 | 조건 |
|---|---|
| `done` 종료 | 트레이너가 「종료」를 눌렀고(§9.17) **그 뒤에** 새 수업 · 새 등록 · 잡힌 예약이 없다. 생기면 자동으로 풀린다 |
| `hold` 보류 | 잡힌 예약이 없고, 기준일 **다음 날부터 14일이 지났다**(기준일 + 15일째부터). 기준일 = 마지막 수업일(판수 조정 행 제외 · **직강 출석 포함** §61 2026-10-01 — 트레이너 목록은 그 트레이너가 진행한 회차만) → 없으면 가장 최근 등록 시작일 → 없으면 명부 등록일 |
| `active` 진행 중 | 나머지. 예약이나 수업이 생기면 보류에서 자동으로 돌아온다 |

- 트레이너 계정 = **나와의** 기록 기준(마지막 수업 · 예약 · 등록 · 종료 모두 나). 병행수강생은 다른 트레이너와 수업해도
  내 목록에선 보류일 수 있다 — 나와의 흐름이 멈췄다는 뜻이다.
- 오너 계정 = 누구와든 기준. **진행 중 직강(`active`)**이 있으면 늘 `active`. **멈춘 직강(`paused`)만 있으면 직강이 진행 중을 붙잡지 않는다** —
  레슨 · 예약 · 등록 날짜로 위 표대로 판정한다(10/14 지휘 판단 · 오너 위임 「보류처리 승인」 · 직강 멈춤 칩 `courseState: "paused"` 는 그대로). `done` 은 관계있는 트레이너(등록 · 수업 · 담당)
  **전원**이 종료했을 때.
- **`status` 와 다르다.** `status`(active · paused · done)는 **명부 상태**다 — 오너 · 봇(`/수료처리`)이 바꾸는 수강 등록 자체의 상태.
  `listState` 는 트레이너 앱 탭 — 수업 흐름을 매번 계산한 값이다. 둘은 따로 논다(명부 done 인데 최근 90일 수업이 있어
  목록에 뜨면 `listState` 는 그 수업 기준이다). 「쉬는 중」 수동 버튼은 없다(오너 확정 — 보류는 자동).

### `currentPack` (지금 쓰는 묶음 · 반장 요청 4 — **내 판수 기준**으로 정했다)

- 묶음 = 등록 한 건(산 판수 10 · 21 · 33 …). 이월(`carry_games`)은 맨 앞 묶음 하나(담당 트레이너 몫).
- **먼저 산 묶음부터** 쓴다. 쓴 판수 = 수업 + 조정 + 예약 선차감 — `remainingMine` 과 같은 축이라 `total` = `remainingMine`.
- 예: 21판 두 묶음을 사고 25판 썼다 → `{ size: 21, remaining: 17, total: 17 }` · 33판 묶음에서 32판 썼다 → 「1/33」.
- 다 쓰고 넘쳤으면 마지막 묶음 기준이다(`remaining` = `total` ≤ 0). 내 등록 · 이월이 없으면 `null`.
- 합계 기준이 아닌 이유: 예약 판정이 트레이너별 잔여를 본다(§9.2). 합계로 「1/33」을 보이면 병행수강생에서 예약 결과와 어긋난다.

## 9.15 수강생 상세 — `GET /students/:id` · `GET /students/:id/games-ledger` (2026-09-30 · 반장 요청 7)

범위: 트레이너 = 담당 ∪ 최근 90일(밖이면 403 `scope_denied`) · 오너 = 전체(합친 명부 제외 · 없으면 404 `not_found`).

```jsonc
{
  "student": { /* §9.14 의 한 행과 같은 모양 */ },
  "games": {
    "registeredGames": 54, "lessonGames": 40, "adjustedGames": 5, "playedGames": 45,
    "heldGames": 5, "remainingGames": 4,
    "byTrainer": [
      { "trainerKey": "…", "trainerName": "현태", "registered": 54, "lessonGames": 40, "adjustedGames": 5,
        "held": 5, "remaining": 4, "currentPack": { "size": 21, "remaining": 4, "total": 4 } }
    ]
  },
  "canEnd": false
}
```

- `registeredGames` = **누적 등록**(이월 포함) · `lessonGames` = **누적 수업**(조정 제외) · `adjustedGames` = 조정 순합 ·
  `playedGames` = 둘의 합(종전 뜻) · `remainingGames` = 합계 잔여(종전 `/students` 와 같다).
- `byTrainer` — 등록 · 수업 · 선차감 · 이월 중 하나라도 있는 트레이너 전원(잔여 0 포함). 잔여 내림차순.
  `remaining` 은 §41 트레이너별 잔여와 같은 식이다.
- `canEnd` — 내 판수(`remainingMine`)가 0 이하라 「종료」(§9.17)를 누를 수 있는가.
- **판수 내역**: `GET /students/:id/games-ledger` → 수강생 앱 §7.4 와 같은 모양(트레이너 키는 `trainerKey`). 되돌린 조정도
  **보인다**(트레이너 화면은 검산용이라 두 줄 다 남긴다 · 수강생 화면만 뺀다).

### 9.15.1 내역 자가 검증 · 이번 달 (2026-12-04 · Item #102 · 더하기만 · DDL 없음)
12/4 현태 「유정현님 차감 잘 됐는지 확인 부탁」 문의 → 트레이너가 내역 화면에서 스스로 검산하게 키를 더한다. 옛 앱은 모르는 키를 무시한다.

- `GET /students/:id/games-ledger` 추가 키
  - `rows[].source` — 수업 · 조정 줄만: `app`(예약 「완료」 · 수업 기록하기) · `auto`(24시간 자동 완료) · `bot`(/수업등록) · `adjustment`.
    판정은 `GET /students/:id/lessons` 의 `source`(§9.29.3)와 같다(`games-view.cjs` `entrySource`). 메모 본문은 싣지 않는다(가드가 `memo` 어간을 막는다).
  - `rows[].sameDay` — 취소하지 않은 수업 줄이 **같은 날 2건 이상**이면 그 줄마다 건수(트레이너가 달라도 센다). 막지 않고 보여 주기만 한다(하루 두 타임은 정상).
  - `sameDayDates` — 위 날짜 목록(중복 없음 · 오래된 순).
  - `totals` — `{ registered, used, held, remaining }` = 등록(이월 + 등록) · 차감(수업 + 조정 순합) · 예약 대기 · 남은 것. `registered − used − held = remaining`(내역 마지막 누계).
- 등록 줄 `label` — `「33P 등록」`(12/1 P 전환 전에 시작한 옛 판 수강권 · 1판 = 1P 그대로) · `「33P 충전」`(전환 뒤). 종전 `「33판 등록」` 은 쓰지 않는다. 수강생 앱 §7.4 도 같은 라벨을 받는다.
- `GET /students` 추가 키 `month` — `{ month: "2026-12", lessons, games, students }` = 이번 달(KST) **내가 진행한** 수업 기록 건수 · 차감 P · 수강생 수(조정 · 취소 제외).
  같은 벌크 조회에서 센다(추가 읽기 없음). 범위가 빈 계정은 키가 없다.

## 9.16 레벨 — `PUT /students/:id/level` · 레벨 테스트 「완료」 (2026-09-30 · 오너 확정 · 반장 요청 8)

```json
PUT /api/trainer-portal/students/:id/level   { "level": "intermediate" }   → { "level": "intermediate", "levelSource": "set" }
```

- `level` ∈ `"advanced"` · `"intermediate"` · `"beginner"` · `null`(미분류로 되돌림). 그 밖은 400 `invalid_body`.
- 누가: **트레이너 = 내 범위(담당 ∪ 최근 90일) 수강생 · 원장(오너) = 전체**. 범위 밖 403 `scope_denied`.
- **직강생**(진행 중 강의 active · paused)은 409 `level_from_course` — 반 레벨(심화반 → advanced …)이 자동으로 따라간다.
- 레벨 테스트 「완료」 — `POST /bookings/:id/complete` body 에 `level`(선택 · 같은 값 집합)을 실을 수 있다.
  **레벨 테스트 예약에만** — 다른 예약에 실으면 400 `invalid_body`. 응답에 `levelApplied`(boolean · 직강생이면 false).
- 바뀐 기록은 `admin_audit` 에 남는다(누가 · 언제 · 전 → 후).

## 9.17 종료 · 주간 보류 DM (2026-09-30 · 오너 확정)

- `POST /students/:id/end` → `{ "listState": "done", "endedOn": "2026-10-01" }`
  - **내 판수(`remainingMine`)가 0 이하일 때만.** 남아 있으면 409 `games_left` `{ "remaining": 3 }`.
  - 범위 = 내 범위(담당 ∪ 최근 90일). 원장 계정도 **원장 본인 몫** 기준이다.
- `DELETE /students/:id/end` → 종료 취소(잘못 눌렀을 때) → `{ "listState": "…" }`(다시 판정한 값).
- 새 수업 · 새 등록 · 잡힌 예약이 생기면 **자동으로 풀린다**(누를 필요 없음 · §9.14 판정).
- **주간 DM** — 매주 월요일 10:00 KST. 트레이너(원장 포함)마다 **지난 7일 안에 보류로 넘어간 내 수강생**을 한 번에 보낸다.
  없으면 보내지 않는다. 앱은 할 일 없음.

## 9.18 판수 직접 조정 — §9.10 흐름 변경 (2026-09-30 · 오너 확정 · 판수 계산 변경 OK · 반장 요청 9 · 10)

**트레이너가 자기 수강생 · 자기 판수를 바로 조정한다.** 한 번에 **±10판 이하 = 바로 반영**, 넘으면 종전처럼 오너 승인 카드.

**POST /adjustments** — body 는 §9.10 그대로 + `kind` 에 `other`(기타)가 더해진다. `reason`(2~200자) 필수는 그대로.

| `kind` | 칩 | `remainingDelta` |
|---|---|---|
| `correction` | 정정 | ±1~50 |
| `late_cancel` | 늦은 취소 | 보내지 않음 → −3 |
| `no_show` | 노쇼 | 보내지 않음 → −5 |
| `compensation` | 보상 | +1~50 |
| `other` | 기타 | ±1~50 |

- 트레이너: `|remainingDelta|` ≤ 10 → **바로 반영**(`status: "applied"`) · 11 이상 → 오너 승인 요청(`status: "pending"` · 종전 카드).
- 원장(오너) 계정: 늘 바로 반영(±50까지 · 자기 자신에게 승인 카드를 보내지 않는다).
- **늘리는(+) 조정**은 바로 반영돼도 오너에게 알림 DM(승인 불필요 · 특이사항).
- **정산이 끝난 달**(잠긴 달)의 날짜면 409 `period_locked` `{ "period": "2026-09" }` — 그 달은 원장만 조정한다.
  수업 기록하기(§9.9)도 같다.
- `booking_exists` · `request_pending` · `scope_denied` 는 §9.10 그대로.

**응답** — 바로 반영

```json
{ "requestId": "…", "status": "applied", "kind": "no_show", "remainingDelta": -5, "playedAt": "2026-10-01",
  "remainingBefore": 12, "remainingAfter": 7, "revertibleUntil": "2026-10-02T03:10:00Z", "ownerNotified": false }
```

- `remainingBefore` · `remainingAfter` = 그 트레이너 기준 잔여(§41). `ownerNotified` = + 조정 알림이 갔는가(− 조정은 false).
- 승인 요청(`pending`)의 응답은 §9.10 그대로다.

**GET /adjustments** — 트레이너 = 내 조정 최근 30건 · 원장 = **전 트레이너** 최근 50건(+ `trainer: { trainerKey, trainerName }`).
행마다 §9.10 키 + 아래:

| 키 | 뜻 |
|---|---|
| `status` | `pending` · `applied`(바로 반영) · `approved`(오너 승인으로 반영) · `rejected` · `cancelled` · `reverted` |
| `mode` | `direct`(바로) · `approval`(승인 요청) |
| `remainingBefore` · `remainingAfter` | 반영 전 → 후(그 트레이너 기준 · 반영 전이면 null) |
| `revertibleUntil` | 되돌릴 수 있는 마감(ISO) · 못 되돌리면 null |
| `revertedAt` | 되돌린 시각 · 없으면 null |

**POST /adjustments/:id/revert** → `{ "status": "reverted", "remainingAfter": 12 }`

- **원장 승인 대상이 아니다.** 내가 **바로 반영한** 조정만 · 반영 뒤 **24시간 안**만.
- 오너가 승인한 조정(11판 이상)은 되돌리기 없음 — 409 `not_revertible`(새 조정으로 바로잡는다).
- 24시간 지남 409 `revert_window_passed` · 이미 되돌림 409 `already_reverted` · 잠긴 달 409 `period_locked`.
  원장 계정은 24시간 제한이 없다.
- 되돌리기는 판수 행을 **지우지 않고 반대 행을 넣는다** — 그 행에 달린 기록이 사라지지 않게. 수강생 판수 내역에서는
  둘 다 빠진다(§7.4).
- `DELETE /adjustments/:id`(대기 요청 취소)는 §9.10 그대로 — 대기(`pending`) 요청만.

**기록 · 표시**
- 조정 1건 = 요청 한 줄에 누가 · 언제 · 종류 · 사유 · 전 → 후 · 되돌림까지 남는다.
- 수강생 앱: `/summary` 잔여가 바로 바뀌고 판수 내역(§7.4)에 「조정」 줄로 바로 보인다.
- 예약 → 「완료」 차감은 그대로다. 단 **같은 날 판정에서 조정 행을 뺀다**(DDL §50) — 오늘 날짜로 조정한 뒤 오늘 예약
  「완료」를 누르면 종전에는 「이미 기록됨」으로 판수 없이 닫혔다(봇 · 앱 수업 기록하기는 이미 조정 행을 빼고 있었다).

## 9.19 일정 직접 변경 — 옮기기 · 길이 · 칸 수정 · 닫기 · 반복 · 조회 (2026-09-30 · 오너 확정 · **계약 · 서버 구현 전**)

> 판수 계산 · 예약 규칙이 바뀌는 부분(선차감 재계산 · 늦은 변경 +1판 · 거절 = 취소)은 **오너 OK 뒤 운영**한다.
> 서버 DDL 은 §52(새 칸 `trainer_slots.series_id` · 새 표 `booking_changes` · 함수)다 — §51 은 역할군 봇 몫.
> 9/30 실측: 앞으로 잡힌 칸 76개(전부 빈 칸) · 앞으로 잡힌 예약 0건 · 반복으로 만든 칸 0건 → 옛 데이터 이관이 없다.

### 공통 규칙

| 규칙 | 내용 |
|---|---|
| 누가 | 트레이너 = **내 칸 · 내 칸에 걸린 예약만** 바꾼다. 원장도 바꾸기는 자기 칸만 · 보기는 전체(§9.19.6 `all=1`) |
| 시작한 수업 | 시작 시각이 지난 예약 · 칸은 못 바꾼다 → 409 `lesson_started`. 끝난 수업의 판수 · 날짜는 「완료」의 `games` · `playedAt` 으로 고친다 |
| 3시간 — 새 시각 | 예약이 걸린 수업을 **지금부터 3시간 안의 시각으로** 옮기지 못한다 → 409 `too_soon`. 수강생이 알림을 보고 답할 시간이다(예약 마감과 같은 3시간). 길이만 바꾸거나 예약 없는 빈 칸을 옮길 때는 걸지 않는다 |
| 3시간 — 늦은 변경 보상 | **원래 시작까지 3시간 안**에 트레이너가 예약을 옮기거나(시작 시각이 바뀜) 칸을 닫아 취소하면 그 수강생에게 **+1판**(보상 · 그 트레이너 판수로 · 판수 내역에 「보상」 줄). 길이만 바꾸면 보상 없음 · 레벨 테스트 예약은 보상 없음(판수를 쓰는 예약이 아니다). 수강생이 [안 돼요]를 눌러도 보상은 남는다. 오너가 인정하는 사유면 판수 조정(§9.18)으로 되돌린다 |
| 겹침 | 옮길 자리 · 늘릴 자리에 내 다른 칸이 있으면 409 `slot_taken` — 단 **예약 없는 개인 빈 칸은 예약이 흡수**한다. 칸이 없는 시간이면 서버가 칸을 만든다(30분 격자) |
| 판수 | 개인은 길이표대로 선차감을 다시 잡는다(60 5 · 90 8 · 120 10 · 150 13 · 180 15). 늘릴 때 그 트레이너 잔여가 모자라면 409 `insufficient_games { need, remaining }`. 그룹 · 레벨 테스트는 선차감 0 그대로 |
| 수강생 확인 | 예약이 바뀌면 수강생 DM **[괜찮아요] [안 돼요]**. 안 돼요 = 그 예약 취소 · 판수 전부 복원 · 벌점 없음 · 트레이너에게 DM. **답이 없으면 바뀐 대로 간다.** 수업이 시작되면 버튼은 더 안 먹는다 |
| 알림 시점 | 수강생 DM 과 늦은 변경 보상은 **바꾼 뒤 20초 지나서 한 번** 나간다. 그 사이 원래대로 돌아오면(§9.19.5 되돌리기) 알림 · 보상 없이 끝난다. 20초 안에 여러 번 바꾸면 처음 → 마지막 한 통이다 |
| DM 을 못 받는 수강생 | 디스코드 연결이 없으면 DM 이 안 간다 → 응답 `studentNotice: "no_link"`(트레이너가 직접 알린다). 수강생 앱에도 같은 확인 카드를 띄울 수 있다(§9.19.7) |

### 9.19.1 개인 예약 옮기기 · 길이 바꾸기 — `PATCH /bookings/:id`

```json
PATCH /api/trainer-portal/bookings/:id
{ "startAt": "2026-10-02T11:00:00Z", "durationMin": 90, "freeOld": "open" }
```

- `:id` = 예약 id(`GET /slots` · `GET /schedule` 의 `bookings[].id` — 머리 예약). **옮겨도 예약 id 는 그대로다.**
- `startAt`(30분 격자) · `durationMin`(60 · 90 · 120 · 150 · 180) 중 하나 이상. 둘 다 없으면 400 `invalid_body`.
  지금과 같은 값이면 바꾸지 않고 `{ "changed": false }`.
- `freeOld` — 예약이 빠져서 비는 옛 칸: `"open"`(기본 · 다시 열려 다른 수강생이 잡을 수 있다) · `"close"`(닫는다).
- 개인 예약만. 그룹 · 레벨 테스트 예약은 칸째 옮긴다(§9.19.2 가) → 409 `not_personal`.

응답
```json
{ "changed": true,
  "booking": { "id": "…", "startAt": "2026-10-02T11:00:00Z", "durationMin": 90, "gamesHeld": 8 },
  "gamesHeldBefore": 5, "late": false, "studentNotice": "pending", "changeId": "…" }
```
- `late` = 늦은 변경(원래 시작 3시간 안 · 시작 시각이 바뀜) → 20초 뒤 +1판.
- `studentNotice` ∈ `pending`(20초 뒤 DM) · `no_link`(DM 을 못 보낸다).
- 오류: 400 `invalid_body` · 404 `not_found` · 403 `scope_denied` · 409 `lesson_started` · `too_soon` · `slot_taken` ·
  `insufficient_games { need, remaining }` · `not_personal`

### 9.19.2 칸 바꾸기 — `PATCH /slots/:id`

칸 종류에 따라 body 가 둘로 갈린다.

**(가) 그룹 · 레벨 테스트 칸(한 덩어리 칸)**
```json
{ "startAt": "2026-10-02T11:00:00Z", "durationMin": 120, "capacity": 4, "scope": "this" }
```
- 셋 중 하나 이상. **걸린 예약은 칸과 같이 옮겨진다** — 예약자마다 확인 DM · 늦은 변경이면 예약자마다 +1판.
- `capacity` 1~8 · 지금 예약 수보다 작으면 409 `capacity_below_booked { booked }`. 레벨 테스트 칸은 1 고정(다른 값 400).
- 예약 없는 빈 칸은 3시간 안으로도 옮길 수 있다(`too_soon` 없음).

**(나) 개인 빈 칸 범위 — 「열어둔 칸 범위 수정」**
```json
{ "startAt": "2026-10-02T10:00:00Z", "endAt": "2026-10-02T14:00:00Z", "scope": "this" }
```
- `:id` = 이어진 **개인 빈 칸 덩어리** 안의 아무 칸. 서버가 그 덩어리(같은 트레이너 · 30분씩 이어진 `open` 개인 칸)를 찾아
  새 범위로 맞춘다 — 범위 밖으로 나간 칸은 닫고 모자란 칸은 연다.
- 예약된 칸은 덩어리에 들지 않는다. 범위를 예약된 칸 쪽으로 넓히면 409 `slot_taken`(예약은 §9.19.1 로 옮긴다).
- 개인 칸에 `durationMin` · `capacity` 를 보내면 400. 한 번에 최대 24시간(종전 열기와 같다).

응답(가 · 나 같은 모양)
```json
{ "slots": [ /* 바뀐 칸 — §9.19.6 slots[] 한 줄 모양 */ ],
  "moved": [ { "bookingId": "…", "late": false, "studentNotice": "pending", "changeId": "…" } ],
  "series": { "updated": 0, "skipped": [] } }
```
- 오류: 400 `invalid_body` · 404 `not_found` · 403 `scope_denied` · 409 `lesson_started` · `too_soon` · `slot_taken` ·
  `capacity_below_booked`

### 9.19.3 닫기 — `DELETE /slots/:id` (넓힘) · `POST /slots/close` (새)

- `DELETE /slots/:id?scope=this|future` — 종전 그대로(걸린 예약 취소 · 판수 전부 복원 · 수강생 DM) +
  **늦은 취소면 예약자마다 +1판** + `scope=future` 면 반복의 뒤 회차까지 닫는다.
  예약이 걸린 개인 칸 하나를 닫으면 그 예약 전체가 취소되고 나머지 칸은 다시 열린다(종전 그대로).
- `POST /slots/close` — 여러 칸 · 하루를 한 번에.
  ```json
  { "slotIds": ["…", "…"] }     또는     { "date": "2026-10-02" }
  ```
  - 둘 중 하나만. `slotIds` 최대 96개(내 칸만 · 하나라도 남의 칸이면 403 · 아무것도 안 닫는다).
  - `date` = **「이날 전부 닫기」** — 그날(KST) 시작하는 내 살아 있는 칸 전부. 이미 시작한 칸은 빼고 닫는다.
- 응답(둘 다)
  ```json
  { "closed": 6, "cancelledBookings": [ { "bookingId": "…", "gamesRestored": 5, "late": false, "studentNotice": "sent" } ],
    "series": { "closed": 0 } }
  ```
  - `studentNotice` ∈ `sent` · `no_link`. 취소 알림은 20초를 기다리지 않고 바로 간다(닫기에는 되돌리기가 없다 — 아래).
- **닫기는 되돌리기가 없다.** 빈 칸은 `POST /slots/:id/reopen` 으로 다시 열 수 있지만 취소된 예약은 살아나지 않는다(수강생이 다시 잡는다).
  예약이 걸린 칸을 닫을 때는 앱이 먼저 한 번 확인을 받는다.

### 9.19.4 반복 시리즈 — 「이번 주만 / 앞으로 전부」

- `POST /slots` 의 `repeat` 로 만든 칸은 같은 `seriesId` 를 갖는다(응답 · `GET /slots` · `GET /schedule` 에 실린다 · 반복이 아니면 `null`).
- 바꾸기(§9.19.2) · 닫기(§9.19.3 DELETE)에 `scope`:
  - `"this"`(기본) — 이 회차만. **이 회차만 바꾸면 그 회차는 반복에서 빠진다**(`seriesId: null`) — 뒤에 「앞으로 전부」를 바꿔도 따라가지 않는다.
  - `"future"` — 이 회차와 그 뒤 회차 전부. 시각은 **같은 만큼 민다**(이 회차에서 +1시간이면 뒤 회차도 각자 +1시간) ·
    길이 · 정원은 같은 값으로 · 개인 빈 칸 범위는 같은 모양으로.
  - 뒤 회차 중 겹쳐서 못 바꾸는 회차는 건너뛰고 `series.skipped[]`(KST 날짜)에 싣는다 — 만들 때(§9.4)와 같은 규칙.
    지금 회차가 막히면 409 로 아무것도 안 바뀐다.
  - 뒤 회차에 걸린 예약도 같이 옮겨지고 예약자마다 확인 DM(늦은 변경이면 +1판).
- 예약(§9.19.1)에는 `scope` 가 없다 — 예약은 늘 한 건씩이다.

### 9.19.5 되돌리기(5초)

- 앱이 바꾸기 직후 5초 동안 「되돌리기」를 띄우고, 누르면 **같은 요청을 원래 값으로** 한 번 더 보낸다. 서버는 일반 변경으로 처리한다
  (옮기기면 원래 `startAt` · `durationMin` · 칸 수정이면 원래 범위 · 값).
- 20초 안에 원래 상태로 돌아오면 수강생 DM · 보상이 둘 다 나가지 않는다. 그 뒤의 되돌리기는 새 변경이라 DM 이 한 번 더 간다.
- 반복 「앞으로 전부」 되돌리기도 같은 요청(`scope: "future"` · 원래 값)이다. 건너뛴 회차(`skipped`)는 애초에 안 바뀌었으니 그대로다.

### 9.19.6 일정 조회 — `GET /schedule?from=&to=[&all=1]`

- `from` · `to` = KST 날짜(둘 다 포함) · 최대 42일. 없으면 이번 주 월 ~ 일. 주 이동은 앱이 from · to 를 7일씩 민다.
- `all=1` = **원장 전용** — 전 트레이너 칸. 트레이너가 보내면 403 `owner_only`. 없으면 내 칸만.
- 응답
```json
{ "from": "2026-09-28", "to": "2026-10-04",
  "trainers": [ { "trainerKey": "…", "trainerName": "트레이너A", "colorKey": "ink" } ],
  "slots": [
    { "id": "…", "trainerKey": "…", "startAt": "2026-10-02T11:00:00Z", "durationMin": 30, "lessonType": "personal",
      "capacity": 1, "status": "closed", "seriesId": null, "takenCount": 1, "seatsLeft": 0,
      "bookings": [
        { "id": "…", "studentKey": "…", "studentDisplayName": "…", "studentPubgName": "…", "durationMin": 90, "gamesHeld": 8,
          "status": "booked", "change": { "at": "2026-09-30T09:00:00Z", "answer": "pending" } } ] } ],
  "personalLengths": [ … ], "groupLengths": [ … ] }
```
- `slots[]` 는 `GET /slots` 와 같은 줄 모양(개인은 30분 칸 한 줄씩 · 예약은 머리 칸에만) + `trainerKey` · `seriesId` ·
  예약의 `studentKey`(수강생 카드로 가는 id · `GET /students/:id` 에 그대로) · `gamesHeld` · `change`. `status` 는 `open` · `closed` · `cancelled` 전부 온다.
- `change` = 그 예약의 마지막 변경 — `answer` ∈ `pending`(답 없음 · 바뀐 대로 감) · `ok`. 바꾼 적 없으면 `null`.
  수강생이 [안 돼요]를 누른 예약은 취소돼 `bookings[]` 에서 빠진다.
- `GET /slots?days=` 는 그대로 둔다(종전 화면용).

### 9.19.7 수강생 앱 — 확인 카드(선택 · DM 과 같은 확인)

- `GET /api/student-portal/summary` 에 `pendingChanges`(배열 · 없으면 빈 배열):
  ```json
  "pendingChanges": [ { "changeId": "…", "bookingId": "…", "trainerName": "트레이너A",
      "before": { "startAt": "…", "durationMin": 60, "gamesHeld": 5 },
      "after":  { "startAt": "…", "durationMin": 90, "gamesHeld": 8 }, "bonusGames": 0 } ]
  ```
  - 알림이 나간(바꾼 뒤 20초) · 답하지 않은 · 아직 시작 전인 변경만. 같은 예약을 또 바꾸면 마지막 것만 온다.
    `bonusGames` = 늦은 변경 보상(0 · 1 · 이미 넣었다).
- `POST /api/student-portal/bookings/:id/change-response` `{ "changeId": "…", "answer": "ok" | "decline" }`
  - `ok` → `{ "answer": "ok" }` · `decline` → `{ "answer": "decline", "cancelled": true, "gamesRestored": 8 }`
  - 409 `change_superseded`(그 뒤 또 바뀜 — 카드를 새로 받는다) · `lesson_started` · `already_answered` · 404 `not_found`
- DM 버튼과 앱 카드는 같은 변경을 가리킨다 — 먼저 누른 쪽이 이긴다.

### 9.19.8 알림 모양(서버가 보낸다 · 앱 할 일 없음)

- 수강생(옮기기 · 길이): 바뀐 시각 · 길이 · 선차감(바뀌면 「5판 → 8판」) · 보상(늦은 변경이면 「+1판」) · [괜찮아요] [안 돼요].
- 수강생(닫기로 취소): 종전 트레이너 취소 DM + 늦은 취소면 「보상 1판을 넣었어요」.
- 트레이너: 수강생이 [안 돼요]를 누르면 「{이름} 바뀐 시간 거절 — 예약 취소 · N판 복원」. [괜찮아요]는 DM 없이 `change.answer` 로만.

## 9.20 신청 창구 — 신청 목록 · 맡기 · 레벨 테스트 넣기 · 등록 (2026-09-30 · 오너 방향 확정 · **서버 반영 2026-10-01 PR-3**)

> 설계 정본 `docs/intake-design.md`(2026-09-30). 신청 페이지 `start.html` 과 필드 이름은 클로드디자인 명세를 따른다.
> **오너 결정 8건 확정(9/30 · 설계 §11).** 서버는 PR-1(공개 API · 로그인 · 앱 로그인 막기)부터 들어갔고, 이 절의 트레이너 라우트는 PR-3 이다.
> 구현하면서 바뀌면 이 절을 먼저 고치고 알린다.
> **PR-3 반영(10/1)**: 아래 라우트 5개 · 마침 → `tested` · 칸 목록 신청자 이름. 구현하며 더한 것 — 응답 `dmSent` · `levelTestCancelled` · `tierLabel` · `ownerView.guardianVerified`,
> 오류 `scope_denied` · `booking_closed` · `level_required` · `already_enrolled` · `cancel_window_passed`. 각 절에 적었다.
> 다섯 라우트 모두 **트레이너 · 원장만**이다 — 명부에 있어도 사무 계정은 403 `not_staff`.
> 키 이름은 트레이너 가드 규칙을 지킨다 — `name` · `realName` · `studentId` 와 `discord` · `fee` · `payment` · `amount` 어간은 쓰지 않는다.
> **2026-10-01**: 상담 보드(§9.23)가 신청을 카드로 함께 보여 준다 — 이 절의 라우트는 그대로이고, 보드 카드의 `applicationId` 로 부른다.

### 9.20.1 상태

`new`(아무도 안 맡음) → `claimed`(맡음) → `booked`(레벨 테스트 칸 잡음 · 입금 대기) → `paid`(입금 확인 · 일정 확정)
→ `tested`(마침) → `enrolled`(등록 · 수강생 목록으로 넘어감). 어느 단계든 `closed`(닫음).

### 9.20.2 `GET /api/trainer-portal/applications?view=`

- `view` 없음 = 맡을 수 있는 것 + 내가 맡은 것.
  - 맡을 수 있는 것 = `new` 중 원하는 트레이너가 나이거나 「누구든」
  - 내가 맡은 것 = `enrolled` · `closed` 는 7일까지만
- `view=all` = **원장 전용**(전 트레이너 · 전 상태). 트레이너가 보내면 403 `owner_only`.
- 응답
```json
{ "applications": [
  { "id": "…", "status": "booked", "createdAt": "2026-10-06T10:00:00Z",
    "displayName": "디스코드 표시 이름", "tier": "gold", "tierChecked": "platinum", "pubgName": "InGameNick",
    "concern": "고민 한 줄", "slots": ["weekday_evening"], "slotsNote": null,
    "preferredTrainer": { "trainerKey": "…", "trainerName": "트레이너A" },
    "assignedTrainer":  { "trainerKey": "…", "trainerName": "트레이너A" },
    "event": { "code": "ORDER10", "title": "오더 강의 쇼츠" },
    "levelTest": { "bookingId": "…", "startAt": "2026-10-08T11:00:00Z", "durationMin": 90, "deposit": "waiting" },
    "ownerView": { "applicantName": "실명", "age": 17, "minor": true, "sameNameCount": 1 } } ] }
```
- `displayName` 은 디스코드 표시 이름이다. **실명 · 나이는 신청 단계에서 원장 전용**(명세)이라 `ownerView` 에만 있다. 트레이너 응답에는 `ownerView` 키 자체가 없다.
- 등록(`enrolled`)되면 다른 수강생과 같이 §9.14 목록 · 상세에서 이름이 보인다(지금 규칙).
- `levelTest` 는 칸을 잡은 뒤에만 온다(없으면 `null`). `deposit` ∈ `waiting` · `confirmed`.
- `tierChecked` = 배그 닉으로 조회한 티어(없으면 `null`). `tier` 는 본인이 고른 값이다.
- `preferredTrainer` 가 `null` 이면 「누구든」.
- `tierLabel` = `tier` 의 한글 이름(신청 페이지와 같은 표 · 모르는 값이면 `null`).
- `ownerView.guardianVerified` = 보호자 동의 확인을 눌렀는지(14~17세 등록 조건 · §9.20.6).

### 9.20.3 `POST /api/trainer-portal/applications/:id/claim` — 맡기

- 먼저 누른 사람이 맡는다. 디스코드 카드 [맡기]와 같은 판정이다.
- 200 `{ "status": "claimed", "assignedTrainer": { … } }`
  - 이미 **내가** 맡은 신청을 다시 누르면(재시도 · 두 번 탭) 200 이고 `status` 는 지금 상태다(`claimed` · `booked` …).
- 409 `taken` `{ "assignedTrainer": { "trainerKey": "…", "trainerName": "…" } }` · 409 `closed` · 404 `not_found`
- 403 `scope_denied` — 다른 트레이너를 원한 새 신청(목록 「맡을 수 있는 것」에 안 보이는 것). 원장은 해당 없음.

### 9.20.4 `POST /api/trainer-portal/applications/:id/assign` — 레벨 테스트 칸에 넣기

- 본문 `{ "slotId": "…" }` — 내 레벨 테스트 칸(`lessonType: "consult"` · `open`).
- **아무도 안 맡은 신청이면 이 호출로 내가 맡는다.**
- 200 `{ "status": "booked", "dmSent": true, "levelTest": { … } }`. 신청자에게 레벨 테스트 안내 DM(시각 · 레벨 테스트비 · 입금 계좌 · 취소 규칙)이 나간다.
  - `dmSent` = 안내 DM 이 닿았는지. `false` 면 원장 카드에 「DM 안 닿음」이 뜬다(앱은 「DM 이 안 닿았어요 · 원장에게 알려졌어요」 정도).
- 오류:
  - 409 `taken`(다른 트레이너가 맡음 · 칸이 있어도 이것이 먼저) · 409 `slot_taken`
  - 409 `booking_closed` — 시작 3시간 안 칸(수강생 예약과 같은 마감)
  - 400 `not_consult_slot` · 403 `not_my_slot` · 404 `slot_not_found` · 400 `invalid_body`(`slotId` 없음 · 모양 틀림)
  - 409 `already_booked`(이미 칸이 있음 — 옮기기는 §9.19) · 409 `closed`
  - 403 `scope_denied` — §9.20.3 과 같다
- 옮기기 · 취소는 §9.19 일정 직접 변경을 그대로 쓴다. §9.19 가 나오기 전에는 지금의 예약 취소를 쓴다.

### 9.20.5 마침 — 기존 `POST /bookings/:id/complete` `{ "level": … }` (§9.16)

- 신청자 예약이면 신청이 `tested` 로 바뀐다. 응답 모양은 그대로다.
- 입금 확인 전이어도 막지 않는다. `deposit` 은 목록에 그대로 보인다(오너가 뒤에 확인).

### 9.20.6 `POST /api/trainer-portal/applications/:id/enroll` — 등록

- 본문 `{ "level": "beginner" | "intermediate" | "advanced" }` — 마침 때 골랐으면 생략할 수 있다. 안 골랐으면 필수.
- 명부 prospect → active · 담당 = 맡은 트레이너.
- 200 `{ "status": "enrolled", "student": { "id": "…" }, "dmSent": true }` — `student.id` 는 §9.14 · §9.15 의 수강생 id 다.
- 신청자에게 등록 DM(앱 안내)이 나간다. 수강생 앱은 같은 디스코드로 바로 로그인된다(연결 신청 없음).
- 오류:
  - 409 `not_tested`(마침 전) · 403 `not_assignee` · 409 `closed` · 409 `already_enrolled`
  - 400 `level_required` — 마침 때 레벨을 안 골랐는데 본문에도 없음 · 400 `invalid_body` — `level` 값이 셋 밖
  - 409 `owner_check_needed` — 오너 확인이 필요한 신청이다(14~17세는 보호자 동의 확인 뒤에만 등록 · 오너 결정 4).
    이유는 트레이너에게 내리지 않는다(나이는 원장 전용). 앱은 「오너 확인 뒤에 등록돼요」 정도로 띄운다.

### 9.20.7 `POST /api/trainer-portal/applications/:id/close` — 닫기

- 본문 `{ "reason": "duplicate" | "spam" | "no_reply" | "declined" | "no_show" | "other", "note": "…"? }`
- 맡은 트레이너 · 원장만. 200 `{ "status": "closed", "levelTestCancelled": true, "dmSent": true }`.
- 잡힌 레벨 테스트가 **앞으로 남아 있으면** 취소하고 신청자에게 DM 한다(`levelTestCancelled: true`).
  칸이 없었으면 `levelTestCancelled: false` · `dmSent: null`(보낼 DM 이 없음).
- 오류:
  - 403 `not_assignee` · 409 `closed`(이미 닫힘) · 409 `already_enrolled`(등록된 신청은 닫지 않는다)
  - 409 `cancel_window_passed` — 레벨 테스트가 3시간 안이라 칸을 못 치운다. 「완료」나 노쇼로 닫는다.
  - 400 `invalid_body` — `reason` 이 여섯 밖 · `note` 200자 초과

### 9.20.8 칸 목록 · 일정 조회의 신청자 이름

- prospect 예약의 `studentDisplayName` 에는 **신청의 디스코드 표시 이름**이 온다(실명 아님).
- 적용 범위는 `GET /slots` · §9.19 조회 둘 다. `GET /slots` 는 PR-3 에서 반영했다(§9.19 는 그 구현 때 같은 함수로).
- 신청이 없는 prospect(운영진이 명부에 직접 넣은 사람)는 명부 이름 그대로다.
- 신청을 못 읽으면 실명으로 돌아가지 않고 prospect 는 전부 「신청자」가 온다(닫힌 쪽으로 실패).

### 9.20.9 수강생 앱

- `POST /api/student-portal/exchange`: 명부가 prospect 면 403 `application_pending` — **서버 반영 완료(PR-1)** · 오너 결정 6.
  - 앱은 막힌 화면에 오너 확정 문구 「레벨 테스트가 끝나면 열려요」를 띄운다.
  - 등록되면 같은 디스코드로 바로 들어온다(연결 신청 없음).
- 「판수 채우기」 이벤트 할인은 결제 트랙 합의 뒤 별도 계약(설계 §7.3 · 할인은 아카데미 부담 · 트레이너 지급은 정가 기준).

## 9.21 원장 직강 반 수업 — 칸 · 넣기 · 출석 · 원장 수업 기록 ✅ **서버 반영 (2026-10-01 · §59)** · **칸 열림(§59b · §59e 실행 10/1)** · 반 없는 칸 9.21.14

오너 지적(10/1): 원장 계정도 판수만 받았다. 원장 수업(직강)은 **판수가 아니라 회차**다.
원장이 강의 시간을 「참여형」으로 열고 직강생(레슨 판수 0)을 넣으면 「판수가 모자라서」로 막혔다.

- 칸 종류 `lessonType: "course"` = **직강 반 수업**. 원장만 연다. 반 = `courseLevel`(`beginner` 초급 · `intermediate` 중급 · `advanced` 심화 — §9.16 레벨과 같은 낱말).
  **반은 선택이다** — 비우면 **반 없는 직강 칸**(9.21.14 · 오너 9/30 「참여형 = 직강 수업반 · 반은 칸에 묶지 않음」).
- **남은 회차** = 강의 총 회차 − 출석 − 오너 확인 완료(§58). `GET /students` 의 `courses[].remainingUnits` 와 같은 식이다.
- 넣기 · 예약 판정은 판수 대신 **그 반 진행 중 강의의 남은 회차**(0 이하면 막는다 · 반 없는 칸은 진행 중인 반 수업 강의). **선차감 없음** — 예약 때 회차가 빠지지 않는다.
- 회차는 **출석**으로 빠진다(1회 1단위). 출석 판정에서 남은 회차가 0 이하여도 **막지 않고 알린다**(수업은 이미 했다 — 레슨 「완료」와 같은 원칙).
- 강의가 여러 개면(재등록) **남은 회차가 있는 가장 오래된 강의**부터 쓴다. 진행 중 강의가 둘 이상이면 넣을 때 원장이 고르고(9.21.3) 그 강의에서 빠진다.

### 9.21.1 칸 열기 — `POST /slots` (원장만)

```json
{ "startAt": "2026-10-02T09:00:00+09:00", "lessonType": "course", "courseLevel": "advanced",
  "durationMin": 180, "capacity": 3, "repeat": { "weeks": 8 } }
```

- `courseLevel` **선택**(직강 칸에만 · 다른 칸에 보내면 400 · 반 키 밖 값 400). **생략 · null = 반 없는 칸**(9.21.14).
  `durationMin` 생략 = **180** · `capacity` 생략 = **3**(1~8). 반복 · `endAt` 규칙은 §9.3 · §9.4 그대로.
- 트레이너 계정은 403 `owner_only`. 겹치면 409 `slot_taken`(같은 범위 겹침 판정).
- ✅ **§59b · §59e 실행 완료(10/1 21:3x KST)** — 칸이 열린다. 원장이 「참여형」으로 연 10/1 이후 칸(예약 0건) **11개는 서버에서 반 없는 직강 칸으로 바꿨다**
  (취소된 칸 2개는 그대로). 앱이 다시 열 필요 없다. 503 `course_slots_not_ready` 는 이제 나오지 않는다(코드만 남겨 둔다).

### 9.21.2 칸 목록 — `GET /slots` (직강 칸에만 붙는 키)

```json
{ "id": "…", "lessonType": "course", "courseLevel": "advanced", "startAt": "…", "durationMin": 180, "slotMinutes": 30,
  "capacity": 3, "takenCount": 2, "seatsLeft": 1, "status": "open",
  "bookings": [ { "id": "…", "studentKey": "…", "studentDisplayName": "…", "studentPubgName": null,
                  "status": "booked", "attended": false, "unitsLeft": 6, "registrationMissing": false, … } ],
  "attendance": { "taken": true, "sessionKey": "…", "count": 2,
                  "students": [ { "studentKey": "…", "studentDisplayName": "…", "studentPubgName": null, "booked": true, "unitsLeft": 5 } ] } }
```

- `bookings[].studentKey` — `GET /students` 의 `id` 와 **같은 값**(이 화면에서 바로 출석 명단 · 넣기에 쓴다). 모든 칸에 붙는다.
- 직강 칸 예약만: `attended`(이 칸 출석에 있나) · `unitsLeft`(이 예약이 쓸 강의의 남은 회차 — 넣을 때 고른 강의(9.21.3), 없으면 다음 출석이 빠질 강의 · 맞는 강의가 없으면 null).
- 반 없는 칸은 `courseLevel: null`(9.21.14).
- 직강 칸 예약은 **`no_show` 도 목록에 온다**(결석 표시). 레슨 칸은 종전 그대로(no_show 안 옴).
- `attendance` — 출석을 받았으면 `taken: true` · 명단에는 **예약 없이 온 사람도** 있다(`booked: false`). 안 받았으면 `{ taken:false, sessionKey:null, count:0, students:[] }`.
- 직강 칸 예약은 판수 기록이 없는 게 정상이라 `registrationMissing` 은 늘 false.

### 9.21.3 넣기 — `POST /slots/:id/bookings` `{ "studentId": "…", "courseKey"?: "…" }` (원장 · 내 칸)

→ `{ "bookingId": "…", "gamesHeld": 0, "remainingAfter": null, "unitsLeft": 6 }`

- 레슨 칸과 달리 **담당 범위 검사가 없다** — 그 반 진행 중 강의가 있는 수강생이면 넣는다(직강생은 원장 담당 명부 밖일 수 있다).
  반 없는 칸은 진행 중인 반 수업 강의(초급 · 중급 · 심화)가 있으면 넣는다.
  넣을 사람 고르기는 `GET /course-classes`(§9.22.1 · 반 없는 칸은 최상위 `students`)를 쓰면 된다 — `GET /students`(원장 = 전체)의 `courses[]` 로 걸러도 같다.
- **진행 중 강의가 둘 이상이면 고른다**(§59e · 오너 10/1). `courseKey` 없이 보내면 넣지 않고 409:
  ```json
  { "error": { "code": "course_choice_needed",
      "courses": [ { "courseKey": "…", "courseLevel": "beginner", "level": "초급반", "unitsLeft": 3, "unitsTotal": 8, "startedOn": "2026-08-04" },
                   { "courseKey": "…", "courseLevel": "intermediate", "level": "중급반", "unitsLeft": 8, "unitsTotal": 8, "startedOn": "2026-09-22" } ] } }
  ```
  `courses[]` 는 먼저 시작한 강의부터(칸에 반이 있으면 그 반 강의만). 앱은 하나를 고르게 하고 그 `courseKey` 를 실어 다시 보낸다. **하나뿐이면 묻지 않고 넣는다.**
- `courseKey` = `GET /course-classes` `students[].courses[].courseKey`(§9.22.1) · 직강생 상세 `courseHistory[].courseKey`(9.21.8)와 같은 값.
  그 수강생의 진행 중 반 수업 강의가 아니면 409 `no_course` · 칸 반과 다른 반이면 409 `level_mismatch` · 직강 칸이 아닌 칸에 보내면 400.
- 고른 강의는 예약에 남는다 — 출석 때 **그 강의에서 1회** 빠진다(그 사이 강의가 끝났으면 다음 출석이 빠질 강의로). 응답 `unitsLeft` 도 그 강의 값이다.
- `durationMin` 을 보내면 400. 수업이 **끝나기 전까지** 넣을 수 있다(늦게 온 사람 · 수강생 본인 예약은 3시간 전 마감).
- 수강생에게 DM: 「원장님이 예약을 잡아 줬어요 📅 … 직강 심화반 / 판수는 쓰지 않아요. 수업에 나오면 직강 남은 회차에서 1회가 빠져요.」(반 없는 칸은 「직강」)

### 9.21.4 출석 — `POST /slots/:id/attendance` (원장 · 내 칸 · 30회/분)

```json
{ "present": ["<studentId>", "…"], "heldOn": "2026-10-02", "sameDayOk": false }
```

→ 200
```json
{ "sessionKey": "…", "heldOn": "2026-10-02", "courseLevel": "advanced",
  "recorded": [ { "studentKey": "…", "unitsLeft": 5, "overdrawn": false } ],
  "alreadyRecorded": ["<studentKey>"], "noShow": ["<studentKey>"] }
```

- `present` = 출석한 사람(최대 12 · 빈 배열 = 전원 결석). `heldOn` 생략 = 칸 날짜(자정 넘김 ±1일만). `sameDayOk` 9.21.6.
- 출석한 사람 = 회차 1 차감 · 그 사람 예약은 `done`. **명단에 없는 예약자는 `no_show`**(회차는 빠지지 않는다).
- **다시 보내도 된다** — 이미 출석한 사람은 `alreadyRecorded` 로 건너뛰고 늦게 온 사람만 더해진다. 명단에서 빼도 출석이 지워지지는 않는다(출석 취소는 다음 단계 「회차 정정」).
- 예약 없이 온 사람도 그 반 강의가 있으면 넣을 수 있다.
- `overdrawn: true` = 이 출석으로 남은 회차가 음수가 됐다. 막지 않았다 — 기록 **뒤에** 안내한다(「남은 회차가 없어요 · 재등록이 필요해요」 정도).
- **한 명이라도 막히면 아무것도 쓰지 않는다** → 409
  `{ "error": { "code": "students_rejected", "rejected": [ { "studentKey": "…", "code": "level_mismatch" } ] } }`
  사람별 코드: `no_course`(그 반 강의 없음) · `level_mismatch`(다른 반 강의만 있음) · `already_today`(오늘 다른 직강 출석이 있음 — 맞으면 `sameDayOk:true` 로 다시).
  반 없는 칸에서는 `level_mismatch` 가 나오지 않는다(`no_course` = 진행 중인 반 수업 강의가 없음).
- 회차는 사람마다 **그 예약에 고른 강의**(9.21.3)에서 빠진다 — 예약이 없거나 고른 강의가 끝났으면 남은 회차가 있는 가장 오래된 강의. 반 없는 칸은 응답 `courseLevel: null`.
- 아직 오지 않은 날짜면 400 `future_date`. 직강 칸이 아니면 409 `not_course_slot` · 닫힌 칸 409 `slot_cancelled`.

### 9.21.5 칸 없이 출석 — `POST /course-attendance` (원장만 · 「수업 기록하기」 직강 반 출석)

```json
{ "courseLevel": "intermediate", "heldOn": "2026-10-01", "present": ["<studentId>"],
  "startTime": "19:00", "durationMin": 180, "sameDayOk": false }
```

- 칸을 안 열고 한 수업. 응답 · 막힘 규칙은 9.21.4 와 같다(결석 표시는 없다 — 예약이 없다).
- `courseLevel` **선택** — 생략 · null = 반 없이(9.21.14): 수강생마다 진행 중인 반 수업 강의에서 1회. 같은 날 · 같은 시작 시각 · 반 없음끼리 한 회차다.
- `present` 1~12명 · `heldOn` 오늘부터 **31일 전까지**(더 지난 건 회차 정정) · `startTime` `HH:MM` 선택 · `durationMin` 30~180(생략 180).
- 같은 날 · 같은 반 · 같은 시작 시각이면 **같은 회차에 더한다**(늦게 온 사람을 따로 보내도 회차가 둘이 되지 않는다).
- 트레이너 계정 403 `owner_only`.
- **2026-10-01 추가(§9.22.3)**: 그날 같은 반 직강 칸이 있으면 409 `slot_exists` + `slotId` — 그 칸으로(9.21.4) 다시 보낸다.
  반 없는 칸이 있는 날은 어느 반으로 보내도 걸리고, 반 없이 보내면 그날 어느 반 칸이든 걸린다.

### 9.21.6 「완료」 — 직강 칸 예약 `POST /bookings/:id/complete`

- 직강 칸 예약이면 **그 한 명만 출석**으로 넣는다(다른 예약자는 건드리지 않는다 · 회차는 9.21.4 와 같은 강의에서 빠진다). 판수 함수는 타지 않는다.
- body: `{ "playedAt"?: "YYYY-MM-DD", "sameDayOk"?: true }` — `games` · `level` 은 400. `sameDayOk` 는 직강 예약에만(레슨 예약에 보내면 400).
- 200 `{ "resolved": true, "status": "done", "outcome": "attended", "games": 0, "playedAt": "…", "remainingAfter": null, "remainingWasShort": false, "unitsLeft": 5, "overdrawn": false }`
- 이미 그 회차에 출석이 있으면 409 `already_recorded` · 막히면 사람별 코드 그대로(409 `no_course` · `level_mismatch` · `already_today`).
- 노쇼 `POST /bookings/:id/no-show` 는 종전 그대로 쓴다(회차는 빠지지 않는다).

### 9.21.7 칸 닫기 · 수강생 취소

- `DELETE /slots/:id` — 출석을 받은 직강 칸은 409 `attendance_recorded`(회차 행이 칸 없이 남지 않게). 출석 전이면 종전대로 닫히고
  예약자에게 「수업이 취소됐어요 … 원장님 사정이에요. 직강 남은 회차는 그대로예요」 DM.
- 수강생 취소(`DELETE /api/student-portal/bookings/:id`)는 **1시간 전까지**(§9.59 · 11/5 · 종전 레슨과 같은 3시간) · 회차는 원래 안 빠졌다(`gamesRestored: 0`).
- 48시간 지나도 출석을 안 받은 직강 예약은 `pending_review`(「완료 확인 필요」)로 넘어간다 — 원장 대시보드 처리 대기에 잡힌다.

### 9.21.8 원장 명부 · 상세

- `GET /students`(원장): **테스트 계정을 기본으로 뺀다**(`isTest`). `?includeTest=1` 이면 넣는다. 트레이너 계정은 종전 그대로(행마다 `isTest`).
- `GET /students/:id`(원장만): 최상위 `courseHistory` 가 붙는다 — 강의마다(취소 강의 포함 · 최근 시작부터)

| 키 | 뜻 |
|---|---|
| `courseKey` | 강의 불투명 id |
| `level` · `courseLevel` | `"심화반"` · `"advanced"` |
| `status` | `active` · `paused` · `done` · `cancelled` · `reconstructed` |
| `startedOn` · `endedOn` | 날짜 · `endedOn` null 가능 |
| `unitsTotal` · `completedUnits` · `remainingUnits` · `ownerConfirmedUnits` | §9.12 와 같은 식(완료 = 출석 + 확인 완료) |
| `attendance` | `[{ on, startTime, units, fromSlot }]` 최근 날짜부터 · 취소된 회차 제외 · `fromSlot` = 칸 출석인지 |
| `paidOn` · `refundedOn` | 이 강의에 붙은 결제일 · 환불일(무효 제외). **금액은 없다**(트레이너 앱 가드 · 금액은 staff-panel) |

### 9.21.9 수강생 앱 (`/api/student-portal`)

- `GET /availability`: 직강 칸은 **그 반 진행 중 강의가 있는 수강생에게만** 온다. 붙는 키 `courseLevel` · `unitsLeft`(그 반 강의 남은 회차).
  반 없는 칸은 진행 중인 반 수업 강의가 있는 수강생에게 온다(`courseLevel: null` · `unitsLeft` = 다음 출석이 빠질 강의).
  `lessonType: "course"` 를 모르는 화면은 이 칸을 그리지 않거나 「직강」으로 그린다 — 레슨 수강생에게는 오지 않는다.
- `POST /bookings { slotId }`: 직강 칸이면 회차로 판정 → `{ bookingId, gamesHeld: 0, unitsLeft }`. `durationMin` 은 400.
  수강생 본인 예약은 강의를 고르지 않는다 — 남은 회차가 있는 가장 오래된 강의로 잡힌다(고르기는 원장 넣기에만 있다).
  막힘: 409 `no_units_left` · `no_course` · `level_mismatch` · `already_booked` · `slot_full` · `booking_closed`(3시간 전).
- 예약 DM: 「예약 완료! 🎉 … 직강 심화반 · 진행 … / 판수는 쓰지 않아요. 수업에 나오면 직강 남은 회차에서 1회가 빠져요.」
- 출석 이력 · 다음 강의(수강생 앱 직강 카드) → **§9.22.6 에서 반영**(2026-10-01).

### 9.21.10 원장 「수업 기록하기」 종류 (앱 메뉴 · 서버 라우트)

| 메뉴 | 라우트 | 상태 |
|---|---|---|
| 직강 반 출석 | `GET /course-classes`(§9.22.1) → `POST /course-attendance`(칸 없이) · 칸에서는 `POST /slots/:id/attendance` | ✅ 지금 |
| 회차 정정(추가 · 보강 · 취소) | `POST /course-attendance/corrections` · `POST /course-attendance/:id/cancel`(§9.22.2) | ✅ 2026-10-01 |
| 대타 레슨(판수) | `POST /lessons`(§9.9 · 판수) | ✅ 종전 그대로 |
| 레벨 테스트 | 레벨 테스트 칸 → 「완료」(§9.16) | ✅ 종전 그대로 |
| 원장 1:1 · DAY PASS | §9.22.7 초안 | ⏳ 가격 정본 · 결제 · 정산 연결을 오너 · 결제 트랙이 확인한 뒤(강의 행을 두 번 만들지 않게 한 흐름으로 한다) |

### 9.21.11 길이 표시 — `durationMin` 으로 그린다 (어플 6번 확인)

서버는 원장 칸(10/1~)을 **`durationMin: 180`** 으로 내리고 있다(실측 · 운영 칸 11개 전부 180). `slotMinutes`(항상 30)는 **격자 단위**라 뜻이 다르다 —
화면 높이 · 「N분」 표시를 `slotMinutes` 로 그리면 3시간 칸이 「30분」으로 보인다. **앱이 `durationMin` 으로 그려야 한다**(§9.3 과 같은 규칙).

### 9.21.12 코드 · 문구(제안 · 앱이 최종)

| 코드 | HTTP | 문구 제안 |
|---|---|---|
| `no_units_left` | 409 | 남은 회차가 없어요 |
| `no_course` | 409 | 이 반 직강을 듣는 수강생이 아니에요(반 없는 칸은 「진행 중인 직강이 없어요」) |
| `course_choice_needed` | 409 | 어느 직강에서 회차를 뺄지 골라 주세요 |
| `level_mismatch` | 409 | 다른 반 직강을 듣고 있어요 |
| `already_booked` | 409 | 이미 이 수업에 들어가 있어요 |
| `already_today` | 409 | 오늘 이미 직강 출석이 있어요. 맞으면 한 번 더 눌러 주세요 |
| `students_rejected` | 409 | 사람별 코드로 한 줄씩 |
| `attendance_recorded` | 409 | 출석을 받은 수업이라 닫을 수 없어요 |
| `not_course_slot` · `slot_cancelled` | 409 | 이 칸에서는 출석을 받을 수 없어요 |
| `future_date` | 400 | 아직 오지 않은 날짜예요 |
| `owner_only` | 403 | 원장 계정에서만 할 수 있어요 |
| `course_slots_not_ready` | 503 | (10/1 §59b 실행 뒤 나오지 않는다 · 코드만 남겨 둔다) |

### 9.21.13 이번에 없는 것 (다음 단계 · 어플 7~11)

~~출석 취소 · 보강(사유 · 원장만) · 수강생 앱 출석 이력~~ → §9.22(2026-10-01).
남은 것: 원장 1:1 · DAY PASS 회 단위 기록(§9.22.7 초안) · 입금 신청의 원장 강의 상품 · 출석 기반 강의 지급. 대시보드(§9.13)는 직강 칸을 예약 · 출석이 없으면 칸 줄(`kind:"slot"` · §61 2026-10-01),
예약이 생기면 예약 줄(`lessonType:"course"` · `courseLevel`), 출석 뒤엔 회차 줄(`kind:"course"`)로 **한 번만** 보여준다.
「72시간 열린 칸」 · 트레이너 표 열린 칸에도 직강 칸이 든다(§61 2026-10-01 오너 검수 — 종전엔 뺐다 · 원장 행 색 판정은 그대로 없음).

### 9.21.14 반 없는 직강 칸 (§59e · 오너 9/30 · 10/1 실행)

오너 9/30: 「참여형 = 직강 수업반 · 반은 칸에 묶지 않음」. 원장이 「참여형」으로 열던 수업은 반을 가리지 않는 직강 수업이다.
칸의 반은 비워 두고, 출석 때 **수강생마다 자기 진행 중 직강**의 회차가 빠진다.

| | 반 있는 칸(종전) | 반 없는 칸(§59e) |
|---|---|---|
| 열기 `POST /slots` | `courseLevel` 줌 | `courseLevel` 생략(또는 null) |
| 칸 목록 · 수강생 앱 | `courseLevel: "advanced"` | `courseLevel: null` |
| 넣을 수 있는 사람 | 그 반 진행 중 강의가 있는 수강생 | 진행 중인 반 수업 강의(초급 · 중급 · 심화)가 있는 수강생 누구나 |
| 회차가 빠지는 강의 | 그 반 강의 | 사람마다 — 넣을 때 고른 강의, 없으면 남은 회차가 있는 가장 오래된 반 수업 강의 |
| 진행 중 강의 둘 이상 | 그 반 강의가 둘 이상이면 고르기 | 반 수업 강의가 둘 이상이면 고르기(409 `course_choice_needed` · 9.21.3) |
| 출석 막힘 코드 | `no_course` · `level_mismatch` · `already_today` | `no_course` · `already_today` |
| 반 목록(§9.22.1) | `levels[].classes` · `levels[].students` | 최상위 `classes` · `students` |

- 개인강의 · 기타 강의는 반 없는 칸이 깎지 않는다(원장 1:1 · DAY PASS 는 §9.22.7 에서 따로 · 그런 진행 중 강의는 10/1 실측 0개).
- 반 있는 칸도 종전대로 열 수 있다. 어느 쪽을 쓸지는 앱 화면이 정한다 — 오너 답대로면 반 고르기를 빼고 반 없는 칸만 연다.
- 10/1 실측: 반 없는 칸 11개(전환분 · 예약 0건) · 진행 중 반 수업 강의 8개(심화 2 · 중급 3 · 초급 3) · 진행 중 강의가 둘 이상인 수강생 0명.
  지금은 고르기(409)가 뜨지 않는다 — 재등록으로 진행 중 강의가 겹치면 그때 뜬다.

## 9.22 원장 수업 화면 · 강의 칸 — 반 목록 · 회차 정정 · 원장 홈 숫자 · 수강생 직강 카드 ✅ **서버 반영 (2026-10-01 · §59d · 반장 요청 · 어플 5~10)**

반장 요청 항목 ↔ 라우트. **새 라우트는 9.22.1 · 9.22.2 둘**이고 나머지는 기존 응답에 키가 붙는다.

| 반장 항목 | 라우트 | 상태 |
|---|---|---|
| 시간 열기 「직강 반 수업」(원장만 · 반 · 정원 · 3시간 기본 · 매주 반복) | `POST /slots` `lessonType:"course"`(§9.21.1) | ✅ **칸 열림(§59b · §59e 10/1)** · 반은 선택 — 비우면 반 없는 칸(§9.21.14) |
| 직강생 넣기(남은 회차로 판정) | `POST /slots/:id/bookings`(§9.21.3) | ✅ · 진행 중 강의가 둘 이상이면 고르기(409 `course_choice_needed` → `courseKey`) |
| 원장 수업 기록하기 — 직강 반 출석 | `GET /course-classes`(9.22.1) → 칸 있는 날 `POST /slots/:id/attendance` · 칸 없는 날 `POST /course-attendance` | ✅ |
| 원장 수업 기록하기 — 레벨 테스트 · 대타 레슨(판수) | 레벨 테스트 칸 「완료」(§9.16) · `POST /lessons`(§9.9) | ✅ 종전 그대로 |
| 원장 수업 기록하기 — 원장 1:1 · DAY PASS | 9.22.7 초안 | ⏳ 오너 · 결제 트랙 확인 뒤 |
| 직강생 상세(출석 기록 · 남은 회차 · 반) | `GET /students/:id` `courseHistory`(§9.21.8 + 9.22.5) | ✅ |
| 회차 정정(추가 · 보강 · 취소 · 사유) | `POST /course-attendance/corrections` · `POST /course-attendance/:id/cancel`(9.22.2) | ✅ |
| 원장 홈 숫자(이번 주 강의 · 출석 · 남은 회차 적은 직강생) | `GET /owner/dashboard` `courseSummary`(9.22.4) | ✅ |
| 수강생 앱 직강 카드(출석 이력 · 다음 강의 · 남은 회차) | `GET /api/student-portal/summary` `courses[]`(9.22.6) | ✅ |

### 9.22.1 반 목록 — `GET /course-classes` (원장만 · 120회/분)

「직강 반 출석」 첫 화면 한 번에: 반 없는 칸 묶음(§9.21.14) + 반 3개 → 요일 시각 묶음 → 체크할 명단(남은 회차).

```json
{ "today": "2026-10-01",
  "classes": [ { "classKey": "all|4|19:00", "courseLevel": null, "weekday": 4, "weekdayLabel": "목",
                 "startTime": "19:00", "durationMin": 180, "capacity": 3, "headcount": 8, "nextSlot": { … }, "recent": [ … ] } ],
  "headcount": 8,
  "students": [ { "studentKey": "…", "studentDisplayName": "…", "studentPubgName": null,
                  "courseLevel": "advanced", "level": "심화반", "unitsLeft": 5, "unitsTotal": 8, "overdrawn": false,
                  "courses": [ { "courseKey": "…", "courseLevel": "advanced", "level": "심화반", "unitsLeft": 5, "unitsTotal": 8 } ] } ],
  "levels": [
    { "courseLevel": "advanced", "level": "심화반", "headcount": 2,
      "students": [ { "studentKey": "…", "studentDisplayName": "…", "studentPubgName": null,
                      "unitsLeft": 5, "unitsTotal": 8, "overdrawn": false } ],
      "classes": [ { "classKey": "advanced|4|19:00", "courseLevel": "advanced", "weekday": 4, "weekdayLabel": "목",
                     "startTime": "19:00", "durationMin": 180, "capacity": 3, "headcount": 2,
                     "nextSlot": { "slotId": "…", "startAt": "2026-10-08T10:00:00Z", "bookedCount": 1, "seatsLeft": 2 },
                     "recent": [ { "on": "2026-10-01", "slotId": "…", "sessionKey": "…", "attendedCount": 2 } ] } ] },
    { "courseLevel": "beginner", … }, { "courseLevel": "intermediate", … } ] }
```

| 키 | 뜻 |
|---|---|
| `classes`(최상위) | **반 없는 칸**(§9.21.14) 묶음 · 모양은 `levels[].classes[]` 와 같다. `courseLevel: null` · `classKey` = `all\|요일\|시각` · `headcount` = 최상위 `headcount` |
| `headcount`(최상위) | 진행 중인 반 수업 강의가 있는 수강생 수 = 최상위 `students.length` |
| `students[]`(최상위) | 반 없는 칸의 체크 명단 · 이름순. `courseLevel` · `level` · `unitsLeft` = 다음 출석이 빠질 강의 · `courses[]` = 그 사람의 진행 중 반 수업 강의(먼저 시작한 것부터 · `courseKey` 포함) — **둘 이상이면 넣기에서 `courseKey` 로 고른다**(§9.21.3) |
| `levels` | 반 있는 칸 · 늘 3개 · 순서 `beginner` · `intermediate` · `advanced` |
| `headcount` | 그 반 **진행 중(active) 강의가 있는 수강생 수** = `students.length`. 직강생은 요일에 묶이지 않아 반 안의 모든 묶음이 같은 값이다 |
| `students[]` | 체크 명단 · 이름순. `unitsLeft` = 다음 출석이 빠질 강의의 남은 회차(칸 목록 §9.21.2 와 같은 값) · `overdrawn` = 0 미만. 테스트 계정 · 합친 명부는 빠진다(`?includeTest=1` 이면 테스트 계정 포함) |
| `classes[]` | 요일 시각 묶음(반 · 요일 · 시작 시각이 같으면 하나) · 월요일부터 · 시각순 |
| `weekday` · `weekdayLabel` | 0=일 … 6=토 · `"목"` |
| `durationMin` · `capacity` | 가장 최근 칸 값. 칸 없이 기록한 묶음은 `capacity: null` |
| `nextSlot` | 끝나지 않은 가장 이른 칸(진행 중 포함) · `bookedCount` = 산 예약 수. 없으면 `null` |
| `recent[]` | 오늘까지 최근 4번(최근부터) · `slotId` 있으면 칸 수업 · `sessionKey` 있으면 출석을 받은 회차 · `attendedCount` = 출석 수 |

- 요일 시각은 **따로 적는 시간표가 없다** — 원장 직강 칸(지난 28일 ~ 앞으로 28일 · 취소 제외)과 칸 없이 기록한 회차(지난 28일 · 시작 시각이 있는 것)에서 모은다.
  칸도 없고 칸 없이 기록한 적도 없으면 `classes` 가 빈다 → 앱은 날짜 · 시각을 직접 받는다. 칸 없이 반 없이 기록한 회차는 최상위 `classes` 에 묶인다.
- 트레이너 계정 403 `owner_only`.

**「직강 반 출석」 흐름** — ① 묶음 고르기(반 없는 칸 = 최상위 `classes` · 반 있는 칸 = `levels[].classes`) ② 수강생 체크(같은 자리의 `students[]`) ③ 날짜 고르고 기록:
그 날짜에 칸이 있으면(`recent[].slotId` · `nextSlot`) `POST /slots/:slotId/attendance`(§9.21.4 · 명단에 없는 예약자는 결석) ·
없으면 `POST /course-attendance` `{ courseLevel?, heldOn, startTime, present }`(§9.21.5 · 반 없는 묶음은 `courseLevel` 생략). 칸이 있는데 칸 없이 보내면 409 `slot_exists`(9.22.3).

### 9.22.2 회차 정정 — 출석 추가 · 보강 · 취소 (원장만 · 사유 필수 · 30회/분)

**출석 추가 · 보강** — `POST /course-attendance/corrections`

```json
{ "kind": "makeup", "studentId": "<GET /students 의 id>", "reason": "월요일 결석 보강",
  "courseLevel": "advanced", "heldOn": "2026-09-29", "startTime": "14:00", "durationMin": 180, "sameDayOk": false }
```
칸 수업이면 `courseLevel` · `startTime` · `durationMin` 대신 `"slotId": "…"`(같이 보내면 400 · `heldOn` 은 자정 넘김 ±1일만).
칸 없는 수업의 `courseLevel` 은 선택이다(생략 = 반 없이 · §9.21.14).

→ 200
```json
{ "kind": "makeup", "attendanceKey": "…", "sessionKey": "…", "heldOn": "2026-09-29", "courseLevel": "advanced",
  "studentKey": "…", "unitsLeft": 4, "overdrawn": false }
```

- `kind`: `add` 출석 추가(그날 왔는데 빠진 출석) · `makeup` 보강(결석한 수업을 다른 날 들음). **둘 다 1회 빠진다** — 원래 수업은 결석이라 안 빠졌다.
- 출석은 9.21.5 와 **같은 판정 · 같은 회차 묶기**(같은 날 · 반 · 시각이면 그 회차에 더한다). 한 명씩이다.
- `heldOn` 오늘부터 **365일 전까지**(칸 없이 출석 31일보다 넓다 — 지난 기록을 바로잡는 입구). 미래 400 `future_date`.
- 막히면 그 사람 코드 그대로 409: `no_course` · `level_mismatch` · `already_today`(맞으면 `sameDayOk:true` 로 다시) ·
  그 회차에 이미 출석이 있으면 409 `already_recorded`.
- `attendanceKey` = 이 출석 줄의 키 — 바로 「취소」에 쓴다.

**출석 취소** — `POST /course-attendance/:attendanceKey/cancel` `{ "reason": "잘못 누름", "noShow": false }`(`noShow` 는 안 보내도 된다)

→ 200 `{ "cancelled": true, "attendanceKey": "…", "courseKey": "…", "studentKey": "…", "heldOn": "2026-09-30", "unitsLeft": 6 }`

- 지우지 않고 「취소」로 남긴다(사유와 함께) — **1회 돌아온다**. 칸 출석이면 그 칸 예약이 결석(`no_show`)으로 바뀐다.
- 시간으로 산 분도 기본은 안 빠진다(우리 사정으로 본다). 정말 안 온 것이면 `noShow: true` 를 보낸다 — 불참 규칙대로 빠진다. 응답에 `deductMinutes`(안 빠지면 0)가 온다. 전에 산 회차와 칸 없이 적은 출석은 어느 쪽이든 안 빠진다. 참 · 거짓이 아니면 400 `invalid_body`.
- 취소한 출석은 같은 회차에 다시 「출석 추가」하면 되살아난다(줄이 둘이 되지 않는다).
- `:attendanceKey` = 직강생 상세 `courseHistory[].attendance[].attendanceKey`(9.22.5) 또는 위 정정 응답.
- 409 `already_cancelled`(이미 취소) · 409 `bulk_row`(이관 묶음 줄 — 여러 회차를 한 줄로 옮겨 온 것이라 앱에서 못 바꾼다 · `cancellable:false`) · 404 `not_found`.

**공통** — 사유 `reason` 앞뒤 공백 빼고 **2~200자**(없거나 짧으면 400 `reason_required`). 트레이너 계정 403 `owner_only`.
누가 · 언제 · 무엇을 · 사유는 서버가 남긴다(`admin_audit` · `course.attendance.add` · `makeup` · `cancel`). DM 은 보내지 않는다.

### 9.22.3 칸 있는 날 가드 — 409 `slot_exists`

`POST /course-attendance` · `POST /course-attendance/corrections`(`slotId` 없이)에서 **그날 같은 반 원장 직강 칸**(취소 제외)이 있으면
`{ "error": { "code": "slot_exists", "slotId": "…" } }` — 그 칸으로 다시 보낸다(출석 9.21.4 · 정정은 `slotId`).
`startTime` 을 주면 그 시각 칸만 본다(같은 날 다른 시각 수업은 칸 없이 기록된다). 칸 수업을 칸 없이 적으면 회차가 둘로 갈리고 그 칸 예약이 「완료 확인 필요」로 남기 때문이다.

### 9.22.4 원장 홈 숫자 — `GET /owner/dashboard` → `courseSummary` · `thresholds.courseLowUnits`

```json
"courseSummary": { "classesWeek": 3, "classesToday": 1, "slotsWeek": 3, "slotsToday": 1, "heldWeek": 2, "heldToday": 0,
  "attendanceWeek": 7, "absentWeek": 1,
  "lowUnits": [ { "studentKey": "…", "displayName": "…", "pubgName": null, "courseLevel": "beginner", "unitsLeft": -1, "unitsTotal": 4 } ] }
```

| 키 | 뜻 |
|---|---|
| `classesWeek` · `classesToday` | 이번 주(월~일) · 오늘 강의 수 = 원장 직강 칸(취소 제외) + 칸 없이 기록한 회차(출석 있는 것). 칸에 딸린 회차는 칸으로 한 번만 |
| `slotsWeek` · `slotsToday` | **열어둔 직강 칸**(§61 · 2026-10-01 오너 검수 「이번 주 강의를 나눠서」) — 이번 주 · 오늘 원장 직강 칸(취소 제외 · 지난 칸 포함 · 예약 · 출석과 무관) |
| `heldWeek` · `heldToday` | **진행한 강의** — 이번 주 · 오늘 회차 중 출석(`done`)이 하나라도 있는 것(칸에 딸린 회차 · 칸 없이 기록한 회차 하나씩 · 취소 회차 제외). 카드는 「열어둔 칸 N · 진행 M」으로 나눠 쓰기를 권한다 |
| `attendanceWeek` | 이번 주 출석 수(취소한 출석 · 취소 회차 제외) |
| `absentWeek` | 이번 주 직강 칸 결석(`no_show`) 수 |
| `lowUnits[]` | **남은 회차가 `thresholds.courseLowUnits`(2) 이하**인 진행 중 직강생 · 반마다 한 줄 · 적은 순(음수 = 초과 출석이 맨 앞) · 테스트 계정 제외 · 시간으로 산 분은 `minutesLeft` · `minutesTotal` 이 더 온다(회차는 소수 둘째 자리까지) |

- `cards[]` 줄은 그대로다(카드 배치를 바꾸지 않게 따로 둔다). `lessons[]` 의 직강 회차 명단에서 **취소한 출석은 빠진다**.

### 9.22.5 직강생 상세 — `courseHistory[]` 추가 키 (원장 · `GET /students/:id`)

- `attendance[]`(done · 최근부터 — 종전 그대로)에 키가 붙는다:
  `attendanceKey`(취소에 쓴다) · `kind`(`attend` 출석 · `add` 추가 · `makeup` 보강 · `import` 이관 묶음) · `reason`(추가 · 보강의 사유 · 그 밖 null) · `cancellable`(이관 묶음 줄은 false).
- 새 배열 `cancelledAttendance[]` — 취소한 출석 `{ attendanceKey, on, startTime, units, reason(취소 사유) }` · 최근부터.
  `attendance` 와 섞지 않았다(합산하는 화면이 틀리지 않게).
- `import` 줄의 `on` 은 이관 때 붙인 날짜라 실제 수업일이 아닐 수 있다 — 「이전 기록 N회」처럼 날짜 없이 보여 주기를 권한다.

### 9.22.6 수강생 앱 직강 카드 — `GET /api/student-portal/summary` → `courses[]` 추가 키

```json
{ "level": "심화반", "unitsTotal": 8, "completedUnits": 3, "remainingUnits": 5, …,
  "attendance": [ { "on": "2026-09-30", "startTime": "09:00", "units": 1, "kind": "makeup" } ],
  "nextClass": { "bookingId": "…", "startAt": "2026-10-08T10:00:00Z", "durationMin": 180, "courseLevel": "advanced" } }
```

- `attendance[]` 출석 이력 — done · 취소 회차 제외 · 최근부터 **30개까지**. `kind` 는 9.22.5 와 같다(사유는 수강생에게 안 내린다).
- `nextClass` — 이 강의의 다음 직강 칸 예약(예약됨 · 시작 전 · 가장 이른 것). 없으면 `null`. `bookingId` 로 예약 취소(`DELETE /api/student-portal/bookings/:id` · §9.21.7)를 그대로 쓴다.
  종전 `nextSession`(구 체계 예정 회차)은 그대로 둔다.
- 남은 회차 = 종전 `remainingUnits`(같은 식).

### 9.22.7 원장 1:1 · DAY PASS — **초안 · 서버 미구현** (⏳ 오너 · 결제 트랙 확인 대기)

회 단위로 사고 원장이 1회씩 기록하는 수업. **가격 · 결제 · 정산이 걸려서 오너 · 결제 트랙 확인 뒤에 만든다.**

- 제안 모델: 구매 1건 = 강의 행 1개(`courses` · 1:1 은 `level '개인강의'` · 회차 = 산 횟수) → 기록할 때 1회 빠진다(직강과 같은 회차 식 · 같은 정정).
  DAY PASS 를 가르려면 `courses.product`(1:1 · DAY PASS) 칸을 **더하는 DDL** 이 필요하다(기존 `level` · `scheme` 제약은 손대지 않는다).
- 제안 라우트: `POST /owner-sessions { kind: "oneonone" | "daypass", studentId, heldOn, startTime?, durationMin? }` → 응답은 9.22.2 정정과 같은 모양.
- **확인할 것**: ① 가격 정본 — §9.21.10 의 「1:1 첫 체험 50,000 · 이후 70,000」과 어플 10번 목록의 「1:1 · DAY PASS 150,000」이 다르다 ②
  1회권만인지 묶음도 파는지 ③ DAY PASS 1회의 길이 ④ 입금 신청 승인 → 구매 행 자동 생성(어플 10번)과 한 흐름으로 갈지 ⑤ 정산(빵다 순매출 6% 포함 여부 — 결제 트랙).

### 9.22.8 코드 · 문구(제안 · 앱이 최종)

| 코드 | HTTP | 문구 제안 |
|---|---|---|
| `slot_exists` | 409 | 이 날은 직강 칸이 있어요. 칸에서 출석을 받아 주세요 |
| `reason_required` | 400 | 사유를 두 글자 이상 적어 주세요 |
| `already_cancelled` | 409 | 이미 취소한 출석이에요 |
| `bulk_row` | 409 | 옮겨 온 기록이라 앱에서는 바꿀 수 없어요 |
| `already_recorded` | 409 | 그 수업에 이미 출석이 있어요 |
| `future_date` | 400 | 아직 오지 않은 날짜예요 |
| `owner_only` | 403 | 원장 계정에서만 할 수 있어요 |

## 9.23 상담 보드 — 레벨 테스트 · 클랜 상담 · 일반 상담 (2026-10-01 · 어플 요청 · **서버 반영 10/1** · 구현 메모 9.23.16)

> 설계 `docs/consult-board-design.md`. 디코 상담 기록 채널(담당 · 대상자 · 유형 · 일정 · 시간 · 진행 상태 · 입금 상태 · 메모)을 앱 보드로 옮기고,
> 신청 창구(§9.20)와 한 흐름으로 보여 준다. **결제 · 상담 가산 정산은 그대로** — 보드는 결제를 만들거나 고치지 않는다.
> 라우트는 전부 `/api/trainer-portal` 아래 · **트레이너 · 원장만**(사무 계정 403 `not_staff`). 서버 `consult-board.cjs` · 시험 `scripts/consult-board.test.cjs`.
> 구현하며 정한 세부(단계 · 입금 읽는 법 · 범위 · 코드)는 9.23.16 에 모았다.

### 9.23.1 카드 — 보드의 한 줄

카드 한 장 = 상담 한 건. 카드는 상담 기록 · 레벨 테스트 예약 · 아직 칸을 못 잡은 신청에서 오지만 **앱은 `id` 하나로만 부른다**
(메모 · 결과 · 넘김을 처음 적는 순간 서버가 그 카드의 상담 기록을 만들어 붙인다 — `id` 는 바뀌지 않는다).

```json
{ "id": "…", "type": "level_test", "stage": "scheduled", "deposit": "waiting",
  "result": null, "resultNote": null, "resultAt": null,
  "target": { "displayName": "…", "pubgName": null, "studentKey": "…", "rosterStatus": "prospect" },
  "trainer":  { "trainerKey": "…", "trainerName": "…", "colorKey": "gold" },
  "handler":  null,
  "handover": null,
  "scheduledAt": "2026-10-08T11:00:00Z", "durationMin": 90, "doneAt": null,
  "note": null, "origin": "application",
  "applicationId": "…", "bookingId": "…",
  "createdAt": "…", "updatedAt": "…",
  "actions": { "edit": true, "done": false, "result": false, "handover": true, "link": false, "enroll": false },
  "ownerView": { "applicantName": "실명", "age": 17 } }
```

| 키 | 값 |
|---|---|
| `type` | `level_test`(레벨 테스트 · 유료) · `clan`(클랜 상담 · 무료) · `general`(일반 상담 · 무료) |
| `stage` | `applied`(신청 · 시간 전) → `scheduled`(시간 잡힘) → `done`(끝남) · `closed`(취소 · 노쇼 · 신청 닫음) |
| `deposit` | `none`(무료) · `waiting` · `confirmed` · `refunded` — **읽기만**(9.23.13) |
| `result` · `resultNote` · `resultAt` | `enrolled`(등록) · `thinking`(고민 중) · `declined`(안 함) · `null` |
| `target` | 대상자. `displayName` = 명부 이름(신청 단계면 디스코드 표시 이름) · `studentKey` = §9.14 수강생 id(명부에 안 붙었으면 `null`) · `rosterStatus` ∈ `prospect` · `active` · `paused` · `done` · `null` |
| `trainer` · `handler` · `handover` | 담당 · 진행자 · 넘겨받은 트레이너. `handover` 는 `{ trainerKey, trainerName, colorKey, at, note }` · 없으면 `null` |
| `scheduledAt` · `durationMin` · `doneAt` | 잡힌 시각 · 길이 · 끝난 시각(ISO · 없으면 `null`). 예약 카드는 칸 값이다 |
| `note` | 상담 메모(500자 · 없으면 `null`) |
| `origin` | 어디서 온 카드인지 — `application`(신청) · `booking`(레벨 테스트 칸) · `app`(보드에서 만듦) · `site`(옛 신청서) · `discord`(디코 기록 옮김) · `bot`(봇 /수업등록) · `other` |
| `applicationId` · `bookingId` | 신청(§9.20) · 예약 id — 그 흐름의 라우트(맡기 · 칸 넣기 · 「완료」 · 노쇼 · 취소)에 그대로 쓴다. 없으면 `null` |
| `actions` | 이 카드에서 누를 수 있는 보드 동작(9.23.4~9.23.10). `false` 면 버튼을 숨긴다 |
| `ownerView` | **원장 · 신청 카드만** — 실명 · 나이(§9.20.2 와 같다). 트레이너 응답에는 키가 없다 |

- 단계별로 누르는 것: 신청 카드 = §9.20 맡기 · 칸 넣기 · 닫기 / 시간 잡힌 레벨 테스트 = 「완료」(§9.16 `level`) · 노쇼 · 예약 취소 /
  그 밖(클랜 · 일반 · 칸 없는 상담) = 9.23.6 「끝남」 · 9.23.5 취소. 결과 · 넘김 · 메모 · 명부 연결 · 등록하기는 모든 카드에서 보드 라우트로.
- 전화번호 · 금액 · 결제 키는 없다(트레이너 가드).

### 9.23.2 `GET /consults?view=&month=&type=&trainerKey=` — 보드 (120회/분)

- `view` 없음 = 열린 카드(신청 · 시간 잡힘 · 끝났는데 결과 없음 · 고민 중) + 최근 14일 안에 바뀐 카드.
  `view=month&month=YYYY-MM` = 그 달(기준 = 끝난 시각 → 잡힌 시각 → 만든 날 · KST) 전부. `view=all` = 원장 전용(트레이너 403 `owner_only`).
- 트레이너 범위 = 내가 담당 · 진행 · 넘겨받은 카드 + 내 상담 칸 예약 + 신청 목록 규칙(§9.20.2)과 같은 신청. **담당이 비어 있는 상담은 원장만 본다**(원장이 담당을 정한다 · 9.23.5).
- `type` = 한 유형만 · `trainerKey` = 원장이 트레이너로 거르기(트레이너가 보내면 무시).
- 응답 `{ "consults": [카드…], "asOf": "…" }` — 시간 잡힌 카드는 시각 빠른 순, 나머지는 최근에 바뀐 순.

### 9.23.3 `GET /consults/:id` — 카드 하나

- 응답 `{ "consult": 카드 }`. 범위 밖 403 `scope_denied` · 없으면 404 `not_found`.

### 9.23.4 `POST /consults` — 상담 만들기 (30회/분)

```json
{ "type": "clan", "target": { "studentId": "…" }, "scheduledAt": "2026-10-03T12:00:00Z", "durationMin": 60,
  "note": "클랜 가입 상담", "trainerKey": "…" }
```
- `target` = `{ "studentId": "…" }`(명부) 또는 `{ "displayName": "…"(1~30자), "pubgName": "…"? }`(명부에 아직 없음 — 나중에 9.23.9 로 붙인다).
- `trainerKey` = 담당 — **원장만**(트레이너가 만들면 담당 = 본인 · 보내면 400). `scheduledAt` · `durationMin`(30~180) · `note`(500자) 선택.
- `level_test` 도 만들 수 있다 — **칸 없이 한 레벨 테스트**용(유료 · 입금 대기). 칸이 있는 레벨 테스트는 상담 칸 예약(§9.20.4 · 대신 넣기)으로 잡는다.
- 200 `{ "consult": 카드 }`(`origin: "app"`).

### 9.23.5 `PATCH /consults/:id` — 고치기 (30회/분)

```json
{ "type": "general", "scheduledAt": "…", "durationMin": 60, "note": "…", "trainerKey": "…", "status": "cancelled" }
```
- 보낸 키만 바꾼다. `trainerKey`(담당 바꾸기)는 원장만. `status` ∈ `cancelled` · `noshow` → `stage: "closed"`.
- 예약 카드의 시각 · 길이 · 취소는 칸에서 한다 → 409 `use_booking`(§9.19 · 예약 취소 · 노쇼). 신청 카드의 취소는 → 409 `use_application`(§9.20.7 닫기).
  예약 · 신청 카드의 `type` 은 `level_test` 로 고정 → 409 `type_locked`.
- 고칠 수 있는 사람 = 원장 · 담당 · 진행자 · 넘겨받은 트레이너. 아니면 403 `scope_denied`.
- 200 `{ "consult": 카드 }`.

### 9.23.6 `POST /consults/:id/done` — 끝남 (칸 없는 상담)

- 본문 `{ "at": "ISO" }` 선택(생략 = 지금 · 앞으로의 시각은 400 `future_date`). 진행자가 비어 있으면 누른 사람이 진행자가 된다.
- 예약 카드는 409 `use_booking`(레벨 테스트 「완료」로 — 레벨을 같이 받는다). 이미 끝났으면 409 `already_done` · 닫힌 카드 409 `closed`.
- 결제는 건드리지 않는다 — 칸 없이 한 **유료** 상담의 상담 가산은 지금처럼 결제(입금 신청 · `/결제신청`) 쪽 진행자로 센다.
- 200 `{ "consult": 카드 }`.

### 9.23.7 `POST /consults/:id/result` — 결과

```json
{ "result": "thinking", "note": "다음 주 시간 보고 연락 준다고 함" }
```
- `result` ∈ `thinking` · `declined` · `enrolled` · `null`(지우기) · `note` 500자 선택.
- `thinking` · `enrolled` 은 **끝난 카드만**(409 `not_done`) · `declined` 는 언제든.
- `enrolled` 은 대상자가 이미 **active 수강생**(휴강 `paused` 포함)일 때만(따로 등록한 사람 · 재등록) — 아니면 409 `enroll_first`(9.23.10 「등록하기」로).
- `thinking` 으로 정하면 3일 뒤 담당에게 DM 이 한 번 간다(9.23.12) — 다시 `thinking` 으로 정하면 그때부터 다시 3일.
- 200 `{ "consult": 카드 }`.

### 9.23.8 `POST /consults/:id/handover` — 넘김

```json
{ "trainerKey": "…", "note": "레슨은 현태 트레이너가 맡기로" }
```
- 다른 트레이너에게 넘긴다(상담은 원장이 하고 레슨은 트레이너가 맡는 경우 등). 넘겨받은 트레이너에게 DM 이 간다 · 그 트레이너 보드에 카드가 생긴다.
- `trainerKey: null` = 넘김 지우기. 활성 트레이너 · 원장만 받을 수 있다(아니면 400 `invalid_body`). `note` 200자.
- 「등록하기」의 담당은 넘겨받은 트레이너가 먼저다(9.23.10).
- 200 `{ "consult": 카드, "dmSent": true }` — `dmSent` = 보냈으면 `true` · 못 보냈으면 `false` · DM 이 필요 없으면 `null`(지우기 · 같은 사람에게 다시 · 나에게 넘김).

### 9.23.9 `POST /consults/:id/link` — 명부 연결

- 본문 `{ "studentId": "…" }`(이미 있는 수강생 · 합친 명부 제외) 또는 `{ "newProspect": true }`(카드의 표시 이름으로 prospect 명부를 만든다 · 담당 = 카드 담당).
- 이미 붙어 있으면 409 `already_linked`(신청 카드는 늘 붙어 있다). 원장 · 담당 · 넘겨받은 트레이너만.
- 200 `{ "consult": 카드 }`.

### 9.23.10 `POST /consults/:id/enroll` — 등록하기

```json
{ "level": "beginner", "trainerKey": "…" }
```
- **신청 카드** → §9.20.6 등록과 같다(같은 함수 · 담당 = 맡은 트레이너 · 14~17세는 오너 확인 뒤). `trainerKey` 를 보내면 400.
- **그 밖** → 명부에 붙은 사람이어야 한다(409 `link_first`) · 끝난 카드만(409 `not_done`).
  prospect → active · 레벨(`level` 필수 · 진행 중 직강생은 반 레벨이 따라가므로 무시) · 담당 = `trainerKey` → 넘겨받은 트레이너 → 카드 담당 순.
  이미 active(휴강 `paused` 포함)면 상태 · 담당은 그대로 두고 결과만 `enrolled`. 수료(`done`)는 prospect 처럼 다시 active 로(신청 등록과 같은 범위).
  `level` 은 명부에 레벨이 없을 때만 필수다(있으면 생략 가능 · 보내면 고친다).
  명부에 디스코드가 있으면 수강생 앱이 바로 열린다(`appReady: true`) · 없으면 지금처럼 연결 신청.
- 200 `{ "consult": 카드, "student": { "id": "…" }, "appReady": true, "dmSent": true }` — `dmSent` = 등록 안내 DM(prospect → active 일 때만 · 신청 등록과 같은 문장).
- 오류: 409 `already_enrolled` · `link_first` · `not_done` · `owner_check_needed`(§9.20.6) · `conflict` · 400 `level_required` · `invalid_body`.
  신청 카드는 §9.20 흐름 코드를 보드 코드로 바꿔 내린다 — `not_tested` → 409 `not_done` · `not_assignee` → 403 `scope_denied` · `student_state` → 409 `conflict`.

### 9.23.11 `GET /consults/stats?month=YYYY-MM` — 숫자

```json
{ "month": "2026-10",
  "total": { "done": 12, "enrolled": 5, "thinking": 3, "declined": 2, "conversionRate": 0.42 },
  "trainers": [ { "trainerKey": "…", "trainerName": "…", "colorKey": "gold", "done": 5, "enrolled": 2, "thinking": 1, "declined": 1, "conversionRate": 0.4 } ],
  "byType": { "level_test": 9, "clan": 2, "general": 1 },
  "months": [ { "month": "2026-05", "done": 3, "enrolled": 1, "conversionRate": 0.33 }, "…최근 6개월" ],
  "thinkingOverdue": [ { "id": "…", "displayName": "…", "trainerName": "…", "days": 4 } ] }
```
- `month` 생략 = 이번 달(KST). 기준 월 = 끝난 시각 → 잡힌 시각 → 만든 날. 트레이너 = 진행자 → 없으면 담당.
- **등록 전환율 = 등록 ÷ 끝난 상담**(끝난 상담 0 이면 `null`). 취소 · 노쇼는 세지 않는다.
- 트레이너 계정은 `trainers` 에 **본인 줄만** · `total` · `months` 도 본인 기준. 원장은 전부.
- `thinkingOverdue` = 「고민 중」으로 정한 지 3일(72시간) 지난 카드.
- `months[].conversionRate` = 그 달 등록 ÷ 끝난 상담(끝난 상담 0 이면 `null`) — 지난달 전환율은 `months` 끝에서 두 번째 칸이다(10/1 클로드디자인 제안 반영).

### 9.23.12 「고민 중」 3일 — 담당 DM (서버 · 라우트 없음)

- 10분 점검이 `result: "thinking"` 으로 정한 지 72시간 지난 카드를 찾아 **넘겨받은 트레이너 → 담당 → 진행자** 순으로 한 명에게 DM 을 **한 번** 보낸다.
- 운영진 DM 이라 반말이다 — 「고민 중 3일 지났어 — ○○ · 레벨 테스트(10/3) · 한 번 연락해 볼래? 결과가 정해지면 앱 상담 보드에서 바꿔 줘」.

### 9.23.13 입금 · 정산 — 보드는 읽기만

- 유료 상담의 `deposit` 은 결제에서 읽는다 — 신청은 §9.20 원장 카드 [입금 확인] · 그 밖은 입금 신청(수강생 앱) · `/결제신청`(구분 상담)이 결제를 만들고,
  레벨 테스트 「완료」가 그 결제를 상담 기록에 붙인다(지금 규칙 · ±45일 · 딱 한 건).
- 상담 가산(트레이너 +10,000)은 지금처럼 **결제의 진행자**로 센다. 보드의 진행자 · 넘김 · 결과는 정산에 들어가지 않는다.
- 보드에서 [입금 확인]을 누르게 하는 건 결제 트랙 확인 뒤 별도 계약이다.

### 9.23.14 디코 상담 기록 옮기기 (앱 화면 없음)

- 오너가 채널을 알려 주면 서버가 드라이런(쓰기 0) → 오너 OK → 쓰기 순서로 옮긴다(피드백 이관과 같은 방식). 옮긴 카드는 `origin: "discord"`.
- 이미 있는 상담 기록과 겹치는 메시지는 새 카드를 만들지 않는다. 대상자를 명부에서 못 찾은 카드는 `target.studentKey: null` 로 온다 — 9.23.9 로 붙인다.

### 9.23.15 코드 · 문구(제안 · 앱이 최종)

| 코드 | HTTP | 문구 제안 |
|---|---|---|
| `use_booking` | 409 | 레벨 테스트 칸에서 바꿔 주세요 |
| `deposit_waiting` | 409 | 입금이 확인된 뒤에 시간을 잡을 수 있어요(§9.93) |
| `use_application` | 409 | 신청 카드의 「닫기」로 정리해 주세요 |
| `type_locked` | 409 | 레벨 테스트 칸 상담은 유형을 바꿀 수 없어요 |
| `not_done` | 409 | 상담이 끝난 뒤에 정할 수 있어요 |
| `already_done` | 409 | 이미 끝난 상담이에요 |
| `enroll_first` | 409 | 「등록하기」로 등록해 주세요 |
| `link_first` | 409 | 먼저 명부에 연결해 주세요 |
| `already_linked` | 409 | 이미 명부에 연결돼 있어요 |
| `already_enrolled` | 409 | 이미 등록된 수강생이에요 |
| `closed` | 409 | 닫힌 상담이에요 |
| `future_date` | 400 | 아직 오지 않은 시각이에요 |
| `owner_only` | 403 | 원장 계정에서만 할 수 있어요 |
| `owner_check_needed` | 409 | 원장 확인 뒤에 등록할 수 있어요 |
| `level_required` | 400 | 레벨을 골라 주세요 |
| `conflict` | 409 | 방금 상태가 바뀌었어요. 새로고침한 뒤 다시 해볼까요? |

### 9.23.16 서버 반영 메모 (2026-10-01 · 구현하며 정한 세부)

- **카드 짝** — 카드 id 는 신청 → 예약 → 상담 기록 순으로 정한다(바뀌지 않는다). 신청 카드의 상담 기록 = 그 신청에 붙은 행(가장 먼저 만든 것) ·
  예약 카드 = 그 예약의 행(예약 하나에 한 행). 예약 id 로 불러도 그 칸을 잡은 신청이 있으면 **신청 카드가 온다**(응답 `id` 가 다를 수 있다).
- **단계** — 오너가 확정한 옛 기록(`confirmed`)과 봇 /수업등록 진단상담 로그(수업을 마친 뒤 남긴다)는 `done`.
  사이트 신청서 기록은 `applied`. 신청의 레벨 테스트 칸이 취소되면 다시 `applied`(칸을 다시 잡는다) · 그 칸이 노쇼면 `closed`.
- **입금(읽기만)** — 결제가 붙었거나 신청 [입금 확인]이 있으면 `confirmed`. 신청이 아닌 레벨 테스트 칸 예약은 「완료」가 결제를 붙이기 전까지 `waiting`.
  금액을 안 적은 옛 기록(7월 시드 · 사이트 신청서)은 `none`. 결제가 붙은 옛 유료 클랜 상담은 유형과 상관없이 `confirmed`.
- **메모** — 「완료」가 적는 자동 메모(「레벨 테스트 완료(앱 예약 #…)」)는 `note: null` 로 내린다. 사람이 쓴 메모만 보인다.
- **범위** — 보기 = 9.23.2 그대로. **쓰기**(메모 · 결과 · 넘김 · 연결 · 등록 · `actions`)는 원장 · 담당 · 진행자 · 넘겨받은 트레이너 · 칸 트레이너 · 맡은 트레이너만.
  아직 아무도 안 맡은 새 신청은 트레이너에게 **보기만**(`actions` 전부 `false`) — §9.20.3 맡기 뒤에 쓴다.
  원장의 `trainerKey` 거르기는 그 트레이너가 담당 · 진행 · 넘겨받음 · 칸 · 맡은 카드만(새 신청 「누구든」은 안 걸린다).
- **기본 보기** — 끝났는데 결과가 없는 카드는 기준 시각(끝난 → 잡힌 → 등록일) 30일까지만 열린 카드로 본다(옛 기록이 쌓이지 않게 · 달 보기에는 그대로).
- **고치기** — 유형을 바꾸면 `consult_type` 만 바뀐다(`kind` 는 그대로 — 봇 · 사이트 · 정산 문서가 쓰는 값). 결제가 안 붙은 기록이면 유료 · 무료 표시도 유형에 맞춘다.
  `status`(취소 · 노쇼)는 신청 · 시간 잡힘 단계에서만(끝남 409 `already_done` · 닫힘 409 `closed`). 바뀌는 값이 없으면 쓰지 않고 지금 카드를 돌려준다.
  트레이너가 `trainerKey` 를 보내면 403 `owner_only`. §60 전 「완료」 기록은 고칠 때 예약 번호(`booking_id`)를 같이 적는다(메모를 바꿔도 짝이 남게).
- **보드가 처음 만드는 기록** — 진행 상태는 `pending` · `scheduled` · `cancelled` 만 적는다. `done` 은 레벨 테스트 「완료」만 적는다
  (예약이 끝났는데 기록이 아직 없을 때 보드가 `done` 을 적으면 「완료」가 그 행을 채우지 못하고 결제 진행자 연결을 건너뛴다).
- **「완료」 연결**(`consult-record.cjs`) — 그 예약의 행(→ 그 칸을 잡은 신청의 행 → 옛 메모 표시)이 있으면 **새로 만들지 않고 채운다**(사람이 쓴 메모 · 대상자는 그대로).
  금액 · 결제 짝(±45일 · 딱 한 건) · 결제 진행자 규칙은 바뀌지 않았다. 메모 표시 「#12」가 「#123」 기록에 걸리던 틈도 같이 막았다.
- **명부 연결** — `newProspect` 의 명부 이름 = 카드의 별칭 → 이름(30자) · 배그 닉 = 카드의 배그 닉. 합친 명부는 합쳐진 쪽으로 본다(이미 연결된 카드).
  prospect 의 `displayName` 은 가장 최근 신청의 디스코드 표시 이름(신청 없이 명부에 넣은 prospect 는 명부 이름 — 칸 목록 §9.20.8 과 같은 규칙).
- **숫자** — `trainers` 순서는 트레이너 이름순 · 원장 마지막(§9.12 와 같다). 트레이너의 `thinkingOverdue` 는 내가 담당 · 진행 · 넘겨받은 카드.
- **닫힌 신청** — 마침(레벨 테스트) 뒤에 닫은 신청은 `stage: "done"` · `result: "declined"`(닫은 이유와 상관없이)로 **끝난 상담에 센다** — 전환율 분모가 빠지지 않게.
  `resultNote` = 닫을 때 적은 한 줄(디스코드 카드가 맡은 트레이너에게도 보여 주는 값). 마침 전에 닫은 신청은 `closed` 이고, 이유가 「본인이 안 하기로 함」이면 `result: "declined"`.
- **「고민 중」 3일 DM** — KST 10시~24시에만 보낸다(밤에 3일이 찬 것은 다음 날 10시 첫 점검). 받을 사람이 퇴사 · 디스코드 없음이면 보내지 않고 다시 시도하지 않는다.
- **요청 한도** — 읽기 120회/분 · 쓰기 30회/분(다른 트레이너 라우트와 따로 센다).

## 9.24 앱 라이브 시청 — `GET /api/live` (공개 · 1단계 유튜브 공식 기능만) ✅ **서버 반영 (2026-10-01 · 어플 요청)** · 키 넣은 뒤 켜짐

> 오너 방향: 공개 수업 · 이무리 방송을 디스코드에 들어오지 않고 앱 안에서 본다(수강생이 시청자를 의식하지 않게) · 채팅까지 앱 안에서.
> 1단계 = 유튜브 공식 기능만 — 영상은 **공식 임베드 플레이어**, 채팅은 **공식 라이브 채팅 임베드**. 서버는 「지금 라이브 중인 영상」만 알려 준다.
> 서버 `live-watch.cjs` · 시험 `scripts/live-watch.test.cjs`. 감지는 env `YOUTUBE_API_KEY`(오너가 넣는다)가 있어야 켜진다 — 없으면 늘 `live:false` · `checkedAt:null`.

### 9.24.1 `GET /api/live` — 로그인 없음 · 어느 화면에서나

→ 200
```json
{ "live": true, "videoId": "AbCdEfGhIjK", "title": "…", "startedAt": "2026-10-01T11:02:13Z",
  "channel": "이무리", "channelKey": "muri",
  "items": [ { "videoId": "AbCdEfGhIjK", "title": "…", "startedAt": "2026-10-01T11:02:13Z", "channel": "이무리", "channelKey": "muri" } ],
  "checkedAt": "2026-10-01T11:04:00Z" }
```
라이브가 없으면 `{ "live": false, "videoId": null, "title": null, "startedAt": null, "channel": null, "channelKey": null, "items": [], "checkedAt": "…" }`.

| 키 | 뜻 |
|---|---|
| `live` | 지금 라이브 중인 영상이 있나 |
| `videoId` · `title` · `startedAt` | 그 영상의 유튜브 영상 id · 방송 제목 · 실제 시작 시각(ISO). 여럿이면 `items[0]` 과 같다 |
| `channel` | 표시 이름 — `"이무리"`(3단계에 `"현태 공개 수업"`) |
| `channelKey` | 바뀌지 않는 채널 키 `muri`(3단계 `hyuntae` 예정) — 화면 분기는 이 값으로 한다 |
| `items[]` | 지금 라이브 전부 · 채널 표 순서 → 최근 시작부터(3단계에서 둘이 같이 켜질 수 있다) |
| `checkedAt` | 서버가 유튜브에 마지막으로 확인한 시각 · 감지가 꺼져 있으면 `null` |

- 캐시 30초(`Cache-Control: public, max-age=30`) · CORS `*`(공개 정보뿐) · 분당 120회(IP 기준). 앱 서버가 대신 부르면 30초 캐시를 두고 부른다.
- 시작은 보통 1분 안(유튜브 푸시) · 늦어도 5분(피드)에 잡힌다. 끝나면 2분 안에 `live:false`.
- `title` 은 방송 제목 그대로다 — 화면은 글자로만 넣는다(HTML 로 넣지 않는다).

### 9.24.2 화면(반장) — 임베드 주소 · 확인할 것

- 플레이어: `https://www.youtube.com/embed/{videoId}?autoplay=1&mute=1&playsinline=1`
  (소리 켠 자동 재생은 브라우저가 막는다 — `mute=1` 로 시작하고 화면에서 소리를 켠다).
- 채팅: `https://www.youtube.com/live_chat?v={videoId}&embed_domain={지금 화면의 호스트}`
  — `app.mriacademy.gg` 또는 `mriacademy.gg`. **화면 주소와 `embed_domain` 이 다르면 채팅이 안 뜬다.**
- 채팅은 보기만 하면 로그인이 필요 없고, 글을 쓰려면 유튜브 로그인이 필요하다(유튜브 쪽 동작 · 서버와 무관).
- 반장 실기기 확인: ① 휴대폰 브라우저 · 안드로이드 포장에서 채팅 임베드가 뜨는지(유튜브가 모바일 채팅 임베드를 막는 경우가 있다)
  ② 포장 안에서 구글 로그인이 되는지(일반 웹뷰는 구글이 로그인을 막는다 — 막히면 「유튜브에서 채팅하기」 링크로 연다) ③ iOS 자동 재생.
- 오너 확인: 유튜브 스튜디오에서 라이브의 **「퍼가기 허용」**이 켜져 있어야 앱 안에서 재생된다.

### 9.24.3 서버가 하는 일(참고)

- 검색 API(search.list)는 쓰지 않는다 — 1회 100 단위라 5분마다 부르면 하루 28,800 단위(무료 10,000 초과).
- 유튜브 푸시(WebSub · 콜백 `/api/live/websub` · 서명 확인) + 채널 피드(5분 · 할당량 없음)로 새 영상을 알고,
  `videos.list`(1회 1 단위 · 50개까지 한 번에)로 라이브를 판정한다. 라이브 · 15분 안에 시작할 예정은 2분마다, 먼 예정은 15분마다 다시 본다.
- **한도**: 늘 라이브여도 2분마다 = 하루 720 단위 + 새 영상 확인 몇 단위 — 무료 10,000 의 1할 아래.
- 한도를 넘기면(403) 30분 쉬고, 6시간 넘게 다시 확인 못 한 라이브는 내린다(멈춘 방송이 「라이브」로 남지 않게).
- 로그에는 채널 이름 · 상태 코드만 남긴다(키 · 요청 주소 · 영상 id · 제목 없음 — 남이 보낸 값이 로그에 들어가지 않게).

### 9.24.4 다음 단계

- **2단계 SOOP(시험만)** — SOOP 공식 플레이어 임베드가 앱(웹 · 안드로이드 포장)에서 재생되는지 · 그 안에서 SOOP 로그인 채팅이 되는지.
  비공식 채팅 API 는 쓰지 않는다. 서버가 할 일은 없다(감지를 붙일지는 시험 뒤). SOOP 아이디는 오너 확인.
- **3단계 현태 공개 수업** — 현태가 브라우저 송출로 유튜브 라이브 → 서버 `CHANNELS` 에 한 줄(채널 id · `hyuntae` · 「현태 공개 수업」).
  같은 `/api/live` 의 `items` 에 함께 온다.
- **신청 페이지 「어디서 오셨어요?」(유튜브 라이브 · `utm_source=youtube` 미리 고름)** — 새 수집 항목이라 개인정보처리방침에
  「유입 경로(선택)」을 더하는 개정(시행 7일 전 고지)이 먼저다. 오너 OK 뒤 방침 · 서버(칸 · 선택지) · 페이지를 같이 연다.

## 9.25 레벨 테스트 칸 길이 · 신청 창구 오픈일 · 봇 기록 입구 ✅ **서버 반영 (2026-10-02 · 어플 · 반장 요청)**

판수 · 정산 계산은 그대로다(레벨 테스트는 판수 차감 없음). 목적은 둘 — 칸 길이를 레벨 테스트 규칙(60~90분 · 오너 9/28)에
맞추고, 안내문이 날짜 · 입구를 하드코딩하지 않게 서버 값으로 내려준다(10/1 잠금이 창구보다 먼저 온 꼴의 재발 방지).

### 9.25.1 칸 열기 — `POST /slots` `lessonType: "consult"`
- `durationMin` **60 · 90 둘 다 된다** — 200 `{ "created": 1, "firstId": "…", "durationMin": 60 }`(90 도 같은 모양).
- 그 밖(30 · 120 · 150 · 180 · `endAt` 으로 만든 다른 길이) → 400 `{ "error": { "code": "level_test_length", "allowed": [60, 90] } }`.
  길이표 밖 값(예: 45)은 종전대로 400 `invalid_body`.
- 정원 1 고정 · 판수 차감 없음 · 겹치면 409 `slot_taken` — 종전 그대로.
- 매주 반복(`repeat`)은 **지금은 그대로 받는다**(2~12주). 막을지는 ⏳ 오너 결정(어플 추천: 레벨 테스트 칸 반복 불가).
- 이미 열려 있는 다른 길이 칸은 건드리지 않는다. 닫은 칸 「다시 열기」는 원래 길이로 되살린다.

### 9.25.2 칸 목록 — `GET /slots` 에 두 키
```json
"levelTest": { "lengths": [60, 90], "botRecordOpen": true },
"intake": { "opensOn": "2026-10-08", "open": false }
```

| 키 | 뜻 |
|---|---|
| `levelTest.lengths` | 레벨 테스트 칸 길이 고르기 목록(분). 이 밖은 서버가 400 |
| `levelTest.botRecordOpen` | 봇 /수업등록 「진단상담」으로 레벨 테스트를 남길 수 있는지. `false` 면 안내문에서 봇 이야기를 뺀다 |
| `intake.opensOn` | 신청 창구(start.html) 제출이 열리는 날(KST `YYYY-MM-DD`) — 화면의 「(10/8)」 대신 이 값 |
| `intake.open` | 오늘(KST)이 `opensOn` 이상이면 `true` — 미리보기 제목 「신청 창구가 열리면 이렇게 보여요」는 `false` 일 때만 |

- 칸이 하나도 없어도 두 키는 온다(`slots: []` 와 같이).
- `botRecordOpen` 정본 = 서버 `CONSULT_LOCK_FROM`(10/1 오너 지시로 풀어 둠 = 열림). 봇이 안 뜬 배포면 `false`.
- `opensOn` 정본 = 서버 `INTAKE_ACCEPT_FROM`(개인정보처리방침 개정 시행일과 같은 날). 날짜만 보고 열려 그날 재배포가 없다.

### 9.25.3 신청 목록 — `GET /applications` 에도 같은 `intake` 키
`{ "applications": [ … ], "intake": { "opensOn": "2026-10-08", "open": false } }` — 9.25.2 와 같은 값이다.

### 9.25.4 지금 값 (2026-10-02 실측)
- 봇 /수업등록 「진단상담」 **열림**(`CONSULT_LOCK_FROM = null`) — 10/1 부터 잠긴 건 레슨 기록 · /판수정정 뿐이다. 강의(직강)도 열림.
- 신청 창구 제출 **10/8 열림**(`INTAKE_ACCEPT_FROM = "2026-10-08"`).
- 다시 잠그는 날: 신청 창구 「맡기 → 칸에 넣기 → 마침 → 상담 기록」이 운영에서 확인된 날. 그때 `CONSULT_LOCK_FROM` 에
  날짜만 넣으면 그날부터 `botRecordOpen` 이 `false` 가 된다(봇 동작 변경이라 오너 OK · 날짜).

### 9.25.5 코드 · 문구(제안 · 앱이 최종)

| 상황 | 문구 |
|---|---|
| 400 `level_test_length` | 레벨 테스트 칸은 1시간이나 1시간 30분으로 열 수 있어요 |
| `intake.open: false` · `botRecordOpen: true` | 신청 창구는 {opensOn}에 열려요. 그 전 레벨 테스트는 봇 /수업등록 「진단상담」으로 남겨 주세요 |
| `intake.open: true` | 신청자는 레벨 테스트 칸에 넣고 「레벨 테스트 마침」으로 남겨요 |
| `botRecordOpen: false` · `intake.open: false` | 레벨 테스트 기록은 원장님께 말해 주세요 |

**반장 계약 한 줄**: 레벨 테스트 칸 길이는 `GET /slots` → `levelTest.lengths`(지금 [60, 90])로만 고르게 한다 — 그 밖은
400 `level_test_length { allowed }`. 안내문 날짜는 `intake.opensOn` · 열렸는지는 `intake.open` · 봇 안내는 `levelTest.botRecordOpen`
이 `true` 일 때만(`GET /applications` 에도 `intake` 가 같이 온다).

## 9.26 활동명 · 이름 보이는 범위 · 늦은 취소 · 노쇼 면제 기록 (2026-10-02 · 어플 요청 · 오너 OK 10/2) · **계약 · DDL 정본 §62 · §63 · 서버 구현 전**

> 이름표는 활동명, 출석부는 본명이에요. 수강생 앱은 어디서든 활동명만 보이고, 본명은 트레이너 · 원장만 봐요.
> 사람들은 디스코드 아이디가 아니라 **서버 닉**으로 불러요 — 활동명 처음 값은 MRI 서버 닉이 1순위예요(어플 10/2 추가).
> 트레이너 쪽(디스코드 · 앱)도 활동명으로 불러요. 저장소 · 문서 · 로그 · 세션 전달문 · STATE 는 계속 `#번호`예요(공개 저장소).
> 늦은 취소 · 노쇼를 예외로 넘길 때는 판수를 빼지 않고 「0판 면제」 한 줄을 남겨요. 28일 횟수는 서버가 세요.
> 순서: DDL §62 · §63a(A) 세션 실행 → §63b(B · 기존 제약 교체) 오너 원문 OK 뒤 실행 → 서버 PR → 이 절 ✅.
> DDL 이 돌기 전에는 아래 키 · 라우트가 없어요(앱은 키가 없으면 지금처럼 보여 주면 돼요).

### 9.26.1 활동명 — 규칙 (DB `students.display_name` · §62)

| 항목 | 규칙 |
|---|---|
| 처음 값 | 디스코드 연결(승인) 때 봇이 읽는다 — **① MRI 디스코드 서버 닉(`GUILD_ID` 길드 멤버 닉) → ② 디스코드 전체 표시 이름(`global_name`) → ③ 「#번호」**. 사용자명(`username` · 디스코드 아이디)은 쓰지 않는다. 단계마다 아래 규칙(길이 · 글자 · 금지어 · 겹침)에 걸리면 다음 단계로 넘어간다. 웹 로그인 토큰에는 서버 닉이 없어서 봇이 연결 승인 때 읽는다 |
| 비어 있으면 | 앱에는 「#번호」(수강생 번호) · `activityNameTemp: true` · DB 에는 저장하지 않는다 |
| 길이 | 2~12자(한 글자씩 센다 · 한글 한 글자 = 1) |
| 글자 | 한글 · 영문 · 숫자 · `_` `.` `-` (띄어쓰기 · 이모지 · 「#」 시작 안 됨) |
| 겹침 | 활동명끼리 겹치면 안 된다(영문은 대소문자 무시). 옛 활동명은 다른 사람이 쓸 수 있다 |
| 금지어 | 운영진 사칭(원장 · 트레이너 · 운영자 · 관리자 · 공식 · MRI · 운영진 이름) · 욕설 · 비하 — 목록은 서버 한 곳(오너가 더할 수 있다) |
| 바꾸기 | 수강생 앱 설정에서 **30일에 1번**(마지막으로 직접 바꾼 때부터). 연결 · 채우기로 들어간 처음 값은 30일에 안 넣는다 — 처음 한 번은 바로 바꿀 수 있다 |
| 옛 활동명 | 지우지 않고 이력 표(`student_display_names`)에 쌓는다 · 트레이너 · 원장 검색에 걸린다 |

- `student_aliases` 를 쓰지 않는 이유(§62 머리말): (alias, kind) 전체 유일이라 놓은 이름을 다른 사람이 다시 쓰면 이력이 부딪히고,
  kind 를 더하려면 제약 교체(B)이고, 봇 이름 찾기(/수업등록 · 연결 후보)가 kind 없이 읽어서 옛 활동명이 섞인다.
- 기존 행 채우기(디스코드 닉 → 활동명)는 B 구간이다 — §62b(방법 · 건수만 · 실행 안 함).

### 9.26.2 수강생 앱 — 내 활동명 (어플)

**GET /summary** 에 세 키를 더한다(다른 키는 그대로).

```json
"activityName": "에임장인",
"activityNameTemp": false,
"activityNameChangeableAt": null
```

| 키 | 뜻 |
|---|---|
| `activityName` | 내 활동명. 비어 있으면 「#번호」 |
| `activityNameTemp` | `true` = 아직 정하지 않았다(「#번호」 · 설정에서 정하라는 안내를 띄운다) |
| `activityNameChangeableAt` | 다음에 바꿀 수 있는 때(ISO) · 지금 바꿀 수 있으면 `null` |

**PUT /activity-name** `{ "activityName": "새이름" }` (5회/분)

- 200 `{ "activityName": "새이름", "activityNameTemp": false, "activityNameChangeableAt": "2026-11-01T03:00:00Z" }`
- 400 `{ "error": { "code": "activity_name_invalid", "reason": "length" | "chars" | "hash" | "banned" } }`
- 409 `activity_name_taken` · 409 `activity_name_cooldown { "changeableAt": "…" }` · 같은 이름이면 200(바뀐 것 없음 · 30일 안 셈)
- 바뀌기 전 이름은 이력 표에 한 줄 쌓인다. 가드(scrub) 때문에 키에 `name` 단독 · `student` · `discord` 를 쓰지 않는다 — `activityName` 은 통과한다.

문구 제안(앱이 최종): 400 length 「2~12자로 정해 주세요」 · chars 「한글 · 영문 · 숫자와 _ . - 만 쓸 수 있어요」 ·
banned 「쓸 수 없는 말이 들어 있어요」 · 409 taken 「이미 누가 쓰고 있어요」 · cooldown 「{날짜}부터 다시 바꿀 수 있어요」.

### 9.26.3 이름 보이는 범위 (오너 OK 10/2)

| 받는 쪽 | 무엇이 보이나 |
|---|---|
| 수강생 앱(어디서든) | **활동명만** — 내 화면 · 그룹 · 공개 복기 · 랭킹 · 후기. 남의 이름 · 내 이름 모두 |
| 트레이너 · 원장 앱 | **활동명 우선 + 본명**(`displayName` 계열 그대로 + 활동명 새 키) — 목록 · 고르기 · 오류 응답의 `students[]` 표시까지 활동명을 앞에 · 나이는 계속 내리지 않는다 |
| 트레이너 디스코드(봇 DM · 알림 · 자동완성) | **활동명**(비어 있으면 본명 — 트레이너는 본명을 볼 수 있다) · 원장 카드는 이번 범위 밖(지금처럼) |
| 신청 창구(§55) 실명 · 나이 | 지금처럼 오너 전용 — 명부에 등록된 뒤부터 트레이너에게 본명 |
| 저장소 · 문서 · 로그 · 코드 세션 전달문 · STATE.md | 계속 `#번호` — 저장소가 공개라 이름 금지 유지 |

**수강생 앱 — 값만 바뀌는 키**(키 이름 그대로 · 지금은 배그 닉 → 디스코드 닉 → 「수강생」 순으로 채운다 → 바뀐 뒤: 활동명 → 「#번호」)

| 라우트 | 키 |
|---|---|
| `GET /feed`(공유 복기) | `items[].authorDisplayName` |
| `GET /reviews/:id` · `POST /reviews` · 사진 올리기 응답 | `review.authorDisplayName` · `…images[].annotations[].authorDisplayName` |
| `GET /reviews/:id`(내 복기) | `review.reactions.reactors[].displayName` — 수강생은 활동명 · 트레이너는 지금처럼 |

- 그룹 명단 · 랭킹 · 후기는 지금 수강생 앱에 없다 — 생기면 처음부터 활동명으로 낸다.
- 예외 하나: `GET /pay-info` 의 `depositorHint`(입금자명 기본값)는 **본인에게만** 가는 본명이고 입금 대조에 쓴다 — 그대로 둔다
  (오너가 「본명도 빼라」면 `null` 로 바꾸고 수강생이 직접 적는다).
- ⚠️ 남는 구멍: 공유 복기 본문 · 트레이너 답 · 디스코드에서 옮긴 피드백 글 안에 적힌 이름은 키로 못 거른다(글 그대로 나간다).
  필요하면 공개 피드백에 쓰는 치환 사전(`public-rows.cjs`)을 공유 복기 글에도 거는 후속 작업으로 한다.

**트레이너 앱 — 더해지는 키**(본명 키 옆에 같은 자리 · 같은 모양)

| 지금 키(본명) | 더해지는 키(활동명) | 라우트 |
|---|---|---|
| `displayName` | `activityName` | `GET /students` · `GET /students/:id` · `GET /owner/dashboard`(`lessons[].students[]` · `courseSummary.lowUnits[]`) · `POST /lessons` `recorded[].student` · `GET /adjustments` `requests[].student` |
| `studentDisplayName` | `studentActivityName` | `GET /journals` · `GET /slots`(`bookings[]` · `attendance.students[]`) · `GET /course-classes` · `GET /reviews` |
| `authorDisplayName` | `authorActivityName` | `GET /reviews` · `GET /feed` · `GET /reviews/:id`(+ `annotations[]`) |
| `reactors[].displayName` | `reactors[].activityName` | `GET /reviews/:id` |
| `target.displayName` | `target.activityName` | 상담 보드(`GET /consults` 등 · 명부에 있는 사람만 · 신청자는 `null`) |

- 활동명이 비어 있으면 「#번호」가 아니라 **`null`** 이다(트레이너 앱은 본명만 보여 주면 된다).
- 표시 순서: **활동명 앞 · 본명 뒤**(예: 「에임장인 · 본명」). 목록 · 고르기(대신 넣기 · 출석 · 반 명단)도 같다.
- 오류 응답의 `students[]`(409 `already_recorded_today` · `students_rejected`)는 **id 만** 온다 — 앱이 `GET /students` 의 이름으로 붙이니 같은 순서로 보여 준다.

**트레이너 디스코드 — 봇 메시지의 수강생 이름**(서버 PR 에서 바꾼다 · 지금은 본명)
- 수강생 앱 알림(예약 · 취소 · 입금 신청) · 복기 알림 · 판수 부족 알림 · 보류 요약 · 상담 보드 알림 · 수업 기록 알림 → **활동명**(비면 본명)
- 봇 자동완성(`/수업등록` · `/연결승인` 등 수강생 고르기) 라벨 → 「활동명(본명)」 · 이름 찾기에 활동명 · 옛 활동명도 건다
- 신청 카드의 신청자 이름(아직 명부 밖)은 지금처럼 디스코드 이름이다
- 신청 목록(`GET /applications`)은 아직 명부 밖이라 활동명이 없다 — 그대로다.

**트레이너 · 원장 검색 — `GET /students?q=`**(새 쿼리 · 없으면 지금처럼 전체)

- 본명 · 활동명 · 배그 닉 · 별명(`student_aliases`) · 옛 활동명 중 하나라도 들어 있으면 나온다(대소문자 무시 · 부분 일치 · 1~20자).
- 걸린 행마다 `matchedBy` ∈ `displayName` · `activityName` · `pubgName` · `alias` · `pastActivityName` — 앱은 「옛 활동명으로 찾음」처럼 보여 줄 수 있다.
- 범위(담당 + 최근 90일 · 원장 전체)는 지금 목록과 같다.

### 9.26.4 늦은 취소 · 노쇼 면제 기록 — `POST /adjustments` `kind: "exempt"` (판수 계산 변경 B · 오너 OK 10/2)

늦은 취소 −3 · 노쇼 −5 는 그대로다. **예외로 넘길 때만** 판수를 빼지 않고 0판 「면제」 한 줄을 남긴다.

```json
{ "studentId": "…", "kind": "exempt", "exemptOf": "no_show", "exemptReason": "agreed_change",
  "reason": "다음 주 같은 시간으로 옮김", "playedAt": "2026-10-03", "bookingId": "…", "newBookingId": "…" }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `exemptOf` | 필수 | 무엇을 면제하나 — `late_cancel`(늦은 취소) · `no_show`(노쇼) |
| `exemptReason` | 필수 | 사유 칩 — 아래 표 |
| `reason` | 필수 | 2~200자(종전 규칙 그대로) |
| `playedAt` | 선택 | 그 수업 날짜(KST) · 기본 오늘 · `bookingId` 를 주면 그 예약 날짜 · 31일 전까지 · 미래 불가 |
| `bookingId` | 선택 | 그 수업 예약(`GET /slots` 의 `bookings[].id`). **닫힌(취소된) 예약만** — 아래 오류 |
| `newBookingId` | 합의 변경만 필수 | 다시 잡은 예약(같은 모양의 예약 id) |
| `remainingDelta` | 보내지 않음 | 서버가 0 으로 넣는다(보내면 0 일 때만 받는다) |

| `exemptReason` | 칩 | 규칙 |
|---|---|---|
| `agreed_change` | 합의 변경 | 수업일부터 **7일 안** 다시 잡은 예약(`newBookingId`) 필수 · 같은 수강생 · 열림 · 대기 · 끝남 · 그 예약 하나로 면제 한 번 |
| `force_majeure` | 불가항력 | **수강생당 28일에 1번**(수업일 앞뒤 28일 안에 다른 불가항력 면제가 있으면 409 `exempt_limit`) |
| `server_maintenance` | 서버 점검 | 횟수에 안 넣는다 |
| `trainer_reason` | 트레이너 사정 | 수강생 횟수에 안 넣는다 · **트레이너당 28일 3번째부터** 원장 화면 표시(막지 않는다) |
| `fixed_class_swap` | 고정반 대체 | 횟수에 안 넣는다 |

- **바로 반영**(`status: "applied"` · `mode: "direct"`) · 원장 승인 카드 없음 · 판수 · 잔여 그대로(`remainingBefore` = `remainingAfter`).
- 예약이 걸린 면제: 열린 예약(booked · 대기)은 **먼저 칸을 취소**하고 면제를 남긴다(선차감이 풀린다). 노쇼 버튼으로 닫은 예약은 판수가 이미
  빠져서 면제할 수 없다 — 원장이 보상 조정(+)으로 돌린다. 그날 열린 예약이 있는데 `bookingId` 없이 보내면 §9.10 처럼 409 `booking_exists`.
- 잠긴 달 409 `period_locked`(원장만) · 범위 밖 403 `scope_denied` 는 §9.18 그대로.

**응답** (200)

```json
{ "requestId": "…", "status": "applied", "kind": "exempt", "remainingDelta": 0, "playedAt": "2026-10-03",
  "exemptOf": "no_show", "exemptReason": "agreed_change", "remainingBefore": 12, "remainingAfter": 12,
  "revertibleUntil": "2026-10-04T03:10:00Z", "forceMajeureNextOn": null, "trainerReason28d": null, "trainerReasonOver": false }
```

- `forceMajeureNextOn` = 불가항력이면 이 수강생이 다음에 쓸 수 있는 날 · `trainerReason28d` · `trainerReasonOver` = 트레이너 사정일 때만 값.

| 오류 | 뜻 | 문구 제안 |
|---|---|---|
| 400 `invalid_body` | 칩 · 종류 · 사유 길이 · 합의 변경이 아닌데 `newBookingId` | — |
| 409 `exempt_limit` `{ nextOn }` | 불가항력 28일에 이미 1번 | 「약관대로 처리돼요」 + 「{nextOn}부터 다시 쓸 수 있어요」 |
| 400 `new_booking_required` | 합의 변경인데 다시 잡은 예약 없음 | 「다시 잡은 예약을 골라 주세요」 |
| 409 `new_booking_invalid` | 그 수강생 예약이 아니거나 취소됨 | — |
| 409 `new_booking_out_of_window` | 다시 잡은 예약이 수업일부터 7일 밖 | 「7일 안에 다시 잡은 예약만 돼요」 |
| 409 `new_booking_used` | 그 예약으로 이미 면제함 | — |
| 404 `booking_not_found` | 내 칸 · 그 수강생 예약이 아님 | — |
| 409 `booking_open` | 예약이 아직 열려 있음 | 「칸을 먼저 취소해 주세요」 |
| 409 `booking_no_show` | 노쇼로 닫은 예약 | 「노쇼로 닫은 예약은 원장님께 말해 주세요」 |
| 409 `booking_done` | 끝난 예약 | — |

- **되돌리기** `POST /adjustments/:id/revert` — §9.18 그대로(바로 반영 24시간 · 원장 제한 없음). 되돌린 면제는 불가항력 횟수 ·
  합의 변경 예약 사용에서 빠진다.
- **목록** `GET /adjustments` 행마다 `exemptOf` · `exemptReason` · `bookingId` · `newBookingId`(면제가 아니면 `null`).
- 수강생 앱에는 면제 줄이 보이지 않는다(0판 · 판수 내역이 바뀌지 않는다).

### 9.26.5 원장 화면 — 월별 면제 건수

**GET /owner/exemptions?month=2026-10** (원장만 · 없으면 이번 달 KST · 되돌린 면제 제외)

```json
{ "month": "2026-10", "total": 4,
  "byReason": { "agreed_change": 1, "force_majeure": 1, "server_maintenance": 0, "trainer_reason": 2, "fixed_class_swap": 0 },
  "byStudent": [ { "studentId": "…", "displayName": "본명", "activityName": "활동명", "count": 2, "forceMajeure": 1 } ],
  "byTrainer": [ { "trainerKey": "…", "trainerName": "현태", "count": 3, "trainerReason": 2,
                   "trainerReason28d": 3, "trainerReasonOver": true } ] }
```

- `trainerReasonOver` = 최근 28일(오늘 기준) 트레이너 사정 면제가 2번을 넘음 → 원장 화면에 표시.
- `byStudent` · `byTrainer` 는 건수 많은 순.

### 9.26.6 DDL — 정본 `supabase_admin_panel.sql` §62 · §63 (실행 전 · 되돌림 시험 끝)

- §62(A): `students` 칸 셋(`display_name` · `display_name_set_by` · `display_name_changed_at`) + 제약 둘 + 활동명 유일 인덱스 + 이력 표 `student_display_names`.
- §62b(B · 실행 안 함): 기존 행 채우기 — 디스코드 연결 21명은 봇이 ① 서버 닉 → ② 전체 표시 이름 순으로 읽어 규칙 통과분만 채운다(**드라이런으로 건수 먼저 보고 → 오너 OK → 쓰기**) · 미연결 72명은 비워 둔다(「#번호」 · 연결할 때 채워진다). 명부의 `discord_nick` 은 직원이 손으로 적은 값이라 쓰지 않는다.
- §63a(A): `games_adjust_requests` 칸 넷(`exempt_of` · `exempt_reason` · `booking_id` · `new_booking_id`) + 제약 넷 + 인덱스 셋 +
  `record_games_exemption()`(검사 · 28일 횟수 · 넣기를 한 트랜잭션에서).
- §63b(B · 오너 원문 OK 뒤): 기존 제약 셋 교체(`gar_kind_chk` 에 exempt · `gar_delta_chk` · `gar_kind_delta_chk` 에 exempt 0판).
- 되돌림 시험(10/2 · 운영 DB · 전부 롤백 · 남은 변화 0 확인): §62 · §63a · §63b 블록 그대로 + 함수 16경우 + 제약 8경우 — 전부 기대대로.

### 9.26.7 계약 한 줄

**어플**: 수강생 앱의 이름은 전부 서버가 주는 값을 그대로 쓴다(공유 복기 · 반응 · 그림 작성자 키는 이름 그대로 · 값이 활동명) — 내 활동명은
`GET /summary` 의 `activityName` · `activityNameTemp` · `activityNameChangeableAt`, 바꾸기는 `PUT /activity-name`(400 `activity_name_invalid { reason }` · 409 `activity_name_taken` · `activity_name_cooldown { changeableAt }`).

**반장**: 트레이너 화면의 이름은 활동명 키(`activityName` · `studentActivityName` · `authorActivityName`)를 앞에, 본명 키(`displayName` · `studentDisplayName` ·
`authorDisplayName`)를 뒤에 보여 주고(활동명이 null 이면 본명만 · 목록 · 고르기 · 오류 응답 `students[]` 모두 같은 순서), 검색은 `GET /students?q=` 를 쓴다. 면제는 `POST /adjustments` `kind: "exempt"` + `exemptOf` +
`exemptReason` 칩(합의 변경은 `newBookingId` 필수) — 판수는 그대로 · 409 `exempt_limit` 이면 「약관대로 처리돼요」 · 원장 화면은 `GET /owner/exemptions?month=`.

## 9.27 앱이 판수를 직접 계산하지 않게 — 서버가 싣는 값 둘 (2026-10-02 · 검수 보고 · 지휘 주문) · **서버 반영(이 PR)**

> 검수가 수강생 앱에서 판수를 **앱이 직접 계산하는 곳 2곳**을 찾았다. 계산식이 앱과 서버 두 벌이 되면 언젠가 갈라진다.
> 서버가 값을 실어 주고 앱은 그대로 그린다. 키를 **더하기만** 했다 — 지금 키는 그대로라 앱을 고치기 전에도 깨지지 않는다.

### 9.27.1 트레이너별 묶음 막대의 남은 판수 — `GET /summary` `lesson.byTrainer[].currentPack.remaining`

```json
"byTrainer": [ { "trainerId": "…", "trainerName": "트레이너A", "remainingGames": 33,
                 "currentPack": { "games": 43, "used": 10, "remaining": 33 } } ]
```

- `remaining` = `games − used` = 그 트레이너 잔여(`remainingGames` · §41 식)와 **같은 값**이다. 다 써서 넘치면 음수로 온다.
- 앱은 막대 글자(「33판 남았어요」)에 **`currentPack.remaining` 을 그대로** 쓴다. `games − used` 를 앱에서 빼지 않는다.
- `lesson.currentPacks[].remaining`(지금 쓰는 **한 묶음** 안의 남은 판수 · 「33판 묶음 중 1판」)과는 **뜻이 다르다** — 막대는 다 쓴 묶음만 뺀 합 기준이다.
- 묶음이 없으면 `currentPack` 이 `null` 이다(종전과 같다).

### 9.27.2 결제 신청 응답의 판수 — `POST` · `GET /payment-requests` `games` · 🆕 `unitGames`

| 키 | 뜻 |
|---|---|
| `games` | **합계** 판수. 판수 결제면 **늘 숫자**다(10/2 실측 신청 34건 전부 판수 · 빈 값 0건). 판수 없는 결제(강의 · 상담 · 기타 — 앱으로는 못 보낸다 · 옛 봇 신청만)는 `null` |
| 🆕 `unitGames` | **1개(단가)** 판수. `quantity` 와 짝이다(`games = unitGames × quantity`). 판수 없는 결제는 `null` |

- 앱은 「33판 × 3 = 99판」을 **`unitGames` · `quantity` · `games` 그대로** 그린다. `games ÷ quantity` 같은 나눗셈을 하지 않는다.
- 수량 칸이 없던 옛 신청은 서버가 단가의 정수배로 풀어 `quantity` · `unitGames` 를 채운다(종전 `label` 과 같은 규칙).
- 99판 패키지(`lesson99` · §9.5)로 낸 신청은 `label` 「99판 패키지」 · `quantity` 1 · `unitGames` 99 다. 33판 × 3 으로 낸 신청은 「33판 패키지」 · 3 · 33.

### 9.27.3 계약 한 줄

**반장**: 수강생 앱 홈 막대의 남은 판수는 `GET /summary` `lesson.byTrainer[].currentPack.remaining` 을 그대로 쓰고(앱에서 `games − used` 를 빼지 않는다 · 음수면 넘친 것),
입금 신청 화면 · 내역은 `POST` · `GET /payment-requests` 의 `games`(합계) · `unitGames`(1개) · `quantity` 를 그대로 그린다(`games` 가 `null` 이면 판수 없는 결제 — 판수 줄을 그리지 않는다).

## 9.28 직강은 「회」, 레슨은 「판」 — 단위를 섞지 않는다 (2026-10-02 · 오너 원문 · 지휘 주문) · **서버 반영(이 PR)**

> 오너 원문: 「강의 횟수랑 레슨 판수랑 구분좀해줘라 어플이랑 사이트랑 난 판수가아니라 횟수 1회 3시간 진행인데..」
> 레슨은 **판**(게임 수)으로 사고 · 쓰고 · 남는다. 원장 직강(강의)은 **회**(1회 = 3시간 수업)로 사고 · 듣고 · 남는다.
> 두 숫자는 더하거나 같은 칸에 두지 않는다. 회차 숫자는 **서버 값 그대로** 그린다(앱 · 사이트가 계산하지 않는다).

### 9.28.1 수강생 앱 — 직강 회차는 이미 내려간다 · 🆕 `sessionMinutes`

`GET /api/student-portal/summary` → `courses[]`(§7.1 · §9.22.6) — 강의마다 아래 값이 **이미 있다**. 이번에 더한 키는 `sessionMinutes` 하나다.

| 화면 글자 | 키 | 뜻 |
|---|---|---|
| 총 회차 | `unitsTotal` | 결제한 강의 회차(8 · 12 · 24 · 36) |
| 진행 회차 | `completedUnits` | 출석(날짜 있는 회차 + 이관 묶음) + 오너 확인 완료(`ownerConfirmedUnits` · 날짜 없음) |
| 남은 회차 | `remainingUnits` | `unitsTotal − completedUnits` · 넘치면 음수 |
| 1회 길이 | 🆕 `sessionMinutes` | 분. 지금 전부 `180` · 없으면 `null` |

```json
{ "level": "심화반", "unitsTotal": 8, "completedUnits": 3, "remainingUnits": 5, "sessionMinutes": 180,
  "ownerConfirmedUnits": 0, "attendanceKnown": true, "attendance": [ … ], "nextClass": null }
```

- 표시 예: 「심화반 · 8회 중 3회 들었어요 · 5회 남았어요 · 1회 3시간」. **「판」을 쓰지 않는다.**
- 회차는 0.5 단위가 올 수 있다(반 회차 · `2.5`). 소수 그대로 적는다.
- ⚠️ `attendanceKnown === false` 면 진행 · 남은 회차를 그리지 않는다(§7.1 그대로 · 10/2 실측 3개 — 구 체계라 기록이 없다 · 취소 강의 제외).
- 트레이너 앱 `GET /students` `courses[]`(§9.12) · 원장 상세 `courseHistory[]`(§9.22.5)에도 같은 `sessionMinutes` 가 온다(같은 함수).

### 9.28.2 사이트 공개 지표 — 직강 두 칸 (`GET /api/site-metrics`)

`docs/public-metrics.md` §1.1 · §2.1 이 정본이다. 요약:

| 키 | 뜻 |
|---|---|
| `games30` · `students30` | **레슨**(판) — 종전 그대로 |
| 🆕 `directSessions30` | **직강** 최근 30일 진행 회차(회 · 그룹도 1회) |
| 🆕 `directStudents30` | 직강 최근 30일 출석한 수강생 수 |
| 🆕 `byTrainer[].directSessions30` | 트레이너별 직강 회차(원장 말고는 0) |

- 직강 두 칸은 **기록이 믿을 만할 때만 숫자**이고 그 전에는 `null` 이다 — 사이트는 `null` 이면 칸을 감춘다.
- 10/2 현재 `null` 이다: 날짜 있는 직강 기록이 9/28부터라 30일 창이 기록 없는 기간을 덮고, 지난 직강 칸 예약 중 아직 닫히지 않은 것이 있다.

### 9.28.3 계약 한 줄

**반장**: 수강생 앱 직강 카드는 `courses[]` 의 `unitsTotal` · `completedUnits` · `remainingUnits` · 🆕 `sessionMinutes` 를 그대로 「회」로 그린다(「판」 금지 · `attendanceKnown` 이 `false` 면 총 회차만).
**사이트**: 공개 지표의 직강은 `directSessions30` · `directStudents30`(회)이고 레슨 `games30`(판)과 따로 그린다. `null` 이면 칸을 감춘다.

---

## 9.29 반 옮기기 · 길이로 판수 · 수업 기록 고치기 · 취소 · 되살리기 (2026-10-04 · 오너 결정 A · B · C · 지휘 주문) · **서버 반영(이 PR · DDL 없음)**

> 오너 원문(10/4): 「중급 심화반 인원들 편하게 승급 혹은 강등하게 바꿔주고 트레이너들이 판수 어플에서 자유롭게 수업했으면 넣을 수 있도록(실수해도 편하게 바꿀 수 있도록)」
> **원칙 — 장부에 지우개를 쓰지 않는다.** 고칠 때는 「두 줄 긋고 다시 쓰기」다. 옛 기록은 그대로 두고 **무효 표시**만 붙이고,
> 판수는 서버가 **반대 행**으로 맞춘다(§9.18 되돌리기와 같은 방식). 행 삭제는 지금처럼 원장(오너) SQL 뿐이다.
> 판수 · 결제 · 정산 계산식 · 지급률 · 가격은 바꾸지 않는다. 날짜 판정은 KST.

| 오너 결정(10/4) | 내용 |
|---|---|
| A. 반 옮기기 | 남은 회수 그대로 · 돈(결제 기록 · 금액 · 회당 단가)은 건드리지 않음 |
| B. 트레이너 정정 기간 | 그 수업이 속한 달이 **잠기기 전까지** · 횟수 제한 없음 · 잠긴 달은 불가(원장에게 알리기) |
| C. 기록 취소 | 트레이너가 직접 · 실제 삭제 없이 무효 표시 + 이력 + 원장 화면 알림 · 「판수 삭제는 오너 직접」은 **행을 지우는 것**에만 남는다 |

### 9.29.1 반 옮기기 — `PUT /api/trainer-portal/courses/:courseKey/level` (원장만 · 30회/분)

```json
{ "courseLevel": "advanced", "note": "실력 올라서 심화로" }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `courseLevel` | 필수 | `beginner`(초급반) · `intermediate`(중급반) · `advanced`(심화반) |
| `note` | 선택 | 200자까지 · 이력에만 남는다 |

- `:courseKey` = 반 목록(§9.22.1) 명단의 `courses[].courseKey` · 넣기 409 의 `courses[].courseKey` 와 같은 불투명 id.
- 대상 = **진행 중(active · paused) 강의** 중 반이 초급 · 중급 · 심화인 것. 그 밖(끝난 강의 · 개인강의 · 기타)은 409 `course_not_movable`.
- 같은 반을 보내면 아무것도 안 바꾸고 200 `changed: false`(두 번 눌러도 안전).
- **바뀌는 것은 그 강의의 반 하나뿐이다.** 남은 회수(`unitsTotal` · 출석 · 원장 확인 회차)와 결제 행 · 금액 · 회당 단가는 그대로다(결정 A).
  수강생 레벨(§9.16)은 반을 따라 자동으로 바뀌고, 반 목록 · 예약할 수 있는 반 칸(등급 규칙)도 새 반 기준이 된다.
- 이미 잡힌 반 칸 예약은 그대로 둔다 — 새 반 칸으로 바꾸려면 원장이 예약을 옮긴다(§9.19).
- 동시에 두 화면이 옮기면 뒤 요청은 409 `level_changed`(다시 불러서 고른다).
- **되돌리기 = 같은 길로 원래 반을 다시 보낸다.** 이력이 한 줄 더 쌓인다.
- 이력 = `admin_audit`(`course.level_move` · 누가 · 언제 · 어디서 → 어디로 · 메모).

**응답** (200)

```json
{ "courseKey": "…", "changed": true, "courseLevel": "advanced", "level": "심화반", "fromCourseLevel": "intermediate",
  "unitsLeft": 7, "unitsTotal": 12,
  "moves": [ { "fromCourseLevel": "intermediate", "toCourseLevel": "advanced", "at": "2026-10-04T05:10:00Z", "by": "원장", "note": "…" } ] }
```

- `unitsLeft` · `unitsTotal` = 옮긴 뒤 그 강의의 남은 · 총 회차(옮기기 전과 같다 — 화면에서 「남은 회수 그대로」 확인용).
- `moves` = 그 강의의 반 이동 이력(최신순 · 최대 20).

**GET /api/trainer-portal/courses/:courseKey/level-moves** (원장만) → `{ "courseKey": "…", "courseLevel": "advanced", "moves": [ … ] }` — 같은 이력.

- 그 반에 **같은 날 시작한 다른 강의**가 이미 있으면 409 `course_duplicate`(같은 수강생 · 같은 반 · 같은 시작일 중복 막기 · 10/4 실측 0쌍).

오류: 400 `invalid_body` · 403 `owner_only` · 404 `not_found` · 409 `course_not_movable` · `level_changed` · `course_duplicate`

### 9.29.2 예약 없는 기록 — 길이로 판수 (§9.9 `POST /lessons` 더하기)

`durationMin` 이 더해진다. **트레이너는 수강생 · 날짜 · 길이를 고르고, 판수는 서버가 계산한다.**

```json
{ "kind": "personal", "studentIds": ["…"], "playedAt": "2026-10-04", "durationMin": 90 }
```

| `kind` | 판수 | 보내는 값 |
|---|---|---|
| `personal`(개인 1:1) | 길이로 서버가 계산 — 1시간 5판 · 1시간 30분 8판 · 2시간 10판 · 2시간 30분 13판 · 3시간 15판(`lesson-lengths.cjs` 정본 · 계산식 그대로) | `durationMin` ∈ 60 · 90 · 120 · 150 · 180 |
| `group`(그룹 · 관전형) | 진행한 판 수 = 판수(1판 = 1판) | `games` 1~50(종전 그대로) · `durationMin` 은 보내지 않는다(400) |

- `personal` 은 `durationMin` 또는 `games` 중 하나면 된다(종전 앱 호환). 둘 다 보내면 계산한 판수와 같을 때만 받는다(다르면 400 `invalid_body`).
- 응답 `recorded[]` 에 `durationMin`(보낸 값 · 없으면 `null`)이 더해진다.
- 날짜 창(오늘 ~ 7일 전) · 같은 날 중복 확인 · 잠긴 달 거절 · 범위는 §9.9 그대로다.
- **같은 날 · 같은 시각 중복**: 수업 기록은 날짜만 저장한다(시각 칸 없음). 그래서 확인은 **같은 날** 단위로 묻는다 — 같은 시각보다 넓게.
  확인 값 = 409 `already_recorded_today` → 「오늘 이미 기록된 수업이 있어요 · 한 번 더 기록할까요」 → 확인하면 `sameDayOk: true`(§9.9 그대로).
  취소한 기록은 이 판정에서 빠진다(잘못 넣고 취소한 뒤 다시 넣을 때 묻지 않는다).

### 9.29.3 내 수업 기록 목록 — 상태가 더해진다 (§9.9 `GET /students/:id/lessons`)

```json
{ "lessons": [ { "sessionId": "…", "playedAt": "2026-10-04", "games": 8, "source": "app",
                 "voided": false, "voidedAt": null, "editable": true, "lockedPeriod": null } ] }
```

| 키 | 뜻 |
|---|---|
| `voided` | `true` = 취소(무효 표시)된 기록. `games` 는 원래 판수 그대로 보여 준다(앱은 두 줄 긋기) |
| `voidedAt` | 취소한 시각(ISO) · 아니면 `null` |
| `editable` | 지금 이 기록을 고치기 · 취소 · 되살리기 할 수 있는가 — 내 기록(원장은 전부) · 안 잠긴 달 · 수업 기록(조정 행 아님) |
| `lockedPeriod` | 잠긴 달이면 `"2026-09"` · 아니면 `null` — `editable: false` 의 이유 표시용 |

- 취소 · 되살리기로 서버가 넣는 **반대 행은 목록에 안 나온다**(장부 안쪽 일이다). 판수 조정(`source: "adjustment"`)은 `editable: false`(조정은 §9.18 되돌리기로).
- 원장(오너) 계정은 **명부의 모든 수강생**(수강생 상세 §9.15 와 같은 범위 · 없는 수강생 404)을 열 수 있고, 그 수강생의 **모든 트레이너** 기록을 본다.
  여러 트레이너 기록이 섞이므로 원장 응답에만 줄마다 `trainer: { trainerKey, trainerName }` 이 붙는다(판수 조정 목록 §9.18 과 같은 모양).
  트레이너는 종전처럼 내 범위(담당 ∪ 90일) · 내 기록만이고 `trainer` 키는 없다.

### 9.29.4 고치기 — `POST /api/trainer-portal/lessons/:sessionId/correct` (결정 B · 20회/분)

```json
{ "playedAt": "2026-10-03", "durationMin": 120, "reason": "날짜를 잘못 골랐어요" }
```

| 필드 | 필수 | 뜻 |
|---|---|---|
| `playedAt` | 선택 | 바른 날짜(KST) · 미래 불가 · 잠긴 달 불가 |
| `durationMin` | 선택 | 개인 — 바른 길이(판수는 서버 계산) |
| `games` | 선택 | 바른 판수 1~50 — 그룹은 이것으로 · 개인은 `durationMin` 대신 써도 된다 |
| `reason` | 선택 | 2~200자 · 이력에 남는다 |

- 셋(`playedAt` · `durationMin` · `games`) 중 하나는 있어야 하고, 옛 기록과 **달라야** 한다(같으면 400 `invalid_body`).
- 처리 = **옛 기록에 무효 표시**(취소와 같은 반대 행) + **새 기록 한 줄**(새 `sessionId`). 판수는 서버가 다시 맞춘다 — 옛 판수만큼 돌려받고 새 판수만큼 빠진다.
  새 기록은 「수업 기록하기」와 같은 함수로 들어간다(등록 귀속 · 부족 점검). 같은 날 중복은 묻지 않는다(같은 수업을 고치는 것이다).
- 수강생 · 트레이너는 못 바꾼다 — 사람이 틀렸으면 **취소 + 새로 기록**.
- **누가**: 그 수업의 담당 트레이너(기록의 `trainer_id`)만 · 원장은 모든 기록. 남의 기록은 403 `scope_denied`.
- **언제까지(결정 B)**: 옛 날짜의 달 · 새 날짜의 달이 **둘 다 안 잠겼을 때**까지 · 횟수 제한 없음(고친 기록을 또 고쳐도 된다).
  잠긴 달이면 409 `period_locked` `{ "period": "2026-09" }` — 앱 문구 「정산이 끝난 달이라 여기서는 못 고쳐요. 원장에게 알려 주세요」.
  원장 계정도 이 길로는 잠긴 달을 못 고친다(잠긴 달은 정산이 끝난 장부다 — 원장 SQL · §9.18 조정으로).
- 이미 취소된 기록 409 `already_voided`(되살린 뒤 고치거나 새로 기록) · 판수 조정 행 409 `not_editable`.
- ⚠️ 옛 기록에 붙은 **수강생 복기 · 수업 일기는 새 기록으로 옮기지 않는다**(이 PR 범위 밖 · 복기 다시 잇기는 이력이 남는 따로 된 길이 있다).
  그래서 고친 수업에는 수강생 앱에 「복기 써 주세요」가 다시 뜰 수 있다. 실측(10/4): 일기 0건 · 수업에 붙은 복기 23건 전부 잠긴 달(07~09월)이라
  지금 고칠 수 있는 기록에 붙은 것은 0건이다. 옮길지는 오너 결정 뒤 따로 한다.

**응답** (200)

```json
{ "voided": { "sessionId": "…(옛)", "playedAt": "2026-10-04", "games": 8 },
  "recorded": { "sessionId": "…(새)", "playedAt": "2026-10-03", "games": 10, "durationMin": 120,
                "remainingAfter": 4, "remainingWasShort": false } }
```

### 9.29.5 취소 — `POST /api/trainer-portal/lessons/:sessionId/cancel` (결정 C · 20회/분)

```json
{ "reason": "다른 수강생 기록을 잘못 넣었어요" }
```

- `reason` **필수** 2~200자(없으면 400 `reason_required`).
- **실제 삭제는 없다.** 옛 기록은 그대로 남고 무효 표시가 붙는다. 판수는 서버가 반대 행으로 돌려준다
  (같은 날짜 · 같은 트레이너 · 같은 등록 — 그 트레이너 정산에서도 같은 판수만큼 빠진다).
- 누가 · 언제까지 · 잠긴 달 · 조정 행 409 는 고치기(§9.29.4)와 같다. 이미 취소됨 409 `already_voided`.
- 원장 화면에 알림 한 줄(§9.29.7).

**응답** (200) `{ "sessionId": "…", "voided": true, "voidedAt": "2026-10-04T05:20:00Z", "games": 5, "remainingAfter": 12 }`

### 9.29.6 되살리기 — `POST /api/trainer-portal/lessons/:sessionId/restore` (20회/분)

- body `{ "reason": "…" }` 선택(2~200자).
- 고쳐서 새 줄로 바뀐 옛 줄은 409 `replaced`(§9.91.5 ⑥-1). 그룹 줄은 되살린 뒤 `sessionId` 가 새 값일 수 있다.
- 취소된 기록만(아니면 409 `not_voided`). 누가 · 언제까지는 취소와 같다.
- 판수는 다시 빠진다(반대 행이 하나 더 들어간다). 같은 날 다른 기록이 있어도 묻지 않는다(원래 있던 수업이다).
- 취소 · 되살리기는 몇 번이든 번갈아 할 수 있다(그때마다 이력 한 줄).

**응답** (200) `{ "sessionId": "…", "voided": false, "games": 5, "remainingAfter": 7, "remainingWasShort": false }`

### 9.29.7 원장 화면 알림 — `GET /owner/dashboard` → `recordChanges[]` 추가 키

최근 14일 · 최신순 · 최대 20줄. 트레이너가 고치기 · 취소 · 되살리기를 하면 한 줄씩 쌓인다(원장 본인이 한 것도 같이 보인다).

```json
"recordChanges": [ { "at": "2026-10-04T05:20:00Z", "action": "cancel",
  "trainer": { "trainerKey": "…", "trainerName": "트레이너A" }, "student": { "id": "…", "displayName": "에임장인" },
  "playedAt": "2026-10-04", "gamesBefore": 5, "gamesAfter": 0, "reason": "다른 수강생 기록을 잘못 넣었어요" } ]
```

- `action` ∈ `cancel`(취소) · `restore`(되살리기) · `correct`(고치기 — `gamesBefore` → `gamesAfter` · 날짜가 바뀌면 `playedAt` 은 새 날짜 · `playedAtBefore` 에 옛 날짜).
- 원장 할 일은 없다 — 보기만 하면 된다(이상하면 그 트레이너에게 묻는다).

### 9.29.8 판수 · 정산은 어떻게 맞나 (서버 메모)

- **취소** = 옛 행은 그대로 + 반대 행 하나(같은 수강생 · 트레이너 · 날짜 · 등록 · 판수 −N · `created_by` = `void:<옛 id>`).
  **되살리기** = 반대의 반대(+N · `void:<옛 id>:rev`). **고치기** = 취소 + 새 기록.
- 잔여(§41) · 등록 귀속 · 정산 엔진(진행 트레이너 귀속 · 음수 행 차감)은 **행 합**으로 계산하므로 계산식을 안 바꿔도 맞는다.
  지급은 반대 행이 같은 트레이너 · 같은 판당 단가로 빠진다. 고칠 수 있는 기록은 안 잠긴 달(지금은 10월~)뿐이고, 그 기간은 70% 단일 요율
  (`admin-panel.js` `RATE_FLAT_FROM` 2026-09-01~)이라 더하고 뺀 지급이 정확히 0이 된다. ⚠️ 구간 요율(기본 + 재결제 +5%p)이 다시 생기면
  음수 행은 기본 요율로 빠지므로(엔진 종전 규칙) 재결제 구간 기록을 취소할 때 +5%p 만큼 차이가 남는다 — 그때 결제 트랙과 다시 본다.
- 수업 수 · 마지막 수업일 · 이번 주 수업 · 공개 지표 · 판수 내역 · 수강생 앱 수업 목록은 **취소된 기록과 반대 행을 수업에서 뺀다**
  (한 벌 판정 `ops-status.cjs` `lessonRowsOf` · `voidState` — 화면마다 따로 세지 않는다).
  판수 내역(§7.4 · §9.15)에는 취소된 기록이 `voided: true` · 0판 줄로 남는다(등록 취소 줄과 같은 모양 — 두 줄 긋기).
- 이력 = `admin_audit` — `session.cancel` · `session.restore` · `session.correct` · `course.level_move`(누가 · 언제 · 사유 · 전 → 후).
- 같은 기록을 두 번 눌러도 한 번만 들어가게 서버가 같은 기록 요청을 줄 세운다(한 서버 안 · 배포가 겹치는 몇 초는 예외 — 이력으로 찾을 수 있다).

### 9.29.9 계약 한 줄 (반장)

- **원장 반 옮기기**: 반 목록 명단의 `courseKey` 로 `PUT /courses/:courseKey/level { courseLevel }` → `changed` · `unitsLeft`(그대로) · `moves`.
- **수업 기록하기**: 개인은 길이 버튼(1시간 · 1시간 30분 · 2시간 · 2시간 30분 · 3시간) → `durationMin` 만 보낸다(판수는 서버). 그룹은 판 수 `games`.
- **내 기록 목록**: `voided` 면 두 줄 긋기 · `editable` 이면 [고치기] [취소] (취소된 줄은 [되살리기]) · `lockedPeriod` 면 「정산 끝난 달 · 원장에게」.
- **원장 홈**: `recordChanges[]` 를 「최근 기록 변경」 한 줄씩.

## 9.30 공지 · 전달문 — 초안함 → 미리보기 → 보내기 · 앱 알림함 + 봇 DM (2026-10-04 · 오너 결정 · 지휘 주문 + 덧붙임) · **서버 반영(이 PR) · DDL §65 실행 뒤 켜짐**

> 오너 원문(10/4): 「초급 중급 심화로 트레이너든 이무리든 다 나누고나서 초급반한테 공지 중급반한테 공지 심화반한테 공지할 수 있게 해주고
> 공지하면 어플에도 알람가지만 봇 통해서도 다들 개인디엠으로 알람가게 … 시간공지나 특별공지나 전체공지면 다 알람가게」 ·
> 「각자 수강생들에게 전체공지나 개별공지는 가능 모든 이무리직강포함 수강생 전체공지는 오너만」 ·
> 덧붙임 「(트레이너)한테 봇으로 전달문보내자 내가보내는게 네가 앱통해 우리전달문을 보내는시스템 만들어봐」.
> 학원 게시판이 아니라 **받는 사람이 정해진 글**이다 — 앱 알림함과 봇 DM 으로 같이 간다.
> 지휘가 원장 화면에서 초안을 써 두고 보내기는 오너 한마디 뒤에 — **쓰기와 보내기를 나눈다.**

| 오너 결정(10/4) | 서버 |
|---|---|
| 트레이너 = 내 수강생에게 전체 · 개별 공지를 바로(오너 확인 없이) | `audience.type` = `my_students` · `students`(내 범위 안만) · `slot`(내 칸 예약자) |
| 원장만 = 반별(초급 · 중급 · 심화) · 수강생 전체(직강 포함) | `class` · `all` — 트레이너는 403 `owner_only` |
| 종류 = 시간 공지 · 특별 공지 · 전체 공지 · 셋 다 앱 알림 + 봇 DM | `kind` = `time` · `special` · `general` |
| (덧붙임) 원장만 = 트레이너에게 전달문 · 직원 명부에서 한 명 이상 · 앱 알림 + 봇 DM | `trainers` + `kind` = `message`(「전달문」 · 트레이너에게는 전달문만) |
| (덧붙임) 초안함 — 저장 · 목록에서 다시 열어 고치기 · 보내기는 미리보기 뒤 따로 · 수강생 공지도 같은 초안함 | **모든 글이 초안으로 시작한다**(9.30.2) · 보내기 = 그 초안의 미리보기 토큰(9.30.3) |
| (덧붙임) 긴 글 = 디스코드 한 메시지를 넘으면 나눠 보내되 순서 · 코드 블록 · 줄바꿈 그대로 | `dmParts[]`(9.30.8) |
| (덧붙임) 트레이너가 앱에서 「확인했어요」 + 한 줄 답 · 원장 화면에서 보임 | `GET /inbox` · `POST /inbox/:id/ack`(9.30.6) · 원장 상세 `recipients[].reply` |
| (덧붙임) 누가 초안을 썼고 누가 보내기를 눌렀는지 따로 | `draftedBy` · `sentBy`(+ `updatedBy` 마지막으로 고친 사람) |

**0단계 실측(10/4 · 읽기만)**
- 봇 DM 길 = `server.js` `discordDM()` — 성공 · 실패만 돌려주고 「DM 막힘」 · 「없는 사용자」를 가르지 못한다 → 공지용으로 사유를 돌려주는 발송 함수를 따로 둔다(`discordDMDetail` · 디스코드 오류 50007 = DM 막힘).
- 앱 알림 표 = **없다**(OS 푸시 설비도 없다). 이 절의 「앱 알림」 = **앱 안 알림함 + 안 읽은 수**다. 휴대폰 푸시는 별도 일이다.
- 수강생 ↔ 반 = 진행 중(active · paused) 강의의 `courses.level` · 수강생 ↔ 트레이너 = 범위(`scopedStudents` = 담당 ∪ 최근 90일 수업 · §9.12).
- 앱 로그인도 `students.discord_id` 로 한다 → **앱 알림함 · DM 둘 다 디스코드 연결이 있어야 닿는다.** 진행 중 수강생 73명 중 연결 22명(10/4).
  연결 없는 사람에게도 받는 사람 줄은 남겨 둔다 — 나중에 연결하면 앱 알림함에서 바로 보인다.
- 직원 명부(10/4) = 일하는 직원 4명(원장 1 · 트레이너 2 · 직원 1) 중 디스코드 연결 3명. 연결 없는 직원은 DM 도 트레이너 앱도 닿지 않는다(앱 로그인 = 디스코드).
- 트레이너 앱 주소는 이 저장소에 없다 → 트레이너 DM 은 **링크 줄 없이** 나간다. 주소를 주면 `server.js` `TRAINER_APP_URL` 한 줄(`{주소}/inbox/{id}`).

### 9.30.1 받는 사람(`audience`)

| `type` | 누가 보낼 수 있나 | 받는 사람 |
|---|---|---|
| `all` | 원장만 | 진행 중(active · paused) 수강생 전원(직강 포함 · 테스트 계정 뺌) |
| `class` + `classLevel`(`beginner` · `intermediate` · `advanced`) | 원장만 | 그 반 진행 중(active · paused) 강의가 있는 수강생(테스트 계정 뺌) |
| `my_students` | 트레이너 · 원장 | 쓴 사람의 범위(담당 ∪ 최근 90일 수업 · §9.12) 중 진행 중(테스트 계정 뺌) |
| `students` + `studentIds[]`(1~50 · 수강생 목록 `id`) | 트레이너(내 범위 안만) · 원장(누구나) | 고른 사람(진행 중 · 테스트 계정도 고를 수 있다) |
| `slot` + `slotId`(칸 목록 `id`) | 그 칸 트레이너 · 원장 | 그 칸 예약자(「예약됨」) — 시간 공지용 |
| `trainers` + `trainerKeys[]`(1~50 · `GET /notices/staff` 의 `trainerKey`) | **원장만** | 고른 직원(일하는 사람만 · 원장 자신도 고를 수 있다 = 첫 발송 시험) · `kind` 는 `message` 만 |

- 고른 사람 중 하나라도 내 범위 밖이면 403 `scope_denied` — **아무에게도 안 보낸다.** 받는 사람이 0명이면 미리보기 · 보내기에서 409 `no_recipients`.
- 고른 사람이 그 사이 종료 · 합침 · 퇴사로 빠졌으면 409 `recipients_changed` → 초안을 고친다.
- 종료 · 신청자(prospect) · 합친 행은 들어가지 않는다. 테스트 계정은 `students` 로 고를 때만 들어간다(오너 첫 발송 시험용).
- `kind` 와 `type` 짝: `message`(전달문) ↔ `trainers` 만. 짝이 안 맞으면 400 `invalid_body`.
- **시간 공지**: 예약 시간 자체를 바꾸는 일은 이 절 밖이다 — 미리보기 응답 `slotNote` = 「예약 시간은 슬롯에서 따로 바꿔 주세요」(시간 공지 · 칸 예약자일 때 · 아니면 `null`).

```json
GET /api/trainer-portal/notices/staff        (원장만 · 트레이너는 403 owner_only)
→ { "staff": [ { "trainerKey": "…", "displayName": "…", "role": "trainer", "dm": "ready" } ] }
```
`role` = `owner` · `trainer` · `staff` · 순서 = 원장 → 트레이너 → 그 밖, 이름순. `dm` = `ready`(디스코드 연결 있음) · `no_discord`.

### 9.30.2 초안함 — 쓰기 · 다시 열어 고치기 · 버리기 (**저장만으로는 아무에게도 안 나간다**)

```json
POST /api/trainer-portal/notices/drafts
{ "kind": "message", "title": "10월 운영 전달", "body": "…", "audience": { "type": "trainers", "trainerKeys": ["…"] }, "requestKey": "c1f0…" }
→ { "notice": { …9.30.5 한 줄 + 상세… }, "created": true }

GET  /api/trainer-portal/notices/drafts          → { "drafts": [ { …9.30.5 한 줄(status "draft" · counts null)… } ] }
GET  /api/trainer-portal/notices/:id             → { "notice": { …, "body": "…", "audience": { …, "slotId": null, "picked": [ { "id": "…", "displayName": "…" } ] } }, "recipients": [] }
PUT  /api/trainer-portal/notices/:id             { "kind", "title", "body", "audience" }   → { "notice": { … } }
POST /api/trainer-portal/notices/:id/discard     → { "notice": { …, "discardedAt": "…" } }
```

| 필드 | 뜻 |
|---|---|
| `kind` | `time`(시간 공지) · `special`(특별 공지) · `general`(전체 공지) · `message`(전달문 · 트레이너에게만) |
| `title` · `body` | 1~60자 · 1~4,000자(앞뒤 공백은 지운다 · 디스코드 한 메시지를 넘으면 9.30.8 로 나눠 보낸다) |
| `requestKey` | 앱이 만드는 1~64자(영문 · 숫자 · `-` · `_`) — 쓰기 화면 하나에 하나. 같은 키 두 번 = 처음 초안(`created: false`) |
| `audience.picked[]` | 상세에서만 · `students` · `trainers` 의 고른 사람(초안을 다시 열 때 그대로 채운다 · `id` 를 `studentIds` · `trainerKeys` 로 다시 보낸다) |
| `audience.slotId` | 상세에서만 · `slot` 의 칸 `id` |

- **저장할 때도 권한 · 범위를 본다** — 트레이너가 반별 · 수강생 전체 · 전달문 · 남의 수강생 · 남의 칸으로 저장하면 403(아무것도 안 씀). 받는 사람이 지금 0명이어도 저장은 된다.
- 초안함 = **내 초안만**(최근 고친 순 · 버린 것 빼고 · 50개). 남의 초안은 원장에게도 없는 것(404).
- 고치기 · 미리보기 · 버리기는 초안에만 — 보낸 글 · 버린 초안은 409 `not_draft`. 버리기는 지우지 않고 표시만 · 두 번 눌러도 처음 시각.
- **앱 밖에서 넣은 초안**(지휘 · 세션이 SQL 로 넣는 초안 · §65 아래 예시): 원장 초안함에 보이고 `draftedBy` = 넣을 때 적은 이름(예: 「지휘」).
  보내기는 원장이 앱에서 미리보기 뒤에만 — 저장된 모양이 판정에 안 맞으면 미리보기 · 보내기가 409 `draft_invalid`.
  지휘가 원장 계정으로 앱에서 직접 쓰면 서버는 원장이 쓴 것으로 남긴다(계정으로만 사람을 가른다).

### 9.30.3 미리보기 → 보내기 (DM 은 되돌릴 수 없어서 두 단계)

```json
POST /api/trainer-portal/notices/:id/preview
→ { "previewToken": "…", "expiresAt": "2026-10-04T07:10:00Z", "recipientCount": 3,
    "recipients": [ { "id": "…", "displayName": "…", "pubgName": "…", "dm": "ready" } ],
    "dmReadyCount": 2, "dmUnavailableCount": 1, "dmParts": [ "…봇 DM 이 이렇게 간다(조각 순서대로)…" ],
    "slotNote": "예약 시간은 슬롯에서 따로 바꿔 주세요" }

POST /api/trainer-portal/notices/:id/send   { "previewToken": "…" }
→ { "notice": { …9.30.5 한 줄(status "sent")… }, "created": true }
```

| 필드 | 뜻 |
|---|---|
| `recipients[].dm` | `ready`(DM 갈 수 있음) · `no_discord`(디스코드 연결 없음 — 앱 알림함엔 남는다 · 연결하면 보인다). 전달문이면 `id` 는 `trainerKey` 와 같은 값 · `pubgName` 은 `null` |
| `dmParts[]` | 실제로 나갈 DM — 한 사람에게 이 순서대로 · 보통 1개 |
| `previewToken` | 그 초안의 **지금 내용 · 지금 받는 사람**과 묶인 서명 · 10분 |

- **미리보기 없이는 못 보낸다**: 토큰이 없으면 400 `invalid_body` · 10분 지나면 409 `preview_expired` ·
  미리보기 뒤 초안을 고쳤거나 받는 사람이 달라졌으면(누가 예약을 취소했다 등) 409 `preview_stale` → 다시 미리보기.
- **두 번 나가지 않는다**: 보내기는 「초안 → 보냄」 한 번만 된다 — 같은 초안을 두 번(동시에 둘 포함) 눌러도 처음 결과(`created: false`) · DM 한 벌.
- 받는 사람 줄을 적다가 실패하면 초안으로 되돌아간다(503 · DM 0) — 다시 누르면 그때 나간다.
- 보내기는 응답을 먼저 돌려주고 **서버가 뒤에서 한 사람씩(1.2초 간격) DM** 을 보낸다 — 결과는 `GET /notices/:id`.
  실패해도 **자동으로 다시 보내지 않는다** — 「못 보낸 사람」으로 남고, 보낸 사람이 「다시 보내기」(9.30.5)를 고를 수 있다.
- 오류: 403 `owner_only` · `scope_denied` / 404 `not_found` / 409 `not_draft` · `draft_invalid` · `no_recipients` · `recipients_changed` · `preview_stale` · `preview_expired`.

### 9.30.4 받는 사람 상태

| `dmStatus` | 뜻 |
|---|---|
| `pending` | 보내는 중 |
| `sent` | DM 감(나눈 글이면 조각 전부) |
| `dm_blocked` | 그 사람이 DM 을 막아 둠 — 앱 알림함엔 남는다 |
| `no_discord` | 디스코드 연결 없음 — 앱 알림함엔 남는다(연결하면 보인다) |
| `failed` | 그 밖 실패 — `dmReason` = `bot_offline` · `unknown_user` · `partial`(나눈 글의 앞 조각만 감) · `withdrawn`(보내는 도중에 내림) · `interrupted`(10분 넘게 `pending` = 서버가 끊김) · `error` |

`readAt` = 「확인했어요」를 누른 시각(안 눌렀으면 `null`) · `reply` · `repliedAt` = 트레이너의 한 줄 답(수강생 줄은 늘 `null`).

### 9.30.5 보낸 글 — 이력 · 상세 · 다시 보내기 · 내림 (보낸 사람 · 원장)

```json
GET /api/trainer-portal/notices?limit=50
→ { "notices": [ { "id": "…", "status": "sent", "kind": "time", "title": "…",
                   "audience": { "type": "slot", "classLevel": null, "label": "10/4 19:00 칸 예약자" },
                   "draftedBy": "트레이너A", "sentBy": "트레이너A", "createdAt": "…", "updatedAt": "…", "sentAt": "…",
                   "withdrawnAt": null, "discardedAt": null,
                   "counts": { "total": 3, "read": 1, "replied": 0, "sent": 2, "pending": 0, "dmBlocked": 0, "noLink": 1, "failed": 0 } } ] }
GET /api/trainer-portal/notices/:id
→ { "notice": { …위 한 줄…, "body": "…", "updatedBy": "트레이너A", "withdrawReason": null, "remindCount": 0, "lastRemindedAt": null,
                "audience": { …, "slotId": "…", "picked": [] } },
    "recipients": [ { "id": "…", "displayName": "…", "pubgName": "…", "dmStatus": "sent", "dmReason": null, "dmAt": "…",
                      "readAt": null, "reply": null, "repliedAt": null } ] }
POST /api/trainer-portal/notices/:id/remind   { "requestKey": "…" }  → { "reminded": 2, "skipped": 1, "repeated": false }
POST /api/trainer-portal/notices/:id/withdraw { "reason": "날짜를 잘못 적었어요" } → { "notice": { …, "withdrawnAt": "…" } }
```

- `audience.label` = 「수강생 전체」 · 「초급반 전체」 · 「내 수강생 전체」(남이 쓴 글이면 「{이름} 수강생 전체」) · 「{첫 사람} 외 N명」 · 「10/4 19:00 칸 예약자」.
- **쓴 사람 · 보낸 사람**: `draftedBy` = 초안을 처음 쓴 사람(앱 밖 초안이면 적어 둔 이름) · `sentBy` = 보내기를 누른 사람 · 상세 `updatedBy` = 마지막으로 고친 사람.
- 이력 = 트레이너는 **내가 보낸 글**만 · 원장은 전부(최신순). 남이 보낸 글 상세 · 다시 보내기 · 내림은 트레이너에게 404.
- **다시 보내기** = **안 읽은 사람 중 DM 이 갈 수 있는 사람에게만**(`no_discord` · `dm_blocked` 는 건너뛴다 · `skipped`) · 짧은 틀(9.30.8)로 한 번.
  같은 `requestKey` 두 번 = 한 번 · 한 글에 10분에 한 번(409 `remind_too_soon`) · 내린 글은 409 `withdrawn` · 초안은 409 `not_sent`.
- **내림** = 앱 알림함 · 트레이너 받은 함에서 빠진다 · 이력에는 `withdrawnAt` 과 함께 그대로 남는다(지우지 않는다) · 사유는 선택(200자) ·
  **이미 간 DM 은 되돌릴 수 없다**(앱 문구에 같이 적는다) · 보내는 도중에 내리면 남은 사람에게는 안 간다(`withdrawn`). 두 번 내려도 처음 시각.

### 9.30.6 트레이너 앱 — 받은 전달문 · 「확인했어요」 · 한 줄 답

```json
GET  /api/trainer-portal/inbox
→ { "items": [ { "id": "…", "kind": "message", "title": "…", "body": "…", "fromName": "…", "sentAt": "…",
                 "read": false, "readAt": null, "reply": null, "repliedAt": null } ], "unreadCount": 1 }
POST /api/trainer-portal/inbox/:id/ack   { "reply": "확인했어요 오늘부터 앱으로 받을게요" }
→ { "id": "…", "read": true, "readAt": "…", "reply": "확인했어요 오늘부터 앱으로 받을게요", "repliedAt": "…" }
```

- 내게 온 전달문만 · 최신순 50개 · 내린 글은 빠진다. 받는 사람이 아니면 404(원장 자신도 받는 사람으로 고르지 않았으면 404).
- 「확인했어요」 시각은 **처음 그대로**. `reply` 는 선택 — 줄바꿈 없이 1~200자 · 다시 쓰면 새 답(`repliedAt` 도 새로) · 빈 답 · 생략 = 확인만(있던 답은 그대로) · 그 밖 400 `invalid_body`.
- 원장 화면 = `GET /notices/:id` 의 `recipients[].readAt` · `reply` · `repliedAt` · `counts.read` · `counts.replied`.

### 9.30.7 수강생 앱

```json
GET  /api/student-portal/notices
→ { "items": [ { "id": "…", "kind": "special", "title": "…", "body": "…", "fromName": "트레이너A",
                 "sentAt": "…", "read": false, "readAt": null } ], "unreadCount": 1 }
POST /api/student-portal/notices/:id/read  → { "id": "…", "read": true, "readAt": "…" }
```

- 내게 온 공지만 · 최신순 50개 · 내린 공지는 빠진다 · `fromName` = 보낸 사람. 「확인했어요」는 두 번 눌러도 처음 시각 그대로.
- 남에게 간 공지 · 없는 공지 · 내린 공지에 「확인했어요」는 404.

### 9.30.8 봇 DM 문안 틀 — **오너 확인 대기**(사람에게 나가는 글)

수강생(~요체):

```
📢 {종류} | {제목}

{본문 — 줄바꿈 · 코드 블록 그대로}

{보낸 사람} {트레이너가 | 원장이} 보냈어요
앱에서 보고 「확인했어요」를 눌러 주세요
{앱 링크 = https://app.mriacademy.gg/notices/{공지 id}}
```

트레이너 전달문(운영진 DM 이라 반말 · 기존 운영진 DM 과 같은 말투):

```
📢 전달문 | {제목}

{본문 — 줄바꿈 · 코드 블록 그대로}

{보낸 사람} 원장이 보냈어
트레이너 앱에서 「확인했어요」를 누르고 한 줄 답도 남길 수 있어
{트레이너 앱 링크 = {주소}/inbox/{id} — 주소를 받기 전까지 이 줄 없음}
```

**긴 글**(디스코드 한 메시지 2,000자 · 서버는 1,900자로 끊는다): 한 사람에게 순서대로 여러 개 —
첫 조각 첫 줄 `📢 {종류} | {제목} (1/3)` · 다음 조각 첫 줄 `(2/3)` · 「보낸 사람」 줄과 링크는 마지막 조각에만.
줄 단위로 나누고, 코드 블록 안에서 나뉘면 그 조각 끝에서 블록을 닫고 다음 조각 첫 줄에서 같은 언어 표시로 다시 연다.
한 줄이 조각보다 길면 그 줄만 띄어쓰기 자리에서 자른다(이모지를 반으로 자르지 않는다). 앞 조각만 가고 끊기면 `failed` · `partial`.

다시 보내기(9.30.5 · 한 메시지):

```
🔔 아직 확인 전인 공지예요 | {제목}          ← 트레이너: 🔔 아직 확인 전이야 | {제목}

{본문 앞 300자}

앱에서 보고 「확인했어요」를 눌러 주세요     ← 트레이너: 전달문 안내 줄
{앱 링크}
```

- 종류 = 「시간 공지」 · 「특별 공지」 · 「전체 공지」 · 「전달문」. 이모지는 첫 줄 하나뿐 · 느낌표 없음.
- 앱 링크의 `/notices/{id}`(수강생 앱) · `/inbox/{id}`(트레이너 앱) 화면은 각 앱(반장)이 만든다 — 다른 길을 쓰면 서버 상수 한 줄만 바꾼다.
- 미리보기 `dmParts[]` 가 이 틀 그대로다 — 보내는 사람이 보내기 전에 실제 DM 을 본다.

### 9.30.9 DDL §65 — `notices` · `notice_recipients` (A 구간 · 새 표 둘 · 더하기만 · `supabase_admin_panel.sql` §65)

- 실행 전에는 이 절의 라우트만 503 `portal_unavailable`(다른 포털은 그대로) · 기동 점검에 경고 줄(`SCHEMA_OPTIONAL`) · 실행 뒤 1분 안에 재시작 없이 켜진다.
- 되돌림 시험 끝(10/4 · 운영 DB · 한 DO 블록 안에서 만들고 줄 26개를 시험한 뒤 전부 롤백 · 남은 변화 0) — 결과는 §65 주석.
- 실행 뒤 **첫 실제 발송은 오너가** — 수강생 공지는 테스트 계정 1명(`students`) · 전달문은 원장 자신(`trainers` + 원장)에게만. 운영 수강생 · 트레이너 DM 시험은 하지 않는다.

### 9.30.10 시험 (`scripts/notices.test.cjs` · 발송부는 가짜 · 가짜 DB 는 §65 check · unique 를 그대로 흉내)

- 트레이너가 반별 · 수강생 전체 · 전달문 · 남의 수강생 · 남의 칸을 초안으로도 못 쓴다(403 · 아무것도 안 씀 · DM 0) · 직원 명부는 원장만.
- 초안 저장 · 같은 키(동시에 둘 포함) · 고치기 · 버리기 · 남의 초안 404 — 초안만으로는 DM · 받는 사람 줄 0.
- 토큰 없이 · 위조 · 고친 뒤 옛 토큰 · 받는 사람이 바뀐 토큰 · 지난 토큰 · 토큰 확인과 잠그기 사이에 고친 경우 · 남의 초안 = 안 나간다.
- 보내기 동시에 둘 · 다시 한 번 = 글 한 줄 · DM 한 벌 · 받는 사람 쓰기 실패 = 초안으로 되돌림.
- DM 막힘 · 연결 없음 · 실패가 그 상태로 남고 자동으로 다시 안 나간다 · 다시 보내기는 안 읽은 사람 중 DM 갈 수 있는 사람만 · 도중에 내리면 남은 사람 안 감.
- 전달문 — 받은 함 · 「확인했어요」 처음 시각 · 한 줄 답(줄바꿈 · 201자 400) · 원장 화면에 답 · 트레이너는 원장 글 상세 404.
- 긴 글 — 조각 1,900자 이하 · 코드 블록 짝 · (k/n) · 꼬리는 마지막에만 · 한 사람에게 순서대로 · 앞 조각만 가면 `partial` · 무작위 글 300개.
- 앱 밖 초안(쓴 사람 「지휘」) → 원장이 고쳐서 보냄 = `draftedBy` 「지휘」 · `updatedBy` · `sentBy` 「원장」 · 모양이 틀린 앱 밖 초안 409.
- 시험 무력화 18가지(원장만 풀기 · 범위 확인 빼기 · 잠금 조건 빼기 · 토큰 무시 · 도중 내림 무시 · 답 줄바꿈 허용 · 받은 함 거르기 빼기 · DM 한도 · 블록 안 닫기 등)를 하나씩 넣으면 전부 깨진다.

### 9.30.11 계약 한 줄 (반장)

- **쓰기**: 종류 · 제목 · 본문 · 받는 사람 → [초안 저장] = `POST /notices/drafts`(화면마다 `requestKey` 하나) · 다시 저장은 `PUT /notices/:id`.
  [미리보기] = `POST /notices/:id/preview` → 받는 사람 수 · 이름 · `dmParts` 를 보여 주고 [보내기] = `POST /notices/:id/send { previewToken }`.
  `409 preview_stale` 이면 다시 미리보기. 시간 공지 · 칸 예약자면 `slotNote` 를 보여 준다.
- **초안함**: `GET /notices/drafts` → 누르면 `GET /notices/:id` 로 열어 `audience.picked` 로 고른 사람을 채운다 · [버리기] `POST /notices/:id/discard`.
- **전달문(원장)**: 받는 사람 「트레이너」 → `GET /notices/staff` 에서 고르기 · 종류는 「전달문」 고정.
- **보낸 글**: `GET /notices` → 쓴 사람 · 보낸 사람 · 읽음 수 · 답 수 · 못 보낸 수 · [다시 보내기](안 읽은 사람만) · [내림](「이미 간 DM 은 되돌릴 수 없어요」) · 상세에 답장.
- **트레이너 받은 함**: `GET /inbox` · `unreadCount` 배지 · [확인했어요] + 한 줄 답 → `POST /inbox/:id/ack`.
- **수강생 앱**: `GET /notices` 알림함 · `unreadCount` 배지 · [확인했어요] → `POST /notices/:id/read`.

## 9.31 지난 예약 휴강 · 취소 — 원장만 · 회차 · 판수 차감 없음 (2026-10-04 · 지휘 주문 · **계약만 · 서버는 공지 뒤**)

> 배경(10/4): 10/2 09:00 직강 예약 #41 이 「확인 필요」로 남았는데 열리지 않은 수업이었다(오너 원문).
> 앱에는 「출석 · 완료」 「노쇼」만 있다 — 노쇼는 회차는 안 빠지지만 「결석」으로 남아 휴강과 다르다.
> 수강생 취소는 수업 3시간 전까지 · 칸 닫기는 「예약됨」만 취소해서 **지난 예약을 휴강으로 닫는 길이 없다.**
> #41 은 세션이 SQL 로 상태만 `cancelled` 로 바꿨다(감사 #68 · 사유 「휴강 — 오너 확인 10/4」 · 회차 · 판수 · 결제 그대로).

```json
POST /api/trainer-portal/bookings/:id/cancel-past   { "reason": "휴강 — 원장 사정" }
→ { "bookingId": "…", "status": "cancelled", "gamesRestored": 0 }
```

- **원장만**(트레이너 403 `owner_only`). 시작 시각이 지난 예약 중 「예약됨」 · 「확인 필요」만 → 「취소」. 그 밖(완료 · 노쇼 · 이미 취소)은 409 `not_cancellable` · 아직 안 지난 예약은 409 `not_past`(종전 칸 닫기 · 수강생 취소 길을 쓴다).
- **회차 · 판수 차감 없음** — 직강 회차는 출석 기록으로만 빠지므로 그대로 · 레슨 예약의 선차감(`games_held`)은 풀린다(`gamesRestored` = 돌아온 판수).
- 사유 **필수** 2~200자 · 이력 = `admin_audit` `booking.cancel`(누가 · 언제 · 사유 · 전 → 후). 예약 줄은 지우지 않는다.
- 수강생 DM 은 보내지 않는다(지난 수업) — 알려야 하면 공지(§9.30) 개별 공지로.
- 원장 홈 「완료 확인 필요」에서 빠진다.

## 9.32 연결 신청 승인 · 거절 — 트레이너는 자기 담당만 (2026-10-04 · 오너 결정 · 지휘 주문) · **서버 · 봇 반영(DDL 없음)**

> 오너 원문(10/4): 「트레이너도 승인」 · 「대신 자기담당만」 — 트레이너 질문 「수강생 어플 디스코드 연결 승인 어디서 해주나요?」 뒤.
> 문지기를 원장 한 명에서 트레이너까지 늘리되, 각자 **자기 수강생 문만** 연다. 그 밖 안전장치는 지휘 주문(아래 표).

**0단계 실측(10/4 · 읽기만)**
- 승인 카드 = 봇이 `LINK_APPROVAL_CHANNEL_ID` 채널에 올린다(9/15 설정 · 카드 채널 오류 로그 0 · 9/27~10/4 접수 13건 전부 `posted=true`). 못 올리면 원장 DM.
- 누를 수 있는 사람 = 코드상 **staff 명부에 디스코드가 연결된 활성 트레이너 · 원장**(`linkActor` · 채널 · 역할은 안 본다) — **담당 제한은 없었다.** `/연결승인` 도 같았다. `/연결해제` 만 원장.
- 실제 처리 = 신청 34건 중 결정 33건(승인 23 · 거절 10)이 **전부 원장 계정** · 감사 장부도 연결 25 · 거절 10 · 해제 1 전부 원장 → 트레이너에게는 카드 채널이 안 보였던 것으로 본다(채널 권한은 디스코드 설정 · 여기서는 못 본다). 대기 1건(#48 · 10/4).
- 담당 = `students.trainer_id` 한 칸(한 명 · 비어 있을 수 있다). 진행 중(active · paused) 중 트레이너 담당 61 · 원장 담당 7 · **담당 없음 7**(전부 미연결 · #78 · #79 · #81 · #82 · #84 · #85 · #86 → 이 절에서는 원장만 승인).
- **두 트레이너 수업 기록이 다 있는 수강생 6명**(#8 · #9 · #13 · #36 · #63 · #101 · 전부 최근 90일) — 미연결은 #13(보류) · #36(종료)뿐. 담당이 아닌 트레이너에게만 수업 기록이 있는 진행 중 수강생 2명(#14 연결됨 · #93 미연결).
  → 이 경우를 어떻게 할지는 **오너 판단 대기**다. 이 절은 담당 한 칸(`trainer_id`)만 본다 — 담당이 아닌 트레이너는 못 누르고 원장에게 넘긴다.

### 9.32.1 누가 무엇을

| | 원장 | 트레이너 |
|---|---|---|
| 카드 「✅ 후보」 승인 | 후보 누구나(미연결) | **자기 담당** · **입력한 이름이 명부 이름과 똑같은 한 명** · 진행 중 · **미연결**일 때만 |
| 카드 「❌ 거절」 | 누구나 | 입력한 이름이 자기 담당 진행 중 한 명과 똑같을 때만 |
| `/연결승인`(직접 지정) | 누구나 | 자기 담당 · 진행 중만(자동완성에도 그것만 보인다) |
| 명부에 없는 이름 · 같은 이름 여러 명 · 별칭으로만 맞는 이름 | 처리 | 못 함 → 「원장에게 알려 주세요」 |
| 이미 다른 디스코드가 붙은 기록 | `/연결해제` 뒤 다시 | 못 함(덮어쓰기 없음) |
| 연결 해제(`/연결해제`) | 원장만 | 못 함(자동완성도 안 보인다) |

- **이름 비교** = 공백 · 점 · 하이픈 · 가운뎃점 · 밑줄을 빼고 소문자로 같은지(카드 후보 점수와 같은 규칙 · `link-approve.cjs normName`).
  **같은 이름 수**는 합친 행을 뺀 명부 전체(연결 · 보류 · 종료 포함)에서 센다 — 종료된 동명이인이 있어도 트레이너는 못 누른다.
- 새 수강생 기록을 만드는 승인은 없다(연결 승인은 있는 기록에 붙이기만 한다) — 명부에 없는 사람은 원장에게.
- 트레이너가 못 누르는 버튼을 누르면 **카드는 그대로 두고 누른 사람에게만** 「⚠️ #48 — 내 담당 수강생 기록이 아니에요. 원장에게 알려 주세요」처럼 알린다(원장이 이어서 처리).
  사유 = 내 담당이 아님 · 명부에 없는 이름 · 같은 이름 여러 명 · 누른 후보가 입력 이름과 다름 · 진행 중 아님 · 이미 다른 계정이 연결됨.
- 수강생 쪽은 바뀌지 않는다 — 앱 연결 대기 화면 · `/연결신청` · 승인 · 거절 DM 문구 그대로(대기 화면의 「트레이너가 확인하면」이 이 변경으로 사실과 맞게 된다).

### 9.32.2 먼저 누른 사람만

- **승인** = 신청을 「대기 → 승인」으로 **먼저 잡고**(조건부 한 번) 그다음 기록에 디스코드를 붙인다(조건부 `discord_id is null` + §11 부분 유니크).
  그사이 기록이 다른 계정에 붙었으면 신청을 **대기로 되돌린다**(카드의 다른 후보를 누를 수 있다). 신청자 계정이 이미 다른 기록에 붙어 있으면 신청을 취소로 닫는다(종전과 같다).
- **거절** = 「대기 → 거절」 조건부 한 번.
- 늦게 누른 사람 = 「#48은 이미 처리됐어요 — 방금 다른 사람이 먼저 눌렀어요」(누른 사람에게만 · 카드는 먼저 누른 사람 결과로 바뀐다).
  이미 끝난 카드를 누르면 「#48은 이미 처리됐어요(승인)」로 카드를 정리한다. 승인 DM · 거절 DM · 감사 줄은 한 번만.

### 9.32.3 감사 장부 · 원장 홈 「최근 연결 처리」

- `admin_audit` — `student.link`(target `student:N` · `detail.request_id` · `via linkreq:N` · `claimed_name`) · `student.link_reject`(target `linkreq:N`) · `student.unlink`.
  새 줄부터 `detail.role`(`owner` · `trainer`) · `detail.staff_id` · `detail.student_id` 를 같이 남긴다. 누른 사람 = `actor_id`(디스코드) · `actor_name`.
- 원장 홈 `GET /api/trainer-portal/owner/dashboard` 에 `linkChanges[]`(최근 14일 · 최대 20 · 최신순) — `recordChanges` 와 같은 자리 규칙:

```json
"linkChanges": [
  { "at": "2026-10-04T11:20:00Z", "action": "approve",
    "by": { "trainerKey": "…", "displayName": "트레이너A", "role": "trainer" },
    "requestNo": 48, "student": { "id": "…", "displayName": "…" }, "claimedName": "…" }
]
```

| 필드 | 뜻 |
|---|---|
| `action` | `approve`(신청 카드 승인) · `link`(`/연결승인` 직접 지정) · `reject`(신청 거절) · `unlink`(연결 해제) |
| `by` | 누른 사람 — `trainerKey` 는 새 줄만(옛 줄은 `null`) · `role` = `owner` · `trainer`(옛 줄은 원장이면 `owner` · 아니면 `null`) |
| `requestNo` | 신청 번호(카드에 뜨는 #번호) · `link` · `unlink` 는 `null` |
| `student` | 붙인 · 뗀 기록 · `reject` 는 `null` |
| `claimedName` | 신청자가 적은 이름(원장 화면만) · 없으면 `null` |

디스코드 id 는 응답에 싣지 않는다.

### 9.32.4 누르는 곳 — 지금 디스코드 카드 그대로(트레이너 앱 화면 없음)

- 카드 버튼 권한은 이미 staff 명부 기준이라 **서버만 바꾸면** 트레이너가 같은 카드에서 누를 수 있다. 막혀 있던 건 카드 채널이 트레이너에게 안 보이는 것이다.
- **오너가 할 설정(디스코드 · 세션은 못 한다)**: `LINK_APPROVAL_CHANNEL_ID` 가 가리키는 승인 카드 채널 → 채널 편집 → 권한 →
  트레이너 역할(또는 두 트레이너 계정)에 **「채널 보기」 · 「메시지 기록 보기」 허용**. 메시지 보내기는 필요 없다(버튼만 누른다).
  카드에 수강생 이름이 뜨므로 수강생 · 일반 멤버에게는 계속 닫아 둔다. 트레이너는 `/연결현황` 으로 미연결 명단을 이미 볼 수 있어 새로 보이는 정보는 신청 카드뿐이다.
- 트레이너 앱에 승인 화면은 만들지 않는다 — 필요해지면 같은 규칙(`link-approve.cjs`)을 쓰는 라우트를 붙이면 된다. 반장 일은 원장 홈 「최근 연결 처리」 한 칸(9.32.3)뿐이다.

### 9.32.5 시험 (`scripts/link-approve.test.cjs` · 대시보드 `scripts/trainer-owner-routes.test.cjs`)

- 담당이 아닌 기록 · 같은 이름 여러 명 · 명부에 없는 이름 · 다른 후보 · 진행 중 아님 · 담당 없음 = 트레이너 거절(신청 · 명부 · 감사 그대로 · DM 0) · 같은 조건이면 원장은 된다.
- 이미 연결된 기록 덮어쓰기 거절(트레이너 · 원장 둘 다) · 동시에 두 번(같은 후보 · 다른 후보 · 승인과 거절 · 거절 둘) = 한 번 · DM 한 통 · 감사 한 줄.
- 잡은 뒤 그사이 기록이 붙으면 신청을 놓는다(대기 → 다른 후보로 다시) · 신청자 계정이 이미 붙어 있으면 취소.
- 원장 홈 `linkChanges` — 새 줄 · 옛 줄 · 14일 밖 · 다른 행동 안 섞임 · 디스코드 id 안 나감.
- 일부러 망가뜨린 12가지(담당 확인 · 여러 명 · 진행 중 · 다른 후보 · 연결된 기록 · 잡기 조건 · 붙이기 조건 · 놓기 · 거절 범위 · 거절 조건 · 합친 행 세기 · 신청자 중복)를 하나씩 넣으면 전부 깨진다.

### 9.32.6 명부보다 먼저 온 신청 · `/연결승인` 뒤 대기 신청 (2026-10-14 · #50 7일 방치 · 지휘 판단 · 오너 위임)

**원인(10/14 실측)** — 신청 #50 이 명부(#111)보다 3일 먼저 들어왔다. 카드 후보는 신청을 받을 때 한 번만 계산하므로 후보 0 → 카드에
승인 버튼이 없고(거절 · 「`/연결승인` 으로 직접 지정」 안내만) 그 뒤 명부가 생겨도 다시 맞춰 보는 길이 없었다.
또 `/연결승인` 은 학생 기록만 붙이고 신청을 닫지 않아, 처리 대기 「연결 신청」이 남는다.

1. **카드 다시 올리기(10분마다)** — 대기 신청마다 입력 이름이 명부 이름과 **똑같은**(§9.32.1 normName) 미연결 · 종료 아님 · 합치지 않은
   **한 명**이 있고 그 명부가 **신청보다 나중에** 생겼으면, 그 한 명을 후보로 붙인 카드를 「🔁 다시 올린 카드」 머리말과 함께 한 번 올린다.
   버튼 · 판정 · DM 은 §9.32.1 ~ 9.32.3 그대로다. 같은 이름이 둘 이상이거나 신청 때 이미 있던 명부면 올리지 않는다(원장이 `/연결승인`).
   다시 올린 신청 번호는 `ops_state` `linkreq:reposted` 에 남긴다(두 번 올리지 않는다 · DDL 없음).
2. **`/연결승인` 뒤 대기 신청 닫기** — 연결이 성사되면 **같은 디스코드 계정의 대기 신청**을 승인(`student_id` = 붙인 기록 ·
   `decided_by` = 누른 사람)으로 닫는다. 감사 줄 `student.link` 에 `request_id` · `closed_requests` 가 붙고, 명령 응답에 「대기 중이던 연결 신청 #N 도 닫았어」 한 줄.
3. 시험 — `scripts/link-approve.test.cjs` `recoverPicks`(신청 뒤 · 공백 차이 · 신청 전 명부 · 같은 이름 둘 · 이미 연결 · 대기 아님 · 종료 · 이미 다시 올림) ·
   `closePendingFor`(같은 계정 대기만 · 다른 계정 · 끝난 신청 그대로).

## 9.33 규모 대비 — 이어 읽기(cursor) · 거르기 · 색 자리 (2026-10-04 · 오너 원문 · 지휘 주문 · 트레이너 앱 #55 표) · **서버 반영(DDL 없음)**

> 오너 원문(10/4): 「권고 2개 실행 지금에안주하는게아닌 앞으로 많이들어올 수강생과 트레이너들의 발판을 만들고 참고할것」.
> 기준 = 수강생 300 · 트레이너 10 · 하루 수업 50. 앱은 「20개씩 더 보기」로 바꿨고(트레이너 앱 #55 · 검수 30차 통과)
> 이 절은 서버가 아직 한 번에 다 주던 자리를 고친다. **모두 더하기만** — cursor 없이 부르는 옛 앱은 아무것도 안 바꿔도 같은 응답을 받는다(키가 몇 개 늘 뿐).

**0단계 실측(10/4 · 읽기만)**

| 응답 | 한 번에 | 순서 |
|---|---|---|
| `GET /students` | 범위 전원(명부 94명 · 합친 행 제외) | 트레이너 = 담당 먼저 · 가나다 / 원장 = 가나다 |
| `GET /reviews`(트레이너) | 최대 200 · 기간 30일(1~365) | 보낸 시각 최신 · 번호 역순 |
| `GET /journals` | 최대 200 · 기간 30일(최대 180) | 고친 시각 최신(같은 시각의 순서는 정해져 있지 않았다) |
| `GET /students/:id/lessons` | 20 | 날짜 최신 · 번호 역순 |
| 「오늘 남긴 기록」 | 목록 없음 — 앱이 오늘 수업한 수강생마다 위 목록을 불러 모은다(10명씩) | — |
| `GET /owner/dashboard` `lessons[]` | 한 주 전부 · 트레이너 전원 | 날짜 · 시작 시각(없으면 뒤) · 종류 · 번호 |
| `colorKey` | 3가지 고정(명부 5 · 2 · 4번) · 표 밖 `null` | — |

- DB: 보낸 복기 93 · 일기 0 · 하루 수업 행 최대 54(트레이너 한 명 29) · 보낸 시각이 같은 복기 0 · 직원 명부 5줄(트레이너 · 원장 3).
- 수업 기록에는 **종류(개인 · 그룹) · 길이 칸이 없다.** 남는 흔적 = 앱 「수업 기록하기」 감사(`session.app_record` · 지금 0줄) ·
  고치기 감사(`session.correct` · 5줄) · 예약 「완료」의 예약 칸. 기록 252행 중 봇 155 · SQL · 이관 96 · 앱 1 — 옛 기록은 대부분 종류를 모른다.

### 9.33.1 공통 — 이어 읽기 규칙

- 응답의 `nextCursor` 를 **그대로** 다음 요청의 `cursor` 로 보낸다. `null` = 끝.
- 표지는 불투명하다(암호화 · 서명 · `page-cursor.cjs`). 고치거나, 다른 목록 · 다른 계정 · 다른 거르기(날짜 · 탭 · 찾기 · 기간 등)로 쓰면
  400 `invalid_body` — 거르기를 바꾸면 cursor 없이 처음부터 부른다. `limit` 은 표지에 묶이지 않는다(쪽마다 바꿔도 된다).
- 순서는 늘 같은 키로 끊는다(키셋) — 이어 읽는 사이 새 줄이 생겨도 **이미 받은 줄이 다시 오거나 빠지지 않는다.**
  새로 생긴 줄은 처음부터 다시 읽으면 보인다(당겨서 새로고침).
- 범위는 쪽마다 다시 본다 — 트레이너는 어느 쪽에서도 자기 범위(담당 ∪ 최근 90일) 밖 수강생을 받지 않는다.

### 9.33.2 「내가 남긴 기록」 — `GET /lessons`(새 라우트) + 수업 기록 줄의 종류 · 길이

```json
GET /api/trainer-portal/lessons?date=2026-10-04&limit=20&cursor=…
→ { "date": "2026-10-04",
    "lessons": [ { "sessionId": "…", "student": { "id": "…", "displayName": "…", "pubgName": "…" },
                   "playedAt": "2026-10-04", "games": 8, "kind": "personal", "durationMin": 90, "source": "app",
                   "voided": false, "voidedAt": null, "editable": true, "lockedPeriod": null,
                   "trainer": { "trainerKey": "…", "trainerName": "…" } } ],
    "nextCursor": "…" }
```

| 쿼리 | 뜻 |
|---|---|
| `date` | 수업 날짜(`played_at` · KST) · 없으면 오늘 · 없는 날짜면 400 |
| `trainerKey` | 원장만 — 그 트레이너 기록만. 트레이너가 보내면 무시한다(늘 내 기록) |
| `limit` | 1~100 · 기본 20 |

- **누구 기록** = 트레이너: 내 기록(`trainer_id` = 나) 중 **내 범위 수강생** 줄만 · 원장: 그날 모든 트레이너 기록 + 줄마다 `trainer`(트레이너 계정엔 이 칸이 없다).
- **줄** = 수업 기록만 — 판수 조정 · `/판수정정` · 취소 반대 행 · 합친 옛 번호는 뺀다. 취소한 기록은 `voided: true` 로 남는다(되살리기).
  고친 기록은 옛 줄(취소 표시) + 새 줄 둘 다 나온다(§9.29.4).
- **순서** = 남긴 순서 최신 먼저(번호 역순). 줄 모양 = `GET /students/:id/lessons`(§9.29.3) + `student` · `kind` · `durationMin`.
- 앱 「오늘 기록한 수업」은 이 하나로 바꾸면 된다 — 수강생마다 부르던 것 · 10명 끊기 · 사람 단위 「더 보기」가 필요 없다.

**`kind` · `durationMin`** — `GET /lessons` 와 `GET /students/:id/lessons` 줄에 같이 싣는다(뒤 라우트는 더하기만).

| 기록이 생긴 길 | `kind` | `durationMin` |
|---|---|---|
| 앱 「수업 기록하기」(§9.9) | 보낸 `kind` 그대로 | 개인 = 보낸 길이(판수로 보냈으면 `null`) · 그룹 `null` |
| 예약 「완료」(§9.1) | 그 예약 칸 — 개인 → `personal` · 관전형 · 참여형 → `group` | 개인 = 예약 길이 |
| 고치기(§9.29.4)로 생긴 새 기록 | 길이로 고쳤으면 `personal` · 아니면 옛 기록 것 | 길이로 고쳤으면 그 길이 · 날짜만 고쳤으면 옛 기록 것 · 판수를 숫자로 고쳤으면 `null` |
| 봇 `/수업등록` · 오너 SQL · 옛 기록 | `null`(모름) | `null` |

- 예약 「완료」는 같은 수강생 · 트레이너의 완료된 예약을 그날 → 전날(자정 넘김) → 다음 날 순서로 찾는다. 그날 완료 예약이 개인 · 그룹으로 섞이면 `null`.
- `durationMin` 은 개인 레슨 길이표(60 · 90 · 120 · 150 · 180분 · `lesson-lengths.cjs`)에 있는 값만 싣는다 — 앱 길이 칩과 같은 값이어야 고른 칩으로 그린다.
  예약 칸 단위(30분)는 수업 길이가 아니라 싣지 않는다(길이가 없는 옛 예약은 `null`).
- 고친 기록을 또 고쳐도 처음 기록까지 거슬러 본다(5단계까지).
- **앱이 할 일**: `kind: null` 이면 길이 칩 대신 **판수 입력**을 띄운다(고치기는 `games` 로 어느 종류든 받는다 · §9.29.4) —
  검수 29차 「그룹 기록을 다시 열면 개인 길이 칩」이 이걸로 풀린다. `group` = 판수 · `personal` = 길이 칩(`durationMin` 을 고른 칩으로 · `null` 이면 고른 칩 없음).

### 9.33.3 수강생 목록 — `GET /students` 거르기 · 탭 숫자 · 이어 읽기

```json
GET /api/trainer-portal/students?state=active&q=…&trainerKey=…&limit=20&cursor=…
→ { "scope": "mine", "trainers": [ … ], "students": [ …종전 줄 그대로… ],
    "nextCursor": "…", "counts": { "active": 41, "hold": 12, "done": 7 } }
```

| 쿼리 | 뜻 |
|---|---|
| `state` | 목록 탭(`listState`) `active` · `hold` · `done` — 쉼표로 여럿(`active,hold`) |
| `level` | `advanced` · `intermediate` · `beginner` · `none`(미분류) — 쉼표로 여럿 |
| `q` | 이름 · 배그 닉네임 일부(공백 · 대소문자 무시 · 40자까지) |
| `trainerKey` | 담당 트레이너(`assignedTrainer`)가 그 사람인 줄만 — 원장 칩 거르기와 같은 뜻 |
| `limit` | 1~100 · 기본 20 |

- **쪽 나눔은 `state` · `limit` · `cursor` 중 하나라도 오면 켜진다.** 셋 다 없으면 종전처럼 전원(종전 순서 · `nextCursor: null`) —
  찾기 · 레벨 · 트레이너 거르기만 보낸 경우도 전원이다.
- 쪽 나눔 순서 = **목록 화면 순서**: 레벨 묶음(심화 → 중급 → 초급 → 미분류) → 묶음 안 테스트 계정은 맨 아래 → 가나다 → 번호.
  줄의 `level` 이 바뀌는 곳에 묶음 머리를 그리면 된다. 묶음마다 따로 이어 읽으려면 `level=` 로 부른다.
- `counts` = 탭별 숫자 — **찾기 · 트레이너 거르기를 적용하고 탭 · 레벨만 뺀** 수(찾는 중이면 그 결과가 탭마다 몇 명인지). 모든 응답에 온다(옛 호출 포함).
- 범위는 종전 그대로 — 트레이너 = 담당 ∪ 최근 90일 · 원장 = 전체(테스트 계정은 `includeTest=1` 일 때만).
- 판수 · 잔여 계산은 바뀌지 않는다 — 서버는 범위 전체로 계산한 뒤 자른다(탭 숫자가 맞으려면 전원의 탭을 알아야 한다). 줄어드는 것은 응답 크기다.

### 9.33.4 받은 복기 · 수업 일기 — `GET /reviews` · `GET /journals` 이어 읽기

- 쿼리 `cursor` · `limit`(1~200 · **기본 200 = 종전 한 번 크기**) → 응답에 `nextCursor`. 옛 호출은 종전과 같은 200건 + `nextCursor`(201번째가 있으면 값).
- 순서: 복기 = 보낸 시각 최신 · 번호 역순(종전 그대로) / 일기 = 고친 시각 최신 · **같은 시각이면 번호 역순**(종전엔 같은 시각의 순서가 정해져 있지 않았다).
- 표지는 기간(`days`)에 묶인다 — 기간을 바꾸면 처음부터. 복기는 범위(받는 사람 = 나 · 범위 안 수강생)를 쪽마다 다시 건다.
- 앱의 「20개씩 그리기」는 `limit=20` 으로 서버 쪽 나눔과 맞출 수 있다.

### 9.33.5 원장 홈 「전체 수업」 — 트레이너 거르기 · 날짜마다 쪽 나눔

```json
GET /api/trainer-portal/owner/dashboard?trainerKey=…&lessonsPerDay=10
→ { …종전 그대로…, "lessons": [ …날짜마다 앞 10건… ],
    "lessonDays": [ { "date": "2026-09-28", "total": 23, "nextCursor": "…" }, … 그 주 7일 ] }

GET /api/trainer-portal/owner/dashboard/lessons?date=2026-09-28&trainerKey=…&limit=10&cursor=…
→ { "date": "2026-09-28", "total": 23, "lessons": [ …lessons[] 와 같은 줄… ], "nextCursor": "…" }
```

- `trainerKey` → `lessons[]` · `lessonDays` 만 그 트레이너 수업으로. **카드 · 트레이너별 표 · 처리 대기는 그대로 전체.**
- `lessonsPerDay`(1~50) → `lessons[]` 를 날짜마다 앞 N건만 · 그날 더 있으면 `lessonDays[].nextCursor`.
- `lessonDays` 는 늘 온다(그 주 7일 · `total` = 거르기 뒤 그날 수). 둘 다 안 보내면 `lessons[]` 는 종전 그대로(한 주 전부 · 같은 순서) · `nextCursor` 는 전부 `null`.
- **날짜 하나 이어 읽기** `GET /owner/dashboard/lessons` — 원장만(트레이너 403 `owner_only`). 대시보드를 다시 부르지 않고 그날 수업만 읽는다
  (같은 조회 · 같은 판정 · 같은 줄 · 같은 순서). `lessonDays[].nextCursor` 로 이어도 되고 cursor 없이 부르면 그날 처음부터. `limit` 1~50 · 기본 10 · `date` 없으면 오늘.
- 표지는 날짜 · 트레이너 거르기에 묶인다.

### 9.33.6 트레이너 색 자리 — `colorSlot`

- 트레이너 칩(`/students` `trainers[]` · 원장 홈 `trainers[]` · 상담 보드 칩)에 `colorSlot: 1~10 | null` 을 더한다. `colorKey`(`gold` · `ink` · `grey`)는 옛 앱을 위해 그대로.
- 번호는 **명부 번호에 고정**: 지금 세 사람은 `colorKey` 와 같은 사람에 1 · 2 · 3(`gold` = 1 · `ink` = 2 · `grey` = 3) →
  그 밖 트레이너 · 원장 계정은 명부 번호 순서로 4 · 5 · … 10. 쉬는 계정도 자리를 지킨다(다른 사람 색이 밀리지 않게). 10을 넘으면 `null`(앱 기본색 · 이름을 같이 쓴다).
- 직원(staff) 역할은 자리가 없다. 직원이 트레이너로 바뀌면 그 뒤 번호가 한 칸씩 밀린다 — 그때는 서버 고정표(`TRAINER_COLOR_SLOTS`)에 넣어 고정한다.
- **실제 색은 디자인(앱)이 정한다** — 서버는 번호만. 지금 명부(트레이너 · 원장 3명)는 1~3만 쓴다.

### 9.33.7 이번에 안 한 것

- 트레이너 앱 #55 표 6번 「직강 출석 한 번에 12명 한도」 — 지휘 주문 5개 밖이라 손대지 않았다. 반이 커지면 따로.
- 수강생 앱 수업 이력 · 내 복기 — 앱이 20개씩 그리기로 고쳤고 서버 요청은 없었다.
- DDL 없음 — 종류 · 길이 칸을 새로 만들지 않고 남은 흔적에서 찾는다. 정확한 칸이 필요해지면 그때 더하기만으로.

### 9.33.8 시험 (`scripts/scale-paging.test.cjs` · `npm run test:deps`)

- 가짜 DB 가 `order` · `or` · `and` · `detail->>칸` 을 진짜처럼 해석한다(다른 시험 파일의 가짜는 `or` 를 건너뛰어 이어 읽기를 못 본다).
- 다섯 자리 모두: cursor 로 끝까지 읽으면 **빠짐 · 중복 없음** · 옛 호출(cursor 없음) = 종전 응답 · 담당 아닌 수강생(남의 담당 · 합친 옛 번호 · 범위 밖 옛 기록)이 어느 쪽에도 안 섞임 · 다른 사람 · 다른 거르기 · 고친 표지는 400.
- 이어 읽는 사이 새 기록이 생겨도 받은 줄이 다시 오지 않는다 · 원장 홈 옛 `lessons[]` = 날짜마다 이어 읽은 것을 이은 것.
- 종류 · 길이 = 앱 기록 · 고치기(길이 · 판수 · 날짜 · 두 번) · 취소 · 예약 완료(개인 · 참여형 · 섞임 · 자정 넘김) · 봇 기록을 진짜 라우트로 만들어 확인.
- 일부러 망가뜨린 20가지(범위 · 표지 경계 · 트레이너 조건 · 자정 넘김 · 섞인 종류 · 길이 물려받기 · 표지 사람 묶음 · 탭 숫자 · 테스트 계정 순서 · 거르기 묶음 ·
  같은 시각 번호 · 번호 정렬 · 복기 범위 · 하루 표지 경계 · 대시보드 거르기 · 날짜 묶음 · 직원 색 자리 · 10 상한 · 없는 달)를 하나씩 넣으면 전부 깨진다.
- 같이 고친 것: 날짜 판정(`ops-status.cjs` · `trainer-lessons.cjs` `isRealDate`)이 없는 달(`2026-13-01`)에서 400 대신 503 이 나던 것 — `booking-api.cjs` 와 같은 판정으로.

### 9.33.9 계약 한 줄 (반장)

- `GET /lessons?date=&trainerKey=(원장)&limit=&cursor=` → `{ date, lessons:[{ sessionId, student:{id,displayName,pubgName}, playedAt, games, kind, durationMin, source, voided, voidedAt, editable, lockedPeriod, trainer?(원장) }], nextCursor }`
- `GET /students/:id/lessons` 줄 + `kind` · `durationMin`
- `GET /students?state=&level=&q=&trainerKey=&limit=&cursor=` → 종전 + `nextCursor` · `counts:{active,hold,done}`
- `GET /reviews` · `GET /journals` `?limit=&cursor=` → 종전 + `nextCursor`
- `GET /owner/dashboard?trainerKey=&lessonsPerDay=` → 종전 + `lessonDays:[{date,total,nextCursor}]` · `GET /owner/dashboard/lessons?date=&trainerKey=&limit=&cursor=` → `{ date, total, lessons, nextCursor }`
- 트레이너 칩 + `colorSlot`(1~10 | `null`)

## 9.34 닫지 않은 수업 — 끝난 시각부터 세기 · 아침 채널 알림 · 봇 잠금 건수 (2026-10-07 · 지휘 주문 · 경비 조사) · **서버 반영(DDL 없음 · 세기만)**

> 수강생 제보(10/7 · 오너 전달): 「계산이 제때 안되는것 같아요 최근 업뎃이 안되었슴다」.
> 경비 조사(읽기만 · 코드 · DB · 서버 로그): 10/1 뒤 레슨 예약 「완료」 0번 · 기록 쪽 실패 응답 0 · 끝난 예약 7건이 `booked` 로 열린 채
> (참여형 · 판수를 미리 안 잡는 예약이라 잔여도 그대로). 길은 열려 있었는데 **끝난 수업을 알려 주는 게 없었다** —
> 「완료 확인 필요」는 48시간 뒤(`sweep_pending_review`)에 앱 안에서만 떴다. 이 절은 **세기만** 더한다.

- **정의** — 닫지 않은 수업 = 예약 상태 `booked` · `pending_review` 이고 **수업이 끝난 시각 ≤ 지금**.
  끝난 시각 = 칸 시작 + 길이(예약 길이 → 칸 길이 → 30분). 여러 칸 개인 예약은 머리 줄 하나로 센다 · 테스트 계정(`test-accounts.cjs`) 제외 ·
  직강 · 레벨 테스트 칸도 센다(닫는 버튼만 다르다 — 직강 = 출석 · 레벨 테스트 = 마침). 판정은 `unclosed-lessons.cjs` 한 벌(앱 · 채널이 같은 함수).
- **안 바뀌는 것** — 예약 상태 · 판수 · 계산식 · 48시간 전이(`sweep_pending_review`) · DB 함수 · 표 · 칸. 열려 있는 예약은 손대지 않는다(트레이너가 닫는다).

### 9.34.1 트레이너 앱 첫 화면 — `GET /slots` 에 `unclosed`

- 응답 최상위에 더한다(옛 앱은 키 하나 늘 뿐 · 그 밖의 칸은 종전 그대로):
  `unclosed: { count, lessons, oldestEndAt, items: [{ bookingId, slotId, startAt, endAt, lessonType, needsReview }] }`
  - `count` = 닫지 않은 예약 수 · `lessons` = 그 예약이 걸린 칸 수(그룹 · 참여형은 칸 하나에 여럿) · `oldestEndAt` = 가장 오래된 끝난 시각(ISO · 없으면 `null`)
  - `items` 는 끝난 순(오래된 것 먼저 · 같으면 예약 번호 순). `bookingId` · `slotId` 는 같은 응답의 `slots[].bookings[].id` · `slots[].id` 와 **같은 값** — 앱은 그 카드로 바로 보낸다
  - `needsReview` = 이미 48시간이 지나 「완료 확인 필요」로 바뀐 것(기존 예약 배지와 같은 뜻) · 수강생은 싣지 않는다(카드에 이미 있다)
- 범위 = 이 칸 목록과 같은 창(지난 14일 · `TRAINER_LOOKBACK_DAYS`) · 내 칸만. 그보다 오래된 것은 아침 알림(60일)이 잡는다.
- 칸이 하나도 없으면 `unclosed: { count: 0, lessons: 0, oldestEndAt: null, items: [] }`.
- 닫히면(완료 · 노쇼 · 출석 · 마침) 다음 `GET /slots` 에서 빠진다 — 따로 저장하는 것이 없다.

### 9.34.2 아침 채널 알림 — 「어제까지 닫지 않은 수업」

> **2026-10-18 — §9.39.5 로 바뀐다**: 공개 채널 알림을 없애고 트레이너마다 DM(디코 닉 · n일째 · 정산 영향 한 줄). 아래는 바뀌기 전 동작이다.

- 매일 **09:30 KST** 뒤 첫 틱(10분 틱 · `maybeRunDaily("unclosedLessons")`)에 한 번 · `/수업등록` 채널(`LESSON_CHANNEL_ID` · **새 env 없음** · 미설정이면 건너뜀).
- 대상 = 위 정의 + **칸 시작 날짜(KST)가 오늘보다 앞**(자정을 넘겨 끝난 수업도 시작한 날 몫) · 지난 60일. 비면 보내지 않는다.
- 한 통 = 트레이너별 줄 「이름 n건: #예약번호 M/D, …」 — **예약 #번호와 날짜만**(수강생 · 판수 · 금액 없음) · 30건 넘으면 「외 n건」 · 멘션 없음(`allowedMentions` 비움).
  이름 = 직원 명부 표시 이름(없으면 「트레이너 #번호」).
- 같은 날 두 번 보내지 않는다(`cron:unclosedLessons` 상태 줄) · 봇이 아직 안 떴으면 다음 틱에 한 번 더 · 두 번 실패하면 오너 DM(`maybeRunDaily` 공통).
- 로그 = 건수만 `[cron] unclosed_lessons: n건 · 트레이너 k명 · 채널에 보냄` / `없음`.
- 문구(요체 · 한 줄 마침표 없음 · 이모지 하나):

```
📅 어제까지 닫지 않은 수업 n건이에요
트레이너 앱 예약 카드에서 「완료 · 기록하기」로 닫아 주세요

(트레이너별 줄)

수업을 안 했으면 오너에게 말해 주세요
```

- 05:30 오너 DM 「예약은 닫혔는데 수업 기록이 없습니다」(`runBookingOrphans`)는 그대로다 — 그쪽은 **닫힌** 개인 예약만 본다(이 절은 아예 안 닫힌 예약).

### 9.34.3 봇 잠금 안내 건수 로그

- `/수업등록` 잠금 안내(레슨 전부 · 진단상담 · 개인)와 `/판수정정` 잠금 안내가 나갈 때마다 로그 한 줄 `[lesson] bot_locked kind=lesson|consult|personal|adjust` — 이름 · 디스코드 id 없음.
- 지금까지는 안내가 본인에게만 보여서 트레이너가 봇으로 왔다가 막힌 횟수를 셀 수 없었다(10/7 조사). 안내 문구는 그대로다.

### 9.34.4 시험 (`scripts/unclosed-lessons.test.cjs` · `scripts/course-class.test.cjs`)

- 판정: 끝난 시각(예약 길이 → 칸 길이 → 30분) · 상태(booked · pending_review 만) · 딸린 줄 · 테스트 계정 · 모르는 칸 · 끝나는 순간 포함 · 끝난 순.
- 아침 대상: 10/6 22:00 두 시간 수업(10/7 00:00 끝)은 10/7 아침에 잡힌다 · 오늘 수업은 내일 몫 · 자정 넘긴 수업은 시작한 날 몫 · 60일 창.
- 문구: 트레이너별 · 예약 #번호와 날짜만(수강생 번호 없음) · 이모지 하나 · 느낌표 · 마침표 없음 · 30건 상한 · 2,000자 안 · 비면 보내지 않음.
- 진짜 라우트 `GET /slots`: 개인(예약 길이) · 참여형(테스트 계정 빼고 둘) · 직강 · 진행 중 · done · 「확인 필요」 · 남의 칸 · 0건 모양 ·
  `bookingId` · `slotId` 가 같은 응답의 카드 id 와 같음 · **예약 표를 한 줄도 쓰지 않음**.

### 9.34.5 계약 한 줄 (반장)

- `GET /slots` → 종전 + `unclosed: { count, lessons, oldestEndAt, items:[{ bookingId, slotId, startAt, endAt, lessonType, needsReview }] }`
- 첫 화면 맨 위 띠 「닫지 않은 수업 n건」(`count` 0 이면 그리지 않음) → 누르면 `items` 순서대로 그 예약 카드로 →
  카드의 「완료 · 기록하기」(참여형 · 그룹은 판수 입력 · 직강은 출석 · 레벨 테스트는 마침)로 닫으면 다음 `GET /slots` 에서 빠진다.

## 9.35 사람 1명 = 1줄 — 레슨 방 · 클랜 방 (2026-10-10 · 오너 결정 「수강생 앱 하나에서 · 구분은 명확히 · 데이터는 하나로」 · 지휘 주문 · 설계 세션) · **계약만 · 서버 구현 전 · DDL 없음**

> 근거 · 조사 · 사례 검증 = `docs/people-roles-design.md`. 이 절은 반장(수강생 앱)과 경비(서버)가 같은 번호로 붙는 정본이다.
> **사람 = 디스코드 계정 번호 하나.** 수강생 명부(`students.discord_id` 유일) · 킬내기 회원(`killrace_members.discord_id` 유일) · 등록계(`clan_registry` 디스코드 × 시즌)를
> 서버가 로그인한 번호로 한 번에 읽는다. 새 표 · 새 칸 · 새 env 가 없다. 클랜 등급은 DB 에 복사하지 않고 디스코드 역할을 읽을 때 본다.
> 오너 원문(10/10): 「레슨생-> 클랜원되는경우도많고 클랜원 ->레슨생되는경우도있어서 구분만명확히하고 데이터는 좀 다 갖고가는거지」

- **방 둘** — `lesson` = 수강생 명부에 줄이 있다 · `clan` = GmI 길드(`LESSON_GUILD_ID`)에서 역할 G · m · I 중 하나(`DISCORD_ROLE_G` · `DISCORD_ROLE_M` · `DISCORD_ROLE_I`).
  **길드 가입만으로는 `clan` 이 아니다** — 레슨생도 GmI 길드에 있다. 등급 = 가진 역할 중 가장 높은 것(G > m > I).
  **판정은 역할 id 로만 한다**(역할 이름은 바뀔 수 있다). 지금 길드 조회 함수 `gmiGuildMember`(`server.js` · 킬내기 구분 판정용)는 역할 **이름**만 돌려준다 →
  돌려주는 값에 `roleIds`(역할 id 목록)를 **더하기만** 한다. 기존 `roleNames` · 킬내기 `kindOf` 는 그대로다.
- **보이는 범위** — 판수 · 예약 · 복기 · 결제 · 직강 = 본인(레슨 방) · 운영진만. 클랜원끼리는 **킬내기 기록 · 티어 · 클랜 등급 · 스팀 닉**만(킬내기 동의한 사람만 목록에 오른다).
  레슨생인지 아닌지는 클랜원끼리 보이지 않는다. 디스코드 번호 · PUBG 계정 번호 · 실명 · 계좌 · 수강생 #번호는 클랜 길 응답 어디에도 없다.
- **봇이 못 보면**(재기동 직후 · 조회 실패) 클랜 여부는 「모름」이다 — 「아님」으로 읽지 않고, 기억하지 않고, 다음 요청에 다시 본다. 길드 조회는 사람마다 10분 기억(킬내기 `guildFor` 와 같다).

### 9.35.1 로그인 — `POST /api/student-portal/exchange` 넓힘

| 명부(디스코드 같은 줄) | 클랜 역할 | 결과 |
|---|---|---|
| 1줄 · prospect 아님 | 무관 | 200 `{ sid, scope: "student" }` — **종전 그대로**(키 `scope` 만 더함) |
| 1줄 · prospect | 있음 | 200 `{ sid, scope: "member" }` — 클랜 방만 · 레슨 방은 「레벨 테스트가 끝나면 열려요」 |
| 1줄 · prospect | 없음 · 모름 | 403 `application_pending` — 종전 |
| 0줄 | 있음 | 200 `{ sid, scope: "member" }` — 🆕 클랜 방만 |
| 0줄 | 없음 | 403 `account_link_pending` — 종전(`/pending`) |
| 0줄 | 모름 | 503 🆕 `clan_check_unavailable` — 앱은 「잠깐 확인 중이에요」 + 다시 시도(연결 신청 화면으로 보내지 않는다) |

- **🆕 클랜 방 스위치 `clan_room` 이 켜진 뒤에만 위 표의 새 줄(🆕 · `scope: "member"` · 503)이 산다**(10/11 검수 지적 · 지휘). 스위치는 킬내기 앱 계약 §18.1 의 설정 줄 `killrace:switches` 다섯째 키 · 기본 `false` · 오너만 켠다.
  - **꺼져 있으면 `/exchange` 는 종전 그대로** — 길드 조회를 하지 않는다 · 0줄은 클랜 역할과 상관없이 403 `account_link_pending`(`/pending`) · prospect 는 403 `application_pending` · `scope` 는 늘 `"student"`.
    그래서 서버를 먼저 배포해도 신규 가입자가 503 `clan_check_unavailable` 을 받지 않는다(봇 재기동 직후 · 조회 실패가 연결 대기 화면을 가로막지 않음).
  - 꺼져 있으면 클랜 길(`/api/student-portal/clan/*` · 코인 · 기프티콘함 포함)은 409 `switch_off` — 클랜 판정(403 `clan_required` · 503 `clan_check_unavailable`)보다 먼저 본다.
  - 앱(수강생 앱)도 자기 플래그가 꺼져 있으면 `clan_check_unavailable` 을 연결 대기로 읽는다 — **서버 · 앱 양쪽 잠금**. 둘 중 하나만 켜져서는 클랜 방이 열리지 않는다.
- `member` 세션 = `{ provider: "discord", pid: <디스코드 번호>, sub: null, scope: "member" }` · 절대수명 24h(종전과 같다).
- **방이 바뀌면 다시 로그인** — `member` 세션은 요청마다(30초 기억) ① 명부에 그 디스코드 줄이 생겼거나(연결 승인 · 등록) ② 클랜 역할이 없어졌으면(10분 기억) 401 `session_expired`.
  앱은 종전처럼 다시 `/exchange` 를 부르고, 새 결과대로 세션을 받는다(`member` → `student` 로 올라간다). `student` 세션의 연결 확인(`linkMatches`)은 종전 그대로.
- 킬내기 회원이어도 클랜 역할이 없으면(외부 참가자) 들어오지 않는다 — 외부 참가는 킬내기 앱(gmi-clancup · 10/7 B1)이 받는다.

### 9.35.2 레슨 길 가드 — `member` 세션이 레슨 길을 부르면

- 지금 레슨 길(`/summary` · `/sessions` · 예약 · 복기 · 결제 신청 · 판수 내역 …) 전부 `requireStudent` 를 지난다.
  `scope: "member"` 면 403 🆕 **`lesson_required`**(종전에는 `account_link_pending` 이었다 — 그러면 앱이 `/pending` 으로 보내 클랜 방까지 닫힌다).
- 앱 처리: `lesson_required` → 레슨 방 소개 화면(9.35.7 화면 7). `/pending` 으로 보내지 않는다.
- `student` 세션의 레슨 길 응답 · 키는 **한 글자도 바뀌지 않는다.**

### 9.35.3 `GET /api/student-portal/me` — 내 방 (두 세션 모두 · 60회/분)

```jsonc
{
  "rooms": { "lesson": true, "clan": true },          // clan: true | false | null(모름 · 봇이 못 봄)
  "lesson": {                                          // 늘 있다
    "state": "active"                                  // active | paused | done | prospect | none | link_pending
  },                                                   //   none = 명부 줄 없음 · link_pending = 연결 신청 대기 중(member 세션만)
  "clan": null | {                                     // rooms.clan === true 일 때만 객체
    "grade": "G",                                      // "G" | "m" | "I"
    "killrace": { "member": true, "needsConsent": false, "linked": true, "ign": "<스팀 닉>", "key": "<불투명 키>" },
                                                       //   member false 면 나머지는 false · null · 연결 전 ign · key = null
    "registry": { "registered": true, "season": 42, "confirmed": true }   // 등록계 최신 시즌 · 없으면 registered false · season null · confirmed false
  }
}
```

- `lesson.state` 는 방 이름표용이다 — 판수 · 금액 · 담당은 싣지 않는다(레슨 방 화면이 종전 `/summary` 로 읽는다).
- `killrace.key` 는 킬내기 개인 기록 길(`GET /api/killrace/career/:key` · 🆕 경비 구현 · 9.35.6a)과 **같은 값**이다.
- 이름은 싣지 않는다 — 레슨 방은 종전 `/summary` 의 활동명(§9.26), 클랜 방은 스팀 닉을 쓴다.

### 9.35.4 `GET /api/student-portal/clan/home` — 클랜 홈 (클랜 역할 필수 · 60회/분)

- 클랜 역할이 없으면 403 🆕 `clan_required` · 모르면 503 `clan_check_unavailable`. 세션 종류(`student` · `member`)는 묻지 않는다.

```jsonc
{
  "grade": "G",
  "tier": null | { "tier": "<티어표 값>", "rank": 3 },      // 킬내기 티어표(ops_state killrace:tiers · 스팀 닉 소문자 · 계정 합치기 반영) · 연결 전 · 표에 없으면 null
  "career": null | { … },                                    // 킬내기 개인 누적 = 9.35.6a 개인 길 응답 그대로(같은 함수 · 키 이름 그대로) · 연결 전 null
  "nextEvent": null | { "event": 9, "name": "<회차 이름>", "applyOpen": true, "applyUrl": "https://shlee9498-dev.github.io/gmi-clancup/killrace/" },
                                                             // 신청이 열린 · 다가오는 회차 하나(킬내기 회차 설정 §1.23) · 신청은 킬내기 앱에서 한다
  "registry": { "registered": true, "season": 42, "confirmed": true }
}
```

- 숫자(점수 · 판 · 킬 · 딜 · 티어)는 서버 값만. 앱이 다시 세지 않는다.

### 9.35.5 `GET /api/student-portal/clan/members?cursor=&limit=` — 클랜원 목록 (클랜 역할 필수 · 60회/분)

- 오르는 사람 = **킬내기 회원(동의 · 스팀 연결) + 클랜 역할**. 동의하지 않은 클랜원은 목록에 없다(본인 화면은 열린다).
  역할은 서버가 회원 번호 묶음(최대 100명씩)으로 길드에 묻고 사람마다 10분 기억한다. 길드 전원을 한꺼번에 읽지 않는다.
- 이어 읽기 = §9.33.1 규칙 그대로(`limit` 기본 30 · 최대 50 · `nextCursor` · 커서가 깨졌으면 400 `invalid_cursor`).
- 정렬 = 등급(G → m → I) → 티어 순위(없으면 뒤) → 스팀 닉.

```jsonc
{
  "items": [
    { "key": "<불투명 키>", "ign": "<스팀 닉>", "grade": "m", "tier": null | { "tier": "…", "rank": 7 }, "career": null | { … }, "me": false }
  ],
  "nextCursor": null | "…",
  "unknown": 0                                              // 역할을 못 봐서 이번 쪽에서 뺀 사람 수(봇 조회 실패) · 앱은 0 보다 크면 「몇 명은 잠깐 확인 중이에요」
}
```

- 한 줄에 실리는 키는 위 여섯 개뿐이다(서버 가드가 이 목록 밖 키를 떨어뜨린다 · `scrubClan`).

### 9.35.6 클랜 방 안 킬내기 동의 · 스팀 연결 · 탈퇴 (클랜 역할 필수)

| 길 | 몸통 | 같은 동작 |
|---|---|---|
| `POST /api/student-portal/clan/killrace/consent` | `{ version, age14 }` | 킬내기 앱 계약 `docs/killrace-app-api.md` §4.1 |
| `POST /api/student-portal/clan/killrace/link` | `{ ign }` | 같은 문서 §4.2(대소문자 바로잡기 · `corrected` 포함) |
| `POST /api/student-portal/clan/killrace/leave` | 없음 | 같은 문서 §4.3 |

- 디스코드 번호는 **포털 세션의 `pid`** 에서만 얻는다(몸통에서 받지 않는다 · 몸통 허용 키 밖이면 400 `invalid_body`).
- 서버는 `killrace-members.cjs` 의 같은 함수를 부른다 — 동의 버전 · 만 14세 · 빈도 제한 · 오류 코드(`consent_outdated` · `under_14` · `consent_required` ·
  `ign_not_found` · `ign_ambiguous` · `account_taken` · `has_open_entry` · `busy` · `too_many`)가 킬내기 앱과 같다. 응답은 9.35.3 의 `clan.killrace` 모양.
- 여기서 동의 · 연결하면 킬내기 앱에서도 같은 회원이다(디스코드 번호가 같다) — 반대도 같다.

### 9.35.6a 🆕 킬내기 개인 기록 길 — `GET /api/killrace/career/:key` (경비 구현 · 공개 · 로그인 없음)

- **main 에 아직 없다**(10/10 검수 실측). 지금 있는 것은 전원 목록 `GET /api/killrace/career`(`killrace-career.cjs` `mount`) 하나다.
  모양은 킬내기 앱 계약 `docs/killrace-app-api.md` §8.3(조각 C · Draft #536)을 그대로 쓴다 — `{ key, ign, games, kills, damage, deaths, killsPerGame, damagePerGame, teamTopKills, sample, events, byEvent, minGames, updatedAt }` ·
  모양이 틀린 키 400 `bad_key` · 없는 키 404 `not_found` · 60초 기억.
- 전원 목록에서 한 사람을 찾지 않고 개인 길을 따로 둔다(지휘 판단 10/10 · 앱이 매번 전원을 받지 않게). 같은 집계 함수(`career`)를 쓴다 — 숫자가 목록과 갈리지 않는다.
- 9.35.4 `career` · 9.35.5 `items[].career` 도 이 길과 같은 함수 · 같은 키 이름이다.

### 9.35.7 수강생 앱 화면 (반장 · 절 번호대로)

| # | 화면 | 부르는 길 | 메모 |
|---|---|---|---|
| 1 | 앱 머리 **GmI · MRI ACADEMY** + 방 칩 「클랜」 「레슨」 | 9.35.3 `rooms` | 가진 방만 칩 · 하나뿐이면 칩 숨김 · 첫 화면 = 클랜만이면 클랜 · 레슨만이면 레슨 · 둘 다면 마지막에 본 방(기기 저장 · 실패해도 레슨) |
| 2 | 로그인 · `/pending` 문구 | — | 클랜원도 들어온다는 말로(제안 아래) · 홈 화면 아이콘 이름 · 스토어 이름은 오너 확인 뒤 |
| 3 | 클랜 홈 | 9.35.4 | 등급 · 티어 · 누적 · 다음 회차(신청 버튼 = 킬내기 앱으로) · 등록계 상태(미등록이면 「/등록계로 등록해 주세요」) |
| 4 | 내 킬내기 기록 | `GET /api/killrace/career/:key`(🆕 9.35.6a · 공개) | 키는 9.35.3 `clan.killrace.key` |
| 5 | 클랜원 목록 | 9.35.5 | 이어 읽기 · `me` 줄 강조 · `unknown` 안내 |
| 6 | 스팀 연결 · 동의 | 9.35.6 | 동의 글은 킬내기 앱과 같은 버전 · 연결 전 3 · 4 · 5 는 「스팀을 연결하면 기록이 보여요」 |
| 7 | 클랜원 전용 사람의 레슨 방 | 9.35.3 `lesson.state` · 종전 `POST /link-request` | `none` → 「레슨은 레벨 테스트부터 시작해요」 + 신청 창구 · 「이미 레슨 받고 있어요」(연결 신청) · `link_pending` → 「연결을 확인하고 있어요」 · `prospect` → 「레벨 테스트가 끝나면 열려요」 |
| 8 | 세션 쿠키 · 가드 | 9.35.1 `scope` | 쿠키에 `scope` 를 더해 레슨 화면 가드가 `member` 를 레슨 방 소개로 보낸다 · `lesson_required` · `clan_required` · `clan_check_unavailable` 처리 |

- 레슨 방의 지금 화면(홈 · 수업 · 예약 · 복기 · 설정)은 그대로다. 클랜 방은 아래 칸을 「클랜 · 기록 · 클랜원 · 설정」으로 바꿔 끼운다(설정은 두 방이 같은 화면).
- 클랜 방에는 판수 · 금액 · 결제 말이 한 줄도 없다. 클랜 방 색은 지금 앱 토큰 그대로(새 강조색 없음).
- 문구 제안(반장이 ui-copy 로 최종 · 한 줄 마침표 없음 · 금지어 없음):
  - 로그인 제목 「GmI · MRI」 · 한 줄 「디스코드로 들어오면 클랜 기록과 레슨이 한곳에 모여요」 · 버튼 「디스코드로 시작하기」
  - `clan_check_unavailable` 「디스코드에서 클랜 정보를 확인하고 있어요」 · 버튼 「다시 확인하기」
  - 레슨 방 소개(`none`) 「레슨은 레벨 테스트부터 시작해요」 · 칩 「레벨 테스트 신청하기」 · 「이미 레슨 받고 있어요」

### 9.35.8 안 바뀌는 것

- 레슨 길 응답 · 키 · 판수 · 금액 · 정산 · 계산식(`student` 세션) · 트레이너 앱 · 킬내기 앱(신청 · 드래프트 · 점수판 · 로그인 토큰) · 킬내기 참가 구분 판정(`kindOf`) · 등록계 명령.
- DB 표 · 칸 · 제약 · 함수 · env. 2단계(한 사람 여러 PUBG 계정 표)는 설계 문서 §7 초안 · 실행 보류.

### 9.35.9 시험 (경비 서버 PR · 가짜 DB · 가짜 길드)

- **경비가 구현할 때 볼 것** — `requireStudent` 가 두 벌이다(`student-portal.cjs` · `booking-api.cjs`). 둘 다 `scope !== "student"` 에 `account_link_pending` 을 낸다 →
  9.35.2 `lesson_required` 는 **두 곳 모두** 고친다(한 곳만 고치면 예약 길에서 `member` 세션이 `/pending` 으로 튕긴다).

- `/exchange` 표 여섯 칸 전부 · `member` 세션이 명부 연결 뒤 401 → 다시 exchange 하면 `student` · 역할이 빠지면 401.
- `member` 세션으로 레슨 길 전부 403 `lesson_required` · `student` 세션 레슨 길 응답이 이 PR 전과 같은지(스냅샷 비교).
- 길드 가입만 · 역할 없음 = `clan: false` · 봇 실패 = `null` + 기억 안 함 · 등급 G > m > I.
- 클랜 길 응답에 `discordId` · `accountId` · 수강생 id · 이름 · 판수 · 금액 키가 없다(키 목록 비교) · 목록은 동의 · 연결 + 역할인 사람만.
- 클랜 방 동의 · 연결이 킬내기 회원 표 한 줄을 같이 쓴다(킬내기 앱으로 읽어도 같은 회원).

### 9.35.10 계약 한 줄 (반장)

- `POST /exchange` → `{ sid, scope }` · `scope: "member"` = 클랜 방만 · 레슨 길은 403 `lesson_required` · 새 오류 `clan_required` · `clan_check_unavailable`.
- `GET /me` → `rooms` · `lesson.state` · `clan{ grade, killrace, registry }` · `GET /clan/home` · `GET /clan/members`(이어 읽기) · `POST /clan/killrace/consent|link|leave` · 🆕 `GET /api/killrace/career/:key`(개인 기록 · 9.35.6a).
- 앱 머리 「GmI · MRI ACADEMY」 + 방 칩 · 클랜 방 아래 칸 「클랜 · 기록 · 클랜원 · 설정」 · 숫자는 서버 값만.

## 9.36 수강생 수업 목록 — 「이전 기록 정리」 줄 표지 `bulk` (2026-10-13 · 오너 「돌려」 · 지휘 주문) · **서버 반영(이 PR · DDL 없음)**

수강생 #63 이 수업 목록에서 9/10 「21판」 한 줄(일괄 등록)을 보고 「항상 5판 빠지다가 갑자기 20판」이라 오류로 오해했다. 같은 성격의 줄(7/19 시트 이관 개시잔액 · 소급 일괄 등록)이 다른 수강생에게도 있다.
**판수 · 잔여 · 합계 · 정렬은 바꾸지 않는다** — 그 줄이 「한 번 수업」이 아니라는 표지만 더한다.

### 9.36.1 응답

`GET /api/student-portal/sessions` 의 `sessions[]` 각 줄에 `bulk`(불리언) 하나가 붙는다. 다른 키 · 값은 그대로다.

| 판정(둘 중 하나면 `true`) | 이유 |
|---|---|
| 그 줄을 넣은 곳이 시트 이관 개시잔액(`seed`) | 7/19 이관 때 남은 판을 한 줄로 넣었다 — 판수 크기와 상관없이 수업이 아니다 |
| 그 줄의 판수가 **10판 초과** | 개인 레슨 2시간 = 10판이 한 번 수업의 상한이다. 그보다 큰 줄은 여러 번을 몰아 적은 것이다 |

- 판정은 **같은 날 정정을 접기 전 원래 줄 값**으로 한다(정정으로 판수가 줄어도 표지는 그대로).
- 넣은 곳 · 메모 원문은 지금처럼 **응답에 싣지 않는다**(응답 가드 그대로) — 화면은 `bulk` 만 본다.
- 10/13 실측: 해당 줄 68개(시트 이관 54 · 트레이너 디스코드 등록 10판 초과 10 · 오너 일괄 4) · #63 은 9/10 21판 줄만 `true`(9/19 10판 · 나머지 5~7판은 `false`).

### 9.36.2 화면(반장)

- `bulk: true` 줄 = 회색 칩 **「이전 기록 정리」** + 판수 옆 보조 문구 **「한 번 수업 아님」**. 강조색(골드)은 쓰지 않는다.
- 그 줄은 **복기 쓰기 버튼을 숨긴다**(쓸 수업이 아니다). 이미 있는 복기 표시는 그대로.
- 판수 숫자 · 잔여 · 합계는 서버 값 그대로 — 앱이 이 줄을 빼고 다시 계산하지 않는다(§9.27).

### 9.36.3 시험

`scripts/lesson-edit.test.cjs` — 21판(일괄) `true` · 10판 `false` · seed 5판 `true` · 기존 줄 `false` · 모든 줄 불리언 · 응답에 넣은 곳 · 메모 원문 없음 · 판수 내역 잔액 그대로.

## 9.37 트레이너 일 줄이기 — 「한 줄 예약 + 끝났나요 벨 한 번」 · 신규 자동 안내 (2026-10-14 · 오너 결정 · 지휘 주문) · **계약(이 PR) · A · B = 트레이너봇 세션 · C = 경비**

> 현태 「앱 쓰니까 일이 더 많아졌다」 · 9/28 뒤 현태 칸 150개 중 예약 13개(9%) — 칸을 열어 두고 결국 DM 으로 다시 잡는 이중 일.
> 오너(10/14): 「최종결론은 트레이너들이 일(신경쓸것) 하는 게 적어져야한다」. 트레이너는 **DM 으로 시간 맞춘 뒤 디스코드에 한 줄** +
> **수업 끝나면 봇이 묻는 버튼 한 번**만 한다. 앱은 안 열어도 된다. **판수 · 금액 계산식 · 잠금월 · 기존 데이터는 그대로**(기존 길만 다시 쓴다).

### 9.37.1 A. 한 줄 예약 — 확인 카드를 눌러야만 바뀐다

| 단계 | 내용 |
|---|---|
| 입력 | 트레이너가 전용 채널(새 env `TRAINER_BOOK_CHANNEL_ID`) 또는 `/수업잡기` 에 한 줄 — 「금 9시 길동 2시간」 |
| 해석 | `CLAUDE_KEY`(있음)로 날짜 · 시각 · 수강생 · 길이를 뽑는다. **날짜 · 시각은 KST 로 읽는다**(「금 9시」 = 이번 금요일 KST). 오전/오후가 애매하면(「9시」) 카드에서 [오전 9:00] [오후 9:00] 중 고르게 하고 짐작해 저장하지 않는다. 실패하거나 모자라면 **슬래시 명령 폴백** `/수업잡기 수강생(자동완성 · 내 범위 §3) 날짜 시각 길이(1시간 · 1시간 30분 · 2시간 · 2시간 30분 · 3시간)` |
| 확인 카드(**필수**) | 「10/17(금) 21:00~23:00 · 길동 · 2시간(10판) [저장] [수정]」 — 판수는 서버가 §9.11 `personalLengths` 로 채운다(봇 · 모델이 계산하지 않는다). 버튼 없이는 **아무것도 안 바뀐다** |
| 고르기 | 같은 이름 여럿 · 내 범위 밖 · 이름 못 찾음 → 후보 버튼(이름 · 담당 · #번호) 또는 「원장에게」 |
| 저장 | **기존 길 그대로** — ① 먼저 확인: 그 트레이너 판수 잔여(§41 · 그 길이 판수 이상) · 마감(시작 시각 전) · 겹치는 칸. 막히면 칸을 열지 않고 카드에 오류 문장 ② `open_trainer_slots`(개인 · 정원 1 · 그 길이) → `book_slot`(트레이너 대신 넣기 §9.4 와 같은 함수 · 선차감 · 잔여 게이트) ③ 그래도 `book_slot` 이 실패하면(사이에 잔여가 바뀐 경우 등) **방금 연 칸 전부를 기존 닫기 길(`cancel_slot`)로 하나씩 닫는다** — `open_trainer_slots` 는 길이만큼 30분 칸을 여러 개 열고 `{ created, firstId, durationMin }` 만 돌려준다(id 목록 없음). **`firstId` 부터 번호를 이어 세지 않는다** — 칸 번호는 전 트레이너 공용이라 사이에 남의 칸이 끼면 그 칸을 닫게 된다. 그래서 **그 트레이너 · 그 시작~끝 시각 범위의 예약 없는 개인 칸(`open`)을 다시 찾아** 모두 닫는다 — 빈 칸이 수강생 앱에 「예약 가능」으로 남지 않게. 일부가 안 닫히면(닫기 실패) 남은 칸 id 를 카드와 처리 대기(§9.34 · 운영진 알림)에 적고 자동 재시도하지 않는다. **새 표 · DDL 없음** |
| 수강생 쪽 | 기존 예약과 똑같이 앱에 보이고 §9.6 「배정됨」 DM 이 그대로 간다 |

- 오류는 기존 코드 그대로 카드에 문장으로: `slot_taken`(그 시간 이미 칸 있음 — 그 칸에 넣을지 고르기) · `insufficient_games`(판수 부족 — 「결제 안내 먼저」) · `booking_closed`.
- **마감 = 시작 시각까지**(지휘 판단 10/14 · 판수 · 금액 계산 무관). 3시간 마감은 수강생이 직전에 취소해 트레이너 시간을 날리는 걸 막는 장치다.
  트레이너가 DM 으로 이미 합의한 시간을 적는 건 우회가 아니라 기록이라 예외로 둔다. **수강생 본인 예약 마감(3시간 전)은 그대로**이고,
  취소 · 노쇼 판수 규칙(늦은 취소 −3 · 노쇼 −5 · §9.18 · 면제 §9.26.4)도 그대로 걸린다. 시작 시각이 지난 수업은 아래 줄대로 기록으로 돌린다.
  - DB: 3시간 검사는 `book_slot` 함수 안에 있다(`slot_start - now() < 3 hours` → `booking_closed`). 트레이너 길만 시작 시각 마감으로 하려면
    함수 수정(기존 함수 바꿈 = 오너 OK 대상) 또는 트레이너 길 전용 새 함수(더하기만) 중 하나 — 구현 PR 에서 고르고 그 PR 에 적는다.
- **트레이너 대신 넣기는 3시간 안 그룹 허용**(2026-10-17 · 오너 「수업 3시간 안으로 남은 그룹 수업을 트레이너가 대신 넣는 것, 열까?」 → 「트레이너는 열기」).
  그룹(관전형 · 참여형) 칸도 `untilStart: true` 면 `book_slot_trainer` 로 시작 시각까지 넣는다. 판수 규칙은 그대로(선차감 0 · 끝난 뒤 진행한 판만큼 §42 · 잔여 1판 이상 게이트 · 정원).
  **수강생 본인 예약(앱 `book_slot`)은 3시간 전 마감 그대로**, 상담 칸은 예외 없음. 서버 한 줄(`booking-api.cjs` 마감 예외 칸 종류) · DDL 없음(§83 함수가 이미 그룹 길을 갖고 있다).
- 지난 시각 판정도 KST 기준이다(서버 시계 now() 와 KST 로 읽은 시작 시각 비교).
- 이미 끝난 수업(지난 시각)은 예약이 아니라 §9.9 수업 기록하기로 돌린다(카드가 「지난 수업이에요 · 기록으로 넣을게요」).
- 같은 한 줄을 두 번 보내도 같은 칸 · 같은 예약이면 하나만(저장 버튼 멱등 · 카드 id 로 한 번).
- 저장이 실패하면 **자동 재시도 금지** — 카드에 오류 문장만 남기고 다시 보내지 않는다(B 와 같은 식 · 중복 칸 · 중복 차감 방지). 다시 하려면 트레이너가 카드를 새로 띄운다.

### 9.37.1a `/수업잡기` = 클릭 카드 (2026-10-16 갱신 · 오너 실사용 「이것도 너무 불편한거같긴해」 · 지휘 판단 「타이핑 0 · 클릭만」)

- 명령에 **칸이 없다.** 실행하면 본인에게만 보이는 카드 하나 — 위 표의 「입력 · 해석」 줄 중 명령 칸(수강생 · 날짜 · 시각 · 길이 · 한줄)은 이것으로 바뀐다.
  한 줄 입력은 채널(`TRAINER_BOOK_CHANNEL_ID`)에만 남는다(해석 규칙은 위 그대로 · 요일 낱말 · 「~ 끝 시각」은 이름에서 뺀다).
- 카드 다섯 줄: ① 수강생 드롭다운(내 범위 · **원장은 직강 진행 중인 수강생 포함** · 최근 수업 순 25명 · 넘으면 「나머지 n명은 앱에서」)
  ② 날짜 드롭다운(오늘 · 내일 · 그 뒤 12일) ③ 시각 드롭다운(오전 10시 ~ 다음날 새벽 2시 · 자정 뒤는 「(다음날)」) ④ 길이 버튼(1시간 ~ 3시간)
  ⑤ [정각] [30분] [저장] [취소]. 고를 때마다 카드 둘째 줄이 「10/20(화) 13:00~16:00 · 길동님 · 3시간(15판)」으로 채워지고, 다 고르기 전엔 [저장]이 꺼져 있다(이 줄이 확인 카드다).
- **직강 수강생**(원장): 길이 3시간 고정(버튼 꺼짐) · 줄 끝 「직강 · 회차는 출석 때 빠져요」 · [저장] = 그 시각 원장 직강 칸에 넣기(없으면 3시간 직강 칸을 열고 넣는다 · 넣기가 막히면 **방금 연 칸만** 닫는다) · 진행 중 직강이 둘이면 「앱에서 강의를 골라」.
- 저장 · 실패 · 재시도 없음 · 지난 시각 → 기록 카드는 위 9.37.1 그대로.
- 등록: 이미 등록된 옛 `/수업잡기`(칸 5개)는 기동 때 새 정의로 고쳐 쓴다.

### 9.37.1b `/수업잡기` 그룹 (2026-10-17 · 현태 요청 「그룹은 앱으로 잡을까요?」 · 오너 「그룹도 할 수 있도록」 · 지휘 주문)

**새 규칙 없음 — 앱 그룹 칸 모델 그대로.** 봇은 앱이 쓰는 두 라우트(`POST /slots` 그룹 칸 열기 · `POST /slots/:id/bookings` 대신 넣기)를
같은 값으로 부른다. 판수 · 정원 · 수강생 앱 표시 · 끝난 뒤 처리는 앱에서 그룹 칸을 연 것과 글자 그대로 같다.

1. `/수업잡기` 첫 카드 = 「어떤 수업이에요?」 [개인] [그룹 관전형] [그룹 참여형] [취소]. [개인] = §9.37.1a 카드 그대로.
2. 그룹을 누르면 「정원」 드롭다운(2~8명 · `POST /slots` 정원 상한 8) → 그룹 카드:
   수강생 드롭다운(**여러 명** · 최대 = 정원 · 내 범위 · 최근 수업 순 25명) · 날짜 · 시각 · 길이 5개(1시간~3시간) · [정각][30분][저장][취소].
   요약 줄 「10/20(화) 20:00~22:00 · 그룹 관전형 · 길동님 · 철수님 · 정원 3명 · 2시간」 + 「판수는 미리 빠지지 않고 수업이 끝난 뒤 진행한 판만큼 빠져요」.
   30분 그룹은 카드에 없다(버튼 한 줄 5개 한도) — 앱에서.
3. [저장]: **칸을 열기 전에** 막는다 — 지난 시각(「지난 그룹 수업은 앱에서 기록해 주세요」) · 시작 3시간 안은 마감 예외(§83)가 없을 때만(아래 ※) · 내 다른 칸과 겹침 ·
   남은 판수 0 인 수강생(앱 `book_slot` 의 그룹 판수 게이트 = 잔여 1판 이상과 같은 판정 · 이름을 적어 알림).
   → `POST /slots { startAt, durationMin, lessonType: "spectate"|"participate", capacity }` 칸 하나 → 고른 수강생마다 `POST /slots/:id/bookings { studentId, untilStart: true }`
   (길이 없음 · 마감 예외(§83)가 있으면 개인과 같이 늘 `untilStart` = `book_slot_trainer` 그룹 길 · **선차감 0** · 재시도 없음).
4. 결과: 「저장했어요 · {when} · 그룹 관전형 · 정원 3명 · 길동님 · 철수님 · 남은 1자리는 앱에서 잡을 수 있어요」 + 판수 안내 줄.
   일부만 들어가면 칸은 그대로 두고 「못 넣은 수강생: 철수님(남은 판수가 모자라요 …)」. 아무도 못 넣었으면 **방금 연 그 칸만** 닫는다(예약 0 이라 수강생 DM 없음).
5. 수강생 쪽: 넣은 사람마다 기존 「배정됨」 DM(「판수는 수업 후에 차감돼요」) · 앱 예약 탭에 그 그룹 칸(내 예약) · **남은 자리는 다른 수강생이 앱에서 참여**(기존 그룹 칸 그대로).
6. 끝난 뒤: 앱 그룹 「완료」(진행 판수 입력 · §42) 그대로. 「끝났나요」 벨(§9.37.2)은 개인만 — 그룹은 벨이 묻지 않는다.

※ **시작 3시간 안 그룹 = 연다**(2026-10-17 · 오너 「트레이너는 열기」 · §9.37.1 「트레이너 대신 넣기는 3시간 안 그룹 허용」).
라우트가 `untilStart` 를 개인 · 그룹 칸에 받고(상담은 아님), 봇은 개인과 같이 마감 예외(§83)가 DB 에 있으면 늘 `untilStart` 로 넣는다 — 시작 시각까지.
§83 이 없으면(캐시 판정) 3시간 안은 칸을 열기 전에 막고 「이 시각은 지금 잡을 수 없어요 …」. 수강생 본인 예약(앱)은 3시간 전 마감 그대로 · 판수 규칙 변화 없음 · DDL 없음.

- 봇이 연 칸을 못 닫으면 원장 알림에 무엇을 하다가 남은 칸인지 적는다 — 「한 줄 예약 … 빈 개인 칸」 · 「그룹 잡기 … 빈 그룹 칸」 · 「직강 옮기기 … 빈 직강 칸」(검수 메모 10/17).

### 9.37.2 B. 「끝났나요」 벨 — 버튼 한 번 · 자동 차감 없음

> **2026-10-18 — 개인 레슨은 §9.39(자동 완료 + 예외만)가 이 절을 대신한다.** 아래 표는 §9.39 가 켜지기 전 동작이다.

| 때 | 동작 |
|---|---|
| 끝난 시각(§9.34 정의) **+10분** | 담당 트레이너 **DM**(오너 OK 10/14 · 트레이너 본인 업무 알림)에 카드: 「길동 2시간 수업 끝났나요? [끝났어요] [시간 바뀜] [노쇼]」 |
| [끝났어요] | `POST /bookings/:id/complete` 와 같은 서버 함수(§9.1 · 개인은 예약 판수 그대로) |
| [시간 바뀜] | 길이 고르기(§9.11 길이) → 그 판수로 같은 완료 함수(`games`) |
| [노쇼] | `POST /bookings/:id/no-show` 와 같은 함수(선차감 그대로 소진 · 오너 판정 9/4) |
| 답 없음 3시간 | **한 번만** 다시 묻는다 |
| 그래도 없음 | 아무것도 하지 않는다 — §9.34 「닫지 않은 수업」(앱 첫 화면 · 아침 채널)에 그대로 남는다. **자동 차감 금지** |

- 그룹 · 직강 · 레벨 테스트 칸은 벨 대상이 아니다(판수 입력 · 출석 · 마침은 앱에서). 1차는 **개인 레슨만**.
- 버튼은 **멱등** — 두 번 눌러도 한 번만(완료 함수가 `already_recorded` 로 막는다 · 카드는 첫 결과로 바뀐다).
  이미 닫힌 예약(노쇼 · 다른 길로 완료)에 다시 누르면 `resolve_booking` 이 `not_found` 를 준다(판수 이중 차감 없음). 카드는 `not_found` · `already_recorded` 둘 다 **「이미 처리됐어요」** 로 보인다. 실패 메시지가 뜨면 **자동 재시도 금지**(중복 차감 이력) — 카드에 「처리 대기에서 다시 볼게요」만.
- DM 실패(차단 등)면 그 예약은 §9.34 처리 대기로만 남는다(다른 사람에게 보내지 않는다).
- 물은 기록 = `ops_state` `trainer-bell` 한 줄(예약 번호 → 처음 · 다시 물은 시각 · 7일 지나면 지움) — **DDL 없음**.

### 9.37.3 C. 신규 자동 안내 — 결제 승인 직후 DM 한 번

> **오너 OK(10/14)** — 결제 승인 → 자동 안내 DM 이 들어간 「한 줄 + 벨 한 번」 안을 승인한 답: 「만드는데 1~2주안걸려 오늘안에끝낸다 이거우선으로 시작하자」

- **때**: 입금 신청이 승인(`payment_requests` approved → §18d 편입)된 직후 · 레슨 · 세트 · 강의(레벨 테스트 제외).
- **대상**: 그 수강생이 **아직 앱에 연결 안 됨**(`students.discord_id` 없음) · 이 안내를 받은 적 없음(`ops_state` `welcome:sent` · 한 사람 한 번).
- **디스코드 계정 찾기**: ① 신청 창구 신청서(`intake_applications.discord_id` · 그 수강생 번호) → ② 대기 중 연결 신청(§9.32.6 과 같은 이름 규칙 · 한 명일 때만).
  - 찾으면 → 그 계정에 **안내 DM 1회**(아래 문안).
  - 못 찾으면 → 담당 트레이너(직원 명부 디스코드)에게 「길동님 앱 안내문이에요 · 수강생 DM 에 붙여 주세요」 + 같은 문안 한 덩어리. 수강생에게 먼저 DM 하지 않는다.
- 연결 신청이 들어오면 §9.32.6(카드 다시 올리기 · `/연결승인` 뒤 닫기)으로 이어진다.
- 문안(오너 확인 톤 그대로 · `○○` = 명부 이름 · 영상 링크 자리는 비워 둔다):

```
○○님, MRI 아카데미 수강생 앱 안내드려요

■ 앱 들어가기
app.mriacademy.gg 에 들어가서 「Discord로 로그인」을 눌러 주세요. 수강 등록 때 쓴 디스코드 계정으로 들어오시면 돼요

■ 처음 한 번만 연결 신청
로그인 후 안내대로 이름을 적어 신청해 주세요. 원장이 확인하고 열어 드려요

■ 앱에서 볼 수 있는 것
남은 판수와 수업 기록을 언제든 볼 수 있어요. 수업 일정은 지금처럼 트레이너와 디엠으로 맞추시면 돼요

막히는 곳이 있으면 이 디엠으로 편하게 말씀해 주세요, ○○님
```

- 기록: `admin_audit` `student.welcome_dm`(대상 · 보낸 길 dm/trainer · 성공 여부) · 계좌 · 금액은 싣지 않는다.

### 9.37.4 누가 무엇을 · env

| 조각 | 담당 | 새 env(이름만 · 값은 오너) |
|---|---|---|
| A 한 줄 예약 | 트레이너봇 세션 | `TRAINER_BOOK_CHANNEL_ID`(선택 · 없으면 `/수업잡기` 만) |
| B 끝났나요 벨 | 트레이너봇 세션 | 없음 |
| C 신규 자동 안내 | 경비 | 없음 |
| 앱 예약 안내판(§9.37.5) | 트레이너봇 세션 | `STUDENT_BOOK_GUIDE_CHANNEL_ID`(선택 · 없으면 꺼짐) |

- 봇 파일(`server.js`) 겹침: C 는 입금 승인 처리 뒤 한 줄 + 새 모듈 `welcome-guide.cjs`. A · B 는 새 모듈로 붙이고 같은 줄을 만지면 지휘에게 먼저.
- 시험(구현 PR): A 확인 카드 없이 쓰기 0 · 2시간 예약 넣기 실패 → 그 4칸 모두 닫힘 · 사이에 낀 남의 칸은 안 닫힘 · 판수 서버 계산 · 동명이인 고르기 · 시작 시각 마감(시작 전 저장 · 지나면 기록으로) · 수강생 본인 예약 3시간 마감 그대로 / B 멱등 · 다시 묻기 1번 · 무응답 자동 차감 0 · 개인만 /
  C 연결된 사람 · 이미 받은 사람 제외 · 계정 찾기 순서 · 못 찾으면 트레이너 몫 · 레벨 테스트 제외.

### 9.37.5 앱 예약 안내판 — 수강생 채널 #앱예약-안내 (2026-10-16 오너 결정 「앱 예약 안내판」)

MRI ACADEMY 「레슨 관리」의 채널이 둘로 나뉘었다: **#수업잡기-트레이너**(트레이너 전용 · `TRAINER_BOOK_CHANNEL_ID` · §9.37.1 한 줄 예약)
와 **#앱예약-안내**(보이는 역할: 관리자 · 매니저 · GmI 트레이너 · 수강생 · 레슨생). #앱예약-안내는 **예약을 받지 않는다** — 9/28
「수업 일은 앱으로 일원화」 그대로. 봇은 그 채널에 수강생이 쓴 글에 **답글 한 번**만 단다(`book-guide.cjs`).

- 답글: 「수업 예약은 앱 「예약」 탭에서 해요 📅」 · `https://app.mriacademy.gg/booking` · (채널에 고정 메시지가 있을 때만)
  「사용법 영상은 이 채널 고정 메시지에 있어요」 · 「막히면 담당 트레이너에게 편하게 물어보세요」. 이모지 1 · 느낌표 0.
- 답하지 않는 글: 봇 · 시스템 글 · staff 표에 있는 사람(트레이너 · 원장) · `MRI_OWNER_ID` · `OWNER_DISCORD_IDS` · `STAFF_DISCORD_IDS` ·
  「메시지 관리」 권한이 있는 사람(관리자 · 매니저) · staff 조회가 실패한 경우(모르면 답하지 않는다).
- 같은 사람에게는 **10분에 한 번**(메모리 · 재기동하면 처음부터). 연달아 온 글 두 개에도 한 번.
- **수강생 글은 지우지 않는다**(삭제 자동화 금지). DB · 판수 쓰기 없음. 쓰는 것은 답글 하나.
- env `STUDENT_BOOK_GUIDE_CHANNEL_ID`(값은 오너 · 없으면 꺼짐). 부팅 때 `[book-guide] 앱 예약 안내판 · #채널 (서버) · 권한 OK|권한 부족: …` 한 줄.
- 고정 안내 글(사용법 영상)은 영상이 나온 뒤 지휘가 문안을 준다 — 봇이 고정할지 오너가 올릴지는 그때 정한다. 고정 글이 생기면 답글에 영상 줄이 저절로 붙는다(10분 캐시).

## 9.38 수업 바꾸기 · 취소 — `/수업변경` · `/수업취소` (2026-10-16 · 오너 OK 10/16 · 지휘 주문 · 트레이너봇) · **계약 + 서버 + DDL §84(더하기만)**

> 오너 원문(10/16): 「이렇게 변동된 게 있을 때 좀 간편하게 취소하는 방법」 → 3시간 안 변경은 「트레이너가 골라」(두 버튼 · 고른 사유 기록 · 원장 DM 한 줄).
> 지금은 트레이너가 예약 하나만 옮기거나 취소할 길이 없다 — 칸 닫기(`DELETE /slots/:id`)는 그 칸의 예약을 통째로 지우고 남은 칸을 다시 열며,
> 직강 칸이면 반 전체가 닫힌다. 수강생 취소(`cancel_booking`)는 3시간 전까지만이다. 이 절은 **예약 한 건**을 옮기거나 취소하는 길이다.

### 9.38.1 대상 · 「3시간 안」

- **내 예약**(그 칸 트레이너 = 나 · 머리 줄) 중 「예약됨」(`booked`) · **시작 전**. 종류는 **개인 레슨 · 직강**(직강은 원장 칸이라 원장만).
  그룹 · 관전 · 상담 · 레벨 테스트는 이번에 빼고 앱으로.
- 「3시간 안」 = **원래 수업 시작**까지 3시간 미만(서버 시계 · DB 함수가 판정). 시작이 지난 예약은 바꾸거나 취소하지 않는다(벨 · 앱 · 원장 휴강 §9.31).
- 직강은 3시간 안이어도 **사유 버튼이 없다** — 원장 본인 칸이고 판수가 아니라 회차라서 −3 이 없다(회차는 출석으로만 빠진다 · 변화 없음).

### 9.38.2 봇 — 클릭만(§9.37.1a 와 같은 카드 · 본인에게만 보임)

**`/수업취소`** · **`/수업변경`** — 칸 없음. 첫 카드 = **내 다가오는 예약** 고르기(`GET /slots?days=15` 의 내 칸 예약 중 위 대상 · 빠른 순 25건 ·
「10/17(금) 21:00~23:00 · 길동님 · 2시간」 · 설명 「개인」/「직강」). 없으면 「다가오는 예약이 없어요」.

| 명령 | 고른 뒤 | 3시간 밖 | 3시간 안(개인) |
|---|---|---|---|
| `/수업취소` | 「10/17(금) 21:00~23:00 · 길동님 · 2시간 수업을 취소할까요?」 | [취소하기] [그만두기] | 「시작 3시간 안이에요. 어느 쪽인지 골라 주세요」 + [사전 합의 · 차감 없음] [수강생 사정 · 3판] [그만두기] |
| `/수업변경` | §9.37.1a 와 같은 날짜 · 시각 · 길이 · 정각/30분 칸(원래 값이 골라져 있음 · 직강은 길이 잠김) + 맨 위 「10/17(금) 21:00 → 10/18(토) 20:00~22:00 · 길동님 · 2시간(10판)」 | [바꾸기](바뀐 게 없으면 잠김) [그만두기] | 위 줄 + 두 사유 버튼 + [그만두기] |

- 새 시각이 지났으면 막는다(「지난 시각이에요 · 다시 골라 주세요」). 새 수업 마감 = 새 시작 시각(§83 과 같다).
- 결과 줄: 「바꿨어요 · 10/17(금) 21:00 → 10/18(토) 20:00~22:00 · 길동님」 · 「취소했어요 · 10/17(금) 21:00 · 길동님 · 10판 돌아왔어요」 ·
  수강생 사정이면 끝에 「 · 늦은 변경 3판 빠졌어요」(취소면 「늦은 취소」). 실패하면 아무것도 안 바뀐다 — 서버 오류 문구 그대로(§9.37 errText) · **재시도 없음**.
- 직강 옮기기: 새 시각에 내 직강 칸이 없으면 봇이 `POST /slots`(직강 · 180분)로 먼저 열고, 옮기기가 실패하면 **방금 연 그 칸만** 닫는다(§9.37.1a saveCourse 와 같다).
- 카드는 한 번만 — 저장 · 취소를 누르면 카드가 닫히고(두 번 눌러도 한 번) 버튼이 사라진다.

### 9.38.3 서버 라우트

```
POST /api/trainer-portal/bookings/:id/cancel   { "late"?: "agreed" | "student" }
POST /api/trainer-portal/bookings/:id/move     { "startAt": "ISO", "durationMin"?: 120, "late"?: "agreed" | "student" }
→ cancel 200 { "cancelled": true, "gamesRestored": 10, "late": null | "agreed" | "student", "lateCharged": 0 | 3, "remainingAfter": 20 | null }
→ move   200 { "bookingId": "…(새)", "gamesHeld": 10, "late": …, "lateCharged": 0 | 3, "remainingAfter": 20 | null, "unitsLeft": … (직강) }
```

- `:id` = `GET /slots` 의 `bookings[].id`(머리 줄). `late` 는 **3시간 안일 때만 필수**(개인) — 3시간 안인데 없으면 400 `late_reason_required` ·
  3시간 밖인데 있으면 400 `late_not_allowed` · 직강에 오면 400 `invalid_body`. 3시간 판정은 DB 함수가 한다(카드를 띄운 뒤 3시간 선을 넘으면
  `late_reason_required` 가 오고 봇은 사유 버튼 카드로 바꿔 다시 보여 준다).
- `move` 개인: `durationMin` 없으면 원래 길이 · 길이표(§9.11) 밖이면 400. 새 칸은 **함수 안에서** 연다(옛 칸을 닫은 뒤라 30분만 미루는 이동도 겹치지 않는다).
  새 시각에 내 다른 칸이 살아 있으면 409 `slot_taken`. `move` 직강: `durationMin` 을 보내면 400 · 새 시각의 내 직강 칸(열림)이 없으면 409 `no_course_slot`.
- 오류: 404 `not_found`(내 칸 예약 아님 · 이미 닫힘 · 꼬리 줄 · 그룹/상담) · 409 `already_started` · 새 예약 쪽은 `book_slot_trainer` · `book_course_slot`
  코드 그대로(`insufficient_games` · `slot_taken` · `booking_closed` · `no_units_left` …) · 409 `same_time`(옮길 시각 · 길이가 그대로).
- **한 번에** — 옛 예약 닫기 · 새 칸 열기 · 새 예약 · 늦은 변경 −3 이 DB 함수 하나(§84) 안에서 같이 되거나 같이 안 된다. 실패하면 옛 예약 그대로.
  옛 예약에 잡아 둔 판수는 새 예약 판정 전에 풀린다(같은 길이로 옮기는데 판수 부족으로 막히지 않게).
- **칸**: 개인 예약이 쓰던 30분 칸은 **닫는다**(`cancelled`) — 다시 열어 두면 수강생 앱에 빈 칸으로 뜬다. 다시 열려면 앱 「다시 열기」.
  직강 칸은 반 칸이라 **다른 예약이 남아 있으면 그대로**, 비게 되고 출석 기록도 없으면 닫는다.
- **「수강생 사정 · 3판」** = 늦은 취소 −3(§9.18 고정값 · 약관 그대로)을 같은 함수 안에서 `games_adjust_requests`(kind `late_cancel` ·
  사유 「늦은 변경(트레이너봇)」/「늦은 취소(트레이너봇)」 · `played_at` = 원래 수업 KST 날짜와 오늘 KST 중 이른 날) 한 줄 + `decide_games_adjustment(…, 'direct')`
  로 바로 반영한다. §9.10 의 「그날 예약이 있으면 예약 카드에서」(`booking_exists`) 막기는 이 길에선 없다 — 그 예약이 바로 이 예약이고 같은 함수 안에서 닫힌다.
  같은 수강생 · 같은 날 · 같은 트레이너의 대기 −3 이 이미 있으면(`uq_gar_pending`) 409 `request_pending` 으로 전체가 안 바뀐다.
- **「사전 합의 · 차감 없음」** = 판수 변화 없음. 사유는 아래 기록 · 원장 DM 으로 남는다(§63 면제 줄은 운영 DB 에 아직 없어 쓰지 않는다 · 실측 10/16).
- 기록: `admin_audit` `booking.trainer_cancel` · `booking.trainer_move`(옛 예약 · 새 예약 · 옛/새 시각 · 길이 · 3시간 안 여부 · `late` · −3 요청 번호). 기록 실패는 로그만.
- **원장 DM 한 줄**(3시간 안 · 트레이너가 한 것만 · 원장 본인 것은 안 보냄): 「[트레이너봇] 3시간 안 변경 — 현태 · #12 · 10/17 21:00 → 10/18 20:00 · 사전 합의(차감 없음)」 /
  「… 취소 · 수강생 사정(늦은 취소 3판)」. 수강생은 #번호로만.
- **수강생 DM**(기존 「배정됨」 · 「취소됨」 자리 · 돈 문구라 이모지 없이):
  - 옮김: 「수업 시간이 바뀌었어요 — 10/17(금) 21:00 → 10/18(토) 20:00 · 진행 현태」
  - 취소: 「수업이 취소됐어요 — 10/17(금) 21:00 · 잡아 둔 판수는 돌아왔어요」(직강은 「직강 남은 회차는 그대로예요」)
  - 수강생 사정이면 한 줄 더: 「시작 3시간 안 변경이라 약관대로 3판이 빠졌어요」(취소면 「취소」) · 「궁금한 건 담당 트레이너에게 물어보세요」
  - 담당 트레이너가 진행과 다르면 담당에게도 한 줄(§ notifyBooking 과 같은 규칙).

### 9.38.4 DDL §84 (더하기만 · 경비 실행 · `supabase_admin_panel.sql` §84)

- `trainer_cancel_booking(p_trainer_id, p_booking_id, p_late text)` · `trainer_move_booking(p_trainer_id, p_booking_id, p_new_start timestamptz, p_duration_min int, p_late text)`.
- 둘 다 머리 줄 `for update` → 판정(위 오류) → 안쪽 블록에서 닫기 · (옮기기: 새 칸 열기 `open_trainer_slots` · 넣기 `book_slot_trainer` / `book_course_slot`) ·
  (수강생 사정: −3 요청 + `decide_games_adjustment` direct) → 하나라도 오류면 블록 전체를 되돌리고 그 코드를 돌려준다.
- `execute` 는 `service_role` 만(public · anon · authenticated 회수). 기존 표 · 칸 · 제약 · 함수 변경 없음.

### 9.38.5 시험

- 3시간 밖 = 사유 없음 · 3시간 안(개인) = 사유 필수 · 「수강생 사정」만 −3 · 직강은 사유 없음 · 시작 지난 예약 · 남의 예약 · 꼬리 줄 · 그룹 거절 ·
  옮기기 실패(겹침 · 판수 부족) 시 옛 예약 그대로 · 30분 미루기(옛 칸과 겹치는 이동) 성공 · 직강 칸 없음 → 봇이 연 칸만 닫기 · 버튼 두 번 = 한 번 ·
  실패 재시도 없음 · 원장 DM 은 3시간 안 · 트레이너 것만 · 수강생 DM 문구 · 시험은 가짜 DB(실제 예약 · 차감 0).

## 9.39 개인 레슨 자동 완료 + 예외만 신고 (2026-10-18 · 오너 OK 「1 개인: 자동 완료 + 예외만」 · 판수 · 정산 규칙 변경 OK · 지휘 주문) · **계약만 · 구현 전 · DDL §86(기존 함수 교체 · 오너 OK 10/18)**

> 배경(10/17 · 10/18): 아침 「닫지 않은 수업」 알림(§9.34.2)이 같은 3건으로 매일 반복됐다(10/14 건까지 남음). 트레이너가 닫는 일을 안 하는 구조라
> 독촉을 늘려도 그대로다. 방향을 뒤집는다 — **개인 레슨은 기본 = 완료**, 트레이너는 다를 때만 누른다.
> 오너 원문(10/18): 「각 트레이너들한테 디엠이 가도록 해야할거같은데 그전에 근본적으로 트레이너들이 저작업을 안 하는 방향성」 → 선택 「1 개인: 자동 완료 + 예외만」.

**§9.37.2 「끝났나요」 벨과의 관계** — 이 절이 개인 레슨에서 §9.37.2 를 **대신한다**. 같은 DM 카드 · 같은 서버 함수 · 같은 물은 기록(`ops_state` `trainer-bell`)을 쓰고,
바뀌는 것은 ① 묻는 때(끝 시각) ② 버튼 넷 ③ 3시간 뒤 다시 묻기 대신 **24시간 뒤 자동 완료** ④ 「자동 차감 금지」 줄이 개인 레슨에 한해 풀린다.
그룹 · 관전형 · 참여형 · 직강 · 레벨 테스트는 **이번 범위 밖** — §9.37.2 · §9.34 그대로(벨 없음 · 앱에서 판수 입력 · 출석 · 마침).

### 9.39.1 대상

- 개인 레슨 예약(`lesson_type = 'personal'` · 예약 때 판수 선차감 `games_held > 0`)의 **머리 줄**만. 여러 칸 예약은 한 건이다(§9.34 정의와 같다).
- 상태 `booked` · `pending_review`(48시간 전이 §9.34 그대로). 테스트 계정(`test-accounts.cjs`) 제외.
- 끝 시각 = 칸 시작 + 예약 길이(§9.34 정의 그대로).

### 9.39.2 끝 시각 DM 한 번 — 그 수업을 진행한 트레이너에게

- 받는 사람 = **그 수업 칸의 트레이너**(`trainer_slots.trainer_id` · 수강생 담당 트레이너가 아니다 — 두 트레이너를 함께 쓰는 수강생이 있다). 원장 본인 칸이면 원장에게.
- 끝 시각 뒤 첫 틱(봇 10분 틱)에 **한 번만**. 다시 묻기 없음(§9.37.2 의 3시간 뒤 다시 묻기는 이 대상에서 없앤다).
- 카드(트레이너 본인에게만 · 요체 · 한 줄 마침표 없음 · 이모지 0~1):

```
길동 · 10/18(토) 20:00~22:00 · 개인 2시간 수업 끝났어요
24시간 안에 아무것도 안 누르면 예약 그대로 완료돼요
[그대로 완료] [연장 · 단축] [노쇼] [수업 안 함]
```

  - 수강생 표시 = **트레이너가 부르는 디코 닉**(MRI ACADEMY 서버 표시 이름 → 없으면 디코 사용자 이름 → 둘 다 없으면 수강생 앱 활동명). 수강생 #번호도 디코 태그(`#1234`)도 붙이지 않는다. DM 이라 공개 채널에 닉이 나가지 않는다.
  - 시각은 KST 「M/D(요일) HH:MM~HH:MM」 · 📅 이모지 금지(디코에서 달력 그림이 「JUL 17」로 보인다).

| 버튼 | 부르는 것(새 규칙 없음) |
|---|---|
| [그대로 완료] | `POST /bookings/:id/complete`(§9.1 · 개인 · `games` 생략 = 예약 판수 그대로) — §9.37.2 [끝났어요] 와 같다 |
| [연장 · 단축] | 길이 고르기(§9.11 길이) → 그 판수로 같은 완료 함수(`games`) — §9.37.2 [시간 바뀜] 과 같다 |
| [노쇼] | `POST /bookings/:id/no-show`(선차감 그대로 소진 · 오너 판정 9/4) — §9.37.2 [노쇼] 와 같다 |
| [수업 안 함] | 예약을 **닫지 않고** 자동 완료 대상에서 뺀다(`hold`) + 원장 DM 한 줄 → 원장이 §9.31 지난 예약 취소(휴강 · 판수 돌려줌 · 사유 필수)로 닫는다. 트레이너가 직접 판수를 돌려받는 길은 만들지 않는다(§9.31 은 원장만) |

- 버튼은 멱등(§9.37.2 그대로 — `already_recorded` · `not_found` = 「이미 처리됐어요」) · 실패 시 **자동 재시도 금지**.
- DM 실패(차단 · 서버 탈퇴)여도 24시간 자동 완료는 그대로 간다 — 원장 하루 목록(§9.39.3)에 「DM 못 보냄」 표시.

### 9.39.3 24시간 안에 안 누르면 — 예약 길이대로 자동 완료

- 끝 시각 + **24시간** 뒤 첫 틱에 서버가 [그대로 완료]와 **같은 완료 함수**를 부른다(개인 · `games` 생략 = 예약 판수 그대로 · `playedAt` = 칸 날짜 KST).
- **완료 출처 = 자동 — 완료 함수가 한 번에 남긴다**(오너 OK 10/18 (나) 「함수에 출처 칸 추가」 · DDL §86).
  `record_lesson_from_booking` 에 인자 `p_source text default 'app'` 를 더한다 — 서버 자동 완료 틱은 `p_source = 'auto'` 로 부르고, 함수가 같은 트랜잭션 안에서
  기록 줄 `lesson_sessions.created_by = 'auto:bell'` 로 넣는다(앱 「완료」는 기본값 'app' = 종전 그대로 `portal`). 완료와 표시가 따로 가지 않는다 — 기록을 넣고 나중에 칸을 고치는 방식은 쓰지 않는다.
  `'auto'` 는 개인 레슨에만 받는다(그 밖 칸은 `invalid_body`). 판수 · 날짜 · 같은 날 중복 판정 · 잔여 계산은 함수 그대로.
- **봇 `/수업등록` 중복 건너뛰기**(`lesson-record.cjs` `appRecordedOn` · 지금은 `created_by = 'portal'` 만 앱 기록으로 본다)가 **`auto:bell` 도 앱 기록으로 본다** —
  자동 완료된 수업을 트레이너가 봇으로 또 등록해도 판수가 두 번 빠지지 않는다(#605 검수 지적 · 이 줄이 없으면 이중 차감).
- **화면 표시** — 수업 기록 목록(§9.29.3 `source`)에서 `auto:bell` 은 `"auto"` 다(지금 `sourceOf` 는 `portal` 밖을 전부 `"bot"` 으로 보여 「봇 기록」으로 뜬다).
  앱 문구는 「자동 완료」 · 원장 운영 화면(`ops-status` 입구 표시)도 같은 값. 그 밖 출처(`portal` = 앱 · 숫자 = 봇 · 조정)는 그대로.
- 자동 완료하지 않는 것: [수업 안 함] `hold` · 이미 닫힌 예약 · 그 사이 바꾸기 · 취소(§9.38) · 칸 날짜가 **잠긴 달**(409 `period_locked` → 그대로 열어 두고 원장 목록에 「잠긴 달 · 원장 처리」).
- 판수 · 정산은 [그대로 완료]를 누른 것과 같다(선차감이 기록으로 바뀐다 · 트레이너 정산에 그 판수 그대로 · 계산식 변화 없음).
- 원장에게 **하루 한 번** 자동 완료 목록 DM(09:30 KST 뒤 첫 틱 · `maybeRunDaily("autoComplete")` · 비면 안 보냄):
  「어제 자동 완료 n건」 + 트레이너별 줄(수강생 디코 닉 · M/D HH:MM · 길이 · 판수) + `hold` · 잠긴 달 · DM 못 보냄 줄. 돈 문구 규칙(이모지 · 느낌표 없음).

### 9.39.4 자동 완료도 고칠 수 있다 — 잠기기 전까지

- 자동 완료 기록은 보통 기록과 같다 — §9.29.4 고치기(판수 · 날짜) · §9.29.5 취소 · §9.29.6 되살리기를 **담당 트레이너 · 원장**이 그대로 쓴다.
- 잠긴 달은 소급 금지 — 409 `period_locked` 그대로(원장 SQL · §9.18 조정 · memo 로만). 이 절이 잠금 규칙을 바꾸지 않는다.
- 노쇼로 바꾸고 싶으면 = 기록 취소(§9.29.5) 뒤 원장이 처리(노쇼 판정은 예약 길에만 있다 · 새 길 만들지 않음) — 구현 PR 에서 이 한 줄이 실제로 막히는지 시험으로 확인.

### 9.39.5 독촉 — 공개 채널 없앰 · 트레이너 DM 으로만

- §9.34.2 아침 `/수업등록` 채널 공개 알림은 **없앤다**. 대신 같은 대상(§9.34 정의)을 **트레이너마다 DM 한 통**(09:30 KST 뒤 첫 틱 · 그 트레이너 몫이 있을 때만).
- 개인 레슨은 24시간 뒤 자동 완료되므로 독촉에는 거의 남지 않는다 — 주로 그룹 · 직강 · 레벨 테스트 · `hold` · 잠긴 달이 남는다.
- 한 줄 = 「수강생 디코 닉(그룹은 「참여형 3명」처럼 인원) · M/D(요일) HH:MM · 수업 종류 · n일째」 — #번호 쓰지 않음 · 📅 금지.
- 맨 아래 정산 영향 한 줄: 「닫지 않으면 이 수업 판수가 이번 달 정산에 안 들어가요」(돈 문구 · 이모지 없음).
- 앱 첫 화면 `unclosed`(§9.34.1)는 그대로.

### 9.39.6 지금 열려 있는 지난 건 — 소급 없음 (오너 결정 10/18)

- 이 절이 켜지기 **전에 끝난** 개인 레슨 중 아직 열린 것(10/14 2건 · 10/16 1건)은 **담당 트레이너가 직접 닫는다**(앱 「완료 · 기록하기」 · 기존 길).
- 켜는 시각 = 구현 배포 · 부팅 확인 시각(§9.39.7 오너 칸). 자동 완료는 **배포 뒤 끝나는 수업부터만** 적용한다 — 구현은 켜진 시각을 기준점으로 두고 그보다 먼저 끝난 예약은 대상에서 뺀다(옛 건은 §9.34 · §9.39.5 독촉 DM 에만 남는다).
- 트레이너 안내문은 오너가 디코로 직접 보낸다(서버 · 봇이 보내지 않는다).
- 오너 원문(10/18): 「이거까지 트레이너가 닫을 수 있게하고 앞으로의 방향성 설명디코 전달문줘」

### 9.39.7 나눠 맡기 (구현 주문용)

| 누가 | 할 일 |
|---|---|
| **트레이너봇**(`trainer-bot.cjs`) | ① 끝 시각 DM 카드(버튼 넷 · 디코 닉 · KST 시각 · 📅 없음) ② [연장 · 단축] 길이 고르기 ③ [수업 안 함] → 서버 `hold` + 원장 DM 한 줄 ④ 개인은 §9.37.2 3시간 다시 묻기 없앰 ⑤ 독촉 DM(§9.39.5) 문안 · 트레이너별 발송 ⑥ 시험(가짜 포털 · 차감 0) |
| **경비**(서버) | ① 24시간 자동 완료 틱 — 같은 완료 함수를 `p_source: 'auto'` 로(DDL §86 · 실행 확인 전까지 Draft) · 잠긴 달 · `hold` 건너뜀 · 재시도 없음 ② `hold` 기록(`ops_state` `trainer-bell` 항목에 `hold: true` · DDL 없음) ③ 원장 하루 목록 DM ④ §9.34.2 채널 알림 끄기 → 트레이너 DM 대상 계산(같은 `unclosed-lessons.cjs`) ⑤ 기록 응답 · 원장 운영 화면에 `source: "auto"`(`trainer-lessons.cjs` · `ops-status.cjs` `sourceOf`) ⑤-2 봇 `/수업등록` 중복 건너뛰기가 `auto:bell` 도 앱 기록으로(`lesson-record.cjs` `appRecordedOn`) ⑥ §9.31 지난 예약 취소 라우트(원장 · 계약만 있고 서버 없음 — [수업 안 함] 의 닫는 길) ⑦ 시험(가짜 DB · 실제 예약 · 차감 0) |
| **오너** | 결정 끝(10/18) — 켜는 날 = **구현 검수 → 배포 → 부팅 확인 즉시**(별도 날짜 없음 · 오너 「구현 끝나면 바로」) · 소급 없음(§9.39.6) |

- **DDL §86** (`supabase_admin_panel.sql` §86 · 기존 함수 교체 = B 구간 · 오너 OK 10/18) — `record_lesson_from_booking` 4인자 → 5인자(`p_source text default 'app'`).
  **권한**: 새 함수는 서버(service_role)만 실행 — public · anon · authenticated 실행 회수(오너 OK 10/18 「OK — 서버만 실행하게」 · 4인자판은 같은 블록에서 없어져 남지 않는다).
  새 칸 · 새 표 없음(출처는 기존 `created_by` 칸) · 기존 칸 · 제약 · 데이터 그대로. 실행 = 오너가 SQL Editor 에서 86-1 블록 단독 실행 → `notify pgrst` → 86 검증(md5 · 쓰는 것 없는 호출 2개 · 수 · 합 그대로 · anon 실행 false · service_role true).
  `hold` · 물은 기록은 `ops_state`. env 없음(봇 DM · 기존 채널 env 그대로).
- 판수 · 정산 계산식 · 잠금월 · 노쇼 판정 · 취소 차감(§9.38)은 **그대로**다. 바뀌는 것은 「안 누르면 아무것도 안 한다」가 「안 누르면 예약대로 완료」로 바뀌는 것 하나다.

### 9.39.7a 서버 반영 (2026-10-18 · 경비 · §86 실행 확인 뒤)

- **자동 완료 틱** — `auto-complete.cjs` · server.js `cronTick`(10분) 매 틱. 첫 틱이 **켜진 시각**(`since`)을 적고, 그보다 먼저 끝난 예약은 보지 않는다(§9.39.6).
  대상 = 개인 · 머리 줄 · `booked`/`pending_review` · 선차감 > 0 · 끝 + 24시간 지남 · hold 아님 · 처음 보는 예약 · 테스트 계정 아님. 한 틱 20건 상한.
  `record_lesson_from_booking(p_trainer_id = 칸 트레이너, p_booking_id, p_source: 'auto')` 한 번만 — 실패 · `already` 도 기록하고 **다시 부르지 않는다**.
  잠긴 달(`period_locks`)이면 부르지 않고 열어 둔다 · 잠금을 못 읽은 틱은 아무것도 닫지 않는다.
- **기록 줄** — `ops_state` **`auto-complete`** `{ since, hold, done, skip }`(30일 보관 · DDL 없음). 위 §9.39.7 표의 「`trainer-bell` 항목에 `hold`」는 이 줄로 바꿨다 —
  `trainer-bell` 은 트레이너봇이 혼자 쓰는 줄이라 서버가 같이 쓰면 덮어쓰기가 난다.
- **[수업 안 함]** — `POST /api/trainer-portal/bookings/:id/hold`(body 없음 · 60회/분) → `{ held: true, already }`.
  칸 트레이너 · 원장만(403 `scope_denied`) · 개인만(400) · 열린 예약만(409 `not_open`) · 끝난 수업만(409 `not_ended`) · 켜지기 전 409 `not_ready` · 이미 자동 완료 409 `already_completed`.
  예약 · 판수는 **그대로**(선차감이 붙들린 채) — 원장이 아래 지난 예약 취소로 닫으면 풀린다. 봇 버튼은 이 라우트를 부르고 원장 DM 한 줄을 보낸다(봇 몫).
- **지난 예약 휴강 · 취소(§9.31) 서버** — `POST /api/trainer-portal/bookings/:id/cancel-past` `{ reason }` → `{ bookingId, status: "cancelled", gamesRestored }`.
  원장만(403 `owner_only`) · 사유 2~200(400) · 시작이 지난 머리 줄만(409 `not_past`) · `booked`/`pending_review` 만(409 `not_cancellable`) · 꼬리 줄도 같이 · `admin_audit` `booking.cancel` · 수강생 DM 없음.
- **독촉 DM** — §9.34.2 채널 알림을 끄고 같은 아침 틱(09:30 KST)이 트레이너마다 DM(`unclosed-lessons.cjs` `trainerDmText`)을 **서버가 직접** 보낸다(§9.39.7 봇 ⑤ 를 서버가 맡음 — 하루 한 번 크론이 서버에 있어서).
  한 줄 = 「디코 닉 · 개인」 또는 「참여형 n명」 · `M/D(요일) HH:MM` · n일째 + 정산 영향 한 줄 · #번호 · 📅 없음. 닉 = 명부 `discord_nick` → 없으면 이름.
- **원장 하루 목록** — 같은 09:30 틱 · `maybeRunDaily("autoCompleteDigest")` · 어제(KST) 자동 완료(트레이너별) · 수업 안 함 · 잠긴 달 · 안 된 것. 비면 안 보낸다.
- **출처 표시** — `trainer-lessons` · `ops-status` 의 `sourceOf` 가 `auto:bell` → `"auto"`(앱 「자동 완료」) · 봇 `/수업등록` 중복 건너뛰기(`lesson-record` `appRecordedOn`)가 `auto:bell` 도 앱 기록으로 본다.
- **봇 몫으로 남은 것**(트레이너봇 세션) — 끝 시각 DM 카드 · 버튼 넷 · [연장 · 단축] 길이 · [수업 안 함] → 위 hold 라우트 + 원장 DM · 개인 3시간 다시 묻기 없앰.

### 9.39.8 시험 (구현 PR)

- 끝 시각 DM 한 번 · 다시 묻기 없음 · 버튼 넷이 각각 기존 함수 · [수업 안 함] = 예약 안 닫힘 + 자동 완료 안 됨 + 원장 DM ·
  24시간 경계(23:59 안 됨 · 24:00 됨) · 출처 `auto:bell`(함수 한 번에 · 'auto' 는 개인만) · 자동 완료 뒤 봇 `/수업등록` 같은 수업 = 건너뜀(판수 한 번) · 목록 표시 「자동 완료」 · DM 받는 사람 = 칸 트레이너 · 판수 = 예약 판수 · 잠긴 달 건너뜀 · 이미 닫힌 예약 건너뜀 · 두 번 돌아도 한 번 ·
  그룹 · 직강 · 레벨 테스트 대상 아님 · 켜진 시각 전에 끝난 건 대상 아님(§9.39.6) · 공개 채널 알림 0 · 독촉 DM 문구(디코 닉 · n일째 · 📅 없음 · #번호 없음).

### 9.39.7b 봇 반영 (2026-10-18 · 트레이너봇 · #606 과 함께 켠다)

- 벨 카드(§9.39.2) — 끝 시각 뒤 첫 틱(1분 틱 · 종전 +10분)에 **한 번만** · 다시 묻기 없앰. 대상 = 개인 · 머리 줄 · 선차감 > 0 · `booked`/`pending_review` · 테스트 계정 제외 · 받는 사람 = 칸 트레이너.
- 카드 첫 줄 「{디코 닉} · M/D(요일) HH:MM~HH:MM · 개인 {길이} 수업 끝났어요」 · 둘째 줄 「24시간 안에 아무것도 안 누르면 예약 그대로 완료돼요」.
  닉 = MRI ACADEMY 서버 표시 이름(`GUILD_ID` 멤버) → 디코 사용자 이름 → 앱 활동명(`display_name`) → 명부 이름. #번호 · 📅 없음.
  서버 자동 완료(`ops_state` `auto-complete` `since`)가 **켜지기 전에 끝난** 수업은 자동 완료되지 않으므로(§9.39.6) 둘째 줄을 「아래 버튼으로 닫아 주세요」로 바꿔 약속하지 않는다.
- 버튼 [그대로 완료] [연장 · 단축] [노쇼] [수업 안 함] — 앞 셋은 §9.37.2 그대로(완료 · 길이 판수 완료 · 노쇼 확인 한 번 더).
  [수업 안 함] = `POST /bookings/:id/hold` 한 번(재시도 없음) → 처음 남길 때만 원장 DM 「[트레이너봇] 수업 안 함 — {트레이너} · {닉} · {시각} · 개인 {길이} · 지난 예약 취소(휴강)로 닫아 주세요」.
  `already` 면 「이미 수업 안 함으로 남겼어요」(원장 DM 없음) · `already_completed` · `not_open` · `not_found` = 「이미 처리됐어요」 · 그 밖 = 「지금은 남기지 못했어요 · 원장에게 말해 주세요」.
- 독촉 DM(§9.39.5)은 서버가 보낸다(#606 §9.39.7a) — 봇은 보내지 않는다.

## 9.40 「입금 받음」 — 트레이너가 통장 입금을 원장 승인으로 올린다 (2026-10-19 · 오너 「1번은 우선하고」 · 지휘 주문) · **계약 + 서버 + 봇 · DDL 없음**

오너 원문(10/19): 「언제부턴가 mri봇한테 입금승인 메시지를 내가 눌러야하는데 안 오고있어」.
원인은 고장이 아니다 — 승인 카드는 앱 신청(§9.5)이나 `/결제신청`이 있어야 뜨는데, 요즘 신규는 통장에 바로 넣고 아무도
신청을 안 올렸다(10/15 #36 뒤로 신청 0건 · 지휘 실측). 이 절은 그 빈자리를 트레이너 클릭 세 번으로 메운다.

### 9.40.1 흐름
1. 트레이너가 `/입금받음`(본인에게만 보임 · 칸 없음) → 카드에서 **수강생 · 상품 · 입금일**을 고른다(타이핑 0).
2. 「원장에게 보내기」 → `POST /payment-received` → `payment_requests`(pending) 한 행 → 오너에게 **지금과 같은 승인 카드**
   (`payreq_ok` · `payreq_no` · ✅ 승인 · ❌ 반려). 카드 머리는 「입금 받음 #N (트레이너 ○○)」, 학생 줄에 디코 닉 · 명부 번호.
3. 오너 ✅ → 확인 단계는 **트레이너가 고른 명부 행**을 먼저 보인다(이름 후보 대신 · 「대상 변경」은 그대로 된다) → 「이 대상으로 승인」.
4. 승인 전이에서 §18d `payreq_apply` 가 본표(`payments` · 판수면 `lesson_enrollments`)를 만든다 — 앱 신청 · `/결제신청` 과 같은 길이다.
   **승인 전에는 판수가 안 움직인다.**
5. 결과는 올린 트레이너에게 DM 한 통(존댓말 · 수강생은 디코 닉 · 돈 문구라 이모지 · 느낌표 없음 · 아래 9.40.4).

### 9.40.2 서버 라우트 (`payment-received.cjs` · trainer-portal 게이트 · requireTrainer 뒤)
- `GET /api/trainer-portal/payment-received/options` → `{ students:[{ id(불투명), nick, prospect }], more, products:[{ key, label, won, games }] }`
  - 수강생 범위: 트레이너 = 담당 ∪ 최근 90일(`scopedStudents` · 앱 기록 범위와 같다) ∪ **내가 맡은 예비 수강생**(레벨 테스트) ·
    오너 = 진행 · 보류 · 예비 전원(합친 행 제외). 정렬 = 예비가 뒤 · 닉 가나다. **25명까지**(디스코드 고르기 칸 한도) — 넘으면 `more:true`.
  - `nick` = `students.discord_nick`(끝 `#숫자` 뗌) → 없으면 명부 이름.
  - 상품 = 10판 · 21판 · 33판 · 99판 · 레벨 테스트. **가격은 `config/payments.js` 정본에서 읽는다**(결제 트랙 소관 · 이 파일에 숫자 없음).
    세트 · 강의 · 직강은 §18d 가 자동 편입하지 않아(수동) 넣지 않았다 — 그건 종전대로 `/결제신청`.
- `POST /api/trainer-portal/payment-received` — 본문 `{ studentId, productKey, paidOn?, confirmDuplicate? }` 만(그 밖 키 = 400 · **금액 · 판수 칸 없음**).
  - `paidOn` = KST 날짜 · 기본 오늘 · 미래 400 · 31일 넘은 날 400 `paid_on_too_old`(그 전 입금은 원장이 직접 정리).
  - 범위 밖 수강생 403 `scope_denied`.
  - **같은 수강생 · 같은 금액**의 신청이 대기 중이거나 14일 안에 승인됐으면 409 `already_requested { requestId, pending }` —
    앱 신청 · `/결제신청` · 입금 받음을 **다 본다**(같은 입금이 두 입구로 두 번 들어오는 것을 막는다). 다른 입금이면 `confirmDuplicate:true` 로 통과.
    **명부 번호가 아직 없는 대기 건**(`/결제신청`은 승인 때 명부를 잇는다)은 `student_id is null` · 신청 이름이 명부 이름 또는 별칭(`student_aliases`)과 정확히 같고 · 같은 금액 · 같은 입금일이면 같은 409 로 잡는다(검수 10/19 — 안 잡으면 원장 카드 두 장 → 둘 다 승인하면 판수 두 번).
  - 쓰는 행: `student_id`(고른 명부 행) · `student_name` · `trainer_id`/`trainer_name`(판수가 들어갈 트레이너 = 올린 트레이너 ·
    오너가 올리면 그 수강생 담당, 없으면 오너) · `kind`(판수 · 레벨 테스트 = 상담) · `amount` · `games`(상담은 null — 칸 제약 `games > 0`) ·
    `quantity 1` · `paid_on` · `pay_channel 'transfer'` · `memo '트레이너 입금 받음'` · **`requested_by 'trainer:<staff id>'`**.
  - 응답 `{ requestId, status:"pending", ownerNotified, product, paidOn }`. 오너 카드가 못 가도 행은 남긴다(`ownerNotified:false`).
  - 이 라우트는 `payment_requests` 에만 쓴다. `payments` · `lesson_enrollments` 는 승인 트리거만 쓴다.

### 9.40.3 봇 `/입금받음` (`payment-received-bot.cjs` · 트레이너봇에 붙음 · 등록 서버 = `/수업잡기` 와 같다)
- 카드 = 고르기 3칸(수강생 · 상품 · 입금일 오늘~7일 전) + 「원장에게 보내기」(둘 다 고르기 전 꺼짐) · 「취소」. 30분 지나면 만료.
- 409 면 카드에 「같은 금액 신청이 이미 대기 중이에요」 + 「그래도 보내기」(`confirmDuplicate:true`) 한 번.
- **실패 응답이면 다시 보내지 않는다**(자동 재시도 금지) — 카드를 닫고 문장만 남긴다. 끝난 카드는 다시 눌러도 안 보낸다.

### 9.40.4 결과 DM (올린 트레이너 · `staff.discord_id`)
| 결과 | 문구 |
|---|---|
| 판수 승인 · 본표 연결 확인 | `○○님 입금 받음이 승인됐어요 · 21판이 들어갔어요` |
| 판수 승인 · 연결 미확인 | `○○님 입금 받음이 승인됐어요 · 판수 반영은 조금 걸릴 수 있어요` |
| 레벨 테스트 승인 | `○○님 레벨 테스트 입금(20,000원)이 승인됐어요` |
| 반려 | `○○님 입금 받음(21판 · 90,000원)은 원장이 반려했어요. 통장 내역을 한 번 더 봐 주세요` |

### 9.40.5 하지 않는 것
- 다시 띄우기(`runPayreqResend`)는 종전대로 앱 신청만 — 입금 받음 카드가 안 갔으면 트레이너 카드에 그렇게 뜬다(원장에게 직접).
- 현금영수증 번호는 받지 않는다(트레이너 경로) — 10만원 이상 계좌이체는 오너 카드 「자진발급 필요」 줄이 종전대로 뜬다.
- 승인 판정 · 정산 계산은 바뀌지 않는다(§18d 그대로).

### 9.40.6 시험 (`scripts/payment-received.test.cjs` · `npm run test:deps` — express 를 써서 npm ci 뒤에 돈다)
정가 출처 · 본문 판정(입금일 · 키) · 디코 닉 · 중복 판정 · 결과 문구(존댓말 · 이모지 없음) · 라우트(범위 · 400 · 403 · 409 · 행 모양 ·
오너 담당 넘김 · 카드 실패) · 봇 카드(꺼진 보내기 · 409 그래도 보내기 · 실패 재전송 없음 · 남의 카드).

## 9.41 판수 장부 하나로 — 「방금 한 수업」 · 판수 맞추기 · 일요일 확인 · 입금 받음 신규 등록 (2026-10-20 · 오너 「ㅇㅋ 지금판단한거대로 해봐」 · 지휘 주문) · **계약 + 서버(이 PR) · 봇 화면 = 트레이너봇 세션 · DDL 없음**

오너 원문(10/20): 「저 과정을 간편화시킬 순 없는건가?」 → 「ㅇㅋ 지금판단한거대로 해봐」.
배경(지휘 대조 · 현태 메모 29명): 14명 일치 · 2명은 10/14 예약 「완료」 미클릭 · 나머지는 **예약 없이 한 수업이 메모에만** 남음 + 명부 없는 신규 1명.
앱 고장이 아니라 **장부가 둘**이라 생긴 일이다. 결정 — **장부는 앱 하나, 맞추는 건 버튼 한 번.**

**규칙(이 절 전체)**
- **판수 조정(남은 판수를 직접 바꾸는 것)은 전부 오너 승인 카드만.** 수업 기록(판수를 쓰는 것)은 종전대로 트레이너가 한다.
- 트레이너 화면 = 수강생 디코 닉 · 명부 이름. 세션 사이 문서 = 명부 `#번호`. 문구 존댓말 · 한 줄 마침표 없음.
- 잠긴 달(`period_locks` · 지금 7 · 8 · 9월)은 건드리지 않는다 — 조정 행은 **이번 달(오늘 KST) 날짜**로 넣는다.

### 9.41.1 「방금 한 수업」 — 예약 없이 한 개인 레슨을 바로 기록
- 봇: 수강생 · 길이(1시간 **5판** · 1시간 30분 **8판** · 2시간 **10판**) · 날짜(**오늘 · 어제**)만 고른다(타이핑 0).
- 서버: **기존 `POST /api/trainer-portal/lessons`(§9.9)를 그대로** 부른다 — `{ kind:"personal", studentIds:[id], durationMin:60|90|120, playedAt, via:"just_done" }`.
  - 판수는 서버가 길이표(`lesson-lengths.cjs`)로 정한다. 같은 날 열린 예약이 있으면 같은 함수가 닫는다(§9.9 · 이중 차감 없음).
  - 그 날짜에 내 기록이 이미 있으면 409 `already_recorded_today` → 봇은 「같은 날 또 했어요」 한 번 확인 뒤 `sameDayOk:true` 로 다시.
  - **`via` 칸(이 PR)** — `"just_done"` 이면 감사 줄 `session.app_record` 의 `detail.via` 에 남긴다(출처 「방금 한 수업」 · 정산 · 판수 계산 변경 없음).
  - 봇 쪽 제한(오늘 · 어제 · 3길이 · 개인만)은 봇 카드가 지킨다. 서버 §9.9 범위(7일 · 길이 5종)는 그대로.
- 지휘 주문은 「`record_lesson_from_booking` 재사용」이었으나 **§9.9 경로가 맞다**: 그 함수는 예약 id 가 있어야 하고, 예약 없이 쓰려면 빈 칸 · 예약 행을
  새로 만들어야 한다. §9.9 는 봇 `/수업등록` 과 같은 기록 함수(`lesson-record.cjs`)이고 이미 「예약 없이 한 수업」 용도다(같은 날 예약 닫기 포함).
- 그룹 · 상담 · 직강은 대상이 아니다(봇이 개인만 보여 준다).

### 9.41.2 판수 맞추기 — 메모 붙여넣기 → 다른 줄만 → 원장 카드 한 장
1. **`POST /api/trainer-portal/reconcile/preview`** `{ text }`(최대 4,000자 · 60줄) → 줄마다 판정:
   - 한 줄 모양: `이름(닉) 산/쓴`(예 `가나다(Abc) 33/21`) 또는 `이름(닉) 남은수`(예 `가나다 12`). 「산 · 쓴 · 남은 · 판」 글자와 쉼표는 무시. 빈 줄 · 숫자 없는 줄은 건너뜀.
   - 메모 남은 판수 = `산 − 쓴`(또는 남은수). 앱 남은 판수 = **그 트레이너 기준**(`portal_remaining_for_trainer` · §41 · 예약 선차감 포함).
   - 사람 찾기: 내 범위(담당 ∪ 90일 · `scopedStudents`)에서 명부 이름 · 디코 닉 · 배그 닉 · 별칭을 **띄어쓰기 · 대소문자 무시** 정확일치. 괄호 안 닉은 동명이인 가르기에 쓴다.
   - 응답 `{ lines:[{ line, status, studentId?, displayName?, memoRemaining, appRemaining?, delta? }], counts }`
     · `status` = `match`(같음) · `diff`(다름 · `delta = memoRemaining − appRemaining`) · `not_found` · `ambiguous`(둘 이상) · `bad_line`(숫자 못 읽음) · `too_big`(|delta| > 50 · 원장에게).
     · **쓰기 없음.** 같은 줄 두 번(같은 사람) 은 두 번째를 `duplicate` 로. 그 수강생에게 대기(pending) 판수 조정이 하나라도 있으면(종류 · 숫자 무관) `status 'pending_exists'` 로 보인다(submit 이 건너뛸 줄).
2. **`POST /api/trainer-portal/reconcile/submit`** `{ lines:[{ studentId, memoRemaining }] }`(1~25줄 · `diff` 였던 줄만 보내면 된다)
   → 서버가 **다시 계산**(그새 바뀌었을 수 있다) → `delta ≠ 0` 인 줄마다 `games_adjust_requests`(`kind 'correction'` · `remaining_delta = delta` ·
   `played_at = 오늘 KST` · `reason = '판수 맞추기 #<묶음> · 메모 남은 N판'`) **대기(pending)** 로 넣고, 원장에게 **카드 한 장**.
   - 응답 `{ batchId, requests:[{ studentId, delta, requestId }], skipped:[{ studentId, why }], ownerNotified }`. `why` = `same_now` · `too_big` · `pending_exists` · `unavailable`(앱 남은 판수를 못 읽음).
   - **`pending_exists` = 그 수강생에게 대기(pending) 판수 조정이 하나라도 있으면(종류 · `remaining_delta` 무관 · 다른 트레이너 · 노쇼 §9.10 포함)** 넣지 않는다.
     운영 인덱스 `uq_gar_pending` 은 delta 까지 열쇠라 숫자를 바꿔 다시 보내면 못 막고, 앱 남은 판수(§41)는 대기 조정을 세지 않아 둘 다 승인되면 두 번 빠진다(검수 10/21). 원장이 먼저 결정한 뒤 다시 보낸다.
   - 이번 달이 잠겨 있으면 409 `period_locked`(트레이너 · 원장 모두 — 원장은 SQL 로).
   - **승인 전에는 판수가 안 움직인다.** §9.18 바로 반영(±10)은 이 경로에 없다 — 전부 카드.
3. **원장 카드** — 줄 목록(수강생 이름 · `#번호` · 앱 → 메모 · `±N판`) + 고르기 「줄별 반려」(여러 개) + [남은 줄 전체 승인] [전부 반려].
   - 승인 = 줄마다 §46 `decide_games_adjustment`(한 줄 한 트랜잭션 · 두 번 눌러도 한 번). 결과 = 트레이너 DM 한 통(존댓말 · 승인 N · 반려 N).
   - 묶음 기록 = `ops_state` `reconcile-batches` `{ <batchId>: { trainerId, requestIds, createdAt } }`(30일 보관 · DDL 없음).

### 9.41.3 일요일 확인 — 남은 판수 목록 DM → [맞아요] 또는 고쳐 보내기
- **`GET /api/trainer-portal/reconcile/sheet`** → `{ students:[{ studentId, nick, name, remaining }], text }` — 담당 수강생(담당 표시 · 진행 · 보류) 남은 판수.
  `text` 는 9.41.2 붙여넣기 모양 그대로(`이름(닉) 남은수` 줄) — 트레이너가 숫자만 고쳐 보내면 된다.
- 봇(트레이너봇 세션): **매주 일요일 20:00 KST** 담당 트레이너에게 목록 DM + [맞아요](아무 일 없음 · 눌렀다는 기록만) + [고쳐 보내기](모달에 `text` 채워 열기 → 9.41.2 preview → submit).
  안 누르면 다시 묻지 않는다. 담당 수강생 0명이면 보내지 않는다.

### 9.41.4 `/입금받음` 보강 — 명부에 없는 사람은 그 자리에서 예비 등록 + 중복 확인 넓히기(검수 권고)
- `POST /payment-received` 에 **`newStudent: { name, discordNick?, platform? }`**(`studentId` 대신) — 이름 2~20자 · 닉 ≤40 · 플랫폼 `steam`|`kakao`.
  - 서버: 같은 이름(띄어쓰기 무시) 명부 행이 있으면 409 `name_exists`(그 행을 고르게 — 봇은 목록 다시 · 응답 `studentIds` 가 비어 있으면 = 같은 이름이 내 범위 밖 → 봇은 「원장에게 물어봐 주세요」). 없으면 `students` 한 줄(`status 'prospect'` ·
    `trainer_id = 올린 트레이너` · `note '입금 받음 신규'`)을 만들고 그 행으로 신청을 낸다. 이 행 생성은 「더하기만」이다.
  - 원장 ✅ 승인 때 그 수강생이 `prospect` 면 **`active` 로 전환**(담당 없으면 올린 트레이너) — 결제 승인과 같은 카드에서. 반려면 예비 그대로.
- 중복 확인(§9.40.2 보강) — 명부 번호 없는 대기 건의 이름 비교는 **띄어쓰기 무시**, 입금일은 **앞뒤 하루**까지 같은 것으로 본다.

### 9.41.5 하지 않는 것 · 나눠 맡기
- 이 절은 정산 계산을 바꾸지 않는다(조정 행 = §46 그대로 · 수업 기록 = §9.9 그대로).
- **트레이너봇 세션**: 9.41.1 카드 · 9.41.2 붙여넣기 모달 · 결과 표 · 9.41.3 일요일 DM · 9.41.4 「명부에 없음 → 새로 등록」 칸.
- **경비(이 PR)**: `via` · reconcile 3라우트 · 원장 묶음 카드 · 일요일 sheet · 입금 받음 신규 등록 · 중복 확인 넓히기 · 시험.

## 9.42 가격 상품 — 원장 직강 8회 290,000 하나 · 세트 폐지 · 정가 · 특가 표기 없음 · 이용 기간 (2026-10-19 결정 · 10/22 오너 재확인 「사이트도 29만원으로 통일할거임」 · 「맞아, 세트는 없애」 · **11/2 오너 버튼 갱신 — §9.42.6 ~ §9.42.9**) · **계약(정본 = `docs/direct-price-unify.md` + 이 절) · 코드 = #610 · DDL 없음**

### 9.42.1 새 상품 표(새 신청분부터)
| 키(`config/payments.js`) | 이름(`PRODUCT_LABELS`) | 금액 | 구성 |
|---|---|---|---|
| `direct8` | 원장 직강 8회 | 290,000 | 1회 3시간 × 8회 = 24시간 · 반(초급 · 중급 · 심화)과 상관없이 한 가격 |
| `lesson10` · `lesson21` · `lesson33` · `lesson99` | 10 · 21 · 33 · 99판 | 45,000 · 90,000 · 140,000 · 420,000 | 그대로 |
| `levelTest` | 레벨 테스트 | 20,000 | 그대로 |
- **없어지는 키**: `direct8_beginner` · `direct8_inter` · `direct8_advanced`(250,000 · 270,000 · 290,000) · `setEntry` · `setLeap` · `setMaster`(280,000 · 340,000 · 405,000) · `SET_COMPONENTS` · `setListPrice()`.
- 직강 + 레슨은 **따로 산다**(묶음 할인 없음). 반은 수업 내용 구분으로만 남는다.

### 9.42.2 이미 결제한 사람 — 그대로
- 옛 단계 가격 · 옛 12회 · 세트로 결제한 `payments` · `courses` · `lesson_enrollments` 행은 **고치지 않는다**(차액 · 환불 없음).
- 환불 · 정산 단가는 **그 사람이 실제 낸 금액 ÷ 결제 회차**(`courses.unit_price`) — 새 가격으로 다시 계산하지 않는다. 새 직강 단가 = 290,000 ÷ 8 = 36,250.
- §18d `payreq_apply` 안의 세트 분해 표는 그대로 둔다(새 세트 신청이 없어 안 쓰일 뿐 · 함수 교체는 B 구간).

### 9.42.3 앱 · 봇에 내려가는 값
- 수강생 앱 `GET /pay-info` 상품 목록 = 판수 4종 그대로(직강 · 세트는 원래 없음) — **바뀌는 것 없음**.
- `/결제신청`(트레이너봇) — 「세트」 선택지 삭제 · 남은 버튼을 누르면 「세트는 10/19부터 팔지 않아」로 막음. 직강은 「강의」로 올린다(§18d 수동 편입).
- 상담 챗봇 카드(`price-book.cjs`) — 직강 290,000 한 줄 · 「세트 상품은 없습니다」. 금액은 `PRICES` 에서 읽는다.

### 9.42.4 env · 외부 결제 링크
- 그로블 카드 링크 env 는 `GROBLE_LINK_LESSON10` · `21` · `33` · `99` · `GROBLE_LINK_LEVELTEST` 뿐이다 — **직강 · 세트 env 는 원래 없다 → 지울 env 0개**.
- `config/payments.js` `GROBLE_LINKS` 의 직강 · 세트 칸(빈 문자열)은 코드에서 정리한다(#610).
- 토스 링크페이 상품은 저장소에 목록이 없다(토스 화면에서 오너가 관리). 새 기준 5개 = 10판 45,000 · 21판 90,000 · 33판 140,000 · 99판 420,000 · **원장 직강 8회 290,000**.
  옛 직강 단계(250,000 · 270,000) · 세트(280,000 · 340,000 · 405,000) 링크가 있으면 **판매 중지**(오너 · 토스 화면).

### 9.42.5 서버에 남은 옛 값 — 사이트와 같은 날 나가야 하는 2곳 (사이트 세션 제보 10/22)
| 파일(지금 main) | 옛 값 | #610에서 |
|---|---|---|
| `config/payments.js` | `direct8_beginner` 250,000 · `direct8_inter` 270,000 · `direct8_advanced` 290,000 · `setEntry` 280,000 · `setLeap` 340,000 · `setMaster` 405,000 · `SET_COMPONENTS` | `direct8` 290,000 하나 · 세트 키 · `SET_COMPONENTS` · `setListPrice()` 삭제 |
| `price-book.cjs`(상담 챗봇 정본 카드) | 「원장 강의 초급 / 중급 / 심화」 · 「세트 초급 / 중급 / 심화」 줄을 위 키로 만든다 | 「원장 직강 8회 290,000」 한 줄 · 「세트 상품은 없습니다」 |
- 사이트(#614 · #615)만 먼저 바뀌면 상담 챗봇이 옛 가격(250,000 · 세트)을 말한다 → **서버 #610 이 먼저 또는 같은 날** 나간다.
- 내보내는 순서: Railway 배포 재개 → #608 머지 · 배포 · 부팅 확인 → **#610 머지 · 배포 · 부팅 확인(챗봇 카드 실측)** → 같은 날 사이트 #614 · #615 머지(Pages = 머지 즉시 라이브).
  사이트가 서버보다 먼저 라이브가 되지 않게, #614 · #615 는 #610 부팅 확인 뒤에 머지한다.

### 9.42.6 가격 정본 — 11/2 갱신 (오너 버튼 「8회 290,000 하나」 · 세트 「폐지」 · 취소선 · 특가 「빼기」 · 「99판 420,000 표시」 · 「이용 기간 약관 추가」)
| 상품 | 금액 | 구성 · 조건 |
|---|---|---|
| 레슨 10판 | 45,000 | 판당 4,500 |
| 레슨 21판 | 90,000 | |
| 레슨 33판 | 140,000 | |
| 레슨 99판 | 420,000 | 33판 × 3 · **정식 상품**(사이트에도 표시) |
| 원장 직강 8회 | 290,000 | 1회 3시간 × 8회 · 반(초급 · 중급 · 심화)과 상관없이 **한 가격** |
| 레벨 테스트 | 20,000 | 60~90분 · 처음 오는 분 모두 |
- **없는 것**: 직강 3단 가격(250,000 · 270,000 · 290,000) · 세트(직강 8회 + 레슨 10 · 21 · 33판 = 280,000 · 340,000 · 405,000) · **정가(50,000 등) · 취소선 · 「특가」 · 「할인」 표기 · 정원이 차면 정가로 오른다는 안내**. 화면 · 챗봇 · 봇 어디에도 두 가격(원래 가격 → 지금 가격)을 나란히 쓰지 않는다.
- 이미 결제한 사람(옛 12회 · 3단 직강 · 세트)은 결제 당시 조건 그대로 — §9.42.2.

### 9.42.7 이용 기간 (약관에 추가 · 11/2 신설)
| 상품 | 기간 | 시작일 |
|---|---|---|
| 레슨 판수(10 · 21 · 33 · 99판) | **6개월** | 결제일 |
| 원장 직강 8회 | **3개월** | 첫 수업일 |
- **오너가 정한 것은 위 표까지다.** 아래는 약관 문구를 쓰기 전에 오너가 정할 것(경비 제안 · 미확정):
  ① 끝나는 날 — 제안: 시작일부터 같은 날짜의 6개월 · 3개월 뒤 전날까지(11/2 결제 → 5/1) · 그 달에 같은 날짜가 없으면 마지막 날
  ② 이미 결제한 판수 · 회차 — 제안: 소급하지 않음(약관 개정일 이후 결제분부터)
  ③ 기간이 지난 남은 판수 · 회차 — 소멸 / 연장 / 환불 중 무엇인지(결정 없음 · 환불 공식 §9.42.8 과 맞물림)
- 서버 · DB 는 아직 기간을 계산하지 않는다(만료 판정 코드 · 칸 없음). 화면 · 약관 문구만 먼저 바뀐다 — 앱에 「언제까지」를 보이는 일은 ①~③ 이 정해진 뒤 다음 주문.

### 9.42.8 바뀌지 않는 것
- 레벨 테스트 20,000 · 60~90분 · 판수 차감 규칙 · 환불 공식(미사용분 × 판당 단가 = 실제 낸 금액 ÷ 결제 판수 · 위약금 없음) · 직강 환불(남은 회차 × 낸 금액 ÷ 결제 회차).

### 9.42.9 11/2 하드코딩 조회 (읽기만 · 기존 결제 데이터 손대지 않음)
| 곳 | 남은 것 | 처리 |
|---|---|---|
| `config/payments.js` | 직강 `direct8` 290,000 하나 · 세트 키 없음(#610) | 그대로 — 고칠 것 없음 |
| `price-book.cjs` 챗봇 가격 줄 | 「레슨 요금**(특가)**」 · 이용 기간 줄 없음 | 별도 PR — 「(특가)」 빼고 이용 기간 한 줄 |
| `server.js` 챗봇 지시문 「가격 전환(정원) … 정가로 바뀌고 종전가 유지」 | 정가 개념 | 별도 PR — 줄 삭제 |
| `server.js` `/결제신청` 「세트」 막음 · §18d `payreq_apply` 세트 분해 표(DB 함수) | 옛 신청 처리용 | 그대로(§9.42.2 · 함수 교체는 B) |
| `server.js` 실수강생 카운터 주석 「런칭 특가 배너용」 | 주석만 · 값은 인원 수 | 그대로(사이트가 「특가」 글자를 안 쓰면 끝) |
| `admin-panel.js` 280,000 세트 · 정산 시험 주석 | 지난 실측 기록 | 그대로 |
- 토스 링크페이 상품은 저장소에 목록이 없다 — **직강 290,000 · 99판 420,000 링크가 있는지는 오너가 토스 화면에서 확인**(옛 250,000 · 270,000 · 세트 링크가 남아 있으면 판매 중지).

## 9.43 전술 지도 · 복기창 P1 — 복기 판 ↔ 경기 연결 · 기절 장면 · 원 크기 · 기절 지점 모음 · 첨삭 요청 · 예약에 복기 싣기 (2026-10-22 · 반장 요청 7건 · 오너 「고퀄리티가 중요함 애매하게만들지말자」) · **계약만 · 서버는 배포 재개 뒤 · DDL = §88 초안(더하기만 · 실행 전)**

공통 원칙
- 서버가 사실만 낸다(거리 · 방향 · 시각 · 원 밖 거리 · 남은 팀 수). **판정 문구 · 판수 · 금액은 이 절에 없다** — 카드(⑤)는 트레이너가 붙인 것만.
- 앱으로 나가지 않는 것: **matchId · accountId · 다른 플레이어 닉네임 · 상대 좌표 · 상대 팀 번호**. 경기는 불투명 `ref`(서버 HMAC · `SESSION_SECRET` 파생 · 새 env 없음)로만 오간다.
- 좌표는 그 지도 크기로 나눈 **0~1**(왼쪽 위 0,0 · `replay-core.js` 원본은 cm). 시각은 경기 시작 기준 **초**(`atSec`).
- 경로 접두: 수강생 `/api/student-portal`(반장 요청의 `/api/portal` = 이것) · 트레이너 `/api/trainer-portal`. 범위 판정은 기존 복기 규칙 그대로(본인 · 맡은 트레이너 · 오너, 아니면 404).
- PUBG 원자료는 `replay` 비공개 버킷(§87)에만 둔다. 앱 응답은 아래 모양으로 줄인 것뿐이다.

### 9.43.1 경기 연결 — 복기 판 하나 = 경기 하나
- `GET  /api/student-portal/reviews/:id/games/:gameId/match-candidates` (트레이너도 같은 경로를 `/api/trainer-portal/...` 로)
  → `{ candidates:[{ ref, playedAt(KST ISO), map(한글 지도 이름), placement, mode }], reason? }`
  - 후보 = 그 수강생 `students.pubg_platform` · `pubg_name`(없으면 `pubg_account_id`)의 최근 경기(`findPlayer` → `relationships.matches` · ttl 0). **복기 판 지도와 같은 지도**를 위로, 같은 날 · 판 순서(`review_games.ord`)가 맞는 것을 먼저. 최대 12개.
  - `reason` = `no_pubg_name`(명부에 닉 없음) · `expired`(복기 작성일이 14일 넘음 — PUBG 경기 데이터 보관 14일) · `none`(그 기간 경기 0) · `rate_limited`(PUBG 10 RPM · 잠시 뒤).
  - **커스텀 · 이벤트 경기는 후보에서 뺀다**(`isCustomGame` · `isEventMode`).
- `PUT /api/student-portal/reviews/:id/games/:gameId/match` `{ ref }` | `{ ref: null }`(연결 끊기)
  - 연결하면 서버가 그 경기 원자료를 `replay` 버킷에 저장(§87 `replay_matches` 한 줄)하고 장면 만들기(9.43.2)를 줄 세운다. 응답 `{ linked: true, scene: { status } }`.
  - 한 경기를 같은 수강생의 두 판에 걸면 409 `already_linked`. 다른 수강생 복기에 같은 경기(같은 팀)가 걸리는 건 허용(듀오 · 스쿼드).
- 저장: `review_games` 에 `replay_match_id bigint references replay_matches(id)` · `linked_at` · `linked_by`(§88 · 더하기만).
- 경비 답(물음 3개)
  - 닉 보유: 명부(합쳐진 행 제외) active **78명 중 15명**만 `pubg_name` 이 있고 계정 id 는 14명(10/22 실측). → 연결 전에 **닉 채우기가 먼저**다. 수강생 앱 「배그 닉 등록」 한 칸(본인 입력 → `findPlayer` 로 확인 뒤 저장)을 같이 넣는 걸 권한다.
  - 보관 기간: PUBG 경기 · 텔레메트리 **14일**. 연결한 경기는 우리 버킷에 남아 14일 뒤에도 장면이 열린다. 연결 안 한 경기는 14일 뒤 못 찾는다.
  - 연결 비율: 셀 수 있다 — `review_games` 중 `replay_match_id` 있는 비율. 원장 화면 지표로 `GET /api/trainer-portal/tactics/link-rate` `{ games, linked, byTrainer }`.

### 9.43.2 그 판 장면
- `GET /api/student-portal/reviews/:id/games/:gameId/scene` (트레이너 경로 같음)
```
{ status: "ready" | "reading" | "queued" | "failed" | "unlinked",
  map, mapSizeM, placement,
  knockdowns: [ { idx, phase, atSec, x, y, inVehicle,
                  attacker: { distanceM, bearingDeg },          // 내 위치에서 공격자 쪽 · 북 0° 시계방향 · 좌표 · 닉 없음
                  facts: { outsideNextM, sinceAnnounceSec, aliveTeams } } ],
  path: [ [x, y, atSec] ],                                      // 본인만 · 5초 간격 · 착지 전 비행기 구간 제외
  zones: [ { phase, announceSec, safe: { cx, cy, r }, warn: { cx, cy, r } } ] }
```
  - `knockdowns` = 그 수강생이 **기절당한** 순간(`LogPlayerMakeGroggy` victim = 본인). 기절 없이 바로 죽은 경우는 `LogPlayerKillV2` 를 같은 모양으로 넣고 `kind:"kill"` 을 붙인다.
  - `facts.outsideNextM` = 그 시각 다음 원(흰 원 · `poisonGasWarning`) 밖이면 원 가장자리까지 m, 안이면 `0`, 다음 원 공개 전이면 `null`.
  - `facts.sinceAnnounceSec` = 직전 「원 공개」(`LogPhaseChange` 정수 페이즈)부터 지난 초. 원 공개 전이면 `null`.
  - `facts.aliveTeams` = 그 시각 직전 `LogGameStatePeriodic.numAliveTeams`.
  - `zones[].safe` = 파란 원(`safetyZone`) · `warn` = 흰 원(`poisonGasWarning`) · 반지름 0~1(지도 크기 비).
  - `status` — 연결 직후 `queued` → 읽는 중 `reading` → `ready`. 원자료를 못 받으면 `failed`(14일 지남 · PUBG 오류). 앱은 `reading` 동안 5초 간격으로 다시 묻는다(최대 2분).
  - 저장: 만든 장면은 `review_game_scenes`(game_id PK · status · scene jsonb · parser_version · built_at · §88)에 둔다. 같은 판은 다시 계산하지 않는다(파서 버전이 바뀌면 다시).
- **공개 범위: 오너 결정 대기.** 그 전까지 서버는 **본인 · 맡은 트레이너 · 오너만**(반장 권고와 같음). 복기 `visibility` 가 group · students 여도 장면은 열지 않는다.

### 9.43.3 페이즈 원 크기
- `GET /api/student-portal/tactics/zone-sizes` · `GET /api/trainer-portal/tactics/zone-sizes`
  → `{ maps: { [mapKey]: [ { phase, safeRadiusM, warnRadiusM, source: "measured", sampleSize, sourceNote } ] }, updatedAt }`
  - `measured` = 우리 버킷 경기(`replay_matches`)의 페이즈별 반지름 **중앙값**. **sampleSize 30 미만인 칸은 응답에서 뺀다**(앱이 「표본 부족」을 따로 그릴 필요 없음).
  - `official` 은 지금 없다 — PUBG 가 페이즈별 반지름을 공식 표로 내지 않는다(텔레메트리 실측만 있음). 표가 생기면 `source:"official"` 로 같은 모양에 넣는다.
  - 하루 한 번 다시 계산 · 캐시. 경기 수가 쌓이기 전(첫 몇 주)에는 지도 대부분이 빈 배열일 수 있다.

### 9.43.4 내 기절 지점 모음
- `GET /api/student-portal/me/knockdowns?map=&limit=`(기본 100 · 최대 300)
- `GET /api/trainer-portal/students/:id/knockdowns?map=&limit=` — 맡은 트레이너 · 오너, 아니면 404 `student_not_found`
```
{ items: [ { reviewId, gameId, playedAt, map, phase, x, y, inVehicle,
             attacker: { distanceM, bearingDeg }, facts, cardNo | null } ],
  summary: { byPhase: { "1": n, … }, outsideNext: n, thisWeek: n, lastWeek: n },
  sampleSize }
```
  - 출처 = 연결된 복기 판의 장면(9.43.2)만. 복기에 안 건 경기는 넣지 않는다(→ `reviewId` · `gameId` 는 지금 항상 값이 있다 · null 은 나중에 「자동 저장 경기」를 넣을 자리).
  - `cardNo` = 트레이너가 그 기절에 붙인 카드 번호(9.43.5)만. **자동 후보는 내지 않는다.**
  - `thisWeek` · `lastWeek` = KST 월요일 0시 기준.

### 9.43.5 첨삭 요청 · 대기열 · 새 첨삭 · 카드 카탈로그
- `POST /api/student-portal/reviews/:id/feedback-requests` `{ gameId, knockdownIdx | null }` → `{ requestId, status:"open" }`
  - 같은 판 · 같은 기절에 열린 요청이 있으면 409 `already_requested`. 수강생당 열린 요청 최대 5개(넘으면 409 `too_many_open`).
  - 저장: `review_feedback_requests`(id · review_id · game_id · knockdown_idx · student_id · status open/answered/closed · created_at · answered_at · answered_by · §88).
  - 맡은 트레이너에게 트레이너봇 DM 한 줄(트레이너봇 세션 몫 · 이 절은 데이터만).
- `GET /api/trainer-portal/feedback-requests?status=open` — 맡은 수강생만 · **오래된 것부터** · `{ items:[{ requestId, reviewId, gameId, knockdownIdx, student:{ studentId, nick }, createdAt, waitingHours }] }`
- 트레이너 그리기 — mri-student-app `docs/tactical-map.md` §4 의 두 라우트를 **그 문서 모양 그대로** 받는다(경비가 본문을 받아 이 절에 붙인다 · 지금은 자리만).
  - 그리기를 저장하면 그 요청이 `answered` 가 되고, 수강생 복기 목록 · 홈의 기존 `unreadFeedback`(review-api.cjs 의 그 키)이 1 올라간다. 새 키는 만들지 않는다.
- `GET /api/student-portal/cards` · `GET /api/trainer-portal/cards` → `[ { no, title, why, instead } ]`
  - 정본 = 저장소 JSON 한 파일(`replay-cards.json` · 오너 문장 그대로). 지금 저장소 main 에는 기준 **#001 하나**(`replay-criteria.json`)뿐이고, 카드 20장 v0 는 `claude/replay-public-parked` 에 보관 중이다 → **오너가 문장을 확정한 카드만** main 에 올린다. 확정 전 응답은 확정된 것만(0~n장).
  - 트레이너가 기절에 카드를 붙이는 쓰기: `PUT /api/trainer-portal/reviews/:id/games/:gameId/knockdowns/:idx/card` `{ cardNo | null }`(§88 `review_knockdown_cards`).

### 9.43.6 예약에 복기 싣기
- 수강생 `POST /api/student-portal/bookings` 본문에 **선택 칸** `reviewRef: { reviewId, gameId }` 추가(지금 키 `slotId` · `durationMin` 옆).
  - 본인 복기 · 본인 판만. 아니면 400 `invalid_body`(예약 자체는 막지 않게 — 잘못된 `reviewRef` 는 무시하지 않고 400 으로 돌려 앱이 고치게 한다).
  - 저장: `slot_bookings.review_game_id bigint`(§88 · 더하기만).
- 트레이너 수업 상세(기존 응답)에 `review: { reviewId, gameId, map, sceneStatus } | null` 이 붙는다 → 그 장면으로 가는 링크.
- **판수 · 선차감 · 정원 판정은 지금 그대로**(이 칸은 판정에 쓰지 않는다).

### 9.43.7 DDL §88 초안(더하기만 · 실행 전 · 정본 = `supabase_admin_panel.sql` 에 서버 PR 과 같이)
- `review_games` + `replay_match_id` · `linked_at` · `linked_by`
- 새 표 `review_game_scenes` · `review_feedback_requests` · `review_knockdown_cards`
- `slot_bookings` + `review_game_id`
- 전부 RLS on · service_role 만. 실행은 경비(A 구간 · 스냅샷 → 실행 → 검증 → notify). `REQUIRED_SCHEMA` 에 같이 올린다.

### 9.43.8 내보내기 순서
Railway 배포 재개 → #608 · #610(가격) → **§87 실행 상태 확인 · 버킷 확인** → 서버 PR ①(9.43.1 연결 + §88 + 9.43.2 장면) → ②(9.43.3 원 크기 · 9.43.4 모음) → ③(9.43.5 첨삭 · 카드 · 9.43.6 예약). 앱은 ① 배포 뒤 연결 화면부터.
- 복기AI #589 는 이미 main 에 머지됐다(10/22 02:23 KST · 엔진만 · 운영진 전용 `/api/replay/*`). 배포가 멈춰 있어 **서버에는 아직 안 올라갔다**(10/19 코드). 배포 재개 때 같이 올라간다.

### 9.43.9 반장 물음 ⑦ 답
- `replay_matches` 에 기절 · 원 · 내 위치가 있나 → **없다.** 그 표는 목록(platform · match_id · team_id · map · played_at · storage_path)뿐이고, 사건은 버킷 파일(`replay/{platform}/{matchId}/{teamId}.json.gz` · 한 팀으로 줄인 텔레메트리)에만 있다. 장면은 그 파일에서 다시 뽑는다(9.43.2 → `review_game_scenes` 에 결과만 저장).
  - 운영 DB 에 `replay_matches` 표는 있다(10/22 실측). 다만 저장소 SQL 머리말에는 「실행 완료」 표시가 없어, 행 수 · 버킷 확인을 배포 재개 때 경비가 한 번 더 한다(오늘은 DB 연결 오류로 못 셈).
- 키 이름(`replay-core.js` 가 실제로 읽는 것)
  - 기절: `LogPlayerMakeGroggy` — `attacker` · `victim`(각 `accountId` · `name` · `location{x,y,z}` · `teamId`) · `damageCauserName` · `distance`.
  - 상태: `LogGameStatePeriodic.gameState` — `safetyZonePosition` · `safetyZoneRadius`(파란 원) · `poisonGasWarningPosition` · `poisonGasWarningRadius`(흰 원) · `redZonePosition/Radius` · `numAliveTeams` · `numAlivePlayers` · `common.isGame`.
  - 위치: `LogPlayerPosition.character.location{x,y,z}` · `health` · `isInBlueZone` · `vehicle.vehicleType`.
  - 시각: 모든 이벤트 `_D` → 경기 시작(`LogMatchStart._D`) 기준 초.
- 원 발표 시각 찾는 법: `LogPhaseChange.phase`(또는 `common.isGame`)가 **정수로 바뀐 첫 순간 = 「N페이즈 원 공개」**, `.5` 가 붙은 첫 순간 = 「수축 시작」(`replay-core.js` `phases[]`). `LogGameStatePeriodic` 의 흰 원 좌표가 바뀐 첫 샘플과 같은 순간이라 교차 확인할 수 있다. `remainsTime` · `elapsedTime` 은 지금 읽지 않는다(필요 없음).
- 주의 1: `trimTeam` 은 우리 팀 사건만 남긴다 → 공격자 거리 · 방향은 `LogPlayerMakeGroggy` 의 `attacker.location` 으로 구한다(상대 경로는 없음 · 그래서 공격자는 거리 · 방향 한 점만 낸다).
- 주의 2(오너 확인 필요): `docs/replay-ai.md` 10/21 결정 — 공개 화면을 보관한 이유 중 하나가 **「PUBG API 이용 약관상 공개 사용은 무료여야 한다」**였다. 전술 지도가 유료 상품의 일부가 되면 이 약관에 걸릴 수 있다 → **유료로 팔지, 수강생 무료 기능으로 둘지 오너 판단을 받고 서버 PR ③ 전에 정한다.**

## 9.44 앱 전수 검토 10/28 — 미연결 수강생 · 그룹 수업 닫기 · 지난 칸 (2026-10-28 · 지휘 주문 「앱 전수 검토 급함 2건」 · 오너 「앱검토나 획기적인 기획안 검토해봐」) · **9.44.1 · 9.44.4 = 서버(이 PR) · 9.44.2 · 9.44.3 = 계약 초안 · 오너 OK 전 실행 없음 · DDL 없음**

실측(10/28 · 읽기만): 활동 중 80명 중 **앱 미연결 52명**(현태 24 · 준구 15 · 원장 6 · 담당 없음 7). 그중 디코 닉이 적힌 사람 **4명**(전부 현태 담당).
지난 시각인데 `open` 인 칸 **188개**(개인 126 · 참여형 47 · 직강 13 · 관전형 2).

### 9.44.1 미연결 목록 — 트레이너 홈 카드용 (`GET /api/trainer-portal/students`)
- 새 쿼리 **`linked=no|yes`** — `no` = 앱 미연결(`appLinked:false`)만 · `yes` = 연결된 사람만 · 생략 = 지금과 같음. 그 밖의 값은 400.
- 응답 `counts` 에 **`unlinked`** 추가 = 내 범위의 **활동 중 · 미연결 · 테스트 계정 아님** 수(필터와 무관하게 같은 값 — 카드 숫자).
- 카드에 쓰는 칸은 이미 있다: 이름(`displayName`) · 마지막 수업(`lastLessonOn`) · `appLinked`. 범위 = 기존 규칙 그대로(트레이너 = 자기 담당 · 원장 = 전체).
- **디코 닉은 이 응답에 넣지 않는다** — 트레이너 응답 가드(`scrubTrainer`)가 `discord` 줄기 키를 막는다. 닉이 꼭 필요하면 이름을 바꾼 별도 키(`contactNick`)로 계약을 다시 연다(앱 요청 시).
- 예: `GET /students?state=active&linked=no&limit=50` → 미연결 활동 수강생, `counts.unlinked` = 카드 숫자.

### 9.44.2 연결 안내 DM — 초안만 · **오너 OK 전 발송 없음**
- **봇은 `discord_id` 가 없는 사람에게 DM 을 못 보낸다.** 미연결 = 바로 그 칸이 비어 있는 사람이라 봇 직접 발송 대상은 **0명**이다.
- 닉이 적힌 4명은 서버(길드) 회원 닉 검색으로 찾을 수 있지만 닉 일치 = 본인 확인이 아니다 → 잘못 보내면 남의 판수 안내가 간다. 그래서 길을 둘로 나눈다.
  - **A(권장) · 트레이너가 보낸다**: 9.44.1 카드에서 이름을 보고 트레이너가 평소 쓰는 DM 으로 아래 문안을 붙여 보낸다. 대상 52명(현태 24 · 준구 15 · 원장 6 · 담당 없음 7 → 원장 몫).
  - B · 봇이 닉으로 찾아 보낸다: 4명 한정 · 닉 정확 일치 1명일 때만 · 오너 OK 뒤 · 보낸 결과 표(#번호 · 보냄/못 찾음)만 남긴다.
- 문안(수강생용 · ui-copy):
  > 안녕하세요! 👋 MRI 앱에서 남은 판수랑 수업 기록을 바로 볼 수 있어요. mriacademy.gg 에서 수강 등록 때 쓴 Discord 계정으로 로그인하면 돼요. 처음 한 번만 연결하면 끝이에요. 막히면 담당 트레이너에게 편하게 물어보세요
- 오너가 정할 것 한 줄: **「A(트레이너가 보냄) / B(봇이 4명만) / 둘 다」**.

### 9.44.3 그룹 수업(참여형 · 관전형) 자동 완료 — 계약 초안 · **구현 전 · 오너 결정 대기**
- §9.39 는 개인 레슨만 자동 완료한다. 그룹 칸은 지금 트레이너가 「수업 기록」으로 닫아야 하고, 안 닫으면 `booked` 로 남는다(예: 예약 115 · 116 — 10/27 22:00 참여형).
- 초안: 그룹 칸이 끝난 뒤 **24시간** 안에 트레이너가 안 닫으면 그 칸의 `booked` 예약을 **예약 길이대로 `done`** 으로 바꾸고 판수를 확정한다(§9.39.3 와 같은 틀 · 칸 하나 = 예약 여러 개를 한 번에). 결석은 지금처럼 트레이너가 「안 옴」으로 고친다(§9.39.4 고치기 창 그대로).
- 판수 · 정산이 움직이는 규칙 변경이라 **오너 결정 버튼 한 줄**: **「그룹도 24시간 자동 완료 켜기 / 지금처럼 트레이너가 닫기」**. 켜기면 §9.39 자동 완료 함수(DDL §86)를 그룹까지 넓히는 함수 교체(B 등급)가 필요하다.
- 그때까지: 115 · 116 은 **이미 있는 매일 아침 「닫지 않은 수업」 DM(§9.34 · `unclosed-lessons.cjs`)** 대상에 들어간다 — 이 DM 은 수업 종류와 무관하게 끝난 `booked` 를 센다. 따로 보내지 않는다.

### 9.44.4 지난 칸 — 화면 집계에서 빼기 · 직강 출석 뒤 칸 닫기 (이 PR · DDL 없음)
- `GET /api/trainer-portal/slots` 각 칸에 **`ended: boolean`**(시작 + 길이 ≤ 지금) 추가. 앱은 「열린 칸 n개」 같은 집계에서 `ended:true` 를 뺀다. 칸 목록 자체는 그대로 내려간다(지난 예약 닫기에 필요).
- 원장 대시보드 열린 칸 수는 이미 `slot_start >= now` 로 센다 — 바꿀 것 없음.
- **직강 출석 뒤 칸 닫기**: `POST /slots/:id/attendance` · 직강 예약 `complete` 가 성공하면 그 칸이 **이미 끝났고 `open` 일 때만** `closed` 로 바꾼다(`status=eq.open` 조건부 · 실패해도 출석 응답은 그대로). 시작 전 칸은 건드리지 않는다.
  출석 함수(`record_course_attendance`) 본문은 바꾸지 않는다 — 서버가 뒤따라 닫으므로 **DDL 없음**.
- **지난 188칸 일괄 닫기는 하지 않는다** — 기존 데이터 변경(B 등급)이고, `ended` 로 화면에서 이미 빠진다. 필요하면 오너 OK 뒤 따로.

## 9.45 토스뱅크 입금 알림 → 열린 신청 짝 찾기 → 오너 DM (2026-10-28 · 지휘 주문 · 오너 「입금되면 나한테 상담하라고 지시 … 토스뱅크 알람연동도 자동화」 · 「수익화 모델 최우선」) · **계약 + 서버(Draft) · DDL §88(더하기만 · 실행 전) · 새 env `BANK_ALERT_SECRET`(오너)** · 설계 · 폰 설정 = `docs/bank-alerts.md` §9 · §10

토스뱅크는 개인용 공개 API 가 없다 → 오너 안드로이드 폰의 토스 푸시 알림을 MacroDroid 가 서버로 넘긴다. 서버는 쌓고, 입금이면 짝 후보를 찾아 오너에게 알린다.
**돈 기록은 자동으로 쓰지 않는다** — `payments` 행 · 결제 신청 승인 · 신청 상태 변경 없음. 확정은 지금처럼 회계 대조 · 오너(통장 1줄 = payments 1행).

### 9.45.1 받는 주소 — `POST /hooks/bank-alert` (= `POST /api/bank-alerts` · 같은 처리)
- 비밀 값: 머리글 **`X-Bank-Alert-Key`**(또는 본문 `key=`) ↔ env **`BANK_ALERT_SECRET`**(Railway · 서버 서비스 Variables · 24자 이상 · 오너가 넣는다). 없으면 503 `not_configured`. 주소 뒤 `?key=` 는 받지 않는다.
- 본문(`text/plain`): `account=toss` · 선택 `posted=<기기 시각>` · `app=` · `test=1` → `---` 줄 → 알림 제목 · 내용. JSON `{ account, title, text, posted }` 도 받는다.
- 응답: 200 `{ ok, saved: true, parse, match? }` · 200 `{ saved: false, duplicate: true }`(같은 알림 다시) · 200 `{ test: true }` · 400 · 401 · 429(분당 30) · 503 `table_missing`(§88 실행 전).
- 시각 세 가지: 알림 글의 시각(`occurred_at` · KST 로 읽음) · 기기 시각(`posted_at`) · 서버가 받은 시각(`received_at`).

### 9.45.2 저장 — `bank_alerts`(§88 · 새 표 하나 · 더하기만)
- 뽑은 값: 입금/출금 · 금액(콤마 · 「원」) · 잔액 · 입금자 이름(입금 줄만 · 20자). 다 못 읽어도 줄은 남는다(`parse_status` `partial` · `unparsed`).
- 원문은 **계좌 모양을 「[계좌]」로 가린 뒤** `raw_masked`(500자)에 저장 — 별표 낀 숫자 · 하이픈 숫자 묶음 · 쉼표 없는 8자리 넘는 숫자. 계좌 번호는 표 · 로그 · 문서 · 보고 어디에도 없다.
- 같은 알림 두 번 = 한 줄(통장 이름표 + 알림 글 sha256 · 유일 색인). 로그에는 상태 · 번호만(금액 · 이름 없음).

### 9.45.3 짝 규칙 (toss 통장 · 입금 · 금액 읽은 줄만)
| 대상 | 열린 조건 | 금액 |
|---|---|---|
| 결제 신청 `payment_requests` | `status = pending` | `amount` |
| 레벨 테스트 신청 `intake_applications` | `status` `booked` · `tested` · 입금 확인 전 | 레벨 테스트비(`config/payments.js` `levelTest`) |
| 상담 `consults` | `paid_status = unpaid` | `fee` |
- **금액 같음 + 이름 비슷 + 입금 시각 기준 48시간 안에 만든 신청**(입금보다 1시간 넘게 뒤에 만든 신청은 제외).
- 이름 비슷: 공백 · 기호 빼고 같으면 2점, 한쪽이 다른 쪽을 품으면 1점(성 빠짐 · 「보호자(자녀)」 괄호 안). 이름 없는 입금은 짝으로 정하지 않는다.
- 결과 `match_status`: `matched`(최고 점수 하나 → `match_kind` · `match_ref` 에 번호) · `multiple`(같은 점수 여럿) · `none`.

### 9.45.4 오너 DM — 줄마다 한 통
- `matched`: `💰 입금 확인 · 45,000원 · ○○○ · 10/28 15:00` / `짝: 결제 신청 #41 · 레슨` / `→ 상담 진행해 주세요` / `(결제 기록은 지금처럼 회계 대조 · 승인으로 확정)`
- `multiple`: `짝 후보가 n개라 못 골랐어요: 결제 신청 #41, 상담 신청 #9` / `→ 통장 보고 맞는 신청을 골라 진행해 주세요`
- `none`: `💰 짝 없는 입금 · …` / `48시간 안 열린 신청 중 금액 · 이름이 맞는 게 없어요` / (`참고 · 금액만 같은 신청: …` 3개까지) / `→ 누구 입금인지 확인해 주세요`
- 출금 · 못 읽은 알림 · 취소 알림 · 킬내기 통장(`sabi`) = 저장만 · DM 없음.
- **DM 폭탄 없음**: `notified_at` 을 조건부(`is null`)로 먼저 잡은 경우에만 보낸다 · 실패하면 `notify_failed_at` 이 남고 정해진 차례에만 다시 알린다(§9.45.8) · 같은 알림 재전송은 저장 단계에서 끝난다.
- 짝 찾기가 실패해도 받기 응답은 200 이고 줄은 저장돼 있다.

### 9.45.5 순서 · 오너 할 일
1. 이 PR(Draft) 검수 → 지휘 판단으로 §88 실행(스냅샷 → 실행 → 검증 → notify · 세션) → 실측 확인 뒤 Draft 해제 → 머지 · 배포 · 부팅(`[schema] OK (optional) bank_alerts.*`).
2. 오너: env `BANK_ALERT_SECRET` 넣기 → 폰 설정(`docs/bank-alerts.md` §10) → `test=1` 시험 → 1원 입금으로 실측.
- 종전 Draft #535(킬내기 통장 · DDL 초안 §69)는 이 PR 이 품는다 — §69 는 §88 로 옮겼다.

### 9.45.6 자동 입금 완료 — 번호 + 이름 + 20,000원 (2026-11-14 · 총무 주문 · 오너 OK 버튼 「자동으로 바꾸기」) · **DDL 없음 · 새 env 없음**
- 계기: 11/13 오너 「웹사이트신청한거자체 이렇게입금한건데 왜네가모르지? 검수방법 바꿔」. 이 절까지는 짝 후보만 알렸다.
- **자동 대상(셋 다 맞을 때만)**: ① 짝이 하나로 정해짐(`matched`) · 상담 신청(`consults`) ② 입금자명 끝 두 자리 = 그 상담 번호(§9.64.3 `consultCode`)이고 앞 이름이 신청 이름과 비슷함(점수 3) ③ 금액 = **20,000원**.
- **바꾸는 것**: 그 상담의 `paid_status` → `paid` · `intake_state` → `confirmed`(조건 `paid_status = unpaid` · `status ≠ cancelled` · 줄을 잡은 쪽만 한 번). `payments` 는 만들지 않는다(통장 1줄 = payments 1행은 지금처럼 회계 대조).
- `intake_state` 를 같이 `confirmed` 로 두므로 `level-test-intake.cjs` 의 「신청 완료」 원장 DM 은 따로 안 나간다 — 이 절의 DM 한 통이 그 몫이다.
- **오너 DM**: 자동이면 `💰 입금 확인 · 20,000원 · 홍길동48 · 11/14 15:28` / `상담 신청 #48 입금 완료로 바꿨어요(번호 · 이름 · 20,000원 일치)` / `→ 상담 진행해 주세요`. 대상이었는데 이미 입금 완료 · 취소된 신청이면 바꾸지 않고 「신청 상태를 직접 확인해 주세요」.
- **그 밖은 그대로 후보만**: 번호 없이 이름만 맞음 · 번호만 맞고 이름 다름 · 20,000원이 아닌 금액 · 결제 신청 · 레벨 테스트 신청 표.
- 함께 고친 것: 알림 글 읽기(`parseAlert`)가 「홍길동48님」처럼 **끝에 숫자가 붙은 입금자명을 버리던 문제** — 숫자 1~3자리까지 이름으로 읽는다(긴 숫자는 계좌 모양이라 여전히 이름이 아니다). 이 때문에 §9.64.3 번호 짝은 지금까지 한 번도 걸릴 수 없었다.
- 로그: `[bank-match] id=… match=matched consult#48 auto=paid dm=sent`(금액 · 이름 없음).

### 9.45.7 짝 없는 입금 추론 + 원클릭 반영 + 트레이너 P 자동 치환 (2026-12-02 · 오너 「왜 짝 없는 입금이라 오는 거임? 추론해서 네가 확인할 순 없어? 내가 또 개입해야 되잖아」 → 확정 「29만원 외 레슨 금액은 다 트레이너 포인트로 치환 · 폭시만 예외로 내가 맡는 거야」) · **DDL 없음 · env 2개(선택 · `AUTO_MATCH_KNOWN_STUDENT` · `BANK_AUTO_EXCLUDE_STUDENTS`)**
- **계기(12/2 실측 · bank_alerts #27 · #28)**: 토스뱅크 푸시 ② 「290,000원 입금 ⏎ ○○○ → 내 토스뱅크 개인사업자 통장」. `parseAlert` 가 **입금자 이름을 못 읽어**(`counterparty` null) 48시간 짝도 못 보고 「짝 없는 입금」만 갔다.
  원인은 (A) 읽기 규칙 — 이름 줄이 「이름만 있는 줄」도 「○○님」도 아니었다. 종전 시험 픽스처 `tossInTitle` 이 이 모양인데 이름을 검사하지 않아 못 잡았다. 11/30 이후 토스 푸시 전부(#12 20,000 · #13 140,000 「gmi폭시」 · #15 135,000 · #27 · #28)가 같은 이유로 이름이 비었다.
  (B) 48시간 창 · (C) 명부 상태는 보조 원인. 두 건의 정체(오너 확정): 09:14 290,000 = **이무리 직강**(심화 8회 가격 = 현 단일가 · 11/30 사이트 상담 #60 신청자) · 10:30 140,000 = 박지운(명부 #99) **일반 트레이너 레슨 P**(33P 옛 가격 재결제). **폭시는 박지운과 다른 사람**(12/2 정정) — 폭시만 오너가 직강 회차로 직접 맡는 예외.
- **단위(오너 정정 12/2)**: 레슨은 **P** · 이무리 직강은 **회**. DM · 버튼 · 후보 줄 어디에도 「판」을 쓰지 않는다(저장 칸 `games` 는 그대로 · 1판 = 1P).
- **읽기 보강**: 「이름 → 내 … 통장」 · 「이름 n원 입금」 · 「입금 n원 이름」 모양도 입금자 이름으로 읽는다(「내」 · 「사업자」 · 「통장」 은 이름이 아니다). 이름 비교는 **클랜 · 아카데미 꼬리표(`gmi` · `GmI` · `mri` · `MRI` + 공백 · 기호)를 떼고도** 본다(11/30 실측 「gmi폭시」 → 「폭시」). 명부 찾기는 `students.name` · **`students.discord_nick`(「닉」 · 「닉#1234」)** · `student_aliases.alias` 정확 일치.
- **정가표 `config/payments.js` `DEPOSIT_PRODUCTS`**(결제 트랙 · 읽기만 · 금액 정확 일치만): 12/1 P 상품표(§9.82.2 · 10P 55,000 · 20P 105,000 · 30P 150,000/회원 135,000 · 100P 480,000/회원 432,000) · 옛 레슨 10 · 21 · 33P(12/31 까지 재결제 1회 · `legacyUntil`) · 99P(판매 종료) · 레벨 테스트 · **이무리 직강 8회 290,000(심화 · 현 단일가 · 10/19 결정) · 16회 550,000 · 옛 초급 250,000 · 옛 중급 270,000** · 옛 세트 280,000 · 340,000 · 405,000(§18d 가 분해하는 금액과 같다) · 통합반 429,000 · 주말 자유반 199,000/149,000/39,000(2026-12-13 인하 · §9.86.7) · 배린이반 99,000. 화면 · 앱 상품표(`PRODUCT_KEYS`)와 별개라 어디에도 상품이 생기지 않는다. §9.82.4 의 본 상품표 키 추가는 별건.
- **추론 순서(48시간 짝 `none` 일 때만)** → DM 「후보」 줄 + 버튼(오너만 · DM 에만) · **어느 줄도 「이 상품이다」로 단정하지 않는다** · 금액이 두 상품에 걸리면 둘 다 적고 버튼 없음:
  | 순위 | 본다 | 하나면 | 여럿이면 |
  |---|---|---|---|
  | 2 | 14일 안 신청(같은 셋 표 · 이름 + 금액) | 결제 신청 → 「결제 신청 #N 승인」 버튼 · 상담 · 레벨 테스트 신청은 적기만 | 참고만(버튼 없음) |
  | 3 | 명부 이름 · 디코 닉 · 별칭 정확 일치 + 정가표 금액 하나 | 「후보: 명부 ○○ #id · 담당 · 잔여 nP · 상품 후보 33P(옛 가격)」 + 「33P 로 반영」(라벨 = 고른 상품) · 직강이면 「이무리 직강 8회 로 반영」 | **동명이인 = 버튼 없음**(오매칭 차단) · 명부에 없으면 이름 같은 최근 14일 신청 참고 + 「새 수강생 · ○○ 로 반영」 |
  | 4 | 입금자명 없음 — 최근 7일 금액 같은 대기 결제 신청 | 그 신청 승인 버튼 | 잔여 ≤ 5P 수강생 후보(5명 · 버튼 4개) |
  - 버튼 줄 끝은 늘 「다른 상품 · 직접 처리」 — 레슨 금액을 직강 회차로 돌리기로 합의한 건(폭시)처럼 표에 없는 예외는 여기로.
- **버튼 = 결제 신청 생성 + 승인 한 번에**: `payment_requests` 한 줄(`requested_by` `bank:<알림 번호>` · `memo` 「통장 알림 #n 추론 · 입금자 ○○○」 · 입금일 = 알림 시각 KST · 담당 = 수강생 담당 없으면 원장) → `status` approved(`decided_by` = 누른 오너) → **§18d 가 판수 · 상담 · 세트를 본표에**(강의 · 기타는 종전처럼 수동 편입 · DM 에 그렇게 적는다) → `bank_alerts` 줄 `matched · payment_request · #N`(조건부 · 두 번 눌러도 한 번) → 예비 수강생은 정식(§9.41.4 와 같다).
  막는 것: 같은 수강생 · 같은 금액 신청이 대기 중이거나 14일 안 승인(§9.40 과 같은 규칙) · 금액 불일치 · 새 수강생인데 같은 이름이 있음 · 오너 아닌 사람. 트리거가 거부하면(잠금월 등) 신청은 대기 그대로 두고 사유를 DM 에 보인다.
- **자동 치환(기본 켬 · 오너 확정 12/2)**: 3순위가 **명부 한 명 + 레슨 P 상품 하나**(현행 · 옛 가격 다)면 버튼 없이 서버가 바로 반영하고 DM 「이름이 명부에 하나뿐이고 레슨 금액이라 트레이너 P로 자동 반영했어요 / 결제 신청 #N 승인 · ○○ #id · 33P(옛 가격) / payments #P · 등록 #E」(`decided_by` = `auto`).
  **자동이 아닌 것**: 직강(회) · 세트 · 기타 금액 · 동명이인 · 새 이름 · 이름 없는 입금 · 금액 겹침 · 살아 있는 같은 금액 신청 → 버튼 · 참고.
  env(선택 · Railway · 넣는 건 오너): `AUTO_MATCH_KNOWN_STUDENT=0` 이면 끈다(버튼만) · `BANK_AUTO_EXCLUDE_STUDENTS=명부번호,…` 는 원장이 직접 맡는 수강생(폭시)을 자동에서 뺀다 — DM 「○○ #id 은 원장이 직접 맡는 수강생이라 자동 반영 안 해요」 + 버튼. ⚠️ 폭시의 명부 번호는 오너가 확인해 넣는다(명부에 오성민 #118 · 폭시 #165 두 행이 있다 — 같은 사람이면 병합은 별건).
  ⚠️ 켜진 채로는 **payments 가 사람 손 없이 생긴다**(영구 Level 0 영역) — 오너 확정(「나머지 29만원 외엔 다 트레이너 포인트로 치환하면 됨」)으로 켰다. 끄는 건 env 한 줄.
- 11/30 · 12/2 건은 이 PR 이 **소급하지 않는다**(알림 줄은 이미 `notified_at`) — 11/30 13:40 「gmi폭시」 140,000(#13)은 `payment_requests` · `payments` 어디에도 없다(미반영 · 오너 직접 처리 대상) · 11/30 13:34 20,000(#12 · 상담 #60 레벨 테스트비 · 상담은 아직 unpaid) · 11/30 15:50 135,000(#15 · payments #314 수동 기입됨).
- 함께 바뀐 것 없음: 48시간 짝(`matched` · `multiple`) 문안 · §9.45.6 자동 입금 완료 · 채널 한 줄(§11) 그대로. 시험 `scripts/bank-alerts.test.cjs` §9.45.7 블록(가짜 DB · 가짜 §18d · 꼬리표 닉).

### 9.45.8 두 번 들어가는 것 막기 (2026-12-30)

「이 입금의 포인트가 이미 들어갔나」와 「이 신청의 돈이 이미 쓰였나」는 한곳(`bank-match.cjs` 의 `ledger` · `settleUp`)에서만 정한다. 저절로 넣기 · DM 버튼 · 신청 카드가 모두 이 판단을 쓴다.

1. 같은 분의 신청과 입금을 모은다. 명부 번호가 같거나, 수강생 이름 · 별칭 · 디코 닉 · 신청에 적은 입금자 이름이 같으면 같은 분이다. 신청에 명부 번호가 있어도 입금자 이름으로 찾는다.
2. 입금 없이 카드로 먼저 승인한 신청이 아직 안 쓴 입금을 하나씩 가져간다. 금액이 같은 것부터, 승인한 뒤 14일 안에 온 것(알림이 늦게 올 수 있어 금액이 달라도)과 신청하기 앞에 온 것(금액이 같으면 14일 · 다르면 48시간)만. 금액이 다른 돈은 레슨 가격일 때만 갚은 것으로 친다. 직강 · 차액 입금이 먼저 승인한 신청을 갚은 것으로 잡히면 정작 그 신청의 돈이 늦게 왔을 때 묻지 않기 때문이다.
3. 남은 입금만 새 신청이나 새 포인트에 쓴다. 남은 것이 없으면 원장에게 묻는다. 답하지 않은 알림과 「같은 입금」은 돈으로 세지 않고, 반려 · 무효가 된 신청에 이어진 입금은 다시 쓸 수 있는 돈으로 본다.

입금 기록(`bank_alerts`) 한 줄은 신청 하나에만 이어진다. 새 표 · 새 칸 없음(`match_status` · `match_kind` · `match_ref` · `notified_at` · `notify_failed_at` 을 그대로 쓴다). 화면 · API 모양 변화 없음.

| 때 | 하는 일 |
|---|---|
| 입금이 들어왔는데 같은 분의 대기 중 포인트 신청이 있음(금액이 달라도) | 저절로 넣지 않는다. DM 에 받은 금액 · 신청 번호 · 신청 금액과 고를 것을 적고 `bankgo` 버튼을 누르면 넣는다. 그 사이 신청이 바뀌면 다시 묻는다 |
| 같은 금액 신청이 14일 안에 승인됨 · 짝 입금 없이 14일 안에 승인한 포인트 신청이 있음(금액이 달라도 · 둘 다 승인한 때로 잰다) | 위와 같다 |
| 답하지 않은 입금이 있는데, 그 뒤 14일 안에 금액이 다른 포인트 신청을 만들어 짝 입금 없이 승인함 | 옛 입금 글의 반영 버튼과 옛 입금과 짝인 신청의 승인은 한 번 더 묻는다. 따로 들어온 돈이면 물은 뒤 넣는다. 뒤에 승인한 신청의 입금이 따로 와 있으면 묻지 않는다 |
| 명부 번호가 빈 대기 신청(트레이너가 별칭으로 올림 등) | 이름 · 별칭 · 디코 닉 · 입금자명이 같으면 그분의 신청으로 보고 위와 같이 묻는다 |
| 입금과 맞는 신청이 있는데, 입금 없이 먼저 승인한 같은 분의 신청도 있음 | 짝짓지 않고 묻는다. 먼저 승인한 신청의 돈이 늦게 알려진 것일 수 있다. 신청이 하나 남았으면 `bankreq:{입금}:{신청}:go:{본 신청}` 버튼으로 승인할 수 있다 |
| 입금자 이름이 명부에는 없고 신청에만 적혀 있음 | 그 신청의 수강생을 후보로 보인다. 저절로 넣지는 않는다. 명부의 다른 수강생과 이름이 같으면 두 사람 버튼을 함께 단다 |
| 신청 카드에서 승인을 누름(`payreq_go` · `approveCard`) | 위 순서로 이 신청 몫의 입금이 남아 있으면 승인하고 잇는다. 없으면, 최근 들어간 포인트가 있을 때 한 번 더 묻는다(`payreq_sure`). 14일 안에 승인한 것을 보며, 입금이 안 보이는 계좌이체 승인은 금액이 달라도 본다. 기록을 못 읽어도 묻는다 |
| 신청 카드에서 반려를 누름(`payreq_no`) | 대기 중일 때만 바뀐다. 그 사이 승인됐으면 승인됐다고 답하고 안내를 보내지 않는다. 승인도 같다 |
| 신청 줄을 만든 직후 서버가 꺼짐 | 그 신청(`requested_by = bank:{입금}`)을 입금 줄에 잇고 승인 · 반려 버튼이 달린 DM 을 보낸다. 버튼을 다시 눌러도 새로 만들지 않고 그 신청을 쓴다 |
| 글자가 똑같은 입금 알림이 1분 넘어 또 옴(글에 시각 · 잔액이 없을 때만) | 저장만 하고 「새 입금」(`bankrep`) · 「같은 입금」(`banksame`)을 묻는다. 답하기 전과 「같은 입금」 뒤에는 `match_status` 가 비어 있고 짝으로 쓰지 않는다 |
| 그런 알림이 계속 옴 | 줄은 다 저장한다. DM 은 새로 온 것이 있을 때만 첫 질문에서 10분 · 1시간 · 6시간 · 그 뒤 하루에 한 번 묶어 보내고 몇 번 더 왔는지 적는다. 「새 입금」을 누르면 함께 알린 나머지를 이어서 묻는다 |
| 1분 안에 또 옴(폰이 두 번 보냄) | 저장하지 않는다. 입금알림 채널에 10분에 한 줄로 묶어 남긴다 |
| 저절로 넣었는데 이름이 다른 같은 금액의 대기 결제 신청이 있음(14일 안) | DM 에 그 신청 번호를 한 줄로 적는다. 넣는 것은 그대로다 |
| 버튼을 여러 번 누름 | 입금 줄을 먼저 잡은 한 번만 넣는다 |
| 이미 처리한 버튼을 다시 누름 | 신청의 실제 상태를 읽어 답한다. 아직 안 들어갔으면 고를 버튼을 다시 보여 준다 |
| 넣다가 통신이 끊김 | DB 를 다시 읽어 정한다. 만들던 신청을 거둔 것이 확인될 때만 입금 줄을 놓는다. DB 가 거부하면 만들던 신청은 `void` |
| 원장이 못 본 입금 | 정해진 차례에 다시 알린다. 넣지 않는다(횟수 · 간격은 docs/bank-alerts.md §9) |
| 대기 신청이 있는 걸 알고도 반영을 누름 | 넣은 뒤 남은 신청마다 글 하나를 더 보내고 신청 카드의 반려 버튼(`payreq_no`)을 단다 |

- 버튼은 원장만 누를 수 있고, 필요한 번호가 버튼에 다 실려 있어서 봇이 다시 켜져도 눌린다. 누른 것을 먼저 잡고(`deferUpdate`) 처리하므로 서버 둘이 겹쳐도 잡은 쪽만 처리한다.
- 다른 입금에 이미 이어진 신청은 짝 후보에서 빠진다 — 신청 둘 · 입금 둘이면 하나씩 이어진다.
- 판정 · 반영 · 카드 승인은 서버 안에서 한 번에 하나씩 한다. 같은 순간에 카드와 DM 버튼을 눌러도 뒤의 것이 앞의 결과를 보고 정한다.
- 시험 `scripts/bank-alerts.test.cjs` §9.45.8 블록. 마지막 「무작위 순서」는 신청 0~3건 · 다른 입금자 이름 · 끊김 · 꺼짐을 섞어 400번 돌린다. 셋 가운데 하나는 알림이 며칠씩 늦고, 또 하나는 입금 뒤 이틀을 넘겨 다른 금액 신청이 들어온다. 더 돌리려면 `BANK_FUZZ_RUNS` · `BANK_FUZZ_FROM`.

## 9.46 레슨 디코 피드백 채널 ↔ 수강생 앱 복기 실시간 연동 (2026-10-30 · 총무 주문 · 오너 「어플이든 디코든 편한데서 작성하면 어플엔다 실시간으로올라오도록」) · **계약 + 서버(이 PR) · DDL §89(더하기만) · 새 env 없음** · 앱 화면 = 반장(이 절 번호대로)

디코는 **쓰는 창구 중 하나**, 앱이 모아 보는 곳이다(반응 · 공유 · 모아 보기는 앱). 종전 디코 → 앱 이관(§57 · 10/3 일회성)을 **봇 실시간 수신 + 주기 점검**으로 바꾼다.
금액 · 판수와 무관하다(lesson_reviews · review_feedback · review_images · review_reads 만 쓴다). 기존 행 삭제 없음.

### 9.46.1 채널 → 수강생 짝 (`feedback_channel_map`)
| 상태 | 뜻 | 디코 글 |
|---|---|---|
| 확정 — `kind=student` · `student_id` · `confirmed_at` · `confirmed_by_staff_id` | 이 채널 = 이 수강생 | 앱에 올린다 |
| 확인 대기 — `kind=student` · `confirmed_at` 비움(`student_id` 는 후보 · 없으면 비움) | 짝을 사람이 정해야 한다 | **올리지 않는다**(확정되면 다음 점검이 그 사이 글까지 끌어온다) |
| `kind=notice` · `ignore` | 안내 · 잡담 채널 | 올리지 않는다 |
- 처음 채우기(10/30 · 세션): 10/3 이관 결과에서 **글쓴이가 한 수강생뿐이고 다른 글쓴이가 없던 채널 12개 = 확정**(근거 = 10/3 이관 요청의 오너 확인 · `confirmed_by_staff_id` = 그 확인자). 기존 1줄은 그대로. 나머지 이관 채널 30개 = 확인 대기.
- 새 채널(짝 없는 채널에 첫 글 · **확정 채널과 같은 디코 카테고리 안일 때만** — 일반 대화 · 공지 채널은 넣지 않는다): 봇이 확인 대기 줄을 하나 만든다 — 글쓴이가 명부(`students.discord_id`)와 맞으면 그 번호를 후보로, 아니면 비움. **추측으로 확정하지 않는다.**
- 확정은 지금처럼 사람(오너 · 지휘 지시 → 세션)이 한다. 확정 화면(트레이너 앱)은 다음 주문.
- 확인 대기 채널 현황(읽기만 · 점검 6회에 한 번 = 한 시간에 한 번) → `ops_state 'review_sync:pending'` — 채널마다 시작선 뒤 글 수 · 트레이너 글 수 · 명부에 맞는 수강생별 글 수 · 명부 밖 글쓴이(디스코드 id)별 글 수. 본문 · 채널 이름은 담지 않는다. 세션이 이걸로 짝 확정 목록을 만든다.

### 9.46.2 디코 → 앱 (봇 실시간 · 확정 채널만 · 스레드는 부모 채널 짝을 쓴다)
| 글쓴이 | 디코 글 | 앱에 생기는 것 |
|---|---|---|
| 그 채널의 수강생(`students.discord_id` = 글쓴이 · 짝 수강생과 같을 때만) | 새 글 | `lesson_reviews` 한 줄 — `author_role=student` · `source=discord` · `status=published` · **`visibility=students`(9/28 결정 · 기본 공개)** · `anchor_kind=none` · `recipient_trainer_id` = 그 수강생 담당(없으면 원장) · 제목 「M/D 수업」 · 사진(png · jpeg · webp · 8MB 안) = `review_images`(업로드와 같은 저장) |
| 트레이너(`staff.discord_id` · 활성) | 수강생 글(또는 봇 거울 카드 · 다른 답)에 **답장** | 그 복기의 `review_feedback`(`kind=overall` · 사진만이면 「사진을 같이 보냈어요」) + 사진은 그 복기에 |
| 트레이너 | 답장이 아닌 새 글 | `lesson_reviews` 한 줄 — `author_role=trainer` · `author_staff_id` · 그 채널 수강생 · `visibility=students` |
| 그 밖(다른 수강생 · 명부에 없는 사람 · 봇) | — | 넣지 않는다(로그에 건수만) |
- **한 메시지 = 한 행** — `src_msg`(디코 메시지 id) 유일(`uq_lr_src_msg` · `uq_rf_src_msg`). 같은 메시지가 두 번 들어와도(실시간 + 점검 · 재기동) 두 번째는 유일 위반 → 기존 행을 쓴다. 판수 · 금액 칸은 없다.
- 거르기: 수업 말 없이 짧은 잡담 · 일정 연락(§57 `chatterOf` · 「넵 감사합니다」 · 「내일 9시 가능할까요」)은 넣지 않는다. 사진이 있으면 늘 넣는다. 트레이너 **답장**은 거르지 않는다.
- **수정** = 같은 행 `body` · `updated_at` 갱신 — 글이 실제로 고쳐졌을 때만(`editedTimestamp` 가 행의 `updated_at` 보다 뒤). 고정 · 링크 미리보기 · 스레드 시작 알림은 앱에서 고친 본문을 덮지 않는다. 잡담이라 안 들어갔던 글이 고쳐져 수업 글이 되면 그때 새로 넣는다. **삭제** = 지우지 않고 `hidden_at` 만 찍는다(복기 · 답 둘 다 · 답은 §89 새 칸).
- **10/3 이관 묶음 행은 디코 수정 · 삭제로 건드리지 않는다** — 이관은 이어 쓴 글을 첫 글 id 하나로 묶었다(첫 글을 고치거나 지워도 묶음 본문 · 다른 글이 사라지지 않게 · 로그만).
- **채널 시작선 전 글은 넣지 않는다**(9.46.3 의 처음 커서와 같은 선) — 옛 글에 스레드를 열거나 고정해도 새 줄이 생기지 않는다.
- 이관 채널 판정 = 짝 줄 `note` 의 「이관」(10/30 세션이 채운 42줄 + 기존 1줄). `ops_state 'feedback_import:result'` 는 뒤 요청이 덮어써서 쓰지 않는다.
- 답 · 사진 · 수정 · 삭제가 생기면 그 복기의 `updated_at` 도 함께 올린다(9.46.5 변경 커서가 잡게).
- 수강생이 쓴 글은 수강생 읽음으로 남긴다(`review_reads` · 자기 글에 안 읽음 표시가 뜨지 않게). 트레이너 쪽 읽음은 남기지 않는다.
- 실패(디코 · DB 오류)는 **그 자리에서 재시도하지 않는다** — 로그만 남기고 다음 점검(9.46.3)이 한 번 더 집는다. 사진 한 장이라도 실패하면 그 채널 커서가 안 넘어가고, 다음 점검이 「이미 있는 글」에서 빠진 사진만 채운다(같은 파일은 한 번).

### 9.46.3 점검 · 백필 — 10분마다(봇 부팅 1분 뒤 첫 회)
- 확정 채널마다 커서 뒤의 글(최대 채널당 300건 · 스레드 포함)을 다시 읽어 9.46.2 와 같은 길로 넣는다 — 이미 있는 글은 유일 키로 건너뛴다. 커서 = `ops_state 'review_sync:cursor'`(채널 → 마지막으로 본 메시지 id).
- 처음 커서(백필): 10/3 이관에 들었던 채널은 **이관 시각(2026-10-03 13:30 KST)** 뒤부터 — 그 전 글은 이관이 묶어 넣었다(같은 사람의 이어 쓴 글을 첫 글 id 하나로 · 다시 넣으면 겹친다). 이관에 없던 채널은 2026-09-29 00:00 KST 뒤부터.
- 확인 대기였다가 확정된 채널은 다음 점검에서 그 커서부터 끌어온다.

### 9.46.4 앱 → 디코 (거울 카드 · 30초마다)
- 대상: 앱에서 보낸 복기(`source=app` · `published` · 숨김 아님 · **`visibility` 가 `group` · `students`**) · 앱에서 단 트레이너 답(`review_feedback` 중 `src_msg` 없는 `overall` · `task` · 그 복기가 비공개가 아닐 때). **비공개(private) 복기와 그 답은 올리지 않는다.**
- 어디로: 그 수강생의 **확정** 채널(여럿이면 가장 최근 확정). 채널이 없으면 올리지 않고 표시만(`mirror_msg='-'`).
- 모양: 임베드 한 장 — 제목(복기 제목 · 답이면 「○○ 트레이너 답」) · 본문 앞 300자 · 사진 1장(첫 사진 표시본을 파일로 붙인다 — 링크 만료 없음) · 링크 **「앱에서 보기」 = `https://app.mriacademy.gg/reviews/<복기 opaque id>`**(반장: 이 경로가 그 복기 상세를 열게).
- 한 번만: 행의 `mirror_msg`(§89)를 먼저 조건부로 잡고(`is null`) 보낸 뒤 메시지 id 를 적는다. 보내기 실패는 한 번만 다시(`fail1` → 다음 회 → `fail2` 에서 멈춤). **보낸 뒤 id 기록이 실패하거나 잡은 뒤 봇이 죽으면 `pending:…` 으로 남고 다시 보내지 않는다**(두 장보다 빠짐을 택한다 · 그 줄은 세션이 보고 손으로 정리).
- **되먹임 금지**: 봇이 쓴 글은 9.46.2 가 읽지 않는다(글쓴이 = 봇). 트레이너가 거울 카드에 **답장**하면 그 앱 복기의 답으로 들어간다(9.46.2 표).
- 시작선: 이 기능이 처음 켜진 시각(`ops_state 'review_mirror:since'`) 뒤에 보낸 것만 — 지난 앱 복기를 한꺼번에 올리지 않는다.
- 앱에서 고치거나 숨긴 것은 거울 카드에 따라가지 않는다(1차 · 카드는 그대로).

### 9.46.5 앱 실시간 — 변경 커서 (반장)
- `GET /api/student-portal/reviews/changes?since=<ISO>` (수강생) · `GET /api/trainer-portal/reviews/changes?since=<ISO>` (트레이너)
- 응답 `{ now, changes: [{ id, updatedAt, gone }], more }`
  - `id` = 복기 opaque id · `gone: true` = 숨김(목록에서 빼기) · `more: true` = 100건 넘음(목록을 통째로 다시 받기)
  - `now` = 서버 시각 — **다음 호출의 `since` 로 그대로 쓴다**(서버가 2초 겹쳐 읽는다 · 같은 id 가 두 번 와도 된다).
- 바뀜 = 그 복기 `updated_at` · 그 복기에 달린 답(`review_feedback.updated_at`) · 사진(`review_images.created_at`) 중 하나가 `since` 뒤.
- 범위: 수강생 = 내 복기 + 공유 범위(§8.13 피드와 같은 선)의 `visibility=students` 공개 복기. 트레이너 = 오너는 전부 · 그 밖은 받는 사람 · 작성자 · 담당 범위 수강생 복기 + 공개 피드 복기.
- `since` 가 없거나 7일보다 오래되면 400 `invalid_since` — 첫 화면은 기존 목록 · 피드로 받고 그 응답 시각부터 부른다.
- 부르는 주기: 화면이 열려 있을 때 **10초**(15초 안 반영 목표). 바뀐 id 는 상세 · 목록 줄만 다시 받는다.

### 9.46.6 DDL §89 (더하기만 · 세션 실행)
- `review_feedback.hidden_at` timestamptz(디코에서 지운 답 · 앱 읽기는 `hidden_at is null` 만)
- `lesson_reviews.mirror_msg` · `review_feedback.mirror_msg` text(거울 카드 메시지 id · `-` · `pending:…` · `fail1` · `fail2`)
- 유일 색인 `uq_lr_mirror_msg` · `uq_rf_mirror_msg`(숫자 id 만 · 거울 답장 찾기 + 겹침 막기)

### 9.46.7 하지 않는 것
- 레슨 서버 채널 권한(잠금 · 열기)은 건드리지 않는다 — 수강생에게 다시 열지는 오너가 정한다.
- 앱 → 디코 수정 · 삭제 따라가기, 짝 확정 화면, 수업(판) 연결 자동 찾기 — 다음 주문.

### 9.46.8 확장 — 양방향 · 짝 확정 · 그룹 채널 (2026-11-04 · 지휘 주문 · 오너 「레슨생피드백란 싹다 어플복기에 실시간으로 … 복기에쓴건 우리가대신 디코에적어주자 … 자동으로해도돼 네판단대로나해 내가책임짐」) · **계약(이 절) → 서버(경비) → 화면(반장 · 9.46.13) · DDL §96(더하기만)**

**실측 (11/4 15시 · 지휘 + 경비)** — 병목은 「실시간이냐」보다 「짝이 없다」와 「쓰는 글이 적다」 쪽이다.
- 짝 표 43 = 확정 13 · 확인 대기 30(후보 0 · 10/3부터). 실시간 수신(`messageCreate` · 9.46.2)은 이미 돈다 — 확정 채널에 새 글이 없어서 「본 글 0」.
- 확인 대기 · 짝 없는 채널 36개를 훑은 결과(`review_sync:pending` · 11/4 14:44): **9/29 뒤 글이 있는 채널 2개 · 글 5개 · 마지막 10/26 · 글쓴이 둘 다 명부 미연결**. 30개 대부분이 비어 있다.
- 거울(9.46.4) 0건은 고장이 아니라 **켠 시각(10/28) 뒤 앱 공개 복기 · 답이 0건**이라서다(경비 실측 앱 공개 복기 11 · 앱 답 16 — 모두 10/20 전. 지휘 집계 23 · 17 과는 세는 기준이 다를 수 있다).

### 9.46.9 디코 → 복기 (A)
1. **실시간 = 메시지 이벤트**(작성 · 수정 · 삭제 · 종전 그대로). 점검(9.46.3)은 **안전망으로 30분**마다(10분 → 30분).
2. **짝 자동 제안 · 확정** — 확인 대기 채널마다 후보를 모은다: ① 그 채널을 볼 수 있게 **사람 단위로 열어 둔 계정**(채널 권한 덮어쓰기 · 보기 허용) 중 명부에 연결된 수강생 ② 채널 이름(공백 · 기호 무시)이 수강생 이름 · 디코 닉과 같거나 품는 경우. **후보가 정확히 한 명이면 자동 확정**(확정자 = 원장 · `note` 에 「자동 확정 · 근거」 · 로그 한 줄). 0명 · 2명 이상이면 트레이너 앱 확인 대기(9.46.11).
3. **대기함** — 짝이 없는 채널의 글은 버리지 않는다. 디코에 그대로 있고, **확정되는 순간 그 채널의 시작선(9.46.3)부터 다시 읽어** 소급 반영한다(커서를 비우고 그 채널 한 번 바로 점검). 그때까지 건수만 `review_sync:pending` 에 둔다(본문 없음).
4. **그룹 채널** — 짝 표 `is_group = true`(§96 · 학생 칸 비움). 글쓴이 디코 계정 → 명부의 수강생 #번호로 **각자 복기**에 갈라 담는다(명부에 없는 계정 · 다른 사람 글은 건너뜀). 트레이너 글은 답장일 때만 그 복기의 답 — 답장 아닌 트레이너 글은 누구 복기인지 몰라 건너뛴다.
5. 디코 수정 → 복기 갱신 · 디코 삭제 → `hidden_at`(지우지 않음) · 트레이너 답장 · 스레드 답 → `review_feedback(src_msg)` — 종전 그대로.

### 9.46.10 복기 → 디코 (B · 봇이 대신 씀)
1. 앱에서 공개된 복기 → 그 수강생 채널에 봇이 카드로 게시 · `mirror_msg` 저장(종전 9.46.4).
2. 앱에서 단 트레이너 답 → **원글에 답장**(그 복기의 `src_msg` 또는 `mirror_msg` 메시지에 reply · 원글이 없으면 그냥 채널에) · `mirror_msg` 저장.
3. **앱에서 수정 → 디코 메시지도 수정 · 앱에서 숨김 → 디코 메시지를 「앱에서 숨긴 글이에요」로 수정**(삭제 안 함). 따라가기 기준 = 행의 `updated_at` · `hidden_at` 이 `mirrored_at`(§96) 뒤면 고친다.
4. 고리 방지 — 봇이 쓴 글은 읽지 않는다 · `mirror_msg` 에 있는 id 는 다시 가져오지 않는다(종전 그대로).
5. **과거분은 올리지 않는다** — 켠 시각 뒤에 공개 · 작성된 것부터. 과거분(지휘 집계 23 · 17건)은 지휘가 목록 보고 따로 정한다.
6. **스위치(꺼진 채 배포)** — `ops_state 'review_mirror:on'` = `{ "on": true, "since": "<켠 시각>" }` 일 때만 B 가 돈다. **env 를 쓰지 않는다**(세션이 시험 채널 확인 뒤 SQL 로 켜고 끈다 · 오너 손 없음).

### 9.46.11 트레이너 앱 — 짝 「맞아요」 (반장 화면 · 서버 경비)
- `GET /api/trainer-portal/feedback-channels` → `{ at, channels: [{ channelId, channelName, posts, lastPostAt, candidates: [{ studentKey, displayName, why: [근거…] }] }] }`
  - ⚠️ **키 정정(2026-11-05 · 지휘 · 반장 #68)**: 종전 이 줄의 `name` · `candidates[].studentId` · `candidates[].name` 은 트레이너 응답 가드(서버 `scrubTrainer` · 앱 `guard.ts` 정확일치)가 막는 키라 화면이 열리지 않았다. **반장 앱 키로 통일** — `channelName` · `studentKey`(불투명) · `displayName`. 서버는 이제 트레이너 응답 가드를 거쳐 보낸다.
  - 확인 대기 채널만 · 후보 = 9.46.9-2 후보. 트레이너는 **자기 담당 후보만** 보인다(원장은 전부). 후보 없는 채널은 원장에게만.
- `POST /api/trainer-portal/feedback-channels/:channelId/confirm` `{ "studentKey": "<opaque>" }`(옛 이름 `studentId` 도 받는다) 또는 `{ "group": true }`(원장만)
  - 트레이너는 자기 담당 수강생으로만 확정. 확정되면 그 채널 소급 반영(9.46.9-3)이 바로 돈다. 응답 `{ ok, channelId, studentKey|null, group }`
  - 오류: 403 `not_assigned` · 404 `channel_not_pending` · 409 `already_confirmed`(먼저 누른 사람만 · 조건부 patch)
- `POST /api/trainer-portal/feedback-channels/:channelId/ignore`(원장만) — 수업 채널이 아니면 `kind='ignore'`.

- **후보 넓힘(11/5)**: 짝 후보 대기 28채널이 전부 후보 0이었다 — 채널 이름이 「📝｜🇧그룹-해주」처럼 끝에 **이름(성 뺀 부분)·닉**만 있어 「채널 이름에 실명 전체가 들어 있음」 규칙에 안 걸렸다.
  이제 ① 배그 닉(`pubg_name`)도 채널 이름과 견주고 ② 마지막 「-」 뒤가 실명에서 성을 뺀 부분과 같으면 후보(근거 「이름 끝」). **「이름 끝」 한 명뿐이어도 자동 확정하지 않는다** — 트레이너 「맞아요」로만.

### 9.46.12 안전
- 같은 글 두 번 금지 — 유일 색인 `uq_lr_src_msg` · `uq_rf_src_msg` · `uq_lr_mirror_msg` · `uq_rf_mirror_msg`(이미 있음 · §89). 실패 건은 다음 점검이 한 번 더(유일 키라 겹칠 수 없음) — 사람이 손으로 다시 누르는 재시도 없음.
- 판수 · 결제 · 정산 · 잠금월 · 기존 칸 · 표 삭제 — 손대지 않음. 채널 권한은 읽기만.
- DDL §96: `feedback_channel_map.is_group boolean not null default false` · `lesson_reviews.mirrored_at` · `review_feedback.mirrored_at` timestamptz — 더하기만.

### 9.46.13 반장 몫 (지휘가 따로 주문)
- 트레이너 앱 「맞아요」 칩(9.46.11 · 후보 한 명 = 칩 하나 · 원장은 「그룹 채널」 · 「수업 채널 아님」 칩 추가).
- 복기 화면 출처 표시 — `source='discord'` = 「디코에서 옴」 · `mirror_msg` 숫자 = 「디코에 올라감」.
  - **응답 칸(11/5 · 서버 반영)**: 복기 목록 · 상세 · 트레이너 목록에 `mirrored`(봇이 디코에 대신 올린 복기) · 답(`feedback[]`)에 `imported`(디코에서 옮겨 온 트레이너 답) · `mirrored`(디코에 올라간 답) — 응답 가드가 키 이름에 「discord」를 막아서 이 이름을 쓴다. 실시간은 9.46.5 변경 커서(10초 · 15초 안 반영).

### 9.46.14 검사 (시험 채널)
- **시험만 모드(11/11 · 총무 「운영 채널에는 아무것도 올리지 마」)**: `review_mirror:on` = `{ "on": true, "since": "<켠 시각>", "only": [<시험 수강생 번호>] }` 이면 그 수강생의 복기 · 답만 거울에 탄다. 운영 수강생 행은 조회 단계에서 빠진다(잡기 · 「-」 표시 없음 → 나중에 정식으로 켜도 대상 그대로). 시험이 끝나면 `{ "on": false }` 로 되돌린다. 정식 켜기 = `only` 없이(오너 OK 뒤).
디코 글 → 10초 안 앱 · 앱 복기 · 답 → 디코 카드 · 답장 · 양쪽 수정 · 삭제 · 숨김 · 봇 재시작 뒤 중복 0 · 확인 대기 채널 글이 확정 순간 들어옴.

### 9.46.15 짝 자동 확정 규칙 보강 · 확인 대기 목록 (2026-11-12 · 총무 주문 · 오너 「복기 부분도 잘 되고 있나 검수하고 디코랑 연동」) · **계약(이 절) → 서버(경비 · 계약 검수 뒤)**
실측(11/12 08시대 · ops_state `review_sync:candidates` · `review_sync:pending`): 확인 대기 20채널 **전부 후보 0** · 글 있는 짝 없는 채널 3.
- 후보 0 의 원인: 채널 이름(`그룹-황새` 같은 디코 별명)이 명부의 이름 · `discord_nick` · `pubg_name` 어디에도 없다(`discord_nick` 이 대부분 비어 있음) · 사람 단위 보기 허용도 없다. 20채널 중 18채널은 시작선 이후 글이 0이라 지금 넘어올 글은 없다.
- **추가 규칙 ① 글쓴이** — 확인 대기 채널에서 수강생 글(트레이너 · 원장 글 제외)이 **명부에 연결된 한 사람**(`students.discord_id`)에게서만 나왔으면 그 수강생으로 **자동 확정**한다(근거 「글쓴이」). 두 사람 이상이면 후보로만 올린다. 이미 `review_sync:pending.channels[ch].students` 에 글쓴이별 건수가 있어 새 조회가 없다. 11/12 「그룹-황새」(글쓴이 #120 · 현태 「맞아요」)는 이 규칙이 있었으면 자동 확정됐을 건이다 — 세션이 대행 확정했다(11/12).
- **추가 규칙 ② 별명 칸** — 채널 이름 끝(마지막 「-」 뒤)이 수강생 `discord_nick` 과 **완전히 같으면** 자동 확정(지금은 「포함」만 본다 · 두 글자 이상). 「이름 끝」(성 뺀 이름 일치)은 지금처럼 후보만.
- **애매한 건 원장 확정** — 후보가 0 이거나 둘 이상인 채널 중 **글이 있는 채널만** 트레이너 앱 원장 화면 「확인 대기 채널」에 올린다(채널 이름 · 글 수 · 마지막 글 · 글쓴이 디코 닉 · 후보). 원장은 수강생을 골라 한 번에 확정(9.46.11 `confirm` 그대로) 또는 「수업 채널 아님」. 글이 0인 채널은 목록에서 빼고 숫자로만 보인다.
- 글쓴이가 명부에 없는 채널(디코 계정이 수강생과 연결 안 됨)은 짝을 맞춰도 글을 누구 것으로 넣을지 모른다 → 먼저 계정 연결(/연결승인)이 필요하다고 원장 목록에 같이 적는다.

## 9.47 공개 시간표 API — `GET /api/schedule` = 트레이너 앱 칸 그대로 (2026-10-30 · 총무 주문 · 오너 버튼 「앱 시간표에 자동 연결」) · **계약 + 서버(이 PR) · DDL 없음 · 새 env 없음** · 사이트 화면 = 사이트 세션(이 절 번호대로)

사이트 `lesson-schedule.html` 이 읽던 `schedule_events` 는 0행이라 매주 빈 화면이었다. 이제 **트레이너가 앱에 올린 칸(`trainer_slots`)이 정본**이다 — 따로 입력하는 사람이 없다.
읽기만 한다. `trainer_slots` · `slot_bookings` 쓰기 경로 · 판수 · 결제와 무관하다. 코드 = `public-schedule.cjs`(라우트는 `server.js` · 옛 `admin-panel.js` 공개 라우트는 지웠다 · `/api/admin/schedule*` 는 그대로).

### 9.47.1 요청
`GET /api/schedule?week=0|1|2&kind=lesson|direct` — 로그인 없음 · 공개.
- `week` 0 = 이번 주 · 1 = 다음 주 · 2 = 다다음 주(KST 월 00:00 ~ 일 24:00). 없거나 다른 값이면 0.
- `kind` lesson = 레슨(개인 · 참여형 · 관전형) · direct = 직강 반 수업. 없으면 전부.
- 분당 60회(IP별 · 넘으면 429 `{ error:"too_many_requests", retry_after }` + `Retry-After`). 서버 캐시 5분 · 응답 `Cache-Control: public, max-age=60`.

### 9.47.2 응답
```json
{
  "source": "trainer_slots",
  "generatedAt": "2026-10-30T09:00:00.000Z",
  "week": { "start": "2026-10-26", "end": "2026-11-02" },
  "slots": [
    { "date": "2026-10-30", "startTime": "20:00", "startAt": "2026-10-30T11:00:00.000Z", "durationMin": 90,
      "kind": "lesson", "lessonType": "participate", "courseLevel": null,
      "trainer": "트레이너 이름", "capacity": 4, "seatsLeft": 2, "full": false }
  ],
  "weeks": [ { "start": "2026-10-26", "end": "2026-11-02", "open": 1, "total": 1 }, { "...": "다음 주" }, { "...": "다다음 주" } ],
  "events": [],
  "recent": { "days": 14, "from": "2026-10-17", "to": "2026-10-30", "lessons": 51 }
}
```
| 칸 | 뜻 |
|---|---|
| `slots[]` | 요청한 주의 칸 — 시작 시각 순. **조건: `status='open'` · 시작 시각 ≥ 지금 · 활동 중 트레이너(`staff.active`) 칸만** |
| `date` · `startTime` | KST 날짜 · 시작 시각(HH:MM). `startAt` 은 같은 시각의 UTC ISO |
| `durationMin` | 칸 길이(`duration_min` · 없으면 30). 개인 레슨은 30분 칸이 이어 붙은 모양 — 화면이 이어진 칸을 묶어 보여 줘도 된다 |
| `lessonType` | `personal` 개인 · `participate` 참여형 · `spectate` 관전형 · `course` 직강 반 수업 |
| `courseLevel` | 직강 칸만 `beginner` · `intermediate` · `advanced`(앱 · 예약 응답과 같은 키). 그 밖은 `null` |
| `kind` | `course` = `direct`, 그 밖 = `lesson`(옛 화면 탭과 같은 값) |
| `trainer` | 트레이너 표시 이름(`staff.name` · 앱 예약 화면 `trainerDisplayName` 과 같은 값) |
| `capacity` · `seatsLeft` | 정원 · 남은 자리 = 정원 − 그 칸의 활성 예약(`slot_bookings.status` booked · pending_review) 수. 0 밑으로 안 간다 |
| `full` | `seatsLeft = 0` — **칸은 보여 주고 「마감」으로 표시**한다 |
| `weeks[]` | 세 주 모두의 칸 수(`total`)와 남은 자리 있는 칸 수(`open`) — 탭 숫자 · 빈 주 판단용 |
| `events[]` | 옛 수동 일정(`schedule_events` · `is_public` · 취소 아님 · 그 주) — **모양은 종전 그대로**. 지금 0행이라 빈 배열이고, 나중에 수동 일정을 다시 쓰면 여기로 온다 |
| `recent` | 빈 주를 위한 신뢰 숫자 — 아래 §9.47.3 |
- **응답에 없는 것**: 수강생 id · 이름 · 디스코드 정보 · 내부 칸/트레이너 id · 예약 목록. 예약은 칸별 「몇 명」으로만 센다.
- `personal` 칸에 예약이 잡히면 칸이 `closed` 로 바뀌어 목록에서 빠진다(앱 동작 그대로) — 개인 칸의 「마감」은 거의 안 보이고, 그룹 칸(정원 2 이상)에서 보인다.
- 서버 오류 = 503 `{ error:"schedule_unavailable" }`. DB 가 잠깐 안 되면 마지막 캐시를 내려 준다.

### 9.47.3 `recent.lessons` 정의
`lesson_sessions` 행 수 — **수강생 한 명의 수업 기록 1건 = 1**(그룹 수업에 3명이면 3). `played_at`(KST 날짜)이 `from` ~ `to`(오늘 포함 14일) 안. 직강 출석(`course_attendance`)은 넣지 않는다.
- 10/30 18시 KST 실측 = **51**(10/17 ~ 10/30). 주문서 58은 이 정의와 다르다 — 15일 창(10/16 ~)이면 55, 직강 출석 14일 7건을 더하면 58이다. 숫자 정의를 바꾸려면 이 절을 고친다.
- 화면 문구 예: 「최근 2주 동안 수업 51번」(사이트 세션 몫).

### 9.47.4 화면이 알아 둘 것(사이트 세션)
- 트레이너들이 지난 칸을 `open` 으로 둔 채 쌓아 두는 일이 많다(10/30 이번 주 칸 21개 중 open 20 · **그중 앞으로 남은 칸 2개**). 서버는 시작 시각이 지난 칸을 빼므로 이번 주가 비어 보일 수 있다 — 빈 주에는 `recent` 와 다음 주 `weeks[1].total` 로 채운다.
- 옛 응답의 `week` · `events` 는 그대로라, 지금 화면은 고치기 전에도 깨지지 않는다(여전히 빈 화면).

## 9.48 영상 QR 신청 `/go` — 구글 로그인 + 연락처 한 칸 (2026-11-01 · 총무 주문 · 오너 「정말 심플한 신청란」 「구글 로그인필수로」) · **계약 + 서버(이 PR) · DDL §90(더하기만 · 세션 실행 끝) · 새 env 선택 1(`GO_APPLY_CHANNEL_ID`)** · 화면 = 사이트 세션(이 절 번호대로)

유튜브 영상 끝 QR → `https://mriacademy.gg/go?v=영상코드` → 구글 로그인 → 연락처 한 칸 → 신청. **신청만 받고 연락은 사람이 먼저 한다**(결제 · 예약 없음).
결제 · payments · consults · 레벨 테스트 신청(intake)과 무관하다 — 새 표 `go_applications` 하나만 쓴다. 코드 = `go-apply.cjs`.

### 9.48.1 흐름 (키를 화면에 두지 않는다)
| 단계 | 화면(사이트) | 서버 |
|---|---|---|
| ① 진입 | `/go?v=hm1&utm_*` — v · utm 을 `sessionStorage` 에도 적어 둔다(로그인 갔다 와서 빠졌을 때 대비) | — |
| ② 「구글로 계속하기」 | `location.href = API + "/api/go/login?" + 지금 주소의 v · utm` | `GET /api/go/login` → **302** Supabase `…/auth/v1/authorize?provider=google&redirect_to=https://mriacademy.gg/go?v=…&utm_*` |
| ③ 구글 → 돌아옴 | 주소 끝(`#`)에 `access_token=…` 이 붙어 온다. 읽고 나서 `history.replaceState` 로 `#` 를 지운다. 토큰은 메모리(또는 `sessionStorage`)에만 | — |
| ④ 이미 신청했나 | `GET /api/go/me` (헤더 `Authorization: Bearer <access_token>`) | `{ name, applied, appliedAt?, status? }` |
| ⑤ 신청 | `POST /api/go/apply` 본문 `{ contact, v, utm: { utm_source, … } }` + 같은 헤더 | 아래 §9.48.2 |
- `redirect_to` 에는 **v 와 utm 다섯 키(`utm_source` · `utm_medium` · `utm_campaign` · `utm_content` · `utm_term`)만** 실린다. v 형식 = 영문 · 숫자 · `_` · `-` 1~32자(아니면 버림).
- **사이트 공통 스크립트가 utm 을 덮어쓰는 문제는 `/go` 에선 막는다** — `/go` 화면에는 그 스크립트를 넣지 않거나, 넣더라도 `/go` 에서는 건너뛰게 한다(사이트 세션). 서버는 화면이 보낸 `utm` 을 그대로 저장한다.
- 돌아왔는데 주소에 v 가 없으면 ①에서 적어 둔 값을 쓴다. 둘 다 없으면 v 없이 신청된다(막지 않는다).
- 토큰 확인은 서버가 한다(`/auth/v1/user` · service_role). **구글로 로그인한 계정만** 받는다.

### 9.48.2 `POST /api/go/apply`
| 받는 값 | 규칙 |
|---|---|
| `contact` | 「디스코드 아이디 또는 전화번호」 한 칸 — **아무거나**(오너). 앞뒤 공백 · 제어 문자 정리 뒤 2~60자. 숫자(공백 · `-` · `+` · 괄호 뺀) 9~15자리면 `phone`, 그 밖은 `discord` 로 종류만 적는다 |
| `v` | 영상코드(위 형식 · 아니면 없음으로) |
| `utm` | 다섯 키만 · 값 100자까지 |
- 저장(§90 `go_applications`): 구글 이메일(소문자) · 표시 이름(구글 이름) · 연락처 · 종류 · `v` · `utm` · 신청 시각(`applied_at` · 날짜는 KST 로 판정) · 상태 `waiting`(대기) / `contacted`(연락함).
- **같은 이메일 재신청 = 새 행 없이 같은 행 갱신**: 연락처 · v · utm · 신청 시각을 새 값으로, `apply_count` +1, 상태는 `waiting` 으로 되돌린다. **`first_v` · `first_applied_at` 은 처음 값 그대로** — 영상별 전환은 `first_v` 로 센다.
- 성공 = 200 `{ ok:true, again, appliedAt }`(`again` = 재신청).
- 알림: 신청마다 운영진 채널에 한 줄 — `📮 영상 신청 #행번호 · v=hm1 · 연락처 전화|디스코드 · 시각 KST`(재신청이면 몇 번째인지). **연락처 · 이메일 · 이름은 싣지 않는다** — 사람이 DB(또는 다음 주문의 목록 화면)에서 보고 연락한다.
  게시처 = `GO_APPLY_CHANNEL_ID`(선택 · 새 env) → 없으면 `LINK_APPROVAL_CHANNEL_ID`(지금 쓰는 운영진 비공개 채널) → 그것도 안 되면 오너 DM. 알림이 실패해도 신청은 저장된다.
- 분당 6회(IP별) · `/api/go/login` · `/api/go/me` 분당 30회.

### 9.48.3 실패 시 응답과 화면 문구(사이트 세션 · 문구 규칙대로)
| 상황 | 응답 | 화면 한 줄(예) |
|---|---|---|
| 칸이 비었음 | 400 `contact_required` | 디스코드 아이디나 전화번호를 적어 주세요 |
| 너무 짧음 · 김 | 400 `contact_length` | 2~60자로 적어 주세요 |
| 로그인 안 됨 · 만료 · 구글 아님 | 401 `login_required` | 구글 로그인이 풀렸어요 다시 한 번 눌러 주세요 → 「구글로 계속하기」 칩 |
| 너무 자주 | 429 `too_many_requests` | 잠깐 뒤에 다시 눌러 주세요 |
| 서버 · DB 문제 | 503 `unavailable` · `table_missing` | 지금 신청이 안 돼요 디스코드로 말해 주세요 → mriacademy.gg/discord |
| 로그인 출발 실패(서버 설정 없음) | `/go?…&error=unavailable` 로 되돌아옴 | 위와 같음 |
| 구글 화면에서 취소 | `/go#error=access_denied…` 로 돌아옴 | 로그인을 마치면 신청할 수 있어요 |
- 완료 화면: 「신청됐어요 하루 안에 연락드릴게요」 + 디스코드 초대 `mriacademy.gg/discord`. 이미 신청한 계정(`/me` 의 `applied`)도 같은 완료 화면 + 「연락처 바꾸기」(다시 보내면 같은 행 갱신).

### 9.48.4 오너 할 일 — Supabase 구글 로그인 켜기 (세션이 못 하는 것 · 값은 오너만)
지금 이 프로젝트는 Supabase Auth 를 쓴 적이 없다(`auth.identities` 0행 · 11/1 실측). 구글 제공자 설정은 세션에서 읽을 수 없어 **꺼져 있다고 보고** 적는다.
1. Google Cloud 콘솔 → API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID 만들기(웹 애플리케이션).
   **승인된 리디렉션 URI = `https://narqnruwjrymkjcarkjd.supabase.co/auth/v1/callback`** (이 한 줄만). 동의 화면 앱 이름 · 지원 이메일도 채운다.
2. Supabase 대시보드 → Authentication → Sign In / Providers → **Google** 켜기 → 1의 **Client ID · Client Secret** 붙여넣기 → 저장.
3. Supabase 대시보드 → Authentication → URL Configuration → **Redirect URLs** 에 `https://mriacademy.gg/go**` 추가(www 로도 들어오면 `https://www.mriacademy.gg/go**` 도). Site URL 은 그대로 둔다.
   이게 빠지면 로그인 뒤 Site URL 로 떨어져 v 가 주소에서 빠진다(화면의 `sessionStorage` 값으로만 살아남는다).
4. (선택) 신청 알림을 따로 받을 채널이 있으면 Railway env **`GO_APPLY_CHANNEL_ID`** = 그 채널 id(운영진만 보이는 채널). 없으면 지금 연결 승인 카드 채널로 간다.
- Railway 서버 env 는 **새로 필요 없다**(이미 있는 `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY` 로 토큰을 확인한다). 화면에도 키를 넣지 않는다.

### 9.48.6 쇼츠 표식 `src` · 이벤트 코드 `code` (2026-11-02 · 총무 주문 · 오너 「정식 등록 10%」 「1주일」 · DDL §92)
- 주소: `https://mriacademy.gg/go?src=shorts-yjh&code=MURI10` — `src` = 영문 소문자 · 숫자 · `-` 1~32자, `code` = §54 이벤트 코드(대문자 · 숫자 3~20자). 둘 다 로그인 갔다 와도 돌아올 주소에 실린다(`v` · utm 과 같이).
- **코드 정본 = 이미 있는 `event_codes`(§54) 표** — 새 구조 없음. `MURI10` 1줄: 정식 등록 10% · 대상 첫 결제(`first_payment`) · **꺼진 채로 등록**(쇼츠 올린 날 D 를 받으면 `starts_on = D` · `ends_on = D + 6` · 켬 = 7일).
- 할인 배지: 화면은 이미 있는 `GET /api/events/:code` → `{ code, title, until, discount, active }` 를 부르고 **`active: true` 일 때만** 「정식 등록 시 10% 할인 · ~until 까지」를 보인다(꺼짐 · 기간 밖이면 배지 없음 · 신청은 그대로 된다). 레벨 테스트비 20,000 에는 할인이 없다고 함께 적는다.
- `POST /api/go/apply` 본문에 `src` · `code` 를 더한다 → 코드는 **켜져 있고 기간 안일 때만** 신청 행 `event_code` 에 붙는다(`src` 는 그대로). 응답에 `src` · `eventCode` · `codeApplied`. `/me` 에도 `src` · `eventCode`.
  재신청에서 둘이 비어 오면 처음 값을 지킨다.
- 칸을 고르면(§9.49) 상담 행 `inflow` = `/go · src=shorts-yjh · v=… · 코드 MURI10` · 메모에 「정식 등록 할인 대상(결제 때 사람이 확인)」. 운영 채널 한 줄에도 `src` · 코드.
- **할인 적용은 정식 등록 결제 때 사람이 확인한다** — 자동 차감 없음 · 결제 · 정산 계산식 변경 없음 · 가격 정본(§9.42) 그대로.

### 9.48.5 하지 않는 것
- 결제 · 예약 · 가격 문구 · 기존 신청 · 상담 데이터 — 손대지 않음.
- 「연락함」 바꾸기 · 신청 목록 화면 · 영상별 전환 집계 화면 — 다음 주문(지금은 세션이 DB 로 센다: `select first_v, count(*) from go_applications group by 1`).

## 9.49 레벨 테스트 접수 자동화 2단계 — `/go` 에서 칸 고르기 · 「입금했어요」 · 확정 알림 (2026-11-02 · 총무 주문 · 오너 「100명 신청왔을때 아무것도못함」 「숨고 웹사이트 긱스등 다 내어플로통하게끔」) · **계약(이 절) → DDL §91(더하기만) → 서버 · 화면 = 사이트(신청창 · 칸 고르기 · 확정) · 반장(트레이너 앱 칸 열기 · 결과 버튼)**

목표: 손님 한 명에 오너 손 8번 → **오너는 「상담 들어가기」만**. `/go`(§9.48) 신청창이 정문이 되고, 신청 → 칸 고르기 → 결제 → 확정 알림 · 장부가 한 줄로 이어진다.

### 9.49.1 이미 있는 것 · 새로 만드는 것 (중복 구현 금지 · 11/2 실측)
| 필요한 것 | 이미 있음 | 이 절에서 |
|---|---|---|
| 레벨 테스트 **칸** | `trainer_slots` `lesson_type='consult'` · 트레이너 앱 `POST /slots` `lessonType:"consult"`(§9.25 · 60/90분 · 정원 1 · 겹침 409) | **새 표 안 만듦**(`level_test_slots` 대신 이것). 오너 결정대로 **90분만** 연다(§9.49.2) |
| 칸 잡기 · 3시간 마감 · 취소 | DB 함수 `book_slot` · `cancel_booking`(§23 · 상담 칸은 판수 확인 없음 · 시작 3시간 전 마감) | 그대로 부른다 |
| 손님 로그인 · 연락처 | `/go` §9.48 · `go_applications`(§90 · 이메일 한 행) · Supabase 구글 · 디스코드 · 카카오(총무 11/2 실측) | 표에 칸 더하기(§91) |
| 명부 · 상담 기록 | prospect 명부 · `consults`(상담 보드 §9.23) | 칸 고를 때 **자동으로 만든다**(손으로 하던 #119 ~ #122 와 같은 모양) |
| 결제 「가확정」 | `payment_requests`(대기) → 승인 → §18d 트리거가 `payments` 한 행(신청 창구 `[입금 확인]` 과 같은 길) | 「입금했어요」 = 대기 요청 1건 · 확정 = 승인 |
| 통장 대조 | §9.45 입금 알림 → 짝 후보 → 오너 DM | 짝 후보에 `/go` 예약을 더함(§9.49.6) |
| 카드 | env `GROBLE_LINK_LEVELTEST`(신청 창구 카드 링크) | 같은 링크를 `/go` 에도 내림 |
| 신청 창구(start.html · `intake_applications` · 디스코드 로그인 전용) | 있음 · **신청 0건**(11/2 실측) | 손대지 않음 — `/go` 가 정문. 합칠지는 다음 판단 |
| 구글 캘린더 | 없음 | 1단계는 총무 순찰(서버가 넣지 않음) |
- 실측(11/2): `consult` 칸 **0개**(한 번도 안 열림) · 신청 창구 0건 · `/go` 신청 0건. → 트레이너 셋이 칸을 열어야 손님이 고를 수 있다.

### 9.49.2 칸 — 진행자 셋이 연다
- 원장 · 현태 · 준구가 트레이너 앱에서 `POST /slots` `{ lessonType:"consult", durationMin: 90 }` 로 연다(기존 라우트 · 반장 화면 「레벨 테스트 칸 열기」). **90분만** — 손님 안내는 「보통 60분 · 최대 90분」.
  60분 칸은 지금처럼 열리지만 `/go` 목록에는 **90분 칸만** 나온다.
- 진행자가 트레이너면 레벨 테스트비 20,000 = 트레이너 15,000 · 아카데미 5,000(가격 정본 · 정산은 지금 엔진 그대로).

### 9.49.3 손님 흐름
| 단계 | 화면(사이트) | 서버 | `go_applications.lt_state` |
|---|---|---|---|
| ① 로그인 · 연락처 | §9.48 그대로(구글 · 디스코드 · 카카오) | `POST /api/go/apply` | — |
| ② 칸 보기 | 날짜별 칸 · 진행자 이름 | `GET /api/go/slots` | — |
| ③ 칸 고르기 · 결제 방법 | 「이 시간으로 할게요」 + 계좌 / 카드 | `POST /api/go/book` → 명부 prospect · 상담 1행 · 예약 1건 | `waiting`(입금 대기) |
| ④ 「입금했어요」(계좌) · 「결제했어요」(카드) | 입금자 이름 한 칸(계좌) | `POST /api/go/paid` → 결제 요청 1건(대기) · **진행자 DM**(가확정) | `claimed`(가확정) |
| ⑤ 확정 | 「확정됐어요」 화면 | 통장 짝(§9.49.6) 또는 오너 승인 → `payments` 1행 · 상담 `paid` · 진행자 DM(확정) | `confirmed` |
| 취소 | 「취소할게요」 | `POST /api/go/cancel` | `cancelled` |
- 손님 안내는 **화면(`GET /api/go/me`)이 정본**이다(봇 DM · 이메일 · 문자 발송 없음 — 화면 + 총무 연락). 디스코드 로그인 손님에게 봇 DM 을 더할지는 다음 판단.
- 입금 기한: 칸을 고른 뒤 **24시간 · 시작 4시간 전 중 이른 때**까지 「입금했어요」가 없으면 서버가 예약을 풀고 `expired`(칸 다시 열림 · 손님 화면 「시간이 지나 자리를 풀었어요」). 4시간인 까닭 = 자리를 풀 때 3시간 취소 창(§32b) 안에 들지 않게.
- 트레이너가 칸 · 예약을 따로 닫으면(§23d) 점검이 손님 쪽도 `cancelled` 로 닫는다(가확정이면 요청 거절 + 오너 DM · 확정이면 환불 대상 오너 DM).

### 9.49.4 라우트 (전부 `Authorization: Bearer <Supabase 토큰>` · §9.48 과 같은 확인 · 구글 · 디스코드 · 카카오)
- 로그인 시작 `GET /api/go/login?provider=google|discord|kakao&v=…` (§9.48 · 없으면 google). 카카오가 이메일을 안 주면 신청 한 행 키는 `<사용자 id>@kakao.auth`(연락은 `contact` 칸).

**`GET /api/go/slots`** — 로그인 없이도 된다(보기만).
```json
{ "fee": 20000, "lengthNote": "보통 60분 · 최대 90분", "cardLink": "https://…" ,
  "slots": [ { "slotKey": "…", "startAt": "2026-11-04T09:00:00.000Z", "date": "2026-11-04", "startTime": "18:00",
               "trainer": { "trainerKey": "…", "name": "트레이너A", "isOwner": false } } ] }
```
- 조건: `lesson_type='consult'` · `status='open'` · `duration_min=90` · **활성 예약(booked · pending_review)이 없는 칸**(상담 칸은 예약돼도 `open` 으로 남는다) · 활동 중 진행자 · 시작 ≥ 지금 + **5시간**(입금할 시간 1시간 이상) · 14일 안 · 시작 순. `slotKey` · `trainerKey` 는 불투명 값(서버 id 아님). `cardLink` 는 env 가 없으면 `null`(카드 버튼 숨김).

**`POST /api/go/book`** `{ "slotKey": "…", "payMethod": "transfer" | "card", "test"?: true }`
- 먼저 `/apply` 로 연락처가 있어야 한다(없으면 409 `apply_first`).
- 하는 일(한 번에): ① 명부 prospect(이미 이 신청에 붙은 번호가 있으면 그것) ② `book_slot` ③ `consults` 1행(`consult_type=level_test` · `fee 20000` · `paid_status unpaid` · `handler_id` = 칸 주인 · `scheduled_at` · `duration_min 90` · `status scheduled` · `source site` · **`booking_id` = 그 예약**(트레이너 「완료」가 이 행을 채운다) · `inflow` = `/go` 의 v) ④ 신청 행에 이어 둠. 중간에 실패하면 잡은 예약 · 상담을 되돌린다.
- 200 `{ "state": "waiting", "test": false, "booking": { "startAt", "durationNote", "trainer": { "name" } }, "pay": { "method", "amount": 20000, "deadline", "bank": { "name", "holder", "account" } | null, "cardLink" | null } }` — `/paid` · `/me` 의 `levelTest` 도 같은 모양
  — 계좌는 **로그인한 본인 응답에만**(공개 목록에 없음) · 값은 서버 env(`PAY_BANK_*`).
- 오류: 409 `slot_taken`(다른 분이 먼저) · 409 `booking_closed`(5시간 안) · 503 `unavailable`(레벨 테스트비 정본을 못 읽음 — 추측하지 않는다) · 409 `already_booked`(이미 잡은 칸이 있음 — 바꾸려면 취소 뒤 다시) · 404 `slot_not_found` · 401 `login_required` · 409 `apply_first`.

**`POST /api/go/paid`** `{ "depositorName"?: "…" }` (계좌면 입금자 이름 1~20자 필수 · 카드면 없음)
- `payment_requests` 1건(대기 · 구분 상담 · 20,000 · 칸 주인 트레이너 · `requested_by = go:<신청 번호>`) · 신청 `claimed` · **진행자 디코 DM**:
  「레벨 테스트 가확정 — 11/4(수) 18:00 · 90분 · 입금 확인 중이야」. 오너가 진행자면 오너 DM.
- 200 = 위 모양(`state: "claimed"`) · 409 `not_waiting`(이미 했거나 칸 · 예약이 없음) · 409 `pay_deadline_passed` · 400 `depositor_required`.

**`POST /api/go/cancel`** — 시작 3시간 전까지만.
- `waiting` 에서 취소: 예약 취소 · 상담 `cancelled` · 결제 없음.
- `claimed` · `confirmed` 에서 취소: 예약 취소 · 상담 `cancelled` · 결제 요청은 거절(대기였으면 · 계좌 손님은 이미 입금했을 수 있어 오너 DM 「가확정 풀림」) · **확정 뒤(또는 거절 직전에 승인된) 취소는 전액 환불 대상**으로 오너 DM(환불 실행은 지금처럼 사람 · 장부는 환불 행).
- 3시간 안 · 노쇼 = **환불 없음**(정본 그대로) → 409 `cancel_window_passed`(화면: 「시작 3시간 전이 지나 취소할 수 없어요 급한 사정은 디스코드로 말해 주세요」).

**`GET /api/go/me`** — §9.48 응답에 `levelTest` 를 더한다:
`{ …, "levelTest": { "state": "waiting|claimed|confirmed|cancelled|expired", "test", "booking": { … }, "pay": { … } | null } | null }` — `/book` 응답과 같은 모양

### 9.49.5 확정 — 「가확정」 결제 요청을 승인하면
- 승인 길 둘: ① **통장 짝**(§9.49.6) ② 오너가 기존 결제 요청 승인 카드에서 승인(카드 결제 · 짝 실패 때).
- 승인되면(§18d 트리거 그대로): `payments` 1행(consult · 20,000 · 칸 주인) → 서버 점검(2분마다)이 상담 `paid_status=paid` · `payment_id` · 신청 `confirmed` · 진행자 DM 「확정」 · 손님 화면 「확정됐어요」.
- 오너 승인 카드는 「입금했어요」 때 오너 DM 으로 온다(기존 앱 입금 신청 카드 · `/go` 신청이 만든 예비 명부가 바로 대상으로 뜬다). 거절하면 신청은 다시 `waiting`(기한 24시간 새로).
- **`payments` 행은 확정 때만 생긴다** — 「입금했어요」(가확정)는 결제 요청(대기)까지다. 통장 1줄 = 장부 1행 원칙.

### 9.49.6 통장 짝 → 자동 확정 (§9.45 확장)
- 입금 알림(toss · 입금 · 20,000)이 오면 짝 후보에 `/go` 가확정 요청(`claimed` · 입금자 이름 · 48시간 안)을 더한다.
- **후보가 하나이고 금액 · 이름이 맞으면 서버가 그 요청을 승인**(= 확정) · 오너 DM 은 「자동 확정 #번호」 한 줄. 여럿 · 이름 다름 · 없음이면 지금처럼 오너 DM 만(손으로 승인).
- ⚠️ 결제 승인을 서버가 하는 건 처음이다(지금은 사람만 누름) — **이 한 가지는 오너 OK 뒤 켠다**(env 없이 서버 상수 `GO_AUTO_CONFIRM = false` 로 배포 · OK 오면 true).

### 9.49.7 시험 표시
- `book` 본문 `test: true` → 신청 · 상담 메모 · 결제 요청 메모 맨 앞에 「[시험]」 · 결제 요청은 **자동 확정 대상에서 뺀다**. 지우는 건 오너 버튼(세션 SQL).

### 9.49.8 DDL §91 (더하기만) — `go_applications` 칸 추가
`student_id` · `consult_id` · `booking_id` · `slot_id` · `lt_state`(`waiting|claimed|confirmed|cancelled|expired`) · `pay_method`(`transfer|card`) · `depositor_name`(≤20) · `payment_request_id` · `booked_at` · `claimed_at` · `confirmed_at` · `cancelled_at` · `is_test`(기본 false). 기존 칸 · 행 손대지 않음.

### 9.49.9 하지 않는 것 · 그대로
- 잠금월 · 기존 `payments` · `consults` 행 · env · 토스 설정 · 정산식. 상담 #21 ~ #23 은 옮기지 않는다.
- 레벨 테스트 3시간 전 취소 = 전액 환불 · 이후 · 노쇼 = 환불 없음(정본 그대로). 환불 실행은 사람.
- 구글 캘린더 쓰기 · 이메일 · 문자 발송 · 숨고 · 긱스 연동(첫 답장에 `/go` 링크만 · 총무).

## 9.50 오너 → 스태프 봇 DM 한 통 — `POST /api/owner/staff-dm` (2026-11-02 · 총무 주문 · 오너 「mriacademy 통해서 각각 디엠 보내줘」) · **서버(이 PR) · DDL 없음 · env 없음**
- 쓰는 사람: **오너만**(운영진 패널 로그인 토큰 · env 오너 디코 id). 토큰 없음 401 `login_required` · 오너 아닌 스태프 403 `owner_only`.
- 본문 `{ "staffId": 5, "text": "…" }` — `text` 1~1,900자(줄바꿈 됨). 봇(MRI ACADEMY)이 그 스태프의 디스코드로 **글 그대로** 한 통 보낸다.
- 200 `{ "ok": true, "staffId", "staffName", "messageId" }` · 502 `{ "ok": false, "reason": "dm_blocked" | "unknown_user" | "bot_offline" | "error" }`
  · 409 `duplicate_within_10min`(같은 스태프 · 같은 본문 10분 안 · `retryAfterSec`) · `staff_inactive` · `no_discord` · 404 `staff_not_found` · 400 `invalid_body`.
- **보내기만** — 금액 계산 · 지급 기록 · 잠금 · DB 쓰기 없음(감사 기록 `admin_audit` action `staff.dm` 한 줄만 · 성공 여부 · 메시지 id · 본문).
- 실패해도 서버가 다시 보내지 않는다(중복 DM 금지) — 결과를 보고 사람이 다시 누른다. 실패한 건은 10분 막힘에 걸리지 않는다.
- `/api/admin/*` 밖이라 패널 읽기전용 게이트(`PANEL_WRITE` · 423)와 무관.

## 9.51 레벨 테스트 접수 3단계 — MRI 디스코드 「접수 도우미 봇」 (2026-11-02 · 총무 주문 · 오너 「서버들어오시면자동으로 봇이 … 취합받고 나한테연락주시는거」) · **계약(이 절) → 오너 결정 3건(§9.51.9) → DDL §93 → 서버**

목표: /go 에서 칸을 고르고 「입금했어요」 한 손님이 MRI 서버에 들어오면 **봇이 안내 데스크처럼** 일정 확인 · 리플 · 3줄 · 자주 묻는 질문까지 받고, 준비가 다 된 사람만 원장(과 진행 트레이너)에게 **요약 카드 1장**을 올린다. 원장은 카드만 보고 상담에 들어간다.

### 9.51.1 지금 있는 것 (11/2 조사 · 디스코드는 세션에서 못 열어 저장소 · 문서 기준)
| 항목 | 지금 | 이 절에서 |
|---|---|---|
| 봇이 서버 입장을 볼 수 있나 | MRI ACADEMY 봇 intents 에 `GuildMembers` 있음(server.js) · **입장 처리기(`guildMemberAdd`)는 없음** | 새로 단다 — 기존 기능과 겹치지 않음 |
| 서버 | `GUILD_ID` = MRI 서버(디스코드 로그인 시 자동 입장 `joinGuild` 도 이 서버) | 같은 서버 |
| 티켓 봇(Ticket Tool) | **저장소에 연동 없음** · 설정은 디스코드 화면에만 있음(intake-design §6.4 「티켓 봇 안내는 오너가 바꾼다」) | **같이 쓴다**(아래 표) — 설정 확인은 오너 화면 |
| 기존 상담 채널 · 「리플 피드백」 채널 | 채널 id · 안내 글이 저장소에 없음 | 링크를 오너가 준다(§9.51.9 ②) |
| 손님 디스코드 id | /go 는 구글 · 디스코드 · 카카오 로그인 — **디스코드 로그인만** id 를 안다 | 디스코드 로그인 = 자동 매칭 · 그 밖 = 「접수 번호」로 매칭(§9.51.2) |

| 티켓 봇 · 접수 도우미 | 바꿀 때 | 같이 쓸 때(추천) |
|---|---|---|
| 일반 문의(레슨 · 직강 · 기타) | 접수 도우미가 다 받음 — 지금 손님 흐름이 한꺼번에 바뀜 | 티켓 봇 그대로 |
| 레벨 테스트 신청 · 입금한 손님 | — | **접수 도우미만**(전용 채널 · 단계 · 카드) |
| 오너 할 일 | 티켓 봇 끄기 · 안내 글 다시 쓰기 | 티켓 봇 안내 글에 「레벨 테스트 신청은 mriacademy.gg/go」 한 줄 |

### 9.51.2 입장 매칭
- **디스코드로 로그인한 /go 손님**: 신청 때 디스코드 id 를 함께 저장한다(§93 `discord_id` · Supabase 디스코드 계정 id). MRI 서버에 들어오면(`guildMemberAdd`) 그 id 로 신청을 찾는다 — 이미 서버에 있던 사람은 「입금했어요」 순간에 바로 연다.
- **구글 · 카카오 손님**: 칸을 고르면 /go 화면에 **접수 번호**(예 `MRI-7Q4K` · 대문자 · 숫자 4자 · 신청마다 하나)가 뜬다. 서버의 「#레벨테스트-접수」 채널에서 `/접수 MRI-7Q4K` 를 치면 짝이 맞는다(번호는 한 번만 · 24시간 · 틀리면 「번호를 다시 볼까요?」).
- 짝이 맞는 대상: `lt_state` 가 `claimed`(가확정) 또는 `confirmed`(확정) — **입금했어요 전에는 열지 않는다**(오너 「상담비 입금후」).

### 9.51.3 손님 전용 공간
- 「#레벨테스트-접수」 채널 아래 **비공개 스레드**(손님 + 봇 + 원장 · 진행 트레이너만)를 하나 연다. 채널 수가 늘지 않고 서버 부스트가 필요 없다. 이름 = `레벨테스트 · 11/4 18:00 · 신청 #7`(손님 이름 · 닉 없음).
- 봇 권한(오너 · 디스코드 화면): 그 채널에서 「비공개 스레드 만들기」 · 「스레드에서 메시지 보내기」 · 「메시지 관리」(스레드 정리).
- 스레드는 상담이 끝나면(트레이너 앱 「완료」) 봇이 보관 처리한다. 지우지 않는다.

### 9.51.4 대화 단계 (`lt_desk.step`)
| 단계 | 봇이 하는 일 | 다음으로 넘어가는 조건 |
|---|---|---|
| `welcome` | 환영 + 순서 안내(4단계 · 각 단계 왜 하는지 한 줄) | 바로 |
| `schedule` | 고른 칸 일정 재확인 「11/4(수) 18:00 · 원장 · 보통 60분 · 최대 90분 맞으세요?」 [맞아요] [바꾸고 싶어요]. 칸이 없는 손님은 가능 요일 · 시간을 받는다 | [맞아요] 또는 시간 한 줄 |
| `replay` | 리플 3개 이상 — **서버 「리플 피드백」 채널 안내를 그대로 링크**(새로 쓰지 않음 · 오너 11/2) · 올리는 곳은 §9.51.6 · 「봐도 모르겠으면 게임 안 다시보기에서 그 판들 **잠금**만 해 두세요 · 상담 때 같이 해요」 [잠금만 했어요] | 리플 3개(링크 · 파일) 또는 [잠금만 했어요] |
| `three_lines` | 플랫폼(스팀 · 카카오) · 지금 티어 · 고민 한 줄 | 셋 다 |
| `ready` | 「준비 끝!」 + 요약 카드 발송(§9.51.7) | — |
- 어느 단계에서든 손님이 질문하면 §9.51.5 를 먼저 본다. 단계는 스레드 메시지로만 진행한다(DM 아님).
- 24시간 답이 없으면 한 번만 다시 부른다(「○○님, 리플만 남았어요」). 두 번째는 없다 — 원장 카드에 「응답 없음」.

### 9.51.5 자주 묻는 질문 — 정본 문장 그대로만
| 주제(알아듣는 말) | 답의 출처 | 답(정본 그대로) |
|---|---|---|
| 가격 · 얼마 · 비용 | `config/payments.js`(§9.42.6 · 챗봇과 같은 `PRICES`) | 「레슨 10판 45,000 · 21판 90,000 · 33판 140,000 · 99판 420,000 · 원장 직강 8회 290,000 · 레벨 테스트 20,000이에요」 — 숫자는 서버가 정본에서 읽어 채운다 |
| 판수 차감 · 몇 판 | 계약 §9.11 · 약관 제6조의2 | 개인 레슨 길이별 차감표 · 「레슨 판수는 결제일부터 6개월 동안 이용할 수 있습니다」 |
| 레벨 테스트 진행 방식 | 챗봇 정본 카드(`price-book.cjs`) | 「60~90분 · 디스코드 화면공유 라이브로 트레이너(또는 원장)가 분석 · 다시보기를 미리 보고 준비」 |
| 환불 · 취소 | 약관 제7조 표 | 「예약한 테스트 시작 3시간 전까지 취소하면 전액 환불 · 그 뒤 취소와 불참(노쇼)은 환불하지 않음」 |
- 알아듣는 방법 = **정해 둔 말 묶음**(가격 · 얼마 · 비용 · 환불 · 취소 …) — AI 가 지어 답하지 않는다. 묶음에 안 걸리면 답하지 않고 「원장이 확인하고 답해 드릴게요」 + 카드의 「원장 확인 필요」 줄에 그 문장을 담는다.
- 가격 · 약관이 바뀌면 이 표의 출처만 고치면 같이 바뀐다(숫자를 봇 문구에 박지 않는다).

### 9.51.6 리플 파일 — 올리는 곳 (오너 결정 · 경비 제안)
PUBG 리플 한 판 폴더는 보통 수십 MB 라 디스코드 첨부 한도(무료 10MB)를 넘는 일이 많다.
| 방법 | 손님 | 우리 | 비용 · 위험 | 추천 |
|---|---|---|---|---|
| **A 구글 드라이브 · 클라우드 링크** | 자기 드라이브에 올리고 링크만 스레드에 | 링크 개수만 센다 · 서버 저장 없음 | 0원 · 링크 권한(「링크 있는 사람」)을 손님이 바꿔야 함 | ✅ 1순위 |
| B 사이트 업로드(Supabase 저장소 · 이미 「AI 무리 복기」 리플 버킷 §87 있음) | 버튼 하나로 올림 | 저장 · 지우기 관리 · 파일 크기 검사 | 저장 용량 비용 · 큰 파일 업로드 실패 처리 · 구현 2~3일 | 2순위(손님이 많아지면) |
| C 디스코드 첨부 | 그대로 끌어다 놓기 | 첨부 개수만 센다 | 10MB 넘으면 안 올라감 → 대부분 실패 | 압축해서 작을 때만 |
| D 다시보기 **잠금만** | 게임 안에서 잠금 | 상담 때 화면공유로 같이 봄 | 0원 | 막힌 사람 마무리(오너 11/2) |
- 제안: **A + C 둘 다 받고, 막히면 D** — 리플 3개 = 링크 · 첨부 합쳐서 3개, 또는 [잠금만 했어요].

### 9.51.7 요약 카드 (원장 DM 1장 · 진행 트레이너면 그 트레이너에게도)
```
📋 레벨 테스트 준비 끝 — 신청 #7
· 손님: 디코 닉 Killkill-kill
· 일정: 11/4(수) 18:00 · 진행 원장 · 확정(입금 확인됨) | 가확정(입금 확인 중)
· 리플: 3개(링크 2 · 첨부 1) | 잠금만 했음
· 플랫폼 · 티어 · 고민: 스팀 · 다이아 · 운영 판단(게임 푸는 법)
· 원장 확인 필요: 「주말반도 있나요?」(1건)
→ 스레드 바로가기
```
- 한 신청에 한 장(다시 보내지 않음 · 고친 내용은 같은 카드를 고친다). 연락처 · 실명 · 이메일은 싣지 않는다.

### 9.51.8 원장이 끼어드는 곳
- 카드 받은 뒤 상담 들어가기(트레이너 앱 「완료」 · 결과 버튼 그대로).
- 「원장 확인 필요」 질문에 스레드에서 직접 답하기(봇은 원장 · 트레이너 글에는 반응하지 않는다).
- 일정 [바꾸고 싶어요] — 봇이 원장에게 알리고 원장이 칸을 옮긴다(§9.19 · 손님 화면은 /go 그대로).

### 9.51.9 오너가 정할 것 · 줄 것 (구현 전)
① 리플 올리는 곳 — §9.51.6 (제안 A + C + D)
② 「#레벨테스트-접수」 채널을 새로 만들지(제안) · 쓸 채널 링크 · 「리플 피드백」 채널 안내 글 링크
③ 티켓 봇 같이 쓰기(제안) — 안내 글에 /go 한 줄
- env 추가 없음(채널 id 는 위 링크로 받아 서버 상수 · 바뀌면 PR) — 오너가 env 로 두길 원하면 이름 `LT_DESK_CHANNEL_ID`(Railway 서버 서비스).

### 9.51.10 DDL §93 (더하기만 · 결정 뒤 실행)
- `go_applications.discord_id`(디스코드 로그인 손님) · `go_applications.desk_code`(접수 번호 · 유일)
- 새 표 `lt_desk`: `go_application_id`(유일) · `thread_id` · `step` · `replay_links`(jsonb 배열) · `replay_files` · `replay_locked_only` · `platform` · `tier` · `concern` · `open_questions`(jsonb) · `nudged_at` · `card_sent_at` · `card_message_ids` · `created_at` · `updated_at` · RLS · 정책 0

### 9.51.11 봇 문구 규칙 (오너 선호 · 1:1 안내문)
- 「~요」체 · 처음과 끝에 「○○님」(디코 닉) · 단계마다 **왜 하는지 한 줄** · 클릭 경로는 화면 글자 그대로(「다시보기」 → 「잠금」) · 뜻이 맞는 이모지 하나 · 구획(■)으로 나눠 읽기 쉽게.
- 예(`welcome`): 「Killkill-kill님, 반가워요! 👋 레벨 테스트 전에 네 가지만 같이 챙길게요 ■ 일정 확인 — 시간이 맞는지 한 번 더 봐요 ■ 리플 3개 — 원장이 미리 보고 준비하려고요 ■ 세 줄 — 플랫폼 · 티어 · 고민 ■ 끝나면 원장에게 바로 전달돼요. 천천히 하셔도 괜찮아요, Killkill-kill님」

### 9.51.12 일정 카드 — 「#상담일정-공유」 (4단계 · 2026-11-02 · 오너 「상담일정공유+상담보고란을 봇이작성할수있도록」)
- **상담 1건 = 메시지 1개.** 새 글을 이어 올리지 않고 같은 메시지를 상태에 따라 고친다(예약 → 입금 확인 → 진행 중 → 완료 · 노쇼 · 취소). **정본은 DB(`consults` + §93 `consult_cards`), 채널은 거울** — 메시지가 지워지면 점검이 다시 올린다.
- **카드 게시 채널 = 「#상담일정-공유」 `1499664308454555738`**(오너 11/2 「1499664308454555738 채널id임」) · 비밀값이 아니라 코드 상수 `CONSULT_CARD_CHANNEL_ID`(`trainer-bot.cjs` · #645) · env 아님 · 바뀌면 PR.
- 대상: 배포 뒤 일정(`scheduled_at`)이 잡히는 레벨 테스트 · 강의 상담 전부(/go · 신청 창구 · 손으로 넣은 상담). **오너가 손으로 쓴 기존 카드(10/20 · 10/30)는 그대로 둔다.**
```
🗓️ 레벨 테스트 · 11/4(수) 18시 ~ 19시 30분   [입금 확인 ✅] [예약됨]
· 담당: 원장   · 대상: 디코 닉 Killkill-kill
· 유입: 사이트 /go · 유튜브 롱폼 hm1 · 코드 MURI10(정식 등록 10% · ~11/9)
· 받은 것: 스팀 · 다이아 · 고민 「운영 판단」 · 리플 3개 · 원장 확인 필요 1건
· 캘린더: 등록됨 ✔ (총무 순찰)
[시작] [완료] [노쇼] [일정 변경]
```
- 시각은 KST · 「20시 ~ 21시 30분」 모양(콜론 없이) · 끝 시각 = 시작 + `duration_min`(없으면 90분).
- 입금 상태 = 상담 `paid_status` · /go 면 `lt_state`(가확정 「입금 확인 중」 · 확정 「입금 확인 ✅」).
- 유입 = `source`(숨고 · 사이트 · 디스코드 · 카카오) + `inflow`(/go v · src · 코드). 코드가 켜진 기간이면 할인 줄.
- 받은 것 = §9.51.4 접수 도우미가 받은 3줄 · 리플 개수 · 미답 질문 수(접수 도우미를 거치지 않은 상담은 줄 생략).
- **연락처 · 실명 · 이메일은 어떤 경우에도 싣지 않는다**(대상은 디코 닉 → 없으면 「신청 #번호」).
- 「캘린더: 등록됨」 = 총무가 매시간 순찰해 구글 캘린더에 넣은 뒤 `POST /api/owner/consult-cards/:consultId/calendar` 로 표시만(서버는 캘린더에 쓰지 않는다 · 오너 토큰 · §9.50 과 같은 방식).

### 9.51.13 진행자 버튼
| 버튼 | 누를 수 있는 사람 | DB(정본) | 카드 |
|---|---|---|---|
| 시작 | 그 상담 진행자 · 원장 | `consults.status` → `confirmed`(진행 중 표시용 · 기존 값 안에서) | 「진행 중」 |
| 완료 | 〃 | `status` → `done` · `done_at` · 예약이 있으면 기존 「완료」 길(§9.20.5 · 트레이너 앱과 같은 함수)로 | 「완료」 + 상담 보고 질문(§9.51.14) |
| 노쇼 | 〃 | `status` → `noshow` · 예약 `no_show` · **환불 없음**(약관 제7조) | 「노쇼」 |
| 일정 변경 | 〃 | 바로 바꾸지 않는다 — 원장 DM 「옮길 칸을 앱에서 골라 줘」 → 앱이 옮기면(§9.19) 카드가 따라 바뀜 | 「일정 변경 중」 |
- 다른 사람이 누르면 「진행자와 원장만 누를 수 있어요」(본인에게만 보임). 두 번 눌러도 한 번만(행을 조건부로 잡고 바꾼다).

### 9.51.14 상담 보고 — 「완료」 누르면 진행자에게 5칸 + 메모
- 디스코드 입력 창은 한 번에 글칸 5개까지라 **두 번에 나눈다**: ① 고르기 2개(추천 수업: 레슨 판수 · 직강 초급 · 중급 · 심화 · 보류 / 등록 의향: 상 · 중 · 하) ② 글칸 4개(피지컬 · 배그력 · 핵심 문제 · 자유 메모).
- 저장: 새 표 `consult_reports`(§93 · 상담 하나에 보고 하나 + 덧붙이기 여러 개) · `consults.outcome` = `thinking`(아직 등록 전 · 기존 상담 보드 3일 「고민 중」 점검이 이어받는다) · `outcome_note` = 다섯 칸 한 줄 요약(500자 안).
  - 등록 의향 「상 · 중 · 하」는 `outcome` 값이 아니다(정해진 값 enrolled · thinking · declined 만 받는다) → 보고 표에만. 실제 등록 · 거절은 지금처럼 트레이너 앱 결과 버튼.
- 카드 스레드에 보고 카드 1장(진행자 이름 · 5칸 · 메모 · 시각).

### 9.51.15 보고 덧붙이기 — 총무 VOD 요약
- `POST /api/owner/consult-reports/:consultId/append` `{ "text": "…", "vodUrl"?: "https://…" }` — 오너 토큰만(§9.50 과 같은 판정 · 401 · 403) · `text` 3,800자까지(디스코드 두 통으로 나눠 올림) · 장면 시간(`12:30` 모양)은 글 그대로.
- `consult_reports.addenda` 에 쌓고, 같은 스레드에 「📼 상세 보고(VOD 요약)」로 붙인다. 같은 본문 10분 안 한 번(§9.50 과 같은 막힘).

### 9.51.16 후속
- 완료 뒤 **24시간** 안에 등록(`enrolled`)이 아니면 진행자에게 한 번 「○○ 상담 24시간 지났어 — 후속 연락할까?」(운영진 반말 · 손님 이름 대신 디코 닉). 기존 3일 「고민 중」 DM 은 그대로 이어진다(둘 다 운영진에게만 · 손님에게 가지 않는다).
- 코드(MURI10 등)가 켜진 기간이면 후속 알림 · 카드에 「코드 기간 ~11/9」.

### 9.51.17 더 나은 방향 (경비 제안 · 오너 판단)
1. **카드 하나에 다 모으기** — 일정 카드 스레드 = 상담 보고 = VOD 요약 = 후속. 상담 하나를 볼 때 한 곳만 열면 된다(지금 손글 카드 · 보고 · 캘린더가 흩어짐).
2. **접수 도우미 스레드(§9.51.3)와 일정 카드를 서로 링크** — 원장은 카드에서 손님이 낸 리플 · 3줄로 바로 간다.
3. **상담 보고 → 등록 제안문 자동 초안** — 추천 수업 · 가격 정본으로 「레슨 21판 90,000 · 정식 등록 시 MURI10 10%」 같은 손님 안내 초안을 진행자 DM 으로(보내는 건 사람).
4. **주간 숫자** — 상담 수 · 노쇼 · 보고 의향별 · 등록 전환을 원장 앱 대시보드(§9.13)에 한 줄.

### 9.51.18 DDL §93 에 더할 것 (4단계)
- `consult_cards`: `consult_id`(유일) · `channel_id` · `message_id` · `thread_id` · `state` · `calendar_at` · `rendered_hash` · `created_at` · `updated_at`
- `consult_reports`: `consult_id`(유일) · `reporter_staff_id` · `physical` · `game_sense` · `core_issue` · `recommend`(`lesson|course_beginner|course_intermediate|course_advanced|hold`) · `intent`(`high|mid|low`) · `memo` · `addenda`(jsonb 배열) · `followup_sent_at` · `created_at` · `updated_at`
- 두 표 모두 RLS · 정책 0 · 기존 표 · 칸 손대지 않음.

### 9.51.19 오너가 줄 것 (4단계 추가)
④ ~~「#상담일정-공유」 채널 링크~~ → 받음(11/2 · `1499664308454555738` · §9.51.12). 봇 권한 6개: 채널 보기 · 메시지 보내기 · 메시지 기록 보기 · 링크 첨부 · 공개 스레드 만들기 · 스레드에서 메시지 보내기(자기 글 고치기는 권한 불필요 → 「메시지 관리」 빠짐 · 정정). 기동 로그 `[consult-card]` 한 줄로 확인
⑤ 시험 채널 — 실측은 시험 채널에서 시험 상담 1건(「시험」 표시)으로 하고, 진짜 채널은 그 뒤 켠다.

## 9.52 성장 기록 경쟁전 · 일반 두 줄 — `GET /api/progress-public` 의 `modes` (2026-11-03 · 영상 세션 주문 · 오너 「웹사이트 딜량이랑 판수나오는거 경쟁전, 일겜두개구분해서」) · **계약 + 서버(이 PR) · DDL 없음 · env 없음** · 사이트 화면 = 사이트 세션(이 절 번호대로)

### 9.52.1 왜
- `student_snapshots`(정기 `tracking`)의 `avg_damage` · `rounds_played` 는 **경쟁전 값만** 들어 있다(실측 11/3 · 1,445행). 일반 전적은 저장하지 않았다.
- 사이트 성장 기록이 「평균딜 +57 · 2개월」처럼 모드 없이 보여서 오너가 일반 기록으로 오해했다.

### 9.52.2 수집 (서버 · 정기 05:00 배치 `runStatsSnapshot`)
- 계정마다 경쟁전 조회 다음에 **일반 시즌 전적** 한 번 더: `GET /shards/{platform}/players/{accountId}/seasons/{같은 시즌}` → `gameModeStats`.
- 스쿼드 기준: TPP `squad` 에 판이 있으면 그것, 없으면 `squad-fpp`(경쟁전 고르는 순서와 같다). 둘 다 0판이면 `null`.
- 저장: `raw.normal = { mode, rounds, avgDamage, avgKills }` — **기존 칸 그대로 · 새 칸 없음(DDL 없음)**. 일반 조회가 실패해도 경쟁전 스냅샷은 그대로 넣는다(`raw.normal = null`).
- 호출이 계정당 하나 늘어서 7초를 더 쉰다(PUBG 10 RPM). 배치 시간이 약 1.5배가 된다.
- 11/3 이전 행에는 `raw.normal` 이 없다 → 일반 줄은 **다음 정기 수집(11/4 05:00)부터** 생기고, 「변화」는 두 번째 기록부터 나온다.

### 9.52.3 응답 — 학생마다 `modes` 추가 (기존 칸은 바꾸지 않음)
```json
{ "alias": "세**", "trajectory": [...], "delta": { "dmgDelta": 57, ... },
  "modes": {
    "ranked": { "avgDamage": 268, "rounds": 63,  "dmgDelta": 57 },
    "normal": { "avgDamage": 301, "rounds": 120, "dmgDelta": null }
  } }
```
- `ranked` = 경쟁전(`avg_damage` · `rounds_played`) · `normal` = 일반(`raw.normal`). 기록이 없으면 그 줄이 `null`.
- `avgDamage` · `rounds` = **끝 기록**의 이번 시즌 값(시즌이 바뀌면 판수는 다시 센다) · `dmgDelta` = 첫 · 끝 기록 평균딜 차이(기록이 하나면 `null`).
- 기존 `delta.dmgDelta` 는 경쟁전 값 그대로 남는다(옛 화면 호환) — 새 화면은 `modes` 를 쓴다.
- 수강 성장 등록(baseline → after) 기록도 같은 모양 · 그 기록엔 일반 값이 없어 `normal: null`.

### 9.52.4 사이트(사이트 세션 · 이 절 번호대로)
- 성장 기록 카드(`gmi-progress.html`) · 메인 성장 기록(`index.html`) — 두 줄로:
  「경쟁전 · 평균딜 268(+57) · 63판」 / 「일반 · 평균딜 301 · 120판」. **값이 없는 줄은 숨긴다**(빈 줄 · 「준비 중」 금지).
- 판수 옆 「이번 시즌」 같은 기준 한 마디는 사이트 판단(시즌마다 다시 센다는 사실만 맞으면 된다).
- 트레이너 카드 「누적 ○판」은 **레슨 판수**다 → 「레슨 ○판」으로 문구만 명확히(숫자 그대로).
- 손대지 않음: 결제 금액 · 판수 · 정산 계산 · 잠금월 · 기존 칸.

## 9.53 상담 일정 카드 — consults 한 곳 → #상담일정-공유 · 구글 캘린더 · 알림 (2026-11-03 · 영상 세션 주문 · 오너 「디코 상담일정공유채널에도 … 트레이너들이랑 공유해야하니」 「트레이너들이 내가 어떻게 일하는지 공유되는거」) · **계약 + 서버(이 PR) · DDL §93(더하기만 · 세션 실행 끝) · 새 env 선택 2(캘린더)**

### 9.53.1 원칙
- **정본 = `consults`.** 시간(`scheduled_at`)을 넣거나 바꾸면 봇이 1분 안에 채널 글 · 캘린더를 따라 고친다. 채널 · 캘린더에 손으로 따로 적지 않는다(11/3 17시 → 16시 건처럼 한 곳이 빠지는 일을 막는다).
- 채널 = 「원장이 상담을 어떻게 하는지」 트레이너가 보고 배우는 **기록장**. 담당이 트레이너인 상담도 같은 모양으로 쌓인다.
- 상담 1건 = 글 1개. 상태 · 입금 · 시간 · 상담 기록이 바뀌면 **같은 글을 고친다**(새 글 X). 글이 지워졌으면 다시 올린다.
- 결제 · 판수 · 정산은 읽지도 바꾸지도 않는다. 연락처는 싣지 않는다. 본명 · 닉은 이 채널에서만(오너 규칙) · 저장소 · 문서 · 로그는 #번호만.

### 9.53.2 글 모양 (채널 `1570174065690550273` · MRI ACADEMY 서버 「트레이너 운영」 · 11/12 이전 §9.69 — 옛 GmI `1499664308454555738` 은 읽기 전용)
```
📅 레벨 테스트 · 11/3(화) 16시 ~ 17시 30분 · 상담 #27
● 담당 · 원장
● 상담 대상자 · (본명) · (별칭) · 배그 (게임닉)
● 상담 유형 · 레벨 테스트 · 20,000원
● 일정 · 11/3(화) 16시 ~ 17시 30분
● 유입 · 사이트 · 유튜브 롱폼
● 진행 상태 · 예약 확정 | 신청 접수 | 확정 | 완료 ✅ | 취소 (사유) | 노쇼
● 입금 상태 · 입금 확인 전(사이트 신청) | 입금 전 · 20,000원 | 입금 확인 후보 · 통장 11/3 14시 47분 20,000원 · 회계 대조 전 | 입금 확인 | 무료 | 환불
● 신청 때 적은 것 · 스팀 · 평일 저녁 · 운영 판단, 교전

■ 상담 기록
● 배경 · …   ● 피지컬 · …   ● 배그력 · …   ● 핵심 문제 · …   ● 숙제 · …   ● 등록 의향 · …   ● 후속 · …   ● 등록 결과 · …   ● 메모 · …
(비어 있으면 「상담이 끝나면 여기에 채워요」 한 줄)
```
- 시각은 KST · 「시 · 분」 표기(콜론은 디코에서 이모지로 바뀔 수 있어 쓰지 않는다) · 끝 = 시작 + `duration_min`(없으면 90분).
- **위(뼈대)는 봇이 쓰고, 「■ 상담 기록」 아래는 사람이 쓴다** — 봇은 `consults.write_up` 을 읽어 붙이기만 하고 절대 바꾸지 않는다.
- 입금 후보 = `bank_alerts`(§88 · PR #535)의 짝이 이 상담일 때(§9.45 `match_kind=consult`) 한 줄. **확정(`paid_status=paid`)은 지금처럼 회계 대조 뒤 사람이 한다**(자동 확정 없음).
- 새로 올리는 건 시작이 3시간 안 지난 상담만이다(배포 날 옛 기록이 한꺼번에 올라오지 않게). 이미 올린 글은 3일 동안 따라 고친다.
- 손으로 이미 올린 11/3 카드(#23 · #27 · #28 · #29)는 `channel_msg_id = manual:번호` · 캘린더 `manual` 표식 — 봇이 겹쳐 올리지 않는다. 봇 글로 바꾸려면 손글을 지우고 표식을 비우면(세션) 다음 점검에서 올라온다.
- 이름이 「시험」으로 시작하는 상담을 취소하면 봇이 그 글을 지운다(시험 흔적이 기록장에 남지 않게).

### 9.53.3 구글 캘린더 (DB → 캘린더 단방향)
- 새 상담이면 일정을 만들고, 바뀌면 같은 일정을 고친다. 지우지 않는다(취소 · 노쇼 · 완료는 제목 앞 `[취소]` · `[노쇼]` · `[완료]`).
- 설명란 첫 줄 `consult #번호` — 손으로 넣은 일정과 구분된다. 캘린더에서 고친 내용은 DB로 돌아오지 않는다(바꿀 때는 앱 · DB에서).
- **env 2개(오너 · Railway 서버 서비스)** — 없으면 캘린더만 꺼지고 나머지는 돈다(기동 로그 `[consult-card] 캘린더 꺼짐`):
  - `GOOGLE_CALENDAR_ID` — 쓸 캘린더 ID(구글 캘린더 설정 → 그 캘린더 → 「캘린더 통합」)
  - `GOOGLE_CALENDAR_SA` — 구글 클라우드 서비스 계정 키 JSON 통째. 그 계정 이메일을 캘린더 「특정 사용자와 공유」에 **「일정 변경」** 권한으로 넣어야 한다.

### 9.53.4 상담 기록 저장 구조 — `consults.write_up` (jsonb · §93) · AI 상담 학습 자료
| 키 | 화면 이름 | 길이 |
|---|---|---|
| `background` | 배경 | 600 |
| `physical` | 피지컬 | 600 |
| `game_sense` | 배그력 | 600 |
| `core_issue` | 핵심 문제 | 600 |
| `homework` | 숙제 | 600 |
| `intent` | 등록 의향 | 600 |
| `followup` | 후속 | 600 |
| `result` | 등록 결과 | 600 |
| `note` | 메모(자유 글) | 1,500 |
- 키를 고정해 두어 나중에 「AI 상담」 학습 자료로 항목별로 꺼낸다(`select write_up->>'core_issue' …`). `write_up_at` · `write_up_by`(누가 · 언제).
- 실제 등록 · 거절 판정은 기존 `outcome`(enrolled · thinking · declined)이 정본이다 — `result` 는 사람이 쓴 설명.

### 9.53.5 상담 기록 넣는 길
- `PUT /api/owner/consults/:id/write-up` `{ "core_issue": "…", "homework": "…", "physical": null }` — 오너 토큰만(§9.50 과 같은 판정 · 401 · 403).
  보낸 키만 바꾸고(병합) `null` · 빈 글은 그 칸을 지운다. 모르는 키 400 `unknown_field` · 길이 400 `too_long`. 감사 기록 `consult.write_up`(키 이름만).
- 흐름 제안: 상담 녹화(SOOP VOD) → **영상 세션 받아쓰기 초안 → 오너 확인 → 경비가 DB 에 넣음**(지금 바로 되는 길) · 다음 단계로 원장 화면 · 트레이너 앱에 「상담 기록」 칸(반장 · 이 절 키 그대로).
- 넣으면 1분 안에 채널 글 아래쪽이 채워진다.

### 9.53.6 알림
- **30분 전**: 담당(`handler_id` 스태프 디코)에게 DM 한 번(담당이 없으면 오너). 운영진 반말.
- **09시 KST 오늘 상담 요약**: 오너 DM(전체) + 담당 트레이너 DM(자기 것만). 하루 한 번(`consult_digests`). 공지 채널보다 DM 을 고른 이유 = 트레이너 공지 채널에 손님 이름이 매일 쌓이지 않게 · 자기 상담만 보이게.

### 9.53.7 입력 창구 제안 (숨고 · 디코 상담도 DB 로)
- 지금: 숨고 · 디코 상담은 총무 · 영상 세션이 주문 → 경비가 `consults` 에 넣는다(오늘처럼). 넣는 순간 카드 · 캘린더 · 알림이 돈다.
- 다음(제안): 원장 화면 상담 보드의 「+ 상담 추가」(§9.23 `POST /api/trainer-portal/consults` 가 이미 있다 · type · 대상 · 시간)를 오너 폰에서 바로 쓰게 반장이 버튼을 앞에 둔다 — 세션을 거치지 않아도 된다. 숨고 손님은 /go 링크를 보내 손님이 직접 넣게(§9.48 · §9.49).

## 9.54 숨고 메시지 알림 받기 — 폰 알림 → `POST /hooks/inbound-alert` → 원장 DM (2026-11-03 · 영상 세션 주문 · 오너 「숨고 메시지오면 카카오톡 알림으로 바로오긴함 … 두 api를 다 받아서」 · 선택 「둘 다」) · **서버(이 PR) · DDL §94(더하기만 · 세션 실행 끝) · 새 env 없음(통장 알림 `BANK_ALERT_SECRET` 재사용)**

### 9.54.1 왜 · 무엇
- 숨고는 공개 API 가 없고, 카카오톡은 대화를 읽는 API 가 없다. 11/3 숨고 손님이 15시 45분에 그날 21시 레벨 테스트를 다음 주로 미뤘는데, 오너 캡처로 알기 전까지 반영이 안 됐다.
- 통장 알림(§88 · docs/bank-alerts.md)이 이미 「폰 알림 전달 앱(MacroDroid) → 서버」 통로다 → **같은 통로 · 같은 비밀 값**으로 숨고 알림도 받는다.
  - ① 카카오톡 알림 중 **제목에 「숨고」**가 있는 것(숨고 알림톡) `source=soomgo_kakao`
  - ② **숨고 앱** 알림 `source=soomgo_app`
- 폰 매크로가 먼저 거르고 **서버가 다시 거른다**. 숨고가 아닌 알림(가족 · 지인 단톡 등)은 **저장 · 로그 · DM 모두 없음**(응답만 `{ ok, kept: false }`).

### 9.54.2 저장 — `inbound_alerts`(§94 · 통장 표와 따로)
- `source` · `sender`(알림 제목) · `customer_hint`(「홍길동 고객님」 모양에서 뽑은 이름 · 없으면 null) · `first_line`(첫 문장 · 160자) · `received_at` · `posted_at` · `dedupe_key`(같은 알림 두 번이면 한 줄) · `consult_id`(짝) · `notified_at`.
- 알림은 미리보기라 잘린다 — **「누가 · 언제 · 첫 문장」만**. 연락처 · 계좌 · 메일 모양은 가린 뒤 저장(통장 `raw_masked` 규칙 + 전화 · 메일).

### 9.54.3 반응 — 알리기만, 바꾸지 않음
- 원장(오너) 디코 DM 한 줄: `📩 숨고 새 메시지(15시 45분) · 홍길동 · 「첫 문장」 · 상담 #29 변동 확인 필요 — 숨고에서 전체 대화 확인해 줘`. 같은 손님 10분 안 한 통(카톡 · 앱 두 길로 같이 와도).
- 같은 손님 숨고 상담(`source=soomgo` · 진행 중 · 이름 짝이 하나뿐)이 있으면 `consult_id` 를 붙이고, §9.53 카드에 `● 변동 확인 필요 · 숨고 새 메시지 …` 한 줄이 생긴다. **사람이 그 상담을 고치면(updated_at) 사라진다.**
- **일정 · 상태는 자동으로 바꾸지 않는다** — 원장 · 영상 세션이 숨고 웹에서 전체 대화를 읽고 고친다.

### 9.54.4 오너 폰 설정 (MacroDroid · 통장 알림과 같은 앱)
0. 통장 알림 비밀 값 `BANK_ALERT_SECRET`(Railway → 서버 서비스 → Variables)이 없으면 먼저 넣는다(docs/bank-alerts.md §10 0단계 · 30자 이상). **11/3 기준 통장 알림 표가 0줄 — 아직 폰 설정 전으로 보인다.**
1. MacroDroid → 매크로 추가 → 트리거 **알림 수신** · 앱 **카카오톡** · 제목에 **「숨고」 포함** → 동작 **HTTP 요청** POST `https://mri-academy-production.up.railway.app/hooks/inbound-alert` · 헤더 `X-Bank-Alert-Key` = 비밀 값 · 형식 `text/plain` · 내용 아래 네 줄(재시도 끔):
   ```
   source=soomgo_kakao
   app=카카오톡
   ---
   {not_title}
   {not_text_big}
   ```
2. 같은 매크로를 하나 더 — 앱 **숨고** · 내용 첫 줄 `source=soomgo_app` · 둘째 줄 `app=숨고`. 시험: 내용 맨 위에 `test=1` 줄을 넣고 「시험 실행」 → 서버 로그 `[inbound-alert] test ok` 확인 뒤 지운다.

## 9.55 사이트 신청 → 원장 즉시 연락 (2026-11-03 · 영상 세션 주문 · 오너 「웹사이트로 2만원입금하시고 등록하시는 분들한테도 바로 연락이 가야함 입금주셨으니 가장 우선」) · **서버(이 PR) · DDL §95(더하기만 · 세션 실행 끝) · env 없음** · 신청서 화면 = 사이트 세션(§9.55.3)

### 9.55.1 실측 (11/3)
- 사이트 신청서(`apply.html` → `POST /api/apply`)에는 **「디스코드 계정」 칸이 이미 필수로 있다.** 그런데 서버가 그 값을 웹훅(신청 채널) · 시트로만 보내고 `consults` 에는 저장하지 않았다 → DB 만 보는 쪽(앱 · 봇)은 연락할 길이 없었다(#28: 14시 입금 → 손님이 스스로 디코로 찾아옴).
- 레벨 테스트 신청은 `consults.fee` 가 0 이라 통장 짝 찾기(§9.45)가 후보로 보지 못했다.

### 9.55.2 서버 — 다리 A (지금 켜짐)
- `/api/apply` 가 디코 계정을 `consults.discord_handle`(§95 · 40자)에 저장한다.
- 1분마다(`site-intake.cjs`) 사이트 신청(`source=site` · `registered_by` 비어 있음 · 11/3 20시 30분 이후 · 24시간 안)을 보고 **원장(오너) DM**:
  1. 새 신청 즉시 한 줄 — `🆕 새 레벨 테스트 신청 · #번호 · 디코 … · 배그 … · 플랫폼 · 원하는 것 … · 유입 … · 연락처 있음` (**연락처 값은 쓰지 않는다**)
  2. 통장 알림 짝이 이 신청이면 한 번 더 — `💰 입금 확인 후보 · #번호 · 20,000원 · 입금자 … · 시각 · 디코 … — 지금 바로 연락 필요(확정은 회계 대조)`
     - 통장 짝 찾기가 사이트 레벨 테스트 신청(금액 칸 0)도 레벨 테스트비와 같은 입금이면 후보로 본다(`bank-match.cjs`). **자동 paid 확정 없음.**
  3. 신청 30분 · 60분 뒤에도 일정(`scheduled_at`)이 없으면 `⏰ #번호 … 30분 지났어 — 아직 일정 없음` (최대 2번 · 일정이 생기면 멈춘다)
- 같은 알림 두 번 없음 — `consult_cards`(§93) 칸을 먼저 조건부로 잡고 잡은 경우에만 보낸다(`intake_notified_at` · `deposit_dm_at` · `intake_nudges`).
- **/go 와 겹치지 않음** — /go 신청(`registered_by='go'` · §9.48 · §9.49)은 자기 알림 · 결제 신청 짝이 있어서 이 길은 보지 않는다. /go 가 열리면 사이트 신청서 자체가 줄어 이 다리는 자연히 조용해진다.

### 9.55.3 다리 B — 사이트 화면 (사이트 세션 · 이 절 번호대로)
- 디코 칸은 **이미 필수**다 → 화면은 칸 이름만 분명히: 「디스코드 닉 또는 아이디」 + 도움말 「연락은 디스코드로 드려요」.
- 신청 완료 화면에 버튼 2개: 「MRI 디스코드 서버 들어오기」(초대 링크) · 「e_muri 친구 추가」 안내 한 줄.
- 손대지 않음: 가격 · 결제 흐름 · 약관.

### 9.55.4 다리 B — 서버 입장 짝 (서버 · 꺼진 채 배포)
- 신청자가 MRI 서버(`GUILD_ID`)에 들어오면, 7일 안 진행 전 사이트 신청 중 `discord_handle` 이 그 사람 username · 전역 이름 · 서버 닉과 같은 게 **하나뿐**일 때 짝으로 본다(「@」 · 「#1234」 · 대소문자 무시).
- 원장에게 늘 한 줄 — `👋 #번호 신청자가 MRI 서버에 들어왔어 · 디코 …`.
- 신청자 DM 1통은 **env `WELCOME_DM_ON=true` 일 때만**(Railway 서버 서비스 · 오너가 켜고 끈다 · 없거나 다른 값이면 꺼짐 · 기동 로그 `[site-intake] 환영 DM 켜짐/꺼짐`). 문안 승인 11/3 오너 「8번 승인임」. 한 사람 한 번(`welcome_dm_at`).
  > ○○님, 안녕하세요! 👋 MRI ACADEMY예요. 레벨 테스트 신청 잘 받았어요 ■ 편한 시간대 2~3개를 이 DM 에 남겨 주세요 — 원장이 맞춰서 잡아 드려요 ■ 최근 다시보기(리플레이) 2~3판도 준비해 주시면 상담 때 바로 같이 볼 수 있어요 · 막히는 게 있으면 편하게 물어보세요 💬
  - 주문 문안의 「입금 확인됐어요」는 뺐다 — 입장 시점엔 입금이 확정 전일 수 있어서(확정은 회계 대조).

## 9.56 연결 승인 카드 — 이름이 다르면 바로 못 누르게 (2026-11-04 · 영상 · 운영 세션 주문 · 오너 지적) · **서버(이 PR) · DDL 없음 · env 없음**

### 9.56.1 사고 (11/4 01시 38분 · 연결 #71)
- 신청 이름이 한 글자 다른 다른 학생 #10 에 승인됐다(편집거리 1 · 일치 67%). 카드 후보 기준(0.45 이상)을 넘어 후보 1번으로 떴고, 「이름이 똑같지 않아요」 경고가 한 줄로만 있어 눈에 띄지 않았다.
- 정정(세션 · 11/4): #10 `discord_id` · `discord_src` 비움(승인은 비어 있을 때만 붙으니 승인 전 값 = 비어 있음) · 신청자 학생 #129 새로 만들어 연결(상담 #27 · 담당 현태) · 신청 #71 `student_id` 10 → 129 · 감사 #138 `student.link_fix`(원래 기록 #137 은 그대로). 앱 세션은 요청마다 지금 연결을 대조해서(student-portal 「연결 확인」) 30초 안에 #10 을 못 보게 됐다.

### 9.56.2 바뀐 것
- 카드 맨 위 — 입력 이름이 후보 1번 명부 이름과 정확히 같지 않으면(공백 · 점 · 하이픈 무시 `normName`) 제목 글씨로 `## ⚠️ 이름 다름 — 입력 「…」 ≠ 명부 「…」`.
- 버튼 — 이름이 같은 후보만 초록 `✅ 이름 #번호`(바로 승인). 다른 후보는 회색 `⚠ 이름 다름 · 이름 #번호` → 누른 사람에게만 확인 창(이름 두 개 나란히 · 빨간 「그래도 연결」) → 그걸 눌러야 승인되고 원래 카드도 결과로 바뀐다.
- 트레이너 승인은 종전대로 이름이 똑같을 때만(§9.32). `/연결승인`(직접 지정)은 그대로.

## 9.57 웹 신청 첫 연락 자동화 — 봇 맞춤 DM (2026-11-04 · 총무 주문 「§9.47 신설」 → §9.47 은 공개 일정 API 라 이 번호로 · 오너 원문 11/4 17:53 「자동으로 연동해둬 그사람에맞도록 시스템답변짜서」) · **서버(이 PR) · DDL §97(더하기만 · 새 표) · 새 env 없음 · 스위치 = ops_state(꺼진 채 배포)**

### 9.57.1 왜
- 웹 신청은 #웹신청알림에 카드로만 뜨고 친추 · DM 은 오너가 손으로 했다 → 11/4 16:15 신청이 17:53 까지 연락 전.
- **친추 자동은 하지 않는다** — 오너 개인 계정 자동화는 디스코드 약관상 셀프봇(계정 정지 위험). 아카데미 봇 DM 이 같은 일을 한다.

### 9.57.2 흐름 (`intake-dm.cjs`)
1. `/api/apply` 저장 → 웹훅을 `?wait=true` 로 보내 카드 글 번호(id · channel_id)를 받는다(카드 모양은 그대로).
2. 신청서 디코 아이디로 봇이 있는 서버(`GUILD_ID` · `LESSON_GUILD_ID`)에서 **username 정확 일치**(대소문자 · 「@」 · 「#1234」 무시) 한 사람을 찾는다. 서버 닉 · 표시 이름은 보지 않는다(남이 같은 닉을 쓸 수 있어서).
3. 찾음 → 맞춤 DM 즉시 1통 → 카드 글에 한 줄: `✉️ 봇 DM 보냄 18:02` · `⚠️ DM 막힘 18:02 · 재시도 없음 — 손으로 연락 필요` · `⚠️ DM 못 보냄 …`.
4. 못 찾음 → 대기(`⏳ 디코 서버 미입장 — 들어오면 바로 봇 DM`). MRI 서버(`GUILD_ID`)에 username 이 같은 사람이 들어오는 순간 같은 DM 1통 — 이때 §9.55.4 웰컴 DM 은 보내지 않는다(원장 줄에 「맞춤 DM 보냄」).
5. 48시간 지나도 대기 → 카드 `📌 연락 필요 · 디코 미입장(48시간)`(한 번) → 지휘가 오너 결정대기함에 올린다. 그 뒤 들어와도(7일 안) DM 은 간다.
6. 받은 사람이 봇 DM 에 답하면 그 신청 카드 글에 스레드(`#번호 신청자 DM`)를 열어 그대로 넘긴다(14일 안 · 1시간 10건 · 멘션 안 걸림 · 첨부는 링크). 트레이너 · 오너는 스레드에서 보고 이어서 연락한다(스레드 → 신청자 DM 되돌려 보내기는 이 PR 에 없음).
- 다른 아이디 후보가 둘 이상이면 보내지 않고 카드 `⚠️ 같은 아이디 후보가 둘 이상 — 손으로 연락 필요`.

### 9.57.3 맞춤 DM = 틀 + 칸 채우기 (AI 작문 아님)
```
{디코 아이디}님, MRI ACADEMY 신청 고마워요!
최고 티어 {티어}, 집중 교정 {항목}으로 받았어요. 남겨 주신 목표({메모 60자})도 봤어요. {BPI 줄}

다음 단계는 레벨 테스트예요
- 20,000원 · 60~90분
- 예약 3시간 전까지 취소하면 전액 환불이고, 그 뒤 취소와 불참은 환불되지 않아요

{플레이 시간}에 맞춰 잡아 드릴게요. 편한 날짜 두세 개를 이 DM에 남겨 주세요
{디코 아이디}님, 궁금한 건 이 DM에 편하게 남겨 주세요
```
- BPI 줄: 기록 있음(판정 보류 포함) → 「전적도 같이 보고 들어갈게요.」 · 최근 기록 없음 · 닉 못 찾음 → 「최근 기록이 없어서 레벨 테스트에서 직접 보고 맞춰 드릴게요.」 · 진단 안 함 → 줄 없음. 빈 칸은 그 조각만 빠진다. 「으로/로」는 받침 따라.
- 가격 = `config/payments.js` `levelTest` 정본(결제 트랙 · 읽기만). 환불 줄 = 사이트 공개 문구(index.html · 토스 심사분) 그대로. **문구 확정은 오너 확인 먼저**(토스 심사 대상).
- 이모지 없음 · 느낌표 첫 줄 하나.

### 9.57.4 안전
- 같은 신청에 DM 한 번 — `intake_dms.consult_id` 기본키(§97) + 보내기 직전 `waiting → sending` 조건부로 잡은 경우에만 보낸다. 봇 재시작 · 웹훅 재전송에도 0통 추가.
- 실패해도 재시도 없음(막힘 · 실패는 카드 한 줄로 끝).
- 스위치 `ops_state 'intake_dm:on'` — 행 없음 = 꺼짐(아무 줄도 안 만든다) · `{on:false, test:[아이디…]}` = 시험 아이디만 · `{on:true}` = 전부. 켜는 건 **지휘가 문구 전문을 오너에게 보여 OK 받은 뒤** 세션 SQL 한 줄.
- 로그에는 #번호 · 상태만(이름 · 디코 · 본문 없음). 결제 · 판수 · 정산은 읽지도 바꾸지도 않는다.

### 9.57.5 DDL §97 (더하기만 · 세션 실행)
- 새 표 `intake_dms`(consult_id 기본키 · handle · dm_text · status waiting|sending|sent|blocked|failed|flagged · discord_id · card_msg_id · card_channel_id · thread_id · sent_at · flagged_at · created_at · updated_at) · RLS on · 정책 0.

### 9.57.6 이미 와 있는 신청 (소급 발송 = 오너 OK 뒤)
- 연락 안 된 웹 신청: #19(10/29 20:42) · #20(11/1 16:01) · #33(11/4 16:15). 스위치가 켜져도 이 셋은 자동으로 가지 않는다(신청 시점에 줄을 만든 것만 대상) — 오너 OK 가 오면 세션이 한 건씩 보낸다.

### 9.57.7 사이트 몫 (지휘가 따로 주문)
- 신청 완료 화면: 「디스코드에 들어오시면 바로 안내 DM이 가요」 + 초대 링크.

## 9.58 역할 단위 봇 DM — 미리보기 → 오너 「보내」 뒤 발송 (2026-11-05 · 총무 주문 · 오너 「수강생역할군달려있는분들한테 디엠보내둬어플사용방식이랑」) · **서버(이 PR) · DDL 없음 · env 없음**

### 9.58.1 길 — ops_state 요청(새 라우트 없음)
- 세션 · 지휘가 `ops_state 'role_dm:request'` 에 `{ id, mode: "preview" | "send", role: "수강생", text, confirmCount?, guildId? }` 를 쓰면 봇이 **1분 안에 한 번** 돈다(§57 이관 요청과 같은 모양 · 세션 컨테이너가 API 에 못 닿아서).
- 결과 = `ops_state 'role_dm:result'` `{ id, mode, status: running | preview | sent | error, role, count, unlinked, recipients: [{ n, studentId | null }], sample, textHash, sent, skipped, blocked: [번호], failed: [번호], error? }`.
- 대상 = 서버(`GUILD_ID` · MRI) 회원 중 역할 이름이 정확히 `role` 인 사람 · 봇 제외. `text` 의 `{닉}` 은 그 사람 서버 닉으로 채운다(1,900자까지).

### 9.58.2 안전
- `preview` 는 아무에게도 보내지 않는다 — 인원 · 번호 목록 · 첫 사람 기준 문안 한 벌만.
- `send` 는 **오너 「보내」 뒤에만** 쓴다. `confirmCount` 가 지금 인원과 다르면 `count_changed` 로 멈춘다(미리보기 뒤 사람이 바뀌면 다시 미리보기).
- 같은 문안 · 같은 사람에게 한 번만 — `ops_state 'role_dm:sent:<문안 해시 12자>'` 에 보낸 사람을 적고 건너뛴다(봇 재시작 · 같은 요청 다시 써도 0통). 막힘 · 실패도 적어 **다시 보내지 않는다**. 1.5초 간격.
- 결과 · 로그에는 수강생 번호 · 건수만. 판수 · 결제 · 정산 무관.

### 9.58.3 신규 배정 중지 보완 (§9.57 다음 · PR #657 이어서 · 오너 11/5 「준구를찾는사람있으면 그건 준구가할거야 내가따로나눠주진않을거임현태한테만주고」)
- `assign:paused` 트레이너도 **신청자가 직접 고른 신청**은 카드를 받고 [맡기]할 수 있다.
- 「누구든」 신청 카드 · 오너 [배정] 목록에서는 계속 빠진다(기본 · 오너 배정 = 현태).

## 9.59 원장 직강 취소 · 노쇼 규칙 (2026-11-05 · 총무 주문 · 오너 OK 11/5 「이무리직강은 횟수차감임 / 대신 1시간전에만 얘기하면됨 … 취소는 봐주고 노쇼만 1회」) · **DB 함수 교체 §98(세션 실행 끝) · 서버 코드 변경 없음**

### 9.59.1 규칙
| | 원장 직강(`lesson_type = course` · 회차 차감) | 트레이너 레슨 · 그룹 · 레벨 테스트(판수) |
|---|---|---|
| 수강생 앱 취소 | **1시간 전까지** · 차감 없음 | 3시간 전까지 · 차감 없음(그대로) |
| 그 뒤 취소 | 원장에게 연락하면 **봐줌**(원장이 칸에서 취소 → 차감 없음) | 3판(트레이너 수동 · 그대로) |
| 노쇼(연락 없이 안 옴) | **1회 차감** | 5판(그대로) |
- 이미 지난 수업의 회차 · 판수는 소급하지 않는다. 잠금월 무관.

### 9.59.2 바뀐 것 — DB 함수 `cancel_booking`(§98)
- 직강 칸 예약은 시작 **1시간 전**까지 수강생이 직접 취소된다(종전 3시간). 그 밖은 3시간 그대로. 오류 코드는 같다(`cancel_window_passed`).
- 실행 전 md5 `48d908adb7cb23e2157fda514434d2bd` · 드라이런(롤백) 확인: 2시간 반 뒤 직강 예약 취소됨 · 같은 시각 그룹 예약 `cancel_window_passed`.
- 예약 마감(새 예약 3시간 전 · `book_course_slot`)은 이번에 바꾸지 않았다.

### 9.59.3 노쇼 1회 — 지금은 원장 손 · 자동은 다음 단계
- 지금 직강 출석(`record_course_attendance`)은 명단에 없는 예약자를 `no_show` 로만 남기고 **회차를 빼지 않는다**(§9.21).
- 오늘부터 노쇼 1회는 원장이 앱 「회차 추가」(`correct_course_attendance` · `kind: add` · 사유 「노쇼」)로 기록한다 — 이미 있는 길이라 코드 변경 없음.
- 자동 차감(출석 저장 때 노쇼 예약자에게 1회)은 7,000자 함수 교체라 행사(11/5 18:30 ~ 11/6 18:30) 뒤 별도 PR 로 한다.

### 9.59.4 화면 문구(반장 · 디자인 몫 — 주문서로 넘김)
- 앱 `cancel_window_passed` 안내가 「수업 3시간 이내에는 앱에서 취소할 수 없어요」 하나다 → 직강 칸이면 「수업 1시간 이내에는 앱에서 취소할 수 없어요. 원장에게 말해 주세요」로 갈라야 한다.
- 사용설명서 · 직강 안내의 「3시간 전」 문구도 직강은 1시간으로.

## 9.60 수강생 희망 시간 모으기 (2026-11-05 · 총무 주문 · 오너 「수강생들이 원하는 시간대 취합도 받아서 해볼 수 있게 … 판단대로해」) · **서버(Draft · 금 18:30 뒤 머지) · DDL §99(더하기만 · 세션 실행 끝) · env 없음** · 화면 = 반장(이 절 번호대로)

### 9.60.1 왜
- 수강생이 「5시 ~ 8시 반 · 화 · 금이 좋다」처럼 말로 알려 주면 지금 칸과 안 맞아도 남지 않는다. 앱으로 받아 모아 두고, 원장 · 트레이너가 그 표를 보고 칸을 연다(식당이 예약 전에 「언제 오실 수 있나요」를 먼저 받는 것).

### 9.60.2 값
- 요일 `mon tue wed thu fri sat sun` × 시간 덩어리(KST) `morning` 오전 09~12 · `afternoon` 오후 12~17 · `evening` 저녁 17~20 · `night` 밤 20~23 · `late` 심야 23~02 → 칸 키 `"tue:evening"` (35칸 · 여러 개).
- 수업 종류 `kinds`: `lesson` 레슨 · `course` 원장 직강 · `level_test` 레벨 테스트(1개 이상).
- 원하는 트레이너 `trainer`: `"any"`(누구든) 또는 `options.trainers[].key`(불투명 키 · 활성 트레이너 · 원장. 신규 배정 중지 트레이너도 고를 수 있다 — §9.58.3).
- 한 줄 메모 `note` 100자까지.
- 한 사람당 살아 있는 건 1건 — 고치면 지난 건은 `active=false` · `superseded_at` 으로 남기고 새로 넣는다(기록 보존).

### 9.60.3 수강생 API (`x-portal-secret` + 수강생 세션 · 기존 포털과 같다)
- `GET /api/student-portal/time-prefs` → `{ mine: { slots, kinds, trainer: { key, label }, note, updatedAt } | null, options: { days: [{key,label}], blocks: [{key,label,from,to}], kinds: [{key,label}], trainers: [{key,label}] } }`
- `PUT /api/student-portal/time-prefs` `{ slots, kinds, trainer, note? }` → `{ ok, mine }` · 400 `invalid_slots` · `invalid_kinds` · `invalid_trainer` · `memo_too_long` · 409 `try_again`(동시에 두 번 저장)
- `DELETE /api/student-portal/time-prefs` → `{ ok, mine: null }`(지우기 · 기록은 남는다)
- 표가 없으면(§99 미실행) 503 `schema_missing`.

### 9.60.4 원장 · 트레이너 API (트레이너 세션)
- `GET /api/trainer-portal/time-prefs` → `{ scope: "all" | "mine_and_any", total, days, blocks, cells: [{ day, block, count, people: [{ studentKey, studentNo, displayName, kinds, trainer: {key,label}, note }] }] }`(35칸 · 인원 0 칸 포함)
- 원장 = 전부 · 트레이너 = 자기를 고른 사람 + 「누구든」만. 사무 계정 403 `not_staff`.

### 9.60.5 원장 알림 — 하루 한 번
- 새 희망 시간이 들어온 날 **21시(KST)** 에 원장 DM 한 통: `🗓️ 희망 시간 새로 n명 들어왔어 · 많이 몰린 칸: 화 저녁 4명 · …(위 5개)`. 즉시 알림 없음. 기록 = `ops_state 'time_prefs:digest'`.

### 9.60.6 DDL §99 (더하기만 · 2026-11-05 세션 실행 · 칸 9 · 행 0 · RLS on · 정책 0 · 색인 3)
- `student_time_prefs`(id · student_id → students · slots text[] 35칸 목록 안 · kinds text[] · trainer_id → staff · memo 100자 · active · created_at · superseded_at) · 살아 있는 건 수강생당 1건(부분 유일 색인).

### 9.60.7 반장 화면 요구(이 절 번호대로)
1. 수강생 앱: 「원하는 시간」 화면 — 요일 7 × 시간 덩어리 5 격자에서 여러 칸 탭 선택 + 수업 종류 칩 + 트레이너 고르기(누구든 기본) + 한 줄 메모 → 저장(`PUT`).
2. 저장한 값이 다시 열면 그대로 보이고(`GET mine`) · 「지우기」(`DELETE`).
3. 원장 · 트레이너 앱: 같은 격자에 칸마다 인원 수 히트맵(많을수록 진하게 · 골드 한 색 농도).
4. 칸을 누르면 그 시간 원하는 수강생 목록(#번호 · 이름 · 종류 · 원하는 트레이너 · 메모).
5. 원장 화면 진입점은 칸 열기 화면 옆(표 보고 바로 칸 열기).

## 9.61 레벨 테스트 신청 = 입금 먼저 + 7일 가능 시간표 (2026-11-09 · 총무 주문 · 오너 OK 11/9 「레벨테스트 신청할 때 1주일간 가능 상담 날과 시간대가 명확하게 나한테 왔음 좋겠어 포괄적으로 무료말고 입금해야 신청하는거로하자」) · **계약(이 절) → DDL §101(더하기만) → 서버(경비) · 화면(사이트 세션 · 이 절 번호대로)** · env 없음

### 9.61.1 바뀌는 것 · 안 바뀌는 것
- 지금: 사이트 신청(무료로 접수) → 원장 알림 → 일정 → 입금 → 진행. 신청서의 「저녁」 같은 말이 일정 잡기의 전부다.
- 바뀐 뒤: **신청 + 7일 가능 시간표 → 20,000원 입금 → 입금 확인되면 「신청 완료」 → 그때 원장 DM(시간표 포함) → 총무가 오너 일정과 맞춰 제안 → 확정 → 캘린더.**
- 그대로: 가격 20,000 · 진행 60~90분 · 계좌(사이트 설정 값 그대로) · 기존 상담 행 · 확정 방법(통장 대사 · 자동 paid 없음) · /go(§9.48 · §9.49) 길.

### 9.61.2 신청서 칸 (① · 화면 = 사이트 세션) — ⚠️ **§9.64 가 대체**(11/9 20시 개정: 연락처 하나 · 티어 + 딜 기준 · 날짜 · 시각 일정)
- 필수: 디코 아이디 · 게임 닉 · 플랫폼(steam · kakao) · 티어 또는 평균 딜(한 줄 40자) · 고치고 싶은 것(기존 `focus`) · **7일 가능 시간표** · 입금자명(기본 = 신청자 이름 · 바꿀 수 있음).
- 7일 가능 시간표 = **오늘(KST)부터 7일 × 시간 덩어리 5칸**(35칸)에서 탭으로 고른다. 덩어리는 §9.60.2 와 같다 — `morning` 09~12 · `afternoon` 12~17 · `evening` 17~20 · `night` 20~23 · `late` 23~02.
  - 칸 키 = `"YYYY-MM-DD:block"`(예 `"2026-11-12:evening"`) · KST 날짜 · **최소 2칸** · 최대 35칸.
  - 오늘 이미 지난 덩어리는 고를 수 없다(화면에서 흐리게 · 서버도 거른다).

### 9.61.3 상태 (`consults.intake_state` · §101)
| 값 | 뜻 | 화면 문구(사이트) |
|---|---|---|
| `awaiting_deposit` | 신청서 받음 · 입금 전 | 입금 대기 |
| `confirmed` | 입금 확인됨(= `paid_status` paid) | 신청 완료 |
| `expired` | 48시간 안에 입금 없음 — **2027-01 개편부터 새로 생기지 않는다(§9.64.9)**. 옛 줄은 그대로 둔다 | 기한 지남(다시 신청 가능) |
- 기존 행(§101 전)은 `intake_state` 비어 있음 = 옛 흐름. 새 흐름은 **사이트 신청(`source=site` · `registered_by` 비어 있음)** 에만 적용한다. 손으로 만든 행 · 후속 상담(§9.55 보완 · PR #666)은 해당 없음.
- 만료는 **지우지 않는다** — `intake_state='expired'` · `status='cancelled'` · `cancel_reason='입금 기한 지남'` · `intake_expired_at`.

### 9.61.4 흐름 (서버 = 경비)
1. `POST /api/apply`(기존 라우트) 가 새 칸을 받는다 — `availSlots: string[]`(9.61.2 키) · `tierNote` · `depositor`. 저장: `intake_state='awaiting_deposit'` · `deposit_due_at = 접수 + 48시간`.
   - 400 `invalid_avail`(2칸 미만 · 모양 틀림 · 7일 밖 · 지난 칸) · 나머지 오류는 지금 그대로.
   - 응답에 `{ ok, consultNo, depositDueAt }` — 화면이 입금 안내 화면에 기한을 보여 준다.
2. **제출 시 원장 DM 없음**(지금의 `🆕 새 신청` 은 새 흐름 행에서 끈다). 통장 알림 짝(`bank-match.cjs`)이 이 신청이면 지금처럼 `💰 입금 확인 후보` 한 줄(확정은 회계 대조 · 자동 paid 없음).
3. 회계 대조로 `paid_status='paid'` 가 되면(경비 · 총무가 payments 연결) → 1분 안에 `intake_state='confirmed'` · 원장 DM **한 번**:
   `✅ 레벨 테스트 신청 완료 · #번호 · 디코 … · 배그 … · 티어 … · 고칠 것 … · 가능 시간: 11/12(수) 저녁 · 11/13(목) 저녁 · 밤 · …(날짜별로 묶어 최대 7줄)` — 연락처 값 · 입금자 실명은 쓰지 않는다.
4. 24시간 지나도 입금 전이면 신청자에게 안내 한 번(§9.57 신청자 DM 길이 닿을 때만 · 스위치 `intake_dm:on` 따름 · 원장 DM 없음):
   `레벨 테스트 신청이 아직 입금 대기예요. 내일 ○시까지 입금되면 바로 일정 잡아 드려요. 막히면 편하게 물어보세요 💬`(문안 확정은 오너 · 총무)
5. 48시간 지나면 9.61.3 대로 만료. 만료 뒤 입금이 들어오면 통장 대사에서 사람이 판단(되살리기 = `intake_state` 를 `confirmed` 로 · 원장 DM 3번 그대로).
- 같은 알림 두 번 없음 — `consult_cards` 칸(§101)을 조건부로 잡고 보낸다(§9.55 와 같은 방식).

### 9.61.5 환불 · 결제 (문구 확정 = 오너 · 토스 심사 대상)
- 그대로: 예약 3시간 전까지 취소 전액 환불 · 그 뒤 취소와 불참은 환불 없음.
- **추가 확정(오너 11/9 21시 버튼 「넣기」)**: 신청서 · 입금 안내에 아래 문장을 **그대로** 쓴다(토스 심사 대상 — 사이트가 새로 짓지 않는다)
  > 신청 뒤 7일 안에 일정을 맞추지 못하면 20,000원을 전액 환불해요
- 입금 확인: 지금 = 통장 대사(총무 · 오너) · 통장 알림 연동(PR #535)이 켜지면 자동 후보 → 경비 확인. 카드 결제(토스페이먼츠)는 심사 뒤 같은 칸에(지금은 계좌이체만 · `PAYMENT_LIVE=false`).

### 9.61.6 같이 고칠 화면 · 문구 (규칙이 바뀌면 설명도 같은 PR)
| 곳 | 담당 | 바꿀 것 |
|---|---|---|
| 사이트 신청서 · 입금 안내 화면(`apply.html`) | 사이트 세션 | 9.61.2 칸 · 시간표 격자 · 제출 뒤 입금 안내에 금액 · 계좌 · 입금자명 규칙 · **기한(48시간)** · 상태 「입금 대기」 |
| 사이트 레벨 테스트 소개 칸 · FAQ 「처음인데 뭐부터」 · 신청 버튼 문구 | 사이트 세션 | 「신청 = 입금까지」 · 「가능 시간 7일치를 고르면 원장이 맞춰요」 |
| 수강생 앱 사용 설명서 | 반장 | 같은 설명 한 줄 |
| 숨고 첫 자동 답장 | 총무 | 같은 흐름 안내 |
| 알림 봇 문구(원장 DM) | 경비 | 9.61.4 의 3번 · 4번 |
- 가격 · 환불 · 계좌 문구는 **토스 심사 대상 — 오너 확인 먼저**(저장소 규칙).

### 9.61.7 DDL §101 (더하기만 · 2026-11-09 세션 실행 끝 · 칸 6+2 · 제약 4 · 색인 1 · 기존 행 값 그대로)
- `consults` 칸 추가: `avail_slots text[]` · `tier_note text`(40자) · `depositor_name text`(40자) · `intake_state text`(위 3값 또는 비어 있음) · `deposit_due_at timestamptz` · `intake_expired_at timestamptz`.
- `consult_cards` 칸 추가: `confirmed_dm_at timestamptz` · `deposit_reminded_at timestamptz`.
- 색인: `consults (intake_state, deposit_due_at) where intake_state='awaiting_deposit'`.
- `REQUIRED_SCHEMA`(optional)에 새 칸 등록 · 칸이 없으면 서버는 옛 흐름으로 동작(신청은 막지 않는다).

### 9.61.8 순서 · 검사
1. 이 절(계약) → 총무에 절 번호 보고 → 총무가 사이트 세션에 9.61.2 · 9.61.6 주문.
2. 경비: DDL §101 실행(스냅샷 → 실행 → 검증 → `notify pgrst`) → 서버 PR(9.61.4 · 시험 · 꺼진 채가 아니라 **새 칸이 들어온 신청부터** 적용).
3. 사이트 세션 PR 검수(경비) → 머지 · 배포 → 시험 신청 1건(시험 계정 · 입금 없이 48시간 만료 대신 `deposit_due_at` 을 당겨 확인 · 끝나면 지우지 말고 `cancelled` + memo 「시험」).
- 완료 기준: 새 신청자는 20,000원이 확인돼야 「신청 완료」가 되고, 원장에게 7일 가능 시간표가 담긴 DM 한 줄이 간다.

## 9.62 트레이너 등급 — 견습 0.60 · 정식 0.70 · 승격 조건 · 환수 (2026-11-09 · 총무 주문 · 오너 OK 11/9 「견습은 60프로만 받고 정식트레이너 수수료는 높아진다」 · 「민원은 1번까진 봐주자」 · 확정안에 「이대로 확정」) · **계약(이 절) → 오너 확인 → DDL §102(더하기만 · 먼저) → 코드 Draft → 검수 → 머지** · env 없음
> ⚠️ 정산 엔진(`admin-panel.js`)은 **결제 트랙 소관**이다(`CLAUDE.md` 트랙 정의). 9.62.6 의 계산식 코드는 결제 트랙 세션이 하거나, 휴면이면 관제탑 승인으로 경비가 대행한다. 이 절은 계약만 정한다 — 판수 · 결제 · 정산 숫자는 아직 아무것도 바뀌지 않았다.

### 9.62.1 등급
| 등급 | 키 | 지급률 | 배정 |
|---|---|---|---|
| 견습 | `apprentice` | **0.60** | 초급반 수강생만(안내 · 표시만 · 막는 코드는 오너 확인 뒤) |
| 정식 | `regular` | **0.70**(지금 `RATE_FLAT` 그대로) | 전부 |
- **이력으로 남긴다** — 등급이 바뀔 때마다 한 줄(`staff_grades` · §102). 바뀐 줄을 고치거나 지우지 않는다.
- 등급 줄이 **없는 트레이너 = 정식**. 현태(5) · 준구(2) · 원장(4)은 줄을 만들지 않는다 → 지금과 같은 0.70(손대지 않음).
- 첫 대상: GmI 민준님(트레이너 등록 뒤 `apprentice` 한 줄 · 시작일 = 첫 배정일 또는 오너가 정한 날).

### 9.62.2 지급률 적용 — 수업 날짜 기준 · 소급 없음
- 세션마다 **진행한 트레이너**(지금 규칙 · 9/28 오너 판정)의 **`played_at` 당일 등급**으로 요율을 고른다: 그날 견습이면 0.60 · 정식이면 0.70.
- 승격 전 판은 0.60 그대로(승격해도 되돌려 주지 않는다) · 승격 뒤 판부터 0.70.
- 9/1 일괄 요율(`RATE_FLAT_FROM`)보다 **등급이 먼저**다 — 단 등급 줄이 없으면 지금 식 그대로라 기존 정산 결과는 1원도 안 바뀐다(시험으로 고정: 9~11월 현태 · 준구 지급액 전후 같음).
- 재결제 +5%p(`REPEAT_BONUS`)는 9/1 이후 일괄 요율 구간에서 이미 쓰지 않는다 — 견습에도 붙이지 않는다.
- 잠금월(07~10월) · 정산 도장(`settled_period`) 찍힌 세션은 다시 계산하지 않는다(지금 규칙).

### 9.62.3 승격 조건 — 4개 다 충족 → 원장에게 「승격 가능」 알림 · 승격 버튼은 원장
| # | 조건 | 계산(서버) |
|---|---|---|
| ① | 인정 판수 **150판 이상** | 견습 시작일 이후 이 트레이너가 **진행한** `lesson_sessions.games`(양수 · 정정 음수는 뺀 순합)를 수강생별로 더하고, **수강생 1명당 33판까지만** 인정해 합한다 |
| ② | 견습 시작일부터 **3개월** | `견습 시작일 + 3개월 ≤ 오늘(KST)` |
| ③ | 재결제 수강생 **2명 이상** | 이 트레이너가 견습 기간에 진행한 수강생 중, 그 트레이너와의 **첫 수업 뒤에** 레슨 · 세트 결제(`payments` · 무효 제외 · 판수 > 0)를 **한 번 더** 한 사람 수(인원 기준 · 같은 사람 여러 번 = 1명) |
| ④ | 민원 **1건 이하** | 원장이 「민원으로 센다」고 기록한 줄(`trainer_complaints` · §102) 수. 2건째부터 승격 보류 |
- 알림: 하루 한 번(21시 KST 원장 요약 시각) 확인 → 처음 4개가 다 맞은 날 원장 DM **한 번** `🎓 ○○ 트레이너 승격 조건 다 채웠어 · 인정 150판 · 3개월 · 재결제 n명 · 민원 n건 — 앱에서 승격 버튼` (기록 `ops_state 'grade:ready:<staff>'`).
- 승격 = 원장이 버튼 → `staff_grades` 에 `regular` 한 줄(시작일 = 버튼 누른 날 · 기본) · 자동 승격 없음.

### 9.62.4 트레이너 앱 표시 (서버 값 · 화면 = 반장)
- `GET /api/trainer-portal/grade` → `{ grade: "apprentice"|"regular", rate, since, promotion: { credited, need: 150, startedOn, eligibleOn, monthsOk, repurchase, needRepurchase: 2, complaints, maxComplaints: 1, ready } | null }` — 정식이면 `promotion: null`.
- 원장은 `?staff=<불투명 키>` 로 아무 트레이너나 · 트레이너는 자기 것만(남의 것 403 `scope_denied`).
- 화면 문구 예: 「승격까지 34판 · 12/9부터 · 재결제 1명 더」(문구 확정은 반장 · ui-copy).

### 9.62.5 사고 · 환수 — 원장 판정 · 다음 정산에서 차감 · 자동 차감 금지
- 대상: **트레이너 잘못**(노쇼 · 지각 · 불성실 · 개인 거래)으로 생긴 사고.
- 금액: ① 그 판(들)의 지급분 환수 + ② 사과로 수강생에게 준 무료 판의 비용(판수 × 그 수강생 판당 단가 × 그 트레이너 요율)도 트레이너 부담.
- 기록: 원장이 버튼으로 한 줄(`payout_adjustments` · §102) — 트레이너 · 금액(음수) · 판수 · 사유(필수) · 관련 세션/예약 · 적용할 정산 달 · 판정자 · 판정 시각. **사유 · 판수 memo 없으면 저장 안 됨.**
- 적용: 그 달 트레이너 정산(`computeTrainer`)에서 그 줄 금액만큼 빼서 보여 준다 · 지급 확정은 지금처럼 원장.
- 환불(남은 판 × 단가)은 지금 규칙 그대로 — 환수와 별개.

### 9.62.6 DDL §102 (더하기만 · 오너 확인 뒤 실행 · 코드보다 먼저)
- `staff_grades`(id · staff_id → staff · grade `apprentice|regular` · effective_from date · decided_by → staff · memo · created_at) · 색인 (staff_id, effective_from) · 고치기 · 지우기 없음(이력).
- `trainer_complaints`(id · trainer_id → staff · student_id → students(선택) · occurred_on date · summary 200자 · counted boolean 기본 true · decided_by · created_at).
- `payout_adjustments`(id · trainer_id → staff · amount int **< 0** · games int · reason text **not null** · session_id / booking_id(선택) · apply_period text `YYYY-MM` · decided_by → staff · decided_at · created_at).
- 전부 RLS on · 정책 0(service_role 만) · `REQUIRED_SCHEMA` optional 등록(없으면 등급 없음 = 전원 정식으로 동작).

### 9.62.7 코드 (Draft · 첫 견습 수업이 잡히기 전까지 준비만)
1. 정산 엔진: 세션 요율 = `played_at` 당일 등급(줄 없으면 지금 식) · `computeTrainer` 에 환수 줄 차감. 시험: 등급 줄 0개면 기존 정산 결과가 전후 같다(현태 · 준구 9~11월 고정값).
2. 트레이너 포털: 9.62.4 라우트 · 원장 버튼 3개(승격 · 민원 기록 · 환수 기록) — 응답 가드(`scrubTrainer`) 통과하는 키 이름으로.
3. 원장 알림: 9.62.3 하루 한 번.
- 손대지 않음: 현태 · 준구 지급률 0.70 · 잠금월 · 기존 `lesson_sessions` · 학생 `payout_rate_set`(정산에 안 쓰는 옛 칸 · 11/8 실측 0.60 15명 — 등급과 무관).

## 9.63 공용 판수 지갑 — 트레이너별 판수 → 아카데미 하나의 판수 (2026-11-09 · 총무 주문 · 오너 OK 11/9 「수강생분들은 결제만 하면 알아서 원하는 인원들한테 딱딱딱 들을 수 있게끔 … 편의성」 → 「공용 판수 지갑」 선택) · **계약(이 절) → 오너 확인 → 1단계(표시 · 범위 · 돈 무관) → 2단계(정산 단가 · 오너 OK · 결제 트랙) ** · env 없음
> ⚠️ 2단계(9.63.5)는 정산 엔진(`admin-panel.js` · **결제 트랙 소관**)의 판당 단가 계산을 바꾼다 — 결제 트랙 세션 또는 관제탑 승인 대행 · 오너 「OK」 필수(B 구간).

### 9.63.1 실측 — 이미 지갑인 것 · 아직 트레이너별인 것 (11/9)
| 항목 | 지금 | 지갑 기준 |
|---|---|---|
| 남은 판 계산 | **수강생 단위 하나**(이월 + Σ등록 판수 − Σ진행 판수 · `admin-panel.js:591` · 수강생 앱 · 트레이너 앱 같은 식) | 이미 맞음 |
| 지급 | **진행한 트레이너**에게(9/28 오너 판정) | 이미 맞음 |
| 예약 | 수강생 앱 칸 목록에 **트레이너 필터 없음 — 전원**(`booking-api.cjs:288` · `isMyTrainer` 는 표시용 꼬리표) | 이미 맞음 |
| 트레이너 앱 「내 수강생」 | `students.trainer_id` = 나 ∪ 최근 90일 내가 진행(`trainer-portal.cjs:247`) | **바꿔야 함** — 11/8 치와와님(#14) · 청큐니님(#39) 「이관」이 사실상 이 칸 하나 때문이었다 |
| 판당 단가(지급 · 환불) | 수강생의 **레슨 · 세트 결제 전체 평균**(총액 ÷ 총 판수 · `computeStudent`) | **바꿔야 함** — 먼저 산 판부터(선입선출) 그 판의 단가 |
- 판당 단가가 결제마다 다른 수강생 = **27명**(결제 수강생 90명 중) · 등록이 두 트레이너 이상인 수강생 10명 · 두 트레이너 이상에게 수업받은 수강생 7명.

### 9.63.2 규칙
1. **충전** — 결제 1건 = 지갑 충전 1건(판수 · 금액 · 판당 단가). 통장 1줄 = payments 1행 원칙 그대로. 충전 기록의 실체는 지금의 `lesson_enrollments` 행(판수 · `paid_amount` · 결제 연결)이다 — 새 표를 만들지 않는다.
   - 등록 행의 `trainer_id` 는 「판매 · 첫 담당」 기록으로만 남는다(예약 · 차감 · 지급을 막거나 정하지 않는다).
2. **예약** — 아무 트레이너 칸이나. 단 견습 트레이너(§9.62)는 초급반 수강생만(안내 · 표시 · 막는 코드는 오너 확인 뒤 · §9.62.1 과 같다).
3. **차감 순서** — 먼저 산 판부터(결제일 → 등록 id 순 · 선입선출). 보너스 판(`bonus_games`)은 그 충전 안에서 마지막에 쓴다(단가 0으로 보지 않고 충전 금액 ÷ (판수)로 — 지금 평균식과 같은 처리).
4. **지급** — 진행한 트레이너 × 그 판이 속한 충전의 단가 × 수업 날짜 당일 그 트레이너 요율(§9.62 · 견습 0.60 / 정식 0.70).
5. **환불** — 남은 판 × 각 판이 속한 충전의 단가(남은 충전부터 거꾸로). 결제가 한 가격뿐인 수강생은 지금과 결과가 같다.
6. **「담당 트레이너」**(`students.trainer_id`) = **관리 담당**(상담 · 숙제 · 공지 · 복기 답). 예약 · 차감 · 지급과 무관.
7. **승격 계산(§9.62.3)** — 「재결제 수강생」 = 그 트레이너와 수업한 뒤 **다시 충전한** 수강생(인원) · 인정 판수 = 그 트레이너가 실제 진행한 판. §9.62.3 표의 ③을 이 문장으로 읽는다.
- 원장 직강(회차 · `courses`)은 범위 밖 — 지금처럼 따로.

### 9.63.3 옮기기 — 행을 옮기지 않는다
- 지갑 = 기존 `lesson_enrollments`(충전) − `lesson_sessions`(차감)을 **보기(view)** 로 계산한다. 기존 행은 그대로 · 판수 이관 작업 0.
- DDL §103(더하기만 · 오너 확인 뒤): 보기 `student_wallet_lots` — 수강생 × 충전(등록) 한 줄: 충전 판수 · 금액 · 단가 · 선입선출로 쓴 판 · 남은 판 · 순서. 표 · 칸 추가 없음.
- **스냅샷 비교(실행 조건)**: 수강생별 「보기의 남은 판 합」 = 「지금 식의 남은 판」(이월 판수는 맨 앞 충전 「이월」 한 줄로) — 전원 같을 때만 다음 단계. 다르면 수강생 #번호 목록을 보고하고 멈춘다.
- 잠금월(07~10월) 정산 · 정산 도장 찍힌 세션 · 기존 행 삭제 · 금액 변경 없음.

### 9.63.4 1단계 — 돈 무관(오너 확인 뒤 바로)
1. 트레이너 앱 「내 수강생」 → 두 묶음: **관리 담당**(`students.trainer_id`) · **내 수업**(내가 진행했거나 내 칸을 예약한 수강생 · 90일 창 대신 「예약 있음 또는 최근 진행」). 남은 판은 지갑 하나.
2. 수강생 앱: 「남은 판」 한 숫자(지금과 같은 값) · 예약 화면에 트레이너 고르기 + 전문 분야 한 줄(반장).
3. 이관 요청(「준구 판수 → 현태」) = **관리 담당만 바꾸기**로 끝(판수 · 등록 행 손대지 않음).
4. 사이트 · 사용 설명서 · FAQ: 「트레이너에게 신청」 → 「MRI 판수 충전 후 원하는 트레이너 예약」(사이트 리디자인 주문과 묶음) · 입금 알림 봇 문구(경비).

### 9.63.5 2단계 — 정산 단가를 선입선출로 (오너 「OK」 · 결제 트랙)
- `computeStudent` 의 판당 단가를 「결제 전체 평균」 → 「그 판이 속한 충전의 단가」로.
- **소급 없음** — 전환일 이후 `played_at` 세션부터. 잠금월 · 정산 도장 세션 다시 계산 안 함.
- 영향: 단가가 섞인 27명의 앞으로 지급액이 평균식과 달라진다(먼저 산 싼 판을 먼저 쓰면 그 판들은 평균보다 덜 · 뒤 판은 더). 합계는 같은 방향으로 맞춰진다(같은 판을 다 쓰면 총 지급 = 각 충전 금액 × 요율의 합 · 평균식과 같음).
- 환불식도 같은 날 같이 바꾼다(9.63.2-5).
- 시험: 단가가 하나인 수강생은 전환 전후 지급 · 환불이 1원도 같다 · 27명은 전후 표를 오너에게.

### 9.63.6 순서 · 완료 기준
계약(이 절) → 총무 보고 → 오너 확인 → DDL §103 보기 → 스냅샷 비교 → 1단계(반장 · 사이트 · 경비) → 검수 → 머지 → (오너 OK) 2단계.
- 완료: 수강생은 결제 한 번으로 현태 · 준구 · 견습 누구에게나 바로 예약하고, 트레이너는 수업한 만큼 정산받으며, 판수 이관 작업이 0이 된다.

## 9.64 레벨 테스트 신청란 v2 — 입금 먼저 · 날짜 · 시각 일정 (§9.61 개정 · 2026-11-09 · 총무 주문 · 오너 「레벨테스트 신청란 개선안 적용해서 지금 작업시작해」) · **서버(경비 · 이 PR) · DDL §104(더하기만 · 세션 실행 끝) · 화면 = 사이트 세션(이 절 번호대로)** · env 없음
> 왜: 11/9 신청자 DM 「딜량은 듀오 · 스쿼드 상관없이 가장 큰 거 적으면 되나요?」 — 오너 답 「일반 · 경쟁전 둘 다 하면 경쟁전 기준, 최고 티어 달성했을 때 찍힌 딜량」. 신청서가 이 답을 먼저 해 줘야 한다. §9.61 의 상태(입금 대기 · 신청 완료 · 기한 지남) · 48시간 · DDL §101 은 그대로 쓰고, **칸만 이 절로 바꾼다.**

### 9.64.1 신청 칸 (화면 = 사이트 세션 · 저장 칸 = 서버)
| 칸 | 보내는 키 | 규칙 | 저장(`consults`) |
|---|---|---|---|
| 연락처 | `discord` · `phone` | **둘 중 하나 이상**(디코 아이디 또는 휴대폰 · 칸 하나로 보여도 되고 둘로 나눠도 된다) | `discord_handle` · `phone` |
| 경쟁전 최고 티어 | `bestTier` | `브론즈 실버 골드 플래티넘 다이아 마스터 서바이버 없음` 중 하나 · 비워도 됨 · `크리스탈` 도 받는다(DB 제약이 8값이라 `best_tier` 는 비우고 `tier_note` 에 적는다) | `best_tier` |
| 평균 딜량 | `avgDamage` + `damageBasis` | 정수 0~3000 · 기준 `ranked`(경쟁전 · 최고 티어 찍은 시즌 평균) / `normal`(경쟁전 안 하면 일반 게임 평균) · 모르면 둘 다 비움 · **딜만 있고 기준 없으면 400** | `avg_damage` · `damage_basis` |
| 주로 하는 요일 · 시간대 | `playSlots` | 1칸 이상 · 키 `요일:덩어리`(§9.60.2 와 같음 · 예 `sat:evening`) | `play_slots` |
| 레벨 테스트 가능 일정 | `availWindows` | **[{ date: "YYYY-MM-DD", from: "HH:MM", to: "HH:MM" }] 2~14개** · 오늘(KST)부터 6일 뒤까지 · 60분 이상 · 오늘은 지금보다 뒤 시각만 · 자유 글(「저녁」) 안 됨 | `avail_windows` |
| 고치고 싶은 것 · 플랫폼 · 게임 닉 · 이름 · 동의 | 지금 그대로 | 지금 그대로 | 지금 그대로 |
- 칸 도움말(문구 확정 = 사이트 세션 · ui-copy): 딜 칸 「경쟁전을 하면 최고 티어 찍은 시즌의 평균 딜, 안 하면 일반 게임 평균 딜이에요. 모르면 비워도 괜찮아요」.
- `availWindows` 를 보내면 v2 로 본다. 안 보내면 지금 화면 그대로(옛 흐름 · 바뀌는 것 없음) — 사이트가 바꿔 올리는 날부터 v2.
- 오류(400 `error`): `contact_required` · `invalid_tier` · `invalid_damage` · `invalid_play_slots` · `invalid_avail` · 그 밖은 지금 그대로.
- 응답: `{ ok: true, depositDueAt }`(v2 · 입금 기한 ISO) — 화면이 입금 안내에 기한을 보여 준다.

### 9.64.2 입금 먼저 (오너 결정 11/9)
- 저장 = `intake_state='awaiting_deposit'` · `deposit_due_at = 접수 + 48시간`(§9.61.3). 입금 전에는 **원장 「새 신청」 DM 이 가지 않는다**(통장 후보 `💰` 줄만 지금처럼).
- 입금 확인(`paid_status='paid'` · 회계 대조로 payments 연결) → 1분 안에 `intake_state='confirmed'` + 원장 DM **한 장 한 번**:
  `✅ 레벨 테스트 신청 완료 · #번호 · 입금 확인됨 / 닉 … (플랫폼) · 디코 … / 티어 다이아 · 평균 딜 350(경쟁전) / 가능 일정 11/10(화) 20:00~22:00 · 11/12(목) 19:00~21:00 / 주로 하는 시간 월토 밤 / 고칠 것 … / 일정 정해지면 캘린더 등록은 다음 단계예요` — 연락처 값 · 실명 없음.
- 48시간 지나도 입금 전 → 취소하지 않고 원장에게 알린다(§9.64.9 · 종전에는 `expired` · `cancelled` 로 바꿨다).
- 환불 문구는 정본 그대로: **시작 3시간 전까지 취소하면 전액 환불 · 그 뒤와 노쇼는 환불 없음.**
- 일정 확정 뒤 구글 캘린더 등록 = 다음 단계(지금 상담 카드 §93 길에 붙인다 · 이 PR 범위 밖).

### 9.64.3 입금 확인 방법 — 제안(오너 OK 필요 · 번호대로 답)
1. **통장 입금 + 입금자명 맞추기(지금 길 · 바로 가능)**: 입금 안내에 「입금자명 = 신청한 이름」(다르면 입금 예정자명 칸) · 총무 · 경비가 통장 대사로 payments 연결 → 자동으로 「신청 완료」. 사람 확인 1단계.
2. **통장 알림 연동(PR #535 · bank-alerts)이 켜져 있으면 후보 자동**: 같은 금액 · 비슷한 입금자명이면 원장에게 `💰 입금 확인 후보` 한 줄(지금도 동작) → 경비가 payments 연결. 자동 paid 확정은 하지 않는다(지금 원칙).
3. **입금자명 = 이름 + 신청 번호 두 자리 — 확정(오너 11/9 21시 버튼 「번호 붙이기」)**. 예 `홍길동12`(신청 #112 → `12` · #7 → `07`).
   - 서버: v2 신청을 저장하면 `consults.depositor_name` 에 이 값을 넣고 응답에 `{ consultNo, depositorName }` 를 준다 → 신청 완료 화면이 「입금자명: 홍길동12」로 그대로 보여 준다(사이트 세션).
   - 통장 짝 찾기(`bank-match.cjs` · #535 후보 줄): 입금자명 끝 두 자리가 그 신청 번호이고 **앞 이름도 맞으면** 먼저 고른다. 번호만 맞고 이름이 다르면 고르지 않는다(두 자리는 겹칠 수 있다). 번호 없이 들어온 입금은 지금처럼 이름으로 · 사람이 확인.
- 확인 방식: **1번(통장 입금 + 입금자명 맞추기) 위에서 돈다.** 확정은 지금처럼 사람(통장 대사로 payments 연결) — 자동 paid 확정 없음. ※ 1번 방식 자체에 대한 오너 별도 답은 없음(총무 11/9 확인) — 지금 길을 그대로 쓰는 것이라 바뀌는 것 없음.
- 결제 수단 추가 · 토스 연동은 하지 않는다(제안 범위 밖 · 심사 뒤).

### 9.64.4 리플레이 안내 — 신청 완료 화면(사이트 세션)
- **다시보기는 파일 제출 또는 게임 안 잠금 중 하나면 된다**(2026-11-12 · 사이트 #698 · 총무). 잠금만 한 경우 수업 때 화면 공유로 같이 본다. 봇 문구(신청 안내 DM `site-intake.cjs` · 입금 확인 DM `intake-cards.cjs` · 상담 챗봇 안내)도 같은 뜻으로 맞춘다. 「둘 다 어려우면 그냥 와도 된다」는 오너 미결정이라 쓰지 않는다.
- 「최근 리플레이를 shlee9498@gmail.com 으로 보내 주세요. PC 리플레이 폴더에서 **수정한 날짜**로 정렬하면 최근 판을 찾기 쉬워요.」(문구 확정 = 사이트 세션 · ui-copy)

### 9.64.5 DDL §104 (더하기만 · 2026-11-09 세션 실행 끝 · 칸 5 · 제약 5 · 기존 40행 값 그대로)
- `consults`: `best_tier`(8값) · `avg_damage` int 0~3000 · `damage_basis` `ranked|normal` · `play_slots` text[] ≤35 · `avail_windows` jsonb 배열 ≤14. §101 의 `avail_slots` · `tier_note` 는 남기되 v2 는 쓰지 않는다.

### 9.64.6 검사 · 완료
- 서버 시험: `scripts/level-test-intake.test.cjs`(칸 검사 · 날짜 경계 · 원장 DM 문구 · 입금 확인 → 완료 · 48시간 → 기한 지남) · `scripts/site-intake.test.cjs`(입금 대기 행은 새 신청 · 재알림 없음).
- 사이트 화면이 v2 를 보내기 시작한 뒤: 시험 신청 1건(입금 없이 `deposit_due_at` 당겨 기한 지남 확인 · 지우지 말고 cancelled + memo 「시험」).
- 완료: 새 신청자는 20,000원이 확인돼야 「신청 완료」가 되고, 원장에게 날짜 · 시각 일정 2개 이상 · 티어/딜이 담긴 DM 한 장이 간다.

### 9.64.8 상담을 마친 건은 입금 기한으로 취소하지 않기 (2026-11-10 · 총무 주문 「진행」 · §9.64.2 보완)
- 지금까지: 「입금 대기」가 기한(48시간 · 또는 사람이 늘린 기한)을 넘기면 `status='cancelled'` 로 바뀌었다 — **상담을 이미 마친(`status='done'`) 건도** 바뀌었다(11/10 상담 #42 · #43 사례로 드러남 · 그 두 건은 기한을 상담일 + 3일로 늘려 막았다).
- 바뀐 뒤: `status='done'` 이거나 `done_at` 이 있는 건은 기한이 지나도 **취소하지 않는다** — `intake_state='awaiting_deposit'` 그대로 남는다(= 「입금 확인 필요」 · 통장 대사에서 사람이 확인). 새 DM 없음. 만료 patch 조건에도 `status≠done · done_at 비어 있음`을 걸어 한 번 더 막는다(`level-test-intake.cjs` · 시험 `scripts/level-test-intake.test.cjs`).

### 9.64.9 이틀이 지난 미입금 신청은 취소하지 않고 원장에게 알린다 (오너 결정 2026-12-30 · 항목 1159 · 2027-01 개편과 같이)
- `deposit_due_at` 이 지나도 신청 줄은 바꾸지 않는다(`awaiting_deposit` 그대로). 늦게 들어온 입금도 확인되면 「신청 완료」가 된다.
- 원장 DM 한 번: `이틀이 지났는데 입금 확인이 안 됐어. 통장을 확인해 줘` + 신청 번호 · 닉 · 입금자 이름 끝 번호(실명 없음). 같은 때 여럿이면 한 통에 20건까지 묶는다.
- 보냈다는 표시 = `consult_cards.deposit_reminded_at`(§101 때 만든 칸 · 쓰던 코드가 없었다). 못 보내면 비워 두고 1분 뒤 다시 보낸다.
  - 한 칸으로 「보내는 중」과 「보냄」을 가른다: 보내기 전에 잡은 시각을 50년 앞당긴 값(1976년쯤)을 적고, 보낸 뒤에 보낸 시각으로 바꾼다. **2000년보다 앞이면 보내는 중**이다. 새 칸은 없다.
  - 보내는 중인 채 5분이 지났으면(보내다 서버가 꺼짐 · 되돌리기 실패) 다시 보낸다. 보낸 바로 뒤에 꺼지면 드물게 두 번 갈 수 있다.
- 묻지 않는 것: 상담을 마침(§9.64.8) · 취소 · 노쇼 · 환불 · 이미 닫힌 옛 신청.
- 사이트 신청은 원하는 때만 적고 시간 칸을 잡지 않는다. `/go` 신청(칸을 잡는다)은 지금처럼 기한 뒤에 칸을 풀어 준다(`go-level-test.cjs`).

### 9.64.7 웹 신청 알림 「BPI 자동진단」 — 경쟁전 · 일반 나눠 보이기 (2026-11-09 · 오너 「이거 bpi 일겜인지 경쟁전인지 전적 제대로 나오게해줘」)
- 지금까지 한 줄(`T3 중위 (BPI 4) · 평균딜 219 · 54판 ⚠표본부족`)이라 그 판수가 일반인지 경쟁전인지 안 보였다(실제로는 일반 판수 · 판정은 판수 모자라면 일반 딜로 폴백).
- 바뀐 뒤 세 줄(`bpi-text.cjs` · 신청 알림 채널 embed 「🎯 BPI 자동진단(전적)」):
  ```
  판정 **T3 중위** (BPI 4 · 일반 딜 기준) ⚠표본부족
  경쟁전 스쿼드 · 평균딜 172 · 23판 · Gold 2 · 44시즌(현재 시즌)
  일반 스쿼드(1인칭) · 평균딜 219 · 54판 · 44시즌(현재 시즌)
  ```
  - 판이 없으면 그 줄은 `… · 기록 없음 · 시즌`. 일반이 스쿼드 기록이 없어 듀오 · 솔로로 넘어갔으면 그 모드 이름 그대로(`일반 듀오`).
  - 시즌 = 판정에 쓴 시즌(현재 → 없으면 지난 시즌 · 지금 규칙 그대로).
- 바로 아래 칸 「📝 신청자가 적은 최고 티어 · 딜」(v2: 티어 · 평균 딜 · 경쟁전/일반)을 붙여 원장이 한눈에 대조.
- **BPI 등급 계산식(`computeBPI` · `suggestBPI` · G드컵 공유)은 그대로** — 보이는 글만 바뀐다. 첫 연락 DM 분류(`intake-dm.cjs bpiKind`)는 새 형식도 읽게 맞췄다.
- 개인정보: 연락처 등은 지금처럼 신청 알림 채널에만. 원장 DM(§9.64.2)에는 연락처 값이 없다.

## 9.66 웹 신청 디스코드 아이디 필수 · 알림 카드 줄 · 중복 신청 (2026-11-10 · 총무 주문 · 오너 22:50 「디코닉이랑 연락처를 안적어두니까연락을할수가없어」) · **서버(경비 · 이 PR) · 화면 = 사이트 세션(9.66.2 대로)** · env 없음
> 원인: §9.64.1 이 연락처를 「디코 · 휴대폰 둘 중 하나」로 정해서 화면(#672)이 칸 하나로 받았고, 11/10 #44 · #45 가 휴대폰만으로 저장됐다. 수업 · 첫 연락 DM(§9.57)이 디코에서 열리므로 이 절이 §9.64.1 의 연락처 줄을 대체한다.

### 9.66.1 서버 규칙 (`/api/apply` · v2 = `availWindows` 를 보낸 신청)
- `discord` **필수** — 비어 있으면 저장하지 않고 400 `{ error: "discord_required", message }`.
- 모양 — 새 사용자명(영문 · 숫자 · `_` · `.` · 2~32자) · 옛 `이름#1234` · 앞 `@` 허용. 공백이 있거나 전화번호 모양이면 400 `{ error: "invalid_discord", message }`.
- `phone` 은 **선택**(있으면 저장 · 알림 카드에만).
- `message` = 사람 문구(화면이 자기 문구표에 코드가 없을 때 쓴다):
  - `discord_required` → 「디스코드 아이디를 적어 주세요. 수업과 첫 연락이 디스코드에서 열려요」
  - `invalid_discord` → 「디스코드 아이디를 다시 확인해 주세요. 디스코드 설정의 「사용자명」을 그대로 적으면 돼요」
- 옛 신청(v2 아님)은 지금도 `discord` · `phone` 둘 다 필수(그대로).
- `/go` 신청(§9.48 · `go-apply.cjs`)은 이 절 범위 밖(그대로).

### 9.66.2 화면 (사이트 세션 · `apply.html`)
1. 연락처 한 칸 → **두 칸**: 「디스코드 아이디」(필수 표시) · 「휴대폰」(선택).
2. 디코 칸 아래 한 줄: 「디스코드 앱 → 내 프로필 → 사용자명을 그대로 적어 주세요」(문구 확정 = 사이트 · ui-copy).
3. 오류 문구표(`ERRORS`)에 `discord_required` · `invalid_discord` 추가(위 `message` 를 그대로 써도 된다). **지금 화면은 문구표에 없는 코드를 코드 그대로 보여 준다** — 이 서버가 먼저 배포되면 휴대폰만 적은 사람은 `discord_required` 글자를 보게 되니, 사이트 PR 을 바로 붙인다.
4. 「디스코드가 아직 없어요」 길은 두지 않는다(경비 의견 · 총무 의견과 같음) — 수업이 디코에서 열리고, 없는 사람은 가입 안내 링크 한 줄이면 된다.

### 9.66.3 알림 카드 (#웹신청알림 embed)
- 「💬 디스코드 아이디」 줄을 「📞 연락처」 **위**에 둔다. 비어 있으면(옛 행 · 화면 우회) `⚠️ 디스코드 아이디 없음 · 전화로 연락`.

### 9.66.4 첫 연락 DM(§9.57) — 아이디가 없을 때
- 지금 동작 그대로: 아이디가 비면 `intake_dms` 를 만들지 않는다(`no_handle` · DM 없음 · 카드 메모 없음). 9.66.1 뒤로는 새 v2 신청에서 일어나지 않는다.

### 9.66.5 중복 신청
- 11/10 #44(22:04) · #45(22:07) — 같은 이름 · 닉 · 플랫폼 · 둘 다 입금 대기 → **#45(가능 시간이 더 넓음)를 정본**, #44 는 `status='cancelled'` · `cancel_reason='중복 신청 — #45로 합침'` · `intake_state` 비움 · `registered_by='merged'`(통장 짝 찾기 · 입금 기한 점검 · 신청 알림에서 빠짐) · 지우지 않음.
- **확정(오너 11/10 23시대 「중복 신청 합치기」 · 서버 반영 11/11)**: v2 신청이 들어올 때 30분 안에 **같은 게임 닉 + 플랫폼 + 디코 아이디**인 「입금 대기」 행이 있으면 새 행을 만들지 않고 그 행의 가능 일정 · 주로 하는 시간 · 티어 · 고칠 것을 새 값으로 고친다(신청 번호 · 입금자명 번호는 그대로 → 입금자명이 바뀌지 않음). 응답은 같은 `consultNo` · `depositorName`. 입금이 이미 확인된 행은 고치지 않고 새 행. 입금 기한은 처음 신청 기준 그대로 · 메모에 「재신청 합침 시각」 · 원장 알림 · 판수 변화 없음(신청 단계엔 판수가 없다).

## 9.67 신청할 때 e_muri 친구 추가까지 — 완료 화면 연락 길 (2026-11-10 · 총무 주문 · 오너 23시 「해당인원에게디코초대링크가 자동으로가도록 + e_muri 친추하시도록」 → 범위 정리 「신청접수할때나한테친추 주시는거까지 하면될듯」) · **서버(경비 · 이 PR) · 화면 = 사이트 세션(9.67.2 대로)** · env 없음 · 문자(SMS · 알림톡)는 범위 밖(총무 정리)

### 9.67.1 서버 응답 (`/api/apply` · 레벨 테스트 · 상담 · 저장 성공 때)
```json
{ "ok": true, "depositDueAt": "…", "consultNo": 46, "depositorName": "홍길동46",
  "contact": { "discordInvite": "https://mriacademy.gg/discord", "ownerDiscord": "e_muri" } }
```
- `contact` 는 v2 · 옛 신청 둘 다 싣는다(옛 화면은 무시). 값의 정본 = `level-test-intake.cjs CONTACT` 하나(초대 링크는 `discord.html` 이 현재 초대 코드로 넘긴다 — 초대 코드가 바뀌어도 이 값은 그대로).
- 선택 칸 `friendRequested`(true/false): 화면이 보내면 #웹신청알림 카드에 `🤝 e_muri 친구 추가 · 보냈어요(신청자 체크)` / `아직(신청자 체크 안 함)` 한 줄. 안 보내면 줄 없음. **경비 의견: 넣는다** — 원장이 친구 요청 목록에서 누구를 찾아야 하는지 바로 보인다. 저장 칸(DDL)은 만들지 않는다(카드 한 줄로 충분 · 신고값이라 확인은 원장 친구 목록).

### 9.67.2 완료 화면 (사이트 세션 · 문구 초안 · 「~요」체 · 가격 · 환불 문구는 지금 그대로)
| 순서 | 내용 | 초안 |
|---|---|---|
| ① | 디스코드 서버 들어오기 | 버튼 「MRI 디스코드 들어오기」 → `contact.discordInvite` |
| ② | 원장 친구 추가 | 「디스코드에서 **e_muri** 에게 친구 추가를 보내 주세요」 + 아이디 복사 버튼(`contact.ownerDiscord`) |
| ③ | 다음 단계 한 줄 | 「친구 추가가 되면 원장이 DM으로 일정을 잡아 드려요 💬」 |
| ④ | 입금 안내 | 지금 문구 그대로(금액 · 입금자명 `depositorName` · 기한 · 7일 환불 문장 §9.61.5) |
- 폼(선택): 「e_muri에게 친구 추가 보냈어요」 체크 칸 → `friendRequested`. 완료 화면 ② 아래에 두어도 되고(완료 뒤 체크 → 이 경우는 카드에 안 실린다), 폼 마지막에 두어도 된다 — **폼 마지막 권장**(카드에 실리려면 제출 전에 있어야 한다).
- 첫 연락 DM(§9.57) 문구 변경은 이번 범위 밖(총무 정리).

### 9.67.3 상담 #45 메모 (11/10)
- 디코 아이디가 비어 있는 채로 11/11 22:00 레벨 테스트 확정 · 연락은 오너 문자. 친구 추가가 오면 `discord_handle` 을 채운다(경비 · 총무).

## 9.65 예약 구조 개편 「못 하는 시간만 막기」 + 예약 알림 DM (**확정** · 2026-11-10 초안 → 같은 날 23시대 오너 버튼 답 7개 · 9.65.9) · **계약(이 절) → DDL §105(더하기만) → 서버(경비) → 화면(반장 · 이 절 번호대로) → 트레이너 안내(총무 · 오너 「보내」) → 새 방식 켜기(9.65.11)** · env 없음 · **DM 실제 발송은 오너가 문안(9.65.7)을 본 뒤에 켠다**
> 오너 원문: 「트레이너나 이무리나 해당 시간에 강의 못함 버튼을 오히려 만들고 나머지 모든 시간대에 … 선착순으로 먼저 신청하게 된 그 인원의 시간으로 딱 나머지 인원들을 받는」 · 「예약신청하거나 … 바로바로 디엠으로 가도록 … 일일히 확인하지않아도되도록」
> 판수 · 회차 · 결제 · 정산 계산식은 **그대로**다. 바뀌는 건 「칸이 생기는 방식」과 「확정 · 알림」뿐이다.

### 9.65.1 지금 → 바뀐 뒤
| | 지금(§23 · §59) | 바뀐 뒤 |
|---|---|---|
| 칸이 생기는 방식 | 원장 · 트레이너가 되는 시간마다 칸을 연다(`trainer_slots`) | **운영 시간 전부 열림** · 원장 · 트레이너는 「못 하는 시간」만 등록(하루짜리 · 매주 반복) |
| 자동으로 막히는 시간 | 겹침 제약(같은 트레이너 칸끼리) | 못 하는 시간 + **확정 · 예정 상담 / 레벨 테스트**(`consults.scheduled_at` · handler) + **이미 잡힌 수업**(`slot_bookings` booked) + 쉬는 간격 |
| 시작 시각 | 칸 시각 | **정시면 아무 때나**(예 13:00 · 14:00) |
| 그룹 · 직강 | 원장이 칸을 열면 사람이 들어온다 | **첫 신청자가 시작 시각을 정함** → 그 시간이 「모집 중」 · 다음 사람은 합류만 |
| 확정 | 예약 = 확정 | **가예약** → 트레이너 · 원장 「확인」이면 확정 · **12시간 반응 없으면 자동 확정** |
| 알림 | 일부(원장 DM 몇 종) | 신청 · 확정 · 변경 · 취소 · 옮기기 제안마다 **수강생 · 담당 트레이너(진행 트레이너) · 원장** DM |

### 9.65.2 신청 가능 시간 계산 (서버 · 트레이너 1명 · 하루)
```
가능 = 운영 시간(9.65.9-①)
     − 못 하는 시간(하루짜리 + 매주 반복 · 9.65.4)
     − 확정 · 예정 상담 / 레벨 테스트(handler = 그 트레이너 · status pending/confirmed/scheduled · 길이 = duration_min 또는 90분)
     − 이미 잡힌 수업(그 트레이너 칸의 booked 예약 · 가예약 포함)
     − 앞뒤 쉬는 간격(9.65.9-②)
     − 지금부터 마감 전(9.65.9-③ · 지금 BOOK_LEAD_MIN 180분)
시작 후보 = 가능 구간 안에서 정시(:00)이고, 수업 길이(종류별 기본 · 9.65.3)가 통째로 들어가는 시각
```
- 「모집 중」 그룹 · 직강 칸은 시작 후보와 별개로 **합류 후보**로 보인다(정원 남은 것만 · 반 제한 그대로 §59).
- 응답 = 날짜 × 트레이너 × `{ startAt, kind, durationMin, joinable: slotKey|null, left: 정원 남음 }` (불투명 키 · 지금 칸 목록과 같은 응답 가드).

### 9.65.3 수업 종류별 동작
| 종류 | 길이(기본) | 첫 신청 | 다음 신청 | 판수 · 회차 |
|---|---|---|---|---|
| 개인 1:1 | 지금 고르는 길이(§9.41 길이 칩) | 그 시각 칸 1개 생성 · 가예약 | — (정원 1) | 지금 그대로(선차감 · 기록 시 맞춤) |
| 그룹 관전 · 참여 | 지금 그대로 | 그 시각 칸 생성 = **모집 중** · 가예약 | 합류(정원까지) | 지금 그대로 |
| 원장 직강(course) | 180분 | 그 시각 칸 생성 = **모집 중** · 가예약 | 합류(정원 3 · 반 제한 §59) | 지금 그대로(회차 · 출석 시 차감) |
- 칸은 지금 `trainer_slots` 행 그대로 만든다(`origin='requested'` 표시만 더함 · 9.65.6) — 판수 · 회차 · 출석 · 정산 코드가 지금 칸을 그대로 읽는다.
- **수업 전날 1명뿐인 그룹 · 직강(9.65.1-e)**: 전날 21시(KST)에 그 칸의 신청자에게 「옮기기 제안」 DM — 같은 주에 같은 종류 · 같은 트레이너로 2명 이상 모인 다른 시간 최대 3개 + 「그대로 진행」(문안 9.65.7). 자동으로 옮기지 않는다(수강생이 고른다). 그대로 진행 여부(1명 진행 허용)는 9.65.9-⑤.

### 9.65.4 「못 하는 시간」 (원장 · 트레이너 앱 · 반장)
- 하루짜리: 날짜 + 시작 · 끝(정시 또는 30분 단위) + 메모(선택).
- 매주 반복: 요일 + 시작 · 끝 + 시작일(· 끝일 선택).
- 이미 잡힌 수업과 겹치는 「못 하는 시간」은 저장은 되지만 **그 수업을 자동 취소하지 않는다** — 화면에 「겹치는 수업 n개 · 옮기기 제안 보내기」 버튼(보내면 9.65.7 「옮기기 제안」).
- 원장은 모든 트레이너 것을 볼 수 있고 · 트레이너는 자기 것만 쓴다.

### 9.65.5 가예약 → 확정
- 신청 = `slot_bookings` 행(status `booked` 그대로) + **확정 상태 칸**(`confirm_state`: `pending` → `confirmed` | `auto` · 9.65.6). 판수 선차감 · 회차 확인은 지금과 같은 시점(신청 때).
- 진행 트레이너(직강 = 원장) 앱의 「확인」 → `confirmed`. 12시간 반응 없으면 1분 점검이 `auto` 로(확정과 같음).
- 트레이너가 「못 해요」 → 지금 트레이너 취소와 같은 길(판수 되돌림 · 늦은 사유 규칙 §9.59 그대로) + 옮기기 제안 DM.
- **수업이 12시간 안으로 다가온 가예약**(9.65.9-④ 되묻기): 초안 = 신청 즉시 진행 트레이너에게 DM + 「확인」 버튼 · 시작 3시간 전까지 반응 없으면 자동 확정(마감 = 신청 마감과 같은 3시간이라 그 뒤 신청은 원래 없음).

### 9.65.6 DDL §105 (더하기만 · 기존 표 · 칸 · 제약 그대로 · 오너 확인 뒤 실행)
- 새 표 `staff_unavailability`(id · staff_id → staff · kind `once|weekly` · on_date date(once) · weekday 0~6(weekly) · start_min · end_min(0~1440 · 30분 단위) · valid_from · valid_to · memo 100자 · created_by · created_at · cancelled_at) · RLS on · 정책 0.
- `trainer_slots` 칸 추가: `origin text`(`opened` 지금 방식 · `requested` 첫 신청이 만든 칸 · 비어 있으면 opened) · `requested_by_booking bigint`(첫 예약).
- `slot_bookings` 칸 추가: `confirm_state text`(`pending|confirmed|auto` · 비어 있으면 = 지금 방식 확정) · `confirmed_at` · `confirmed_by`.
- 새 표 `booking_notices`(id · booking_id · event `requested|confirmed|auto_confirmed|changed|cancelled|move_offer` · recipient_kind `student|trainer|owner` · recipient_id · sent_at · failed_at · unique(booking_id, event, recipient_kind, recipient_id)) — **같은 일로 같은 사람에게 DM 두 번 없음**.
- 운영 시간 · 쉬는 간격 · 마감은 표가 아니라 `ops_state 'booking:rules'` = `{ "hours": "24h", "gapMin": 0, "leadMin": 180, "autoConfirmHours": 12 }`(9.65.9 답 · 서버 기본값도 같은 값).
- **넘어가는 길**: 지금 열린 칸(`origin` 비어 있음 = opened)은 그대로 살아 있고 지금처럼 예약된다. 새 방식 화면이 켜진 뒤 새로 생기는 칸만 `requested`. 열린 칸을 지우거나 닫는 일괄 작업 없음 — 원장이 원하면 앱에서 하나씩 닫는다.

### 9.65.7 DM 문안 초안 (「~요」체 · 탓하지 않기 · 시각은 콜론 없이 「13시」 · 돈 · 취소 문구는 느낌표 · 이모지 없음 · **오너가 본 뒤에만 발송 켬** · 스위치 `ops_state 'booking_dm:on'`)
| 일 | 받는 사람 | 문안 |
|---|---|---|
| 신청(가예약) | 수강생 | 「11월 12일(목) 13시 원장 직강 신청을 받았어요. 트레이너가 확인하면 확정 알림을 다시 보내 드려요」 |
| 신청(가예약) | 진행 트레이너 | 「#110 수강생이 11월 12일(목) 13시 직강을 신청했어요. 앱에서 확인을 눌러 주세요. 12시간 안에 확인이 없으면 자동으로 확정돼요」 |
| 신청(가예약) | 원장(진행자가 원장이 아닐 때 · 요약) | 「현태 트레이너 11월 12일(목) 13시 레슨 신청이 들어왔어요 · #번호」 |
| 확정 · 자동 확정 | 수강생 | 「11월 12일(목) 13시 수업이 확정됐어요 📅 시작 3시간 전까지는 앱에서 바꿀 수 있어요」 |
| 확정 · 자동 확정 | 트레이너 · 원장 | 「11월 12일(목) 13시 #110 수업이 확정됐어요(자동 확정이면 「12시간 지나 자동 확정됐어요」)」 |
| 모집 중 합류 | 첫 신청자 | 「11월 12일(목) 13시 직강에 한 분이 더 들어왔어요. 지금 2명이에요」 |
| 변경 | 수강생 · 트레이너 · 원장 | 「11월 12일(목) 13시 수업이 11월 13일(금) 15시로 바뀌었어요」 |
| 취소 | 수강생 · 트레이너 · 원장 | 「11월 12일(목) 13시 수업이 취소됐어요. 판수 n판이 돌아왔어요」(늦은 취소면 지금 규칙 문구 §9.59 그대로) |
| 옮기기 제안(전날 1명) | 수강생 | 「내일 13시 직강은 아직 혼자예요. 같은 주에 사람이 모인 시간이 있어요: 목 15시(2명) · 금 20시(3명). 앱에서 옮기거나 그대로 들을 수 있어요」 |
| 옮기기 제안(트레이너 못 함) | 수강생 | 「11월 12일(목) 13시 수업을 트레이너가 진행하기 어려워졌어요. 가까운 시간을 골라 주세요: … 막히면 담당 트레이너에게 편하게 물어보세요 💬」 |
- 수강생 DM 은 디코 연결(`students.discord_id`)이 있을 때만 · 없으면 앱 알림만. 실패해도 다시 보내지 않는다(실패 기록만).

### 9.65.8 화면 (반장 · 이 절 번호대로)
1. 수강생 앱 예약: 날짜 → 트레이너 → 시작 시각(정시 버튼) · 「모집 중」 칸은 위에 「합류하기 · n명」으로 · 신청 뒤 「확인 기다리는 중」 표시.
2. 트레이너 · 원장 앱: 「못 하는 시간」(하루짜리 · 매주) 등록 · 목록 · 해제 / 「확인 기다리는 신청」 목록 + 확인 · 못 해요 버튼.
3. 원장 화면: 트레이너별 한 주 보기(막힌 시간 · 모집 중 · 확정).

### 9.65.9 오너 답 (11/10 23시대 버튼 · 확정)
| # | 물음 | 답 | 반영 |
|---|---|---|---|
| 1 | 운영 시간 범위 | **24시간**(「24시간 언제나 안되나?」 · 초안 10~02시에서 바뀜) | 9.65.2 의 「운영 시간」 = 하루 전체. 대신 **매주 반복 「못 하는 시간」(자는 시간 등)을 트레이너 · 원장마다 한 번 적어 두면 매주 자동으로 막힌다**(9.65.4 매주 반복 · 총무 판단 채택). 새 방식을 켜기 전에 각자 한 줄 이상 등록을 안내한다(9.65.11). 아무것도 안 적은 사람은 새벽 신청이 들어올 수 있음 — 가예약이라 확인 전엔 확정이 아니고(9.65.5), 3시간 전 자동 확정 규칙은 그대로 |
| 2 | 수업 사이 쉬는 간격 | **없음**(초안 30분에서 바뀜) | `booking:rules.gapMin = 0` · 앞 수업 끝 시각 = 다음 수업 시작 가능 |
| 3 | 가장 늦은 신청 | 시작 3시간 전 | 지금 `BOOK_LEAD_MIN` 180 그대로 |
| 4 | 12시간 안으로 다가온 가예약 | 즉시 트레이너 DM · 시작 3시간 전까지 반응 없으면 자동 확정 | 9.65.5 그대로 |
| 5 | 전날까지 1명뿐인 그룹 · 직강 | 그대로 진행 + 옮기기 제안 DM | 9.65.3 그대로 |
| 6 | 원장 · 트레이너 둘 다 빔 | 수강생이 고름 | 9.65.8-1 그대로 |
| 7 | 지금 열린 옛 칸 | **섞어서** — 예약이 잡힌 칸은 그대로, **예약 없는 빈 칸은 새 방식이 켜지는 순간 닫는다**(status `closed` · 지우지 않음) | 9.65.11 · 트레이너가 바뀐 걸 모르므로 **안내가 먼저**(「잠금이 새 창구보다 먼저 켜지면 기록이 말로 쌓인다」와 같은 이유) |

### 9.65.10 순서
초안(이 절) → 총무 → 오너 되묻기 답 → 절 확정 → DDL §105 → 서버(가능 시간 · 가예약 · 자동 확정 · DM 기록 · 스위치 꺼진 채) → 반장 화면 → 검수 → 오너 문안 확인 → DM 켬.

### 9.65.11 새 방식 켜는 시각 · 순서 (확정 · 11/11)
1. 서버(가능 시간 · 가예약 · 자동 확정 · 못 하는 시간 · DM 기록 · **스위치 꺼진 채**) → 반장 화면(수강생 · 트레이너 · 원장) 머지 · 배포.
2. **트레이너 안내**(총무 작성 · 영상 링크 + 바뀐 점 · 「매주 반복 못 하는 시간을 먼저 적어 주세요」) → 오너 「보내」 → 발송. **켜는 시각 최소 24시간 전.**
3. 트레이너 · 원장이 매주 반복 「못 하는 시간」을 등록할 시간(안내 뒤 24시간).
4. **켜는 시각 = 2026-11-15(토) 12:00 KST**(1~3이 그 전에 끝났을 때 · 목 18:30 ~ 금 18:30 행사 시간 피함 · 주말 낮이라 문제 생기면 원장이 바로 볼 수 있음). 1~3이 늦으면 같은 요일 · 시각으로 한 주씩 미룬다.
5. 켜는 순간(한 번에): `ops_state 'booking:mode' = { "v": 2, "at": "…" }` · 예약 없는 옛 열린 칸 `closed` · 예약 DM 스위치(`booking_dm:on`)는 **오너가 9.65.7 문안을 본 뒤 따로** 켠다.

## 9.69 트레이너 운영 채널 GmI → MRI ACADEMY 서버 이전 (2026-11-12 · 총무 주문 · 오너 「mri서버로옮겨트레이너채널」 · 「클랜관련된 거로 재정립하고 나머지는 mriacacdemy로」) · **서버(경비 · 이 PR) · env 1개는 오너 손** · DDL 없음

### 9.69.1 새 채널 (MRI ACADEMY 서버 `1150568122621902900` · 카테고리 「🧑‍🏫 트레이너 운영」 `1570174049903050943`)
| 채널 | 새 ID | 옛 GmI ID | 봇 의존 |
|---|---|---|---|
| 트레이너-공지사항 | `1570174055510843416` | `1556334026006990848` | 없음(사람만) |
| 트레이너-상담보고 | `1570174060954914816` | `1490579925407895683` | 없음(사람만) |
| 상담일정-공유 | `1570174065690550273` | `1499664308454555738` | §9.53 상담 일정 카드 — 상수(`consult-cards.cjs` · `trainer-bot.cjs`) 이 PR 에서 교체 |
| 트레이너-채팅 | `1570174071218634856` | `1493183343381057679` | 없음(사람만) |
| 수업등록 | `1570174076797067295` | `1527980778410217613` | /수업등록 · /판수정정 · /수강생등록 · /결제신청 채널 잠금 = env `LESSON_CHANNEL_ID`(오너 손) |
| 기록x | `1570174081763123402` | `1528654478557839410` | 없음(사람만) |

### 9.69.2 명령 등록
- 수업 계열 4종(/수업등록 · /판수정정 · /수강생등록 · /결제신청(BOT_PAYREQ=1 일 때))을 **메인 길드(`GUILD_ID` = MRI ACADEMY)에도** 등록한다.
- GmI(`LESSON_GUILD_ID`) 목록은 그대로다 — 킬내기 7종 · /등록계는 GmI 에 남는다(클랜 소관). **`LESSON_GUILD_ID` 는 바꾸지 않는다** — 킬내기 GmI 멤버 판정 · 역할 집계도 이 값을 쓴다.
- 채널 잠금은 `LESSON_CHANNEL_ID` 하나라 두 서버 중 한 채널만 열린다. 오너가 값을 MRI `#수업등록`으로 바꾸는 순간 GmI 옛 채널에서는 「#수업등록 채널에서만」 안내가 뜬다.

### 9.69.3 순서
1. 이 PR 머지 · 배포 → 상담 카드가 새 채널에 올라간다(부팅 로그 `[consult-card] 상담 카드 채널 · #…상담일정-공유 (MRI ACADEMY…) · 권한 OK`).
2. 오너가 Railway mri-academy `LESSON_CHANNEL_ID` → `1570174076797067295`.
3. 시험 1건씩(상담 카드 · /결제신청) → 총무가 GmI 옛 채널을 읽기 전용으로 잠근다(삭제 없음).
4. 대회 시간(목 18:30 ~ 금 18:30) 머지 · env 변경 금지.

### 9.69.4 GmI = 킬내기 · 클랜 전용 (2026-11-12 · 총무 「GmI 쪽 버튼만 떼」)
- GmI(`LESSON_GUILD_ID` · 이름은 그대로)에 등록하는 명령은 **/등록계 + 킬내기 7종**뿐이다(킬내기 코인 봇이 붙이는 명령은 그대로). /등록계는 클랜 등록계(PWS 출전 자격)라 GmI 에 남는다.
- 수업 · 결제 · 연결 · 수강생 · 트레이너 명령(/수업등록 · /판수정정 · /수강생등록 · /결제신청 · /연결승인 · /연결해제 · /연결현황 · /닉네임등록 · /연결후보 · /수업잡기 · /수업변경 · /수업취소 · /입금받음)은 MRI ACADEMY(`GUILD_ID`)에만 있다.

## 9.70 수업 종류 3개 추가 · 그룹 시간당 차감 (참여형 · 관전형) (2026-11-12 · 총무 주문 · **오너 OK 11/12 07:4x 「a 올려 수정해」**) · **계약(이 절) + 서버 차감 계산(경비 · 이 PR)** → 앱(반장) · 사이트(가격 · 이용 안내) 주문서는 총무 · env 없음 · DDL 없음

근거 — 오너가 현태 트레이너에게 보낸 DM(11/12 07:32)을 정식 규칙으로 올린다:
> 「개인레슨을 2명 정도 동시에 잡고 진행하고 1:1 교전피드백 교안 만들어서 진행해보시죠 / 2:2 소규모 교전연습도 개인레슨이라치고 값 똑같이 받구요 / UGC에서 하는 특훈들을 개인레슨화시키고 / 그룹수업은 말씀하신 거처럼 1시간 3회 2시간 연강수업일 때 2회 차감으로 총 5회 차감하면 될 거 같네요 2시간마다 초기화로」

### 9.70.1 새 수업 종류 — 셋 다 「개인 레슨」 차감표 그대로
| 종류 | 모양 | 차감(수강생마다) |
|---|---|---|
| 개인 레슨 동시 2인 | 트레이너 1명 · 수강생 2명 · 같은 시간 · 1:1 교전 피드백 교안 | 개인 레슨표 — 1시간 5판 · 1시간 30분 8판 · 2시간 10판(· 2시간 30분 13판 · 3시간 15판) |
| 2:2 소규모 교전 연습 | 수강생끼리 2:2 · 트레이너 진행 | 개인 레슨표(참여 수강생 각자) |
| UGC 특훈 | UGC 맵 특훈을 개인 레슨으로 | 개인 레슨표 |
- 판수 계산은 `lesson-lengths.cjs` `PERSONAL_LENGTHS`(= §47 `book_slot` 사본) 그대로라 **서버 차감 코드는 바뀌지 않는다.** 종류 이름 · 동시 2인 칸(정원 2) · 2:2 칸을 앱에서 여는 일은 반장 주문서(다음 단계)에서 정한다 — 칸 종류 이름을 DB 에 남길 칸이 필요하면 그때 더하기만 DDL 로.

### 9.70.2 그룹 시간당 차감 — 참여형 · 관전형 (서버 · **확정** 11/12 오너 「관전형도 마찬가지로」)
- **2시간 묶음마다 새로 센다.** 묶음 안 첫 1시간 **3판** · 연강 2시간째 **+2판**(2시간 = 5판).
  1시간 3 · 2시간 5 · 3시간 5 + 3 = 8 · 4시간 10. 칸 길이(`trainer_slots.duration_min`)로 정한다(`groupGamesForMinutes`).
- `POST /bookings/:id/complete` — 대상 칸이 **그룹(참여형 · 관전형) + 기준 시각 이후에 연 칸**이고 수강생이 **기준 이후 결제분으로 듣는 중**(9.70.3)이면 판수를 서버가 칸 길이로 정한다. 트레이너가 보낸 `games` 는 받기는 받되 쓰지 않는다(다르면 서버 로그만). 응답 `games` = 실제 빠진 판수(참여자 각자).
- 그 밖(기준 이전에 연 칸 · 기준 이전 결제분으로 듣는 수강생 · 「수업 기록하기」(예약 없는 기록))은 **종전 그대로** — 진행한 판 = 판수(1판 = 1판 · 트레이너 입력).

### 9.70.3 적용 시작 — 칸은 연 날짜로 · 판수는 결제분별로 (**확정** 11/12 오너 「추천대로 해」)
- 칸: **2026-11-13 00:00 KST 이후에 연 그룹 칸부터**(`GROUP_HOURLY_FROM` · 칸 `created_at`). 이미 열려 있거나 잡힌 칸은 옛 규칙으로 끝난다.
- **기존 잔여 판수에는 새 그룹 차감을 적용하지 않는다.** 새 규칙은 **기준 시각 이후 결제분**(그 트레이너 레슨 등록 `lesson_enrollments.created_at ≥ GROUP_HOURLY_FROM`)으로 듣는 그룹 수업부터다. 그 전 판수로 듣는 그룹(참여형 · 관전형)은 옛 규칙(진행한 판 = 판수).
- 결제분 가르는 법 — **「규칙 판」 칸을 새로 만들지 않는다**(DDL 없음 · 더 단순한 쪽). 판수는 먼저 산 것부터 쓴다고 보고, 「완료」 순간 그 트레이너 잔여에서 기준 이후 결제분을 빼서
  - 남으면(옛 판수가 아직 있다) → **옛 규칙**
  - 0 이하이고 기준 이후 결제분이 있으면(옛 판수를 다 썼다) → **시간당 규칙**
  - 기준 이후 결제분이 없거나 잔여를 못 읽으면 → **옛 규칙**
  (`usesNewGroupRule` · 수강생마다 따로 정한다 — 같은 그룹 칸에서 사람마다 규칙이 다를 수 있다.) 옛 판수가 1판이라도 남은 날의 그룹 수업은 통째로 옛 규칙이다.
- 「규칙 판」 칸(등록마다 `rule_version`)이 필요해지는 경우 — 환불 · 이관으로 등록 순서가 섞여 「먼저 산 것부터」가 맞지 않게 될 때. 그때 더하기만 DDL 로 붙이고 이 판정만 바꾼다.
- 기존 차감 기록은 소급하지 않는다. 잠긴 달은 손대지 않는다.

### 9.70.4 정산
- 트레이너 지급은 지금처럼 **차감된 판수 × 0.70.** 동시 2인 · 2:2 는 참여 수강생 각자의 판수가 모두 지급 판수에 들어간다(정산 엔진 변경 없음 — 수강생마다 기록 1줄).

### 9.70.5 확정 · 남은 확인
- ~~관전형 그룹~~ → **확정**(11/12 07:5x): 참여형과 같은 시간당 규칙.
- ~~기존 잔여 판수~~ → **확정**(11/12 07:5x): 새 그룹 차감을 적용하지 않음 · 기준 이후 결제분부터(9.70.3).
- **남은 확인 1건 — 30분 단위 그룹 칸**: 「시작한 시간을 한 시간으로」(30분 3판 · 1시간 30분 5판 · 2시간 30분 8판)로 돌고 있다. 다르게 하려면 `groupGamesForMinutes` 한 곳만 고치거나 앱이 그룹 칸을 1시간 단위로만 열게 한다.

## 9.71 레슨 음성방 감지로 수업 시간 · 노쇼 자동 처리 (2026-11-12 · 총무 주문 · 오너 「추천대로 진행해 … 어플과 쉽게 연동돼야」) · **계약(이 절) → 계약 검수 → 서버(경비) · 앱(반장) · 약관 · 안내(사이트)** · 음성 녹음 없음 · env 없음

오너 결정(11/12 08:0x): 예약 없이 들어온 사람은 **무료 구경 허용** · 개인 레슨 구경은 수강생이 예약 때 **「구경 허용」을 켤 때만** · 수업 음성방은 **MRI 정해진 레슨 음성방만**.

### 9.71.1 기록하는 것
- 봇이 MRI ACADEMY 서버의 **레슨 음성방**(목록 = ops_state `voice_lessons:channels` · 원장이 고른 음성방 id 들 · env 아님)에서 **들어옴 · 나감 · 옮김 시각만** 남긴다. 음성 내용 · 화면 · 녹음은 없다.
- 표(더하기만 DDL · 구현 PR 에서 번호): `voice_presence(id, channel_id, discord_id, joined_at, left_at)` — 같은 사람이 같은 방에 다시 들어오면 새 줄. 90일 지나면 지운다(정산에 쓰는 건 아래 9.71.3 결과 줄).
- 봇에 `GuildVoiceStates` 인텐트를 더한다(특권 인텐트 아님 · 개발자 포털 설정 불필요). 봇이 재시작하면 켜질 때 레슨 음성방에 있는 사람을 「들어옴 = 재시작 시각」으로 다시 잡는다.

### 9.71.2 수업 시작 · 끝
- 대상 = 그 시간 **예약**(slot_bookings `booked`)이 있는 칸. 사람 짝 = 트레이너(`staff.discord_id`) + 예약한 수강생(`students.discord_id`).
- **시작** = 예약 시각 앞뒤 **30분 안**에 트레이너와 예약한 수강생(그룹이면 예약자 중 한 명 이상)이 **같은 레슨 음성방**에 처음 함께 있게 된 시각.
- **끝** = 예약한 수강생(그룹이면 **마지막으로 남은 예약자**)이나 트레이너가 나가고 **5분 안에 안 돌아온** 시각(나간 시각이 끝). 5분 안에 돌아오면 이어진 것으로 본다.
- 예약 없는 사람(구경)은 시작 · 끝 계산에 넣지 않는다.

### 9.71.3 차감 · 확인
- 차감은 **예약한 수강생만** · 길이 = 실제 함께 있던 시간(시작 ~ 끝) · 표 = 개인 레슨표(§47) / 그룹 시간당(§9.70.2 · 9.70.3 규칙 그대로). 실제 길이는 표의 가장 가까운 칸으로(개인 30분 단위 반올림 · 1시간 미만은 1시간).
- 실제 길이가 예약 길이와 **15분 넘게 다르면** 트레이너 DM 「실제 {N}분 · 예약 {M}분 · {판수}판으로 기록할까요」 + 버튼 「맞아요」 / 「고칠게요」(앱 수업 기록 고치기로). **24시간 무응답이면 실제 시간으로 확정.**
- 15분 이내면 예약 길이 그대로(지금 「완료」와 같다 · 선차감분 유지).
- 기록 경로는 지금 「완료」와 같은 함수(§37 `record_lesson_from_booking`) — 판수 소스는 lesson_sessions 한 곳 그대로. 예약이 이미 닫혀 있으면(트레이너가 앱에서 먼저 「완료」) 음성방 결과는 **참고만**(「실제 수업 시간」 표시 · 차감 바꾸지 않음).

### 9.71.4 노쇼
- 예약 시각 **+15분**까지 예약한 수강생이 레슨 음성방에 안 들어오면 트레이너 DM 「{수강생} 아직 안 왔어요」 + 버튼 「노쇼 처리(선차감 5판 그대로)」 / 「늦게 와요」. 자동 노쇼는 하지 않는다(트레이너가 누른다).

### 9.71.5 구경
- 예약 없이 들어온 사람은 차감 없이 **수업 끝 요약에 「예약 없이 들어온 사람 N명(디코 닉)」 기록만**.
- 개인 레슨은 예약한 수강생이 **「구경 허용」**을 켠 경우에만 구경 가능(기본 꺼짐 · 예약 칸 · 더하기만 DDL). 꺼져 있는데 구경이 들어오면 트레이너에게 알림 한 줄(내보내기는 사람이).

### 9.71.6 음성방 기록이 없는 수업
- 게임 보이스만 쓰거나 다른 방에서 한 수업 = 음성방 기록 없음 → **지금처럼** 트레이너 「완료」 · 24시간 자동 완료(§9.39)로 예약 길이 확정.

### 9.71.7 앱 · 안내 (다음 주문서)
- 앱(반장): 수업 기록에 「실제 수업 시간 {N}분」 표시 · 예약 화면 「구경 허용」 스위치(개인 레슨만 · 기본 꺼짐).
- 약관 · 앱 안내(사이트): 「수업 시간은 디스코드 레슨 음성방 접속 기록으로 계산해요」 한 줄.

### 9.71.8 정하지 않은 것 (계약 검수 때)
- 레슨 음성방 목록(원장이 MRI 음성방 id 를 알려 줘야 시작 가능).
- 한 음성방에서 두 트레이너 수업이 겹칠 때 — 예약 짝(트레이너+수강생)으로 가른다. 같은 수강생이 두 예약을 연달아 잡은 경우는 예약 경계로 자른다.
- 실제 길이 반올림 규칙(9.71.3 「가장 가까운 칸」) — 오너 확인.

## 9.72 유비서 복기 DM 2종 — 수업 끝 「한 줄 쓸래요?」 · 트레이너 답 알림 (2026-11-12 · 총무 주문 · 오너 08:1x 「유비서가 수강생분들에게 디엠 보내도록 하자 추천안대로 진행해 … 일기라고 생각하고 성취감이 보상인 거지」) · **계약(이 절) + 서버(경비 · 이 PR · 스위치 꺼진 채)** · 앱(알림 설정 · 반장) · env 없음 · DDL 없음

복기를 숙제가 아니라 성장 일기로 — 보상은 판수가 아니다.

### 9.72.1 수업 끝 DM
- 수업 기록(`lesson_sessions` · 0판 초과 · 정정 줄 제외)이 생기고 **10분 뒤** 그 수강생에게 유비서(MRI 봇) DM 1통. 음성방 감지(§9.71) · 자동 완료(§9.39) · 트레이너 「완료」 모두 기록이 생기는 순간이라 한 경로로 잡힌다. 하루 넘은 기록은 묻지 않는다.
- 그 수업에 복기가 이미 있으면 보내지 않는다. **하루 1통**(KST).
- 문구(오너 확정 A안 11/12 · 두 줄): 「오늘 수업, 한 줄로 남겨 둘래요? ✍️ / 나중에 티어 올린 날 다시 펼쳐 보면, 이 한 줄이 「그때부터 달라졌구나」 하는 증거가 돼요」
  - 처음 받는 수강생에게만 한 줄 더: 「꾸준히 쌓인 일기는 나중에 MRI 유튜브에서 「이렇게 늘었어요」 성장 이야기로 소개될 수 있어요 (「나만」으로 쓴 건 빼고요)」
- 버튼: 「한 줄 쓰기」(링크 → 앱 `/reviews/quick?sessionId=<수업>` · 그 수업에 바로 연결 · 이미 있는 화면) · 「오늘은 패스」 · 「DM 그만」.
  - 패스 → 「알겠어요, 오늘은 쉬어요」 · **연속 3번이면 그 주(KST 월~일)는 쉰다** → 「이번 주는 조용히 있을게요, 다음 주에 또 물어볼게요」
  - 그만 → 「복기 DM을 껐어요, 다시 받고 싶으면 담당 트레이너에게 말해 주세요」(앱 알림 설정이 생기면 「앱 설정에서 켜면 돼요」로 바꾼다 · 반장 주문서)
  - 버튼은 그 수강생 본인 디코 계정만 누를 수 있다.

### 9.72.2 트레이너 답 DM
- 수강생이 쓴 복기에 트레이너 답(`review_feedback` comment · overall)이 **앱에서** 달리면 「{트레이너} 트레이너가 복기에 답했어요 💬」 + 「보러 가기」(앱 복기 링크). 복기 하나에 한 통. 디코에서 넘어온 답(`src_msg` 있음)은 디코에서 이미 봤으니 보내지 않는다. 「DM 그만」을 누른 수강생에게는 안 간다.

### 9.72.3 보상 · 홍보
- 판수 · 돈 보상은 없다. 꾸준히 쓴 수강생의 변화(티어 · 딜량 · 복기 내용)를 MRI 유튜브 홍보 영상에 성장 이야기로 소개할 수 있다 — **공개 범위 「나만」(private) 복기는 홍보에 쓰지 않는다.** 영상에 쓰기 전 본인 동의는 영상 제작 쪽 절차를 따른다.

### 9.72.4 스위치 · 기억 · 시험
- 스위치 = ops_state `review_dm:on` `{ "on": true, "only": [시험 수강생 번호] }` — **행 없음 = 꺼짐**. `only` 가 있으면 그 수강생에게만 간다. **운영 켜기(only 빼기)는 오너가 이 절의 문구를 본 뒤.**
- 기억 = ops_state `review_dm:state`(수강생별 마지막 날 · 연속 패스 · 쉬는 주 · 그만 · 첫 통 여부 · 읽은 위치). 로그에는 번호만.
- 시험 = ops_state `review_dm:test` `{ id, sid, kind: "lesson"|"answer", to?: "owner" }` → 스위치 `only` 안의 수강생, 또는 `to: "owner"` 면 **원장 DM** 에만 견본 1통(결과 `review_dm:test_done`). 시험 계정 #106 디코는 MRI 서버 밖이라 봇이 못 보낸다(11/12 실측 · 디코 오류 50278) — 문구 확인은 원장 DM 견본으로 한다.
- 5분마다 돈다. 판수 · 결제 · 정산과 무관하다.

## 9.73 상담 티켓을 우리 봇 · 사이트로 직접 받기 — Ticket Tool 대체 (2026-11-12 · 총무 주문 · 오너 09:0x 「상담 티켓을 우리가 직접 만드는 것 … 해줘」) · **계약(이 절) → DDL §106(더하기만) → 서버 · 봇(경비) → 사이트 화면(사이트 세션 · 9.73.4 대로) → 실측 → 그 뒤에 Ticket Tool 내림** · env 없음

왜: 지금 상담 창구는 남의 봇(Ticket Tool)이라 채널을 지우면 상담 기록도 사라진다. 상담 한 건을 **우리 DB 한 행**으로 받고, 채널은 그 행에 붙은 대화방일 뿐이다.

### 9.73.1 한 건 = `consults` 한 행 (새 표 없음)
레벨 테스트 신청(§9.61 · §9.64)이 이미 `consults` 한 행이라 같은 표에 받는다(`kind = 'consult'` · `consult_type` 그대로). 더하는 칸(§106 · 더하기만 · 스냅샷 → 실행 → 검증 → `notify pgrst`):
| 칸 | 뜻 |
|---|---|
| `ticket_entry` text check in ('site','discord') | 입구 — 사이트 화면 · 디코 「상담 신청」 버튼 |
| `ticket_channel_id` text | 봇이 연 상담 채널 id(없으면 아직 못 염) |
| `ticket_answers` jsonb | 질문지 원답 그대로(9.73.2 키) |
| `ticket_adult` boolean | 성인 여부(미성년이면 보호자 동의 §33 안내) |
| `ticket_closed_at` timestamptz · `ticket_summary` text | 닫을 때 남기는 대화 요약 |
- 신청 시각 = `created_at`(KST 표시) · 상태 = 기존 `status` · 담당 = 기존 `handler_id` · 디코 = 기존 `discord_handle` + 신청자 디코 id 는 `ticket_answers.discordId`.
- 같은 디코 계정 · 같은 사이트 연락처로 **열린 티켓이 이미 있으면 새 행을 만들지 않고** 그 채널을 다시 알려 준다(중복 신청 막기 · §9.66 결).

### 9.73.2 질문지 (lesson-inquiry-intake 질문지 그대로 · 디코 모달 5칸 한도)
먼저 버튼 두 개로 성인 여부(「성인이에요」 / 「미성년자예요」) → 모달 5칸:
1. `availability` 배그 접속 가능한 요일 · 시간대 + 상담(테스트) 가능 후보 2~3개
2. `account` 스팀/카카오 + 인게임 닉
3. `level` 플레이 기간 · 티어나 평균 딜
4. `goal` 가장 고치고 싶은 것 · 바라는 것
5. `extra` 하고 싶은 말(선택)
사이트 화면도 같은 키로 보낸다(9.73.4).

### 9.73.3 디코 입구
- MRI 서버 「상담문의」 채널에 봇 글 1개 + 버튼 **「상담 신청」**(글이 없으면 봇이 올리고 · 있으면 그 글을 고친다 · 글 id 는 ops_state).
- 신청이 끝나면 봇이 **신청자 + 운영진만 보이는 채널**을 「상담」 카테고리에 연다 — 이름 `상담-{번호}` · 권한: @everyone 보기 끔 · 신청자 보기 · 쓰기 · 운영진 역할 보기 · 쓰기 · 봇 보기 · 쓰기 · 채널 관리.
  첫 글 = 안내문(아래 문구 · 견본은 오너 먼저) + 질문지 답 요약 + 「상담 마치기」 버튼(운영진만).
  > 신청 고마워요! 담당자가 곧 여기로 와요. 적어 준 가능 시간에 맞춰 상담 시간을 잡아 드릴게요 💬
- 설정은 env 가 아니라 ops_state `consult_ticket:config` `{ panelChannelId, categoryId, archiveCategoryId, staffRoleIds:[…], opsChannelId }` — 원장이 디코에서 id 를 알려 주면 세션이 넣는다.
- ⚠️ 봇 권한: 채널을 만들고 권한을 거는 데 **「채널 관리」 · 「권한 관리」**가 든다(지금 봇은 보기 · 쓰기 위주). 디코 서버 설정 → 역할 → 봇 역할에서 오너가 켠다(env 아님).

### 9.73.4 사이트 입구 — `POST /api/consult-tickets` (사이트 세션 화면이 부른다)
- 본문 `{ name, contact, discordHandle?, adult: boolean, availability, account, level, goal, extra?, privacyVersion }` · 분당 5회(IP) · 개인정보 동의 필수(§9.66 와 같은 줄).
- 응답 `{ ok: true, ticketNo, discordInvite: "https://mriacademy.gg/discord", channelReady: boolean }`.
  - 디코 아이디를 적었고 그 사람이 MRI 서버에 있으면 **바로 채널을 연다**(`channelReady: true`).
  - 아니면 행만 만들고 `channelReady: false` — 화면은 「디스코드에 들어오면 상담 채널이 열려요」 + 초대 주소. 그 사람이 서버에 들어오는 순간(guildMemberAdd · 디코 아이디 일치) 봇이 채널을 연다.
- 오류: 400 `invalid_body` · 400 `privacy_required` · 409 `already_open`(`{ ticketNo }`) · 429.

### 9.73.5 닫기 · 보관
- 운영진이 채널의 「상담 마치기」 → 봇이 그 채널 글을 시간순으로 읽어 **대화 요약(사람 글만 · 2,000자 · 첨부는 개수만)**을 `ticket_summary` 에 남기고 `ticket_closed_at` 기록 → 채널을 **보관 카테고리로 옮기고 신청자 쓰기 끔**. **삭제는 자동화하지 않는다**(지우는 건 오너가 디코에서).

### 9.73.6 운영 채널 알림
- 새 신청마다 MRI 「트레이너-상담보고」(§9.69 `1570174060954914816` · config `opsChannelId`)에 한 줄: 「새 상담 신청 #{번호} · {입구} · {티어 요약} · 채널 <#…>」. 상담 시간이 잡히면 지금처럼 상담 일정 카드(§9.53 · 상담일정-공유)로 이어진다(같은 `consults` 행).

### 9.73.7 순서 · 손대지 않는 것
1. 이 절 검수 → §106 DDL(더하기만) → 서버 · 봇(스위치 ops_state `consult_ticket:on` · 꺼진 채 배포) → 원장 config · 봇 권한 → 시험(디코 1 · API 1 → 행 2 · 채널 2 · 알림 2 · 일반 계정에서 안 보임) → 오너 「OK」 → 켬.
2. **Ticket Tool 제거 · 기존 「상담문의」 안내 글 삭제는 새 창구 실측 뒤 총무 보고 → 진행.** 지금 열려 있는 ticket-0157 · 0158 · 0159 는 건드리지 않는다.
3. 사람에게 나가는 문구(첫 글 안내 · 사이트 완료 문구)는 견본을 오너에게 먼저.
4. 「GmI 클랜 가입 채널도 마찬가지」(오너 원문)는 GmI(카지노) 트랙 소관이라 이 절 밖 — 같은 모듈을 GmI 길드에 붙일지는 그쪽 주문으로.

## 9.74 디코 알림 둘로 나누기 — #강의방송 = 라이브 켜짐 · #강의영상 = 롱폼 강의 영상 (2026-11-12 · 총무 주문 · 오너 23:00 버튼 「A · 우리 봇이 둘 다」 · 원문 21:22 「강의방송란이랑 강의영상란이랑 저봇 나눠야할듯 강의영상은 유튜브 롱폼강의영상들올라가게해야함」) · **계약(이 절) → 서버(경비 · 스위치 꺼진 채) → 오너 값 넣기 → 오너 확인 뒤 켜기** · 머지는 금 11/13 18:30 뒤

### 9.74.1 지금 (11/12 조사)
- #강의영상에 글을 올리던 「강의방송ON」은 **우리 저장소 밖**(디코 웹훅 또는 바깥 알림 봇)이다 — 5개 저장소에 이름 · 채널 id · 디코 발송 코드 0건. 마지막 글 3/15.
- 우리 유튜브 감지(`live-watch.cjs` · §9.24)는 앱 「지금 라이브」만 알려 주고 디코에는 쓰지 않는다. 지금은 `YOUTUBE_API_KEY` 가 없어 꺼져 있다(부팅 로그 `[live] YOUTUBE_API_KEY 없음`).

### 9.74.2 무엇을 어디에
| 채널 | 올리는 것 | 안 올리는 것 |
|---|---|---|
| #강의방송 | 이무리 채널 **라이브 시작** 한 줄(제목 · 링크) — `live-watch` 가 이미 판정하는 「라이브 시작」 순간에 한 번 | 예정 · 끝남 · 다시보기 · 일반 영상 |
| #강의영상 | 이무리 채널에 새로 **공개된 롱폼 영상** 한 줄(제목 · 링크) | 쇼츠 · 라이브(진행 · 예정 · 라이브 다시보기) · 비공개 · 일부공개 |
- 롱폼 판정(같은 `videos.list` 1회 · 할당량 1단위): `status.privacyStatus = public` · `snippet.liveBroadcastContent = none` · `liveStreamingDetails` 없음(라이브였던 영상 제외) · **`contentDetails.duration` 3분 초과**(유튜브 쇼츠 최대 길이 3분 · 2분대 롱폼도 빠지는 대가 — 오너 확인 시 기준만 바꾼다).
- 같은 영상은 한 번만(ops_state `yt_discord:posted` 에 영상 id). 켜기 전에 올라온 영상은 올리지 않는다(켜는 순간을 기준선으로).
- 문구(견본 · 오너 확인 뒤 확정): 라이브 「🔴 이무리 방송 시작했어요 · {제목}\n{링크}」 · 영상 「🎬 새 강의 영상 올라왔어요 · {제목}\n{링크}」(한 줄 마침표 없음 · 이모지 1개).

### 9.74.3 스위치 · 설정
- 스위치 = ops_state `yt_discord:on` `{ "on": true }` — **행 없음 = 꺼짐**. 시험 글은 채널에 올리지 않는다(첫 글은 오너 확인 뒤 켜서).
- 채널 id 두 개 = ops_state `yt_discord:config` `{ "liveChannelId": "#강의방송 id", "videoChannelId": "#강의영상 id" }` — env 아님(오너가 id 를 알려 주면 세션이 넣는다).
- 봇 권한: 두 채널에 보기 · 메시지 보내기 · 링크 첨부.

### 9.74.4 오너가 넣는 값
- **env `YOUTUBE_API_KEY`** — Railway mri-academy 서비스 변수(구글 클라우드 콘솔에서 YouTube Data API v3 를 켜고 만든 API 키). 넣으면 앱 「지금 라이브」(§9.24)도 같이 켜진다.
- 채널 id 2개(#강의방송 · #강의영상) — 디코에서 채널 우클릭 → 「채널 ID 복사」 → 세션에 전달.
- 「강의방송ON」 정리 — 새 알림이 돌고 오너가 확인한 뒤 디코에서 그 웹훅 · 봇을 끄거나 지운다(세션은 손대지 않는다).

## 9.80 차감 자동 — 디코 레슨 음성방 시간으로 차감 P 초안 · 트레이너는 「맞음 / 고치기」만 (2026-11-27 · 총무 주문 · **오너 OK 11/27 「다 허락할게 시작해」** · 원문 「수업관련일정및 차감 추가등도 자동화가덜돼서너무힘들어함」) · 계약(이 절) → 서버(경비) → 트레이너 앱(반장) · env 없음 · DDL 더하기만(§110)

> 방향은 11/12 결정(§9.70 그룹 시간당 차감)을 잇는다. 차감표는 바꾸지 않는다 — **시간을 사람이 적던 것을 음성방이 대신 잰다.** P = 지금의 판(§9.79.1 · 1판 = 1P).

### 9.80.1 무엇을 재나
- 봇이 **레슨 음성방**의 입장 · 퇴장을 기록한다(`voiceStateUpdate` · 새 인텐트 `GuildVoiceStates` · 코드 변경 · env 없음).
- **대상 서버 = 트레이너별 전용 서버 3개의 음성 채널 전부**(11/27 총무 · 무리 디코 서버 목록 실측). GmI(1404377122914701332) · MRI ACADEMY 본 서버(1150568122621902900)는 대상이 아니다.
  | 서버 | guild id | 봇 들어가 있나(DB 흔적 · 11/27 실측) |
  |---|---|---|
  | (MRI) 현태 · 레슨 피드백 | 1479896277486407710 | **있음** — 복기 수집(`lesson_reviews.src_guild`) 11/26 · 채널 표 56개 |
  | (MRI) 준구 · 레슨 피드백 | 1509949887717048340 | **있었음** — 피드백 59건(마지막 9/16) · 복기 마지막 9/27 · 채널 표 32개. 지금도 있는지 부팅 로그로 확인 |
  | (MRI) 무리 · 강의 피드백 | 1511006179298377991 | **흔적 없음** — 봇 초대가 필요할 수 있음(무리 손) |
  - **⚠️ 11/27 변경(오너 「레슨수업은 각 트레이너방에서 mriacademy에서 이루어지도록」 · 주문함 [18])**: 위 개인 서버 3개는 대상에서 빠지고, **MRI ACADEMY 본 서버(1150568122621902900)의 「레슨방」 카테고리 안 음성방**(현태 · 준구 · 무리 레슨방)이 대상이다. 개인 서버 봇 초대는 취소. 방은 봇이 만든다(`lesson-rooms.cjs` · ops_state `lesson_rooms:create` → 결과 `lesson_rooms:result` 에 카테고리 · 채널 id). 서버 구현은 **카테고리 id 하나**(`lesson_rooms:result.categoryId`)를 읽어 그 안의 음성 채널 전부를 잰다 — 아래 `LESSON_VOICE_GUILDS` · 서버 3개 줄은 이 줄이 대신한다. 판수 계산식 변경 없음.
  - 서버 목록은 코드 상수 `LESSON_VOICE_GUILDS`(위 3개)로 둔다 — env 아님. 그 서버 안의 **음성 채널은 전부** 대상이라 채널 id 목록은 따로 두지 않는다(방이 새로 생겨도 그대로 잡힌다). 빼고 싶은 방만 ops_state `lesson-voice:exclude` `{ "channels": [id…] }`.
  - 봇이 그 서버에 없거나 음성 채널 「보기」 권한이 없으면 그 서버 수업은 초안 없이 지금처럼 트레이너가 적는다. 부팅 때 서버 3개의 접속 여부를 로그 한 줄로 남긴다(`lesson-voice: 현태 ok · 준구 ok · 무리 missing`).
- 한 칸(예약) 기준으로 **트레이너와 그 칸 예약 수강생이 같은 방에 함께 있던 시간**을 잰다. 혼자 있던 시간 · **예약 시작 전(대기)** · 칸 끝 60분 뒤 이후는 넣지 않는다(9.80.7 이 정본).
- 같은 칸에서 나갔다 들어온 건 합친다(5분 안 재입장은 끊김으로 보지 않는다).
- 디스코드 연결(`students.discord_id`)이 없는 수강생은 잴 수 없다 → 초안 없이 지금처럼 트레이너가 적는다(앱에 「음성 기록 없음」 표시).

### 9.80.2 시간 → 차감 P 초안 (서버만 계산) — ⚠️ 반올림 · 초과 · 지각 · 노쇼는 **9.80.7 확정본이 대신한다**
| 종류 | 표 (같이 있던 시간) |
|---|---|
| 개인 레슨(동시 2인 · 2:2 · UGC 특훈 포함 · §9.70.1) | `PERSONAL_LENGTHS` 그대로 — 1시간 5P · 1시간 30분 8P · 2시간 10P · 2시간 30분 13P · 3시간 15P. 30분 단위 **가까운 칸**으로 맞춘다(예: 1시간 12분 → 1시간 · 1시간 18분 → 1시간 30분) |
| 그룹(참여형 · 관전형) | `groupGamesForMinutes` 그대로 — 1시간 3P · 연강 2시간 5P · 2시간마다 새로 |
- **예약 없는 구경은 차감 없음** — 그 칸 예약(`slot_bookings`)이 없는 사람은 같은 방에 있어도 초안을 만들지 않는다.
- 판수 · 금액은 서버만 계산한다. 앱은 서버가 준 `draftGames` 를 보여 주기만 한다.
- 초안은 **예약 길이와 다를 수 있다**. 예약보다 짧게 끝나면 짧은 쪽, 길면 긴 쪽이 초안이다(실제 수업 시간 기준).

### 9.80.3 트레이너 확인 — 버튼 둘
- 칸 끝 + 10분(마지막 퇴장 뒤)에 트레이너 앱 「오늘 수업」 카드에 초안이 뜬다: 「1시간 12분 같이 있었어요 → 5P」 + **[맞음] [고치기]**.
- [맞음] = 지금의 「완료」와 같은 기록 함수(`record_lesson_from_booking`)를 초안 판수로 부른다 · `source 'voice'`.
- [고치기] = 판수 고르는 칸(지금 완료 화면과 같음) — 고친 값으로 기록하고 사유 한 줄(선택).
- 아무것도 안 누르면 **§9.39 자동 완료(24시간)가 그대로 돈다** — 다만 개인 레슨은 예약 길이 대신 **음성 초안**으로 닫는다. 그룹은 지금처럼 자동 완료 대상이 아니다(§9.39.1) → 미처리 목록에 남는다.
- 잠긴 달 · 테스트 계정은 지금 규칙 그대로 제외.

### 9.80.4 저장 (DDL 초안 §110 · 더하기만 · 실행은 구현 PR 에서 스냅샷 → 실행 → 검증)
- `lesson_voice_spans` — `id` · `channel_id` · `discord_id` · `joined_at` · `left_at` · `created_at`. 한 사람 한 번 입장 = 한 줄. 30일 지나면 지운다(서버 틱).
- `slot_bookings.voice_minutes int` · `slot_bookings.voice_draft_games int` (null = 초안 없음) — 칸마다 계산 결과.
- `REQUIRED_SCHEMA` 에 같이 넣는다(3곳 규칙).

### 9.80.5 API (반장) — ⚠️ **폐기 · 정본은 9.80.8**(11/27 반장 확인). 아래 두 줄은 옛 초안이라 구현하지 않는다
- `GET /trainer/lessons/today` 의 예약 항목에 `voiceMinutes` · `draftGames` · `voiceState`(`none`|`pending`|`ready`) 추가.
- `POST /bookings/:id/complete` 에 `{ "useDraft": true }` 허용 — 서버가 `draftGames` 로 기록. `games` 를 함께 보내면 [고치기]로 본다.

### 9.80.6 남은 확인
- ~~레슨 음성방 채널 목록~~ → **확정**(11/27): 트레이너별 전용 서버 3개의 음성 채널 전부(9.80.1). 남은 것: 무리 강의 서버 봇 초대 여부.
- 30분 단위 반올림(가까운 칸) 대신 「시작한 칸으로 올림」을 원하면 숫자만 바꾼다.


### 9.80.7 차감 규칙 확정본 (2026-11-27 · 총무 주문 · **오너 OK 11/27** · 원문 「1번과 3번의 공존 + 업그레이드된판단」 「10분까진 서비스하고 그이후로는 1판씩이라도차감돼야한다생각함」)

**원칙** — 음성방 시간은 **초안**일 뿐이다. 차감 근거는 ① 예약(`slot_bookings`) + ② 트레이너 「맞음」(또는 24시간 무응답 확정). **예약 없는 사람은 음성방에 있어도 차감 0.**

| 경우 | 규칙 |
|---|---|
| 대기 | 예약 시작 전에 들어와 있던 시간은 세지 않는다. 예약 시작 시각부터 잰다 |
| 구경 · 라이브 시청(예약 없음) | 차감 0. 개인 레슨 구경은 그 수강생이 허용할 때만(11/12) |
| 트레이너만 있고 예약 없음 | 수업 아님 — 초안을 만들지 않는다 |
| 잠깐 끊김 | 5분 안에 다시 들어오면 계속 수업으로 본다 |
| 지각 10분 이내 | 예약 시간 기준 그대로(예약 길이 차감 · 끝 시각 그대로) |
| 지각 10분 초과 | 트레이너 앱에 [예약 기준 차감] [뒤로 연장] 버튼. 서버가 추천을 먼저 골라 둔다 — 트레이너 다음 예약이 비어 있으면 「연장」, 차 있으면 「예약 기준」. 「연장」 = 끝 시각을 지각만큼 뒤로 밀어 그 끝 기준으로 초과를 잰다(차감은 예약 길이) |
| 취소 · 노쇼 | **전날 자정(KST)까지 취소하면 0.** 그 뒤 취소 · 노쇼는 예약 길이 기준 차감, 단 **최대 1시간분**(개인 5P · 그룹 3P). 트레이너 [면제] 버튼으로 0 으로 지울 수 있다(기록에 면제자 · 시각) |
| 초과 | 끝 시각 뒤 **10분까지 무료**. 10분이 넘으면 **시작된 구간마다 1P** — 개인 12분당 1P(1시간 5P 비율) · 그룹 20분당 1P(1시간 3P 비율). 식: 추가 P = ⌈(초과분 − 10) ÷ 구간⌉ (초과분 ≤ 10 이면 0) |
| 수강생 이의 | 앱에서 차감 내역(입장 · 퇴장 시각 · 적용 규칙 한 줄)을 보고 **24시간 안에 [이의]** → 트레이너 · 총무에게 알림 → 확인 뒤 고치기(고치기 = 지금의 판수 조정 요청 §9.7 경로) |
| 트레이너 무응답 | 24시간 안에 [맞음]을 안 누르면 **초안대로 확정**(§9.39 자동 완료와 같은 함수 · `source 'voice-auto'`). 그룹도 이 규칙으로 닫는다(§9.39.1 의 「그룹 제외」를 이 절이 바꾼다) |

**예시 — 개인 레슨(1시간 예약 = 5P)**
| # | 상황 | 차감 |
|---|---|---|
| 1 | 정시 시작 · 1시간 00분 | 5P |
| 2 | 정시 시작 · 1시간 08분(초과 8분 ≤ 10) | 5P |
| 3 | 정시 시작 · 1시간 15분(초과 15분 → ⌈5÷12⌉ = 1) | 6P |
| 4 | 정시 시작 · 1시간 35분(초과 35분 → ⌈25÷12⌉ = 3) | 8P |
| 5 | 전날 자정 지나 취소 · 2시간 예약(10P) | 5P(최대 1시간분) · [면제] 시 0 |

**예시 — 그룹(1시간 예약 = 3P)**
| # | 상황 | 차감 |
|---|---|---|
| 1 | 정시 시작 · 1시간 00분 | 3P |
| 2 | 정시 시작 · 1시간 10분(초과 10분 = 무료 끝) | 3P |
| 3 | 정시 시작 · 1시간 25분(초과 25분 → ⌈15÷20⌉ = 1) | 4P |
| 4 | 2시간 연강 예약(5P) · 2시간 05분 | 5P |
| 5 | 노쇼 · 2시간 연강 예약(5P) | 3P(최대 1시간분) · [면제] 시 0 |

**트레이너 지각 감면** (2026-11-27 · 총무 주문 · **오너 OK 11/27** · 원문 「절대수업시간을 1분이라도 늦지않아야하고 늦게됐을때 1p씩이라도 해당수강생에게 차감안되는 구도」)
- 트레이너가 **예약 시작보다 1분이라도 늦게** 음성방에 들어오면, 그 수업의 차감에서 **수강생마다** 감면 P 를 뺀다. 감면 P = ⌈지각 분 ÷ 구간⌉ — 개인 12분 · 그룹 20분(위 초과 구간과 같은 비율). 차감은 0 아래로 내려가지 않는다.
- 기준 시각 = 트레이너의 **음성방 입장 시각**(KST · `lesson_voice_spans.joined_at`). 수강생 지각 규칙과 따로 계산하고, 둘 다 있으면 수강생 규칙을 먼저 적용한 뒤 트레이너 감면을 뺀다.
- 지급은 **빠진 P 만큼 자동으로 줄어든다**(지급 = 세션 P × 단가 × 요율 · 계산식 그대로 · 세션 P 가 줄어든 것). 수강생 손해 0.
- 트레이너의 [맞음] · [고치기] 로 이 감면은 **지울 수 없다** — 서버가 기록 함수에 넘기기 전에 뺀다. 바꾸는 건 총무 · 오너만(판수 조정 요청 §9.7 · 사유 필수).
- 수강생 앱 내역에 한 줄: 「트레이너 n분 지각 · n회 감면」(2026-12-30 부터 회로 적는다). `slot_bookings.trainer_late_min int` · `slot_bookings.late_waive_games int`(§110 · 더하기만).
- 정산 화면(staff-panel · 원장)에 **트레이너별 월 지각 횟수** · 감면 P 합계 표시 — 총무 월간 보고용. 읽기 전용 집계(`trainer_late_min > 0` 인 예약 수).

| # | 상황 | 원래 | 감면 | 최종 |
|---|---|---|---|---|
| 1 | 개인 1시간(5P) · 트레이너 3분 지각 | 5P | ⌈3÷12⌉ = 1 | 4P |
| 2 | 개인 1시간(5P) · 트레이너 13분 지각 | 5P | ⌈13÷12⌉ = 2 | 3P |
| 3 | 그룹 1시간(3P) · 트레이너 25분 지각 · 수강생 3명 | 각 3P | 각 ⌈25÷20⌉ = 2 | 각 1P |

**확인 필요 1건** — 주문서 예시 「개인 1시간 예약 → 1시간 12분 = 5P」는 위 식(10분 무료 뒤 시작된 12분 구간)이면 **6P** 다(초과 12분 > 10분). 「10분까지 무료」(오너 원문)를 정본으로 적었다. 12분까지 무료로 하려면 식의 10 을 12 로만 바꾼다.

**저장 · API 추가(§110 · 더하기만)** — `slot_bookings.voice_rule text`(적용 규칙 한 줄) · `slot_bookings.late_choice text`(`booked`|`extend`) · `slot_bookings.waived_by text` · `slot_bookings.dispute_at timestamptz`. 수강생 앱 `GET /me/lessons` 항목에 `joinedAt` · `leftAt` · `draftGames` · `rule` · `disputeUntil`, `POST /bookings/:id/dispute`.

### 9.80.8 API 정본 (반장 · 트레이너 앱 · 반장-4 ① 답 · 11/27)
- `GET /trainer/voice-drafts?date=YYYY-MM-DD` → `[{ draftId: 예약 id, studentLabel: "#번호 표시명", startAt, endAt, joinedAt, leftAt, voiceMinutes, bookedMinutes, kind: "personal"|"group_join"|"group_watch", draftGames, rule: "초과 15분 · +1P", trainerLateMin, lateWaiveGames, studentLateMin, lateChoice: null|"booked"|"extend", lateSuggest: "booked"|"extend"|null, state: "pending"|"ready"|"done"|"none", autoAt }]` — 그 트레이너 것만 · `none` = 음성 기록 없음.
- **그룹 레슨은 음성 초안을 만들지 않는다**(2027-01 · §9.91.5 — 판수로 P 가 정해진다). 목록에는 `kind: "personal"` 만 온다. 그룹 예약의 `accept` · `fix` 는 409 `use_complete` + `message` 「수업 완료에서 판수를 적어 주세요」 — 아무것도 쓰지 않는다.
- `POST /trainer/voice-drafts/:draftId/accept` → `{ ok, games, sessionId }` (기록 = `record_lesson_from_booking` · source `voice`).
- `POST /trainer/voice-drafts/:draftId/fix` body `{ games: 정수 0~15, reason?: 100자 }` → `{ ok, games, sessionId }`. 트레이너 지각 감면은 서버가 이 값에서 다시 뺀다(9.80.7).
- `POST /trainer/voice-drafts/:draftId/late-choice` body `{ choice: "booked"|"extend" }` → 바뀐 초안 한 줄.
- `POST /trainer/voice-drafts/:draftId/waive` (노쇼 · 늦은 취소 면제) → `{ ok, games: 0 }`.
- 오류: `404 not_found` · `403 not_yours` · `409 already_recorded` · `409 locked_month` · `422 bad_games` · `409 not_ready`(수업이 아직 안 끝남).
- 판수 · P · 금액은 전부 서버 값이다. 앱은 계산하지 않는다.

## 9.81 재결제 안내 자동 — 남은 P 5 이하면 유비서 DM (2026-11-27 · 총무 주문 · **오너 OK 11/27 「다 허락할게 시작해」**) · 계약(이 절) → 서버(경비) · 문구 = 총무 · env 없음 · DDL 없음

- 대상: 남은 P(`portal_remaining_games` · 지갑 · §9.78) **1 ~ 5** 인 active 수강생. 0 이하는 §9.8 부족 안내가 맡는다(겹쳐 보내지 않는다).
- 횟수: 서버 틱 **하루 1회**(KST 12:00 근처) · **같은 사람 7일에 1번**. 기록 = ops_state `repay-dm` `{ 수강생 번호: 마지막 보낸 시각 }`(DDL 없음).
- 보내는 이 = 유비서(학생 봇 DM). 디스코드 연결 없는 수강생은 건너뛰고, 담당 트레이너에게 「#번호 남은 P 3 · 디코 연결 없음」 한 줄.
- 내용: 남은 P · 다음 묶음 추천(지금 산 묶음과 같은 크기) · 앱 입금 신청 링크.
  - **「같은 크기」 매핑(11/27 검수-1 · 상품표 §9.82.2)**: 가장 최근 레슨 결제 묶음 기준 — 10판 · 10P → `p10` · 21판 · 20P → `p20` · 33판 · 30P → `p30` · 99판 · 100P → `p100`. 12/31 까지 옛 가격 재결제 1회가 남은 기존 수강생(§9.82.2)은 같은 옛 상품(10판 · 21판 · 33판 · 99판은 판매 종료라 `p100`)을 먼저 보인다. 세트 · 직강 · 결제 없음은 `p30`. **문구는 총무가 쓴다** — 서버는 자리표시(`{remaining}` · `{product}` · `{link}`)만 채운다.
- 그만 받기: DM 의 [그만 받기] 버튼 → ops_state `repay-dm:off` 에 번호 추가. 결제가 새로 들어오면(남은 P > 5) 7일 칸이 초기화된다.
- 스위치: ops_state `repay-dm:on` — **행 없음 = 꺼짐**. 시험은 `{ "on": true, "only": [시험 번호] }`.
- 판수 · 결제 · 정산 계산과 무관하다(읽기만).

## 9.82 12/1 포인트(P) 전환 · 새 가격 상품표 (2026-11-27 · 총무 주문 · **오너 OK 11/27 「다 허락할게 시작해」**) · 계약(이 절) → 서버 상품표(경비) → 앱(반장) · 사이트 가격 문구 = 결제 트랙 · 토스 심사(오너 확인 먼저) · **§9.79 의 가격(100P 420,000 · 회원 10%)은 이 절이 대신한다**

### 9.82.1 단위
- 12/1 00:00 KST 부터 화면 표기는 P. **기존 판수는 1판 = 1P 로 이어 쓴다** — 저장 칸 · 계산식 · 지난 기록은 그대로(§9.79.9 판단과 같다).

### 9.82.2 새 상품표 (12/1 부터 새 결제)
| 키 | 상품 | 가격 | 1P당 |
|---|---|---|---|
| `p10` | 10P | 55,000 | 5,500 |
| `p20` | 20P | 105,000 | 5,250 |
| `p30` | 30P | 150,000 | 5,000 |
| `p100` | 100P | 480,000 | 4,800 |
| `levelTest` | 레벨 테스트 | 20,000 | — |
- **레벨 테스트 20,000 은 48시간 안에 등록하면 첫 결제에서 차감**한다(같은 수강생 · 기준 시각 9.82.6). `amount` 는 실제 받은 돈이고, 차감한 20,000 은 `payments.promo_credit int`(아카데미 부담 프로모션 · §110 더하기만)에 넣는다 · 메모에 「레벨 테스트 #결제번호 차감」. 회원 10% 는 이 칸에 넣지 않는다(실결제가 곧 회원가 · 9.82.3).
- **MRI회원(유튜브 9,900) 30P · 100P 최초 1회 10%** — 회원 1인 평생 1번(§9.79.2 「매달 1번」 해석은 이 절이 대신한다). 회원 확인 방법은 아직 정해지지 않았다(§9.79.7 3번 그대로).
- **기존 수강생은 12/31 까지 옛 가격(10판 45,000 · 21판 90,000 · 33판 140,000)으로 재결제 1회** 가능. 「기존」 = 11/30 이전 레슨 결제가 1건 이상 있는 사람. 1회를 쓰면 다음부터 새 가격.
- 옛 99판은 판매 종료. 이미 산 99판은 그대로.

### 9.82.3 트레이너 지급 — **실결제 기준 70%** (확정 · 2026-11-27 · 오너 OK 원문 「실제결제액기준 70프로가 맞지않을까?」 → 선택 「실결제 + 추천 2개」 · **정산 계산식 변경**)
12/1 P제 결제분부터:
1. **지급 = 그 결제의 실결제액 ÷ P수 × 진행 P × 0.70** — 환불식(미사용 P × 실제 1P당 단가 · 9.82.6)과 같은 자로 잰다.
2. **실결제액 = 회원 10% 할인을 반영한 결제 금액**(30P 135,000 · 100P 432,000). 회원 할인은 트레이너 · 아카데미가 같은 비율로 나눠 진다.
3. **카드(그로블) 수수료 4.84% 는 빼지 않는다** — 통장 입금액(`net_amount`)이 아니라 결제 금액(`amount`) 기준. 수수료는 아카데미가 진다.
4. **레벨 테스트비 20,000 차감은 아카데미 프로모션** — 차감 **전** 금액(`amount + promo_credit`) 기준으로 계산한다.
5. **기존 판(1판 = 1P)과 12/31 까지 옛 가격 재결제분**도 그 결제의 실제 판당 단가 기준 — 단가는 아래 「묶음별」 줄(12/1 이후 수업분부터 묶음별 + 먼저 산 것부터 · 주문함 [19] (가) · 오너 OK 11/27)을 따른다. 3 · 4번(카드 수수료 · 레벨 테스트 차감) 변경만 12/1 P제 결제분에 한정한다. (11/27 검수-1 지적으로 고침 — 종전 「지금 방식 그대로」는 섞은 단가로 읽혀 [19] (가)와 어긋났다.)
6. 11/25 「할인은 아카데미 부담 · 트레이너는 정가 기준」(§9.79.2 · 이 절의 앞 판)은 **폐기**.
- 식으로: 지급 기준액 = `amount + promo_credit`(P제 결제분) · 지금 엔진의 `payBase`(= `net_amount`, 없으면 `amount`)는 P제 이전 결제분에만 쓴다. `member_discount` 칸(§9.79.3)은 만들지 않는다.
- **단가는 묶음별(확정 · 주문함 [19] (가) · 오너 OK 2026-11-27 원문 「1~3 그렇게해」)** — 12/1 이후 수업분(`played_at` 기준)은 옛 판 · P제 가리지 않고 **그 판이 속한 결제 묶음의 단가**(그 결제 기준액 ÷ 그 결제 판수)로 잰다. 묶음은 먼저 산 것부터 쓴다(FIFO · 위치 = 이월 포함 누적 진행판수). 결제 판수를 넘어 진행한 판은 마지막 묶음 단가 · 판수 정정(음수)은 직전에 쓴 판의 묶음 단가로 뺀다. 11/30 까지 수업분은 종전 「학생별 결제 합 ÷ 판수 합」 그대로(소급 없음). 5번의 「그 결제의 실제 판당 단가」가 이 뜻이다. 예: 옛 33판 120,000 + 새 33판 140,000 · 새 묶음 10판 → 지급 27,500 → **29,600**. 구현 = `admin-panel.js` `BUNDLE_UNIT_FROM = "2026-12-01"` · 시험 `scripts/settlement.test.cjs`.
- 트레이너 지각 감면(§9.80.7)은 실제 차감 P 기준 — 줄어든 세션 P 만큼 지급이 준다.
- 잠긴 달(07~10월) 소급 없음. 정산 계산(`admin-panel.js` `computeStudent`)과의 대조는 **회계**가 한다.

**시험 계산 (구현 PR 의 단위 시험 · 손으로 맞춘 값)**
| # | 결제 | 지급 기준액 | 30P 다 진행 시 트레이너 | 아카데미 |
|---|---|---|---|---|
| 1 | 30P 회원가 135,000 · 계좌이체 | 135,000 | 135,000 × 0.70 = **94,500** | **40,500** |
| 2 | 30P 정가 150,000 · 그로블 카드(입금 142,740) | 150,000 | 105,000 | 37,740(입금 − 지급) |
| 3 | 30P 정가 150,000 · 레벨 테스트 차감(실제 130,000) | 150,000 | 105,000 | 25,000 |
| 4 | 30P 회원가 135,000 · 레벨 테스트 차감(실제 115,000) | 135,000 | 94,500 | 20,500 |

### 9.82.4 서버 상품표 · 판정 (경비 · 구현 PR)
- `config/payments.js` 에 새 키 · 가격 · 라벨을 더하고, 옛 키는 `legacyUntil: "2026-12-31"` 로 남긴다(재결제 1회 판정용).
- `payreq-intake.cjs` · `payment-received.cjs` · `bank-match.cjs` · `price-book.cjs` 가 새 금액(55,000 · 105,000 · 150,000 · 480,000 · 회원가 135,000 · 432,000 · 레벨 테스트 차감가)을 알아본다.
- 그로블 카드 링크는 env(`GROBLE_LINK_P10` 등) — 이름만 정하고 넣는 건 오너.
- 12/1 전 머지는 표시 스위치(`P_UNIT_FROM = 2026-12-01T00:00+09:00`)로 막아 두고, 시각이 되면 자동으로 바뀐다.

### 9.82.5 남은 확인
- 회원 확인 방법 · 회원가 원 단위 규칙.
- 레벨 테스트 차감이 회원 할인과 겹칠 때 순서(제안: 할인 먼저 → 레벨 테스트 차감).

### 9.82.6 사이트 [10] 보충 (11/27 · 사이트 #715 대조용)
- **레벨 테스트비 차감(확정 문장)**: 「테스트 후 48시간 안에 레슨 P를 등록하면 20,000원을 레슨 금액에서 전액 빼 드려요」 — apply.html 입금 안내의 정본 문장. 기준 = 테스트 **진행 시각**(상담 `done_at` · 없으면 `scheduled_at`) + 48시간(KST) 안의 첫 레슨 결제. 차감은 결제 금액에서 뺀다(9.82.2).
- **환불**: 남은 P × (그 묶음에 **실제 낸 금액** ÷ 그 묶음 P). 레벨 테스트비로 뺀 20,000 은 환불 때 다시 빼지 않는다(실제 낸 금액 기준이라 이미 반영됨). 서비스 P 는 환불 대상이 아니다(11/27 총무 · #66 건).
- **MRI회원 할인 1회 기록**: `students.member_discount_used_at timestamptz` · `students.member_verified_by text`(§110 · 더하기만). 확인 방식(임시 · 사이트안 채택) = **레벨 테스트 때 유튜브 회원 화면을 보여 주고 트레이너가 확인** → 트레이너 앱 [회원 확인] 버튼이 `member_verified_by` 를 남긴다. 회원가 = 30P 135,000 · 100P 432,000. 레벨 테스트비 차감과 **같이 쓸 수 있다**(순서: 회원 할인 → 테스트비 차감).
- **옛 가격 1회**: 옛 묶음(10판 45,000 · 21판 90,000 · 33판 140,000) 그대로 **판(= P)** 으로 판다. 99판 420,000 은 판매 종료라 옛 가격 1회에도 없다(사이트 [9-2] 3번 답).
- **관전형 그룹**: 참여형과 같은 1시간 3P · 연강 2시간 5P(§9.70.2 확정 11/12) — 사이트 차감표에 다시 넣는다(사이트 [9-2] 1번 답).
- **이미 판수를 가진 수강생의 그룹 레슨**: §9.70.3 그대로 — 11/13 이전 결제분으로 듣는 그룹은 옛 기준(진행한 판 = 판수), 그 뒤 결제분부터 시간당(사이트 [9-2] 2번 답).
- **수강생 앱 표기**: 12/1 부터 「남은 P」(반장 · §9.79.8 A · 사이트 [9-2] 4번 답).

## 9.83 예약 확인 · 못 하는 시간 API — §9.65 구현 키 (2026-11-27 · 반장-4 ② 답 · §9.65 확정 규칙 그대로 · **새 규칙 없음**) · 서버(경비) → 트레이너 · 원장 앱(반장)

- 방식 정본 = §9.65 「**못 하는 시간만 막기**」(운영 시간 전부 열림). 「빈 시간을 한 번 올리기」 방식은 쓰지 않는다.
- 못 하는 시간: `GET /trainer/unavailability?from&to` → `[{ id, kind: "once"|"weekly", onDate, weekday, startMin, endMin, validFrom, validTo, memo, overlaps: 겹치는 수업 수 }]` · `POST /trainer/unavailability` body `{ kind, onDate | weekday, startMin, endMin, validFrom?, validTo?, memo? }`(30분 단위 · 0~1440) → `{ id, overlaps }` · `DELETE /trainer/unavailability/:id` → `{ ok }`(지우지 않고 `cancelled_at`). 원장은 `?staffId=` 로 남의 것도 본다.
- 확인 기다리는 신청: `GET /trainer/pending-bookings` → `[{ bookingId, studentLabel, startAt, durationMin, kind, autoConfirmAt, joined: 현재 인원 }]`.
- `POST /trainer/bookings/:id/confirm` → `{ ok, confirmState: "confirmed" }` · `POST /trainer/bookings/:id/decline` body `{ reason?: 100자 }` → `{ ok, refundedGames }`(지금 트레이너 취소와 같은 길 · 옮기기 제안 DM).
- 오류: `404 not_found` · `403 not_yours` · `409 already_confirmed` · `409 already_cancelled` · `422 bad_range`(30분 단위 아님 · 끝 ≤ 시작).
- DDL = §105(이미 정본 · 실행은 서버 PR 에서 스냅샷 → 실행 → 검증 · 더하기만).

## 9.84 그룹 정기 시간표 — 정원 4명 · 등록 · 신청 (2026-11-27 · 반장-4 ③ 답 · 오너 OK 11/27 「다 허락할게 시작해」 · 차감은 §9.70 · §9.80.7 그대로) · 서버(경비 · DDL §111 더하기만) → 트레이너 · 수강생 앱(반장)

- 정기 시간표 = 매주 같은 요일 · 시각에 열리는 그룹 수업. 한 줄이 매주 칸(`trainer_slots`, origin `recurring`)을 **2주 앞까지** 자동으로 만든다(1시간 점검). 칸은 지금 그룹 칸과 같아서 차감 · 정산 코드가 그대로 읽는다.
- 새 표 `group_schedules`(id · staff_id · weekday 0~6 · start_min · duration_min(60 · 120 · 180) · kind `group_join|group_watch` · capacity int default 4 · valid_from · valid_to · memo · created_by · created_at · cancelled_at) · `trainer_slots.schedule_id bigint`(어느 정기 줄에서 왔나).
- 트레이너 · 원장: `GET /trainer/group-schedules` · `POST /trainer/group-schedules` body `{ weekday, startMin, durationMin, kind, capacity?: 1~4, validFrom, validTo?, memo? }` → `{ id, nextSlots: [날짜…] }` · `DELETE /trainer/group-schedules/:id`(앞으로 만들 칸만 멈춤 · 이미 예약 있는 칸은 그대로).
- 수강생: 지금 예약 목록에 정기 칸이 「매주 화 20시 · 3/4명」처럼 보이고 신청 · 취소는 **지금 예약 API 그대로**(`POST /bookings` · `DELETE /bookings/:id`). 남은 P 5 미만이면 막힘(§9.78).
- 오류: `409 slot_full`(정원 참 · 지금 코드) · `409 insufficient_games` · `409 overlap`(같은 트레이너 다른 칸과 겹침 · 못 하는 시간 §9.83 포함) · `422 bad_range`.
- 정원은 그룹 4명(오너 11/12 「관전형 최대 4명」과 같다).

### 9.84.1 수강생 앱 응답 키 (반장 · §9.83 가예약 · §9.84 정기 칸 · 11/27 · 반장-5 실측으로 정정)
- 수강생 앱 예약 화면 = **`GET /availability?days=N` 하나**(지금 그대로). `/slots` · `/me/bookings` 는 수강생 앱 경로가 아니다(앞 판 정정).
- `slots[]` 항목에 더한다:
  - `confirmState: "pending"|"confirmed"|"auto"|null` · `autoConfirmAt: ISO|null` — **`bookedByMe = true` 인 항목에만** 값이 있고 나머지는 null. null = 옛 방식 확정. 앱 표시 「확인 기다리는 중 · {autoConfirmAt}까지 자동 확정」.
  - `scheduleId: number|null` · `recurring: { weekday: 0~6(0 = 일요일), startMin, durationMin } | null` — 모든 항목. 앱 표시 「매주 화 20시 · 3/4명」.
- 인원은 **새 키를 만들지 않는다** — 지금 있는 `capacity` · `takenCount` · `seatsLeft`(§9.3)로 보여 준다(「3/4명」 = takenCount/capacity). `joined` 는 쓰지 않는다.
- 신청 · 취소는 지금 API 그대로(`POST /bookings` · `DELETE /bookings/:id`). 정원 찬 칸은 **지금 오류 코드 `slot_full`**(새 `full` 코드는 만들지 않는다 · §9.84 · §9.84.2 도 같다).

### 9.82.7 트레이너 월 200만 원 설계표 (현태 · 11/27 · 9.82.3 기준 갱신)
1P당 트레이너 몫 = 1P당 실결제 단가 × 0.70. 월 2,000,000 원에 필요한 진행 P · 시간:
| 결제 묶음 | 1P당 실결제 | 1P당 트레이너 | 월 200만에 필요한 P | 개인만(1시간 5P) | 그룹만(1시간 3P × 4명 = 12P) |
|---|---|---|---|---|---|
| 10P 55,000 | 5,500 | 3,850 | 520P | 약 104시간 | 약 43시간 |
| 20P 105,000 | 5,250 | 3,675 | 545P | 약 109시간 | 약 45시간 |
| 30P 150,000 | 5,000 | 3,500 | 572P | 약 114시간 | 약 48시간 |
| 30P 회원 135,000 | 4,500 | 3,150 | 635P | 약 127시간 | 약 53시간 |
| 100P 480,000 | 4,800 | 3,360 | 596P | 약 119시간 | 약 50시간 |
| 100P 회원 432,000 | 4,320 | 3,024 | 662P | 약 132시간 | 약 55시간 |
| (옛) 33판 140,000 | 4,242 | 2,970 | 674P | 약 135시간 | 약 56시간 |
- 그룹 4명 정원(§9.84)이 시간당 몫이 가장 크다 — 같은 1시간에 개인 5P · 그룹 12P(4명 × 3P).
- 트레이너 지각 감면(§9.80.7)은 이 표에서 빠진다(감면만큼 덜 받는다).
- 레벨 테스트 차감은 9.82.3-4 로 트레이너 몫에 영향이 없다.

### 9.84.2 계약 확인 3건 답 (반장-6 · 트레이너 앱 Draft #69 · 11/27)
1. **`memo` 는 트레이너 앱 응답에 싣지 않는다** — 응답 가드(`scrubTrainer` 규칙)가 막는 키라서. `GET /trainer/unavailability` 항목은 `{ id, kind, onDate, weekday, startMin, endMin, validFrom, validTo, overlaps }` 뿐이다. `POST` 의 `memo` 도 받지 않는다(원장 화면에서만 쓴다 · 앱은 보내지 않는다).
2. **`GET /trainer/group-schedules`** → `[{ id, weekday, startMin, durationMin, kind: "group_join"|"group_watch", capacity, validFrom, validTo: 날짜|null, nextSlots: [YYYY-MM-DD…], cancelledAt: null }]`(cancelled 된 줄은 목록에서 뺀다 · `memo` 없음) · **`DELETE /trainer/group-schedules/:id`** → `{ ok: true, id, keptSlots: 이미 예약 있어 남긴 칸 수 }`. 오류: `404 not_found` · `403 not_yours`.
3. 값 목록:
   - `GET /trainer/pending-bookings` 의 `kind` = `"personal"` | `"group_join"` | `"group_watch"` | `"course"`.
   - `weekday` = **0 = 일요일** ~ 6 = 토요일(JS `getDay()` · KST 기준) — §9.83 · §9.84 · §9.84.1 모두 같다.
   - `GET /trainer/voice-drafts` 에서 **null 이 될 수 있는 칸**: `joinedAt` · `leftAt` · `voiceMinutes` · `draftGames`(`state` 가 `none` · `pending` 일 때) · `lateChoice` · `lateSuggest` · `studentLateMin`(수강생 지각 없음) · `autoAt`(`done` 일 때). **null 이 아닌 칸**: `draftId` · `studentLabel` · `startAt` · `endAt` · `bookedMinutes` · `kind` · `state` · `trainerLateMin`(없으면 0) · `lateWaiveGames`(없으면 0) · `rule`(없으면 빈 글자).

## 9.85 사칭 결제 사기 막기 — MRI ACADEMY 서버 봇 몫 (2026-11-27 · 총무 주문 · 무리 지시 「유비서 앱인 것처럼 낚시로 결제 유도하는 사기꾼들」 · GmI 몫은 클랜CODE) · 서버(경비 · `anti-scam.cjs` · DDL · env 없음)

**스위치는 전부 `ops_state` 행이다. 행이 없으면 꺼져 있다.** 켜고 끄기는 더하기만 하는 데이터 쓰기라 경비가 MCP 로 한다(돈 · 판수 무관).

| 키 | 값 | 뜻 |
|---|---|---|
| `anti_scam:dm_guard` | `{ mode: "off"\|"warn"\|"block", footer: true\|false }` | 봇이 보내는 **모든 DM**(DMChannel.send)을 보내기 전에 본다. 허용 밖 링크 · 계좌번호 꼴이면 `warn` = 보내고 알림 · `block` = 안 보내고 알림. `footer` = DM 끝에 「유비서는 DM으로 결제 · 입금을 요청하지 않아요」 한 줄 |
| `anti_scam:impostor` | `{ mode: "off"\|"on" }` | 이름 · 별명이 유비서 · 운영진 흉내면 알림(추방 · 차단 없음). 들어올 때 · 이름 바꿀 때 · 켜진 채로 기동할 때 전원 1회 |
| `anti_scam:spam` | `{ mode: "off"\|"warn"\|"act" }` | 새 계정(가입 14일 미만 또는 서버 입장 24시간 미만)이 10분에 3개 채널 이상 허용 밖 링크, 또는 누구든 「입금 · 계좌 · 결제하기 · 쿠폰」 말 + 허용 밖 링크 → `act` = 글 지움 + 새 계정이면 채팅 1시간 막음 + 알림 |
| `anti_scam:alert_channel` | `{ id: "채널 id" }` | 알림 받을 운영진 채널. 없으면 오너 DM |

1. **DM 허용 목록** = `mriacademy.gg` · `app.mriacademy.gg` · `discord.gg` · `discord.com`(하위 도메인 포함) + 공식 그로블 카드 링크(env `GROBLE_LINK_*` 값과 **정확히 같은 주소만**) + 공식 계좌(env `PAY_BANK_ACCOUNT` · 숫자만 비교). 휴대폰 번호 꼴(01x) · 20으로 시작하는 날짜 숫자는 계좌로 세지 않는다.
2. **충돌 — 결정 필요(무리)**: 지금 봇은 레벨 테스트 안내(§intake-cards DM ② · go-level-test)에서 **공식 계좌와 그로블 카드 링크를 DM 으로 보낸다.** 「유비서는 DM으로 결제 · 입금을 요청하지 않아요」와 부딪친다.
   - (가) 지금처럼 공식 계좌 · 링크만 통과시키고 고정 한 줄은 「공식 계좌는 mriacademy.gg 에 적힌 것 하나뿐이에요」로 바꾼다
   - (나) DM 에서 계좌 · 링크를 빼고 「mriacademy.gg 에서 직접」으로 바꾼다(신청 흐름 문구 수정 PR 따로 · 결제 트랙 협의)
   - 결정 전에는 `footer: false` 로 둔다.
3. **사칭 이름 판정**: NFKC → 소문자 → 흉내 글자(0→o · 1→l · 키릴 а→a 등) → 글자 · 한글만 남김. 센 말(유비서 · yubiseo · 관리자 · 운영자 · 운영진 · admin · staff · support · 모더 · moderator · 고객센터)은 있기만 해도, 약한 말(mri · mriacademy · 엠알아이 · gmi)은 「봇 · 공식 · 운영 · 관리 · 결제 · 상담 · 센터」와 함께일 때만. 유비서 · yubiseo 는 한 글자 다름 · 이웃 글자 뒤바꿈까지. 봇 자신 · `STAFF_DISCORD_IDS` · 오너 · 관리자 권한(Administrator · ManageGuild)은 빼고 본다.
4. **오너 명령(MRI ACADEMY 서버)**: `/사칭신고판` = 지금 채널에 「사칭 신고하기」 버튼 글 → 누르면 창(보낸 계정 · 받은 내용) → 알림 채널로 + 신고자에게 화면 안내 + DM 「확인했어요 … 절대 입금하지 마세요」 · 30분 안에 그 DM 에 올린 스크린샷은 알림 채널로 넘긴다. `/공식계정안내` = 지금 채널에 공식 봇 · 결제 창구 안내 글(고정은 무리 손).
5. **무리 손**: 서버 설정 → 개인정보 보호(「서버 멤버의 DM 허용」 기본값 끄기) · 서버 설정 → 자동 관리(AutoMod) 「입금 · 계좌 · 결제하기 · 할인 쿠폰」 + 링크 규칙(공식 도메인 예외) · 안내 글 고정. 봇에 「멤버 타임아웃 · 메시지 관리」 권한이 없으면 `act` 는 알림만 남는다(알림에 「막기 실패」로 보인다).
6. **켜는 순서**: 알림 채널 id → `impostor: on` + `spam: warn` + `dm_guard: warn` 로 하루 → 오탐 없으면 `spam: act` · `dm_guard: block`.
7. **패널 · 서버 정리(주문함 [24] · 무리 직접 지시 11/27 · `server-ops.cjs`)**: ops_state `anti_scam:panel` `{ go: true }` → 봇이 「🛡️│공식계정-사칭신고」(모두 읽기만)를 만들고 공식 계정 안내 + 「사칭 신고하기」 버튼 글을 올려 고정(결과 `anti_scam:panel_result`). ops_state `server_audit:run` `{ go: true }` → 채널 전수(이름 · 카테고리 · 30일 글 수 · 마지막 글 · @everyone 보기 · 보기 허용 역할 · 고정 수)와 **오너 글 본문**만 모은다(다른 사람 글은 수만 · 결과 `server_audit:result`). 둘 다 읽기 · 더하기만이고 채널 삭제 · 글 삭제 · 역할 변경은 하지 않는다 — 지울 후보는 보관 카테고리로 옮긴 뒤 무리 확인. 보관 옮기기 = ops_state `server_ops:archive` `{ go: true, category: "🗄️ 보관", channels: [id…] }` → 채널을 그 카테고리로 옮기고 @everyone 쓰기만 막는다(보기 권한 · 글은 그대로 · 결과 `server_ops:archive_result`). 패널 글 고치기 = ops_state `anti_scam:panel_edit` `{ go: true, v }`(v 가 바뀔 때 한 번 · 오너 11/27 「부계정으로 요청하지 않고 피해 보상 안 함」 문구 + 공식 계정 목록 = 원장 `MRI_OWNER_ID` + 트레이너 `TRAINER_MAP` · 버튼 「🚨 사칭 신고」). 실행 전 결과 키에 `running` 을 먼저 찍어 저장 실패 때 2분마다 다시 돌지 않게 한다(검수 권장 11/27).

## 9.86 원장 직강 새 상품 3종 — 지정 8회 · 주말 자유반 · 통합반 (2026-11-27 · 총무 주문 · **오너 OK 11/27 원문 「그렇게가자」** · 추가 원문 「대신 주말 오후 1시~6시는 초중심화 모두 경쟁전으로수업해」) · 계약(이 절) → 서버(경비) → 사이트 · 디자인 · 가격 문구 공개 전 오너 확인(토스 심사)

> 수업 구조 = 「평일에 배우고 주말에 써먹기」. 이론 · 진도는 ① 지정 8회, 실전 경쟁전은 ② 주말 자유반.

### 9.86.1 상품표
| 키 | 상품 | 무엇 | 가격 |
|---|---|---|---|
| `fixed8_basic` · `fixed8_mid` · `fixed8_adv` | ① 지정 8회 초급 · 중급 · 심화 | 1회 3시간 · 4주 · **고정 요일 · 시간**. 칸 = 토요일 07~12시, 18시 이후 · 일요일 07~12시, 22시 이후(처음엔 주말 하루 한 칸만) + 평일 저녁. 새 신청은 수·일 18:30~22:00을 받지 않는다(2027-01-01 오너 확정 · §9.91.2) | 250,000 · 270,000 · 290,000 (지금 직강 8회 가격 그대로) |
| `weekend_free` | ② 주말 자유반 | **토 · 일 13~18시** · 4주 · 레벨 구분 없이(초급 · 중급 · 심화 함께) **실전 경쟁전 수업**. 팀은 원장이 그날 섞어 짠다. 첫 달 정원 **6명** · 주말반은 시간 프리 · 자리 최우선 배정 → 그다음 개인 참여생(참여 시 똑같이 1시간씩 차감) · **매주 금요일 주말반 인원에게 참여 가능한 요일 · 시간대 확답을 받고 진행**(2027-01-01 오너 확정) | 월 249,000 · **직강 수강생 199,000** |
| `weekend_trial` | ② 체험 1일 | 주말 자유반 하루 | 39,000 · **등록하면 첫 결제에서 차감** |
| `combo` | ③ 통합반 = ① + ② | 지정 8회 + 주말 자유반 4주 | ~~399,000~~ → **449,000** (9.86.6 · 11/27 15:3x 변경) |
- 13~15 / 15~18 시간대 나누기 안은 **폐기**(11/27 추가 원문).

### 9.86.2 공통 규칙
1. **레벨 테스트 먼저**(§9.82.2 레벨 테스트 20,000 · 48시간 안 등록 차감 규칙 그대로).
2. **판수 · P 차감 없음 — 시간제.** 지갑(§9.78)에 P 를 넣지 않는다. 출석은 직강 출석(`course_sessions` · `course_attendance`)으로 남긴다.
3. **노쇼 2회면 예약 우선순위를 뒤로**(주말 자유반 정원 다툼에서 뒤 순서) — **돈은 깎지 않는다.**
4. **환불 = 남은 주말 수 비례 · 위약금 없음.** 지정 8회는 남은 회차 비례(지금 직강 환불식 그대로). 통합반은 ① · ② 를 각각 비례로 계산해 더한다 — 나누는 비율은 9.86.4 확인 1.
5. **녹화 동의** 받는다(신청 화면 체크 · 기존 공개 동의 `publication_consents` 와 같은 방식).
6. **트레이너 지급 없음**(원장 직강). 정산 엔진(`computeStudent`)은 이 상품 결제를 판수 결제로 세지 않는다 — `kind` 는 직강 계열(`course`)로 기록해 레슨 · 세트 필터(`["lesson","set"]`)에 걸리지 않게 한다.
7. 체험 39,000 차감은 레벨 테스트 차감과 같은 칸(`payments.promo_credit` · §9.82.2 · DDL §110)에 넣는다 — 아카데미 부담 프로모션.

### 9.86.3 서버가 할 일 (경비 · 구현 PR 따로)
- 상품표 정본 1곳(`config/payments.js` 또는 §9.82 상품표 옆)에 위 키 · 가격 추가. 사이트 · 앱은 표를 받아 쓴다(복제 금지).
- 주말 자유반 예약: 토 · 일 날짜별 정원 6 · 마감 = 전날 21:00 KST · 노쇼 2회 이상이면 대기 순번 뒤로(자리 다툼 때만).
- 직강 수강생 할인 판정: 9.86.4 확인 2 답이 오면 그대로.

### 9.86.4 확인 필요 (총무 → 무리)
1. **통합반 399,000 은 레벨과 상관없이 같은 값인가요?** (① 이 초급 250,000 · 심화 290,000 으로 다르다) — 환불 때 ① · ② 나누는 비율도 이걸로 정한다. 경비 제안: 레벨 무관 399,000 · 환불 비율은 정가 비(① 정가 : 249,000).
2. **「직강 수강생 199,000」의 직강 수강생 = ① 지정 8회를 지금 듣는 사람(같은 달)인가요, 예전에 직강을 산 적 있는 사람 전부인가요?**
3. 지정 8회 「주말 하루 한 칸만」은 첫 달만인가요, 정원이 찰 때까지인가요?

### 9.86.5 이무리 직강 신청 자격 (2026-11-27 · 총무 주문 · 오너 원문 「차피이무리직강 신청기준을 크리스탈 220딜 이상 or 레벨테스트 합격으로 기준할거임」 · 판수 「50판」 · 시즌 「최근2」 · **오너 OK 11/27 「응」**)
- **대상 상품**: 이무리 직강 전부 — ① 지정 8회 · ② 주말 자유반 · ③ 통합반 · 기존 직강 8회.
- **자격 = 둘 중 하나**
  1. **경쟁전 기록**: 최근 2시즌(현재 시즌 · 직전 시즌) 중 **한 시즌이라도** 아래 셋을 모두 채운다 — 경쟁전 **크리스탈 이상**(`TIER_RANK` Crystal = 5 이상 · 서바이버 포함) · **평균 딜량 220 이상** · **경쟁전 50판 이상**. 셋은 같은 시즌 · 같은 계정 기준(시즌을 섞지 않는다).
  2. **레벨 테스트 합격**(§9.82.2 레벨 테스트).
- **1번을 채우면 레벨 테스트를 건너뛴다.** 9/28 「신규는 전부 레벨 테스트부터」는 **이무리 직강에 한해** 이 절이 대신한다(트레이너 레슨은 9/28 규칙 그대로).
- **확인 방법 = 등록 계정 PUBG API 자동 판정** — 말 · 캡처만으로 인정하지 않는다. 서버가 등록된 계정(`students.pubg_id` · 플랫폼 steam/kakao 따로)으로 `pubgRankedByAccount` 를 시즌 2개 조회한다(10 RPM 페이싱 · `pubgGet` 캐시). 계정이 등록 안 돼 있으면 「계정 등록 먼저」.
- **미달이면** 레벨 테스트로 안내 → 레벨 테스트 불합격이면 트레이너 레슨으로 안내(신청은 받지 않는다 · 돈 받기 전 판정).
- **구현 정본(경비 · `direct-eligibility.cjs`)**: 티어 = 그 시즌 **최고 티어**(`bestTier` · 없으면 현재 티어 · 서바이버 포함). 모드는 TPP 스쿼드 · FPP 스쿼드를 **각각** 본다(한 모드 안에서 셋을 채워야 한다 · 모드를 섞지 않는다). 계정 = 명부(`students.discord_id` → `pubg_platform` · `pubg_account_id`) · 명부에 없으면 `?platform=steam|kakao&name=닉`(신청 화면에 적은 닉을 API 로 해석). 응답 `{ eligible, via: "ranked"|null, seasonId, mode, tier, avgDamage, games }` 또는 `{ eligible: false, reason: "below_rule"|"no_ranked", closest }` + `platform` · `source: "roster"|"name"` · `checkedAt` · `rule`. 오류 `401 login_required` · `400 account_required` · `404 player_not_found` · `429 pubg_busy` · `502 pubg_error`.
- **검수-3 답(11/27) — 이름 경로는 생략 근거가 아니다**: `source: "name"`(명부에 계정 없음 · 닉으로 조회)이면 `{ eligible: null, reason: "account_unverified", preview: { meets, seasonId, mode, tier, avgDamage, games | closest } }` — 화면은 「계정 등록 먼저」를 보이고 레벨 테스트 생략을 해 주지 않는다. **레벨 테스트 생략(`eligible: true`)은 명부에 연결된 계정(`source: "roster"`)만.** 위 「말만으로 인정하지 않는다 · 계정 등록 먼저」와 같은 뜻이다(이름 조회 허용 줄은 미리보기 용도로 좁힌다).
- **검수-2 답(11/27)** ① **조회 실패(429 · 5xx · 네트워크)는 「미달」이 아니다** — `{ eligible: null, reason: "check_failed", error, status, retryAfterSec }`. 화면은 「지금 기록을 못 불러왔어요 · 잠시 뒤 다시」로 보이고 레벨 테스트로 넘기지 않는다. 429 는 60초 쉬고 다시. 시즌 하나라도 실패하면 전체를 check_failed 로 본다(빈 시즌을 「기록 없음」으로 읽지 않는다 · 404 = 그 시즌 경쟁전 미참여만 「기록 없음」). ② 「크리스탈 이상」 = **그 시즌 최고 티어**(`bestTier`). ③ 평균 220딜 · 50판은 **모드별**(TPP 스쿼드 · FPP 스쿼드 각각 · 합산 안 함).
- 판정 결과는 신청 행에 남긴다: `{ eligible: true|false, via: "ranked"|"level_test", season, tier, avgDamage, games, checkedAt }` — 화면에는 「크리스탈 · 평균 231딜 · 64판(43시즌) 충족」처럼 숫자로.
- **서버가 할 일(구현 PR 따로)**: `GET /api/direct/eligibility`(로그인 수강생 본인) → 위 판정 JSON. 사이트 직강 신청 화면 · 유비서 안내 · 사용설명서가 이 값을 받아 쓴다(기준 숫자를 화면에 복제하지 않는다 — 응답에 `rule: { minTier: "Crystal", minAvgDamage: 220, minGames: 50, seasons: 2 }` 를 같이 준다).
- 사이트 · 안내문 · 사용설명서 문구는 각 담당이 같은 PR 묶음에서 고친다(규칙을 바꾸는 코드는 설명 화면도 같이 고친다).

### 9.86.6 직강 가격 단일화 · 오늘 반영 (2026-11-27 14:4x · 총무 주문 · **오너 OK 11/27** 원문 「8회 29만원 16회 55만원 어때?」 → 「차피 크리스탈 220딜 이상이라 초중급이 의미가없을듯」 · 반영 시점 원문 「난 그래서사실 지금부터 고쳐야한다봄 12월 1일이아니라」)
> 9.86.1 의 ① 지정 8회 가격(초급 · 중급 · 심화 3단)을 **이 절이 대신한다.** 신청 자격(9.86.5 · 크리스탈 · 평균 220딜 · 50판 또는 레벨 테스트 합격)이 이미 레벨을 걸러서 단계 구분이 의미가 없다.

| 키 | 상품 | 가격 |
|---|---|---|
| `direct8` | ① 지정 8회 (1회 3시간 · 고정 요일 · 시간 · 칸은 9.86.1 그대로) | **290,000** |
| `direct16` | ① 지정 16회 (8회 두 묶음 · 같은 칸) | **550,000** |
| `weekend_free` · `weekend_trial` · `combo` | ② 주말 자유반 · 체험 · ③ 통합반 | ~~9.86.1(249,000 · 직강생 199,000 · 통합반 449,000)~~ → **2026-12-13 정본(9.86.7): 주말 자유반 199,000 · 직강생 149,000 · 체험 39,000 · 통합반 429,000** |
- 옛 키 `fixed8_basic` · `fixed8_mid` · `fixed8_adv` 는 **쓰지 않는다**(새 신청은 `direct8` · `direct16` 만). 이미 결제한 직강(옛 8회 · 12회)은 산 값 그대로 유효 · 환불도 산 값 기준.
- **세트(초급 · 중급 · 심화)는 무리 결정 전까지 화면에서 내린다** — 없는 가격을 팔지 않는다. 이미 산 세트는 그대로 유효. 서버 상품표에서 지우지 않는다(옛 결제 대조용) · 화면 노출만 끈다.
- **적용 시점 = 11월 27일 결제분부터.** 문구 「12월 1일 결제분부터」는 「11월 27일 결제분부터」로 바꾼다. 기존 수강생 유예(판 = 1P · 12/31까지 옛 가격 한 번 더)는 그대로.
- 9.86.4 확인 1(통합반 레벨별 값)은 **해소** — 레벨 구분이 없어져 하나. 환불 때 ① · ② 나누는 비율 = 정가 비(290,000 : 249,000).
- **통합반 = 449,000** (오너 OK 11/27 원문 「그래통합반 그가격으로해」 · 총무 추천 449,000 에 대한 답). 구성 = 지정 8회 + 주말 자유반 4주(1달). 따로 사면 539,000 → 90,000 이득. 이전 표기 399,000 은 폐기.
- **경비 제안(무리 확인 전 · 9.86.4 확인 4)**: 16회 환불 = 남은 회차 × (550,000 ÷ 16) · 위약금 없음(직강 환불식 그대로 · 원 단위 버림). 회차 기록(`course_sessions`)은 1~16회로 이어서 만든다. 16회 기간(8주 · 같은 칸)도 확인 대상.
- **판수 · 결제 · 정산 계산 코드가 바뀌는 구현은 별도 PR**(CLAUDE.md B-1 · 오너 OK 위 원문). 이 절은 계약만 바꾼다. 상품표 정본은 9.86.3 의 한 곳 · 사이트 · 앱은 받아 쓴다(복제 금지).
- 가격 문구는 토스 심사 대상 — 사이트 반영은 이 절 머지 뒤 사이트 PR 에서(대회 · 행사 시간 금 18:30 뒤 머지 금지).

### 9.86.7 주말 자유반 · 통합반 가격 인하 및 설명 문구 정비 (2026-12-13 · 오너 OK 「낮춰서 많이」 · q_1797181)
> 9.86.1 · 9.86.6 의 주말 자유반 · 직강생가 · 통합반 가격 및 설명 문구를 **2026-12-13 정본으로 대체**한다. 신규 신청분부터 적용하며, 기존 결제 건에는 소급하지 않는다.

| 키 | 상품 | 변경 전 (11/27) | 변경 후 (2026-12-13 정본) | 비고 |
|---|---|---:|---:|---|
| `weekend` (`weekend_free`) | 주말 자유반 (월) | 249,000원 | **199,000원** | 신규 신청분부터 적용 |
| `weekendDirect` | 주말 자유반 직강생가 (월) | 199,000원 | **149,000원** | 신규 신청분부터 적용 |
| `weekendTrial` (`weekend_trial`) | 주말 자유반 체험 | 39,000원 | **39,000원** | 유지 · 등록하면 차감 |
| `combo` | 통합반 (지정 8회 + 주말 자유반 4주) | 449,000원 | **429,000원** | 따로 사면 489,000원 → 60,000원 이득 |

- **정본 설명 문구**: 「토 · 일 13~18시 언제든 들어와서 경쟁전으로 수업 · 오는 날만큼 배워 가요」
  - "월 40시간", "시간당 ○○원", "주 10시간" 같은 **시간 계산 문구는 전부 금지(넣지 않는다)**.
- **환불 기준(약관 제7조 정합)**: 주말 자유반은 시작 전 전액 환불 · 시작 후 남은 주말 수 비례 환불(위약금 없음). 통합반은 지정 8회분과 주말 자유반 4주분을 **정가 비(290,000 : 199,000)** 로 나눠 각각 남은 회차 · 남은 주말 수 비례 환불(위약금 없음). 개정 이전 결제 건은 결제 당시 금액 기준 유지(소급 없음).
- **단일 정본 반영 위치**: `config/payments.js`(`WEEKEND_BUNDLE_PRICES` · `WEEKEND_FREE_DESC` · `DEPOSIT_PRODUCTS`), `index.html`(가격 카드 · JSON-LD · 직강 환불 안내), `terms.html`(제7조 · 부칙 제8항), `price-book.cjs`(챗봇), `yubi-leveltest.cjs` · `yubi-test.html`(추천 트랙).

## 9.87 배린이반 — 월 99,000원 구독반 · 선착순 10명 (2026-11-27 · 총무 주문 · **오너 OK 11/27** 원문 「ㅇㅋ 그렇게하자 선착순 10명만 받아서 키설정부터 리플레이, 훈련법 숙제검사를 그룹적으로도 개인디엠으로도 해드리는거로 -> 2달 수강하게되면 GmI 클랜 테스트생기회」) · 계약(이 절) → 서버(경비 · DDL §112 더하기만) → 사이트(약관 · 상품 카드) · 수강생 앱(반장)

> 판수(P)가 없는 **첫 월 단위 상품**이다. 판수 · 정산 계산식(`computeStudent` · `computeTrainer` · `computeStaffSalary`)은 바꾸지 않는다.

### 9.87.1 상품
| 키 | 이름 | 가격 | 단위 | 정원 | 담당 |
|---|---|---|---|---|---|
| `beginner_monthly` | 배린이반 | **99,000원 / 월** | 1달 = 결제일부터 4주(28일) | **선착순 10명** (그 달 수강 중인 사람 기준) | 원장 이무리 |
- 하는 일: 키 설정부터 · 리플레이 · 훈련법 · **숙제 검사**(그룹 채널 + 개인 DM 둘 다).
- **레벨 테스트 없이 시작**한다(§9.82.2 · 9/28 「신규는 레벨 테스트부터」의 예외 — 이 상품에 한해).
- **판수 차감 없음** · 지갑(§9.78)에 P 를 넣지 않는다 · 예약 슬롯(`slot_bookings`)을 쓰지 않는다.
- **트레이너 지급 없음**(원장 직강 · 트레이너 지급율 0.70 계열 해당 없음).
- 정원: 그 날짜에 수강 중(9.87.4 `status='active'` 이고 기간 안)인 사람이 10명이면 11번째 결제 신청은 받지 않고 「대기」로 안내한다(돈 받기 전 판정). 순서 = 결제 확인 시각.

### 9.87.2 환불 (방문판매법 계속거래 — 중도 해지 가능) · **사이트 약관 제7조에 아래 문구를 그대로 쓴다**
> 배린이반은 매달 새로 결제하는 계속 거래 상품이며, 언제든 해지할 수 있습니다. 수강 시작 전에 해지하면 그 달 결제 금액 전액을 돌려드립니다. 수강 시작 후 해지하면 그 달 4주 중 남은 주 수만큼 비례해 돌려드리며(99,000원 × 남은 주 ÷ 4, 원 단위 버림), 위약금은 받지 않습니다. 해지 신청은 디스코드 문의 또는 원장 DM으로 받으며, 해지한 다음 달부터는 결제가 청구되지 않습니다.
- **운영 화면 대조(11/27 16:02 · 사이트 #734)**: 약관 제7조 표에 「배린이반(월 이용권 · 결제일로부터 4주) · 시작 전 전액 환불, 시작 후 남은 주만큼 비례 환불해요 · 위약금 없음」이 올라가 있다 — 금액 · 기간 · 환불 방식은 위 정본과 같다. **빠진 것 1개**: 「매달 결제하는 계속 거래이며 언제든 해지할 수 있고, 해지한 다음 달부터는 청구되지 않는다」(방문판매법 계속거래 중도 해지 고지 · 주문 원문 요구). 사이트가 위 줄에 이 한 문장을 더하면 정본과 맞는다. 위 인용 문단을 그대로 쓰지 않아도 되고, 표 줄 + 이 한 문장이면 된다.
- 「시작」 = 그 달 첫 숙제 · 수업 안내가 나간 시각(없으면 결제일 + 1일 00:00 KST).
- **남은 주** = 4 − (시작일부터 해지 신청일까지 지난 날 ÷ 7, 올림) · 0 아래면 0. 예: 시작 3일째 해지 → 지난 주 1 → 남은 3주 → 74,250원. (경비 제안 — 진행 중인 주는 쓴 주로 센다. 무리 확인 1)
- 자동 결제는 없다 — 매달 수강생이 결제해야 다음 달이 열린다(「청구되지 않습니다」는 다음 달 안내 DM 을 보내지 않는다는 뜻).
- 환불 실행은 기존처럼 오너 손(결제 · 환불은 Level 0). 서버는 금액 계산만 보여 준다.

### 9.87.3 결제 기록 — `payments` (설계 · 칸 추가 없음)
- 한 달 결제 = `payments` **한 줄**: `kind='course'` · `games=0` · `course_id=null` · `lesson_enrollment_id=null` · `amount=99000`(실제 받은 돈) · `pay_channel` 그대로(groble · transfer …) · `memo='배린이반 N개월째'`.
- `kind='course'` 를 쓰는 이유: 레슨 · 세트 필터(`["lesson","set"]`)에 걸리지 않아 판수 · 트레이너 정산에 섞이지 않고, 빵다 6%(kind='lesson' 한정)에도 들어가지 않는다 — §9.86.2-6 과 같은 규칙. **`payments_kind_check` 는 바꾸지 않는다.**
- 패널 결제 목록에서 `course_id` 없는 course 결제는 「unlinked」로 보이므로, 구현 PR 에서 9.87.4 의 `payment_id` 로 이어진 줄은 「배린이반」으로 표시한다.
- 환불하면 기존 방식 그대로 `kind='refund'` 줄 + 9.87.4 의 그 달 줄 `status='refunded'` · `refunded_amount`.

### 9.87.4 수강 개월 수 — 새 표 `membership_months` (DDL §112 · 더하기만 · 실행은 구현 PR 에서 스냅샷 → 실행 → 검증 → `notify pgrst`)
```sql
create table if not exists public.membership_months (
  id bigint generated always as identity primary key,
  student_id bigint not null references public.students(id),
  product text not null check (product in ('beginner_monthly')),
  month_no int not null check (month_no >= 1),          -- 그 사람의 몇 번째 달
  starts_on date not null,
  ends_on date not null,                                -- starts_on + 27일
  payment_id bigint unique references public.payments(id),
  status text not null default 'active' check (status in ('active','done','refunded','cancelled')),
  refunded_amount int check (refunded_amount is null or refunded_amount >= 0),
  created_at timestamptz not null default now(),
  unique (student_id, product, month_no)
);
alter table public.membership_months enable row level security;   -- service_role 만
```
- **수강 개월 수** = 그 수강생의 `status in ('active','done')` 이고 `ends_on < 오늘(KST)` 인 줄 수(끝까지 들은 달만). 환불 · 취소한 달은 세지 않는다. 연속이 아니어도 누적으로 센다(경비 제안 · 무리 확인 2).
- 정원 판정 = `product='beginner_monthly' and status='active' and 오늘 between starts_on and ends_on` 인 줄 수 < 10.
- 3곳 동시 수정 규칙: `supabase_admin_panel.sql` §112 · `server.js` `SCHEMA_OPTIONAL`(쓰기 경로가 생기면 `REQUIRED_SCHEMA`) · 실제 DB.

### 9.87.5 2달 → GmI 클랜 테스트생 기회
- 조건 = 9.87.4 수강 개월 수 **2 이상**. 서버는 `GET /api/me` 에 `beginnerMonths` · `clanTestEligible`(boolean)을 붙여 준다(구현 PR).
- 테스트생 **등록 자체는 GmI 소관**(클랜CODE · `clan_registry` 아님 · v1 은 오너 · 클랜장 손). 이 절은 「조건을 채웠다」까지만 알려 주고 역할 · 채널을 건드리지 않는다.
- 화면 문구는 「2달 수강하면 GmI 클랜 테스트생에 도전할 수 있어요」 — 합격 보장처럼 쓰지 않는다.

### 9.87.6 확인 필요 (총무 → 무리)
1. 환불의 「진행 중인 주」를 쓴 주로 셀지(경비 제안) · 남은 주로 셀지.
2. 클랜 테스트생 조건 2달은 연속이어야 하는지 · 누적이면 되는지(경비 제안 = 누적).
3. 정원 10명은 「그 달 동시 수강 10명」인지 · 「상품 전체 누적 10명」인지(경비 제안 = 동시 10명 · 빈자리 나면 다음 사람).
## 9.75 유비서 앱 길잡이 — 앱 안 쓰는 수강생을 설치 → 연결 → 로그인 → 첫 예약까지 (2026-11-14 · 총무 주문 · 오너 05:35 「수강생분들 어플깔도록앱이다인도하고 사용방법 자세히 할때까지 도움드려야함」 · 「유비서디코앱말하는거임」) · **계약(이 절) + 서버(경비 · 스위치 꺼진 채 · Draft)** · DDL §105(더하기만 · 실행 전) · env 없음 · 앱 화면 변경 없음

### 9.75.1 단계 (active 수강생만 · `app-guide.cjs` `stageOf`)
| 단계 | 뜻 | 판정에 쓰는 것 |
|---|---|---|
| 0 미연결 | 디코 계정이 명부에 없음 | `students.discord_id` 없음 |
| 1 연결됨 · 로그인 전 | 디코는 있는데 앱을 연 흔적이 없음 | 아래 2 · 3 이 아님 |
| 2 로그인함 · 예약 0 | 앱을 열었는데 예약이 없음 | `student_app_seen.first_seen_at`(§105) · 없으면 옛 흔적 = 승인된 연결 신청(`student_link_requests.status = approved`) · 본인이 쓴 복기(`lesson_reviews.author_role = student`) · 일기(`lesson_journals`) |
| 3 첫 예약 완료(졸업) | 앱에서 직접 예약을 잡음 | `student_app_seen.first_self_booking_at`(§105) · §105 전 기록은 `slot_bookings` 줄이 하나라도 있으면(근사) |
- 0 단계가 3 보다 먼저다 — 트레이너가 대신 잡은 예약만 있는 미연결 수강생은 0.

### 9.75.2 없던 것과 §105 (더하기만)
- 지금 DB 에는 **앱 로그인 기록 · 예약을 누가 잡았는지**가 없다(`slot_bookings` 에 예약한 사람 칸 없음). 그래서 단계 1 · 2 · 3 을 정확히 가르려면 표 하나가 필요하다.
- **§105 `student_app_seen`**(새 표 · 칸 4): `student_id` · `first_seen_at` · `last_seen_at` · `first_self_booking_at`. 서버가 적는 곳 두 군데뿐:
  - 수강생 포털 인증(`requireStudent`)을 통과할 때 — 30분에 한 번 `last_seen_at`(처음이면 `first_seen_at` 도 생김)
  - 수강생 앱 예약(`POST /api/student-portal/bookings`)이 성공할 때 — `first_self_booking_at` 이 비어 있으면 한 번
- 표가 없거나 쓰기가 실패해도 앱 요청은 그대로 간다(로그 한 줄 · 조용히 건너뜀). 실행 전에는 9.75.1 의 「옛 흔적 · 근사」로 돈다.
- 판수 · 결제 · 정산 · 예약 규칙과 무관. 실행 순서 = 스냅샷 → 실행 → 검증 → `notify pgrst` (`supabase_admin_panel.sql` §105).

### 9.75.3 DM (1 · 2 단계에만 · 0 은 봇이 디코를 몰라서 못 보낸다 → 9.75.5 명단으로 트레이너가)
- 한 통 = 문안 1개 + **영상 보기**(링크 · 있으면) + **했어요** + **막혔어요** + **그만 받기**.
- 문안 자리 = ops_state `app_guide:copy` `{ "1": { "text": "…", "video": "https://…" }, "2": { … } }` — **총무가 오너 확인 받아 넣는다**. 문안이 없는 단계는 보내지 않는다. 영상은 `https://` 만.
- **했어요** → 그 단계는 다시 안 보냄(다음 단계로 올라가면 그 단계 안내가 감) · 답 「좋아요! 다음 단계가 있으면 내일 다시 알려 드릴게요」
- **막혔어요** → 원장 + 담당 트레이너 DM 「🧭 앱 길잡이 · #번호 · n단계(…)에서 막혔어요 — 디스코드로 연락해 주세요」 · 수강생 답 「담당 트레이너에게 알렸어요, 곧 디스코드로 연락이 갈 거예요 💬」
- **그만 받기** → 그 사람은 끝 · 답 「앱 안내 DM을 껐어요, 다시 받고 싶으면 담당 트레이너에게 말해 주세요」
- 버튼은 본인만(디코 id 대조).

### 9.75.4 규칙
- 한 사람에게 **하루 1통** · 모두 **3통까지** · **21시 ~ 10시(KST) 안 보냄** · 「그만 받기」면 끝 · **active 만**
- 보내기가 실패하면(디코 DM 막힘 등) 그 사람은 **다시 보내지 않는다**(재시도 없음 · 상태에 실패 코드)
- 스위치 = ops_state `app_guide:on` `{ "on": true, "only": [수강생 번호], "testDiscordId": "…" }` — **행 없음 = 꺼짐(지금)**. 켜는 건 오너 「보내」 뒤. `only` 가 있으면 그 수강생에게만.
- 상태 = ops_state `app_guide:state` `{ students: { 번호: { sent, day, stop, failed, done, stuck } } }` · 10분마다 돈다.
- 시험 = ops_state `app_guide:test` `{ "id": "t1", "stage": 1, "to": "owner" | "test" }` — 원장 DM 또는 스위치의 `testDiscordId`(오너 부계정 saivor · 오너 확인 뒤 세션이 넣음)에만 견본 1통. 같은 id 는 한 번. 스위치가 꺼져 있어도 견본은 간다.

### 9.75.5 오너 조회 — `/앱길잡이` (MRI 서버 · 오너만 · 나만 보기)
- 첫 줄: `active n명 — 0 미연결 a · 1 연결됨 · 로그인 전 b · 2 로그인함 · 예약 0 c · 3 첫 예약 완료 d`
- 0 · 1 · 2 단계 명단: `#번호 본명 · 디코 닉(서버 닉 → 표시 이름 → 사용자명 · 미연결은 「디코 없음」) · 담당 트레이너` · 2,000자마다 나눠서. 3 단계는 수만.
- 오너가 아니면 「오너만 쓸 수 있어」.

### 9.75.6 11/14 실측 (읽기만)
- active **90** · 디코 연결 **32** · 최근 30일 예약 **19**(총무 실측과 같음)
- 단계(옛 흔적 기준): **0 = 58** · **1 = 0** · **2 = 12** · **3 = 20**. 미연결 58명 중 6명은 트레이너가 대신 잡은 예약이 있다(0 단계로 센다).
- 뜻: DM 으로 데려갈 수 있는 사람은 지금 **12명(2 단계)** 이고, 큰 덩어리는 **0 단계 58명**이다. 이 58명은 봇이 디코를 몰라 DM 을 못 보내므로, `/앱길잡이` 명단으로 담당 트레이너가 연결(계정 연결 신청)부터 손으로 데려와야 한다.

## 9.76 그로블 미등록 결제 승인 카드 — 대조에서 잡힌 결제를 오너 승인 한 번으로 등록 (2026-11-19 · 총무 주문 · **오너 OK 11/19 00:1x 「결제 확인 → 승인 카드」**) · **계약(이 절) → DDL §106(더하기만 · 칸 1개 + 유일 제약) → 서버(경비 · Draft · DDL 확인 전까지) → 오너 「켜」** · env 없음 · 판수 · 결제 · 정산 계산식은 바꾸지 않는다

> 계기: 11/18 22시대 그로블 「PUBG 레슨 10판 · 현태」 카드 결제 1건이 장부에 안 들어왔다. 그로블 결제는 앱 입금 신청(§9.5)으로만 장부에 들어오는데, 앱 계정이 없는 새 수강생이 그로블에서 바로 사면 길이 없다. 하루 3번 그로블 대조(세션 예약 작업)가 차이를 잡았지만 보고 한 줄에서 끝났다. 이 건은 오너 OK 11/19 로 손 등록했다(#167 · 결제 303).

### 9.76.1 감지 — 기존 대조를 그대로 쓴다
- 하루 3번 그로블 대조(세션 예약 작업)가 날짜별 「그로블 n건 · 금액 / 장부 n건 · 금액」을 맞댄다. **그로블 쪽이 많은 날**만 대상이다.
- 세션이 차이 1건마다 ops_state `groble_gap:request` 에 한 줄 쓴다:
  `{ key, date, product, productCode?, amount, buyer?, orderNo?, trainerHint? }`
  - `key` = 그로블 주문번호가 있으면 `groble:{주문번호}`, 없으면 `groble:{날짜}:{상품코드}:{그날 순번}`. 같은 key 는 두 번 쓰지 않는다.
  - ⚠️ 실측(11/19): 그로블 연결 도구는 날짜 · 상품별 **건수와 금액**만 준다. 주문번호 · 구매자 이름은 안 준다. 그래서 `orderNo` · `buyer` 는 비어 올 수 있고, 카드에서 오너가 채운다(9.76.2).
- 세션은 장부에 쓰지 않는다. 쓰는 건 봇의 승인 처리(9.76.3)뿐이다.

### 9.76.2 카드 — 오너 DM 1통
- 봇이 1분마다 `groble_gap:request` 를 읽고 새 key 마다 **원장 DM** 에 카드 1장을 보낸다(같은 key 는 한 번).
- 카드 내용: 결제 날짜(KST) · 상품 이름 · 금액 · 그로블 구매자 이름(있으면) · 주문번호(있으면) · 담당 트레이너 후보(상품코드 매핑 `docs/groble-payment-automation.md` §1 — 현태 · 준구 상품은 그 사람, 공용 상품은 비움). **수강생 개인정보는 이름까지만.** 연락처 · 계좌는 카드에 없다.
- 버튼: **[승인] [보류]**. 승인을 누르면 작은 입력 창이 뜬다 — 수강생(기존 #번호 또는 「새로」 + 이름 · 디코 닉), 담당 트레이너(후보가 기본값), 주문번호(비어 있으면 입력 · 그로블 화면에서 확인). 메모 한 줄(예: 「영상 사용 X」)도 받는다.
- 버튼은 **오너만** 누른다(현행 결제 승인 버튼과 같은 권한 규칙). 다른 사람이 누르면 「오너만 누를 수 있어요」.

### 9.76.3 승인하면 — 한 번에 묶어서
1. 수강생 찾기 — #번호를 고르면 그 사람, 「새로」면 `students` 새 행(status active · 담당 트레이너). 이름이 같은 사람이 이미 있으면 카드에 「같은 이름 #N 이 있어요」라고 먼저 보여 준다(자동으로 합치지 않는다).
2. 판수 상품이면 `lesson_enrollments` 1행(판수 = 상품 판수 · 담당 · paid_amount = 금액), 상담 상품이면 등록 없이 결제만.
3. `payments` 1행 — `pay_channel 'groble'` · `source 'api'` · memo 끝 `bot_approve:{승인자}`(§groble-payment-automation 2 와 같은 표식) · 새 칸 `ext_ref = key`.
4. 1~3은 한 묶음이다. 하나라도 실패하면 셋 다 안 들어가고, 카드에 「등록이 안 됐어요 · 장부 그대로」 + 오류 이름만 보인다. **자동 재시도 없음**(40판 중복 사고 교훈) — 오너가 조회로 실측한 뒤 다시 누른다.
5. 성공하면: 담당 트레이너 DM 1통(「#번호 · 상품 · 판수가 들어왔어요」) + 수강생 디코가 연결돼 있으면 앱 링크 안내 DM 1통(app.mriacademy.gg · 처음 로그인 방법 한 줄). 디코 연결이 없으면 수강생 DM 은 건너뛰고 카드에 「수강생 디코 연결 전이라 안내는 못 보냈어요」.
- 판수 · 금액 · 지급률 계산은 지금 쓰는 함수 그대로다. 이 절은 「누가 등록을 누르나」만 바꾼다. 수수료 · 순입금(fee · net)은 통장 정산 대사 때 채운다(§groble-payment-automation 2 의 net 경로 주의 그대로).

### 9.76.4 보류 · 중복
- [보류] = 카드에 「보류」 표시만. 다음 대조에서 같은 key 는 다시 카드를 만들지 않는다. 다시 꺼내려면 세션이 `groble_gap:request` 에 `{ key, reopen: true }`.
- **같은 key 는 두 번 못 들어간다** — `payments.ext_ref` 유일 제약(DDL §106). 손 등록분(11/18 #167 · 결제 303)은 key 가 없어서 대조에서 다시 잡히지 않게 세션이 `groble_gap:done` 에 그 날짜 · 상품 1건을 「손 등록」으로 적어 둔다.

### 9.76.5 DDL §106 (더하기만)
```sql
alter table public.payments add column if not exists ext_ref text;
create unique index if not exists payments_ext_ref_uniq on public.payments (ext_ref) where ext_ref is not null;
notify pgrst, 'reload schema';
```
- `server.js` `REQUIRED_SCHEMA` 에 `payments.ext_ref` 를 더한다(스키마 3곳 규칙).

### 9.76.6 스위치 · 순서
- 스위치 = ops_state `groble_gap:on` — **행 없음 = 꺼짐**(카드를 안 보낸다). 켜기는 오너가 카드 견본 1장을 본 뒤.
- 순서: 이 계약 → DDL §106 실행 · 검증 → 서버 PR(Draft · 시험 포함) → 견본 카드 1장(원장 DM) → 오너 「켜」.
- 대회 시간(목 18:30 ~ 금 18:30) 머지 금지.

## 9.77 「원장 사정 취소」 상태 + 유비서함(원장 DM) 버튼 (2026-11-19 · 총무 주문 · 오너 09:5x 「내가 일정 못 지켜서 취소된 거 확인해 두고 … 버튼 ui 추가해 두고」 · 10:0x 「유비서함에 답장해 뒀는데 이렇게 소통하는 게 맞는지」) · **계약(이 절) → 서버(경비) → 화면(반장 · 트레이너 앱 원장 화면)** · env 없음 · 판수 · 지급 계산식은 바꾸지 않는다 · ✅ **오너 OK 11/19 「OK · 판수 안 깎임」** · DDL §107 실행 완료(11/19)

### 9.77.1 「원장 사정 취소」 상태 (트레이너 쪽 사정으로 수업이 안 열린 것)
- 뜻: 트레이너(원장 포함)가 일정을 못 지켜 수업이 안 열린 예약. 수강생 노쇼(`no_show`)와 반대다.
- 저장: `slot_bookings.status = 'cancelled'` + `cancelled_at` + **새 칸 없이** 취소 사유를 `cancel_by = 'trainer'` · `cancel_reason`(필수 · 200자 이하)로 남긴다 → 이 두 칸은 더하기만 DDL(§107 · 아래)로 만든다.
- 판수: **차감 없음** — `cancelled` 는 이미 선차감 합계(`HELD_STATUSES = booked · pending_review · no_show`)에 안 들어간다. 계산식 변경 없음.
- 직강 회차: 출석 기록(`course_attendance`)을 만들지 않으니 회차도 그대로다.
- 지급: 수업 기록이 없으니 0원. 지급 계산식 변경 없음.
- 수강생 앱 문구: 「원장 사정으로 취소됐어요. 다시 잡아 드릴게요」(트레이너가 원장이 아니면 「트레이너 사정으로 …」). 수강생 탓 표시 없음.
- 보상(회차 추가 등)은 이 상태가 자동으로 주지 않는다. 오너가 따로 정한다(11/18 #110 · #90 노쇼 보상 전례).

### 9.77.2 트레이너 앱 버튼 (반장)
- 원장 화면 「지난 2주」 예약 줄에 버튼 3개: 「출석 · 완료」 · 「노쇼」 · **「원장 사정 취소」**(신규).
- 「원장 사정 취소」를 누르면 사유 입력 창(필수) → `POST /api/trainer/bookings/:id/trainer-cancel { reason }`.
- 서버는 그 예약이 `booked` · `pending_review` 일 때만 받는다. 이미 닫힌(`done` · `no_show` · `cancelled`) 예약은 409 `already_closed`. 같은 슬롯의 다른 수강생 예약은 건드리지 않는다(한 줄씩).
- 권한: 그 슬롯 트레이너 본인 또는 오너.

### 9.77.3 유비서함 버튼 — 답장 글 대신 버튼으로만 상태가 바뀐다
- 원장 DM 에 오는 알림 중 행동이 필요한 것에 버튼을 단다. 답장 글은 봇이 읽지 않는다(지금도 안 읽는다 · 11/18 #42 답장이 반영 안 된 이유).

| 알림 | 버튼 | 누르면 |
|---|---|---|
| 현금영수증 발급 요청(입금 신청 승인 뒤) | 「발급함」 | `payment_requests.cash_receipt_issued_at = now()` · `cash_receipt_issued_by = 누른 사람` (이미 있으면 「이미 발급 처리돼 있어요」) |
| 닫지 않은 수업 | 「트레이너 앱 열기」(링크 버튼) | 상태 변경 없음 — 앱에서 9.77.2 버튼으로 닫는다 |
| 신청자(상담 · 레벨 테스트) | 「확인」 | 알림에 「확인함 · 시각」 표시만. 상담 행 상태는 바꾸지 않는다 |

- 버튼은 오너만 누른다. 다른 사람이면 「오너만 누를 수 있어요」.
- 누르면 원래 알림 메시지의 버튼을 「처리됨 · 시각」으로 바꾼다(새 메시지를 더 보내지 않는다).

### 9.77.4 DDL §107 (더하기만)
```sql
alter table public.slot_bookings add column if not exists cancel_by text;
alter table public.slot_bookings add column if not exists cancel_reason text;
alter table public.slot_bookings add constraint chk_slot_bookings_cancel_by check (cancel_by is null or cancel_by in ('student','trainer','owner','system'));
alter table public.slot_bookings add constraint chk_slot_bookings_cancel_reason check (cancel_reason is null or char_length(cancel_reason) <= 200);
notify pgrst, 'reload schema';
```
- `REQUIRED_SCHEMA` 에 두 칸을 더한다(스키마 3곳 규칙).

### 9.77.5 순서
계약 → 오너 판단(9.77.1 판수 안 깎임) → DDL §107 → 서버 PR(Draft · DDL 확인 전까지) → 반장 화면 → 견본(원장 DM 버튼 1장) → 켜기. 대회 시간(목 18:30 ~ 금 18:30) 머지 금지.

## 9.78 남은 판 = 수강생 지갑 — 아무 트레이너나 예약 · 5판 미만 예약 막기 (2026-11-21 · 총무 주문 · 오너 05:15 「수강생분들이 신청하는것도 남은판수들도 자유롭게 어떤 트레이너들이든 원하는 트레이너 신청할 수 있도록 하고 5판 미만일 땐 예약 못하도록 설정해줘 추가입금하고 가능하도록」) · **계약(이 절) → 서버(경비 · DB 함수 교체 = 기존 함수 변경이라 실행은 대회 시간 밖) → 앱(반장 · 수강생 앱 · 트레이너 앱)** · env 없음 · 테이블 · 칸 추가 없음 · 지급 계산식 변경 없음

> 지금(§41 · 2026-09): 예약 게이트가 **그 칸 트레이너에게 산 판수**만 본다(`portal_remaining_for_trainer`). 준구에게 산 판으로 현태 수업을 못 잡는다. 이 절은 그 규칙을 거둔다.

### 9.78.1 규칙
- **남은 판 = 수강생 한 사람의 지갑**(`portal_remaining_games` · 이월 + 등록 − 수업 · 조정 − 선차감). 트레이너별로 나누지 않는다.
- **어느 활성 트레이너의 칸이든** 예약할 수 있다. 담당 트레이너 일치 검사는 없다.
- **남은 판 < 5 면 새 예약을 막는다** — 409 `insufficient_games`. 개인 · 그룹(참여형 · 관전형) 모두 같은 기준(5). **상담(consult) · 직강 반 수업(course)은 이 게이트를 타지 않는다**(상담은 판수 예약이 아니고, 직강은 남은 회차를 본다 — 종전 그대로).
  - 개인 수업은 길이별 차감(60분 5 · 90분 8 · 120분 10 · 150분 13 · 180분 15)이 남은 판보다 크면 종전대로 막는다. 즉 개인 = `max(5, 차감 판수)` 이상이어야 잡힌다.
  - 그룹은 선차감이 없고 수업 완료 때 1판씩 빠진다(§9.70). 5판 기준은 「예약 버튼을 누를 수 있는가」만 정한다.
- 입금이 승인돼 남은 판이 5 이상이 되면 **바로** 다시 잡힌다(따로 풀어 주는 단계 없음).
- 이미 잡힌 예약은 건드리지 않는다. 기존 데이터 수정 없음.

### 9.78.2 판 차감 · 지급 — 그대로
- 수업 기록(`lesson_sessions`)은 지금처럼 **수업한 트레이너**로 남는다.
- 지급은 지금 엔진 그대로다: 수강생별 판당 단가(결제 합 ÷ 판수 합) × 그 세션 판수 × **세션 트레이너** 요율(오너 판정 2026-09-28 · `admin-panel.js computeStudent`). 엔진이 이미 「세션한 트레이너」로 귀속하므로 지갑 방식으로 바꿔도 계산식은 안 바뀐다.

### 9.78.3 트레이너별 잔여를 쓰던 곳 — 같이 바꿔야 오알림이 안 난다
트레이너별 잔여(§41)를 쓰는 알림 · 화면이 있다. 지갑으로 예약하면 「현태 잔여」가 음수가 돼 **가짜 판수 부족 알림**이 나갈 수 있다. 같은 PR 에서 기준을 지갑(합계)으로 바꾼다.
| 곳 | 지금 | 바뀐 뒤 |
|---|---|---|
| 예약 게이트 `book_slot` | 그 칸 트레이너 잔여 ≥ 차감 · 그룹 ≥ 1 | 지갑 ≥ max(5, 차감) · 그룹 ≥ 5 |
| 판수 부족 DM(§9.8 · §45) | 트레이너별 잔여 < 0 | 지갑 < 0 |
| 트레이너 배정 예약(`/slots/:id/bookings`) · 완료 응답 `remainingAfter` | 그 트레이너 잔여 | 지갑 |
| 수강생 앱 `/summary` | 총합 + `remainingByTrainer` | 총합이 주 숫자. `remainingByTrainer` 는 「누구에게 산 판인지」 참고용으로 남긴다(앱은 주 숫자만 크게) |
| 트레이너 앱 「내 판수」(§41 축) | 그 트레이너 잔여 | 지갑 + 「이 수강생이 나에게 산 판」 참고 |
| 입금 신청 `trainerId` 자동 고르기(§9.8 「모자란 트레이너」) | 트레이너별 부족 | 지갑이라 부족 트레이너가 없다 → **담당 트레이너**로 |

### 9.78.4 앱 (반장)
- **수강생 앱 예약 화면**: 트레이너 고르는 칸(활성 트레이너 전부 · 담당이 맨 앞). 남은 판 < 5 면 예약 칩 비활성 + 문구 「남은 판이 5판보다 적어요. 추가 입금하면 바로 예약할 수 있어요」 + 「입금 신청」 칩. 서버 409 `insufficient_games` 를 받아도 같은 문구.
- **트레이너 앱**: 판수 숫자를 지갑 기준으로. 「담당 아님」 표시는 남겨도 되지만 예약을 막지 않는다.
- 사용설명서 · 안내문에서 「담당 트레이너만 예약」 문장을 찾아 같이 고친다.

### 9.78.5 서버 (경비)
- DB 함수 `book_slot` 교체(기존 함수 변경 · 오너 지시 11/21 05:15) — `v_remaining := portal_remaining_games(p_student_id)` · 개인 `v_remaining < greatest(5, v_games)` · 그룹 `v_remaining < 5` 면 `insufficient_games`. 상담 · 직강은 그대로.
- 9.78.3 의 서버 쪽 줄을 같은 PR 에서. 정본 SQL 은 `supabase_admin_panel.sql` §108 로 남기고, 실행은 대회 시간(목 18:30 ~ 금 18:30) 밖 · 스냅샷 → 실행 → 검증.
- 실측 검사: 남은 판 4 시험 계정은 아무 트레이너 칸도 409 · 5 이상 계정은 담당 아닌 트레이너 칸도 예약됨.

### 9.78.6 확인 필요 (오너 버튼)
- 그룹 · 관전형도 5판 기준으로 할지 — **이 절은 같은 기준(5)으로 적었다.** 다르게 하려면 오너 버튼으로 숫자만 바꾼다.

## 9.88 강의 메인 체제 — AI(유비서)가 원장 칸을 구글 캘린더와 맞춰 여닫는 원장 API + 시간 오픈 요청 큐 + 유비서 조회 3종 (2026-12-02 · 오너 지시 「AI 가 예약 슬롯을 구글 캘린더와 대조해 직접 열고 닫는다 · 얼마 입금되고 몇 판 남았는지 · 이무리 일정 브리핑까지 유비서에게 묻는다」) · 서버(경비 · `slot-sync.cjs`) · DDL §113(더하기만) · env 없음
> 정본 코드 `slot-sync.cjs`. 방식은 **지금 칸 체계(§23 `trainer_slots`) 그대로**다 — §9.65 「못 하는 시간만 막기」가 켜지기 전까지 AI 가 화이트리스트(열 수 있는 시간대)와 캘린더 busy 로 칸을 대신 여닫는다. 화이트리스트는 §9.65.4 「못 하는 시간」의 뒤집은 꼴이라 그쪽이 켜지면 같은 자료로 옮길 수 있다.
> 지키는 것: 예약 마감 3시간(`BOOK_LEAD_MIN` 180 · booking-api 와 같은 값) · 캘린더 일정 앞뒤 버퍼 30분(기본 · `bufferMin` 0~180) · **예약(booked · pending_review)이 걸린 칸은 닫지도 덮어쓰지도 않는다** · 판수는 건드리지 않는다(승인도 칸만 연다 — 예약 · 선차감은 수강생이 앱에서 잡을 때 `book_slot` 그대로).

### 9.88.1 호출 규약
| 항목 | 값 |
|---|---|
| 인증 | `Authorization: Bearer <오너 사이트 JWT>` — 기존 `reqOwner` 판정 그대로(`OWNER_DISCORD_IDS` · `MRI_OWNER_ID`). 로그인 없음 401 `login_required` · 오너 아님 403 `owner_only`. **새 토큰 · env 없음.** 유비서 봇은 서버에서 오너 토큰으로 부른다 |
| 오류 형태 | `{ "error": { "code", …부가 } }` · 모르는 body 키는 400 `invalid_body` + `key` |
| id | 원장 전용이라 **DB id 그대로**(불투명 키 아님 — 수강생 앱 응답에 섞지 않는다) |
| 시각 | 요청 · 응답 ISO(UTC `Z`) · 날짜 인자(`from` · `to`)는 KST `YYYY-MM-DD` 포함 범위 · 최대 60일 · 라벨은 「12월 5일(토) 20시」 꼴 |
| 캘린더 | 서버는 **읽지 않는다.** 유비서가 MCP 로 읽은 busy `[{ start, end }]` 만 넘긴다(제목 · 참석자는 오지 않는다) |

### 9.88.2 원장 칸
- `GET /api/owner/slots/rules` → `{ whitelist: [{ weekday: 0~6, start: "HH:MM", end: "HH:MM" } | { date, start, end }], bufferMin, leadMin: 180, updatedAt }` — `ops_state 'slot_sync:rules'`. 비어 있으면 자동으로 여는 시간이 없다.
- `PUT /api/owner/slots/rules` body `{ whitelist?, bufferMin? }` → 저장본. 30분 격자 · `end` 는 `24:00` 까지 · 요일은 숫자(0=일) 또는 `mon`…`sun`. 400 `invalid_whitelist`.
- `GET /api/owner/slots?from&to&trainerId?` → `{ trainerId, trainerName, from, to, slots: [{ id, startAt, endAt, durationMin, lessonType, capacity, status, bookedCount, booked }] }`(cancelled 포함).
- `POST /api/owner/slots/open` body `{ startAt, durationMin | endAt, lessonType? = personal, capacity? = 1, trainerId? }` → `{ created, alreadyOpen, firstId, … }`. §47 `open_trainer_slots` 그대로(격자 · 길이 · 겹침은 함수가 판정). **그 자리가 전부 열린 같은 종류 칸이면 `created 0 · alreadyOpen true`(멱등)** · 예약 칸과 겹치면 409 `slot_taken` · 과거 409 `slot_in_past`. 직강(course)은 열지 않는다(§59 경로).
- `POST /api/owner/slots/close` body `{ slotId }` 또는 `{ startAt, trainerId? }` → `{ slotId, closed: true, already }`. §23 `cancel_slot`(행은 남고 cancelled). **예약이 있으면 함수를 부르지 않고 409 `slot_booked` + `bookings`.**
- `POST /api/owner/slots/sync` body `{ from?, to?, trainerId?, busy?: [{start,end}], whitelist?(이번만), bufferMin?(이번만), close? = true, open? = true, dryRun? = false }` →
  `{ plan: { toClose[], toOpen[{startAt,durationMin}], keptBooked[], keptOtherType[], alreadyOpenCells }, closed[], opened[], skipped[], … }`.
  계획 = ① busy(버퍼 포함)와 겹치는 **빈 개인 칸**(open · 예약 0)을 닫는다 — 예약 칸은 `keptBooked` · 그룹 · 상담 칸은 `keptOtherType` 로 보고만 ② 화이트리스트 ∩ 지금+3시간 이후 ∩ busy 밖 ∩ 살아 있는 칸이 없는 30분 칸을 이어 붙여 `open_trainer_slots` 로 연다(1회 48칸). **같은 입력으로 다시 부르면 `closed` · `opened` 가 빈다.** `dryRun` 은 함수를 부르지 않는다. 닫기 직전 예약을 한 번 더 보고(그 사이 잡혔으면 `skipped slot_booked`).
- `POST /api/owner/slots/bulk-open` — 같은 body · **닫기 없음**(화이트리스트 일괄 생성).
- `trainerId` 생략 · `muri` · `owner` = 오너 명부 행(staff.discord_id = 토큰 주인) · 숫자 = staff.id · 이름 문자열도 받는다. 비활성 · 없음 404 `trainer_not_found`.

### 9.88.3 시간 오픈 요청 큐(§113 `slot_open_requests`)
- `POST /api/owner/slot-requests` body `{ studentId | discordId, trainerId? = 담당, requestedStart, durationMin? = 60(30~180 · 30 단위), lessonType? = personal, note?(200자), busy? }` → 201 `{ request, verdict, auto_open_eligible, needs_owner_approval, reasons[], inWhitelist, calendarChecked, calendarFree, alreadyOpen, slotBooked, trainerName }`.
  판정: `auto_open_eligible` = 화이트리스트 안 ∧ busy 를 **줬고** 비어 있음(버퍼 포함) ∧ 30분 격자 ∧ 지금+3시간 이후 ∧ 그 자리에 예약 칸 없음. 하나라도 아니면 `needs_owner_approval` + `reasons` ∈ `outside_whitelist · calendar_unchecked · calendar_busy · off_grid · booking_closed · slot_booked`. 이미 열린 개인 칸으로 덮이면 `alreadyOpen true`(바로 잡으면 된다). **등록은 칸을 열지 않는다.** 같은 수강생 · 같은 시각 pending 이 있으면 409 `request_pending` + `requestId`. 수강생 없음 404 `student_not_found`.
- `GET /api/owner/slot-requests?status=pending|approved|rejected|cancelled|all` → `{ requests: [{ …request, studentName, studentDiscordId }] }`(최신 200).
- `POST /api/owner/slot-requests/:id/approve` body `{ capacity? }` → `{ request(approved · slotId · decidedBy), opened: { created, alreadyOpen, firstId }, notified }`. 그 시각 칸을 §47 로 연다 — **예약은 넣지 않는다**(수강생이 앱에서 잡는다 · 판수 규칙 그대로). 수강생 DM 1통(디코 연결 있을 때 · 「원하신 시간이 열렸어요 📅 …」). 겹치는 예약 칸 409 `slot_taken` · 과거 409 `slot_in_past` · 이미 결정 409 `already_decided`.
- `POST /api/owner/slot-requests/:id/reject` body `{ reason(2~200자) }` → `{ request(rejected · rejectReason), notified }`. 400 `reason_required`.
- 표가 없는 배포(§113 미실행) → 이 절 라우트만 503 `schema_missing`.

### 9.88.4 명단 · 유비서 조회
- `GET /api/owner/students/active?includeTest=1?` → `{ asOf, count, students: [{ studentId, name, discordId, status, trainerId, trainerName, registered, played, held, remaining, byTrainer[{trainerId,trainerName,remaining}], lastLessonOn, nextBookingAt, hasUpcoming, isTest }] }` — **잔여 > 0** 인 active · paused(합친 행 · 테스트 계정 제외). 잔여 식 = §23 `portal_remaining_games` 와 같다(이월 + 등록 − 진행 − 선차감 booked · pending_review · no_show). `lastLessonOn` 은 조정 행(adjreq · 「정정:」) 제외.
- `GET /api/yubi-academy/student-status?discord_id=` → `{ student: { studentId, name, status, trainerId, trainerName }, games: { registered, played, held, remaining, byTrainer }, payments: { count, totalAmount, lastPaidOn, recent[5]{ paidOn, amount, games, kind } }, upcoming[{ bookingId, startAt, label, trainerName, lessonType, durationMin }], lastLessonOn }`. **그 discord_id 한 사람 행만 읽는다** — 없으면 404 `student_not_found`(존재 여부 외 아무것도 없음).
- `GET /api/yubi-academy/available-slots?trainer=muri&days=7` → `{ trainerId, trainerName, days, leadMin, personalDurations, dates: [{ date, weekday, items: [{ lessonType, startAt, endAt, minutes, label, seatsLeft?(그룹) }] }] }` — **열린 칸(open) · 지금+3시간 이후 · 정원 남음**만. 연속 개인 30분 칸은 한 구간(「13시 ~ 15시」)으로 붙인다. 캘린더 제목류는 서버에 없다.
- `GET /api/yubi-academy/owner-briefing` → `{ today, tomorrow, schedule: { today[], tomorrow[], consultsAvailable }, payments7d: { from, to, count, totalAmount, rows[] }, lowGames: { threshold: 3, count, students[] }, pendingRequests: { count, rows[] } | null }`. 일정 = 예약(booked · pending_review · 머리 행) + 상담(consults scheduled_at · pending · scheduled · confirmed) 시각순. `lowGames` = 잔여 ≤ 3판(재결제 안내 대상 · 테스트 제외). 요청 큐 표가 없으면 `pendingRequests null`.

### 9.88.5 검증 · 시험
- `scripts/slot-sync.test.cjs`(순수 함수 — 화이트리스트 파싱 · 버퍼 · 계획 멱등 · 마감 · 48칸 분할 · 판정 6갈래) · `scripts/slot-sync-routes.test.cjs`(가짜 PostgREST 위 라우트 — 401/403 · 예약 칸 보호 · 동기화 두 번째 빈 결과 · 요청 큐 · 명단 · 유비서 3종).
- DDL §113 실행 전에도 서버는 뜬다 — 요청 큐 라우트만 503. 표는 `SCHEMA_OPTIONAL.slot_open_requests`(선택 등급 · 부팅 warn 한 줄)에 올려 두었고, 실행 · 실측 확인 뒤 `REQUIRED_SCHEMA` 로 승격한다(§99 student_time_prefs 와 같은 길).

## 9.89 유입 리포트 — 디코 「📊│유입-리포트」 매일 09:05 KST 어제 신청 요약 (2026-12-08 · 총무 주문 · 오너 「디스코드 채널 하나 파서 가끔 확인할 수 있도록」) · 서버(경비 · `inflow-report.cjs`) · DDL 없음 · env 없음

### 9.89.1 무엇을 · 어디에 · 언제
- 채널: MRI 서버 주인장전용 「📊│유입-리포트」 `1579780233341702184`(비공개 · 총무 12/8 생성 · 봇 추가됨). 채널 번호는 `inflow-report.cjs` `CHANNEL_ID` 상수.
- 시각: 매일 09:05 KST(주말 포함) — 기존 일일 크론(`cronTick` · 10분 틱 · `maybeRunDaily`)의 키 `inflowReport`. 그날 성공하면 다시 안 보낸다(ops_state `cron:inflowReport`). 실패 2회면 그날 포기 + 오너 DM(기존 크론 규칙 그대로). 봇이 로그인 전이면 그 틱은 건너뛴다.
- 배포 당일 09:05 를 이미 지났으면 배포 직후 첫 틱이 그날 몫(어제 요약)을 한 번 올린다 — 그게 첫 실측 글이다.

### 9.89.2 1차 내용 = DB 만 (consults · payments 읽기만)
- 어제 = KST 어제 00:00~24:00 `consults.created_at`. 7일 = KST 7일 전 00:00 ~ 오늘 00:00(어제 포함 7일).
- 분류(순서 = 글 순서): 디코 · 유튜브 · SOOP · 숨고 · 사이트 · 카카오 · 기타 · 없음.
  - 정본은 `utm_source`(소문자 비교 · `yt`→유튜브 · `afreeca`→SOOP). 목록 밖 값(예: `test`)은 「기타」.
  - `utm_source` 가 비면 접수 채널 `consults.source`(discord · soomgo · kakao)로 센다 — 운영진이 디코 · 숨고에서 받아 적은 신청.
  - `source='site'` 인데 꼬리표가 없으면 「없음」(주소를 직접 친 방문).
  - 유튜브는 `utm_medium` · `utm_content` 로 롱폼(long) · 쇼츠(short) · QR(qr) · 기타를 한 줄 더 쓴다.
- 결제: 신청 행이 결제와 이어진 것만 — `paid_status='paid'` 또는 `payment_id` 있음 = 결제 1건. 금액은 `payment_id` → `payments.amount`(무효 `voided_at` 제외)가 이어진 행만 더하고, 몇 건이 이어졌는지 같이 쓴다.
- 사람 정보 0: 이름 · 연락처 · 신청 번호(#) 없이 숫자만. 로그도 건수만.

### 9.89.3 글 모양 (10줄 이내 · 운영진 글이라 반말체)
```
📊 유입 리포트 · 12/7(월)
어제 신청 3건 (디코 1 · 유튜브 1 · 없음 1)
· 유튜브 나눠 보기: 쇼츠 1
· 어제 신청 중 결제 1건
· 최근 7일(12/1~12/7) 신청 5건 (디코 1 · 유튜브 2 · 숨고 1 · 없음 1)
· 7일 유튜브: 롱폼 1 · 쇼츠 1
· 7일 결제 2건 · 금액 170,000원(결제 행이 이어진 2건)
· 방문 · 단계별 이탈은 GA4 연결 뒤에 붙어
```
0 인 분류는 줄에서 뺀다. 신청 0건인 날도 글은 나간다(조용한 날과 고장 난 날을 가르게).

### 9.89.4 검증
- `scripts/inflow-report.test.cjs`(분류 · KST 경계 · 글 10줄 · # 없음 · 0건 날 · run 이 무효 결제 제외 조건으로 읽는지) — `npm run check` 에 포함.

### 9.89.5 2차 — GA4 방문 · 단계별 이탈 (오너 손 필요 · 아직 코드 없음)
GA4 Data API(`runReport`)로 어제 방문 · 단계 이벤트(form_start · apply_submit · 결제창 열기 · payment_complete · payment_cancel) 수를 같은 글 아래 줄로 붙인다. 필요한 것:
1. Google Cloud 프로젝트 하나에서 **Google Analytics Data API 사용 설정**.
2. 그 프로젝트에 **서비스 계정** 만들고 JSON 키 1개 발급(오너 Google 계정).
3. GA4 관리 → 속성 액세스 관리에 그 서비스 계정 이메일을 **뷰어**로 추가.
4. Railway(mri-academy 서비스) env 2개 — 오너 손:
   - `GA4_PROPERTY_ID` = GA4 속성 번호(숫자 · 측정 ID `G-GP1RBE148D` 아님)
   - `GA4_SA_JSON` = 서비스 계정 JSON 키 전문(한 줄)
5. 위가 끝나면 경비가 `inflow-report.cjs` 에 GA4 줄을 붙이는 PR(외부 패키지 없이 JWT 서명 → OAuth 토큰 → `runReport` fetch). env 가 없으면 지금처럼 「GA4 연결 뒤에」 한 줄만 나간다.

## 9.90 새로 받지 않는 트레이너 · 담당이 빈 입금은 원장이 버튼으로 고른다 (2026-12-29) · 서버(`closed-trainers.cjs` · `trainer-pick.cjs`) · DDL 없음 · env 없음

### 9.90.1 목록과 판정
- 목록은 `closed-trainers.cjs` `CLOSED` 한 곳(번호 · 링크 꼬리표 `utm_content` · 이름). 되돌리려면 그 줄을 뺀다.
- **마지막에 정해진 트레이너**로 판정한다. 명부 담당만 보면 ① 신청 때 고른 값(링크 · 상담 담당 · 레벨 테스트 희망) ② 앱이 고른 「포인트가 모자란 쪽」으로 들어오는 길을 놓친다.
- 지난 수업 · 남은 포인트 · 후기 · 정산 · 명부 담당은 이 목록을 보지 않고 바꾸지도 않는다.

### 9.90.2 막는 곳
| 길 | 동작 |
|---|---|
| 통장 입금 반영(`bank-match.cjs`) | 레슨 결제면 담당을 비우고 승인. 원장으로 넘기지 않는다. 직강은 원장 |
| 결제 신청 승인(오너 카드) | 신청에 닫힌 사람이 적혀 있으면 비우고 승인 |
| 앱 `POST /payment-requests` | 받되 `trainer_id` 를 비운다. `GET /pay-info` `assignedTrainer` 에 안 나온다 |
| 앱 `GET /availability` · `POST /bookings` | 닫힌 사람의 빈 칸은 안 보이고 예약하면 404 `slot_not_found`. 이미 잡은 예약은 그대로 보인다 |
| 칸 열기(트레이너 앱 · 원장 API) | `closed_for_new`(트레이너 앱 403 · 원장 API 400) |
| 공개 시간표 · 신청 창구 선택지 · 희망 시간 선택지 · 레벨 테스트 배정 | 목록에서 뺀다 |
| 신청 카드 · 사이트 신청 알림 | 신청은 그대로 받고 「담당 정하기」 표시 |

### 9.90.3 담당 고르기 버튼
- 대상: `payment_requests` 승인 · `trainer_id` 빈칸 · 레슨 결제 · 등록 줄이 있고 그 줄의 담당도 빈칸. 포인트는 승인 때 이미 들어간다.
- 원장 DM 「🙋 담당을 골라 주세요」 + 버튼 `trpick:<신청>:<트레이너>`. 원장(`MRI_OWNER_ID`)만 누른다.
- 쓰기는 `trainer_id=is.null` 조건부라 두 번 눌러도 한 번이고, 담당이 있는 기록은 안 바뀐다. 순서 = 등록 → 신청 → 명부(빈칸일 때만).
- 승인 직후 한 번, 그 뒤 10분 점검. DM 이 실패하면 다음 점검에 다시, 보냈는데 안 고르면 하루에 한 번 다시. 보낸 시각은 ops_state `trainer_pick:sent`(새 칸 없음).

### 9.90.4 앱이 새로 받는 값
- `POST /bookings` 409 `trainer_pending` + `message` 「담당 선생님을 정하는 중이에요. 원장에게 문의해 주세요」 — 종전 `insufficient_games` 중 담당이 빈 등록이 있는 사람만. 모르는 코드로 받아도 예약은 똑같이 안 된다.
- `GET /summary` `trainerPending: true` — 담당이 빈 등록이 있을 때만 온다.

### 9.90.5 시험
- `scripts/closed-trainer.test.cjs` — 통장 · 앱 각각 세 갈래(담당 · 모자란 쪽 · 신청 때 고른 값), 버튼 한 번만 · 동시 누름 · DM 실패 재발송 · 재시작, 예약 문구, 칸.

### 9.90.6 알림 받는 사람 (2026-12-30)
- 트레이너에게 저절로 가는 알림은 모두 `closed-trainers.cjs` `noticeTo(staff)` 가 받는 사람을 정한다. §9.90.1 목록에 있는 사람 몫은 원장(`MRI_OWNER_ID`)이 받고, 그 밖은 본인이 받는다. 원장 번호를 모르면 보내지 않는다. 보낼 번호가 비어 있으면(원장 번호 · 직원 디스코드 번호) 서버 기록에 `[notice] 못 보냄 · 무엇 · 까닭` 한 줄이 남는다(이름 없음 · 같은 까닭은 한 시간에 한 번).
- 한 가지 일에 같은 사람에게는 한 통만 간다. 원장이 대신 받는 글에는 「진행 이름」이 붙는다(`noticeFor`).
- 지나는 곳: 예약 접수 · 취소 · 변경, 남은 회차 모자람, 앱 안내문, 안 닫은 수업, 끝난 수업 벨, 주간 보류, 티어 승급, 상담 30분 전 · 아침 목록 · 고민 중 3일, 복기 받음 · 연결 바뀜. 끝난 수업 벨을 원장이 대신 받을 때는 「노쇼」 단추가 없다(칸의 트레이너만 할 수 있다).
- 복기 `GET /reviews/recipients` 는 목록에 있는 사람을 빼고 원장을 넣는다. 그 사람이 기본이었으면 원장이 기본이다. 보낼 때 옛 목록의 값이 와도 원장이 받는다.
- 명부 담당 · 역할 · 계정 · 지난 기록은 바꾸지 않는다. 본인이 올린 요청의 결과 알림은 그대로 본인이 받는다.
- 시험: `scripts/notice-recipient.test.cjs`.

## 9.91 1월 9일 결제분부터의 그룹 레슨 규칙 · 이용 기간 · 원하는 시간 (2026-12-30 오너 확정) · 서버(`lesson-rules.js` · `voucher-rules.cjs` · `group-lessons.cjs` · `lesson-intake.cjs` · `lesson-wish.cjs`) · DDL 없음 · env 없음

### 9.91.1 새 신청이 가는 곳
- 처음 온 분의 개인레슨 · 그룹 레슨 신청은 어느 길로 와도 원장 앞으로 간다(`lesson-intake.cjs`). 듣던 분의 담당 · 예약 · 구매는 그대로다.

### 9.91.2 고를 수 없는 시간
- **수·일 18:30~22:00 불가**(2027-01-01 오너 확정 · `blocked` = `[{ day: "wed", from: "18:30", to: "22:00" }, { day: "sun", from: "18:30", to: "22:00" }]`). 원장 칸은 그 시간(KST)에 1분이라도 걸치면 안 보이고, 보내면 거절한다(`blocked_time`). 맞닿는 시각(18:30 끝 · 22:00 시작)은 허용한다. 직강 칸은 예외.

### 9.91.3 원하는 시간 남기기
- 수강생 앱 `GET · POST /api/student-portal/lesson-wish`. 예약이 아니라 원장에게 남기는 신청이다.

### 9.91.4 수강생 앱에 보이는 값
- `GET /availability` 그룹 칸: `groupRule` `per_match`(1판 1P · `groupGames` 는 최대) · `by_length`(`groupGames` 가 빠지는 P) · `null`(못 읽음). 맨 위 `groupLengths` = `[{ min, games }]`.

- `GET /summary` `lesson`
  - `newRulesFrom` `"2027-01-09"`. 앱은 기준일을 이 값으로 쓴다.
  - `periods` = `[{ remaining, endsOn, ended }]`, 쓰는 순서대로(기간 없는 P 가 먼저, 그다음 끝나는 날이 이른 것). `endsOn` 은 쓸 수 있는 마지막 날(KST) · 없으면 null. 미룬 날이 있으면 그날. 못 읽으면 키가 없다.
  - `remainingGames` · `status` · 맨 위 `remainingByTrainer` 는 끝난 P 를 뺀 값이다. 끝난 P 가 있는 트레이너의 `byTrainer` 줄에는 `endedGames` 가 온다(등록 − 수업 − 조정 − 예약 − 끝남 = 남음).
- `GET /pay-info` `levelTestFirst: true` = 1월 9일부터, 레슨 · 직강 · 배린이반 · 주말 자유반 · 레벨 테스트 기록이 하나도 없는 분에게만 온다. 1월 9일 전이거나 기록을 못 읽었으면 키가 없다. 판단은 원장 화면의 `check`(§9.91.8)와 같은 함수(`study-records.cjs`)다. 신청은 막지 않는다.
- `GET /sessions` `gamesPlayed` = 트레이너가 적은 판수. `games` 는 종전대로 빠진 P. 모르는 줄에는 키가 없다.

### 9.91.5 P 규칙과 트레이너 앱
**규칙** — 결제일(KST 날짜)로 가른다. 기준일은 `lesson-rules.js` `NEW_RULES_FROM` 한 곳.

| 결제한 날 | 그룹 레슨 | 이용 기간 |
|---|---|---|
| 1월 8일까지 | 1판 1P · 최대 2시간 5P · 3시간 7P · 4시간 9P | 없음 |
| 1월 9일부터 | 2시간 5P · 3시간 7P · 4시간 9P | 결제일부터 6개월 |

- **숫자는 `lesson-rules.js` `GROUP_P` 한 줄이다**(오너 2026-12-30 · 3시간 7 · 4시간 9). 서버 계산 · 앱 응답 · 챗봇은 그 줄을 읽는다. 화면 · 공지 · 약관 · 위 표의 글은 `node scripts/set-group-numbers.cjs` 가 맞추고, 안 맞으면 시험이 멈춘다. 개인레슨 표(`PERSONAL_LENGTHS`)는 따로다.
- 표에 없는 길이는 1시간까지 2P(3시간과 2시간의 차이) · 2시간까지 5P · 3시간까지 7P · 4시간까지 9P. §9.70.2 와 §9.80.7 에 적힌 그룹 1시간 3P · 3시간 8P · 4시간 10P 는 옛 숫자다. 음성 초안으로는 그룹을 빼지 않는다.
- 숫자가 바뀌어도 이미 빠진 P 는 그대로다. 날짜만 고쳐도 새로 세지 않고, 판수나 길이를 고치면 그때 숫자로 센다.
- 1월 8일까지 산 P 가 1P 라도 남아 있으면 그 수업은 통째로 앞 줄의 규칙이다. P 는 먼저 산 것부터 쓴다.
- 4시간은 붙은 두 칸이어도 **수업 하나**다. 규칙은 첫 칸을 완료할 때 정하고, 판수와 최대는 두 칸을 합쳐 센다. 예: 전에 산 2P + 새 10P, 4시간에 3판 → 3P.
- 트레이너가 적은 판수는 P 와 상관없이 그대로 남긴다(`admin_audit` `group.matches`). 못 남기면 P 도 안 뺀다.
- 규칙은 **그 수업이 시작한 시각까지**를 보고 정한다. 같은 날 더 늦게 시작하는 예약이나 수업은 끼어들지 않는다. 그 뒤에 잡아 둔 예약의 P 는 규칙을 정할 때만 빼고 본다(앱에 보이는 남은 P 는 그대로).
- 새 예약을 막는 기준은 **예약하는 순간**이다. 7월 9일까지인 P 로 7월 9일 23:59 에 7월 15일 수업을 잡을 수 있고, 7월 10일 0시부터는 못 잡는다. 기간 안에 잡아 둔 수업은 끝난 뒤에 해도 그 P 에서 빠진다.
- 이미 빠진 P 와 끝난 수업은 다시 세지 않는다. 기간이 끝난 P 는 지우지 않고 새 예약만 막는다(409 `period_ended`).
- 무료로 드린 회차와 돌려드린 회차는 **넣은 날부터의 수업**에만 쓰인다. 같은 날이라도 넣기 전에 이미 적은 수업에는 안 쓰인다. 이미 끝난 수업의 셈은 바뀌지 않는다.
- 디스코드 `/수업등록` 은 1월 9일 수업부터 그룹을 받지 않고 「앱에서 완료해 주세요」로 답한다. 판수만 받아 길이를 모르기 때문이다. 개인레슨과 1월 8일까지의 수업은 종전 그대로다.
- 개인레슨은 바뀌는 것이 없다.

**이름** — `games` 는 종전 뜻(빠진 P) 그대로다. 완료 요청의 `games` 만 「적은 판수」다(종전과 같다).

| 칸 | 뜻 |
|---|---|
| `points` | 빠진 P. `games` 와 같은 값 |
| `pointsEarlier` · `pointsNew` | 1월 8일까지 산 P 에서 · 1월 9일부터 산 P 에서 |
| `gamesPlayed` | 트레이너가 적은 판수. 안 적었으면 null |
| `durationMin` | 수업 길이(두 칸이면 합) |
| `rule` · `maxPoints` | `per_match` · `by_length` / 그 길이의 최대 |

**① 새 서버 표시** `GET /slots` 맨 위 `groupRule: { lengths: [120, 180, 240] }`. 없으면 옛 서버다. 새로 여는 화면은 이 길이만 보여 준다. 서버는 30~180분을 종전대로 받는다.

**② 붙은 두 칸** `GET /slots` 그룹 칸의 `linkKey` — 두 칸이 맞닿고, 같은 수강생이 양쪽에 있고, 합쳐 4시간 이하면 같은 값. 아니면 null. 예약은 두 칸에 다 실린다(`studentKey` 가 같다).

**③ 완료 전 보기** `POST /bookings/:id/complete/preview` `{ games?, playedAt?, pair? }` — 쓰는 것 없음.
```json
{ "previewKey": "…", "code": null, "bookingId": "…", "status": "booked", "startAt": "…", "lessonType": "participate",
  "playedAt": "2027-01-20", "durationMin": 240, "games": 3, "gamesPlayed": 3, "rule": "per_match", "maxPoints": 9,
  "needsGames": false, "alreadyRecorded": false, "secondOfPair": false,
  "pair": { "bookingId": "…", "startAt": "…", "durationMin": 120 },
  "rows": [{ "student": { "id": "…", "displayName": "…" }, "points": 3, "pointsEarlier": 2, "pointsNew": 1,
             "remainingBefore": 12, "remainingAfter": 9, "remainingWasShort": false }] }
```
- `pair` = 같이 닫을 수 있는 옆 칸(없으면 null). 옆 칸이 있으면 `pair: true` 로 한 번 더 부르면 두 칸을 합친 값이 온다.
- `code` 가 있으면 완료해도 안 된다: `games_required`(판수를 적어야 한다 · `needsGames: true`) · `same_day_unclear`. 이때 `points` 는 null, `previewKey` 도 null.
- `alreadyRecorded: true` = 이 수업의 P 는 이미 빠져 있다. 완료를 누르면 예약만 닫힌다.
- `secondOfPair: true` = 옆 칸을 먼저 완료한 둘째 칸. `points` 는 더 빠질 나머지다.
- 개인레슨 예약에도 된다(원장 화면용). `previewKey` · `rule` 은 null.

**④ 완료** `POST /bookings/:id/complete` `{ games, playedAt?, pair?, previewKey?, requestKey? }`
- `pair: true` 면 옆 칸은 서버가 찾아 함께 닫는다. 옆 칸 번호는 보내지 않는다. 판수는 두 칸을 합쳐 한 번만 적는다. 어느 칸에서 눌러도 앞 칸부터 닫고, 수업 날은 앞 칸의 날이다. 응답 `pairClosed`(false 면 옆 칸 완료를 한 번 더 — P 는 또 안 빠진다).
- `requestKey` = 앱이 만드는 `[A-Za-z0-9_-]` 8~64자. 같은 값이 다시 오면 빼지 않고 처음 결과를 `repeated: true` 로 준다.
- 409 `preview_changed`(그 사이 달라졌다 · 다시 보기) · `pair_not_found`(옆 칸이 없다) · `same_day_unclear`(같은 날 기록이 이 수업 것인지 모른다 · P 를 안 빼고 예약도 그대로 · 원장에게 알림) · `already_recorded` / 400 `games_required`. 앞의 셋과 400 은 아무것도 쓰지 않은 상태다.
- 옛 앱이 칸마다 `{ games, playedAt }` 만 보내도 그대로 받는다. 붙은 둘째 칸은 첫 칸 때의 규칙으로 합쳐 세고 나머지만 뺀다. 둘째 칸 판수를 비우면 첫 칸에 적은 것이 전부다.
- 같은 날 끝난 것이 **개인 레슨**이면 다른 수업이라 그룹은 따로 빠진다. 그룹이 먼저 끝난 날의 개인 레슨 완료도 같다.
- 저장됐는지 모를 때(답이 끊겼고 다시 읽어도 모를 때)는 예약을 다시 열지 않는다. 503 으로 답하고 원장에게 알린다.
- **고친 개인 레슨**은 옛 줄이 개인이었다는 표시를 이어받는다(길이만 · 날짜만 고친 것 모두). 새 기록은 옛 기록의 결제 묶음에 그대로 붙는다.
- **자동으로 닫는 길**(§9.39.3 24시간 · 자비스)은 같은 날 기록이 그룹 레슨 것이나 취소한 것뿐이면 개인 레슨을 닫지 않는다. 그대로 닫으면 개인 회차가 0회 빠진다. 24시간 쪽은 원장 하루 목록에, 자비스는 원장 DM 으로 한 번 알린다(`admin_audit` `jarvis.held`).
- 음성 초안의 「맞음」도 같다 — 같은 날 그룹이 먼저 끝났으면 개인 회차를 따로 뺀다. 저장이 안 되면 503 `not_saved`.
- 원장 알림은 같은 예약 · 같은 까닭이면 한 번만 간다(`admin_audit` `group.notice`). 닫다가 답이 끊겨 P 가 빠졌는지 모르는 예약은 다시 누를 때 찾아서 알린다.
- 두 칸이 함께 되는 것은 **완료뿐**이다. 노쇼 · 예약 취소 · 시간 취소 · 다시 열기 · 수강생 넣기는 칸마다라 앱이 두 번 부른다.

**⑤ 예약 없이 적기** `POST /lessons/preview` `{ kind: "group", studentIds, playedAt, durationMin?, games? }` → ③ 과 같은 `rows`(사람마다 `rule` · `maxPoints` · `recordedToday` 도). `POST /lessons` 의 그룹에 `durationMin`(30~240분) · `previewKey` · `requestKey` 를 더 받는다. 응답 `recorded[]` 에 위 이름들이 붙는다. 여러 명 중 한 명이라도 판수가 필요하면 400 `games_required`. `durationMin` 이 없으면(옛 앱) 1월 8일까지는 적은 판수 그대로 뺀다. 1월 9일부터는 그날 아직 안 닫은 그룹 예약의 길이를 쓰고, 그것도 없으면 400 `duration_required` + `message` 「수업 길이를 골라 주세요」. 개인으로 적은 기록은 같은 날 그룹 예약을 닫지 않는다.

**⑥ 목록 · 고치기** `GET /students/:id/lessons` · `GET /lessons` 의 그룹 줄에 `gamesPlayed` · `points` · `pointsEarlier` · `pointsNew` · `durationMin`. 이 규칙 전에 적은 줄에는 없다. `POST /lessons/:id/correct` 의 그룹 줄은 `games`(판수) · `durationMin` 을 받아 그때 규칙으로 다시 센다. 붙은 두 칸이면 두 칸을 합쳐 다시 세고 다른 칸에서 이미 빠진 P 를 뺀다. 나머지가 0 이면 이 줄은 취소되고 `recorded.sessionId` 로 다른 칸의 줄이 온다. 이미 끝난 수업이 저절로 바뀌는 일은 없다.

**⑥-1 붙은 두 칸의 고치기 · 취소 · 되살리기는 셈이 하나다**(`group-lessons.cjs` `change` → `commit`)
- 무엇을 누르든 끝나면 「살아 있는 칸의 판수와 길이를 합쳐 다시 센 값」 = 「실제로 빠진 합」이다. 그래서 누르지 않은 옆 칸의 P 도 바뀔 수 있다. 바뀌면 응답에 `pairChanged: true` 가 오니 앱은 목록을 다시 읽는다.
- 옆 칸이 바뀌거나 P 가 달라지는 되살리기는 옛 줄을 살리지 않고 새 줄을 쓴다. 그때 `restore` 응답의 `sessionId` 는 **새 값**이다.
- 고쳐서 새 줄로 바뀐 옛 줄, 두 칸을 합치면서 사라진 줄은 되살리지 못한다 → 409 `replaced` 「고쳐서 새로 적은 기록이 있어요. 새 기록을 고쳐 주세요」. 개인레슨의 옛 줄도 같다. 목록의 그 줄에는 `replaced: true` 가 붙으니 앱은 「되살리기」를 숨긴다.
- 두 칸의 길이를 합쳐 4시간이 넘게는 못 고친다(400 `invalid_body`).
- 옆 칸이 바뀐 것도 이력에 남는다(`admin_audit` `session.correct` · `with_session_id`).

**⑦ 4시간 열기** `POST /slots` 를 120분으로 두 번. 정기 시간표도 두 줄(`durationMin` 은 60 · 120 · 180 을 받는다). 새 그룹 칸은 `lessonType: "participate"`, 정기 시간표는 `group_join`. `spectate` 로 적힌 옛 칸도 같은 규칙이다. 둘째가 실패하면 첫 칸은 열린 채 남으니 앱이 알려야 한다.

### 9.91.6 원장이 다른 트레이너의 끝난 수업을 닫는다
- `complete/preview` 와 `complete` 를 원장이 부르면 다른 트레이너 칸도 된다. P · 기록 · 정산은 그 수업의 트레이너 것으로 간다. 끝나지 않은 수업은 409 `not_ended`.
- 원장의 미리보기에는 `trainerName` 과 `nearby`(앞뒤 3일의 그 수강생 수업 기록)가 더 온다.
- 남은 P 가 음수가 되면 409 `negative_confirm` `{ points, remaining, remainingAfter }`. 그래도 닫으려면 `negativeOk: true`. 누가 눌렀는지는 `admin_audit` `booking.complete_for`.
- 레벨 테스트 칸도 닫힌다. 직강 칸은 출석으로만 닫는다.

### 9.91.8 원장이 보는 이용 기간
서버 `owner-periods.cjs` · 화면 `staff-panel.html` 도구 탭. 오너 토큰만(401 · 403). `/api/admin/*` 밖이라 읽기전용 게이트와 무관하다.
- `GET /api/owner/lesson-periods` → `{ today, newRulesFrom, validMonths, packs, lengthless }`
  - `packs` = 1월 9일부터 등록된 수강권 + 그 직전 한 달에 등록됐거나 결제일을 고친 것(`early: true` = 1월 8일까지 등록). `paidOn` 이 null 이면 결제일을 모르는 것이고, 1월 8일까지 산 것으로 친다.
  - `check` = 레벨 테스트 · 직강 · 배린이반 · 주말 자유반 기록이 없는 분의 첫 수강권에 붙는 한 줄. 배린이반과 주말 자유반은 결제 기록(`payments.kind` = `etc`)으로만 안다. 처음 사는 분이라고 단정하지 않는다. 돈과 회차는 막지 않는다.
  - `lengthless` = 옛 앱이 길이 없이 적은 그룹 수업. `POST /lessons/:id/correct` 의 `durationMin` 으로 고치면 빠진다.
- `POST` `{ enrollmentId, field: "paidOn" | "endsOn", date }` → `{ ok, changed, paidOn, endsOn, extended, … }`. `admin_audit` 한 줄만 쓴다.
  - 규칙은 등록한 날이 아니라 결제한 날이 정한다. 고친 결제일은 언제 등록됐든 그대로 쓴다.
  - 끝나는 날은 결제한 날부터 6개월보다 앞으로는 못 당긴다. 그 뒤로는 24개월까지 미룰 수 있고, 미룬 날을 다시 당기는 것도 6개월까지는 된다. 400 `before_period` · `too_far`(24개월) · `invalid_date` · `future_date` · `too_old` / 409 `no_period`.

- 승인하기 전에도 고친다 — 디스코드 승인 단계에 「결제한 날」과 어느 규칙인지가 보이고, 「결제한 날 고치기」로 바꾼다. `admin_audit` `payreq.paid_on` 에 누가 언제 바꿨는지 남긴다(`payreq-paid-on.cjs`).
- 카드 신청 `POST /payment-requests` 는 `paidOn`(선택 · 그로블에서 결제한 날 · 60일 전부터 오늘까지)을 받는다. 안 오면 **모름**이다 — 칸을 비울 수 없어 신청한 날과 memo 표시 「결제일 안 적음」을 같이 넣고, 화면 · 카드 · `GET /payment-requests`(`paidOn: ""`)에는 그 날을 보이지 않는다. 그로블 알림이 오면 결제한 날로 채워지고 멈추지 않는다. 그 전에 「이 대상으로 승인」을 누르면 원장이 날을 적을 때까지 승인되지 않는다. 카드 신청의 담당은 고른 값 · 듣던 담당과 관계없이 이무리다. 계좌이체는 통장 알림의 날을 쓰므로 받지 않는다(400).
- 결제한 날을 읽는 순서: 원장이 고친 날 → 통장 알림 → 결제 기록 → 신청서. 승인 화면 · 통장 글의 승인 버튼 · 승인 뒤의 규칙이 같은 함수(`voucher-rules.cjs` `payDay`)를 쓴다. 기준은 실제 입금한 날이다.
- 통장 알림에서 은행 입금 시각(`occurred_at`)을 못 읽었으면 알림이 온 날을 쓰고 승인 화면에 그렇게 적는다. 그런데 신청한 날과 규칙이 갈리면(1월 8일 · 9일) 정하지 않는다 — 승인 버튼 대신 두 날이 나오고, 원장이 고르면 `payreq.paid_on` 으로 남기고 이어서 승인한다.
  - 두 번 막기(§9.45.8)와 만날 때: 「따로 들어온 돈」 확인을 먼저 받고 날을 고르게 한다. 고른 날은 입금 줄을 먼저 잡은 쪽만 적는다 — 거의 같은 때 다른 날을 눌러도 들어간 날과 기록한 날이 같다. 신청 카드는 승인(`go` · `sure`) 때 입금 줄을 이은 뒤 날을 다시 보고, 화면과 다르면 승인하지 않고 새 날을 보인다.
- 승인을 누를 때 결제한 날이 화면에 보인 것과 달라졌으면(그사이 입금 알림이 붙음) 승인하지 않고 다시 보인다.

### 9.91.9 회차 넣기 — 무료로 드림 · 수업 문제로 돌려드림
서버 `owner-grants.cjs` · 화면 `staff-panel.html` 도구 탭과 디스코드 판수 조정 카드. 오너만.
- **무료로 드림** = 드린 날을 결제한 날로 본다. 1월 9일부터 드린 것은 새 규칙과 6개월, 1월 8일까지 드린 것은 전 규칙.
- **수업 문제로 돌려드림** = 어느 결제의 회차인지 골라야 하고, 그 결제한 날과 끝나는 날(미뤘으면 미룬 날)을 따른다.
- 무엇인지는 회차를 넣기 전에 `admin_audit` `voucher.grant` 로 남긴다. 못 남기면 넣지 않는다. 회차는 종전대로 `decide_games_adjustment` 가 넣는다.
- 트레이너가 바로 넣은 보상처럼 고르지 않은 것은 넣은 날까지 쓴 것 가운데 가장 최근 것으로 되돌아간다. 원장이 나중에 고를 수 있다.
- `GET /api/owner/lesson-grants` · `GET /api/owner/lesson-grants/payments?studentId=` · `POST /api/owner/lesson-grants` `{ studentId, trainerId, games, reason, type: "free" | "return", enrollmentId? }` 또는 `{ requestId, type, enrollmentId? }`.
  - 400 `pick_type` · `pick_payment` · `invalid_body` / 404 `student_not_found` · `trainer_not_found` / 409 `request_pending` · `not_a_grant`.
- 무료 회차의 끝나는 날도 수강생 앱 `lesson.periods` 에 같은 모양으로 들어간다.

### 9.91.7 시험
- `scripts/group-mix.test.cjs`(완료 · 고치기 · 취소 · 되살리기를 마음대로 섞어 매번 합을 본다. `MIX_RUNS` · `MIX_SEED`) · `scripts/server-wiring.test.cjs`(회차를 다루는 모듈에 운영이 넘기지 않는 것이 있으면 멈춘다).
- `scripts/group-fixes.test.cjs`(회차가 틀리게 빠지던 길 · 9.91.9) · `scripts/payreq-paid-on.test.cjs`(결제한 날).
- `scripts/owner-periods.test.cjs`(9.91.8).
- `scripts/group-lessons.test.cjs`(규칙 · 두 칸 · 두 번 누름 · 같은 날 기록) · `scripts/group-lessons-routes.test.cjs`(위 ①~⑥ 과 9.91.6).
- 줄 세우기는 서버 한 대 안에서만 된다. 배포로 두 대가 잠깐 겹친 사이 두 칸을 같은 순간에 누르면 두 번 빠지거나 덜 빠질 수 있다. 그때는 원장에게 알린다(자동으로 되돌리지 않는다). 같은 예약을 두 번 누른 것은 DB 함수가 막는다.

## 9.92 새 가격과 옛 가격 입금 (2027-01 · 코드 `config/payments.js` · `price-book.cjs` · `bank-match.cjs`)

**가격** — 레슨 10회 55,000 · 20회 105,000 · 30회 150,000 · 100회 480,000(한 번에 1개 · 계좌이체로만). 수강생 앱 `GET /pay-info` 의 `productKey` 는 `lesson10` · `lesson20` · `lesson30` · `lesson100`. 옛 키 `lesson21` · `lesson33` · `lesson99` 로 신청하면 400 `invalid_body`. 그래서 **서버와 수강생 앱은 같이 올린다**.
- 지난 신청의 이름표는 `PAST_LESSONS` 가 알려 준다. 이미 산 회차와 지난 기록은 바뀌지 않는다.
- 카드 결제 환경 값은 `GROBLE_LINK_LESSON10` · `GROBLE_LINK_LESSON20` · `GROBLE_LINK_LESSON30`. 판매를 멈춘 옛 상품 주소가 들어 있으면 켜지 않고 이름만 로그에 남긴다.

**기준** — 2027-01-01 00:00(한국 시각). 은행이 적은 입금 시각(`bank_alerts.occurred_at`)으로만 가른다. 알림이 뜬 때(`posted_at`)와 받은 때(`received_at`)는 쓰지 않는다. 날짜는 코드에 있어서(`bank-match.cjs` `OLD_PRICE_END`) 다시 배포하거나 되돌려도 바뀌지 않는다.

**옛 가격(45,000 · 90,000 · 140,000 · 420,000)으로 들어온 돈**
| 언제 들어왔나 | 신청 | 처리 |
|---|---|---|
| 12월 31일까지 | 없음 | 종전대로. 명부에 한 명이면 옛 가격 회차로 저절로 넣는다 |
| 언제든 | 옛 가격으로 해 둔 신청이 있음(14일 안) | 종전대로 그 신청과 짝을 짓는다. 1월 1일부터거나 시각을 못 읽었으면 글에 한 줄이 붙는다. 승인하면 신청에 적힌 회차가 들어간다 |
| 1월 1일 0시부터 | 없음 | 넣지 않고 원장에게 DM. 확인 버튼은 그대로 있어서 누르면 옛 가격 회차로 들어간다 |
| 입금 시각을 못 읽음 | 없음 | 넣지 않고 원장에게 DM. 확인 버튼은 그대로 |

- 옛 가격 금액으로 넣은 신청(앱 · 카드)은 원장 승인 글에 「옛 가격이에요. 결제한 날이 12월 31일까지인지 봐 주세요」가 나온다. 승인을 막지는 않는다.
**1월 2일부터 새로 팔지 않는 레슨 금액**(55,000 · 105,000 · 480,000 · 할인가 · `bank-match.cjs` `lessonStopNote`) — 2027-01-02 00:00(한국 시각)부터 들어왔는데 짝이 되는 신청이 없으면 저절로 넣지 않고 원장에게 DM. 확인 버튼은 그대로. 은행 시각을 못 읽으면 `posted_at` · `received_at` 차례로 본다. 신청이 있으면 종전대로 짝을 짓는다.

**옛 화면에서 온 레슨 신청 · 결제** — 2027-01-02 부터 `POST /api/apply` 의 레슨 10 · 20 · 30 · 100회와 `POST /api/payments/confirm` 의 같은 상품은 400 `{ error: "product_stopped", message: "지금은 새로 신청할 수 없는 상품이에요" }`. 결제는 토스에 승인을 요청하기 전에 막는다. 그 전에 연 결제창이거나 그 전에 저장된 신청(`consults.created_at`)이면 받는다. 신청을 못 읽으면 503 `check_failed`.

- 트레이너 앱 「입금 받음」은 새 가격만 고를 수 있다. 옛 가격으로 받은 돈은 원장이 위 버튼으로 넣는다.

### 9.92.1 그로블 카드 결제 알림 (`groble-webhook.cjs`)
- **승인 카드는 「이무리 개인레슨 10회 (2시간)」 · 「20회 (4시간)」 · 「30회 (6시간)」 세 상품만** 만든다. 전 이름(10P · 20P · 30P)으로 와도 같은 상품으로 받는다. 누가 사도 담당은 이무리다. 회차는 원장이 승인을 눌러야 들어간다. 결제한 날 = 그로블 결제 시각(KST).
- 낱개 값이나 수량이 가격표와 다르면 만들지 않고 원장에게 DM. 쿠폰으로 깎인 금액은 받는다(회차는 산 만큼 · 금액은 낸 돈).
- 그 밖의 상품(레벨 테스트 · 강의 · 자유반)은 「무엇이 팔렸다」 DM 만 간다. 종전에는 이것들도 승인 카드가 나갔다.
- 취소 요청 · 환불 · 정기결제 실패와 해지는 DM. 이 주문으로 만든 신청의 번호와 상태를 같이 적는다. 회차와 결제 기록은 자동으로 바꾸지 않는다.
- 보낸 곳 확인 = 공식 서명(`GROBLE_WEBHOOK_SECRET` · 앞뒤 5분). 틀리면 401 과 DM. **비밀값이 없거나 16자보다 짧으면 승인 카드를 만들지 않는다**(DM 만). 켜졌는지 · 길이가 되는지는 시작 기록과 `/recent` 의 `secretConfigured` · `secretLongEnough` 로만 보인다.
- 저장이 끝나고 원장에게 실제로 닿은 다음에만 200(승인 카드 · DM · 채널 글 중 하나). 기록만 남았거나 아무 데도 못 갔으면 503 → 그로블이 다시 보낸다. 같은 주문은 한 번(`payment_requests.deposit_ref` 부분 유니크 · 앱 신청과 같은 모양).
- 같은 주문번호 신청이 이미 있으면 회차 · 금액 · 결제한 날 · 담당을 견준다. 신청에 결제한 날이 없으면(모름) 알림의 날로 채우고 넘어간다. 다르면 `hold_note` 로 승인을 멈추고 무엇이 다른지 DM(못 보내거나 못 멈추면 503). 이미 승인됐으면 DM 만. 환불이 온 대기 신청도 멈춘다(못 멈추면 503).
- 통장 입금 글의 「결제 신청 #N 승인」 버튼은 카드 신청 · 멈춘 신청 · 결제한 날을 모르는 신청을 승인하지 않는다. 카드 신청은 통장 입금의 짝 후보에도 없다.
- 주문번호는 영문 · 숫자 · `-` · `_` 100자까지 **그대로** 저장한다(가리지 않는다). 따옴표 없는 긴 숫자는 원본 본문에서 글자로 읽고, 못 읽으면 카드 없이 DM.
- 낸 돈이 정가보다 크면 카드 없이 DM, 적으면 카드에 정가를 같이 적는다. 카드에는 별명으로 찾은 사람 · 비슷한 신청 번호도 적는다.
- 읽지 못한 알림은 값 없이 칸 이름만 `ops_state` `groble_webhook:unread` 에 최근 5건 남기고 DM.
### 9.92.2 원장이 카드 결제를 손으로 올리기 (`owner-card-payment.cjs` · `staff-panel.html` 도구 탭 「카드 결제 넣기」)
- `POST /api/owner/card-payments` `{ studentId, games: 10|20|30, quantity?, amount?, orderNo, paidOn }` → `{ ok, requestId, cardSent, repeated? }`. 같은 승인 카드가 간다.
- 직강 시간권은 `games` 대신 `hours: 8|24|48`을 보낸다(둘을 같이 보내면 400 `invalid_body`). 시간권은 결제한 날이 2027-01-09부터, 레슨 회차는 2027-01-01까지만 받는다. 아니면 400 `invalid_date`.
- 400 `invalid_body` · `invalid_amount` · `invalid_date` · `future_date` · `too_old` / 404 `student_not_found` / 409 `order_used`(이미 승인) · `order_diff`(대기 신청과 내용이 다름 — 앞의 카드를 다시 보낸다) · `order_diff_unsent`(다른데 그 카드도 못 보냄). 내용이 같은 대기 신청이면 누가 만들었든 카드만 다시 간다(`repeated`).
- 시험: `scripts/groble-webhook.test.cjs` · `scripts/owner-card-payment.test.cjs`.

### 9.92.3 직강 시간권 (2027-01-09부터 · `pass-payment.cjs` · `pass-consent.cjs` · `pass-refund.cjs` · `pass-owner.cjs` · DDL §127 · §128)
취소 규칙과 앱이 받는 값은 `docs/course-cancel-info.md` 가 정본이다.
- **승인하면 시간이 들어간다** — 카드 결제든 통장 입금이든 원장이 승인 단추를 누르면 산 시간이 강의로 들어가고 이용 기간(6개월)이 정해진다. 같은 신청은 한 번만 들어간다. 못 넣었으면 카드에 까닭과 「시간 다시 넣기」 단추가 남는다.
- **입금 하나에 시간권 하나** — DB 가 막는다(`course_terms.bank_alert_id` · `order_no` 가 하나씩). 금액과 시간이 값표(`hour-pass.js` 와 `course_pass_price_`)와 달라도 안 들어간다. 이때는 「확인했어, 그대로 넣기」 단추가 남고, 원장이 누르면 단추에 적힌 것만 넘어간다(`price` 금액 · `deposit` 입금 · `order` 주문번호 없음). 쿠폰으로 덜 낸 결제도 이 단추를 눌러야 들어간다. 값을 바꿀 때는 `hour-pass.js` 와 `course_pass_price_` 를 같이 고친다.
- 1월 9일 전 결제와 옛 강의는 전처럼 손으로 넣는다.
- **결제 전 동의** — `POST /api/hour-pass/agree` `{ name, discord, hours, offAir, won, version, adult }`(로그인 없음 · 1분에 10번). 동의한 때와 그때 본 글 전문은 서버가 적는다. 409 `not_on_sale` · `version_mismatch` · `guardian_required` / 400 `invalid`(`field`) / 503 `unavailable`.
- **환불 미리 보기** — `GET /api/owner/refund-preview?studentId=&on=YYYY-MM-DD`(원장만 · `on` 을 안 보내면 오늘). 셈만 하고 돈을 돌려주거나 적지 않는다.
  - `{ studentId, on, passes: [ … ] }`. 새 규칙이면 `{ courseId, status, rule: "new", paidOn, endsOn, days, paidWon, hours, usedHours, leftHours, within7Days, ended, usedWon, feeWon, refundWon, byUsWon, refunds, refundState, refundedOn, keptOn }`. `byUsWon` 은 우리가 수업을 그만둘 때의 금액이다.
  - `refunds` 는 이미 돌려드린 돈이고 아래 「돌려드린 금액 보기」와 같은 모양이다. **`refundWon` 과 `byUsWon` 은 이 돈을 빼지 않은 금액이다**(합인지 하나씩인지 몰라서 셈하지 않는다). `refundState` 는 DB `course_refund_` 의 답(`"refunded"` · `"unclear"` · `null`), `refundedOn` 은 「환불했어」로 적은 날, `keptOn` 은 「계속 쓰셔」로 적은 날이다.
  - 강의, 출석, 빠진 시간, 돌려드린 돈 가운데 하나라도 못 읽으면 503 `unavailable` 이다. 0시간으로 셈하거나 시간권이 없다고 하지 않는다. 앱이 쓰는 `loadCourseProgress` 는 전과 같다.
  - 전에 산 회차를 바꾼 시간이면 금액 없이 `{ courseId, status, rule: "old", hours, usedHours, leftHours, fromGames, paidWon }`. 전 환불 규칙으로 원장이 셈하고, 바꾸기 전보다 적게 돌려주지 않는다.
  - 시간으로 산 강의가 없으면 `passes: []`. 못 읽으면 503.
- **환불하면 새 예약과 이용 기간 알림이 멈춘다** — 그로블 환불은 웹훅이 `course_refund_marks` 에 신청과 주문번호로 적는다(`passPayment().markRefunded` · 같은 알림은 한 줄). 손으로 넣는 환불은 `payments` 환불 줄에 `course_id` 를 적으면 된다. 이미 잡힌 예약은 지우지 않고 원장에게 DM 한 번으로 알린다(예약이 남아 있으면 7일 뒤 다시).
- **환불한 돈으로는 시간이 안 들어간다** — 승인은 됐는데 시간이 아직 안 들어간 신청이 전액 환불되면 `course_pass_apply` 가 `refunded` 로 막는다. 「확인했어, 그대로 넣기」로도 못 넘어가고 단추도 안 달린다. 일부 환불이면 들어가고, 넣은 뒤에 계속 쓰는지 묻는다.
- **낸 돈을 모두 돌려줬으면 답과 상관없이 환불이다** — 전액 환불 알림, 일부 환불의 합이 낸 돈과 같은 때, 이어진 `payments` 환불 줄의 합이 낸 돈 이상인 때. 이때는 `kept` 라고 답해도 `state: "refunded"` 가 온다. 합이 모자라면 답한 뒤에 적힌 환불마다 다시 묻는다(같은 날이라도).
- **환불 표시를 못 했으면** DM 에 「환불 표시를 못 했어요. 직접 눌러 주세요」가 가고 그로블에서 다시 받는다.
- **입금자 이름이 다르면** — 금액만 같아서 이어진 입금이면 원장 답에 「이름이 다름」 한 줄이 붙는다. 이름은 응답과 로그에 남기지 않는다.
- **일부 환불은 묻는다** — 그로블 일부 환불과 어느 강의인지 안 적힌 환불은 환불로 치지 않는다. 남은 시간은 그대로 쓰고 `course_pass_ending()` 이 `refundCheck: true` 를 준다. 원장의 답: `POST /api/owner/course-passes/:courseId/refund-answer` `{ answer: "refunded" | "kept" }` → `{ ok, courseId, state }`. `refunded` = 새 예약과 알림을 멈춘다 · `kept` = 계속 쓴다. 돈과 결제 기록은 안 바꾼다. 400 `invalid_body` / 404 `not_found`. 화면은 관리 화면 도구 탭의 「환불 미리 보기」이고 DM 이 그 순서와 명부 번호를 적는다.
- 환불 미리 보기 · 환불 답하기 · 출석 목록과 취소 · 경고 되돌리기는 판매 스위치가 꺼져 있어도 된다.
- **새로 산 시간권이 있나** — `GET /api/owner/course-passes/any`(원장만) → `{ any }`. 판매 스위치를 꺼도 이미 산 분이 있으면 관리 화면에 환불 · 출석 · 경고 칸을 남긴다. 표가 없으면 `false`, 못 읽으면 503(화면은 이때도 칸을 보인다).
- **돌려드린 금액 보기** — `GET /api/owner/course-passes/:courseId/refunds`(원장만 · 읽기만) → `{ courseId, studentId, hours, paidWon, refunds: [ { day, won, from: "groble" | "payment" | "unlinked" } ] }`(옛것부터). 「환불했어」를 누르기 전 확인 창에 보이고, `studentId` 가 화면에서 보던 분과 다르면 화면이 그만둔다. `groble` 은 그로블 알림(금액을 모르면 `won: null`), `payment` 는 이 시간권에 이어진 환불 기록, `unlinked` 는 어느 결제인지 안 적힌 환불. 그로블이 그때까지의 합을 보낼 수도 있어서 더하지 않고 하나씩 보인다. 400 `invalid_query` / 404 `not_found`(새로 산 시간권이 아님) / 못 읽으면 503.
- **경고 보기와 되돌리기**(원장만) — `GET /api/owner/course-strikes?studentId=` → `{ studentId, warnings: { count, max: 3 }, strikes: [ { bookingId, courseId, kind: "warning" | "late" | "no_show", minutes, warningNo, slotStart, personal, createdAt, voidedAt, voidReason, canVoid, thirdBookingId } ] }`(새것부터).
  - `POST /api/owner/course-strikes/:bookingId/void` `{ reason }`(2~200자) → `{ ok, bookingId, minutesBack, unitsLeft }`. 빠진 시간이 돌아온다. 세 번째 경고를 되돌리면 앞의 두 경고가 다시 살아난다.
  - 400 `reason_required` / 404 `not_found` / 409 `already_voided` · `void_third_first`(이미 세 번째로 묶인 앞의 경고 — `thirdBookingId` 를 먼저 되돌린다). `canVoid: false` 면 단추를 안 보인다.
- **출석 목록과 출석 취소**(원장만 · 관리 화면) — `GET /api/owner/course-attendance?studentId=` → `{ studentId, items: [ { attendanceId, bookingId, courseId, courseLevel, heldOn, startTime, personal, kind: "attended" | "no_show", units, minutes, cancelled, cancelReason, canCancel, canNoShow } ] }`(새것부터). 불참 줄은 `attendanceId` 가 null 이고 `bookingId` 가 온다. `minutes` 는 시간으로 산 강의만 오고 옛 회차는 null 이라 `units` 를 보인다. 우리 사정으로 취소한 출석의 예약은 불참 줄로 안 보인다.
  - `POST /api/owner/course-attendance/:attendanceId/cancel` `{ reason, noShow? }` → `{ ok, attendanceId, studentId, courseId, heldOn, unitsLeft }`, 시간으로 산 강의면 `minutesLeft` · `minutesTotal` · `deductMinutes`(안 빠지면 0)도 온다. 트레이너 앱의 「출석 취소」(§9.22.2)와 같은 함수다.
  - 400 `reason_required` · `invalid_body` / 404 `not_found` / 409 `already_cancelled` · `bulk_row`.
- **원장에게 가는 DM** — 출석에서 시간을 다 못 뺀 것과 환불했는데 잡힌 예약. DB 가 `course_notices` 에 쌓고 서버가 매 틱 한 건에 한 번 보낸다. 못 보내면 다음에 다시 보낸다.
- **판매 켜기 전에** — §127, §128 을 실행하고 부팅 점검에서 `course_terms` · `course_refund_marks` · `course_strikes` · `course_notices` · `pass_agreements` 가 모두 OK 인지 본다. 스위치는 `hour-pass.js` 의 `SALE_OPEN` 하나다.
- 시험: `scripts/course-pass.test.cjs` · `course-pass-api.test.cjs` · `pass-payment.test.cjs` · `pass-owner.test.cjs` · `pass-consent.test.cjs`. 같은 순간에 겹치는 시험은 `scripts/course-pass-race.cjs` 를 손으로 돌린다(진짜 Postgres 17 을 이 컴퓨터에 잠깐 켠다 · 파일 맨 위에 쓰는 법).

- 시험: `scripts/bank-alerts.test.cjs`(앞뒤 1분 · 바로 그 시각) · `scripts/growth-price.test.cjs`(시각이 한 번만 적힘).

## 9.93 레벨 테스트 「입금 뒤 신청」 (`deposit-first.cjs` · 2027-01)

사이트 신청서(`/api/apply`)로 들어온 **레벨 테스트만**. 입금이 확인되기 전에는 신청으로 치지 않는다. 주말반 · 통합반 · 수강생 앱 · 영상 QR(/go)은 그대로다.

**켜고 끄기** — `ops_state` 한 줄. 행이 없거나 못 읽으면 꺼짐(옛 방식). 배포만으로는 켜지지 않는다.
| 키 | 값 | 뜻 |
|---|---|---|
| `level_test:deposit_first` | `{"on": true}` | 전체를 켠다. 하루 한 번 목록 DM 도 같이 켜진다 |
| `level_test:waiting_list` | `{"on": false}` | 목록 DM 만 끈다 |

```sql
-- 켜기(끌 때는 true 를 false 로)
insert into public.ops_state (key, value) values ('level_test:deposit_first', '{"on": true}')
on conflict (key) do update set value = excluded.value, updated_at = now();
```

- **새 신청과 옛 신청** — 켜져 있을 때 저장된 신청만 `consults.registered_by = 'site_deposit_first'` 표시가 붙는다. 신청이 끝나면 비운다. 켜기 전에 들어온 신청에는 표시가 없어 옛 방식 그대로 끝난다. 새 칸이나 새 상태 값은 없다(DDL 없음).
- **입금 전** — 신청 카드 · 원장 바로 DM · 「들어왔어」 글 · 상담 일정 카드 · 30분 전 알림 · 아침 요약 · 캘린더 · 유비서 브리핑에 안 나온다. 시간 잡기와 「끝남」은 409 `deposit_waiting`. 상담 보드에는 입금 대기(`deposit: "waiting"`)로 보인다. 이틀 뒤 통장 확인 DM(§9.64.9)과 손님 DM 스위치는 그대로다. 입금 전에 나가는 손님 DM 두 가지(맞춤 DM §9.57 · 서버 입장 환영 DM §9.55)는 「신청을 받았어요」 대신 「입금이 확인되면 신청이 끝나요」라고 적고, 편한 날짜를 묻는 대신 「날짜는 입금이 확인된 뒤에 같이 잡아요」라고 적는다. 입금이 확인된 뒤에 나가면 종전 글이다. 매출 시트 한 줄도 종전대로 신청 때 적힌다.
- **입금 뒤** — 1분마다 도는 점검이 신청 카드 한 번과 원장 DM 한 번을 보내고 `intake_state = confirmed` 로 바꾼다. 통장에서 저절로 맞았든, 단추를 눌렀든, 토스 결제든 같은 길이다. 보내기가 실패하면 다음 점검에서 다시 보낸다. 한 번 표시는 `consult_cards.intake_notified_at`(카드) · `confirmed_dm_at`(DM).
- **신청 응답** — `received` 가 「아직 신청 전이에요. 입금이 확인되면 신청이 끝나요」이고 `pendingDeposit: true` 가 붙는다. 화면은 이 값이 있을 때만 문구를 바꾼다.
- **신청 단추 글** — `GET /api/apply/mode` → `{ "depositFirst": true | false }`(로그인 없음 · 서버가 30초 동안 같은 값을 쓴다). 화면은 `true` 이고 레벨 테스트를 골랐을 때만 「입금 안내 받기」로 적는다. 못 읽으면 종전 글이다.
- **저장 실패** — 503 `{ error: "apply_save_failed", message }`. 오너에게 DM. DM 도 안 되면 신청 채널에 개인정보 없이 한 줄.
- **「입금 확인」 단추** — 레벨 테스트비와 같은 입금이 짝이 없거나 여럿이거나 이름만 맞을 때, 그 통장 글에 기다리는 신청이 새것부터 붙는다(글 하나에 단추 25개까지 · 다른 단추가 있으면 그만큼 적게). 저절로 짝을 짓지 않는다. 오너만 누를 수 있고, 누르면 누구의 얼마인지 보여 준 뒤 한 번 더 묻는다. 켜기 전에 들어온 입금 전 신청도 같이 보인다. 입금 한 건은 신청 하나에만 쓴다. 결제 기록은 만들지 않는다(회계 대조 그대로).
- **하루 한 번 목록 DM** — 기다리는 신청이 있는 날만, 13시부터 18시 사이에 한 통. 신청 단추 최대 20개. 신청한 날부터 7일 뒤(한국 날짜)까지 넣고, 그 마지막 날에는 줄 끝에 「내일부터 목록에서 빠져」를 붙인다. 목록에서 빠져도 신청 기록과 통장 글 단추는 그대로다.
- **돈을 안 받기로 한 신청** — 결제 상태에는 무료 값이 없어 `paid_status` 는 `unpaid` 로 남는다. `charge_type = free` 면 목록 DM · 통장 글 단추 · 통장 짝맞추기 · 이틀 뒤 통장 확인 DM 에서 빠지고, 전에 나간 단추를 눌러도 바뀌지 않는다. 신청을 무료로 돌릴 때는 `charge_type = free` · `free_reason = service` · `intake_state = null` · `registered_by = session` 을 같이 적는다(데이터 변경이라 오너 확인 뒤). `registered_by` 가 `site_deposit_first` 로 남으면 시간을 잡을 수 없다. 이렇게 돌린 신청은 신청 카드가 따로 안 나간다.
- **옛 방식으로 되돌리기** — 스위치를 끄면 붙잡아 둔 입금 전 신청의 카드가 1분 안에 나가고 옛 방식으로 바뀐다. **서버를 옛 버전으로 되돌릴 때는 먼저 스위치를 끄고 1~2분 기다린다.** 옛 서버는 이 표시를 몰라서 붙잡아 둔 신청의 카드를 보내지 않는다.
- **켜기 전에 할 것** — 맞춤 DM(§9.57 · `intake_dm:on`)은 아래를 고칠 때까지 계속 꺼 둔다. 「입금 뒤 신청」을 켜는 데는 걸리지 않는다.
  - 손님 답장이 신청 카드로 안 넘어온다. 맞춤 DM 은 신청 카드보다 먼저 나가서 `intake_dms.card_msg_id` · `card_channel_id` 가 비고, 입금 뒤 카드가 나가도 채워지지 않는다. 그래서 `relayIn` 이 `noCard` 로 끝나고 답장이 아무에게도 안 보인다. 카드를 보낸 뒤 글 번호를 그 줄에 적고, 카드가 나가기 전에 온 답장을 어디에 보일지 정해야 한다.
- 시험: `scripts/deposit-first.test.cjs` 와 `intake-dm` · `bank-alerts` · `consult-board` · `consult-cards` · `slot-sync-routes` 의 §9.93.
