# 직강 취소 값 `cancelInfo` (2026-12-30 · 1월 9일 전에 나감)

어느 규칙인지, 언제까지 취소되는지, 지금 취소하면 무엇이 빠지는지는 **DB 함수 `course_cancel_info` 한 곳**이 정한다.
서버, 수강생 앱, 트레이너 앱, 유비서는 그 값을 그대로 쓴다. 결제한 날을 읽어 따로 계산하지 않는다.

## 규칙 가르기

- **새 규칙**: 2027년 1월 9일부터 새로 산 직강 시간권에서 빠지는 예약
- **옛 규칙**: 그 전에 산 회차, 무료로 드린 회차, 옛 회차에서 바꾼 시간, 통합반 직강 8회, 결제한 날을 모르는 것

| | 옛 규칙 | 새 규칙 |
|---|---|---|
| 여럿이 듣는 직강 | 시작 1시간 전까지. 경고와 불참 차감 없음 | 3시간 전까지 그냥 취소. 그 뒤 1시간 전까지 경고 1번(3번이면 1시간 빼고 0부터). 1시간 안이나 불참은 1시간 |
| 개인레슨 | 시작 1시간 전까지(지금 되는 그대로) | 전날 밤 9시까지. 그 뒤와 불참은 3시간 |

정각은 모두 「까지」에 든다. 우리 사정으로 취소하면 언제든 안 빠지고 경고도 없다.
옛 규칙의 직강 개인레슨은 화면과 약관에 「3시간 전까지」로 적혀 있지만 실제로는 1시간 전까지 된다. 전에 산 분이 지금보다 나빠지지 않게 그대로 두었다. `until`은 실제로 되는 시각이다.
직강 개인레슨 칸은 `lesson_type = course`이고 정원(`capacity`)이 1인 칸이다. `personal`은 전에 산 레슨 회차로 듣는 칸이라 여기에 들지 않는다.

## 값

```json
{ "newRule": true, "until": "2027-01-12T17:00:00+09:00", "warnUntil": "2027-01-12T19:00:00+09:00",
  "ifNow": "warning", "warningNo": 2, "deductMinutes": null, "noShowMinutes": 60,
  "nextChangeAt": "2027-01-12T19:00:00+09:00" }
```

| 이름 | 뜻 |
|---|---|
| `newRule` | 새 규칙이면 true |
| `until` | 아무것도 안 빠지고 취소할 수 있는 마지막 시각(정각 포함, +09:00). 이미 지났어도 그대로 준다 |
| `warnUntil` | 경고만 붙는 마지막 시각. 새 규칙의 여럿이 듣는 직강만이고 나머지는 null |
| `ifNow` | 지금 취소하면: `free` 안 빠짐, `warning` 경고, `deduct` 시간이 빠짐, `blocked` 스스로 취소 못 함. 옛 규칙은 `free`와 `blocked`뿐이고, 수업이 시작되면 모두 `blocked` |
| `warningNo` | `warning`일 때 이번이 몇 번째인지(1, 2, 3). 아니면 null |
| `deductMinutes` | 지금 취소하면 빠지는 분. 세 번째 경고와 직강 1시간 안은 60, 개인레슨은 180. 안 빠지면 null |
| `noShowMinutes` | 안 오면 빠지는 분. 새 규칙 직강 60, 개인레슨 180. 레슨 회차에서 바꾼 시간의 개인레슨은 108(0.6회, 전에 빠지던 만큼). 직강 회차에서 바꾼 시간과 나머지 옛 규칙은 0 |
| `nextChangeAt` | `ifNow`가 다음으로 바뀌는 시각. 더 안 바뀌면 null |

서버가 규칙을 못 정하면(함수가 아직 없거나 조회 실패) `cancelInfo` 키를 **아예 보내지 않는다**. 화면과 봇은 지금 그대로 둔다.

### 산 방식 `courseOrigin` (수강생 앱만)

`cancelInfo`와 나란히 온다. 안에 들어 있지 않다. 오는 곳은 셋이다: `GET /availability`의 직강 칸, `GET /summary`의 `nextBooking`(직강일 때), 직강 `POST /bookings` 응답.

| 값 | 뜻 |
|---|---|
| `units` | 전에 산 회차. 무료로 드린 회차, 통합반 직강 8회, 결제한 날을 모르는 것도 여기에 든다 |
| `converted` | 전에 산 회차를 바꾼 시간 |
| `pass` | 2027년 1월 9일부터 새로 산 시간권 |

그 예약에서(열린 칸은 지금 잡으면) 빠질 강의의 값이다. 서버가 표를 못 읽었거나 강의를 모르거나 `newRule`과 안 맞으면 **키를 아예 보내지 않는다**. `minutesTotal`이 없다고 전에 산 회차로 짐작하지 않는다.

## 주는 곳

