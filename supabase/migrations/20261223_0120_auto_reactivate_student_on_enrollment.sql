-- ============================================================================
-- §120. 결제·수강등록 시 수강생 자동 활성 전환 DB 트리거 (Item #680 · 2026-12-23)
--
--   주의: 본 마이그레이션은 PR 검토용 DDL 파일이며 프로덕션 DB 에 아직 적용되지 않았다.
--   원장님 최종 승인 후 Supabase SQL Editor 에서 수동 적용한다 (자동 실행 금지).
--
--   목적:
--     · 기존 'done' · 'paused' · 'prospect' 상태 수강생에게 새 유료 수강등록(active) 또는
--       유효 결제(lesson/set · voided_at IS NULL)가 생성됐을 때, students.status 가
--       그대로 남아 트레이너 앱 명부에서 누락되는 사고를 DB 계층에서 영구 차단한다.
--     · students.trainer_id 가 NULL 이고 lesson_enrollments.trainer_id 가 있으면 함께 채운다.
--       (이미 지정된 trainer_id 는 COALESCE 로 보존 — 덮어쓰지 않는다.)
--     · 합친 명부(merged_into IS NOT NULL)는 건드리지 않는다.
--     · 멱등(idempotent): CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_reactivate_student_on_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.students
     SET status = 'active',
         trainer_id = COALESCE(trainer_id, NEW.trainer_id)
   WHERE id = NEW.student_id
     AND merged_into IS NULL
     AND status IN ('done', 'paused', 'prospect');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reactivate_student_on_enrollment ON public.lesson_enrollments;
CREATE TRIGGER trg_reactivate_student_on_enrollment
  AFTER INSERT ON public.lesson_enrollments
  FOR EACH ROW
  WHEN (NEW.status = 'active')
  EXECUTE FUNCTION public.fn_reactivate_student_on_enrollment();

CREATE OR REPLACE FUNCTION public.fn_reactivate_student_on_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.students
     SET status = 'active'
   WHERE id = NEW.student_id
     AND merged_into IS NULL
     AND status IN ('done', 'paused', 'prospect');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reactivate_student_on_payment ON public.payments;
CREATE TRIGGER trg_reactivate_student_on_payment
  AFTER INSERT ON public.payments
  FOR EACH ROW
  WHEN (NEW.kind IN ('lesson', 'set') AND NEW.voided_at IS NULL)
  EXECUTE FUNCTION public.fn_reactivate_student_on_payment();

NOTIFY pgrst, 'reload schema';
-- ============================================================================
