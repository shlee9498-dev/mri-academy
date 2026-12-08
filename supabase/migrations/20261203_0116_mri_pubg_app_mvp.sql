-- ============================================================================
-- §116. MRI 배그 성장·3초 브리핑퀴즈·개념티어·BG-TI·깐부매칭·복기·전자책 확장 스키마
--       (Item #61 · Phase 1-1 · 2026-12-03)
--
--   원칙:
--     · 기존 정산·수강·클랜 테이블(payments, lesson_sessions, students, clan_member_contacts 등)
--       단 1컬럼도 수정하지 않음 (정산 오염 0% · 기존 테이블 충돌 0건 · 100% 멱등)
--     · 모든 테이블 ENABLE ROW LEVEL SECURITY 활성화 · anon/authenticated 정책 0개
--       (오직 서버 백엔드 service_role 및 portal/guard.ts 금지 필드 가드 경유 접근)
--     · 기존 유료 상담 상품명과 완전 분리된 독립 명칭(배그 개념티어 / BG-TI) 사용
-- ============================================================================

-- 1) 앱 공개 프로필 (피드·매칭 카드에 안전하게 노출 가능한 정보만 보관)
CREATE TABLE IF NOT EXISTS public.app_profiles (
  discord_id          text PRIMARY KEY,
  student_id          bigint REFERENCES public.students(id) ON DELETE SET NULL,
  public_handle       text NOT NULL UNIQUE,
  nickname_display    text NOT NULL,
  concept_tier        smallint NOT NULL DEFAULT 0 CHECK (concept_tier BETWEEN 0 AND 8),
  concept_tier_label  text NOT NULL DEFAULT '개념 언랭',
  bgti_code           char(4) CHECK (bgti_code ~ '^[CF][AS][BI][RK]$'),
  ranked_tier_band    text,
  away_status         text NOT NULL DEFAULT 'online' CHECK (away_status IN ('online', 'in_game', 'afk_smoke')),
  ign_visibility      text NOT NULL DEFAULT 'private' CHECK (ign_visibility IN ('private', 'public')),
  streak_days         integer NOT NULL DEFAULT 0 CHECK (streak_days >= 0),
  last_quiz_kst_date  date,
  play_time_slots     text[] NOT NULL DEFAULT '{}',
  mic_available       boolean NOT NULL DEFAULT true,
  bio_short           text CHECK (bio_short IS NULL OR char_length(bio_short) <= 80),
  terms_agreed_at     timestamptz,
  deleted_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_profiles ENABLE ROW LEVEL SECURITY;

-- 2) 비공개 실제 식별자 금고 (쌍방 수락 전 타 유저 절대 열람 불가)
CREATE TABLE IF NOT EXISTS public.app_private_identities (
  discord_id          text PRIMARY KEY REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  discord_username    text,
  apple_sub_id        text UNIQUE,
  pubg_platform       text CHECK (pubg_platform IN ('steam', 'kakao')),
  pubg_ign            text,
  pubg_account_id     text,
  verified_at         timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_private_identities ENABLE ROW LEVEL SECURITY;

-- 3) 3초 브리핑 퀴즈 시드 & 정본 문항 (정답키는 물리적으로 분리)
CREATE TABLE IF NOT EXISTS public.briefing_questions (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_kind         text NOT NULL CHECK (source_kind IN ('mri_map_channel', 'muri_vod_whisper', 'manual_ops')),
  source_ref          text UNIQUE,
  map_name            text NOT NULL CHECK (map_name IN ('erangel', 'miramar', 'taego', 'rondo', 'vikendi', 'sanhok', 'common')),
  question_kind       text NOT NULL CHECK (question_kind IN ('callout_spot', 'translate_3sec', 'ops_judgment')),
  difficulty_tier     smallint NOT NULL DEFAULT 1 CHECK (difficulty_tier BETWEEN 1 AND 8),
  prompt_text         text NOT NULL,
  bad_briefing_quote  text,
  media_image_path    text,
  media_audio_path    text,
  choices_json        jsonb NOT NULL CHECK (jsonb_typeof(choices_json) = 'array' AND jsonb_array_length(choices_json) = 4),
  coach_tag           text NOT NULL DEFAULT 'call',
  review_status       text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  reviewed_by_owner_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bq_approved_tier
  ON public.briefing_questions (difficulty_tier, map_name)
  WHERE review_status = 'approved';
ALTER TABLE public.briefing_questions ENABLE ROW LEVEL SECURITY;

-- 4) 정답키 & 해설 격리 금고 (클라이언트 직결 조회 영구 차단)
CREATE TABLE IF NOT EXISTS public.briefing_answer_keys (
  question_id         bigint PRIMARY KEY REFERENCES public.briefing_questions(id) ON DELETE CASCADE,
  correct_choice_idx  smallint NOT NULL CHECK (correct_choice_idx BETWEEN 0 AND 3),
  canonical_3sec_call text NOT NULL,
  principle_ref       smallint CHECK (principle_ref BETWEEN 1 AND 6),
  explanation_short   text NOT NULL
);
ALTER TABLE public.briefing_answer_keys ENABLE ROW LEVEL SECURITY;