| 쓰는 쪽 | 곳 |
|---|---|
| 수강생 앱 | `GET /availability`의 내 예약 칸(그 예약의 값)과 열린 직강 칸(지금 예약하면 걸릴 값), `GET /summary`의 `nextBooking`, `POST /bookings` 응답 |
| 수강생 앱 | `DELETE /bookings/:id` 성공 응답의 `warningNo`, `deductMinutes`: 실제로 된 일. 409 `cancel_window_passed`는 `blocked`일 때만 |
| 수강생 앱 | `GET /pay-info`의 `timePassOpen`: `hour-pass.js`의 `SALE_OPEN`이 켜졌을 때만 true |
| 트레이너 앱 | `GET /slots`의 직강 칸 `bookings[].cancelInfo`, `GET /course-classes?slotId=`의 `students[].courses[].cancelInfo`, `POST /slots/:id/bookings` 409 `course_choice_needed`의 `courses[].cancelInfo` |
| 트레이너 앱 | `POST /bookings/:id/no-show` 응답의 `deductMinutes`: 실제로 빠진 분(안 빠지면 null) |
| 유비서 | DB 함수 `course_cancel_info` |

`POST /bookings/:id/cancel`(트레이너)은 우리 사정으로 보고 아무것도 빼지 않는다. 새 규칙 예약을 수강생 사정으로 취소할 때만 `late: "student"`를 보내면 그 시각의 규칙대로 되고, 응답에 `warningNo`와 `deductMinutes`가 온다. 시작 전이면 `ifNow`가 무엇이든 받는다. `free`면 둘 다 null이고 아무것도 안 빠진다. 시작한 뒤에는 409 `already_started`다.

**새로 산 시간권만** 잡아 둔 예약을 센다. 개인레슨은 잡아 둔 것을 빼고 3시간이 남아야 잡힌다. 여럿이 듣는 직강은 잡아 둔 칸을 하나에 1시간씩 센 뒤 남은 시간이 있어야 한다. 모자라면 둘 다 409 `hours_short`이고 `message`에 화면에 띄울 말이 온다. DB 함수는 `solo`로 가른다(true면 개인레슨). 전에 산 회차와 바꾼 시간은 지금처럼 조금이라도 남아 있으면 잡힌다(개인레슨도).

환불한 시간권으로 새로 잡으면 409 `pass_refunded`이고 `message`가 온다. 이미 잡힌 예약은 지우지 않고 원장에게 알린다. 강의를 안 고른 예약은 막힌 강의를 건너뛰고 되는 강의를 쓴다.

실제로 빠지는 시간은 그분의 남은 시간을 넘지 않는다. 그래서 응답의 `deductMinutes`는 60, 108, 180보다 작을 수 있다. 바꾼 시간이 108분 빠진 뒤에는 남은 분이 60으로 나누어떨어지지 않을 수 있다(12분 단위).

### 트레이너 앱의 강의 한 줄 (`GET /students/:id`의 `courseHistory[]`)

- `warnings`: `{ "count": 0~2, "max": 3 }`. 새 규칙일 때만
- `refundPreview`: `{ "usedHours", "leftHours", "withPenalty", "endsOn" }`. 새 규칙일 때만. 금액은 넣지 않는다

### 출석으로 빠지는 시간

여럿이 듣는 직강은 시간으로 산 것(새 시간권과 바꾼 시간)만 들은 시간만큼 빠진다. 1시간 단위로 고르고 더 잘게 나누지 않는다.

