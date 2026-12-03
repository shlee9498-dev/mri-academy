# /pubg-app Phase 2 멀티소스 리서치 (Item #61 · 2026-12-03)

> 목적: 실제 유저 페인포인트와 콜아웃 용어를 찾아 `/pubg-app` Phase 2(34문항 브리핑 번역기 · 커뮤니티 · 깐부 매칭 · 서바이버 교과서)에 바로 반영한다.
> 원칙: 출처가 있는 내용만 쓴다. 원문을 직접 열지 못한 소스는 「확인 범위」에 그대로 적는다.

## 0. 확인 범위 (정직 표기)

| 소스 | 실제로 확인한 것 | 한계 |
|---|---|---|
| 인벤 배그 팁 게시판 | 「초보 스쿼드(3인 이상)가 숙지하면 유용한 팁」 본문 요약(메타 설명) 직접 수집, 검색 요약으로 연막 소생·기절/즉사 팁 확인 | 게시판 목록 페이지는 본문이 렌더링되지 않아 글 단위 통계(추천 수 등)는 없음 |
| 디시 · 에펨코리아 · 배그 공식카페 | 검색에서 배그 브리핑 관련 원문이 잡히지 않음 | **원문 미확인.** 이 문서의 한국 커뮤니티 근거는 인벤 기준이다 |
| 유튜브 브리핑/팀플 영상 | 직접 시청·자막 분석 안 함 | 영상 근거 0건. 대신 PC Gamer·Dignitas 등 텍스트 가이드로 대체 |
| 레딧 r/PUBATTLEGROUNDS · r/CompetitivePUBG | 검색 요약(레딧 미러 · LFG 관련 결과) 수준 | **스레드 원문 미열람.** 레딧 인사이트는 검색 요약과 콜아웃 가이드에 기대고 있다 |
| 전적 사이트 | PUBG Lookup 종료 공지, DAK.GG 앱스토어 설명, PUBG 개발자 포털 featured apps | 이탈 설문 데이터 없음 |
| GitHub · 공식 문서 | pubg.sh 클라이언트, pubg-minimap-replay, PUBG 텔레메트리 문서, Bubblewrap/TWA, Capacitor 8 업데이트 문서, Google Play UGC 정책 | — |

## 1. 한국 스쿼드 브리핑 실수 TOP 10 (근거 · 앱 반영)

| # | 실수 | 근거 | 앱 반영 |
|---|---|---|---|
| 1 | 내 기준 방향(「내 2시」 「오른쪽」 「저기」)으로 콜 | 「한 사람의 왼쪽은 다른 사람의 오른쪽」, left/right/here/there 대신 방위 사용 권장 (PC Gamer, Dignitas, GamerTagMythras) | bq-16 · bq-27 · 교과서 Ch.2 |
| 2 | 화면 상단 알파벳·숫자(방위/격자) 대신 핑에만 의존 | 「적 위치는 핑보다 마이크로 상단의 알파벳과 숫자로 브리핑」 (인벤) | bq-17 · bq-32 |
| 3 | 이동 핑을 여러 명이 찍어 동선이 꼬임 | 「이동경로 핑은 한 사람만 찍으세요」 (인벤) | bq-17 · Ch.2 체크리스트 |
| 4 | 차량 엄폐 적을 「차 앞/뒤」로 콜(보는 사람마다 반대) | 방위·고정 랜드마크 원칙의 차량 적용 (MRI 원칙 정본 + 가이드 공통 원칙) | bq-01 · bq-15 · bq-22 · bq-30 |
| 5 | 건물 창문을 「왼쪽 창문」으로 콜(반대편 팀원에겐 뒤집힘) | 상대 기준 좌우 금지 원칙 | bq-03 · bq-13 · bq-18 · bq-24(고층 기준층) |
| 6 | 능선 「꺾인 데 오른쪽」처럼 상대 기준 지형 콜 | 같은 원칙 + 고정 랜드마크 병기 권장 (guildorder 콜아웃 가이드) | bq-02 · bq-19 |
| 7 | 기절 팀원에게 바로 뛰어가 2연속 기절 | 「적 위치를 모르면 주변에 연막을 뿌리고 살리는 것이 좋다」 (인벤) | bq-21 · bq-31 |
| 8 | 「잡았다」만 말해 기절/확킬 구분 안 됨 | 기절이면 살아 있는 팀원이 있고 바로 사망이면 없다(인벤) → 구분 콜이 판단을 바꿈 | bq-33 · Ch.3 |
| 9 | 킬로그·생존 수를 안 보고 감으로 진입 | 같은 인벤 팁(기절/즉사로 잔여 인원 판단) | bq-07 · bq-20 · bq-28 · Ch.3 |
| 10 | 교전 중 감정어·잡담으로 오디오를 덮음 | 「PTT 규율 · 표준화된 콜 · 방위와 거리(m)」 권장 (guildorder 스쿼드 콜아웃 가이드, PC Gamer) | bq-32 · Ch.2 「3초를 넘기는 습관」 |

## 2. 4대 맵 콜아웃 용어 (확인된 지명만)

