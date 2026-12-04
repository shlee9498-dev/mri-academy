# MRI 배그코치 — Google Play TWA / AAB 10분 출시 런칭 가이드

- **패키지명 (Application ID)**: `gg.mriacademy.pubgapp` *(기존 `rewind-app`의 `kr.rewind.app`과 충돌 없음)*
- **운영 웹앱 주소 (PWA)**: `https://mriacademy.gg/pubg-app`
- **웹 매니페스트**: `https://mriacademy.gg/pubg-app.webmanifest`
- **Digital Asset Links**: `https://mriacademy.gg/.well-known/assetlinks.json`
- **개인정보처리방침 / 계정 삭제 URL**:
  - `https://mriacademy.gg/privacy`
  - `https://mriacademy.gg/privacy#account-delete`

---

## 1. 사전 준비 (최초 1회)

1. **Node.js 22+** 설치 확인 (`node -v`).
2. **JDK 17 & Android SDK**:
   - 최초 `bubblewrap` 실행 시 JDK/Android SDK가 없으면 Bubblewrap CLI가 자동으로 내려받을지 묻습니다 (`Y` 입력 시 1회 자동 설치 완료).
3. **Google Play Console 개발자 계정** 본인 확인 완료.

---

## 2. 1줄 명령어로 서명된 AAB 빌드하기

### Windows (PowerShell)
```powershell
pwsh mobile/pubg-app-twa/build-aab.ps1
```

### macOS / Linux / CI
```bash
bash mobile/pubg-app-twa/build-aab.sh
```

> **최초 빌드 시 키스토어 생성 안내**
> - `mobile/pubg-app-twa/mri-pubg-app-upload.keystore`가 자동 생성됩니다(`.gitignore`로 Git 커밋 영구 차단).
> - 비밀번호와 키스토어 파일은 반드시 **안전한 로컬 백업 폴더 / 비밀번호 관리자**에 보관하세요. (업로드 키는 Play App Signing으로 분실 시 재설정 가능하지만 백업 필수)

빌드가 끝나면 `mobile/pubg-app-twa/app-release-bundle.aab` 파일이 생성됩니다.

---

## 3. Google Play Console 업로드 → 주소창 제거 (`assetlinks.json` 1줄 연결)

TWA(Trusted Web Activity)가 앱 실행 시 상단 브라우저 주소창을 완전히 숨기고 순수 네이티브 앱처럼 열리려면 **Google Play App Signing SHA-256 지문**을 `/.well-known/assetlinks.json`에 등록해야 합니다.

1. Google Play Console → **앱 만들기** → 패키지명 `gg.mriacademy.pubgapp` 확인.
2. **테스트(내부 테스트 또는 비공개 테스트)** 트랙에 방금 빌드한 `app-release-bundle.aab` 업로드.
3. 좌측 메뉴 **설정 → 앱 무결성 → 앱 서명**에서 **`앱 서명 키 인증서`의 `SHA-256 인증서 지문`** 복사.
   - 로컬 테스트 APK도 주소창 없이 확인하려면 `업로드 키 인증서` SHA-256도 함께 복사.
4. 레포 루트에서 아래 **1줄 명령어** 실행:
   ```bash
   node mobile/pubg-app-twa/sync-assetlinks.cjs "<PLAY_APP_SIGNING_SHA256>" "<OPTIONAL_UPLOAD_SHA256>"
   ```
5. 변경된 `.well-known/assetlinks.json` 커밋 & 푸시 → Cloudflare Pages 자동 배포(약 1분).
6. 브라우저에서 정상 응답 확인:
   - `https://mriacademy.gg/.well-known/assetlinks.json` (`Content-Type: application/json`, HTTP `200`)
   - Google Digital Asset Links 검증기:
     `https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://mriacademy.gg&relation=delegate_permission/common.handle_all_urls`

---

## 4. 무료 vs Pro 정책 & Phase 1 심사 안전선

| 구분 | Phase 1 (현재 출시 버전) | Phase 2 (Pro 인앱 구독 도입 시) |
|---|---|---|
| **무료 기본** | 커뮤니티(공감·댓글) 무제한 · **아이디 기본 비공개(무료 보호)** · 3초 브리핑 일일 1세트(5문항) · 개념티어/배그 MBTI 1회 진단 · 하루 1~3회 깐부 매칭 신청 | 동일 유지 (프라이버시 보호는 영구 무료) |
| **Pro 구독** | **`얼리액세스 무료 개방 중`** 표시 (결제 SDK 미연동 · 외부 결제 유도 0건) | 월 3,900원 · 연 29,900원 예정 · Google Play Billing 정식 인앱 구독 연동 (15% 소규모 개발자 수수료 적용) |
| **Play 결제 프로필** | **비판매자(무료 앱)** 로 즉시 출시 가능 (사업자 통장/정산 심사 대기 0일) | 판매자(결제 프로필) 등록 후 Pro 구독 상품 활성화 |

---

## 5. 계정 유형별 출시 속도 (개인 vs 사업자)

- **개인 개발자 계정**: 비공개 테스트(옵트인 테스터 **12명 × 연속 14일**) 완료 후 프로덕션 신청 → GmI 클랜원/수강생 선발대 15~20명 이메일 등록으로 안정적 통과.
- **조직(사업자) 계정** (무리아카데미 D-U-N-S 번호 등록 시): 12명 × 14일 비공개 테스트 요건 **면제** → 내부 테스트 검증 후 바로 프로덕션 심사 제출 가능.

---

## 6. Phase 2 Capacitor 8 네이티브 확장 경로

Phase 2에서 **Google Play Billing(Pro 구독)**, **FCM 푸시 알림**, **네이티브 햅틱**, **iOS App Store 출시**를 붙일 때는 이미 준비된 `mobile/pubg-app-twa/capacitor.config.json` 및 `native-shell/`을 그대로 사용합니다.

```bash
cd mobile/pubg-app-twa
npm install
npm install @capacitor/android @capacitor/push-notifications @capacitor/haptics
npm run cap:add:android
npm run cap:sync:android
```

- `appId`(`gg.mriacademy.pubgapp`)가 TWA와 동일하므로 기존 Google Play 앱의 **업데이트 버전(`versionCode + 1`)**으로 유저 데이터·리뷰·설치 수를 그대로 유지하며 무중단 전환할 수 있습니다.
