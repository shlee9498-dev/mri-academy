# q_1797163 + q_1797165 추가형 DDL 계획 · 스냅샷 · 검증 체크리스트

- 작성일: 2026-12-13 · 담당: Item #209 (`dev-ops`)
- 대상 마이그레이션: `migrations/20261213_killrace_dual_platform_additive.sql`
- 안전선: 본 작업은 **로컬 검증·드라이런·Draft PR 오픈까지만** 수행하며, 운영 DB 실쓰기/DROP/ALTER TYPE/DELETE는 **0건**이다.

---

## 1. 기존 스키마 현황 조사 결과 (코드·SQL 정본 기준)

| 테이블 | 기존 정본 위치 | 현재 컬럼·제약 현황 | 카카오 듀얼계정 지원 현황 |
|---|---|---|---|
| `public.clan_registry` | `supabase_admin_panel.sql` §12, `supabase/migrations/20261204_0118_clan_registry_max_two.sql` | `id, discord_id, discord_name, real_name, platform ('kakao'|'steam'), pubg_name, account_id, season, verified_at, updated_at, created_at, active_hours, ownership_confirmed, confirmed_at, pws_eligible` / §118 MAX 2 트리거(`trg_clan_registry_max_two`) 적용 | `platform='steam'` + `platform='kakao'` 2행 저장은 이미 가능하나, **단일행 `kakao_nick` 전용 컬럼은 미존재** |
| `public.event_defs` | `supabase_admin_panel.sql` §31 | `id, name, window_start, window_end, created_at` (+ 선택 `late_revive_cut_sec`) | 회차 단위 `platform`, `slot_key` 컬럼 미존재 |
| `public.event_teams` | `supabase_admin_panel.sql` §31 | `event_id, team_name, platform CHECK (platform IN ('steam','kakao')), members jsonb` | 이미 `steam` / `kakao` 정합 완료 |
| `public.ops_state` | `supabase_admin_panel.sql` §13 | `key text primary key, value jsonb, updated_at timestamptz` | 무중단 폴백 저장소(`killrace:unmanned:sessions`, `killrace:tiers:kakao`)로 즉시 사용 가능 |

### DDL 즉시 실행 필수 여부 판단
- **즉시 실행 필수 여부: 선택(Non-blocking / 무중단 하위호환)**
  - 서버 코드(`lib/killrace-dual-platform.js`)는 기존 §118 `clan_registry` 2행 구조(`platform='steam'`, `platform='kakao'`)와 `ops_state`를 우선 활용하며, `kakao_nick` 컬럼이 없는 운영 DB에서도 `PGRST204`/`column does not exist`를 감지해 자동 폴백한다.
  - 따라서 **오너 승인 후 안전한 비경기 시간대에 추가형 DDL을 적용**하면 단일행 `kakao_nick` 미러링·인덱스 가속·`killrace_platform_tiers` 영속 테이블까지 활성화된다.

---

## 2. 추가형 DDL 확정 컬럼명 (Item #210 유비서 Q&A 정합 정본)

### `public.clan_registry` (추가 3컬럼 + 인덱스 2개)
- `kakao_nick text` — 카카오 배그 닉네임 미러 컬럼 (예: `GmI_academyMRI`)
- `kakao_account_id text` — PUBG `kakao` 샤드 `account.*` 안정 ID
- `kakao_verified_at timestamptz` — PUBG `kakao` 샤드 실존 확인 시각
- 인덱스: `idx_clan_registry_discord_platform (discord_id, platform)`, `idx_clan_registry_kakao_nick_lower (lower(kakao_nick)) WHERE kakao_nick IS NOT NULL`

### `public.event_defs` (추가 2컬럼 + 인덱스 1개)
- `platform text NOT NULL DEFAULT 'steam'` — 회차 기본 플랫폼 (`steam` | `kakao`)
- `slot_key text` — 오늘/내일 슬롯 식별 키 (예: `2026-12-13:kakao`)
- 인덱스: `idx_event_defs_platform_start (platform, window_start DESC)`