- **에란겔**: 포친키(Pochinki) · 학교 · 로족(Rozhok) · 밀리터리 베이스 · 조지폴 · 야스나야 폴랴나 (pubg.wiki · GamesRadar 맵 가이드)
- **미라마**: 로스 레오네스(최대 도시) · 페카도(카지노) · 엘 포조 · 산 마르틴 · 몬테 누에보 (GamesRadar · GameSkinny)
- **태이고**: 호산 교도소(Ho San Prison) · 갈대밭 지형 (pubg.com 공식 태이고 소개)
- **론도**: 자데나 시티(고층 빌딩 · 에스컬레이터) · NEOX 팩토리(맵 정중앙 · 로테이션 요지) · Yu Lin(빽빽한 숲 · 중장거리 시야 제한) · 대나무 숲 · 20곳 이상 명명 지역 (에픽게임즈 스토어 론도 가이드)
- 공통: 방위 숫자(0 북 · 90 동 · 180 남 · 270 서), 거리(m), 앞범퍼(엔진)/뒷범퍼(트렁크), 기준층(옥상/옥상 아래/중간/1층)

> 지명 한글 표기가 공식 확인되지 않은 곳(Yu Lin 등)은 영문 그대로 썼다.

## 3. 글로벌 · 경쟁 유저 인사이트

1. **랜덤 스쿼드 피로** — 유저들은 r/PUBATTLEGROUNDS 디스코드 · 공식 디스코드 LFG 채널, Steam 그룹(성인 듀오/스쿼드 지향)으로 팀을 따로 구한다. 음성 채팅 독성 때문에 curry.gg 같은 서비스가 **랭크 · 맵 선호 · 나이 · 국가 필터** 스쿼드 파인더를 제공한다 → MRI 깐부 매칭의 **매너 태그 · 마이크 필수 · 티어 필터**와 같은 방향.
2. **전적 사이트 이탈 이유** — PUBG Lookup 은 운영 비용과 「PUBG 의 잦은 API 변경을 따라가지 못해」 종료했다(공식 종료 공지). 숫자 전적만으로는 유지 동력이 약하다 → MRI 앱은 전적 복제가 아니라 **브리핑 훈련 · 복기 · 매칭** 같은 행동 변화에 집중한다.
3. **전적 사이트가 이미 하는 것** — DAK.GG: 레이팅 · 승률 · K/D · 평균 딜 · 저격 거리 · 카카오 서버 · 핵 의심 공유 · e스포츠(앱스토어 설명). PKGG: 텔레메트리로 봇 킬 제외 · 무기 메타. → 이 영역은 경쟁하지 않는다.
4. **동반 앱에서 원하는 것(요약)** — 믿을 수 있는 팀원 찾기(필터 · 매너), 팀 콜 표준화, 빠른 복기. Phase 2 는 이 세 가지를 각각 깐부 매칭 · 3초 번역기 · 30초 복기/커뮤니티 복기 질문으로 받는다.

## 4. GitHub · 플랫폼 베스트 프랙티스

- **텔레메트리 좌표**: PUBG 텔레메트리 location 의 x·y·z 는 **센티미터** 단위 (documentation.pubg.com Telemetry Objects). 향후 2D 복기 도식은 이 단위를 맵 크기로 나눠 정규화한다.
- **2D 리플레이 오픈소스**: `pubgsh/client`(MIT · React · 텔레메트리 파싱 + 캔버스 2D 리플레이), `web-engine/pubg-minimap-replay`(canvas · PixiJS 미니맵 리플레이). 참고 대상은 이 두 개로 한정한다.
- **제외 목록(안티치트 위험)**: 검색에 함께 잡힌 「PUBG map hack」 「PUBG Radar」 류 저장소는 메모리 읽기 기반이라 **BattlEye 위험 · 참고 금지**. 앱은 외부 키 입력 · 매크로 · 메모리 접근 0%를 유지한다.
- **PWA → TWA(Google Play)**: Bubblewrap 이 매니페스트로 안드로이드 프로젝트를 만들고, **Digital Asset Links** 검증이 안 되면 전체화면이 아닌 브라우저 바가 보인다. 최신 Bubblewrap 은 assetlinks 파일을 직접 만들지 않고 `fingerprint` 명령을 준다 (Google codelab · Chrome TWA 문서) → 기존 `mobile/pubg-app-twa/sync-assetlinks.cjs` 흐름 유지.
- **Capacitor 8**(대안 경로): targetSdk 36 · minSdk 24 · AGP 8.13 · Gradle 8.14.3 · Node 22.22+ · JDK 21 · Android Studio Otter 2025.2.1+, `adjustMarginsForEdgeToEdge` 제거 · 코어 System Bars 플러그인 추가 (capacitorjs.com 8.0 업데이트 문서 · Ionic 발표). Android 16 은 SDK 36 앱의 edge-to-edge 유예를 없앤다 → 상단/하단 safe-area 처리(`env(safe-area-inset-*)`)를 이미 적용해 둔 것이 그대로 유효.
- **Google Play UGC 정책**: 공개 UGC 앱은 **앱 안에서 콘텐츠·사용자 신고**, **사용자 차단**, **건너뛸 수 없는 이용 규칙 동의**가 필요하다 (Play Console 도움말 9876937 · 12923286) → 커뮤니티에 신고 사유 4종 · 작성자 차단 · 첫 글/댓글 전 동의 체크를 넣었다.

