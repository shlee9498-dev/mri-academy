# Instagram 댓글 -> 팔로우 확인 -> 개인 DM + 3분기 트리아지 자동화 설정 가이드 (5분 완료)

`mri-academy` 자체 Meta 공식 Instagram Webhook 엔진(`lib/ig-comment-dm.cjs`)을 `@emuri_pubg` 계정에 연결하는 운영 가이드입니다.
비공식 스크래핑 없이 Meta 공식 Instagram Graph API / Messaging API Webhook 규격만 사용하며, 기본값은 **Dry-Run(외부 발송 OFF)** 으로 잠겨 있습니다.

---

## 1. 사전 준비 (Prerequisites)

1. **`@emuri_pubg` 프로페셔널 계정 전환**
   - 인스타그램 앱 -> 설정 -> 계정 유형 및 도구 -> **프로페셔널 계정(크리에이터 또는 비즈니스)** 전환 확인
   - 메시지 제어에서 **연결된 도구에서 메시지에 액세스하도록 허용** 활성화
2. **Meta for Developers 앱 생성**
   - [Meta for Developers](https://developers.facebook.com/)에서 새 앱 생성
   - 제품 추가: **Instagram** (`Instagram API with Instagram Login` 사용)

---

## 2. 필수 Meta 권한 (Permissions)

| 권한 이름 | 용도 |
| --- | --- |
| `instagram_business_basic` | 프로페셔널 계정 기본 정보 및 팔로우 여부(`is_user_follow_business`) 조회 |
| `instagram_business_manage_comments` | 게시물/릴스 댓글 Webhook 수신 및 공개 대댓글 1회 작성 |
| `instagram_business_manage_messages` | 댓글 Private Reply 1차 DM 발송, Postback/Quick Reply 수신, 2차 CTA 및 3분기 트리아지 처방전 DM 발송 |

> 참고: 앱 개발 모드에서는 앱 역할에 등록된 테스터 계정으로 즉시 테스트할 수 있으며, 전체 공개 사용자 대상 자동화 전 **Meta App Review**에서 위 3개 권한의 Advanced Access 승인을 받아야 합니다.

---

## 3. Meta Webhook 등록 설정

Meta 앱 대시보드 -> **Instagram -> API 설정 -> Webhooks 구성**에서 아래 값을 입력합니다.

- **Callback URL**: `https://mri-academy-production.up.railway.app/api/webhooks/instagram`
- **Verify Token**: Railway 환경변수 `IG_WEBHOOK_VERIFY_TOKEN`에 등록할 무작위 문자열 (최소 32바이트 랜덤 문자열 권장)
- **구독 필드 (Subscribed Fields)**:
  1. `comments`
  2. `messages`
  3. `messaging_postbacks`

---

## 4. Railway 환경변수 설정 (5개)

Railway 서비스(`robust-embrace`) -> **Variables**에 아래 환경변수를 등록합니다. (값은 절대 코드/문서/채팅에 기록하지 마세요.)

| 환경변수 이름 | 필수 여부 | 설명 |
| --- | --- | --- |
| `IG_APP_SECRET` | 필수 | Meta 앱 설정 -> 기본 설정의 App Secret (`X-Hub-Signature-256` 원본 바이트 검증용) |
| `IG_WEBHOOK_VERIFY_TOKEN` | 필수 | Meta Webhook 등록 시 입력하는 Verify Token과 동일한 값 |
| `IG_ACCESS_TOKEN` | 실발송 시 필수 | 장기(Long-lived) Instagram User Access Token |
| `IG_BUSINESS_ACCOUNT_ID` | 실발송 시 필수 | `@emuri_pubg` Instagram Business/Creator Account ID (자기 댓글 무한 루프 방지 겸용) |
| `IG_DM_AUTOMATION_ENABLED` | 안전 스위치 | 기본값 `false` (Dry-Run 모드: 외부 Graph API 호출 0건). 검증 완료 후에만 `"true"`로 전환 |

---

## 5. 지원 키워드 (6종) 및 3단계 자동화 흐름

댓글 공백/대소문자를 무시하고 아래 6개 트리거에 매칭합니다.

| 슬러그 | 트리거 키워드 | 팔로우 게이트 | 목적지 및 안내 |
| --- | --- | --- | --- |
| `scan` | `진단`, `자가진단`, `MRI` | 적용 | 30초 무료 배그 MRI 자가진단기 (`https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=scan`) |
| `leveltest` | `레벨`, `레벨테스트`, `수강`, `신청`, `강의` | 적용 | 1:1 정밀 레벨테스트(20,000원) 및 수강 신청 (`https://mriacademy.gg/apply.html?utm_source=instagram&utm_medium=dm&utm_content=leveltest`) |
| `clan` | `클랜`, `GmI`, `가입` | 적용 | GmI 클랜 (110명+, 만 18세+, 500h+, 주 2회 접속, 가입비 없음, `https://discord.gg/YfZD8d22wJ`) |
| `settings` | `감도`, `설정`, `키설정` | 적용 | 2026 최신 배그 키설정/감도 최적화 영상 (`https://youtu.be/cx12jXleqGw`) + 1:1 진단 신청 |
| `map` | `지도`, `지명`, `미라마`, `에란겔` | 적용 | 배그 지명/전술 해부 풀강의(미라마 v5, 에란겔) + 무료 자가진단 (`https://mriacademy.gg/scan?utm_source=instagram&utm_medium=dm&utm_content=map`) |
| `partner` (VIP) | `협업`, `협찬`, `파트너`, `문의` | **우회 (즉시 발송)** | 공식 파트너 미디어킷 (`https://mriacademy.gg/partner?utm_source=instagram&utm_medium=dm`) + `shlee9498@gmail.com` VIP DM |

### 단계별 동작
1. **1단계 (댓글 수신)**:
   - 중복 확인: `comment:<commentId>`(30일) + `user:<fromId>:<slug>`(24시간) 메모리 및 `ops_state` 영속 저장 (DDL 0건)
   - **일반 5종 키워드**: 츤데레 유비서 공개 대댓글 4종 중 랜덤 1회 + 7일 Private Reply 1차 DM (`팔로우 완료, 링크 받기` 버튼 포함)
   - **VIP `partner` 키워드**: 정중한 비즈니스 공개 대댓글 1회 + 팔로우 게이트 없이 공식 파트너 미디어킷 + 이메일 안내 CTA DM 즉시 발송
2. **2단계 (팔로우 확인)**:
   - `POSTBACK_VERIFY_FOLLOW:<slug>`(Postback 또는 Quick Reply) 수신 -> Meta Graph API `GET /{senderId}?fields=username,is_user_follow_business` 호출
   - `true`: 요청한 CTA 링크 카드 발송 + **원탭 3분기 트리아지 버튼** 3개 동시 제공
   - `false`: 팔로우 안내 문구 + 재확인 버튼 발송
3. **3단계 (원탭 3분기 트리아지 처방전)**:
   - `TRIAGE_AIM` ("초반 교전, 에임이 답답해"): 에임/초탄 팩폭 + `/scan` + `https://youtu.be/cx12jXleqGw` + 1:1 레벨테스트(20,000원)
   - `TRIAGE_MACRO` ("중후반 자리, 자기장이 꼬여"): 회전각/자리 팩폭 + `/scan` + `https://youtu.be/lPeFwhOlN6M` + 1:1 레벨테스트(20,000원)
   - `TRIAGE_SQUAD` ("같이 뛸 클랜, 스쿼드 필요해"): GmI 클랜 (110명+, G드컵, 5v5) + `https://discord.gg/YfZD8d22wJ` + 1:1 레벨테스트(20,000원)
   - 모든 처방전 DM 하단에 친구 동반 정규 등록 시 레벨테스트(20,000원) 무료 혜택 안내 문구를 자동 첨부합니다.

---

## 6. Meta App Review 체크리스트 및 Dry-Run -> Live 전환 절차

### App Review 체크리스트
- [ ] `@emuri_pubg` 프로페셔널 계정 연결 및 메시지 도구 액세스 허용 확인
- [ ] `instagram_business_basic`, `instagram_business_manage_comments`, `instagram_business_manage_messages` 3개 권한 녹화 시연 영상 준비
- [ ] 개인정보처리방침 URL(`https://mriacademy.gg/privacy.html`) 및 앱 아이콘/카테고리 등록
- [ ] Webhook URL 검증(`GET /api/webhooks/instagram`) 및 `X-Hub-Signature-256` 서명 검증 통과 확인

### Dry-Run -> Live 전환 절차
1. Railway에 `IG_APP_SECRET`, `IG_WEBHOOK_VERIFY_TOKEN`, `IG_ACCESS_TOKEN`, `IG_BUSINESS_ACCOUNT_ID`를 등록하고 `IG_DM_AUTOMATION_ENABLED`는 **`false`**(또는 미설정)로 유지합니다.
2. Meta 대시보드에서 Webhook Verify를 완료하고 테스트 댓글을 작성합니다.
3. 오너 권한으로 상태 엔드포인트를 조회해 `mode: "dry_run"`, `counters.stage1DryRun >= 1`, `recent` 기록을 확인합니다.
   ```bash
   curl -H "x-admin-key: <OWNER_API_KEY>" \
     https://mri-academy-production.up.railway.app/api/webhooks/instagram/status
   ```
4. Dry-Run 수신과 6종 키워드 매칭이 정상 확인되면 Railway에서 `IG_DM_AUTOMATION_ENABLED=true`로 변경 후 재기동합니다.
5. 테스터 계정으로 일반 키워드(1단계 댓글 -> 2단계 미팔로우/팔로우 -> 3단계 트리아지 처방전)와 VIP `partner` 우회 발송을 최종 검증합니다.
6. 이상 징후 발생 시 `IG_DM_AUTOMATION_ENABLED=false`로 즉시 되돌려 1초 만에 외부 발송을 차단할 수 있습니다.
