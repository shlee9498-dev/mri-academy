-- ============================================================================
-- §121. payments.membership_discount_used 추가형 DDL 초안 & 소급 조회/적용 초안
--       q_1797410 (2) — 이무리 유튜브 멤버십 첫 결제 10% 할인(30회 135,000 · 100회 432,000)
--       다음 결제 중복 할인 방지 플래그 (2026-12-16 · 더하기만 · 금액 컬럼 무변경)
--
--   ⚠️ 주의 (Level 0 — 운영 DB 자동 실행 금지):
--     · 본 파일은 Draft PR 용 DDL 초안이며 프로덕션 DB 에 자동 실행하지 않는다.
--     · 오너 최종 승인 후 Supabase SQL Editor 에서 아래 순서대로 수동 실행한다:
--         [1단계] 실행 전 스냅샷 사전 백업 및 현재 건수/합계 기록
--         [2단계] 추가형 DDL (ADD COLUMN IF NOT EXISTS + 인덱스 + NOTIFY pgrst)
--         [3단계] 컬럼 생성 검증 및 소급 대상 조회 SELECT (읽기 전용 · 결과 눈검수)
--         [4단계] 오너 별도 OK 후 소급 UPDATE 실행 (금액 컬럼 무변경 · 플래그만 true)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [1단계] 실행 전 스냅샷 사전 백업 안내 (실행 전 Supabase Dashboard Backup / PITR 확인)
--         아래 읽기 전용 쿼리로 실행 전 payments 총 건수 · 유효 합계 지문을 먼저 남긴다.
-- ----------------------------------------------------------------------------
-- SELECT count(*)                                                     AS total_rows,
--        count(*) FILTER (WHERE voided_at IS NULL)                    AS live_rows,
--        coalesce(sum(amount) FILTER (WHERE voided_at IS NULL), 0)    AS live_amount_sum
--   FROM public.payments;

-- ----------------------------------------------------------------------------
-- [2단계] 추가형 DDL (완전 멱등 · 기존 행 100% 무손실 · 기본값 false)
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS membership_discount_used BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.payments.membership_discount_used IS
  '이무리 유튜브 멤버십 첫 결제 10% 할인(30회 135,000원 · 100회 432,000원) 1회 사용 여부 — 다음 결제 중복 할인 방지용(금액 컬럼 무변경 · q_1797410)';

CREATE INDEX IF NOT EXISTS idx_payments_membership_discount_used
  ON public.payments (student_id, paid_at DESC)
  WHERE membership_discount_used = TRUE;

NOTIFY pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- [3단계] 검증 및 소급 대상 조회 SELECT (읽기 전용 · 주석 해제 후 SQL Editor 에서 조회)
--         대상: 30회 멤버십가(135,000원) · 100회 멤버십가(432,000원) 결제건
--         참고: period_locks 에 잠긴 월(released_at IS NULL)은 trg_payments_lock_guard 가
--               UPDATE 를 SQLSTATE 55006 으로 차단할 수 있으므로 is_locked_period 를 함께 확인한다.
-- ----------------------------------------------------------------------------
-- -- 3-1) 컬럼 생성 확인
-- SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--  WHERE table_schema = 'public'
--    AND table_name = 'payments'
--    AND column_name = 'membership_discount_used';
--
-- -- 3-2) 135,000원(30회) · 432,000원(100회) 소급 대상 전수 조회 (읽기 전용)
-- SELECT p.id                                                   AS payment_id,
--        p.student_id,
--        s.name                                                 AS student_name,
--        s.discord_nick,
--        p.paid_at,
--        coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM')) AS effective_period,
--        (pl.period IS NOT NULL)                                AS is_locked_period,
--        p.kind,
--        p.amount,
--        p.games,
--        p.pay_channel,
--        p.lesson_enrollment_id,
--        p.membership_discount_used,
--        (p.voided_at IS NULL
--         AND p.kind = 'lesson'
--         AND ((p.amount = 135000 AND p.games = 30)
--           OR (p.amount = 432000 AND p.games = 100)))          AS eligible_for_backfill,
--        count(*) OVER (PARTITION BY p.student_id)              AS student_matching_cnt,
--        p.memo
--   FROM public.payments p
--   JOIN public.students s ON s.id = p.student_id
--   LEFT JOIN public.period_locks pl
--     ON pl.period = coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM'))
--    AND pl.released_at IS NULL
--  WHERE p.amount IN (135000, 432000)
--  ORDER BY p.paid_at DESC, p.id DESC;

-- ----------------------------------------------------------------------------
-- [4단계] 소급 UPDATE 초안 (⚠️ 오너 별도 OK 후 실행 · 금액/수수료/판수 컬럼 무변경)
--         · 오직 membership_discount_used = TRUE 만 갱신한다.
--         · 3-2 조회에서 is_locked_period = TRUE 인 과거 마감월 행이 존재하면
--           trg_payments_lock_guard(55006) 로 막히므로, 열린 월만 먼저 반영하거나
--           오너 판단 하에 개별 처리한다.
-- ----------------------------------------------------------------------------
-- BEGIN;
--
-- UPDATE public.payments p
--    SET membership_discount_used = TRUE
--  WHERE p.voided_at IS NULL
--    AND p.kind = 'lesson'
--    AND (
--      (p.amount = 135000 AND p.games = 30)
--      OR (p.amount = 432000 AND p.games = 100)
--    )
--    AND p.membership_discount_used = FALSE
--    AND NOT EXISTS (
--      SELECT 1
--        FROM public.period_locks pl
--       WHERE pl.period = coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM'))
--         AND pl.released_at IS NULL
--    )
-- RETURNING p.id, p.student_id, p.paid_at, p.amount, p.games, p.membership_discount_used;
--
-- -- 실행 직후 건수 · 금액 합계 무변경 재검증:
-- -- SELECT count(*) FILTER (WHERE membership_discount_used = TRUE) AS marked_cnt,
-- --        coalesce(sum(amount) FILTER (WHERE voided_at IS NULL), 0) AS live_amount_sum
-- --   FROM public.payments;
--
-- COMMIT;
-- ============================================================================
