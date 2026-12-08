-- ============================================================================
-- §117. MRI 배그코치 /pubg-app Phase 3 — 커뮤니티 · 깐부 프로필 · 퀴즈 통계 실서버 영속 스키마
--       (Item #61 · Phase 3 · 2026-12-03 · 코드: pubg-app-live.cjs)
--
--   원칙:
--     · 더하기만 한다 — 새 테이블 · 새 함수 · 새 트리거만. 기존 테이블 0컬럼 수정 (100% 멱등)
--     · 기기 열쇠 원문은 저장하지 않는다 — sha256 해시(viewer_hash · 64자 hex)만 보관
--     · 인게임 아이디 · 디스코드 아이디 칸 없음 (깐부 프로필은 기본 비공개 is_public=false)
--     · RLS ON + anon/authenticated 권한 회수 → 서버(service_role)만 접근
--     · 3명 이상(서로 다른 신고자) 신고 시 글/댓글 자동 숨김 — 트리거가 처리
--   미실행이어도 /pubg-app 은 메모리 저장소로 정상 동작한다(서버가 자동 폴백).
-- ============================================================================

-- 1) 커뮤니티 글
CREATE TABLE IF NOT EXISTS public.pubg_app_posts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category       text NOT NULL CHECK (category IN ('brief_report', 'review_q', 'kkanbu_review')),
  title          text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 60),
  body           text NOT NULL CHECK (char_length(body) BETWEEN 5 AND 600),
  author_hash    text NOT NULL CHECK (author_hash ~ '^[0-9a-f]{64}$'),
  author_handle  text NOT NULL CHECK (author_handle ~ '^익명 #[0-9A-F]{4}$'),
  like_count     integer NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  hidden         boolean NOT NULL DEFAULT false,
  deleted        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_posts_feed
  ON public.pubg_app_posts (created_at DESC) WHERE hidden = false AND deleted = false;
CREATE INDEX IF NOT EXISTS idx_pubg_app_posts_author_recent
  ON public.pubg_app_posts (author_hash, created_at DESC);
ALTER TABLE public.pubg_app_posts ENABLE ROW LEVEL SECURITY;

-- 2) 댓글
CREATE TABLE IF NOT EXISTS public.pubg_app_comments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id        uuid NOT NULL REFERENCES public.pubg_app_posts(id) ON DELETE CASCADE,
  body           text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  author_hash    text NOT NULL CHECK (author_hash ~ '^[0-9a-f]{64}$'),
  author_handle  text NOT NULL CHECK (author_handle ~ '^익명 #[0-9A-F]{4}$'),
  hidden         boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_comments_post
  ON public.pubg_app_comments (post_id, created_at) WHERE hidden = false;
ALTER TABLE public.pubg_app_comments ENABLE ROW LEVEL SECURITY;

-- 3) 공감(1인 1공감 · 토글)
CREATE TABLE IF NOT EXISTS public.pubg_app_post_likes (
  post_id        uuid NOT NULL REFERENCES public.pubg_app_posts(id) ON DELETE CASCADE,
  viewer_hash    text NOT NULL CHECK (viewer_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, viewer_hash)
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_post_likes_viewer
  ON public.pubg_app_post_likes (viewer_hash);
ALTER TABLE public.pubg_app_post_likes ENABLE ROW LEVEL SECURITY;

-- 4) 신고(1인 1회 · 3명 이상 자동 숨김)
CREATE TABLE IF NOT EXISTS public.pubg_app_reports (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  target_type    text NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id      uuid NOT NULL,
  reason         text NOT NULL CHECK (reason IN ('abuse', 'scam', 'privacy', 'spam')),
  reporter_hash  text NOT NULL CHECK (reporter_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (target_type, target_id, reporter_hash)
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_reports_target
  ON public.pubg_app_reports (target_type, target_id);
ALTER TABLE public.pubg_app_reports ENABLE ROW LEVEL SECURITY;

-- 5) 깐부 프로필 (기본 비공개 · 인게임 아이디 칸 없음)
CREATE TABLE IF NOT EXISTS public.pubg_app_kkanbu_profiles (
  viewer_hash        text PRIMARY KEY CHECK (viewer_hash ~ '^[0-9a-f]{64}$'),
  public_id          text NOT NULL UNIQUE CHECK (public_id ~ '^kp-[0-9a-f]{12}$'),
  handle             text NOT NULL CHECK (handle ~ '^익명 #[0-9A-F]{4}$'),
  is_public          boolean NOT NULL DEFAULT false,
  bgti_code          char(4) CHECK (bgti_code IS NULL OR bgti_code ~ '^[CF][AS][BI][RK]$'),
  concept_tier_level smallint NOT NULL DEFAULT 0 CHECK (concept_tier_level BETWEEN 0 AND 7),
  manner_tags        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(manner_tags) <= 5),
  mic_on             boolean NOT NULL DEFAULT true,
  away_status        text NOT NULL DEFAULT 'online' CHECK (away_status IN ('online', 'in_game', 'afk_smoke')),
  style_tag          text NOT NULL DEFAULT '' CHECK (char_length(style_tag) <= 20),
  play_time          text NOT NULL DEFAULT '' CHECK (char_length(play_time) <= 30),
  intro              text NOT NULL DEFAULT '' CHECK (char_length(intro) <= 80),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_kkanbu_public
  ON public.pubg_app_kkanbu_profiles (updated_at DESC) WHERE is_public = true;
ALTER TABLE public.pubg_app_kkanbu_profiles ENABLE ROW LEVEL SECURITY;

-- 6) 3초 브리핑 퀴즈 통계 (기기 해시 × 문항 · 정답 여부는 서버 채점값만)
CREATE TABLE IF NOT EXISTS public.pubg_app_quiz_stats (
  viewer_hash    text NOT NULL CHECK (viewer_hash ~ '^[0-9a-f]{64}$'),
  question_id    text NOT NULL CHECK (question_id ~ '^bq-[0-9]{2,3}$'),
  map_key        text NOT NULL CHECK (map_key IN ('erangel', 'miramar', 'taego', 'rondo', 'common')),
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  correct_count  integer NOT NULL DEFAULT 0 CHECK (correct_count >= 0 AND correct_count <= attempts),
  best_ms        integer CHECK (best_ms IS NULL OR best_ms >= 0),
  last_correct   boolean,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (viewer_hash, question_id)
);
CREATE INDEX IF NOT EXISTS idx_pubg_app_quiz_stats_question
  ON public.pubg_app_quiz_stats (question_id);