## 5. Phase 2 반영 결과 (리서치 → 코드)

| 인사이트 | 구현 위치 |
|---|---|
| 상대 기준 방향 금지 · 방위 숫자 | `pubg-app-bank.js` bq-16 · bq-27, 교과서 Ch.2, SVG `compass_bearing` |
| 이동 핑 1인 · 교전 중 정보 콜만 | bq-17 · bq-32, SVG `grid_ping` |
| 창문 · 능선 · 차량 고정 좌표 | bq-18 · bq-19 · bq-22 · bq-24 · bq-30, SVG `window_lr` · `ridge_turn` · `highrise_floor` |
| 연막 → 견제 → 소생 | bq-21 · bq-31, SVG `smoke_revive` |
| 기절/즉사 · 생존 수 역산 | bq-20 · bq-28 · bq-33, 교과서 Ch.3, SVG `knock_count` |
| 4대 맵 필터 + 공통 전술 | 6탭(전체 34 · 에란겔 7 · 미라마 7 · 태이고 7 · 론도 7 · 공통 6) |
| 랜덤 스쿼드 피로 · 매너 필터 | 매너 태그 5종(3초 브리핑 지향 · 마이크 필수 · 멘탈 클린 · 오더 선호 · 백업/연막) + 궁합 근거 표시 + 자리비움 숨기기 |
| 숫자보다 행동 변화 | 오답노트(틀린 문항 자동 수집 · 맞히면 제거) · 교과서 체크리스트 |
| UGC 스토어 심사 | 커뮤니티 신고 4사유 · 작성자 차단 · 동의 체크 · 신고 3명 자동 숨김 · 연락처/이메일/링크/멘션 자동 가림 |

## 6. 출처 URL

- 인벤 「초보 스쿼드(3인 이상)가 숙지하면 유용한 팁」: https://www.inven.co.kr/board/battlegrounds/5074/24
- 인벤 배그 팁과 노하우 게시판: https://www.inven.co.kr/board/battlegrounds/5074/71 · https://m.inven.co.kr/board/powerbbs.php?come_idx=5074
- PC Gamer 스쿼드 커뮤니케이션 가이드: https://www.pcgamer.com/pubg-squad-guide/
- Dignitas 팀 커뮤니케이션: https://dignitas.gg/articles/how-to-be-a-better-teammate-with-communication-and-teamwork
- GamerTagMythras 콜아웃 용어집/팀 커뮤니케이션: https://gamertagmythras.com/blog/pubg-battlegrounds/pubg-callouts-glossary · https://gamertagmythras.com/blog/pubg-battlegrounds/pubg-team-communication-guide
- Guild Order 스쿼드 콜아웃·규율: https://guildorder.com/games/pubg/wiki/communication-and-callouts
- Prima Games 효과적 소통: https://primagames.com/tips/playerunknowns-battlegrounds-how-communicate-effectively
- r/PUBATTLEGROUNDS 디스코드(LFG): https://discord.com/servers/pubg-reddit-289466476187090944
- curry.gg 스쿼드 파인더: https://curry.gg/en/pubg/teams
- PUBG Lookup 종료 공지: https://pubglookup.com/news/pubg-lookup-is-shutting-down-tomorrow
- DAK.GG 앱 설명: https://apps.apple.com/kr/app/id1465698102
- PUBG 개발자 featured apps: https://developer.pubg.com/featured_apps
- PUBG 텔레메트리 객체 문서: https://documentation.pubg.com/en/telemetry-objects.html
- pubg.sh 클라이언트: https://github.com/pubgsh/client
- pubg-minimap-replay: https://awesome.ecosyste.ms/projects/github.com%2Fweb-engine%2Fpubg-minimap-replay
- 에픽게임즈 론도 가이드: https://store.epicgames.com/news/a-guide-to-pubg-battlegrounds-massive-new-map-rondo
- pubg.com 태이고: https://pubg.com/en/game-info/maps/taego
- pubg.wiki 맵: https://pubg.wiki.gg/wiki/Maps
- GamesRadar 미라마/에란겔: https://www.gamesradar.com/pubg-miramar-map-guide · https://www.gamesradar.com/au/pubg-erangel-map-guide/
- PWA in Play 코드랩: https://developers.google.com/codelabs/pwa-in-play
- TWA 최신 변경: https://developer.chrome.com/docs/android/trusted-web-activity/whats-new
- Capacitor 8 업데이트: https://capacitorjs.com/docs/updating/8-0 · https://ionic.io/blog/announcing-capacitor-8
- Google Play UGC 정책: https://support.google.com/googleplay/android-developer/answer/9876937 · https://support.google.com/googleplay/android-developer/answer/12923286
