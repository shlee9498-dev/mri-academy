# MRI 사이트 · 앱 → 디스코드 연동 현황 (Item 687 · 2026-12-23 실측)

> 결제 · 등록 · 일정 상태가 디코 역할 · DM · 유비서 안내로 이어지는지 한 장에 모은다. 코드 위치 기준이고, 켜짐 여부는 env · ops_state 이름만 적는다(값 없음).
> 새로 더한 것은 **굵게**. 새 발송은 기본 OFF + 멱등 키다.

| 상태 변화 | 누가 받나 | 무엇 | 코드 | 스위치(기본) | 멱등 |
|---|---|---|---|---|---|
| 사이트 상담 신청 | 원장 | DM 「지금 연락」 · 입금 후보 | `site-intake.cjs` | 항상 | 신청 번호 |
| 웹 신청서 저장 | 신청자 | 맞춤 첫 DM | `intake-dm.cjs` | ops_state | 신청 번호 |
| 통장 입금 알림 | 원장 · 채널 | 짝 후보 DM · 「💰│입금알림」 한 줄 | `bank-match.cjs` · `bank-channel.cjs` | `BANK_ALERT_SECRET` · ops_state `bank_alerts:channel` | `bank_alerts.notified_at` |
| 그로블 결제 | 원장(웹훅 채널) | 결제 알림 + 결제 신청 카드 · **상담 신청 후보 번호** | `groble-webhook.cjs` | `GROBLE_*` | 주문번호 |
| 토스 PG 결제 | 원장 | 확인 DM | `toss-confirm.cjs` | 토스 키 | 주문번호 |
| 결제 신청 승인(= 결제 확정) · 앱 미연결 | 수강생(없으면 트레이너) | 앱 안내 DM 한 번 | `welcome-guide.cjs` | `WELCOME_DM_ON` | ops_state `welcome:sent` |
| **결제 신청 승인 · 앱 연결된 수강생** | 수강생 | **유비서 「결제 확인 · nP 등록 · 앱에서 시간 고르기」** | `yubiseo-bridge.cjs` → gmi-casino-bot `payment_confirmed` | **`YUBISEO_BRIDGE_PAYMENT=1` + 브리지 켜짐 · 봇 `MRI_STUDENT_EVENT_SEND=1`(둘 다 기본 OFF)** | eventId `payment_confirmed:<신청번호>` · 봇 anon_meta |
| 승인됐는데 본표 미반영 | 원장 | 매일 DM | `payreq-monitor.cjs` | `BOT_PAYREQ=1` | 하루 한 번 |
| **입금 끝났는데 상담 일정 없음(63 · 73 형태)** | 원장 | **매일 DM(번호 · 경과만)** · 상담 보드 `attention` | `consult-paid-guard.cjs` | **`CONSULT_PAID_GUARD_DM=1`(기본 OFF)** · 보드 표시는 항상 | 하루 한 번(maybeRunDaily) |
| 앱 예약 | 트레이너 · 원장 / 수강생 | DM(notifyBooking) / 유비서 「수업 전 복기」 | `booking-api.cjs` · `yubiseo-bridge.cjs` | 브리지 `YUBISEO_BRIDGE_ENABLED` | `booking_created:<id>` |
| 복기 보내기 | 수강생 · 트레이너 · 원장 · 공용 채널 | 유비서 안내 | `review-api.cjs` → 봇 | 브리지 | `review_published:<id>` |
| 수업 끝 · 트레이너 답 | 수강생 | 복기 DM 2종 | `review-dm.cjs` | ops_state `review_dm:on` | 수업 번호 |
| 앱 안 쓰는 수강생 | 수강생 | 설치 → 첫 예약 길잡이 | `app-guide.cjs` | ops_state | 단계별 |
| 역할 단위 · 한 사람 공지 | 지정 대상 | 미리보기 → 오너 「보내」 | `role-dm.cjs` · `direct-dm.cjs` | ops_state 요청 | 요청 번호 |
| 디코 역할 부여 | — | **자동 없음**(수동 · 오너) | — | — | — |

## 빈 곳 · 이번에 메운 것
1. **결제 확정 → 연결된 수강생 안내** 가 없었다(welcome-guide 는 미연결만) → `payment_confirmed` 이벤트(디코 버튼 승인 · 통장 짝 반영 승인 두 길).
2. **입금 뒤 일정 누락 감시** 가 없었다 → `consult-paid-guard`.
3. 그로블 상담 결제가 어느 상담인지 안 가리켰다 → 후보 번호(읽기만).

## 남은 빈 곳(추천만 · 코드 없음)
- 결제 확정 → 디코 「수강생」 역할 자동 부여 — 역할 변경은 오너 · 클로드 담당이라 코드로 넣지 않았다. 추천: 승인 카드에 「역할 주기」 버튼(오너가 누름).
- 예약 취소 · 일정 변경 → 수강생 유비서 안내 — 추천: `booking_cancelled` 이벤트를 같은 브리지 모양으로.
