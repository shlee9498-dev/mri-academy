-- ============================================================================
-- §121. GmI /등록계 플랫폼별 최대 2계정 (카카오 2 + 스팀 2 = 총 4계정) 무손실 마이그레이션
--       (항목 1285 · 2027-01-02 오너 승인)
--       - 기존 1~2계정 데이터 100% 무손실 유지 (행 삭제·변경 없음)
--       - 닉네임 유니크 인덱스를 플랫폼 포함 (discord_id, season, platform, lower(pubg_name)) 로 확장
--         → 스팀·카카오에 동일 닉네임 보유 유저도 양쪽 플랫폼 정상 등록 가능
--       - BEFORE INSERT 트리거를 플랫폼별 최대 2개 + 총 4개 상한으로 갱신 (동시 INSERT 레이스 차단)
--       - 완전 멱등(idempotent): 반복 실행 가능 · 오너 실행 후 NOTIFY pgrst 포함
-- ============================================================================

-- 1) 동일 닉네임 유니크 인덱스를 플랫폼 단위로 재정의 (스팀·카카오 동일 닉네임 공존 허용)
DROP INDEX IF EXISTS public.uq_clan_registry_user_season_nick;

CREATE UNIQUE INDEX IF NOT EXISTS uq_clan_registry_user_season_platform_nick
  ON public.clan_registry (discord_id, season, platform, lower(pubg_name));

CREATE INDEX IF NOT EXISTS idx_clan_registry_discord_season_platform
  ON public.clan_registry (discord_id, season, platform);

-- 2) DB 레벨 플랫폼별 최대 2계정(카카오 2 + 스팀 2 = 총 4계정) 상한 보장 트리거
CREATE OR REPLACE FUNCTION public.clan_registry_enforce_max_two()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_platform_cnt integer;
  v_total_cnt integer;
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtext('clan_registry:' || NEW.discord_id || ':' || NEW.season::text)
  );

  SELECT count(*)::integer INTO v_platform_cnt
    FROM public.clan_registry
   WHERE discord_id = NEW.discord_id
     AND season = NEW.season
     AND lower(coalesce(platform, 'steam')) = lower(coalesce(NEW.platform, 'steam'));

  IF v_platform_cnt >= 2 THEN
    RAISE EXCEPTION 'clan_registry_platform_limit_exceeded'
      USING ERRCODE = 'check_violation',
            DETAIL = 'max 2 accounts per (discord_id, season, platform)';
  END IF;

  SELECT count(*)::integer INTO v_total_cnt
    FROM public.clan_registry
   WHERE discord_id = NEW.discord_id
     AND season = NEW.season;

  IF v_total_cnt >= 4 THEN
    RAISE EXCEPTION 'clan_registry_max_accounts_exceeded'
      USING ERRCODE = 'check_violation',
            DETAIL = 'max 4 accounts per (discord_id, season)';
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
