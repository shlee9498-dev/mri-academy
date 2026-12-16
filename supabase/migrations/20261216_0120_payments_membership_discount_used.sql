-- ============================================================================
-- 20261216_0120_payments_membership_discount_used.sql
-- q_1797410 항목 (2) — payments.membership_discount_used 추가형(additive-only) DDL
--
-- ⚠️ 절대 안전선 (Level 0 — 오너 승인 후 Supabase SQL Editor 수동 실행):
--   · 본 PR에서는 운영 DB에 실행하지 않는다.
--   · 기존 컬럼/제약/금액(amount · fee_amount · net_amount · games) 변경 0건.
--   · 실행 전 반드시 Supabase 스냅샷 백업 및 아래 [0단계] 사전 지문 기록.
--   · [3단계] 소급 UPDATE 초안은 주석 분리 — [2단계] SELECT 검수 + 오너 별도 OK 후 실행.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- [0단계] 실행 전 사전 지문 기록 (읽기 전용 SELECT — 스냅샷 백업 후 실행)
-- ----------------------------------------------------------------------------
-- SELECT count(*)                                                       AS total_rows,
--        count(*) FILTER (WHERE voided_at IS NULL)                      AS live_rows,
--        coalesce(sum(amount) FILTER (WHERE voided_at IS NULL), 0)      AS live_amount_sum,
--        count(*) FILTER (WHERE voided_at IS NULL AND kind = 'lesson' AND amount = 135000 AND games = 30)  AS cnt_135k_30g,
--        count(*) FILTER (WHERE voided_at IS NULL AND kind = 'lesson' AND amount = 432000 AND games = 100) AS cnt_432k_100g
--   FROM public.payments;

-- ----------------------------------------------------------------------------
-- [1단계] 추가형 DDL (additive-only · 기존 행 DEFAULT false 무손실 유지)
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS membership_discount_used boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.payments.membership_discount_used IS
  '이무리 유튜브 멤버십 첫 결제 10% 할인(30회 135,000원 · 100회 432,000원) 1회 사용 여부 — 다음 결제 중복 할인 방지용(금액 컬럼 무변경 · q_1797410)';

CREATE INDEX IF NOT EXISTS idx_payments_membership_discount_used
  ON public.payments (student_id, paid_at DESC)
  WHERE membership_discount_used = true;

NOTIFY pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- [2단계] DDL 반영 검증 & 135,000 / 432,000 소급 대상 읽기 전용 조회 (실행 금지 · 검토용)
-- ----------------------------------------------------------------------------
-- -- 2-1) 컬럼 생성 확인
-- SELECT column_name, data_type, is_nullable, column_default
--   FROM information_schema.columns
--  WHERE table_schema = 'public'
--    AND table_name = 'payments'
--    AND column_name = 'membership_discount_used';
--
-- -- 2-2) 135,000원(30회) · 432,000원(100회) 소급 대상 전수 조회 (읽기 전용)
-- SELECT p.id                                                      AS payment_id,
--        p.student_id,
--        s.name                                                    AS student_name,
--        s.discord_nick,
--        p.paid_at,
--        coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM')) AS effective_period,
--        (pl.period IS NOT NULL)                                   AS is_locked_period,
--        p.kind,
--        p.amount,
--        p.games,
--        p.pay_channel,
--        p.lesson_enrollment_id,
--        p.membership_discount_used,
--        (p.voided_at IS NULL
--         AND p.kind = 'lesson'
--         AND ((p.amount = 135000 AND p.games = 30)
--           OR (p.amount = 432000 AND p.games = 100)))             AS eligible_for_backfill,
--        count(*) OVER (PARTITION BY p.student_id)                 AS student_matching_cnt,
--        p.memo
--   FROM public.payments p
--   JOIN public.students s ON s.id = p.student_id
--   LEFT JOIN public.period_locks pl
--     ON pl.period = coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM'))
--    AND pl.released_at IS NULL
--  WHERE p.amount IN (135000, 432000)
--  ORDER BY p.paid_at DESC, p.id DESC;

-- ----------------------------------------------------------------------------
-- [3단계] 135,000 / 432,000 소급 표시 UPDATE 초안 (⚠️ 실행 금지 · 오너 별도 OK 후 수동 실행)
--         · 금액(amount)/수수료(fee_amount)/순액(net_amount)/판수(games) 일체 무변경.
--         · 오직 membership_discount_used = true 플래그만 갱신.
--         · is_locked_period = true 인 과거 마감월 행은 trg_payments_lock_guard(55006)가
--           차단하므로 아래 쿼리는 열린 월만 안전하게 반영(잠긴 월은 오너 판단 후 개별 처리).
-- ----------------------------------------------------------------------------
-- BEGIN;
--
-- UPDATE public.payments p
--    SET membership_discount_used = true
--  WHERE p.voided_at IS NULL
--    AND p.kind = 'lesson'
--    AND (
--      (p.amount = 135000 AND p.games = 30)
--      OR (p.amount = 432000 AND p.games = 100)
--    )
--    AND p.membership_discount_used = false
--    AND NOT EXISTS (
--      SELECT 1
--        FROM public.period_locks pl
--       WHERE pl.period = coalesce(p.settled_period, to_char(p.paid_at, 'YYYY-MM'))
--         AND pl.released_at IS NULL
--    )
-- RETURNING p.id, p.student_id, p.paid_at, p.amount, p.games, p.membership_discount_used;
--
-- -- 실행 직후 금액 합계 무변경 재검증 (0단계 live_amount_sum 과 1원도 다르면 ROLLBACK):
-- -- SELECT count(*) FILTER (WHERE membership_discount_used = true)      AS marked_cnt,
-- --        coalesce(sum(amount) FILTER (WHERE voided_at IS NULL), 0)    AS live_amount_sum
-- --   FROM public.payments;
--
-- COMMIT;
-- ============================================================================