-- 5) 브리핑 퀴즈 풀이 기록 & 스트릭 이력
CREATE TABLE IF NOT EXISTS public.briefing_quiz_attempts (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discord_id          text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  question_id         bigint REFERENCES public.briefing_questions(id) ON DELETE SET NULL,
  seed_question_code  text,
  chosen_idx          smallint CHECK (chosen_idx BETWEEN -1 AND 3),
  is_correct          boolean NOT NULL,
  response_ms         integer NOT NULL DEFAULT 0 CHECK (response_ms >= 0),
  streak_after        integer NOT NULL DEFAULT 0 CHECK (streak_after >= 0),
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bqa_user_recent
  ON public.briefing_quiz_attempts (discord_id, created_at DESC);
ALTER TABLE public.briefing_quiz_attempts ENABLE ROW LEVEL SECURITY;

-- 6) 배그 개념티어 진단·승급전 응시 원장 (경쟁전 티어 독립)
CREATE TABLE IF NOT EXISTS public.concept_tier_attempts (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discord_id          text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  target_tier         smallint NOT NULL CHECK (target_tier BETWEEN 1 AND 8),
  total_questions     smallint NOT NULL,
  time_limit_ms       integer NOT NULL DEFAULT 5000,
  current_q_id        bigint REFERENCES public.briefing_questions(id),
  current_q_issued_at timestamptz,
  correct_count       smallint NOT NULL DEFAULT 0,
  answered_count      smallint NOT NULL DEFAULT 0,
  score_pct           numeric(5,2),
  status              text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'passed', 'failed', 'aborted_cheat')),
  started_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz,
  cooldown_until      timestamptz,
  cert_code           text UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_cta_user_cooldown
  ON public.concept_tier_attempts (discord_id, target_tier, cooldown_until DESC);
ALTER TABLE public.concept_tier_attempts ENABLE ROW LEVEL SECURITY;

-- 7) 배그 MBTI (BG-TI 16유형) 진단 결과 및 공유 카드
CREATE TABLE IF NOT EXISTS public.bgti_assessments (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discord_id          text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  bgti_code           char(4) NOT NULL CHECK (bgti_code ~ '^[CF][AS][BI][RK]$'),
  axis_c_pct          smallint NOT NULL CHECK (axis_c_pct BETWEEN 0 AND 100),
  axis_a_pct          smallint NOT NULL CHECK (axis_a_pct BETWEEN 0 AND 100),
  axis_b_pct          smallint NOT NULL CHECK (axis_b_pct BETWEEN 0 AND 100),
  axis_r_pct          smallint NOT NULL CHECK (axis_r_pct BETWEEN 0 AND 100),
  share_slug          text NOT NULL UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bgti_user_recent
  ON public.bgti_assessments (discord_id, created_at DESC);
ALTER TABLE public.bgti_assessments ENABLE ROW LEVEL SECURITY;

-- 8) 프라이버시 깐부 모집 & 수락 기반 매칭 + 전용 디코 임시 음성방
CREATE TABLE IF NOT EXISTS public.kkanbu_posts (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  host_discord_id     text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  mode                text NOT NULL CHECK (mode IN ('ranked_squad', 'normal_squad', 'duo', 'custom_practice')),
  party_size          smallint NOT NULL DEFAULT 4 CHECK (party_size BETWEEN 2 AND 4),
  min_concept_tier    smallint NOT NULL DEFAULT 0 CHECK (min_concept_tier BETWEEN 0 AND 8),
  preferred_bgti      text[] NOT NULL DEFAULT '{}',
  title_line          text NOT NULL CHECK (char_length(title_line) <= 60),
  away_status         text NOT NULL DEFAULT 'online' CHECK (away_status IN ('online', 'in_game', 'afk_smoke')),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'matched', 'closed', 'hidden_by_report')),
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kkanbu_posts_open
  ON public.kkanbu_posts (status, min_concept_tier, created_at DESC)
  WHERE status = 'open';