- 강의 줄에 `hourly: { "defaultMinutes", "maxMinutes" }`가 오면 출석 때 시간을 고른다. 화면에 보일 최대(`maxMinutes`)는 그 칸을 연 길이와 그분의 남은 시간 가운데 작은 쪽이고, 처음 값은 3시간과 최대 가운데 작은 쪽이다
- `POST /slots/:id/attendance` 본문에 `minutes: [{ "studentId", "minutes": 60의 배수 }]`을 더 보낸다. 안 보낸 분은 처음 값으로 빠진다. 그 칸을 연 길이를 넘으면 400이고 아무것도 쓰지 않는다
- 남은 시간이 모자라도 출석은 막지 않는다. **0까지만 빼고**, 새로 산 시간권이면 뒤에 잡아 둔 다른 예약의 몫(직강 1시간, 개인레슨 3시간)도 남긴다. 다 못 뺐으면 원장에게 DM이 한 번 간다. `deductMinutes`가 고른 시간보다 작거나 0일 수 있다
- `hourly`는 `GET /course-classes?slotId=`의 `students[].courses[]`에 온다. 이미 시작했거나 지난 칸도 온다(취소된 칸만 뺀다)
- `POST /bookings/:id/complete`도 처음 값으로 빠진다. 고르려면 본문에 `minutes`(60의 배수)를 보낸다. 개인레슨은 늘 3시간이다
- 칸 없이 기록하는 `POST /course-attendance`도 같은 `minutes`를 받는다. 최대는 `durationMin`(안 보내면 180)이고 1시간이 안 되는 자투리는 버린다. 안 보낸 분은 최대, 3시간, 남은 시간 가운데 작은 쪽이 빠진다. 옛 회차 분을 `minutes`에 넣으면 400 `invalid_minutes`이고 아무것도 쓰지 않는다
- 위 두 곳의 응답에 실제로 빠진 분이 `deductMinutes`로 온다. 시간으로 산 분일 때만
- `unitsLeft`는 지금처럼 회차(1회 = 3시간)다. 시간으로 산 분에게는 `unitsLeft`가 오는 곳마다 `minutesLeft`와 `minutesTotal`(60의 배수)이 더 온다
- 원장이 출석을 취소하면(`POST /course-attendance/:id/cancel`) 시간이 돌아오고 아무것도 안 빠진다. 정말 안 온 것이면 `noShow: true`를 보낸다. 그러면 불참 규칙대로 빠진다. 시간으로 산 분이면 응답에 `deductMinutes`(안 빠지면 0)가 온다. 칸 없이 적은 출석에는 예약이 없어서 `noShow`를 보내도 안 빠진다
- 옛 직강 회차와 개인레슨에는 `hourly`가 없고 지금처럼 늘 1회(3시간)다
- 옛 직강 회차로 1시간 칸(정원 2명 이상)을 들으면 같은 날 3시간까지 묶어 1회만 빠진다. 네 번째 시간부터 1회가 더 빠진다
- `unitNote`는 출석을 적는 트레이너에게 보여 줄 한 줄이다. `GET /course-classes?slotId=`의 `students[].courses[]`에만 온다. 옛 회차인 강의이고 그 칸의 정원이 1명이 아닐 때만 온다(정원이 비어 있어도 온다)
  - 1시간 이하 칸: 「전에 산 회차는 1시간 칸을 같은 날 세 시간까지 들어도 1회예요. 네 번째 시간부터 1회가 더 빠져요」
  - 그보다 긴 칸: 「전에 산 회차라 1시간만 들어도 1회가 빠져요」. 1월 9일부터는 뒤에 「시간으로 바꾸면 1시간만 빠져요」가 붙는다
- 옛 회차를 시간으로 바꾸는 주소는 없다. 1월 9일부터 원장 쪽에서 한 분씩 바꾼다
- 캘린더 자동 기록은 1시간 칸(정원 2명 이상)의 출석을 적지 않는다. 원장이 칸마다 적는다
- 직강 칸은 30분부터 3시간까지와 4, 5, 6, 7, 8시간으로 열 수 있다

## DB 함수 (유비서가 바로 부른다)

- `course_cancel_info(p_student_id, p_booking_id, p_slot_id, p_course_id)` 읽기만. 넷 다 bigint이고 뒤의 셋은 비울 수 있다.
  - 잡힌 예약: `p_booking_id`를 준다. 아직 안 잡은 자리: `p_slot_id`를 준다(`p_course_id`는 강의를 골랐을 때만)
  - 위 값에 `bookingId`, `slotId`, `courseId`, `personal`(개인레슨이면 true)이 더 온다. 못 정하면 `{ "error": "..." }`
- `book_course_slot`: 인자 그대로. 답에 `hours_short`와 `pass_refunded`가 더 생긴다. 둘 다 새로 산 시간권에만 나온다
- `cancel_booking`: 인자 그대로. 새 규칙이면 경고와 차감까지 한 번에 하고 `warningNo`, `deductMinutes`를 돌려준다. 같은 예약을 두 번 불러도 한 번만 된다
- `course_pass_ending()`: 이용 기간이 30일이나 7일 남은 분. `studentId`, `courseId`, `endsOn`, `daysLeft`(30 또는 7), `hoursLeft`, `noticeKey`. 하루 걸러도 빠지지 않게 30은 30~8일, 7은 7~0일 남은 동안 나온다. 보냈는지는 봇이 `noticeKey`로 기억한다
  - 환불한 시간권은 저절로 빠진다. 그로블이 **전액** 환불을 알려 왔을 때, 그 강의나 같은 주문번호에 이은 환불 기록이 있을 때, 그 강의 결제가 모두 무효일 때다. 돌려준 돈의 합이 낸 돈만큼이면 원장이 「계속 쓴다」고 답했어도 환불한 것이다. 강의를 끝난 것으로 바꾸지 않아도 된다
  - `refundCheck`가 true면 그로블 일부 환불에 원장이 아직 답하지 않았거나, 답한 뒤에 환불이 또 적혔거나(같은 날이라도), 어느 강의인지 안 적힌 환불 기록이 있다. 남은 시간은 그대로 쓸 수 있다. **수강생에게 보내지 말고** 원장에게 묻는다. **이때는 `noticeKey`를 보낸 것으로 기억하지 않는다.** 기억하면 원장이 「계속 쓴다」고 답한 뒤에도 수강생에게 안 간다
  - 답은 `POST /api/owner/course-passes/:courseId/refund-answer`로 한다(`docs/trainer-portal-api.md` §9.92.3). 환불 줄에 `course_id`를 적어도 풀린다