ALTER TABLE public.pubg_app_quiz_stats ENABLE ROW LEVEL SECURITY;

-- 7) 권한: 클라이언트 키(anon/authenticated)는 전부 회수 — 정책 0개 = 전면 거부
REVOKE ALL ON public.pubg_app_posts, public.pubg_app_comments, public.pubg_app_post_likes,
  public.pubg_app_reports, public.pubg_app_kkanbu_profiles, public.pubg_app_quiz_stats
  FROM anon, authenticated;

-- 8) 3명 이상 신고 시 자동 숨김 트리거
CREATE OR REPLACE FUNCTION public.pubg_app_reports_autohide()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_reporters integer;
BEGIN
  SELECT count(DISTINCT r.reporter_hash) INTO v_reporters
    FROM public.pubg_app_reports r
   WHERE r.target_type = NEW.target_type AND r.target_id = NEW.target_id;
  IF v_reporters >= 3 THEN
    IF NEW.target_type = 'post' THEN
      UPDATE public.pubg_app_posts SET hidden = true WHERE id = NEW.target_id AND hidden = false;
    ELSE
      UPDATE public.pubg_app_comments SET hidden = true WHERE id = NEW.target_id AND hidden = false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pubg_app_reports_autohide ON public.pubg_app_reports;
CREATE TRIGGER trg_pubg_app_reports_autohide
  AFTER INSERT ON public.pubg_app_reports
  FOR EACH ROW EXECUTE FUNCTION public.pubg_app_reports_autohide();

-- 9) 공감 토글 (원자적 · 숨김/삭제 글 거부)
CREATE OR REPLACE FUNCTION public.pubg_app_toggle_like(p_post_id uuid, p_viewer_hash text)
RETURNS TABLE (post_found boolean, liked boolean, total_likes integer)
LANGUAGE plpgsql
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_removed integer;
  v_total integer;
BEGIN
  IF p_viewer_hash IS NULL OR p_viewer_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'invalid_viewer_hash';
  END IF;
  PERFORM 1 FROM public.pubg_app_posts p
   WHERE p.id = p_post_id AND p.hidden = false AND p.deleted = false
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, false, 0;
    RETURN;
  END IF;
  DELETE FROM public.pubg_app_post_likes l WHERE l.post_id = p_post_id AND l.viewer_hash = p_viewer_hash;
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  IF v_removed = 0 THEN
    INSERT INTO public.pubg_app_post_likes (post_id, viewer_hash) VALUES (p_post_id, p_viewer_hash);
  END IF;
  SELECT count(*)::integer INTO v_total FROM public.pubg_app_post_likes l WHERE l.post_id = p_post_id;
  UPDATE public.pubg_app_posts p SET like_count = v_total WHERE p.id = p_post_id;
  RETURN QUERY SELECT true, (v_removed = 0), v_total;
END;
$$;

-- 10) 퀴즈 기록 누적 (upsert)
CREATE OR REPLACE FUNCTION public.pubg_app_record_quiz(
  p_viewer_hash text, p_question_id text, p_map_key text, p_correct boolean, p_elapsed_ms integer
)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.pubg_app_quiz_stats AS s
    (viewer_hash, question_id, map_key, attempts, correct_count, best_ms, last_correct, updated_at)
  VALUES (
    p_viewer_hash, p_question_id, p_map_key, 1,
    CASE WHEN p_correct THEN 1 ELSE 0 END,
    CASE WHEN p_correct THEN greatest(coalesce(p_elapsed_ms, 0), 0) END,
    p_correct, now()
  )
  ON CONFLICT (viewer_hash, question_id) DO UPDATE SET
    attempts = s.attempts + 1,
    correct_count = s.correct_count + EXCLUDED.correct_count,
    best_ms = CASE
      WHEN EXCLUDED.best_ms IS NULL THEN s.best_ms
      WHEN s.best_ms IS NULL THEN EXCLUDED.best_ms
      ELSE least(s.best_ms, EXCLUDED.best_ms)
    END,
    last_correct = EXCLUDED.last_correct,
    updated_at = now();
$$;

-- 11) 문항별 전체 정답률 집계
CREATE OR REPLACE FUNCTION public.pubg_app_quiz_global()
RETURNS TABLE (question_id text, attempts bigint, correct_count bigint)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT s.question_id, sum(s.attempts)::bigint, sum(s.correct_count)::bigint
    FROM public.pubg_app_quiz_stats s
   GROUP BY s.question_id;
$$;

REVOKE ALL ON FUNCTION public.pubg_app_reports_autohide() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pubg_app_toggle_like(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pubg_app_record_quiz(text, text, text, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pubg_app_quiz_global() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pubg_app_toggle_like(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.pubg_app_record_quiz(text, text, text, boolean, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.pubg_app_quiz_global() TO service_role;

NOTIFY pgrst, 'reload schema';