ALTER TABLE public.kkanbu_posts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.kkanbu_matches (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id             bigint NOT NULL REFERENCES public.kkanbu_posts(id) ON DELETE CASCADE,
  host_discord_id     text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  guest_discord_id    text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'ended', 'blocked')),
  accepted_at         timestamptz,
  voice_guild_id      text,
  voice_channel_id    text,
  voice_join_url      text,
  voice_deleted_at    timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_kkanbu_pair UNIQUE (post_id, guest_discord_id),
  CONSTRAINT chk_no_self_match CHECK (host_discord_id <> guest_discord_id)
);
ALTER TABLE public.kkanbu_matches ENABLE ROW LEVEL SECURITY;

-- 9) UGC 즉시 차단 & 신고 테이블 (Apple App Store Guideline 1.2 필수)
CREATE TABLE IF NOT EXISTS public.user_blocks (
  blocker_discord_id  text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  blocked_discord_id  text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_discord_id, blocked_discord_id),
  CONSTRAINT chk_no_self_block CHECK (blocker_discord_id <> blocked_discord_id)
);
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.ugc_reports (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reporter_discord_id text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  target_discord_id   text REFERENCES public.app_profiles(discord_id) ON DELETE SET NULL,
  target_kind         text NOT NULL CHECK (target_kind IN ('review_post', 'review_comment', 'kkanbu_post', 'profile')),
  target_id           text NOT NULL,
  reason_code         text NOT NULL CHECK (reason_code IN ('abusive_language', 'trolling_cheat', 'scam_phishing', 'inappropriate', 'other')),
  detail_note         text CHECK (detail_note IS NULL OR char_length(detail_note) <= 500),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'auto_hidden', 'resolved_removed', 'resolved_kept')),
  resolved_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ugc_reports_open
  ON public.ugc_reports (status, created_at ASC)
  WHERE status = 'open';
ALTER TABLE public.ugc_reports ENABLE ROW LEVEL SECURITY;

-- 10) 일반 유저 30초 퀵 복기 로그 (기존 lesson_reviews 와 충돌 없이 분리)
CREATE TABLE IF NOT EXISTS public.quick_review_logs (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discord_id          text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  map_name            text NOT NULL CHECK (map_name IN ('erangel', 'miramar', 'taego', 'rondo', 'vikendi', 'sanhok')),
  placement           smallint CHECK (placement BETWEEN 1 AND 100),
  kills               smallint NOT NULL DEFAULT 0 CHECK (kills >= 0),
  damage              integer NOT NULL DEFAULT 0 CHECK (damage >= 0),
  phase_tag           text NOT NULL DEFAULT 'P5',
  tags                text[] NOT NULL DEFAULT '{}',
  one_line_note       text NOT NULL CHECK (char_length(one_line_note) BETWEEN 1 AND 300),
  visibility          text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'academy', 'public')),
  coach_line          text,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_qrl_user_recent
  ON public.quick_review_logs (discord_id, created_at DESC);
ALTER TABLE public.quick_review_logs ENABLE ROW LEVEL SECURITY;

-- 11) 인터랙티브 전자책 진도 & 계정 탈퇴 감사 로그 (App Store 5.1.1(v) 필수)
CREATE TABLE IF NOT EXISTS public.ebook_progress (
  discord_id          text NOT NULL REFERENCES public.app_profiles(discord_id) ON DELETE CASCADE,
  chapter_slug        text NOT NULL,
  quiz_passed         boolean NOT NULL DEFAULT false,
  unlocked_at         timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz,
  PRIMARY KEY (discord_id, chapter_slug)
);
ALTER TABLE public.ebook_progress ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.account_deletion_logs (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  anonymized_hash     text NOT NULL,
  requested_via       text NOT NULL CHECK (requested_via IN ('in_app_ios', 'in_app_android', 'web_portal')),
  processed_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_deletion_logs ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
-- 116a) 검증(표 14 · RLS 전부 true · 정책 0):
--   select c.relname, c.relrowsecurity,
--          (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies
--     from pg_class c where c.oid in (
--       'public.app_profiles'::regclass, 'public.app_private_identities'::regclass,
--       'public.briefing_questions'::regclass, 'public.briefing_answer_keys'::regclass,
--       'public.briefing_quiz_attempts'::regclass, 'public.concept_tier_attempts'::regclass,
--       'public.bgti_assessments'::regclass, 'public.kkanbu_posts'::regclass,
--       'public.kkanbu_matches'::regclass, 'public.user_blocks'::regclass,
--       'public.ugc_reports'::regclass, 'public.quick_review_logs'::regclass,
--       'public.ebook_progress'::regclass, 'public.account_deletion_logs'::regclass
--     );  -- 기대 14행 · 전부 true · 0
-- ============================================================================
