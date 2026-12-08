-- ============================================================================
-- §118. GmI /등록계 1인 최대 2계정(MAX 2) 무손실 마이그레이션 (Item #86 · 2026-12-04 오너 확정)
--       - 기존 1계정 데이터 100% 무손실 유지 (행 삭제·변경 없음)
--       - 구 UNIQUE(discord_id, season) 제약 해제 → 동일 유저×시즌 최대 2행 허용
--       - 동일 (discord_id, season, lower(pubg_name)) 및 (discord_id, season, platform, account_id) 중복 방지
--       - BEFORE INSERT 트리거로 동시 요청 시에도 1인당 최대 2계정 상한을 DB 레벨에서 보장
--       - 완전 멱등(idempotent): 반복 실행 가능 · 오너 실행 후 NOTIFY pgrst 포함
-- ============================================================================

-- 1) 기존 1인 1계정 UNIQUE(discord_id, season) 제약 무손실 해제 (제약명 고정 + 동적 안전 해제)
ALTER TABLE public.clan_registry
  DROP CONSTRAINT IF EXISTS clan_registry_discord_id_season_key;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'clan_registry'
       AND c.contype = 'u'
       AND (
         SELECT array_agg(a.attname::text ORDER BY a.attname)
           FROM unnest(c.conkey) AS k(attnum)
           JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
       ) = ARRAY['discord_id', 'season']::text[]
  LOOP
    EXECUTE format('ALTER TABLE public.clan_registry DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

-- 2) 동일 닉네임(대소문자 무시) · 동일 PUBG account_id 중복 등록 방지 + 조회 인덱스
CREATE UNIQUE INDEX IF NOT EXISTS uq_clan_registry_user_season_nick
  ON public.clan_registry (discord_id, season, lower(pubg_name));

CREATE UNIQUE INDEX IF NOT EXISTS uq_clan_registry_user_season_account
  ON public.clan_registry (discord_id, season, platform, account_id)
  WHERE account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_clan_registry_discord_season
  ON public.clan_registry (discord_id, season);

-- 3) DB 레벨 1인당 최대 2계정(MAX 2) 상한 보장 트리거 (동시 INSERT 레이스 차단 · UPDATE는 허용)
CREATE OR REPLACE FUNCTION public.clan_registry_enforce_max_two()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_cnt integer;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext('clan_registry:' || NEW.discord_id || ':' || NEW.season::text)
  );
  SELECT count(*)::integer INTO v_cnt
    FROM public.clan_registry
   WHERE discord_id = NEW.discord_id
     AND season = NEW.season;
  IF v_cnt >= 2 THEN
    RAISE EXCEPTION 'clan_registry_max_accounts_exceeded'
      USING ERRCODE = 'check_violation',
            DETAIL = 'max 2 accounts per (discord_id, season)';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clan_registry_max_two ON public.clan_registry;
CREATE TRIGGER trg_clan_registry_max_two
  BEFORE INSERT ON public.clan_registry
  FOR EACH ROW EXECUTE FUNCTION public.clan_registry_enforce_max_two();

REVOKE ALL ON FUNCTION public.clan_registry_enforce_max_two() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
-- ============================================================================
