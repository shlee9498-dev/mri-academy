-- ============================================================================
-- §121. GmI 무인 킬내기 스팀·카배 듀얼계정 SSOT & 플랫폼 티어 분리 (추가형 DDL 정본)
--       Item #209 (q_1797163 + q_1797165) · 2026-12-13
--
-- 절대 안전선:
--   - 오직 ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS 만 포함
--   - DROP / ALTER TYPE / DELETE / TRUNCATE 0건 (100% 비파괴 · 완전 멱등)
--   - 기존 clan_registry(§12, §118 MAX 2 multi-row) · event_defs · event_teams 데이터 100% 무손실 유지
--   - 본 DDL 미적용 상태에서도 서버 코드는 clan_registry(platform='steam'|'kakao' 2행) + ops_state로 무중단 동작
-- ============================================================================

-- 1) clan_registry: 카카오 배그 듀얼계정 조회 편의·단일행 하위호환용 추가형 컬럼 3종
ALTER TABLE public.clan_registry
  ADD COLUMN IF NOT EXISTS kakao_nick text;

ALTER TABLE public.clan_registry
  ADD COLUMN IF NOT EXISTS kakao_account_id text;

ALTER TABLE public.clan_registry
  ADD COLUMN IF NOT EXISTS kakao_verified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_clan_registry_discord_platform
  ON public.clan_registry (discord_id, platform);

CREATE INDEX IF NOT EXISTS idx_clan_registry_kakao_nick_lower
  ON public.clan_registry (lower(kakao_nick))
  WHERE kakao_nick IS NOT NULL;

-- 2) event_defs: 회차 단위 플랫폼(steam|kakao) 및 오늘/내일 슬롯 키 메타데이터(기본값 'steam')
ALTER TABLE public.event_defs
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'steam';

ALTER TABLE public.event_defs
  ADD COLUMN IF NOT EXISTS slot_key text;

CREATE INDEX IF NOT EXISTS idx_event_defs_platform_start
  ON public.event_defs (platform, window_start DESC);

-- 3) killrace_platform_tiers: 스팀·카배 완전 분리 티어 영속 테이블(선택·비차단)
CREATE TABLE IF NOT EXISTS public.killrace_platform_tiers (
  platform          text        NOT NULL CHECK (platform IN ('steam', 'kakao')),
  ign               text        NOT NULL CHECK (ign <> ''),
  discord_id        text,
  discord_name      text,
  account_id        text,
  tier              numeric(3,1),
  personal_score    numeric(8,2),
  games             integer     NOT NULL DEFAULT 0 CHECK (games >= 0),
  completed_rounds  integer     NOT NULL DEFAULT 0 CHECK (completed_rounds >= 0),
  provisional       boolean     NOT NULL DEFAULT true,
  provisional_src   text,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, ign)
);

CREATE INDEX IF NOT EXISTS idx_kpt_platform_discord
  ON public.killrace_platform_tiers (platform, discord_id)
  WHERE discord_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_kpt_platform_tier
  ON public.killrace_platform_tiers (platform, tier)
  WHERE tier IS NOT NULL;

ALTER TABLE public.killrace_platform_tiers ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
-- ============================================================================