### `public.killrace_platform_tiers` (신규 선택 테이블 + RLS)
- PK: `(platform, ign)`
- 컬럼: `platform ('steam'|'kakao')`, `ign`, `discord_id`, `discord_name`, `account_id`, `tier`, `personal_score`, `games`, `completed_rounds`, `provisional`, `provisional_src`, `updated_at`
- RLS: `ENABLE ROW LEVEL SECURITY` (정책 0 = `service_role` 전용)

---

## 3. 읽기 전용 사전 스냅샷 쿼리 (실행 전 필수 기록)

```sql
-- [Pre-1] 기존 clan_registry 컬럼 및 행 수 스냅샷
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'clan_registry'
 ORDER BY ordinal_position;

SELECT platform, count(*) AS rows, count(DISTINCT discord_id) AS unique_users
  FROM public.clan_registry
 GROUP BY platform
 ORDER BY platform;

-- [Pre-2] event_defs 컬럼 및 최근 회차 확인
SELECT column_name, data_type, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'event_defs'
 ORDER BY ordinal_position;

SELECT id, name, window_start, window_end
  FROM public.event_defs
 ORDER BY id DESC
 LIMIT 5;

-- [Pre-3] 신규 테이블 미존재 확인 (기대: NULL)
SELECT to_regclass('public.killrace_platform_tiers') AS existing_table;
```

---

## 4. 적용 후 검증 체크리스트 (실행 직후 필수 확인)

```sql
-- [Post-1] clan_registry 추가 컬럼 3종 확인 (기대: 3행)
SELECT column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name = 'clan_registry'
   AND column_name IN ('kakao_nick', 'kakao_account_id', 'kakao_verified_at')
 ORDER BY column_name;

-- [Post-2] clan_registry 기존 행 수 불변 확인 (Pre-1 합계와 정확히 일치)
SELECT platform, count(*) AS rows, count(DISTINCT discord_id) AS unique_users
  FROM public.clan_registry
 GROUP BY platform
 ORDER BY platform;

-- [Post-3] event_defs 추가 컬럼 2종 및 기본값 확인 (기존 행 platform='steam')
SELECT count(*) AS total_events,
       count(*) FILTER (WHERE platform = 'steam') AS steam_default_rows
  FROM public.event_defs;

-- [Post-4] killrace_platform_tiers 테이블 + RLS 활성화 확인 (기대: relrowsecurity = true)
SELECT c.relname, c.relrowsecurity
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname = 'killrace_platform_tiers';

-- [Post-5] 추가 인덱스 5종 생성 확인
SELECT indexname
  FROM pg_indexes
 WHERE schemaname = 'public'
   AND indexname IN (
     'idx_clan_registry_discord_platform',
     'idx_clan_registry_kakao_nick_lower',
     'idx_event_defs_platform_start',
     'idx_kpt_platform_discord',
     'idx_kpt_platform_tier'
   )
 ORDER BY indexname;
```

---

## 5. 로컬 정적 드라이런 검증 로그

- **정적 안전성 검사 (`tests/killrace-unmanned.test.cjs` 자동 검증)**:
  - `DROP` 구문: **0건**
  - `ALTER ... TYPE` 구문: **0건**
  - `DELETE` / `TRUNCATE` 구문: **0건**
  - `ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`: **전항 멱등 구문 사용 확인**
  - `ENABLE ROW LEVEL SECURITY` + `NOTIFY pgrst, 'reload schema'`: **포함 확인**
- **공개 읽기 전용 API 사전 스냅샷(2026-12-13 01:55 KST, `https://mri-academy-production.up.railway.app`)**:
  - `GET /api/killrace/events`: 최신 공식 회차 `id=10` (`9회 약식 GmI 킬내기`, `season: official`) 확인
  - `GET /api/killrace/board?event=10`: 실인원 20명(현성팀·민준팀·정민팀·동주팀·무리팀, 5팀×4명) 확인
  - `GET /api/killrace/tiers`: 공식 티어표 44명(9회 참가자 20/20 전원 매핑 확인)
